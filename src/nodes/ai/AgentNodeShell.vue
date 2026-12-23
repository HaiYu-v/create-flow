<script setup lang="ts">
import { computed, ref } from 'vue'
import { Bot, Check, ClipboardList, Copy, FileText, Film, Image as ImageIcon, Music, Paperclip } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import FormFieldEditor from '@/components/common/FormFieldEditor.vue'
import AgentChatHistoryList, { type SharedChatRecord } from '@/components/AgentChatHistoryList.vue'
import ModelEffortPicker from '@/components/common/ModelEffortPicker.vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { nodeTraceStore } from '@/composables/useLivePatchEvents'
import { useReactNode } from '@/composables/useReactNode'
import { useGraphStore } from '@/stores/useGraphStore'
import type { FormFieldDef } from '@/types/formTool'
import type { GraphNodeData } from '@/types/graph'

const props = withDefaults(
  defineProps<{
    id: string
    data: GraphNodeData
    selected?: boolean
    showModelSelect?: boolean
    showModelLabel?: boolean
    modelLabel?: string
    showParallelToggle?: boolean
    showConnectedInputs?: boolean
    showExecutionLog?: boolean
    executionLogPlaceholder?: string
    executionLogHeightClass?: string
    toolHandles?: string[]
    emptyToolsText?: string
  }>(),
  {
    showModelSelect: true,
    showModelLabel: false,
    modelLabel: '执行模型',
    showParallelToggle: true,
    showConnectedInputs: true,
    showExecutionLog: false,
    executionLogPlaceholder: '等待输入并运行…',
    executionLogHeightClass: 'h-[168px]',
  },
)

const {
  textModelGroups,
  model,
  reasoningEffort,
  maxSteps,
  connectedTools,
  connectedInputs,
  statusLabel,
  toolBadgeClass,
  getToolNote,
  setToolNote,
  isToolReadOnly,
  setToolReadOnly,
  canCreateTask,
  setCanCreateTask,
  getTaskExcludeInputFields,
  setTaskExcludeInputFields,
  canManageJson,
  setCanManageJson,
  canEditDag,
  setCanEditDag,
  outputFormConfig,
  setOutputFormConfig,
  getMessageTemplate,
  setMessageTemplate,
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

const executionLog = computed(() => props.data.previewText ?? '')
const copiedLog = ref(false)
let copyLogTimer: ReturnType<typeof setTimeout> | null = null

const outputFormOpen = ref(false)
const hasSideOutputs = computed(() =>
  (NODE_DEFS[props.data.kind]?.outputs ?? []).some((p) => p.placement !== 'top'),
)
const activeOutputFieldCount = computed(() =>
  outputFormConfig.value.enabled
    ? outputFormConfig.value.fields.filter((f) => f.key.trim()).length
    : 0,
)

function updateOutputFormEnabled(enabled: boolean) {
  setOutputFormConfig({ ...outputFormConfig.value, enabled })
}

function updateOutputFormFields(fields: FormFieldDef[]) {
  setOutputFormConfig({ ...outputFormConfig.value, fields })
}

const reactTrace = computed(() => nodeTraceStore[props.id])
const reactRunning = computed(() => props.data.state === 'running')

const reactChatRecords = computed<SharedChatRecord[]>(() => {
  const out: SharedChatRecord[] = []
  const trace = reactTrace.value
  const outputText = String(props.data.outputs?.TEXT ?? props.data.outputs?.OUT ?? '').trim()
  const rawSteps = executionLog.value
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

  if (props.data.error) {
    out.push({
      id: `${props.id}-err`,
      role: 'error',
      content: props.data.error,
    })
  } else if (
    !reactRunning.value &&
    (outputText ||
      (trace?.lastTimeline && trace.lastTimeline.length > 0) ||
      trace?.lastReasoning ||
      (trace?.lastToolCalls && trace.lastToolCalls.length > 0) ||
      rawSteps.length > 0)
  ) {
    out.push({
      id: `${props.id}-last`,
      role: 'assistant',
      content: outputText,
      badge: `ReAct · ${statusLabel.value}`,
      traceTimeline: trace?.lastTimeline,
      reasoning: trace?.lastReasoning,
      toolCalls: trace?.lastToolCalls,
      steps: rawSteps.length > 0 ? rawSteps : undefined,
    })
  }
  return out
})

async function copyExecutionLog() {
  if (!executionLog.value) return
  try {
    await navigator.clipboard.writeText(executionLog.value)
    copiedLog.value = true
    if (copyLogTimer) clearTimeout(copyLogTimer)
    copyLogTimer = setTimeout(() => {
      copiedLog.value = false
    }, 1400)
  } catch {
    /* ignore */
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部右上角：扩展操作 + 并发开关（模型移至输入框时） + 已连接工具浮窗 -->
    <template #header-actions>
      <slot name="header-actions-extra" />
      <label
        v-if="showParallelToggle && !showModelSelect"
        class="nodrag nopan mr-0.5 flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-1.5 py-[2px] text-[9.5px] text-ui-300"
        title="开启后允许同轮并发调用多个工具并启用并发子任务；关闭则严格串行执行"
        @mousedown.stop
      >
        <span>并发</span>
        <a-switch v-model:checked="parallelTools" size="small" />
      </label>
      <a-popover
        v-if="hasSideOutputs"
        v-model:open="outputFormOpen"
        trigger="click"
        placement="bottomRight"
      >
        <template #title>
          <div class="flex items-center justify-between gap-2 text-[11.5px]">
            <div class="flex items-center gap-1.5">
              <ClipboardList :size="12" class="text-sky-400" />
              <span>输出表单</span>
            </div>
            <label class="flex cursor-pointer items-center gap-1 text-[10px] font-normal text-ui-300" @mousedown.stop>
              <span>开启</span>
              <a-switch
                size="small"
                :checked="outputFormConfig.enabled"
                @update:checked="updateOutputFormEnabled"
              />
            </label>
          </div>
        </template>
        <template #content>
          <div class="nodrag nopan w-[268px]" @mousedown.stop @wheel.stop>
            <!-- 输出表单字段配置 -->
            <FormFieldEditor
              :model-value="outputFormConfig.fields"
              empty-text="暂无输出字段，点击添加"
              @update:model-value="updateOutputFormFields"
            />
          </div>
        </template>
        <!-- 节点右上角：输出表单配置图标按钮 -->
        <button
          type="button"
          class="nodrag nopan flex h-5 items-center justify-center gap-0.5 rounded-md px-1 transition"
          :class="
            outputFormOpen || activeOutputFieldCount > 0
              ? 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
              : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
          "
          :title="
            activeOutputFieldCount > 0
              ? `输出表单（已开启，${activeOutputFieldCount} 个字段）`
              : '配置输出表单'
          "
          aria-label="配置输出表单"
          @mousedown.stop
        >
          <ClipboardList :size="11" class="shrink-0" />
          <span
            v-if="activeOutputFieldCount > 0"
            class="mono shrink-0 text-[9px] font-semibold leading-none"
          >
            {{ activeOutputFieldCount }}
          </span>
        </button>
      </a-popover>
      <ReactToolList
        :tools="connectedTools"
        :tool-badge-class="toolBadgeClass"
        :get-tool-note="getToolNote"
        :set-tool-note="setToolNote"
        :is-tool-read-only="isToolReadOnly"
        :set-tool-read-only="setToolReadOnly"
        :can-create-task="canCreateTask"
        :set-can-create-task="setCanCreateTask"
        :get-task-exclude-input-fields="getTaskExcludeInputFields"
        :set-task-exclude-input-fields="setTaskExcludeInputFields"
        :can-manage-json="canManageJson"
        :set-can-manage-json="setCanManageJson"
        :can-edit-dag="canEditDag"
        :set-can-edit-dag="setCanEditDag"
        :get-message-template="getMessageTemplate"
        :set-message-template="setMessageTemplate"
        :empty-text="emptyToolsText"
      >
        <template #header-extra>
          <slot name="header-extra" />
        </template>
      </ReactToolList>
    </template>

    <!-- 右侧自定义分支端口透传（仅当子组件提供时覆盖 BaseNode 默认输出端口） -->
    <template v-if="$slots['ports-right']" #ports-right>
      <slot name="ports-right" />
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-1.5">
        <!-- 执行模型与思考强度选择 + 并发开关 / 子类扩展控制（当模型未移至输入框时显示） -->
        <div v-if="showModelSelect" class="shrink-0">
          <div v-if="showModelLabel" class="mb-0.5 flex items-center gap-1 text-[9px] text-ui-500">
            <Bot :size="9" />
            <span>{{ modelLabel }}</span>
          </div>
          <div class="nodrag nopan flex items-center gap-1.5" @mousedown.stop>
            <ModelEffortPicker
              :model="model"
              :reasoning-effort="reasoningEffort"
              variant="field"
              :exclude-cli="true"
              @update:model="(v) => (model = v)"
              @update:reasoning-effort="(v) => (reasoningEffort = v)"
            />
            <slot
              name="model-row-extra"
              :max-steps="maxSteps"
              :set-max-steps="(v: number) => (maxSteps = v)"
            />
            <label
              v-if="showParallelToggle"
              class="ml-auto flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-1.5 py-[2px] text-[9.5px] text-ui-300"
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

        <!-- 主体内容插槽（智能体多轮对话面板 / 派生节点配置区） -->
        <slot
          :model="model"
          :reasoning-effort="reasoningEffort"
          :max-steps="maxSteps"
          :text-model-groups="textModelGroups"
          :status-label="statusLabel"
          :connected-tools="connectedTools"
        />

        <!-- 通用 ReAct 执行记录面板：直接复用 AgentChatHistoryList（思维链 + 工具调用 + 输出） -->
        <div
          v-if="showExecutionLog"
          class="nodrag nopan flex flex-col overflow-hidden rounded-xl bg-ui-950/90"
          :class="data.height ? 'min-h-[120px] flex-1' : executionLogHeightClass"
          @mousedown.stop
          @wheel.stop
        >
          <div class="flex shrink-0 items-center justify-between px-2.5 py-1 text-[9px] text-ui-400">
            <span class="mono">执行记录 · {{ statusLabel }}</span>
            <button
              v-if="executionLog"
              type="button"
              class="flex size-4 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              :title="copiedLog ? '已复制' : '复制执行日志'"
              @click.stop="copyExecutionLog"
            >
              <Check v-if="copiedLog" :size="9.5" class="text-emerald-400" />
              <Copy v-else :size="9.5" />
            </button>
          </div>
          <div class="relative min-h-0 flex-1">
            <AgentChatHistoryList
              :messages="reactChatRecords"
              :running="reactRunning"
              :live-reasoning="reactTrace?.liveReasoning"
              :live-tool-calls="reactTrace?.liveToolCalls"
              :live-trace-timeline="reactTrace?.liveTimeline"
              :empty-text="executionLogPlaceholder"
              running-label="ReAct 思考与执行中…"
              flat
            />
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
