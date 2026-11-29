<script setup lang="ts">
import BaseNode from './BaseNode.vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import { useReactNode } from '@/composables/useReactNode'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

// 继承公共 ReAct 能力（模型选择、最大步数、已连接工具与工具备注）
const {
  textModelGroups,
  model,
  maxSteps,
  connectedTools,
  toolBadgeClass,
  getToolNote,
  setToolNote,
} = useReactNode(
  () => props.id,
  () => props.data,
  { toolHandles: ['tools'], defaultMaxSteps: 20, preferOnlineModel: true },
)
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部右上角：已连接工具浮窗 -->
    <template #header-actions>
      <ReactToolList
        :tools="connectedTools"
        :tool-badge-class="toolBadgeClass"
        :get-tool-note="getToolNote"
        :set-tool-note="setToolNote"
      />
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-1.5">
        <!-- 模型 + 最大步数 -->
        <div class="grid shrink-0 grid-cols-[minmax(0,1fr)_48px] gap-1">
          <select
            v-model="model"
            class="nodrag nopan field h-[23px] w-full px-1.5 text-[10px]"
            title="执行模型"
            @mousedown.stop
          >
            <option v-if="textModelGroups.length === 0" value="">未配置模型</option>
            <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
              <option v-for="m in group.models" :key="m.id" :value="m.id">
                {{ m.name || m.id }}
              </option>
            </optgroup>
          </select>
          <input
            type="number"
            min="2"
            max="50"
            step="1"
            :value="maxSteps"
            title="ReAct 最大工具调用步数"
            class="nodrag nopan field mono h-[23px] w-full px-1 text-center text-[10px]"
            @mousedown.stop
            @change="maxSteps = Number(($event.target as HTMLInputElement).value)"
          />
        </div>

        <!-- 智能体多轮对话面板 -->
        <AgentChatPanel
          :node-id="id"
          :node-title="data.title"
          :data="data"
          :model="model"
          :max-steps="maxSteps"
        />
      </div>
    </template>
  </BaseNode>
</template>
