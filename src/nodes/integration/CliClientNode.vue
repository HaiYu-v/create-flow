<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  Brain,
  Check,
  ChevronDown,
  Copy,
  FolderOpen,
  History,
  Maximize2,
  Paperclip,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import AgentChatHistoryList, { type SharedChatRecord } from '@/components/AgentChatHistoryList.vue'
import DirectoryInput from '@/components/DirectoryInput.vue'
import CliConfigFields from '@/components/settings/CliConfigFields.vue'
import {
  collectCachedOutputs,
  renderPromptTemplateLive,
} from '@/mappers/workflowMapper'
import { useReactNode } from '@/composables/useReactNode'
import {
  detectLocalClis,
  fetchCliModels,
  fetchCliSessionHistory,
  fetchCliSessions,
  sendCliMessageStream,
  syncCanvasEditorFile,
  syncCliAgentsMdFile,
  uploadMediaCacheFile,
  type CliCanvasEditorRefPayload,
  type CliModelInfo,
  type CliSessionInfo,
  type DetectedCli,
} from '@/services/cloudApi'
import { registerFrontendAgentMessageHandler } from '@/composables/useAgentChat'
import type { ChatToolCallRecord, ChatTraceEntry } from '@/services/agentApi'
import { NODE_DEFS } from '@/data/nodeDefs'
import { formatCliChatHistory } from '@/utils/cliChatHistory'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import type { CliConfig, CliToolId } from '@/types/model'

interface CliChatItem {
  id: string
  role: 'user' | 'assistant' | 'error'
  text: string
  cliLabel?: string
  reasoning?: string
  toolCalls?: ChatToolCallRecord[]
  traceTimeline?: ChatTraceEntry[]
  at: number
}

interface QueuedPrompt {
  id: string
  text: string
  mediaInputs?: string[]
}

interface DraftAttachment {
  id: string
  name: string
  url: string
  kind: string
}

const TOOL_OPTIONS: Array<{ tool: CliToolId; shortLabel: string; label: string; command: string }> = [
  { tool: 'agy', shortLabel: '反重力', label: 'Antigravity (agy)', command: 'agy' },
  { tool: 'codex', shortLabel: 'Codex', label: 'OpenAI Codex (codex)', command: 'codex' },
  { tool: 'dsh', shortLabel: 'DSH', label: 'DSH (dsh)', command: 'dsh' },
  { tool: 'custom', shortLabel: '自定义', label: '自定义 CLI', command: '' },
]

const EFFORT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '默认' },
  { value: 'none', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'xhigh', label: '超高' },
  { value: 'max', label: '极高' },
]

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const projects = useProjectStore()
const settings = useSettingsStore()
const toast = useToastStore()

const {
  connectedTools,
  toolBadgeClass,
  getToolNote,
  setToolNote,
  isToolReadOnly,
  setToolReadOnly,
  canCreateTask,
  setCanCreateTask,
  getTaskExcludeInputFields,
  setTaskExcludeInputFields,
  canManageJson,
  setCanManageJson,
  canEditDag,
  setCanEditDag,
} = useReactNode(
  () => props.id,
  () => props.data,
  { autoSelectModel: false },
)

const configOpen = ref(false)
const cwdPopoverOpen = ref(false)
const sessionPopoverOpen = ref(false)
const mcpPopoverOpen = ref(false)
const expandModalOpen = ref(false)
const sending = ref(false)
const uploadingMedia = ref(false)
const loadingSessions = ref(false)
const loadingHistory = ref(false)
const loadingModels = ref(false)
const sessionSearch = ref('')

const detectedClis = ref<DetectedCli[]>([])
const localSessions = ref<CliSessionInfo[]>([])
const localModels = ref<CliModelInfo[]>([])
const queuedPrompts = ref<QueuedPrompt[]>([])
const draftAttachments = ref<DraftAttachment[]>([])
const connectedCanvasEditors = ref<CliCanvasEditorRefPayload[]>([])

const streamingText = ref('')
const streamingReasoning = ref('')
const streamingToolCalls = ref<ChatToolCallRecord[]>([])
const streamingTraceTimeline = ref<ChatTraceEntry[]>([])

const historyListRef = ref<InstanceType<typeof AgentChatHistoryList> | null>(null)
const modalHistoryListRef = ref<InstanceType<typeof AgentChatHistoryList> | null>(null)
const composerRef = ref<HTMLTextAreaElement | null>(null)
const modalComposerRef = ref<HTMLTextAreaElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)

let abortCtrl: AbortController | null = null
let unregisterAgentMsgHandler: (() => void) | null = null
let agentsMdSyncTimer: ReturnType<typeof setTimeout> | null = null
let sessionReqSeq = 0
let modelReqSeq = 0
let historyReqSeq = 0

const externalLiveStream = computed<{
  running: boolean
  text: string
  reasoning: string
  toolCalls: ChatToolCallRecord[]
  traceTimeline: ChatTraceEntry[]
}>(() => {
  const raw = String(props.data.widgets?.__CLI_LIVE_STREAM__ ?? '').trim()
  if (!raw) return { running: false, text: '', reasoning: '', toolCalls: [], traceTimeline: [] }
  try {
    const parsed = JSON.parse(raw) as {
      running?: boolean
      text?: string
      reasoning?: string
      toolCalls?: ChatToolCallRecord[]
      traceTimeline?: ChatTraceEntry[]
    }
    return {
      running: Boolean(parsed?.running),
      text: typeof parsed?.text === 'string' ? parsed.text : '',
      reasoning: typeof parsed?.reasoning === 'string' ? parsed.reasoning : '',
      toolCalls: Array.isArray(parsed?.toolCalls) ? parsed.toolCalls : [],
      traceTimeline: Array.isArray(parsed?.traceTimeline) ? parsed.traceTimeline : [],
    }
  } catch {
    return { running: false, text: '', reasoning: '', toolCalls: [], traceTimeline: [] }
  }
})

const effectiveStreamingText = computed(() =>
  sending.value ? streamingText.value : externalLiveStream.value.text,
)
const effectiveStreamingReasoning = computed(() =>
  sending.value ? streamingReasoning.value : externalLiveStream.value.reasoning,
)
const effectiveStreamingToolCalls = computed(() =>
  sending.value ? streamingToolCalls.value : externalLiveStream.value.toolCalls,
)
const effectiveStreamingTraceTimeline = computed(() =>
  sending.value ? streamingTraceTimeline.value : externalLiveStream.value.traceTimeline,
)

const sharedChatRecords = computed<SharedChatRecord[]>(() =>
  messages.value.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.text,
    badge: m.cliLabel,
    reasoning: m.reasoning,
    toolCalls: m.toolCalls,
    traceTimeline: m.traceTimeline,
  })),
)

function createDefaultCli(): CliConfig {
  const firstSaved = models.providers.find((p) => p.protocol === 'local-cli' && p.cli)?.cli
  if (firstSaved) return { ...firstSaved, reasoningEffort: firstSaved.reasoningEffort ?? '' }
  return {
    tool: 'codex',
    command: 'codex',
    model: '',
    reasoningEffort: '',
    sessionMode: 'new',
    sessionId: '',
    extraArgs: '',
    cwd: '',
  }
}

function parseStoredCli(): CliConfig {
  const raw = String(props.data.widgets.cliConfigJson ?? '').trim()
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<CliConfig>
      if (parsed && typeof parsed === 'object' && parsed.tool) {
        return {
          tool: parsed.tool,
          command: parsed.command ?? (parsed.tool === 'custom' ? '' : parsed.tool),
          model: parsed.model ?? '',
          reasoningEffort: parsed.reasoningEffort ?? String(props.data.widgets.reasoningEffort ?? ''),
          sessionMode: parsed.sessionMode ?? 'new',
          sessionId: parsed.sessionId ?? '',
          extraArgs: parsed.extraArgs ?? '',
          cwd: parsed.cwd ?? '',
        }
      }
    } catch {
      /* fallback to default */
    }
  }
  return createDefaultCli()
}

const cliConfig = reactive<CliConfig>(parseStoredCli())

const savedCliProviders = computed(() =>
  models.providers.filter((p) => p.protocol === 'local-cli' && p.cli),
)

const currentToolMeta = computed(
  () => TOOL_OPTIONS.find((t) => t.tool === cliConfig.tool) ?? TOOL_OPTIONS[0],
)

const currentToolAvailable = computed(() => {
  if (cliConfig.tool === 'custom') return null
  const found = detectedClis.value.find((d) => d.tool === cliConfig.tool)
  return found ? found.available : null
})

function isToolAvailable(tool: CliToolId): boolean | null {
  if (tool === 'custom') return null
  const found = detectedClis.value.find((d) => d.tool === tool)
  return found ? found.available : null
}

const activeSessionInfo = computed(() => {
  const sid = cliConfig.sessionId.trim()
  if (!sid) return null
  return localSessions.value.find((s) => s.id === sid) ?? null
})

const activeSessionLabel = computed(() => {
  if (cliConfig.sessionMode === 'specific' && cliConfig.sessionId.trim()) {
    return activeSessionInfo.value?.title || `会话 ${cliConfig.sessionId.trim().slice(0, 8)}`
  }
  if (cliConfig.sessionMode === 'continue') {
    return '继续最近会话'
  }
  return '新对话'
})

const filteredSessions = computed(() => {
  const q = sessionSearch.value.trim().toLowerCase()
  if (!q) return localSessions.value
  return localSessions.value.filter(
    (s) => s.title.toLowerCase().includes(q) || s.id.toLowerCase().includes(q),
  )
})

const activeModelLabel = computed(() => {
  const mId = cliConfig.model?.trim()
  if (!mId) return '默认模型'
  const found = localModels.value.find((m) => m.id === mId)
  return found?.name || mId
})

const activeEffortLabel = computed(() => {
  const val = (cliConfig.reasoningEffort ?? '').trim().toLowerCase()
  return EFFORT_OPTIONS.find((o) => o.value === val)?.label ?? val
})

const cwdShortName = computed(() => {
  const raw = cliConfig.cwd?.trim()
  if (!raw) return ''
  const parts = raw.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || raw
})

const emptyTitle = computed(() => `与本机 ${currentToolMeta.value.shortLabel} 对话`)

const mcpEndpointUrl = computed(() => `${settings.normalizedUrl.replace(/\/+$/, '')}/mcp`)

const mcpOutputValue = computed(() => String(props.data.widgets.mcpOutput ?? '').trim())

const mcpOutputMeta = computed<{ outputType?: string; summary?: string; at?: number }>(() => {
  const raw = String(props.data.widgets.mcpOutputMeta ?? '').trim()
  if (!raw) return {}
  try {
    return JSON.parse(raw) as { outputType?: string; summary?: string; at?: number }
  } catch {
    return {}
  }
})

/** 读取所有连入本节点「多媒体输入」口的上游节点数据 */
const upstreamMediaItems = computed<Array<{ id: string; label: string; value: string }>>(() => {
  const incomingEdges = graph.edges.filter(
    (e) => e.target === props.id && (!e.targetHandle || e.targetHandle === 'message'),
  )
  const items: Array<{ id: string; label: string; value: string }> = []
  for (const edge of incomingEdges) {
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    if (src.data.kind === 'prompt-template') {
      const rendered = renderPromptTemplateLive(src, graph.nodes, graph.edges)
      if (rendered) {
        items.push({
          id: `${edge.id}`,
          label: src.data.title || src.data.kind,
          value: rendered,
        })
      }
      continue
    }
    const outMap = collectCachedOutputs(src)
    const handleKey = edge.sourceHandle?.trim() || ''
    const val = String(
      (handleKey && outMap[handleKey]) ||
        outMap.OUT ||
        outMap.IMAGE ||
        outMap.VIDEO ||
        outMap.AUDIO ||
        outMap.TEXT ||
        outMap.JSON ||
        src.data.widgets?.file ||
        src.data.widgets?.text ||
        src.data.widgets?.template ||
        src.data.previewText ||
        '',
    ).trim()
    if (!val) continue
    items.push({
      id: `${edge.id}`,
      label: src.data.title || src.data.kind,
      value: val,
    })
  }
  return items
})

const lastSentUpstreamSig = ref('')
const currentUpstreamSig = computed(() =>
  upstreamMediaItems.value.length > 0
    ? JSON.stringify(upstreamMediaItems.value.map((i) => i.value))
    : '',
)
const pendingUpstreamMedia = computed(() =>
  currentUpstreamSig.value && currentUpstreamSig.value !== lastSentUpstreamSig.value
    ? upstreamMediaItems.value.map((i) => i.value)
    : [],
)

function consumePendingUpstream(): string[] {
  const list = pendingUpstreamMedia.value
  if (list.length > 0) {
    lastSentUpstreamSig.value = currentUpstreamSig.value
  }
  return list
}

const canSubmit = computed(
  () =>
    Boolean(messageInput.value.trim()) ||
    draftAttachments.value.length > 0 ||
    pendingUpstreamMedia.value.length > 0,
)

/** 通过顶部「父节点」口连入的父智能体名称列表 */
const parentAgentNames = computed<string[]>(() => {
  const names: string[] = []
  const seen = new Set<string>()
  for (const e of graph.edges) {
    if (
      e.source === props.id &&
      (e.sourceHandle === 'AGENT_TOOL' || e.sourceHandle === 'CLI_TOOL' || e.targetHandle === 'tools')
    ) {
      const dst = graph.nodes.find((n) => n.id === e.target)
      if (!dst || !NODE_DEFS[dst.data.kind]?.isAgentBased || seen.has(dst.id)) continue
      seen.add(dst.id)
      names.push(dst.data.title.trim() || dst.id)
    }
  }
  return names
})

/** 通过顶部「工具」口互联的平级智能体名称列表 */
const peerAgentNames = computed<string[]>(() => {
  const names: string[] = []
  const seen = new Set<string>()
  for (const e of graph.edges) {
    if (e.target === props.id && (e.targetHandle === 'tools' || e.targetHandle === 'tool')) {
      const src = graph.nodes.find((n) => n.id === e.source)
      if (!src || !NODE_DEFS[src.data.kind]?.isAgentBased || seen.has(src.id)) continue
      seen.add(src.id)
      names.push(src.data.title.trim() || src.id)
    }
  }
  return names
})

/** 连入顶部「工具」口的 Canvas编辑台 节点列表 */
const connectedCanvasEditorNodes = computed(() => {
  const list: Array<{ nodeId: string; title: string; timelineJson: string }> = []
  const seen = new Set<string>()
  for (const e of graph.edges) {
    if (e.target !== props.id) continue
    const isToolEdge =
      e.targetHandle === 'tools' ||
      e.targetHandle === 'tool' ||
      e.sourceHandle === 'CANVAS_EDITOR_TOOL'
    if (!isToolEdge) continue
    const src = graph.nodes.find((n) => n.id === e.source)
    if (!src || src.data.kind !== 'canvas-editor' || seen.has(src.id)) continue
    seen.add(src.id)
    list.push({
      nodeId: src.id,
      title: src.data.title?.trim() || 'Canvas编辑台',
      timelineJson: String(src.data.widgets?.timelineJson ?? ''),
    })
  }
  return list
})

async function refreshConnectedCanvasEditors(): Promise<CliCanvasEditorRefPayload[]> {
  const nodes = connectedCanvasEditorNodes.value
  if (nodes.length === 0) {
    connectedCanvasEditors.value = []
    return []
  }
  const results = await Promise.all(
    nodes.map(async (item) => {
      try {
        const res = await syncCanvasEditorFile(settings.normalizedUrl, {
          nodeId: item.nodeId,
          nodeTitle: item.title,
          workflowName: projects.active?.name,
          timelineJson: item.timelineJson,
          forceWrite: false,
        })
        if (res.ok && res.filePath) {
          const appOrigin =
            typeof window !== 'undefined' && /^https?:/i.test(window.location.protocol)
              ? window.location.origin
              : 'http://127.0.0.1:5183'
          const fallbackPreview = `${appOrigin}/?canvasPreview=${encodeURIComponent(item.nodeId)}`
          return {
            nodeId: item.nodeId,
            title: item.title,
            filePath: res.filePath,
            previewUrl: res.previewUrl || fallbackPreview,
          }
        }
      } catch {
        /* ignore */
      }
      return null
    }),
  )
  const valid: CliCanvasEditorRefPayload[] = results.filter((r): r is NonNullable<typeof r> => Boolean(r))
  connectedCanvasEditors.value = valid
  return valid
}

const agentProfilePayload = computed(() => ({
  title: props.data.title?.trim() || 'Cli端',
  agentDescription: String(props.data.widgets?.agentDescription ?? '').trim(),
  builtinMemory: String(props.data.widgets?.builtinMemory ?? '').trim(),
  parentNames: parentAgentNames.value,
  peerNames: peerAgentNames.value,
  canvasEditors: connectedCanvasEditors.value,
}))

function scheduleSyncAgentsMd() {
  if (agentsMdSyncTimer) clearTimeout(agentsMdSyncTimer)
  agentsMdSyncTimer = setTimeout(() => {
    agentsMdSyncTimer = null
    const p = agentProfilePayload.value
    if (
      !p.agentDescription &&
      !p.builtinMemory &&
      p.parentNames.length === 0 &&
      p.peerNames.length === 0 &&
      p.canvasEditors.length === 0
    ) {
      return
    }
    void syncCliAgentsMdFile(settings.normalizedUrl, {
      cwd: cliConfig.cwd,
      nodeId: props.id,
      agentProfile: p,
    }).catch(() => {
      /* ignore background sync errors */
    })
  }, 600)
}

function applySavedProvider(providerId: string) {
  const found = savedCliProviders.value.find((p) => p.id === providerId)
  if (!found?.cli) return
  Object.assign(cliConfig, {
    ...found.cli,
    sessionMode: 'new',
    sessionId: '',
  })
  messages.value = []
  lastSentUpstreamSig.value = ''
  saveMessagesToWidget()
  void refreshLocalSessions()
  void refreshLocalModels()
}

function switchTool(tool: CliToolId) {
  if (sending.value) {
    toast.push('info', '正在等待回复，请先停止或等待完成后再切换')
    return
  }
  const meta = TOOL_OPTIONS.find((t) => t.tool === tool)
  cliConfig.tool = tool
  if (meta && tool !== 'custom') {
    cliConfig.command = meta.command
  }
  cliConfig.model = ''
  cliConfig.sessionMode = 'new'
  cliConfig.sessionId = ''
  messages.value = []
  lastSentUpstreamSig.value = ''
  saveMessagesToWidget()
  void refreshLocalSessions()
  void refreshLocalModels()
}

function startNewConversation() {
  if (sending.value) {
    toast.push('info', '当前正在回复中，请先停止再新建对话')
    return
  }
  cliConfig.sessionMode = 'new'
  cliConfig.sessionId = ''
  messages.value = []
  queuedPrompts.value = []
  lastSentUpstreamSig.value = ''
  saveMessagesToWidget()
  sessionPopoverOpen.value = false
}

async function selectLocalSession(session: CliSessionInfo) {
  if (sending.value) {
    toast.push('info', '正在等待回复，请先停止再切换会话')
    return
  }
  cliConfig.sessionMode = 'specific'
  cliConfig.sessionId = session.id
  sessionPopoverOpen.value = false
  await loadSessionHistory(session.id)
}

async function loadSessionHistory(sessionId: string) {
  if (!sessionId.trim() || cliConfig.tool === 'custom') return
  const reqId = ++historyReqSeq
  loadingHistory.value = true
  try {
    const history = await fetchCliSessionHistory(settings.normalizedUrl, cliConfig.tool, sessionId, 80)
    if (reqId !== historyReqSeq) return
    messages.value = history.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      cliLabel: m.role === 'assistant' ? (cliConfig.command || cliConfig.tool) : undefined,
      ...(m.reasoning ? { reasoning: m.reasoning } : {}),
      ...(m.toolCalls?.length ? { toolCalls: m.toolCalls } : {}),
      ...(m.traceTimeline?.length ? { traceTimeline: m.traceTimeline } : {}),
      at: m.at,
    }))
    saveMessagesToWidget()
    await scrollToBottom(true)
  } catch {
    /* keep existing messages */
  } finally {
    if (reqId === historyReqSeq) {
      loadingHistory.value = false
    }
  }
}

async function refreshLocalSessions() {
  if (cliConfig.tool === 'custom') {
    localSessions.value = []
    return
  }
  const reqId = ++sessionReqSeq
  loadingSessions.value = true
  try {
    const list = await fetchCliSessions(settings.normalizedUrl, cliConfig.tool)
    if (reqId !== sessionReqSeq) return
    localSessions.value = list
  } catch {
    /* ignore */
  } finally {
    if (reqId === sessionReqSeq) {
      loadingSessions.value = false
    }
  }
}

async function refreshLocalModels() {
  if (cliConfig.tool === 'custom') {
    localModels.value = []
    return
  }
  const reqId = ++modelReqSeq
  loadingModels.value = true
  try {
    const list = await fetchCliModels(settings.normalizedUrl, cliConfig.tool, cliConfig.command)
    if (reqId !== modelReqSeq) return
    localModels.value = list
  } catch {
    /* ignore */
  } finally {
    if (reqId === modelReqSeq) {
      loadingModels.value = false
    }
  }
}

function formatShortTime(ts: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

const messageInput = computed({
  get: () => String(props.data.widgets.message ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'message', v),
})

const messages = ref<CliChatItem[]>([])

function loadMessagesFromWidget() {
  const raw = String(props.data.widgets.messagesJson ?? '[]').trim()
  if (!raw) {
    messages.value = []
    syncChatHistoryOutputToNode()
    return
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) {
      messages.value = parsed.filter(
        (m): m is CliChatItem =>
          Boolean(m) &&
          typeof m === 'object' &&
          typeof (m as CliChatItem).text === 'string' &&
          typeof (m as CliChatItem).role === 'string',
      )
    }
  } catch {
    messages.value = []
  }
  syncChatHistoryOutputToNode()
}

function syncChatHistoryOutputToNode() {
  const historyText = formatCliChatHistory(messages.value)
  if (String(props.data.widgets.lastResponse ?? '') !== historyText) {
    graph.updateWidget(props.id, 'lastResponse', historyText)
  }
  const node = graph.nodes.find((n) => n.id === props.id)
  if (!node) return
  const nextOutputs: Record<string, string> = { ...(node.data.outputs ?? {}) }
  if (historyText) {
    nextOutputs.OUT = historyText
    nextOutputs.TEXT = historyText
    node.data.outputs = nextOutputs
    node.data.previewText = historyText.slice(0, 300)
  } else {
    delete nextOutputs.OUT
    delete nextOutputs.TEXT
    node.data.outputs = Object.keys(nextOutputs).length > 0 ? nextOutputs : undefined
    node.data.previewText = ''
  }
  graph.propagateStaticFrom([props.id])
}

function saveMessagesToWidget() {
  graph.updateWidget(props.id, 'messagesJson', JSON.stringify(messages.value.slice(-60)))
  syncChatHistoryOutputToNode()
}

function syncMcpOutputToNode(output: string, meta?: { outputType?: string; summary?: string }) {
  const clean = output.trim()
  graph.updateWidget(props.id, 'mcpOutput', clean)
  if (meta) {
    graph.updateWidget(
      props.id,
      'mcpOutputMeta',
      JSON.stringify({
        outputType: meta.outputType || 'MEDIA',
        summary: meta.summary || '',
        at: Date.now(),
      }),
    )
  }
  const node = graph.nodes.find((n) => n.id === props.id)
  if (node && meta?.outputType && meta.outputType !== 'MEDIA' && meta.outputType !== 'TEXT' && clean) {
    node.data.outputs = {
      ...(node.data.outputs ?? {}),
      [meta.outputType]: clean,
    }
    graph.propagateStaticFrom([props.id])
  }
}

function clearMcpOutput() {
  graph.updateWidget(props.id, 'mcpOutput', '')
  graph.updateWidget(props.id, 'mcpOutputMeta', '')
  syncChatHistoryOutputToNode()
  toast.push('info', '已清空 MCP 输出')
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.push('success', `已复制${label}`)
  } catch {
    toast.push('error', '复制失败')
  }
}

const copiedMsgId = ref<string | null>(null)
let copiedMsgTimer: ReturnType<typeof setTimeout> | null = null
const editingMsgId = ref<string | null>(null)
const editingMsgText = ref('')

async function copyChatMessage(item: SharedChatRecord) {
  const text = item.content ?? ''
  if (!text.trim()) return
  try {
    await navigator.clipboard.writeText(text)
    copiedMsgId.value = item.id
    if (copiedMsgTimer) clearTimeout(copiedMsgTimer)
    copiedMsgTimer = setTimeout(() => {
      if (copiedMsgId.value === item.id) copiedMsgId.value = null
    }, 1500)
  } catch {
    toast.push('error', '复制失败')
  }
}

function startEditMessage(item: SharedChatRecord) {
  if (isRunning.value || item.role !== 'user') return
  editingMsgId.value = item.id
  editingMsgText.value = item.content
}

function cancelEditMessage() {
  editingMsgId.value = null
  editingMsgText.value = ''
}

function submitEditMessage(index: number) {
  const nextText = editingMsgText.value.trim()
  if (!nextText || isRunning.value) return
  const target = messages.value[index]
  if (!target || target.role !== 'user') return
  cancelEditMessage()
  messages.value = messages.value.slice(0, index)
  saveMessagesToWidget()
  void sendPrompt(nextText)
}

async function uploadMediaFiles(files: FileList | File[]) {
  const list = Array.from(files)
  if (list.length === 0) return
  uploadingMedia.value = true
  try {
    for (const file of list) {
      const res = await uploadMediaCacheFile(settings.normalizedUrl, file)
      if (res.ok && res.url) {
        draftAttachments.value.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: res.filename || file.name,
          url: res.url,
          kind: res.kind || 'file',
        })
      } else {
        toast.push('error', '上传失败', res.error || file.name)
      }
    }
  } finally {
    uploadingMedia.value = false
  }
}

function onFileInputChange(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files && input.files.length > 0) {
    void uploadMediaFiles(input.files)
  }
  input.value = ''
}

function onComposerPaste(e: ClipboardEvent) {
  const files = e.clipboardData?.files
  if (files && files.length > 0) {
    e.preventDefault()
    void uploadMediaFiles(files)
  }
}

function removeDraftAttachment(id: string) {
  draftAttachments.value = draftAttachments.value.filter((a) => a.id !== id)
}

async function scrollToBottom(force = false) {
  await historyListRef.value?.scrollToBottom(force)
  if (expandModalOpen.value) {
    await modalHistoryListRef.value?.scrollToBottom(force)
  }
}

function adjustComposerHeight(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 120)}px`
}

function removeQueuedPrompt(id: string) {
  queuedPrompts.value = queuedPrompts.value.filter((q) => q.id !== id)
}

function handleSubmit() {
  const prompt = messageInput.value.trim()
  const upstream = consumePendingUpstream()
  const attached = [...upstream, ...draftAttachments.value.map((a) => a.url)]
  if (!prompt && attached.length === 0) {
    toast.push('info', '请输入消息或添加多媒体附件')
    return
  }
  if (sending.value) {
    queuedPrompts.value.push({
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text: prompt,
      ...(attached.length > 0 ? { mediaInputs: attached } : {}),
    })
    messageInput.value = ''
    draftAttachments.value = []
    void nextTick(() => {
      adjustComposerHeight(composerRef.value)
      adjustComposerHeight(modalComposerRef.value)
    })
    return
  }
  draftAttachments.value = []
  void sendPrompt(prompt, attached)
}

async function sendPrompt(prompt: string, mediaInputs: string[] = []) {
  if (sending.value) return
  if (!cliConfig.command.trim() && cliConfig.tool === 'custom') {
    toast.push('info', '请先配置 CLI 命令')
    configOpen.value = true
    return
  }
  if (cliConfig.sessionMode === 'specific' && !cliConfig.sessionId.trim()) {
    cliConfig.sessionMode = 'new'
  }

  const displayText = [
    ...mediaInputs.map((m) => (m.length > 140 ? `${m.slice(0, 140)}…` : `[媒体] ${m}`)),
    prompt,
  ]
    .filter(Boolean)
    .join('\n')

  messages.value.push({
    id: `u-${Date.now()}`,
    role: 'user',
    text: displayText || '（多媒体输入）',
    at: Date.now(),
  })
  saveMessagesToWidget()
  if (messageInput.value.trim() === prompt) {
    messageInput.value = ''
  }
  void nextTick(() => {
    adjustComposerHeight(composerRef.value)
    adjustComposerHeight(modalComposerRef.value)
  })

  streamingText.value = ''
  streamingReasoning.value = ''
  streamingToolCalls.value = []
  streamingTraceTimeline.value = []
  sending.value = true

  const selfNode = graph.nodes.find((n) => n.id === props.id)
  if (selfNode) {
    selfNode.data.state = 'running'
    selfNode.data.error = undefined
  }
  void scrollToBottom(true)

  const bindSessionId = (sid: string) => {
    const clean = sid.trim()
    if (!clean || cliConfig.tool === 'custom') return
    if (cliConfig.sessionId !== clean || cliConfig.sessionMode !== 'specific') {
      cliConfig.sessionMode = 'specific'
      cliConfig.sessionId = clean
    }
  }

  abortCtrl = new AbortController()
  try {
    if (connectedCanvasEditorNodes.value.length > 0) {
      await refreshConnectedCanvasEditors()
    }
    const res = await sendCliMessageStream(
      settings.normalizedUrl,
      {
        cli: { ...cliConfig },
        prompt,
        ...(mediaInputs.length > 0 ? { mediaInputs } : {}),
        nodeId: props.id,
        agentProfile: agentProfilePayload.value,
      },
      {
        signal: abortCtrl.signal,
        onSessionId: (sid) => {
          bindSessionId(sid)
        },
        onDelta: (fullText) => {
          streamingText.value = fullText
          void scrollToBottom()
        },
        onTrace: (trace) => {
          streamingReasoning.value = trace.reasoning
          streamingToolCalls.value = trace.toolCalls
          streamingTraceTimeline.value = trace.traceTimeline
          void scrollToBottom()
        },
      },
    )

    if (res.sessionId) {
      bindSessionId(res.sessionId)
    }

    const replyText = (res.text || streamingText.value).trim()
    const finalReasoning = (res.reasoning || streamingReasoning.value).trim()
    const finalToolCalls = res.toolCalls?.length ? res.toolCalls : streamingToolCalls.value
    const finalTraceTimeline = res.traceTimeline?.length
      ? res.traceTimeline
      : streamingTraceTimeline.value

    messages.value.push({
      id: `a-${Date.now()}`,
      role: 'assistant',
      text: replyText || '（无文本返回）',
      cliLabel: res.commandLabel || cliConfig.command || cliConfig.tool,
      ...(finalReasoning ? { reasoning: finalReasoning } : {}),
      ...(finalToolCalls.length > 0 ? { toolCalls: [...finalToolCalls] } : {}),
      ...(finalTraceTimeline.length > 0 ? { traceTimeline: [...finalTraceTimeline] } : {}),
      at: Date.now(),
    })
    saveMessagesToWidget()
    if (res.mcpOutput !== undefined) {
      syncMcpOutputToNode(res.mcpOutput, {
        outputType: res.mcpOutputType,
        summary: res.mcpOutputSummary,
      })
    }
    void refreshLocalSessions()
  } catch (err) {
    if (abortCtrl?.signal.aborted) {
      if (streamingText.value.trim()) {
        const partial = streamingText.value.trim()
        messages.value.push({
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: `${partial}\n\n（已停止接收）`,
          cliLabel: cliConfig.command || cliConfig.tool,
          at: Date.now(),
        })
        saveMessagesToWidget()
      }
      if (selfNode) selfNode.data.state = 'idle'
    } else {
      const errMsg = err instanceof Error ? err.message : String(err)
      messages.value.push({
        id: `e-${Date.now()}`,
        role: 'error',
        text: errMsg,
        at: Date.now(),
      })
      saveMessagesToWidget()
      if (selfNode) selfNode.data.state = 'error'
      toast.push('error', '发送失败', errMsg)
    }
  } finally {
    if (selfNode && selfNode.data.state === 'running') {
      selfNode.data.state = 'done'
    }
    sending.value = false
    streamingText.value = ''
    streamingReasoning.value = ''
    streamingToolCalls.value = []
    streamingTraceTimeline.value = []
    const wasAborted = Boolean(abortCtrl?.signal.aborted)
    abortCtrl = null
    void scrollToBottom()

    if (!wasAborted && queuedPrompts.value.length > 0) {
      const nextItem = queuedPrompts.value.shift()
      if (nextItem) {
        void sendPrompt(nextItem.text, nextItem.mediaInputs ?? [])
      }
    }
  }
}

const isRunning = computed(() => sending.value || props.data.state === 'running')

async function stopSending() {
  queuedPrompts.value = []
  abortCtrl?.abort()
  const selfNode = graph.nodes.find((n) => n.id === props.id)
  if (selfNode && selfNode.data.state === 'running') {
    selfNode.data.state = 'idle'
  }
  try {
    await fetch(`${settings.normalizedUrl.replace(/\/+$/, '')}/api/cli/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId: props.id }),
    })
  } catch {
    /* ignore */
  }
  toast.push('info', '已停止回复')
}

function clearHistory() {
  messages.value = []
  lastSentUpstreamSig.value = ''
  saveMessagesToWidget()
}

function onTextareaKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    handleSubmit()
  }
}

watch(
  cliConfig,
  () => {
    const serialized = JSON.stringify({ ...cliConfig })
    if (props.data.widgets.cliConfigJson !== serialized) {
      graph.updateWidget(props.id, 'cliConfigJson', serialized)
    }
    const eff = cliConfig.reasoningEffort ?? ''
    if (String(props.data.widgets.reasoningEffort ?? '') !== eff) {
      graph.updateWidget(props.id, 'reasoningEffort', eff)
    }
  },
  { deep: true, immediate: true },
)

watch(
  () => props.data.widgets.messagesJson,
  (raw) => {
    if (sending.value) return
    const currentSerialized = JSON.stringify(messages.value.slice(-60))
    if (typeof raw === 'string' && raw !== currentSerialized) {
      loadMessagesFromWidget()
      void scrollToBottom()
    }
  },
)

watch(sessionPopoverOpen, (open) => {
  if (open) {
    sessionSearch.value = ''
    void refreshLocalSessions()
  }
})

watch(expandModalOpen, (open) => {
  if (open) {
    void nextTick(() => {
      void scrollToBottom(true)
      modalComposerRef.value?.focus()
    })
  }
})

watch(
  () => connectedCanvasEditorNodes.value.map((n) => `${n.nodeId}:${n.title}`).join('|'),
  () => {
    void refreshConnectedCanvasEditors().then(() => {
      scheduleSyncAgentsMd()
    })
  },
  { immediate: true },
)

watch(
  () => [
    props.data.title,
    props.data.widgets?.agentDescription,
    props.data.widgets?.builtinMemory,
    cliConfig.cwd,
    parentAgentNames.value.join('|'),
    peerAgentNames.value.join('|'),
    connectedCanvasEditors.value.map((c) => `${c.nodeId}:${c.filePath}`).join('|'),
  ],
  () => {
    scheduleSyncAgentsMd()
  },
)

onMounted(async () => {
  loadMessagesFromWidget()
  unregisterAgentMsgHandler = registerFrontendAgentMessageHandler(props.id, (content) => {
    const clean = content.trim()
    if (!clean) return
    const upstream = consumePendingUpstream()
    if (sending.value) {
      queuedPrompts.value.push({
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: clean,
        ...(upstream.length > 0 ? { mediaInputs: upstream } : {}),
      })
    } else {
      void sendPrompt(clean, upstream)
    }
  })
  detectedClis.value = await detectLocalClis(settings.normalizedUrl).catch(() => [])
  void refreshLocalSessions()
  void refreshLocalModels()
  if (cliConfig.sessionMode === 'specific' && cliConfig.sessionId.trim() && messages.value.length === 0) {
    void loadSessionHistory(cliConfig.sessionId)
  } else {
    void scrollToBottom(true)
  }
})

onBeforeUnmount(() => {
  if (agentsMdSyncTimer) {
    clearTimeout(agentsMdSyncTimer)
    agentsMdSyncTimer = null
  }
  unregisterAgentMsgHandler?.()
  unregisterAgentMsgHandler = null
  abortCtrl?.abort()
  abortCtrl = null
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部右上角：与智能体一致的工具配置浮窗 -->
    <template #header-actions>
      <ReactToolList
        :tools="connectedTools"
        :tool-badge-class="toolBadgeClass"
        :get-tool-note="getToolNote"
        :set-tool-note="setToolNote"
        :is-tool-read-only="isToolReadOnly"
        :set-tool-read-only="setToolReadOnly"
        :can-create-task="canCreateTask"
        :set-can-create-task="setCanCreateTask"
        :get-task-exclude-input-fields="getTaskExcludeInputFields"
        :set-task-exclude-input-fields="setTaskExcludeInputFields"
        :can-manage-json="canManageJson"
        :set-can-manage-json="setCanManageJson"
        :can-edit-dag="canEditDag"
        :set-can-edit-dag="setCanEditDag"
      />
    </template>

    <template #widgets>
      <div class="nodrag nopan mt-1.5 flex min-h-0 flex-1 flex-col gap-1.5" @mousedown.stop>
        <!-- 顶部：本机 CLI 工具快切 + 会话切换 + 操作按钮 -->
        <div class="flex items-center gap-1">
          <!-- CLI 工具下拉切换 -->
          <a-dropdown
            :trigger="['click']"
            :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
          >
            <button
              type="button"
              class="flex h-6 shrink-0 items-center gap-1 rounded-lg bg-[var(--overlay-faint)] px-2 text-[11px] font-medium text-ui-100 transition hover:bg-[var(--overlay-hover)]"
              :title="currentToolMeta.label"
            >
              <span class="flex items-center justify-center text-emerald-400">
                <Terminal :size="11.5" />
              </span>
              <span>{{ currentToolMeta.shortLabel }}</span>
              <span
                v-if="currentToolAvailable === true"
                class="size-1.5 rounded-full bg-emerald-400"
              />
              <span class="flex items-center justify-center text-ui-400">
                <ChevronDown :size="10.5" />
              </span>
            </button>
            <template #overlay>
              <a-menu @click="({ key }: { key: string }) => switchTool(key as CliToolId)">
                <a-menu-item v-for="item in TOOL_OPTIONS" :key="item.tool">
                  <div class="flex items-center justify-between gap-3 text-[11.5px]">
                    <span>{{ item.label }}</span>
                    <span
                      v-if="isToolAvailable(item.tool) === true"
                      class="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] text-emerald-400"
                    >
                      已安装
                    </span>
                    <span
                      v-else-if="isToolAvailable(item.tool) === false"
                      class="rounded bg-ui-800 px-1.5 py-0.5 text-[9.5px] text-ui-500"
                    >
                      未安装
                    </span>
                  </div>
                </a-menu-item>
              </a-menu>
            </template>
          </a-dropdown>

          <!-- 本机会话切换弹窗 -->
          <a-popover
            v-model:open="sessionPopoverOpen"
            trigger="click"
            placement="bottomLeft"
            :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
          >
            <template #content>
              <div class="nodrag nopan w-[290px] space-y-2" @mousedown.stop @wheel.stop>
                <div class="flex items-center gap-1.5">
                  <a-input
                    v-model:value="sessionSearch"
                    size="small"
                    placeholder="搜索本机会话…"
                    allow-clear
                    class="flex-1"
                  />
                  <a-tooltip title="刷新会话">
                    <a-button
                      size="small"
                      type="text"
                      class="flex h-6 w-6 items-center justify-center p-0"
                      :loading="loadingSessions"
                      @click="refreshLocalSessions"
                    >
                      <template #icon>
                        <span class="flex items-center justify-center">
                          <RefreshCw :size="12" />
                        </span>
                      </template>
                    </a-button>
                  </a-tooltip>
                  <a-tooltip title="新建对话">
                    <a-button
                      size="small"
                      type="primary"
                      class="flex h-6 w-6 items-center justify-center p-0"
                      @click="startNewConversation"
                    >
                      <template #icon>
                        <span class="flex items-center justify-center">
                          <Plus :size="12" />
                        </span>
                      </template>
                    </a-button>
                  </a-tooltip>
                </div>

                <a-spin :spinning="loadingSessions" size="small">
                  <div class="max-h-[260px] space-y-1 overflow-y-auto pr-0.5">
                    <button
                      type="button"
                      class="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] transition"
                      :class="
                        cliConfig.sessionMode === 'new'
                          ? 'bg-accent/15 text-accent-hi'
                          : 'text-ui-200 hover:bg-[var(--overlay-hover)]'
                      "
                      @click="startNewConversation"
                    >
                      <span class="flex shrink-0 items-center justify-center">
                        <Plus :size="11.5" />
                      </span>
                      <span class="truncate font-medium">新建对话</span>
                    </button>

                    <div
                      v-if="filteredSessions.length === 0 && !loadingSessions"
                      class="py-4 text-center text-[11px] text-ui-500"
                    >
                      暂无本机历史会话
                    </div>

                    <button
                      v-for="s in filteredSessions"
                      :key="s.id"
                      type="button"
                      class="flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transition"
                      :class="
                        cliConfig.sessionMode === 'specific' && cliConfig.sessionId === s.id
                          ? 'bg-accent/15 text-accent-hi'
                          : 'text-ui-200 hover:bg-[var(--overlay-hover)]'
                      "
                      @click="selectLocalSession(s)"
                    >
                      <div class="truncate text-[11px] leading-snug">{{ s.title }}</div>
                      <div class="flex items-center justify-between text-[9.5px] text-ui-500">
                        <span class="font-mono">{{ s.id.slice(0, 8) }}</span>
                        <span>{{ formatShortTime(s.updatedAt) }}</span>
                      </div>
                    </button>
                  </div>
                </a-spin>
              </div>
            </template>

            <button
              type="button"
              class="flex h-6 min-w-0 flex-1 items-center gap-1 rounded-lg bg-[var(--overlay-faint)] px-2 text-left text-[11px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
              :title="activeSessionLabel"
            >
              <span class="flex shrink-0 items-center justify-center text-ui-400">
                <History :size="11" />
              </span>
              <span class="min-w-0 flex-1 truncate">{{ activeSessionLabel }}</span>
            </button>
          </a-popover>

          <!-- 新建对话 -->
          <a-tooltip title="新建对话">
            <a-button
              size="small"
              type="text"
              class="flex h-6 w-6 shrink-0 items-center justify-center p-0 text-ui-400 hover:text-ui-100"
              :disabled="sending"
              @click="startNewConversation"
            >
              <template #icon>
                <span class="flex items-center justify-center">
                  <Plus :size="12.5" />
                </span>
              </template>
            </a-button>
          </a-tooltip>

          <!-- 展开大窗聊天 -->
          <a-tooltip title="大窗对话">
            <a-button
              size="small"
              type="text"
              class="flex h-6 w-6 shrink-0 items-center justify-center p-0 text-ui-400 hover:text-ui-100"
              @click="expandModalOpen = true"
            >
              <template #icon>
                <span class="flex items-center justify-center">
                  <Maximize2 :size="11.5" />
                </span>
              </template>
            </a-button>
          </a-tooltip>

          <!-- 更多 CLI 配置 -->
          <a-popover
            v-model:open="configOpen"
            trigger="click"
            placement="bottomRight"
            :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
          >
            <template #content>
              <div class="nodrag nopan w-[340px] space-y-2.5" @mousedown.stop @wheel.stop>
                <div v-if="savedCliProviders.length > 0" class="flex items-center gap-1.5">
                  <span class="shrink-0 text-[10px] text-ui-400">载入预设</span>
                  <a-select
                    size="small"
                    class="min-w-0 flex-1"
                    placeholder="从模型设置导入…"
                    :value="undefined"
                    :options="savedCliProviders.map((p) => ({ value: p.id, label: p.name }))"
                    :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
                    @select="(val: string) => applySavedProvider(val)"
                  />
                </div>
                <CliConfigFields
                  :cli="cliConfig"
                  :show-name="false"
                  :show-hint="false"
                  :show-session="false"
                />
                <div v-if="messages.length > 0" class="flex justify-end pt-1">
                  <a-button size="small" danger type="text" :disabled="sending" @click="clearHistory">
                    <template #icon>
                      <span class="inline-flex items-center justify-center">
                        <Trash2 :size="11.5" />
                      </span>
                    </template>
                    清空界面记录
                  </a-button>
                </div>
              </div>
            </template>

            <a-tooltip title="CLI 设置">
              <a-button
                size="small"
                type="text"
                class="flex h-6 w-6 shrink-0 items-center justify-center p-0 text-ui-400 hover:text-ui-100"
              >
                <template #icon>
                  <span class="flex items-center justify-center">
                    <Settings2 :size="12" />
                  </span>
                </template>
              </a-button>
            </a-tooltip>
          </a-popover>
        </div>

        <!-- 中部：统一复用 AgentChatHistoryList（思维链 + 工具调用 + Markdown 实时流） -->
        <div
          class="relative min-h-0 flex-1"
          :class="data.height ? 'min-h-[150px]' : 'h-[240px]'"
        >
          <div
            v-if="loadingHistory"
            class="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-ui-950/75"
          >
            <a-spin size="small" tip="加载会话记录…" />
          </div>
          <AgentChatHistoryList
            ref="historyListRef"
            :messages="sharedChatRecords"
            :running="isRunning || externalLiveStream.running"
            :live-text="effectiveStreamingText"
            :live-reasoning="effectiveStreamingReasoning"
            :live-tool-calls="effectiveStreamingToolCalls"
            :live-trace-timeline="effectiveStreamingTraceTimeline"
            :editing-id="editingMsgId"
            :empty-title="emptyTitle"
            running-label="思考与执行中…"
          >
            <!-- 用户消息内联重编辑态 -->
            <template #message-editor="{ index }">
              <div class="w-[92%] space-y-1.5 rounded-xl bg-ui-900 p-2" @mousedown.stop @wheel.stop>
                <textarea
                  v-model="editingMsgText"
                  rows="2"
                  class="field h-auto w-full resize-none px-2 py-1 text-[10.5px] leading-relaxed"
                  @keydown.enter.ctrl.prevent="submitEditMessage(index)"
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
                    @click.stop="submitEditMessage(index)"
                  >
                    保存并重发
                  </button>
                </div>
              </div>
            </template>

            <!-- 气泡下方操作栏：与智能体一致（复制 + 用户重编辑） -->
            <template #message-after="{ item }">
              <div
                v-if="editingMsgId !== item.id"
                class="flex items-center gap-1 px-0.5 pt-0.5 text-[9px] text-ui-500 opacity-0 transition group-hover/msg:opacity-100"
              >
                <span v-if="item.badge" class="mr-0.5">{{ item.badge }}</span>
                <button
                  v-if="item.content.trim()"
                  type="button"
                  class="flex size-4 items-center justify-center rounded hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="复制消息"
                  @click.stop="copyChatMessage(item)"
                >
                  <Check v-if="copiedMsgId === item.id" :size="9" class="text-emerald-400" />
                  <Copy v-else :size="9" />
                </button>
                <button
                  v-if="item.role === 'user'"
                  type="button"
                  class="flex size-4 items-center justify-center rounded hover:bg-[var(--overlay-hover)] hover:text-accent-hi disabled:opacity-35"
                  title="编辑并重新发送"
                  :disabled="isRunning"
                  @click.stop="startEditMessage(item)"
                >
                  <Pencil :size="9" />
                </button>
              </div>
            </template>
          </AgentChatHistoryList>
        </div>

        <!-- 上游多媒体输入提示条 -->
        <div
          v-if="upstreamMediaItems.length > 0"
          class="flex items-center gap-1.5 rounded-lg bg-sky-500/10 px-2 py-1 text-[10.5px] text-sky-200"
        >
          <span class="min-w-0 flex-1 truncate" :title="upstreamMediaItems.map((i) => i.label).join('、')">
            上游输入：{{ upstreamMediaItems.map((i) => i.label).join('、') }}
          </span>
          <span
            class="shrink-0 rounded px-1 py-[1px] text-[9.5px]"
            :class="
              pendingUpstreamMedia.length > 0
                ? 'bg-amber-500/20 text-amber-200'
                : 'bg-emerald-500/20 text-emerald-300'
            "
          >
            {{ pendingUpstreamMedia.length > 0 ? '下次发送带入' : '已带入' }}
          </span>
        </div>

        <!-- 排队发送队列 -->
        <div v-if="queuedPrompts.length > 0" class="flex flex-col gap-1">
          <div
            v-for="q in queuedPrompts"
            :key="q.id"
            class="flex items-center gap-1.5 rounded-lg bg-accent/10 px-2 py-1 text-[10.5px] text-ui-200"
          >
            <span class="shrink-0 rounded bg-accent/20 px-1 text-[9px] text-accent-hi">排队</span>
            <span class="min-w-0 flex-1 truncate">
              {{ q.text || `[${q.mediaInputs?.length ?? 0} 项多媒体]` }}
            </span>
            <button
              type="button"
              class="flex size-4 shrink-0 items-center justify-center rounded text-ui-400 hover:text-danger"
              @click="removeQueuedPrompt(q.id)"
            >
              <X :size="10" />
            </button>
          </div>
        </div>

        <!-- 待发送多媒体附件胶囊 -->
        <div v-if="draftAttachments.length > 0" class="flex flex-wrap gap-1">
          <span
            v-for="att in draftAttachments"
            :key="att.id"
            class="inline-flex max-w-[160px] items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-200"
          >
            <span class="truncate">{{ att.name }}</span>
            <button
              type="button"
              class="flex size-3.5 shrink-0 items-center justify-center rounded text-ui-400 hover:text-danger"
              @click="removeDraftAttachment(att.id)"
            >
              <X :size="9.5" />
            </button>
          </span>
        </div>

        <input
          ref="fileInputRef"
          type="file"
          multiple
          class="hidden"
          accept="image/*,video/*,audio/*,.pdf,.txt,.md,.json,.csv"
          @change="onFileInputChange"
        />

        <!-- 底部：类 Codex / 反重力胶囊输入区（含附件、模型快切、MCP 输出状态） -->
        <div
          class="nodrag nopan flex shrink-0 flex-col gap-1 rounded-[16px] bg-ui-900/95 px-2.5 py-1.5 transition focus-within:ring-1 focus-within:ring-accent/45"
          @mousedown.stop
        >
          <textarea
            ref="composerRef"
            v-model="messageInput"
            rows="1"
            class="min-h-[24px] max-h-[110px] w-full resize-none border-0 bg-transparent px-0.5 py-0.5 text-[11.5px] leading-[1.5] text-ui-100 placeholder:text-ui-500 focus:outline-none"
            :placeholder="isRunning ? '继续输入可排队发送…' : `给 ${currentToolMeta.shortLabel} 发消息，Enter 发送…`"
            @input="adjustComposerHeight(composerRef)"
            @keydown="onTextareaKeydown"
            @paste="onComposerPaste"
            @wheel.stop
          />

          <div class="flex items-center justify-between gap-1.5">
            <!-- 左侧：多媒体附件 + 模型快切 + 工作目录 + MCP 输出状态 -->
            <div class="flex min-w-0 items-center gap-1">
              <a-tooltip title="添加图片/视频/音频">
                <a-button
                  size="small"
                  type="text"
                  class="flex h-5 w-5 shrink-0 items-center justify-center p-0 text-ui-400 hover:text-ui-100"
                  :loading="uploadingMedia"
                  @click="fileInputRef?.click()"
                >
                  <template #icon>
                    <span class="flex items-center justify-center">
                      <Paperclip :size="11" />
                    </span>
                  </template>
                </a-button>
              </a-tooltip>

              <a-dropdown
                v-if="cliConfig.tool !== 'custom'"
                :trigger="['click']"
                :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
              >
                <button
                  type="button"
                  class="flex h-5 max-w-[120px] items-center gap-1 rounded-md bg-[var(--overlay-faint)] px-1.5 text-[10px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  :title="activeModelLabel"
                >
                  <span class="flex shrink-0 items-center justify-center text-accent-hi">
                    <Sparkles :size="10" />
                  </span>
                  <span class="truncate">{{ loadingModels ? '加载模型…' : activeModelLabel }}</span>
                </button>
                <template #overlay>
                  <a-menu
                    class="max-h-[260px] overflow-y-auto"
                    @click="({ key }: { key: string }) => { cliConfig.model = key === '__default__' ? '' : key }"
                  >
                    <a-menu-item key="__default__">默认模型</a-menu-item>
                    <a-menu-item v-for="m in localModels" :key="m.id">
                      {{ m.name }}
                    </a-menu-item>
                  </a-menu>
                </template>
              </a-dropdown>

              <!-- 思考强度快切 -->
              <a-dropdown
                :trigger="['click']"
                :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
              >
                <button
                  type="button"
                  class="flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-[10px] transition"
                  :class="
                    cliConfig.reasoningEffort
                      ? 'bg-accent/15 text-accent-hi hover:bg-accent/25'
                      : 'bg-[var(--overlay-faint)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                  "
                  :title="`思考强度：${activeEffortLabel}`"
                >
                  <span class="flex shrink-0 items-center justify-center">
                    <Brain :size="10" />
                  </span>
                  <span>{{ activeEffortLabel }}</span>
                </button>
                <template #overlay>
                  <a-menu
                    @click="({ key }: { key: string }) => { cliConfig.reasoningEffort = key === '__default__' ? '' : key }"
                  >
                    <a-menu-item v-for="opt in EFFORT_OPTIONS" :key="opt.value || '__default__'">
                      <div class="flex items-center justify-between gap-3 text-[11px]">
                        <span>{{ opt.label }}</span>
                        <span
                          v-if="(cliConfig.reasoningEffort ?? '') === opt.value"
                          class="text-[10px] text-accent-hi"
                        >
                          ✓
                        </span>
                      </div>
                    </a-menu-item>
                  </a-menu>
                </template>
              </a-dropdown>

              <!-- 工作目录快捷指定弹窗 -->
              <a-popover
                v-model:open="cwdPopoverOpen"
                trigger="click"
                placement="topLeft"
                :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
              >
                <template #content>
                  <div class="nodrag nopan w-[300px] space-y-2" @mousedown.stop @wheel.stop>
                    <div class="flex items-center justify-between">
                      <span class="text-[11px] font-medium text-ui-100">工作目录</span>
                      <a-button
                        v-if="cliConfig.cwd?.trim()"
                        size="small"
                        type="text"
                        class="h-5 px-1 text-[10px] text-ui-400 hover:text-danger"
                        @click="cliConfig.cwd = ''"
                      >
                        重置默认
                      </a-button>
                    </div>
                    <DirectoryInput
                      :model-value="cliConfig.cwd ?? ''"
                      placeholder="留空则使用默认素材目录"
                      dialog-title="选择 CLI 工作目录"
                      input-class="text-[11px]"
                      @update:model-value="(val: string) => { cliConfig.cwd = val }"
                    />
                  </div>
                </template>

                <button
                  type="button"
                  class="flex h-5 max-w-[100px] items-center gap-1 rounded-md px-1.5 text-[10px] transition"
                  :class="
                    cwdShortName
                      ? 'bg-[var(--overlay-faint)] text-ui-200 hover:bg-[var(--overlay-hover)]'
                      : 'bg-[var(--overlay-faint)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                  "
                  :title="cliConfig.cwd?.trim() || '指定工作目录'"
                >
                  <span class="flex shrink-0 items-center justify-center">
                    <FolderOpen :size="10" />
                  </span>
                  <span class="truncate">{{ cwdShortName || '工作目录' }}</span>
                </button>
              </a-popover>

              <!-- MCP 输出状态查看与配置弹窗 -->
              <a-popover
                v-model:open="mcpPopoverOpen"
                trigger="click"
                placement="topLeft"
                :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
              >
                <template #content>
                  <div class="nodrag nopan w-[300px] space-y-2" @mousedown.stop @wheel.stop>
                    <div class="flex items-center justify-between">
                      <span class="text-[11px] font-medium text-ui-100">MCP 输出通道</span>
                      <span
                        class="rounded px-1.5 py-0.5 text-[9.5px]"
                        :class="
                          mcpOutputValue
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-ui-800 text-ui-400'
                        "
                      >
                        {{ mcpOutputValue ? `已回传 · ${mcpOutputMeta.outputType || 'MEDIA'}` : '等待 CLI 回传' }}
                      </span>
                    </div>

                    <div class="space-y-1 rounded-lg bg-ui-950/80 p-2 text-[10px]">
                      <div class="flex items-center justify-between gap-2 text-ui-400">
                        <span class="truncate font-mono">节点 ID: {{ id }}</span>
                        <button
                          type="button"
                          class="flex shrink-0 items-center gap-0.5 text-accent-hi hover:underline"
                          @click="copyText(id, '节点 ID')"
                        >
                          <Copy :size="10" />
                          <span>复制</span>
                        </button>
                      </div>
                      <div class="flex items-center justify-between gap-2 text-ui-400">
                        <span class="truncate font-mono">{{ mcpEndpointUrl }}</span>
                        <button
                          type="button"
                          class="flex shrink-0 items-center gap-0.5 text-accent-hi hover:underline"
                          @click="copyText(mcpEndpointUrl, 'MCP 地址')"
                        >
                          <Copy :size="10" />
                          <span>复制</span>
                        </button>
                      </div>
                    </div>

                    <div
                      v-if="mcpOutputValue"
                      class="max-h-[160px] overflow-y-auto whitespace-pre-wrap break-all rounded-lg bg-ui-950/90 p-2 font-mono text-[10.5px] text-ui-200"
                    >
                      {{ mcpOutputValue }}
                    </div>

                    <div v-if="mcpOutputValue" class="flex items-center justify-end gap-1.5">
                      <a-button size="small" type="text" @click="copyText(mcpOutputValue, 'MCP 输出')">
                        复制输出
                      </a-button>
                      <a-button size="small" danger type="text" @click="clearMcpOutput">
                        清空输出
                      </a-button>
                    </div>
                  </div>
                </template>

                <button
                  type="button"
                  class="flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-[10px] transition"
                  :class="
                    mcpOutputValue
                      ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                      : 'bg-[var(--overlay-faint)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                  "
                  title="查看 MCP 回传输出"
                >
                  <span class="flex shrink-0 items-center justify-center">
                    <Plug :size="10" />
                  </span>
                  <span>{{ mcpOutputValue ? 'MCP已输出' : 'MCP' }}</span>
                </button>
              </a-popover>
            </div>

            <!-- 右侧：发送 / 停止按钮 -->
            <div class="flex shrink-0 items-center gap-1">
              <button
                v-if="isRunning"
                type="button"
                class="flex size-[24px] items-center justify-center rounded-full bg-danger/90 text-white transition hover:bg-danger"
                title="停止回复"
                @click="stopSending"
              >
                <Square :size="9.5" />
              </button>
              <button
                type="button"
                class="flex size-[24px] items-center justify-center rounded-full bg-accent text-white transition hover:bg-accent-hi disabled:opacity-40"
                :disabled="!canSubmit"
                :title="isRunning ? '加入发送队列' : '发送'"
                @click="handleSubmit"
              >
                <Send :size="11.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 大窗沉浸式对话弹窗（与画布节点共享实时状态） -->
      <a-modal
        v-model:open="expandModalOpen"
        :footer="null"
        :width="920"
        centered
        :destroy-on-close="false"
        :body-style="{ padding: '12px 16px 16px' }"
      >
        <template #title>
          <div class="flex items-center gap-2 pr-6">
            <span class="flex items-center justify-center text-emerald-400">
              <Terminal :size="15" />
            </span>
            <span class="text-[13px] font-medium">{{ currentToolMeta.label }}</span>
            <span class="truncate rounded-md bg-[var(--overlay-faint)] px-2 py-0.5 text-[11px] font-normal text-ui-300">
              {{ activeSessionLabel }}
            </span>
            <a-button
              size="small"
              type="text"
              class="ml-auto flex items-center gap-1 text-[11px]"
              :disabled="sending"
              @click="startNewConversation"
            >
              <template #icon>
                <span class="flex items-center justify-center">
                  <Plus :size="12" />
                </span>
              </template>
              新对话
            </a-button>
          </div>
        </template>

        <div class="flex h-[74vh] flex-col gap-2.5">
          <!-- 大窗中部：实时聊天记录 -->
          <div class="relative min-h-0 flex-1">
            <div
              v-if="loadingHistory"
              class="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-ui-950/75"
            >
              <a-spin tip="加载会话记录…" />
            </div>
            <AgentChatHistoryList
              ref="modalHistoryListRef"
              :messages="sharedChatRecords"
              :running="isRunning || externalLiveStream.running"
              :live-text="effectiveStreamingText"
              :live-reasoning="effectiveStreamingReasoning"
              :live-tool-calls="effectiveStreamingToolCalls"
              :live-trace-timeline="effectiveStreamingTraceTimeline"
              :editing-id="editingMsgId"
              :empty-title="emptyTitle"
              running-label="思考与执行中…"
            >
              <!-- 大窗用户消息内联重编辑态 -->
              <template #message-editor="{ index }">
                <div class="w-[82%] space-y-1.5 rounded-xl bg-ui-900 p-2.5">
                  <textarea
                    v-model="editingMsgText"
                    rows="3"
                    class="field h-auto w-full resize-none px-2.5 py-1.5 text-[12px] leading-relaxed"
                    @keydown.enter.ctrl.prevent="submitEditMessage(index)"
                    @keydown.esc.prevent="cancelEditMessage"
                  />
                  <div class="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      class="rounded bg-[var(--overlay-soft)] px-2.5 py-1 text-[10.5px] text-ui-300 hover:bg-[var(--overlay-hover)]"
                      @click.stop="cancelEditMessage"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      class="rounded bg-accent px-2.5 py-1 text-[10.5px] text-white hover:opacity-90"
                      @click.stop="submitEditMessage(index)"
                    >
                      保存并重发
                    </button>
                  </div>
                </div>
              </template>

              <!-- 大窗气泡下方操作栏：与智能体一致（复制 + 用户重编辑） -->
              <template #message-after="{ item }">
                <div
                  v-if="editingMsgId !== item.id"
                  class="flex items-center gap-1 px-0.5 pt-0.5 text-[9.5px] text-ui-500 opacity-0 transition group-hover/msg:opacity-100"
                >
                  <span v-if="item.badge" class="mr-0.5">{{ item.badge }}</span>
                  <button
                    v-if="item.content.trim()"
                    type="button"
                    class="flex size-5 items-center justify-center rounded hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    title="复制消息"
                    @click.stop="copyChatMessage(item)"
                  >
                    <Check v-if="copiedMsgId === item.id" :size="10.5" class="text-emerald-400" />
                    <Copy v-else :size="10.5" />
                  </button>
                  <button
                    v-if="item.role === 'user'"
                    type="button"
                    class="flex size-5 items-center justify-center rounded hover:bg-[var(--overlay-hover)] hover:text-accent-hi disabled:opacity-35"
                    title="编辑并重新发送"
                    :disabled="isRunning"
                    @click.stop="startEditMessage(item)"
                  >
                    <Pencil :size="10.5" />
                  </button>
                </div>
              </template>
            </AgentChatHistoryList>
          </div>

          <!-- 大窗排队消息 -->
          <div v-if="queuedPrompts.length > 0" class="flex flex-col gap-1">
            <div
              v-for="q in queuedPrompts"
              :key="q.id"
              class="flex items-center gap-1.5 rounded-lg bg-accent/10 px-2.5 py-1 text-[11px] text-ui-200"
            >
              <span class="shrink-0 rounded bg-accent/20 px-1.5 text-[10px] text-accent-hi">排队</span>
              <span class="min-w-0 flex-1 truncate">{{ q.text }}</span>
              <button
                type="button"
                class="flex size-4 shrink-0 items-center justify-center rounded text-ui-400 hover:text-danger"
                @click="removeQueuedPrompt(q.id)"
              >
                <X :size="11" />
              </button>
            </div>
          </div>

          <!-- 大窗底部：胶囊输入区 -->
          <div class="flex shrink-0 flex-col gap-1.5 rounded-[18px] bg-ui-900/95 px-3.5 py-2.5 transition focus-within:ring-1 focus-within:ring-accent/45">
            <div v-if="draftAttachments.length > 0" class="flex flex-wrap gap-1.5">
              <span
                v-for="att in draftAttachments"
                :key="att.id"
                class="inline-flex max-w-[220px] items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-2 py-0.5 text-[11px] text-ui-200"
              >
                <span class="truncate">{{ att.name }}</span>
                <button
                  type="button"
                  class="flex size-4 shrink-0 items-center justify-center rounded text-ui-400 hover:text-danger"
                  @click="removeDraftAttachment(att.id)"
                >
                  <X :size="10" />
                </button>
              </span>
            </div>
            <textarea
              ref="modalComposerRef"
              v-model="messageInput"
              rows="2"
              class="min-h-[40px] max-h-[160px] w-full resize-none border-0 bg-transparent text-[13px] leading-[1.6] text-ui-100 placeholder:text-ui-500 focus:outline-none"
              :placeholder="isRunning ? '继续输入可排队发送…' : `给 ${currentToolMeta.shortLabel} 发消息，Enter 发送，Shift+Enter 换行…`"
              @input="adjustComposerHeight(modalComposerRef)"
              @keydown="onTextareaKeydown"
              @paste="onComposerPaste"
            />
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 text-[11px] text-ui-400">
                <a-button
                  size="small"
                  type="text"
                  class="flex h-6 w-6 items-center justify-center p-0 text-ui-400 hover:text-ui-100"
                  :loading="uploadingMedia"
                  title="添加多媒体附件"
                  @click="fileInputRef?.click()"
                >
                  <template #icon>
                    <span class="flex items-center justify-center">
                      <Paperclip :size="13" />
                    </span>
                  </template>
                </a-button>
                <span class="inline-flex items-center gap-1 rounded-md bg-[var(--overlay-faint)] px-2 py-0.5 text-ui-300">
                  <Sparkles :size="11" class="text-accent-hi" />
                  {{ activeModelLabel }}
                </span>
                <a-dropdown
                  :trigger="['click']"
                  :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
                >
                  <button
                    type="button"
                    class="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] transition"
                    :class="
                      cliConfig.reasoningEffort
                        ? 'bg-accent/15 text-accent-hi hover:bg-accent/25'
                        : 'bg-[var(--overlay-faint)] text-ui-300 hover:bg-[var(--overlay-hover)]'
                    "
                    title="思考强度"
                  >
                    <span class="flex items-center justify-center">
                      <Brain :size="11" />
                    </span>
                    <span>思考: {{ activeEffortLabel }}</span>
                  </button>
                  <template #overlay>
                    <a-menu
                      @click="({ key }: { key: string }) => { cliConfig.reasoningEffort = key === '__default__' ? '' : key }"
                    >
                      <a-menu-item v-for="opt in EFFORT_OPTIONS" :key="opt.value || '__default__'">
                        {{ opt.label }}
                      </a-menu-item>
                    </a-menu>
                  </template>
                </a-dropdown>
                <span
                  class="inline-flex items-center gap-1 rounded-md px-2 py-0.5"
                  :class="mcpOutputValue ? 'bg-emerald-500/15 text-emerald-300' : 'bg-[var(--overlay-faint)] text-ui-400'"
                >
                  <Plug :size="11" />
                  {{ mcpOutputValue ? 'MCP已回传输出' : 'MCP等待回传' }}
                </span>
                <div class="w-[260px]">
                  <DirectoryInput
                    :model-value="cliConfig.cwd ?? ''"
                    placeholder="指定工作目录（留空为默认素材目录）"
                    dialog-title="选择 CLI 工作目录"
                    input-class="text-[11px]"
                    @update:model-value="(val: string) => { cliConfig.cwd = val }"
                  />
                </div>
              </div>
              <div class="flex items-center gap-1.5">
                <button
                  v-if="isRunning"
                  type="button"
                  class="flex size-[30px] items-center justify-center rounded-full bg-danger/90 text-white transition hover:bg-danger"
                  title="停止回复"
                  @click="stopSending"
                >
                  <Square :size="11" />
                </button>
                <button
                  type="button"
                  class="flex size-[30px] items-center justify-center rounded-full bg-accent text-white transition hover:bg-accent-hi disabled:opacity-40"
                  :disabled="!canSubmit"
                  :title="isRunning ? '加入发送队列' : '发送'"
                  @click="handleSubmit"
                >
                  <Send :size="13" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </a-modal>
    </template>
  </BaseNode>
</template>
