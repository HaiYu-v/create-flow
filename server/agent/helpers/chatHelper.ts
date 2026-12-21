import type { PlanStep } from '../../../src/types/plan'
import type { CardListWorkspaceData } from '../../../src/types/cardList'
import { isPublishNodeKind } from '../../../src/data/publishPlatforms'
import { resolveArtifactPath } from '../../storage/artifactStore'
import { resolveCachedMediaLocalPath, runWithNodeDirScope } from '../../storage/mediaCache'
import type { DirectorTimelineData, SchemaCardSummary } from '../../../src/types/directorTimeline'
import { runAcpPrompt } from '../../runners/acpRunner'
import { runCliPrompt } from '../../runners/cliRunner'
import { resolveCredential } from '../../storage/credentials'
import {
  estimatePiContextTokens,
  getOrCreatePiAgent,
  PI_DEFAULT_COMPACTION_SETTINGS,
  piMessagesToPlainTurns,
  replacePiSessionMessages,
  shouldCompactPiContext,
} from '../../storage/piSessionStore'
import { runAutoExecutor } from '../../engine/executors/index'
import {
  buildLanguageModel,
  buildMultimodalPayload,
  getApiConfig,
  parseAcpConfig,
  parseCliConfig,
  resolveImageForVisionHelper,
} from '../../engine/llmClient'
import type { ChatAgentOptions } from '../ChatAgentRunner'
import {
  ChatAgentRunner,
  compactChatHistory,
  ReactAgentRunner,
  type AgentQuestionCard,
  type AgentToolRecord,
  type CanvasStoryboardShotRecord,
  type ChatAttachmentInput,
  type ChatToolCallRecord,
  type ChatTraceEntry,
  type ChatTurnMessage,
  type StoryboardShotRecord,
} from '../index'
import { getAutoCompactTokens, toPiMessages } from '../piRuntime'
import {
  broadcastLivePatches,
  clearAllRunningNodeTasks,
  hasLiveEventClients,
  markNodeTaskRunning,
  unmarkNodeTaskRunning,
} from '../livePatchBus'

export interface ChatAgentTurnRequest {
  nodeId: string
  nodeTitle?: string
  sessionId?: string
  sessionTitle?: string
  resetSessionHistory?: boolean
  truncateToUserTurns?: number
  message: string
  history?: ChatTurnMessage[]
  summary?: string
  maxSteps?: number
  parallelTools?: boolean
  reasoningEffort?: string
  requireJsonOutput?: boolean
  /** 子智能体/平级互联调用时透传的上下文参数（__subAgentDepth / __subAgentRole / __parentAgentName / __peerSenderName） */
  subAgentParams?: Record<string, string | number | boolean>
  boundTools?: AgentToolRecord[]
  attachments?: ChatAttachmentInput[]
  upstreamInputs?: Array<{ label: string; portType: string; value: string }>
  upstreamInjectedInHistory?: boolean
  storyboard?: {
    items: StoryboardShotRecord[]
    script?: string
    prompt?: string
  }
  canvasStoryboard?: {
    items: CanvasStoryboardShotRecord[]
    width: number
    height: number
    fps?: number
    background?: string
    script?: string
    prompt?: string
  }
  cardList?: {
    data: CardListWorkspaceData
    script?: string
    prompt?: string
  }
  directorTimeline?: {
    data: DirectorTimelineData
    cards: SchemaCardSummary[]
    cardPanMap?: Record<string, { panX: number; panY: number }>
    script?: string
  }
  publishContext?: {
    platformName: string
    uploadUrl: string
    sop: string
    publishMode: 'draft' | 'publish' | 'schedule'
    scheduleAt?: string
    siteSessionName?: string
    timeoutSec?: number
    sourceNodeTitle?: string
    title?: string
    content?: string
    tags?: string[]
    cover?: string
    mediaList?: string[]
    rawWork?: string
  }
  /** 「提示词调优」模式上下文（所连子智能体及其当前系统提示词） */
  tunerMode?: {
    versions?: Record<string, Array<{ id: string; desc: string; prompt: string; at: number }>>
    targets: Array<{
      nodeId: string
      title: string
      kind: string
      builtinMemory: string
    }>
  }
  /** 「论点树」模式上下文（原子论点 DAG、叙事顺序与成文） */
  argumentDagMode?: {
    dag: import('../../../src/types/argumentDag').ArgumentDagData
  }
  /** 「目标」监督模式上下文（目标描述 + 画布节点快照，供目标组件查询节点内部数据与任务树） */
  goalMode?: {
    goalText: string
    runningNodes?: Array<{
      id: string
      title: string
      kind: string
    }>
    canvasNodes: Array<{
      id: string
      kind: string
      title: string
      state: string
      summary: string
      tableName?: string
      detail?: string
    }>
  }
  qualityJudgeMode?: ChatAgentOptions['qualityJudgeMode']
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
    acpConfig?: string
    reasoningEffort?: string
  }
}

export interface ChatAgentTurnResult {
  reply: string
  stepsLog: string[]
  toolCalls?: ChatToolCallRecord[]
  reasoning?: string
  traceTimeline?: ChatTraceEntry[]
  widgetPatches: Array<{ nodeId: string; key: string; value: string }>
  questionCard?: AgentQuestionCard
  compactedState?: {
    summary: string
    keptCount: number
  }
}

/** 缓存每个智能体节点最近一次的对话上下文，供子智能体完成汇报时按同一套 runChatAgentTurn 唤醒父节点 */
const latestAgentTurnContext = new Map<string, ChatAgentTurnRequest>()
/** 按智能体节点 ID 维护统一的消息执行队列（用户发消息、父派发子任务、子向父汇报均入队串行处理） */
const nodeTurnQueue = new Map<string, Promise<unknown>>()
/** 所有进行中的智能体对话/子智能体任务的中止控制器，用于全局一键停止 */
const activeTurnControllers = new Set<AbortController>()
const activeTurnControllersByNode = new Map<string, Set<AbortController>>()
const nodeCancelEpochs = new Map<string, number>()
let cancelEpoch = 0

export function getGlobalCancelEpoch(): number {
  return cancelEpoch
}

export function getNodeCancelEpoch(nodeId: string): number {
  return nodeCancelEpochs.get(nodeId) ?? 0
}

/** 立即中止指定单个节点正在进行的所有智能体/子智能体任务（不会触发向父节点汇报） */
export function cancelAgentTurnsForNode(nodeId: string): number {
  const key = (nodeId || '').trim()
  if (!key) return 0
  nodeCancelEpochs.set(key, (nodeCancelEpochs.get(key) ?? 0) + 1)
  const set = activeTurnControllersByNode.get(key)
  let count = 0
  if (set) {
    for (const ctrl of Array.from(set)) {
      try {
        ctrl.abort()
        count += 1
      } catch {
        /* ignore */
      }
    }
    set.clear()
    activeTurnControllersByNode.delete(key)
  }
  broadcastLivePatches([
    { nodeId: key, key: '__BG_RUNNING__', value: '0' },
    { nodeId: key, key: '__NODE_STATE__', value: 'idle' },
  ])
  return count
}

/** 立即中止所有进行中的智能体、子智能体与后台汇报任务 */
export function cancelAllAgentTurns(): number {
  cancelEpoch += 1
  let count = 0
  for (const ctrl of Array.from(activeTurnControllers)) {
    try {
      ctrl.abort()
      count += 1
    } catch {
      /* ignore */
    }
  }
  activeTurnControllers.clear()
  activeTurnControllersByNode.clear()
  const clearedNodes = clearAllRunningNodeTasks()
  return Math.max(count, clearedNodes)
}

function enqueueNodeTurn<T>(nodeId: string, fn: () => Promise<T>): Promise<T> {
  const key = (nodeId || '').trim()
  if (!key) return fn()
  const prev = nodeTurnQueue.get(key) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  const tail = next.then(
    () => {
      if (nodeTurnQueue.get(key) === tail) nodeTurnQueue.delete(key)
    },
    () => {
      if (nodeTurnQueue.get(key) === tail) nodeTurnQueue.delete(key)
    },
  )
  nodeTurnQueue.set(key, tail)
  return next
}

function recordCompletedTurnContext(req: ChatAgentTurnRequest, reply: string): void {
  if (!req.nodeId) return
  const trimmedReply = (reply ?? '').trim()
  const nextHistory: ChatTurnMessage[] = [
    ...(Array.isArray(req.history) ? req.history : []),
    { role: 'user', content: req.message },
    ...(trimmedReply ? [{ role: 'assistant' as const, content: trimmedReply }] : []),
  ]
  latestAgentTurnContext.set(req.nodeId, {
    ...req,
    resetSessionHistory: false,
    truncateToUserTurns: undefined,
    history: nextHistory,
  })
}

/** 子智能体完成任务后，以「发消息」的形式进入父节点的消息队列：写入聊天记录并唤醒父节点继续处理 */
export function deliverChildReportToParent(opts: {
  parentNodeId: string
  parentSessionId?: string
  goalSessionId?: string
  childName: string
  reportText: string
  ok: boolean
}): void {
  const { parentNodeId, parentSessionId, goalSessionId, childName, reportText, ok } = opts
  const incomingMessage = ok
    ? `[子智能体「${childName}」完成汇报]\n\n${reportText || '（已完成）'}`
    : `[子智能体「${childName}」执行异常汇报]\n\n${reportText || '执行失败'}`

  // 当有前端画布在线时，直接触发父智能体与「用户发消息」完全相同的 sendMessage 队列函数，
  // 保证即使父节点此前未运行过、或服务端刚重启，也能用画布最新模型/工具/会话完整唤醒父智能体
  if (hasLiveEventClients()) {
    const dispatchId = `disp-rep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    broadcastLivePatches([
      {
        nodeId: parentNodeId,
        key: '__TRIGGER_AGENT_MESSAGE__',
        value: JSON.stringify({
          dispatchId,
          content: incomingMessage,
          ...(parentSessionId ? { sessionId: parentSessionId } : {}),
          ...(goalSessionId ? { subAgentParams: { __goalSessionId: goalSessionId } } : {}),
        }),
      },
    ])
    return
  }

  const emitParentChatMsg = (msg: {
    id: string
    role: 'user' | 'assistant'
    sessionId?: string
    content: string
    steps?: string[]
    createdAt: number
  }) => {
    broadcastLivePatches([
      { nodeId: parentNodeId, key: '__UPSERT_CHAT_MSG__', value: JSON.stringify(msg) },
    ])
  }

  const scheduledEpoch = cancelEpoch
  void enqueueNodeTurn(parentNodeId, async () => {
    if (scheduledEpoch !== cancelEpoch) return
    const baseReq = latestAgentTurnContext.get(parentNodeId)
    const targetSessionId = (parentSessionId || baseReq?.sessionId || '').trim() || undefined
    const now = Date.now()
    const turnUid = `${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const userMsgId = `msg-${turnUid}-u`
    const assistantMsgId = `msg-${turnUid}-a`

    // 1. 先把子智能体的汇报作为消息气泡写入父节点聊天记录
    emitParentChatMsg({
      id: userMsgId,
      role: 'user',
      ...(targetSessionId ? { sessionId: targetSessionId } : {}),
      content: incomingMessage,
      createdAt: now,
    })

    // 2. 若父节点有可用对话上下文（智能体节点），走同一套核心对话逻辑唤醒父节点处理汇报
    if (!baseReq?.modelConfig?.model) return
    markNodeTaskRunning(parentNodeId)
    let latestSteps: string[] = []
    const nextReq: ChatAgentTurnRequest = {
      ...baseReq,
      sessionId: targetSessionId || baseReq.sessionId,
      resetSessionHistory: false,
      message: incomingMessage,
    }
    try {
      const res = await executeChatAgentTurn(nextReq, {
        onProgress: (fullText) => {
          const lines = fullText
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
          if (lines.length > 0) {
            latestSteps = lines
            emitParentChatMsg({
              id: assistantMsgId,
              role: 'assistant',
              ...(targetSessionId ? { sessionId: targetSessionId } : {}),
              content: '',
              steps: lines,
              createdAt: now + 1,
            })
          }
        },
        onWidgetSync: (patches) => {
          if (patches.length > 0) broadcastLivePatches(patches)
        },
      })
      const replyText = res.reply.trim()
      recordCompletedTurnContext(nextReq, replyText)
      const finalSteps = res.stepsLog.length > 0 ? res.stepsLog : latestSteps
      emitParentChatMsg({
        id: assistantMsgId,
        role: 'assistant',
        ...(targetSessionId ? { sessionId: targetSessionId } : {}),
        content: replyText || '（已收到汇报）',
        ...(finalSteps.length > 0 ? { steps: finalSteps } : {}),
        createdAt: Date.now(),
      })
      unmarkNodeTaskRunning(parentNodeId, 'done')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (scheduledEpoch !== cancelEpoch || /abort/i.test(msg)) {
        unmarkNodeTaskRunning(parentNodeId, 'done')
        return
      }
      emitParentChatMsg({
        id: assistantMsgId,
        role: 'assistant',
        ...(targetSessionId ? { sessionId: targetSessionId } : {}),
        content: `处理子智能体汇报失败：${msg}`,
        ...(latestSteps.length > 0 ? { steps: latestSteps } : {}),
        createdAt: Date.now(),
      })
      unmarkNodeTaskRunning(parentNodeId, 'error', msg)
    }
  })
}

function isContextOverflowError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  return /context[_ ]?length|maximum context|too many tokens|token limit|prompt is too long|max_tokens/i.test(
    msg,
  )
}

function buildAcpContextBlock(req: ChatAgentTurnRequest): string {
  const sections: string[] = []
  const tools = Array.isArray(req.boundTools) ? req.boundTools : []

  // 1. 注入已连入的「记忆」节点内容
  const memoryBlocks: string[] = []
  for (const t of tools) {
    if (t.toolKind !== 'memory') continue
    let items: Array<{ content?: string; title?: string; locked?: boolean }> = []
    if (typeof t.items === 'string' && t.items.trim()) {
      try {
        const parsed = JSON.parse(t.items) as unknown
        if (Array.isArray(parsed)) items = parsed as typeof items
      } catch {
        /* ignore */
      }
    }
    if (items.length === 0) continue
    const lines = items
      .map((item, i) => {
        const text = String(item.content ?? item.title ?? '').trim()
        if (!text) return ''
        return `  #${i + 1}${item.locked ? ' [已锁定]' : ''}：${text}`
      })
      .filter(Boolean)
    if (lines.length > 0) {
      memoryBlocks.push(`【记忆 · ${t.name || '记忆'}】\n${lines.join('\n')}`)
    }
  }
  if (memoryBlocks.length > 0) {
    sections.push(
      '以下为用户在工作流中连入的持久化「记忆」，你在回复与决策时必须严格遵守其中的约束与偏好，不要重复向用户询问记忆中已经明确的信息：\n' +
        memoryBlocks.join('\n\n'),
    )
  }

  // 2. 注入已连入的「文本树」内容
  for (const t of tools) {
    if (t.toolKind !== 'text-tree' || typeof t.treeJson !== 'string' || !t.treeJson.trim()) continue
    try {
      const parsed = JSON.parse(t.treeJson) as Array<{
        title?: string
        content?: string
        locked?: boolean
        children?: unknown[]
      }>
      if (Array.isArray(parsed) && parsed.length > 0) {
        const lines: string[] = []
        const walk = (arr: typeof parsed, depth: number) => {
          for (const node of arr) {
            const pad = '  '.repeat(depth)
            const lock = node.locked ? ' [已锁定]' : ''
            const body = String(node.content ?? '').trim()
            lines.push(`${pad}- ${node.title || '未命名'}${lock}${body ? `：${body.slice(0, 200)}` : ''}`)
            if (Array.isArray(node.children) && node.children.length > 0) {
              walk(node.children as typeof parsed, depth + 1)
            }
          }
        }
        walk(parsed, 0)
        sections.push(`【文本树 · ${t.name || '文本树'}】\n${lines.join('\n')}`)
      }
    } catch {
      /* ignore */
    }
  }

  // 4. 注入分镜上下文
  if (req.storyboard) {
    const sbParts: string[] = []
    if (req.storyboard.prompt?.trim()) sbParts.push(`分镜提示词：${req.storyboard.prompt.trim()}`)
    if (req.storyboard.script?.trim()) sbParts.push(`原始文案：${req.storyboard.script.trim()}`)
    if (Array.isArray(req.storyboard.items) && req.storyboard.items.length > 0) {
      const shotSummary = req.storyboard.items
        .map((s, i) => `  ${i + 1}. ${s.name || '未命名'}：${(s.desc || '').slice(0, 120)}`)
        .join('\n')
      sbParts.push(`当前分镜列表（共 ${req.storyboard.items.length} 条）：\n${shotSummary}`)
    }
    if (sbParts.length > 0) sections.push(`【分镜上下文】\n${sbParts.join('\n')}`)
  }

  // 5. 注入文本附件
  const textAtts = (req.attachments ?? []).filter((a) => a.kind !== 'image' && a.textContent)
  for (const att of textAtts) {
    sections.push(`【附件 · ${att.name}】\n${String(att.textContent).slice(0, 12_000)}`)
  }

  return sections.join('\n\n')
}

/** 从回复文本中自动提取交互式选项提问卡片（支持 ```agent-options JSON 块或标准 Markdown 选项列表） */
export function extractQuestionCardFromReply(reply: string): {
  cleanReply: string
  questionCard?: AgentQuestionCard
} {
  const raw = (reply ?? '').trim()
  if (!raw) return { cleanReply: raw }

  // 1. 优先识别显式 ```agent-options JSON 代码块
  const fenceMatch = /```agent-options\s*\r?\n([\s\S]*?)\r?\n```/i.exec(raw)
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1]) as Partial<AgentQuestionCard>
      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
        const cleanReply = raw.replace(fenceMatch[0], '').trim() || '请选择你的偏好：'
        return {
          cleanReply,
          questionCard: {
            ...(parsed.title ? { title: String(parsed.title) } : {}),
            questions: parsed.questions.map((q, qi) => ({
              id: q.id || `q-${qi + 1}`,
              question: String(q.question || '').trim(),
              multiSelect: q.multiSelect === true,
              allowCustom: q.allowCustom !== false,
              options: Array.isArray(q.options)
                ? q.options.map((o) => ({
                    label: String(o.label || '').trim(),
                    ...(o.description ? { description: String(o.description).trim() } : {}),
                    ...(o.recommended ? { recommended: true } : {}),
                  }))
                : [],
            })),
          },
        }
      }
    } catch {
      /* fall through to markdown parser */
    }
  }

  // 2. 自动识别 Markdown 提问 + 选项列表（如 Antigravity ACP 输出的 "- [1] (Recommended) ..."）
  const lines = raw.split(/\r?\n/)
  const optionLineRe =
    /^\s*(?:[-*+]\s+)?(?:\[\d+\]|\d+[.)、]|[A-Da-d][.)、])\s+(.+)$/

  const questions: AgentQuestionCard['questions'] = []
  const consumedIndices = new Set<number>()

  let i = 0
  while (i < lines.length) {
    const trimmed = lines[i].trim()
    const cleanQ = trimmed
      .replace(/^#{1,6}\s+/, '')
      .replace(/^\d+[.)、]\s+/, '')
      .replace(/^\*\*(.+)\*\*$/, '$1')
      .trim()

    // 匹配问题行：以 ? / ？ 结尾，或包含「请选择」「你希望」且紧跟选项行
    const looksLikeQuestion =
      cleanQ.length >= 3 &&
      cleanQ.length <= 160 &&
      !optionLineRe.test(lines[i]) &&
      (/[?？]$/.test(cleanQ) || /(请选择|你希望|想选哪|倾向哪|目标受众|产出哪些)/.test(cleanQ))

    if (looksLikeQuestion) {
      let j = i + 1
      while (j < lines.length && lines[j].trim() === '') j++
      const opts: Array<{ label: string; description?: string; recommended?: boolean }> = []
      const optIndices: number[] = []
      while (j < lines.length) {
        const line = lines[j]
        if (line.trim() === '') {
          // 允许选项间有一个空行，如果下一行仍是选项则继续
          if (j + 1 < lines.length && optionLineRe.test(lines[j + 1])) {
            j++
            continue
          }
          break
        }
        const m = optionLineRe.exec(line)
        if (!m) break
        let body = m[1].trim()
        let recommended = false
        if (/^(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])\s*/i.test(body)) {
          recommended = true
          body = body.replace(/^(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])\s*/i, '').trim()
        } else if (/\s*(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])$/i.test(body)) {
          recommended = true
          body = body.replace(/\s*(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])$/i, '').trim()
        }
        body = body.replace(/^\*\*(.+?)\*\*(.*)$/, '$1$2').trim()

        let label = body
        let description: string | undefined
        const parenMatch = /^(.+?)[（(]([^）)]{4,})[）)]$/.exec(body)
        const colonMatch = /^([^：:]{2,32})[：:]\s*(.{4,})$/.exec(body)
        if (parenMatch) {
          label = parenMatch[1].trim()
          description = parenMatch[2].trim()
        } else if (colonMatch) {
          label = colonMatch[1].trim()
          description = colonMatch[2].trim()
        }
        if (label) {
          opts.push({
            label,
            ...(description ? { description } : {}),
            ...(recommended ? { recommended: true } : {}),
          })
          optIndices.push(j)
        }
        j++
      }

      if (opts.length >= 2) {
        const multiSelect = /(哪些|多选|可多选|select all|multiple)/i.test(cleanQ)
        questions.push({
          id: `q-${questions.length + 1}`,
          question: cleanQ,
          multiSelect,
          allowCustom: true,
          options: opts,
        })
        consumedIndices.add(i)
        for (const idx of optIndices) consumedIndices.add(idx)
        i = j
        continue
      }
    }
    i++
  }

  if (questions.length === 0) {
    return { cleanReply: raw }
  }

  const remainingLines = lines.filter((_, idx) => !consumedIndices.has(idx))
  const cleanReply = remainingLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return {
    cleanReply: cleanReply || '请从下方选项中选择你的偏好：',
    questionCard: { questions },
  }
}


export async function runChatAgentTurn(
  req: ChatAgentTurnRequest,
  callbacks: {
    onProgress?: (logText: string) => void
    onToolCalls?: (toolCalls: ChatToolCallRecord[]) => void
    onReasoning?: (reasoning: string) => void
    onTraceTimeline?: (traceTimeline: ChatTraceEntry[]) => void
    onWidgetSync?: (patches: Array<{ nodeId: string; key: string; value: string }>) => void
    abortSignal?: AbortSignal
  } = {},
): Promise<ChatAgentTurnResult> {
  const scheduledEpoch = cancelEpoch
  const nodeKey = (req.nodeId || '').trim()
  const scheduledNodeEpoch = nodeKey ? getNodeCancelEpoch(nodeKey) : 0
  return enqueueNodeTurn(req.nodeId, async () => {
    if (
      scheduledEpoch !== cancelEpoch ||
      (nodeKey && scheduledNodeEpoch !== getNodeCancelEpoch(nodeKey)) ||
      callbacks.abortSignal?.aborted
    ) {
      throw new Error('已取消执行')
    }
    const res = await executeChatAgentTurn(req, callbacks)
    recordCompletedTurnContext(req, res.reply)
    return res
  })
}

async function executeChatAgentTurn(
  req: ChatAgentTurnRequest,
  callbacks: {
    onProgress?: (logText: string) => void
    onToolCalls?: (toolCalls: ChatToolCallRecord[]) => void
    onReasoning?: (reasoning: string) => void
    onTraceTimeline?: (traceTimeline: ChatTraceEntry[]) => void
    onWidgetSync?: (patches: Array<{ nodeId: string; key: string; value: string }>) => void
    abortSignal?: AbortSignal
  } = {},
): Promise<ChatAgentTurnResult> {
  const localCtrl = new AbortController()
  const onParentAbort = () => localCtrl.abort()
  if (callbacks.abortSignal?.aborted) {
    localCtrl.abort()
  } else {
    callbacks.abortSignal?.addEventListener('abort', onParentAbort, { once: true })
  }
  activeTurnControllers.add(localCtrl)
  const nodeKey = (req.nodeId || '').trim()
  if (nodeKey) {
    let set = activeTurnControllersByNode.get(nodeKey)
    if (!set) {
      set = new Set()
      activeTurnControllersByNode.set(nodeKey, set)
    }
    set.add(localCtrl)
  }
  const effectiveCallbacks = { ...callbacks, abortSignal: localCtrl.signal }
  try {
    return await runWithNodeDirScope(
      {
        workflowName: String(req.subAgentParams?.__workflowName ?? '').trim() || undefined,
        componentName: req.nodeTitle || '智能体',
        componentId: req.nodeId || 'chat-agent',
      },
      () => executeChatAgentTurnInner(req, effectiveCallbacks),
    )
  } finally {
    activeTurnControllers.delete(localCtrl)
    if (nodeKey) {
      const set = activeTurnControllersByNode.get(nodeKey)
      set?.delete(localCtrl)
      if (set && set.size === 0) activeTurnControllersByNode.delete(nodeKey)
    }
    callbacks.abortSignal?.removeEventListener('abort', onParentAbort)
  }
}

async function executeChatAgentTurnInner(
  req: ChatAgentTurnRequest,
  callbacks: {
    onProgress?: (logText: string) => void
    onToolCalls?: (toolCalls: ChatToolCallRecord[]) => void
    onReasoning?: (reasoning: string) => void
    onTraceTimeline?: (traceTimeline: ChatTraceEntry[]) => void
    onWidgetSync?: (patches: Array<{ nodeId: string; key: string; value: string }>) => void
    abortSignal?: AbortSignal
  } = {},
): Promise<ChatAgentTurnResult> {
  const userMessage = (req.message ?? '').trim()
  if (!userMessage) throw new Error('请输入对话内容')
  if (req.nodeId) {
    latestAgentTurnContext.set(req.nodeId, { ...req })
  }
  const boundTools = Array.isArray(req.boundTools) ? req.boundTools : []
  const hasPriorAssistant =
    Array.isArray(req.history) && req.history.some((m) => m.role === 'assistant' && m.content.trim())
  const rawUpstream = Array.isArray(req.upstreamInputs) ? req.upstreamInputs : []
  const upstreamMm =
    rawUpstream.length > 0
      ? buildMultimodalPayload(rawUpstream, boundTools, req.upstreamInjectedInHistory ? '' : userMessage)
      : { prompt: userMessage, userImages: [], userVideos: [] }
  // 上游输入已在会话消息列表开头注入时，本轮不再重复拼接上游文本，也不在后续轮次重复发送图片
  const effectiveUserPrompt = req.upstreamInjectedInHistory ? userMessage : upstreamMm.prompt || userMessage
  const effectiveUserImages = req.upstreamInjectedInHistory && hasPriorAssistant ? [] : upstreamMm.userImages
  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先选择执行模型')
  if (mc.modelProtocol === 'local-cli') {
    throw new Error('智能体 ReAct 对话需要支持工具调用的在线 API 模型或 ACP Agent，请在模型下拉框中选择')
  }
  const resolvePublishLocalPath = (raw?: string): string => {
    const val = String(raw ?? '').trim()
    if (!val) return ''
    if (val.includes('/api/local-file')) {
      try {
        const u = new URL(val, 'http://127.0.0.1')
        const p = u.searchParams.get('path')
        if (p) return p
      } catch {
        /* ignore */
      }
    }
    const art = resolveArtifactPath(val)
    if (art) return art
    const cached = resolveCachedMediaLocalPath(val)
    if (cached) return cached
    return val
  }

  const resolvedPublishContext = req.publishContext
    ? {
        ...req.publishContext,
        cover: req.publishContext.cover
          ? req.publishContext.cover
              .split(/\r?\n/)
              .map((line) => resolvePublishLocalPath(line))
              .filter(Boolean)
              .join('\n')
          : '',
        mediaList: (req.publishContext.mediaList ?? [])
          .flatMap((m) => String(m ?? '').split(/\r?\n/))
          .map((line) => resolvePublishLocalPath(line))
          .filter(Boolean),
      }
    : undefined

  if (mc.modelProtocol === 'acp') {
    const acp = parseAcpConfig(mc.acpConfig ?? '')
    if (!acp) throw new Error('所选 ACP Agent 缺少配置')
    const maxStepsAcp =
      typeof req.maxSteps === 'number' && Number.isFinite(req.maxSteps) && req.maxSteps >= 2
        ? Math.min(500, Math.round(req.maxSteps))
        : 200
    const acpStep: PlanStep = {
      id: req.nodeId || 'chat-agent',
      type: 'chat-agent',
      title: req.nodeTitle || '智能体',
      executor: 'auto',
      inputs: {},
      params: {
        model: mc.model,
        modelProvider: mc.modelProvider || 'acp',
        modelProtocol: 'acp',
        ...(req.sessionId ? { __activeSessionId: req.sessionId } : {}),
        ...(req.subAgentParams ?? {}),
      },
    }
    const acpRunId = `acp-chat-${Date.now().toString(36)}`
    const forwardWidgetSync = (outputs: Record<string, string>) => {
      const raw = outputs.__SYNC_WIDGETS__
      if (raw && callbacks.onWidgetSync) {
        try {
          const patches = JSON.parse(raw) as Array<{
            nodeId: string
            key: string
            value: string
          }>
          if (Array.isArray(patches)) callbacks.onWidgetSync(patches)
        } catch {
          /* ignore */
        }
      }
    }

    const runner = new ChatAgentRunner(
      {
        runId: acpRunId,
        step: acpStep,
        resolvedInputs: {},
        model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
        userPrompt: effectiveUserPrompt,
        ...(effectiveUserImages.length > 0 ? { userImages: effectiveUserImages } : {}),
        ...(upstreamMm.userVideos.length > 0 ? { userVideos: upstreamMm.userVideos } : {}),
        boundTools,
        maxSteps: maxStepsAcp,
        parallelTools: req.parallelTools === true,
        abortSignal: callbacks.abortSignal,
        runSubStep: (subStep, subInputs, subRunId, subOnStreamText) =>
          runAutoExecutor(subStep, subInputs, subRunId, subOnStreamText, forwardWidgetSync),
        onStreamText: callbacks.onProgress,
        onToolCallsUpdate: callbacks.onToolCalls,
        onStepOutputs: forwardWidgetSync,
      },
      {
        history: Array.isArray(req.history) ? req.history : [],
        summary: req.summary,
        attachments: Array.isArray(req.attachments) ? req.attachments : undefined,
        storyboard: req.storyboard,
        canvasStoryboard: req.canvasStoryboard,
        cardList: req.cardList,
        directorTimeline: req.directorTimeline,
        publishContext: resolvedPublishContext,
        goalMode: req.goalMode,
        tunerMode: req.tunerMode,
        argumentDagMode: req.argumentDagMode,
        qualityJudgeMode: req.qualityJudgeMode,
      },
    )

    const { reply: rawReply } = await runner.executeWithAcp(
      (prompt) =>
        runAcpPrompt({
          acp,
          prompt,
          abortSignal: callbacks.abortSignal,
          onStreamText: (txt) => callbacks.onProgress?.(`ACP 响应中（已接收 ${txt.length} 字）…`),
        }),
      callbacks.abortSignal,
    )
    const toolQuestionCard = runner.getQuestionCard()
    const acpToolCalls = runner.getToolCalls()
    if (toolQuestionCard) {
      return {
        reply: rawReply,
        stepsLog: runner.getStepLog(),
        ...(acpToolCalls.length > 0 ? { toolCalls: acpToolCalls } : {}),
        widgetPatches: runner.getWidgetPatches(),
        questionCard: toolQuestionCard,
      }
    }
    const { cleanReply, questionCard } = extractQuestionCardFromReply(rawReply)
    return {
      reply: cleanReply,
      stepsLog: runner.getStepLog(),
      ...(acpToolCalls.length > 0 ? { toolCalls: acpToolCalls } : {}),
      widgetPatches: runner.getWidgetPatches(),
      ...(questionCard ? { questionCard } : {}),
    }
  }

  const maxSteps =
    typeof req.maxSteps === 'number' && Number.isFinite(req.maxSteps) && req.maxSteps >= 2
      ? Math.min(500, Math.round(req.maxSteps))
      : 200

  const syntheticStep: PlanStep = {
    id: req.nodeId || 'chat-agent',
    type: 'chat-agent',
    title: req.nodeTitle || '智能体',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      maxSteps,
      ...(req.requireJsonOutput ? { __requireJsonOutput: true } : {}),
      ...(req.sessionId ? { __activeSessionId: req.sessionId } : {}),
      ...(req.subAgentParams ?? {}),
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
    },
  }

  const cfg = getApiConfig(syntheticStep)
  if (!cfg) {
    const detail = mc.apiKeyEnv
      ? `密钥「${mc.apiKeyEnv}」未配置，请先在「设置 → 密钥」中配置`
      : `未找到模型「${mc.model}」所属服务商，请在该节点下拉框重新选择可用模型`
    throw new Error(`所选模型「${mc.model}」无法调用：${detail}`)
  }

  const runId = `chat-${Date.now().toString(36)}`
  const model = buildLanguageModel(
    cfg,
    mc.model,
    mc.modelProvider || 'custom',
    runId,
    syntheticStep.id,
  )

  const sessionId = req.sessionId?.trim() || ''
  let effectiveHistory: ChatTurnMessage[] = Array.isArray(req.history) ? req.history : []
  let effectiveSummary: string | undefined = req.summary
  let effectiveResetHistory = Boolean(req.resetSessionHistory)
  const effectiveTruncateTurns =
    typeof req.truncateToUserTurns === 'number' && Number.isFinite(req.truncateToUserTurns) && req.truncateToUserTurns >= 0
      ? Math.floor(req.truncateToUserTurns)
      : undefined
  let compactedState: { summary: string; keptCount: number } | undefined

  // 使用 Pi 官方默认压缩判定：contextTokens > contextWindow - reserveTokens (16384)
  const piSessionMsgs =
    sessionId && !effectiveResetHistory && effectiveTruncateTurns === undefined
      ? getOrCreatePiAgent(sessionId).state.messages
      : []
  const contextTokens =
    piSessionMsgs.length > 0
      ? estimatePiContextTokens(piSessionMsgs)
      : Math.ceil(effectiveHistory.reduce((acc, m) => acc + (m.content?.length ?? 0), 0) / 4)
  const sourceTurns =
    piSessionMsgs.length > 0 ? piMessagesToPlainTurns(piSessionMsgs) : effectiveHistory
  const compactThreshold = getAutoCompactTokens()
  if (
    contextTokens >= compactThreshold ||
    shouldCompactPiContext(contextTokens, model.model.contextWindow, PI_DEFAULT_COMPACTION_SETTINGS)
  ) {
    callbacks.onProgress?.('[上下文] 历史对话较长，正在自动压缩较早记录…')
    try {
      const comp = await compactChatHistory({
        model,
        previousSummary: effectiveSummary,
        messages: sourceTurns,
      })
      effectiveSummary = comp.summary
      effectiveHistory = comp.keptMessages
      effectiveResetHistory = true
      compactedState = { summary: comp.summary, keptCount: comp.keptMessages.length }
      if (sessionId) {
        const keptPi = await toPiMessages({ messages: comp.keptMessages }, model)
        replacePiSessionMessages(sessionId, keptPi, {
          nodeId: req.nodeId,
          title: req.sessionTitle,
          summary: comp.summary,
        })
      }
    } catch {
      // 压缩失败时保留最近 4 条继续执行
      effectiveHistory = effectiveHistory.slice(-4)
      effectiveResetHistory = true
    }
  }

  const runOnce = async (hist: ChatTurnMessage[], sum?: string, resetHist = effectiveResetHistory) => {
    const forwardWidgetSync = (outputs: Record<string, string>) => {
      if (outputs.__SYNC_WIDGETS__ && callbacks.onWidgetSync) {
        try {
          const patches = JSON.parse(outputs.__SYNC_WIDGETS__) as Array<{
            nodeId: string
            key: string
            value: string
          }>
          if (Array.isArray(patches)) callbacks.onWidgetSync(patches)
        } catch {
          /* ignore */
        }
      }
    }
    const runner = new ChatAgentRunner(
      {
        step: syntheticStep,
        resolvedInputs: {},
        runId,
        model,
        maxSteps,
        parallelTools: req.parallelTools === true,
        reasoningEffort: req.reasoningEffort || req.modelConfig?.reasoningEffort || undefined,
        userPrompt: effectiveUserPrompt,
        ...(effectiveUserImages.length > 0 ? { userImages: effectiveUserImages } : {}),
        ...(upstreamMm.userVideos.length > 0 ? { userVideos: upstreamMm.userVideos } : {}),
        boundTools,
        runSubStep: (subStep, subInputs, subRunId, subOnStreamText) =>
          runAutoExecutor(subStep, subInputs, subRunId, subOnStreamText, forwardWidgetSync),
        onStreamText: callbacks.onProgress,
        onToolCallsUpdate: callbacks.onToolCalls,
        onReasoningUpdate: callbacks.onReasoning,
        onTraceTimelineUpdate: callbacks.onTraceTimeline,
        abortSignal: callbacks.abortSignal,
        onStepOutputs: forwardWidgetSync,
      },
      {
        sessionId: sessionId || undefined,
        sessionTitle: req.sessionTitle,
        resetSessionHistory: resetHist,
        ...(effectiveTruncateTurns !== undefined ? { truncateToUserTurns: effectiveTruncateTurns } : {}),
        history: hist,
        summary: sum,
        attachments: Array.isArray(req.attachments) ? req.attachments : undefined,
        storyboard: req.storyboard,
        canvasStoryboard: req.canvasStoryboard,
        cardList: req.cardList,
        directorTimeline: req.directorTimeline,
        publishContext: resolvedPublishContext,
        goalMode: req.goalMode,
        tunerMode: req.tunerMode,
        argumentDagMode: req.argumentDagMode,
        qualityJudgeMode: req.qualityJudgeMode,
      },
    )
    const res = await runner.execute()
    const rawReply = res.outputs?.TEXT ?? res.outputs?.OUT ?? ''
    const toolQuestionCard = runner.getQuestionCard()
    const piToolCalls = runner.getToolCalls()
    const piReasoning = runner.getReasoning()
    const piTraceTimeline = runner.getTraceTimeline()
    if (toolQuestionCard) {
      return {
        reply: rawReply,
        stepsLog: runner.getStepLog(),
        ...(piToolCalls.length > 0 ? { toolCalls: piToolCalls } : {}),
        ...(piReasoning ? { reasoning: piReasoning } : {}),
        ...(piTraceTimeline.length > 0 ? { traceTimeline: piTraceTimeline } : {}),
        widgetPatches: runner.getWidgetPatches(),
        questionCard: toolQuestionCard,
        ...(compactedState ? { compactedState } : {}),
      }
    }
    const { cleanReply, questionCard } = extractQuestionCardFromReply(rawReply)
    return {
      reply: cleanReply,
      stepsLog: runner.getStepLog(),
      ...(piToolCalls.length > 0 ? { toolCalls: piToolCalls } : {}),
      ...(piReasoning ? { reasoning: piReasoning } : {}),
      ...(piTraceTimeline.length > 0 ? { traceTimeline: piTraceTimeline } : {}),
      widgetPatches: runner.getWidgetPatches(),
      ...(questionCard ? { questionCard } : {}),
      ...(compactedState ? { compactedState } : {}),
    }
  }

  try {
    return await runOnce(effectiveHistory, effectiveSummary)
  } catch (err) {
    // 第三层兜底：若仍触发上下文超限错误，自动强制压缩历史后重试一次
    if (!callbacks.abortSignal?.aborted && isContextOverflowError(err) && effectiveHistory.length > 0) {
      callbacks.onProgress?.('[上下文] 检测到上下文超限，正在自动压缩历史并重试…')
      try {
        const comp = await compactChatHistory({
          model,
          previousSummary: effectiveSummary,
          messages: effectiveHistory,
        })
        effectiveSummary = comp.summary
        effectiveHistory = comp.keptMessages.slice(-2)
        compactedState = { summary: comp.summary, keptCount: effectiveHistory.length }
      } catch {
        effectiveHistory = effectiveHistory.slice(-2)
      }
      return await runOnce(effectiveHistory, effectiveSummary, true)
    }
    throw err
  }
}

export async function previewAgentSystemPrompt(req: {
  targetKind?: string
  nodeId?: string
  nodeTitle?: string
  componentIntro?: string
  agentDescription?: string
  builtinMemory?: string
  boundTools?: AgentToolRecord[]
  requireJsonOutput?: boolean
  tunerMode?: ChatAgentTurnRequest['tunerMode']
  argumentDagMode?: ChatAgentTurnRequest['argumentDagMode']
  goalMode?: ChatAgentTurnRequest['goalMode']
  qualityJudgeMode?: ChatAgentTurnRequest['qualityJudgeMode']
}): Promise<{ systemPrompt: string }> {
  const kind = (req.targetKind ?? 'chat-agent').trim() || 'chat-agent'
  const syntheticStep: PlanStep = {
    id: req.nodeId || kind,
    type: kind as PlanStep['type'],
    title: req.nodeTitle || (kind === 'chat-agent' ? '智能体' : 'ReAct'),
    executor: 'auto',
    inputs: {},
    params: {
      ...(req.requireJsonOutput ? { __requireJsonOutput: true } : {}),
      ...(req.componentIntro?.trim() ? { __componentIntro: req.componentIntro.trim() } : {}),
      ...(req.agentDescription?.trim() ? { agentDescription: req.agentDescription.trim() } : {}),
      ...(req.builtinMemory?.trim() ? { builtinMemory: req.builtinMemory.trim() } : {}),
    },
  }
  const tools = (Array.isArray(req.boundTools) ? req.boundTools : []).filter(
    (t) => t.toolKind !== 'system-prompt',
  )
  const baseCtx = {
    step: syntheticStep,
    resolvedInputs: {},
    runId: `sys-preview-${Date.now().toString(36)}`,
    model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
    maxSteps: 20,
    userPrompt: '',
    boundTools: tools,
    runSubStep: async () => ({ handled: false }),
  }

  const isChatRunnerKind =
    kind === 'chat-agent' ||
    kind === 'goal-agent' ||
    kind === 'quality-judge' ||
    kind === 'prompt-tuner' ||
    kind === 'argument-dag' ||
    kind === 'canvas-storyboard' ||
    kind === 'card-list' ||
    kind === 'director-timeline' ||
    kind === 'storyboard' ||
    isPublishNodeKind(kind)
  const runner = isChatRunnerKind
    ? new ChatAgentRunner(baseCtx, {
        history: [],
        ...(kind === 'prompt-tuner'
          ? { tunerMode: req.tunerMode ?? { targets: [], versions: {} } }
          : {}),
        ...(kind === 'argument-dag'
          ? {
              argumentDagMode: req.argumentDagMode ?? {
                dag: { topic: '', nodes: [], links: [], narrativeOrder: [], article: '' },
              },
            }
          : {}),
        ...(kind === 'goal-agent'
          ? { goalMode: req.goalMode ?? { goalText: '', canvasNodes: [] } }
          : {}),
        ...(kind === 'quality-judge' && req.qualityJudgeMode
          ? { qualityJudgeMode: req.qualityJudgeMode }
          : {}),
        ...(kind === 'canvas-storyboard'
          ? { canvasStoryboard: { items: [], width: 1920, height: 1080, fps: 30 } }
          : {}),
        ...(kind === 'card-list'
          ? { cardList: { data: { name: '3D 信息图卡片集', chapters: [], cards: [] } } }
          : {}),
        ...(kind === 'director-timeline'
          ? {
              directorTimeline: {
                data: {
                  version: 2,
                  aspectRatio: '16:9' as const,
                  fps: 30,
                  showGrid: true,
                  tracks: [],
                  cameraClips: [],
                  subtitleClips: [],
                  audioClips: [],
                },
                cards: [],
              },
            }
          : {}),
        ...(kind === 'storyboard' ? { storyboard: { items: [] } } : {}),
      })
    : new ReactAgentRunner(baseCtx)
  const systemPrompt = await runner.previewDefaultSystemPrompt()
  return { systemPrompt }
}

export interface CompactChatRequest {
  sessionId?: string
  previousSummary?: string
  messages: ChatTurnMessage[]
  /** 「提示词调优」模式上下文（所连子智能体及其当前系统提示词） */
  tunerMode?: {
    versions?: Record<string, Array<{ id: string; desc: string; prompt: string; at: number }>>
    targets: Array<{
      nodeId: string
      title: string
      kind: string
      builtinMemory: string
    }>
  }
  /** 「论点树」模式上下文（原子论点 DAG、叙事顺序与成文） */
  argumentDagMode?: {
    dag: import('../../../src/types/argumentDag').ArgumentDagData
  }
  /** 「目标」监督模式上下文（目标描述 + 画布节点快照，供目标组件查询节点内部数据与任务树） */
  goalMode?: {
    goalText: string
    runningNodes?: Array<{
      id: string
      title: string
      kind: string
    }>
    canvasNodes: Array<{
      id: string
      kind: string
      title: string
      state: string
      summary: string
      tableName?: string
      detail?: string
    }>
  }
  qualityJudgeMode?: ChatAgentOptions['qualityJudgeMode']
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
  }
}

export async function runCompactChatHistory(req: CompactChatRequest) {
  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先选择执行模型')
  const syntheticStep: PlanStep = {
    id: 'chat-compact',
    type: 'text-to-text',
    title: '压缩对话记录',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
    },
  }
  const cfg = getApiConfig(syntheticStep)
  if (!cfg) {
    const detail = mc.apiKeyEnv
      ? `密钥「${mc.apiKeyEnv}」未配置，请先在「设置 → 密钥」中配置`
      : `未找到模型「${mc.model}」所属服务商，请在该节点下拉框重新选择可用模型`
    throw new Error(`所选模型「${mc.model}」无法调用：${detail}`)
  }
  const model = buildLanguageModel(
    cfg,
    mc.model,
    mc.modelProvider || 'custom',
    `compact-${Date.now().toString(36)}`,
    'chat-compact',
  )
  const sid = req.sessionId?.trim() || ''
  const piMsgs = sid ? getOrCreatePiAgent(sid).state.messages : []
  const turnsToCompact =
    piMsgs.length > 0
      ? piMessagesToPlainTurns(piMsgs)
      : Array.isArray(req.messages)
        ? req.messages
        : []
  const result = await compactChatHistory({
    model,
    previousSummary: req.previousSummary,
    messages: turnsToCompact,
  })
  if (sid) {
    const keptPi = await toPiMessages({ messages: result.keptMessages }, model)
    replacePiSessionMessages(sid, keptPi, { summary: result.summary })
  }
  return result
}

