<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Braces,
  Check,
  ChevronDown,
  Code2,
  Copy,
  ExternalLink,
  KeyRound,
  LayoutList,
  LoaderCircle,
  Plus,
  Sparkles,
  X,
} from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import ComboInput, { type ComboOption } from '@/components/ComboInput.vue'
import JsonTreeNode from '@/components/JsonTreeNode.vue'
import JsonVisualPreview from '@/components/JsonVisualPreview.vue'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { exposedInputKeysOfNode } from '@/utils/multiInputHelper'
import { syncConnectedVisualConfig } from '@/utils/visualConfigSync'
import type { GraphNodeData } from '@/types/graph'

interface KvRow {
  key: string
  value: string
  enabled: boolean
}

type TabId = 'params' | 'headers' | 'body' | 'concurrency'
type BodyType = 'none' | 'json' | 'form' | 'raw'

type DropdownKind =
  | { type: 'method' }
  | { type: 'batchMode' }
  | { type: 'headerCred'; idx: number }

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const credentials = useCredentialStore()
const models = useModelStore()
const settings = useSettingsStore()
const toast = useToastStore()
const activeTab = ref<TabId>('params')

onMounted(() => {
  if (!credentials.loaded) void credentials.refresh()
})

const COMMON_HEADER_KEYS: ComboOption[] = [
  { value: 'Authorization', hint: 'Bearer / Token' },
  { value: 'Content-Type', hint: 'application/json' },
  { value: 'Accept', hint: '*/*' },
  { value: 'X-API-Key', hint: 'API Key' },
  { value: 'User-Agent' },
  { value: 'Cookie' },
  { value: 'Referer' },
  { value: 'Origin' },
  { value: 'Cache-Control' },
  { value: 'X-Requested-With' },
]

const BATCH_MODE_OPTIONS = [
  { value: 'auto', label: '多行/数组自动并发' },
  { value: 'single', label: '仅单次请求' },
] as const

const savedCredKeys = computed(() =>
  Object.keys(credentials.previews).sort((a, b) => a.localeCompare(b)),
)

const openMenu = ref<{
  kind: DropdownKind
  style: Record<string, string>
} | null>(null)

function isSameKind(a: DropdownKind, b: DropdownKind): boolean {
  if (a.type !== b.type) return false
  if (a.type === 'headerCred' && b.type === 'headerCred') return a.idx === b.idx
  return true
}

function isMenuOpen(kind: DropdownKind): boolean {
  return openMenu.value ? isSameKind(openMenu.value.kind, kind) : false
}

function closeMenu() {
  openMenu.value = null
}

function toggleMenu(
  kind: DropdownKind,
  ev: MouseEvent,
  opts: { align?: 'left' | 'right'; minWidth?: number } = {},
) {
  if (openMenu.value && isSameKind(openMenu.value.kind, kind)) {
    closeMenu()
    return
  }
  if (kind.type === 'headerCred') {
    void credentials.refresh()
  }
  const triggerEl = ev.currentTarget as HTMLElement | null
  const anchorEl = (triggerEl?.closest('[data-dd-anchor]') as HTMLElement | null) ?? triggerEl
  if (!anchorEl) return

  const rect = anchorEl.getBoundingClientRect()
  const minW = Math.max(Math.round(rect.width), opts.minWidth ?? 140)
  const spaceBelow = window.innerHeight - rect.bottom
  const placeAbove = spaceBelow < 230 && rect.top > spaceBelow

  const style: Record<string, string> = {
    minWidth: `${minW}px`,
  }

  if (placeAbove) {
    style.bottom = `${Math.max(8, Math.round(window.innerHeight - rect.top + 4))}px`
  } else {
    style.top = `${Math.round(rect.bottom + 4)}px`
  }

  if (opts.align === 'right') {
    style.right = `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`
  } else {
    style.left = `${Math.max(8, Math.min(Math.round(rect.left), window.innerWidth - minW - 8))}px`
  }

  openMenu.value = { kind, style }
}

function handleGlobalMouseDown(ev: MouseEvent) {
  if (!openMenu.value) return
  const target = ev.target as HTMLElement | null
  if (!target) {
    closeMenu()
    return
  }
  if (target.closest('[data-api-dd-menu]') || target.closest('[data-api-dd-trigger]')) {
    return
  }
  closeMenu()
}

function handleGlobalWheel(ev: WheelEvent) {
  if (!openMenu.value) return
  const target = ev.target as HTMLElement | null
  if (target?.closest('[data-api-dd-menu]')) return
  closeMenu()
}

function handleGlobalKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && openMenu.value) {
    closeMenu()
  }
}

watch(openMenu, (val) => {
  if (val) {
    window.addEventListener('mousedown', handleGlobalMouseDown, true)
    window.addEventListener('wheel', handleGlobalWheel, { capture: true, passive: true })
    window.addEventListener('resize', closeMenu)
    window.addEventListener('keydown', handleGlobalKeyDown)
  } else {
    window.removeEventListener('mousedown', handleGlobalMouseDown, true)
    window.removeEventListener('wheel', handleGlobalWheel, true)
    window.removeEventListener('resize', closeMenu)
    window.removeEventListener('keydown', handleGlobalKeyDown)
  }
})

watch(activeTab, () => closeMenu())

onBeforeUnmount(() => {
  window.removeEventListener('mousedown', handleGlobalMouseDown, true)
  window.removeEventListener('wheel', handleGlobalWheel, true)
  window.removeEventListener('resize', closeMenu)
  window.removeEventListener('keydown', handleGlobalKeyDown)
})

function bindCredentialToHeader(idx: number, credKey: string) {
  if (!credKey) return
  const row = headerRows.value[idx]
  if (!row) return
  const isAuth = row.key.trim().toLowerCase() === 'authorization'
  const val = isAuth ? `Bearer {{${credKey}}}` : `{{${credKey}}}`
  patchKvRow('headerRows', headerRows.value, idx, { value: val })
  closeMenu()
}

function rowUsesCred(row: KvRow, credKey: string): boolean {
  return row.value.includes(`{{${credKey}}}`)
}

function rowHasAnyCred(row: KvRow): boolean {
  return /\{\{[^{}]+\}\}/.test(row.value)
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

function methodColorClass(m: string): string {
  if (m === 'GET') return 'text-emerald-400'
  if (m === 'POST') return 'text-amber-400'
  if (m === 'DELETE') return 'text-danger'
  return 'text-sky-400'
}

const method = computed({
  get: () => String(props.data.widgets.method ?? 'GET').toUpperCase(),
  set: (v: string) => graph.updateWidget(props.id, 'method', v),
})

const url = computed({
  get: () => String(props.data.widgets.url ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'url', v),
})

function parseKv(raw: unknown): KvRow[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.map((r) => ({
      key: String((r as Partial<KvRow>)?.key ?? ''),
      value: String((r as Partial<KvRow>)?.value ?? ''),
      enabled: (r as Partial<KvRow>)?.enabled !== false,
    }))
  } catch {
    return []
  }
}

const queryParams = computed<KvRow[]>(() => parseKv(props.data.widgets.queryParams))
const headerRows = computed<KvRow[]>(() => parseKv(props.data.widgets.headerRows))
const formRows = computed<KvRow[]>(() => parseKv(props.data.widgets.formRows))

function setKv(widgetKey: 'queryParams' | 'headerRows' | 'formRows', rows: KvRow[]) {
  graph.updateWidget(props.id, widgetKey, JSON.stringify(rows))
}

function addKvRow(widgetKey: 'queryParams' | 'headerRows' | 'formRows', current: KvRow[]) {
  setKv(widgetKey, [...current, { key: '', value: '', enabled: true }])
}

function patchKvRow(
  widgetKey: 'queryParams' | 'headerRows' | 'formRows',
  current: KvRow[],
  idx: number,
  patch: Partial<KvRow>,
) {
  setKv(
    widgetKey,
    current.map((r, i) => (i === idx ? { ...r, ...patch } : r)),
  )
}

function removeKvRow(
  widgetKey: 'queryParams' | 'headerRows' | 'formRows',
  current: KvRow[],
  idx: number,
) {
  setKv(
    widgetKey,
    current.filter((_, i) => i !== idx),
  )
}

const bodyType = computed<BodyType>({
  get: () => {
    const v = props.data.widgets.bodyType
    if (v === 'none' || v === 'json' || v === 'form' || v === 'raw') return v
    return method.value === 'GET' || method.value === 'DELETE' ? 'none' : 'json'
  },
  set: (v: BodyType) => graph.updateWidget(props.id, 'bodyType', v),
})

const body = computed({
  get: () => String(props.data.widgets.body ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'body', v),
})

const concurrency = computed({
  get: () => {
    const n = Number(props.data.widgets.concurrency)
    return Number.isFinite(n) && n >= 1 ? Math.min(20, Math.round(n)) : 1
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(1, Math.min(20, Math.round(n))) : 1
    graph.updateWidget(props.id, 'concurrency', clamped)
  },
})

const batchMode = computed({
  get: () => (props.data.widgets.batchMode === 'single' ? 'single' : 'auto'),
  set: (v: string) => graph.updateWidget(props.id, 'batchMode', v),
})

const timeoutSec = computed({
  get: () => {
    const n = Number(props.data.widgets.timeoutSec)
    return Number.isFinite(n) && n >= 1 ? Math.min(600, Math.round(n)) : 30
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(1, Math.min(600, Math.round(n))) : 30
    graph.updateWidget(props.id, 'timeoutSec', clamped)
  },
})

const extractPath = computed({
  get: () => String(props.data.widgets.extractPath ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'extractPath', v),
})

const TABS = computed<Array<{ id: TabId; label: string; dot?: boolean }>>(() => [
  { id: 'params', label: 'Params', dot: queryParams.value.some((r) => r.enabled && r.key.trim()) },
  { id: 'headers', label: 'Headers', dot: headerRows.value.some((r) => r.enabled && r.key.trim()) },
  { id: 'body', label: 'Body', dot: bodyType.value !== 'none' && (Boolean(body.value.trim()) || formRows.value.length > 0) },
  { id: 'concurrency', label: `并发(${concurrency.value})`, dot: true },
])

const previewText = computed(
  () => props.data.previewText ?? props.data.outputs?.JSON ?? props.data.outputs?.TEXT ?? '',
)

const upstreamNames = computed(() => {
  const names: string[] = []
  const seen = new Set<string>()
  for (const edge of graph.edges) {
    if (edge.target !== props.id) continue
    const source = graph.nodes.find((n) => n.id === edge.source)
    if (!source) continue
    for (const key of exposedInputKeysOfNode(source)) {
      if (!seen.has(key)) {
        seen.add(key)
        names.push(key)
      }
    }
  }
  return names
})

async function copyVarToken(name: string) {
  const token = `{{${name}}}`
  try {
    await navigator.clipboard.writeText(token)
    toast.push('info', `已复制 ${token}`, '可在 URL / Params / Headers / Body 中粘贴注入')
  } catch {
    /* ignore */
  }
}

const parsedJson = computed<{ ok: true; value: unknown } | { ok: false }>(() => {
  const raw = previewText.value.trim()
  if (!raw || (raw[0] !== '{' && raw[0] !== '[')) return { ok: false }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown }
  } catch {
    return { ok: false }
  }
})

const responseViewMode = ref<'visual' | 'tree' | 'raw'>('visual')
const expandSignal = ref<{ mode: 'expand' | 'collapse'; seq: number }>({
  mode: 'expand',
  seq: 0,
})
const copied = ref(false)
const lightboxUrl = ref<string | null>(null)
let copyTimer: ReturnType<typeof setTimeout> | null = null

const visualConfig = computed({
  get: () => String(props.data.widgets.visualConfig ?? ''),
  set: (v: string) => syncConnectedVisualConfig(graph, props.id, v),
})

function openLightbox(url: string) {
  lightboxUrl.value = url
}

function closeLightbox() {
  lightboxUrl.value = null
}

function triggerExpandAll(mode: 'expand' | 'collapse') {
  expandSignal.value = { mode, seq: expandSignal.value.seq + 1 }
}

async function copyResponse() {
  if (!previewText.value) return
  try {
    await navigator.clipboard.writeText(previewText.value)
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 1400)
  } catch {
    /* ignore */
  }
}

// Unified ReAct AI assistant (top-right header button)
const aiModalOpen = ref(false)
const aiPrompt = ref('')
const aiLoading = ref(false)
const aiError = ref('')
const aiModelId = ref('')

const textModelGroups = computed(() => models.groupedModelsFor('text'))

watch(
  textModelGroups,
  (groups) => {
    if (!aiModelId.value) {
      const first = groups[0]?.models[0]?.id
      if (first) aiModelId.value = first
    }
  },
  { immediate: true },
)

const AI_AGENT_EXAMPLES = [
  '根据这段 cURL / 文档配置请求，并自动测试一次、把响应整理成中文表格预览',
  '把当前响应的封面设为图片预览、正文用 Markdown、表头改成中文并按点赞降序排',
  '配置 POST 请求并绑定已存密钥，把并发改成 5、超时设为 60 秒',
]

function openAiModal() {
  if (aiLoading.value) return
  aiError.value = ''
  if (!aiModelId.value) {
    const first = textModelGroups.value[0]?.models[0]?.id
    if (first) aiModelId.value = first
  }
  aiModalOpen.value = true
}

function closeAiModal() {
  if (aiLoading.value) return
  aiModalOpen.value = false
}

function buildModelConfigPayload(chosenModel: string) {
  const owner = models.providers.find((p) => p.models.some((m) => m.id === chosenModel))
  return {
    model: chosenModel,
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

async function submitAiAssist() {
  const promptText = aiPrompt.value.trim()
  if (!promptText) {
    aiError.value = '请先输入你的需求'
    return
  }
  const chosenModel = aiModelId.value.trim()
  if (!chosenModel) {
    aiError.value = '未检测到可用文本模型，请先在「设置 → 模型」中配置'
    return
  }

  aiLoading.value = true
  aiError.value = ''
  aiModalOpen.value = false

  let currentVisualParsed: Record<string, unknown> = {}
  try {
    currentVisualParsed = visualConfig.value
      ? (JSON.parse(visualConfig.value) as Record<string, unknown>)
      : {}
  } catch {
    currentVisualParsed = {}
  }

  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/ai/api-node-agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: promptText,
        savedCredentialKeys: savedCredKeys.value,
        connectedInputNames: upstreamNames.value,
        currentRequest: {
          method: method.value,
          url: url.value,
          queryParams: queryParams.value,
          headerRows: headerRows.value,
          bodyType: bodyType.value,
          formRows: formRows.value,
          body: body.value,
          concurrency: concurrency.value,
          timeoutSec: timeoutSec.value,
          extractPath: extractPath.value,
        },
        currentVisual: currentVisualParsed,
        currentResponseText: previewText.value,
        modelConfig: buildModelConfigPayload(chosenModel),
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      requestConfig?: {
        method?: string
        url?: string
        queryParams?: KvRow[]
        headerRows?: KvRow[]
        bodyType?: BodyType
        formRows?: KvRow[]
        body?: string
        concurrency?: number
        timeoutSec?: number
        extractPath?: string
      }
      visualConfig?: Record<string, unknown>
      testResponseText?: string
      switchToVisual?: boolean
      summary?: string
      steps?: number
      error?: string
    }
    if (!resp.ok) {
      throw new Error(data.error || `请求失败 (${resp.status})`)
    }

    if (data.requestConfig) {
      const cfg = data.requestConfig
      if (cfg.method) method.value = cfg.method
      if (cfg.url !== undefined) url.value = cfg.url
      if (cfg.queryParams) setKv('queryParams', cfg.queryParams)
      if (cfg.headerRows) setKv('headerRows', cfg.headerRows)
      if (cfg.bodyType) bodyType.value = cfg.bodyType
      if (cfg.formRows) setKv('formRows', cfg.formRows)
      if (cfg.body !== undefined) body.value = cfg.body
      if (cfg.concurrency !== undefined) concurrency.value = cfg.concurrency
      if (cfg.timeoutSec !== undefined) timeoutSec.value = cfg.timeoutSec
      if (cfg.extractPath !== undefined) extractPath.value = cfg.extractPath
    }

    if (data.testResponseText !== undefined) {
      const node = graph.nodes.find((n) => n.id === props.id)
      if (node) {
        node.data.previewText = data.testResponseText
        node.data.outputs = {
          JSON: data.testResponseText,
          TEXT: data.testResponseText,
          OUT: data.testResponseText,
        }
        node.data.state = 'done'
      }
    }

    if (data.visualConfig) {
      visualConfig.value = JSON.stringify({
        ...currentVisualParsed,
        ...data.visualConfig,
      })
      if (data.switchToVisual) responseViewMode.value = 'visual'
    }

    toast.push('success', data.summary || 'AI 已完成配置')
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    aiError.value = msg
    toast.push('error', 'AI 配置失败', msg)
  } finally {
    aiLoading.value = false
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #header-actions>
      <button
        type="button"
        class="nodrag nopan grid size-5 place-items-center rounded-md transition disabled:cursor-wait"
        :class="
          aiLoading
            ? 'bg-violet-500/20 text-violet-300'
            : 'text-violet-400/90 hover:bg-violet-500/15 hover:text-violet-300'
        "
        :disabled="aiLoading"
        :title="aiLoading ? 'AI 正在配置中…' : 'AI 助手（帮我写 API 请求 / 帮我写响应预览）'"
        aria-label="AI 助手"
        @mousedown.stop
        @click.stop="openAiModal"
      >
        <LoaderCircle v-if="aiLoading" :size="11" class="animate-spin-slow" />
        <Sparkles v-else :size="11" />
      </button>
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- Apifox 顶部栏：Method + URL -->
        <div class="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-dd-anchor
            data-api-dd-trigger
            class="nodrag nopan field mono flex h-[25px] w-[70px] shrink-0 items-center justify-between gap-1 px-1.5 text-[10px] font-semibold transition"
            :class="[methodColorClass(method), isMenuOpen({ type: 'method' }) ? '!border-accent/70' : '']"
            @mousedown.stop
            @click.stop="toggleMenu({ type: 'method' }, $event, { minWidth: 96 })"
          >
            <span>{{ method }}</span>
            <ChevronDown
              :size="10"
              class="shrink-0 text-ui-500 transition-transform duration-150"
              :class="isMenuOpen({ type: 'method' }) ? 'rotate-180 text-ui-200' : ''"
            />
          </button>
          <input
            v-model="url"
            class="nodrag nopan field mono h-[25px] min-w-0 flex-1 px-2 text-[10px]"
            placeholder="https://api.example.com/v1/..."
            spellcheck="false"
            @mousedown.stop
          />
        </div>

        <!-- 已连入的上游输入变量（点击复制 {{节点名}}） -->
        <div
          v-if="upstreamNames.length > 0"
          class="flex shrink-0 flex-wrap items-center gap-1"
        >
          <span class="text-[9px] text-ui-500">输入变量:</span>
          <button
            v-for="name in upstreamNames"
            :key="name"
            type="button"
            class="nodrag nopan mono rounded bg-accent/14 px-1.5 py-[1px] text-[9px] text-accent-hi transition hover:bg-accent/25"
            :title="`点击复制 {{${name}}}，可注入到 URL / Headers / Body`"
            @mousedown.stop
            @click.stop="copyVarToken(name)"
          >
            {{ `\{\{${name}\}\}` }}
          </button>
        </div>

        <!-- Apifox Tab 栏 -->
        <div class="flex shrink-0 items-center gap-0.5 border-b border-line pb-1">
          <button
            v-for="tab in TABS"
            :key="tab.id"
            type="button"
            class="nodrag nopan relative rounded px-1.5 py-0.5 text-[9.5px] transition"
            :class="
              activeTab === tab.id
                ? 'bg-[var(--overlay-hover)] font-medium text-ui-100'
                : 'text-ui-400 hover:text-ui-200'
            "
            @mousedown.stop
            @click.stop="activeTab = tab.id"
          >
            <span>{{ tab.label }}</span>
            <span
              v-if="tab.dot && tab.id !== 'concurrency'"
              class="ml-0.5 inline-block size-1 rounded-full bg-emerald-400 align-middle"
            />
          </button>
        </div>

        <!-- Tab 1: Params -->
        <div v-if="activeTab === 'params'" class="shrink-0 space-y-1">
          <div
            v-for="(row, idx) in queryParams"
            :key="idx"
            class="flex items-center gap-1"
          >
            <input
              type="checkbox"
              class="nodrag nopan size-3 shrink-0 accent-[var(--color-accent)]"
              :checked="row.enabled"
              @mousedown.stop
              @change="patchKvRow('queryParams', queryParams, idx, { enabled: ($event.target as HTMLInputElement).checked })"
            />
            <input
              :value="row.key"
              class="nodrag nopan field mono h-[22px] min-w-0 flex-1 px-1.5 text-[10px]"
              placeholder="参数名"
              spellcheck="false"
              @mousedown.stop
              @input="patchKvRow('queryParams', queryParams, idx, { key: ($event.target as HTMLInputElement).value })"
            />
            <input
              :value="row.value"
              class="nodrag nopan field mono h-[22px] min-w-0 flex-1 px-1.5 text-[10px]"
              placeholder="值"
              spellcheck="false"
              @mousedown.stop
              @input="patchKvRow('queryParams', queryParams, idx, { value: ($event.target as HTMLInputElement).value })"
            />
            <button
              type="button"
              class="nodrag nopan grid size-5 shrink-0 place-items-center rounded text-ui-500 hover:text-danger"
              @mousedown.stop
              @click.stop="removeKvRow('queryParams', queryParams, idx)"
            >
              <X :size="10" />
            </button>
          </div>
          <button
            type="button"
            class="nodrag nopan inline-flex items-center gap-1 text-[9.5px] text-ui-400 hover:text-accent-hi"
            @mousedown.stop
            @click.stop="addKvRow('queryParams', queryParams)"
          >
            <Plus :size="10" />
            添加 Query 参数
          </button>
        </div>

        <!-- Tab 2: Headers -->
        <div v-else-if="activeTab === 'headers'" class="shrink-0 space-y-1">
          <div
            v-for="(row, idx) in headerRows"
            :key="idx"
            class="group/hdr flex items-center gap-1"
          >
            <input
              type="checkbox"
              class="nodrag nopan size-3 shrink-0 accent-[var(--color-accent)]"
              :checked="row.enabled"
              @mousedown.stop
              @change="patchKvRow('headerRows', headerRows, idx, { enabled: ($event.target as HTMLInputElement).checked })"
            />
            <!-- Key 下拉输入框 -->
            <ComboInput
              :model-value="row.key"
              :options="COMMON_HEADER_KEYS"
              placeholder="Key"
              menu-title="常见 Header"
              :min-menu-width="196"
              class="w-[108px] shrink-0"
              @update:model-value="patchKvRow('headerRows', headerRows, idx, { key: $event })"
            />

            <!-- Value 输入框（右侧悬浮显示绑定密钥图标） -->
            <div data-dd-anchor class="relative min-w-0 flex-1">
              <input
                :value="row.value"
                class="nodrag nopan field mono h-[22px] w-full pl-1.5 pr-5 text-[10px]"
                :class="isMenuOpen({ type: 'headerCred', idx }) ? '!border-accent/70' : ''"
                placeholder="值"
                spellcheck="false"
                @mousedown.stop
                @input="patchKvRow('headerRows', headerRows, idx, { value: ($event.target as HTMLInputElement).value })"
              />
              <button
                type="button"
                data-api-dd-trigger
                class="nodrag nopan absolute inset-y-0 right-0.5 my-auto grid size-[18px] place-items-center rounded transition"
                :class="[
                  isMenuOpen({ type: 'headerCred', idx })
                    ? 'bg-accent/18 text-accent-hi opacity-100'
                    : rowHasAnyCred(row)
                      ? 'text-emerald-400/90 opacity-80 hover:bg-[var(--overlay-hover)] hover:opacity-100'
                      : 'text-ui-400 opacity-0 hover:bg-[var(--overlay-hover)] hover:text-accent-hi group-hover/hdr:opacity-100 focus-visible:opacity-100',
                ]"
                title="绑定「设置 → 密钥」中的凭据"
                @mousedown.stop
                @click.stop="toggleMenu({ type: 'headerCred', idx }, $event, { align: 'right', minWidth: 224 })"
              >
                <KeyRound :size="10" />
              </button>
            </div>

            <button
              type="button"
              class="nodrag nopan grid size-5 shrink-0 place-items-center rounded text-ui-500 hover:text-danger"
              @mousedown.stop
              @click.stop="removeKvRow('headerRows', headerRows, idx)"
            >
              <X :size="10" />
            </button>
          </div>
          <button
            type="button"
            class="nodrag nopan inline-flex items-center gap-1 text-[9.5px] text-ui-400 hover:text-accent-hi"
            @mousedown.stop
            @click.stop="addKvRow('headerRows', headerRows)"
          >
            <Plus :size="10" />
            添加 Header
          </button>
        </div>

        <!-- Tab 3: Body -->
        <div v-else-if="activeTab === 'body'" class="shrink-0 space-y-1.5">
          <div class="flex items-center gap-1 rounded-md bg-ui-950 p-0.5">
            <button
              v-for="bt in (['none', 'json', 'form', 'raw'] as BodyType[])"
              :key="bt"
              type="button"
              class="nodrag nopan h-[20px] flex-1 rounded text-[9.5px] transition"
              :class="
                bodyType === bt
                  ? 'bg-ui-750 font-medium text-ui-100'
                  : 'text-ui-400 hover:text-ui-200'
              "
              @mousedown.stop
              @click.stop="bodyType = bt"
            >
              {{ bt }}
            </button>
          </div>

          <div v-if="bodyType === 'none'" class="py-2 text-center text-[9.5px] text-ui-500">
            该请求不发送 Body（GET / DELETE 默认）
          </div>

          <div v-else-if="bodyType === 'form'" class="space-y-1">
            <div v-for="(row, idx) in formRows" :key="idx" class="flex items-center gap-1">
              <input
                type="checkbox"
                class="nodrag nopan size-3 shrink-0 accent-[var(--color-accent)]"
                :checked="row.enabled"
                @mousedown.stop
                @change="patchKvRow('formRows', formRows, idx, { enabled: ($event.target as HTMLInputElement).checked })"
              />
              <input
                :value="row.key"
                class="nodrag nopan field mono h-[22px] min-w-0 flex-1 px-1.5 text-[10px]"
                placeholder="字段"
                spellcheck="false"
                @mousedown.stop
                @input="patchKvRow('formRows', formRows, idx, { key: ($event.target as HTMLInputElement).value })"
              />
              <input
                :value="row.value"
                class="nodrag nopan field mono h-[22px] min-w-0 flex-1 px-1.5 text-[10px]"
                placeholder="值"
                spellcheck="false"
                @mousedown.stop
                @input="patchKvRow('formRows', formRows, idx, { value: ($event.target as HTMLInputElement).value })"
              />
              <button
                type="button"
                class="nodrag nopan grid size-5 shrink-0 place-items-center rounded text-ui-500 hover:text-danger"
                @mousedown.stop
                @click.stop="removeKvRow('formRows', formRows, idx)"
              >
                <X :size="10" />
              </button>
            </div>
            <button
              type="button"
              class="nodrag nopan inline-flex items-center gap-1 text-[9.5px] text-ui-400 hover:text-accent-hi"
              @mousedown.stop
              @click.stop="addKvRow('formRows', formRows)"
            >
              <Plus :size="10" />
              添加 Form 字段
            </button>
          </div>

          <textarea
            v-else
            v-model="body"
            rows="6"
            class="nodrag nopan field field-compact mono !h-auto min-h-[132px] w-full resize-y px-2 py-1.5 text-[10px] leading-[1.45]"
            :placeholder="
              bodyType === 'json'
                ? '{\n  &quot;input&quot;: &quot;{{item}}&quot;\n}'
                : '原始文本请求体（支持 {{item}}、{{body}}）'
            "
            spellcheck="false"
            @mousedown.stop
            @wheel.stop
          />
        </div>

        <!-- Tab 4: 并发 & 提取 -->
        <div v-else class="shrink-0 space-y-1.5">
          <div class="grid grid-cols-[62px_minmax(0,1fr)_54px] gap-1.5">
            <div>
              <div class="mb-0.5 text-[9px] text-ui-500">并发数</div>
              <input
                type="number"
                min="1"
                max="20"
                step="1"
                :value="concurrency"
                class="nodrag nopan field mono h-[23px] w-full px-1 text-center text-[10px]"
                @mousedown.stop
                @change="concurrency = Number(($event.target as HTMLInputElement).value)"
              />
            </div>
            <div>
              <div class="mb-0.5 text-[9px] text-ui-500">批量模式</div>
              <button
                type="button"
                data-dd-anchor
                data-api-dd-trigger
                class="nodrag nopan field flex h-[23px] w-full items-center justify-between gap-1 px-1.5 text-[10px] text-ui-200 transition"
                :class="isMenuOpen({ type: 'batchMode' }) ? '!border-accent/70' : ''"
                @mousedown.stop
                @click.stop="toggleMenu({ type: 'batchMode' }, $event, { minWidth: 150 })"
              >
                <span class="truncate">
                  {{ batchMode === 'single' ? '仅单次请求' : '多行/数组自动并发' }}
                </span>
                <ChevronDown
                  :size="10"
                  class="shrink-0 text-ui-500 transition-transform duration-150"
                  :class="isMenuOpen({ type: 'batchMode' }) ? 'rotate-180 text-ui-200' : ''"
                />
              </button>
            </div>
            <div>
              <div class="mb-0.5 text-[9px] text-ui-500">超时(秒)</div>
              <input
                type="number"
                min="1"
                max="600"
                step="5"
                :value="timeoutSec"
                class="nodrag nopan field mono h-[23px] w-full px-1 text-center text-[10px]"
                @mousedown.stop
                @change="timeoutSec = Number(($event.target as HTMLInputElement).value)"
              />
            </div>
          </div>
          <input
            v-model="extractPath"
            class="nodrag nopan field mono h-[23px] w-full px-2 text-[10px]"
            placeholder="可选：提取 JSON 字段路径（如 data.url）"
            spellcheck="false"
            @mousedown.stop
          />
        </div>

        <!-- 响应预览（占满节点剩余高度，支持 JSON 折叠/展开 & 可视化列表） -->
        <div
          v-if="previewText"
          class="nodrag nopan flex flex-col overflow-hidden rounded-lg border border-line bg-ui-950/95"
          :class="data.height ? 'min-h-[120px] flex-1' : 'h-[260px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div class="flex shrink-0 items-center justify-between gap-1 border-b border-line bg-ui-900/70 px-2 py-1">
            <div class="flex items-center gap-1">
              <span
                class="mono rounded px-1 py-[1px] text-[8.5px] font-medium"
                :class="
                  parsedJson.ok
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-[var(--overlay-soft)] text-ui-400'
                "
              >
                {{ parsedJson.ok ? 'JSON' : 'TEXT' }}
              </span>

              <div
                v-if="parsedJson.ok"
                class="flex items-center rounded bg-ui-950/90 p-[1.5px] text-[8.5px]"
              >
                <button
                  type="button"
                  class="inline-flex items-center gap-0.5 rounded px-1.5 py-[1px] transition"
                  :class="
                    responseViewMode === 'visual'
                      ? 'bg-ui-750 font-medium text-ui-100'
                      : 'text-ui-400 hover:text-ui-200'
                  "
                  title="可视化字段列表（支持图片、Markdown、视频、链接等预览）"
                  @click.stop="responseViewMode = 'visual'"
                >
                  <LayoutList :size="8.5" />
                  <span>视图</span>
                </button>
                <button
                  type="button"
                  class="inline-flex items-center gap-0.5 rounded px-1.5 py-[1px] transition"
                  :class="
                    responseViewMode === 'tree'
                      ? 'bg-ui-750 font-medium text-ui-100'
                      : 'text-ui-400 hover:text-ui-200'
                  "
                  title="JSON 树形折叠视图"
                  @click.stop="responseViewMode = 'tree'"
                >
                  <Braces :size="8.5" />
                  <span>树形</span>
                </button>
                <button
                  type="button"
                  class="inline-flex items-center gap-0.5 rounded px-1.5 py-[1px] transition"
                  :class="
                    responseViewMode === 'raw'
                      ? 'bg-ui-750 font-medium text-ui-100'
                      : 'text-ui-400 hover:text-ui-200'
                  "
                  title="原始文本"
                  @click.stop="responseViewMode = 'raw'"
                >
                  <Code2 :size="8.5" />
                  <span>源码</span>
                </button>
              </div>
            </div>

            <div class="flex items-center gap-0.5 text-[9px] text-ui-400">
              <template v-if="parsedJson.ok && responseViewMode === 'tree'">
                <button
                  type="button"
                  class="rounded px-1 py-0.5 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="全部展开"
                  @click.stop="triggerExpandAll('expand')"
                >
                  展开
                </button>
                <button
                  type="button"
                  class="rounded px-1 py-0.5 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="全部折叠"
                  @click.stop="triggerExpandAll('collapse')"
                >
                  折叠
                </button>
              </template>
              <button
                type="button"
                class="grid size-4 place-items-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                :title="copied ? '已复制' : '复制响应'"
                @click.stop="copyResponse"
              >
                <Check v-if="copied" :size="9.5" class="text-emerald-400" />
                <Copy v-else :size="9.5" />
              </button>
            </div>
          </div>

          <!-- 可视化列表视图 -->
          <JsonVisualPreview
            v-if="parsedJson.ok && responseViewMode === 'visual'"
            :data="parsedJson.value"
            :config-json="visualConfig"
            class="min-h-0 flex-1"
            @update:config-json="visualConfig = $event"
            @preview-image="openLightbox"
          />

          <!-- JSON 树形 / 源码视图 -->
          <div v-else class="min-h-0 flex-1 select-text overflow-auto px-2 py-1.5">
            <JsonTreeNode
              v-if="parsedJson.ok && responseViewMode === 'tree'"
              :value="parsedJson.value"
              :expand-signal="expandSignal"
              @preview-image="openLightbox"
            />
            <pre
              v-else
              class="mono m-0 whitespace-pre-wrap break-all text-[9.5px] leading-relaxed text-ui-300"
            >{{ previewText }}</pre>
          </div>
        </div>
      </div>

      <!-- 自定义悬浮下拉菜单（Method / 密钥绑定 / 批量模式） -->
      <Teleport to="body">
        <div
          v-if="openMenu"
          data-api-dd-menu
          class="fixed z-[9999] overflow-hidden rounded-xl border border-line-strong bg-ui-850/98 p-1 shadow-float backdrop-blur-md"
          :style="openMenu.style"
          @mousedown.stop.prevent
          @wheel.stop
        >
          <!-- HTTP Method -->
          <div v-if="openMenu.kind.type === 'method'" class="space-y-0.5">
            <button
              v-for="m in METHODS"
              :key="m"
              type="button"
              class="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] font-semibold transition"
              :class="
                method === m
                  ? 'bg-accent/14'
                  : 'hover:bg-[var(--overlay-hover)]'
              "
              @click.stop="method = m; closeMenu()"
            >
              <span class="mono" :class="methodColorClass(m)">{{ m }}</span>
              <Check v-if="method === m" :size="11" class="text-accent-hi" />
            </button>
          </div>

          <!-- 批量模式 -->
          <div v-else-if="openMenu.kind.type === 'batchMode'" class="space-y-0.5">
            <button
              v-for="opt in BATCH_MODE_OPTIONS"
              :key="opt.value"
              type="button"
              class="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition"
              :class="
                batchMode === opt.value
                  ? 'bg-accent/14 text-accent-hi'
                  : 'text-ui-200 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
              "
              @click.stop="batchMode = opt.value; closeMenu()"
            >
              <span>{{ opt.label }}</span>
              <Check v-if="batchMode === opt.value" :size="11" class="text-accent-hi" />
            </button>
          </div>

          <!-- Header 密钥选择 -->
          <div v-else-if="openMenu.kind.type === 'headerCred'">
            <div class="flex items-center justify-between border-b border-line px-2 py-1">
              <span class="inline-flex items-center gap-1 text-[10px] font-medium text-ui-400">
                <KeyRound :size="10" class="text-accent-hi" />
                绑定已存密钥
              </span>
              <span class="mono text-[9.5px] text-ui-500">&#123;&#123;KEY&#125;&#125;</span>
            </div>

            <div
              v-if="savedCredKeys.length > 0"
              class="mt-0.5 max-h-[200px] space-y-0.5 overflow-y-auto"
            >
              <button
                v-for="k in savedCredKeys"
                :key="k"
                type="button"
                class="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition"
                :class="
                  headerRows[openMenu.kind.idx] && rowUsesCred(headerRows[openMenu.kind.idx]!, k)
                    ? 'bg-accent/14 text-accent-hi'
                    : 'text-ui-200 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                "
                @click.stop="bindCredentialToHeader(openMenu.kind.idx, k)"
              >
                <span class="mono flex min-w-0 items-center gap-1.5 truncate text-[11px] font-medium">
                  <span class="truncate">{{ k }}</span>
                  <Check
                    v-if="headerRows[openMenu.kind.idx] && rowUsesCred(headerRows[openMenu.kind.idx]!, k)"
                    :size="11"
                    class="shrink-0 text-accent-hi"
                  />
                </span>
                <span class="mono shrink-0 rounded border border-line bg-ui-950/90 px-1.5 py-0.5 text-[9.5px] text-emerald-400/90">
                  {{ credentials.previewOf(k) }}
                </span>
              </button>
            </div>
            <div v-else class="px-2.5 py-3 text-center text-[10.5px] leading-relaxed text-ui-500">
              <div>暂无已存密钥</div>
              <div class="mt-0.5 text-[9.5px] text-ui-500/80">请前往「设置 → 密钥」添加</div>
            </div>
          </div>
        </div>
      </Teleport>

      <!-- 图片大图灯箱预览 -->
      <Teleport to="body">
        <div
          v-if="lightboxUrl"
          class="fixed inset-0 z-[10000] flex flex-col items-center justify-center bg-black/82 p-6 backdrop-blur-sm"
          @mousedown.stop
          @click.self="closeLightbox"
        >
          <div class="mb-3 flex items-center gap-2">
            <a
              :href="lightboxUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="btn h-7 px-2.5 text-[11px]"
              @click.stop
            >
              <ExternalLink :size="12" />
              原图链接
            </a>
            <button
              type="button"
              class="btn h-7 px-2.5 text-[11px]"
              @click.stop="closeLightbox"
            >
              <X :size="12" />
              关闭
            </button>
          </div>
          <img
            :src="lightboxUrl"
            referrerpolicy="no-referrer"
            alt="大图预览"
            class="max-h-[82vh] max-w-[88vw] rounded-xl border border-line-strong bg-ui-950 object-contain shadow-float"
          />
        </div>
      </Teleport>

      <!-- AI 助手弹窗（ReAct 工具 Agent：自动判断并执行请求配置 / 测试 / 表格预览配置） -->
      <Teleport to="body">
        <div
          v-if="aiModalOpen"
          class="fixed inset-0 z-[10000] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          @mousedown.stop
          @click.self="closeAiModal"
        >
          <div
            class="w-full max-w-[460px] overflow-hidden rounded-2xl border border-line-strong bg-ui-900 shadow-float"
            @mousedown.stop
          >
            <div class="flex items-center justify-between border-b border-line px-4 py-3">
              <div class="flex items-center gap-2">
                <span class="grid size-6 place-items-center rounded-lg bg-violet-500/15 text-violet-300">
                  <Sparkles :size="13" />
                </span>
                <div>
                  <div class="text-[13px] font-medium text-ui-100">AI 智能助手</div>
                  <div class="text-[10.5px] text-ui-500">
                    直接描述需求，AI 会通过工具自动配置请求、测试接口或定制表格预览
                  </div>
                </div>
              </div>
              <button
                type="button"
                class="grid size-6 place-items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click="closeAiModal"
              >
                <X :size="14" />
              </button>
            </div>

            <div class="space-y-3 p-4">
              <div class="space-y-1">
                <label class="text-[11px] text-ui-400">使用模型</label>
                <select
                  v-model="aiModelId"
                  class="field h-[30px] w-full px-2 text-[11.5px]"
                >
                  <option v-if="textModelGroups.length === 0" value="">未配置可用文本模型</option>
                  <optgroup
                    v-for="group in textModelGroups"
                    :key="group.id"
                    :label="group.name"
                  >
                    <option v-for="m in group.models" :key="m.id" :value="m.id">
                      {{ m.name || m.id }}
                    </option>
                  </optgroup>
                </select>
              </div>

              <div class="space-y-1">
                <label class="text-[11px] text-ui-400">你的需求</label>
                <textarea
                  v-model="aiPrompt"
                  rows="4"
                  class="field !h-auto min-h-[96px] w-full resize-none px-2.5 py-2 text-[12px] leading-relaxed"
                  placeholder="直接输入需求，或粘贴接口文档 / cURL；也可以一步让 AI 配好请求、测试并配置中文表格预览…"
                  @keydown.ctrl.enter.prevent="submitAiAssist"
                  @keydown.meta.enter.prevent="submitAiAssist"
                />
              </div>

              <div class="flex flex-wrap gap-1.5">
                <button
                  v-for="(ex, idx) in AI_AGENT_EXAMPLES"
                  :key="idx"
                  type="button"
                  class="rounded-full border border-line bg-ui-850 px-2 py-0.5 text-[10px] text-ui-400 transition hover:border-line-strong hover:text-ui-100"
                  @click="aiPrompt = ex"
                >
                  {{ ex.slice(0, 22) }}…
                </button>
              </div>

              <div
                v-if="aiError"
                class="rounded-lg border border-danger/35 bg-danger/10 px-2.5 py-1.5 text-[11px] text-danger"
              >
                {{ aiError }}
              </div>
            </div>

            <div class="flex items-center justify-between border-t border-line bg-ui-950/60 px-4 py-2.5">
              <span class="text-[10px] text-ui-500">Ctrl + Enter 快速提交</span>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="btn h-[28px] px-3 text-[11.5px]"
                  @click="closeAiModal"
                >
                  取消
                </button>
                <button
                  type="button"
                  class="btn btn-primary h-[28px] px-3 text-[11.5px]"
                  :disabled="!aiPrompt.trim() || !aiModelId"
                  @click="submitAiAssist"
                >
                  <Sparkles :size="12" />
                  <span>开始配置</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </Teleport>
    </template>
  </BaseNode>
</template>
