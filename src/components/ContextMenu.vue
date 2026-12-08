<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronRight, Search } from '@lucide/vue'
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
const subRoot = ref<HTMLElement | null>(null)
const leafRoot = ref<HTMLElement | null>(null)
const left = ref(0)
const top = ref(0)

const activeSubmenu = ref<{
  id: string
  items: MenuItem[]
  searchable: boolean
  left: number
  top: number
} | null>(null)
const activeLeafMenu = ref<{
  id: string
  items: MenuItem[]
  left: number
  top: number
} | null>(null)
const rootQuery = ref('')
const rootSearchInput = ref<HTMLInputElement | null>(null)
const subQuery = ref('')
const subSearchInput = ref<HTMLInputElement | null>(null)
let subCloseTimer: ReturnType<typeof setTimeout> | null = null
let leafCloseTimer: ReturnType<typeof setTimeout> | null = null

const hasAddMenu = computed(() => props.items.some((i) => i.id === 'add-header'))

function collectLeafAddItems(list: MenuItem[], q: string, out: MenuItem[]) {
  for (const item of list) {
    if (item.separator || item.divider || item.header) continue
    if (item.children?.length) {
      collectLeafAddItems(item.children, q, out)
    } else if (item.id.startsWith('add:')) {
      const hay = `${item.label ?? ''} ${item.id}`.toLowerCase()
      if (hay.includes(q)) out.push(item)
    }
  }
}

const displayedRootItems = computed(() => {
  const q = rootQuery.value.trim().toLowerCase()
  if (!hasAddMenu.value || !q) return props.items
  const matched: MenuItem[] = []
  collectLeafAddItems(props.items, q, matched)
  return matched
})

const filteredSubItems = computed(() => {
  const sub = activeSubmenu.value
  if (!sub) return []
  const q = subQuery.value.trim().toLowerCase()
  if (!q) return sub.items
  const matched: MenuItem[] = []
  for (const item of sub.items) {
    if (item.separator || item.divider) continue
    if (item.children?.length) {
      for (const child of item.children) {
        if (!child.separator && !child.divider && (child.label ?? '').toLowerCase().includes(q)) {
          matched.push(child)
        }
      }
      if ((item.label ?? '').toLowerCase().includes(q)) {
        matched.push(item)
      }
    } else if ((item.label ?? '').toLowerCase().includes(q)) {
      matched.push(item)
    }
  }
  return matched
})

function clearSubCloseTimer() {
  if (subCloseTimer) {
    clearTimeout(subCloseTimer)
    subCloseTimer = null
  }
}

function clearLeafCloseTimer() {
  if (leafCloseTimer) {
    clearTimeout(leafCloseTimer)
    leafCloseTimer = null
  }
}

function scheduleCloseSubmenu() {
  clearSubCloseTimer()
  subCloseTimer = setTimeout(() => {
    activeSubmenu.value = null
    activeLeafMenu.value = null
  }, 140)
}

function scheduleCloseLeafMenu() {
  clearLeafCloseTimer()
  leafCloseTimer = setTimeout(() => {
    activeLeafMenu.value = null
  }, 140)
}

async function openSubmenu(item: MenuItem, event: MouseEvent) {
  clearSubCloseTimer()
  clearLeafCloseTimer()
  activeLeafMenu.value = null
  if (!item.children?.length || item.disabled) {
    activeSubmenu.value = null
    return
  }
  const el = event.currentTarget as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  const margin = 8
  const subWidth = 208
  let nextLeft = rect.right + 4
  if (nextLeft + subWidth > window.innerWidth - margin) {
    nextLeft = Math.max(margin, rect.left - subWidth - 4)
  }
  activeSubmenu.value = {
    id: item.id,
    items: item.children,
    searchable: item.searchable === true,
    left: nextLeft,
    top: Math.max(margin, rect.top - 4),
  }
  subQuery.value = ''
  await nextTick()
  const subRect = subRoot.value?.getBoundingClientRect()
  if (subRect && activeSubmenu.value && activeSubmenu.value.top + subRect.height > window.innerHeight - margin) {
    activeSubmenu.value = {
      ...activeSubmenu.value,
      top: Math.max(margin, window.innerHeight - margin - subRect.height),
    }
  }
  if (item.searchable) {
    subSearchInput.value?.focus()
  }
}

async function openLeafMenu(item: MenuItem, event: MouseEvent) {
  clearSubCloseTimer()
  clearLeafCloseTimer()
  if (!item.children?.length || item.disabled) {
    activeLeafMenu.value = null
    return
  }
  const el = event.currentTarget as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  const margin = 8
  const leafWidth = 192
  let nextLeft = rect.right + 4
  if (nextLeft + leafWidth > window.innerWidth - margin) {
    nextLeft = Math.max(margin, rect.left - leafWidth - 4)
  }
  activeLeafMenu.value = {
    id: item.id,
    items: item.children,
    left: nextLeft,
    top: Math.max(margin, rect.top - 4),
  }
  await nextTick()
  const leafRect = leafRoot.value?.getBoundingClientRect()
  if (leafRect && activeLeafMenu.value && activeLeafMenu.value.top + leafRect.height > window.innerHeight - margin) {
    activeLeafMenu.value = {
      ...activeLeafMenu.value,
      top: Math.max(margin, window.innerHeight - margin - leafRect.height),
    }
  }
}

/** Place the menu at the cursor, then nudge it back inside the viewport. */
watch(
  () => [props.open, props.x, props.y] as const,
  async ([open]) => {
    clearSubCloseTimer()
    clearLeafCloseTimer()
    activeSubmenu.value = null
    activeLeafMenu.value = null
    rootQuery.value = ''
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
    if (hasAddMenu.value) {
      rootSearchInput.value?.focus()
    }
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
  const target = event.target as Node
  if (
    !root.value?.contains(target) &&
    !subRoot.value?.contains(target) &&
    !leafRoot.value?.contains(target)
  ) {
    emit('close')
  }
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
  clearSubCloseTimer()
  clearLeafCloseTimer()
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('blur', closeOnViewportChange)
  window.removeEventListener('resize', closeOnViewportChange)
})

function choose(item: MenuItem) {
  if (item.disabled || item.separator || item.header || item.children?.length) return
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
      <!-- 右键画布顶层快捷搜索（支持全局搜所有节点） -->
      <div v-if="hasAddMenu" class="relative mb-1 px-0.5 pt-0.5">
        <Search
          :size="11"
          class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ui-500"
        />
        <input
          ref="rootSearchInput"
          v-model="rootQuery"
          type="text"
          class="field h-7 w-full pl-6 pr-2 text-[11px]"
          placeholder="搜索全部节点…"
          spellcheck="false"
          @mousedown.stop
          @click.stop
          @keydown.enter.prevent="
            !$event.isComposing && displayedRootItems[0] && choose(displayedRootItems[0])
          "
        />
      </div>

      <template v-for="(item, index) in displayedRootItems" :key="item.id || `sep-${index}`">
        <div v-if="item.divider" class="mx-1.5 my-1.5 h-px bg-line" />
        <div v-else-if="item.separator" class="my-1.5" />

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
              : activeSubmenu?.id === item.id
                ? 'bg-[var(--overlay-hover)] text-ui-100'
                : 'text-ui-200 hover:bg-[var(--overlay-hover)] hover:text-ui-100',
            item.disabled && 'pointer-events-none opacity-40',
          ]"
          :disabled="item.disabled"
          @mouseenter="openSubmenu(item, $event)"
          @mouseleave="item.children?.length && scheduleCloseSubmenu()"
          @click="choose(item)"
        >
          <component :is="item.icon" v-if="item.icon" :size="12" class="shrink-0 opacity-75" />
          <span v-else class="size-3 shrink-0" />
          <span class="flex-1 truncate">{{ item.label }}</span>
          <ChevronRight v-if="item.children?.length" :size="12" class="shrink-0 text-ui-500" />
          <span v-else-if="item.shortcut" class="mono text-[9.5px] text-ui-600">
            {{ item.shortcut }}
          </span>
        </button>
      </template>
      <div
        v-if="hasAddMenu && rootQuery.trim() && displayedRootItems.length === 0"
        class="px-2 py-3 text-center text-[10.5px] text-ui-500"
      >
        无匹配节点
      </div>
    </div>

    <div
      v-if="open && activeSubmenu"
      ref="subRoot"
      class="animate-rise fixed z-[201] flex max-h-[calc(100vh-16px)] w-[208px] flex-col rounded-xl border border-line-strong bg-ui-850/95 p-1 shadow-float backdrop-blur-md"
      :style="{ left: `${activeSubmenu.left}px`, top: `${activeSubmenu.top}px` }"
      @mouseenter="clearSubCloseTimer"
      @mouseleave="scheduleCloseSubmenu"
      @contextmenu.prevent
    >
      <div v-if="activeSubmenu.searchable" class="relative mb-1 shrink-0 px-0.5 pt-0.5">
        <Search
          :size="11"
          class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ui-500"
        />
        <input
          ref="subSearchInput"
          v-model="subQuery"
          type="text"
          class="field h-7 w-full pl-6 pr-2 text-[11px]"
          placeholder="搜索特殊组件…"
          spellcheck="false"
          @mousedown.stop
          @click.stop
          @keydown.enter.prevent="filteredSubItems[0] && choose(filteredSubItems[0])"
        />
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto">
        <template v-for="(sub, index) in filteredSubItems" :key="sub.id || `sub-sep-${index}`">
          <div v-if="sub.divider" class="mx-1.5 my-1.5 h-px bg-line" />
          <div v-else-if="sub.separator" class="my-1.5" />
          <button
            v-else
            class="group flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[11.5px] transition"
            :class="[
              sub.danger
                ? 'text-danger hover:bg-danger/10'
                : activeLeafMenu?.id === sub.id
                  ? 'bg-[var(--overlay-hover)] text-ui-100'
                  : 'text-ui-200 hover:bg-[var(--overlay-hover)] hover:text-ui-100',
              sub.disabled && 'pointer-events-none opacity-40',
            ]"
            :disabled="sub.disabled"
            @mouseenter="openLeafMenu(sub, $event)"
            @mouseleave="sub.children?.length && scheduleCloseLeafMenu()"
            @click="choose(sub)"
          >
            <component :is="sub.icon" v-if="sub.icon" :size="12" class="shrink-0 opacity-75" />
            <span v-else class="size-3 shrink-0" />
            <span class="flex-1 truncate">{{ sub.label }}</span>
            <ChevronRight v-if="sub.children?.length" :size="12" class="shrink-0 text-ui-500" />
          </button>
        </template>

        <div
          v-if="activeSubmenu.searchable && filteredSubItems.length === 0"
          class="px-2 py-3 text-center text-[10.5px] text-ui-500"
        >
          无匹配组件
        </div>
      </div>
    </div>

    <!-- 第三级悬浮子菜单（如：特殊组件 -> 发布作品 -> 各平台） -->
    <div
      v-if="open && activeSubmenu && activeLeafMenu"
      ref="leafRoot"
      class="animate-rise fixed z-[202] max-h-[calc(100vh-16px)] w-[192px] overflow-y-auto rounded-xl border border-line-strong bg-ui-850/95 p-1 shadow-float backdrop-blur-md"
      :style="{ left: `${activeLeafMenu.left}px`, top: `${activeLeafMenu.top}px` }"
      @mouseenter="clearSubCloseTimer(); clearLeafCloseTimer()"
      @mouseleave="scheduleCloseLeafMenu(); scheduleCloseSubmenu()"
      @contextmenu.prevent
    >
      <template v-for="(leaf, index) in activeLeafMenu.items" :key="leaf.id || `leaf-sep-${index}`">
        <div v-if="leaf.divider" class="mx-1.5 my-1.5 h-px bg-line" />
        <div v-else-if="leaf.separator" class="my-1.5" />
        <button
          v-else
          class="group flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[11.5px] transition"
          :class="[
            leaf.danger
              ? 'text-danger hover:bg-danger/10'
              : 'text-ui-200 hover:bg-[var(--overlay-hover)] hover:text-ui-100',
            leaf.disabled && 'pointer-events-none opacity-40',
          ]"
          :disabled="leaf.disabled"
          @click="choose(leaf)"
        >
          <component :is="leaf.icon" v-if="leaf.icon" :size="12" class="shrink-0 opacity-75" />
          <span v-else class="size-3 shrink-0" />
          <span class="flex-1 truncate">{{ leaf.label }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>
