import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { ExecutionPlan } from '../src/types/plan'
import { detectInstalledClis, listCliSessions } from './cliRunner'
import { listCredentials, removeCredential, resolveCredential, setCredential } from './credentials'
import { Database, type ProjectsPayload } from './db'
import { discoverModels, type DiscoverInput } from './discovery'
import { WorkflowEngine } from './engine'
import { createCreateFlowMcpServer, type WorkspaceEvent } from './mcp'
import { deleteCachedMedia, mediaUrlFor, readCachedMedia, setMediaCacheBridge } from './mediaCache'

const HOST = process.env.CREATEFLOW_HOST || '127.0.0.1'
const PORT = Number(process.env.CREATEFLOW_PORT || 8188)

const db = new Database()
const engine = new WorkflowEngine(db)
const workspaceListeners = new Set<(ev: WorkspaceEvent) => void>()

function emitWorkspace(ev: WorkspaceEvent) {
  for (const fn of workspaceListeners) {
    try {
      fn(ev)
    } catch {
      /* ignore */
    }
  }
}

setMediaCacheBridge(db, `http://${HOST}:${PORT}`, () => {
  emitWorkspace({ type: 'media-updated' } as WorkspaceEvent)
})

function setCors(res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id')
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  setCors(res)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim()
  if (!raw) return undefined
  return JSON.parse(raw)
}

const server = createServer(async (req, res) => {
  setCors(res)

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`)
  const pathname = url.pathname

  try {
    // --- MCP Streamable HTTP endpoint ---
    if (pathname === '/mcp') {
      const mcpServer = createCreateFlowMcpServer(engine, db, emitWorkspace)
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      })
      res.on('close', () => {
        void transport.close()
        void mcpServer.close()
      })
      await mcpServer.connect(transport)
      const body = req.method === 'POST' ? await readJsonBody(req) : undefined
      await transport.handleRequest(req, res, body)
      return
    }

    // --- Health check ---
    if (req.method === 'GET' && pathname === '/api/ping') {
      sendJson(res, 200, {
        ok: true,
        detail: `CreateFlow TS Sidecar 运行中 · MCP: http://${HOST}:${PORT}/mcp`,
        version: '0.1.0',
        mcpUrl: `http://${HOST}:${PORT}/mcp`,
        dbPath: db.path,
      })
      return
    }

    // --- SQLite Storage ---
    if (pathname === '/api/storage/projects') {
      if (req.method === 'GET') {
        sendJson(res, 200, db.loadProjects())
        return
      }
      if (req.method === 'PUT') {
        const body = (await readJsonBody(req)) as ProjectsPayload
        db.saveProjects(body)
        sendJson(res, 200, { ok: true })
        return
      }
    }

    if (pathname === '/api/storage/settings') {
      if (req.method === 'GET') {
        sendJson(res, 200, { settings: db.loadSettings() })
        return
      }
      if (req.method === 'PUT') {
        const body = await readJsonBody(req)
        db.saveSettings(body)
        sendJson(res, 200, { ok: true })
        return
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
      const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000)
      req.on('close', () => {
        clearInterval(heartbeat)
        workspaceListeners.delete(listener)
      })
      return
    }

    // --- Credentials ---
    if (req.method === 'GET' && pathname === '/api/credentials') {
      sendJson(res, 200, { credentials: listCredentials() })
      return
    }

    if (req.method === 'GET' && pathname === '/api/credentials/status') {
      const refs = (url.searchParams.get('refs') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      sendJson(res, 200, {
        status: refs.map((ref) => ({ ref, configured: Boolean(resolveCredential(ref)) })),
      })
      return
    }

    const credMatch = pathname.match(/^\/api\/credentials\/([^/]+)$/)
    if (credMatch) {
      const ref = decodeURIComponent(credMatch[1])
      if (req.method === 'PUT') {
        const body = (await readJsonBody(req)) as { value?: string } | undefined
        if (!body?.value) {
          sendJson(res, 400, { error: '缺少密钥值' })
          return
        }
        try {
          sendJson(res, 200, setCredential(ref, body.value))
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
      if (req.method === 'DELETE') {
        removeCredential(ref)
        sendJson(res, 200, { ok: true })
        return
      }
    }

    // --- Local Media Cache ---
    if (req.method === 'GET' && pathname === '/api/media') {
      const items = db.listMedia(300).map((item) => ({
        ...item,
        url: mediaUrlFor(item.id),
      }))
      sendJson(res, 200, { items })
      return
    }

    const mediaMatch = pathname.match(/^\/api\/media\/([^/]+)$/)
    if (mediaMatch) {
      const mediaId = decodeURIComponent(mediaMatch[1])
      if (req.method === 'GET') {
        const hit = await readCachedMedia(db, mediaId)
        if (!hit) {
          sendJson(res, 404, { error: `找不到缓存文件 ${mediaId}` })
          return
        }
        setCors(res)
        res.writeHead(200, {
          'Content-Type': hit.record.mime,
          'Content-Length': String(hit.data.byteLength),
          'Cache-Control': 'public, max-age=31536000, immutable',
        })
        res.end(hit.data)
        return
      }
      if (req.method === 'DELETE') {
        const ok = await deleteCachedMedia(db, mediaId)
        sendJson(res, ok ? 200 : 404, { ok })
        return
      }
    }

    // --- Local CLI Detection & Sessions ---
    if (req.method === 'GET' && pathname === '/api/cli/detect') {
      const tools = await detectInstalledClis()
      sendJson(res, 200, { tools })
      return
    }

    if (req.method === 'GET' && pathname === '/api/cli/sessions') {
      const tool = (url.searchParams.get('tool') || 'agy') as 'agy' | 'codex' | 'dsh' | 'custom'
      const sessions = await listCliSessions(tool)
      sendJson(res, 200, { sessions })
      return
    }

    // --- Model Discovery ---
    if (req.method === 'POST' && pathname === '/api/models/discover') {
      const input = (await readJsonBody(req)) as DiscoverInput
      try {
        const result = await discoverModels(input)
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- Runs ---
    if (req.method === 'GET' && pathname === '/api/runs') {
      sendJson(res, 200, { runs: engine.listRuns() })
      return
    }

    if (req.method === 'POST' && pathname === '/api/runs') {
      const plan = (await readJsonBody(req)) as ExecutionPlan | undefined
      if (!plan || !Array.isArray(plan.steps)) {
        sendJson(res, 400, { error: '无效的执行计划（缺少 steps）' })
        return
      }
      const result = engine.submit(plan)
      sendJson(res, 201, result)
      return
    }

    const runMatch = pathname.match(/^\/api\/runs\/([^/]+)(\/events|\/cancel)?$/)
    if (runMatch) {
      const runId = decodeURIComponent(runMatch[1])
      const sub = runMatch[2]

      if (!sub && req.method === 'GET') {
        const run = engine.getRun(runId)
        if (!run) {
          sendJson(res, 404, { error: `找不到运行记录 ${runId}` })
          return
        }
        sendJson(res, 200, run)
        return
      }

      if (sub === '/cancel' && req.method === 'POST') {
        const ok = engine.cancel(runId)
        sendJson(res, ok ? 200 : 404, { ok })
        return
      }

      if (sub === '/events' && req.method === 'GET') {
        const run = engine.getRun(runId)
        if (!run) {
          sendJson(res, 404, { error: `找不到运行记录 ${runId}` })
          return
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
        return
      }
    }

    sendJson(res, 404, { error: `Not Found: ${req.method} ${pathname}` })
  } catch (error) {
    if (!res.headersSent) {
      sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[CreateFlow TS Sidecar] SQLite DB  : ${db.path}`)
  console.log(`[CreateFlow TS Sidecar] HTTP API   : http://${HOST}:${PORT}/api/ping`)
  console.log(`[CreateFlow TS Sidecar] MCP Server : http://${HOST}:${PORT}/mcp`)
})
