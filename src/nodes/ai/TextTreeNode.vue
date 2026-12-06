<script setup lang="ts">
import { computed, ref, watch } from 'vue'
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
import { submitPlan, subscribeRunEvents } from '@/services/cloudApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const toast = useToastStore()
const confirm = useConfirmStore()

const textModelGroups = computed(() => models.groupedModelsFor('text'))
const model = computed({
  get: () => String(props.data.widgets.model ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'model', v),
})

watch(
  textModelGroups,
  (groups) => {
    if (!model.value) {
      const apiGroup = groups.find((g) => g.id !== 'local-cli' && g.models.length > 0)
      const first = apiGroup?.models[0]?.id ?? groups[0]?.models[0]?.id
      if (first) model.value = first
    }
  },
  { immediate: true },
)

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
const regeneratingId = ref<string | null>(null)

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
  editingId.value = newNode.id
}

function addChildNode(parentId: string) {
  let createdId = ''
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
    createdId = child.id
    found.node.children.push(child)
  })
  if (createdId) editingId.value = createdId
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

function resolveUpstreamText(handleId: string): string {
  const edge = graph.edges.find((e) => e.target === props.id && e.targetHandle === handleId)
  if (!edge) return ''
  const src = graph.nodes.find((n) => n.id === edge.source)
  if (!src) return ''
  return String(
    src.data.outputs?.TEXT ?? src.data.previewText ?? src.data.widgets.text ?? src.data.widgets.template ?? '',
  ).trim()
}

async function regenerateNode(targetId: string) {
  if (regeneratingId.value) return
  const found = findNodeAndPath(tree.value, targetId)
  if (!found) return
  if (found.node.locked) {
    toast.push('warning', '该节点已锁定，请先解锁再重新生成')
    return
  }
  const chosenModel = model.value.trim()
  if (!chosenModel) {
    toast.push('warning', '请先选择生成模型')
    return
  }

  const upstreamPrompt = resolveUpstreamText('prompt')
  const upstreamContext = resolveUpstreamText('context')
  const ancestorPath = found.ancestors.map((a) => `${a.title}：${a.content.slice(0, 240)}`).join('\n')
  const siblingTitles = found.siblings
    .filter((s) => s.id !== found.node.id)
    .map((s) => s.title)
    .join('、')

  const fullPrompt = [
    '你正在协助撰写一棵结构化 Markdown「文本树」中的指定节点。请直接输出该节点的 Markdown 正文内容（不要输出额外寒暄或最外层代码块包裹）。',
    upstreamPrompt ? `\n【全局提示词要求】\n${upstreamPrompt}` : '',
    upstreamContext ? `\n【上游参考内容】\n${upstreamContext}` : '',
    ancestorPath ? `\n【上级路径上下文】\n${ancestorPath}` : '',
    siblingTitles ? `\n【同级其他节点】${siblingTitles}` : '',
    `\n【当前目标节点标题】${found.node.title}`,
    found.node.content.trim() ? `【当前已有草稿（请在其基础上重新优化/重写）】\n${found.node.content}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  const owner = models.find(chosenModel)?.provider
  regeneratingId.value = targetId

  try {
    const res = await submitPlan(settings.normalizedUrl, {
      version: 1,
      name: `text-tree-regen-${found.node.title || targetId}`,
      steps: [
        {
          id: '1',
          type: 'text-input',
          title: '文本树节点生成指令',
          executor: 'auto',
          params: { text: fullPrompt },
          inputs: {},
        },
        {
          id: '2',
          type: 'text-to-text',
          title: `重新生成「${found.node.title}」`,
          executor: props.data.executor ?? 'auto',
          params: {
            model: chosenModel,
            length: 2048,
            temperature: 0.7,
            ...(owner
              ? {
                  modelProvider: owner.id,
                  modelProtocol: owner.protocol,
                  apiBaseUrl: owner.baseURL,
                  apiKeyEnv: owner.apiKeyEnv,
                  ...(owner.protocol === 'local-cli' && owner.cli
                    ? { cliConfig: JSON.stringify(owner.cli) }
                    : {}),
                  ...(owner.protocol === 'acp' && owner.acp
                    ? { acpConfig: JSON.stringify(owner.acp) }
                    : {}),
                }
              : {}),
          },
          inputs: { prompt: ['1', 'TEXT'] },
        },
      ],
    })

    let latestText = ''
    const stop = subscribeRunEvents(
      settings.normalizedUrl,
      res.taskId,
      (ev) => {
        if (ev.nodeId === '2' && (ev.outputs?.TEXT || ev.previewText)) {
          latestText = ev.outputs?.TEXT ?? ev.previewText ?? latestText
        }
        if (ev.type === 'done') {
          stop()
          regeneratingId.value = null
          const cleaned = latestText.trim()
          if (cleaned) {
            updateContent(targetId, cleaned)
            editingId.value = null
            toast.push('success', `节点「${found.node.title}」已重新生成`)
          } else {
            toast.push('warning', '模型未返回有效文本')
          }
        } else if (ev.type === 'error' || ev.type === 'cancelled') {
          stop()
          regeneratingId.value = null
          if (ev.type === 'error') {
            toast.push('error', '重新生成失败', ev.message ?? '')
          }
        }
      },
      () => {
        stop()
        regeneratingId.value = null
      },
    )
  } catch (err) {
    regeneratingId.value = null
    toast.push('error', '重新生成失败', err instanceof Error ? err.message : String(err))
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 顶部：模型选择与全局树操作栏 -->
        <div class="nodrag nopan flex shrink-0 flex-nowrap items-center gap-1.5" @mousedown.stop>
          <select
            v-model="model"
            class="field h-[24px] min-w-0 flex-1 px-1.5 text-[10px]"
            title="节点重新生成所用的文本模型"
          >
            <option v-if="textModelGroups.length === 0" value="">未配置模型</option>
            <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
              <option v-for="m in group.models" :key="m.id" :value="m.id">
                {{ m.name || m.id }}
              </option>
            </optgroup>
          </select>

          <span class="mono shrink-0 text-[9.5px] text-ui-500">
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
              点击右上角「+ 根节点」开始构建，每个节点支持 Markdown 预览、级联锁定与重新生成
            </div>
          </div>

          <TextTreeBranch
            v-for="root in tree"
            :key="root.id"
            :node="root"
            :depth="0"
            :editing-id="editingId"
            :regenerating-id="regeneratingId"
            @toggle-lock="toggleNodeLock"
            @toggle-collapse="toggleCollapse"
            @update-title="updateTitle"
            @update-content="updateContent"
            @set-editing="editingId = $event"
            @add-child="addChildNode"
            @remove-node="removeNode"
            @regenerate="regenerateNode"
          />
        </div>
      </div>
    </template>
  </BaseNode>
</template>
