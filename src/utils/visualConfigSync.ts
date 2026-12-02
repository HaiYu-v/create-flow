import type { useGraphStore } from '@/stores/useGraphStore'

type GraphStore = ReturnType<typeof useGraphStore>

function isVisualConfigEdge(edge: { sourceHandle?: string | null; targetHandle?: string | null }): boolean {
  return (
    edge.sourceHandle === 'VISUAL_CONFIG' ||
    edge.targetHandle === 'VISUAL_CONFIG' ||
    edge.targetHandle === 'visualConfig'
  )
}

/**
 * Returns all node IDs connected to `startNodeId` via `VISUAL_CONFIG` / `visualConfig` edges (undirected BFS).
 */
export function getVisualConfigCluster(graph: GraphStore, startNodeId: string): string[] {
  const visited = new Set<string>([startNodeId])
  const queue = [startNodeId]

  while (queue.length > 0) {
    const cur = queue.shift()!
    for (const edge of graph.edges) {
      if (!isVisualConfigEdge(edge)) continue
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

export function isVisualConfigLocked(raw?: unknown): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false
  try {
    const parsed = JSON.parse(raw) as { locked?: unknown }
    return parsed?.locked === true
  } catch {
    return false
  }
}

/**
 * Updates `visualConfig` on `nodeId` and synchronously propagates the same config
 * to all nodes connected via `VISUAL_CONFIG` / `visualConfig` edges (bidirectional).
 */
export function syncConnectedVisualConfig(
  graph: GraphStore,
  nodeId: string,
  nextConfig: string,
): void {
  const cluster = getVisualConfigCluster(graph, nodeId)
  for (const id of cluster) {
    const node = graph.nodes.find((n) => n.id === id)
    if (!node) continue
    if (String(node.data.widgets?.visualConfig ?? '') !== nextConfig) {
      graph.updateWidget(id, 'visualConfig', nextConfig)
    }
  }
}
