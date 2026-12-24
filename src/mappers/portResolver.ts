import { NODE_DEFS, PORT_COLORS } from '@/data/nodeDefs'
import type { FlowEdge, FlowNode, PortDef, PortType } from '@/types/graph'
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

/** 读取插件节点持久化的动态输出口定义（如素材列表逐条输出口） */
export function getPluginDynamicOutputPorts(node: FlowNode): PortDef[] {
  if (!node.data.kind.startsWith('plugin:')) return []
  const raw = node.data.widgets?.__pluginDynamicOutputs
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const out: PortDef[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const r = item as Record<string, unknown>
      const id = String(r.id ?? '').trim()
      if (!id) continue
      const rawType = String(r.type ?? 'MEDIA').toUpperCase() as PortType
      out.push({
        id,
        label: String(r.label ?? id),
        type: rawType in PORT_COLORS ? rawType : 'MEDIA',
      })
    }
    return out
  } catch {
    return []
  }
}

export function findPluginDynamicOutputPort(
  node: FlowNode,
  handleId: string | null | undefined,
): PortDef | null {
  if (!handleId || !node.data.kind.startsWith('plugin:')) return null
  return getPluginDynamicOutputPorts(node).find((port) => port.id === handleId) ?? null
}

export function resolvePortType(node: FlowNode, handleId: string | null | undefined): PortType {
  if (node.data.kind === 'storyboard' && isStoryboardLoopHandle(handleId)) {
    return 'TEXT'
  }
  if (node.data.kind === 'jev-judge' && handleId?.startsWith('jev-branch-')) {
    return 'MEDIA'
  }
  if ((node.data.kind === 'quality-judge' || node.data.kind === 'judge') && handleId?.startsWith('qj-branch-')) {
    return 'MEDIA'
  }
  const dynamicPort = findPluginDynamicOutputPort(node, handleId)
  if (dynamicPort) return dynamicPort.type
  const def = NODE_DEFS[node.data.kind]
  if (!def) return 'TEXT'
  if (handleId) {
    const out = def.outputs.find((port) => port.id === handleId)
    if (out) return out.type
  }
  return def.outputs[0]?.type ?? 'TEXT'
}

export function isBranchOutput(port: string): boolean {
  return port.startsWith('qj-branch-') || port.startsWith('jev-branch-') || port === 'PASSED' || port === 'FAILED'
}

export function outputPortId(node: FlowNode, handleId: string | null | undefined): string {
  if (node.data.kind === 'storyboard' && isStoryboardLoopHandle(handleId)) {
    return handleId!
  }
  if (node.data.kind === 'jev-judge' && handleId?.startsWith('jev-branch-')) {
    return handleId
  }
  if ((node.data.kind === 'quality-judge' || node.data.kind === 'judge') && handleId?.startsWith('qj-branch-')) {
    return handleId
  }
  if (findPluginDynamicOutputPort(node, handleId)) {
    return handleId!
  }
  const def = NODE_DEFS[node.data.kind]
  if (!def) return 'OUT'
  if (handleId && def.outputs.some((port) => port.id === handleId)) return handleId
  return def.outputs[0]?.id ?? 'OUT'
}

/** 解析节点输出口的中文展示名称（兼容动态分支口如 通过 / 未通过） */
export function outputPortLabel(node: FlowNode, handleId: string | null | undefined): string {
  const id = outputPortId(node, handleId)
  const def = NODE_DEFS[node.data.kind]
  const found = def?.outputs.find((port) => port.id === id)
  if (found?.label) return found.label
  const dyn = findPluginDynamicOutputPort(node, id)
  if (dyn?.label) return dyn.label
  if (id === 'qj-branch-pass') return '通过'
  if (id === 'qj-branch-fail') return '未通过'
  if (id.startsWith('qj-branch-')) return id.slice('qj-branch-'.length)
  if (id.startsWith('jev-branch-')) return id.slice('jev-branch-'.length)
  return id
}

/** 判断一条连线是否为非数据流边（工具口 TOOL / 配置同步口 CONFIG），不参与 DAG 环路检测 */
export function isNonDataFlowEdge(edge: FlowEdge, byId: Map<string, FlowNode>): boolean {
  const th = edge.targetHandle ?? ''
  const sh = edge.sourceHandle ?? ''
  if (
    th === 'VISUAL_CONFIG' ||
    th === 'visualConfig' ||
    sh === 'VISUAL_CONFIG' ||
    sh === 'visualConfig'
  ) {
    return true
  }
  const src = byId.get(edge.source)
  const dst = byId.get(edge.target)
  if (src) {
    const srcDef = NODE_DEFS[src.data.kind]
    const outPort = sh ? srcDef?.outputs.find((p) => p.id === sh) : srcDef?.outputs[0]
    if (outPort?.type === 'TOOL' || outPort?.type === 'CONFIG') return true
  }
  if (dst) {
    const dstDef = NODE_DEFS[dst.data.kind]
    const inPort = th ? dstDef?.inputs.find((p) => p.id === th) : dstDef?.inputs[0]
    if (inPort?.type === 'TOOL' || inPort?.type === 'CONFIG') return true
  }
  return false
}

/** Kahn's algorithm — returns a stable execution order plus any nodes stuck in a cycle. */
export function topologicalOrder(nodes: FlowNode[], edges: FlowEdge[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const ids = nodes.map((node) => node.id)
  const indegree = new Map<string, number>(ids.map((id) => [id, 0]))
  const outgoing = new Map<string, string[]>(ids.map((id) => [id, []]))

  for (const edge of edges) {
    if (!indegree.has(edge.source) || !indegree.has(edge.target)) continue
    if (isNonDataFlowEdge(edge, byId)) continue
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

