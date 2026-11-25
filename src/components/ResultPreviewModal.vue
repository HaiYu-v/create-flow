<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  FileText,
  Film,
  Image as ImageIcon,
  LoaderCircle,
  Music,
  Paperclip,
  X,
} from '@lucide/vue'
import HtmlFrame from '@/components/HtmlFrame.vue'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { renderMarkdown } from '@/utils/markdown'
import {
  buildLocalFileTextUrl,
  extractRawHtml,
  parseFetchResult,
  type FetchedAsset,
} from '@/utils/resultParser'

export interface PreviewEntry {
  id: string
  title: string
  subtitle?: string
  content: string
}

const props = defineProps<{
  open: boolean
  title?: string
  entries: PreviewEntry[]
  initialEntryId?: string | null
  initialAssetSource?: string | null
}>()

const emit = defineEmits<{
  close: []
}>()

const settings = useSettingsStore()
const toast = useToastStore()

const activeEntryId = ref<string>('')
const viewMode = ref<'combined' | 'files' | 'raw'>('combined')
const focusedAsset = ref<FetchedAsset | null>(null)
const htmlFillMode = ref(true)
const htmlShowSource = ref(false)
const textFileLoading = ref(false)
const textFileError = ref('')
const textFileContent = ref('')
const textFileTruncated = ref(false)
const brokenAssetIds = ref<Set<string>>(new Set())

const parsedMap = computed(() => {
  const map = new Map<string, ReturnType<typeof parseFetchResult>>()
  for (const entry of props.entries) {
    map.set(entry.id, parseFetchResult(entry.content, settings.normalizedUrl))
  }
  return map
})

const activeEntry = computed<PreviewEntry | null>(() => {
  if (props.entries.length === 0) return null
  return props.entries.find((e) => e.id === activeEntryId.value) ?? props.entries[0]
})

const activeParsed = computed(() => {
  if (!activeEntry.value) return null
  return parsedMap.value.get(activeEntry.value.id) ?? null
})

const renderedMarkdown = computed(() =>
  activeParsed.value ? renderMarkdown(activeParsed.value.markdownWithLocalImages) : '',
)

const rawHtmlContent = computed(() =>
  activeEntry.value ? extractRawHtml(activeEntry.value.content) : null,
)

const focusedAssetIndex = computed(() => {
  if (!focusedAsset.value || !activeParsed.value) return -1
  return activeParsed.value.assets.findIndex((a) => a.id === focusedAsset.value?.id)
})

watch(
  () => [props.open, props.initialEntryId, props.initialAssetSource, props.entries] as const,
  ([isOpen, initEntry, initAsset]) => {
    if (!isOpen) {
      focusedAsset.value = null
      return
    }
    brokenAssetIds.value = new Set()
    const targetId =
      (initEntry && props.entries.some((e) => e.id === initEntry) ? initEntry : null) ??
      props.entries[0]?.id ??
      ''
    activeEntryId.value = targetId
    viewMode.value = 'combined'

    if (initAsset) {
      const parsed = parsedMap.value.get(targetId)
      const hit = parsed?.assets.find((a) => a.source === initAsset) ?? null
      if (hit) {
        selectAsset(hit)
      } else {
        focusedAsset.value = null
      }
    } else {
      focusedAsset.value = null
    }
  },
  { immediate: true },
)

async function selectAsset(asset: FetchedAsset) {
  focusedAsset.value = asset
  htmlShowSource.value = false
  textFileContent.value = ''
  textFileError.value = ''
  textFileTruncated.value = false

  if ((asset.kind === 'text' || asset.kind === 'html') && asset.isLocal) {
    textFileLoading.value = true
    try {
      const res = await fetch(buildLocalFileTextUrl(settings.normalizedUrl, asset.source))
      const data = (await res.json()) as {
        ok?: boolean
        content?: string
        truncated?: boolean
        error?: string
      }
      if (!res.ok || !data.ok) {
        textFileError.value = data.error || `无法读取文件（HTTP ${res.status}）`
      } else {
        textFileContent.value = data.content ?? ''
        textFileTruncated.value = Boolean(data.truncated)
      }
    } catch (err) {
      textFileError.value = err instanceof Error ? err.message : String(err)
    } finally {
      textFileLoading.value = false
    }
  }
}

function stepFocusedAsset(delta: number) {
  const assets = activeParsed.value?.assets ?? []
  if (assets.length <= 1 || focusedAssetIndex.value < 0) return
  const nextIdx = (focusedAssetIndex.value + delta + assets.length) % assets.length
  selectAsset(assets[nextIdx])
}

function markBroken(assetId: string) {
  const next = new Set(brokenAssetIds.value)
  next.add(assetId)
  brokenAssetIds.value = next
}

async function copyText(val: string, label = '已复制') {
  try {
    await navigator.clipboard.writeText(val)
    toast.push('success', label)
  } catch {
    toast.push('error', '复制失败')
  }
}

function kindLabel(kind: FetchedAsset['kind']): string {
  switch (kind) {
    case 'image':
      return '图片'
    case 'video':
      return '视频'
    case 'audio':
      return '音频'
    case 'pdf':
      return 'PDF'
    case 'html':
      return 'HTML 网页'
    case 'text':
      return '文本文件'
    default:
      return '文件'
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && activeEntry"
      class="fixed inset-0 z-[220] flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm"
      @click="emit('close')"
    >
      <div
        class="flex h-[min(84vh,780px)] w-[min(1040px,92vw)] overflow-hidden rounded-2xl border border-line-strong bg-ui-900 shadow-float"
        @click.stop
      >
        <!-- 左侧条目切换（多条结果时显示） -->
        <aside
          v-if="entries.length > 1"
          class="flex w-[210px] shrink-0 flex-col border-r border-line bg-ui-950/75"
        >
          <div class="shrink-0 px-3 py-2.5 text-[11px] font-medium text-ui-300">
            {{ title || '抓取结果' }}（{{ entries.length }}）
          </div>
          <div class="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
            <button
              v-for="(entry, i) in entries"
              :key="entry.id"
              class="flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition"
              :class="
                activeEntry.id === entry.id
                  ? 'bg-accent/20 text-ui-100'
                  : 'text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-200'
              "
              @click="activeEntryId = entry.id; focusedAsset = null"
            >
              <div class="flex items-center gap-1.5">
                <span class="mono text-[9.5px] text-ui-500">{{ i + 1 }}</span>
                <span class="truncate text-[11px] font-medium">
                  {{ entry.title || `资讯 #${i + 1}` }}
                </span>
              </div>
              <div class="flex items-center gap-2 text-[9.5px] text-ui-500">
                <span v-if="(parsedMap.get(entry.id)?.assets.length ?? 0) > 0" class="text-accent-hi">
                  {{ parsedMap.get(entry.id)?.assets.length }} 个文件
                </span>
                <span>{{ entry.content.length }} 字</span>
              </div>
            </button>
          </div>
        </aside>

        <!-- 主预览区 -->
        <div class="flex min-w-0 flex-1 flex-col">
          <!-- 顶部标题与视图切换 -->
          <div class="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-2.5">
            <div class="min-w-0">
              <div class="truncate text-[13px] font-medium text-ui-100">
                {{ activeEntry.title || title || '抓取结果预览' }}
              </div>
              <div class="mt-0.5 flex items-center gap-2 text-[10px] text-ui-500">
                <span v-if="activeParsed && activeParsed.assets.length > 0" class="text-accent-hi">
                  检测到 {{ activeParsed.assets.length }} 个文件
                </span>
                <span>{{ activeEntry.content.length }} 字符</span>
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-1.5">
              <div class="flex items-center rounded-lg bg-ui-950 p-0.5 text-[10.5px]">
                <button
                  class="rounded-md px-2.5 py-1 transition"
                  :class="
                    viewMode === 'combined'
                      ? 'bg-accent/25 text-ui-100'
                      : 'text-ui-400 hover:text-ui-200'
                  "
                  @click="viewMode = 'combined'; focusedAsset = null"
                >
                  综合预览
                </button>
                <button
                  v-if="activeParsed && activeParsed.assets.length > 0"
                  class="rounded-md px-2.5 py-1 transition"
                  :class="
                    viewMode === 'files'
                      ? 'bg-accent/25 text-ui-100'
                      : 'text-ui-400 hover:text-ui-200'
                  "
                  @click="viewMode = 'files'"
                >
                  文件 ({{ activeParsed.assets.length }})
                </button>
                <button
                  class="rounded-md px-2.5 py-1 transition"
                  :class="
                    viewMode === 'raw'
                      ? 'bg-accent/25 text-ui-100'
                      : 'text-ui-400 hover:text-ui-200'
                  "
                  @click="viewMode = 'raw'; focusedAsset = null"
                >
                  原始文本
                </button>
              </div>

              <button
                class="grid size-7 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                title="复制原始文本"
                @click="copyText(activeEntry.content, '已复制抓取文本')"
              >
                <Copy :size="12.5" />
              </button>

              <button
                class="grid size-7 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click="emit('close')"
              >
                <X :size="14" />
              </button>
            </div>
          </div>

          <!-- 单文件详情预览视图 -->
          <div v-if="focusedAsset" class="flex min-h-0 flex-1 flex-col bg-ui-950/80">
            <div class="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2">
              <div class="flex min-w-0 items-center gap-2">
                <button
                  class="inline-flex items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-2 py-1 text-[10.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click="focusedAsset = null"
                >
                  <ChevronLeft :size="12" />
                  返回
                </button>
                <span class="truncate text-[11.5px] font-medium text-ui-100">
                  {{ focusedAsset.name }}
                </span>
                <span class="rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[9.5px] text-ui-400">
                  {{ kindLabel(focusedAsset.kind) }}
                </span>
              </div>

              <div class="flex shrink-0 items-center gap-1">
                <template v-if="(activeParsed?.assets.length ?? 0) > 1">
                  <button
                    class="grid size-6 place-items-center rounded text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    title="上一个文件"
                    @click="stepFocusedAsset(-1)"
                  >
                    <ChevronLeft :size="13" />
                  </button>
                  <span class="mono px-1 text-[10px] text-ui-500">
                    {{ focusedAssetIndex + 1 }} / {{ activeParsed?.assets.length }}
                  </span>
                  <button
                    class="grid size-6 place-items-center rounded text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    title="下一个文件"
                    @click="stepFocusedAsset(1)"
                  >
                    <ChevronRight :size="13" />
                  </button>
                </template>
                <template v-if="focusedAsset.kind === 'html'">
                  <button
                    class="inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] transition"
                    :class="
                      !htmlShowSource
                        ? 'bg-accent/20 text-accent-hi'
                        : 'bg-[var(--overlay-soft)] text-ui-300 hover:bg-[var(--overlay-hover)]'
                    "
                    @click="htmlShowSource = !htmlShowSource"
                  >
                    {{ htmlShowSource ? '查看渲染' : '查看源码' }}
                  </button>
                  <button
                    v-if="!htmlShowSource"
                    class="inline-flex items-center gap-1 rounded bg-[var(--overlay-soft)] px-2 py-1 text-[10px] text-ui-300 hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    title="切换自适应铺满或 1920×1080 画布等比缩放"
                    @click="htmlFillMode = !htmlFillMode"
                  >
                    {{ htmlFillMode ? '自适应' : '画布缩放' }}
                  </button>
                </template>
                <button
                  class="inline-flex items-center gap-1 rounded bg-[var(--overlay-soft)] px-2 py-1 text-[10px] text-ui-300 hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click="copyText(focusedAsset.source, '已复制路径/链接')"
                >
                  <Copy :size="10.5" />
                  复制路径
                </button>
                <a
                  :href="focusedAsset.previewUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 rounded bg-[var(--overlay-soft)] px-2 py-1 text-[10px] text-ui-300 hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                >
                  <ExternalLink :size="10.5" />
                  新窗口打开
                </a>
              </div>
            </div>

            <div class="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
              <!-- 图片 -->
              <img
                v-if="focusedAsset.kind === 'image'"
                :src="focusedAsset.previewUrl"
                :alt="focusedAsset.name"
                class="max-h-full max-w-full rounded-lg object-contain shadow-lg"
              />

              <!-- 视频 -->
              <video
                v-else-if="focusedAsset.kind === 'video'"
                :src="focusedAsset.previewUrl"
                controls
                class="max-h-full max-w-full rounded-lg bg-black"
              />

              <!-- 音频 -->
              <div
                v-else-if="focusedAsset.kind === 'audio'"
                class="flex w-full max-w-md flex-col items-center gap-3 rounded-xl border border-line bg-ui-900 p-5"
              >
                <Music :size="28" class="text-accent-hi" />
                <div class="truncate text-[12px] text-ui-200">{{ focusedAsset.name }}</div>
                <audio :src="focusedAsset.previewUrl" controls class="w-full" />
              </div>

              <!-- PDF -->
              <iframe
                v-else-if="focusedAsset.kind === 'pdf'"
                :src="focusedAsset.previewUrl"
                class="size-full rounded-lg border border-line bg-white"
              />

              <!-- HTML 网页（渲染预览 / 源码切换） -->
              <div
                v-else-if="focusedAsset.kind === 'html' && !htmlShowSource"
                class="size-full overflow-hidden rounded-lg border border-line"
              >
                <HtmlFrame
                  :src="focusedAsset.previewUrl"
                  :title="focusedAsset.name"
                  :fill="htmlFillMode"
                />
              </div>

              <!-- 本地文本/代码/Markdown/HTML源码 文件 -->
              <div
                v-else-if="(focusedAsset.kind === 'text' || focusedAsset.kind === 'html') && focusedAsset.isLocal"
                class="flex size-full flex-col overflow-hidden rounded-lg border border-line bg-ui-900"
              >
                <div
                  v-if="textFileLoading"
                  class="flex flex-1 items-center justify-center gap-2 text-[12px] text-ui-400"
                >
                  <LoaderCircle :size="15" class="animate-spin-slow" />
                  正在读取文件内容…
                </div>
                <div
                  v-else-if="textFileError"
                  class="flex flex-1 items-center justify-center p-6 text-[12px] text-danger"
                >
                  {{ textFileError }}
                </div>
                <div
                  v-else-if="focusedAsset.ext === 'md' || focusedAsset.ext === 'markdown'"
                  class="md-body min-h-0 flex-1 select-text overflow-y-auto p-5 text-[12px] leading-[1.75] text-ui-200"
                  v-html="renderMarkdown(textFileContent)"
                />
                <pre
                  v-else
                  class="mono min-h-0 flex-1 select-text overflow-auto whitespace-pre-wrap break-all p-4 text-[11px] leading-[1.6] text-ui-200"
                >{{ textFileContent }}<template v-if="textFileTruncated">

...（文件较大，已截断显示前 512 KB）</template></pre>
              </div>

              <!-- 其他文件 -->
              <div
                v-else
                class="flex max-w-lg flex-col items-center gap-3 rounded-xl border border-line bg-ui-900 p-6 text-center"
              >
                <Paperclip :size="28" class="text-ui-400" />
                <div class="text-[12.5px] font-medium text-ui-100">{{ focusedAsset.name }}</div>
                <div class="mono break-all text-[10.5px] text-ui-400">{{ focusedAsset.source }}</div>
                <a
                  :href="focusedAsset.previewUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[11px] font-medium text-white hover:bg-accent-hi"
                >
                  <ExternalLink :size="12" />
                  打开 / 下载文件
                </a>
              </div>
            </div>

            <div class="shrink-0 truncate border-t border-line px-4 py-1.5 mono text-[10px] text-ui-500">
              {{ focusedAsset.source }}
            </div>
          </div>

          <!-- 原始文本模式 -->
          <div
            v-else-if="viewMode === 'raw'"
            class="min-h-0 flex-1 overflow-auto bg-ui-950/70 p-4"
          >
            <pre
              class="mono select-text whitespace-pre-wrap break-words text-[11.5px] leading-[1.65] text-ui-200"
            >{{ activeEntry.content || '（空）' }}</pre>
          </div>

          <!-- 综合预览 / 文件列表模式 -->
          <div v-else class="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
            <!-- 文件区 -->
            <section v-if="activeParsed && activeParsed.assets.length > 0" class="space-y-2.5">
              <div class="flex items-center justify-between">
                <span class="text-[11px] font-medium text-ui-300">
                  抓取到的文件（{{ activeParsed.assets.length }}）
                </span>
                <span class="text-[10px] text-ui-500">点击任意文件卡片可放大或阅读内容</span>
              </div>

              <!-- 图片画廊 -->
              <div
                v-if="activeParsed.images.length > 0"
                class="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2.5"
              >
                <button
                  v-for="img in activeParsed.images"
                  :key="img.id"
                  class="group relative flex flex-col overflow-hidden rounded-xl border border-line bg-ui-950 text-left transition hover:border-accent/60"
                  @click="selectAsset(img)"
                >
                  <div class="flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-black/30">
                    <img
                      v-if="!brokenAssetIds.has(img.id)"
                      :src="img.previewUrl"
                      :alt="img.name"
                      loading="lazy"
                      class="size-full object-cover transition duration-200 group-hover:scale-[1.03]"
                      @error="markBroken(img.id)"
                    />
                    <div
                      v-else
                      class="flex flex-col items-center gap-1 text-[10px] text-ui-500"
                    >
                      <ImageIcon :size="18" />
                      <span>加载失败</span>
                    </div>
                  </div>
                  <div class="flex items-center justify-between gap-1.5 px-2 py-1.5">
                    <span class="truncate text-[10.5px] text-ui-200">{{ img.name }}</span>
                    <span
                      class="shrink-0 rounded bg-[var(--overlay-soft)] px-1 py-0.5 text-[9px] uppercase text-ui-400"
                    >
                      {{ img.isLocal ? '本地' : img.ext || 'IMG' }}
                    </span>
                  </div>
                </button>
              </div>

              <!-- 非图片文件列表（视频 / 音频 / PDF / 文本 / 其他） -->
              <div
                v-if="activeParsed.otherFiles.length > 0"
                class="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-2"
              >
                <button
                  v-for="file in activeParsed.otherFiles"
                  :key="file.id"
                  class="flex items-center gap-2.5 rounded-xl border border-line bg-ui-950/90 px-3 py-2.5 text-left transition hover:border-accent/60 hover:bg-ui-950"
                  @click="selectAsset(file)"
                >
                  <div
                    class="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--overlay-soft)] text-accent-hi"
                  >
                    <Film v-if="file.kind === 'video'" :size="15" />
                    <Music v-else-if="file.kind === 'audio'" :size="15" />
                    <FileText v-else-if="file.kind === 'pdf'" :size="15" />
                    <FileCode2 v-else-if="file.kind === 'text'" :size="15" />
                    <Paperclip v-else :size="15" />
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-[11.5px] font-medium text-ui-100">
                      {{ file.name }}
                    </div>
                    <div class="mt-0.5 flex items-center gap-1.5 text-[9.5px] text-ui-500">
                      <span>{{ kindLabel(file.kind) }}</span>
                      <span v-if="file.ext" class="mono uppercase">.{{ file.ext }}</span>
                      <span>· {{ file.isLocal ? '本地文件' : '网络链接' }}</span>
                    </div>
                  </div>
                </button>
              </div>
            </section>

            <!-- 分段文本区 / 直接输出 HTML 源码的渲染预览 -->
            <section v-if="viewMode === 'combined'" class="space-y-2">
              <div
                v-if="activeParsed && activeParsed.assets.length > 0"
                class="text-[11px] font-medium text-ui-300"
              >
                文本内容
              </div>
              <div
                v-if="rawHtmlContent"
                class="h-[520px] overflow-hidden rounded-xl border border-line"
              >
                <HtmlFrame :srcdoc="rawHtmlContent" :fill="htmlFillMode" />
              </div>
              <div
                v-else
                class="md-body select-text rounded-xl border border-line bg-ui-950/60 px-5 py-4 text-[12px] leading-[1.75] text-ui-200"
                v-html="renderedMarkdown"
              />
            </section>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.md-body :deep(h1),
.md-body :deep(h2),
.md-body :deep(h3),
.md-body :deep(h4) {
  margin: 0.7em 0 0.35em;
  font-weight: 600;
  color: var(--color-ui-100);
  line-height: 1.4;
}
.md-body :deep(h1) { font-size: 15px; }
.md-body :deep(h2) { font-size: 13.5px; }
.md-body :deep(h3),
.md-body :deep(h4) { font-size: 12.5px; }
.md-body :deep(p) {
  margin: 0.45em 0;
  word-break: break-word;
}
.md-body :deep(ul),
.md-body :deep(ol) {
  margin: 0.4em 0;
  padding-left: 1.4em;
}
.md-body :deep(ul) { list-style: disc; }
.md-body :deep(ol) { list-style: decimal; }
.md-body :deep(li) { margin: 0.2em 0; }
.md-body :deep(code) {
  border-radius: 4px;
  background: var(--overlay-soft);
  padding: 0.1em 0.35em;
  font-family: var(--font-mono);
  font-size: 11px;
}
.md-body :deep(pre) {
  margin: 0.5em 0;
  overflow-x: auto;
  border-radius: 8px;
  background: var(--overlay-faint);
  padding: 0.65em 0.85em;
}
.md-body :deep(pre code) {
  background: transparent;
  padding: 0;
}
.md-body :deep(blockquote) {
  margin: 0.45em 0;
  border-left: 2.5px solid var(--color-accent);
  padding-left: 0.75em;
  color: var(--color-ui-400);
}
.md-body :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 0.6em 0;
  font-size: 11.5px;
}
.md-body :deep(th),
.md-body :deep(td) {
  border: 1px solid var(--color-line);
  padding: 0.35em 0.6em;
  text-align: left;
}
.md-body :deep(th) {
  background: var(--overlay-faint);
  color: var(--color-ui-100);
}
.md-body :deep(img) {
  max-width: 100%;
  max-height: 360px;
  border-radius: 8px;
  margin: 0.5em 0;
}
.md-body :deep(a) {
  color: var(--color-accent-hi);
  text-decoration: underline;
  word-break: break-all;
}
</style>
