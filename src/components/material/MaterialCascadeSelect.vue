<script setup lang="ts" generic="T extends string | number">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Check, ChevronDown, ChevronRight, Plus } from '@lucide/vue'
import type { CascadeOption } from './materialFormats'

const value = defineModel<T[]>({ default: () => [] })

const props = withDefaults(
  defineProps<{
    options: CascadeOption<T>[]
    placeholder?: string
    maxColumns?: number
    emptyText?: string
  }>(),
  { placeholder: '类型', maxColumns: 3, emptyText: '没有可选项' },
)

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)
const active = shallowRef<T[]>([])

const hasChildren = (node: CascadeOption<T>) => Boolean(node.children?.length)

const columns = computed(() => {
  const all: CascadeOption<T>[][] = [props.options]
  let nodes = props.options
  for (const id of active.value) {
    const hit = nodes.find((node) => node.value === id)
    const children = hit?.children ?? []
    if (!children.length) break
    all.push(children)
    nodes = children
  }
  const shown = all.slice(-Math.max(1, props.maxColumns))
  const offset = all.length - shown.length
  return shown.map((list, index) => ({ level: offset + index, list }))
})

function pathTo(
  target: T,
  nodes: CascadeOption<T>[] = props.options,
  trail: T[] = [],
): T[] | null {
  for (const node of nodes) {
    const next = [...trail, node.value]
    if (node.value === target) return next
    if (!node.children?.length) continue
    const hit = pathTo(target, node.children, next)
    if (hit) return hit
  }
  return null
}

function toggle(node: CascadeOption<T>) {
  if (node.disabled) return
  value.value = value.value.includes(node.value)
    ? value.value.filter((id) => id !== node.value)
    : [...value.value, node.value]
}

function onRow(node: CascadeOption<T>, level: number) {
  if (node.disabled) return
  if (!hasChildren(node)) {
    toggle(node)
    return
  }
  active.value = [...active.value.slice(0, level), node.value]
}

watch(open, (isOpen) => {
  if (!isOpen) {
    active.value = []
    return
  }
  for (const id of value.value) {
    const path = pathTo(id)
    if (path) {
      active.value = path
      return
    }
  }
  active.value = []
})

function onDocMouseDown(e: MouseEvent) {
  if (!open.value) return
  if (rootRef.value && !rootRef.value.contains(e.target as Node)) {
    open.value = false
  }
}

onMounted(() => document.addEventListener('mousedown', onDocMouseDown))
onBeforeUnmount(() => document.removeEventListener('mousedown', onDocMouseDown))
</script>

<template>
  <div ref="rootRef" class="relative inline-block">
    <button
      type="button"
      class="flex h-7 w-[132px] items-center gap-1.5 rounded-lg border bg-ui-900 px-2 text-[11px] transition"
      :class="
        open
          ? 'border-accent/65 text-ui-100'
          : 'border-line text-ui-300 hover:border-line-strong hover:text-ui-100'
      "
      @click="open = !open"
    >
      <Plus :size="11" class="shrink-0 text-ui-500" />
      <span class="min-w-0 flex-1 truncate text-left">{{ placeholder }}</span>
      <ChevronDown :size="11" class="shrink-0 text-ui-500 transition" :class="open && 'rotate-180'" />
    </button>

    <div
      v-if="open"
      class="absolute left-0 top-full z-50 mt-1.5 overflow-hidden rounded-xl border border-line-strong bg-ui-850 shadow-float"
    >
      <div v-if="options.length > 0" class="flex divide-x divide-line">
        <div
          v-for="col in columns"
          :key="col.level"
          class="max-h-[260px] w-[156px] overflow-y-auto p-1"
        >
          <div
            v-for="node in col.list"
            :key="String(node.value)"
            class="flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[11px] transition"
            :class="[
              active[col.level] === node.value
                ? 'bg-[var(--overlay-hover)] text-ui-100'
                : 'text-ui-300 hover:bg-[var(--overlay-soft)]',
              value.includes(node.value) && 'font-medium text-ui-100',
            ]"
            @click="onRow(node, col.level)"
          >
            <button
              type="button"
              class="grid size-3.5 shrink-0 place-items-center rounded border transition"
              :class="
                value.includes(node.value)
                  ? 'border-accent bg-accent text-white'
                  : 'border-line-strong bg-ui-950 text-transparent hover:border-ui-400'
              "
              @click.stop="toggle(node)"
            >
              <Check :size="9.5" />
            </button>
            <component
              :is="node.icon"
              v-if="node.icon"
              :size="11.5"
              class="shrink-0"
              :style="node.color ? { color: node.color } : undefined"
            />
            <span class="min-w-0 flex-1 truncate">{{ node.title }}</span>
            <ChevronRight v-if="hasChildren(node)" :size="11" class="shrink-0 text-ui-500" />
          </div>
        </div>
      </div>
      <div v-else class="px-6 py-5 text-center text-[11px] text-ui-500">{{ emptyText }}</div>
    </div>
  </div>
</template>
