<script setup lang="ts">
import { computed } from 'vue'
import { Braces } from '@lucide/vue'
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
    return (target?.data.kind === 'json-preview' || target?.data.kind === 'json-cache') && e.targetHandle !== 'visualConfig'
  }),
)
</script>

<template>
  <!-- 继承 AgentNodeShell：复用执行模型、并发开关、工具浮窗与执行流程面板 -->
  <AgentNodeShell
    :id="id"
    :data="data"
    :selected="selected"
    show-model-label
    show-execution-log
    execution-log-placeholder="等待文本 / 图片 / 视频等输入并运行…"
  >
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
  </AgentNodeShell>
</template>
