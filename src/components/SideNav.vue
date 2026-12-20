<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Sortable from 'sortablejs'
import {
  BookOpen,
  Boxes,
  Copy,
  Database,
  Ellipsis,
  FolderOpen,
  Gauge,
  GitFork,
  Lock,
  LockOpen,
  Moon,
  PanelLeftClose,
  Puzzle,
  Sparkles,
  Tags,
  PanelLeftOpen,
  Pencil,
  Plus,
  Replace,
  Settings,
  Sun,
  Trash,
  Workflow,
} from '@lucide/vue'
import ContextMenu from '@/components/ContextMenu.vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { usePluginStore, type PluginSidebarMenuEntry } from '@/stores/usePluginStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { NODE_LIBRARY_TAB_KEY, useTabsStore } from '@/stores/useTabsStore'
import { useToastStore } from '@/stores/useToastStore'
import { lockSortableFallbackAxis } from '@/utils/sortableAxisLock'
import type { MenuItem } from '@/types/menu'

const props = withDefaults(
  defineProps<{ collapsed?: boolean; activePluginMenuId?: string }>(),
  { collapsed: false, activePluginMenuId: '' },
)

const emit = defineEmits<{
  (event: 'toggle'): void
  (event: 'open-settings'): void
  (event: 'open-nodes-tab'): void
  (event: 'select-plugin-menu', item: PluginSidebarMenuEntry): void
  (event: 'select-canvas'): void
}>()

const projects = useProjectStore()
const plugins = usePluginStore()
const settings = useSettingsStore()
const tabs = useTabsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

function resolvePluginMenuIcon(name?: string) {
  switch ((name || '').toLowerCase()) {
    case 'folder':
    case 'library':
      return FolderOpen
    case 'tags':
    case 'tag':
      return Tags
    case 'book':
      return BookOpen
    case 'database':
      return Database
    case 'sparkles':
      return Sparkles
    case 'boxes':
      return Boxes
    default:
      return Puzzle
  }
}

function isMenuActive(key: string): boolean {
  if (props.activePluginMenuId) return false
  if (key === 'nodes') return tabs.activeKey === NODE_LIBRARY_TAB_KEY
  return false
}

function onMenuClick(key: string) {
  if (key === 'nodes') {
    emit('open-nodes-tab')
  }
}

const menu = ref<{ x: number; y: number; id: string } | null>(null)
const collapsedParents = ref<Record<string, boolean>>({})
const editingId = ref<string | null>(null)
const editingName = ref('')
const renameInputRef = ref<HTMLInputElement | HTMLInputElement[] | null>(null)
const projectListRef = ref<HTMLElement | null>(null)
let projectSortable: Sortable | null = null
let unlockAxis: (() => void) | null = null

onMounted(() => {
  if (!projectListRef.value) return
  projectSortable = Sortable.create(projectListRef.value, {
    animation: 220,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    direction: 'vertical',
    swapThreshold: 0.65,
    forceFallback: true,
    fallbackOnBody: true,
    fallbackTolerance: 3,
    draggable: '[data-sortable-project]',
    filter: 'input, button',
    preventOnFilter: false,
    ghostClass: 'sortable-ghost',
    chosenClass: 'bg-[var(--overlay-hover)]',
    fallbackClass: 'sortable-fallback',
    onStart() {
      unlockAxis?.()
      unlockAxis = lockSortableFallbackAxis('y')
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
      const remaining = Array.from(parent.querySelectorAll('[data-sortable-project]'))
      const anchor =
        remaining[from] ??
        (remaining.length > 0 ? remaining[remaining.length - 1].nextSibling : null)
      parent.insertBefore(item, anchor)
      projects.reorder(from, to)
    },
  })
})

onBeforeUnmount(() => {
  unlockAxis?.()
  unlockAxis = null
  projectSortable?.destroy()
  projectSortable = null
})

const MENU = [
  { key: 'nodes', title: '节点库', icon: Boxes, disabled: false },
  { key: 'runs', title: '运行状态', icon: Gauge, disabled: true },
] as const

const menuItems = computed<MenuItem[]>(() => {
  const target = menu.value
    ? projects.projects.find((item) => item.id === menu.value!.id)
    : null
  const locked = Boolean(target?.locked)
  const isDataflow = Boolean(target?.parentId)

  if (isDataflow) {
    const parent = projects.projects.find((item) => item.id === target?.parentId)
    const parentLocked = Boolean(parent?.locked)
    return [
      {
        id: 'overwrite-parent',
        label: parentLocked ? '覆盖工作流（父工作流已锁定）' : '覆盖工作流',
        icon: Replace,
        disabled: parentLocked,
      },
      { id: 'rename', label: '重命名', icon: Pencil },
      {
        id: 'lock',
        label: locked ? '解锁数据流' : '锁定数据流',
        icon: locked ? LockOpen : Lock,
      },
      { id: 'duplicate', label: '复制数据流', icon: Copy },
      { id: 'sep', separator: true },
      {
        id: 'delete',
        label: locked ? '删除数据流（已锁定）' : '删除数据流',
        icon: Trash,
        danger: true,
        disabled: locked,
      },
    ]
  }

  return [
    { id: 'create-dataflow', label: '拷贝为数据流', icon: GitFork },
    { id: 'rename', label: '重命名', icon: Pencil },
    {
      id: 'lock',
      label: locked ? '解锁流水线' : '锁定流水线',
      icon: locked ? LockOpen : Lock,
    },
    { id: 'duplicate', label: '复制流水线', icon: Copy },
    { id: 'sep', separator: true },
    {
      id: 'delete',
      label: locked ? '删除流水线（已锁定）' : '删除流水线',
      icon: Trash,
      danger: true,
      disabled: locked,
    },
  ]
})

function createProject() {
  const project = projects.create()
  toast.push('info', '已新建流水线', project.name)
}

function openProject(id: string) {
  if (editingId.value === id) return
  const target = projects.projects.find((item) => item.id === id)
  if (tabs.activeKey === NODE_LIBRARY_TAB_KEY && target) {
    tabs.open(target.id, target.name)
    if (projects.activeId !== id) {
      projects.select(id)
    }
    return
  }
  const hasChildren = projects.dataflowsOf(id).length > 0
  if (hasChildren) {
    if (projects.activeId === id) {
      collapsedParents.value = {
        ...collapsedParents.value,
        [id]: !collapsedParents.value[id],
      }
      return
    }
    collapsedParents.value = { ...collapsedParents.value, [id]: false }
  }
  projects.select(id)
}

async function startRename(id: string) {
  const project = projects.projects.find((item) => item.id === id)
  if (!project) return
  if (props.collapsed) emit('toggle')
  editingId.value = id
  editingName.value = project.name
  await nextTick()
  const el = Array.isArray(renameInputRef.value)
    ? renameInputRef.value[0]
    : renameInputRef.value
  el?.focus()
  el?.select()
}

function commitRename() {
  const id = editingId.value
  if (!id) return
  const next = editingName.value.trim()
  editingId.value = null
  if (!next) return
  const project = projects.projects.find((item) => item.id === id)
  if (!project || project.name === next) return
  projects.rename(id, next)
}

function cancelRename() {
  editingId.value = null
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

  if (action === 'create-dataflow') {
    const df = projects.createDataflow(target.id)
    if (df) {
      collapsedParents.value = { ...collapsedParents.value, [target.id]: false }
      toast.push('success', '已创建数据流', df.name)
    }
    return
  }

  if (action === 'overwrite-parent') {
    const df = projects.projects.find((item) => item.id === target.id)
    const parent = df?.parentId
      ? projects.projects.find((item) => item.id === df.parentId)
      : null
    if (!df || !parent || parent.locked) return
    const ok = await confirm.ask({
      title: `用「${df.name}」覆盖工作流「${parent.name}」？`,
      message: '父工作流当前的节点与连线将被该数据流内容替换，操作无法撤销。',
      confirmLabel: '确认覆盖',
    })
    if (!ok) return
    const updated = projects.overwriteParentWorkflow(df.id)
    if (updated) {
      toast.push('success', '已覆盖工作流', updated.name)
    }
    return
  }

  if (action === 'rename') {
    void startRename(target.id)
    return
  }

  if (action === 'lock') {
    const project = projects.projects.find((item) => item.id === target.id)
    if (!project) return
    const isDf = Boolean(project.parentId)
    const locked = projects.toggleLock(target.id)
    toast.push(
      'info',
      locked ? (isDf ? '已锁定数据流' : '已锁定流水线') : isDf ? '已解锁数据流' : '已解锁流水线',
      project.name,
    )
    return
  }

  if (action === 'duplicate') {
    const copy = projects.duplicate(target.id)
    if (copy) {
      toast.push('info', copy.parentId ? '已复制数据流' : '已复制流水线', copy.name)
    }
    return
  }

  if (action === 'delete') {
    const project = projects.projects.find((item) => item.id === target.id)
    if (!project || project.locked) return
    const isDf = Boolean(project.parentId)
    const childCount = !isDf ? projects.dataflowsOf(project.id).length : 0
    const ok = await confirm.ask({
      title: isDf ? `删除数据流「${project.name}」？` : `删除流水线「${project.name}」？`,
      message: isDf
        ? '该数据流会从当前工作流下移除，操作无法撤销。'
        : childCount > 0
          ? `这条流水线及其下未锁定的 ${childCount} 个数据流会一并移除，操作无法撤销。`
          : '这条流水线会从项目组里移除，操作无法撤销。',
      confirmLabel: isDf ? '删除数据流' : '删除流水线',
    })
    if (!ok) return
    if (projects.remove(target.id)) {
      toast.push('info', isDf ? '已删除数据流' : '已删除流水线', project.name)
    }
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
            : isMenuActive(item.key)
              ? 'bg-[var(--overlay-hover)] text-ui-100'
              : 'text-ui-300 hover:bg-[var(--overlay-soft)] hover:text-ui-100',
        ]"
        :disabled="item.disabled"
        :title="props.collapsed ? item.title : item.disabled ? '暂未实现' : item.title"
        @click="!item.disabled && onMenuClick(item.key)"
      >
        <component
          :is="item.icon"
          :size="14"
          class="shrink-0"
          :class="!item.disabled && isMenuActive(item.key) ? 'text-accent-hi' : ''"
        />
        <template v-if="!props.collapsed">
          <span class="flex-1 truncate text-left">{{ item.title }}</span>
          <span
            v-if="item.disabled"
            class="rounded bg-[var(--overlay-hover)] px-1.5 py-[1px] text-[8.5px] text-ui-500"
          >
            待上线
          </span>
        </template>
      </button>

      <!-- 插件注册的左侧菜单入口 -->
      <button
        v-for="item in plugins.sidebarMenus"
        :key="item.id"
        class="flex h-9 w-full items-center rounded-lg text-[12px] transition"
        :class="[
          props.collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5',
          props.activePluginMenuId === item.id
            ? 'bg-[var(--overlay-hover)] text-ui-100'
            : 'text-ui-300 hover:bg-[var(--overlay-soft)] hover:text-ui-100',
        ]"
        :title="props.collapsed ? item.title : `${item.title}（${item.pluginName}）`"
        @click="emit('select-plugin-menu', item)"
      >
        <span class="flex shrink-0 items-center justify-center">
          <component
            :is="resolvePluginMenuIcon(item.icon)"
            :size="14"
            :class="props.activePluginMenuId === item.id ? 'text-accent-hi' : ''"
          />
        </span>
        <span v-if="!props.collapsed" class="flex-1 truncate text-left">{{ item.title }}</span>
      </button>
    </nav>

    <!-- pipelines -->
    <div class="flex min-h-0 flex-1 flex-col">
      <div
        class="flex shrink-0 items-center"
        :class="props.collapsed ? 'justify-center py-1' : 'justify-between pb-1 pl-3 pr-2 pt-1.5'"
      >
        <span v-if="!props.collapsed" class="label-cap">流水线</span>
        <button
          class="grid size-6 place-items-center rounded-md text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          title="新建流水线"
          aria-label="新建流水线"
          @click="createProject"
        >
          <Plus :size="12" />
        </button>
      </div>

      <!-- 左侧：工作流与子集数据流列表 -->
      <div ref="projectListRef" class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
        <div
          v-for="project in projects.rootProjects"
          :key="project.id"
          data-sortable-project
          class="space-y-0.5"
        >
          <!-- 主工作流行 -->
          <div
            role="button"
            tabindex="0"
            class="group relative flex h-8 w-full cursor-pointer select-none items-center rounded-lg transition-colors"
            :class="[
              props.collapsed ? 'justify-center px-0' : 'gap-1.5 px-2',
              project.id === projects.activeId
                ? 'bg-[var(--overlay-hover)] text-ui-100'
                : 'text-ui-400 hover:bg-[var(--overlay-faint)]',
            ]"
            :title="
              props.collapsed
                ? `${project.name}${project.locked ? '（已锁定）' : ''}`
                : undefined
            "
            @click="openProject(project.id); emit('select-canvas')"
            @keydown.enter.prevent="openProject(project.id); emit('select-canvas')"
            @keydown.space.prevent="openProject(project.id); emit('select-canvas')"
            @contextmenu="onProjectMenu($event, project.id)"
          >
            <span
              v-if="project.id === projects.activeId"
              class="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-accent"
            />
            <span
              class="flex shrink-0 items-center justify-center"
              :class="project.id === projects.activeId ? 'text-accent-hi' : 'text-ui-500'"
            >
              <Workflow :size="12" />
            </span>
            <template v-if="!props.collapsed">
              <input
                v-if="editingId === project.id"
                ref="renameInputRef"
                v-model="editingName"
                type="text"
                class="min-w-0 flex-1 rounded bg-ui-950 px-1.5 py-0.5 text-[12px] text-ui-100 outline-none ring-1 ring-accent"
                @click.stop
                @keydown.space.stop
                @keydown.enter.stop.prevent="commitRename"
                @keydown.escape.stop.prevent="cancelRename"
                @blur="commitRename"
              />
              <span
                v-else
                class="min-w-0 flex-1 truncate text-[12px]"
                @dblclick.stop="startRename(project.id)"
              >
                {{ project.name }}
              </span>
              <Lock
                v-if="project.locked && editingId !== project.id"
                :size="11"
                class="shrink-0 text-amber-400/80"
                title="已锁定，不可删除"
              />
              <div
                v-if="editingId !== project.id"
                class="relative flex size-5 shrink-0 items-center justify-center"
              >
                <span
                  class="mono text-[9.5px] text-ui-500 transition group-hover:opacity-0"
                  :class="menu?.id === project.id && 'opacity-0'"
                >
                  {{ project.workflow.nodes.length }}
                </span>
                <button
                  class="absolute inset-0 flex items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-strong)] hover:text-ui-100"
                  :class="menu?.id === project.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
                  :aria-label="`流水线「${project.name}」的操作`"
                  @click.stop="onRowMenu($event, project.id)"
                >
                  <Ellipsis :size="12" />
                </button>
              </div>
            </template>
          </div>

          <!-- 子集：该工作流下的独立数据流列表 -->
          <div
            v-if="!props.collapsed && !collapsedParents[project.id] && projects.dataflowsOf(project.id).length > 0"
            class="space-y-0.5 pl-4"
          >
            <div
              v-for="df in projects.dataflowsOf(project.id)"
              :key="df.id"
              role="button"
              tabindex="0"
              class="group relative flex h-7 w-full cursor-pointer select-none items-center gap-1.5 rounded-lg px-2 transition-colors"
              :class="
                df.id === projects.activeId
                  ? 'bg-[var(--overlay-hover)] text-ui-100'
                  : 'text-ui-400 hover:bg-[var(--overlay-faint)]'
              "
              @click="openProject(df.id); emit('select-canvas')"
              @keydown.enter.prevent="openProject(df.id); emit('select-canvas')"
              @keydown.space.prevent="openProject(df.id); emit('select-canvas')"
              @contextmenu="onProjectMenu($event, df.id)"
            >
              <span
                v-if="df.id === projects.activeId"
                class="absolute left-0 top-1/2 h-3.5 w-[2px] -translate-y-1/2 rounded-full bg-sky-400"
              />
              <span
                class="flex shrink-0 items-center justify-center"
                :class="df.id === projects.activeId ? 'text-sky-400' : 'text-ui-500'"
              >
                <Database :size="11" />
              </span>
              <input
                v-if="editingId === df.id"
                ref="renameInputRef"
                v-model="editingName"
                type="text"
                class="min-w-0 flex-1 rounded bg-ui-950 px-1.5 py-0.5 text-[11.5px] text-ui-100 outline-none ring-1 ring-accent"
                @click.stop
                @keydown.space.stop
                @keydown.enter.stop.prevent="commitRename"
                @keydown.escape.stop.prevent="cancelRename"
                @blur="commitRename"
              />
              <span
                v-else
                class="min-w-0 flex-1 truncate text-[11.5px]"
                @dblclick.stop="startRename(df.id)"
              >
                {{ df.name }}
              </span>
              <Lock
                v-if="df.locked && editingId !== df.id"
                :size="10"
                class="shrink-0 text-amber-400/80"
                title="已锁定，不可删除"
              />
              <div
                v-if="editingId !== df.id"
                class="relative flex size-5 shrink-0 items-center justify-center"
              >
                <span
                  class="mono text-[9px] text-ui-500 transition group-hover:opacity-0"
                  :class="menu?.id === df.id && 'opacity-0'"
                >
                  {{ df.workflow.nodes.length }}
                </span>
                <button
                  class="absolute inset-0 flex items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-strong)] hover:text-ui-100"
                  :class="menu?.id === df.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
                  :aria-label="`数据流「${df.name}」的操作`"
                  @click.stop="onRowMenu($event, df.id)"
                >
                  <Ellipsis :size="11" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div
          v-if="projects.rootProjects.length === 0"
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
