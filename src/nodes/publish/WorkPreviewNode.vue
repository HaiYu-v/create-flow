<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Coins,
  Headphones,
  Heart,
  Maximize2,
  MessageCircle,
  Music2,
  Play,
  Search,
  Share2,
  ShoppingBag,
  ThumbsUp,
  User,
  X,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import HtmlFrame from '@/components/HtmlFrame.vue'
import {
  PREVIEW_WORK_PLATFORM_MAP,
  type PreviewWorkNodeKind,
  type PreviewWorkPlatformSpec,
} from '@/data/previewWorkPlatforms'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { renderMarkdown } from '@/utils/markdown'
import type { GraphNodeData } from '@/types/graph'

interface WorkPreviewPayload {
  platform?: string
  author?: string
  title?: string
  content?: string
  tags?: string[]
  cover?: string
  mediaList?: string[]
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()

function resolveMediaSrc(raw: string): string {
  const s = raw.trim()
  if (!s) return s
  if (s.startsWith('/api/')) return `${settings.normalizedUrl}${s}`
  if (/^[a-zA-Z]:[\\/]/.test(s)) {
    return `${settings.normalizedUrl}/api/local-file?path=${encodeURIComponent(s)}`
  }
  return s
}

const spec = computed<PreviewWorkPlatformSpec>(
  () =>
    PREVIEW_WORK_PLATFORM_MAP[props.data.kind as PreviewWorkNodeKind] ??
    PREVIEW_WORK_PLATFORM_MAP['preview-work-xiaohongshu'],
)

function parseTagList(raw: string): string[] {
  if (!raw.trim()) return []
  return raw
    .split(/[\s,，、;；]+/)
    .map((t) => t.trim().replace(/^#+/, ''))
    .filter(Boolean)
}

function isHtmlUrl(url: string): boolean {
  const lower = url.trim().toLowerCase()
  const clean = lower.split(/[?#]/)[0]
  return (
    lower.startsWith('data:text/html') ||
    /\/api\/media\/htm-/i.test(lower) ||
    /\.html?$/.test(clean)
  )
}

function isVideoUrl(url: string): boolean {
  const lower = url.trim().toLowerCase()
  const clean = lower.split(/[?#]/)[0]
  return (
    lower.startsWith('data:video/') ||
    /\/api\/media\/vid-/i.test(lower) ||
    /\.(mp4|webm|mov|m4v)$/.test(clean)
  )
}

function isImageUrl(url: string): boolean {
  const lower = url.trim().toLowerCase()
  const clean = lower.split(/[?#]/)[0]
  if (isHtmlUrl(lower) || isVideoUrl(lower)) return false
  return (
    lower.startsWith('data:image/') ||
    /\/api\/media\/(img|ima)-/i.test(lower) ||
    /\.(png|jpg|jpeg|webp|gif|svg|bmp|avif)$/.test(clean) ||
    /^https?:\/\//i.test(lower)
  )
}

// Parse payload produced by workflow run (or live fallback from widgets)
const runtimePayload = computed<WorkPreviewPayload | null>(() => {
  const raw = props.data.previewText ?? props.data.outputs?.OUT ?? props.data.outputs?.TEXT ?? ''
  if (!raw.trim() || raw.trim()[0] !== '{') return null
  try {
    return JSON.parse(raw) as WorkPreviewPayload
  } catch {
    return null
  }
})

// Live upstream fallback even before clicking Run (reads cached outputs of connected upstream nodes)
function readUpstreamText(handleId: string): string {
  const edge = graph.edges.find((e) => e.target === props.id && e.targetHandle === handleId)
  if (!edge) return ''
  const src = graph.nodes.find((n) => n.id === edge.source)
  if (!src) return ''
  return (
    src.data.outputs?.TEXT ??
    src.data.outputs?.OUT ??
    src.data.previewText ??
    String(src.data.widgets?.text ?? '')
  ).trim()
}

function readUpstreamMedia(): string[] {
  const list: string[] = []
  for (const edge of graph.edges) {
    if (edge.target !== props.id || edge.targetHandle !== 'media') continue
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    const val = (
      (src.data.kind === 'canvas-storyboard'
        ? String(src.data.widgets?.videoUrl ?? '').trim() ||
          src.data.outputs?.VIDEO ||
          String(src.data.widgets?.htmlUrl ?? '').trim() ||
          src.data.outputs?.HTML
        : src.data.outputs?.VIDEO ?? src.data.outputs?.HTML) ??
      src.data.outputs?.IMAGE ??
      src.data.outputs?.OUT ??
      src.data.preview ??
      String(src.data.widgets?.file ?? '')
    ).trim()
    if (val) list.push(resolveMediaSrc(val))
  }
  return list
}

function readUpstreamCover(): string {
  const edge = graph.edges.find((e) => e.target === props.id && e.targetHandle === 'cover')
  if (!edge) return ''
  const src = graph.nodes.find((n) => n.id === edge.source)
  if (!src) return ''
  return (
    src.data.outputs?.IMAGE ??
    src.data.outputs?.OUT ??
    src.data.preview ??
    String(src.data.widgets?.file ?? '')
  ).trim()
}

const author = computed(
  () =>
    runtimePayload.value?.author?.trim() ||
    String(props.data.widgets.author ?? '').trim() ||
    spec.value.defaultAuthor,
)

const title = computed(
  () =>
    runtimePayload.value?.title?.trim() ||
    readUpstreamText('title') ||
    String(props.data.widgets.title ?? '').trim(),
)

const content = computed(
  () =>
    runtimePayload.value?.content?.trim() ||
    readUpstreamText('content') ||
    String(props.data.widgets.content ?? '').trim(),
)

const tags = computed<string[]>(() => {
  if (Array.isArray(runtimePayload.value?.tags) && runtimePayload.value.tags.length > 0) {
    return runtimePayload.value.tags
  }
  const upstreamTags = readUpstreamText('tags')
  if (upstreamTags) return parseTagList(upstreamTags)
  return parseTagList(String(props.data.widgets.tags ?? ''))
})

const cover = computed(() => {
  const raw = runtimePayload.value?.cover?.trim() || readUpstreamCover()
  if (!raw) return ''
  const firstLine = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean)
  return firstLine ? resolveMediaSrc(firstLine) : ''
})

const mediaList = computed<string[]>(() => {
  const raw =
    Array.isArray(runtimePayload.value?.mediaList) && runtimePayload.value.mediaList.length > 0
      ? runtimePayload.value.mediaList
      : readUpstreamMedia()
  if (raw.length > 0) return raw
  return cover.value ? [cover.value] : []
})

const activeSlide = ref(0)
const safeSlide = computed(() => {
  if (mediaList.value.length === 0) return 0
  return Math.min(activeSlide.value, mediaList.value.length - 1)
})
const activeMedia = computed(() => resolveMediaSrc(mediaList.value[safeSlide.value] ?? ''))
const activeIsVideo = computed(() => Boolean(activeMedia.value && isVideoUrl(activeMedia.value)))
const activeIsHtml = computed(() => Boolean(activeMedia.value && !activeIsVideo.value && isHtmlUrl(activeMedia.value)))
const activeIsImage = computed(() => Boolean(activeMedia.value && !activeIsVideo.value && !activeIsHtml.value && isImageUrl(activeMedia.value)))

const titleOverLimit = computed(
  () => Boolean(spec.value.titleMaxLen && title.value.length > spec.value.titleMaxLen),
)

function prevSlide() {
  if (mediaList.value.length <= 1) return
  activeSlide.value = (safeSlide.value - 1 + mediaList.value.length) % mediaList.value.length
}

function nextSlide() {
  if (mediaList.value.length <= 1) return
  activeSlide.value = (safeSlide.value + 1) % mediaList.value.length
}

const fullModalOpen = ref(false)

// Custom ultra-thin video player state (replaces bulky native controls on vertical/channels previews)
const videoRef = ref<HTMLVideoElement | null>(null)
const isPlaying = ref(false)
const videoCurrent = ref(0)
const videoDuration = ref(0)

watch(activeMedia, () => {
  isPlaying.value = false
  videoCurrent.value = 0
  videoDuration.value = 0
})

const videoProgress = computed(() =>
  videoDuration.value > 0 ? Math.min(100, (videoCurrent.value / videoDuration.value) * 100) : 0,
)

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00'
  const total = Math.round(sec)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const formattedDuration = computed(() =>
  videoDuration.value > 0 ? formatSec(videoDuration.value) : '00:00',
)

function toggleVideoPlay() {
  const el = videoRef.value
  if (!el) return
  if (el.paused) {
    void el.play().catch(() => {})
  } else {
    el.pause()
  }
}

function onVideoTimeUpdate(e: Event) {
  const el = e.target as HTMLVideoElement
  videoCurrent.value = el.currentTime || 0
  if (Number.isFinite(el.duration) && el.duration > 0) {
    videoDuration.value = el.duration
  }
}

function seekVideo(e: MouseEvent) {
  const el = videoRef.value
  const bar = e.currentTarget as HTMLElement
  if (!el || !videoDuration.value) return
  const rect = bar.getBoundingClientRect()
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
  el.currentTime = ratio * videoDuration.value
  videoCurrent.value = el.currentTime
}

// Whole-preview proportional CSS zoom so video, description, avatar, likes, icons scale together
const BASE_STAGE_SIZE: Record<PreviewWorkPlatformSpec['layout'], { w: number; h: number }> = {
  'wechat-channels': { w: 260, h: 462 },
  'vertical-video': { w: 260, h: 433 },
  'pdd-video': { w: 260, h: 433 },
  'xhs-note': { w: 260, h: 380 },
  'bilibili-video': { w: 300, h: 290 },
  'wechat-article': { w: 300, h: 340 },
}

const stageRef = ref<HTMLElement | null>(null)
const stageWidth = ref(0)
const stageHeight = ref(0)
let stageObserver: ResizeObserver | null = null

onMounted(() => {
  const el = stageRef.value
  if (!el) return
  const update = () => {
    stageWidth.value = el.clientWidth
    stageHeight.value = el.clientHeight
  }
  update()
  stageObserver = new ResizeObserver(update)
  stageObserver.observe(el)
})

onBeforeUnmount(() => {
  stageObserver?.disconnect()
})

const previewZoom = computed(() => {
  const base = BASE_STAGE_SIZE[spec.value.layout] ?? { w: 260, h: 420 }
  const w = stageWidth.value || Math.max(180, (props.data.width ?? base.w + 20) - 20)
  const zoomW = w / base.w
  if (props.data.height && stageHeight.value > 0) {
    const zoomH = stageHeight.value / base.h
    return Math.max(0.55, Math.min(3, Number(Math.min(zoomW, zoomH).toFixed(3))))
  }
  return Math.max(0.55, Math.min(3, Number(zoomW.toFixed(3))))
})

const previewZoomStyle = computed(() => ({
  zoom: String(previewZoom.value),
}))
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #header-actions>
      <button
        type="button"
        class="nodrag nopan grid size-5 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
        title="放大预览作品效果"
        @mousedown.stop
        @click.stop="fullModalOpen = true"
      >
        <Maximize2 :size="10.5" />
      </button>
    </template>

    <template #widgets>
      <div class="nodrag nopan mt-2 flex min-h-0 flex-1 flex-col gap-1.5" @mousedown.stop @wheel.stop>
        <!-- 标题超长提醒 -->
        <div
          v-if="titleOverLimit"
          class="rounded border border-warn/40 bg-warn/10 px-2 py-0.5 text-[9px] text-warn"
        >
          {{ spec.shortLabel }}标题建议 ≤ {{ spec.titleMaxLen }} 字（当前 {{ title.length }} 字）
        </div>

        <!-- 整体缩放舞台：拖动节点大小时按比例 zoom 缩放全部内容（视频、文案、头像、点赞等） -->
        <div
          ref="stageRef"
          class="relative w-full"
          :class="data.height ? 'min-h-[180px] flex-1 overflow-hidden' : ''"
        >
        <!-- 1. 小红书笔记卡片 -->
        <div
          v-if="spec.layout === 'xhs-note'"
          :style="previewZoomStyle"
          class="flex flex-col overflow-hidden rounded-xl border border-line bg-ui-950 text-ui-100"
          :class="data.height ? 'absolute inset-0' : 'w-full'"
        >
          <div
            class="relative w-full overflow-hidden bg-black/80"
            :class="data.height ? 'min-h-[160px] flex-1' : 'aspect-[3/4] max-h-[280px]'"
          >
            <video
              v-if="activeIsVideo"
              :src="activeMedia"
              :poster="cover || undefined"
              controls
              class="size-full object-contain"
            />
            <HtmlFrame
              v-else-if="activeIsHtml"
              :key="activeMedia"
              :src="activeMedia"
              title="HTML 视频预览"
              :fill="true"
            />
            <img
              v-else-if="activeIsImage"
              :src="activeMedia"
              referrerpolicy="no-referrer"
              class="size-full object-cover"
            />
            <div v-else class="grid size-full place-items-center text-[10px] text-ui-500">
              连入图片 / 视频预览小红书笔记
            </div>

            <template v-if="mediaList.length > 1">
              <button
                type="button"
                class="absolute left-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white hover:bg-black/80"
                @click.stop="prevSlide"
              >
                <ChevronLeft :size="12" />
              </button>
              <button
                type="button"
                class="absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white hover:bg-black/80"
                @click.stop="nextSlide"
              >
                <ChevronRight :size="12" />
              </button>
              <span class="mono absolute right-2 top-2 rounded-full bg-black/60 px-1.5 py-0.5 text-[8.5px] text-white">
                {{ safeSlide + 1 }}/{{ mediaList.length }}
              </span>
            </template>
          </div>

          <div class="space-y-1 p-2.5">
            <div class="text-[11.5px] font-semibold leading-snug text-ui-100">
              {{ title || '（暂无标题）' }}
            </div>
            <div
              v-if="content"
              class="max-h-[76px] overflow-y-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-ui-300"
            >
              {{ content }}
            </div>
            <div v-if="tags.length" class="flex flex-wrap gap-1 pt-0.5 text-[9.5px] text-sky-400">
              <span v-for="(tag, idx) in tags" :key="idx">#{{ tag }}</span>
            </div>
            <div class="flex items-center justify-between border-t border-line/70 pt-1.5 text-[9px] text-ui-400">
              <span class="truncate font-medium text-ui-300">{{ author }}</span>
              <div class="flex items-center gap-2.5">
                <span class="inline-flex items-center gap-0.5"><Heart :size="10" /> 128</span>
                <span class="inline-flex items-center gap-0.5"><Bookmark :size="10" /> 64</span>
                <span class="inline-flex items-center gap-0.5"><MessageCircle :size="10" /> 19</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 2A. 微信视频号 1:1 真实客户端布局（顶部 关注/朋友/推荐 + 底部独立黑栏：头像昵称 + 赞/转/心/评） -->
        <div
          v-else-if="spec.layout === 'wechat-channels'"
          :style="previewZoomStyle"
          class="flex flex-col overflow-hidden rounded-xl border border-line bg-black text-white"
          :class="data.height ? 'absolute inset-0' : 'aspect-[9/16] w-full min-h-[420px]'"
        >
          <!-- 主视频/封面画幅 -->
          <div
            class="relative min-h-0 flex-1 overflow-hidden bg-black"
            :class="activeIsVideo ? 'cursor-pointer' : ''"
            @click.stop="activeIsVideo && toggleVideoPlay()"
          >
            <video
              v-if="activeIsVideo"
              ref="videoRef"
              :src="activeMedia"
              :poster="cover || undefined"
              preload="metadata"
              playsinline
              class="size-full object-contain"
              @play="isPlaying = true"
              @pause="isPlaying = false"
              @ended="isPlaying = false"
              @timeupdate="onVideoTimeUpdate"
              @loadedmetadata="onVideoTimeUpdate"
            />
            <HtmlFrame
              v-else-if="activeIsHtml"
              :key="activeMedia"
              :src="activeMedia"
              title="HTML 视频预览"
              :fill="true"
            />
            <img
              v-else-if="activeIsImage"
              :src="activeMedia"
              referrerpolicy="no-referrer"
              class="size-full object-cover"
            />
            <div v-else class="grid size-full place-items-center text-[10px] text-white/45">
              连入视频 / 封面预览微信视频号效果
            </div>

            <!-- 暂停时居中的半透明播放图标 -->
            <div
              v-if="activeIsVideo && !isPlaying"
              class="pointer-events-none absolute inset-0 grid place-items-center"
            >
              <div class="grid size-11 place-items-center rounded-full bg-black/45 text-white/90 backdrop-blur-xs">
                <Play :size="20" class="translate-x-0.5 fill-current" />
              </div>
            </div>

            <!-- 顶部微信视频号导航栏：关注 · 朋友♡ · 推荐 + 搜索/个人 -->
            <div class="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/55 to-transparent px-3 pb-4 pt-2 text-[10.5px]">
              <div class="w-8" />
              <div class="flex items-center gap-3.5 text-white/70 drop-shadow">
                <span>关注</span>
                <span class="inline-flex items-center gap-0.5">
                  朋友<Heart :size="9.5" class="opacity-80" />
                </span>
                <span class="relative font-semibold text-white">
                  推荐
                  <span class="absolute -bottom-1 left-1/2 h-[2px] w-4 -translate-x-1/2 rounded-full bg-white" />
                </span>
              </div>
              <div class="flex items-center gap-2 text-white/85 drop-shadow">
                <Search :size="12" />
                <span class="relative">
                  <User :size="12" />
                  <span class="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-red-500" />
                </span>
              </div>
            </div>

            <!-- 底部叠加层：贴近底边，不再被原生控制条顶起 -->
            <div class="pointer-events-none absolute inset-x-0 bottom-1.5 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-2.5 pb-1 pt-8">
              <div class="mb-1 flex items-center justify-end gap-2 text-[9.5px] text-white/80 drop-shadow">
                <span class="mono">{{ formattedDuration }}</span>
                <Headphones :size="11" />
                <span class="rounded border border-white/50 px-0.5 text-[8.5px] leading-tight">弹</span>
              </div>
              <div v-if="title" class="text-[10.5px] font-medium leading-snug text-white drop-shadow">
                {{ title }}
              </div>
              <div class="mt-0.5 line-clamp-2 text-[10px] leading-snug text-white/90 drop-shadow">
                <span v-if="content">{{ content }}</span>
                <span v-if="tags.length" class="ml-1 text-white/95">
                  <span v-for="(tag, idx) in tags" :key="idx" class="mr-1">#{{ tag }}</span>
                </span>
              </div>
            </div>

            <!-- 超细 2px 底部进度条（悬停略微加粗，可点击拖动跳转） -->
            <div
              v-if="activeIsVideo"
              class="group/bar absolute inset-x-0 bottom-0 z-10 flex h-2.5 cursor-pointer items-end"
              @click.stop="seekVideo"
            >
              <div class="h-[2px] w-full bg-white/25 transition-all group-hover/bar:h-[4px]">
                <div
                  class="h-full bg-white/90 transition-[width] duration-75"
                  :style="{ width: `${videoProgress}%` }"
                />
              </div>
            </div>
          </div>

          <!-- 视频号专属底部黑色互动栏 -->
          <div class="shrink-0 bg-black px-2.5 pb-2 pt-2">
            <div class="flex items-center justify-between gap-2">
              <div class="flex min-w-0 flex-1 items-center gap-1.5">
                <div
                  class="grid size-7 shrink-0 place-items-center rounded-full border border-white/25 text-[10px] font-semibold text-white"
                  :style="{ background: spec.accent }"
                >
                  {{ author.slice(0, 1) }}
                </div>
                <span class="line-clamp-2 text-[10px] font-medium leading-tight text-white/95">
                  {{ author }}
                </span>
              </div>

              <div class="flex shrink-0 items-center gap-3 text-[8.5px] text-white/90">
                <div class="flex flex-col items-center gap-0.5">
                  <ThumbsUp :size="14" />
                  <span>10万+</span>
                </div>
                <div class="flex flex-col items-center gap-0.5">
                  <Share2 :size="14" />
                  <span>5.7万</span>
                </div>
                <div class="flex flex-col items-center gap-0.5">
                  <Heart :size="14" />
                  <span>10万+</span>
                </div>
                <div class="flex flex-col items-center gap-0.5">
                  <MessageCircle :size="14" />
                  <span>5511</span>
                </div>
              </div>
            </div>
            <!-- 底部手势条 -->
            <div class="mx-auto mt-2 h-[3px] w-20 rounded-full bg-white/30" />
          </div>
        </div>

        <!-- 2B. 抖音 / 快手 / 多多视频 9:16 沉浸竖屏卡片 -->
        <div
          v-else-if="spec.layout === 'vertical-video' || spec.layout === 'pdd-video'"
          :style="previewZoomStyle"
          class="overflow-hidden rounded-xl border border-line bg-black text-white"
          :class="[
            data.height ? 'absolute inset-0' : 'relative aspect-[9/15] w-full min-h-[360px]',
            activeIsVideo ? 'cursor-pointer' : '',
          ]"
          @click.stop="activeIsVideo && toggleVideoPlay()"
        >
          <video
            v-if="activeIsVideo"
            ref="videoRef"
            :src="activeMedia"
            :poster="cover || undefined"
            preload="metadata"
            playsinline
            class="size-full object-contain"
            @play="isPlaying = true"
            @pause="isPlaying = false"
            @ended="isPlaying = false"
            @timeupdate="onVideoTimeUpdate"
            @loadedmetadata="onVideoTimeUpdate"
          />
          <HtmlFrame
            v-else-if="activeIsHtml"
            :key="activeMedia"
            :src="activeMedia"
            title="HTML 视频预览"
            :fill="true"
          />
          <img
            v-else-if="activeIsImage"
            :src="activeMedia"
            referrerpolicy="no-referrer"
            class="size-full object-cover"
          />
          <div v-else class="grid size-full place-items-center text-[10px] text-white/45">
            连入视频 / 封面预览{{ spec.shortLabel }}效果
          </div>

          <!-- 暂停时居中的半透明播放图标 -->
          <div
            v-if="activeIsVideo && !isPlaying"
            class="pointer-events-none absolute inset-0 grid place-items-center"
          >
            <div class="grid size-11 place-items-center rounded-full bg-black/45 text-white/90 backdrop-blur-xs">
              <Play :size="20" class="translate-x-0.5 fill-current" />
            </div>
          </div>

          <!-- 顶部平台标识 -->
          <div class="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/60 to-transparent px-2.5 py-2 text-[9.5px] text-white/90">
            <span class="font-medium">{{ spec.platformName }}</span>
            <span class="rounded-full bg-white/15 px-1.5 py-0.5 text-[8.5px]">预览</span>
          </div>

          <!-- 右侧互动栏 -->
          <div class="pointer-events-none absolute bottom-14 right-2 flex flex-col items-center gap-2.5 text-[8.5px] text-white/90 drop-shadow">
            <div
              class="grid size-7 place-items-center rounded-full border border-white/60 text-[9px] font-bold"
              :style="{ background: spec.accent }"
            >
              {{ author.slice(0, 1) }}
            </div>
            <div class="flex flex-col items-center"><Heart :size="15" /><span>1.2w</span></div>
            <div class="flex flex-col items-center"><MessageCircle :size="15" /><span>326</span></div>
            <div class="flex flex-col items-center"><Bookmark :size="15" /><span>890</span></div>
            <div class="flex flex-col items-center"><Share2 :size="14" /><span>分享</span></div>
          </div>

          <!-- 底部文案区（超细进度条贴底，不遮挡内容） -->
          <div class="pointer-events-none absolute inset-x-0 bottom-1 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 pb-2 pt-8 pr-11">
            <!-- 多多视频挂车商品卡 -->
            <div
              v-if="spec.layout === 'pdd-video'"
              class="mb-1.5 inline-flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-1 text-[9px] text-amber-300 backdrop-blur-xs"
            >
              <ShoppingBag :size="10" />
              <span>已关联推荐商品 · 点击查看</span>
            </div>
            <div class="text-[10.5px] font-semibold">@{{ author }}</div>
            <div v-if="title" class="mt-0.5 line-clamp-2 text-[10px] font-medium leading-snug text-white/95">
              {{ title }}
            </div>
            <div v-if="content" class="mt-0.5 line-clamp-2 text-[9.5px] leading-snug text-white/85">
              {{ content }}
            </div>
            <div v-if="tags.length" class="mt-0.5 flex flex-wrap gap-1 text-[9px] text-amber-300">
              <span v-for="(tag, idx) in tags" :key="idx">#{{ tag }}</span>
            </div>
            <div class="mt-1 flex items-center gap-1 text-[8.5px] text-white/70">
              <Music2 :size="9" />
              <span class="truncate">{{ author }} 创作的原声</span>
            </div>
          </div>

          <!-- 超细 2px 底部进度条 -->
          <div
            v-if="activeIsVideo"
            class="group/bar absolute inset-x-0 bottom-0 z-10 flex h-2.5 cursor-pointer items-end"
            @click.stop="seekVideo"
          >
            <div class="h-[2px] w-full bg-white/25 transition-all group-hover/bar:h-[4px]">
              <div
                class="h-full bg-white/90 transition-[width] duration-75"
                :style="{ width: `${videoProgress}%` }"
              />
            </div>
          </div>
        </div>

        <!-- 3. B站 16:9 横屏投稿卡片 -->
        <div
          v-else-if="spec.layout === 'bilibili-video'"
          :style="previewZoomStyle"
          class="flex flex-col overflow-hidden rounded-xl border border-line bg-ui-950 text-ui-100"
          :class="data.height ? 'absolute inset-0' : 'w-full'"
        >
          <div
            class="relative w-full overflow-hidden bg-black"
            :class="data.height ? 'min-h-[160px] flex-1' : 'aspect-video'"
          >
            <video
              v-if="activeIsVideo"
              :src="activeMedia"
              :poster="cover || undefined"
              controls
              class="size-full object-contain"
            />
            <HtmlFrame
              v-else-if="activeIsHtml"
              :key="activeMedia"
              :src="activeMedia"
              title="HTML 视频预览"
              :fill="true"
            />
            <img
              v-else-if="activeIsImage"
              :src="activeMedia"
              referrerpolicy="no-referrer"
              class="size-full object-cover"
            />
            <div v-else class="grid size-full place-items-center text-[10px] text-ui-500">
              <div class="flex flex-col items-center gap-1">
                <Play :size="18" class="text-sky-400/70" />
                <span>连入视频 / 16:9 封面预览 B 站投稿</span>
              </div>
            </div>
          </div>
          <div class="space-y-1.5 p-2.5">
            <div class="text-[11.5px] font-semibold leading-snug text-ui-100">
              {{ title || '（暂无视频标题）' }}
            </div>
            <div class="flex items-center justify-between text-[9px] text-ui-400">
              <span class="inline-flex items-center gap-1">
                <span class="rounded bg-sky-500/20 px-1 py-[0.5px] text-[8px] font-semibold text-sky-400">UP</span>
                <span>{{ author }}</span>
              </span>
              <div class="flex items-center gap-2.5 text-ui-400">
                <span class="inline-flex items-center gap-0.5"><ThumbsUp :size="10" /> 1.8k</span>
                <span class="inline-flex items-center gap-0.5"><Coins :size="10" /> 620</span>
                <span class="inline-flex items-center gap-0.5"><Bookmark :size="10" /> 940</span>
              </div>
            </div>
            <div v-if="tags.length" class="flex flex-wrap gap-1">
              <span
                v-for="(tag, idx) in tags"
                :key="idx"
                class="rounded-full bg-[var(--overlay-soft)] px-1.5 py-[1px] text-[8.5px] text-ui-300"
              >
                {{ tag }}
              </span>
            </div>
            <div
              v-if="content"
              class="max-h-[64px] overflow-y-auto whitespace-pre-wrap break-words text-[9.5px] leading-relaxed text-ui-400"
            >
              {{ content }}
            </div>
          </div>
        </div>

        <!-- 4. 微信公众号图文排版卡片 -->
        <div
          v-else
          :style="previewZoomStyle"
          class="flex flex-col overflow-hidden rounded-xl border border-line bg-ui-950 text-ui-100"
          :class="data.height ? 'absolute inset-0' : 'w-full'"
        >
          <div v-if="activeIsImage || cover" class="aspect-[2.35/1] w-full shrink-0 overflow-hidden bg-black/70">
            <img
              :src="cover || activeMedia"
              referrerpolicy="no-referrer"
              class="size-full object-cover"
            />
          </div>
          <div class="flex min-h-0 flex-1 flex-col space-y-1.5 p-3">
            <div class="shrink-0 text-[13px] font-semibold leading-snug text-ui-100">
              {{ title || '（暂无文章标题）' }}
            </div>
            <div class="flex shrink-0 items-center gap-2 text-[9px] text-ui-500">
              <span class="font-medium text-emerald-400">{{ author }}</span>
              <span>刚刚</span>
            </div>
            <div
              v-if="content"
              class="wx-md select-text overflow-y-auto border-t border-line/70 pt-2 text-[10.5px] leading-relaxed text-ui-200"
              :class="data.height ? 'min-h-[100px] flex-1' : 'max-h-[200px]'"
              v-html="renderMarkdown(content)"
            />
            <div v-else class="border-t border-line/70 py-4 text-center text-[10px] text-ui-500">
              连入正文 / 封面预览微信公众号文章排版
            </div>
            <div v-if="tags.length" class="flex flex-wrap gap-1 pt-1 text-[9px] text-emerald-400/90">
              <span v-for="(tag, idx) in tags" :key="idx">#{{ tag }}</span>
            </div>
          </div>
        </div>
        </div>
      </div>

      <!-- 全屏放大预览弹窗 -->
      <Teleport to="body">
        <div
          v-if="fullModalOpen"
          class="fixed inset-0 z-[10000] flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm"
          @mousedown.stop
          @click.self="fullModalOpen = false"
        >
          <div class="flex max-h-[88vh] w-full max-w-[460px] flex-col overflow-hidden rounded-2xl border border-line-strong bg-ui-900 shadow-float">
            <div class="flex shrink-0 items-center justify-between border-b border-line px-4 py-2.5">
              <div class="flex items-center gap-2 text-[12.5px] font-medium text-ui-100">
                <span class="size-2 rounded-full" :style="{ background: spec.accent }" />
                <span>{{ spec.title }}</span>
              </div>
              <button
                type="button"
                class="grid size-6 place-items-center rounded-lg text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click="fullModalOpen = false"
              >
                <X :size="14" />
              </button>
            </div>
            <div class="min-h-0 flex-1 overflow-y-auto p-4">
              <div v-if="activeIsVideo" class="mb-3 overflow-hidden rounded-xl bg-black">
                <video
                  :src="activeMedia"
                  :poster="cover || undefined"
                  preload="metadata"
                  controls
                  class="max-h-[65vh] w-full object-contain"
                />
              </div>
              <div v-else-if="activeIsHtml" class="mb-3 h-[420px] overflow-hidden rounded-xl bg-black">
                <HtmlFrame :key="activeMedia" :src="activeMedia" title="HTML 视频预览" :fill="true" />
              </div>
              <div v-else-if="activeIsImage || cover" class="mb-3 overflow-hidden rounded-xl bg-black">
                <img :src="activeMedia || cover" referrerpolicy="no-referrer" class="max-h-[420px] w-full object-contain" />
              </div>
              <div class="text-[15px] font-semibold text-ui-100">{{ title || '（暂无标题）' }}</div>
              <div class="mt-1 text-[11px] text-ui-400">@{{ author }} · {{ spec.platformName }}</div>
              <div
                v-if="content"
                class="wx-md mt-3 select-text text-[12.5px] leading-relaxed text-ui-200"
                v-html="renderMarkdown(content)"
              />
              <div v-if="tags.length" class="mt-3 flex flex-wrap gap-1.5 text-[11px] text-sky-400">
                <span v-for="(tag, idx) in tags" :key="idx">#{{ tag }}</span>
              </div>
            </div>
          </div>
        </div>
      </Teleport>
    </template>
  </BaseNode>
</template>

<style scoped>
.wx-md :deep(h1),
.wx-md :deep(h2),
.wx-md :deep(h3) {
  margin: 6px 0 3px;
  font-weight: 600;
  color: var(--color-ui-100);
}
.wx-md :deep(p) { margin: 4px 0; }
.wx-md :deep(ul),
.wx-md :deep(ol) {
  margin: 4px 0;
  padding-left: 16px;
}
.wx-md :deep(ul) { list-style: disc; }
.wx-md :deep(ol) { list-style: decimal; }
</style>
