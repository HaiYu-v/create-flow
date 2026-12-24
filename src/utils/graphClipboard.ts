import type { FlowEdge, FlowNode, GraphNodeData, NodeKind, PortType } from '@/types/graph'
import { extractEmbeddedJson } from './extractJson'
import { makeEdge, nextNodeId } from './graphEdgeUtils'
import { absoluteNodePosition } from './graphGrouping'
import {
  collectFieldPaths,
  discoverDataSources,
  getByPath,
  pickDefaultFields,
} from './jsonPreviewHelper'

export interface ClipboardNodeItem {
  origId: string
  type: NodeKind
  relX: number
  relY: number
  parentOrigId?: string
  extent?: FlowNode['extent']
  style?: FlowNode['style']
  zIndex?: number
  data: FlowNode['data']
}

export interface ClipboardEdgeItem {
  sourceOrigId: string
  targetOrigId: string
  sourceHandle: string
  targetHandle: string
  portType: PortType
}

export interface GraphClipboard {
  nodes: ClipboardNodeItem[]
  edges: ClipboardEdgeItem[]
}

function parseJsonObject(raw?: unknown): Record<string, unknown> | null {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s) return null
  try {
    const parsed = JSON.parse(s) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    /* ignore */
  }
  return null
}

function resetClonedNodeData(data: GraphNodeData, titleOverride?: string): GraphNodeData {
  const clonedWidgets = { ...data.widgets }
  // 确保 JSON 预览 / API 等组件的表格配置与字段在复制粘贴时完整保留
  const isVisualConfigNode =
    data.kind === 'json-preview' || data.kind === 'api-request' || data.kind === 'api-filter'
  const widgetCfg = parseJsonObject(clonedWidgets.visualConfig)
  const outputCfg = parseJsonObject(data.outputs?.VISUAL_CONFIG)
  if (isVisualConfigNode || widgetCfg || outputCfg) {
    const mergedCfg: Record<string, unknown> = { ...(outputCfg ?? {}), ...(widgetCfg ?? {}) }
    // 若原节点尚未显式保存 selectedFields（依赖数据自动推荐列），在清空 previewText/outputs 前固化当前展示的默认字段
    if (isVisualConfigNode && !Array.isArray(mergedCfg.selectedFields)) {
      const rawText = String(
        data.previewText ?? data.outputs?.JSON ?? data.outputs?.OUT ?? data.outputs?.TEXT ?? '',
      ).trim()
      if (rawText) {
        const extracted = extractEmbeddedJson(rawText)
        if (extracted.ok) {
          const sources = discoverDataSources(extracted.value)
          const savedPath = typeof mergedCfg.sourcePath === 'string' ? mergedCfg.sourcePath : undefined
          const activeSrc =
            (savedPath !== undefined ? sources.find((s) => s.path === savedPath) : undefined) ??
            sources[0]
          if (activeSrc && activeSrc.items.length > 0) {
            const allFields = collectFieldPaths(activeSrc.items)
            if (allFields.length > 0) {
              const sampleRows = activeSrc.items.slice(0, 5).map((row) => {
                const flat: Record<string, unknown> = {}
                for (const f of allFields) flat[f] = getByPath(row, f)
                return flat
              })
              const defaultFields = pickDefaultFields(allFields, sampleRows, 5)
              if (defaultFields.length > 0) {
                mergedCfg.selectedFields = defaultFields
                if (activeSrc.path && mergedCfg.sourcePath === undefined) {
                  mergedCfg.sourcePath = activeSrc.path
                }
              }
            }
          }
        }
      }
    }
    if (Object.keys(mergedCfg).length > 0) {
      clonedWidgets.visualConfig = JSON.stringify(mergedCfg)
    }
  }
  return {
    ...data,
    ...(titleOverride !== undefined ? { title: titleOverride } : {}),
    widgets: clonedWidgets,
    locked: false,
    state: 'idle',
    progress: 0,
    preview: undefined,
    previewText: undefined,
    outputs: undefined,
    releasedOutputs: undefined,
    awaitingOutput: undefined,
    inputQueue: undefined,
    activeInput: undefined,
    jobId: undefined,
    jobInputId: undefined,
    jobBatchId: undefined,
    imageJobIds: undefined,
    queuePaused: undefined,
    elapsedMs: undefined,
    error: undefined,
  }
}

export function expandIdsWithGroupChildren(nodes: FlowNode[], ids: string[]): Set<string> {
  const idSet = new Set(ids)
  for (const id of Array.from(idSet)) {
    const node = nodes.find((n) => n.id === id)
    if (node?.data.kind === 'group') {
      for (const child of nodes) {
        if (child.parentNode === node.id) idSet.add(child.id)
      }
    }
  }
  return idSet
}

export function buildClipboardSnapshot(
  nodes: FlowNode[],
  edges: FlowEdge[],
  ids: string[],
): GraphClipboard | null {
  const idSet = expandIdsWithGroupChildren(nodes, ids)
  const targets = nodes.filter((n) => idSet.has(n.id))
  if (targets.length === 0) return null

  const ordered = [
    ...targets.filter((n) => n.data.kind === 'group'),
    ...targets.filter((n) => n.data.kind !== 'group'),
  ]

  let minX = Infinity
  let minY = Infinity
  for (const n of ordered) {
    if (n.parentNode && idSet.has(n.parentNode)) continue
    const abs = absoluteNodePosition(nodes, n)
    if (abs.x < minX) minX = abs.x
    if (abs.y < minY) minY = abs.y
  }
  if (!Number.isFinite(minX)) minX = 0
  if (!Number.isFinite(minY)) minY = 0

  const copiedNodes: ClipboardNodeItem[] = ordered.map((src) => {
    const parentCopied = Boolean(src.parentNode && idSet.has(src.parentNode))
    const abs = absoluteNodePosition(nodes, src)
    return {
      origId: src.id,
      type: src.data.kind,
      relX: parentCopied ? src.position.x : abs.x - minX,
      relY: parentCopied ? src.position.y : abs.y - minY,
      ...(parentCopied && src.parentNode ? { parentOrigId: src.parentNode } : {}),
      ...(parentCopied && src.extent ? { extent: src.extent } : {}),
      ...(src.style ? { style: typeof src.style === 'object' ? { ...src.style } : src.style } : {}),
      ...(src.zIndex !== undefined ? { zIndex: src.zIndex } : {}),
      data: resetClonedNodeData(src.data),
    }
  })

  const copiedEdges: ClipboardEdgeItem[] = []
  for (const edge of edges) {
    if (!idSet.has(edge.source) || !idSet.has(edge.target)) continue
    copiedEdges.push({
      sourceOrigId: edge.source,
      targetOrigId: edge.target,
      sourceHandle: String(edge.sourceHandle ?? ''),
      targetHandle: String(edge.targetHandle ?? ''),
      portType: edge.data?.portType ?? 'TEXT',
    })
  }

  return { nodes: copiedNodes, edges: copiedEdges }
}

export function materializeClipboard(
  nodes: FlowNode[],
  edges: FlowEdge[],
  buf: GraphClipboard,
  targetPos: { x: number; y: number },
): { nodes: FlowNode[]; edges: FlowEdge[]; createdIds: string[] } {
  const existingList = [...nodes]
  const idMap = new Map<string, string>()
  const groupCopies: FlowNode[] = []
  const otherCopies: FlowNode[] = []

  const ordered = [
    ...buf.nodes.filter((n) => n.data.kind === 'group'),
    ...buf.nodes.filter((n) => n.data.kind !== 'group'),
  ]

  const anchorX = Math.round(targetPos.x)
  const anchorY = Math.round(targetPos.y)

  for (const item of ordered) {
    const newId = nextNodeId(existingList)
    idMap.set(item.origId, newId)
    const mappedParent = item.parentOrigId ? idMap.get(item.parentOrigId) : undefined

    const copy: FlowNode = {
      id: newId,
      type: item.type,
      position: mappedParent
        ? { x: item.relX, y: item.relY }
        : { x: anchorX + item.relX, y: anchorY + item.relY },
      ...(mappedParent ? { parentNode: mappedParent } : {}),
      ...(mappedParent && item.extent ? { extent: item.extent } : {}),
      ...(item.data.kind === 'group' ? { dragHandle: '.group-drag-handle' } : {}),
      ...(item.data.kind === 'group' && item.style
        ? { style: typeof item.style === 'object' ? { ...item.style } : item.style }
        : {}),
      ...(item.zIndex !== undefined ? { zIndex: item.zIndex } : {}),
      data: resetClonedNodeData(item.data),
    }
    existingList.push(copy)
    if (copy.data.kind === 'group') groupCopies.push(copy)
    else otherCopies.push(copy)
  }

  const newEdges: FlowEdge[] = []
  let edgeSeq = 0
  for (const edge of buf.edges) {
    const mappedSource = idMap.get(edge.sourceOrigId)
    const mappedTarget = idMap.get(edge.targetOrigId)
    if (!mappedSource || !mappedTarget) continue
    const edgeId = `e-${mappedSource}-${edge.sourceHandle}-${mappedTarget}-${edge.targetHandle}-${Date.now().toString(36)}-${++edgeSeq}`
    newEdges.push(
      makeEdge(
        edgeId,
        {
          source: mappedSource,
          target: mappedTarget,
          sourceHandle: edge.sourceHandle,
          targetHandle: edge.targetHandle,
        },
        edge.portType,
      ),
    )
  }

  const prevGroups = nodes.filter((n) => n.data.kind === 'group')
  const prevOthers = nodes.filter((n) => n.data.kind !== 'group')
  return {
    nodes: [...prevGroups, ...groupCopies, ...prevOthers, ...otherCopies],
    edges: newEdges.length > 0 ? [...edges, ...newEdges] : edges,
    createdIds: [...groupCopies, ...otherCopies].map((n) => n.id),
  }
}

export function duplicateSubgraph(
  nodes: FlowNode[],
  edges: FlowEdge[],
  ids: string[],
): { nodes: FlowNode[]; edges: FlowEdge[]; createdIds: string[] } | null {
  const idSet = expandIdsWithGroupChildren(nodes, ids)
  const targets = nodes.filter((n) => idSet.has(n.id))
  if (targets.length === 0) return null

  const ordered = [
    ...targets.filter((n) => n.data.kind === 'group'),
    ...targets.filter((n) => n.data.kind !== 'group'),
  ]
  const isSinglePlainNode = ordered.length === 1 && ordered[0].data.kind !== 'group'

  const existingList = [...nodes]
  const idMap = new Map<string, string>()
  const groupCopies: FlowNode[] = []
  const otherCopies: FlowNode[] = []

  for (const src of ordered) {
    const newId = nextNodeId(existingList)
    idMap.set(src.id, newId)

    const mappedParent = src.parentNode ? idMap.get(src.parentNode) : undefined
    let pos = isSinglePlainNode
      ? { x: src.position.x + 48, y: src.position.y + 64 }
      : { x: src.position.x + 56, y: src.position.y + 56 }
    if (mappedParent) {
      pos = { x: src.position.x, y: src.position.y }
    } else if (src.parentNode && !isSinglePlainNode) {
      const parent = nodes.find((n) => n.id === src.parentNode)
      pos = {
        x: (parent?.position.x ?? 0) + src.position.x + 56,
        y: (parent?.position.y ?? 0) + src.position.y + 56,
      }
    }

    const titleOverride =
      src.data.kind === 'group' || isSinglePlainNode ? `${src.data.title} 副本` : undefined

    const copy: FlowNode = {
      id: newId,
      type: src.type,
      position: pos,
      ...(src.data.kind === 'group' ? { dragHandle: '.group-drag-handle' } : {}),
      ...(mappedParent ? { parentNode: mappedParent } : {}),
      ...(mappedParent && src.extent ? { extent: src.extent } : {}),
      ...(src.data.kind === 'group' && src.style
        ? { style: typeof src.style === 'object' ? { ...src.style } : src.style }
        : {}),
      ...(src.zIndex !== undefined ? { zIndex: src.zIndex } : {}),
      data: resetClonedNodeData(src.data, titleOverride),
    }
    existingList.push(copy)
    if (copy.data.kind === 'group') groupCopies.push(copy)
    else otherCopies.push(copy)
  }

  const newEdges: FlowEdge[] = []
  let edgeSeq = 0
  for (const edge of edges) {
    const mappedSource = idMap.get(edge.source)
    const mappedTarget = idMap.get(edge.target)
    if (!mappedSource || !mappedTarget) continue
    const sourceHandle = String(edge.sourceHandle ?? '')
    const targetHandle = String(edge.targetHandle ?? '')
    const edgeId = `e-${mappedSource}-${sourceHandle}-${mappedTarget}-${targetHandle}-${Date.now().toString(36)}-${++edgeSeq}`
    const portType: PortType = edge.data?.portType ?? 'TEXT'
    newEdges.push(
      makeEdge(
        edgeId,
        { source: mappedSource, target: mappedTarget, sourceHandle, targetHandle },
        portType,
      ),
    )
  }

  const prevGroups = nodes.filter((n) => n.data.kind === 'group')
  const prevOthers = nodes.filter((n) => n.data.kind !== 'group')
  return {
    nodes: [...prevGroups, ...groupCopies, ...prevOthers, ...otherCopies],
    edges: newEdges.length > 0 ? [...edges, ...newEdges] : edges,
    createdIds: [...groupCopies, ...otherCopies].map((n) => n.id),
  }
}
