import { computed, effectScope, nextTick, onMounted, onScopeDispose, ref, watch } from 'vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import type { AgentQuestionCardData } from '@/components/AgentQuestionCard.vue'
import {
  extractBoundToolsForNode,
  extractUpstreamInputsForNode,
  type UpstreamInputPayload,
} from '@/mappers/workflowMapper'
import {
  compactAgentSession,
  deleteAgentSession,
  fetchAgentSessionToolCalls,
  resetAgentSession,
  streamAgentChatTurn,
  type ChatToolCallRecord,
  type ChatTraceEntry,
} from '@/services/agentApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGoalTaskTreeStore } from '@/stores/useGoalTaskTreeStore'
import { applyNodeWidgetPatches, bgRunningNodeIds } from '@/composables/useLivePatchEvents'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { getValidFormFields, parseOutputFormConfig } from '@/types/formTool'
import type { FlowNode, GraphNodeData } from '@/types/graph'

export interface ChatAttachmentItem {
  id: string
  name: string
  kind: 'image' | 'text' | 'file'
  mime?: string
  dataUrl?: string
  textContent?: string
}

export type { ChatToolCallRecord, ChatTraceEntry }

export interface ChatMessageVersion {
  content: string
  steps?: string[]
  toolCalls?: ChatToolCallRecord[]
  reasoning?: string
  traceTimeline?: ChatTraceEntry[]
  attachments?: Array<{ name: string; kind: 'image' | 'text' | 'file'; dataUrl?: string }>
  questionCard?: AgentQuestionCardData
  createdAt: number
}

export interface ChatMessageItem {
  id: string
  role: 'user' | 'assistant'
  content: string
  source?: 'upstream' | 'memory'
  upstreamSignature?: string
  steps?: string[]
  toolCalls?: ChatToolCallRecord[]
  reasoning?: string
  traceTimeline?: ChatTraceEntry[]
  attachments?: Array<{ name: string; kind: 'image' | 'text' | 'file'; dataUrl?: string }>
  questionCard?: AgentQuestionCardData
  versions?: ChatMessageVersion[]
  activeVersion?: number
  createdAt: number
}

export interface IncomingAgentMessageOptions {
  workflowInput?: boolean
  workflowMedia?: UpstreamInputPayload[]
  requireJsonOutput?: boolean
  sessionId?: string
  createIfMissing?: boolean
  goalTreeNodeId?: string
  subAgentParams?: Record<string, string | number | boolean>
  reportBackTo?: {
    parentNodeId: string
    parentSessionId?: string
    goalSessionId?: string
    childName: string
    relation?: 'child' | 'peer'
  }
}

const activeAgentStopFns = new Set<() => void>()
const agentIncomingMessageHandlers = new Map<
  string,
  (content: string, opts?: IncomingAgentMessageOptions) => void
>()
const agentLiveToolCallsHandlers = new Map<string, (calls: ChatToolCallRecord[]) => void>()
const agentLiveReasoningHandlers = new Map<string, (reasoning: string) => void>()
const agentLiveTraceTimelineHandlers = new Map<string, (entries: ChatTraceEntry[]) => void>()
/** 目标节点尚未挂载完成（或热更新重挂中）时暂存的外部消息，待挂载注册后立即补发 */
const pendingIncomingMessages = new Map<
  string,
  Array<{ content: string; opts?: IncomingAgentMessageOptions }>
>()

/** 供全局 live-events 实时同步节点当前正在执行的工具调用（避免 HMR/多窗口下看不到工具调用记录） */
export function syncExternalLiveToolCalls(nodeId: string, calls: ChatToolCallRecord[]): void {
  const handler = agentLiveToolCallsHandlers.get(nodeId)
  if (handler) handler(calls)
}

/** 供全局 live-events 实时同步节点当前正在输出的思考链 */
export function syncExternalLiveReasoning(nodeId: string, reasoning: string): void {
  const handler = agentLiveReasoningHandlers.get(nodeId)
  if (handler) handler(reasoning)
}

/** 供全局 live-events 实时同步节点当前的统一思维链+工具调用时间线 */
export function syncExternalLiveTraceTimeline(nodeId: string, entries: ChatTraceEntry[]): void {
  const handler = agentLiveTraceTimelineHandlers.get(nodeId)
  if (handler) handler(entries)
}

/** 中止画布上所有正在进行中的前端智能体流式对话 */
export function stopAllFrontendAgentChats(): void {
  for (const fn of Array.from(activeAgentStopFns)) {
    try {
      fn()
    } catch {
      /* ignore */
    }
  }
}

/** 供 Cli端 等独立对话节点注册到全局智能体消息接收通道，直接复用父子汇报与平级互联派发 */
export function registerFrontendAgentMessageHandler(
  nodeId: string,
  handler: (content: string, opts?: IncomingAgentMessageOptions) => void,
): () => void {
  agentIncomingMessageHandlers.set(nodeId, handler)
  const pending = pendingIncomingMessages.get(nodeId)
  if (pending && pending.length > 0) {
    pendingIncomingMessages.delete(nodeId)
    for (const item of pending) {
      handler(item.content, item.opts)
    }
  }
  return () => {
    if (agentIncomingMessageHandlers.get(nodeId) === handler) {
      agentIncomingMessageHandlers.delete(nodeId)
    }
  }
}

const recentIncomingFingerprints = new Map<string, number>()

/** 外部（如父节点派发任务、子智能体汇报）向指定智能体发送消息：走与用户发消息完全相同的 sendMessage 队列 */
export function triggerFrontendAgentMessage(
  nodeId: string,
  content: string,
  optsOrSessionId?: string | IncomingAgentMessageOptions,
): boolean {
  const opts: IncomingAgentMessageOptions | undefined =
    typeof optsOrSessionId === 'string' ? { sessionId: optsOrSessionId } : optsOrSessionId
  // 3 秒短窗口内对同一节点同一会话的完全相同消息去重，防止双通道或重复触发导致一条消息发两次
  const now = Date.now()
  const fp = `${nodeId}::${opts?.sessionId ?? ''}::${content.trim()}`
  const prevAt = recentIncomingFingerprints.get(fp)
  if (!opts?.workflowInput && prevAt && now - prevAt < 3000) {
    return true
  }
  recentIncomingFingerprints.set(fp, now)
  if (recentIncomingFingerprints.size > 200) {
    for (const [k, ts] of recentIncomingFingerprints.entries()) {
      if (now - ts > 10_000) recentIncomingFingerprints.delete(k)
    }
  }
  const handler = agentIncomingMessageHandlers.get(nodeId)
  if (!handler) {
    const queue = pendingIncomingMessages.get(nodeId) ?? []
    queue.push({ content, opts })
    pendingIncomingMessages.set(nodeId, queue)
    return false
  }
  handler(content, opts)
  return true
}

export interface ChatSessionItem {
  id: string
  title: string
  summary?: string
  messages: ChatMessageItem[]
  createdAt: number
}

export interface UseAgentChatProps {
  nodeId: string
  nodeTitle: string
  data: GraphNodeData
  model: string
  reasoningEffort?: string
  maxSteps?: number
  /** 无会话模式（如 ReAct）：每次发送/接收消息时自动删除旧会话，新建干净会话 */
  stateless?: boolean
  extraPayload?: () => Record<string, unknown>
}

const MAX_STORED_TOOL_ARGS_CHARS = 4000
const MAX_STORED_TOOL_RESULT_CHARS = 6000

function trimStoredText(val: string | undefined, maxChars: number): string | undefined {
  if (!val) return val
  return val.length > maxChars ? `${val.slice(0, maxChars)}\n…[已截断 ${val.length - maxChars} 字符]` : val
}

function compactToolCalls(calls?: ChatToolCallRecord[]): ChatToolCallRecord[] | undefined {
  if (!calls || calls.length === 0) return undefined
  return calls.map((tc) => ({
    ...tc,
    ...(tc.args ? { args: trimStoredText(tc.args, MAX_STORED_TOOL_ARGS_CHARS) } : {}),
    ...(tc.result ? { result: trimStoredText(tc.result, MAX_STORED_TOOL_RESULT_CHARS) } : {}),
  }))
}

function compactTraceTimeline(entries?: ChatTraceEntry[]): ChatTraceEntry[] | undefined {
  if (!entries || entries.length === 0) return undefined
  return entries.map((entry) =>
    entry.kind === 'tool'
      ? {
          ...entry,
          ...(entry.args ? { args: trimStoredText(entry.args, MAX_STORED_TOOL_ARGS_CHARS) } : {}),
          ...(entry.result ? { result: trimStoredText(entry.result, MAX_STORED_TOOL_RESULT_CHARS) } : {}),
        }
      : entry,
  )
}

function compactVersionForStorage(v: ChatMessageVersion): ChatMessageVersion {
  const hasTimeline = Boolean(v.traceTimeline && v.traceTimeline.length > 0)
  return {
    content: v.content,
    ...(v.steps && v.steps.length > 0 ? { steps: v.steps } : {}),
    ...(hasTimeline
      ? { traceTimeline: compactTraceTimeline(v.traceTimeline) }
      : {
          ...(v.reasoning ? { reasoning: v.reasoning } : {}),
          ...(v.toolCalls && v.toolCalls.length > 0 ? { toolCalls: compactToolCalls(v.toolCalls) } : {}),
        }),
    ...(v.attachments && v.attachments.length > 0 ? { attachments: v.attachments } : {}),
    ...(v.questionCard ? { questionCard: v.questionCard } : {}),
    createdAt: v.createdAt,
  }
}

/**
 * 去除消息存储中的四倍冗余：
 * 1) 单版本消息（versions.length <= 1）不重复保存 versions 副本（编辑/重生成时按需从消息本体重建首版）；
 * 2) 已有 traceTimeline 时不再重复保存同内容的 toolCalls 与 reasoning；
 * 3) 对超大工具入参/返回做展示级截断（完整上下文由后端 pi_sessions.db 独立维护）。
 */
function compactMessageForStorage(m: ChatMessageItem): ChatMessageItem {
  const hasTimeline = Boolean(m.traceTimeline && m.traceTimeline.length > 0)
  const multiVersions =
    m.versions && m.versions.length > 1 ? m.versions.map(compactVersionForStorage) : undefined
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    ...(m.source ? { source: m.source } : {}),
    ...(m.upstreamSignature ? { upstreamSignature: m.upstreamSignature } : {}),
    ...(m.steps && m.steps.length > 0 ? { steps: m.steps } : {}),
    ...(hasTimeline
      ? { traceTimeline: compactTraceTimeline(m.traceTimeline) }
      : {
          ...(m.reasoning ? { reasoning: m.reasoning } : {}),
          ...(m.toolCalls && m.toolCalls.length > 0 ? { toolCalls: compactToolCalls(m.toolCalls) } : {}),
        }),
    ...(m.attachments && m.attachments.length > 0 ? { attachments: m.attachments } : {}),
    ...(m.questionCard ? { questionCard: m.questionCard } : {}),
    ...(multiVersions
      ? {
          versions: multiVersions,
          activeVersion: typeof m.activeVersion === 'number' ? m.activeVersion : multiVersions.length - 1,
        }
      : {}),
    createdAt: m.createdAt,
  }
}

function compactSessionsForStorage(list: ChatSessionItem[]): ChatSessionItem[] {
  return list.map((s) => ({
    ...s,
    messages: s.messages.map(compactMessageForStorage),
  }))
}

function hasRedundantSessionStorage(raw: string, list: ChatSessionItem[]): boolean {
  if (raw.length < 32_768) return false
  for (const s of list) {
    for (const m of s.messages) {
      if (m.versions && m.versions.length === 1) return true
      if (m.traceTimeline && m.traceTimeline.length > 0 && (m.toolCalls?.length || m.reasoning)) {
        return true
      }
    }
  }
  return false
}

// 工作流和聊天面板共享同一个会话，组件的挂载和卸载不决定任务生命周期。
const conversations = new WeakMap<GraphNodeData, ReturnType<typeof createConversation>>()

function conversationFor(node: FlowNode) {
  const data = node.data
  const existing = conversations.get(data)
  if (existing) return existing
  const graph = useGraphStore()
  const scope = effectScope(true)
  const session = scope.run(() => {
    watch(() => graph.nodes.find((item) => item.id === node.id)?.data, (current) => {
      if (current !== data) scope.stop()
    })
    onScopeDispose(() => conversations.delete(data))
    return createConversation({
      nodeId: node.id,
      get nodeTitle() { return data.title },
      data,
      get model() { return String(data.widgets.model ?? '') },
      get maxSteps() { return Number(data.widgets.maxSteps) || undefined },
      stateless: data.kind === 'agent',
    })
  })!
  conversations.set(data, session)
  return session
}

export function useAgentChat(props: UseAgentChatProps) {
  const node = useGraphStore().nodes.find((item) => item.id === props.nodeId)
  const session = node && (node.data.kind === 'chat-agent' || node.data.kind === 'agent')
    ? conversationFor(node)
    : createConversation(props)
  onMounted(session.viewMounted)
  return session
}

export async function runWorkflowAgent(
  node: FlowNode, content: string, signal: AbortSignal, workflowMedia: UpstreamInputPayload[], requireJsonOutput: boolean,
) {
  signal.throwIfAborted()
  if (!content.trim()) throw new Error('请提供触发消息')
  if (!String(node.data.widgets.model ?? '').trim()) throw new Error('请先选择执行模型')
  const session = conversationFor(node)
  const stop = () => {
    if (signal.reason !== 'detach') session.stopGeneration()
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    if (node.data.kind === 'agent' && node.data.outputs) delete node.data.outputs.TEXT
    await session.sendMessage(content, { workflowInput: true, workflowMedia, requireJsonOutput })
    signal.throwIfAborted()
    if (node.data.state === 'error') throw new Error(node.data.error || '智能体执行失败')
    if (node.data.state === 'idle') throw new Error('对话已停止')
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

function createConversation(props: UseAgentChatProps) {
  const graph = useGraphStore()
  const models = useModelStore()
  const settings = useSettingsStore()
  const confirm = useConfirmStore()
  const toast = useToastStore()

  const activeSubNodeIds = new Set<string>()
  let disposed = false

  function setSelfNodeState(next: GraphNodeData['state'], error?: string) {
    const selfNode = graph.nodes.find((n) => n.id === props.nodeId)
    if (disposed || !selfNode || selfNode.data !== props.data) return
    selfNode.data.state = next
    selfNode.data.error = error
  }

  function finishRunningStates(selfTarget: GraphNodeData['state'] = 'idle', selfError?: string) {
    const selfNode = graph.nodes.find((n) => n.id === props.nodeId)
    if (disposed || selfNode?.data !== props.data) return
    if (selfNode && (selfNode.data.state === 'running' || selfTarget === 'done' || selfTarget === 'error')) {
      selfNode.data.state = selfTarget
      selfNode.data.error = selfTarget === 'error' ? selfError : undefined
    }
    for (const subId of activeSubNodeIds) {
      if (bgRunningNodeIds.has(subId)) continue
      const sub = graph.nodes.find((n) => n.id === subId)
      if (sub && sub.data.state === 'running') {
        sub.data.state = 'idle'
      }
    }
    activeSubNodeIds.clear()
  }

  function applyLivePatches(patches: Array<{ nodeId: string; key: string; value: string }>) {
    applyNodeWidgetPatches(graph, patches, activeSubNodeIds)
  }

  const upstreamInputs = computed<UpstreamInputPayload[]>(() =>
    extractUpstreamInputsForNode(graph.nodes, graph.edges, props.nodeId),
  )

  function buildUpstreamSeedMessage(inputs: UpstreamInputPayload[]): ChatMessageItem | null {
    const values = inputs.map((i) => i.value.trim()).filter(Boolean)
    if (values.length === 0) return null

    return {
      id: `msg-upstream-${Date.now()}`,
      role: 'user',
      source: 'upstream',
      upstreamSignature: JSON.stringify(inputs),
      content: values.join('\n\n'),
      createdAt: Date.now(),
    }
  }

  function createDefaultSession(index = 1): ChatSessionItem {
    return {
      id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `会话 ${index}`,
      messages: [],
      createdAt: Date.now(),
    }
  }

  const sessions = computed<ChatSessionItem[]>(() => {
    const raw = props.data.widgets.sessionsJson
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed
            .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
            .map((x, idx) => ({
              id: String(x.id ?? `sess-${idx + 1}`),
              title: String(x.title ?? `会话 ${idx + 1}`),
              summary: typeof x.summary === 'string' ? x.summary : undefined,
              messages: Array.isArray(x.messages) ? (x.messages as ChatMessageItem[]) : [],
              createdAt: typeof x.createdAt === 'number' ? x.createdAt : Date.now(),
            }))
        }
      } catch {
        /* fall through */
      }
    }
    return []
  })

  watch(
    sessions,
    (list) => {
      if (list.length === 0) {
        const initial = createDefaultSession(1)
        graph.updateWidget(props.nodeId, 'sessionsJson', JSON.stringify([initial]))
        graph.updateWidget(props.nodeId, 'activeSessionId', initial.id)
        return
      }
      const raw = typeof props.data.widgets.sessionsJson === 'string' ? props.data.widgets.sessionsJson : ''
      if (raw && hasRedundantSessionStorage(raw, list)) {
        const compactedJson = JSON.stringify(compactSessionsForStorage(list))
        if (compactedJson.length + 4096 < raw.length) {
          graph.updateWidget(props.nodeId, 'sessionsJson', compactedJson)
        }
      }
    },
    { immediate: true },
  )

  // 会话草稿按会话 ID 暂存
  const draftsBySession = ref<Record<string, string>>({})
  const inputText = ref('')

  const activeSessionId = computed({
    get: () => {
      const saved = String(props.data.widgets.activeSessionId ?? '')
      if (saved && sessions.value.some((s) => s.id === saved)) return saved
      return sessions.value[0]?.id ?? ''
    },
    set: (v: string) => {
      const prevId = activeSessionId.value
      if (prevId && prevId !== v) {
        draftsBySession.value[prevId] = inputText.value
        inputText.value = draftsBySession.value[v] ?? ''
      }
      graph.updateWidget(props.nodeId, 'activeSessionId', v)
    },
  })

  const activeSession = computed<ChatSessionItem | undefined>(() =>
    sessions.value.find((s) => s.id === activeSessionId.value) ?? sessions.value[0],
  )

  // 会话重命名状态
  const renamingSession = ref(false)
  const renameDraft = ref('')

  function startRenameSession() {
    if (!activeSession.value || sending.value || compacting.value) return
    renameDraft.value = activeSession.value.title
    renamingSession.value = true
  }

  function commitRenameSession() {
    const nextTitle = renameDraft.value.trim()
    if (nextTitle && activeSession.value) {
      updateActiveSession((s) => ({ ...s, title: nextTitle }))
    }
    renamingSession.value = false
  }

  function persistSessions(next: ChatSessionItem[]) {
    graph.updateWidget(props.nodeId, 'sessionsJson', JSON.stringify(compactSessionsForStorage(next)))
  }

  function updateActiveSession(updater: (sess: ChatSessionItem) => ChatSessionItem) {
    const curId = activeSessionId.value
    if (!curId) return
    const next = sessions.value.map((s) =>
      s.id === curId ? updater({ ...s, messages: [...s.messages] }) : s,
    )
    persistSessions(next)
  }

  function createSession() {
    if (sending.value || compacting.value) return
    const nextSess = createDefaultSession(sessions.value.length + 1)
    persistSessions([...sessions.value, nextSess])
    activeSessionId.value = nextSess.id
    summaryExpanded.value = false
    renamingSession.value = false
  }

  async function deleteActiveSession() {
    if (sending.value || compacting.value) return
    const cur = activeSession.value
    if (!cur) return
    if (sessions.value.length <= 1) {
      await clearActiveSession()
      return
    }
    const ok = await confirm.ask({
      title: `删除「${cur.title}」？`,
      message: `该会话包含 ${cur.messages.length} 条记录，删除后无法恢复。`,
      confirmLabel: '删除会话',
      danger: true,
    })
    if (!ok) return
    delete draftsBySession.value[cur.id]
    void deleteAgentSession(settings.normalizedUrl, cur.id).catch(() => {})
    if (props.data.kind === 'goal-agent') {
      void useGoalTaskTreeStore().clearSession(settings.normalizedUrl, cur.id)
    }
    const remaining = sessions.value.filter((s) => s.id !== cur.id)
    persistSessions(remaining)
    activeSessionId.value = remaining[0]?.id ?? ''
  }

  async function clearActiveSession() {
    if (sending.value || compacting.value) return
    const cur = activeSession.value
    if (!cur || (cur.messages.length === 0 && !cur.summary)) return
    const ok = await confirm.ask({
      title: `清空「${cur.title}」的聊天记录？`,
      message: '将清空当前会话的所有消息与历史摘要，无法恢复。',
      confirmLabel: '清空',
      danger: true,
    })
    if (!ok) return
    void resetAgentSession(settings.normalizedUrl, cur.id).catch(() => {})
    // 清空后换一个全新会话 ID，确保后续给子智能体发消息时子智能体也同步开新会话
    const freshId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const nextList = sessions.value.map((s) =>
      s.id === cur.id ? { ...s, id: freshId, messages: [], summary: undefined } : s,
    )
    persistSessions(nextList)
    activeSessionId.value = freshId
    summaryExpanded.value = false
    if (props.data.kind === 'goal-agent') {
      void useGoalTaskTreeStore().clearSession(settings.normalizedUrl, cur.id)
    }
    toast.push('info', '已清空当前会话记录')
  }

  function buildModelConfigPayload(chosenModel: string) {
    const owner = models.providers.find((p) => p.models.some((m) => m.id === chosenModel))
    return {
      model: chosenModel,
      ...(owner
        ? {
            modelProvider: owner.id,
            modelProtocol: owner.protocol,
            apiBaseUrl: owner.baseURL,
            apiKeyEnv: owner.apiKeyEnv,
            ...(owner.protocol === 'local-cli' && owner.cli
              ? { cliConfig: JSON.stringify(owner.cli) }
              : {}),
            ...(owner.protocol === 'acp' && owner.acp
              ? { acpConfig: JSON.stringify(owner.acp) }
              : {}),
          }
        : {}),
    }
  }

  function enrichToolStep<
    T extends { type?: string; params: Record<string, string | number | boolean> },
  >(step: T): T {
    const extra: Record<string, string> = {}

    const modelId = typeof step.params.model === 'string' ? step.params.model : ''
    const owner = modelId
      ? models.providers.find((p) => p.models.some((m) => m.id === modelId))
      : undefined
    if (owner) {
      extra.modelProvider = owner.id
      extra.modelProtocol = owner.protocol
      extra.apiBaseUrl = owner.baseURL
      extra.apiKeyEnv = owner.apiKeyEnv
      if (owner.protocol === 'local-cli' && owner.cli) {
        extra.cliConfig = JSON.stringify(owner.cli)
      } else if (owner.protocol === 'acp' && owner.acp) {
        extra.acpConfig = JSON.stringify(owner.acp)
      }
    }

    const agentModelId =
      typeof step.params.agentModel === 'string' ? step.params.agentModel : ''
    const agentOwner = agentModelId
      ? models.providers.find((p) => p.models.some((m) => m.id === agentModelId))
      : undefined
    if (agentOwner) {
      extra.agentModelProvider = agentOwner.id
      extra.agentModelProtocol = agentOwner.protocol
      extra.agentApiBaseUrl = agentOwner.baseURL
      extra.agentApiKeyEnv = agentOwner.apiKeyEnv
      if (agentOwner.protocol === 'local-cli' && agentOwner.cli) {
        extra.agentCliConfig = JSON.stringify(agentOwner.cli)
      } else if (agentOwner.protocol === 'acp' && agentOwner.acp) {
        extra.agentAcpConfig = JSON.stringify(agentOwner.acp)
      }
    }

    // 补全 Jev 判断 / 数据过滤 / 质量评判 节点的全局 Jev 配置（endpoint / model / apiKeyEnv）
    if (
      (step.type === 'jev-judge' || step.type === 'data-filter' || step.type === 'quality-judge') &&
      settings.jevConfig
    ) {
      // 质量评判统一走设置里配置好的全局 Jev
      const rawNodeModel = step.type === 'quality-judge' ? '' : step.params.model
      const nodeModel = typeof rawNodeModel === 'string' ? rawNodeModel.trim() : ''
      const effectiveModel = nodeModel || settings.jevConfig.model || 'gemini-decision-1'
      extra.jevModel = effectiveModel
      if (settings.jevConfig.endpoint) {
        extra.jevEndpoint = settings.jevConfig.endpoint
      } else {
        extra.jevEndpoint = 'https://generativelanguage.googleapis.com/v1beta/decisions'
      }
      if (settings.jevConfig.apiKeyEnv) extra.jevApiKeyEnv = settings.jevConfig.apiKeyEnv
    }

    // 递归补全子智能体（ReAct / 智能体）自身挂载工具的模型与凭据配置
    if (typeof step.params.agentToolsJson === 'string') {
      try {
        const parsed = JSON.parse(step.params.agentToolsJson) as Array<{
          step?: { type?: string; params: Record<string, string | number | boolean> }
          [k: string]: unknown
        }>
        if (Array.isArray(parsed)) {
          const enriched = parsed.map((sub) =>
            sub?.step ? { ...sub, step: enrichToolStep(sub.step) } : sub,
          )
          extra.agentToolsJson = JSON.stringify(enriched)
        }
      } catch {
        /* ignore */
      }
    }

    if (Object.keys(extra).length === 0) return step
    return {
      ...step,
      params: {
        ...step.params,
        ...extra,
      },
    }
  }

  function enrichBoundTools(
    rawTools: ReturnType<typeof extractBoundToolsForNode>,
  ) {
    return rawTools.map((entry) => {
      if (!entry.step) return entry
      return {
        ...entry,
        step: enrichToolStep(entry.step),
      }
    })
  }

  // 对话、流式中断、智能滚底状态
  const sending = ref(false)
  const compacting = ref(false)
  const liveLog = ref('')
  const liveToolCalls = ref<ChatToolCallRecord[]>([])
  const liveReasoning = ref('')
  const liveTraceTimeline = ref<ChatTraceEntry[]>([])
  const summaryExpanded = ref(false)
  const expandedSteps = ref<Record<string, boolean>>({})
  const expandedToolCalls = ref<Record<string, boolean>>({})
  const copiedMsgId = ref<string | null>(null)
  const copiedToolKey = ref<string | null>(null)
  const chatBodyRef = ref<HTMLElement | null>(null)
  const isNearBottom = ref(true)
  let activeAbortController: AbortController | null = null
  const hydratedToolSessions = new Set<string>()

  // 消息编辑状态
  const editingMsgId = ref<string | null>(null)
  const editingMsgText = ref('')

  // 附件状态（拖拽 / 粘贴 / 文件选择）
  const draftAttachments = ref<ChatAttachmentItem[]>([])
  const draggingOver = ref(false)
  const fileInputRef = ref<HTMLInputElement | null>(null)

  function onChatScroll() {
    const el = chatBodyRef.value
    if (!el) return
    isNearBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48
  }

  function scrollStepListsToBottom(root: HTMLElement | null) {
    if (!root) return
    const stepBoxes = root.querySelectorAll<HTMLElement>('[data-step-scroll]')
    for (const box of stepBoxes) {
      box.scrollTop = box.scrollHeight
    }
  }

  function scrollToBottom(force = false) {
    if (!force && !isNearBottom.value) return
    void nextTick(() => {
      const el = chatBodyRef.value
      if (el) {
        scrollStepListsToBottom(el)
        el.scrollTop = el.scrollHeight
        isNearBottom.value = true
      }
      if (!chatBodyRef.value) return
      requestAnimationFrame(() => {
        const el2 = chatBodyRef.value
        if (el2) {
          scrollStepListsToBottom(el2)
          el2.scrollTop = el2.scrollHeight
          isNearBottom.value = true
        }
      })
    })
  }

  // 初次挂载、切换会话、收到新消息/后台派发消息或流式步骤更新时，自动滚到最底部
  function viewMounted() {
    scrollToBottom(true)
    void hydrateSessionToolCalls(activeSessionId.value)
  }
  watch(
    () => activeSessionId.value,
    (sid) => {
      if (sid) void hydrateSessionToolCalls(sid)
    },
  )
  watch(
    () => [activeSessionId.value, props.data.widgets.sessionsJson, liveLog.value, liveToolCalls.value.length, sending.value] as const,
    () => {
      scrollToBottom(true)
    },
    { flush: 'post' },
  )

  async function hydrateSessionToolCalls(sessionId: string) {
    const sid = (sessionId || '').trim()
    if (!sid || hydratedToolSessions.has(sid)) return
    const cur = sessions.value.find((s) => s.id === sid)
    if (!cur) return
    const assistantIndices = cur.messages
      .map((m, idx) => (m.role === 'assistant' ? idx : -1))
      .filter((idx) => idx >= 0)
    if (assistantIndices.length === 0) return
    // 如果所有助手消息都已有 toolCalls 或 traceTimeline，无需回填
    const needsHydrate = assistantIndices.some((idx) => {
      const msg = cur.messages[idx]
      return msg.toolCalls === undefined && !(msg.traceTimeline && msg.traceTimeline.length > 0)
    })
    if (!needsHydrate) {
      hydratedToolSessions.add(sid)
      return
    }
    hydratedToolSessions.add(sid)
    try {
      const turns = await fetchAgentSessionToolCalls(settings.normalizedUrl, sid)
      if (!turns.length || !turns.some((t) => t.length > 0)) return
      const offset = assistantIndices.length - turns.length
      let changed = false
      const nextSessions = sessions.value.map((s) => {
        if (s.id !== sid) return s
        const nextMsgs = s.messages.map((m, mIdx) => {
          if (
            m.role !== 'assistant' ||
            (m.toolCalls && m.toolCalls.length > 0) ||
            (m.traceTimeline && m.traceTimeline.length > 0)
          ) {
            return m
          }
          const aPos = assistantIndices.indexOf(mIdx)
          if (aPos < 0) return m
          const turnIdx = aPos - offset
          if (turnIdx < 0 || turnIdx >= turns.length) return m
          const turnCalls = turns[turnIdx]
          if (!turnCalls || turnCalls.length === 0) return m
          changed = true
          return {
            ...m,
            toolCalls: turnCalls,
          }
        })
        return { ...s, messages: nextMsgs }
      })
      if (changed) {
        persistSessions(nextSessions)
      }
    } catch {
      /* ignore */
    }
  }

  function toggleStepTrace(msgId: string) {
    const currentlyExpanded = expandedSteps.value[msgId] !== false
    expandedSteps.value = {
      ...expandedSteps.value,
      [msgId]: !currentlyExpanded,
    }
  }

  function toggleToolCallDetail(key: string) {
    expandedToolCalls.value = {
      ...expandedToolCalls.value,
      [key]: !expandedToolCalls.value[key],
    }
  }

  async function copyToolText(text: string, key: string) {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      copiedToolKey.value = key
      setTimeout(() => {
        if (copiedToolKey.value === key) copiedToolKey.value = null
      }, 1200)
    } catch {
      /* ignore */
    }
  }

  function parseStepLine(line: string): { tag: string; text: string; tone: string } {
    const m = line.match(/^\[([^\]]+)\]\s*(.*)$/)
    if (!m) return { tag: '步骤', text: line, tone: 'bg-ui-800 text-ui-300' }
    const tag = m[1]
    const text = m[2] || line
    let tone = 'bg-ui-800 text-ui-300'
    if (/生图|图片/.test(tag)) tone = 'bg-fuchsia-500/15 text-fuchsia-300'
    else if (/语音/.test(tag)) tone = 'bg-amber-500/15 text-amber-300'
    else if (/API|工具/.test(tag)) tone = 'bg-emerald-500/15 text-emerald-300'
    else if (/素材/.test(tag)) tone = 'bg-orange-500/15 text-orange-300'
    else if (/知识库|记忆/.test(tag)) tone = 'bg-indigo-500/15 text-indigo-300'
    else if (/分镜|启动/.test(tag)) tone = 'bg-accent/15 text-accent-hi'
    else if (/上下文/.test(tag)) tone = 'bg-cyan-500/15 text-cyan-300'
    return { tag, text, tone }
  }

  const liveStepRows = computed(() =>
    liveLog.value
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map(parseStepLine),
  )

  async function copyMessage(msg: ChatMessageItem) {
    try {
      await navigator.clipboard.writeText(msg.content)
      copiedMsgId.value = msg.id
      setTimeout(() => {
        if (copiedMsgId.value === msg.id) copiedMsgId.value = null
      }, 1200)
    } catch {
      /* ignore */
    }
  }

  // 附件读取（图片转压缩 DataURL，文本/代码/JSON 读取文本）
  async function addFilesToDraft(files: FileList | File[]) {
    const list = Array.from(files)
    for (const file of list) {
      if (draftAttachments.value.length >= 6) {
        toast.push('warning', '单次最多附带 6 个文件')
        break
      }
      const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result ?? ''))
          reader.onerror = () => resolve('')
          reader.readAsDataURL(file)
        })
        if (dataUrl) {
          draftAttachments.value.push({
            id,
            name: file.name || '粘贴图片.png',
            kind: 'image',
            mime: file.type,
            dataUrl,
          })
        }
      } else if (
        file.type.startsWith('text/') ||
        /\.(txt|md|json|csv|py|ts|tsx|js|jsx|vue|html|css|yml|yaml|xml|sql|log)$/i.test(file.name)
      ) {
        const textContent = await file.text().catch(() => '')
        draftAttachments.value.push({
          id,
          name: file.name,
          kind: 'text',
          mime: file.type || 'text/plain',
          textContent: textContent.slice(0, 16_000),
        })
      } else {
        draftAttachments.value.push({
          id,
          name: file.name,
          kind: 'file',
          mime: file.type,
        })
      }
    }
  }

  function removeDraftAttachment(attId: string) {
    draftAttachments.value = draftAttachments.value.filter((a) => a.id !== attId)
  }

  function onFileInputChange(e: Event) {
    const input = e.target as HTMLInputElement
    if (input.files && input.files.length > 0) {
      void addFilesToDraft(input.files)
    }
    input.value = ''
  }

  function onPaste(e: ClipboardEvent) {
    const files = e.clipboardData?.files
    if (files && files.length > 0) {
      void addFilesToDraft(files)
    }
  }

  function onDrop(e: DragEvent) {
    draggingOver.value = false
    const files = e.dataTransfer?.files
    if (files && files.length > 0) {
      void addFilesToDraft(files)
    }
  }

  // 分支版本切换
  function getVersionInfo(msg: ChatMessageItem): { total: number; index: number } {
    const total = msg.versions?.length ?? 1
    if (total <= 1) return { total: 1, index: 0 }
    const idx = typeof msg.activeVersion === 'number' ? msg.activeVersion : total - 1
    return { total, index: Math.max(0, Math.min(total - 1, idx)) }
  }

  function switchMessageVersion(msgId: string, delta: -1 | 1) {
    if (sending.value) return
    updateActiveSession((s) => ({
      ...s,
      messages: s.messages.map((m) => {
        if (m.id !== msgId || !m.versions || m.versions.length <= 1) return m
        const info = getVersionInfo(m)
        const nextIdx = Math.max(0, Math.min(m.versions.length - 1, info.index + delta))
        const chosen = m.versions[nextIdx]
        return {
          ...m,
          activeVersion: nextIdx,
          content: chosen.content,
          steps: chosen.steps,
          toolCalls: chosen.toolCalls,
          reasoning: chosen.reasoning,
          traceTimeline: chosen.traceTimeline,
          questionCard: chosen.questionCard,
          attachments: chosen.attachments,
        }
      }),
    }))
  }

  interface QueuedChatMessage {
    id: string
    content: string
    attachments?: ChatAttachmentItem[]
    source: 'user' | 'agent'
    opts?: IncomingAgentMessageOptions
  }

  /** 统一串行消息队列（同时覆盖用户手动发消息与智能体间互发消息，等上一条发完才到下一条） */
  const queuedMessages = ref<QueuedChatMessage[]>([])
  /** 用户主动停止后暂停队列自动发送，保留排队消息供编辑/删除或手动继续 */
  const queuePaused = ref(false)
  const editingQueuedId = ref<string | null>(null)
  const editingQueuedText = ref('')

  function ensureAndSwitchSession(sessionId?: string, createIfMissing?: boolean) {
    const reqSid = (sessionId ?? '').trim()
    if (!reqSid) return
    const list = sessions.value
    if (list.some((s) => s.id === reqSid)) {
      if (activeSessionId.value !== reqSid) activeSessionId.value = reqSid
      return
    }
    if (!createIfMissing) return
    if (list.length === 1 && list[0].messages.length === 0) {
      persistSessions([{ ...list[0], id: reqSid }])
    } else {
      persistSessions([
        ...list,
        { id: reqSid, title: `会话 ${list.length + 1}`, messages: [], createdAt: Date.now() },
      ])
    }
    activeSessionId.value = reqSid
  }

  function drainMessageQueue() {
    if (sending.value || compacting.value || queuePaused.value || queuedMessages.value.length === 0) return
    if (editingQueuedId.value && queuedMessages.value[0]?.id === editingQueuedId.value) return
    const [next, ...rest] = queuedMessages.value
    queuedMessages.value = rest
    if (!next || (!next.content.trim() && !(next.attachments && next.attachments.length > 0))) {
      if (queuedMessages.value.length > 0) drainMessageQueue()
      return
    }
    void sendMessage(next.content, next.opts, next.attachments)
  }

  /** 外部/消息输入口触发与用户手动发送共用同一个 sendMessage 函数 */
  function handleIncomingMessage(content: string, opts?: IncomingAgentMessageOptions) {
    void sendMessage(content, opts)
  }

  function removeQueuedMessage(id: string) {
    queuedMessages.value = queuedMessages.value.filter((item) => item.id !== id)
    if (editingQueuedId.value === id) {
      editingQueuedId.value = null
      editingQueuedText.value = ''
    }
    if (queuedMessages.value.length === 0) {
      queuePaused.value = false
    } else if (!sending.value && !compacting.value && !queuePaused.value) {
      drainMessageQueue()
    }
  }

  function startEditQueuedMessage(item: QueuedChatMessage) {
    editingQueuedId.value = item.id
    editingQueuedText.value = item.content
  }

  function cancelEditQueuedMessage() {
    editingQueuedId.value = null
    editingQueuedText.value = ''
    if (!sending.value && !compacting.value && !queuePaused.value && queuedMessages.value.length > 0) {
      drainMessageQueue()
    }
  }

  function saveEditQueuedMessage(id: string) {
    const target = queuedMessages.value.find((item) => item.id === id)
    if (!target) {
      cancelEditQueuedMessage()
      return
    }
    const nextText = editingQueuedText.value.trim()
    if (!nextText && !(target.attachments && target.attachments.length > 0)) return
    queuedMessages.value = queuedMessages.value.map((item) =>
      item.id === id ? { ...item, content: nextText } : item,
    )
    editingQueuedId.value = null
    editingQueuedText.value = ''
    if (!sending.value && !compacting.value && !queuePaused.value && queuedMessages.value.length > 0) {
      drainMessageQueue()
    }
  }

  function resumeMessageQueue() {
    editingQueuedId.value = null
    editingQueuedText.value = ''
    queuePaused.value = false
    drainMessageQueue()
  }

  function stopGeneration() {
    if (!activeAbortController && !sending.value && !queuedMessages.value.length && !bgRunningNodeIds.has(props.nodeId)) return
    if (queuedMessages.value.length > 0) {
      queuePaused.value = true
    }
    if (activeAbortController) {
      activeAbortController.abort()
      activeAbortController = null
    }
    void fetch(`${settings.normalizedUrl}/api/agent/cancel-node`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId: props.nodeId }),
    }).catch(() => {})
    sending.value = false
    finishRunningStates('idle')
  }

  const applyExternalLiveToolCalls = (calls: ChatToolCallRecord[]) => {
    liveToolCalls.value = calls
    if (calls.length > 0) scrollToBottom(true)
  }

  const applyExternalLiveReasoning = (reasoning: string) => {
    liveReasoning.value = reasoning
    if (reasoning) scrollToBottom(true)
  }

  const applyExternalLiveTraceTimeline = (entries: ChatTraceEntry[]) => {
    liveTraceTimeline.value = entries
    if (entries.length > 0) scrollToBottom(true)
  }

  activeAgentStopFns.add(stopGeneration)
  agentIncomingMessageHandlers.set(props.nodeId, handleIncomingMessage)
  agentLiveToolCallsHandlers.set(props.nodeId, applyExternalLiveToolCalls)
  agentLiveReasoningHandlers.set(props.nodeId, applyExternalLiveReasoning)
  agentLiveTraceTimelineHandlers.set(props.nodeId, applyExternalLiveTraceTimeline)
  const buffered = pendingIncomingMessages.get(props.nodeId)
  if (buffered && buffered.length > 0) {
    pendingIncomingMessages.delete(props.nodeId)
    for (const item of buffered) {
      handleIncomingMessage(item.content, item.opts)
    }
  }

  onScopeDispose(() => {
    disposed = true
    activeAgentStopFns.delete(stopGeneration)
    if (agentIncomingMessageHandlers.get(props.nodeId) === handleIncomingMessage) {
      agentIncomingMessageHandlers.delete(props.nodeId)
    }
    if (agentLiveToolCallsHandlers.get(props.nodeId) === applyExternalLiveToolCalls) {
      agentLiveToolCallsHandlers.delete(props.nodeId)
    }
    if (agentLiveReasoningHandlers.get(props.nodeId) === applyExternalLiveReasoning) {
      agentLiveReasoningHandlers.delete(props.nodeId)
    }
    if (agentLiveTraceTimelineHandlers.get(props.nodeId) === applyExternalLiveTraceTimeline) {
      agentLiveTraceTimelineHandlers.delete(props.nodeId)
    }
    activeAbortController?.abort()
  })

  async function compactActiveSession() {
    if (sending.value || compacting.value) return
    const cur = activeSession.value
    if (!cur || cur.messages.length === 0) {
      toast.push('info', '当前会话暂无可压缩的聊天记录')
      return
    }
    const chosenModel = props.model.trim()
    if (!chosenModel) {
      toast.push('warning', '请先选择执行模型')
      return
    }
    compacting.value = true
    try {
      const data = await compactAgentSession(settings.normalizedUrl, {
        sessionId: cur.id,
        previousSummary: cur.summary,
        messages: cur.messages.map((m) => ({ role: m.role, content: m.content })),
        modelConfig: buildModelConfigPayload(chosenModel),
      })
      const keptLen = data.keptMessages?.length ?? 0
      const keptItems = keptLen > 0 ? cur.messages.slice(-keptLen) : []
      updateActiveSession((s) => ({
        ...s,
        summary: data.summary ?? s.summary,
        messages: keptItems,
      }))
      summaryExpanded.value = true
      toast.push(
        'success',
        `已压缩 ${data.compressedCount ?? cur.messages.length} 条记录`,
        keptLen > 0 ? `保留最近 ${keptLen} 条原文` : '全部已归档为摘要',
      )
    } catch (err) {
      toast.push('error', '压缩聊天记录失败', err instanceof Error ? err.message : String(err))
    } finally {
      compacting.value = false
    }
  }

  // 统一的流式请求执行器（供发送、重新生成、编辑重发共用）
  async function runAgentStreamTurn(opts: {
    message: string
    history: Array<{ role: 'user' | 'assistant'; content: string }>
    summary?: string
    attachments?: ChatAttachmentItem[]
    replaceAssistantId?: string
    resetSessionHistory?: boolean
    truncateToUserTurns?: number
    workflowInput?: boolean
    workflowMedia?: UpstreamInputPayload[]
    requireJsonOutput?: boolean
    upstreamUpdated?: boolean
    goalTreeNodeId?: string
    subAgentParams?: Record<string, string | number | boolean>
    reportBackTo?: IncomingAgentMessageOptions['reportBackTo']
  }) {
    const chosenModel = props.model.trim()
    if (!chosenModel) {
      toast.push('warning', '请先选择执行模型')
      return
    }

    sending.value = true
    liveLog.value = '[启动] 智能体思考中…'
    liveToolCalls.value = []
    liveReasoning.value = ''
    liveTraceTimeline.value = []
    setSelfNodeState('running')
    const controller = new AbortController()
    activeAbortController = controller
    scrollToBottom(true)

    // 若当前节点已在计划表中（哪怕之前为「完成」态），收到/发送新消息时立刻变回「进行中」
    const goalTreeStore = useGoalTaskTreeStore()
    const hintedGoalSid = String(opts.subAgentParams?.__goalSessionId ?? '').trim()
    const matchedTreeNode = opts.goalTreeNodeId
      ? goalTreeStore.nodes.find((n) => n.id === opts.goalTreeNodeId)
      : (hintedGoalSid
          ? [...goalTreeStore.nodesForSession(hintedGoalSid)]
              .reverse()
              .find((n) => n.toNodeId === props.nodeId)
          : undefined) ??
        [...goalTreeStore.nodes].reverse().find((n) => n.toNodeId === props.nodeId)
    const effectiveTreeNodeId = opts.goalTreeNodeId || matchedTreeNode?.id
    if (effectiveTreeNodeId) {
      void goalTreeStore.reportNodeUpdate(settings.normalizedUrl, {
        id: effectiveTreeNodeId,
        status: 'running',
      })
    }

    try {
      const boundTools = enrichBoundTools(
        extractBoundToolsForNode(graph.nodes, graph.edges, props.nodeId),
      )
      const curUpstream = opts.workflowMedia ?? upstreamInputs.value
      // 若本轮上游输入有新增/变更，传 false 让后端把最新上游输入随本轮消息一起发给模型（兼容持久会话）
      const upstreamInjectedInHistory = opts.workflowInput || opts.upstreamUpdated
        ? false
        : Boolean(activeSession.value?.messages.some((m) => m.source === 'upstream'))
      const extra = props.extraPayload ? props.extraPayload() : {}
      let finalReply = ''
      let finalSteps: string[] = []
      let finalToolCalls: ChatToolCallRecord[] = []
      let finalReasoning = ''
      let finalTraceTimeline: ChatTraceEntry[] = []
      let finalQuestionCard: AgentQuestionCardData | undefined
      let compactedState: { summary: string; keptCount: number } | undefined
      let streamError = ''

      await streamAgentChatTurn(
        settings.normalizedUrl,
        {
          nodeId: props.nodeId,
          nodeTitle: props.nodeTitle,
          sessionId: activeSession.value?.id,
          sessionTitle: activeSession.value?.title,
          ...(opts.resetSessionHistory ? { resetSessionHistory: true } : {}),
          ...(typeof opts.truncateToUserTurns === 'number'
            ? { truncateToUserTurns: opts.truncateToUserTurns }
            : {}),
          message: opts.message,
          requireJsonOutput: opts.requireJsonOutput,
          history: opts.history,
          summary: opts.summary,
          ...(typeof props.maxSteps === 'number' && props.maxSteps > 0 ? { maxSteps: props.maxSteps } : {}),
          parallelTools: graph.nodes.find((n) => n.id === props.nodeId)?.data.widgets?.parallelTools === true,
          reasoningEffort:
            (props.reasoningEffort ??
              String(graph.nodes.find((n) => n.id === props.nodeId)?.data.widgets?.reasoningEffort ?? '')) ||
            undefined,
          subAgentParams: (() => {
            const selfNode = graph.nodes.find((n) => n.id === props.nodeId)
            const compIntro = selfNode ? (NODE_DEFS[selfNode.data.kind]?.description ?? '').trim() : ''
            const agentDesc = String(selfNode?.data.widgets?.agentDescription ?? '').trim()
            const builtinMem = String(selfNode?.data.widgets?.builtinMemory ?? '').trim()
            const rawOutForm = String(selfNode?.data.widgets?.outputFormConfig ?? '').trim()
            return {
              ...(opts.subAgentParams ?? {}),
              __workflowName: graph.workflowName || '默认工作流',
              ...(compIntro ? { __componentIntro: compIntro } : {}),
              ...(agentDesc ? { agentDescription: agentDesc } : {}),
              ...(builtinMem ? { builtinMemory: builtinMem } : {}),
              ...(rawOutForm ? { outputFormConfig: rawOutForm } : {}),
            }
          })(),
          boundTools,
          ...(curUpstream.length > 0 ? { upstreamInputs: curUpstream, upstreamInjectedInHistory } : {}),
          attachments: opts.attachments?.map((a) => ({
            name: a.name,
            kind: a.kind,
            mime: a.mime,
            dataUrl: a.dataUrl,
            textContent: a.textContent,
          })),
          modelConfig: buildModelConfigPayload(chosenModel),
          ...extra,
        },
        {
          signal: controller.signal,
          onEvent: (ev) => {
            if (disposed || controller.signal.aborted) return
            if (ev.type === 'progress' && typeof ev.logText === 'string') {
              liveLog.value = ev.logText
              scrollToBottom(true)
            } else if (ev.type === 'tool-calls' && Array.isArray(ev.toolCalls)) {
              liveToolCalls.value = ev.toolCalls
              scrollToBottom(true)
            } else if (ev.type === 'reasoning' && typeof ev.reasoning === 'string') {
              liveReasoning.value = ev.reasoning
              scrollToBottom(true)
            } else if (ev.type === 'trace-timeline' && Array.isArray(ev.traceTimeline)) {
              liveTraceTimeline.value = ev.traceTimeline
              scrollToBottom(true)
            } else if (ev.type === 'widget-sync' && Array.isArray(ev.patches)) {
              applyLivePatches(ev.patches)
            } else if (ev.type === 'done') {
              finalReply = ev.reply ?? ''
              finalSteps = Array.isArray(ev.stepsLog) ? ev.stepsLog : []
              finalToolCalls = Array.isArray(ev.toolCalls) ? ev.toolCalls : [...liveToolCalls.value]
              finalReasoning = (typeof ev.reasoning === 'string' ? ev.reasoning : liveReasoning.value).trim()
              finalTraceTimeline = Array.isArray(ev.traceTimeline)
                ? ev.traceTimeline
                : [...liveTraceTimeline.value]
              if (ev.questionCard && Array.isArray(ev.questionCard.questions) && ev.questionCard.questions.length > 0) {
                finalQuestionCard = ev.questionCard
              }
              if (ev.compactedState) compactedState = ev.compactedState
              if (Array.isArray(ev.widgetPatches)) {
                applyLivePatches(ev.widgetPatches)
              }
            } else if (ev.type === 'error') {
              streamError = ev.error || '智能体执行失败'
            }
          },
        },
      )

      if (disposed) return
      controller.signal.throwIfAborted()
      if (streamError) {
        throw new Error(streamError)
      }

      const newVersion: ChatMessageVersion = {
        content: finalReply.trim(),
        steps: finalSteps.length > 0 ? finalSteps : undefined,
        toolCalls: finalToolCalls.length > 0 ? finalToolCalls : undefined,
        reasoning: finalReasoning || undefined,
        traceTimeline: finalTraceTimeline.length > 0 ? finalTraceTimeline : undefined,
        questionCard: finalQuestionCard,
        createdAt: Date.now(),
      }

      const hasAssistantPayload = Boolean(
        newVersion.content ||
          newVersion.reasoning ||
          (newVersion.traceTimeline && newVersion.traceTimeline.length > 0) ||
          (newVersion.toolCalls && newVersion.toolCalls.length > 0) ||
          (newVersion.steps && newVersion.steps.length > 0) ||
          newVersion.questionCard,
      )

      if (hasAssistantPayload || opts.replaceAssistantId || compactedState) {
        updateActiveSession((s) => {
          let nextMessages = [...s.messages]
          let nextSummary = s.summary
          if (compactedState) {
            nextSummary = compactedState.summary
            const keepTotal = compactedState.keptCount + 1 // 保留刚发送的用户消息
            if (nextMessages.length > keepTotal) {
              nextMessages = nextMessages.slice(-keepTotal)
            }
          }

          if (opts.replaceAssistantId) {
            nextMessages = nextMessages.map((m) => {
              if (m.id !== opts.replaceAssistantId) return m
              const prevVersions: ChatMessageVersion[] =
                m.versions && m.versions.length > 0
                  ? [...m.versions]
                  : [
                      {
                        content: m.content,
                        steps: m.steps,
                        toolCalls: m.toolCalls,
                        reasoning: m.reasoning,
                        traceTimeline: m.traceTimeline,
                        questionCard: m.questionCard,
                        createdAt: m.createdAt,
                      },
                    ]
              prevVersions.push(newVersion)
              return {
                ...m,
                content: newVersion.content,
                steps: newVersion.steps,
                toolCalls: newVersion.toolCalls,
                reasoning: newVersion.reasoning,
                traceTimeline: newVersion.traceTimeline,
                questionCard: newVersion.questionCard,
                versions: prevVersions,
                activeVersion: prevVersions.length - 1,
              }
            })
          } else if (hasAssistantPayload) {
            const hasTimeline = Boolean(newVersion.traceTimeline && newVersion.traceTimeline.length > 0)
            const assistantMsg: ChatMessageItem = {
              id: `msg-${Date.now()}-a`,
              role: 'assistant',
              content: newVersion.content,
              steps: newVersion.steps,
              toolCalls: hasTimeline ? undefined : newVersion.toolCalls,
              reasoning: hasTimeline ? undefined : newVersion.reasoning,
              traceTimeline: newVersion.traceTimeline,
              questionCard: newVersion.questionCard,
              createdAt: newVersion.createdAt,
            }
            nextMessages.push(assistantMsg)
          }
          return { ...s, summary: nextSummary, messages: nextMessages }
        })
      }
      finishRunningStates('done')
      // 写入本次回复，按节点类型决定是否自动输出：
      // - quality-judge → RESULT / TEXT
      // - agent (ReAct) → 结果口 TEXT（保留输出表单口 OUT）
      // - chat-agent / goal-agent / prompt-tuner → 未配置输出表单时将回复写入 OUT / TEXT（配置了输出表单则由 submit_output_form 专属写入 OUT）
      if (newVersion.content) {
        const selfNode = graph.nodes.find((n) => n.id === props.nodeId)
        if (selfNode && selfNode.data.kind === 'quality-judge') {
          selfNode.data.outputs = {
            ...(selfNode.data.outputs ?? {}),
            RESULT: newVersion.content,
            TEXT: newVersion.content,
          }
          selfNode.data.previewText = newVersion.content
          graph.propagateStaticFrom([props.nodeId], { triggerAsync: true })
        } else if (selfNode && selfNode.data.kind === 'agent') {
          selfNode.data.outputs = {
            ...(selfNode.data.outputs ?? {}),
            TEXT: newVersion.content,
          }
          selfNode.data.previewText = newVersion.content
          if (!opts.workflowInput) graph.propagateStaticFrom([props.nodeId], { triggerAsync: true, ports: ['TEXT'] })
        } else if (
          selfNode &&
          (selfNode.data.kind === 'chat-agent' ||
            selfNode.data.kind === 'goal-agent' ||
            selfNode.data.kind === 'prompt-tuner')
        ) {
          const outForm = parseOutputFormConfig(selfNode.data.widgets?.outputFormConfig)
          const hasOutputForm = getValidFormFields(outForm.fields).length > 0
          if (!hasOutputForm) {
            selfNode.data.outputs = {
              ...(selfNode.data.outputs ?? {}),
              OUT: newVersion.content,
              TEXT: newVersion.content,
            }
            selfNode.data.previewText = newVersion.content
            graph.propagateStaticFrom([props.nodeId], { triggerAsync: true })
          }
        }
      }
      scrollToBottom(true)

      if (effectiveTreeNodeId && !controller.signal.aborted) {
        void goalTreeStore.reportNodeUpdate(settings.normalizedUrl, {
          id: effectiveTreeNodeId,
          status: 'done',
          reply: newVersion.content || '（已完成）',
        })
      }

      // 仅在正常完成（未被用户打断）、未禁止向父节点回复且尚未主动汇报/回发时，将结果回发给父节点或互联智能体
      if (opts.reportBackTo && !controller.signal.aborted) {
        const isPeerReply = opts.reportBackTo.relation === 'peer'
        let blockedByChild = false
        if (!isPeerReply) {
          const selfNode = graph.nodes.find((n) => n.id === props.nodeId)
          const rawBlocked = selfNode?.data.widgets?.toolBlockParentReply
          if (typeof rawBlocked === 'string' && rawBlocked.trim()) {
            try {
              const parsed = JSON.parse(rawBlocked) as Record<string, unknown>
              if (parsed?.[opts.reportBackTo.parentNodeId] === true) blockedByChild = true
            } catch {
              /* ignore */
            }
          }
        }
        if (!blockedByChild) {
        const calledReportTool = finalToolCalls.some(
          (tc) =>
            tc.toolName === 'report_to_parent' &&
            tc.status !== 'error',
        )
        const calledPeerTool = finalToolCalls.some(
          (tc) =>
            (tc.toolName === 'send_agent_message' || tc.toolName === 'send_message_to_agent') &&
            tc.status !== 'error',
        )
        const alreadyReported = isPeerReply
          ? calledPeerTool || finalSteps.some((s) => s.includes('[消息] 向互联智能体'))
          : calledReportTool ||
            finalSteps.some(
              (s) =>
                s.includes('[汇报已发]') ||
                s.includes('[汇报缓存]') ||
                s.includes('[汇报] 主动向父智能体'),
            )
        if (!alreadyReported) {
          const prefix = isPeerReply
            ? `[来自互联智能体「${opts.reportBackTo.childName}」的回复]`
            : `[子智能体「${opts.reportBackTo.childName}」完成汇报]`
          triggerFrontendAgentMessage(
            opts.reportBackTo.parentNodeId,
            `${prefix}\n\n${newVersion.content || '（已完成）'}`,
            {
              sessionId: opts.reportBackTo.parentSessionId,
              ...(opts.reportBackTo.goalSessionId
                ? { subAgentParams: { __goalSessionId: opts.reportBackTo.goalSessionId } }
                : {}),
            },
          )
        }
        }
      }
    } catch (err) {
      if (disposed) return
      const isAbort =
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      if (isAbort) {
        if (queuedMessages.value.length > 0) {
          queuePaused.value = true
        }
        const partialSteps = liveLog.value
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
        const partialToolCalls = liveToolCalls.value.length > 0 ? [...liveToolCalls.value] : undefined
        const stoppedContent = '（已停止生成）'
        const stopMsgId = `msg-${Date.now()}-stop`
        if (!opts.replaceAssistantId) {
          updateActiveSession((s) => ({
            ...s,
            messages: [
              ...s.messages,
              {
                id: stopMsgId,
                role: 'assistant',
                content: stoppedContent,
                steps: partialSteps.length > 0 ? partialSteps : undefined,
                toolCalls: partialToolCalls,
                createdAt: Date.now(),
              },
            ],
          }))
          if (partialSteps.length > 0 || partialToolCalls) {
            expandedSteps.value = { ...expandedSteps.value, [stopMsgId]: true }
          }
        }
        finishRunningStates('idle')
        if (effectiveTreeNodeId) {
          void goalTreeStore.reportNodeUpdate(settings.normalizedUrl, {
            id: effectiveTreeNodeId,
            status: 'cancelled',
            reply: '（用户手动打断）',
          })
        }
        toast.push('info', '已停止生成')
        scrollToBottom(false)
        return
      }

      const partialErrSteps = liveLog.value
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
      const msg = err instanceof Error ? err.message : String(err)
      finishRunningStates('error', msg)
      if (effectiveTreeNodeId) {
        void goalTreeStore.reportNodeUpdate(settings.normalizedUrl, {
          id: effectiveTreeNodeId,
          status: 'error',
          reply: msg,
        })
      }
      toast.push('error', '智能体对话失败', msg)
      const partialErrToolCalls = liveToolCalls.value.length > 0 ? [...liveToolCalls.value] : undefined
      if (!opts.replaceAssistantId) {
        const errMsgId = `msg-${Date.now()}-err`
        updateActiveSession((s) => ({
          ...s,
          messages: [
            ...s.messages,
            {
              id: errMsgId,
              role: 'assistant',
              content: `**执行出错**：${msg}`,
              steps: partialErrSteps.length > 0 ? partialErrSteps : undefined,
              toolCalls: partialErrToolCalls,
              createdAt: Date.now(),
            },
          ],
        }))
        if (partialErrSteps.length > 0 || partialErrToolCalls) {
          expandedSteps.value = { ...expandedSteps.value, [errMsgId]: true }
        }
      }
      scrollToBottom(false)
    } finally {
      if (activeAbortController === controller) activeAbortController = null
      sending.value = false
      liveLog.value = ''
      liveToolCalls.value = []
      liveReasoning.value = ''
      liveTraceTimeline.value = []
      if (!disposed && !controller.signal.aborted && !queuePaused.value && queuedMessages.value.length > 0) {
        setTimeout(drainMessageQueue, 0)
      }
    }
  }

  function onAnswerQuestionCard(msgId: string, payload: { text: string; summary: string }) {
    if (sending.value || compacting.value) return
    updateActiveSession((s) => ({
      ...s,
      messages: s.messages.map((m) => {
        if (m.id !== msgId || !m.questionCard) return m
        const nextCard: AgentQuestionCardData = {
          ...m.questionCard,
          answeredSummary: payload.summary,
        }
        const nextVersions = m.versions?.map((v, idx) =>
          idx === (m.activeVersion ?? 0) && v.questionCard
            ? { ...v, questionCard: nextCard }
            : v,
        )
        return { ...m, questionCard: nextCard, versions: nextVersions ?? m.versions }
      }),
    }))
    inputText.value = payload.text
    void sendMessage()
  }

  async function sendMessage(
    overrideText?: unknown,
    incomingOpts?: IncomingAgentMessageOptions,
    queuedAttachments?: ChatAttachmentItem[],
  ) {
    const isProgrammatic = typeof overrideText === 'string'
    const text = (isProgrammatic ? overrideText : inputText.value).trim()
    const atts = queuedAttachments
      ? [...queuedAttachments]
      : isProgrammatic
        ? []
        : [...draftAttachments.value]
    if (!text && atts.length === 0) return
    if (!props.model.trim()) {
      toast.push('warning', `节点「${props.nodeTitle}」请先选择执行模型`)
      if (incomingOpts?.goalTreeNodeId) {
        void useGoalTaskTreeStore().reportNodeUpdate(settings.normalizedUrl, {
          id: incomingOpts.goalTreeNodeId,
          status: 'error',
          reply: `子智能体「${props.nodeTitle}」未选择执行模型，无法执行任务`,
        })
      }
      return
    }
    // 无会话模式（ReAct）：每次触发消息都删除旧会话并开启全新会话
    let cur = activeSession.value
    if (!cur) return

    // 若上一条消息仍在发送或压缩中，自动加入串行待发送队列，等上一条完成后按顺序发出
    if (sending.value || compacting.value) {
      if (incomingOpts?.workflowInput) throw new Error('智能体正在处理另一条消息，请稍后重试')
      queuedMessages.value = [
        ...queuedMessages.value,
        {
          id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          content: text,
          ...(atts.length > 0 ? { attachments: atts } : {}),
          source: isProgrammatic && !incomingOpts?.workflowInput ? 'agent' : 'user',
          opts: props.stateless ? { ...(incomingOpts ?? {}), sessionId: undefined } : (incomingOpts ?? { sessionId: cur.id }),
        },
      ]
      if (!isProgrammatic) {
        inputText.value = ''
        draftsBySession.value[cur.id] = ''
        draftAttachments.value = []
      }
      return
    }

    if (props.stateless) {
      const fresh: ChatSessionItem = {
        id: `react-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: '单次执行',
        messages: [],
        createdAt: Date.now(),
      }
      persistSessions([fresh])
      activeSessionId.value = fresh.id
      cur = fresh
    } else if (incomingOpts?.sessionId) {
      ensureAndSwitchSession(incomingOpts.sessionId, incomingOpts.createIfMissing)
      cur = activeSession.value ?? cur
    }

    // 记忆已统一注入系统提示词；每次发送用最新「上游输入（含已渲染的提示词模板）」覆盖旧的输入消息
    const upSeed = incomingOpts?.workflowInput ? null : buildUpstreamSeedMessage(upstreamInputs.value)
    const existingMessages = cur.messages.filter((m) => m.source !== 'memory')
    const prevUpstream = existingMessages.find((m) => m.source === 'upstream')
    const upstreamUpdated = Boolean(
      upSeed && (!prevUpstream || prevUpstream.upstreamSignature !== upSeed.upstreamSignature),
    )

    const refreshedExisting = existingMessages.map((m) => {
      if (m.source === 'upstream' && upSeed) {
        return { ...m, content: upSeed.content, upstreamSignature: upSeed.upstreamSignature }
      }
      return m
    })
    const seedHead: ChatMessageItem[] = []
    if (upSeed && !refreshedExisting.some((m) => m.source === 'upstream')) {
      seedHead.push(upSeed)
    }

    // 上游输入有变更时，由后端通过 upstreamInputs 随本轮消息发给模型（兼容持久会话），history 中暂不重复带旧输入
    const historyBase = incomingOpts?.workflowInput || upstreamUpdated
      ? refreshedExisting.filter((m) => m.source !== 'upstream')
      : [...seedHead, ...refreshedExisting]
    const historySnapshot = historyBase.map((m) => ({ role: m.role, content: m.content }))
    const summarySnapshot = cur.summary
    const msgText = text || `（发送了 ${atts.length} 个附件）`
    const attPreviews = atts.map((a) => ({
      name: a.name,
      kind: a.kind,
      ...(a.kind === 'image' ? { dataUrl: a.dataUrl } : {}),
    }))
    const userMsg: ChatMessageItem = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      content: msgText,
      attachments: attPreviews.length > 0 ? attPreviews : undefined,
      createdAt: Date.now(),
    }

    const shouldAutoTitle = cur.messages.length === 0 && /^会话 \d+$/.test(cur.title)
    const autoTitle = msgText.replace(/\s+/g, ' ').slice(0, 14) + (msgText.length > 14 ? '…' : '')

    updateActiveSession((s) => ({
      ...s,
      title: shouldAutoTitle ? autoTitle : s.title,
      messages: [
        ...seedHead,
        ...s.messages
          .filter((m) => m.source !== 'memory')
          .map((m) => {
            if (m.source === 'upstream' && upSeed) {
              return { ...m, content: upSeed.content, upstreamSignature: upSeed.upstreamSignature }
            }
            return m
          }),
        userMsg,
      ],
    }))

    if (!isProgrammatic) {
      inputText.value = ''
      draftsBySession.value[cur.id] = ''
      draftAttachments.value = []
    }

    await runAgentStreamTurn({
      message: msgText,
      history: props.stateless ? [] : historySnapshot,
      summary: props.stateless ? undefined : summarySnapshot,
      ...(props.stateless ? { resetSessionHistory: true } : {}),
      attachments: atts,
      workflowInput: incomingOpts?.workflowInput,
      workflowMedia: incomingOpts?.workflowMedia,
      requireJsonOutput: incomingOpts?.requireJsonOutput,
      upstreamUpdated: props.stateless ? true : upstreamUpdated,
      ...(incomingOpts?.goalTreeNodeId ? { goalTreeNodeId: incomingOpts.goalTreeNodeId } : {}),
      ...(incomingOpts?.subAgentParams ? { subAgentParams: incomingOpts.subAgentParams } : {}),
      ...(incomingOpts?.reportBackTo ? { reportBackTo: incomingOpts.reportBackTo } : {}),
    })
  }

  // 重新生成某条助手回复（保留为新分支）
  async function regenerateAssistant(msgIndex: number) {
    if (sending.value || compacting.value) return
    const cur = activeSession.value
    if (!cur) return
    const targetMsg = cur.messages[msgIndex]
    if (!targetMsg || targetMsg.role !== 'assistant') return
    // 找到紧邻的前一条用户消息
    let userIdx = msgIndex - 1
    while (userIdx >= 0 && cur.messages[userIdx].role !== 'user') userIdx -= 1
    if (userIdx < 0) return
    const userMsg = cur.messages[userIdx]
    const sliceBeforeUser = cur.messages.slice(0, userIdx)
    const historyBeforeUser = sliceBeforeUser.map((m) => ({ role: m.role, content: m.content }))
    const keepUserTurns = sliceBeforeUser.filter(
      (m) => m.role === 'user' && m.source !== 'memory',
    ).length

    await runAgentStreamTurn({
      message: userMsg.content,
      history: historyBeforeUser,
      summary: cur.summary,
      replaceAssistantId: targetMsg.id,
      resetSessionHistory: true,
      truncateToUserTurns: keepUserTurns,
    })
  }

  // 编辑用户消息并重发
  function startEditMessage(msg: ChatMessageItem) {
    if (sending.value || compacting.value) return
    editingMsgId.value = msg.id
    editingMsgText.value = msg.content
  }

  function cancelEditMessage() {
    editingMsgId.value = null
    editingMsgText.value = ''
  }

  async function submitEditMessage(msgIndex: number) {
    const nextText = editingMsgText.value.trim()
    if (!nextText || sending.value || compacting.value) return
    const cur = activeSession.value
    if (!cur) return
    const targetMsg = cur.messages[msgIndex]
    if (!targetMsg || targetMsg.role !== 'user') return

    const sliceBefore = cur.messages.slice(0, msgIndex)
    const historyBefore = sliceBefore.map((m) => ({ role: m.role, content: m.content }))
    const keepUserTurns = sliceBefore.filter(
      (m) => m.role === 'user' && m.source !== 'memory',
    ).length
    const summarySnapshot = cur.summary

    const prevVersions: ChatMessageVersion[] =
      targetMsg.versions && targetMsg.versions.length > 0
        ? [...targetMsg.versions]
        : [{ content: targetMsg.content, attachments: targetMsg.attachments, createdAt: targetMsg.createdAt }]
    prevVersions.push({
      content: nextText,
      attachments: targetMsg.attachments,
      createdAt: Date.now(),
    })

    const updatedUser: ChatMessageItem = {
      ...targetMsg,
      content: nextText,
      versions: prevVersions,
      activeVersion: prevVersions.length - 1,
    }

    // 截断该消息之后的旧对话并重新触发回复
    updateActiveSession((s) => ({
      ...s,
      messages: [...s.messages.slice(0, msgIndex), updatedUser],
    }))
    editingMsgId.value = null
    editingMsgText.value = ''

    await runAgentStreamTurn({
      message: nextText,
      history: historyBefore,
      summary: summarySnapshot,
      resetSessionHistory: true,
      truncateToUserTurns: keepUserTurns,
    })
  }

  function onInputKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      void sendMessage()
    }
  }

  return {
    viewMounted,
    sessions,
    activeSessionId,
    activeSession,
    inputText,
    renamingSession,
    renameDraft,
    sending,
    compacting,
    queuedMessages,
    queuePaused,
    editingQueuedId,
    editingQueuedText,
    removeQueuedMessage,
    startEditQueuedMessage,
    cancelEditQueuedMessage,
    saveEditQueuedMessage,
    resumeMessageQueue,
    liveLog,
    liveStepRows,
    liveToolCalls,
    liveReasoning,
    liveTraceTimeline,
    summaryExpanded,
    expandedSteps,
    expandedToolCalls,
    copiedMsgId,
    copiedToolKey,
    chatBodyRef,
    isNearBottom,
    editingMsgId,
    editingMsgText,
    draftAttachments,
    draggingOver,
    fileInputRef,
    startRenameSession,
    commitRenameSession,
    createSession,
    deleteActiveSession,
    clearActiveSession,
    onChatScroll,
    scrollToBottom,
    toggleStepTrace,
    toggleToolCallDetail,
    copyToolText,
    parseStepLine,
    copyMessage,
    removeDraftAttachment,
    onFileInputChange,
    onPaste,
    onDrop,
    getVersionInfo,
    switchMessageVersion,
    stopGeneration,
    compactActiveSession,
    onAnswerQuestionCard,
    sendMessage,
    regenerateAssistant,
    startEditMessage,
    cancelEditMessage,
    submitEditMessage,
    onInputKeydown,
  }
}
