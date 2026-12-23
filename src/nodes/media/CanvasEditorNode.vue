<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Camera, Sparkles, Type, Music, Play, Pause, SkipBack, Maximize2, Minimize2, Eye, EyeOff, Volume2, VolumeX, RefreshCw, Eraser, ExternalLink, Link2, Download, Loader2, Folder, Subtitles } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import StoryboardSubtitleModal, {
  DEFAULT_SUBTITLE_STYLE,
  type StoryboardSubtitleStyle,
  type SubtitleAspectRatio,
} from '@/components/StoryboardSubtitleModal.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { cleanBaseUrl } from '@/services/http'
import { clearCanvasEditorProjectApi, syncCanvasEditorFile } from '@/services/cloudApi'
import { uploadMediaCacheFile } from '@/services/mediaApi'
import type { GraphNodeData } from '@/types/graph'
import { active, emptyBoard, end, lanes, round, type Board, type Clip, type Lane } from '@/utils/canvasTimeline'
import { drawStage } from '@/utils/canvasStage'
import { createCanvasVideo } from '@/utils/canvasVideo'
import { canvasBoardToShots, shotsToCanvasBoard } from '@/utils/canvasBridge'
import {
  createMotionCanvasClipRenderer,
  type CanvasShotItem,
  type MotionCanvasClipRenderer,
} from '@/utils/motionCanvasRuntime'

const props = defineProps<{id:string; data:GraphNodeData; selected?:boolean}>()
const icons = {camera:Camera, animation:Sparkles, text:Type, audio:Music}
type CanvasAspectRatio = '16:9' | '4:3' | '3:4' | '9:16'
const ASPECT_OPTIONS: CanvasAspectRatio[] = ['16:9', '4:3', '3:4', '9:16']
const sizes: Record<string, [number, number]> = {'16:9':[1280,720],'9:16':[720,1280],'1:1':[960,960],'4:3':[1200,900],'3:4':[900,1200]}
const graph = useGraphStore()
const projects = useProjectStore()
const settings = useSettingsStore()
const toast = useToastStore()
const confirm = useConfirmStore()
let fileSyncTimer: ReturnType<typeof setTimeout> | null = null
let diskPollTimer: ReturnType<typeof setInterval> | null = null
let isForceWriting = false
const syncDirPath = ref('')
const projectDirName = ref('')
const clearing = ref(false)
const projectDirFullPath = computed(() => {
  if (!projectDirName.value) return ''
  if (!syncDirPath.value) return projectDirName.value
  const sep = syncDirPath.value.includes('\\') ? '\\' : '/'
  return `${syncDirPath.value.replace(/[\\/]+$/, '')}${sep}${projectDirName.value}`
})

const previewUrl = computed(() => {
  const origin =
    typeof window !== 'undefined' && /^https?:/i.test(window.location.protocol)
      ? window.location.origin
      : 'http://127.0.0.1:5183'
  return `${origin}/?canvasPreview=${encodeURIComponent(props.id)}`
})

function openBrowserPreview() {
  scheduleSyncBoardToFile(false)
  window.open(previewUrl.value, '_blank', 'noopener,noreferrer')
}

async function copyPreviewUrl() {
  scheduleSyncBoardToFile(false)
  try {
    await navigator.clipboard.writeText(previewUrl.value)
    toast.push('success', '已复制预览链接')
  } catch {
    toast.push('error', '复制失败')
  }
}

function scheduleSyncBoardToFile(forceWrite = true) {
  if (fileSyncTimer) clearTimeout(fileSyncTimer)
  if (forceWrite) isForceWriting = true
  fileSyncTimer = setTimeout(() => {
    fileSyncTimer = null
    void syncCanvasEditorFile(settings.normalizedUrl, {
      nodeId: props.id,
      nodeTitle: props.data.title,
      workflowName: projects.active?.name,
      timelineJson: JSON.stringify(board.value),
      forceWrite,
    })
      .then((res) => {
        if (!res.ok) return
        if (res.dirPath) syncDirPath.value = res.dirPath
        if (typeof res.projectDirName === 'string') {
          projectDirName.value = res.projectDirName
        }
        // 首次挂载/被动同步时，若磁盘已有更新的 timeline.json（例如外部 AI 编辑或重开页面），回填到画布节点
        if (!forceWrite && res.timelineJson && res.timelineJson !== JSON.stringify(board.value)) {
          graph.updateWidget(props.id, 'timelineJson', res.timelineJson)
        }
      })
      .catch(() => {
        /* ignore background sync errors */
      })
      .finally(() => {
        if (forceWrite) isForceWriting = false
      })
  }, 260)
}

/** 兜底从后端读取磁盘最新 timeline.json（与浏览器预览页同源，防止后端重启或 Windows fs.watch 漏事件导致编辑台不同步） */
async function pullTimelineFromDisk() {
  if (isForceWriting || fileSyncTimer) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  try {
    const api = cleanBaseUrl(settings.normalizedUrl)
    const resp = await fetch(
      `${api}/api/canvas-editor/timeline/${encodeURIComponent(props.id)}?_=${Date.now()}`,
      { cache: 'no-store' },
    )
    if (!resp.ok) return
    const data = (await resp.json()) as {
      ok?: boolean
      dirPath?: string
      projectDirName?: string
      board?: Board
    }
    if (!data.ok || !data.board) return
    if (data.dirPath && data.dirPath !== syncDirPath.value) {
      syncDirPath.value = data.dirPath
    }
    if (typeof data.projectDirName === 'string' && data.projectDirName !== projectDirName.value) {
      projectDirName.value = data.projectDirName
    }
    const normalized = normalizeBoardPayload(data.board)
    const nextRaw = JSON.stringify(normalized)
    if (nextRaw !== JSON.stringify(board.value)) {
      graph.updateWidget(props.id, 'timelineJson', nextRaw)
    }
  } catch {
    /* ignore background poll errors */
  }
}
const workspace = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()
const timeline = ref<HTMLElement>()
const fullscreen = ref(false)
const board = ref<Board>(emptyBoard())
const selectedTrack = ref('')
const selectedClip = ref('')
const volumePopoverTrackId = ref<string | null>(null)
function closeVolumePopover() {
  volumePopoverTrackId.value = null
}
function handleGlobalPointerDown(e: PointerEvent) {
  if (!volumePopoverTrackId.value) return
  const target = e.target as HTMLElement | null
  if (target?.closest('[data-volume-popover]')) return
  volumePopoverTrackId.value = null
}
const track = computed(()=>board.value.tracks.find(t=>t.id===selectedTrack.value))
const clip = computed(()=>track.value?.clips.find(c=>c.id===selectedClip.value))
const clock = ref(0)
const playing = ref(false)
const zoom = ref(46)
const duration = computed(()=>Math.max(0,...board.value.tracks.flatMap(t=>t.clips.map(end))))
const span = computed(()=>Math.max(16,Math.ceil(duration.value)+4))
const dimensions = computed(()=>sizes[board.value.aspect] ?? sizes['16:9'])
const selectedAspect = computed<CanvasAspectRatio>({
  get: () => {
    const raw = board.value.aspect as CanvasAspectRatio
    return ASPECT_OPTIONS.includes(raw) ? raw : '16:9'
  },
  set: (next) => {
    if (!ASPECT_OPTIONS.includes(next) || board.value.aspect === next) return
    board.value.aspect = next
    destroyMcRenderers()
    save()
  },
})
const subtitleModalOpen = ref(false)
const subtitleStyle = computed<StoryboardSubtitleStyle>({
  get: () => ({ ...DEFAULT_SUBTITLE_STYLE, ...(board.value.subtitleStyle ?? {}) }),
  set: (next) => {
    board.value.subtitleStyle = { ...next }
    save()
    paint()
  },
})
const subtitleAspectRatio = computed<SubtitleAspectRatio>(() => {
  const a = board.value.aspect
  return a === '16:9' || a === '4:3' || a === '3:4' || a === '9:16' ? a : '16:9'
})
const sampleSubtitleText = computed(() => {
  for (const row of board.value.tracks) {
    if (row.kind !== 'text') continue
    const first = row.clips.find((c) => c.type === '字幕' && c.text.trim())
    if (first) return first.text.trim()
  }
  return '这是 Canvas 编辑台字幕样式预览'
})
async function clearBoard() {
  if (clearing.value) return
  if (document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {})
  }
  const targetDir = projectDirName.value.trim()
  const ok = await confirm.ask({
    title: '清空当前工程？',
    message: targetDir
      ? `将清空当前时间轴上的所有轨道和片段，并删除目录「${targetDir}」，无法恢复。`
      : '将清空当前时间轴上的所有轨道和片段，无法恢复。',
    confirmLabel: '清空',
    danger: true,
  })
  if (!ok) return

  if (fileSyncTimer) {
    clearTimeout(fileSyncTimer)
    fileSyncTimer = null
  }
  isForceWriting = true
  clearing.value = true
  try {
    seek(0)
    destroyMcRenderers()
    videos.forEach((video) => video.dispose())
    videos.clear()
    images.forEach((img) => {
      img.onload = null
      img.onerror = null
    })
    images.clear()

    const nextBoard: Board = { ...emptyBoard(), aspect: board.value.aspect }
    const nextRaw = JSON.stringify(nextBoard)
    const res = await clearCanvasEditorProjectApi(settings.normalizedUrl, {
      nodeId: props.id,
      nodeTitle: props.data.title,
      workflowName: projects.active?.name,
      dirName: targetDir || undefined,
      timelineJson: nextRaw,
    })

    board.value = nextBoard
    select(board.value.tracks[0])
    timeline.value?.scrollTo(0, 0)
    graph.updateWidget(props.id, 'timelineJson', nextRaw)
    pushBoardToUpstreamStoryboard()

    if (res.ok) {
      if (res.dirPath) syncDirPath.value = res.dirPath
      projectDirName.value = res.projectDirName ?? ''
      if (res.deletedDirName) {
        toast.push('success', `已清空并删除目录「${res.deletedDirName}」`)
      }
    } else {
      scheduleSyncBoardToFile(true)
      toast.push('error', res.error || '清空目录失败')
    }
  } catch (err) {
    toast.push('error', err instanceof Error ? err.message : '清空失败')
  } finally {
    isForceWriting = false
    clearing.value = false
  }
}
const tick = computed(()=>zoom.value<30?5:zoom.value<54?2:1)
const images = new Map<string,HTMLImageElement>()
const videos = new Map<string,ReturnType<typeof createCanvasVideo>>()
const sounds = new Map<string,HTMLAudioElement>()
const mcRenderers = new Map<
  string,
  { sig: string; renderer?: MotionCanvasClipRenderer; loading: boolean; error?: string }
>()
const locationOf = (src: string) => {
  const raw = String(src || '').trim()
  if (!raw) return ''
  if (/^(https?:|data:|blob:)/i.test(raw)) return raw
  const api = cleanBaseUrl(settings.normalizedUrl)
  if (raw.startsWith('/api/') || raw.startsWith('/media/')) return `${api}${raw}`
  if (/^[A-Za-z]:[\\/]/.test(raw) || (raw.startsWith('/') && !raw.startsWith('//'))) {
    return `${api}/api/local-file?path=${encodeURIComponent(raw)}`
  }
  if (syncDirPath.value) {
    const sep = syncDirPath.value.includes('\\') ? '\\' : '/'
    const full = `${syncDirPath.value.replace(/[\\/]+$/, '')}${sep}${raw.replace(/^[\\/]+/, '')}`
    return `${api}/api/local-file?path=${encodeURIComponent(full)}`
  }
  return `${api}/${raw.replace(/^\//, '')}`
}

/* ── 上游「编排」口打通（实时接收分镜-canvas 或其它编排输出） ── */
const upstreamTimelineSource = computed(() => {
  const edge = graph.edges.find(
    (e) => e.target === props.id && (e.targetHandle === 'arrangement' || e.targetHandle === 'timeline'),
  )
  if (!edge) return null
  const src = graph.nodes.find((n) => n.id === edge.source)
  if (!src) return null
  return { node: src, edge }
})

const upstreamArrangementJson = computed(() => {
  const hit = upstreamTimelineSource.value
  if (!hit) return ''
  const src = hit.node
  if (src.data.kind === 'canvas-storyboard') {
    const rawItems = String(src.data.widgets?.items ?? '').trim()
    let parsed: CanvasShotItem[] = []
    if (rawItems) {
      try {
        const arr = JSON.parse(rawItems) as CanvasShotItem[]
        if (Array.isArray(arr)) parsed = arr
      } catch {
        parsed = []
      }
    }
    return JSON.stringify(
      shotsToCanvasBoard({
        title: src.data.title || '分镜-canvas',
        sourceNodeId: src.id,
        items: parsed,
        aspectRatio: String(src.data.widgets?.aspectRatio ?? '') || undefined,
        resolution: String(src.data.widgets?.resolution ?? '1920x1080'),
        fps: Number(src.data.widgets?.fps ?? 30) || 30,
        background: String(src.data.widgets?.background ?? '') || undefined,
        bgmUrl: String(src.data.widgets?.bgmUrl ?? '') || undefined,
        bgmVolume: Number(src.data.widgets?.bgmVolume ?? 0.22),
        sfxVolume: Number(src.data.widgets?.sfxVolume ?? 0.6),
        subtitleGapMs: Number(src.data.widgets?.subtitleGapMs ?? 200),
        apiBaseUrl: settings.normalizedUrl,
      }),
    )
  }
  const out = src.data.outputs?.timeline || src.data.outputs?.TEXT || ''
  return typeof out === 'string' ? out.trim() : ''
})

let lastAppliedUpstreamJson = ''
let syncingFromUpstream = false

function pushBoardToUpstreamStoryboard() {
  if (syncingFromUpstream) return
  const hit = upstreamTimelineSource.value
  if (!hit || hit.node.data.kind !== 'canvas-storyboard') return
  const src = hit.node
  let existingItems: CanvasShotItem[] = []
  try {
    const raw = String(src.data.widgets?.items ?? '').trim()
    if (raw) {
      const arr = JSON.parse(raw) as CanvasShotItem[]
      if (Array.isArray(arr)) existingItems = arr
    }
  } catch {
    existingItems = []
  }

  const synced = canvasBoardToShots(board.value, existingItems)
  const nextItemsJson = JSON.stringify(synced.items)
  const prevItemsJson = String(src.data.widgets?.items ?? '')

  // 预先计算写回后上游会生成的编排签名，避免触发回环覆盖
  const nextUpstreamAspect = ASPECT_OPTIONS.includes(board.value.aspect as CanvasAspectRatio)
    ? board.value.aspect
    : undefined
  lastAppliedUpstreamJson = JSON.stringify(
    shotsToCanvasBoard({
      title: src.data.title || '分镜-canvas',
      sourceNodeId: src.id,
      items: synced.items,
      aspectRatio: nextUpstreamAspect ?? (String(src.data.widgets?.aspectRatio ?? '') || undefined),
      resolution: synced.resolution,
      fps: synced.fps,
      background: String(src.data.widgets?.background ?? '') || undefined,
      bgmUrl: synced.bgmUrl || undefined,
      bgmVolume: synced.bgmVolume ?? Number(src.data.widgets?.bgmVolume ?? 0.22),
      sfxVolume: Number(src.data.widgets?.sfxVolume ?? 0.6),
      subtitleGapMs: Number(src.data.widgets?.subtitleGapMs ?? 200),
      apiBaseUrl: settings.normalizedUrl,
    }),
  )

  if (nextItemsJson !== prevItemsJson) {
    graph.updateWidget(src.id, 'items', nextItemsJson)
  }
  if (nextUpstreamAspect && nextUpstreamAspect !== String(src.data.widgets?.aspectRatio ?? '')) {
    graph.updateWidget(src.id, 'aspectRatio', nextUpstreamAspect)
  }
  if (synced.resolution !== String(src.data.widgets?.resolution ?? '1920x1080')) {
    graph.updateWidget(src.id, 'resolution', synced.resolution)
  }
  if (synced.bgmUrl !== String(src.data.widgets?.bgmUrl ?? '')) {
    graph.updateWidget(src.id, 'bgmUrl', synced.bgmUrl)
  }
  if (
    synced.bgmVolume !== undefined &&
    Math.abs(synced.bgmVolume - Number(src.data.widgets?.bgmVolume ?? 0.22)) > 0.005
  ) {
    graph.updateWidget(src.id, 'bgmVolume', synced.bgmVolume)
  }
}

function applyUpstreamArrangement(rawJson: string, force = false) {
  if (!rawJson) return
  if (!force && rawJson === lastAppliedUpstreamJson) return
  try {
    const next = JSON.parse(rawJson) as Board
    if (!Array.isArray(next.tracks) || !sizes[next.aspect]) return
    lastAppliedUpstreamJson = rawJson

    // 保留用户在编辑台中手动添加的视角轨道片段，避免上游改镜时丢失运镜编排
    const existingCameraTracks = board.value.tracks.filter(
      (t) => t.kind === 'camera' && t.clips.length > 0,
    )
    if (existingCameraTracks.length > 0) {
      const nextCamIdx = next.tracks.findIndex((t) => t.kind === 'camera')
      if (nextCamIdx >= 0 && next.tracks[nextCamIdx].clips.length === 0) {
        next.tracks[nextCamIdx] = existingCameraTracks[0]
      }
    }

    syncingFromUpstream = true
    try {
      stop()
      destroyMcRenderers()
      board.value = next
      select(next.tracks.find((t) => t.clips.length > 0) ?? next.tracks[0])
      clock.value = Math.min(clock.value, duration.value)
      graph.updateWidget(props.id, 'timelineJson', JSON.stringify(board.value))
    } finally {
      syncingFromUpstream = false
    }
  } catch {
    /* ignore malformed upstream JSON */
  }
}

watch(
  upstreamArrangementJson,
  (raw) => {
    if (!raw) return
    // 若上游分镜-canvas 为空，但当前编辑台已有非演示工程的自定义片段，则反向同步给上游
    const hit = upstreamTimelineSource.value
    if (hit?.node.data.kind === 'canvas-storyboard') {
      const upstreamEmpty = !String(hit.node.data.widgets?.items ?? '').trim() ||
        String(hit.node.data.widgets?.items ?? '').trim() === '[]'
      const localHasUserClips = board.value.tracks.some((t) => t.kind === 'animation' && t.clips.length > 0)
      if (upstreamEmpty && localHasUserClips) {
        pushBoardToUpstreamStoryboard()
        return
      }
    }
    applyUpstreamArrangement(raw, false)
  },
  { immediate: true },
)

function destroyMcRenderers() {
  mcRenderers.forEach((entry) => entry.renderer?.destroy())
  mcRenderers.clear()
}

function motionCanvasFor(c: Clip, localTime: number): HTMLCanvasElement | undefined {
  const code = c.code?.trim()
  if (!code) return undefined
  const [w, h] = dimensions.value
  const fps = board.value.fps ?? 30
  const sig = `${code}|${w}x${h}|${fps}|${board.value.background ?? ''}`
  const existing = mcRenderers.get(c.id)
  if (existing && existing.sig === sig) {
    if (existing.renderer) {
      existing.renderer.seekSec(localTime)
      return existing.renderer.canvas
    }
    return undefined
  }
  existing?.renderer?.destroy()
  const entry: { sig: string; renderer?: MotionCanvasClipRenderer; loading: boolean; error?: string } = {
    sig,
    loading: true,
  }
  mcRenderers.set(c.id, entry)
  void createMotionCanvasClipRenderer({
    apiBaseUrl: settings.normalizedUrl,
    name: c.text || 'MotionCanvas',
    code,
    width: w,
    height: h,
    fps,
    durationSec: c.duration,
    animated: c.animated !== false,
    cues: c.cues,
    triggers: c.triggers,
    background: board.value.background ?? null,
    onFrameReady: () => paint(),
    onError: (msg) => {
      entry.error = msg
    },
  })
    .then((renderer) => {
      if (mcRenderers.get(c.id) !== entry) {
        renderer.destroy()
        return
      }
      entry.renderer = renderer
      entry.loading = false
      renderer.seekSec(Math.max(0, clock.value - c.start))
      paint()
    })
    .catch((err) => {
      entry.loading = false
      entry.error = err instanceof Error ? err.message : String(err)
    })
  return undefined
}

function videoFor(clip: Clip, localTime: number) {
  const url = locationOf(clip.src)
  let video = videos.get(clip.id)
  if (video?.url !== url) {
    video?.dispose()
    video = createCanvasVideo(url, paint, () => toast.push('error', '视频播放失败'))
    videos.set(clip.id, video)
  }
  return video.frameAt((clip.trimStartSec ?? 0) + localTime, playing.value)
}
const timeLabel = (s:number)=>Math.floor(s/60).toString().padStart(2,'0')+':'+(Math.floor(s*100)%6000/100).toFixed(2).padStart(5,'0')

let frame=0
let audioCtx: AudioContext | null = null
let recordDest: MediaStreamAudioDestinationNode | null = null
let activeRecorder: MediaRecorder | null = null
let activeExportJobId = ''
let exportPollTimer: ReturnType<typeof setInterval> | null = null
let recordChunks: BlobPart[] = []
const exporting = ref(false)
const exportPercent = ref(0)
const exportMessage = ref('')
const soundGains = new Map<string, GainNode>()

function ensureAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return null
    if (!audioCtx) audioCtx = new AudioCtx()
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {})
    }
    return audioCtx
  } catch {
    return null
  }
}

function ensureAudioGainNode(clipId: string, audio: HTMLAudioElement): GainNode | null {
  const existing = soundGains.get(clipId)
  if (existing) return existing
  try {
    const ctx = ensureAudioContext()
    if (!ctx) return null
    const source = ctx.createMediaElementSource(audio)
    const gain = ctx.createGain()
    source.connect(gain)
    gain.connect(ctx.destination)
    if (recordDest) {
      gain.connect(recordDest)
    }
    soundGains.set(clipId, gain)
    return gain
  } catch {
    return null
  }
}

function applySoundGain(clipId: string, audio: HTMLAudioElement, gainValue: number) {
  const safe = Math.max(0, Math.min(4, gainValue))
  const gainNode = soundGains.get(clipId) ?? ensureAudioGainNode(clipId, audio)
  if (gainNode && audioCtx) {
    audio.volume = 1
    gainNode.gain.setValueAtTime(safe, audioCtx.currentTime)
  } else {
    audio.volume = Math.max(0, Math.min(1, safe))
  }
}

function disposeSoundEntry(clipId: string) {
  const audio = sounds.get(clipId)
  if (audio) {
    audio.pause()
    sounds.delete(clipId)
  }
  const gainNode = soundGains.get(clipId)
  if (gainNode) {
    try {
      gainNode.disconnect()
    } catch {
      /* ignore */
    }
    soundGains.delete(clipId)
  }
}

function trackVolume(row: Lane): number {
  if (row.muted) return 0
  return Math.max(0, Math.min(200, Math.round(row.volume ?? 100)))
}

const masterVolume = ref(100)
const masterMuted = ref(false)
const masterGain = computed(() =>
  masterMuted.value ? 0 : Math.max(0, Math.min(2, masterVolume.value / 100)),
)
const draggingPlayhead = ref(false)

function applyLiveAudioVolume(row: Lane) {
  const trackGain = row.muted ? 0 : Math.max(0, Math.min(2, (row.volume ?? 100) / 100))
  for (const c of row.clips) {
    const sound = sounds.get(c.id)
    if (sound) {
      applySoundGain(c.id, sound, masterGain.value * trackGain * Math.max(0, Math.min(2, (c.volume ?? 100) / 100)))
    }
  }
}

function applyAllLiveAudioVolumes() {
  for (const lane of board.value.tracks) {
    if (lane.kind !== 'audio') continue
    applyLiveAudioVolume(lane)
  }
}

function onMasterVolumeInput() {
  if (masterVolume.value > 0 && masterMuted.value) {
    masterMuted.value = false
  }
  applyAllLiveAudioVolumes()
}

function toggleMasterMute() {
  masterMuted.value = !masterMuted.value
  if (!masterMuted.value && masterVolume.value === 0) {
    masterVolume.value = 100
  }
  applyAllLiveAudioVolumes()
}

function setTrackVolume(row: Lane, val: number | [number, number]) {
  const num = Math.max(0, Math.min(200, Math.round(Array.isArray(val) ? val[0] : val)))
  row.volume = num
  row.muted = num === 0
  applyLiveAudioVolume(row)
}

function toggleTrackMute(row: Lane) {
  if (row.muted || (row.volume ?? 100) === 0) {
    row.muted = false
    if ((row.volume ?? 100) === 0) row.volume = 100
  } else {
    row.muted = true
  }
  applyLiveAudioVolume(row)
  save()
}

function toggleTrackVisibility(row: Lane) {
  row.muted = !row.muted
  save()
}
function save() {
  graph.updateWidget(props.id, 'timelineJson', JSON.stringify(board.value))
  pushBoardToUpstreamStoryboard()
  scheduleSyncBoardToFile(true)
}
function normalizeBoardPayload(raw: unknown): Board {
  const parsed = (typeof raw === 'string' ? (raw.trim() ? JSON.parse(raw) : emptyBoard()) : raw) as Partial<Board>
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tracks)) {
    throw new Error('invalid board')
  }
  const aspect = parsed.aspect && sizes[parsed.aspect] ? parsed.aspect : '16:9'
  const tracks = parsed.tracks
    .filter((t): t is Lane => Boolean(t && typeof t === 'object' && lanes[t.kind]))
    .map((t) => ({
      ...t,
      clips: Array.isArray(t.clips) ? t.clips : [],
    }))
  return {
    ...parsed,
    aspect,
    tracks: tracks.length > 0 ? tracks : emptyBoard().tracks,
  } as Board
}

watch(()=>props.data.widgets.timelineJson, value=>{
  if (value===JSON.stringify(board.value)) return
  stop()
  try {
    const next = normalizeBoardPayload(value)
    board.value=next
    if (!track.value) select(next.tracks[0])
    clock.value=Math.min(clock.value,duration.value)
  } catch {
    toast.push('error','无法读取 Canvas 时间轴')
  }
},{immediate:true})

function select(t?:Lane,c?:Clip) {
  selectedTrack.value=t?.id??''
  selectedClip.value=c?.id??''
}
function reveal() {
  const el=timeline.value
  if(!el)return
  const x=clock.value*zoom.value
  if(x<el.scrollLeft||x>el.scrollLeft+el.clientWidth-224)el.scrollLeft=Math.max(0,x-60)
}
function scrub(e:MouseEvent,t?:Lane) {
  const el=e.currentTarget as HTMLElement
  const x=(e.clientX-el.getBoundingClientRect().left)/el.getBoundingClientRect().width
  if(t)select(t)
  seek(round(x*span.value))
}

function clientXToTimelineSec(clientX: number): number {
  const el = timeline.value
  if (!el) return 0
  const rect = el.getBoundingClientRect()
  const scaleX = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1
  const localX = (clientX - rect.left) / scaleX + el.scrollLeft - 202
  const maxTime = Math.max(span.value, duration.value)
  return round(Math.max(0, Math.min(maxTime, localX / zoom.value)))
}

function startPlayheadDrag(e: PointerEvent) {
  if (e.button !== 0) return
  stop()
  draggingPlayhead.value = true
  clock.value = clientXToTimelineSec(e.clientX)

  const onMove = (ev: PointerEvent) => {
    clock.value = clientXToTimelineSec(ev.clientX)
  }
  const onUp = () => {
    draggingPlayhead.value = false
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}

function handleTimelineWheel(e: WheelEvent) {
  const el = timeline.value
  if (!el) return
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault()
    e.stopPropagation()
    const rect = el.getBoundingClientRect()
    const scaleX = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1
    const pointerOffsetX = (e.clientX - rect.left) / scaleX - 202
    const prevZoom = zoom.value
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
    const nextZoom = Math.max(10, Math.min(120, Math.round(prevZoom * factor)))
    if (nextZoom === prevZoom) return
    const anchorTime = pointerOffsetX >= 0 ? (el.scrollLeft + pointerOffsetX) / prevZoom : null
    zoom.value = nextZoom
    if (anchorTime !== null) {
      requestAnimationFrame(() => {
        if (!timeline.value) return
        timeline.value.scrollLeft = Math.max(0, anchorTime * nextZoom - pointerOffsetX)
      })
    }
    return
  }
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
  if (delta !== 0) {
    e.preventDefault()
    e.stopPropagation()
    el.scrollLeft += delta
  }
}

function imageFor(src:string) {
  const url=locationOf(src)
  if(!images.has(url)){
    const image=new Image()
    image.crossOrigin='anonymous'
    images.set(url,image)
    image.onload=paint
    image.onerror=()=>{
      // syncDirPath 尚未同步到位时先静默，等 dirPath 到位后会自动清空缓存并重绘
      if (syncDirPath.value) toast.push('error','图片加载失败')
    }
    image.src=url
  }
  return images.get(url)!
}
function paint() {
  if (canvas.value) {
    const layers = active(board.value, clock.value)
    for (const [id, video] of videos) {
      if (layers.some(({clip}) => clip.id === id && clip.src && (clip.shotType === 'video' || clip.type === '视频'))) continue
      video.dispose()
      videos.delete(id)
    }
    drawStage(canvas.value, layers, imageFor, {
      motionCanvasFor,
      videoFor,
      subtitleStyle: subtitleStyle.value,
    })
  }
}
watch(board,paint,{deep:true,flush:'post'})
watch(dimensions,()=>{destroyMcRenderers();paint()},{flush:'post'})
watch(clock,paint,{flush:'post'})
function stop() {
  cancelAnimationFrame(frame)
  playing.value=false
  videos.forEach(video=>video.pause())
  Array.from(sounds.keys()).forEach(disposeSoundEntry)
}
function seek(time:number) {
  stop()
  clock.value=Math.max(0,time)
}
function syncNodeVideoOutput(videoUrl?: string) {
  const node = graph.nodes.find((n) => n.id === props.id)
  if (!node) return
  const prev = node.data.outputs ?? {}
  if (videoUrl) {
    node.data.outputs = { ...prev, VIDEO: videoUrl }
  }
}

function pickRecorderMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ]
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return mime
    }
  }
  return ''
}

function finishActiveRecorder() {
  const rec = activeRecorder
  activeRecorder = null
  if (rec && rec.state !== 'inactive') {
    try {
      rec.stop()
    } catch {
      /* ignore */
    }
  }
}

function stopExportPoll() {
  if (exportPollTimer) {
    clearInterval(exportPollTimer)
    exportPollTimer = null
  }
}

function cancelVideoExport() {
  if (!exporting.value) return
  exporting.value = false
  exportPercent.value = 0
  exportMessage.value = ''
  stopExportPoll()
  if (activeExportJobId) {
    const jobId = activeExportJobId
    activeExportJobId = ''
    const api = cleanBaseUrl(settings.normalizedUrl)
    void fetch(`${api}/api/motion-canvas/render-mp4-parallel/abort?jobId=${encodeURIComponent(jobId)}`, {
      method: 'POST',
    }).catch(() => {})
  }
  stop()
  finishActiveRecorder()
  recordChunks = []
  recordDest = null
  toast.push('info', '已取消导出')
}

async function exportVideoViaGpuParallel(): Promise<boolean> {
  const api = cleanBaseUrl(settings.normalizedUrl)
  const appOrigin =
    typeof window !== 'undefined' && /^https?:/i.test(window.location.protocol)
      ? window.location.origin
      : 'http://127.0.0.1:5183'

  const startResp = await fetch(`${api}/api/canvas-editor/export-mp4`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nodeId: props.id,
      nodeTitle: props.data.title,
      workflowName: projects.active?.name,
      timelineJson: JSON.stringify(board.value),
      appOrigin,
      masterVolume: masterMuted.value ? 0 : masterVolume.value,
    }),
  })
  const startData = (await startResp.json().catch(() => ({}))) as {
    ok?: boolean
    jobId?: string
    progress?: number
    message?: string
    workerCount?: number
    error?: string
  }
  if (!startResp.ok || !startData.jobId) {
    // 若未检测到 Chrome/Edge，返回 false 以回退到浏览器本地录制
    if (startData.error && /未检测到本机 Chrome|无法启动多进程渲染/.test(startData.error)) {
      return false
    }
    throw new Error(startData.error || `启动 GPU 并发导出失败 (${startResp.status})`)
  }

  const jobId = startData.jobId
  activeExportJobId = jobId
  exportPercent.value = Math.max(2, Number(startData.progress ?? 4))
  exportMessage.value = startData.message || `已启动 ${startData.workerCount ?? 2} 进程 GPU 并发导出…`

  await new Promise<void>((resolve, reject) => {
    let finished = false
    const done = (fn: () => void) => {
      if (finished) return
      finished = true
      stopExportPoll()
      fn()
    }
    exportPollTimer = setInterval(async () => {
      if (!exporting.value || activeExportJobId !== jobId) {
        done(() => resolve())
        return
      }
      try {
        const stResp = await fetch(
          `${api}/api/motion-canvas/render-mp4-parallel/status?jobId=${encodeURIComponent(jobId)}&_=${Date.now()}`,
          { cache: 'no-store' },
        )
        const st = (await stResp.json().catch(() => ({}))) as {
          status?: string
          progress?: number
          message?: string
          url?: string
          error?: string
        }
        if (!stResp.ok) {
          done(() => reject(new Error(st.error || `查询导出进度失败 (${stResp.status})`)))
          return
        }
        if (typeof st.progress === 'number') {
          exportPercent.value = Math.max(exportPercent.value, Math.min(99, Math.round(st.progress)))
        }
        if (st.message) exportMessage.value = st.message
        if (st.status === 'done' && st.url) {
          exportPercent.value = 100
          graph.updateWidget(props.id, 'videoUrl', st.url)
          syncNodeVideoOutput(st.url)
          toast.push('success', st.message || '已导出视频到下游')
          done(() => resolve())
        } else if (st.status === 'error') {
          done(() => reject(new Error(st.error || 'GPU 并发导出失败')))
        } else if (st.status === 'aborted') {
          done(() => resolve())
        }
      } catch (err) {
        done(() => reject(err instanceof Error ? err : new Error(String(err))))
      }
    }, 350)
  })

  activeExportJobId = ''
  return true
}

async function exportVideoToDownstream() {
  if (exporting.value) {
    cancelVideoExport()
    return
  }
  if (!duration.value || duration.value <= 0) {
    toast.push('info', '当前时间轴为空，无法导出')
    return
  }

  stop()
  exporting.value = true
  exportPercent.value = 2
  exportMessage.value = '正在启动多进程 GPU 并发导出…'

  // 优先走后端多进程 GPU 硬件编码 + FFmpeg 并发无损封装 MP4
  try {
    const usedParallel = await exportVideoViaGpuParallel()
    if (usedParallel) {
      exporting.value = false
      exportPercent.value = 0
      exportMessage.value = ''
      return
    }
  } catch (err) {
    exporting.value = false
    exportPercent.value = 0
    exportMessage.value = ''
    activeExportJobId = ''
    stopExportPoll()
    toast.push('error', err instanceof Error ? err.message : '导出视频失败')
    return
  }

  // 兜底回退：本机无 Chrome/Edge 时使用当前页面 MediaRecorder 实时录制
  const el = canvas.value
  if (!el || typeof el.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
    exporting.value = false
    exportPercent.value = 0
    exportMessage.value = ''
    toast.push('error', '当前环境不支持导出视频')
    return
  }

  exportPercent.value = 0
  exportMessage.value = '正在本地录制导出…'
  recordChunks = []

  const fps = Math.max(15, Math.min(60, Math.round(board.value.fps || 30)))
  const videoStream = el.captureStream(fps)
  const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()]

  const ctx = ensureAudioContext()
  if (ctx) {
    recordDest = ctx.createMediaStreamDestination()
    tracks.push(...recordDest.stream.getAudioTracks())
  }

  const combined = new MediaStream(tracks)
  const mimeType = pickRecorderMimeType()
  let recorder: MediaRecorder
  try {
    recorder = mimeType
      ? new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 6_000_000 })
      : new MediaRecorder(combined)
  } catch (err) {
    exporting.value = false
    recordDest = null
    toast.push('error', `无法创建录制器：${err instanceof Error ? err.message : String(err)}`)
    return
  }

  activeRecorder = recorder
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) recordChunks.push(ev.data)
  }

  const stoppedPromise = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve()
  })

  try {
    recorder.start(250)
  } catch (err) {
    exporting.value = false
    activeRecorder = null
    recordDest = null
    toast.push('error', `启动导出失败：${err instanceof Error ? err.message : String(err)}`)
    return
  }

  clock.value = 0
  paint()
  play(() => {
    if (!exporting.value) return
    exportPercent.value = 100
    finishActiveRecorder()
  })

  await stoppedPromise
  const wasActive = exporting.value
  const chunks = recordChunks
  recordChunks = []
  recordDest = null
  activeRecorder = null

  if (!wasActive) return

  try {
    const finalMime = recorder.mimeType || mimeType || 'video/webm'
    const ext = finalMime.includes('mp4') ? 'mp4' : 'webm'
    const blob = new Blob(chunks, { type: finalMime })
    if (blob.size === 0) {
      throw new Error('导出的视频为空')
    }
    const safeTitle = (props.data.title || 'canvas').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 40)
    const file = new File([blob], `${safeTitle}-${Date.now()}.${ext}`, { type: finalMime })
    const res = await uploadMediaCacheFile(settings.normalizedUrl, file)
    if (!res.ok || !res.url) {
      throw new Error(res.error || '上传视频失败')
    }
    graph.updateWidget(props.id, 'videoUrl', res.url)
    syncNodeVideoOutput(res.url)
    toast.push('success', '已导出视频到下游')
  } catch (err) {
    toast.push('error', err instanceof Error ? err.message : '导出视频失败')
  } finally {
    exporting.value = false
    exportPercent.value = 0
  }
}

function play(onEnded?: () => void) {
  if(playing.value)return stop()
  if(!duration.value)return
  if(clock.value>=duration.value-.01)clock.value=0
  const zero=performance.now()-clock.value*1000
  playing.value=true
  function update() {
    clock.value=Math.min(duration.value,(performance.now()-zero)/1000)
    if (exporting.value && duration.value > 0) {
      exportPercent.value = Math.min(99, Math.round((clock.value / duration.value) * 100))
    }
    if(clock.value>=duration.value){
      stop()
      clock.value=Math.max(0,duration.value-.01)
      onEnded?.()
      return
    }
    const used=new Set<string>()
    for(const {kind,track:lane,clip:c} of active(board.value,clock.value)){
      if(kind!=='audio'||!c.src)continue
      used.add(c.id)
      let sound=sounds.get(c.id)
      const local=clock.value-c.start
      if(!sound){
        const audioUrl = locationOf(c.src)
        if (!audioUrl) continue
        sound=new Audio()
        sound.crossOrigin='anonymous'
        sound.src=audioUrl
        sounds.set(c.id,sound)
        ensureAudioGainNode(c.id, sound)
        sound.currentTime=local
        sound.play().catch(error=>{
          if(error.name!=='AbortError')toast.push('error','音频播放失败')
        })
      }
      const trackGain = lane.muted ? 0 : Math.max(0, Math.min(2, (lane.volume ?? 100) / 100))
      const clipGain = Math.max(0, Math.min(2, (c.volume ?? 100) / 100))
      applySoundGain(c.id, sound, masterGain.value * trackGain * clipGain)
      if(!sound.ended&&sound.readyState>=2&&Math.abs(sound.currentTime-local)>.12)sound.currentTime=local
    }
    Array.from(sounds.keys()).forEach((id)=>{if(!used.has(id))disposeSoundEntry(id)})
    reveal()
    frame=requestAnimationFrame(update)
  }
  update()
}
function syncFull(){fullscreen.value=document.fullscreenElement===workspace.value}
async function toggleFull(){
  try {
    if(fullscreen.value)await document.exitFullscreen()
    else await workspace.value?.requestFullscreen()
  }catch{toast.push('error','当前窗口无法全屏')}
}
watch(syncDirPath, (next, prev) => {
  if (!next || next === prev) return
  images.forEach((img) => {
    img.onload = null
    img.onerror = null
  })
  images.clear()
  videos.forEach((video) => video.dispose())
  videos.clear()
  paint()
})
watch(
  () => [projects.active?.name, props.data.title],
  () => scheduleSyncBoardToFile(false),
)
function handleWindowFocus() {
  void pullTimelineFromDisk()
}
onMounted(()=>{
  document.addEventListener('fullscreenchange',syncFull)
  document.addEventListener('pointerdown', handleGlobalPointerDown, true)
  window.addEventListener('blur', closeVolumePopover)
  window.addEventListener('focus', handleWindowFocus)
  paint()
  syncNodeVideoOutput(String(props.data.widgets?.videoUrl || '').trim() || undefined)
  scheduleSyncBoardToFile(false)
  diskPollTimer = setInterval(() => {
    void pullTimelineFromDisk()
  }, 2500)
})
onBeforeUnmount(()=>{
  if (exporting.value) {
    exporting.value = false
    stopExportPoll()
    if (activeExportJobId) {
      const api = cleanBaseUrl(settings.normalizedUrl)
      void fetch(`${api}/api/motion-canvas/render-mp4-parallel/abort?jobId=${encodeURIComponent(activeExportJobId)}`, {
        method: 'POST',
      }).catch(() => {})
      activeExportJobId = ''
    }
    finishActiveRecorder()
    recordChunks = []
    recordDest = null
  }
  if (fileSyncTimer) {
    clearTimeout(fileSyncTimer)
    fileSyncTimer = null
  }
  if (diskPollTimer) {
    clearInterval(diskPollTimer)
    diskPollTimer = null
  }
  stop()
  destroyMcRenderers()
  videos.forEach(video=>video.dispose())
  videos.clear()
  images.forEach(img=>{img.onload=null;img.onerror=null})
  document.removeEventListener('fullscreenchange',syncFull)
  document.removeEventListener('pointerdown', handleGlobalPointerDown, true)
  window.removeEventListener('blur', closeVolumePopover)
  window.removeEventListener('focus', handleWindowFocus)
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <!-- 多轨编排工作区 -->
      <div ref="workspace" class="nodrag nopan nowheel flex min-h-[650px] flex-1 flex-col gap-2 text-[11px] text-ui-300"
        :class="fullscreen && 'h-screen w-screen bg-ui-850 p-4'" @mousedown.stop @wheel.stop @keydown.stop>
        <!-- 上游编排同步与工程操作栏 -->
        <div class="flex shrink-0 flex-wrap items-center gap-2">
          <!-- 左上角：当前动画目录名 -->
          <a-tooltip v-if="projectDirName" :title="projectDirFullPath">
            <span
              class="inline-flex max-w-[200px] items-center gap-1.5 rounded-md bg-[var(--overlay-soft)] px-2 py-0.5 text-[11px] font-medium text-ui-100"
            >
              <Folder :size="12" class="flex shrink-0 items-center justify-center text-accent" />
              <span class="truncate">{{ projectDirName }}</span>
            </span>
          </a-tooltip>
          <span
            v-if="upstreamTimelineSource"
            class="inline-flex items-center gap-1 rounded-md bg-accent/15 px-2 py-0.5 text-[10px] text-accent-hi"
          >
            <span>已接入编排：{{ upstreamTimelineSource.node.data.title || upstreamTimelineSource.node.id }}</span>
          </span>
          <button
            v-if="upstreamArrangementJson"
            class="flex items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-2 py-1 hover:text-accent"
            title="从上游分镜-canvas 重新拉取最新编排"
            @click="applyUpstreamArrangement(upstreamArrangementJson, true)"
          >
            <RefreshCw :size="11" />
            <span>同步编排</span>
          </button>
          <!-- 字幕样式、导出视频、浏览器预览链接与清空操作 -->
          <div class="ml-auto flex items-center gap-1">
            <a-tooltip title="设置视频字幕位置、大小与颜色（复用 3D 镜头编排同款配置）">
              <button
                type="button"
                class="flex h-6 items-center justify-center gap-1 rounded-md bg-[var(--overlay-soft)] px-1.5 text-[10.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @mousedown.stop
                @click.stop="subtitleModalOpen = true"
              >
                <Subtitles :size="12" />
                <span
                  class="inline-block size-2 rounded-full border"
                  :style="{
                    background: subtitleStyle.color,
                    borderColor: subtitleStyle.outlineColor,
                  }"
                />
                <span>字幕</span>
              </button>
            </a-tooltip>
            <a-tooltip :title="exporting ? `${exportMessage || '导出中'} ${exportPercent}%（点击取消）` : 'GPU 并发导出 MP4 到下游'">
              <button
                type="button"
                class="flex h-6 items-center justify-center gap-1 rounded-md px-1.5 text-ui-300 transition hover:bg-accent/15 hover:text-accent disabled:opacity-40"
                :class="exporting ? 'bg-accent/15 text-accent' : 'bg-[var(--overlay-soft)]'"
                :disabled="!exporting && !duration"
                :aria-label="exporting ? '取消导出' : '导出视频到下游'"
                @click="exportVideoToDownstream"
              >
                <Loader2 v-if="exporting" :size="13" class="animate-spin" />
                <Download v-else :size="13" />
                <span v-if="exporting" class="font-mono text-[10px]">{{ exportPercent }}%</span>
              </button>
            </a-tooltip>
            <a-tooltip title="在浏览器打开预览页">
              <button
                type="button"
                class="flex size-6 items-center justify-center rounded-md bg-[var(--overlay-soft)] text-ui-300 transition hover:bg-accent/15 hover:text-accent"
                aria-label="在浏览器打开预览页"
                @click="openBrowserPreview"
              >
                <ExternalLink :size="13" />
              </button>
            </a-tooltip>
            <a-tooltip title="复制浏览器预览链接">
              <button
                type="button"
                class="flex size-6 items-center justify-center rounded-md bg-[var(--overlay-soft)] text-ui-300 transition hover:bg-accent/15 hover:text-accent"
                aria-label="复制浏览器预览链接"
                @click="copyPreviewUrl"
              >
                <Link2 :size="13" />
              </button>
            </a-tooltip>
            <a-tooltip :title="projectDirName ? `清空工程并删除目录「${projectDirName}」` : '清空工程'">
              <button
                type="button"
                class="flex size-6 items-center justify-center rounded-md bg-[var(--overlay-soft)] text-ui-300 transition hover:bg-danger/15 hover:text-danger disabled:opacity-40"
                :disabled="clearing"
                aria-label="清空工程"
                @click="clearBoard()"
              >
                <Loader2 v-if="clearing" :size="13" class="animate-spin" />
                <Eraser v-else :size="13" />
              </button>
            </a-tooltip>
          </div>
        </div>

        <!-- 画面预览区（常规模式下按画幅比例自适应并限制最大高度，避免竖屏挤占时间轴） -->
        <div
          class="flex flex-col overflow-hidden rounded-lg bg-black"
          :class="fullscreen ? 'min-h-[294px] flex-1' : 'shrink-0'"
        >
          <div
            class="relative flex w-full items-center justify-center overflow-hidden bg-black"
            :class="fullscreen ? 'min-h-0 flex-1' : 'max-h-[540px]'"
            :style="!fullscreen ? { aspectRatio: `${dimensions[0]} / ${dimensions[1]}` } : undefined"
          >
            <canvas
              ref="canvas"
              :width="dimensions[0]"
              :height="dimensions[1]"
              class="max-h-full max-w-full rounded-sm bg-ui-950 object-contain ring-1 ring-white/10"
            />
            <div v-if="!duration" class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-ui-400">
              <Sparkles :size="24" /> 暂无时间轴内容
            </div>
          </div>
          <!-- 预览底部控制栏：视频比例切换 + 播放控制 + 全屏 -->
          <div class="flex h-9 shrink-0 items-center gap-2 bg-ui-850 px-3">
            <!-- 视频比例选择 -->
            <div class="nodrag nopan flex items-center" @mousedown.stop>
              <a-segmented
                v-model:value="selectedAspect"
                size="small"
                :options="ASPECT_OPTIONS"
              />
            </div>
            <button class="flex items-center justify-center" title="回到开头" @click="seek(0);reveal()"><SkipBack :size="14"/></button>
            <button class="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-white disabled:opacity-40"
              :title="playing?'暂停':'播放'" :disabled="!duration" @click="play()">
              <component :is="playing?Pause:Play" :size="14" />
            </button>
            <span class="whitespace-nowrap font-mono tabular-nums">{{ timeLabel(clock) }} / {{ timeLabel(duration) }}</span>
            <button class="ml-auto flex items-center justify-center" title="切换全屏" @click="toggleFull">
              <component :is="fullscreen?Minimize2:Maximize2" :size="15"/>
            </button>
          </div>
        </div>

        <!-- 时间轴缩放与全局音量栏 -->
        <div class="flex shrink-0 flex-wrap items-center gap-3">
          <span class="font-medium text-ui-100">时间轴</span>
          <label class="ml-auto flex items-center gap-2">
            <span>缩放</span>
            <a-slider v-model:value="zoom" :min="10" :max="120" :tooltip-open="false" class="m-0 w-24" />
          </label>
          <!-- 全局音量 -->
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="flex size-5 shrink-0 items-center justify-center rounded text-ui-300 transition hover:bg-[var(--overlay-soft)] hover:text-accent"
              :title="masterMuted || masterVolume === 0 ? '取消静音' : '静音'"
              @click="toggleMasterMute"
            >
              <VolumeX v-if="masterMuted || masterVolume === 0" :size="13" />
              <Volume2 v-else :size="13" />
            </button>
            <a-slider
              v-model:value="masterVolume"
              :min="0"
              :max="200"
              :tooltip-open="false"
              class="m-0 w-20"
              :title="`全局音量 ${masterMuted ? 0 : masterVolume}%`"
              @update:value="onMasterVolumeInput"
            />
            <span class="w-9 text-right font-mono text-[10px] text-ui-400">
              {{ masterMuted ? 0 : masterVolume }}%
            </span>
          </div>
        </div>
        <!-- 轨道区（滚轮横向滚动，Ctrl+滚轮缩放，拉伸节点高度自动分配给此区） -->
        <div
          ref="timeline"
          class="relative overflow-auto rounded-lg bg-[var(--overlay-faint)]"
          :class="fullscreen ? 'h-[36vh] shrink-0' : 'min-h-[200px] flex-1'"
          @wheel="handleTimelineWheel"
        >
          <div :style="{width:(span*zoom+202)+'px'}" class="relative min-h-full">
            <div class="sticky top-0 z-20 flex h-7 bg-ui-850">
              <span class="sticky left-0 z-30 flex w-[202px] shrink-0 items-center bg-ui-850 px-2">轨道 · {{ board.tracks.length }}</span>
              <div class="relative flex-1 cursor-ew-resize overflow-hidden select-none touch-none" @pointerdown.stop.prevent="startPlayheadDrag($event)">
                <span v-for="n in Math.ceil(span/tick)" :key="n" class="absolute top-1 border-l border-line pl-1 font-mono text-ui-400" :style="{left:(n-1)*tick*zoom+'px'}">{{ (n-1)*tick }}s</span>
                <!-- 刻度尺顶部的进度杆拖动手柄与贯通竖线 -->
                <div
                  class="pointer-events-none absolute bottom-0 top-0 left-0 z-10 flex w-2.5 flex-col items-center will-change-transform [backface-visibility:hidden]"
                  :style="{ transform: `translate3d(${clock*zoom-5}px, 0, 0)` }"
                >
                  <div class="h-2.5 w-2.5 shrink-0 rounded-b-sm bg-accent" />
                  <div class="w-[2px] flex-1 bg-accent" />
                </div>
              </div>
            </div>
            <div v-for="row in board.tracks" :key="row.id" class="flex h-11 items-stretch" :data-selected="row.id===track?.id">
              <div class="sticky left-0 z-20 flex w-[202px] shrink-0 cursor-pointer items-center gap-1.5 bg-ui-850 px-2"
                @click="select(row)">
                <component :is="icons[row.kind]" :size="14" :class="lanes[row.kind].tone"/>
                <span class="min-w-0 flex-1 truncate" :title="row.name" :class="row.id===track?.id && 'text-accent'">{{ row.name }}</span>
                <!-- 音效轨：点击音量图标弹出滑动条浮窗（失焦/点击外部自动关闭） -->
                <a-popover
                  v-if="row.kind === 'audio'"
                  :open="volumePopoverTrackId === row.id"
                  trigger="click"
                  placement="top"
                  :overlay-inner-style="{ padding: '8px 12px' }"
                  @open-change="(v: boolean) => { volumePopoverTrackId = v ? row.id : (volumePopoverTrackId === row.id ? null : volumePopoverTrackId) }"
                >
                  <template #content>
                    <div
                      data-volume-popover
                      class="nodrag nopan flex w-44 items-center gap-2"
                      @mousedown.stop
                      @click.stop
                    >
                      <button
                        type="button"
                        class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-300 transition hover:bg-[var(--overlay-soft)] hover:text-accent"
                        :title="trackVolume(row) === 0 ? '取消静音' : '静音'"
                        @click="toggleTrackMute(row)"
                      >
                        <VolumeX v-if="trackVolume(row) === 0" :size="14" />
                        <Volume2 v-else :size="14" />
                      </button>
                      <a-slider
                        class="m-0 flex-1"
                        :min="0"
                        :max="200"
                        :tooltip-open="false"
                        :value="trackVolume(row)"
                        @change="(v: number | [number, number]) => setTrackVolume(row, v)"
                        @after-change="save"
                      />
                      <span class="w-9 shrink-0 text-right font-mono text-[11px] text-ui-300">
                        {{ trackVolume(row) }}%
                      </span>
                    </div>
                  </template>
                  <button
                    type="button"
                    data-volume-popover
                    class="flex size-5 items-center justify-center rounded text-ui-300 transition hover:bg-[var(--overlay-soft)] hover:text-accent"
                    :title="`音量 ${trackVolume(row)}%`"
                    @click.stop
                  >
                    <VolumeX v-if="trackVolume(row) === 0" :size="13" />
                    <Volume2 v-else :size="13" />
                  </button>
                </a-popover>
                <!-- 非音效轨：显示/隐藏切换 -->
                <button
                  v-else
                  type="button"
                  class="flex size-5 items-center justify-center rounded text-ui-300 transition hover:bg-[var(--overlay-soft)] hover:text-accent"
                  :title="row.muted ? '显示' : '隐藏'"
                  @click.stop="toggleTrackVisibility(row)"
                >
                  <EyeOff v-if="row.muted" :size="13" />
                  <Eye v-else :size="13" />
                </button>
              </div>
              <div class="relative my-0.5 flex-1 cursor-crosshair rounded bg-[var(--overlay-faint)]"
                :class="[lanes[row.kind].tone,row.muted && 'opacity-40', row.id===track?.id && 'bg-[var(--overlay-soft)]']"
                @click="scrub($event,row)">
                <div v-for="item in row.clips" :key="item.id" class="absolute inset-y-0.5 flex cursor-pointer select-none items-center overflow-hidden rounded-md border border-current px-2"
                  :class="item.id===clip?.id?'ring-1 ring-current':'opacity-80'"
                  :style="{left:item.start*zoom+'px',width:item.duration*zoom+'px',background:'color-mix(in srgb,currentColor 19%,transparent)'}"
                  :title="item.type+' · '+item.text" @click.stop="select(row,item);seek(item.start)">
                  <span class="truncate">{{ item.type+' '+item.text }}</span>
                </div>
              </div>
            </div>
            <!-- 播放进度杆：GPU translate3d 合成防残影，支持直接拖拽 -->
            <div
              class="absolute bottom-0 top-0 left-0 z-[15] flex w-3 cursor-ew-resize justify-center select-none touch-none will-change-transform [backface-visibility:hidden]"
              :class="draggingPlayhead && 'z-[25]'"
              :style="{ transform: `translate3d(${202 + clock * zoom - 6}px, 0, 0)` }"
              @pointerdown.stop.prevent="startPlayheadDrag($event)"
            >
              <div class="h-full w-[2px] bg-accent" />
            </div>
          </div>
        </div>
      </div>
      <!-- 字幕样式配置弹窗（复用 3D 镜头编排同款组件） -->
      <StoryboardSubtitleModal
        v-model:open="subtitleModalOpen"
        v-model="subtitleStyle"
        :aspect-ratio="subtitleAspectRatio"
        :sample-text="sampleSubtitleText"
      />
    </template>
  </BaseNode>
</template>
