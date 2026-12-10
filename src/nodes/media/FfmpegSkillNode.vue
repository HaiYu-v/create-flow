<script setup lang="ts">
import { computed } from 'vue'
import { Scissors } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

const timeoutSec = computed({
  get: () => {
    const n = Number(props.data.widgets.timeoutSec)
    return Number.isFinite(n) && n >= 15 ? Math.min(600, Math.round(n)) : 120
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(15, Math.min(600, Math.round(n))) : 120
    graph.updateWidget(props.id, 'timeoutSec', clamped)
  },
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
        <!-- 顶部状态与超时设置 -->
        <div class="flex items-center justify-between gap-2 rounded-lg bg-ui-950/75 px-2 py-1.5">
          <div class="flex items-center gap-1.5 text-[10px] text-amber-300">
            <span class="flex items-center justify-center">
              <Scissors :size="11" />
            </span>
            <span>FFmpeg 沙箱</span>
          </div>
          <div class="flex items-center gap-1 text-[10px] text-ui-400">
            <span class="text-ui-500">超时</span>
            <input
              type="number"
              min="15"
              max="600"
              step="15"
              :value="timeoutSec"
              class="field mono h-[20px] w-[42px] rounded px-1 text-center text-[10px] text-ui-200"
              @change="timeoutSec = Number(($event.target as HTMLInputElement).value)"
            />
            <span class="text-ui-500">秒</span>
          </div>
        </div>

        <!-- 裁剪/处理偏好说明 -->
        <a-textarea
          v-model:value="note"
          :auto-size="{ minRows: 2, maxRows: 3 }"
          size="small"
          placeholder="处理偏好（可选，如默认 1080p、竖屏 9:16、去黑边…）"
          class="rounded-lg text-[10.5px]"
          @wheel.stop
        />
      </div>
    </template>
  </BaseNode>
</template>
