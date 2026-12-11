<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { renderMarkdown } from '@/utils/markdown'

const props = withDefaults(
  defineProps<{
    source: string
    streaming?: boolean
  }>(),
  {
    streaming: false,
  },
)

const settings = useSettingsStore()
const containerRef = ref<HTMLElement | null>(null)
const renderedHtml = ref('')
const previewImgUrl = ref<string | null>(null)
const previewVideoUrl = ref<string | null>(null)
let throttleTimer: ReturnType<typeof setTimeout> | null = null
let mermaidSeq = 0

function updateHtmlNow() {
  renderedHtml.value = renderMarkdown(props.source, settings.normalizedUrl)
  if (!props.streaming) {
    void nextTick(renderMermaidBlocks)
  }
}

function scheduleUpdate() {
  if (!props.streaming) {
    if (throttleTimer) {
      clearTimeout(throttleTimer)
      throttleTimer = null
    }
    updateHtmlNow()
    return
  }
  if (throttleTimer) return
  throttleTimer = setTimeout(() => {
    throttleTimer = null
    updateHtmlNow()
  }, 60)
}

let mermaidInitialized = false
async function renderMermaidBlocks() {
  const el = containerRef.value
  if (!el) return
  const nodes = el.querySelectorAll<HTMLElement>('.md-mermaid[data-mermaid]:not([data-mermaid-rendered])')
  if (nodes.length === 0) return

  try {
    const mermaidMod = await import('mermaid')
    const mermaid = mermaidMod.default
    if (!mermaidInitialized) {
      const isDark = !document.documentElement.classList.contains('light')
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: isDark ? 'dark' : 'default',
      })
      mermaidInitialized = true
    }
    for (const node of nodes) {
      const encoded = node.dataset.mermaid
      if (!encoded) continue
      node.dataset.mermaidRendered = '1'
      try {
        const code = decodeURIComponent(encoded)
        const id = `cf-mmd-${++mermaidSeq}`
        const { svg } = await mermaid.render(id, code)
        node.innerHTML = svg
      } catch {
        // Keep fallback code block on syntax error
      }
    }
  } catch {
    /* ignore mermaid load failure */
  }
}

async function onContainerClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null
  const img = target?.closest<HTMLImageElement>('img.md-img')
  if (img?.src) {
    e.stopPropagation()
    previewImgUrl.value = img.src
    return
  }
  const vidBtn = target?.closest<HTMLButtonElement>('button[data-md-video-preview]')
  if (vidBtn?.dataset.mdVideoPreview) {
    e.stopPropagation()
    previewVideoUrl.value = decodeURIComponent(vidBtn.dataset.mdVideoPreview)
    return
  }
  const btn = target?.closest<HTMLButtonElement>('button[data-md-copy]')
  if (!btn) return
  e.stopPropagation()
  const encoded = btn.dataset.mdCopy
  if (!encoded) return
  try {
    await navigator.clipboard.writeText(decodeURIComponent(encoded))
    const prev = btn.textContent
    btn.textContent = '已复制'
    btn.classList.add('is-copied')
    setTimeout(() => {
      btn.textContent = prev || '复制'
      btn.classList.remove('is-copied')
    }, 1200)
  } catch {
    /* ignore */
  }
}

watch(() => props.source, scheduleUpdate, { immediate: true })
watch(
  () => props.streaming,
  (isStreaming) => {
    if (!isStreaming) {
      if (throttleTimer) {
        clearTimeout(throttleTimer)
        throttleTimer = null
      }
      updateHtmlNow()
    }
  },
)

onMounted(() => {
  void nextTick(renderMermaidBlocks)
})

onBeforeUnmount(() => {
  if (throttleTimer) clearTimeout(throttleTimer)
})
</script>

<template>
  <!-- Markdown 渲染主体 -->
  <div
    ref="containerRef"
    class="md-prose break-words"
    @click="onContainerClick"
    v-html="renderedHtml"
  />
  <!-- 点击图片放大预览 -->
  <a-modal
    :open="Boolean(previewImgUrl)"
    :footer="null"
    :width="760"
    centered
    title="图片预览"
    @cancel="previewImgUrl = null"
  >
    <div v-if="previewImgUrl" class="flex justify-center">
      <img :src="previewImgUrl" alt="图片预览" class="max-h-[75vh] max-w-full rounded-lg object-contain" />
    </div>
  </a-modal>
  <!-- 点击视频放大预览 -->
  <a-modal
    :open="Boolean(previewVideoUrl)"
    :footer="null"
    :width="860"
    centered
    destroy-on-close
    title="视频预览"
    @cancel="previewVideoUrl = null"
  >
    <div v-if="previewVideoUrl" class="flex justify-center">
      <video
        :src="previewVideoUrl"
        controls
        autoplay
        playsinline
        class="max-h-[75vh] w-full rounded-lg bg-black object-contain"
      />
    </div>
  </a-modal>
</template>
