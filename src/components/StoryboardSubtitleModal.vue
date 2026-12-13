<script lang="ts">
export interface StoryboardSubtitleStyle {
  posX: number
  posY: number
  fontSizePct: number
  color: string
  outlineColor: string
  outlineWidth: number
  bold: boolean
}

export const DEFAULT_SUBTITLE_STYLE: StoryboardSubtitleStyle = {
  posX: 50,
  posY: 66,
  fontSizePct: 5.6,
  color: '#FFD83D',
  outlineColor: '#000000',
  outlineWidth: 3.2,
  bold: true,
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RotateCcw, Subtitles } from '@lucide/vue'

export type SubtitleAspectRatio = '16:9' | '4:3' | '3:4' | '9:16'

const props = defineProps<{
  open: boolean
  modelValue: StoryboardSubtitleStyle
  previewImage?: string
  sampleText?: string
  aspectRatio?: SubtitleAspectRatio
}>()

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'update:modelValue', value: StoryboardSubtitleStyle): void
}>()

const COLOR_PRESETS = [
  { label: '经典黄', value: '#FFD83D' },
  { label: '纯白', value: '#FFFFFF' },
  { label: '亮橙', value: '#FF9F1C' },
  { label: '荧光绿', value: '#5CE65C' },
  { label: '天青蓝', value: '#5CD6FF' },
  { label: '珊瑚粉', value: '#FF7A90' },
]

const OUTLINE_PRESETS = [
  { label: '黑边', value: '#000000' },
  { label: '深棕', value: '#2B1810' },
  { label: '藏蓝', value: '#0F172A' },
  { label: '白边', value: '#FFFFFF' },
]

const draft = ref<StoryboardSubtitleStyle>({ ...DEFAULT_SUBTITLE_STYLE })
const aspectMode = ref<SubtitleAspectRatio>(props.aspectRatio ?? '9:16')
const stageEl = ref<HTMLElement | null>(null)
const stageW = ref(240)
const stageH = ref(426)
const dragging = ref(false)
const resizing = ref(false)
const snappedX = ref(false)
let stageObserver: ResizeObserver | null = null

const stageAspectClass = computed(() => {
  switch (aspectMode.value) {
    case '16:9':
      return 'w-full max-w-[370px] aspect-video'
    case '4:3':
      return 'w-full max-w-[340px] aspect-[4/3]'
    case '3:4':
      return 'h-[370px] aspect-[3/4]'
    case '9:16':
    default:
      return 'h-[390px] aspect-[9/16]'
  }
})

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      draft.value = { ...DEFAULT_SUBTITLE_STYLE, ...props.modelValue }
      if (props.aspectRatio) {
        aspectMode.value = props.aspectRatio
      } else if (props.previewImage) {
        const img = new Image()
        img.onload = () => {
          const r = img.naturalWidth / Math.max(1, img.naturalHeight)
          if (r >= 1.55) aspectMode.value = '16:9'
          else if (r >= 1.1) aspectMode.value = '4:3'
          else if (r >= 0.68) aspectMode.value = '3:4'
          else aspectMode.value = '9:16'
        }
        img.src = props.previewImage
      }
    }
  },
  { immediate: true },
)

function attachObserver() {
  stageObserver?.disconnect()
  if (!stageEl.value) return
  const update = () => {
    if (!stageEl.value) return
    stageW.value = stageEl.value.clientWidth || 240
    stageH.value = stageEl.value.clientHeight || 426
  }
  update()
  stageObserver = new ResizeObserver(update)
  stageObserver.observe(stageEl.value)
}

watch(stageEl, () => attachObserver())
onMounted(() => attachObserver())
onBeforeUnmount(() => stageObserver?.disconnect())

function commit() {
  emit('update:modelValue', { ...draft.value })
}

function resetDefault() {
  draft.value = { ...DEFAULT_SUBTITLE_STYLE }
  commit()
}

const displaySample = computed(() => {
  const txt = (props.sampleText ?? '').trim()
  if (!txt) return '请停留3秒，向英雄致敬'
  const firstClause = txt.split(/[。！？!?\n]+/)[0]?.trim() || txt
  return firstClause.slice(0, 18)
})

const previewFontPx = computed(() => {
  const base = Math.min(stageW.value, stageH.value)
  return Math.max(10, base * (draft.value.fontSizePct / 100))
})

const previewStrokePx = computed(() => {
  if (draft.value.outlineWidth <= 0) return 0
  return Math.max(0.6, draft.value.outlineWidth * (previewFontPx.value / 48) * 1.15)
})

const subtitleBoxStyle = computed(() => {
  const stroke = previewStrokePx.value
  const oc = draft.value.outlineColor
  const shadow =
    stroke > 0
      ? [
          `${-stroke}px ${-stroke}px 0 ${oc}`,
          `${stroke}px ${-stroke}px 0 ${oc}`,
          `${-stroke}px ${stroke}px 0 ${oc}`,
          `${stroke}px ${stroke}px 0 ${oc}`,
          `0 ${stroke}px 0 ${oc}`,
          `0 ${-stroke}px 0 ${oc}`,
          `${stroke}px 0 0 ${oc}`,
          `${-stroke}px 0 0 ${oc}`,
          `0 ${stroke * 1.4}px ${stroke * 1.8}px rgba(0,0,0,0.55)`,
        ].join(', ')
      : 'none'

  return {
    left: `${draft.value.posX}%`,
    top: `${draft.value.posY}%`,
    fontSize: `${previewFontPx.value.toFixed(1)}px`,
    color: draft.value.color,
    fontWeight: draft.value.bold ? '700' : '400',
    textShadow: shadow,
  }
})

function startDragPos(e: MouseEvent) {
  e.preventDefault()
  e.stopPropagation()
  const el = stageEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const startClientX = e.clientX
  const startClientY = e.clientY
  const initX = draft.value.posX
  const initY = draft.value.posY
  dragging.value = true

  const onMove = (ev: MouseEvent) => {
    const dxPct = ((ev.clientX - startClientX) / Math.max(1, rect.width)) * 100
    const dyPct = ((ev.clientY - startClientY) / Math.max(1, rect.height)) * 100
    let nextX = Math.max(8, Math.min(92, initX + dxPct))
    if (Math.abs(nextX - 50) < 2.2) {
      nextX = 50
      snappedX.value = true
    } else {
      snappedX.value = false
    }
    const nextY = Math.max(8, Math.min(94, initY + dyPct))
    draft.value.posX = Number(nextX.toFixed(1))
    draft.value.posY = Number(nextY.toFixed(1))
  }

  const onUp = () => {
    dragging.value = false
    snappedX.value = false
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    commit()
  }

  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

function startDragSize(e: MouseEvent) {
  e.preventDefault()
  e.stopPropagation()
  const startClientX = e.clientX
  const startClientY = e.clientY
  const initSize = draft.value.fontSizePct
  resizing.value = true

  const onMove = (ev: MouseEvent) => {
    const delta = (ev.clientX - startClientX) * 0.03 + (ev.clientY - startClientY) * 0.03
    const next = Math.max(2.5, Math.min(11, initSize + delta))
    draft.value.fontSizePct = Number(next.toFixed(1))
  }

  const onUp = () => {
    resizing.value = false
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    commit()
  }

  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

function close() {
  commit()
  emit('update:open', false)
}
</script>

<template>
  <a-modal
    :open="open"
    :width="690"
    centered
    :footer="null"
    @cancel="close"
  >
    <template #title>
      <div class="flex items-center gap-2 text-[13px] font-medium text-ui-100">
        <Subtitles :size="14" class="text-accent-hi" />
        <span>分镜视频字幕样式</span>
        <span class="text-[10.5px] font-normal text-ui-500">拖动字幕调整位置，拖动右下角手柄缩放字号</span>
      </div>
    </template>

    <div class="grid grid-cols-[minmax(0,1fr)_250px] gap-4 pt-1">
      <!-- 左侧：可拖动预览画布 -->
      <div class="flex flex-col items-center justify-center gap-2 rounded-xl border border-line bg-ui-950/70 p-3">
        <div class="flex w-full items-center justify-between text-[10px] text-ui-500">
          <span>预览画幅（{{ aspectMode }}）</span>
          <a-segmented
            v-model:value="aspectMode"
            size="small"
            :options="[
              { label: '16:9', value: '16:9' },
              { label: '4:3', value: '4:3' },
              { label: '3:4', value: '3:4' },
              { label: '9:16', value: '9:16' },
            ]"
          />
        </div>

            <div
              ref="stageEl"
              class="relative select-none overflow-hidden rounded-lg border border-line-strong bg-black shadow-lg"
              :class="stageAspectClass"
            >
              <img
                v-if="previewImage"
                :src="previewImage"
                class="pointer-events-none size-full object-cover"
                draggable="false"
              />
              <div
                v-else
                class="pointer-events-none size-full bg-gradient-to-b from-slate-800 via-slate-900 to-black"
              />

              <!-- 辅助参考线（水平/垂直中线） -->
              <div
                v-if="dragging || snappedX"
                class="pointer-events-none absolute inset-y-0 left-1/2 w-[1px] -translate-x-1/2"
                :class="snappedX ? 'bg-accent' : 'bg-white/25'"
              />
              <div
                v-if="dragging"
                class="pointer-events-none absolute inset-x-0 top-1/2 h-[1px] -translate-y-1/2 bg-white/25"
              />

              <!-- 可拖动 & 缩放的字幕块 -->
              <div
                class="group/sub absolute max-w-[90%] -translate-x-1/2 -translate-y-1/2 cursor-grab rounded border px-1.5 py-0.5 text-center leading-snug transition-[border-color] active:cursor-grabbing"
                :class="
                  dragging || resizing
                    ? 'border-accent bg-black/20'
                    : 'border-dashed border-white/35 hover:border-accent/80'
                "
                :style="subtitleBoxStyle"
                @mousedown="startDragPos"
              >
                <span class="pointer-events-none whitespace-nowrap" style="font-family: 'Microsoft YaHei', sans-serif">
                  {{ displaySample }}
                </span>

                <!-- 右下角缩放手柄 -->
                <div
                  class="absolute -bottom-1.5 -right-1.5 grid size-3.5 cursor-nwse-resize place-items-center rounded-full border border-white bg-accent shadow"
                  title="拖动调整字幕大小"
                  @mousedown="startDragSize"
                />
              </div>
            </div>

            <div class="mono text-[10px] text-ui-500">
              位置 X {{ draft.posX }}% · Y {{ draft.posY }}% · 字号 {{ draft.fontSizePct }}%
            </div>
          </div>

          <!-- 右侧：颜色、描边、大小、位置精调 -->
          <div class="flex flex-col gap-3.5">
            <!-- 字体颜色 -->
            <div>
              <div class="mb-1.5 flex items-center justify-between">
                <span class="text-[11px] font-medium text-ui-200">字体颜色</span>
                <span class="mono text-[10px] text-ui-500">{{ draft.color }}</span>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  v-for="c in COLOR_PRESETS"
                  :key="c.value"
                  type="button"
                  class="size-6 rounded-md border transition"
                  :class="
                    draft.color.toUpperCase() === c.value
                      ? 'scale-110 border-accent ring-2 ring-accent/40'
                      : 'border-white/20 hover:scale-105'
                  "
                  :style="{ background: c.value }"
                  :title="c.label"
                  @click="draft.color = c.value; commit()"
                />
                <label
                  class="grid size-6 cursor-pointer place-items-center overflow-hidden rounded-md border border-dashed border-ui-500 text-[10px] text-ui-400 hover:border-ui-300"
                  title="自定义字体颜色"
                >
                  <input
                    v-model="draft.color"
                    type="color"
                    class="size-8 cursor-pointer border-0 bg-transparent p-0"
                    @change="commit"
                  />
                </label>
              </div>
            </div>

            <!-- 描边颜色与粗细 -->
            <div>
              <div class="mb-1.5 flex items-center justify-between">
                <span class="text-[11px] font-medium text-ui-200">描边颜色</span>
                <span class="mono text-[10px] text-ui-500">{{ draft.outlineColor }}</span>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  v-for="c in OUTLINE_PRESETS"
                  :key="c.value"
                  type="button"
                  class="size-6 rounded-md border transition"
                  :class="
                    draft.outlineColor.toUpperCase() === c.value
                      ? 'scale-110 border-accent ring-2 ring-accent/40'
                      : 'border-white/25 hover:scale-105'
                  "
                  :style="{ background: c.value }"
                  :title="c.label"
                  @click="draft.outlineColor = c.value; commit()"
                />
                <label
                  class="grid size-6 cursor-pointer place-items-center overflow-hidden rounded-md border border-dashed border-ui-500"
                  title="自定义描边颜色"
                >
                  <input
                    v-model="draft.outlineColor"
                    type="color"
                    class="size-8 cursor-pointer border-0 bg-transparent p-0"
                    @change="commit"
                  />
                </label>
              </div>
              <div class="mt-2 flex items-center gap-2">
                <span class="w-12 shrink-0 text-[10.5px] text-ui-400">描边粗细</span>
                <a-slider
                  v-model:value="draft.outlineWidth"
                  :min="0"
                  :max="6"
                  :step="0.2"
                  class="flex-1"
                  @after-change="commit"
                />
                <span class="mono w-7 text-right text-[10px] text-ui-400">{{ draft.outlineWidth }}</span>
              </div>
            </div>

            <!-- 字体大小 -->
            <div>
              <div class="mb-1 flex items-center justify-between">
                <span class="text-[11px] font-medium text-ui-200">字幕大小</span>
                <span class="mono text-[10px] text-ui-400">{{ draft.fontSizePct }}%</span>
              </div>
              <a-slider
                v-model:value="draft.fontSizePct"
                :min="2.5"
                :max="11"
                :step="0.1"
                @after-change="commit"
              />
            </div>

            <!-- 位置快捷操作 -->
            <div>
              <div class="mb-1.5 flex items-center justify-between">
                <span class="text-[11px] font-medium text-ui-200">字幕位置</span>
                <span class="mono text-[10px] text-ui-400">Y {{ draft.posY }}%</span>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <a-button size="small" @click="draft.posX = 50; commit()">水平居中</a-button>
                <a-button size="small" @click="draft.posX = 50; draft.posY = 66; commit()">
                  居中偏下（默认）
                </a-button>
                <a-button size="small" @click="draft.posX = 50; draft.posY = 82; commit()">底部</a-button>
              </div>
            </div>

            <!-- 加粗 -->
            <a-checkbox v-model:checked="draft.bold" @change="commit">
              <span class="text-[11px]">字体加粗</span>
            </a-checkbox>

            <div class="mt-auto flex items-center justify-between border-t border-line pt-3">
              <a-button type="text" size="small" class="inline-flex items-center gap-1" @click="resetDefault">
                <RotateCcw :size="11" />
                恢复默认
              </a-button>
              <a-button type="primary" size="small" @click="close">完成</a-button>
            </div>
          </div>
        </div>
  </a-modal>
</template>
