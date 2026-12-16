import type { Database } from './db'

const KV_KEY = 'node_builtin_prompts'

/**
 * 节点「组件介绍」（内置提示词）自定义覆盖表。
 * 持久化于 SQLite kv_settings，修改后立即更新内存并对所有工作流实时生效。
 */
let dbRef: Database | null = null
let overrides: Record<string, string> = {}

export function initNodeBuiltinPrompts(db: Database): void {
  dbRef = db
  const saved = db.loadKv<Record<string, unknown>>(KV_KEY)
  overrides = {}
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const [k, v] of Object.entries(saved)) {
      if (typeof v === 'string') {
        overrides[k] = v
      }
    }
  }
}

export function getNodeBuiltinPromptOverrides(): Record<string, string> {
  return { ...overrides }
}

export function getNodeBuiltinPromptOverride(kind: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(overrides, kind) ? overrides[kind] : undefined
}

export function setNodeBuiltinPrompt(kind: string, prompt: string): Record<string, string> {
  const key = kind.trim()
  if (!key) return getNodeBuiltinPromptOverrides()
  overrides = { ...overrides, [key]: prompt }
  dbRef?.saveKv(KV_KEY, overrides)
  return getNodeBuiltinPromptOverrides()
}

export function resetNodeBuiltinPrompt(kind: string): Record<string, string> {
  const key = kind.trim()
  if (!key || !Object.prototype.hasOwnProperty.call(overrides, key)) {
    return getNodeBuiltinPromptOverrides()
  }
  const next = { ...overrides }
  delete next[key]
  overrides = next
  dbRef?.saveKv(KV_KEY, overrides)
  return getNodeBuiltinPromptOverrides()
}
