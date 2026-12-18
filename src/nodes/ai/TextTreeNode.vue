<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Eraser,
  Lock,
  Plus,
  Unlock,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import TextTreeBranch, { type TextTreeItem } from '@/components/TextTreeBranch.vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const toast = useToastStore()
const confirm = useConfirmStore()

function normalizeNodes(raw: unknown): TextTreeItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map((x, idx) => ({
      id: String(x.id ?? `tn-${Date.now()}-${idx}`),
      title: String(x.title ?? `节点 ${idx + 1}`),
      content: String(x.content ?? ''),
      locked: x.locked === true,
      collapsed: x.collapsed === true,
      children: normalizeNodes(x.children),
    }))
}

const tree = computed<TextTreeItem[]>(() => {
  const raw = props.data.widgets.treeJson
  if (typeof raw === 'string' && raw.trim()) {
    try {
      return normalizeNodes(JSON.parse(raw))
    } catch {
      /* fallback */
    }
  }
  return []
})

function persistTree(next: TextTreeItem[]) {
  graph.updateWidget(props.id, 'treeJson', JSON.stringify(next))
}

function cloneTree(list: TextTreeItem[]): TextTreeItem[] {
  return list.map((item) => ({
    ...item,
    children: cloneTree(item.children),
  }))
}

function countStats(list: TextTreeItem[]): { total: number; locked: number; chars: number } {
  let total = 0
  let locked = 0
  let chars = 0
  for (const item of list) {
    total += 1
    if (item.locked) locked += 1
    chars += (item.content ?? '').replace(/\s+/g, '').length
    const sub = countStats(item.children)
    total += sub.total
    locked += sub.locked
    chars += sub.chars
  }
  return { total, locked, chars }
}

const stats = computed(() => countStats(tree.value))
const allTreeLocked = computed(() => stats.value.total > 0 && stats.value.locked === stats.value.total)

function countRemovableUnlocked(list: TextTreeItem[]): number {
  let count = 0
  const walk = (items: TextTreeItem[]): boolean => {
    let anyLockedInList = false
    for (const item of items) {
      const childHasLocked = walk(item.children)
      if (item.locked || childHasLocked) {
        anyLockedInList = true
      } else {
        count += 1
      }
    }
    return anyLockedInList
  }
  walk(list)
  return count
}
const hasClearableText = computed(() => countRemovableUnlocked(tree.value) > 0)

function isSubtreeAllLocked(item: TextTreeItem): boolean {
  if (!item.locked) return false
  return item.children.every((c) => isSubtreeAllLocked(c))
}

function setSubtreeLock(item: TextTreeItem, locked: boolean) {
  item.locked = locked
  for (const c of item.children) {
    setSubtreeLock(c, locked)
  }
}

function findNodeAndPath(
  list: TextTreeItem[],
  targetId: string,
  ancestors: TextTreeItem[] = [],
): { node: TextTreeItem; ancestors: TextTreeItem[]; siblings: TextTreeItem[] } | null {
  for (const item of list) {
    if (item.id === targetId) {
      return { node: item, ancestors, siblings: list }
    }
    const found = findNodeAndPath(item.children, targetId, [...ancestors, item])
    if (found) return found
  }
  return null
}

function mutateTree(mutator: (draft: TextTreeItem[]) => void) {
  const draft = cloneTree(tree.value)
  mutator(draft)
  persistTree(draft)
}

const editingId = ref<string | null>(null)

function addRootNode() {
  const newNode: TextTreeItem = {
    id: `tn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: `章节 ${tree.value.length + 1}`,
    content: '',
    locked: false,
    children: [],
  }
  mutateTree((draft) => {
    draft.push(newNode)
  })
}

function addChildNode(parentId: string) {
  mutateTree((draft) => {
    const found = findNodeAndPath(draft, parentId)
    if (!found) return
    found.node.collapsed = false
    const child: TextTreeItem = {
      id: `tn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `子节点 ${found.node.children.length + 1}`,
      content: '',
      locked: false,
      children: [],
    }
    found.node.children.push(child)
  })
}

/**
 * 父子级联锁定规则：
 * - 若本节点或任意子节点存在未锁定：点击父节点 -> 全部锁定
 * - 若本节点及全部子节点均已锁定：点击父节点 -> 全部解锁
 * - 子节点仍可单独解锁
 */
function toggleNodeLock(targetId: string) {
  mutateTree((draft) => {
    const found = findNodeAndPath(draft, targetId)
    if (!found) return
    const shouldUnlockAll = isSubtreeAllLocked(found.node)
    setSubtreeLock(found.node, !shouldUnlockAll)
  })
  if (editingId.value === targetId) {
    editingId.value = null
  }
}

function toggleAllLock() {
  if (tree.value.length === 0) return
  const nextLocked = !allTreeLocked.value
  mutateTree((draft) => {
    for (const item of draft) setSubtreeLock(item, nextLocked)
  })
  if (nextLocked) editingId.value = null
}

/** 清空所有未锁定节点（含节点本身）；已锁定节点及其祖先父节点保留不动 */
async function clearUnlockedText() {
  if (!hasClearableText.value) return
  const ok = await confirm.ask({
    title: '清空未锁定节点？',
    message: '未锁定且不含已锁子节点的节点将被移除；已锁定节点及其父节点会保留。',
    confirmLabel: '清空',
    danger: true,
  })
  if (!ok) return
  let removed = 0
  const prune = (list: TextTreeItem[]): TextTreeItem[] => {
    const kept: TextTreeItem[] = []
    for (const item of list) {
      const keptChildren = prune(item.children)
      if (item.locked || keptChildren.length > 0) {
        kept.push({ ...item, children: keptChildren })
      } else {
        removed += 1
      }
    }
    return kept
  }
  const next = prune(tree.value)
  persistTree(next)
  editingId.value = null
  toast.push('info', `已清除 ${removed} 个未锁定节点`)
}

function setAllCollapsed(collapsed: boolean) {
  const apply = (list: TextTreeItem[]) => {
    for (const item of list) {
      if (item.children.length > 0) item.collapsed = collapsed
      apply(item.children)
    }
  }
  mutateTree(apply)
}

function toggleCollapse(targetId: string) {
  mutateTree((draft) => {
    const found = findNodeAndPath(draft, targetId)
    if (found) found.node.collapsed = !found.node.collapsed
  })
}

function updateTitle(targetId: string, title: string) {
  mutateTree((draft) => {
    const found = findNodeAndPath(draft, targetId)
    if (found && !found.node.locked) found.node.title = title
  })
}

function updateContent(targetId: string, content: string) {
  mutateTree((draft) => {
    const found = findNodeAndPath(draft, targetId)
    if (found && !found.node.locked) found.node.content = content
  })
}

function removeNode(targetId: string) {
  const removeRec = (list: TextTreeItem[]): TextTreeItem[] =>
    list
      .filter((item) => item.id !== targetId)
      .map((item) => ({ ...item, children: removeRec(item.children) }))
  persistTree(removeRec(tree.value))
  if (editingId.value === targetId) editingId.value = null
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 顶部：全局树操作栏 -->
        <div class="nodrag nopan flex shrink-0 flex-nowrap items-center gap-1.5" @mousedown.stop>
          <span class="mono mr-auto shrink-0 text-[9.5px] text-ui-500">
            {{ stats.total }} 节点 · {{ stats.chars }} 字
          </span>

          <button
            type="button"
            class="flex size-[24px] shrink-0 items-center justify-center rounded bg-[var(--overlay-soft)] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-35"
            title="全部展开"
            :disabled="stats.total === 0"
            @click.stop="setAllCollapsed(false)"
          >
            <ChevronsUpDown :size="11" />
          </button>

          <button
            type="button"
            class="flex size-[24px] shrink-0 items-center justify-center rounded bg-[var(--overlay-soft)] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-35"
            title="全部折叠"
            :disabled="stats.total === 0"
            @click.stop="setAllCollapsed(true)"
          >
            <ChevronsDownUp :size="11" />
          </button>

          <button
            type="button"
            class="inline-flex h-[24px] shrink-0 items-center justify-center gap-1 rounded px-1.5 text-[9.5px] transition disabled:opacity-35"
            :class="
              allTreeLocked
                ? 'bg-warn/20 text-warn hover:bg-warn/30'
                : 'bg-[var(--overlay-soft)] text-ui-300 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
            "
            :disabled="stats.total === 0"
            :title="allTreeLocked ? '全部解锁' : '全部锁定'"
            @click.stop="toggleAllLock"
          >
            <Lock v-if="allTreeLocked" :size="10" />
            <Unlock v-else :size="10" />
            <span>{{ allTreeLocked ? '全解锁' : '全锁定' }}</span>
          </button>

          <button
            type="button"
            class="inline-flex h-[24px] shrink-0 items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 text-[9.5px] text-ui-300 transition hover:bg-danger/15 hover:text-danger disabled:opacity-35"
            :disabled="!hasClearableText"
            title="清除所有未锁定节点（已锁定节点及其父节点保留）"
            @click.stop="clearUnlockedText"
          >
            <Eraser :size="10" />
            <span>清空文本</span>
          </button>

          <button
            type="button"
            class="inline-flex h-[24px] shrink-0 items-center justify-center gap-0.5 rounded bg-accent/20 px-2 text-[9.5px] text-accent-hi transition hover:bg-accent/35"
            @click.stop="addRootNode"
          >
            <Plus :size="10.5" />
            <span>根节点</span>
          </button>
        </div>

        <!-- 树形文本内容区 -->
        <div
          class="nodrag nopan flex flex-col gap-1.5 overflow-y-auto rounded-lg bg-ui-950/75 p-2"
          :class="data.height ? 'min-h-[160px] flex-1' : 'max-h-[420px] min-h-[140px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div
            v-if="tree.length === 0"
            class="flex flex-1 flex-col items-center justify-center gap-1 py-8 text-center text-[10.5px] text-ui-500"
          >
            <div>暂无文本树节点</div>
            <div class="text-[9.5px] text-ui-600">
              点击右上角「+ 根节点」开始构建，每个节点支持 Markdown 预览与级联锁定
            </div>
          </div>

          <TextTreeBranch
            v-for="root in tree"
            :key="root.id"
            :node="root"
            :depth="0"
            :editing-id="editingId"
            @toggle-lock="toggleNodeLock"
            @toggle-collapse="toggleCollapse"
            @update-title="updateTitle"
            @update-content="updateContent"
            @set-editing="editingId = $event"
            @add-child="addChildNode"
            @remove-node="removeNode"
          />
        </div>
      </div>
    </template>
  </BaseNode>
</template>
