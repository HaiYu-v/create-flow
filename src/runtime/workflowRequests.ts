import type { ExecutionPlan, TaskProgressEvent } from '@/types/plan'
import { cleanBaseUrl } from '@/services/http'
import { executeCapability } from './nodeExecutor'
import { executeWorkflow } from './workflowRuntime'
import { isDynamicNode } from '@/data/nodeDefs'

export interface WorkflowRequest {
  id: string
  controller: AbortController
  report: (event: Omit<TaskProgressEvent, 'runId'>, plan?: ExecutionPlan) => void
}

export async function handleWorkflowRequest(
  baseUrl: string,
  id: string,
  runProject: (projectId: string, request: WorkflowRequest) => Promise<void>,
) {
  const root = cleanBaseUrl(baseUrl) + '/api/workflow-requests/' + encodeURIComponent(id)
  const claim = await fetch(root + '/claim', { method: 'POST', signal: AbortSignal.timeout(10000) })
  if (claim.status === 409) return
  if (!claim.ok) throw new Error('领取工作流失败')
  const { projectId, plan } = await claim.json() as { projectId?: string; plan: ExecutionPlan }
  const controller = new AbortController()
  const { signal } = controller
  let writes = Promise.resolve()
  async function send(body: string) {
    const res = await fetch(root + '/report', {
      method: 'POST', body, headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) controller.abort()
  }
  function report(event: Omit<TaskProgressEvent, 'runId'>, snapshot?: ExecutionPlan) {
    const body = JSON.stringify({ event: { ...event, runId: id }, plan: snapshot })
    writes = writes.then(() => send(body)).catch(() => controller.abort())
  }
  const timer = setInterval(() => void send('{}').catch(() => controller.abort()), 3000)
  try {
    if (projectId) {
      await runProject(projectId, { id, controller, report })
    } else {
      // 外部直接提交的计划使用独立上下文，不覆盖当前画布。
      await executeWorkflow(plan, signal, {
        async execute(step, input) {
          report({ type: 'step', nodeId: step.id, state: 'running' })
          const result = await executeCapability(step, input.values, {
            baseUrl, workflowName: plan.name, signal, parentRunId: id,
            started() {},
            update(event) {
              if (event.state === 'waiting') report({ type: 'step', nodeId: step.id, state: 'waiting' })
            },
          })
          report({ type: 'step', nodeId: step.id, state: 'done', progress: 100, ...result })
          if (!isDynamicNode(step.type)) return result
        },
        skip(step, message) { report({ type: 'step', nodeId: step.id, state: 'done', progress: 100, message }) },
        failure(step, error) { report({ type: 'step', nodeId: step.id, state: 'error', message: error.message }) },
        progress(overallProgress) { report({ type: 'progress', overallProgress }) },
      })
    }
    signal.throwIfAborted()
    report({ type: 'done', overallProgress: 100 })
  } catch (error) {
    report({ type: signal.aborted ? 'cancelled' : 'error', message: error instanceof Error ? error.message : String(error) })
  } finally {
    clearInterval(timer)
    await writes
  }
}
