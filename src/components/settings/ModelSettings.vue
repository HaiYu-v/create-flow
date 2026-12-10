<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Eye,
  EyeOff,
  GripVertical,
  LoaderCircle,
  Plus,
  X,
} from '@lucide/vue'
import AcpSettings from './AcpSettings.vue'
import CliSettings from './CliSettings.vue'
import EmbeddingSettings from './EmbeddingSettings.vue'
import JevSettings from './JevSettings.vue'
import ModelPickerDialog from './ModelPickerDialog.vue'
import TtsSettings from './TtsSettings.vue'
import {
  CATALOG,
  catalogEntry,
  catalogModel,
  deriveKeyEnv,
  isValidProviderId,
  newProviderId,
} from '@/data/modelCatalog'
import { discoverModels, type DiscoveredModel } from '@/services/cloudApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { imageCapsOf, PROTOCOLS, REASONING_LEVELS, RETRY_CODES } from '@/types/model'
import type {
  ImageCapabilities,
  ModelEntry,
  ModelProvider,
  ModelProtocol,
  ReasoningEffort,
  RetryMode,
} from '@/types/model'

/**
 * 模型设置 —— 照 DSH 的 Models 页：
 * 提供商行 + 一次只展开一张编辑卡片；API 密钥只写（只回脱敏预览），
 * 自定义设置里放端点 / 协议 / 重试策略，模型选项里管目录、排序与发现。
 */
const models = useModelStore()
const credentials = useCredentialStore()
const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

type AddMode = 'catalog' | 'custom'
type ModelTabId = 'api' | 'embedding' | 'cli' | 'acp' | 'tts' | 'jev'

const activeTab = ref<ModelTabId>('api')

const apiProviders = computed(() =>
  models.providers.filter((provider) => provider.protocol !== 'local-cli' && provider.protocol !== 'acp'),
)
const onlineTextModelGroups = computed(() =>
  apiProviders.value
    .map((provider) => ({
      id: provider.id,
      name: provider.name,
      models: provider.models.filter((m) => !m.outImage),
    }))
    .filter((g) => g.models.length > 0),
)
const defaultModelValue = computed<string | undefined>({
  get: () => models.defaultTextModelId || undefined,
  set: (v) => models.setDefaultTextModel(v ?? ''),
})
const apiProtocols = PROTOCOLS.filter((protocol) => protocol.id !== 'local-cli' && protocol.id !== 'acp')

const editingId = ref<string | null>(null)
const adding = ref(false)
const mode = ref<AddMode>('catalog')
const catalogId = ref('')
const draft = ref<ModelProvider | null>(null)
const errors = ref<Record<string, string>>({})
const revealKey = ref(false)
const openCustom = ref(false)
const openModels = ref(true)
const openRetry = ref(false)
const openBackoff = ref(false)

/** 只写：新密钥只留在本地草稿，保存时一次性提交，回显只有脱敏预览。 */
const newKey = ref('')
const pendingDelete = ref(false)
const saving = ref(false)

const discovering = ref(false)
const pickerOpen = ref(false)
const discovered = ref<DiscoveredModel[]>([])
const dragIndex = ref<number | null>(null)

const catalogOptions = computed(() =>
  CATALOG.filter(
    (item) =>
      !models.providers.some((provider) => provider.id === item.id) || item.id === draft.value?.id,
  ),
)

const isCustom = computed(() => adding.value && mode.value === 'custom')

/** 目录里没有的 route 才是手工声明的，只有它显示「显示名称 / API 协议」。 */
const isHandDeclared = computed(() => {
  if (isCustom.value) return true
  return draft.value ? !catalogEntry(draft.value.id) : false
})

const currentPreview = computed(() =>
  draft.value?.apiKeyEnv ? credentials.previewOf(draft.value.apiKeyEnv) : '',
)

const keyHint = computed(() => {
  if (pendingDelete.value) {
    return `保存以清除已保存的 API key，并改用环境认证（${draft.value?.apiKeyEnv}）。`
  }
  if (newKey.value.trim()) {
    return currentPreview.value ? '保存以替换已保存的 API key。' : '保存以写入 API key。'
  }
  if (currentPreview.value) return `使用已保存的 API key（${currentPreview.value}）。`
  return `未配置密钥时使用环境认证（${draft.value?.apiKeyEnv || '—'}）。`
})

const retryPolicy = computed(() => draft.value?.retryPolicy)
const retryMode = computed<'' | RetryMode>(() => draft.value?.retryPolicy?.mode ?? '')

onMounted(() => {
  void credentials.refresh()
})

function blankEntry(): ModelEntry {
  return {
    id: '',
    name: '',
    contextWindow: '',
    maxTokens: '',
    input: { text: true, image: false },
    outImage: false,
    reasoningEfforts: null,
  }
}

function clone(provider: ModelProvider): ModelProvider {
  return {
    ...provider,
    cli: provider.cli ? { ...provider.cli } : undefined,
    retryPolicy: provider.retryPolicy
      ? { ...provider.retryPolicy, retryableCodes: [...(provider.retryPolicy.retryableCodes ?? [])] }
      : undefined,
    models: provider.models.map((model) => ({
      ...model,
      input: { ...model.input },
      imageCaps: model.imageCaps ? { ...model.imageCaps } : undefined,
      reasoningEfforts: model.reasoningEfforts?.map((effort) => ({ ...effort })) ?? null,
    })),
  }
}

const IMAGE_CAP_ITEMS: Array<{ key: keyof ImageCapabilities; label: string }> = [
  { key: 'clarity', label: '清晰度' },
  { key: 'aspectRatio', label: '比例' },
  { key: 'animated', label: '动图' },
  { key: 'transparent', label: '背景透明' },
]

function hasImageCap(model: ModelEntry, key: keyof ImageCapabilities): boolean {
  return imageCapsOf(model)[key]
}

function toggleImageCap(model: ModelEntry, key: keyof ImageCapabilities, checked: boolean) {
  const current = imageCapsOf(model)
  model.imageCaps = { ...current, [key]: checked }
}

function uniqueId(base: string): string {
  const root = isValidProviderId(base) ? base : `provider-${newProviderId().slice(9)}`
  if (models.idAvailable(root)) return root
  let index = 2
  while (!models.idAvailable(`${root}-${index}`)) index += 1
  return `${root}-${index}`
}

function resetToggles() {
  revealKey.value = false
  openCustom.value = false
  openModels.value = true
  openRetry.value = false
  openBackoff.value = false
  errors.value = {}
  newKey.value = ''
  pendingDelete.value = false
}

function openEdit(provider: ModelProvider) {
  adding.value = false
  editingId.value = provider.id
  draft.value = clone(provider)
  resetToggles()
}

function applyCatalog(id: string) {
  const preset = catalogEntry(id)
  if (!preset) return
  const route = uniqueId(preset.id)
  draft.value = {
    id: route,
    name: preset.name,
    protocol: preset.protocol,
    baseURL: preset.baseURL,
    apiKeyEnv: deriveKeyEnv(route),
    models: preset.models.map(catalogModel),
  }
  errors.value = {}
}

function startCustom() {
  const route = uniqueId(`custom-${Math.random().toString(36).slice(2, 6)}`)
  draft.value = {
    id: route,
    name: '',
    protocol: 'openai-completions',
    baseURL: '',
    apiKeyEnv: deriveKeyEnv(route),
    models: [blankEntry()],
  }
  openCustom.value = true
  openModels.value = true
  errors.value = {}
}

function openAdd() {
  adding.value = true
  editingId.value = null
  mode.value = 'catalog'
  resetToggles()
  catalogId.value = catalogOptions.value[0]?.id ?? ''
  if (catalogId.value) applyCatalog(catalogId.value)
  else {
    mode.value = 'custom'
    startCustom()
  }
}

function setMode(next: AddMode) {
  mode.value = next
  errors.value = {}
  if (next === 'catalog') {
    catalogId.value = catalogOptions.value[0]?.id ?? ''
    if (catalogId.value) applyCatalog(catalogId.value)
    else startCustom()
  } else {
    startCustom()
  }
}

function onCatalogChange() {
  if (catalogId.value) applyCatalog(catalogId.value)
}

function clearKey() {
  pendingDelete.value = true
  newKey.value = ''
}

function closeCard() {
  draft.value = null
  editingId.value = null
  adding.value = false
  errors.value = {}
  newKey.value = ''
  pendingDelete.value = false
  pickerOpen.value = false
}

function addModel() {
  draft.value?.models.push(blankEntry())
  openModels.value = true
}

function removeModel(index: number) {
  draft.value?.models.splice(index, 1)
}

function moveModel(from: number, to: number) {
  const list = draft.value?.models
  if (!list) return
  if (to < 0 || to >= list.length || from === to) return
  const [model] = list.splice(from, 1)
  list.splice(to, 0, model)
}

function onDragStart(event: DragEvent, index: number) {
  dragIndex.value = index
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(index))
  }
}

function onDragOver(event: DragEvent, index: number) {
  if (dragIndex.value === null) return
  event.preventDefault()
  if (dragIndex.value === index) return
  moveModel(dragIndex.value, index)
  dragIndex.value = index
}

/* ── 推理等级（只对手写路由开放） ─────────────────────── */

function toggleReasoning(model: ModelEntry) {
  model.reasoningEfforts = model.reasoningEfforts
    ? null
    : [
        { level: 'off', value: 'none' },
        { level: 'low', value: 'low' },
        { level: 'medium', value: 'medium' },
        { level: 'high', value: 'high' },
      ]
}

function addEffort(model: ModelEntry) {
  if (!model.reasoningEfforts) model.reasoningEfforts = []
  const used = new Set(model.reasoningEfforts.map((effort) => effort.level))
  const next = REASONING_LEVELS.find((level) => !used.has(level)) ?? 'high'
  model.reasoningEfforts.push({ level: next, value: next === 'off' ? 'none' : next })
}

function removeEffort(model: ModelEntry, index: number) {
  model.reasoningEfforts?.splice(index, 1)
}

function setEffortLevel(effort: ReasoningEffort, value: string) {
  effort.level = value
  if (value === 'off') effort.value = 'none'
  else if (!effort.value || effort.value === 'none') effort.value = value
}

/* ── 重试策略 ─────────────────────────────────────────── */

function ensureRetry() {
  if (!draft.value) return undefined
  if (!draft.value.retryPolicy) draft.value.retryPolicy = {}
  return draft.value.retryPolicy
}

function setRetryMode(value: string) {
  if (!draft.value) return
  if (!value) {
    draft.value.retryPolicy = undefined
    return
  }
  const policy = ensureRetry()
  if (!policy) return
  policy.mode = value as RetryMode
  if (policy.mode === 'normal' && (policy.retryableCodes ?? []).length === 0) {
    policy.retryableCodes = ['RATE_LIMIT', 'SERVER_ERROR', 'TIMEOUT']
  }
  if (policy.mode === 'always') policy.retryableCodes = []
}

function toggleCode(code: string) {
  const policy = ensureRetry()
  if (!policy) return
  const list = policy.retryableCodes ?? []
  if (list.includes(code) && list.length === 1) return
  policy.retryableCodes = list.includes(code)
    ? list.filter((item) => item !== code)
    : [...list, code]
}

function setNumber(
  key: 'maxRetries' | 'initialDelayMs' | 'maxDelayMs' | 'jitterRatio',
  raw: string,
) {
  const policy = ensureRetry()
  if (!policy) return
  if (raw.trim() === '') {
    delete policy[key]
    return
  }
  const value = Number(raw)
  if (!Number.isFinite(value)) return
  policy[key] = key === 'jitterRatio' ? value : Math.round(value)
}

/* ── 询问端点 ─────────────────────────────────────────── */

async function fetchModels() {
  if (!draft.value) return
  discovering.value = true
  errors.value = { ...errors.value, discover: '' }
  try {
    if (newKey.value.trim()) {
      const ref = draft.value.apiKeyEnv || deriveKeyEnv(draft.value.id)
      await credentials.save(ref, newKey.value.trim())
      draft.value.apiKeyEnv = ref
      newKey.value = ''
      pendingDelete.value = false
    }
    discovered.value = await discoverModels(settings.normalizedUrl, {
      baseURL: draft.value.baseURL,
      protocol: draft.value.protocol,
      apiKeyRef: draft.value.apiKeyEnv,
    })
    pickerOpen.value = true
  } catch (error) {
    errors.value = {
      ...errors.value,
      discover: error instanceof Error ? error.message : String(error),
    }
  } finally {
    discovering.value = false
  }
}

function applyDiscovered(ids: string[]) {
  const current = draft.value
  if (!current) return
  const byId = new Map(discovered.value.map((model) => [model.id, model]))
  const discoveredIds = new Set(byId.keys())
  // 目录里没出现的已配置模型保持不变；出现的按勾选增删
  const kept = current.models.filter(
    (model) => model.id.trim() !== '' && (!discoveredIds.has(model.id) || ids.includes(model.id)),
  )
  for (const id of ids) {
    if (kept.some((model) => model.id === id)) continue
    const found = byId.get(id)
    kept.push({
      id,
      name: found?.name ?? '',
      contextWindow: found?.contextWindow ? String(found.contextWindow) : '',
      maxTokens: found?.maxTokens ? String(found.maxTokens) : '',
      input: { text: true, image: found?.image === true },
      outImage: false,
      reasoningEfforts: null,
    })
  }
  current.models = kept
  pickerOpen.value = false
}

/* ── 校验 ─────────────────────────────────────────────── */

const CAPACITY = /^\d+$|^\d+[KM]$/i

function capacityInvalid(value: string) {
  return value.trim() !== '' && !CAPACITY.test(value.trim())
}

function validate(): boolean {
  const next: Record<string, string> = {}
  const current = draft.value
  if (!current) return false

  if (!current.name.trim()) next.name = '请输入显示名称。'
  if (current.protocol === 'local-cli') {
    if (!current.cli?.command?.trim()) {
      next.cliCommand = '请输入 CLI 命令或可执行文件路径。'
    }
    if (current.models.length === 0) {
      current.models = [
        {
          id: `cli:${current.cli?.tool || 'custom'}`,
          name: current.name.trim() || 'Local CLI',
          contextWindow: '',
          maxTokens: '',
          input: { text: true, image: false },
          outImage: false,
          reasoningEfforts: null,
        },
      ]
    } else if (current.models[0]) {
      current.models[0].name = current.name.trim() || current.models[0].id
      if (!current.models[0].id.trim()) {
        current.models[0].id = `cli:${current.id}`
      }
    }
    errors.value = next
    return Object.keys(next).length === 0
  }
  if (isCustom.value) {
    if (!isValidProviderId(current.id)) {
      next.id = '需以小写字母开头，之后可用小写字母、数字和短横线。'
    } else if (!models.idAvailable(current.id, editingId.value ?? undefined)) {
      next.id = '已有提供商使用了这个 ID。'
    }
    if (!/^https?:\/\/\S+$/i.test(current.baseURL.trim())) {
      next.baseURL = '请输入有效的 HTTP 或 HTTPS 地址。'
    }
    if (current.models.length === 0) next.models = '自定义模型 API 至少需要一个模型。'
    if (current.protocol === 'gemini' && !currentPreview.value && !newKey.value.trim()) {
      next.key = 'Gemini API 路由需要 API 密钥。'
    }
  }

  const seen = new Set<string>()
  for (const model of current.models) {
    const id = model.id.trim()
    if (!id) next[`model-${id}`] = '模型 ID 不能为空。'
    if (seen.has(id)) next[`dup-${id}`] = '模型 ID 不能重复。'
    seen.add(id)
    if (capacityInvalid(model.contextWindow)) next[`ctx-${id}`] = '容量需为数字，可加 K 或 M 后缀。'
    if (capacityInvalid(model.maxTokens)) next[`max-${id}`] = '容量需为数字，可加 K 或 M 后缀。'
    for (const effort of model.reasoningEfforts ?? []) {
      if (effort.level !== 'off' && !effort.value.trim()) {
        next[`effort-${id}`] = 'Off 以外的档位都需要填写 API 参数值，且参数值不能为空字符串。'
      }
    }
  }

  const policy = current.retryPolicy
  if (policy) {
    if (policy.maxRetries !== undefined && (!Number.isInteger(policy.maxRetries) || policy.maxRetries < 0)) {
      next.retry = '最大重试次数必须是非负整数。'
    }
    if (policy.initialDelayMs !== undefined && policy.initialDelayMs <= 0) {
      next.retry = '初始延迟必须大于 0。'
    }
    if (policy.maxDelayMs !== undefined && policy.maxDelayMs <= 0) {
      next.retry = '最大延迟必须大于 0。'
    }
    if (
      policy.initialDelayMs !== undefined &&
      policy.maxDelayMs !== undefined &&
      policy.initialDelayMs > policy.maxDelayMs
    ) {
      next.retry = '初始延迟不能大于最大延迟。'
    }
    if (policy.jitterRatio !== undefined && (policy.jitterRatio < 0 || policy.jitterRatio > 1)) {
      next.retry = '抖动比例必须在 0 到 1 之间。'
    }
    if (policy.mode === 'normal' && (policy.retryableCodes ?? []).length === 0) {
      next.retry = '仅临时错误模式至少要勾选一个错误码。'
    }
  }

  errors.value = next
  return Object.keys(next).length === 0
}

async function save() {
  if (!draft.value) return
  if (!validate()) return
  const current = draft.value
  saving.value = true
  try {
    if (newKey.value.trim()) {
      const ref = current.apiKeyEnv || deriveKeyEnv(current.id)
      current.apiKeyEnv = ref
      await credentials.save(ref, newKey.value.trim())
    } else if (pendingDelete.value && current.apiKeyEnv) {
      await credentials.remove(current.apiKeyEnv)
    }
    const name = current.name
    models.saveProvider(current)
    toast.push('success', `已保存 ${name}。`)
    closeCard()
  } catch (error) {
    errors.value = {
      ...errors.value,
      key: error instanceof Error ? error.message : String(error),
    }
  } finally {
    saving.value = false
  }
}

async function removeProvider(provider: ModelProvider) {
  const hasKey = Boolean(credentials.previewOf(provider.apiKeyEnv))
  const ok = await confirm.ask({
    title: `删除 ${provider.name}？`,
    message: hasKey
      ? `删除 ${provider.name} 会移除其配置和存储的 API 密钥。`
      : `删除 ${provider.name} 会移除其配置；其使用的凭证（如有）由其他位置管理，将会保留。`,
    confirmLabel: `删除 ${provider.name}`,
  })
  if (!ok) return
  if (hasKey) await credentials.remove(provider.apiKeyEnv).catch(() => undefined)
  models.removeProvider(provider.id)
  if (editingId.value === provider.id) closeCard()
  toast.push('info', `已删除 ${provider.name}`)
}

function setProtocol(value: string) {
  if (draft.value) draft.value.protocol = value as ModelProtocol
}
</script>

<template>
  <div>
    <!-- 模型配置多 Tab 页 -->
    <a-tabs v-model:activeKey="activeTab" size="small">
      <!-- Tab 1：在线 API 模型 -->
      <a-tab-pane key="api" tab="在线模型">
        <!-- 默认模型选择栏（所有新建智能体自动使用） -->
        <div class="mb-3 flex items-center justify-between gap-3 rounded-lg bg-[var(--overlay-faint)] px-3 py-2">
          <div class="min-w-0">
            <div class="text-[12px] font-medium text-ui-100">默认模型</div>
            <div class="text-[10.5px] text-ui-500">新建智能体与 ReAct 节点时自动选用</div>
          </div>
          <a-select
            v-model:value="defaultModelValue"
            size="small"
            allow-clear
            show-search
            placeholder="自动使用首个可用模型"
            class="w-[240px] shrink-0"
          >
            <a-select-opt-group
              v-for="group in onlineTextModelGroups"
              :key="group.id"
              :label="group.name"
            >
              <a-select-option
                v-for="m in group.models"
                :key="m.id"
                :value="m.id"
                :label="m.name || m.id"
              >
                {{ m.name || m.id }}
              </a-select-option>
            </a-select-opt-group>
          </a-select>
        </div>

        <p class="pb-3 text-[11px] leading-[18px] text-ui-500">填入各提供商的 API 密钥即可使用其模型。</p>

    <div class="border-t border-line">
      <template v-for="provider in apiProviders" :key="provider.id">
        <div class="flex h-11 items-center gap-3 border-b border-line px-1">
          <span class="min-w-0 truncate text-[12.5px] text-ui-100">{{ provider.name }}</span>
          <span class="mono shrink-0 text-[10px] text-ui-600">{{ provider.id }}</span>
          <span
            class="size-1.5 shrink-0 rounded-full"
            :class="credentials.previewOf(provider.apiKeyEnv) ? 'bg-success' : 'bg-danger'"
            :title="credentials.previewOf(provider.apiKeyEnv) ? 'API 密钥已配置' : 'API 密钥缺失'"
            role="img"
            :aria-label="credentials.previewOf(provider.apiKeyEnv) ? 'API 密钥已配置' : 'API 密钥缺失'"
          />
          <div class="ml-auto flex shrink-0 items-center gap-3">
            <button
              class="text-[11px] text-ui-300 transition hover:text-ui-100"
              :aria-label="`编辑 ${provider.name}`"
              @click="openEdit(provider)"
            >
              编辑
            </button>
            <button
              class="text-[11px] text-ui-500 transition hover:text-danger"
              :aria-label="`删除 ${provider.name}`"
              @click="removeProvider(provider)"
            >
              删除
            </button>
          </div>
        </div>

        <div
          v-if="editingId === provider.id && draft && !adding"
          class="border-b border-line bg-[var(--overlay-faint)] px-1 pb-4 pt-3"
        >
          <div class="flex items-center justify-between pb-2.5">
            <h3 class="text-[12.5px] font-medium text-ui-100">{{ draft.name }}</h3>
            <button
              class="grid size-6 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              aria-label="关闭"
              @click="closeCard"
            >
              <X :size="13" />
            </button>
          </div>

          <label class="label-cap mb-1 block">API 密钥</label>
          <div class="relative">
            <input
              v-model="newKey"
              :type="revealKey ? 'text' : 'password'"
              class="field mono h-8 w-full pr-9 text-[11px]"
              :placeholder="currentPreview || '输入 API 密钥'"
              autocomplete="new-password"
              spellcheck="false"
              @input="pendingDelete = false"
            />
            <button
              class="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              :title="revealKey ? '隐藏密钥' : '显示密钥'"
              :aria-label="revealKey ? '隐藏密钥' : '显示密钥'"
              @click="revealKey = !revealKey"
            >
              <EyeOff v-if="revealKey" :size="12" />
              <Eye v-else :size="12" />
            </button>
          </div>
          <div class="mt-1 flex items-start gap-2">
            <p class="flex-1 text-[10px] leading-relaxed text-ui-600">{{ keyHint }}</p>
            <button
              v-if="currentPreview && !pendingDelete"
              class="shrink-0 text-[10px] text-ui-500 transition hover:text-danger"
              @click="clearKey"
            >
              清除已保存密钥
            </button>
          </div>
          <p v-if="errors.key" class="mt-1 text-[10px] text-danger">{{ errors.key }}</p>

          <!-- 自定义设置 -->
          <div class="mt-3 rounded-lg border border-line">
            <button
              class="flex h-8 w-full items-center gap-2 px-2.5 text-left"
              @click="openCustom = !openCustom"
            >
              <ChevronDown
                :size="11"
                class="shrink-0 text-ui-500 transition-transform"
                :class="openCustom ? '' : '-rotate-90'"
              />
              <span class="text-[11.5px] text-ui-200">自定义设置</span>
            </button>

            <div v-if="openCustom" class="space-y-2.5 border-t border-line px-2.5 py-2.5">
              <label class="block">
                <span class="label-cap mb-1 block normal-case">API 地址</span>
                <input
                  v-model="draft.baseURL"
                  class="field mono h-7 w-full text-[10.5px]"
                  placeholder="https://gateway.example/v1"
                  spellcheck="false"
                />
                <span v-if="errors.baseURL" class="mt-1 block text-[10px] text-danger">
                  {{ errors.baseURL }}
                </span>
              </label>
              <label v-if="isHandDeclared" class="block">
                <span class="label-cap mb-1 block normal-case">显示名称</span>
                <input v-model="draft.name" class="field h-7 w-full text-[10.5px]" spellcheck="false" />
                <span v-if="errors.name" class="mt-1 block text-[10px] text-danger">{{ errors.name }}</span>
              </label>
              <label v-if="isHandDeclared" class="block">
                <span class="label-cap mb-1 block normal-case">API 协议</span>
                <select
                  :value="draft.protocol"
                  class="field h-7 w-full text-[10.5px]"
                  @change="setProtocol(($event.target as HTMLSelectElement).value)"
                >
                  <option v-for="protocol in apiProtocols" :key="protocol.id" :value="protocol.id">
                    {{ protocol.label }}
                  </option>
                </select>
              </label>
              <label v-if="isCustom" class="block">
                <span class="label-cap mb-1 block normal-case">Provider ID</span>
                <input
                  v-model="draft.id"
                  class="field mono h-7 w-full text-[10.5px]"
                  placeholder="my-gateway"
                  spellcheck="false"
                />
                <span class="mt-1 block text-[10px] leading-relaxed text-ui-600">
                  以小写字母开头的标识，在请求中唯一标识该提供商，并用于派生凭据名。
                </span>
                <span v-if="errors.id" class="mt-1 block text-[10px] text-danger">{{ errors.id }}</span>
              </label>

              <!-- 重试策略 -->
              <div class="rounded-lg border border-line">
                <button
                  class="flex h-8 w-full items-center gap-2 px-2.5 text-left"
                  @click="openRetry = !openRetry"
                >
                  <ChevronDown
                    :size="11"
                    class="shrink-0 text-ui-500 transition-transform"
                    :class="openRetry ? '' : '-rotate-90'"
                  />
                  <span class="text-[11.5px] text-ui-200">重试策略</span>
                  <span class="text-[9.5px] text-ui-600">
                    {{
                      retryPolicy?.mode === 'always'
                        ? '所有错误'
                        : retryPolicy?.mode === 'normal'
                          ? '仅临时错误'
                          : '默认'
                    }}
                  </span>
                </button>

                <div v-if="openRetry" class="space-y-2.5 border-t border-line px-2.5 py-2.5">
                  <label class="block">
                    <span class="label-cap mb-1 block normal-case">模式</span>
                    <select
                      :value="retryMode"
                      class="field h-7 w-full text-[10.5px]"
                      @change="setRetryMode(($event.target as HTMLSelectElement).value)"
                    >
                      <option value="">默认（仅临时错误）</option>
                      <option value="normal">仅临时错误</option>
                      <option value="always">所有错误</option>
                    </select>
                  </label>

                  <label class="block">
                    <span class="label-cap mb-1 block normal-case">最大重试次数</span>
                    <input
                      class="field mono h-7 w-full text-[10.5px]"
                      type="number"
                      min="0"
                      :value="retryPolicy?.maxRetries ?? ''"
                      placeholder="继承默认值"
                      @change="setNumber('maxRetries', ($event.target as HTMLInputElement).value)"
                    />
                  </label>

                  <div v-if="retryPolicy?.mode === 'normal'" class="space-y-1">
                    <span class="label-cap block">错误码</span>
                    <div class="grid grid-cols-2 gap-x-3 gap-y-1">
                      <label
                        v-for="code in RETRY_CODES"
                        :key="code.id"
                        class="flex items-center gap-1.5 text-[10.5px] text-ui-300"
                      >
                        <input
                          type="checkbox"
                          class="size-3 accent-[var(--color-accent)]"
                          :checked="(retryPolicy?.retryableCodes ?? []).includes(code.id)"
                          @change="toggleCode(code.id)"
                        />
                        {{ code.label }}
                      </label>
                    </div>
                  </div>

                  <div class="rounded-md border border-line">
                    <button
                      class="flex h-7 w-full items-center gap-2 px-2 text-left"
                      @click="openBackoff = !openBackoff"
                    >
                      <ChevronDown
                        :size="10"
                        class="shrink-0 text-ui-500 transition-transform"
                        :class="openBackoff ? '' : '-rotate-90'"
                      />
                      <span class="text-[10.5px] text-ui-300">退避</span>
                    </button>
                    <div v-if="openBackoff" class="grid grid-cols-3 gap-1.5 border-t border-line px-2 py-2">
                      <label class="block">
                        <span class="label-cap mb-1 block normal-case">初始延迟</span>
                        <input
                          class="field mono h-7 w-full text-[10.5px]"
                          type="number"
                          min="1"
                          placeholder="继承"
                          :value="retryPolicy?.initialDelayMs ?? ''"
                          @change="setNumber('initialDelayMs', ($event.target as HTMLInputElement).value)"
                        />
                      </label>
                      <label class="block">
                        <span class="label-cap mb-1 block normal-case">最大延迟</span>
                        <input
                          class="field mono h-7 w-full text-[10.5px]"
                          type="number"
                          min="1"
                          placeholder="继承"
                          :value="retryPolicy?.maxDelayMs ?? ''"
                          @change="setNumber('maxDelayMs', ($event.target as HTMLInputElement).value)"
                        />
                      </label>
                      <label class="block">
                        <span class="label-cap mb-1 block normal-case">抖动比例</span>
                        <input
                          class="field mono h-7 w-full text-[10.5px]"
                          type="number"
                          min="0"
                          max="1"
                          step="0.05"
                          placeholder="继承"
                          :value="retryPolicy?.jitterRatio ?? ''"
                          @change="setNumber('jitterRatio', ($event.target as HTMLInputElement).value)"
                        />
                      </label>
                    </div>
                  </div>

                  <p v-if="errors.retry" class="text-[10px] text-danger">{{ errors.retry }}</p>
                </div>
              </div>
            </div>
          </div>

          <!-- 模型选项 -->
          <div class="mt-2 rounded-lg border border-line">
            <button
              class="flex h-8 w-full items-center gap-2 px-2.5 text-left"
              @click="openModels = !openModels"
            >
              <ChevronDown
                :size="11"
                class="shrink-0 text-ui-500 transition-transform"
                :class="openModels ? '' : '-rotate-90'"
              />
              <span class="text-[11.5px] text-ui-200">模型选项</span>
              <span class="mono text-[9.5px] text-ui-600">{{ draft.models.length }}</span>
            </button>

            <div v-if="openModels" class="space-y-2 border-t border-line px-2.5 py-2.5">
              <div
                v-for="(model, index) in draft.models"
                :key="index"
                class="rounded-lg border border-line bg-ui-950/40 p-2.5"
                draggable="true"
                @dragstart="onDragStart($event, index)"
                @dragover="onDragOver($event, index)"
                @dragend="dragIndex = null"
              >
                <div class="grid grid-cols-2 gap-1.5">
                  <div class="flex items-end gap-1.5">
                    <span
                      class="mb-1 grid size-7 shrink-0 cursor-grab place-items-center text-ui-600 hover:text-ui-300"
                      title="拖动调整顺序"
                    >
                      <GripVertical :size="12" />
                    </span>
                    <label class="block min-w-0 flex-1">
                      <span class="label-cap mb-1 block normal-case">模型 ID</span>
                      <input
                        v-model="model.id"
                        class="field mono h-7 w-full text-[10.5px]"
                        spellcheck="false"
                      />
                    </label>
                  </div>
                  <div class="flex items-end gap-1.5">
                    <label class="block min-w-0 flex-1">
                      <span class="label-cap mb-1 block normal-case">显示名称</span>
                      <input
                        v-model="model.name"
                        class="field h-7 w-full text-[10.5px]"
                        placeholder="留空时使用模型 ID"
                        spellcheck="false"
                      />
                    </label>
                    <div class="mb-0.5 flex shrink-0 flex-col">
                      <button
                        class="grid size-3.5 place-items-center rounded text-ui-600 transition hover:text-ui-100 disabled:opacity-30"
                        :disabled="index === 0"
                        aria-label="上移模型"
                        @click="moveModel(index, index - 1)"
                      >
                        <ArrowUp :size="9" />
                      </button>
                      <button
                        class="grid size-3.5 place-items-center rounded text-ui-600 transition hover:text-ui-100 disabled:opacity-30"
                        :disabled="index === draft.models.length - 1"
                        aria-label="下移模型"
                        @click="moveModel(index, index + 1)"
                      >
                        <ArrowDown :size="9" />
                      </button>
                    </div>
                    <button
                      class="mb-0.5 grid size-7 shrink-0 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-danger"
                      aria-label="删除模型"
                      @click="removeModel(index)"
                    >
                      <X :size="11" />
                    </button>
                  </div>
                </div>

                <div class="mt-1.5 grid grid-cols-2 gap-1.5">
                  <label class="block">
                    <span class="label-cap mb-1 block normal-case">上下文窗口</span>
                    <input
                      v-model="model.contextWindow"
                      class="field mono h-7 w-full text-[10.5px]"
                      placeholder="使用提供商默认值"
                      spellcheck="false"
                    />
                  </label>
                  <label class="block">
                    <span class="label-cap mb-1 block normal-case">最大输出 token 数</span>
                    <input
                      v-model="model.maxTokens"
                      class="field mono h-7 w-full text-[10.5px]"
                      placeholder="使用提供商默认值"
                      spellcheck="false"
                    />
                  </label>
                </div>

                <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <div class="flex items-center gap-2">
                    <span class="label-cap">输入类型</span>
                    <label class="flex items-center gap-1 text-[10.5px] text-ui-300">
                      <input
                        v-model="model.input.text"
                        type="checkbox"
                        class="size-3 accent-[var(--color-accent)]"
                      />
                      文本
                    </label>
                    <label class="flex items-center gap-1 text-[10.5px] text-ui-300">
                      <input
                        v-model="model.input.image"
                        type="checkbox"
                        class="size-3 accent-[var(--color-accent)]"
                      />
                      图片
                    </label>
                  </div>
                  <div class="flex items-center gap-2">
                    <span class="label-cap">输出</span>
                    <label class="flex items-center gap-1 text-[10.5px] text-ui-300">
                      <input
                        :checked="!model.outImage"
                        type="checkbox"
                        class="size-3 accent-[var(--color-accent)]"
                        @change="model.outImage = false"
                      />
                      文本
                    </label>
                    <label class="flex items-center gap-1 text-[10.5px] text-ui-300">
                      <input
                        v-model="model.outImage"
                        type="checkbox"
                        class="size-3 accent-[var(--color-accent)]"
                      />
                      图片
                    </label>
                  </div>
                </div>

                <div v-if="model.outImage" class="mt-2 flex flex-wrap items-center gap-3">
                  <span class="label-cap">生图支持</span>
                  <label
                    v-for="cap in IMAGE_CAP_ITEMS"
                    :key="cap.key"
                    class="flex items-center gap-1 text-[10.5px] text-ui-300"
                  >
                    <input
                      :checked="hasImageCap(model, cap.key)"
                      type="checkbox"
                      class="size-3 accent-[var(--color-accent)]"
                      @change="toggleImageCap(model, cap.key, ($event.target as HTMLInputElement).checked)"
                    />
                    {{ cap.label }}
                  </label>
                </div>

                <div v-if="isCustom" class="mt-2 border-t border-line pt-2">
                  <div class="flex items-center gap-2">
                    <span class="label-cap">推理等级</span>
                    <button
                      class="relative h-[16px] w-[28px] rounded-full transition-colors"
                      :class="model.reasoningEfforts ? 'bg-accent' : 'bg-ui-700'"
                      role="switch"
                      :aria-checked="Boolean(model.reasoningEfforts)"
                      @click="toggleReasoning(model)"
                    >
                      <span
                        class="absolute top-[2px] size-3 rounded-full bg-white transition-[left]"
                        :class="model.reasoningEfforts ? 'left-[14px]' : 'left-[2px]'"
                      />
                    </button>
                    <span class="text-[10px] text-ui-600">档位 → API 参数值</span>
                  </div>

                  <div v-if="model.reasoningEfforts" class="mt-1.5 space-y-1">
                    <div
                      v-for="(effort, effortIndex) in model.reasoningEfforts"
                      :key="effortIndex"
                      class="flex items-center gap-1.5"
                    >
                      <select
                        :value="effort.level"
                        class="field h-6 w-[86px] shrink-0 text-[10px]"
                        @change="setEffortLevel(effort, ($event.target as HTMLSelectElement).value)"
                      >
                        <option v-for="level in REASONING_LEVELS" :key="level" :value="level">
                          {{ level }}
                        </option>
                      </select>
                      <input
                        v-model="effort.value"
                        class="field mono h-6 min-w-0 flex-1 text-[10px]"
                        :placeholder="effort.level === 'off' ? '关闭思考' : effort.level"
                        :disabled="effort.level === 'off'"
                        spellcheck="false"
                      />
                      <button
                        class="grid size-6 shrink-0 place-items-center rounded text-ui-500 transition hover:text-danger"
                        aria-label="删除档位"
                        @click="removeEffort(model, effortIndex)"
                      >
                        <X :size="10" />
                      </button>
                    </div>
                    <button
                      class="text-[10px] text-ui-400 transition hover:text-ui-100"
                      @click="addEffort(model)"
                    >
                      + 添加档位
                    </button>
                  </div>
                  <p v-if="errors[`effort-${model.id}`]" class="mt-1 text-[10px] text-danger">
                    {{ errors[`effort-${model.id}`] }}
                  </p>
                </div>

                <p
                  v-if="
                    errors[`model-${model.id}`] ||
                    errors[`dup-${model.id}`] ||
                    errors[`ctx-${model.id}`] ||
                    errors[`max-${model.id}`]
                  "
                  class="mt-1.5 text-[10px] text-danger"
                >
                  {{
                    errors[`model-${model.id}`] ||
                    errors[`dup-${model.id}`] ||
                    errors[`ctx-${model.id}`] ||
                    errors[`max-${model.id}`]
                  }}
                </p>
              </div>

              <div class="flex items-center justify-between">
                <div class="flex items-center gap-3">
                  <button class="text-[10.5px] text-ui-400 transition hover:text-ui-100" @click="addModel">
                    + 添加模型
                  </button>
                  <button
                    class="flex items-center gap-1 text-[10.5px] text-ui-400 transition hover:text-ui-100 disabled:opacity-50"
                    :disabled="discovering"
                    @click="fetchModels"
                  >
                    <LoaderCircle v-if="discovering" :size="10" class="animate-spin-slow" />
                    {{ discovering ? '正在询问提供商…' : '获取可用模型' }}
                  </button>
                </div>
                <span class="text-[10px] text-ui-600">{{ draft.models.length }} 个模型</span>
              </div>
              <p v-if="errors.discover" class="text-[10px] text-danger">{{ errors.discover }}</p>
              <p v-if="errors.models" class="text-[10px] text-danger">{{ errors.models }}</p>
            </div>
          </div>

          <div class="flex justify-end gap-2 pt-3">
            <button class="text-[11px] text-ui-400 transition hover:text-ui-100" @click="closeCard">
              取消
            </button>
            <button class="btn btn-primary h-7 px-3 text-[11px]" :disabled="saving" @click="save">
              {{ saving ? '保存中…' : '保存' }}
            </button>
          </div>
        </div>
      </template>
    </div>

    <!-- 添加提供商 -->
    <div v-if="!adding" class="pt-3">
      <button class="btn h-7 px-2.5 text-[11px]" @click="openAdd">
        <Plus :size="11" />
        添加模型提供商
      </button>
    </div>

    <div v-else-if="draft" class="mt-3 rounded-xl border border-line bg-ui-900/40 px-3 py-3">
      <div class="flex items-center justify-between pb-2">
        <h3 class="text-[12.5px] font-medium text-ui-100">添加模型提供商</h3>
        <button
          class="grid size-6 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          aria-label="关闭"
          @click="closeCard"
        >
          <X :size="13" />
        </button>
      </div>

      <span class="label-cap mb-1 block">添加方式</span>
      <div class="grid grid-cols-2 gap-0.5 rounded-lg bg-ui-950 p-0.5">
        <button
          class="h-7 rounded-md text-[11px] font-medium transition"
          :class="mode === 'catalog' ? 'bg-ui-750 text-ui-100' : 'text-ui-400 hover:text-ui-200'"
          @click="setMode('catalog')"
        >
          第三方提供商
        </button>
        <button
          class="h-7 rounded-md text-[11px] font-medium transition"
          :class="mode === 'custom' ? 'bg-ui-750 text-ui-100' : 'text-ui-400 hover:text-ui-200'"
          @click="setMode('custom')"
        >
          自定义 API
        </button>
      </div>
      <p class="mt-1.5 text-[10px] leading-relaxed text-ui-600">
        {{
          mode === 'catalog'
            ? '从内置目录中选择 OpenAI、Anthropic、Kimi 等提供商，填入其 API 密钥即可使用。'
            : '连接中转站、自部署服务或其他兼容 OpenAI / Anthropic / Gemini 协议的接口，需填写 API 地址、协议和模型。'
        }}
      </p>

      <label v-if="mode === 'catalog'" class="mt-2.5 block">
        <span class="label-cap mb-1 block">提供商</span>
        <select v-model="catalogId" class="field h-7 w-full text-[10.5px]" @change="onCatalogChange">
          <option v-if="catalogOptions.length === 0" value="">目录中的提供商都已添加。</option>
          <option v-for="item in catalogOptions" :key="item.id" :value="item.id">
            {{ item.name }}
          </option>
        </select>
      </label>

      <label class="mt-2.5 block">
        <span class="label-cap mb-1 block">API 密钥</span>
        <div class="relative">
          <input
            v-model="newKey"
            :type="revealKey ? 'text' : 'password'"
            class="field mono h-7 w-full pr-9 text-[10.5px]"
            placeholder="输入 API 密钥"
            autocomplete="new-password"
            spellcheck="false"
          />
          <button
            class="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            :title="revealKey ? '隐藏密钥' : '显示密钥'"
            @click="revealKey = !revealKey"
          >
            <EyeOff v-if="revealKey" :size="12" />
            <Eye v-else :size="12" />
          </button>
        </div>
        <span class="mt-1 block text-[10px] text-ui-600">
          密钥只写一次：保存后只显示脱敏预览。
        </span>
        <span v-if="errors.key" class="mt-1 block text-[10px] text-danger">{{ errors.key }}</span>
      </label>

      <div class="mt-2 rounded-lg border border-line">
        <button
          class="flex h-8 w-full items-center gap-2 px-2.5 text-left"
          @click="openCustom = !openCustom"
        >
          <ChevronDown
            :size="11"
            class="shrink-0 text-ui-500 transition-transform"
            :class="openCustom ? '' : '-rotate-90'"
          />
          <span class="text-[11.5px] text-ui-200">自定义设置</span>
        </button>
        <div v-if="openCustom" class="space-y-2.5 border-t border-line px-2.5 py-2.5">
          <label class="block">
            <span class="label-cap mb-1 block normal-case">API 地址</span>
            <input
              v-model="draft.baseURL"
              class="field mono h-7 w-full text-[10.5px]"
              placeholder="https://gateway.example/v1"
              spellcheck="false"
            />
            <span v-if="errors.baseURL" class="mt-1 block text-[10px] text-danger">
              {{ errors.baseURL }}
            </span>
          </label>
          <label v-if="isHandDeclared" class="block">
            <span class="label-cap mb-1 block normal-case">显示名称</span>
            <input v-model="draft.name" class="field h-7 w-full text-[10.5px]" spellcheck="false" />
            <span v-if="errors.name" class="mt-1 block text-[10px] text-danger">{{ errors.name }}</span>
          </label>
          <label v-if="isHandDeclared" class="block">
            <span class="label-cap mb-1 block normal-case">API 协议</span>
            <select
              :value="draft.protocol"
              class="field h-7 w-full text-[10.5px]"
              @change="setProtocol(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="protocol in apiProtocols" :key="protocol.id" :value="protocol.id">
                {{ protocol.label }}
              </option>
            </select>
          </label>
          <label v-if="mode === 'custom'" class="block">
            <span class="label-cap mb-1 block normal-case">Provider ID</span>
            <input
              v-model="draft.id"
              class="field mono h-7 w-full text-[10.5px]"
              placeholder="my-gateway"
              spellcheck="false"
            />
            <span v-if="errors.id" class="mt-1 block text-[10px] text-danger">{{ errors.id }}</span>
          </label>
        </div>
      </div>

      <div class="mt-2 rounded-lg border border-line">
        <button
          class="flex h-8 w-full items-center gap-2 px-2.5 text-left"
          @click="openModels = !openModels"
        >
          <ChevronDown
            :size="11"
            class="shrink-0 text-ui-500 transition-transform"
            :class="openModels ? '' : '-rotate-90'"
          />
          <span class="text-[11.5px] text-ui-200">模型选项</span>
          <span class="mono text-[9.5px] text-ui-600">{{ draft.models.length }}</span>
        </button>
        <div v-if="openModels" class="space-y-2 border-t border-line px-2.5 py-2.5">
          <div
            v-for="(model, index) in draft.models"
            :key="index"
            class="rounded-lg border border-line bg-ui-950/40 p-2.5"
          >
            <div class="grid grid-cols-2 gap-1.5">
              <label class="block">
                <span class="label-cap mb-1 block normal-case">模型 ID</span>
                <input v-model="model.id" class="field mono h-7 w-full text-[10.5px]" spellcheck="false" />
              </label>
              <div class="flex items-end gap-1.5">
                <label class="block min-w-0 flex-1">
                  <span class="label-cap mb-1 block normal-case">显示名称</span>
                  <input
                    v-model="model.name"
                    class="field h-7 w-full text-[10.5px]"
                    placeholder="留空时使用模型 ID"
                    spellcheck="false"
                  />
                </label>
                <button
                  class="mb-0.5 grid size-7 shrink-0 place-items-center rounded text-ui-500 transition hover:text-danger"
                  aria-label="删除模型"
                  @click="removeModel(index)"
                >
                  <X :size="11" />
                </button>
              </div>
            </div>
            <div class="mt-1.5 grid grid-cols-2 gap-1.5">
              <label class="block">
                <span class="label-cap mb-1 block normal-case">上下文窗口</span>
                <input
                  v-model="model.contextWindow"
                  class="field mono h-7 w-full text-[10.5px]"
                  placeholder="使用提供商默认值"
                  spellcheck="false"
                />
              </label>
              <label class="block">
                <span class="label-cap mb-1 block normal-case">最大输出 token 数</span>
                <input
                  v-model="model.maxTokens"
                  class="field mono h-7 w-full text-[10.5px]"
                  placeholder="使用提供商默认值"
                  spellcheck="false"
                />
              </label>
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <div class="flex items-center gap-2">
                <span class="label-cap">输入类型</span>
                <label class="flex items-center gap-1 text-[10.5px] text-ui-300">
                  <input
                    v-model="model.input.text"
                    type="checkbox"
                    class="size-3 accent-[var(--color-accent)]"
                  />
                  文本
                </label>
                <label class="flex items-center gap-1 text-[10.5px] text-ui-300">
                  <input
                    v-model="model.input.image"
                    type="checkbox"
                    class="size-3 accent-[var(--color-accent)]"
                  />
                  图片
                </label>
              </div>
              <div class="flex items-center gap-2">
                <span class="label-cap">输出</span>
                <label class="flex items-center gap-1 text-[10.5px] text-ui-300">
                  <input
                    :checked="!model.outImage"
                    type="checkbox"
                    class="size-3 accent-[var(--color-accent)]"
                    @change="model.outImage = false"
                  />
                  文本
                </label>
                <label class="flex items-center gap-1 text-[10.5px] text-ui-300">
                  <input
                    v-model="model.outImage"
                    type="checkbox"
                    class="size-3 accent-[var(--color-accent)]"
                  />
                  图片
                </label>
              </div>
            </div>
            <div v-if="model.outImage" class="mt-2 flex flex-wrap items-center gap-3">
              <span class="label-cap">生图支持</span>
              <label
                v-for="cap in IMAGE_CAP_ITEMS"
                :key="cap.key"
                class="flex items-center gap-1 text-[10.5px] text-ui-300"
              >
                <input
                  :checked="hasImageCap(model, cap.key)"
                  type="checkbox"
                  class="size-3 accent-[var(--color-accent)]"
                  @change="toggleImageCap(model, cap.key, ($event.target as HTMLInputElement).checked)"
                />
                {{ cap.label }}
              </label>
            </div>
          </div>
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <button class="text-[10.5px] text-ui-400 transition hover:text-ui-100" @click="addModel">
                + 添加模型
              </button>
              <button
                class="flex items-center gap-1 text-[10.5px] text-ui-400 transition hover:text-ui-100 disabled:opacity-50"
                :disabled="discovering"
                @click="fetchModels"
              >
                <LoaderCircle v-if="discovering" :size="10" class="animate-spin-slow" />
                {{ discovering ? '正在询问提供商…' : '获取可用模型' }}
              </button>
            </div>
            <span class="text-[10px] text-ui-600">{{ draft.models.length }} 个模型</span>
          </div>
          <p v-if="errors.discover" class="text-[10px] text-danger">{{ errors.discover }}</p>
          <p v-if="errors.models" class="text-[10px] text-danger">{{ errors.models }}</p>
        </div>
      </div>

      <div class="flex justify-end gap-2 pt-3">
        <button class="text-[11px] text-ui-400 transition hover:text-ui-100" @click="closeCard">
          取消
        </button>
        <button class="btn btn-primary h-7 px-3 text-[11px]" :disabled="saving" @click="save">
          {{ saving ? '创建中…' : mode === 'custom' ? '创建提供商' : '保存' }}
        </button>
      </div>
    </div>
      </a-tab-pane>

      <!-- Tab 2：向量模型（Embeddings） -->
      <a-tab-pane key="embedding" tab="向量模型">
        <EmbeddingSettings />
      </a-tab-pane>

      <!-- Tab 3：本地 CLI -->
      <a-tab-pane key="cli" tab="本地 CLI">
        <CliSettings />
      </a-tab-pane>

      <!-- Tab 4：ACP -->
      <a-tab-pane key="acp" tab="ACP">
        <AcpSettings />
      </a-tab-pane>

      <!-- Tab 5：语音 TTS -->
      <a-tab-pane key="tts" tab="语音 TTS">
        <TtsSettings />
      </a-tab-pane>

      <!-- Tab 6：Jev 判断 -->
      <a-tab-pane key="jev" tab="Jev 判断">
        <JevSettings />
      </a-tab-pane>
    </a-tabs>

    <ModelPickerDialog
      :open="pickerOpen"
      :models="discovered"
      :configured="draft?.models.map((model) => model.id) ?? []"
      @close="pickerOpen = false"
      @apply="applyDiscovered"
    />
  </div>
</template>
