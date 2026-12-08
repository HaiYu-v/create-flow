import type { IncomingMessage, ServerResponse } from 'node:http'

export interface LiveWidgetPatch {
  nodeId: string
  key: string
  value: string
}

const clients = new Set<ServerResponse>()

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
