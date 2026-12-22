<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Edit3,
  Eye,
  FileDown,
  Link2,
  ListOrdered,
  Loader2,
  Maximize2,
  Plus,
  SquareDashed,
  Trash2,
} from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import ArgumentDagGitPanel from '@/components/argumentDag/ArgumentDagGitPanel.vue'
import ArgumentDagGraph from '@/components/argumentDag/ArgumentDagGraph.vue'
import ArgumentDagWorkspace from '@/components/argumentDag/ArgumentDagWorkspace.vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'
import { exportMarkdownArticleToPdf } from '@/utils/exportMarkdownPdf'
import {
  ARGUMENT_RELATION_META,
  ARGUMENT_ROLE_META,
  type ArgumentDagData,
  type ArgumentDagLink,
  type ArgumentRelationType,
  type AtomicArgumentNode,
} from '@/types/argumentDag'
import {
  exportArgumentDagMarkdown,
  genArgumentId,
  getArgumentDagStats,
  parseArgumentDag,
  parseNarrativeRef,
  toNarrativeBlankRef,
  toNarrativeLinkRef,
  topoSortArgumentDag,
} from '@/utils/argumentDag'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const toast = useToastStore()
const confirm = useConfirmStore()

const exportingPdf = ref(false)

const view = ref<'graph' | 'article' | 'git'>('graph')
const selectedNodeId = ref<string | null>(null)
const expandModalOpen = ref(false)
const editingArticle = ref(false)
const articleDraft = ref('')
const articleInputRef = ref<unknown>(null)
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
    const removedLinkRefs = new Set(
      draft.links
        .filter((l) => l.source === nodeId || l.target === nodeId)
        .map((l) => toNarrativeLinkRef(l.id)),
    )
    draft.links = draft.links.filter((l) => l.source !== nodeId && l.target !== nodeId)
    draft.narrativeOrder = draft.narrativeOrder.filter(
      (ref) => ref !== nodeId && !removedLinkRefs.has(ref),
    )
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
    const linkRef = toNarrativeLinkRef(linkId)
    draft.narrativeOrder = draft.narrativeOrder.filter((ref) => ref !== linkRef && ref !== linkId)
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
    const keptLinkIds = new Set(draft.links.map((l) => l.id))
    draft.narrativeOrder = draft.narrativeOrder.filter((ref) =>
      Boolean(parseNarrativeRef(ref, keptIds, keptLinkIds)),
    )
  })
  selectedNodeId.value = dag.value.nodes[0]?.id ?? null
  toast.push('info', hasLocked ? '已清空未锁定论点' : '已清空论点图谱')
}

// 叙事层顺序管理（支持节点、关系与空白，允许重复添加）
const linkMap = computed(() => new Map(dag.value.links.map((l) => [l.id, l])))
const narrativePickerOpen = ref(false)
const pickerSelectedNodeId = ref<string | null>(null)
const pickerSelectedLinkId = ref<string | null>(null)

const pickerSelectedNode = computed(() =>
  pickerSelectedNodeId.value ? nodeMap.value.get(pickerSelectedNodeId.value) ?? null : null,
)

const pickerNodeLinks = computed(() => {
  const nid = pickerSelectedNodeId.value
  if (!nid) return []
  return dag.value.links
    .filter((l) => l.source === nid || l.target === nid)
    .map((l) => {
      const isOutgoing = l.source === nid
      const peerId = isOutgoing ? l.target : l.source
      const meta = ARGUMENT_RELATION_META[l.relation]
      return {
        link: l,
        isOutgoing,
        peerTitle: nodeMap.value.get(peerId)?.title || peerId,
        relLabel: l.label?.trim() || meta?.label || l.relation,
        relColor: meta?.color || '#94a3b8',
      }
    })
})

function onNarrativePickerOpenChange(open: boolean) {
  if (open) {
    pickerSelectedNodeId.value = selectedNodeId.value || dag.value.nodes[0]?.id || null
    pickerSelectedLinkId.value = null
  }
}

function onPickerSelectNode(nodeId: string | null) {
  pickerSelectedNodeId.value = nodeId
  pickerSelectedLinkId.value = null
}

function confirmNarrativePickerAdd() {
  if (pickerSelectedLinkId.value) {
    addNarrativeLink(pickerSelectedLinkId.value)
    return
  }
  if (pickerSelectedNodeId.value) {
    addNarrativeNode(pickerSelectedNodeId.value)
  }
}

type NarrativeEntry =
  | { kind: 'node'; ref: string; index: number; node: AtomicArgumentNode }
  | {
      kind: 'link'
      ref: string
      index: number
      link: ArgumentDagLink
      sourceTitle: string
      targetTitle: string
      relLabel: string
      relColor: string
    }
  | { kind: 'blank'; ref: string; index: number; note: string }

const narrativeEntries = computed<NarrativeEntry[]>(() => {
  const nIds = new Set(nodeMap.value.keys())
  const lIds = new Set(linkMap.value.keys())
  const list: NarrativeEntry[] = []
  dag.value.narrativeOrder.forEach((rawRef, index) => {
    const parsed = parseNarrativeRef(rawRef, nIds, lIds)
    if (!parsed) return
    if (parsed.type === 'blank') {
      list.push({ kind: 'blank', ref: rawRef, index, note: parsed.note ?? '' })
      return
    }
    if (parsed.type === 'node') {
      const node = nodeMap.value.get(parsed.id)
      if (!node) return
      list.push({ kind: 'node', ref: rawRef, index, node })
    } else {
      const link = linkMap.value.get(parsed.id)
      if (!link) return
      const meta = ARGUMENT_RELATION_META[link.relation]
      list.push({
        kind: 'link',
        ref: rawRef,
        index,
        link,
        sourceTitle: nodeMap.value.get(link.source)?.title || link.source,
        targetTitle: nodeMap.value.get(link.target)?.title || link.target,
        relLabel: link.label?.trim() || meta?.label || link.relation,
        relColor: meta?.color || '#94a3b8',
      })
    }
  })
  return list
})

function addNarrativeNode(nodeId: string) {
  mutateDag((draft) => {
    draft.narrativeOrder.push(nodeId)
  })
  const title = nodeMap.value.get(nodeId)?.title || nodeId
  toast.push('success', `已添加节点：${title}`)
}

function addNarrativeLink(linkId: string) {
  mutateDag((draft) => {
    draft.narrativeOrder.push(toNarrativeLinkRef(linkId))
  })
  const l = linkMap.value.get(linkId)
  const label = l ? l.label?.trim() || ARGUMENT_RELATION_META[l.relation]?.label || l.relation : '关系'
  toast.push('success', `已添加关系：${label}`)
}

function addNarrativeBlank() {
  mutateDag((draft) => {
    draft.narrativeOrder.push(toNarrativeBlankRef(''))
  })
  toast.push('success', '已添加空白项')
}

function updateNarrativeBlankNote(index: number, note: string) {
  mutateDag((draft) => {
    if (index < 0 || index >= draft.narrativeOrder.length) return
    draft.narrativeOrder[index] = toNarrativeBlankRef(note)
  })
}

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

function removeFromNarrative(index: number) {
  mutateDag((draft) => {
    if (index < 0 || index >= draft.narrativeOrder.length) return
    draft.narrativeOrder.splice(index, 1)
  })
}

async function clearNarrativeOrder() {
  if (dag.value.narrativeOrder.length === 0) return
  const ok = await confirm.ask({
    title: '清空叙事顺序？',
    message: '将清空当前编排的叙事顺序，不影响论点图谱与成文。',
    confirmLabel: '清空',
    danger: true,
  })
  if (!ok) return
  mutateDag((draft) => {
    draft.narrativeOrder = []
  })
  toast.push('info', '已清空叙事顺序')
}

function startEditArticle(ev?: MouseEvent) {
  const raw = dag.value.article ?? ''
  const offset = resolveDblClickOffset(ev, raw)
  const container = ev?.currentTarget as HTMLElement | null
  const preferredRelY =
    ev && container ? ev.clientY - container.getBoundingClientRect().top : undefined
  articleDraft.value = raw
  editingArticle.value = true
  nextTick(() => {
    focusTextareaAtOffset(articleInputRef.value, offset, preferredRelY)
  })
}

function commitArticle() {
  if (!editingArticle.value) return
  editingArticle.value = false
  if (articleDraft.value !== dag.value.article) {
    updateArticle(articleDraft.value)
  }
}

function toggleEditArticle() {
  if (editingArticle.value) {
    commitArticle()
  } else {
    startEditArticle()
  }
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

async function exportArticlePdf() {
  const markdown = dag.value.article.trim()
  if (!markdown || exportingPdf.value) return
  exportingPdf.value = true
  try {
    const res = await exportMarkdownArticleToPdf({
      serverUrl: settings.normalizedUrl,
      markdown,
      title: dag.value.topic.trim() || '成文',
      initialDir: settings.resolvedSaveFileDir || settings.defaultSaveFileDir || undefined,
    })
    if (!res.ok) {
      throw new Error(res.error || '导出 PDF 失败')
    }
    if (!res.cancelled && res.path) {
      toast.push('success', '已导出 PDF', res.path)
    }
  } catch (err) {
    toast.push('error', '导出 PDF 失败', err instanceof Error ? err.message : String(err))
  } finally {
    exportingPdf.value = false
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
                叙事顺序 ({{ narrativeEntries.length }})
              </span>
              <div class="flex items-center gap-1">
                <!-- 浮窗：迷你图谱选择节点、关系或空白 -->
                <a-popover
                  v-model:open="narrativePickerOpen"
                  trigger="click"
                  placement="rightTop"
                  :destroy-tooltip-on-hide="true"
                  @open-change="onNarrativePickerOpenChange"
                >
                  <template #content>
                    <div
                      class="flex h-[340px] w-[580px] gap-2"
                      @mousedown.stop
                      @wheel.stop
                    >
                      <!-- 左侧：迷你图谱（单击选中，双击直接添加节点） -->
                      <div class="min-w-0 flex-1 overflow-hidden rounded-lg">
                        <ArgumentDagGraph
                          v-if="narrativePickerOpen"
                          :dag="dag"
                          :selected-id="pickerSelectedNodeId"
                          compact
                          picker-mode
                          @select="onPickerSelectNode"
                          @dblclick-node="addNarrativeNode"
                        />
                      </div>

                      <!-- 右侧：选中节点及其关系列表 -->
                      <div class="flex w-[220px] shrink-0 flex-col gap-1.5 rounded-lg bg-ui-950/70 p-2">
                        <template v-if="pickerSelectedNode">
                          <!-- 选中节点（单击选中节点本身，双击直接添加） -->
                          <div class="flex flex-col gap-1">
                            <span class="text-[10px] font-medium text-ui-400">当前节点</span>
                            <button
                              type="button"
                              class="flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] transition"
                              :class="
                                pickerSelectedLinkId === null
                                  ? 'bg-accent/20 text-accent-hi ring-1 ring-accent/50'
                                  : 'bg-ui-900/70 text-ui-200 hover:bg-[var(--overlay-soft)]'
                              "
                              @click.stop="pickerSelectedLinkId = null"
                              @dblclick.stop="addNarrativeNode(pickerSelectedNode.id)"
                            >
                              <span
                                class="inline-block size-1.5 shrink-0 rounded-full"
                                :style="{
                                  backgroundColor: ARGUMENT_ROLE_META[pickerSelectedNode.role]?.color,
                                }"
                              />
                              <span class="min-w-0 flex-1 line-clamp-2">{{ pickerSelectedNode.title }}</span>
                            </button>
                          </div>

                          <!-- 关联关系列表（单击选中，双击直接添加） -->
                          <div class="flex min-h-0 flex-1 flex-col gap-1">
                            <span class="text-[10px] font-medium text-ui-400">
                              关联关系 ({{ pickerNodeLinks.length }})
                            </span>
                            <div
                              v-if="pickerNodeLinks.length === 0"
                              class="py-3 text-center text-[10.5px] text-ui-500"
                            >
                              暂无关系连线
                            </div>
                            <div v-else class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
                              <button
                                v-for="item in pickerNodeLinks"
                                :key="item.link.id"
                                type="button"
                                class="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[10.5px] transition"
                                :class="
                                  pickerSelectedLinkId === item.link.id
                                    ? 'bg-accent/20 text-accent-hi ring-1 ring-accent/50'
                                    : 'bg-ui-900/60 text-ui-300 hover:bg-[var(--overlay-soft)]'
                                "
                                @click.stop="pickerSelectedLinkId = item.link.id"
                                @dblclick.stop="addNarrativeLink(item.link.id)"
                              >
                                <Link2 :size="10.5" class="shrink-0" :style="{ color: item.relColor }" />
                                <span
                                  class="shrink-0 rounded px-1 py-0.2 text-[9.5px]"
                                  :style="{
                                    color: item.relColor,
                                    backgroundColor: `${item.relColor}22`,
                                  }"
                                >
                                  {{ item.relLabel }}
                                </span>
                                <span class="min-w-0 flex-1 truncate" :title="item.peerTitle">
                                  {{ item.isOutgoing ? '→' : '←' }} {{ item.peerTitle }}
                                </span>
                              </button>
                            </div>
                          </div>
                        </template>

                        <div
                          v-else
                          class="flex flex-1 items-center justify-center text-center text-[10.5px] text-ui-500"
                        >
                          单击左侧节点查看关系
                        </div>

                        <!-- 底部操作：添加空白 / 确认添加 -->
                        <div class="flex shrink-0 items-center gap-1 pt-1">
                          <a-button size="small" class="flex-1" @click="addNarrativeBlank">
                            <template #icon><SquareDashed :size="11" class="mr-1 inline" /></template>
                            空白
                          </a-button>
                          <a-button
                            type="primary"
                            size="small"
                            class="flex-1"
                            :disabled="!pickerSelectedNodeId && !pickerSelectedLinkId"
                            @click="confirmNarrativePickerAdd"
                          >
                            确认添加
                          </a-button>
                        </div>
                      </div>
                    </div>
                  </template>
                  <button
                    type="button"
                    class="inline-flex items-center justify-center gap-1 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] text-accent-hi transition hover:bg-accent/25"
                    @mousedown.stop
                  >
                    <Plus :size="11" />
                    <span>添加</span>
                  </button>
                </a-popover>
                <button
                  type="button"
                  class="inline-flex items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click.stop="fillNarrativeByTopo"
                >
                  <ListOrdered :size="11" />
                  <span>按拓扑填充</span>
                </button>
                <a-tooltip title="清空叙事顺序">
                  <button
                    type="button"
                    class="inline-flex items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-400 transition hover:bg-danger/15 hover:text-danger disabled:pointer-events-none disabled:opacity-35"
                    :disabled="narrativeEntries.length === 0"
                    @click.stop="clearNarrativeOrder"
                  >
                    <Trash2 :size="10.5" />
                    <span>清空</span>
                  </button>
                </a-tooltip>
              </div>
            </div>

            <div
              v-if="narrativeEntries.length === 0"
              class="py-3 text-center text-[10.5px] text-ui-500"
            >
              暂无叙事编排，可点击「添加」加入节点或关系，或点击「按拓扑填充」
            </div>

            <div v-else class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
              <div
                v-for="(entry, idx) in narrativeEntries"
                :key="`${entry.ref}-${idx}`"
                class="flex items-center gap-1.5 rounded-md bg-ui-900/60 px-2 py-1 text-[10.5px]"
              >
                <span class="mono w-4 shrink-0 text-[10px] text-ui-500">{{ idx + 1 }}.</span>
                <!-- 节点型叙事项 -->
                <template v-if="entry.kind === 'node'">
                  <span
                    class="inline-block size-1.5 shrink-0 rounded-full"
                    :style="{ backgroundColor: ARGUMENT_ROLE_META[entry.node.role]?.color }"
                  />
                  <button
                    type="button"
                    class="min-w-0 flex-1 truncate text-left text-ui-200 hover:text-accent-hi"
                    :title="entry.node.title"
                    @click.stop="
                      selectedNodeId = entry.node.id;
                      view = 'graph'
                    "
                  >
                    {{ entry.node.title }}
                  </button>
                  <span
                    v-if="entry.node.narrativeRole"
                    class="shrink-0 rounded bg-accent/15 px-1 py-0.2 text-[9.5px] text-accent-hi"
                  >
                    {{ entry.node.narrativeRole }}
                  </span>
                </template>
                <!-- 空白型叙事项 -->
                <template v-else-if="entry.kind === 'blank'">
                  <SquareDashed :size="11" class="shrink-0 text-ui-400" />
                  <input
                    type="text"
                    :value="entry.note"
                    placeholder="空白"
                    class="min-w-0 flex-1 bg-transparent text-[10.5px] text-ui-300 outline-none placeholder:text-ui-500"
                    @mousedown.stop
                    @input="
                      updateNarrativeBlankNote(
                        entry.index,
                        ($event.target as HTMLInputElement).value,
                      )
                    "
                  />
                </template>
                <!-- 关系型叙事项 -->
                <template v-else>
                  <Link2 :size="11" class="shrink-0" :style="{ color: entry.relColor }" />
                  <span
                    class="shrink-0 rounded px-1 py-0.2 text-[9.5px]"
                    :style="{ color: entry.relColor, backgroundColor: `${entry.relColor}22` }"
                  >
                    {{ entry.relLabel }}
                  </span>
                  <button
                    type="button"
                    class="min-w-0 flex-1 truncate text-left text-ui-300 hover:text-accent-hi"
                    :title="`${entry.sourceTitle} → ${entry.targetTitle}`"
                    @click.stop="
                      selectedNodeId = entry.link.source;
                      view = 'graph'
                    "
                  >
                    {{ entry.sourceTitle }} → {{ entry.targetTitle }}
                  </button>
                </template>
                <div class="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    class="flex size-5 items-center justify-center rounded text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-100 disabled:opacity-30"
                    :disabled="idx === 0"
                    @click.stop="moveNarrative(entry.index, -1)"
                  >
                    <ArrowUp :size="10" />
                  </button>
                  <button
                    type="button"
                    class="flex size-5 items-center justify-center rounded text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-100 disabled:opacity-30"
                    :disabled="idx === narrativeEntries.length - 1"
                    @click.stop="moveNarrative(entry.index, 1)"
                  >
                    <ArrowDown :size="10" />
                  </button>
                  <button
                    type="button"
                    class="flex size-5 items-center justify-center rounded text-ui-500 hover:text-danger"
                    @click.stop="removeFromNarrative(entry.index)"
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

          <!-- 表达层：正文预览与编辑 -->
          <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5 rounded-lg bg-ui-950/70 p-2">
            <div class="flex shrink-0 items-center justify-between gap-1">
              <span class="text-[10.5px] font-medium text-ui-300">正文</span>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="inline-flex items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click.stop="toggleEditArticle"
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
                <a-tooltip title="渲染并导出 PDF">
                  <button
                    type="button"
                    class="inline-flex items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:pointer-events-none disabled:opacity-35"
                    :disabled="!dag.article.trim() || exportingPdf"
                    @click.stop="exportArticlePdf"
                  >
                    <Loader2 v-if="exportingPdf" :size="10.5" class="animate-spin" />
                    <FileDown v-else :size="10.5" />
                    <span>{{ exportingPdf ? '导出中' : '导出PDF' }}</span>
                  </button>
                </a-tooltip>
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
              ref="articleInputRef"
              v-model:value="articleDraft"
              class="min-h-0 flex-1 font-mono text-[11px]"
              placeholder="通过智能体调用论点树工具生成文章，或在此直接编辑…"
              @blur="commitArticle"
            />
            <div
              v-else
              class="min-h-0 flex-1 cursor-text select-text overflow-y-auto rounded-md bg-ui-900/45 px-2.5 py-2 text-[11px] leading-relaxed text-ui-200"
              title="双击进入编辑"
              @dblclick="startEditArticle"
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
