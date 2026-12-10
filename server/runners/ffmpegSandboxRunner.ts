import { spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { resolveFfmpeg } from './videoDownloadRunner'
import {
  registerExistingMediaFile,
  resolveCachedMediaLocalPath,
  resolveMediaDir,
  resolveStructuredMaterialPath,
} from '../storage/mediaCache'

const NETWORK_PROTOCOL_RE = /^(?:https?|ftps?|rtmps?|rtsp|mms|mmsh|tcp|udp|srt|hls|crypto|concat:https?):\/\//i
const FORBIDDEN_FLAGS = new Set([
  '-protocol_whitelist',
  '-i',
  '-filter_complex_script',
  '-filter_script',
  '-filter_script:v',
  '-filter_script:a',
])

export interface FfprobeMediaInfo {
  localPath: string
  relativePath: string
  sizeBytes: number
  durationSec: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
  formatName: string
}

export interface SandboxedFfmpegResult {
  fullPath: string
  relativePath: string
  dirPath: string
  timestamp: string
  mediaUrl: string
  sizeBytes: number
  durationSec: number
  width: number
  height: number
  hasAudio: boolean
  commandSummary: string
}

let cachedFfprobe: { cmd: string; prefixArgs: string[] } | null | undefined

async function runProcess(
  cmd: string,
  args: string[],
  timeoutMs: number,
  cwd: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        reject(new Error(`${cmd} 执行超时（>${Math.round(timeoutMs / 1000)}s）`))
      }
    }, Math.max(5_000, timeoutMs))

    child.stdout?.on('data', (d) => {
      if (stdout.length < 256_000) stdout += String(d)
    })
    child.stderr?.on('data', (d) => {
      if (stderr.length < 128_000) stderr += String(d)
    })
    child.on('error', (err) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        reject(err)
      }
    })
    child.on('close', (code) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolvePromise({ code: code ?? 1, stdout, stderr })
      }
    })
  })
}

async function resolveFfprobe(): Promise<{ cmd: string; prefixArgs: string[] } | null> {
  if (cachedFfprobe !== undefined) return cachedFfprobe
  const candidates: Array<{ cmd: string; prefixArgs: string[] }> = []
  const ffmpeg = await resolveFfmpeg()
  if (ffmpeg && isAbsolute(ffmpeg.cmd)) {
    const sibling = join(
      dirname(ffmpeg.cmd),
      process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe',
    )
    if (existsSync(sibling)) {
      candidates.push({ cmd: sibling, prefixArgs: [] })
    }
  }
  candidates.push({ cmd: 'ffprobe', prefixArgs: [] })
  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || ''
    const wingetLink = join(localApp, 'Microsoft', 'WinGet', 'Links', 'ffprobe.exe')
    if (existsSync(wingetLink)) candidates.push({ cmd: wingetLink, prefixArgs: [] })
  }

  const mediaDir = resolveMediaDir()
  for (const c of candidates) {
    try {
      const res = await runProcess(c.cmd, [...c.prefixArgs, '-version'], 6_000, mediaDir)
      if (res.code === 0) {
        cachedFfprobe = c
        return c
      }
    } catch {
      /* try next */
    }
  }
  cachedFfprobe = null
  return null
}

/** 校验并解析输入路径：必须位于当前素材目录内，严禁越界读取外部磁盘或网络地址 */
export function resolveSandboxedInputPath(raw: string): { fullPath: string; relativePath: string } {
  const trimmed = String(raw ?? '').trim().replace(/^["']|["']$/g, '')
  if (!trimmed) {
    throw new Error('输入文件路径不能为空')
  }
  if (NETWORK_PROTOCOL_RE.test(trimmed)) {
    throw new Error(`安全限制：FFmpeg 沙箱禁止访问网络地址（${trimmed.slice(0, 80)}），仅允许处理素材目录内的本地文件`)
  }

  const mediaRoot = resolve(resolveMediaDir())
  let candidate: string | null = null

  const cached = resolveCachedMediaLocalPath(trimmed)
  if (cached && existsSync(cached)) {
    candidate = resolve(cached)
  } else if (isAbsolute(trimmed)) {
    candidate = resolve(trimmed)
  } else {
    candidate = resolve(mediaRoot, trimmed)
  }

  const rel = relative(mediaRoot, candidate)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(
      `安全限制：禁止访问素材目录之外的文件（${trimmed.slice(0, 120)}）。所有输入文件必须位于素材目录：${mediaRoot}`,
    )
  }
  if (!existsSync(candidate) || !statSync(candidate).isFile()) {
    throw new Error(`素材目录内未找到文件：${trimmed.slice(0, 120)}`)
  }
  return {
    fullPath: candidate,
    relativePath: rel.replace(/\\/g, '/'),
  }
}

/** 校验 FFmpeg 参数数组，防止注入网络协议、外部路径或非法标志 */
function validateFfmpegExtraArgs(args: string[], mediaRoot: string): string[] {
  const cleaned: string[] = []
  for (const raw of args) {
    const token = String(raw ?? '')
    if (!token) continue
    const lower = token.toLowerCase().trim()
    if (FORBIDDEN_FLAGS.has(lower)) {
      throw new Error(`安全限制：参数 ${token} 由沙箱统一接管，请勿在 args 中直接传入`)
    }
    if (NETWORK_PROTOCOL_RE.test(lower)) {
      throw new Error(`安全限制：参数中禁止包含网络协议地址（${token.slice(0, 80)}）`)
    }
    // 禁止引用素材目录之外的绝对路径（Windows 盘符路径或 UNC 路径）
    if (/^(?:[a-zA-Z]:[\\/]|\\\\)/.test(token)) {
      const resolved = resolve(token)
      const rel = relative(mediaRoot, resolved)
      if (rel.startsWith('..') || isAbsolute(rel)) {
        throw new Error(`安全限制：参数禁止引用素材目录之外的路径（${token.slice(0, 80)}）`)
      }
    }
    cleaned.push(token)
  }
  return cleaned
}

function parseFrameRate(raw: string | undefined): number {
  if (!raw) return 0
  const parts = raw.split('/')
  if (parts.length === 2) {
    const num = Number(parts[0])
    const den = Number(parts[1])
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Number((num / den).toFixed(2))
    }
  }
  const n = Number(raw)
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0
}

/** 探测素材目录内音视频文件的元信息（优先 ffprobe，缺失时自动回退 ffmpeg -i） */
export async function runSandboxedFfprobe(opts: {
  inputPath: string
  timeoutMs?: number
}): Promise<FfprobeMediaInfo> {
  const { fullPath, relativePath } = resolveSandboxedInputPath(opts.inputPath)
  const sizeBytes = statSync(fullPath).size
  const mediaRoot = resolveMediaDir()
  const timeoutMs = Math.min(60_000, Math.max(5_000, opts.timeoutMs ?? 20_000))

  const ffprobe = await resolveFfprobe()
  if (ffprobe) {
    const args = [
      ...ffprobe.prefixArgs,
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      fullPath,
    ]
    const res = await runProcess(ffprobe.cmd, args, timeoutMs, mediaRoot)
    if (res.code === 0 && res.stdout.trim()) {
      try {
        const parsed = JSON.parse(res.stdout) as {
          format?: { duration?: string; format_name?: string }
          streams?: Array<{
            codec_type?: string
            codec_name?: string
            width?: number
            height?: number
            avg_frame_rate?: string
            r_frame_rate?: string
          }>
        }
        const vStream = parsed.streams?.find((s) => s.codec_type === 'video')
        const aStream = parsed.streams?.find((s) => s.codec_type === 'audio')
        const dur = Number(parsed.format?.duration ?? 0)
        return {
          localPath: fullPath,
          relativePath,
          sizeBytes,
          durationSec: Number.isFinite(dur) ? Number(dur.toFixed(2)) : 0,
          width: Number(vStream?.width ?? 0) || 0,
          height: Number(vStream?.height ?? 0) || 0,
          fps: parseFrameRate(vStream?.avg_frame_rate || vStream?.r_frame_rate),
          videoCodec: vStream?.codec_name ?? '',
          audioCodec: aStream?.codec_name ?? '',
          hasAudio: Boolean(aStream),
          formatName: parsed.format?.format_name ?? '',
        }
      } catch {
        /* fallback to ffmpeg stderr parsing */
      }
    }
  }

  const ffmpeg = await resolveFfmpeg()
  if (!ffmpeg) {
    throw new Error('本机未检测到 FFmpeg / FFprobe，请先安装 FFmpeg')
  }
  const res = await runProcess(
    ffmpeg.cmd,
    [...ffmpeg.prefixArgs, '-protocol_whitelist', 'file,pipe', '-i', fullPath],
    timeoutMs,
    mediaRoot,
  )
  const stderr = res.stderr
  const durM = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
  const durationSec = durM ? Number(durM[1]) * 3600 + Number(durM[2]) * 60 + Number(durM[3]) : 0
  const dimM = /Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})(?:[\s,[]|$)/.exec(stderr)
  const fpsM = /(\d+(?:\.\d+)?)\s*fps/.exec(stderr)
  const vCodecM = /Video:\s*([a-zA-Z0-9_]+)/.exec(stderr)
  const aCodecM = /Audio:\s*([a-zA-Z0-9_]+)/.exec(stderr)

  return {
    localPath: fullPath,
    relativePath,
    sizeBytes,
    durationSec: Number(durationSec.toFixed(2)),
    width: dimM ? Number(dimM[1]) : 0,
    height: dimM ? Number(dimM[2]) : 0,
    fps: fpsM ? Number(fpsM[1]) : 0,
    videoCodec: vCodecM ? vCodecM[1] : '',
    audioCodec: aCodecM ? aCodecM[1] : '',
    hasAudio: Boolean(aCodecM),
    formatName: '',
  }
}

/**
 * 在严格沙箱内执行 FFmpeg：
 * - 无 Shell 注入（shell: false）
 * - 禁止网络协议（-protocol_whitelist file,pipe）
 * - 输入路径锁死在素材目录内
 * - 输出路径自动按「工作流名称/[数据流/]组件名-组件id/yyyy-mm-dd~HH-mm-ss/素材名称」生成
 */
export async function runSandboxedFfmpeg(opts: {
  inputs: string[]
  inputArgs?: string[]
  args: string[]
  outputFilename: string
  workflowName?: string
  dataFlow?: string
  componentName?: string
  componentId?: string
  batchTimestamp?: string
  timeoutMs?: number
}): Promise<SandboxedFfmpegResult> {
  const ffmpeg = await resolveFfmpeg()
  if (!ffmpeg) {
    throw new Error('本机未检测到 FFmpeg，请先安装 FFmpeg 后再使用「FFmpeg 技能」')
  }
  if (!Array.isArray(opts.inputs) || opts.inputs.length === 0) {
    throw new Error('请至少提供 1 个输入文件（inputs）')
  }

  const mediaRoot = resolve(resolveMediaDir())
  const resolvedInputs = opts.inputs.map((p) => resolveSandboxedInputPath(p))
  const safeInputArgs = validateFfmpegExtraArgs(opts.inputArgs ?? [], mediaRoot)
  const safeArgs = validateFfmpegExtraArgs(opts.args ?? [], mediaRoot)

  const out = resolveStructuredMaterialPath({
    workflowName: opts.workflowName,
    dataFlow: opts.dataFlow,
    componentName: opts.componentName,
    componentId: opts.componentId,
    filename: opts.outputFilename,
    timestamp: opts.batchTimestamp,
  })

  const finalArgs: string[] = [
    ...ffmpeg.prefixArgs,
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-protocol_whitelist',
    'file,pipe',
    ...safeInputArgs,
  ]
  for (const inp of resolvedInputs) {
    finalArgs.push('-i', inp.fullPath)
  }
  finalArgs.push(...safeArgs, out.fullPath)

  const timeoutMs = Math.min(600_000, Math.max(15_000, opts.timeoutMs ?? 300_000))
  const res = await runProcess(ffmpeg.cmd, finalArgs, timeoutMs, mediaRoot)
  if (res.code !== 0 || !existsSync(out.fullPath)) {
    throw new Error(`FFmpeg 执行失败（exit=${res.code}）：${(res.stderr || res.stdout).slice(-400)}`)
  }

  const st = statSync(out.fullPath)
  if (st.size < 128) {
    throw new Error(`FFmpeg 输出文件异常过小（${st.size} 字节）`)
  }

  // 自动探测产出文件元信息，便于智能体核验结果
  let meta: FfprobeMediaInfo | null = null
  try {
    meta = await runSandboxedFfprobe({ inputPath: out.fullPath, timeoutMs: 15_000 })
  } catch {
    /* 非音视频输出（如提取单帧图片）允许跳过探针 */
  }

  const summaryInputs = resolvedInputs.map((i) => `-i "${i.relativePath}"`).join(' ')
  const commandSummary = `ffmpeg ${safeInputArgs.join(' ')} ${summaryInputs} ${safeArgs.join(' ')} "${out.relativePath}"`
    .replace(/\s+/g, ' ')
    .trim()

  const mediaUrl = registerExistingMediaFile({
    fullPath: out.fullPath,
    relativePath: out.relativePath,
    prompt: commandSummary,
    model: 'ffmpeg-sandbox',
    nodeTitle: opts.componentName || 'FFmpeg 技能',
  })

  return {
    fullPath: out.fullPath,
    relativePath: out.relativePath,
    dirPath: out.dirPath,
    timestamp: out.timestamp,
    mediaUrl,
    sizeBytes: st.size,
    durationSec: meta?.durationSec ?? 0,
    width: meta?.width ?? 0,
    height: meta?.height ?? 0,
    hasAudio: meta?.hasAudio ?? false,
    commandSummary,
  }
}
