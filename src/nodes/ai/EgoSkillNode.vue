<script setup lang="ts">
import { computed } from 'vue'
import { Globe } from '@lucide/vue'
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
    return Number.isFinite(n) && n >= 10 ? Math.min(300, Math.round(n)) : 60
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(10, Math.min(300, Math.round(n))) : 60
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
      <div class="mt-2 space-y-2">
        <div class="flex items-center justify-between gap-2 rounded-lg border border-line bg-ui-950/70 px-2 py-1.5">
          <div class="flex items-center gap-1.5 text-[10px] text-cyan-300">
            <Globe :size="11" class="shrink-0" />
            <span>ego-browser 技能包</span>
          </div>
          <div class="flex items-center gap-1 text-[9px] text-ui-500">
            <span>超时</span>
            <input
              type="number"
              min="10"
              max="300"
              step="10"
              :value="timeoutSec"
              class="nodrag nopan field mono h-[20px] w-[42px] px-1 text-center text-[9.5px] text-ui-200"
              @mousedown.stop
              @change="timeoutSec = Number(($event.target as HTMLInputElement).value)"
            />
            <span>秒</span>
          </div>
        </div>

        <div>
          <div class="mb-0.5 text-[9px] text-ui-500">补充说明（可选，注入到 ReAct 提示词）</div>
          <textarea
            v-model="note"
            rows="2"
            spellcheck="false"
            placeholder="例如：优先复用已有标签页、常用网址或风控约束…"
            class="nodrag nopan field field-compact !h-auto min-h-[44px] w-full resize-none px-2 py-1 text-[10px] leading-[1.45]"
            @mousedown.stop
            @wheel.stop
          />
        </div>
      </div>
    </template>
  </BaseNode>
</template>
