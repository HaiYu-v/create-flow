<script setup lang="ts">
import { TriangleExclamationPoint } from '@lucide/vue'
import { useConfirmStore } from '@/stores/useConfirmStore'

const confirm = useConfirmStore()
</script>

<template>
  <a-modal
    :open="confirm.open"
    :width="396"
    :closable="false"
    centered
    :z-index="1030"
    :footer="null"
    @cancel="confirm.cancel()"
  >
    <div class="flex items-start gap-3 pt-1">
      <span
        class="grid size-8 shrink-0 place-items-center rounded-full"
        :class="confirm.danger ? 'bg-danger/12 text-danger' : 'bg-accent/12 text-accent'"
      >
        <TriangleExclamationPoint :size="15" />
      </span>
      <div class="min-w-0 flex-1">
        <div class="text-[13.5px] font-medium leading-snug text-ui-100">{{ confirm.title }}</div>
        <p v-if="confirm.message" class="mt-1 text-[11.5px] leading-relaxed text-ui-400">
          {{ confirm.message }}
        </p>
      </div>
    </div>

    <div class="mt-5 flex justify-end gap-2">
      <a-button @click="confirm.cancel()">取消</a-button>
      <a-button
        type="primary"
        :danger="confirm.danger"
        @click="confirm.confirm()"
      >
        {{ confirm.confirmLabel }}
      </a-button>
    </div>
  </a-modal>
</template>
