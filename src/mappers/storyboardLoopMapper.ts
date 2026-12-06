import { NODE_DEFS } from '@/data/nodeDefs'
import type { FlowEdge, FlowNode, ValidationIssue } from '@/types/graph'
import type { PlanStep } from '@/types/plan'
import {
  outputPortId,
  storyboardLoopBase,
  topologicalOrder,
  type ImageLoopConfig,
} from './portResolver'
import { buildStepForNode, collectCachedOutputs } from './stepBuilder'

export interface StoryboardLoopExtraction {
  loopEdgeIds: Set<string>
  loopOwnedNodeIds: Set<string>
  unifiedBySb: Map<string, ImageLoopConfig>
  shotsBySb: Map<string, Record<string, ImageLoopConfig>>
  unifiedAudioBySb: Map<string, ImageLoopConfig>
  shotAudiosBySb: Map<string, Record<string, ImageLoopConfig>>
  incompleteWarnings: ValidationIssue[]
}

export function extractStoryboardLoops(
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

