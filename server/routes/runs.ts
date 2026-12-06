import type { ExecutionPlan } from '../../src/types/plan'
import {
  createTask,
  deleteTask,
  listTasks,
  renameTaskTable,
  updateTask,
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
    const result = engine.submit(plan)
    sendJson(res, 201, result)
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
      sendJson(res, 200, run)
      return true
    }

    if (sub === '/cancel' && req.method === 'POST') {
      const ok = engine.cancel(runId)
      sendJson(res, ok ? 200 : 404, { ok })
      return true
    }

    if (sub === '/events' && req.method === 'GET') {
      const run = engine.getRun(runId)
      if (!run) {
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
