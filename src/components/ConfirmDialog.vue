<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { TriangleExclamationPoint } from '@lucide/vue'
import { useConfirmStore } from '@/stores/useConfirmStore'

const confirm = useConfirmStore()
const cancelButton = ref<HTMLButtonElement | null>(null)

watch(
  () => confirm.open,
  async (open) => {
    if (!open) return
    await nextTick()
    cancelButton.value?.focus()
  },
)

function onKeydown(event: KeyboardEvent) {
  if (!confirm.open) return
  if (event.key === 'Escape') {
    // Consume Escape so the canvas does not also clear its selection.
    event.stopImmediatePropagation()
    event.preventDefault()
    confirm.cancel()
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="confirm.open"
      class="fixed inset-0 z-[150] flex items-center justify-center bg-black/45 p-6"
      @click.self="confirm.cancel()"
    >
      <div
        class="animate-rise w-[368px] overflow-hidden rounded-2xl border border-line-strong bg-ui-850 shadow-float"
        role="alertdialog"
        aria-modal="true"
        :aria-label="confirm.title"
      >
        <div class="flex items-start gap-3 p-4">
          <span
            class="grid size-8 shrink-0 place-items-center rounded-full"
            :class="confirm.danger ? 'bg-danger/12 text-danger' : 'bg-accent/12 text-accent'"
          >
            <TriangleExclamationPoint :size="15" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="text-[13px] font-medium leading-snug text-ui-100">{{ confirm.title }}</div>
            <p v-if="confirm.message" class="mt-1 text-[11.5px] leading-relaxed text-ui-400">
              {{ confirm.message }}
            </p>
          </div>
        </div>

        <div class="flex justify-end gap-2 px-4 py-3">
          <button ref="cancelButton" class="btn min-w-[74px]" @click="confirm.cancel()">取消</button>
          <button
            class="btn min-w-[74px]"
            :class="confirm.danger ? 'btn-danger' : 'btn-primary'"
            @click="confirm.confirm()"
          >
            {{ confirm.confirmLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
