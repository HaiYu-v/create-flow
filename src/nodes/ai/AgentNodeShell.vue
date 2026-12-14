<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Bot, Check, Copy, FileText, Film, Image as ImageIcon, Music, Paperclip } from '@lucide/vue'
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
    showExecutionLog?: boolean
    executionLogPlaceholder?: string
    executionLogHeightClass?: string
    toolHandles?: string[]
    emptyToolsText?: string
  }>(),
  {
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

const executionLog = computed(() => props.data.previewText ?? '')
const executionLogBodyRef = ref<HTMLElement | null>(null)
const copiedLog = ref(false)
let copyLogTimer: ReturnType<typeof setTimeout> | null = null

function scrollExecutionLogToBottom() {
  void nextTick(() => {
    const el = executionLogBodyRef.value
    if (el) el.scrollTop = el.scrollHeight
    requestAnimationFrame(() => {
      const el2 = executionLogBodyRef.value
      if (el2) el2.scrollTop = el2.scrollHeight
    })
  })
}

onMounted(() => {
  if (props.showExecutionLog) scrollExecutionLogToBottom()
})

watch(
  () => [props.showExecutionLog, executionLog.value, props.data.error] as const,
  ([show]) => {
    if (show) scrollExecutionLogToBottom()
  },
  { flush: 'post' },
)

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
        :can-create-task="canCreateTask"
        :set-can-create-task="setCanCreateTask"
        :get-task-exclude-input-fields="getTaskExcludeInputFields"
        :set-task-exclude-input-fields="setTaskExcludeInputFields"
        :can-manage-json="canManageJson"
        :set-can-manage-json="setCanManageJson"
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
              class="min-w-0 flex-1 max-w-[var(--node-select-max,100%)]"
              @update:value="(v: unknown) => (model = String(v ?? ''))"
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
          :max-steps="maxSteps"
          :text-model-groups="textModelGroups"
          :status-label="statusLabel"
          :connected-tools="connectedTools"
        />

        <!-- 通用 ReAct 执行流程面板（所有继承节点可一键启用，高度随组件拉伸） -->
        <div
          v-if="showExecutionLog"
          class="nodrag nopan flex flex-col overflow-hidden rounded-lg border border-line bg-ui-950/95"
          :class="data.height ? 'min-h-[96px] flex-1' : executionLogHeightClass"
          @mousedown.stop
          @wheel.stop
        >
          <div class="flex shrink-0 items-center justify-between border-b border-line bg-ui-900/70 px-2 py-1 text-[9px] text-ui-400">
            <span class="mono">执行流程 · {{ statusLabel }}</span>
            <button
              v-if="executionLog"
              type="button"
              class="flex size-4 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              :title="copiedLog ? '已复制' : '复制执行流程'"
              @click.stop="copyExecutionLog"
            >
              <Check v-if="copiedLog" :size="9.5" class="text-emerald-400" />
              <Copy v-else :size="9.5" />
            </button>
          </div>
          <div ref="executionLogBodyRef" class="min-h-0 flex-1 select-text overflow-auto px-2 py-1.5">
            <pre
              v-if="executionLog"
              class="mono m-0 whitespace-pre-wrap break-all text-[9.5px] leading-relaxed text-ui-200"
            >{{ executionLog }}</pre>
            <div
              v-else-if="data.error"
              class="text-[9.5px] leading-relaxed text-danger"
            >
              {{ data.error }}
            </div>
            <div v-else class="flex h-full items-center justify-center text-[9.5px] text-ui-600">
              {{ executionLogPlaceholder }}
            </div>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
