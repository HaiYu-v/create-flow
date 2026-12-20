import { execFile, spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  getCurrentNodeDirScope,
  resolveMediaDir,
  resolveNodeDir,
  resolveTempRootDir,
} from '../storage/mediaCache'

let cachedSkillGuide: string | null = null

export function resolveEgoBrowserExe(): string {
  const binName = process.platform === 'win32' ? 'ego-browser.exe' : 'ego-browser'
  const candidates: string[] = [
    join(homedir(), '.local', 'share', 'ego', 'active_version_dir', binName),
  ]

  if (process.platform === 'win32') {
    const appRoots = [
      process.env.ProgramFiles && join(process.env.ProgramFiles, 'Citro Labs', 'ego lite', 'Application'),
      process.env['ProgramFiles(x86)'] &&
        join(process.env['ProgramFiles(x86)'], 'Citro Labs', 'ego lite', 'Application'),
      process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Citro Labs', 'ego lite', 'Application'),
    ].filter((p): p is string => Boolean(p))

    for (const root of appRoots) {
      candidates.push(join(root, 'Current', binName))
      if (existsSync(root)) {
        try {
          const versions = readdirSync(root, { withFileTypes: true })
            .filter((d) => d.isDirectory() && /^\d+\.\d+/.test(d.name))
            .map((d) => d.name)
            .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
          for (const v of versions) {
            candidates.push(join(root, v, binName))
          }
        } catch {
          /* ignore */
        }
      }
    }
  }

  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return binName
}

export async function getEgoSkillGuide(forceRefresh = false): Promise<string> {
  if (cachedSkillGuide && !forceRefresh) return cachedSkillGuide
  const exe = resolveEgoBrowserExe()
  return new Promise((resolve, reject) => {
    execFile(
      exe,
      ['skill'],
      {
        encoding: 'utf-8',
        timeout: 15_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(
            new Error(
              `无法读取 ego-browser skill（请确认本机已安装 Ego）：${stderr || err.message}`,
            ),
          )
          return
        }
        const text = (stdout || '').trim()
        if (!text) {
          reject(new Error('ego-browser skill 返回为空'))
          return
        }
        cachedSkillGuide = text
        resolve(text)
      },
    )
  })
}

export interface EgoScriptResult {
  ok: boolean
  exitCode: number | null
  stdout: string
  stderr: string
}

const MAX_OUTPUT_CHARS = 24_000

function truncateOutput(raw: string): string {
  if (raw.length <= MAX_OUTPUT_CHARS) return raw
  const head = raw.slice(0, 18_000)
  const tail = raw.slice(-4_000)
  return `${head}\n\n... [已截断 ${raw.length - 22_000} 字符] ...\n\n${tail}`
}

/**
 * Runs an ESM JavaScript snippet via `ego-browser nodejs` using a temporary UTF-8 `.mjs` file
 * imported via `file:///` URL (the official Windows-safe invocation documented by ego-browser).
 */
export async function runEgoNodeScript(
  code: string,
  timeoutMs = 60_000,
): Promise<EgoScriptResult> {
  const exe = resolveEgoBrowserExe()
  const mediaDir = resolveMediaDir()
  await mkdir(mediaDir, { recursive: true })
  const tempDir = resolveTempRootDir()
  await mkdir(tempDir, { recursive: true })
  const filename = `ego-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mjs`
  const scriptPath = join(tempDir, filename)
  const fileUrl = `file:///${scriptPath.replace(/\\/g, '/')}`

  const nodeScope = getCurrentNodeDirScope()
  const nodeDir = nodeScope ? resolveNodeDir(nodeScope) : ''

  await writeFile(scriptPath, code, 'utf-8')

  try {
    return await new Promise<EgoScriptResult>((resolve) => {
      const child = spawn(exe, ['nodejs', '-e', `await import('${fileUrl}')`], {
        cwd: mediaDir,
        env: {
          ...process.env,
          CREATEFLOW_MEDIA_DIR: mediaDir,
          CREATEFLOW_TEMP_DIR: tempDir,
          ...(nodeDir ? { CREATEFLOW_NODE_DIR: nodeDir } : {}),
          TMP: tempDir,
          TEMP: tempDir,
          TMPDIR: tempDir,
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
        resolve({
          ok,
          exitCode,
          stdout: truncateOutput(stdout.trim()),
          stderr: truncateOutput(stderr.trim()),
        })
      }

      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        stderr += `\n[Timeout] 脚本执行超过 ${Math.round(timeoutMs / 1000)} 秒已中止`
        finish(false, null)
      }, Math.max(5_000, timeoutMs))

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

      child.on('close', (codeNum) => {
        finish(codeNum === 0, codeNum)
      })
    })
  } finally {
    void unlink(scriptPath).catch(() => {})
  }
}
