<script setup lang="ts">
import { computed, ref } from 'vue'
import { Copy, FileText, FileUp, RefreshCw, X } from '@lucide/vue'
import { Spin as ASpin } from 'ant-design-vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { parseInputFile, parseInputFilePath } from '@/services/mediaApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const toast = useToastStore()

const filename = computed(() => String(props.data.widgets.filename ?? ''))
const filePath = computed(() => String(props.data.widgets.filePath ?? ''))
const pages = computed(() => Number(props.data.widgets.pages ?? 0))
const fileSize = computed(() => Number(props.data.widgets.size ?? 0))
const text = computed(() => String(props.data.widgets.text ?? ''))
const hasUpstream = computed(() => graph.edges.some((e) => e.target === props.id && e.targetHandle === 'file'))
const displayText = computed(() => text.value || (hasUpstream.value ? String(props.data.previewText ?? '') : ''))

const fileInputRef = ref<HTMLInputElement | null>(null)
const dragCounter = ref(0)
const isDragging = computed(() => dragCounter.value > 0)
const parsing = ref(false)
const parseError = ref('')

const hasFile = computed(() => Boolean(filename.value || filePath.value || displayText.value))

const sizeLabel = computed(() => {
  const bytes = fileSize.value
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
})

function triggerPick() {
  if (parsing.value) return
  fileInputRef.value?.click()
}

const SUPPORTED_EXT_RE = /\.(pdf|md|markdown|txt|srt)$/i

function isSupportedFile(file: File): boolean {
  if (SUPPORTED_EXT_RE.test(file.name)) return true
  const t = (file.type || '').toLowerCase()
  return (
    t === 'application/pdf' ||
    t === 'text/markdown' ||
    t === 'text/plain' ||
    t === 'application/x-subrip'
  )
}

async function handleFile(file: File) {
  if (!isSupportedFile(file)) {
    toast.push('warning', '请选择 PDF / MD / TXT / SRT 文件')
    return
  }
  parsing.value = true
  parseError.value = ''
  try {
    const res = await parseInputFile(settings.normalizedUrl, file)
    if (!res.ok) {
      parseError.value = res.error || '解析失败'
      toast.push('error', '文件解析失败', res.error)
      return
    }
    const extracted = res.text ?? ''
    graph.updateWidget(props.id, 'filename', res.filename || file.name)
    graph.updateWidget(props.id, 'filePath', res.filePath || '')
    graph.updateWidget(props.id, 'pages', res.pages ?? 0)
    graph.updateWidget(props.id, 'size', res.size ?? file.size)
    graph.updateWidget(props.id, 'text', extracted)

    if (!extracted.trim()) {
      toast.push('warning', '未提取到文本', '文件内容为空或无法识别')
    } else if ((res.pages ?? 0) > 0) {
      toast.push('success', '文件解析完成', `共 ${res.pages} 页，${extracted.length} 字`)
    } else {
      toast.push('success', '文件解析完成', `共 ${extracted.length} 字`)
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    parseError.value = msg
    toast.push('error', '文件解析失败', msg)
  } finally {
    parsing.value = false
  }
}

async function reparse() {
  if (parsing.value || !filePath.value) return
  parsing.value = true
  parseError.value = ''
  try {
    const res = await parseInputFilePath(settings.normalizedUrl, filePath.value)
    if (!res.ok) {
      parseError.value = res.error || '重新解析失败'
      toast.push('error', '重新解析失败', res.error)
      return
    }
    const extracted = res.text ?? ''
    graph.updateWidget(props.id, 'pages', res.pages ?? 0)
    graph.updateWidget(props.id, 'size', res.size ?? fileSize.value)
    graph.updateWidget(props.id, 'text', extracted)
    if (!extracted.trim()) {
      toast.push('warning', '未提取到文本', '文件内容为空或无法识别')
    } else if ((res.pages ?? 0) > 0) {
      toast.push('success', '已重新解析', `共 ${res.pages} 页，${extracted.length} 字`)
    } else {
      toast.push('success', '已重新解析', `共 ${extracted.length} 字`)
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    parseError.value = msg
    toast.push('error', '重新解析失败', msg)
  } finally {
    parsing.value = false
  }
}

function clearFile() {
  parseError.value = ''
  graph.updateWidget(props.id, 'filename', '')
  graph.updateWidget(props.id, 'filePath', '')
  graph.updateWidget(props.id, 'pages', 0)
  graph.updateWidget(props.id, 'size', 0)
  graph.updateWidget(props.id, 'text', '')
}

async function copyText() {
  if (!displayText.value) return
  try {
    await navigator.clipboard.writeText(displayText.value)
    toast.push('success', '已复制文本')
  } catch {
    toast.push('error', '复制失败')
  }
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const picked = input.files?.[0]
  input.value = ''
  if (picked) void handleFile(picked)
}

function onDragEnter(e: DragEvent) {
  if (!e.dataTransfer?.types?.includes('Files')) return
  dragCounter.value += 1
}

function onDragOver(e: DragEvent) {
  if (!e.dataTransfer?.types?.includes('Files')) return
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
}

function onDragLeave() {
  dragCounter.value = Math.max(0, dragCounter.value - 1)
}

function onDrop(e: DragEvent) {
  dragCounter.value = 0
  const dropped = e.dataTransfer?.files?.[0]
  if (dropped) void handleFile(dropped)
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <!-- 隐藏的文件选择器 -->
      <input
        ref="fileInputRef"
        type="file"
        accept=".pdf,.md,.markdown,.txt,.srt,application/pdf,text/markdown,text/plain,application/x-subrip"
        class="hidden"
        @change="onFileChange"
      />

      <!-- 拖拽与内容主区域 -->
      <div
        class="nodrag nopan relative mt-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg transition"
        :class="isDragging ? 'ring-2 ring-accent/80 bg-accent/10' : ''"
        @dragenter.prevent.stop="onDragEnter"
        @dragover.prevent.stop="onDragOver"
        @dragleave.prevent.stop="onDragLeave"
        @drop.prevent.stop="onDrop"
      >
        <!-- 解析加载遮罩 -->
        <div
          v-if="parsing"
          class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-lg bg-ui-950/75 backdrop-blur-[1px]"
        >
          <a-spin size="small" />
          <span class="text-[10px] text-ui-300">正在解析文件…</span>
        </div>

        <!-- 拖拽覆盖提示 -->
        <div
          v-if="isDragging"
          class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 rounded-lg bg-accent/15 text-accent-hi"
        >
          <FileUp :size="18" />
          <span class="text-[10px] font-medium">松开解析文件</span>
        </div>

        <!-- 空状态：点击或拖入文件 -->
        <button
          v-if="!hasFile"
          type="button"
          class="nodrag nopan flex min-h-[96px] w-full flex-1 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg bg-[var(--overlay-faint)] px-3 py-4 text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-200"
          @mousedown.stop
          @click.stop="triggerPick"
        >
          <span class="flex size-8 items-center justify-center rounded-lg bg-accent/15 text-accent-hi">
            <FileUp :size="16" :stroke-width="1.8" />
          </span>
          <span class="text-[10.5px] font-medium text-ui-200">{{ hasUpstream ? '已接入上游文件' : '点击选择或拖入文件' }}</span>
          <span class="text-[9px] text-ui-500">{{ hasUpstream ? '运行后解析 · 支持 PDF / MD / TXT / SRT' : '支持 PDF / MD / TXT / SRT' }}</span>
        </button>

        <!-- 已加载状态：文件信息 + 文本预览 -->
        <div v-else class="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden">
          <!-- 文件信息栏与操作按钮 -->
          <div class="flex shrink-0 items-center gap-1.5 rounded-lg bg-ui-950/60 px-2 py-1.5">
            <span class="flex size-5 shrink-0 items-center justify-center rounded bg-accent/15 text-accent-hi">
              <FileText :size="11" />
            </span>
            <div class="min-w-0 flex-1">
              <div class="truncate text-[10px] font-medium text-ui-100" :title="filename || '上游文件输出'">
                {{ filename || (hasUpstream ? '上游文件输出' : '已解析文档') }}
              </div>
              <div class="truncate text-[8.5px] text-ui-500">
                <span v-if="pages > 0">{{ pages }} 页</span>
                <span v-if="pages > 0 && sizeLabel"> · </span>
                <span v-if="sizeLabel">{{ sizeLabel }}</span>
                <span v-if="(pages > 0 || sizeLabel) && displayText"> · </span>
                <span v-if="displayText">{{ displayText.length }} 字</span>
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-0.5">
              <button
                v-if="displayText"
                type="button"
                class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                title="复制文本"
                @mousedown.stop
                @click.stop="copyText"
              >
                <Copy :size="10" />
              </button>
              <button
                v-if="filePath"
                type="button"
                class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
                title="重新解析"
                @mousedown.stop
                @click.stop="reparse"
              >
                <RefreshCw :size="10" />
              </button>
              <button
                type="button"
                class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
                title="更换文件"
                @mousedown.stop
                @click.stop="triggerPick"
              >
                <FileUp :size="10" />
              </button>
              <button
                type="button"
                class="flex size-5 items-center justify-center rounded text-ui-500 transition hover:bg-danger/20 hover:text-danger"
                title="清空"
                @mousedown.stop
                @click.stop="clearFile"
              >
                <X :size="10.5" />
              </button>
            </div>
          </div>

          <!-- 文本预览区域 -->
          <div
            v-if="displayText"
            class="nodrag nopan min-h-[56px] flex-1 select-text overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-ui-950/45 px-2 py-1.5 text-[9.5px] leading-relaxed text-ui-200"
            :class="!data.height && 'max-h-[180px]'"
            @mousedown.stop
            @wheel.stop
          >
            {{ displayText }}
          </div>
          <div
            v-else
            class="flex min-h-[48px] flex-1 items-center justify-center rounded-lg bg-ui-950/40 px-2 text-center text-[9.5px] text-amber-400/90"
          >
            {{ parseError || '未提取到文本（文件内容为空或无法识别）' }}
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
