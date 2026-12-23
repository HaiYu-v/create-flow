<script setup lang="ts">
import { computed, watchEffect } from 'vue'
import { Grid2x2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import type { GraphNodeData } from '@/types/graph'

interface ContactSheetPreview {
  url: string
  startSec?: number
  endSec?: number
  startLabel: string
  endLabel: string
  frameCount: number
  frameLabels?: string[]
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const modelStore = useModelStore()

const visionModelGroups = computed(() => modelStore.groupedModelsFor('text'))

const model = computed({
  get: () => String(props.data.widgets.model ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'model', v),
})

watchEffect(() => {
  const allIds = visionModelGroups.value.flatMap((g) => g.models.map((m) => m.id))
  if (allIds.length > 0 && (!model.value || !allIds.includes(model.value))) {
    graph.updateWidget(props.id, 'model', allIds[0])
  }
})

const fineScanMaxSec = computed({
  get: () => {
    const n = Number(props.data.widgets.fineScanMaxSec)
    return Number.isFinite(n) && n >= 15 ? Math.min(180, Math.round(n)) : 60
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(15, Math.min(180, Math.round(n))) : 60
    graph.updateWidget(props.id, 'fineScanMaxSec', clamped)
  },
})

const maxDownloadSec = computed({
  get: () => {
    const n = Number(props.data.widgets.maxDownloadSec)
    return Number.isFinite(n) && n >= 5 ? Math.min(30, Math.round(n)) : 30
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(5, Math.min(30, Math.round(n))) : 30
    graph.updateWidget(props.id, 'maxDownloadSec', clamped)
  },
})

const QUALITY_OPTIONS = [
  { value: 480, label: '480p' },
  { value: 720, label: '720p' },
  { value: 1080, label: '1080p' },
  { value: 1440, label: '2K' },
  { value: 0, label: '原画' },
] as const

const VALID_HEIGHTS = new Set([480, 720, 1080, 1440, 0])

const clipMinHeight = computed({
  get: () => {
    const n = Number(props.data.widgets.clipMinHeight)
    return VALID_HEIGHTS.has(n) ? n : 720
  },
  set: (v: number) => {
    const next = VALID_HEIGHTS.has(Number(v)) ? Number(v) : 720
    graph.updateWidget(props.id, 'clipMinHeight', next)
    // 若下限超过上限（且上限非原画），同步抬高上限
    const curMax = clipMaxHeight.value
    if (next === 0 && curMax !== 0) {
      graph.updateWidget(props.id, 'clipMaxHeight', 0)
    } else if (next > 0 && curMax > 0 && next > curMax) {
      graph.updateWidget(props.id, 'clipMaxHeight', next)
    }
  },
})

const clipMaxHeight = computed({
  get: () => {
    const n = Number(props.data.widgets.clipMaxHeight)
    return VALID_HEIGHTS.has(n) ? n : 1080
  },
  set: (v: number) => {
    const next = VALID_HEIGHTS.has(Number(v)) ? Number(v) : 1080
    graph.updateWidget(props.id, 'clipMaxHeight', next)
    // 若上限低于下限（且上限非原画），同步压低下限
    const curMin = clipMinHeight.value
    if (next > 0 && (curMin === 0 || curMin > next)) {
      graph.updateWidget(props.id, 'clipMinHeight', next)
    }
  },
})

const clipWithAudio = computed({
  get: () => props.data.widgets.clipWithAudio !== false,
  set: (v: boolean) => graph.updateWidget(props.id, 'clipWithAudio', Boolean(v)),
})

const timeoutSec = computed({
  get: () => {
    const n = Number(props.data.widgets.timeoutSec)
    return Number.isFinite(n) && n >= 10 ? Math.min(600, Math.round(n)) : 300
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(10, Math.min(600, Math.round(n))) : 300
    graph.updateWidget(props.id, 'timeoutSec', clamped)
  },
})

const note = computed({
  get: () => String(props.data.widgets.note ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'note', v),
})

const sheets = computed<ContactSheetPreview[]>(() => {
  const raw = String(props.data.outputs?.SHEETS || props.data.widgets.sheetsJson || '').trim()
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (x): x is ContactSheetPreview =>
          Boolean(x && typeof x === 'object' && typeof (x as ContactSheetPreview).url === 'string'),
      )
    }
  } catch {
    /* ignore */
  }
  return []
})

const totalFrames = computed(() =>
  sheets.value.reduce((acc, s) => acc + (Number(s.frameCount) || 0), 0),
)
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex min-h-0 flex-1 flex-col gap-2" @mousedown.stop>
        <!-- 视觉模型选择（复用读视频能力） -->
        <a-select
          v-model:value="model"
          size="small"
          class="w-full shrink-0 text-[10.5px]"
          title="视频理解视觉模型"
          show-search
          option-filter-prop="label"
        >
          <a-select-option v-if="visionModelGroups.length === 0" value="" label="未配置视觉模型">未配置视觉模型</a-select-option>
          <a-select-opt-group v-for="group in visionModelGroups" :key="group.id" :label="group.name">
            <a-select-option v-for="m in group.models" :key="m.id" :value="m.id" :label="m.name || m.id">
              {{ m.name || m.id }}
            </a-select-option>
          </a-select-opt-group>
        </a-select>

        <!-- 默认录屏规格与超时配置 -->
        <div class="flex flex-wrap items-center justify-between gap-1.5 rounded-lg bg-ui-950/75 px-2 py-1.5 text-[10px] text-ui-300">
          <div class="flex items-center gap-1" title="单次精看（fine）允许的最大时间区间">
            <span class="text-ui-500">精看≤</span>
            <a-input-number
              size="small"
              :min="15"
              :max="180"
              :step="5"
              :value="fineScanMaxSec"
              class="mono w-[52px] text-[10px]"
              @update:value="(val: any) => { fineScanMaxSec = Number(val) }"
            />
            <span class="text-ui-500">秒</span>
          </div>

          <div class="flex items-center gap-1" title="单次最大下载/录制区间（上限 30 秒）">
            <span class="text-ui-500">下载≤</span>
            <a-input-number
              size="small"
              :min="5"
              :max="30"
              :step="1"
              :value="maxDownloadSec"
              class="mono w-[48px] text-[10px]"
              @update:value="(val: any) => { maxDownloadSec = Number(val) }"
            />
            <span class="text-ui-500">秒</span>
          </div>

          <div class="flex items-center gap-1" title="画质范围（下限 ~ 上限）">
            <a-select
              :value="clipMinHeight"
              size="small"
              class="w-[72px] text-[10px]"
              title="画质下限"
              @update:value="(val: any) => { clipMinHeight = Number(val) }"
            >
              <a-select-option v-for="opt in QUALITY_OPTIONS" :key="'min-' + opt.value" :value="opt.value">
                {{ opt.label }}
              </a-select-option>
            </a-select>
            <span class="text-ui-500">-</span>
            <a-select
              :value="clipMaxHeight"
              size="small"
              class="w-[72px] text-[10px]"
              title="画质上限"
              @update:value="(val: any) => { clipMaxHeight = Number(val) }"
            >
              <a-select-option v-for="opt in QUALITY_OPTIONS" :key="'max-' + opt.value" :value="opt.value">
                {{ opt.label }}
              </a-select-option>
            </a-select>
          </div>

          <label class="flex cursor-pointer items-center gap-1 text-[10px] text-ui-400">
            <span>原声</span>
            <a-switch v-model:checked="clipWithAudio" size="small" />
          </label>

          <div class="flex items-center gap-1">
            <span class="text-ui-500">超时</span>
            <input
              type="number"
              min="10"
              max="600"
              step="30"
              :value="timeoutSec"
              class="field mono h-[20px] w-[38px] rounded px-1 text-center text-[10px]"
              @change="timeoutSec = Number(($event.target as HTMLInputElement).value)"
            />
            <span class="text-ui-500">秒</span>
          </div>
        </div>

        <!-- 抓取偏好说明 -->
        <a-textarea
          v-model:value="note"
          :auto-size="{ minRows: 2, maxRows: 3 }"
          size="small"
          placeholder="抓取偏好（可选，例如常用站点、画面要求）"
          class="shrink-0 rounded-lg text-[10.5px]"
          @wheel.stop
        />

        <!-- 扫帧宫格预览（复用读视频预览体验） -->
        <div v-if="sheets.length > 0" class="flex min-h-0 flex-1 flex-col gap-1.5">
          <div class="flex shrink-0 items-center justify-between text-[10px] text-ui-400">
            <div class="flex items-center gap-1">
              <span class="flex items-center justify-center text-cyan-400">
                <Grid2x2 :size="11" />
              </span>
              <span>已扫 {{ totalFrames }} 帧 · {{ sheets.length }} 张宫格</span>
            </div>
            <span class="text-ui-500">点击放大</span>
          </div>

          <div class="min-h-0 flex-1 overflow-y-auto pr-0.5" @wheel.stop>
            <a-image-preview-group>
              <div class="grid grid-cols-2 gap-1.5">
                <div
                  v-for="(sheet, idx) in sheets"
                  :key="sheet.url + idx"
                  class="relative aspect-video overflow-hidden rounded-lg bg-ui-950/90"
                >
                  <a-image
                    :src="sheet.url"
                    :alt="`宫格 ${idx + 1}`"
                    class="block h-full w-full object-cover"
                  />
                  <div
                    class="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent px-1.5 py-0.5 text-[9px] text-white/90"
                  >
                    <span class="mono">{{ sheet.startLabel }}-{{ sheet.endLabel }}</span>
                    <span>{{ sheet.frameCount }}帧</span>
                  </div>
                </div>
              </div>
            </a-image-preview-group>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
