import { execFile } from 'node:child_process'
import { getCurrentNodeDirScope } from '../storage/mediaCache'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolveTempRootDir } from '../storage/mediaCache'
import { join } from 'node:path'
import { cacheMediaBuffer } from '../storage/mediaCache'

export interface StoryboardSubtitleStyle {
  /** Horizontal center position as percentage of video width (0-100, default 50) */
  posX: number
  /** Vertical center position as percentage of video height (0-100, default 66 = 垂直居中偏下) */
  posY: number
  /** Font size as percentage of min(width, height) (2.5-12, default 5.6) */
  fontSizePct: number
  /** Primary text color (#RRGGBB, default '#FFD83D' 黄字) */
  color: string
  /** Outline color (#RRGGBB, default '#000000' 黑边) */
  outlineColor: string
  /** Outline thickness (0-8, default 3.2) */
  outlineWidth: number
  /** Bold text (default true) */
  bold: boolean
}

export const DEFAULT_STORYBOARD_SUBTITLE_STYLE: StoryboardSubtitleStyle = {
  posX: 50,
  posY: 66,
  fontSizePct: 5.6,
  color: '#FFD83D',
  outlineColor: '#000000',
  outlineWidth: 3.2,
  bold: true,
}

export function normalizeSubtitleStyle(raw?: Partial<StoryboardSubtitleStyle> | null): StoryboardSubtitleStyle {
  const clamp = (n: unknown, min: number, max: number, fallback: number) => {
    const v = Number(n)
    return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback
  }
  const hex = (v: unknown, fallback: string) =>
    typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toUpperCase() : fallback
  return {
    posX: clamp(raw?.posX, 5, 95, DEFAULT_STORYBOARD_SUBTITLE_STYLE.posX),
    posY: clamp(raw?.posY, 8, 94, DEFAULT_STORYBOARD_SUBTITLE_STYLE.posY),
    fontSizePct: clamp(raw?.fontSizePct, 2.5, 12, DEFAULT_STORYBOARD_SUBTITLE_STYLE.fontSizePct),
    color: hex(raw?.color, DEFAULT_STORYBOARD_SUBTITLE_STYLE.color),
    outlineColor: hex(raw?.outlineColor, DEFAULT_STORYBOARD_SUBTITLE_STYLE.outlineColor),
    outlineWidth: clamp(raw?.outlineWidth, 0, 8, DEFAULT_STORYBOARD_SUBTITLE_STYLE.outlineWidth),
    bold: raw?.bold !== false,
  }
}

function hexToAssColor(hex: string, alpha = 0): string {
  const clean = hex.replace(/^#/, '')
  if (clean.length !== 6) return '&H003DD8FF'
  const r = clean.slice(0, 2).toUpperCase()
  const g = clean.slice(2, 4).toUpperCase()
  const b = clean.slice(4, 6).toUpperCase()
  const a = Math.max(0, Math.min(255, Math.round(alpha)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase()
  return `&H${a}${b}${g}${r}`
}

export interface StoryboardVideoShot {
  id: string
  name: string
  image: string
  audio?: string
  subtitle?: string
  durationSec?: number
}

function runBin(
  bin: string,
  args: string[],
  cwd?: string,
  timeoutMs = 180_000,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { cwd, signal: getCurrentNodeDirScope()?.signal, timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`${bin} 执行失败：${(stderr || err.message).trim().slice(-320)}`))
          return
        }
        resolve({ stdout, stderr })
      },
    )
  })
}

async function materializeToFile(source: string, destBase: string, fallbackExt: string): Promise<string | null> {
  const src = source.trim()
  if (!src) return null

  if (src.startsWith('data:')) {
    const m = src.match(/^data:([^;]+);base64,(.+)$/)
    if (!m) return null
    const mime = m[1].toLowerCase()
    const ext = mime.includes('jpeg') || mime.includes('jpg')
      ? 'jpg'
      : mime.includes('webp')
        ? 'webp'
        : mime.includes('png')
          ? 'png'
          : mime.includes('mpeg') || mime.includes('mp3')
            ? 'mp3'
            : mime.includes('wav')
              ? 'wav'
              : fallbackExt
    const out = `${destBase}.${ext}`
    await writeFile(out, Buffer.from(m[2], 'base64'))
    return out
  }

  if (/^https?:\/\//i.test(src)) {
    const resp = await fetch(src)
    if (!resp.ok) return null
    const ct = (resp.headers.get('content-type') || '').toLowerCase()
    const ext = ct.includes('jpeg') || ct.includes('jpg')
      ? 'jpg'
      : ct.includes('webp')
        ? 'webp'
        : ct.includes('png')
          ? 'png'
          : ct.includes('mpeg') || ct.includes('mp3')
            ? 'mp3'
            : ct.includes('wav')
              ? 'wav'
              : fallbackExt
    const out = `${destBase}.${ext}`
    await writeFile(out, Buffer.from(await resp.arrayBuffer()))
    return out
  }

  if (existsSync(src)) {
    return src
  }
  return null
}

async function probeDuration(filePath: string): Promise<number | null> {
  try {
    const { stdout } = await runBin('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ])
    const n = Number.parseFloat(stdout.trim())
    return Number.isFinite(n) && n > 0.05 ? n : null
  } catch {
    return null
  }
}

async function probeImageSize(filePath: string): Promise<{ width: number; height: number }> {
  try {
    const { stdout } = await runBin('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0:s=x',
      filePath,
    ])
    const m = stdout.trim().match(/^(\d+)x(\d+)/)
    if (m) {
      let w = Number(m[1])
      let h = Number(m[2])
      // Clamp to 1920 max dimension while preserving aspect ratio, and make even for yuv420p
      const maxDim = 1920
      if (w > maxDim || h > maxDim) {
        const scale = maxDim / Math.max(w, h)
        w = Math.round(w * scale)
        h = Math.round(h * scale)
      }
      w = Math.max(320, w - (w % 2))
      h = Math.max(320, h - (h % 2))
      return { width: w, height: h }
    }
  } catch {
    /* fallback */
  }
  return { width: 1280, height: 720 }
}

function formatAssTime(sec: number): string {
  const clamped = Math.max(0, sec)
  const h = Math.floor(clamped / 3600)
  const m = Math.floor((clamped % 3600) / 60)
  const s = Math.floor(clamped % 60)
  const cs = Math.min(99, Math.round((clamped - Math.floor(clamped)) * 100))
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

function escapeAssText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N')
    .trim()
}

/**
 * Splits a shot's subtitle text into crisp single lines (~14–22 CJK chars per line)
 * so subtitles appear one line at a time in sync with audio playback.
 */
function splitSubtitleLines(raw: string, maxChars = 18): string[] {
  const cleaned = raw.trim()
  if (!cleaned) return []

  // 1. First split by explicit newlines and major sentence/clause punctuation
  const rawClauses: string[] = []
  for (const para of cleaned.split(/\r?\n+/)) {
    const p = para.trim()
    if (!p) continue
    // Split on Chinese/English punctuation while keeping text clean (strip trailing commas/periods)
    const parts = p.split(/[。！？!?；;，,、]+/).map((s) => s.trim()).filter(Boolean)
    rawClauses.push(...parts)
  }

  // 2. Break any overly long clause into chunks <= maxChars
  const atomic: string[] = []
  for (const clause of rawClauses) {
    if (clause.length <= maxChars) {
      atomic.push(clause)
    } else {
      // Split evenly so lines are balanced instead of leaving a 2-char orphan
      const pieceCount = Math.ceil(clause.length / maxChars)
      const targetLen = Math.ceil(clause.length / pieceCount)
      for (let i = 0; i < clause.length; i += targetLen) {
        const slice = clause.slice(i, i + targetLen).trim()
        if (slice) atomic.push(slice)
      }
    }
  }

  // 3. Merge tiny consecutive fragments (e.g. <= 5 chars) when combined length fits maxChars
  const merged: string[] = []
  for (const item of atomic) {
    const prev = merged[merged.length - 1]
    if (prev && (prev.length <= 5 || item.length <= 4) && prev.length + item.length + 1 <= maxChars) {
      merged[merged.length - 1] = `${prev} ${item}`
    } else {
      merged.push(item)
    }
  }

  return merged
}

/**
 * Builds an FFmpeg zoompan filter with Jianying-style zoom keyframes:
 * - Pivot fixed at (0.5, 0.45) to preserve faces / heads
 * - Slow push/pull: amp = min(0.16, 0.0065 * duration), cosine ease-in-out, alternating direction
 * - Cut-point impact (only for shots >= 5s):
 *     entry (after a cut): 1.50x -> zA over 1.8s (cubic ease-out)
 *     exit (before a cut): zB -> 1.28x over 1.0s (cubic ease-in)
 */
function buildShotMotionFilter(
  width: number,
  height: number,
  duration: number,
  fps: number,
  shotIndex: number,
  totalShots: number,
): string {
  const totalFrames = Math.max(2, Math.round(duration * fps))
  const amp = Math.min(0.16, 0.0065 * duration)
  const pushIn = shotIndex % 2 === 0
  const zA = pushIn ? 1.0 : 1.0 + amp
  const zB = pushIn ? 1.0 + amp : 1.0

  const allowImpact = duration >= 5.0
  const entryDur = allowImpact && shotIndex > 0 ? 1.8 : 0
  const exitDur = allowImpact && shotIndex < totalShots - 1 ? 1.0 : 0
  const entryFrames = Math.round(entryDur * fps)
  const exitStartFrame = Math.max(entryFrames + 1, totalFrames - Math.round(exitDur * fps))
  const exitFrames = Math.max(1, totalFrames - exitStartFrame)
  const midFrames = Math.max(1, exitStartFrame - entryFrames)

  const fmt = (n: number) => n.toFixed(6)
  // `on` in ffmpeg zoompan starts at 1; shift to 0-based `f = max(0, on-1)`
  const f = 'max(0,on-1)'
  // Smooth cosine ease-in-out for slow push/pull between zA and zB
  const midExpr = `${fmt(zA)}+(${fmt(zB - zA)})*(0.5-0.5*cos(PI*min(1,max(0,(${f}-${entryFrames})/${midFrames}))))`

  let zoomExpr = midExpr
  if (exitDur > 0) {
    // Smooth cubic ease-in punch from zB to 1.28x over the final ~1.0s
    const exitExpr = `${fmt(zB)}+(${fmt(1.28 - zB)})*pow(min(1,max(0,(${f}-${exitStartFrame})/${exitFrames})),3)`
    zoomExpr = `if(gte(${f},${exitStartFrame}),${exitExpr},${zoomExpr})`
  }
  if (entryDur > 0) {
    // Snappy quartic ease-out settle from 1.50x down to zA over the first ~1.8s
    const entryExpr = `1.50+(${fmt(zA - 1.50)})*(1-pow(1-min(1,max(0,${f}/${entryFrames})),4))`
    zoomExpr = `if(lt(${f},${entryFrames}),${entryExpr},${zoomExpr})`
  }

  // Uniform supersampling factor (identical on both axes -> exact aspect ratio, zero squishing)
  // High supersample (~3x, capped at 3840 max side) makes slow 3%-5% push/pull silky smooth without integer-pixel jitter
  const ss = Math.max(1, Math.min(3, 3840 / Math.max(width, height)))
  const upW = Math.max(2, Math.round((width * ss) / 2) * 2)
  const upH = Math.max(2, Math.round((height * ss) / 2) * 2)

  // Center-crop cover (increase + crop) so every shot fills the exact frame with zero black bars
  const preScale = `scale=${upW}:${upH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${upW}:${upH}:(iw-${upW})*0.5:(ih-${upH})*0.45,setsar=1`
  const zp = `zoompan=z='${zoomExpr}':x='(iw-iw/zoom)*0.5':y='(ih-ih/zoom)*0.45':d=${totalFrames}:s=${width}x${height}:fps=${fps}`
  return `${preScale},${zp},setsar=1,format=yuv420p`
}

function buildAssContent(
  width: number,
  height: number,
  cues: Array<{ start: number; end: number; text: string }>,
  rawStyle?: Partial<StoryboardSubtitleStyle> | null,
): string {
  const style = normalizeSubtitleStyle(rawStyle)
  const fontSize = Math.max(18, Math.round(Math.min(width, height) * (style.fontSizePct / 100)))
  const marginLR = Math.max(24, Math.round(width * 0.05))
  const posX = Math.round((style.posX / 100) * width)
  const posY = Math.round((style.posY / 100) * height)
  const primaryAss = hexToAssColor(style.color, 0)
  const outlineAss = hexToAssColor(style.outlineColor, 0)
  const scaledOutline = Number(Math.max(0, style.outlineWidth * (fontSize / 48)).toFixed(1))
  const shadow = scaledOutline > 0 ? Number(Math.max(0.8, scaledOutline * 0.35).toFixed(1)) : 0
  const boldFlag = style.bold ? -1 : 0

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 1
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Microsoft YaHei,${fontSize},${primaryAss},&H000000FF,${outlineAss},&H64000000,${boldFlag},0,0,0,100,100,0,0,1,${scaledOutline},${shadow},5,${marginLR},${marginLR},0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`
  const lines = cues
    .filter((c) => c.text.trim().length > 0 && c.end > c.start)
    .map(
      (c) =>
        `Dialogue: 0,${formatAssTime(c.start)},${formatAssTime(c.end)},Default,,0,0,0,,{\\an5\\pos(${posX},${posY})}${escapeAssText(c.text)}`,
    )
  return header + lines.join('\n') + '\n'
}

export async function composeStoryboardVideo(options: {
  shots: StoryboardVideoShot[]
  nodeTitle?: string
  subtitleStyle?: Partial<StoryboardSubtitleStyle> | null
}): Promise<{ url: string; durationSec: number; shotCount: number }> {
  const validShots = options.shots.filter((s) => Boolean(s.image?.trim()))
  if (validShots.length === 0) {
    throw new Error('没有可用的分镜图片，无法合成视频')
  }

  const workDir = join(resolveTempRootDir(), `createflow-sb-video-${randomBytes(6).toString('hex')}`)
  await mkdir(workDir, { recursive: true })

  try {
    const prepared: Array<{
      imgPath: string
      audioPath: string | null
      duration: number
      subtitle: string
    }> = []

    for (let i = 0; i < validShots.length; i += 1) {
      const shot = validShots[i]
      const imgPath = await materializeToFile(shot.image, join(workDir, `img-${i}`), 'png')
      if (!imgPath) continue

      let audioPath: string | null = null
      let duration = shot.durationSec && shot.durationSec > 0.2 ? shot.durationSec : 3.0

      if (shot.audio?.trim()) {
        audioPath = await materializeToFile(shot.audio, join(workDir, `aud-${i}`), 'mp3')
        if (audioPath) {
          const probed = await probeDuration(audioPath)
          if (probed) duration = probed + 0.15
        }
      }

      prepared.push({
        imgPath,
        audioPath,
        duration,
        subtitle: (shot.subtitle ?? '').trim(),
      })
    }

    if (prepared.length === 0) {
      throw new Error('无法读取任何分镜图片文件')
    }

    const { width, height } = await probeImageSize(prepared[0].imgPath)
    const fps = 30

    const segFiles: string[] = []
    const cues: Array<{ start: number; end: number; text: string }> = []
    let cursor = 0

    for (let i = 0; i < prepared.length; i += 1) {
      const item = prepared[i]
      const segName = `seg-${String(i).padStart(3, '0')}.mp4`
      const segPath = join(workDir, segName)
      const durStr = item.duration.toFixed(3)
      const vfMotion = buildShotMotionFilter(width, height, item.duration, fps, i, prepared.length)

      const args: string[] = ['-y', '-i', item.imgPath]
      if (item.audioPath) {
        args.push('-i', item.audioPath)
      } else {
        args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100')
      }

      args.push(
        '-t',
        durStr,
        '-vf',
        vfMotion,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(fps),
        '-c:a',
        'aac',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '128k',
        '-shortest',
        segPath,
      )

      await runBin('ffmpeg', args, workDir)
      const realDur = (await probeDuration(segPath)) ?? item.duration
      if (item.subtitle) {
        const lines = splitSubtitleLines(item.subtitle)
        const totalWeight = lines.reduce((sum, l) => sum + Math.max(1, l.length), 0)
        let lineCursor = cursor
        for (let li = 0; li < lines.length; li += 1) {
          const line = lines[li]
          const share =
            li === lines.length - 1
              ? cursor + realDur - lineCursor
              : (realDur * Math.max(1, line.length)) / totalWeight
          const lineEnd = Math.min(cursor + realDur, lineCursor + Math.max(0.15, share))
          cues.push({ start: lineCursor, end: lineEnd, text: line })
          lineCursor = lineEnd
        }
      }
      cursor += realDur
      segFiles.push(segName)
    }

    const concatTxt = segFiles.map((f) => `file '${f}'`).join('\n') + '\n'
    await writeFile(join(workDir, 'concat.txt'), concatTxt, 'utf-8')

    const outputPath = join(workDir, 'output.mp4')
    if (cues.length > 0) {
      await writeFile(
        join(workDir, 'subs.ass'),
        buildAssContent(width, height, cues, options.subtitleStyle),
        'utf-8',
      )
      await runBin(
        'ffmpeg',
        [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          'concat.txt',
          '-vf',
          'ass=subs.ass',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '21',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          outputPath,
        ],
        workDir,
      )
    } else {
      await runBin(
        'ffmpeg',
        [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          'concat.txt',
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          outputPath,
        ],
        workDir,
      )
    }

    const mp4Buf = await readFile(outputPath)
    const url = await cacheMediaBuffer({
      kind: 'video',
      buffer: mp4Buf,
      mime: 'video/mp4',
      prompt: `分镜合成视频（${prepared.length} 个镜头，${cursor.toFixed(1)}s）`,
      model: 'ffmpeg',
      nodeTitle: options.nodeTitle || '分镜',
    })

    return { url, durationSec: cursor, shotCount: prepared.length }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {})
  }
}
