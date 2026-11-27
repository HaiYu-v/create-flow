<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Braces,
  ChevronDown,
  Cloud,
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
const canRun = computed(() => Boolean(projects.active) || running.value)

function runTask() {
  task.run()
}
const badgeStatus = computed<'success' | 'error' | 'warning'>(() => {
  if (settings.serverOnline === true) return 'success'
  if (settings.serverOnline === false) return 'error'
  return 'warning'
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
    <a-tooltip v-if="graph.dirty" title="有未保存的修改">
      <span class="mr-1 size-1.5 rounded-full bg-warn" />
    </a-tooltip>

    <!-- execution backend -->
    <a-popover v-model:open="serverOpen" trigger="click" placement="bottomRight">
      <template #content>
        <div class="w-[280px]">
          <div>
            <label class="label-cap mb-1.5 block">服务地址</label>
            <div class="flex gap-1.5">
              <a-input
                v-model:value="settings.baseUrl"
                size="small"
                class="mono flex-1"
                spellcheck="false"
                placeholder="http://127.0.0.1:8188"
              />
              <a-button
                size="small"
                :loading="settings.checking"
                @click="testConnection"
              >
                <Zap v-if="!settings.checking" :size="11" />
                <span>测试</span>
              </a-button>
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
      </template>

      <a-button size="small" class="px-2">
        <a-badge :status="badgeStatus" />
        <Cloud :size="11" class="text-ui-400" />
        <span>云端服务</span>
        <ChevronDown :size="11" class="text-ui-500" />
      </a-button>
    </a-popover>

    <span class="mx-0.5" />

    <a-tooltip title="载入示例工作流">
      <a-button type="text" size="small" class="size-7 p-0" aria-label="载入示例工作流" @click="loadExample">
        <Sparkles :size="13" />
      </a-button>
    </a-tooltip>

    <a-tooltip title="保存当前流水线 (Ctrl+S)">
      <a-button type="text" size="small" class="size-7 p-0" aria-label="保存当前流水线" @click="save">
        <Save :size="13" />
      </a-button>
    </a-tooltip>

    <a-tooltip title="查看执行计划 (Ctrl+E)">
      <a-button type="text" size="small" class="size-7 p-0" aria-label="查看执行计划" @click="emit('open-json')">
        <Braces :size="13" />
      </a-button>
    </a-tooltip>

    <a-tooltip :title="running ? '取消执行' : '运行工作流 (Ctrl+Enter)'">
      <a-button
        size="small"
        class="ml-1 min-w-[90px]"
        :type="running ? 'default' : 'primary'"
        :danger="running"
        :disabled="!canRun"
        @click="runTask"
      >
        <template v-if="running">
          <Square :size="10" fill="currentColor" />
          <span>取消</span>
        </template>
        <template v-else>
          <Play :size="11" fill="currentColor" />
          <span>运行</span>
          <span class="mono text-[9px] opacity-70">⌘↵</span>
        </template>
      </a-button>
    </a-tooltip>
  </div>
</template>
