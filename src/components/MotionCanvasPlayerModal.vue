<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  Code2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Volume2,
  VolumeX,
  X,
} from '@lucide/vue'
import { useSettingsStore } from '@/stores/useSettingsStore'
import {
  buildEffectiveShotCode,
  isShotRenderable,
  mountMotionCanvasPlayer,
  resolveShotDurationSec,
  resolveShotLineDurations,
  resolveShotTimeline,
  type CanvasShotItem,
  type MotionCanvasHandle,
} from '@/utils/motionCanvasRuntime'

const props = defineProps<{
  open: boolean
  mode: 'single' | 'all'
  scenes: CanvasShotItem[]
  activeIndex?: number
  width: number
  height: number
  fps: number
  subtitleLeadMs?: number
  subtitleGapMs?: number
  background?: string | null
  bgmUrl?: string
  masterVolume?: number
  bgmVolume?: number
  sfxVolume?: number
  initialShowCode?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (
    e: 'save-shot',
    payload: { id: string; name: string; subtitle: string; desc: string; code: string },
  ): void
}>()

const settings = useSettingsStore()

const stageRef = ref<HTMLElement | null>(null)
const showCode = ref(Boolean(props.initialShowCode))
const loading = ref(false)
const errorMsg = ref('')
const paused = ref(false)
const muted = ref(false)
const currentFrame = ref(0)
const totalFrames = ref(1)
const sceneStarts = ref<number[]>([0])

let handle: MotionCanvasHandle | null = null
let bgmEl: HTMLAudioElement | null = null
let voiceEl: HTMLAudioElement | null = null
let sfxEl: HTMLAudioElement | null = null
let currentVoiceSrc = ''
let currentSfxKey = ''
let timelineReady = false

function resolveAudioSrc(raw?: string): string {
  const s = (raw ?? '').trim()
  if (!s) return ''
  return s.startsWith('/api/') ? `${settings.normalizedUrl}${s}` : s
}

const playbackShots = computed<CanvasShotItem[]>(() => {
  if (props.mode === 'single') {
    return activeShot.value ? [activeShot.value] : []
  }
  return props.scenes
})

function stopAllAudio() {
  for (const el of [bgmEl, voiceEl, sfxEl]) {
    if (el) {
      try {
        el.pause()
        el.removeAttribute('src')
        el.load()
      } catch {
        /* ignore */
      }
    }
  }
  bgmEl = null
  voiceEl = null
  sfxEl = null
  currentVoiceSrc = ''
  currentSfxKey = ''
}

function getMasterVol(): number {
  const n = props.masterVolume
  const uiVal = typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(2, n)) : 1
  // 以原 150% 音量作为 100% 基准
  return uiVal * 1.5
}

function initBgmAudio() {
  const src = resolveAudioSrc(props.bgmUrl)
  if (!src) return
  const el = new Audio(src)
  el.loop = true
  el.volume = Math.max(0, Math.min(1, (props.bgmVolume ?? 0.22) * getMasterVol()))
  el.muted = muted.value
  bgmEl = el
}

function syncAudioWithTimeline(frame: number, forceSeek = false) {
  if (!timelineReady) return
  const fpsVal = Math.max(1, props.fps)
  const isPlaying = !paused.value
  const masterVol = getMasterVol()

  // 1. BGM 同步
  if (bgmEl) {
    bgmEl.muted = muted.value
    bgmEl.volume = Math.max(0, Math.min(1, (props.bgmVolume ?? 0.22) * masterVol))
    if (isPlaying) {
      if (forceSeek && Number.isFinite(bgmEl.duration) && bgmEl.duration > 0) {
        bgmEl.currentTime = (frame / fpsVal) % bgmEl.duration
      }
      if (bgmEl.paused) void bgmEl.play().catch(() => {})
    } else if (!bgmEl.paused) {
      bgmEl.pause()
    }
  }

  // 2. 当前分镜双轨音频同步（轨道 1：字幕/语音含留白静音；轨道 2：按精确触发时刻播音效）
  const idx = activeSceneIdx.value
  const shot = playbackShots.value[idx]
  const shotStartFrame = sceneStarts.value[idx] ?? 0
  const shotOffsetSec = Math.max(0, (frame - shotStartFrame) / fpsVal)
  const defaultGapSec = Math.max(0, (props.subtitleGapMs ?? 200) / 1000)
  const defaultLeadSec = Math.max(0, (props.subtitleLeadMs ?? 0) / 1000)
  const tl = shot ? resolveShotTimeline(shot, defaultGapSec, defaultLeadSec) : null

  let voiceSrc = ''
  let voiceKey = ''
  let voiceLocalOffset = shotOffsetSec
  if (tl && tl.cues.some((c) => Boolean(c.audioUrl))) {
    const activeCue = tl.cues.find((c) => shotOffsetSec >= c.startSec && shotOffsetSec < c.endSec)
    if (activeCue?.audioUrl) {
      voiceSrc = resolveAudioSrc(activeCue.audioUrl)
      voiceKey = `${idx}:${activeCue.id}:${voiceSrc}`
      voiceLocalOffset = Math.max(0, shotOffsetSec - activeCue.startSec)
    }
  } else {
    voiceSrc = resolveAudioSrc(shot?.audio)
    voiceKey = voiceSrc ? `${idx}:${voiceSrc}` : ''
    voiceLocalOffset = shotOffsetSec
  }

  if (!voiceSrc) {
    if (voiceEl && !voiceEl.paused) voiceEl.pause()
    currentVoiceSrc = ''
  } else {
    if (currentVoiceSrc !== voiceKey || !voiceEl) {
      if (voiceEl) {
        try {
          voiceEl.pause()
        } catch {
          /* ignore */
        }
      }
      voiceEl = new Audio(voiceSrc)
      voiceEl.muted = muted.value
      voiceEl.volume = Math.max(0, Math.min(1, masterVol))
      currentVoiceSrc = voiceKey
      try {
        voiceEl.currentTime = voiceLocalOffset
      } catch {
        /* ignore */
      }
    } else if (forceSeek || Math.abs(voiceEl.currentTime - voiceLocalOffset) > 0.45) {
      if (!Number.isFinite(voiceEl.duration) || voiceLocalOffset < voiceEl.duration) {
        try {
          voiceEl.currentTime = voiceLocalOffset
        } catch {
          /* ignore */
        }
      }
    }
    voiceEl.muted = muted.value
    if (isPlaying) {
      const withinDur = !Number.isFinite(voiceEl.duration) || voiceLocalOffset < voiceEl.duration - 0.05
      if (withinDur && voiceEl.paused) void voiceEl.play().catch(() => {})
    } else if (!voiceEl.paused) {
      voiceEl.pause()
    }
  }

  // 轨道 2 触发点音效优先（精确匹配当前时刻的 trigger.sfx），否则兜底分镜级 shot.sfx
  const masterSfxVol =
    typeof props.sfxVolume === 'number' && Number.isFinite(props.sfxVolume)
      ? Math.max(0, Math.min(1, props.sfxVolume))
      : undefined
  let activeSfxSrc = ''
  let activeSfxKey = ''
  let activeSfxVol = masterSfxVol ?? (shot?.sfxVolume ?? 0.6)
  let activeSfxOffset = shotOffsetSec
  if (tl && Array.isArray(shot?.triggers) && shot.triggers.length > 0) {
    for (const tr of shot.triggers) {
      if (!tr.sfx?.trim()) continue
      const tStart = tl.triggerTimes[tr.id] ?? 0
      const rel = shotOffsetSec - tStart
      if (rel >= 0 && rel < 0.6) {
        activeSfxSrc = resolveAudioSrc(tr.sfx)
        activeSfxKey = `${idx}:tr:${tr.id}:${activeSfxSrc}`
        activeSfxVol = masterSfxVol ?? (tr.sfxVolume ?? 0.6)
        activeSfxOffset = rel
        break
      }
    }
  }
  if (!activeSfxSrc && shot?.sfx) {
    activeSfxSrc = resolveAudioSrc(shot.sfx)
    activeSfxKey = `${idx}:${activeSfxSrc}`
    activeSfxVol = masterSfxVol ?? (shot.sfxVolume ?? 0.6)
    activeSfxOffset = shotOffsetSec
  }

  if (!activeSfxSrc) {
    if (sfxEl && !sfxEl.paused && forceSeek) sfxEl.pause()
    if (!shot?.sfx && (!shot?.triggers || shot.triggers.length === 0)) currentSfxKey = ''
  } else {
    if (currentSfxKey !== activeSfxKey || !sfxEl) {
      if (sfxEl) {
        try {
          sfxEl.pause()
        } catch {
          /* ignore */
        }
      }
      sfxEl = new Audio(activeSfxSrc)
      sfxEl.muted = muted.value
      sfxEl.volume = Math.max(0, Math.min(1, activeSfxVol * masterVol))
      currentSfxKey = activeSfxKey
      if (activeSfxOffset < 0.5 && isPlaying) {
        void sfxEl.play().catch(() => {})
      }
    } else {
      sfxEl.muted = muted.value
      if (!isPlaying && !sfxEl.paused) {
        sfxEl.pause()
      } else if (isPlaying && forceSeek && activeSfxOffset < 0.5) {
        try {
          sfxEl.currentTime = activeSfxOffset
        } catch {
          /* ignore */
        }
        void sfxEl.play().catch(() => {})
      }
    }
  }
}

function toggleMute() {
  muted.value = !muted.value
  syncAudioWithTimeline(currentFrame.value, false)
}

// Single-shot edit draft
const activeShot = computed(() => {
  if (props.mode !== 'single') return null
  return props.scenes[props.activeIndex ?? 0] ?? props.scenes[0] ?? null
})

const draftName = ref('')
const draftSubtitle = ref('')
const draftDesc = ref('')
const draftCode = ref('')

// 当前播放帧所在的分镜索引（全片模式用于高亮当前帧）
const activeSceneIdx = computed(() => {
  const starts = sceneStarts.value
  if (starts.length <= 1) return 0
  let cur = 0
  for (let i = 0; i < starts.length; i += 1) {
    if (currentFrame.value >= starts[i]) cur = i
    else break
  }
  return cur
})

const currentPlaybackShot = computed<CanvasShotItem | null>(
  () => playbackShots.value[activeSceneIdx.value] ?? null,
)
const activeHtmlSrcdoc = computed(() => {
  const shot = currentPlaybackShot.value
  if (!shot || shot.shotType !== 'html') return ''
  const raw = (
    props.mode === 'single' ? draftCode.value || shot.htmlCode || shot.code : shot.htmlCode || shot.code
  ).trim()
  if (!raw) return ''
  const baseTag = `<base href="${settings.normalizedUrl}/" />`
  if (/^\s*(?:<!doctype|<html[\s>])/i.test(raw)) {
    return raw.includes('<head>') ? raw.replace('<head>', `<head>${baseTag}`) : `${baseTag}${raw}`
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${baseTag}<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#05070c;}</style></head><body>${raw}</body></html>`
})

let mountToken = 0

function destroyPlayer() {
  mountToken += 1
  timelineReady = false
  stopAllAudio()
  currentFrame.value = 0
  sceneStarts.value = [0]
  if (handle) {
    handle.destroy()
    handle = null
  }
}

function formatTime(frame: number): string {
  const sec = frame / Math.max(1, props.fps)
  const m = Math.floor(sec / 60)
  const rem = (sec % 60).toFixed(1).padStart(4, '0')
  return `${m}:${rem}`
}

async function mountPlayer(overrideSingleCode?: string) {
  destroyPlayer()
  const token = ++mountToken
  errorMsg.value = ''
  if (!props.open) return
  await nextTick()
  if (token !== mountToken || !props.open) return
  const el = stageRef.value
  if (!el) return

  const targetScenes =
    props.mode === 'single' && activeShot.value
      ? [
          {
            id: activeShot.value.id,
            name: draftName.value.trim() || activeShot.value.name,
            subtitle: draftSubtitle.value,
            code:
              (activeShot.value.shotType ?? 'canvas') === 'canvas'
                ? overrideSingleCode ?? draftCode.value ?? activeShot.value.code
                : buildEffectiveShotCode(
                    {
                      ...activeShot.value,
                      htmlCode:
                        activeShot.value.shotType === 'html'
                          ? overrideSingleCode ?? draftCode.value ?? activeShot.value.htmlCode
                          : activeShot.value.htmlCode,
                    },
                    props.width,
                    props.height,
                    resolveShotDurationSec({ ...activeShot.value, subtitle: draftSubtitle.value }) || 4,
                  ),
            animated: activeShot.value.animated,
            durationSec: resolveShotDurationSec({
              ...activeShot.value,
              subtitle: draftSubtitle.value,
            }),
            lineDurations: resolveShotLineDurations(activeShot.value),
            cues: activeShot.value.cues,
            triggers: activeShot.value.triggers,
          },
        ]
      : props.scenes
          .filter((s) => isShotRenderable(s))
          .map((s) => ({
            id: s.id,
            name: s.name,
            subtitle: s.subtitle,
            code:
              (s.shotType ?? 'canvas') === 'canvas'
                ? s.code
                : buildEffectiveShotCode(s, props.width, props.height, resolveShotDurationSec(s) || 4),
            animated: s.shotType === 'image' ? (s.imageEffect ?? 'none') !== 'none' : s.animated,
            durationSec: resolveShotDurationSec(s),
            lineDurations: resolveShotLineDurations(s),
            cues: s.cues,
            triggers: s.triggers,
          }))

  loading.value = true
  try {
    const nextHandle = await mountMotionCanvasPlayer({
      apiBaseUrl: settings.normalizedUrl,
      container: el,
      scenes: targetScenes,
      width: props.width,
      height: props.height,
      fps: props.fps,
      subtitleLeadMs: props.subtitleLeadMs,
      subtitleGapMs: props.subtitleGapMs,
      background: props.background,
      autoplay: true,
      loop: true,
      onFrame: (f) => {
        if (token !== mountToken) return
        const jumpedBack = f < currentFrame.value - 2
        currentFrame.value = f
        syncAudioWithTimeline(f, jumpedBack)
      },
      onDuration: (dur, starts) => {
        if (token !== mountToken) return
        totalFrames.value = dur
        sceneStarts.value = starts
      },
      onState: (st) => {
        if (token !== mountToken) return
        paused.value = st.paused
        syncAudioWithTimeline(currentFrame.value, false)
      },
      onError: (msg) => {
        if (token !== mountToken) return
        errorMsg.value = msg
      },
    })
    if (token !== mountToken) {
      nextHandle.destroy()
      return
    }
    handle = nextHandle
    timelineReady = true
    initBgmAudio()
    syncAudioWithTimeline(currentFrame.value, true)
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

watch(
  () => [props.open, props.mode, props.activeIndex, props.initialShowCode] as const,
  ([isOpen]) => {
    if (!isOpen) {
      destroyPlayer()
      return
    }
    showCode.value = props.mode === 'single' ? Boolean(props.initialShowCode) : false
    if (props.mode === 'single' && activeShot.value) {
      draftName.value = activeShot.value.name
      draftSubtitle.value = activeShot.value.subtitle ?? ''
      draftDesc.value = activeShot.value.desc
      draftCode.value =
        activeShot.value.shotType === 'html'
          ? (activeShot.value.htmlCode ?? activeShot.value.code)
          : activeShot.value.code
    }
    void mountPlayer()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  destroyPlayer()
})

function togglePlay() {
  handle?.togglePlayback()
}

function replay() {
  handle?.seek(0)
  handle?.play()
  syncAudioWithTimeline(0, true)
}

function onScrub(ev: Event) {
  const val = Number((ev.target as HTMLInputElement).value)
  if (Number.isFinite(val)) {
    handle?.seek(val)
    syncAudioWithTimeline(val, true)
  }
}

function jumpToScene(idx: number) {
  handle?.seekToScene(idx)
  handle?.play()
  const targetFrame = sceneStarts.value[idx] ?? 0
  syncAudioWithTimeline(targetFrame, true)
}

function applyAndSave() {
  if (!activeShot.value) return
  emit('save-shot', {
    id: activeShot.value.id,
    name: draftName.value.trim() || activeShot.value.name,
    subtitle: draftSubtitle.value,
    desc: draftDesc.value.trim(),
    code: draftCode.value,
  })
  void mountPlayer(draftCode.value)
}

function onCodeKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    applyAndSave()
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[10000] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      @mousedown.stop
      @click.self="emit('close')"
    >
      <div
        class="flex h-[84vh] w-[92vw] max-w-[1360px] flex-col overflow-hidden rounded-xl bg-ui-950 shadow-float"
      >
        <!-- 顶部标题栏 -->
        <div class="flex shrink-0 items-center justify-between gap-2 bg-ui-900/90 px-4 py-2.5">
          <div class="flex min-w-0 items-center gap-2">
            <span class="rounded bg-sky-500/18 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
              Motion Canvas
            </span>
            <span class="truncate text-[13px] font-semibold text-ui-100">
              {{
                mode === 'single' && activeShot
                  ? `单分镜预览 · ${draftName || activeShot.name}`
                  : `全片连续预览（共 ${scenes.length} 个分镜）`
              }}
            </span>
            <span class="mono text-[10.5px] text-ui-500">
              {{ width }}×{{ height }} · {{ fps }}fps
            </span>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <button
              v-if="mode === 'single'"
              type="button"
              class="btn h-7 gap-1 px-2.5 text-[11px]"
              :class="showCode ? 'bg-accent/20 text-accent-hi' : ''"
              @click="showCode = !showCode"
            >
              <span class="flex items-center justify-center"><Code2 :size="12" /></span>
              <span>{{ showCode ? '隐藏代码' : '编辑代码' }}</span>
            </button>
            <button
              type="button"
              class="flex size-7 items-center justify-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              title="关闭"
              @click="emit('close')"
            >
              <X :size="15" />
            </button>
          </div>
        </div>

        <!-- 主内容区：左侧画布预览 + 右侧可选代码编辑 -->
        <div class="flex min-h-0 flex-1 overflow-hidden">
          <!-- 左侧：画布与播放控制 -->
          <div class="flex min-w-0 flex-1 flex-col bg-[#05070c]">
            <div class="relative flex min-h-0 flex-1 items-center justify-center p-3">
              <div ref="stageRef" class="flex h-full w-full items-center justify-center" />
              <!-- HTML 分镜实时预览叠层 -->
              <div
                v-if="activeHtmlSrcdoc"
                class="pointer-events-none absolute inset-3 flex items-center justify-center"
              >
                <iframe
                  :srcdoc="activeHtmlSrcdoc"
                  sandbox="allow-scripts allow-same-origin"
                  class="max-h-full max-w-full rounded border-0 bg-[#05070c]"
                  :style="{ aspectRatio: `${width} / ${height}`, width: width >= height ? '100%' : 'auto', height: height > width ? '100%' : 'auto' }"
                />
              </div>

              <div
                v-if="loading"
                class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/50"
              >
                <a-spin tip="正在编译 Motion Canvas 场景…" />
              </div>

              <div
                v-if="errorMsg"
                class="absolute inset-4 overflow-auto rounded-lg bg-red-950/90 p-4 font-mono text-[11.5px] text-red-200"
              >
                <div class="mb-1 font-sans text-[12px] font-semibold text-red-300">
                  场景编译或运行出错
                </div>
                <pre class="m-0 whitespace-pre-wrap break-words">{{ errorMsg }}</pre>
              </div>
            </div>

            <!-- 底部播放控制条 -->
            <div class="flex shrink-0 flex-col gap-2 bg-ui-900/90 px-4 py-2.5">
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="btn h-7 gap-1 px-2.5 text-[11px]"
                  @click="togglePlay"
                >
                  <span class="flex items-center justify-center">
                    <Play v-if="paused" :size="12" />
                    <Pause v-else :size="12" />
                  </span>
                  <span>{{ paused ? '播放' : '暂停' }}</span>
                </button>
                <button
                  type="button"
                  class="flex size-7 items-center justify-center rounded-lg bg-[var(--overlay-soft)] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="重播"
                  @click="replay"
                >
                  <RotateCcw :size="12" />
                </button>
                <button
                  type="button"
                  class="flex size-7 items-center justify-center rounded-lg bg-[var(--overlay-soft)] transition hover:bg-[var(--overlay-hover)]"
                  :class="muted ? 'text-danger' : 'text-ui-300 hover:text-ui-100'"
                  :title="muted ? '取消静音' : '静音'"
                  @click="toggleMute"
                >
                  <VolumeX v-if="muted" :size="13" />
                  <Volume2 v-else :size="13" />
                </button>
                <input
                  type="range"
                  min="0"
                  :max="totalFrames"
                  :value="currentFrame"
                  class="flex-1 cursor-pointer accent-sky-400"
                  @input="onScrub"
                />
                <span class="mono min-w-[92px] text-right text-[11px] text-ui-400">
                  {{ formatTime(currentFrame) }} / {{ formatTime(totalFrames) }}
                </span>
              </div>

              <!-- 全片模式下的分镜快速跳转条（跟随当前分镜自动高亮） -->
              <div v-if="mode === 'all' && scenes.length > 1" class="flex flex-wrap items-center gap-1.5">
                <button
                  v-for="(sc, idx) in scenes"
                  :key="sc.id"
                  type="button"
                  class="rounded-full px-2.5 py-0.5 text-[10.5px] transition"
                  :class="
                    idx === activeSceneIdx
                      ? 'bg-sky-500/35 font-medium text-sky-100'
                      : 'bg-sky-500/12 text-sky-300 hover:bg-sky-500/22'
                  "
                  @click="jumpToScene(idx)"
                >
                  {{ idx + 1 }}. {{ sc.name }}
                </button>
              </div>
            </div>
          </div>

          <!-- 右侧：单分镜属性与 Motion Canvas TSX 代码编辑器 -->
          <div
            v-if="mode === 'single' && showCode && activeShot"
            class="flex w-[44%] min-w-[360px] shrink-0 flex-col gap-2 bg-ui-925 p-3"
          >
            <div class="grid grid-cols-[140px_minmax(0,1fr)] gap-2">
              <input
                v-model="draftName"
                class="field h-[28px] px-2 text-[11px]"
                placeholder="分镜名称"
              />
              <input
                v-model="draftDesc"
                class="field h-[28px] px-2 text-[11px]"
                placeholder="分镜创意说明"
              />
            </div>
            <input
              v-model="draftSubtitle"
              class="field h-[28px] w-full px-2 text-[11px]"
              placeholder="本分镜字幕（每行一条，画布底部逐行显示）"
            />

            <textarea
              v-model="draftCode"
              spellcheck="false"
              class="field mono min-h-0 flex-1 resize-none rounded-lg p-2.5 text-[11px] leading-relaxed text-ui-100"
              placeholder="输入 Motion Canvas 2D TSX 场景代码…"
              @keydown="onCodeKeydown"
            />

            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px] text-ui-500">支持 TSX/JSX（Ctrl+S 保存并刷新预览）</span>
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="btn h-7 gap-1 px-2.5 text-[11px]"
                  :disabled="loading"
                  @click="mountPlayer(draftCode)"
                >
                  <span class="flex items-center justify-center"><RefreshCw :size="11.5" /></span>
                  <span>仅预览</span>
                </button>
                <button
                  type="button"
                  class="btn-primary flex h-7 items-center gap-1 rounded-lg px-3 text-[11px] font-medium"
                  :disabled="loading"
                  @click="applyAndSave"
                >
                  <span class="flex items-center justify-center"><Save :size="11.5" /></span>
                  <span>保存并预览</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
