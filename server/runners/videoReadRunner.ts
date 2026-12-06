import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cacheMediaBuffer, resolveCachedMediaLocalPath } from '../storage/mediaCache'
import { resolveFfmpeg } from './videoDownloadRunner'
// 完整移植自 SAOS-3624/dsh-see-now 核心视觉管道（多信号切点 + 1~8 档因果密度分级 + 2D 装箱 + 图内帧号 + 底部音轨波形条）
import { createPipeline } from '../dshSeeNow/pipeline.js'

export type VideoReadQuality = 'low' | 'standard' | 'high'
export type VideoReadMode = 'grid' | 'scene'

/** 原版 dsh-see-now SIZES：宽度严格对齐 42px patch 网格，无浪费列 */
const QUALITY_SIZES: Record<VideoReadQuality, { width: number; height: number }> = {
  low: { width: 798, height: 450 }, // 222 tok/张（12px 音轨条）
  standard: { width: 1050, height: 600 }, // 392 tok/张（30px 音轨条）
  high: { width: 1260, height: 720 }, // 560 tok/张（36px 音轨条）
}

export interface ExtractedFrameMeta {
  index: number
  timeSec: number
  timeLabel: string
  tier?: number
  via?: string
}

export interface ContactSheetItem {
  url: string
  dataUrl: string
  startSec: number
  endSec: number
  startLabel: string
  endLabel: string
  frameCount: number
  frameLabels: string[]
  width?: number
  height?: number
  audioStripHeight?: number
}

export interface VideoReadExtractResult {
  durationSec: number
  frameCount: number
  quality: VideoReadQuality
  mode: VideoReadMode
  frames: ExtractedFrameMeta[]
  sheets: ContactSheetItem[]
}

interface DshPipelineSheet {
  at: number
  from: number
  to: number
  png: Buffer
  w: number
  h: number
  strip: number
  frames: Array<{ t: number; tier: number; level: number; via: string }>
}

export function formatTimecode(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rem = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(rem)}` : `${pad(m)}:${pad(rem)}`
}

function runBin(
  cmd: string,
  args: string[],
  timeoutMs = 180_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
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
        reject(new Error(`${cmd} 执行超时`))
      }
    }, timeoutMs)
    child.stdout?.on('data', (d) => {
      if (stdout.length < 256_000) stdout += String(d)
    })
    child.stderr?.on('data', (d) => {
      if (stderr.length < 512_000) stderr += String(d)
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
        resolve({ code: code ?? 1, stdout, stderr })
      }
    })
  })
}

async function resolveVideoLocalFile(source: string, stageDir: string): Promise<string> {
  const trimmed = source.trim()
  if (!trimmed) throw new Error('缺少视频输入（请连入视频节点或提供本地视频路径/链接）')

  const cachedPath = resolveCachedMediaLocalPath(trimmed)
  if (cachedPath && existsSync(cachedPath)) return cachedPath

  const unquoted = trimmed.replace(/^["']|["']$/g, '')
  if (existsSync(unquoted)) return unquoted

  if (/^https?:\/\//i.test(trimmed)) {
    const resp = await fetch(trimmed, { redirect: 'follow', signal: AbortSignal.timeout(120_000) })
    if (!resp.ok) throw new Error(`下载视频失败：HTTP ${resp.status}`)
    const buf = Buffer.from(await resp.arrayBuffer())
    const out = join(stageDir, 'input.mp4')
    writeFileSync(out, buf)
    return out
  }

  throw new Error(`无法读取视频文件：${trimmed.slice(0, 120)}`)
}

async function probeDurationSec(
  ffmpegBin: { cmd: string; prefixArgs: string[] },
  localVideo: string,
): Promise<number> {
  const res = await runBin(ffmpegBin.cmd, [...ffmpegBin.prefixArgs, '-i', localVideo], 20_000)
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(res.stderr)
  if (!m) return 0
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

/**
 * 提取视频音轨的每 0.1s 响度曲线（dB），供 dsh-see-now 在宫格底部免费绘制音轨波形条与静音灰块。
 * 无音轨时返回 null，不影响画面抽帧。
 */
async function extractAudioLoudnessDb(
  ffmpegBin: { cmd: string; prefixArgs: string[] },
  localVideo: string,
  stepSec = 0.1,
): Promise<{ step: number; db: number[] } | null> {
  const sampleRate = 8000
  const samplesPerWindow = Math.max(1, Math.round(sampleRate * stepSec))
  const bytesPerWindow = samplesPerWindow * 2 // s16le mono

  return new Promise((resolve) => {
    const child = spawn(
      ffmpegBin.cmd,
      [
        ...ffmpegBin.prefixArgs,
        '-v',
        'error',
        '-i',
        localVideo,
        '-vn',
        '-ac',
        '1',
        '-ar',
        String(sampleRate),
        '-f',
        's16le',
        'pipe:1',
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    )

    const db: number[] = []
    let carry: Buffer = Buffer.alloc(0)
    let settled = false
    const finish = (val: { step: number; db: number[] } | null) => {
      if (!settled) {
        settled = true
        resolve(val)
      }
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      finish(db.length > 1 ? { step: stepSec, db } : null)
    }, 45_000)

    child.stdout?.on('data', (chunk: Buffer) => {
      const merged = carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk
      let offset = 0
      while (offset + bytesPerWindow <= merged.length) {
        let sumSq = 0
        for (let i = 0; i < samplesPerWindow; i += 1) {
          const s = merged.readInt16LE(offset + i * 2) / 32768
          sumSq += s * s
        }
        const rms = Math.sqrt(sumSq / samplesPerWindow)
        db.push(rms > 1e-6 ? 20 * Math.log10(rms) : -120)
        offset += bytesPerWindow
      }
      carry = offset < merged.length ? merged.subarray(offset) : Buffer.alloc(0)
    })

    child.on('error', () => {
      clearTimeout(timer)
      finish(null)
    })
    child.on('close', () => {
      clearTimeout(timer)
      finish(db.length > 1 ? { step: stepSec, db } : null)
    })
  })
}

/**
 * 使用移植的 dsh-see-now 核心引擎处理离线视频：
 * - FFmpeg 解码 rgb24 帧流 -> pipeline.push({ t, buf, wall })
 * - 多信号切点检测（abs / spike / 运动补偿 mc / 背景稳定守卫）+ 积分帧 + 兜底帧
 * - 1~8 档因果密度分级 + 2D 装箱（或 scene 单帧模式）
 * - 图内烧录黄底黑边帧编号 + 底部零额外 Token 音轨响度波形条与切点刻度
 */
export async function extractVideoContactSheets(opts: {
  videoSource: string
  quality?: VideoReadQuality
  mode?: VideoReadMode
  maxSheets?: number
  nodeTitle?: string
}): Promise<VideoReadExtractResult> {
  const ffmpegBin = await resolveFfmpeg()
  if (!ffmpegBin) {
    throw new Error('本机未检测到 FFmpeg，请先安装 FFmpeg 后再使用「读视频」')
  }

  const quality: VideoReadQuality = opts.quality ?? 'standard'
  const mode: VideoReadMode = opts.mode ?? 'grid'
  const maxSheets = Math.min(20, Math.max(1, Math.round(opts.maxSheets ?? 6)))
  const { width, height } = QUALITY_SIZES[quality]

  const stage = mkdtempSync(join(tmpdir(), 'cf-vread-'))
  try {
    const localVideo = await resolveVideoLocalFile(opts.videoSource, stage)
    const [durationSec, audioCurve] = await Promise.all([
      probeDurationSec(ffmpegBin, localVideo),
      extractAudioLoudnessDb(ffmpegBin, localVideo, 0.1),
    ])

    // 根据视频时长自适应采样帧率（pipeline 内置 timeNormalizeFrames 自动折算秒数，保持切点判定一致）
    const sampleFps =
      durationSec > 900 ? 2 : durationSec > 300 ? 4 : durationSec > 90 ? 6 : 12
    const baseWall = Date.now()

    const audioAdapter = audioCurve
      ? {
          levels(wallFrom: number, wallTo: number) {
            const t0 = Math.max(0, (wallFrom - baseWall) / 1000)
            const t1 = Math.max(t0 + audioCurve.step, (wallTo - baseWall) / 1000)
            const i0 = Math.max(0, Math.floor(t0 / audioCurve.step))
            const i1 = Math.min(audioCurve.db.length, Math.ceil(t1 / audioCurve.step))
            const slice = audioCurve.db.slice(i0, i1)
            return slice.length > 1 ? { step: audioCurve.step, db: slice } : null
          },
        }
      : null

    const pipeline = createPipeline({
      width,
      height,
      fps: sampleFps,
      timeNormalizeFrames: true,
      queueDepth: 0, // 离线模式保留全部宫格，结束后再按 maxSheets 均匀筛选
      audio: audioAdapter,
      ...(mode === 'scene' ? { tierMap: [1, 1, 1, 1, 1, 1, 1, 1] } : {}),
    })

    const frameBytes = width * height * 3
    const vf = `fps=${sampleFps},scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x121214`

    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        ffmpegBin.cmd,
        [
          ...ffmpegBin.prefixArgs,
          '-v',
          'error',
          '-i',
          localVideo,
          '-vf',
          vf,
          '-pix_fmt',
          'rgb24',
          '-f',
          'rawvideo',
          'pipe:1',
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      )

      let carry: Buffer = Buffer.alloc(0)
      let frameIdx = 0
      let stderr = ''
      let settled = false
      const done = (err?: Error) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          if (err) reject(err)
          else resolve()
        }
      }
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        done(new Error('视频解码超时（超过 180 秒）'))
      }, 180_000)

      child.stderr?.on('data', (d) => {
        if (stderr.length < 32_000) stderr += String(d)
      })

      child.stdout?.on('data', (chunk: Buffer) => {
        const merged = carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk
        let offset = 0
        while (offset + frameBytes <= merged.length) {
          // 必须 copy 出独立 Buffer，pipeline 会缓存该帧用于装箱拼图
          const frameBuf = Buffer.from(merged.subarray(offset, offset + frameBytes))
          const t = frameIdx / sampleFps
          pipeline.push({ t, buf: frameBuf, wall: baseWall + Math.round(t * 1000) })
          frameIdx += 1
          offset += frameBytes
        }
        carry = offset < merged.length ? merged.subarray(offset) : Buffer.alloc(0)
      })

      child.on('error', (err) => done(err))
      child.on('close', (code) => {
        if (frameIdx === 0) {
          done(new Error(`视频解码失败（code=${code}）：${stderr.slice(-240)}`))
        } else {
          done()
        }
      })
    })

    const finished = pipeline.finish() as { sheets: DshPipelineSheet[] }
    let rawSheets = finished.sheets ?? []

    if (rawSheets.length === 0) {
      throw new Error('未能从视频中提取到有效画面帧')
    }

    // 超出 maxSheets 时均匀抽样保留，确保首尾完整覆盖整条视频
    if (rawSheets.length > maxSheets) {
      const picked: DshPipelineSheet[] = []
      if (maxSheets === 1) {
        picked.push(rawSheets[0])
      } else {
        for (let i = 0; i < maxSheets; i += 1) {
          const idx = Math.round((i * (rawSheets.length - 1)) / (maxSheets - 1))
          picked.push(rawSheets[idx])
        }
      }
      rawSheets = picked
    }

    const allFrames: ExtractedFrameMeta[] = []
    const sheets: ContactSheetItem[] = []
    let globalFrameIdx = 1

    for (let s = 0; s < rawSheets.length; s += 1) {
      const sh = rawSheets[s]
      const startSec = sh.from ?? sh.frames[0]?.t ?? 0
      const endSec = sh.to ?? sh.frames[sh.frames.length - 1]?.t ?? startSec
      const startLabel = formatTimecode(startSec)
      const endLabel = formatTimecode(endSec)

      const frameLabels: string[] = []
      for (let i = 0; i < sh.frames.length; i += 1) {
        const f = sh.frames[i]
        const timeLabel = formatTimecode(f.t)
        allFrames.push({
          index: globalFrameIdx,
          timeSec: f.t,
          timeLabel,
          tier: f.tier,
          via: f.via,
        })
        // 图内烧录编号为每张图内从 1 开始的格号，便于视觉模型直接按图内黄色数字对齐时间码
        frameLabels.push(`#${i + 1} ${timeLabel}${f.via === 'cut' ? '(切)' : ''}`)
        globalFrameIdx += 1
      }

      const url = await cacheMediaBuffer({
        kind: 'image',
        buffer: sh.png,
        mime: 'image/png',
        prompt: `dsh-see-now 宫格 ${s + 1}/${rawSheets.length} (${startLabel}-${endLabel})`,
        model: `dsh-see-now:${quality}:${mode}`,
        nodeTitle: opts.nodeTitle || '读视频',
      })

      sheets.push({
        url,
        dataUrl: `data:image/png;base64,${sh.png.toString('base64')}`,
        startSec,
        endSec,
        startLabel,
        endLabel,
        frameCount: sh.frames.length,
        frameLabels,
        width: sh.w,
        height: sh.h,
        audioStripHeight: sh.strip,
      })
    }

    return {
      durationSec: Number(durationSec.toFixed(1)),
      frameCount: allFrames.length,
      quality,
      mode,
      frames: allFrames,
      sheets,
    }
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

/** 类似 dsh-see-now 的 frame@ 时间码精看：按指定秒数截取单张高清满幅帧 */
export async function extractSingleVideoFrame(opts: {
  videoSource: string
  timestampSec: number
  width?: number
  nodeTitle?: string
}): Promise<{ url: string; dataUrl: string; timeSec: number; timeLabel: string }> {
  const ffmpegBin = await resolveFfmpeg()
  if (!ffmpegBin) {
    throw new Error('本机未检测到 FFmpeg，无法截取单帧画面')
  }
  const stage = mkdtempSync(join(tmpdir(), 'cf-vframe-'))
  try {
    const localVideo = await resolveVideoLocalFile(opts.videoSource, stage)
    const ts = Math.max(0, Number(opts.timestampSec) || 0)
    const width = Math.min(1600, Math.max(480, opts.width ?? 1260))
    const outPath = join(stage, 'frame.jpg')

    const res = await runBin(
      ffmpegBin.cmd,
      [
        ...ffmpegBin.prefixArgs,
        '-y',
        '-ss',
        String(ts),
        '-i',
        localVideo,
        '-vf',
        `scale=${width}:-2`,
        '-frames:v',
        '1',
        '-q:v',
        '2',
        outPath,
      ],
      30_000,
    )
    if (res.code !== 0 || !existsSync(outPath)) {
      throw new Error(`截取 ${formatTimecode(ts)} 画面失败：${res.stderr.slice(-200)}`)
    }
    const buf = readFileSync(outPath)
    const timeLabel = formatTimecode(ts)
    const url = await cacheMediaBuffer({
      kind: 'image',
      buffer: buf,
      mime: 'image/jpeg',
      prompt: `视频精看帧 @ ${timeLabel}`,
      model: 'video-read:frame',
      nodeTitle: opts.nodeTitle || '读视频',
    })
    return {
      url,
      dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`,
      timeSec: ts,
      timeLabel,
    }
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}
