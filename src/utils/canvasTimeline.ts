import type { StoryboardSubtitleStyle } from '@/components/StoryboardSubtitleModal.vue'
import type { CanvasAnimTrigger, CanvasSubtitleCue } from './motionCanvasRuntime'

export const lanes = {
  camera: { title: '视角', types: ['运镜', '固定视角'], tone: 'text-sky-400' },
  animation: { title: '动画', types: ['背景', 'MotionCanvas', '图片', '视频', '建筑', '人物', '道具', '特效'], tone: 'text-violet-400' },
  text: { title: '文本', types: ['字幕', '文字旁白', '标题'], tone: 'text-amber-400' },
  audio: { title: '音效', types: ['音效', '配音', 'BGM'], tone: 'text-emerald-400' },
} as const

export type Kind = keyof typeof lanes
export const kinds = Object.keys(lanes) as Kind[]
export interface Clip {
  id: string
  cueFrame?: number
  offset?: number
  scene?: number
  typography?: string
  easing?: 'linear' | 'outCubic'
  /** 分镜-canvas 统一渲染字段（与 MotionCanvasRuntime 共用同一套底层渲染管线） */
  shotType?: 'canvas' | 'image' | 'video' | 'html'
  code?: string
  imageEffect?: 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right'
  htmlCode?: string
  keepAudio?: boolean
  trimStartSec?: number
  trimEndSec?: number
  animated?: boolean
  cues?: CanvasSubtitleCue[]
  triggers?: CanvasAnimTrigger[]
  type: string
  start: number
  duration: number
  text: string
  src: string
  color: string
  action: string
  volume: number
  x: number
  y: number
  scale: number
  endX: number
  endY: number
  endScale: number
}
export interface Lane {
  id: string
  kind: Kind
  name: string
  locked: boolean
  muted: boolean
  volume?: number
  clips: Clip[]
}
export interface Board {
  aspect: string
  fps?: number
  background?: string
  title?: string
  sourceNodeId?: string
  subtitleStyle?: StoryboardSubtitleStyle
  tracks: Lane[]
}

export function canvasId() {
  return crypto.getRandomValues(new Uint32Array(4)).join('-')
}

export function newLane(kind: Kind, tracks: Lane[]): Lane {
  const prefix = lanes[kind].title
  let n = 1
  while (tracks.some(t => t.name === prefix + ' ' + n)) n++
  return { id: canvasId(), kind, name: prefix + ' ' + n, locked: false, muted: false, clips: [] }
}

export function emptyBoard(): Board {
  return { aspect: '16:9', tracks: kinds.map(kind => newLane(kind, [])) }
}

export function newClip(kind: Kind, start: number): Clip {
  const text = kind === 'text'
  return {
    id: canvasId(), type: lanes[kind].types[0], start, duration: 4,
    text: text ? '在这里输入字幕' : '', src: '', volume: 100, action: '静止',
    color: text ? '#ffffff' : '#718de0', x: 0, y: text ? 35 : 0, scale: 100,
    endX: 0, endY: 0, endScale: kind === 'camera' ? 125 : 100,
  }
}

export const round = (v: number) => Math.round(v * 100) / 100
export const end = (clip: Clip) => Math.round((clip.start + clip.duration)*24000)/24000
export function place(track: Lane, clip: Clip, start: number) {
  let time = Math.max(0, round(start))
  const others = track.clips.filter(c => c.id !== clip.id).sort((a,b) => a.start - b.start)
  for (const other of others) {
    if (round(time + clip.duration) <= other.start) break
    time = Math.max(time, end(other))
  }
  return time
}
export function resize(track: Lane, clip: Clip, length: number) {
  const limit = Math.min(...track.clips.filter(c => c.start > clip.start).map(c => c.start - clip.start))
  return round(Math.max(.1, Math.min(limit, length)))
}

export function active(board: Board, time: number) {
  return board.tracks.flatMap(track => {
    if (track.muted) return []
    const clip = track.clips.find(c => c.start <= time && time < end(c))
    return clip ? [{ kind: track.kind, track, clip, progress: (time - clip.start) / clip.duration }] : []
  })
}
