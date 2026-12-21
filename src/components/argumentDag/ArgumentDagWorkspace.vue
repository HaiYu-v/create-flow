<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import ArgumentDagGraph from '@/components/argumentDag/ArgumentDagGraph.vue'
import AtomicNodePanel from '@/components/argumentDag/AtomicNodePanel.vue'
import type {
  ArgumentDagData,
  ArgumentRelationType,
  AtomicArgumentNode,
} from '@/types/argumentDag'

const props = defineProps<{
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
  (e: 'clear'): void
}>()

const containerRef = ref<HTMLDivElement | null>(null)
const leftPct = ref(props.compact ? 58 : 70)
const isDragging = ref(false)

function onSplitMove(e: PointerEvent) {
  const el = containerRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const pct = ((e.clientX - rect.left) / rect.width) * 100
  leftPct.value = Math.min(82, Math.max(24, pct))
}

function stopDrag() {
  if (!isDragging.value) return
  isDragging.value = false
  window.removeEventListener('pointermove', onSplitMove)
  window.removeEventListener('pointerup', stopDrag)
  window.removeEventListener('pointercancel', stopDrag)
  document.body.style.userSelect = ''
  document.body.style.cursor = ''
}

function startDrag(e: PointerEvent) {
  e.preventDefault()
  e.stopPropagation()
  isDragging.value = true
  document.body.style.userSelect = 'none'
  document.body.style.cursor = 'col-resize'
  window.addEventListener('pointermove', onSplitMove)
  window.addEventListener('pointerup', stopDrag)
  window.addEventListener('pointercancel', stopDrag)
}

onBeforeUnmount(() => {
  stopDrag()
})
</script>

<template>
  <div ref="containerRef" class="flex min-h-0 flex-1 overflow-hidden">
    <!-- 左侧：DAG Tree 力导/层级图 -->
    <div
      class="min-w-0 shrink-0 overflow-hidden"
      :style="{ width: `calc(${leftPct}% - 4px)` }"
    >
      <ArgumentDagGraph
        :dag="dag"
        :selected-id="selectedId"
        :compact="compact"
        @select="emit('select', $event)"
        @add-root="emit('add-root')"
        @clear="emit('clear')"
      />
    </div>

    <!-- 中间：可拖拽调整宽度的分隔条 -->
    <div
      class="nodrag nopan group flex w-2 shrink-0 cursor-col-resize items-center justify-center"
      title="拖拽调整左右宽度"
      @mousedown.stop.prevent
      @pointerdown="startDrag"
    >
      <div
        class="h-8 w-[3px] rounded-full transition"
        :class="
          isDragging
            ? 'h-14 bg-accent'
            : 'bg-ui-600/50 group-hover:h-12 group-hover:bg-accent/75'
        "
      />
    </div>

    <!-- 右侧：原子论点详情面板 -->
    <div class="min-w-0 flex-1 overflow-hidden">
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
