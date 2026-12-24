import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import {
  getCurrentNodeDirScope,
  resolveMediaDir,
  resolveNodeDir,
  resolveTempRootDir,
} from '../storage/mediaCache'

export type ShellKind = 'auto' | 'powershell' | 'cmd' | 'bash'

export interface ShellRunResult {
  ok: boolean
  exitCode: number | null
  cwd: string
  shell: string
  stdout: string
  stderr: string
  durationMs: number
}

const MAX_OUTPUT_CHARS = 24_000

function truncateOutput(raw: string): string {
  if (raw.length <= MAX_OUTPUT_CHARS) return raw
  const head = raw.slice(0, 18_000)
  const tail = raw.slice(-4_000)
  return `${head}\n\n... [已截断 ${raw.length - 22_000} 字符] ...\n\n${tail}`
}

function expandDir(raw?: string): string {
  const trimmed = String(raw ?? '').trim().replace(/^["']+|["']+$/g, '')
  if (!trimmed) return ''
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(homedir(), trimmed.slice(2))
  }
  return isAbsolute(trimmed) ? resolve(trimmed) : resolve(resolveMediaDir(), trimmed)
}

function resolveShellInvocation(
  command: string,
  shellKind: ShellKind,
): { exe: string; args: string[]; label: string } {
  const isWin = process.platform === 'win32'
  const effective: Exclude<ShellKind, 'auto'> =
    shellKind === 'auto' ? (isWin ? 'powershell' : 'bash') : shellKind

  if (effective === 'powershell') {
    const wrapped = `[Console]::InputEncoding=[System.Text.Encoding]::UTF8; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`
    return {
      exe: isWin ? 'powershell.exe' : 'pwsh',
      args: ['-NoProfile', '-NonInteractive', '-Command', wrapped],
      label: 'PowerShell',
    }
  }
  if (effective === 'cmd') {
    return {
      exe: 'cmd.exe',
      args: ['/d', '/s', '/c', `chcp 65001 >nul & ${command}`],
      label: 'CMD',
    }
  }
  return {
    exe: isWin ? 'bash' : '/bin/bash',
    args: ['-lc', command],
    label: 'Bash',
  }
}

/**
 * 在指定工作目录（默认使用设置中的素材存储目录）执行单条命令行，返回 stdout / stderr / exitCode。
 */
export async function runShellCommand(opts: {
  command: string
  cwd?: string
  shell?: ShellKind
  timeoutMs?: number
}): Promise<ShellRunResult> {
  const command = String(opts.command ?? '').trim()
  const mediaDir = resolveMediaDir()
  const resolvedCwd = expandDir(opts.cwd) || mediaDir
  if (!existsSync(resolvedCwd)) {
    mkdirSync(resolvedCwd, { recursive: true })
  }
  if (!command) {
    return {
      ok: false,
      exitCode: null,
      cwd: resolvedCwd,
      shell: 'none',
      stdout: '',
      stderr: '命令不能为空',
      durationMs: 0,
    }
  }

  const timeoutMs = Math.max(5_000, Math.min(600_000, opts.timeoutMs ?? 60_000))
  const shellKind: ShellKind =
    opts.shell === 'powershell' || opts.shell === 'cmd' || opts.shell === 'bash' ? opts.shell : 'auto'
  const inv = resolveShellInvocation(command, shellKind)
  const startedAt = Date.now()
  const tempDir = resolveTempRootDir()
  const nodeScope = getCurrentNodeDirScope()
  const nodeDir = nodeScope ? resolveNodeDir(nodeScope) : ''

  return new Promise<ShellRunResult>((resolvePromise) => {
    const child = spawn(inv.exe, inv.args, {
      signal: nodeScope?.signal,
      cwd: resolvedCwd,
      env: {
        ...process.env,
        CREATEFLOW_MEDIA_DIR: mediaDir,
        CREATEFLOW_TEMP_DIR: tempDir,
        ...(nodeDir ? { CREATEFLOW_NODE_DIR: nodeDir } : {}),
        TMP: tempDir,
        TEMP: tempDir,
        TMPDIR: tempDir,
        PYTHONIOENCODING: 'utf-8',
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    let settled = false

    const finish = (ok: boolean, exitCode: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise({
        ok,
        exitCode,
        cwd: resolvedCwd,
        shell: inv.label,
        stdout: truncateOutput(stdout.trim()),
        stderr: truncateOutput(stderr.trim()),
        durationMs: Date.now() - startedAt,
      })
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      stderr += `\n[Timeout] 命令执行超过 ${Math.round(timeoutMs / 1000)} 秒已中止`
      finish(false, null)
    }, timeoutMs)

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8')
    })
    child.on('error', (err) => {
      stderr += `\n${err.message}`
      finish(false, null)
    })
    child.on('close', (code) => {
      finish(code === 0, code)
    })
  })
}
