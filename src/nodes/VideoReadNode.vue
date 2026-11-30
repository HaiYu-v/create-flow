<script setup lang="ts">
import { computed, watchEffect } from 'vue'
import { Film, Grid2x2, Sparkles } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { renderMarkdown } from '@/utils/markdown'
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

const visionModelGroups = computed(() =>
  modelStore.groupedModelsFor('text'),
)

const model = computed({
  get: () => String(props.data.widgets.model ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'model', v),
})

// 自动选中首个可用的多模态/对话模型（若旧值属于纯生图模型也会自动纠正）
watchEffect(() => {
  const allIds = visionModelGroups.value.flatMap((g) => g.models.map((m) => m.id))
  if (allIds.length > 0 && (!model.value || !allIds.includes(model.value))) {
    graph.updateWidget(props.id, 'model', allIds[0])
  }
})

const quality = computed({
  get: () => String(props.data.widgets.quality ?? 'standard'),
  set: (v: string) => graph.updateWidget(props.id, 'quality', v),
})

const mode = computed({
  get: () => String(props.data.widgets.mode ?? 'grid'),
  set: (v: string) => graph.updateWidget(props.id, 'mode', v),
})

const maxSheets = computed({
  get: () => Number(props.data.widgets.maxSheets ?? 6) || 6,
  set: (v: number) => {
    const n = Number.isFinite(v) ? Math.min(20, Math.max(1, Math.round(v))) : 6
    graph.updateWidget(props.id, 'maxSheets', n)
  },
})

const prompt = computed({
  get: () => String(props.data.widgets.prompt ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'prompt', v),
})

const hasUpstreamVideo = computed(() =>
  graph.edges.some((e) => e.target === props.id && e.targetHandle === 'video'),
)

const sheets = computed<ContactSheetPreview[]>(() => {
  const raw = String(props.data.outputs?.SHEETS || props.data.widgets.sheetsJson || '').trim()
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (x): x is ContactSheetPreview => Boolean(x && typeof x === 'object' && typeof (x as ContactSheetPreview).url === 'string'),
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

const analysisText = computed(() => (props.data.outputs?.TEXT || props.data.previewText || '').trim())
const analysisHtml = computed(() => (analysisText.value ? renderMarkdown(analysisText.value) : ''))
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 视觉模型选择 + 清晰度 + 模式 + 宫格上限 -->
        <div class="grid grid-cols-[minmax(0,1fr)_64px_56px_42px] gap-1">
          <select
            v-model="model"
            class="field h-[24px] w-full px-1.5 text-[10px]"
            title="视觉分析模型"
          >
            <option v-if="visionModelGroups.length === 0" value="">未配置视觉模型</option>
            <optgroup v-for="group in visionModelGroups" :key="group.id" :label="group.name">
              <option v-for="m in group.models" :key="m.id" :value="m.id">
                {{ m.name || m.id }}
              </option>
            </optgroup>
          </select>

          <select
            v-model="quality"
            class="field h-[24px] w-full px-1 text-[10px]"
            title="画布清晰度（对齐 42px patch 网格）"
          >
            <option value="low">省流</option>
            <option value="standard">标准</option>
            <option value="high">高清</option>
          </select>

          <select
            v-model="mode"
            class="field h-[24px] w-full px-1 text-[10px]"
            title="抽帧模式：宫格拼图 / 单帧场景"
          >
            <option value="grid">宫格</option>
            <option value="scene">单帧</option>
          </select>

          <input
            type="number"
            min="1"
            max="20"
            step="1"
            :value="maxSheets"
            title="最多生成张数（1-20）"
            class="field mono h-[24px] w-full px-1 text-center text-[10px]"
            @change="maxSheets = Number(($event.target as HTMLInputElement).value)"
          />
        </div>

        <!-- 分析提示词 -->
        <a-textarea
          v-model:value="prompt"
          :auto-size="{ minRows: 2, maxRows: 4 }"
          size="small"
          placeholder="分析要求（可选），例如：按时间线总结画面内容、提取字幕文字与重点步骤…"
          class="text-[11px]"
        />

        <!-- 输入状态提示 -->
        <div
          v-if="!hasUpstreamVideo && sheets.length === 0"
          class="flex items-center gap-1.5 rounded-lg bg-ui-900/60 px-2.5 py-1.5 text-[10.5px] text-ui-400"
        >
          <span class="flex items-center justify-center text-sky-400">
            <Film :size="12" />
          </span>
          <span>可连入上游视频直接分析，或从顶部「技能」口连入智能体按需读视频 / 单帧精看</span>
        </div>

        <!-- 抽帧宫格缩略图预览区 -->
        <div v-if="sheets.length > 0" class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between text-[10px] text-ui-400">
            <div class="flex items-center gap-1">
              <span class="flex items-center justify-center text-sky-400">
                <Grid2x2 :size="11" />
              </span>
              <span>已提取 {{ totalFrames }} 帧 · {{ sheets.length }} 张{{ mode === 'scene' ? '场景图' : '宫格图' }}</span>
            </div>
            <span class="text-ui-500">点击放大</span>
          </div>

          <a-image-preview-group>
            <div class="grid grid-cols-2 gap-1.5">
              <div
                v-for="(sheet, idx) in sheets"
                :key="sheet.url + idx"
                class="relative overflow-hidden rounded-lg bg-ui-950/90"
              >
                <a-image
                  :src="sheet.url"
                  :alt="`宫格 ${idx + 1}`"
                  class="block h-[76px] w-full object-cover"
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

        <!-- 视觉分析结果预览 -->
        <div
          v-if="analysisText"
          class="max-h-[180px] overflow-y-auto rounded-lg bg-ui-900/75 px-2.5 py-2 text-[11px] leading-relaxed text-ui-200"
          @wheel.stop
        >
          <div class="mb-1 flex items-center gap-1 text-[10px] font-medium text-sky-400">
            <span class="flex items-center justify-center">
              <Sparkles :size="11" />
            </span>
            <span>视频分析结果</span>
          </div>
          <div class="cf-md text-[11px]" v-html="analysisHtml" />
        </div>
      </div>
    </template>
  </BaseNode>
</template>
