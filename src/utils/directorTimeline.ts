import type {
  DirectorAudioClip,
  DirectorCameraClip,
  DirectorEasing,
  DirectorEvaluatedFrame,
  DirectorTimelineData,
  DirectorTrackDef,
  DirectorTrackKind,
  SchemaCardSummary,
} from '@/types/directorTimeline'

export function createDefaultTracks(): DirectorTrackDef[] {
  return [
    { id: 'trk-cam-1', kind: 'camera', name: '镜头 1' },
    { id: 'trk-sub-1', kind: 'subtitle', name: '字幕 1' },
    { id: 'trk-sfx-1', kind: 'voice', name: '音效 1' },
    { id: 'trk-bgm-1', kind: 'bgm', name: 'BGM 1' },
  ]
}

export function createDefaultDirectorTimeline(): DirectorTimelineData {
  return {
    version: 1,
    aspectRatio: '16:9',
    fps: 30,
    showGrid: true,
    tracks: createDefaultTracks(),
    cameraClips: [
      {
        id: 'cam-overview-start',
        trackId: 'trk-cam-1',
        label: '全景开场',
        startMs: 0,
        durationMs: 3000,
        transitionMs: 600,
        easing: 'easeInOutCubic',
        targetCellId: 'overview',
        panX: 0,
        panY: 0,
        userScale: 0.72,
        tiltX: 28,
        tiltY: 0,
        standCard: false,
      },
    ],
    subtitleClips: [],
    audioClips: [],
  }
}

function firstTrackIdOf(tracks: DirectorTrackDef[], kind: DirectorTrackKind): string {
  return tracks.find((t) => t.kind === kind)?.id || ''
}

export function parseDirectorTimeline(raw: unknown): DirectorTimelineData {
  if (!raw) return createDefaultDirectorTimeline()
  let obj: unknown = raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return createDefaultDirectorTimeline()
    try {
      obj = JSON.parse(trimmed)
    } catch {
      return createDefaultDirectorTimeline()
    }
  }
  if (!obj || typeof obj !== 'object') return createDefaultDirectorTimeline()
  const rec = obj as Partial<DirectorTimelineData>
  const tracks: DirectorTrackDef[] =
    Array.isArray(rec.tracks) && rec.tracks.length > 0 ? rec.tracks : createDefaultTracks()

  const defaultCamTrk = firstTrackIdOf(tracks, 'camera')
  const defaultSubTrk = firstTrackIdOf(tracks, 'subtitle')
  const defaultVoiceTrk = firstTrackIdOf(tracks, 'voice')
  const defaultBgmTrk = firstTrackIdOf(tracks, 'bgm')

  const cameraClips = (Array.isArray(rec.cameraClips) ? rec.cameraClips : []).map((c) => ({
    ...c,
    trackId: c.trackId || defaultCamTrk,
  }))
  const subtitleClips = (Array.isArray(rec.subtitleClips) ? rec.subtitleClips : []).map((c) => ({
    ...c,
    trackId: c.trackId || defaultSubTrk,
  }))
  const audioClips = (Array.isArray(rec.audioClips) ? rec.audioClips : []).map((c) => ({
    ...c,
    trackId: c.trackId || (c.track === 'bgm' ? defaultBgmTrk : defaultVoiceTrk),
  }))

  return {
    version: 1,
    aspectRatio:
      rec.aspectRatio === '4:3' || rec.aspectRatio === '3:4' || rec.aspectRatio === '9:16'
        ? rec.aspectRatio
        : '16:9',
    fps: typeof rec.fps === 'number' && rec.fps >= 15 && rec.fps <= 60 ? Math.round(rec.fps) : 30,
    showGrid: rec.showGrid !== false,
    tracks,
    cameraClips,
    subtitleClips,
    audioClips,
  }
}

function stripTags(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/<[^>]+>/g, '').trim()
}

/** 从上游 WorkbenchSceneSchema 提取全部卡片清单 */
export function extractSchemaCards(schemaRaw: unknown): SchemaCardSummary[] {
  let obj: unknown = schemaRaw
  if (typeof schemaRaw === 'string') {
    try {
      obj = JSON.parse(schemaRaw)
    } catch {
      return []
    }
  }
  if (!obj || typeof obj !== 'object') return []
  const nodes = (obj as { timelineNodes?: unknown[] }).timelineNodes
  if (!Array.isArray(nodes)) return []

  const result: SchemaCardSummary[] = []
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    const n = node as {
      title?: string
      shortLabel?: string
      topBoard?: { cells?: Array<{ id?: string; title?: string; topSlot?: { content?: string } }> }
      bottomBoard?: { cells?: Array<{ id?: string; title?: string; topSlot?: { content?: string } }> }
    }
    const chapterTitle = stripTags(n.shortLabel || n.title) || '未命名章节'
    const collectBoard = (
      board: { cells?: Array<{ id?: string; title?: string; topSlot?: { content?: string } }> } | undefined,
      position: 'top' | 'bottom',
    ) => {
      if (!board || !Array.isArray(board.cells)) return
      for (const cell of board.cells) {
        if (!cell?.id) continue
        const title = stripTags(cell.title || cell.topSlot?.content) || cell.id
        result.push({ id: cell.id, title, chapterTitle, position })
      }
    }
    collectBoard(n.topBoard, 'top')
    collectBoard(n.bottomBoard, 'bottom')
  }
  return result
}

/** 计算时间轴总时长（至少 5 秒） */
export function getTimelineTotalDurationMs(timeline: DirectorTimelineData): number {
  let maxEnd = 5000
  for (const c of timeline.cameraClips) {
    maxEnd = Math.max(maxEnd, c.startMs + c.durationMs)
  }
  for (const s of timeline.subtitleClips) {
    maxEnd = Math.max(maxEnd, s.startMs + s.durationMs)
  }
  for (const a of timeline.audioClips) {
    maxEnd = Math.max(maxEnd, a.startMs + a.durationMs)
  }
  return Math.ceil(maxEnd / 500) * 500
}

/** 按卡片清单一键生成标准全片镜头轨（全景开场 → 逐卡特写 → 全景收尾） */
export function autoGenerateCameraTrack(
  cards: SchemaCardSummary[],
  cardPanMap: Record<string, { panX: number; panY: number }> = {},
  trackId = 'trk-cam-1',
): DirectorCameraClip[] {
  const clips: DirectorCameraClip[] = []
  let cursor = 0

  clips.push({
    id: `cam-${Date.now().toString(36)}-open`,
    trackId,
    label: '全景开场',
    startMs: cursor,
    durationMs: 2500,
    transitionMs: 600,
    easing: 'easeInOutCubic',
    targetCellId: 'overview',
    panX: 0,
    panY: 0,
    userScale: 0.65,
    tiltX: 32,
    tiltY: 0,
    standCard: false,
  })
  cursor += 2500

  cards.forEach((card, idx) => {
    const pan = cardPanMap[card.id] ?? { panX: 0, panY: 0 }
    clips.push({
      id: `cam-${Date.now().toString(36)}-${idx}`,
      trackId,
      label: card.title.slice(0, 14) || `卡片 ${idx + 1}`,
      startMs: cursor,
      durationMs: 3600,
      transitionMs: 900,
      easing: 'easeInOutCubic',
      targetCellId: card.id,
      panX: pan.panX,
      panY: pan.panY,
      userScale: 1.35,
      tiltX: 26,
      tiltY: 0,
      standCard: false,
    })
    cursor += 3600
  })

  clips.push({
    id: `cam-${Date.now().toString(36)}-end`,
    trackId,
    label: '全景收尾',
    startMs: cursor,
    durationMs: 2500,
    transitionMs: 1000,
    easing: 'easeOutExpo',
    targetCellId: 'overview',
    panX: 0,
    panY: 0,
    userScale: 0.62,
    tiltX: 34,
    tiltY: 0,
    standCard: false,
  })

  return clips
}

export function applyEasing(t: number, easing: DirectorEasing): number {
  const x = Math.max(0, Math.min(1, t))
  switch (easing) {
    case 'linear':
      return x
    case 'easeOutExpo':
      return x === 1 ? 1 : 1 - Math.pow(2, -10 * x)
    case 'easeInOutQuart':
      return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2
    case 'easeInOutCubic':
    default:
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** 确定性求值：给定毫秒时间 timeMs，精确算出该帧的镜头坐标、倾角、缩放、起立卡与字幕 */
export function evaluateDirectorFrameAt(
  timeline: DirectorTimelineData,
  timeMs: number,
  cardPanMap: Record<string, { panX: number; panY: number }> = {},
  deterministic = false,
): DirectorEvaluatedFrame {
  const mutedTrackIds = new Set((timeline.tracks || []).filter((t) => t.muted).map((t) => t.id))
  const sorted = [...timeline.cameraClips]
    .filter((c) => !c.trackId || !mutedTrackIds.has(c.trackId))
    .sort((a, b) => a.startMs - b.startMs)

  const resolveClipPan = (clip: DirectorCameraClip): { panX: number; panY: number } => {
    if (clip.targetCellId && clip.targetCellId !== 'overview' && clip.targetCellId !== 'custom') {
      const mapped = cardPanMap[clip.targetCellId]
      if (mapped) return mapped
    }
    return { panX: clip.panX, panY: clip.panY }
  }

  let panX = 0
  let panY = 0
  let userScale = 0.72
  let tiltX = 28
  let tiltY = 0
  let standCellId: string | null = null
  let focusCellId: string | null = null

  if (sorted.length > 0) {
    // 找到当前所处或最近已开始的镜头段
    let activeIdx = 0
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].startMs <= timeMs) {
        activeIdx = i
      } else {
        break
      }
    }
    const cur = sorted[activeIdx]
    const prev = activeIdx > 0 ? sorted[activeIdx - 1] : null
    const curPan = resolveClipPan(cur)

    const elapsedInCur = timeMs - cur.startMs
    const transMs = Math.max(0, Math.min(cur.transitionMs || 0, cur.durationMs))

    if (prev && transMs > 0 && elapsedInCur >= 0 && elapsedInCur < transMs) {
      const prevPan = resolveClipPan(prev)
      const p = applyEasing(elapsedInCur / transMs, cur.easing)
      panX = lerp(prevPan.panX, curPan.panX, p)
      panY = lerp(prevPan.panY, curPan.panY, p)
      userScale = lerp(prev.userScale, cur.userScale, p)
      tiltX = lerp(prev.tiltX, cur.tiltX, p)
      tiltY = lerp(prev.tiltY, cur.tiltY, p)
      standCellId = null
      focusCellId = null
    } else {
      panX = curPan.panX
      panY = curPan.panY
      userScale = cur.userScale
      tiltX = cur.tiltX
      tiltY = cur.tiltY
      const isCard = cur.targetCellId && cur.targetCellId !== 'overview' && cur.targetCellId !== 'custom'
      standCellId = cur.standCard && isCard ? cur.targetCellId : null
      // 如果前端尚未拿到该卡精确 pan，允许工作台直接按 focusCellId 居中
      focusCellId = isCard && !cardPanMap[cur.targetCellId] ? cur.targetCellId : null
    }
  }

  const activeSubs = timeline.subtitleClips.filter(
    (s) =>
      (!s.trackId || !mutedTrackIds.has(s.trackId)) &&
      timeMs >= s.startMs &&
      timeMs < s.startMs + s.durationMs,
  )

  return {
    timeMs,
    panX,
    panY,
    userScale,
    tiltX,
    tiltY,
    standCellId,
    aspectRatio: timeline.aspectRatio,
    subtitle: activeSubs.map((s) => s.text).filter(Boolean).join('\n'),
    showGrid: timeline.showGrid,
    focusCellId,
    deterministic,
  }
}

export function formatTimecode(ms: number): string {
  const safe = Math.max(0, Math.floor(ms))
  const totalSec = Math.floor(safe / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  const tenths = Math.floor((safe % 1000) / 100)
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`
}

export function getAudioGainAt(
  clip: DirectorAudioClip,
  timeMs: number,
  voiceClips: DirectorAudioClip[],
): number {
  const local = timeMs - clip.startMs
  if (local < 0 || local > clip.durationMs) return 0
  let gain = Math.max(0, Math.min(2, clip.volume ?? 1))
  const fadeIn = clip.fadeInMs ?? 0
  const fadeOut = clip.fadeOutMs ?? 0
  if (fadeIn > 0 && local < fadeIn) {
    gain *= local / fadeIn
  }
  if (fadeOut > 0 && clip.durationMs - local < fadeOut) {
    gain *= Math.max(0, (clip.durationMs - local) / fadeOut)
  }
  if (clip.track === 'bgm' && clip.ducking) {
    const hasVoice = voiceClips.some((v) => timeMs >= v.startMs && timeMs <= v.startMs + v.durationMs)
    if (hasVoice) gain *= 0.28
  }
  return gain
}
