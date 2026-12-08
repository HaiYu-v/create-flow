<script setup lang="ts">
import { computed } from 'vue'
import { Film, Link2 } from '@lucide/vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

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

const qualityOptions = [
  { label: '最高画质', value: 'best' },
  { label: '1080p', value: '1080p' },
  { label: '720p', value: '720p' },
]
</script>

<template>
  <!-- 继承 AgentNodeShell：自动复用顶部工具浮窗、执行模型与并发开关 -->
  <AgentNodeShell
    :id="id"
    :data="data"
    :selected="selected"
    :show-parallel-toggle="false"
    :show-connected-inputs="false"
    empty-tools-text="内置 yt-dlp / 直链 / FFmpeg HLS，也可从顶部连入 Ego 浏览器、Python 或 API 工具"
  >
    <!-- 模型行右侧扩展：画质偏好 + 最大步数 -->
    <template #model-row-extra="{ maxSteps, setMaxSteps }">
      <div class="w-[74px] shrink-0">
        <a-select
          v-model:value="quality"
          :options="qualityOptions"
          size="small"
          class="w-full"
          title="画质偏好"
        />
      </div>
      <a-input-number
        :value="maxSteps"
        :min="2"
        :max="500"
        size="small"
        :style="{ width: '48px' }"
        class="mono shrink-0"
        title="ReAct 最大步数"
        @update:value="(v: unknown) => setMaxSteps(Number(v) || 200)"
      />
    </template>

    <!-- 视频链接输入 + 内联视频预览 -->
    <div class="nodrag nopan flex flex-col gap-2" @mousedown.stop>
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
  </AgentNodeShell>
</template>
