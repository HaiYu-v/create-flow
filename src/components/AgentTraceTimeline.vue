<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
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
import { resolveToolDisplay } from '@/data/agentToolCatalog'
import type { ChatToolCallRecord, ChatTraceEntry } from '@/services/agentApi'

const props = withDefaults(
  defineProps<{
    /** 按时间顺序排列的统一思维链 + 工具调用列表 */
    entries?: ChatTraceEntry[]
    /** 兼容旧消息：单独保存的思考链文本 */
    reasoning?: string
    /** 兼容旧消息：单独保存的工具调用列表 */
    toolCalls?: ChatToolCallRecord[]
    /** 是否为实时流式执行中 */
    live?: boolean
    /** 外层容器是否默认展开 */
    defaultExpanded?: boolean
    /** 可选：自定义折叠头部标题 */
    title?: string
  }>(),
  {
    live: false,
    defaultExpanded: true,
  },
)

const containerExpanded = ref(props.defaultExpanded)
const expandedItems = reactive<Record<string, boolean>>({})
const copiedKey = ref<string | null>(null)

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

const headerSummary = computed(() => {
  if (props.title) return props.title
  const parts: string[] = []
  if (thinkingCount.value > 0) parts.push(`${thinkingCount.value} 段思考`)
  if (toolCount.value > 0) parts.push(`${toolCount.value} 次工具`)
  const body = parts.join(' · ')
  if (props.live) return body ? `执行中（${body}）…` : '思考与执行中…'
  return body ? `思维链与工具（${body}）` : '思维链'
})

function isItemExpanded(entry: ChatTraceEntry, idx: number): boolean {
  const key = `${entry.id}:${idx}`
  if (key in expandedItems) return expandedItems[key]
  // 实时执行时默认展开最后一条思考项，方便直接看到实时推理
  if (props.live && entry.kind === 'thinking' && idx === normalizedEntries.value.length - 1) {
    return true
  }
  return false
}

function toggleItem(entry: ChatTraceEntry, idx: number) {
  const key = `${entry.id}:${idx}`
  expandedItems[key] = !isItemExpanded(entry, idx)
}

function summarizeThinking(text?: string): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > 64 ? `${clean.slice(0, 64)}…` : clean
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
          return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean
        }
      }
      for (const val of Object.values(obj)) {
        if (typeof val === 'string' && val.trim()) {
          const clean = val.trim().replace(/\s+/g, ' ')
          return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean
        }
      }
    }
  } catch {
    const clean = raw.replace(/\s+/g, ' ')
    return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean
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
  <!-- 统一思维链 + 工具调用时间线列表 -->
  <div
    v-if="normalizedEntries.length > 0"
    class="w-full rounded-lg bg-ui-900/75 px-2 py-1 text-[9px] text-ui-400"
  >
    <!-- 折叠总览头部 -->
    <button
      type="button"
      class="flex w-full items-center gap-1.5 transition hover:text-ui-200"
      @click.stop="containerExpanded = !containerExpanded"
    >
      <span class="flex items-center justify-center">
        <ChevronDown v-if="containerExpanded" :size="10" />
        <ChevronRight v-else :size="10" />
      </span>
      <span class="flex items-center justify-center">
        <LoaderCircle v-if="live" :size="10" class="animate-spin-slow text-accent-hi" />
        <Brain v-else-if="thinkingCount > 0 && toolCount === 0" :size="9.5" class="text-violet-300" />
        <Wrench v-else :size="9.5" class="text-accent-hi" />
      </span>
      <span :class="live ? 'font-medium text-accent-hi' : ''">{{ headerSummary }}</span>
    </button>

    <!-- 统一列表：按真实发生顺序混合展示思考段与工具调用 -->
    <div
      v-if="containerExpanded"
      data-step-scroll
      class="mt-1.5 flex max-h-[260px] flex-col gap-1 overflow-y-auto"
    >
      <div
        v-for="(entry, idx) in normalizedEntries"
        :key="`${entry.id}-${idx}`"
        class="rounded-lg px-2 py-1 text-[9px] transition"
        :class="
          entry.kind === 'thinking'
            ? 'bg-violet-500/10 hover:bg-violet-500/15'
            : 'bg-[var(--overlay-faint)] hover:bg-[var(--overlay-soft)]'
        "
      >
        <!-- 思考段条目 -->
        <template v-if="entry.kind === 'thinking'">
          <button
            type="button"
            class="flex w-full items-center gap-1.5 text-left transition hover:text-violet-100"
            @click.stop="toggleItem(entry, idx)"
          >
            <span class="flex shrink-0 items-center justify-center">
              <LoaderCircle
                v-if="entry.status === 'running' && live"
                :size="10"
                class="animate-spin-slow text-violet-300"
              />
              <Brain v-else :size="10" class="text-violet-300" />
            </span>
            <span class="shrink-0 rounded bg-violet-500/20 px-1 py-[0.5px] text-[8.5px] font-medium text-violet-200">
              思考
            </span>
            <span class="min-w-0 flex-1 truncate text-ui-300">
              {{ summarizeThinking(entry.text) }}
            </span>
            <span class="mono shrink-0 text-[8.5px] text-ui-500">
              {{ (entry.text ?? '').length }}字
            </span>
            <span class="flex shrink-0 items-center justify-center text-ui-500">
              <ChevronDown v-if="isItemExpanded(entry, idx)" :size="10" />
              <ChevronRight v-else :size="10" />
            </span>
          </button>
          <div
            v-if="isItemExpanded(entry, idx)"
            class="mt-1.5 max-h-[180px] overflow-y-auto whitespace-pre-wrap break-words rounded bg-ui-950/65 px-2 py-1.5 text-[9.5px] leading-relaxed text-ui-300 select-text"
          >{{ entry.text }}</div>
        </template>

        <!-- 工具调用条目 -->
        <template v-else>
          <button
            type="button"
            class="flex w-full items-center gap-1.5 text-left transition hover:text-ui-100"
            @click.stop="toggleItem(entry, idx)"
          >
            <span class="flex shrink-0 items-center justify-center">
              <LoaderCircle
                v-if="entry.status === 'running'"
                :size="10"
                class="animate-spin-slow text-accent-hi"
              />
              <AlertCircle
                v-else-if="entry.status === 'error'"
                :size="10"
                class="text-danger"
              />
              <CheckCircle2 v-else :size="10" class="text-success" />
            </span>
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
              class="min-w-0 flex-1 truncate text-ui-400"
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
              <ChevronDown v-if="isItemExpanded(entry, idx)" :size="10" />
              <ChevronRight v-else :size="10" />
            </span>
          </button>

          <div
            v-if="isItemExpanded(entry, idx)"
            class="mt-1.5 flex flex-col gap-1 select-text"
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
                class="mono max-h-[110px] overflow-auto whitespace-pre-wrap break-all rounded bg-ui-950/75 px-1.5 py-1 text-[8.5px] leading-snug text-ui-300"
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
                class="mono max-h-[140px] overflow-auto whitespace-pre-wrap break-all rounded bg-ui-950/75 px-1.5 py-1 text-[8.5px] leading-snug"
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
