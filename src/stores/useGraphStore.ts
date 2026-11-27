import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'
import type { Connection } from '@vue-flow/core'
import { NODE_DEFS, PORT_COLORS, defaultWidgets } from '@/data/nodeDefs'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { createExampleWorkflow } from '@/data/exampleWorkflow'
import {
  buildPlan,
  countIssues,
  isStoryboardAudioLoopHandle,
  isStoryboardLoopHandle,
  resolvePortType,
  storyboardLoopBase,
  validateGraph,
  type ImageLoopConfig,
} from '@/mappers/workflowMapper'
import type { FlowEdge, FlowNode, GraphNodeData, NodeKind, StepExecutor, WidgetValue } from '@/types/graph'
import type { SerializedWorkflow } from '@/types/workflow'
import type { PortType } from '@/types/graph'

export interface ConnectResult {
  ok: boolean
  reason?: string
}

function nextNodeId(nodes: FlowNode[]): string {
  let max = 0
  for (const node of nodes) {
    const parsed = Number.parseInt(node.id, 10)
    if (!Number.isNaN(parsed)) max = Math.max(max, parsed)
  }
  return String(max + 1)
}

function edgeStyle(portType: PortType) {
  return {
    stroke: PORT_COLORS[portType],
    strokeWidth: 1.8,
    opacity: portType === 'SYNC' ? 0.95 : 0.9,
    ...(portType === 'SYNC' ? { strokeDasharray: '5 4' } : {}),
  }
}

function makeEdge(
  id: string,
  connection: { source: string; target: string; sourceHandle: string; targetHandle: string },
  portType: PortType,
): FlowEdge {
  return {
    id,
    source: connection.source,
    target: connection.target,
    sourceHandle: connection.sourceHandle,
    targetHandle: connection.targetHandle,
    type: 'default',
    selectable: true,
    interactionWidth: 20,
    zIndex: 0,
    data: { portType },
    style: edgeStyle(portType),
  }
}

export interface ClipboardNodeItem {
  origId: string
  type: NodeKind
  relX: number
  relY: number
  parentOrigId?: string
  extent?: FlowNode['extent']
  style?: FlowNode['style']
  zIndex?: number
  data: GraphNodeData
}

export interface ClipboardEdgeItem {
  sourceOrigId: string
  targetOrigId: string
  sourceHandle: string
  targetHandle: string
  portType: PortType
}

export interface GraphClipboard {
  nodes: ClipboardNodeItem[]
  edges: ClipboardEdgeItem[]
}

export const useGraphStore = defineStore('graph', () => {
  const nodes: Ref<FlowNode[]> = ref([])
  const edges: Ref<FlowEdge[]> = ref([])
  const clipboard = ref<GraphClipboard | null>(null)
  const hasClipboard = computed(() => Boolean(clipboard.value && clipboard.value.nodes.length > 0))
  const clipboardCount = computed(() => clipboard.value?.nodes.length ?? 0)
  const workflowName = ref('untitled-workflow')
  const selectedNodeId = ref<string | null>(null)
  const selectedEdgeId = ref<string | null>(null)
  const dirty = ref(false)
  const focusRequest = ref<{ id: string; token: number } | null>(null)
  const frameRequest = ref(0)

  const HISTORY_LIMIT = 50
  const past = ref<SerializedWorkflow[]>([])
  const future = ref<SerializedWorkflow[]>([])
  let lastCoalesceKey = ''
  let lastCoalesceAt = 0

  const canUndo = computed(() => past.value.length > 0)
  const canRedo = computed(() => future.value.length > 0)

  function cloneSnapshot(): SerializedWorkflow {
    return JSON.parse(JSON.stringify(toJSON())) as SerializedWorkflow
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

  function applySnapshot(workflow: SerializedWorkflow) {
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
          widgets: withModelDefaults(node.type as NodeKind, { ...node.data.widgets }),
          state:
            !isGroup && (node.data.outputs || node.data.preview || node.data.previewText)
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
        const sourceHandle =
          sourceNode?.type === 'storyboard' && isStoryboardLoopHandle(edge.sourceHandle)
            ? `${storyboardLoopBase(edge.sourceHandle)}-out`
            : sourceNode?.type === 'preview'
              ? 'OUT'
              : edge.sourceHandle
        const targetHandle =
          edge.targetHandle === 'visualConfig'
            ? 'VISUAL_CONFIG'
            : targetNode?.type === 'storyboard' && isStoryboardLoopHandle(edge.targetHandle)
              ? `${storyboardLoopBase(edge.targetHandle)}-in`
              : targetNode?.type === 'preview'
                ? 'in'
                : edge.targetHandle
        const portType = sourceNode
          ? sourceNode.type === 'storyboard' && isStoryboardLoopHandle(sourceHandle)
            ? 'TEXT'
            : (NODE_DEFS[sourceNode.type]?.outputs.find((port) => port.id === sourceHandle)?.type ??
              'TEXT')
          : 'TEXT'
        return makeEdge(edge.id, { ...edge, sourceHandle, targetHandle }, portType)
      })
    workflowName.value = workflow.name || 'untitled-workflow'
    if (selectedNodeId.value && !validIds.has(selectedNodeId.value)) {
      selectedNodeId.value = null
    }
    lastCoalesceKey = ''
    touch()
  }

  function undo(): boolean {
    if (past.value.length === 0) return false
    const previous = past.value[past.value.length - 1]
    past.value = past.value.slice(0, -1)
    future.value = [...future.value, cloneSnapshot()]
    applySnapshot(previous)
    return true
  }

  function redo(): boolean {
    if (future.value.length === 0) return false
    const next = future.value[future.value.length - 1]
    future.value = future.value.slice(0, -1)
    past.value = [...past.value, cloneSnapshot()]
    applySnapshot(next)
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
    const findOwner = (id: string) =>
      id
        ? models.providers.find((provider) => provider.models.some((model) => model.id === id))
        : undefined

    const enrichStepModel = <T extends { type?: string; params: Record<string, string | number | boolean> }>(
      step: T,
    ): T => {
      const extra: Record<string, string> = {}

      if (step.type === 'text-to-audio') {
        const chosenId = typeof step.params.ttsProvider === 'string' ? step.params.ttsProvider : ''
        const provider =
          settings.ttsProviders.find((p) => p.id === chosenId) ?? settings.activeTts
        extra.ttsProtocol = provider.protocol
        extra.ttsProviderName = provider.name
        extra.ttsVoice =
          (typeof step.params.voice === 'string' && step.params.voice.trim()) || provider.voice
        extra.ttsRate =
          (typeof step.params.rate === 'string' && step.params.rate.trim()) || provider.rate || '+0%'
        extra.ttsPitch =
          (typeof step.params.pitch === 'string' && step.params.pitch.trim()) || provider.pitch || '+0Hz'
        if (provider.baseURL) extra.ttsBaseURL = provider.baseURL
        if (provider.apiKeyEnv) extra.ttsApiKeyEnv = provider.apiKeyEnv
        if (provider.model) extra.ttsModel = provider.model
      }
      const modelId = typeof step.params.model === 'string' ? step.params.model : ''
      const owner = findOwner(modelId)
      if (owner) {
        extra.modelProvider = owner.id
        extra.modelProtocol = owner.protocol
        extra.apiBaseUrl = owner.baseURL
        extra.apiKeyEnv = owner.apiKeyEnv
        if (owner.protocol === 'local-cli' && owner.cli) {
          extra.cliConfig = JSON.stringify(owner.cli)
        } else if (owner.protocol === 'acp' && owner.acp) {
          extra.acpConfig = JSON.stringify(owner.acp)
        }
      }

      const textModelId = typeof step.params.textModel === 'string' ? step.params.textModel : ''
      const textOwner = findOwner(textModelId)
      if (textOwner) {
        extra.textModelProvider = textOwner.id
        extra.textModelProtocol = textOwner.protocol
        extra.textApiBaseUrl = textOwner.baseURL
        extra.textApiKeyEnv = textOwner.apiKeyEnv
        if (textOwner.protocol === 'local-cli' && textOwner.cli) {
          extra.textCliConfig = JSON.stringify(textOwner.cli)
        } else if (textOwner.protocol === 'acp' && textOwner.acp) {
          extra.textAcpConfig = JSON.stringify(textOwner.acp)
        }
      }

      const planModelId = typeof step.params.planModel === 'string' ? step.params.planModel : ''
      const planOwner = findOwner(planModelId)
      if (planOwner) {
        extra.planModelProvider = planOwner.id
        extra.planModelProtocol = planOwner.protocol
        extra.planApiBaseUrl = planOwner.baseURL
        extra.planApiKeyEnv = planOwner.apiKeyEnv
        if (planOwner.protocol === 'local-cli' && planOwner.cli) {
          extra.planCliConfig = JSON.stringify(planOwner.cli)
        } else if (planOwner.protocol === 'acp' && planOwner.acp) {
          extra.planAcpConfig = JSON.stringify(planOwner.acp)
        }
      }

      const fetchModelId = typeof step.params.fetchModel === 'string' ? step.params.fetchModel : ''
      const fetchOwner = findOwner(fetchModelId)
      if (fetchOwner) {
        extra.fetchModelProvider = fetchOwner.id
        extra.fetchModelProtocol = fetchOwner.protocol
        extra.fetchApiBaseUrl = fetchOwner.baseURL
        extra.fetchApiKeyEnv = fetchOwner.apiKeyEnv
        if (fetchOwner.protocol === 'local-cli' && fetchOwner.cli) {
          extra.fetchCliConfig = JSON.stringify(fetchOwner.cli)
        } else if (fetchOwner.protocol === 'acp' && fetchOwner.acp) {
          extra.fetchAcpConfig = JSON.stringify(fetchOwner.acp)
        }
      }

      const agentModelId = typeof step.params.agentModel === 'string' ? step.params.agentModel : ''
      const agentOwner = findOwner(agentModelId)
      if (agentOwner) {
        extra.agentModelProvider = agentOwner.id
        extra.agentModelProtocol = agentOwner.protocol
        extra.agentApiBaseUrl = agentOwner.baseURL
        extra.agentApiKeyEnv = agentOwner.apiKeyEnv
        if (agentOwner.protocol === 'local-cli' && agentOwner.cli) {
          extra.agentCliConfig = JSON.stringify(agentOwner.cli)
        } else if (agentOwner.protocol === 'acp' && agentOwner.acp) {
          extra.agentAcpConfig = JSON.stringify(agentOwner.acp)
        }
      }

      const siteSessionId =
        typeof step.params.siteSessionId === 'string' ? step.params.siteSessionId.trim() : ''
      if (siteSessionId) {
        const session = settings.siteSessions.find((s) => s.id === siteSessionId)
        if (session) {
          extra.siteSessionId = session.id
          extra.siteSessionBrowser = session.browser
          extra.siteSessionSite = session.site
          extra.siteSessionName = session.name
          extra.siteSessionProfileMode = session.profileMode === 'isolated' ? 'isolated' : 'native'
          if (session.profileDirectory) {
            extra.siteSessionProfileDirectory = session.profileDirectory
          }
        }
      }

      if (Object.keys(extra).length === 0) return step
      return {
        ...step,
        params: {
          ...step.params,
          ...extra,
        },
      }
    }

    const enrichLoop = (loop: ImageLoopConfig): ImageLoopConfig => ({
      ...loop,
      steps: loop.steps.map((inner) => enrichStepModel(inner)),
    })

    const steps = raw.steps.map((rawStep) => {
      const step = enrichStepModel(rawStep)

      if (step.type === 'agent' && typeof step.params.agentToolsJson === 'string') {
        try {
          const parsed = JSON.parse(step.params.agentToolsJson) as Array<{
            step?: { type?: string; params: Record<string, string | number | boolean> }
            [k: string]: unknown
          }>
          if (Array.isArray(parsed)) {
            const enriched = parsed.map((entry) =>
              entry?.step ? { ...entry, step: enrichStepModel(entry.step) } : entry,
            )
            return {
              ...step,
              params: { ...step.params, agentToolsJson: JSON.stringify(enriched) },
            }
          }
        } catch {
          /* ignore */
        }
        return step
      }

      if (step.type === 'news-fetch' && typeof step.params.items === 'string') {
        try {
          const rows = JSON.parse(step.params.items) as Array<{ model?: string }>
          if (Array.isArray(rows)) {
            const rowOwners: Record<
              string,
              { provider: string; protocol: string; baseURL: string; apiKeyEnv: string; cliConfig?: string }
            > = {}
            for (const row of rows) {
              const mid = typeof row.model === 'string' ? row.model.trim() : ''
              if (!mid || rowOwners[mid]) continue
              const rowOwner = findOwner(mid)
              if (rowOwner) {
                rowOwners[mid] = {
                  provider: rowOwner.id,
                  protocol: rowOwner.protocol,
                  baseURL: rowOwner.baseURL,
                  apiKeyEnv: rowOwner.apiKeyEnv,
                  ...(rowOwner.protocol === 'local-cli' && rowOwner.cli
                    ? { cliConfig: JSON.stringify(rowOwner.cli) }
                    : {}),
                }
              }
            }
            if (Object.keys(rowOwners).length > 0) {
              return {
                ...step,
                params: { ...step.params, rowModelConfigs: JSON.stringify(rowOwners) },
              }
            }
          }
        } catch {
          /* ignore */
        }
        return step
      }

      if (step.type !== 'storyboard') return step

      const extra: Record<string, string> = {}
      if (typeof step.params.unifiedImageLoop === 'string') {
        try {
          const parsed = JSON.parse(step.params.unifiedImageLoop) as ImageLoopConfig
          extra.unifiedImageLoop = JSON.stringify(enrichLoop(parsed))
        } catch {
          /* ignore */
        }
      }
      if (typeof step.params.shotImageLoops === 'string') {
        try {
          const parsed = JSON.parse(step.params.shotImageLoops) as Record<string, ImageLoopConfig>
          const enriched: Record<string, ImageLoopConfig> = {}
          for (const [k, v] of Object.entries(parsed)) {
            enriched[k] = enrichLoop(v)
          }
          extra.shotImageLoops = JSON.stringify(enriched)
        } catch {
          /* ignore */
        }
      }
      if (typeof step.params.unifiedAudioLoop === 'string') {
        try {
          const parsed = JSON.parse(step.params.unifiedAudioLoop) as ImageLoopConfig
          extra.unifiedAudioLoop = JSON.stringify(enrichLoop(parsed))
        } catch {
          /* ignore */
        }
      }
      if (typeof step.params.shotAudioLoops === 'string') {
        try {
          const parsed = JSON.parse(step.params.shotAudioLoops) as Record<string, ImageLoopConfig>
          const enriched: Record<string, ImageLoopConfig> = {}
          for (const [k, v] of Object.entries(parsed)) {
            enriched[k] = enrichLoop(v)
          }
          extra.shotAudioLoops = JSON.stringify(enriched)
        } catch {
          /* ignore */
        }
      }

      if (Object.keys(extra).length === 0) return step
      return {
        ...step,
        params: {
          ...step.params,
          ...extra,
        },
      }
    })
    return { ...raw, steps }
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

  function touch() {
    dirty.value = true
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
    const node: FlowNode = {
      id,
      type: kind,
      position,
      data: {
        kind,
        title: def.title,
        widgets: withModelDefaults(kind, defaultWidgets(kind)),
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
    const group = nodes.value.find((n) => n.id === groupId && n.data.kind === 'group')
    if (!group) return
    const children = nodes.value.filter((n) => n.parentNode === groupId)
    if (children.length === 0) {
      nodes.value = nodes.value.filter((n) => n.id !== groupId)
      if (selectedNodeId.value === groupId) selectedNodeId.value = null
      return
    }

    const PAD_X = 24
    const PAD_TOP = 48
    const PAD_BOTTOM = 24

    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity

    for (const child of children) {
      const w = child.dimensions?.width ?? NODE_DEFS[child.data.kind]?.width ?? 260
      const h = child.dimensions?.height ?? 160
      minX = Math.min(minX, child.position.x)
      minY = Math.min(minY, child.position.y)
      maxX = Math.max(maxX, child.position.x + w)
      maxY = Math.max(maxY, child.position.y + h)
    }

    const shiftX = Math.round(minX - PAD_X)
    const shiftY = Math.round(minY - PAD_TOP)
    const newW = Math.max(280, Math.round(maxX - minX + PAD_X * 2))
    const newH = Math.max(180, Math.round(maxY - minY + PAD_TOP + PAD_BOTTOM))

    group.position = {
      x: Math.round(group.position.x + shiftX),
      y: Math.round(group.position.y + shiftY),
    }
    group.style = { width: `${newW}px`, height: `${newH}px` }

    if (shiftX !== 0 || shiftY !== 0) {
      for (const child of children) {
        child.position = {
          x: Math.round(child.position.x - shiftX),
          y: Math.round(child.position.y - shiftY),
        }
      }
    }
    touch()
  }

  /** Lightweight live expansion on right/bottom edges while dragging a child node (no origin shift = zero jitter). */
  function expandGroupLive(groupId: string) {
    const group = nodes.value.find((n) => n.id === groupId && n.data.kind === 'group')
    if (!group) return
    const children = nodes.value.filter((n) => n.parentNode === groupId)
    if (children.length === 0) return

    const PAD_X = 24
    const PAD_BOTTOM = 24
    const styleObj = group.style && typeof group.style === 'object' ? (group.style as Record<string, string | number>) : {}
    let curW = Number.parseFloat(String(styleObj.width ?? 360)) || 360
    let curH = Number.parseFloat(String(styleObj.height ?? 240)) || 240

    let needW = curW
    let needH = curH
    for (const child of children) {
      const w = child.dimensions?.width ?? NODE_DEFS[child.data.kind]?.width ?? 260
      const h = child.dimensions?.height ?? 160
      needW = Math.max(needW, Math.round(child.position.x + w + PAD_X))
      needH = Math.max(needH, Math.round(child.position.y + h + PAD_BOTTOM))
    }

    if (needW !== curW || needH !== curH) {
      group.style = { width: `${needW}px`, height: `${needH}px` }
    }
  }

  /** Compute absolute canvas position of a node (adding parent group offset if grouped). */
  function absolutePosition(node: FlowNode): { x: number; y: number } {
    if (!node.parentNode) return { x: node.position.x, y: node.position.y }
    const parent = nodes.value.find((n) => n.id === node.parentNode)
    if (!parent) return { x: node.position.x, y: node.position.y }
    return {
      x: parent.position.x + node.position.x,
      y: parent.position.y + node.position.y,
    }
  }

  /** Pin selected non-group nodes into a new movable group container. */
  function groupNodes(ids: string[], title?: string): FlowNode | null {
    const targets = nodes.value.filter(
      (n) => ids.includes(n.id) && n.data.kind !== 'group',
    )
    if (targets.length === 0) return null

    captureHistorySnapshot()

    const PAD_X = 24
    const PAD_TOP = 48
    const PAD_BOTTOM = 24

    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity

    const absMap = new Map<string, { x: number; y: number }>()
    for (const node of targets) {
      const abs = absolutePosition(node)
      absMap.set(node.id, abs)
      const w = node.dimensions?.width ?? NODE_DEFS[node.data.kind]?.width ?? 260
      const h = node.dimensions?.height ?? 160
      minX = Math.min(minX, abs.x)
      minY = Math.min(minY, abs.y)
      maxX = Math.max(maxX, abs.x + w)
      maxY = Math.max(maxY, abs.y + h)
    }

    const groupX = Math.round(minX - PAD_X)
    const groupY = Math.round(minY - PAD_TOP)
    const groupW = Math.max(280, Math.round(maxX - minX + PAD_X * 2))
    const groupH = Math.max(180, Math.round(maxY - minY + PAD_TOP + PAD_BOTTOM))

    const existingGroups = nodes.value.filter((n) => n.data.kind === 'group').length
    const groupId = `g-${nextNodeId(nodes.value)}-${Date.now().toString(36).slice(-3)}`
    const groupNode: FlowNode = {
      id: groupId,
      type: 'group',
      position: { x: groupX, y: groupY },
      zIndex: -1,
      draggable: true,
      dragHandle: '.group-drag-handle',
      style: { width: `${groupW}px`, height: `${groupH}px` },
      data: {
        kind: 'group',
        title: title?.trim() || `节点组 ${existingGroups + 1}`,
        widgets: {},
        locked: false,
        state: 'idle',
        progress: 0,
      },
    }

    const targetIds = new Set(targets.map((n) => n.id))
    const updatedRest = nodes.value.map((node) => {
      if (!targetIds.has(node.id)) return node
      const abs = absMap.get(node.id)!
      return {
        ...node,
        parentNode: groupId,
        position: {
          x: Math.round(abs.x - groupX),
          y: Math.round(abs.y - groupY),
        },
        selected: false,
        draggable: true,
      }
    })

    // Place group nodes before children so Vue Flow resolves parentNode immediately.
    nodes.value = [
      ...updatedRest.filter((n) => n.data.kind === 'group'),
      groupNode,
      ...updatedRest.filter((n) => n.data.kind !== 'group'),
    ]
    selectedNodeId.value = groupId
    touch()
    return groupNode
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
    const source = nodes.value.find((node) => node.id === id)
    if (!source) return
    captureHistorySnapshot()

    if (source.data.kind === 'group') {
      const existingList = [...nodes.value]
      const newGroupId = nextNodeId(existingList)
      const groupCopy: FlowNode = {
        id: newGroupId,
        type: source.type,
        position: { x: source.position.x + 56, y: source.position.y + 56 },
        dragHandle: '.group-drag-handle',
        ...(source.style ? { style: typeof source.style === 'object' ? { ...source.style } : source.style } : {}),
        ...(source.zIndex !== undefined ? { zIndex: source.zIndex } : {}),
        data: {
          ...source.data,
          title: `${source.data.title} 副本`,
          widgets: { ...source.data.widgets },
          locked: false,
          state: 'idle',
          progress: 0,
          preview: undefined,
          previewText: undefined,
          outputs: undefined,
          elapsedMs: undefined,
          error: undefined,
        },
      }
      existingList.push(groupCopy)

      const children = nodes.value.filter((n) => n.parentNode === source.id)
      const idMap = new Map<string, string>()
      const childCopies: FlowNode[] = []

      for (const child of children) {
        const newChildId = nextNodeId(existingList)
        idMap.set(child.id, newChildId)
        const childCopy: FlowNode = {
          id: newChildId,
          type: child.type,
          position: { x: child.position.x, y: child.position.y },
          parentNode: newGroupId,
          ...(child.extent ? { extent: child.extent } : {}),
          ...(child.zIndex !== undefined ? { zIndex: child.zIndex } : {}),
          data: {
            ...child.data,
            widgets: { ...child.data.widgets },
            locked: false,
            state: 'idle',
            progress: 0,
            preview: undefined,
            previewText: undefined,
            outputs: undefined,
            elapsedMs: undefined,
            error: undefined,
          },
        }
        existingList.push(childCopy)
        childCopies.push(childCopy)
      }

      const newEdges: FlowEdge[] = []
      let edgeSeq = 0
      for (const edge of edges.value) {
        const mappedSource = idMap.get(edge.source)
        const mappedTarget = idMap.get(edge.target)
        if (!mappedSource || !mappedTarget) continue
        const sourceHandle = String(edge.sourceHandle ?? '')
        const targetHandle = String(edge.targetHandle ?? '')
        const edgeId = `e-${mappedSource}-${sourceHandle}-${mappedTarget}-${targetHandle}-${Date.now().toString(36)}-${++edgeSeq}`
        const portType: PortType = edge.data?.portType ?? 'TEXT'
        const cloned = makeEdge(
          edgeId,
          {
            source: mappedSource,
            target: mappedTarget,
            sourceHandle,
            targetHandle,
          },
          portType,
        )
        newEdges.push(cloned)
      }

      // Keep groups before child nodes so Vue Flow renders parenting cleanly
      const prevGroups = nodes.value.filter((n) => n.data.kind === 'group')
      const prevOthers = nodes.value.filter((n) => n.data.kind !== 'group')
      nodes.value = [...prevGroups, groupCopy, ...prevOthers, ...childCopies]
      if (newEdges.length > 0) {
        edges.value = [...edges.value, ...newEdges]
      }
      selectedNodeId.value = newGroupId
      touch()
      return
    }

    const copy: FlowNode = {
      id: nextNodeId(nodes.value),
      type: source.type,
      position: { x: source.position.x + 48, y: source.position.y + 64 },
      data: {
        ...source.data,
        title: `${source.data.title} 副本`,
        widgets: { ...source.data.widgets },
        locked: false,
        state: 'idle',
        progress: 0,
        preview: undefined,
        previewText: undefined,
        outputs: undefined,
        elapsedMs: undefined,
        error: undefined,
      },
    }
    nodes.value = [...nodes.value, copy]
    selectedNodeId.value = copy.id
    touch()
  }

  function duplicateNodes(ids: string[]): string[] {
    const idSet = new Set(ids)
    // Expand any selected group to include its children
    for (const id of Array.from(idSet)) {
      const node = nodes.value.find((n) => n.id === id)
      if (node?.data.kind === 'group') {
        for (const child of nodes.value) {
          if (child.parentNode === node.id) idSet.add(child.id)
        }
      }
    }

    const targets = nodes.value.filter((n) => idSet.has(n.id))
    if (targets.length === 0) return []
    if (targets.length === 1) {
      duplicateNode(targets[0].id)
      return selectedNodeId.value ? [selectedNodeId.value] : []
    }

    captureHistorySnapshot()

    // Ensure groups are cloned before children so parentNode remapping works cleanly
    const ordered = [
      ...targets.filter((n) => n.data.kind === 'group'),
      ...targets.filter((n) => n.data.kind !== 'group'),
    ]

    const existingList = [...nodes.value]
    const idMap = new Map<string, string>()
    const groupCopies: FlowNode[] = []
    const otherCopies: FlowNode[] = []

    for (const src of ordered) {
      const newId = nextNodeId(existingList)
      idMap.set(src.id, newId)

      const mappedParent = src.parentNode ? idMap.get(src.parentNode) : undefined
      let pos = { x: src.position.x + 56, y: src.position.y + 56 }
      if (mappedParent) {
        // Keep exact relative position inside the cloned parent group
        pos = { x: src.position.x, y: src.position.y }
      } else if (src.parentNode) {
        // Child selected without its parent group: detach to absolute canvas position + offset
        const parent = nodes.value.find((n) => n.id === src.parentNode)
        pos = {
          x: (parent?.position.x ?? 0) + src.position.x + 56,
          y: (parent?.position.y ?? 0) + src.position.y + 56,
        }
      }

      const copy: FlowNode = {
        id: newId,
        type: src.type,
        position: pos,
        ...(src.data.kind === 'group' ? { dragHandle: '.group-drag-handle' } : {}),
        ...(mappedParent ? { parentNode: mappedParent } : {}),
        ...(mappedParent && src.extent ? { extent: src.extent } : {}),
        ...(src.data.kind === 'group' && src.style
          ? { style: typeof src.style === 'object' ? { ...src.style } : src.style }
          : {}),
        ...(src.zIndex !== undefined ? { zIndex: src.zIndex } : {}),
        data: {
          ...src.data,
          title: src.data.kind === 'group' ? `${src.data.title} 副本` : src.data.title,
          widgets: { ...src.data.widgets },
          locked: false,
          state: 'idle',
          progress: 0,
          preview: undefined,
          previewText: undefined,
          outputs: undefined,
          elapsedMs: undefined,
          error: undefined,
        },
      }
      existingList.push(copy)
      if (copy.data.kind === 'group') groupCopies.push(copy)
      else otherCopies.push(copy)
    }

    const newEdges: FlowEdge[] = []
    let edgeSeq = 0
    for (const edge of edges.value) {
      const mappedSource = idMap.get(edge.source)
      const mappedTarget = idMap.get(edge.target)
      if (!mappedSource || !mappedTarget) continue
      const sourceHandle = String(edge.sourceHandle ?? '')
      const targetHandle = String(edge.targetHandle ?? '')
      const edgeId = `e-${mappedSource}-${sourceHandle}-${mappedTarget}-${targetHandle}-${Date.now().toString(36)}-${++edgeSeq}`
      const portType: PortType = edge.data?.portType ?? 'TEXT'
      newEdges.push(
        makeEdge(
          edgeId,
          { source: mappedSource, target: mappedTarget, sourceHandle, targetHandle },
          portType,
        ),
      )
    }

    const prevGroups = nodes.value.filter((n) => n.data.kind === 'group')
    const prevOthers = nodes.value.filter((n) => n.data.kind !== 'group')
    nodes.value = [...prevGroups, ...groupCopies, ...prevOthers, ...otherCopies]
    if (newEdges.length > 0) {
      edges.value = [...edges.value, ...newEdges]
    }

    const createdIds = [...groupCopies, ...otherCopies].map((n) => n.id)
    selectedNodeId.value = createdIds[0] ?? null
    touch()
    return createdIds
  }

  function removeNodes(ids: string[]): number {
    const removeSet = new Set(ids)
    for (const id of Array.from(removeSet)) {
      const node = nodes.value.find((n) => n.id === id)
      if (node?.data.kind === 'group') {
        for (const child of nodes.value) {
          if (child.parentNode === node.id) removeSet.add(child.id)
        }
      }
    }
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
    const idSet = new Set(ids)
    for (const id of Array.from(idSet)) {
      const node = nodes.value.find((n) => n.id === id)
      if (node?.data.kind === 'group') {
        for (const child of nodes.value) {
          if (child.parentNode === node.id) idSet.add(child.id)
        }
      }
    }

    const targets = nodes.value.filter((n) => idSet.has(n.id))
    if (targets.length === 0) return 0

    const ordered = [
      ...targets.filter((n) => n.data.kind === 'group'),
      ...targets.filter((n) => n.data.kind !== 'group'),
    ]

    // Compute bounding box (minX, minY) across all top-level copied items
    const absPosOf = (n: FlowNode): { x: number; y: number } => {
      if (n.parentNode) {
        const parent = nodes.value.find((p) => p.id === n.parentNode)
        return {
          x: (parent?.position.x ?? 0) + n.position.x,
          y: (parent?.position.y ?? 0) + n.position.y,
        }
      }
      return { x: n.position.x, y: n.position.y }
    }

    let minX = Infinity
    let minY = Infinity
    for (const n of ordered) {
      if (n.parentNode && idSet.has(n.parentNode)) continue
      const abs = absPosOf(n)
      if (abs.x < minX) minX = abs.x
      if (abs.y < minY) minY = abs.y
    }
    if (!Number.isFinite(minX)) minX = 0
    if (!Number.isFinite(minY)) minY = 0

    const copiedNodes: ClipboardNodeItem[] = ordered.map((src) => {
      const parentCopied = Boolean(src.parentNode && idSet.has(src.parentNode))
      const abs = absPosOf(src)
      return {
        origId: src.id,
        type: src.data.kind,
        relX: parentCopied ? src.position.x : abs.x - minX,
        relY: parentCopied ? src.position.y : abs.y - minY,
        ...(parentCopied && src.parentNode ? { parentOrigId: src.parentNode } : {}),
        ...(parentCopied && src.extent ? { extent: src.extent } : {}),
        ...(src.style ? { style: typeof src.style === 'object' ? { ...src.style } : src.style } : {}),
        ...(src.zIndex !== undefined ? { zIndex: src.zIndex } : {}),
        data: {
          ...src.data,
          widgets: { ...src.data.widgets },
          locked: false,
          state: 'idle',
          progress: 0,
          preview: undefined,
          previewText: undefined,
          outputs: undefined,
          elapsedMs: undefined,
          error: undefined,
        },
      }
    })

    const copiedEdges: ClipboardEdgeItem[] = []
    for (const edge of edges.value) {
      if (!idSet.has(edge.source) || !idSet.has(edge.target)) continue
      copiedEdges.push({
        sourceOrigId: edge.source,
        targetOrigId: edge.target,
        sourceHandle: String(edge.sourceHandle ?? ''),
        targetHandle: String(edge.targetHandle ?? ''),
        portType: edge.data?.portType ?? 'TEXT',
      })
    }

    clipboard.value = { nodes: copiedNodes, edges: copiedEdges }
    return copiedNodes.length
  }

  function pasteClipboard(targetPos: { x: number; y: number }): string[] {
    const buf = clipboard.value
    if (!buf || buf.nodes.length === 0) return []

    captureHistorySnapshot()

    const existingList = [...nodes.value]
    const idMap = new Map<string, string>()
    const groupCopies: FlowNode[] = []
    const otherCopies: FlowNode[] = []

    const ordered = [
      ...buf.nodes.filter((n) => n.data.kind === 'group'),
      ...buf.nodes.filter((n) => n.data.kind !== 'group'),
    ]

    const anchorX = Math.round(targetPos.x)
    const anchorY = Math.round(targetPos.y)

    for (const item of ordered) {
      const newId = nextNodeId(existingList)
      idMap.set(item.origId, newId)
      const mappedParent = item.parentOrigId ? idMap.get(item.parentOrigId) : undefined

      const copy: FlowNode = {
        id: newId,
        type: item.type,
        position: mappedParent
          ? { x: item.relX, y: item.relY }
          : { x: anchorX + item.relX, y: anchorY + item.relY },
        ...(mappedParent ? { parentNode: mappedParent } : {}),
        ...(mappedParent && item.extent ? { extent: item.extent } : {}),
        ...(item.data.kind === 'group' ? { dragHandle: '.group-drag-handle' } : {}),
        ...(item.data.kind === 'group' && item.style
          ? { style: typeof item.style === 'object' ? { ...item.style } : item.style }
          : {}),
        ...(item.zIndex !== undefined ? { zIndex: item.zIndex } : {}),
        data: {
          ...item.data,
          widgets: { ...item.data.widgets },
          locked: false,
          state: 'idle',
          progress: 0,
          preview: undefined,
          previewText: undefined,
          outputs: undefined,
          elapsedMs: undefined,
          error: undefined,
        },
      }
      existingList.push(copy)
      if (copy.data.kind === 'group') groupCopies.push(copy)
      else otherCopies.push(copy)
    }

    const newEdges: FlowEdge[] = []
    let edgeSeq = 0
    for (const edge of buf.edges) {
      const mappedSource = idMap.get(edge.sourceOrigId)
      const mappedTarget = idMap.get(edge.targetOrigId)
      if (!mappedSource || !mappedTarget) continue
      const edgeId = `e-${mappedSource}-${edge.sourceHandle}-${mappedTarget}-${edge.targetHandle}-${Date.now().toString(36)}-${++edgeSeq}`
      newEdges.push(
        makeEdge(
          edgeId,
          {
            source: mappedSource,
            target: mappedTarget,
            sourceHandle: edge.sourceHandle,
            targetHandle: edge.targetHandle,
          },
          edge.portType,
        ),
      )
    }

    const prevGroups = nodes.value.filter((n) => n.data.kind === 'group')
    const prevOthers = nodes.value.filter((n) => n.data.kind !== 'group')
    nodes.value = [...prevGroups, ...groupCopies, ...prevOthers, ...otherCopies]
    if (newEdges.length > 0) {
      edges.value = [...edges.value, ...newEdges]
    }

    const createdIds = [...groupCopies, ...otherCopies].map((n) => n.id)
    selectedNodeId.value = createdIds[0] ?? null
    clipboard.value = null
    touch()
    return createdIds
  }

  function updateWidget(id: string, key: string, value: WidgetValue) {
    const node = nodes.value.find((item) => item.id === id)
    if (!node) return
    if (node.data.widgets[key] === value) return
    captureHistorySnapshot(`widget:${id}:${key}`)
    node.data.widgets = { ...node.data.widgets, [key]: value }
    touch()
  }

  function renameNode(id: string, title: string) {
    const node = nodes.value.find((item) => item.id === id)
    if (!node || node.data.title === title) return
    captureHistorySnapshot()
    node.data = { ...node.data, title }
    touch()
  }

  function setNodeExecutor(id: string, executor: StepExecutor) {
    const node = nodes.value.find((item) => item.id === id)
    if (!node || node.data.executor === executor) return
    captureHistorySnapshot()
    node.data = { ...node.data, executor }
    touch()
  }

  /** Lock/unlock a normal node's output so it stays fixed and won't be regenerated on run/refresh. */
  function toggleNodeLock(id: string) {
    const node = nodes.value.find((item) => item.id === id)
    if (!node || node.data.kind === 'group') return
    captureHistorySnapshot()
    node.data = { ...node.data, locked: !(node.data.locked === true) }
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
      if (node.data.kind === 'news-fetch' && typeof handle === 'string' && handle.startsWith('news-prompt-')) {
        return { id: handle, label: '资讯提示词', type: 'TEXT' as PortType, optional: true, multiple: false }
      }
      return NODE_DEFS[node.data.kind]?.inputs.find((port) => port.id === handle) ?? null
    }
    const findOutputPort = (node: FlowNode, handle: string | null | undefined) => {
      if (node.data.kind === 'news-fetch' && typeof handle === 'string' && handle.startsWith('news-out-')) {
        return { id: handle, label: '资讯结果', type: 'TEXT' as PortType }
      }
      if (node.data.kind === 'material-list' && typeof handle === 'string' && handle.startsWith('mat-out-')) {
        return { id: handle, label: '素材', type: 'ANY' as PortType }
      }
      return NODE_DEFS[node.data.kind]?.outputs.find((port) => port.id === handle) ?? null
    }

    const aIsLoop = nodeA.data.kind === 'storyboard' && isStoryboardLoopHandle(sourceHandle)
    const bIsLoop = nodeB.data.kind === 'storyboard' && isStoryboardLoopHandle(targetHandle)

    // Case 1.5: Bidirectional SYNC port (`VISUAL_CONFIG` ↔ `VISUAL_CONFIG`)
    if (sourceHandle === 'VISUAL_CONFIG' && targetHandle === 'VISUAL_CONFIG') {
      const aOut = findOutputPort(nodeA, sourceHandle)
      const bOut = findOutputPort(nodeB, targetHandle)
      if (aOut?.type === 'SYNC' && bOut?.type === 'SYNC') {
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
            'SYNC',
          ),
        ]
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
        if (otherInput.type !== 'TEXT' && otherInput.type !== 'ANY') {
          return { ok: false, reason: `类型不匹配：TEXT → ${otherInput.type}` }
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
        if (otherOutput.type !== expectedReturnType && otherOutput.type !== 'ANY') {
          return {
            ok: false,
            reason: `${loopLabel}回传需要${isAudioLoop ? '语音' : '图片'}输出（当前为 ${otherOutput.type}）`,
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
      } else {
        return { ok: false, reason: '请连接输出端口与输入端口' }
      }
    }

    const targetPort = findInputPort(dstNode, dstHandle)
    if (!targetPort) return { ok: false, reason: '目标端口不接受连接' }

    const sourceType = resolvePortType(srcNode, srcHandle)
    if (sourceType !== 'ANY' && targetPort.type !== 'ANY' && sourceType !== targetPort.type) {
      return {
        ok: false,
        reason: `类型不匹配：${sourceType} → ${targetPort.type}`,
      }
    }
    const edgePortType: PortType = sourceType !== 'ANY' ? sourceType : targetPort.type

    captureHistorySnapshot()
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

  function resetRuntimeState() {
    for (const node of nodes.value) {
      if (node.data.kind !== 'group' && node.data.locked === true) {
        node.data.error = undefined
        continue
      }
      node.data.state = 'idle'
      node.data.progress = 0
      node.data.assignee = undefined
      node.data.error = undefined
      node.data.outputs = undefined
      node.data.preview = undefined
      node.data.previewText = undefined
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
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useGraphStore, import.meta.hot))
}
