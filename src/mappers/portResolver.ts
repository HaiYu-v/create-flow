import { NODE_DEFS } from '@/data/nodeDefs'
import type { FlowEdge, FlowNode, PortType } from '@/types/graph'
import type { PlanStep } from '@/types/plan'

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
  if (node.data.kind === 'jev-judge' && handleId?.startsWith('jev-branch-')) {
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
  if (node.data.kind === 'jev-judge' && handleId?.startsWith('jev-branch-')) {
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

