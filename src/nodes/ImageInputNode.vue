<script setup lang="ts">
import { computed } from 'vue'
import { ImagePlus } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const file = computed(() => String(props.data.widgets.file ?? ''))
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          v-if="file"
          class="min-h-[60px] flex-1 overflow-hidden rounded-lg border border-line bg-ui-950"
          :class="!data.height && 'aspect-square'"
        >
          <img :src="file" alt="输入图片" class="block size-full object-cover" />
        </div>
        <div
          v-else
          class="grid min-h-[60px] w-full flex-1 place-items-center rounded-lg border border-dashed border-line-strong bg-[var(--overlay-faint)]"
          :class="!data.height && 'aspect-[4/3]'"
        >
          <div class="flex flex-col items-center gap-1.5 text-ui-600">
            <ImagePlus :size="17" :stroke-width="1.7" />
            <span class="text-[10px]">在右侧选择图片</span>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
