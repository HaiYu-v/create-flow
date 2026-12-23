<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Copy, Cpu } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

interface SubtitleSegment {
  index: number
  start: number
  end: number
  startLabel: string
  endLabel: string
  text: string
}

interface AsrMeta {
  model?: string
  device?: string
  computeType?: string
  language?: string
  duration?: number
  count?: number
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

const model = computed({
  get: () => String(props.data.widgets.model ?? 'small'),
  set: (v: string) => graph.updateWidget(props.id, 'model', v),
})

const language = computed({
  get: () => String(props.data.widgets.language ?? 'auto'),
  set: (v: string) => graph.updateWidget(props.id, 'language', v),
})

const srtText = computed(() =>
  String(props.data.outputs?.SRT || props.data.widgets.srtText || '').trim(),
)

const segments = computed<SubtitleSegment[]>(() => {
  const raw = String(props.data.outputs?.SEGMENTS || props.data.widgets.segmentsJson || '').trim()
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (x): x is SubtitleSegment =>
          Boolean(x && typeof x === 'object' && typeof (x as SubtitleSegment).text === 'string'),
      )
    }
  } catch {
    /* ignore */
  }
  return []
})

const meta = computed<AsrMeta | null>(() => {
  const raw = String(props.data.widgets.metaJson || '').trim()
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as AsrMeta) : null
  } catch {
    return null
  }
})

const previewTab = ref<'timeline' | 'srt'>('timeline')
const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

async function copySrt() {
  if (!srtText.value) return
  try {
    await navigator.clipboard.writeText(srtText.value)
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 1400)
  } catch {
    /* ignore */
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部右上角：复制 SRT -->
    <template #header-actions>
      <div v-if="srtText" class="nodrag nopan flex items-center gap-1" @mousedown.stop>
        <button
          type="button"
          class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          :title="copied ? '已复制 SRT' : '复制 SRT 字幕'"
          @click.stop="copySrt"
        >
          <Check v-if="copied" :size="10.5" class="text-emerald-400" />
          <Copy v-else :size="10.5" />
        </button>
      </div>
    </template>

    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 模型 + 语言选择 -->
        <div class="grid grid-cols-[minmax(0,1fr)_84px] gap-1.5">
          <a-select
            v-model:value="model"
            size="small"
            class="w-full text-[10.5px]"
            title="本机 Whisper 模型（CUDA 显卡加速）"
          >
            <a-select-option value="tiny">tiny（极速）</a-select-option>
            <a-select-option value="base">base（轻量）</a-select-option>
            <a-select-option value="small">small（推荐）</a-select-option>
            <a-select-option value="medium">medium（高精度）</a-select-option>
            <a-select-option value="large-v3-turbo">large-v3-turbo</a-select-option>
            <a-select-option value="large-v3">large-v3</a-select-option>
          </a-select>

          <a-select
            v-model:value="language"
            size="small"
            class="w-full text-[10.5px]"
            title="识别语言"
          >
            <a-select-option value="auto">自动</a-select-option>
            <a-select-option value="zh">中文</a-select-option>
            <a-select-option value="en">英语</a-select-option>
            <a-select-option value="ja">日语</a-select-option>
            <a-select-option value="ko">韩语</a-select-option>
            <a-select-option value="yue">粤语</a-select-option>
          </a-select>
        </div>

        <!-- 识别结果区 -->
        <div v-if="segments.length > 0 || srtText" class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between text-[9.5px] text-ui-400">
            <div class="flex items-center gap-1">
              <span class="flex items-center justify-center text-emerald-400">
                <Cpu :size="10.5" />
              </span>
              <span class="mono">
                {{ meta?.device ? `${meta.device.toUpperCase()}/${meta.computeType}` : 'CUDA' }}
                <template v-if="meta?.language"> · {{ meta.language }}</template>
                · {{ segments.length }} 条
              </span>
            </div>

            <div class="flex items-center rounded bg-ui-950/90 p-[1.5px] text-[9px]">
              <button
                type="button"
                class="rounded px-1.5 py-[1px] transition"
                :class="
                  previewTab === 'timeline'
                    ? 'bg-ui-750 font-medium text-ui-100'
                    : 'text-ui-400 hover:text-ui-200'
                "
                @click.stop="previewTab = 'timeline'"
              >
                时间轴
              </button>
              <button
                type="button"
                class="rounded px-1.5 py-[1px] transition"
                :class="
                  previewTab === 'srt'
                    ? 'bg-ui-750 font-medium text-ui-100'
                    : 'text-ui-400 hover:text-ui-200'
                "
                @click.stop="previewTab = 'srt'"
              >
                SRT
              </button>
            </div>
          </div>

          <!-- 时间轴视图 -->
          <div
            v-if="previewTab === 'timeline'"
            class="max-h-[200px] select-text space-y-1 overflow-y-auto rounded-lg bg-ui-950/85 p-2 text-[10.5px] leading-relaxed"
            @wheel.stop
          >
            <div
              v-for="seg in segments"
              :key="seg.index"
              class="flex items-start gap-1.5"
            >
              <span class="mono shrink-0 rounded bg-ui-850 px-1 py-[1px] text-[9px] text-sky-300">
                {{ seg.startLabel }}
              </span>
              <span class="min-w-0 flex-1 text-ui-200">{{ seg.text }}</span>
            </div>
          </div>

          <!-- SRT 原文视图 -->
          <pre
            v-else
            class="mono m-0 max-h-[200px] select-text overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-ui-950/85 p-2 text-[9.5px] leading-relaxed text-ui-200"
            @wheel.stop
          >{{ srtText }}</pre>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
