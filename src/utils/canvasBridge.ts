import {
  buildEffectiveShotCode,
  getShotSubtitle,
  resolveShotDurationSec,
  resolveShotTimeline,
  type CanvasShotItem,
} from './motionCanvasRuntime'
import { round, type Board, type Clip, type Lane } from './canvasTimeline'

export interface CanvasStoryboardArrangementInput {
  title?: string
  sourceNodeId?: string
  items: CanvasShotItem[]
  aspectRatio?: string
  resolution?: string
  fps?: number
  background?: string
  bgmUrl?: string
  bgmVolume?: number
  sfxVolume?: number
  subtitleGapMs?: number
  apiBaseUrl?: string
}

export function resolutionToAspect(resolution?: string): string {
  const raw = (resolution ?? '').trim()
  if (!raw) return '16:9'
  const [w, h] = raw.split('x').map(Number)
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    if (Math.abs(w - h) <= 16) return '1:1'
    const r = w / h
    if (r >= 1.55) return '16:9'
    if (r >= 1.1) return '4:3'
    if (r >= 0.68) return '3:4'
    return '9:16'
  }
  return '16:9'
}

export function aspectToDimensions(aspect?: string): [number, number] {
  if (aspect === '4:3') return [1200, 900]
  if (aspect === '3:4') return [900, 1200]
  if (aspect === '9:16') return [720, 1280]
  if (aspect === '1:1') return [960, 960]
  return [1280, 720]
}

export function aspectToResolution(aspect?: string): string {
  if (aspect === '4:3') return '1440x1080'
  if (aspect === '3:4') return '1080x1440'
  if (aspect === '9:16') return '1080x1920'
  if (aspect === '1:1') return '1080x1080'
  return '1920x1080'
}

function extractShotIdFromClip(clip: Clip): string {
  if (clip.id.startsWith('sb-anim-')) return clip.id.slice('sb-anim-'.length)
  return clip.id
}

/**
 * 将「Canvas编辑台」的多轨编排 Board 反向同步回「分镜-canvas」的分镜列表与合成参数。
 * 保留原分镜上的扩展属性（attrs / lineAudios / 锁定状态等），同时同步时长、顺序、字幕、配音、音效、BGM 与画幅。
 */
export function canvasBoardToShots(
  board: Board,
  existingItems: CanvasShotItem[] = [],
): {
  items: CanvasShotItem[]
  resolution: string
  fps: number
  bgmUrl: string
  bgmVolume?: number
} {
  const existingById = new Map<string, CanvasShotItem>()
  for (const item of existingItems) {
    if (item?.id) existingById.set(item.id, item)
  }

  const animClips = board.tracks
    .filter((t) => t.kind === 'animation' && !t.muted)
    .flatMap((t) => t.clips)
    .sort((a, b) => a.start - b.start)

  const textClips = board.tracks
    .filter((t) => t.kind === 'text' && !t.muted)
    .flatMap((t) => t.clips)
    .sort((a, b) => a.start - b.start)

  const audioClips = board.tracks
    .filter((t) => t.kind === 'audio' && !t.muted)
    .flatMap((t) => t.clips)
    .sort((a, b) => a.start - b.start)

  const overlap = (aStart: number, aDur: number, bStart: number, bDur: number) => {
    const aEnd = aStart + aDur
    const bEnd = bStart + bDur
    return Math.min(aEnd, bEnd) - Math.max(aStart, bStart) > 0.05
  }

  const items: CanvasShotItem[] = animClips.map((c, idx) => {
    const shotId = extractShotIdFromClip(c)
    const prev = existingById.get(shotId)
    const shotType: CanvasShotItem['shotType'] =
      c.shotType ?? (c.type === '视频' ? 'video' : c.type === '图片' ? 'image' : 'canvas')

    const matchedSubs = textClips
      .filter((tc) => overlap(c.start, c.duration, tc.start, tc.duration))
      .map((tc) => tc.text.trim())
      .filter(Boolean)
    const subtitle = matchedSubs.length > 0 ? matchedSubs.join('\n') : (prev?.subtitle ?? '')

    const matchedVoice = audioClips.find(
      (ac) => ac.type === '配音' && ac.src && overlap(c.start, c.duration, ac.start, ac.duration),
    )
    const matchedSfx = audioClips.find(
      (ac) => ac.type === '音效' && ac.src && overlap(c.start, c.duration, ac.start, ac.duration),
    )

    return {
      ...(prev ?? {}),
      id: shotId || `mc-${idx + 1}`,
      name: c.text?.trim() || prev?.name || `第 ${idx + 1} 镜`,
      desc: prev?.desc ?? '',
      shotType,
      code: shotType === 'canvas' ? (c.code ?? prev?.code ?? '') : (prev?.code ?? c.code ?? ''),
      mediaUrl: c.src?.trim() || prev?.mediaUrl || undefined,
      imageEffect: c.imageEffect ?? prev?.imageEffect,
      htmlCode: c.htmlCode ?? prev?.htmlCode,
      keepAudio: c.keepAudio ?? prev?.keepAudio,
      trimStartSec: c.trimStartSec ?? prev?.trimStartSec,
      trimEndSec: c.trimEndSec ?? prev?.trimEndSec,
      animated: c.animated ?? prev?.animated ?? true,
      cues: c.cues ?? prev?.cues,
      triggers: c.triggers ?? prev?.triggers,
      durationSec: Math.max(0.5, round(c.duration)),
      subtitle,
      ...(matchedVoice?.src ? { audio: matchedVoice.src } : prev?.audio ? { audio: prev.audio } : {}),
      ...(matchedSfx?.src
        ? { sfx: matchedSfx.src, sfxVolume: Math.max(0, Math.min(1, matchedSfx.volume / 100)) }
        : prev?.sfx
          ? { sfx: prev.sfx, ...(prev.sfxVolume !== undefined ? { sfxVolume: prev.sfxVolume } : {}) }
          : {}),
    }
  })

  const bgmClip = audioClips.find((ac) => ac.type === 'BGM' && ac.src)
  return {
    items,
    resolution: aspectToResolution(board.aspect),
    fps: board.fps ?? 30,
    bgmUrl: bgmClip?.src ?? '',
    ...(bgmClip ? { bgmVolume: Math.max(0, Math.min(1, bgmClip.volume / 100)) } : {}),
  }
}

/**
 * 将「分镜-canvas」的分镜列表与全局设置转换为「Canvas编辑台」可直接加载与渲染的多轨编排 Board。
 * 底层动画片段保留完整的 Motion Canvas code / shotType / mediaUrl / imageEffect，
 * 使「Canvas编辑台」复用与「分镜-canvas」完全一致的 Motion Canvas 渲染管线。
 */
export function shotsToCanvasBoard(input: CanvasStoryboardArrangementInput): Board {
  const validAspects = new Set(['16:9', '4:3', '3:4', '9:16', '1:1'])
  const aspect =
    input.aspectRatio && validAspects.has(input.aspectRatio)
      ? input.aspectRatio
      : resolutionToAspect(input.resolution)
  const [width, height] = aspectToDimensions(aspect)
  const fps = typeof input.fps === 'number' && Number.isFinite(input.fps) && input.fps >= 10 ? input.fps : 30
  const gapSec = Math.max(0, (input.subtitleGapMs ?? 200) / 1000)

  const cameraClips: Clip[] = []
  const animClips: Clip[] = []
  const textClips: Clip[] = []
  const voiceClips: Clip[] = []
  const sfxClips: Clip[] = []

  let cursor = 0
  for (let i = 0; i < input.items.length; i += 1) {
    const shot = input.items[i]
    const dur = Math.max(0.5, round(resolveShotDurationSec(shot)))
    const start = round(cursor)
    const shotType = shot.shotType ?? 'canvas'
    const effectiveCode = buildEffectiveShotCode(shot, width, height, dur)

    const clipType =
      shotType === 'video' ? '视频' : shotType === 'image' ? '图片' : 'MotionCanvas'

    animClips.push({
      id: `sb-anim-${shot.id || i + 1}`,
      type: clipType,
      shotType,
      code: effectiveCode || shot.code || '',
      imageEffect: shot.imageEffect,
      htmlCode: shot.htmlCode,
      keepAudio: shot.keepAudio,
      trimStartSec: shot.trimStartSec,
      trimEndSec: shot.trimEndSec,
      animated: shot.animated !== false,
      cues: shot.cues,
      triggers: shot.triggers,
      start,
      duration: dur,
      text: shot.name?.trim() || `第 ${i + 1} 镜`,
      src: shot.mediaUrl?.trim() || '',
      color: '#718de0',
      action: '静止',
      volume: 100,
      x: 0,
      y: 0,
      scale: 100,
      endX: 0,
      endY: 0,
      endScale: 100,
    })

    // 字幕轨：按 resolved timeline 的 cues 精准拆分为字幕片段
    const subtitle = getShotSubtitle(shot)
    const timeline = resolveShotTimeline(
      {
        subtitle,
        cues: shot.cues,
        triggers: shot.triggers,
        durationSec: dur,
      },
      gapSec,
    )
    if (timeline.cues.length > 0) {
      timeline.cues.forEach((cue, cIdx) => {
        const cueStart = round(start + cue.startSec)
        const cueDur = Math.max(0.2, round(cue.durationSec))
        textClips.push({
          id: `sb-txt-${shot.id || i + 1}-${cIdx + 1}`,
          type: '字幕',
          start: cueStart,
          duration: cueDur,
          text: cue.text,
          src: '',
          color: '#ffffff',
          action: '静止',
          volume: 100,
          x: 0,
          y: 36,
          scale: 100,
          endX: 0,
          endY: 36,
          endScale: 100,
        })
      })
    } else if (subtitle.trim()) {
      textClips.push({
        id: `sb-txt-${shot.id || i + 1}`,
        type: '字幕',
        start,
        duration: dur,
        text: subtitle.trim(),
        src: '',
        color: '#ffffff',
        action: '静止',
        volume: 100,
        x: 0,
        y: 36,
        scale: 100,
        endX: 0,
        endY: 36,
        endScale: 100,
      })
    }

    // 配音轨：优先使用逐行 lineAudios，否则使用整段 audio
    if (Array.isArray(shot.lineAudios) && shot.lineAudios.some((la) => la?.url)) {
      let voiceCursor = start
      shot.lineAudios.forEach((la, laIdx) => {
        if (!la?.url) return
        const laDur = Math.max(0.2, round(la.durationSec ?? Math.max(0.5, dur / Math.max(1, shot.lineAudios!.length))))
        voiceClips.push({
          id: `sb-voice-${shot.id || i + 1}-${laIdx + 1}`,
          type: '配音',
          start: round(voiceCursor),
          duration: laDur,
          text: la.text?.trim() || `${shot.name || `第 ${i + 1} 镜`} 配音 ${laIdx + 1}`,
          src: la.url,
          color: '#34d399',
          action: '静止',
          volume: 100,
          x: 0,
          y: 0,
          scale: 100,
          endX: 0,
          endY: 0,
          endScale: 100,
        })
        voiceCursor += laDur + gapSec
      })
    } else if (shot.audio?.trim()) {
      voiceClips.push({
        id: `sb-voice-${shot.id || i + 1}`,
        type: '配音',
        start,
        duration: dur,
        text: `${shot.name?.trim() || `第 ${i + 1} 镜`} 配音`,
        src: shot.audio.trim(),
        color: '#34d399',
        action: '静止',
        volume: 100,
        x: 0,
        y: 0,
        scale: 100,
        endX: 0,
        endY: 0,
        endScale: 100,
      })
    }

    // 音效轨
    if (shot.sfx?.trim()) {
      const sfxVol = Math.round(
        Math.max(0, Math.min(1, shot.sfxVolume ?? input.sfxVolume ?? 0.6)) * 100,
      )
      sfxClips.push({
        id: `sb-sfx-${shot.id || i + 1}`,
        type: '音效',
        start,
        duration: dur,
        text: `${shot.name?.trim() || `第 ${i + 1} 镜`} 音效`,
        src: shot.sfx.trim(),
        color: '#34d399',
        action: '静止',
        volume: sfxVol,
        x: 0,
        y: 0,
        scale: 100,
        endX: 0,
        endY: 0,
        endScale: 100,
      })
    }

    cursor += dur
  }

  const totalDuration = round(cursor)
  const tracks: Lane[] = [
    { id: 'track-camera-1', kind: 'camera', name: '视角 1', locked: false, muted: false, clips: cameraClips },
    { id: 'track-anim-1', kind: 'animation', name: '分镜画面', locked: false, muted: false, clips: animClips },
    { id: 'track-text-1', kind: 'text', name: '字幕', locked: false, muted: false, clips: textClips },
    { id: 'track-voice-1', kind: 'audio', name: '配音', locked: false, muted: false, clips: voiceClips },
  ]

  if (sfxClips.length > 0) {
    tracks.push({
      id: 'track-sfx-1',
      kind: 'audio',
      name: '音效',
      locked: false,
      muted: false,
      clips: sfxClips,
    })
  }

  if (input.bgmUrl?.trim() && totalDuration > 0) {
    const bgmVol = Math.round(Math.max(0, Math.min(1, input.bgmVolume ?? 0.22)) * 100)
    tracks.push({
      id: 'track-bgm-1',
      kind: 'audio',
      name: 'BGM',
      locked: false,
      muted: false,
      clips: [
        {
          id: 'sb-bgm-1',
          type: 'BGM',
          start: 0,
          duration: totalDuration,
          text: '背景音乐',
          src: input.bgmUrl.trim(),
          color: '#34d399',
          action: '静止',
          volume: bgmVol,
          x: 0,
          y: 0,
          scale: 100,
          endX: 0,
          endY: 0,
          endScale: 100,
        },
      ],
    })
  }

  return {
    aspect,
    fps,
    ...(input.background ? { background: input.background } : {}),
    ...(input.title ? { title: input.title } : {}),
    ...(input.sourceNodeId ? { sourceNodeId: input.sourceNodeId } : {}),
    tracks,
  }
}
