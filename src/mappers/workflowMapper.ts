import { isPreviewWorkNodeKind } from '@/data/previewWorkPlatforms'
import { PUBLISH_PLATFORMS } from '@/data/publishPlatforms'
import { NODE_DEFS } from '@/data/nodeDefs'
import { exposedInputKeysOfNode, parseMultiInputItems } from '@/utils/multiInputHelper'
import type { PlanLink, PlanStep, PlanValue } from '@/types/plan'
import type { ExecutionPlan } from '@/types/plan'
import type { FlowEdge, FlowNode, NodeKind, PortType, ValidationIssue } from '@/types/graph'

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
  if (node.data.kind === 'material-list' && handleId?.startsWith('mat-out-')) {
    return 'MEDIA'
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
  if (
    (node.data.kind === 'preview' ||
      node.data.kind === 'json-preview' ||
      isPreviewWorkNodeKind(node.data.kind)) &&
    !out.OUT
  ) {
    const val = out.VIDEO || out.IMAGE || out.AUDIO || out.JSON || out.TEXT
    if (val) out.OUT = val
  }
  // 对于可直接编辑的输入/数据节点，始终以当前 widget 最新编辑内容为准，覆盖历史运行缓存
  if (node.data.kind === 'text-input') {
    const rawItems = String(node.data.widgets?.items ?? '').trim()
    let fromItems = ''
    if (rawItems) {
      try {
        const parsed = JSON.parse(rawItems) as unknown
        if (Array.isArray(parsed)) {
          fromItems = parsed
            .map((x) =>
              typeof x === 'string'
                ? x.trim()
                : x && typeof x === 'object'
                  ? String((x as { text?: unknown; content?: unknown }).text ?? (x as { content?: unknown }).content ?? '').trim()
                  : '',
            )
            .filter(Boolean)
            .join('\n\n')
        }
      } catch {
        /* ignore */
      }
    }
    const liveText = String(node.data.widgets?.text ?? '').trim() || fromItems
    if (liveText) out.TEXT = liveText
  }
  if (node.data.kind === 'subtitle-asr') {
    const srt = String(node.data.widgets?.srtText ?? '').trim()
    if (srt) {
      out.SRT = srt
      out.TEXT = srt
    }
  }
  if (node.data.kind === 'text-tree') {
    const rawJson = String(node.data.widgets?.treeJson ?? '').trim()
    if (rawJson) {
      try {
        interface TreeItem {
          title?: string
          content?: string
          children?: TreeItem[]
        }
        const parsed = JSON.parse(rawJson) as unknown
        const renderMd = (list: TreeItem[], depth = 1): string[] => {
          const lines: string[] = []
          for (const item of list) {
            if (!item || typeof item !== 'object') continue
            const hashes = '#'.repeat(Math.min(6, depth))
            if (item.title?.trim()) lines.push(`${hashes} ${item.title.trim()}`)
            if (item.content?.trim()) lines.push(item.content.trim())
            if (Array.isArray(item.children) && item.children.length > 0) {
              lines.push(...renderMd(item.children, depth + 1))
            }
          }
          return lines
        }
        if (Array.isArray(parsed)) {
          const md = renderMd(parsed as TreeItem[]).join('\n\n').trim()
          if (md) {
            out.TEXT = md
            out.OUT = md
          }
        }
      } catch {
        /* ignore */
      }
    }
  }
  if (node.data.kind === 'system-prompt') {
    const content = String(node.data.widgets?.content ?? '').trim()
    if (content) {
      out.TEXT = content
      out.OUT = content
    }
  }
  if (node.data.kind === 'image-input') {
    const file = String(node.data.widgets?.file ?? '').trim()
    if (file) out.IMAGE = file
  }
  if (node.data.kind === 'storyboard') {
    const items = String(node.data.widgets?.items ?? '').trim()
    if (items) out.ITEMS_JSON = items
  }
  if (node.data.kind === 'canvas-storyboard') {
    const liveHtml = String(node.data.widgets?.htmlUrl ?? '').trim()
    const liveVideo = String(node.data.widgets?.videoUrl ?? '').trim()
    if (liveHtml) out.HTML = liveHtml
    else delete out.HTML
    if (liveVideo) out.VIDEO = liveVideo
    else delete out.VIDEO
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
  if (node.data.kind === 'text-input' || node.data.kind === 'image-input') {
    const items = parseMultiInputItems(node.data.widgets?.items)
    if (items.length >= 2) {
      const base = node.data.title.trim() || node.id
      const kvMap: Record<string, string> = {}
      items.forEach((it, idx) => {
        const k = it.key.trim() || `${base}_${idx + 1}`
        kvMap[k] = it.value
        out[k] = it.value
      })
      if (node.data.kind === 'text-input') {
        out.TEXT = JSON.stringify(kvMap, null, 2)
      } else if (node.data.kind === 'image-input') {
        const firstImg = items.find((it) => it.value.trim())?.value ?? ''
        if (firstImg) out.IMAGE = firstImg
        out.IMAGES_JSON = JSON.stringify(kvMap)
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
  const promptInputMeta: Array<{
    inputKey: string
    label: string
    portType: string
    sourceKind: string
    sourcePort: string
  }> = []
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

    const port = def.inputs.find((item) => item.id === edge.targetHandle)
    if (!port) continue
    if (port.multiple) {
      const baseSlotKey = `${port.id}#${edge.source}`
      const slotKey = inputs[baseSlotKey] ? `${baseSlotKey}#${link[1]}` : baseSlotKey
      inputs[slotKey] = link
      const key = source.data.title.trim() || source.id
      if (key !== port.id) {
        inputs[key] = link
      }
      if ((node.data.kind === 'agent' || node.data.kind === 'chat-agent') && port.id === 'prompt') {
        const srcDef = NODE_DEFS[source.data.kind]
        const srcPortDef = srcDef?.outputs.find((o) => o.id === link[1])
        promptInputMeta.push({
          inputKey: slotKey,
          label: key,
          portType: srcPortDef?.type ?? 'MEDIA',
          sourceKind: source.data.kind,
          sourcePort: link[1],
        })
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
  if (promptInputMeta.length > 0) {
    params.__inputMetaJson = JSON.stringify(promptInputMeta)
  }

  const isLocked = node.data.locked === true
  const cachedOutputs = isLocked ? collectCachedOutputs(node) : {}
  const hasCachedOutputs = Object.keys(cachedOutputs).length > 0
  return {
    id: node.id,
    type: node.data.kind,
    title: node.data.title,
    executor: node.data.executor ?? 'auto',
    ...(isLocked && hasCachedOutputs ? { locked: true, cachedOutputs } : {}),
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

interface AgentToolEntry {
  toolKind: 'memory' | 'system-prompt' | 'python-scripts' | 'git-repo' | 'douyin-cli' | 'ego-skill' | 'json-preview' | 'vector-kb' | 'material-list' | 'task-list' | 'text-tree' | 'skill-ref' | 'video-read' | 'subtitle-asr' | 'api-request' | 'image-gen' | 'audio-tts' | 'node'
  nodeId: string
  name: string
  nodeKind: NodeKind
  description?: string
  usageNote?: string
  inputPorts?: Array<{ id: string; label: string; type: string; optional?: boolean }>
  locked?: boolean
  writePrompt?: string
  items?: string
  content?: string
  maxItems?: number
  maxChars?: number
  scriptsDir?: string
  scripts?: string
  timeoutSec?: number
  note?: string
  visualConfig?: string
  selectedAssets?: string
  taskTableName?: string
  treeJson?: string
  skillIds?: string[]
  skillsDir?: string
  kbId?: string
  topK?: number
  chunkSize?: number
  chunkOverlap?: number
  embedConfig?: { mode?: 'local' | 'api'; baseUrl?: string; apiKeyEnv?: string; model?: string }
  step?: PlanStep
  forwardedInputs: Record<string, PlanLink>
}

interface AgentToolExtraction {
  agentToolEdgeIds: Set<string>
  agentToolOwnedNodeIds: Set<string>
  toolsByAgent: Map<string, AgentToolEntry[]>
}

const PURE_DATA_KINDS = new Set<NodeKind>([
  'text-input',
  'image-input',
  'prompt-template',
])

const REACT_NODE_TOOL_HANDLES: Partial<Record<NodeKind, Set<string>>> = {
  agent: new Set(['tools']),
  'chat-agent': new Set(['tools']),
  'api-filter': new Set(['apiTool', 'tools', 'data']),
  storyboard: new Set(['tools']),
  'canvas-storyboard': new Set(['tools']),
  ...Object.fromEntries(PUBLISH_PLATFORMS.map((p) => [p.kind, new Set(['tools'])])),
}

function isReactToolEdge(byId: Map<string, FlowNode>, edge: FlowEdge): boolean {
  const target = byId.get(edge.target)
  if (!target) return false
  const handles = REACT_NODE_TOOL_HANDLES[target.data.kind]
  if (!handles || !edge.targetHandle) return false
  if (handles.has(edge.targetHandle)) return true
  if (
    target.data.kind === 'api-filter' &&
    (edge.targetHandle === 'visualConfig' || edge.targetHandle === 'VISUAL_CONFIG')
  ) {
    return true
  }
  return false
}

/**
 * Shared ReAct tool extractor for `ReAct` (`agent`) and derived ReAct nodes (`api-filter`).
 */
function extractAgentTools(execNodes: FlowNode[], edges: FlowEdge[]): AgentToolExtraction {
  const byId = new Map(execNodes.map((n) => [n.id, n]))
  const agentToolEdgeIds = new Set<string>()
  const agentToolOwnedNodeIds = new Set<string>()
  const toolsByAgent = new Map<string, AgentToolEntry[]>()

  const reactNodes = execNodes.filter((n) => Boolean(REACT_NODE_TOOL_HANDLES[n.data.kind]))
  for (const agentNode of reactNodes) {
    const allowedHandles = REACT_NODE_TOOL_HANDLES[agentNode.data.kind]!
    const incoming = edges.filter(
      (e) => e.target === agentNode.id && Boolean(e.targetHandle && allowedHandles.has(e.targetHandle)),
    )
    if (incoming.length === 0) continue

    let toolNotesMap: Record<string, string> = {}
    const rawToolNotes = agentNode.data.widgets?.toolNotes
    if (typeof rawToolNotes === 'string' && rawToolNotes.trim()) {
      try {
        const parsed = JSON.parse(rawToolNotes) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          toolNotesMap = parsed as Record<string, string>
        }
      } catch {
        toolNotesMap = {}
      }
    }

    const entries: AgentToolEntry[] = []
    for (const edge of incoming) {
      const src = byId.get(edge.source)
      if (!src || PURE_DATA_KINDS.has(src.data.kind)) continue
      const usageNote = typeof toolNotesMap[src.id] === 'string' ? toolNotesMap[src.id].trim() || undefined : undefined

      agentToolEdgeIds.add(edge.id)
      // Also mark any companion VISUAL_CONFIG edge from this source node to an api-filter node
      if (agentNode.data.kind === 'api-filter') {
        for (const ve of edges) {
          if (
            ve.source === src.id &&
            ve.target === agentNode.id &&
            (ve.targetHandle === 'visualConfig' || ve.targetHandle === 'VISUAL_CONFIG')
          ) {
            agentToolEdgeIds.add(ve.id)
          }
        }
      }
      const otherOutgoing = edges.some(
        (e) => e.source === src.id && !isReactToolEdge(byId, e),
      )
      if (!otherOutgoing) {
        agentToolOwnedNodeIds.add(src.id)
      }

      const name = src.data.title.trim() || src.id
      if (src.data.kind === 'agent-memory') {
        const rawMaxItems = Number(src.data.widgets?.maxItems)
        const rawMaxChars = Number(src.data.widgets?.maxChars)
        entries.push({
          toolKind: 'memory',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          writePrompt: String(src.data.widgets?.writePrompt ?? ''),
          items: String(src.data.widgets?.items ?? ''),
          content: String(src.data.widgets?.content ?? ''),
          maxItems: Number.isFinite(rawMaxItems) && rawMaxItems >= 0 ? Math.round(rawMaxItems) : 20,
          maxChars: Number.isFinite(rawMaxChars) && rawMaxChars >= 0 ? Math.round(rawMaxChars) : 500,
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'system-prompt') {
        entries.push({
          toolKind: 'system-prompt',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          content: String(src.data.widgets?.content ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'git-repo') {
        entries.push({
          toolKind: 'git-repo',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          scriptsDir: String(src.data.widgets?.repoDir ?? ''),
          forwardedInputs: {},
          branch: String(src.data.widgets?.branch ?? 'main'),
        } as AgentToolEntry)
        continue
      }

      if (src.data.kind === 'python-scripts') {
        entries.push({
          toolKind: 'python-scripts',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          scriptsDir: String(src.data.widgets?.scriptsDir ?? ''),
          scripts: String(src.data.widgets?.scripts ?? '[]'),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'douyin-cli') {
        entries.push({
          toolKind: 'douyin-cli',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          note: String(src.data.widgets?.note ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'ego-skill') {
        const rawTimeout = Number(src.data.widgets?.timeoutSec)
        entries.push({
          toolKind: 'ego-skill',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          timeoutSec: Number.isFinite(rawTimeout) && rawTimeout >= 10 ? Math.round(rawTimeout) : 60,
          note: String(src.data.widgets?.note ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'json-preview') {
        const rawVisualConfig = String(src.data.widgets?.visualConfig ?? '')
        let configLocked = false
        if (rawVisualConfig.trim()) {
          try {
            const parsed = JSON.parse(rawVisualConfig) as { locked?: unknown }
            configLocked = parsed?.locked === true
          } catch {
            /* ignore */
          }
        }
        const curJsonContent = String(
          src.data.previewText ?? src.data.outputs?.JSON ?? src.data.outputs?.TEXT ?? src.data.outputs?.OUT ?? '',
        ).trim()
        entries.push({
          toolKind: 'json-preview',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true || configLocked,
          visualConfig: rawVisualConfig,
          content: curJsonContent,
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'material-list') {
        entries.push({
          toolKind: 'material-list',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          selectedAssets: String(src.data.widgets?.selectedAssets ?? '[]'),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'task-list') {
        entries.push({
          toolKind: 'task-list',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          taskTableName: String(src.data.widgets?.tableName ?? '').trim() || name,
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'text-tree') {
        entries.push({
          toolKind: 'text-tree',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          treeJson: String(src.data.widgets?.treeJson ?? '[]'),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'skill-ref') {
        let skillIds: string[] = []
        try {
          const parsed = JSON.parse(String(src.data.widgets?.selectedSkillIds ?? '[]')) as unknown
          if (Array.isArray(parsed)) skillIds = parsed.map(String).filter(Boolean)
        } catch {
          skillIds = []
        }
        entries.push({
          toolKind: 'skill-ref',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          skillIds,
          skillsDir: String(src.data.widgets?.skillsDir ?? '').trim() || undefined,
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'vector-kb') {
        const rawTopK = Number(src.data.widgets?.topK)
        const rawChunkSize = Number(src.data.widgets?.chunkSize)
        const chunkSizeVal = Number.isFinite(rawChunkSize) && rawChunkSize >= 100 ? Math.round(rawChunkSize) : 500
        const mode = String(src.data.widgets?.embedMode ?? 'local') === 'api' ? 'api' : 'local'
        entries.push({
          toolKind: 'vector-kb',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          kbId: String(src.data.widgets?.kbId ?? '').trim() || src.id,
          topK: Number.isFinite(rawTopK) && rawTopK >= 1 ? Math.min(20, Math.round(rawTopK)) : 5,
          chunkSize: chunkSizeVal,
          chunkOverlap: Math.min(120, Math.round(chunkSizeVal * 0.16)),
          embedConfig: {
            mode,
            baseUrl: String(src.data.widgets?.embedBaseUrl ?? '').trim() || undefined,
            apiKeyEnv: String(src.data.widgets?.embedApiKeyEnv ?? '').trim() || undefined,
            model: String(src.data.widgets?.embedModel ?? '').trim() || undefined,
          },
          forwardedInputs: {},
        })
        continue
      }

      const toolStep = buildStepForNode(src, byId, edges)
      if (!toolStep) continue
      const forwardedInputs: Record<string, PlanLink> = {}
      for (const [k, link] of Object.entries(toolStep.inputs)) {
        forwardedInputs[k] = link
      }
      // For text-to-image bound as a tool, also embed any cached reference images wired to its `images` input
      // and any wired base prompt / prompt-template connected to its `prompt` input.
      if (src.data.kind === 'text-to-image') {
        const extRefUrls: string[] = []
        const basePrompts: string[] = []
        for (const e of edges) {
          if (e.target !== src.id) continue
          const refNode = byId.get(e.source)
          if (!refNode) continue
          if (e.targetHandle === 'images') {
            const cached = collectCachedOutputs(refNode)
            if (cached.IMAGE) extRefUrls.push(cached.IMAGE)
          } else if (e.targetHandle === 'prompt') {
            const cached = collectCachedOutputs(refNode)
            const txt =
              refNode.data.kind === 'prompt-template'
                ? renderPromptTemplateLive(refNode, Array.from(byId.values()), edges).trim() ||
                  String(refNode.data.widgets?.template ?? cached.TEXT ?? '').trim()
                : refNode.data.kind === 'system-prompt'
                  ? String(refNode.data.widgets?.content ?? cached.TEXT ?? '').trim()
                  : String(
                      cached.TEXT ??
                        cached.OUT ??
                        refNode.data.widgets?.text ??
                        refNode.data.widgets?.content ??
                        refNode.data.previewText ??
                        '',
                    ).trim()
            if (txt) basePrompts.push(txt)
          }
        }
        if (extRefUrls.length > 0) {
          toolStep.params.refImages = JSON.stringify(extRefUrls)
        }
        if (basePrompts.length > 0) {
          toolStep.params.basePrompt = basePrompts.join('\n')
        }
      }
      if (src.data.kind === 'video-read') {
        for (const e of edges) {
          if (e.target !== src.id || e.targetHandle !== 'video') continue
          const vNode = byId.get(e.source)
          if (!vNode) continue
          const cached = collectCachedOutputs(vNode)
          const vUrl = String(cached.VIDEO ?? vNode.data.preview ?? '').trim()
          if (vUrl) {
            toolStep.params.defaultVideo = vUrl
            break
          }
        }
      }
      toolStep.inputs = {}

      const srcDef = NODE_DEFS[src.data.kind]
      const resolvedToolKind: AgentToolEntry['toolKind'] =
        src.data.kind === 'api-request'
          ? 'api-request'
          : src.data.kind === 'text-to-image'
            ? 'image-gen'
            : src.data.kind === 'text-to-audio'
              ? 'audio-tts'
              : src.data.kind === 'video-read'
                ? 'video-read'
                : src.data.kind === 'subtitle-asr'
                  ? 'subtitle-asr'
                  : 'node'
      entries.push({
        toolKind: resolvedToolKind,
        nodeId: src.id,
        name,
        nodeKind: src.data.kind,
        ...(usageNote ? { usageNote } : {}),
        description: srcDef?.description,
        inputPorts: srcDef?.inputs.map((p) => ({
          id: p.id,
          label: p.label,
          type: p.type,
          ...(p.optional ? { optional: true } : {}),
        })),
        locked: src.data.locked === true,
        step: toolStep,
        forwardedInputs,
      })
    }

    if (entries.length > 0) {
      toolsByAgent.set(agentNode.id, entries)
    }
  }

  return { agentToolEdgeIds, agentToolOwnedNodeIds, toolsByAgent }
}

export function extractBoundToolsForNode(
  nodes: FlowNode[],
  edges: FlowEdge[],
  nodeId: string,
): Array<Omit<AgentToolEntry, 'forwardedInputs'>> {
  const execNodes = nodes.filter((n) => n.data.kind !== 'group')
  const { toolsByAgent } = extractAgentTools(execNodes, edges)
  const list = toolsByAgent.get(nodeId) ?? []
  return list.map(({ forwardedInputs: _f, ...rest }) => rest)
}

export interface UpstreamInputPayload {
  label: string
  portType: string
  value: string
}

/** 提取连入指定节点 `prompt` 多元输入端口的所有上游节点当前可用值（用于智能体交互对话）。 */
/**
 * Live-render a `prompt-template` node by substituting all `{{varName}}` placeholders
 * from its connected upstream nodes (supports multi-item text-input, subtitle-asr, chained templates, etc.).
 */
export function renderPromptTemplateLive(
  tplNode: FlowNode,
  nodes: FlowNode[],
  edges: FlowEdge[],
  visited = new Set<string>(),
): string {
  const rawTemplate = String(tplNode.data.widgets?.template ?? '').trim()
  const cachedOut = String(tplNode.data.outputs?.TEXT ?? tplNode.data.previewText ?? '').trim()
  if (!rawTemplate) return cachedOut
  if (visited.has(tplNode.id)) return cachedOut || rawTemplate
  visited.add(tplNode.id)

  const byId = new Map(nodes.map((n) => [n.id, n]))
  const varMap = new Map<string, string>()

  for (const edge of edges) {
    if (edge.target !== tplNode.id) continue
    const src = byId.get(edge.source)
    if (!src) continue

    if (src.data.kind === 'text-input') {
      const items = parseMultiInputItems(src.data.widgets?.items)
      if (items.length >= 2) {
        items.forEach((it, idx) => {
          const k = it.key.trim() || `${src.data.title.trim() || src.id}_${idx + 1}`
          if (k) varMap.set(k, it.value.trim())
        })
        continue
      }
    }

    let val = ''
    if (src.data.kind === 'prompt-template') {
      val = renderPromptTemplateLive(src, nodes, edges, new Set(visited))
    } else {
      const cached = collectCachedOutputs(src)
      const outPortId = outputPortId(src, edge.sourceHandle)
      const candidates = [
        cached[outPortId],
        cached.TEXT,
        cached.SRT,
        cached.OUT,
        src.data.previewText,
        src.data.widgets?.text,
      ]
      val = candidates.map((c) => String(c ?? '').trim()).find(Boolean) ?? ''
    }

    const keys = exposedInputKeysOfNode(src)
    for (const k of keys) {
      if (k && val) varMap.set(k, val)
    }
    const titleKey = src.data.title.trim()
    if (titleKey && val && !varMap.has(titleKey)) {
      varMap.set(titleKey, val)
    }
  }

  let hasUnresolved = false
  const rendered = rawTemplate.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (full, rawKey: string) => {
    const key = rawKey.trim()
    if (varMap.has(key)) return varMap.get(key)!
    hasUnresolved = true
    return full
  })

  if (hasUnresolved && cachedOut && !/\{\{[^{}]+\}\}/.test(cachedOut)) {
    return cachedOut
  }
  return rendered
}

export function extractUpstreamInputsForNode(
  nodes: FlowNode[],
  edges: FlowEdge[],
  nodeId: string,
): UpstreamInputPayload[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const result: UpstreamInputPayload[] = []
  for (const edge of edges) {
    if (edge.target !== nodeId || (edge.targetHandle !== 'prompt' && edge.targetHandle !== 'script')) continue
    const src = byId.get(edge.source)
    if (!src) continue
    const def = NODE_DEFS[src.data.kind]
    const outPortId = outputPortId(src, edge.sourceHandle)
    const outPortDef = def?.outputs.find((o) => o.id === outPortId) ?? def?.outputs[0]
    const portType = outPortDef?.type ?? 'MEDIA'
    const cached = collectCachedOutputs(src)
    let val = ''
    if (src.data.kind === 'prompt-template') {
      val = renderPromptTemplateLive(src, nodes, edges)
    } else {
      val = String(cached[outPortId] ?? '').trim()
      if (!val) {
        val = String(
          cached.VIDEO ??
            cached.IMAGE ??
            cached.AUDIO ??
            cached.TEXT ??
            cached.JSON ??
            src.data.preview ??
            src.data.previewText ??
            src.data.widgets?.text ??
            src.data.widgets?.url ??
            '',
        ).trim()
      }
    }
    if (!val) continue
    result.push({
      label: src.data.title.trim() || src.id,
      portType,
      value: val,
    })
  }
  return result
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

  const { agentToolEdgeIds, agentToolOwnedNodeIds, toolsByAgent } = extractAgentTools(execNodes, edges)

  const ownedIds = new Set<string>([
    ...loopOwnedNodeIds,
    ...agentToolOwnedNodeIds,
  ])
  const outerNodes = execNodes.filter((n) => !ownedIds.has(n.id))
  const outerEdges = edges.filter(
    (e) =>
      !loopEdgeIds.has(e.id) &&
      !agentToolEdgeIds.has(e.id) &&
      !ownedIds.has(e.source) &&
      !ownedIds.has(e.target),
  )
  const { order } = topologicalOrder(outerNodes, outerEdges)
  const byId = new Map(outerNodes.map((node) => [node.id, node]))

  // Detect any upstream node whose output flows into a `json-preview` node (directly or via preview passthrough)
  const jsonConsumerIds = new Set<string>()
  const jsonQueue: string[] = outerNodes
    .filter((n) => n.data.kind === 'json-preview')
    .map((n) => n.id)
  while (jsonQueue.length > 0) {
    const targetId = jsonQueue.shift()!
    for (const e of outerEdges) {
      if (
        e.target !== targetId ||
        e.targetHandle === 'visualConfig' ||
        e.targetHandle === 'VISUAL_CONFIG'
      ) {
        continue
      }
      if (jsonConsumerIds.has(e.source)) continue
      jsonConsumerIds.add(e.source)
      const srcNode = byId.get(e.source)
      if (srcNode && (srcNode.data.kind === 'preview' || srcNode.data.kind === 'json-preview')) {
        jsonQueue.push(srcNode.id)
      }
    }
  }

  const steps: PlanStep[] = []

  for (const id of order) {
    const node = byId.get(id)
    if (!node) continue
    const step = buildStepForNode(node, byId, outerEdges)
    if (!step) continue

    if (jsonConsumerIds.has(node.id)) {
      step.params.__requireJsonOutput = true
    }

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

    if (
      node.data.kind === 'agent' ||
      node.data.kind === 'chat-agent' ||
      node.data.kind === 'api-filter' ||
      node.data.kind === 'storyboard' ||
      node.data.kind === 'canvas-storyboard' ||
      node.data.kind === 'video-download'
    ) {
      const tools = toolsByAgent.get(node.id)
      if (tools && tools.length > 0) {
        step.params.agentToolsJson = JSON.stringify(
          tools.map(({ forwardedInputs: _f, ...rest }) => rest),
        )
        for (const t of tools) {
          for (const [k, link] of Object.entries(t.forwardedInputs)) {
            if (byId.has(link[0])) {
              step.inputs[`__agentTool__${t.nodeId}__${k}`] = link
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
      if (node.data.kind === 'save-file' && widget.key === 'directory') continue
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
    (node) =>
      NODE_DEFS[node.data.kind]?.category === 'output' ||
      node.data.kind === 'storyboard' ||
      node.data.kind === 'canvas-storyboard',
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
