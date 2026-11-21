<script setup lang="ts">
import { computed } from 'vue'
import BaseNode from './BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const text = computed(() => String(props.data.widgets.text ?? ''))

function onInput(event: Event) {
  graph.updateWidget(props.id, 'text', (event.target as HTMLTextAreaElement).value)
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-1.5 flex min-h-0 flex-1 flex-col overflow-hidden">
        <textarea
          class="nodrag nopan min-h-[36px] w-full flex-1 resize-none rounded-lg border border-line bg-ui-950/60 px-2 py-1.5 text-[11px] leading-[1.6] text-ui-200 placeholder:text-ui-600 focus:border-accent/50 focus:outline-none"
          :rows="data.height ? undefined : 3"
          spellcheck="false"
          placeholder="写点什么…"
          :value="text"
          @mousedown.stop
          @wheel.stop
          @input="onInput"
        />
        <div class="mt-1 flex shrink-0 items-center justify-between text-[9px] text-ui-600">
          <span>{{ text.length }} 字符</span>
          <span v-if="text.trim()">已就绪</span>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
