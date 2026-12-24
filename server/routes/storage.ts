import {
  listCredentials,
  removeCredential,
  renameCredential,
  resolveCredential,
  setCredential,
} from '../storage/credentials'
import type { ProjectsPayload } from '../storage/db'
import { resolveSaveFileDir, setCustomSaveFileDir } from '../engine/llmClient'
import type { WorkspaceEvent } from '../mcp/mcp'
import { resolveMediaDir, setCustomResourcesDir } from '../storage/mediaCache'
import { resolvePythonScriptsDir, setCustomPythonScriptsDir } from '../runners/pythonScriptRunner'
import {
  getAutoCompactTokens,
  getDefaultSubtaskConcurrency,
  getGlobalSystemPrompt,
  setAutoCompactTokens,
  setDefaultSubtaskConcurrency,
  setGlobalSystemPrompt,
} from '../agent/piRuntime'
import {
  getNodeBuiltinPromptOverrides,
  resetNodeBuiltinPrompt,
  setNodeBuiltinPrompt,
} from '../storage/nodePrompts'
import { readJsonBody, sendJson, type RouteContext } from './router'

export async function handleStorageRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, db, workspaceListeners } = ctx

  // --- SQLite Storage ---
  if (pathname === '/api/storage/projects') {
    if (req.method === 'GET') {
      if (url.searchParams.get('summary') === '1') {
        sendJson(res, 200, db.loadProjectsSummary())
      } else {
        sendJson(res, 200, db.loadProjects())
      }
      return true
    }
    if (req.method === 'PUT') {
      const body = (await readJsonBody(req)) as ProjectsPayload
      db.saveProjects(body)
      sendJson(res, 200, { ok: true })
      return true
    }
  }

  const singleProjectMatch = pathname.match(/^\/api\/storage\/projects\/([^/]+)$/)
  if (singleProjectMatch) {
    const projectId = decodeURIComponent(singleProjectMatch[1])
    if (req.method === 'GET') {
      const project = db.loadProject(projectId)
      if (!project) {
        sendJson(res, 404, { error: '项目不存在' })
        return true
      }
      sendJson(res, 200, { project })
      return true
    }
    if (req.method === 'PUT') {
      const body = (await readJsonBody(req)) as { project?: ProjectsPayload['projects'][number]; activeId?: string }
      if (!body?.project || body.project.id !== projectId) {
        sendJson(res, 400, { error: '无效的项目数据' })
        return true
      }
      db.saveProject(body.project, body.activeId)
      sendJson(res, 200, { ok: true })
      return true
    }
  }

  if (pathname === '/api/storage/history') {
    const id = url.searchParams.get('projectId')
    if (!id) {
      sendJson(res, 400, { error: '缺少项目编号' })
      return true
    }
    const key = 'workflow_history:' + id
    if (req.method === 'GET') {
      sendJson(res, 200, db.loadKv(key) ?? [])
      return true
    }
    if (req.method === 'PUT') {
      db.saveKv(key, await readJsonBody(req))
      sendJson(res, 200, { ok: true })
      return true
    }
  }

  if (pathname === '/api/storage/settings') {
    if (req.method === 'GET') {
      sendJson(res, 200, { settings: db.loadSettings() })
      return true
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      const body = (req.method === 'POST' ? db.loadSettings() : await readJsonBody(req)) as
        | {
            resourcesDir?: string
            saveFileDir?: string
            pythonScriptsDir?: string
            agentSubtaskConcurrency?: number
            autoCompactTokens?: number
            globalSystemPrompt?: string
          }
        | undefined
      if (req.method === 'PUT') db.saveSettings(body)
      setCustomResourcesDir(body?.resourcesDir)
      setCustomSaveFileDir(body?.saveFileDir)
      setCustomPythonScriptsDir(body?.pythonScriptsDir)
      if (body?.agentSubtaskConcurrency !== undefined) {
        setDefaultSubtaskConcurrency(body.agentSubtaskConcurrency)
      }
      if (body?.autoCompactTokens !== undefined) {
        setAutoCompactTokens(body.autoCompactTokens)
      }
      if (body?.globalSystemPrompt !== undefined) {
        setGlobalSystemPrompt(body.globalSystemPrompt)
      }
      sendJson(res, 200, {
        ok: true,
        resourcesDir: resolveMediaDir(),
        saveFileDir: resolveSaveFileDir(),
        pythonScriptsDir: resolvePythonScriptsDir(),
        agentSubtaskConcurrency: getDefaultSubtaskConcurrency(),
        autoCompactTokens: getAutoCompactTokens(),
        globalSystemPrompt: getGlobalSystemPrompt(),
      })
      return true
    }
  }

  // --- Node Builtin Prompts (组件介绍) ---
  if (pathname === '/api/storage/node-prompts') {
    if (req.method === 'GET') {
      sendJson(res, 200, {
        overrides: getNodeBuiltinPromptOverrides(),
      })
      return true
    }
    if (req.method === 'PUT') {
      const body = (await readJsonBody(req)) as { kind?: string; prompt?: string } | undefined
      const kind = typeof body?.kind === 'string' ? body.kind.trim() : ''
      if (!kind || typeof body?.prompt !== 'string') {
        sendJson(res, 400, { error: '缺少节点类型或提示词内容' })
        return true
      }
      const next = setNodeBuiltinPrompt(kind, body.prompt)
      for (const listener of workspaceListeners) {
        try {
          listener({ type: 'node_prompts_updated' } as unknown as WorkspaceEvent)
        } catch {
          /* ignore */
        }
      }
      sendJson(res, 200, { ok: true, overrides: next })
      return true
    }
    if (req.method === 'DELETE') {
      const kindFromQuery = url.searchParams.get('kind')?.trim() ?? ''
      let kind = kindFromQuery
      if (!kind) {
        const body = (await readJsonBody(req).catch(() => undefined)) as { kind?: string } | undefined
        kind = typeof body?.kind === 'string' ? body.kind.trim() : ''
      }
      if (!kind) {
        sendJson(res, 400, { error: '缺少节点类型' })
        return true
      }
      const next = resetNodeBuiltinPrompt(kind)
      for (const listener of workspaceListeners) {
        try {
          listener({ type: 'node_prompts_updated' } as unknown as WorkspaceEvent)
        } catch {
          /* ignore */
        }
      }
      sendJson(res, 200, { ok: true, overrides: next })
      return true
    }
  }

  // --- Workspace live sync SSE ---
  if (req.method === 'GET' && pathname === '/api/workspace/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    })
    res.write(': connected\n\n')
    const listener = (ev: WorkspaceEvent) => {
      res.write(`data: ${JSON.stringify(ev)}\n\n`)
    }
    workspaceListeners.add(listener)
    for (const runId of ctx.engine.pendingRequests()) listener({ type: 'run_started', runId })
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000)
    req.on('close', () => {
      clearInterval(heartbeat)
      workspaceListeners.delete(listener)
    })
    return true
  }

  // --- Credentials ---
  if (req.method === 'GET' && pathname === '/api/credentials') {
    sendJson(res, 200, { credentials: listCredentials() })
    return true
  }

  if (req.method === 'GET' && pathname === '/api/credentials/status') {
    const refs = (url.searchParams.get('refs') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    sendJson(res, 200, {
      status: refs.map((ref) => ({ ref, configured: Boolean(resolveCredential(ref)) })),
    })
    return true
  }

  const credMatch = pathname.match(/^\/api\/credentials\/([^/]+)$/)
  if (credMatch) {
    const ref = decodeURIComponent(credMatch[1])
    if (req.method === 'PUT') {
      const body = (await readJsonBody(req)) as { value?: string } | undefined
      if (!body?.value) {
        sendJson(res, 400, { error: '缺少密钥值' })
        return true
      }
      try {
        sendJson(res, 200, setCredential(ref, body.value))
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
    if (req.method === 'PATCH') {
      const body = (await readJsonBody(req)) as { newRef?: string } | undefined
      if (!body?.newRef) {
        sendJson(res, 400, { error: '缺少新凭据名称' })
        return true
      }
      try {
        sendJson(res, 200, renameCredential(ref, body.newRef))
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
    if (req.method === 'DELETE') {
      removeCredential(ref)
      sendJson(res, 200, { ok: true })
      return true
    }
  }

  return false
}
