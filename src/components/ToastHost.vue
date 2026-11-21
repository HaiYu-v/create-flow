<script setup lang="ts">
import {
  CircleCheck,
  CircleExclamationPoint,
  Info,
  TriangleExclamationPoint,
  X,
} from '@lucide/vue'
import { useToastStore } from '@/stores/useToastStore'
import type { ToastKind } from '@/stores/useToastStore'

const toast = useToastStore()

const ICONS = {
  info: Info,
  success: CircleCheck,
  error: CircleExclamationPoint,
  warning: TriangleExclamationPoint,
} as const

const TONE: Record<ToastKind, string> = {
  info: 'text-ui-300',
  success: 'text-success',
  error: 'text-danger',
  warning: 'text-accent-hi',
}
</script>

<template>
  <div class="pointer-events-none fixed bottom-9 right-3 z-[120] flex w-[304px] flex-col gap-2">
    <TransitionGroup
      enter-active-class="transition duration-150 ease-out"
      enter-from-class="opacity-0 translate-y-1"
      leave-active-class="transition duration-100 ease-in"
      leave-to-class="opacity-0"
    >
      <div
        v-for="item in toast.toasts"
        :key="item.id"
        class="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-line-strong bg-ui-800 p-2.5 shadow-float backdrop-blur"
      >
        <component
          :is="ICONS[item.kind]"
          :size="13"
          class="mt-[1px] shrink-0"
          :class="TONE[item.kind]"
        />
        <div class="min-w-0 flex-1">
          <div class="text-[11px] font-medium leading-snug text-ui-100">{{ item.title }}</div>
          <div v-if="item.detail" class="mt-0.5 break-words text-[10px] leading-snug text-ui-400">
            {{ item.detail }}
          </div>
        </div>
        <button
          class="grid size-4 shrink-0 place-items-center rounded text-ui-500 transition hover:text-ui-100"
          @click="toast.dismiss(item.id)"
        >
          <X :size="10" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>
