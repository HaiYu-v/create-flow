<script setup lang="ts">
import { reactive, ref } from 'vue'
import {
  AlertCircle,
  ArrowDown,
  Bot,
  Brain,
  Check,
  CheckCircle2,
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
  Wrench,
  X,
} from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import AgentQuestionCard from '@/components/AgentQuestionCard.vue'
import { resolveToolDisplay } from '@/data/agentToolCatalog'
import { useSettingsStore } from '@/stores/useSettingsStore'
import {
  useAgentChat,
  type ChatAttachmentItem,
  type ChatMessageItem,
  type ChatMessageVersion,
  type ChatSessionItem,
} from '@/composables/useAgentChat'
import type { GraphNodeData } from '@/types/graph'

export type { ChatAttachmentItem, ChatMessageItem, ChatMessageVersion, ChatSessionItem }

const props = withDefaults(
  defineProps<{
    nodeId: string
    nodeTitle: string
    data: GraphNodeData
    model: string
    maxSteps?: number
    compact?: boolean
    flat?: boolean
    placeholder?: string
    emptyTitle?: string
    emptySub?: string
    extraPayload?: () => Record<string, unknown>
  }>(),
  {
    compact: false,
    flat: false,
    placeholder: '输入消息，Enter 发送（Shift+Enter 换行，支持粘贴/拖入图片或文件）…',
    emptyTitle: '在下方输入消息开始对话',
    emptySub: '每次发送都会触发一次完整的 ReAct 工具循环',
  },
)

const settings = useSettingsStore()

const USER_VIDEO_URL_RE =
  /((?:https?:\/\/[^\s"'<>`]+)?\/api\/media\/vid-[a-z0-9_-]+(?:\.[a-z0-9]+)?|https?:\/\/[^\s"'<>`]+\.(?:mp4|webm|mov|m4v|ogv)(?:[?#][^\s"'<>`]*)?)/gi

function extractUserVideoUrls(text: string): string[] {
  if (!text) return []
  const base = settings.normalizedUrl.replace(/\/+$/, '')
  const out: string[] = []
  for (const m of text.matchAll(USER_VIDEO_URL_RE)) {
    const raw = (m[1] ?? '').trim()
    if (!raw) continue
    const resolved = raw.startsWith('/api/') && base ? `${base}${raw}` : raw
    if (!out.includes(resolved)) out.push(resolved)
  }
  return out
}

function isVideoAttachment(att: { mime?: string; name?: string }): boolean {
  return Boolean(
    att.mime?.toLowerCase().startsWith('video/') ||
      /\.(?:mp4|webm|mov|m4v|ogv)$/i.test(att.name ?? ''),
  )
}

const {
  sessions,
  activeSessionId,
  activeSession,
  inputText,
  renamingSession,
  renameDraft,
  sending,
  compacting,
  queuedMessages,
  removeQueuedMessage,
  liveStepRows,
  liveToolCalls,
  liveReasoning,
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
} = useAgentChat(props)

const expandedReasoning = reactive<Record<string, boolean>>({})
const liveReasoningExpanded = ref(true)

function toggleReasoning(msgId: string) {
  expandedReasoning[msgId] = !expandedReasoning[msgId]
}

function formatToolDuration(startedAt: number, endedAt?: number): string {
  if (!endedAt || endedAt < startedAt) return ''
  const ms = endedAt - startedAt
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

const TOOL_ARG_SUMMARY_KEYS = [
  'summary',
  'message',
  'command',
  'query',
  'path',
  'file_path',
  'pattern',
  'url',
  'prompt',
  'title',
  'scriptName',
  'content',
  'code',
]

function summarizeToolCall(tc: { toolName: string; args?: string }): string {
  const raw = (tc.args ?? '').trim()
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>
      for (const k of TOOL_ARG_SUMMARY_KEYS) {
        const val = obj[k]
        if (typeof val === 'string' && val.trim()) {
          const clean = val.trim().replace(/\s+/g, ' ')
          return clean.length > 64 ? `${clean.slice(0, 64)}…` : clean
        }
      }
      for (const val of Object.values(obj)) {
        if (typeof val === 'string' && val.trim()) {
          const clean = val.trim().replace(/\s+/g, ' ')
          return clean.length > 64 ? `${clean.slice(0, 64)}…` : clean
        }
      }
    }
  } catch {
    const clean = raw.replace(/\s+/g, ' ')
    return clean.length > 64 ? `${clean.slice(0, 64)}…` : clean
  }
  return ''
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
      <div class="relative min-w-0 flex-1 max-w-[var(--node-select-max,100%)]">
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
        <a-select
          v-else
          v-model:value="activeSessionId"
          :disabled="sending || compacting"
          size="small"
          :popup-match-select-width="false"
          :options="sessions.map((s) => ({ label: `${s.title}（${s.messages.length}条）`, value: s.id }))"
          class="nodrag nopan w-full"
          @mousedown.stop
        />
      </div>

      <button
        type="button"
        class="nodrag nopan ml-auto flex size-[24px] shrink-0 items-center justify-center rounded bg-[var(--overlay-soft)] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-45"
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
    <!-- 聊天记录区（有最小高度兜底，节点未手动拉高时不会被 flex 压成 0；消息增多时内部滚动） -->
    <div
      class="relative flex-1"
      :class="compact ? 'min-h-[168px]' : data.height ? 'min-h-[160px]' : 'min-h-[200px]'"
    >
      <div
        :ref="(el) => { chatBodyRef = el as HTMLElement | null }"
        class="nodrag nopan absolute inset-0 flex flex-col gap-2 overflow-y-auto"
        :class="flat ? 'p-1' : 'rounded-lg bg-ui-950/90 p-2'"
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
          <!-- 历史消息思考链（默认折叠，点击展开查看完整推理过程） -->
          <div
            v-if="msg.role === 'assistant' && msg.reasoning"
            class="w-full max-w-[95%] rounded-lg bg-violet-500/10 px-2 py-1 text-[9px] text-violet-200/90"
          >
            <button
              type="button"
              class="flex w-full items-center gap-1 transition hover:text-violet-100"
              @click.stop="toggleReasoning(msg.id)"
            >
              <span class="flex items-center justify-center">
                <ChevronDown v-if="expandedReasoning[msg.id]" :size="10" />
                <ChevronRight v-else :size="10" />
              </span>
              <span class="flex items-center justify-center">
                <Brain :size="9.5" class="text-violet-300" />
              </span>
              <span>思考过程（{{ msg.reasoning.length }} 字）</span>
            </button>
            <div
              v-if="expandedReasoning[msg.id]"
              data-step-scroll
              class="mt-1.5 max-h-[200px] overflow-y-auto whitespace-pre-wrap break-words rounded bg-ui-950/60 px-2 py-1.5 text-[9.5px] leading-relaxed text-ui-300 select-text"
            >{{ msg.reasoning }}</div>
          </div>

          <!-- 结构化可折叠的工具调用与 ReAct 执行步骤 -->
          <div
            v-if="
              msg.role === 'assistant' &&
                ((msg.toolCalls && msg.toolCalls.length > 0) || (msg.steps && msg.steps.length > 0))
            "
            class="w-full max-w-[95%] rounded-lg bg-ui-900/70 px-2 py-1 text-[9px] text-ui-400"
          >
            <button
              type="button"
              class="flex w-full items-center gap-1 transition hover:text-ui-200"
              @click.stop="toggleStepTrace(msg.id)"
            >
              <span class="flex items-center justify-center">
                <ChevronDown v-if="expandedSteps[msg.id] !== false" :size="10" />
                <ChevronRight v-else :size="10" />
              </span>
              <span class="flex items-center justify-center">
                <Wrench v-if="msg.toolCalls?.length" :size="9.5" class="text-accent-hi" />
                <Bot v-else :size="9.5" class="text-accent-hi" />
              </span>
              <span v-if="msg.toolCalls?.length">
                工具调用（{{ msg.toolCalls.length }} 次）
              </span>
              <span v-else>ReAct 执行过程（{{ msg.steps?.length ?? 0 }} 步）</span>
            </button>

            <div
              v-if="expandedSteps[msg.id] !== false"
              data-step-scroll
              class="mt-1.5 flex max-h-[260px] flex-col gap-1 overflow-y-auto"
            >
              <!-- 统一工具调用列表：工具 · 具体工具 · 简短描述（点击展开详情） -->
              <div
                v-for="(tc, tIdx) in msg.toolCalls ?? []"
                :key="`${msg.id}-tc-${tc.id}-${tIdx}`"
                class="rounded-lg bg-[var(--overlay-faint)] px-2 py-1 transition hover:bg-[var(--overlay-soft)]"
              >
                <button
                  type="button"
                  class="flex w-full items-center gap-1.5 text-left transition hover:text-ui-100"
                  @click.stop="toggleToolCallDetail(`${msg.id}:${tc.id}:${tIdx}`)"
                >
                  <span class="flex shrink-0 items-center justify-center">
                    <LoaderCircle
                      v-if="tc.status === 'running'"
                      :size="10"
                      class="animate-spin-slow text-accent-hi"
                    />
                    <AlertCircle
                      v-else-if="tc.status === 'error'"
                      :size="10"
                      class="text-danger"
                    />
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
                  <span
                    v-if="summarizeToolCall(tc)"
                    class="min-w-0 flex-1 truncate text-ui-400"
                    :title="summarizeToolCall(tc)"
                  >
                    {{ summarizeToolCall(tc) }}
                  </span>
                  <span
                    v-if="formatToolDuration(tc.startedAt, tc.endedAt)"
                    class="mono ml-auto shrink-0 text-[8.5px] text-ui-500"
                  >
                    {{ formatToolDuration(tc.startedAt, tc.endedAt) }}
                  </span>
                  <span
                    class="flex shrink-0 items-center justify-center text-ui-500"
                    :class="!formatToolDuration(tc.startedAt, tc.endedAt) ? 'ml-auto' : ''"
                  >
                    <ChevronDown
                      v-if="expandedToolCalls[`${msg.id}:${tc.id}:${tIdx}`]"
                      :size="10"
                    />
                    <ChevronRight v-else :size="10" />
                  </span>
                </button>

                <!-- 展开：工具入参与执行结果 -->
                <div
                  v-if="expandedToolCalls[`${msg.id}:${tc.id}:${tIdx}`]"
                  class="mt-1.5 flex flex-col gap-1.5 select-text"
                >
                  <div v-if="tc.args" class="flex flex-col gap-0.5">
                    <div class="flex items-center justify-between text-[8.5px] text-ui-500">
                      <span>参数</span>
                      <button
                        type="button"
                        class="flex items-center justify-center gap-0.5 rounded px-1 py-[1px] hover:bg-[var(--overlay-hover)] hover:text-ui-200"
                        @click.stop="copyToolText(tc.args, `${msg.id}:${tc.id}:${tIdx}:args`)"
                      >
                        <Check
                          v-if="copiedToolKey === `${msg.id}:${tc.id}:${tIdx}:args`"
                          :size="8.5"
                          class="text-success"
                        />
                        <Copy v-else :size="8.5" />
                      </button>
                    </div>
                    <pre
                      class="mono max-h-[120px] overflow-auto whitespace-pre-wrap break-all rounded bg-ui-900/90 px-1.5 py-1 text-[8.5px] leading-snug text-ui-300"
                    >{{ tc.args }}</pre>
                  </div>

                  <div class="flex flex-col gap-0.5">
                    <div class="flex items-center justify-between text-[8.5px] text-ui-500">
                      <span :class="tc.status === 'error' ? 'text-danger' : ''">结果</span>
                      <button
                        v-if="tc.result"
                        type="button"
                        class="flex items-center justify-center gap-0.5 rounded px-1 py-[1px] hover:bg-[var(--overlay-hover)] hover:text-ui-200"
                        @click.stop="copyToolText(tc.result, `${msg.id}:${tc.id}:${tIdx}:res`)"
                      >
                        <Check
                          v-if="copiedToolKey === `${msg.id}:${tc.id}:${tIdx}:res`"
                          :size="8.5"
                          class="text-success"
                        />
                        <Copy v-else :size="8.5" />
                      </button>
                    </div>
                    <pre
                      v-if="tc.result"
                      class="mono max-h-[180px] overflow-auto whitespace-pre-wrap break-all rounded bg-ui-900/90 px-1.5 py-1 text-[8.5px] leading-snug"
                      :class="tc.status === 'error' ? 'text-danger' : 'text-ui-200'"
                    >{{ tc.result }}</pre>
                    <div v-else class="text-[8.5px] text-ui-500">
                      {{ tc.status === 'running' ? '执行中…' : '（无返回内容）' }}
                    </div>
                  </div>
                </div>
              </div>

              <!-- 无工具调用时回退展示步骤日志 -->
              <template v-if="!(msg.toolCalls && msg.toolCalls.length > 0)">
                <div
                  v-for="(sLine, sIdx) in msg.steps ?? []"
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
              </template>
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

          <!-- 气泡主体（无实际正文与附件时不渲染空气泡） -->
          <div
            v-else-if="msg.role === 'user' || msg.content.trim() || (msg.attachments && msg.attachments.length > 0)"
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
              <template v-for="(att, aIdx) in msg.attachments" :key="aIdx">
                <video
                  v-if="isVideoAttachment(att) && att.dataUrl"
                  :src="att.dataUrl"
                  controls
                  preload="metadata"
                  playsinline
                  class="nodrag nopan max-h-[180px] w-full rounded-lg bg-black object-contain"
                  @mousedown.stop
                />
                <div
                  v-else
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
              </template>
            </div>

            <MarkdownRenderer v-if="msg.role === 'assistant'" :source="msg.content" />
            <template v-else>
              <div class="whitespace-pre-wrap break-words">{{ msg.content }}</div>
              <!-- 用户消息中视频链接直接内联预览 -->
              <div v-if="extractUserVideoUrls(msg.content).length" class="mt-1.5 flex flex-col gap-1.5">
                <video
                  v-for="(vUrl, vIdx) in extractUserVideoUrls(msg.content)"
                  :key="vIdx"
                  :src="vUrl"
                  controls
                  preload="metadata"
                  playsinline
                  class="nodrag nopan max-h-[220px] w-full rounded-lg bg-black object-contain"
                  @mousedown.stop
                />
              </div>
            </template>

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

        <!-- 实时执行中的结构化 ReAct 过程与工具调用 -->
        <div v-if="sending || liveToolCalls.length > 0 || Boolean(liveReasoning)" class="flex shrink-0 flex-col items-start gap-1">
          <div class="w-full rounded-xl bg-ui-900/90 px-2.5 py-2">
            <div class="mb-1.5 flex items-center gap-1.5 text-[9.5px] font-medium text-accent-hi">
              <span class="flex items-center justify-center">
                <LoaderCircle :size="10.5" class="animate-spin-slow" />
              </span>
              <span>
                {{
                  liveToolCalls.length > 0
                    ? `执行中（已调用 ${liveToolCalls.length} 个工具）…`
                    : liveReasoning
                      ? '思考中…'
                      : 'ReAct 循环执行中…'
                }}
              </span>
            </div>

            <!-- 实时思考链流式展示 -->
            <div
              v-if="liveReasoning"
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
                <span>思考过程（{{ liveReasoning.length }} 字）</span>
              </button>
              <div
                v-if="liveReasoningExpanded"
                data-step-scroll
                class="mt-1 max-h-[160px] overflow-y-auto whitespace-pre-wrap break-words rounded bg-ui-950/60 px-2 py-1 text-[9.5px] leading-relaxed text-ui-300 select-text"
              >{{ liveReasoning }}</div>
            </div>

            <!-- 实时统一工具调用列表 -->
            <div
              v-if="liveToolCalls.length > 0"
              data-step-scroll
              class="flex max-h-[200px] flex-col gap-1 overflow-y-auto"
            >
              <div
                v-for="(tc, tIdx) in liveToolCalls"
                :key="`live-tc-${tc.id}-${tIdx}`"
                class="rounded-lg bg-[var(--overlay-faint)] px-2 py-1 text-[9px] transition hover:bg-[var(--overlay-soft)]"
              >
                <button
                  type="button"
                  class="flex w-full items-center gap-1.5 text-left transition hover:text-ui-100"
                  @click.stop="toggleToolCallDetail(`live:${tc.id}:${tIdx}`)"
                >
                  <span class="flex shrink-0 items-center justify-center">
                    <LoaderCircle
                      v-if="tc.status === 'running'"
                      :size="10"
                      class="animate-spin-slow text-accent-hi"
                    />
                    <AlertCircle
                      v-else-if="tc.status === 'error'"
                      :size="10"
                      class="text-danger"
                    />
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
                  <span
                    v-if="summarizeToolCall(tc)"
                    class="min-w-0 flex-1 truncate text-ui-400"
                    :title="summarizeToolCall(tc)"
                  >
                    {{ summarizeToolCall(tc) }}
                  </span>
                  <span
                    v-if="formatToolDuration(tc.startedAt, tc.endedAt)"
                    class="mono ml-auto shrink-0 text-[8.5px] text-ui-500"
                  >
                    {{ formatToolDuration(tc.startedAt, tc.endedAt) }}
                  </span>
                  <span
                    class="flex shrink-0 items-center justify-center text-ui-500"
                    :class="!formatToolDuration(tc.startedAt, tc.endedAt) ? 'ml-auto' : ''"
                  >
                    <ChevronDown v-if="expandedToolCalls[`live:${tc.id}:${tIdx}`]" :size="10" />
                    <ChevronRight v-else :size="10" />
                  </span>
                </button>
                <div
                  v-if="expandedToolCalls[`live:${tc.id}:${tIdx}`]"
                  class="mt-1.5 flex flex-col gap-1 select-text"
                >
                  <pre
                    v-if="tc.args"
                    class="mono max-h-[100px] overflow-auto whitespace-pre-wrap break-all rounded bg-ui-900/90 px-1.5 py-1 text-[8.5px] leading-snug text-ui-300"
                  >{{ tc.args }}</pre>
                  <pre
                    v-if="tc.result"
                    class="mono max-h-[140px] overflow-auto whitespace-pre-wrap break-all rounded bg-ui-900/90 px-1.5 py-1 text-[8.5px] leading-snug"
                    :class="tc.status === 'error' ? 'text-danger' : 'text-ui-200'"
                  >{{ tc.result }}</pre>
                </div>
              </div>
            </div>

            <!-- 尚无工具调用时回退展示步骤日志 -->
            <div v-else-if="liveStepRows.length > 0" data-step-scroll class="flex max-h-[100px] flex-col gap-1 overflow-y-auto">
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

    <!-- 待发送消息队列条（上一条发完后按顺序自动发送） -->
    <div
      v-if="queuedMessages.length > 0"
      class="nodrag nopan flex shrink-0 flex-col gap-1 rounded-lg bg-ui-950/75 px-2 py-1 text-[9.5px]"
      @mousedown.stop
      @wheel.stop
    >
      <div class="flex items-center justify-between text-[9px] text-ui-400">
        <span>待发送队列（{{ queuedMessages.length }}）· 上一条完成后自动发送</span>
      </div>
      <div class="flex max-h-[56px] flex-col gap-0.5 overflow-y-auto">
        <div
          v-for="(q, idx) in queuedMessages"
          :key="q.id"
          class="flex items-center gap-1.5 rounded bg-ui-900/75 px-1.5 py-0.5 text-ui-200"
        >
          <span class="mono shrink-0 text-[8.5px] text-ui-500">#{{ idx + 1 }}</span>
          <span class="min-w-0 flex-1 truncate">
            {{ q.content || `（${q.attachments?.length ?? 0} 个附件）` }}
          </span>
          <button
            type="button"
            class="flex size-3.5 shrink-0 items-center justify-center rounded text-ui-500 hover:bg-danger/20 hover:text-danger"
            title="移除该排队消息"
            @click.stop="removeQueuedMessage(q.id)"
          >
            <X :size="9" />
          </button>
        </div>
      </div>
    </div>

    <!-- 底部：附件按钮 + 输入框 + 发送/排队/停止按钮 -->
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
        :disabled="compacting"
        @click.stop="fileInputRef?.click()"
      >
        <Paperclip :size="12" />
      </button>

      <textarea
        v-model="inputText"
        :rows="compact ? 1 : 2"
        :disabled="compacting"
        :placeholder="sending ? '上一条回复中，回车可加入待发送队列…' : placeholder"
        class="field field-compact h-auto min-w-0 flex-1 resize-none px-2 py-1.5 text-[10.5px] leading-[1.45]"
        :class="compact ? 'min-h-[32px] max-h-[72px]' : 'min-h-[42px] max-h-[100px]'"
        @keydown="onInputKeydown"
        @paste="onPaste"
        @wheel.stop
      />

      <button
        v-if="sending || data.state === 'running'"
        type="button"
        class="btn btn-primary flex shrink-0 items-center justify-center px-2 text-[10.5px]"
        :class="compact ? 'h-[32px]' : 'h-[42px]'"
        :disabled="compacting || (!inputText.trim() && draftAttachments.length === 0)"
        title="加入待发送队列（等上一条回复完自动发出）"
        @click.stop="sendMessage"
      >
        <Send :size="11.5" />
      </button>
      <button
        v-if="sending || data.state === 'running'"
        type="button"
        class="flex shrink-0 items-center justify-center rounded-md bg-danger/85 px-2.5 text-[10.5px] text-white transition hover:bg-danger"
        :class="compact ? 'h-[32px]' : 'h-[42px]'"
        title="停止生成并清空队列"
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
