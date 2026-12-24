<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { Layers, Trash2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import NodeAiConfigButton from '@/components/common/NodeAiConfigButton.vue'
import QualityJudgePanel, {
  type JudgeBranchPort,
} from '@/components/common/QualityJudgePanel.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import { outputPortId } from '@/mappers/portResolver'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const task = useTaskStore()
const panelRef = ref<InstanceType<typeof QualityJudgePanel> | null>(null)

const branchPorts = computed<JudgeBranchPort[]>(() => panelRef.value?.branchPorts ?? [])

function isBranchHit(branchKey: string): boolean {
  return panelRef.value?.isBranchHit(branchKey) ?? false
}

function hashString(str: string): string {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `${str.length}:${(h >>> 0).toString(36)}`
}

// 静态判断器：上游数据变化（从无到有或内容任意更新）时自动防抖触发执行
const upstreamSignature = computed(() => {
  const parts: string[] = []
  for (const edge of graph.edges) {
    if (edge.target !== props.id) continue
    if (
      edge.sourceHandle === 'TOOL' ||
      edge.targetHandle === 'TOOL' ||
      edge.targetHandle === 'VISUAL_CONFIG' ||
      edge.targetHandle === 'visualConfig'
    ) {
      continue
    }
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    const outKey = outputPortId(src, edge.sourceHandle)
    const cached = collectCachedOutputs(src)
    const val =
      cached[outKey] ??
      cached.JSON ??
      cached.OUT ??
      cached.TEXT ??
      src.data.outputs?.[outKey] ??
      src.data.outputs?.JSON ??
      src.data.outputs?.OUT ??
      src.data.outputs?.TEXT ??
      src.data.previewText ??
      src.data.preview ??
      ''
    const str = String(val ?? '').trim()
    if (str) parts.push(`${edge.id}:${hashString(str)}`)
  }
  return parts.join('|')
})

let lastAutoRunSig = upstreamSignature.value
let autoRunTimer: ReturnType<typeof setTimeout> | null = null

function scheduleAutoRun() {
  if (autoRunTimer) {
    clearTimeout(autoRunTimer)
    autoRunTimer = null
  }
  const sig = upstreamSignature.value
  if (!sig || sig === lastAutoRunSig) return
  if (props.data.locked || props.data.state === 'running' || task.status === 'running') return
  autoRunTimer = setTimeout(() => {
    autoRunTimer = null
    if (props.data.locked || props.data.state === 'running' || task.status === 'running') return
    if (!upstreamSignature.value || upstreamSignature.value === lastAutoRunSig) return
    lastAutoRunSig = upstreamSignature.value
    void task.runFromNode(props.id)
  }, 400)
}

watch(upstreamSignature, () => {
  scheduleAutoRun()
})

// 若上游在全流程/单节点运行期间更新导致当时被跳过，空闲后自动补触发一次
watch(
  () => [task.status, props.data.state] as const,
  ([tStatus, nState]) => {
    if (tStatus !== 'running' && nState !== 'running') {
      scheduleAutoRun()
    }
  },
)

onBeforeUnmount(() => {
  if (autoRunTimer) {
    clearTimeout(autoRunTimer)
    autoRunTimer = null
  }
})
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
        compact
      />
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
