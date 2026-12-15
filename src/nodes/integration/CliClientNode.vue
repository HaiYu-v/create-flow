<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Send, Settings2, Square, Terminal, Trash2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import AgentChatHistoryList, { type SharedChatRecord } from '@/components/AgentChatHistoryList.vue'
import CliConfigFields from '@/components/settings/CliConfigFields.vue'
import { sendCliMessageStream } from '@/services/cloudApi'
import type { ChatToolCallRecord, ChatTraceEntry } from '@/services/agentApi'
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
  traceTimeline?: ChatTraceEntry[]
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
const streamingTraceTimeline = ref<ChatTraceEntry[]>([])
const historyListRef = ref<InstanceType<typeof AgentChatHistoryList> | null>(null)
let abortCtrl: AbortController | null = null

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
  await historyListRef.value?.scrollToBottom()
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
  streamingTraceTimeline.value = []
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
          streamingTraceTimeline.value = trace.traceTimeline
          void scrollToBottom()
        },
      },
    )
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
    streamingTraceTimeline.value = []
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

        <!-- 中部：直接复用智能体风格的聊天记录组件（统一思维链 + 工具调用 + Markdown） -->
        <div
          class="relative min-h-0 flex-1"
          :class="data.height ? 'min-h-[130px]' : 'h-[220px]'"
        >
          <AgentChatHistoryList
            ref="historyListRef"
            :messages="sharedChatRecords"
            :running="isRunning || externalLiveStream.running"
            :live-text="effectiveStreamingText"
            :live-reasoning="effectiveStreamingReasoning"
            :live-tool-calls="effectiveStreamingToolCalls"
            :live-trace-timeline="effectiveStreamingTraceTimeline"
            empty-text="点击上方配置 CLI，发送消息查看返回"
            running-label="等待 CLI 返回…"
          />
        </div>

        <!-- 底部：复刻 deepseek-ai/chat-demo 胶囊输入框 -->
        <div
          class="nodrag nopan flex shrink-0 items-end gap-1.5 rounded-[18px] bg-ui-900/95 px-2.5 py-1.5 transition focus-within:ring-1 focus-within:ring-accent/45"
          @mousedown.stop
        >
          <textarea
            v-model="messageInput"
            rows="1"
            class="min-h-[24px] max-h-[84px] min-w-0 flex-1 resize-none border-0 bg-transparent px-1 py-0.5 text-[11px] leading-[1.5] text-ui-100 placeholder:text-ui-500 focus:outline-none"
            placeholder="输入消息，Enter 发送…"
            :disabled="sending"
            @keydown="onTextareaKeydown"
            @wheel.stop
          />
          <button
            v-if="isRunning"
            type="button"
            class="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-danger/90 text-white transition hover:bg-danger"
            title="打断 CLI 执行"
            @click="stopSending"
          >
            <Square :size="10.5" />
          </button>
          <button
            v-else
            type="button"
            class="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-accent text-white transition hover:bg-accent-hi disabled:opacity-40"
            :disabled="!messageInput.trim()"
            title="发送"
            @click="sendMessage"
          >
            <Send :size="12" />
          </button>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
