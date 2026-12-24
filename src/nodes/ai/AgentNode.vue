<script setup lang="ts">
import { computed } from 'vue'
import { Braces } from '@lucide/vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

const requiresJsonOutput = computed(() =>
  graph.edges.some((e) => {
    if (e.source !== props.id) return false
    const target = graph.nodes.find((n) => n.id === e.target)
    return target?.data.kind === 'json-preview' && e.targetHandle !== 'visualConfig'
  }),
)
</script>

<template>
  <!-- ReAct 节点与智能体统一：无会话概念，每次收到消息自动开启新会话并清除旧会话 -->
  <AgentNodeShell
    :id="id"
    :data="data"
    :selected="selected"
    :show-model-select="false"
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

    <template #default="{ model }">
      <!-- 无会话对话面板（每次发消息自动重建新会话） -->
      <AgentChatPanel
        :node-id="id"
        :node-title="data.title"
        :data="data"
        :model="model"
        stateless
        placeholder="输入触发消息，每次发送都会开启全新会话…"
        empty-title="等待触发消息"
        empty-sub="每次收到消息都会清除旧记录并开启新会话执行"
      />
    </template>
  </AgentNodeShell>
</template>
