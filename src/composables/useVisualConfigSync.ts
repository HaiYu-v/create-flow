import { computed, watch } from 'vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { getVisualConfigCluster, syncConnectedVisualConfig } from '@/utils/visualConfigSync'
import type { GraphNodeData } from '@/types/graph'

/**
 * Shared bidirectional `VISUAL_CONFIG` sync composable used by
 * `ApiRequestNode`, `ApiFilterNode`, and `JsonPreviewNode`.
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
    set: (v: string) => syncConnectedVisualConfig(graph, getId(), v),
  })

  // When a new VISUAL_CONFIG link is established, immediately share whichever side already has config.
  watch(
    () => visualConfigPeers.value.join(','),
    (peerKey, prevKey) => {
      if (!peerKey || peerKey === prevKey) return
      const own = String(getData().widgets.visualConfig ?? '')
      for (const peerId of visualConfigPeers.value) {
        const peer = graph.nodes.find((n) => n.id === peerId)
        const peerCfg = String(peer?.data.widgets?.visualConfig ?? '')
        if (peerCfg && peerCfg !== own) {
          syncConnectedVisualConfig(graph, getId(), peerCfg)
          return
        }
      }
      if (own) {
        syncConnectedVisualConfig(graph, getId(), own)
      }
    },
    { immediate: true },
  )

  return {
    visualConfig,
    visualConfigPeers,
  }
}
