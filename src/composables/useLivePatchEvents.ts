import { onBeforeUnmount, watch } from 'vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { isVisualConfigLocked, syncConnectedVisualConfig } from '@/utils/visualConfigSync'
import type { GraphNodeData } from '@/types/graph'

export interface LiveWidgetPatch {
  nodeId: string
  key: string
  value: string
}

/** 当前正处于后台子任务运行中的节点 ID 集合（父节点结束本轮对话时不得重置其 running 状态） */
export const bgRunningNodeIds = new Set<string>()

/** 应用一组来自后端的节点状态 / 日志 / 聊天记录 / 组件配置补丁 */
export function applyNodeWidgetPatches(
  graph: ReturnType<typeof useGraphStore>,
  patches: LiveWidgetPatch[],
  activeSubNodeIds?: Set<string>,
): void {
  for (const p of patches) {
    if (!p?.nodeId || !p.key) continue
    const target = graph.nodes.find((n) => n.id === p.nodeId)
    if (!target) continue

    if (p.key === '__BG_RUNNING__') {
      if (p.value === '1') {
        bgRunningNodeIds.add(target.id)
      } else {
        bgRunningNodeIds.delete(target.id)
      }
      continue
    }

    if (p.key === '__NODE_STATE__') {
      const st = p.value as GraphNodeData['state']
      if (st === 'running' || st === 'done' || st === 'error' || st === 'idle' || st === 'waiting') {
        target.data.state = st
        if (st === 'running') {
          target.data.error = undefined
          activeSubNodeIds?.add(target.id)
        } else {
          if (st === 'done') target.data.error = undefined
          activeSubNodeIds?.delete(target.id)
          bgRunningNodeIds.delete(target.id)
        }
      }
      continue
    }

    if (p.key === '__NODE_LOG__') {
      target.data.previewText = p.value
      continue
    }

    if (p.key === '__NODE_ERROR__') {
      target.data.state = 'error'
      target.data.error = p.value
      activeSubNodeIds?.delete(target.id)
      bgRunningNodeIds.delete(target.id)
      continue
    }

    if (p.key === '__PREVIEW_TEXT__') {
      target.data.previewText = p.value
      target.data.outputs = {
        ...(target.data.outputs ?? {}),
        JSON: p.value,
        OUT: p.value,
        TEXT: p.value,
      }
      target.data.state = 'done'
      graph.dirty = true
      continue
    }

    if (target.data.locked === true) continue
    if (p.key === 'visualConfig') {
      if (isVisualConfigLocked(target.data.widgets?.visualConfig)) continue
      syncConnectedVisualConfig(graph, p.nodeId, p.value)
      continue
    }
    graph.updateWidget(p.nodeId, p.key, p.value)
  }
}

/** 订阅后端常驻实时事件流（接收后台子任务的状态、日志、聊天记录推送） */
export function useLivePatchEvents(): void {
  const graph = useGraphStore()
  const settings = useSettingsStore()
  let es: EventSource | null = null

  const close = () => {
    if (es) {
      es.close()
      es = null
    }
  }

  const connect = (baseUrl: string) => {
    close()
    if (!baseUrl) return
    try {
      es = new EventSource(`${baseUrl}/api/agent/live-events`)
      es.onmessage = (ev) => {
        if (!ev.data) return
        try {
          const parsed = JSON.parse(ev.data) as {
            type?: string
            patches?: LiveWidgetPatch[]
          }
          if (parsed?.type === 'widget-sync' && Array.isArray(parsed.patches)) {
            applyNodeWidgetPatches(graph, parsed.patches)
          }
        } catch {
          /* ignore malformed event */
        }
      }
    } catch {
      /* ignore */
    }
  }

  watch(
    () => settings.normalizedUrl,
    (url) => connect(url),
    { immediate: true },
  )

  onBeforeUnmount(close)
}
