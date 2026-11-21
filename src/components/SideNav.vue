<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Boxes,
  Copy,
  Ellipsis,
  Gauge,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Sun,
  Trash,
  Workflow,
} from '@lucide/vue'
import ContextMenu from '@/components/ContextMenu.vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { MenuItem } from '@/types/menu'

const props = withDefaults(defineProps<{ collapsed?: boolean }>(), { collapsed: false })

const emit = defineEmits<{
  (event: 'toggle'): void
  (event: 'open-settings'): void
}>()

const projects = useProjectStore()
const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const menu = ref<{ x: number; y: number; id: string } | null>(null)

const MENU = [
  { key: 'nodes', title: '节点库', icon: Boxes, disabled: true },
  { key: 'runs', title: '运行状态', icon: Gauge, disabled: true },
]

const menuItems = computed<MenuItem[]>(() => [
  { id: 'duplicate', label: '复制流水线', icon: Copy },
  { id: 'sep', separator: true },
  { id: 'delete', label: '删除流水线', icon: Trash, danger: true },
])

function createProject() {
  const project = projects.create()
  toast.push('info', '已新建流水线', project.name)
}

function openProject(id: string) {
  projects.select(id)
}

function onProjectMenu(event: MouseEvent, id: string) {
  event.preventDefault()
  menu.value = { x: event.clientX, y: event.clientY, id }
}

function onRowMenu(event: MouseEvent, id: string) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  menu.value = { x: rect.left, y: rect.bottom + 4, id }
}

async function onMenuSelect(action: string) {
  const target = menu.value
  if (!target) return

  if (action === 'duplicate') {
    const copy = projects.duplicate(target.id)
    if (copy) toast.push('info', '已复制流水线', copy.name)
    return
  }

  if (action === 'delete') {
    const project = projects.projects.find((item) => item.id === target.id)
    if (!project) return
    const ok = await confirm.ask({
      title: `删除流水线「${project.name}」？`,
      message: '这条流水线会从项目组里移除，操作无法撤销。',
      confirmLabel: '删除流水线',
    })
    if (!ok) return
    projects.remove(target.id)
    toast.push('info', '已删除流水线', project.name)
  }
}

function toggleTheme() {
  settings.uiTheme = settings.uiTheme === 'dark' ? 'light' : 'dark'
}
</script>

<template>
  <aside
    class="flex h-full shrink-0 flex-col bg-ui-900 transition-[width] duration-150"
    :style="{ width: props.collapsed ? '44px' : '236px' }"
  >
    <!-- brand / collapse -->
    <div
      class="flex h-11 shrink-0 items-center"
      :class="props.collapsed ? 'justify-center px-1' : 'gap-2.5 px-3'"
    >
      <button
        v-if="props.collapsed"
        class="grid size-8 place-items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
        title="展开菜单"
        aria-label="展开菜单"
        @click="emit('toggle')"
      >
        <PanelLeftOpen :size="15" />
      </button>

      <template v-else>
        <div class="grid size-[26px] shrink-0 place-items-center rounded-lg border border-line bg-ui-800">
          <svg viewBox="0 0 16 16" class="size-[15px] text-ui-300" aria-hidden="true">
            <path
              d="M4 4.5h2.5A3.5 3.5 0 0 1 10 8M4 11.5h2.5A3.5 3.5 0 0 0 10 8"
              stroke="currentColor"
              stroke-width="1.3"
              fill="none"
            />
            <circle cx="3" cy="4.5" r="1.4" fill="currentColor" />
            <circle cx="3" cy="11.5" r="1.4" fill="currentColor" />
            <circle cx="12.4" cy="8" r="1.7" fill="#5686fe" />
          </svg>
        </div>
        <span class="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-[-0.01em] text-ui-100">
          CreateFlow
        </span>
        <button
          class="grid size-7 shrink-0 place-items-center rounded-lg text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          title="收起菜单"
          aria-label="收起菜单"
          @click="emit('toggle')"
        >
          <PanelLeftClose :size="14" />
        </button>
      </template>
    </div>

    <!-- menu -->
    <nav class="shrink-0 space-y-0.5 py-2" :class="props.collapsed ? 'px-1.5' : 'px-2'">
      <button
        v-for="item in MENU"
        :key="item.key"
        class="flex h-9 w-full items-center rounded-lg text-[12px] transition"
        :class="[
          props.collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5',
          item.disabled
            ? 'cursor-not-allowed text-ui-300 opacity-45'
            : 'text-ui-300 hover:bg-[var(--overlay-soft)]',
        ]"
        :disabled="item.disabled"
        :title="props.collapsed ? item.title : '暂未实现'"
      >
        <component :is="item.icon" :size="14" class="shrink-0" />
        <template v-if="!props.collapsed">
          <span class="flex-1 truncate text-left">{{ item.title }}</span>
          <span class="rounded bg-[var(--overlay-hover)] px-1.5 py-[1px] text-[8.5px] text-ui-500">
            待上线
          </span>
        </template>
      </button>
    </nav>

    <!-- project group -->
    <div class="flex min-h-0 flex-1 flex-col">
      <div
        class="flex shrink-0 items-center"
        :class="props.collapsed ? 'justify-center py-1' : 'justify-between pb-1 pl-3 pr-2 pt-1.5'"
      >
        <span v-if="!props.collapsed" class="label-cap">项目组</span>
        <button
          class="grid size-6 place-items-center rounded-md text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          title="新建流水线"
          aria-label="新建流水线"
          @click="createProject"
        >
          <Plus :size="12" />
        </button>
      </div>

      <div class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
        <div
          v-for="project in projects.projects"
          :key="project.id"
          role="button"
          tabindex="0"
          class="group relative flex h-8 w-full cursor-pointer items-center rounded-lg transition"
          :class="[
            props.collapsed ? 'justify-center px-0' : 'gap-2 px-2.5',
            project.id === projects.activeId
              ? 'bg-[var(--overlay-hover)] text-ui-100'
              : 'text-ui-400 hover:bg-[var(--overlay-faint)]',
          ]"
          :title="props.collapsed ? project.name : undefined"
          @click="openProject(project.id)"
          @keydown.enter.prevent="openProject(project.id)"
          @keydown.space.prevent="openProject(project.id)"
          @contextmenu="onProjectMenu($event, project.id)"
        >
          <span
            v-if="project.id === projects.activeId"
            class="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-accent"
          />
          <Workflow
            :size="12"
            class="shrink-0"
            :class="project.id === projects.activeId ? 'text-accent-hi' : 'text-ui-500'"
          />
          <template v-if="!props.collapsed">
            <span class="min-w-0 flex-1 truncate text-[12px]">{{ project.name }}</span>
            <span class="mono shrink-0 text-[9px] text-ui-600">
              {{ project.workflow.nodes.length }}
            </span>
            <button
              class="grid size-5 shrink-0 place-items-center rounded text-ui-500 opacity-0 transition hover:bg-[var(--overlay-strong)] hover:text-ui-100 group-hover:opacity-100"
              :aria-label="`流水线「${project.name}」的操作`"
              @click.stop="onRowMenu($event, project.id)"
            >
              <Ellipsis :size="12" />
            </button>
          </template>
        </div>

        <div
          v-if="projects.projects.length === 0"
          class="px-2 py-6 text-center text-[10.5px] text-ui-600"
        >
          还没有流水线
        </div>
      </div>
    </div>

    <!-- footer: settings + theme -->
    <div class="shrink-0 py-2" :class="props.collapsed ? 'px-1.5' : 'px-2'">
      <div class="flex items-center gap-1">
        <button
          class="flex h-8 flex-1 items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
          :class="props.collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'"
          title="设置"
          @click="emit('open-settings')"
        >
          <Settings :size="14" class="shrink-0" />
          <span v-if="!props.collapsed" class="text-[12px]">设置</span>
        </button>
        <button
          v-if="!props.collapsed"
          class="grid size-8 shrink-0 place-items-center rounded-lg text-ui-500 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
          :title="settings.uiTheme === 'dark' ? '切换到浅色' : '切换到深色'"
          :aria-label="settings.uiTheme === 'dark' ? '切换到浅色' : '切换到深色'"
          @click="toggleTheme"
        >
          <Sun v-if="settings.uiTheme === 'dark'" :size="14" />
          <Moon v-else :size="14" />
        </button>
      </div>
    </div>

    <ContextMenu
      :open="menu !== null"
      :x="menu?.x ?? 0"
      :y="menu?.y ?? 0"
      :items="menuItems"
      @select="onMenuSelect"
      @close="menu = null"
    />
  </aside>
</template>
