import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface AgentReachItem {
  title?: string | null
  url?: string | null
  author?: string | null
  published_at?: string | null
  text?: string | null
  raw?: unknown
}

export interface AgentReachEnvelope {
  schema_version?: number
  ok?: boolean
  channel?: string | null
  action?: string | null
  backend?: string | null
  items?: AgentReachItem[]
  meta?: {
    elapsed_ms?: number
    attempts?: unknown[]
    update?: { current?: string; latest?: string; notes?: string }
  }
  error?: {
    code?: string
    message?: string
    hint?: string
  } | null
  result?: Record<string, unknown> | null
}

export interface AgentReachStatus {
  installed: boolean
  compatible: boolean
  isWrongPyPiPackage: boolean
  exePath: string
  version: string
  message: string
}

export const AGENT_REACH_INSTALL_HINT =
  'uv tool install --force https://github.com/Panniantong/Agent-Reach/releases/latest/download/agent-reach.zip && agent-reach setup'

export const AGENT_REACH_CHANNELS = [
  'web',
  'bilibili',
  'github',
  'youtube',
  'v2ex',
  'xiaohongshu',
  'reddit',
  'twitter',
  'xueqiu',
  'boss',
  'linkedin',
  'facebook',
  'instagram',
  'xiaoyuzhou',
] as const

export function normalizeAgentReachChannel(raw?: string): string {
  const val = String(raw ?? '').trim().toLowerCase()
  if (!val) return 'web'
  return (AGENT_REACH_CHANNELS as readonly string[]).includes(val) ? val : 'web'
}

export function resolveAgentReachExe(customPath?: string): string | null {
  const custom = String(customPath ?? '').trim()
  if (custom) {
    return existsSync(custom) ? custom : null
  }

  const fileName = process.platform === 'win32' ? 'agent-reach.exe' : 'agent-reach'
  const pathDirs = (process.env.PATH || '').split(process.platform === 'win32' ? ';' : ':')
  for (const dir of pathDirs) {
    if (!dir) continue
    const full = join(dir, fileName)
    if (existsSync(full)) return full
  }

  const candidates: string[] = []
  if (process.platform === 'win32') {
    candidates.push(join(homedir(), '.local', 'bin', 'agent-reach.exe'))
    const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
    candidates.push(join(appData, 'uv', 'tools', 'agent-reach', 'Scripts', 'agent-reach.exe'))
  } else {
    candidates.push(join(homedir(), '.local', 'bin', 'agent-reach'))
    candidates.push('/opt/homebrew/bin/agent-reach')
    candidates.push('/usr/local/bin/agent-reach')
  }
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return null
}

function isWrongPyPiOutput(text: string): boolean {
  const lower = text.toLowerCase()
  return (
    (lower.includes('choose from list, install, remove, doctor, get, skill, cache') ||
      lower.includes("invalid choice: 'version'")) &&
    lower.includes('agent-reach')
  )
}

function parseEnvelope(stdout: string): AgentReachEnvelope | null {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
      try {
        return JSON.parse(lines[i]) as AgentReachEnvelope
      } catch {
        /* keep scanning */
      }
    }
  }
  const trimmed = stdout.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      return JSON.parse(trimmed) as AgentReachEnvelope
    } catch {
      return null
    }
  }
  return null
}

function execAgentReachRaw(
  exe: string,
  args: string[],
  timeoutMs: number,
): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number | null }> {
  return new Promise((resolvePromise) => {
    execFile(
      exe,
      args,
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        encoding: 'utf8',
        env: {
          ...process.env,
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
        },
      },
      (err, stdout, stderr) => {
        const exitCode =
          err && typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
            ? (err as unknown as { code: number }).code
            : err
              ? 1
              : 0
        resolvePromise({
          ok: !err,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          exitCode,
        })
      },
    )
  })
}

export async function getAgentReachStatus(customPath?: string): Promise<AgentReachStatus> {
  const exe = resolveAgentReachExe(customPath)
  if (!exe) {
    return {
      installed: false,
      compatible: false,
      isWrongPyPiPackage: false,
      exePath: '',
      version: '',
      message: customPath?.trim()
        ? `未找到指定路径：${customPath.trim()}`
        : '未检测到 agent-reach 命令',
    }
  }

  const raw = await execAgentReachRaw(exe, ['version'], 10_000)
  const combined = `${raw.stdout}\n${raw.stderr}`
  if (isWrongPyPiOutput(combined)) {
    return {
      installed: true,
      compatible: false,
      isWrongPyPiPackage: true,
      exePath: exe,
      version: '0.1.0 (PyPI 同名包)',
      message: '当前为 PyPI 同名包（非 Panniantong/Agent-Reach），需用 GitHub 安装包覆盖',
    }
  }

  const env = parseEnvelope(raw.stdout)
  if (env && env.ok && env.result) {
    const version = String(env.result.version ?? env.result.current ?? '').trim() || '1.6+'
    return {
      installed: true,
      compatible: true,
      isWrongPyPiPackage: false,
      exePath: exe,
      version,
      message: `已就绪（${version}）`,
    }
  }

  const plainLine = raw.stdout.trim().split(/\r?\n/)[0] ?? ''
  if (raw.ok && /agent\s*reach/i.test(plainLine)) {
    return {
      installed: true,
      compatible: false,
      isWrongPyPiPackage: false,
      exePath: exe,
      version: plainLine.slice(0, 40),
      message: '版本过旧（需 1.6+ JSON 输出协议），请执行升级命令',
    }
  }

  return {
    installed: true,
    compatible: false,
    isWrongPyPiPackage: false,
    exePath: exe,
    version: '',
    message: (raw.stderr || raw.stdout || '无法识别 agent-reach 输出').trim().slice(0, 160),
  }
}

function formatReachError(env: AgentReachEnvelope | null, fallbackRaw: string): string {
  if (isWrongPyPiOutput(fallbackRaw)) {
    return `检测到当前安装的 agent-reach 是 PyPI 同名包（非 Panniantong/Agent-Reach）。请运行：${AGENT_REACH_INSTALL_HINT}`
  }
  if (env?.error) {
    const code = env.error.code ? `${env.error.code}: ` : ''
    const msg = env.error.message || '执行失败'
    const hint = env.error.hint ? `（${env.error.hint}）` : ''
    return `Agent Reach ${code}${msg}${hint}`
  }
  const clean = fallbackRaw.trim().slice(0, 300)
  return clean ? `Agent Reach 调用失败：${clean}` : 'Agent Reach 调用失败，无返回内容'
}

export async function runAgentReachCommand(
  args: string[],
  opts?: { cliPath?: string; timeoutSec?: number },
): Promise<AgentReachEnvelope> {
  const exe = resolveAgentReachExe(opts?.cliPath)
  if (!exe) {
    const target = opts?.cliPath?.trim()
    throw new Error(
      target
        ? `未找到指定的 agent-reach 可执行文件：${target}`
        : `未检测到 agent-reach 命令，请先安装：${AGENT_REACH_INSTALL_HINT}`,
    )
  }

  const timeoutSec = Math.max(10, Math.min(180, Math.round(Number(opts?.timeoutSec ?? 60) || 60)))
  const raw = await execAgentReachRaw(exe, args, timeoutSec * 1000)
  const combined = `${raw.stdout}\n${raw.stderr}`
  if (isWrongPyPiOutput(combined)) {
    throw new Error(
      `检测到当前安装的 agent-reach 是 PyPI 同名包（非 Panniantong/Agent-Reach）。请运行：${AGENT_REACH_INSTALL_HINT}`,
    )
  }

  const env = parseEnvelope(raw.stdout)
  if (!env) {
    throw new Error(formatReachError(null, combined))
  }
  if (!env.ok) {
    throw new Error(formatReachError(env, combined))
  }
  return env
}

export function formatAgentReachItemsAsMarkdown(items: AgentReachItem[]): string {
  return items
    .map((item, idx) => {
      const title = String(item.title ?? '').trim()
      const url = String(item.url ?? '').trim()
      const author = String(item.author ?? '').trim()
      const publishedAt = String(item.published_at ?? '').trim()
      const text = String(item.text ?? '').trim()
      const meta = [author, publishedAt, url].filter(Boolean).join(' · ')
      const header = title ? `### ${items.length > 1 ? `${idx + 1}. ` : ''}${title}` : url ? `### ${url}` : ''
      return [header, meta, text].filter(Boolean).join('\n')
    })
    .filter(Boolean)
    .join('\n\n')
    .trim()
}
