<script setup lang="ts">
import { computed, nextTick, ref, watch, type Component } from 'vue'
import {
  Crosshair,
  LayoutGrid,
  Maximize2,
  Moon,
  PanelRight,
  Plus,
  Search,
  Settings,
  Sun,
  Workflow,
} from '@lucide/vue'
import { CATEGORY_META, NODE_DEFS } from '@/data/nodeDefs'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { NodeKind } from '@/types/graph'

interface PaletteItem {
  id: string
  group: '画布节点' | '添加节点' | '切换流水线' | '快捷操作'
  label: string
  hint?: string
  icon: Component
  accent?: string
  run: () => void
}

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  (e: 'update:open', val: boolean): void
  (e: 'add-node', kind: NodeKind): void
  (e: 'tidy'): void
  (e: 'fit'): void
  (e: 'open-settings'): void
}>()

const graph = useGraphStore()
const projects = useProjectStore()
const settings = useSettingsStore()

const query = ref('')
const activeIdx = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)

watch(
  () => props.open,
  async (val) => {
    if (!val) return
    query.value = ''
    activeIdx.value = 0
    await nextTick()
    inputRef.value?.focus()
  },
)

const allItems = computed<PaletteItem[]>(() => {
  const list: PaletteItem[] = []

  // 1. 当前画布已有节点（快速跳转聚焦）
  for (const node of graph.nodes) {
    if (node.data.kind === 'group') continue
    const def = NODE_DEFS[node.data.kind]
    const cat = def ? CATEGORY_META[def.category] : null
    list.push({
      id: `focus:${node.id}`,
      group: '画布节点',
      label: node.data.title,
      hint: `${def?.title ?? node.data.kind} · #${node.id}`,
      icon: def?.icon ?? Crosshair,
      accent: cat?.accent,
      run: () => {
        graph.selectNode(node.id)
        graph.requestFocus(node.id)
      },
    })
  }

  // 2. 添加节点
  for (const def of Object.values(NODE_DEFS)) {
    if (def.kind === 'group') continue
    const cat = CATEGORY_META[def.category]
    list.push({
      id: `add:${def.kind}`,
      group: '添加节点',
      label: def.title,
      hint: `${cat.label} · ${def.kind}`,
      icon: def.icon ?? Plus,
      accent: cat.accent,
      run: () => emit('add-node', def.kind),
    })
  }

  // 3. 切换流水线
  for (const p of projects.projects) {
    list.push({
      id: `proj:${p.id}`,
      group: '切换流水线',
      label: p.name,
      hint: p.id === projects.activeId ? '当前打开' : p.parentId ? '数据流' : '工作流',
      icon: Workflow,
      run: () => projects.select(p.id),
    })
  }

  // 4. 快捷操作
  list.push(
    {
      id: 'act:tidy',
      group: '快捷操作',
      label: '整理画布布局',
      hint: '按层级自动排版',
      icon: LayoutGrid,
      run: () => emit('tidy'),
    },
    {
      id: 'act:fit',
      group: '快捷操作',
      label: '适应画布视图',
      hint: '缩放至完整显示',
      icon: Maximize2,
      run: () => emit('fit'),
    },
    {
      id: 'act:inspector',
      group: '快捷操作',
      label: settings.inspectorCollapsed ? '展开右侧属性栏' : '收起右侧属性栏',
      icon: PanelRight,
      run: () => settings.toggleInspector(),
    },
    {
      id: 'act:theme',
      group: '快捷操作',
      label: settings.isLight ? '切换到深色主题' : '切换到浅色主题',
      icon: settings.isLight ? Moon : Sun,
      run: () => {
        settings.uiTheme = settings.isLight ? 'dark' : 'light'
      },
    },
    {
      id: 'act:settings',
      group: '快捷操作',
      label: '打开系统设置',
      icon: Settings,
      run: () => emit('open-settings'),
    },
  )

  return list
})

const filtered = computed<PaletteItem[]>(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) {
    // 默认展示：快捷操作 + 画布前 6 个节点 + 常用添加节点前 10 个
    const actions = allItems.value.filter((i) => i.group === '快捷操作')
    const existing = allItems.value.filter((i) => i.group === '画布节点').slice(0, 6)
    const adds = allItems.value.filter((i) => i.group === '添加节点').slice(0, 10)
    return [...existing, ...adds, ...actions]
  }
  return allItems.value
    .filter((item) => {
      const hay = `${item.label} ${item.hint ?? ''} ${item.group}`.toLowerCase()
      return hay.includes(q)
    })
    .slice(0, 30)
})

watch(filtered, () => {
  activeIdx.value = 0
})

function close() {
  emit('update:open', false)
}

function execute(item: PaletteItem | undefined) {
  if (!item) return
  item.run()
  close()
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (filtered.value.length > 0) {
      activeIdx.value = (activeIdx.value + 1) % filtered.value.length
    }
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (filtered.value.length > 0) {
      activeIdx.value = (activeIdx.value - 1 + filtered.value.length) % filtered.value.length
    }
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    execute(filtered.value[activeIdx.value])
  }
}
</script>

<template>
  <!-- Ctrl+K 快捷命令面板 -->
  <Teleport to="body">
    <Transition
      enter-active-class="transition-opacity duration-150 ease-out"
      enter-from-class="opacity-0"
      leave-active-class="transition-opacity duration-120 ease-out"
      leave-to-class="opacity-0"
    >
      <div
        v-if="open"
        class="fixed inset-0 z-[2200] flex items-start justify-center bg-black/45 pt-[14vh] backdrop-blur-[2px]"
        @mousedown.self="close"
      >
        <div
          class="animate-rise flex w-[520px] max-w-[92vw] flex-col overflow-hidden rounded-2xl bg-ui-900 shadow-float"
          @keydown="onKeydown"
        >
          <!-- 搜索输入栏 -->
          <div class="flex items-center gap-2.5 bg-[var(--overlay-faint)] px-3.5 py-2.5">
            <span class="flex size-5 shrink-0 items-center justify-center text-ui-400">
              <Search :size="15" />
            </span>
            <input
              ref="inputRef"
              v-model="query"
              type="text"
              class="min-w-0 flex-1 bg-transparent text-[13px] text-ui-100 placeholder:text-ui-500"
              placeholder="搜索节点、添加新组件、切换流水线或快捷操作…"
              spellcheck="false"
            />
            <span class="kbd">ESC</span>
          </div>

          <!-- 候选结果列表 -->
          <div class="max-h-[360px] overflow-y-auto p-1.5">
            <div
              v-if="filtered.length === 0"
              class="py-8 text-center text-[12px] text-ui-500"
            >
              没有找到匹配项
            </div>

            <button
              v-for="(item, idx) in filtered"
              :key="item.id"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors"
              :class="
                idx === activeIdx
                  ? 'bg-accent/15 text-ui-100'
                  : 'text-ui-300 hover:bg-[var(--overlay-hover)]'
              "
              @mouseenter="activeIdx = idx"
              @mousedown.prevent="execute(item)"
            >
              <span
                class="flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--overlay-soft)]"
                :style="item.accent ? { color: item.accent } : undefined"
              >
                <component :is="item.icon" :size="13" />
              </span>
              <span class="min-w-0 flex-1 truncate text-[12.5px] font-medium">
                {{ item.label }}
              </span>
              <span v-if="item.hint" class="shrink-0 text-[11px] text-ui-500">
                {{ item.hint }}
              </span>
              <span class="shrink-0 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-400">
                {{ item.group }}
              </span>
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
