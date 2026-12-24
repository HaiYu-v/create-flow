export interface JsonBuilderTreeNode {
  id: string
  /** 输出 JSON 中的字段名（父节点为 array 时仅作展示参考） */
  key: string
  /** 是否勾选输出 */
  checked: boolean
  /** object=对象分组, array=数组分组, field=叶子字段 */
  kind: 'object' | 'array' | 'field'
  /** 引用上游节点 ID（kind === 'field' 时使用） */
  sourceNodeId?: string
  /** 引用上游字段路径（空数组表示整个上游值） */
  sourcePath?: string[]
  /** 当未绑定上游来源时的静态值 */
  staticValue?: string
  /** 是否展开 */
  expanded?: boolean
  /** 子节点 */
  children?: JsonBuilderTreeNode[]
}

export function makeBuilderNodeId(prefix = 'jb'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export function parseBuilderSchema(raw: unknown): JsonBuilderTreeNode[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return normalizeTreeNodes(parsed)
  } catch {
    return []
  }
}

function normalizeTreeNodes(raw: unknown[]): JsonBuilderTreeNode[] {
  const out: JsonBuilderTreeNode[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const kind =
      rec.kind === 'object' || rec.kind === 'array' || rec.kind === 'field' ? rec.kind : 'field'
    const node: JsonBuilderTreeNode = {
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id : makeBuilderNodeId(),
      key: typeof rec.key === 'string' ? rec.key : '',
      checked: rec.checked !== false,
      kind,
      ...(typeof rec.sourceNodeId === 'string' && rec.sourceNodeId ? { sourceNodeId: rec.sourceNodeId } : {}),
      ...(Array.isArray(rec.sourcePath)
        ? { sourcePath: rec.sourcePath.filter((p): p is string => typeof p === 'string') }
        : {}),
      ...(typeof rec.staticValue === 'string' ? { staticValue: rec.staticValue } : {}),
      expanded: rec.expanded !== false,
      ...(kind !== 'field'
        ? { children: Array.isArray(rec.children) ? normalizeTreeNodes(rec.children) : [] }
        : {}),
    }
    out.push(node)
  }
  return out
}

export function tryParseJsonObjectOrArray(raw: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false }
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return { ok: false }
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (parsed && typeof parsed === 'object') {
      return { ok: true, value: parsed }
    }
    return { ok: false }
  } catch {
    return { ok: false }
  }
}

function getValueByPath(root: unknown, path: string[] | undefined): unknown {
  if (!path || path.length === 0) return root
  let cur: unknown = root
  for (const seg of path) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[seg]
  }
  return cur
}

function resolveTreeNodeValue(
  item: JsonBuilderTreeNode,
  valuesByNodeId: Map<string, unknown>,
): unknown {
  if (item.kind === 'object') {
    const obj: Record<string, unknown> = {}
    for (const child of item.children ?? []) {
      if (!child.checked) continue
      const k = child.key.trim()
      if (!k) continue
      obj[k] = resolveTreeNodeValue(child, valuesByNodeId)
    }
    return obj
  }
  if (item.kind === 'array') {
    const arr: unknown[] = []
    for (const child of item.children ?? []) {
      if (!child.checked) continue
      arr.push(resolveTreeNodeValue(child, valuesByNodeId))
    }
    return arr
  }
  if (item.sourceNodeId) {
    const rootVal = valuesByNodeId.get(item.sourceNodeId)
    return getValueByPath(rootVal, item.sourcePath)
  }
  return item.staticValue ?? ''
}

export function assembleJson(
  rawSchema: unknown,
  fields: Array<{ sourceNodeId: string; label: string }>,
  values: Map<string, unknown>,
) {
  const schema = parseBuilderSchema(rawSchema)

  if (schema.length === 0) {
    const autoObj: Record<string, unknown> = {}
    for (const f of fields) {
      const val = values.get(f.sourceNodeId)
      if (val && typeof val === 'object' && !Array.isArray(val) && fields.length === 1) {
        Object.assign(autoObj, val as Record<string, unknown>)
      } else {
        autoObj[f.label] = val
      }
    }
    const json = Object.keys(autoObj).length > 0 ? JSON.stringify(autoObj, null, 2) : ''
    return { value: autoObj, json }
  }

  const out: Record<string, unknown> = {}
  for (const item of schema) {
    if (!item.checked) continue
    const k = item.key.trim()
    if (!k) continue
    out[k] = resolveTreeNodeValue(item, values)
  }
  const json = JSON.stringify(out, null, 2)
  return { value: out, json }
}
