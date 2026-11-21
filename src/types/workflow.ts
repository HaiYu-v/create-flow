import type { GraphNodeData, NodeKind } from './graph'

export interface SerializedNode {
  id: string
  type: NodeKind
  position: { x: number; y: number }
  parentNode?: string
  style?: Record<string, string | number>
  data: GraphNodeData
}

export interface SerializedEdge {
  id: string
  source: string
  target: string
  sourceHandle: string
  targetHandle: string
}

export interface SerializedWorkflow {
  version: 1
  name: string
  nodes: SerializedNode[]
  edges: SerializedEdge[]
}
