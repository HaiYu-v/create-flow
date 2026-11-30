<script setup lang="ts">
import { computed } from 'vue'
import { FileText, Film, Image as ImageIcon, Music, Paperclip } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import { useReactNode } from '@/composables/useReactNode'
import { NODE_DEFS } from '@/data/nodeDefs'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData, PortType } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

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
  { toolHandles: ['tools'], defaultMaxSteps: 99, preferOnlineModel: true },
)

const connectedInputs = computed(() =>
  graph.edges
    .filter((e) => e.target === props.id && e.targetHandle === 'prompt')
    .map((e) => {
      const src = graph.nodes.find((n) => n.id === e.source)
      const def = src ? NODE_DEFS[src.data.kind] : undefined
      const outPort = def?.outputs.find((o) => o.id === e.sourceHandle) ?? def?.outputs[0]
      const portType: PortType = outPort?.type ?? 'ANY'
      return {
        id: e.id,
        label: src?.data.title?.trim() || src?.id || '输入',
        portType,
      }
    }),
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
            max="99"
            step="1"
            :value="maxSteps"
            title="ReAct 最大工具调用步数"
            class="nodrag nopan field mono h-[23px] w-full px-1 text-center text-[10px]"
            @mousedown.stop
            @change="maxSteps = Number(($event.target as HTMLInputElement).value)"
          />
        </div>

        <!-- 已连入的多元输入标签（文本 / 图片 / 视频 / 音频 / 文件） -->
        <div
          v-if="connectedInputs.length > 0"
          class="flex shrink-0 flex-wrap items-center gap-1"
        >
          <span
            v-for="item in connectedInputs"
            :key="item.id"
            class="inline-flex max-w-[140px] items-center gap-1 rounded-md px-1.5 py-0.5 text-[9.5px]"
            :class="
              item.portType === 'IMAGE'
                ? 'bg-emerald-500/15 text-emerald-300'
                : item.portType === 'VIDEO'
                  ? 'bg-sky-500/15 text-sky-300'
                  : item.portType === 'AUDIO'
                    ? 'bg-amber-500/15 text-amber-300'
                    : item.portType === 'TEXT'
                      ? 'bg-violet-500/15 text-violet-300'
                      : 'bg-ui-800/90 text-ui-300'
            "
            :title="`${item.label} (${item.portType})`"
          >
            <span class="flex shrink-0 items-center justify-center">
              <ImageIcon v-if="item.portType === 'IMAGE'" :size="9.5" />
              <Film v-else-if="item.portType === 'VIDEO'" :size="9.5" />
              <Music v-else-if="item.portType === 'AUDIO'" :size="9.5" />
              <FileText v-else-if="item.portType === 'TEXT'" :size="9.5" />
              <Paperclip v-else :size="9.5" />
            </span>
            <span class="truncate">{{ item.label }}</span>
          </span>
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
