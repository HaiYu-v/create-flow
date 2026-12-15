<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { Check, Copy, LoaderCircle } from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import AgentTraceTimeline from '@/components/AgentTraceTimeline.vue'
import type { ChatToolCallRecord, ChatTraceEntry } from '@/services/agentApi'

export interface SharedChatRecord {
  id: string
  role: 'user' | 'assistant' | 'error'
  content: string
  badge?: string
  reasoning?: string
  toolCalls?: ChatToolCallRecord[]
  traceTimeline?: ChatTraceEntry[]
}

const props = withDefaults(
  defineProps<{
    messages: SharedChatRecord[]
    running?: boolean
    liveText?: string
    liveReasoning?: string
    liveToolCalls?: ChatToolCallRecord[]
    liveTraceTimeline?: ChatTraceEntry[]
    emptyText?: string
    runningLabel?: string
  }>(),
  {
    running: false,
    liveText: '',
    liveReasoning: '',
    emptyText: '暂无对话记录',
    runningLabel: '执行中…',
  },
)

const listRef = ref<HTMLElement | null>(null)
const copiedId = ref<string | null>(null)

async function scrollToBottom() {
  await nextTick()
  const el = listRef.value
  if (el) el.scrollTop = el.scrollHeight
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
    void scrollToBottom()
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

defineExpose({ scrollToBottom })
</script>

<template>
  <!-- 复用的智能体风格聊天记录列表（统一思维链 + 工具调用 + Markdown 气泡） -->
  <div
    ref="listRef"
    class="nodrag nopan absolute inset-0 flex flex-col gap-2 overflow-y-auto rounded-xl bg-ui-950/90 p-2"
    @mousedown.stop
    @wheel.stop
  >
    <div
      v-if="messages.length === 0 && !running"
      class="flex flex-1 items-center justify-center text-[11px] text-ui-500"
    >
      {{ emptyText }}
    </div>

    <div
      v-for="item in messages"
      :key="item.id"
      class="group flex flex-col gap-1"
      :class="item.role === 'user' ? 'items-end' : 'items-start'"
    >
      <!-- 统一思维链与工具调用列表（复用 AgentTraceTimeline） -->
      <div
        v-if="
          item.role === 'assistant' &&
            ((item.traceTimeline && item.traceTimeline.length > 0) ||
              item.reasoning ||
              (item.toolCalls && item.toolCalls.length > 0))
        "
        class="w-full max-w-[95%]"
      >
        <AgentTraceTimeline
          :entries="item.traceTimeline"
          :reasoning="item.reasoning"
          :tool-calls="item.toolCalls"
          :default-expanded="false"
        />
      </div>

      <!-- 消息气泡（助手无实际正文时不渲染空气泡） -->
      <div
        v-if="item.role === 'user' || item.role === 'error' || item.content.trim()"
        class="relative max-w-[95%] break-words rounded-xl px-2.5 py-1.5 text-[10.5px] leading-relaxed select-text"
        :class="
          item.role === 'user'
            ? 'bg-accent/18 text-ui-100 whitespace-pre-wrap'
            : item.role === 'error'
              ? 'bg-danger/15 text-danger whitespace-pre-wrap'
              : 'bg-ui-900/90 text-ui-200'
        "
      >
        <div
          v-if="item.role === 'assistant' && item.badge"
          class="mb-0.5 flex items-center justify-between gap-2 text-[9px] text-ui-400"
        >
          <span>{{ item.badge }}</span>
          <button
            type="button"
            class="flex size-4 items-center justify-center rounded text-ui-400 opacity-0 transition hover:text-ui-100 group-hover:opacity-100"
            title="复制内容"
            @click.stop="copyContent(item.id, item.content)"
          >
            <Check v-if="copiedId === item.id" :size="10" class="text-emerald-400" />
            <Copy v-else :size="10" />
          </button>
        </div>
        <MarkdownRenderer v-if="item.role === 'assistant'" :source="item.content" />
        <div v-else>{{ item.content }}</div>
      </div>
    </div>

    <!-- 实时执行态（统一思维链 + 工具调用 + 流式正文） -->
    <div v-if="running" class="flex shrink-0 flex-col items-start gap-1">
      <div class="w-full rounded-xl bg-ui-900/90 px-2.5 py-2">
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
        <div v-else class="flex items-center gap-1.5 text-[9.5px] font-medium text-accent-hi">
          <span class="flex items-center justify-center">
            <LoaderCircle :size="10.5" class="animate-spin-slow" />
          </span>
          <span>{{ runningLabel }}</span>
        </div>

        <div
          v-if="liveText"
          class="mt-1.5 break-words text-[10.5px] leading-relaxed text-ui-200 whitespace-pre-wrap select-text"
        >
          {{ liveText }}
        </div>
      </div>
    </div>
  </div>
</template>
