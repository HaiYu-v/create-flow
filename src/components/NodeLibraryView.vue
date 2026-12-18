<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Boxes, ChevronDown, ChevronRight, RotateCcw, Search, Wrench } from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import NodeMenuTreeList from '@/components/nodeLibrary/NodeMenuTreeList.vue'
import { CATEGORY_META, NODE_DEFS, isStaticNode } from '@/data/nodeDefs'
import {
  buildNodeMenuTree,
  collectKindsFromTree,
  findTreeItemById,
  type NodeMenuTreeItem,
} from '@/data/nodeMenuTree'
import {
  getNodeToolSpecs,
  getSystemToolByName,
  SYSTEM_TOOLS_CATALOG,
  toolPromptKey,
  type ToolPromptSpec,
} from '@/data/toolPromptCatalog'
import { useNodePromptStore } from '@/stores/useNodePromptStore'
import { useToastStore } from '@/stores/useToastStore'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'
import type { NodeDefinition, NodeKind } from '@/types/graph'

const SYSTEM_TOOLS_TREE_ID = '__system_tools__'
const SYSTEM_TOOL_ITEM_PREFIX = 'sys-tool:'

const nodePrompts = useNodePromptStore()
const toast = useToastStore()

/* ---- 可拖拽左栏宽度 ---- */
const WIDTH_STORAGE_KEY = 'createflow.nodeTreeWidth.v1'
const hostRef = ref<HTMLElement | null>(null)
const leftWidth = ref<number>(
  (() => {
    try {
      const saved = Number(localStorage.getItem(WIDTH_STORAGE_KEY))
      return Number.isFinite(saved) && saved >= 180 && saved <= 460 ? saved : 244
    } catch {
      return 244
    }
  })(),
)
const draggingSplit = ref(false)

function onSplitMouseDown(e: MouseEvent) {
  e.preventDefault()
  draggingSplit.value = true
  const startX = e.clientX
  const startW = leftWidth.value
  const hostW = hostRef.value?.clientWidth ?? 1200
  const maxW = Math.max(240, Math.floor(hostW * 0.45))

  const onMove = (ev: MouseEvent) => {
    leftWidth.value = Math.min(maxW, Math.max(180, startW + (ev.clientX - startX)))
  }
  const onUp = () => {
    draggingSplit.value = false
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    try {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(leftWidth.value))
    } catch {
      /* ignore */
    }
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

/* ---- 左侧菜单树（与工作台右键菜单同源，状态持久化在 store 中） ---- */
const menuTree = computed<NodeMenuTreeItem[]>(() => buildNodeMenuTree())
const allKinds = computed<NodeKind[]>(() => collectKindsFromTree(menuTree.value))

const selectedId = computed({
  get: () => nodePrompts.selectedTreeId,
  set: (v: string) => {
    nodePrompts.selectedTreeId = v
  },
})
const expandedIds = computed({
  get: () => nodePrompts.expandedTreeIds,
  set: (v: Set<string>) => {
    nodePrompts.expandedTreeIds = v
  },
})
const keyword = computed({
  get: () => nodePrompts.searchKeyword,
  set: (v: string) => {
    nodePrompts.searchKeyword = v
  },
})
const onlyCustomized = computed({
  get: () => nodePrompts.onlyCustomized,
  set: (v: boolean) => {
    nodePrompts.onlyCustomized = v
  },
})
const drafts = computed({
  get: () => nodePrompts.drafts,
  set: (v: Record<string, string>) => {
    nodePrompts.drafts = v
  },
})

const isSystemToolView = computed(
  () =>
    selectedId.value === SYSTEM_TOOLS_TREE_ID ||
    selectedId.value.startsWith(SYSTEM_TOOL_ITEM_PREFIX),
)

const selectedSystemToolName = computed(() =>
  selectedId.value.startsWith(SYSTEM_TOOL_ITEM_PREFIX)
    ? selectedId.value.slice(SYSTEM_TOOL_ITEM_PREFIX.length)
    : null,
)

function hasNodeCustomized(kind: NodeKind): boolean {
  if (nodePrompts.isCustomized(kind)) return true
  return getNodeToolSpecs(kind).some((t) => nodePrompts.isToolCustomized(t.name))
}

const customizedKinds = computed<Set<string>>(() => {
  const set = new Set<string>()
  for (const kind of allKinds.value) {
    if (hasNodeCustomized(kind)) set.add(kind)
  }
  return set
})

const hasAnyCustomizedSystemTool = computed(() =>
  SYSTEM_TOOLS_CATALOG.some((t) => nodePrompts.isToolCustomized(t.name)),
)

const totalCustomizedCount = computed(() => {
  let count = customizedKinds.value.size
  for (const t of SYSTEM_TOOLS_CATALOG) {
    if (nodePrompts.isToolCustomized(t.name)) count += 1
  }
  return count
})

const selectedItem = computed<NodeMenuTreeItem | null>(() => {
  if (selectedId.value === '__all__' || isSystemToolView.value) return null
  return findTreeItemById(menuTree.value, selectedId.value)
})

const activeHeading = computed(() => {
  if (selectedId.value === SYSTEM_TOOLS_TREE_ID) return '系统工具'
  if (selectedSystemToolName.value) {
    return getSystemToolByName(selectedSystemToolName.value)?.label || selectedSystemToolName.value
  }
  return selectedItem.value?.label || '全部节点'
})

const visibleSystemTools = computed<ToolPromptSpec[]>(() => {
  if (!isSystemToolView.value) return []
  const base = selectedSystemToolName.value
    ? SYSTEM_TOOLS_CATALOG.filter((t) => t.name === selectedSystemToolName.value)
    : SYSTEM_TOOLS_CATALOG
  const kw = keyword.value.trim().toLowerCase()
  return base.filter((t) => {
    const key = toolPromptKey(t.name)
    if (onlyCustomized.value && !nodePrompts.isCustomized(key)) return false
    if (!kw) return true
    const promptText = getDraftValue(key)
    const hay = `${t.label} ${t.name} ${t.group ?? ''} ${promptText}`.toLowerCase()
    return hay.includes(kw)
  })
})

const visibleDefs = computed<NodeDefinition[]>(() => {
  if (isSystemToolView.value) return []
  let kinds: NodeKind[]
  if (selectedId.value === '__all__' || !selectedItem.value) {
    kinds = allKinds.value
  } else if (selectedItem.value.kind) {
    kinds = [selectedItem.value.kind]
  } else if (selectedItem.value.children?.length) {
    kinds = collectKindsFromTree(selectedItem.value.children)
  } else {
    kinds = []
  }

  const kw = keyword.value.trim().toLowerCase()
  return kinds
    .map((k) => NODE_DEFS[k])
    .filter((def): def is NodeDefinition => Boolean(def))
    .filter((def) => {
      if (onlyCustomized.value && !hasNodeCustomized(def.kind)) return false
      if (!kw) return true
      const promptText = getDraftValue(def.kind)
      const toolText = getNodeToolSpecs(def.kind)
        .map((t) => `${t.label} ${t.name} ${getDraftValue(toolPromptKey(t.name))}`)
        .join(' ')
      const hay = `${def.title} ${def.kind} ${def.typeName} ${promptText} ${toolText}`.toLowerCase()
      return hay.includes(kw)
    })
})

const visibleCount = computed(() =>
  isSystemToolView.value ? visibleSystemTools.value.length : visibleDefs.value.length,
)

function toggleExpand(id: string) {
  const next = new Set(expandedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedIds.value = next
}

function onSelectTreeItem(item: NodeMenuTreeItem) {
  selectedId.value = item.id
  if (item.children?.length) {
    const next = new Set(expandedIds.value)
    if (next.has(item.id)) next.delete(item.id)
    else next.add(item.id)
    expandedIds.value = next
  }
}

function onSelectSystemToolsRoot() {
  selectedId.value = SYSTEM_TOOLS_TREE_ID
  if (!expandedIds.value.has(SYSTEM_TOOLS_TREE_ID)) {
    const next = new Set(expandedIds.value)
    next.add(SYSTEM_TOOLS_TREE_ID)
    expandedIds.value = next
  }
}

function getDraftValue(key: string): string {
  if (Object.prototype.hasOwnProperty.call(drafts.value, key)) {
    return drafts.value[key] ?? ''
  }
  return nodePrompts.getEffectivePrompt(key)
}

function setDraftValue(key: string, val: string) {
  drafts.value = { ...drafts.value, [key]: val }
}

function isDirty(key: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(drafts.value, key)) return false
  return drafts.value[key] !== nodePrompts.getEffectivePrompt(key)
}

function accentOf(def: NodeDefinition): string {
  return CATEGORY_META[def.category]?.accent ?? '#5686fe'
}

/* ---- 节点卡片内工具使用介绍区展开状态（单节点自动展开，多节点可按需展开） ---- */
const expandedNodeTools = ref<Set<string>>(new Set())

function isNodeToolsExpanded(kind: NodeKind): boolean {
  if (visibleDefs.value.length === 1) return true
  return expandedNodeTools.value.has(kind)
}

function toggleNodeToolsExpanded(kind: NodeKind) {
  const next = new Set(expandedNodeTools.value)
  if (next.has(kind)) next.delete(kind)
  else next.add(kind)
  expandedNodeTools.value = next
}

async function handleSaveKey(key: string, label: string) {
  const val = getDraftValue(key)
  try {
    await nodePrompts.savePrompt(key, val)
    const next = { ...drafts.value }
    delete next[key]
    drafts.value = next
    toast.push('success', `已保存「${label}」`, '所有工作流实时生效')
  } catch (err) {
    toast.push('error', '保存失败', err instanceof Error ? err.message : String(err))
  }
}

async function handleResetKey(key: string, label: string) {
  if (editingKey.value === key) editingKey.value = null
  try {
    await nodePrompts.resetPrompt(key)
    const next = { ...drafts.value }
    delete next[key]
    drafts.value = next
    toast.push('info', `已恢复「${label}」默认介绍`)
  } catch (err) {
    toast.push('error', '恢复默认失败', err instanceof Error ? err.message : String(err))
  }
}

const editingKey = ref<string | null>(null)
const editorRefs = new Map<string, unknown>()

function setEditorRef(key: string, el: unknown) {
  if (el) editorRefs.set(key, el)
  else editorRefs.delete(key)
}

function startEdit(key: string, ev?: MouseEvent) {
  const raw = getDraftValue(key)
  const offset = raw.trim() ? resolveDblClickOffset(ev, raw) : 0
  setDraftValue(key, raw)
  editingKey.value = key
  void nextTick(() => focusTextareaAtOffset(editorRefs.get(key), offset))
}

async function finishEdit(key: string, label: string) {
  if (editingKey.value !== key) return
  editingKey.value = null
  if (!isDirty(key)) {
    const next = { ...drafts.value }
    delete next[key]
    drafts.value = next
    return
  }
  await handleSaveKey(key, label)
}

function cancelEdit(key: string) {
  if (editingKey.value !== key) return
  editingKey.value = null
  const next = { ...drafts.value }
  delete next[key]
  drafts.value = next
}

function onEditorKeydown(e: KeyboardEvent, key: string, label: string) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void finishEdit(key, label)
  } else if (e.key === 'Escape') {
    e.preventDefault()
    cancelEdit(key)
  }
}

watch(
  () => nodePrompts.overrides,
  () => {
    const next = { ...drafts.value }
    for (const k of Object.keys(next)) {
      if (next[k] === nodePrompts.getEffectivePrompt(k)) {
        delete next[k]
      }
    }
    drafts.value = next
  },
)

onMounted(() => {
  if (!nodePrompts.loaded) {
    void nodePrompts.refresh()
  }
})
</script>

<template>
  <div ref="hostRef" class="flex min-w-0 flex-1 overflow-hidden bg-ui-950 text-ui-100">
    <!-- 左侧：系统工具 + 工作台同源节点树 -->
    <aside
      class="flex h-full shrink-0 flex-col bg-ui-900"
      :style="{ width: `${leftWidth}px` }"
    >
      <!-- 搜索框 -->
      <div class="shrink-0 p-2.5">
        <a-input
          v-model:value="keyword"
          placeholder="搜索节点、工具或提示词"
          allow-clear
          size="small"
        >
          <template #prefix>
            <span class="flex items-center justify-center text-ui-500">
              <Search :size="12" />
            </span>
          </template>
        </a-input>
      </div>

      <!-- 分类树列表 -->
      <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <!-- 根节点：全部节点 -->
        <div
          role="button"
          tabindex="0"
          class="mb-0.5 flex h-8 w-full cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 text-[12px] font-medium transition-colors"
          :class="
            selectedId === '__all__'
              ? 'bg-[var(--overlay-hover)] text-ui-100'
              : 'text-ui-300 hover:bg-[var(--overlay-soft)] hover:text-ui-100'
          "
          @click="selectedId = '__all__'"
          @keydown.enter.prevent="selectedId = '__all__'"
        >
          <span
            class="flex size-4 shrink-0 items-center justify-center"
            :class="selectedId === '__all__' ? 'text-accent-hi' : 'text-ui-400'"
          >
            <Boxes :size="13" />
          </span>
          <span class="min-w-0 flex-1 truncate">全部节点</span>
          <span class="mono shrink-0 text-[10px] text-ui-500">{{ allKinds.length }}</span>
        </div>

        <!-- 系统工具树分组 -->
        <div class="mb-1 space-y-0.5">
          <div
            role="button"
            tabindex="0"
            class="flex h-8 w-full cursor-pointer select-none items-center gap-1.5 rounded-lg pl-2 pr-2 text-[12px] font-medium transition-colors"
            :class="
              selectedId === SYSTEM_TOOLS_TREE_ID
                ? 'bg-[var(--overlay-hover)] text-ui-100'
                : 'text-ui-300 hover:bg-[var(--overlay-soft)] hover:text-ui-100'
            "
            @click="onSelectSystemToolsRoot"
            @keydown.enter.prevent="onSelectSystemToolsRoot"
          >
            <button
              type="button"
              class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 transition hover:text-ui-100"
              @click.stop="toggleExpand(SYSTEM_TOOLS_TREE_ID)"
            >
              <ChevronDown v-if="expandedIds.has(SYSTEM_TOOLS_TREE_ID)" :size="12" />
              <ChevronRight v-else :size="12" />
            </button>
            <span
              class="flex size-4 shrink-0 items-center justify-center"
              :class="selectedId === SYSTEM_TOOLS_TREE_ID ? 'text-accent-hi' : 'text-ui-400'"
            >
              <Wrench :size="13" />
            </span>
            <span class="min-w-0 flex-1 truncate">系统工具</span>
            <span
              v-if="hasAnyCustomizedSystemTool"
              class="size-1.5 shrink-0 rounded-full bg-accent"
              title="包含已自定义工具介绍"
            />
            <span class="mono shrink-0 text-[10px] text-ui-500">{{ SYSTEM_TOOLS_CATALOG.length }}</span>
          </div>

          <!-- 系统工具子项列表 -->
          <div v-if="expandedIds.has(SYSTEM_TOOLS_TREE_ID)" class="space-y-0.5">
            <div
              v-for="tool in SYSTEM_TOOLS_CATALOG"
              :key="tool.name"
              role="button"
              tabindex="0"
              class="flex h-8 w-full cursor-pointer select-none items-center gap-1.5 rounded-lg pr-2 text-[12px] transition-colors"
              :class="
                selectedId === `${SYSTEM_TOOL_ITEM_PREFIX}${tool.name}`
                  ? 'bg-[var(--overlay-hover)] text-ui-100'
                  : 'text-ui-300 hover:bg-[var(--overlay-soft)] hover:text-ui-100'
              "
              style="padding-left: 22px"
              @click="selectedId = `${SYSTEM_TOOL_ITEM_PREFIX}${tool.name}`"
              @keydown.enter.prevent="selectedId = `${SYSTEM_TOOL_ITEM_PREFIX}${tool.name}`"
            >
              <span class="size-4 shrink-0" />
              <span
                class="flex size-4 shrink-0 items-center justify-center"
                :class="
                  selectedId === `${SYSTEM_TOOL_ITEM_PREFIX}${tool.name}`
                    ? 'text-accent-hi'
                    : 'text-ui-400'
                "
              >
                <component :is="tool.icon || Wrench" :size="13" />
              </span>
              <span class="min-w-0 flex-1 truncate">{{ tool.label }}</span>
              <span
                v-if="nodePrompts.isToolCustomized(tool.name)"
                class="size-1.5 shrink-0 rounded-full bg-accent"
                title="已自定义工具介绍"
              />
            </div>
          </div>
        </div>

        <!-- 业务节点分类树 -->
        <NodeMenuTreeList
          :items="menuTree"
          :expanded-ids="expandedIds"
          :selected-id="selectedId"
          :customized-kinds="customizedKinds"
          @select="onSelectTreeItem"
          @toggle="toggleExpand"
        />
      </div>
    </aside>

    <!-- 可拖拽分隔条 -->
    <div
      class="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-accent/40"
      :class="draggingSplit ? 'bg-accent/60' : ''"
      @mousedown="onSplitMouseDown"
    />

    <!-- 右侧：系统工具 / 节点卡片区 -->
    <section class="flex min-w-0 flex-1 flex-col overflow-hidden bg-ui-950">
      <!-- 顶部栏 -->
      <header class="flex h-11 shrink-0 items-center justify-between gap-2 bg-ui-900/60 px-4">
        <div class="flex min-w-0 items-center gap-2">
          <h2 class="truncate text-[13px] font-semibold text-ui-100">{{ activeHeading }}</h2>
          <span class="mono rounded-md bg-[var(--overlay-hover)] px-1.5 py-0.5 text-[10px] text-ui-400">
            {{ visibleCount }}
          </span>
        </div>

        <div class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            class="flex h-7 items-center justify-center gap-1 rounded-lg px-2.5 text-[11px] transition-colors"
            :class="
              onlyCustomized
                ? 'bg-accent/20 text-accent-hi'
                : 'text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
            "
            @click="onlyCustomized = !onlyCustomized"
          >
            <span>已修改</span>
            <span class="mono text-[10px] opacity-80">{{ totalCustomizedCount }}</span>
          </button>
        </div>
      </header>

      <!-- 卡片网格区 -->
      <div class="min-h-0 flex-1 overflow-y-auto p-4">
        <a-spin :spinning="nodePrompts.loading && !nodePrompts.loaded">
          <!-- 系统工具卡片视图 -->
          <template v-if="isSystemToolView">
            <div
              v-if="visibleSystemTools.length > 0"
              class="grid gap-3"
              :class="
                visibleSystemTools.length === 1
                  ? 'mx-auto max-w-3xl grid-cols-1'
                  : 'grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3'
              "
            >
              <!-- 单个系统工具卡片 -->
              <div
                v-for="tool in visibleSystemTools"
                :key="tool.name"
                class="flex flex-col rounded-xl bg-ui-900 p-3.5 transition-colors hover:bg-ui-850/90"
              >
                <!-- 头部：图标 + 工具名 + 恢复默认 -->
                <div class="mb-2.5 flex items-center gap-2.5">
                  <div
                    class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent-hi"
                  >
                    <component :is="tool.icon || Wrench" :size="16" />
                  </div>

                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                      <span class="truncate text-[13px] font-medium text-ui-100">{{ tool.label }}</span>
                      <span class="mono truncate rounded bg-[var(--overlay-soft)] px-1.5 py-[1px] text-[10px] text-ui-400">
                        {{ tool.name }}
                      </span>
                      <span
                        v-if="nodePrompts.isToolCustomized(tool.name)"
                        class="shrink-0 rounded-md bg-accent/15 px-1.5 py-[1px] text-[10px] text-accent-hi"
                      >
                        已修改
                      </span>
                    </div>
                  </div>

                  <div class="flex shrink-0 items-center gap-1">
                    <a-spin v-if="nodePrompts.savingKind === toolPromptKey(tool.name)" size="small" />
                    <a-tooltip v-if="nodePrompts.isToolCustomized(tool.name)" title="恢复默认">
                      <a-button
                        size="small"
                        type="text"
                        :disabled="nodePrompts.savingKind === toolPromptKey(tool.name)"
                        @mousedown.prevent
                        @click="handleResetKey(toolPromptKey(tool.name), tool.label)"
                      >
                        <template #icon>
                          <span class="flex items-center justify-center">
                            <RotateCcw :size="12" />
                          </span>
                        </template>
                      </a-button>
                    </a-tooltip>
                  </div>
                </div>

                <!-- 系统工具使用介绍：默认 Markdown 预览，双击编辑，失焦保存 -->
                <a-textarea
                  v-if="editingKey === toolPromptKey(tool.name)"
                  :ref="(el: unknown) => setEditorRef(toolPromptKey(tool.name), el)"
                  :value="getDraftValue(toolPromptKey(tool.name))"
                  :auto-size="visibleSystemTools.length === 1 ? { minRows: 8, maxRows: 24 } : { minRows: 4, maxRows: 12 }"
                  placeholder="输入工具使用介绍（失焦自动保存）"
                  class="text-[12px] leading-relaxed"
                  @update:value="setDraftValue(toolPromptKey(tool.name), $event)"
                  @blur="finishEdit(toolPromptKey(tool.name), tool.label)"
                  @keydown="onEditorKeydown($event, toolPromptKey(tool.name), tool.label)"
                />
                <div
                  v-else
                  class="cursor-text overflow-y-auto rounded-lg bg-ui-950/60 px-3 py-2.5 text-[12px] leading-relaxed transition-colors hover:bg-ui-950/90"
                  :class="[
                    visibleSystemTools.length === 1 ? 'min-h-[160px] max-h-[520px]' : 'min-h-[88px] max-h-[220px]',
                    getDraftValue(toolPromptKey(tool.name)).trim() ? 'text-ui-200' : 'text-ui-500',
                  ]"
                  title="双击编辑工具使用介绍"
                  @dblclick="startEdit(toolPromptKey(tool.name), $event)"
                >
                  <MarkdownRenderer
                    v-if="getDraftValue(toolPromptKey(tool.name)).trim()"
                    :source="getDraftValue(toolPromptKey(tool.name))"
                  />
                  <span v-else>双击编辑工具使用介绍</span>
                </div>
              </div>
            </div>

            <div
              v-else
              class="flex h-60 flex-col items-center justify-center text-[12px] text-ui-500"
            >
              暂无匹配的系统工具
            </div>
          </template>

          <!-- 节点卡片视图 -->
          <template v-else>
            <div
              v-if="visibleDefs.length > 0"
              class="grid gap-3"
              :class="
                visibleDefs.length === 1
                  ? 'mx-auto max-w-3xl grid-cols-1'
                  : 'grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3'
              "
            >
              <!-- 单个节点卡片 -->
              <div
                v-for="def in visibleDefs"
                :key="def.kind"
                class="flex flex-col rounded-xl bg-ui-900 p-3.5 transition-colors hover:bg-ui-850/90"
              >
                <!-- 卡片头部：Logo + 节点名 + 操作按钮 -->
                <div class="mb-2.5 flex items-center gap-2.5">
                  <div
                    class="flex size-8 shrink-0 items-center justify-center rounded-lg"
                    :style="{
                      backgroundColor: `${accentOf(def)}1a`,
                      color: accentOf(def),
                    }"
                  >
                    <component :is="def.icon" :size="16" />
                  </div>

                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                      <span class="truncate text-[13px] font-medium text-ui-100">{{ def.title }}</span>
                      <span
                        class="shrink-0 rounded-md px-1.5 py-[1px] text-[10px]"
                        :class="
                          isStaticNode(def.kind)
                            ? 'bg-sky-500/15 text-sky-300'
                            : 'bg-amber-500/15 text-amber-300'
                        "
                        :title="
                          isStaticNode(def.kind)
                            ? '静态节点：输入变化后自动串行刷新'
                            : '动态节点：需手动触发执行'
                        "
                      >
                        {{ isStaticNode(def.kind) ? '静态' : '动态' }}
                      </span>
                      <span
                        v-if="nodePrompts.isCustomized(def.kind)"
                        class="shrink-0 rounded-md bg-accent/15 px-1.5 py-[1px] text-[10px] text-accent-hi"
                      >
                        已修改
                      </span>
                    </div>
                  </div>

                  <div class="flex shrink-0 items-center gap-1">
                    <a-spin v-if="nodePrompts.savingKind === def.kind" size="small" />
                    <a-tooltip v-if="nodePrompts.isCustomized(def.kind)" title="恢复默认">
                      <a-button
                        size="small"
                        type="text"
                        :disabled="nodePrompts.savingKind === def.kind"
                        @mousedown.prevent
                        @click="handleResetKey(def.kind, def.title)"
                      >
                        <template #icon>
                          <span class="flex items-center justify-center">
                            <RotateCcw :size="12" />
                          </span>
                        </template>
                      </a-button>
                    </a-tooltip>
                  </div>
                </div>

                <!-- 节点组件介绍：默认 Markdown 预览，双击进入编辑，失焦自动保存 -->
                <a-textarea
                  v-if="editingKey === def.kind"
                  :ref="(el: unknown) => setEditorRef(def.kind, el)"
                  :value="getDraftValue(def.kind)"
                  :auto-size="visibleDefs.length === 1 ? { minRows: 8, maxRows: 24 } : { minRows: 4, maxRows: 12 }"
                  placeholder="输入组件介绍（失焦自动保存）"
                  class="text-[12px] leading-relaxed"
                  @update:value="setDraftValue(def.kind, $event)"
                  @blur="finishEdit(def.kind, def.title)"
                  @keydown="onEditorKeydown($event, def.kind, def.title)"
                />
                <div
                  v-else
                  class="cursor-text overflow-y-auto rounded-lg bg-ui-950/60 px-3 py-2.5 text-[12px] leading-relaxed transition-colors hover:bg-ui-950/90"
                  :class="[
                    visibleDefs.length === 1 ? 'min-h-[160px] max-h-[520px]' : 'min-h-[96px] max-h-[240px]',
                    getDraftValue(def.kind).trim() ? 'text-ui-200' : 'text-ui-500',
                  ]"
                  title="双击编辑组件介绍"
                  @dblclick="startEdit(def.kind, $event)"
                >
                  <MarkdownRenderer
                    v-if="getDraftValue(def.kind).trim()"
                    :source="getDraftValue(def.kind)"
                  />
                  <span v-else>双击编辑组件介绍</span>
                </div>

                <!-- 节点专属工具使用介绍 -->
                <div v-if="getNodeToolSpecs(def.kind).length > 0" class="mt-2.5 flex flex-col gap-1.5">
                  <button
                    type="button"
                    class="flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-[11px] font-medium text-ui-300 transition-colors hover:bg-[var(--overlay-soft)] hover:text-ui-100"
                    @click="toggleNodeToolsExpanded(def.kind)"
                  >
                    <span class="flex size-3.5 shrink-0 items-center justify-center text-ui-500">
                      <ChevronDown v-if="isNodeToolsExpanded(def.kind)" :size="12" />
                      <ChevronRight v-else :size="12" />
                    </span>
                    <span class="flex size-3.5 shrink-0 items-center justify-center text-ui-400">
                      <Wrench :size="11" />
                    </span>
                    <span>工具使用介绍</span>
                    <span class="mono rounded bg-[var(--overlay-soft)] px-1.5 py-[1px] text-[10px] text-ui-400">
                      {{ getNodeToolSpecs(def.kind).length }}
                    </span>
                    <span
                      v-if="getNodeToolSpecs(def.kind).some((t) => nodePrompts.isToolCustomized(t.name))"
                      class="size-1.5 shrink-0 rounded-full bg-accent"
                    />
                  </button>

                  <div v-if="isNodeToolsExpanded(def.kind)" class="flex flex-col gap-1.5">
                    <div
                      v-for="tool in getNodeToolSpecs(def.kind)"
                      :key="tool.name"
                      class="rounded-lg bg-ui-950/55 p-2.5"
                    >
                      <!-- 工具项头部 -->
                      <div class="mb-1.5 flex items-center justify-between gap-2">
                        <div class="flex min-w-0 items-center gap-1.5">
                          <span class="truncate text-[11.5px] font-medium text-ui-200">{{ tool.label }}</span>
                          <span class="mono truncate rounded bg-[var(--overlay-soft)] px-1.5 py-[1px] text-[10px] text-ui-400">
                            {{ tool.name }}
                          </span>
                          <span
                            v-if="nodePrompts.isToolCustomized(tool.name)"
                            class="shrink-0 rounded bg-accent/15 px-1.5 py-[1px] text-[9.5px] text-accent-hi"
                          >
                            已修改
                          </span>
                        </div>

                        <div class="flex shrink-0 items-center gap-1">
                          <a-spin v-if="nodePrompts.savingKind === toolPromptKey(tool.name)" size="small" />
                          <a-tooltip v-if="nodePrompts.isToolCustomized(tool.name)" title="恢复默认">
                            <a-button
                              size="small"
                              type="text"
                              :disabled="nodePrompts.savingKind === toolPromptKey(tool.name)"
                              @mousedown.prevent
                              @click="handleResetKey(toolPromptKey(tool.name), tool.label)"
                            >
                              <template #icon>
                                <span class="flex items-center justify-center">
                                  <RotateCcw :size="11" />
                                </span>
                              </template>
                            </a-button>
                          </a-tooltip>
                        </div>
                      </div>

                      <!-- 工具使用介绍内容 -->
                      <a-textarea
                        v-if="editingKey === toolPromptKey(tool.name)"
                        :ref="(el: unknown) => setEditorRef(toolPromptKey(tool.name), el)"
                        :value="getDraftValue(toolPromptKey(tool.name))"
                        :auto-size="{ minRows: 3, maxRows: 10 }"
                        placeholder="输入工具使用介绍（失焦自动保存）"
                        class="text-[11.5px] leading-relaxed"
                        @update:value="setDraftValue(toolPromptKey(tool.name), $event)"
                        @blur="finishEdit(toolPromptKey(tool.name), tool.label)"
                        @keydown="onEditorKeydown($event, toolPromptKey(tool.name), tool.label)"
                      />
                      <div
                        v-else
                        class="cursor-text rounded-md px-1.5 py-1 text-[11.5px] leading-relaxed transition-colors hover:bg-[var(--overlay-faint)]"
                        :class="getDraftValue(toolPromptKey(tool.name)).trim() ? 'text-ui-300' : 'text-ui-500'"
                        title="双击编辑工具使用介绍"
                        @dblclick="startEdit(toolPromptKey(tool.name), $event)"
                      >
                        <MarkdownRenderer
                          v-if="getDraftValue(toolPromptKey(tool.name)).trim()"
                          :source="getDraftValue(toolPromptKey(tool.name))"
                        />
                        <span v-else>双击编辑工具使用介绍</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div
              v-else
              class="flex h-60 flex-col items-center justify-center text-[12px] text-ui-500"
            >
              暂无匹配的节点
            </div>
          </template>
        </a-spin>
      </div>
    </section>
  </div>
</template>
