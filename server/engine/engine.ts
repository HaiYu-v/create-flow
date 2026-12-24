import { validateTypedOutputs } from '../../src/utils/validateNodeOutputs'
import { randomUUID } from 'node:crypto'
import type { ExecutionPlan, NodeJobRequest, NodeRuntimeState, PlanStep, TaskProgressEvent } from '../../src/types/plan'
import type { Database } from '../storage/db'
import { cleanupExpiredRuns } from '../storage/artifactStore'
import { runWithNodeDirScope } from '../storage/mediaCache'
import { runAutoExecutor } from './executors/index'

export type RunStatus = 'running' | 'waiting' | 'done' | 'error' | 'cancelled'

export interface StepRuntime {
  step: PlanStep
  state: 'pending' | 'waiting' | 'running' | 'done' | 'error'
  skipped?: boolean
  progress: number
  assignee?: string
  resolvedInputs: Record<string, string>
  outputs: Record<string, string>
  inactivePorts?: Set<string>
  previewUrl?: string
  previewText?: string
  error?: string
  startedAt?: number
  finishedAt?: number
}

export interface RunRecord {
  id: string
  plan: ExecutionPlan
  status: RunStatus
  createdAt: number
  finishedAt?: number
  stepOrder: string[]
  steps: Map<string, StepRuntime>
  events: TaskProgressEvent[]
  listeners: Set<(event: TaskProgressEvent) => void>
  sequence: number
  controller: AbortController
  parentRunId?: string
  request?: { projectId?: string; claimed: boolean; expires: NodeJS.Timeout }
}

export interface PendingStepInfo {
  runId: string
  workflowName: string
  stepId: string
  type: PlanStep['type']
  title: string
  params: PlanStep['params']
  inputs: Record<string, string>
}

export class WorkflowEngine {
  private static readonly MAX_FINISHED_RUNS_IN_MEMORY = 3
  private readonly runs = new Map<string, RunRecord>()

  constructor(private readonly db: Database) {}

  /**
   * 淘汰已完成且无活跃 SSE 订阅者的历史运行内存对象（完整结果早已落盘 SQLite，listRuns/getRun 会自动回退查库）。
   */
  private pruneFinishedRuns() {
    const now = Date.now()
    const finished: RunRecord[] = []
    for (const run of this.runs.values()) {
      if (run.status === 'done' || run.status === 'error' || run.status === 'cancelled') {
        finished.push(run)
      }
    }
    if (finished.length <= WorkflowEngine.MAX_FINISHED_RUNS_IN_MEMORY) return
    finished.sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt))
    let kept = 0
    for (const run of finished) {
      const ageMs = now - (run.finishedAt ?? run.createdAt)
      if (kept < WorkflowEngine.MAX_FINISHED_RUNS_IN_MEMORY || (run.listeners.size > 0 && ageMs < 30_000)) {
        kept += 1
        continue
      }
      run.events.length = 0
      run.listeners.clear()
      this.runs.delete(run.id)
    }
  }

  private persistRun(run: RunRecord) {
    this.db.upsertRun(
      run.id,
      run.plan.name,
      JSON.stringify(run.plan),
      run.status,
      this.computeProgress(run),
      run.createdAt,
      run.finishedAt,
    )
    run.stepOrder.forEach((stepId, idx) => {
      const s = run.steps.get(stepId)
      if (!s) return
      this.db.upsertStep(
        run.id,
        s.step.id,
        idx,
        s.step.type,
        s.step.title,
        s.step.executor ?? 'auto',
        s.state,
        s.progress,
        s.assignee,
        s.resolvedInputs,
        s.outputs,
        s.error,
      )
    })
  }

  submitNode({ workflowName, step, inputs, jobId, parentRunId }: NodeJobRequest) {
    const id = jobId && /^job-[a-f0-9-]{36}$/.test(jobId) ? jobId : 'job-' + randomUUID()
    if (this.getRun(id)) return { taskId: id, status: 'running' }
    if (parentRunId && !this.runs.get(parentRunId)?.request?.claimed) throw new Error('工作流已结束')
    const jobStep = { ...step, locked: false, cachedOutputs: undefined }
    const run = this.createRun(id, { version: 1, name: workflowName, steps: [jobStep] })
    run.parentRunId = parentRunId
    const runtime = run.steps.get(step.id)!
    runtime.resolvedInputs = inputs
    queueMicrotask(() => {
      if (run.status !== 'running') return
      if (step.executor === 'agent') {
        this.markWaiting(run, runtime, '等待外部 Agent 认领')
        this.checkCompletion(run)
        this.persistRun(run)
      } else {
        void this.executeAutoStep(run, runtime)
      }
    })
    return { taskId: id, status: 'running' }
  }

  // 外部发来的整图请求只做转交、认领与状态记录。依赖顺序由画布确定。
  requestWorkflow(plan: ExecutionPlan, projectId?: string) {
    const id = 'run-' + randomUUID()
    const run = this.createRun(id, plan)
    const expires = setTimeout(() => this.cancel(id), 60000)
    expires.unref()
    run.request = { projectId, claimed: false, expires }
    return { taskId: id, status: 'queued' }
  }

  pendingRequests() {
    return [...this.runs.values()].filter((run) => run.request && !run.request.claimed).map((run) => run.id)
  }

  claimWorkflow(id: string) {
    const run = this.runs.get(id)
    if (!run?.request || run.request.claimed) return
    run.request.claimed = true
    run.request.expires.refresh()
    return { projectId: run.request.projectId, plan: run.plan }
  }

  reportWorkflow(id: string, event?: TaskProgressEvent, plan?: ExecutionPlan) {
    const run = this.runs.get(id)
    if (!run?.request?.claimed) return false
    run.request.expires.refresh()
    if (plan) {
      run.plan = plan
      run.stepOrder = plan.steps.map((step) => step.id)
      run.steps = new Map<string, StepRuntime>(plan.steps.map((step) => [step.id, {
        step, state: 'pending', progress: 0, resolvedInputs: {}, outputs: {},
      }]))
    }
    if (!event) return true
    if (event.type === 'cancelled') return this.cancel(id)
    const target = event.nodeId && run.steps.get(event.nodeId)
    if (target) {
      if (event.state && event.state !== 'idle' && event.state !== 'queued') target.state = event.state
      if (event.progress !== undefined) target.progress = event.progress
      if (event.outputs) target.outputs = event.outputs
      if (event.state === 'error') target.error = event.message
    }
    if (event.type === 'done' || event.type === 'error') {
      clearTimeout(run.request.expires)
      run.request = undefined
      run.status = event.type
      run.finishedAt = Date.now()
    }
    this.emit(run, { ...event, runId: id })
    this.persistRun(run)
    this.pruneFinishedRuns()
    return true
  }

  private createRun(id: string, plan: ExecutionPlan): RunRecord {
    const steps = new Map<string, StepRuntime>()
    const stepOrder: string[] = []

    for (const step of plan.steps) {
      stepOrder.push(step.id)
      steps.set(step.id, {
        step,
        state: 'pending',
        progress: 0,
        resolvedInputs: {},
        outputs: {},
      })
    }

    const run: RunRecord = {
      id,
      plan,
      status: 'running',
      createdAt: Date.now(),
      stepOrder,
      steps,
      events: [],
      sequence: 0,
      controller: new AbortController(),
      listeners: new Set(),
    }

    this.runs.set(id, run)
    this.pruneFinishedRuns()
    // 顺手清理过期的历史运行临时目录（保护当前活跃运行）
    const activeRunIds = new Set<string>()
    for (const [rId, r] of this.runs.entries()) {
      if (r.status === 'running' || r.status === 'waiting') activeRunIds.add(rId)
    }
    cleanupExpiredRuns({ activeRunIds })
    this.emit(run, {
      type: 'started',
      runId: id,
      overallProgress: 0,
      level: 'info',
      message: `工作流「${plan.name}」已启动 · ${plan.steps.length} 个节点`,
    })
    this.persistRun(run)

    return run
  }

  hasLiveRun(runId: string) {
    return this.runs.has(runId)
  }

  subscribe(runId: string, listener: (event: TaskProgressEvent) => void): () => void {
    const run = this.runs.get(runId)
    if (!run) return () => undefined

    for (const past of run.events) {
      listener(past)
    }

    run.listeners.add(listener)
    return () => {
      run.listeners.delete(listener)
      this.pruneFinishedRuns()
    }
  }

  cancel(runId: string): boolean {
    const run = this.runs.get(runId)
    if (!run || run.status === 'done' || run.status === 'error' || run.status === 'cancelled') {
      return false
    }
    if (run.request) {
      clearTimeout(run.request.expires)
      run.request = undefined
      for (const job of this.runs.values()) {
        if (job.parentRunId === runId) this.cancel(job.id)
      }
    }
    run.status = 'cancelled'
    run.controller.abort()
    run.finishedAt = Date.now()
    this.emit(run, {
      type: 'cancelled',
      runId,
      level: 'warn',
      message: '工作流已取消',
    })
    this.persistRun(run)
    this.pruneFinishedRuns()
    return true
  }

  listRuns() {
    const active = Array.from(this.runs.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((run) => this.serializeRun(run))

    const seen = new Set(active.map((r) => r.runId))
    const past = this.db.loadRecentRuns(50).filter((r) => !seen.has(String(r.runId)))
    return [...active, ...past]
  }

  getRun(runId: string) {
    const run = this.runs.get(runId)
    if (run) return this.serializeRun(run)
    return this.db.loadRecentRuns(1, runId)[0] ?? null
  }

  listPendingSteps(runId?: string): PendingStepInfo[] {
    const result: PendingStepInfo[] = []
    for (const run of this.runs.values()) {
      if (run.request || (runId && run.id !== runId && run.parentRunId !== runId)) continue
      if (run.status === 'cancelled' || run.status === 'error' || run.status === 'done') continue
      for (const stepId of run.stepOrder) {
        const runtime = run.steps.get(stepId)
        if (!runtime || runtime.state !== 'waiting') continue
        result.push({
          runId: run.id,
          workflowName: run.plan.name,
          stepId: runtime.step.id,
          type: runtime.step.type,
          title: runtime.step.title,
          params: runtime.step.params,
          inputs: { ...runtime.resolvedInputs },
        })
      }
    }
    return result
  }

  claimStep(runId: string, stepId: string, agentName: string) {
    const { run, runtime } = this.requireStep(runId, stepId)
    if (runtime.state !== 'waiting') {
      throw new Error(`节点 ${stepId} 当前状态为 ${runtime.state}，无法认领（需为 waiting）`)
    }

    runtime.state = 'running'
    runtime.assignee = agentName.trim() || 'external-agent'
    runtime.startedAt = Date.now()
    runtime.progress = 5
    run.status = 'running'

    this.emit(run, {
      type: 'step',
      runId: run.id,
      nodeId: stepId,
      state: 'running',
      progress: runtime.progress,
      overallProgress: this.computeProgress(run),
      assignee: runtime.assignee,
      level: 'run',
      message: `Agent「${runtime.assignee}」已认领节点「${runtime.step.title}」`,
    })
    this.persistRun(run)

    return {
      runId: run.id,
      stepId,
      assignee: runtime.assignee,
      type: runtime.step.type,
      title: runtime.step.title,
      params: runtime.step.params,
      inputs: { ...runtime.resolvedInputs },
    }
  }

  reportProgress(runId: string, stepId: string, progress: number, message?: string) {
    const { run, runtime } = this.requireStep(runId, stepId)
    if (runtime.state !== 'running') {
      throw new Error(`节点 ${stepId} 当前状态为 ${runtime.state}，请先认领后再上报进度`)
    }

    runtime.progress = Math.max(0, Math.min(100, Math.round(progress)))
    this.emit(run, {
      type: 'progress',
      runId: run.id,
      nodeId: stepId,
      state: 'running',
      progress: runtime.progress,
      overallProgress: this.computeProgress(run),
      assignee: runtime.assignee,
      level: 'info',
      message: message ? `[${runtime.assignee ?? 'Agent'}] ${message}` : undefined,
    })
    this.persistRun(run)
    return { ok: true, progress: runtime.progress }
  }

  completeStep(
    runId: string,
    stepId: string,
    outputs: Record<string, string>,
    message?: string,
    inactivePorts?: string[],
  ) {
    const { run, runtime } = this.requireStep(runId, stepId)
    if (runtime.state !== 'running' && runtime.state !== 'waiting') {
      throw new Error(`节点 ${stepId} 当前状态为 ${runtime.state}，无法提交结果`)
    }

    const normalized = this.normalizeOutputs(runtime.step, outputs)
    validateTypedOutputs(runtime.step.title, normalized)
    runtime.outputs = normalized
    for (const port of inactivePorts ?? []) delete normalized[port]
    runtime.inactivePorts = inactivePorts?.length ? new Set(inactivePorts) : undefined
    runtime.previewUrl = normalized.IMAGE
    runtime.previewText = normalized.TEXT
    runtime.state = 'done'
    runtime.progress = 100
    runtime.finishedAt = Date.now()

    this.emit(run, {
      type: 'step',
      runId: run.id,
      nodeId: stepId,
      state: 'done',
      progress: 100,
      overallProgress: this.computeProgress(run),
      assignee: runtime.assignee,
      outputs: normalized,
      inactivePorts,
      previewUrl: runtime.previewUrl,
      previewText: runtime.previewText,
      level: 'ok',
      message:
        message ??
        `✓ ${runtime.step.title}${runtime.assignee ? `（由 ${runtime.assignee} 完成）` : ''}`,
    })
    this.checkCompletion(run)
    this.persistRun(run)
    return {
      ok: true,
      runId: run.id,
      stepId,
      runStatus: run.status,
      outputs: normalized,
    }
  }

  failStep(runId: string, stepId: string, error: string) {
    const { run, runtime } = this.requireStep(runId, stepId)
    runtime.state = 'error'
    runtime.error = error
    runtime.finishedAt = Date.now()
    run.status = 'error'
    run.finishedAt = Date.now()

    this.emit(run, {
      type: 'step',
      runId: run.id,
      nodeId: stepId,
      state: 'error',
      progress: runtime.progress,
      assignee: runtime.assignee,
      level: 'error',
      message: `✗ ${runtime.step.title} 失败：${error}`,
    })
    this.emit(run, {
      type: 'error',
      runId: run.id,
      nodeId: stepId,
      level: 'error',
      message: error,
    })
    this.persistRun(run)
    this.pruneFinishedRuns()

    return { ok: true, runId: run.id, stepId }
  }

  private requireStep(runId: string, stepId: string) {
    let run = this.runs.get(runId)
    if (run?.request) {
      run = [...this.runs.values()].find((job) => job.parentRunId === runId && job.steps.has(stepId) && !job.finishedAt)
    }
    if (!run) throw new Error(`找不到运行记录 ${runId}`)
    if (run.finishedAt) throw new Error(`运行记录 ${runId} 已结束`)
    const runtime = run.steps.get(stepId)
    if (!runtime) throw new Error(`运行记录 ${runId} 中找不到节点 ${stepId}`)
    return { run, runtime }
  }

  private normalizeOutputs(step: PlanStep, raw: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw)) {
      // 人工审核完成后沿用画布上的分支端口 ID，保证后续手动输出也能找到值。
      const port = step.type === 'judge' && k.startsWith('qj-branch-') ? k : k.toUpperCase()
      out[port] = String(v)
    }
    if (!out.IMAGE && step.type === 'text-to-image' && typeof raw.url === 'string') {
      out.IMAGE = raw.url
    }
    return out
  }

  private async executeAutoStep(run: RunRecord, runtime: StepRuntime): Promise<void> {
    if (run.status === 'cancelled' || run.status === 'error') return

    runtime.state = 'running'
    runtime.startedAt = Date.now()
    runtime.progress = 15
    this.emit(run, {
      type: 'step',
      runId: run.id,
      nodeId: runtime.step.id,
      state: 'running',
      progress: 15,
      overallProgress: this.computeProgress(run),
      level: 'run',
      message: `▶ ${runtime.step.title}`,
    })
    this.persistRun(run)

    try {
      const result = await runWithNodeDirScope(
        {
          workflowName: String(runtime.step.params?.__workflowName || run.plan.name || '默认工作流'),
          componentName: runtime.step.title || runtime.step.id || 'node',
          componentId: runtime.step.id || 'node',
          signal: run.controller.signal,
          runId: run.id,
        },
        () =>
          runAutoExecutor(
            runtime.step,
            runtime.resolvedInputs,
            run.id,
            (fullText) => {
              if ((run.status as string) === 'cancelled') return
              runtime.previewText = fullText
              runtime.progress = Math.min(95, Math.max(runtime.progress, 25))
              this.emit(run, {
                type: 'progress',
                runId: run.id,
                nodeId: runtime.step.id,
                state: 'running',
                progress: runtime.progress,
                overallProgress: this.computeProgress(run),
                previewText: fullText,
              })
            },
            (partialOutputs) => {
              if ((run.status as string) === 'cancelled') return
              runtime.outputs = { ...runtime.outputs, ...partialOutputs }
              this.emit(run, {
                type: 'progress',
                runId: run.id,
                nodeId: runtime.step.id,
                state: 'running',
                progress: Math.min(95, Math.max(runtime.progress, 50)),
                overallProgress: this.computeProgress(run),
                outputs: partialOutputs,
              })
            },
          ),
      )
      if ((run.status as string) === 'cancelled') return

      if (result.waitForHuman) {
        runtime.outputs = result.outputs ?? {}
        runtime.previewText = result.previewText
        this.markWaiting(
          run,
          runtime,
          result.reason ?? `节点「${runtime.step.title}」正在等待人工审核`,
          runtime.outputs,
          result.previewText,
        )
        this.checkCompletion(run)
        this.persistRun(run)
        return
      }

      if (!result.handled) {
        this.markWaiting(run, runtime, result.reason ?? `节点「${runtime.step.title}」等待外部 Agent 认领`)
        this.checkCompletion(run)
        this.persistRun(run)
        return
      }

      const outputs = result.outputs ?? {}
      validateTypedOutputs(runtime.step.title, outputs)
      for (const port of result.inactivePorts ?? []) delete outputs[port]
      runtime.outputs = outputs
      runtime.inactivePorts = result.inactivePorts?.length ? new Set(result.inactivePorts) : undefined
      runtime.previewUrl = result.previewUrl
      runtime.previewText = result.previewText
      runtime.state = 'done'
      runtime.progress = 100
      runtime.finishedAt = Date.now()

      this.emit(run, {
        type: 'step',
        runId: run.id,
        nodeId: runtime.step.id,
        state: 'done',
        progress: 100,
        overallProgress: this.computeProgress(run),
        outputs: runtime.outputs,
        inactivePorts: result.inactivePorts,
        previewUrl: runtime.previewUrl,
        previewText: runtime.previewText,
        level: 'ok',
        message: result.logMessage
          ? `✓ ${runtime.step.title} · ${result.logMessage}`
          : `✓ ${runtime.step.title}`,
      })
      this.checkCompletion(run)
      this.persistRun(run)
    } catch (error) {
      if ((run.status as string) !== 'cancelled') {
        this.failStep(run.id, runtime.step.id, error instanceof Error ? error.message : String(error))
      }
    }
  }

  private markWaiting(
    run: RunRecord,
    runtime: StepRuntime,
    message: string,
    outputs?: Record<string, string>,
    previewText?: string,
  ) {
    runtime.state = 'waiting'
    runtime.progress = 0
    this.emit(run, {
      type: 'step',
      runId: run.id,
      nodeId: runtime.step.id,
      state: 'waiting',
      progress: 0,
      overallProgress: this.computeProgress(run),
      outputs,
      previewText,
      level: 'warn',
      message,
    })
  }

  private checkCompletion(run: RunRecord) {
    if (run.status === 'cancelled' || run.status === 'error' || run.status === 'done') return

    const allSteps = Array.from(run.steps.values())
    if (allSteps.every((s) => s.state === 'done')) {
      run.status = 'done'
      run.finishedAt = Date.now()
      this.emit(run, {
        type: 'done',
        runId: run.id,
        overallProgress: 100,
        level: 'ok',
        message: `工作流「${run.plan.name}」全部完成`,
      })
      this.pruneFinishedRuns()
      return
    }

    const hasRunning = allSteps.some((s) => s.state === 'running')
    const hasWaiting = allSteps.some((s) => s.state === 'waiting')
    if (!hasRunning && hasWaiting) {
      run.status = 'waiting'
    }
  }

  private computeProgress(run: RunRecord): number {
    if (run.status === 'done') return 100
    const steps = Array.from(run.steps.values())
    if (steps.length === 0) return 100
    const sum = steps.reduce((acc, item) => acc + item.progress, 0)
    return Math.round(sum / steps.length)
  }

  private emit(run: RunRecord, event: TaskProgressEvent) {
    event.sequence = ++run.sequence
    run.events.push(event)
    if (run.events.length > 500) run.events.shift()
    for (const listener of run.listeners) {
      try {
        listener(event)
      } catch {
        /* ignore subscriber errors */
      }
    }
  }

  private serializeRun(run: RunRecord) {
    return {
      runId: run.id,
      workflowName: run.plan.name,
      sequence: run.sequence,
      status: run.status,
      progress: this.computeProgress(run),
      createdAt: run.createdAt,
      finishedAt: run.finishedAt,
      steps: run.stepOrder.map((id) => {
        const s = run.steps.get(id)!
        return {
          stepId: s.step.id,
          type: s.step.type,
          title: s.step.title,
          executor: s.step.executor ?? 'auto',
          state: s.state as NodeRuntimeState | 'pending',
          progress: s.progress,
          assignee: s.assignee,
          inputs: s.resolvedInputs,
          outputs: s.outputs,
          inactivePorts: s.inactivePorts ? [...s.inactivePorts] : undefined,
          previewText: s.previewText,
          previewUrl: s.previewUrl,
          error: s.error,
        }
      }),
    }
  }
}
