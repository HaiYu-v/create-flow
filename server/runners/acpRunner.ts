import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { AcpAgentId, AcpConfig } from '../../src/types/model'

export interface DetectedAcpAgent {
  agent: AcpAgentId
  label: string
  command: string
  defaultArgs: string
  path: string
  available: boolean
  version?: string
}

export interface AcpTestResult {
  ok: boolean
  agentName?: string
  agentVersion?: string
  protocolVersion?: number | string
  detail: string
}

export interface AcpRunResult {
  text: string
  commandLabel: string
  stopReason?: string
}

export interface AcpModelInfo {
  id: string
  name: string
  description?: string
  isCurrent?: boolean
}

const KNOWN_ACP_AGENTS: Array<{
  agent: AcpAgentId
  label: string
  command: string
  defaultArgs: string
}> = [
  { agent: 'agy', label: 'Antigravity (agy acp)', command: 'agy', defaultArgs: 'acp' },
  { agent: 'claude', label: 'Claude Code (ACP)', command: 'claude-code-acp', defaultArgs: '' },
  { agent: 'codex', label: 'Codex (ACP)', command: 'codex-acp', defaultArgs: '' },
  { agent: 'opencode', label: 'OpenCode (ACP)', command: 'opencode', defaultArgs: 'acp' },
]

const EXTRA_ACP_CANDIDATES: Partial<Record<string, string[]>> = {
  agy: [
    join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe'),
    join(process.env.APPDATA || '', 'npm', 'agy.cmd'),
  ],
  'claude-code-acp': [
    join(process.env.APPDATA || '', 'npm', 'claude-code-acp.cmd'),
    'C:\\nvm4w\\nodejs\\claude-code-acp.cmd',
  ],
  'codex-acp': [
    join(process.env.APPDATA || '', 'npm', 'codex-acp.cmd'),
    'C:\\nvm4w\\nodejs\\codex-acp.cmd',
  ],
  opencode: [
    join(process.env.APPDATA || '', 'npm', 'opencode.cmd'),
    join(process.env.LOCALAPPDATA || '', 'opencode', 'opencode.exe'),
  ],
}

function locateBinary(command: string): Promise<string> {
  return new Promise((resolve) => {
    const trimmed = command.trim()
    if (!trimmed) {
      resolve('')
      return
    }
    if ((trimmed.includes('\\') || trimmed.includes('/')) && existsSync(trimmed)) {
      resolve(trimmed)
      return
    }
    const checker = process.platform === 'win32' ? 'where' : 'which'
    execFile(checker, [trimmed], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
      if (!err && stdout) {
        const lines = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
        // Prefer .cmd / .exe over extensionless shims on Windows
        const preferred =
          process.platform === 'win32'
            ? lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) ?? lines[0]
            : lines[0]
        if (preferred) {
          resolve(preferred)
          return
        }
      }
      const extras = EXTRA_ACP_CANDIDATES[trimmed.toLowerCase()] ?? []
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

function readVersion(commandPath: string): Promise<string> {
  return new Promise((resolve) => {
    if (!commandPath) {
      resolve('')
      return
    }
    execFile(
      commandPath,
      ['--version'],
      { shell: process.platform === 'win32', windowsHide: true, timeout: 8000 },
      (err, stdout) => {
        if (err && !stdout) {
          resolve('')
          return
        }
        const first = (stdout || '')
          .split(/\r?\n/)
          .map((s) => s.trim())
          .find(Boolean)
        resolve(first ? first.slice(0, 48) : '')
      },
    )
  })
}

export async function detectInstalledAcpAgents(): Promise<DetectedAcpAgent[]> {
  return Promise.all(
    KNOWN_ACP_AGENTS.map(async (item) => {
      const path = await locateBinary(item.command)
      const version = path ? await readVersion(path) : ''
      return {
        ...item,
        path,
        available: Boolean(path),
        ...(version ? { version } : {}),
      }
    }),
  )
}

function splitArgs(raw: string): string[] {
  const result: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (current) {
        result.push(current)
        current = ''
      }
    } else {
      current += ch
    }
  }
  if (current) result.push(current)
  return result
}

function parseEnvLines(raw?: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw?.trim()) return out
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    if (key) out[key] = val
  }
  return out
}

function quoteWinArg(arg: string): string {
  if (!/[\s"&|<>^()]/.test(arg)) return arg
  return `"${arg.replace(/"/g, '\\"')}"`
}

function buildSpawnArgs(acp: AcpConfig): string[] {
  const args = splitArgs(acp.args || '')
  if (acp.agent === 'agy') {
    if (!args.includes('acp')) {
      args.unshift('acp')
    }
    if (acp.autoApprove !== false && !args.includes('--dangerously-skip-permissions')) {
      args.push('--dangerously-skip-permissions')
    }
  }
  return args
}

async function spawnAcpProcess(acp: AcpConfig): Promise<{ child: ChildProcess; commandLabel: string }> {
  const cmdRaw = (acp.command || '').trim()
  if (!cmdRaw) throw new Error('ACP 命令不能为空')
  const resolved = (await locateBinary(cmdRaw)) || cmdRaw
  const args = buildSpawnArgs(acp)
  const cwd = acp.cwd?.trim() || process.cwd()
  const env = { ...process.env, ...parseEnvLines(acp.env) }
  const commandLabel = `${cmdRaw}${args.length ? ' ' + args.join(' ') : ''}`

  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(resolved)) {
    const cmdLine = [quoteWinArg(resolved), ...args.map(quoteWinArg)].join(' ')
    const child = spawn('cmd.exe', ['/d', '/s', '/c', cmdLine], {
      cwd,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    return { child, commandLabel }
  }

  const child = spawn(resolved, args, {
    cwd,
    env,
    windowsHide: true,
    shell: process.platform === 'win32' && !existsSync(resolved),
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  return { child, commandLabel }
}

interface PendingRpc {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

class AcpStdioClient {
  private child: ChildProcess
  private pending = new Map<number, PendingRpc>()
  private nextId = 1
  private stderrChunks: string[] = []
  private closed = false
  private closeError: Error | null = null
  private onUpdate?: (params: Record<string, unknown>) => void
  private autoApprove: boolean

  constructor(
    child: ChildProcess,
    opts: {
      autoApprove?: boolean
      onUpdate?: (params: Record<string, unknown>) => void
    } = {},
  ) {
    this.child = child
    this.autoApprove = opts.autoApprove !== false
    this.onUpdate = opts.onUpdate

    child.stderr?.on('data', (chunk: Buffer) => {
      const txt = chunk.toString('utf-8')
      if (txt) {
        this.stderrChunks.push(txt)
        if (this.stderrChunks.length > 60) this.stderrChunks.shift()
      }
    })

    child.on('error', (err) => {
      this.failAll(new Error(`无法启动 ACP 进程：${err.message}`))
    })

    child.on('exit', (code, signal) => {
      this.closed = true
      const stderrTail = this.stderrChunks.join('').trim().slice(-600)
      const detail = stderrTail ? `：${stderrTail}` : ''
      this.failAll(
        new Error(`ACP 进程提前退出（code=${code ?? 'null'}, signal=${signal ?? 'null'}）${detail}`),
      )
    })

    if (child.stdout) {
      const rl = createInterface({ input: child.stdout, terminal: false })
      rl.on('line', (line) => {
        const trimmed = line.trim()
        if (!trimmed || !trimmed.startsWith('{')) return
        let msg: Record<string, unknown>
        try {
          msg = JSON.parse(trimmed) as Record<string, unknown>
        } catch {
          return
        }
        void this.handleMessage(msg)
      })
    }
  }

  private failAll(err: Error) {
    if (!this.closeError) this.closeError = err
    for (const [id, entry] of this.pending.entries()) {
      if (entry.timer) clearTimeout(entry.timer)
      entry.reject(err)
      this.pending.delete(id)
    }
  }

  private writeJson(payload: Record<string, unknown>) {
    if (this.closed || !this.child.stdin || this.child.stdin.destroyed) {
      throw this.closeError || new Error('ACP 进程 stdin 已关闭')
    }
    this.child.stdin.write(JSON.stringify(payload) + '\n')
  }

  request(method: string, params: Record<string, unknown>, timeoutMs = 120_000): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(this.closeError || new Error('ACP 进程已关闭'))
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id)
              const stderrTail = this.stderrChunks.join('').trim().slice(-400)
              reject(
                new Error(
                  `ACP 请求 ${method} 超时（${Math.round(timeoutMs / 1000)}s）${stderrTail ? `：${stderrTail}` : ''}`,
                ),
              )
            }, timeoutMs)
          : null
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.writeJson({ jsonrpc: '2.0', id, method, params })
      } catch (err) {
        if (timer) clearTimeout(timer)
        this.pending.delete(id)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  private async handleMessage(msg: Record<string, unknown>) {
    // Response to a client request
    if (typeof msg.id === 'number' && !msg.method && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id)!
      this.pending.delete(msg.id)
      if (entry.timer) clearTimeout(entry.timer)
      if (msg.error && typeof msg.error === 'object') {
        const e = msg.error as { message?: string; code?: number; data?: unknown }
        const extra = e.data ? ` (${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)})` : ''
        entry.reject(new Error(`ACP 错误 [${e.code ?? -1}]: ${e.message || '未知错误'}${extra}`))
      } else {
        entry.resolve(msg.result)
      }
      return
    }

    const method = typeof msg.method === 'string' ? msg.method : ''
    const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<
      string,
      unknown
    >

    // Notification: session/update
    if (method === 'session/update') {
      this.onUpdate?.(params)
      return
    }

    // Bidirectional request from agent -> client
    if (msg.id !== undefined && method) {
      try {
        const result = await this.handleAgentRequest(method, params)
        this.writeJson({ jsonrpc: '2.0', id: msg.id, result })
      } catch (err) {
        this.writeJson({
          jsonrpc: '2.0',
          id: msg.id,
          error: {
            code: -32000,
            message: err instanceof Error ? err.message : String(err),
          },
        })
      }
    }
  }

  private async handleAgentRequest(
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (method === 'session/request_permission') {
      const options = Array.isArray(params.options)
        ? (params.options as Array<{ optionId?: string; kind?: string }>)
        : []
      if (this.autoApprove && options.length > 0) {
        const allowOpt =
          options.find((o) => o.kind === 'allow_once' || o.kind === 'allow_always') ??
          options.find((o) => (o.optionId || '').toLowerCase().includes('allow')) ??
          options[0]
        return {
          outcome: {
            outcome: 'selected',
            optionId: allowOpt?.optionId || 'allow_once',
          },
        }
      }
      const rejectOpt = options.find(
        (o) => o.kind === 'reject_once' || o.kind === 'reject_always',
      )
      return rejectOpt?.optionId
        ? { outcome: { outcome: 'selected', optionId: rejectOpt.optionId } }
        : { outcome: { outcome: 'cancelled' } }
    }

    if (method === 'fs/read_text_file') {
      const filePath = typeof params.path === 'string' ? params.path : ''
      if (!filePath) throw new Error('Missing path')
      const content = await readFile(filePath, 'utf-8')
      return { content }
    }

    if (method === 'fs/write_text_file') {
      const filePath = typeof params.path === 'string' ? params.path : ''
      const content = typeof params.content === 'string' ? params.content : ''
      if (!filePath) throw new Error('Missing path')
      await writeFile(filePath, content, 'utf-8')
      return {}
    }

    throw new Error(`Unsupported client method: ${method}`)
  }

  notify(method: string, params?: Record<string, unknown>) {
    if (this.closed) return
    try {
      this.writeJson({ jsonrpc: '2.0', method, ...(params ? { params } : {}) })
    } catch {
      /* ignore */
    }
  }

  abort(reason = '已取消执行') {
    this.failAll(new Error(reason))
    this.dispose()
  }

  dispose() {
    this.closed = true
    for (const [id, entry] of this.pending.entries()) {
      if (entry.timer) clearTimeout(entry.timer)
      this.pending.delete(id)
    }
    try {
      this.child.stdin?.end()
    } catch {
      /* ignore */
    }
    const pid = this.child.pid
    if (process.platform === 'win32' && pid && pid > 0) {
      try {
        const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        })
        killer.unref()
      } catch {
        /* ignore */
      }
    }
    try {
      this.child.kill()
    } catch {
      /* ignore */
    }
  }
}

function extractTextFromSessionUpdate(params: Record<string, unknown>): string {
  const update =
    params.update && typeof params.update === 'object'
      ? (params.update as Record<string, unknown>)
      : null
  if (!update) return ''

  const kind = String(update.sessionUpdate ?? update.type ?? '')
  if (kind !== 'agent_message_chunk') return ''

  const content = update.content
  if (typeof content === 'string') return content
  if (content && typeof content === 'object' && !Array.isArray(content)) {
    const obj = content as { type?: string; text?: string }
    if (typeof obj.text === 'string') return obj.text
  }
  if (Array.isArray(content)) {
    return content
      .map((item) =>
        item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string'
          ? (item as { text: string }).text
          : '',
      )
      .join('')
  }
  return ''
}

export async function testAcpConnection(acp: AcpConfig): Promise<AcpTestResult> {
  let client: AcpStdioClient | null = null
  try {
    const { child } = await spawnAcpProcess(acp)
    client = new AcpStdioClient(child, { autoApprove: acp.autoApprove !== false })
    const initRes = (await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientInfo: { name: 'CreateFlow', version: '1.0.0' },
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: true },
          terminal: false,
        },
      },
      20_000,
    )) as {
      protocolVersion?: number | string
      agentInfo?: { name?: string; title?: string; version?: string }
    } | null

    const agentName = initRes?.agentInfo?.title || initRes?.agentInfo?.name || acp.command
    const agentVersion = initRes?.agentInfo?.version || ''
    const protocolVersion = initRes?.protocolVersion ?? 1
    return {
      ok: true,
      agentName,
      agentVersion,
      protocolVersion,
      detail: `已连接 ${agentName}${agentVersion ? ` v${agentVersion}` : ''}（ACP v${protocolVersion}）`,
    }
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    }
  } finally {
    client?.dispose()
  }
}

export async function runAcpPrompt(opts: {
  acp: AcpConfig
  prompt: string
  onStreamText?: (fullText: string) => void
  timeoutMs?: number
  abortSignal?: AbortSignal
}): Promise<AcpRunResult> {
  const { acp, prompt, onStreamText, abortSignal } = opts
  if (abortSignal?.aborted) {
    throw new Error('已取消执行')
  }
  // session/prompt 默认不设超时（避免长任务/写多分镜被 180s 误杀），仅在显式传入 timeoutMs > 0 时启用
  const timeoutMs = opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : 0

  let client: AcpStdioClient | null = null
  let activeSessionId: string | null = null
  let fullText = ''

  const onAbort = () => {
    if (client) {
      if (activeSessionId) {
        client.notify('session/cancel', { sessionId: activeSessionId })
      }
      client.abort('已取消执行')
    }
  }
  abortSignal?.addEventListener('abort', onAbort, { once: true })

  try {
    const { child, commandLabel } = await spawnAcpProcess(acp)
    client = new AcpStdioClient(child, {
      autoApprove: acp.autoApprove !== false,
      onUpdate: (params) => {
        if (abortSignal?.aborted) return
        const chunk = extractTextFromSessionUpdate(params)
        if (chunk) {
          fullText += chunk
          onStreamText?.(fullText)
        }
      },
    })
    if (abortSignal?.aborted) {
      client.abort('已取消执行')
      throw new Error('已取消执行')
    }

    await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientInfo: { name: 'CreateFlow', version: '1.0.0' },
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: true },
          terminal: false,
        },
      },
      60_000,
    )

    const sessionRes = (await client.request(
      'session/new',
      {
        cwd: acp.cwd?.trim() || process.cwd(),
        mcpServers: [],
      },
      90_000,
    )) as { sessionId?: string } | null

    const sessionId = sessionRes?.sessionId
    if (!sessionId) {
      throw new Error('ACP session/new 未返回有效的 sessionId')
    }
    activeSessionId = sessionId

    if (acp.model?.trim()) {
      try {
        await client.request(
          'session/set_model',
          { sessionId, modelId: acp.model.trim() },
          20_000,
        )
      } catch {
        /* best-effort; not all ACP agents implement session/set_model */
      }
    }

    const promptRes = (await client.request(
      'session/prompt',
      {
        sessionId,
        prompt: [{ type: 'text', text: prompt }],
      },
      timeoutMs,
    )) as { stopReason?: string } | null

    return {
      text: fullText.trim(),
      commandLabel,
      stopReason: promptRes?.stopReason,
    }
  } finally {
    abortSignal?.removeEventListener('abort', onAbort)
    client?.dispose()
  }
}

function parseAgyModelsOutput(stdout: string): AcpModelInfo[] {
  const models: AcpModelInfo[] = []
  const seen = new Set<string>()
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('Fetching')) continue
    const tabIdx = line.indexOf('\t')
    const id = (tabIdx > 0 ? line.slice(0, tabIdx) : line.split(/\s+/)[0] || '').trim()
    const name = (tabIdx > 0 ? line.slice(tabIdx + 1) : id).trim()
    if (!id || seen.has(id) || !/^[a-zA-Z0-9._:/-]+$/.test(id)) continue
    seen.add(id)
    models.push({ id, name: name || id })
  }
  return models
}

async function listAgyCliModels(command: string, envRaw?: string): Promise<AcpModelInfo[]> {
  const resolved = (await locateBinary(command || 'agy')) || command || 'agy'
  const env = { ...process.env, ...parseEnvLines(envRaw) }
  return new Promise((resolve) => {
    execFile(
      resolved,
      ['models'],
      { shell: process.platform === 'win32', env, windowsHide: true, timeout: 15_000 },
      (err, stdout) => {
        if (err && !stdout) {
          resolve([])
          return
        }
        resolve(parseAgyModelsOutput(stdout || ''))
      },
    )
  })
}

function extractModelsFromSessionNew(sessionRes: Record<string, unknown> | null): AcpModelInfo[] {
  if (!sessionRes || typeof sessionRes !== 'object') return []
  const list: AcpModelInfo[] = []
  const seen = new Set<string>()

  // 1. Standard ACP `models: { currentModelId, availableModels: [{ modelId, name, description }] }`
  const modelsObj = sessionRes.models as
    | {
        currentModelId?: string
        availableModels?: Array<{
          modelId?: string
          id?: string
          name?: string
          description?: string
        }>
      }
    | undefined

  if (Array.isArray(modelsObj?.availableModels)) {
    for (const item of modelsObj.availableModels) {
      const id = String(item.modelId || item.id || '').trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      list.push({
        id,
        name: String(item.name || id).trim(),
        ...(item.description ? { description: String(item.description).trim() } : {}),
        ...(modelsObj.currentModelId && modelsObj.currentModelId === id ? { isCurrent: true } : {}),
      })
    }
  }

  // 2. Standard ACP `configOptions` with category === 'model' or id === 'model'
  if (list.length === 0 && Array.isArray(sessionRes.configOptions)) {
    for (const opt of sessionRes.configOptions as Array<{
      id?: string
      category?: string
      currentValue?: string
      options?: Array<{ value?: string; name?: string; description?: string }>
    }>) {
      if (opt.category !== 'model' && opt.id !== 'model') continue
      if (!Array.isArray(opt.options)) continue
      for (const choice of opt.options) {
        const id = String(choice.value || '').trim()
        if (!id || seen.has(id)) continue
        seen.add(id)
        list.push({
          id,
          name: String(choice.name || id).trim(),
          ...(choice.description ? { description: String(choice.description).trim() } : {}),
          ...(opt.currentValue && opt.currentValue === id ? { isCurrent: true } : {}),
        })
      }
    }
  }

  return list
}

export async function listAcpModels(acp: AcpConfig): Promise<{
  models: AcpModelInfo[]
  source: 'acp-session' | 'cli-list-models' | 'none'
  note?: string
}> {
  let client: AcpStdioClient | null = null
  let sessionError = ''
  try {
    const { child } = await spawnAcpProcess(acp)
    client = new AcpStdioClient(child, { autoApprove: acp.autoApprove !== false })
    await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientInfo: { name: 'CreateFlow', version: '1.0.0' },
        clientCapabilities: {},
      },
      18_000,
    )
    const sessionRes = (await client.request(
      'session/new',
      {
        cwd: acp.cwd?.trim() || process.cwd(),
        mcpServers: [],
      },
      18_000,
    )) as Record<string, unknown> | null

    const models = extractModelsFromSessionNew(sessionRes)
    if (models.length > 0) {
      return { models, source: 'acp-session' }
    }
  } catch (err) {
    sessionError = err instanceof Error ? err.message : String(err)
  } finally {
    client?.dispose()
  }

  // Fallback for Antigravity CLI: `agy models`
  if (acp.agent === 'agy' || (acp.command || '').toLowerCase().includes('agy')) {
    const cliModels = await listAgyCliModels(acp.command, acp.env)
    if (cliModels.length > 0) {
      return {
        models: cliModels,
        source: 'cli-list-models',
        ...(sessionError ? { note: sessionError } : {}),
      }
    }
  }

  return {
    models: [],
    source: 'none',
    ...(sessionError ? { note: sessionError } : {}),
  }
}
