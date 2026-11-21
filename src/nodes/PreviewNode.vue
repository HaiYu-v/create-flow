<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Eye } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import { formatDuration } from '@/utils/format'
import { renderMarkdown } from '@/utils/markdown'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const scrollBox = ref<HTMLElement | null>(null)
const running = computed(() => props.data.state === 'running')
const hasImage = computed(() => Boolean(props.data.preview || props.data.outputs?.IMAGE))
const imageSrc = computed(() => props.data.preview || props.data.outputs?.IMAGE || '')
const audioSrc = computed(() => props.data.outputs?.AUDIO || '')
const videoSrc = computed(() => props.data.outputs?.VIDEO || '')
const hasText = computed(() => Boolean(props.data.previewText))
const renderedHtml = computed(() => renderMarkdown(props.data.previewText ?? ''))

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
    <template #widgets>
      <div class="relative mt-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-ui-950">
        <div v-if="hasImage" class="relative min-h-[48px] flex-1">
          <img
            :src="imageSrc"
            alt="生成结果预览"
            class="block size-full object-contain"
          />
          <div
            class="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-4 text-[9px] text-white/70"
          >
            <span class="mono">IMAGE</span>
            <span v-if="data.elapsedMs" class="mono">{{ formatDuration(data.elapsedMs) }}</span>
          </div>
        </div>

        <div v-else-if="videoSrc" class="relative min-h-[48px] flex-1 bg-black">
          <video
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
          v-else-if="hasText"
          ref="scrollBox"
          class="md-preview nodrag nopan min-h-[48px] flex-1 select-text overflow-y-auto px-2.5 py-2 text-[11px] leading-[1.65] text-ui-200"
          :class="!data.height && 'max-h-[260px]'"
          @mousedown.stop
          @wheel.stop
        >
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
      </div>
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
