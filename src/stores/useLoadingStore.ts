import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

/**
 * 全局顶部请求进度条状态：
 * - 120ms 内的快速请求不显示，避免闪烁
 * - 成功 / 业务失败 / 网络异常均需调用 done()
 */
export const useLoadingStore = defineStore('loading', () => {
  const pending = ref(0)
  const visible = ref(false)
  const progress = ref(0)

  let delayTimer: number | null = null
  let trickleTimer: number | null = null
  let hideTimer: number | null = null

  function clearTimers() {
    if (delayTimer !== null) {
      window.clearTimeout(delayTimer)
      delayTimer = null
    }
    if (trickleTimer !== null) {
      window.clearInterval(trickleTimer)
      trickleTimer = null
    }
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer)
      hideTimer = null
    }
  }

  function start() {
    pending.value += 1
    if (pending.value > 1) return

    if (hideTimer !== null) {
      window.clearTimeout(hideTimer)
      hideTimer = null
    }
    if (delayTimer !== null) window.clearTimeout(delayTimer)

    delayTimer = window.setTimeout(() => {
      delayTimer = null
      if (pending.value <= 0) return
      visible.value = true
      progress.value = 18
      if (trickleTimer !== null) window.clearInterval(trickleTimer)
      trickleTimer = window.setInterval(() => {
        if (progress.value < 88) {
          progress.value = Math.min(88, progress.value + (90 - progress.value) * 0.16)
        }
      }, 180)
    }, 120)
  }

  function done() {
    pending.value = Math.max(0, pending.value - 1)
    if (pending.value > 0) return

    if (delayTimer !== null) {
      window.clearTimeout(delayTimer)
      delayTimer = null
    }
    if (trickleTimer !== null) {
      window.clearInterval(trickleTimer)
      trickleTimer = null
    }

    if (!visible.value) return
    progress.value = 100
    hideTimer = window.setTimeout(() => {
      visible.value = false
      progress.value = 0
      hideTimer = null
    }, 220)
  }

  function reset() {
    pending.value = 0
    visible.value = false
    progress.value = 0
    clearTimers()
  }

  const active = computed(() => visible.value)

  return {
    pending,
    visible,
    progress,
    active,
    start,
    done,
    reset,
  }
})
