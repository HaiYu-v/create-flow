<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Code2, Download, Eye, FileCode2, FileText, Film, Globe, Maximize2, Music, Paperclip, Trash2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import HtmlFrame from '@/components/HtmlFrame.vue'
import ResultPreviewModal from '@/components/ResultPreviewModal.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { formatDuration } from '@/utils/format'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'
import { renderMarkdown } from '@/utils/markdown'
import { extractRawHtml, parseFetchResult } from '@/utils/resultParser'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const scrollBox = ref<HTMLElement | null>(null)
const editTextareaEl = ref<HTMLTextAreaElement | null>(null)
const editingText = ref(false)
const editDraft = ref('')
const modalOpen = ref(false)
const modalAssetSource = ref<string | null>(null)

function isSingleMediaUrl(raw?: string): boolean {
  const s = (raw ?? '').trim()
  if (!s || /\s/.test(s)) return false
  return /^(?:https?:\/\/|\/api\/|data:image\/|blob:)/i.test(s)
}

const running = computed(() => props.data.state === 'running')
const rawImageCandidate = computed(() => props.data.preview || props.data.outputs?.IMAGE || '')
const imageList = computed<string[]>(() => {
  const resolveUrl = (raw: string) => {
    const s = raw.trim()
    return s.startsWith('/api/') ? `${settings.normalizedUrl}${s}` : s
  }
  const rawImages = props.data.outputs?.IMAGES
  if (rawImages) {
    try {
      const parsed = JSON.parse(rawImages) as unknown
      if (Array.isArray(parsed)) {
        const valid = parsed
          .filter((u): u is string => typeof u === 'string' && isSingleMediaUrl(u))
          .map(resolveUrl)
        if (valid.length > 0) return valid
      }
    } catch {
      /* ignore */
    }
  }
  if (isSingleMediaUrl(rawImageCandidate.value)) {
    return [resolveUrl(rawImageCandidate.value)]
  }
  return []
})
const hasImage = computed(() => imageList.value.length > 0)
const imageSrc = computed(() => imageList.value[0] || '')
const audioSrc = computed(() => props.data.outputs?.AUDIO || '')
const videoSrc = computed(() => props.data.outputs?.VIDEO || '')
const htmlOutputUrl = computed(() => {
  const direct = String(props.data.outputs?.HTML || '').trim()
  if (direct) return direct
  const fallback = String(props.data.previewText ?? props.data.outputs?.TEXT ?? props.data.outputs?.OUT ?? '').trim()
  if (/^(?:https?:\/\/[^\s]+)?\/api\/media\/htm-[A-Za-z0-9_-]+$/i.test(fallback)) {
    return fallback
  }
  return ''
})
const textContent = computed(() => {
  // 兼容旧数据：若之前误将含图片 Markdown 的整段文本塞进了 preview / IMAGE，回退为文本预览
  if (!hasImage.value && rawImageCandidate.value.trim()) {
    return rawImageCandidate.value
  }
  return props.data.outputs?.TEXT ?? props.data.outputs?.OUT ?? props.data.previewText ?? ''
})
const hasText = computed(() => Boolean(textContent.value))
const showTextCharCount = computed(() =>
  Boolean(
    editingText.value ||
      (hasText.value &&
        !hasImage.value &&
        !videoSrc.value &&
        !audioSrc.value &&
        (!hasInlineHtml.value || showHtmlSource.value)),
  ),
)
const textCharCount = computed(() =>
  editingText.value ? editDraft.value.length : textContent.value.length,
)
const parsedText = computed(() => parseFetchResult(textContent.value, settings.normalizedUrl))
const rawHtml = computed(() => extractRawHtml(textContent.value))
const htmlFile = computed(
  () => parsedText.value.otherFiles.find((f) => f.kind === 'html') ?? null,
)
const hasInlineHtml = computed(() => Boolean(htmlOutputUrl.value || rawHtml.value || htmlFile.value))
const isPlainTextEditable = computed(() =>
  Boolean(
    hasText.value &&
      !hasImage.value &&
      !videoSrc.value &&
      !audioSrc.value &&
      !hasInlineHtml.value &&
      !running.value &&
      !locked.value,
  ),
)
const hasContent = computed(() =>
  Boolean(hasImage.value || videoSrc.value || audioSrc.value || hasInlineHtml.value || hasText.value),
)
const locked = computed(() => props.data.locked === true)

function startTextEdit(ev: MouseEvent) {
  if (!isPlainTextEditable.value) return
  if ((ev.target as HTMLElement | null)?.closest('button, a')) return
  const raw = textContent.value
  const offset = resolveDblClickOffset(ev, raw)
  editDraft.value = raw
  editingText.value = true
  nextTick(() => {
    focusTextareaAtOffset(editTextareaEl.value, offset)
  })
}

function cancelTextEdit() {
  editingText.value = false
  editDraft.value = ''
}

function commitTextEdit() {
  if (!editingText.value) return
  const nextVal = editDraft.value
  editingText.value = false
  if (nextVal === textContent.value) return
  const node = graph.nodes.find((n) => n.id === props.id)
  if (!node || node.data.locked === true) return
  graph.captureHistorySnapshot()
  if (nextVal.trim()) {
    node.data.outputs = {
      OUT: nextVal,
      TEXT: nextVal,
    }
    node.data.preview = undefined
    node.data.previewText = nextVal
  } else {
    node.data.outputs = {}
    node.data.preview = undefined
    node.data.previewText = undefined
  }
  graph.propagateStaticFrom([props.id])
  graph.touch()
}

function clearPreview() {
  if (locked.value || !hasContent.value) return
  editingText.value = false
  const node = graph.nodes.find((n) => n.id === props.id)
  if (!node) return
  graph.captureHistorySnapshot()
  node.data.outputs = {}
  node.data.preview = undefined
  node.data.previewText = undefined
  node.data.elapsedMs = undefined
  graph.propagateStaticFrom([props.id])
  graph.touch()
}
const showHtmlSource = ref(false)
const renderedHtml = computed(() =>
  renderMarkdown(parsedText.value.markdownWithLocalImages || textContent.value, settings.normalizedUrl),
)
const modalContent = computed(() => {
  if (textContent.value) return textContent.value
  if (imageList.value.length > 0) {
    return imageList.value.map((u, i) => `![图片 ${i + 1}](${u})`).join('\n\n')
  }
  return ''
})

function openModal(assetSource?: string | null) {
  modalAssetSource.value = assetSource ?? null
  modalOpen.value = true
}

async function downloadHtmlFile() {
  const src = htmlOutputUrl.value || htmlFile.value?.previewUrl || ''
  const filename = `${(props.data.title || 'canvas-video').replace(/[\\/:*?"<>|]/g, '_')}.html`
  try {
    let blob: Blob
    if (src) {
      const full = src.startsWith('/api/') ? `${settings.normalizedUrl}${src}` : src
      const resp = await fetch(full)
      blob = await resp.blob()
    } else if (rawHtml.value) {
      blob = new Blob([rawHtml.value], { type: 'text/html; charset=utf-8' })
    } else {
      return
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch {
    /* ignore */
  }
}

watch(
  () => props.data.previewText,
  () => {
    if (!running.value) return
    nextTick(() => {
      if (scrollBox.value) {
        scrollBox.value.scrollTop = scrollBox.value.scrollHeight
      }
    })
  },
)
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 顶部右侧操作：清空预览内容 -->
    <template #header-actions>
      <button
        type="button"
        class="nodrag nopan flex size-5 items-center justify-center rounded-md text-ui-400 transition-colors duration-150 hover:bg-danger/15 hover:text-danger disabled:pointer-events-none disabled:opacity-35"
        :title="locked ? '节点已锁定，请先解锁后再清空' : '清空预览内容'"
        aria-label="清空预览内容"
        :disabled="locked || !hasContent || running"
        @mousedown.stop
        @click.stop="clearPreview"
      >
        <Trash2 :size="11" />
      </button>
    </template>

    <template #widgets>
      <div class="relative mt-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-ui-950">
        <!-- 图片预览（支持单张与多张画廊） -->
        <div v-if="hasImage" class="relative min-h-[48px] flex-1">
          <template v-if="imageList.length === 1">
            <img
              :src="imageSrc"
              alt="生成结果预览"
              class="block size-full cursor-zoom-in object-contain"
              @click.stop="openModal(imageSrc)"
            />
            <div
              class="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-4 text-[9px] text-white/70"
            >
              <span class="mono">IMAGE</span>
              <span v-if="data.elapsedMs" class="mono">{{ formatDuration(data.elapsedMs) }}</span>
            </div>
          </template>
          <div
            v-else
            class="nodrag nopan grid h-full max-h-[300px] grid-cols-2 gap-1.5 overflow-y-auto p-1.5"
            @mousedown.stop
            @wheel.stop
          >
            <button
              v-for="(url, idx) in imageList"
              :key="`${url}-${idx}`"
              class="group/img relative aspect-square overflow-hidden rounded-md bg-black/40"
              :title="`点击查看大图（第 ${idx + 1} 张）`"
              @click.stop="openModal(url)"
            >
              <img
                :src="url"
                :alt="`图片 ${idx + 1}`"
                loading="lazy"
                class="block size-full object-cover transition group-hover/img:scale-[1.03]"
              />
              <span
                class="mono absolute bottom-1 right-1 rounded bg-black/70 px-1 py-0.5 text-[8.5px] text-white/85"
              >
                #{{ idx + 1 }}
              </span>
            </button>
          </div>
        </div>

        <div v-else-if="videoSrc" class="relative min-h-[48px] flex-1 bg-black">
          <video
            :key="videoSrc"
            :src="videoSrc"
            controls
            class="nodrag nopan block size-full object-contain"
            @mousedown.stop
          />
        </div>

        <div
          v-else-if="audioSrc"
          class="flex min-h-[56px] flex-1 items-center justify-center px-2.5 py-2"
        >
          <audio :src="audioSrc" controls class="nodrag nopan h-8 w-full" @mousedown.stop />
        </div>

        <div
          v-else-if="hasInlineHtml && !showHtmlSource"
          class="group/prev nodrag nopan relative min-h-[180px] flex-1 overflow-hidden bg-white"
          :class="!data.height && 'h-[240px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div class="absolute right-1.5 top-1.5 z-10 flex items-center gap-1">
            <button
              class="nodrag nopan inline-flex h-5 items-center gap-1 rounded bg-black/70 px-1.5 text-[9.5px] text-white/90 backdrop-blur-sm transition hover:bg-black/90"
              title="下载 HTML 文件"
              @click.stop="downloadHtmlFile"
            >
              <span class="flex items-center justify-center"><Download :size="10" /></span>
              <span>下载</span>
            </button>
            <button
              class="nodrag nopan inline-flex h-5 items-center gap-1 rounded bg-black/70 px-1.5 text-[9.5px] text-white/90 backdrop-blur-sm transition hover:bg-black/90"
              title="切换查看源码 / 文本"
              @click.stop="showHtmlSource = true"
            >
              <Code2 :size="10" />
              <span>源码</span>
            </button>
            <button
              class="nodrag nopan grid size-5 place-items-center rounded bg-black/70 text-white/90 backdrop-blur-sm transition hover:bg-black/90"
              title="展开大窗预览 HTML"
              @click.stop="openModal(htmlFile?.source ?? null)"
            >
              <Maximize2 :size="10" />
            </button>
          </div>
          <HtmlFrame
            :key="htmlOutputUrl || htmlFile?.previewUrl || 'srcdoc'"
            :src="htmlOutputUrl || htmlFile?.previewUrl"
            :srcdoc="rawHtml ?? undefined"
            :title="htmlFile?.name || data.title || 'HTML 预览'"
            :fill="true"
          />
        </div>

        <!-- 纯文本编辑态：双击进入，失焦保存 -->
        <textarea
          v-else-if="editingText"
          ref="editTextareaEl"
          v-model="editDraft"
          class="nodrag nopan min-h-[120px] w-full flex-1 resize-none bg-transparent px-2.5 py-2 text-[11px] leading-[1.65] text-ui-100 focus:outline-none"
          :class="!data.height && 'h-[220px]'"
          spellcheck="false"
          @mousedown.stop
          @wheel.stop
          @blur="commitTextEdit"
          @keydown.escape.prevent="cancelTextEdit"
          @keydown.ctrl.enter.prevent="commitTextEdit"
          @keydown.meta.enter.prevent="commitTextEdit"
        />

        <div
          v-else-if="hasText"
          ref="scrollBox"
          class="group/prev md-preview nodrag nopan relative min-h-[48px] flex-1 select-text overflow-y-auto px-2.5 py-2 text-[11px] leading-[1.65] text-ui-200"
          :class="[!data.height && 'max-h-[260px]', isPlainTextEditable && 'cursor-text']"
          :title="isPlainTextEditable ? '双击编辑文本' : undefined"
          @mousedown.stop
          @wheel.stop
          @dblclick.stop="startTextEdit"
        >
          <div class="sticky float-right right-0 top-0 z-10 ml-1 flex items-center gap-1">
            <button
              v-if="hasInlineHtml"
              class="nodrag nopan inline-flex h-5 items-center gap-1 rounded bg-ui-850/90 px-1.5 text-[9.5px] text-accent-hi opacity-85 transition hover:opacity-100"
              title="切换渲染后的 HTML 预览"
              @click.stop="showHtmlSource = false"
            >
              <Globe :size="10" />
              <span>渲染</span>
            </button>
            <button
              class="nodrag nopan grid size-5 place-items-center rounded bg-ui-850/90 text-ui-400 opacity-75 transition hover:text-ui-100 group-hover/prev:opacity-100"
              title="展开大窗预览（文本与文件）"
              @click.stop="openModal()"
            >
              <Maximize2 :size="10" />
            </button>
          </div>

          <!-- 检测到的图片缩略图 -->
          <div
            v-if="parsedText.images.length > 0"
            class="mb-2 grid grid-cols-2 gap-1.5"
          >
            <button
              v-for="img in parsedText.images.slice(0, 4)"
              :key="img.id"
              class="relative aspect-[16/10] overflow-hidden rounded border border-line bg-black/30"
              :title="`点击预览：${img.name}`"
              @click.stop="openModal(img.source)"
            >
              <img
                :src="img.previewUrl"
                :alt="img.name"
                loading="lazy"
                class="size-full object-cover"
              />
              <span
                class="absolute inset-x-0 bottom-0 truncate bg-black/65 px-1 py-0.5 text-[8.5px] text-white/85"
              >
                {{ img.name }}
              </span>
            </button>
          </div>

          <!-- 检测到的其他文件 -->
          <div
            v-if="parsedText.otherFiles.length > 0"
            class="mb-2 flex flex-wrap gap-1"
          >
            <button
              v-for="file in parsedText.otherFiles.slice(0, 6)"
              :key="file.id"
              class="inline-flex max-w-full items-center gap-1 rounded border border-line bg-ui-900 px-1.5 py-0.5 text-[9.5px] text-ui-200 transition hover:border-accent/60"
              :title="`点击预览：${file.source}`"
              @click.stop="openModal(file.source)"
            >
              <Film v-if="file.kind === 'video'" :size="10" class="shrink-0 text-accent-hi" />
              <Music v-else-if="file.kind === 'audio'" :size="10" class="shrink-0 text-accent-hi" />
              <FileText v-else-if="file.kind === 'pdf'" :size="10" class="shrink-0 text-accent-hi" />
              <Globe v-else-if="file.kind === 'html'" :size="10" class="shrink-0 text-accent-hi" />
              <FileCode2 v-else-if="file.kind === 'text'" :size="10" class="shrink-0 text-accent-hi" />
              <Paperclip v-else :size="10" class="shrink-0 text-accent-hi" />
              <span class="truncate">{{ file.name }}</span>
            </button>
          </div>

          <div v-html="renderedHtml" />
          <span
            v-if="running"
            class="ml-0.5 inline-block h-[11px] w-[5px] animate-pulse rounded-[1px] bg-accent align-middle"
          />
        </div>

        <div
          v-else
          class="grid min-h-[48px] w-full flex-1 place-items-center"
          :class="!data.height && 'aspect-[4/3]'"
        >
          <div class="flex flex-col items-center gap-1.5 text-ui-600">
            <Eye :size="17" :stroke-width="1.7" />
            <span class="text-[10px]">{{ running ? '正在流式生成…' : '等待执行' }}</span>
          </div>
          <div v-if="running" class="shimmer pointer-events-none absolute inset-0" />
        </div>

        <!-- 文本字数统计 -->
        <div
          v-if="showTextCharCount"
          class="mono flex shrink-0 items-center justify-end bg-ui-950/90 px-2 py-0.5 text-[9.5px] text-ui-500"
        >
          <span>{{ textCharCount }} 字</span>
        </div>
      </div>

      <ResultPreviewModal
        :open="modalOpen"
        :title="data.title || '预览结果'"
        :entries="[{ id, title: data.title || '预览结果', content: modalContent }]"
        :initial-entry-id="id"
        :initial-asset-source="modalAssetSource"
        @close="modalOpen = false"
      />
    </template>
  </BaseNode>
</template>

<style scoped>
.md-preview :deep(h1),
.md-preview :deep(h2),
.md-preview :deep(h3),
.md-preview :deep(h4) {
  margin: 0.45em 0 0.25em;
  font-weight: 600;
  color: var(--color-ui-100);
  line-height: 1.35;
}
.md-preview :deep(h1) { font-size: 13px; }
.md-preview :deep(h2) { font-size: 12px; }
.md-preview :deep(h3),
.md-preview :deep(h4) { font-size: 11px; }
.md-preview :deep(p) {
  margin: 0.3em 0;
  word-break: break-word;
}
.md-preview :deep(ul),
.md-preview :deep(ol) {
  margin: 0.3em 0;
  padding-left: 1.25em;
}
.md-preview :deep(ul) { list-style: disc; }
.md-preview :deep(ol) { list-style: decimal; }
.md-preview :deep(li) { margin: 0.15em 0; }
.md-preview :deep(code) {
  border-radius: 4px;
  background: var(--overlay-soft);
  padding: 0.08em 0.32em;
  font-family: var(--font-mono);
  font-size: 10px;
}
.md-preview :deep(pre) {
  margin: 0.4em 0;
  overflow-x: auto;
  border-radius: 6px;
  background: var(--overlay-faint);
  padding: 0.5em 0.65em;
}
.md-preview :deep(pre code) {
  background: transparent;
  padding: 0;
}
.md-preview :deep(blockquote) {
  margin: 0.35em 0;
  border-left: 2px solid var(--color-accent);
  padding-left: 0.6em;
  color: var(--color-ui-400);
}
.md-preview :deep(hr) {
  margin: 0.5em 0;
  border: 0;
  border-top: 1px solid var(--color-line);
}
.md-preview :deep(a) {
  color: var(--color-accent-hi);
  text-decoration: underline;
}
</style>
