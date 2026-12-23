<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { AlertCircle, ArrowDown, Bot, Check, ChevronDown, ChevronRight, Copy } from '@lucide/vue'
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
    /** 默认首屏仅渲染最近 N 条消息，避免百条长对话在画布多节点中同时挂载海量 DOM */
    initialVisibleCount?: number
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
    initialVisibleCount: 24,
  },
)

const emit = defineEmits<{
  (e: 'scroll', nearBottom: boolean): void
}>()

const listRef = ref<HTMLElement | null>(null)
const copiedId = ref<string | null>(null)
const isNearBottom = ref(true)
const expandedFallbackSteps = ref<Record<string, boolean>>({})
const visibleLimit = ref(props.initialVisibleCount)

const hiddenCount = computed(() =>
  Math.max(0, props.messages.length - Math.max(1, visibleLimit.value)),
)

const visibleMessages = computed(() =>
  hiddenCount.value > 0 ? props.messages.slice(hiddenCount.value) : props.messages,
)

async function showOlderMessages(step = 30) {
  const el = listRef.value
  const prevHeight = el?.scrollHeight ?? 0
  const prevTop = el?.scrollTop ?? 0
  visibleLimit.value = Math.min(props.messages.length, visibleLimit.value + step)
  await nextTick()
  if (el) {
    el.scrollTop = prevTop + Math.max(0, el.scrollHeight - prevHeight)
  }
}

watch(
  () => props.messages[0]?.id,
  () => {
    // 切换会话或清空会话时重置回首屏窗口大小
    visibleLimit.value = props.initialVisibleCount
  },
)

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
  <!-- 复刻 deepseek-ai/chat-demo 对话区（供智能体、ReAct、Cli端共同复用） -->
  <div class="relative h-full min-h-0 w-full flex-1">
    <div
      ref="listRef"
      class="nodrag nopan absolute inset-0 flex flex-col gap-3 overflow-y-auto"
      :class="flat ? 'px-1.5 py-2' : 'rounded-xl bg-ui-950/90 px-3 py-2.5'"
      @mousedown.stop
      @wheel.stop
      @scroll="onScroll"
    >
      <!-- 顶部扩展插槽（如智能体会话摘要） -->
      <slot name="top" />

      <!-- 历史消息按需展开按钮（保护画布多节点首屏 DOM 规模） -->
      <div v-if="hiddenCount > 0" class="flex shrink-0 justify-center py-0.5">
        <button
          type="button"
          class="rounded-full bg-ui-900/90 px-2.5 py-0.5 text-[10px] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          @click.stop="showOlderMessages(30)"
        >
          加载更早的 {{ hiddenCount }} 条消息
        </button>
      </div>

      <!-- 空状态 -->
      <div
        v-if="messages.length === 0 && !running"
        class="flex flex-1 flex-col items-center justify-center gap-1 py-4 text-center text-[11px] text-ui-500"
      >
        <template v-if="emptyTitle">
          <div class="font-medium text-ui-400">{{ emptyTitle }}</div>
          <div v-if="emptySub" class="text-[9.5px] text-ui-600">{{ emptySub }}</div>
        </template>
        <div v-else>{{ emptyText }}</div>
      </div>

      <!-- 历史消息列表 -->
      <div
        v-for="(item, localIdx) in visibleMessages"
        :key="item.id"
        class="group/msg flex shrink-0 flex-col gap-1"
        :class="item.role === 'user' ? 'items-end' : 'items-start'"
      >
        <!-- 用户消息：复刻 chat-demo UserMessage（右对齐大圆角浅色气泡 / 聚焦态编辑框） -->
        <template v-if="item.role === 'user'">
          <slot
            v-if="editingId && editingId === item.id"
            name="message-editor"
            :item="item"
            :index="hiddenCount + localIdx"
          />

          <div
            v-else
            class="relative max-w-[88%] select-text break-words rounded-[18px] px-3 py-1.5 text-[11px] leading-[1.6]"
            :class="
              item.source === 'memory'
                ? 'bg-amber-500/12 text-ui-100'
                : item.source === 'upstream'
                  ? 'bg-sky-500/12 text-ui-100'
                  : 'bg-[var(--overlay-hover)] text-ui-100'
            "
          >
            <slot name="bubble-top" :item="item" />
            <div v-if="item.content.trim()" class="whitespace-pre-wrap">{{ item.content }}</div>
            <slot name="bubble-bottom" :item="item" />
          </div>

          <slot name="message-after" :item="item" :index="hiddenCount + localIdx" />
        </template>

        <!-- 错误消息：复刻 chat-demo AssistantMessage .notice（图标 + 红色内联文案，无厚重红框） -->
        <template v-else-if="item.role === 'error'">
          <div class="flex w-full items-start gap-1.5 py-0.5 text-[11px] leading-relaxed text-danger select-text">
            <span class="mt-[3px] flex shrink-0 items-center justify-center">
              <AlertCircle :size="13" />
            </span>
            <span class="min-w-0 flex-1 whitespace-pre-wrap break-words">{{ item.content }}</span>
          </div>
        </template>

        <!-- 助手消息：复刻 chat-demo AssistantMessage（无框全宽排版 + ReplyArea 竖线思维链 + Markdown 正文） -->
        <template v-else>
          <!-- 1. 统一思维链 + 工具调用竖线时间线（ReplyArea） -->
          <div
            v-if="
              (item.traceTimeline && item.traceTimeline.length > 0) ||
                item.reasoning ||
                (item.toolCalls && item.toolCalls.length > 0)
            "
            class="w-full"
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
            v-else-if="item.steps && item.steps.length > 0"
            class="w-full py-0.5 text-[10px] text-ui-400"
          >
            <button
              type="button"
              class="flex items-center gap-1 transition hover:text-ui-200"
              @click.stop="expandedFallbackSteps[item.id] = expandedFallbackSteps[item.id] === false"
            >
              <span class="flex items-center justify-center">
                <ChevronDown v-if="expandedFallbackSteps[item.id] !== false" :size="10.5" />
                <ChevronRight v-else :size="10.5" />
              </span>
              <span class="flex items-center justify-center">
                <Bot :size="10.5" class="text-accent-hi" />
              </span>
              <span>执行步骤（{{ item.steps.length }} 步）</span>
            </button>
            <div
              v-if="expandedFallbackSteps[item.id] !== false"
              class="mt-1 flex max-h-[180px] flex-col gap-0.5 overflow-y-auto pl-4 text-[9.5px] text-ui-400"
            >
              <div v-for="(sLine, sIdx) in item.steps" :key="sIdx" class="break-all leading-snug">
                {{ sLine }}
              </div>
            </div>
          </div>

          <!-- 2. 无框全宽 Markdown 正文（仅当有正文或附件时渲染） -->
          <div
            v-if="item.content.trim() || item.hasAttachments"
            class="w-full select-text break-words text-[11.5px] leading-[1.65] text-ui-100"
          >
            <slot name="bubble-top" :item="item" />

            <MarkdownRenderer v-if="item.content.trim()" :source="item.content" />

            <slot name="bubble-bottom" :item="item" />
          </div>

          <!-- 3. 底部轻量工具栏（Cli端/ReAct 默认带来源标签 + 悬浮复制；智能体走 #message-after 插槽） -->
          <slot name="message-after" :item="item" :index="hiddenCount + localIdx">
            <div
              v-if="item.badge || item.content.trim()"
              class="flex items-center gap-2 pt-0.5 text-[9.5px] text-ui-500 opacity-0 transition group-hover/msg:opacity-100"
            >
              <span v-if="item.badge">{{ item.badge }}</span>
              <button
                v-if="item.content.trim()"
                type="button"
                class="flex size-5 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                title="复制内容"
                @click.stop="copyContent(item.id, item.content)"
              >
                <Check v-if="copiedId === item.id" :size="11" class="text-emerald-400" />
                <Copy v-else :size="11" />
              </button>
            </div>
          </slot>
        </template>
      </div>

      <!-- 实时执行态：复刻 chat-demo 三点等待动画 + ReplyArea 实时时间线 + 无框流式 Markdown -->
      <div
        v-if="
          running ||
            (liveTraceTimeline && liveTraceTimeline.length > 0) ||
            (liveToolCalls && liveToolCalls.length > 0) ||
            Boolean(liveReasoning)
        "
        class="flex w-full shrink-0 flex-col items-start gap-1"
      >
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

        <!-- 尚未输出思考/工具/正文时的 DeepSeek 三点脉冲等待态 -->
        <template v-else-if="!liveText">
          <div class="flex h-[26px] items-center gap-1.5">
            <span class="ds-waiting-dot" />
            <span class="ds-waiting-dot" />
            <span class="ds-waiting-dot" />
            <span v-if="runningLabel" class="ds-reply-shimmer ml-1 text-[10px]">
              {{ runningLabel }}
            </span>
          </div>
          <slot name="live-fallback" />
        </template>

        <div
          v-if="liveText"
          class="w-full select-text break-words text-[11.5px] leading-[1.65] text-ui-100"
        >
          <MarkdownRenderer :source="liveText" streaming />
        </div>
      </div>
    </div>

    <!-- 悬浮「回到底部」圆形按钮 -->
    <button
      v-if="showScrollButton && !isNearBottom"
      type="button"
      class="nodrag nopan absolute bottom-2 right-2.5 z-10 inline-flex items-center gap-1 rounded-full bg-ui-800/95 px-2.5 py-1 text-[10px] text-ui-200 shadow-float transition hover:bg-ui-700"
      title="回到底部"
      @mousedown.stop
      @click.stop="scrollToBottom(true)"
    >
      <span class="flex items-center justify-center">
        <ArrowDown :size="11" />
      </span>
      <span>回到底部</span>
    </button>
  </div>
</template>
