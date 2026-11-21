<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { MenuItem } from '@/types/menu'

const props = defineProps<{
  open: boolean
  x: number
  y: number
  items: MenuItem[]
}>()

const emit = defineEmits<{
  (event: 'select', id: string): void
  (event: 'close'): void
}>()

const root = ref<HTMLElement | null>(null)
const left = ref(0)
const top = ref(0)

/** Place the menu at the cursor, then nudge it back inside the viewport. */
watch(
  () => [props.open, props.x, props.y] as const,
  async ([open]) => {
    if (!open) return
    left.value = props.x
    top.value = props.y
    await nextTick()
    const rect = root.value?.getBoundingClientRect()
    if (!rect) return
    const margin = 8
    let nextLeft = props.x
    let nextTop = props.y
    if (nextLeft + rect.width > window.innerWidth - margin) {
      nextLeft = window.innerWidth - margin - rect.width
    }
    if (nextTop + rect.height > window.innerHeight - margin) {
      nextTop = window.innerHeight - margin - rect.height
    }
    left.value = Math.max(margin, nextLeft)
    top.value = Math.max(margin, nextTop)
  },
  { immediate: true },
)

function onKeydown(event: KeyboardEvent) {
  if (props.open && event.key === 'Escape') {
    // Keep the app-level Escape (clear selection) from also firing.
    event.stopImmediatePropagation()
    event.preventDefault()
    emit('close')
  }
}

function onPointerDown(event: PointerEvent) {
  if (!props.open) return
  if (!root.value?.contains(event.target as Node)) emit('close')
}

function closeOnViewportChange() {
  if (props.open) emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('blur', closeOnViewportChange)
  window.addEventListener('resize', closeOnViewportChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('blur', closeOnViewportChange)
  window.removeEventListener('resize', closeOnViewportChange)
})

function choose(item: MenuItem) {
  if (item.disabled || item.separator || item.header) return
  emit('select', item.id)
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      ref="root"
      class="animate-rise fixed z-[200] max-h-[calc(100vh-16px)] w-[224px] overflow-y-auto rounded-xl border border-line-strong bg-ui-850/95 p-1 shadow-float backdrop-blur-md"
      :style="{ left: `${left}px`, top: `${top}px` }"
      @contextmenu.prevent
    >
      <template v-for="(item, index) in items" :key="item.id || `sep-${index}`">
        <div v-if="item.separator" class="my-1.5" />

        <div
          v-else-if="item.header"
          class="px-2 pb-1 pt-1.5 text-[9.5px] font-medium uppercase tracking-[0.08em] text-ui-600"
        >
          {{ item.header }}
        </div>

        <button
          v-else
          class="group flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[11.5px] transition"
          :class="[
            item.danger
              ? 'text-danger hover:bg-danger/10'
              : 'text-ui-200 hover:bg-[var(--overlay-hover)] hover:text-ui-100',
            item.disabled && 'pointer-events-none opacity-40',
          ]"
          :disabled="item.disabled"
          @click="choose(item)"
        >
          <component :is="item.icon" v-if="item.icon" :size="12" class="shrink-0 opacity-75" />
          <span v-else class="size-3 shrink-0" />
          <span class="flex-1 truncate">{{ item.label }}</span>
          <span v-if="item.shortcut" class="mono text-[9.5px] text-ui-600">
            {{ item.shortcut }}
          </span>
        </button>
      </template>
    </div>
  </Teleport>
</template>
