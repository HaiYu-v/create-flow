<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Sortable from 'sortablejs'
import { Boxes, Lock, Workflow, X } from '@lucide/vue'
import ContextMenu from '@/components/ContextMenu.vue'
import { useProjectStore } from '@/stores/useProjectStore'
import { isToolTab, NODE_LIBRARY_TAB_KEY, useTabsStore } from '@/stores/useTabsStore'
import { resolvePluginMenuIcon } from '@/utils/pluginMenuIcon'
import { lockSortableFallbackAxis } from '@/utils/sortableAxisLock'
import type { MenuItem } from '@/types/menu'
import type { WorkbenchTab } from '@/stores/useTabsStore'

const tabs = useTabsStore()
const projects = useProjectStore()

const menu = ref<{ x: number; y: number; key: string } | null>(null)
const renamingKey = ref<string | null>(null)
const renameValue = ref('')
const renameInput = ref<HTMLInputElement | null>(null)
const tabListRef = ref<HTMLElement | null>(null)
let tabSortable: Sortable | null = null
let unlockAxis: (() => void) | null = null

const menuItems = computed<MenuItem[]>(() => {
  const target = menu.value ? tabs.tabs.find((tab) => tab.key === menu.value!.key) : null
  const isSpecial = isToolTab(target)
  return [
    ...(!isSpecial
      ? [
          { id: 'rename', label: '重命名' },
          { id: 'sep-a', separator: true },
        ]
      : []),
    { id: 'others', label: '关闭其他' },
    { id: 'right', label: '关闭右侧' },
    { id: 'all', label: '全部关闭' },
    { id: 'sep-b', separator: true },
    { id: 'lock', label: target?.locked ? '解锁' : '锁定标签' },
  ]
})

function isSpecialTab(key: string): boolean {
  const tab = tabs.tabs.find((item) => item.key === key)
  return isToolTab(tab)
}

function activate(key: string) {
  if (isSpecialTab(key)) {
    tabs.activate(key)
    return
  }
  tabs.activate(key)
  if (projects.activeId !== key) {
    projects.select(key)
  }
}

function syncAfter(next: string) {
  if (!next) {
    projects.deactivate()
    return
  }
  if (isSpecialTab(next)) {
    tabs.activate(next)
    return
  }
  projects.select(next)
}

function closeTab(key: string) {
  const tab = tabs.tabs.find((item) => item.key === key)
  if (!tab || tab.locked) return
  syncAfter(tabs.close(key))
}

async function startRename(tab: WorkbenchTab) {
  if (isToolTab(tab)) return
  renamingKey.value = tab.key
  renameValue.value = tab.title
  await nextTick()
  renameInput.value?.focus()
  renameInput.value?.select()
}

function setRenameInput(el: unknown) {
  if (el instanceof HTMLInputElement) renameInput.value = el
}

function submitRename() {
  const key = renamingKey.value
  if (!key) return
  const name = renameValue.value.trim()
  renamingKey.value = null
  if (!name) return
  projects.rename(key, name)
}

function onTabMenu(event: MouseEvent, key: string) {
  event.preventDefault()
  menu.value = { x: event.clientX, y: event.clientY, key }
}

function onMenuSelect(action: string) {
  const target = menu.value
  if (!target) return

  if (action === 'rename') {
    const tab = tabs.tabs.find((item) => item.key === target.key)
    if (tab) void startRename(tab)
    return
  }
  if (action === 'lock') {
    tabs.toggleLock(target.key)
    return
  }
  if (action === 'others') syncAfter(tabs.closeOthers(target.key))
  if (action === 'right') syncAfter(tabs.closeRight(target.key))
  if (action === 'all') syncAfter(tabs.closeAll())
}

onMounted(() => {
  if (!tabListRef.value) return
  tabSortable = Sortable.create(tabListRef.value, {
    animation: 220,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    direction: 'horizontal',
    swapThreshold: 0.65,
    forceFallback: true,
    fallbackOnBody: true,
    fallbackTolerance: 3,
    draggable: '[data-sortable-tab]',
    filter: 'input, button, [data-locked="true"]',
    preventOnFilter: false,
    ghostClass: 'sortable-ghost',
    fallbackClass: 'sortable-fallback',
    onStart() {
      unlockAxis?.()
      unlockAxis = lockSortableFallbackAxis('x')
    },
    onMove(evt) {
      if ((evt.related as HTMLElement | null)?.dataset?.locked === 'true') {
        return false
      }
      return true
    },
    onEnd(evt) {
      unlockAxis?.()
      unlockAxis = null
      const from = evt.oldDraggableIndex ?? evt.oldIndex
      const to = evt.newDraggableIndex ?? evt.newIndex
      if (from === undefined || to === undefined || from === to) return
      // Revert DOM mutation so Vue's keyed v-for stays cleanly in sync
      const parent = evt.from
      const item = evt.item
      item.remove()
      const remaining = Array.from(parent.querySelectorAll('[data-sortable-tab]'))
      const anchor =
        remaining[from] ??
        (remaining.length > 0 ? remaining[remaining.length - 1].nextSibling : null)
      parent.insertBefore(item, anchor)
      tabs.move(from, to)
    },
  })
})

onBeforeUnmount(() => {
  unlockAxis?.()
  unlockAxis = null
  tabSortable?.destroy()
  tabSortable = null
})
</script>

<template>
  <!-- 顶部工作流标签栏（支持拖拽排序与中键关闭） -->
  <div ref="tabListRef" class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2">
    <div
      v-for="tab in tabs.tabs"
      :key="tab.key"
      data-sortable-tab
      :data-locked="tab.locked ? 'true' : undefined"
      class="group relative flex h-7 shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-lg px-2.5 transition-colors"
      :class="
        tab.key === tabs.activeKey
          ? 'bg-[var(--tab-active-bg)] text-ui-100'
          : 'text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-200'
      "
      :title="tab.title"
      @click="activate(tab.key)"
      @auxclick.middle.prevent="closeTab(tab.key)"
      @contextmenu="onTabMenu($event, tab.key)"
    >
      <span class="flex size-3.5 shrink-0 items-center justify-center">
        <Boxes
          v-if="tab.kind === 'nodes' || tab.key === NODE_LIBRARY_TAB_KEY"
          :size="11"
          :class="tab.key === tabs.activeKey ? 'text-accent-hi' : 'text-ui-500'"
        />
        <component
          :is="resolvePluginMenuIcon(tab.icon)"
          v-else-if="tab.kind === 'plugin'"
          :size="11"
          :class="tab.key === tabs.activeKey ? 'text-accent-hi' : 'text-ui-500'"
        />
        <Workflow
          v-else
          :size="11"
          :class="tab.key === tabs.activeKey ? 'text-accent-hi' : 'text-ui-500'"
        />
      </span>

      <input
        v-if="renamingKey === tab.key"
        :ref="setRenameInput"
        v-model="renameValue"
        class="h-5 w-[120px] rounded bg-ui-900 px-1.5 text-[12px] text-ui-100 focus:outline-none"
        spellcheck="false"
        @click.stop
        @keydown.enter.prevent="submitRename"
        @keydown.esc.prevent="renamingKey = null"
        @blur="submitRename"
      />
      <span
        v-else
        class="max-w-[168px] truncate text-[12px]"
        @dblclick.stop="startRename(tab)"
      >
        {{ tab.title }}
      </span>

      <button
        class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 transition-[opacity,background-color,color] hover:bg-[var(--overlay-strong)] hover:text-ui-100"
        :class="
          tab.locked || tab.key === tabs.activeKey
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100'
        "
        :title="tab.locked ? '解锁标签' : '关闭标签（或中键点击）'"
        @click.stop="tab.locked ? tabs.toggleLock(tab.key) : closeTab(tab.key)"
      >
        <Lock v-if="tab.locked" :size="9" />
        <X v-else :size="10" />
      </button>
    </div>

    <span v-if="tabs.tabs.length === 0" class="pl-1 text-[11px] text-ui-600">
      没有打开的流水线
    </span>

    <ContextMenu
      :open="menu !== null"
      :x="menu?.x ?? 0"
      :y="menu?.y ?? 0"
      :items="menuItems"
      @select="onMenuSelect"
      @close="menu = null"
    />
  </div>
</template>
