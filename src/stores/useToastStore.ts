import { acceptHMRUpdate, defineStore } from 'pinia'
import { ref } from 'vue'

export type ToastKind = 'info' | 'success' | 'error' | 'warning'

export interface Toast {
  id: number
  kind: ToastKind
  title: string
  detail?: string
}

let seq = 0

export const useToastStore = defineStore('toast', () => {
  const toasts = ref<Toast[]>([])

  function push(kind: ToastKind, title: string, detail?: string, ttl = 3400) {
    const id = ++seq
    toasts.value = [...toasts.value, { id, kind, title, detail }].slice(-4)
    if (ttl > 0) window.setTimeout(() => dismiss(id), ttl)
    return id
  }

  function dismiss(id: number) {
    toasts.value = toasts.value.filter((toast) => toast.id !== id)
  }

  return { toasts, push, dismiss }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useToastStore, import.meta.hot))
}
