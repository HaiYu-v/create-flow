import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, markRaw, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'
import type { Connection } from '@vue-flow/core'
import {
  NODE_DEFS,
  PORT_LABELS,
  canConnectPort,
  defaultWidgets,
  ensurePluginPlaceholderDef,
  isStaticNode,
  isDynamicNode,
  isAwaitingOutput,
  normalizeLegacyPortType,
} from '@/data/nodeDefs'
import { ensurePluginNodeComponent } from '@/data/nodeComponentRegistry'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { normalizeArtifactRefsInString } from '@/utils/jsonPreviewHelper'
import {
  canRefreshLocally,
  propagateStaticCascade,
  type NodeInputTrigger,
} from '@/utils/staticCascade'
import { hasNodeResult } from '@/mappers/stepBuilder'
import { createExampleWorkflow } from '@/data/exampleWorkflow'
import { enrichExecutionPlan } from '@/mappers/planEnricher'
import {
  buildPlan,
  countIssues,
  findPluginDynamicOutputPort,
  isStoryboardAudioLoopHandle,
  isStoryboardLoopHandle,
  resolvePortType,
  storyboardLoopBase,
  validateGraph,
} from '@/mappers/workflowMapper'
import {
  buildClipboardSnapshot,
  duplicateSubgraph,
  expandIdsWithGroupChildren,
  materializeClipboard,
  type ClipboardEdgeItem,
  type ClipboardNodeItem,
  type GraphClipboard,
} from '@/utils/graphClipboard'
import { makeEdge, nextNodeId } from '@/utils/graphEdgeUtils'
import {
  createGroupForNodes,
  expandGroupLiveInList,
  fitGroupBoundsInList,
} from '@/utils/graphGrouping'
import type { FlowEdge, FlowNode, NodeKind, StepExecutor, WidgetValue } from '@/types/graph'
import type { SerializedWorkflow } from '@/types/workflow'
import type { PortType } from '@/types/graph'

export type { ClipboardEdgeItem, ClipboardNodeItem, GraphClipboard }

export interface ConnectResult {
  ok: boolean
  reason?: string
}

export interface NodeLayoutSnapshot {
  x: number
  y: number
  style?: Record<string, string | number>
}

export const useGraphStore = defineStore('graph', () => {
  const nodes: Ref<FlowNode[]> = ref([])
  const edges: Ref<FlowEdge[]> = ref([])
  const clipboard = shallowRef<GraphClipboard | null>(null)
  const hasClipboard = computed(() => Boolean(clipboard.value && clipboard.value.nodes.length > 0))
  const clipboardCount = computed(() => clipboard.value?.nodes.length ?? 0)
  const workflowName = ref('untitled-workflow')
  const selectedNodeId = ref<string | null>(null)
  const selectedEdgeId = ref<string | null>(null)
  const dirty = ref(false)
  const focusRequest = ref<{ id: string; token: number } | null>(null)
  const frameRequest = ref(0)

  const HISTORY_LIMIT = 5
  const NON_UNDOABLE_WIDGET_KEYS = new Set(['sessionsJson', 'activeSessionId'])
  const past = shallowRef<SerializedWorkflow[]>([])
  const future = shallowRef<SerializedWorkflow[]>([])
  let lastCoalesceKey = ''
  let lastCoalesceAt = 0

  const canUndo = computed(() => past.value.length > 0)
  const canRedo = computed(() => future.value.length > 0)

  function cloneSnapshot(): SerializedWorkflow {
    // toJSON() 已对所有节点/边/对象/数组做浅层结构重建，不可变大字符串（如 sessionsJson / outputs）由 V8 共享指针零拷贝复用
    return markRaw(toJSON())
  }

  /** Capture current graph state before a mutation. Optional coalesceKey groups rapid typing. */
  function captureHistorySnapshot(coalesceKey?: string) {
    const now = Date.now()
    if (coalesceKey && coalesceKey === lastCoalesceKey && now - lastCoalesceAt < 800) {
      lastCoalesceAt = now
      return
    }
    lastCoalesceKey = coalesceKey ?? ''
    lastCoalesceAt = now
    const snap = cloneSnapshot()
    const next = [...past.value, snap]
    past.value = next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next
    future.value = []
  }

  /** 起拖时仅记录节点坐标与分组尺寸（<0.02ms），避免在起拖第一帧同步序列化全图 */
  function captureLayoutSnapshot(): Map<string, NodeLayoutSnapshot> {
    const map = new Map<string, NodeLayoutSnapshot>()
    for (const node of nodes.value) {
      map.set(node.id, {
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
        ...(node.data.kind === 'group' && node.style && typeof node.style === 'object'
          ? { style: { ...(node.style as Record<string, string | number>) } }
          : {}),
      })
    }
    return map
  }

  /** 松手结束拖拽后，仅当节点实际发生位移时才将起拖前坐标补入撤销栈 */
  function commitDragHistorySnapshot(beforeLayout: Map<string, NodeLayoutSnapshot>): boolean {
    let moved = false
    for (const node of nodes.value) {
      const prev = beforeLayout.get(node.id)
      if (!prev) continue
      if (Math.round(node.position.x) !== prev.x || Math.round(node.position.y) !== prev.y) {
        moved = true
        break
      }
    }
    if (!moved) return false
    lastCoalesceKey = ''
    lastCoalesceAt = Date.now()
    const snap = toJSON()
    for (const node of snap.nodes) {
      const prev = beforeLayout.get(node.id)
      if (!prev) continue
      node.position = { x: prev.x, y: prev.y }
      if (prev.style) node.style = { ...prev.style }
    }
    const next = [...past.value, markRaw(snap)]
    past.value = next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next
    future.value = []
    return true
  }

  function restorePendingInput(data: FlowNode['data']) {
    const pending = data.activeInput
    if (!pending || data.jobId) return {}
    const queue = data.inputQueue ?? []
    return {
      activeInput: undefined,
      queuePaused: true,
      inputQueue: queue.some((item) => item.id === pending.id) ? queue : [pending, ...queue],
    }
  }

  function applySnapshot(workflow: SerializedWorkflow, preserveLiveSessions = false) {
    const liveSessionWidgets = preserveLiveSessions
      ? new Map(
          nodes.value
            .filter(
              (n) =>
                n.data.widgets?.sessionsJson !== undefined ||
                n.data.widgets?.activeSessionId !== undefined,
            )
            .map((n) => [
              n.id,
              {
                sessionsJson: n.data.widgets.sessionsJson,
                activeSessionId: n.data.widgets.activeSessionId,
              },
            ]),
        )
      : null
    for (const node of workflow.nodes) {
      if (node.type.startsWith('plugin:') && !NODE_DEFS[node.type]) {
        ensurePluginPlaceholderDef(node.type)
        ensurePluginNodeComponent(node.type)
      }
    }
    const validNodes = workflow.nodes.filter((node) => Boolean(NODE_DEFS[node.type]))
    const validIds = new Set(validNodes.map((node) => node.id))
    const lockedGroups = new Set(
      validNodes
        .filter((node) => node.type === 'group' && node.data.locked === true)
        .map((node) => node.id),
    )

    // Ensure group nodes always precede their children (required by Vue Flow parentNode).
    const ordered = [
      ...validNodes.filter((n) => n.type === 'group'),
      ...validNodes.filter((n) => n.type !== 'group'),
    ]

    nodes.value = ordered.map((node) => {
      const isGroup = node.type === 'group'
      const parentId =
        !isGroup && node.parentNode && validIds.has(node.parentNode) ? node.parentNode : undefined
      const isJsonPreview = node.type === 'json-preview' || node.data?.kind === 'json-preview'
      const normalizedPreviewText =
        isJsonPreview && typeof node.data.previewText === 'string'
          ? normalizeArtifactRefsInString(node.data.previewText)
          : node.data.previewText
      const normalizedOutputs =
        isJsonPreview && node.data.outputs
          ? Object.fromEntries(
              Object.entries(node.data.outputs).map(([k, v]) => [
                k,
                typeof v === 'string' ? normalizeArtifactRefsInString(v) : v,
              ]),
            )
          : node.data.outputs
      return {
        id: node.id,
        type: node.type,
        position: { ...node.position },
        ...(parentId ? { parentNode: parentId } : {}),
        ...(isGroup
          ? {
              zIndex: -1,
              dragHandle: '.group-drag-handle',
              style: node.style ?? { width: '360px', height: '240px' },
            }
          : {}),
        draggable: isGroup ? true : !(parentId && lockedGroups.has(parentId)),
        data: {
          ...node.data,
          awaitingOutput: isAwaitingOutput(node.data),
          ...restorePendingInput(node.data),
          ...(isJsonPreview
            ? { previewText: normalizedPreviewText, outputs: normalizedOutputs }
            : {}),
          widgets: (() => {
            const base = withModelDefaults(node.type as NodeKind, { ...node.data.widgets })
            const live = liveSessionWidgets?.get(node.id)
            if (live) {
              if (live.sessionsJson !== undefined) base.sessionsJson = live.sessionsJson
              if (live.activeSessionId !== undefined) base.activeSessionId = live.activeSessionId
            }
            return base
          })(),
          state:
            !isGroup && node.data.outputs?.__HUMAN_REVIEW__ && !node.data.outputs?.RESULT
              ? 'waiting'
              : !isGroup && (node.data.outputs || node.data.preview || node.data.previewText)
                ? 'done'
                : 'idle',
          progress:
            !isGroup && (node.data.outputs || node.data.preview || node.data.previewText)
              ? 100
              : 0,
          ...(isGroup
            ? { preview: undefined, previewText: undefined, outputs: undefined }
            : {}),
        },
      }
    })
    edges.value = workflow.edges
      .filter((edge) => validIds.has(edge.source) && validIds.has(edge.target))
      .map((edge) => {
        const sourceNode = validNodes.find((node) => node.id === edge.source)
        const targetNode = validNodes.find((node) => node.id === edge.target)
        const targetHandle =
          edge.targetHandle === 'visualConfig'
            ? 'VISUAL_CONFIG'
            : targetNode?.type === 'storyboard' && isStoryboardLoopHandle(edge.targetHandle)
              ? `${storyboardLoopBase(edge.targetHandle)}-in`
              : targetNode?.type === 'preview'
                ? 'in'
                : edge.targetHandle
        const sourceHandle =
          sourceNode?.type === 'storyboard' && isStoryboardLoopHandle(edge.sourceHandle)
            ? `${storyboardLoopBase(edge.sourceHandle)}-out`
            : sourceNode?.type === 'preview'
              ? edge.sourceHandle === 'PREVIEW_TOOL' || targetHandle === 'tools'
                ? 'PREVIEW_TOOL'
                : 'OUT'
              : edge.sourceHandle
        const portType: PortType = sourceNode
          ? sourceNode.type === 'storyboard' && isStoryboardLoopHandle(sourceHandle)
            ? 'TEXT'
            : ((sourceNode.type === 'quality-judge' || sourceNode.type === 'judge') && sourceHandle.startsWith('qj-branch-')) ||
                (sourceNode.type === 'jev-judge' && sourceHandle.startsWith('jev-branch-'))
              ? 'MEDIA'
              : normalizeLegacyPortType(
                  NODE_DEFS[sourceNode.type]?.outputs.find((port) => port.id === sourceHandle)?.type,
                  'TEXT',
                )
          : 'TEXT'
        return makeEdge(edge.id, { ...edge, sourceHandle, targetHandle }, portType)
      })
    workflowName.value = workflow.name || 'untitled-workflow'
    if (selectedNodeId.value && !validIds.has(selectedNodeId.value)) {
      selectedNodeId.value = null
    }
    unifyAllVisualConfigClusters()
    propagateStaticFrom()
    lastCoalesceKey = ''
    touch()
  }

  function isVisualConfigEdgeLocal(edge: { sourceHandle?: string | null; targetHandle?: string | null }): boolean {
    return (
      edge.sourceHandle === 'VISUAL_CONFIG' ||
      edge.targetHandle === 'VISUAL_CONFIG' ||
      edge.targetHandle === 'visualConfig'
    )
  }

  function getVisualConfigClusterIds(startNodeId: string): string[] {
    const visited = new Set<string>([startNodeId])
    const queue = [startNodeId]
    while (queue.length > 0) {
      const cur = queue.shift()!
      for (const edge of edges.value) {
        if (!isVisualConfigEdgeLocal(edge)) continue
        let neighbor: string | null = null
        if (edge.source === cur) neighbor = edge.target
        else if (edge.target === cur) neighbor = edge.source
        if (neighbor && !visited.has(neighbor)) {
          visited.add(neighbor)
          queue.push(neighbor)
        }
      }
    }
    return Array.from(visited)
  }

  function applyVisualConfigToCluster(startNodeId: string, configValue: WidgetValue) {
    const clusterIds = getVisualConfigClusterIds(startNodeId)
    for (const cid of clusterIds) {
      const member = nodes.value.find((item) => item.id === cid)
      if (!member) continue
      if (member.data.widgets.visualConfig !== configValue) {
        member.data.widgets = { ...member.data.widgets, visualConfig: configValue }
      }
    }
  }

  function unifyAllVisualConfigClusters() {
    const seen = new Set<string>()
    for (const edge of edges.value) {
      if (!isVisualConfigEdgeLocal(edge)) continue
      if (seen.has(edge.source)) continue
      const clusterIds = getVisualConfigClusterIds(edge.source)
      for (const cid of clusterIds) seen.add(cid)
      if (clusterIds.length <= 1) continue
      // 优先选择已锁定且非空的配置，否则取第一个非空配置，统一整组共用
      let canonical = ''
      let canonicalLocked = false
      for (const cid of clusterIds) {
        const n = nodes.value.find((item) => item.id === cid)
        const raw = String(n?.data.widgets?.visualConfig ?? '').trim()
        if (!raw) continue
        let isLocked = false
        try {
          isLocked = (JSON.parse(raw) as { locked?: unknown })?.locked === true
        } catch {
          isLocked = false
        }
        if (!canonical || (isLocked && !canonicalLocked)) {
          canonical = raw
          canonicalLocked = isLocked
        }
      }
      if (canonical) {
        applyVisualConfigToCluster(edge.source, canonical)
      }
    }
  }

  function undo(): boolean {
    if (past.value.length === 0) return false
    const previous = past.value[past.value.length - 1]
    past.value = past.value.slice(0, -1)
    future.value = [...future.value, cloneSnapshot()]
    applySnapshot(previous, true)
    return true
  }

  function redo(): boolean {
    if (future.value.length === 0) return false
    const next = future.value[future.value.length - 1]
    future.value = future.value.slice(0, -1)
    past.value = [...past.value, cloneSnapshot()]
    applySnapshot(next, true)
    return true
  }

  const selectedNode = computed(
    () => nodes.value.find((node) => node.id === selectedNodeId.value) ?? null,
  )

  const issues = computed(() => validateGraph(nodes.value, edges.value))
  const issueCount = computed(() => countIssues(issues.value))
  /** 执行计划：把模型归属（凭据引用 / 端点 / 协议）一并挂到步骤参数上，引擎据此取凭据。 */
  const plan = computed(() => {
    const raw = buildPlan(nodes.value, edges.value, workflowName.value)
    const models = useModelStore()
    const settings = useSettingsStore()
    return enrichExecutionPlan(raw, {
      providers: models.providers,
      ttsProviders: settings.ttsProviders,
      activeTts: settings.activeTts,
      siteSessions: settings.siteSessions,
      jevConfig: settings.jevConfig,
    })
  })

  const stats = computed(() => {
    const execNodes = nodes.value.filter((node) => node.data.kind !== 'group')
    return {
      nodes: execNodes.length,
      edges: edges.value.length,
      outputs: execNodes.filter((node) => NODE_DEFS[node.data.kind]?.category === 'output').length,
    }
  })

  const canRun = computed(() => nodes.value.length > 0 && issueCount.value.errors === 0)

  const revision = ref(0)
  const workspaceVersion = ref(0)

  let isStaticCascading = false
  let inputRunner: ((triggers: NodeInputTrigger[]) => void) | null = null
  function registerInputRunner(runner: (triggers: NodeInputTrigger[]) => void) {
    inputRunner = runner
  }
  function propagateStaticFrom(
    startNodeIds?: string[],
    opts?: { triggerAsync?: boolean; release?: boolean; ports?: string[] },
  ) {
    if (isStaticCascading) return
    isStaticCascading = true
    const asyncTriggers: NodeInputTrigger[] = []
    const triggerAsync = opts?.triggerAsync === true
    try {
      if (triggerAsync && !opts?.release) {
        for (const id of startNodeIds ?? []) {
          const node = nodes.value.find((item) => item.id === id)
          if (node && !node.data.locked) {
            node.data.awaitingOutput = isDynamicNode(node.data.kind) && hasNodeResult(node)
          }
        }
      }
      propagateStaticCascade(
        nodes.value,
        edges.value,
        startNodeIds,
        triggerAsync ? asyncTriggers : undefined,
        opts,
      )
    } finally {
      isStaticCascading = false
    }
    if (triggerAsync && asyncTriggers.length > 0 && inputRunner) {
      inputRunner(asyncTriggers)
    }
  }

  function touch() {
    dirty.value = true
    revision.value += 1
  }

  function selectNode(id: string | null) {
    selectedNodeId.value = id
    if (id) selectedEdgeId.value = null
  }

  function selectEdge(id: string | null) {
    selectedEdgeId.value = id
    if (id) selectedNodeId.value = null
  }

  /**
   * Z-index hierarchy:
   * -10 : group containers
   *   0 : normal edges (below all nodes)
   *  10 : unselected nodes
   *  50 : edges connected to the selected node (or directly selected edge) — above other nodes, below selected node
   * 100 : currently selected node
   */
  function syncZIndices() {
    const selNode = selectedNodeId.value
    const selEdge = selectedEdgeId.value
    const selIsGroup = selNode
      ? nodes.value.some((n) => n.id === selNode && n.data.kind === 'group')
      : false

    for (const node of nodes.value) {
      const targetZ =
        node.data.kind === 'group'
          ? -10
          : !selIsGroup && node.id === selNode
            ? 100
            : 10
      if (node.zIndex !== targetZ) node.zIndex = targetZ
    }

    for (const edge of edges.value) {
      const attachedToSelected =
        !selIsGroup && selNode !== null && (edge.source === selNode || edge.target === selNode)
      const targetZ = attachedToSelected || edge.id === selEdge ? 50 : 0
      if (edge.zIndex !== targetZ) edge.zIndex = targetZ
    }
  }

  watch(
    [selectedNodeId, selectedEdgeId, () => nodes.value.length, () => edges.value.length],
    syncZIndices,
    { immediate: true },
  )

  function requestFocus(id: string) {
    focusRequest.value = { id, token: Date.now() + Math.random() }
  }

  /** Model pickers start on the configured default instead of an empty value. */
  function withModelDefaults(
    kind: NodeKind,
    widgets: Record<string, WidgetValue>,
  ): Record<string, WidgetValue> {
    const def = NODE_DEFS[kind]
    if (!def) return widgets
    const models = useModelStore()
    const next = { ...widgets }
    for (const widget of def.widgets) {
      if (widget.kind !== 'model') continue
      if (!next[widget.key]) next[widget.key] = models.defaultId(widget.modelKind ?? 'text')
    }
    return next
  }

  function addNode(kind: NodeKind, position: { x: number; y: number }, select = true): FlowNode {
    captureHistorySnapshot()
    const def = NODE_DEFS[kind]
    const id = nextNodeId(nodes.value)
    const initialWidgets = withModelDefaults(kind, defaultWidgets(kind))
    if (kind === 'task-list' && !String(initialWidgets.tableName ?? '').trim()) {
      initialWidgets.tableName = `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    }
    const node: FlowNode = {
      id,
      type: kind,
      position,
      data: {
        kind,
        title: def.title,
        widgets: initialWidgets,
        state: 'idle',
        progress: 0,
      },
    }
    nodes.value = [...nodes.value, node]
    if (select) selectedNodeId.value = id
    touch()
    return node
  }

  function removeNode(id: string) {
    const target = nodes.value.find((node) => node.id === id)
    if (!target) return
    if (target.data.kind === 'group') {
      ungroup(id)
      return
    }
    const parentId = target.parentNode
    captureHistorySnapshot()
    nodes.value = nodes.value.filter((node) => node.id !== id)
    edges.value = edges.value.filter((edge) => edge.source !== id && edge.target !== id)
    if (selectedNodeId.value === id) selectedNodeId.value = null
    if (parentId) {
      fitGroupBounds(parentId)
    }
    touch()
  }

  /** Recompute a group's position & size to tightly wrap all its children (expand or shrink on all 4 sides). */
  function fitGroupBounds(groupId: string) {
    const res = fitGroupBoundsInList(nodes.value, groupId)
    if (!res.changed) return
    if (res.removed) {
      nodes.value = res.nodes
      if (selectedNodeId.value === groupId) selectedNodeId.value = null
      return
    }
    touch()
  }

  /** Lightweight live expansion on right/bottom edges while dragging a child node (no origin shift = zero jitter). */
  function expandGroupLive(groupId: string) {
    expandGroupLiveInList(nodes.value, groupId)
  }

  /** Pin selected non-group nodes into a new movable group container. */
  function groupNodes(ids: string[], title?: string): FlowNode | null {
    const hasTargets = nodes.value.some((n) => ids.includes(n.id) && n.data.kind !== 'group')
    if (!hasTargets) return null
    captureHistorySnapshot()
    const created = createGroupForNodes(nodes.value, ids, title)
    if (!created) return null
    nodes.value = created.nodes
    selectedNodeId.value = created.groupNode.id
    touch()
    return created.groupNode
  }

  /** Lock/unlock all child nodes inside a group; the group itself stays draggable. */
  function toggleGroupLock(groupId: string) {
    const group = nodes.value.find((n) => n.id === groupId && n.data.kind === 'group')
    if (!group) return
    captureHistorySnapshot()
    const nextLocked = !(group.data.locked === true)
    nodes.value = nodes.value.map((node) => {
      if (node.id === groupId) {
        return {
          ...node,
          draggable: true,
          data: { ...node.data, locked: nextLocked },
        }
      }
      if (node.parentNode === groupId) {
        return {
          ...node,
          draggable: !nextLocked,
        }
      }
      return node
    })
    touch()
  }

  /** Dissolve a group, restoring all children to absolute canvas coordinates. */
  function ungroup(groupId: string) {
    const group = nodes.value.find((n) => n.id === groupId && n.data.kind === 'group')
    if (!group) return
    captureHistorySnapshot()
    nodes.value = nodes.value
      .filter((n) => n.id !== groupId)
      .map((node) => {
        if (node.parentNode !== groupId) return node
        const { parentNode: _removed, ...rest } = node
        return {
          ...rest,
          position: {
            x: Math.round(group.position.x + node.position.x),
            y: Math.round(group.position.y + node.position.y),
          },
          draggable: true,
        }
      })
    if (selectedNodeId.value === groupId) selectedNodeId.value = null
    touch()
  }

  function duplicateNode(id: string) {
    duplicateNodes([id])
  }

  function duplicateNodes(ids: string[]): string[] {
    const hasTargets = nodes.value.some((n) => ids.includes(n.id))
    if (!hasTargets) return []
    captureHistorySnapshot()
    const result = duplicateSubgraph(nodes.value, edges.value, ids)
    if (!result) return []
    nodes.value = result.nodes
    edges.value = result.edges
    selectedNodeId.value = result.createdIds[0] ?? null
    touch()
    return result.createdIds
  }

  function removeNodes(ids: string[]): number {
    const removeSet = expandIdsWithGroupChildren(nodes.value, ids)
    const existingCount = nodes.value.filter((n) => removeSet.has(n.id)).length
    if (existingCount === 0) return 0

    captureHistorySnapshot()
    const affectedParents = new Set<string>()
    for (const n of nodes.value) {
      if (removeSet.has(n.id) && n.parentNode && !removeSet.has(n.parentNode)) {
        affectedParents.add(n.parentNode)
      }
    }

    nodes.value = nodes.value.filter((n) => !removeSet.has(n.id))
    edges.value = edges.value.filter((e) => !removeSet.has(e.source) && !removeSet.has(e.target))
    if (selectedNodeId.value && removeSet.has(selectedNodeId.value)) {
      selectedNodeId.value = null
    }
    for (const parentId of affectedParents) {
      fitGroupBounds(parentId)
    }
    touch()
    return existingCount
  }

  function copyNodes(ids: string[]): number {
    const snap = buildClipboardSnapshot(nodes.value, edges.value, ids)
    if (!snap) return 0
    clipboard.value = snap
    return snap.nodes.length
  }

  function pasteClipboard(targetPos: { x: number; y: number }): string[] {
    const buf = clipboard.value
    if (!buf || buf.nodes.length === 0) return []
    captureHistorySnapshot()
    const result = materializeClipboard(nodes.value, edges.value, buf, targetPos)
    const createdSet = new Set(result.createdIds)
    // 复制/粘贴任务组件时自动分配独立 tableName，保证每个任务组件数据互不串台
    for (const n of result.nodes) {
      if (createdSet.has(n.id) && n.data.kind === 'task-list') {
        n.data.widgets = {
          ...n.data.widgets,
          tableName: `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        }
      }
    }
    nodes.value = result.nodes
    edges.value = result.edges
    selectedNodeId.value = result.createdIds[0] ?? null
    clipboard.value = null
    touch()
    return result.createdIds
  }

  function updateWidget(id: string, key: string, value: WidgetValue) {
    const node = nodes.value.find((item) => item.id === id)
    if (!node) return
    if (key === 'visualConfig') {
      const clusterIds = getVisualConfigClusterIds(id)
      const hasDiff = clusterIds.some((cid) => {
        const member = nodes.value.find((item) => item.id === cid)
        return member && member.data.widgets.visualConfig !== value
      })
      if (!hasDiff) return
      captureHistorySnapshot(`widget:${id}:${key}`)
      applyVisualConfigToCluster(id, value)
      touch()
      return
    }
    if (node.data.widgets[key] === value) return
    if (!NON_UNDOABLE_WIDGET_KEYS.has(key)) {
      captureHistorySnapshot(`widget:${id}:${key}`)
    }
    node.data.widgets = { ...node.data.widgets, [key]: value }
    // 文本编辑只更新草稿，触发时才提交到输出口。
    if (
      !NON_UNDOABLE_WIDGET_KEYS.has(key) &&
      node.data.kind !== 'text-input' &&
      isStaticNode(node.data.kind) &&
      canRefreshLocally(node.data.kind)
    ) {
      propagateStaticFrom([id])
    }
    touch()
  }

  function renameNode(id: string, title: string) {
    const node = nodes.value.find((item) => item.id === id)
    if (!node || node.data.title === title) return
    captureHistorySnapshot(`rename:${id}`)
    node.data.title = title
    // 重命名仅同步下游纯前端模板/组装的变量名，不触发后端异步静态节点
    propagateStaticFrom([id])
    touch()
  }

  function setNodeExecutor(id: string, executor: StepExecutor) {
    const node = nodes.value.find((item) => item.id === id)
    if (!node || node.data.executor === executor) return
    captureHistorySnapshot()
    node.data.executor = executor
    touch()
  }

  /** Lock/unlock a normal node's output so it stays fixed and won't be regenerated on run/refresh. */
  function toggleNodeLock(id: string) {
    const node = nodes.value.find((item) => item.id === id)
    if (!node || node.data.kind === 'group') return
    captureHistorySnapshot()
    node.data.locked = !node.data.locked
    touch()
  }

  function resizeNode(id: string, width?: number, height?: number) {
    const node = nodes.value.find((item) => item.id === id)
    if (!node) return
    const nextW = width !== undefined ? Math.round(width) : node.data.width
    const nextH = height !== undefined ? Math.round(height) : node.data.height
    node.data.width = nextW
    node.data.height = nextH
    if (node.data.kind === 'group') {
      const styleObj =
        node.style && typeof node.style === 'object'
          ? { ...(node.style as Record<string, string | number>) }
          : {}
      if (nextW !== undefined) styleObj.width = `${nextW}px`
      if (nextH !== undefined) styleObj.height = `${nextH}px`
      node.style = styleObj
    }
    if (node.parentNode) {
      expandGroupLive(node.parentNode)
    }
    touch()
  }

  function connect(connection: Connection): ConnectResult {
    const { source, target, sourceHandle, targetHandle } = connection
    if (!source || !target) return { ok: false, reason: '连线缺少端点' }
    if (source === target) return { ok: false, reason: '节点不能连接到自身' }

    const nodeA = nodes.value.find((node) => node.id === source)
    const nodeB = nodes.value.find((node) => node.id === target)
    if (!nodeA || !nodeB) return { ok: false, reason: '节点不存在' }

    const findInputPort = (node: FlowNode, handle: string | null | undefined) => {
      if (node.data.kind === 'storyboard' && typeof handle === 'string' && handle.startsWith('shot-')) {
        return { id: handle, label: '分镜提示词', type: 'TEXT' as PortType, optional: true, multiple: false }
      }
      return NODE_DEFS[node.data.kind]?.inputs.find((port) => port.id === handle) ?? null
    }
    const findOutputPort = (node: FlowNode, handle: string | null | undefined) => {
      if ((node.data.kind === 'quality-judge' || node.data.kind === 'judge') && typeof handle === 'string' && handle.startsWith('qj-branch-')) {
        return { id: handle, label: '分支', type: 'MEDIA' as PortType }
      }
      if (node.data.kind === 'jev-judge' && typeof handle === 'string' && handle.startsWith('jev-branch-')) {
        return { id: handle, label: '分支', type: 'MEDIA' as PortType }
      }
      const dynamicPluginPort = findPluginDynamicOutputPort(node, handle)
      if (dynamicPluginPort) return dynamicPluginPort
      return NODE_DEFS[node.data.kind]?.outputs.find((port) => port.id === handle) ?? null
    }

    const aIsLoop = nodeA.data.kind === 'storyboard' && isStoryboardLoopHandle(sourceHandle)
    const bIsLoop = nodeB.data.kind === 'storyboard' && isStoryboardLoopHandle(targetHandle)

    // Case 1.5: Bidirectional CONFIG port (`VISUAL_CONFIG` ↔ `VISUAL_CONFIG`)
    if (sourceHandle === 'VISUAL_CONFIG' && targetHandle === 'VISUAL_CONFIG') {
      const aOut = findOutputPort(nodeA, sourceHandle)
      const bOut = findOutputPort(nodeB, targetHandle)
      if (aOut?.type === 'CONFIG' && bOut?.type === 'CONFIG') {
        const exists = edges.value.some(
          (e) =>
            (e.sourceHandle === 'VISUAL_CONFIG' || e.targetHandle === 'VISUAL_CONFIG') &&
            ((e.source === nodeA.id && e.target === nodeB.id) ||
              (e.source === nodeB.id && e.target === nodeA.id)),
        )
        if (exists) return { ok: true }
        captureHistorySnapshot()
        const id = `e-${nodeA.id}-VISUAL_CONFIG-${nodeB.id}-VISUAL_CONFIG`
        edges.value = [
          ...edges.value,
          makeEdge(
            id,
            {
              source: nodeA.id,
              target: nodeB.id,
              sourceHandle: 'VISUAL_CONFIG',
              targetHandle: 'VISUAL_CONFIG',
            },
            'CONFIG',
          ),
        ]
        // 连线建立后立即共用同一份表格配置（优先源节点非空配置，否则采用目标节点配置）
        const srcCfg = String(nodeA.data.widgets?.visualConfig ?? '').trim()
        const dstCfg = String(nodeB.data.widgets?.visualConfig ?? '').trim()
        const sharedCfg = srcCfg || dstCfg
        if (sharedCfg) {
          applyVisualConfigToCluster(nodeA.id, sharedCfg)
        }
        touch()
        return { ok: true }
      }
    }

    // Case 1: One endpoint is a Storyboard in-loop port (accepts outgoing TEXT → input and incoming IMAGE/AUDIO ← output).
    if (aIsLoop || bIsLoop) {
      if (aIsLoop && bIsLoop) return { ok: false, reason: '两个内循环端口不能直接互连' }
      const sbNode = aIsLoop ? nodeA : nodeB
      const rawLoopHandle = (aIsLoop ? sourceHandle : targetHandle) as string
      const isAudioLoop = isStoryboardAudioLoopHandle(rawLoopHandle)
      const expectedReturnType: PortType = isAudioLoop ? 'AUDIO' : 'IMAGE'
      const loopLabel = isAudioLoop ? '语音循环' : '生图循环'
      const loopBase = storyboardLoopBase(rawLoopHandle)
      const loopOutHandle = `${loopBase}-out`
      const loopInHandle = `${loopBase}-in`
      const otherNode = aIsLoop ? nodeB : nodeA
      const otherHandle = (aIsLoop ? targetHandle : sourceHandle) ?? ''

      const otherInput = findInputPort(otherNode, otherHandle)
      if (otherInput) {
        if (!canConnectPort('TEXT', otherInput.type)) {
          return { ok: false, reason: `「文本」不能连接到「${PORT_LABELS[otherInput.type]}」` }
        }
        captureHistorySnapshot()
        edges.value = edges.value.filter(
          (edge) =>
            !(edge.source === sbNode.id && edge.sourceHandle === loopOutHandle) &&
            (otherInput.multiple ||
              !(edge.target === otherNode.id && edge.targetHandle === otherHandle)),
        )
        const id = `e-${sbNode.id}-${loopOutHandle}-${otherNode.id}-${otherHandle}`
        edges.value = [
          ...edges.value,
          makeEdge(
            id,
            { source: sbNode.id, sourceHandle: loopOutHandle, target: otherNode.id, targetHandle: otherHandle },
            'TEXT',
          ),
        ]
        touch()
        return { ok: true }
      }

      const otherOutput = findOutputPort(otherNode, otherHandle)
      if (otherOutput) {
        if (!canConnectPort(otherOutput.type, expectedReturnType)) {
          return {
            ok: false,
            reason: `${loopLabel}回传需要「${PORT_LABELS[expectedReturnType]}」输出（当前为「${PORT_LABELS[otherOutput.type]}」）`,
          }
        }
        captureHistorySnapshot()
        edges.value = edges.value.filter(
          (edge) => !(edge.target === sbNode.id && edge.targetHandle === loopInHandle),
        )
        const id = `e-${otherNode.id}-${otherHandle}-${sbNode.id}-${loopInHandle}`
        edges.value = [
          ...edges.value,
          makeEdge(
            id,
            { source: otherNode.id, sourceHandle: otherHandle, target: sbNode.id, targetHandle: loopInHandle },
            expectedReturnType,
          ),
        ]
        touch()
        return { ok: true }
      }

      return {
        ok: false,
        reason: isAudioLoop
          ? '请连接到生成语音组件的文本输入或语音输出端口'
          : '请连接到生图组件的文本输入或图片输出端口',
      }
    }

    // Case 1.5: Agent `tools` ↔ `tools` peer-to-peer connection (智能体工具口互联 = 相互发送消息)
    const inA = findInputPort(nodeA, sourceHandle)
    const inB = findInputPort(nodeB, targetHandle)
    if (
      inA?.type === 'TOOL' &&
      inB?.type === 'TOOL' &&
      NODE_DEFS[nodeA.data.kind]?.isAgentBased &&
      NODE_DEFS[nodeB.data.kind]?.isAgentBased
    ) {
      captureHistorySnapshot()
      // Deduplicate in both directions (A↔B)
      edges.value = edges.value.filter(
        (edge) =>
          !(
            (edge.source === nodeA.id &&
              edge.sourceHandle === inA.id &&
              edge.target === nodeB.id &&
              edge.targetHandle === inB.id) ||
            (edge.source === nodeB.id &&
              edge.sourceHandle === inB.id &&
              edge.target === nodeA.id &&
              edge.targetHandle === inA.id)
          ),
      )
      const id = `e-${nodeA.id}-${inA.id}-${nodeB.id}-${inB.id}`
      edges.value = [
        ...edges.value,
        makeEdge(
          id,
          {
            source: nodeA.id,
            target: nodeB.id,
            sourceHandle: inA.id,
            targetHandle: inB.id,
          },
          'TOOL',
        ),
      ]
      touch()
      return { ok: true }
    }

    // Case 2: Normal output → input connection (supports dragging from either end under Loose mode).
    let srcNode = nodeA
    let srcHandle = sourceHandle ?? ''
    let dstNode = nodeB
    let dstHandle = targetHandle ?? ''

    if (!findOutputPort(srcNode, srcHandle) || !findInputPort(dstNode, dstHandle)) {
      if (findOutputPort(nodeB, targetHandle) && findInputPort(nodeA, sourceHandle)) {
        srcNode = nodeB
        srcHandle = targetHandle ?? ''
        dstNode = nodeA
        dstHandle = sourceHandle ?? ''
      } else if (
        findOutputPort(srcNode, srcHandle)?.type === 'TOOL' &&
        findInputPort(dstNode, 'tools')?.type === 'TOOL'
      ) {
        // 顶部「工具」与「智能体工具」距离较近，拖拽吸附到目标同侧口时自动落到目标的 tools 入口
        dstHandle = 'tools'
      } else {
        return { ok: false, reason: '请连接输出端口与输入端口' }
      }
    }

    const targetPort = findInputPort(dstNode, dstHandle)
    if (!targetPort) return { ok: false, reason: '目标端口不接受连接' }

    const sourceType = resolvePortType(srcNode, srcHandle)
    if (!canConnectPort(sourceType, targetPort.type)) {
      return {
        ok: false,
        reason: `「${PORT_LABELS[sourceType]}」不能连接到「${PORT_LABELS[targetPort.type]}」`,
      }
    }
    const edgePortType: PortType = sourceType !== 'MEDIA' ? sourceType : targetPort.type

    captureHistorySnapshot()
    // 「父节点」(AGENT_TOOL) 连入上级智能体时，一个子智能体只归属一个父节点
    if (srcHandle === 'AGENT_TOOL') {
      edges.value = edges.value.filter(
        (edge) => !(edge.source === srcNode.id && edge.sourceHandle === 'AGENT_TOOL'),
      )
    }
    if (targetPort.multiple) {
      // Multi-input port: keep existing links, only deduplicate identical source→target link.
      edges.value = edges.value.filter(
        (edge) =>
          !(
            edge.source === srcNode.id &&
            edge.sourceHandle === srcHandle &&
            edge.target === dstNode.id &&
            edge.targetHandle === dstHandle
          ),
      )
    } else {
      // Single-input port accepts one link — replace whatever was there.
      edges.value = edges.value.filter(
        (edge) => !(edge.target === dstNode.id && edge.targetHandle === dstHandle),
      )
    }

    const id = `e-${srcNode.id}-${srcHandle}-${dstNode.id}-${dstHandle}`
    edges.value = [
      ...edges.value,
      makeEdge(
        id,
        {
          source: srcNode.id,
          target: dstNode.id,
          sourceHandle: srcHandle,
          targetHandle: dstHandle,
        },
        edgePortType,
      ),
    ]
    propagateStaticFrom([srcNode.id])
    touch()
    return { ok: true }
  }

  function disconnectNode(id: string) {
    const hasEdges = edges.value.some((edge) => edge.source === id || edge.target === id)
    if (!hasEdges) return 0
    captureHistorySnapshot()
    const before = edges.value.length
    edges.value = edges.value.filter((edge) => edge.source !== id && edge.target !== id)
    const removed = before - edges.value.length
    if (removed > 0) touch()
    return removed
  }

  function removeEdge(id: string) {
    if (!edges.value.some((edge) => edge.id === id)) return
    captureHistorySnapshot()
    edges.value = edges.value.filter((edge) => edge.id !== id)
    if (selectedEdgeId.value === id) selectedEdgeId.value = null
    touch()
  }

  function setWorkflowName(name: string) {
    const next = name.trim() || 'untitled-workflow'
    if (next === workflowName.value) return
    captureHistorySnapshot()
    workflowName.value = next
    touch()
  }

  function loadWorkflow(workflow: SerializedWorkflow, resetHistory = true) {
    workspaceVersion.value++
    if (resetHistory) {
      past.value = []
      future.value = []
      lastCoalesceKey = ''
    }
    applySnapshot(workflow)
    selectedNodeId.value = null
    frameRequest.value += 1
  }

  function loadExample() {
    captureHistorySnapshot()
    loadWorkflow(createExampleWorkflow(), false)
  }

  function clear() {
    if (nodes.value.length === 0 && edges.value.length === 0) return
    captureHistorySnapshot()
    workspaceVersion.value++
    nodes.value = []
    edges.value = []
    selectedNodeId.value = null
    workflowName.value = 'untitled-workflow'
    touch()
  }

  function toJSON(): SerializedWorkflow {
    return {
      version: 1,
      name: workflowName.value,
      nodes: nodes.value.map((node) => ({
        id: node.id,
        type: node.data.kind,
        position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
        ...(node.parentNode ? { parentNode: node.parentNode } : {}),
        ...(node.data.kind === 'group' && node.style && typeof node.style === 'object'
          ? { style: { ...(node.style as Record<string, string | number>) } }
          : {}),
        data: {
          kind: node.data.kind,
          title: node.data.title,
          widgets: withModelDefaults(node.type as NodeKind, { ...node.data.widgets }),
          executor: node.data.executor,
          ...(node.data.width !== undefined ? { width: node.data.width } : {}),
          ...(node.data.height !== undefined ? { height: node.data.height } : {}),
          ...(node.data.locked === true ? { locked: true } : {}),
          ...(node.data.kind !== 'group'
            ? {
                ...(node.data.preview !== undefined ? { preview: node.data.preview } : {}),
                ...(node.data.previewText !== undefined ? { previewText: node.data.previewText } : {}),
                ...(node.data.activeInput && { activeInput: node.data.activeInput }),
                ...(node.data.inputQueue?.length && { inputQueue: [...node.data.inputQueue] }),
                ...(node.data.jobId && {
                  jobId: node.data.jobId,
                  jobInputId: node.data.jobInputId,
                  jobBatchId: node.data.jobBatchId,
                  imageJobIds: node.data.imageJobIds,
                }),
                ...(node.data.queuePaused && { queuePaused: true }),
                ...(isAwaitingOutput(node.data) && { awaitingOutput: true }),
                ...(node.data.releasedOutputs && { releasedOutputs: { ...node.data.releasedOutputs } }),
                ...(node.data.outputs !== undefined ? { outputs: { ...node.data.outputs } } : {}),
              }
            : {}),
          state: 'idle',
          progress: 0,
        },
      })),
      edges: edges.value.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: String(edge.sourceHandle ?? ''),
        targetHandle: String(edge.targetHandle ?? ''),
      })),
    }
  }

  function isJsonPreviewCacheEnabled(node: FlowNode): boolean {
    return node.data.kind === 'json-preview' && node.data.widgets?.cacheMode === true
  }

  function resetRuntimeState() {
    for (const node of nodes.value) {
      if (node.data.kind === 'group') {
        node.data.state = 'idle'
        node.data.progress = 0
        node.data.assignee = undefined
        node.data.error = undefined
        continue
      }
      if (node.data.locked === true) {
        node.data.error = undefined
        continue
      }
      node.data.state = 'idle'
      node.data.progress = 0
      node.data.assignee = undefined
      node.data.error = undefined
      node.data.elapsedMs = undefined
      node.data.awaitingOutput = false
      // 仅开启缓存模式的 JSON 预览保留已有数据，其余节点重跑前一律清空旧运行数据
      if (!isJsonPreviewCacheEnabled(node)) {
        node.data.outputs = undefined
        node.data.preview = undefined
        node.data.previewText = undefined
      }
    }
    propagateStaticFrom()
  }

  /** 取消执行时仅停止正在运行/等待中的节点，绝不清空画布上已有的预览图片、视频、文字和 JSON 预览数据。 */
  function stopRunningState() {
    for (const node of nodes.value) {
      if (node.data.state === 'running' || node.data.state === 'waiting') {
        const hasResult = Boolean(
          node.data.outputs || node.data.preview || node.data.previewText,
        )
        node.data.state = hasResult ? 'done' : 'idle'
        node.data.progress = hasResult ? 100 : 0
        node.data.assignee = undefined
      }
    }
  }

  /** The project store owns persistence; it calls this once a save lands. */
  function markClean() {
    dirty.value = false
  }

  return {
    nodes,
    edges,
    workflowName,
    selectedNodeId,
    selectedEdgeId,
    selectedNode,
    dirty,
    revision,
    workspaceVersion,
    touch,
    issues,
    issueCount,
    plan,
    stats,
    canRun,
    canUndo,
    canRedo,
    focusRequest,
    frameRequest,
    captureHistorySnapshot,
    captureLayoutSnapshot,
    commitDragHistorySnapshot,
    undo,
    redo,
    selectNode,
    selectEdge,
    requestFocus,
    addNode,
    removeNode,
    duplicateNode,
    duplicateNodes,
    removeNodes,
    clipboard,
    hasClipboard,
    clipboardCount,
    copyNodes,
    pasteClipboard,
    groupNodes,
    toggleGroupLock,
    ungroup,
    fitGroupBounds,
    expandGroupLive,
    updateWidget,
    renameNode,
    setNodeExecutor,
    toggleNodeLock,
    resizeNode,
    connect,
    disconnectNode,
    removeEdge,
    setWorkflowName,
    loadWorkflow,
    loadExample,
    clear,
    toJSON,
    markClean,
    resetRuntimeState,
    stopRunningState,
    propagateStaticFrom,
    registerInputRunner,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useGraphStore, import.meta.hot))
}
