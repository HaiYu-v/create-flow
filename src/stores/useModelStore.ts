import { invoke } from '@tauri-apps/api/core'
import { nativeStorage } from '@/services/projectRepository'
import { useToastStore } from '@/stores/useToastStore'
import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import {
  createDefaultProviders,
  deriveKeyEnv,
  isValidProviderId,
  newProviderId,
} from '@/data/modelCatalog'
import { kindOf } from '@/types/model'
import type { ModelEntry, ModelKind, ModelProvider } from '@/types/model'
import { fetchModelThinkingLevels, type ModelThinkingCapability } from '@/services/modelApi'

const LOCAL_REASONING_RE =
  /(deepseek[-_./]?(?:v4|r1|reasoner)|glm[-_.]?5|kimi[-_.]?k2|minimax[-_.]?m2|mimo[-_.]?v2|qwen3|qwq|o[134](?:[-_.]|$)|gpt[-_.]?5|claude[-_.]?(?:3[-_.]?7|sonnet[-_.]?4|opus[-_.]?4|haiku[-_.]?4)|gemini[-_.]?(?:2\.5|3|4))/i
const LOCAL_XHIGH_RE =
  /(opus[-_.]?4[-_.]?6|sonnet[-_.]?4[-_.]?6|gpt[-_.]?5\.[2-9]|gpt[-_.]?5[-_.]?codex|gemini[-_.]?[34])/i
const LOCAL_ALWAYS_ON_RE = /(?:^|\/)o[134](?:[-_.]|$)/i

function fallbackThinkingCapability(modelId: string): ModelThinkingCapability {
  const id = (modelId ?? '').trim()
  if (!id || id.startsWith('cli:') || id.startsWith('acp:')) {
    return { supported: false, levels: [], defaultLevel: '', source: 'none' }
  }
  if (!LOCAL_REASONING_RE.test(id)) {
    return {
      supported: true,
      levels: ['off', 'low', 'medium', 'high'],
      defaultLevel: 'off',
      source: 'heuristic',
    }
  }
  const levels: string[] = []
  if (!LOCAL_ALWAYS_ON_RE.test(id)) levels.push('off')
  levels.push('minimal', 'low', 'medium', 'high')
  if (LOCAL_XHIGH_RE.test(id)) levels.push('xhigh')
  return { supported: true, levels, defaultLevel: 'medium', source: 'heuristic' }
}

const KEY = 'createflow.models.v4'
const ACP_AGY_SEEDED_KEY = 'createflow.acp.agy.seeded.v1'

export function createDefaultAgyAcpProvider(): ModelProvider {
  return {
    id: 'acp-agy',
    name: 'Antigravity ACP',
    protocol: 'acp',
    baseURL: '',
    apiKeyEnv: '',
    acp: {
      agent: 'agy',
      command: 'agy',
      args: 'acp',
      model: '',
      cwd: '',
      env: '',
      autoApprove: true,
    },
    models: [
      {
        id: 'acp:agy',
        name: 'Antigravity ACP',
        contextWindow: '',
        maxTokens: '',
        input: { text: true, image: false },
        outImage: false,
        reasoningEfforts: null,
      },
    ],
  }
}

function normalizeEntry(raw: Partial<ModelEntry> & { id: string }): ModelEntry {
  return {
    id: raw.id,
    name: raw.name ?? '',
    contextWindow: raw.contextWindow ?? '',
    maxTokens: raw.maxTokens ?? '',
    input: {
      text: raw.input?.text !== false,
      image: raw.input?.image === true,
    },
    outImage: raw.outImage === true,
    imageCaps: raw.imageCaps ? { ...raw.imageCaps } : undefined,
    reasoningEfforts: Array.isArray(raw.reasoningEfforts)
      ? raw.reasoningEfforts.map((effort) => ({ level: effort.level, value: effort.value }))
      : null,
  }
}

function normalizeProvider(raw: Partial<ModelProvider>): ModelProvider {
  const id = raw.id || newProviderId()
  const protocol = raw.protocol ?? 'openai-completions'
  const models = (raw.models ?? []).filter((model) => model.id).map(normalizeEntry)
  let cli = raw.cli ? { ...raw.cli } : undefined
  if (protocol === 'local-cli' && !cli) {
    const hint = (models[0]?.id || id).toLowerCase()
    const tool = hint.includes('codex')
      ? 'codex'
      : hint.includes('dsh')
        ? 'dsh'
        : hint.includes('agy')
          ? 'agy'
          : 'custom'
    cli = {
      tool,
      command: tool === 'custom' ? '' : tool,
      model: '',
      sessionMode: 'new',
      sessionId: '',
      extraArgs: '',
      cwd: '',
    }
  }
  let acp = raw.acp ? { ...raw.acp } : undefined
  if (protocol === 'acp' && !acp) {
    const hint = (models[0]?.id || id).toLowerCase()
    const agent = hint.includes('agy')
      ? 'agy'
      : hint.includes('claude')
        ? 'claude'
        : hint.includes('codex')
          ? 'codex'
          : hint.includes('opencode')
            ? 'opencode'
            : 'custom'
    acp = {
      agent,
      command: agent === 'agy' ? 'agy' : agent === 'custom' ? '' : agent,
      args: agent === 'agy' ? 'acp' : '',
      model: '',
      cwd: '',
      env: '',
      autoApprove: true,
    }
  }
  return {
    id,
    name: raw.name || '未命名提供商',
    protocol,
    baseURL: raw.baseURL ?? '',
    apiKeyEnv: protocol === 'local-cli' || protocol === 'acp' ? '' : raw.apiKeyEnv || deriveKeyEnv(id),
    models,
    retryPolicy: raw.retryPolicy ? { ...raw.retryPolicy } : undefined,
    cli,
    acp,
  }
}

function ensureAgyAcpMigrated(list: ModelProvider[]): ModelProvider[] {
  // Remove deprecated auto-seeded Gemini CLI ACP if present
  const cleaned = list.filter(
    (p) =>
      !(
        p.protocol === 'acp' &&
        (p.id === 'acp-gemini' || (p.acp?.command || '').trim().toLowerCase() === 'gemini')
      ),
  )
  const hasAgyAcp = cleaned.some(
    (p) => p.protocol === 'acp' && (p.acp?.agent === 'agy' || p.id === 'acp-agy'),
  )
  if (hasAgyAcp) {
    try {
      localStorage.setItem(ACP_AGY_SEEDED_KEY, '1')
    } catch {
      /* ignore */
    }
    return cleaned
  }
  let alreadySeeded = false
  try {
    alreadySeeded = localStorage.getItem(ACP_AGY_SEEDED_KEY) === '1'
  } catch {
    /* ignore */
  }
  if (alreadySeeded) return cleaned
  try {
    localStorage.setItem(ACP_AGY_SEEDED_KEY, '1')
  } catch {
    /* ignore */
  }
  return [...cleaned, normalizeProvider(createDefaultAgyAcpProvider())]
}

function load(stored?: string): { providers: ModelProvider[]; defaultTextModelId: string } {
  const defaults = () => ({
    providers: ensureAgyAcpMigrated(createDefaultProviders().map(normalizeProvider)),
    defaultTextModelId: '',
  })
  try {
    const raw = stored ?? localStorage.getItem(KEY)
    if (!raw) return defaults()
    const saved = JSON.parse(raw) as {
      providers?: Partial<ModelProvider>[]
      defaultTextModelId?: unknown
    }
    const providers = (saved.providers ?? []).map(normalizeProvider)
    const defaultTextModelId =
      typeof saved.defaultTextModelId === 'string' ? saved.defaultTextModelId.trim() : ''
    return {
      providers: providers.length > 0 ? ensureAgyAcpMigrated(providers) : defaults().providers,
      defaultTextModelId,
    }
  } catch {
    return defaults()
  }
}

export const useModelStore = defineStore('models', () => {
  const initial = load()
  const providers = ref<ModelProvider[]>(initial.providers)
  const defaultTextModelId = ref<string>(initial.defaultTextModelId)

  /** Every model flattened with its provider — the unit a node actually selects. */
  const entries = computed(() =>
    providers.value.flatMap((provider) =>
      provider.models.map((model) => ({ provider, model })),
    ),
  )

  /** A text node accepts text and vision models; image/vision prefer matching models and fall back to all configured models when none are explicitly tagged. */
  function modelsFor(kind: ModelKind) {
    const exact = entries.value
      .filter(({ model }) => {
        const modelKind = kindOf(model)
        if (kind === 'text') return modelKind !== 'image'
        return modelKind === kind
      })
      .map(({ provider, model }) => ({ provider, model }))

    if (exact.length > 0 || kind === 'text') return exact
    return entries.value.map(({ provider, model }) => ({ provider, model }))
  }

  const CLI_TOOL_GROUP_LABELS: Record<string, string> = {
    agy: 'Antigravity CLI',
    codex: 'Codex CLI',
    dsh: 'DSH CLI',
    custom: '自定义 CLI',
  }

  /**
   * Grouped model options for `<select><optgroup>`:
   * - Local CLI entries are grouped by CLI tool (`Antigravity CLI` / `Codex CLI` / `DSH CLI` / `自定义 CLI`),
   *   with each configured session listed underneath.
   * - API providers keep one group per provider.
   */
  function groupedModelsFor(kind: ModelKind, opts?: { cliFirst?: boolean; excludeCli?: boolean }) {
    const matched = modelsFor(kind)
    const apiGroups: Array<{ id: string; name: string; models: ModelEntry[] }> = []
    const cliGroupMap = new Map<string, { id: string; name: string; models: ModelEntry[] }>()
    const acpModels: ModelEntry[] = []

    for (const provider of providers.value) {
      const list = matched
        .filter((entry) => entry.provider.id === provider.id)
        .map((entry) => entry.model)
      if (list.length === 0) continue

      if (provider.protocol === 'local-cli') {
        if (opts?.excludeCli) continue
        const tool = provider.cli?.tool || 'custom'
        const groupId = `cli-group:${tool}`
        const groupName = CLI_TOOL_GROUP_LABELS[tool] || `${tool.toUpperCase()} CLI`
        let group = cliGroupMap.get(groupId)
        if (!group) {
          group = { id: groupId, name: groupName, models: [] }
          cliGroupMap.set(groupId, group)
        }
        for (const m of list) {
          group.models.push({
            ...m,
            name: provider.name || m.name || m.id,
          })
        }
      } else if (provider.protocol === 'acp') {
        for (const m of list) {
          acpModels.push({
            ...m,
            name: provider.name || m.name || m.id,
          })
        }
      } else {
        apiGroups.push({
          id: provider.id,
          name: provider.name,
          models: list,
        })
      }
    }

    const cliGroups = Array.from(cliGroupMap.values())
    const acpGroups =
      acpModels.length > 0 ? [{ id: 'acp-group', name: 'ACP Agent', models: acpModels }] : []
    return opts?.cliFirst
      ? [...cliGroups, ...acpGroups, ...apiGroups]
      : [...apiGroups, ...acpGroups, ...cliGroups]
  }

  function find(id: string) {
    return entries.value.find(({ model }) => model.id === id) ?? null
  }

  const thinkingCapCache = ref<Record<string, ModelThinkingCapability>>({})
  let thinkingSyncInFlight = false

  async function syncThinkingCapabilities(baseUrl: string) {
    if (!baseUrl || thinkingSyncInFlight) return
    const pending: Array<{
      key: string
      modelId: string
      providerId: string
      baseUrl: string
      protocol: string
    }> = []
    for (const provider of providers.value) {
      if (provider.protocol === 'local-cli' || provider.protocol === 'acp') continue
      for (const model of provider.models) {
        if (model.outImage) continue
        if (model.reasoningEfforts && model.reasoningEfforts.length > 0) continue
        const key = `${provider.id}::${model.id}`
        if (thinkingCapCache.value[key]) continue
        pending.push({
          key,
          modelId: model.id,
          providerId: provider.id,
          baseUrl: provider.baseURL,
          protocol: provider.protocol,
        })
      }
    }
    if (pending.length === 0) return
    thinkingSyncInFlight = true
    try {
      const res = await fetchModelThinkingLevels(baseUrl, pending)
      if (Object.keys(res).length > 0) {
        thinkingCapCache.value = { ...thinkingCapCache.value, ...res }
      }
    } catch {
      /* ignore network errors; local heuristic remains active */
    } finally {
      thinkingSyncInFlight = false
    }
  }

  function thinkingLevelsFor(modelId: string): ModelThinkingCapability {
    const trimmed = (modelId ?? '').trim()
    if (!trimmed) return { supported: false, levels: [], defaultLevel: '', source: 'none' }
    const hit = find(trimmed)
    if (!hit) return fallbackThinkingCapability(trimmed)
    const { provider, model } = hit
    if (provider.protocol === 'local-cli' || provider.protocol === 'acp' || model.outImage) {
      return { supported: false, levels: [], defaultLevel: '', source: 'none' }
    }
    if (model.reasoningEfforts && model.reasoningEfforts.length > 0) {
      const levels = model.reasoningEfforts.map((e) => e.level)
      const supported = levels.length > 1 || (levels.length === 1 && levels[0] !== 'off')
      const defaultLevel = levels.includes('medium')
        ? 'medium'
        : levels[Math.floor(levels.length / 2)] ?? levels[0] ?? ''
      return { supported, levels: supported ? levels : [], defaultLevel, source: 'catalog' }
    }
    const key = `${provider.id}::${model.id}`
    const cached = thinkingCapCache.value[key]
    if (cached) return cached
    return fallbackThinkingCapability(model.id)
  }

  function labelOf(id: string) {
    const entry = find(id)
    if (!entry) return id
    return entry.model.name || entry.model.id
  }

  /** 新建智能体/文本节点优先使用设置里选中的默认模型，否则回退首个匹配模型 */
  function defaultId(kind: ModelKind) {
    const list = modelsFor(kind)
    if ((kind === 'text' || kind === 'vision') && defaultTextModelId.value) {
      if (list.some((item) => item.model.id === defaultTextModelId.value)) {
        return defaultTextModelId.value
      }
    }
    return list[0]?.model.id ?? ''
  }

  function setDefaultTextModel(id: string | undefined | null) {
    defaultTextModelId.value = typeof id === 'string' ? id.trim() : ''
  }

  function idAvailable(id: string, exceptId?: string) {
    return !providers.value.some((provider) => provider.id === id && provider.id !== exceptId)
  }

  /** Create or replace a whole provider (the card saves as one unit). */
  function saveProvider(provider: ModelProvider) {
    const copy = normalizeProvider(provider)
    if (copy.protocol !== 'local-cli' && copy.protocol !== 'acp' && !copy.apiKeyEnv) {
      copy.apiKeyEnv = deriveKeyEnv(copy.id)
    }
    const index = providers.value.findIndex((item) => item.id === copy.id)
    if (index === -1) providers.value = [...providers.value, copy]
    else providers.value = providers.value.map((item) => (item.id === copy.id ? copy : item))
    return copy
  }

  function removeProvider(id: string) {
    providers.value = providers.value.filter((provider) => provider.id !== id)
  }

  function reset() {
    providers.value = createDefaultProviders()
  }

  let desktop = false
  let revision = 0
  let writes = Promise.resolve()
  function snapshot() {
    return JSON.stringify({ providers: providers.value, defaultTextModelId: defaultTextModelId.value })
  }

  function saveDesktop(value: string) {
    writes = writes.then(() => invoke<void>('storage_write', { projectId: null, models: true, value }))
      .catch(() => { useToastStore().push('warning', '模型配置保存失败') })
  }

  async function hydrateFromDb(baseUrl: string) {
    desktop = false
    if (!nativeStorage(baseUrl)) return
    const before = revision
    try {
      await writes
      const value = await invoke<string | null>('storage_read', { projectId: null, models: true })
      desktop = true
      if (value && revision === before) {
        const saved = load(value)
        providers.value = saved.providers
        defaultTextModelId.value = saved.defaultTextModelId
      } else {
        saveDesktop(snapshot())
      }
    } catch {
      // 兼容尚未提供原生存储命令的旧桌面版本。
      desktop = false
    }
  }

  watch(
    [providers, defaultTextModelId],
    () => {
      revision++
      const value = snapshot()
      if (desktop) saveDesktop(value)
      try {
        localStorage.setItem(KEY, value)
      } catch {
        /* storage unavailable */
      }
    },
    { deep: true },
  )

  return {
    providers,
    defaultTextModelId,
    hydrateFromDb,
    setDefaultTextModel,
    entries,
    modelsFor,
    groupedModelsFor,
    find,
    thinkingLevelsFor,
    syncThinkingCapabilities,
    labelOf,
    defaultId,
    idAvailable,
    saveProvider,
    removeProvider,
    reset,
    isValidProviderId,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useModelStore, import.meta.hot))
}
