<script setup lang="ts">
import { useSettingsStore } from '@/stores/useSettingsStore'
import { cleanBaseUrl } from '@/services/http'
import { computed } from 'vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const latest = computed(() => {
  const url = String(props.data.widgets.latestAudio || '')
  return url.startsWith('/api/media/') ? cleanBaseUrl(settings.normalizedUrl) + url : url
})
const code = computed({
  get: () => String(props.data.widgets.code ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'code', v),
})

const note = computed({
  get: () => String(props.data.widgets.note ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'note', v),
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 音效脚本与最近生成的文件 -->
        <span class="text-[11px] text-ui-300">音效代码</span>
        <a-textarea v-model:value="code" class="mono nowheel" :auto-size="{ minRows: 3, maxRows: 8 }"
          placeholder="输入代码，或连接智能体生成音效" @keydown.stop @wheel.stop />
        <audio v-if="latest" class="h-8 w-full" controls preload="none" :src="latest" @wheel.stop />

        <!-- 风格偏好说明 -->
        <a-textarea
          v-model:value="note"
          :auto-size="{ minRows: 2, maxRows: 3 }"
          size="small"
          placeholder="音效偏好（可选）"
          class="rounded-lg text-[10.5px]"
          @wheel.stop
        />
      </div>
    </template>
  </BaseNode>
</template>
