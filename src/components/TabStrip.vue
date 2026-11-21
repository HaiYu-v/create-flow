<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Lock, Workflow, X } from '@lucide/vue'
import ContextMenu from '@/components/ContextMenu.vue'
import { useProjectStore } from '@/stores/useProjectStore'
import { useTabsStore } from '@/stores/useTabsStore'
import type { MenuItem } from '@/types/menu'
import type { WorkbenchTab } from '@/stores/useTabsStore'

const tabs = useTabsStore()
const projects = useProjectStore()

const menu = ref<{ x: number; y: number; key: string } | null>(null)
const dragIndex = ref<number | null>(null)
const renamingKey = ref<string | null>(null)
const renameValue = ref('')
const renameInput = ref<HTMLInputElement | null>(null)

const menuItems = computed<MenuItem[]>(() => {
  const target = menu.value ? tabs.tabs.find((tab) => tab.key === menu.value!.key) : null
  return [
    { id: 'rename', label: '重命名' },
    { id: 'sep-a', separator: true },
    { id: 'others', label: '关闭其他' },
    { id: 'right', label: '关闭右侧' },
    { id: 'all', label: '全部关闭' },
    { id: 'sep-b', separator: true },
    { id: 'lock', label: target?.locked ? '解锁' : '锁定标签' },
  ]
})

function activate(key: string) {
  if (projects.activeId === key) return
  projects.select(key)
}

function syncAfter(next: string) {
  if (next) projects.select(next)
  else projects.deactivate()
}

function closeTab(key: string) {
  const tab = tabs.tabs.find((item) => item.key === key)
  if (!tab || tab.locked) return
  syncAfter(tabs.close(key))
}

async function startRename(tab: WorkbenchTab) {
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

function onDragStart(event: DragEvent, index: number) {
  if (tabs.tabs[index]?.locked) {
    event.preventDefault()
    return
  }
  dragIndex.value = index
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(index))
  }
}

function onDragOver(event: DragEvent, index: number) {
  if (dragIndex.value === null) return
  event.preventDefault()
  if (dragIndex.value === index) return
  tabs.move(dragIndex.value, index)
  dragIndex.value = index
}

function onDragEnd() {
  dragIndex.value = null
}
</script>

<template>
  <div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2">
    <div
      v-for="(tab, index) in tabs.tabs"
      :key="tab.key"
      class="group relative flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 transition"
      :class="
        tab.key === tabs.activeKey
          ? 'border-[var(--tab-active-border)] bg-[var(--tab-active-bg)] text-ui-100'
          : 'border-transparent text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-200'
      "
      :title="tab.title"
      draggable="true"
      @click="activate(tab.key)"
      @contextmenu="onTabMenu($event, tab.key)"
      @dragstart="onDragStart($event, index)"
      @dragover="onDragOver($event, index)"
      @drop.prevent="onDragEnd"
      @dragend="onDragEnd"
    >
      <Workflow
        :size="11"
        class="shrink-0"
        :class="tab.key === tabs.activeKey ? 'text-accent-hi' : 'text-ui-500'"
      />

      <input
        v-if="renamingKey === tab.key"
        :ref="setRenameInput"
        v-model="renameValue"
        class="h-5 w-[120px] rounded border border-line-strong bg-ui-900 px-1 text-[12px] text-ui-100 focus:border-accent/60 focus:outline-none"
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
        class="grid size-4 shrink-0 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-strong)] hover:text-ui-100"
        :title="tab.locked ? '解锁标签' : '关闭标签'"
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
