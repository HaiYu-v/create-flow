import type {
  DirectorAudioClip,
  DirectorCameraClip,
  DirectorCameraTransition,
  DirectorEasing,
  DirectorEvaluatedFrame,
  DirectorMotionActionType,
  DirectorTimelineData,
  DirectorTrackDef,
  DirectorTrackKind,
  DirectorView2DState,
  SchemaCardSubAnim,
  SchemaCardSummary,
} from '@/types/directorTimeline'

export function msToFrame(ms: number, fps: number): number {
  const safeFps = Math.max(1, fps || 30)
  return Math.max(0, Math.round((ms / 1000) * safeFps))
}

export function frameToMs(frame: number, fps: number): number {
  const safeFps = Math.max(1, fps || 30)
  return Math.max(0, Math.round((frame / safeFps) * 1000))
}

export function snapMsToFrame(ms: number, fps: number): number {
  return frameToMs(msToFrame(ms, fps), fps)
}

export interface TimeSpanLike {
  id: string
  startMs: number
  durationMs: number
}

/**
 * 同轨防重叠：给定期望起点 desiredStart 与持续时长 durationMs，
 * 若不与同轨其他片段重叠直接返回；否则自动贴齐最近合法边界（不穿透、不重叠）。
 */
export function resolveNonOverlappingStart(
  others: TimeSpanLike[],
  desiredStart: number,
  durationMs: number,
  fallbackStart: number,
  fps: number,
): number {
  const safeStart = Math.max(0, snapMsToFrame(desiredStart, fps))
  const safeDur = Math.max(frameToMs(1, fps), durationMs)
  const sorted = [...others].sort((a, b) => a.startMs - b.startMs)

  const overlapsAny = (s: number) =>
    sorted.some((o) => s < o.startMs + o.durationMs && s + safeDur > o.startMs)

  if (!overlapsAny(safeStart)) return safeStart

  // 收集所有合法的贴边候选位置（紧贴各片段左侧或右侧）
  const candidates: number[] = []
  for (const o of sorted) {
    const leftSnap = snapMsToFrame(o.startMs - safeDur, fps)
    if (leftSnap >= 0 && !overlapsAny(leftSnap)) candidates.push(leftSnap)
    const rightSnap = snapMsToFrame(o.startMs + o.durationMs, fps)
    if (!overlapsAny(rightSnap)) candidates.push(rightSnap)
  }

  if (candidates.length === 0) return fallbackStart
  // 选择距离 desiredStart 最近的合法位置
  let best = candidates[0]
  let bestDist = Math.abs(best - safeStart)
  for (const c of candidates) {
    const d = Math.abs(c - safeStart)
    if (d < bestDist) {
      best = c
      bestDist = d
    }
  }
  return best
}

/** 新增片段时，在同轨寻找从 desiredStart 开始的第一个不重叠起点（向后顺延） */
export function findNextFreeStart(
  others: TimeSpanLike[],
  desiredStart: number,
  durationMs: number,
  fps: number,
): number {
  let cursor = Math.max(0, snapMsToFrame(desiredStart, fps))
  const sorted = [...others].sort((a, b) => a.startMs - b.startMs)
  for (const o of sorted) {
    const oEnd = o.startMs + o.durationMs
    if (cursor + durationMs <= o.startMs) break
    if (cursor < oEnd) {
      cursor = snapMsToFrame(oEnd, fps)
    }
  }
  return cursor
}

/** 同轨防重叠：拉伸/修改持续时长时，夹紧使其不超过右侧最近片段的起点 */
export function clampDurationNoOverlap(
  others: TimeSpanLike[],
  startMs: number,
  desiredDurationMs: number,
  minDurationMs: number,
): number {
  let maxEnd = Infinity
  for (const o of others) {
    if (o.startMs >= startMs) {
      maxEnd = Math.min(maxEnd, o.startMs)
    }
  }
  const maxDur = Number.isFinite(maxEnd) ? Math.max(minDurationMs, maxEnd - startMs) : Infinity
  return Math.max(minDurationMs, Math.min(desiredDurationMs, maxDur))
}

/** 同轨防重叠：左边缘裁剪时，夹紧使其不越过左侧最近片段的终点，且不小于最小时长 */
export function clampLeftTrimNoOverlap(
  others: TimeSpanLike[],
  origEndMs: number,
  desiredStartMs: number,
  minDurationMs: number,
  fps: number,
): { startMs: number; durationMs: number } {
  let minStart = 0
  for (const o of others) {
    const oEnd = o.startMs + o.durationMs
    if (oEnd <= origEndMs) {
      minStart = Math.max(minStart, oEnd)
    }
  }
  const maxStart = Math.max(minStart, origEndMs - minDurationMs)
  const clampedStart = Math.max(minStart, Math.min(maxStart, snapMsToFrame(desiredStartMs, fps)))
  return {
    startMs: clampedStart,
    durationMs: Math.max(minDurationMs, origEndMs - clampedStart),
  }
}

export function getClipActionType(clip: DirectorCameraClip): DirectorMotionActionType {
  return clip.actionType || 'camera'
}

export function createDefaultTracks(): DirectorTrackDef[] {
  return [
    { id: 'trk-cam-1', kind: 'camera', name: '镜头 1' },
    { id: 'trk-fx-1', kind: 'effect', name: '动效 1' },
    { id: 'trk-sub-1', kind: 'subtitle', name: '字幕 1' },
    { id: 'trk-sfx-1', kind: 'voice', name: '音效 1' },
    { id: 'trk-bgm-1', kind: 'bgm', name: 'BGM 1' },
  ]
}

export function createDefaultDirectorTimeline(): DirectorTimelineData {
  return {
    version: 2,
    aspectRatio: '16:9',
    fps: 30,
    showGrid: true,
    tracks: createDefaultTracks(),
    cameraClips: [
      {
        id: 'cam-overview-start',
        trackId: 'trk-cam-1',
        actionType: 'camera',
        label: '全景开场',
        startMs: 0,
        durationMs: 1000,
        easing: 'easeInOutCubic',
        targetCellId: 'overview',
        panX: 0,
        panY: 0,
        userScale: 1.0,
        tiltX: 28,
        tiltY: 0,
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
  const defaultFxTrk = firstTrackIdOf(tracks, 'effect') || defaultCamTrk
  const defaultSubTrk = firstTrackIdOf(tracks, 'subtitle')
  const defaultVoiceTrk = firstTrackIdOf(tracks, 'voice')
  const defaultBgmTrk = firstTrackIdOf(tracks, 'bgm')

  const cameraClips = (Array.isArray(rec.cameraClips) ? rec.cameraClips : []).map((c) => {
    const act = c.actionType || ('camera' as DirectorMotionActionType)
    return {
      ...c,
      actionType: act,
      trackId: c.trackId || (act === 'camera' ? defaultCamTrk : defaultFxTrk),
    }
  })
  const subtitleClips = (Array.isArray(rec.subtitleClips) ? rec.subtitleClips : []).map((c) => ({
    ...c,
    trackId: c.trackId || defaultSubTrk,
  }))
  const audioClips = (Array.isArray(rec.audioClips) ? rec.audioClips : []).map((c) => ({
    ...c,
    trackId: c.trackId || (c.track === 'bgm' ? defaultBgmTrk : defaultVoiceTrk),
  }))

  return {
    version: 2,
    aspectRatio:
      rec.aspectRatio === '4:3' || rec.aspectRatio === '3:4' || rec.aspectRatio === '9:16'
        ? rec.aspectRatio
        : '16:9',
    fps: typeof rec.fps === 'number' && rec.fps >= 15 && rec.fps <= 60 ? Math.round(rec.fps) : 30,
    showGrid: rec.showGrid !== false,
    subtitleStyle: rec.subtitleStyle,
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

/**
 * 从卡片代码中解析多级动效标注：
 * 1) 优先解析 annotate_card_animations 工具生成的标准标记：// @anim 1.1 名称 [0s~0.6s] 或 [0.5s+1.2s]
 * 2) 若无 @anim 标记，兼容解析多级编号注释：// 1. / // 1.1 / // 阶段1：
 */
function extractCardSubAnims(cardId: string, code: unknown, totalDurationMs: number, kind: 'web' | '3d' = 'web'): SchemaCardSubAnim[] {
  if (typeof code !== 'string' || !code.trim()) return []
  type RawItem = { depth: number; level: string; label: string; explicitOffsetMs?: number; explicitDurationMs?: number }
  const animMarked: RawItem[] = []
  const fallbackRaw: RawItem[] = []

  // 对于 Three.js 3D 卡：如果 return (t...) => { ... } 内部已有 // @anim 标注，
  // 仅提取动画循环内部真正会动的 @anim，过滤掉外面静态创建 Mesh 的非动画注释
  let scanCode = code
  if (kind === '3d') {
    const retRegex = /return\s*\(\s*[a-zA-Z_$][\w$]*(?:\s*,\s*[a-zA-Z_$][\w$]*)?\s*\)\s*=>\s*\{/g
    let lastM: RegExpExecArray | null = null
    let m: RegExpExecArray | null
    while ((m = retRegex.exec(code)) !== null) lastM = m
    if (lastM) {
      const bodyPart = code.slice(lastM.index + lastM[0].length)
      if (/^\s*\/\/\s*@anim\b/im.test(bodyPart)) {
        scanCode = bodyPart
      }
    }
  }

  const lines = scanCode.split(/\r?\n/)

  for (const line of lines) {
    const trimmed = line.trim()
    // 1) 标准 @anim 标注：// @anim 1.1 底座展开 [0s~0.6s] 或 // @anim 1.1 底座展开 [0.5s+1.2s] 或 // @anim 1.1 底座展开
    const animMatch = trimmed.match(
      /^\/\/\s*@anim\s+(?:(\d+(?:\.\d+){0,2})\s+)?(.+?)(?:\s*\[(\d+(?:\.\d+)?)s?\s*([~+\-])\s*(\d+(?:\.\d+)?)s?\])?\s*$/i,
    )
    if (animMatch && animMatch[2]) {
      const levelStr = animMatch[1] || String(animMarked.length + 1)
      const depth = Math.min(3, levelStr.split('.').length)
      const label = animMatch[2].trim()
      let explicitOffsetMs: number | undefined
      let explicitDurationMs: number | undefined
      if (animMatch[3] && animMatch[4] && animMatch[5]) {
        const a = Number(animMatch[3])
        const op = animMatch[4]
        const b = Number(animMatch[5])
        if (Number.isFinite(a) && Number.isFinite(b)) {
          explicitOffsetMs = Math.max(0, Math.round(a * 1000))
          explicitDurationMs =
            op === '+'
              ? Math.max(200, Math.round(b * 1000))
              : Math.max(200, Math.round((b - a) * 1000))
        }
      }
      if (label) {
        animMarked.push({ depth, level: levelStr, label, explicitOffsetMs, explicitDurationMs })
      }
      continue
    }

    // 2) 回退兼容普通多级编号注释
    const numMatch = trimmed.match(/^\/\/\s*(\d+(?:\.\d+){0,2})[.、)\s:：-]+(.{2,26})$/)
    if (numMatch && numMatch[1] && numMatch[2]) {
      const depth = numMatch[1].split('.').length
      fallbackRaw.push({ depth: Math.min(3, depth), level: numMatch[1], label: numMatch[2].trim() })
      continue
    }
    const stageMatch = trimmed.match(/^\/\/\s*(?:阶段|步骤|动效|Step|Phase)\s*\d*[:：.\s-]+(.{2,26})$/i)
    if (stageMatch && stageMatch[1]) {
      fallbackRaw.push({ depth: 1, level: String(fallbackRaw.length + 1), label: stageMatch[1].trim() })
    }
  }

  const raw = animMarked.length > 0 ? animMarked : fallbackRaw
  if (raw.length === 0) return []

  const limited = raw.slice(0, 24)
  interface TempNode {
    id: string
    level: string
    label: string
    depth: number
    offsetMs: number
    durationMs: number
    explicitOffsetMs?: number
    explicitDurationMs?: number
    children: TempNode[]
  }
  const roots: TempNode[] = []
  const stack: TempNode[] = []

  limited.forEach((item, idx) => {
    const node: TempNode = {
      id: `${cardId}-sub-${idx}`,
      level: item.level,
      label: item.label,
      depth: item.depth,
      offsetMs: item.explicitOffsetMs ?? 0,
      durationMs: item.explicitDurationMs ?? 0,
      explicitOffsetMs: item.explicitOffsetMs,
      explicitDurationMs: item.explicitDurationMs,
      children: [],
    }
    while (stack.length > 0 && stack[stack.length - 1].depth >= item.depth) {
      stack.pop()
    }
    if (stack.length === 0) {
      roots.push(node)
    } else {
      stack[stack.length - 1].children.push(node)
    }
    stack.push(node)
  })

  // 未显式标注时间的节点按层均匀分配，显式标注了时间的节点严格保留其起止时间
  const assignTimes = (list: TempNode[], startMs: number, spanMs: number) => {
    if (list.length === 0) return
    const seg = Math.max(400, Math.round(spanMs / list.length))
    list.forEach((node, i) => {
      if (node.explicitOffsetMs === undefined) {
        node.offsetMs = startMs + i * seg
      }
      if (node.explicitDurationMs === undefined) {
        node.durationMs = seg
      }
      if (node.children.length > 0) {
        assignTimes(node.children, node.offsetMs, node.durationMs)
      }
    })
  }
  assignTimes(roots, 0, totalDurationMs)

  const stripTemp = (n: TempNode): SchemaCardSubAnim => ({
    id: n.id,
    level: n.level,
    label: n.label,
    offsetMs: n.offsetMs,
    durationMs: n.durationMs,
    ...(n.children.length > 0 ? { children: n.children.map(stripTemp) } : {}),
  })

  return roots.map(stripTemp)
}

/** 从上游 WorkbenchSceneSchema 提取全部卡片清单（兼容 board.rows[].cells 与 board.cells） */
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

  type RawCell = {
    id?: string
    kind?: string
    title?: string
    topSlot?: { content?: string; html?: string; componentProps?: { text?: string; title?: string } }
    bottomSlot?: { content?: string; html?: string; componentProps?: { text?: string; title?: string } }
    card?: { componentProps?: { title?: string; code?: string; durationSec?: number } }
  }
  type RawBoard = {
    cells?: RawCell[]
    rows?: Array<{ cells?: RawCell[] }>
  }

  const result: SchemaCardSummary[] = []
  nodes.forEach((node, nIdx) => {
    if (!node || typeof node !== 'object') return
    const n = node as {
      id?: string
      title?: string
      shortLabel?: string
      topBoard?: RawBoard
      bottomBoard?: RawBoard
    }
    const chapterId = n.id || `ch-${nIdx + 1}`
    const chapterTitle = stripTags(n.shortLabel || n.title) || `第 ${nIdx + 1} 章`
    const collectCells = (cells: RawCell[] | undefined, position: 'top' | 'bottom') => {
      if (!Array.isArray(cells)) return
      for (const cell of cells) {
        if (!cell?.id) continue
        const rawTitle =
          cell.card?.componentProps?.title ||
          cell.title ||
          cell.bottomSlot?.componentProps?.text ||
          cell.bottomSlot?.componentProps?.title ||
          cell.bottomSlot?.html ||
          cell.bottomSlot?.content ||
          cell.topSlot?.componentProps?.text ||
          cell.topSlot?.componentProps?.title ||
          cell.topSlot?.html ||
          cell.topSlot?.content ||
          ''
        const title = stripTags(rawTitle) || cell.id
        const kind: 'web' | '3d' = cell.kind === '3d' ? '3d' : 'web'
        const durationMs = Math.max(1000, Math.round((cell.card?.componentProps?.durationSec || 4) * 1000))
        const subAnims = extractCardSubAnims(cell.id, cell.card?.componentProps?.code, durationMs, kind)
        result.push({ id: cell.id, title, chapterId, chapterTitle, position, kind, durationMs, subAnims })
      }
    }
    const collectBoard = (board: RawBoard | undefined, position: 'top' | 'bottom') => {
      if (!board) return
      if (Array.isArray(board.rows)) {
        for (const row of board.rows) {
          collectCells(row?.cells, position)
        }
      }
      collectCells(board.cells, position)
    }
    collectBoard(n.topBoard, 'top')
    collectBoard(n.bottomBoard, 'bottom')
  })
  return result
}

/** 计算时间轴总时长（至少 5 秒，末尾多留 1 秒缓冲） */
export function getTimelineTotalDurationMs(timeline: DirectorTimelineData): number {
  let maxEnd = 5000
  for (const c of timeline.cameraClips) {
    maxEnd = Math.max(maxEnd, c.startMs + c.durationMs + 1000)
  }
  for (const s of timeline.subtitleClips) {
    maxEnd = Math.max(maxEnd, s.startMs + s.durationMs)
  }
  for (const a of timeline.audioClips) {
    maxEnd = Math.max(maxEnd, a.startMs + a.durationMs)
  }
  return Math.ceil(maxEnd / 500) * 500
}

/** 按卡片清单一键生成标准运镜轨（块宽 = 过渡时长，两块之间的间隔 = 停留欣赏时间） */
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
    actionType: 'camera',
    label: '全景开场',
    startMs: cursor,
    durationMs: 1000,
    easing: 'easeInOutCubic',
    targetCellId: 'overview',
    panX: 0,
    panY: 0,
    userScale: 0.65,
    tiltX: 32,
    tiltY: 0,
  })
  // 过渡 1s + 停留 1.5s
  cursor += 2500

  cards.forEach((card, idx) => {
    const pan = cardPanMap[card.id] ?? { panX: 0, panY: 0 }
    clips.push({
      id: `cam-${Date.now().toString(36)}-${idx}`,
      trackId,
      actionType: 'camera',
      label: card.title.slice(0, 14) || `卡片 ${idx + 1}`,
      startMs: cursor,
      durationMs: 1000,
      easing: 'easeInOutCubic',
      targetCellId: card.id,
      panX: pan.panX,
      panY: pan.panY,
      userScale: 1.35,
      tiltX: 26,
      tiltY: 0,
    })
    // 飞镜 1s + 停留 2.5s
    cursor += 3500
  })

  clips.push({
    id: `cam-${Date.now().toString(36)}-end`,
    trackId,
    actionType: 'camera',
    label: '全景收尾',
    startMs: cursor,
    durationMs: 1200,
    easing: 'easeOutExpo',
    targetCellId: 'overview',
    panX: 0,
    panY: 0,
    userScale: 0.62,
    tiltX: 34,
    tiltY: 0,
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

/**
 * 确定性帧级求值：扫描所有未隐藏镜头轨，一次性算出当前帧的：
 * 1) 三合一运镜（panX/panY/userScale/tiltX/tiltY，块宽 = 过渡时长）
 * 2) 卡片立起（stand）
 * 3) 进入 2D / 回到 3D 过渡进度（view2D）
 * 4) 单卡独立动效时间（cardTimes；未编排的卡片自动按全局时间循环）
 * 5) 多轨字幕
 */
export function evaluateDirectorFrameAt(
  timeline: DirectorTimelineData,
  timeMs: number,
  cardPanMap: Record<string, { panX: number; panY: number }> = {},
  deterministic = false,
): DirectorEvaluatedFrame {
  const fps = timeline.fps || 30
  const frame = msToFrame(timeMs, fps)
  const mutedTrackIds = new Set((timeline.tracks || []).filter((t) => t.muted).map((t) => t.id))
  const activeClips = timeline.cameraClips
    .filter((c) => !c.trackId || !mutedTrackIds.has(c.trackId))
    .sort((a, b) => a.startMs - b.startMs)

  const resolveClipPan = (clip: DirectorCameraClip): { panX: number; panY: number } => {
    if (clip.targetCellId && clip.targetCellId !== 'overview' && clip.targetCellId !== 'custom') {
      const mapped = cardPanMap[clip.targetCellId]
      if (mapped) return mapped
    }
    return { panX: clip.panX, panY: clip.panY }
  }

  // ---------- 1. 三合一运镜（camera）：块宽就是过渡时长，块后保持目标视角 ----------
  const camMoves = activeClips.filter((c) => getClipActionType(c) === 'camera')
  let panX = 0
  let panY = 0
  let userScale = 1.0
  let tiltX = 28
  let tiltY = 0
  let focusCellId: string | null = null
  let cameraTransition: DirectorCameraTransition | null = null

  if (camMoves.length > 0) {
    // 初始基准状态 = 默认全景视角（100% 缩放）
    let curState = {
      panX: 0,
      panY: 0,
      userScale: 1.0,
      tiltX: 28,
      tiltY: 0,
      focusCellId: null as string | null,
    }

    for (let i = 0; i < camMoves.length; i++) {
      const clip = camMoves[i]
      const targetPan = resolveClipPan(clip)
      const isCard = Boolean(
        clip.targetCellId && clip.targetCellId !== 'overview' && clip.targetCellId !== 'custom',
      )
      // 只要目标是具体卡片，始终传递 focusCellId，让 3D 工作台按当前视口尺寸/缩放/倾角/透视原点实时精准居中
      const targetFocus = isCard ? clip.targetCellId : null
      const targetState = {
        panX: targetPan.panX,
        panY: targetPan.panY,
        userScale: clip.userScale,
        tiltX: clip.tiltX,
        tiltY: clip.tiltY,
        focusCellId: targetFocus,
      }

      if (timeMs < clip.startMs) {
        // 还没到这个运镜块，保持上一状态（首段之前保持默认全景视角，不提前跳变）
        break
      }

      const endMs = clip.startMs + Math.max(0, clip.durationMs)
      if (i === 0 && clip.startMs === 0 && clip.targetCellId === 'overview') {
        // 位于 0ms 的全景开场块：直接以它为初始定格状态
        curState = targetState
        continue
      }

      if (timeMs >= endMs || clip.durationMs <= 0) {
        // 已经过渡完毕，停留在目标状态
        curState = targetState
      } else {
        // 正在本运镜块的过渡区间内：块宽即过渡时长
        const rawT = (timeMs - clip.startMs) / clip.durationMs
        const p = applyEasing(rawT, clip.easing)
        cameraTransition = {
          from: {
            cellId: curState.focusCellId,
            panX: curState.panX,
            panY: curState.panY,
            userScale: curState.userScale,
            tiltX: curState.tiltX,
            tiltY: curState.tiltY,
          },
          to: {
            cellId: targetState.focusCellId,
            panX: targetState.panX,
            panY: targetState.panY,
            userScale: targetState.userScale,
            tiltX: targetState.tiltX,
            tiltY: targetState.tiltY,
          },
          progress: p,
        }
        curState = {
          panX: lerp(curState.panX, targetState.panX, p),
          panY: lerp(curState.panY, targetState.panY, p),
          userScale: lerp(curState.userScale, targetState.userScale, p),
          tiltX: lerp(curState.tiltX, targetState.tiltX, p),
          tiltY: lerp(curState.tiltY, targetState.tiltY, p),
          focusCellId: null,
        }
        break
      }
    }

    panX = curState.panX
    panY = curState.panY
    userScale = curState.userScale
    tiltX = curState.tiltX
    tiltY = curState.tiltY
    focusCellId = curState.focusCellId
  }

  // ---------- 2. 卡片立起（stand）：命中块区间即立起，离开即放平 ----------
  let standCellId: string | null = null
  const standClips = activeClips.filter((c) => getClipActionType(c) === 'stand')
  for (const clip of standClips) {
    if (timeMs >= clip.startMs && timeMs < clip.startMs + clip.durationMs) {
      if (clip.targetCellId && clip.targetCellId !== 'overview' && clip.targetCellId !== 'custom') {
        standCellId = clip.targetCellId
      }
    }
  }
  // 兼容旧数据的 standCard 标记
  if (!standCellId) {
    for (const clip of camMoves) {
      if (clip.standCard && timeMs >= clip.startMs && timeMs < clip.startMs + clip.durationMs) {
        if (clip.targetCellId && clip.targetCellId !== 'overview' && clip.targetCellId !== 'custom') {
          standCellId = clip.targetCellId
        }
      }
    }
  }

  // ---------- 3. 进入 2D / 回到 3D（enter-2d / exit-2d）：块宽即展开/缩回过渡时长 ----------
  const view2D: DirectorView2DState = { cellId: null, progress: 0 }
  const modeClips = activeClips.filter((c) => {
    const t = getClipActionType(c)
    return t === 'enter-2d' || t === 'exit-2d'
  })
  for (const clip of modeClips) {
    if (timeMs < clip.startMs) break
    const type = getClipActionType(clip)
    const dur = Math.max(1, clip.durationMs)
    const rawT = Math.min(1, Math.max(0, (timeMs - clip.startMs) / dur))
    const p = applyEasing(rawT, clip.easing)
    if (type === 'enter-2d') {
      if (clip.targetCellId && clip.targetCellId !== 'overview' && clip.targetCellId !== 'custom') {
        view2D.cellId = clip.targetCellId
        view2D.progress = p
      }
    } else if (type === 'exit-2d') {
      if (view2D.cellId) {
        view2D.progress = 1 - p
        if (rawT >= 1) {
          view2D.cellId = null
          view2D.progress = 0
        }
      }
    }
  }

  // ---------- 4. 卡片动效（card-anim）：同时输出整卡时间 cardTimes 与独立子动效通道 cardAnimTimes ----------
  const cardTimes: Record<string, number> = {}
  const cardAnimTimes: Record<string, Record<string, number>> = {}
  const animClips = activeClips.filter((c) => getClipActionType(c) === 'card-anim')
  const byCard = new Map<string, DirectorCameraClip[]>()
  for (const clip of animClips) {
    const cid = clip.targetCellId
    if (!cid || cid === 'overview' || cid === 'custom') continue
    const list = byCard.get(cid) ?? []
    list.push(clip)
    byCard.set(cid, list)
  }

  const evalClipListSec = (list: DirectorCameraClip[]): number => {
    let sec = (list[0].animOffsetMs ?? 0) / 1000
    for (const clip of list) {
      const offsetSec = (clip.animOffsetMs ?? 0) / 1000
      const clipDurMs = Math.max(1, clip.durationMs)
      const sourceDurSec =
        typeof clip.animSourceDurationMs === 'number' && clip.animSourceDurationMs > 0
          ? clip.animSourceDurationMs / 1000
          : (clipDurMs / 1000) * (clip.animSpeed ?? 1)
      if (timeMs < clip.startMs) break
      const endMs = clip.startMs + clipDurMs
      if (timeMs < endMs) {
        const progress = Math.max(0, Math.min(1, (timeMs - clip.startMs) / clipDurMs))
        sec = offsetSec + progress * sourceDurSec
        break
      } else {
        sec = offsetSec + sourceDurSec
      }
    }
    return Math.max(0, sec)
  }

  for (const [cid, list] of byCard.entries()) {
    cardTimes[cid] = evalClipListSec(list)
    // 按子动效 key（animKey / label）分别计算独立通道时间
    const channelMap: Record<string, number> = {}
    const byKey = new Map<string, DirectorCameraClip[]>()
    for (const clip of list) {
      const k = (clip.animKey || '').trim() || (clip.label?.startsWith('完整动效') ? '*' : clip.label?.trim() || '*')
      const arr = byKey.get(k) ?? []
      arr.push(clip)
      byKey.set(k, arr)
    }
    for (const [k, kList] of byKey.entries()) {
      const sec = evalClipListSec(kList)
      channelMap[k] = sec
      // 同时以 label 写入别名，方便源码按 level 或 label 双向匹配
      const lbl = kList[0]?.label?.trim()
      if (lbl && lbl !== k && !lbl.startsWith('完整动效')) {
        channelMap[lbl] = sec
      }
    }
    cardAnimTimes[cid] = channelMap
  }

  // ---------- 5. 多轨字幕 ----------
  const activeSubs = timeline.subtitleClips.filter(
    (s) =>
      (!s.trackId || !mutedTrackIds.has(s.trackId)) &&
      timeMs >= s.startMs &&
      timeMs < s.startMs + s.durationMs,
  )

  return {
    frame,
    timeMs,
    panX,
    panY,
    userScale,
    tiltX,
    tiltY,
    standCellId,
    view2D,
    cardTimes,
    cardAnimTimes,
    aspectRatio: timeline.aspectRatio,
    subtitle: activeSubs.map((s) => s.text).filter(Boolean).join('\n'),
    subtitleStyle: timeline.subtitleStyle
      ? {
          posX: timeline.subtitleStyle.posX,
          posY: timeline.subtitleStyle.posY,
          fontSizePct: timeline.subtitleStyle.fontSizePct,
          color: timeline.subtitleStyle.color,
          outlineColor: timeline.subtitleStyle.outlineColor,
          outlineWidth: timeline.subtitleStyle.outlineWidth,
          bold: timeline.subtitleStyle.bold,
        }
      : undefined,
    showGrid: timeline.showGrid,
    focusCellId,
    cameraTransition,
    deterministic,
  }
}

export function formatTimecode(ms: number): string {
  const safe = Math.max(0, Math.floor(ms))
  const totalSec = Math.floor(safe / 1000)
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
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
  if (clip.durationMs - local < fadeOut && fadeOut > 0) {
    gain *= Math.max(0, (clip.durationMs - local) / fadeOut)
  }
  if (clip.track === 'bgm' && clip.ducking) {
    const hasVoice = voiceClips.some((v) => timeMs >= v.startMs && timeMs <= v.startMs + v.durationMs)
    if (hasVoice) gain *= 0.28
  }
  return gain
}
