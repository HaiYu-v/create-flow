<script setup lang="ts">
import { computed, ref } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { Layers, Trash2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import NodeAiConfigButton from '@/components/common/NodeAiConfigButton.vue'
import QualityJudgePanel, {
  type JudgeBranchPort,
} from '@/components/common/QualityJudgePanel.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const panelRef = ref<InstanceType<typeof QualityJudgePanel> | null>(null)

const selectedModel = computed<string>({
  get: () => String(props.data.widgets?.model ?? '').trim(),
  set: (v) => graph.updateWidget(props.id, 'model', v ?? ''),
})

const modelOptions = computed(() => {
  const opts: Array<{ label: string; value: string }> = [
    { label: '自动（默认模型）', value: '' },
  ]
  for (const p of models.providers) {
    for (const m of p.models) {
      if (m.outImage) continue
      opts.push({
        label: `${m.name || m.id} (${p.name})`,
        value: m.id,
      })
    }
  }
  return opts
})

const branchPorts = computed<JudgeBranchPort[]>(() => panelRef.value?.branchPorts ?? [])

function isBranchHit(branchKey: string): boolean {
  return panelRef.value?.isBranchHit(branchKey) ?? false
}
</script>

<template>
  <!-- 独立工具组件：判断器（可作为工具连入任意智能体，也可独立连线运行） -->
  <BaseNode
    :id="id"
    :data="data"
    :selected="selected"
  >
    <!-- 头部扩展：现成质检模板 + AI 一键生成评分项树 -->
    <template #header-actions>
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

    <!-- 主体：复用的判断器面板 -->
    <template #widgets>
      <QualityJudgePanel
        ref="panelRef"
        :id="id"
        :data="data"
        :model="selectedModel"
        compact
      >
        <template #top>
          <!-- 紧凑模型选择行（供 AI 评分项与生成 Python 脚本使用） -->
          <div class="flex shrink-0 items-center gap-2 rounded-lg bg-[var(--overlay-soft)] px-2 py-1">
            <span class="shrink-0 text-[10.5px] text-ui-400">AI 模型</span>
            <a-select
              v-model:value="selectedModel"
              size="small"
              class="min-w-0 flex-1"
              :options="modelOptions"
              show-search
              option-filter-prop="label"
              placeholder="自动（默认模型）"
              @mousedown.stop
            />
          </div>
        </template>
      </QualityJudgePanel>
    </template>
  </BaseNode>
</template>

<style>
.vue-flow__node-judge {
  --node-select-max: 190px;
}

.vue-flow__node-judge .ant-select:not(.ant-select-customize-input) .ant-select-selector {
  border-color: transparent;
  background-color: var(--color-ui-900);
}

.vue-flow__node-judge
  .ant-select:not(.ant-select-customize-input):hover
  .ant-select-selector,
.vue-flow__node-judge
  .ant-select-focused:not(.ant-select-customize-input)
  .ant-select-selector {
  border-color: transparent;
  background-color: var(--color-ui-800);
}

.vue-flow__node-judge .ant-input,
.vue-flow__node-judge .ant-input-number {
  border-color: transparent;
  background-color: var(--color-ui-900);
}

.vue-flow__node-judge .ant-input:hover,
.vue-flow__node-judge .ant-input:focus,
.vue-flow__node-judge .ant-input-number:hover,
.vue-flow__node-judge .ant-input-number-focused {
  border-color: transparent;
  background-color: var(--color-ui-800);
}

.vue-flow__node-judge .ant-btn-dashed {
  border-color: transparent;
  background-color: var(--overlay-soft);
}

.vue-flow__node-judge .ant-btn-dashed:hover {
  border-color: transparent;
  background-color: var(--overlay-hover);
  color: var(--color-ui-100);
}
</style>
