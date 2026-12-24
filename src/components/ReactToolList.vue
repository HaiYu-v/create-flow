<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import Sortable from 'sortablejs'
import {
  Ban,
  BookOpen,
  Bot,
  Braces,
  Check,
  ClipboardPaste,
  Copy,
  Database,
  Eye,
  Film,
  Globe,
  GripVertical,
  ImagePlus,
  ListPlus,
  Lock,
  MessageSquare,
  MessageSquareText,
  ScrollText,
  SlidersHorizontal,
  Terminal,
  Volume2,
  Webhook,
  Wrench,
} from '@lucide/vue'
import FormFieldEditor from '@/components/common/FormFieldEditor.vue'
import type { ConnectedReactTool } from '@/composables/useReactNode'
import { useToastStore } from '@/stores/useToastStore'
import {
  parseClipboardMessageTemplate,
  type AgentMessageTemplateConfig,
  type FormFieldDef,
} from '@/types/formTool'
import { lockSortableFallbackAxis } from '@/utils/sortableAxisLock'
import type { NodeKind } from '@/types/graph'

const props = withDefaults(
  defineProps<{
    tools: ConnectedReactTool[]
    toolBadgeClass: (kind: NodeKind) => string
    getToolNote: (toolNodeId: string) => string
    setToolNote: (toolNodeId: string, note: string) => void
    isToolReadOnly?: (toolNodeId: string) => boolean
    setToolReadOnly?: (toolNodeId: string, readOnly: boolean) => void
    canCreateTask?: (toolNodeId: string) => boolean
    setCanCreateTask?: (toolNodeId: string, allow: boolean) => void
    getTaskExcludeInputFields?: (toolNodeId: string) => string
    setTaskExcludeInputFields?: (toolNodeId: string, fields: string) => void
    canManageJson?: (toolNodeId: string) => boolean
    setCanManageJson?: (toolNodeId: string, allow: boolean) => void
    canEditDag?: (toolNodeId: string) => boolean
    setCanEditDag?: (toolNodeId: string, allow: boolean) => void
    getMessageTemplate?: (toolNodeId: string) => AgentMessageTemplateConfig
    setMessageTemplate?: (toolNodeId: string, cfg: AgentMessageTemplateConfig) => void
    isParentReplyBlocked?: (toolNodeId: string) => boolean
    setParentReplyBlocked?: (toolNodeId: string, blocked: boolean) => void
    isChildDispatchBlocked?: (toolNodeId: string) => boolean
    setChildDispatchBlocked?: (toolNodeId: string, blocked: boolean) => void
    setToolOrder?: (orderedIds: string[]) => void
    emptyText?: string
  }>(),
  {
    emptyText: '暂未连入工具（从其他节点顶部工具口连入本节点顶部「工具」）',
  },
)

const toast = useToastStore()
const open = ref(false)
const excludePopoverToolId = ref<string | null>(null)
const templatePopoverToolId = ref<string | null>(null)
const copiedTplToolId = ref<string | null>(null)
let tplCopyTimer: ReturnType<typeof setTimeout> | null = null
const triggerRef = ref<HTMLElement | null>(null)
const contentRef = ref<HTMLElement | null>(null)
const toolListRef = ref<HTMLElement | null>(null)
let toolSortable: Sortable | null = null
let unlockAxis: (() => void) | null = null

function destroyToolSortable() {
  unlockAxis?.()
  unlockAxis = null
  toolSortable?.destroy()
  toolSortable = null
}

function initToolSortable() {
  destroyToolSortable()
  const el = toolListRef.value
  if (!el || !props.setToolOrder || props.tools.length <= 1) return
  toolSortable = Sortable.create(el, {
    animation: 180,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    direction: 'vertical',
    swapThreshold: 0.65,
    handle: '.tool-drag-handle',
    draggable: '[data-tool-item]',
    forceFallback: true,
    fallbackOnBody: true,
    fallbackTolerance: 2,
    ghostClass: 'sortable-ghost',
    fallbackClass: 'sortable-fallback',
    onStart: () => {
      unlockAxis?.()
      unlockAxis = lockSortableFallbackAxis('y')
    },
    onEnd: (evt) => {
      unlockAxis?.()
      unlockAxis = null
      const from = evt.oldDraggableIndex ?? evt.oldIndex
      const to = evt.newDraggableIndex ?? evt.newIndex
      if (from === undefined || to === undefined || from === to) return
      // 还原 Sortable 对 DOM 的改动，交由 Vue keyed v-for 统一重排
      const parent = evt.from
      const item = evt.item
      item.remove()
      const remaining = Array.from(parent.querySelectorAll('[data-tool-item]'))
      const anchor =
        remaining[from] ??
        (remaining.length > 0 ? remaining[remaining.length - 1].nextSibling : null)
      parent.insertBefore(item, anchor)

      const next = props.tools.map((t) => t.id)
      if (from < 0 || from >= next.length || to < 0 || to >= next.length) return
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      props.setToolOrder?.(next)
    },
  })
}

function onOutsidePointerDown(ev: PointerEvent) {
  if (!open.value) return
  const target = ev.target as HTMLElement | null
  if (!target) return
  if (triggerRef.value?.contains(target)) return
  if (contentRef.value?.contains(target)) return
  if (target.closest('.task-exclude-popover')) return
  if (target.closest('.msg-template-popover')) return
  // 兼容弹窗标题区（在 .ant-popover 内但不在 #content 内）
  const popoverEl = contentRef.value?.closest('.ant-popover')
  if (popoverEl?.contains(target)) return
  open.value = false
}

function onEscapeKey(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && open.value) {
    if (templatePopoverToolId.value) {
      templatePopoverToolId.value = null
      return
    }
    if (excludePopoverToolId.value) {
      excludePopoverToolId.value = null
      return
    }
    open.value = false
  }
}

watch(open, (isOpen) => {
  if (isOpen) {
    window.addEventListener('pointerdown', onOutsidePointerDown, true)
    window.addEventListener('keydown', onEscapeKey, true)
    nextTick(() => initToolSortable())
  } else {
    destroyToolSortable()
    excludePopoverToolId.value = null
    templatePopoverToolId.value = null
    window.removeEventListener('pointerdown', onOutsidePointerDown, true)
    window.removeEventListener('keydown', onEscapeKey, true)
  }
})

watch(
  [toolListRef, open, () => props.tools.map((t) => t.id).join(',')],
  ([el, isOpen]) => {
    if (isOpen && el) {
      nextTick(() => initToolSortable())
    } else if (!isOpen) {
      destroyToolSortable()
    }
  },
  { flush: 'post' },
)

onBeforeUnmount(() => {
  if (tplCopyTimer) clearTimeout(tplCopyTimer)
  destroyToolSortable()
  window.removeEventListener('pointerdown', onOutsidePointerDown, true)
  window.removeEventListener('keydown', onEscapeKey, true)
})

function kindLabel(kind: NodeKind): string {
  if (kind === 'agent') return 'ReAct'
  if (kind === 'chat-agent') return '智能体'
  if (kind === 'goal-agent') return '目标'
  if (kind === 'prompt-tuner') return '提示词调优'
  if (kind === 'argument-dag') return '论点树'
  if (kind === 'data-filter') return '数据过滤'
  if (kind === 'api-filter') return 'API 筛选'
  if (kind === 'video-download') return '视频下载'
  if (kind === 'text-to-image') return '生图'
  if (kind === 'text-to-audio') return '语音'
  if (kind === 'agent-memory') return '记忆'
  if (kind === 'system-prompt') return '提示词'
  if (kind === 'tool-manager') return '工具管理'
  if (kind === 'python-scripts') return 'Python'
  if (kind === 'shell-cli') return '命令行'
  if (kind === 'cli-client') return 'Cli端'
  if (kind === 'web-search') return '联网'
  if (kind === 'ego-skill') return 'Ego'
  if (kind === 'text-input') return '文本输入'
  if (kind === 'image-input') return '图片输入'
  if (kind === 'prompt-template') return '提示词模板'
  if (kind === 'preview') return '预览'
  if (kind === 'json-preview') return 'JSON 预览'
  if (kind === 'task-list') return '任务列表'
  if (kind === 'vector-kb') return '知识库'
  if (kind === 'api-request') return 'API'
  if (kind === 'video-read') return '读视频'
  if (kind === 'media-capture') return '视图抓取'
  if (kind === 'ffmpeg-skill') return 'FFmpeg'
  if (kind === 'sfx-skill') return 'SFX'
  if (kind === 'jev-judge') return 'Jev'
  return '节点'
}

function supportsReadOnlyToggle(kind: NodeKind): boolean {
  return (
    kind === 'json-preview' ||
    kind === 'task-list' ||
    kind === 'agent-memory' ||
    kind === 'text-input' ||
    kind === 'image-input' ||
    kind === 'prompt-template' ||
    kind === 'preview'
  )
}

function onNoteUpdate(toolId: string, value: string) {
  props.setToolNote(toolId, value)
}

function getTpl(toolId: string): AgentMessageTemplateConfig {
  return (
    props.getMessageTemplate?.(toolId) ?? {
      enabled: false,
      template: '',
      fields: [],
    }
  )
}

function patchTpl(toolId: string, patch: Partial<AgentMessageTemplateConfig>) {
  props.setMessageTemplate?.(toolId, { ...getTpl(toolId), ...patch })
}

async function copyTplConfig(toolId: string) {
  try {
    const cur = getTpl(toolId)
    const payload = JSON.stringify(
      { enabled: cur.enabled, template: cur.template, fields: cur.fields },
      null,
      2,
    )
    await navigator.clipboard.writeText(payload)
    copiedTplToolId.value = toolId
    if (tplCopyTimer) clearTimeout(tplCopyTimer)
    tplCopyTimer = setTimeout(() => {
      copiedTplToolId.value = null
    }, 1400)
    toast.push('success', '已复制表单配置')
  } catch {
    toast.push('error', '复制失败，请检查剪贴板权限')
  }
}

async function pasteTplConfig(toolId: string) {
  try {
    const raw = await navigator.clipboard.readText()
    const parsed = parseClipboardMessageTemplate(raw)
    if (!parsed) {
      toast.push('warning', '剪贴板内容不是有效的表单配置')
      return
    }
    patchTpl(toolId, parsed)
    toast.push('success', '已粘贴表单配置')
  } catch {
    toast.push('error', '读取剪贴板失败，请检查剪贴板权限')
  }
}

function getTplFieldKeys(toolId: string, relation?: 'peer' | 'child' | 'parent'): string[] {
  const keys: string[] = []
  const seen = new Set<string>()
  if (relation === 'parent') {
    seen.add('状态')
    keys.push('状态')
  }
  for (const f of getTpl(toolId).fields) {
    const k = f.key.trim()
    if (k && !seen.has(k)) {
      seen.add(k)
      keys.push(k)
    }
  }
  return keys
}

function insertTemplateVar(
  toolId: string,
  name: string,
  ev: Event,
  relation?: 'peer' | 'child' | 'parent',
) {
  const token = `{{${name}}}`
  const cur = getTpl(toolId)
  const current = cur.template
  // 父节点回复表单点击默认 {{状态}} 写入模板时，若表单尚无「状态」字段则自动添加选项字段（成功/失败）
  const extraPatch: Partial<AgentMessageTemplateConfig> = {}
  if (relation === 'parent' && name === '状态') {
    const exists = cur.fields.some((f) => f.key.trim() === '状态')
    if (!exists) {
      extraPatch.fields = [
        ...cur.fields,
        {
          key: '状态',
          description: '任务执行状态',
          required: true,
          options: ['成功', '失败'],
        },
      ]
    }
  }
  const btn = ev.currentTarget as HTMLElement | null
  const container = btn?.closest('.msg-template-body')
  const el = container?.querySelector('textarea') as HTMLTextAreaElement | null
  if (el) {
    const start = el.selectionStart ?? current.length
    const end = el.selectionEnd ?? current.length
    const next = current.slice(0, start) + token + current.slice(end)
    patchTpl(toolId, { template: next, ...extraPatch })
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + token.length
      el.setSelectionRange(pos, pos)
    })
    return
  }
  patchTpl(toolId, { template: current ? `${current}${token}` : token, ...extraPatch })
}
</script>

<template>
  <a-popover
    v-model:open="open"
    trigger="click"
    placement="bottomRight"
  >
    <template #title>
      <div class="flex items-center justify-between gap-2 text-[11.5px]">
        <div class="flex items-center gap-1.5">
          <Wrench :size="12" class="text-violet" />
          <span>已连接工具</span>
          <a-tag color="purple" class="mono text-[9.5px]">{{ tools.length }}</a-tag>
        </div>
        <slot name="header-extra" />
      </div>
    </template>

    <template #content>
      <div ref="contentRef" class="nodrag nopan w-[290px]" @mousedown.stop @wheel.stop>
        <div v-if="tools.length === 0" class="py-3 text-center text-[10.5px] text-ui-500">
          {{ emptyText }}
        </div>

        <div v-else ref="toolListRef" class="flex max-h-[260px] flex-col gap-1.5 overflow-y-auto pr-0.5">
          <div
            v-for="t in tools"
            :key="t.id"
            data-tool-item
            class="flex flex-col gap-1.5 rounded-lg bg-ui-900/80 p-2"
          >
            <div class="flex items-center justify-between gap-1.5 text-[10.5px]">
              <div class="flex min-w-0 items-center gap-1">
                <!-- 左侧拖拽排序手柄（不要 stop mousedown，否则会阻止 SortableJS 监听） -->
                <span
                  v-if="setToolOrder && tools.length > 1"
                  class="tool-drag-handle flex size-4 shrink-0 cursor-grab items-center justify-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-200 active:cursor-grabbing"
                  title="上下拖拽调整工具顺序"
                >
                  <GripVertical :size="11" />
                </span>
                <span
                  class="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-[1px] text-[9px]"
                  :class="toolBadgeClass(t.kind)"
                >
                  <Bot v-if="t.kind === 'agent'" :size="9" />
                  <MessageSquare v-else-if="t.kind === 'chat-agent'" :size="9" />
                  <ImagePlus v-else-if="t.kind === 'text-to-image'" :size="9" />
                  <Volume2 v-else-if="t.kind === 'text-to-audio' || t.kind === 'sfx-skill'" :size="9" />
                  <BookOpen v-else-if="t.kind === 'agent-memory'" :size="9" />
                  <ScrollText v-else-if="t.kind === 'system-prompt'" :size="9" />
                  <Terminal v-else-if="t.kind === 'python-scripts' || t.kind === 'shell-cli' || t.kind === 'cli-client'" :size="9" />
                  <Globe v-else-if="t.kind === 'ego-skill' || t.kind === 'web-search'" :size="9" />
                  <Braces v-else-if="t.kind === 'json-preview'" :size="9" />
                  <Eye v-else-if="t.kind === 'preview'" :size="9" />
                  <Database v-else-if="t.kind === 'vector-kb'" :size="9" />
                  <Webhook v-else-if="t.kind === 'api-request'" :size="9" />
                  <Film v-else-if="t.kind === 'video-read' || t.kind === 'media-capture' || t.kind === 'ffmpeg-skill'" :size="9" />
                  <Wrench v-else :size="9" />
                  <span>{{ kindLabel(t.kind) }}</span>
                </span>
                <span class="truncate font-medium text-ui-100" :title="t.name">{{ t.name }}</span>
                <span
                  v-if="t.relation === 'peer'"
                  class="shrink-0 rounded bg-sky-500/15 px-1 py-[1px] text-[8.5px] text-sky-300"
                  title="工具口互联：可相互发送消息"
                >
                  互通
                </span>
                <span
                  v-else-if="t.relation === 'child'"
                  class="shrink-0 rounded bg-violet-500/15 px-1 py-[1px] text-[8.5px] text-violet-300"
                  title="子智能体：接受本节点委派并仅向本节点汇报完成情况"
                >
                  子智能体
                </span>
                <span
                  v-else-if="t.relation === 'parent'"
                  class="shrink-0 rounded bg-amber-500/15 px-1 py-[1px] text-[8.5px] text-amber-300"
                  title="父智能体：本节点作为子智能体，完成后向其汇报/回复"
                >
                  父节点
                </span>
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <!-- 父节点：禁止向父节点回复开关 -->
                <button
                  v-if="t.relation === 'parent' && setParentReplyBlocked"
                  type="button"
                  class="flex size-5 items-center justify-center rounded-md transition"
                  :class="
                    isParentReplyBlocked?.(t.id)
                      ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                      : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                  "
                  :title="
                    isParentReplyBlocked?.(t.id)
                      ? '已禁止向父节点回复（点击恢复）'
                      : '禁止向父节点回复'
                  "
                  @click.stop="setParentReplyBlocked(t.id, !isParentReplyBlocked?.(t.id))"
                >
                  <Ban :size="11.5" />
                </button>
                <!-- 子智能体：禁止派发子智能体开关 -->
                <button
                  v-if="t.relation === 'child' && setChildDispatchBlocked"
                  type="button"
                  class="flex size-5 items-center justify-center rounded-md transition"
                  :class="
                    isChildDispatchBlocked?.(t.id)
                      ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                      : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                  "
                  :title="
                    isChildDispatchBlocked?.(t.id)
                      ? '已禁止派发子智能体（点击恢复）'
                      : '禁止派发子智能体'
                  "
                  @click.stop="setChildDispatchBlocked(t.id, !isChildDispatchBlocked?.(t.id))"
                >
                  <Ban :size="11.5" />
                </button>
                <!-- 智能体通信工具：消息模板 / 回复表单配置浮窗 -->
                <a-popover
                  v-if="
                    (t.relation === 'peer' ||
                      (t.relation === 'child' && !isChildDispatchBlocked?.(t.id)) ||
                      (t.relation === 'parent' && !isParentReplyBlocked?.(t.id))) &&
                    setMessageTemplate
                  "
                  :open="templatePopoverToolId === t.id"
                  trigger="click"
                  placement="bottomRight"
                  overlay-class-name="msg-template-popover"
                  @update:open="(v: boolean) => (templatePopoverToolId = v ? t.id : null)"
                >
                  <template #title>
                    <div class="flex items-center justify-between gap-2 text-[11px]">
                      <div class="flex items-center gap-1.5">
                        <MessageSquareText :size="12" class="text-sky-400" />
                        <span>{{ t.relation === 'parent' ? '回复表单' : '发消息模板' }}</span>
                      </div>
                      <!-- 通信表单复制/粘贴配置 + 开启开关 -->
                      <div class="flex items-center gap-1" @mousedown.stop>
                        <button
                          type="button"
                          class="flex size-5 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                          :title="copiedTplToolId === t.id ? '已复制' : '复制表单配置'"
                          aria-label="复制表单配置"
                          @click.stop="copyTplConfig(t.id)"
                        >
                          <Check v-if="copiedTplToolId === t.id" :size="11" class="text-emerald-400" />
                          <Copy v-else :size="11" />
                        </button>
                        <button
                          type="button"
                          class="flex size-5 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                          title="粘贴表单配置"
                          aria-label="粘贴表单配置"
                          @click.stop="pasteTplConfig(t.id)"
                        >
                          <ClipboardPaste :size="11" />
                        </button>
                        <label class="ml-0.5 flex cursor-pointer items-center gap-1 text-[10px] font-normal text-ui-300">
                          <span>开启</span>
                          <a-switch
                            size="small"
                            :checked="getTpl(t.id).enabled"
                            @update:checked="(v: boolean) => patchTpl(t.id, { enabled: v })"
                          />
                        </label>
                      </div>
                    </div>
                  </template>
                  <template #content>
                    <div class="msg-template-body nodrag nopan flex w-[272px] flex-col gap-2" @mousedown.stop @wheel.stop>
                      <div class="flex flex-col gap-1">
                        <!-- 表单字段快捷插入标签（对齐提示词模板交互；父节点回复表单默认 {{状态}} 置于右侧） -->
                        <div
                          v-if="getTplFieldKeys(t.id, t.relation).length > 0"
                          class="flex flex-wrap items-center gap-1"
                        >
                          <button
                            v-for="fieldKey in getTplFieldKeys(t.id, t.relation)"
                            :key="fieldKey"
                            type="button"
                            class="nodrag nopan mono rounded bg-accent/15 px-1.5 py-0.5 text-[9px] text-accent-hi transition hover:bg-accent/25"
                            :class="t.relation === 'parent' && fieldKey === '状态' ? 'order-last ml-auto' : ''"
                            :title="`点击插入 {{${fieldKey}}}`"
                            @mousedown.stop
                            @click.stop="insertTemplateVar(t.id, fieldKey, $event, t.relation)"
                          >
                            {{ `\{\{${fieldKey}\}\}` }}
                          </button>
                        </div>
                        <a-textarea
                          size="small"
                          :rows="3"
                          :value="getTpl(t.id).template"
                          :placeholder="
                            t.relation === 'parent'
                              ? '如：结果：{{result}}\n说明：{{detail}}'
                              : '如：任务：{{task}}\n说明：{{detail}}'
                          "
                          spellcheck="false"
                          @update:value="(v: string) => patchTpl(t.id, { template: v })"
                        />
                      </div>
                      <!-- AI 填表单字段配置 -->
                      <FormFieldEditor
                        :model-value="getTpl(t.id).fields"
                        empty-text="暂无表单字段"
                        @update:model-value="(v: FormFieldDef[]) => patchTpl(t.id, { fields: v })"
                      />
                    </div>
                  </template>
                  <button
                    type="button"
                    class="flex size-5 items-center justify-center rounded-md transition"
                    :class="
                      getTpl(t.id).enabled
                        ? 'bg-sky-500/20 text-sky-300 hover:bg-sky-500/30'
                        : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                    "
                    :title="
                      getTpl(t.id).enabled
                        ? t.relation === 'parent'
                          ? '已开启回复表单（AI 填表单后按模板回复父节点）'
                          : '已开启发消息模板（AI 填表单后按模板拼接发送）'
                        : t.relation === 'parent'
                          ? '配置回复表单'
                          : '配置发消息模板'
                    "
                    @click.stop
                  >
                    <MessageSquareText :size="11.5" />
                  </button>
                </a-popover>
                <button
                  v-if="t.kind === 'task-list' && setCanCreateTask && !t.locked"
                  type="button"
                  class="flex h-5 items-center justify-center gap-0.5 rounded-md px-1.5 text-[9.5px] transition"
                  :class="
                    canCreateTask?.(t.id) && !isToolReadOnly?.(t.id)
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-[var(--overlay-soft)] text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                  "
                  :title="
                    canCreateTask?.(t.id) && !isToolReadOnly?.(t.id)
                      ? '已开启「创建任务」权限（点击关闭，仅允许修改任务）'
                      : '未开启「创建任务」权限（当前仅可修改任务，点击开启创建权限）'
                  "
                  @click.stop="setCanCreateTask(t.id, !(canCreateTask?.(t.id) && !isToolReadOnly?.(t.id)))"
                >
                  <ListPlus :size="10.5" />
                  <span>创建</span>
                </button>
                <button
                  v-if="t.kind === 'json-preview' && setCanManageJson"
                  type="button"
                  class="flex h-5 items-center justify-center gap-0.5 rounded-md px-1.5 text-[9.5px] transition"
                  :class="
                    canManageJson?.(t.id) && !isToolReadOnly?.(t.id)
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-[var(--overlay-soft)] text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                  "
                  :title="
                    canManageJson?.(t.id) && !isToolReadOnly?.(t.id)
                      ? '已开启「管理」权限（可修改、删除、清空与覆写；点击关闭后仅允许预览和新增）'
                      : '未开启「管理」权限（当前仅允许预览和新增；点击开启修改与删除权限）'
                  "
                  @click.stop="setCanManageJson(t.id, !(canManageJson?.(t.id) && !isToolReadOnly?.(t.id)))"
                >
                  <SlidersHorizontal :size="10" />
                  <span>管理</span>
                </button>
                <button
                  v-if="t.kind === 'argument-dag' && setCanEditDag && !t.locked"
                  type="button"
                  class="flex h-5 items-center justify-center gap-0.5 rounded-md px-1.5 text-[9.5px] transition"
                  :class="
                    canEditDag?.(t.id)
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-[var(--overlay-soft)] text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                  "
                  :title="
                    canEditDag?.(t.id)
                      ? '已开启「编辑」权限（可增删改节点、连线、叙事与成文；点击关闭后仅提供只读工具）'
                      : '默认仅提供只读工具（点击开启编辑权限）'
                  "
                  @click.stop="setCanEditDag(t.id, !canEditDag?.(t.id))"
                >
                  <SlidersHorizontal :size="10" />
                  <span>编辑</span>
                </button>
                <!-- 任务列表：禁止获取的任务输入字段浮窗 -->
                <a-popover
                  v-if="t.kind === 'task-list' && setTaskExcludeInputFields"
                  :open="excludePopoverToolId === t.id"
                  trigger="click"
                  placement="bottomRight"
                  overlay-class-name="task-exclude-popover"
                  @update:open="(v: boolean) => (excludePopoverToolId = v ? t.id : null)"
                >
                  <template #title>
                    <div class="flex items-center justify-between gap-2 text-[11px]">
                      <span>禁止获取的任务输入字段</span>
                      <button
                        v-if="getTaskExcludeInputFields?.(t.id)?.trim()"
                        type="button"
                        class="text-[10px] text-ui-400 transition hover:text-ui-100"
                        @click.stop="setTaskExcludeInputFields?.(t.id, '')"
                      >
                        清空
                      </button>
                    </div>
                  </template>
                  <template #content>
                    <div class="nodrag nopan w-[240px]" @mousedown.stop @wheel.stop>
                      <a-textarea
                        size="small"
                        :rows="3"
                        :value="getTaskExcludeInputFields?.(t.id) ?? ''"
                        placeholder="逗号或换行分隔，如 body, meta.token（填 * 屏蔽全部）"
                        spellcheck="false"
                        @update:value="(v: string) => setTaskExcludeInputFields?.(t.id, v)"
                      />
                    </div>
                  </template>
                  <button
                    type="button"
                    class="flex size-5 items-center justify-center rounded-md transition"
                    :class="
                      getTaskExcludeInputFields?.(t.id)?.trim()
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                    "
                    :title="
                      getTaskExcludeInputFields?.(t.id)?.trim()
                        ? `已禁止获取输入字段：${getTaskExcludeInputFields(t.id).trim()}`
                        : '禁止获取任务输入的某些字段'
                    "
                    @click.stop
                  >
                    <Ban :size="11.5" />
                  </button>
                </a-popover>
                <button
                  v-if="supportsReadOnlyToggle(t.kind) && setToolReadOnly"
                  type="button"
                  class="flex size-5 items-center justify-center rounded-md transition"
                  :class="
                    isToolReadOnly?.(t.id)
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
                  "
                  :title="
                    isToolReadOnly?.(t.id)
                      ? '只读已开启（仅可读取，点击取消）'
                      : '设为只读（仅可读取，禁止修改）'
                  "
                  @click.stop="setToolReadOnly(t.id, !isToolReadOnly?.(t.id))"
                >
                  <Eye :size="12" />
                </button>
                <span
                  v-else-if="t.locked"
                  class="inline-flex shrink-0 items-center gap-0.5 text-[9px] text-warn"
                  title="已锁定（只读）"
                >
                  <Lock :size="9" />
                  只读
                </span>
              </div>
            </div>

            <a-input
              size="small"
              :value="getToolNote(t.id)"
              placeholder="添加使用备注（自动注入提示词，指导调用时机或参数…）"
              spellcheck="false"
              @update:value="(v: string) => onNoteUpdate(t.id, v)"
            />
          </div>
        </div>
      </div>
    </template>

    <!-- 节点右上角工具图标按钮 -->
    <button
      ref="triggerRef"
      type="button"
      class="nodrag nopan flex h-5 items-center justify-center gap-0.5 rounded-md px-1 transition"
      :class="
        open || tools.length > 0
          ? 'bg-violet/15 text-violet hover:bg-violet/25'
          : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
      "
      :title="`已连接工具（${tools.length}），点击管理与添加备注`"
      aria-label="已连接工具"
      @mousedown.stop
    >
      <Wrench :size="11" class="shrink-0" />
      <span
        v-if="tools.length > 0"
        class="mono shrink-0 text-[9px] font-semibold leading-none"
      >
        {{ tools.length }}
      </span>
    </button>
  </a-popover>
</template>
