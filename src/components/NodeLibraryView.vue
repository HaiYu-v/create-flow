<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Boxes, RotateCcw, Search } from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import NodeMenuTreeList from '@/components/nodeLibrary/NodeMenuTreeList.vue'
import { CATEGORY_META, NODE_DEFS } from '@/data/nodeDefs'
import {
  buildNodeMenuTree,
  collectKindsFromTree,
  findTreeItemById,
  type NodeMenuTreeItem,
} from '@/data/nodeMenuTree'
import { useNodePromptStore } from '@/stores/useNodePromptStore'
import { useToastStore } from '@/stores/useToastStore'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'
import type { NodeDefinition, NodeKind } from '@/types/graph'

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

const customizedKinds = computed<Set<string>>(() => {
  const set = new Set<string>()
  for (const kind of allKinds.value) {
    if (nodePrompts.isCustomized(kind)) set.add(kind)
  }
  return set
})

const selectedItem = computed<NodeMenuTreeItem | null>(() => {
  if (selectedId.value === '__all__') return null
  return findTreeItemById(menuTree.value, selectedId.value)
})

const activeHeading = computed(() => selectedItem.value?.label || '全部节点')

const visibleDefs = computed<NodeDefinition[]>(() => {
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
      if (onlyCustomized.value && !nodePrompts.isCustomized(def.kind)) return false
      if (!kw) return true
      const promptText = getDraftValue(def.kind)
      const hay = `${def.title} ${def.kind} ${def.typeName} ${promptText}`.toLowerCase()
      return hay.includes(kw)
    })
})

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

function getDraftValue(kind: NodeKind): string {
  if (Object.prototype.hasOwnProperty.call(drafts.value, kind)) {
    return drafts.value[kind] ?? ''
  }
  return nodePrompts.getEffectivePrompt(kind)
}

function setDraftValue(kind: NodeKind, val: string) {
  drafts.value = { ...drafts.value, [kind]: val }
}

function isDirty(kind: NodeKind): boolean {
  if (!Object.prototype.hasOwnProperty.call(drafts.value, kind)) return false
  return drafts.value[kind] !== nodePrompts.getEffectivePrompt(kind)
}

function accentOf(def: NodeDefinition): string {
  return CATEGORY_META[def.category]?.accent ?? '#5686fe'
}

async function handleSave(def: NodeDefinition) {
  const val = getDraftValue(def.kind)
  try {
    await nodePrompts.savePrompt(def.kind, val)
    const next = { ...drafts.value }
    delete next[def.kind]
    drafts.value = next
    toast.push('success', `已保存「${def.title}」`, '所有工作流实时生效')
  } catch (err) {
    toast.push('error', '保存失败', err instanceof Error ? err.message : String(err))
  }
}

async function handleReset(def: NodeDefinition) {
  if (editingKind.value === def.kind) editingKind.value = null
  try {
    await nodePrompts.resetPrompt(def.kind)
    const next = { ...drafts.value }
    delete next[def.kind]
    drafts.value = next
    toast.push('info', `已恢复「${def.title}」默认组件介绍`)
  } catch (err) {
    toast.push('error', '恢复默认失败', err instanceof Error ? err.message : String(err))
  }
}

const editingKind = ref<NodeKind | null>(null)
const editorRefs = new Map<string, unknown>()

function setEditorRef(kind: string, el: unknown) {
  if (el) editorRefs.set(kind, el)
  else editorRefs.delete(kind)
}

function startEdit(def: NodeDefinition, ev?: MouseEvent) {
  const raw = getDraftValue(def.kind)
  const offset = raw.trim() ? resolveDblClickOffset(ev, raw) : 0
  setDraftValue(def.kind, raw)
  editingKind.value = def.kind
  void nextTick(() => focusTextareaAtOffset(editorRefs.get(def.kind), offset))
}

async function finishEdit(def: NodeDefinition) {
  if (editingKind.value !== def.kind) return
  editingKind.value = null
  if (!isDirty(def.kind)) {
    const next = { ...drafts.value }
    delete next[def.kind]
    drafts.value = next
    return
  }
  await handleSave(def)
}

function cancelEdit(def: NodeDefinition) {
  if (editingKind.value !== def.kind) return
  editingKind.value = null
  const next = { ...drafts.value }
  delete next[def.kind]
  drafts.value = next
}

function onEditorKeydown(e: KeyboardEvent, def: NodeDefinition) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void finishEdit(def)
  } else if (e.key === 'Escape') {
    e.preventDefault()
    cancelEdit(def)
  }
}

watch(
  () => nodePrompts.overrides,
  () => {
    // 同步远端推送的修改时，仅清理未处于编辑状态的草稿
    const next = { ...drafts.value }
    for (const k of Object.keys(next)) {
      if (next[k] === nodePrompts.getEffectivePrompt(k as NodeKind)) {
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
    <!-- 左侧：工作台同源节点树 -->
    <aside
      class="flex h-full shrink-0 flex-col bg-ui-900"
      :style="{ width: `${leftWidth}px` }"
    >
      <!-- 搜索框 -->
      <div class="shrink-0 p-2.5">
        <a-input
          v-model:value="keyword"
          placeholder="搜索节点或提示词"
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
          class="mb-1 flex h-8 w-full cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 text-[12px] font-medium transition-colors"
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

    <!-- 右侧：节点卡片区 -->
    <section class="flex min-w-0 flex-1 flex-col overflow-hidden bg-ui-950">
      <!-- 顶部栏 -->
      <header class="flex h-11 shrink-0 items-center justify-between gap-2 bg-ui-900/60 px-4">
        <div class="flex min-w-0 items-center gap-2">
          <h2 class="truncate text-[13px] font-semibold text-ui-100">{{ activeHeading }}</h2>
          <span class="mono rounded-md bg-[var(--overlay-hover)] px-1.5 py-0.5 text-[10px] text-ui-400">
            {{ visibleDefs.length }}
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
            <span class="mono text-[10px] opacity-80">{{ customizedKinds.size }}</span>
          </button>
        </div>
      </header>

      <!-- 节点卡片网格 -->
      <div class="min-h-0 flex-1 overflow-y-auto p-4">
        <a-spin :spinning="nodePrompts.loading && !nodePrompts.loaded">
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
                      @click="handleReset(def)"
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
                v-if="editingKind === def.kind"
                :ref="(el: unknown) => setEditorRef(def.kind, el)"
                :value="getDraftValue(def.kind)"
                :auto-size="visibleDefs.length === 1 ? { minRows: 8, maxRows: 24 } : { minRows: 4, maxRows: 12 }"
                placeholder="输入该节点的组件介绍（失焦自动保存，所有工作流实时生效）"
                class="text-[12px] leading-relaxed"
                @update:value="setDraftValue(def.kind, $event)"
                @blur="finishEdit(def)"
                @keydown="onEditorKeydown($event, def)"
              />
              <div
                v-else
                class="cursor-text overflow-y-auto rounded-lg bg-ui-950/60 px-3 py-2.5 text-[12px] leading-relaxed transition-colors hover:bg-ui-950/90"
                :class="[
                  visibleDefs.length === 1 ? 'min-h-[180px] max-h-[520px]' : 'min-h-[96px] max-h-[240px]',
                  getDraftValue(def.kind).trim() ? 'text-ui-200' : 'text-ui-500',
                ]"
                title="双击编辑组件介绍"
                @dblclick="startEdit(def, $event)"
              >
                <MarkdownRenderer
                  v-if="getDraftValue(def.kind).trim()"
                  :source="getDraftValue(def.kind)"
                />
                <span v-else>双击编辑组件介绍</span>
              </div>
            </div>
          </div>

          <div
            v-else
            class="flex h-60 flex-col items-center justify-center text-[12px] text-ui-500"
          >
            暂无匹配的节点
          </div>
        </a-spin>
      </div>
    </section>
  </div>
</template>
