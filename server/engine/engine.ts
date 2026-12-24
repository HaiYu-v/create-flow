import { randomUUID } from 'node:crypto'
import type { ExecutionPlan, NodeRuntimeState, PlanStep, TaskProgressEvent } from '../../src/types/plan'
import type { Database } from '../storage/db'
import { cleanupExpiredRuns, findMissingOutputArtifacts } from '../storage/artifactStore'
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

/** Node types that need at least one upstream input to do meaningful work. */
const INPUT_DEPENDENT_TYPES = new Set<PlanStep['type']>([
  'text-to-image',
  'text-to-text',
  'text-to-audio',
  'image-to-text',
  'preview',
  'json-preview',
  'save-file',
])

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

  submit(plan: ExecutionPlan): { taskId: string; status: 'running' } {
    const id = `run-${randomUUID().slice(0, 8)}`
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

    queueMicrotask(() => {
      void this.schedule(run)
    })

    return { taskId: id, status: 'running' }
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
    run.status = 'cancelled'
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
    return this.db.loadRecentRuns(50).find((r) => r.runId === runId) ?? null
  }

  listPendingSteps(runId?: string): PendingStepInfo[] {
    const result: PendingStepInfo[] = []
    for (const run of this.runs.values()) {
      if (runId && run.id !== runId) continue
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
    runtime.outputs = normalized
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
      previewUrl: runtime.previewUrl,
      previewText: runtime.previewText,
      level: 'ok',
      message:
        message ??
        `✓ ${runtime.step.title}${runtime.assignee ? `（由 ${runtime.assignee} 完成）` : ''}`,
    })
    this.persistRun(run)

    void this.schedule(run)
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
    const run = this.runs.get(runId)
    if (!run) throw new Error(`找不到运行记录 ${runId}`)
    if (run.status === 'cancelled') throw new Error(`运行记录 ${runId} 已取消`)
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

  private async schedule(run: RunRecord): Promise<void> {
    if (run.status === 'cancelled' || run.status === 'error' || run.status === 'done') return

    const readySteps: StepRuntime[] = []
    for (const stepId of run.stepOrder) {
      const runtime = run.steps.get(stepId)
      if (!runtime || runtime.state !== 'pending') continue
      if (this.areDependenciesDone(run, runtime.step)) {
        try {
          runtime.resolvedInputs = this.resolveInputs(run, runtime.step)
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          this.failStep(run.id, runtime.step.id, message)
          return
        }
        readySteps.push(runtime)
      }
    }

    let completedSync = false
    for (const runtime of readySteps) {
      if (runtime.step.locked) {
        const cached = runtime.step.cachedOutputs ?? {}
        const missingRefs = findMissingOutputArtifacts(cached)
        if (missingRefs.length > 0 && runtime.step.snapshot) {
          this.failStep(run.id, runtime.step.id, '「' + runtime.step.title + '」的输出文件已失效，请重新输出')
          return
        }
        if (missingRefs.length > 0) {
          this.emit(run, {
            type: 'step',
            runId: run.id,
            nodeId: runtime.step.id,
            state: 'running',
            progress: 5,
            overallProgress: this.computeProgress(run),
            level: 'warn',
            message: `「${runtime.step.title}」缓存引用的文件已不存在，自动重新生成`,
          })
        } else {
          runtime.outputs = { ...cached }
          runtime.previewUrl = cached.IMAGE
          runtime.previewText = cached.TEXT
          runtime.state = 'done'
          runtime.progress = 100
          runtime.finishedAt = Date.now()
          completedSync = true
          this.emit(run, {
            type: 'step',
            runId: run.id,
            nodeId: runtime.step.id,
            state: 'done',
            progress: 100,
            overallProgress: this.computeProgress(run),
            outputs: runtime.outputs,
            previewUrl: runtime.previewUrl,
            previewText: runtime.previewText,
            level: 'info',
            message: `🔒 已锁定「${runtime.step.title}」，复用固定输出`,
          })
          continue
        }
      }

      if (this.shouldSkipStep(run, runtime.step)) {
        const inactiveBranch = Object.values(runtime.step.inputs).some(([srcId, srcPort]) =>
          this.isInputLinkInactive(run, srcId, srcPort),
        )
        runtime.skipped = true
        runtime.state = 'done'
        runtime.progress = 100
        runtime.finishedAt = Date.now()
        completedSync = true
        this.emit(run, {
          type: 'step',
          runId: run.id,
          nodeId: runtime.step.id,
          state: 'idle',
          progress: 0,
          overallProgress: this.computeProgress(run),
          level: 'warn',
          message: inactiveBranch
            ? `↷ 已跳过「${runtime.step.title}」（未命中分支条件）`
            : `↷ 已跳过「${runtime.step.title}」（无有效输入）`,
        })
        continue
      }

      // 依赖全部完成后冻结这一条输入。客户端确认上一条输出后再用这些值执行。
      if (runtime.step.deferInput) {
        const queuedSources: Record<string, Record<string, string>> = Object.create(null)
        for (const [key, [sourceId, port]] of Object.entries(runtime.step.inputs)) {
          const value = runtime.resolvedInputs[key]
          if (value === undefined) continue
          const source = queuedSources[sourceId] ??= Object.create(null)
          source[port] = value
        }
        runtime.state = 'done'
        runtime.progress = 100
        runtime.finishedAt = Date.now()
        completedSync = true
        this.emit(run, {
          type: 'step',
          runId: run.id,
          nodeId: runtime.step.id,
          queuedSources,
          overallProgress: this.computeProgress(run),
          message: '「' + runtime.step.title + '」已加入队列',
        })
        continue
      }

      if (runtime.step.executor === 'agent') {
        this.markWaiting(run, runtime, `节点「${runtime.step.title}」正在等待外部 Agent 通过 MCP 认领`)
      } else {
        void this.executeAutoStep(run, runtime)
      }
    }

    // If any steps completed synchronously (locked or skipped), re-check downstream readiness immediately.
    if (completedSync) {
      this.checkCompletion(run)
      this.persistRun(run)
      if (run.status === 'running') {
        await this.schedule(run)
      }
      return
    }

    this.checkCompletion(run)
    this.persistRun(run)
  }

  private isInputLinkInactive(run: RunRecord, srcId: string, srcPort: string): boolean {
    const upstream = run.steps.get(srcId)
    if (!upstream) return false
    if (upstream.skipped === true) return true
    if (!upstream.inactivePorts || upstream.inactivePorts.size === 0) return false
    return (
      upstream.inactivePorts.has(srcPort) ||
      upstream.inactivePorts.has(srcPort.toUpperCase())
    )
  }

  private shouldSkipStep(run: RunRecord, step: PlanStep): boolean {
    const inputLinks = Object.values(step.inputs)
    if (
      inputLinks.length > 0 &&
      inputLinks.every(([srcId, srcPort]) => this.isInputLinkInactive(run, srcId, srcPort))
    ) {
      return true
    }
    if (!INPUT_DEPENDENT_TYPES.has(step.type)) return false
    if (inputLinks.length === 0) return true
    return false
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
      // 仅纯文本生成节点（text-to-text）向「预览」流式透传正文；ReAct 等智能体节点的流式文本是执行日志，不同步到下游预览节点
      const downstreamPreviews =
        runtime.step.type === 'text-to-text'
          ? Array.from(run.steps.values()).filter(
              (candidate) =>
                (candidate.step.type === 'preview' || candidate.step.type === 'json-preview') &&
                !candidate.step.locked &&
                (candidate.step.inputs.in?.[0] === runtime.step.id ||
                  candidate.step.inputs.text?.[0] === runtime.step.id),
            )
          : []

      const result = await runWithNodeDirScope(
        {
          workflowName: String(runtime.step.params?.__workflowName || run.plan.name || '默认工作流'),
          componentName: runtime.step.title || runtime.step.id || 'node',
          componentId: runtime.step.id || 'node',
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
              for (const previewStep of downstreamPreviews) {
                previewStep.previewText = fullText
                this.emit(run, {
                  type: 'progress',
                  runId: run.id,
                  nodeId: previewStep.step.id,
                  state: 'running',
                  progress: runtime.progress,
                  previewText: fullText,
                })
              }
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
      this.validateTypedOutputs(runtime.step.title, outputs)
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
        previewUrl: runtime.previewUrl,
        previewText: runtime.previewText,
        level: 'ok',
        message: result.logMessage
          ? `✓ ${runtime.step.title} · ${result.logMessage}`
          : `✓ ${runtime.step.title}`,
      })
      this.persistRun(run)

      await this.schedule(run)
    } catch (error) {
      this.failStep(run.id, runtime.step.id, error instanceof Error ? error.message : String(error))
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

  private areDependenciesDone(run: RunRecord, step: PlanStep): boolean {
    for (const [sourceNodeId] of Object.values(step.inputs)) {
      const upstream = run.steps.get(sourceNodeId)
      if (!upstream || upstream.state !== 'done') return false
    }
    return true
  }

  private validateTypedOutputs(stepTitle: string, outputs: Record<string, string>) {
    const check = (port: 'VIDEO' | 'HTML' | 'IMAGE' | 'AUDIO', raw?: string) => {
      const val = (raw ?? '').trim()
      if (!val) return
      const firstLine = val.split(/\r?\n/)[0].trim()
      const lower = firstLine.toLowerCase()
      const clean = lower.split(/[?#]/)[0]
      const isHtml =
        lower.startsWith('data:text/html') ||
        /\/api\/media\/htm-/i.test(clean) ||
        /\.html?$/.test(clean) ||
        /^<!doctype\s+html|^<html[\s>]/i.test(firstLine)
      const isVideo =
        lower.startsWith('data:video/') ||
        /\/api\/media\/vid-/i.test(clean) ||
        /\.(mp4|webm|mov|m4v|mkv|avi)$/.test(clean)
      const isAudio =
        lower.startsWith('data:audio/') ||
        /\/api\/media\/aud-/i.test(clean) ||
        /\.(mp3|wav|ogg|m4a|flac|aac)$/.test(clean)
      const isImage =
        lower.startsWith('data:image/') ||
        /\/api\/media\/(?:ima|img)-/i.test(clean) ||
        /\.(png|jpg|jpeg|webp|gif|svg|bmp|avif)$/.test(clean)

      if (port === 'VIDEO' && (isHtml || isImage || isAudio)) {
        throw new Error(`端口类型校验失败：节点「${stepTitle}」的 VIDEO 输出口禁止输出非视频数据（${firstLine.slice(0, 80)}）`)
      }
      if (port === 'HTML' && (isVideo || isImage || isAudio)) {
        throw new Error(`端口类型校验失败：节点「${stepTitle}」的 HTML 输出口禁止输出非 HTML 数据（${firstLine.slice(0, 80)}）`)
      }
      if (port === 'IMAGE' && (isHtml || isVideo || isAudio)) {
        throw new Error(`端口类型校验失败：节点「${stepTitle}」的 IMAGE 输出口禁止输出非图片数据（${firstLine.slice(0, 80)}）`)
      }
      if (port === 'AUDIO' && (isHtml || isVideo || isImage)) {
        throw new Error(`端口类型校验失败：节点「${stepTitle}」的 AUDIO 输出口禁止输出非音频数据（${firstLine.slice(0, 80)}）`)
      }
    }
    check('VIDEO', outputs.VIDEO)
    check('HTML', outputs.HTML)
    check('IMAGE', outputs.IMAGE)
    check('AUDIO', outputs.AUDIO)
  }

  private resolveInputs(run: RunRecord, step: PlanStep): Record<string, string> {
    const STRICT_PORTS = new Set(['VIDEO', 'IMAGE', 'AUDIO', 'HTML'])
    const resolved: Record<string, string> = {}
    for (const [inputKey, [sourceNodeId, sourcePortId]] of Object.entries(step.inputs)) {
      const upstream = run.steps.get(sourceNodeId)
      if (!upstream) continue
      if (this.isInputLinkInactive(run, sourceNodeId, sourcePortId)) continue
      const portUpper = sourcePortId.toUpperCase()
      const direct = upstream.outputs[sourcePortId] ?? upstream.outputs[portUpper]
      if (direct !== undefined && direct !== '') {
        this.validateTypedOutputs(upstream.step.title, { [portUpper]: direct })
        resolved[inputKey] = direct
      } else if (STRICT_PORTS.has(portUpper)) {
        throw new Error(
          `节点「${step.title}」连入的上游「${upstream.step.title}」缺少 ${portUpper} 输出（禁止用其他类型端口替代）`,
        )
      } else {
        const firstValue = Object.values(upstream.outputs)[0]
        if (firstValue !== undefined) resolved[inputKey] = firstValue
      }
    }
    return resolved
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
    const steps = Array.from(run.steps.values())
    if (steps.length === 0) return 100
    const sum = steps.reduce((acc, item) => acc + item.progress, 0)
    return Math.round(sum / steps.length)
  }

  private emit(run: RunRecord, event: TaskProgressEvent) {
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
          error: s.error,
        }
      }),
    }
  }
}
