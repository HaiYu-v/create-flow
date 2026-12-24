import { isDynamicNode } from '@/data/nodeDefs'
import { extractEmbeddedJson } from '@/utils/extractJson'
import {
  dedupeJsonValueByUniqueKeys,
  mergeArraysWithUniqueKeys,
  normalizeArtifactRefsInJson,
  normalizeArtifactRefsInString,
  parseVisualConfigUniqueKeys,
} from '@/utils/jsonPreviewHelper'
import { isBranchOutput, isNonDataFlowEdge, outputPortId, topologicalOrder } from '@/mappers/portResolver'
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import { renderPromptTemplateLive } from '@/mappers/agentToolMapper'
import { buildJsonFromBuilderNode } from '@/utils/jsonBuilder'
import type { FlowEdge, FlowNode, QueuedNodeInput } from '@/types/graph'

function isSingleImageToken(raw: string): boolean {
  const t = raw.trim()
  if (!t || /\s/.test(t)) return false
  const low = t.toLowerCase()
  const clean = low.split(/[?#]/)[0]
  return (
    low.startsWith('data:image/') ||
    /^(?:https?:\/\/[^\s]+)?\/api\/media\/(?:ima|img)-[a-z0-9_-]+$/i.test(clean) ||
    /\.(png|jpg|jpeg|webp|gif|svg|bmp|avif)$/.test(clean)
  )
}

function isSingleVideoToken(raw: string): boolean {
  const t = raw.trim()
  if (!t || /\s/.test(t)) return false
  const low = t.toLowerCase()
  const clean = low.split(/[?#]/)[0]
  return (
    low.startsWith('data:video/') ||
    /^(?:https?:\/\/[^\s]+)?\/api\/media\/vid-[a-z0-9_-]+$/i.test(clean) ||
    /\.(mp4|webm|mov|m4v)$/.test(clean)
  )
}

function isSingleAudioToken(raw: string): boolean {
  const t = raw.trim()
  if (!t || /\s/.test(t)) return false
  const low = t.toLowerCase()
  const clean = low.split(/[?#]/)[0]
  return (
    low.startsWith('data:audio/') ||
    /^(?:https?:\/\/[^\s]+)?\/api\/media\/aud-[a-z0-9_-]+$/i.test(clean) ||
    /\.(mp3|wav|ogg|m4a|flac)$/.test(clean)
  )
}

function isSingleHtmlToken(raw: string): boolean {
  const t = raw.trim()
  if (!t || /\s/.test(t)) return false
  const low = t.toLowerCase()
  const clean = low.split(/[?#]/)[0]
  return (
    /^(?:https?:\/\/[^\s]+)?\/api\/media\/htm-[a-z0-9_-]+$/i.test(clean) ||
    /\.html?$/.test(clean)
  )
}

function formatIncomingJson(node: FlowNode, raw: string) {
  let finalVal = raw
  // 每次接收时自动从混杂文本中提取合法 JSON，确保 JSON 预览始终展示表格
  const extractedIncoming = extractEmbeddedJson(raw)
  if (extractedIncoming.ok) {
    finalVal = extractedIncoming.formatted
  }
  const cfgRaw = String(node.data.widgets?.visualConfig ?? '').trim()
  if (cfgRaw) {
    try {
      const cfg = JSON.parse(cfgRaw) as {
        locked?: unknown
        selectedFields?: unknown
        fieldLabels?: Record<string, string>
      }
      const lockedFields =
        cfg?.locked === true && Array.isArray(cfg.selectedFields)
          ? cfg.selectedFields.map((f) => (typeof f === 'string' ? f.trim() : '')).filter(Boolean)
          : []
      if (lockedFields.length > 0) {
        const parsedVal = JSON.parse(finalVal) as unknown
        if (Array.isArray(parsedVal)) {
          const allowedTopKeys = new Set(lockedFields.map((f) => f.split('.')[0]))
          let matchedAny = false
          let hadObj = false
          const extraKeys = new Set<string>()
          const filteredArr = parsedVal.map((item) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) return item
            hadObj = true
            const obj: Record<string, unknown> = {}
            for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
              if (allowedTopKeys.has(k)) {
                obj[k] = v
                matchedAny = true
              } else {
                extraKeys.add(k)
              }
            }
            return obj
          })
          if (hadObj && !matchedAny && extraKeys.size > 0) {
            node.data.state = 'error'
            node.data.error = `已锁定字段，禁止新增列（上游字段 ${Array.from(extraKeys).slice(0, 5).join('、')} 不在锁定列中）`
            return undefined
          }
          finalVal = JSON.stringify(filteredArr, null, 2)
        }
      }
    } catch {
      /* ignore non-json or malformed config */
    }
  }
  // 按唯一键自动去重（支持单字段或多字段联合唯一键）
  const { uniqueKeys, sourcePath } = parseVisualConfigUniqueKeys(cfgRaw)
  if (uniqueKeys.length > 0) {
    try {
      const parsedForDedup = normalizeArtifactRefsInJson(JSON.parse(finalVal) as unknown)
      const deduped = dedupeJsonValueByUniqueKeys(parsedForDedup, uniqueKeys, sourcePath)
      finalVal = JSON.stringify(deduped.value, null, 2)
    } catch {
      finalVal = normalizeArtifactRefsInString(finalVal)
    }
  }
  // JSON 预览开启缓存模式时：保留已有缓存并增量追加去重，不覆盖清空旧数据
  if (node.data.widgets?.cacheMode === true) {
    const existingRaw = String(node.data.previewText ?? '').trim()
    if (existingRaw) {
      try {
        const existingParsed = normalizeArtifactRefsInJson(JSON.parse(existingRaw) as unknown)
        const incomingParsed = normalizeArtifactRefsInJson(JSON.parse(finalVal) as unknown)
        if (Array.isArray(existingParsed) && Array.isArray(incomingParsed)) {
          const { items: merged } = mergeArraysWithUniqueKeys(
            existingParsed,
            incomingParsed,
            uniqueKeys,
          )
          finalVal = JSON.stringify(normalizeArtifactRefsInJson(merged), null, 2)
        }
      } catch {
        /* fallback to finalVal */
      }
    }
  }
  return normalizeArtifactRefsInString(finalVal)
}

function syncStaticNodeOutput(
  node: FlowNode,
  nodes: FlowNode[],
  edges: FlowEdge[],
  byId: Map<string, FlowNode>,
  emitted: boolean,
): boolean {
  const kind = node.data.kind

  // 1. 提示词模板：实时渲染并更新当前 TEXT / previewText
  if (kind === 'prompt-template') {
    const nextText = renderPromptTemplateLive(node, nodes, edges)
    const prevKeys = Object.keys(node.data.outputs ?? {})
    const prevOut = node.data.outputs?.TEXT ?? ''
    if (prevKeys.length === 1 && prevOut === nextText && (node.data.previewText ?? '') === nextText) return false
    node.data.outputs = nextText ? { TEXT: nextText } : undefined
    node.data.preview = undefined
    node.data.previewText = nextText || undefined
    return true
  }

  // 1b. JSON 组装：按树结构与勾选重构 JSON 输出
  if (kind === 'json-builder') {
    const { json } = buildJsonFromBuilderNode(node, nodes, edges, byId)
    const prevOut = node.data.outputs?.JSON ?? ''
    if (prevOut === json && (node.data.previewText ?? '') === json) return false
    node.data.outputs = json ? { JSON: json, OUT: json, TEXT: json } : undefined
    node.data.preview = undefined
    node.data.previewText = json || undefined
    return true
  }

  // 2. 预览节点：透传直连上游最新输出（支持文本 / 图片 / 多图 / 视频 / 音频 / HTML）
  if (kind === 'preview') {
    const inEdge = edges.find(
      (e) => e.target === node.id && !isNonDataFlowEdge(e, byId),
    )
    if (!inEdge) return false
    const src = byId.get(inEdge.source)
    if (!src) return false

    const srcCached = collectCachedOutputs(src)
    const outPort = outputPortId(src, inEdge.sourceHandle)
    const isBranchPort = isBranchOutput(outPort)
    const unified =
      src.data.kind === 'prompt-template'
        ? renderPromptTemplateLive(src, nodes, edges)
        : isBranchPort
          ? String(srcCached[outPort] ?? '').trim()
          : String(
              srcCached[outPort] ??
                srcCached.VIDEO ??
                srcCached.IMAGE ??
                srcCached.AUDIO ??
                srcCached.HTML ??
                srcCached.TEXT ??
                srcCached.JSON ??
                srcCached.OUT ??
                '',
            ).trim()

    if (!unified) {
      if (!node.data.outputs && !node.data.preview && !node.data.previewText) return false
      node.data.outputs = undefined
      node.data.preview = undefined
      node.data.previewText = undefined
      return true
    }

    let image = ''
    let images: string[] = []
    let video = ''
    let audio = ''
    let html = ''
    let text = ''

    const lines = unified
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)

    if (lines.length > 1 && lines.every((l) => isSingleImageToken(l))) {
      images = lines
      image = lines[0]
    } else if (isSingleVideoToken(unified)) {
      video = unified
    } else if (isSingleAudioToken(unified)) {
      audio = unified
    } else if (isSingleHtmlToken(unified)) {
      html = unified
    } else if (isSingleImageToken(unified)) {
      image = unified
    } else {
      text = unified
    }

    const nextOutputs: Record<string, string> = { OUT: unified }
    if (image) nextOutputs.IMAGE = image
    if (images.length > 0) nextOutputs.IMAGES = JSON.stringify(images)
    if (video) nextOutputs.VIDEO = video
    if (audio) nextOutputs.AUDIO = audio
    if (html) nextOutputs.HTML = html
    if (text) nextOutputs.TEXT = text

    const prevSig = JSON.stringify({
      o: node.data.outputs ?? {},
      p: node.data.preview ?? '',
      t: node.data.previewText ?? '',
    })
    const nextPreview = image || undefined
    const nextPreviewText = text || undefined
    const nextSig = JSON.stringify({
      o: nextOutputs,
      p: nextPreview ?? '',
      t: nextPreviewText ?? '',
    })
    if (prevSig === nextSig) return false

    node.data.outputs = nextOutputs
    node.data.preview = nextPreview
    node.data.previewText = nextPreviewText
    return true
  }

  // 3. JSON 预览：透传上游 JSON/文本到 outputs.JSON / OUT / previewText
  if (kind === 'json-preview') {
    const isCacheMode = node.data.widgets?.cacheMode === true
    const inEdge = edges.find(
      (e) => e.target === node.id && !isNonDataFlowEdge(e, byId),
    )
    if (!inEdge) return false
    const src = byId.get(inEdge.source)
    if (!src) return false
    const srcCached = collectCachedOutputs(src)
    const outPort = outputPortId(src, inEdge.sourceHandle)
    const isBranchPort = isBranchOutput(outPort)
    let raw = isBranchPort
      ? String(srcCached[outPort] ?? '').trim()
      : String(
          srcCached[outPort] ?? srcCached.JSON ?? srcCached.TEXT ?? srcCached.OUT ?? '',
        ).trim()
    if (!raw) {
      // 开启缓存模式时保留已有缓存数据；未开启缓存时随上游清空旧数据
      if (isCacheMode) return false
      if (!node.data.outputs && !node.data.preview && !node.data.previewText) return false
      node.data.outputs = undefined
      node.data.preview = undefined
      node.data.previewText = undefined
      return true
    }
    if (emitted) {
      const formatted = formatIncomingJson(node, raw)
      if (formatted === undefined) return false
      raw = formatted
      node.data.error = undefined
      node.data.state = 'done'
    } else if (isCacheMode && (node.data.previewText?.trim() || node.data.outputs?.JSON?.trim())) {
      return false
    }
    const prevKeys = Object.keys(node.data.outputs ?? {})
    if (
      prevKeys.length === 2 &&
      node.data.outputs?.JSON === raw &&
      node.data.outputs?.OUT === raw &&
      node.data.previewText === raw &&
      node.data.preview === undefined
    ) {
      return false
    }
    node.data.outputs = { JSON: raw, OUT: raw }
    node.data.preview = undefined
    node.data.previewText = raw
    return true
  }

  // 4. 输入/数据类静态源节点：同步其最新编辑值到 outputs（仅保留当前值，不合并旧键）
  if (
    kind === 'text-input' ||
    kind === 'image-input' ||
    kind === 'pdf-input' ||
    kind === 'system-prompt' ||
    kind === 'text-tree'
  ) {
    // 若文件输入节点已接入上游连线，不以本地空 widget 覆盖上游解析结果
    if (kind === 'pdf-input' && edges.some((e) => e.target === node.id && !isNonDataFlowEdge(e, byId))) {
      return false
    }
    const fresh = collectCachedOutputs(node)
    const prev = node.data.outputs ?? {}
    const freshKeys = Object.keys(fresh)
    const prevKeys = Object.keys(prev)
    let changed = freshKeys.length !== prevKeys.length
    if (!changed) {
      for (const k of freshKeys) {
        if (prev[k] !== fresh[k]) {
          changed = true
          break
        }
      }
    }
    const nextPreviewText = fresh.TEXT !== undefined ? fresh.TEXT : undefined
    const nextPreview = fresh.IMAGE !== undefined ? fresh.IMAGE : undefined
    if (!changed && node.data.previewText === nextPreviewText && node.data.preview === nextPreview) {
      return false
    }
    node.data.outputs = freshKeys.length > 0 ? { ...fresh } : undefined
    node.data.previewText = nextPreviewText
    node.data.preview = nextPreview
    return true
  }

  return false
}

const localKinds = new Set([
  'text-input', 'image-input', 'pdf-input', 'system-prompt', 'text-tree',
  'prompt-template', 'json-builder', 'preview', 'json-preview',
])

export function canRefreshLocally(kind: string) {
  return localKinds.has(kind)
}

export interface NodeInputTrigger {
  targetNodeId: string
  sources: QueuedNodeInput['sources']
}

/** 编辑和加载只刷新本地显示。真实输出才沿数据线触发处理，异步节点完成后再继续。 */
export function propagateStaticCascade(
  nodes: FlowNode[],
  edges: FlowEdge[],
  startNodeIds?: string[],
  outAsyncTriggers?: NodeInputTrigger[],
  options?: { release?: boolean; ports?: string[] },
) {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const starts = new Set(startNodeIds)
  const emitted = !!outAsyncTriggers && starts.size > 0
  const outgoing = new Map<string, FlowEdge[]>()
  for (const edge of edges) {
    const target = byId.get(edge.target)
    if (!target || isNonDataFlowEdge(edge, byId)) continue
    if (target.data.kind === 'agent' || target.data.kind === 'chat-agent') {
      if (edge.targetHandle !== 'message' && edge.targetHandle !== 'trigger') continue
    }
    const list = outgoing.get(edge.source) ?? []
    list.push(edge)
    outgoing.set(edge.source, list)
  }

  const incoming = new Map<string, QueuedNodeInput['sources']>()
  for (const id of topologicalOrder(nodes, edges).order) {
    const node = byId.get(id)!
    if (node.data.locked) continue
    const sources = incoming.get(id)
    const start = starts.has(id)
    if (starts.size && !start && !sources) continue
    if (start && emitted) {
      // 输出事件已经携带处理结果，动态节点仅能从手动输出入口放行。
      if (isDynamicNode(node.data.kind) && !options?.release) continue
    } else if (isDynamicNode(node.data.kind) || !canRefreshLocally(node.data.kind)) {
      if (emitted && sources) {
        outAsyncTriggers.push({ targetNodeId: id, sources })
      }
      continue
    } else {
      syncStaticNodeOutput(node, nodes, edges, byId, emitted)
      if (node.data.state === 'error') continue
    }
    if (!starts.size) continue
    const values = collectCachedOutputs(node)
    for (const edge of outgoing.get(id) ?? []) {
      const port = outputPortId(node, edge.sourceHandle)
      if (start && options?.ports && !options.ports.includes(port)) continue
      if (isBranchOutput(port) && !values[port]) continue
      const target = incoming.get(edge.target) ?? Object.create(null)
      if (emitted) {
        const value = values[port] ?? values.JSON ?? values.OUT ?? values.TEXT ??
          values.IMAGE ?? values.VIDEO ?? values.AUDIO
        if (!value?.trim()) continue
        const ports = target[id] ??= Object.create(null)
        ports[port] = value
      }
      incoming.set(edge.target, target)
    }
  }
}
