import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdDecompressSync } from 'node:zlib'
import type { CliConfig, CliToolId } from '../../src/types/model'
import type { ChatTraceEntry } from '../agent/types'
import { getCurrentNodeDirScope, resolveCachedMediaLocalPath, resolveMediaDir, resolveTempRootDir } from '../storage/mediaCache'
import { resolveEnvCredentials } from '../storage/credentials'
import { getCliMcpOutput, type CliMcpOutputType } from '../mcp/cliOutputBus'
import { syncCliAgentsMd, type CliAgentProfile } from './agentsMdSync'

export interface DetectedCli {
  tool: CliToolId
  label: string
  command: string
  path: string
  available: boolean
}

export interface CliSessionInfo {
  id: string
  title: string
  updatedAt: number
}

export interface CliModelInfo {
  id: string
  name: string
  group?: string
}

const KNOWN_CLIS: Array<{ tool: CliToolId; label: string; command: string }> = [
  { tool: 'agy', label: 'Antigravity (agy)', command: 'agy' },
  { tool: 'codex', label: 'OpenAI Codex (codex)', command: 'codex' },
  { tool: 'dsh', label: 'DSH (dsh)', command: 'dsh' },
]

const EXTRA_CLI_CANDIDATES: Partial<Record<string, string[]>> = {
  dsh: [
    'D:\\dsh\\resources\\runtime\\cli\\bin\\dsh.cmd',
    join(process.env.LOCALAPPDATA || '', 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
    join(process.env.LOCALAPPDATA || '', 'pnpm', 'bin', 'dsh.cmd'),
  ],
  agy: [join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe')],
  codex: [join(process.env.LOCALAPPDATA || '', 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')],
}

function queryWindowsRegPath(key: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile('reg', ['query', key, '/v', 'Path'], { windowsHide: true, timeout: 2000 }, (err, stdout) => {
      if (err || !stdout) {
        resolve([])
        return
      }
      const match = stdout.match(/Path\s+REG_(?:EXPAND_)?SZ\s+(.+)/i)
      if (!match?.[1]) {
        resolve([])
        return
      }
      const dirs = match[1]
        .trim()
        .split(';')
        .map((d) =>
          d
            .trim()
            .replace(/^"|"$/g, '')
            .replace(/%([^%]+)%/g, (_, name: string) => process.env[name] ?? `%${name}%`),
        )
        .filter(Boolean)
      resolve(dirs)
    })
  })
}

async function locateInWindowsRegistryPath(command: string): Promise<string> {
  if (process.platform !== 'win32') return ''
  const [userDirs, sysDirs] = await Promise.all([
    queryWindowsRegPath('HKCU\\Environment'),
    queryWindowsRegPath('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'),
  ])
  const hasExt = /\.[a-z0-9]+$/i.test(command)
  const exts = hasExt ? [''] : ['.exe', '.cmd', '.bat', '']
  for (const dir of [...userDirs, ...sysDirs]) {
    for (const ext of exts) {
      const candidate = join(dir, `${command}${ext}`)
      if (existsSync(candidate)) return candidate
    }
  }
  return ''
}

function locateBinary(command: string): Promise<string> {
  return new Promise((resolve) => {
    const checker = process.platform === 'win32' ? 'where' : 'which'
    execFile(checker, [command], { windowsHide: true, timeout: 3000 }, async (err, stdout) => {
      if (!err && stdout) {
        const lines = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
        const preferred =
          process.platform === 'win32'
            ? lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) ?? lines[0]
            : lines[0]
        if (preferred) {
          resolve(preferred)
          return
        }
      }
      // Fallback 1: check live Windows registry PATH (handles newly updated PATH before app restart)
      const fromReg = await locateInWindowsRegistryPath(command)
      if (fromReg) {
        resolve(fromReg)
        return
      }
      // Fallback 2: check known installation paths
      const extras = EXTRA_CLI_CANDIDATES[command.toLowerCase()] ?? []
      for (const candidate of extras) {
        if (candidate && existsSync(candidate)) {
          resolve(candidate)
          return
        }
      }
      resolve('')
    })
  })
}

export async function detectInstalledClis(): Promise<DetectedCli[]> {
  const results = await Promise.all(
    KNOWN_CLIS.map(async (item) => {
      const path = await locateBinary(item.command)
      return {
        ...item,
        path,
        available: Boolean(path),
      }
    }),
  )
  return results
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function lookupAgyProjectId(conversationId: string): string {
  const dbPath = join(homedir(), '.gemini', 'antigravity', 'conversation_summaries.db')
  if (!existsSync(dbPath)) return ''
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const row = db
        .prepare(`SELECT project_id FROM conversation_summaries WHERE conversation_id = ?`)
        .get(conversationId) as { project_id?: string } | undefined
      const pid = (row?.project_id ?? '').trim()
      return pid && pid !== 'outside-of-project' ? pid : ''
    } finally {
      db.close()
    }
  } catch {
    return ''
  }
}

async function listAgySessions(limit = 40): Promise<CliSessionInfo[]> {
  const dbPath = join(homedir(), '.gemini', 'antigravity', 'conversation_summaries.db')
  if (existsSync(dbPath)) {
    try {
      const db = new DatabaseSync(dbPath, { readOnly: true })
      try {
        const rows = db
          .prepare(
            `SELECT conversation_id, title, preview, last_modified_time
             FROM conversation_summaries
             WHERE (killed = 0 OR killed IS NULL)
               AND (parent_conversation_id = '' OR parent_conversation_id IS NULL)
             ORDER BY last_modified_time DESC
             LIMIT ?`,
          )
          .all(limit) as Array<{
          conversation_id: string
          title: string
          preview: string
          last_modified_time: string
        }>
        if (rows.length > 0) {
          return rows.map((r) => {
            const label = (r.title?.trim() || r.preview?.trim() || `会话 ${r.conversation_id.slice(0, 8)}`)
              .replace(/\s+/g, ' ')
              .slice(0, 48)
            const ts = Date.parse(r.last_modified_time)
            return {
              id: r.conversation_id,
              title: label,
              updatedAt: Number.isFinite(ts) && ts > 0 ? ts : Date.now(),
            }
          })
        }
      } finally {
        db.close()
      }
    } catch {
      /* fallback to scanning brain dir */
    }
  }

  const brainDir = join(homedir(), '.gemini', 'antigravity', 'brain')
  if (!existsSync(brainDir)) return []

  const entries = await readdir(brainDir, { withFileTypes: true }).catch(() => [])
  const dirs: Array<{ id: string; mtime: number; fullPath: string }> = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !UUID_RE.test(entry.name)) continue
    const fullPath = join(brainDir, entry.name)
    const info = await stat(fullPath).catch(() => null)
    if (info) {
      dirs.push({ id: entry.name, mtime: info.mtimeMs, fullPath })
    }
  }
  dirs.sort((a, b) => b.mtime - a.mtime)

  const sessions: CliSessionInfo[] = []
  for (const dir of dirs.slice(0, limit)) {
    let title = `会话 ${dir.id.slice(0, 8)}`
    const transcriptPath = join(dir.fullPath, '.system_generated', 'logs', 'transcript.jsonl')
    try {
      const raw = await readFile(transcriptPath, 'utf-8')
      const lines = raw.split(/\r?\n/).slice(0, 12)
      for (const line of lines) {
        if (!line.trim()) continue
        const obj = JSON.parse(line) as { type?: string; content?: string }
        if (obj.type === 'USER_INPUT' && obj.content?.trim()) {
          const reqMatch = obj.content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/)
          const clean = (reqMatch ? reqMatch[1] : obj.content).trim().replace(/\s+/g, ' ')
          if (clean) {
            title = clean.slice(0, 48)
            break
          }
        }
      }
    } catch {
      /* fallback to short ID */
    }
    sessions.push({ id: dir.id, title, updatedAt: dir.mtime })
  }
  return sessions
}

async function listCodexSessions(limit = 50): Promise<CliSessionInfo[]> {
  const codexRoot = join(homedir(), '.codex')
  const indexMap = new Map<string, { title: string; updatedAt: number }>()

  // 1. Read official session_index.jsonl (contains real thread_name!)
  const indexPath = join(codexRoot, 'session_index.jsonl')
  if (existsSync(indexPath)) {
    try {
      const raw = await readFile(indexPath, 'utf-8')
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue
        const obj = JSON.parse(line) as { id?: string; thread_name?: string; updated_at?: string }
        if (!obj.id) continue
        const ts = obj.updated_at ? Date.parse(obj.updated_at) : 0
        const name = (obj.thread_name ?? '').trim()
        indexMap.set(obj.id, {
          title: name || `Codex 会话 ${obj.id.slice(0, 8)}`,
          updatedAt: Number.isFinite(ts) && ts > 0 ? ts : Date.now(),
        })
      }
    } catch {
      /* ignore index read errors */
    }
  }

  // 2. Also scan ~/.codex/sessions/ for any sessions not yet in session_index.jsonl
  const sessionsDir = join(codexRoot, 'sessions')
  if (existsSync(sessionsDir)) {
    const walk = async (dir: string, depth: number) => {
      if (depth > 4) return
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const fullPath = join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(fullPath, depth + 1)
        } else if (entry.isFile() && entry.name.startsWith('rollout-')) {
          const uuidMatch = entry.name.match(
            /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
          )
          if (!uuidMatch) continue
          const id = uuidMatch[1]
          const info = await stat(fullPath).catch(() => null)
          const existing = indexMap.get(id)
          if (existing) {
            if (info && info.mtimeMs > existing.updatedAt) {
              existing.updatedAt = info.mtimeMs
            }
            continue
          }
          // Try extracting first user message from rollout file
          let title = `Codex 会话 ${id.slice(0, 8)}`
          try {
            const buf = await readFile(fullPath)
            const txt = fullPath.endsWith('.zst')
              ? zstdDecompressSync(buf).toString('utf-8')
              : buf.toString('utf-8')
            for (const line of txt.split(/\r?\n/).slice(0, 20)) {
              if (!line.trim()) continue
              const obj = JSON.parse(line) as {
                type?: string
                payload?: { role?: string; content?: Array<{ text?: string }> }
              }
              if (obj.type === 'response_item' && obj.payload?.role === 'user') {
                const text = (obj.payload.content ?? [])
                  .map((p) => p.text ?? '')
                  .join(' ')
                  .trim()
                if (text && !text.startsWith('<environment_context>')) {
                  title = text.replace(/\s+/g, ' ').slice(0, 48)
                  break
                }
              }
            }
          } catch {
            /* keep fallback */
          }
          indexMap.set(id, { title, updatedAt: info?.mtimeMs ?? Date.now() })
        }
      }
    }
    await walk(sessionsDir, 0)
  }

  return Array.from(indexMap.entries())
    .map(([id, meta]) => ({ id, title: meta.title, updatedAt: meta.updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit)
}

async function listDshSessions(limit = 50): Promise<CliSessionInfo[]> {
  const dshRoot = join(homedir(), '.dsh')
  const metaMap = new Map<string, { title: string; cwdName: string; updatedAt: number; blank: boolean }>()

  const ingestSessionRec = (
    id: string,
    rec: {
      identity?: { createdAt?: number; cwd?: string }
      rows?: {
        title?: { val?: string | null }
        sessionListMetadata?: { val?: { blank?: boolean; lastPromptAt?: number | null } }
      }
    },
  ) => {
    const rawTitle = rec.rows?.title?.val?.trim() ?? ''
    const blank = rec.rows?.sessionListMetadata?.val?.blank === true
    const ts =
      rec.rows?.sessionListMetadata?.val?.lastPromptAt ??
      rec.identity?.createdAt ??
      0
    const cwdName = rec.identity?.cwd ? basename(rec.identity.cwd) : ''
    metaMap.set(id, {
      title: rawTitle,
      cwdName,
      updatedAt: Number(ts) || 0,
      blank,
    })
  }

  // 1. Read ~/.dsh/storages/session_projcache.json (contains real session titles!)
  const projCacheFile = join(dshRoot, 'storages', 'session_projcache.json')
  if (existsSync(projCacheFile)) {
    try {
      const parsed = JSON.parse(await readFile(projCacheFile, 'utf-8')) as {
        tables?: { sessions?: Record<string, Parameters<typeof ingestSessionRec>[1]> }
      }
      for (const [id, rec] of Object.entries(parsed.tables?.sessions ?? {})) {
        ingestSessionRec(id, rec)
      }
    } catch {
      /* ignore */
    }
  }

  // 2. Also read per-session projection cache files (version 7 wraps inside `record`)
  const projSessionsDir = join(dshRoot, 'storages', 'session_projcache', 'sessions')
  if (existsSync(projSessionsDir)) {
    const files = await readdir(projSessionsDir).catch(() => [])
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      try {
        const parsed = JSON.parse(
          await readFile(join(projSessionsDir, file), 'utf-8'),
        ) as {
          id?: string
          record?: Parameters<typeof ingestSessionRec>[1]
        } & Parameters<typeof ingestSessionRec>[1]
        const id = parsed.id || file.replace(/\.json$/, '')
        ingestSessionRec(id, parsed.record ?? parsed)
      } catch {
        /* ignore */
      }
    }
  }

  // 3. Merge with ~/.dsh/sessions/ directory timestamps
  const sessionsDir = join(dshRoot, 'sessions')
  if (existsSync(sessionsDir)) {
    const workspaceDirs = await readdir(sessionsDir, { withFileTypes: true }).catch(() => [])
    for (const ws of workspaceDirs) {
      if (!ws.isDirectory()) continue
      const wsPath = join(sessionsDir, ws.name)
      const wsLabel = ws.name.replace(/^--+|--+$/g, '').split('-').slice(-1)[0] || ws.name
      const sDirs = await readdir(wsPath, { withFileTypes: true }).catch(() => [])
      for (const sDir of sDirs) {
        if (!sDir.isDirectory() || !sDir.name.startsWith('session-')) continue
        const sPath = join(wsPath, sDir.name)
        const files = await readdir(sPath).catch(() => [])
        const dataFile = files.find((f) => f.endsWith('.jsonl.zstd') || f.endsWith('.jsonl'))
        if (!dataFile) continue
        const info = await stat(join(sPath, dataFile)).catch(() => null)
        const existing = metaMap.get(sDir.name)
        if (existing) {
          if (info && info.mtimeMs > existing.updatedAt) {
            existing.updatedAt = info.mtimeMs
          }
          if (!existing.cwdName) existing.cwdName = wsLabel
        } else {
          metaMap.set(sDir.name, {
            title: '',
            cwdName: wsLabel,
            updatedAt: info?.mtimeMs ?? 0,
            blank: false,
          })
        }
      }
    }
  }

  // Prefer non-blank sessions with real titles, sorted newest first
  return Array.from(metaMap.entries())
    .filter(([, meta]) => !meta.blank || Boolean(meta.title))
    .map(([id, meta]) => {
      const prefix = meta.cwdName ? `[${meta.cwdName}] ` : ''
      const label = meta.title || `会话 ${id.slice(8, 16)}`
      return {
        id,
        title: `${prefix}${label}`.slice(0, 60),
        updatedAt: meta.updatedAt,
      }
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit)
}

export async function listCliSessions(tool: CliToolId): Promise<CliSessionInfo[]> {
  if (tool === 'agy') return listAgySessions()
  if (tool === 'codex') return listCodexSessions()
  if (tool === 'dsh') return listDshSessions()
  return []
}

export interface CliSessionMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  reasoning?: string
  toolCalls?: CliToolCallTrace[]
  traceTimeline?: ChatTraceEntry[]
  at: number
}

function isSystemInjectedUserText(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  return (
    /^<(environment_context|app-context|INSTRUCTIONS|AGENTS\.md|multi_agent_role|multi_agent_mode|command_sessions|turn_aborted|permissions instructions)[\s>]/i.test(
      t,
    ) || t.startsWith('# AGENTS.md instructions')
  )
}

function extractTextFromBlocks(content: unknown): string {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const item of content) {
    if (typeof item === 'string') {
      if (item.trim()) parts.push(item.trim())
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>
      const type = String(rec.type ?? '').toLowerCase()
      if (type === 'thinking' || type === 'reasoning' || type === 'tool_use' || type === 'tool_result') {
        continue
      }
      const txt = typeof rec.text === 'string' ? rec.text : typeof rec.content === 'string' ? rec.content : ''
      if (txt.trim()) parts.push(txt.trim())
    }
  }
  return parts.join('\n').trim()
}

async function readCodexSessionHistory(sessionId: string, limit: number): Promise<CliSessionMessage[]> {
  const sessionsDir = join(homedir(), '.codex', 'sessions')
  if (!existsSync(sessionsDir)) return []
  let targetFile = ''
  const walk = async (dir: string, depth: number) => {
    if (depth > 4 || targetFile) return
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (targetFile) return
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1)
      } else if (entry.isFile() && entry.name.startsWith('rollout-') && entry.name.includes(sessionId)) {
        targetFile = fullPath
        return
      }
    }
  }
  await walk(sessionsDir, 0)
  if (!targetFile) return []

  const buf = await readFile(targetFile).catch(() => null)
  if (!buf) return []
  const raw = targetFile.endsWith('.zst') ? zstdDecompressSync(buf).toString('utf-8') : buf.toString('utf-8')

  const messages: CliSessionMessage[] = []
  let pendingReasoning: string[] = []
  let pendingTools: CliToolCallTrace[] = []
  let pendingTimeline: ChatTraceEntry[] = []
  const toolByCallId = new Map<string, { tc: CliToolCallTrace; tl: ChatTraceEntry }>()

  const resetTrace = () => {
    pendingReasoning = []
    pendingTools = []
    pendingTimeline = []
    toolByCallId.clear()
  }

  let idx = 0
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    let obj: Record<string, unknown>
    try {
      obj = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (obj.type !== 'response_item') continue
    const payload = (obj.payload && typeof obj.payload === 'object' ? obj.payload : null) as Record<string, unknown> | null
    if (!payload) continue
    const ts = typeof obj.timestamp === 'string' ? Date.parse(obj.timestamp) || Date.now() : Date.now()
    const pType = String(payload.type ?? '')

    if (pType === 'message') {
      const role = String(payload.role ?? '')
      if (role === 'user') {
        const text = extractTextFromBlocks(payload.content)
        if (!text || isSystemInjectedUserText(text)) continue
        resetTrace()
        messages.push({ id: `codex-u-${++idx}`, role: 'user', text, at: ts })
      } else if (role === 'assistant') {
        const text = extractTextFromBlocks(payload.content)
        if (!text && pendingTools.length === 0) continue
        messages.push({
          id: `codex-a-${++idx}`,
          role: 'assistant',
          text: text || '（已执行操作）',
          ...(pendingReasoning.length > 0 ? { reasoning: pendingReasoning.join('\n').slice(-12_000) } : {}),
          ...(pendingTools.length > 0 ? { toolCalls: [...pendingTools] } : {}),
          ...(pendingTimeline.length > 0 ? { traceTimeline: [...pendingTimeline] } : {}),
          at: ts,
        })
        resetTrace()
      }
    } else if (pType === 'reasoning') {
      const summary = Array.isArray(payload.summary)
        ? (payload.summary as Array<{ text?: string }>)
            .map((s) => String(s?.text ?? '').trim())
            .filter(Boolean)
            .join('\n')
        : String(payload.text ?? '').trim()
      if (summary) {
        pendingReasoning.push(summary)
        pendingTimeline.push({
          id: `codex-th-${++idx}`,
          kind: 'thinking',
          text: summary.slice(-4000),
          status: 'done',
          startedAt: ts,
          endedAt: ts,
        })
      }
    } else if (pType === 'function_call' || pType === 'custom_tool_call') {
      const callId = String(payload.call_id ?? `call-${++idx}`)
      const name = String(payload.name ?? 'tool')
      const argsRaw = payload.arguments ?? payload.input ?? ''
      const args = (typeof argsRaw === 'string' ? argsRaw : JSON.stringify(argsRaw)).trim().slice(0, 600)
      const tc: CliToolCallTrace = {
        id: callId,
        toolName: name,
        ...(args ? { args } : {}),
        status: 'done',
        startedAt: ts,
        endedAt: ts,
      }
      const tl: ChatTraceEntry = { ...tc, id: `tl-${callId}`, kind: 'tool' }
      pendingTools.push(tc)
      pendingTimeline.push(tl)
      toolByCallId.set(callId, { tc, tl })
    } else if (pType === 'function_call_output' || pType === 'custom_tool_call_output') {
      const callId = String(payload.call_id ?? '')
      const found = toolByCallId.get(callId)
      if (found) {
        const outRaw = payload.output ?? ''
        const out = (typeof outRaw === 'string' ? outRaw : JSON.stringify(outRaw)).trim().slice(0, 1200)
        if (out) {
          found.tc.result = out
          found.tl.result = out
        }
        found.tc.endedAt = ts
        found.tl.endedAt = ts
      }
    }
  }
  return messages.slice(-limit)
}

async function readAgySessionHistory(sessionId: string, limit: number): Promise<CliSessionMessage[]> {
  const transcriptPath = join(
    homedir(),
    '.gemini',
    'antigravity',
    'brain',
    sessionId,
    '.system_generated',
    'logs',
    'transcript.jsonl',
  )
  if (!existsSync(transcriptPath)) return []
  const raw = await readFile(transcriptPath, 'utf-8').catch(() => '')
  if (!raw) return []

  const messages: CliSessionMessage[] = []
  let pendingReasoning: string[] = []
  let pendingTools: CliToolCallTrace[] = []
  let pendingTimeline: ChatTraceEntry[] = []

  const resetTrace = () => {
    pendingReasoning = []
    pendingTools = []
    pendingTimeline = []
  }

  let idx = 0
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    let obj: Record<string, unknown>
    try {
      obj = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const ts = typeof obj.created_at === 'string' ? Date.parse(obj.created_at) || Date.now() : Date.now()
    if (obj.type === 'USER_INPUT') {
      const rawContent = String(obj.content ?? '')
      const reqMatch = rawContent.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/)
      const text = (reqMatch ? reqMatch[1] : rawContent).trim()
      if (!text) continue
      resetTrace()
      messages.push({ id: `agy-u-${++idx}`, role: 'user', text, at: ts })
    } else if (obj.type === 'PLANNER_RESPONSE') {
      const thinking = String(obj.thinking ?? '').trim()
      if (thinking) {
        pendingReasoning.push(thinking)
        pendingTimeline.push({
          id: `agy-th-${++idx}`,
          kind: 'thinking',
          text: thinking.slice(-4000),
          status: 'done',
          startedAt: ts,
          endedAt: ts,
        })
      }
      if (Array.isArray(obj.tool_calls)) {
        for (const rawTc of obj.tool_calls) {
          if (!rawTc || typeof rawTc !== 'object') continue
          const tObj = rawTc as Record<string, unknown>
          const name = String(tObj.name ?? tObj.tool_name ?? 'tool')
          const argsRaw = tObj.arguments ?? tObj.args ?? tObj.input ?? ''
          const args = (typeof argsRaw === 'string' ? argsRaw : JSON.stringify(argsRaw)).trim().slice(0, 600)
          const tcId = String(tObj.id ?? `agy-tc-${++idx}`)
          const tc: CliToolCallTrace = {
            id: tcId,
            toolName: name,
            ...(args ? { args } : {}),
            status: 'done',
            startedAt: ts,
            endedAt: ts,
          }
          pendingTools.push(tc)
          pendingTimeline.push({ ...tc, id: `tl-${tcId}`, kind: 'tool' })
        }
      }
      const content = String(obj.content ?? obj.response ?? '').trim()
      if (content) {
        messages.push({
          id: `agy-a-${++idx}`,
          role: 'assistant',
          text: content,
          ...(pendingReasoning.length > 0 ? { reasoning: pendingReasoning.join('\n').slice(-12_000) } : {}),
          ...(pendingTools.length > 0 ? { toolCalls: [...pendingTools] } : {}),
          ...(pendingTimeline.length > 0 ? { traceTimeline: [...pendingTimeline] } : {}),
          at: ts,
        })
        resetTrace()
      }
    }
  }
  return messages.slice(-limit)
}

async function readDshSessionHistory(sessionId: string, limit: number): Promise<CliSessionMessage[]> {
  const sessionsDir = join(homedir(), '.dsh', 'sessions')
  if (!existsSync(sessionsDir)) return []
  let targetFile = ''
  const wsDirs = await readdir(sessionsDir, { withFileTypes: true }).catch(() => [])
  for (const ws of wsDirs) {
    if (!ws.isDirectory() || targetFile) continue
    const candidateDir = join(sessionsDir, ws.name, sessionId)
    if (!existsSync(candidateDir)) continue
    const files = await readdir(candidateDir).catch(() => [])
    const dataFile = files.find((f) => f.endsWith('.jsonl.zstd') || f.endsWith('.jsonl'))
    if (dataFile) {
      targetFile = join(candidateDir, dataFile)
      break
    }
  }
  if (!targetFile) return []

  const buf = await readFile(targetFile).catch(() => null)
  if (!buf) return []
  const raw = targetFile.endsWith('.zstd') ? zstdDecompressSync(buf).toString('utf-8') : buf.toString('utf-8')

  const messages: CliSessionMessage[] = []
  let idx = 0
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    let obj: Record<string, unknown>
    try {
      obj = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const msg = (obj.message && typeof obj.message === 'object' ? obj.message : obj) as Record<string, unknown>
    const role = String(msg.role ?? '')
    if (role !== 'user' && role !== 'assistant') continue
    const ts = Number(obj.timestamp ?? obj.createdAt ?? msg.timestamp ?? Date.now()) || Date.now()
    const text = extractTextFromBlocks(msg.content ?? msg.text)
    if (!text) continue
    messages.push({
      id: `dsh-${role[0]}-${++idx}`,
      role,
      text,
      at: ts,
    })
  }
  return messages.slice(-limit)
}

export async function readCliSessionHistory(
  tool: CliToolId,
  sessionId: string,
  limit = 80,
): Promise<CliSessionMessage[]> {
  const sid = sessionId.trim()
  if (!sid) return []
  if (tool === 'codex') return readCodexSessionHistory(sid, limit)
  if (tool === 'agy') return readAgySessionHistory(sid, limit)
  if (tool === 'dsh') return readDshSessionHistory(sid, limit)
  return []
}

let inFlightAgyModels: Promise<CliModelInfo[]> | null = null

async function listAgyModels(customCommand?: string): Promise<CliModelInfo[]> {
  if (!customCommand && inFlightAgyModels) return inFlightAgyModels
  const run = (async () => {
    const rawCmd = customCommand?.trim()
    const bin = rawCmd
      ? (!rawCmd.includes('/') && !rawCmd.includes('\\') ? (await locateBinary(rawCmd)) || rawCmd : rawCmd)
      : (await locateBinary('agy')) || 'agy'
    const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)
    return new Promise<CliModelInfo[]>((resolve) => {
      execFile(bin, ['models'], { timeout: 30_000, windowsHide: true, shell: useShell }, (err, stdout) => {
        if (err || !stdout) {
          resolve([])
          return
        }
        const models: CliModelInfo[] = []
        const seen = new Set<string>()
        for (const rawLine of stdout.split(/\r?\n/)) {
          const line = rawLine.trim()
          if (!line || line.toLowerCase().startsWith('fetching')) continue
          const parts = line.split('\t')
          const id = parts[0]?.trim()
          const name = parts[1]?.trim() || id
          if (!id || seen.has(id)) continue
          seen.add(id)
          models.push({ id, name })
        }
        resolve(models)
      })
    })
  })()
  if (!customCommand) {
    inFlightAgyModels = run
    run.finally(() => {
      if (inFlightAgyModels === run) inFlightAgyModels = null
    })
  }
  return run
}

async function listCodexModels(): Promise<CliModelInfo[]> {
  const codexRoot = join(homedir(), '.codex')
  const models: CliModelInfo[] = []
  const seen = new Set<string>()

  // 1. Read default model from ~/.codex/config.toml if present
  const cfgPath = join(codexRoot, 'config.toml')
  if (existsSync(cfgPath)) {
    try {
      const cfg = await readFile(cfgPath, 'utf-8')
      const m = cfg.match(/^\s*model\s*=\s*["']([^"']+)["']/m)
      if (m?.[1]) {
        const id = m[1].trim()
        seen.add(id)
        models.push({ id, name: `${id}（默认）` })
      }
    } catch {
      /* ignore */
    }
  }

  // 2. Read ~/.codex/models_cache.json
  const cachePath = join(codexRoot, 'models_cache.json')
  if (existsSync(cachePath)) {
    try {
      const parsed = JSON.parse(await readFile(cachePath, 'utf-8')) as {
        models?: Array<{ slug?: string; id?: string; display_name?: string; name?: string; visibility?: string }>
      }
      for (const item of parsed.models ?? []) {
        if (item.visibility === 'hide') continue
        const id = (item.slug || item.id || '').trim()
        if (!id || seen.has(id)) continue
        seen.add(id)
        models.push({ id, name: (item.display_name || item.name || id).trim() })
      }
    } catch {
      /* ignore */
    }
  }

  return models
}

async function listDshModels(): Promise<CliModelInfo[]> {
  const dshProfiles = join(homedir(), '.dsh', 'profiles')
  const headlessPath = join(dshProfiles, 'headless', 'cordis.patch.yml')
  const desktopPath = join(dshProfiles, 'desktop', 'cordis.patch.yml')
  const targetPath = existsSync(headlessPath) ? headlessPath : existsSync(desktopPath) ? desktopPath : ''
  if (!targetPath) return []

  const text = await readFile(targetPath, 'utf-8').catch(() => '')
  if (!text) return []

  // Indentation-aware scanner for `id: llm-pi-ai` -> `providers:` -> `<provider>:` -> `models:` -> `- id: / name:`
  const lines = text.split(/\r?\n/)
  const models: CliModelInfo[] = []
  const seen = new Set<string>()

  let inLlmPiAi = false
  let inProviders = false
  let providersIndent = -1
  let currentProvider = ''
  let currentProviderLabel = ''
  let providerIndent = -1
  let inModels = false
  let modelsIndent = -1
  let pendingId = ''
  let pendingName = ''

  const flushModel = () => {
    if (!currentProvider || !pendingId) return
    const fullId = `${currentProvider}::${pendingId}`
    if (!seen.has(fullId)) {
      seen.add(fullId)
      models.push({
        id: fullId,
        name: pendingName || pendingId,
        group: currentProviderLabel || currentProvider,
      })
    }
    pendingId = ''
    pendingName = ''
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = rawLine.length - rawLine.trimStart().length

    // Top-level patch entry
    if (indent === 0 && trimmed.startsWith('- ')) {
      flushModel()
      inLlmPiAi = /id:\s*["']?llm-pi-ai["']?(?:\s|$|#)/.test(trimmed)
      inProviders = false
      currentProvider = ''
      inModels = false
      continue
    }
    if (!inLlmPiAi) continue

    if (!inProviders) {
      if (trimmed === 'providers:') {
        inProviders = true
        providersIndent = indent
      }
      continue
    }

    if (indent <= providersIndent) {
      flushModel()
      inProviders = false
      continue
    }

    // Provider key line directly inside `providers:`
    if (providerIndent < 0 || indent === providerIndent) {
      const pMatch = trimmed.match(/^([A-Za-z0-9_.-]+):$/)
      if (pMatch) {
        flushModel()
        providerIndent = indent
        currentProvider = pMatch[1]
        currentProviderLabel = currentProvider
        inModels = false
        modelsIndent = -1
        continue
      }
    }

    if (!currentProvider) continue

    if (indent > providerIndent && !inModels) {
      const dnMatch = trimmed.match(/^displayName:\s*["']?([^"'#]+)["']?/)
      if (dnMatch) {
        currentProviderLabel = dnMatch[1].trim()
        continue
      }
      if (trimmed === 'models:') {
        inModels = true
        modelsIndent = indent
        continue
      }
    }

    if (inModels) {
      if (indent <= modelsIndent) {
        flushModel()
        inModels = false
        continue
      }
      const idMatch = trimmed.match(/^-\s*id:\s*["']?([^"'#]+)["']?/)
      if (idMatch) {
        flushModel()
        pendingId = idMatch[1].trim()
        continue
      }
      const nameMatch = trimmed.match(/^name:\s*["']?([^"'#]+)["']?/)
      if (nameMatch && pendingId && !pendingName) {
        pendingName = nameMatch[1].trim()
      }
    }
  }
  flushModel()

  return models
}

export async function listCliModels(tool: CliToolId, command?: string): Promise<CliModelInfo[]> {
  if (tool === 'agy') return listAgyModels(command)
  if (tool === 'codex') return listCodexModels()
  if (tool === 'dsh') return listDshModels()
  return []
}

function splitArgs(raw?: string): string[] {
  if (!raw?.trim()) return []
  const out: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    out.push(m[1] ?? m[2] ?? m[3])
  }
  return out
}

async function buildDshMaterialMcpPatch(): Promise<string> {
  try {
    const headlessPatchPath = join(homedir(), '.dsh', 'profiles', 'headless', 'cordis.patch.yml')
    if (existsSync(headlessPatchPath)) {
      const headlessRaw = await readFile(headlessPatchPath, 'utf-8')
      if (headlessRaw.includes('id: mcp-material')) return ''
    }
    const desktopPatchPath = join(homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml')
    if (!existsSync(desktopPatchPath)) return ''
    const desktopRaw = await readFile(desktopPatchPath, 'utf-8')
    const match = desktopRaw.match(
      /- insert:\s*\r?\n\s*- id: mcp-material[\s\S]*?(?=\r?\n-\s|\s*$)/,
    )
    return match ? `${match[0].trimEnd()}\n` : ''
  } catch {
    return ''
  }
}

/** 按节点 ID 追踪当前正在运行的 CLI 进程控制器，支持前端一键打断 */
const activeCliControllers = new Map<string, Set<AbortController>>()

export function abortCliForNode(nodeId: string): number {
  const id = String(nodeId ?? '').trim()
  if (!id) return 0
  const set = activeCliControllers.get(id)
  if (!set || set.size === 0) return 0
  let count = 0
  for (const ctrl of [...set]) {
    try {
      ctrl.abort()
      count += 1
    } catch {
      /* ignore */
    }
  }
  activeCliControllers.delete(id)
  return count
}

export interface CliToolCallTrace {
  id: string
  toolName: string
  args?: string
  result?: string
  status: 'running' | 'done' | 'error'
  startedAt: number
  endedAt?: number
}

export interface CliStreamTrace {
  reasoning: string
  toolCalls: CliToolCallTrace[]
  traceTimeline: ChatTraceEntry[]
}

const ANSI_STRIP_RE = /\x1b\[[0-9;]*[a-zA-Z]/g

function pushCliThinking(
  text: string,
  reasoningLines: string[],
  timeline: ChatTraceEntry[],
) {
  reasoningLines.push(text)
  if (reasoningLines.length > 160) {
    reasoningLines.splice(0, reasoningLines.length - 160)
  }
  const last = timeline[timeline.length - 1]
  if (last && last.kind === 'thinking' && last.status === 'running') {
    last.text = `${last.text ? `${last.text}\n` : ''}${text}`.slice(-8000)
  } else {
    timeline.push({
      id: `cli-think-${timeline.length + 1}`,
      kind: 'thinking',
      text: text.slice(-8000),
      status: 'running',
      startedAt: Date.now(),
    })
  }
}

function finalizeRunningTimelineThinking(timeline: ChatTraceEntry[]) {
  const last = timeline[timeline.length - 1]
  if (last && last.kind === 'thinking' && last.status === 'running') {
    last.status = 'done'
    last.endedAt = Date.now()
  }
}

function parseCliTraceLine(
  rawLine: string,
  toolCalls: CliToolCallTrace[],
  reasoningLines: string[],
  timeline: ChatTraceEntry[],
): boolean {
  const line = rawLine.replace(ANSI_STRIP_RE, '').trim()
  if (!line) return false
  // 过滤纯 MCP 启动噪声
  if (/^\[material-mcp\]\s*(启动|ready)/i.test(line)) return false

  // 1) 尝试解析 JSONL 事件（如 codex --json / dsh json 事件）
  if (line.startsWith('{') && line.endsWith('}')) {
    try {
      const ev = JSON.parse(line) as Record<string, unknown>
      const evType = String(ev.type ?? '').toLowerCase()
      const item = (ev.item && typeof ev.item === 'object' ? ev.item : ev) as Record<string, unknown>
      const itemType = String(item.type ?? '').toLowerCase()
      if (itemType.includes('reasoning') || evType.includes('thinking') || evType.includes('reasoning')) {
        const txt = String(item.text ?? item.content ?? item.delta ?? '').trim()
        if (txt) {
          pushCliThinking(txt, reasoningLines, timeline)
          return true
        }
      }
      if (
        itemType.includes('tool') ||
        itemType.includes('command') ||
        itemType.includes('function') ||
        evType.includes('tool')
      ) {
        finalizeRunningTimelineThinking(timeline)
        const name = String(item.name ?? item.toolName ?? item.tool ?? (itemType.includes('command') ? 'bash' : 'cli_tool'))
        const args = String(item.command ?? item.arguments ?? item.input ?? '').trim().slice(0, 600)
        const result = String(item.output ?? item.aggregated_output ?? item.result ?? '').trim().slice(0, 1200)
        const id = String(item.id ?? `cli-tc-${toolCalls.length + 1}`)
        const existing = toolCalls.find((t) => t.id === id)
        const tlExisting = timeline.find((e) => e.id === `tl-${id}`)
        const done = evType.includes('completed') || evType.includes('end') || Boolean(result)
        const now = Date.now()
        if (existing) {
          if (args) existing.args = args
          if (result) existing.result = result
          if (done) {
            existing.status = ev.isError || item.exit_code ? 'error' : 'done'
            existing.endedAt = now
          }
          if (tlExisting) {
            if (args) tlExisting.args = args
            if (result) tlExisting.result = result
            if (done) {
              tlExisting.status = existing.status
              tlExisting.endedAt = now
            }
          }
        } else {
          for (const prev of toolCalls) {
            if (prev.status === 'running') {
              prev.status = 'done'
              prev.endedAt = now
            }
          }
          for (const prev of timeline) {
            if (prev.status === 'running') {
              prev.status = 'done'
              prev.endedAt = now
            }
          }
          const rec: CliToolCallTrace = {
            id,
            toolName: name,
            ...(args ? { args } : {}),
            ...(result ? { result } : {}),
            status: done ? 'done' : 'running',
            startedAt: now,
            ...(done ? { endedAt: now } : {}),
          }
          toolCalls.push(rec)
          timeline.push({ ...rec, id: `tl-${id}`, kind: 'tool' })
        }
        return true
      }
    } catch {
      /* not JSON */
    }
  }

  // 2) 常见 CLI 工具调用文本行识别（exec / Bash(...) / Read(...) / Edit(...) / Grep(...) / [tool] ...）
  const fnMatch =
    /^(?:[•▸▶→-]\s*)?(?:tool[:\s]+|calling\s+|\[tool\]\s*)?(read|write|edit|grep|find|ls|bash|exec|shell|search|fetch|run_command|read_file|edit_file|write_file)\s*(?:\((.+)\)|[:\s]+(.+))$/i.exec(
      line,
    )
  if (fnMatch) {
    const now = Date.now()
    finalizeRunningTimelineThinking(timeline)
    for (const prev of toolCalls) {
      if (prev.status === 'running') {
        prev.status = 'done'
        prev.endedAt = now
      }
    }
    for (const prev of timeline) {
      if (prev.status === 'running') {
        prev.status = 'done'
        prev.endedAt = now
      }
    }
    const id = `cli-tc-${toolCalls.length + 1}`
    const rec: CliToolCallTrace = {
      id,
      toolName: fnMatch[1],
      args: (fnMatch[2] || fnMatch[3] || '').trim().slice(0, 600),
      status: 'running',
      startedAt: now,
    }
    toolCalls.push(rec)
    timeline.push({ ...rec, id: `tl-${id}`, kind: 'tool' })
    return true
  }

  // 3) 其余 stderr 进度/思考行归入思考与执行过程
  pushCliThinking(line, reasoningLines, timeline)
  return true
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp)$/i
const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|mp4|mov|webm|mkv|avi|mp3|wav|m4a|ogg|flac|aac|pdf)$/i

function resolveCreateFlowMcpUrl(): string {
  const host = process.env.CREATEFLOW_HOST || '127.0.0.1'
  const port = Number(process.env.CREATEFLOW_PORT || 8188)
  return `http://${host}:${port}/mcp`
}

function prepareMediaInputsForCli(mediaInputs?: string[]): {
  imageFiles: string[]
  mediaPromptBlock: string
} {
  if (!mediaInputs || mediaInputs.length === 0) {
    return { imageFiles: [], mediaPromptBlock: '' }
  }
  const imageFiles: string[] = []
  const lines: string[] = []
  for (const rawItem of mediaInputs) {
    const item = String(rawItem ?? '').trim()
    if (!item) continue
    const cachedLocal = resolveCachedMediaLocalPath(item)
    if (cachedLocal && existsSync(cachedLocal)) {
      if (IMAGE_EXT_RE.test(cachedLocal) && !imageFiles.includes(cachedLocal)) {
        imageFiles.push(cachedLocal)
      }
      lines.push(`- [本地媒体文件] ${cachedLocal}`)
      continue
    }
    if (existsSync(item)) {
      if (IMAGE_EXT_RE.test(item) && !imageFiles.includes(item)) {
        imageFiles.push(item)
      }
      lines.push(`- [本地文件] ${item}`)
      continue
    }
    if (/^https?:\/\//i.test(item) && MEDIA_EXT_RE.test(item.split('?')[0])) {
      lines.push(`- [媒体链接] ${item}`)
      continue
    }
    lines.push(item)
  }
  if (lines.length === 0) return { imageFiles, mediaPromptBlock: '' }
  return {
    imageFiles,
    mediaPromptBlock: `[输入多媒体内容]\n${lines.join('\n')}`,
  }
}

export async function runCliPrompt(options: {
  cli: CliConfig
  prompt: string
  mediaInputs?: string[]
  mcpNodeId?: string
  agentProfile?: CliAgentProfile
  onStreamText?: (fullText: string) => void
  onTraceUpdate?: (trace: CliStreamTrace) => void
  onSessionId?: (sessionId: string) => void
  timeoutMs?: number
  abortSignal?: AbortSignal
  nodeId?: string
}): Promise<{
  text: string
  commandLabel: string
  sessionId?: string
  mcpOutput?: string
  mcpOutputType?: CliMcpOutputType
  mcpOutputSummary?: string
  reasoning?: string
  toolCalls?: CliToolCallTrace[]
  traceTimeline?: ChatTraceEntry[]
}> {
  const {
    cli,
    prompt,
    mediaInputs,
    mcpNodeId,
    agentProfile,
    onStreamText,
    onTraceUpdate,
    onSessionId,
    timeoutMs = 300_000,
    nodeId,
  } = options
  const runStartedAt = Date.now()
  const { imageFiles, mediaPromptBlock } = prepareMediaInputsForCli(mediaInputs)
  const effectiveMcpNodeId = String(mcpNodeId ?? '').trim()
  if (effectiveMcpNodeId && agentProfile) {
    try {
      await syncCliAgentsMd({
        cwd: cli.cwd,
        nodeId: effectiveMcpNodeId,
        profile: agentProfile,
      })
    } catch {
      /* ignore AGENTS.md write failure so CLI still runs */
    }
  }
  const mcpHint = effectiveMcpNodeId
    ? `\n\n[CreateFlow MCP 通道]\n当前 Cli端 节点 ID: "${effectiveMcpNodeId}"（工作目录 AGENTS.md 的「## 工作流规划」已同步完整系统提示词与协作规范）。\n- 操作已连入的组件工具（JSON 预览/记忆/文本树/任务列表等）：先调用 \`list_node_tools({ nodeId: "${effectiveMcpNodeId}" })\`，再调用 \`call_node_tool({ nodeId: "${effectiveMcpNodeId}", toolName: "...", args: { ... } })\`\n- 回传下游输出：调用 \`cli_submit_output({ nodeId: "${effectiveMcpNodeId}", output: "...", outputType: "MEDIA|TEXT|IMAGE|VIDEO|AUDIO" })\`\n- 向父节点汇报：调用 \`report_to_parent({ nodeId: "${effectiveMcpNodeId}", parentName?, message: "...", ok: true })\`\n- 向互联智能体发消息：调用 \`send_agent_message({ nodeId: "${effectiveMcpNodeId}", agentName: "...", message: "..." })\``
    : ''
  const composedPrompt = [mediaPromptBlock, prompt.trim()].filter(Boolean).join('\n\n') + mcpHint
  const nodeKey = String(nodeId ?? '').trim()
  const localCtrl = nodeKey ? new AbortController() : null
  const externalSignal = options.abortSignal ?? getCurrentNodeDirScope()?.signal
  const onExternalAbort = () => localCtrl?.abort()
  if (localCtrl) {
    let set = activeCliControllers.get(nodeKey)
    if (!set) {
      set = new Set()
      activeCliControllers.set(nodeKey, set)
    }
    set.add(localCtrl)
    if (externalSignal) {
      if (externalSignal.aborted) localCtrl.abort()
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }
  const abortSignal = localCtrl ? localCtrl.signal : externalSignal
  const releaseNodeCtrl = () => {
    if (localCtrl) {
      externalSignal?.removeEventListener('abort', onExternalAbort)
      const set = activeCliControllers.get(nodeKey)
      set?.delete(localCtrl)
      if (set && set.size === 0) activeCliControllers.delete(nodeKey)
    }
  }
  if (abortSignal?.aborted) {
    releaseNodeCtrl()
    throw new Error('已取消执行')
  }
  const command = cli.command.trim() || cli.tool
  const extra = splitArgs(cli.extraArgs)

  const chosenModel = cli.model?.trim() || ''
  const rawEffort = (cli.reasoningEffort ?? '').trim().toLowerCase()
  const chosenEffort = rawEffort === 'off' ? 'none' : rawEffort
  let args: string[] = []
  let pipeStdin = true
  let structuredJsonMode = false
  let tempPatchPath: string | null = null

  if (cli.tool === 'agy') {
    const hasModelOverride = extra.some((a) => a === '--model' || a.startsWith('--model='))
    const hasEffortOverride = extra.some((a) => a === '--effort' || a.startsWith('--effort='))
    const hasFormatOverride = extra.some(
      (a) => a === '--output-format' || a.startsWith('--output-format='),
    )
    args = hasFormatOverride
      ? ['--dangerously-skip-permissions']
      : ['--output-format', 'stream-json', '--dangerously-skip-permissions']
    structuredJsonMode = !hasFormatOverride
    if (chosenModel && !hasModelOverride) {
      args.push('--model', chosenModel)
    }
    if (chosenEffort && !hasEffortOverride) {
      args.push('--effort', chosenEffort)
    }
    if (cli.sessionMode === 'continue') {
      args.push('--continue')
    } else if (cli.sessionMode === 'specific' && cli.sessionId.trim()) {
      const pid = lookupAgyProjectId(cli.sessionId.trim())
      if (pid) args.push('--project', pid)
      args.push('--conversation', cli.sessionId.trim())
    }
    args.push(...extra)
    args.push(`-p=${composedPrompt}`)
    pipeStdin = false
  } else if (cli.tool === 'codex') {
    const hasSandboxOverride = extra.some(
      (a) =>
        a === '-s' ||
        a === '--sandbox' ||
        a.startsWith('--sandbox=') ||
        a === '--dangerously-bypass-approvals-and-sandbox',
    )
    const hasModelOverride = extra.some(
      (a) => a === '-m' || a === '--model' || a.startsWith('--model='),
    )
    const hasJsonOverride = extra.some((a) => a === '--json')
    const hasEffortOverride = extra.some((a) => a.includes('model_reasoning_effort'))
    const hasCreateFlowMcpOverride = extra.some((a) => a.includes('mcp_servers.createflow'))
    const sandboxArgs = hasSandboxOverride ? [] : ['--dangerously-bypass-approvals-and-sandbox']
    const modelArgs = chosenModel && !hasModelOverride ? ['-m', chosenModel] : []
    const effortArgs =
      chosenEffort && !hasEffortOverride
        ? ['-c', `model_reasoning_effort=${JSON.stringify(chosenEffort)}`]
        : []
    const jsonArgs = hasJsonOverride ? [] : ['--json']
    const mcpArgs =
      effectiveMcpNodeId && !hasCreateFlowMcpOverride
        ? ['-c', `mcp_servers.createflow.url=${JSON.stringify(resolveCreateFlowMcpUrl())}`]
        : []
    const imageArgs = imageFiles.flatMap((img) => ['-i', img])
    structuredJsonMode = true
    if (cli.sessionMode === 'specific' && cli.sessionId.trim()) {
      args = [
        'exec',
        'resume',
        '--skip-git-repo-check',
        ...jsonArgs,
        ...mcpArgs,
        ...effortArgs,
        ...imageArgs,
        ...sandboxArgs,
        ...modelArgs,
        ...extra,
        cli.sessionId.trim(),
        '-',
      ]
    } else if (cli.sessionMode === 'continue') {
      args = [
        'exec',
        'resume',
        '--skip-git-repo-check',
        '--last',
        ...jsonArgs,
        ...mcpArgs,
        ...effortArgs,
        ...imageArgs,
        ...sandboxArgs,
        ...modelArgs,
        ...extra,
        '-',
      ]
    } else {
      args = [
        'exec',
        '--skip-git-repo-check',
        ...jsonArgs,
        ...mcpArgs,
        ...effortArgs,
        ...imageArgs,
        ...sandboxArgs,
        ...modelArgs,
        ...extra,
        '-',
      ]
    }
    pipeStdin = true
  } else if (cli.tool === 'dsh') {
    const hasPermissionOverride = extra.some(
      (a) => a === '--permission-mode' || a.startsWith('--permission-mode='),
    )
    const hasJsonOverride = extra.some((a) => a === '--json')
    const patchBlocks: string[] = []
    if (chosenModel || chosenEffort) {
      const cfgLines: string[] = []
      if (chosenModel) {
        const sepIdx = chosenModel.indexOf('::')
        if (sepIdx > 0) cfgLines.push(`    provider: ${JSON.stringify(chosenModel.slice(0, sepIdx))}`)
        const modelId = sepIdx > 0 ? chosenModel.slice(sepIdx + 2) : chosenModel
        cfgLines.push(`    model: ${JSON.stringify(modelId)}`)
      }
      if (chosenEffort) {
        cfgLines.push(`    reasoningEffort: ${JSON.stringify(chosenEffort)}`)
      }
      patchBlocks.push(`- id: agent-default-model\n  config:\n${cfgLines.join('\n')}\n`)
    }
    const mcpPatch = await buildDshMaterialMcpPatch()
    if (mcpPatch) patchBlocks.push(mcpPatch)

    const patchArgs: string[] = []
    if (patchBlocks.length > 0) {
      tempPatchPath = join(resolveTempRootDir(), `createflow-dsh-patch-${randomBytes(6).toString('hex')}.yml`)
      await writeFile(tempPatchPath, patchBlocks.join('\n'), 'utf-8')
      patchArgs.push('--patch', tempPatchPath)
    }
    args = [
      '--profile',
      'headless',
      ...(hasJsonOverride ? [] : ['--json']),
      ...patchArgs,
      ...(hasPermissionOverride ? [] : ['--permission-mode', 'danger-full-access']),
      '--approval-policy',
      'never',
    ]
    structuredJsonMode = true
    if (cli.sessionMode === 'specific' && cli.sessionId.trim()) {
      args.push('--session-id', cli.sessionId.trim())
    } else if (cli.sessionMode === 'continue') {
      const latest = (await listDshSessions(1))[0]
      if (latest) {
        args.push('--session-id', latest.id)
      }
    }
    args.push(...extra)
    args.push('-')
    pipeStdin = true
  } else {
    // custom CLI: support {prompt}, {session}, {model} placeholders in extraArgs, else pipe prompt to stdin
    let usedPromptPlaceholder = false
    args = extra.map((arg) => {
      if (arg.includes('{prompt}')) {
        usedPromptPlaceholder = true
        return arg.replaceAll('{prompt}', composedPrompt)
      }
      if (arg.includes('{session}')) {
        return arg.replaceAll('{session}', cli.sessionId.trim())
      }
      if (arg.includes('{model}')) {
        return arg.replaceAll('{model}', chosenModel)
      }
      if (arg.includes('{effort}')) {
        return arg.replaceAll('{effort}', chosenEffort)
      }
      return arg
    })
    pipeStdin = !usedPromptPlaceholder
  }

  const cleanupTempPatch = () => {
    if (tempPatchPath) {
      const p = tempPatchPath
      tempPatchPath = null
      void unlink(p).catch(() => {})
    }
  }

  const resolvedCommand =
    !command.includes('/') && !command.includes('\\')
      ? (await locateBinary(command)) || command
      : command

  return new Promise((resolve, reject) => {
    const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(resolvedCommand)
    const defaultCwd = resolveMediaDir()
    try {
      mkdirSync(defaultCwd, { recursive: true })
    } catch {
      /* ignore */
    }
    const child = spawn(resolvedCommand, args, {
      cwd: cli.cwd?.trim() || defaultCwd,
      env: { ...resolveEnvCredentials(), ...process.env },
      shell: useShell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    let stdoutLineBuf = ''
    let stderrLineBuf = ''
    let sawStructuredJson = false
    let detectedSessionId = cli.sessionMode === 'specific' ? cli.sessionId.trim() : ''
    let emittedSessionId = ''
    let streamedAssistantText = ''
    const assistantMsgById = new Map<string, string>()
    let plainStdoutFallback = ''
    const traceToolCalls: CliToolCallTrace[] = []
    const traceReasoningLines: string[] = []
    const traceTimeline: ChatTraceEntry[] = []
    let lastEmit = 0
    let lastTraceEmit = 0
    let settled = false

    const notifySessionId = (sid: string) => {
      const clean = sid.trim()
      if (!clean || clean === emittedSessionId) return
      detectedSessionId = clean
      emittedSessionId = clean
      onSessionId?.(clean)
    }

    const emitStreamText = (text: string, force = false) => {
      if (!onStreamText) return
      const now = Date.now()
      if (!force && now - lastEmit < 60) return
      lastEmit = now
      onStreamText(text)
    }

    const buildTraceSnapshot = (): CliStreamTrace => ({
      reasoning: traceReasoningLines.join('\n').slice(-12_000),
      toolCalls: traceToolCalls.map((t) => ({ ...t })),
      traceTimeline: traceTimeline.map((e) => ({ ...e })),
    })

    const emitTrace = (force = false) => {
      if (!onTraceUpdate) return
      const now = Date.now()
      if (!force && now - lastTraceEmit < 120) return
      lastTraceEmit = now
      onTraceUpdate(buildTraceSnapshot())
    }

    const upsertStructuredTool = (
      id: string,
      name: string,
      argsText: string,
      resultText: string,
      done: boolean,
      isError = false,
    ) => {
      const now = Date.now()
      finalizeRunningTimelineThinking(traceTimeline)
      const existing = traceToolCalls.find((t) => t.id === id)
      const tlExisting = traceTimeline.find((e) => e.id === `tl-${id}`)
      if (existing) {
        if (name && existing.toolName === 'cli_tool') existing.toolName = name
        if (argsText) existing.args = argsText.slice(0, 600)
        if (resultText) existing.result = resultText.slice(0, 1200)
        if (done) {
          existing.status = isError ? 'error' : 'done'
          existing.endedAt = now
        }
        if (tlExisting) {
          if (name && tlExisting.toolName === 'cli_tool') tlExisting.toolName = name
          if (argsText) tlExisting.args = argsText.slice(0, 600)
          if (resultText) tlExisting.result = resultText.slice(0, 1200)
          if (done) {
            tlExisting.status = existing.status
            tlExisting.endedAt = now
          }
        }
      } else {
        for (const prev of traceToolCalls) {
          if (prev.status === 'running') {
            prev.status = 'done'
            prev.endedAt = now
          }
        }
        for (const prev of traceTimeline) {
          if (prev.status === 'running') {
            prev.status = 'done'
            prev.endedAt = now
          }
        }
        const rec: CliToolCallTrace = {
          id,
          toolName: name || 'cli_tool',
          ...(argsText ? { args: argsText.slice(0, 600) } : {}),
          ...(resultText ? { result: resultText.slice(0, 1200) } : {}),
          status: done ? (isError ? 'error' : 'done') : 'running',
          startedAt: now,
          ...(done ? { endedAt: now } : {}),
        }
        traceToolCalls.push(rec)
        traceTimeline.push({ ...rec, id: `tl-${id}`, kind: 'tool' })
      }
      emitTrace()
    }

    const rebuildAssistantFromMap = () => {
      streamedAssistantText = Array.from(assistantMsgById.values()).filter(Boolean).join('\n\n')
      if (streamedAssistantText) emitStreamText(streamedAssistantText)
    }

    const processStructuredStdoutLine = (rawLine: string) => {
      const clean = rawLine.replace(ANSI_STRIP_RE, '').trim()
      if (!clean) return
      if (!clean.startsWith('{') || !clean.endsWith('}')) {
        plainStdoutFallback += (plainStdoutFallback ? '\n' : '') + clean
        if (!sawStructuredJson) emitStreamText(plainStdoutFallback)
        return
      }
      let ev: Record<string, unknown>
      try {
        ev = JSON.parse(clean) as Record<string, unknown>
      } catch {
        plainStdoutFallback += (plainStdoutFallback ? '\n' : '') + clean
        if (!sawStructuredJson) emitStreamText(plainStdoutFallback)
        return
      }
      sawStructuredJson = true

      // 1) Session / Conversation / Thread ID capture
      const sessionObj = ev.session && typeof ev.session === 'object' ? (ev.session as Record<string, unknown>) : null
      const stepUpdateObj =
        ev.step_update && typeof ev.step_update === 'object'
          ? (ev.step_update as Record<string, unknown>)
          : null
      const resultObj =
        ev.result && typeof ev.result === 'object' ? (ev.result as Record<string, unknown>) : null
      const sidCandidate =
        ev.thread_id ??
        ev.conversation_id ??
        ev.conversationId ??
        ev.session_id ??
        ev.sessionId ??
        sessionObj?.id ??
        stepUpdateObj?.conversation_id ??
        resultObj?.conversation_id
      if (typeof sidCandidate === 'string' && sidCandidate.trim()) {
        notifySessionId(sidCandidate)
      }

      const evEvent = String(ev.event ?? '').toLowerCase()
      const evType = String(ev.type ?? '').toLowerCase()
      const item = (ev.item && typeof ev.item === 'object' ? ev.item : null) as Record<string, unknown> | null
      const itemType = String(item?.type ?? '').toLowerCase()

      // 1b) Antigravity CLI (`agy --output-format stream-json`) NDJSON events
      if (cli.tool === 'agy' && evEvent) {
        if (evEvent === 'init') {
          return
        }
        if (evEvent === 'step_update' && stepUpdateObj) {
          const stepType = String(stepUpdateObj.step_type ?? '').toLowerCase()
          const state = String(stepUpdateObj.state ?? '').toLowerCase()
          const stepIdx = stepUpdateObj.step_index
          const isDone = state === 'done' || state === 'completed' || state === 'failed' || state === 'error'
          const isError = state === 'failed' || state === 'error' || Boolean(stepUpdateObj.error)

          if (stepType === 'user_input') {
            return
          }

          if (stepType === 'agent_response') {
            const thinkingDelta =
              typeof stepUpdateObj.thinking_delta === 'string' ? stepUpdateObj.thinking_delta : ''
            const thinkingText =
              typeof stepUpdateObj.thinking === 'string' ? stepUpdateObj.thinking.trim() : ''
            if (thinkingDelta) {
              pushCliThinking(thinkingDelta, traceReasoningLines, traceTimeline)
              emitTrace()
            } else if (thinkingText) {
              pushCliThinking(thinkingText, traceReasoningLines, traceTimeline)
              emitTrace()
            }
            const textDelta =
              typeof stepUpdateObj.text_delta === 'string' ? stepUpdateObj.text_delta : ''
            if (textDelta) {
              const msgId = `agy-step-${stepIdx ?? '0'}`
              const prev = assistantMsgById.get(msgId) ?? ''
              assistantMsgById.set(msgId, prev + textDelta)
              rebuildAssistantFromMap()
            }
            if (isDone) {
              finalizeRunningTimelineThinking(traceTimeline)
              emitTrace()
            }
            return
          }

          if (stepType === 'tool') {
            const toolInfo =
              stepUpdateObj.tool_info && typeof stepUpdateObj.tool_info === 'object'
                ? (stepUpdateObj.tool_info as Record<string, unknown>)
                : null
            const tcId = `agy-step-${stepIdx ?? traceToolCalls.length + 1}`
            const toolName = String(stepUpdateObj.tool_name ?? toolInfo?.name ?? 'cli_tool')
            const rawArgs = toolInfo?.parameters ?? toolInfo?.args ?? toolInfo?.input
            const argsText =
              rawArgs === undefined || rawArgs === null
                ? ''
                : typeof rawArgs === 'string'
                  ? rawArgs
                  : JSON.stringify(rawArgs)
            const rawOut =
              toolInfo?.result ?? toolInfo?.output ?? stepUpdateObj.result ?? stepUpdateObj.output
            const outText =
              rawOut === undefined || rawOut === null
                ? ''
                : typeof rawOut === 'string'
                  ? rawOut
                  : JSON.stringify(rawOut)
            const toolErr = isError || Boolean(toolInfo?.error)
            upsertStructuredTool(tcId, toolName, argsText, outText, isDone, toolErr)
            return
          }

          return
        }

        if (evEvent === 'result' && resultObj) {
          const resText = typeof resultObj.response === 'string' ? resultObj.response : ''
          if (resText.trim() && !streamedAssistantText.trim()) {
            streamedAssistantText = resText
            emitStreamText(streamedAssistantText, true)
          }
          finalizeRunningTimelineThinking(traceTimeline)
          emitTrace()
          return
        }

        return
      }

      // 2) Codex exec --json events
      if (item && (evType.startsWith('item.') || itemType)) {
        if (itemType === 'agent_message' || itemType === 'assistant_message') {
          const msgId = String(item.id ?? 'codex-msg-0')
          const txt = typeof item.text === 'string' ? item.text : extractTextFromBlocks(item.content)
          if (txt) {
            assistantMsgById.set(msgId, txt)
            rebuildAssistantFromMap()
          }
          return
        }
        if (itemType === 'reasoning') {
          const txt = typeof item.text === 'string' ? item.text.trim() : ''
          if (txt) {
            pushCliThinking(txt, traceReasoningLines, traceTimeline)
            emitTrace()
          }
          return
        }
        if (
          itemType === 'command_execution' ||
          itemType === 'mcp_tool_call' ||
          itemType === 'file_change' ||
          itemType.includes('tool') ||
          itemType.includes('function')
        ) {
          const tcId = String(item.id ?? `cli-tc-${traceToolCalls.length + 1}`)
          const name =
            itemType === 'command_execution'
              ? 'bash'
              : itemType === 'file_change'
                ? 'file_change'
                : String(item.tool ?? item.name ?? item.toolName ?? 'cli_tool')
          const argsRaw =
            item.command ??
            item.arguments ??
            item.input ??
            (Array.isArray(item.changes)
              ? (item.changes as Array<{ path?: string; kind?: string }>)
                  .map((c) => `${c.kind ?? 'edit'} ${c.path ?? ''}`.trim())
                  .join(', ')
              : '')
          const argsText = typeof argsRaw === 'string' ? argsRaw : JSON.stringify(argsRaw ?? '')
          const outRaw = item.aggregated_output ?? item.output ?? item.result ?? ''
          const outText = typeof outRaw === 'string' ? outRaw : JSON.stringify(outRaw ?? '')
          const statusStr = String(item.status ?? '').toLowerCase()
          const done =
            evType.includes('completed') ||
            statusStr === 'completed' ||
            statusStr === 'failed' ||
            item.exit_code !== undefined
          const isError =
            statusStr === 'failed' ||
            Boolean(item.error) ||
            (typeof item.exit_code === 'number' && item.exit_code !== 0)
          upsertStructuredTool(tcId, name, argsText, outText, done, isError)
          return
        }
      }

      // 3) Antigravity / Claude stream-json events
      if (evType === 'assistant' && ev.message && typeof ev.message === 'object') {
        const msg = ev.message as Record<string, unknown>
        const blocks = Array.isArray(msg.content) ? msg.content : []
        const textParts: string[] = []
        for (const blk of blocks) {
          if (!blk || typeof blk !== 'object') continue
          const b = blk as Record<string, unknown>
          const bType = String(b.type ?? '').toLowerCase()
          if (bType === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()) {
            pushCliThinking(b.thinking.trim(), traceReasoningLines, traceTimeline)
            emitTrace()
          } else if (bType === 'tool_use') {
            const tcId = String(b.id ?? `cli-tc-${traceToolCalls.length + 1}`)
            const name = String(b.name ?? 'tool')
            const argsText = typeof b.input === 'string' ? b.input : JSON.stringify(b.input ?? {})
            upsertStructuredTool(tcId, name, argsText, '', false)
          } else if (bType === 'text' && typeof b.text === 'string') {
            textParts.push(b.text)
          }
        }
        if (textParts.length > 0) {
          const msgId = String(msg.id ?? `agy-msg-${assistantMsgById.size + 1}`)
          assistantMsgById.set(msgId, textParts.join('\n'))
          rebuildAssistantFromMap()
        }
        return
      }

      if (evType === 'user' && ev.message && typeof ev.message === 'object') {
        const msg = ev.message as Record<string, unknown>
        const blocks = Array.isArray(msg.content) ? msg.content : []
        for (const blk of blocks) {
          if (!blk || typeof blk !== 'object') continue
          const b = blk as Record<string, unknown>
          if (String(b.type ?? '').toLowerCase() === 'tool_result') {
            const tcId = String(b.tool_use_id ?? '')
            const outText =
              typeof b.content === 'string' ? b.content : extractTextFromBlocks(b.content) || JSON.stringify(b.content ?? '')
            if (tcId) {
              upsertStructuredTool(tcId, '', '', outText, true, Boolean(b.is_error))
            }
          }
        }
        return
      }

      if (evType === 'content_block_delta' && ev.delta && typeof ev.delta === 'object') {
        const d = ev.delta as Record<string, unknown>
        const dType = String(d.type ?? '').toLowerCase()
        if (dType === 'text_delta' && typeof d.text === 'string') {
          streamedAssistantText += d.text
          emitStreamText(streamedAssistantText)
        } else if (dType === 'thinking_delta' && typeof d.thinking === 'string') {
          pushCliThinking(d.thinking, traceReasoningLines, traceTimeline)
          emitTrace()
        }
        return
      }

      if (evType === 'result') {
        const resTxt = typeof ev.result === 'string' ? ev.result.trim() : ''
        if (resTxt && !streamedAssistantText.trim()) {
          streamedAssistantText = resTxt
          emitStreamText(streamedAssistantText, true)
        }
        return
      }

      // 4) DSH --json & generic JSONL delta/final events
      if (
        evType === 'text_delta' ||
        evType === 'assistant_delta' ||
        evType === 'message_delta' ||
        evType === 'delta' ||
        evType === 'agent_message_delta'
      ) {
        const piece = String(ev.delta ?? ev.text ?? ev.content ?? '')
        if (piece) {
          streamedAssistantText += piece
          emitStreamText(streamedAssistantText)
        }
        return
      }

      if (
        evType === 'assistant_message' ||
        evType === 'final' ||
        evType === 'turn_complete' ||
        evType === 'run_complete' ||
        evType === 'done'
      ) {
        const msgObj = ev.message && typeof ev.message === 'object' ? (ev.message as Record<string, unknown>) : null
        const txt = String(
          ev.text ?? ev.result ?? ev.output ?? (msgObj ? extractTextFromBlocks(msgObj.content ?? msgObj.text) : '') ?? '',
        ).trim()
        if (txt) {
          streamedAssistantText = txt
          emitStreamText(streamedAssistantText, true)
        }
        return
      }

      // 5) Fallback to generic trace parser (reasoning / tool lines)
      if (parseCliTraceLine(clean, traceToolCalls, traceReasoningLines, traceTimeline)) {
        emitTrace()
      }
    }
    let exitGraceTimer: ReturnType<typeof setTimeout> | null = null
    let idleTimer: ReturnType<typeof setTimeout> | null = null
    let hardTimer: ReturnType<typeof setTimeout> | null = null

    const clearTimer = () => {
      if (idleTimer) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
      if (hardTimer) {
        clearTimeout(hardTimer)
        hardTimer = null
      }
      if (exitGraceTimer) {
        clearTimeout(exitGraceTimer)
        exitGraceTimer = null
      }
      if (abortSignal && onAbort) {
        abortSignal.removeEventListener('abort', onAbort)
      }
      releaseNodeCtrl()
      cleanupTempPatch()
    }

    const onAbort = () => {
      if (settled) return
      settled = true
      clearTimer()
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      reject(new Error('已取消执行'))
    }
    if (abortSignal) {
      if (abortSignal.aborted) {
        onAbort()
        return
      }
      abortSignal.addEventListener('abort', onAbort, { once: true })
    }

    const finalize = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimer()
      try {
        child.stdout.destroy()
        child.stderr.destroy()
      } catch {
        /* ignore */
      }
      if (structuredJsonMode && stdoutLineBuf.trim()) {
        processStructuredStdoutLine(stdoutLineBuf)
        stdoutLineBuf = ''
      }
      const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
      const cleanStdout = stripAnsi(stdout).trim()
      const cleanStderr = stripAnsi(stderr).trim()
      const finalText = sawStructuredJson
        ? (streamedAssistantText.trim() || plainStdoutFallback.trim() || (code === 0 ? cleanStderr : ''))
        : (cleanStdout || (code === 0 ? cleanStderr : ''))
      if (code !== 0 && !finalText) {
        const detail = cleanStderr.slice(0, 300) || `退出码 ${code}`
        // If agy/dsh couldn't resume an IDE/standard-preset session in headless mode, retry cleanly in a fresh session.
        if (
          cli.sessionMode !== 'new' &&
          ((cli.tool === 'agy' && detail.toLowerCase().includes('trajectory not found')) ||
            (cli.tool === 'dsh' && detail.toLowerCase().includes('one-shot runner does not compose')))
        ) {
          runCliPrompt({
            cli: { ...cli, sessionMode: 'new', sessionId: '' },
            prompt,
            mediaInputs,
            mcpNodeId,
            agentProfile,
            onStreamText,
            onTraceUpdate,
            onSessionId,
            timeoutMs,
            abortSignal,
            nodeId,
          })
            .then(resolve)
            .catch(reject)
          return
        }
        reject(new Error(`本地 CLI「${command}」执行失败：${detail}`))
        return
      }
      if (!finalText) {
        reject(new Error(`本地 CLI「${command}」未返回任何文本输出`))
        return
      }
      if (stderrLineBuf.trim()) {
        parseCliTraceLine(stderrLineBuf, traceToolCalls, traceReasoningLines, traceTimeline)
        stderrLineBuf = ''
      }
      const nowEnd = Date.now()
      for (const tc of traceToolCalls) {
        if (tc.status === 'running') {
          tc.status = 'done'
          tc.endedAt = nowEnd
        }
      }
      for (const tl of traceTimeline) {
        if (tl.status === 'running') {
          tl.status = 'done'
          tl.endedAt = nowEnd
        }
      }
      const finalTrace = buildTraceSnapshot()
      emitTrace(true)
      onStreamText?.(finalText)

      const mcpRec = effectiveMcpNodeId ? getCliMcpOutput(effectiveMcpNodeId, runStartedAt - 1000) : null

      const resolveWithSession = (sid: string) => {
        if (sid) notifySessionId(sid)
        resolve({
          text: finalText,
          commandLabel: command,
          ...(sid ? { sessionId: sid } : {}),
          ...(mcpRec
            ? {
                mcpOutput: mcpRec.output,
                mcpOutputType: mcpRec.outputType,
                ...(mcpRec.summary ? { mcpOutputSummary: mcpRec.summary } : {}),
              }
            : {}),
          ...(finalTrace.reasoning ? { reasoning: finalTrace.reasoning } : {}),
          ...(finalTrace.toolCalls.length > 0 ? { toolCalls: finalTrace.toolCalls } : {}),
          ...(finalTrace.traceTimeline.length > 0 ? { traceTimeline: finalTrace.traceTimeline } : {}),
        })
      }

      if (!detectedSessionId && cli.tool !== 'custom') {
        void listCliSessions(cli.tool)
          .then((list) => {
            const fresh = list.find((s) => s.updatedAt >= runStartedAt - 5000) ?? list[0]
            resolveWithSession(fresh?.id ?? '')
          })
          .catch(() => resolveWithSession(''))
      } else {
        resolveWithSession(detectedSessionId)
      }
    }

    const onTimeout = (label: string) => {
      if (settled) return
      const partial = stdout.trim()
      if (partial) {
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        finalize(0)
        return
      }
      settled = true
      clearTimer()
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      const errTail = stderr.trim().slice(-200)
      reject(
        new Error(
          `本地 CLI（${command}）${label}${errTail ? `：${errTail}` : ''}`,
        ),
      )
    }

    // Idle timeout: resets whenever stdout/stderr shows active progress so long multi-step
    // agent runs (e.g. searching + writing HTML) aren't killed right before printing output.
    const armIdleTimer = () => {
      if (timeoutMs <= 0 || settled) return
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = setTimeout(
        () => onTimeout(`无响应超时（${Math.round(timeoutMs / 1000)}s 无新输出）`),
        timeoutMs,
      )
    }

    if (timeoutMs > 0) {
      armIdleTimer()
      const hardCapMs = Math.max(timeoutMs * 4, 1_800_000)
      hardTimer = setTimeout(
        () => onTimeout(`总时长超限（${Math.round(hardCapMs / 1000)}s）`),
        hardCapMs,
      )
    }

    child.stdout.on('data', (chunk: Buffer) => {
      armIdleTimer()
      const piece = chunk.toString('utf-8')
      stdout += piece
      if (structuredJsonMode) {
        stdoutLineBuf += piece
        const lines = stdoutLineBuf.split(/\r?\n/)
        stdoutLineBuf = lines.pop() ?? ''
        for (const l of lines) {
          processStructuredStdoutLine(l)
        }
      } else if (onStreamText) {
        emitStreamText(stdout)
      }
    })

    child.stderr.on('data', (chunk: Buffer) => {
      armIdleTimer()
      const piece = chunk.toString('utf-8')
      stderr += piece
      stderrLineBuf += piece
      const lines = stderrLineBuf.split(/\r?\n/)
      stderrLineBuf = lines.pop() ?? ''
      let changed = false
      for (const l of lines) {
        if (parseCliTraceLine(l, traceToolCalls, traceReasoningLines, traceTimeline)) changed = true
      }
      if (changed) emitTrace()
    })

    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimer()
      reject(new Error(`无法启动本地 CLI「${command}」：${err.message}`))
    })

    // On Windows, if the CLI spawns a browser/MCP child that inherits stdout/stderr handles,
    // `close` will hang even after the CLI itself has exited. Settle shortly after `exit`.
    child.on('exit', (code) => {
      if (settled || exitGraceTimer) return
      exitGraceTimer = setTimeout(() => finalize(code), 500)
    })

    child.on('close', (code) => {
      finalize(code)
    })

    if (pipeStdin) {
      child.stdin.write(composedPrompt)
      child.stdin.end()
    } else {
      child.stdin.end()
    }
  })
}
