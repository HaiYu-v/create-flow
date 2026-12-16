<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  Plus,
  Redo2,
  Sparkles,
  Subtitles,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Upload,
  Volume2,
  VolumeX,
  X,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import StoryboardSubtitleModal, {
  DEFAULT_SUBTITLE_STYLE,
  type StoryboardSubtitleStyle,
} from '@/components/StoryboardSubtitleModal.vue'
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import { cleanBaseUrl } from '@/services/http'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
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
  SchemaCardSubAnim,
  SchemaCardSummary,
} from '@/types/directorTimeline'
import type { GraphNodeData } from '@/types/graph'
import { loadAudioWaveform } from '@/utils/audioWaveform'
import {
  clampDurationNoOverlap,
  clampLeftTrimNoOverlap,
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
const models = useModelStore()
const settings = useSettingsStore()
const toast = useToastStore()

const subtitleModalOpen = ref(false)
const textModelGroups = computed(() => models.groupedModelsFor('text'))
const selectedModel = computed({
  get: () => {
    const saved = String(props.data.widgets?.model ?? '').trim()
    if (saved) return saved
    return textModelGroups.value[0]?.models[0]?.id ?? ''
  },
  set: (v: string) => graph.updateWidget(props.id, 'model', v),
})

const subtitleStyle = computed<StoryboardSubtitleStyle>({
  get: () => ({ ...DEFAULT_SUBTITLE_STYLE, ...(timeline.value.subtitleStyle ?? {}) }),
  set: (next) => {
    persistTimeline({ ...timeline.value, subtitleStyle: { ...next } })
    applyFrameToIframe(currentTimeMs.value)
  },
})

const sampleSubtitleText = computed(
  () => timeline.value.subtitleClips[0]?.text?.trim() || '这是 3D 镜头编排字幕样式预览',
)

const workspaceRef = ref<HTMLElement | null>(null)
const previewWrapRef = ref<HTMLElement | null>(null)
const iframeRef = ref<HTMLIFrameElement | null>(null)
const previewBoxSize = ref({ w: 0, h: 0 })
let previewResizeObserver: ResizeObserver | null = null

/** 画布小窗口内按至少 1440px 虚拟高清视口渲染 3D 舞台再等比缩放，避免画布放大节点时 iframe 低分拉伸发虚 */
const VIRTUAL_PREVIEW_MIN_W = 1440
const iframeViewportStyle = computed(() => {
  const { w, h } = previewBoxSize.value
  if (isFullscreen.value || w <= 0 || h <= 0 || w >= VIRTUAL_PREVIEW_MIN_W) {
    return { width: '100%', height: '100%' }
  }
  const scale = w / VIRTUAL_PREVIEW_MIN_W
  const virtualH = Math.max(200, Math.round(h / scale))
  return {
    width: `${VIRTUAL_PREVIEW_MIN_W}px`,
    height: `${virtualH}px`,
    transformOrigin: '0 0',
    transform: `scale(${scale})`,
  }
})

watch(
  previewWrapRef,
  (el) => {
    previewResizeObserver?.disconnect()
    previewResizeObserver = null
    if (!el) return
    const sync = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        previewBoxSize.value = { w: el.clientWidth, h: el.clientHeight }
      }
    }
    sync()
    previewResizeObserver = new ResizeObserver(sync)
    previewResizeObserver.observe(el)
  },
  { immediate: true },
)
const timelineScrollRef = ref<HTMLElement | null>(null)
const audioFileInputRef = ref<HTMLInputElement | null>(null)
const playheadElRef = ref<HTMLElement | null>(null)
const timecodeElRef = ref<HTMLElement | null>(null)
const rulerElRef = ref<HTMLElement | null>(null)

function getElScaleX(el: HTMLElement | null): number {
  if (!el || el.offsetWidth <= 0) return 1
  const rect = el.getBoundingClientRect()
  const scale = rect.width / el.offsetWidth
  return Number.isFinite(scale) && scale > 0.05 ? scale : 1
}

const timeline = ref<DirectorTimelineData>(parseDirectorTimeline(props.data.widgets?.timelineJson))
const currentTimeMs = ref(0)
let livePlayMs = 0
let lastAudioSyncWall = 0
let lastTimecodeText = ''
const isPlaying = ref(false)
const isFullscreen = ref(false)
const iframeReady = ref(false)
const pxPerSec = ref(64)
const snapEnabled = ref(true)
const snapGuideMs = ref<number | null>(null)
const panPickMode = ref(false)
const uploadingAudio = ref(false)

// 导出进度状态
const exporting = ref(false)
const exportJobId = ref('')
const exportPercent = ref(0)
const exportStage = ref('')
const exportFrameText = ref('')
let exportPollTimer: number | null = null

// 50 步撤销 / 重做历史栈
const MAX_HISTORY = 50
const undoStack = ref<string[]>([])
const redoStack = ref<string[]>([])

type SelectionKind = 'camera' | 'subtitle' | 'audio'
const selectedClip = ref<{ kind: SelectionKind; id: string } | null>(null)
const clipboardClip = ref<{ kind: SelectionKind; data: DirectorCameraClip | DirectorSubtitleClip | DirectorAudioClip } | null>(null)

// 轨道排序 & 行内重命名
const draggingTrackId = ref('')
const editingTrackId = ref('')
const editingTrackName = ref('')

// 右键上下文菜单
const ctxMenu = ref<
  | { kind: 'clip'; x: number; y: number; clipKind: SelectionKind; clipId: string; trackId: string }
  | { kind: 'lane'; x: number; y: number; track: DirectorTrackDef; clickMs: number }
  | null
>(null)
const ctxMenuEl = ref<HTMLElement | null>(null)

// 右键菜单渲染后按视口收敛坐标，避免贴右/下边缘时被截断
watch(ctxMenu, async (menu) => {
  if (!menu) return
  await nextTick()
  const el = ctxMenuEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const maxX = Math.max(8, window.innerWidth - rect.width - 8)
  const maxY = Math.max(8, window.innerHeight - rect.height - 8)
  const x = Math.min(Math.max(8, menu.x), maxX)
  const y = Math.min(Math.max(8, menu.y), maxY)
  if (x !== menu.x || y !== menu.y) ctxMenu.value = { ...menu, x, y }
})

// 从右侧「动效素材树」直接拖拽放到时间轴轨道的状态
interface PaletteDragItem {
  actionType: DirectorMotionActionType
  targetCellId: string
  label: string
  shortLabel?: string
  targetTrackKind: 'camera' | 'effect'
  durationMs: number
  animKey?: string
  animOffsetMs?: number
  presetUserScale?: number
  presetTiltX?: number
  inheritTarget?: boolean
}
const paletteDrag = ref<{
  item: PaletteDragItem
  clientX: number
  clientY: number
  hoverTrackId: string
  hoverStartMs: number
} | null>(null)

// 树节点折叠状态：一级盒子/四级子动效默认展开（在 collapsedTreeKeys 中表示折叠）；二级卡片的三级内容默认收起（在 expandedCardKeys 中表示展开）
const collapsedTreeKeys = ref<Set<string>>(new Set())
const expandedCardKeys = ref<Set<string>>(new Set())

function toggleTreeKey(key: string) {
  const next = new Set(collapsedTreeKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsedTreeKeys.value = next
}

function toggleCardExpand(cardId: string) {
  const next = new Set(expandedCardKeys.value)
  if (next.has(cardId)) next.delete(cardId)
  else next.add(cardId)
  expandedCardKeys.value = next
}

/** 分区（节点） -> 一级（上/下盒子） -> 二级（卡片） */
const schemaSectionTree = computed(() => {
  const map = new Map<
    string,
    {
      chapterId: string
      chapterTitle: string
      boxes: Array<{ id: string; label: string; position: 'top' | 'bottom'; cards: SchemaCardSummary[] }>
    }
  >()
  for (const card of schemaCards.value) {
    let section = map.get(card.chapterId)
    if (!section) {
      section = { chapterId: card.chapterId, chapterTitle: card.chapterTitle, boxes: [] }
      map.set(card.chapterId, section)
    }
    const boxId = `${card.chapterId}:${card.position}`
    let box = section.boxes.find((b) => b.id === boxId)
    if (!box) {
      box = {
        id: boxId,
        label: card.position === 'bottom' ? '下盒子' : '上盒子',
        position: card.position,
        cards: [],
      }
      section.boxes.push(box)
    }
    box.cards.push(card)
  }
  return Array.from(map.values())
})

function buildSubAnimDragItem(cardId: string, sub: SchemaCardSubAnim): PaletteDragItem {
  const fps = timeline.value.fps || 30
  return {
    actionType: 'card-anim',
    targetCellId: cardId,
    label: sub.label,
    targetTrackKind: 'effect',
    durationMs: snapMsToFrame(sub.durationMs, fps),
    animKey: sub.level || sub.label,
    animOffsetMs: snapMsToFrame(sub.offsetMs, fps),
  }
}

function getCardLevel3Actions(card: SchemaCardSummary): {
  moveAndModeActions: PaletteDragItem[]
  fullAnimAction: PaletteDragItem
} {
  const fps = timeline.value.fps || 30
  const shortTitle = card.title.slice(0, 10) || card.id
  const moveAndModeActions: PaletteDragItem[] = [
    {
      actionType: 'camera',
      targetCellId: card.id,
      label: `居中 · ${shortTitle}`,
      shortLabel: '居中',
      targetTrackKind: 'camera',
      durationMs: frameToMs(fps, fps),
      presetUserScale: 1.0,
    },
    {
      actionType: 'camera',
      targetCellId: card.id,
      label: `焦点 · ${shortTitle}`,
      shortLabel: '焦点',
      targetTrackKind: 'camera',
      durationMs: frameToMs(fps, fps),
      presetUserScale: 2.0,
    },
  ]
  if (card.kind === 'web') {
    moveAndModeActions.push(
      {
        actionType: 'stand',
        targetCellId: card.id,
        label: `立起 · ${shortTitle}`,
        shortLabel: '立起',
        targetTrackKind: 'effect',
        durationMs: frameToMs(fps * 3, fps),
      },
      {
        actionType: 'enter-2d',
        targetCellId: card.id,
        label: `进2D · ${shortTitle}`,
        shortLabel: '2D',
        targetTrackKind: 'effect',
        durationMs: frameToMs(fps, fps),
      },
    )
  }
  const fullAnimAction: PaletteDragItem = {
    actionType: 'card-anim',
    targetCellId: card.id,
    label: `完整动效 · ${shortTitle}`,
    targetTrackKind: 'effect',
    durationMs: snapMsToFrame(card.durationMs || frameToMs(fps * 3, fps), fps),
    animKey: '*',
    animOffsetMs: 0,
  }
  return { moveAndModeActions, fullAnimAction }
}

function dropPaletteItemIntoTrack(item: PaletteDragItem, trackId: string, desiredStartMs: number) {
  if (isTrackLocked(trackId)) {
    toast.push('info', '该轨道已锁定')
    return
  }
  const fps = timeline.value.fps || 30
  const sameTrackOthers = getCameraClipsForTrack(trackId)
  const startMs = findNextFreeStart(sameTrackOthers, desiredStartMs, item.durationMs, fps)
  let resolvedTargetCellId = item.targetCellId
  let resolvedTiltX = item.presetTiltX ?? (item.targetCellId === 'overview' ? 28 : 26)
  let resolvedTiltY = 0
  let resolvedPan =
    item.targetCellId !== 'overview' && item.targetCellId !== 'custom'
      ? cardPanMap.value[item.targetCellId] ?? { panX: 0, panY: 0 }
      : { panX: 0, panY: 0 }

  if (item.inheritTarget) {
    const prevCam = [...timeline.value.cameraClips]
      .filter((c) => getClipActionType(c) === 'camera' && c.startMs <= startMs)
      .sort((a, b) => a.startMs - b.startMs)
      .pop()
    if (prevCam) {
      resolvedTargetCellId = prevCam.targetCellId
      resolvedTiltX = prevCam.tiltX
      resolvedTiltY = prevCam.tiltY
      resolvedPan =
        prevCam.targetCellId !== 'overview' && prevCam.targetCellId !== 'custom'
          ? cardPanMap.value[prevCam.targetCellId] ?? { panX: prevCam.panX, panY: prevCam.panY }
          : { panX: prevCam.panX, panY: prevCam.panY }
    }
  }

  const clip: DirectorCameraClip = {
    id: `cam-${Date.now().toString(36)}`,
    trackId,
    actionType: item.actionType,
    label: item.label,
    startMs,
    durationMs: item.durationMs,
    easing: 'easeInOutCubic',
    targetCellId: resolvedTargetCellId,
    panX: resolvedPan.panX,
    panY: resolvedPan.panY,
    userScale: item.presetUserScale ?? 1.0,
    tiltX: resolvedTiltX,
    tiltY: resolvedTiltY,
    animKey: item.animKey,
    animSourceDurationMs: item.durationMs,
    animSpeed: 1,
    animOffsetMs: item.animOffsetMs ?? 0,
  }
  persistTimeline({ ...timeline.value, cameraClips: [...timeline.value.cameraClips, clip] })
  selectedClip.value = { kind: 'camera', id: clip.id }
  applyFrameToIframe(currentTimeMs.value)
}

function startPaletteDrag(e: PointerEvent, item: PaletteDragItem) {
  if (e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()

  const startX = e.clientX
  const startY = e.clientY
  let moved = false

  paletteDrag.value = {
    item,
    clientX: e.clientX,
    clientY: e.clientY,
    hoverTrackId: '',
    hoverStartMs: 0,
  }

  const onMove = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4) moved = true
    let hoverTrackId = ''
    let hoverStartMs = 0
    const els = document.elementsFromPoint(ev.clientX, ev.clientY)
    for (const el of els) {
      const laneEl = (el as HTMLElement).closest?.('[data-track-id]') as HTMLElement | null
      if (laneEl && laneEl.dataset.trackKind === item.targetTrackKind && laneEl.dataset.trackId) {
        if (!isTrackLocked(laneEl.dataset.trackId)) {
          hoverTrackId = laneEl.dataset.trackId
          const rect = laneEl.getBoundingClientRect()
          const scaleX = getElScaleX(laneEl)
          const rawMs = Math.max(0, (((ev.clientX - rect.left) / scaleX) / pxPerSec.value) * 1000)
          hoverStartMs = findNextFreeStart(
            getCameraClipsForTrack(hoverTrackId),
            snapMsToFrame(rawMs, timeline.value.fps),
            item.durationMs,
            timeline.value.fps,
          )
        }
        break
      }
    }
    paletteDrag.value = {
      item,
      clientX: ev.clientX,
      clientY: ev.clientY,
      hoverTrackId,
      hoverStartMs,
    }
  }

  const onUp = () => {
    const cur = paletteDrag.value
    paletteDrag.value = null
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
    if (!cur) return
    if (cur.hoverTrackId) {
      dropPaletteItemIntoTrack(cur.item, cur.hoverTrackId, cur.hoverStartMs)
    } else if (!moved) {
      // 轻点胶囊：直接放到对应类型第一条未锁定轨道的当前播放头处
      const trkId = ensureTrackOfKind(cur.item.targetTrackKind)
      if (trkId) dropPaletteItemIntoTrack(cur.item, trkId, currentTimeMs.value)
    }
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}

// 音频波形缓存（响应式映射：fullUrl -> peaks[]）
const waveforms = reactive<Record<string, number[]>>({})

// 每张卡片的真实世界中心坐标
const cardPanMap = ref<Record<string, { panX: number; panY: number }>>({})
const pendingCameraCallbacks = new Map<
  string,
  (snap: { panX: number; panY: number; userScale: number; tiltX: number; tiltY: number; standCellId: string | null }) => void
>()

let internalSyncing = false
let rafId: number | null = null
let lastPlayWallTime = 0
let previewStopAtMs: number | null = null

const audioElements = new Map<string, HTMLAudioElement>()

const iframeNonce = ref(Date.now())
const workbenchUrl = computed(
  () => `${cleanBaseUrl(settings.normalizedUrl)}/api/plugins/3d-vs-workbench/ui/ui/index.html?director=1&v=${iframeNonce.value}`,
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

const ACTION_META: Record<
  DirectorMotionActionType,
  { short: string; label: string; bg: string; activeBg: string }
> = {
  camera: {
    short: '居中',
    label: '移到居中（缩放+倾角+平移）',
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

function getCameraClipBadge(clip: DirectorCameraClip): string {
  const act = getClipActionType(clip)
  if (act === 'camera' && clip.label?.startsWith('焦点')) return '焦点'
  return ACTION_META[act].short
}

function getCameraClipTitle(clip: DirectorCameraClip): string {
  const raw = clip.label || ''
  return raw.replace(/^(?:居中|焦点|立起|进2D|完整动效)\s*·\s*/, '') || raw
}
const EFFECT_ACTION_LIST: DirectorMotionActionType[] = ['stand', 'enter-2d', 'exit-2d', 'card-anim']

const EASING_OPTIONS: Array<{ value: DirectorEasing; label: string }> = [
  { value: 'easeInOutCubic', label: '柔和缓动' },
  { value: 'easeOutExpo', label: '快进慢停' },
  { value: 'easeInOutQuart', label: '强力缓动' },
  { value: 'linear', label: '匀速线性' },
]

/** 实时收集上游连线数据（场景 JSON / 文案） */
const upstreamData = computed(() => {
  const edges = graph.edges.filter((e) => e.target === props.id)
  let schemaRaw = ''
  let scriptRaw = ''

  for (const edge of edges) {
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    const cached = collectCachedOutputs(src)
    const direct = edge.sourceHandle ? cached[edge.sourceHandle] : undefined
    const handle = edge.targetHandle || 'schema'

    if (handle === 'schema') {
      const val = String(direct ?? cached.schema ?? cached.TEXT ?? '').trim()
      if (val) schemaRaw = val
    } else if (handle === 'script') {
      const val = String(direct ?? cached.TEXT ?? cached.OUT ?? '').trim()
      if (val) scriptRaw = scriptRaw ? `${scriptRaw}\n\n${val}` : val
    }
  }

  return { schemaRaw, scriptRaw }
})

function buildDirectorChatExtra() {
  return {
    directorTimeline: {
      data: timeline.value,
      cards: schemaCards.value,
      cardPanMap: cardPanMap.value,
      script: upstreamData.value.scriptRaw,
    },
  }
}

const schemaCards = computed(() => extractSchemaCards(upstreamData.value.schemaRaw))
const totalDurationMs = computed(() => getTimelineTotalDurationMs(timeline.value))
const trackWidthPx = computed(() => Math.max(680, Math.ceil((totalDurationMs.value / 1000) * pxPerSec.value) + 160))

const voiceAudioClips = computed(() => timeline.value.audioClips.filter((a) => a.track === 'voice'))

const rulerTicks = computed(() => {
  const stepSec = pxPerSec.value >= 80 ? 1 : pxPerSec.value >= 40 ? 2 : 5
  const totalSec = Math.ceil(totalDurationMs.value / 1000) + 2
  const ticks: Array<{ sec: number; leftPx: number; label: string }> = []
  for (let s = 0; s <= totalSec; s += stepSec) {
    ticks.push({
      sec: s,
      leftPx: s * pxPerSec.value,
      label: formatTimecode(s * 1000),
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

function isTrackLocked(trackId?: string): boolean {
  if (!trackId) return false
  return Boolean(timeline.value.tracks.find((t) => t.id === trackId)?.locked)
}

function pushUndoSnapshot() {
  const snap = JSON.stringify(timeline.value)
  if (undoStack.value[undoStack.value.length - 1] === snap) return
  undoStack.value.push(snap)
  if (undoStack.value.length > MAX_HISTORY) undoStack.value.shift()
  redoStack.value = []
}

function persistTimeline(next: DirectorTimelineData, recordHistory = true) {
  if (recordHistory) pushUndoSnapshot()
  timeline.value = next
  internalSyncing = true
  graph.updateWidget(props.id, 'timelineJson', JSON.stringify(next))
  internalSyncing = false
  syncNodeOutputs(next)
}

const hasAnyClips = computed(
  () =>
    timeline.value.cameraClips.length > 0 ||
    timeline.value.subtitleClips.length > 0 ||
    timeline.value.audioClips.length > 0,
)

function handleClearTimeline() {
  if (!hasAnyClips.value) return
  stopPlayback()
  selectedClip.value = null
  currentTimeMs.value = 0
  persistTimeline(
    {
      ...timeline.value,
      cameraClips: [],
      subtitleClips: [],
      audioClips: [],
    },
    true,
  )
  applyFrameToIframe(0)
  toast.push('info', '已清空编排（可按 Ctrl+Z 撤销）')
}

function handleUndo() {
  if (undoStack.value.length === 0) return
  const prev = undoStack.value.pop()!
  redoStack.value.push(JSON.stringify(timeline.value))
  persistTimeline(parseDirectorTimeline(prev), false)
  applyFrameToIframe(currentTimeMs.value)
}

function handleRedo() {
  if (redoStack.value.length === 0) return
  const next = redoStack.value.pop()!
  undoStack.value.push(JSON.stringify(timeline.value))
  persistTimeline(parseDirectorTimeline(next), false)
  applyFrameToIframe(currentTimeMs.value)
}

function syncNodeOutputs(data: DirectorTimelineData, videoUrl?: string, htmlUrl?: string) {
  const node = graph.nodes.find((n) => n.id === props.id)
  if (!node) return
  const prev = node.data.outputs ?? {}
  node.data.outputs = {
    ...prev,
    ...(videoUrl ? { VIDEO: videoUrl } : {}),
    ...(htmlUrl ? { HTML: htmlUrl } : {}),
  }
  node.data.previewText = `${data.tracks.length} 轨 · ${data.cameraClips.length} 镜头 · ${formatTimecode(getTimelineTotalDurationMs(data))}`
}

// ---------- 音频波形解码与缓存 ----------
function ensureWaveformsLoaded() {
  for (const clip of timeline.value.audioClips) {
    if (!clip.url?.trim()) continue
    const full = resolveMediaFullUrl(clip.url)
    if (waveforms[full]) continue
    void loadAudioWaveform(full, 72).then((res) => {
      if (res) waveforms[full] = res.peaks
    })
  }
}

function getClipWaveform(clip: DirectorAudioClip): number[] {
  if (!clip.url?.trim()) return []
  return waveforms[resolveMediaFullUrl(clip.url)] || []
}

// ---------- 中心点准星拖拽定位模式 ----------
function setPanPickMode(enabled: boolean) {
  panPickMode.value = enabled
  const win = iframeRef.value?.contentWindow
  if (win && iframeReady.value) {
    win.postMessage({ type: 'cf:director-pan-mode', enabled }, '*')
  }
}

function togglePanPickMode() {
  if (!selectedCameraClip.value || getClipActionType(selectedCameraClip.value) !== 'camera') return
  const next = !panPickMode.value
  if (next) {
    stopPlayback()
    // 跳到本运镜块结束帧，让用户在当前视角基础上拖拽微调中心点
    const endMs = selectedCameraClip.value.startMs + selectedCameraClip.value.durationMs
    seekTo(endMs)
  }
  setPanPickMode(next)
}

// ---------- 轨道管理（5 种轨道，排序 / 重命名 / 锁定 / 静音 / 删除） ----------
function startTrackRowDrag(e: PointerEvent, trackId: string) {
  if (e.button !== 0) return
  const target = e.target as HTMLElement | null
  if (target?.closest('button') || target?.closest('input')) return
  e.preventDefault()
  e.stopPropagation()
  draggingTrackId.value = trackId
  pushUndoSnapshot()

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
    persistTimeline({ ...timeline.value, tracks }, false)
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

function beginRenameTrack(trk: DirectorTrackDef) {
  editingTrackId.value = trk.id
  editingTrackName.value = trk.name
}

function commitRenameTrack(trkId: string) {
  const trimmed = editingTrackName.value.trim()
  editingTrackId.value = ''
  if (!trimmed) return
  persistTimeline({
    ...timeline.value,
    tracks: timeline.value.tracks.map((t) => (t.id === trkId ? { ...t, name: trimmed } : t)),
  })
}

function addTrack(kind: DirectorTrackKind) {
  const sameKindCount = timeline.value.tracks.filter((t) => t.kind === kind).length
  const newTrack: DirectorTrackDef = {
    id: `trk-${kind}-${Date.now().toString(36)}`,
    kind,
    name: `${TRACK_KIND_META[kind].label} ${sameKindCount + 1}`,
  }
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

function toggleTrackLock(trackId: string) {
  persistTimeline({
    ...timeline.value,
    tracks: timeline.value.tracks.map((t) => (t.id === trackId ? { ...t, locked: !t.locked } : t)),
  })
}

function removeTrack(track: DirectorTrackDef) {
  if (track.locked) {
    toast.push('info', '该轨道已锁定，请先解锁后再删除')
    return
  }
  if (timeline.value.tracks.length <= 1) {
    toast.push('info', '至少保留一条轨道')
    return
  }
  const clipCount =
    timeline.value.cameraClips.filter((c) => c.trackId === track.id).length +
    timeline.value.subtitleClips.filter((c) => c.trackId === track.id).length +
    timeline.value.audioClips.filter((c) => c.trackId === track.id).length
  requestConfirm(
    `删除「${track.name}」轨道`,
    clipCount > 0
      ? `该轨道上的 ${clipCount} 个片段会一并删除，删除后可按 Ctrl+Z 撤销。`
      : '该轨道暂无片段，删除后可按 Ctrl+Z 撤销。',
    () => doRemoveTrack(track),
  )
}

function doRemoveTrack(track: DirectorTrackDef) {
  persistTimeline({
    ...timeline.value,
    tracks: timeline.value.tracks.filter((t) => t.id !== track.id),
    cameraClips: timeline.value.cameraClips.filter((c) => c.trackId !== track.id),
    subtitleClips: timeline.value.subtitleClips.filter((c) => c.trackId !== track.id),
    audioClips: timeline.value.audioClips.filter((c) => c.trackId !== track.id),
  })
  applyFrameToIframe(currentTimeMs.value)
}

function ensureTrackOfKind(kind: DirectorTrackKind): string {
  const existing = timeline.value.tracks.find((t) => t.kind === kind && !t.locked) || timeline.value.tracks.find((t) => t.kind === kind)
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

function addMotionClipToTrack(trackId: string, actionType: DirectorMotionActionType, desiredStartMs?: number) {
  if (isTrackLocked(trackId)) {
    toast.push('info', '该轨道已锁定')
    return
  }
  const fps = timeline.value.fps || 30
  const firstCardId = schemaCards.value[0]?.id || 'overview'
  const defaultFrames = actionType === 'stand' || actionType === 'card-anim' ? fps * 3 : fps
  const durationMs = frameToMs(defaultFrames, fps)
  const startMs = findNextFreeStart(
    getCameraClipsForTrack(trackId),
    desiredStartMs ?? currentTimeMs.value,
    durationMs,
    fps,
  )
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
    animSourceDurationMs: durationMs,
    animSpeed: 1,
    animOffsetMs: 0,
  }
  persistTimeline({ ...timeline.value, cameraClips: [...timeline.value.cameraClips, clip] })
  selectedClip.value = { kind: 'camera', id: clip.id }
  applyFrameToIframe(currentTimeMs.value)
}

function addClipToTrack(track: DirectorTrackDef, desiredStartMs?: number) {
  if (track.locked) {
    toast.push('info', '该轨道已锁定')
    return
  }
  if (track.kind === 'camera') {
    addMotionClipToTrack(track.id, 'camera', desiredStartMs)
    return
  }
  if (track.kind === 'effect') {
    addMotionClipToTrack(track.id, 'stand', desiredStartMs)
    return
  }
  if (track.kind === 'subtitle') {
    const durationMs = 3000
    const startMs = findNextFreeStart(
      getSubtitleClipsForTrack(track.id),
      desiredStartMs ?? currentTimeMs.value,
      durationMs,
      timeline.value.fps,
    )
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
  const durationMs = track.kind === 'bgm' ? totalDurationMs.value : 4000
  const startMs = findNextFreeStart(
    getAudioClipsForTrack(track.id),
    desiredStartMs ?? (track.kind === 'bgm' ? 0 : currentTimeMs.value),
    durationMs,
    timeline.value.fps,
  )
  const clip: DirectorAudioClip = {
    id: `aud-${Date.now().toString(36)}`,
    trackId: track.id,
    track: track.kind,
    label: track.kind === 'voice' ? '配音/音效' : '背景音乐',
    url: '',
    startMs,
    durationMs,
    volume: track.kind === 'bgm' ? 0.35 : 1,
    fadeInMs: track.kind === 'bgm' ? 800 : 0,
    fadeOutMs: track.kind === 'bgm' ? 1000 : 0,
    ducking: track.kind === 'bgm',
  }
  persistTimeline({ ...timeline.value, audioClips: [...timeline.value.audioClips, clip] })
  selectedClip.value = { kind: 'audio', id: clip.id }
  ensureWaveformsLoaded()
}

// ---------- 本地音频上传（存素材目录 + 自动识别真实时长 + 渲染波形） ----------
function triggerAudioUpload() {
  audioFileInputRef.value?.click()
}

async function handleAudioFileSelected(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const targetClip = selectedAudioClip.value
  if (!file || !targetClip) return
  if (isTrackLocked(targetClip.trackId)) {
    toast.push('info', '该轨道已锁定')
    return
  }

  uploadingAudio.value = true
  try {
    const uploadUrl = `${cleanBaseUrl(settings.normalizedUrl)}/api/media/upload?name=${encodeURIComponent(file.name)}`
    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'audio/mpeg' },
      body: file,
    })
    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
    if (!res.ok || !data.url) {
      throw new Error(data.error || `上传失败 (${res.status})`)
    }
    const full = resolveMediaFullUrl(data.url)
    const decoded = await loadAudioWaveform(full, 72)
    const realDurMs = decoded ? snapMsToFrame(decoded.durationMs, timeline.value.fps) : targetClip.durationMs
    if (decoded) waveforms[full] = decoded.peaks

    const sameTrackOthers = timeline.value.audioClips.filter(
      (c) => c.id !== targetClip.id && c.trackId === targetClip.trackId,
    )
    const clampedDur = clampDurationNoOverlap(
      sameTrackOthers,
      targetClip.startMs,
      realDurMs,
      frameToMs(1, timeline.value.fps),
    )

    updateSelectedAudio({
      label: file.name.replace(/\.[^.]+$/, ''),
      url: data.url,
      durationMs: clampedDur,
    })
    toast.push('success', `已导入音频（${formatTimecode(clampedDur)}）`)
  } catch (err) {
    toast.push('error', '导入音频失败', err instanceof Error ? err.message : String(err))
  } finally {
    uploadingAudio.value = false
  }
}

// ---------- 复制 / 粘贴 / 克隆 / 删除 ----------
function copySelectedClip() {
  if (selectedCameraClip.value) {
    clipboardClip.value = { kind: 'camera', data: { ...selectedCameraClip.value } }
  } else if (selectedSubtitleClip.value) {
    clipboardClip.value = { kind: 'subtitle', data: { ...selectedSubtitleClip.value } }
  } else if (selectedAudioClip.value) {
    clipboardClip.value = { kind: 'audio', data: { ...selectedAudioClip.value } }
  } else {
    return
  }
  toast.push('info', '已复制片段')
}

function pasteClipAt(targetTrackId?: string, atMs?: number) {
  if (!clipboardClip.value) return
  const { kind, data } = clipboardClip.value
  const fps = timeline.value.fps
  const desiredMs = atMs ?? currentTimeMs.value

  if (kind === 'camera') {
    const src = data as DirectorCameraClip
    const trkId = targetTrackId || src.trackId || ensureTrackOfKind(getClipActionType(src) === 'camera' ? 'camera' : 'effect')
    if (isTrackLocked(trkId)) {
      toast.push('info', '目标轨道已锁定')
      return
    }
    const startMs = findNextFreeStart(getCameraClipsForTrack(trkId), desiredMs, src.durationMs, fps)
    const cloned: DirectorCameraClip = { ...src, id: `cam-${Date.now().toString(36)}`, trackId: trkId, startMs }
    persistTimeline({ ...timeline.value, cameraClips: [...timeline.value.cameraClips, cloned] })
    selectedClip.value = { kind: 'camera', id: cloned.id }
  } else if (kind === 'subtitle') {
    const src = data as DirectorSubtitleClip
    const trkId = targetTrackId || src.trackId || ensureTrackOfKind('subtitle')
    if (isTrackLocked(trkId)) {
      toast.push('info', '目标轨道已锁定')
      return
    }
    const startMs = findNextFreeStart(getSubtitleClipsForTrack(trkId), desiredMs, src.durationMs, fps)
    const cloned: DirectorSubtitleClip = { ...src, id: `sub-${Date.now().toString(36)}`, trackId: trkId, startMs }
    persistTimeline({ ...timeline.value, subtitleClips: [...timeline.value.subtitleClips, cloned] })
    selectedClip.value = { kind: 'subtitle', id: cloned.id }
  } else {
    const src = data as DirectorAudioClip
    const trkId = targetTrackId || src.trackId || ensureTrackOfKind(src.track)
    if (isTrackLocked(trkId)) {
      toast.push('info', '目标轨道已锁定')
      return
    }
    const startMs = findNextFreeStart(getAudioClipsForTrack(trkId), desiredMs, src.durationMs, fps)
    const cloned: DirectorAudioClip = { ...src, id: `aud-${Date.now().toString(36)}`, trackId: trkId, startMs }
    persistTimeline({ ...timeline.value, audioClips: [...timeline.value.audioClips, cloned] })
    selectedClip.value = { kind: 'audio', id: cloned.id }
  }
  applyFrameToIframe(currentTimeMs.value)
}

function duplicateSelectedClip() {
  copySelectedClip()
  if (!clipboardClip.value) return
  const src = clipboardClip.value.data
  pasteClipAt(src.trackId, src.startMs + src.durationMs)
}

// ---------- 不可恢复操作的二次确认（删除片段 / 删除轨道） ----------
const pendingConfirm = ref<{ title: string; desc: string; action: () => void } | null>(null)

function requestConfirm(title: string, desc: string, action: () => void) {
  pendingConfirm.value = { title, desc, action }
}

function cancelConfirm() {
  pendingConfirm.value = null
}

function confirmPending() {
  const pending = pendingConfirm.value
  pendingConfirm.value = null
  pending?.action()
}

/** 片段可读名称：用于二次确认弹窗与提示文案 */
function clipLabelOf(kind: SelectionKind, id: string): string {
  if (kind === 'camera') {
    return timeline.value.cameraClips.find((x) => x.id === id)?.label?.trim() || '运镜片段'
  }
  if (kind === 'subtitle') {
    const text = timeline.value.subtitleClips.find((x) => x.id === id)?.text?.trim()
    return text ? `字幕「${text.slice(0, 10)}」` : '字幕片段'
  }
  const label = timeline.value.audioClips.find((x) => x.id === id)?.label?.trim()
  return label ? `音频「${label}」` : '音频片段'
}

/** 片段块像素宽度：低于 30px 时按最小可点击宽度渲染，避免块被压成 0 宽 */
function clipBlockPx(durationMs: number, minPx = 30): number {
  return Math.max(minPx, (durationMs / 1000) * pxPerSec.value)
}

function deleteClipBy(kind: SelectionKind, id: string, skipConfirm = false) {
  if (!skipConfirm) {
    requestConfirm('删除片段', `即将删除${clipLabelOf(kind, id)}，删除后可按 Ctrl+Z 撤销。`, () =>
      deleteClipBy(kind, id, true),
    )
    return
  }
  if (kind === 'camera') {
    const c = timeline.value.cameraClips.find((x) => x.id === id)
    if (c && isTrackLocked(c.trackId)) {
      toast.push('info', '该轨道已锁定')
      return
    }
    persistTimeline({ ...timeline.value, cameraClips: timeline.value.cameraClips.filter((x) => x.id !== id) })
  } else if (kind === 'subtitle') {
    const c = timeline.value.subtitleClips.find((x) => x.id === id)
    if (c && isTrackLocked(c.trackId)) {
      toast.push('info', '该轨道已锁定')
      return
    }
    persistTimeline({ ...timeline.value, subtitleClips: timeline.value.subtitleClips.filter((x) => x.id !== id) })
  } else {
    const c = timeline.value.audioClips.find((x) => x.id === id)
    if (c && isTrackLocked(c.trackId)) {
      toast.push('info', '该轨道已锁定')
      return
    }
    persistTimeline({ ...timeline.value, audioClips: timeline.value.audioClips.filter((x) => x.id !== id) })
  }
  if (selectedClip.value?.id === id) {
    selectedClip.value = null
    setPanPickMode(false)
  }
  applyFrameToIframe(currentTimeMs.value)
}

function deleteSelectedClip() {
  if (!selectedClip.value) return
  deleteClipBy(selectedClip.value.kind, selectedClip.value.id)
}

// ---------- 右键上下文菜单 ----------
function openClipContextMenu(e: MouseEvent, clipKind: SelectionKind, clipId: string, trackId: string) {
  e.preventDefault()
  e.stopPropagation()
  selectedClip.value = { kind: clipKind, id: clipId }
  ctxMenu.value = { kind: 'clip', x: e.clientX, y: e.clientY, clipKind, clipId, trackId }
}

function openLaneContextMenu(e: MouseEvent, track: DirectorTrackDef) {
  e.preventDefault()
  e.stopPropagation()
  const el = e.currentTarget as HTMLElement
  const rect = el.getBoundingClientRect()
  const scaleX = getElScaleX(el)
  const clickMs = snapMsToFrame(Math.max(0, (((e.clientX - rect.left) / scaleX) / pxPerSec.value) * 1000), timeline.value.fps)
  ctxMenu.value = { kind: 'lane', x: e.clientX, y: e.clientY, track, clickMs }
}

function closeContextMenu() {
  ctxMenu.value = null
}

function jumpToSelectedClipStart() {
  const clip = selectedCameraClip.value || selectedSubtitleClip.value || selectedAudioClip.value
  if (!clip) return
  seekTo(clip.startMs)
}

function previewSelectedCameraClip() {
  const clip = selectedCameraClip.value
  if (!clip) return
  setPanPickMode(false)
  const start = Math.max(0, clip.startMs - frameToMs(6, timeline.value.fps))
  previewStopAtMs = clip.startMs + clip.durationMs + frameToMs(10, timeline.value.fps)
  seekTo(start)
  livePlayMs = start
  lastAudioSyncWall = 0
  isPlaying.value = true
  lastPlayWallTime = 0
  syncAudioAt(livePlayMs, true)
  if (rafId !== null) cancelAnimationFrame(rafId)
  rafId = requestAnimationFrame(tickPlayback)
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
      inputs: { schema: upstreamData.value.schemaRaw },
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
  tiltX?: number,
  tiltY?: number,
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
      { type: 'cf:director-get-camera', requestId, focusCellId: focusCellId ?? null, userScale, tiltX, tiltY },
      '*',
    )
  })
}

async function refreshCardPanMap() {
  if (!iframeReady.value || schemaCards.value.length === 0) return
  const nextMap: Record<string, { panX: number; panY: number }> = { ...cardPanMap.value }
  for (const card of schemaCards.value) {
    const snap = await requestCameraFromIframe(card.id, 1.35, 26, 0)
    if (snap) nextMap[card.id] = { panX: snap.panX, panY: snap.panY }
  }
  cardPanMap.value = nextMap
  applyFrameToIframe(currentTimeMs.value)
}

function applyFrameToIframe(timeMs: number, deterministic?: boolean) {
  const win = iframeRef.value?.contentWindow
  if (!win || !iframeReady.value) return
  // 仅在播放中启用 deterministic 锁定（交给时间轴独占驱动）；空闲/暂停时必须为 false，否则 3D 舞台会跳过 updateAmbientCamera 导致无法拖拽缩放
  const effectiveDeterministic = deterministic !== undefined ? deterministic : isPlaying.value
  const frame = evaluateDirectorFrameAt(timeline.value, timeMs, cardPanMap.value, effectiveDeterministic)
  try {
    win.postMessage({ type: 'cf:director-apply', state: frame }, '*')
  } catch {
    win.postMessage({ type: 'cf:director-apply', state: JSON.parse(JSON.stringify(frame)) }, '*')
  }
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
      if (Math.abs(el.currentTime - targetSec) > 0.25) el.currentTime = targetSec
      el.volume = Math.max(0, Math.min(1, getAudioGainAt(clip, timeMs, activeVoiceList)))
      if (el.paused) void el.play().catch(() => {})
    } else if (!el.paused) {
      el.pause()
    }
  }
}

function syncPlayheadDom(ms: number) {
  if (playheadElRef.value) {
    playheadElRef.value.style.transform = `translateX(${((ms / 1000) * pxPerSec.value).toFixed(2)}px)`
  }
  if (timecodeElRef.value) {
    const text = formatTimecode(ms)
    if (text !== lastTimecodeText) {
      lastTimecodeText = text
      timecodeElRef.value.textContent = text
    }
  }
}

function stopPlayback() {
  const finalMs = isPlaying.value ? livePlayMs : currentTimeMs.value
  isPlaying.value = false
  previewStopAtMs = null
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  currentTimeMs.value = Math.round(finalMs)
  syncPlayheadDom(currentTimeMs.value)
  syncAudioAt(currentTimeMs.value, false)
  applyFrameToIframe(currentTimeMs.value, false)
}

function autoFollowPlayhead(ms: number) {
  const scroller = timelineScrollRef.value
  if (!scroller) return
  const headX = (ms / 1000) * pxPerSec.value
  const viewLeft = scroller.scrollLeft
  const viewRight = viewLeft + scroller.clientWidth
  if (headX > viewRight - 40) {
    scroller.scrollLeft = headX - 60
  } else if (headX < viewLeft) {
    scroller.scrollLeft = Math.max(0, headX - 40)
  }
}

function tickPlayback(now: number) {
  if (!isPlaying.value) return
  if (!lastPlayWallTime) lastPlayWallTime = now
  const dt = Math.min(100, now - lastPlayWallTime)
  lastPlayWallTime = now
  const nextMs = livePlayMs + dt
  const stopBoundary = previewStopAtMs ?? totalDurationMs.value
  if (nextMs >= stopBoundary) {
    livePlayMs = Math.min(stopBoundary, totalDurationMs.value)
    syncPlayheadDom(livePlayMs)
    applyFrameToIframe(livePlayMs, true)
    stopPlayback()
    return
  }
  livePlayMs = nextMs
  syncPlayheadDom(livePlayMs)
  applyFrameToIframe(livePlayMs, true)
  // 音频由浏览器原生线程推进，每 ~100ms 校准一次启停与淡入淡出即可，避免每帧创建 Set 与遍历
  if (now - lastAudioSyncWall >= 100) {
    lastAudioSyncWall = now
    syncAudioAt(livePlayMs, true)
  }
  autoFollowPlayhead(livePlayMs)
  rafId = requestAnimationFrame(tickPlayback)
}

function togglePlay() {
  if (isPlaying.value) {
    stopPlayback()
    return
  }
  setPanPickMode(false)
  if (currentTimeMs.value >= totalDurationMs.value - 50) {
    currentTimeMs.value = 0
  }
  livePlayMs = currentTimeMs.value
  lastAudioSyncWall = 0
  previewStopAtMs = null
  isPlaying.value = true
  lastPlayWallTime = 0
  syncAudioAt(livePlayMs, true)
  rafId = requestAnimationFrame(tickPlayback)
}

function seekTo(ms: number) {
  const clamped = Math.max(0, Math.min(totalDurationMs.value, Math.round(ms)))
  livePlayMs = clamped
  currentTimeMs.value = clamped
  syncPlayheadDom(clamped)
  applyFrameToIframe(clamped, isPlaying.value)
  syncAudioAt(clamped, isPlaying.value)
}

function stepFrame(delta: number) {
  stopPlayback()
  const curF = msToFrame(currentTimeMs.value, timeline.value.fps)
  const maxF = msToFrame(totalDurationMs.value, timeline.value.fps)
  const nextFrame = Math.max(0, Math.min(maxF, curF + delta))
  seekTo(frameToMs(nextFrame, timeline.value.fps))
}

function updateSelectedCamera(
  patch: Partial<DirectorCameraClip>,
  recordHistory = true,
  skipIframeSync = false,
) {
  const cur = selectedCameraClip.value
  if (!cur || isTrackLocked(cur.trackId)) return
  const nextPatch = { ...patch }
  const sameTrackOthers = timeline.value.cameraClips.filter((c) => c.id !== cur.id && c.trackId === cur.trackId)
  const minDur = frameToMs(1, timeline.value.fps)
  if (typeof nextPatch.startMs === 'number') {
    const dur = typeof nextPatch.durationMs === 'number' ? nextPatch.durationMs : cur.durationMs
    nextPatch.startMs = resolveNonOverlappingStart(sameTrackOthers, nextPatch.startMs, dur, cur.startMs, timeline.value.fps)
  }
  if (typeof nextPatch.durationMs === 'number') {
    const start = typeof nextPatch.startMs === 'number' ? nextPatch.startMs : cur.startMs
    nextPatch.durationMs = clampDurationNoOverlap(sameTrackOthers, start, nextPatch.durationMs, minDur)
  }
  persistTimeline(
    {
      ...timeline.value,
      cameraClips: timeline.value.cameraClips.map((c) => (c.id === cur.id ? { ...c, ...nextPatch } : c)),
    },
    recordHistory,
  )
  // 若正在调节倾角/缩放，把预览时间贴到本运镜块末帧，所见即所得
  if (typeof patch.tiltX === 'number' || typeof patch.userScale === 'number') {
    const endMs = (nextPatch.startMs ?? cur.startMs) + (nextPatch.durationMs ?? cur.durationMs)
    if (currentTimeMs.value < (nextPatch.startMs ?? cur.startMs) || currentTimeMs.value > endMs) {
      currentTimeMs.value = endMs
    }
  }
  if (!skipIframeSync) {
    applyFrameToIframe(currentTimeMs.value)
  }
}

function updateSelectedSubtitle(patch: Partial<DirectorSubtitleClip>) {
  const cur = selectedSubtitleClip.value
  if (!cur || isTrackLocked(cur.trackId)) return
  persistTimeline({
    ...timeline.value,
    subtitleClips: timeline.value.subtitleClips.map((c) => (c.id === cur.id ? { ...c, ...patch } : c)),
  })
  applyFrameToIframe(currentTimeMs.value)
}

function updateSelectedAudio(patch: Partial<DirectorAudioClip>) {
  const cur = selectedAudioClip.value
  if (!cur || isTrackLocked(cur.trackId)) return
  persistTimeline({
    ...timeline.value,
    audioClips: timeline.value.audioClips.map((c) => (c.id === cur.id ? { ...c, ...patch } : c)),
  })
  if (patch.url) ensureWaveformsLoaded()
}

// ---------- 时间轴标尺拖动 & Ctrl+滚轮缩放 & 左右双边裁剪/磁吸参考线 ----------
function handleTimelineWheel(e: WheelEvent) {
  if (!e.ctrlKey && !e.metaKey) return
  e.preventDefault()
  const factor = e.deltaY < 0 ? 1.15 : 0.87
  pxPerSec.value = Math.max(20, Math.min(200, Math.round(pxPerSec.value * factor)))
}

function startRulerScrub(e: PointerEvent, rulerEl: HTMLElement | null) {
  if (e.button !== 0 || !rulerEl) return
  e.preventDefault()
  e.stopPropagation()
  const updateFromClientX = (clientX: number) => {
    const rect = rulerEl.getBoundingClientRect()
    const scaleX = rulerEl.offsetWidth > 0 ? rect.width / rulerEl.offsetWidth : 1
    const safeScale = Number.isFinite(scaleX) && scaleX > 0.05 ? scaleX : 1
    const x = Math.max(0, (clientX - rect.left) / safeScale)
    seekTo(snapMsToFrame((x / pxPerSec.value) * 1000, timeline.value.fps))
  }
  updateFromClientX(e.clientX)
  const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX)
  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}

function handleRulerPointerDown(e: PointerEvent) {
  startRulerScrub(e, (e.currentTarget as HTMLElement) || rulerElRef.value)
}

function handlePlayheadPointerDown(e: PointerEvent) {
  startRulerScrub(e, rulerElRef.value)
}

function startClipDrag(
  e: PointerEvent,
  kind: SelectionKind,
  trackKind: DirectorTrackKind,
  clipId: string,
  mode: 'move' | 'resize-left' | 'resize-right',
) {
  if (e.button !== 0) return
  e.stopPropagation()
  closeContextMenu()
  selectedClip.value = { kind, id: clipId }

  const list =
    kind === 'camera'
      ? timeline.value.cameraClips
      : kind === 'subtitle'
        ? timeline.value.subtitleClips
        : timeline.value.audioClips
  const target = list.find((item) => item.id === clipId)
  if (!target) return
  if (isTrackLocked(target.trackId)) {
    toast.push('info', '该轨道已锁定')
    return
  }

  pushUndoSnapshot()
  const startClientX = e.clientX
  const origStart = target.startMs
  const origDuration = target.durationMs
  const origEnd = origStart + origDuration

  // 收集全轨磁吸锚点（播放头 + 所有轨道其他片段的起止边缘）
  const snapPoints: number[] = [currentTimeMs.value]
  for (const c of timeline.value.cameraClips) {
    if (c.id !== clipId) snapPoints.push(c.startMs, c.startMs + c.durationMs)
  }
  for (const c of timeline.value.subtitleClips) {
    if (c.id !== clipId) snapPoints.push(c.startMs, c.startMs + c.durationMs)
  }
  for (const c of timeline.value.audioClips) {
    if (c.id !== clipId) snapPoints.push(c.startMs, c.startMs + c.durationMs)
  }

  const snapWithGuide = (val: number, altKey: boolean): number => {
    const useSnap = snapEnabled.value && !altKey
    if (useSnap) {
      const thresholdMs = Math.max(80, (10 / pxPerSec.value) * 1000)
      for (const sp of snapPoints) {
        if (Math.abs(val - sp) <= thresholdMs) {
          const snapped = snapMsToFrame(sp, timeline.value.fps)
          snapGuideMs.value = snapped
          return snapped
        }
      }
    }
    snapGuideMs.value = null
    return snapMsToFrame(Math.max(0, val), timeline.value.fps)
  }

  const onMove = (ev: PointerEvent) => {
    const scaleX = getElScaleX(rulerElRef.value || timelineScrollRef.value)
    const deltaMs = (((ev.clientX - startClientX) / scaleX) / pxPerSec.value) * 1000
    const currentList =
      kind === 'camera'
        ? timeline.value.cameraClips
        : kind === 'subtitle'
          ? timeline.value.subtitleClips
          : timeline.value.audioClips
    const minDur = frameToMs(1, timeline.value.fps)

    if (mode === 'move') {
      let hoveredTrackId: string | undefined
      const under = document.elementsFromPoint(ev.clientX, ev.clientY)
      for (const el of under) {
        const laneEl = (el as HTMLElement).closest?.('[data-track-id]') as HTMLElement | null
        if (laneEl && laneEl.dataset.trackKind === trackKind && laneEl.dataset.trackId) {
          if (!isTrackLocked(laneEl.dataset.trackId)) {
            hoveredTrackId = laneEl.dataset.trackId
          }
          break
        }
      }

      const desiredStart = Math.max(0, snapWithGuide(origStart + deltaMs, ev.altKey))
      const targetTrackId = hoveredTrackId || target.trackId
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
      const targetStillOverlaps = sameTrackOthers.some(
        (o) => safeStart < o.startMs + o.durationMs && safeStart + origDuration > o.startMs,
      )
      const finalTrackId = targetStillOverlaps ? currentSelf?.trackId : targetTrackId
      const finalStart = targetStillOverlaps ? fallbackStart : safeStart

      if (kind === 'camera') {
        persistTimeline(
          {
            ...timeline.value,
            cameraClips: timeline.value.cameraClips.map((c) =>
              c.id === clipId ? { ...c, startMs: finalStart, trackId: finalTrackId } : c,
            ),
          },
          false,
        )
      } else if (kind === 'subtitle') {
        persistTimeline(
          {
            ...timeline.value,
            subtitleClips: timeline.value.subtitleClips.map((c) =>
              c.id === clipId ? { ...c, startMs: finalStart, trackId: finalTrackId } : c,
            ),
          },
          false,
        )
      } else {
        persistTimeline(
          {
            ...timeline.value,
            audioClips: timeline.value.audioClips.map((c) =>
              c.id === clipId ? { ...c, startMs: finalStart, trackId: finalTrackId } : c,
            ),
          },
          false,
        )
      }
    } else if (mode === 'resize-left') {
      const desiredStart = snapWithGuide(origStart + deltaMs, ev.altKey)
      const sameTrackOthers = currentList.filter((c) => c.id !== clipId && c.trackId === target.trackId)
      const { startMs: nextStart, durationMs: nextDur } = clampLeftTrimNoOverlap(
        sameTrackOthers,
        origEnd,
        desiredStart,
        minDur,
        timeline.value.fps,
      )
      if (kind === 'camera') {
        persistTimeline(
          {
            ...timeline.value,
            cameraClips: timeline.value.cameraClips.map((c) =>
              c.id === clipId ? { ...c, startMs: nextStart, durationMs: nextDur } : c,
            ),
          },
          false,
        )
      } else if (kind === 'subtitle') {
        persistTimeline(
          {
            ...timeline.value,
            subtitleClips: timeline.value.subtitleClips.map((c) =>
              c.id === clipId ? { ...c, startMs: nextStart, durationMs: nextDur } : c,
            ),
          },
          false,
        )
      } else {
        persistTimeline(
          {
            ...timeline.value,
            audioClips: timeline.value.audioClips.map((c) =>
              c.id === clipId ? { ...c, startMs: nextStart, durationMs: nextDur } : c,
            ),
          },
          false,
        )
      }
    } else {
      const nextEnd = snapWithGuide(origEnd + deltaMs, ev.altKey)
      const sameTrackOthers = currentList.filter((c) => c.id !== clipId && c.trackId === target.trackId)
      const nextDur = clampDurationNoOverlap(sameTrackOthers, origStart, nextEnd - origStart, minDur)
      if (kind === 'camera') {
        persistTimeline(
          {
            ...timeline.value,
            cameraClips: timeline.value.cameraClips.map((c) => (c.id === clipId ? { ...c, durationMs: nextDur } : c)),
          },
          false,
        )
      } else if (kind === 'subtitle') {
        persistTimeline(
          {
            ...timeline.value,
            subtitleClips: timeline.value.subtitleClips.map((c) => (c.id === clipId ? { ...c, durationMs: nextDur } : c)),
          },
          false,
        )
      } else {
        persistTimeline(
          {
            ...timeline.value,
            audioClips: timeline.value.audioClips.map((c) => (c.id === clipId ? { ...c, durationMs: nextDur } : c)),
          },
          false,
        )
      }
    }
    applyFrameToIframe(currentTimeMs.value)
  }

  const onUp = () => {
    snapGuideMs.value = null
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

// ---------- 快捷键 ----------
function handleWorkspaceKeydown(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
  const ctrl = e.ctrlKey || e.metaKey

  if (e.code === 'Space') {
    e.preventDefault()
    e.stopPropagation()
    togglePlay()
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    e.stopPropagation()
    stepFrame(-1)
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    e.stopPropagation()
    stepFrame(1)
  } else if (e.key === 'Home') {
    e.preventDefault()
    e.stopPropagation()
    stopPlayback()
    seekTo(0)
  } else if (e.key === 'End') {
    e.preventDefault()
    e.stopPropagation()
    stopPlayback()
    seekTo(totalDurationMs.value)
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (selectedClip.value) {
      e.preventDefault()
      e.stopPropagation()
      deleteSelectedClip()
    }
  } else if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    e.preventDefault()
    e.stopPropagation()
    handleUndo()
  } else if ((ctrl && e.key.toLowerCase() === 'y') || (ctrl && e.shiftKey && e.key.toLowerCase() === 'z')) {
    e.preventDefault()
    e.stopPropagation()
    handleRedo()
  } else if (ctrl && e.key.toLowerCase() === 'c') {
    if (selectedClip.value) {
      e.preventDefault()
      e.stopPropagation()
      copySelectedClip()
    }
  } else if (ctrl && e.key.toLowerCase() === 'v') {
    if (clipboardClip.value) {
      e.preventDefault()
      e.stopPropagation()
      pasteClipAt()
    }
  } else if (ctrl && e.key.toLowerCase() === 'd') {
    if (selectedClip.value) {
      e.preventDefault()
      e.stopPropagation()
      duplicateSelectedClip()
    }
  }
}

async function toggleFullscreen() {
  const el = workspaceRef.value
  if (!el) return
  try {
    if (document.fullscreenElement === el) await document.exitFullscreen()
    else await el.requestFullscreen()
  } catch {
    /* ignore */
  }
}

function handleFullscreenChange() {
  isFullscreen.value = document.fullscreenElement === workspaceRef.value
}

// ---------- 异步导出 MP4 + 实时帧进度 + 可取消 ----------
function stopExportPolling() {
  if (exportPollTimer !== null) {
    window.clearInterval(exportPollTimer)
    exportPollTimer = null
  }
}

async function handleCancelExport() {
  if (!exportJobId.value) return
  try {
    await fetch(`${cleanBaseUrl(settings.normalizedUrl)}/api/director/export-video/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId: exportJobId.value }),
    })
  } catch {
    /* ignore */
  }
  stopExportPolling()
  exporting.value = false
  exportJobId.value = ''
  exportPercent.value = 0
  exportStage.value = ''
  exportFrameText.value = ''
  toast.push('info', '已取消视频导出')
}

async function handleExportVideo() {
  stopPlayback()
  setPanPickMode(false)
  if (timeline.value.cameraClips.length === 0) {
    toast.push('info', '请先添加或一键生成镜头后再导出')
    return
  }
  exporting.value = true
  exportPercent.value = 2
  exportStage.value = '启动导出任务...'
  exportFrameText.value = ''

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
    const startData = (await res.json().catch(() => ({}))) as { jobId?: string; totalFrames?: number; error?: string }
    if (!res.ok || !startData.jobId) {
      throw new Error(startData.error || `启动导出失败 (${res.status})`)
    }
    exportJobId.value = startData.jobId
    exportFrameText.value = `0 / ${startData.totalFrames || 0}f`

    stopExportPolling()
    exportPollTimer = window.setInterval(async () => {
      if (!exportJobId.value) return
      try {
        const sRes = await fetch(
          `${cleanBaseUrl(settings.normalizedUrl)}/api/director/export-video/status?jobId=${encodeURIComponent(exportJobId.value)}`,
        )
        const st = (await sRes.json().catch(() => ({}))) as {
          status?: string
          stage?: string
          currentFrame?: number
          totalFrames?: number
          percent?: number
          url?: string
          error?: string
        }
        exportStage.value = st.stage || '导出中...'
        exportPercent.value = st.percent ?? exportPercent.value
        exportFrameText.value = `${st.currentFrame ?? 0} / ${st.totalFrames ?? 0}f`

        if (st.status === 'done' && st.url) {
          stopExportPolling()
          exporting.value = false
          exportJobId.value = ''
          graph.updateWidget(props.id, 'videoUrl', st.url)
          syncNodeOutputs(timeline.value, st.url)
          toast.push('success', '视频已导出并保存到素材目录')
        } else if (st.status === 'error' || st.status === 'cancelled') {
          stopExportPolling()
          exporting.value = false
          exportJobId.value = ''
          if (st.status === 'error') {
            toast.push('error', '导出视频失败', st.error || '未知错误')
          }
        }
      } catch {
        /* ignore transient poll error */
      }
    }, 350)
  } catch (err) {
    stopExportPolling()
    exporting.value = false
    exportJobId.value = ''
    toast.push('error', '导出视频失败', err instanceof Error ? err.message : String(err))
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

  if (msg.type === 'cf:director-pan-live' && panPickMode.value && selectedCameraClip.value) {
    updateSelectedCamera(
      {
        targetCellId: 'custom',
        panX: Number(msg.panX || 0),
        panY: Number(msg.panY || 0),
      },
      false,
      true,
    )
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
  () => selectedClip.value?.id,
  () => {
    if (panPickMode.value) setPanPickMode(false)
  },
)

watch(
  () => props.data.widgets?.timelineJson,
  (raw) => {
    if (internalSyncing) return
    timeline.value = parseDirectorTimeline(raw)
    ensureWaveformsLoaded()
    applyFrameToIframe(currentTimeMs.value)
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
  window.addEventListener('click', closeContextMenu)
  document.addEventListener('fullscreenchange', handleFullscreenChange)
  syncNodeOutputs(
    timeline.value,
    String(props.data.widgets?.videoUrl || '') || undefined,
    String(props.data.widgets?.htmlUrl || '') || undefined,
  )
  ensureWaveformsLoaded()
})

watch(
  () => [isPlaying.value, isFullscreen.value] as const,
  ([playing, full]) => {
    if (full) {
      applyFrameToIframe(currentTimeMs.value, playing)
    }
  },
)

onBeforeUnmount(() => {
  previewResizeObserver?.disconnect()
  previewResizeObserver = null
  stopPlayback()
  stopExportPolling()
  window.removeEventListener('message', handleWindowMessage)
  window.removeEventListener('click', closeContextMenu)
  document.removeEventListener('fullscreenchange', handleFullscreenChange)
  for (const el of audioElements.values()) el.pause()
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
      <!-- 编排主容器：支持键盘快捷键与单实例原生全屏剪辑；鼠标移入时按需加载 3D 舞台 -->
      <div
        ref="workspaceRef"
        tabindex="0"
        class="nodrag nopan mt-1.5 flex min-h-0 flex-1 flex-col gap-2 rounded-xl outline-none"
        :class="isFullscreen ? 'h-screen w-screen bg-[#0f1117] p-3' : 'min-h-[540px]'"
        @mousedown.stop
        @keydown="handleWorkspaceKeydown"
      >
        <!-- 隐藏本地音频上传输入框 -->
        <input
          ref="audioFileInputRef"
          type="file"
          accept="audio/*"
          class="hidden"
          @change="handleAudioFileSelected"
        />

        <Teleport to="body">
          <!-- 不可恢复操作的二次确认弹窗（删除片段 / 删除轨道） -->
          <div
            v-if="pendingConfirm"
            class="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4"
            @mousedown.stop
            @click.self="cancelConfirm"
          >
            <div class="w-[286px] rounded-xl border border-line bg-ui-850 p-3 shadow-2xl">
              <div class="text-[12px] font-semibold text-ui-100">{{ pendingConfirm.title }}</div>
              <div class="mt-1 text-[11px] leading-relaxed text-ui-400">{{ pendingConfirm.desc }}</div>
              <div class="mt-3 flex justify-end gap-1.5">
                <button
                  type="button"
                  class="flex h-6 items-center justify-center rounded-md bg-[var(--overlay-soft)] px-2.5 text-[11px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click="cancelConfirm"
                >
                  取消
                </button>
                <button
                  type="button"
                  class="flex h-6 items-center justify-center rounded-md bg-rose-500 px-2.5 text-[11px] font-medium text-white transition hover:bg-rose-400"
                  @click="confirmPending"
                >
                  删除
                </button>
              </div>
            </div>
          </div>
        </Teleport>

        <!-- 顶部区域：左侧设置项（204px）+ 右侧 AI 智能体对话框，与其它分镜组件保持一致 -->
        <div
          v-if="!isFullscreen"
          class="grid shrink-0 grid-cols-[204px_minmax(0,1fr)] gap-2"
        >
          <!-- 左侧：编排设置项 -->
          <div class="flex flex-col gap-2 rounded-lg bg-[var(--overlay-faint)] p-2">
            <!-- 编排模型 -->
            <div>
              <div class="mb-0.5 text-[9px] text-ui-500">编排模型</div>
              <select
                v-model="selectedModel"
                class="nodrag nopan field h-[24px] w-full px-1.5 text-[10px] text-ui-300"
                title="选择用于编排镜头与动效的对话模型"
                @mousedown.stop
              >
                <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
                  <option v-for="m in group.models" :key="m.id" :value="m.id">
                    {{ m.name || m.id }}
                  </option>
                </optgroup>
              </select>
            </div>

            <!-- 画面比例 + 帧率 -->
            <div class="grid grid-cols-2 gap-1.5">
              <div>
                <div class="mb-0.5 text-[9px] text-ui-500">画面比例</div>
                <select
                  :value="timeline.aspectRatio"
                  class="nodrag nopan field h-[24px] w-full px-1.5 text-[10px] text-ui-200"
                  @mousedown.stop
                  @change="(e) => persistTimeline({ ...timeline, aspectRatio: (e.target as HTMLSelectElement).value as DirectorAspectRatio })"
                >
                  <option v-for="ar in ASPECT_OPTIONS" :key="ar" :value="ar">{{ ar }}</option>
                </select>
              </div>
              <div>
                <div class="mb-0.5 text-[9px] text-ui-500">导出帧率</div>
                <select
                  :value="timeline.fps"
                  class="nodrag nopan field h-[24px] w-full px-1.5 text-[10px] text-ui-200"
                  @mousedown.stop
                  @change="(e) => persistTimeline({ ...timeline, fps: Number((e.target as HTMLSelectElement).value) })"
                >
                  <option :value="30">30fps</option>
                  <option :value="60">60fps</option>
                </select>
              </div>
            </div>

            <!-- 字幕样式（复用视频-图片分镜同款弹窗配置） -->
            <div>
              <div class="mb-0.5 text-[9px] text-ui-500">字幕样式</div>
              <button
                type="button"
                class="nodrag nopan flex h-[24px] w-full items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 text-[9.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                title="设置视频字幕位置、大小与颜色（支持拖动预览）"
                @mousedown.stop
                @click.stop="subtitleModalOpen = true"
              >
                <Subtitles :size="10" />
                <span
                  class="inline-block size-2 rounded-full border"
                  :style="{
                    background: subtitleStyle.color,
                    borderColor: subtitleStyle.outlineColor,
                  }"
                />
                <span>配置</span>
              </button>
            </div>

            <!-- 显示网格开关 -->
            <div class="flex items-center justify-between gap-2 px-1 py-1">
              <span class="text-[9.5px] text-ui-300">显示地面网格</span>
              <a-switch
                :checked="timeline.showGrid"
                size="small"
                @change="(v: boolean | string | number) => persistTimeline({ ...timeline, showGrid: Boolean(v) })"
              />
            </div>
          </div>

          <!-- 右侧：智能体对话框 -->
          <div class="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg bg-[var(--overlay-faint)] p-2">
            <AgentChatPanel
              :node-id="id"
              :node-title="data.title"
              :data="data"
              :model="selectedModel"
              compact
              placeholder="告诉 AI 怎么编排（如：先全景2秒，再移到3D卡居中，先播立柱生长再播轨道环旋转，并配字幕）…"
              empty-title="3D 镜头 AI 编排已就绪"
              empty-sub="自动调用编排工具操作镜头轨、动效轨、字幕轨并实时同步预览"
              :extra-payload="buildDirectorChatExtra"
            />
          </div>
        </div>

        <!-- 播放与导出控制栏（单行精简） -->
        <div class="flex shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto rounded-xl bg-[var(--overlay-faint)] px-2.5 py-1.5">
          <div class="flex shrink-0 items-center gap-2">
            <a-button size="small" type="primary" @click="togglePlay">
              <Pause v-if="isPlaying" :size="12" />
              <Play v-else :size="12" />
              <span>{{ isPlaying ? '暂停' : '播放' }}</span>
            </a-button>
            <span class="shrink-0 whitespace-nowrap font-mono text-[11px] font-semibold text-ui-200">
              <span ref="timecodeElRef">{{ formatTimecode(currentTimeMs) }}</span> / {{ formatTimecode(totalDurationMs) }}
            </span>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <a-button size="small" type="text" :disabled="undoStack.length === 0" title="撤销 (Ctrl+Z)" @click="handleUndo">
              <Undo2 :size="12" />
            </a-button>
            <a-button size="small" type="text" :disabled="redoStack.length === 0" title="重做 (Ctrl+Y)" @click="handleRedo">
              <Redo2 :size="12" />
            </a-button>
            <!-- 清空当前时间轴的全部编排片段 -->
            <a-popconfirm
              title="清空全部镜头、动效、字幕与音频片段？"
              ok-text="清空"
              cancel-text="取消"
              @confirm="handleClearTimeline"
            >
              <a-button
                size="small"
                type="text"
                danger
                :disabled="!hasAnyClips"
                title="清空编排（可按 Ctrl+Z 撤销）"
              >
                <Trash2 :size="12" />
                <span>清空编排</span>
              </a-button>
            </a-popconfirm>
            <a-button size="small" type="primary" :loading="exporting" @click="handleExportVideo">
              <Download v-if="!exporting" :size="12" />
              <span>{{ exporting ? '导出中' : '导出 MP4' }}</span>
            </a-button>
            <a-button size="small" type="text" :title="isFullscreen ? '退出全屏' : '全屏剪辑'" @click="toggleFullscreen">
              <Minimize2 v-if="isFullscreen" :size="13" />
              <Maximize2 v-else :size="13" />
            </a-button>
          </div>
        </div>

        <!-- 实时导出进度条（仅导出期间显示，支持随时取消） -->
        <div
          v-if="exporting"
          class="flex shrink-0 items-center gap-2.5 rounded-xl bg-sky-500/10 px-3 py-1.5 text-[11px] text-ui-200"
        >
          <span class="shrink-0 font-medium text-sky-400">{{ exportStage }}</span>
          <span class="shrink-0 font-mono text-ui-300">{{ exportFrameText }}</span>
          <a-progress :percent="exportPercent" size="small" class="m-0 flex-1" />
          <a-button size="small" type="text" danger @click="handleCancelExport">
            <X :size="12" />
            <span>取消</span>
          </a-button>
        </div>

        <!-- 中间区：左侧 3D 舞台实时预览 + 右侧常驻动效树 -->
        <div class="grid min-h-[220px] flex-1 grid-cols-[minmax(0,1fr)_224px] gap-2">
          <!-- 左侧：3D 舞台预览窗（默认静态帧，鼠标移入或播放时恢复动态动画） -->
          <div ref="previewWrapRef" class="relative h-full min-h-0 overflow-hidden rounded-xl bg-[#f1f3f5]">
            <iframe
              ref="iframeRef"
              :src="workbenchUrl"
              class="absolute left-0 top-0 border-0"
              :style="iframeViewportStyle"
              allow="fullscreen"
            />
            <div
              v-if="!iframeReady"
              class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 text-[12px] text-white"
            >
              正在加载 3D 舞台预览...
            </div>
          </div>

          <!-- 右侧：分区（节点）→ 一级（盒子）→ 二级（卡片）→ 3~5级（卡片内动效） -->
          <div class="flex min-h-0 flex-col gap-2 overflow-y-auto rounded-xl bg-[var(--overlay-faint)] p-2 select-none">
            <div class="flex items-center justify-between text-[10.5px] font-semibold text-ui-300">
              <span>动效树（拖入轨道）</span>
              <span class="text-[9.5px] font-normal text-ui-500">{{ schemaCards.length }} 卡</span>
            </div>

            <div v-if="schemaSectionTree.length === 0" class="py-6 text-center text-[10.5px] text-ui-500">
              连入「卡片列表」后展开动效树
            </div>

            <!-- 分区：节点（章节） -->
            <div v-for="sec in schemaSectionTree" :key="`sec-${sec.chapterId}`" class="flex flex-col gap-0.5">
              <div class="flex items-center gap-1.5 rounded-md bg-white/[0.05] px-2 py-1 text-[10px] font-bold tracking-wide text-ui-300">
                <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                <span class="truncate">{{ sec.chapterTitle }}</span>
              </div>

              <!-- 一级：盒子（上盒子 / 下盒子） -->
              <div v-for="box in sec.boxes" :key="`lv1-${box.id}`" class="flex flex-col gap-0.5">
                <button
                  type="button"
                  class="flex items-center justify-between rounded-md py-0.5 pl-1 pr-1.5 text-left text-[10.5px] font-semibold text-ui-200 hover:bg-white/5"
                  @click="toggleTreeKey(`box:${box.id}`)"
                >
                  <div class="flex items-center gap-1">
                    <span class="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-ui-500">
                      <ChevronRight v-if="collapsedTreeKeys.has(`box:${box.id}`)" :size="11" />
                      <ChevronDown v-else :size="11" />
                    </span>
                    <span>{{ box.label }}</span>
                  </div>
                  <span class="text-[9px] font-normal text-ui-500">{{ box.cards.length }}</span>
                </button>

                <!-- 二级：卡片（统一阶梯缩进，去掉多余嵌套卡片框） -->
                <div
                  v-if="!collapsedTreeKeys.has(`box:${box.id}`)"
                  class="flex flex-col gap-0.5"
                >
                  <div
                    v-for="card in box.cards"
                    :key="`lv2-${card.id}`"
                    class="flex flex-col gap-0.5"
                  >
                    <button
                      type="button"
                      class="flex items-center justify-between gap-1 rounded-md py-0.5 pl-3.5 pr-1.5 text-left hover:bg-white/5"
                      @click="toggleCardExpand(card.id)"
                    >
                      <div class="flex min-w-0 items-center gap-1">
                        <span class="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-ui-500">
                          <ChevronDown v-if="expandedCardKeys.has(card.id)" :size="11" />
                          <ChevronRight v-else :size="11" />
                        </span>
                        <span class="truncate text-[10.5px] font-medium text-ui-100" :title="card.title">
                          {{ card.title }}
                        </span>
                      </div>
                      <span class="shrink-0 rounded bg-black/30 px-1 py-0.5 text-[9px] text-ui-400">
                        {{ card.kind === '3d' ? '3D' : '网页' }}
                      </span>
                    </button>

                    <!-- 三级：居中 / 焦点 / 立起 / 2D / 动效（默认收起，点击卡片展开） -->
                    <div
                      v-if="expandedCardKeys.has(card.id)"
                      class="flex flex-col gap-0.5"
                    >
                      <div class="flex flex-wrap items-center gap-1 py-0.5 pl-7 pr-1">
                        <div
                          v-for="act in getCardLevel3Actions(card).moveAndModeActions"
                          :key="`lv3-${card.id}-${act.actionType}-${act.shortLabel || act.label}`"
                          class="flex cursor-grab items-center justify-center rounded px-1.5 py-0.5 text-[9.5px] font-medium text-white transition active:cursor-grabbing"
                          :class="ACTION_META[act.actionType].bg"
                          :title="`拖到${act.targetTrackKind === 'camera' ? '镜头轨' : '动效轨'}：${act.shortLabel === '焦点' ? '移到居中并放大至 200%' : ACTION_META[act.actionType].label}`"
                          @pointerdown="(e) => startPaletteDrag(e, act)"
                        >
                          {{ act.shortLabel || (act.actionType === 'camera' ? '居中' : act.actionType === 'stand' ? '立起' : '2D') }}
                        </div>

                        <div
                          class="flex cursor-grab items-center justify-center rounded px-1.5 py-0.5 text-[9.5px] font-medium text-white transition active:cursor-grabbing"
                          :class="ACTION_META['card-anim'].bg"
                          :title="`拖到动效轨播放完整内部动效（${msToFrame(card.durationMs, timeline.fps)}f）`"
                          @pointerdown="(e) => startPaletteDrag(e, getCardLevel3Actions(card).fullAnimAction)"
                        >
                          <span>动效</span>
                        </div>
                      </div>

                      <!-- 四级：卡片内部阶段动效（统一固定图标槽，同级左边缘笔直对齐） -->
                      <div v-if="card.subAnims.length > 0" class="flex flex-col gap-0.5">
                        <div v-for="lv4 in card.subAnims" :key="`lv4-${lv4.id}`" class="flex flex-col gap-0.5">
                          <div class="flex items-center gap-1 pl-6 pr-1">
                            <button
                              v-if="lv4.children && lv4.children.length > 0"
                              type="button"
                              class="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded text-ui-400 hover:bg-white/10"
                              @click="toggleTreeKey(`sub:${lv4.id}`)"
                            >
                              <ChevronRight v-if="collapsedTreeKeys.has(`sub:${lv4.id}`)" :size="10" />
                              <ChevronDown v-else :size="10" />
                            </button>
                            <span v-else class="h-3.5 w-3.5 shrink-0" />
                            <div
                              class="flex min-w-0 flex-1 cursor-grab items-center justify-between gap-1 rounded bg-orange-500/20 px-1.5 py-0.5 text-[9.5px] text-orange-100 transition hover:bg-orange-500/35 active:cursor-grabbing"
                              title="拖到动效轨触发此阶段动效"
                              @pointerdown="(e) => startPaletteDrag(e, buildSubAnimDragItem(card.id, lv4))"
                            >
                              <span class="truncate">{{ lv4.label }}</span>
                              <span class="shrink-0 font-mono text-[8.5px] opacity-80">
                                {{ msToFrame(lv4.durationMs, timeline.fps) }}f
                              </span>
                            </div>
                          </div>

                          <!-- 五级：细分步骤动效（比四级再缩进一级） -->
                          <div
                            v-if="lv4.children && lv4.children.length > 0 && !collapsedTreeKeys.has(`sub:${lv4.id}`)"
                            class="flex flex-col gap-0.5"
                          >
                            <div
                              v-for="lv5 in lv4.children"
                              :key="`lv5-${lv5.id}`"
                              class="pl-10 pr-1"
                            >
                              <div
                                class="flex cursor-grab items-center justify-between gap-1 rounded bg-orange-500/12 px-1.5 py-0.5 text-[9px] text-orange-200 transition hover:bg-orange-500/25 active:cursor-grabbing"
                                title="拖到动效轨触发此细分动效"
                                @pointerdown="(e) => startPaletteDrag(e, buildSubAnimDragItem(card.id, lv5))"
                              >
                                <span class="truncate">{{ lv5.label }}</span>
                                <span class="shrink-0 font-mono text-[8px] opacity-75">
                                  {{ msToFrame(lv5.durationMs, timeline.fps) }}f
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 下半区：5 种轨道类型多轨时间轴 -->
        <div class="flex shrink-0 flex-col gap-1.5">
          <!-- 新增轨道工具栏 + 刻度缩放 -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <a-dropdown :trigger="['click']" placement="bottomLeft">
                <a-button size="small" type="text" title="添加镜头 / 动效 / 字幕 / 音效 / BGM 轨道">
                  <Plus :size="11" />
                  <span>加轨道</span>
                </a-button>
                <template #overlay>
                  <a-menu>
                    <a-menu-item
                      v-for="opt in ADD_TRACK_OPTIONS"
                      :key="opt.kind"
                      @click="addTrack(opt.kind)"
                    >
                      {{ opt.label }}
                    </a-menu-item>
                  </a-menu>
                </template>
              </a-dropdown>
              <span class="text-[10.5px] text-ui-500">共 {{ timeline.tracks.length }} 轨</span>
            </div>

            <div class="flex items-center gap-1.5 text-[10.5px] text-ui-400">
              <span>刻度</span>
              <input
                v-model.number="pxPerSec"
                type="range"
                min="20"
                max="200"
                step="4"
                title="拖动或 Ctrl+滚轮缩放时间刻度"
                class="h-1 w-20 accent-accent"
              />
            </div>
          </div>

          <!-- 多轨滚动区（支持整行拖拽排序、双击重命名、锁定、静音、左右裁剪） -->
          <div
            class="overflow-y-auto rounded-lg bg-[var(--overlay-soft)]"
            :class="isFullscreen ? 'max-h-[38vh]' : 'max-h-[248px]'"
            @wheel="handleTimelineWheel"
          >
            <div class="grid grid-cols-[148px_minmax(0,1fr)]">
              <!-- 左侧轨头列 -->
              <div class="flex flex-col text-[10.5px] font-medium text-ui-400 select-none">
                <div class="sticky top-0 z-10 flex h-6 items-center justify-center bg-ui-850/95 text-[10px]">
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
                  <div class="flex min-w-0 flex-1 items-center gap-0.5">
                    <GripVertical :size="11" class="shrink-0 text-ui-500" />
                    <Camera v-if="trk.kind === 'camera'" :size="11" class="shrink-0" />
                    <Sparkles v-else-if="trk.kind === 'effect'" :size="11" class="shrink-0" />
                    <Type v-else-if="trk.kind === 'subtitle'" :size="11" class="shrink-0" />
                    <Volume2 v-else-if="trk.kind === 'voice'" :size="11" class="shrink-0" />
                    <Music v-else :size="11" class="shrink-0" />
                    <input
                      v-if="editingTrackId === trk.id"
                      v-model="editingTrackName"
                      class="w-full rounded bg-black/40 px-1 text-[10.5px] text-white outline-none"
                      autofocus
                      @blur="commitRenameTrack(trk.id)"
                      @keydown.enter="commitRenameTrack(trk.id)"
                    />
                    <span
                      v-else
                      class="truncate text-[10.5px]"
                      title="双击重命名，按住上下拖拽排序"
                      @dblclick.stop="beginRenameTrack(trk)"
                    >
                      {{ trk.name }}
                    </span>
                  </div>

                  <div class="flex shrink-0 items-center">
                    <a-dropdown v-if="trk.kind === 'effect'" :trigger="['click']" placement="bottomLeft">
                      <button
                        type="button"
                        class="flex h-5 w-5 items-center justify-center rounded text-ui-400 transition hover:bg-white/10 hover:text-ui-100"
                        title="添加动效块"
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
                      :title="trk.kind === 'camera' ? '添加运镜块' : '在此轨道添加片段'"
                      @click="addClipToTrack(trk)"
                    >
                      <Plus :size="11" />
                    </button>
                    <button
                      type="button"
                      class="flex h-5 w-5 items-center justify-center rounded text-ui-400 transition hover:bg-white/10 hover:text-ui-100"
                      :class="trk.locked ? 'text-amber-400' : ''"
                      :title="trk.locked ? '解锁轨道' : '锁定轨道'"
                      @click="toggleTrackLock(trk.id)"
                    >
                      <Lock v-if="trk.locked" :size="10" />
                      <Unlock v-else :size="10" />
                    </button>
                    <button
                      type="button"
                      class="flex h-5 w-5 items-center justify-center rounded text-ui-400 transition hover:bg-white/10 hover:text-ui-100"
                      :title="trk.muted ? '取消静音/隐藏' : '静音/隐藏'"
                      @click="toggleTrackMute(trk.id)"
                    >
                      <template v-if="trk.kind === 'voice' || trk.kind === 'bgm'">
                        <VolumeX v-if="trk.muted" :size="10" />
                        <Volume2 v-else :size="10" />
                      </template>
                      <template v-else>
                        <EyeOff v-if="trk.muted" :size="10" />
                        <Eye v-else :size="10" />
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
              <div ref="timelineScrollRef" class="relative overflow-x-auto">
                <div class="relative select-none" :style="{ width: `${trackWidthPx}px` }">
                  <!-- 时间标尺 -->
                  <div
                    ref="rulerElRef"
                    class="sticky top-0 z-10 h-6 cursor-ew-resize bg-ui-850/95"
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
                      paletteDrag?.hoverTrackId === trk.id ? 'bg-accent/15 ring-1 ring-accent/80' : '',
                    ]"
                    @contextmenu="(e) => openLaneContextMenu(e, trk)"
                  >
                    <!-- 从素材库拖入轨道时的实时落点预览块 -->
                    <div
                      v-if="paletteDrag && paletteDrag.hoverTrackId === trk.id"
                      class="pointer-events-none absolute top-1 z-20 flex h-6 items-center gap-1 rounded-md border border-dashed border-white/90 px-2 text-[10px] font-medium text-white/95"
                      :class="ACTION_META[paletteDrag.item.actionType].bg"
                      :style="{
                        left: `${(paletteDrag.hoverStartMs / 1000) * pxPerSec}px`,
                        width: `${clipBlockPx(paletteDrag.item.durationMs)}px`,
                      }"
                    >
                      <span class="truncate">{{ paletteDrag.item.shortLabel || ACTION_META[paletteDrag.item.actionType].short }} · {{ paletteDrag.item.label.replace(/^(?:居中|焦点|立起|进2D|完整动效)\s*·\s*/, '') }}</span>
                    </div>
                    <!-- 镜头轨 / 动效轨片段 -->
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
                          width: `${clipBlockPx(clip.durationMs)}px`,
                        }"
                        :title="getCameraClipTitle(clip)"
                        @pointerdown="(e) => startClipDrag(e, 'camera', trk.kind, clip.id, 'move')"
                        @contextmenu="(e) => openClipContextMenu(e, 'camera', clip.id, trk.id)"
                      >
                        <!-- 左边缘裁剪手柄 -->
                        <div
                          class="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-white/30 opacity-0 transition group-hover:opacity-100"
                          @pointerdown="(e) => startClipDrag(e, 'camera', trk.kind, clip.id, 'resize-left')"
                        />
                        <span
                          v-if="clipBlockPx(clip.durationMs) >= 96"
                          class="shrink-0 rounded bg-black/25 px-1 text-[9px]"
                        >
                          {{ getCameraClipBadge(clip) }}
                        </span>
                        <span class="min-w-0 flex-1 truncate">{{ getCameraClipTitle(clip) }}</span>
                        <span
                          v-if="clipBlockPx(clip.durationMs) >= 68"
                          class="shrink-0 font-mono text-[9px] opacity-80"
                        >
                          {{ msToFrame(clip.durationMs, timeline.fps) }}f
                        </span>
                        <!-- 右边缘裁剪手柄 -->
                        <div
                          class="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-white/30 opacity-0 transition group-hover:opacity-100"
                          @pointerdown="(e) => startClipDrag(e, 'camera', trk.kind, clip.id, 'resize-right')"
                        />
                      </div>
                    </template>

                    <!-- 字幕片段 -->
                    <template v-else-if="trk.kind === 'subtitle'">
                      <div
                        v-for="clip in getSubtitleClipsForTrack(trk.id)"
                        :key="clip.id"
                        class="group absolute top-1 flex h-6 cursor-grab items-center overflow-hidden rounded-md px-2 text-[10px] font-medium text-white"
                        :class="
                          selectedClip?.kind === 'subtitle' && selectedClip.id === clip.id
                            ? TRACK_KIND_META.subtitle.clipActiveBg
                            : TRACK_KIND_META.subtitle.clipBg
                        "
                        :style="{
                          left: `${(clip.startMs / 1000) * pxPerSec}px`,
                          width: `${clipBlockPx(clip.durationMs, 26)}px`,
                        }"
                        :title="clip.text"
                        @pointerdown="(e) => startClipDrag(e, 'subtitle', 'subtitle', clip.id, 'move')"
                        @contextmenu="(e) => openClipContextMenu(e, 'subtitle', clip.id, trk.id)"
                      >
                        <div
                          class="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-white/30 opacity-0 transition group-hover:opacity-100"
                          @pointerdown="(e) => startClipDrag(e, 'subtitle', 'subtitle', clip.id, 'resize-left')"
                        />
                        <span class="truncate">{{ clip.text }}</span>
                        <div
                          class="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-white/30 opacity-0 transition group-hover:opacity-100"
                          @pointerdown="(e) => startClipDrag(e, 'subtitle', 'subtitle', clip.id, 'resize-right')"
                        />
                      </div>
                    </template>

                    <!-- 音效 / BGM 片段（内嵌真实音频波形） -->
                    <template v-else>
                      <div
                        v-for="clip in getAudioClipsForTrack(trk.id)"
                        :key="clip.id"
                        class="group absolute top-1 flex h-6 cursor-grab items-center overflow-hidden rounded-md px-2 text-[10px] font-medium text-white"
                        :class="
                          selectedClip?.kind === 'audio' && selectedClip.id === clip.id
                            ? TRACK_KIND_META[trk.kind].clipActiveBg
                            : TRACK_KIND_META[trk.kind].clipBg
                        "
                        :style="{
                          left: `${(clip.startMs / 1000) * pxPerSec}px`,
                          width: `${clipBlockPx(clip.durationMs, 26)}px`,
                        }"
                        :title="clip.label + (clip.ducking ? ' · 闪避' : '')"
                        @pointerdown="(e) => startClipDrag(e, 'audio', trk.kind, clip.id, 'move')"
                        @contextmenu="(e) => openClipContextMenu(e, 'audio', clip.id, trk.id)"
                      >
                        <!-- 真实音频波形层 -->
                        <svg
                          v-if="getClipWaveform(clip).length > 0"
                          class="pointer-events-none absolute inset-0 h-full w-full opacity-45"
                          viewBox="0 0 100 24"
                          preserveAspectRatio="none"
                        >
                          <rect
                            v-for="(pk, pi) in getClipWaveform(clip)"
                            :key="pi"
                            :x="(pi / getClipWaveform(clip).length) * 100"
                            :y="12 - pk * 10"
                            :width="Math.max(0.6, 100 / getClipWaveform(clip).length - 0.35)"
                            :height="pk * 20"
                            fill="currentColor"
                          />
                        </svg>
                        <div
                          class="absolute inset-y-0 left-0 z-10 w-1.5 cursor-ew-resize bg-white/30 opacity-0 transition group-hover:opacity-100"
                          @pointerdown="(e) => startClipDrag(e, 'audio', trk.kind, clip.id, 'resize-left')"
                        />
                        <span class="relative z-10 truncate drop-shadow">{{ clip.label }}{{ clip.ducking ? ' · 闪避' : '' }}</span>
                        <div
                          class="absolute inset-y-0 right-0 z-10 w-1.5 cursor-ew-resize bg-white/30 opacity-0 transition group-hover:opacity-100"
                          @pointerdown="(e) => startClipDrag(e, 'audio', trk.kind, clip.id, 'resize-right')"
                        />
                      </div>
                    </template>
                  </div>

                  <!-- 磁吸对齐辅助线 -->
                  <div
                    v-if="snapGuideMs !== null"
                    class="pointer-events-none absolute inset-y-0 z-20 w-[1.5px] bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)]"
                    :style="{ left: `${(snapGuideMs / 1000) * pxPerSec}px` }"
                  />

                  <!-- 播放头红线 -->
                  <div
                    ref="playheadElRef"
                    class="pointer-events-none absolute inset-y-0 left-0 z-20 w-[2px] bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)] will-change-transform"
                    :style="{ transform: `translateX(${((currentTimeMs / 1000) * pxPerSec).toFixed(2)}px)` }"
                  >
                    <div
                      class="pointer-events-auto absolute -left-[5px] top-0 h-3 w-3 cursor-ew-resize rounded-full bg-rose-500"
                      @pointerdown="handlePlayheadPointerDown"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 选中片段上下文属性栏（倾角/缩放滑块 + 中心点拖拽定位 + 帧精调） -->
          <div
            v-if="selectedCameraClip"
            class="flex flex-wrap items-center gap-2.5 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1.5 text-[11px] text-ui-200"
          >
            <select
              :value="getClipActionType(selectedCameraClip)"
              class="field h-[24px] w-[92px] shrink-0 px-1.5 text-[11px]"
              title="动效类型"
              @change="(e) => updateSelectedCamera({ actionType: (e.target as HTMLSelectElement).value as DirectorMotionActionType })"
            >
              <option v-for="act in ACTION_LIST" :key="act" :value="act">{{ ACTION_META[act].short }}</option>
            </select>

            <div class="flex items-center gap-1" title="起始帧 + 持续帧数">
              <span class="text-ui-400">帧</span>
              <a-input-number
                :value="msToFrame(selectedCameraClip.startMs, timeline.fps)"
                size="small"
                :min="0"
                class="w-14"
                placeholder="起始"
                @change="(v: number | string | null) => updateSelectedCamera({ startMs: frameToMs(Number(v ?? 0), timeline.fps) })"
              />
              <span class="text-ui-500">+</span>
              <a-input-number
                :value="msToFrame(selectedCameraClip.durationMs, timeline.fps)"
                size="small"
                :min="1"
                class="w-14"
                placeholder="持续"
                @change="(v: number | string | null) => updateSelectedCamera({ durationMs: frameToMs(Math.max(1, Number(v ?? 30)), timeline.fps) })"
              />
              <span class="font-mono text-[10px] text-ui-400">f</span>
            </div>

            <!-- 目标卡片（除 exit-2d 外均可选） -->
            <select
              v-if="getClipActionType(selectedCameraClip) !== 'exit-2d'"
              :value="selectedCameraClip.targetCellId"
              class="field h-[24px] max-w-[150px] px-1.5 text-[11px]"
              @change="(e) => updateSelectedCamera({ targetCellId: (e.target as HTMLSelectElement).value })"
            >
              <option v-if="getClipActionType(selectedCameraClip) === 'camera'" value="overview">全景视角</option>
              <option v-if="getClipActionType(selectedCameraClip) === 'camera'" value="custom">拖拽定位视角</option>
              <option v-for="c in schemaCards" :key="c.id" :value="c.id">
                {{ c.chapterTitle }} · {{ c.title }}
              </option>
            </select>

            <!-- 运镜（三合一）专属：倾角滑块 + 缩放滑块 + 拖拽中心点定位 + 预览本段 -->
            <template v-if="getClipActionType(selectedCameraClip) === 'camera'">
              <div class="flex items-center gap-1.5">
                <span class="text-ui-400">倾角</span>
                <a-slider
                  :value="selectedCameraClip.tiltX"
                  :min="0"
                  :max="50"
                  :step="1"
                  :tooltip-open="false"
                  class="m-0 w-20"
                  @change="(v: number | [number, number]) => typeof v === 'number' && updateSelectedCamera({ tiltX: v }, false)"
                />
                <span class="w-7 font-mono text-[10.5px]">{{ Math.round(selectedCameraClip.tiltX) }}°</span>
              </div>

              <div class="flex items-center gap-1.5">
                <span class="text-ui-400">缩放</span>
                <a-slider
                  :value="Math.round(selectedCameraClip.userScale * 100)"
                  :min="10"
                  :max="300"
                  :step="2"
                  :tooltip-open="false"
                  class="m-0 w-24"
                  @change="(v: number | [number, number]) => typeof v === 'number' && updateSelectedCamera({ userScale: v / 100 }, false)"
                />
                <span class="w-9 font-mono text-[10.5px]">{{ Math.round(selectedCameraClip.userScale * 100) }}%</span>
              </div>

              <a-button
                size="small"
                :type="panPickMode ? 'primary' : 'default'"
                :danger="panPickMode"
                title="点击后在 3D 预览窗显示中心点准星，拖动画面实时记录位置"
                @click="togglePanPickMode"
              >
                <Crosshair :size="12" />
                <span>{{ panPickMode ? '完成拖拽' : '拖拽定位' }}</span>
              </a-button>

              <select
                :value="selectedCameraClip.easing"
                class="field h-[24px] w-[104px] shrink-0 px-1.5 text-[11px]"
                title="过渡缓动"
                @change="(e) => updateSelectedCamera({ easing: (e.target as HTMLSelectElement).value as DirectorEasing })"
              >
                <option v-for="eo in EASING_OPTIONS" :key="eo.value" :value="eo.value">{{ eo.label }}</option>
              </select>

              <a-button size="small" type="text" title="预览本段运镜" @click="previewSelectedCameraClip">
                <Play :size="11" />
                <span>预览本段</span>
              </a-button>
            </template>

            <!-- 卡片动效专属参数（块宽自动控制动效速度，拉长变慢、缩短变快） -->
            <template v-else-if="getClipActionType(selectedCameraClip) === 'card-anim'">
              <span
                class="rounded bg-orange-500/20 px-1.5 py-0.5 font-mono text-[10.5px] text-orange-200"
                title="拖动块边缘拉长或缩短时自动等比变速"
              >
                速度 {{ (((selectedCameraClip.animSourceDurationMs || selectedCameraClip.durationMs) / Math.max(1, selectedCameraClip.durationMs))).toFixed(2) }}x
              </span>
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

            <div class="ml-auto flex items-center gap-0.5">
              <a-button size="small" type="text" title="克隆 (Ctrl+D)" @click="duplicateSelectedClip">
                <Copy :size="11" />
              </a-button>
              <a-button size="small" type="text" danger title="删除 (Delete)" @click="deleteSelectedClip">
                <Trash2 :size="12" />
              </a-button>
            </div>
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
            <a-button size="small" type="text" title="克隆" @click="duplicateSelectedClip">
              <Copy :size="11" />
            </a-button>
            <a-button size="small" type="text" danger @click="deleteSelectedClip">
              <Trash2 :size="12" />
            </a-button>
          </div>

          <div
            v-else-if="selectedAudioClip"
            class="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1.5 text-[11px] text-ui-200"
          >
            <a-button size="small" :loading="uploadingAudio" @click="triggerAudioUpload">
              <Upload v-if="!uploadingAudio" :size="11" />
              <span>选择本地音频</span>
            </a-button>
            <a-input
              size="small"
              class="w-24"
              :value="selectedAudioClip.label"
              placeholder="名称"
              @change="(e: Event) => updateSelectedAudio({ label: (e.target as HTMLInputElement).value })"
            />
            <a-input
              size="small"
              class="min-w-[140px] flex-1"
              :value="selectedAudioClip.url"
              placeholder="音频 URL 或上传本地音频"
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
            <label class="flex items-center gap-1">
              <span class="text-ui-400">淡入ms</span>
              <a-input-number
                :value="selectedAudioClip.fadeInMs ?? 0"
                size="small"
                :min="0"
                :max="5000"
                :step="100"
                class="w-16"
                @change="(v: number | string | null) => updateSelectedAudio({ fadeInMs: Number(v ?? 0) })"
              />
            </label>
            <label class="flex items-center gap-1">
              <span class="text-ui-400">淡出ms</span>
              <a-input-number
                :value="selectedAudioClip.fadeOutMs ?? 0"
                size="small"
                :min="0"
                :max="5000"
                :step="100"
                class="w-16"
                @change="(v: number | string | null) => updateSelectedAudio({ fadeOutMs: Number(v ?? 0) })"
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
            <a-button size="small" type="text" danger class="ml-auto" @click="deleteSelectedClip">
              <Trash2 :size="12" />
            </a-button>
          </div>
        </div>
      </div>

      <!-- 素材库拖拽跟随悬浮标签 -->
      <Teleport to="body">
        <div
          v-if="paletteDrag"
          class="pointer-events-none fixed z-[10000] flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white shadow-xl"
          :class="ACTION_META[paletteDrag.item.actionType].activeBg"
          :style="{ left: `${paletteDrag.clientX + 10}px`, top: `${paletteDrag.clientY + 10}px` }"
        >
          <span>{{ paletteDrag.item.shortLabel || ACTION_META[paletteDrag.item.actionType].short }}</span>
          <span class="opacity-85">· {{ paletteDrag.item.label.replace(/^(?:居中|焦点|立起|进2D|完整动效)\s*·\s*/, '') }}</span>
        </div>

        <div
          v-if="ctxMenu"
          ref="ctxMenuEl"
          class="fixed z-[9999] min-w-[140px] rounded-xl bg-ui-850 p-1 text-[11.5px] text-ui-100 shadow-2xl ring-1 ring-white/10"
          :style="{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }"
          @click.stop
        >
          <template v-if="ctxMenu.kind === 'clip'">
            <button
              type="button"
              class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10"
              @click="jumpToSelectedClipStart(); closeContextMenu()"
            >
              跳到开头帧
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10"
              @click="copySelectedClip(); closeContextMenu()"
            >
              复制 (Ctrl+C)
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10"
              @click="duplicateSelectedClip(); closeContextMenu()"
            >
              克隆一份 (Ctrl+D)
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-400 hover:bg-rose-500/15"
              @click="deleteClipBy(ctxMenu.clipKind, ctxMenu.clipId); closeContextMenu()"
            >
              删除片段
            </button>
          </template>

          <template v-else>
            <template v-if="ctxMenu.track.kind === 'effect'">
              <button
                v-for="act in EFFECT_ACTION_LIST"
                :key="act"
                type="button"
                class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10"
                @click="addMotionClipToTrack(ctxMenu.track.id, act, ctxMenu.clickMs); closeContextMenu()"
              >
                添加：{{ ACTION_META[act].label }}
              </button>
            </template>
            <button
              v-else
              type="button"
              class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10"
              @click="addClipToTrack(ctxMenu.track, ctxMenu.clickMs); closeContextMenu()"
            >
              在此处添加片段
            </button>
            <button
              v-if="clipboardClip"
              type="button"
              class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10"
              @click="pasteClipAt(ctxMenu.track.id, ctxMenu.clickMs); closeContextMenu()"
            >
              粘贴片段 (Ctrl+V)
            </button>
          </template>
        </div>
      </Teleport>
      <!-- 字幕样式配置弹窗（直接复用视频-图片分镜同款组件） -->
      <StoryboardSubtitleModal
        v-model:open="subtitleModalOpen"
        v-model="subtitleStyle"
        :aspect-ratio="timeline.aspectRatio"
        :sample-text="sampleSubtitleText"
      />
    </template>
  </BaseNode>
</template>
