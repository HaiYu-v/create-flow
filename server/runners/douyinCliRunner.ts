import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolveAppTempRootDir } from '../storage/mediaCache'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'

const GUIDE_BASE = 'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli'

export interface DouyinCliResult {
  ok: boolean
  /** CLI 最后一行 JSON 解析结果（若有） */
  json?: Record<string, unknown>
  stdout: string
  stderr: string
  exitCode: number | null
}

export function resolveDouyinCliExe(): string | null {
  const candidates: string[] = []
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    candidates.push(join(local, 'douyin-open-cli', 'bin', 'douyin-open-cli.exe'))
  } else {
    candidates.push(join(homedir(), '.local', 'bin', 'douyin-open-cli'))
    candidates.push('/usr/local/bin/douyin-open-cli')
  }
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  // PATH 查找
  const pathDirs = (process.env.PATH || '').split(process.platform === 'win32' ? ';' : ':')
  const fileName = process.platform === 'win32' ? 'douyin-open-cli.exe' : 'douyin-open-cli'
  for (const dir of pathDirs) {
    if (!dir) continue
    const full = join(dir, fileName)
    if (existsSync(full)) return full
  }
  return null
}

export function resolveDouyinSkillDir(): string {
  return join(homedir(), '.agents', 'skills', 'douyin-open-cli')
}

function parseLastJson(stdout: string): Record<string, unknown> | undefined {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
      try {
        return JSON.parse(lines[i]) as Record<string, unknown>
      } catch {
        /* keep scanning */
      }
    }
  }
  return undefined
}

export function runDouyinCli(args: string[], timeoutMs = 60_000): Promise<DouyinCliResult> {
  const exe = resolveDouyinCliExe()
  if (!exe) {
    return Promise.resolve({
      ok: false,
      stdout: '',
      stderr: '未检测到 douyin-open-cli，请先在「设置 → 工具 CLI」中安装',
      exitCode: null,
    })
  }
  return new Promise((resolvePromise) => {
    execFile(
      exe,
      args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        const json = parseLastJson(String(stdout ?? ''))
        const exitCode =
          err && typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
            ? ((err as unknown as { code: number }).code)
            : err
              ? 1
              : 0
        resolvePromise({
          ok: !err,
          json,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          exitCode,
        })
      },
    )
  })
}

export interface DouyinStatus {
  installed: boolean
  exePath: string
  version: string
  skillInstalled: boolean
  skillDir: string
  loggedIn: boolean
  openId: string
  tokenExpired: boolean
  detail: string
}

export async function getDouyinStatus(): Promise<DouyinStatus> {
  const exe = resolveDouyinCliExe()
  const skillDir = resolveDouyinSkillDir()
  const base: DouyinStatus = {
    installed: Boolean(exe),
    exePath: exe ?? '',
    version: '',
    skillInstalled: existsSync(join(skillDir, 'SKILL.md')),
    skillDir,
    loggedIn: false,
    openId: '',
    tokenExpired: false,
    detail: exe ? '' : '尚未安装',
  }
  if (!exe) return base

  const ver = await runDouyinCli(['--version'], 15_000)
  const verMatch = ver.stdout.match(/(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)/)
  base.version = verMatch ? verMatch[1] : ver.stdout.trim()

  const st = await runDouyinCli(['auth', 'status'], 20_000)
  const data = (st.json?.data ?? {}) as Record<string, unknown>
  base.loggedIn = data.logged_in === true
  base.openId = typeof data.open_id === 'string' ? data.open_id : ''
  base.tokenExpired = data.token_expired === true
  if (base.loggedIn) base.detail = base.tokenExpired ? '登录已过期，将在使用时自动续期' : '已登录'
  else base.detail = '未登录'
  return base
}

async function downloadText(url: string): Promise<string> {
  const resp = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!resp.ok) throw new Error(`下载安装脚本失败 (${resp.status})`)
  return resp.text()
}

/** 按官方指南安装 CLI + 配套 Skill（仅来自官方 CDN，仅追加用户级 PATH） */
export async function installDouyinCli(force = false): Promise<{ ok: boolean; message: string }> {
  if (process.platform === 'win32') {
    const script = await downloadText(`${GUIDE_BASE}/install.ps1`)
    const file = join(resolveAppTempRootDir(), 'douyin-open-cli-install.ps1')
    await writeFile(file, script, 'utf-8')
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, '-AddToPath']
    if (force) args.push('-Force')
    const res = await new Promise<{ ok: boolean; out: string }>((resolvePromise) => {
      execFile(
        'powershell.exe',
        args,
        { windowsHide: true, timeout: 180_000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
        (err, stdout, stderr) => resolvePromise({ ok: !err, out: `${stdout}\n${stderr}`.trim() }),
      )
    })
    return { ok: res.ok, message: res.ok ? '安装完成' : res.out.slice(-400) || '安装失败' }
  }
  const script = await downloadText(`${GUIDE_BASE}/install.sh`)
  const file = join(resolveAppTempRootDir(), 'douyin-open-cli-install.sh')
  await writeFile(file, script, 'utf-8')
  const res = await new Promise<{ ok: boolean; out: string }>((resolvePromise) => {
    execFile(
      'sh',
      force ? [file, '--force'] : [file],
      { timeout: 180_000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => resolvePromise({ ok: !err, out: `${stdout}\n${stderr}`.trim() }),
    )
  })
  return { ok: res.ok, message: res.ok ? '安装完成' : res.out.slice(-400) || '安装失败' }
}

export interface DouyinLoginState {
  status: 'success' | 'pending' | 'error'
  message: string
  expiresAt?: string
  retryAfterSeconds?: number
  /** PNG 二维码的 data URL（仅用于展示给发起登录的用户） */
  qrDataUrl?: string
  verificationUrl?: string
}

function readQrDataUrl(path?: string): string | undefined {
  if (!path || !existsSync(path)) return undefined
  try {
    return `data:image/png;base64,${readFileSync(path).toString('base64')}`
  } catch {
    return undefined
  }
}

function toLoginState(res: DouyinCliResult): DouyinLoginState {
  const j = res.json
  if (!j) {
    return { status: 'error', message: (res.stderr || res.stdout).trim().slice(-300) || '登录命令无响应' }
  }
  const data = (j.data ?? {}) as Record<string, unknown>
  const error = (j.error ?? {}) as Record<string, unknown>
  if (j.ok === false) {
    return {
      status: 'error',
      message: String(error.message ?? error.code ?? '登录失败'),
    }
  }
  const status = String(data.status ?? '')
  if (status === 'pending') {
    return {
      status: 'pending',
      message: '请用抖音「扫一扫」扫描二维码并确认授权',
      expiresAt: typeof data.expires_at === 'string' ? data.expires_at : undefined,
      retryAfterSeconds: typeof data.retry_after_seconds === 'number' ? data.retry_after_seconds : 2,
      qrDataUrl: readQrDataUrl(typeof data.qr_image_path === 'string' ? data.qr_image_path : undefined),
      verificationUrl: typeof data.verification_url === 'string' ? data.verification_url : undefined,
    }
  }
  return { status: 'success', message: '登录成功' }
}

export async function douyinLoginBegin(force = false): Promise<DouyinLoginState> {
  const args = ['auth', 'login', '--begin']
  if (force) args.push('--force')
  return toLoginState(await runDouyinCli(args, 40_000))
}

export async function douyinLoginComplete(): Promise<DouyinLoginState> {
  const state = toLoginState(await runDouyinCli(['auth', 'login', '--complete'], 40_000))
  // pending 状态下 complete 不返回二维码，前端沿用 begin 时的二维码
  return state
}

export async function douyinLogout(): Promise<{ ok: boolean; message: string }> {
  const res = await runDouyinCli(['auth', 'logout'], 20_000)
  return { ok: res.ok && res.json?.ok !== false, message: res.ok ? '已退出登录' : res.stderr.trim() || '退出失败' }
}

const ALLOWED_COMMANDS = new Set(['video list', 'video text', 'video parse', 'user favorites', 'help'])

/** 供智能体调用的受限命令执行：只开放只读查询类命令，不开放登录/写入 */
export async function runDouyinReadCommand(opts: {
  command: string
  data?: Record<string, unknown>
  extraArgs?: string[]
}): Promise<DouyinCliResult> {
  const cmd = opts.command.trim().replace(/\s+/g, ' ')
  if (!ALLOWED_COMMANDS.has(cmd)) {
    return {
      ok: false,
      stdout: '',
      stderr: `不支持的命令「${cmd}」，仅支持：${[...ALLOWED_COMMANDS].join(' / ')}`,
      exitCode: null,
    }
  }
  const args = cmd.split(' ')
  if (opts.data && Object.keys(opts.data).length > 0) {
    args.push('--data', JSON.stringify(opts.data))
  }
  for (const a of opts.extraArgs ?? []) {
    // 禁止注入写入/调试开关
    if (/^--(yes|debug-unsafe|debug)$/i.test(a)) continue
    args.push(a)
  }
  return runDouyinCli(args, 90_000)
}
