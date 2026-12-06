<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useVueFlow } from '@vue-flow/core'
import { Group, Lock, Ungroup, Unlock } from '@lucide/vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const confirm = useConfirmStore()
const toast = useToastStore()
const { viewport } = useVueFlow()
const rootEl = ref<HTMLElement | null>(null)

function startResize(axis: 'e' | 's' | 'se', event: MouseEvent) {
  event.stopPropagation()
  event.preventDefault()
  const el = rootEl.value
  if (!el) return

  graph.captureHistorySnapshot()
  const startX = event.clientX
  const startY = event.clientY
  const startW = el.offsetWidth
  const startH = el.offsetHeight

  const onMove = (e: MouseEvent) => {
    const zoom = viewport.value.zoom || 1
    const dx = (e.clientX - startX) / zoom
    const dy = (e.clientY - startY) / zoom
    const nextW = axis === 'e' || axis === 'se' ? Math.max(260, Math.round(startW + dx)) : startW
    const nextH = axis === 's' || axis === 'se' ? Math.max(160, Math.round(startH + dy)) : startH
    graph.resizeNode(props.id, nextW, nextH)
  }

  const onUp = () => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }

  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}
const isSelected = computed(() => props.selected === true || graph.selectedNodeId === props.id)
const locked = computed(() => props.data.locked === true)
const childCount = computed(() => graph.nodes.filter((n) => n.parentNode === props.id).length)

const editing = ref(false)
const draft = ref('')
const titleInput = ref<HTMLInputElement | null>(null)

function startEdit() {
  draft.value = props.data.title
  editing.value = true
  nextTick(() => {
    titleInput.value?.focus()
    titleInput.value?.select()
  })
}

function commitEdit() {
  if (!editing.value) return
  editing.value = false
  const trimmed = draft.value.trim()
  if (trimmed && trimmed !== props.data.title) {
    graph.renameNode(props.id, trimmed)
  }
}

function cancelEdit() {
  editing.value = false
}

async function requestUngroup() {
  const ok = await confirm.ask({
    title: `解散分组「${props.data.title}」？`,
    message: '解散后组内节点和连线会保留在当前画布位置。',
    confirmLabel: '解散分组',
  })
  if (!ok) return
  graph.ungroup(props.id)
  toast.push('info', '已解散分组', props.data.title)
}
</script>

<template>
  <div
    ref="rootEl"
    class="group pointer-events-none relative flex h-full w-full flex-col rounded-2xl border transition-[border-color,box-shadow,background-color] duration-150"
    :class="[
      locked
        ? 'border-warn/45 bg-warn/[0.035]'
        : isSelected
          ? 'border-accent/60 bg-accent/[0.045] shadow-[0_0_0_1px_rgba(86,134,254,0.2)]'
          : 'border-dashed border-line-strong bg-[var(--overlay-faint)] hover:border-ui-500',
    ]"
  >
    <header
      class="group-drag-handle pointer-events-auto flex h-9 shrink-0 cursor-grab items-center gap-2 px-3 active:cursor-grabbing"
    >
      <span
        class="grid size-5 shrink-0 place-items-center rounded-md bg-[var(--overlay-soft)]"
        :class="locked ? 'text-warn' : 'text-accent-hi'"
      >
        <Group :size="12" />
      </span>

      <div class="min-w-0 flex-1">
        <input
          v-if="editing"
          ref="titleInput"
          v-model="draft"
          class="nodrag nopan w-full max-w-[200px] rounded border border-accent/60 bg-ui-900 px-1.5 py-0.5 text-[12px] font-medium text-ui-100 focus:outline-none"
          spellcheck="false"
          @mousedown.stop
          @keydown.enter.prevent="commitEdit"
          @keydown.escape.prevent.stop="cancelEdit"
          @blur="commitEdit"
        />
        <span
          v-else
          class="cursor-text truncate text-[12px] font-medium text-ui-200"
          title="双击重命名分组"
          @dblclick.stop="startEdit"
        >
          {{ data.title }}
        </span>
      </div>

      <span class="mono shrink-0 text-[9.5px] text-ui-500">{{ childCount }} 个节点</span>

      <button
        class="nodrag nopan inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[10px] transition"
        :class="
          locked
            ? 'bg-warn/15 text-warn hover:bg-warn/25'
            : 'text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
        "
        :title="locked ? '解锁组内节点位置' : '锁定组内节点位置（仍可整体拖动分组）'"
        @mousedown.stop
        @click.stop="graph.toggleGroupLock(id)"
      >
        <Lock v-if="locked" :size="11" />
        <Unlock v-else :size="11" />
        <span>{{ locked ? '已锁定' : '锁定' }}</span>
      </button>

      <button
        class="nodrag nopan grid size-6 shrink-0 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
        title="解散分组"
        @mousedown.stop
        @click.stop="requestUngroup"
      >
        <Ungroup :size="11" />
      </button>
    </header>

    <!-- resize handles -->
    <div
      class="nodrag nopan pointer-events-auto absolute bottom-3 right-0 top-9 w-[6px] cursor-ew-resize"
      title="拖动调整分组宽度"
      @mousedown="startResize('e', $event)"
    />
    <div
      class="nodrag nopan pointer-events-auto absolute bottom-0 left-3 right-3 h-[6px] cursor-ns-resize"
      title="拖动调整分组高度"
      @mousedown="startResize('s', $event)"
    />
    <div
      class="nodrag nopan pointer-events-auto absolute bottom-0 right-0 grid size-4 cursor-nwse-resize place-items-end p-[4px] opacity-0 transition-opacity group-hover:opacity-100"
      title="拖动调整分组大小"
      @mousedown="startResize('se', $event)"
    >
      <svg viewBox="0 0 8 8" class="size-2 text-ui-500">
        <path d="M7 1L1 7M7 4.5L4.5 7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
      </svg>
    </div>
  </div>
</template>
