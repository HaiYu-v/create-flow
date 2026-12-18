import { installSystemProxyFetch } from './utils/systemProxyFetch'
import { createServer } from 'node:http'

installSystemProxyFetch()
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  setAutoCompactTokens,
  setDefaultSubtaskConcurrency,
  setGlobalSystemPrompt,
} from './agent/piRuntime'
import { Database } from './storage/db'
import { WorkflowEngine } from './engine/engine'
import { defaultSaveFileDir, resolveSaveFileDir, setCustomSaveFileDir } from './engine/llmClient'
import { createCreateFlowMcpServer, type WorkspaceEvent } from './mcp/mcp'
import {
  defaultResourcesDir,
  resolveMediaDir,
  setCustomResourcesDir,
  setMediaCacheBridge,
} from './storage/mediaCache'
import { cleanupExpiredRuns } from './storage/artifactStore'
import {
  defaultPythonScriptsDir,
  resolvePythonScriptsDir,
  setCustomPythonScriptsDir,
} from './runners/pythonScriptRunner'
import { handleAiRoutes } from './routes/ai'
import { handleCliAcpTtsRoutes } from './routes/cliAcpTts'
import { handleIntegrationRoutes } from './routes/integrations'
import { handleKbRoutes } from './routes/kb'
import { handleMediaRoutes } from './routes/media'
import { handleMotionCanvasRoutes } from './routes/motionCanvas'
import { handleCardRenderRoutes } from './routes/cardRender'
import { handleDirectorExportRoutes } from './routes/directorExport'
import {
  readJsonBody,
  sendJson,
  setCors,
  type RouteContext,
  type RouteHandler,
} from './routes/router'
import { handleRunsRoutes } from './routes/runs'
import { handleSkillRoutes } from './routes/skills'
import { handlePluginRoutes } from './routes/plugins'
import { handleStorageRoutes } from './routes/storage'
import { initNodeBuiltinPrompts } from './storage/nodePrompts'
import { defaultSkillsDir, resolveSkillsDir, setCustomSkillsDir } from './storage/skillStore'
import {
  defaultPluginsDir,
  initPluginManager,
  resolvePluginsDir,
  setCustomPluginsDir,
} from './plugins/pluginManager'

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

const initialSettings = db.loadSettings() as {
  resourcesDir?: string
  saveFileDir?: string
  pythonScriptsDir?: string
  skillsDir?: string
  pluginsDir?: string
  agentSubtaskConcurrency?: number
  autoCompactTokens?: number
  globalSystemPrompt?: string
} | null
if (initialSettings?.resourcesDir) setCustomResourcesDir(initialSettings.resourcesDir)
if (initialSettings?.saveFileDir) setCustomSaveFileDir(initialSettings.saveFileDir)
if (initialSettings?.pythonScriptsDir) setCustomPythonScriptsDir(initialSettings.pythonScriptsDir)
if (initialSettings?.skillsDir) setCustomSkillsDir(initialSettings.skillsDir)
if (initialSettings?.pluginsDir) setCustomPluginsDir(initialSettings.pluginsDir)
initNodeBuiltinPrompts(db)
initPluginManager(db)
if (initialSettings?.agentSubtaskConcurrency !== undefined) {
  setDefaultSubtaskConcurrency(initialSettings.agentSubtaskConcurrency)
}
if (initialSettings?.autoCompactTokens !== undefined) {
  setAutoCompactTokens(initialSettings.autoCompactTokens)
}
if (initialSettings?.globalSystemPrompt !== undefined) {
  setGlobalSystemPrompt(initialSettings.globalSystemPrompt)
}

setMediaCacheBridge(db, `http://${HOST}:${PORT}`, () => {
  emitWorkspace({ type: 'media-updated' } as unknown as WorkspaceEvent)
})
// 启动后延迟执行后台维护（清理过期临时文件、历史重复媒体记录与超量运行日志），不阻塞端口监听与首屏响应
setTimeout(() => {
  try {
    cleanupExpiredRuns()
    const deduped = db.dedupeHtmlMediaCache()
    const prunedRuns = db.pruneOldRuns(100)
    if (deduped > 0 || prunedRuns > 0) {
      if (deduped > 500 || prunedRuns > 50) {
        db.compact()
      }
      console.log(`[CreateFlow] 启动维护完成：清理重复 HTML 缓存 ${deduped} 条，归档旧运行记录 ${prunedRuns} 条`)
    }
  } catch (err) {
    console.warn('[CreateFlow] 启动维护失败:', err)
  }
}, 2500).unref()

const routeHandlers: RouteHandler[] = [
  handleStorageRoutes,
  handleMediaRoutes,
  handleCliAcpTtsRoutes,
  handleAiRoutes,
  handleMotionCanvasRoutes,
  handleCardRenderRoutes,
  handleDirectorExportRoutes,
  handleKbRoutes,
  handleSkillRoutes,
  handlePluginRoutes,
  handleIntegrationRoutes,
  handleRunsRoutes,
]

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
        resourcesDir: resolveMediaDir(),
        defaultResourcesDir: defaultResourcesDir(),
        saveFileDir: resolveSaveFileDir(),
        defaultSaveFileDir: defaultSaveFileDir(),
        pythonScriptsDir: resolvePythonScriptsDir(),
        defaultPythonScriptsDir: defaultPythonScriptsDir(),
        skillsDir: resolveSkillsDir(),
        defaultSkillsDir: defaultSkillsDir(),
        pluginsDir: resolvePluginsDir(),
        defaultPluginsDir: defaultPluginsDir(),
      })
      return
    }

    const ctx: RouteContext = {
      req,
      res,
      url,
      pathname,
      method: req.method || 'GET',
      host: HOST,
      port: PORT,
      db,
      engine,
      workspaceListeners,
      emitWorkspace,
    }

    for (const handler of routeHandlers) {
      if (await handler(ctx)) return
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
