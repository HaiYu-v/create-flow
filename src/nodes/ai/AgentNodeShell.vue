<script setup lang="ts">
import { computed } from 'vue'
import { Bot, FileText, Film, Image as ImageIcon, Music, Paperclip } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import { useReactNode } from '@/composables/useReactNode'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = withDefaults(
  defineProps<{
    id: string
    data: GraphNodeData
    selected?: boolean
    showModelLabel?: boolean
    modelLabel?: string
    showParallelToggle?: boolean
    showConnectedInputs?: boolean
    toolHandles?: string[]
    emptyToolsText?: string
  }>(),
  {
    showModelLabel: false,
    modelLabel: '执行模型',
    showParallelToggle: true,
    showConnectedInputs: true,
  },
)

const {
  textModelGroups,
  model,
  maxSteps,
  connectedTools,
  connectedInputs,
  statusLabel,
  toolBadgeClass,
  getToolNote,
  setToolNote,
  isToolReadOnly,
  setToolReadOnly,
} = useReactNode(
  () => props.id,
  () => props.data,
  {
    ...(props.toolHandles ? { toolHandles: props.toolHandles } : {}),
    preferOnlineModel: true,
  },
)
const graph = useGraphStore()
const parallelTools = computed({
  get: () => props.data.widgets?.parallelTools === true,
  set: (v: boolean) => graph.updateWidget(props.id, 'parallelTools', v),
})

const modelSelectOptions = computed(() =>
  textModelGroups.value.map((group) => ({
    label: group.name,
    options: group.models.map((m) => ({
      label: m.name || m.id,
      value: m.id,
    })),
  })),
)
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部右上角：扩展操作 + 已连接工具浮窗 -->
    <template #header-actions>
      <slot name="header-actions-extra" />
      <ReactToolList
        :tools="connectedTools"
        :tool-badge-class="toolBadgeClass"
        :get-tool-note="getToolNote"
        :set-tool-note="setToolNote"
        :is-tool-read-only="isToolReadOnly"
        :set-tool-read-only="setToolReadOnly"
        :empty-text="emptyToolsText"
      >
        <template #header-extra>
          <slot name="header-extra" />
        </template>
      </ReactToolList>
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-1.5">
        <!-- 执行模型选择 + 并发开关 / 子类扩展控制 -->
        <div class="shrink-0">
          <div v-if="showModelLabel" class="mb-0.5 flex items-center gap-1 text-[9px] text-ui-500">
            <Bot :size="9" />
            <span>{{ modelLabel }}</span>
          </div>
          <div class="nodrag nopan flex items-center gap-1.5" @mousedown.stop>
            <a-select
              :value="model || undefined"
              :options="modelSelectOptions"
              size="small"
              show-search
              option-filter-prop="label"
              :popup-match-select-width="false"
              placeholder="未配置模型"
              class="min-w-0 flex-1"
              @update:value="(v: unknown) => (model = String(v ?? ''))"
            />
            <slot
              name="model-row-extra"
              :max-steps="maxSteps"
              :set-max-steps="(v: number) => (maxSteps = v)"
            />
            <label
              v-if="showParallelToggle"
              class="flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-1.5 py-[2px] text-[9.5px] text-ui-300"
              title="开启后允许同轮并发调用多个工具并启用并发子任务；关闭则严格串行执行"
            >
              <span>并发</span>
              <a-switch v-model:checked="parallelTools" size="small" />
            </label>
          </div>
        </div>

        <!-- 已连入的多元输入标签（文本 / 图片 / 视频 / 音频 / 文件） -->
        <div
          v-if="showConnectedInputs && connectedInputs.length > 0"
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

        <!-- 主体内容插槽（智能体多轮对话面板 / ReAct 单轮执行日志 / 派生节点主体） -->
        <slot
          :model="model"
          :max-steps="maxSteps"
          :text-model-groups="textModelGroups"
          :status-label="statusLabel"
          :connected-tools="connectedTools"
        />
      </div>
    </template>
  </BaseNode>
</template>
