import type { IncomingMessage, ServerResponse } from 'node:http'

export interface LiveWidgetPatch {
  nodeId: string
  key: string
  value: string
}

const clients = new Set<ServerResponse>()
/** 按节点 ID 维护当前后端正在运行的子任务/后台任务引用计数，避免多任务并发时提前熄灭运行光圈 */
const activeRunningCounts = new Map<string, number>()

function buildActiveRunningSnapshot(): LiveWidgetPatch[] {
  const patches: LiveWidgetPatch[] = []
  for (const [nodeId, count] of activeRunningCounts.entries()) {
    if (count > 0) {
      patches.push(
        { nodeId, key: '__BG_RUNNING__', value: '1' },
        { nodeId, key: '__NODE_STATE__', value: 'running' },
      )
    }
  }
  return patches
}

/** 标记某个节点开始执行一个子任务（支持同节点多任务并发引用计数） */
export function markNodeTaskRunning(nodeId: string): void {
  if (!nodeId) return
  const next = (activeRunningCounts.get(nodeId) ?? 0) + 1
  activeRunningCounts.set(nodeId, next)
  broadcastLivePatches([
    { nodeId, key: '__BG_RUNNING__', value: '1' },
    { nodeId, key: '__NODE_STATE__', value: 'running' },
  ])
}

/** 标记某个节点结束一个子任务；仅当该节点所有并发任务都结束时才关闭运行光圈 */
export function unmarkNodeTaskRunning(
  nodeId: string,
  outcome: 'done' | 'error',
  errorMsg?: string,
): void {
  if (!nodeId) return
  const prev = activeRunningCounts.get(nodeId) ?? 0
  const next = Math.max(0, prev - 1)
  if (next > 0) {
    activeRunningCounts.set(nodeId, next)
    broadcastLivePatches([
      { nodeId, key: '__BG_RUNNING__', value: '1' },
      { nodeId, key: '__NODE_STATE__', value: 'running' },
    ])
    return
  }
  activeRunningCounts.delete(nodeId)
  if (outcome === 'error') {
    broadcastLivePatches([
      { nodeId, key: '__BG_RUNNING__', value: '0' },
      { nodeId, key: '__NODE_ERROR__', value: errorMsg || '执行失败' },
    ])
  } else {
    broadcastLivePatches([
      { nodeId, key: '__BG_RUNNING__', value: '0' },
      { nodeId, key: '__NODE_STATE__', value: 'done' },
    ])
  }
}

export function isNodeTaskRunning(nodeId: string): boolean {
  return (activeRunningCounts.get(nodeId) ?? 0) > 0
}

/** 前端画布常驻订阅的 SSE 通道：接收后台子任务的状态、日志、聊天记录等实时补丁 */
export function subscribeLiveEvents(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'Access-Control-Allow-Origin': '*',
  })
  res.write(': connected\n\n')
  clients.add(res)

  // 新连接建立时立即同步当前所有仍在运行中的节点状态，避免刷新/重连后丢失运行光圈
  const snapshot = buildActiveRunningSnapshot()
  if (snapshot.length > 0) {
    try {
      res.write(`data: ${JSON.stringify({ type: 'widget-sync', patches: snapshot })}\n\n`)
    } catch {
      /* ignore */
    }
  }

  const keepAlive = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      clearInterval(keepAlive)
      clients.delete(res)
      return
    }
    try {
      res.write(': ping\n\n')
    } catch {
      clearInterval(keepAlive)
      clients.delete(res)
    }
  }, 25_000)

  const cleanup = () => {
    clearInterval(keepAlive)
    clients.delete(res)
  }
  req.on('close', cleanup)
  res.on('close', cleanup)
  res.on('error', cleanup)
}

/** 向所有在线画布客户端广播节点状态/组件补丁（用于后台子任务跨轮实时刷新 UI） */
export function broadcastLivePatches(patches: LiveWidgetPatch[]): void {
  if (!patches.length || clients.size === 0) return
  const frame = `data: ${JSON.stringify({ type: 'widget-sync', patches })}\n\n`
  for (const res of Array.from(clients)) {
    if (res.writableEnded || res.destroyed) {
      clients.delete(res)
      continue
    }
    try {
      res.write(frame)
    } catch {
      clients.delete(res)
    }
  }
}

export function emitLivePatch(nodeId: string, key: string, value: string): void {
  broadcastLivePatches([{ nodeId, key, value }])
}
