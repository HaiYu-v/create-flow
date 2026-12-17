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
    if (h > w) return '9:16'
  }
  return '16:9'
}

export function aspectToDimensions(aspect?: string): [number, number] {
  if (aspect === '9:16') return [720, 1280]
  if (aspect === '1:1') return [960, 960]
  return [1280, 720]
}

/**
 * 将「分镜-canvas」的分镜列表与全局设置转换为「Canvas编辑台」可直接加载与渲染的多轨编排 Board。
 * 底层动画片段保留完整的 Motion Canvas code / shotType / mediaUrl / imageEffect，
 * 使「Canvas编辑台」复用与「分镜-canvas」完全一致的 Motion Canvas 渲染管线。
 */
export function shotsToCanvasBoard(input: CanvasStoryboardArrangementInput): Board {
  const aspect = resolutionToAspect(input.resolution)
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
