import type { ExecutionPlan, NodeJobRequest, TaskProgressEvent } from '../../src/types/plan'
import {
  buildOutputsFromHumanDecisions,
  type HumanItemDecision,
  type HumanReviewPayload,
} from '../engine/executors/qualityJudge'
import {
  clearTaskTable,
  createTask,
  createTasksBatch,
  deleteTask,
  deleteTasksBatch,
  listTasks,
  renameTaskTable,
  updateTask,
  updateTasksBatch,
  type CreateTaskInput,
  type UpdateTaskPatch,
} from '../storage/taskStore'
import { readJsonBody, sendJson, type RouteContext } from './router'

export async function handleRunsRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, engine } = ctx

  // --- Task List (SQLite workflow_tasks) CRUD ---
  if (pathname === '/api/tasks') {
    if (req.method === 'GET') {
      try {
        const rawRetention = url.searchParams.get('retentionHours')
        const items = listTasks({
          tableName: url.searchParams.get('table') ?? undefined,
          state: url.searchParams.get('state') ?? undefined,
          date: url.searchParams.get('date') ?? undefined,
          keyword: url.searchParams.get('keyword') ?? undefined,
          readyOnly: url.searchParams.get('readyOnly') === '1',
          limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined,
          retentionHours: rawRetention !== null && rawRetention !== '' ? Number(rawRetention) : undefined,
        })
        sendJson(res, 200, { ok: true, items })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
    if (req.method === 'POST') {
      const body = (await readJsonBody(req)) as CreateTaskInput
      try {
        const item = createTask(body ?? { table_name: '任务列表', task_name: '' })
        sendJson(res, 200, { ok: true, item })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
  }

  if (pathname === '/api/tasks/rename-table' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { oldTableName?: string; newTableName?: string }
    try {
      const moved = renameTaskTable(body?.oldTableName ?? '', body?.newTableName ?? '')
      sendJson(res, 200, { ok: true, moved })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // 批量查询任务
  if (pathname === '/api/tasks/batch-query' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as {
      tableName?: string
      tableNames?: string[]
      ids?: string[]
      eIds?: string[]
      state?: string
      states?: string[]
      date?: string
      keyword?: string
      readyOnly?: boolean
      limit?: number
      retentionHours?: number
    }
    try {
      const items = listTasks({
        tableName: body?.tableName,
        tableNames: Array.isArray(body?.tableNames) ? body.tableNames : undefined,
        ids: Array.isArray(body?.ids) ? body.ids : undefined,
        eIds: Array.isArray(body?.eIds) ? body.eIds : undefined,
        state: body?.state,
        states: Array.isArray(body?.states) ? body.states : undefined,
        date: body?.date,
        keyword: body?.keyword,
        readyOnly: body?.readyOnly === true,
        limit: typeof body?.limit === 'number' ? body.limit : undefined,
        retentionHours: typeof body?.retentionHours === 'number' ? body.retentionHours : undefined,
      })
      sendJson(res, 200, { ok: true, count: items.length, items })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // 批量新增任务
  if (pathname === '/api/tasks/batch-create' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { tasks?: CreateTaskInput[]; tableName?: string }
    try {
      const list = Array.isArray(body?.tasks) ? body.tasks : []
      const defaultTable = (body?.tableName ?? '').trim() || '任务列表'
      const normalized = list.map((t) => ({
        ...t,
        table_name: (t?.table_name ?? '').trim() || defaultTable,
      }))
      const items = createTasksBatch(normalized)
      sendJson(res, 200, { ok: true, count: items.length, items })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // 批量修改任务（支持 items 逐条不同修改，或 ids + patch 统一修改）
  if (pathname === '/api/tasks/batch-update' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as {
      items?: Array<{ id: string; patch?: UpdateTaskPatch } & UpdateTaskPatch>
      ids?: string[]
      patch?: UpdateTaskPatch
    }
    try {
      const entries: Array<{ id: string; patch: UpdateTaskPatch }> = []
      if (Array.isArray(body?.items) && body.items.length > 0) {
        for (const it of body.items) {
          if (!it?.id) continue
          const { id, patch, ...rest } = it
          entries.push({ id: String(id), patch: patch ?? rest })
        }
      } else if (Array.isArray(body?.ids) && body.ids.length > 0 && body.patch) {
        for (const id of body.ids) {
          if (id) entries.push({ id: String(id), patch: body.patch })
        }
      }
      const { updated, missingIds } = updateTasksBatch(entries)
      sendJson(res, 200, { ok: true, count: updated.length, items: updated, missingIds })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // 清空指定任务表全部任务
  if (pathname === '/api/tasks/clear' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { tableName?: string }
    try {
      const resClear = clearTaskTable(String(body?.tableName ?? ''))
      sendJson(res, 200, { ok: true, ...resClear })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // 批量删除任务
  if (pathname === '/api/tasks/batch-delete' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { ids?: string[] }
    try {
      const resDel = deleteTasksBatch(Array.isArray(body?.ids) ? body.ids : [])
      sendJson(res, 200, { ok: true, ...resDel })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname.startsWith('/api/tasks/')) {
    const taskId = decodeURIComponent(pathname.slice('/api/tasks/'.length))
    if (req.method === 'PATCH' || req.method === 'PUT') {
      const body = (await readJsonBody(req)) as UpdateTaskPatch
      try {
        const item = updateTask(taskId, body ?? {})
        if (!item) {
          sendJson(res, 404, { error: `未找到任务 ${taskId}` })
          return true
        }
        sendJson(res, 200, { ok: true, item })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
    if (req.method === 'DELETE') {
      try {
        const deleted = deleteTask(taskId)
        sendJson(res, 200, { ok: true, deleted })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
  }

  // --- Workflow Runs ---
  // 画布已完成路由和输入解析，本机任务只执行一个节点。
  if (req.method === 'POST' && pathname === '/api/node-jobs') {
    const job = (await readJsonBody(req)) as NodeJobRequest | undefined
    if (!job?.step?.id || !job.step.type || !job.step.params || !job.inputs ||
        typeof job.inputs !== 'object' || Array.isArray(job.inputs) ||
        Object.values(job.inputs).some((value) => typeof value !== 'string')) {
      sendJson(res, 400, { error: '节点或输入数据无效' })
      return true
    }
    sendJson(res, 201, engine.submitNode(job))
    return true
  }

  if (req.method === 'GET' && pathname === '/api/runs') {
    sendJson(res, 200, { runs: engine.listRuns() })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/runs') {
    const plan = (await readJsonBody(req)) as ExecutionPlan | undefined
    if (!plan || !Array.isArray(plan.steps)) {
      sendJson(res, 400, { error: '无效的执行计划（缺少 steps）' })
      return true
    }
    const result = engine.requestWorkflow(plan)
    ctx.emitWorkspace({ type: 'run_started', runId: result.taskId })
    sendJson(res, 201, result)
    return true
  }

  const request = pathname.match(/^\/api\/workflow-requests\/([^/]+)\/(claim|report)$/)
  if (request && req.method === 'POST') {
    const id = decodeURIComponent(request[1])
    if (request[2] === 'claim') {
      const claimed = engine.claimWorkflow(id)
      sendJson(res, claimed ? 200 : 409, claimed ?? { ok: false })
    } else {
      const body = await readJsonBody(req) as { event?: TaskProgressEvent; plan?: ExecutionPlan }
      const ok = engine.reportWorkflow(id, body?.event, body?.plan)
      sendJson(res, ok ? 200 : 409, { ok })
    }
    return true
  }

  const qualityJudgeMatch = pathname.match(/^\/api\/runs\/([^/]+)\/steps\/([^/]+)\/quality-judge$/)
  if (qualityJudgeMatch && req.method === 'POST') {
    const runId = decodeURIComponent(qualityJudgeMatch[1])
    const stepId = decodeURIComponent(qualityJudgeMatch[2])
    const body = (await readJsonBody(req)) as {
      decisions?: HumanItemDecision[]
      reviewPayload?: HumanReviewPayload
    } | undefined

    try {
      const run = engine.getRun(runId)
      if (!run) {
        sendJson(res, 404, { error: `找不到运行记录 ${runId}` })
        return true
      }
      const targetStep = Array.isArray(run.steps)
        ? run.steps.find((s) => s.stepId === stepId)
        : undefined
      let reviewPayload: HumanReviewPayload | null = null
      const rawStored = targetStep?.outputs?.__HUMAN_REVIEW__
      if (typeof rawStored === 'string' && rawStored.trim()) {
        reviewPayload = JSON.parse(rawStored) as HumanReviewPayload
      } else if (body?.reviewPayload) {
        reviewPayload = body.reviewPayload
      }
      if (!reviewPayload) {
        sendJson(res, 400, { error: '该节点当前没有待审核的质量评判数据' })
        return true
      }
      const decisions = Array.isArray(body?.decisions) ? body.decisions : []
      const finalized = buildOutputsFromHumanDecisions(reviewPayload, decisions)
      const completed = engine.completeStep(
        runId,
        stepId,
        finalized.outputs,
        finalized.logMessage,
        finalized.inactivePorts,
      )
      sendJson(res, 200, { ok: true, ...completed })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  const runMatch = pathname.match(/^\/api\/runs\/([^/]+)(\/events|\/cancel)?$/)
  if (runMatch) {
    const runId = decodeURIComponent(runMatch[1])
    const sub = runMatch[2]

    if (!sub && req.method === 'GET') {
      const run = engine.getRun(runId)
      if (!run) {
        sendJson(res, 404, { error: `找不到运行记录 ${runId}` })
        return true
      }
      sendJson(res, 200, { ...run, live: engine.hasLiveRun(runId) })
      return true
    }

    if (sub === '/cancel' && req.method === 'POST') {
      const ok = engine.cancel(runId)
      sendJson(res, ok ? 200 : 404, { ok })
      return true
    }

    if (sub === '/events' && req.method === 'GET') {
      const run = engine.getRun(runId)
      if (!run || !engine.hasLiveRun(runId)) {
        sendJson(res, 404, { error: `找不到运行记录 ${runId}` })
        return true
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      })
      res.write(': connected\n\n')
      const unsubscribe = engine.subscribe(runId, (event) => {
        res.write(`data: ${JSON.stringify(event)}\n\n`)
      })
      const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000)
      req.on('close', () => {
        clearInterval(heartbeat)
        unsubscribe()
      })
      return true
    }
  }

  return false
}
