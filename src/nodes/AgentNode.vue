<script setup lang="ts">
import { computed, ref } from 'vue'
import { Bot, Braces, Check, Copy } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import { useReactNode } from '@/composables/useReactNode'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

const {
  textModelGroups,
  model,
  maxSteps,
  connectedTools,
  statusLabel,
  toolBadgeClass,
  getToolNote,
  setToolNote,
} = useReactNode(
  () => props.id,
  () => props.data,
  { toolHandles: ['tools'], defaultMaxSteps: 20, preferOnlineModel: true },
)

const requiresJsonOutput = computed(() =>
  graph.edges.some((e) => {
    if (e.source !== props.id) return false
    const target = graph.nodes.find((n) => n.id === e.target)
    return target?.data.kind === 'json-preview' && e.targetHandle !== 'visualConfig'
  }),
)

// 仅展示 ReAct 执行流程日志，最终结果由下游预览组件查看
const executionLog = computed(() => props.data.previewText ?? '')

const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

async function copyLog() {
  if (!executionLog.value) return
  try {
    await navigator.clipboard.writeText(executionLog.value)
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 1400)
  } catch {
    /* ignore */
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 执行模型 + 最大步数 -->
        <div class="grid shrink-0 grid-cols-[minmax(0,1fr)_54px] gap-1.5">
          <div>
            <div class="mb-0.5 flex items-center gap-1 text-[9px] text-ui-500">
              <Bot :size="9" />
              <span>执行模型</span>
            </div>
            <select
              v-model="model"
              class="nodrag nopan field h-[24px] w-full px-1.5 text-[10px]"
              @mousedown.stop
            >
              <option v-if="textModelGroups.length === 0" value="">未配置模型</option>
              <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
                <option v-for="m in group.models" :key="m.id" :value="m.id">
                  {{ m.name || m.id }}
                </option>
              </optgroup>
            </select>
          </div>
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">最大步数</div>
            <input
              type="number"
              min="2"
              max="50"
              step="1"
              :value="maxSteps"
              class="nodrag nopan field mono h-[24px] w-full px-1 text-center text-[10px]"
              @mousedown.stop
              @change="maxSteps = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
        </div>

        <!-- 已连接工具列表（支持为每个工具添加使用备注） -->
        <ReactToolList
          :tools="connectedTools"
          :tool-badge-class="toolBadgeClass"
          :get-tool-note="getToolNote"
          :set-tool-note="setToolNote"
        >
          <template #header-extra>
            <span
              v-if="requiresJsonOutput"
              class="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-[1px] text-emerald-400"
              title="下游已接入「JSON 预览」，已自动强制要求输出合法 JSON"
            >
              <Braces :size="8.5" />
              <span>强制 JSON</span>
            </span>
          </template>
        </ReactToolList>

        <!-- 执行情况（仅实时显示执行流程日志，最终结果交由下游预览组件查看） -->
        <div
          class="nodrag nopan flex flex-col overflow-hidden rounded-lg border border-line bg-ui-950/95"
          :class="data.height ? 'min-h-[96px] flex-1' : 'h-[168px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div class="flex shrink-0 items-center justify-between border-b border-line bg-ui-900/70 px-2 py-1 text-[9px] text-ui-400">
            <span class="mono">执行情况 · {{ statusLabel }}</span>
            <button
              v-if="executionLog"
              type="button"
              class="grid size-4 place-items-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              :title="copied ? '已复制' : '复制执行日志'"
              @click.stop="copyLog"
            >
              <Check v-if="copied" :size="9.5" class="text-emerald-400" />
              <Copy v-else :size="9.5" />
            </button>
          </div>
          <div class="min-h-0 flex-1 select-text overflow-auto px-2 py-1.5">
            <pre
              v-if="executionLog"
              class="mono m-0 whitespace-pre-wrap break-all text-[9.5px] leading-relaxed text-ui-200"
            >{{ executionLog }}</pre>
            <div
              v-else-if="data.error"
              class="text-[9.5px] leading-relaxed text-danger"
            >
              {{ data.error }}
            </div>
            <div v-else class="grid h-full place-items-center text-[9.5px] text-ui-600">
              等待任务输入并运行…
            </div>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
