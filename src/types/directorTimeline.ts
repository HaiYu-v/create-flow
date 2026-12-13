export type DirectorAspectRatio = '16:9' | '4:3' | '3:4' | '9:16'

export type DirectorEasing = 'easeInOutCubic' | 'easeOutExpo' | 'easeInOutQuart' | 'linear'

export type DirectorTrackKind = 'camera' | 'subtitle' | 'voice' | 'bgm'

export interface DirectorTrackDef {
  id: string
  kind: DirectorTrackKind
  name: string
  muted?: boolean
}

export interface DirectorCameraClip {
  id: string
  trackId?: string
  label: string
  startMs: number
  durationMs: number
  /** 从上一镜头过渡到本镜头的飞镜时长（ms） */
  transitionMs: number
  easing: DirectorEasing
  /** 'overview' 全景 | 'custom' 手动坐标 | 具体卡片 cellId */
  targetCellId: string
  panX: number
  panY: number
  userScale: number
  tiltX: number
  tiltY: number
  /** 到达该镜头后是否让目标卡片起立 */
  standCard: boolean
}

export interface DirectorSubtitleClip {
  id: string
  trackId?: string
  text: string
  startMs: number
  durationMs: number
}

export type DirectorAudioTrackKind = 'voice' | 'bgm'

export interface DirectorAudioClip {
  id: string
  trackId?: string
  track: DirectorAudioTrackKind
  label: string
  url: string
  startMs: number
  durationMs: number
  volume: number
  fadeInMs?: number
  fadeOutMs?: number
  /** BGM 轨人声自动闪避 */
  ducking?: boolean
}

export interface DirectorTimelineData {
  version: number
  aspectRatio: DirectorAspectRatio
  fps: number
  showGrid: boolean
  tracks: DirectorTrackDef[]
  cameraClips: DirectorCameraClip[]
  subtitleClips: DirectorSubtitleClip[]
  audioClips: DirectorAudioClip[]
}

export interface DirectorEvaluatedFrame {
  timeMs: number
  panX: number
  panY: number
  userScale: number
  tiltX: number
  tiltY: number
  standCellId: string | null
  aspectRatio: DirectorAspectRatio
  subtitle: string
  showGrid: boolean
  focusCellId: string | null
  deterministic?: boolean
}

export interface SchemaCardSummary {
  id: string
  title: string
  chapterTitle: string
  position: 'top' | 'bottom'
}
