<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * HTML 预览框（移植自 material-work/html-frame.vue）：
 * - fill 模式：iframe 自适应铺满容器；
 * - 固定画布模式：按设计尺寸（如 1920×1080）排版，再用 CSS `zoom` 等比缩放到容器里，保证文字锐利不发虚。
 * - 支持传入 `src`（如本地 /api/local-file?path=...）或 `srcdoc`（直接渲染 HTML 字符串）。
 */
const props = withDefaults(
  defineProps<{
    src?: string
    srcdoc?: string
    title?: string
    width?: number
    height?: number
    fill?: boolean
  }>(),
  { width: 1920, height: 1080, fill: true },
)

const box = ref<HTMLElement | null>(null)
const size = ref({ width: 0, height: 0 })

const scale = computed(() => {
  const { width, height } = size.value
  if (!width || !height || !props.width || !props.height) return 0
  return Math.min(width / props.width, height / props.height)
})

const frameStyle = computed(() => ({
  width: `${Math.max(props.width, 1)}px`,
  height: `${Math.max(props.height, 1)}px`,
  zoom: scale.value,
}))

let observer: ResizeObserver | undefined

onMounted(() => {
  const el = box.value
  if (!el) return
  size.value = { width: el.clientWidth, height: el.clientHeight }
  observer = new ResizeObserver((entries) => {
    const rect = entries[0]?.contentRect
    if (!rect) return
    size.value = { width: Math.round(rect.width), height: Math.round(rect.height) }
  })
  observer.observe(el)
})

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <!-- 自适应页面：直接铺满容器 -->
  <div v-if="props.fill" class="relative h-full w-full overflow-hidden bg-white">
    <iframe
      :src="props.src || undefined"
      :srcdoc="props.src ? undefined : props.srcdoc"
      :title="props.title || 'HTML 预览'"
      class="h-full w-full border-0"
      sandbox="allow-scripts allow-forms allow-same-origin"
      referrerpolicy="no-referrer"
    />
  </div>

  <!-- 固定画布：按设计尺寸渲染 + zoom 等比缩放到容器 -->
  <div
    v-else
    ref="box"
    class="relative flex h-full w-full items-center justify-center overflow-hidden bg-ui-950"
  >
    <iframe
      v-if="scale"
      :src="props.src || undefined"
      :srcdoc="props.src ? undefined : props.srcdoc"
      :title="props.title || 'HTML 预览'"
      class="shrink-0 border-0 bg-white shadow-lg"
      :style="frameStyle"
      sandbox="allow-scripts allow-forms allow-same-origin"
      referrerpolicy="no-referrer"
    />
  </div>
</template>
