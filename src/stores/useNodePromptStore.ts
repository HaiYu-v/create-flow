import { defineStore } from 'pinia'
import { ref } from 'vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { getDefaultToolDescription, TOOL_PROMPT_PREFIX, toolPromptKey } from '@/data/toolPromptCatalog'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { NodeKind } from '@/types/graph'

export const useNodePromptStore = defineStore('nodePrompts', () => {
  /** 首次读取时记录每个节点原始的组件介绍，用于恢复默认与判断是否已修改 */
  const defaultDescriptions: Record<string, string> = {}
  const overrides = ref<Record<string, string>>({})
  const loaded = ref(false)
  const loading = ref(false)
  const savingKind = ref<string | null>(null)

  /* ---- 节点库 Tab 持久化 UI 状态（切换 Tab / 视图不重置） ---- */
  const selectedTreeId = ref<string>('__all__')
  const expandedTreeIds = ref<Set<string>>(new Set(['group-agent', 'agent-core']))
  const searchKeyword = ref('')
  const onlyCustomized = ref(false)
  const drafts = ref<Record<string, string>>({})

  function ensureSnapshot(kind: string) {
    if (!Object.prototype.hasOwnProperty.call(defaultDescriptions, kind)) {
      const def = (NODE_DEFS as Record<string, { description?: string }>)[kind]
      if (def) {
        defaultDescriptions[kind] = def.description ?? ''
      }
    }
  }

  function applyOverridesToNodeDefs() {
    const defs = NODE_DEFS as Record<string, { description: string }>
    for (const kind of Object.keys(defs)) {
      ensureSnapshot(kind)
      const hasOverride = Object.prototype.hasOwnProperty.call(overrides.value, kind)
      defs[kind].description = hasOverride
        ? overrides.value[kind] ?? ''
        : defaultDescriptions[kind] ?? defs[kind].description
    }
  }

  function getDefaultPrompt(key: string): string {
    if (key.startsWith(TOOL_PROMPT_PREFIX)) {
      return getDefaultToolDescription(key.slice(TOOL_PROMPT_PREFIX.length))
    }
    ensureSnapshot(key)
    return defaultDescriptions[key] ?? (NODE_DEFS as Record<string, { description?: string }>)[key]?.description ?? ''
  }

  function getEffectivePrompt(key: string): string {
    if (Object.prototype.hasOwnProperty.call(overrides.value, key)) {
      return overrides.value[key] ?? ''
    }
    return getDefaultPrompt(key)
  }

  function isCustomized(key: string): boolean {
    if (!Object.prototype.hasOwnProperty.call(overrides.value, key)) return false
    return overrides.value[key] !== getDefaultPrompt(key)
  }

  function getToolPrompt(toolName: string): string {
    return getEffectivePrompt(toolPromptKey(toolName))
  }

  function isToolCustomized(toolName: string): boolean {
    return isCustomized(toolPromptKey(toolName))
  }

  async function refresh(baseUrl?: string): Promise<boolean> {
    const settings = useSettingsStore()
    const url = (baseUrl || settings.normalizedUrl).replace(/\/+$/, '')
    loading.value = true
    try {
      const resp = await fetch(`${url}/api/storage/node-prompts`)
      if (!resp.ok) return false
      const data = (await resp.json().catch(() => ({}))) as {
        overrides?: Record<string, string>
      }
      if (data.overrides && typeof data.overrides === 'object') {
        overrides.value = data.overrides
      }
      applyOverridesToNodeDefs()
      loaded.value = true
      return true
    } catch {
      return false
    } finally {
      loading.value = false
    }
  }

  async function savePrompt(key: NodeKind | string, prompt: string): Promise<boolean> {
    if (!key.startsWith(TOOL_PROMPT_PREFIX)) ensureSnapshot(key)
    const settings = useSettingsStore()
    const url = settings.normalizedUrl.replace(/\/+$/, '')
    savingKind.value = key
    try {
      const resp = await fetch(`${url}/api/storage/node-prompts`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: key, prompt }),
      })
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean
        overrides?: Record<string, string>
        error?: string
      }
      if (!resp.ok) {
        throw new Error(data.error || `保存失败 (${resp.status})`)
      }
      if (data.overrides && typeof data.overrides === 'object') {
        overrides.value = data.overrides
      } else {
        overrides.value = { ...overrides.value, [key]: prompt }
      }
      applyOverridesToNodeDefs()
      return true
    } finally {
      if (savingKind.value === key) savingKind.value = null
    }
  }

  async function resetPrompt(key: NodeKind | string): Promise<boolean> {
    if (!key.startsWith(TOOL_PROMPT_PREFIX)) ensureSnapshot(key)
    const settings = useSettingsStore()
    const url = settings.normalizedUrl.replace(/\/+$/, '')
    savingKind.value = key
    try {
      const resp = await fetch(
        `${url}/api/storage/node-prompts?kind=${encodeURIComponent(key)}`,
        { method: 'DELETE' },
      )
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean
        overrides?: Record<string, string>
        error?: string
      }
      if (!resp.ok) {
        throw new Error(data.error || `恢复默认失败 (${resp.status})`)
      }
      if (data.overrides && typeof data.overrides === 'object') {
        overrides.value = data.overrides
      } else {
        const next = { ...overrides.value }
        delete next[key]
        overrides.value = next
      }
      applyOverridesToNodeDefs()
      return true
    } finally {
      if (savingKind.value === key) savingKind.value = null
    }
  }

  async function saveToolPrompt(toolName: string, prompt: string): Promise<boolean> {
    return savePrompt(toolPromptKey(toolName), prompt)
  }

  async function resetToolPrompt(toolName: string): Promise<boolean> {
    return resetPrompt(toolPromptKey(toolName))
  }

  return {
    overrides,
    loaded,
    loading,
    savingKind,
    selectedTreeId,
    expandedTreeIds,
    searchKeyword,
    onlyCustomized,
    drafts,
    getDefaultPrompt,
    getEffectivePrompt,
    isCustomized,
    getToolPrompt,
    isToolCustomized,
    refresh,
    savePrompt,
    resetPrompt,
    saveToolPrompt,
    resetToolPrompt,
  }
})
