<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Edit3,
  Eye,
  ListOrdered,
  Maximize2,
  Trash2,
} from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import ArgumentDagGitPanel from '@/components/argumentDag/ArgumentDagGitPanel.vue'
import ArgumentDagWorkspace from '@/components/argumentDag/ArgumentDagWorkspace.vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'
import {
  ARGUMENT_ROLE_META,
  type ArgumentDagData,
  type ArgumentRelationType,
  type AtomicArgumentNode,
} from '@/types/argumentDag'
import {
  exportArgumentDagMarkdown,
  genArgumentId,
  getArgumentDagStats,
  parseArgumentDag,
  topoSortArgumentDag,
} from '@/utils/argumentDag'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const toast = useToastStore()
const confirm = useConfirmStore()

const view = ref<'graph' | 'article' | 'git'>('graph')
const selectedNodeId = ref<string | null>(null)
const expandModalOpen = ref(false)
const editingArticle = ref(false)
const copiedArticle = ref(false)

// 叙事与成文左右分栏拖拽调宽
const articleSplitRef = ref<HTMLDivElement | null>(null)
const narrativePct = ref(38)
const isDraggingNarrative = ref(false)

function onNarrativeSplitMove(e: PointerEvent) {
  const el = articleSplitRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const pct = ((e.clientX - rect.left) / rect.width) * 100
  narrativePct.value = Math.min(72, Math.max(20, pct))
}

function stopNarrativeDrag() {
  if (!isDraggingNarrative.value) return
  isDraggingNarrative.value = false
  window.removeEventListener('pointermove', onNarrativeSplitMove)
  window.removeEventListener('pointerup', stopNarrativeDrag)
  window.removeEventListener('pointercancel', stopNarrativeDrag)
  document.body.style.userSelect = ''
  document.body.style.cursor = ''
}

function startNarrativeDrag(e: PointerEvent) {
  e.preventDefault()
  e.stopPropagation()
  isDraggingNarrative.value = true
  document.body.style.userSelect = 'none'
  document.body.style.cursor = 'col-resize'
  window.addEventListener('pointermove', onNarrativeSplitMove)
  window.addEventListener('pointerup', stopNarrativeDrag)
  window.addEventListener('pointercancel', stopNarrativeDrag)
}

onBeforeUnmount(() => {
  stopNarrativeDrag()
})

const dag = computed<ArgumentDagData>(() => parseArgumentDag(props.data.widgets?.dagJson))
const stats = computed(() => getArgumentDagStats(dag.value))
const nodeMap = computed(() => new Map(dag.value.nodes.map((n) => [n.id, n])))

// 当节点列表变化且当前选中节点不存在时，自动选中第一个节点或清空
watch(
  () => dag.value.nodes,
  (nodes) => {
    if (selectedNodeId.value && !nodes.some((n) => n.id === selectedNodeId.value)) {
      selectedNodeId.value = nodes[0]?.id ?? null
    } else if (!selectedNodeId.value && nodes.length > 0) {
      selectedNodeId.value = nodes[0].id
    }
  },
  { immediate: true },
)

function persistDag(next: ArgumentDagData) {
  graph.updateWidget(props.id, 'dagJson', JSON.stringify(next))
}

function mutateDag(mutator: (draft: ArgumentDagData) => void) {
  const draft = parseArgumentDag(JSON.stringify(dag.value))
  mutator(draft)
  persistDag(draft)
}

function updateTopic(topic: string) {
  mutateDag((draft) => {
    draft.topic = topic
  })
}

function addRootNode() {
  const newId = genArgumentId('arg')
  mutateDag((draft) => {
    const isFirst = draft.nodes.length === 0
    draft.nodes.push({
      id: newId,
      kind: 'argument',
      title: isFirst ? '核心论点' : `新论点 ${draft.nodes.length + 1}`,
      role: isFirst ? 'root' : 'claim',
      elaboration: '',
      evidences: [],
      locked: false,
      isLeaf: false,
    })
    draft.narrativeOrder.push(newId)
  })
  selectedNodeId.value = newId
}

function addChildNode(parentId: string) {
  const parent = dag.value.nodes.find((n) => n.id === parentId)
  if (parent?.isLeaf) {
    toast.push('warning', '该节点已设为叶点', '叶点不能再往下细分添加子节点')
    return
  }
  const newId = genArgumentId('arg')
  mutateDag((draft) => {
    const p = draft.nodes.find((n) => n.id === parentId)
    const isFactChild = p?.role !== 'root'
    const childRole = isFactChild ? 'evidence' : 'claim'
    draft.nodes.push({
      id: newId,
      kind: isFactChild ? 'fact' : 'argument',
      title: `${isFactChild ? '事实' : '子论点'} ${draft.nodes.length + 1}`,
      role: childRole,
      elaboration: '',
      evidences: [],
      locked: false,
      isLeaf: false,
    })
    draft.links.push({
      id: genArgumentId('lnk'),
      source: parentId,
      target: newId,
      relation: 'parent',
    })
    draft.narrativeOrder.push(newId)
  })
  selectedNodeId.value = newId
}

function updateNode(updated: AtomicArgumentNode) {
  mutateDag((draft) => {
    const idx = draft.nodes.findIndex((n) => n.id === updated.id)
    if (idx !== -1) draft.nodes[idx] = updated
  })
}

async function deleteNode(nodeId: string) {
  const target = dag.value.nodes.find((n) => n.id === nodeId)
  if (!target || target.locked) return
  const ok = await confirm.ask({
    title: '删除该原子论点？',
    message: `「${target.title}」及其关联连线将被移除。`,
    confirmLabel: '删除',
    danger: true,
  })
  if (!ok) return
  mutateDag((draft) => {
    draft.nodes = draft.nodes.filter((n) => n.id !== nodeId)
    draft.links = draft.links.filter((l) => l.source !== nodeId && l.target !== nodeId)
    draft.narrativeOrder = draft.narrativeOrder.filter((id) => id !== nodeId)
  })
  if (selectedNodeId.value === nodeId) {
    selectedNodeId.value = dag.value.nodes[0]?.id ?? null
  }
}

function addLink(payload: {
  source: string
  target: string
  relation: ArgumentRelationType
  label?: string
}) {
  mutateDag((draft) => {
    draft.links.push({
      id: genArgumentId('lnk'),
      source: payload.source,
      target: payload.target,
      relation: payload.relation,
      ...(payload.label ? { label: payload.label } : {}),
    })
  })
}

function deleteLink(linkId: string) {
  mutateDag((draft) => {
    draft.links = draft.links.filter((l) => l.id !== linkId)
  })
}

async function clearDag() {
  if (dag.value.nodes.length === 0) return
  const hasLocked = dag.value.nodes.some((n) => n.locked)
  const ok = await confirm.ask({
    title: '清空论点图谱？',
    message: hasLocked
      ? '将清空所有未锁定论点及其连线，已锁定节点会保留。'
      : '将清空当前所有原子论点、连线与叙事顺序。',
    confirmLabel: '清空',
    danger: true,
  })
  if (!ok) return
  mutateDag((draft) => {
    const kept = draft.nodes.filter((n) => n.locked)
    const keptIds = new Set(kept.map((n) => n.id))
    draft.nodes = kept
    draft.links = draft.links.filter((l) => keptIds.has(l.source) && keptIds.has(l.target))
    draft.narrativeOrder = draft.narrativeOrder.filter((id) => keptIds.has(id))
  })
  selectedNodeId.value = dag.value.nodes[0]?.id ?? null
  toast.push('info', hasLocked ? '已清空未锁定论点' : '已清空论点图谱')
}

// 叙事层顺序管理
const narrativeItems = computed(() =>
  dag.value.narrativeOrder
    .map((id) => nodeMap.value.get(id))
    .filter((n): n is AtomicArgumentNode => Boolean(n)),
)

function fillNarrativeByTopo() {
  mutateDag((draft) => {
    draft.narrativeOrder = topoSortArgumentDag(draft)
  })
  toast.push('success', '已按逻辑拓扑填充叙事顺序')
}

function moveNarrative(index: number, delta: -1 | 1) {
  const nextIdx = index + delta
  if (nextIdx < 0 || nextIdx >= dag.value.narrativeOrder.length) return
  mutateDag((draft) => {
    const arr = [...draft.narrativeOrder]
    const [item] = arr.splice(index, 1)
    arr.splice(nextIdx, 0, item)
    draft.narrativeOrder = arr
  })
}

function removeFromNarrative(nodeId: string) {
  mutateDag((draft) => {
    draft.narrativeOrder = draft.narrativeOrder.filter((id) => id !== nodeId)
  })
}

function updateArticle(article: string) {
  mutateDag((draft) => {
    draft.article = article
  })
}

async function clearArticle() {
  if (!dag.value.article.trim()) return
  const ok = await confirm.ask({
    title: '清空成文？',
    message: '将清空当前生成的文章正文，不影响论点图谱与叙事顺序。',
    confirmLabel: '清空',
    danger: true,
  })
  if (!ok) return
  mutateDag((draft) => {
    draft.article = ''
  })
  toast.push('info', '已清空成文')
}

async function copyArticle() {
  const text = dag.value.article.trim() || exportArgumentDagMarkdown(dag.value)
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copiedArticle.value = true
    setTimeout(() => {
      copiedArticle.value = false
    }, 1500)
  } catch {
    /* ignore */
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部扩展按钮：放大展开宽屏图谱 -->
    <template #header-actions>
      <a-tooltip title="放大图谱工作台">
        <button
          type="button"
          class="nodrag nopan flex size-[22px] items-center justify-center rounded-md bg-[var(--overlay-soft)] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          @mousedown.stop
          @click.stop="expandModalOpen = true"
        >
          <Maximize2 :size="11" />
        </button>
      </a-tooltip>
    </template>

    <template #widgets>
      <div class="nodrag nopan mt-1.5 flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden">
        <!-- 顶部栏：视图切换 + 主题与统计 -->
        <div class="flex shrink-0 items-center gap-1.5" @mousedown.stop>
          <a-segmented
            v-model:value="view"
            size="small"
            class="shrink-0"
            :options="[
              { label: `图谱 (${stats.nodeCount})`, value: 'graph' },
              {
                label: stats.articleChars > 0 ? `成文 (${stats.articleChars}字)` : '叙事与成文',
                value: 'article',
              },
              { label: '版本', value: 'git' },
            ]"
          />
          <a-input
            :value="dag.topic"
            size="small"
            class="min-w-0 flex-1"
            placeholder="文章主题 / 核心立场…"
            @update:value="updateTopic"
          />
          <span class="mono shrink-0 text-[9.5px] text-ui-400">
            <span class="text-emerald-400">{{ stats.verifiedEvidence }} 核实</span>
            <span v-if="stats.pendingEvidence > 0" class="ml-1 text-amber-400">
              {{ stats.pendingEvidence }} 待补
            </span>
          </span>
        </div>

        <!-- 视图 1：逻辑层（左侧 DAG Tree + 右侧原子节点） -->
        <ArgumentDagWorkspace
          v-if="view === 'graph'"
          :dag="dag"
          :selected-id="selectedNodeId"
          compact
          @select="selectedNodeId = $event"
          @add-root="addRootNode"
          @add-child="addChildNode"
          @update-node="updateNode"
          @delete-node="deleteNode"
          @add-link="addLink"
          @delete-link="deleteLink"
          @clear="clearDag"
        />

        <!-- 视图 2：叙事层顺序（左） + 表达层成文（右） -->
        <div
          v-else-if="view === 'article'"
          ref="articleSplitRef"
          class="flex min-h-0 flex-1 flex-row overflow-hidden"
          @wheel.stop
        >
          <!-- 左侧：叙事层线性大纲排序 -->
          <div
            class="flex min-h-0 shrink-0 flex-col gap-1 rounded-lg bg-ui-950/70 p-2"
            :style="{ width: `calc(${narrativePct}% - 4px)` }"
          >
            <div class="flex items-center justify-between gap-1">
              <span class="text-[10.5px] font-medium text-ui-300">
                叙事顺序 ({{ narrativeItems.length }})
              </span>
              <button
                type="button"
                class="inline-flex items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click.stop="fillNarrativeByTopo"
              >
                <ListOrdered :size="11" />
                <span>按拓扑填充</span>
              </button>
            </div>

            <div
              v-if="narrativeItems.length === 0"
              class="py-3 text-center text-[10.5px] text-ui-500"
            >
              暂无叙事编排，可通过已连入的智能体编排或点击「按拓扑填充」
            </div>

            <div v-else class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
              <div
                v-for="(item, idx) in narrativeItems"
                :key="item.id"
                class="flex items-center gap-1.5 rounded-md bg-ui-900/60 px-2 py-1 text-[10.5px]"
              >
                <span class="mono w-4 shrink-0 text-[10px] text-ui-500">{{ idx + 1 }}.</span>
                <span
                  class="inline-block size-1.5 shrink-0 rounded-full"
                  :style="{ backgroundColor: ARGUMENT_ROLE_META[item.role]?.color }"
                />
                <button
                  type="button"
                  class="min-w-0 flex-1 truncate text-left text-ui-200 hover:text-accent-hi"
                  @click.stop="
                    selectedNodeId = item.id;
                    view = 'graph'
                  "
                >
                  {{ item.title }}
                </button>
                <span
                  v-if="item.narrativeRole"
                  class="shrink-0 rounded bg-accent/15 px-1 py-0.2 text-[9.5px] text-accent-hi"
                >
                  {{ item.narrativeRole }}
                </span>
                <div class="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    class="flex size-5 items-center justify-center rounded text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-100 disabled:opacity-30"
                    :disabled="idx === 0"
                    @click.stop="moveNarrative(idx, -1)"
                  >
                    <ArrowUp :size="10" />
                  </button>
                  <button
                    type="button"
                    class="flex size-5 items-center justify-center rounded text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-100 disabled:opacity-30"
                    :disabled="idx === narrativeItems.length - 1"
                    @click.stop="moveNarrative(idx, 1)"
                  >
                    <ArrowDown :size="10" />
                  </button>
                  <button
                    type="button"
                    class="flex size-5 items-center justify-center rounded text-ui-500 hover:text-danger"
                    @click.stop="removeFromNarrative(item.id)"
                  >
                    <Trash2 :size="10" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- 中间：可拖拽调整宽度的分隔条 -->
          <div
            class="nodrag nopan group flex w-2 shrink-0 cursor-col-resize items-center justify-center"
            title="拖拽调整左右宽度"
            @mousedown.stop.prevent
            @pointerdown="startNarrativeDrag"
          >
            <div
              class="h-8 w-[3px] rounded-full transition"
              :class="
                isDraggingNarrative
                  ? 'h-14 bg-accent'
                  : 'bg-ui-600/50 group-hover:h-12 group-hover:bg-accent/75'
              "
            />
          </div>

          <!-- 表达层：成文预览与编辑 -->
          <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5 rounded-lg bg-ui-950/70 p-2">
            <div class="flex shrink-0 items-center justify-between gap-1">
              <span class="text-[10.5px] font-medium text-ui-300">最终成文</span>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="inline-flex items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click.stop="editingArticle = !editingArticle"
                >
                  <Eye v-if="editingArticle" :size="10.5" />
                  <Edit3 v-else :size="10.5" />
                  <span>{{ editingArticle ? '预览' : '编辑' }}</span>
                </button>
                <button
                  type="button"
                  class="inline-flex items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click.stop="copyArticle"
                >
                  <Check v-if="copiedArticle" :size="10.5" class="text-emerald-400" />
                  <Copy v-else :size="10.5" />
                  <span>{{ copiedArticle ? '已复制' : '复制' }}</span>
                </button>
                <a-tooltip title="清空成文">
                  <button
                    type="button"
                    class="inline-flex items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-400 transition hover:bg-danger/15 hover:text-danger disabled:pointer-events-none disabled:opacity-35"
                    :disabled="!dag.article.trim()"
                    @click.stop="clearArticle"
                  >
                    <Trash2 :size="10.5" />
                    <span>清空</span>
                  </button>
                </a-tooltip>
              </div>
            </div>

            <a-textarea
              v-if="editingArticle"
              :value="dag.article"
              class="min-h-0 flex-1 font-mono text-[11px]"
              placeholder="通过智能体调用论点树工具生成文章，或在此直接编辑…"
              @update:value="updateArticle"
            />
            <div
              v-else
              class="min-h-0 flex-1 select-text overflow-y-auto rounded-md bg-ui-900/45 px-2.5 py-2 text-[11px] leading-relaxed text-ui-200"
            >
              <MarkdownRenderer v-if="dag.article.trim()" :source="dag.article" />
              <div v-else class="py-6 text-center text-[10.5px] text-ui-500">
                尚未生成正文，可将顶部「论点树工具」连入智能体后协作生成
              </div>
            </div>
          </div>
        </div>

        <!-- 视图 3：Git 版本管理 -->
        <ArgumentDagGitPanel
          v-else
          :node-id="id"
          :dag="dag"
          @restored="persistDag"
        />
      </div>

      <!-- 放大弹窗：宽屏编辑左侧 DAG Tree + 右侧原子节点 -->
      <a-modal
        v-model:open="expandModalOpen"
        :title="dag.topic ? `论点图谱 · ${dag.topic}` : '论点图谱工作台'"
        width="86vw"
        :footer="null"
        centered
        destroy-on-close
      >
        <div class="flex h-[74vh] flex-col gap-2">
          <div class="flex shrink-0 items-center gap-2">
            <a-input
              :value="dag.topic"
              placeholder="文章主题 / 核心立场…"
              @update:value="updateTopic"
            />
            <span class="mono shrink-0 text-[11px] text-ui-400">
              {{ stats.nodeCount }} 节点 · {{ stats.linkCount }} 连线 ·
              <span class="text-emerald-400">{{ stats.verifiedEvidence }} 核实数据</span>
              <span v-if="stats.pendingEvidence > 0" class="ml-1 text-amber-400">
                · {{ stats.pendingEvidence }} 待补充
              </span>
            </span>
          </div>

          <ArgumentDagWorkspace
            :dag="dag"
            :selected-id="selectedNodeId"
            @select="selectedNodeId = $event"
            @add-root="addRootNode"
            @add-child="addChildNode"
            @update-node="updateNode"
            @delete-node="deleteNode"
            @add-link="addLink"
            @delete-link="deleteLink"
            @clear="clearDag"
          />
        </div>
      </a-modal>
    </template>
  </BaseNode>
</template>
