<script setup lang="ts">
defineProps<{
  title: string
  desc?: string
}>()
</script>

<template>
  <div class="flex items-center justify-between gap-6 py-3.5">
    <div class="min-w-0">
      <div class="text-[12.5px] leading-5 text-ui-100">{{ title }}</div>
      <div v-if="desc" class="mt-1 text-[11px] leading-[18px] text-ui-500">{{ desc }}</div>
    </div>
    <div class="flex shrink-0 items-center gap-2">
      <slot />
    </div>
  </div>
</template>
