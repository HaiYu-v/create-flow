<script setup lang="ts">
import { computed, ref } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { Layers, Trash2 } from '@lucide/vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import NodeAiConfigButton from '@/components/common/NodeAiConfigButton.vue'
import QualityJudgePanel, {
  type JudgeBranchPort,
} from '@/components/common/QualityJudgePanel.vue'
import type { GraphNodeData } from '@/types/graph'

defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const panelRef = ref<InstanceType<typeof QualityJudgePanel> | null>(null)

const branchPorts = computed<JudgeBranchPort[]>(() => panelRef.value?.branchPorts ?? [])

function isBranchHit(branchKey: string): boolean {
  return panelRef.value?.isBranchHit(branchKey) ?? false
}

function buildQualityJudgeExtraPayload() {
  return panelRef.value?.buildQualityJudgeExtraPayload() ?? {}
}
</script>

<template>
  <!-- 继承 AgentNodeShell：复用 AI 模型、顶部工具槽位与并发控制 -->
  <AgentNodeShell
    :id="id"
    :data="data"
    :selected="selected"
    :show-model-select="false"
    model-label="AI 评判与对话模型"
  >
    <!-- 头部扩展：现成质检模板 + AI 一键生成评分项树 -->
    <template #header-actions-extra>
      <a-dropdown :trigger="['click']">
        <button
          type="button"
          class="flex size-5 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          title="追加质检模板到当前评分表"
          @click.stop
        >
          <Layers :size="12" />
        </button>
        <template #overlay>
          <a-menu>
            <a-menu-item
              v-for="tpl in panelRef?.allTemplates ?? []"
              :key="tpl.id"
              @click="panelRef?.applyPresetTemplate(tpl)"
            >
              <div class="flex flex-col gap-0.5 py-0.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[12px] font-medium">{{ tpl.name }}</span>
                  <div class="flex items-center gap-1">
                    <span class="rounded bg-accent/15 px-1.5 py-0.5 text-[9.5px] text-accent-hi">
                      {{ tpl.tag }}
                    </span>
                    <button
                      v-if="tpl.custom"
                      type="button"
                      class="flex size-5 items-center justify-center rounded text-ui-400 hover:bg-danger/15 hover:text-danger"
                      title="删除自定义模板"
                      @click.stop="panelRef?.removeCustomTemplate(tpl.id)"
                    >
                      <Trash2 :size="11" />
                    </button>
                  </div>
                </div>
                <span class="max-w-[240px] truncate text-[10px] text-ui-400">
                  {{ tpl.description }}
                </span>
              </div>
            </a-menu-item>
          </a-menu>
        </template>
      </a-dropdown>

      <NodeAiConfigButton
        v-if="panelRef"
        v-model:open="panelRef.aiOpen"
        v-model:prompt="panelRef.aiPrompt"
        title="AI 生成评分项"
        :loading="panelRef.aiGenerating"
        placeholder="描述质检要求，例如：检查无水印、画质清晰、主题贴合"
        @submit="panelRef.handleAiGenerateCriteria"
      />
    </template>

    <!-- 右侧动态分支输出端口 -->
    <template #ports-right>
      <div
        v-for="port in branchPorts"
        :key="port.id"
        class="relative flex h-[15px] items-center"
      >
        <span
          class="max-w-[110px] truncate text-[10px] leading-none transition-colors"
          :class="isBranchHit(port.key) ? 'font-medium text-success' : 'text-ui-400'"
          :title="port.label"
        >
          {{ port.label }}
        </span>
        <Handle
          type="source"
          :position="Position.Right"
          :id="port.id"
          :style="{ '--handle-color': port.color, right: '-11px' }"
        />
      </div>
    </template>

    <!-- 主体：复用 QualityJudgePanel，顶部插槽注入智能体对话面板 -->
    <template #default="{ model }">
      <QualityJudgePanel
        ref="panelRef"
        :id="id"
        :data="data"
        :model="model"
      >
        <template #top>
          <!-- 智能体多轮对话面板 -->
          <AgentChatPanel
            :node-id="id"
            :node-title="data.title"
            :data="data"
            :model="model"
            :extra-payload="buildQualityJudgeExtraPayload"
            placeholder="直接向质量评判智能体对话、提问或测试评判…"
          />
        </template>
      </QualityJudgePanel>
    </template>
  </AgentNodeShell>
</template>

<style>
/*
 * 质量评判节点内统一用「底色」区分控件：去掉下拉、输入框、文本域、数字输入和虚线按钮的多层 1px 边框，
 * 只保留节点自身外框，避免卡片与分割线层层嵌套。
 */
.vue-flow__node-quality-judge {
  --node-select-max: 150px;
}

.vue-flow__node-quality-judge .ant-select:not(.ant-select-customize-input) .ant-select-selector {
  border-color: transparent;
  background-color: var(--color-ui-900);
}

.vue-flow__node-quality-judge
  .ant-select:not(.ant-select-customize-input):hover
  .ant-select-selector,
.vue-flow__node-quality-judge
  .ant-select-focused:not(.ant-select-customize-input)
  .ant-select-selector {
  border-color: transparent;
  background-color: var(--color-ui-800);
}

.vue-flow__node-quality-judge .ant-input,
.vue-flow__node-quality-judge .ant-input-number {
  border-color: transparent;
  background-color: var(--color-ui-900);
}

.vue-flow__node-quality-judge .ant-input:hover,
.vue-flow__node-quality-judge .ant-input:focus,
.vue-flow__node-quality-judge .ant-input-number:hover,
.vue-flow__node-quality-judge .ant-input-number-focused {
  border-color: transparent;
  background-color: var(--color-ui-800);
}

.vue-flow__node-quality-judge textarea.field {
  border-color: transparent;
  background-color: var(--color-ui-900);
}

.vue-flow__node-quality-judge textarea.field:hover:not(:disabled) {
  border-color: transparent;
  background-color: var(--color-ui-800);
}

.vue-flow__node-quality-judge textarea.field:focus {
  border-color: transparent;
  background-color: var(--color-ui-800);
  box-shadow: 0 0 0 1px rgb(86 134 254 / 0.45);
}

.vue-flow__node-quality-judge .ant-btn-dashed {
  border-color: transparent;
  background-color: var(--overlay-soft);
}

.vue-flow__node-quality-judge .ant-btn-dashed:hover {
  border-color: transparent;
  background-color: var(--overlay-hover);
  color: var(--color-ui-100);
}
</style>
