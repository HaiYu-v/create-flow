<script setup lang="ts">
import { computed, ref } from 'vue'
import { Braces, Check, Copy } from '@lucide/vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

const systemPrompt = computed({
  get: () => String(props.data.widgets.systemPrompt ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'systemPrompt', v),
})

const requiresJsonOutput = computed(() =>
  graph.edges.some((e) => {
    if (e.source !== props.id) return false
    const target = graph.nodes.find((n) => n.id === e.target)
    return target?.data.kind === 'json-preview' && e.targetHandle !== 'visualConfig'
  }),
)

// ReAct 作为单轮智能体：仅展示本轮执行流程日志，最终结果由下游预览组件查看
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
  <AgentNodeShell :id="id" :data="data" :selected="selected" show-model-label>
    <template #header-extra>
      <span
        v-if="requiresJsonOutput"
        class="inline-flex shrink-0 items-center gap-0.5 rounded bg-teal-500/15 px-1.5 py-[1px] text-[9px] text-teal-300"
        title="下游已接入「JSON 预览」，执行时将强制要求模型输出严格合法 JSON"
      >
        <Braces :size="9" />
        <span>强制 JSON</span>
      </span>
    </template>

    <template #default="{ statusLabel }">
      <!-- 系统提示词输入（写入系统消息） -->
      <div class="nodrag nopan shrink-0" @mousedown.stop>
        <a-textarea
          v-model:value="systemPrompt"
          :rows="2"
          size="small"
          spellcheck="false"
          placeholder="系统提示词（可选，将写入系统消息）"
          @wheel.stop
        />
      </div>

      <!-- 单轮执行情况日志 -->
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
            等待文本 / 图片 / 视频等输入并运行…
          </div>
        </div>
      </div>
    </template>
  </AgentNodeShell>
</template>
