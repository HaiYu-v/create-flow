<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Check, Copy, MessageSquare, RefreshCw, Send, Square, Terminal, Trash2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import {
  detectLocalClis,
  fetchCliSessions,
  sendCliMessageStream,
  type CliSessionInfo,
  type DetectedCli,
} from '@/services/cloudApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import type { CliConfig, CliSessionMode, CliToolId } from '@/types/model'

interface CliChatItem {
  id: string
  role: 'user' | 'assistant' | 'error'
  text: string
  cliLabel?: string
  at: number
}

interface CliOptionItem {
  value: string
  label: string
  group: string
  fromSettings: boolean
  cli: CliConfig
  available?: boolean
}

type NodeSessionMode = 'inherit' | CliSessionMode

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const toast = useToastStore()

const detected = ref<DetectedCli[]>([])
const detecting = ref(false)
const cliSessions = ref<CliSessionInfo[]>([])
const loadingSessions = ref(false)
const sending = ref(false)
const streamingText = ref('')
const copiedId = ref<string | null>(null)
const listRef = ref<HTMLElement | null>(null)
let abortCtrl: AbortController | null = null

const CLI_TOOL_GROUP_LABELS: Record<CliToolId, string> = {
  agy: 'Antigravity CLI',
  codex: 'Codex CLI',
  dsh: 'DSH CLI',
  custom: '自定义 CLI',
}

const PRESET_TOOLS: Array<{ tool: CliToolId; label: string; command: string }> = [
  { tool: 'agy', label: 'Antigravity (agy)', command: 'agy' },
  { tool: 'codex', label: 'Codex (codex)', command: 'codex' },
  { tool: 'dsh', label: 'DSH (dsh)', command: 'dsh' },
]

const configuredOptions = computed<CliOptionItem[]>(() =>
  models.providers
    .filter((p) => p.protocol === 'local-cli' && p.cli)
    .map((p) => {
      const cli = p.cli!
      const baseName = p.name || cli.command || cli.tool
      const modelSuffix = cli.model?.trim() ? ` · ${cli.model.trim()}` : ''
      return {
        value: `provider:${p.id}`,
        label: `${baseName}${modelSuffix}`,
        group: CLI_TOOL_GROUP_LABELS[cli.tool] || '本地 CLI',
        fromSettings: true,
        cli: { ...cli },
      }
    }),
)

const presetOptions = computed<CliOptionItem[]>(() =>
  PRESET_TOOLS.map((preset) => {
    const hit = detected.value.find((d) => d.tool === preset.tool)
    return {
      value: `preset:${preset.tool}`,
      label: hit?.available ? `${preset.label} · 已安装` : preset.label,
      group: '未配置 · 本机检测',
      fromSettings: false,
      available: hit?.available,
      cli: {
        tool: preset.tool,
        command: preset.command,
        model: '',
        sessionMode: 'new',
        sessionId: '',
        extraArgs: '',
        cwd: '',
      },
    }
  }),
)

const allOptions = computed<CliOptionItem[]>(() => [
  ...configuredOptions.value,
  ...presetOptions.value,
])

const selectGroups = computed(() => {
  const groups: Array<{ label: string; options: Array<{ label: string; value: string }> }> = []
  const byGroup = new Map<string, Array<{ label: string; value: string }>>()
  for (const o of configuredOptions.value) {
    const list = byGroup.get(o.group) ?? []
    list.push({ label: o.label, value: o.value })
    byGroup.set(o.group, list)
  }
  for (const [label, options] of byGroup.entries()) {
    groups.push({ label: `${label}（模型设置）`, options })
  }
  if (configuredOptions.value.length === 0) {
    groups.push({
      label: '本机 CLI',
      options: presetOptions.value.map((o) => ({ label: o.label, value: o.value })),
    })
  } else {
    const configuredTools = new Set(configuredOptions.value.map((o) => o.cli.tool))
    const unconfiguredPresets = presetOptions.value.filter((o) => !configuredTools.has(o.cli.tool))
    if (unconfiguredPresets.length > 0) {
      groups.push({
        label: '本机其他 CLI',
        options: unconfiguredPresets.map((o) => ({ label: o.label, value: o.value })),
      })
    }
  }
  return groups
})

const cliId = computed({
  get: () => String(props.data.widgets.cliId ?? ''),
  set: (v: string) => {
    const prevTool = selectedOption.value?.cli.tool
    graph.updateWidget(props.id, 'cliId', v)
    const found = allOptions.value.find((o) => o.value === v)
    if (found) {
      if (found.fromSettings) {
        graph.updateWidget(props.id, 'sessionMode', 'inherit')
        graph.updateWidget(props.id, 'sessionId', '')
      } else {
        if (sessionMode.value === 'inherit') {
          graph.updateWidget(props.id, 'sessionMode', 'new')
        }
        if (prevTool && prevTool !== found.cli.tool) {
          graph.updateWidget(props.id, 'sessionId', '')
        }
      }
      syncCliConfigWidget(v)
      if (found.cli.tool !== 'custom' && sessionMode.value === 'specific') {
        void loadSessions(found.cli.tool, true)
      }
    }
  },
})

const sessionModeOptions = computed<Array<{ value: NodeSessionMode; label: string }>>(() => {
  const opt = selectedOption.value
  const base: Array<{ value: NodeSessionMode; label: string }> = [
    { value: 'new', label: '新建会话' },
    { value: 'continue', label: '继续最近' },
    { value: 'specific', label: '指定会话' },
  ]
  if (opt?.fromSettings) {
    const modeText =
      opt.cli.sessionMode === 'continue'
        ? '继续最近'
        : opt.cli.sessionMode === 'specific'
          ? '指定会话'
          : '新建会话'
    return [{ value: 'inherit', label: `沿用设置（${modeText}）` }, ...base]
  }
  return base
})

const sessionMode = computed<NodeSessionMode>({
  get: () => {
    const raw = String(props.data.widgets.sessionMode ?? 'inherit')
    if (raw === 'inherit') {
      return selectedOption.value?.fromSettings ? 'inherit' : 'new'
    }
    return raw === 'continue' || raw === 'specific' ? raw : 'new'
  },
  set: (v: NodeSessionMode) => {
    graph.updateWidget(props.id, 'sessionMode', v)
    syncCliConfigWidget(cliId.value)
    if (v === 'specific' && selectedOption.value && selectedOption.value.cli.tool !== 'custom') {
      void loadSessions(selectedOption.value.cli.tool, true)
    }
  },
})

const sessionId = computed({
  get: () => String(props.data.widgets.sessionId ?? ''),
  set: (v: string) => {
    graph.updateWidget(props.id, 'sessionId', v ?? '')
    syncCliConfigWidget(cliId.value)
  },
})

const selectedOption = computed<CliOptionItem | null>(() => {
  const id = cliId.value
  if (!id) return null
  return allOptions.value.find((o) => o.value === id) ?? null
})

const effectiveCli = computed<CliConfig | null>(() => {
  const opt = selectedOption.value
  if (!opt) return null
  if (sessionMode.value === 'inherit' && opt.fromSettings) {
    return { ...opt.cli }
  }
  const mode: CliSessionMode = sessionMode.value === 'inherit' ? 'new' : sessionMode.value
  return {
    ...opt.cli,
    sessionMode: mode,
    sessionId: mode === 'specific' ? sessionId.value.trim() : '',
  }
})

function formatSessionDate(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

const sessionSelectOptions = computed(() =>
  cliSessions.value.map((s) => ({
    value: s.id,
    label: `${s.title} (${formatSessionDate(s.updatedAt)})`,
  })),
)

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
  const trimmed = messages.value.slice(-40)
  graph.updateWidget(props.id, 'messagesJson', JSON.stringify(trimmed))
}

function syncCliConfigWidget(targetId: string) {
  const found = allOptions.value.find((o) => o.value === targetId)
  if (!found) return
  const mode = sessionMode.value
  const cfg: CliConfig =
    mode === 'inherit' && found.fromSettings
      ? { ...found.cli }
      : {
          ...found.cli,
          sessionMode: mode === 'inherit' ? 'new' : mode,
          sessionId: mode === 'specific' ? sessionId.value.trim() : '',
        }
  graph.updateWidget(props.id, 'cliConfigJson', JSON.stringify(cfg))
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

async function loadSessions(tool: CliToolId, silent = true) {
  if (tool === 'custom') {
    cliSessions.value = []
    return
  }
  loadingSessions.value = true
  try {
    cliSessions.value = await fetchCliSessions(settings.normalizedUrl, tool)
    if (
      sessionMode.value === 'specific' &&
      !sessionId.value.trim() &&
      cliSessions.value.length > 0
    ) {
      sessionId.value = cliSessions.value[0].id
    }
    if (!silent) {
      toast.push('success', `已刷新会话（${cliSessions.value.length} 个）`)
    }
  } catch {
    if (!silent) {
      toast.push('error', '读取会话列表失败')
    }
  } finally {
    loadingSessions.value = false
  }
}

async function refreshClis(silent = true) {
  detecting.value = true
  try {
    detected.value = await detectLocalClis(settings.normalizedUrl)
    if (!cliId.value) {
      const firstConfigured = configuredOptions.value[0]
      const firstInstalled = presetOptions.value.find((o) => o.available)
      const fallback = firstConfigured ?? firstInstalled ?? presetOptions.value[0]
      if (fallback) {
        cliId.value = fallback.value
      }
    } else {
      syncCliConfigWidget(cliId.value)
    }
    if (sessionMode.value === 'specific' && selectedOption.value && selectedOption.value.cli.tool !== 'custom') {
      void loadSessions(selectedOption.value.cli.tool, true)
    }
    if (!silent) {
      toast.push('success', '已刷新本机 CLI 列表')
    }
  } catch {
    if (!silent) {
      toast.push('error', '检测本机 CLI 失败')
    }
  } finally {
    detecting.value = false
  }
}

async function sendMessage() {
  if (sending.value) return
  const prompt = messageInput.value.trim()
  if (!prompt) {
    toast.push('info', '请输入要发送的消息')
    return
  }
  const opt = selectedOption.value
  const cli = effectiveCli.value
  if (!opt || !cli) {
    toast.push('info', '请先选择 CLI')
    return
  }
  if (cli.sessionMode === 'specific' && !cli.sessionId.trim()) {
    toast.push('info', '请先选择要使用的会话')
    return
  }

  const userItem: CliChatItem = {
    id: `u-${Date.now()}`,
    role: 'user',
    text: prompt,
    at: Date.now(),
  }
  messages.value.push(userItem)
  saveMessagesToWidget()
  messageInput.value = ''
  streamingText.value = ''
  sending.value = true
  void scrollToBottom()

  abortCtrl = new AbortController()
  try {
    const res = await sendCliMessageStream(
      settings.normalizedUrl,
      {
        cli,
        prompt,
      },
      {
        signal: abortCtrl.signal,
        onDelta: (fullText) => {
          streamingText.value = fullText
          void scrollToBottom()
        },
      },
    )
    const replyText = (res.text || streamingText.value).trim()
    messages.value.push({
      id: `a-${Date.now()}`,
      role: 'assistant',
      text: replyText || '（无文本返回）',
      cliLabel: opt.label.replace(/\s*·\s*已安装$/, ''),
      at: Date.now(),
    })
    saveMessagesToWidget()
    if (replyText) {
      syncResponseToOutput(replyText)
    }
  } catch (err) {
    if (abortCtrl?.signal.aborted) {
      if (streamingText.value.trim()) {
        const partial = streamingText.value.trim()
        messages.value.push({
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: `${partial}\n\n（已停止接收）`,
          cliLabel: opt.label.replace(/\s*·\s*已安装$/, ''),
          at: Date.now(),
        })
        saveMessagesToWidget()
        syncResponseToOutput(partial)
      }
    } else {
      const errMsg = err instanceof Error ? err.message : String(err)
      messages.value.push({
        id: `e-${Date.now()}`,
        role: 'error',
        text: errMsg,
        at: Date.now(),
      })
      saveMessagesToWidget()
      toast.push('error', '发送失败', errMsg)
    }
  } finally {
    sending.value = false
    streamingText.value = ''
    abortCtrl = null
    void scrollToBottom()
  }
}

function stopSending() {
  abortCtrl?.abort()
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

function filterSessionOption(input: string, option?: { label?: string; value?: string }) {
  const q = input.trim().toLowerCase()
  if (!q) return true
  return (
    String(option?.label ?? '').toLowerCase().includes(q) ||
    String(option?.value ?? '').toLowerCase().includes(q)
  )
}

watch(
  () => configuredOptions.value,
  () => {
    if (cliId.value) syncCliConfigWidget(cliId.value)
  },
  { deep: true },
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
      cliLabel: selectedOption.value?.label.replace(/\s*·\s*已安装$/, ''),
      at: Date.now(),
    })
    saveMessagesToWidget()
    void scrollToBottom()
  },
)

onMounted(() => {
  loadMessagesFromWidget()
  void refreshClis(true)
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
      <div class="nodrag nopan mt-2 flex h-full min-h-[260px] flex-col gap-2" @mousedown.stop>
        <!-- 顶部：CLI 选择器 -->
        <div class="flex items-center gap-1.5">
          <div class="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--overlay-faint)] text-emerald-300">
            <Terminal :size="12" />
          </div>
          <a-select
            v-model:value="cliId"
            size="small"
            class="min-w-0 flex-1"
            placeholder="选择 CLI"
            :options="selectGroups"
            :loading="detecting"
            :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
          />
          <a-tooltip title="刷新 CLI 列表">
            <a-button
              size="small"
              type="text"
              class="flex h-6 w-6 shrink-0 items-center justify-center p-0 text-ui-400 hover:text-ui-100"
              :loading="detecting"
              @click="refreshClis(false)"
            >
              <template #icon>
                <span class="flex items-center justify-center">
                  <RefreshCw :size="12" />
                </span>
              </template>
            </a-button>
          </a-tooltip>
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

        <!-- 会话选择区 -->
        <div v-if="selectedOption" class="flex items-center gap-1.5">
          <div class="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--overlay-faint)] text-ui-400">
            <MessageSquare :size="12" />
          </div>
          <a-select
            v-model:value="sessionMode"
            size="small"
            class="shrink-0"
            :class="sessionMode === 'specific' ? 'w-[88px]' : 'flex-1'"
            :options="sessionModeOptions"
            :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
          />
          <template v-if="sessionMode === 'specific'">
            <a-select
              v-if="selectedOption.cli.tool !== 'custom'"
              v-model:value="sessionId"
              size="small"
              show-search
              :filter-option="filterSessionOption"
              class="min-w-0 flex-1"
              placeholder="选择会话"
              :options="sessionSelectOptions"
              :loading="loadingSessions"
              :not-found-content="loadingSessions ? '加载中…' : '暂无历史会话'"
              :get-popup-container="(trigger: HTMLElement) => trigger.ownerDocument.body"
            />
            <a-input
              v-else
              v-model:value="sessionId"
              size="small"
              class="mono min-w-0 flex-1"
              placeholder="输入会话 ID"
            />
            <a-tooltip v-if="selectedOption.cli.tool !== 'custom'" title="刷新会话列表">
              <a-button
                size="small"
                type="text"
                class="flex h-6 w-6 shrink-0 items-center justify-center p-0 text-ui-400 hover:text-ui-100"
                :loading="loadingSessions"
                @click="loadSessions(selectedOption.cli.tool, false)"
              >
                <template #icon>
                  <span class="flex items-center justify-center">
                    <RefreshCw :size="11" />
                  </span>
                </template>
              </a-button>
            </a-tooltip>
          </template>
        </div>

        <!-- 中部：消息与返回值列表 -->
        <div
          ref="listRef"
          class="flex min-h-[124px] flex-1 flex-col gap-2 overflow-y-auto rounded-xl bg-[var(--overlay-faint)] p-2"
          @wheel.stop
        >
          <div
            v-if="messages.length === 0 && !sending"
            class="flex flex-1 items-center justify-center text-[11px] text-ui-500"
          >
            选择 CLI 与会话后发送消息，返回值将显示在此
          </div>

          <div
            v-for="item in messages"
            :key="item.id"
            class="group flex flex-col gap-0.5"
            :class="item.role === 'user' ? 'items-end' : 'items-start'"
          >
            <div
              class="relative max-w-[92%] break-words rounded-xl px-2.5 py-1.5 text-[11px] leading-relaxed whitespace-pre-wrap select-text"
              :class="
                item.role === 'user'
                  ? 'bg-accent/20 text-ui-100'
                  : item.role === 'error'
                    ? 'bg-danger/15 text-danger'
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
              <div>{{ item.text }}</div>
            </div>
          </div>

          <!-- 流式接收中 -->
          <div v-if="sending" class="flex flex-col items-start gap-1">
            <div class="max-w-[92%] break-words rounded-xl bg-[var(--overlay-subtle)] px-2.5 py-1.5 text-[11px] leading-relaxed text-ui-200 whitespace-pre-wrap select-text">
              <div class="mb-1 flex items-center gap-1.5 text-[9.5px] text-emerald-300">
                <a-spin size="small" />
                <span>等待返回…</span>
              </div>
              <div v-if="streamingText">{{ streamingText }}</div>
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
            v-if="sending"
            size="small"
            danger
            class="flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg px-2"
            @click="stopSending"
          >
            <span class="flex items-center justify-center">
              <Square :size="11" />
            </span>
            <span class="text-[11px]">停止</span>
          </a-button>
          <a-button
            v-else
            size="small"
            type="primary"
            class="flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg px-2.5"
            :loading="sending"
            :disabled="!messageInput.trim() || !selectedOption"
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
