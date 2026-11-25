<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Check, ChevronDown, ChevronRight, Plus } from '@lucide/vue'
import {
  TAG_MODE_LABEL,
  type CascadeOption,
  type TagFilterMode,
  type TagGroupFilter,
} from './materialFormats'

const filter = defineModel<TagGroupFilter>({ required: true })
const mode = defineModel<TagFilterMode>('mode', { default: 'all' })

const props = withDefaults(
  defineProps<{
    options: CascadeOption<number>[]
    placeholder?: string
    maxColumns?: number
    emptyText?: string
  }>(),
  { placeholder: '标签', maxColumns: 3, emptyText: '没有可选的标签' },
)

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)
const active = shallowRef<number[]>([])

const tabs = (Object.keys(TAG_MODE_LABEL) as TagFilterMode[]).map((key) => ({
  key,
  label: TAG_MODE_LABEL[key],
}))

const checkedIds = computed(() => {
  if (mode.value === 'any') return filter.value.includeAny
  if (mode.value === 'not') return filter.value.exclude
  return filter.value.includeAll
})

const hasChildren = (node: CascadeOption<number>) => Boolean(node.children?.length)

const columns = computed(() => {
  const all: CascadeOption<number>[][] = [props.options]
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
  target: number,
  nodes: CascadeOption<number>[] = props.options,
  trail: number[] = [],
): number[] | null {
  for (const node of nodes) {
    const next = [...trail, node.value]
    if (node.value === target) return next
    if (!node.children?.length) continue
    const hit = pathTo(target, node.children, next)
    if (hit) return hit
  }
  return null
}

function toggle(id: number) {
  const wasChecked = checkedIds.value.includes(id)
  const next: TagGroupFilter = {
    includeAll: filter.value.includeAll.filter((item) => item !== id),
    includeAny: filter.value.includeAny.filter((item) => item !== id),
    exclude: filter.value.exclude.filter((item) => item !== id),
  }
  if (!wasChecked) {
    if (mode.value === 'any') next.includeAny = [...next.includeAny, id]
    else if (mode.value === 'not') next.exclude = [...next.exclude, id]
    else next.includeAll = [...next.includeAll, id]
  }
  filter.value = next
}

function onRow(node: CascadeOption<number>, level: number) {
  if (node.disabled) return
  if (!hasChildren(node)) {
    toggle(node.value)
    return
  }
  active.value = [...active.value.slice(0, level), node.value]
}

watch(open, (isOpen) => {
  if (!isOpen) {
    active.value = []
    return
  }
  for (const id of checkedIds.value) {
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
      <!-- Top mode tabs: 包含 / 单一 / 排除 -->
      <div class="flex items-center border-b border-line bg-ui-900/70 px-1.5 pt-1">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          class="relative px-3 py-1.5 text-[11px] transition"
          :class="
            mode === tab.key
              ? tab.key === 'not'
                ? 'font-medium text-danger'
                : 'font-medium text-accent-hi'
              : 'text-ui-400 hover:text-ui-200'
          "
          @click="mode = tab.key"
        >
          {{ tab.label }}
          <span
            v-if="mode === tab.key"
            class="absolute inset-x-2 bottom-0 h-[2px] rounded-full"
            :class="tab.key === 'not' ? 'bg-danger' : 'bg-accent'"
          />
        </button>
      </div>

      <!-- Multi-column cascading tree -->
      <div v-if="options.length > 0" class="flex divide-x divide-line">
        <div
          v-for="col in columns"
          :key="col.level"
          class="max-h-[260px] w-[168px] overflow-y-auto p-1"
        >
          <div
            v-for="node in col.list"
            :key="node.value"
            class="flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[11px] transition"
            :class="[
              active[col.level] === node.value
                ? 'bg-[var(--overlay-hover)] text-ui-100'
                : 'text-ui-300 hover:bg-[var(--overlay-soft)]',
              checkedIds.includes(node.value) && 'font-medium text-ui-100',
            ]"
            @click="onRow(node, col.level)"
          >
            <button
              type="button"
              class="grid size-3.5 shrink-0 place-items-center rounded border transition"
              :class="
                checkedIds.includes(node.value)
                  ? mode === 'not'
                    ? 'border-danger bg-danger text-white'
                    : 'border-accent bg-accent text-white'
                  : 'border-line-strong bg-ui-950 text-transparent hover:border-ui-400'
              "
              @click.stop="toggle(node.value)"
            >
              <Check :size="9.5" />
            </button>
            <span
              v-if="node.color"
              class="inline-block size-1.5 shrink-0 rounded-full"
              :style="{ background: node.color }"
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
