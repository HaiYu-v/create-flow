<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Camera, Sparkles, Type, Music, Plus, Play, Pause, SkipBack, Maximize2, Minimize2, Eye, EyeOff, Lock, Unlock, Trash2, ChevronUp, ChevronDown, Volume2, VolumeX, RefreshCw, Image as ImageIcon, Film, FileText, Eraser, ExternalLink, Link2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { cleanBaseUrl } from '@/services/http'
import { syncCanvasEditorFile } from '@/services/cloudApi'
import { loadAudioWaveform } from '@/utils/audioWaveform'
import type { GraphNodeData } from '@/types/graph'
import { active, canvasId, emptyBoard, end, kinds, lanes, newClip, newLane, place, resize, round, type Board, type Clip, type Kind, type Lane } from '@/utils/canvasTimeline'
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
const sizes: Record<string, [number, number]> = {'16:9':[1280,720],'9:16':[720,1280],'1:1':[960,960],'4:3':[1200,900],'3:4':[900,1200]}
const graph = useGraphStore()
const projects = useProjectStore()
const settings = useSettingsStore()
const toast = useToastStore()
const confirm = useConfirmStore()
let fileSyncTimer: ReturnType<typeof setTimeout> | null = null
const syncDirPath = ref('')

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
  if (!forceWrite && !projects.active?.name) return
  if (fileSyncTimer) clearTimeout(fileSyncTimer)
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
        // 首次挂载/被动同步时，若磁盘已有更新的 timeline.json（例如外部 AI 编辑或重开页面），回填到画布节点
        if (!forceWrite && res.timelineJson && res.timelineJson !== JSON.stringify(board.value)) {
          graph.updateWidget(props.id, 'timelineJson', res.timelineJson)
        }
      })
      .catch(() => {
        /* ignore background sync errors */
      })
  }, 260)
}
const workspace = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()
const timeline = ref<HTMLElement>()
const fullscreen = ref(false)
const board = ref<Board>(emptyBoard())
const selectedTrack = ref('')
const selectedClip = ref('')
const track = computed(()=>board.value.tracks.find(t=>t.id===selectedTrack.value))
const clip = computed(()=>track.value?.clips.find(c=>c.id===selectedClip.value))
const clock = ref(0)
const playing = ref(false)
const zoom = ref(46)
const duration = computed(()=>Math.max(0,...board.value.tracks.flatMap(t=>t.clips.map(end))))
const span = computed(()=>Math.max(16,Math.ceil(duration.value)+4))
const dimensions = computed(()=>sizes[board.value.aspect])
async function clearBoard() {
  if (document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {})
  }
  const ok = await confirm.ask({
    title: '清空当前工程？',
    message: '将清空当前时间轴上的所有轨道和片段，无法恢复。',
    confirmLabel: '清空',
    danger: true,
  })
  if (!ok) return
  seek(0)
  board.value = emptyBoard()
  select(board.value.tracks[0])
  timeline.value?.scrollTo(0, 0)
  save()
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
  lastAppliedUpstreamJson = JSON.stringify(
    shotsToCanvasBoard({
      title: src.data.title || '分镜-canvas',
      sourceNodeId: src.id,
      items: synced.items,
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

/* ── 上游「多媒体输入」口解析（图片 / 视频 / 音频 / 文本一键入轨） ── */
interface UpstreamMediaItem {
  id: string
  label: string
  kind: 'image' | 'video' | 'audio' | 'text'
  src: string
  text?: string
}

function guessMediaKind(url: string): 'image' | 'video' | 'audio' {
  const lower = url.toLowerCase()
  if (/\.(mp4|webm|mov|m4v|mkv)(\?|$)/i.test(lower) || lower.includes('/vid-')) return 'video'
  if (/\.(mp3|wav|ogg|m4a|aac|flac)(\?|$)/i.test(lower) || lower.includes('/aud-')) return 'audio'
  return 'image'
}

const connectedMediaItems = computed<UpstreamMediaItem[]>(() => {
  const out: UpstreamMediaItem[] = []
  const edges = graph.edges.filter((e) => e.target === props.id && e.targetHandle === 'media')
  for (const edge of edges) {
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    const title = src.data.title?.trim() || src.id
    if (src.data.kind === 'material-list') {
      try {
        const raw = String(src.data.widgets?.selectedAssets ?? '[]')
        const arr = JSON.parse(raw) as Array<{ id?: number | string; title?: string; link?: string }>
        if (Array.isArray(arr)) {
          for (const a of arr) {
            if (!a?.link) continue
            out.push({
              id: `${edge.id}-${a.id ?? out.length}`,
              label: a.title?.trim() || title,
              kind: guessMediaKind(a.link),
              src: a.link,
            })
          }
          continue
        }
      } catch {
        /* ignore */
      }
    }
    const outputs = src.data.outputs ?? {}
    const widgets = src.data.widgets ?? {}
    const videoUrl = String(outputs.VIDEO || widgets.videoUrl || '').trim()
    const audioUrl = String(outputs.AUDIO || widgets.audioUrl || '').trim()
    const imageUrl = String(outputs.IMAGE || src.data.preview || widgets.file || '').trim()
    const textVal = String(outputs.TEXT || src.data.previewText || widgets.text || '').trim()
    if (videoUrl) {
      out.push({ id: edge.id, label: title, kind: 'video', src: videoUrl })
    } else if (audioUrl) {
      out.push({ id: edge.id, label: title, kind: 'audio', src: audioUrl })
    } else if (imageUrl) {
      out.push({ id: edge.id, label: title, kind: 'image', src: imageUrl })
    } else if (textVal) {
      out.push({ id: edge.id, label: title, kind: 'text', src: '', text: textVal })
    }
  }
  return out
})

async function insertUpstreamMedia(item: UpstreamMediaItem) {
  const targetKind: Kind = item.kind === 'audio' ? 'audio' : item.kind === 'text' ? 'text' : 'animation'
  let targetTrack = board.value.tracks.find((t) => t.kind === targetKind && !t.locked)
  if (!targetTrack) {
    targetTrack = newLane(targetKind, board.value.tracks)
    board.value.tracks.push(targetTrack)
  }
  const c = newClip(targetKind, round(clock.value))
  if (item.kind === 'video') {
    c.type = '视频'
    c.shotType = 'video'
    c.src = item.src
    c.text = item.label
  } else if (item.kind === 'image') {
    c.type = '图片'
    c.shotType = 'image'
    c.imageEffect = 'zoom-in'
    c.src = item.src
    c.text = item.label
  } else if (item.kind === 'audio') {
    c.type = '音效'
    c.src = item.src
    c.text = item.label
    try {
      const info = await loadAudioWaveform(locationOf(item.src))
      if (info && info.durationMs > 0) c.duration = Math.max(0.5, round(info.durationMs / 1000))
    } catch {
      /* ignore */
    }
  } else {
    c.type = '字幕'
    c.text = item.text || item.label
  }
  c.start = place(targetTrack, c, c.start)
  targetTrack.clips.push(c)
  select(targetTrack, c)
  seek(c.start)
  save()
  reveal()
}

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
function actions(row: Lane, i: number) {
  const audio = row.kind === 'audio'
  const rows = board.value.tracks
  return [
    {title:'添加片段',icon:Plus,disabled:row.locked,run:()=>addClip(row)},
    {title:audio?(row.muted?'取消静音':'静音'):(row.muted?'显示':'隐藏'),icon:audio?(row.muted?VolumeX:Volume2):(row.muted?EyeOff:Eye),disabled:false,run:()=>{row.muted=!row.muted;save()}},
    {title:row.locked?'解锁':'锁定',icon:row.locked?Lock:Unlock,disabled:false,run:()=>{row.locked=!row.locked;save()}},
    {title:'上移',icon:ChevronUp,disabled:row.locked||i===0||rows[i-1].locked,run:()=>reorder(row,-1)},
    {title:'下移',icon:ChevronDown,disabled:row.locked||i===rows.length-1||rows[i+1].locked,run:()=>reorder(row,1)},
    {title:'删除轨道',icon:Trash2,disabled:row.locked,run:()=>removeTrack(row)},
  ]
}
function save() {
  graph.updateWidget(props.id, 'timelineJson', JSON.stringify(board.value))
  pushBoardToUpstreamStoryboard()
  scheduleSyncBoardToFile(true)
}
watch(()=>props.data.widgets.timelineJson, value=>{
  if (value===JSON.stringify(board.value)) return
  stop()
  try {
    const next:Board = value?JSON.parse(String(value)):emptyBoard()
    if (!Array.isArray(next.tracks)||!sizes[next.aspect]||next.tracks.some(t=>!lanes[t.kind]||!Array.isArray(t.clips))) throw Error()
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
function addTrack(kind:Kind) {
  const tracks=board.value.tracks
  const next=newLane(kind,tracks)
  const later=tracks.findIndex(t=>kinds.indexOf(t.kind)>kinds.indexOf(kind))
  tracks.splice(later<0?tracks.length:later,0,next)
  select(next)
  save()
  requestAnimationFrame(()=>timeline.value?.querySelector('[data-selected="true"]')?.scrollIntoView({block:'nearest'}))
}
function reorder(t:Lane,delta:number) {
  const tracks=board.value.tracks
  const idx=tracks.indexOf(t)
  if(t.locked||!tracks[idx+delta]||tracks[idx+delta].locked)return
  tracks.splice(idx,1)
  tracks.splice(idx+delta,0,t)
  save()
}
function removeTrack(t:Lane) {
  if(t.locked|| (t.clips.length&&!window.confirm('删除「'+t.name+'」和其中的所有片段？')))return
  board.value.tracks=board.value.tracks.filter(a=>a.id!==t.id)
  if(selectedTrack.value===t.id) select(board.value.tracks[0])
  save()
}
function addClip(t:Lane,from?:Clip) {
  if(t.locked)return
  const c=from?{...from,id:canvasId()}:newClip(t.kind,round(clock.value))
  if (!from && t.kind==='animation' && active(board.value,c.start).some(l=>l.clip.type==='背景')) {
    c.type='人物'
  }
  c.start=place(t,c,from?end(from):c.start)
  t.clips.push(c)
  select(t,c)
  seek(c.start)
  save()
  reveal()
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
function drag(e:PointerEvent,t:Lane,c:Clip,trim=false) {
  select(t,c)
  seek(c.start)
  if(t.locked)return
  const el=e.currentTarget as HTMLElement
  const ratio=el.parentElement!.offsetWidth/el.parentElement!.getBoundingClientRect().width
  const initial=trim?c.duration:c.start
  el.setPointerCapture(e.pointerId)
  el.onpointermove=event=>{
    const next=initial+(event.clientX-e.clientX)*ratio/zoom.value
    if(trim)c.duration=resize(t,c,next)
    else clock.value=c.start=place(t,c,next)
  }
  el.onlostpointercapture=()=>{
    el.onpointermove=null
    el.onlostpointercapture=null
    save()
  }
}

function imageFor(src:string) {
  const url=locationOf(src)
  if(!images.has(url)){
    const image=new Image()
    images.set(url,image)
    image.onload=paint
    image.onerror=()=>toast.push('error','图片加载失败')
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
    })
  }
}
watch(board,paint,{deep:true,flush:'post'})
watch(clock,paint,{flush:'post'})
function stop() {
  cancelAnimationFrame(frame)
  playing.value=false
  videos.forEach(video=>video.pause())
  sounds.forEach(a=>a.pause())
  sounds.clear()
}
function seek(time:number) {
  stop()
  clock.value=Math.max(0,time)
}
function play() {
  if(playing.value)return stop()
  if(!duration.value)return
  if(clock.value>=duration.value-.01)clock.value=0
  const zero=performance.now()-clock.value*1000
  playing.value=true
  function update() {
    clock.value=Math.min(duration.value,(performance.now()-zero)/1000)
    if(clock.value>=duration.value){
      stop()
      clock.value=Math.max(0,duration.value-.01)
      return
    }
    const used=new Set<string>()
    for(const {kind,clip:c} of active(board.value,clock.value)){
      if(kind!=='audio'||!c.src)continue
      used.add(c.id)
      let sound=sounds.get(c.id)
      const local=clock.value-c.start
      if(!sound){
        const audioUrl = locationOf(c.src)
        if (!audioUrl) continue
        sound=new Audio(audioUrl)
        sounds.set(c.id,sound)
        sound.currentTime=local
        sound.play().catch(error=>{
          if(error.name!=='AbortError')toast.push('error','音频播放失败')
        })
      }
      sound.volume=c.volume/100
      if(!sound.ended&&sound.readyState>=2&&Math.abs(sound.currentTime-local)>.12)sound.currentTime=local
    }
    sounds.forEach((audio,id)=>{if(!used.has(id)){audio.pause();sounds.delete(id)}})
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
watch(
  () => [projects.active?.name, props.data.title],
  () => scheduleSyncBoardToFile(false),
)
onMounted(()=>{
  document.addEventListener('fullscreenchange',syncFull)
  paint()
  scheduleSyncBoardToFile(false)
})
onBeforeUnmount(()=>{
  if (fileSyncTimer) {
    clearTimeout(fileSyncTimer)
    fileSyncTimer = null
  }
  stop()
  destroyMcRenderers()
  videos.forEach(video=>video.dispose())
  videos.clear()
  images.forEach(img=>{img.onload=null;img.onerror=null})
  document.removeEventListener('fullscreenchange',syncFull)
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
          <!-- 浏览器预览链接与清空操作 -->
          <div class="ml-auto flex items-center gap-1">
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
            <a-tooltip title="清空工程">
              <button
                type="button"
                class="flex size-6 items-center justify-center rounded-md bg-[var(--overlay-soft)] text-ui-300 transition hover:bg-danger/15 hover:text-danger"
                aria-label="清空工程"
                @click="clearBoard()"
              >
                <Eraser :size="13" />
              </button>
            </a-tooltip>
          </div>
        </div>

        <!-- 已连入的多媒体输入快捷入轨条 -->
        <div
          v-if="connectedMediaItems.length > 0"
          class="flex shrink-0 flex-wrap items-center gap-1.5 rounded-lg bg-[var(--overlay-faint)] px-2 py-1"
        >
          <span class="text-[10px] text-ui-400">多媒体输入（点击入轨）：</span>
          <button
            v-for="m in connectedMediaItems"
            :key="m.id"
            type="button"
            class="inline-flex max-w-[160px] items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-2 py-0.5 text-[10px] text-ui-200 transition hover:bg-accent/20 hover:text-accent-hi"
            :title="`点击将「${m.label}」添加到当前时间点轨道`"
            @click="insertUpstreamMedia(m)"
          >
            <span class="flex shrink-0 items-center justify-center">
              <Film v-if="m.kind === 'video'" :size="11" class="text-sky-400" />
              <Music v-else-if="m.kind === 'audio'" :size="11" class="text-emerald-400" />
              <FileText v-else-if="m.kind === 'text'" :size="11" class="text-amber-400" />
              <ImageIcon v-else :size="11" class="text-fuchsia-400" />
            </span>
            <span class="truncate">{{ m.label }}</span>
            <Plus :size="10" class="shrink-0 opacity-70" />
          </button>
        </div>
        <!-- 画面预览区 -->
        <div class="flex min-h-[294px] flex-1 flex-col overflow-hidden rounded-lg bg-black">
          <div class="relative flex-1">
            <canvas ref="canvas" :width="dimensions[0]" :height="dimensions[1]" class="absolute inset-0 h-full w-full object-contain" />
            <div v-if="!duration" class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-ui-400">
              <Sparkles :size="24" /> 在轨道上点击 ＋ 添加片段
            </div>
          </div>
          <div class="flex h-9 items-center gap-2 bg-ui-850 px-3">
            <select v-model="board.aspect" class="field h-6 w-20 shrink-0 px-1" title="画面比例" @change="save">
              <option v-for="(_,ratio) in sizes" :key="ratio">{{ ratio }}</option>
            </select>
            <button class="flex items-center justify-center" title="回到开头" @click="seek(0);reveal()"><SkipBack :size="14"/></button>
            <button class="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-white disabled:opacity-40"
              :title="playing?'暂停':'播放'" :disabled="!duration" @click="play">
              <component :is="playing?Pause:Play" :size="14" />
            </button>
            <span class="whitespace-nowrap font-mono tabular-nums">{{ timeLabel(clock) }} / {{ timeLabel(duration) }}</span>
            <button class="ml-auto flex items-center justify-center" title="切换全屏" @click="toggleFull">
              <component :is="fullscreen?Minimize2:Maximize2" :size="15"/>
            </button>
          </div>
        </div>

        <!-- 时间轴工具栏：每次点击都创建独立轨道 -->
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-medium text-ui-100">添加轨道</span>
          <button v-for="kind in kinds" :key="kind" :title="'添加'+lanes[kind].title+'轨道'"
            class="flex h-6 items-center justify-center gap-1 rounded-md bg-[var(--overlay-soft)] px-2 hover:bg-[var(--overlay-hover)]"
            :class="lanes[kind].tone" @click="addTrack(kind)">
            <component :is="icons[kind]" :size="13"/>{{ lanes[kind].title }}<Plus :size="11"/>
          </button>
          <label class="ml-auto flex items-center gap-2">缩放<input class="w-24" v-model.number="zoom" type="range" min="10" max="120"/></label>
        </div>
        <!-- 轨道区：横向滚动时保留轨道控制和时间标尺 -->
        <div ref="timeline" class="relative shrink-0 overflow-auto rounded-lg bg-[var(--overlay-faint)]" :class="fullscreen?'h-[36vh]':'h-[238px]'">
          <div :style="{width:(span*zoom+202)+'px'}" class="relative">
            <div class="sticky top-0 z-20 flex h-7 bg-ui-850">
              <span class="sticky left-0 z-10 flex w-[202px] shrink-0 items-center bg-ui-850 px-2">轨道 · {{ board.tracks.length }}</span>
              <div class="relative flex-1 cursor-crosshair overflow-hidden" @click="scrub($event)">
                <span v-for="n in Math.ceil(span/tick)" :key="n" class="absolute top-1 border-l border-line pl-1 font-mono text-ui-400" :style="{left:(n-1)*tick*zoom+'px'}">{{ (n-1)*tick }}s</span>
              </div>
            </div>
            <div v-for="(row,i) in board.tracks" :key="row.id" class="flex h-11 items-stretch" :data-selected="row.id===track?.id">
              <div class="sticky left-0 z-10 flex w-[202px] shrink-0 cursor-pointer items-center gap-1 bg-ui-850 px-1"
                @click="select(row)">
                <component :is="icons[row.kind]" :size="14" :class="lanes[row.kind].tone"/>
                <span class="min-w-0 flex-1 truncate" :title="row.name" :class="row.id===track?.id && 'text-accent'">{{ row.name }}</span>
                <button v-for="op in actions(row,i)" :key="op.title" :title="op.title" :disabled="op.disabled"
                  class="flex size-4 items-center justify-center hover:text-accent disabled:opacity-25" @click.stop="op.run()">
                  <component :is="op.icon" :size="13"/>
                </button>
              </div>
              <div class="relative my-0.5 flex-1 cursor-crosshair rounded bg-[var(--overlay-faint)]"
                :class="[lanes[row.kind].tone,row.muted && 'opacity-40', row.id===track?.id && 'bg-[var(--overlay-soft)]']"
                @click="scrub($event,row)">
                <div v-for="item in row.clips" :key="item.id" class="absolute inset-y-0.5 flex touch-none select-none items-center overflow-hidden rounded-md border border-current px-2"
                  :class="[row.locked?'cursor-default':'cursor-grab',item.id===clip?.id?'ring-1 ring-current':'opacity-80']"
                  :style="{left:item.start*zoom+'px',width:item.duration*zoom+'px',background:'color-mix(in srgb,currentColor 19%,transparent)'}"
                  :title="item.type+' · '+item.text" @pointerdown.stop="drag($event,row,item)" @click.stop>
                  <span class="truncate">{{ item.type+' '+item.text }}</span>
                  <span v-if="!row.locked" class="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-current opacity-40" @pointerdown.stop="drag($event,row,item,true)"/>
                </div>
              </div>
            </div>
            <div class="pointer-events-none absolute inset-y-0 z-[5] w-px bg-accent" :style="{left:(202+clock*zoom)+'px'}"/>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
