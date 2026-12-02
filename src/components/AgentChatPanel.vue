<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowDown,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eraser,
  FileText,
  Image as ImageIcon,
  LoaderCircle,
  MessageSquare,
  Minimize2,
  Paperclip,
  Pencil,
  Plus,
  RotateCw,
  Send,
  Square,
  Trash2,
  X,
} from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import AgentQuestionCard, { type AgentQuestionCardData } from '@/components/AgentQuestionCard.vue'
import {
  extractBoundToolsForNode,
  extractUpstreamInputsForNode,
  type UpstreamInputPayload,
} from '@/mappers/workflowMapper'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import { isVisualConfigLocked, syncConnectedVisualConfig } from '@/utils/visualConfigSync'

export interface ChatAttachmentItem {
  id: string
  name: string
  kind: 'image' | 'text' | 'file'
  mime?: string
  dataUrl?: string
  textContent?: string
}

export interface ChatMessageVersion {
  content: string
  steps?: string[]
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
  attachments?: Array<{ name: string; kind: 'image' | 'text' | 'file'; dataUrl?: string }>
  questionCard?: AgentQuestionCardData
  versions?: ChatMessageVersion[]
  activeVersion?: number
  createdAt: number
}

export interface ChatSessionItem {
  id: string
  title: string
  summary?: string
  messages: ChatMessageItem[]
  createdAt: number
}

const props = withDefaults(
  defineProps<{
    nodeId: string
    nodeTitle: string
    data: GraphNodeData
    model: string
    maxSteps?: number
    compact?: boolean
    placeholder?: string
    emptyTitle?: string
    emptySub?: string
    extraPayload?: () => Record<string, unknown>
  }>(),
  {
    compact: false,
    placeholder: '输入消息，Enter 发送（Shift+Enter 换行，支持粘贴/拖入图片或文件）…',
    emptyTitle: '在下方输入消息开始对话',
    emptySub: '每次发送都会触发一次完整的 ReAct 工具循环',
  },
)

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

function applyLivePatches(patches: Array<{ nodeId: string; key: string; value: string }>) {
  for (const p of patches) {
    if (!p?.nodeId || !p.key) continue
    const target = graph.nodes.find((n) => n.id === p.nodeId)
    if (!target) continue
    if (p.key === '__PREVIEW_TEXT__') {
      target.data.previewText = p.value
      target.data.outputs = {
        ...(target.data.outputs ?? {}),
        JSON: p.value,
        OUT: p.value,
        TEXT: p.value,
      }
      target.data.state = 'done'
      graph.dirty = true
      continue
    }
    if (target.data.locked === true) continue
    if (p.key === 'visualConfig') {
      if (isVisualConfigLocked(target.data.widgets?.visualConfig)) continue
      syncConnectedVisualConfig(graph, p.nodeId, p.value)
      continue
    }
    graph.updateWidget(p.nodeId, p.key, p.value)
  }
}

const upstreamInputs = computed<UpstreamInputPayload[]>(() =>
  extractUpstreamInputsForNode(graph.nodes, graph.edges, props.nodeId),
)

const connectedMemoryBlocks = computed(() => {
  const blocks: Array<{ name: string; items: Array<{ id: string; content: string; locked: boolean }> }> = []
  for (const edge of graph.edges) {
    if (edge.target !== props.nodeId || edge.targetHandle !== 'tools') continue
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src || src.data.kind !== 'agent-memory') continue
    let items: Array<{ id: string; content: string; locked: boolean }> = []
    const raw = src.data.widgets?.items
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) {
          items = parsed
            .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
            .map((x, idx) => ({
              id: String(x.id ?? `mem-${idx + 1}`),
              content: String(x.content ?? x.title ?? '').trim(),
              locked: x.locked === true,
            }))
            .filter((x) => Boolean(x.content))
        }
      } catch {
        items = []
      }
    }
    if (items.length > 0) {
      blocks.push({ name: src.data.title.trim() || '记忆', items })
    }
  }
  return blocks
})

function buildMemorySeedMessage(
  blocks: Array<{ name: string; items: Array<{ id: string; content: string; locked: boolean }> }>,
): ChatMessageItem | null {
  if (blocks.length === 0) return null
  const text = blocks
    .map((b) => {
      const body = b.items.map((it) => it.content).join('\n\n')
      return `[记忆 · ${b.name}]\n${body}`
    })
    .join('\n\n')
  if (!text.trim()) return null
  return {
    id: `msg-memory-${Date.now()}`,
    role: 'user',
    source: 'memory',
    upstreamSignature: JSON.stringify(blocks),
    content: text,
    createdAt: Date.now(),
  }
}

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
  const seeds: ChatMessageItem[] = []
  const memSeed = buildMemorySeedMessage(connectedMemoryBlocks.value)
  if (memSeed) seeds.push(memSeed)
  const upSeed = buildUpstreamSeedMessage(upstreamInputs.value)
  if (upSeed) seeds.push(upSeed)
  return {
    id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: `会话 ${index}`,
    messages: seeds,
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
  graph.updateWidget(props.nodeId, 'sessionsJson', JSON.stringify(next))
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
  void fetch(`${settings.normalizedUrl}/api/agent/sessions/${encodeURIComponent(cur.id)}`, {
    method: 'DELETE',
  }).catch(() => {})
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
  void fetch(`${settings.normalizedUrl}/api/agent/sessions/${encodeURIComponent(cur.id)}/reset`, {
    method: 'POST',
  }).catch(() => {})
  const seeds: ChatMessageItem[] = []
  const memSeed = buildMemorySeedMessage(connectedMemoryBlocks.value)
  if (memSeed) seeds.push(memSeed)
  const upSeed = buildUpstreamSeedMessage(upstreamInputs.value)
  if (upSeed) seeds.push(upSeed)
  updateActiveSession((s) => ({ ...s, messages: seeds, summary: undefined }))
  summaryExpanded.value = false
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

function enrichBoundTools(
  rawTools: ReturnType<typeof extractBoundToolsForNode>,
) {
  return rawTools.map((entry) => {
    if (!entry.step) return entry
    const extra: Record<string, string> = {}

    const modelId = typeof entry.step.params.model === 'string' ? entry.step.params.model : ''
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
      typeof entry.step.params.agentModel === 'string' ? entry.step.params.agentModel : ''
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

    if (Object.keys(extra).length === 0) return entry
    return {
      ...entry,
      step: {
        ...entry.step,
        params: {
          ...entry.step.params,
          ...extra,
        },
      },
    }
  })
}

// 对话、流式中断、智能滚底状态
const sending = ref(false)
const compacting = ref(false)

// 将连入的「记忆」与「多元输入」上游内容直接作为用户消息同步注入到当前会话开头
watch(
  [connectedMemoryBlocks, upstreamInputs, activeSessionId],
  ([memBlocks, inputs, curId]) => {
    if (!curId || sending.value) return
    const cur = sessions.value.find((s) => s.id === curId)
    if (!cur) return

    const existingMem = cur.messages.find((m) => m.source === 'memory')
    const existingUp = cur.messages.find((m) => m.source === 'upstream')
    const nextMemSig = memBlocks.length > 0 ? JSON.stringify(memBlocks) : ''
    const nextUpSig = inputs.length > 0 ? JSON.stringify(inputs) : ''

    const memSame =
      (!nextMemSig && !existingMem) ||
      (Boolean(nextMemSig) && existingMem?.upstreamSignature === nextMemSig)
    const upSame =
      (!nextUpSig && !existingUp) ||
      (Boolean(nextUpSig) && existingUp?.upstreamSignature === nextUpSig)
    if (memSame && upSame) return

    updateActiveSession((s) => {
      const rest = s.messages.filter((m) => m.source !== 'memory' && m.source !== 'upstream')
      const head: ChatMessageItem[] = []
      const memSeed = buildMemorySeedMessage(memBlocks)
      if (memSeed) {
        head.push(
          existingMem
            ? { ...memSeed, id: existingMem.id, createdAt: existingMem.createdAt }
            : memSeed,
        )
      }
      const upSeed = buildUpstreamSeedMessage(inputs)
      if (upSeed) {
        head.push(
          existingUp
            ? { ...upSeed, id: existingUp.id, createdAt: existingUp.createdAt }
            : upSeed,
        )
      }
      return { ...s, messages: [...head, ...rest] }
    })
  },
  { immediate: true },
)
const liveLog = ref('')
const summaryExpanded = ref(false)
const expandedSteps = ref<Record<string, boolean>>({})
const copiedMsgId = ref<string | null>(null)
const chatBodyRef = ref<HTMLElement | null>(null)
const isNearBottom = ref(true)
let activeAbortController: AbortController | null = null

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

function scrollToBottom(force = false) {
  if (!force && !isNearBottom.value) return
  void nextTick(() => {
    const el = chatBodyRef.value
    if (el) {
      el.scrollTop = el.scrollHeight
      isNearBottom.value = true
    }
  })
}

function toggleStepTrace(msgId: string) {
  expandedSteps.value = {
    ...expandedSteps.value,
    [msgId]: !expandedSteps.value[msgId],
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
        attachments: chosen.attachments,
      }
    }),
  }))
}

function stopGeneration() {
  if (activeAbortController) {
    activeAbortController.abort()
    activeAbortController = null
  }
}

onBeforeUnmount(() => {
  stopGeneration()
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
    const resp = await fetch(`${settings.normalizedUrl}/api/agent/compact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: cur.id,
        previousSummary: cur.summary,
        messages: cur.messages.map((m) => ({ role: m.role, content: m.content })),
        modelConfig: buildModelConfigPayload(chosenModel),
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      summary?: string
      keptMessages?: Array<{ role: 'user' | 'assistant'; content: string }>
      compressedCount?: number
      error?: string
    }
    if (!resp.ok || data.error) {
      throw new Error(data.error || `压缩失败 (${resp.status})`)
    }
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
}) {
  const chosenModel = props.model.trim()
  if (!chosenModel) {
    toast.push('warning', '请先选择执行模型')
    return
  }

  sending.value = true
  liveLog.value = '[启动] 智能体思考中…'
  const controller = new AbortController()
  activeAbortController = controller
  scrollToBottom(true)

  try {
    const boundTools = enrichBoundTools(
      extractBoundToolsForNode(graph.nodes, graph.edges, props.nodeId),
    )
    const curUpstream = upstreamInputs.value
    const upstreamInjectedInHistory = Boolean(
      activeSession.value?.messages.some((m) => m.source === 'upstream'),
    )
    const extra = props.extraPayload ? props.extraPayload() : {}
    const resp = await fetch(`${settings.normalizedUrl}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        nodeId: props.nodeId,
        nodeTitle: props.nodeTitle,
        sessionId: activeSession.value?.id,
        sessionTitle: activeSession.value?.title,
        ...(opts.resetSessionHistory ? { resetSessionHistory: true } : {}),
        message: opts.message,
        history: opts.history,
        summary: opts.summary,
        ...(typeof props.maxSteps === 'number' && props.maxSteps > 0 ? { maxSteps: props.maxSteps } : {}),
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
      }),
    })
    if (!resp.ok || !resp.body) {
      throw new Error(`请求失败 (${resp.status})`)
    }

    const reader = resp.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let finalReply = ''
    let finalSteps: string[] = []
    let finalQuestionCard: AgentQuestionCardData | undefined
    let compactedState: { summary: string; keptCount: number } | undefined
    let streamError = ''

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const chunks = buffer.split('\n\n')
      buffer = chunks.pop() ?? ''

      for (const chunk of chunks) {
        const line = chunk
          .split('\n')
          .find((l) => l.startsWith('data:'))
          ?.slice(5)
          .trim()
        if (!line) continue
        try {
          const ev = JSON.parse(line) as {
            type: 'progress' | 'widget-sync' | 'done' | 'error'
            logText?: string
            patches?: Array<{ nodeId: string; key: string; value: string }>
            reply?: string
            stepsLog?: string[]
            widgetPatches?: Array<{ nodeId: string; key: string; value: string }>
            questionCard?: AgentQuestionCardData
            compactedState?: { summary: string; keptCount: number }
            error?: string
          }
          if (ev.type === 'progress' && typeof ev.logText === 'string') {
            liveLog.value = ev.logText
            scrollToBottom(false)
          } else if (ev.type === 'widget-sync' && Array.isArray(ev.patches)) {
            applyLivePatches(ev.patches)
          } else if (ev.type === 'done') {
            finalReply = ev.reply ?? ''
            finalSteps = Array.isArray(ev.stepsLog) ? ev.stepsLog : []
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
        } catch {
          /* ignore malformed SSE line */
        }
      }
    }

    if (streamError) {
      throw new Error(streamError)
    }

    const newVersion: ChatMessageVersion = {
      content: finalReply || '（已完成）',
      steps: finalSteps.length > 0 ? finalSteps : undefined,
      questionCard: finalQuestionCard,
      createdAt: Date.now(),
    }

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
              : [{ content: m.content, steps: m.steps, questionCard: m.questionCard, createdAt: m.createdAt }]
          prevVersions.push(newVersion)
          return {
            ...m,
            content: newVersion.content,
            steps: newVersion.steps,
            questionCard: newVersion.questionCard,
            versions: prevVersions,
            activeVersion: prevVersions.length - 1,
          }
        })
      } else {
        const assistantMsg: ChatMessageItem = {
          id: `msg-${Date.now()}-a`,
          role: 'assistant',
          content: newVersion.content,
          steps: newVersion.steps,
          questionCard: newVersion.questionCard,
          versions: [newVersion],
          activeVersion: 0,
          createdAt: newVersion.createdAt,
        }
        nextMessages.push(assistantMsg)
      }
      return { ...s, summary: nextSummary, messages: nextMessages }
    })
    scrollToBottom(false)
  } catch (err) {
    const isAbort =
      controller.signal.aborted ||
      (err instanceof DOMException && err.name === 'AbortError')
    if (isAbort) {
      const partialSteps = liveLog.value
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
      const stoppedContent = '（已停止生成）'
      if (!opts.replaceAssistantId) {
        updateActiveSession((s) => ({
          ...s,
          messages: [
            ...s.messages,
            {
              id: `msg-${Date.now()}-stop`,
              role: 'assistant',
              content: stoppedContent,
              steps: partialSteps.length > 0 ? partialSteps : undefined,
              createdAt: Date.now(),
            },
          ],
        }))
      }
      toast.push('info', '已停止生成')
      return
    }

    const msg = err instanceof Error ? err.message : String(err)
    toast.push('error', '智能体对话失败', msg)
    if (!opts.replaceAssistantId) {
      updateActiveSession((s) => ({
        ...s,
        messages: [
          ...s.messages,
          {
            id: `msg-${Date.now()}-err`,
            role: 'assistant',
            content: `**执行出错**：${msg}`,
            createdAt: Date.now(),
          },
        ],
      }))
    }
    scrollToBottom(false)
  } finally {
    if (activeAbortController === controller) activeAbortController = null
    sending.value = false
    liveLog.value = ''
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

async function sendMessage() {
  const text = inputText.value.trim()
  const atts = [...draftAttachments.value]
  if ((!text && atts.length === 0) || sending.value || compacting.value) return
  if (!props.model.trim()) {
    toast.push('warning', '请先选择执行模型')
    return
  }
  const cur = activeSession.value
  if (!cur) return

  const historySnapshot = cur.messages.map((m) => ({ role: m.role, content: m.content }))
  const summarySnapshot = cur.summary
  const msgText = text || `（发送了 ${atts.length} 个附件）`
  const attPreviews = atts.map((a) => ({
    name: a.name,
    kind: a.kind,
    ...(a.kind === 'image' ? { dataUrl: a.dataUrl } : {}),
  }))
  const userVersion: ChatMessageVersion = {
    content: msgText,
    attachments: attPreviews.length > 0 ? attPreviews : undefined,
    createdAt: Date.now(),
  }
  const userMsg: ChatMessageItem = {
    id: `msg-${Date.now()}-u`,
    role: 'user',
    content: msgText,
    attachments: attPreviews.length > 0 ? attPreviews : undefined,
    versions: [userVersion],
    activeVersion: 0,
    createdAt: userVersion.createdAt,
  }

  const shouldAutoTitle = cur.messages.length === 0 && /^会话 \d+$/.test(cur.title)
  const autoTitle = msgText.replace(/\s+/g, ' ').slice(0, 14) + (msgText.length > 14 ? '…' : '')

  updateActiveSession((s) => ({
    ...s,
    title: shouldAutoTitle ? autoTitle : s.title,
    messages: [...s.messages, userMsg],
  }))

  inputText.value = ''
  draftsBySession.value[cur.id] = ''
  draftAttachments.value = []

  await runAgentStreamTurn({
    message: msgText,
    history: historySnapshot,
    summary: summarySnapshot,
    attachments: atts,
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
  const historyBeforeUser = cur.messages
    .slice(0, userIdx)
    .map((m) => ({ role: m.role, content: m.content }))

  await runAgentStreamTurn({
    message: userMsg.content,
    history: historyBeforeUser,
    summary: cur.summary,
    replaceAssistantId: targetMsg.id,
    resetSessionHistory: true,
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

  const historyBefore = cur.messages
    .slice(0, msgIndex)
    .map((m) => ({ role: m.role, content: m.content }))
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
  })
}

function onInputKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    void sendMessage()
  }
}
</script>

<template>
  <div
    class="relative flex min-h-0 flex-1 flex-col gap-1.5"
    @dragover.prevent="draggingOver = true"
    @dragleave.self="draggingOver = false"
    @drop.prevent="onDrop"
  >
    <!-- 拖拽文件覆盖层 -->
    <div
      v-if="draggingOver"
      class="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-accent bg-ui-950/85 text-[11px] text-accent-hi backdrop-blur-xs"
    >
      <Paperclip :size="16" />
      <span>松开添加图片或文本附件</span>
    </div>

    <!-- 顶部：会话管理栏（切换 / 重命名 / 新建 / 压缩 / 清空 / 删除） -->
    <div class="flex shrink-0 items-center gap-1">
      <div class="relative min-w-0 flex-1">
        <input
          v-if="renamingSession"
          v-model="renameDraft"
          class="nodrag nopan field h-[24px] w-full px-2 text-[10px]"
          placeholder="输入会话名称…"
          @mousedown.stop
          @keydown.enter.prevent="commitRenameSession"
          @keydown.esc.prevent="renamingSession = false"
          @blur="commitRenameSession"
        />
        <select
          v-else
          v-model="activeSessionId"
          :disabled="sending || compacting"
          class="nodrag nopan field h-[24px] w-full pl-2 pr-5 text-[10px] font-medium"
          @mousedown.stop
        >
          <option v-for="s in sessions" :key="s.id" :value="s.id">
            {{ s.title }}（{{ s.messages.length }}条）
          </option>
        </select>
      </div>

      <button
        type="button"
        class="nodrag nopan flex size-[24px] shrink-0 items-center justify-center rounded bg-[var(--overlay-soft)] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-45"
        title="重命名当前会话"
        :disabled="sending || compacting"
        @mousedown.stop
        @click.stop="startRenameSession"
      >
        <Pencil :size="10" />
      </button>

      <button
        type="button"
        class="nodrag nopan inline-flex h-[24px] shrink-0 items-center justify-center gap-0.5 rounded bg-[var(--overlay-soft)] px-1.5 text-[9.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi disabled:opacity-45"
        title="新建会话"
        :disabled="sending || compacting"
        @mousedown.stop
        @click.stop="createSession"
      >
        <Plus :size="10" />
        <span>新会话</span>
      </button>

      <button
        type="button"
        class="nodrag nopan inline-flex h-[24px] shrink-0 items-center justify-center gap-0.5 rounded bg-[var(--overlay-soft)] px-1.5 text-[9.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi disabled:opacity-45"
        title="使用 AI 压缩当前会话的较早聊天记录为摘要"
        :disabled="sending || compacting || !activeSession?.messages.length"
        @mousedown.stop
        @click.stop="compactActiveSession"
      >
        <LoaderCircle v-if="compacting" :size="10" class="animate-spin-slow" />
        <Minimize2 v-else :size="10" />
        <span>压缩</span>
      </button>

      <button
        type="button"
        class="nodrag nopan flex size-[24px] shrink-0 items-center justify-center rounded bg-[var(--overlay-soft)] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-warn disabled:opacity-45"
        title="清空当前会话记录"
        :disabled="sending || compacting || (!activeSession?.messages.length && !activeSession?.summary)"
        @mousedown.stop
        @click.stop="clearActiveSession"
      >
        <Eraser :size="10.5" />
      </button>

      <button
        v-if="sessions.length > 1"
        type="button"
        class="nodrag nopan flex size-[24px] shrink-0 items-center justify-center rounded bg-[var(--overlay-soft)] text-ui-500 transition hover:bg-danger/15 hover:text-danger disabled:opacity-45"
        title="删除当前会话"
        :disabled="sending || compacting"
        @mousedown.stop
        @click.stop="deleteActiveSession"
      >
        <Trash2 :size="10.5" />
      </button>
    </div>

    <!-- 中部：对话消息流 + 回到底部悬浮按钮 -->
    <div class="relative min-h-0 flex-1">
      <div
        ref="chatBodyRef"
        class="nodrag nopan flex flex-col gap-2 overflow-y-auto rounded-lg bg-ui-950/90 p-2"
        :class="compact ? 'h-[168px]' : data.height ? 'h-full min-h-[160px]' : 'h-[260px]'"
        @mousedown.stop
        @wheel.stop
        @scroll="onChatScroll"
      >
        <!-- 已压缩历史摘要折叠条 -->
        <div
          v-if="activeSession?.summary"
          class="shrink-0 rounded-md bg-accent/[0.08] px-2 py-1 text-[9.5px]"
        >
          <button
            type="button"
            class="flex w-full items-center justify-between text-left font-medium text-accent-hi"
            @click.stop="summaryExpanded = !summaryExpanded"
          >
            <span class="inline-flex items-center gap-1">
              <Minimize2 :size="9.5" />
              <span>已压缩历史上下文摘要</span>
            </span>
            <ChevronDown v-if="summaryExpanded" :size="11" />
            <ChevronRight v-else :size="11" />
          </button>
          <div v-if="summaryExpanded" class="mt-1.5 pt-1 text-[10px] text-ui-300">
            <MarkdownRenderer :source="activeSession.summary" />
          </div>
        </div>

        <!-- 空状态 -->
        <div
          v-if="!activeSession?.messages.length && !sending"
          class="flex flex-1 flex-col items-center justify-center gap-1 py-4 text-center text-[10px] text-ui-500"
        >
          <MessageSquare :size="16" class="text-ui-600" />
          <div>{{ emptyTitle }}</div>
          <div class="text-[9px] text-ui-600">{{ emptySub }}</div>
        </div>

        <!-- 消息气泡 -->
        <div
          v-for="(msg, mIdx) in activeSession?.messages ?? []"
          :key="msg.id"
          class="group/msg flex shrink-0 flex-col gap-1"
          :class="msg.role === 'user' ? 'items-end' : 'items-start'"
        >
          <!-- 结构化可折叠的 ReAct 工具执行步骤 -->
          <div
            v-if="msg.role === 'assistant' && msg.steps && msg.steps.length > 0"
            class="max-w-[95%] rounded-md bg-ui-900/70 px-2 py-1 text-[9px] text-ui-400"
          >
            <button
              type="button"
              class="flex items-center gap-1 transition hover:text-ui-200"
              @click.stop="toggleStepTrace(msg.id)"
            >
              <ChevronDown v-if="expandedSteps[msg.id]" :size="10" />
              <ChevronRight v-else :size="10" />
              <Bot :size="9.5" class="text-accent-hi" />
              <span>ReAct 执行过程（{{ msg.steps.length }} 步）</span>
            </button>
            <div v-if="expandedSteps[msg.id]" class="mt-1.5 flex max-h-[130px] flex-col gap-1 overflow-y-auto">
              <div
                v-for="(sLine, sIdx) in msg.steps"
                :key="sIdx"
                class="flex items-start gap-1.5 text-[9px] leading-snug"
              >
                <span
                  class="shrink-0 rounded px-1 py-[0.5px] text-[8.5px] font-medium"
                  :class="parseStepLine(sLine).tone"
                >
                  {{ parseStepLine(sLine).tag }}
                </span>
                <span class="break-all text-ui-300">{{ parseStepLine(sLine).text }}</span>
              </div>
            </div>
          </div>

          <!-- 用户消息内联编辑态 -->
          <div
            v-if="editingMsgId === msg.id"
            class="w-[92%] space-y-1.5 rounded-xl bg-ui-900 p-2"
          >
            <textarea
              v-model="editingMsgText"
              rows="2"
              class="field h-auto w-full resize-none px-2 py-1 text-[10.5px] leading-relaxed"
              @keydown.enter.ctrl.prevent="submitEditMessage(mIdx)"
              @keydown.esc.prevent="cancelEditMessage"
            />
            <div class="flex items-center justify-end gap-1.5">
              <button
                type="button"
                class="rounded bg-[var(--overlay-soft)] px-2 py-0.5 text-[9.5px] text-ui-300 hover:bg-[var(--overlay-hover)]"
                @click.stop="cancelEditMessage"
              >
                取消
              </button>
              <button
                type="button"
                class="rounded bg-accent px-2 py-0.5 text-[9.5px] text-white hover:opacity-90"
                @click.stop="submitEditMessage(mIdx)"
              >
                保存并重发
              </button>
            </div>
          </div>

          <!-- 气泡主体 -->
          <div
            v-else
            class="relative max-w-[92%] select-text rounded-xl px-2.5 py-1.5 text-[10.5px] leading-relaxed"
            :class="
              msg.source === 'memory'
                ? 'bg-amber-500/12 text-ui-100'
                : msg.source === 'upstream'
                  ? 'bg-sky-500/12 text-ui-100'
                  : msg.role === 'user'
                    ? 'bg-accent/18 text-ui-100'
                    : 'bg-ui-900/90 text-ui-200'
            "
          >
            <!-- 上游 / 记忆自动注入标识 -->
            <div
              v-if="msg.source === 'memory'"
              class="mb-1 inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-medium text-amber-300"
            >
              <span>记忆</span>
            </div>
            <div
              v-else-if="msg.source === 'upstream'"
              class="mb-1 inline-flex items-center gap-1 rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-medium text-sky-300"
            >
              <span>上游输入</span>
            </div>

            <!-- 消息附带的附件预览 -->
            <div v-if="msg.attachments?.length" class="mb-1.5 flex flex-wrap gap-1.5">
              <div
                v-for="(att, aIdx) in msg.attachments"
                :key="aIdx"
                class="inline-flex items-center gap-1 rounded-md bg-ui-950/60 px-1.5 py-0.5 text-[9px] text-ui-300"
              >
                <img
                  v-if="att.kind === 'image' && att.dataUrl"
                  :src="att.dataUrl"
                  :alt="att.name"
                  class="size-7 rounded object-cover"
                />
                <FileText v-else :size="10" class="text-ui-400" />
                <span class="max-w-[120px] truncate">{{ att.name }}</span>
              </div>
            </div>

            <MarkdownRenderer v-if="msg.role === 'assistant'" :source="msg.content" />
            <div v-else class="whitespace-pre-wrap break-words">{{ msg.content }}</div>

            <!-- 交互式选项提问卡片 -->
            <AgentQuestionCard
              v-if="msg.role === 'assistant' && msg.questionCard"
              :card="msg.questionCard"
              :disabled="sending || compacting"
              @submit="(p) => onAnswerQuestionCard(msg.id, p)"
            />
          </div>

          <!-- 气泡下方操作栏（分支切换 + 复制 + 编辑/重新生成） -->
          <div
            v-if="editingMsgId !== msg.id"
            class="flex items-center gap-1 px-0.5 text-[9px] text-ui-500"
            :class="getVersionInfo(msg).total > 1 ? 'opacity-100' : 'opacity-0 transition group-hover/msg:opacity-100'"
          >
            <!-- 分支切换器 (< 1 / 2 >) -->
            <div
              v-if="getVersionInfo(msg).total > 1"
              class="inline-flex items-center gap-0.5 rounded bg-ui-900/80 px-1 py-[1px] text-ui-300"
            >
              <button
                type="button"
                class="flex size-3.5 items-center justify-center rounded hover:bg-[var(--overlay-hover)] disabled:opacity-35"
                :disabled="getVersionInfo(msg).index <= 0 || sending"
                @click.stop="switchMessageVersion(msg.id, -1)"
              >
                <ChevronLeft :size="9" />
              </button>
              <span class="mono px-0.5 text-[8.5px]">
                {{ getVersionInfo(msg).index + 1 }}/{{ getVersionInfo(msg).total }}
              </span>
              <button
                type="button"
                class="flex size-3.5 items-center justify-center rounded hover:bg-[var(--overlay-hover)] disabled:opacity-35"
                :disabled="getVersionInfo(msg).index >= getVersionInfo(msg).total - 1 || sending"
                @click.stop="switchMessageVersion(msg.id, 1)"
              >
                <ChevronRight :size="9" />
              </button>
            </div>

            <button
              type="button"
              class="flex size-4 items-center justify-center rounded hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              title="复制消息"
              @click.stop="copyMessage(msg)"
            >
              <Check v-if="copiedMsgId === msg.id" :size="9" class="text-emerald-400" />
              <Copy v-else :size="9" />
            </button>

            <button
              v-if="msg.role === 'user'"
              type="button"
              class="flex size-4 items-center justify-center rounded hover:bg-[var(--overlay-hover)] hover:text-accent-hi disabled:opacity-35"
              title="编辑并重新发送"
              :disabled="sending || compacting"
              @click.stop="startEditMessage(msg)"
            >
              <Pencil :size="9" />
            </button>

            <button
              v-if="msg.role === 'assistant'"
              type="button"
              class="flex size-4 items-center justify-center rounded hover:bg-[var(--overlay-hover)] hover:text-accent-hi disabled:opacity-35"
              title="重新生成回复（保留为新分支）"
              :disabled="sending || compacting"
              @click.stop="regenerateAssistant(mIdx)"
            >
              <RotateCw :size="9" />
            </button>
          </div>
        </div>

        <!-- 实时执行中的结构化 ReAct 过程 -->
        <div v-if="sending" class="flex shrink-0 flex-col items-start gap-1">
          <div class="w-full rounded-xl bg-ui-900/90 px-2.5 py-2">
            <div class="mb-1.5 flex items-center gap-1.5 text-[9.5px] font-medium text-accent-hi">
              <LoaderCircle :size="10.5" class="animate-spin-slow" />
              <span>ReAct 循环执行中…</span>
            </div>
            <div class="flex max-h-[100px] flex-col gap-1 overflow-y-auto">
              <div
                v-for="(row, rIdx) in liveStepRows"
                :key="rIdx"
                class="flex items-start gap-1.5 text-[9px] leading-snug"
              >
                <span class="shrink-0 rounded px-1 py-[0.5px] text-[8.5px] font-medium" :class="row.tone">
                  {{ row.tag }}
                </span>
                <span class="break-all text-ui-300">{{ row.text }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 悬浮「回到底部」按钮 -->
      <button
        v-if="!isNearBottom"
        type="button"
        class="nodrag nopan absolute bottom-2 right-2.5 z-10 inline-flex items-center gap-1 rounded-full bg-ui-800/95 px-2 py-1 text-[9.5px] text-ui-200 shadow-float transition hover:bg-ui-700"
        title="回到底部"
        @mousedown.stop
        @click.stop="scrollToBottom(true)"
      >
        <ArrowDown :size="10" />
        <span>回到底部</span>
      </button>
    </div>

    <!-- 待发送附件预览条 -->
    <div v-if="draftAttachments.length > 0" class="nodrag nopan flex shrink-0 flex-wrap gap-1" @mousedown.stop>
      <div
        v-for="att in draftAttachments"
        :key="att.id"
        class="inline-flex items-center gap-1 rounded-md bg-ui-900 px-1.5 py-0.5 text-[9.5px] text-ui-200"
      >
        <img
          v-if="att.kind === 'image' && att.dataUrl"
          :src="att.dataUrl"
          :alt="att.name"
          class="size-4 rounded object-cover"
        />
        <ImageIcon v-else-if="att.kind === 'image'" :size="10" class="text-fuchsia-300" />
        <FileText v-else :size="10" class="text-ui-400" />
        <span class="max-w-[110px] truncate">{{ att.name }}</span>
        <button
          type="button"
          class="flex size-3.5 items-center justify-center rounded text-ui-500 hover:bg-danger/20 hover:text-danger"
          @click.stop="removeDraftAttachment(att.id)"
        >
          <X :size="9" />
        </button>
      </div>
    </div>

    <!-- 底部：附件按钮 + 输入框 + 发送/停止按钮 -->
    <div class="nodrag nopan flex shrink-0 items-end gap-1.5" @mousedown.stop>
      <input
        ref="fileInputRef"
        type="file"
        multiple
        class="hidden"
        @change="onFileInputChange"
      />
      <button
        type="button"
        class="flex shrink-0 items-center justify-center rounded-md bg-[var(--overlay-soft)] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-45"
        :class="compact ? 'size-[32px]' : 'size-[42px]'"
        title="添加图片或文本附件（也可直接粘贴或拖入）"
        :disabled="sending || compacting"
        @click.stop="fileInputRef?.click()"
      >
        <Paperclip :size="12" />
      </button>

      <textarea
        v-model="inputText"
        :rows="compact ? 1 : 2"
        :disabled="sending || compacting"
        :placeholder="placeholder"
        class="field field-compact h-auto min-w-0 flex-1 resize-none px-2 py-1.5 text-[10.5px] leading-[1.45]"
        :class="compact ? 'min-h-[32px] max-h-[72px]' : 'min-h-[42px] max-h-[100px]'"
        @keydown="onInputKeydown"
        @paste="onPaste"
        @wheel.stop
      />

      <button
        v-if="sending"
        type="button"
        class="flex shrink-0 items-center justify-center rounded-md bg-danger/85 px-2.5 text-[10.5px] text-white transition hover:bg-danger"
        :class="compact ? 'h-[32px]' : 'h-[42px]'"
        title="停止生成"
        @click.stop="stopGeneration"
      >
        <Square :size="11" />
      </button>
      <button
        v-else
        type="button"
        class="btn btn-primary flex shrink-0 items-center justify-center px-2.5 text-[10.5px]"
        :class="compact ? 'h-[32px]' : 'h-[42px]'"
        :disabled="compacting || (!inputText.trim() && draftAttachments.length === 0)"
        title="发送并触发 ReAct 循环"
        @click.stop="sendMessage"
      >
        <Send :size="12" />
      </button>
    </div>
  </div>
</template>
