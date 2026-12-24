<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ChevronUp, Terminal } from '@lucide/vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { formatDuration } from '@/utils/format'

const graph = useGraphStore()
const task = useTaskStore()
const settings = useSettingsStore()

const now = ref(Date.now())
let timer: number | null = null

onMounted(() => {
  timer = window.setInterval(() => (now.value = Date.now()), 500)
})
onBeforeUnmount(() => {
  if (timer) window.clearInterval(timer)
})

const running = computed(() => task.anyRunning)
const elapsed = computed(() => {
  if (!task.startedAt) return 0
  return (task.finishedAt ?? now.value) - task.startedAt
})

const dotClass = computed(() => {
  if (task.anyRunning) return 'bg-accent'
  if (task.status === 'success') return 'bg-success'
  if (task.status === 'error') return 'bg-danger'
  return 'bg-ui-600'
})

const serverText = computed(() => {
  if (settings.serverOnline === true) return '服务在线'
  if (settings.serverOnline === false) return '服务离线'
  return '连接中'
})
const serverDot = computed(() => {
  if (settings.serverOnline === true) return 'bg-success'
  if (settings.serverOnline === false) return 'bg-danger'
  return 'bg-warn'
})
const errorLogCount = computed(() => task.logs.filter((l) => l.level === 'error').length)
</script>

<template>
  <footer
    class="flex h-7 shrink-0 items-center gap-3 bg-ui-900 px-3 text-[10px]"
  >
    <div class="flex items-center gap-1.5">
      <span class="size-1.5 rounded-full" :class="[dotClass, running && 'animate-pulse']" />
      <span class="max-w-56 truncate text-ui-300" :title="task.statusLabel">{{ task.statusLabel }}</span>
      <span v-if="task.startedAt" class="mono text-ui-600">{{ formatDuration(elapsed) }}</span>
    </div>

    <div v-if="running || task.status === 'success'" class="flex items-center gap-2">
      <div class="h-[3px] w-36 overflow-hidden rounded-full bg-[var(--overlay-strong)]">
        <div
          class="h-full rounded-full bg-accent transition-[width] duration-200"
          :style="{ width: `${task.progress}%` }"
        />
      </div>
      <span class="mono text-ui-500">{{ Math.round(task.progress) }}%</span>
    </div>

    <div v-else-if="task.errorMessage" class="truncate text-danger">
      {{ task.errorMessage }}
    </div>

    <div class="ml-auto flex items-center gap-3">
      <span class="mono text-ui-600">
        {{ graph.stats.nodes }} 节点 · {{ graph.stats.edges }} 连线
      </span>
      <span class="flex items-center gap-1.5 text-ui-400">
        <span class="size-1.5 rounded-full" :class="serverDot" />
        <span class="text-[10.5px]">{{ serverText }}</span>
      </span>
      <button
        class="flex items-center justify-center gap-1 rounded-md px-1.5 py-0.5 text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
        @click="task.logOpen = !task.logOpen"
      >
        <Terminal :size="10" />
        <span>日志</span>
        <span
          v-if="errorLogCount > 0"
          class="mono rounded bg-danger/20 px-1 text-[9.5px] font-medium text-danger"
        >
          {{ errorLogCount }}
        </span>
        <ChevronUp
          :size="9"
          class="transition-transform"
          :class="task.logOpen ? 'rotate-180' : ''"
        />
      </button>
    </div>
  </footer>
</template>
