import { NODE_DEFS } from '@/data/nodeDefs'
import { exposedInputKeysOfNode, parseMultiInputItems } from '@/utils/multiInputHelper'
import type { PlanLink, PlanStep, PlanValue } from '@/types/plan'
import type { ExecutionPlan } from '@/types/plan'
import type { FlowEdge, FlowNode, PortType, ValidationIssue } from '@/types/graph'

/**
 * The mapper turns the visual graph into the execution plan the backend runs.
 *
 * Vue Flow keeps nodes and edges as flat visual lists; the backend wants an
 * ordered list of steps where every linked input is a `[nodeId, portId]`
 * reference. This module is the only place that knows both shapes.
 */

export interface ImageLoopConfig {
  entryNodeId: string
  entryPort: string
  exitNodeId: string
  exitPort: string
  steps: PlanStep[]
}

export function isStoryboardAudioLoopHandle(handleId: string | null | undefined): boolean {
  if (!handleId) return false
  return (
    handleId === 'audioLoop' ||
    handleId === 'audioLoop-in' ||
    handleId === 'audioLoop-out' ||
    handleId.startsWith('aloop-')
  )
}

export function isStoryboardLoopHandle(handleId: string | null | undefined): boolean {
  if (!handleId) return false
  return (
    handleId === 'imageLoop' ||
    handleId === 'imageLoop-in' ||
    handleId === 'imageLoop-out' ||
    handleId.startsWith('loop-') ||
    isStoryboardAudioLoopHandle(handleId)
  )
}

/** Normalize any loop handle id (`imageLoop`, `imageLoop-in`, `imageLoop-out`, `loop-s1-out`, etc.) to its base name. */
export function storyboardLoopBase(handleId: string): string {
  if (handleId.endsWith('-out')) return handleId.slice(0, -4)
  if (handleId.endsWith('-in')) return handleId.slice(0, -3)
  return handleId
}

export function resolvePortType(node: FlowNode, handleId: string | null | undefined): PortType {
  if (node.data.kind === 'storyboard' && isStoryboardLoopHandle(handleId)) {
    return 'TEXT'
  }
  if (node.data.kind === 'news-fetch' && handleId?.startsWith('news-out-')) {
    return 'TEXT'
  }
  if (node.data.kind === 'material-list' && handleId?.startsWith('mat-out-')) {
    return 'ANY'
  }
  const def = NODE_DEFS[node.data.kind]
  if (!def) return 'TEXT'
  if (handleId) {
    const out = def.outputs.find((port) => port.id === handleId)
    if (out) return out.type
  }
  return def.outputs[0]?.type ?? 'TEXT'
}

export function outputPortId(node: FlowNode, handleId: string | null | undefined): string {
  if (node.data.kind === 'storyboard' && isStoryboardLoopHandle(handleId)) {
    return handleId!
  }
  if (node.data.kind === 'news-fetch' && handleId?.startsWith('news-out-')) {
    return handleId
  }
  if (node.data.kind === 'material-list' && handleId?.startsWith('mat-out-')) {
    return handleId
  }
  const def = NODE_DEFS[node.data.kind]
  if (!def) return 'OUT'
  if (handleId && def.outputs.some((port) => port.id === handleId)) return handleId
  return def.outputs[0]?.id ?? 'OUT'
}

/** Kahn's algorithm — returns a stable execution order plus any nodes stuck in a cycle. */
export function topologicalOrder(nodes: FlowNode[], edges: FlowEdge[]) {
  const ids = nodes.map((node) => node.id)
  const indegree = new Map<string, number>(ids.map((id) => [id, 0]))
  const outgoing = new Map<string, string[]>(ids.map((id) => [id, []]))

  for (const edge of edges) {
    if (!indegree.has(edge.source) || !indegree.has(edge.target)) continue
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1)
    outgoing.get(edge.source)?.push(edge.target)
  }

  const queue = ids.filter((id) => (indegree.get(id) ?? 0) === 0)
  const order: string[] = []

  while (queue.length) {
    const id = queue.shift()!
    order.push(id)
    for (const next of outgoing.get(id) ?? []) {
      const left = (indegree.get(next) ?? 0) - 1
      indegree.set(next, left)
      if (left === 0) queue.push(next)
    }
  }

  const cycle = ids.filter((id) => !order.includes(id))
  return { order: [...order, ...cycle], cycle }
}

export function collectCachedOutputs(node: FlowNode): Record<string, string> {
  const out: Record<string, string> = { ...(node.data.outputs ?? {}) }
  if (node.data.preview && !out.IMAGE) out.IMAGE = node.data.preview
  if (node.data.previewText && !out.TEXT) out.TEXT = node.data.previewText
  if (node.data.kind === 'preview' && !out.OUT) {
    const val = out.VIDEO || out.IMAGE || out.AUDIO || out.TEXT
    if (val) out.OUT = val
  }
  if (node.data.kind === 'text-input' && !out.TEXT) {
    out.TEXT = String(node.data.widgets?.text ?? '')
  }
  if (node.data.kind === 'image-input' && !out.IMAGE) {
    const file = String(node.data.widgets?.file ?? '')
    if (file) out.IMAGE = file
  }
  if (node.data.kind === 'storyboard' && !out.ITEMS_JSON) {
    const items = String(node.data.widgets?.items ?? '')
    if (items) out.ITEMS_JSON = items
  }
  if (node.data.kind === 'material-list') {
    try {
      const raw = String(node.data.widgets?.selectedAssets ?? '[]')
      const parsed = JSON.parse(raw) as Array<{ id?: number; link?: string }>
      if (Array.isArray(parsed)) {
        for (const a of parsed) {
          if (a?.id !== undefined && a.link && !out[`mat-out-${a.id}`]) {
            out[`mat-out-${a.id}`] = String(a.link).trim()
          }
        }
      }
    } catch {
      /* ignore */
    }
  }
  if (node.data.kind === 'news-fetch') {
    const items = String(node.data.widgets?.items ?? '')
    if (items && !out.ITEMS_JSON) out.ITEMS_JSON = items
    try {
      const parsed = JSON.parse(items || '[]') as Array<{ id?: string; name?: string; result?: string }>
      if (Array.isArray(parsed)) {
        for (const r of parsed) {
          if (r?.id && r.result && !out[`news-out-${r.id}`]) {
            out[`news-out-${r.id}`] = String(r.result)
          }
        }
      }
    } catch {
      /* ignore */
    }
  }
  if (node.data.kind === 'text-input' || node.data.kind === 'image-input') {
    const items = parseMultiInputItems(node.data.widgets?.items)
    if (items.length >= 2) {
      const base = node.data.title.trim() || node.id
      const kvMap: Record<string, string> = {}
      items.forEach((it, idx) => {
        const k = it.key.trim() || `${base}_${idx + 1}`
        kvMap[k] = it.value
        if (!out[k]) out[k] = it.value
      })
      if (node.data.kind === 'text-input' && !out.TEXT) {
        out.TEXT = JSON.stringify(kvMap, null, 2)
      } else if (node.data.kind === 'image-input') {
        const firstImg = items.find((it) => it.value.trim())?.value ?? ''
        if (!out.IMAGE && firstImg) out.IMAGE = firstImg
        if (!out.IMAGES_JSON) out.IMAGES_JSON = JSON.stringify(kvMap)
      }
    }
  }
  return out
}

function buildStepForNode(
  node: FlowNode,
  byId: Map<string, FlowNode>,
  edges: FlowEdge[],
): PlanStep | null {
  const def = NODE_DEFS[node.data.kind]
  if (!def) return null

  const params: Record<string, PlanValue> = {}
  for (const widget of def.widgets) {
    const raw = node.data.widgets?.[widget.key]
    params[widget.key] = raw === undefined || raw === null ? widget.default : raw
  }
  if (node.data.widgets) {
    for (const [k, v] of Object.entries(node.data.widgets)) {
      if (!(k in params) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
        params[k] = v
      }
    }
  }

  const inputs: Record<string, PlanLink> = {}
  for (const edge of edges) {
    if (edge.target !== node.id) continue
    const source = byId.get(edge.source)
    if (!source) continue
    const link: PlanLink = [edge.source, outputPortId(source, edge.sourceHandle)]

    // Dynamic per-shot prompt handles on storyboard nodes (`shot-<rowId>`).
    if (node.data.kind === 'storyboard' && edge.targetHandle?.startsWith('shot-')) {
      inputs[edge.targetHandle] = link
      continue
    }

    // Dynamic per-item prompt handles on news-fetch nodes (`news-prompt-<rowId>`).
    if (node.data.kind === 'news-fetch' && edge.targetHandle?.startsWith('news-prompt-')) {
      inputs[edge.targetHandle] = link
      continue
    }

    const port = def.inputs.find((item) => item.id === edge.targetHandle)
    if (!port) continue
    if (port.multiple) {
      inputs[`${port.id}#${edge.source}`] = link
      const key = source.data.title.trim() || source.id
      if (key !== port.id) {
        inputs[key] = link
      }
      if (source.data.kind === 'text-input' || source.data.kind === 'image-input') {
        const multiItems = parseMultiInputItems(source.data.widgets?.items)
        if (multiItems.length >= 2) {
          for (const itemKey of exposedInputKeysOfNode(source)) {
            if (itemKey && itemKey !== port.id) {
              inputs[itemKey] = [edge.source, itemKey]
            }
          }
        }
      }
      if (!inputs[port.id]) {
        inputs[port.id] = link
      }
    } else {
      inputs[port.id] = link
    }
  }

  const isLocked = node.data.locked === true
  return {
    id: node.id,
    type: node.data.kind,
    title: node.data.title,
    executor: node.data.executor ?? 'auto',
    ...(isLocked ? { locked: true, cachedOutputs: collectCachedOutputs(node) } : {}),
    params,
    inputs,
  }
}

interface StoryboardLoopExtraction {
  loopEdgeIds: Set<string>
  loopOwnedNodeIds: Set<string>
  unifiedBySb: Map<string, ImageLoopConfig>
  shotsBySb: Map<string, Record<string, ImageLoopConfig>>
  unifiedAudioBySb: Map<string, ImageLoopConfig>
  shotAudiosBySb: Map<string, Record<string, ImageLoopConfig>>
  incompleteWarnings: ValidationIssue[]
}

function extractStoryboardLoops(
  execNodes: FlowNode[],
  edges: FlowEdge[],
): StoryboardLoopExtraction {
  const byId = new Map(execNodes.map((n) => [n.id, n]))
  const loopEdgeIds = new Set<string>()
  const loopOwnedNodeIds = new Set<string>()
  const unifiedBySb = new Map<string, ImageLoopConfig>()
  const shotsBySb = new Map<string, Record<string, ImageLoopConfig>>()
  const unifiedAudioBySb = new Map<string, ImageLoopConfig>()
  const shotAudiosBySb = new Map<string, Record<string, ImageLoopConfig>>()
  const incompleteWarnings: ValidationIssue[] = []

  const extractSingleLoop = (
    sb: FlowNode,
    baseHandle: string,
    label: string,
  ): ImageLoopConfig | null => {
    const outEdge = edges.find(
      (e) =>
        e.source === sb.id &&
        typeof e.sourceHandle === 'string' &&
        storyboardLoopBase(e.sourceHandle) === baseHandle,
    )
    const inEdge = edges.find(
      (e) =>
        e.target === sb.id &&
        typeof e.targetHandle === 'string' &&
        storyboardLoopBase(e.targetHandle) === baseHandle,
    )
    if (!outEdge && !inEdge) return null

    if (outEdge) loopEdgeIds.add(outEdge.id)
    if (inEdge) loopEdgeIds.add(inEdge.id)

    if (!outEdge || !inEdge) {
      incompleteWarnings.push({
        nodeId: sb.id,
        severity: 'warning',
        message: `「${sb.data.title}」的${label}尚未闭环，请将生图组件的输入和输出都连到该端口`,
      })
      return null
    }

    const startId = outEdge.target
    const endId = inEdge.source
    if (!byId.has(startId) || !byId.has(endId)) return null

    // BFS forward from startId and backward from endId (excluding sb.id) to find the loop subgraph.
    const fwd = new Set<string>([startId])
    const qFwd = [startId]
    while (qFwd.length) {
      const cur = qFwd.shift()!
      for (const e of edges) {
        if (e.source === cur && e.target !== sb.id && byId.has(e.target) && !fwd.has(e.target)) {
          fwd.add(e.target)
          qFwd.push(e.target)
        }
      }
    }

    const bwd = new Set<string>([endId])
    const qBwd = [endId]
    while (qBwd.length) {
      const cur = qBwd.shift()!
      for (const e of edges) {
        if (e.target === cur && e.source !== sb.id && byId.has(e.source) && !bwd.has(e.source)) {
          bwd.add(e.source)
          qBwd.push(e.source)
        }
      }
    }

    const memberIds = Array.from(fwd).filter((id) => bwd.has(id))
    if (memberIds.length === 0) {
      incompleteWarnings.push({
        nodeId: sb.id,
        severity: 'warning',
        message: `「${sb.data.title}」的${label}输入与输出未连通到同一个生图链路`,
      })
      return null
    }

    const memberSet = new Set(memberIds)
    const internalEdges = edges.filter(
      (e) => memberSet.has(e.source) && memberSet.has(e.target),
    )
    for (const id of memberIds) loopOwnedNodeIds.add(id)
    for (const e of internalEdges) loopEdgeIds.add(e.id)

    const memberNodes = memberIds.map((id) => byId.get(id)!).filter(Boolean)
    const { order } = topologicalOrder(memberNodes, internalEdges)
    const innerSteps: PlanStep[] = []
    for (const id of order) {
      const node = byId.get(id)
      if (!node) continue
      const step = buildStepForNode(node, byId, internalEdges)
      if (!step) continue

      // Preserve external reference images wired into an in-loop image generation node (`images` port).
      if (node.data.kind === 'text-to-image') {
        const extRefUrls: string[] = []
        for (const e of edges) {
          if (e.target !== node.id || e.targetHandle !== 'images') continue
          if (memberSet.has(e.source)) continue
          const srcNode = byId.get(e.source)
          if (!srcNode) continue
          const cached = collectCachedOutputs(srcNode)
          if (cached.IMAGE) extRefUrls.push(cached.IMAGE)
        }
        if (extRefUrls.length > 0) {
          step.params.refImages = JSON.stringify(extRefUrls)
        }
      }

      innerSteps.push(step)
    }

    const entryNode = byId.get(startId)!
    const exitNode = byId.get(endId)!
    return {
      entryNodeId: startId,
      entryPort: outEdge.targetHandle || NODE_DEFS[entryNode.data.kind]?.inputs[0]?.id || 'prompt',
      exitNodeId: endId,
      exitPort: outputPortId(exitNode, inEdge.sourceHandle),
      steps: innerSteps,
    }
  }

  for (const sb of execNodes) {
    if (sb.data.kind !== 'storyboard') continue

    const unified = extractSingleLoop(sb, 'imageLoop', '统一生图循环')
    if (unified) {
      unifiedBySb.set(sb.id, unified)
    }

    const unifiedAudio = extractSingleLoop(sb, 'audioLoop', '统一语音循环')
    if (unifiedAudio) {
      unifiedAudioBySb.set(sb.id, unifiedAudio)
    }

    const rowIds = new Set<string>()
    const rawItems = sb.data.widgets?.items
    if (typeof rawItems === 'string' && rawItems.trim()) {
      try {
        const parsed = JSON.parse(rawItems) as Array<{ id?: string }>
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item?.id) rowIds.add(String(item.id))
          }
        }
      } catch {
        /* ignore */
      }
    }
    for (const e of edges) {
      if (e.source === sb.id && e.sourceHandle?.startsWith('loop-')) {
        rowIds.add(storyboardLoopBase(e.sourceHandle).slice(5))
      }
      if (e.target === sb.id && e.targetHandle?.startsWith('loop-')) {
        rowIds.add(storyboardLoopBase(e.targetHandle).slice(5))
      }
      if (e.source === sb.id && e.sourceHandle?.startsWith('aloop-')) {
        rowIds.add(storyboardLoopBase(e.sourceHandle).slice(6))
      }
      if (e.target === sb.id && e.targetHandle?.startsWith('aloop-')) {
        rowIds.add(storyboardLoopBase(e.targetHandle).slice(6))
      }
    }

    const rowLoops: Record<string, ImageLoopConfig> = {}
    const rowAudioLoops: Record<string, ImageLoopConfig> = {}
    for (const rowId of rowIds) {
      const loop = extractSingleLoop(sb, `loop-${rowId}`, `分镜(${rowId})生图循环`)
      if (loop) rowLoops[rowId] = loop
      const aloop = extractSingleLoop(sb, `aloop-${rowId}`, `分镜(${rowId})语音循环`)
      if (aloop) rowAudioLoops[rowId] = aloop
    }
    if (Object.keys(rowLoops).length > 0) {
      shotsBySb.set(sb.id, rowLoops)
    }
    if (Object.keys(rowAudioLoops).length > 0) {
      shotAudiosBySb.set(sb.id, rowAudioLoops)
    }
  }

  return {
    loopEdgeIds,
    loopOwnedNodeIds,
    unifiedBySb,
    shotsBySb,
    unifiedAudioBySb,
    shotAudiosBySb,
    incompleteWarnings,
  }
}

interface ApiFilterToolDef {
  nodeId: string
  name: string
  step: PlanStep
  forwardedInputs: Record<string, PlanLink>
}

interface ApiFilterToolExtraction {
  toolEdgeIds: Set<string>
  toolOwnedNodeIds: Set<string>
  toolsByFilter: Map<string, ApiFilterToolDef[]>
}

function extractApiFilterTools(
  execNodes: FlowNode[],
  edges: FlowEdge[],
): ApiFilterToolExtraction {
  const byId = new Map(execNodes.map((n) => [n.id, n]))
  const toolEdgeIds = new Set<string>()
  const toolOwnedNodeIds = new Set<string>()
  const toolsByFilter = new Map<string, ApiFilterToolDef[]>()

  const apiFilterNodes = execNodes.filter((n) => n.data.kind === 'api-filter')
  for (const filterNode of apiFilterNodes) {
    const incomingToolEdges = edges.filter(
      (e) =>
        e.target === filterNode.id &&
        (e.targetHandle === 'apiTool' || e.targetHandle === 'data') &&
        byId.get(e.source)?.data.kind === 'api-request',
    )
    if (incomingToolEdges.length === 0) continue

    const toolList: ApiFilterToolDef[] = []
    for (const edge of incomingToolEdges) {
      const apiNode = byId.get(edge.source)
      if (!apiNode) continue
      const apiStep = buildStepForNode(apiNode, byId, edges)
      if (!apiStep) continue

      toolEdgeIds.add(edge.id)
      // Also mark any companion VISUAL_CONFIG edge from this apiNode to the same filterNode
      for (const ve of edges) {
        if (
          ve.source === apiNode.id &&
          ve.target === filterNode.id &&
          ve.targetHandle === 'visualConfig'
        ) {
          toolEdgeIds.add(ve.id)
        }
      }
      // If this api-request node only feeds api-filter tool/visualConfig ports, own it so it is invoked on-demand by ReAct
      const otherOutgoing = edges.some(
        (e) =>
          e.source === apiNode.id &&
          !(
            byId.get(e.target)?.data.kind === 'api-filter' &&
            (e.targetHandle === 'apiTool' ||
              e.targetHandle === 'data' ||
              e.targetHandle === 'visualConfig')
          ),
      )
      if (!otherOutgoing) {
        toolOwnedNodeIds.add(apiNode.id)
      }

      const forwardedInputs: Record<string, PlanLink> = {}
      for (const [k, link] of Object.entries(apiStep.inputs)) {
        forwardedInputs[k] = link
      }
      apiStep.inputs = {}

      toolList.push({
        nodeId: apiNode.id,
        name: apiNode.data.title.trim() || apiNode.id,
        step: apiStep,
        forwardedInputs,
      })
    }

    if (toolList.length > 0) {
      toolsByFilter.set(filterNode.id, toolList)
    }
  }

  return { toolEdgeIds, toolOwnedNodeIds, toolsByFilter }
}

export function buildPlan(nodes: FlowNode[], edges: FlowEdge[], name = 'untitled'): ExecutionPlan {
  const execNodes = nodes.filter((node) => node.data.kind !== 'group')
  const {
    loopEdgeIds,
    loopOwnedNodeIds,
    unifiedBySb,
    shotsBySb,
    unifiedAudioBySb,
    shotAudiosBySb,
  } = extractStoryboardLoops(execNodes, edges)

  const { toolEdgeIds, toolOwnedNodeIds, toolsByFilter } = extractApiFilterTools(execNodes, edges)

  const ownedIds = new Set<string>([...loopOwnedNodeIds, ...toolOwnedNodeIds])
  const outerNodes = execNodes.filter((n) => !ownedIds.has(n.id))
  const outerEdges = edges.filter(
    (e) =>
      !loopEdgeIds.has(e.id) &&
      !toolEdgeIds.has(e.id) &&
      !ownedIds.has(e.source) &&
      !ownedIds.has(e.target),
  )
  const { order } = topologicalOrder(outerNodes, outerEdges)
  const byId = new Map(outerNodes.map((node) => [node.id, node]))
  const steps: PlanStep[] = []

  for (const id of order) {
    const node = byId.get(id)
    if (!node) continue
    const step = buildStepForNode(node, byId, outerEdges)
    if (!step) continue

    if (node.data.kind === 'storyboard') {
      const unified = unifiedBySb.get(node.id)
      const shotLoops = shotsBySb.get(node.id)
      const unifiedAudio = unifiedAudioBySb.get(node.id)
      const shotAudioLoops = shotAudiosBySb.get(node.id)
      if (unified) step.params.unifiedImageLoop = JSON.stringify(unified)
      if (shotLoops) step.params.shotImageLoops = JSON.stringify(shotLoops)
      if (unifiedAudio) step.params.unifiedAudioLoop = JSON.stringify(unifiedAudio)
      if (shotAudioLoops) step.params.shotAudioLoops = JSON.stringify(shotAudioLoops)
    }

    if (node.data.kind === 'api-filter') {
      const tools = toolsByFilter.get(node.id)
      if (tools && tools.length > 0) {
        step.params.apiToolsJson = JSON.stringify(
          tools.map((t) => ({ nodeId: t.nodeId, name: t.name, step: t.step })),
        )
        // Forward any upstream inputs connected into the owned api-request nodes
        for (const t of tools) {
          for (const [k, link] of Object.entries(t.forwardedInputs)) {
            if (byId.has(link[0])) {
              step.inputs[`__apiTool__${t.nodeId}__${k}`] = link
            }
          }
        }
      }
    }

    steps.push(step)
  }

  return { version: 1, name, steps }
}

export function validateGraph(nodes: FlowNode[], edges: FlowEdge[]): ValidationIssue[] {
  const execNodes = nodes.filter((node) => node.data.kind !== 'group')
  const issues: ValidationIssue[] = []

  if (execNodes.length === 0) {
    return [{ severity: 'warning', message: '画布为空，先从左侧拖入一个节点。' }]
  }

  const { loopEdgeIds, loopOwnedNodeIds, incompleteWarnings } = extractStoryboardLoops(
    execNodes,
    edges,
  )
  issues.push(...incompleteWarnings)

  const outerNodes = execNodes.filter((n) => !loopOwnedNodeIds.has(n.id))
  const outerEdges = edges.filter((e) => !loopEdgeIds.has(e.id))

  const { cycle } = topologicalOrder(outerNodes, outerEdges)
  if (cycle.length) {
    const titles = cycle
      .map((id) => execNodes.find((node) => node.id === id)?.data.title ?? id)
      .join('、')
    issues.push({ severity: 'error', message: `检测到环路：${titles}。请断开其中一条连线。` })
  }

  for (const node of outerNodes) {
    const def = NODE_DEFS[node.data.kind]
    if (!def) continue

    if (node.data.locked !== true) {
      for (const port of def.inputs) {
        if (port.optional) continue
        const connected = outerEdges.some(
          (edge) => edge.target === node.id && edge.targetHandle === port.id,
        )
        if (!connected) {
          issues.push({
            nodeId: node.id,
            severity: 'warning',
            message: `「${node.data.title}」的${port.label}未连接，运行时将跳过`,
          })
        }
      }

      if (
        def.inputs.length > 0 &&
        def.inputs.every((port) => port.optional) &&
        def.category === 'output'
      ) {
        const connected = outerEdges.some((edge) => edge.target === node.id)
        if (!connected) {
          issues.push({
            nodeId: node.id,
            severity: 'warning',
            message: `「${node.data.title}」未连接输入，运行时将跳过`,
          })
        }
      }
    }

    for (const widget of def.widgets) {
      if (widget.kind !== 'textarea' && widget.kind !== 'text' && widget.kind !== 'file') continue
      const value = String(node.data.widgets?.[widget.key] ?? '').trim()
      if (!value) {
        issues.push({
          nodeId: node.id,
          severity: 'warning',
          message: `「${node.data.title}」的${widget.label}为空`,
        })
      }
    }
  }

  const hasOutput = execNodes.some(
    (node) => NODE_DEFS[node.data.kind]?.category === 'output' || node.data.kind === 'storyboard',
  )
  if (!hasOutput) {
    issues.push({ severity: 'warning', message: '没有预览或保存节点，结果不会落地。' })
  }

  return issues
}

export function countIssues(issues: ValidationIssue[]) {
  return {
    errors: issues.filter((issue) => issue.severity === 'error').length,
    warnings: issues.filter((issue) => issue.severity === 'warning').length,
  }
}
