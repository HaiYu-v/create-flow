import { execFile } from 'node:child_process'
import { getCurrentNodeDirScope } from '../storage/mediaCache'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolveTempRootDir } from '../storage/mediaCache'
import { join } from 'node:path'
import type { TimelineClip, VideoEditorProject } from '../../src/types/videoEditor'
import { cacheMediaBuffer } from '../storage/mediaCache'

function runBin(
  bin: string,
  args: string[],
  cwd?: string,
  timeoutMs = 300_000,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { cwd, signal: getCurrentNodeDirScope()?.signal, timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`${bin} 执行失败：${(stderr || err.message).trim().slice(-360)}`))
          return
        }
        resolve({ stdout, stderr })
      },
    )
  })
}

async function materializeMedia(source: string, destBase: string, fallbackExt: string): Promise<string | null> {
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
          : mime.includes('mp4')
            ? 'mp4'
            : mime.includes('webm')
              ? 'webm'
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
          : ct.includes('mp4')
            ? 'mp4'
            : ct.includes('webm')
              ? 'webm'
              : ct.includes('mpeg') || ct.includes('mp3')
                ? 'mp3'
                : ct.includes('wav')
                  ? 'wav'
                  : fallbackExt
    const out = `${destBase}.${ext}`
    await writeFile(out, Buffer.from(await resp.arrayBuffer()))
    return out
  }

  if (existsSync(src)) return src
  return null
}

async function hasAudioStream(filePath: string): Promise<boolean> {
  try {
    const { stdout } = await runBin('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=codec_type',
      '-of',
      'csv=p=0',
      filePath,
    ])
    return stdout.trim().length > 0
  } catch {
    return false
  }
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

function hexToAssColor(hex?: string): string {
  const clean = (hex || '#FFFFFF').replace('#', '').trim()
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = clean.slice(0, 2)
    const g = clean.slice(2, 4)
    const b = clean.slice(4, 6)
    return `&H00${b}${g}${r}`.toUpperCase()
  }
  return '&H00FFFFFF'
}

function buildEditorAss(width: number, height: number, textClips: TimelineClip[]): string {
  const defaultSize = Math.max(24, Math.round(Math.min(width, height) * 0.052))
  const marginV = Math.max(28, Math.round(height * 0.06))
  const marginLR = Math.max(36, Math.round(width * 0.06))

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 1
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Microsoft YaHei,${defaultSize},&H00FFFFFF,&H000000FF,&H00121212,&H64000000,0,0,0,0,100,100,0,0,1,2.5,1,2,${marginLR},${marginLR},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`

  const lines = textClips
    .filter((c) => Boolean(c.text?.trim()) && c.duration > 0)
    .sort((a, b) => a.start - b.start)
    .map((c) => {
      const tags: string[] = []
      if (c.fontSize && c.fontSize > 8) tags.push(`\\fs${Math.round(c.fontSize)}`)
      if (c.color) tags.push(`\\1c${hexToAssColor(c.color)}`)
      if (c.rect && Number.isFinite(c.rect.x) && Number.isFinite(c.rect.y)) {
        const cx = Math.round(c.rect.x + (c.rect.w || 0) / 2)
        const cy = Math.round(c.rect.y + (c.rect.h || 0) / 2)
        tags.push(`\\an5\\pos(${cx},${cy})`)
      }
      const prefix = tags.length > 0 ? `{${tags.join('')}}` : ''
      return `Dialogue: 0,${formatAssTime(c.start)},${formatAssTime(c.start + c.duration)},Default,,0,0,0,,${prefix}${escapeAssText(c.text || '')}`
    })

  return header + lines.join('\n') + '\n'
}

export async function renderVideoEditorProject(options: {
  project: VideoEditorProject
  nodeTitle?: string
}): Promise<{ url: string; durationSec: number; clipCount: number }> {
  const { project } = options
  const clips = project.clips ?? []
  if (clips.length === 0) {
    throw new Error('时间轴为空，请先导入分镜或添加视频/图片/音频素材')
  }

  const width = Math.max(320, Math.min(1920, Math.round((project.width || 1080) / 2) * 2))
  const height = Math.max(320, Math.min(1920, Math.round((project.height || 1920) / 2) * 2))
  const fps = Math.max(15, Math.min(60, Math.round(project.fps || 30)))
  const bgHex = (project.bgColor || '#000000').replace('#', '0x')

  const totalDur = Math.max(
    0.5,
    clips.reduce((max, c) => Math.max(max, c.start + c.duration), 0),
  )

  const workDir = join(resolveTempRootDir(), `createflow-ve-${randomBytes(6).toString('hex')}`)
  await mkdir(workDir, { recursive: true })

  try {
    const visualClips = clips
      .filter((c) => (c.kind === 'video' || c.kind === 'image') && Boolean(c.src?.trim()))
      .sort((a, b) => a.track - b.track || a.start - b.start)
    const audioClips = clips
      .filter((c) => c.kind === 'audio' && Boolean(c.src?.trim()))
      .sort((a, b) => a.track - b.track || a.start - b.start)
    const textClips = clips.filter((c) => c.kind === 'text' && Boolean(c.text?.trim()))

    const ffmpegInputs: string[] = [
      '-f',
      'lavfi',
      '-i',
      `color=c=${bgHex}:s=${width}x${height}:r=${fps}:d=${totalDur.toFixed(3)}`,
    ]
    const filterParts: string[] = []
    let nextInputIdx = 1
    let currentVideoLabel = '0:v'
    const audioLabels: string[] = []

    // 1. Visual clips (video + image) with transform, opacity, rotation & optional zoom motion
    for (let i = 0; i < visualClips.length; i += 1) {
      const clip = visualClips[i]
      const fallbackExt = clip.kind === 'video' ? 'mp4' : 'png'
      const localFile = await materializeMedia(clip.src, join(workDir, `vis-${i}`), fallbackExt)
      if (!localFile) continue

      const inputIdx = nextInputIdx++
      if (clip.kind === 'image') {
        ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', clip.duration.toFixed(3), '-i', localFile)
      } else {
        if (clip.trimStart > 0) {
          ffmpegInputs.push('-ss', clip.trimStart.toFixed(3))
        }
        ffmpegInputs.push('-t', clip.duration.toFixed(3), '-i', localFile)
      }

      const targetW = clip.rect && clip.rect.w > 4 ? Math.max(2, Math.round(clip.rect.w / 2) * 2) : width
      const targetH = clip.rect && clip.rect.h > 4 ? Math.max(2, Math.round(clip.rect.h / 2) * 2) : height
      const posX = clip.rect && Number.isFinite(clip.rect.x) ? Math.round(clip.rect.x) : 0
      const posY = clip.rect && Number.isFinite(clip.rect.y) ? Math.round(clip.rect.y) : 0

      const chain: string[] = []
      if (clip.kind === 'image' && clip.motion && clip.motion !== 'none') {
        const totalFrames = Math.max(2, Math.round(clip.duration * fps))
        const amp = Math.min(0.16, 0.0065 * clip.duration)
        const pushIn =
          clip.motion === 'slow-push' ||
          (clip.motion === 'auto-alternate' && i % 2 === 0)
        const zA = pushIn ? 1.0 : 1.0 + amp
        const zB = pushIn ? 1.0 + amp : 1.0
        const ss = Math.max(1, Math.min(2.5, 3200 / Math.max(targetW, targetH)))
        const upW = Math.max(2, Math.round((targetW * ss) / 2) * 2)
        const upH = Math.max(2, Math.round((targetH * ss) / 2) * 2)
        const zExpr = `${zA.toFixed(6)}+(${(zB - zA).toFixed(6)})*(0.5-0.5*cos(PI*min(1,max(0,max(0,on-1)/${totalFrames}))))`
        chain.push(
          `scale=${upW}:${upH}:force_original_aspect_ratio=increase:flags=lanczos`,
          `crop=${upW}:${upH}:(iw-${upW})*0.5:(ih-${upH})*0.45`,
          `setsar=1`,
          `zoompan=z='${zExpr}':x='(iw-iw/zoom)*0.5':y='(ih-ih/zoom)*0.45':d=${totalFrames}:s=${targetW}x${targetH}:fps=${fps}`,
        )
      } else {
        chain.push(
          `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase:flags=lanczos`,
          `crop=${targetW}:${targetH}:(iw-${targetW})*0.5:(ih-${targetH})*0.45`,
          `fps=${fps}`,
        )
      }

      chain.push('format=rgba')
      if (clip.opacity !== undefined && clip.opacity < 0.999) {
        chain.push(`colorchannelmixer=aa=${Math.max(0, Math.min(1, clip.opacity)).toFixed(3)}`)
      }
      if (clip.rect?.angle && Math.abs(clip.rect.angle) > 0.001) {
        chain.push(`rotate=${clip.rect.angle.toFixed(5)}:ow=rotw(iw):oh=roth(ih):c=none`)
      }
      chain.push(`setpts=PTS-STARTPTS+${clip.start.toFixed(3)}/TB`)

      const clipLabel = `vclip${i}`
      const outLabel = `vcomp${i}`
      filterParts.push(`[${inputIdx}:v]${chain.join(',')}[${clipLabel}]`)
      filterParts.push(
        `[${currentVideoLabel}][${clipLabel}]overlay=x=${posX}:y=${posY}:enable='between(t,${clip.start.toFixed(3)},${(clip.start + clip.duration).toFixed(3)})':eof_action=pass[${outLabel}]`,
      )
      currentVideoLabel = outLabel

      // Include audio from video clips if present & volume > 0
      if (clip.kind === 'video' && (clip.volume ?? 1) > 0.001) {
        if (await hasAudioStream(localFile)) {
          const aLabel = `vaud${i}`
          const delayMs = Math.max(0, Math.round(clip.start * 1000))
          const vol = Math.max(0, Math.min(2, clip.volume ?? 1)).toFixed(3)
          filterParts.push(
            `[${inputIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${vol},adelay=${delayMs}|${delayMs}[${aLabel}]`,
          )
          audioLabels.push(aLabel)
        }
      }
    }

    // 2. Dedicated audio clips (voiceover / BGM)
    for (let i = 0; i < audioClips.length; i += 1) {
      const clip = audioClips[i]
      const localFile = await materializeMedia(clip.src, join(workDir, `aud-${i}`), 'mp3')
      if (!localFile) continue

      const inputIdx = nextInputIdx++
      if (clip.trimStart > 0) {
        ffmpegInputs.push('-ss', clip.trimStart.toFixed(3))
      }
      ffmpegInputs.push('-t', clip.duration.toFixed(3), '-i', localFile)

      const aLabel = `aud${i}`
      const delayMs = Math.max(0, Math.round(clip.start * 1000))
      const vol = Math.max(0, Math.min(2, clip.volume ?? 1)).toFixed(3)
      filterParts.push(
        `[${inputIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${vol},adelay=${delayMs}|${delayMs}[${aLabel}]`,
      )
      audioLabels.push(aLabel)
    }

    // 3. Burn subtitles / text clips via ASS
    if (textClips.length > 0) {
      await writeFile(join(workDir, 'subs.ass'), buildEditorAss(width, height, textClips), 'utf-8')
      const subOut = 'vfinal_sub'
      filterParts.push(`[${currentVideoLabel}]ass=subs.ass,format=yuv420p[${subOut}]`)
      currentVideoLabel = subOut
    } else {
      const fmtOut = 'vfinal_fmt'
      filterParts.push(`[${currentVideoLabel}]format=yuv420p[${fmtOut}]`)
      currentVideoLabel = fmtOut
    }

    // 4. Mix audio tracks (or silent stereo bed if none)
    let finalAudioMap: string
    if (audioLabels.length === 0) {
      const silentIdx = nextInputIdx++
      ffmpegInputs.push(
        '-f',
        'lavfi',
        '-t',
        totalDur.toFixed(3),
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=44100',
      )
      finalAudioMap = `${silentIdx}:a`
    } else if (audioLabels.length === 1) {
      filterParts.push(`[${audioLabels[0]}]apad=whole_dur=${totalDur.toFixed(3)}[afinal]`)
      finalAudioMap = '[afinal]'
    } else {
      const inputsStr = audioLabels.map((l) => `[${l}]`).join('')
      filterParts.push(
        `${inputsStr}amix=inputs=${audioLabels.length}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur=${totalDur.toFixed(3)}[afinal]`,
      )
      finalAudioMap = '[afinal]'
    }

    const outputPath = join(workDir, 'render.mp4')
    const args: string[] = [
      '-y',
      ...ffmpegInputs,
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      `[${currentVideoLabel}]`,
      '-map',
      finalAudioMap,
      '-t',
      totalDur.toFixed(3),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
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
      '192k',
      '-movflags',
      '+faststart',
      outputPath,
    ]

    await runBin('ffmpeg', args, workDir)
    const mp4Buf = await readFile(outputPath)
    const url = await cacheMediaBuffer({
      kind: 'video',
      buffer: mp4Buf,
      mime: 'video/mp4',
      prompt: `视频剪辑导出（${clips.length} 个片段，${totalDur.toFixed(1)}s）`,
      model: 'ffmpeg-editor',
      nodeTitle: options.nodeTitle || '视频剪辑',
    })

    return { url, durationSec: totalDur, clipCount: clips.length }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {})
  }
}
