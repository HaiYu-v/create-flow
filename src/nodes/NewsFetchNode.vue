<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import {
  Eye,
  FileCode2,
  FileText,
  Film,
  Globe,
  LoaderCircle,
  Lock,
  Maximize2,
  Music,
  Newspaper,
  Paperclip,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Unlock,
} from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import ResultPreviewModal, { type PreviewEntry } from '@/components/ResultPreviewModal.vue'
import { PORT_COLORS } from '@/data/nodeDefs'
import { submitPlan, subscribeRunEvents } from '@/services/cloudApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import { renderMarkdown } from '@/utils/markdown'
import { parseFetchResult, type ParsedFetchResult } from '@/utils/resultParser'

export interface NewsItem {
  id: string
  name: string
  desc: string
  model?: string
  result: string
  lockPlan?: boolean
  lockResult?: boolean
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const task = useTaskStore()
const toast = useToastStore()
const { updateNodeInternals } = useVueFlow()

const loadingKey = ref<string | null>(null) // `${rowId}:plan` | `${rowId}:fetch`
const editingRowIds = ref<Set<string>>(new Set())
const previewOpen = ref(false)
const previewEntryId = ref<string | null>(null)
const previewAssetSource = ref<string | null>(null)

const planModel = computed({
  get: () => String(props.data.widgets.planModel ?? ''),
  set: (value: string) => graph.updateWidget(props.id, 'planModel', value),
})

const fetchModel = computed({
  get: () => String(props.data.widgets.fetchModel ?? ''),
  set: (value: string) => graph.updateWidget(props.id, 'fetchModel', value),
})

const fetchConcurrency = computed({
  get: () => {
    const n = Number(props.data.widgets.fetchConcurrency)
    return Number.isFinite(n) && n >= 1 ? Math.min(20, Math.round(n)) : 5
  },
  set: (value: number) => {
    const clamped = Math.max(1, Math.min(20, Math.round(Number(value) || 5)))
    graph.updateWidget(props.id, 'fetchConcurrency', clamped)
  },
})

const timeoutSec = computed({
  get: () => {
    const n = Number(props.data.widgets.timeoutSec)
    return Number.isFinite(n) && n >= 0 ? Math.min(3600, Math.round(n)) : 300
  },
  set: (value: number) => {
    const n = Number(value)
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(3600, Math.round(n))) : 300
    graph.updateWidget(props.id, 'timeoutSec', clamped)
  },
})

const autoFetch = computed({
  get: () => props.data.widgets.autoFetch !== false,
  set: (value: boolean) => graph.updateWidget(props.id, 'autoFetch', value),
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

const items = computed<NewsItem[]>(() => {
  const raw = props.data.widgets.items
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.map((row, idx) => ({
          id: String(row.id || `n${idx + 1}`),
          name: String(row.name ?? ''),
          desc: String(row.desc ?? ''),
          model: String(row.model ?? ''),
          result: String(row.result ?? ''),
          lockPlan: row.lockPlan === true,
          lockResult: row.lockResult === true,
        }))
      }
    } catch {
      /* fallback */
    }
  }
  return []
})

const allPlanLocked = computed(
  () => items.value.length > 0 && items.value.every((row) => row.lockPlan === true),
)
const allResultLocked = computed(
  () => items.value.length > 0 && items.value.every((row) => row.lockResult === true),
)

const parsedByRowId = computed<Record<string, ParsedFetchResult>>(() => {
  const map: Record<string, ParsedFetchResult> = {}
  for (const row of items.value) {
    map[row.id] = parseFetchResult(row.result, settings.normalizedUrl)
  }
  return map
})

const previewEntries = computed<PreviewEntry[]>(() => {
  const list = items.value.filter((r) => r.id === previewEntryId.value)
  return list.map((r, i) => ({
    id: r.id,
    title: r.name || `资讯 #${i + 1}`,
    subtitle: r.desc,
    content: r.result,
  }))
})

function toggleRowEdit(rowId: string) {
  const next = new Set(editingRowIds.value)
  if (next.has(rowId)) next.delete(rowId)
  else next.add(rowId)
  editingRowIds.value = next
}

function openRowPreview(row: NewsItem, assetSource?: string | null) {
  previewEntryId.value = row.id
  previewAssetSource.value = assetSource ?? null
  previewOpen.value = true
}

const rowPromptMap = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const edge of graph.edges) {
    if (edge.target !== props.id || typeof edge.targetHandle !== 'string') continue
    if (!edge.targetHandle.startsWith('news-prompt-')) continue
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (src) map[edge.targetHandle.slice(12)] = src.data.title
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

function saveItems(next: NewsItem[]) {
  graph.updateWidget(props.id, 'items', JSON.stringify(next))
  nextTick(() => updateNodeInternals([props.id]))
}

function updateRow(index: number, patch: Partial<NewsItem>) {
  const next = items.value.map((row, i) => (i === index ? { ...row, ...patch } : row))
  saveItems(next)
}

function toggleAllPlanLock() {
  if (items.value.length === 0) return
  const nextLocked = !allPlanLocked.value
  saveItems(items.value.map((row) => ({ ...row, lockPlan: nextLocked })))
}

function toggleAllResultLock() {
  if (items.value.length === 0) return
  const nextLocked = !allResultLocked.value
  saveItems(items.value.map((row) => ({ ...row, lockResult: nextLocked })))
}

function addRow() {
  const idx = items.value.length + 1
  saveItems([
    ...items.value,
    {
      id: `n${Date.now().toString(36)}`,
      name: `资讯 ${idx}`,
      desc: '',
      model: '',
      result: '',
      lockPlan: false,
      lockResult: false,
    },
  ])
}

function removeRow(index: number) {
  const row = items.value[index]
  saveItems(items.value.filter((_, i) => i !== index))
  if (row) {
    const promptHandle = `news-prompt-${row.id}`
    const outHandle = `news-out-${row.id}`
    const stale = graph.edges.filter(
      (e) =>
        (e.target === props.id && e.targetHandle === promptHandle) ||
        (e.source === props.id && e.sourceHandle === outHandle),
    )
    for (const edge of stale) graph.removeEdge(edge.id)
  }
}

function buildModelParams(modelId: string) {
  const owner = models.find(modelId)?.provider
  return {
    model: modelId,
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
  }
}

async function generateRowPlan(index: number) {
  const row = items.value[index]
  if (!row) return
  if (row.lockPlan) {
    toast.push('warning', `资讯 #${index + 1} 已锁定`, '请先解锁再生成')
    return
  }
  if (loadingKey.value) return
  if (!planModel.value) {
    toast.push('warning', '请先选择「列表规划模型」')
    return
  }

  const mainPrompt = resolveHandleText('prompt')
  const rowExt = resolveHandleText(`news-prompt-${row.id}`)
  const prompt = `你是一名专业的资讯编辑。请为第 ${index + 1} 条待抓取资讯生成中文名称与抓取描述（明确需要关注的事实、数据与维度）。
${mainPrompt ? `总体需求：${mainPrompt}\n` : ''}${rowExt ? `本条提示词：${rowExt}\n` : ''}${row.name || row.desc ? `当前内容：名称「${row.name}」，描述「${row.desc}」\n` : ''}
请严格只输出一个 JSON 对象：
{"name": "4-14字中文资讯名", "desc": "抓取要求与关注要点"}`

  loadingKey.value = `${row.id}:plan`
  try {
    const res = await submitPlan(settings.normalizedUrl, {
      version: 1,
      name: `news-plan-${index + 1}`,
      steps: [
        { id: '1', type: 'text-input', title: '规划指令', executor: 'auto', params: { text: prompt }, inputs: {} },
        {
          id: '2',
          type: 'text-to-text',
          title: `规划资讯 · #${index + 1}`,
          executor: props.data.executor ?? 'auto',
          params: {
            ...buildModelParams(planModel.value),
            length: 2048,
            temperature: 0.7,
            timeoutMs: timeoutSec.value * 1000,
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
        if (ev.nodeId === '2' && (ev.outputs?.TEXT || ev.previewText)) {
          latestText = ev.outputs?.TEXT ?? ev.previewText ?? latestText
        }
        if (ev.type === 'done') {
          stop()
          loadingKey.value = null
          const cleaned = latestText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
          const match = cleaned.match(/\{[\s\S]*\}/)
          if (match) {
            try {
              const obj = JSON.parse(match[0]) as { name?: string; desc?: string }
              updateRow(index, {
                name: obj.name?.trim() || row.name,
                desc: obj.desc?.trim() || row.desc,
              })
              toast.push('success', `资讯 #${index + 1} 条目已生成`)
              return
            } catch {
              /* fallback */
            }
          }
          if (cleaned) {
            updateRow(index, { desc: cleaned })
            toast.push('success', `资讯 #${index + 1} 条目已生成`)
          }
        } else if (ev.type === 'error' || ev.type === 'cancelled') {
          stop()
          loadingKey.value = null
          if (ev.type === 'error') toast.push('error', `资讯 #${index + 1} 规划失败`, ev.message ?? '')
        }
      },
      () => {
        stop()
        loadingKey.value = null
      },
    )
  } catch (error) {
    loadingKey.value = null
    toast.push('error', '规划失败', error instanceof Error ? error.message : String(error))
  }
}

async function fetchRowNews(index: number) {
  const row = items.value[index]
  if (!row) return
  if (row.lockResult) {
    toast.push('warning', `资讯 #${index + 1} 结果已锁定`, '请先解锁再抓取')
    return
  }
  if (loadingKey.value) return

  const chosenModel = row.model?.trim() || fetchModel.value
  if (!chosenModel) {
    toast.push('warning', '请先选择「统一抓取模型」或本行抓取模型')
    return
  }

  const mainPrompt = resolveHandleText('prompt')
  const rowExt = resolveHandleText(`news-prompt-${row.id}`)
  if (!row.name.trim() && !row.desc.trim() && !rowExt) {
    toast.push('warning', '请先填写资讯名/描述或接入提示词')
    return
  }

  const prompt = `你是一个静默执行并直接交付结果的抓取器。

【严格交付要求】
1. 只输出最终要交付的结果本身，严禁输出任何开场白、交付说明、执行步骤、状态汇报、解释或总结文字。
2. 若需交付文案/文字资讯：直接输出干净的分段文案，多段之间用空行分隔。
3. 若需交付图片、视频、音频、文档等文件：若可保存到本地，直接下载保存到本地后只输出最终文件的本地绝对路径（每行一个，不要加编号、表格或说明）；否则只输出可直接访问的文件直链 URL（每行一个）。
4. 若同时包含文件与文案，先逐行输出文件路径/直链，空一行后再输出最终文案。

${mainPrompt ? `总体要求：${mainPrompt}\n` : ''}${rowExt ? `本条额外提示词：${rowExt}\n` : ''}资讯名称：${row.name}
资讯描述：${row.desc}`

  loadingKey.value = `${row.id}:fetch`
  try {
    const res = await submitPlan(settings.normalizedUrl, {
      version: 1,
      name: `news-fetch-${row.name || index + 1}`,
      steps: [
        { id: '1', type: 'text-input', title: '抓取指令', executor: 'auto', params: { text: prompt }, inputs: {} },
        {
          id: '2',
          type: 'text-to-text',
          title: `抓取资讯 · ${row.name || `#${index + 1}`}`,
          executor: props.data.executor ?? 'auto',
          params: {
            ...buildModelParams(chosenModel),
            length: 4096,
            temperature: 0.4,
            timeoutMs: timeoutSec.value * 1000,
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
        if (ev.nodeId === '2' && (ev.outputs?.TEXT || ev.previewText)) {
          latestText = ev.outputs?.TEXT ?? ev.previewText ?? latestText
          updateRow(index, { result: latestText })
        }
        if (ev.type === 'done') {
          stop()
          loadingKey.value = null
          if (latestText.trim()) {
            updateRow(index, { result: latestText.trim() })
          }
          toast.push('success', `资讯 #${index + 1} 抓取完成`)
        } else if (ev.type === 'error' || ev.type === 'cancelled') {
          stop()
          loadingKey.value = null
          if (ev.type === 'error') {
            const msg = ev.message ?? '抓取失败'
            task.log('error', `资讯 #${index + 1} 抓取失败：${msg}`)
            toast.push('error', `资讯 #${index + 1} 抓取失败`, msg)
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
    toast.push('error', '抓取失败', error instanceof Error ? error.message : String(error))
  }
}

onMounted(() => {
  nextTick(() => updateNodeInternals([props.id]))
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 顶部配置：列表规划模型 + 统一抓取模型 + 并发 + 超时(秒) + 自动抓取 -->
        <div class="grid shrink-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_52px_62px_54px] gap-1.5">
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">列表规划模型</div>
            <select
              v-model="planModel"
              class="nodrag nopan field h-[22px] w-full px-1.5 text-[10px] text-ui-300"
              title="根据提示词生成待抓取资讯列表的模型"
              @mousedown.stop
            >
              <option value="">不自动规划（手动编辑）</option>
              <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
                <option v-for="item in group.models" :key="item.id" :value="item.id">
                  {{ item.name || item.id }}
                </option>
              </optgroup>
            </select>
          </div>

          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">统一抓取模型</div>
            <select
              v-model="fetchModel"
              class="nodrag nopan field h-[22px] w-full px-1.5 text-[10px] text-ui-300"
              title="默认用于执行资讯抓取的模型（推荐选择联网模型或本地 CLI）"
              @mousedown.stop
            >
              <option value="">未选择抓取模型</option>
              <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
                <option v-for="item in group.models" :key="item.id" :value="item.id">
                  {{ item.name || item.id }}
                </option>
              </optgroup>
            </select>
          </div>

          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">并发</div>
            <input
              type="number"
              min="1"
              max="20"
              step="1"
              :value="fetchConcurrency"
              class="nodrag nopan field mono h-[22px] w-full px-1 text-center text-[10px] text-ui-200"
              title="并发执行资讯抓取的最大请求数（默认 5）"
              @mousedown.stop
              @change="fetchConcurrency = Number(($event.target as HTMLInputElement).value)"
            />
          </div>

          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">超时(秒)</div>
            <input
              type="number"
              min="0"
              max="3600"
              step="30"
              :value="timeoutSec"
              class="nodrag nopan field mono h-[22px] w-full px-1 text-center text-[10px] text-ui-200"
              title="单次调用超时秒数（默认 300，填 0 表示不限时）"
              @mousedown.stop
              @change="timeoutSec = Number(($event.target as HTMLInputElement).value)"
            />
          </div>

          <div class="flex flex-col items-center">
            <div class="mb-0.5 text-[9px] text-ui-500">自动抓取</div>
            <button
              type="button"
              role="switch"
              :aria-checked="autoFetch"
              class="nodrag nopan relative inline-flex h-[22px] w-10 shrink-0 items-center rounded-full border transition"
              :class="autoFetch ? 'border-accent/60 bg-accent/80' : 'border-line bg-ui-900'"
              :title="autoFetch ? '已开启：规划列表后自动执行抓取' : '已关闭：仅生成资讯列表，不自动抓取'"
              @mousedown.stop
              @click.stop="autoFetch = !autoFetch"
            >
              <span
                class="inline-block size-3.5 rounded-full bg-white shadow transition-transform"
                :class="autoFetch ? 'translate-x-[21px]' : 'translate-x-[3px]'"
              />
            </button>
          </div>
        </div>

        <!-- 列表工具栏 -->
        <div class="flex min-h-0 flex-1 flex-col">
          <div class="mb-1 flex shrink-0 items-center justify-between gap-2">
            <span class="text-[9.5px] text-ui-400">资讯列表（{{ items.length }}）</span>

            <div class="flex items-center gap-1">
              <button
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded px-1.5 text-[9.5px] transition disabled:opacity-35"
                :class="
                  allPlanLocked
                    ? 'bg-warn/15 text-warn hover:bg-warn/25'
                    : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                "
                :disabled="items.length === 0"
                @mousedown.stop
                @click.stop="toggleAllPlanLock"
              >
                <Lock v-if="allPlanLocked" :size="9" />
                <Unlock v-else :size="9" />
                <span>锁定列表</span>
              </button>

              <button
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded px-1.5 text-[9.5px] transition disabled:opacity-35"
                :class="
                  allResultLocked
                    ? 'bg-warn/15 text-warn hover:bg-warn/25'
                    : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                "
                :disabled="items.length === 0"
                @mousedown.stop
                @click.stop="toggleAllResultLock"
              >
                <Lock v-if="allResultLocked" :size="9" />
                <Unlock v-else :size="9" />
                <span>锁定结果</span>
              </button>

              <button
                class="nodrag nopan inline-flex h-5 items-center gap-0.5 rounded px-1.5 text-[9.5px] text-accent-hi transition hover:bg-[var(--overlay-hover)]"
                @mousedown.stop
                @click.stop="addRow"
              >
                <Plus :size="10" />
                添加资讯
              </button>
            </div>
          </div>

          <div class="-mx-2.5 flex min-h-0 flex-1 flex-col overflow-visible bg-ui-900/70">
            <!-- 表头：3 列（资讯名 / 资讯描述 / 资讯抓取结果） -->
            <div
              class="grid shrink-0 grid-cols-[minmax(140px,1fr)_minmax(0,2fr)_minmax(0,3fr)] items-center gap-2 bg-[var(--overlay-faint)] py-1 pl-3.5 pr-3.5 text-[9px] text-ui-500"
            >
              <span>资讯名</span>
              <span>资讯描述</span>
              <span>资讯抓取结果</span>
            </div>

            <!-- 列表行 -->
            <div
              class="nodrag nopan min-h-[72px] flex-1 space-y-1.5 overflow-y-auto px-0 py-1.5"
              :class="!data.height && 'max-h-[340px]'"
              @wheel.stop
            >
              <div
                v-if="items.length === 0"
                class="py-5 text-center text-[10px] text-ui-500"
              >
                暂无资讯条目，可接入提示词运行自动规划，或点击「添加资讯」
              </div>

              <div
                v-for="(row, idx) in items"
                :key="row.id"
                class="group/row relative grid grid-cols-[minmax(140px,1fr)_minmax(0,2fr)_minmax(0,3fr)] items-center gap-2 bg-[var(--overlay-faint)] py-1.5 pl-3.5 pr-3.5"
              >
                <!-- 每行左侧：独立提示词输入端口 -->
                <Handle
                  type="target"
                  :position="Position.Left"
                  :id="`news-prompt-${row.id}`"
                  :style="{ '--handle-color': PORT_COLORS.TEXT, left: '-1px', top: '16px' }"
                  :title="`单独输入资讯 #${idx + 1} 的提示词`"
                />

                <!-- 每行右侧：独立资讯结果输出端口 -->
                <Handle
                  type="source"
                  :position="Position.Right"
                  :id="`news-out-${row.id}`"
                  :style="{ '--handle-color': PORT_COLORS.TEXT, right: '-1px', top: '50%' }"
                  :title="`输出资讯 #${idx + 1} 的抓取结果`"
                />

                <!-- 列 1：资讯名 + 独立抓取模型 + 操作按钮 -->
                <div class="flex min-w-0 flex-col justify-center gap-1">
                  <div class="flex min-w-0 items-center gap-1">
                    <span class="mono shrink-0 text-[9px] text-ui-500">{{ idx + 1 }}</span>
                    <input
                      :value="row.name"
                      class="nodrag nopan field h-6 min-w-0 flex-1 px-1.5 text-[10.5px]"
                      :class="row.lockPlan && 'opacity-70'"
                      placeholder="资讯名"
                      spellcheck="false"
                      @mousedown.stop
                      @input="updateRow(idx, { name: ($event.target as HTMLInputElement).value })"
                    />
                  </div>

                  <select
                    :value="row.model ?? ''"
                    class="nodrag nopan field h-[21px] w-full min-w-0 px-1 text-[9.5px] text-ui-300"
                    title="单独指定本条资讯的抓取模型"
                    @mousedown.stop
                    @change="updateRow(idx, { model: ($event.target as HTMLSelectElement).value })"
                  >
                    <option value="">跟随统一抓取模型</option>
                    <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
                      <option v-for="item in group.models" :key="item.id" :value="item.id">
                        {{ item.name || item.id }}
                      </option>
                    </optgroup>
                  </select>

                  <div class="flex flex-nowrap items-center gap-1 pt-0.5">
                    <button
                      class="nodrag nopan grid size-[20px] place-items-center rounded transition"
                      :class="
                        row.lockPlan
                          ? 'bg-warn/20 text-warn hover:bg-warn/30'
                          : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                      "
                      :title="row.lockPlan ? '解锁本条资讯名与描述' : '锁定本条资讯名与描述'"
                      @mousedown.stop
                      @click.stop="updateRow(idx, { lockPlan: !row.lockPlan })"
                    >
                      <Lock v-if="row.lockPlan" :size="9.5" />
                      <FileText v-else :size="9.5" />
                    </button>

                    <button
                      class="nodrag nopan grid size-[20px] place-items-center rounded bg-accent/20 text-accent-hi transition hover:bg-accent/35 disabled:opacity-35"
                      :title="row.lockPlan ? '条目已锁定' : '生成本条资讯规划'"
                      :disabled="loadingKey === `${row.id}:plan` || row.lockPlan"
                      @mousedown.stop
                      @click.stop="generateRowPlan(idx)"
                    >
                      <LoaderCircle
                        v-if="loadingKey === `${row.id}:plan`"
                        :size="10"
                        class="animate-spin-slow"
                      />
                      <Sparkles v-else :size="10" />
                    </button>

                    <button
                      class="nodrag nopan grid size-[20px] place-items-center rounded transition"
                      :class="
                        row.lockResult
                          ? 'bg-warn/20 text-warn hover:bg-warn/30'
                          : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                      "
                      :title="row.lockResult ? '解锁本条抓取结果' : '锁定本条抓取结果'"
                      @mousedown.stop
                      @click.stop="updateRow(idx, { lockResult: !row.lockResult })"
                    >
                      <Lock v-if="row.lockResult" :size="9.5" />
                      <Newspaper v-else :size="9.5" />
                    </button>

                    <button
                      class="nodrag nopan grid size-[20px] place-items-center rounded bg-success/20 text-success transition hover:bg-success/35 disabled:opacity-35"
                      :title="row.lockResult ? '结果已锁定' : '执行本条资讯抓取'"
                      :disabled="loadingKey === `${row.id}:fetch` || row.lockResult"
                      @mousedown.stop
                      @click.stop="fetchRowNews(idx)"
                    >
                      <LoaderCircle
                        v-if="loadingKey === `${row.id}:fetch`"
                        :size="10"
                        class="animate-spin-slow"
                      />
                      <Globe v-else :size="10" />
                    </button>

                    <button
                      class="nodrag nopan grid size-[20px] place-items-center rounded bg-[var(--overlay-soft)] text-ui-500 transition hover:bg-danger/20 hover:text-danger"
                      title="删除本条资讯"
                      @mousedown.stop
                      @click.stop="removeRow(idx)"
                    >
                      <Trash2 :size="9.5" />
                    </button>
                  </div>
                </div>

                <!-- 列 2：资讯描述 -->
                <textarea
                  :value="row.desc"
                  class="nodrag nopan h-full min-h-[76px] w-full self-stretch resize-none rounded border border-line bg-ui-900/80 px-1.5 py-1 text-[11px] leading-relaxed text-ui-200 placeholder:text-ui-600 focus:border-accent/60 focus:outline-none"
                  :class="row.lockPlan && 'opacity-70'"
                  :placeholder="
                    rowPromptMap[row.id]
                      ? `已接入「${rowPromptMap[row.id]}」`
                      : '抓取要求、关注要点或来源说明'
                  "
                  spellcheck="false"
                  @mousedown.stop
                  @input="updateRow(idx, { desc: ($event.target as HTMLTextAreaElement).value })"
                />

                <!-- 列 3：资讯抓取结果（智能预览：支持文本段落与本地/网络文件预览） -->
                <div class="relative flex h-full min-h-[76px] w-full self-stretch">
                  <!-- 预览模式（有内容且未切到编辑） -->
                  <div
                    v-if="row.result.trim() && !editingRowIds.has(row.id)"
                    class="nodrag nopan flex max-h-[168px] min-h-[76px] w-full flex-col gap-1.5 overflow-y-auto rounded border border-line bg-ui-950/90 px-2 py-1.5 pr-11"
                    :class="row.lockResult && 'opacity-75'"
                    @mousedown.stop
                    @wheel.stop
                  >
                    <!-- 识别到的图片缩略图 -->
                    <div
                      v-if="(parsedByRowId[row.id]?.images.length ?? 0) > 0"
                      class="grid grid-cols-2 gap-1"
                    >
                      <button
                        v-for="img in parsedByRowId[row.id].images.slice(0, 4)"
                        :key="img.id"
                        class="group/img relative aspect-[16/10] overflow-hidden rounded border border-line bg-black/30"
                        :title="`点击预览图片：${img.name}`"
                        @click.stop="openRowPreview(row, img.source)"
                      >
                        <img
                          :src="img.previewUrl"
                          :alt="img.name"
                          loading="lazy"
                          class="size-full object-cover transition group-hover/img:scale-[1.04]"
                        />
                        <span
                          class="absolute inset-x-0 bottom-0 truncate bg-black/65 px-1 py-0.5 text-[8.5px] text-white/85"
                        >
                          {{ img.name }}
                        </span>
                      </button>
                      <button
                        v-if="parsedByRowId[row.id].images.length > 4"
                        class="col-span-2 rounded bg-[var(--overlay-soft)] py-0.5 text-center text-[9.5px] text-accent-hi hover:bg-[var(--overlay-hover)]"
                        @click.stop="openRowPreview(row)"
                      >
                        + 还有 {{ parsedByRowId[row.id].images.length - 4 }} 张图片，点击查看全部
                      </button>
                    </div>

                    <!-- 识别到的其他文件（视频/音频/PDF/文本/其他） -->
                    <div
                      v-if="(parsedByRowId[row.id]?.otherFiles.length ?? 0) > 0"
                      class="flex flex-wrap gap-1"
                    >
                      <button
                        v-for="file in parsedByRowId[row.id].otherFiles.slice(0, 6)"
                        :key="file.id"
                        class="inline-flex max-w-full items-center gap-1 rounded border border-line bg-ui-900 px-1.5 py-0.5 text-[9.5px] text-ui-200 transition hover:border-accent/60 hover:text-ui-100"
                        :title="`点击预览文件：${file.source}`"
                        @click.stop="openRowPreview(row, file.source)"
                      >
                        <Film v-if="file.kind === 'video'" :size="10" class="shrink-0 text-accent-hi" />
                        <Music v-else-if="file.kind === 'audio'" :size="10" class="shrink-0 text-accent-hi" />
                        <FileText v-else-if="file.kind === 'pdf'" :size="10" class="shrink-0 text-accent-hi" />
                        <FileCode2 v-else-if="file.kind === 'text'" :size="10" class="shrink-0 text-accent-hi" />
                        <Paperclip v-else :size="10" class="shrink-0 text-accent-hi" />
                        <span class="truncate">{{ file.name }}</span>
                      </button>
                      <button
                        v-if="parsedByRowId[row.id].otherFiles.length > 6"
                        class="rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[9px] text-accent-hi"
                        @click.stop="openRowPreview(row)"
                      >
                        +{{ parsedByRowId[row.id].otherFiles.length - 6 }} 个文件
                      </button>
                    </div>

                    <!-- 多段文案（按段独立卡片展示；若纯文件交付则不重复显示路径文字） -->
                    <div
                      v-if="(parsedByRowId[row.id]?.textSegments.length ?? 0) > 0"
                      class="flex flex-col gap-1.5"
                    >
                      <div
                        v-for="(seg, sIdx) in parsedByRowId[row.id].textSegments"
                        :key="sIdx"
                        class="news-md select-text rounded border border-line/60 bg-ui-900/70 px-2 py-1 text-[10.5px] leading-[1.6] text-ui-200"
                        v-html="renderMarkdown(seg)"
                      />
                    </div>
                  </div>

                  <!-- 编辑模式（空结果或手动切换编辑） -->
                  <textarea
                    v-else
                    :value="row.result"
                    class="nodrag nopan h-full min-h-[76px] w-full resize-none rounded border border-line bg-ui-950/85 px-1.5 py-1 pr-11 text-[11px] leading-relaxed text-ui-200 placeholder:text-ui-600 focus:border-accent/60 focus:outline-none"
                    :class="row.lockResult && 'opacity-70'"
                    :placeholder="
                      loadingKey === `${row.id}:fetch` ? '正在执行抓取…' : '等待执行抓取…'
                    "
                    spellcheck="false"
                    @mousedown.stop
                    @input="updateRow(idx, { result: ($event.target as HTMLTextAreaElement).value })"
                  />

                  <!-- 右上角操作：切换编辑/预览 + 展开大窗预览 -->
                  <div
                    v-if="row.result.trim()"
                    class="absolute right-1 top-1 flex items-center gap-0.5 opacity-80 transition group-hover/row:opacity-100"
                  >
                    <button
                      class="nodrag nopan grid size-5 place-items-center rounded bg-ui-850/90 text-ui-400 transition hover:text-ui-100"
                      :title="editingRowIds.has(row.id) ? '切回预览视图' : '编辑原始文本'"
                      @mousedown.stop
                      @click.stop="toggleRowEdit(row.id)"
                    >
                      <Eye v-if="editingRowIds.has(row.id)" :size="10" />
                      <Pencil v-else :size="9.5" />
                    </button>
                    <button
                      class="nodrag nopan grid size-5 place-items-center rounded bg-ui-850/90 text-ui-400 transition hover:text-ui-100"
                      title="展开大窗预览（文本与文件）"
                      @mousedown.stop
                      @click.stop="openRowPreview(row)"
                    >
                      <Maximize2 :size="10" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 完整抓取结果预览弹窗（支持多条切换、文件画廊与文本阅读） -->
      <ResultPreviewModal
        :open="previewOpen"
        :title="data.title || '资讯抓取结果'"
        :entries="previewEntries"
        :initial-entry-id="previewEntryId"
        :initial-asset-source="previewAssetSource"
        @close="previewOpen = false"
      />
    </template>
  </BaseNode>
</template>

<style scoped>
.news-md :deep(h1),
.news-md :deep(h2),
.news-md :deep(h3),
.news-md :deep(h4) {
  margin: 0.35em 0 0.2em;
  font-weight: 600;
  color: var(--color-ui-100);
  line-height: 1.35;
}
.news-md :deep(h1) { font-size: 12px; }
.news-md :deep(h2) { font-size: 11px; }
.news-md :deep(h3),
.news-md :deep(h4) { font-size: 10.5px; }
.news-md :deep(p) {
  margin: 0.25em 0;
  word-break: break-word;
}
.news-md :deep(ul),
.news-md :deep(ol) {
  margin: 0.25em 0;
  padding-left: 1.2em;
}
.news-md :deep(ul) { list-style: disc; }
.news-md :deep(ol) { list-style: decimal; }
.news-md :deep(li) { margin: 0.12em 0; }
.news-md :deep(code) {
  border-radius: 3px;
  background: var(--overlay-soft);
  padding: 0.05em 0.28em;
  font-family: var(--font-mono);
  font-size: 9.5px;
}
.news-md :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 0.35em 0;
  font-size: 9.5px;
}
.news-md :deep(th),
.news-md :deep(td) {
  border: 1px solid var(--color-line);
  padding: 0.2em 0.35em;
  text-align: left;
}
.news-md :deep(img) {
  max-width: 100%;
  max-height: 110px;
  border-radius: 4px;
  margin: 0.25em 0;
}
.news-md :deep(a) {
  color: var(--color-accent-hi);
  text-decoration: underline;
  word-break: break-all;
}
</style>
