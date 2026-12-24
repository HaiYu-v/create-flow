<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Check,
  KeyRound,
  Plus,
  X,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import ComboInput, { type ComboOption } from '@/components/ComboInput.vue'
import JsonPreviewPanel from '@/components/JsonPreviewPanel.vue'
import NodeAiConfigButton, { type AiConfigModelPayload } from '@/components/common/NodeAiConfigButton.vue'
import { useVisualConfigSync } from '@/composables/useVisualConfigSync'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { exposedInputKeysOfNode } from '@/utils/multiInputHelper'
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

function closeMenu() {
  openMenu.value = null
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

const { visualConfig } = useVisualConfigSync(
  () => props.id,
  () => props.data,
)
const previewPanelRef = ref<InstanceType<typeof JsonPreviewPanel> | null>(null)

// Unified ReAct AI assistant (top-right header button)
const aiModalOpen = ref(false)
const aiPrompt = ref('')
const aiLoading = ref(false)
const aiError = ref('')

const AI_AGENT_EXAMPLES = [
  '根据这段 cURL / 文档配置请求，并自动测试一次、把响应整理成中文表格预览',
  '把当前响应的封面设为图片预览、正文用 Markdown、表头改成中文并按点赞降序排',
  '配置 POST 请求并绑定已存密钥，把并发改成 5、超时设为 60 秒',
]

async function submitAiAssist(modelConfig: AiConfigModelPayload) {
  const promptText = aiPrompt.value.trim()
  if (!promptText) {
    aiError.value = '请先输入你的需求'
    return
  }
  if (!modelConfig?.model) {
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
        modelConfig,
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
        graph.propagateStaticFrom([props.id], { triggerAsync: true })
        graph.touch()
      }
    }

    if (data.visualConfig) {
      visualConfig.value = JSON.stringify({
        ...currentVisualParsed,
        ...data.visualConfig,
      })
      if (data.switchToVisual) previewPanelRef.value?.setViewMode('visual')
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
    <!-- 右上角 AI 智能助手 -->
    <template #header-actions>
      <NodeAiConfigButton
        v-model:open="aiModalOpen"
        v-model:prompt="aiPrompt"
        title="AI 智能助手"
        :button-title="aiLoading ? 'AI 正在配置中…' : 'AI 助手（配置请求 / 测试接口 / 表格预览）'"
        placeholder="直接输入需求，或粘贴接口文档 / cURL…"
        submit-label="开始配置"
        :loading="aiLoading"
        :error="aiError"
        :examples="AI_AGENT_EXAMPLES"
        width-class="w-[340px]"
        @update:open="(v) => { if (v) aiError = '' }"
        @submit="submitAiAssist"
      />
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- Apifox 顶部栏：Method + URL -->
        <div class="flex shrink-0 items-center gap-1">
          <a-select
            v-model:value="method"
            size="small"
            class="nodrag nopan mono w-[80px] shrink-0 text-[10px] font-semibold"
            :class="methodColorClass(method)"
            @mousedown.stop
          >
            <a-select-option v-for="m in METHODS" :key="m" :value="m">
              <span class="mono font-semibold" :class="methodColorClass(m)">{{ m }}</span>
            </a-select-option>
          </a-select>
          <a-input
            v-model:value="url"
            size="small"
            class="nodrag nopan mono min-w-0 flex-1 text-[10px]"
            placeholder="https://api.example.com/v1/..."
            :spellcheck="false"
            @mousedown.stop
          />
        </div>

        <!-- 已连入的上游输入变量（点击复制 {{节点名}}） -->
        <div
          v-if="upstreamNames.length > 0"
          class="flex shrink-0 flex-wrap items-center gap-1"
        >
          <span class="text-[9px] text-ui-500">输入变量:</span>
          <a-button
            v-for="name in upstreamNames"
            :key="name"
            type="text"
            size="small"
            class="nodrag nopan mono h-auto rounded bg-accent/14 px-1.5 py-[1px] text-[9px] text-accent-hi hover:bg-accent/25"
            :title="`点击复制 {{${name}}}，可注入到 URL / Headers / Body`"
            @mousedown.stop
            @click.stop="copyVarToken(name)"
          >
            {{ `\{\{${name}\}\}` }}
          </a-button>
        </div>

        <!-- Apifox Tab 栏 -->
        <div class="flex shrink-0 items-center gap-0.5 border-b border-line pb-1">
          <a-button
            v-for="tab in TABS"
            :key="tab.id"
            :type="activeTab === tab.id ? 'primary' : 'text'"
            size="small"
            class="nodrag nopan h-[22px] px-2 text-[9.5px]"
            @mousedown.stop
            @click.stop="activeTab = tab.id"
          >
            <span>{{ tab.label }}</span>
            <span
              v-if="tab.dot && tab.id !== 'concurrency'"
              class="ml-0.5 inline-block size-1 rounded-full bg-emerald-400 align-middle"
            />
          </a-button>
        </div>

        <!-- Tab 1: Params -->
        <div v-if="activeTab === 'params'" class="shrink-0 space-y-1">
          <div
            v-for="(row, idx) in queryParams"
            :key="idx"
            class="flex items-center gap-1"
          >
            <a-checkbox
              class="nodrag nopan shrink-0"
              :checked="row.enabled"
              @mousedown.stop
              @change="(e: any) => patchKvRow('queryParams', queryParams, idx, { enabled: Boolean(e.target.checked) })"
            />
            <a-input
              :value="row.key"
              size="small"
              class="nodrag nopan mono min-w-0 flex-1 text-[10px]"
              placeholder="参数名"
              :spellcheck="false"
              @mousedown.stop
              @update:value="(val: string) => patchKvRow('queryParams', queryParams, idx, { key: val })"
            />
            <a-input
              :value="row.value"
              size="small"
              class="nodrag nopan mono min-w-0 flex-1 text-[10px]"
              placeholder="值"
              :spellcheck="false"
              @mousedown.stop
              @update:value="(val: string) => patchKvRow('queryParams', queryParams, idx, { value: val })"
            />
            <a-button
              type="text"
              danger
              size="small"
              class="nodrag nopan flex size-5 shrink-0 items-center justify-center p-0"
              @mousedown.stop
              @click.stop="removeKvRow('queryParams', queryParams, idx)"
            >
              <template #icon><X :size="10" /></template>
            </a-button>
          </div>
          <a-button
            type="link"
            size="small"
            class="nodrag nopan inline-flex h-auto items-center gap-1 p-0 text-[9.5px]"
            @mousedown.stop
            @click.stop="addKvRow('queryParams', queryParams)"
          >
            <template #icon><Plus :size="10" /></template>
            添加 Query 参数
          </a-button>
        </div>

        <!-- Tab 2: Headers -->
        <div v-else-if="activeTab === 'headers'" class="shrink-0 space-y-1">
          <div
            v-for="(row, idx) in headerRows"
            :key="idx"
            class="group/hdr flex items-center gap-1"
          >
            <a-checkbox
              class="nodrag nopan shrink-0"
              :checked="row.enabled"
              @mousedown.stop
              @change="(e: any) => patchKvRow('headerRows', headerRows, idx, { enabled: Boolean(e.target.checked) })"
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

            <!-- Value 输入框（右侧绑定密钥浮层） -->
            <div class="relative flex min-w-0 flex-1 items-center gap-0.5">
              <a-input
                :value="row.value"
                size="small"
                class="nodrag nopan mono min-w-0 flex-1 text-[10px]"
                placeholder="值"
                :spellcheck="false"
                @mousedown.stop
                @update:value="(val: string) => patchKvRow('headerRows', headerRows, idx, { value: val })"
              />
              <a-popover trigger="click" placement="bottomRight">
                <template #title>
                  <div class="flex items-center justify-between gap-2 text-[10.5px]">
                    <span class="inline-flex items-center gap-1">
                      <KeyRound :size="10" class="text-accent-hi" />
                      绑定已存密钥
                    </span>
                    <span class="mono text-[9.5px] text-ui-500">&#123;&#123;KEY&#125;&#125;</span>
                  </div>
                </template>
                <template #content>
                  <div v-if="savedCredKeys.length > 0" class="max-h-[200px] min-w-[200px] space-y-0.5 overflow-y-auto">
                    <a-button
                      v-for="k in savedCredKeys"
                      :key="k"
                      type="text"
                      size="small"
                      class="flex h-auto w-full items-center justify-between gap-2 px-2 py-1 text-left"
                      @click.stop="bindCredentialToHeader(idx, k)"
                    >
                      <span class="mono flex min-w-0 items-center gap-1.5 truncate text-[11px] font-medium">
                        <span class="truncate">{{ k }}</span>
                        <Check v-if="rowUsesCred(row, k)" :size="11" class="shrink-0 text-accent-hi" />
                      </span>
                      <a-tag color="success" class="mono m-0 shrink-0 text-[9px]">
                        {{ credentials.previewOf(k) }}
                      </a-tag>
                    </a-button>
                  </div>
                  <div v-else class="px-2 py-2 text-center text-[10.5px] text-ui-500">
                    <div>暂无已存密钥</div>
                    <div class="mt-0.5 text-[9.5px]">请前往「设置 → 密钥」添加</div>
                  </div>
                </template>
                <a-button
                  type="text"
                  size="small"
                  class="nodrag nopan flex size-5 shrink-0 items-center justify-center p-0"
                  :class="rowHasAnyCred(row) ? 'text-emerald-400' : 'text-ui-400'"
                  title="绑定「设置 → 密钥」中的凭据"
                  @mousedown.stop
                >
                  <template #icon><KeyRound :size="10" /></template>
                </a-button>
              </a-popover>
            </div>

            <a-button
              type="text"
              danger
              size="small"
              class="nodrag nopan flex size-5 shrink-0 items-center justify-center p-0"
              @mousedown.stop
              @click.stop="removeKvRow('headerRows', headerRows, idx)"
            >
              <template #icon><X :size="10" /></template>
            </a-button>
          </div>
          <a-button
            type="link"
            size="small"
            class="nodrag nopan inline-flex h-auto items-center gap-1 p-0 text-[9.5px]"
            @mousedown.stop
            @click.stop="addKvRow('headerRows', headerRows)"
          >
            <template #icon><Plus :size="10" /></template>
            添加 Header
          </a-button>
        </div>

        <!-- Tab 3: Body -->
        <div v-else-if="activeTab === 'body'" class="shrink-0 space-y-1.5">
          <a-radio-group
            v-model:value="bodyType"
            size="small"
            button-style="solid"
            class="nodrag nopan flex w-full"
            @mousedown.stop
          >
            <a-radio-button
              v-for="bt in (['none', 'json', 'form', 'raw'] as BodyType[])"
              :key="bt"
              :value="bt"
              class="flex-1 text-center text-[9.5px]"
            >
              {{ bt }}
            </a-radio-button>
          </a-radio-group>

          <div v-if="bodyType === 'none'" class="py-2 text-center text-[9.5px] text-ui-500">
            该请求不发送 Body（GET / DELETE 默认）
          </div>

          <div v-else-if="bodyType === 'form'" class="space-y-1">
            <div v-for="(row, idx) in formRows" :key="idx" class="flex items-center gap-1">
              <a-checkbox
                class="nodrag nopan shrink-0"
                :checked="row.enabled"
                @mousedown.stop
                @change="(e: any) => patchKvRow('formRows', formRows, idx, { enabled: Boolean(e.target.checked) })"
              />
              <a-input
                :value="row.key"
                size="small"
                class="nodrag nopan mono min-w-0 flex-1 text-[10px]"
                placeholder="字段"
                :spellcheck="false"
                @mousedown.stop
                @update:value="(val: string) => patchKvRow('formRows', formRows, idx, { key: val })"
              />
              <a-input
                :value="row.value"
                size="small"
                class="nodrag nopan mono min-w-0 flex-1 text-[10px]"
                placeholder="值"
                :spellcheck="false"
                @mousedown.stop
                @update:value="(val: string) => patchKvRow('formRows', formRows, idx, { value: val })"
              />
              <a-button
                type="text"
                danger
                size="small"
                class="nodrag nopan flex size-5 shrink-0 items-center justify-center p-0"
                @mousedown.stop
                @click.stop="removeKvRow('formRows', formRows, idx)"
              >
                <template #icon><X :size="10" /></template>
              </a-button>
            </div>
            <a-button
              type="link"
              size="small"
              class="nodrag nopan inline-flex h-auto items-center gap-1 p-0 text-[9.5px]"
              @mousedown.stop
              @click.stop="addKvRow('formRows', formRows)"
            >
              <template #icon><Plus :size="10" /></template>
              添加 Form 字段
            </a-button>
          </div>

          <a-textarea
            v-else
            v-model:value="body"
            :rows="6"
            size="small"
            class="nodrag nopan mono min-h-[132px] w-full text-[10px] leading-[1.45]"
            :placeholder="
              bodyType === 'json'
                ? '{\n  &quot;input&quot;: &quot;{{item}}&quot;\n}'
                : '原始文本请求体（支持 {{item}}、{{body}}）'
            "
            :spellcheck="false"
            @mousedown.stop
            @wheel.stop
          />
        </div>

        <!-- Tab 4: 并发 & 提取 -->
        <div v-else class="shrink-0 space-y-1.5">
          <div class="grid grid-cols-[68px_minmax(0,1fr)_64px] gap-1.5">
            <div>
              <div class="mb-0.5 text-[9px] text-ui-500">并发数</div>
              <a-input-number
                size="small"
                :min="1"
                :max="20"
                :step="1"
                :value="concurrency"
                class="nodrag nopan mono w-full text-[10px]"
                @mousedown.stop
                @update:value="(val: any) => { concurrency = Number(val) }"
              />
            </div>
            <div>
              <div class="mb-0.5 text-[9px] text-ui-500">批量模式</div>
              <a-select
                v-model:value="batchMode"
                size="small"
                class="nodrag nopan w-full text-[10px]"
                @mousedown.stop
              >
                <a-select-option v-for="opt in BATCH_MODE_OPTIONS" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </a-select-option>
              </a-select>
            </div>
            <div>
              <div class="mb-0.5 text-[9px] text-ui-500">超时(秒)</div>
              <a-input-number
                size="small"
                :min="1"
                :max="600"
                :step="5"
                :value="timeoutSec"
                class="nodrag nopan mono w-full text-[10px]"
                @mousedown.stop
                @update:value="(val: any) => { timeoutSec = Number(val) }"
              />
            </div>
          </div>
          <a-input
            v-model:value="extractPath"
            size="small"
            class="nodrag nopan mono w-full text-[10px]"
            placeholder="可选：提取 JSON 字段路径（如 data.url）"
            :spellcheck="false"
            @mousedown.stop
          />
        </div>

        <!-- 复用拆出的通用 JSON 预览组件 -->
        <JsonPreviewPanel
          v-if="previewText"
          ref="previewPanelRef"
          :text="previewText"
          :visual-config="visualConfig"
          :fill-height="Boolean(data.height)"
          default-height-class="h-[260px]"
          @update:visual-config="visualConfig = $event"
        />
      </div>

    </template>
  </BaseNode>
</template>
