import { acceptHMRUpdate, defineStore } from 'pinia'
import { ref } from 'vue'

interface ConfirmOptions {
  title: string
  message?: string
  confirmLabel?: string
  danger?: boolean
}

/**
 * One shared confirmation dialog. `ask()` resolves to the user's choice, so
 * call sites can stay linear: `if (await confirm.ask(...)) remove()`.
 */
export const useConfirmStore = defineStore('confirm', () => {
  const open = ref(false)
  const title = ref('')
  const message = ref('')
  const confirmLabel = ref('删除')
  const danger = ref(true)

  let resolver: ((value: boolean) => void) | null = null

  function settle(value: boolean) {
    open.value = false
    resolver?.(value)
    resolver = null
  }

  function ask(options: ConfirmOptions): Promise<boolean> {
    // A second request while one is open: dismiss the first as cancelled.
    resolver?.(false)
    title.value = options.title
    message.value = options.message ?? ''
    confirmLabel.value = options.confirmLabel ?? '删除'
    danger.value = options.danger ?? true
    open.value = true
    return new Promise<boolean>((resolve) => {
      resolver = resolve
    })
  }

  function confirm() {
    settle(true)
  }

  function cancel() {
    settle(false)
  }

  return { open, title, message, confirmLabel, danger, ask, confirm, cancel }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useConfirmStore, import.meta.hot))
}
