<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AVCanvas } from '@webav/av-canvas'
import { AudioClip, ImgClip, MP4Clip, VisibleSprite, renderTxt2ImgBitmap } from '@webav/av-cliper'
import {
  Download,
  Film,
  ImagePlus,
  LoaderCircle,
  Music,
  Pause,
  Play,
  Scissors,
  SkipBack,
  Trash2,
  Type,
  Upload,
  X,
} from '@lucide/vue'
import AudioWaveformStrip from './AudioWaveformStrip.vue'
import { renderVideoEditor } from '@/services/cloudApi'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import {
  projectDuration,
  type ClipKind,
  type MotionPreset,
  type TimelineClip,
  type VideoEditorProject,
} from '@/types/videoEditor'

const props = defineProps<{
  open: boolean
  nodeTitle: string
  project: VideoEditorProject
  hasUpstream: boolean
}>()

const emit = defineEmits<{
  close: []
  'update:project': [project: VideoEditorProject]
  'import-upstream': []
  exported: [payload: { url: string; durationSec: number; clipCount: number }]
}>()

const settings = useSettingsStore()
const toast = useToastStore()

const stageHost = ref<HTMLElement | null>(null)
const mediaFileInput = ref<HTMLInputElement | null>(null)
const audioFileInput = ref<HTMLInputElement | null>(null)

const selectedClipId = ref<string | null>(null)
const currentTime = ref(0)
const isPlaying = ref(false)
const pxPerSec = ref(64)
const exporting = ref(false)
const canvasReady = ref(false)
const canvasError = ref('')

let avCanvas: AVCanvas | null = null
const spriteByClipId = new Map<string, VisibleSprite>()
const clipIdBySprite = new WeakMap<VisibleSprite, string>()
let syncTimer: ReturnType<typeof setTimeout> | null = null
let syncingFromCanvas = false

const ASPECT_PRESETS = [
  { id: '9:16', label: '9:16 竖屏', width: 1080, height: 1920 },
  { id: '16:9', label: '16:9 横屏', width: 1920, height: 1080 },
  { id: '1:1', label: '1:1 方形', width: 1080, height: 1080 },
]

const totalDuration = computed(() => Math.max(5, projectDuration(props.project)))
const timelineWidth = computed(() => Math.max(760, Math.ceil((totalDuration.value + 4) * pxPerSec.value)))

const textClips = computed(() =>
  props.project.clips.filter((c) => c.kind === 'text').sort((a, b) => a.start - b.start),
)
const visualClips = computed(() =>
  props.project.clips
    .filter((c) => c.kind === 'video' || c.kind === 'image')
    .sort((a, b) => a.start - b.start),
)
const audioClips = computed(() =>
  props.project.clips.filter((c) => c.kind === 'audio').sort((a, b) => a.start - b.start),
)

const selectedClip = computed<TimelineClip | null>(
  () => props.project.clips.find((c) => c.id === selectedClipId.value) ?? null,
)

const rulerTicks = computed(() => {
  const step = pxPerSec.value >= 90 ? 1 : pxPerSec.value >= 45 ? 2 : 5
  const count = Math.ceil(totalDuration.value + 4)
  const ticks: Array<{ sec: number; left: number; label: string }> = []
  for (let s = 0; s <= count; s += step) {
    ticks.push({ sec: s, left: s * pxPerSec.value, label: formatTimecode(s, false) })
  }
  return ticks
})

function formatTimecode(sec: number, showTenths = true): string {
  const clamped = Math.max(0, sec)
  const m = Math.floor(clamped / 60)
  const s = Math.floor(clamped % 60)
  const t = Math.floor((clamped - Math.floor(clamped)) * 10)
  return showTenths
    ? `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${t}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function updateProject(mutator: (draft: VideoEditorProject) => void) {
  const clone: VideoEditorProject = {
    ...props.project,
    clips: props.project.clips.map((c) => ({
      ...c,
      rect: c.rect ? { ...c.rect } : undefined,
    })),
  }
  mutator(clone)
  emit('update:project', clone)
}

function updateClip(clipId: string, patch: Partial<TimelineClip>) {
  updateProject((draft) => {
    const target = draft.clips.find((c) => c.id === clipId)
    if (!target) return
    Object.assign(target, patch)
  })
}

function setAspect(width: number, height: number) {
  updateProject((draft) => {
    draft.width = width
    draft.height = height
  })
  void rebuildAvCanvas()
}

function fitSelectedClipToCanvas() {
  const clip = selectedClip.value
  if (!clip) return
  updateClip(clip.id, {
    rect: {
      x: 0,
      y: 0,
      w: props.project.width,
      h: props.project.height,
      angle: 0,
    },
  })
}

/* ── WebAV 60fps 实时交互画布 ──────────────────────────── */

function destroyAvCanvas() {
  isPlaying.value = false
  canvasReady.value = false
  spriteByClipId.clear()
  if (avCanvas) {
    try {
      avCanvas.destroy()
    } catch {
      /* ignore */
    }
    avCanvas = null
  }
  if (stageHost.value) {
    stageHost.value.innerHTML = ''
  }
}

async function createSpriteForClip(clip: TimelineClip): Promise<VisibleSprite | null> {
  const W = props.project.width
  const H = props.project.height

  if (clip.kind === 'image' && clip.src) {
    const resp = await fetch(clip.src)
    if (!resp.ok) return null
    const blob = await resp.blob()
    const bitmap = await createImageBitmap(blob)
    const imgClip = new ImgClip(bitmap)
    const sprite = new VisibleSprite(imgClip)
    await sprite.ready
    if (clip.rect) {
      sprite.rect.x = clip.rect.x
      sprite.rect.y = clip.rect.y
      sprite.rect.w = clip.rect.w
      sprite.rect.h = clip.rect.h
      sprite.rect.angle = clip.rect.angle
    } else {
      // Aspect-preserving cover fit
      const scale = Math.max(W / bitmap.width, H / bitmap.height)
      const w = Math.round(bitmap.width * scale)
      const h = Math.round(bitmap.height * scale)
      sprite.rect.w = w
      sprite.rect.h = h
      sprite.rect.x = Math.round((W - w) * 0.5)
      sprite.rect.y = Math.round((H - h) * 0.45)
    }
    sprite.opacity = clip.opacity ?? 1
    sprite.zIndex = 10 + clip.track
    sprite.time = {
      offset: Math.round(clip.start * 1e6),
      duration: Math.round(clip.duration * 1e6),
    }
    return sprite
  }

  if (clip.kind === 'video' && clip.src) {
    const resp = await fetch(clip.src)
    if (!resp.ok || !resp.body) return null
    const mp4Clip = new MP4Clip(resp.body)
    const sprite = new VisibleSprite(mp4Clip)
    await sprite.ready
    if (clip.rect) {
      sprite.rect.x = clip.rect.x
      sprite.rect.y = clip.rect.y
      sprite.rect.w = clip.rect.w
      sprite.rect.h = clip.rect.h
      sprite.rect.angle = clip.rect.angle
    } else {
      const mw = mp4Clip.meta.width || W
      const mh = mp4Clip.meta.height || H
      const scale = Math.max(W / mw, H / mh)
      const w = Math.round(mw * scale)
      const h = Math.round(mh * scale)
      sprite.rect.w = w
      sprite.rect.h = h
      sprite.rect.x = Math.round((W - w) * 0.5)
      sprite.rect.y = Math.round((H - h) * 0.5)
    }
    sprite.opacity = clip.opacity ?? 1
    sprite.zIndex = 10 + clip.track
    sprite.time = {
      offset: Math.round(clip.start * 1e6),
      duration: Math.round(clip.duration * 1e6),
    }
    return sprite
  }

  if (clip.kind === 'audio' && clip.src) {
    const resp = await fetch(clip.src)
    if (!resp.ok || !resp.body) return null
    const audClip = new AudioClip(resp.body, {
      volume: clip.volume ?? 1,
    })
    const sprite = new VisibleSprite(audClip)
    await sprite.ready
    sprite.interactable = 'disabled'
    sprite.zIndex = 1
    sprite.time = {
      offset: Math.round(clip.start * 1e6),
      duration: Math.round(clip.duration * 1e6),
    }
    return sprite
  }

  if (clip.kind === 'text' && clip.text?.trim()) {
    const fs = clip.fontSize || Math.max(28, Math.round(Math.min(W, H) * 0.052))
    const color = clip.color || '#ffffff'
    const bitmap = await renderTxt2ImgBitmap(
      clip.text.trim(),
      `font-size:${fs}px; color:${color}; font-family:"Microsoft YaHei",sans-serif; font-weight:600; text-shadow:0 2px 6px rgba(0,0,0,0.92), 0 0 3px #000; padding:6px 14px; text-align:center;`,
    )
    const imgClip = new ImgClip(bitmap)
    const sprite = new VisibleSprite(imgClip)
    await sprite.ready
    if (clip.rect) {
      sprite.rect.x = clip.rect.x
      sprite.rect.y = clip.rect.y
      sprite.rect.w = clip.rect.w
      sprite.rect.h = clip.rect.h
      sprite.rect.angle = clip.rect.angle
    } else {
      sprite.rect.w = bitmap.width
      sprite.rect.h = bitmap.height
      sprite.rect.x = Math.round((W - bitmap.width) / 2)
      sprite.rect.y = Math.round(H - bitmap.height - H * 0.08)
    }
    sprite.opacity = clip.opacity ?? 1
    sprite.zIndex = 100 + clip.track
    sprite.time = {
      offset: Math.round(clip.start * 1e6),
      duration: Math.round(clip.duration * 1e6),
    }
    return sprite
  }

  return null
}

async function rebuildAvCanvas() {
  if (!props.open) return
  await nextTick()
  if (!stageHost.value) return
  destroyAvCanvas()
  canvasError.value = ''

  try {
    const cvs = new AVCanvas(stageHost.value, {
      bgColor: props.project.bgColor || '#000000',
      width: props.project.width || 1080,
      height: props.project.height || 1920,
    })
    avCanvas = cvs

    cvs.on('timeupdate', (us) => {
      currentTime.value = Math.max(0, us / 1e6)
    })
    cvs.on('playing', () => {
      isPlaying.value = true
    })
    cvs.on('paused', () => {
      isPlaying.value = false
    })
    cvs.on('activeSpriteChange', (sprite) => {
      if (!sprite) return
      const cid = clipIdBySprite.get(sprite)
      if (cid) selectedClipId.value = cid
    })

    for (const clip of props.project.clips) {
      try {
        const sprite = await createSpriteForClip(clip)
        if (!sprite || avCanvas !== cvs) continue
        await cvs.addSprite(sprite)
        spriteByClipId.set(clip.id, sprite)
        clipIdBySprite.set(sprite, clip.id)

        sprite.on('propsChange', ({ rect }) => {
          if (!rect) return
          syncingFromCanvas = true
          updateClip(clip.id, {
            rect: {
              x: Math.round(sprite.rect.x),
              y: Math.round(sprite.rect.y),
              w: Math.round(sprite.rect.w),
              h: Math.round(sprite.rect.h),
              angle: Number(sprite.rect.angle.toFixed(4)),
            },
          })
          queueMicrotask(() => {
            syncingFromCanvas = false
          })
        })
      } catch {
        /* skip individual clip load failure */
      }
    }

    canvasReady.value = true
    await cvs.previewFrame(Math.round(currentTime.value * 1e6)).catch(() => {})
  } catch (err) {
    canvasError.value = err instanceof Error ? err.message : 'WebAV 画布初始化失败（需支持 WebCodecs）'
  }
}

function scheduleCanvasSync() {
  if (syncingFromCanvas) return
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    void rebuildAvCanvas()
  }, 180)
}

function togglePlay() {
  if (!avCanvas) return
  if (isPlaying.value) {
    avCanvas.pause()
  } else {
    const startSec = currentTime.value >= totalDuration.value - 0.05 ? 0 : currentTime.value
    try {
      avCanvas.play({ start: Math.round(startSec * 1e6) })
    } catch {
      /* empty canvas */
    }
  }
}

function seekTo(sec: number) {
  const clamped = Math.max(0, Math.min(totalDuration.value, sec))
  currentTime.value = clamped
  if (avCanvas) {
    if (isPlaying.value) avCanvas.pause()
    void avCanvas.previewFrame(Math.round(clamped * 1e6)).catch(() => {})
  }
}

/* ── 时间轴交互：拖拽、裁切、分割、删除 ─────────────────── */

function onRulerMouseDown(e: MouseEvent) {
  const trackEl = e.currentTarget as HTMLElement
  const seekFromEvent = (ev: MouseEvent) => {
    const rect = trackEl.getBoundingClientRect()
    const x = Math.max(0, ev.clientX - rect.left)
    seekTo(x / pxPerSec.value)
  }
  seekFromEvent(e)
  const onMove = (ev: MouseEvent) => seekFromEvent(ev)
  const onUp = () => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

function startClipDrag(clip: TimelineClip, mode: 'move' | 'trim-left' | 'trim-right', e: MouseEvent) {
  e.stopPropagation()
  selectedClipId.value = clip.id
  const sprite = spriteByClipId.get(clip.id)
  if (sprite && avCanvas) {
    avCanvas.activeSprite = sprite
  }

  const startX = e.clientX
  const origStart = clip.start
  const origDur = clip.duration
  const origTrim = clip.trimStart

  const snapTargets = props.project.clips
    .filter((c) => c.id !== clip.id)
    .flatMap((c) => [c.start, c.start + c.duration])
  snapTargets.push(0, currentTime.value)

  const snap = (val: number) => {
    const threshold = 8 / pxPerSec.value
    for (const t of snapTargets) {
      if (Math.abs(val - t) <= threshold) return t
    }
    return val
  }

  const onMove = (ev: MouseEvent) => {
    const dt = (ev.clientX - startX) / pxPerSec.value
    if (mode === 'move') {
      const nextStart = Math.max(0, snap(origStart + dt))
      updateClip(clip.id, { start: Number(nextStart.toFixed(3)) })
    } else if (mode === 'trim-left') {
      const maxDelta = origDur - 0.2
      const delta = Math.max(-origStart, Math.min(maxDelta, dt))
      const nextStart = origStart + delta
      const nextDur = origDur - delta
      const nextTrim = Math.max(0, origTrim + delta)
      updateClip(clip.id, {
        start: Number(nextStart.toFixed(3)),
        duration: Number(nextDur.toFixed(3)),
        trimStart: Number(nextTrim.toFixed(3)),
      })
    } else {
      const nextDur = Math.max(0.2, origDur + dt)
      updateClip(clip.id, { duration: Number(nextDur.toFixed(3)) })
    }
  }

  const onUp = () => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

function splitSelectedAtPlayhead() {
  const clip = selectedClip.value
  if (!clip) {
    toast.push('info', '请先选中要分割的片段')
    return
  }
  const t = currentTime.value
  if (t <= clip.start + 0.15 || t >= clip.start + clip.duration - 0.15) {
    toast.push('warning', '播放指针未落在该片段内部')
    return
  }
  const firstDur = Number((t - clip.start).toFixed(3))
  const secondDur = Number((clip.start + clip.duration - t).toFixed(3))
  const secondClip: TimelineClip = {
    ...clip,
    id: `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    start: Number(t.toFixed(3)),
    duration: secondDur,
    trimStart: Number((clip.trimStart + firstDur).toFixed(3)),
    rect: clip.rect ? { ...clip.rect } : undefined,
  }
  updateProject((draft) => {
    const idx = draft.clips.findIndex((c) => c.id === clip.id)
    if (idx === -1) return
    draft.clips[idx].duration = firstDur
    draft.clips.splice(idx + 1, 0, secondClip)
  })
  selectedClipId.value = secondClip.id
}

function deleteSelectedClip() {
  if (!selectedClipId.value) return
  const id = selectedClipId.value
  updateProject((draft) => {
    draft.clips = draft.clips.filter((c) => c.id !== id)
  })
  selectedClipId.value = null
}

function addSubtitleClip() {
  const newClip: TimelineClip = {
    id: `txt-${Date.now().toString(36)}`,
    kind: 'text',
    track: 0,
    name: '字幕',
    src: '',
    start: Number(currentTime.value.toFixed(2)),
    duration: 3,
    trimStart: 0,
    text: '双击编辑字幕内容',
    fontSize: Math.max(28, Math.round(Math.min(props.project.width, props.project.height) * 0.052)),
    color: '#ffffff',
    opacity: 1,
  }
  updateProject((draft) => {
    draft.clips.push(newClip)
  })
  selectedClipId.value = newClip.id
}

function handleLocalFiles(kind: 'media' | 'audio', event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length === 0) return

  let visualCursor = visualClips.value.reduce((m, c) => Math.max(m, c.start + c.duration), 0)
  let audioCursor = audioClips.value.reduce((m, c) => Math.max(m, c.start + c.duration), 0)

  for (const file of files) {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '')
      if (!dataUrl) return
      const isAud = kind === 'audio' || file.type.startsWith('audio/')
      const isVid = !isAud && file.type.startsWith('video/')
      const clipKind: ClipKind = isAud ? 'audio' : isVid ? 'video' : 'image'
      const start = isAud ? audioCursor : visualCursor
      const dur = 4
      if (isAud) audioCursor += dur
      else visualCursor += dur

      const newClip: TimelineClip = {
        id: `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        kind: clipKind,
        track: 0,
        name: file.name,
        src: dataUrl,
        start: Number(start.toFixed(2)),
        duration: dur,
        trimStart: 0,
        opacity: 1,
        volume: 1,
        motion: clipKind === 'image' ? 'auto-alternate' : 'none',
      }
      updateProject((draft) => {
        draft.clips.push(newClip)
      })
      selectedClipId.value = newClip.id
    }
    reader.readAsDataURL(file)
  }
}

async function exportWithFfmpeg() {
  if (exporting.value) return
  if (props.project.clips.length === 0) {
    toast.push('warning', '时间轴为空，请先导入素材')
    return
  }
  if (isPlaying.value && avCanvas) avCanvas.pause()
  exporting.value = true
  try {
    const res = await renderVideoEditor(settings.normalizedUrl, {
      project: props.project,
      nodeTitle: props.nodeTitle,
    })
    emit('exported', res)
    toast.push('success', 'FFmpeg 高质量导出完成', `${res.clipCount} 个片段 · ${res.durationSec.toFixed(1)}s`)
  } catch (err) {
    toast.push('error', '视频导出失败', err instanceof Error ? err.message : String(err))
  } finally {
    exporting.value = false
  }
}

function onKeydown(e: KeyboardEvent) {
  if (!props.open) return
  const tag = (e.target as HTMLElement)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
  if (e.code === 'Space') {
    e.preventDefault()
    togglePlay()
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (selectedClipId.value) {
      e.preventDefault()
      deleteSelectedClip()
    }
  } else if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault()
    splitSelectedAtPlayhead()
  } else if (e.key === 'Escape') {
    emit('close')
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      void rebuildAvCanvas()
    } else {
      destroyAvCanvas()
    }
  },
)

watch(
  () => props.project.clips,
  () => {
    if (props.open) scheduleCanvasSync()
  },
  { deep: true },
)

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  if (props.open) void rebuildAvCanvas()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  if (syncTimer) clearTimeout(syncTimer)
  destroyAvCanvas()
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[230] flex flex-col bg-ui-950 text-ui-100"
    >
      <!-- 顶部工具栏 -->
      <header class="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line bg-ui-900 px-4">
        <div class="flex items-center gap-3">
          <div class="flex items-center gap-2 text-[13px] font-medium text-ui-100">
            <Scissors :size="14" class="text-accent-hi" />
            <span>{{ nodeTitle || '视频剪辑工作台' }}</span>
          </div>

          <div class="flex items-center rounded-lg bg-ui-950 p-0.5 text-[10.5px]">
            <button
              v-for="preset in ASPECT_PRESETS"
              :key="preset.id"
              class="rounded-md px-2 py-1 transition"
              :class="
                project.width === preset.width && project.height === preset.height
                  ? 'bg-ui-750 text-ui-100'
                  : 'text-ui-400 hover:text-ui-200'
              "
              @click="setAspect(preset.width, preset.height)"
            >
              {{ preset.label }}
            </button>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button
            v-if="hasUpstream"
            class="btn h-7 px-2.5 text-[11px]"
            title="从已连接的上游分镜/媒体节点导入片段到时间轴"
            @click="emit('import-upstream')"
          >
            <Upload :size="11" />
            <span>导入上游素材</span>
          </button>

          <button class="btn h-7 px-2.5 text-[11px]" @click="mediaFileInput?.click()">
            <ImagePlus :size="11" />
            <span>画面</span>
          </button>
          <button class="btn h-7 px-2.5 text-[11px]" @click="audioFileInput?.click()">
            <Music :size="11" />
            <span>音频</span>
          </button>
          <button class="btn h-7 px-2.5 text-[11px]" @click="addSubtitleClip">
            <Type :size="11" />
            <span>字幕</span>
          </button>

          <button
            class="btn btn-primary h-7 px-3 text-[11px]"
            :disabled="exporting || project.clips.length === 0"
            @click="exportWithFfmpeg"
          >
            <LoaderCircle v-if="exporting" :size="11.5" class="animate-spin-slow" />
            <Download v-else :size="11.5" />
            <span>{{ exporting ? 'FFmpeg 导出中…' : '导出 MP4' }}</span>
          </button>

          <button
            class="grid size-7 place-items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            title="关闭剪辑器"
            @click="emit('close')"
          >
            <X :size="15" />
          </button>
        </div>

        <input
          ref="mediaFileInput"
          type="file"
          accept="video/*,image/*"
          multiple
          class="hidden"
          @change="handleLocalFiles('media', $event)"
        />
        <input
          ref="audioFileInput"
          type="file"
          accept="audio/*"
          multiple
          class="hidden"
          @change="handleLocalFiles('audio', $event)"
        />
      </header>

      <!-- 中间区域：WebAV 实时交互画布 + 右侧片段属性面板 -->
      <div class="flex min-h-0 flex-1">
        <!-- 实时画布预览区 -->
        <div class="flex min-w-0 flex-1 flex-col bg-[#0d0d0f]">
          <div
            class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4"
          >
            <div
              ref="stageHost"
              class="webav-stage relative overflow-hidden rounded-lg border border-line-strong bg-black shadow-2xl"
              :style="{
                aspectRatio: `${project.width} / ${project.height}`,
                maxHeight: '100%',
                maxWidth: '100%',
                height: project.height >= project.width ? '100%' : 'auto',
                width: project.width > project.height ? '100%' : 'auto',
              }"
            />
            <div
              v-if="canvasError"
              class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/70 text-[12px] text-danger"
            >
              {{ canvasError }}
            </div>
            <div
              v-else-if="project.clips.length === 0"
              class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-ui-500"
            >
              <Film :size="26" />
              <span class="text-[12px]">点击上方「导入上游素材」或添加画面/音频/字幕开始剪辑</span>
              <span class="text-[10.5px] text-ui-600">画布支持直接拖拽、缩放与旋转素材</span>
            </div>
          </div>

          <!-- 播放控制条 -->
          <div class="flex h-10 shrink-0 items-center justify-between border-t border-line bg-ui-900/90 px-4">
            <div class="flex items-center gap-2">
              <button
                class="grid size-7 place-items-center rounded-md text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                title="回到开头"
                @click="seekTo(0)"
              >
                <SkipBack :size="13" />
              </button>
              <button
                class="grid size-7 place-items-center rounded-md bg-accent text-white transition hover:bg-accent-hi"
                :title="isPlaying ? '暂停 (Space)' : '播放 (Space)'"
                @click="togglePlay"
              >
                <Pause v-if="isPlaying" :size="13" />
                <Play v-else :size="13" />
              </button>
              <span class="mono ml-1 text-[11px] text-ui-200">
                {{ formatTimecode(currentTime) }}
                <span class="text-ui-500">/ {{ formatTimecode(totalDuration) }}</span>
              </span>
            </div>

            <div class="flex items-center gap-1.5">
              <button
                class="btn h-6 px-2 text-[10.5px]"
                :disabled="!selectedClip"
                title="在播放指针处分割选中片段 (S)"
                @click="splitSelectedAtPlayhead"
              >
                <Scissors :size="10.5" />
                分割
              </button>
              <button
                class="btn h-6 px-2 text-[10.5px] hover:border-danger/40 hover:text-danger"
                :disabled="!selectedClip"
                title="删除选中片段 (Del)"
                @click="deleteSelectedClip"
              >
                <Trash2 :size="10.5" />
                删除
              </button>
            </div>
          </div>
        </div>

        <!-- 右侧属性面板 -->
        <aside class="flex w-[264px] shrink-0 flex-col border-l border-line bg-ui-900">
          <div class="shrink-0 border-b border-line px-3 py-2.5 text-[11.5px] font-medium text-ui-200">
            片段属性
          </div>

          <div v-if="selectedClip" class="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-[11px]">
            <label class="block">
              <span class="label-cap mb-1 block">名称</span>
              <input
                :value="selectedClip.name"
                class="field h-7 w-full text-[11px]"
                @input="updateClip(selectedClip.id, { name: ($event.target as HTMLInputElement).value })"
              />
            </label>

            <div class="grid grid-cols-2 gap-2">
              <label class="block">
                <span class="label-cap mb-1 block">起始 (秒)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  :value="selectedClip.start"
                  class="field mono h-7 w-full text-[11px]"
                  @change="updateClip(selectedClip.id, { start: Math.max(0, Number(($event.target as HTMLInputElement).value) || 0) })"
                />
              </label>
              <label class="block">
                <span class="label-cap mb-1 block">时长 (秒)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0.2"
                  :value="selectedClip.duration"
                  class="field mono h-7 w-full text-[11px]"
                  @change="updateClip(selectedClip.id, { duration: Math.max(0.2, Number(($event.target as HTMLInputElement).value) || 1) })"
                />
              </label>
            </div>

            <!-- 画面变换（与 WebAV 画布拖拽实时同步） -->
            <template v-if="selectedClip.kind === 'image' || selectedClip.kind === 'video'">
              <div class="flex items-center justify-between pt-1">
                <span class="label-cap">画面变换</span>
                <button
                  class="text-[10px] text-accent-hi hover:underline"
                  @click="fitSelectedClipToCanvas"
                >
                  铺满画布
                </button>
              </div>

              <div v-if="selectedClip.rect" class="grid grid-cols-2 gap-2">
                <label class="block">
                  <span class="mb-0.5 block text-[9.5px] text-ui-500">X</span>
                  <input
                    type="number"
                    :value="selectedClip.rect.x"
                    class="field mono h-6 w-full text-[10.5px]"
                    @change="updateClip(selectedClip.id, { rect: { ...selectedClip.rect!, x: Number(($event.target as HTMLInputElement).value) || 0 } })"
                  />
                </label>
                <label class="block">
                  <span class="mb-0.5 block text-[9.5px] text-ui-500">Y</span>
                  <input
                    type="number"
                    :value="selectedClip.rect.y"
                    class="field mono h-6 w-full text-[10.5px]"
                    @change="updateClip(selectedClip.id, { rect: { ...selectedClip.rect!, y: Number(($event.target as HTMLInputElement).value) || 0 } })"
                  />
                </label>
                <label class="block">
                  <span class="mb-0.5 block text-[9.5px] text-ui-500">宽 W</span>
                  <input
                    type="number"
                    :value="selectedClip.rect.w"
                    class="field mono h-6 w-full text-[10.5px]"
                    @change="updateClip(selectedClip.id, { rect: { ...selectedClip.rect!, w: Math.max(10, Number(($event.target as HTMLInputElement).value) || 100) } })"
                  />
                </label>
                <label class="block">
                  <span class="mb-0.5 block text-[9.5px] text-ui-500">高 H</span>
                  <input
                    type="number"
                    :value="selectedClip.rect.h"
                    class="field mono h-6 w-full text-[10.5px]"
                    @change="updateClip(selectedClip.id, { rect: { ...selectedClip.rect!, h: Math.max(10, Number(($event.target as HTMLInputElement).value) || 100) } })"
                  />
                </label>
              </div>

              <label class="block">
                <div class="mb-1 flex items-center justify-between">
                  <span class="label-cap">不透明度</span>
                  <span class="mono text-[10px] text-ui-300">{{ Math.round((selectedClip.opacity ?? 1) * 100) }}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  :value="selectedClip.opacity ?? 1"
                  class="w-full accent-[var(--color-accent)]"
                  @input="updateClip(selectedClip.id, { opacity: Number(($event.target as HTMLInputElement).value) })"
                />
              </label>

              <label v-if="selectedClip.kind === 'image'" class="block">
                <span class="label-cap mb-1 block">镜头动效（导出生效）</span>
                <select
                  :value="selectedClip.motion || 'none'"
                  class="field h-7 w-full text-[10.5px]"
                  @change="updateClip(selectedClip.id, { motion: ($event.target as HTMLSelectElement).value as MotionPreset })"
                >
                  <option value="none">无动效</option>
                  <option value="auto-alternate">慢推拉（奇偶交替）</option>
                  <option value="slow-push">慢推近</option>
                  <option value="slow-pull">慢拉远</option>
                </select>
              </label>
            </template>

            <!-- 音量 -->
            <label v-if="selectedClip.kind === 'audio' || selectedClip.kind === 'video'" class="block">
              <div class="mb-1 flex items-center justify-between">
                <span class="label-cap">音量</span>
                <span class="mono text-[10px] text-ui-300">{{ Math.round((selectedClip.volume ?? 1) * 100) }}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="2"
                step="0.05"
                :value="selectedClip.volume ?? 1"
                class="w-full accent-[var(--color-accent)]"
                @input="updateClip(selectedClip.id, { volume: Number(($event.target as HTMLInputElement).value) })"
              />
            </label>

            <!-- 字幕内容 -->
            <template v-if="selectedClip.kind === 'text'">
              <label class="block">
                <span class="label-cap mb-1 block">字幕文本</span>
                <textarea
                  :value="selectedClip.text"
                  rows="3"
                  class="field w-full resize-none py-1.5 text-[11px]"
                  @input="updateClip(selectedClip.id, { text: ($event.target as HTMLTextAreaElement).value })"
                />
              </label>
              <div class="grid grid-cols-2 gap-2">
                <label class="block">
                  <span class="label-cap mb-1 block">字号 (px)</span>
                  <input
                    type="number"
                    min="14"
                    max="120"
                    :value="selectedClip.fontSize || 48"
                    class="field mono h-7 w-full text-[11px]"
                    @change="updateClip(selectedClip.id, { fontSize: Number(($event.target as HTMLInputElement).value) || 48 })"
                  />
                </label>
                <label class="block">
                  <span class="label-cap mb-1 block">颜色</span>
                  <input
                    type="color"
                    :value="selectedClip.color || '#ffffff'"
                    class="field h-7 w-full cursor-pointer p-0.5"
                    @input="updateClip(selectedClip.id, { color: ($event.target as HTMLInputElement).value })"
                  />
                </label>
              </div>
            </template>
          </div>

          <div v-else class="flex flex-1 items-center justify-center p-4 text-center text-[11px] text-ui-500">
            在画布或时间轴中点击任意片段以编辑其位置、缩放、音量或字幕属性
          </div>
        </aside>
      </div>

      <!-- 底部多轨时间轴 -->
      <section class="flex h-[240px] shrink-0 flex-col border-t border-line bg-ui-900">
        <!-- 时间轴缩放栏 -->
        <div class="flex h-8 shrink-0 items-center justify-between border-b border-line px-3 text-[10px] text-ui-400">
          <span>多轨时间轴（共 {{ project.clips.length }} 个片段）</span>
          <div class="flex items-center gap-2">
            <span>缩放</span>
            <input
              v-model.number="pxPerSec"
              type="range"
              min="24"
              max="140"
              step="4"
              class="w-24 accent-[var(--color-accent)]"
            />
          </div>
        </div>

        <!-- 轨道主体 -->
        <div class="flex min-h-0 flex-1">
          <!-- 左侧轨头 -->
          <div class="flex w-[92px] shrink-0 flex-col border-r border-line bg-ui-950/70 text-[10px] text-ui-400">
            <div class="h-6 shrink-0 border-b border-line px-2 leading-6 text-ui-500">时间标尺</div>
            <div class="flex h-11 shrink-0 items-center gap-1.5 border-b border-line px-2">
              <Type :size="11" class="text-violet" />
              <span>字幕轨</span>
            </div>
            <div class="flex h-14 shrink-0 items-center gap-1.5 border-b border-line px-2">
              <Film :size="11" class="text-accent-hi" />
              <span>画面轨</span>
            </div>
            <div class="flex h-12 shrink-0 items-center gap-1.5 border-b border-line px-2">
              <Music :size="11" class="text-warn" />
              <span>音频轨</span>
            </div>
          </div>

          <!-- 右侧滚动轨道 -->
          <div class="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden bg-ui-950/40">
            <div class="relative h-full" :style="{ width: `${timelineWidth}px` }">
              <!-- 标尺 -->
              <div
                class="relative h-6 cursor-pointer select-none border-b border-line bg-ui-950/80"
                @mousedown="onRulerMouseDown"
              >
                <div
                  v-for="tick in rulerTicks"
                  :key="tick.sec"
                  class="absolute bottom-0 top-0 border-l border-line/80 pl-1 mono text-[9px] leading-6 text-ui-500"
                  :style="{ left: `${tick.left}px` }"
                >
                  {{ tick.label }}
                </div>
              </div>

              <!-- 字幕轨 -->
              <div class="relative h-11 border-b border-line/70">
                <div
                  v-for="clip in textClips"
                  :key="clip.id"
                  class="group absolute top-1.5 flex h-8 cursor-grab items-center overflow-hidden rounded-md border px-2 text-[10px] select-none"
                  :class="
                    selectedClipId === clip.id
                      ? 'border-violet bg-violet/30 text-white'
                      : 'border-violet/40 bg-violet/15 text-ui-200 hover:border-violet/70'
                  "
                  :style="{
                    left: `${clip.start * pxPerSec}px`,
                    width: `${Math.max(24, clip.duration * pxPerSec)}px`,
                  }"
                  @mousedown="startClipDrag(clip, 'move', $event)"
                >
                  <div
                    class="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/25"
                    @mousedown.stop="startClipDrag(clip, 'trim-left', $event)"
                  />
                  <span class="truncate">{{ clip.text || clip.name }}</span>
                  <div
                    class="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/25"
                    @mousedown.stop="startClipDrag(clip, 'trim-right', $event)"
                  />
                </div>
              </div>

              <!-- 画面轨（视频 / 图片） -->
              <div class="relative h-14 border-b border-line/70">
                <div
                  v-for="clip in visualClips"
                  :key="clip.id"
                  class="group absolute top-1.5 flex h-11 cursor-grab items-center gap-1.5 overflow-hidden rounded-md border px-1.5 text-[10px] select-none"
                  :class="
                    selectedClipId === clip.id
                      ? 'border-accent bg-accent/25 text-white'
                      : 'border-accent/40 bg-accent/15 text-ui-200 hover:border-accent/70'
                  "
                  :style="{
                    left: `${clip.start * pxPerSec}px`,
                    width: `${Math.max(28, clip.duration * pxPerSec)}px`,
                  }"
                  @mousedown="startClipDrag(clip, 'move', $event)"
                >
                  <div
                    class="absolute inset-y-0 left-0 z-10 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/30"
                    @mousedown.stop="startClipDrag(clip, 'trim-left', $event)"
                  />
                  <img
                    v-if="clip.kind === 'image' && clip.src"
                    :src="clip.src"
                    class="h-8 w-8 shrink-0 rounded object-cover"
                    draggable="false"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-[10px] font-medium">{{ clip.name }}</div>
                    <div class="mono text-[8.5px] text-ui-400">{{ clip.duration.toFixed(1) }}s</div>
                  </div>
                  <div
                    class="absolute inset-y-0 right-0 z-10 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/30"
                    @mousedown.stop="startClipDrag(clip, 'trim-right', $event)"
                  />
                </div>
              </div>

              <!-- 音频轨（wavesurfer.js 真实波形） -->
              <div class="relative h-12 border-b border-line/70">
                <div
                  v-for="clip in audioClips"
                  :key="clip.id"
                  class="group absolute top-1.5 flex h-9 cursor-grab items-center overflow-hidden rounded-md border px-1.5 text-[10px] select-none"
                  :class="
                    selectedClipId === clip.id
                      ? 'border-warn bg-warn/25 text-white'
                      : 'border-warn/40 bg-warn/10 text-ui-200 hover:border-warn/70'
                  "
                  :style="{
                    left: `${clip.start * pxPerSec}px`,
                    width: `${Math.max(28, clip.duration * pxPerSec)}px`,
                  }"
                  @mousedown="startClipDrag(clip, 'move', $event)"
                >
                  <div
                    class="absolute inset-y-0 left-0 z-10 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/30"
                    @mousedown.stop="startClipDrag(clip, 'trim-left', $event)"
                  />
                  <AudioWaveformStrip :src="clip.src" :height="28" class="absolute inset-0 opacity-85" />
                  <span class="relative z-[1] truncate rounded bg-black/50 px-1 text-[9px] text-white">
                    {{ clip.name }}
                  </span>
                  <div
                    class="absolute inset-y-0 right-0 z-10 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/30"
                    @mousedown.stop="startClipDrag(clip, 'trim-right', $event)"
                  />
                </div>
              </div>

              <!-- 播放指针线 -->
              <div
                class="pointer-events-none absolute bottom-0 top-0 z-20 w-[1.5px] bg-danger"
                :style="{ left: `${currentTime * pxPerSec}px` }"
              >
                <div class="absolute -left-[4px] top-0 size-2.5 rotate-45 rounded-[1px] bg-danger" />
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.webav-stage :deep(canvas) {
  width: 100% !important;
  height: 100% !important;
  display: block;
}
</style>
