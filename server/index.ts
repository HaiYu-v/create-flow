import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { ExecutionPlan } from '../src/types/plan'
import { detectInstalledClis, listCliModels, listCliSessions } from './cliRunner'
import { detectInstalledAcpAgents, listAcpModels, testAcpConnection } from './acpRunner'
import type { AcpConfig } from '../src/types/model'
import {
  listCredentials,
  removeCredential,
  renameCredential,
  resolveCredential,
  setCredential,
} from './credentials'
import { Database, type ProjectsPayload } from './db'
import { discoverModels, type DiscoverInput } from './discovery'
import {
  defaultSaveFileDir,
  resolveSaveFileDir,
  setCustomSaveFileDir,
} from './executors'
import { WorkflowEngine } from './engine'
import {
  generateApiRequestConfig,
  generateJsonVisualConfig,
  previewAgentSystemPrompt,
  runApiNodeReactAgent,
  runChatAgentTurn,
  runCompactChatHistory,
  runTranslateSkill,
  type ApiNodeAgentRequest,
  type ApiRequestConfigAiRequest,
  type JsonVisualConfigRequest,
} from './executors'
import { createCreateFlowMcpServer, type WorkspaceEvent } from './mcp'
import { generateSynthSfx } from './audioSynthRunner'
import {
  gitCommitCanvas,
  gitDiffRepo,
  gitLogRepo,
  gitRestoreCanvas,
  type CanvasGitPayload,
} from './gitRunner'
import {
  douyinLoginBegin,
  douyinLoginComplete,
  douyinLogout,
  getDouyinStatus,
  installDouyinCli,
} from './douyinCliRunner'
import {
  deletePiSession,
  getPiSessionRecord,
  resetPiSession,
} from './piSessionStore'
import {
  abortMotionCanvasVideoSession,
  appendMotionCanvasVideoFrames,
  appendMotionCanvasVideoFramesBinary,
  bundleMotionCanvasHtml,
  compileMotionCanvasScene,
  finishMotionCanvasVideoSession,
  muxH264AnnexBToMp4,
  startMotionCanvasVideoSession,
  type MotionCanvasSceneInput,
} from './motionCanvasRunner'
import {
  abortHeadlessRender,
  buildHeadlessWorkerHtml,
  completeHeadlessWorkerSegment,
  getHeadlessRenderStatus,
  reportHeadlessWorkerError,
  reportHeadlessWorkerProgress,
  startHeadlessParallelRender,
  type MotionCanvasAudioTrack,
} from './headlessVideoRenderer'
import {
  cacheMediaBuffer,
  defaultResourcesDir,
  deleteCachedMedia,
  mediaUrlFor,
  readCachedMedia,
  resolveCachedMediaLocalPath,
  resolveMediaDir,
  setCustomResourcesDir,
  setMediaCacheBridge,
  syncResourcesHtmlCache,
} from './mediaCache'
import { listEdgeVoices, synthesizeEdgeTts, synthesizeOpenAiTts } from './ttsRunner'
import {
  defaultPythonScriptsDir,
  deletePythonScriptInDir,
  listPythonScriptsInDir,
  resolvePythonScriptsDir,
  runPythonScript,
  savePythonScriptInDir,
  setCustomPythonScriptsDir,
} from './pythonScriptRunner'
import {
  checkSiteSessionLogin,
  detectInstalledBrowsers,
  launchSiteSession,
  removeSessionProfileDir,
} from './siteSessionRunner'
import { isBrowserId, isSiteId } from '../src/data/siteSessions'
import { renderVideoEditorProject } from './videoEditorRenderer'
import { loadMaterialWorkbenchSnapshot } from './materialWorkbench'
import {
  createTask,
  deleteTask,
  listTasks,
  updateTask,
  type CreateTaskInput,
  type UpdateTaskPatch,
} from './taskStore'
import {
  createRootFolder,
  defaultSkillsDir,
  deleteRootPath,
  deleteSkill,
  getSkillDetail,
  getSkillsRootTree,
  importSkillFromText,
  importSkillsFromGithub,
  importSkillsFromZipBuffer,
  inspectGithubSkills,
  listSkills,
  readRootRelativeFile,
  readSkillFile,
  readSkillStructured,
  renameRootPath,
  resolveSkillsDir,
  revealSkillDir,
  setCustomSkillsDir,
  writeRootRelativeFile,
  writeSkillFile,
} from './skillStore'
import { pickSystemDirectory } from './directoryPicker'
import {
  addKbDocument,
  clearKbDocuments,
  deleteKbDocument,
  listKbDocuments,
  searchKb,
  testEmbeddingConnection,
  type EmbedConfig,
} from './vectorStore'
import {
  getWechatAccountStatus,
  pollWechatQrStatus,
  pollWechatUpdates,
  sendWechatTextMessage,
  startWechatQrLogin,
  unbindWechatAccount,
} from './wechatIlink'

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
} | null
if (initialSettings?.resourcesDir) {
  setCustomResourcesDir(initialSettings.resourcesDir)
}
if (initialSettings?.saveFileDir) {
  setCustomSaveFileDir(initialSettings.saveFileDir)
}
if (initialSettings?.pythonScriptsDir) {
  setCustomPythonScriptsDir(initialSettings.pythonScriptsDir)
}
if (initialSettings?.skillsDir) {
  setCustomSkillsDir(initialSettings.skillsDir)
}

setMediaCacheBridge(db, `http://${HOST}:${PORT}`, () => {
  emitWorkspace({ type: 'media-updated' } as WorkspaceEvent)
})

function setCors(res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, X-File-Name, X-Mc-Meta, X-Mc-Body-Meta')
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

function resolveLocalFilePath(raw: string): string | null {
  let trimmed = raw.trim().replace(/^["'`]+|["'`]+$/g, '')
  if (!trimmed) return null
  if (/^file:\/\//i.test(trimmed)) {
    try {
      trimmed = fileURLToPath(trimmed)
    } catch {
      return null
    }
  }
  if (isAbsolute(trimmed)) {
    const full = resolve(trimmed)
    return existsSync(full) ? full : null
  }
  const inResources = resolve(resolveMediaDir(), trimmed)
  if (existsSync(inResources)) return inResources
  const inCwd = resolve(process.cwd(), trimmed)
  return existsSync(inCwd) ? inCwd : null
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
}

function guessMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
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
        resourcesDir: resolveMediaDir(),
        defaultResourcesDir: defaultResourcesDir(),
        saveFileDir: resolveSaveFileDir(),
        defaultSaveFileDir: defaultSaveFileDir(),
        pythonScriptsDir: resolvePythonScriptsDir(),
        defaultPythonScriptsDir: defaultPythonScriptsDir(),
        skillsDir: resolveSkillsDir(),
        defaultSkillsDir: defaultSkillsDir(),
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
        const body = (await readJsonBody(req)) as
          | { resourcesDir?: string; saveFileDir?: string; pythonScriptsDir?: string; skillsDir?: string }
          | undefined
        db.saveSettings(body)
        setCustomResourcesDir(body?.resourcesDir)
        setCustomSaveFileDir(body?.saveFileDir)
        setCustomPythonScriptsDir(body?.pythonScriptsDir)
        setCustomSkillsDir(body?.skillsDir ?? '')
        sendJson(res, 200, {
          ok: true,
          resourcesDir: resolveMediaDir(),
          saveFileDir: resolveSaveFileDir(),
          pythonScriptsDir: resolvePythonScriptsDir(),
          skillsDir: resolveSkillsDir(),
        })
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
      if (req.method === 'PATCH') {
        const body = (await readJsonBody(req)) as { newRef?: string } | undefined
        if (!body?.newRef) {
          sendJson(res, 400, { error: '缺少新凭据名称' })
          return
        }
        try {
          sendJson(res, 200, renameCredential(ref, body.newRef))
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

    // --- Site Sessions (Browser Profiles) ---
    if (req.method === 'GET' && pathname === '/api/site-sessions/browsers') {
      sendJson(res, 200, { browsers: detectInstalledBrowsers() })
      return
    }

    if (req.method === 'POST' && pathname === '/api/site-sessions/launch') {
      const body = (await readJsonBody(req)) as {
        browser?: unknown
        site?: unknown
        sessionId?: unknown
        profileMode?: unknown
        profileDirectory?: unknown
        url?: unknown
      } | undefined
      if (
        !body ||
        !isBrowserId(body.browser) ||
        !isSiteId(body.site) ||
        typeof body.sessionId !== 'string' ||
        !body.sessionId.trim()
      ) {
        sendJson(res, 400, { error: '参数无效：需要 browser、site、sessionId' })
        return
      }
      try {
        const result = await launchSiteSession({
          browser: body.browser,
          site: body.site,
          sessionId: body.sessionId.trim(),
          profileMode: body.profileMode === 'isolated' ? 'isolated' : 'native',
          profileDirectory: typeof body.profileDirectory === 'string' ? body.profileDirectory : undefined,
          url: typeof body.url === 'string' ? body.url : undefined,
        })
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/site-sessions/check') {
      const body = (await readJsonBody(req)) as {
        browser?: unknown
        site?: unknown
        sessionId?: unknown
        profileMode?: unknown
        profileDirectory?: unknown
      } | undefined
      if (
        !body ||
        !isBrowserId(body.browser) ||
        !isSiteId(body.site) ||
        typeof body.sessionId !== 'string' ||
        !body.sessionId.trim()
      ) {
        sendJson(res, 400, { error: '参数无效：需要 browser、site、sessionId' })
        return
      }
      try {
        const result = await checkSiteSessionLogin({
          browser: body.browser,
          site: body.site,
          sessionId: body.sessionId.trim(),
          profileMode: body.profileMode === 'isolated' ? 'isolated' : 'native',
          profileDirectory: typeof body.profileDirectory === 'string' ? body.profileDirectory : undefined,
        })
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 500, {
          ok: false,
          status: 'error',
          detail: err instanceof Error ? err.message : String(err),
          checkedAt: Date.now(),
        })
      }
      return
    }

    if (req.method === 'DELETE' && pathname === '/api/site-sessions/profile') {
      const body = (await readJsonBody(req)) as {
        browser?: unknown
        site?: unknown
        sessionId?: unknown
      } | undefined
      if (
        !body ||
        !isBrowserId(body.browser) ||
        !isSiteId(body.site) ||
        typeof body.sessionId !== 'string' ||
        !body.sessionId.trim()
      ) {
        sendJson(res, 400, { error: '参数无效' })
        return
      }
      const removed = removeSessionProfileDir(body.browser, body.site, body.sessionId.trim())
      sendJson(res, 200, { ok: true, removed })
      return
    }

    // --- Material Workbench (Local Asset Library) ---
    if (req.method === 'GET' && pathname === '/api/materials/workbench') {
      const snap = loadMaterialWorkbenchSnapshot()
      sendJson(res, snap.ok ? 200 : 404, snap)
      return
    }

    // --- Local Media Cache ---
    if (req.method === 'POST' && pathname === '/api/media/upload') {
      try {
        const rawNameHeader = req.headers['x-file-name']
        const rawName =
          url.searchParams.get('name') ??
          (Array.isArray(rawNameHeader) ? rawNameHeader[0] : (rawNameHeader ?? ''))
        let fileName = 'file'
        try {
          fileName = basename(decodeURIComponent(rawName || 'file')) || 'file'
        } catch {
          fileName = basename(rawName || 'file') || 'file'
        }
        const fullContentType = String(req.headers['content-type'] ?? 'application/octet-stream')
        let rawMime = fullContentType.split(';')[0].trim().toLowerCase()

        const MAX_UPLOAD_BYTES = 512 * 1024 * 1024
        const chunks: Buffer[] = []
        let total = 0
        await new Promise<void>((resolveRead, rejectRead) => {
          req.on('data', (chunk: Buffer) => {
            total += chunk.length
            if (total > MAX_UPLOAD_BYTES) {
              rejectRead(new Error('文件体积超过 512MB 上限'))
              req.destroy()
              return
            }
            chunks.push(chunk)
          })
          req.on('end', () => resolveRead())
          req.on('error', (err) => rejectRead(err))
        })
        let buffer: Buffer = Buffer.concat(chunks)
        if (buffer.byteLength === 0) {
          sendJson(res, 400, { error: '上传文件为空' })
          return
        }

        // 兼容 multipart/form-data 上传：解包提取真实文件二进制与文件名/MIME，避免把边界头存成坏图
        if (rawMime === 'multipart/form-data') {
          const bMatch = fullContentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i)
          const boundary = (bMatch?.[1] || bMatch?.[2] || '').trim()
          if (boundary) {
            const delim = Buffer.from(`--${boundary}`)
            const sep = Buffer.from('\r\n\r\n')
            let pos = buffer.indexOf(delim)
            while (pos >= 0) {
              const partStart = pos + delim.length
              if (buffer.subarray(partStart, partStart + 2).toString('utf8') === '--') break
              const nextPos = buffer.indexOf(delim, partStart)
              if (nextPos < 0) break
              const hdrEnd = buffer.indexOf(sep, partStart)
              if (hdrEnd > partStart && hdrEnd < nextPos) {
                const hdrText = buffer.subarray(partStart, hdrEnd).toString('utf8')
                const bodyStart = hdrEnd + 4
                let bodyEnd = nextPos
                if (bodyEnd >= 2 && buffer[bodyEnd - 2] === 13 && buffer[bodyEnd - 1] === 10) {
                  bodyEnd -= 2
                }
                const fnMatch = hdrText.match(/filename="([^"]+)"/i)
                const ctMatch = hdrText.match(/content-type:\s*([^\r\n;]+)/i)
                if (fnMatch?.[1] || ctMatch?.[1]) {
                  if (fnMatch?.[1] && fileName === 'file') {
                    fileName = basename(fnMatch[1]) || fileName
                  }
                  rawMime = (ctMatch?.[1] ?? 'application/octet-stream').trim().toLowerCase()
                  buffer = buffer.subarray(bodyStart, bodyEnd)
                  break
                }
              }
              pos = nextPos
            }
          }
        }

        const ext = extname(fileName).toLowerCase()
        // 按文件魔数兜底识别真实图片 MIME
        if (!rawMime || rawMime === 'application/octet-stream' || rawMime === 'multipart/form-data') {
          if (buffer.length >= 4 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
            rawMime = 'image/png'
          } else if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
            rawMime = 'image/jpeg'
          } else if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'GIF8') {
            rawMime = 'image/gif'
          } else if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
            rawMime = 'image/webp'
          } else if (/^\s*(?:<\?xml[\s\S]*?)?<svg[\s>]/i.test(buffer.subarray(0, 256).toString('utf8'))) {
            rawMime = 'image/svg+xml'
          }
        }

        const inferKind = (): 'image' | 'video' | 'audio' | 'html' => {
          if (rawMime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(ext)) return 'image'
          if (rawMime.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v|avi|flv)$/.test(ext)) return 'video'
          if (rawMime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(ext)) return 'audio'
          if (rawMime === 'text/html' || /\.(html|htm)$/.test(ext)) return 'html'
          return 'image'
        }
        const kind = inferKind()

        const effectiveMime =
          rawMime && rawMime !== 'application/octet-stream' && rawMime !== 'multipart/form-data'
            ? rawMime
            : kind === 'video'
              ? 'video/mp4'
              : kind === 'audio'
                ? 'audio/mpeg'
                : kind === 'html'
                  ? 'text/html'
                  : 'image/png'

        const mediaUrl = await cacheMediaBuffer({
          kind,
          buffer,
          mime: effectiveMime,
          prompt: fileName,
          model: 'local-upload',
          nodeTitle: fileName,
        })
        sendJson(res, 200, { ok: true, kind, filename: fileName, mime: effectiveMime, size: buffer.byteLength, url: mediaUrl })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'GET' && pathname === '/api/media') {
      syncResourcesHtmlCache(db)
      const items = db.listMedia(300).map((item) => ({
        ...item,
        url: mediaUrlFor(item.id),
      }))
      sendJson(res, 200, { items })
      return
    }

    const mediaRevealMatch = pathname.match(/^\/api\/media\/([^/]+)\/reveal$/)
    if (mediaRevealMatch && req.method === 'POST') {
      const mediaId = decodeURIComponent(mediaRevealMatch[1])
      const filePath = resolveCachedMediaLocalPath(mediaUrlFor(mediaId))
      if (!filePath) {
        sendJson(res, 404, { error: `找不到缓存文件 ${mediaId}` })
        return
      }
      const hasFile = existsSync(filePath)
      const targetDir = hasFile ? dirname(filePath) : resolveMediaDir()
      try {
        if (process.platform === 'win32') {
          const args = hasFile ? [`/select,${filePath}`] : [targetDir]
          const child = spawn('explorer.exe', args, { detached: true, stdio: 'ignore' })
          child.unref()
        } else if (process.platform === 'darwin') {
          const args = hasFile ? ['-R', filePath] : [targetDir]
          const child = spawn('open', args, { detached: true, stdio: 'ignore' })
          child.unref()
        } else {
          const child = spawn('xdg-open', [targetDir], { detached: true, stdio: 'ignore' })
          child.unref()
        }
        sendJson(res, 200, { ok: true, path: hasFile ? filePath : targetDir })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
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
        const total = hit.data.byteLength
        const range = req.headers.range
        if (range) {
          const match = range.match(/bytes=(\d*)-(\d*)/)
          const start = match?.[1] ? Number(match[1]) : 0
          const end = match?.[2] ? Math.min(Number(match[2]), total - 1) : total - 1
          if (start >= total || start > end) {
            res.writeHead(416, { 'Content-Range': `bytes */${total}` })
            res.end()
            return
          }
          res.writeHead(206, {
            'Content-Type': hit.record.mime,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(end - start + 1),
            'Cache-Control': 'no-cache',
          })
          res.end(hit.data.subarray(start, end + 1))
          return
        }
        res.writeHead(200, {
          'Content-Type': hit.record.mime,
          'Content-Length': String(total),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-cache',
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

    // --- Local File Preview (for fetched files: images, video, audio, pdf, text) ---
    if (req.method === 'GET' && pathname === '/api/local-file/text') {
      const rawPath = url.searchParams.get('path') ?? ''
      const fullPath = resolveLocalFilePath(rawPath)
      if (!fullPath) {
        sendJson(res, 404, { error: `找不到本地文件：${rawPath}` })
        return
      }
      const info = await stat(fullPath).catch(() => null)
      if (!info || !info.isFile()) {
        sendJson(res, 400, { error: '目标不是普通文件' })
        return
      }
      const MAX_BYTES = 512 * 1024
      const buf = await readFile(fullPath)
      const truncated = buf.byteLength > MAX_BYTES
      const content = (truncated ? buf.subarray(0, MAX_BYTES) : buf).toString('utf-8')
      sendJson(res, 200, {
        ok: true,
        name: basename(fullPath),
        path: fullPath,
        size: info.size,
        ext: extname(fullPath).toLowerCase(),
        content,
        truncated,
      })
      return
    }

    if (req.method === 'GET' && pathname === '/api/local-file') {
      const rawPath = url.searchParams.get('path') ?? ''
      const fullPath = resolveLocalFilePath(rawPath)
      if (!fullPath) {
        sendJson(res, 404, { error: `找不到本地文件：${rawPath}` })
        return
      }
      const info = await stat(fullPath).catch(() => null)
      if (!info || !info.isFile()) {
        sendJson(res, 400, { error: '目标不是普通文件' })
        return
      }
      const mime = guessMimeType(fullPath)
      const range = req.headers.range
      setCors(res)
      if (range) {
        const match = range.match(/bytes=(\d*)-(\d*)/)
        const start = match?.[1] ? Number(match[1]) : 0
        const end = match?.[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1
        if (start >= info.size || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${info.size}` })
          res.end()
          return
        }
        res.writeHead(206, {
          'Content-Type': mime,
          'Content-Range': `bytes ${start}-${end}/${info.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
          'Cache-Control': 'no-cache',
        })
        createReadStream(fullPath, { start, end }).pipe(res)
        return
      }
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(info.size),
        'Accept-Ranges': 'bytes',
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(basename(fullPath))}`,
        'Cache-Control': 'no-cache',
      })
      createReadStream(fullPath).pipe(res)
      return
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

    if (req.method === 'GET' && pathname === '/api/cli/models') {
      const tool = (url.searchParams.get('tool') || 'agy') as 'agy' | 'codex' | 'dsh' | 'custom'
      const models = await listCliModels(tool)
      sendJson(res, 200, { models })
      return
    }

    // --- ACP (Agent Client Protocol) Detection & Test ---
    if (req.method === 'GET' && pathname === '/api/acp/detect') {
      const agents = await detectInstalledAcpAgents()
      sendJson(res, 200, { agents })
      return
    }

    if (req.method === 'POST' && pathname === '/api/acp/test') {
      const body = (await readJsonBody(req)) as { acp?: AcpConfig } | null
      if (!body?.acp?.command?.trim()) {
        sendJson(res, 400, { ok: false, detail: '缺少 ACP 启动命令' })
        return
      }
      const result = await testAcpConnection(body.acp)
      sendJson(res, result.ok ? 200 : 400, result)
      return
    }

    if (req.method === 'POST' && pathname === '/api/acp/models') {
      const body = (await readJsonBody(req)) as { acp?: AcpConfig } | null
      if (!body?.acp?.command?.trim()) {
        sendJson(res, 400, { models: [], error: '缺少 ACP 启动命令' })
        return
      }
      const result = await listAcpModels(body.acp)
      sendJson(res, 200, result)
      return
    }

    // --- TTS (Edge Neural Voices & Preview) ---
    if (req.method === 'GET' && pathname === '/api/tts/voices') {
      const refresh = url.searchParams.get('refresh') === '1'
      try {
        const voices = await listEdgeVoices(refresh)
        sendJson(res, 200, { voices })
      } catch (err) {
        sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/tts/preview') {
      const body = (await readJsonBody(req)) as
        | {
            protocol?: 'edge' | 'openai-tts'
            text?: string
            voice?: string
            rate?: string
            pitch?: string
            baseURL?: string
            apiKeyEnv?: string
            apiKey?: string
            model?: string
          }
        | undefined
      try {
        const text = body?.text || '你好，这是语音合成音色试听。'
        const audio =
          body?.protocol === 'openai-tts'
            ? await synthesizeOpenAiTts({
                text,
                baseURL: body.baseURL || '',
                apiKey:
                  body.apiKey?.trim() ||
                  (body.apiKeyEnv ? resolveCredential(body.apiKeyEnv) ?? '' : ''),
                model: body.model,
                voice: body.voice,
              })
            : await synthesizeEdgeTts({
                text,
                voice: body?.voice,
                rate: body?.rate,
                pitch: body?.pitch,
              })
        setCors(res)
        res.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': String(audio.byteLength),
          'Cache-Control': 'no-cache',
        })
        res.end(audio)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- Video Editor FFmpeg Render ---
    if (req.method === 'POST' && pathname === '/api/video-editor/render') {
      const body = (await readJsonBody(req)) as
        | { project?: Parameters<typeof renderVideoEditorProject>[0]['project']; nodeTitle?: string }
        | undefined
      if (!body?.project) {
        sendJson(res, 400, { error: '缺少剪辑工程数据 project' })
        return
      }
      try {
        const result = await renderVideoEditorProject({
          project: body.project,
          nodeTitle: body.nodeTitle,
        })
        sendJson(res, 200, { ok: true, ...result })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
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

    // --- AI JSON Visual Table Config ---
    if (req.method === 'POST' && pathname === '/api/ai/json-visual-config') {
      const input = (await readJsonBody(req)) as JsonVisualConfigRequest
      try {
        const config = await generateJsonVisualConfig(input)
        sendJson(res, 200, { config })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- AI API Request Config ---
    if (req.method === 'POST' && pathname === '/api/ai/api-request-config') {
      const input = (await readJsonBody(req)) as ApiRequestConfigAiRequest
      try {
        const config = await generateApiRequestConfig(input)
        sendJson(res, 200, { config })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- AI API Node ReAct Agent ---
    if (req.method === 'POST' && pathname === '/api/ai/api-node-agent') {
      const input = (await readJsonBody(req)) as ApiNodeAgentRequest
      try {
        const result = await runApiNodeReactAgent(input)
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- Motion Canvas Storyboard Compile / Standalone HTML Bundle / MP4 Render ---
    if (req.method === 'POST' && pathname === '/api/motion-canvas/compile') {
      try {
        const body = (await readJsonBody(req)) as { code?: string }
        const resData = await compileMotionCanvasScene(String(body?.code ?? ''))
        sendJson(res, 200, resData)
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/motion-canvas/bundle-html') {
      try {
        const body = (await readJsonBody(req)) as {
          title?: string
          width?: number
          height?: number
          fps?: number
          subtitleGapMs?: number
          background?: string
          bgmUrl?: string
          bgmVolume?: number
          sfxVolume?: number
          scenes?: MotionCanvasSceneInput[]
        }
        const resData = await bundleMotionCanvasHtml({
          title: body?.title,
          width: body?.width,
          height: body?.height,
          fps: body?.fps,
          subtitleGapMs: body?.subtitleGapMs,
          background: body?.background,
          bgmUrl: body?.bgmUrl,
          bgmVolume: body?.bgmVolume,
          sfxVolume: body?.sfxVolume,
          scenes: Array.isArray(body?.scenes) ? body.scenes : [],
        })
        sendJson(res, 200, resData)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/motion-canvas/render-mp4-parallel') {
      try {
        const body = (await readJsonBody(req)) as {
          htmlUrl?: string
          title?: string
          workerCount?: number
        }
        const htmlUrl = String(body?.htmlUrl ?? '').trim()
        if (!htmlUrl) {
          sendJson(res, 400, { error: '缺少 htmlUrl 参数' })
          return
        }
        const status = startHeadlessParallelRender({
          htmlUrl,
          title: body?.title,
          serverOrigin: `http://${HOST}:${PORT}`,
          workerCount: typeof body?.workerCount === 'number' ? body.workerCount : undefined,
        })
        sendJson(res, 200, status)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'GET' && pathname === '/api/motion-canvas/render-mp4-parallel/status') {
      const jobId = url.searchParams.get('jobId') ?? ''
      const status = getHeadlessRenderStatus(jobId)
      if (!status) {
        sendJson(res, 404, { error: '未找到渲染任务' })
        return
      }
      sendJson(res, 200, status)
      return
    }

    if (req.method === 'POST' && pathname === '/api/motion-canvas/render-mp4-parallel/abort') {
      const jobId = url.searchParams.get('jobId') ?? ''
      sendJson(res, 200, { ok: abortHeadlessRender(jobId) })
      return
    }

    if (req.method === 'GET' && pathname === '/api/motion-canvas/render-worker') {
      const jobId = url.searchParams.get('jobId') ?? ''
      const seg = Number(url.searchParams.get('seg') ?? 0)
      const workers = Number(url.searchParams.get('workers') ?? 1)
      const html = buildHeadlessWorkerHtml(jobId, seg, workers)
      if (!html) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Render job not found')
        return
      }
      setCors(res)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(html)
      return
    }

    if (req.method === 'POST' && pathname === '/api/motion-canvas/render-worker/progress') {
      try {
        const body = (await readJsonBody(req)) as {
          jobId?: string
          seg?: number
          rendered?: number
          totalFrames?: number
          fps?: number
        }
        if (body?.jobId) {
          reportHeadlessWorkerProgress({
            jobId: body.jobId,
            seg: Number(body.seg ?? 0),
            rendered: Number(body.rendered ?? 0),
            totalFrames: typeof body.totalFrames === 'number' ? body.totalFrames : undefined,
            fps: typeof body.fps === 'number' ? body.fps : undefined,
          })
        }
        sendJson(res, 200, { ok: true })
      } catch {
        sendJson(res, 200, { ok: false })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/motion-canvas/render-worker/error') {
      try {
        const body = (await readJsonBody(req)) as { jobId?: string; seg?: number; error?: string }
        if (body?.jobId) {
          reportHeadlessWorkerError(body.jobId, Number(body.seg ?? 0), String(body.error ?? '渲染失败'))
        }
        sendJson(res, 200, { ok: true })
      } catch {
        sendJson(res, 200, { ok: false })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/motion-canvas/render-worker/done') {
      try {
        const jobId = url.searchParams.get('jobId') ?? ''
        const seg = Number(url.searchParams.get('seg') ?? 0)
        const chunks: Buffer[] = []
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        }
        const rawBody = Buffer.concat(chunks)
        let meta: { fps?: number; totalFrames?: number; audioTracks?: MotionCanvasAudioTrack[] } = {}
        let h264Buffer = rawBody
        if (rawBody.byteLength >= 4) {
          const metaLen = rawBody.readUInt32LE(0)
          if (metaLen > 0 && 4 + metaLen <= rawBody.byteLength) {
            meta = JSON.parse(rawBody.subarray(4, 4 + metaLen).toString('utf-8')) as typeof meta
            h264Buffer = rawBody.subarray(4 + metaLen)
          }
        }
        void completeHeadlessWorkerSegment({ jobId, seg, h264Buffer, meta })
        sendJson(res, 200, { ok: true })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/motion-canvas/mux-h264') {
      try {
        const chunks: Buffer[] = []
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        }
        const rawBody = Buffer.concat(chunks)
        let meta: {
          fps?: number
          frameCount?: number
          title?: string
          audioTracks?: Array<{ url: string; startSec: number; volume?: number; loop?: boolean }>
        } = {}
        let h264Buffer = rawBody

        // 新协议：body 前 4 字节为 uint32LE metaJsonLen，随后为 UTF-8 JSON，剩余为 Annex-B H.264 裸流（不受 HTTP Header 16KB 限制）
        if (req.headers['x-mc-body-meta'] === '1' && rawBody.byteLength >= 4) {
          const metaLen = rawBody.readUInt32LE(0)
          if (metaLen > 0 && 4 + metaLen <= rawBody.byteLength) {
            meta = JSON.parse(rawBody.subarray(4, 4 + metaLen).toString('utf-8')) as typeof meta
            h264Buffer = rawBody.subarray(4 + metaLen)
          }
        } else {
          const metaHeader = String(req.headers['x-mc-meta'] ?? '').trim()
          if (metaHeader) {
            meta = JSON.parse(Buffer.from(metaHeader, 'base64').toString('utf-8')) as typeof meta
          }
        }

        const out = await muxH264AnnexBToMp4({
          h264Buffer,
          fps: Number(meta.fps ?? 30) || 30,
          frameCount: Number(meta.frameCount ?? 1) || 1,
          title: meta.title,
          audioTracks: Array.isArray(meta.audioTracks) ? meta.audioTracks : undefined,
        })
        sendJson(res, 200, out)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/motion-canvas/video-session/start') {
      try {
        const body = (await readJsonBody(req)) as { fps?: number; title?: string }
        const started = await startMotionCanvasVideoSession({ fps: body?.fps, title: body?.title })
        sendJson(res, 200, started)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    const mcFramesBinMatch = pathname.match(/^\/api\/motion-canvas\/video-session\/([^/]+)\/frames-bin$/)
    if (mcFramesBinMatch && req.method === 'POST') {
      try {
        const sid = decodeURIComponent(mcFramesBinMatch[1])
        const chunks: Buffer[] = []
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        }
        const rawBuf = Buffer.concat(chunks)
        const out = await appendMotionCanvasVideoFramesBinary(sid, rawBuf)
        sendJson(res, 200, out)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    const mcFramesMatch = pathname.match(/^\/api\/motion-canvas\/video-session\/([^/]+)\/frames$/)
    if (mcFramesMatch && req.method === 'POST') {
      try {
        const sid = decodeURIComponent(mcFramesMatch[1])
        const body = (await readJsonBody(req)) as {
          frames?: Array<{ index: number; dataUrl: string }>
        }
        const out = await appendMotionCanvasVideoFrames(
          sid,
          Array.isArray(body?.frames) ? body.frames : [],
        )
        sendJson(res, 200, out)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    const mcFinishMatch = pathname.match(/^\/api\/motion-canvas\/video-session\/([^/]+)\/finish$/)
    if (mcFinishMatch && req.method === 'POST') {
      try {
        const sid = decodeURIComponent(mcFinishMatch[1])
        const body = (await readJsonBody(req).catch(() => ({}))) as {
          audioTracks?: Array<{ url: string; startSec: number; volume?: number; loop?: boolean }>
        }
        const resData = await finishMotionCanvasVideoSession(
          sid,
          Array.isArray(body?.audioTracks) ? body.audioTracks : undefined,
        )
        sendJson(res, 200, resData)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    const mcAbortMatch = pathname.match(/^\/api\/motion-canvas\/video-session\/([^/]+)\/abort$/)
    if (mcAbortMatch && req.method === 'POST') {
      const sid = decodeURIComponent(mcAbortMatch[1])
      abortMotionCanvasVideoSession(sid)
      sendJson(res, 200, { ok: true })
      return
    }

    if (req.method === 'POST' && pathname === '/api/motion-canvas/synth-sfx') {
      try {
        const body = (await readJsonBody(req).catch(() => ({}))) as {
          preset?: string
          durationSec?: number
        }
        const out = await generateSynthSfx({
          preset: body?.preset,
          durationSec: body?.durationSec,
        })
        sendJson(res, 200, out)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- Tool CLI: 抖音开放 CLI（安装 / 状态 / 扫码登录 / 退出） ---
    if (pathname.startsWith('/api/douyin/') && req.method === 'POST') {
      try {
        const body = (await readJsonBody(req).catch(() => ({}))) as { force?: boolean }
        if (pathname === '/api/douyin/install') {
          const out = await installDouyinCli(body?.force === true)
          sendJson(res, out.ok ? 200 : 500, { ...out, status: await getDouyinStatus() })
          return
        }
        if (pathname === '/api/douyin/login/begin') {
          sendJson(res, 200, await douyinLoginBegin(body?.force === true))
          return
        }
        if (pathname === '/api/douyin/login/complete') {
          sendJson(res, 200, await douyinLoginComplete())
          return
        }
        if (pathname === '/api/douyin/logout') {
          const out = await douyinLogout()
          sendJson(res, 200, { ...out, status: await getDouyinStatus() })
          return
        }
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        return
      }
    }
    if (pathname === '/api/douyin/status' && req.method === 'GET') {
      try {
        sendJson(res, 200, await getDouyinStatus())
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- Git Version Control for Canvas Storyboard ---
    if (req.method === 'POST' && pathname === '/api/git/log') {
      try {
        const body = (await readJsonBody(req).catch(() => ({}))) as {
          repoDir?: string
          branch?: string
          fallbackName?: string
          limit?: number
        }
        const out = await gitLogRepo(body ?? {})
        sendJson(res, 200, out)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/git/commit-canvas') {
      try {
        const body = (await readJsonBody(req).catch(() => ({}))) as {
          repoDir?: string
          branch?: string
          fallbackName?: string
          message?: string
          payload?: CanvasGitPayload
        }
        const out = await gitCommitCanvas({
          repoDir: body?.repoDir,
          branch: body?.branch,
          fallbackName: body?.fallbackName,
          message: body?.message ?? '',
          payload: body?.payload ?? { items: [] },
        })
        sendJson(res, 200, out)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/git/restore-canvas') {
      try {
        const body = (await readJsonBody(req).catch(() => ({}))) as {
          repoDir?: string
          fallbackName?: string
          commitHash?: string
        }
        const out = await gitRestoreCanvas({
          repoDir: body?.repoDir,
          fallbackName: body?.fallbackName,
          commitHash: body?.commitHash ?? '',
        })
        sendJson(res, 200, out)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/git/diff') {
      try {
        const body = (await readJsonBody(req).catch(() => ({}))) as {
          repoDir?: string
          fallbackName?: string
          commitHash?: string
        }
        const out = await gitDiffRepo(body ?? {})
        sendJson(res, 200, out)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- Smart Agent Multi-Turn ReAct Chat (SSE) & History Compaction ---
    if (req.method === 'POST' && pathname === '/api/agent/chat') {
      const body = (await readJsonBody(req)) as Parameters<typeof runChatAgentTurn>[0]
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      })
      const abortController = new AbortController()
      req.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort()
        }
      })
      const sendEvent = (payload: Record<string, unknown>) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(payload)}\n\n`)
        }
      }
      try {
        const result = await runChatAgentTurn(body, {
          onProgress: (logText) => sendEvent({ type: 'progress', logText }),
          onWidgetSync: (patches) => sendEvent({ type: 'widget-sync', patches }),
          abortSignal: abortController.signal,
        })
        sendEvent({ type: 'done', ...result })
      } catch (err) {
        if (!abortController.signal.aborted) {
          sendEvent({ type: 'error', error: err instanceof Error ? err.message : String(err) })
        }
      } finally {
        if (!res.writableEnded) res.end()
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/agent/system-prompt-preview') {
      try {
        const body = (await readJsonBody(req)) as Parameters<typeof previewAgentSystemPrompt>[0]
        const resData = await previewAgentSystemPrompt(body ?? {})
        sendJson(res, 200, resData)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/agent/compact') {
      const body = (await readJsonBody(req)) as Parameters<typeof runCompactChatHistory>[0]
      try {
        const result = await runCompactChatHistory(body)
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- Pi-Managed Stateful Agent Session APIs ---
    const piSessionResetMatch = pathname.match(/^\/api\/agent\/sessions\/([^/]+)\/reset$/)
    if (piSessionResetMatch && req.method === 'POST') {
      const sid = decodeURIComponent(piSessionResetMatch[1])
      resetPiSession(sid)
      sendJson(res, 200, { ok: true, sessionId: sid })
      return
    }

    const piSessionMatch = pathname.match(/^\/api\/agent\/sessions\/([^/]+)$/)
    if (piSessionMatch) {
      const sid = decodeURIComponent(piSessionMatch[1])
      if (req.method === 'GET') {
        const rec = getPiSessionRecord(sid)
        sendJson(res, 200, {
          sessionId: sid,
          exists: Boolean(rec),
          summary: rec?.summary ?? '',
          messagesCount: rec?.messages.length ?? 0,
          messages: rec?.messages ?? [],
        })
        return
      }
      if (req.method === 'DELETE') {
        deletePiSession(sid)
        sendJson(res, 200, { ok: true, sessionId: sid })
        return
      }
    }

    // --- SQLite Vector Knowledge Base CRUD & Search ---
    if (pathname === '/api/kb/docs') {
      if (req.method === 'GET') {
        const kbId = (url.searchParams.get('kbId') ?? '').trim()
        if (!kbId) {
          sendJson(res, 400, { error: '缺少 kbId 参数' })
          return
        }
        try {
          sendJson(res, 200, listKbDocuments(kbId))
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }

      if (req.method === 'POST') {
        const body = (await readJsonBody(req)) as {
          kbId?: string
          source?: string
          content?: string
          chunkSize?: number
          chunkOverlap?: number
          embedConfig?: EmbedConfig
        }
        try {
          const added = await addKbDocument({
            kbId: String(body?.kbId ?? ''),
            source: String(body?.source ?? '未命名文档'),
            content: String(body?.content ?? ''),
            chunkSize: typeof body?.chunkSize === 'number' ? body.chunkSize : 500,
            chunkOverlap: typeof body?.chunkOverlap === 'number' ? body.chunkOverlap : 80,
            embedConfig: body?.embedConfig,
          })
          const listed = listKbDocuments(String(body?.kbId ?? ''))
          sendJson(res, 200, { ok: true, doc: added.doc, ...listed })
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }

      if (req.method === 'DELETE') {
        const body = (await readJsonBody(req)) as { kbId?: string; docId?: string }
        const kbId = String(body?.kbId ?? '').trim()
        const docId = String(body?.docId ?? '').trim()
        if (!kbId || !docId) {
          sendJson(res, 400, { error: '缺少 kbId 或 docId' })
          return
        }
        try {
          const del = deleteKbDocument(kbId, docId)
          const listed = listKbDocuments(kbId)
          sendJson(res, 200, { ok: true, ...del, ...listed })
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
    }

    if (req.method === 'POST' && pathname === '/api/kb/search') {
      const body = (await readJsonBody(req)) as {
        kbId?: string
        query?: string
        topK?: number
        embedConfig?: EmbedConfig
      }
      try {
        const result = await searchKb({
          kbId: String(body?.kbId ?? ''),
          query: String(body?.query ?? ''),
          topK: typeof body?.topK === 'number' ? body.topK : 5,
          embedConfig: body?.embedConfig,
        })
        sendJson(res, 200, { ok: true, ...result })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/kb/embed/test') {
      const body = (await readJsonBody(req)) as {
        baseUrl?: string
        model?: string
        apiKey?: string
        apiKeyEnv?: string
        sampleText?: string
      }
      try {
        const result = await testEmbeddingConnection(
          {
            mode: 'api',
            baseUrl: String(body?.baseUrl ?? ''),
            model: String(body?.model ?? ''),
            apiKey: typeof body?.apiKey === 'string' ? body.apiKey : undefined,
            apiKeyEnv: typeof body?.apiKeyEnv === 'string' ? body.apiKeyEnv : undefined,
          },
          typeof body?.sampleText === 'string' ? body.sampleText : undefined,
        )
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'POST' && pathname === '/api/kb/clear') {
      const body = (await readJsonBody(req)) as { kbId?: string }
      const kbId = String(body?.kbId ?? '').trim()
      if (!kbId) {
        sendJson(res, 400, { error: '缺少 kbId' })
        return
      }
      try {
        const result = clearKbDocuments(kbId)
        sendJson(res, 200, { ok: true, ...result, docs: [], totalChunks: 0 })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- System Native Directory Picker ---
    if (req.method === 'POST' && pathname === '/api/system/pick-directory') {
      const body = (await readJsonBody(req)) as { initialDir?: string; title?: string } | undefined
      try {
        const result = await pickSystemDirectory({
          initialDir: typeof body?.initialDir === 'string' ? body.initialDir : undefined,
          title: typeof body?.title === 'string' ? body.title : undefined,
        })
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 500, {
          ok: false,
          cancelled: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
      return
    }

    // --- Skill Library (SKILL 库) CRUD & Import ---
    if (pathname === '/api/skills' && req.method === 'GET') {
      const dirParam = url.searchParams.get('dir') ?? ''
      try {
        sendJson(res, 200, { ok: true, ...listSkills(dirParam) })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/dir' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { dir?: string }
      try {
        setCustomSkillsDir(typeof body?.dir === 'string' ? body.dir : '')
        sendJson(res, 200, { ok: true, ...listSkills() })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/detail' && req.method === 'GET') {
      const id = url.searchParams.get('id') ?? ''
      const dirParam = url.searchParams.get('dir') ?? ''
      try {
        sendJson(res, 200, { ok: true, ...getSkillDetail(id, dirParam) })
      } catch (err) {
        sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/structured' && req.method === 'GET') {
      const id = url.searchParams.get('id') ?? ''
      const dirParam = url.searchParams.get('dir') ?? ''
      try {
        sendJson(res, 200, { ok: true, structured: readSkillStructured(id, dirParam) })
      } catch (err) {
        sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/translate' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as {
        id?: string
        dir?: string
        modelConfig?: {
          model: string
          modelProvider?: string
          modelProtocol?: string
          apiBaseUrl?: string
          apiKeyEnv?: string
          cliConfig?: string
          acpConfig?: string
        }
      }
      try {
        const result = await runTranslateSkill({
          skillId: String(body?.id ?? ''),
          dir: typeof body?.dir === 'string' ? body.dir : undefined,
          modelConfig: body?.modelConfig,
        })
        sendJson(res, 200, { ok: true, ...result })
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/file') {
      if (req.method === 'GET') {
        const id = url.searchParams.get('id') ?? ''
        const filePath = url.searchParams.get('path') ?? 'SKILL.md'
        const dirParam = url.searchParams.get('dir') ?? ''
        try {
          sendJson(res, 200, { ok: true, ...readSkillFile(id, filePath, dirParam) })
        } catch (err) {
          sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
      if (req.method === 'POST' || req.method === 'PUT') {
        const body = (await readJsonBody(req)) as {
          id?: string
          path?: string
          content?: string
          dir?: string
        }
        try {
          const saved = writeSkillFile(
            String(body?.id ?? ''),
            String(body?.path ?? 'SKILL.md'),
            String(body?.content ?? ''),
            typeof body?.dir === 'string' ? body.dir : undefined,
          )
          sendJson(res, 200, saved)
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
    }

    if (pathname === '/api/skills/delete' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { id?: string; dir?: string }
      try {
        const deleted = deleteSkill(
          String(body?.id ?? ''),
          typeof body?.dir === 'string' ? body.dir : undefined,
        )
        sendJson(res, 200, { ok: true, deleted })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/reveal' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { id?: string; dir?: string }
      try {
        const opened = revealSkillDir(
          typeof body?.id === 'string' && body.id.trim() ? body.id.trim() : undefined,
          typeof body?.dir === 'string' ? body.dir : undefined,
        )
        sendJson(res, 200, { ok: true, path: opened })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/tree' && req.method === 'GET') {
      const dirParam = url.searchParams.get('dir') ?? ''
      try {
        sendJson(res, 200, { ok: true, ...getSkillsRootTree(dirParam) })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/root-file') {
      if (req.method === 'GET') {
        const relPath = url.searchParams.get('path') ?? ''
        const dirParam = url.searchParams.get('dir') ?? ''
        try {
          sendJson(res, 200, { ok: true, ...readRootRelativeFile(relPath, dirParam) })
        } catch (err) {
          sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
      if (req.method === 'POST' || req.method === 'PUT') {
        const body = (await readJsonBody(req)) as {
          path?: string
          content?: string
          dir?: string
          createOnly?: boolean
        }
        try {
          sendJson(
            res,
            200,
            writeRootRelativeFile(
              String(body?.path ?? ''),
              String(body?.content ?? ''),
              typeof body?.dir === 'string' ? body.dir : undefined,
              { createOnly: Boolean(body?.createOnly) },
            ),
          )
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
    }

    if (pathname === '/api/skills/root-folder' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { path?: string; dir?: string }
      try {
        sendJson(
          res,
          200,
          createRootFolder(String(body?.path ?? ''), typeof body?.dir === 'string' ? body.dir : undefined),
        )
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/root-rename' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { path?: string; newName?: string; dir?: string }
      try {
        sendJson(
          res,
          200,
          renameRootPath(
            String(body?.path ?? ''),
            String(body?.newName ?? ''),
            typeof body?.dir === 'string' ? body.dir : undefined,
          ),
        )
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/root-delete' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { path?: string; dir?: string }
      try {
        const deleted = deleteRootPath(
          String(body?.path ?? ''),
          typeof body?.dir === 'string' ? body.dir : undefined,
        )
        sendJson(res, 200, { ok: true, deleted })
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/import/text' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as {
        name?: string
        targetDir?: string
        description?: string
        content?: string
        dir?: string
      }
      try {
        const meta = importSkillFromText({
          name: String(body?.name ?? ''),
          targetDir: typeof body?.targetDir === 'string' ? body.targetDir : undefined,
          description: typeof body?.description === 'string' ? body.description : undefined,
          content: String(body?.content ?? ''),
          dir: typeof body?.dir === 'string' ? body.dir : undefined,
        })
        sendJson(res, 200, { ok: true, skill: meta })
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/import/zip' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as {
        zipBase64?: string
        fileName?: string
        targetDir?: string
        dir?: string
      }
      try {
        const skills = await importSkillsFromZipBuffer({
          zipBase64: String(body?.zipBase64 ?? ''),
          fileName: typeof body?.fileName === 'string' ? body.fileName : undefined,
          targetDir: typeof body?.targetDir === 'string' ? body.targetDir : undefined,
          dir: typeof body?.dir === 'string' ? body.dir : undefined,
        })
        sendJson(res, 200, { ok: true, skills })
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/import/github/inspect' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { url?: string }
      try {
        const result = await inspectGithubSkills(String(body?.url ?? ''))
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/skills/import/github' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as {
        url?: string
        targetDir?: string
        dir?: string
        selectedPaths?: string[]
      }
      try {
        const skills = await importSkillsFromGithub({
          url: String(body?.url ?? ''),
          targetDir: typeof body?.targetDir === 'string' ? body.targetDir : undefined,
          dir: typeof body?.dir === 'string' ? body.dir : undefined,
          selectedPaths: Array.isArray(body?.selectedPaths) ? body.selectedPaths.map(String) : undefined,
        })
        sendJson(res, 200, { ok: true, skills })
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- 微信 iLink Bot 扫码绑定与消息收发 ---
    if (pathname === '/api/wechat/status' && req.method === 'GET') {
      const nodeId = (url.searchParams.get('nodeId') ?? 'default').trim()
      sendJson(res, 200, { ok: true, account: getWechatAccountStatus(nodeId) })
      return
    }

    if (pathname === '/api/wechat/qr/start' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { baseUrl?: string }
      try {
        const qr = await startWechatQrLogin(typeof body?.baseUrl === 'string' ? body.baseUrl : undefined)
        sendJson(res, 200, { ok: true, ...qr })
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/wechat/qr/poll' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as {
        nodeId?: string
        qrcode?: string
        baseUrl?: string
      }
      try {
        const result = await pollWechatQrStatus({
          nodeId: String(body?.nodeId ?? 'default'),
          qrcode: String(body?.qrcode ?? ''),
          baseUrl: typeof body?.baseUrl === 'string' ? body.baseUrl : undefined,
        })
        sendJson(res, 200, { ok: true, ...result })
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/wechat/unbind' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { nodeId?: string }
      sendJson(res, 200, { ok: true, account: unbindWechatAccount(String(body?.nodeId ?? 'default')) })
      return
    }

    if (pathname === '/api/wechat/updates' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { nodeId?: string }
      try {
        const result = await pollWechatUpdates(String(body?.nodeId ?? 'default'))
        sendJson(res, 200, { ok: true, ...result })
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/wechat/send' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as {
        nodeId?: string
        text?: string
        toUserId?: string
        contextToken?: string
      }
      try {
        const result = await sendWechatTextMessage({
          nodeId: String(body?.nodeId ?? 'default'),
          text: String(body?.text ?? ''),
          toUserId: typeof body?.toUserId === 'string' ? body.toUserId : undefined,
          contextToken: typeof body?.contextToken === 'string' ? body.contextToken : undefined,
        })
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // --- Task List (SQLite workflow_tasks) CRUD ---
    if (pathname === '/api/tasks') {
      if (req.method === 'GET') {
        try {
          const items = listTasks({
            tableName: url.searchParams.get('table') ?? undefined,
            state: url.searchParams.get('state') ?? undefined,
            date: url.searchParams.get('date') ?? undefined,
            keyword: url.searchParams.get('keyword') ?? undefined,
            readyOnly: url.searchParams.get('readyOnly') === '1',
            limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined,
          })
          sendJson(res, 200, { ok: true, items })
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
      if (req.method === 'POST') {
        const body = (await readJsonBody(req)) as CreateTaskInput
        try {
          const item = createTask(body ?? { table_name: '任务列表', task_name: '' })
          sendJson(res, 200, { ok: true, item })
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
    }

    if (pathname.startsWith('/api/tasks/')) {
      const taskId = decodeURIComponent(pathname.slice('/api/tasks/'.length))
      if (req.method === 'PATCH' || req.method === 'PUT') {
        const body = (await readJsonBody(req)) as UpdateTaskPatch
        try {
          const item = updateTask(taskId, body ?? {})
          if (!item) {
            sendJson(res, 404, { error: `未找到任务 ${taskId}` })
            return
          }
          sendJson(res, 200, { ok: true, item })
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
      if (req.method === 'DELETE') {
        try {
          const deleted = deleteTask(taskId)
          sendJson(res, 200, { ok: true, deleted })
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
    }

    // --- Python Scripts Directory CRUD & Manual Test Run ---
    if (pathname === '/api/python/scripts/reveal' && req.method === 'POST') {
      const body = (await readJsonBody(req)) as { dir?: string; nodeId?: string; name?: string }
      const targetDir = resolvePythonScriptsDir(
        typeof body?.dir === 'string' ? body.dir : undefined,
        typeof body?.nodeId === 'string' ? body.nodeId : undefined,
      )
      try {
        mkdirSync(targetDir, { recursive: true })
      } catch {
        /* ignore */
      }
      const safeName = typeof body?.name === 'string' ? basename(body.name.trim()) : ''
      const filePath = safeName ? join(targetDir, safeName) : ''
      const hasFile = Boolean(filePath && existsSync(filePath))
      try {
        if (process.platform === 'win32') {
          const args = hasFile ? [`/select,${filePath}`] : [targetDir]
          const child = spawn('explorer.exe', args, { detached: true, stdio: 'ignore' })
          child.unref()
        } else if (process.platform === 'darwin') {
          const args = hasFile ? ['-R', filePath] : [targetDir]
          const child = spawn('open', args, { detached: true, stdio: 'ignore' })
          child.unref()
        } else {
          const child = spawn('xdg-open', [targetDir], { detached: true, stdio: 'ignore' })
          child.unref()
        }
        sendJson(res, 200, { ok: true, path: hasFile ? filePath : targetDir })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (pathname === '/api/python/scripts') {
      if (req.method === 'GET') {
        const dirParam = url.searchParams.get('dir') ?? ''
        const nodeIdParam = url.searchParams.get('nodeId') ?? ''
        try {
          const result = await listPythonScriptsInDir(dirParam, nodeIdParam)
          sendJson(res, 200, result)
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }

      if (req.method === 'POST') {
        const body = (await readJsonBody(req)) as {
          dir?: string
          nodeId?: string
          name?: string
          code?: string
          description?: string
          previousName?: string
        }
        const name = typeof body?.name === 'string' ? body.name.trim() : ''
        const code = typeof body?.code === 'string' ? body.code : ''
        const nodeId = typeof body?.nodeId === 'string' ? body.nodeId : undefined
        if (!name) {
          sendJson(res, 400, { error: '脚本名称不能为空' })
          return
        }
        try {
          const saved = await savePythonScriptInDir({
            nodeDir: typeof body?.dir === 'string' ? body.dir : undefined,
            nodeId,
            name,
            code,
            description: typeof body?.description === 'string' ? body.description : undefined,
            previousName: typeof body?.previousName === 'string' ? body.previousName : undefined,
          })
          const listed = await listPythonScriptsInDir(
            typeof body?.dir === 'string' ? body.dir : undefined,
            nodeId,
          )
          sendJson(res, 200, { ok: true, ...saved, scripts: listed.scripts })
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }

      if (req.method === 'DELETE') {
        const body = (await readJsonBody(req)) as { dir?: string; nodeId?: string; name?: string }
        const name = typeof body?.name === 'string' ? body.name.trim() : ''
        const nodeId = typeof body?.nodeId === 'string' ? body.nodeId : undefined
        if (!name) {
          sendJson(res, 400, { error: '脚本名称不能为空' })
          return
        }
        try {
          const del = await deletePythonScriptInDir(
            typeof body?.dir === 'string' ? body.dir : undefined,
            name,
            nodeId,
          )
          const listed = await listPythonScriptsInDir(
            typeof body?.dir === 'string' ? body.dir : undefined,
            nodeId,
          )
          sendJson(res, 200, { ok: true, ...del, scripts: listed.scripts })
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
    }

    if (req.method === 'POST' && pathname === '/api/python/run') {
      const body = (await readJsonBody(req)) as {
        code?: string
        dir?: string
        stdin?: string
        args?: string[]
        timeoutMs?: number
      }
      const code = typeof body?.code === 'string' ? body.code : ''
      if (!code.trim()) {
        sendJson(res, 400, { error: '脚本内容不能为空' })
        return
      }
      try {
        const result = await runPythonScript(code, {
          dir: typeof body?.dir === 'string' ? body.dir : undefined,
          stdin: typeof body?.stdin === 'string' ? body.stdin : undefined,
          args: Array.isArray(body?.args) ? body.args.map(String) : undefined,
          timeoutMs: typeof body?.timeoutMs === 'number' ? body.timeoutMs : 30_000,
        })
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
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
