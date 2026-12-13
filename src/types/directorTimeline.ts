export type DirectorAspectRatio = '16:9' | '4:3' | '3:4' | '9:16'

export type DirectorEasing = 'easeInOutCubic' | 'easeOutExpo' | 'easeInOutQuart' | 'linear'

export type DirectorTrackKind = 'camera' | 'effect' | 'subtitle' | 'voice' | 'bgm'

/** 镜头轨内的 5 种统一动效类型 */
export type DirectorMotionActionType = 'camera' | 'stand' | 'enter-2d' | 'exit-2d' | 'card-anim'

export interface DirectorTrackDef {
  id: string
  kind: DirectorTrackKind
  name: string
  muted?: boolean
  locked?: boolean
}

/** 镜头/动效轨片段：块宽即过渡/持续时长，支持帧级精确编排 */
export interface DirectorCameraClip {
  id: string
  trackId?: string
  /** 动效类型：camera(运镜三合一) / stand(立起) / enter-2d(进入2D) / exit-2d(回到3D) / card-anim(卡片动效) */
  actionType?: DirectorMotionActionType
  label: string
  startMs: number
  /** 块宽 = 过渡时长（camera / enter-2d / exit-2d）或持续时长（stand / card-anim） */
  durationMs: number
  /** 兼容旧字段（新模型以 durationMs 作为过渡时长） */
  transitionMs?: number
  easing: DirectorEasing
  /** 'overview' 全景 | 'custom' 手动坐标 | 具体卡片 cellId */
  targetCellId: string
  panX: number
  panY: number
  userScale: number
  tiltX: number
  tiltY: number
  /** 兼容旧字段 */
  standCard?: boolean
  /** card-anim 专属：对应的具体子动效标识（如 "4.1" 或动效名；"*" 或空表示整卡全部动效） */
  animKey?: string
  /** card-anim 专属：原始动效时长（ms），块拉长/缩短时自动按 sourceDuration / durationMs 等比变速 */
  animSourceDurationMs?: number
  /** card-anim 专属：倍速（兼容旧数据） */
  animSpeed?: number
  /** card-anim 专属：起始偏移（ms，默认 0） */
  animOffsetMs?: number
  /** card-anim 专属：是否在片段内循环（默认 false，播完定格） */
  animLoop?: boolean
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

export interface DirectorSubtitleStyle {
  posX: number
  posY: number
  fontSizePct: number
  color: string
  outlineColor: string
  outlineWidth: number
  bold: boolean
}

export interface DirectorTimelineData {
  version: number
  aspectRatio: DirectorAspectRatio
  fps: number
  showGrid: boolean
  subtitleStyle?: DirectorSubtitleStyle
  tracks: DirectorTrackDef[]
  cameraClips: DirectorCameraClip[]
  subtitleClips: DirectorSubtitleClip[]
  audioClips: DirectorAudioClip[]
}

export interface DirectorView2DState {
  cellId: string | null
  /** 0 = 纯 3D，0..1 = 展开/缩回过渡中，1 = 纯 2D 全屏 */
  progress: number
}

export interface DirectorCameraAnchor {
  cellId: string | null
  panX: number
  panY: number
  userScale: number
  tiltX: number
  tiltY: number
}

export interface DirectorCameraTransition {
  from: DirectorCameraAnchor
  to: DirectorCameraAnchor
  /** 已经过缓动函数计算后的进度 0..1 */
  progress: number
}

export interface DirectorEvaluatedFrame {
  frame: number
  timeMs: number
  panX: number
  panY: number
  userScale: number
  tiltX: number
  tiltY: number
  standCellId: string | null
  view2D: DirectorView2DState
  /** 被显式编排了「卡片动效」的卡片独立时间（秒）；未出现在此表里的卡片默认按全局时间自动循环 */
  cardTimes: Record<string, number>
  /** 单卡多独立动效通道时间表：cardAnimTimes[cardId][animKeyOrLabel] = localSec（"*" 表示整卡） */
  cardAnimTimes: Record<string, Record<string, number>>
  aspectRatio: DirectorAspectRatio
  subtitle: string
  subtitleStyle?: DirectorSubtitleStyle
  showGrid: boolean
  focusCellId: string | null
  /** 运镜过渡期间的两端锚点，交由渲染端按当前视口尺寸实时反解并插值 */
  cameraTransition?: DirectorCameraTransition | null
  deterministic?: boolean
}

export interface SchemaCardSubAnim {
  id: string
  /** 层级编号（如 "4" / "4.1"），用于独立动效通道精准匹配 */
  level?: string
  label: string
  offsetMs: number
  durationMs: number
  children?: SchemaCardSubAnim[]
}

export interface SchemaCardSummary {
  id: string
  title: string
  chapterId: string
  chapterTitle: string
  position: 'top' | 'bottom'
  kind: 'web' | '3d'
  durationMs: number
  subAnims: SchemaCardSubAnim[]
}
