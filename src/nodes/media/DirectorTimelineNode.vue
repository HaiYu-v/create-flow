<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  GripVertical,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Volume2,
  VolumeX,
  Wand2,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import { cleanBaseUrl } from '@/services/http'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type {
  DirectorAspectRatio,
  DirectorAudioClip,
  DirectorCameraClip,
  DirectorEasing,
  DirectorMotionActionType,
  DirectorSubtitleClip,
  DirectorTimelineData,
  DirectorTrackDef,
  DirectorTrackKind,
} from '@/types/directorTimeline'
import type { GraphNodeData } from '@/types/graph'
import {
  autoGenerateCameraTrack,
  clampDurationNoOverlap,
  evaluateDirectorFrameAt,
  extractSchemaCards,
  findNextFreeStart,
  formatTimecode,
  frameToMs,
  getAudioGainAt,
  getClipActionType,
  getTimelineTotalDurationMs,
  msToFrame,
  parseDirectorTimeline,
  resolveNonOverlappingStart,
  snapMsToFrame,
} from '@/utils/directorTimeline'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const toast = useToastStore()

const workspaceRef = ref<HTMLElement | null>(null)
const iframeRef = ref<HTMLIFrameElement | null>(null)

const timeline = ref<DirectorTimelineData>(parseDirectorTimeline(props.data.widgets?.timelineJson))
const currentTimeMs = ref(0)
const isPlaying = ref(false)
const isFullscreen = ref(false)
const iframeReady = ref(false)
const exporting = ref(false)
const exportProgress = ref('')
const pxPerSec = ref(64)

type SelectionKind = 'camera' | 'subtitle' | 'audio'
const selectedClip = ref<{ kind: SelectionKind; id: string } | null>(null)
const draggingTrackId = ref('')

function startTrackRowDrag(e: PointerEvent, trackId: string) {
  if (e.button !== 0) return
  // 点在轨头内的按钮/菜单触发器上时不启动轨道排序
  const target = e.target as HTMLElement | null
  if (target?.closest('button')) return
  e.preventDefault()
  e.stopPropagation()
  draggingTrackId.value = trackId

  const onMove = (ev: PointerEvent) => {
    const els = document.elementsFromPoint(ev.clientX, ev.clientY)
    let overTrackId = ''
    for (const el of els) {
      const rowEl = (el as HTMLElement).closest?.('[data-track-row-id]') as HTMLElement | null
      if (rowEl?.dataset.trackRowId) {
        overTrackId = rowEl.dataset.trackRowId
        break
      }
    }
    if (!overTrackId || overTrackId === draggingTrackId.value) return
    const tracks = [...timeline.value.tracks]
    const fromIdx = tracks.findIndex((t) => t.id === draggingTrackId.value)
    const toIdx = tracks.findIndex((t) => t.id === overTrackId)
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return
    const [moved] = tracks.splice(fromIdx, 1)
    tracks.splice(toIdx, 0, moved)
    persistTimeline({ ...timeline.value, tracks })
  }

  const onUp = () => {
    draggingTrackId.value = ''
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}

// 每张卡片的真实世界中心坐标（由内嵌 3D 舞台精确计算后回传）
const cardPanMap = ref<Record<string, { panX: number; panY: number }>>({})
const pendingCameraCallbacks = new Map<
  string,
  (snap: { panX: number; panY: number; userScale: number; tiltX: number; tiltY: number; standCellId: string | null }) => void
>()

let internalSyncing = false
let rafId: number | null = null
let lastPlayWallTime = 0

// 轻量音频播放池（按 clipId 复用 HTMLAudioElement）
const audioElements = new Map<string, HTMLAudioElement>()

const workbenchUrl = computed(
  () => `${cleanBaseUrl(settings.normalizedUrl)}/api/plugins/3d-vs-workbench/ui/ui/index.html?director=1`,
)

const TRACK_KIND_META: Record<
  DirectorTrackKind,
  { label: string; colorText: string; laneBg: string; clipBg: string; clipActiveBg: string }
> = {
  camera: {
    label: '镜头',
    colorText: 'text-sky-400',
    laneBg: 'bg-sky-500/[0.04]',
    clipBg: 'bg-sky-600/85 hover:bg-sky-500/90',
    clipActiveBg: 'bg-sky-500 ring-2 ring-white/80',
  },
  effect: {
    label: '动效',
    colorText: 'text-orange-400',
    laneBg: 'bg-orange-500/[0.04]',
    clipBg: 'bg-orange-600/85 hover:bg-orange-500/90',
    clipActiveBg: 'bg-orange-500 ring-2 ring-white/80',
  },
  subtitle: {
    label: '字幕',
    colorText: 'text-emerald-400',
    laneBg: 'bg-emerald-500/[0.04]',
    clipBg: 'bg-emerald-600/80 hover:bg-emerald-500/90',
    clipActiveBg: 'bg-emerald-500 ring-2 ring-white/80',
  },
  voice: {
    label: '音效',
    colorText: 'text-amber-400',
    laneBg: 'bg-amber-500/[0.04]',
    clipBg: 'bg-amber-600/80 hover:bg-amber-500/90',
    clipActiveBg: 'bg-amber-500 ring-2 ring-white/80',
  },
  bgm: {
    label: 'BGM',
    colorText: 'text-purple-400',
    laneBg: 'bg-purple-500/[0.04]',
    clipBg: 'bg-purple-600/80 hover:bg-purple-500/90',
    clipActiveBg: 'bg-purple-500 ring-2 ring-white/80',
  },
}

/** 实时收集上游连线数据（卡片列表 schema / 音频 / 字幕） */
const upstreamData = computed(() => {
  const edges = graph.edges.filter((e) => e.target === props.id)
  let schemaRaw = ''
  const audioUrls: Array<{ label: string; url: string }> = []
  let subtitleRaw = ''

  for (const edge of edges) {
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    const cached = collectCachedOutputs(src)
    const direct = edge.sourceHandle ? cached[edge.sourceHandle] : undefined
    const handle = edge.targetHandle || 'schema'

    if (handle === 'schema') {
      const val = String(direct ?? cached.schema ?? cached.TEXT ?? '').trim()
      if (val) schemaRaw = val
    } else if (handle === 'audio') {
      const val = String(direct ?? cached.AUDIO ?? cached.OUT ?? '').trim()
      if (val) {
        audioUrls.push({ label: src.data.title || '上游音频', url: val })
      }
    } else if (handle === 'subtitle') {
      const val = String(direct ?? cached.SRT ?? cached.SEGMENTS ?? cached.TEXT ?? '').trim()
      if (val) subtitleRaw = val
    }
  }

  return { schemaRaw, audioUrls, subtitleRaw }
})

const schemaCards = computed(() => extractSchemaCards(upstreamData.value.schemaRaw))
const totalDurationMs = computed(() => getTimelineTotalDurationMs(timeline.value))
const trackWidthPx = computed(() => Math.max(680, Math.ceil((totalDurationMs.value / 1000) * pxPerSec.value) + 120))

const voiceAudioClips = computed(() => timeline.value.audioClips.filter((a) => a.track === 'voice'))

const rulerTicks = computed(() => {
  const stepSec = pxPerSec.value >= 80 ? 1 : pxPerSec.value >= 40 ? 2 : 5
  const totalSec = Math.ceil(totalDurationMs.value / 1000) + 2
  const ticks: Array<{ sec: number; leftPx: number; label: string }> = []
  for (let s = 0; s <= totalSec; s += stepSec) {
    ticks.push({
      sec: s,
      leftPx: s * pxPerSec.value,
      label: formatTimecode(s * 1000).slice(0, 5),
    })
  }
  return ticks
})

const selectedCameraClip = computed(() =>
  selectedClip.value?.kind === 'camera'
    ? timeline.value.cameraClips.find((c) => c.id === selectedClip.value?.id) ?? null
    : null,
)
const selectedSubtitleClip = computed(() =>
  selectedClip.value?.kind === 'subtitle'
    ? timeline.value.subtitleClips.find((c) => c.id === selectedClip.value?.id) ?? null
    : null,
)
const selectedAudioClip = computed(() =>
  selectedClip.value?.kind === 'audio'
    ? timeline.value.audioClips.find((c) => c.id === selectedClip.value?.id) ?? null
    : null,
)

function resolveMediaFullUrl(url?: string): string {
  if (!url) return ''
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('blob:') || url.startsWith('data:')) {
    return url
  }
  return `${cleanBaseUrl(settings.normalizedUrl)}${url.startsWith('/') ? '' : '/'}${url}`
}

function persistTimeline(next: DirectorTimelineData) {
  timeline.value = next
  internalSyncing = true
  graph.updateWidget(props.id, 'timelineJson', JSON.stringify(next))
  internalSyncing = false
  syncNodeOutputs(next)
}

function syncNodeOutputs(data: DirectorTimelineData, videoUrl?: string) {
  const node = graph.nodes.find((n) => n.id === props.id)
  if (!node) return
  const prev = node.data.outputs ?? {}
  node.data.outputs = {
    ...prev,
    timeline: JSON.stringify(data, null, 2),
    ...(videoUrl ? { VIDEO: videoUrl } : {}),
  }
  node.data.previewText = `${data.tracks.length} 轨 · ${data.cameraClips.length} 镜头 · ${formatTimecode(getTimelineTotalDurationMs(data))}`
}

// ---------- 多轨管理（4 种轨道类型，每种可无限新增/静音/删除） ----------
function addTrack(kind: DirectorTrackKind) {
  const sameKindCount = timeline.value.tracks.filter((t) => t.kind === kind).length
  const newTrack: DirectorTrackDef = {
    id: `trk-${kind}-${Date.now().toString(36)}`,
    kind,
    name: `${TRACK_KIND_META[kind].label} ${sameKindCount + 1}`,
  }
  // 插入到同类型最后一条轨道之后，保持轨道分组整洁
  const nextTracks = [...timeline.value.tracks]
  let insertIdx = nextTracks.length
  for (let i = nextTracks.length - 1; i >= 0; i--) {
    if (nextTracks[i].kind === kind) {
      insertIdx = i + 1
      break
    }
  }
  nextTracks.splice(insertIdx, 0, newTrack)
  persistTimeline({ ...timeline.value, tracks: nextTracks })
}

function toggleTrackMute(trackId: string) {
  persistTimeline({
    ...timeline.value,
    tracks: timeline.value.tracks.map((t) => (t.id === trackId ? { ...t, muted: !t.muted } : t)),
  })
  applyFrameToIframe(currentTimeMs.value)
  syncAudioAt(currentTimeMs.value, isPlaying.value)
}

function removeTrack(track: DirectorTrackDef) {
  if (timeline.value.tracks.length <= 1) {
    toast.push('info', '至少保留一条轨道')
    return
  }
  const nextTracks = timeline.value.tracks.filter((t) => t.id !== track.id)
  const nextCamera = timeline.value.cameraClips.filter((c) => c.trackId !== track.id)
  const nextSub = timeline.value.subtitleClips.filter((c) => c.trackId !== track.id)
  const nextAudio = timeline.value.audioClips.filter((c) => c.trackId !== track.id)
  persistTimeline({
    ...timeline.value,
    tracks: nextTracks,
    cameraClips: nextCamera,
    subtitleClips: nextSub,
    audioClips: nextAudio,
  })
  applyFrameToIframe(currentTimeMs.value)
}

function ensureTrackOfKind(kind: DirectorTrackKind): string {
  const existing = timeline.value.tracks.find((t) => t.kind === kind)
  if (existing) return existing.id
  addTrack(kind)
  return timeline.value.tracks.find((t) => t.kind === kind)?.id || ''
}

function getCameraClipsForTrack(trackId: string): DirectorCameraClip[] {
  return timeline.value.cameraClips.filter((c) => c.trackId === trackId)
}

function getSubtitleClipsForTrack(trackId: string): DirectorSubtitleClip[] {
  return timeline.value.subtitleClips.filter((c) => c.trackId === trackId)
}

function getAudioClipsForTrack(trackId: string): DirectorAudioClip[] {
  return timeline.value.audioClips.filter((c) => c.trackId === trackId)
}

const ACTION_META: Record<
  DirectorMotionActionType,
  { short: string; label: string; bg: string; activeBg: string }
> = {
  camera: {
    short: '运镜',
    label: '运镜（缩放+倾角+平移）',
    bg: 'bg-sky-600/85 hover:bg-sky-500/90',
    activeBg: 'bg-sky-500 ring-2 ring-white/85',
  },
  stand: {
    short: '立起',
    label: '卡片立起',
    bg: 'bg-indigo-600/85 hover:bg-indigo-500/90',
    activeBg: 'bg-indigo-500 ring-2 ring-white/85',
  },
  'enter-2d': {
    short: '进2D',
    label: '进入 2D 全屏',
    bg: 'bg-cyan-600/85 hover:bg-cyan-500/90',
    activeBg: 'bg-cyan-500 ring-2 ring-white/85',
  },
  'exit-2d': {
    short: '回3D',
    label: '回到 3D 沙盘',
    bg: 'bg-slate-600/90 hover:bg-slate-500/95',
    activeBg: 'bg-slate-500 ring-2 ring-white/85',
  },
  'card-anim': {
    short: '动效',
    label: '卡片内部动效',
    bg: 'bg-orange-600/85 hover:bg-orange-500/90',
    activeBg: 'bg-orange-500 ring-2 ring-white/85',
  },
}

const ACTION_LIST: DirectorMotionActionType[] = ['camera', 'stand', 'enter-2d', 'exit-2d', 'card-anim']
const EFFECT_ACTION_LIST: DirectorMotionActionType[] = ['stand', 'enter-2d', 'exit-2d', 'card-anim']

const EASING_OPTIONS: Array<{ value: DirectorEasing; label: string }> = [
  { value: 'easeInOutCubic', label: '柔和缓动' },
  { value: 'easeOutExpo', label: '快进慢停' },
  { value: 'easeInOutQuart', label: '强力缓动' },
  { value: 'linear', label: '匀速线性' },
]

const currentFrame = computed(() => msToFrame(currentTimeMs.value, timeline.value.fps))
const totalFrames = computed(() => msToFrame(totalDurationMs.value, timeline.value.fps))

function stepFrame(delta: number) {
  stopPlayback()
  const nextFrame = Math.max(0, Math.min(totalFrames.value, currentFrame.value + delta))
  seekTo(frameToMs(nextFrame, timeline.value.fps))
}

function addMotionClipToTrack(trackId: string, actionType: DirectorMotionActionType) {
  const fps = timeline.value.fps || 30
  const firstCardId = schemaCards.value[0]?.id || 'overview'
  const defaultFrames = actionType === 'stand' || actionType === 'card-anim' ? fps * 3 : fps
  const durationMs = frameToMs(defaultFrames, fps)
  const sameTrackOthers = getCameraClipsForTrack(trackId)
  const startMs = findNextFreeStart(sameTrackOthers, currentTimeMs.value, durationMs, fps)
  const clip: DirectorCameraClip = {
    id: `cam-${Date.now().toString(36)}`,
    trackId,
    actionType,
    label:
      actionType === 'camera'
        ? `运镜 ${timeline.value.cameraClips.length + 1}`
        : actionType === 'stand'
          ? '卡片立起'
          : actionType === 'enter-2d'
            ? '进入 2D'
            : actionType === 'exit-2d'
              ? '回到 3D'
              : '卡片动效',
    startMs,
    durationMs,
    easing: 'easeInOutCubic',
    targetCellId: actionType === 'exit-2d' ? 'overview' : firstCardId,
    panX: 0,
    panY: 0,
    userScale: 1.25,
    tiltX: 28,
    tiltY: 0,
    animSpeed: 1,
    animOffsetMs: 0,
  }
  persistTimeline({ ...timeline.value, cameraClips: [...timeline.value.cameraClips, clip] })
  selectedClip.value = { kind: 'camera', id: clip.id }
  applyFrameToIframe(currentTimeMs.value)
}

async function captureCameraIntoSelectedClip() {
  if (!selectedCameraClip.value) return
  stopPlayback()
  const snap = await requestCameraFromIframe()
  if (!snap) {
    toast.push('error', '无法读取当前视角')
    return
  }
  updateSelectedCamera({
    targetCellId: 'custom',
    panX: snap.panX,
    panY: snap.panY,
    userScale: snap.userScale,
    tiltX: snap.tiltX,
    tiltY: snap.tiltY,
  })
  toast.push('success', '已捕获当前缩放+倾角+平移到该运镜块')
}

function addClipToTrack(track: DirectorTrackDef) {
  if (track.kind === 'camera') {
    addMotionClipToTrack(track.id, 'camera')
    return
  }
  if (track.kind === 'effect') {
    addMotionClipToTrack(track.id, 'stand')
    return
  }
  if (track.kind === 'subtitle') {
    const durationMs = 3000
    const startMs = findNextFreeStart(getSubtitleClipsForTrack(track.id), currentTimeMs.value, durationMs, timeline.value.fps)
    const clip: DirectorSubtitleClip = {
      id: `sub-${Date.now().toString(36)}`,
      trackId: track.id,
      text: '输入字幕文案',
      startMs,
      durationMs,
    }
    persistTimeline({ ...timeline.value, subtitleClips: [...timeline.value.subtitleClips, clip] })
    selectedClip.value = { kind: 'subtitle', id: clip.id }
    applyFrameToIframe(currentTimeMs.value)
    return
  }
  const upstream = upstreamData.value.audioUrls[0]
  const durationMs = track.kind === 'bgm' ? totalDurationMs.value : 4000
  const desiredStart = track.kind === 'bgm' ? 0 : currentTimeMs.value
  const startMs = findNextFreeStart(getAudioClipsForTrack(track.id), desiredStart, durationMs, timeline.value.fps)
  const clip: DirectorAudioClip = {
    id: `aud-${Date.now().toString(36)}`,
    trackId: track.id,
    track: track.kind,
    label: track.kind === 'voice' ? upstream?.label || '配音/音效' : '背景音乐',
    url: track.kind === 'voice' ? upstream?.url || '' : '',
    startMs,
    durationMs,
    volume: track.kind === 'bgm' ? 0.35 : 1,
    fadeInMs: track.kind === 'bgm' ? 800 : 0,
    fadeOutMs: track.kind === 'bgm' ? 1000 : 0,
    ducking: track.kind === 'bgm',
  }
  persistTimeline({ ...timeline.value, audioClips: [...timeline.value.audioClips, clip] })
  selectedClip.value = { kind: 'audio', id: clip.id }
}

// ---------- 与内嵌 3D 舞台通信 ----------
function pushSchemaToIframe() {
  const win = iframeRef.value?.contentWindow
  if (!win || !iframeReady.value) return
  win.postMessage(
    {
      type: 'cf:init',
      nodeId: props.id,
      nodeKey: 'director',
      inputs: {
        schema: upstreamData.value.schemaRaw,
      },
      outputs: {},
    },
    '*',
  )
  window.setTimeout(() => {
    void refreshCardPanMap()
  }, 180)
}

function requestCameraFromIframe(
  focusCellId?: string | null,
  userScale?: number,
): Promise<{ panX: number; panY: number; userScale: number; tiltX: number; tiltY: number; standCellId: string | null } | null> {
  const win = iframeRef.value?.contentWindow
  if (!win || !iframeReady.value) return Promise.resolve(null)
  const requestId = `camreq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      pendingCameraCallbacks.delete(requestId)
      resolve(null)
    }, 1200)
    pendingCameraCallbacks.set(requestId, (snap) => {
      window.clearTimeout(timer)
      resolve(snap)
    })
    win.postMessage(
      {
        type: 'cf:director-get-camera',
        requestId,
        focusCellId: focusCellId ?? null,
        userScale,
      },
      '*',
    )
  })
}

async function refreshCardPanMap() {
  if (!iframeReady.value || schemaCards.value.length === 0) return
  const nextMap: Record<string, { panX: number; panY: number }> = { ...cardPanMap.value }
  for (const card of schemaCards.value) {
    const snap = await requestCameraFromIframe(card.id, 1.35)
    if (snap) {
      nextMap[card.id] = { panX: snap.panX, panY: snap.panY }
    }
  }
  cardPanMap.value = nextMap
  applyFrameToIframe(currentTimeMs.value)
}

function applyFrameToIframe(timeMs: number, deterministic = false) {
  const win = iframeRef.value?.contentWindow
  if (!win || !iframeReady.value) return
  const frame = evaluateDirectorFrameAt(timeline.value, timeMs, cardPanMap.value, deterministic)
  win.postMessage(
    {
      type: 'cf:director-apply',
      state: frame,
    },
    '*',
  )
}

function syncAudioAt(timeMs: number, playing: boolean) {
  const mutedIds = new Set(timeline.value.tracks.filter((t) => t.muted).map((t) => t.id))
  const activeVoiceList = voiceAudioClips.value.filter((v) => !v.trackId || !mutedIds.has(v.trackId))
  const activeIds = new Set(timeline.value.audioClips.map((c) => c.id))
  for (const [id, el] of audioElements.entries()) {
    if (!activeIds.has(id)) {
      el.pause()
      audioElements.delete(id)
    }
  }

  for (const clip of timeline.value.audioClips) {
    if (!clip.url?.trim()) continue
    const fullUrl = resolveMediaFullUrl(clip.url)
    let el = audioElements.get(clip.id)
    if (!el || el.src !== fullUrl) {
      el?.pause()
      el = new Audio(fullUrl)
      el.preload = 'auto'
      audioElements.set(clip.id, el)
    }
    const isMuted = Boolean(clip.trackId && mutedIds.has(clip.trackId))
    const localMs = timeMs - clip.startMs
    const inRange = !isMuted && localMs >= 0 && localMs < clip.durationMs
    if (playing && inRange) {
      const targetSec = localMs / 1000
      if (Math.abs(el.currentTime - targetSec) > 0.25) {
        el.currentTime = targetSec
      }
      el.volume = Math.max(0, Math.min(1, getAudioGainAt(clip, timeMs, activeVoiceList)))
      if (el.paused) {
        void el.play().catch(() => {})
      }
    } else if (!el.paused) {
      el.pause()
    }
  }
}

function stopPlayback() {
  isPlaying.value = false
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  syncAudioAt(currentTimeMs.value, false)
}

function tickPlayback(now: number) {
  if (!isPlaying.value) return
  if (!lastPlayWallTime) lastPlayWallTime = now
  const dt = Math.min(100, now - lastPlayWallTime)
  lastPlayWallTime = now
  const nextMs = currentTimeMs.value + dt
  if (nextMs >= totalDurationMs.value) {
    currentTimeMs.value = totalDurationMs.value
    applyFrameToIframe(currentTimeMs.value, true)
    stopPlayback()
    return
  }
  currentTimeMs.value = nextMs
  applyFrameToIframe(currentTimeMs.value, true)
  syncAudioAt(currentTimeMs.value, true)
  rafId = requestAnimationFrame(tickPlayback)
}

function togglePlay() {
  if (isPlaying.value) {
    stopPlayback()
    return
  }
  if (currentTimeMs.value >= totalDurationMs.value - 50) {
    currentTimeMs.value = 0
  }
  isPlaying.value = true
  lastPlayWallTime = 0
  rafId = requestAnimationFrame(tickPlayback)
}

function seekTo(ms: number) {
  const clamped = Math.max(0, Math.min(totalDurationMs.value, Math.round(ms)))
  currentTimeMs.value = clamped
  applyFrameToIframe(clamped, isPlaying.value)
  syncAudioAt(clamped, isPlaying.value)
}

async function handleAutoGenerateCamera() {
  if (schemaCards.value.length === 0) {
    toast.push('info', '请先将「卡片列表」连入左侧场景端口')
    return
  }
  const camTrackId = ensureTrackOfKind('camera')
  await refreshCardPanMap()
  const generated = autoGenerateCameraTrack(schemaCards.value, cardPanMap.value, camTrackId)
  persistTimeline({
    ...timeline.value,
    cameraClips: [
      ...timeline.value.cameraClips.filter((c) => c.trackId !== camTrackId),
      ...generated,
    ],
  })
  seekTo(0)
  toast.push('success', `已自动生成 ${generated.length} 段镜头`)
}

async function handleRecordCurrentCamera() {
  stopPlayback()
  const snap = await requestCameraFromIframe()
  if (!snap) {
    toast.push('error', '无法读取当前视角，请先等 3D 舞台加载完成')
    return
  }
  const camTrackId = ensureTrackOfKind('camera')
  const durationMs = frameToMs(timeline.value.fps, timeline.value.fps)
  const startMs = findNextFreeStart(getCameraClipsForTrack(camTrackId), currentTimeMs.value, durationMs, timeline.value.fps)
  const newClip: DirectorCameraClip = {
    id: `cam-${Date.now().toString(36)}`,
    trackId: camTrackId,
    actionType: 'camera',
    label: `运镜 ${timeline.value.cameraClips.length + 1}`,
    startMs,
    durationMs,
    easing: 'easeInOutCubic',
    targetCellId: 'custom',
    panX: snap.panX,
    panY: snap.panY,
    userScale: snap.userScale,
    tiltX: snap.tiltX,
    tiltY: snap.tiltY,
  }
  persistTimeline({
    ...timeline.value,
    cameraClips: [...timeline.value.cameraClips, newClip].sort((a, b) => a.startMs - b.startMs),
  })
  selectedClip.value = { kind: 'camera', id: newClip.id }
  toast.push('success', '已记录当前视角到镜头轨')
}

function importUpstreamSubtitles() {
  const raw = upstreamData.value.subtitleRaw
  if (!raw) {
    toast.push('info', '左侧字幕端口暂无上游数据')
    return
  }
  const subTrackId = ensureTrackOfKind('subtitle')
  const imported: DirectorSubtitleClip[] = []
  try {
    const parsed = JSON.parse(raw) as Array<{ text?: string; start?: number; end?: number; startMs?: number; endMs?: number }>
    if (Array.isArray(parsed)) {
      parsed.forEach((seg, idx) => {
        const text = String(seg.text || '').trim()
        if (!text) return
        const startMs = typeof seg.startMs === 'number' ? seg.startMs : Math.round((seg.start ?? idx * 3) * 1000)
        const endMs = typeof seg.endMs === 'number' ? seg.endMs : Math.round((seg.end ?? startMs / 1000 + 2.5) * 1000)
        imported.push({
          id: `sub-${Date.now().toString(36)}-${idx}`,
          trackId: subTrackId,
          text,
          startMs: Math.max(0, startMs),
          durationMs: Math.max(500, endMs - startMs),
        })
      })
    }
  } catch {
    const blocks = raw.split(/\r?\n\r?\n+/)
    const parseSrtTs = (ts: string) => {
      const m = ts.match(/(\d+):(\d+):(\d+)[,.](\d+)/)
      if (!m) return 0
      return ((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000) + Number(m[4].padEnd(3, '0'))
    }
    blocks.forEach((blk, idx) => {
      const lines = blk.trim().split(/\r?\n/)
      const timeLine = lines.find((l) => l.includes('-->'))
      if (!timeLine) return
      const [a, b] = timeLine.split('-->').map((s) => s.trim())
      const text = lines.slice(lines.indexOf(timeLine) + 1).join(' ').trim()
      if (!text) return
      const startMs = parseSrtTs(a)
      const endMs = parseSrtTs(b)
      imported.push({
        id: `sub-${Date.now().toString(36)}-${idx}`,
        trackId: subTrackId,
        text,
        startMs,
        durationMs: Math.max(500, endMs - startMs),
      })
    })
  }
  if (imported.length === 0) {
    toast.push('info', '未能从上游解析出字幕片段')
    return
  }
  persistTimeline({
    ...timeline.value,
    subtitleClips: [
      ...timeline.value.subtitleClips.filter((s) => s.trackId !== subTrackId),
      ...imported,
    ],
  })
  toast.push('success', `已导入 ${imported.length} 条字幕`)
}

function updateSelectedCamera(patch: Partial<DirectorCameraClip>) {
  const cur = selectedCameraClip.value
  if (!cur) return
  const nextPatch = { ...patch }
  const sameTrackOthers = timeline.value.cameraClips.filter(
    (c) => c.id !== cur.id && c.trackId === cur.trackId,
  )
  const minDur = frameToMs(1, timeline.value.fps)
  if (typeof nextPatch.startMs === 'number') {
    const dur = typeof nextPatch.durationMs === 'number' ? nextPatch.durationMs : cur.durationMs
    nextPatch.startMs = resolveNonOverlappingStart(
      sameTrackOthers,
      nextPatch.startMs,
      dur,
      cur.startMs,
      timeline.value.fps,
    )
  }
  if (typeof nextPatch.durationMs === 'number') {
    const start = typeof nextPatch.startMs === 'number' ? nextPatch.startMs : cur.startMs
    nextPatch.durationMs = clampDurationNoOverlap(sameTrackOthers, start, nextPatch.durationMs, minDur)
  }
  persistTimeline({
    ...timeline.value,
    cameraClips: timeline.value.cameraClips.map((c) => (c.id === cur.id ? { ...c, ...nextPatch } : c)),
  })
  applyFrameToIframe(currentTimeMs.value)
}

function updateSelectedSubtitle(patch: Partial<DirectorSubtitleClip>) {
  const id = selectedSubtitleClip.value?.id
  if (!id) return
  persistTimeline({
    ...timeline.value,
    subtitleClips: timeline.value.subtitleClips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
  })
  applyFrameToIframe(currentTimeMs.value)
}

function updateSelectedAudio(patch: Partial<DirectorAudioClip>) {
  const id = selectedAudioClip.value?.id
  if (!id) return
  persistTimeline({
    ...timeline.value,
    audioClips: timeline.value.audioClips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
  })
}

function deleteSelectedClip() {
  if (!selectedClip.value) return
  const { kind, id } = selectedClip.value
  if (kind === 'camera') {
    persistTimeline({ ...timeline.value, cameraClips: timeline.value.cameraClips.filter((c) => c.id !== id) })
  } else if (kind === 'subtitle') {
    persistTimeline({ ...timeline.value, subtitleClips: timeline.value.subtitleClips.filter((c) => c.id !== id) })
  } else if (kind === 'audio') {
    persistTimeline({ ...timeline.value, audioClips: timeline.value.audioClips.filter((c) => c.id !== id) })
  }
  selectedClip.value = null
  applyFrameToIframe(currentTimeMs.value)
}

// ---------- 时间轴标尺拖动 & 片段跨轨拖拽/改时长 ----------
function handleRulerPointerDown(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement
  const rect = el.getBoundingClientRect()
  const updateFromClientX = (clientX: number) => {
    const x = Math.max(0, clientX - rect.left)
    seekTo(snapMsToFrame((x / pxPerSec.value) * 1000, timeline.value.fps))
  }
  updateFromClientX(e.clientX)
  const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX)
  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

function startClipDrag(
  e: PointerEvent,
  kind: SelectionKind,
  trackKind: DirectorTrackKind,
  clipId: string,
  mode: 'move' | 'resize-right',
) {
  e.stopPropagation()
  selectedClip.value = { kind, id: clipId }

  const list =
    kind === 'camera'
      ? timeline.value.cameraClips
      : kind === 'subtitle'
        ? timeline.value.subtitleClips
        : timeline.value.audioClips
  const target = list.find((item) => item.id === clipId)
  if (!target) return

  const startClientX = e.clientX
  const origStart = target.startMs
  const origDuration = target.durationMs

  const snapPoints: number[] = [currentTimeMs.value]
  for (const item of list) {
    if (item.id === clipId) continue
    snapPoints.push(item.startMs, item.startMs + item.durationMs)
  }
  const snapMs = (val: number) => {
    for (const sp of snapPoints) {
      if (Math.abs(val - sp) < 160) return snapMsToFrame(sp, timeline.value.fps)
    }
    return snapMsToFrame(Math.max(0, val), timeline.value.fps)
  }

  const onMove = (ev: PointerEvent) => {
    const deltaMs = ((ev.clientX - startClientX) / pxPerSec.value) * 1000
    // 检测鼠标是否拖到同类型其他轨道上
    let hoveredTrackId: string | undefined
    if (mode === 'move') {
      const under = document.elementsFromPoint(ev.clientX, ev.clientY)
      for (const el of under) {
        const laneEl = (el as HTMLElement).closest?.('[data-track-id]') as HTMLElement | null
        if (laneEl && laneEl.dataset.trackKind === trackKind && laneEl.dataset.trackId) {
          hoveredTrackId = laneEl.dataset.trackId
          break
        }
      }
    }

    if (mode === 'move') {
      const desiredStart = Math.max(0, snapMs(origStart + deltaMs))
      const targetTrackId = hoveredTrackId || target.trackId
      const currentList =
        kind === 'camera'
          ? timeline.value.cameraClips
          : kind === 'subtitle'
            ? timeline.value.subtitleClips
            : timeline.value.audioClips
      const currentSelf = currentList.find((c) => c.id === clipId)
      const fallbackStart = currentSelf ? currentSelf.startMs : origStart
      const sameTrackOthers = currentList.filter((c) => c.id !== clipId && c.trackId === targetTrackId)
      const safeStart = resolveNonOverlappingStart(
        sameTrackOthers,
        desiredStart,
        origDuration,
        fallbackStart,
        timeline.value.fps,
      )
      // 若跨轨目标位置无法在不重叠的情况下放置，则保持原轨
      const targetStillOverlaps = sameTrackOthers.some(
        (o) => safeStart < o.startMs + o.durationMs && safeStart + origDuration > o.startMs,
      )
      const finalTrackId = targetStillOverlaps ? currentSelf?.trackId : targetTrackId
      const finalStart = targetStillOverlaps ? fallbackStart : safeStart

      if (kind === 'camera') {
        persistTimeline({
          ...timeline.value,
          cameraClips: timeline.value.cameraClips.map((c) =>
            c.id === clipId ? { ...c, startMs: finalStart, trackId: finalTrackId } : c,
          ),
        })
      } else if (kind === 'subtitle') {
        persistTimeline({
          ...timeline.value,
          subtitleClips: timeline.value.subtitleClips.map((c) =>
            c.id === clipId ? { ...c, startMs: finalStart, trackId: finalTrackId } : c,
          ),
        })
      } else {
        persistTimeline({
          ...timeline.value,
          audioClips: timeline.value.audioClips.map((c) =>
            c.id === clipId ? { ...c, startMs: finalStart, trackId: finalTrackId } : c,
          ),
        })
      }
    } else {
      const nextEnd = snapMs(origStart + origDuration + deltaMs)
      const minDur = frameToMs(1, timeline.value.fps)
      const currentList =
        kind === 'camera'
          ? timeline.value.cameraClips
          : kind === 'subtitle'
            ? timeline.value.subtitleClips
            : timeline.value.audioClips
      const sameTrackOthers = currentList.filter((c) => c.id !== clipId && c.trackId === target.trackId)
      const nextDur = clampDurationNoOverlap(sameTrackOthers, origStart, nextEnd - origStart, minDur)
      if (kind === 'camera') {
        persistTimeline({
          ...timeline.value,
          cameraClips: timeline.value.cameraClips.map((c) => (c.id === clipId ? { ...c, durationMs: nextDur } : c)),
        })
      } else if (kind === 'subtitle') {
        persistTimeline({
          ...timeline.value,
          subtitleClips: timeline.value.subtitleClips.map((c) => (c.id === clipId ? { ...c, durationMs: nextDur } : c)),
        })
      } else {
        persistTimeline({
          ...timeline.value,
          audioClips: timeline.value.audioClips.map((c) => (c.id === clipId ? { ...c, durationMs: nextDur } : c)),
        })
      }
    }
    applyFrameToIframe(currentTimeMs.value)
  }

  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

async function toggleFullscreen() {
  const el = workspaceRef.value
  if (!el) return
  try {
    if (document.fullscreenElement === el) {
      await document.exitFullscreen()
    } else {
      await el.requestFullscreen()
    }
  } catch {
    /* ignore */
  }
}

function handleFullscreenChange() {
  isFullscreen.value = document.fullscreenElement === workspaceRef.value
}

async function handleExportVideo() {
  stopPlayback()
  if (timeline.value.cameraClips.length === 0) {
    toast.push('info', '请先添加或一键生成镜头后再导出')
    return
  }
  exporting.value = true
  exportProgress.value = '导出中...'
  try {
    const res = await fetch(`${cleanBaseUrl(settings.normalizedUrl)}/api/director/export-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: props.data.title || '3d-director',
        schemaRaw: upstreamData.value.schemaRaw,
        timeline: timeline.value,
        cardPanMap: cardPanMap.value,
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { url?: string; filePath?: string; error?: string }
    if (!res.ok || !data.url) {
      throw new Error(data.error || `导出失败 (${res.status})`)
    }
    graph.updateWidget(props.id, 'videoUrl', data.url)
    syncNodeOutputs(timeline.value, data.url)
    toast.push('success', '视频已导出并保存到素材目录')
  } catch (err) {
    toast.push('error', '导出视频失败', err instanceof Error ? err.message : String(err))
  } finally {
    exporting.value = false
    exportProgress.value = ''
  }
}

function handleWindowMessage(event: MessageEvent) {
  if (event.source !== iframeRef.value?.contentWindow) return
  const msg = event.data as Record<string, unknown> | null
  if (!msg || typeof msg !== 'object') return

  if (msg.type === 'cf:ready') {
    iframeReady.value = true
    pushSchemaToIframe()
    return
  }

  if (msg.type === 'cf:director-camera-state') {
    const reqId = typeof msg.requestId === 'string' ? msg.requestId : ''
    const cb = reqId ? pendingCameraCallbacks.get(reqId) : undefined
    if (cb) {
      pendingCameraCallbacks.delete(reqId)
      cb({
        panX: Number(msg.panX || 0),
        panY: Number(msg.panY || 0),
        userScale: Number(msg.userScale || 1),
        tiltX: Number(msg.tiltX || 28),
        tiltY: Number(msg.tiltY || 0),
        standCellId: typeof msg.standCellId === 'string' ? msg.standCellId : null,
      })
    }
  }
}

watch(
  () => props.data.widgets?.timelineJson,
  (raw) => {
    if (internalSyncing) return
    timeline.value = parseDirectorTimeline(raw)
  },
)

watch(
  () => upstreamData.value.schemaRaw,
  () => {
    pushSchemaToIframe()
  },
)

watch(
  () => [timeline.value.aspectRatio, timeline.value.showGrid],
  () => {
    applyFrameToIframe(currentTimeMs.value)
  },
)

onMounted(() => {
  window.addEventListener('message', handleWindowMessage)
  document.addEventListener('fullscreenchange', handleFullscreenChange)
  syncNodeOutputs(timeline.value, String(props.data.widgets?.videoUrl || '') || undefined)
})

onBeforeUnmount(() => {
  stopPlayback()
  window.removeEventListener('message', handleWindowMessage)
  document.removeEventListener('fullscreenchange', handleFullscreenChange)
  for (const el of audioElements.values()) {
    el.pause()
  }
  audioElements.clear()
})

const ASPECT_OPTIONS: DirectorAspectRatio[] = ['16:9', '4:3', '3:4', '9:16']
const ADD_TRACK_OPTIONS: Array<{ kind: DirectorTrackKind; label: string }> = [
  { kind: 'camera', label: '镜头轨' },
  { kind: 'effect', label: '动效轨' },
  { kind: 'subtitle', label: '字幕轨' },
  { kind: 'voice', label: '音效轨' },
  { kind: 'bgm', label: 'BGM轨' },
]
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <!-- 编排主容器：非全屏自动占满节点全部剩余高度，全屏铺满整个视口 -->
      <div
        ref="workspaceRef"
        class="nodrag nopan mt-1.5 flex min-h-0 flex-1 flex-col gap-2 rounded-xl"
        :class="isFullscreen ? 'h-screen w-screen bg-[#0f1117] p-3' : 'min-h-[540px]'"
        @mousedown.stop
      >
        <!-- 顶部：播放控制 + 一键编排 + 导出工具栏 -->
        <div class="flex shrink-0 flex-wrap items-center justify-between gap-1.5 rounded-xl bg-[var(--overlay-faint)] px-2.5 py-1.5">
          <div class="flex items-center gap-1.5">
            <a-button size="small" type="primary" @click="togglePlay">
              <Pause v-if="isPlaying" :size="12" />
              <Play v-else :size="12" />
              <span>{{ isPlaying ? '暂停' : '播放' }}</span>
            </a-button>
            <div class="flex items-center gap-0.5">
              <a-button size="small" type="text" title="上一帧 (-1f)" @click="stepFrame(-1)">
                <ChevronLeft :size="13" />
              </a-button>
              <a-button size="small" type="text" title="下一帧 (+1f)" @click="stepFrame(1)">
                <ChevronRight :size="13" />
              </a-button>
            </div>
            <span class="font-mono text-[11px] font-semibold text-ui-200">
              {{ formatTimecode(currentTimeMs) }} · {{ currentFrame }}f / {{ totalFrames }}f
            </span>
            <select
              :value="timeline.aspectRatio"
              class="field h-[24px] px-1.5 text-[11px] text-ui-200"
              title="画面比例"
              @change="(e) => persistTimeline({ ...timeline, aspectRatio: (e.target as HTMLSelectElement).value as DirectorAspectRatio })"
            >
              <option v-for="ar in ASPECT_OPTIONS" :key="ar" :value="ar">{{ ar }}</option>
            </select>
            <select
              :value="timeline.fps"
              class="field h-[24px] px-1.5 text-[11px] text-ui-200"
              title="导出帧率"
              @change="(e) => persistTimeline({ ...timeline, fps: Number((e.target as HTMLSelectElement).value) })"
            >
              <option :value="30">30fps</option>
              <option :value="60">60fps</option>
            </select>
          </div>

          <div class="flex flex-wrap items-center gap-1">
            <a-button size="small" @click="handleAutoGenerateCamera">
              <Wand2 :size="12" />
              <span>一键生成镜头</span>
            </a-button>
            <a-button size="small" @click="handleRecordCurrentCamera">
              <Camera :size="12" />
              <span>记录运镜</span>
            </a-button>
            <a-button size="small" type="primary" :loading="exporting" @click="handleExportVideo">
              <Download v-if="!exporting" :size="12" />
              <span>{{ exporting ? exportProgress || '导出中...' : '导出 MP4' }}</span>
            </a-button>
            <a-button size="small" type="text" :title="isFullscreen ? '退出全屏' : '全屏剪辑'" @click="toggleFullscreen">
              <Minimize2 v-if="isFullscreen" :size="13" />
              <Maximize2 v-else :size="13" />
            </a-button>
          </div>
        </div>

        <!-- 上半区：内置 3D 舞台实时预览窗（随节点拉高自动填满剩余空间） -->
        <div class="relative min-h-[220px] flex-1 overflow-hidden rounded-xl bg-[#f1f3f5]">
          <iframe
            ref="iframeRef"
            :src="workbenchUrl"
            class="h-full w-full border-0"
            allow="fullscreen"
          />
          <div
            v-if="!iframeReady"
            class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 text-[12px] text-white"
          >
            正在加载 3D 舞台预览...
          </div>
        </div>

        <!-- 下半区：4 种轨道类型自由扩展的多轨时间轴 -->
        <div class="flex shrink-0 flex-col gap-1.5 rounded-xl bg-[var(--overlay-faint)] p-2">
          <!-- 新增轨道工具栏 + 刻度缩放 -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1">
              <a-button
                v-for="opt in ADD_TRACK_OPTIONS"
                :key="opt.kind"
                size="small"
                type="text"
                @click="addTrack(opt.kind)"
              >
                <Plus :size="11" />
                <span>{{ opt.label }}</span>
              </a-button>
              <a-button v-if="upstreamData.subtitleRaw" size="small" type="text" @click="importUpstreamSubtitles">
                <Sparkles :size="11" />
                <span>导入上游字幕</span>
              </a-button>
            </div>

            <div class="flex items-center gap-1.5 text-[10.5px] text-ui-400">
              <span>{{ timeline.tracks.length }} 轨</span>
              <input
                v-model.number="pxPerSec"
                type="range"
                min="24"
                max="140"
                step="4"
                class="h-1 w-20 accent-accent"
              />
            </div>
          </div>

          <!-- 多轨滚动区（左侧轨头与右侧轨道行同步垂直滚动，支持任意数量轨道） -->
          <div
            class="overflow-y-auto rounded-lg bg-[var(--overlay-soft)]"
            :class="isFullscreen ? 'max-h-[38vh]' : 'max-h-[220px]'"
          >
            <div class="grid grid-cols-[126px_minmax(0,1fr)]">
              <!-- 左侧轨头列 -->
              <div class="flex flex-col text-[10.5px] font-medium text-ui-400 select-none">
                <div class="sticky top-0 z-10 flex h-6 items-center justify-center bg-[#181b24]/95 text-[10px]">
                  轨道（{{ timeline.tracks.length }}）
                </div>
                <div
                  v-for="trk in timeline.tracks"
                  :key="`head-${trk.id}`"
                  :data-track-row-id="trk.id"
                  class="flex h-8 cursor-grab items-center justify-between gap-1 px-1 transition-colors active:cursor-grabbing"
                  :class="[
                    TRACK_KIND_META[trk.kind].colorText,
                    trk.muted ? 'opacity-45' : '',
                    draggingTrackId === trk.id ? 'bg-accent/25 ring-1 ring-accent' : '',
                  ]"
                  @pointerdown="(e) => startTrackRowDrag(e, trk.id)"
                >
                  <div class="flex min-w-0 items-center gap-0.5">
                    <GripVertical :size="11" class="shrink-0 text-ui-500" />
                    <Camera v-if="trk.kind === 'camera'" :size="11" class="shrink-0" />
                    <Sparkles v-else-if="trk.kind === 'effect'" :size="11" class="shrink-0" />
                    <Type v-else-if="trk.kind === 'subtitle'" :size="11" class="shrink-0" />
                    <Volume2 v-else-if="trk.kind === 'voice'" :size="11" class="shrink-0" />
                    <Music v-else :size="11" class="shrink-0" />
                    <span class="truncate text-[10.5px]" :title="trk.name">{{ trk.name }}</span>
                  </div>
                  <div class="flex shrink-0 items-center">
                    <a-dropdown v-if="trk.kind === 'effect'" :trigger="['click']" placement="bottomLeft">
                      <button
                        type="button"
                        class="flex h-5 w-5 items-center justify-center rounded text-ui-400 transition hover:bg-white/10 hover:text-ui-100"
                        title="添加动效块（卡片立起 / 进入2D / 回到3D / 卡片动效）"
                      >
                        <Plus :size="11" />
                      </button>
                      <template #overlay>
                        <a-menu>
                          <a-menu-item
                            v-for="act in EFFECT_ACTION_LIST"
                            :key="act"
                            @click="addMotionClipToTrack(trk.id, act)"
                          >
                            {{ ACTION_META[act].label }}
                          </a-menu-item>
                        </a-menu>
                      </template>
                    </a-dropdown>
                    <button
                      v-else
                      type="button"
                      class="flex h-5 w-5 items-center justify-center rounded text-ui-400 transition hover:bg-white/10 hover:text-ui-100"
                      :title="trk.kind === 'camera' ? '添加运镜块（缩放+倾角+平移）' : '在此轨道添加片段'"
                      @click="addClipToTrack(trk)"
                    >
                      <Plus :size="11" />
                    </button>
                    <button
                      type="button"
                      class="flex h-5 w-5 items-center justify-center rounded text-ui-400 transition hover:bg-white/10 hover:text-ui-100"
                      :title="trk.muted ? '取消静音/隐藏' : '静音/隐藏此轨道'"
                      @click="toggleTrackMute(trk.id)"
                    >
                      <template v-if="trk.kind === 'voice' || trk.kind === 'bgm'">
                        <VolumeX v-if="trk.muted" :size="11" />
                        <Volume2 v-else :size="11" />
                      </template>
                      <template v-else>
                        <EyeOff v-if="trk.muted" :size="11" />
                        <Eye v-else :size="11" />
                      </template>
                    </button>
                    <button
                      type="button"
                      class="flex h-5 w-5 items-center justify-center rounded text-ui-400 transition hover:bg-rose-500/20 hover:text-rose-400"
                      title="删除此轨道"
                      @click="removeTrack(trk)"
                    >
                      <Trash2 :size="10" />
                    </button>
                  </div>
                </div>
              </div>

              <!-- 右侧时间标尺 + 动态多轨泳道 -->
              <div class="relative overflow-x-auto">
                <div class="relative select-none" :style="{ width: `${trackWidthPx}px` }">
                  <!-- 时间标尺（点击/拖动即时定帧） -->
                  <div
                    class="sticky top-0 z-10 h-6 cursor-ew-resize bg-[#181b24]/95"
                    @pointerdown="handleRulerPointerDown"
                  >
                    <div
                      v-for="tick in rulerTicks"
                      :key="tick.sec"
                      class="pointer-events-none absolute top-0 flex h-full flex-col justify-between pl-1 font-mono text-[9.5px] text-ui-400"
                      :style="{ left: `${tick.leftPx}px` }"
                    >
                      <span>{{ tick.label }}</span>
                      <span class="h-1.5 w-[1px] bg-ui-500/60" />
                    </div>
                  </div>

                  <!-- 动态轨道泳道 -->
                  <div
                    v-for="trk in timeline.tracks"
                    :key="`lane-${trk.id}`"
                    :data-track-id="trk.id"
                    :data-track-row-id="trk.id"
                    :data-track-kind="trk.kind"
                    class="relative h-8 transition-colors"
                    :class="[
                      TRACK_KIND_META[trk.kind].laneBg,
                      trk.muted ? 'opacity-40' : '',
                      draggingTrackId === trk.id ? 'bg-accent/20 ring-1 ring-accent' : '',
                    ]"
                  >
                    <!-- 镜头轨 / 动效轨片段（运镜三合一 / 立起 / 进入2D / 回到3D / 卡片动效） -->
                    <template v-if="trk.kind === 'camera' || trk.kind === 'effect'">
                      <div
                        v-for="clip in getCameraClipsForTrack(trk.id)"
                        :key="clip.id"
                        class="group absolute top-1 flex h-6 cursor-grab items-center gap-1 overflow-hidden rounded-md px-1.5 text-[10px] font-medium text-white shadow-sm transition-colors"
                        :class="
                          selectedClip?.kind === 'camera' && selectedClip.id === clip.id
                            ? ACTION_META[getClipActionType(clip)].activeBg
                            : ACTION_META[getClipActionType(clip)].bg
                        "
                        :style="{
                          left: `${(clip.startMs / 1000) * pxPerSec}px`,
                          width: `${Math.max(32, (clip.durationMs / 1000) * pxPerSec)}px`,
                        }"
                        @pointerdown="(e) => startClipDrag(e, 'camera', trk.kind, clip.id, 'move')"
                      >
                        <span class="shrink-0 rounded bg-black/25 px-1 text-[9px]">
                          {{ ACTION_META[getClipActionType(clip)].short }}
                        </span>
                        <span class="truncate">{{ clip.label }}</span>
                        <span class="ml-auto shrink-0 font-mono text-[9px] opacity-80">
                          {{ msToFrame(clip.durationMs, timeline.fps) }}f
                        </span>
                        <div
                          class="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/25 opacity-0 transition group-hover:opacity-100"
                          @pointerdown="(e) => startClipDrag(e, 'camera', trk.kind, clip.id, 'resize-right')"
                        />
                      </div>
                    </template>

                    <!-- 字幕片段 -->
                    <template v-else-if="trk.kind === 'subtitle'">
                      <div
                        v-for="clip in getSubtitleClipsForTrack(trk.id)"
                        :key="clip.id"
                        class="group absolute top-1 flex h-6 cursor-grab items-center overflow-hidden rounded-md px-2 text-[10.5px] font-medium text-white"
                        :class="
                          selectedClip?.kind === 'subtitle' && selectedClip.id === clip.id
                            ? TRACK_KIND_META.subtitle.clipActiveBg
                            : TRACK_KIND_META.subtitle.clipBg
                        "
                        :style="{
                          left: `${(clip.startMs / 1000) * pxPerSec}px`,
                          width: `${Math.max(24, (clip.durationMs / 1000) * pxPerSec)}px`,
                        }"
                        @pointerdown="(e) => startClipDrag(e, 'subtitle', 'subtitle', clip.id, 'move')"
                      >
                        <span class="truncate">{{ clip.text }}</span>
                        <div
                          class="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/25 opacity-0 transition group-hover:opacity-100"
                          @pointerdown="(e) => startClipDrag(e, 'subtitle', 'subtitle', clip.id, 'resize-right')"
                        />
                      </div>
                    </template>

                    <!-- 音效 / BGM 片段 -->
                    <template v-else>
                      <div
                        v-for="clip in getAudioClipsForTrack(trk.id)"
                        :key="clip.id"
                        class="group absolute top-1 flex h-6 cursor-grab items-center overflow-hidden rounded-md px-2 text-[10.5px] font-medium text-white"
                        :class="
                          selectedClip?.kind === 'audio' && selectedClip.id === clip.id
                            ? TRACK_KIND_META[trk.kind].clipActiveBg
                            : TRACK_KIND_META[trk.kind].clipBg
                        "
                        :style="{
                          left: `${(clip.startMs / 1000) * pxPerSec}px`,
                          width: `${Math.max(24, (clip.durationMs / 1000) * pxPerSec)}px`,
                        }"
                        @pointerdown="(e) => startClipDrag(e, 'audio', trk.kind, clip.id, 'move')"
                      >
                        <span class="truncate">{{ clip.label }}{{ clip.ducking ? ' · 闪避' : '' }}</span>
                        <div
                          class="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/25 opacity-0 transition group-hover:opacity-100"
                          @pointerdown="(e) => startClipDrag(e, 'audio', trk.kind, clip.id, 'resize-right')"
                        />
                      </div>
                    </template>
                  </div>

                  <!-- 播放头红线 -->
                  <div
                    class="pointer-events-none absolute inset-y-0 z-20 w-[2px] bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                    :style="{ left: `${(currentTimeMs / 1000) * pxPerSec}px` }"
                  >
                    <div class="absolute -left-[4px] top-0 h-2.5 w-2.5 rounded-full bg-rose-500" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 选中片段上下文属性栏（仅选中时出现，按帧精确编排） -->
          <div
            v-if="selectedCameraClip"
            class="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1.5 text-[11px] text-ui-200"
          >
            <select
              :value="getClipActionType(selectedCameraClip)"
              class="field h-[24px] px-1.5 text-[11px]"
              title="动效类型"
              @change="(e) => updateSelectedCamera({ actionType: (e.target as HTMLSelectElement).value as DirectorMotionActionType })"
            >
              <option v-for="act in ACTION_LIST" :key="act" :value="act">{{ ACTION_META[act].short }}</option>
            </select>

            <label class="flex items-center gap-1">
              <span class="text-ui-400">起始帧</span>
              <a-input-number
                :value="msToFrame(selectedCameraClip.startMs, timeline.fps)"
                size="small"
                :min="0"
                class="w-16"
                @change="(v: number | string | null) => updateSelectedCamera({ startMs: frameToMs(Number(v ?? 0), timeline.fps) })"
              />
            </label>
            <label class="flex items-center gap-1">
              <span class="text-ui-400">持续帧</span>
              <a-input-number
                :value="msToFrame(selectedCameraClip.durationMs, timeline.fps)"
                size="small"
                :min="1"
                class="w-16"
                @change="(v: number | string | null) => updateSelectedCamera({ durationMs: frameToMs(Math.max(1, Number(v ?? 30)), timeline.fps) })"
              />
            </label>

            <!-- 目标卡片（除 exit-2d 外均可选） -->
            <select
              v-if="getClipActionType(selectedCameraClip) !== 'exit-2d'"
              :value="selectedCameraClip.targetCellId"
              class="field h-[24px] max-w-[160px] px-1.5 text-[11px]"
              @change="(e) => updateSelectedCamera({ targetCellId: (e.target as HTMLSelectElement).value })"
            >
              <option v-if="getClipActionType(selectedCameraClip) === 'camera'" value="overview">全景视角</option>
              <option v-if="getClipActionType(selectedCameraClip) === 'camera'" value="custom">自定义视角</option>
              <option v-for="c in schemaCards" :key="c.id" :value="c.id">
                {{ c.chapterTitle }} · {{ c.title }}
              </option>
            </select>

            <!-- 运镜（三合一）专属参数 -->
            <template v-if="getClipActionType(selectedCameraClip) === 'camera'">
              <label class="flex items-center gap-1">
                <span class="text-ui-400">倾角</span>
                <a-input-number
                  :value="selectedCameraClip.tiltX"
                  size="small"
                  :min="0"
                  :max="50"
                  class="w-14"
                  @change="(v: number | string | null) => updateSelectedCamera({ tiltX: Number(v ?? 28) })"
                />
              </label>
              <label class="flex items-center gap-1">
                <span class="text-ui-400">缩放%</span>
                <a-input-number
                  :value="Math.round(selectedCameraClip.userScale * 100)"
                  size="small"
                  :min="10"
                  :max="300"
                  :step="5"
                  class="w-16"
                  @change="(v: number | string | null) => updateSelectedCamera({ userScale: Number(v ?? 100) / 100 })"
                />
              </label>
              <select
                :value="selectedCameraClip.easing"
                class="field h-[24px] px-1.5 text-[11px]"
                title="过渡缓动"
                @change="(e) => updateSelectedCamera({ easing: (e.target as HTMLSelectElement).value as DirectorEasing })"
              >
                <option v-for="eo in EASING_OPTIONS" :key="eo.value" :value="eo.value">{{ eo.label }}</option>
              </select>
              <a-button size="small" type="text" @click="captureCameraIntoSelectedClip">
                <Camera :size="11" />
                <span>捕获当前视角</span>
              </a-button>
            </template>

            <!-- 卡片动效专属参数 -->
            <template v-else-if="getClipActionType(selectedCameraClip) === 'card-anim'">
              <label class="flex items-center gap-1">
                <span class="text-ui-400">倍速</span>
                <a-input-number
                  :value="selectedCameraClip.animSpeed ?? 1"
                  size="small"
                  :min="0.1"
                  :max="5"
                  :step="0.1"
                  class="w-16"
                  @change="(v: number | string | null) => updateSelectedCamera({ animSpeed: Number(v ?? 1) })"
                />
              </label>
              <label class="flex items-center gap-1">
                <span class="text-ui-400">偏移帧</span>
                <a-input-number
                  :value="msToFrame(selectedCameraClip.animOffsetMs ?? 0, timeline.fps)"
                  size="small"
                  :min="0"
                  class="w-16"
                  @change="(v: number | string | null) => updateSelectedCamera({ animOffsetMs: frameToMs(Number(v ?? 0), timeline.fps) })"
                />
              </label>
            </template>

            <a-button size="small" type="text" danger class="ml-auto" @click="deleteSelectedClip">
              <Trash2 :size="12" />
            </a-button>
          </div>

          <div
            v-else-if="selectedSubtitleClip"
            class="flex items-center gap-2 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1.5 text-[11px]"
          >
            <a-input
              size="small"
              :value="selectedSubtitleClip.text"
              placeholder="输入字幕内容"
              @change="(e: Event) => updateSelectedSubtitle({ text: (e.target as HTMLInputElement).value })"
            />
            <a-button size="small" type="text" danger @click="deleteSelectedClip">
              <Trash2 :size="12" />
            </a-button>
          </div>

          <div
            v-else-if="selectedAudioClip"
            class="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1.5 text-[11px] text-ui-200"
          >
            <a-input
              size="small"
              class="w-28"
              :value="selectedAudioClip.label"
              placeholder="名称"
              @change="(e: Event) => updateSelectedAudio({ label: (e.target as HTMLInputElement).value })"
            />
            <a-input
              size="small"
              class="min-w-[160px] flex-1"
              :value="selectedAudioClip.url"
              placeholder="粘贴音频 URL 或本地素材路径（/api/media/...）"
              @change="(e: Event) => updateSelectedAudio({ url: (e.target as HTMLInputElement).value })"
            />
            <label class="flex items-center gap-1">
              <span class="text-ui-400">音量</span>
              <a-input-number
                :value="Math.round(selectedAudioClip.volume * 100)"
                size="small"
                :min="0"
                :max="200"
                :step="5"
                class="w-16"
                @change="(v: number | string | null) => updateSelectedAudio({ volume: Number(v ?? 100) / 100 })"
              />
            </label>
            <label v-if="selectedAudioClip.track === 'bgm'" class="flex items-center gap-1">
              <a-switch
                :checked="Boolean(selectedAudioClip.ducking)"
                size="small"
                @change="(v: boolean | string | number) => updateSelectedAudio({ ducking: Boolean(v) })"
              />
              <span>人声闪避</span>
            </label>
            <a-button size="small" type="text" danger @click="deleteSelectedClip">
              <Trash2 :size="12" />
            </a-button>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
