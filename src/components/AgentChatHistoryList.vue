<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ArrowDown, Bot, Check, ChevronDown, ChevronRight, Copy, LoaderCircle } from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import AgentTraceTimeline from '@/components/AgentTraceTimeline.vue'
import type { ChatToolCallRecord, ChatTraceEntry } from '@/services/agentApi'

export interface SharedChatRecord {
  id: string
  role: 'user' | 'assistant' | 'error'
  content: string
  badge?: string
  source?: 'upstream' | 'memory'
  reasoning?: string
  toolCalls?: ChatToolCallRecord[]
  traceTimeline?: ChatTraceEntry[]
  steps?: string[]
  hasAttachments?: boolean
  /** 透传原始消息对象，方便智能体插槽访问附件、版本、问答卡片等扩展字段 */
  raw?: unknown
}

const props = withDefaults(
  defineProps<{
    messages: SharedChatRecord[]
    running?: boolean
    liveText?: string
    liveReasoning?: string
    liveToolCalls?: ChatToolCallRecord[]
    liveTraceTimeline?: ChatTraceEntry[]
    emptyTitle?: string
    emptySub?: string
    emptyText?: string
    runningLabel?: string
    flat?: boolean
    showScrollButton?: boolean
    editingId?: string | null
  }>(),
  {
    running: false,
    liveText: '',
    liveReasoning: '',
    emptyTitle: '',
    emptySub: '',
    emptyText: '暂无对话记录',
    runningLabel: '思考与执行中…',
    flat: false,
    showScrollButton: true,
    editingId: null,
  },
)

const emit = defineEmits<{
  (e: 'scroll', nearBottom: boolean): void
}>()

const listRef = ref<HTMLElement | null>(null)
const copiedId = ref<string | null>(null)
const isNearBottom = ref(true)
const expandedFallbackSteps = ref<Record<string, boolean>>({})

function onScroll() {
  const el = listRef.value
  if (!el) return
  const near = el.scrollHeight - el.scrollTop - el.clientHeight < 48
  isNearBottom.value = near
  emit('scroll', near)
}

async function scrollToBottom(force = false) {
  if (!force && !isNearBottom.value) return
  await nextTick()
  const el = listRef.value
  if (el) {
    el.scrollTop = el.scrollHeight
    isNearBottom.value = true
  }
}

watch(
  () => [
    props.messages.length,
    props.running,
    props.liveText,
    props.liveReasoning,
    props.liveToolCalls?.length ?? 0,
    props.liveTraceTimeline?.length ?? 0,
  ],
  () => {
    void scrollToBottom(false)
  },
)

async function copyContent(id: string, text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copiedId.value = id
    window.setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null
    }, 1200)
  } catch {
    /* ignore */
  }
}

defineExpose({
  scrollToBottom,
  getScrollEl: () => listRef.value,
  isNearBottom,
})
</script>

<template>
  <!-- 统一聊天记录组件：供智能体、ReAct、Cli端共同复用（复刻 deepseek-ai/chat-demo 风格） -->
  <div class="relative h-full w-full">
    <div
      ref="listRef"
      class="nodrag nopan absolute inset-0 flex flex-col gap-2 overflow-y-auto"
      :class="flat ? 'p-1' : 'rounded-xl bg-ui-950/90 p-2'"
      @mousedown.stop
      @wheel.stop
      @scroll="onScroll"
    >
      <!-- 顶部扩展插槽（如智能体会话摘要） -->
      <slot name="top" />

      <!-- 空状态 -->
      <div
        v-if="messages.length === 0 && !running"
        class="flex flex-1 flex-col items-center justify-center gap-1 py-4 text-center text-[10.5px] text-ui-500"
      >
        <template v-if="emptyTitle">
          <div class="text-ui-400">{{ emptyTitle }}</div>
          <div v-if="emptySub" class="text-[9.5px] text-ui-600">{{ emptySub }}</div>
        </template>
        <div v-else>{{ emptyText }}</div>
      </div>

      <!-- 历史消息列表 -->
      <div
        v-for="(item, idx) in messages"
        :key="item.id"
        class="group/msg flex shrink-0 flex-col gap-1"
        :class="item.role === 'user' ? 'items-end' : 'items-start'"
      >
        <!-- 统一思维链 + 工具调用列表（deepseek-ai/chat-demo ReplyArea 竖线时间线） -->
        <div
          v-if="
            item.role === 'assistant' &&
              ((item.traceTimeline && item.traceTimeline.length > 0) ||
                item.reasoning ||
                (item.toolCalls && item.toolCalls.length > 0))
          "
          class="w-full max-w-[96%]"
        >
          <AgentTraceTimeline
            :entries="item.traceTimeline"
            :reasoning="item.reasoning"
            :tool-calls="item.toolCalls"
            :default-expanded="false"
          />
        </div>

        <!-- 仅有纯步骤日志时的兼容回退 -->
        <div
          v-else-if="item.role === 'assistant' && item.steps && item.steps.length > 0"
          class="w-full max-w-[96%] rounded-lg bg-ui-900/60 px-2 py-1 text-[9px] text-ui-400"
        >
          <button
            type="button"
            class="flex w-full items-center gap-1 transition hover:text-ui-200"
            @click.stop="expandedFallbackSteps[item.id] = expandedFallbackSteps[item.id] === false"
          >
            <span class="flex items-center justify-center">
              <ChevronDown v-if="expandedFallbackSteps[item.id] !== false" :size="10" />
              <ChevronRight v-else :size="10" />
            </span>
            <span class="flex items-center justify-center">
              <Bot :size="9.5" class="text-accent-hi" />
            </span>
            <span>执行步骤（{{ item.steps.length }} 步）</span>
          </button>
          <div
            v-if="expandedFallbackSteps[item.id] !== false"
            class="mt-1 flex max-h-[180px] flex-col gap-0.5 overflow-y-auto text-[9px] text-ui-300"
          >
            <div v-for="(sLine, sIdx) in item.steps" :key="sIdx" class="break-all leading-snug">
              {{ sLine }}
            </div>
          </div>
        </div>

        <!-- 内联编辑态插槽（如智能体用户消息编辑重发） -->
        <slot
          v-if="editingId && editingId === item.id"
          name="message-editor"
          :item="item"
          :index="idx"
        />

        <!-- 气泡主体（助手无正文且无附件时不渲染空气泡） -->
        <div
          v-else-if="item.role === 'user' || item.role === 'error' || item.content.trim() || item.hasAttachments"
          class="relative max-w-[95%] select-text break-words rounded-xl px-2.5 py-1.5 text-[10.5px] leading-relaxed"
          :class="
            item.source === 'memory'
              ? 'bg-amber-500/12 text-ui-100'
              : item.source === 'upstream'
                ? 'bg-sky-500/12 text-ui-100'
                : item.role === 'user'
                  ? 'bg-accent/18 text-ui-100 whitespace-pre-wrap'
                  : item.role === 'error'
                    ? 'bg-danger/15 text-danger whitespace-pre-wrap'
                    : 'bg-ui-900/90 text-ui-200'
          "
        >
          <!-- 气泡头部扩展插槽（来源标识、附件等） -->
          <slot name="bubble-top" :item="item" />

          <!-- 可选来源标签 + 快捷复制（Cli端 / ReAct 使用） -->
          <div
            v-if="item.role === 'assistant' && item.badge"
            class="mb-0.5 flex items-center justify-between gap-2 text-[9px] text-ui-400"
          >
            <span>{{ item.badge }}</span>
            <button
              type="button"
              class="flex size-4 items-center justify-center rounded text-ui-400 opacity-0 transition hover:text-ui-100 group-hover/msg:opacity-100"
              title="复制内容"
              @click.stop="copyContent(item.id, item.content)"
            >
              <Check v-if="copiedId === item.id" :size="10" class="text-emerald-400" />
              <Copy v-else :size="10" />
            </button>
          </div>

          <!-- 正文内容 -->
          <MarkdownRenderer v-if="item.role === 'assistant' && item.content.trim()" :source="item.content" />
          <div v-else-if="item.content.trim()">{{ item.content }}</div>

          <!-- 气泡底部扩展插槽（如用户视频预览、交互式问答卡片） -->
          <slot name="bubble-bottom" :item="item" />
        </div>

        <!-- 消息尾部扩展插槽（如智能体问答卡片、版本切换、重发/编辑工具条） -->
        <slot name="message-after" :item="item" :index="idx" />
      </div>

      <!-- 实时执行态（统一思维链 + 工具调用时间线 + 流式正文） -->
      <div
        v-if="
          running ||
            (liveTraceTimeline && liveTraceTimeline.length > 0) ||
            (liveToolCalls && liveToolCalls.length > 0) ||
            Boolean(liveReasoning)
        "
        class="flex shrink-0 flex-col items-start gap-1"
      >
        <div class="w-full rounded-xl bg-ui-900/85 px-2.5 py-1.5">
          <AgentTraceTimeline
            v-if="
              (liveTraceTimeline && liveTraceTimeline.length > 0) ||
                liveReasoning ||
                (liveToolCalls && liveToolCalls.length > 0)
            "
            :entries="liveTraceTimeline"
            :reasoning="liveReasoning"
            :tool-calls="liveToolCalls"
            live
            default-expanded
          />
          <template v-else>
            <div class="flex items-center gap-1.5 py-0.5 text-[10px] font-medium text-accent-hi">
              <span class="flex items-center justify-center">
                <LoaderCircle :size="11" class="animate-spin-slow" />
              </span>
              <span class="ds-reply-shimmer">{{ runningLabel }}</span>
            </div>
            <slot name="live-fallback" />
          </template>

          <div
            v-if="liveText"
            class="mt-1.5 break-words text-[10.5px] leading-relaxed text-ui-200 select-text"
          >
            <MarkdownRenderer :source="liveText" streaming />
          </div>
        </div>
      </div>
    </div>

    <!-- 悬浮「回到底部」按钮 -->
    <button
      v-if="showScrollButton && !isNearBottom"
      type="button"
      class="nodrag nopan absolute bottom-2 right-2.5 z-10 inline-flex items-center gap-1 rounded-full bg-ui-800/95 px-2 py-1 text-[9.5px] text-ui-200 shadow-float transition hover:bg-ui-700"
      title="回到底部"
      @mousedown.stop
      @click.stop="scrollToBottom(true)"
    >
      <span class="flex items-center justify-center">
        <ArrowDown :size="10" />
      </span>
      <span>回到底部</span>
    </button>
  </div>
</template>
