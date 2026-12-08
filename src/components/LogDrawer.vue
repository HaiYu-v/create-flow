<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Copy, Terminal, Trash, X } from '@lucide/vue'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'

const task = useTaskStore()
const toast = useToastStore()
const body = ref<HTMLElement | null>(null)
const levelFilter = ref<'all' | 'error'>('all')

const FILTER_OPTIONS = [
  { label: '全部', value: 'all' },
  { label: '仅错误', value: 'error' },
]

const LEVEL_LABEL: Record<string, string> = {
  info: '信息',
  ok: '完成',
  warn: '警告',
  error: '错误',
  run: '运行',
}

const LEVEL_COLOR: Record<string, string> = {
  info: 'default',
  ok: 'success',
  warn: 'warning',
  error: 'error',
  run: 'processing',
}

const visibleLogs = computed(() =>
  levelFilter.value === 'error'
    ? task.logs.filter((entry) => entry.level === 'error' || entry.level === 'warn')
    : task.logs,
)

async function copyLogs() {
  const text = visibleLogs.value.map((e) => `[${e.at}] [${e.level}] ${e.text}`).join('\n')
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    toast.push('success', '已复制日志内容')
  } catch {
    toast.push('error', '复制失败')
  }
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
  <!-- 底部执行日志抽屉 -->
  <section class="animate-rise flex h-[180px] shrink-0 flex-col bg-ui-900">
    <header class="flex h-8 shrink-0 items-center gap-2 bg-[var(--overlay-faint)] px-3">
      <span class="flex size-4 items-center justify-center text-ui-400">
        <Terminal :size="11" />
      </span>
      <span class="text-[11px] font-medium text-ui-200">执行日志</span>
      <span class="mono rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-400">
        {{ visibleLogs.length }}
      </span>
      <span v-if="task.taskId" class="mono truncate text-[10px] text-ui-500">
        任务 {{ task.taskId.slice(0, 8) }}
      </span>

      <div class="ml-auto flex items-center gap-1.5">
        <a-segmented
          v-model:value="levelFilter"
          :options="FILTER_OPTIONS"
          size="small"
        />
        <a-tooltip title="复制日志">
          <a-button
            type="text"
            size="small"
            class="size-6 p-0"
            :disabled="visibleLogs.length === 0"
            @click="copyLogs"
          >
            <Copy :size="11" />
          </a-button>
        </a-tooltip>
        <a-tooltip title="清空日志">
          <a-button type="text" size="small" class="size-6 p-0" @click="task.logs = []">
            <Trash :size="11" />
          </a-button>
        </a-tooltip>
        <a-tooltip title="收起">
          <a-button type="text" size="small" class="size-6 p-0" @click="task.logOpen = false">
            <X :size="12" />
          </a-button>
        </a-tooltip>
      </div>
    </header>

    <div ref="body" class="min-h-0 flex-1 overflow-y-auto py-1 font-mono text-[10.5px]">
      <div v-if="visibleLogs.length === 0" class="flex h-full items-center justify-center text-ui-500">
        {{ levelFilter === 'error' ? '暂无警告或错误日志' : '暂无日志，点击右上角「运行」开始' }}
      </div>
      <div
        v-for="entry in visibleLogs"
        :key="entry.id"
        class="flex items-baseline gap-2 px-3 py-[2px] transition-colors hover:bg-[var(--overlay-faint)]"
      >
        <span class="shrink-0 text-ui-500">{{ entry.at }}</span>
        <a-tag
          :color="LEVEL_COLOR[entry.level] ?? 'default'"
          class="rounded px-1 text-[9.5px] leading-[15px]"
        >
          {{ LEVEL_LABEL[entry.level] ?? entry.level }}
        </a-tag>
        <span class="min-w-0 break-all text-ui-200">{{ entry.text }}</span>
      </div>
    </div>
  </section>
</template>
