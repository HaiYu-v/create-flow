<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import { Bot, CircleCheck, CircleExclamationPoint, Clock, LoaderCircle, Lock, Pause, Play, RefreshCw, Send, Unlock, X } from '@lucide/vue'
import { CATEGORY_META, NODE_DEFS, PORT_COLORS, isAwaitingOutput, isDynamicNode } from '@/data/nodeDefs'
import { hasNodeResult } from '@/mappers/stepBuilder'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useTaskStore } from '@/stores/useTaskStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
  flushContent?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const task = useTaskStore()
const { viewport, updateNodeInternals } = useVueFlow()
const rootEl = ref<HTMLElement | null>(null)
const def = computed(() => NODE_DEFS[props.data.kind])
const topInputs = computed(() => def.value.inputs.filter((p) => p.placement === 'top'))
const sideInputs = computed(() => def.value.inputs.filter((p) => p.placement !== 'top'))
const topOutputs = computed(() => def.value.outputs.filter((p) => p.placement === 'top'))
const sideOutputs = computed(() => def.value.outputs.filter((p) => p.placement !== 'top'))
const hasTopPorts = computed(() => topInputs.value.length > 0 || topOutputs.value.length > 0)

watch(
  () => [
    def.value.inputs.map((p) => p.id).join(','),
    def.value.outputs.map((p) => p.id).join(','),
  ],
  () => {
    nextTick(() => updateNodeInternals([props.id]))
  },
  { immediate: true },
)

const MIN_SIZE: Partial<Record<GraphNodeData['kind'], { w: number; h: number }>> = {
  'text-input': { w: 190, h: 128 },
  'image-input': { w: 190, h: 150 },
  'pdf-input': { w: 220, h: 160 },
  'json-builder': { w: 380, h: 240 },
  'text-to-image': { w: 220, h: 156 },
  'prompt-template': { w: 200, h: 132 },
  'api-request': { w: 280, h: 180 },
  'api-filter': { w: 300, h: 190 },
  'data-filter': { w: 300, h: 220 },
  'jev-judge': { w: 310, h: 210 },
  'judge': { w: 400, h: 320 },
  'quality-judge': { w: 400, h: 360 },
  'project-read': { w: 300, h: 220 },
  'cli-client': { w: 380, h: 360 },
  'ego-skill': { w: 240, h: 148 },
  'media-capture': { w: 300, h: 196 },
  'ffmpeg-skill': { w: 256, h: 148 },
  'sfx-skill': { w: 256, h: 148 },
  agent: { w: 380, h: 360 },
  'chat-agent': { w: 380, h: 360 },
  'prompt-tuner': { w: 380, h: 360 },
  'argument-dag': { w: 640, h: 460 },
  'agent-memory': { w: 260, h: 190 },
  'python-scripts': { w: 280, h: 190 },
  'vector-kb': { w: 300, h: 220 },
  'canvas-editor': { w: 720, h: 704 },
  storyboard: { w: 460, h: 240 },
  preview: { w: 210, h: 140 },
  'json-preview': { w: 300, h: 200 },
}

const minBounds = computed(
  () =>
    MIN_SIZE[props.data.kind] ??
    (def.value.isAgentBased
      ? { w: 300, h: 210 }
      : { w: Math.min(def.value.width, 200), h: 96 }),
)
const contentMinH = ref(0)

function measureContentMinHeight(): number {
  const el = rootEl.value
  if (!el) return 0
  const prevHeight = el.style.height
  const borderY = Math.max(0, el.offsetHeight - el.clientHeight)
  el.style.height = '0px'
  const needed = Math.ceil(el.scrollHeight + borderY)
  el.style.height = prevHeight
  return needed
}

watch(
  () => props.data.height,
  (h) => {
    if (!h) contentMinH.value = 0
  },
)

const effectiveMinH = computed(() => Math.max(minBounds.value.h, contentMinH.value))

const nodeStyle = computed(() => ({
  width: `${Math.max(minBounds.value.w, props.data.width ?? def.value.width)}px`,
  ...(props.data.height ? { height: `${Math.max(effectiveMinH.value, props.data.height)}px` } : {}),
}))

function startResize(axis: 'e' | 's' | 'se', event: MouseEvent) {
  event.stopPropagation()
  event.preventDefault()
  const el = rootEl.value
  if (!el) return

  graph.captureHistorySnapshot()
  const startX = event.clientX
  const startY = event.clientY
  const startW = props.data.width ?? el.offsetWidth
  const startH = Math.max(props.data.height ?? el.offsetHeight, el.offsetHeight)
  const minW = minBounds.value.w
  const measuredMinH = measureContentMinHeight()
  contentMinH.value = measuredMinH
  const minH = Math.max(minBounds.value.h, measuredMinH)

  const onMove = (e: MouseEvent) => {
    const zoom = viewport.value.zoom || 1
    const dx = (e.clientX - startX) / zoom
    const dy = (e.clientY - startY) / zoom
    const nextW = axis === 'e' || axis === 'se' ? Math.max(minW, Math.round(startW + dx)) : props.data.width
    const nextH = axis === 's' || axis === 'se' ? Math.max(minH, Math.round(startH + dy)) : props.data.height
    graph.resizeNode(props.id, nextW, nextH)
  }

  const onUp = () => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    const current = graph.nodes.find((n) => n.id === props.id)
    if (current?.parentNode) {
      graph.fitGroupBounds(current.parentNode)
    }
  }

  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

function onWidgetsWheel(e: WheelEvent) {
  const el = e.currentTarget as HTMLElement | null
  if (!el) return
  if (el.scrollHeight > el.clientHeight + 1) {
    e.stopPropagation()
  }
}
const accent = computed(() => CATEGORY_META[def.value.category].accent)
const isSelected = computed(() => props.selected === true || graph.selectedNodeId === props.id)
const waiting = computed(() => props.data.state === 'waiting')
const running = computed(() => props.data.state === 'running')
const done = computed(() => props.data.state === 'done')
const failed = computed(() => props.data.state === 'error')
const locked = computed(() => props.data.locked === true)
const dynamic = computed(() => isDynamicNode(props.data.kind))
const awaitingOutput = computed(() => isAwaitingOutput(props.data))
const hasResult = computed(() => {
  if (running.value || waiting.value || failed.value) return false
  const node = graph.nodes.find((item) => item.id === props.id)
  return !!node && hasNodeResult(node)
})
const isAgentMode = computed(() => props.data.executor === 'agent')
const queue = computed(() => props.data.inputQueue ?? [])

const editing = ref(false)
const draft = ref('')
const titleInput = ref<HTMLInputElement | null>(null)

function startEdit() {
  draft.value = props.data.title
  editing.value = true
  nextTick(() => {
    titleInput.value?.focus()
    titleInput.value?.select()
  })
}

function commitEdit() {
  if (!editing.value) return
  editing.value = false
  const trimmed = draft.value.trim()
  if (trimmed && trimmed !== props.data.title) {
    graph.renameNode(props.id, trimmed)
  }
}

function cancelEdit() {
  editing.value = false
}

const summary = computed(() => {
  const widgets = props.data.widgets
  switch (props.data.kind) {
    case 'image-input':
      return String(widgets.file ?? '') ? '已选择图片' : '未选择图片'
    case 'pdf-input':
      return String(widgets.filename ?? '') ? `${widgets.filename}${Number(widgets.pages) > 0 ? ` · ${widgets.pages} 页` : ''}` : '未选择文件'
    case 'text-to-image':
      return `${widgets.clarity ?? '1K'} · ${widgets.aspectRatio ?? '1:1'} · ×${widgets.count}`
    case 'text-to-text':
      return `${models.labelOf(String(widgets.model ?? ''))} · ≤${widgets.length} 字`
    case 'image-to-text':
      return String(widgets.question ?? '')
    case 'prompt-template':
      return String(widgets.template ?? '')
    case 'save-file':
      return `${String(widgets.directory || '').trim() || '全局保存目录'} / ${widgets.naming}`
    default:
      return ''
  }
})
</script>

<template>
  <div
    ref="rootEl"
    class="nowheel group relative flex flex-col rounded-xl border bg-ui-850 text-ui-100 transition-[border-color] duration-150 [contain:layout_style]"
    :class="[
      isSelected
        ? 'border-accent/60 shadow-[0_0_0_1px_rgba(86,134,254,0.25),0_14px_30px_-18px_rgba(0,0,0,0.9)]'
        : locked
          ? 'border-warn/40 hover:border-warn/65'
          : 'border-line hover:border-line-strong',
      waiting && 'border-warn/60 shadow-[0_0_0_1px_rgba(247,173,49,0.2)]',
      running && 'node-running-glow',
      failed && 'border-danger/50',
    ]"
    :style="nodeStyle"
  >
    <!-- 顶部工具与配置同步连接点（统一挂载在组件头部上边缘） -->
    <div
      v-if="hasTopPorts"
      class="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-center gap-7"
    >
      <div
        v-for="port in topInputs"
        :key="`top-in-${port.id}`"
        class="pointer-events-auto relative flex flex-col items-center"
        :title="port.type === 'CONFIG' ? `${port.label}（配置同步）` : `${port.label}（工具接入）`"
      >
        <Handle
          type="target"
          :position="Position.Top"
          :id="port.id"
          :style="{
            '--handle-color': PORT_COLORS[port.type],
            top: '-4px',
            left: '50%',
            transform: 'translateX(-50%)',
          }"
        />
        <span
          class="mt-1 rounded-b-md px-1.5 py-[1px] text-[8.5px] leading-tight"
          :class="
            port.type === 'CONFIG'
              ? 'bg-cyan-400/15 text-cyan-300'
              : 'bg-violet/15 text-violet'
          "
        >
          {{ port.label }}
        </span>
      </div>
      <div
        v-for="port in topOutputs"
        :key="`top-out-${port.id}`"
        class="pointer-events-auto relative flex flex-col items-center"
        :title="port.type === 'CONFIG' ? `${port.label}（双向配置同步）` : `${port.label}（工具：仅可连入 ReAct / 智能体 / 分镜）`"
      >
        <Handle
          type="source"
          :position="Position.Top"
          :id="port.id"
          :style="{
            '--handle-color': PORT_COLORS[port.type],
            top: '-4px',
            left: '50%',
            transform: 'translateX(-50%)',
          }"
        />
        <span
          class="mt-1 rounded-b-md px-1.5 py-[1px] text-[8.5px] leading-tight"
          :class="
            port.type === 'CONFIG'
              ? 'bg-cyan-400/15 text-cyan-300'
              : 'bg-violet/15 text-violet'
          "
        >
          {{ port.label }}
        </span>
      </div>
    </div>

    <header
      class="flex shrink-0 items-center gap-2 px-2.5"
      :class="hasTopPorts ? 'pb-2 pt-4' : 'py-2'"
    >
      <span
        class="grid size-[20px] shrink-0 place-items-center rounded-md bg-[var(--overlay-soft)]"
        :style="{ color: accent }"
      >
        <component :is="def.icon" :size="12" :stroke-width="2" />
      </span>

      <div class="min-w-0 flex-1 leading-none">
        <a-input
          v-if="editing"
          ref="titleInput"
          v-model:value="draft"
          size="small"
          class="nodrag nopan w-full min-w-0 text-[12.5px] font-medium"
          :spellcheck="false"
          @mousedown.stop
          @keydown.enter.prevent="commitEdit"
          @keydown.escape.prevent.stop="cancelEdit"
          @blur="commitEdit"
        />
        <div v-else class="flex min-w-0 items-center gap-1.5">
          <span
            class="cursor-text truncate text-[12.5px] font-medium text-ui-100"
            title="双击重命名"
            @dblclick.stop="startEdit"
          >
            {{ data.title }}
          </span>
          <span class="shrink-0 text-[9px] text-ui-400">{{ dynamic ? '动态' : '静态' }}</span>
          <span
            v-if="isAgentMode"
            class="mono inline-flex shrink-0 items-center gap-0.5 rounded bg-warn/15 px-1 py-[1px] text-[8px] text-warn"
            title="由外部 Agent 通过 MCP 执行"
          >
            <Bot :size="8" />
            MCP
          </span>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <span
          v-if="waiting"
          class="mono flex shrink-0 items-center gap-1 rounded bg-warn/15 px-1.5 py-0.5 text-[8.5px] text-warn"
        >
          <Clock :size="9" class="animate-pulse" />
          等待 Agent
        </span>
        <span v-else-if="running" class="mono flex items-center gap-1 text-[9px] text-accent-hi">
          <LoaderCircle :size="10" class="animate-spin-slow" />
          {{ data.progress }}%
        </span>
        <span v-else-if="awaitingOutput && !failed" class="text-[10px] text-warn">待输出</span>
        <CircleCheck v-else-if="done" :size="12" class="text-success" />
        <CircleExclamationPoint v-else-if="failed" :size="12" class="text-danger" />

        <div class="flex shrink-0 items-center gap-0.5">
          <slot name="header-actions" />

          <button
            class="nodrag nopan flex size-5 items-center justify-center rounded-md transition-colors duration-150"
            :class="
              locked
                ? 'bg-warn/15 text-warn hover:bg-warn/25'
                : 'text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
            "
            :title="locked ? '已锁定输出（点击解锁）' : '锁定输出（固定当前结果，不再重新生成）'"
            :aria-label="locked ? '解锁输出' : '锁定输出'"
            @mousedown.stop
            @click.stop="graph.toggleNodeLock(id)"
          >
            <Lock v-if="locked" :size="11" />
            <Unlock v-else :size="11" />
          </button>

          <!-- 触发处理与动态节点手动输出 -->
          <button
            class="nodrag nopan flex size-5 items-center justify-center rounded-md text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-35"
            title="触发节点"
            aria-label="触发节点"
            :disabled="task.status === 'running' || locked || running || waiting || awaitingOutput || queue.length > 0"
            @mousedown.stop
            @click.stop="task.runFromNode(id)"
          >
            <RefreshCw :size="11" :class="running && 'animate-spin-slow'" />
          </button>
          <button
            v-if="dynamic && (sideOutputs.length || $slots['ports-right'])"
            class="nodrag nopan flex h-5 items-center justify-center gap-1 rounded-md bg-accent/10 px-1 text-[10px] text-accent-hi hover:bg-accent/20 disabled:opacity-35"
            title="将当前结果输出到下游"
            aria-label="输出到下游"
            :disabled="locked || !hasResult || (task.status === 'running' && !awaitingOutput)"
            @mousedown.stop
            @click.stop="task.releaseOutput(id)"
          >
            <Send :size="10" />
            <span>输出</span>
          </button>
        </div>
      </div>
    </header>

    <div class="relative flex min-h-0 flex-1 flex-col pt-1">
      <div
        v-if="sideInputs.length > 0 || sideOutputs.length > 0 || $slots['ports-left'] || $slots['ports-right']"
        class="flex shrink-0 items-start justify-between gap-2 px-2.5"
      >
        <div class="flex flex-col gap-0.5">
          <div v-for="port in sideInputs" :key="port.id" class="relative flex h-[15px] items-center">
            <Handle
              type="target"
              :position="Position.Left"
              :id="port.id"
              :style="{ '--handle-color': PORT_COLORS[port.type], left: '-11px' }"
            />
            <span class="text-[10px] leading-none text-ui-300">{{ port.label }}</span>
          </div>
          <slot name="ports-left" />
        </div>

        <div class="flex flex-col items-end gap-0.5">
          <div
            v-for="port in sideOutputs"
            :key="port.id"
            class="relative flex h-[15px] items-center"
          >
            <span class="text-[10px] leading-none text-ui-400">{{ port.label }}</span>
            <Handle
              type="source"
              :position="Position.Right"
              :id="port.id"
              :style="{ '--handle-color': PORT_COLORS[port.type], right: '-11px' }"
            />
          </div>
          <slot name="ports-right" />
        </div>
      </div>

      <div
        v-if="summary && !$slots.widgets"
        class="mono mx-2.5 mb-2 mt-1.5 truncate rounded-md border border-line bg-[var(--overlay-faint)] px-1.5 py-[3px] text-[9.5px] text-ui-400"
      >
        {{ summary }}
      </div>

      <!-- 统一内容容器：随节点宽高拉伸，超出组件框时内部滚动，绝不溢出组件边框外 -->
      <div
        v-if="$slots.widgets"
        data-node-content="true"
        class="flex min-h-0 min-w-0 flex-1 flex-col"
        :class="flushContent ? 'overflow-visible px-0 pb-0' : 'overflow-x-hidden overflow-y-auto px-2.5 pb-2'"
        @wheel="onWidgetsWheel"
      >
        <slot name="widgets" />
      </div>

      <!-- 节点待处理队列（参考智能体待发送队列：展示队列条数、来源、暂停/继续与删除） -->
      <div
        v-if="queue.length > 0"
        class="nodrag nopan mx-2.5 mb-2 flex shrink-0 flex-col gap-1 rounded-lg bg-ui-950/75 px-2 py-1 text-[9.5px]"
        @mousedown.stop
        @wheel.stop
      >
        <div class="flex items-center justify-between gap-1.5 text-[9px] text-ui-400">
          <span>
            排队处理（{{ queue.length }}）· {{ data.queuePaused ? '已暂停' : dynamic ? '输出后处理下一条' : '依次处理' }}
          </span>
          <div class="flex items-center gap-1">
            <!-- 待处理输入的暂停与恢复 -->
            <button
              v-if="!data.queuePaused"
              type="button"
              class="inline-flex items-center justify-center gap-0.5 rounded px-1 py-0.5 text-ui-400 hover:bg-[var(--overlay-hover)]"
              @click.stop="task.pauseQueue(id)"
            >
              <Pause :size="9" />
              <span>暂停</span>
            </button>
            <button
              v-else
              type="button"
              class="inline-flex items-center justify-center gap-0.5 rounded bg-accent/20 px-1.5 py-0.5 text-[9px] font-medium text-accent-hi transition hover:bg-accent/30"
              @click.stop="task.resumeQueue(id)"
            >
              <Play :size="9" />
              <span>继续</span>
            </button>
            <button
              type="button"
              class="rounded px-1 py-0.5 text-[9px] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              @click.stop="task.removeQueuedInput(id)"
            >
              清空
            </button>
          </div>
        </div>
        <div class="flex max-h-[100px] flex-col gap-1 overflow-y-auto">
          <div
            v-for="(item, idx) in queue"
            :key="item.id"
            class="flex items-center gap-1 rounded bg-ui-900/75 px-1.5 py-0.5 text-ui-200"
          >
            <span class="mono shrink-0 text-[8.5px] text-ui-500">#{{ idx + 1 }}</span>
            <span class="shrink-0 rounded bg-accent/15 px-1 py-[1px] text-[8.5px] text-accent-hi">
              {{ item.sourceLabel }}
            </span>
            <span class="min-w-0 flex-1 truncate text-[9.5px] text-ui-300" :title="item.preview">
              {{ item.preview }}
            </span>
            <button
              type="button"
              class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 transition hover:bg-rose-500/15 hover:text-rose-300"
              title="移出队列"
              @click.stop="task.removeQueuedInput(id, item.id)"
            >
              <X :size="9.5" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <div
      v-if="running"
      class="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden rounded-b-xl bg-[var(--overlay-soft)]"
    >
      <div
        class="h-full bg-accent transition-[width] duration-200 ease-linear"
        :style="{ width: `${data.progress}%` }"
      />
    </div>

    <!-- right edge resize handle -->
    <div
      class="nodrag nopan absolute bottom-3 right-0 top-10 w-[5px] cursor-ew-resize"
      title="拖动调整宽度"
      @mousedown="startResize('e', $event)"
    />
    <!-- bottom edge resize handle -->
    <div
      class="nodrag nopan absolute bottom-0 left-3 right-3 h-[5px] cursor-ns-resize"
      title="拖动调整高度"
      @mousedown="startResize('s', $event)"
    />
    <!-- bottom-right corner resize handle -->
    <div
      class="nodrag nopan absolute bottom-0 right-0 grid size-3.5 cursor-nwse-resize place-items-end p-[3px] opacity-0 transition-opacity group-hover:opacity-100"
      title="拖动调整大小"
      @mousedown="startResize('se', $event)"
    >
      <svg viewBox="0 0 8 8" class="size-2 text-ui-500">
        <path d="M7 1L1 7M7 4.5L4.5 7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
      </svg>
    </div>
  </div>
</template>
