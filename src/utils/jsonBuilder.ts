import { outputPortId } from '@/mappers/portResolver'
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import type { FlowEdge, FlowNode } from '@/types/graph'

export interface JsonBuilderInputField {
  /** 唯一标识：sourceNodeId + 路径 */
  uid: string
  /** 上游节点 ID */
  sourceNodeId: string
  /** 上游节点显示名 */
  sourceTitle: string
  /** 字段路径（空数组表示整个上游值） */
  path: string[]
  /** 显示用键名 */
  label: string
  /** 值类型标签 */
  typeLabel: 'obj' | 'arr' | 'str' | 'num' | 'bool' | 'null'
  /** 子字段列表（仅当原值为非空对象时） */
  children?: JsonBuilderInputField[]
}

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

function isNonDataFlowEdge(edge: FlowEdge, byId: Map<string, FlowNode>): boolean {
  const src = byId.get(edge.source)
  const dst = byId.get(edge.target)
  const srcPort = src?.data.kind ? edge.sourceHandle : undefined
  if (
    srcPort === 'TOOL' ||
    edge.targetHandle === 'tools' ||
    edge.targetHandle === 'tool' ||
    edge.targetHandle === 'VISUAL_CONFIG' ||
    edge.targetHandle === 'visualConfig'
  ) {
    return true
  }
  if (src?.data.kind === 'tool-manager' || src?.data.kind === 'system-prompt') return true
  if (!dst) return true
  return false
}

function getValueTypeLabel(val: unknown): JsonBuilderInputField['typeLabel'] {
  if (val === null || val === undefined) return 'null'
  if (Array.isArray(val)) return 'arr'
  if (typeof val === 'object') return 'obj'
  if (typeof val === 'number') return 'num'
  if (typeof val === 'boolean') return 'bool'
  return 'str'
}

function tryParseJsonObjectOrArray(raw: string): { ok: true; value: unknown } | { ok: false } {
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

function buildFieldChildren(
  sourceNodeId: string,
  sourceTitle: string,
  value: Record<string, unknown>,
  basePath: string[],
  depth = 0,
): JsonBuilderInputField[] {
  if (depth > 5) return []
  const out: JsonBuilderInputField[] = []
  for (const [k, v] of Object.entries(value)) {
    const path = [...basePath, k]
    const typeLabel = getValueTypeLabel(v)
    const isPlainObj = Boolean(v && typeof v === 'object' && !Array.isArray(v))
    out.push({
      uid: `${sourceNodeId}::${path.join('.')}`,
      sourceNodeId,
      sourceTitle,
      path,
      label: k,
      typeLabel,
      ...(isPlainObj
        ? {
            children: buildFieldChildren(
              sourceNodeId,
              sourceTitle,
              v as Record<string, unknown>,
              path,
              depth + 1,
            ),
          }
        : {}),
    })
  }
  return out
}

export interface JsonBuilderUpstreamSnapshot {
  /** 可拖拽的输入字段树列表 */
  fields: JsonBuilderInputField[]
  /** 源节点 ID → 解析后的值（JSON 对象/数组 或原始字符串） */
  valuesByNodeId: Map<string, unknown>
}

/**
 * 收集 JSON 组装节点的所有上游数据：
 * - 若上游为 JSON 对象/数组，展开其字段树；
 * - 否则以上游组件名为 key、输入值为 value。
 */
export function collectJsonBuilderInputs(
  node: FlowNode,
  _nodes: FlowNode[],
  edges: FlowEdge[],
  byId: Map<string, FlowNode>,
): JsonBuilderUpstreamSnapshot {
  const fields: JsonBuilderInputField[] = []
  const valuesByNodeId = new Map<string, unknown>()
  const seenSourceKeys = new Set<string>()
  const sourcePortCounts = new Map<string, number>()

  for (const edge of edges) {
    if (edge.target !== node.id) continue
    if (isNonDataFlowEdge(edge, byId)) continue
    const src = byId.get(edge.source)
    if (!src) continue
    const outKey = outputPortId(src, edge.sourceHandle)
    const sourceKey = `${src.id}::${outKey}`
    if (seenSourceKeys.has(sourceKey)) continue
    seenSourceKeys.add(sourceKey)
    sourcePortCounts.set(src.id, (sourcePortCounts.get(src.id) ?? 0) + 1)

    const srcCached = collectCachedOutputs(src)
    const isBranchPort =
      outKey.startsWith('qj-branch-') ||
      outKey.startsWith('jev-branch-') ||
      outKey === 'PASSED' ||
      outKey === 'FAILED'
    const rawVal = isBranchPort
      ? String(srcCached[outKey] ?? '')
      : String(
          srcCached[outKey] ??
            srcCached.JSON ??
            srcCached.OUT ??
            srcCached.TEXT ??
            srcCached.IMAGE ??
            srcCached.VIDEO ??
            srcCached.AUDIO ??
            src.data.previewText ??
            src.data.preview ??
            '',
        )

    const baseTitle = src.data.title.trim() || src.id
    const hasMultiFromSameNode = edges.filter(
      (e) => e.target === node.id && e.source === src.id && !isNonDataFlowEdge(e, byId),
    ).length > 1
    const title = hasMultiFromSameNode ? `${baseTitle}.${outKey}` : baseTitle
    const parsed = tryParseJsonObjectOrArray(rawVal)
    const value = parsed.ok ? parsed.value : rawVal
    // 按 sourceKey（节点ID::输出口）存储，避免同节点多口互盖；同时保留节点ID兜底兼容旧配置
    valuesByNodeId.set(sourceKey, value)
    if (!valuesByNodeId.has(src.id)) {
      valuesByNodeId.set(src.id, value)
    }

    if (parsed.ok && !Array.isArray(parsed.value)) {
      const obj = parsed.value as Record<string, unknown>
      fields.push({
        uid: `${sourceKey}::`,
        sourceNodeId: sourceKey,
        sourceTitle: title,
        path: [],
        label: title,
        typeLabel: 'obj',
        children: buildFieldChildren(sourceKey, title, obj, []),
      })
    } else {
      fields.push({
        uid: `${sourceKey}::`,
        sourceNodeId: sourceKey,
        sourceTitle: title,
        path: [],
        label: title,
        typeLabel: parsed.ok && Array.isArray(parsed.value) ? 'arr' : getValueTypeLabel(value),
      })
    }
  }

  return { fields, valuesByNodeId }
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

/**
 * 按配置的树结构与勾选状态重构输出 JSON：
 * - 若已配置树节点，按树结构输出（仅输出 checked=true 的项）；
 * - 若未配置任何树节点，直接把上游 JSON 或「组件名: 值」拼成顶层对象输出。
 */
export function buildJsonFromBuilderNode(
  node: FlowNode,
  nodes: FlowNode[],
  edges: FlowEdge[],
  byId: Map<string, FlowNode>,
): { value: Record<string, unknown>; json: string; snapshot: JsonBuilderUpstreamSnapshot } {
  const snapshot = collectJsonBuilderInputs(node, nodes, edges, byId)
  const schema = parseBuilderSchema(node.data.widgets?.schemaJson)

  if (schema.length === 0) {
    const autoObj: Record<string, unknown> = {}
    for (const f of snapshot.fields) {
      const val = snapshot.valuesByNodeId.get(f.sourceNodeId)
      if (val && typeof val === 'object' && !Array.isArray(val) && snapshot.fields.length === 1) {
        Object.assign(autoObj, val as Record<string, unknown>)
      } else {
        autoObj[f.label] = val
      }
    }
    const json = Object.keys(autoObj).length > 0 ? JSON.stringify(autoObj, null, 2) : ''
    return { value: autoObj, json, snapshot }
  }

  const out: Record<string, unknown> = {}
  for (const item of schema) {
    if (!item.checked) continue
    const k = item.key.trim()
    if (!k) continue
    out[k] = resolveTreeNodeValue(item, snapshot.valuesByNodeId)
  }
  const json = JSON.stringify(out, null, 2)
  return { value: out, json, snapshot }
}

/** 递归在树中查找并更新节点 */
export function updateTreeNode(
  list: JsonBuilderTreeNode[],
  targetId: string,
  updater: (node: JsonBuilderTreeNode) => JsonBuilderTreeNode,
): JsonBuilderTreeNode[] {
  return list.map((item) => {
    if (item.id === targetId) return updater(item)
    if (item.children && item.children.length > 0) {
      return { ...item, children: updateTreeNode(item.children, targetId, updater) }
    }
    return item
  })
}

/** 递归从树中移除节点并返回被移除项 */
export function removeTreeNode(
  list: JsonBuilderTreeNode[],
  targetId: string,
): { next: JsonBuilderTreeNode[]; removed: JsonBuilderTreeNode | null } {
  let removed: JsonBuilderTreeNode | null = null
  const next: JsonBuilderTreeNode[] = []
  for (const item of list) {
    if (item.id === targetId) {
      removed = item
      continue
    }
    if (item.children && item.children.length > 0) {
      const sub = removeTreeNode(item.children, targetId)
      if (sub.removed) removed = sub.removed
      next.push({ ...item, children: sub.next })
    } else {
      next.push(item)
    }
  }
  return { next, removed }
}

/** 递归将新节点插入到目标容器（null 表示根目录）末尾 */
export function insertIntoContainer(
  list: JsonBuilderTreeNode[],
  containerId: string | null,
  newNode: JsonBuilderTreeNode,
): JsonBuilderTreeNode[] {
  if (!containerId) return [...list, newNode]
  return list.map((item) => {
    if (item.id === containerId && item.kind !== 'field') {
      return {
        ...item,
        expanded: true,
        children: [...(item.children ?? []), newNode],
      }
    }
    if (item.children && item.children.length > 0) {
      return {
        ...item,
        children: insertIntoContainer(item.children, containerId, newNode),
      }
    }
    return item
  })
}

/** 判断 candidateId 是否是 targetId 的后代（避免拖拽成环） */
export function isDescendant(
  list: JsonBuilderTreeNode[],
  targetId: string,
  candidateId: string,
): boolean {
  const find = (nodes: JsonBuilderTreeNode[]): JsonBuilderTreeNode | null => {
    for (const n of nodes) {
      if (n.id === targetId) return n
      if (n.children) {
        const hit = find(n.children)
        if (hit) return hit
      }
    }
    return null
  }
  const has = (nodes: JsonBuilderTreeNode[]): boolean => {
    for (const n of nodes) {
      if (n.id === candidateId) return true
      if (n.children && has(n.children)) return true
    }
    return false
  }
  const root = find(list)
  return Boolean(root?.children && has(root.children))
}
