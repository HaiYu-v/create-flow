<script lang="ts">
// 限制同时编译/渲染缩略图的并发数（最多 2 路），避免 26 张分镜同时入屏导致主线程卡顿
const MAX_THUMB_CONCURRENCY = 2
let activeThumbJobs = 0
const thumbWaitQueue: Array<() => void> = []

function acquireThumbSlot(): Promise<void> {
  if (activeThumbJobs < MAX_THUMB_CONCURRENCY) {
    activeThumbJobs += 1
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    thumbWaitQueue.push(() => {
      activeThumbJobs += 1
      resolve()
    })
  })
}

function releaseThumbSlot() {
  activeThumbJobs = Math.max(0, activeThumbJobs - 1)
  const next = thumbWaitQueue.shift()
  if (next) next()
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertTriangle, Code2, Maximize2, Play } from '@lucide/vue'
import { useSettingsStore } from '@/stores/useSettingsStore'
import {
  mountMotionCanvasPlayer,
  type CanvasAnimTrigger,
  type CanvasShotType,
  type CanvasSubtitleCue,
  type MotionCanvasHandle,
} from '@/utils/motionCanvasRuntime'

const props = defineProps<{
  shotId: string
  name: string
  shotType?: CanvasShotType
  htmlCode?: string
  subtitle?: string
  cues?: CanvasSubtitleCue[]
  triggers?: CanvasAnimTrigger[]
  code: string
  animated?: boolean
  durationSec?: number
  width: number
  height: number
  fps: number
  subtitleLeadMs?: number
  subtitleGapMs?: number
  background?: string | null
}>()

const emit = defineEmits<{
  (e: 'open-preview'): void
  (e: 'open-code'): void
}>()

const settings = useSettingsStore()
const rootRef = ref<HTMLElement | null>(null)
const stageRef = ref<HTMLElement | null>(null)
const inView = ref(false)
const loading = ref(true)
const errorMsg = ref('')
const hovering = ref(false)
const durationSec = ref(0)
const posterDataUrl = ref('')
const boxWidth = ref(184)

const isHtmlShot = computed(() => props.shotType === 'html')
const htmlSrcdoc = computed(() => {
  if (!isHtmlShot.value) return ''
  const raw = (props.htmlCode ?? props.code ?? '').trim()
  if (!raw) return ''
  const baseTag = `<base href="${settings.normalizedUrl}/" />`
  if (/^\s*(?:<!doctype|<html[\s>])/i.test(raw)) {
    return raw.includes('<head>') ? raw.replace('<head>', `<head>${baseTag}`) : `${baseTag}${raw}`
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${baseTag}<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#05070c;}</style></head><body>${raw}</body></html>`
})
const htmlIframeStyle = computed(() => {
  const scale = boxWidth.value / Math.max(1, props.width)
  return {
    width: `${props.width}px`,
    height: `${props.height}px`,
    transform: `scale(${scale})`,
    transformOrigin: 'top left',
  }
})

let handle: MotionCanvasHandle | null = null
let mountToken = 0
let rebuildTimer: ReturnType<typeof setTimeout> | null = null
let snapshotTimer: ReturnType<typeof setTimeout> | null = null
let io: IntersectionObserver | null = null
let posterFrame = 0

const aspectStyle = computed(() => ({
  aspectRatio: `${Math.max(1, props.width)} / ${Math.max(1, props.height)}`,
}))

function destroyHandle() {
  if (snapshotTimer) {
    clearTimeout(snapshotTimer)
    snapshotTimer = null
  }
  if (handle) {
    handle.destroy()
    handle = null
  }
}

function captureStaticPosterAndRelease(token: number) {
  if (snapshotTimer) clearTimeout(snapshotTimer)
  snapshotTimer = setTimeout(() => {
    snapshotTimer = null
    if (token !== mountToken || hovering.value || !handle) return
    const el = stageRef.value
    const canvas = el?.querySelector('canvas')
    if (canvas && canvas.width > 0 && canvas.height > 0) {
      try {
        const url = canvas.toDataURL('image/webp', 0.85)
        if (url && url.length > 64) {
          posterDataUrl.value = url
          // 捕获高清静帧后立即释放后台 Player/Stage，显著降低空闲内存与 CPU 占用
          destroyHandle()
        }
      } catch {
        /* 跨域或画布被污染时保留实时画布 */
      }
    }
  }, 160)
}

async function buildPreview(forHoverPlay = false) {
  const token = ++mountToken
  destroyHandle()
  errorMsg.value = ''

  if (isHtmlShot.value) {
    durationSec.value = props.durationSec && props.durationSec > 0 ? Number(props.durationSec.toFixed(1)) : 0
    loading.value = false
    return
  }
  if (!inView.value) {
    loading.value = false
    return
  }
  if (!props.code.trim()) {
    posterDataUrl.value = ''
    loading.value = false
    return
  }
  // 已有静帧快照且非悬停播放时，直接复用静帧无需重复编译
  if (!forHoverPlay && posterDataUrl.value) {
    loading.value = false
    return
  }
  const el = stageRef.value
  if (!el) return

  if (!posterDataUrl.value) loading.value = true
  await acquireThumbSlot()
  if (token !== mountToken || !inView.value) {
    releaseThumbSlot()
    if (token === mountToken) loading.value = false
    return
  }

  try {
    let initializedPoster = false
    const nextHandle = await mountMotionCanvasPlayer({
      apiBaseUrl: settings.normalizedUrl,
      container: el,
      scenes: [
        {
          id: props.shotId,
          name: props.name,
          subtitle: props.subtitle,
          cues: props.cues,
          triggers: props.triggers,
          code: props.code,
          animated: props.animated,
          durationSec: props.durationSec,
        },
      ],
      width: props.width,
      height: props.height,
      fps: props.fps,
      subtitleLeadMs: props.subtitleLeadMs,
      subtitleGapMs: props.subtitleGapMs,
      background: props.background,
      resolutionScale: 0.4,
      autoplay: forHoverPlay && props.animated !== false,
      loop: true,
      onDuration: (dur) => {
        if (token !== mountToken) return
        const resolvedSec =
          props.durationSec && props.durationSec > 0
            ? Number(props.durationSec.toFixed(1))
            : Number((dur / Math.max(1, props.fps)).toFixed(1))
        durationSec.value = resolvedSec
        posterFrame =
          props.animated === false ? 0 : Math.min(dur, Math.max(0, Math.floor(dur * 0.6)))
        if (!initializedPoster && !hovering.value && handle) {
          initializedPoster = true
          handle.seek(posterFrame)
          captureStaticPosterAndRelease(token)
        }
      },
      onError: (msg) => {
        if (token === mountToken) {
          errorMsg.value = msg
        }
      },
    })
    if (token !== mountToken) {
      nextHandle.destroy()
      return
    }
    handle = nextHandle
    if (hovering.value && props.animated !== false) {
      handle.seek(0)
      handle.play()
    } else if (!initializedPoster) {
      initializedPoster = true
      if (posterFrame > 0) handle.seek(posterFrame)
      captureStaticPosterAndRelease(token)
    }
  } catch (err) {
    if (token === mountToken) {
      errorMsg.value = err instanceof Error ? err.message : String(err)
    }
  } finally {
    releaseThumbSlot()
    if (token === mountToken) {
      loading.value = false
    }
  }
}

function scheduleRebuild() {
  posterDataUrl.value = ''
  if (rebuildTimer) clearTimeout(rebuildTimer)
  rebuildTimer = setTimeout(() => {
    void buildPreview(false)
  }, 180)
}

function onMouseEnter() {
  hovering.value = true
  if (props.animated === false) return
  if (handle) {
    handle.seek(0)
    handle.play()
  } else if (props.code.trim()) {
    void buildPreview(true)
  }
}

function onMouseLeave() {
  hovering.value = false
  if (props.animated === false) return
  if (handle) {
    handle.pause()
    if (posterDataUrl.value) {
      destroyHandle()
    } else {
      handle.seek(posterFrame)
      captureStaticPosterAndRelease(mountToken)
    }
  }
}

onMounted(() => {
  const el = rootRef.value
  if (el) {
    boxWidth.value = el.clientWidth || 184
  }
  if (el && typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting)
        if (visible === inView.value) return
        inView.value = visible
        if (visible) {
          void buildPreview()
        } else {
          mountToken += 1
          destroyHandle()
        }
      },
      { rootMargin: '240px 0px' },
    )
    io.observe(el)
  } else {
    inView.value = true
    void buildPreview()
  }
})

watch(
  () => [props.shotType, props.htmlCode, props.code, props.subtitle, props.animated, props.durationSec, props.width, props.height, props.fps, props.subtitleLeadMs, props.subtitleGapMs, props.background] as const,
  () => {
    if (inView.value) scheduleRebuild()
  },
)

onBeforeUnmount(() => {
  mountToken += 1
  if (rebuildTimer) clearTimeout(rebuildTimer)
  if (io) {
    io.disconnect()
    io = null
  }
  destroyHandle()
})
</script>

<template>
  <div
    ref="rootRef"
    class="group/thumb relative w-full cursor-pointer overflow-hidden rounded-md bg-[#05070c]"
    :style="aspectStyle"
    title="悬浮播放动画 · 点击放大预览"
    @mouseenter="onMouseEnter"
    @mouseleave="onMouseLeave"
    @click.stop="emit('open-preview')"
  >
    <!-- HTML 分镜实时缩略 iframe -->
    <iframe
      v-if="isHtmlShot && htmlSrcdoc"
      :srcdoc="htmlSrcdoc"
      sandbox="allow-scripts allow-same-origin"
      class="pointer-events-none absolute left-0 top-0 border-0"
      :style="htmlIframeStyle"
    />

    <!-- 静态首帧快照（释放后台播放器后零开销展示） -->
    <img
      v-else-if="posterDataUrl"
      :src="posterDataUrl"
      alt=""
      class="pointer-events-none absolute inset-0 h-full w-full object-contain"
    />

    <!-- Motion Canvas 实时渲染画布（仅在首次出帧或悬停播放时挂载） -->
    <div v-show="!isHtmlShot" ref="stageRef" class="relative z-[1] h-full w-full" />

    <!-- 尚未生成画面代码时的占位提示 -->
    <div
      v-if="!isHtmlShot && !props.code.trim() && !loading && !errorMsg"
      class="pointer-events-none absolute inset-0 flex items-center justify-center text-[9.5px] text-ui-500"
    >
      待生成画面
    </div>

    <!-- 加载态 -->
    <div
      v-if="loading && !errorMsg"
      class="pointer-events-none absolute inset-0 flex items-center justify-center bg-ui-950/60"
    >
      <a-spin size="small" />
    </div>

    <!-- 编译或运行错误提示 -->
    <div
      v-if="errorMsg"
      class="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-red-950/85 p-2 text-center text-[9.5px] text-red-200"
      :title="errorMsg"
    >
      <span class="flex items-center justify-center text-red-400">
        <AlertTriangle :size="14" />
      </span>
      <span class="line-clamp-2 break-all">{{ errorMsg }}</span>
    </div>

    <!-- 左下角模式与时长标签 -->
    <span
      v-if="(durationSec > 0 || props.animated === false) && !errorMsg"
      class="mono pointer-events-none absolute bottom-1 left-1 rounded px-1 py-[1px] text-[8.5px]"
      :class="props.animated === false ? 'bg-black/70 text-ui-300' : 'bg-sky-950/80 text-sky-300'"
    >
      {{ props.animated === false ? '静态' : '动画' }}<template v-if="durationSec > 0"> · {{ durationSec }}s</template>
    </span>

    <!-- 右上角悬浮快捷按钮（修改代码 / 放大） -->
    <div
      class="absolute right-1 top-1 flex items-center gap-1 opacity-0 transition group-hover/thumb:opacity-100"
    >
      <button
        type="button"
        class="flex size-5 items-center justify-center rounded bg-black/70 text-ui-100 transition hover:bg-sky-500/80"
        title="修改此分镜代码"
        @mousedown.stop
        @click.stop="emit('open-code')"
      >
        <Code2 :size="10.5" />
      </button>
      <button
        type="button"
        class="flex size-5 items-center justify-center rounded bg-black/70 text-ui-100 transition hover:bg-sky-500/80"
        title="全屏放大预览"
        @mousedown.stop
        @click.stop="emit('open-preview')"
      >
        <Maximize2 :size="10" />
      </button>
    </div>

    <!-- 未悬浮时的微小播放角标（仅动画帧显示） -->
    <span
      v-if="props.animated !== false && !hovering && !loading && !errorMsg"
      class="pointer-events-none absolute bottom-1 right-1 flex size-4 items-center justify-center rounded-full bg-black/55 text-white/80"
    >
      <Play :size="8.5" />
    </span>
  </div>
</template>
