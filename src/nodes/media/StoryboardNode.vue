<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import {
  FileText,
  Image as ImageIcon,
  ImagePlus,
  LoaderCircle,
  Lock,
  Mic,
  Plus,
  Sparkles,
  Subtitles,
  Trash2,
  Unlock,
  Volume2,
  X,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import InlineMarkdownCell from '@/components/InlineMarkdownCell.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import StoryboardSubtitleModal, {
  DEFAULT_SUBTITLE_STYLE,
  type StoryboardSubtitleStyle,
} from '@/components/StoryboardSubtitleModal.vue'
import { useReactNode } from '@/composables/useReactNode'
import { PORT_COLORS } from '@/data/nodeDefs'
import type { ImageLoopConfig } from '@/mappers/workflowMapper'
import { collectCachedOutputs, renderPromptTemplateLive } from '@/mappers/workflowMapper'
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
  attrs?: Record<string, string>
  model?: string
  image: string
  audio?: string
  lockText?: boolean
  lockImage?: boolean
  lockAudio?: boolean
}

function findSubtitleKey(attrs?: Record<string, string>): string | null {
  if (!attrs) return null
  const keys = Object.keys(attrs)
  if (keys.length === 0) return null
  const exact = keys.find((k) => k.trim() === '字幕' || k.toLowerCase().trim() === 'subtitle')
  if (exact) return exact
  const sub = keys.find((k) => /字幕|subtitle/i.test(k))
  if (sub) return sub
  const alt = keys.find((k) => /旁白|台词|配音|口播|解说|narration|voiceover|caption|tts/i.test(k))
  return alt ?? null
}

function normalizeAttrs(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw) return out
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>
        const k = String(rec.key ?? rec.name ?? '').trim()
        const v = String(rec.value ?? rec.val ?? '').trim()
        if (k) out[k] = v
      }
    }
    return out
  }
  if (typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const key = k.trim()
      if (!key) continue
      out[key] = v === null || v === undefined ? '' : typeof v === 'string' ? v.trim() : String(v)
    }
  }
  return out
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
const {
  maxSteps,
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
} = useReactNode(
  () => props.id,
  () => props.data,
  { toolHandles: ['tools'], defaultMaxSteps: 200 },
)

function buildStoryboardChatExtra() {
  return {
    storyboard: {
      items: items.value,
      script: resolveHandleText('script'),
      prompt: resolveHandleText('prompt'),
    },
  }
}

const loadingKey = ref<string | null>(null) // `${rowId}:text` | `${rowId}:image`
const lightboxUrl = ref<string | null>(null)
const lightboxTitle = ref('')
const subtitleModalOpen = ref(false)

const subtitleStyle = computed<StoryboardSubtitleStyle>({
  get: () => {
    const raw = props.data.widgets.subtitleStyle
    if (typeof raw === 'string' && raw.trim()) {
      try {
        return { ...DEFAULT_SUBTITLE_STYLE, ...(JSON.parse(raw) as Partial<StoryboardSubtitleStyle>) }
      } catch {
        /* fallback */
      }
    }
    return { ...DEFAULT_SUBTITLE_STYLE }
  },
  set: (value: StoryboardSubtitleStyle) => {
    graph.updateWidget(props.id, 'subtitleStyle', JSON.stringify(value))
  },
})

const firstPreviewImage = computed(() => items.value.find((r) => Boolean(r.image?.trim()))?.image ?? '')
const firstSampleSubtitle = computed(() => {
  for (const r of items.value) {
    const key = findSubtitleKey(r.attrs)
    const val = key ? (r.attrs?.[key] ?? '').trim() : ''
    if (val) return val
  }
  return ''
})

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

const audioConcurrency = computed({
  get: () => {
    const n = Number(props.data.widgets.audioConcurrency)
    return Number.isFinite(n) && n >= 1 ? Math.min(20, Math.round(n)) : 5
  },
  set: (value: number) => {
    const clamped = Math.max(1, Math.min(20, Math.round(Number(value) || 5)))
    graph.updateWidget(props.id, 'audioConcurrency', clamped)
  },
})

const autoGenerateImage = computed({
  get: () => props.data.widgets.autoGenerateImage === true,
  set: (value: boolean) => graph.updateWidget(props.id, 'autoGenerateImage', value),
})

const autoGenerateAudio = computed({
  get: () => props.data.widgets.autoGenerateAudio === true,
  set: (value: boolean) => graph.updateWidget(props.id, 'autoGenerateAudio', value),
})

const textModelGroups = computed(() => models.groupedModelsFor('text'))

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
  if (src.data.kind === 'prompt-template') {
    return renderPromptTemplateLive(src, graph.nodes, graph.edges)
  }
  const cached = collectCachedOutputs(src)
  return String(
    cached.TEXT ?? cached.SRT ?? src.data.previewText ?? src.data.widgets.text ?? src.data.widgets.template ?? '',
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
          attrs: normalizeAttrs(row.attrs),
          model: String(row.model ?? ''),
          image: String(row.image ?? ''),
          audio: String(row.audio ?? ''),
          lockText: row.lockText === true,
          lockImage: row.lockImage === true,
          lockAudio: row.lockAudio === true,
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
const allAudioLocked = computed(
  () => items.value.length > 0 && items.value.every((row) => row.lockAudio === true),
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

function toggleAllAudioLock() {
  if (items.value.length === 0) return
  const nextLocked = !allAudioLocked.value
  saveItems(items.value.map((row) => ({ ...row, lockAudio: nextLocked })))
}

function addRow() {
  const idx = items.value.length + 1
  saveItems([
    ...items.value,
    {
      id: `s${Date.now().toString(36)}`,
      name: `分镜 ${idx}`,
      desc: '',
      attrs: {},
      model: '',
      image: '',
      lockText: false,
      lockImage: false,
    },
  ])
}

function attrEntries(row: StoryboardItem): Array<[string, string]> {
  return Object.entries(row.attrs ?? {})
}

function addRowAttr(index: number) {
  const row = items.value[index]
  if (!row) return
  const next = { ...(row.attrs ?? {}) }
  let seq = Object.keys(next).length + 1
  let key = `属性${seq}`
  while (Object.prototype.hasOwnProperty.call(next, key)) {
    seq += 1
    key = `属性${seq}`
  }
  next[key] = ''
  updateRow(index, { attrs: next })
  nextTick(scheduleMeasure)
}

function updateRowAttrKey(index: number, oldKey: string, rawNewKey: string) {
  const row = items.value[index]
  if (!row) return
  const newKey = rawNewKey.trim()
  if (!newKey || newKey === oldKey) return
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries(row.attrs ?? {})) {
    if (k === oldKey) {
      next[newKey] = v
    } else if (!Object.prototype.hasOwnProperty.call(next, k)) {
      next[k] = v
    }
  }
  updateRow(index, { attrs: next })
}

function updateRowAttrValue(index: number, key: string, value: string) {
  const row = items.value[index]
  if (!row) return
  const next = { ...(row.attrs ?? {}), [key]: value }
  updateRow(index, { attrs: next })
}

function removeRowAttr(index: number, key: string) {
  const row = items.value[index]
  if (!row) return
  const next = { ...(row.attrs ?? {}) }
  delete next[key]
  updateRow(index, { attrs: next })
  nextTick(scheduleMeasure)
}

function removeRow(index: number) {
  const row = items.value[index]
  saveItems(items.value.filter((_, i) => i !== index))
  if (row) {
    const shotHandle = `shot-${row.id}`
    const loopIn = `loop-${row.id}-in`
    const loopOut = `loop-${row.id}-out`
    const aloopIn = `aloop-${row.id}-in`
    const aloopOut = `aloop-${row.id}-out`
    const stale = graph.edges.filter(
      (e) =>
        (e.target === props.id &&
          (e.targetHandle === shotHandle || e.targetHandle === loopIn || e.targetHandle === aloopIn)) ||
        (e.source === props.id && (e.sourceHandle === loopOut || e.sourceHandle === aloopOut)),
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

  const prompt = `你是一名专业影视分镜师。请为第 ${index + 1} 个分镜生成中文分镜名、中文分镜画面描述（直接用于生图，包含景别、主体动作、环境、光影、氛围）以及额外 key-value 属性（如景别、运镜、时长、旁白、色调、音效等；若提示词指定了属性键名，必须严格按指定键名生成）。
${unified ? `统一提示词与属性要求：${unified}\n` : ''}${script ? `参考文案：\n${script}\n` : ''}${shotExt ? `本分镜参考输入：${shotExt}\n` : ''}${row.name || row.desc ? `当前分镜信息：名称「${row.name}」，描述「${row.desc}」\n` : ''}
请严格只输出一个 JSON 对象，不要包含其他文字：
{"name": "4-8字中文分镜名", "desc": "完整中文画面描述", "attrs": {"属性名": "属性值"}}`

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
                  ...(owner.protocol === 'acp' && owner.acp
                    ? { acpConfig: JSON.stringify(owner.acp) }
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
              const obj = JSON.parse(match[0]) as {
                name?: string
                desc?: string
                attrs?: unknown
                attributes?: unknown
              }
              const parsedAttrs = normalizeAttrs(obj.attrs ?? obj.attributes)
              updateRow(index, {
                name: obj.name?.trim() || row.name,
                desc: obj.desc?.trim() || row.desc,
                ...(Object.keys(parsedAttrs).length > 0 ? { attrs: parsedAttrs } : {}),
              })
              nextTick(scheduleMeasure)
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

  const fullPrompt = resolveHandleText(`shot-${row.id}`) || row.desc.trim()

  if (!fullPrompt) {
    toast.push('warning', '请先填写分镜描述或接入本行提示词')
    return
  }

  // 优先从顶部「工具」口绑定的生图工具取步骤（兼容旧内循环生图）
  const sbStep = graph.plan.steps.find((s) => s.id === props.id)
  let loop: ImageLoopConfig | null = null
  let boundToolStep: ImageLoopConfig['steps'][number] | null = null
  if (sbStep) {
    if (typeof sbStep.params.agentToolsJson === 'string') {
      try {
        const list = JSON.parse(sbStep.params.agentToolsJson) as Array<{
          toolKind?: string
          nodeKind?: string
          step?: ImageLoopConfig['steps'][number]
        }>
        const found = list.find((t) => (t.toolKind === 'image-gen' || t.nodeKind === 'text-to-image') && t.step)
        if (found?.step) boundToolStep = found.step
      } catch {
        /* ignore */
      }
    }
    if (!boundToolStep && typeof sbStep.params.shotImageLoops === 'string') {
      try {
        const map = JSON.parse(sbStep.params.shotImageLoops) as Record<string, ImageLoopConfig>
        if (map[row.id]) loop = map[row.id]
      } catch {
        /* ignore */
      }
    }
    if (!boundToolStep && !loop && typeof sbStep.params.unifiedImageLoop === 'string') {
      try {
        loop = JSON.parse(sbStep.params.unifiedImageLoop) as ImageLoopConfig
      } catch {
        /* ignore */
      }
    }
  }

  if (!boundToolStep && (!loop || loop.steps.length === 0)) {
    toast.push(
      'warning',
      '请先注入生图工具',
      '将「生图」节点顶部的「生图工具」连入分镜顶部的「工具」口后再生成图片',
    )
    return
  }

  const key = `${row.id}:image`
  loadingKey.value = key

  const promptInputId = '__sb_prompt__'
  const exitId = boundToolStep ? boundToolStep.id : loop!.exitNodeId
  const planSteps = boundToolStep
    ? [
        {
          id: promptInputId,
          type: 'text-input' as const,
          title: '分镜描述',
          executor: 'auto' as const,
          params: { text: fullPrompt },
          inputs: {},
        },
        {
          ...boundToolStep,
          inputs: {
            ...boundToolStep.inputs,
            prompt: [promptInputId, 'TEXT'] as [string, string],
          },
        },
      ]
    : [
        {
          id: promptInputId,
          type: 'text-input' as const,
          title: '分镜描述',
          executor: 'auto' as const,
          params: { text: fullPrompt },
          inputs: {},
        },
        ...loop!.steps.map((s) =>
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

async function generateShotAudio(index: number) {
  const row = items.value[index]
  if (!row) return
  if (row.lockAudio) {
    toast.push('warning', `分镜 #${index + 1} 语音已锁定`, '请先解锁再生成语音')
    return
  }
  if (loadingKey.value) return

  const subKey = findSubtitleKey(row.attrs)
  const subtitle = subKey ? (row.attrs?.[subKey] ?? '').trim() : ''
  if (!subtitle) {
    toast.push('warning', `分镜 #${index + 1} 缺少字幕属性`, '请在额外属性中添加「字幕」（或旁白/台词/配音）后再生成语音')
    return
  }

  const sbStep = graph.plan.steps.find((s) => s.id === props.id)
  let loop: ImageLoopConfig | null = null
  let boundToolStep: ImageLoopConfig['steps'][number] | null = null
  if (sbStep) {
    if (typeof sbStep.params.agentToolsJson === 'string') {
      try {
        const list = JSON.parse(sbStep.params.agentToolsJson) as Array<{
          toolKind?: string
          nodeKind?: string
          step?: ImageLoopConfig['steps'][number]
        }>
        const found = list.find((t) => (t.toolKind === 'audio-tts' || t.nodeKind === 'text-to-audio') && t.step)
        if (found?.step) boundToolStep = found.step
      } catch {
        /* ignore */
      }
    }
    if (!boundToolStep && typeof sbStep.params.shotAudioLoops === 'string') {
      try {
        const map = JSON.parse(sbStep.params.shotAudioLoops) as Record<string, ImageLoopConfig>
        if (map[row.id]) loop = map[row.id]
      } catch {
        /* ignore */
      }
    }
    if (!boundToolStep && !loop && typeof sbStep.params.unifiedAudioLoop === 'string') {
      try {
        loop = JSON.parse(sbStep.params.unifiedAudioLoop) as ImageLoopConfig
      } catch {
        /* ignore */
      }
    }
  }

  if (!boundToolStep && (!loop || loop.steps.length === 0)) {
    toast.push(
      'warning',
      '请先注入语音工具',
      '将「生成语音」节点顶部的「语音工具」连入分镜顶部的「工具」口后再生成语音',
    )
    return
  }

  const key = `${row.id}:audio`
  loadingKey.value = key

  const textInputId = '__sb_subtitle__'
  const exitId = boundToolStep ? boundToolStep.id : loop!.exitNodeId
  const exitPort = boundToolStep ? 'AUDIO' : loop!.exitPort
  const planSteps = boundToolStep
    ? [
        {
          id: textInputId,
          type: 'text-input' as const,
          title: '分镜字幕',
          executor: 'auto' as const,
          params: { text: subtitle },
          inputs: {},
        },
        {
          ...boundToolStep,
          inputs: {
            ...boundToolStep.inputs,
            text: [textInputId, 'TEXT'] as [string, string],
          },
        },
      ]
    : [
        {
          id: textInputId,
          type: 'text-input' as const,
          title: '分镜字幕',
          executor: 'auto' as const,
          params: { text: subtitle },
          inputs: {},
        },
        ...loop!.steps.map((s) =>
          s.id === loop!.entryNodeId
            ? {
                ...s,
                inputs: {
                  ...s.inputs,
                  [loop!.entryPort]: [textInputId, 'TEXT'] as [string, string],
                },
              }
            : s,
        ),
      ]

  try {
    const res = await submitPlan(settings.normalizedUrl, {
      version: 1,
      name: `storyboard-audio-${row.name || index + 1}`,
      steps: planSteps,
    })

    let latestAudio = ''
    const stop = subscribeRunEvents(
      settings.normalizedUrl,
      res.taskId,
      (ev) => {
        if (ev.nodeId === exitId && ev.outputs) {
          const url = ev.outputs[exitPort] || ev.outputs.AUDIO || Object.values(ev.outputs)[0]
          if (url) latestAudio = url
        }
        if (ev.type === 'done') {
          stop()
          loadingKey.value = null
          if (latestAudio) {
            updateRow(index, { audio: latestAudio })
            nextTick(scheduleMeasure)
            toast.push('success', `分镜 #${index + 1} 语音已生成`)
          } else {
            toast.push('warning', `分镜 #${index + 1} 未返回语音`)
          }
        } else if (ev.type === 'error' || ev.type === 'cancelled') {
          stop()
          loadingKey.value = null
          if (ev.type === 'error') {
            toast.push('error', `分镜 #${index + 1} 语音生成失败`, ev.message ?? '')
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
    toast.push('error', '语音生成失败', error instanceof Error ? error.message : String(error))
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #header-actions>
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
        empty-text="暂未连入工具（将「生图」「生成语音」「记忆」等顶部工具口连入本节点顶部「工具」）"
      />
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 顶部区域：左侧为分镜设置项，右侧为智能体对话框 -->
        <div class="grid shrink-0 grid-cols-[204px_minmax(0,1fr)] gap-2">
          <!-- 左侧：分镜设置项 -->
          <div class="flex flex-col gap-2 rounded-lg bg-[var(--overlay-faint)] p-2">
            <!-- 模型与最大步数 -->
            <div>
              <div class="mb-0.5 text-[9px] text-ui-500">分镜模型</div>
              <select
                v-model="textModel"
                class="nodrag nopan field h-[24px] w-full px-1.5 text-[10px] text-ui-300"
                title="用于对话拆解与自动生成分镜的模型"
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

            <div class="grid grid-cols-2 gap-1.5">
              <div>
                <div class="mb-0.5 text-[9px] text-ui-500">最大步数</div>
                <input
                  type="number"
                  min="2"
                  max="50"
                  step="1"
                  :value="maxSteps"
                  class="nodrag nopan field mono h-[24px] w-full px-1.5 text-center text-[10px] text-ui-200"
                  title="智能体最大工具调用步数"
                  @mousedown.stop
                  @change="maxSteps = Number(($event.target as HTMLInputElement).value)"
                />
              </div>
              <div>
                <div class="mb-0.5 text-[9px] text-ui-500">字幕样式</div>
                <button
                  type="button"
                  class="nodrag nopan flex h-[24px] w-full items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 text-[9.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="设置视频字幕位置、大小与颜色（支持拖动预览）"
                  @mousedown.stop
                  @click.stop="subtitleModalOpen = true"
                >
                  <Subtitles :size="10" />
                  <span
                    class="inline-block size-2 rounded-full border"
                    :style="{
                      background: subtitleStyle.color,
                      borderColor: subtitleStyle.outlineColor,
                    }"
                  />
                  <span>配置</span>
                </button>
              </div>
            </div>

            <!-- 生图并发 + 自动生图 -->
            <div class="flex items-center justify-between gap-2 rounded-md bg-ui-950/55 px-2 py-1.5">
              <div class="flex items-center gap-1.5">
                <span class="text-[9.5px] text-ui-400">生图并发</span>
                <input
                  type="number"
                  min="1"
                  max="20"
                  step="1"
                  :value="imageConcurrency"
                  class="nodrag nopan field mono h-[20px] w-10 px-1 text-center text-[10px] text-ui-200"
                  title="分镜批量生图时同时发起的最大并发数（默认 5）"
                  @mousedown.stop
                  @change="imageConcurrency = Number(($event.target as HTMLInputElement).value)"
                />
              </div>
              <div class="flex items-center gap-1.5">
                <span class="text-[9.5px] text-ui-400">自动</span>
                <a-switch
                  v-model:checked="autoGenerateImage"
                  size="small"
                  class="nodrag nopan"
                  @mousedown.stop
                />
              </div>
            </div>

            <!-- 语音并发 + 自动语音 -->
            <div class="flex items-center justify-between gap-2 rounded-md bg-ui-950/55 px-2 py-1.5">
              <div class="flex items-center gap-1.5">
                <span class="text-[9.5px] text-ui-400">语音并发</span>
                <input
                  type="number"
                  min="1"
                  max="20"
                  step="1"
                  :value="audioConcurrency"
                  class="nodrag nopan field mono h-[20px] w-10 px-1 text-center text-[10px] text-ui-200"
                  title="分镜批量生成语音时同时发起的最大并发数（默认 5）"
                  @mousedown.stop
                  @change="audioConcurrency = Number(($event.target as HTMLInputElement).value)"
                />
              </div>
              <div class="flex items-center gap-1.5">
                <span class="text-[9.5px] text-ui-400">自动</span>
                <a-switch
                  v-model:checked="autoGenerateAudio"
                  size="small"
                  class="nodrag nopan"
                  @mousedown.stop
                />
              </div>
            </div>
          </div>

          <!-- 右侧：智能体对话框 -->
          <div class="flex min-w-0 flex-col rounded-lg bg-[var(--overlay-faint)] p-2">
            <AgentChatPanel
              :node-id="id"
              :node-title="data.title"
              :data="data"
              :model="textModel"
              :max-steps="maxSteps"
              compact
              placeholder="对分镜智能体发指令（如：拆解分镜、修改第2镜、给第1镜生图）…"
              empty-title="分镜智能体已就绪"
              empty-sub="可直接对话拆解、改写分镜，或调用已注入的生图/语音工具"
              :extra-payload="buildStoryboardChatExtra"
            />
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
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded px-1.5 text-[9.5px] transition disabled:opacity-35"
                :class="
                  allAudioLocked
                    ? 'bg-warn/15 text-warn hover:bg-warn/25'
                    : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                "
                :disabled="items.length === 0"
                :title="allAudioLocked ? '点击解锁所有行的语音' : '点击锁定所有行的语音'"
                @mousedown.stop
                @click.stop="toggleAllAudioLock"
              >
                <Lock v-if="allAudioLocked" :size="9" />
                <Unlock v-else :size="9" />
                <span>锁定语音</span>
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
            <!-- 表头（4 列：分镜名 | 分镜描述 | 图片 | 额外属性） -->
            <div
              class="grid shrink-0 grid-cols-[minmax(124px,1fr)_minmax(0,2.5fr)_minmax(0,2.5fr)_minmax(144px,1.8fr)] items-center gap-2 bg-[var(--overlay-faint)] py-1 pl-3.5 pr-2 text-[9px] text-ui-500"
            >
              <span>分镜名</span>
              <span>分镜描述</span>
              <span class="text-center">图片</span>
              <span>额外属性</span>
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
                    class="group/row relative grid grid-cols-[minmax(124px,1fr)_minmax(0,2.5fr)_minmax(0,2.5fr)_minmax(144px,1.8fr)] items-stretch gap-2 bg-[var(--overlay-faint)] py-1.5 pl-3.5 pr-2 [contain:layout_style]"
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

                <!-- 每行左上（第三点）：独立内循环语音端口（生成语音组件的输入与输出都连在这个点上） -->
                <Handle
                  type="target"
                  :position="Position.Left"
                  :id="`aloop-${row.id}-in`"
                  class="pointer-events-none opacity-0"
                  :style="{ '--handle-color': PORT_COLORS.AUDIO, left: '-1px', top: '48px' }"
                />
                <Handle
                  type="source"
                  :position="Position.Left"
                  :id="`aloop-${row.id}-out`"
                  :style="{
                    '--handle-color': PORT_COLORS.AUDIO,
                    left: '-1px',
                    top: '48px',
                    boxShadow: '0 0 0 2px rgba(247, 173, 49, 0.45)',
                  }"
                  :title="`分镜 #${idx + 1} 独立内循环语音端口（生成语音组件输入与输出均连此点）`"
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

                  <!-- 两行操作按钮：第一行 文案/图片，第二行 语音/删除 -->
                  <div class="flex flex-col gap-1">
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
                    </div>

                    <div class="flex flex-nowrap items-center gap-1">
                      <button
                        class="nodrag nopan grid size-[20px] place-items-center rounded transition"
                        :class="
                          row.lockAudio
                            ? 'bg-warn/20 text-warn hover:bg-warn/30'
                            : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                        "
                        :title="row.lockAudio ? '解锁本行语音' : '锁定本行语音'"
                        @mousedown.stop
                        @click.stop="updateRow(idx, { lockAudio: !row.lockAudio })"
                      >
                        <Lock v-if="row.lockAudio" :size="9.5" />
                        <Mic v-else :size="9.5" />
                      </button>

                      <button
                        class="nodrag nopan grid size-[20px] place-items-center rounded bg-warn/20 text-warn transition hover:bg-warn/35 disabled:opacity-35"
                        :title="row.lockAudio ? '语音已锁定' : '按字幕属性生成本行语音'"
                        :disabled="loadingKey === `${row.id}:audio` || row.lockAudio"
                        @mousedown.stop
                        @click.stop="generateShotAudio(idx)"
                      >
                        <LoaderCircle
                          v-if="loadingKey === `${row.id}:audio`"
                          :size="10"
                          class="animate-spin-slow"
                        />
                        <Volume2 v-else :size="10" />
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
                </div>

                <!-- 列 2：分镜描述（MD 预览，双击编辑、失焦保存） -->
                <InlineMarkdownCell
                  :model-value="row.desc"
                  :readonly="row.lockText"
                  :placeholder="
                    shotPromptMap[row.id]
                      ? `已接入「${shotPromptMap[row.id]}」`
                      : '双击输入中文分镜描述（兼作生图提示词）'
                  "
                  @save="updateRow(idx, { desc: $event })"
                />

                <!-- 列 3：图片 -->
                <button
                  class="nodrag nopan block w-full self-center overflow-hidden rounded-md border border-line bg-ui-950/80 transition hover:border-accent/60"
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

                <!-- 列 4：额外属性（铺满单元格高度与宽度，扁平上下布局） -->
                <div
                  class="nodrag nopan flex h-full min-h-[60px] w-full min-w-0 flex-col gap-2 self-stretch overflow-y-auto rounded border border-line bg-ui-900/80 px-2 py-1.5"
                  :class="row.lockText && 'opacity-70'"
                  @mousedown.stop
                  @wheel.stop
                >
                  <div v-if="attrEntries(row).length > 0" class="w-full flex-1 space-y-2">
                    <div
                      v-for="([attrKey, attrVal], aIdx) in attrEntries(row)"
                      :key="`${attrKey}-${aIdx}`"
                      class="group/attr flex w-full flex-col gap-0.5"
                    >
                      <div class="flex w-full items-center gap-1">
                        <input
                          :value="attrKey"
                          class="min-w-0 flex-1 bg-transparent text-[9.5px] font-medium text-ui-400 placeholder:text-ui-600 focus:text-ui-100 focus:outline-none"
                          placeholder="属性名"
                          spellcheck="false"
                          @change="updateRowAttrKey(idx, attrKey, ($event.target as HTMLInputElement).value)"
                        />
                        <button
                          class="grid size-4 shrink-0 place-items-center rounded text-ui-600 opacity-0 transition hover:bg-danger/20 hover:text-danger group-hover/attr:opacity-100"
                          title="删除该属性"
                          @click.stop="removeRowAttr(idx, attrKey)"
                        >
                          <X :size="9" />
                        </button>
                      </div>
                      <div class="grid w-full">
                        <div
                          aria-hidden="true"
                          data-node-content
                          class="invisible col-start-1 row-start-1 w-full whitespace-pre-wrap break-words py-0.5 text-[10.5px] leading-relaxed"
                        >{{ attrVal || ' ' }}&#8203;</div>
                        <textarea
                          :value="attrVal"
                          rows="1"
                          class="col-start-1 row-start-1 w-full resize-none overflow-hidden bg-transparent py-0.5 text-[10.5px] leading-relaxed text-ui-100 placeholder:text-ui-600 focus:outline-none"
                          placeholder="属性值"
                          spellcheck="false"
                          @input="updateRowAttrValue(idx, attrKey, ($event.target as HTMLTextAreaElement).value)"
                        />
                      </div>

                      <!-- 生成的录音放在字幕属性下面 -->
                      <audio
                        v-if="row.audio && attrKey === findSubtitleKey(row.attrs)"
                        :src="row.audio"
                        controls
                        class="nodrag nopan mt-1 h-7 w-full"
                        @mousedown.stop
                        @loadedmetadata="scheduleMeasure"
                      />
                    </div>
                  </div>
                  <div v-else class="flex flex-1 items-center justify-center py-1 text-center text-[9.5px] text-ui-600">
                    根据提示词生成
                  </div>

                  <!-- 若有录音但尚未匹配到字幕属性键，兜底显示在底部 -->
                  <audio
                    v-if="row.audio && !findSubtitleKey(row.attrs)"
                    :src="row.audio"
                    controls
                    class="nodrag nopan h-7 w-full shrink-0"
                    @mousedown.stop
                    @loadedmetadata="scheduleMeasure"
                  />

                  <button
                    class="inline-flex h-[18px] w-full shrink-0 items-center justify-center gap-0.5 rounded text-[9px] text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    title="手动添加一条 key-value 属性"
                    @click.stop="addRowAttr(idx)"
                  >
                    <Plus :size="9" />
                    <span>属性</span>
                  </button>
                </div>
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
      <StoryboardSubtitleModal
        v-model:open="subtitleModalOpen"
        v-model="subtitleStyle"
        :preview-image="firstPreviewImage"
        :sample-text="firstSampleSubtitle"
      />
    </template>
  </BaseNode>
</template>
