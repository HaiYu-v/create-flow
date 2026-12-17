<script setup lang="ts">
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import type { GraphNodeData } from '@/types/graph'

defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()
</script>

<template>
  <AgentNodeShell :id="id" :data="data" :selected="selected" :show-model-select="false" v-slot="{ model }">
    <!-- 智能体多轮对话面板 -->
    <AgentChatPanel
      :node-id="id"
      :node-title="data.title"
      :data="data"
      :model="model"
    />
  </AgentNodeShell>
</template>
