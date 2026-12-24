import { spawn } from 'node:child_process'
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import {
  getCurrentNodeDirScope,
  resolveMediaDir,
  resolveNodeDir,
  resolveTempRootDir,
} from '../storage/mediaCache'
import { materializeArtifactRefsForExternal } from '../storage/artifactStore'
import { basename, dirname, join, resolve } from 'node:path'

export interface PythonRunResult {
  ok: boolean
  exitCode: number | null
  stdout: string
  stderr: string
}

export interface DiskPyScriptItem {
  id: string
  name: string
  description: string
  code: string
  updatedAt: number
}

const MAX_OUT = 24_000
let customGlobalPythonDir = ''

function expandPath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(homedir(), trimmed.slice(2))
  }
  return resolve(trimmed)
}

export function defaultPythonScriptsDir(): string {
  return resolve(process.cwd(), 'python-scripts')
}

export function setCustomPythonScriptsDir(dir: string | undefined | null): void {
  const trimmed = typeof dir === 'string' ? dir.trim() : ''
  customGlobalPythonDir = trimmed ? expandPath(trimmed) : ''
}

function sanitizeNodeScope(nodeId?: string | null): string {
  const raw = typeof nodeId === 'string' ? nodeId.trim() : ''
  if (!raw) return ''
  return raw.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64)
}

export function resolvePythonScriptsDir(
  nodeDir?: string | null,
  nodeId?: string | null,
): string {
  const local = typeof nodeDir === 'string' ? nodeDir.trim() : ''
  if (local) return expandPath(local)
  const base = customGlobalPythonDir || defaultPythonScriptsDir()
  const scope = sanitizeNodeScope(nodeId)
  return scope ? join(base, scope) : base
}

export function sanitizePyScriptName(rawName: string): string {
  const base = basename(rawName.trim()).replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
  if (!base || base === '.' || base === '..') return ''
  return base.endsWith('.py') ? base : `${base}.py`
}

function extractDescriptionFromCode(code: string): string {
  const lines = code.split(/\r?\n/).slice(0, 8)
  for (const line of lines) {
    const trimmed = line.trim()
    const descMatch = trimmed.match(/^#\s*(?:description|desc|说明)\s*[:：]\s*(.+)$/i)
    if (descMatch?.[1]) return descMatch[1].trim()
  }
  const docMatch = code.match(/^\s*(?:#[^\n]*\n)*\s*(?:"""|''')([\s\S]*?)(?:"""|''')/)
  if (docMatch?.[1]) {
    const firstLine = docMatch[1]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean)
    if (firstLine) return firstLine.slice(0, 120)
  }
  return ''
}

function applyDescriptionHeader(code: string, description?: string): string {
  const desc = description?.trim()
  if (!desc) return code
  const existing = extractDescriptionFromCode(code)
  if (existing === desc) return code
  // Replace existing `# description: ...` line if present
  const replaced = code.replace(
    /^(#\s*(?:description|desc|说明)\s*[:：]\s*)(.+)$/im,
    `$1${desc}`,
  )
  if (replaced !== code) return replaced
  // Insert after coding/shebang header if present
  const lines = code.split(/\r?\n/)
  let insertAt = 0
  while (
    insertAt < lines.length &&
    (lines[insertAt].startsWith('#!') || /coding[:=]\s*[-\w.]+/.test(lines[insertAt]))
  ) {
    insertAt++
  }
  lines.splice(insertAt, 0, `# description: ${desc}`)
  return lines.join('\n')
}

export async function listPythonScriptsInDir(
  nodeDir?: string | null,
  nodeId?: string | null,
): Promise<{ dir: string; scripts: DiskPyScriptItem[] }> {
  const dir = resolvePythonScriptsDir(nodeDir, nodeId)
  let entries: string[] = []
  try {
    entries = await readdir(dir)
  } catch {
    return { dir, scripts: [] }
  }

  const pyNames = entries
    .filter((name) => name.toLowerCase().endsWith('.py'))
    .sort((a, b) => a.localeCompare(b))

  const scripts: DiskPyScriptItem[] = []
  for (const name of pyNames) {
    const fullPath = join(dir, name)
    try {
      const st = await stat(fullPath)
      if (!st.isFile()) continue
      const code = await readFile(fullPath, 'utf-8')
      scripts.push({
        id: name,
        name,
        description: extractDescriptionFromCode(code),
        code,
        updatedAt: Math.round(st.mtimeMs),
      })
    } catch {
      /* skip unreadable file */
    }
  }
  return { dir, scripts }
}

export async function savePythonScriptInDir(opts: {
  nodeDir?: string | null
  nodeId?: string | null
  name: string
  code: string
  description?: string
  previousName?: string
}): Promise<{ dir: string; name: string; filePath: string }> {
  const dir = resolvePythonScriptsDir(opts.nodeDir, opts.nodeId)
  const cleanName = sanitizePyScriptName(opts.name)
  if (!cleanName) {
    throw new Error('脚本名称不合法')
  }
  await mkdir(dir, { recursive: true })
  const filePath = join(dir, cleanName)
  const finalCode = applyDescriptionHeader(opts.code, opts.description)
  await writeFile(filePath, finalCode, 'utf-8')

  if (opts.previousName) {
    const prevClean = sanitizePyScriptName(opts.previousName)
    if (prevClean && prevClean !== cleanName) {
      await unlink(join(dir, prevClean)).catch(() => {})
    }
  }

  return { dir, name: cleanName, filePath }
}

export async function deletePythonScriptInDir(
  nodeDir: string | null | undefined,
  name: string,
  nodeId?: string | null,
): Promise<{ dir: string; deleted: boolean; name: string }> {
  const dir = resolvePythonScriptsDir(nodeDir, nodeId)
  const cleanName = sanitizePyScriptName(name)
  if (!cleanName) return { dir, deleted: false, name: '' }
  try {
    await unlink(join(dir, cleanName))
    return { dir, deleted: true, name: cleanName }
  } catch {
    return { dir, deleted: false, name: cleanName }
  }
}

function clip(s: string): string {
  if (s.length <= MAX_OUT) return s
  return `${s.slice(0, 18_000)}\n\n... [已截断 ${s.length - 22_000} 字符] ...\n\n${s.slice(-4_000)}`
}

async function spawnPythonArgs(
  cliArgs: string[],
  opts: { stdin?: string; timeoutMs?: number; cwd?: string } = {},
): Promise<PythonRunResult> {
  const timeoutMs = Math.max(3_000, Math.min(300_000, opts.timeoutMs ?? 60_000))
  const cwd = opts.cwd || process.cwd()

  const tempDir = resolveTempRootDir()
  const nodeScope = getCurrentNodeDirScope()
  const nodeDir = nodeScope ? resolveNodeDir(nodeScope) : ''

  const trySpawn = (
    cmd: string,
    extraArgs: string[] = [],
  ): Promise<PythonRunResult & { enoent?: boolean }> =>
    new Promise((resolvePromise) => {
      const child = spawn(cmd, [...extraArgs, ...cliArgs], {
        signal: nodeScope?.signal,
        cwd,
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
          CREATEFLOW_MEDIA_DIR: resolveMediaDir(),
          CREATEFLOW_RESOURCE_DIR: resolveMediaDir(),
          CREATEFLOW_TEMP_DIR: tempDir,
          ...(nodeDir ? { CREATEFLOW_NODE_DIR: nodeDir } : {}),
          TMP: tempDir,
          TEMP: tempDir,
          TMPDIR: tempDir,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      })

      let stdout = ''
      let stderr = ''
      let settled = false

      const done = (res: PythonRunResult & { enoent?: boolean }) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolvePromise(res)
      }

      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        stderr += `\n[Timeout] Python 脚本执行超过 ${Math.round(timeoutMs / 1000)} 秒已中止`
        done({ ok: false, exitCode: null, stdout: clip(stdout.trim()), stderr: clip(stderr.trim()) })
      }, timeoutMs)

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf-8')
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf-8')
      })
      child.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') {
          done({ ok: false, exitCode: null, stdout: '', stderr: err.message, enoent: true })
          return
        }
        stderr += `\n${err.message}`
        done({ ok: false, exitCode: null, stdout: clip(stdout.trim()), stderr: clip(stderr.trim()) })
      })
      child.on('close', (exitCode) => {
        done({
          ok: exitCode === 0,
          exitCode,
          stdout: clip(stdout.trim()),
          stderr: clip(stderr.trim()),
        })
      })

      if (opts.stdin !== undefined && opts.stdin !== '') {
        child.stdin?.write(opts.stdin, 'utf-8')
      }
      child.stdin?.end()
    })

  let res = await trySpawn('python')
  if (res.enoent) {
    res = await trySpawn(
      process.platform === 'win32' ? 'py' : 'python3',
      process.platform === 'win32' ? ['-3'] : [],
    )
  }
  if (res.enoent) {
    return {
      ok: false,
      exitCode: null,
      stdout: '',
      stderr: '未在本机找到 python / python3 / py，请先安装 Python 并加入 PATH',
    }
  }
  return { ok: res.ok, exitCode: res.exitCode, stdout: res.stdout, stderr: res.stderr }
}

async function spawnPythonFile(
  filePath: string,
  opts: { stdin?: string; args?: string[]; timeoutMs?: number; cwd?: string } = {},
): Promise<PythonRunResult> {
  const safeArgs = opts.args ? materializeArtifactRefsForExternal(opts.args) : []
  return await spawnPythonArgs([filePath, ...safeArgs], {
    stdin: opts.stdin,
    timeoutMs: opts.timeoutMs,
    cwd: opts.cwd || dirname(filePath),
  })
}

/**
 * 执行一次性临时 Python 代码：
 * 优先直接用 `python -c <code>` 在内存中执行，不写任何 .py 文件；
 * 仅在代码超长（可能触及 Windows 命令行长度限制）时回退到系统临时文件并在执行后立即删除。
 */
export async function runPythonScript(
  code: string,
  opts: { stdin?: string; args?: string[]; timeoutMs?: number; dir?: string; nodeId?: string } = {},
): Promise<PythonRunResult> {
  const effectiveCwd = resolvePythonScriptsDir(opts.dir, opts.nodeId)
  let cwdToUse: string | undefined
  try {
    const st = await stat(effectiveCwd)
    if (st.isDirectory()) cwdToUse = effectiveCwd
  } catch {
    cwdToUse = process.cwd()
  }

  const safeArgs = opts.args ? materializeArtifactRefsForExternal(opts.args) : []

  // 短/中等长度代码直接 `python -c` 执行，零落盘
  if (code.length <= 20_000 && !code.includes('\0')) {
    return await spawnPythonArgs(['-c', code, ...safeArgs], {
      stdin: opts.stdin,
      timeoutMs: opts.timeoutMs,
      cwd: cwdToUse,
    })
  }

  // 超长代码回退到当前节点 `.tmp/` 临时文件，跑完立即删除
  const tempDir = resolveTempRootDir()
  await mkdir(tempDir, { recursive: true })
  const filename = `script-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.py`
  const filePath = join(tempDir, filename)
  await writeFile(filePath, code, 'utf-8')
  try {
    return await spawnPythonFile(filePath, {
      stdin: opts.stdin,
      args: opts.args,
      timeoutMs: opts.timeoutMs,
      cwd: cwdToUse,
    })
  } finally {
    void unlink(filePath).catch(() => {})
  }
}

export async function runPythonFileInDir(
  nodeDir: string | null | undefined,
  scriptName: string,
  opts: { stdin?: string; args?: string[]; timeoutMs?: number; nodeId?: string } = {},
): Promise<PythonRunResult> {
  const dir = resolvePythonScriptsDir(nodeDir, opts.nodeId)
  const cleanName = sanitizePyScriptName(scriptName)
  if (!cleanName) {
    return { ok: false, exitCode: null, stdout: '', stderr: '脚本名称不合法' }
  }
  const filePath = join(dir, cleanName)
  return await spawnPythonFile(filePath, { ...opts, cwd: dir })
}
