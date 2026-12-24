<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, ClipboardList, ClipboardPaste, Copy, Zap } from '@lucide/vue'
import ReactToolList from '@/components/ReactToolList.vue'
import FormFieldEditor from '@/components/common/FormFieldEditor.vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { useReactNode } from '@/composables/useReactNode'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'
import { parseClipboardOutputForm, type FormFieldDef } from '@/types/formTool'
import type { GraphNodeData } from '@/types/graph'

const props = withDefaults(
  defineProps<{
    id: string
    data: GraphNodeData
    showParallelToggle?: boolean
    toolHandles?: string[]
    emptyToolsText?: string
  }>(),
  {
    showParallelToggle: true,
  },
)

const graph = useGraphStore()
const toast = useToastStore()

const {
  connectedTools,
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
  isParentReplyBlocked,
  setParentReplyBlocked,
  isChildDispatchBlocked,
  setChildDispatchBlocked,
  setToolOrder,
} = useReactNode(
  () => props.id,
  () => props.data,
  {
    ...(props.toolHandles ? { toolHandles: props.toolHandles } : {}),
    preferOnlineModel: true,
    autoSelectModel: false,
  },
)

const parallelTools = computed({
  get: () => props.data.widgets?.parallelTools === true,
  set: (v: boolean) => graph.updateWidget(props.id, 'parallelTools', v),
})

const outputFormOpen = ref(false)
const outputFormCopied = ref(false)
let outputFormCopyTimer: ReturnType<typeof setTimeout> | null = null
const outputFormTriggerRef = ref<HTMLElement | null>(null)
const outputFormContentRef = ref<HTMLElement | null>(null)
const hasSideOutputs = computed(() =>
  (NODE_DEFS[props.data.kind]?.outputs ?? []).some((p) => p.placement !== 'top'),
)
const activeOutputFieldCount = computed(() =>
  outputFormConfig.value.fields.filter((f) => f.key.trim()).length,
)

function updateOutputFormFields(fields: FormFieldDef[]) {
  setOutputFormConfig({ fields })
}

async function copyOutputFormConfig() {
  try {
    const payload = JSON.stringify({ fields: outputFormConfig.value.fields }, null, 2)
    await navigator.clipboard.writeText(payload)
    outputFormCopied.value = true
    if (outputFormCopyTimer) clearTimeout(outputFormCopyTimer)
    outputFormCopyTimer = setTimeout(() => {
      outputFormCopied.value = false
    }, 1400)
    toast.push('success', '已复制输出表单配置')
  } catch {
    toast.push('error', '复制失败，请检查剪贴板权限')
  }
}

async function pasteOutputFormConfig() {
  try {
    const raw = await navigator.clipboard.readText()
    const fields = parseClipboardOutputForm(raw)
    if (!fields) {
      toast.push('warning', '剪贴板内容不是有效的表单配置')
      return
    }
    setOutputFormConfig({ fields })
    toast.push('success', `已粘贴 ${fields.length} 个表单字段`)
  } catch {
    toast.push('error', '读取剪贴板失败，请检查剪贴板权限')
  }
}

function onOutputFormOutsidePointerDown(ev: PointerEvent) {
  if (!outputFormOpen.value) return
  const target = ev.target as HTMLElement | null
  if (!target) return
  if (outputFormTriggerRef.value?.contains(target)) return
  if (outputFormContentRef.value?.contains(target)) return
  const popoverEl = outputFormContentRef.value?.closest('.ant-popover')
  if (popoverEl?.contains(target)) return
  outputFormOpen.value = false
}

function onOutputFormEscapeKey(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && outputFormOpen.value) {
    outputFormOpen.value = false
  }
}

watch(outputFormOpen, (isOpen) => {
  if (isOpen) {
    window.addEventListener('pointerdown', onOutputFormOutsidePointerDown, true)
    window.addEventListener('keydown', onOutputFormEscapeKey, true)
  } else {
    window.removeEventListener('pointerdown', onOutputFormOutsidePointerDown, true)
    window.removeEventListener('keydown', onOutputFormEscapeKey, true)
  }
})

onBeforeUnmount(() => {
  if (outputFormCopyTimer) clearTimeout(outputFormCopyTimer)
  window.removeEventListener('pointerdown', onOutputFormOutsidePointerDown, true)
  window.removeEventListener('keydown', onOutputFormEscapeKey, true)
})
</script>

<template>
  <!-- 智能体通用右上角操作区：并发图标 + 输出表单配置 + 已连接工具（含拖拽排序与消息模板/回复表单） -->
  <button
    v-if="showParallelToggle"
    type="button"
    class="nodrag nopan flex size-5 shrink-0 items-center justify-center rounded-md transition"
    :class="
      parallelTools
        ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
        : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
    "
    :title="
      parallelTools
        ? '并发已开启（允许同轮并发调用工具与子任务，点击切换为串行）'
        : '并发已关闭（当前严格串行执行，点击开启并发）'
    "
    :aria-label="parallelTools ? '关闭并发执行' : '开启并发执行'"
    :aria-pressed="parallelTools"
    @mousedown.stop
    @click.stop="parallelTools = !parallelTools"
  >
    <Zap :size="11" class="shrink-0" />
  </button>

  <a-popover
    v-if="hasSideOutputs"
    v-model:open="outputFormOpen"
    trigger="click"
    placement="bottomRight"
    overlay-class-name="output-form-popover"
  >
    <template #title>
      <div class="flex items-center justify-between gap-2 text-[11.5px]">
        <div class="flex items-center gap-1.5">
          <ClipboardList :size="12" class="text-sky-400" />
          <span>输出表单</span>
          <span class="mono text-[9.5px] font-normal text-ui-400">JSON · {{ activeOutputFieldCount }} 项</span>
        </div>
        <!-- 输出表单复制/粘贴配置 -->
        <div class="flex items-center gap-0.5" @mousedown.stop>
          <button
            type="button"
            class="flex size-5 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            :title="outputFormCopied ? '已复制' : '复制表单配置'"
            aria-label="复制表单配置"
            @click.stop="copyOutputFormConfig"
          >
            <Check v-if="outputFormCopied" :size="11" class="text-emerald-400" />
            <Copy v-else :size="11" />
          </button>
          <button
            type="button"
            class="flex size-5 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            title="粘贴表单配置"
            aria-label="粘贴表单配置"
            @click.stop="pasteOutputFormConfig"
          >
            <ClipboardPaste :size="11" />
          </button>
        </div>
      </div>
    </template>
    <template #content>
      <div ref="outputFormContentRef" class="nodrag nopan w-[268px]" @mousedown.stop @wheel.stop>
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
      ref="outputFormTriggerRef"
      type="button"
      class="nodrag nopan flex h-5 items-center justify-center gap-0.5 rounded-md px-1 transition"
      :class="
        outputFormOpen || activeOutputFieldCount > 0
          ? 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
          : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
      "
      :title="
        activeOutputFieldCount > 0
          ? `输出表单（${activeOutputFieldCount} 个字段）`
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
    :is-parent-reply-blocked="isParentReplyBlocked"
    :set-parent-reply-blocked="setParentReplyBlocked"
    :is-child-dispatch-blocked="isChildDispatchBlocked"
    :set-child-dispatch-blocked="setChildDispatchBlocked"
    :set-tool-order="setToolOrder"
    :empty-text="emptyToolsText"
  >
    <template #header-extra>
      <slot name="header-extra" />
    </template>
  </ReactToolList>
</template>
