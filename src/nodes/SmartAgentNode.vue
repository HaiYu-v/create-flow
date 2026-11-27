<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eraser,
  LoaderCircle,
  MessageSquare,
  Minimize2,
  Plus,
  Send,
  Trash2,
} from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import { useReactNode } from '@/composables/useReactNode'
import { extractBoundToolsForNode } from '@/mappers/workflowMapper'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { renderMarkdown } from '@/utils/markdown'
import type { GraphNodeData } from '@/types/graph'

interface ChatMessageItem {
  id: string
  role: 'user' | 'assistant'
  content: string
  steps?: string[]
  createdAt: number
}

interface ChatSessionItem {
  id: string
  title: string
  summary?: string
  messages: ChatMessageItem[]
  createdAt: number
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

// Inherit shared ReAct behavior (model selector, maxSteps, connectedTools, toolBadgeClass, toolNotes)
const {
  textModelGroups,
  model,
  maxSteps,
  connectedTools,
  toolBadgeClass,
  getToolNote,
  setToolNote,
} = useReactNode(
  () => props.id,
  () => props.data,
  { toolHandles: ['tools'], defaultMaxSteps: 20, preferOnlineModel: true },
)

function applyLivePatches(patches: Array<{ nodeId: string; key: string; value: string }>) {
  for (const p of patches) {
    if (!p?.nodeId || !p.key) continue
    if (p.key === '__PREVIEW_TEXT__') {
      const target = graph.nodes.find((n) => n.id === p.nodeId)
      if (target) {
        target.data.previewText = p.value
        target.data.outputs = {
          ...(target.data.outputs ?? {}),
          JSON: p.value,
          OUT: p.value,
          TEXT: p.value,
        }
        target.data.state = 'done'
        graph.dirty = true
      }
      continue
    }
    graph.updateWidget(p.nodeId, p.key, p.value)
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

// Ensure at least one session exists
watch(
  sessions,
  (list) => {
    if (list.length === 0) {
      const initial = createDefaultSession(1)
      graph.updateWidget(props.id, 'sessionsJson', JSON.stringify([initial]))
      graph.updateWidget(props.id, 'activeSessionId', initial.id)
    }
  },
  { immediate: true },
)

const activeSessionId = computed({
  get: () => {
    const saved = String(props.data.widgets.activeSessionId ?? '')
    if (saved && sessions.value.some((s) => s.id === saved)) return saved
    return sessions.value[0]?.id ?? ''
  },
  set: (v: string) => {
    graph.updateWidget(props.id, 'activeSessionId', v)
  },
})

const activeSession = computed<ChatSessionItem | undefined>(() =>
  sessions.value.find((s) => s.id === activeSessionId.value) ?? sessions.value[0],
)

function persistSessions(next: ChatSessionItem[]) {
  graph.updateWidget(props.id, 'sessionsJson', JSON.stringify(next))
}

function updateActiveSession(updater: (sess: ChatSessionItem) => ChatSessionItem) {
  const curId = activeSessionId.value
  if (!curId) return
  const next = sessions.value.map((s) => (s.id === curId ? updater({ ...s, messages: [...s.messages] }) : s))
  persistSessions(next)
}

function createSession() {
  if (sending.value || compacting.value) return
  const nextSess = createDefaultSession(sessions.value.length + 1)
  persistSessions([...sessions.value, nextSess])
  activeSessionId.value = nextSess.id
  summaryExpanded.value = false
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
  updateActiveSession((s) => ({ ...s, messages: [], summary: undefined }))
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

const inputText = ref('')
const sending = ref(false)
const compacting = ref(false)
const liveLog = ref('')
const summaryExpanded = ref(false)
const expandedSteps = ref<Record<string, boolean>>({})
const copiedMsgId = ref<string | null>(null)
const chatBodyRef = ref<HTMLElement | null>(null)

function scrollToBottom() {
  void nextTick(() => {
    const el = chatBodyRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

function toggleStepTrace(msgId: string) {
  expandedSteps.value = {
    ...expandedSteps.value,
    [msgId]: !expandedSteps.value[msgId],
  }
}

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

async function compactActiveSession() {
  if (sending.value || compacting.value) return
  const cur = activeSession.value
  if (!cur || cur.messages.length === 0) {
    toast.push('info', '当前会话暂无可压缩的聊天记录')
    return
  }
  const chosenModel = model.value.trim()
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

async function sendMessage() {
  const text = inputText.value.trim()
  if (!text || sending.value || compacting.value) return
  const chosenModel = model.value.trim()
  if (!chosenModel) {
    toast.push('warning', '请先选择执行模型')
    return
  }
  const cur = activeSession.value
  if (!cur) return

  const historySnapshot = cur.messages.map((m) => ({ role: m.role, content: m.content }))
  const summarySnapshot = cur.summary
  const userMsg: ChatMessageItem = {
    id: `msg-${Date.now()}-u`,
    role: 'user',
    content: text,
    createdAt: Date.now(),
  }

  // Auto-name session from first user message
  const shouldAutoTitle = cur.messages.length === 0 && /^会话 \d+$/.test(cur.title)
  const autoTitle = text.replace(/\s+/g, ' ').slice(0, 14) + (text.length > 14 ? '…' : '')

  updateActiveSession((s) => ({
    ...s,
    title: shouldAutoTitle ? autoTitle : s.title,
    messages: [...s.messages, userMsg],
  }))

  inputText.value = ''
  sending.value = true
  liveLog.value = '[启动] 智能体思考中…'
  scrollToBottom()

  try {
    const boundTools = extractBoundToolsForNode(graph.nodes, graph.edges, props.id)
    const resp = await fetch(`${settings.normalizedUrl}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nodeId: props.id,
        nodeTitle: props.data.title,
        message: text,
        history: historySnapshot,
        summary: summarySnapshot,
        maxSteps: maxSteps.value,
        boundTools,
        modelConfig: buildModelConfigPayload(chosenModel),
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
            error?: string
          }
          if (ev.type === 'progress' && typeof ev.logText === 'string') {
            liveLog.value = ev.logText
            scrollToBottom()
          } else if (ev.type === 'widget-sync' && Array.isArray(ev.patches)) {
            applyLivePatches(ev.patches)
          } else if (ev.type === 'done') {
            finalReply = ev.reply ?? ''
            finalSteps = Array.isArray(ev.stepsLog) ? ev.stepsLog : []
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

    const assistantMsg: ChatMessageItem = {
      id: `msg-${Date.now()}-a`,
      role: 'assistant',
      content: finalReply || '（已完成）',
      steps: finalSteps.length > 0 ? finalSteps : undefined,
      createdAt: Date.now(),
    }
    updateActiveSession((s) => ({
      ...s,
      messages: [...s.messages, assistantMsg],
    }))
    scrollToBottom()
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    toast.push('error', '智能体对话失败', msg)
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
    scrollToBottom()
  } finally {
    sending.value = false
    liveLog.value = ''
  }
}

function onInputKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    void sendMessage()
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-1.5">
        <!-- 1. 会话管理栏（切换 / 新建 / 压缩 / 清空 / 删除会话） -->
        <div class="flex shrink-0 items-center gap-1">
          <div class="relative min-w-0 flex-1">
            <select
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
            class="nodrag nopan inline-flex h-[24px] shrink-0 items-center gap-0.5 rounded border border-line bg-ui-900 px-1.5 text-[9.5px] text-ui-300 transition hover:border-accent/60 hover:text-accent-hi disabled:opacity-45"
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
            class="nodrag nopan inline-flex h-[24px] shrink-0 items-center gap-0.5 rounded border border-line bg-ui-900 px-1.5 text-[9.5px] text-ui-300 transition hover:border-accent/60 hover:text-accent-hi disabled:opacity-45"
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
            class="nodrag nopan grid size-[24px] shrink-0 place-items-center rounded border border-line bg-ui-900 text-ui-400 transition hover:border-line-strong hover:text-warn disabled:opacity-45"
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
            class="nodrag nopan grid size-[24px] shrink-0 place-items-center rounded border border-line bg-ui-900 text-ui-500 transition hover:border-danger/50 hover:text-danger disabled:opacity-45"
            title="删除当前会话"
            :disabled="sending || compacting"
            @mousedown.stop
            @click.stop="deleteActiveSession"
          >
            <Trash2 :size="10.5" />
          </button>
        </div>

        <!-- 2. 模型 + 最大步数 + 已连入工具 -->
        <div class="grid shrink-0 grid-cols-[minmax(0,1fr)_48px] gap-1">
          <select
            v-model="model"
            class="nodrag nopan field h-[23px] w-full px-1.5 text-[10px]"
            title="执行模型"
            @mousedown.stop
          >
            <option v-if="textModelGroups.length === 0" value="">未配置模型</option>
            <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
              <option v-for="m in group.models" :key="m.id" :value="m.id">
                {{ m.name || m.id }}
              </option>
            </optgroup>
          </select>
          <input
            type="number"
            min="2"
            max="50"
            step="1"
            :value="maxSteps"
            title="ReAct 最大工具调用步数"
            class="nodrag nopan field mono h-[23px] w-full px-1 text-center text-[10px]"
            @mousedown.stop
            @change="maxSteps = Number(($event.target as HTMLInputElement).value)"
          />
        </div>

        <!-- 已连接工具列表（支持为每个工具添加使用备注） -->
        <ReactToolList
          :tools="connectedTools"
          :tool-badge-class="toolBadgeClass"
          :get-tool-note="getToolNote"
          :set-tool-note="setToolNote"
        />

        <!-- 3. 对话消息流 -->
        <div
          ref="chatBodyRef"
          class="nodrag nopan flex flex-col gap-2 overflow-y-auto rounded-lg border border-line bg-ui-950/90 p-2"
          :class="data.height ? 'min-h-[160px] flex-1' : 'h-[260px]'"
          @mousedown.stop
          @wheel.stop
        >
          <!-- 已压缩历史摘要折叠条 -->
          <div
            v-if="activeSession?.summary"
            class="shrink-0 rounded-md border border-accent/30 bg-accent/[0.07] px-2 py-1 text-[9.5px]"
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
            <div
              v-if="summaryExpanded"
              class="chat-md mt-1.5 border-t border-accent/20 pt-1.5 text-[10px] leading-relaxed text-ui-300"
              v-html="renderMarkdown(activeSession.summary)"
            />
          </div>

          <!-- 空状态 -->
          <div
            v-if="!activeSession?.messages.length && !sending"
            class="grid flex-1 place-items-center py-6 text-center text-[10px] text-ui-500"
          >
            <div class="flex flex-col items-center gap-1">
              <MessageSquare :size="18" class="text-ui-600" />
              <div>在下方输入消息开始对话</div>
              <div class="text-[9px] text-ui-600">每次发送都会触发一次完整的 ReAct 工具循环</div>
            </div>
          </div>

          <!-- 消息气泡 -->
          <div
            v-for="msg in activeSession?.messages ?? []"
            :key="msg.id"
            class="flex shrink-0 flex-col gap-1"
            :class="msg.role === 'user' ? 'items-end' : 'items-start'"
          >
            <!-- 可折叠的 ReAct 工具执行过程 -->
            <div
              v-if="msg.role === 'assistant' && msg.steps && msg.steps.length > 0"
              class="max-w-[95%] rounded border border-line/80 bg-ui-900/60 px-2 py-0.5 text-[9px] text-ui-400"
            >
              <button
                type="button"
                class="flex items-center gap-1 transition hover:text-ui-200"
                @click.stop="toggleStepTrace(msg.id)"
              >
                <ChevronDown v-if="expandedSteps[msg.id]" :size="10" />
                <ChevronRight v-else :size="10" />
                <Bot :size="9" class="text-accent-hi" />
                <span>ReAct 执行过程（{{ msg.steps.length }} 条记录）</span>
              </button>
              <pre
                v-if="expandedSteps[msg.id]"
                class="mono mt-1 max-h-[120px] overflow-auto whitespace-pre-wrap break-all border-t border-line/60 pt-1 text-[8.5px] leading-relaxed text-ui-400"
              >{{ msg.steps.join('\n') }}</pre>
            </div>

            <!-- 气泡主体 -->
            <div
              class="group/msg relative max-w-[92%] select-text rounded-xl border px-2.5 py-1.5 text-[10.5px] leading-relaxed"
              :class="
                msg.role === 'user'
                  ? 'border-accent/35 bg-accent/15 text-ui-100'
                  : 'border-line bg-ui-900/85 text-ui-200'
              "
            >
              <div
                v-if="msg.role === 'assistant'"
                class="chat-md break-words"
                v-html="renderMarkdown(msg.content)"
              />
              <div v-else class="whitespace-pre-wrap break-words">{{ msg.content }}</div>

              <button
                type="button"
                class="absolute -right-1 -top-1 grid size-4 place-items-center rounded border border-line bg-ui-900 text-ui-400 opacity-0 shadow-xs transition hover:text-ui-100 group-hover/msg:opacity-100"
                title="复制消息"
                @click.stop="copyMessage(msg)"
              >
                <Check v-if="copiedMsgId === msg.id" :size="8.5" class="text-emerald-400" />
                <Copy v-else :size="8.5" />
              </button>
            </div>
          </div>

          <!-- 实时执行中的 ReAct 过程 -->
          <div
            v-if="sending"
            class="flex shrink-0 flex-col items-start gap-1"
          >
            <div class="w-full rounded-xl border border-accent/30 bg-ui-900/85 px-2.5 py-2">
              <div class="mb-1 flex items-center gap-1.5 text-[9.5px] font-medium text-accent-hi">
                <LoaderCircle :size="10.5" class="animate-spin-slow" />
                <span>ReAct 循环执行中…</span>
              </div>
              <pre class="mono m-0 max-h-[120px] overflow-auto whitespace-pre-wrap break-all text-[9px] leading-relaxed text-ui-400">{{ liveLog }}</pre>
            </div>
          </div>
        </div>

        <!-- 4. 底部输入框 -->
        <div class="nodrag nopan flex shrink-0 items-end gap-1.5" @mousedown.stop>
          <textarea
            v-model="inputText"
            rows="2"
            :disabled="sending || compacting"
            placeholder="输入消息，Enter 发送（Shift+Enter 换行）…"
            class="field field-compact !h-auto min-h-[42px] max-h-[100px] min-w-0 flex-1 resize-none px-2 py-1.5 text-[10.5px] leading-[1.45]"
            @keydown="onInputKeydown"
            @wheel.stop
          />
          <button
            type="button"
            class="btn btn-primary h-[42px] shrink-0 px-2.5 text-[10.5px]"
            :disabled="sending || compacting || !inputText.trim()"
            title="发送并触发 ReAct 循环"
            @click.stop="sendMessage"
          >
            <LoaderCircle v-if="sending" :size="12" class="animate-spin-slow" />
            <Send v-else :size="12" />
          </button>
        </div>
      </div>
    </template>
  </BaseNode>
</template>

<style scoped>
.chat-md :deep(h1),
.chat-md :deep(h2),
.chat-md :deep(h3) {
  margin: 4px 0 2px;
  font-weight: 600;
  color: var(--color-ui-100);
}
.chat-md :deep(p) { margin: 2px 0; }
.chat-md :deep(p:first-child) { margin-top: 0; }
.chat-md :deep(p:last-child) { margin-bottom: 0; }
.chat-md :deep(ul),
.chat-md :deep(ol) {
  margin: 3px 0;
  padding-left: 16px;
}
.chat-md :deep(ul) { list-style: disc; }
.chat-md :deep(ol) { list-style: decimal; }
.chat-md :deep(code) {
  font-family: var(--font-mono);
  font-size: 9.5px;
  background: var(--overlay-soft);
  padding: 0 3px;
  border-radius: 3px;
}
.chat-md :deep(pre) {
  margin: 4px 0;
  padding: 6px;
  border-radius: 6px;
  background: var(--color-ui-950);
  overflow-x: auto;
}
</style>
