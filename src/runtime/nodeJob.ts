import { cancelRun, subscribeRunEvents } from '@/services/workflowApi'
import { cleanBaseUrl } from '@/services/http'
import type { NodeJobRequest, SubmitResult, TaskProgressEvent } from '@/types/plan'

export interface NodeResult {
  outputs: Record<string, string>
  inactivePorts?: string[]
  previewUrl?: string
  previewText?: string
}

export interface JobCallbacks {
  parentRunId?: string
  signal: AbortSignal
  started: (id: string, index?: number) => void
  update: (event: TaskProgressEvent) => void
}

export async function startNodeJob(baseUrl: string, request: NodeJobRequest, callbacks: JobCallbacks) {
  callbacks.signal.throwIfAborted()
  const jobId = 'job-' + (globalThis.crypto?.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) => byte.toString(16).padStart(2, '0')).join(''))
  callbacks.started(jobId)
  let response: Response
  try {
    response = await fetch(cleanBaseUrl(baseUrl) + '/api/node-jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...request, jobId }),
      signal: AbortSignal.timeout(30000),
    })
  } catch {
    // 可能已受理但回执丢失，按客户端生成的编号查原任务。
    return followNodeJob(baseUrl, jobId, callbacks, true)
  }
  if (!response.ok) throw new Error(await response.text() || '启动本机任务失败')
  const { taskId } = await response.json() as SubmitResult
  return followNodeJob(baseUrl, taskId, callbacks)
}

interface StoredJob {
  live: boolean
  status: string
  sequence?: number
  steps: Array<NodeResult & { stepId: string; error?: string; state: TaskProgressEvent['state']; progress: number; assignee?: string }>
}

// 为对话、工作区事件和取消请求预留连接，超过并发订阅数后通过快照跟进。
let subscriptions = 0
const maxSubscriptions = 2

// 只重连现有任务，禁止因断线重复提交有副作用的节点。
export function followNodeJob(baseUrl: string, jobId: string, callbacks: JobCallbacks, resume = false) {
  return new Promise<NodeResult>((resolve, reject) => {
    const { signal, update } = callbacks
    let closed = false
    let sequence = 0
    let checking = false
    let missing = 0
    let unsubscribe: (() => void) | undefined
    let retry: ReturnType<typeof setTimeout> | undefined

    function finish(result?: NodeResult, error?: unknown) {
      if (closed) return
      closed = true
      clearTimeout(retry)
      unsubscribe?.()
      signal.removeEventListener('abort', abort)
      if (result) resolve(result)
      else reject(error ?? new Error('本机任务已停止'))
    }

    function abort() {
      if (signal.reason !== 'detach') void cancelRun(baseUrl, jobId)
      finish(undefined, signal.reason)
    }

    function receive(event: TaskProgressEvent) {
      if (closed || event.runId !== jobId) return
      if (event.sequence && event.sequence <= sequence) return
      if (event.sequence) sequence = event.sequence
      if (event.type === 'error' || event.state === 'error' || event.type === 'cancelled') {
        finish(undefined, new Error(event.message || '执行失败'))
      } else if (event.state === 'done') {
        finish({
          outputs: event.outputs ?? {},
          inactivePorts: event.inactivePorts,
          previewText: event.previewText,
          previewUrl: event.previewUrl,
        })
      } else if (event.type === 'done') {
        void reconcile()
      } else if (event.nodeId) {
        try {
          update(event)
        } catch (error) {
          void cancelRun(baseUrl, jobId)
          finish(undefined, error)
        }
      }
    }

    async function reconcile() {
      if (closed || checking) return
      checking = true
      try {
        const response = await fetch(cleanBaseUrl(baseUrl) + '/api/runs/' + encodeURIComponent(jobId), {
          signal: AbortSignal.timeout(5000),
        })
        if (response.status === 404 && ++missing >= 3) {
          return finish(undefined, new Error('找不到原任务，请重新触发'))
        }
        if (!response.ok) throw new Error('本机服务连接中断')
        const job = await response.json() as StoredJob
        if (closed) return
        const step = job.steps[0]
        if (job.status === 'done' && step?.state === 'done') return finish({ ...step, previewText: step.previewText ?? step.outputs.TEXT, previewUrl: step.previewUrl ?? step.outputs.IMAGE })
        if (job.status === 'error' || job.status === 'cancelled' || !job.live) {
          return finish(undefined, new Error(step?.error || '本机任务已中断，请重新触发'))
        }
        if (step && job.sequence && job.sequence > sequence) {
          receive({
            type: 'step', runId: jobId, nodeId: step.stepId, sequence: job.sequence,
            state: step.state, progress: step.progress, assignee: step.assignee, outputs: step.outputs,
            previewText: step.previewText, previewUrl: step.previewUrl,
          })
        }
        if (!closed && !unsubscribe) subscribe()
      } catch {
        if (!closed) retry = setTimeout(reconcile, 2000)
      } finally {
        checking = false
      }
    }

    function subscribe() {
      if (subscriptions >= maxSubscriptions) {
        retry = setTimeout(reconcile, 1000)
        return
      }
      const close = subscribeRunEvents(baseUrl, jobId, receive, () => {
        unsubscribe?.()
        unsubscribe = undefined
        if (!closed) retry = setTimeout(reconcile, 1000)
      })
      subscriptions++
      unsubscribe = () => {
        subscriptions--
        close()
      }
    }

    if (signal.aborted) return abort()
    signal.addEventListener('abort', abort, { once: true })
    if (resume) void reconcile()
    else subscribe()
  })
}
