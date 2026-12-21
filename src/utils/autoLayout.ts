import { topologicalOrder } from '@/mappers/workflowMapper'
import type { FlowEdge, FlowNode } from '@/types/graph'

const ESTIMATED_HEIGHT: Record<string, number> = {
  'text-input': 190,
  'image-input': 230,
  'pdf-input': 240,
  'text-to-image': 175,
  'text-to-text': 150,
  'image-to-text': 150,
  'prompt-template': 165,
  preview: 280,
  'save-file': 155,
}

/**
 * Layered left-to-right layout: depth comes from the DAG, vertical stacking from
 * measured node heights. Used by the "整理" button on the canvas.
 */
export function computeLayout(
  nodes: FlowNode[],
  edges: FlowEdge[],
): Record<string, { x: number; y: number }> {
  const freeNodes = nodes.filter((node) => !node.parentNode && node.data.kind !== 'group')
  const { order } = topologicalOrder(freeNodes, edges)
  const depth = new Map<string, number>(freeNodes.map((node) => [node.id, 0]))

  for (const id of order) {
    const current = depth.get(id) ?? 0
    for (const edge of edges) {
      if (edge.source !== id) continue
      if (!depth.has(edge.target)) continue
      depth.set(edge.target, Math.max(depth.get(edge.target) ?? 0, current + 1))
    }
  }

  const columns = new Map<number, FlowNode[]>()
  for (const node of freeNodes) {
    const level = depth.get(node.id) ?? 0
    const bucket = columns.get(level) ?? []
    bucket.push(node)
    columns.set(level, bucket)
  }

  const positions: Record<string, { x: number; y: number }> = {}
  const columnGap = 340
  const rowGap = 44

  for (const [level, column] of [...columns.entries()].sort((a, b) => a[0] - b[0])) {
    const heights = column.map(
      (node) => node.dimensions?.height ?? ESTIMATED_HEIGHT[node.data.kind] ?? 160,
    )
    const total = heights.reduce((sum, height) => sum + height, 0) + rowGap * (column.length - 1)
    let cursor = -total / 2

    column.forEach((node, index) => {
      positions[node.id] = { x: level * columnGap, y: cursor }
      cursor += heights[index] + rowGap
    })
  }

  return positions
}
