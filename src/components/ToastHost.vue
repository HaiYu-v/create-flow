<script setup lang="ts">
import { useToastStore } from '@/stores/useToastStore'

const toast = useToastStore()
</script>

<template>
  <div class="pointer-events-none fixed bottom-9 right-3 z-[2000] flex w-[320px] flex-col gap-2">
    <TransitionGroup
      enter-active-class="transition duration-150 ease-out"
      enter-from-class="opacity-0 translate-y-1"
      leave-active-class="transition duration-100 ease-in"
      leave-to-class="opacity-0"
    >
      <div
        v-for="item in toast.toasts"
        :key="item.id"
        class="pointer-events-auto shadow-float"
      >
        <a-alert
          :type="item.kind"
          :message="item.title"
          :description="item.detail || undefined"
          show-icon
          closable
          @close="toast.dismiss(item.id)"
        />
      </div>
    </TransitionGroup>
  </div>
</template>
