<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { Terminal, Trash, X } from '@lucide/vue'
import { useTaskStore } from '@/stores/useTaskStore'

const task = useTaskStore()
const body = ref<HTMLElement | null>(null)

const LEVEL_LABEL: Record<string, string> = {
  info: 'INFO',
  ok: 'OK',
  warn: 'WARN',
  error: 'ERR',
  run: 'RUN',
}

const LEVEL_CLASS: Record<string, string> = {
  info: 'text-ui-500',
  ok: 'text-success',
  warn: 'text-warn',
  error: 'text-danger',
  run: 'text-accent-hi',
}

watch(
  () => task.logs.length,
  async () => {
    await nextTick()
    if (body.value) body.value.scrollTop = body.value.scrollHeight
  },
)

watch(
  () => task.logOpen,
  async (open) => {
    if (!open) return
    await nextTick()
    if (body.value) body.value.scrollTop = body.value.scrollHeight
  },
)
</script>

<template>
  <section class="flex h-[172px] shrink-0 flex-col bg-ui-900">
    <header class="flex h-8 shrink-0 items-center gap-2 px-3">
      <Terminal :size="11" class="text-ui-400" />
      <span class="label-cap">执行日志</span>
      <span class="mono rounded bg-ui-800 px-1.5 py-[1px] text-[9px] text-ui-400">
        {{ task.logs.length }}
      </span>
      <span v-if="task.taskId" class="mono truncate text-[9px] text-ui-500">
        任务 {{ task.taskId.slice(0, 8) }}
      </span>
      <div class="ml-auto flex items-center gap-1">
        <button
          class="grid size-5 place-items-center rounded text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
          title="清空日志"
          @click="task.logs = []"
        >
          <Trash :size="10" />
        </button>
        <button
          class="grid size-5 place-items-center rounded text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
          title="收起"
          @click="task.logOpen = false"
        >
          <X :size="11" />
        </button>
      </div>
    </header>

    <div ref="body" class="min-h-0 flex-1 overflow-y-auto py-1 font-mono text-[10px]">
      <div v-if="task.logs.length === 0" class="flex h-full items-center justify-center text-ui-600">
        暂无日志 · 点击右上角「运行」开始
      </div>
      <div
        v-for="entry in task.logs"
        :key="entry.id"
        class="flex items-baseline gap-2 px-3 py-[1.5px] transition hover:bg-[var(--overlay-faint)]"
      >
        <span class="shrink-0 text-ui-600">{{ entry.at }}</span>
        <span class="w-7 shrink-0 text-[9px] font-semibold" :class="LEVEL_CLASS[entry.level]">
          {{ LEVEL_LABEL[entry.level] }}
        </span>
        <span class="min-w-0 break-all text-ui-200">{{ entry.text }}</span>
      </div>
    </div>
  </section>
</template>
