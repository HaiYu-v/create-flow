<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Braces,
  ChevronDown,
  Cloud,
  MessageSquareOff,
  Play,
  Save,
  Square,
  Zap,
} from '@lucide/vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { deleteAgentSession } from '@/services/agentApi'
import { nodeTraceStore } from '@/composables/useLivePatchEvents'
import { pingServer } from '@/services/cloudApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGoalTaskTreeStore } from '@/stores/useGoalTaskTreeStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'

const emit = defineEmits<{ (event: 'open-json'): void }>()

const confirm = useConfirmStore()
const goalTree = useGoalTaskTreeStore()
const graph = useGraphStore()
const projects = useProjectStore()
const task = useTaskStore()
const settings = useSettingsStore()
const toast = useToastStore()

const serverOpen = ref(false)

const running = computed(() => task.anyRunning)
const canRun = computed(() => Boolean(projects.active) || running.value)

function runTask() {
  task.run()
}
const badgeStatus = computed<'success' | 'error' | 'warning'>(() => {
  if (settings.serverOnline === true) return 'success'
  if (settings.serverOnline === false) return 'error'
  return 'warning'
})

async function clearAllAgentSessions() {
  const agentNodes = graph.nodes.filter(
    (n) =>
      NODE_DEFS[n.data.kind]?.isAgentBased === true ||
      n.data.kind === 'chat-agent' ||
      n.data.kind === 'agent' ||
      n.data.kind === 'cli-client' ||
      n.data.kind === 'storyboard' ||
      n.data.kind === 'canvas-storyboard' ||
      typeof n.data.widgets?.sessionsJson === 'string',
  )
  if (agentNodes.length === 0) {
    toast.push('info', '当前画布没有智能体、ReAct 或 Cli端 节点')
    return
  }
  const ok = await confirm.ask({
    title: '清空所有智能体会话？',
    message: `将清空当前画布 ${agentNodes.length} 个智能体、ReAct 与 Cli端 节点的会话记录、执行日志与运行输出，无法恢复。`,
    confirmLabel: '清空会话',
    danger: true,
  })
  if (!ok) return

  const now = Date.now()
  for (const node of agentNodes) {
    const hasSessions =
      node.data.kind === 'chat-agent' ||
      node.data.kind === 'storyboard' ||
      node.data.kind === 'canvas-storyboard' ||
      typeof node.data.widgets?.sessionsJson === 'string'

    if (hasSessions) {
      const raw = node.data.widgets?.sessionsJson
      if (typeof raw === 'string' && raw.trim()) {
        try {
          const parsed = JSON.parse(raw) as Array<{ id?: unknown }>
          if (Array.isArray(parsed)) {
            for (const s of parsed) {
              if (typeof s?.id === 'string' && s.id.trim()) {
                void deleteAgentSession(settings.normalizedUrl, s.id.trim()).catch(() => {})
              }
            }
          }
        } catch {
          /* ignore malformed sessionsJson */
        }
      }
      const freshId = `sess-${now}-${Math.random().toString(36).slice(2, 6)}`
      const initial = [{ id: freshId, title: '会话 1', messages: [], createdAt: now }]
      graph.updateWidget(node.id, 'sessionsJson', JSON.stringify(initial))
      graph.updateWidget(node.id, 'activeSessionId', freshId)
    }

    // 同步清理 ReAct 及所有智能体派生节点的后端会话、执行日志与输出缓存
    void deleteAgentSession(settings.normalizedUrl, `${node.id}-agent`).catch(() => {})
    void deleteAgentSession(settings.normalizedUrl, `${node.id}-chat-agent`).catch(() => {})
    if (node.data.kind === 'cli-client') {
      graph.updateWidget(node.id, 'messagesJson', '[]')
      graph.updateWidget(node.id, 'lastResponse', '')
      graph.updateWidget(node.id, '__CLI_LIVE_STREAM__', '')
    }
    if (nodeTraceStore[node.id]) {
      delete nodeTraceStore[node.id]
    }
    if (node.data.kind === 'goal-agent') {
      graph.updateWidget(node.id, 'goalActive', false)
      graph.updateWidget(node.id, 'goalStatus', 'idle')
    }
    node.data = {
      ...node.data,
      previewText: '',
      outputs: undefined,
      error: undefined,
      state: 'idle',
      progress: 0,
    }
  }
  await goalTree.clearAll(settings.normalizedUrl)
  graph.touch()
  projects.syncActive(graph.toJSON())
  toast.push('success', '已清空所有智能体会话与计划树', `共重置 ${agentNodes.length} 个节点`)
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

    <!-- 清空所有智能体会话 -->
    <a-tooltip title="清空所有智能体会话">
      <a-button
        type="text"
        size="small"
        class="flex size-7 items-center justify-center p-0"
        aria-label="清空会话"
        @click="clearAllAgentSessions"
      >
        <MessageSquareOff :size="13" />
      </a-button>
    </a-tooltip>

    <a-tooltip title="保存当前流水线 (Ctrl+S)">
      <a-button type="text" size="small" class="flex size-7 items-center justify-center p-0" aria-label="保存当前流水线" @click="save">
        <Save :size="13" />
      </a-button>
    </a-tooltip>

    <a-tooltip title="查看执行计划 (Ctrl+E)">
      <a-button type="text" size="small" class="flex size-7 items-center justify-center p-0" aria-label="查看执行计划" @click="emit('open-json')">
        <Braces :size="13" />
      </a-button>
    </a-tooltip>

    <!-- 全局运行 / 停止所有运行 -->
    <a-tooltip :title="running ? '停止所有运行中的工作流与智能体' : '运行工作流 (Ctrl+Enter)'">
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
          <span>停止</span>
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
