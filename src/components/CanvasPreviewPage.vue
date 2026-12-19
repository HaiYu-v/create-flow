<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Play, Pause, SkipBack, RefreshCw, ChevronLeft, ChevronRight, Folder } from '@lucide/vue'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { cleanBaseUrl } from '@/services/http'
import { active, emptyBoard, end, type Board, type Clip } from '@/utils/canvasTimeline'
import { drawStage } from '@/utils/canvasStage'
import { createCanvasVideo } from '@/utils/canvasVideo'
import {
  createMotionCanvasClipRenderer,
  type MotionCanvasClipRenderer,
} from '@/utils/motionCanvasRuntime'

const props = defineProps<{ nodeId: string }>()

const sizes: Record<string, [number, number]> = {
  '16:9': [1280, 720],
  '9:16': [720, 1280],
  '1:1': [960, 960],
  '4:3': [1200, 900],
  '3:4': [900, 1200],
}

const settings = useSettingsStore()
const params = new URLSearchParams(window.location.search)
const renderJobId = (params.get('renderJobId') || '').trim()
const renderSeg = Math.max(0, Number(params.get('seg') ?? 0) || 0)
const renderWorkers = Math.max(1, Number(params.get('workers') ?? 1) || 1)
const renderMasterVolume = Number(params.get('masterVolume') ?? 100)
const apiBaseOverride = (params.get('apiBase') || '').trim()
const apiBase = computed(() =>
  apiBaseOverride ? cleanBaseUrl(apiBaseOverride) : cleanBaseUrl(settings.normalizedUrl),
)

const canvas = ref<HTMLCanvasElement>()
const board = ref<Board>(emptyBoard())
const nodeTitle = ref('Canvas编辑台')
const dirPath = ref('')
const projectDirName = ref('')
const statusText = ref('加载中…')
const errorText = ref('')
const clock = ref(0)
const playing = ref(false)
const loading = ref(false)

let lastRawJson = ''
let frame = 0
let pollTimer: ReturnType<typeof setInterval> | null = null

const dimensions = computed(() => sizes[board.value.aspect] ?? sizes['16:9'])
const duration = computed(() =>
  Math.max(0, ...board.value.tracks.flatMap((t) => t.clips.map(end))),
)
const trackCount = computed(() => board.value.tracks.length)
const clipCount = computed(() =>
  board.value.tracks.reduce((sum, t) => sum + t.clips.length, 0),
)

const images = new Map<string, HTMLImageElement>()
const videos = new Map<string, ReturnType<typeof createCanvasVideo>>()
const sounds = new Map<string, HTMLAudioElement>()
const mcRenderers = new Map<
  string,
  { sig: string; renderer?: MotionCanvasClipRenderer; loading: boolean; error?: string }
>()

function locationOf(src: string): string {
  const raw = String(src || '').trim()
  if (!raw) return ''
  if (/^(https?:|data:|blob:)/i.test(raw)) return raw
  if (raw.startsWith('/api/') || raw.startsWith('/media/')) {
    return `${apiBase.value}${raw}`
  }
  if (/^[A-Za-z]:[\\/]/.test(raw) || (raw.startsWith('/') && !raw.startsWith('//'))) {
    return `${apiBase.value}/api/local-file?path=${encodeURIComponent(raw)}`
  }
  if (dirPath.value) {
    const sep = dirPath.value.includes('\\') ? '\\' : '/'
    const full = `${dirPath.value.replace(/[\\/]+$/, '')}${sep}${raw.replace(/^[\\/]+/, '')}`
    return `${apiBase.value}/api/local-file?path=${encodeURIComponent(full)}`
  }
  return `${apiBase.value}/${raw.replace(/^\//, '')}`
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
    apiBaseUrl: apiBase.value,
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
    video = createCanvasVideo(url, paint, () => {
      errorText.value = '视频加载失败'
    })
    videos.set(clip.id, video)
  }
  return video.frameAt((clip.trimStartSec ?? 0) + localTime, playing.value)
}

function imageFor(src: string) {
  const url = locationOf(src)
  if (!images.has(url)) {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    images.set(url, image)
    image.onload = paint
    image.src = url
  }
  return images.get(url)!
}

function paint() {
  if (!canvas.value) return
  const layers = active(board.value, clock.value)
  for (const [id, video] of videos) {
    if (layers.some(({ clip }) => clip.id === id && clip.src && (clip.shotType === 'video' || clip.type === '视频'))) {
      continue
    }
    video.dispose()
    videos.delete(id)
  }
  drawStage(canvas.value, layers, imageFor, {
    motionCanvasFor,
    videoFor,
  })
}

watch(board, paint, { deep: true, flush: 'post' })
watch(clock, paint, { flush: 'post' })

let audioCtx: AudioContext | null = null
const soundGains = new Map<string, GainNode>()

function ensureAudioGainNode(clipId: string, audio: HTMLAudioElement): GainNode | null {
  const existing = soundGains.get(clipId)
  if (existing) return existing
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return null
    if (!audioCtx) audioCtx = new AudioCtx()
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {})
    }
    const source = audioCtx.createMediaElementSource(audio)
    const gain = audioCtx.createGain()
    source.connect(gain)
    gain.connect(audioCtx.destination)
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

function stop() {
  cancelAnimationFrame(frame)
  playing.value = false
  videos.forEach((video) => video.pause())
  Array.from(sounds.keys()).forEach(disposeSoundEntry)
}

function seek(time: number) {
  stop()
  clock.value = Math.max(0, Math.min(Number(time) || 0, Math.max(0, duration.value)))
}

function play() {
  if (playing.value) return stop()
  if (!duration.value) return
  if (clock.value >= duration.value - 0.01) clock.value = 0
  const zero = performance.now() - clock.value * 1000
  playing.value = true

  function update() {
    clock.value = Math.min(duration.value, (performance.now() - zero) / 1000)
    if (clock.value >= duration.value) {
      stop()
      clock.value = Math.max(0, duration.value - 0.01)
      return
    }
    const used = new Set<string>()
    for (const { kind, track: lane, clip: c } of active(board.value, clock.value)) {
      if (kind !== 'audio' || !c.src) continue
      used.add(c.id)
      let sound = sounds.get(c.id)
      const local = clock.value - c.start
      if (!sound) {
        const audioUrl = locationOf(c.src)
        if (!audioUrl) continue
        sound = new Audio()
        sound.crossOrigin = 'anonymous'
        sound.src = audioUrl
        sounds.set(c.id, sound)
        ensureAudioGainNode(c.id, sound)
        sound.currentTime = local
        sound.play().catch(() => {})
      }
      const trackGain = lane.muted ? 0 : Math.max(0, Math.min(2, (lane.volume ?? 100) / 100))
      const clipGain = Math.max(0, Math.min(2, (c.volume ?? 100) / 100))
      applySoundGain(c.id, sound, trackGain * clipGain)
      if (!sound.ended && sound.readyState >= 2 && Math.abs(sound.currentTime - local) > 0.12) {
        sound.currentTime = local
      }
    }
    Array.from(sounds.keys()).forEach((id) => {
      if (!used.has(id)) disposeSoundEntry(id)
    })
    frame = requestAnimationFrame(update)
  }
  update()
}

const timeLabel = (s: number) =>
  `${Math.floor(s / 60).toString().padStart(2, '0')}:${((Math.floor(s * 100) % 6000) / 100).toFixed(2).padStart(5, '0')}`

async function reload(silent = false) {
  if (!silent) loading.value = true
  try {
    const resp = await fetch(
      `${apiBase.value}/api/canvas-editor/timeline/${encodeURIComponent(props.nodeId)}?_=${Date.now()}`,
      { cache: 'no-store' },
    )
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    const data = (await resp.json()) as {
      ok?: boolean
      nodeTitle?: string
      dirPath?: string
      projectDirName?: string
      board?: Board
      error?: string
    }
    if (!data.ok || !data.board) throw new Error(data.error || '未找到时间轴数据')
    dirPath.value = data.dirPath || ''
    if (typeof data.projectDirName === 'string') {
      projectDirName.value = data.projectDirName
    }
    if (data.nodeTitle) {
      nodeTitle.value = data.nodeTitle
      document.title = `${data.nodeTitle} · Canvas 预览`
    }
    const nextRaw = JSON.stringify(data.board)
    if (nextRaw !== lastRawJson) {
      lastRawJson = nextRaw
      board.value = data.board
      if (clock.value > duration.value) clock.value = 0
      paint()
    }
    errorText.value = ''
    statusText.value = '已同步'
    return true
  } catch (err) {
    if (!silent) {
      errorText.value = err instanceof Error ? err.message : String(err)
      statusText.value = ''
    }
    return false
  } finally {
    loading.value = false
  }
}

async function ensureImagesLoaded() {
  const urls = new Set<string>()
  for (const lane of board.value.tracks) {
    if (lane.muted) continue
    for (const c of lane.clips) {
      if (!c.src) continue
      if (c.shotType === 'video' || c.type === '视频' || lane.kind === 'audio') continue
      const u = locationOf(c.src)
      if (u) urls.add(u)
    }
  }
  await Promise.all(
    Array.from(urls).map(
      (url) =>
        new Promise<void>((resolve) => {
          const existing = images.get(url)
          if (existing && existing.complete) return resolve()
          const img = existing ?? new Image()
          img.crossOrigin = 'anonymous'
          if (!existing) images.set(url, img)
          let settled = false
          const done = () => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolve()
          }
          const timer = setTimeout(done, 8000)
          img.onload = done
          img.onerror = done
          if (!existing) img.src = url
        }),
    ),
  )
}

async function ensureActiveClipsReadyAt(tSec: number) {
  const layers = active(board.value, tSec)
  const [w, h] = dimensions.value
  const fps = Math.max(10, Math.min(60, Math.round(board.value.fps ?? 30)))
  for (const { clip: c } of layers) {
    const localTime = Math.max(0, tSec - c.start)
    if (c.code?.trim()) {
      const code = c.code.trim()
      const sig = `${code}|${w}x${h}|${fps}|${board.value.background ?? ''}`
      let entry = mcRenderers.get(c.id)
      if (!entry || entry.sig !== sig) {
        entry?.renderer?.destroy()
        entry = { sig, loading: true }
        mcRenderers.set(c.id, entry)
        try {
          const renderer = await createMotionCanvasClipRenderer({
            apiBaseUrl: apiBase.value,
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
          })
          entry.renderer = renderer
          entry.loading = false
        } catch (err) {
          entry.loading = false
          entry.error = err instanceof Error ? err.message : String(err)
        }
      }
      if (entry.renderer) {
        await entry.renderer.seekAndWaitSec(localTime)
      }
    } else if (c.src && (c.shotType === 'video' || c.type === '视频')) {
      const url = locationOf(c.src)
      let video = videos.get(c.id)
      if (video?.url !== url) {
        video?.dispose()
        video = createCanvasVideo(url, () => {}, () => {})
        videos.set(c.id, video)
      }
      await video.seekAndWait((c.trimStartSec ?? 0) + localTime)
    }
  }
}

async function runHeadlessGpuRenderWorker() {
  const reportError = async (msg: string) => {
    try {
      await fetch(`${apiBase.value}/api/motion-canvas/render-worker/error`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: renderJobId, seg: renderSeg, error: String(msg || '未知渲染错误') }),
      })
    } catch {
      /* ignore */
    }
  }

  try {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
      throw new Error('当前无头浏览器不支持 WebCodecs VideoEncoder')
    }
    const ok = await reload(false)
    if (!ok) throw new Error('未能加载时间轴数据')
    if (!duration.value || duration.value <= 0) throw new Error('当前时间轴为空')

    const fps = Math.max(10, Math.min(60, Math.round(board.value.fps || 30)))
    const totalFrames = Math.max(1, Math.ceil(duration.value * fps))
    const [rawW, rawH] = dimensions.value
    const encW = rawW & ~1
    const encH = rawH & ~1

    const baseChunk = Math.floor(totalFrames / renderWorkers)
    const rem = totalFrames % renderWorkers
    let start = 0
    for (let i = 0; i < renderSeg; i++) start += baseChunk + (i < rem ? 1 : 0)
    const len = baseChunk + (renderSeg < rem ? 1 : 0)
    const endFrame = start + len

    if (len <= 0) {
      await fetch(
        `${apiBase.value}/api/motion-canvas/render-worker/done?jobId=${encodeURIComponent(renderJobId)}&seg=${renderSeg}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: new Uint8Array(0),
        },
      )
      return
    }

    const is4k = encW * encH > 1920 * 1080
    const codecs = is4k
      ? ['avc1.640033', 'avc1.4d0033', 'avc1.420033']
      : fps > 30
        ? ['avc1.64002a', 'avc1.4d002a', 'avc1.42002a']
        : ['avc1.640028', 'avc1.64002a', 'avc1.4d0028', 'avc1.420028']
    const bitrate = Math.max(2_000_000, Math.min(20_000_000, Math.round(encW * encH * fps * 0.12)))

    const detectEncoderConfig = async (): Promise<VideoEncoderConfig | null> => {
      for (const accel of ['prefer-hardware', 'no-preference'] as const) {
        for (const codec of codecs) {
          const cfg: VideoEncoderConfig = {
            codec,
            width: encW,
            height: encH,
            bitrate,
            framerate: fps,
            hardwareAcceleration: accel,
            avc: { format: 'annexb' },
          }
          try {
            const sup = await VideoEncoder.isConfigSupported(cfg)
            if (sup.supported) return cfg
          } catch {
            /* try next codec */
          }
        }
      }
      return null
    }

    const [, chosenCfg] = await Promise.all([ensureImagesLoaded(), detectEncoderConfig()])
    if (!chosenCfg) throw new Error('无头浏览器无可用的 H.264 编码器')

    void fetch(`${apiBase.value}/api/motion-canvas/render-worker/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId: renderJobId, seg: renderSeg, rendered: 0, totalFrames, fps }),
    }).catch(() => {})

    const chunks: Uint8Array[] = []
    let totalBytes = 0
    let encodeErr: Error | null = null
    const encoder = new VideoEncoder({
      output: (chunk) => {
        const buf = new Uint8Array(chunk.byteLength)
        chunk.copyTo(buf)
        chunks.push(buf)
        totalBytes += buf.byteLength
      },
      error: (err) => {
        encodeErr = err instanceof Error ? err : new Error(String(err))
      },
    })
    encoder.configure(chosenCfg)

    let evenCanvas: HTMLCanvasElement | null = null
    let evenCtx: CanvasRenderingContext2D | null = null
    if (encW !== rawW || encH !== rawH) {
      evenCanvas = document.createElement('canvas')
      evenCanvas.width = encW
      evenCanvas.height = encH
      evenCtx = evenCanvas.getContext('2d')
    }

    const frameDurationUs = Math.round(1_000_000 / Math.max(1, fps))
    const keyInterval = Math.max(1, Math.round(fps * 2))
    let lastReportAt = 0

    for (let f = start; f < endFrame; f++) {
      if (encodeErr) throw encodeErr
      while (encoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 4))
        if (encodeErr) throw encodeErr
      }
      const tSec = Math.min(duration.value, f / fps)
      clock.value = tSec
      await ensureActiveClipsReadyAt(tSec)
      paint()

      const srcCanvas = canvas.value
      if (!srcCanvas) throw new Error('Canvas 未就绪')
      let src: HTMLCanvasElement = srcCanvas
      if (evenCanvas && evenCtx) {
        evenCtx.clearRect(0, 0, encW, encH)
        evenCtx.drawImage(srcCanvas, 0, 0, encW, encH)
        src = evenCanvas
      }
      const localIdx = f - start
      const vf = new VideoFrame(src, {
        timestamp: Math.round((localIdx * 1_000_000) / Math.max(1, fps)),
        duration: frameDurationUs,
      })
      try {
        encoder.encode(vf, { keyFrame: localIdx === 0 || localIdx % keyInterval === 0 })
      } finally {
        vf.close()
      }

      const doneInSeg = localIdx + 1
      const now = Date.now()
      if (now - lastReportAt >= 200 || doneInSeg === len) {
        lastReportAt = now
        void fetch(`${apiBase.value}/api/motion-canvas/render-worker/progress`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: renderJobId,
            seg: renderSeg,
            rendered: doneInSeg,
            totalFrames,
            fps,
          }),
        }).catch(() => {})
      }
    }

    await encoder.flush()
    encoder.close()
    if (encodeErr) throw encodeErr

    const masterGain = Number.isFinite(renderMasterVolume)
      ? Math.max(0, Math.min(2, renderMasterVolume / 100))
      : 1
    const audioTracks: Array<{
      url: string
      startSec: number
      volume: number
      trimStartSec?: number
      trimEndSec?: number
    }> = []
    if (renderSeg === 0 && masterGain > 0) {
      for (const lane of board.value.tracks) {
        if (lane.kind !== 'audio' || lane.muted) continue
        const trackGain = Math.max(0, Math.min(2, (lane.volume ?? 100) / 100))
        if (trackGain <= 0) continue
        for (const c of lane.clips) {
          if (!c.src) continue
          const clipGain = Math.max(0, Math.min(2, (c.volume ?? 100) / 100))
          const vol = masterGain * trackGain * clipGain
          if (vol <= 0) continue
          const resolvedUrl = locationOf(c.src)
          if (!resolvedUrl) continue
          const trimStart = c.trimStartSec && c.trimStartSec > 0 ? c.trimStartSec : undefined
          const trimEnd = c.duration > 0 ? (trimStart ?? 0) + c.duration : undefined
          audioTracks.push({
            url: resolvedUrl,
            startSec: Math.max(0, c.start),
            volume: vol,
            ...(trimStart !== undefined ? { trimStartSec: trimStart } : {}),
            ...(trimEnd !== undefined ? { trimEndSec: trimEnd } : {}),
          })
        }
      }
    }

    const metaBytes = new TextEncoder().encode(
      JSON.stringify(renderSeg === 0 ? { fps, totalFrames, audioTracks } : { fps, totalFrames }),
    )
    const packet = new Uint8Array(4 + metaBytes.byteLength + totalBytes)
    new DataView(packet.buffer).setUint32(0, metaBytes.byteLength, true)
    packet.set(metaBytes, 4)
    let offset = 4 + metaBytes.byteLength
    for (const c of chunks) {
      packet.set(c, offset)
      offset += c.byteLength
    }

    const doneResp = await fetch(
      `${apiBase.value}/api/motion-canvas/render-worker/done?jobId=${encodeURIComponent(renderJobId)}&seg=${renderSeg}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: packet,
      },
    )
    if (!doneResp.ok) throw new Error(`上传分片 H.264 失败 (${doneResp.status})`)
  } catch (err) {
    await reportError(err instanceof Error ? err.message : String(err))
  }
}

onMounted(async () => {
  if (renderJobId) {
    await runHeadlessGpuRenderWorker()
    return
  }
  await reload(false)
  const tParam = Number(params.get('t'))
  if (Number.isFinite(tParam) && tParam >= 0) {
    seek(tParam)
  }
  if (params.get('autoplay') === '1') {
    play()
  }
  const win = window as unknown as Record<string, unknown>
  win.__canvasPreview = {
    seek,
    play,
    pause: stop,
    toggle: play,
    reload: () => reload(false),
    getTime: () => clock.value,
    getDuration: () => duration.value,
    getBoard: () => board.value,
    getState: () => ({
      nodeId: props.nodeId,
      clock: clock.value,
      duration: duration.value,
      playing: playing.value,
      aspect: board.value.aspect,
    }),
  }
  win.__canvasPreviewReady = true
  document.body.dataset.ready = 'true'
  pollTimer = setInterval(() => {
    void reload(true)
  }, 2000)
})

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer)
  stop()
  destroyMcRenderers()
  videos.forEach((video) => video.dispose())
  videos.clear()
  images.forEach((img) => {
    img.onload = null
    img.onerror = null
  })
})
</script>

<template>
  <!-- 独立浏览器预览页：直接复用 Canvas编辑台 真实渲染管线 -->
  <div class="flex h-screen w-screen flex-col bg-ui-950 text-ui-200 select-none">
    <!-- 顶部信息与刷新栏（无头渲染 Worker 模式下跳过以加速启动） -->
    <div v-if="!renderJobId" class="flex h-11 shrink-0 items-center gap-2.5 bg-ui-900 px-4 text-xs">
      <span class="font-medium text-ui-100">{{ nodeTitle }}</span>
      <!-- 当前动画目录名 -->
      <span
        v-if="projectDirName"
        class="inline-flex max-w-[200px] items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-2 py-0.5 text-[11px] font-medium text-ui-100"
      >
        <Folder :size="12" class="flex shrink-0 items-center justify-center text-accent" />
        <span class="truncate">{{ projectDirName }}</span>
      </span>
      <span class="rounded-md bg-[var(--overlay-soft)] px-2 py-0.5 font-mono text-[11px] text-ui-400">
        {{ board.aspect }} · {{ trackCount }} 轨 · {{ clipCount }} 片段 · {{ duration.toFixed(1) }}s
      </span>
      <span v-if="errorText" class="text-[11px] text-danger">{{ errorText }}</span>
      <span v-else-if="statusText" class="text-[11px] text-emerald-400">{{ statusText }}</span>
      <a-button
        size="small"
        class="ml-auto flex items-center justify-center gap-1"
        :loading="loading"
        @click="reload(false)"
      >
        <RefreshCw v-if="!loading" :size="12" />
        <span>刷新</span>
      </a-button>
    </div>

    <!-- 中间真实 Canvas 渲染舞台 -->
    <div class="relative flex min-h-0 flex-1 items-center justify-center bg-black p-3">
      <canvas
        ref="canvas"
        :width="dimensions[0]"
        :height="dimensions[1]"
        class="max-h-full max-w-full rounded-lg bg-ui-950 object-contain shadow-2xl"
      />
      <div v-if="!duration && !loading" class="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-ui-400">
        当前时间轴为空
      </div>
    </div>

    <!-- 底部播放控制条（无头渲染 Worker 模式下跳过） -->
    <div v-if="!renderJobId" class="flex h-12 shrink-0 items-center gap-2 bg-ui-900 px-4 text-xs">
      <a-button
        type="primary"
        size="small"
        class="flex size-7 items-center justify-center p-0"
        :title="playing ? '暂停' : '播放'"
        @click="play"
      >
        <Pause v-if="playing" :size="14" />
        <Play v-else :size="14" />
      </a-button>
      <a-button
        size="small"
        class="flex size-7 items-center justify-center p-0"
        title="回到开头"
        @click="seek(0)"
      >
        <SkipBack :size="13" />
      </a-button>
      <a-button
        size="small"
        class="flex size-7 items-center justify-center p-0"
        title="后退 0.5 秒"
        @click="seek(clock - 0.5)"
      >
        <ChevronLeft :size="14" />
      </a-button>
      <a-button
        size="small"
        class="flex size-7 items-center justify-center p-0"
        title="前进 0.5 秒"
        @click="seek(clock + 0.5)"
      >
        <ChevronRight :size="14" />
      </a-button>
      <input
        class="mx-2 flex-1 cursor-pointer accent-indigo-500"
        type="range"
        min="0"
        :max="Math.max(0.1, duration)"
        step="0.02"
        :value="Math.min(clock, Math.max(0.1, duration))"
        @input="seek(Number(($event.target as HTMLInputElement).value))"
      />
      <span class="w-28 text-right font-mono text-[11px] text-ui-300">
        {{ timeLabel(clock) }} / {{ timeLabel(duration) }}
      </span>
    </div>
  </div>
</template>
