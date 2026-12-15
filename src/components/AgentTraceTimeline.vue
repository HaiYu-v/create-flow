<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  AlertCircle,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  LoaderCircle,
  Wrench,
} from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import { resolveToolDisplay } from '@/data/agentToolCatalog'
import type { ChatToolCallRecord, ChatTraceEntry } from '@/services/agentApi'

const props = withDefaults(
  defineProps<{
    /** 按时间顺序排列的统一思维链 + 工具调用列表（参考 deepseek-ai/chat-demo ReplyArea） */
    entries?: ChatTraceEntry[]
    /** 兼容旧消息：单独保存的思考链文本 */
    reasoning?: string
    /** 兼容旧消息：单独保存的工具调用列表 */
    toolCalls?: ChatToolCallRecord[]
    /** 是否正在流式执行 */
    live?: boolean
    /** 外层是否默认展开 */
    defaultExpanded?: boolean
    /** 自定义标题 */
    title?: string
  }>(),
  {
    live: false,
    defaultExpanded: true,
  },
)

const open = ref(props.defaultExpanded)
const expandedThinking = reactive<Record<string, boolean>>({})
const expandedTools = reactive<Record<string, boolean>>({})

function firstThinkingLine(text?: string): string {
  const first = (text ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#>*\-\s`]+/, '').trim())
    .find(Boolean)
  return first || '思考中…'
}
const copiedKey = ref<string | null>(null)
const nowTick = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null

function syncTicker() {
  if (ticker) {
    clearInterval(ticker)
    ticker = null
  }
  if (props.live) {
    nowTick.value = Date.now()
    ticker = setInterval(() => {
      nowTick.value = Date.now()
    }, 1000)
  }
}

onMounted(syncTicker)
watch(() => props.live, syncTicker)
onBeforeUnmount(() => {
  if (ticker) clearInterval(ticker)
})

const normalizedEntries = computed<ChatTraceEntry[]>(() => {
  if (props.entries && props.entries.length > 0) return props.entries
  const out: ChatTraceEntry[] = []
  if (props.reasoning?.trim()) {
    out.push({
      id: 'legacy-thinking',
      kind: 'thinking',
      text: props.reasoning.trim(),
      status: props.live ? 'running' : 'done',
      startedAt: 0,
    })
  }
  for (const tc of props.toolCalls ?? []) {
    out.push({
      id: `legacy-${tc.id}`,
      kind: 'tool',
      toolName: tc.toolName,
      args: tc.args,
      result: tc.result,
      status: tc.status,
      startedAt: tc.startedAt,
      endedAt: tc.endedAt,
    })
  }
  return out
})

const thinkingCount = computed(() => normalizedEntries.value.filter((e) => e.kind === 'thinking').length)
const toolCount = computed(() => normalizedEntries.value.filter((e) => e.kind === 'tool').length)

const elapsedSec = computed(() => {
  const times = normalizedEntries.value.map((e) => e.startedAt).filter((t) => t > 0)
  if (times.length === 0) return 0
  const start = Math.min(...times)
  const endTimes = normalizedEntries.value.map((e) => e.endedAt ?? 0).filter((t) => t > 0)
  const end = props.live ? nowTick.value : endTimes.length > 0 ? Math.max(...endTimes) : start
  return Math.max(0, Math.round((end - start) / 1000))
})

const headerTitle = computed(() => {
  if (props.title) return props.title
  const sec = elapsedSec.value
  if (props.live) {
    if (toolCount.value > 0) return `思考与调用工具中（${toolCount.value} 次）…`
    return sec > 0 ? `深度思考中（${sec}s）…` : '深度思考中…'
  }
  const parts: string[] = []
  if (thinkingCount.value > 0) parts.push(`${thinkingCount.value} 段思考`)
  if (toolCount.value > 0) parts.push(`${toolCount.value} 次工具`)
  const suffix = sec > 0 ? ` · ${sec}s` : ''
  return parts.length > 0 ? `已深度思考（${parts.join(' · ')}${suffix}）` : '执行过程'
})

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

function summarizeToolArgs(args?: string): string {
  const raw = (args ?? '').trim()
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>
      for (const k of TOOL_ARG_SUMMARY_KEYS) {
        const val = obj[k]
        if (typeof val === 'string' && val.trim()) {
          const clean = val.trim().replace(/\s+/g, ' ')
          return clean.length > 56 ? `${clean.slice(0, 56)}…` : clean
        }
      }
      for (const val of Object.values(obj)) {
        if (typeof val === 'string' && val.trim()) {
          const clean = val.trim().replace(/\s+/g, ' ')
          return clean.length > 56 ? `${clean.slice(0, 56)}…` : clean
        }
      }
    }
  } catch {
    const clean = raw.replace(/\s+/g, ' ')
    return clean.length > 56 ? `${clean.slice(0, 56)}…` : clean
  }
  return ''
}

function formatDuration(startedAt?: number, endedAt?: number): string {
  if (!startedAt || !endedAt || endedAt < startedAt) return ''
  const ms = endedAt - startedAt
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`
}

async function copyPayload(key: string, text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copiedKey.value = key
    window.setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null
    }, 1200)
  } catch {
    /* ignore */
  }
}
</script>

<template>
  <!-- 复刻 deepseek-ai/chat-demo ReplyArea：无多余边框的竖线时间线（思维链 + 工具调用混排） -->
  <div v-if="normalizedEntries.length > 0" class="w-full py-0.5">
    <!-- 顶部折叠标题行（流式时带 shimmer 光效） -->
    <button
      type="button"
      class="flex h-[24px] w-full items-center gap-1.5 text-left text-[10.5px] text-ui-400 transition hover:text-ui-200"
      @click.stop="open = !open"
    >
      <span class="flex size-4 shrink-0 items-center justify-center text-accent-hi">
        <Brain v-if="thinkingCount > 0" :size="12.5" />
        <Wrench v-else :size="11.5" />
      </span>
      <span :class="live ? 'ds-reply-shimmer font-medium' : 'font-medium'">
        {{ headerTitle }}
      </span>
      <span class="flex size-3.5 shrink-0 items-center justify-center text-ui-500">
        <ChevronDown v-if="open" :size="11" />
        <ChevronRight v-else :size="11" />
      </span>
    </button>

    <!-- 竖线时间线步骤列表：一个个按顺序排列的思维链与工具调用 -->
    <div v-if="open" data-step-scroll class="mt-0.5 flex max-h-[280px] flex-col overflow-y-auto">
      <div
        v-for="(entry, idx) in normalizedEntries"
        :key="`${entry.id}-${idx}`"
        class="relative pl-[22px]"
        :class="[
          idx < normalizedEntries.length - 1 ? 'ds-reply-spine pb-1.5' : 'pb-0.5',
        ]"
      >
        <!-- 思考段：左侧圆点 + 竖线；默认折叠只显示第一行，点击展开完整思维链 -->
        <template v-if="entry.kind === 'thinking'">
          <span class="absolute left-0 top-[4px] flex size-[15px] items-center justify-center">
            <span
              class="size-[5px] rounded-full"
              :class="
                entry.status === 'running' && live
                  ? 'ds-reply-dot-pulse bg-accent'
                  : 'bg-ui-500'
              "
            />
          </span>
          <button
            type="button"
            class="flex min-h-[22px] w-full items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-left text-[10.5px] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-200"
            @click.stop="expandedThinking[`${entry.id}:${idx}`] = !expandedThinking[`${entry.id}:${idx}`]"
          >
            <span class="min-w-0 flex-1 truncate">{{ firstThinkingLine(entry.text) }}</span>
            <span class="mono shrink-0 text-[8.5px] text-ui-500">
              {{ (entry.text ?? '').length }}字
            </span>
            <span class="flex shrink-0 items-center justify-center text-ui-500">
              <ChevronDown v-if="expandedThinking[`${entry.id}:${idx}`]" :size="10" />
              <ChevronRight v-else :size="10" />
            </span>
          </button>
          <div
            v-if="expandedThinking[`${entry.id}:${idx}`]"
            class="ds-think-content mt-1 select-text pl-1.5 text-[10.5px] leading-relaxed text-ui-400"
          >
            <MarkdownRenderer
              :source="entry.text || ''"
              :streaming="entry.status === 'running' && live"
            />
          </div>
        </template>

        <!-- 工具调用行：左侧状态图标 + 竖线 + 紧凑圆角标签 chip（点击展开参数与结果） -->
        <template v-else>
          <span class="absolute left-0 top-[4px] flex size-[15px] items-center justify-center">
            <LoaderCircle
              v-if="entry.status === 'running'"
              :size="11"
              class="animate-spin-slow text-accent-hi"
            />
            <AlertCircle
              v-else-if="entry.status === 'error'"
              :size="11"
              class="text-danger"
            />
            <CheckCircle2 v-else :size="11" class="text-success" />
          </span>

          <button
            type="button"
            class="flex min-h-[22px] w-full items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-left text-[10px] text-ui-300 transition hover:bg-[var(--overlay-hover)]"
            @click.stop="expandedTools[`${entry.id}:${idx}`] = !expandedTools[`${entry.id}:${idx}`]"
          >
            <span
              class="shrink-0 rounded px-1 py-[0.5px] text-[8.5px] font-medium"
              :class="resolveToolDisplay(entry.toolName || '').tone"
            >
              {{ resolveToolDisplay(entry.toolName || '').category }}
            </span>
            <span class="shrink-0 font-medium text-ui-200">
              {{ resolveToolDisplay(entry.toolName || '').label }}
            </span>
            <span
              v-if="summarizeToolArgs(entry.args)"
              class="min-w-0 flex-1 truncate rounded-md bg-[var(--overlay-soft)] px-1.5 py-[1px] text-[9px] text-ui-400"
              :title="summarizeToolArgs(entry.args)"
            >
              {{ summarizeToolArgs(entry.args) }}
            </span>
            <span
              v-if="formatDuration(entry.startedAt, entry.endedAt)"
              class="mono ml-auto shrink-0 text-[8.5px] text-ui-500"
            >
              {{ formatDuration(entry.startedAt, entry.endedAt) }}
            </span>
            <span
              class="flex shrink-0 items-center justify-center text-ui-500"
              :class="!formatDuration(entry.startedAt, entry.endedAt) ? 'ml-auto' : ''"
            >
              <ChevronDown v-if="expandedTools[`${entry.id}:${idx}`]" :size="10" />
              <ChevronRight v-else :size="10" />
            </span>
          </button>

          <!-- 展开的工具参数与返回结果 -->
          <div
            v-if="expandedTools[`${entry.id}:${idx}`]"
            class="mt-1 flex flex-col gap-1 pl-1 select-text"
          >
            <div v-if="entry.args" class="flex flex-col gap-0.5">
              <div class="flex items-center justify-between text-[8.5px] text-ui-500">
                <span>输入参数</span>
                <button
                  type="button"
                  class="flex items-center gap-0.5 text-ui-400 hover:text-ui-200"
                  @click.stop="copyPayload(`${entry.id}:args`, entry.args!)"
                >
                  <Check v-if="copiedKey === `${entry.id}:args`" :size="9" class="text-success" />
                  <Copy v-else :size="9" />
                  <span>{{ copiedKey === `${entry.id}:args` ? '已复制' : '复制' }}</span>
                </button>
              </div>
              <pre
                class="mono max-h-[110px] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--overlay-faint)] px-2 py-1 text-[8.5px] leading-snug text-ui-300"
              >{{ entry.args }}</pre>
            </div>
            <div v-if="entry.result" class="flex flex-col gap-0.5">
              <div class="flex items-center justify-between text-[8.5px] text-ui-500">
                <span>返回结果</span>
                <button
                  type="button"
                  class="flex items-center gap-0.5 text-ui-400 hover:text-ui-200"
                  @click.stop="copyPayload(`${entry.id}:res`, entry.result!)"
                >
                  <Check v-if="copiedKey === `${entry.id}:res`" :size="9" class="text-success" />
                  <Copy v-else :size="9" />
                  <span>{{ copiedKey === `${entry.id}:res` ? '已复制' : '复制' }}</span>
                </button>
              </div>
              <pre
                class="mono max-h-[140px] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--overlay-faint)] px-2 py-1 text-[8.5px] leading-snug"
                :class="entry.status === 'error' ? 'text-danger' : 'text-ui-200'"
              >{{ entry.result }}</pre>
            </div>
            <div v-else class="text-[8.5px] text-ui-500">
              {{ entry.status === 'running' ? '执行中…' : '（无返回内容）' }}
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
