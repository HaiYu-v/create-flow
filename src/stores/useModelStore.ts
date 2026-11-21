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

const KEY = 'createflow.models.v4'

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
  return {
    id,
    name: raw.name || '未命名提供商',
    protocol: raw.protocol ?? 'openai-completions',
    baseURL: raw.baseURL ?? '',
    apiKeyEnv: raw.apiKeyEnv || deriveKeyEnv(id),
    models: (raw.models ?? []).filter((model) => model.id).map(normalizeEntry),
    retryPolicy: raw.retryPolicy ? { ...raw.retryPolicy } : undefined,
  }
}

function load(): ModelProvider[] {
  const defaults = () => createDefaultProviders().map(normalizeProvider)
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return defaults()
    const saved = JSON.parse(raw) as { providers?: Partial<ModelProvider>[] }
    const providers = (saved.providers ?? []).map(normalizeProvider)
    return providers.length > 0 ? providers : defaults()
  } catch {
    return defaults()
  }
}

export const useModelStore = defineStore('models', () => {
  const providers = ref<ModelProvider[]>(load())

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

  function find(id: string) {
    return entries.value.find(({ model }) => model.id === id) ?? null
  }

  function labelOf(id: string) {
    const entry = find(id)
    if (!entry) return id
    return entry.model.name || entry.model.id
  }

  /** New nodes fall back to the first model that fits the port type. */
  function defaultId(kind: ModelKind) {
    return modelsFor(kind)[0]?.model.id ?? ''
  }

  function idAvailable(id: string, exceptId?: string) {
    return !providers.value.some((provider) => provider.id === id && provider.id !== exceptId)
  }

  /** Create or replace a whole provider (the card saves as one unit). */
  function saveProvider(provider: ModelProvider) {
    const copy = normalizeProvider(provider)
    if (!copy.apiKeyEnv) copy.apiKeyEnv = deriveKeyEnv(copy.id)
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

  watch(
    providers,
    () => {
      try {
        localStorage.setItem(KEY, JSON.stringify({ providers: providers.value }))
      } catch {
        /* storage unavailable */
      }
    },
    { deep: true },
  )

  return {
    providers,
    entries,
    modelsFor,
    find,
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
