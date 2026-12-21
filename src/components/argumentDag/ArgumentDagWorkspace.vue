<script setup lang="ts">
import ArgumentDagGraph from '@/components/argumentDag/ArgumentDagGraph.vue'
import AtomicNodePanel from '@/components/argumentDag/AtomicNodePanel.vue'
import type {
  ArgumentDagData,
  ArgumentRelationType,
  AtomicArgumentNode,
} from '@/types/argumentDag'

defineProps<{
  dag: ArgumentDagData
  selectedId: string | null
  compact?: boolean
}>()

const emit = defineEmits<{
  (e: 'select', nodeId: string | null): void
  (e: 'add-root'): void
  (e: 'add-child', parentId: string): void
  (e: 'update-node', node: AtomicArgumentNode): void
  (e: 'delete-node', nodeId: string): void
  (
    e: 'add-link',
    payload: { source: string; target: string; relation: ArgumentRelationType; label?: string },
  ): void
  (e: 'delete-link', linkId: string): void
}>()
</script>

<template>
  <div class="flex min-h-0 flex-1 gap-2 overflow-hidden">
    <!-- 左侧：DAG Tree 力导/层级图 -->
    <div class="min-w-0 flex-[1.25] overflow-hidden">
      <ArgumentDagGraph
        :dag="dag"
        :selected-id="selectedId"
        :compact="compact"
        @select="emit('select', $event)"
        @add-root="emit('add-root')"
      />
    </div>

    <!-- 右侧：原子论点详情面板 -->
    <div
      class="min-w-0 overflow-hidden"
      :class="compact ? 'w-[260px] shrink-0' : 'w-[360px] shrink-0'"
    >
      <AtomicNodePanel
        :dag="dag"
        :selected-id="selectedId"
        @update-node="emit('update-node', $event)"
        @add-child="emit('add-child', $event)"
        @delete-node="emit('delete-node', $event)"
        @add-link="emit('add-link', $event)"
        @delete-link="emit('delete-link', $event)"
        @select="emit('select', $event)"
      />
    </div>
  </div>
</template>
