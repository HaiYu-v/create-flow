<script setup lang="ts">
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

/** 收集接入「工具」口的子智能体及其已连入的系统提示词组件，供后端修改 */
function buildTunerExtraPayload() {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const targets: Array<{
    nodeId: string
    title: string
    kind: string
    promptNodeId?: string
    prompt: string
    agentDescription: string
  }> = []
  for (const e of graph.edges) {
    if (e.target !== props.id || e.targetHandle !== 'tools') continue
    const child = byId.get(e.source)
    if (!child || !NODE_DEFS[child.data.kind]?.isAgentBased) continue
    if (targets.some((t) => t.nodeId === child.id)) continue
    const promptEdge = graph.edges.find(
      (pe) =>
        pe.target === child.id &&
        pe.targetHandle === 'tools' &&
        byId.get(pe.source)?.data.kind === 'system-prompt',
    )
    const promptNode = promptEdge ? byId.get(promptEdge.source) : undefined
    targets.push({
      nodeId: child.id,
      title: child.data.title,
      kind: child.data.kind,
      ...(promptNode ? { promptNodeId: promptNode.id } : {}),
      prompt: String(promptNode?.data.widgets?.content ?? ''),
      agentDescription: String(child.data.widgets?.agentDescription ?? ''),
    })
  }
  return { tunerMode: { targets } }
}
</script>

<template>
  <AgentNodeShell :id="id" :data="data" :selected="selected" v-slot="{ model }">
    <!-- 提示词调优对话面板 -->
    <AgentChatPanel
      :node-id="id"
      :node-title="data.title"
      :data="data"
      :model="model"
      :extra-payload="buildTunerExtraPayload"
    />
  </AgentNodeShell>
</template>
