<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  AlertCircle,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  LoaderCircle,
  Send,
  Settings2,
  Square,
  Terminal,
  Trash2,
  Wrench,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import CliConfigFields from '@/components/settings/CliConfigFields.vue'
import { resolveToolDisplay } from '@/data/agentToolCatalog'
import { sendCliMessageStream } from '@/services/cloudApi'
import type { ChatToolCallRecord } from '@/services/agentApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import type { CliConfig } from '@/types/model'

interface CliChatItem {
  id: string
  role: 'user' | 'assistant' | 'error'
  text: string
  cliLabel?: string
  reasoning?: string
  toolCalls?: ChatToolCallRecord[]
  at: number
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const toast = useToastStore()

const configOpen = ref(false)
const sending = ref(false)
const streamingText = ref('')
const streamingReasoning = ref('')
const streamingToolCalls = ref<ChatToolCallRecord[]>([])
const liveReasoningExpanded = ref(true)
const expandedReasoning = reactive<Record<string, boolean>>({})
const expandedToolGroups = reactive<Record<string, boolean>>({})
const expandedToolDetails = reactive<Record<string, boolean>>({})
const copiedId = ref<string | null>(null)
const listRef = ref<HTMLElement | null>(null)
let abortCtrl: AbortController | null = null

const externalLiveStream = computed<{
  running: boolean
  text: string
  reasoning: string
  toolCalls: ChatToolCallRecord[]
}>(() => {
  const raw = String(props.data.widgets?.__CLI_LIVE_STREAM__ ?? '').trim()
  if (!raw) return { running: false, text: '', reasoning: '', toolCalls: [] }
  try {
    const parsed = JSON.parse(raw) as {
      running?: boolean
      text?: string
      reasoning?: string
      toolCalls?: ChatToolCallRecord[]
    }
    return {
      running: Boolean(parsed?.running),
      text: typeof parsed?.text === 'string' ? parsed.text : '',
      reasoning: typeof parsed?.reasoning === 'string' ? parsed.reasoning : '',
      toolCalls: Array.isArray(parsed?.toolCalls) ? parsed.toolCalls : [],
    }
  } catch {
    return { running: false, text: '', reasoning: '', toolCalls: [] }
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

function formatToolDuration(startedAt: number, endedAt?: number): string {
  if (!endedAt || endedAt < startedAt) return ''
  const ms = endedAt - startedAt
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`
}

function createDefaultCli(): CliConfig {
  const firstSaved = models.providers.find((p) => p.protocol === 'local-cli' && p.cli)?.cli
  if (firstSaved) return { ...firstSaved }
  return {
    tool: 'agy',
    command: 'agy',
    model: '',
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

const cliSummary = computed(() => {
  const cmd = cliConfig.command.trim() || cliConfig.tool
  const modeText =
    cliConfig.sessionMode === 'continue'
      ? '继续最近'
      : cliConfig.sessionMode === 'specific'
        ? cliConfig.sessionId.trim()
          ? `会话 ${cliConfig.sessionId.trim().slice(0, 8)}`
          : '指定会话'
        : '新建会话'
  return cliConfig.model?.trim()
    ? `${cmd} · ${cliConfig.model.trim()} · ${modeText}`
    : `${cmd} · ${modeText}`
})

function applySavedProvider(providerId: string) {
  const found = savedCliProviders.value.find((p) => p.id === providerId)
  if (!found?.cli) return
  Object.assign(cliConfig, { ...found.cli })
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
}

function saveMessagesToWidget() {
  graph.updateWidget(props.id, 'messagesJson', JSON.stringify(messages.value.slice(-40)))
}

function syncResponseToOutput(text: string) {
  const clean = text.trim()
  graph.updateWidget(props.id, 'lastResponse', clean)
  const node = graph.nodes.find((n) => n.id === props.id)
  if (node) {
    node.data.outputs = { ...(node.data.outputs ?? {}), TEXT: clean }
    node.data.previewText = clean.slice(0, 200)
  }
}

async function scrollToBottom() {
  await nextTick()
  const el = listRef.value
  if (el) el.scrollTop = el.scrollHeight
}

async function sendMessage() {
  if (sending.value) return
  const prompt = messageInput.value.trim()
  if (!prompt) {
    toast.push('info', '请输入要发送的消息')
    return
  }
  if (!cliConfig.command.trim() && cliConfig.tool === 'custom') {
    toast.push('info', '请先配置 CLI 命令')
    configOpen.value = true
    return
  }
  if (cliConfig.sessionMode === 'specific' && !cliConfig.sessionId.trim()) {
    toast.push('info', '请先选择要使用的会话')
    configOpen.value = true
    return
  }

  messages.value.push({
    id: `u-${Date.now()}`,
    role: 'user',
    text: prompt,
    at: Date.now(),
  })
  saveMessagesToWidget()
  messageInput.value = ''
  streamingText.value = ''
  streamingReasoning.value = ''
  streamingToolCalls.value = []
  sending.value = true
  const selfNode = graph.nodes.find((n) => n.id === props.id)
  if (selfNode) {
    selfNode.data.state = 'running'
    selfNode.data.error = undefined
  }
  void scrollToBottom()

  abortCtrl = new AbortController()
  try {
    const res = await sendCliMessageStream(
      settings.normalizedUrl,
      {
        cli: { ...cliConfig },
        prompt,
      },
      {
        signal: abortCtrl.signal,
        onDelta: (fullText) => {
          streamingText.value = fullText
          void scrollToBottom()
        },
        onTrace: (trace) => {
          streamingReasoning.value = trace.reasoning
          streamingToolCalls.value = trace.toolCalls
          void scrollToBottom()
        },
      },
    )
    const replyText = (res.text || streamingText.value).trim()
    const finalReasoning = (res.reasoning || streamingReasoning.value).trim()
    const finalToolCalls = res.toolCalls?.length ? res.toolCalls : streamingToolCalls.value
    messages.value.push({
      id: `a-${Date.now()}`,
      role: 'assistant',
      text: replyText || '（无文本返回）',
      cliLabel: res.commandLabel || cliConfig.command || cliConfig.tool,
      ...(finalReasoning ? { reasoning: finalReasoning } : {}),
      ...(finalToolCalls.length > 0 ? { toolCalls: [...finalToolCalls] } : {}),
      at: Date.now(),
    })
    saveMessagesToWidget()
    if (replyText) syncResponseToOutput(replyText)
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
        syncResponseToOutput(partial)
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
    abortCtrl = null
    void scrollToBottom()
  }
}

const isRunning = computed(() => sending.value || props.data.state === 'running')

async function stopSending() {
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
  toast.push('info', '已打断 CLI 执行')
}

function clearHistory() {
  messages.value = []
  saveMessagesToWidget()
}

async function copyText(id: string, text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copiedId.value = id
    setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null
    }, 1500)
  } catch {
    toast.push('error', '复制失败')
  }
}

function onTextareaKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    void sendMessage()
  }
}

watch(
  cliConfig,
  () => {
    const serialized = JSON.stringify({ ...cliConfig })
    if (props.data.widgets.cliConfigJson !== serialized) {
      graph.updateWidget(props.id, 'cliConfigJson', serialized)
    }
  },
  { deep: true, immediate: true },
)

watch(
  () => props.data.widgets.messagesJson,
  (raw) => {
    if (sending.value) return
    const currentSerialized = JSON.stringify(messages.value.slice(-40))
    if (typeof raw === 'string' && raw !== currentSerialized) {
      loadMessagesFromWidget()
      void scrollToBottom()
    }
  },
)

watch(
  () => props.data.outputs?.TEXT,
  (val) => {
    const clean = String(val ?? '').trim()
    if (!clean || sending.value) return
    const last = messages.value[messages.value.length - 1]
    if (last?.role === 'assistant' && last.text === clean) return
    messages.value.push({
      id: `w-${Date.now()}`,
      role: 'assistant',
      text: clean,
      cliLabel: cliConfig.command || cliConfig.tool,
      at: Date.now(),
    })
    saveMessagesToWidget()
    void scrollToBottom()
  },
)

onMounted(() => {
  loadMessagesFromWidget()
  void scrollToBottom()
})

onBeforeUnmount(() => {
  abortCtrl?.abort()
  abortCtrl = null
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex min-h-0 flex-1 flex-col gap-2" @mousedown.stop>
        <!-- 顶部：CLI 配置摘要与复用配置弹窗 -->
        <div class="flex items-center gap-1.5">
          <a-popover
            v-model:open="configOpen"
            trigger="click"
            placement="bottomLeft"
            :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
          >
            <template #content>
              <div class="nodrag nopan w-[340px] space-y-2.5" @mousedown.stop @wheel.stop>
                <!-- 快速载入模型设置中已保存的 CLI -->
                <div v-if="savedCliProviders.length > 0" class="flex items-center gap-1.5">
                  <span class="shrink-0 text-[10px] text-ui-400">载入预设</span>
                  <a-select
                    size="small"
                    class="min-w-0 flex-1"
                    placeholder="从模型设置导入 CLI 配置…"
                    :value="undefined"
                    :options="savedCliProviders.map((p) => ({ value: p.id, label: p.name }))"
                    :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
                    @select="(val: string) => applySavedProvider(val)"
                  />
                </div>
                <!-- 复用模型设置的 CLI 配置表单组件 -->
                <CliConfigFields
                  :cli="cliConfig"
                  :show-name="false"
                  :show-hint="false"
                />
              </div>
            </template>

            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-[var(--overlay-faint)] px-2 py-1 text-left text-[11px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
              :title="cliSummary"
            >
              <span class="flex shrink-0 items-center justify-center text-emerald-300">
                <Terminal :size="12" />
              </span>
              <span class="min-w-0 flex-1 truncate">{{ cliSummary }}</span>
              <span class="flex shrink-0 items-center justify-center text-ui-400">
                <Settings2 :size="12" />
              </span>
            </button>
          </a-popover>

          <a-tooltip v-if="messages.length > 0" title="清空记录">
            <a-button
              size="small"
              type="text"
              class="flex h-6 w-6 shrink-0 items-center justify-center p-0 text-ui-400 hover:text-danger"
              :disabled="sending"
              @click="clearHistory"
            >
              <template #icon>
                <span class="flex items-center justify-center">
                  <Trash2 :size="12" />
                </span>
              </template>
            </a-button>
          </a-tooltip>
        </div>

        <!-- 中部：消息与返回值列表 -->
        <div
          class="relative min-h-0 flex-1"
          :class="data.height ? 'min-h-[130px]' : 'h-[220px]'"
        >
          <div
            ref="listRef"
            class="absolute inset-0 flex flex-col gap-2 overflow-y-auto rounded-xl bg-[var(--overlay-faint)] p-2"
            @wheel.stop
          >
          <div
            v-if="messages.length === 0 && !sending"
            class="flex flex-1 items-center justify-center text-[11px] text-ui-500"
          >
            点击上方配置 CLI，发送消息查看返回
          </div>

          <div
            v-for="item in messages"
            :key="item.id"
            class="group flex flex-col gap-1"
            :class="item.role === 'user' ? 'items-end' : 'items-start'"
          >
            <!-- 历史消息：思考与执行过程（复用智能体折叠样式） -->
            <div
              v-if="item.role === 'assistant' && item.reasoning"
              class="w-full max-w-[95%] rounded-lg bg-violet-500/10 px-2 py-1 text-[9px] text-violet-200/90"
            >
              <button
                type="button"
                class="flex w-full items-center gap-1 transition hover:text-violet-100"
                @click.stop="expandedReasoning[item.id] = !expandedReasoning[item.id]"
              >
                <span class="flex items-center justify-center">
                  <ChevronDown v-if="expandedReasoning[item.id]" :size="10" />
                  <ChevronRight v-else :size="10" />
                </span>
                <span class="flex items-center justify-center">
                  <Brain :size="9.5" class="text-violet-300" />
                </span>
                <span>思考与过程（{{ item.reasoning.length }} 字）</span>
              </button>
              <div
                v-if="expandedReasoning[item.id]"
                class="mt-1 max-h-[180px] overflow-y-auto whitespace-pre-wrap break-words rounded bg-ui-950/60 px-2 py-1 text-[9.5px] leading-relaxed text-ui-300 select-text"
              >{{ item.reasoning }}</div>
            </div>

            <!-- 历史消息：工具调用记录（复用智能体样式） -->
            <div
              v-if="item.role === 'assistant' && item.toolCalls && item.toolCalls.length > 0"
              class="w-full max-w-[95%] rounded-lg bg-ui-900/70 px-2 py-1 text-[9px] text-ui-400"
            >
              <button
                type="button"
                class="flex w-full items-center gap-1 transition hover:text-ui-200"
                @click.stop="expandedToolGroups[item.id] = expandedToolGroups[item.id] === false"
              >
                <span class="flex items-center justify-center">
                  <ChevronDown v-if="expandedToolGroups[item.id] !== false" :size="10" />
                  <ChevronRight v-else :size="10" />
                </span>
                <span class="flex items-center justify-center">
                  <Wrench :size="9.5" class="text-accent-hi" />
                </span>
                <span>工具调用（{{ item.toolCalls.length }} 次）</span>
              </button>
              <div
                v-if="expandedToolGroups[item.id] !== false"
                class="mt-1 flex max-h-[200px] flex-col gap-1 overflow-y-auto"
              >
                <div
                  v-for="(tc, tIdx) in item.toolCalls"
                  :key="`${item.id}-tc-${tc.id}-${tIdx}`"
                  class="rounded-lg bg-[var(--overlay-faint)] px-2 py-1 text-[9px]"
                >
                  <button
                    type="button"
                    class="flex w-full items-center gap-1.5 text-left transition hover:text-ui-100"
                    @click.stop="expandedToolDetails[`${item.id}:${tIdx}`] = !expandedToolDetails[`${item.id}:${tIdx}`]"
                  >
                    <span class="flex shrink-0 items-center justify-center">
                      <AlertCircle v-if="tc.status === 'error'" :size="10" class="text-danger" />
                      <CheckCircle2 v-else :size="10" class="text-success" />
                    </span>
                    <span
                      class="shrink-0 rounded px-1 py-[0.5px] text-[8.5px] font-medium"
                      :class="resolveToolDisplay(tc.toolName).tone"
                    >
                      {{ resolveToolDisplay(tc.toolName).category }}
                    </span>
                    <span class="shrink-0 font-medium text-ui-200">
                      {{ resolveToolDisplay(tc.toolName).label }}
                    </span>
                    <span v-if="tc.args" class="min-w-0 flex-1 truncate text-ui-400">
                      {{ tc.args }}
                    </span>
                    <span
                      v-if="formatToolDuration(tc.startedAt, tc.endedAt)"
                      class="mono ml-auto shrink-0 text-[8.5px] text-ui-500"
                    >
                      {{ formatToolDuration(tc.startedAt, tc.endedAt) }}
                    </span>
                  </button>
                  <div
                    v-if="expandedToolDetails[`${item.id}:${tIdx}`]"
                    class="mt-1 flex flex-col gap-1 select-text"
                  >
                    <pre
                      v-if="tc.args"
                      class="mono max-h-[90px] overflow-auto whitespace-pre-wrap break-all rounded bg-ui-900/90 px-1.5 py-1 text-[8.5px] text-ui-300"
                    >{{ tc.args }}</pre>
                    <pre
                      v-if="tc.result"
                      class="mono max-h-[120px] overflow-auto whitespace-pre-wrap break-all rounded bg-ui-900/90 px-1.5 py-1 text-[8.5px] text-ui-200"
                    >{{ tc.result }}</pre>
                  </div>
                </div>
              </div>
            </div>

            <div
              class="relative max-w-[95%] break-words rounded-xl px-2.5 py-1.5 text-[11px] leading-relaxed select-text"
              :class="
                item.role === 'user'
                  ? 'bg-accent/20 text-ui-100 whitespace-pre-wrap'
                  : item.role === 'error'
                    ? 'bg-danger/15 text-danger whitespace-pre-wrap'
                    : 'bg-[var(--overlay-subtle)] text-ui-200'
              "
            >
              <div
                v-if="item.role === 'assistant' && item.cliLabel"
                class="mb-0.5 flex items-center justify-between gap-2 text-[9px] text-ui-400"
              >
                <span>{{ item.cliLabel }}</span>
                <button
                  type="button"
                  class="flex h-4 w-4 items-center justify-center rounded text-ui-400 opacity-0 transition hover:text-ui-100 group-hover:opacity-100"
                  title="复制返回值"
                  @click="copyText(item.id, item.text)"
                >
                  <Check v-if="copiedId === item.id" :size="10" class="text-emerald-400" />
                  <Copy v-else :size="10" />
                </button>
              </div>
              <MarkdownRenderer v-if="item.role === 'assistant'" :source="item.text" />
              <div v-else>{{ item.text }}</div>
            </div>
          </div>

          <!-- 流式接收中（复用智能体实时思考链 + 工具调用 + 正文样式） -->
          <div v-if="isRunning || externalLiveStream.running" class="flex flex-col items-start gap-1">
            <div class="w-full rounded-xl bg-ui-900/90 px-2.5 py-2">
              <div class="mb-1.5 flex items-center gap-1.5 text-[9.5px] font-medium text-emerald-300">
                <span class="flex items-center justify-center">
                  <LoaderCircle :size="10.5" class="animate-spin-slow" />
                </span>
                <span>
                  {{
                    effectiveStreamingToolCalls.length > 0
                      ? `执行中（已调用 ${effectiveStreamingToolCalls.length} 个工具）…`
                      : effectiveStreamingReasoning
                        ? '思考与执行中…'
                        : '等待 CLI 返回…'
                  }}
                </span>
              </div>

              <!-- 实时思考与执行过程 -->
              <div
                v-if="effectiveStreamingReasoning"
                class="mb-1.5 rounded-lg bg-violet-500/10 px-2 py-1 text-[9px] text-violet-200/90"
              >
                <button
                  type="button"
                  class="flex w-full items-center gap-1 transition hover:text-violet-100"
                  @click.stop="liveReasoningExpanded = !liveReasoningExpanded"
                >
                  <span class="flex items-center justify-center">
                    <ChevronDown v-if="liveReasoningExpanded" :size="10" />
                    <ChevronRight v-else :size="10" />
                  </span>
                  <span class="flex items-center justify-center">
                    <Brain :size="9.5" class="text-violet-300" />
                  </span>
                  <span>思考与过程（{{ effectiveStreamingReasoning.length }} 字）</span>
                </button>
                <div
                  v-if="liveReasoningExpanded"
                  class="mt-1 max-h-[140px] overflow-y-auto whitespace-pre-wrap break-words rounded bg-ui-950/60 px-2 py-1 text-[9.5px] leading-relaxed text-ui-300 select-text"
                >{{ effectiveStreamingReasoning }}</div>
              </div>

              <!-- 实时工具调用列表 -->
              <div
                v-if="effectiveStreamingToolCalls.length > 0"
                class="mb-1.5 flex max-h-[160px] flex-col gap-1 overflow-y-auto"
              >
                <div
                  v-for="(tc, tIdx) in effectiveStreamingToolCalls"
                  :key="`live-cli-tc-${tc.id}-${tIdx}`"
                  class="flex items-center gap-1.5 rounded-lg bg-[var(--overlay-faint)] px-2 py-1 text-[9px]"
                >
                  <span class="flex shrink-0 items-center justify-center">
                    <LoaderCircle v-if="tc.status === 'running'" :size="10" class="animate-spin-slow text-accent-hi" />
                    <AlertCircle v-else-if="tc.status === 'error'" :size="10" class="text-danger" />
                    <CheckCircle2 v-else :size="10" class="text-success" />
                  </span>
                  <span
                    class="shrink-0 rounded px-1 py-[0.5px] text-[8.5px] font-medium"
                    :class="resolveToolDisplay(tc.toolName).tone"
                  >
                    {{ resolveToolDisplay(tc.toolName).category }}
                  </span>
                  <span class="shrink-0 font-medium text-ui-200">
                    {{ resolveToolDisplay(tc.toolName).label }}
                  </span>
                  <span v-if="tc.args" class="min-w-0 flex-1 truncate text-ui-400">
                    {{ tc.args }}
                  </span>
                </div>
              </div>

              <!-- 实时流式正文 -->
              <div
                v-if="effectiveStreamingText"
                class="break-words text-[11px] leading-relaxed text-ui-200 whitespace-pre-wrap select-text"
              >
                {{ effectiveStreamingText }}
              </div>
            </div>
          </div>
          </div>
        </div>

        <!-- 底部：消息输入与发送 -->
        <div class="flex items-end gap-1.5">
          <a-textarea
            v-model:value="messageInput"
            :auto-size="{ minRows: 1, maxRows: 4 }"
            size="small"
            class="flex-1 rounded-lg text-[11px]"
            placeholder="输入消息，Enter 发送…"
            :disabled="sending"
            @keydown="onTextareaKeydown"
            @wheel.stop
          />
          <a-button
            v-if="isRunning"
            size="small"
            danger
            class="flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg px-2"
            @click="stopSending"
          >
            <span class="flex items-center justify-center">
              <Square :size="11" />
            </span>
            <span class="text-[11px]">打断</span>
          </a-button>
          <a-button
            v-else
            size="small"
            type="primary"
            class="flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg px-2.5"
            :loading="sending"
            :disabled="!messageInput.trim()"
            @click="sendMessage"
          >
            <span class="flex items-center justify-center">
              <Send :size="11" />
            </span>
            <span class="text-[11px]">发送</span>
          </a-button>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
