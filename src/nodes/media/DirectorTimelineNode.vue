<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Camera,
  Download,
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
  DirectorAudioTrackKind,
  DirectorCameraClip,
  DirectorSubtitleClip,
  DirectorTimelineData,
} from '@/types/directorTimeline'
import type { GraphNodeData } from '@/types/graph'
import {
  autoGenerateCameraTrack,
  evaluateDirectorFrameAt,
  extractSchemaCards,
  formatTimecode,
  getAudioGainAt,
  getTimelineTotalDurationMs,
  parseDirectorTimeline,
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
const bgmAudioClips = computed(() => timeline.value.audioClips.filter((a) => a.track === 'bgm'))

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
  node.data.previewText = `${data.cameraClips.length} 镜头 · ${formatTimecode(getTimelineTotalDurationMs(data))}`
}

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
  // 延迟一帧采集所有卡片真实世界坐标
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
  const voiceList = voiceAudioClips.value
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
    const localMs = timeMs - clip.startMs
    const inRange = localMs >= 0 && localMs < clip.durationMs
    if (playing && inRange) {
      const targetSec = localMs / 1000
      if (Math.abs(el.currentTime - targetSec) > 0.25) {
        el.currentTime = targetSec
      }
      el.volume = Math.max(0, Math.min(1, getAudioGainAt(clip, timeMs, voiceList)))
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
  await refreshCardPanMap()
  const generated = autoGenerateCameraTrack(schemaCards.value, cardPanMap.value)
  persistTimeline({
    ...timeline.value,
    cameraClips: generated,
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
  const newClip: DirectorCameraClip = {
    id: `cam-${Date.now().toString(36)}`,
    label: `视角 ${timeline.value.cameraClips.length + 1}`,
    startMs: Math.round(currentTimeMs.value / 100) * 100,
    durationMs: 3000,
    transitionMs: 800,
    easing: 'easeInOutCubic',
    targetCellId: 'custom',
    panX: snap.panX,
    panY: snap.panY,
    userScale: snap.userScale,
    tiltX: snap.tiltX,
    tiltY: snap.tiltY,
    standCard: Boolean(snap.standCellId),
  }
  persistTimeline({
    ...timeline.value,
    cameraClips: [...timeline.value.cameraClips, newClip].sort((a, b) => a.startMs - b.startMs),
  })
  selectedClip.value = { kind: 'camera', id: newClip.id }
  toast.push('success', '已记录当前视角到镜头轨')
}

function addCameraClip() {
  const lastEnd = timeline.value.cameraClips.reduce((m, c) => Math.max(m, c.startMs + c.durationMs), 0)
  const clip: DirectorCameraClip = {
    id: `cam-${Date.now().toString(36)}`,
    label: `镜头 ${timeline.value.cameraClips.length + 1}`,
    startMs: lastEnd,
    durationMs: 3000,
    transitionMs: 800,
    easing: 'easeInOutCubic',
    targetCellId: schemaCards.value[0]?.id || 'overview',
    panX: 0,
    panY: 0,
    userScale: 1.2,
    tiltX: 28,
    tiltY: 0,
    standCard: false,
  }
  persistTimeline({ ...timeline.value, cameraClips: [...timeline.value.cameraClips, clip] })
  selectedClip.value = { kind: 'camera', id: clip.id }
}

function addSubtitleClip() {
  const clip: DirectorSubtitleClip = {
    id: `sub-${Date.now().toString(36)}`,
    text: '输入字幕文案',
    startMs: Math.round(currentTimeMs.value / 100) * 100,
    durationMs: 3000,
  }
  persistTimeline({ ...timeline.value, subtitleClips: [...timeline.value.subtitleClips, clip] })
  selectedClip.value = { kind: 'subtitle', id: clip.id }
  applyFrameToIframe(currentTimeMs.value)
}

function addAudioClip(track: DirectorAudioTrackKind) {
  const upstream = upstreamData.value.audioUrls[0]
  const clip: DirectorAudioClip = {
    id: `aud-${Date.now().toString(36)}`,
    track,
    label: track === 'voice' ? upstream?.label || '配音/音效' : '背景音乐',
    url: track === 'voice' ? upstream?.url || '' : '',
    startMs: track === 'bgm' ? 0 : Math.round(currentTimeMs.value / 100) * 100,
    durationMs: track === 'bgm' ? totalDurationMs.value : 4000,
    volume: track === 'bgm' ? 0.35 : 1,
    fadeInMs: track === 'bgm' ? 800 : 0,
    fadeOutMs: track === 'bgm' ? 1000 : 0,
    ducking: track === 'bgm',
  }
  persistTimeline({ ...timeline.value, audioClips: [...timeline.value.audioClips, clip] })
  selectedClip.value = { kind: 'audio', id: clip.id }
}

function importUpstreamSubtitles() {
  const raw = upstreamData.value.subtitleRaw
  if (!raw) {
    toast.push('info', '左侧字幕端口暂无上游数据')
    return
  }
  const imported: DirectorSubtitleClip[] = []
  // 尝试 JSON 分段格式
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
          text,
          startMs: Math.max(0, startMs),
          durationMs: Math.max(500, endMs - startMs),
        })
      })
    }
  } catch {
    // 解析 SRT 格式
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
  persistTimeline({ ...timeline.value, subtitleClips: imported })
  toast.push('success', `已导入 ${imported.length} 条字幕`)
}

function updateSelectedCamera(patch: Partial<DirectorCameraClip>) {
  const id = selectedCameraClip.value?.id
  if (!id) return
  persistTimeline({
    ...timeline.value,
    cameraClips: timeline.value.cameraClips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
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

// ---------- 时间轴标尺拖动 & 片段拖拽/改时长 ----------
function handleRulerPointerDown(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement
  const rect = el.getBoundingClientRect()
  const updateFromClientX = (clientX: number) => {
    const x = Math.max(0, clientX - rect.left)
    seekTo((x / pxPerSec.value) * 1000)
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

  // 收集磁吸锚点（200ms 网格 + 同轨其他片段起止点 + 当前播放头）
  const snapPoints: number[] = [currentTimeMs.value]
  for (const item of list) {
    if (item.id === clipId) continue
    snapPoints.push(item.startMs, item.startMs + item.durationMs)
  }
  const snapMs = (val: number) => {
    for (const sp of snapPoints) {
      if (Math.abs(val - sp) < 180) return Math.round(sp)
    }
    return Math.max(0, Math.round(val / 100) * 100)
  }

  const onMove = (ev: PointerEvent) => {
    const deltaMs = ((ev.clientX - startClientX) / pxPerSec.value) * 1000
    if (mode === 'move') {
      const nextStart = Math.max(0, snapMs(origStart + deltaMs))
      if (kind === 'camera') {
        persistTimeline({
          ...timeline.value,
          cameraClips: timeline.value.cameraClips.map((c) => (c.id === clipId ? { ...c, startMs: nextStart } : c)),
        })
      } else if (kind === 'subtitle') {
        persistTimeline({
          ...timeline.value,
          subtitleClips: timeline.value.subtitleClips.map((c) => (c.id === clipId ? { ...c, startMs: nextStart } : c)),
        })
      } else {
        persistTimeline({
          ...timeline.value,
          audioClips: timeline.value.audioClips.map((c) => (c.id === clipId ? { ...c, startMs: nextStart } : c)),
        })
      }
    } else {
      const nextEnd = snapMs(origStart + origDuration + deltaMs)
      const nextDur = Math.max(400, nextEnd - origStart)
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
  exportProgress.value = '准备导出...'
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
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <!-- 编排主容器（支持原生单实例全屏剪辑） -->
      <div
        ref="workspaceRef"
        class="nodrag nopan mt-1.5 flex flex-col gap-2 rounded-xl"
        :class="isFullscreen ? 'h-screen w-screen bg-[#0f1117] p-3' : 'h-[620px]'"
        @mousedown.stop
      >
        <!-- 顶部：播放控制 + 一键编排 + 导出工具栏 -->
        <div class="flex flex-wrap items-center justify-between gap-1.5 rounded-xl bg-[var(--overlay-faint)] px-2.5 py-1.5">
          <div class="flex items-center gap-1.5">
            <a-button size="small" type="primary" @click="togglePlay">
              <Pause v-if="isPlaying" :size="12" />
              <Play v-else :size="12" />
              <span>{{ isPlaying ? '暂停' : '播放' }}</span>
            </a-button>
            <span class="font-mono text-[11px] font-semibold text-ui-200">
              {{ formatTimecode(currentTimeMs) }} / {{ formatTimecode(totalDurationMs) }}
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
              <span>记录视角</span>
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

        <!-- 上半区：内置 3D 舞台实时预览窗 -->
        <div
          class="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-[#f1f3f5]"
          :class="isFullscreen ? 'min-h-[360px]' : 'min-h-[260px]'"
        >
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

        <!-- 下半区：4 轨时间轴编辑器（镜头 / 字幕 / 配音音效 / BGM） -->
        <div class="flex shrink-0 flex-col gap-1.5 rounded-xl bg-[var(--overlay-faint)] p-2">
          <!-- 轨道快捷添加 + 刻度缩放 -->
          <div class="flex items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1">
              <a-button size="small" type="text" @click="addCameraClip">
                <Plus :size="11" />
                <span>镜头</span>
              </a-button>
              <a-button size="small" type="text" @click="addSubtitleClip">
                <Type :size="11" />
                <span>字幕</span>
              </a-button>
              <a-button v-if="upstreamData.subtitleRaw" size="small" type="text" @click="importUpstreamSubtitles">
                <Sparkles :size="11" />
                <span>导入上游字幕</span>
              </a-button>
              <a-button size="small" type="text" @click="addAudioClip('voice')">
                <Volume2 :size="11" />
                <span>配音/音效</span>
              </a-button>
              <a-button size="small" type="text" @click="addAudioClip('bgm')">
                <Music :size="11" />
                <span>BGM</span>
              </a-button>
            </div>

            <div class="flex items-center gap-1.5 text-[10.5px] text-ui-400">
              <span>刻度</span>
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

          <!-- 左侧轨名 + 右侧可滚动 4 轨画布 -->
          <div class="grid grid-cols-[66px_minmax(0,1fr)] overflow-hidden rounded-lg bg-[var(--overlay-soft)]">
            <!-- 左侧轨名列 -->
            <div class="flex flex-col text-[10.5px] font-medium text-ui-400 select-none">
              <div class="flex h-6 items-center justify-center bg-black/15">时间</div>
              <div class="flex h-8 items-center justify-center gap-1 text-sky-400">
                <Camera :size="11" />
                <span>镜头</span>
              </div>
              <div class="flex h-7 items-center justify-center gap-1 text-emerald-400">
                <Type :size="11" />
                <span>字幕</span>
              </div>
              <div class="flex h-7 items-center justify-center gap-1 text-amber-400">
                <Volume2 :size="11" />
                <span>音效</span>
              </div>
              <div class="flex h-7 items-center justify-center gap-1 text-purple-400">
                <Music :size="11" />
                <span>BGM</span>
              </div>
            </div>

            <!-- 右侧时间标尺 + 4 条轨道 -->
            <div class="relative overflow-x-auto">
              <div class="relative select-none" :style="{ width: `${trackWidthPx}px` }">
                <!-- 时间标尺（点击/拖动即时定帧） -->
                <div
                  class="relative h-6 cursor-ew-resize bg-black/20"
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

                <!-- 轨 1：镜头 / 动效轨 -->
                <div class="relative h-8 bg-sky-500/[0.04]">
                  <div
                    v-for="clip in timeline.cameraClips"
                    :key="clip.id"
                    class="group absolute top-1 flex h-6 cursor-grab items-center overflow-hidden rounded-md px-2 text-[10.5px] font-medium text-white shadow-sm transition-colors"
                    :class="
                      selectedClip?.kind === 'camera' && selectedClip.id === clip.id
                        ? 'bg-sky-500 ring-2 ring-white/80'
                        : 'bg-sky-600/85 hover:bg-sky-500/90'
                    "
                    :style="{
                      left: `${(clip.startMs / 1000) * pxPerSec}px`,
                      width: `${Math.max(28, (clip.durationMs / 1000) * pxPerSec)}px`,
                    }"
                    @pointerdown="(e) => startClipDrag(e, 'camera', clip.id, 'move')"
                  >
                    <span class="truncate">{{ clip.label }}</span>
                    <div
                      class="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/25 opacity-0 transition group-hover:opacity-100"
                      @pointerdown="(e) => startClipDrag(e, 'camera', clip.id, 'resize-right')"
                    />
                  </div>
                </div>

                <!-- 轨 2：字幕轨 -->
                <div class="relative h-7 bg-emerald-500/[0.04]">
                  <div
                    v-for="clip in timeline.subtitleClips"
                    :key="clip.id"
                    class="group absolute top-0.5 flex h-6 cursor-grab items-center overflow-hidden rounded-md px-2 text-[10px] font-medium text-white"
                    :class="
                      selectedClip?.kind === 'subtitle' && selectedClip.id === clip.id
                        ? 'bg-emerald-500 ring-2 ring-white/80'
                        : 'bg-emerald-600/80 hover:bg-emerald-500/90'
                    "
                    :style="{
                      left: `${(clip.startMs / 1000) * pxPerSec}px`,
                      width: `${Math.max(24, (clip.durationMs / 1000) * pxPerSec)}px`,
                    }"
                    @pointerdown="(e) => startClipDrag(e, 'subtitle', clip.id, 'move')"
                  >
                    <span class="truncate">{{ clip.text }}</span>
                    <div
                      class="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/25 opacity-0 transition group-hover:opacity-100"
                      @pointerdown="(e) => startClipDrag(e, 'subtitle', clip.id, 'resize-right')"
                    />
                  </div>
                </div>

                <!-- 轨 3：配音 / 音效轨 -->
                <div class="relative h-7 bg-amber-500/[0.04]">
                  <div
                    v-for="clip in voiceAudioClips"
                    :key="clip.id"
                    class="group absolute top-0.5 flex h-6 cursor-grab items-center overflow-hidden rounded-md px-2 text-[10px] font-medium text-white"
                    :class="
                      selectedClip?.kind === 'audio' && selectedClip.id === clip.id
                        ? 'bg-amber-500 ring-2 ring-white/80'
                        : 'bg-amber-600/80 hover:bg-amber-500/90'
                    "
                    :style="{
                      left: `${(clip.startMs / 1000) * pxPerSec}px`,
                      width: `${Math.max(24, (clip.durationMs / 1000) * pxPerSec)}px`,
                    }"
                    @pointerdown="(e) => startClipDrag(e, 'audio', clip.id, 'move')"
                  >
                    <span class="truncate">{{ clip.label }}</span>
                    <div
                      class="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/25 opacity-0 transition group-hover:opacity-100"
                      @pointerdown="(e) => startClipDrag(e, 'audio', clip.id, 'resize-right')"
                    />
                  </div>
                </div>

                <!-- 轨 4：BGM 轨 -->
                <div class="relative h-7 bg-purple-500/[0.04]">
                  <div
                    v-for="clip in bgmAudioClips"
                    :key="clip.id"
                    class="group absolute top-0.5 flex h-6 cursor-grab items-center overflow-hidden rounded-md px-2 text-[10px] font-medium text-white"
                    :class="
                      selectedClip?.kind === 'audio' && selectedClip.id === clip.id
                        ? 'bg-purple-500 ring-2 ring-white/80'
                        : 'bg-purple-600/80 hover:bg-purple-500/90'
                    "
                    :style="{
                      left: `${(clip.startMs / 1000) * pxPerSec}px`,
                      width: `${Math.max(24, (clip.durationMs / 1000) * pxPerSec)}px`,
                    }"
                    @pointerdown="(e) => startClipDrag(e, 'audio', clip.id, 'move')"
                  >
                    <span class="truncate">{{ clip.label }}{{ clip.ducking ? ' · 闪避' : '' }}</span>
                    <div
                      class="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/25 opacity-0 transition group-hover:opacity-100"
                      @pointerdown="(e) => startClipDrag(e, 'audio', clip.id, 'resize-right')"
                    />
                  </div>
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

          <!-- 选中片段上下文属性栏（仅选中时出现） -->
          <div
            v-if="selectedCameraClip"
            class="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1.5 text-[11px] text-ui-200"
          >
            <select
              :value="selectedCameraClip.targetCellId"
              class="field h-[24px] max-w-[160px] px-1.5 text-[11px]"
              @change="(e) => updateSelectedCamera({ targetCellId: (e.target as HTMLSelectElement).value })"
            >
              <option value="overview">全景视角</option>
              <option value="custom">自定义视角</option>
              <option v-for="c in schemaCards" :key="c.id" :value="c.id">
                {{ c.chapterTitle }} · {{ c.title }}
              </option>
            </select>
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
            <label class="flex items-center gap-1">
              <span class="text-ui-400">过渡ms</span>
              <a-input-number
                :value="selectedCameraClip.transitionMs"
                size="small"
                :min="0"
                :max="5000"
                :step="100"
                class="w-16"
                @change="(v: number | string | null) => updateSelectedCamera({ transitionMs: Number(v ?? 800) })"
              />
            </label>
            <label class="flex items-center gap-1">
              <a-switch
                :checked="selectedCameraClip.standCard"
                size="small"
                @change="(v: boolean | string | number) => updateSelectedCamera({ standCard: Boolean(v) })"
              />
              <span>起立</span>
            </label>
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
