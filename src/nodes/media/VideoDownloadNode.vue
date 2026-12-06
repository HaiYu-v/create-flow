<script setup lang="ts">
import { computed } from 'vue'
import { Film, Link2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import { useReactNode } from '@/composables/useReactNode'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

const {
  textModelGroups,
  model,
  maxSteps,
  connectedTools,
  toolBadgeClass,
  getToolNote,
  setToolNote,
} = useReactNode(
  () => props.id,
  () => props.data,
  { toolHandles: ['tools'], defaultMaxSteps: 200, preferOnlineModel: true },
)

const url = computed({
  get: () => String(props.data.widgets.url ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'url', v),
})

const quality = computed({
  get: () => String(props.data.widgets.quality ?? 'best'),
  set: (v: string) => graph.updateWidget(props.id, 'quality', v),
})

const hasUpstreamUrl = computed(() =>
  graph.edges.some((e) => e.target === props.id && e.targetHandle === 'url'),
)

const videoUrl = computed(() => props.data.outputs?.VIDEO || props.data.preview || '')

const videoMeta = computed<{ title?: string; sizeBytes?: number; method?: string } | null>(() => {
  const raw = props.data.outputs?.META
  if (!raw) return null
  try {
    return JSON.parse(raw) as { title?: string; sizeBytes?: number; method?: string }
  } catch {
    return null
  }
})

const sizeText = computed(() => {
  const bytes = videoMeta.value?.sizeBytes
  if (!bytes || bytes <= 0) return ''
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部右上角：已连接扩展工具浮窗 -->
    <template #header-actions>
      <ReactToolList
        :tools="connectedTools"
        :tool-badge-class="toolBadgeClass"
        :get-tool-note="getToolNote"
        :set-tool-note="setToolNote"
        empty-text="内置 yt-dlp / 直链 / FFmpeg HLS，也可从顶部连入 Ego 浏览器、Python 或 API 工具"
      />
    </template>

    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 模型 + 画质 + 最大步数 -->
        <div class="grid grid-cols-[minmax(0,1fr)_68px_42px] gap-1">
          <select
            v-model="model"
            class="field h-[24px] w-full px-1.5 text-[10px]"
            title="ReAct 执行模型"
          >
            <option v-if="textModelGroups.length === 0" value="">未配置模型</option>
            <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
              <option v-for="m in group.models" :key="m.id" :value="m.id">
                {{ m.name || m.id }}
              </option>
            </optgroup>
          </select>

          <select
            v-model="quality"
            class="field h-[24px] w-full px-1 text-[10px]"
            title="画质偏好"
          >
            <option value="best">最高画质</option>
            <option value="1080p">1080p</option>
            <option value="720p">720p</option>
          </select>

          <input
            type="number"
            min="2"
            max="30"
            step="1"
            :value="maxSteps"
            title="ReAct 最大步数"
            class="field mono h-[24px] w-full px-1 text-center text-[10px]"
            @change="maxSteps = Number(($event.target as HTMLInputElement).value)"
          />
        </div>

        <!-- 视频链接输入 -->
        <div class="relative">
          <a-input
            v-model:value="url"
            size="small"
            :disabled="hasUpstreamUrl"
            :placeholder="hasUpstreamUrl ? '已由上游「链接」端口传入' : '粘贴视频网页链接或直链…'"
          >
            <template #prefix>
              <Link2 :size="11" class="text-ui-500" />
            </template>
          </a-input>
        </div>

        <!-- 已下载视频内联预览 -->
        <div v-if="videoUrl" class="overflow-hidden rounded-lg bg-ui-950/90">
          <video
            :src="videoUrl"
            controls
            preload="metadata"
            class="max-h-[180px] w-full bg-black object-contain"
          />
          <div
            v-if="videoMeta?.title || sizeText || videoMeta?.method"
            class="flex items-center justify-between gap-2 px-2 py-1 text-[10px] text-ui-400"
          >
            <span class="flex min-w-0 items-center gap-1 truncate">
              <Film :size="10.5" class="shrink-0 text-accent-hi" />
              <span class="truncate">{{ videoMeta?.title || '已缓存视频' }}</span>
            </span>
            <span class="mono shrink-0 text-ui-500">
              {{ [videoMeta?.method, sizeText].filter(Boolean).join(' · ') }}
            </span>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
