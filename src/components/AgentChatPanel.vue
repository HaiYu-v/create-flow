<script setup lang="ts">
import { computed } from 'vue'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eraser,
  FileText,
  Image as ImageIcon,
  Minimize2,
  Paperclip,
  Pencil,
  Play,
  Plus,
  RotateCw,
  Send,
  Square,
  Trash2,
  X,
} from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import AgentQuestionCard from '@/components/AgentQuestionCard.vue'
import AgentChatHistoryList, { type SharedChatRecord } from '@/components/AgentChatHistoryList.vue'
import ModelEffortPicker from '@/components/common/ModelEffortPicker.vue'
import { useGraphStore } from '@/stores/useGraphStore'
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
    modelWidgetKey?: string
    allowEmptyModelLabel?: string
    showModelPicker?: boolean
    maxSteps?: number
    compact?: boolean
    flat?: boolean
    /** 无会话模式（如 ReAct）：隐藏会话管理栏，每次发消息自动删除旧会话并新建会话 */
    stateless?: boolean
    placeholder?: string
    emptyTitle?: string
    emptySub?: string
    extraPayload?: () => Record<string, unknown>
  }>(),
  {
    modelWidgetKey: 'model',
    allowEmptyModelLabel: '',
    showModelPicker: true,
    compact: false,
    flat: false,
    stateless: false,
    placeholder: '输入消息，Enter 发送（Shift+Enter 换行，支持粘贴/拖入图片或文件）…',
    emptyTitle: '在下方输入消息开始对话',
    emptySub: '每次发送都会触发一次完整的 ReAct 工具循环',
  },
)

const graph = useGraphStore()
const settings = useSettingsStore()

const currentModel = computed({
  get: () => props.model,
  set: (v: string) => graph.updateWidget(props.nodeId, props.modelWidgetKey, v),
})

const reasoningEffort = computed({
  get: () => String(props.data.widgets?.reasoningEffort ?? ''),
  set: (v: string) => graph.updateWidget(props.nodeId, 'reasoningEffort', v),
})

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
  queuePaused,
  editingQueuedId,
  editingQueuedText,
  removeQueuedMessage,
  startEditQueuedMessage,
  cancelEditQueuedMessage,
  saveEditQueuedMessage,
  resumeMessageQueue,
  liveStepRows,
  liveToolCalls,
  liveReasoning,
  liveTraceTimeline,
  summaryExpanded,
  copiedMsgId,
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

const sharedChatRecords = computed<SharedChatRecord[]>(() =>
  (activeSession.value?.messages ?? []).map((msg) => ({
    id: msg.id,
    role: msg.role,
    content: msg.content,
    source: msg.source,
    reasoning: msg.reasoning,
    toolCalls: msg.toolCalls,
    traceTimeline: msg.traceTimeline,
    steps: msg.steps,
    hasAttachments: Boolean(msg.attachments && msg.attachments.length > 0),
    raw: msg,
  })),
)

function asRawMsg(item: SharedChatRecord): ChatMessageItem {
  return item.raw as ChatMessageItem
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

    <!-- 顶部：会话管理栏（切换 / 重命名 / 新建 / 压缩 / 清空 / 删除；无会话模式下隐藏） -->
    <div v-if="!stateless" class="flex shrink-0 items-center gap-1">
      <div class="relative min-w-0 flex-1 max-w-[var(--node-select-max,100%)]">
        <a-input
          v-if="renamingSession"
          v-model:value="renameDraft"
          size="small"
          class="nodrag nopan w-full text-[10px]"
          placeholder="输入会话名称…"
          @mousedown.stop
          @press-enter="commitRenameSession"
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

    <!-- 中部：统一复用 AgentChatHistoryList（智能体 / ReAct / Cli端共用同一聊天记录组件） -->
    <div
      class="relative flex min-h-0 flex-1 flex-col"
      :class="compact ? 'min-h-[168px]' : data.height ? 'min-h-[160px]' : 'h-[200px] min-h-[200px]'"
    >
      <AgentChatHistoryList
        :messages="sharedChatRecords"
        :running="sending"
        :live-reasoning="liveReasoning"
        :live-tool-calls="liveToolCalls"
        :live-trace-timeline="liveTraceTimeline"
        :empty-title="emptyTitle"
        :empty-sub="emptySub"
        :flat="flat"
        :editing-id="editingMsgId"
        running-label="思考与执行中…"
      >
        <!-- 已压缩历史摘要折叠条 -->
        <template #top>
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
        </template>

        <!-- 用户消息内联编辑态 -->
        <template #message-editor="{ index }">
          <div class="w-[92%] space-y-1.5 rounded-xl bg-ui-900 p-2">
            <a-textarea
              v-model:value="editingMsgText"
              :rows="2"
              size="small"
              class="w-full text-[10.5px] leading-relaxed"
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

        <!-- 气泡头部：上游/记忆标识 + 附件预览 -->
        <template #bubble-top="{ item }">
          <div
            v-if="asRawMsg(item).source === 'memory'"
            class="mb-1 inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-medium text-amber-300"
          >
            <span>记忆</span>
          </div>
          <div
            v-else-if="asRawMsg(item).source === 'upstream'"
            class="mb-1 inline-flex items-center gap-1 rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-medium text-sky-300"
          >
            <span>上游输入</span>
          </div>

          <div v-if="asRawMsg(item).attachments?.length" class="mb-1.5 flex flex-wrap gap-1.5">
            <template v-for="(att, aIdx) in asRawMsg(item).attachments" :key="aIdx">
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
        </template>

        <!-- 气泡底部：用户视频内联预览 + 交互式提问卡片 -->
        <template #bubble-bottom="{ item }">
          <div
            v-if="asRawMsg(item).role === 'user' && extractUserVideoUrls(asRawMsg(item).content).length"
            class="mt-1.5 flex flex-col gap-1.5"
          >
            <video
              v-for="(vUrl, vIdx) in extractUserVideoUrls(asRawMsg(item).content)"
              :key="vIdx"
              :src="vUrl"
              controls
              preload="metadata"
              playsinline
              class="nodrag nopan max-h-[220px] w-full rounded-lg bg-black object-contain"
              @mousedown.stop
            />
          </div>

          <AgentQuestionCard
            v-if="asRawMsg(item).role === 'assistant' && asRawMsg(item).questionCard"
            :card="asRawMsg(item).questionCard!"
            :disabled="sending || compacting"
            @submit="(p) => onAnswerQuestionCard(asRawMsg(item).id, p)"
          />
        </template>

        <!-- 气泡下方操作栏（分支切换 + 复制 + 编辑/重新生成） -->
        <template #message-after="{ item, index }">
          <div
            v-if="editingMsgId !== asRawMsg(item).id"
            class="flex items-center gap-1 px-0.5 text-[9px] text-ui-500"
            :class="getVersionInfo(asRawMsg(item)).total > 1 ? 'opacity-100' : 'opacity-0 transition group-hover/msg:opacity-100'"
          >
            <div
              v-if="getVersionInfo(asRawMsg(item)).total > 1"
              class="inline-flex items-center gap-0.5 rounded bg-ui-900/80 px-1 py-[1px] text-ui-300"
            >
              <button
                type="button"
                class="flex size-3.5 items-center justify-center rounded hover:bg-[var(--overlay-hover)] disabled:opacity-35"
                :disabled="getVersionInfo(asRawMsg(item)).index <= 0 || sending"
                @click.stop="switchMessageVersion(asRawMsg(item).id, -1)"
              >
                <ChevronLeft :size="9" />
              </button>
              <span class="mono px-0.5 text-[8.5px]">
                {{ getVersionInfo(asRawMsg(item)).index + 1 }}/{{ getVersionInfo(asRawMsg(item)).total }}
              </span>
              <button
                type="button"
                class="flex size-3.5 items-center justify-center rounded hover:bg-[var(--overlay-hover)] disabled:opacity-35"
                :disabled="getVersionInfo(asRawMsg(item)).index >= getVersionInfo(asRawMsg(item)).total - 1 || sending"
                @click.stop="switchMessageVersion(asRawMsg(item).id, 1)"
              >
                <ChevronRight :size="9" />
              </button>
            </div>

            <button
              type="button"
              class="flex size-4 items-center justify-center rounded hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              title="复制消息"
              @click.stop="copyMessage(asRawMsg(item))"
            >
              <Check v-if="copiedMsgId === asRawMsg(item).id" :size="9" class="text-emerald-400" />
              <Copy v-else :size="9" />
            </button>

            <button
              v-if="asRawMsg(item).role === 'user'"
              type="button"
              class="flex size-4 items-center justify-center rounded hover:bg-[var(--overlay-hover)] hover:text-accent-hi disabled:opacity-35"
              title="编辑并重新发送"
              :disabled="sending || compacting"
              @click.stop="startEditMessage(asRawMsg(item))"
            >
              <Pencil :size="9" />
            </button>

            <button
              v-if="asRawMsg(item).role === 'assistant'"
              type="button"
              class="flex size-4 items-center justify-center rounded hover:bg-[var(--overlay-hover)] hover:text-accent-hi disabled:opacity-35"
              title="重新生成回复（保留为新分支）"
              :disabled="sending || compacting"
              @click.stop="regenerateAssistant(index)"
            >
              <RotateCw :size="9" />
            </button>
          </div>
        </template>

        <!-- 尚无思维链和工具调用时的实时步骤回退 -->
        <template #live-fallback>
          <div v-if="liveStepRows.length > 0" data-step-scroll class="mt-1 flex max-h-[100px] flex-col gap-1 overflow-y-auto">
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
        </template>
      </AgentChatHistoryList>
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

    <!-- 待发送消息队列条（支持编辑、删除与暂停后继续发送） -->
    <div
      v-if="queuedMessages.length > 0"
      class="nodrag nopan flex shrink-0 flex-col gap-1 rounded-lg bg-ui-950/75 px-2 py-1 text-[9.5px]"
      @mousedown.stop
      @wheel.stop
    >
      <div class="flex items-center justify-between gap-1.5 text-[9px] text-ui-400">
        <span>
          待发送队列（{{ queuedMessages.length }}）· {{ queuePaused && !sending ? '已暂停' : '上一条完成后自动发送' }}
        </span>
        <button
          v-if="queuePaused && !sending && !compacting"
          type="button"
          class="inline-flex items-center justify-center gap-0.5 rounded bg-accent/20 px-1.5 py-0.5 text-[9px] font-medium text-accent-hi transition hover:bg-accent/30"
          title="继续发送队列中的消息"
          @click.stop="resumeMessageQueue"
        >
          <Play :size="8.5" />
          <span>继续发送</span>
        </button>
      </div>
      <div class="flex max-h-[120px] flex-col gap-1 overflow-y-auto">
        <div
          v-for="(q, idx) in queuedMessages"
          :key="q.id"
          class="rounded bg-ui-900/75 px-1.5 py-1 text-ui-200"
        >
          <!-- 队列消息内联编辑态 -->
          <div v-if="editingQueuedId === q.id" class="flex flex-col gap-1">
            <a-textarea
              v-model:value="editingQueuedText"
              :rows="2"
              size="small"
              class="w-full text-[10px] leading-snug"
              placeholder="编辑排队消息…"
              @keydown.enter.exact.prevent="saveEditQueuedMessage(q.id)"
              @keydown.esc.prevent="cancelEditQueuedMessage"
            />
            <div class="flex items-center justify-end gap-1">
              <button
                type="button"
                class="rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[9px] text-ui-300 transition hover:bg-[var(--overlay-hover)]"
                @click.stop="cancelEditQueuedMessage"
              >
                取消
              </button>
              <button
                type="button"
                class="rounded bg-accent px-1.5 py-0.5 text-[9px] text-white transition hover:opacity-90 disabled:opacity-40"
                :disabled="!editingQueuedText.trim() && !(q.attachments && q.attachments.length > 0)"
                @click.stop="saveEditQueuedMessage(q.id)"
              >
                保存
              </button>
            </div>
          </div>

          <!-- 队列消息展示态 -->
          <div v-else class="flex items-center gap-1.5">
            <span class="mono shrink-0 text-[8.5px] text-ui-500">#{{ idx + 1 }}</span>
            <span
              class="min-w-0 flex-1 cursor-text truncate"
              title="双击可编辑"
              @dblclick.stop="startEditQueuedMessage(q)"
            >
              {{ q.content || `（${q.attachments?.length ?? 0} 个附件）` }}
            </span>
            <button
              type="button"
              class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
              title="编辑该排队消息"
              @click.stop="startEditQueuedMessage(q)"
            >
              <Pencil :size="9" />
            </button>
            <button
              type="button"
              class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 transition hover:bg-danger/20 hover:text-danger"
              title="删除该排队消息"
              @click.stop="removeQueuedMessage(q.id)"
            >
              <Trash2 :size="9" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 底部：复刻 deepseek-ai/chat-demo 胶囊输入框（圆角容器 + 无边框输入 + 底部工具与圆形发送/停止按钮） -->
    <div
      class="nodrag nopan flex shrink-0 flex-col overflow-hidden rounded-[18px] bg-ui-900/95 px-2.5 pb-1.5 pt-2 transition focus-within:ring-1 focus-within:ring-accent/45"
      @mousedown.stop
    >
      <input
        ref="fileInputRef"
        type="file"
        multiple
        class="hidden"
        @change="onFileInputChange"
      />
      <a-textarea
        v-model:value="inputText"
        :bordered="false"
        :auto-size="compact ? { minRows: 1, maxRows: 3 } : { minRows: 2, maxRows: 5 }"
        :disabled="compacting"
        :placeholder="sending ? '上一条回复中，回车可加入待发送队列…' : placeholder"
        class="w-full bg-transparent px-1 text-[11px] leading-[1.5]"
        @keydown="onInputKeydown"
        @paste="onPaste"
        @wheel.stop
      />

      <div class="mt-1 flex items-center justify-between gap-1.5">
        <!-- 左下角：附件按钮 -->
        <button
          type="button"
          class="flex size-[26px] shrink-0 items-center justify-center rounded-full text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-45"
          title="添加图片或文本附件（也可直接粘贴或拖入）"
          :disabled="compacting"
          @click.stop="fileInputRef?.click()"
        >
          <Paperclip :size="13" />
        </button>

        <!-- 右下角：模型选择 + 思考强度 + 发送/停止按钮 -->
        <div class="flex min-w-0 flex-1 items-center justify-end gap-1">
          <ModelEffortPicker
            v-if="showModelPicker"
            :model="currentModel"
            :reasoning-effort="reasoningEffort"
            :disabled="compacting"
            :allow-empty-label="allowEmptyModelLabel"
            :exclude-cli="true"
            variant="inline"
            @update:model="(v) => (currentModel = v)"
            @update:reasoning-effort="(v) => (reasoningEffort = v)"
          />
          <button
            v-if="sending || data.state === 'running'"
            type="button"
            class="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-accent text-white transition hover:bg-accent-hi disabled:opacity-40"
            :disabled="compacting || (!inputText.trim() && draftAttachments.length === 0)"
            title="加入待发送队列（等上一条回复完自动发出）"
            @click.stop="sendMessage"
          >
            <Send :size="11.5" />
          </button>
          <button
            v-if="sending || data.state === 'running'"
            type="button"
            class="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-danger/90 text-white transition hover:bg-danger"
            title="停止生成"
            @click.stop="stopGeneration"
          >
            <Square :size="10.5" />
          </button>
          <button
            v-else
            type="button"
            class="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-accent text-white transition hover:bg-accent-hi disabled:opacity-40"
            :disabled="compacting || (!inputText.trim() && draftAttachments.length === 0)"
            title="发送"
            @click.stop="sendMessage"
          >
            <Send :size="12" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
