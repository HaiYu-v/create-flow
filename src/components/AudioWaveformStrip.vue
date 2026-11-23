<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import WaveSurfer from 'wavesurfer.js'

const props = defineProps<{
  src: string
  height?: number
}>()

const el = ref<HTMLElement | null>(null)
let ws: WaveSurfer | null = null

function mountWave() {
  if (ws) {
    ws.destroy()
    ws = null
  }
  if (!el.value || !props.src) return
  try {
    ws = WaveSurfer.create({
      container: el.value,
      height: props.height ?? 28,
      waveColor: 'rgba(247, 173, 49, 0.72)',
      progressColor: 'rgba(247, 173, 49, 0.95)',
      cursorWidth: 0,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      interact: false,
      normalize: true,
    })
    void ws.load(props.src).catch(() => {
      /* ignore unreachable audio */
    })
  } catch {
    /* ignore */
  }
}

onMounted(mountWave)
watch(() => props.src, mountWave)
onBeforeUnmount(() => {
  if (ws) {
    ws.destroy()
    ws = null
  }
})
</script>

<template>
  <div ref="el" class="pointer-events-none size-full overflow-hidden opacity-90" />
</template>
