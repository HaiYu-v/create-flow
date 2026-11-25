import type { FlowNode } from '@/types/graph'

export interface MultiInputItem {
  id: string
  key: string
  value: string
}

export function parseMultiInputItems(raw: unknown): MultiInputItem[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item, idx) => ({
        id: String(item.id ?? `item-${idx + 1}`),
        key: String(item.key ?? ''),
        value: String(item.value ?? ''),
      }))
  } catch {
    return []
  }
}

/**
 * Returns the variable keys exposed by an upstream node:
 * - For multi-item `text-input` / `image-input` (2+ items): each item's configured key.
 * - Otherwise: the node's title (or id).
 */
export function exposedInputKeysOfNode(node: FlowNode): string[] {
  if (node.data.kind === 'text-input' || node.data.kind === 'image-input') {
    const items = parseMultiInputItems(node.data.widgets?.items)
    if (items.length >= 2) {
      return items
        .map((it, idx) => it.key.trim() || `${node.data.title.trim() || node.id}_${idx + 1}`)
        .filter(Boolean)
    }
  }
  return [node.data.title.trim() || node.id]
}
