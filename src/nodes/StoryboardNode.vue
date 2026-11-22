<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import {
  FileText,
  Image as ImageIcon,
  ImagePlus,
  LoaderCircle,
  Lock,
  Plus,
  Repeat,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import { PORT_COLORS } from '@/data/nodeDefs'
import { storyboardLoopBase, type ImageLoopConfig } from '@/mappers/workflowMapper'
import { submitPlan, subscribeRunEvents } from '@/services/cloudApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import { getThumbnailUrl } from '@/utils/thumbCache'

export interface StoryboardItem {
  id: string
  name: string
  desc: string
  model?: string
  image: string
  lockText?: boolean
  lockImage?: boolean
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const toast = useToastStore()
const { updateNodeInternals } = useVueFlow()

const loadingKey = ref<string | null>(null) // `${rowId}:text` | `${rowId}:image`
const lightboxUrl = ref<string | null>(null)
const lightboxTitle = ref('')

// 虚拟滚动状态（支持按图片比例动态行高）
const ROW_GAP = 6 // space-y-1.5
const OVERSCAN = 4
const DEFAULT_ROW_HEIGHT = 108
const scrollEl = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
const viewportHeight = ref(320)
const rowHeights = ref<Record<string, number>>({})
let resizeObserver: ResizeObserver | null = null
let handleSyncTimer: ReturnType<typeof setTimeout> | null = null
let rafScroll = 0
let rafMeasure = 0

const textModel = computed({
  get: () => String(props.data.widgets.textModel ?? ''),
  set: (value: string) => graph.updateWidget(props.id, 'textModel', value),
})

const imageConcurrency = computed({
  get: () => {
    const n = Number(props.data.widgets.imageConcurrency)
    return Number.isFinite(n) && n >= 1 ? Math.min(20, Math.round(n)) : 5
  },
  set: (value: number) => {
    const clamped = Math.max(1, Math.min(20, Math.round(Number(value) || 5)))
    graph.updateWidget(props.id, 'imageConcurrency', clamped)
  },
})

const autoGenerateImage = computed({
  get: () => props.data.widgets.autoGenerateImage === true,
  set: (value: boolean) => graph.updateWidget(props.id, 'autoGenerateImage', value),
})

const textModelGroups = computed(() =>
  models.providers
    .map((provider) => ({
      id: provider.id,
      name: provider.name,
      models: models
        .modelsFor('text')
        .filter((entry) => entry.provider.id === provider.id)
        .map((entry) => entry.model),
    }))
    .filter((group) => group.models.length > 0),
)

function loopInfo(baseHandle: string) {
  const outEdge = graph.edges.find(
    (e) =>
      e.source === props.id &&
      typeof e.sourceHandle === 'string' &&
      storyboardLoopBase(e.sourceHandle) === baseHandle,
  )
  const inEdge = graph.edges.find(
    (e) =>
      e.target === props.id &&
      typeof e.targetHandle === 'string' &&
      storyboardLoopBase(e.targetHandle) === baseHandle,
  )
  if (outEdge && inEdge) {
    const targetNode = graph.nodes.find((n) => n.id === inEdge.source)
    return { complete: true, partial: false, label: targetNode?.data.title ?? '生图组件' }
  }
  if (outEdge || inEdge) {
    return { complete: false, partial: true, label: '待闭环' }
  }
  return { complete: false, partial: false, label: '' }
}

const unifiedLoopInfo = computed(() => loopInfo('imageLoop'))

const shotPromptMap = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const edge of graph.edges) {
    if (edge.target !== props.id || typeof edge.targetHandle !== 'string') continue
    if (!edge.targetHandle.startsWith('shot-')) continue
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (src) map[edge.targetHandle.slice(5)] = src.data.title
  }
  return map
})

function resolveHandleText(handleId: string): string {
  const edge = graph.edges.find((e) => e.target === props.id && e.targetHandle === handleId)
  if (!edge) return ''
  const src = graph.nodes.find((n) => n.id === edge.source)
  if (!src) return ''
  return String(
    src.data.outputs?.TEXT ?? src.data.previewText ?? src.data.widgets.text ?? src.data.widgets.template ?? '',
  ).trim()
}

const items = computed<StoryboardItem[]>(() => {
  const raw = props.data.widgets.items
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.map((row, idx) => ({
          id: String(row.id || `s${idx + 1}`),
          name: String(row.name ?? ''),
          desc: String(row.desc || row.prompt || ''),
          model: String(row.model ?? ''),
          image: String(row.image ?? ''),
          lockText: row.lockText === true,
          lockImage: row.lockImage === true,
        }))
      }
    } catch {
      /* fallback */
    }
  }
  return []
})

const allTextLocked = computed(
  () => items.value.length > 0 && items.value.every((row) => row.lockText === true),
)
const allImageLocked = computed(
  () => items.value.length > 0 && items.value.every((row) => row.lockImage === true),
)

const layoutMetrics = computed(() => {
  const list = items.value
  const heights = rowHeights.value
  const offsets: number[] = new Array(list.length)
  let y = 0
  for (let i = 0; i < list.length; i += 1) {
    offsets[i] = y
    const h = heights[list[i].id] ?? DEFAULT_ROW_HEIGHT
    y += h + (i < list.length - 1 ? ROW_GAP : 0)
  }
  return { offsets, totalHeight: y }
})

const totalHeight = computed(() => layoutMetrics.value.totalHeight)

const visibleRange = computed(() => {
  const list = items.value
  if (list.length === 0) return { start: 0, end: 0 }
  const { offsets } = layoutMetrics.value
  const heights = rowHeights.value
  const top = scrollTop.value
  const bottom = top + Math.max(120, viewportHeight.value)

  let start = 0
  while (start < list.length && offsets[start] + (heights[list[start].id] ?? DEFAULT_ROW_HEIGHT) < top) {
    start += 1
  }
  let end = start
  while (end < list.length && offsets[end] < bottom) {
    end += 1
  }
  return {
    start: Math.max(0, start - OVERSCAN),
    end: Math.min(list.length, end + OVERSCAN),
  }
})

const offsetY = computed(() => layoutMetrics.value.offsets[visibleRange.value.start] ?? 0)
const visibleRows = computed(() =>
  items.value.slice(visibleRange.value.start, visibleRange.value.end).map((row, i) => ({
    row,
    idx: visibleRange.value.start + i,
  })),
)

function measureVirtualMetrics() {
  const el = scrollEl.value
  if (!el) return
  if (el.clientHeight > 0 && el.clientHeight !== viewportHeight.value) {
    viewportHeight.value = el.clientHeight
  }

  const next: Record<string, number> = { ...rowHeights.value }
  let changed = false
  const rowEls = el.querySelectorAll<HTMLElement>('[data-sb-row]')
  for (const rowEl of rowEls) {
    const rowId = rowEl.dataset.sbRowId
    const h = rowEl.offsetHeight
    if (rowId && h > 40 && next[rowId] !== h) {
      next[rowId] = h
      changed = true
    }
  }
  if (changed) {
    rowHeights.value = next
  }
}

function scheduleMeasure() {
  if (rafMeasure) return
  rafMeasure = requestAnimationFrame(() => {
    rafMeasure = 0
    measureVirtualMetrics()
  })
}

function scheduleHandleSync() {
  const hasRowEdges = graph.edges.some(
    (e) =>
      (e.target === props.id &&
        typeof e.targetHandle === 'string' &&
        (e.targetHandle.startsWith('shot-') || e.targetHandle.startsWith('loop-'))) ||
      (e.source === props.id &&
        typeof e.sourceHandle === 'string' &&
        e.sourceHandle.startsWith('loop-')),
  )
  if (!hasRowEdges) return
  if (handleSyncTimer) clearTimeout(handleSyncTimer)
  handleSyncTimer = setTimeout(() => {
    handleSyncTimer = null
    updateNodeInternals([props.id])
  }, 140)
}

function onListScroll(event: Event) {
  const el = event.target as HTMLElement
  if (rafScroll) return
  rafScroll = requestAnimationFrame(() => {
    rafScroll = 0
    scrollTop.value = el.scrollTop
    scheduleHandleSync()
  })
}

onMounted(() => {
  nextTick(() => {
    measureVirtualMetrics()
    updateNodeInternals([props.id])
  })
  if (typeof ResizeObserver !== 'undefined' && scrollEl.value) {
    resizeObserver = new ResizeObserver(() => {
      scheduleMeasure()
      scheduleHandleSync()
    })
    resizeObserver.observe(scrollEl.value)
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  if (handleSyncTimer) {
    clearTimeout(handleSyncTimer)
    handleSyncTimer = null
  }
  if (rafScroll) {
    cancelAnimationFrame(rafScroll)
    rafScroll = 0
  }
  if (rafMeasure) {
    cancelAnimationFrame(rafMeasure)
    rafMeasure = 0
  }
})

watch(
  () => props.data.width,
  () => {
    rowHeights.value = {}
    nextTick(scheduleMeasure)
  },
)

watch(
  () => items.value.length,
  () => {
    nextTick(() => {
      measureVirtualMetrics()
      const el = scrollEl.value
      if (el) {
        const maxScroll = Math.max(0, totalHeight.value - viewportHeight.value)
        if (el.scrollTop > maxScroll) {
          el.scrollTop = maxScroll
          scrollTop.value = maxScroll
        }
      }
      scheduleHandleSync()
    })
  },
)

function saveItems(next: StoryboardItem[]) {
  graph.updateWidget(props.id, 'items', JSON.stringify(next))
}

function updateRow(index: number, patch: Partial<StoryboardItem>) {
  const next = items.value.map((row, i) => (i === index ? { ...row, ...patch } : row))
  saveItems(next)
}

function toggleAllTextLock() {
  if (items.value.length === 0) return
  const nextLocked = !allTextLocked.value
  saveItems(items.value.map((row) => ({ ...row, lockText: nextLocked })))
}

function toggleAllImageLock() {
  if (items.value.length === 0) return
  const nextLocked = !allImageLocked.value
  saveItems(items.value.map((row) => ({ ...row, lockImage: nextLocked })))
}

function addRow() {
  const idx = items.value.length + 1
  saveItems([
    ...items.value,
    {
      id: `s${Date.now().toString(36)}`,
      name: `分镜 ${idx}`,
      desc: '',
      model: '',
      image: '',
      lockText: false,
      lockImage: false,
    },
  ])
}

function removeRow(index: number) {
  const row = items.value[index]
  saveItems(items.value.filter((_, i) => i !== index))
  if (row) {
    const shotHandle = `shot-${row.id}`
    const loopIn = `loop-${row.id}-in`
    const loopOut = `loop-${row.id}-out`
    const stale = graph.edges.filter(
      (e) =>
        (e.target === props.id && (e.targetHandle === shotHandle || e.targetHandle === loopIn)) ||
        (e.source === props.id && e.sourceHandle === loopOut),
    )
    for (const edge of stale) graph.removeEdge(edge.id)
  }
}

function openLightbox(row: StoryboardItem) {
  if (!row.image) return
  lightboxUrl.value = row.image
  lightboxTitle.value = row.name || '分镜图片'
}

async function generateShotText(index: number) {
  const row = items.value[index]
  if (!row) return
  if (row.lockText) {
    toast.push('warning', `分镜 #${index + 1} 文案已锁定`, '请先解锁再生成文案')
    return
  }
  if (loadingKey.value) return

  const chosenTextModel = textModel.value
  if (!chosenTextModel) {
    toast.push('warning', '请先选择「分镜文本模型」')
    return
  }

  const script = resolveHandleText('script')
  const unified = resolveHandleText('prompt')
  const shotExt = resolveHandleText(`shot-${row.id}`)
  const owner = models.find(chosenTextModel)?.provider

  const prompt = `你是一名专业影视分镜师。请为第 ${index + 1} 个分镜生成中文分镜名和中文分镜画面描述（直接用于生图，包含景别、主体动作、环境、光影、氛围）。
${unified ? `统一视觉风格：${unified}\n` : ''}${script ? `参考文案：\n${script}\n` : ''}${shotExt ? `本分镜参考输入：${shotExt}\n` : ''}${row.name || row.desc ? `当前分镜信息：名称「${row.name}」，描述「${row.desc}」\n` : ''}
请严格只输出一个 JSON 对象，不要包含其他文字：
{"name": "4-8字中文分镜名", "desc": "完整中文画面描述"}`

  const key = `${row.id}:text`
  loadingKey.value = key

  try {
    const res = await submitPlan(settings.normalizedUrl, {
      version: 1,
      name: `storyboard-text-${index + 1}`,
      steps: [
        {
          id: '1',
          type: 'text-input',
          title: '分镜生成指令',
          executor: 'auto',
          params: { text: prompt },
          inputs: {},
        },
        {
          id: '2',
          type: 'text-to-text',
          title: `生成分镜文案 · #${index + 1}`,
          executor: props.data.executor ?? 'auto',
          params: {
            model: chosenTextModel,
            length: 2048,
            temperature: 0.7,
            ...(owner
              ? {
                  modelProvider: owner.id,
                  modelProtocol: owner.protocol,
                  apiBaseUrl: owner.baseURL,
                  apiKeyEnv: owner.apiKeyEnv,
                  ...(owner.protocol === 'local-cli' && owner.cli
                    ? { cliConfig: JSON.stringify(owner.cli) }
                    : {}),
                }
              : {}),
          },
          inputs: { prompt: ['1', 'TEXT'] },
        },
      ],
    })

    let latestText = ''
    const stop = subscribeRunEvents(
      settings.normalizedUrl,
      res.taskId,
      (ev) => {
        if (ev.nodeId === '2' && ev.state === 'waiting') {
          stop()
          loadingKey.value = null
          toast.push('warning', `分镜 #${index + 1} 文案等待 Agent 认领`, '请检查文本模型 API Key 配置')
          return
        }
        if (ev.nodeId === '2' && (ev.outputs?.TEXT || ev.previewText)) {
          latestText = ev.outputs?.TEXT ?? ev.previewText ?? latestText
        }
        if (ev.type === 'done') {
          stop()
          loadingKey.value = null
          const cleaned = latestText
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
          if (!cleaned || cleaned.startsWith('> 提示：')) {
            toast.push('error', `分镜 #${index + 1} 文案生成失败`, '模型未输出有效正文，请重试')
            return
          }
          const match = cleaned.match(/\{[\s\S]*\}/)
          if (match) {
            try {
              const obj = JSON.parse(match[0]) as { name?: string; desc?: string }
              updateRow(index, {
                name: obj.name?.trim() || row.name,
                desc: obj.desc?.trim() || row.desc,
              })
              toast.push('success', `分镜 #${index + 1} 文案已生成`)
              return
            } catch {
              /* fallback to raw text */
            }
          }
          updateRow(index, { desc: cleaned })
          toast.push('success', `分镜 #${index + 1} 文案已生成`)
        } else if (ev.type === 'error' || ev.type === 'cancelled') {
          stop()
          loadingKey.value = null
          if (ev.type === 'error') {
            toast.push('error', `分镜 #${index + 1} 文案生成失败`, ev.message ?? '')
          }
        }
      },
      () => {
        stop()
        loadingKey.value = null
      },
    )
  } catch (error) {
    loadingKey.value = null
    toast.push('error', '文案生成失败', error instanceof Error ? error.message : String(error))
  }
}

async function generateShotImage(index: number) {
  const row = items.value[index]
  if (!row) return
  if (row.lockImage) {
    toast.push('warning', `分镜 #${index + 1} 图片已锁定`, '请先解锁再生成图片')
    return
  }
  if (loadingKey.value) return

  const unified = resolveHandleText('prompt')
  const shotText = resolveHandleText(`shot-${row.id}`) || row.desc.trim()
  const fullPrompt = [unified, shotText].filter(Boolean).join('，')

  if (!fullPrompt) {
    toast.push('warning', '请先填写分镜描述或接入外部提示词')
    return
  }

  // 从当前执行计划中取出本行或统一的内循环生图组件配置
  const sbStep = graph.plan.steps.find((s) => s.id === props.id)
  let loop: ImageLoopConfig | null = null
  if (sbStep) {
    if (typeof sbStep.params.shotImageLoops === 'string') {
      try {
        const map = JSON.parse(sbStep.params.shotImageLoops) as Record<string, ImageLoopConfig>
        if (map[row.id]) loop = map[row.id]
      } catch {
        /* ignore */
      }
    }
    if (!loop && typeof sbStep.params.unifiedImageLoop === 'string') {
      try {
        loop = JSON.parse(sbStep.params.unifiedImageLoop) as ImageLoopConfig
      } catch {
        /* ignore */
      }
    }
  }

  if (!loop || loop.steps.length === 0) {
    toast.push(
      'warning',
      '请先连线内循环生图组件',
      '将生图组件的输入和输出都连到分镜的「生图循环」端口后再生成图片',
    )
    return
  }

  const key = `${row.id}:image`
  loadingKey.value = key

  const promptInputId = '__sb_prompt__'
  const planSteps = [
    {
      id: promptInputId,
      type: 'text-input' as const,
      title: '分镜描述',
      executor: 'auto' as const,
      params: { text: fullPrompt },
      inputs: {},
    },
    ...loop.steps.map((s) =>
      s.id === loop!.entryNodeId
        ? {
            ...s,
            inputs: {
              ...s.inputs,
              [loop!.entryPort]: [promptInputId, 'TEXT'] as [string, string],
            },
          }
        : s,
    ),
  ]

  try {
    const res = await submitPlan(settings.normalizedUrl, {
      version: 1,
      name: `storyboard-image-${row.name || index + 1}`,
      steps: planSteps,
    })

    const exitId = loop.exitNodeId
    const stop = subscribeRunEvents(
      settings.normalizedUrl,
      res.taskId,
      (ev) => {
        if (ev.nodeId === exitId && ev.state === 'waiting') {
          stop()
          loadingKey.value = null
          toast.push('info', `分镜 #${index + 1} 等待 Agent 认领`, `Run ${res.taskId}`)
          return
        }
        if (ev.nodeId === exitId && (ev.previewUrl || ev.outputs?.IMAGE)) {
          const url = ev.outputs?.IMAGE ?? ev.previewUrl
          if (url) updateRow(index, { image: url })
        }
        if (ev.type === 'done') {
          stop()
          loadingKey.value = null
          toast.push('success', `分镜 #${index + 1} 图片已生成`)
        } else if (ev.type === 'error' || ev.type === 'cancelled') {
          stop()
          loadingKey.value = null
          if (ev.type === 'error') {
            toast.push('error', `分镜 #${index + 1} 生图失败`, ev.message ?? '')
          }
        }
      },
      () => {
        stop()
        loadingKey.value = null
      },
    )
  } catch (error) {
    loadingKey.value = null
    toast.push('error', '生图失败', error instanceof Error ? error.message : String(error))
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #ports-left>
      <div
        class="relative flex h-[15px] items-center gap-1"
        title="统一内循环生图端口：把生图组件的输入（从此点连出）和输出（连回此点）都连在这个点上"
      >
        <Handle
          type="target"
          :position="Position.Left"
          id="imageLoop-in"
          class="pointer-events-none opacity-0"
          :style="{ '--handle-color': PORT_COLORS.IMAGE, left: '-11px' }"
        />
        <Handle
          type="source"
          :position="Position.Left"
          id="imageLoop-out"
          :style="{
            '--handle-color': PORT_COLORS.IMAGE,
            left: '-11px',
            boxShadow: '0 0 0 2px rgba(77, 147, 248, 0.55)',
          }"
        />
        <Repeat :size="9.5" :class="unifiedLoopInfo.complete ? 'text-accent-hi' : 'text-ui-500'" />
        <span
          class="text-[10px] leading-none"
          :class="
            unifiedLoopInfo.complete
              ? 'text-accent-hi'
              : unifiedLoopInfo.partial
                ? 'text-warn'
                : 'text-ui-300'
          "
        >
          {{
            unifiedLoopInfo.complete
              ? `生图循环 · ${unifiedLoopInfo.label}`
              : unifiedLoopInfo.partial
                ? '生图循环（待闭环）'
                : '生图循环'
          }}
        </span>
      </div>
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 模型配置：分镜文本模型 + 生图并发数 + 自动生图开关 -->
        <div class="grid shrink-0 grid-cols-[minmax(0,1fr)_64px_56px] gap-1.5">
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">分镜文本模型</div>
            <select
              v-model="textModel"
              class="nodrag nopan field h-[22px] w-full px-1.5 text-[10px] text-ui-300"
              title="用于根据文案自动生成分镜的文本模型"
              @mousedown.stop
            >
              <option value="">不自动生成（手动编辑）</option>
              <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
                <option v-for="item in group.models" :key="item.id" :value="item.id">
                  {{ item.name || item.id }}
                </option>
              </optgroup>
            </select>
          </div>
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">生图并发</div>
            <input
              type="number"
              min="1"
              max="20"
              step="1"
              :value="imageConcurrency"
              class="nodrag nopan field mono h-[22px] w-full px-1.5 text-center text-[10px] text-ui-200"
              title="分镜批量生图时同时发起的最大并发数（默认 5）"
              @mousedown.stop
              @change="imageConcurrency = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
          <div class="flex flex-col items-center">
            <div class="mb-0.5 text-[9px] text-ui-500">自动生图</div>
            <button
              type="button"
              role="switch"
              :aria-checked="autoGenerateImage"
              class="nodrag nopan relative inline-flex h-[22px] w-10 shrink-0 items-center rounded-full border transition"
              :class="
                autoGenerateImage
                  ? 'border-accent/60 bg-accent/80'
                  : 'border-line bg-ui-900'
              "
              :title="autoGenerateImage ? '已开启：生成文案后自动批量生图' : '已关闭：仅生成分镜文案，不自动生图'"
              @mousedown.stop
              @click.stop="autoGenerateImage = !autoGenerateImage"
            >
              <span
                class="inline-block size-3.5 rounded-full bg-white shadow transition-transform"
                :class="autoGenerateImage ? 'translate-x-[21px]' : 'translate-x-[3px]'"
              />
            </button>
          </div>
        </div>

        <!-- 分镜列表与统一锁定控制 -->
        <div class="flex min-h-0 flex-1 flex-col">
          <div class="mb-1 flex shrink-0 items-center justify-between gap-2">
            <span class="text-[9.5px] text-ui-400">分镜列表（{{ items.length }}）</span>

            <div class="flex items-center gap-1">
              <button
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded px-1.5 text-[9.5px] transition disabled:opacity-35"
                :class="
                  allTextLocked
                    ? 'bg-warn/15 text-warn hover:bg-warn/25'
                    : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                "
                :disabled="items.length === 0"
                :title="allTextLocked ? '点击解锁所有行的文案' : '点击锁定所有行的文案'"
                @mousedown.stop
                @click.stop="toggleAllTextLock"
              >
                <Lock v-if="allTextLocked" :size="9" />
                <Unlock v-else :size="9" />
                <span>锁定文案</span>
              </button>

              <button
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded px-1.5 text-[9.5px] transition disabled:opacity-35"
                :class="
                  allImageLocked
                    ? 'bg-warn/15 text-warn hover:bg-warn/25'
                    : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                "
                :disabled="items.length === 0"
                :title="allImageLocked ? '点击解锁所有行的图片' : '点击锁定所有行的图片'"
                @mousedown.stop
                @click.stop="toggleAllImageLock"
              >
                <Lock v-if="allImageLocked" :size="9" />
                <Unlock v-else :size="9" />
                <span>锁定图片</span>
              </button>

              <button
                class="nodrag nopan inline-flex h-5 items-center gap-0.5 rounded px-1.5 text-[9.5px] text-accent-hi transition hover:bg-[var(--overlay-hover)]"
                @mousedown.stop
                @click.stop="addRow"
              >
                <Plus :size="10" />
                添加分镜
              </button>
            </div>
          </div>

          <div class="-mx-2.5 flex min-h-0 flex-1 flex-col overflow-visible bg-ui-900/70">
            <!-- 表头（3 列：分镜名与操作 1 : 分镜描述 3 : 图片 3） -->
            <div
              class="grid shrink-0 grid-cols-[minmax(124px,1fr)_minmax(0,3fr)_minmax(0,3fr)] items-center gap-2 bg-[var(--overlay-faint)] py-1 pl-3.5 pr-2 text-[9px] text-ui-500"
            >
              <span>分镜名</span>
              <span>分镜描述</span>
              <span class="text-center">图片</span>
            </div>

            <!-- 行（虚拟滚动） -->
            <div
              ref="scrollEl"
              class="nodrag nopan min-h-[64px] flex-1 overflow-y-auto px-0 py-1.5"
              :class="!data.height && 'max-h-[320px]'"
              @wheel.stop
              @scroll="onListScroll"
            >
              <div
                v-if="items.length === 0"
                class="py-4 text-center text-[10px] text-ui-500"
              >
                暂无分镜，可接入文案运行自动生成，或点击「添加分镜」
              </div>

              <div v-else class="relative w-full" :style="{ height: `${totalHeight}px` }">
                <div
                  class="space-y-1.5 will-change-transform"
                  :style="{ transform: `translateY(${offsetY}px)` }"
                >
                  <div
                    v-for="{ row, idx } in visibleRows"
                    :key="row.id"
                    data-sb-row
                    :data-sb-row-id="row.id"
                    class="group/row relative grid grid-cols-[minmax(124px,1fr)_minmax(0,3fr)_minmax(0,3fr)] items-center gap-2 bg-[var(--overlay-faint)] py-1.5 pl-3.5 pr-2 [contain:layout_style]"
                  >
                <!-- 每行左上：独立提示词接入点 -->
                <Handle
                  type="target"
                  :position="Position.Left"
                  :id="`shot-${row.id}`"
                  :style="{ '--handle-color': PORT_COLORS.TEXT, left: '-1px', top: '12px' }"
                  :title="`单独接入分镜 #${idx + 1} 的描述/提示词`"
                />

                <!-- 每行左上（第二点）：独立内循环生图端口（生图组件的输入与输出都连在这个点上） -->
                <Handle
                  type="target"
                  :position="Position.Left"
                  :id="`loop-${row.id}-in`"
                  class="pointer-events-none opacity-0"
                  :style="{ '--handle-color': PORT_COLORS.IMAGE, left: '-1px', top: '30px' }"
                />
                <Handle
                  type="source"
                  :position="Position.Left"
                  :id="`loop-${row.id}-out`"
                  :style="{
                    '--handle-color': PORT_COLORS.IMAGE,
                    left: '-1px',
                    top: '30px',
                    boxShadow: '0 0 0 2px rgba(77, 147, 248, 0.55)',
                  }"
                  :title="`分镜 #${idx + 1} 独立内循环生图端口（生图组件输入与输出均连此点）`"
                />

                <!-- 列 1：分镜名 + 下方 5 个操作按钮 -->
                <div class="flex min-w-0 flex-col justify-center gap-1.5">
                  <div class="flex min-w-0 items-center gap-1">
                    <span class="mono shrink-0 text-[9px] text-ui-500">{{ idx + 1 }}</span>
                    <input
                      :value="row.name"
                      class="nodrag nopan field h-6 min-w-0 flex-1 px-1.5 text-[10px]"
                      :class="row.lockText && 'opacity-70'"
                      placeholder="分镜名"
                      spellcheck="false"
                      @mousedown.stop
                      @input="updateRow(idx, { name: ($event.target as HTMLInputElement).value })"
                    />
                  </div>

                  <!-- 5 个操作：锁定文案、生成文案、锁定图片、生成图片、删除分镜 -->
                  <div class="flex flex-nowrap items-center gap-1">
                    <button
                      class="nodrag nopan grid size-[20px] place-items-center rounded transition"
                      :class="
                        row.lockText
                          ? 'bg-warn/20 text-warn hover:bg-warn/30'
                          : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                      "
                      :title="row.lockText ? '解锁本行文案' : '锁定本行文案'"
                      @mousedown.stop
                      @click.stop="updateRow(idx, { lockText: !row.lockText })"
                    >
                      <Lock v-if="row.lockText" :size="9.5" />
                      <FileText v-else :size="9.5" />
                    </button>

                    <button
                      class="nodrag nopan grid size-[20px] place-items-center rounded bg-accent/20 text-accent-hi transition hover:bg-accent/35 disabled:opacity-35"
                      :title="row.lockText ? '文案已锁定' : '生成本行文案'"
                      :disabled="loadingKey === `${row.id}:text` || row.lockText"
                      @mousedown.stop
                      @click.stop="generateShotText(idx)"
                    >
                      <LoaderCircle
                        v-if="loadingKey === `${row.id}:text`"
                        :size="10"
                        class="animate-spin-slow"
                      />
                      <Sparkles v-else :size="10" />
                    </button>

                    <button
                      class="nodrag nopan grid size-[20px] place-items-center rounded transition"
                      :class="
                        row.lockImage
                          ? 'bg-warn/20 text-warn hover:bg-warn/30'
                          : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                      "
                      :title="row.lockImage ? '解锁本行图片' : '锁定本行图片'"
                      @mousedown.stop
                      @click.stop="updateRow(idx, { lockImage: !row.lockImage })"
                    >
                      <Lock v-if="row.lockImage" :size="9.5" />
                      <ImageIcon v-else :size="9.5" />
                    </button>

                    <button
                      class="nodrag nopan grid size-[20px] place-items-center rounded bg-success/20 text-success transition hover:bg-success/35 disabled:opacity-35"
                      :title="row.lockImage ? '图片已锁定' : '生成本行图片'"
                      :disabled="loadingKey === `${row.id}:image` || row.lockImage"
                      @mousedown.stop
                      @click.stop="generateShotImage(idx)"
                    >
                      <LoaderCircle
                        v-if="loadingKey === `${row.id}:image`"
                        :size="10"
                        class="animate-spin-slow"
                      />
                      <ImagePlus v-else :size="10" />
                    </button>

                    <button
                      class="nodrag nopan grid size-[20px] place-items-center rounded bg-[var(--overlay-soft)] text-ui-500 transition hover:bg-danger/20 hover:text-danger"
                      title="删除分镜"
                      @mousedown.stop
                      @click.stop="removeRow(idx)"
                    >
                      <Trash2 :size="9.5" />
                    </button>
                  </div>
                </div>

                <textarea
                  :value="row.desc"
                  class="nodrag nopan h-full min-h-[60px] w-full self-stretch resize-none rounded border border-line bg-ui-900/80 px-1.5 py-1 text-[9.5px] leading-snug text-ui-200 placeholder:text-ui-600 focus:border-accent/60 focus:outline-none"
                  :class="row.lockText && 'opacity-70'"
                  :placeholder="
                    shotPromptMap[row.id]
                      ? `已接入「${shotPromptMap[row.id]}」`
                      : '中文分镜描述（兼作生图提示词）'
                  "
                  spellcheck="false"
                  @mousedown.stop
                  @input="updateRow(idx, { desc: ($event.target as HTMLTextAreaElement).value })"
                />

                <button
                  class="nodrag nopan block w-full overflow-hidden rounded-md border border-line bg-ui-950/80 transition hover:border-accent/60"
                  :class="!row.image && 'grid aspect-video place-items-center'"
                  :title="row.image ? '点击放大查看分镜图片' : '等待生成'"
                  @mousedown.stop
                  @click.stop="openLightbox(row)"
                >
                  <img
                    v-if="row.image"
                    :src="getThumbnailUrl(row.image)"
                    :alt="row.name"
                    decoding="async"
                    loading="lazy"
                    class="block h-auto w-full"
                    @load="scheduleMeasure"
                  />
                  <ImageIcon v-else :size="14" class="text-ui-600" />
                </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 大图预览弹窗 -->
      <Teleport to="body">
        <div
          v-if="lightboxUrl"
          class="fixed inset-0 z-[200] flex items-center justify-center bg-black/75 p-8 backdrop-blur-sm"
          @click="lightboxUrl = null"
        >
          <div
            class="relative max-h-[85vh] max-w-[85vw] overflow-hidden rounded-2xl border border-line-strong bg-ui-900 shadow-float"
            @click.stop
          >
            <div class="flex items-center justify-between px-4 py-2.5">
              <span class="text-[12px] font-medium text-ui-100">{{ lightboxTitle }}</span>
              <button
                class="grid size-6 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click="lightboxUrl = null"
              >
                <X :size="13" />
              </button>
            </div>
            <img
              :src="lightboxUrl"
              :alt="lightboxTitle"
              class="block max-h-[75vh] max-w-[80vw] object-contain"
            />
          </div>
        </div>
      </Teleport>
    </template>
  </BaseNode>
</template>
