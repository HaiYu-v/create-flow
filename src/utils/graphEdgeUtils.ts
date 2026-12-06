import { normalizeLegacyPortType, PORT_COLORS } from '@/data/nodeDefs'
import type { FlowEdge, FlowNode, PortType } from '@/types/graph'

export function nextNodeId(nodes: FlowNode[]): string {
  let max = 0
  for (const node of nodes) {
    const parsed = Number.parseInt(node.id, 10)
    if (!Number.isNaN(parsed)) max = Math.max(max, parsed)
  }
  return String(max + 1)
}

export function edgeStyle(portType: PortType) {
  const safeType = normalizeLegacyPortType(portType, 'MEDIA')
  return {
    stroke: PORT_COLORS[safeType],
    strokeWidth: 1.8,
    opacity: safeType === 'CONFIG' ? 0.95 : 0.9,
    ...(safeType === 'CONFIG' ? { strokeDasharray: '5 4' } : {}),
  }
}

export function makeEdge(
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
