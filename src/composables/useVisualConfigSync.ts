import { computed } from 'vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { getVisualConfigCluster } from '@/utils/visualConfigSync'
import type { GraphNodeData } from '@/types/graph'

/**
 * Shared bidirectional `VISUAL_CONFIG` sync composable used by
 * `ApiRequestNode`, `ApiFilterNode`, and `JsonPreviewNode`.
 *
 * Connected `VISUAL_CONFIG` nodes share one canonical `visualConfig` managed
 * atomically inside `useGraphStore` (`connect`, `updateWidget`, `loadWorkflow`).
 */
export function useVisualConfigSync(
  getId: () => string,
  getData: () => GraphNodeData,
) {
  const graph = useGraphStore()

  const visualConfigPeers = computed(() =>
    getVisualConfigCluster(graph, getId()).filter((peerId) => peerId !== getId()),
  )

  const visualConfig = computed({
    get: () => String(getData().widgets.visualConfig ?? ''),
    set: (v: string) => graph.updateWidget(getId(), 'visualConfig', v),
  })

  return {
    visualConfig,
    visualConfigPeers,
  }
}
