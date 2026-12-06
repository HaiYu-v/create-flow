<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertTriangle, Code2, Maximize2, Play } from '@lucide/vue'
import { useSettingsStore } from '@/stores/useSettingsStore'
import {
  mountMotionCanvasPlayer,
  type CanvasAnimTrigger,
  type CanvasSubtitleCue,
  type MotionCanvasHandle,
} from '@/utils/motionCanvasRuntime'

const props = defineProps<{
  shotId: string
  name: string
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

let handle: MotionCanvasHandle | null = null
let mountToken = 0
let rebuildTimer: ReturnType<typeof setTimeout> | null = null
let io: IntersectionObserver | null = null
let posterFrame = 0

const aspectStyle = computed(() => ({
  aspectRatio: `${Math.max(1, props.width)} / ${Math.max(1, props.height)}`,
}))

function destroyHandle() {
  if (handle) {
    handle.destroy()
    handle = null
  }
}

async function buildPreview() {
  const token = ++mountToken
  destroyHandle()
  errorMsg.value = ''

  if (!inView.value) {
    loading.value = false
    return
  }
  if (!props.code.trim()) {
    loading.value = false
    return
  }
  const el = stageRef.value
  if (!el) return

  loading.value = true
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
      autoplay: false,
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
    if (!initializedPoster && !hovering.value && posterFrame > 0) {
      initializedPoster = true
      handle.seek(posterFrame)
    }
  } catch (err) {
    if (token === mountToken) {
      errorMsg.value = err instanceof Error ? err.message : String(err)
    }
  } finally {
    if (token === mountToken) {
      loading.value = false
    }
  }
}

function scheduleRebuild() {
  if (rebuildTimer) clearTimeout(rebuildTimer)
  rebuildTimer = setTimeout(() => {
    void buildPreview()
  }, 180)
}

function onMouseEnter() {
  hovering.value = true
  if (handle && props.animated !== false) {
    handle.seek(0)
    handle.play()
  }
}

function onMouseLeave() {
  hovering.value = false
  if (handle && props.animated !== false) {
    handle.pause()
    handle.seek(posterFrame)
  }
}

onMounted(() => {
  const el = rootRef.value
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
  () => [props.code, props.subtitle, props.animated, props.durationSec, props.width, props.height, props.fps, props.subtitleLeadMs, props.subtitleGapMs, props.background] as const,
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
    <!-- Motion Canvas 实时渲染画布 -->
    <div ref="stageRef" class="h-full w-full" />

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
