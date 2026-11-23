export type ClipKind = 'video' | 'image' | 'audio' | 'text'

export type MotionPreset = 'none' | 'slow-push' | 'slow-pull' | 'auto-alternate'

export interface ClipRect {
  x: number
  y: number
  w: number
  h: number
  /** Rotation in radians (matching WebAV Rect.angle) */
  angle: number
}

export interface TimelineClip {
  id: string
  kind: ClipKind
  /** Track index within its track lane (0 = primary visual/audio/subtitle) */
  track: number
  name: string
  /** HTTP URL, data URL, or local file path (empty for text/subtitle clips) */
  src: string
  /** Start time on the timeline (seconds) */
  start: number
  /** Visible duration on the timeline (seconds) */
  duration: number
  /** Source trim-in offset for video/audio clips (seconds) */
  trimStart: number
  /** Source intrinsic duration if known (seconds) */
  sourceDuration?: number
  /** Spatial transform on the canvas (in canvas pixel coordinates) */
  rect?: ClipRect
  /** 0..1 */
  opacity?: number
  /** 0..2 (1 = 100%) */
  volume?: number
  /** For text / subtitle clips */
  text?: string
  fontSize?: number
  color?: string
  /** Optional Jianying-style zoom keyframe motion for image clips */
  motion?: MotionPreset
}

export interface VideoEditorProject {
  version: 1
  width: number
  height: number
  fps: number
  bgColor: string
  clips: TimelineClip[]
}

export function createEmptyEditorProject(width = 1080, height = 1920): VideoEditorProject {
  return {
    version: 1,
    width,
    height,
    fps: 30,
    bgColor: '#000000',
    clips: [],
  }
}

export function parseEditorProject(raw: unknown): VideoEditorProject {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const obj = JSON.parse(raw) as Partial<VideoEditorProject>
      if (obj && typeof obj === 'object' && Array.isArray(obj.clips)) {
        return {
          version: 1,
          width: Number(obj.width) > 0 ? Math.round(Number(obj.width)) : 1080,
          height: Number(obj.height) > 0 ? Math.round(Number(obj.height)) : 1920,
          fps: Number(obj.fps) > 0 ? Math.round(Number(obj.fps)) : 30,
          bgColor: typeof obj.bgColor === 'string' && obj.bgColor ? obj.bgColor : '#000000',
          clips: obj.clips
            .filter((c): c is TimelineClip => Boolean(c && typeof c === 'object' && c.id))
            .map((c) => ({
              ...c,
              start: Math.max(0, Number(c.start) || 0),
              duration: Math.max(0.1, Number(c.duration) || 3),
              trimStart: Math.max(0, Number(c.trimStart) || 0),
              opacity: c.opacity !== undefined ? Math.max(0, Math.min(1, Number(c.opacity))) : 1,
              volume: c.volume !== undefined ? Math.max(0, Math.min(2, Number(c.volume))) : 1,
            })),
        }
      }
    } catch {
      /* fallback */
    }
  }
  return createEmptyEditorProject()
}

export function projectDuration(project: VideoEditorProject): number {
  let maxEnd = 0
  for (const clip of project.clips) {
    const end = clip.start + clip.duration
    if (end > maxEnd) maxEnd = end
  }
  return maxEnd
}
