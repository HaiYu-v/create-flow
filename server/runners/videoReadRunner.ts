import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createMediaTempDir } from '../storage/mediaCache'
import { join } from 'node:path'
import { cacheMediaBuffer, resolveCachedMediaLocalPath } from '../storage/mediaCache'
import { resolveFfmpeg } from './videoDownloadRunner'
// 完整移植自 SAOS-3624/dsh-see-now 核心视觉管道（多信号切点 + 1~8 档因果密度分级 + 2D 装箱 + 图内帧号 + 底部音轨波形条）
import { createPipeline } from '../dshSeeNow/pipeline.js'
import { composePacked } from '../dshSeeNow/sheet.js'
import { encodePng } from '../dshSeeNow/png.js'
import {
  captureWebVideoSingleFrameBuffer,
  isWebPageVideoUrl,
  sampleWebVideoFrames,
} from './videoSegmentRunner'

export type VideoReadQuality = 'low' | 'standard' | 'high'
export type VideoReadMode = 'grid' | 'scene'
export type VideoReadDetail = 'coarse' | 'standard' | 'fine'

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

/** 根据细度档位（coarse/standard/fine）映射清晰度、最大宫格数与网页抽帧数 */
function resolveDetailPreset(
  detail: VideoReadDetail | undefined,
  quality?: VideoReadQuality,
  maxSheets?: number,
): { quality: VideoReadQuality; maxSheets: number; webFrameCount: number; fpsFactor: number } {
  if (detail === 'coarse') {
    return {
      quality: quality ?? 'low',
      maxSheets: Math.min(20, Math.max(1, Math.round(maxSheets ?? 2))),
      webFrameCount: 12,
      fpsFactor: 0.6,
    }
  }
  if (detail === 'fine') {
    return {
      quality: quality ?? 'high',
      maxSheets: Math.min(20, Math.max(1, Math.round(maxSheets ?? 6))),
      webFrameCount: 24,
      fpsFactor: 1.5,
    }
  }
  return {
    quality: quality ?? 'standard',
    maxSheets: Math.min(20, Math.max(1, Math.round(maxSheets ?? 6))),
    webFrameCount: 16,
    fpsFactor: 1,
  }
}

/** 用 FFmpeg 把单张 JPEG 解码为指定尺寸的 rgb24 Buffer，供 dsh-see-now composePacked 同质拼图 */
async function decodeImageToRgb24(
  ffmpegBin: { cmd: string; prefixArgs: string[] },
  imagePath: string,
  width: number,
  height: number,
): Promise<Buffer> {
  const vf = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x121214`
  const expected = width * height * 3
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpegBin.cmd,
      [
        ...ffmpegBin.prefixArgs,
        '-v',
        'error',
        '-i',
        imagePath,
        '-vf',
        vf,
        '-frames:v',
        '1',
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const chunks: Buffer[] = []
    let stderr = ''
    child.stdout?.on('data', (d: Buffer) => chunks.push(d))
    child.stderr?.on('data', (d) => {
      if (stderr.length < 4000) stderr += String(d)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      const buf = Buffer.concat(chunks)
      if (code !== 0 || buf.length < expected) {
        reject(new Error(`帧解码失败（code=${code}）：${stderr.slice(-160)}`))
      } else {
        resolve(buf.subarray(0, expected))
      }
    })
  })
}

/** 网页视频免整片下载路径：Ego 跳点抓帧 -> 复用 dsh-see-now composePacked + encodePng 同质出图 */
async function extractWebVideoContactSheets(opts: {
  ffmpegBin: { cmd: string; prefixArgs: string[] }
  url: string
  startSec?: number
  endSec?: number
  quality: VideoReadQuality
  mode: VideoReadMode
  maxSheets: number
  webFrameCount: number
  egoTimeoutMs?: number
  nodeTitle?: string
}): Promise<VideoReadExtractResult> {
  const { width, height } = QUALITY_SIZES[opts.quality]
  const sampled = await sampleWebVideoFrames({
    url: opts.url,
    startSec: opts.startSec,
    endSec: opts.endSec,
    frameCount: opts.webFrameCount,
    timeoutMs: opts.egoTimeoutMs,
  })

  try {
    const perSheet = opts.mode === 'scene' ? 1 : 12
    const cols = opts.mode === 'scene' ? 1 : 4
    const rows = opts.mode === 'scene' ? 1 : 3
    const cellW = Math.floor(width / cols)
    const cellH = Math.floor(height / rows)

    const chunks: Array<typeof sampled.frames> = []
    for (let i = 0; i < sampled.frames.length; i += perSheet) {
      chunks.push(sampled.frames.slice(i, i + perSheet))
    }
    const keptChunks = chunks.slice(0, opts.maxSheets)

    const allFrames: ExtractedFrameMeta[] = []
    const sheets: ContactSheetItem[] = []
    let globalIdx = 1

    for (let s = 0; s < keptChunks.length; s += 1) {
      const group = keptChunks[s]
      const decodedFrames: Array<{ src: Buffer; sw: number; sh: number }> = []
      const rects: Array<{ px: number; py: number; pw: number; ph: number }> = []
      const frameLabels: string[] = []

      for (let i = 0; i < group.length; i += 1) {
        const f = group[i]
        const rgb = await decodeImageToRgb24(opts.ffmpegBin, f.jpegPath, cellW, cellH)
        decodedFrames.push({ src: rgb, sw: cellW, sh: cellH })
        const col = i % cols
        const row = Math.floor(i / cols)
        rects.push({
          px: col * cellW,
          py: row * cellH,
          pw: col === cols - 1 ? width - col * cellW : cellW,
          ph: row === rows - 1 ? height - row * cellH : cellH,
        })
        const timeLabel = formatTimecode(f.timeSec)
        allFrames.push({
          index: globalIdx,
          timeSec: f.timeSec,
          timeLabel,
          via: 'ego-seek',
        })
        frameLabels.push(`#${i + 1} ${timeLabel}`)
        globalIdx += 1
      }

      const rgbCanvas = composePacked({
        frames: decodedFrames,
        rects,
        width,
        height,
        burn: 'index',
      })
      const pngBuf = encodePng(rgbCanvas, width, height) as Buffer
      const startSec = group[0]?.timeSec ?? 0
      const endSec = group[group.length - 1]?.timeSec ?? startSec
      const startLabel = formatTimecode(startSec)
      const endLabel = formatTimecode(endSec)

      const url = await cacheMediaBuffer({
        kind: 'image',
        buffer: pngBuf,
        mime: 'image/png',
        prompt: `网页视频宫格 ${s + 1}/${keptChunks.length} (${startLabel}-${endLabel})`,
        model: `dsh-see-now:ego:${opts.quality}:${opts.mode}`,
        nodeTitle: opts.nodeTitle || '读视频',
      })

      sheets.push({
        url,
        dataUrl: `data:image/png;base64,${pngBuf.toString('base64')}`,
        startSec,
        endSec,
        startLabel,
        endLabel,
        frameCount: group.length,
        frameLabels,
        width,
        height,
        audioStripHeight: 0,
      })
    }

    return {
      durationSec: Number(sampled.durationSec.toFixed(1)),
      frameCount: allFrames.length,
      quality: opts.quality,
      mode: opts.mode,
      frames: allFrames,
      sheets,
    }
  } finally {
    sampled.cleanup()
  }
}

/**
 * 使用移植的 dsh-see-now 核心引擎处理本地或网上视频（支持可选区间 [startSec, endSec] 与细度 detail）：
 * - 网页视频：Ego 免整片下载跳点抓帧 -> 同质走 dsh-see-now 拼装与编号
 * - 本地/直链视频：FFmpeg 解码 rgb24 帧流 -> pipeline.push({ t, buf, wall })
 */
export async function extractVideoContactSheets(opts: {
  videoSource: string
  startSec?: number
  endSec?: number
  detail?: VideoReadDetail
  quality?: VideoReadQuality
  mode?: VideoReadMode
  maxSheets?: number
  egoTimeoutMs?: number
  nodeTitle?: string
}): Promise<VideoReadExtractResult> {
  const ffmpegBin = await resolveFfmpeg()
  if (!ffmpegBin) {
    throw new Error('本机未检测到 FFmpeg，请先安装 FFmpeg 后再使用「读视频」')
  }

  const preset = resolveDetailPreset(opts.detail, opts.quality, opts.maxSheets)
  const quality: VideoReadQuality = preset.quality
  const mode: VideoReadMode = opts.mode ?? 'grid'
  const maxSheets = preset.maxSheets
  const { width, height } = QUALITY_SIZES[quality]

  // 网页视频链接：不下载整片，直接走 Ego 跳点抽帧 + dsh-see-now 同质拼图
  if (isWebPageVideoUrl(opts.videoSource)) {
    return await extractWebVideoContactSheets({
      ffmpegBin,
      url: opts.videoSource.trim(),
      startSec: opts.startSec,
      endSec: opts.endSec,
      quality,
      mode,
      maxSheets,
      webFrameCount: preset.webFrameCount,
      egoTimeoutMs: opts.egoTimeoutMs,
      nodeTitle: opts.nodeTitle,
    })
  }

  const stage = createMediaTempDir('cf-vread-')
  try {
    const localVideo = await resolveVideoLocalFile(opts.videoSource, stage)
    const [durationSec, audioCurve] = await Promise.all([
      probeDurationSec(ffmpegBin, localVideo),
      extractAudioLoudnessDb(ffmpegBin, localVideo, 0.1),
    ])

    const segStart =
      opts.startSec != null && Number.isFinite(opts.startSec)
        ? Math.min(Math.max(0, opts.startSec), Math.max(0, durationSec - 0.5))
        : 0
    const segEnd =
      opts.endSec != null && Number.isFinite(opts.endSec) && opts.endSec > segStart
        ? Math.min(durationSec > 0 ? durationSec : opts.endSec, opts.endSec)
        : durationSec
    const segSpan = segEnd > segStart ? segEnd - segStart : durationSec

    // 根据分析区间时长与细度档位自适应采样帧率
    const baseFps =
      segSpan > 900 ? 2 : segSpan > 300 ? 4 : segSpan > 90 ? 6 : 12
    const sampleFps = Math.max(1, Math.min(12, Math.round(baseFps * preset.fpsFactor)))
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
    const hasCustomRange =
      (opts.startSec != null && opts.startSec > 0) ||
      (opts.endSec != null && durationSec > 0 && opts.endSec < durationSec)

    const ffArgs = [
      ...ffmpegBin.prefixArgs,
      '-v',
      'error',
      ...(segStart > 0 ? ['-ss', String(segStart)] : []),
      '-i',
      localVideo,
      ...(hasCustomRange && segSpan > 0 ? ['-t', String(segSpan)] : []),
      '-vf',
      vf,
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ]

    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        ffmpegBin.cmd,
        ffArgs,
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
          const t = segStart + frameIdx / sampleFps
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

/** 类似 dsh-see-now 的 frame@ 时间码精看：按指定秒数截取单张高清满幅帧（支持本地与网页视频） */
export async function extractSingleVideoFrame(opts: {
  videoSource: string
  timestampSec: number
  width?: number
  egoTimeoutMs?: number
  nodeTitle?: string
}): Promise<{ url: string; dataUrl: string; timeSec: number; timeLabel: string }> {
  const ts = Math.max(0, Number(opts.timestampSec) || 0)
  if (isWebPageVideoUrl(opts.videoSource)) {
    const captured = await captureWebVideoSingleFrameBuffer({
      url: opts.videoSource.trim(),
      timestampSec: ts,
      timeoutMs: opts.egoTimeoutMs,
    })
    const actualTs = Number.isFinite(captured.actualTimeSec) ? captured.actualTimeSec : ts
    const timeLabel = formatTimecode(actualTs)
    const url = await cacheMediaBuffer({
      kind: 'image',
      buffer: captured.buffer,
      mime: 'image/jpeg',
      prompt: `网页视频精看帧 @ ${timeLabel}`,
      model: 'video-read:ego-frame',
      nodeTitle: opts.nodeTitle || '读视频',
    })
    return {
      url,
      dataUrl: `data:image/jpeg;base64,${captured.buffer.toString('base64')}`,
      timeSec: actualTs,
      timeLabel,
    }
  }

  const ffmpegBin = await resolveFfmpeg()
  if (!ffmpegBin) {
    throw new Error('本机未检测到 FFmpeg，无法截取单帧画面')
  }
  const stage = createMediaTempDir('cf-vframe-')
  try {
    const localVideo = await resolveVideoLocalFile(opts.videoSource, stage)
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
