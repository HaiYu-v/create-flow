import { z } from 'zod'
import type {
  DirectorAudioClip,
  DirectorAudioTrackKind,
  DirectorCameraClip,
  DirectorMotionActionType,
  DirectorSubtitleClip,
  DirectorSubtitleStyle,
  DirectorTimelineData,
  DirectorTrackDef,
  DirectorTrackKind,
  SchemaCardSummary,
} from '../../../src/types/directorTimeline'
import {
  findNextFreeStart,
  frameToMs,
  getClipActionType,
  getTimelineTotalDurationMs,
  msToFrame,
} from '../../../src/utils/directorTimeline'
import { extractArtifactId } from '../../storage/artifactStore'
import { piTool as tool, type PiToolDef as Tool } from '../piRuntime'

export interface DirectorTimelineTarget {
  nodeId: string
  nodeName: string
  getTimeline: () => DirectorTimelineData
  syncTimeline: (next: DirectorTimelineData) => void
  getCards: () => SchemaCardSummary[]
  getCardPanMap: () => Record<string, { panX: number; panY: number }>
}

export interface RegisterDirectorTimelineToolsOptions {
  /** 是否在入参中暴露可选的 toolName（供父/互联智能体选择连入的 3D 镜头编排节点） */
  allowTargetSelection?: boolean
  resolveTarget: (toolName?: string) => DirectorTimelineTarget | null
  onLog?: (msg: string) => void
}

const TRACK_KIND_LABELS: Record<DirectorTrackKind, string> = {
  camera: '镜头',
  effect: '动效',
  subtitle: '字幕',
  voice: '音效',
  bgm: 'BGM',
}

const DEFAULT_SUBTITLE_STYLE: DirectorSubtitleStyle = {
  posX: 50,
  posY: 88,
  fontSizePct: 4.5,
  color: '#ffffff',
  outlineColor: '#000000',
  outlineWidth: 2,
  bold: true,
}

function makeUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function normalizeAudioUrl(raw?: string): string {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('artifact://')) {
    const id = extractArtifactId(trimmed)
    if (id) return `/api/media/${encodeURIComponent(id)}`
  }
  return trimmed
}

function isTrackLocked(cur: DirectorTimelineData, trackId?: string): boolean {
  if (!trackId) return false
  return Boolean(cur.tracks.find((t) => t.id === trackId)?.locked)
}

function ensureTrack(
  cur: DirectorTimelineData,
  kind: DirectorTrackKind,
  preferredTrackId?: string,
): { ok: true; trackId: string; error?: undefined } | { ok: false; trackId?: undefined; error: string } {
  if (preferredTrackId) {
    const found = cur.tracks.find((t) => t.id === preferredTrackId)
    if (!found) {
      return { ok: false, error: `未找到轨道：${preferredTrackId}` }
    }
    if (found.kind !== kind) {
      return {
        ok: false,
        error: `轨道「${found.name}」类型为 ${found.kind}，与目标片段所需轨道类型 ${kind} 不匹配`,
      }
    }
    if (found.locked) {
      return { ok: false, error: `轨道「${found.name}」已锁定，请先解锁后再修改` }
    }
    return { ok: true, trackId: found.id }
  }
  const existing = cur.tracks.find((t) => t.kind === kind && !t.locked)
  if (existing) return { ok: true, trackId: existing.id }
  const count = cur.tracks.filter((t) => t.kind === kind).length
  const newTrk: DirectorTrackDef = {
    id: makeUid(`trk-${kind}`),
    kind,
    name: `${TRACK_KIND_LABELS[kind]} ${count + 1}`,
  }
  cur.tracks.push(newTrk)
  return { ok: true, trackId: newTrk.id }
}

function countClipsOnTrack(cur: DirectorTimelineData, trackId: string): number {
  return (
    cur.cameraClips.filter((c) => c.trackId === trackId).length +
    cur.subtitleClips.filter((c) => c.trackId === trackId).length +
    cur.audioClips.filter((c) => c.trackId === trackId).length
  )
}

export function registerDirectorTimelineTools(
  tools: Record<string, Tool>,
  opts: RegisterDirectorTimelineToolsOptions,
) {
  const withToolName = <T extends z.ZodRawShape>(shape: T) =>
    opts.allowTargetSelection
      ? z.object({
          toolName: z
            .string()
            .optional()
            .describe('可选：指定要操作的「3D 镜头编排」节点名称；仅连接 1 个时可省略'),
          ...shape,
        })
      : z.object(shape)

  const pickTarget = (input: { toolName?: string }) => {
    const target = opts.resolveTarget(input.toolName)
    if (!target) {
      return {
        ok: false as const,
        error: `未找到 3D 镜头编排节点${input.toolName ? `「${input.toolName}」` : ''}`,
      }
    }
    return { ok: true as const, target }
  }

  tools.get_director_state = tool({
    description:
      '查看「3D 镜头编排」当前的完整状态：画幅比例、帧率、网格与字幕样式、全部轨道列表（含静音/锁定/片段数）、已有镜头/动效/字幕/音频片段（按帧表示），以及所有可编排卡片和它们的子动效树。',
    inputSchema: withToolName({}),
    execute: async (input) => {
      const resolved = pickTarget(input as { toolName?: string })
      if (!resolved.ok) return { ok: false, error: resolved.error }
      const { target } = resolved
      const cur = target.getTimeline()
      const fps = cur.fps || 30
      const totalDurationMs = getTimelineTotalDurationMs(cur)
      const cardsInfo = target.getCards()
      return {
        ok: true,
        nodeName: target.nodeName,
        fps,
        aspectRatio: cur.aspectRatio,
        showGrid: cur.showGrid,
        subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(cur.subtitleStyle ?? {}) },
        totalDurationMs,
        totalDurationFrames: msToFrame(totalDurationMs, fps),
        tracks: cur.tracks.map((t, index) => ({
          index,
          id: t.id,
          kind: t.kind,
          name: t.name,
          muted: Boolean(t.muted),
          locked: Boolean(t.locked),
          clipCount: countClipsOnTrack(cur, t.id),
        })),
        cameraAndEffectClips: cur.cameraClips.map((c) => ({
          id: c.id,
          trackId: c.trackId,
          actionType: getClipActionType(c),
          label: c.label,
          targetCellId: c.targetCellId,
          animKey: c.animKey,
          startFrame: msToFrame(c.startMs, fps),
          durationFrames: msToFrame(c.durationMs, fps),
          panX: c.panX,
          panY: c.panY,
          tiltX: c.tiltX,
          tiltY: c.tiltY,
          userScale: c.userScale,
          easing: c.easing,
          ...(getClipActionType(c) === 'card-anim'
            ? {
                animOffsetFrames: msToFrame(c.animOffsetMs ?? 0, fps),
                animSourceDurationFrames: c.animSourceDurationMs
                  ? msToFrame(c.animSourceDurationMs, fps)
                  : undefined,
                animLoop: Boolean(c.animLoop),
              }
            : {}),
        })),
        subtitleClips: cur.subtitleClips.map((s) => ({
          id: s.id,
          trackId: s.trackId,
          text: s.text,
          startFrame: msToFrame(s.startMs, fps),
          durationFrames: msToFrame(s.durationMs, fps),
        })),
        audioClips: cur.audioClips.map((a) => ({
          id: a.id,
          trackId: a.trackId,
          track: a.track,
          label: a.label,
          url: a.url,
          startFrame: msToFrame(a.startMs, fps),
          durationFrames: msToFrame(a.durationMs, fps),
          volume: a.volume,
          fadeInMs: a.fadeInMs ?? 0,
          fadeOutMs: a.fadeOutMs ?? 0,
          ducking: Boolean(a.ducking),
        })),
        availableCards: cardsInfo.map((c) => ({
          id: c.id,
          title: c.title,
          kind: c.kind,
          chapterId: c.chapterId,
          chapterTitle: c.chapterTitle,
          position: c.position,
          durationFrames: msToFrame(c.durationMs, fps),
          subAnims: c.subAnims,
        })),
      }
    },
  })

  tools.manage_director_track = tool({
    description:
      '管理「3D 镜头编排」的轨道：新增(add)、重命名(rename)、静音/隐藏(mute)、锁定/解锁(lock)、调整顺序(reorder)、清空轨道片段(clear)或删除轨道(delete)。支持 5 种轨道类型：camera(镜头) / effect(动效) / subtitle(字幕) / voice(音效) / bgm(背景音乐)。',
    inputSchema: withToolName({
      action: z.enum(['add', 'rename', 'mute', 'lock', 'reorder', 'clear', 'delete']),
      kind: z
        .enum(['camera', 'effect', 'subtitle', 'voice', 'bgm'])
        .optional()
        .describe('action="add" 时必填，指定新增轨道类型'),
      trackId: z.string().optional().describe('rename / mute / lock / reorder / clear / delete 时必填'),
      name: z.string().optional().describe('轨道名称（add 可选，rename 必填）'),
      muted: z.boolean().optional().describe('action="mute" 时指定是否静音/隐藏；省略则取反'),
      locked: z.boolean().optional().describe('action="lock" 时指定是否锁定；省略则取反'),
      insertIndex: z.number().int().min(0).optional().describe('action="add" 时可选的插入位置（0-based）'),
      toIndex: z.number().int().min(0).optional().describe('action="reorder" 时目标下标（0-based）'),
      direction: z.enum(['up', 'down']).optional().describe('action="reorder" 时上移或下移一位（与 toIndex 二选一）'),
    }),
    execute: async (rawInput) => {
      const input = rawInput as {
        toolName?: string
        action: 'add' | 'rename' | 'mute' | 'lock' | 'reorder' | 'clear' | 'delete'
        kind?: DirectorTrackKind
        trackId?: string
        name?: string
        muted?: boolean
        locked?: boolean
        insertIndex?: number
        toIndex?: number
        direction?: 'up' | 'down'
      }
      const resolved = pickTarget(input)
      if (!resolved.ok) return { ok: false, error: resolved.error }
      const { target } = resolved
      const cur = target.getTimeline()

      if (input.action === 'add') {
        const kind: DirectorTrackKind = input.kind || 'effect'
        const count = cur.tracks.filter((t) => t.kind === kind).length
        const trk: DirectorTrackDef = {
          id: makeUid(`trk-${kind}`),
          kind,
          name: input.name?.trim() || `${TRACK_KIND_LABELS[kind]} ${count + 1}`,
        }
        if (typeof input.insertIndex === 'number') {
          const pos = Math.max(0, Math.min(cur.tracks.length, input.insertIndex))
          cur.tracks.splice(pos, 0, trk)
        } else {
          cur.tracks.push(trk)
        }
        target.syncTimeline(cur)
        opts.onLog?.(`[3D镜头编排] 新增轨道「${trk.name}」(${trk.kind})`)
        return { ok: true, track: trk, trackCount: cur.tracks.length }
      }

      const idx = cur.tracks.findIndex((t) => t.id === input.trackId)
      if (idx < 0) return { ok: false, error: `未找到轨道：${input.trackId ?? ''}` }
      const trk = cur.tracks[idx]!

      if (input.action === 'rename') {
        const nextName = input.name?.trim()
        if (!nextName) return { ok: false, error: '重命名轨道时 name 不能为空' }
        trk.name = nextName
      } else if (input.action === 'mute') {
        trk.muted = input.muted ?? !trk.muted
      } else if (input.action === 'lock') {
        trk.locked = input.locked ?? !trk.locked
      } else if (input.action === 'reorder') {
        let dest = idx
        if (typeof input.toIndex === 'number') {
          dest = Math.max(0, Math.min(cur.tracks.length - 1, input.toIndex))
        } else if (input.direction === 'up') {
          dest = Math.max(0, idx - 1)
        } else if (input.direction === 'down') {
          dest = Math.min(cur.tracks.length - 1, idx + 1)
        } else {
          return { ok: false, error: 'reorder 需提供 toIndex 或 direction("up" | "down")' }
        }
        if (dest !== idx) {
          const [moved] = cur.tracks.splice(idx, 1)
          cur.tracks.splice(dest, 0, moved!)
        }
      } else if (input.action === 'clear') {
        if (trk.locked) return { ok: false, error: `轨道「${trk.name}」已锁定，请先解锁后再清空` }
        const before = countClipsOnTrack(cur, trk.id)
        cur.cameraClips = cur.cameraClips.filter((c) => c.trackId !== trk.id)
        cur.subtitleClips = cur.subtitleClips.filter((c) => c.trackId !== trk.id)
        cur.audioClips = cur.audioClips.filter((c) => c.trackId !== trk.id)
        target.syncTimeline(cur)
        opts.onLog?.(`[3D镜头编排] 已清空轨道「${trk.name}」（移除 ${before} 个片段）`)
        return { ok: true, trackId: trk.id, clearedCount: before }
      } else if (input.action === 'delete') {
        if (trk.locked) return { ok: false, error: `轨道「${trk.name}」已锁定，请先解锁后再删除` }
        if (cur.tracks.length <= 1) return { ok: false, error: '至少保留一条轨道' }
        const [removed] = cur.tracks.splice(idx, 1)
        cur.cameraClips = cur.cameraClips.filter((c) => c.trackId !== removed!.id)
        cur.subtitleClips = cur.subtitleClips.filter((c) => c.trackId !== removed!.id)
        cur.audioClips = cur.audioClips.filter((c) => c.trackId !== removed!.id)
      }

      target.syncTimeline(cur)
      opts.onLog?.(`[3D镜头编排] 轨道操作 ${input.action} 完成（${trk.name}）`)
      return {
        ok: true,
        tracks: cur.tracks.map((t, i) => ({
          index: i,
          id: t.id,
          kind: t.kind,
          name: t.name,
          muted: Boolean(t.muted),
          locked: Boolean(t.locked),
        })),
      }
    },
  })

  tools.upsert_director_clip = tool({
    description:
      '新增或更新一个镜头、动效、字幕或音频片段（按帧编排，自动防同轨重叠）。镜头块(camera)放 camera 轨，动效块(stand/enter-2d/exit-2d/card-anim)放 effect 轨，字幕放 subtitle 轨，配音/音效放 voice 轨，背景音乐放 bgm 轨。传入已有 id 时仅更新指定字段并保留其余属性。',
    inputSchema: withToolName({
      id: z.string().optional().describe('传已有片段 ID 为更新（支持增量修改），不传为新增'),
      clipKind: z
        .enum(['motion', 'subtitle', 'audio'])
        .default('motion')
        .describe('motion=镜头或动效块；subtitle=字幕块；audio=配音/音效/BGM 音频块'),
      trackId: z.string().optional().describe('目标轨道 ID，不传自动匹配对应类型的第一条未锁定轨道'),
      actionType: z
        .enum(['camera', 'stand', 'enter-2d', 'exit-2d', 'card-anim'])
        .optional()
        .describe('clipKind="motion" 时有效：camera=运镜，stand=立起，enter-2d=进2D，exit-2d=回3D，card-anim=卡片内部动效'),
      targetCellId: z.string().optional().describe('目标卡片 ID，"overview" 全景 或 "custom" 自定义坐标'),
      animKey: z.string().optional().describe('actionType="card-anim" 时：子动效 level（如 "4.1"）或名称，填 "*" 表示整卡完整动效'),
      label: z.string().optional().describe('片段显示名称或字幕内容'),
      startFrame: z.number().int().min(0).optional().describe('起始帧（0-based；新增时必填，更新时省略则保持原位置）'),
      durationFrames: z.number().int().min(1).optional().describe('持续帧数（新增时必填，更新时省略则保持原时长）'),
      panX: z.number().optional().describe('camera 水平偏移（targetCellId="custom" 或微调视角时使用）'),
      panY: z.number().optional().describe('camera 垂直偏移（targetCellId="custom" 或微调视角时使用）'),
      tiltX: z.number().min(0).max(50).optional().describe('camera 俯仰倾角 0~50°'),
      tiltY: z.number().min(-45).max(45).optional().describe('camera 水平偏航角 -45~45°'),
      userScale: z.number().min(0.1).max(3).optional().describe('camera 缩放 0.1~3.0'),
      easing: z.enum(['easeInOutCubic', 'easeOutExpo', 'easeInOutQuart', 'linear']).optional(),
      animOffsetFrames: z.number().int().min(0).optional().describe('card-anim 起始偏移帧'),
      animSourceDurationFrames: z.number().int().min(1).optional().describe('card-anim 原始动效帧数，用于拉长变慢'),
      animLoop: z.boolean().optional().describe('card-anim 是否在片段内循环播放（默认 false，播完定格）'),
      audioTrack: z.enum(['voice', 'bgm']).optional().describe('clipKind="audio" 时指定 voice(配音/音效) 或 bgm(背景音乐)'),
      url: z.string().optional().describe('clipKind="audio" 时的音频 URL 或 artifact:// 文件句柄'),
      volume: z.number().min(0).max(2).optional().describe('clipKind="audio" 时的音量 0~2（voice 默认 1，bgm 默认 0.35）'),
      fadeInMs: z.number().min(0).max(10000).optional().describe('clipKind="audio" 时的淡入时长(ms)'),
      fadeOutMs: z.number().min(0).max(10000).optional().describe('clipKind="audio" 时的淡出时长(ms)'),
      ducking: z.boolean().optional().describe('bgm 轨是否开启人声自动闪避（默认 true）'),
    }),
    execute: async (rawInput) => {
      const input = rawInput as {
        toolName?: string
        id?: string
        clipKind: 'motion' | 'subtitle' | 'audio'
        trackId?: string
        actionType?: DirectorMotionActionType
        targetCellId?: string
        animKey?: string
        label?: string
        startFrame?: number
        durationFrames?: number
        panX?: number
        panY?: number
        tiltX?: number
        tiltY?: number
        userScale?: number
        easing?: 'easeInOutCubic' | 'easeOutExpo' | 'easeInOutQuart' | 'linear'
        animOffsetFrames?: number
        animSourceDurationFrames?: number
        animLoop?: boolean
        audioTrack?: DirectorAudioTrackKind
        url?: string
        volume?: number
        fadeInMs?: number
        fadeOutMs?: number
        ducking?: boolean
      }
      const resolved = pickTarget(input)
      if (!resolved.ok) return { ok: false, error: resolved.error }
      const { target } = resolved
      const cur = target.getTimeline()
      const fps = cur.fps || 30
      const cardsInfo = target.getCards()
      const panMap = target.getCardPanMap()

      // --- Subtitle clip ---
      if (input.clipKind === 'subtitle') {
        const existingIdx = input.id ? cur.subtitleClips.findIndex((c) => c.id === input.id) : -1
        const existing = existingIdx >= 0 ? cur.subtitleClips[existingIdx]! : null
        if (existing && isTrackLocked(cur, existing.trackId)) {
          return { ok: false, error: '该片段所在轨道已锁定，无法修改' }
        }
        const trkRes = ensureTrack(cur, 'subtitle', input.trackId ?? existing?.trackId)
        if (!trkRes.ok) return { ok: false, error: trkRes.error }
        const id = existing?.id ?? input.id ?? makeUid('sub')
        const durationMs =
          input.durationFrames !== undefined
            ? frameToMs(input.durationFrames, fps)
            : existing?.durationMs ?? frameToMs(fps * 3, fps)
        const desiredStartMs =
          input.startFrame !== undefined
            ? frameToMs(input.startFrame, fps)
            : existing?.startMs ?? 0
        const others = cur.subtitleClips.filter((c) => c.id !== id && c.trackId === trkRes.trackId)
        const startMs = findNextFreeStart(others, desiredStartMs, durationMs, fps)
        const clip: DirectorSubtitleClip = {
          id,
          trackId: trkRes.trackId,
          text: input.label !== undefined ? input.label.trim() || '字幕' : existing?.text || '字幕',
          startMs,
          durationMs,
        }
        if (existingIdx >= 0) cur.subtitleClips[existingIdx] = clip
        else cur.subtitleClips.push(clip)
        target.syncTimeline(cur)
        return {
          ok: true,
          id: clip.id,
          trackId: clip.trackId,
          startFrame: msToFrame(startMs, fps),
          durationFrames: msToFrame(durationMs, fps),
        }
      }

      // --- Audio clip (voice / bgm) ---
      if (input.clipKind === 'audio') {
        const existingIdx = input.id ? cur.audioClips.findIndex((c) => c.id === input.id) : -1
        const existing = existingIdx >= 0 ? cur.audioClips[existingIdx]! : null
        if (existing && isTrackLocked(cur, existing.trackId)) {
          return { ok: false, error: '该音频片段所在轨道已锁定，无法修改' }
        }
        const inferredFromTrack = input.trackId
          ? cur.tracks.find((t) => t.id === input.trackId)?.kind
          : undefined
        const audioTrack: DirectorAudioTrackKind =
          input.audioTrack ??
          (inferredFromTrack === 'bgm' || inferredFromTrack === 'voice' ? inferredFromTrack : undefined) ??
          existing?.track ??
          'voice'
        const trkRes = ensureTrack(cur, audioTrack, input.trackId ?? existing?.trackId)
        if (!trkRes.ok) return { ok: false, error: trkRes.error }
        const id = existing?.id ?? input.id ?? makeUid('aud')
        const durationMs =
          input.durationFrames !== undefined
            ? frameToMs(input.durationFrames, fps)
            : existing?.durationMs ?? frameToMs(fps * 4, fps)
        const desiredStartMs =
          input.startFrame !== undefined
            ? frameToMs(input.startFrame, fps)
            : existing?.startMs ?? 0
        const others = cur.audioClips.filter((c) => c.id !== id && c.trackId === trkRes.trackId)
        const startMs = findNextFreeStart(others, desiredStartMs, durationMs, fps)
        const clip: DirectorAudioClip = {
          id,
          trackId: trkRes.trackId,
          track: audioTrack,
          label:
            input.label !== undefined
              ? input.label.trim() || (audioTrack === 'bgm' ? '背景音乐' : '配音/音效')
              : existing?.label || (audioTrack === 'bgm' ? '背景音乐' : '配音/音效'),
          url: input.url !== undefined ? normalizeAudioUrl(input.url) : existing?.url || '',
          startMs,
          durationMs,
          volume: input.volume ?? existing?.volume ?? (audioTrack === 'bgm' ? 0.35 : 1),
          fadeInMs: input.fadeInMs ?? existing?.fadeInMs ?? (audioTrack === 'bgm' ? 800 : 0),
          fadeOutMs: input.fadeOutMs ?? existing?.fadeOutMs ?? (audioTrack === 'bgm' ? 1000 : 0),
          ducking: input.ducking ?? existing?.ducking ?? (audioTrack === 'bgm'),
        }
        if (existingIdx >= 0) cur.audioClips[existingIdx] = clip
        else cur.audioClips.push(clip)
        target.syncTimeline(cur)
        return {
          ok: true,
          id: clip.id,
          trackId: clip.trackId,
          audioTrack,
          startFrame: msToFrame(startMs, fps),
          durationFrames: msToFrame(durationMs, fps),
        }
      }

      // --- Motion clip (camera / effect) ---
      const existingIdx = input.id ? cur.cameraClips.findIndex((c) => c.id === input.id) : -1
      const existing = existingIdx >= 0 ? cur.cameraClips[existingIdx]! : null
      if (existing && isTrackLocked(cur, existing.trackId)) {
        return { ok: false, error: '该片段所在轨道已锁定，无法修改' }
      }
      const actionType: DirectorMotionActionType =
        input.actionType ?? (existing ? getClipActionType(existing) : 'camera')
      const trkKind: DirectorTrackKind = actionType === 'camera' ? 'camera' : 'effect'
      const preferredTrackId =
        input.trackId ??
        (existing && cur.tracks.find((t) => t.id === existing.trackId)?.kind === trkKind
          ? existing.trackId
          : undefined)
      const trkRes = ensureTrack(cur, trkKind, preferredTrackId)
      if (!trkRes.ok) return { ok: false, error: trkRes.error }

      const id = existing?.id ?? input.id ?? makeUid(actionType === 'camera' ? 'cam' : 'fx')
      const durationMs =
        input.durationFrames !== undefined
          ? frameToMs(input.durationFrames, fps)
          : existing?.durationMs ?? frameToMs(actionType === 'stand' || actionType === 'card-anim' ? fps * 3 : fps, fps)
      const desiredStartMs =
        input.startFrame !== undefined
          ? frameToMs(input.startFrame, fps)
          : existing?.startMs ?? 0
      const others = cur.cameraClips.filter((c) => c.id !== id && c.trackId === trkRes.trackId)
      const startMs = findNextFreeStart(others, desiredStartMs, durationMs, fps)
      const cellId =
        input.targetCellId ??
        existing?.targetCellId ??
        (actionType === 'exit-2d' ? 'overview' : cardsInfo[0]?.id || 'overview')
      const pan =
        cellId !== 'overview' && cellId !== 'custom'
          ? panMap[cellId] ?? { panX: existing?.panX ?? 0, panY: existing?.panY ?? 0 }
          : { panX: existing?.panX ?? 0, panY: existing?.panY ?? 0 }

      const clip: DirectorCameraClip = {
        id,
        trackId: trkRes.trackId,
        actionType,
        label:
          input.label !== undefined
            ? input.label.trim() || (actionType === 'camera' ? '移到居中' : actionType)
            : existing?.label || (actionType === 'camera' ? '移到居中' : actionType),
        startMs,
        durationMs,
        easing: input.easing ?? existing?.easing ?? 'easeInOutCubic',
        targetCellId: cellId,
        panX: input.panX ?? pan.panX,
        panY: input.panY ?? pan.panY,
        userScale: input.userScale ?? existing?.userScale ?? (cellId === 'overview' ? 0.68 : 1.35),
        tiltX: input.tiltX ?? existing?.tiltX ?? (cellId === 'overview' ? 32 : 26),
        tiltY: input.tiltY ?? existing?.tiltY ?? 0,
        animKey: actionType === 'card-anim' ? input.animKey ?? existing?.animKey ?? '*' : undefined,
        animSourceDurationMs:
          actionType === 'card-anim'
            ? input.animSourceDurationFrames !== undefined
              ? frameToMs(input.animSourceDurationFrames, fps)
              : existing?.animSourceDurationMs ?? durationMs
            : undefined,
        animOffsetMs:
          actionType === 'card-anim'
            ? input.animOffsetFrames !== undefined
              ? frameToMs(input.animOffsetFrames, fps)
              : existing?.animOffsetMs ?? 0
            : 0,
        animLoop: actionType === 'card-anim' ? input.animLoop ?? existing?.animLoop ?? false : undefined,
        animSpeed: 1,
      }
      if (existingIdx >= 0) cur.cameraClips[existingIdx] = clip
      else cur.cameraClips.push(clip)
      target.syncTimeline(cur)
      return {
        ok: true,
        id: clip.id,
        trackId: clip.trackId,
        actionType,
        startFrame: msToFrame(startMs, fps),
        durationFrames: msToFrame(durationMs, fps),
      }
    },
  })

  tools.set_director_timeline = tool({
    description:
      '一键批量编排时间轴的镜头轨、动效轨、字幕轨与音频轨片段（按帧编排；传某类数组会替换该类片段，不传则保留原有该类片段；若存在并行重叠动效，会自动分配多条动效轨防重叠）。',
    inputSchema: withToolName({
      cameraMoves: z
        .array(
          z.object({
            label: z.string(),
            targetCellId: z.string().describe('"overview" 全景、"custom" 自定义坐标或具体卡片 ID'),
            trackId: z.string().optional().describe('可选：指定镜头轨 ID'),
            startFrame: z.number().int().min(0),
            durationFrames: z.number().int().min(1),
            panX: z.number().optional(),
            panY: z.number().optional(),
            tiltX: z.number().min(0).max(50).optional(),
            tiltY: z.number().min(-45).max(45).optional(),
            userScale: z.number().min(0.1).max(3).optional(),
            easing: z.enum(['easeInOutCubic', 'easeOutExpo', 'easeInOutQuart', 'linear']).optional(),
          }),
        )
        .optional(),
      effects: z
        .array(
          z.object({
            actionType: z.enum(['stand', 'enter-2d', 'exit-2d', 'card-anim']),
            label: z.string(),
            targetCellId: z.string(),
            trackId: z.string().optional().describe('可选：指定动效轨 ID，不传则自动按时间防重叠分配'),
            animKey: z.string().optional().describe('card-anim 对应子动效 level/名称，或 "*" 整卡'),
            startFrame: z.number().int().min(0),
            durationFrames: z.number().int().min(1),
            animOffsetFrames: z.number().int().min(0).optional(),
            animSourceDurationFrames: z.number().int().min(1).optional(),
            animLoop: z.boolean().optional(),
          }),
        )
        .optional(),
      subtitles: z
        .array(
          z.object({
            text: z.string(),
            trackId: z.string().optional(),
            startFrame: z.number().int().min(0),
            durationFrames: z.number().int().min(1),
          }),
        )
        .optional(),
      audioClips: z
        .array(
          z.object({
            track: z.enum(['voice', 'bgm']),
            label: z.string(),
            url: z.string().describe('音频 URL 或 artifact:// 句柄'),
            trackId: z.string().optional(),
            startFrame: z.number().int().min(0),
            durationFrames: z.number().int().min(1),
            volume: z.number().min(0).max(2).optional(),
            fadeInMs: z.number().min(0).max(10000).optional(),
            fadeOutMs: z.number().min(0).max(10000).optional(),
            ducking: z.boolean().optional(),
          }),
        )
        .optional(),
    }),
    execute: async (rawInput) => {
      const input = rawInput as {
        toolName?: string
        cameraMoves?: Array<{
          label: string
          targetCellId: string
          trackId?: string
          startFrame: number
          durationFrames: number
          panX?: number
          panY?: number
          tiltX?: number
          tiltY?: number
          userScale?: number
          easing?: 'easeInOutCubic' | 'easeOutExpo' | 'easeInOutQuart' | 'linear'
        }>
        effects?: Array<{
          actionType: 'stand' | 'enter-2d' | 'exit-2d' | 'card-anim'
          label: string
          targetCellId: string
          trackId?: string
          animKey?: string
          startFrame: number
          durationFrames: number
          animOffsetFrames?: number
          animSourceDurationFrames?: number
          animLoop?: boolean
        }>
        subtitles?: Array<{
          text: string
          trackId?: string
          startFrame: number
          durationFrames: number
        }>
        audioClips?: Array<{
          track: DirectorAudioTrackKind
          label: string
          url: string
          trackId?: string
          startFrame: number
          durationFrames: number
          volume?: number
          fadeInMs?: number
          fadeOutMs?: number
          ducking?: boolean
        }>
      }
      const resolved = pickTarget(input)
      if (!resolved.ok) return { ok: false, error: resolved.error }
      const { target } = resolved
      const cur = target.getTimeline()
      const fps = cur.fps || 30
      const panMap = target.getCardPanMap()
      const nextClips: DirectorCameraClip[] = []

      if (Array.isArray(input.cameraMoves)) {
        const defaultCamRes = ensureTrack(cur, 'camera')
        if (!defaultCamRes.ok) return { ok: false, error: defaultCamRes.error }
        const placedByTrack = new Map<string, DirectorCameraClip[]>()
        for (const m of input.cameraMoves) {
          const trkRes = m.trackId ? ensureTrack(cur, 'camera', m.trackId) : defaultCamRes
          const trkId = trkRes.ok ? trkRes.trackId : defaultCamRes.trackId
          const placed = placedByTrack.get(trkId) ?? []
          const durationMs = frameToMs(m.durationFrames, fps)
          const startMs = findNextFreeStart(placed, frameToMs(m.startFrame, fps), durationMs, fps)
          const pan =
            m.targetCellId !== 'overview' && m.targetCellId !== 'custom'
              ? panMap[m.targetCellId] ?? { panX: 0, panY: 0 }
              : { panX: 0, panY: 0 }
          const clip: DirectorCameraClip = {
            id: makeUid('cam'),
            trackId: trkId,
            actionType: 'camera',
            label: m.label,
            startMs,
            durationMs,
            easing: m.easing || 'easeInOutCubic',
            targetCellId: m.targetCellId,
            panX: m.panX ?? pan.panX,
            panY: m.panY ?? pan.panY,
            userScale: m.userScale ?? (m.targetCellId === 'overview' ? 0.68 : 1.35),
            tiltX: m.tiltX ?? (m.targetCellId === 'overview' ? 32 : 26),
            tiltY: m.tiltY ?? 0,
          }
          placed.push(clip)
          placedByTrack.set(trkId, placed)
          nextClips.push(clip)
        }
      } else {
        nextClips.push(...cur.cameraClips.filter((c) => getClipActionType(c) === 'camera'))
      }

      if (Array.isArray(input.effects)) {
        const fxTrackBins: Array<{ trackId: string; clips: DirectorCameraClip[] }> = []
        const existingFxTracks = cur.tracks.filter((t) => t.kind === 'effect' && !t.locked)
        if (existingFxTracks.length > 0) {
          for (const t of existingFxTracks) fxTrackBins.push({ trackId: t.id, clips: [] })
        } else {
          const fxRes = ensureTrack(cur, 'effect')
          if (!fxRes.ok) return { ok: false, error: fxRes.error }
          fxTrackBins.push({ trackId: fxRes.trackId, clips: [] })
        }

        const sortedFx = [...input.effects].sort((a, b) => a.startFrame - b.startFrame)
        for (const fx of sortedFx) {
          const startMs = frameToMs(fx.startFrame, fps)
          const durationMs = frameToMs(fx.durationFrames, fps)
          let chosen = fx.trackId
            ? fxTrackBins.find(
                (bin) =>
                  bin.trackId === fx.trackId &&
                  bin.clips.every((o) => startMs + durationMs <= o.startMs || startMs >= o.startMs + o.durationMs),
              )
            : undefined
          if (!chosen) {
            chosen = fxTrackBins.find((bin) =>
              bin.clips.every((o) => startMs + durationMs <= o.startMs || startMs >= o.startMs + o.durationMs),
            )
          }
          if (!chosen) {
            const newId = makeUid('trk-effect')
            cur.tracks.push({
              id: newId,
              kind: 'effect',
              name: `动效 ${cur.tracks.filter((t) => t.kind === 'effect').length + 1}`,
            })
            chosen = { trackId: newId, clips: [] }
            fxTrackBins.push(chosen)
          }
          const clip: DirectorCameraClip = {
            id: makeUid('fx'),
            trackId: chosen.trackId,
            actionType: fx.actionType,
            label: fx.label,
            startMs,
            durationMs,
            easing: 'easeInOutCubic',
            targetCellId: fx.targetCellId,
            panX: 0,
            panY: 0,
            userScale: 1,
            tiltX: 28,
            tiltY: 0,
            animKey: fx.actionType === 'card-anim' ? fx.animKey || '*' : undefined,
            animSourceDurationMs:
              fx.actionType === 'card-anim'
                ? frameToMs(fx.animSourceDurationFrames ?? fx.durationFrames, fps)
                : undefined,
            animOffsetMs: fx.actionType === 'card-anim' ? frameToMs(fx.animOffsetFrames ?? 0, fps) : 0,
            animLoop: fx.actionType === 'card-anim' ? Boolean(fx.animLoop) : undefined,
            animSpeed: 1,
          }
          chosen.clips.push(clip)
          nextClips.push(clip)
        }
      } else {
        nextClips.push(...cur.cameraClips.filter((c) => getClipActionType(c) !== 'camera'))
      }

      cur.cameraClips = nextClips

      if (Array.isArray(input.subtitles)) {
        const defaultSubRes = ensureTrack(cur, 'subtitle')
        if (!defaultSubRes.ok) return { ok: false, error: defaultSubRes.error }
        const placedByTrack = new Map<string, DirectorSubtitleClip[]>()
        const nextSubs: DirectorSubtitleClip[] = []
        for (const s of input.subtitles) {
          const trkRes = s.trackId ? ensureTrack(cur, 'subtitle', s.trackId) : defaultSubRes
          const trkId = trkRes.ok ? trkRes.trackId : defaultSubRes.trackId
          const placed = placedByTrack.get(trkId) ?? []
          const durationMs = frameToMs(s.durationFrames, fps)
          const startMs = findNextFreeStart(placed, frameToMs(s.startFrame, fps), durationMs, fps)
          const clip: DirectorSubtitleClip = {
            id: makeUid('sub'),
            trackId: trkId,
            text: s.text,
            startMs,
            durationMs,
          }
          placed.push(clip)
          placedByTrack.set(trkId, placed)
          nextSubs.push(clip)
        }
        cur.subtitleClips = nextSubs
      }

      if (Array.isArray(input.audioClips)) {
        const placedByTrack = new Map<string, DirectorAudioClip[]>()
        const nextAudio: DirectorAudioClip[] = []
        for (const a of input.audioClips) {
          const trkRes = ensureTrack(cur, a.track, a.trackId)
          if (!trkRes.ok) return { ok: false, error: trkRes.error }
          const placed = placedByTrack.get(trkRes.trackId) ?? []
          const durationMs = frameToMs(a.durationFrames, fps)
          const startMs = findNextFreeStart(placed, frameToMs(a.startFrame, fps), durationMs, fps)
          const clip: DirectorAudioClip = {
            id: makeUid('aud'),
            trackId: trkRes.trackId,
            track: a.track,
            label: a.label,
            url: normalizeAudioUrl(a.url),
            startMs,
            durationMs,
            volume: a.volume ?? (a.track === 'bgm' ? 0.35 : 1),
            fadeInMs: a.fadeInMs ?? (a.track === 'bgm' ? 800 : 0),
            fadeOutMs: a.fadeOutMs ?? (a.track === 'bgm' ? 1000 : 0),
            ducking: a.ducking ?? (a.track === 'bgm'),
          }
          placed.push(clip)
          placedByTrack.set(trkRes.trackId, placed)
          nextAudio.push(clip)
        }
        cur.audioClips = nextAudio
      }

      target.syncTimeline(cur)
      opts.onLog?.(
        `[3D镜头编排] 批量编排完成：${cur.tracks.length} 条轨道，${cur.cameraClips.length} 个镜头/动效，${cur.subtitleClips.length} 条字幕，${cur.audioClips.length} 段音频`,
      )
      return {
        ok: true,
        trackCount: cur.tracks.length,
        motionClipCount: cur.cameraClips.length,
        subtitleCount: cur.subtitleClips.length,
        audioCount: cur.audioClips.length,
        totalDurationFrames: msToFrame(getTimelineTotalDurationMs(cur), fps),
      }
    },
  })

  tools.delete_director_clip = tool({
    description: '按 ID 删除一个或多个镜头、动效、字幕或音频片段（已锁定轨道上的片段会被保护跳过）。',
    inputSchema: withToolName({
      clipId: z.string().optional().describe('要删除的单个片段 ID'),
      clipIds: z.array(z.string()).optional().describe('要批量删除的片段 ID 列表'),
    }),
    execute: async (rawInput) => {
      const input = rawInput as { toolName?: string; clipId?: string; clipIds?: string[] }
      const resolved = pickTarget(input)
      if (!resolved.ok) return { ok: false, error: resolved.error }
      const { target } = resolved
      const cur = target.getTimeline()

      const ids = new Set<string>()
      if (input.clipId?.trim()) ids.add(input.clipId.trim())
      for (const id of input.clipIds ?? []) {
        if (id.trim()) ids.add(id.trim())
      }
      if (ids.size === 0) return { ok: false, error: '请提供 clipId 或 clipIds' }

      const deleted: string[] = []
      const lockedSkipped: string[] = []

      const filterList = <T extends { id: string; trackId?: string }>(list: T[]): T[] =>
        list.filter((c) => {
          if (!ids.has(c.id)) return true
          if (isTrackLocked(cur, c.trackId)) {
            lockedSkipped.push(c.id)
            return true
          }
          deleted.push(c.id)
          return false
        })

      cur.cameraClips = filterList(cur.cameraClips)
      cur.subtitleClips = filterList(cur.subtitleClips)
      cur.audioClips = filterList(cur.audioClips)

      if (deleted.length === 0) {
        return {
          ok: false,
          error:
            lockedSkipped.length > 0
              ? `指定片段位于已锁定轨道，无法删除：${lockedSkipped.join(', ')}`
              : `未找到指定片段：${Array.from(ids).join(', ')}`,
        }
      }
      target.syncTimeline(cur)
      return {
        ok: true,
        deletedIds: deleted,
        ...(lockedSkipped.length > 0 ? { lockedSkipped } : {}),
      }
    },
  })

  tools.update_director_settings = tool({
    description:
      '修改「3D 镜头编排」的全局设置（画幅比例 aspectRatio、帧率 fps、是否显示地面网格 showGrid、字幕样式 subtitleStyle），或一键清空未锁定轨道上的全部片段(clearAll=true)。',
    inputSchema: withToolName({
      aspectRatio: z.enum(['16:9', '4:3', '3:4', '9:16']).optional().describe('输出画幅比例'),
      fps: z.number().int().min(15).max(60).optional().describe('帧率（常用 30 或 60）'),
      showGrid: z.boolean().optional().describe('是否显示 3D 地面网格'),
      subtitleStyle: z
        .object({
          posX: z.number().min(0).max(100).optional(),
          posY: z.number().min(0).max(100).optional(),
          fontSizePct: z.number().min(1).max(15).optional(),
          color: z.string().optional(),
          outlineColor: z.string().optional(),
          outlineWidth: z.number().min(0).max(10).optional(),
          bold: z.boolean().optional(),
        })
        .optional()
        .describe('字幕全局样式配置'),
      clearAll: z.boolean().optional().describe('设为 true 时清空所有未锁定轨道上的全部镜头、动效、字幕与音频片段'),
    }),
    execute: async (rawInput) => {
      const input = rawInput as {
        toolName?: string
        aspectRatio?: '16:9' | '4:3' | '3:4' | '9:16'
        fps?: number
        showGrid?: boolean
        subtitleStyle?: Partial<DirectorSubtitleStyle>
        clearAll?: boolean
      }
      const resolved = pickTarget(input)
      if (!resolved.ok) return { ok: false, error: resolved.error }
      const { target } = resolved
      const cur = target.getTimeline()

      if (input.aspectRatio) cur.aspectRatio = input.aspectRatio
      if (typeof input.fps === 'number') cur.fps = Math.max(15, Math.min(60, Math.round(input.fps)))
      if (typeof input.showGrid === 'boolean') cur.showGrid = input.showGrid
      if (input.subtitleStyle) {
        cur.subtitleStyle = {
          ...DEFAULT_SUBTITLE_STYLE,
          ...(cur.subtitleStyle ?? {}),
          ...input.subtitleStyle,
        }
      }
      if (input.clearAll) {
        cur.cameraClips = cur.cameraClips.filter((c) => isTrackLocked(cur, c.trackId))
        cur.subtitleClips = cur.subtitleClips.filter((c) => isTrackLocked(cur, c.trackId))
        cur.audioClips = cur.audioClips.filter((c) => isTrackLocked(cur, c.trackId))
      }

      target.syncTimeline(cur)
      opts.onLog?.(`[3D镜头编排] 已更新编排设置（${cur.aspectRatio} · ${cur.fps}fps${input.clearAll ? ' · 已清空片段' : ''}）`)
      return {
        ok: true,
        aspectRatio: cur.aspectRatio,
        fps: cur.fps,
        showGrid: cur.showGrid,
        subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(cur.subtitleStyle ?? {}) },
        ...(input.clearAll
          ? {
              remainingClips:
                cur.cameraClips.length + cur.subtitleClips.length + cur.audioClips.length,
            }
          : {}),
      }
    },
  })
}
