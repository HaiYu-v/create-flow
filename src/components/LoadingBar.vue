<script setup lang="ts">
import { useLoadingStore } from '@/stores/useLoadingStore'

const loading = useLoadingStore()
</script>

<template>
  <!-- 全局顶部 API 加载进度条 -->
  <div
    class="pointer-events-none fixed inset-x-0 top-0 z-[2500] h-[2px] overflow-hidden transition-opacity duration-200"
    :class="loading.visible ? 'opacity-100' : 'opacity-0'"
  >
    <div
      class="h-full bg-accent shadow-[0_0_8px_rgba(86,134,254,0.7)] transition-[width] duration-200 ease-out"
      :style="{ width: `${loading.progress}%` }"
    />
  </div>
</template>
