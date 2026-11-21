<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Braces,
  ChevronDown,
  Cloud,
  LoaderCircle,
  Play,
  Save,
  Sparkles,
  Square,
  Zap,
} from '@lucide/vue'
import { pingServer } from '@/services/cloudApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'

const emit = defineEmits<{ (event: 'open-json'): void }>()

const graph = useGraphStore()
const projects = useProjectStore()
const task = useTaskStore()
const settings = useSettingsStore()
const toast = useToastStore()

const serverOpen = ref(false)

const running = computed(() => task.status === 'running')
const statusDot = computed(() => {
  if (settings.serverOnline === true) return 'bg-success'
  if (settings.serverOnline === false) return 'bg-danger'
  return 'bg-warn'
})

function loadExample() {
  graph.loadExample()
  toast.push('info', '已载入示例工作流', 'lighthouse-xl · 4 个节点')
}

function save() {
  projects.flush()
  toast.push('success', '流水线已保存', '项目组已更新')
}

async function testConnection() {
  settings.checking = true
  const result = await pingServer(settings.normalizedUrl)
  settings.checking = false
  settings.serverOnline = result.ok
  settings.serverDetail = result.detail
  toast.push(
    result.ok ? 'success' : 'error',
    result.ok ? '服务连接正常' : '无法连接服务',
    result.detail,
  )
}
</script>

<template>
  <div class="relative z-30 flex shrink-0 items-center gap-1 pl-1">
    <span
      v-if="graph.dirty"
      class="mr-1 size-1.5 rounded-full bg-warn"
      title="有未保存的修改"
    />

    <!-- execution backend -->
    <div class="relative">
      <button
        class="chip h-7 cursor-pointer gap-1.5 pl-2 pr-1.5 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
        @click="serverOpen = !serverOpen"
      >
        <span class="size-1.5 rounded-full" :class="statusDot" />
        <Cloud :size="11" class="text-ui-500" />
        <span>云端服务</span>
        <ChevronDown :size="11" class="text-ui-600" />
      </button>

      <div v-if="serverOpen" class="fixed inset-0 z-40" @click="serverOpen = false" />

      <div
        v-if="serverOpen"
        class="animate-rise absolute right-0 top-9 z-50 w-[292px] rounded-xl border border-line-strong bg-ui-850 p-3 shadow-float"
      >
        <div>
          <label class="label-cap mb-1.5 block">服务地址</label>
          <div class="flex gap-1.5">
            <input
              v-model="settings.baseUrl"
              class="field mono h-8 flex-1 text-[10.5px]"
              spellcheck="false"
              placeholder="http://127.0.0.1:8188"
            />
            <button
              class="btn h-8 px-2.5"
              :disabled="settings.checking"
              @click="testConnection"
            >
              <LoaderCircle v-if="settings.checking" :size="11" class="animate-spin-slow" />
              <Zap v-else :size="11" />
              测试
            </button>
          </div>
        </div>

        <div class="mt-2.5 rounded-lg border border-line bg-ui-950/70 px-2.5 py-2">
          <div class="label-cap mb-1">MCP 协作端点</div>
          <div class="mono select-all truncate text-[10px] text-ui-300">
            {{ settings.normalizedUrl }}/mcp
          </div>
          <p class="mt-1 text-[9.5px] leading-relaxed text-ui-500">
            外部 Agent 接入此 MCP 地址即可认领并完成等待中的节点。
          </p>
        </div>
      </div>
    </div>

    <span class="mx-0.5" />

    <button
      class="grid size-7 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
      title="载入示例工作流"
      aria-label="载入示例工作流"
      @click="loadExample"
    >
      <Sparkles :size="13" />
    </button>
    <button
      class="grid size-7 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
      title="保存当前流水线 (Ctrl+S)"
      aria-label="保存当前流水线"
      @click="save"
    >
      <Save :size="13" />
    </button>
    <button
      class="grid size-7 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
      title="查看执行计划 (Ctrl+E)"
      aria-label="查看执行计划"
      @click="emit('open-json')"
    >
      <Braces :size="13" />
    </button>

    <button
      class="btn ml-1 h-7 min-w-[92px]"
      :class="running ? 'border-danger/40 bg-danger/10 text-danger' : 'btn-primary'"
      :title="running ? '取消执行' : '运行工作流 (Ctrl+Enter)'"
      :disabled="!projects.active && !running"
      @click="task.run()"
    >
      <template v-if="running">
        <Square :size="10" fill="currentColor" />
        取消
      </template>
      <template v-else>
        <Play :size="11" fill="currentColor" />
        运行
        <span class="mono ml-0.5 text-[9px] opacity-60">⌘↵</span>
      </template>
    </button>
  </div>
</template>
