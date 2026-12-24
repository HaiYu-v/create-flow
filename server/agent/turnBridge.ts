import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

interface TurnChannel {
  nodeId: string
  signal: AbortSignal
  send: (event: Record<string, unknown>) => void
}

const channel = new AsyncLocalStorage<TurnChannel>()
const pending = new Map<string, (resume: boolean) => void>()

export function withTurnChannel<T>(context: TurnChannel | undefined, run: () => T) {
  return context ? channel.run(context, run) : run()
}

export function resolveTurn(token: string, resume: boolean) {
  const finish = pending.get(token)
  if (!finish) return false
  finish(resume)
  return true
}

// 每轮模型与工具执行结束后，客户端决定是否发出下一轮。嵌套的独立子任务沿用自身的会话。
export function turnChannel(nodeId?: string) {
  const context = channel.getStore()
  if (!context || context.nodeId !== nodeId) return
  return (turn: number, tools: string[], stopTools: string[], signal?: AbortSignal) => {
    const token = randomUUID()
    const aborted = signal ? AbortSignal.any([context.signal, signal]) : context.signal
    aborted.throwIfAborted()
    return new Promise<boolean>((resolve, reject) => {
      function cleanup() {
        clearTimeout(timeout)
        pending.delete(token)
        aborted.removeEventListener('abort', abort)
      }
      function abort() {
        cleanup()
        reject(aborted.reason)
      }
      const timeout = setTimeout(() => {
        cleanup()
        reject(new Error('等待客户端继续执行超时'))
      }, 30000)
      pending.set(token, (resume) => {
        cleanup()
        resolve(resume)
      })
      aborted.addEventListener('abort', abort, { once: true })
      context.send({ type: 'turn', token, turn, tools, stopTools })
    })
  }
}
