import { isDynamicNode, isStaticNode } from '@/data/nodeDefs'
import { isNonDataFlowEdge, outputPortId, topologicalOrder } from '@/mappers/portResolver'
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import { renderPromptTemplateLive } from '@/mappers/agentToolMapper'
import type { FlowEdge, FlowNode } from '@/types/graph'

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

function syncStaticNodeOutput(
  node: FlowNode,
  nodes: FlowNode[],
  edges: FlowEdge[],
  byId: Map<string, FlowNode>,
): boolean {
  const kind = node.data.kind

  // 1. 提示词模板：实时渲染并缓存 TEXT / previewText
  if (kind === 'prompt-template') {
    const nextText = renderPromptTemplateLive(node, nodes, edges)
    const prevOut = node.data.outputs?.TEXT ?? ''
    if (prevOut === nextText && (node.data.previewText ?? '') === nextText) return false
    node.data.outputs = { ...(node.data.outputs ?? {}), TEXT: nextText }
    node.data.previewText = nextText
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
    const isBranchPort =
      outPort.startsWith('qj-branch-') ||
      outPort.startsWith('jev-branch-') ||
      outPort === 'PASSED' ||
      outPort === 'FAILED'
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
                src.data.preview ??
                src.data.previewText ??
                '',
            ).trim()

    if (!unified) return false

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
    const inEdge = edges.find(
      (e) => e.target === node.id && !isNonDataFlowEdge(e, byId),
    )
    if (!inEdge) return false
    const src = byId.get(inEdge.source)
    if (!src) return false
    const srcCached = collectCachedOutputs(src)
    const outPort = outputPortId(src, inEdge.sourceHandle)
    const isBranchPort =
      outPort.startsWith('qj-branch-') ||
      outPort.startsWith('jev-branch-') ||
      outPort === 'PASSED' ||
      outPort === 'FAILED'
    const raw = isBranchPort
      ? String(srcCached[outPort] ?? '').trim()
      : String(
          srcCached[outPort] ?? srcCached.JSON ?? srcCached.TEXT ?? srcCached.OUT ?? src.data.previewText ?? '',
        ).trim()
    if (!raw) return false
    if (node.data.outputs?.JSON === raw && node.data.previewText === raw) return false
    node.data.outputs = { ...(node.data.outputs ?? {}), JSON: raw, OUT: raw }
    node.data.previewText = raw
    return true
  }

  // 4. 输入/数据类静态源节点：同步其最新编辑值到 outputs（便于后续节点读取）
  if (kind === 'text-input' || kind === 'image-input' || kind === 'system-prompt' || kind === 'text-tree') {
    const fresh = collectCachedOutputs(node)
    const prev = node.data.outputs ?? {}
    let changed = false
    for (const [k, v] of Object.entries(fresh)) {
      if (prev[k] !== v) {
        changed = true
        break
      }
    }
    if (!changed) return false
    node.data.outputs = { ...prev, ...fresh }
    if (fresh.TEXT !== undefined) node.data.previewText = fresh.TEXT
    if (fresh.IMAGE !== undefined) node.data.preview = fresh.IMAGE
    return true
  }

  return false
}

/**
 * 静态组件串行级联传播：
 * 从变更节点出发，沿数据流边按拓扑顺序串行刷新后续未锁定的静态节点，遇到动态节点立刻停下。
 */
export function propagateStaticCascade(
  nodes: FlowNode[],
  edges: FlowEdge[],
  startNodeIds?: string[],
): string[] {
  if (nodes.length === 0) return []
  const byId = new Map(nodes.map((n) => [n.id, n]))

  // 构造数据流邻接表（排除 TOOL / CONFIG 非数据流边）
  const outgoing = new Map<string, string[]>()
  for (const edge of edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue
    if (isNonDataFlowEdge(edge, byId)) continue
    const list = outgoing.get(edge.source) ?? []
    if (!list.includes(edge.target)) list.push(edge.target)
    outgoing.set(edge.source, list)
  }

  // 确定可达的静态节点集合：从 startNodeIds 出发，仅穿过未锁定的静态节点，遇到动态节点即停
  const reachableStatic = new Set<string>()
  const queue: string[] = []

  if (startNodeIds && startNodeIds.length > 0) {
    for (const id of startNodeIds) {
      const n = byId.get(id)
      if (!n) continue
      if (isStaticNode(n.data.kind) && n.data.locked !== true) {
        reachableStatic.add(id)
      }
      // 无论起点是静态还是动态（如动态节点刚执行完），都要继续往它的下游静态节点传播
      for (const nextId of outgoing.get(id) ?? []) {
        queue.push(nextId)
      }
    }
  } else {
    for (const n of nodes) {
      if (isStaticNode(n.data.kind) && n.data.locked !== true) {
        reachableStatic.add(n.id)
      }
    }
  }

  while (queue.length > 0) {
    const curId = queue.shift()!
    if (reachableStatic.has(curId)) continue
    const curNode = byId.get(curId)
    if (!curNode) continue
    // 遇到动态节点或已锁定节点：立刻停下，不继续往其下游传播
    if (isDynamicNode(curNode.data.kind) || curNode.data.locked === true) continue
    reachableStatic.add(curId)
    for (const nextId of outgoing.get(curId) ?? []) {
      if (!reachableStatic.has(nextId)) queue.push(nextId)
    }
  }

  if (reachableStatic.size === 0) return []

  // 按拓扑顺序串行刷新
  const { order } = topologicalOrder(nodes, edges)
  const updatedIds: string[] = []
  for (const id of order) {
    if (!reachableStatic.has(id)) continue
    const node = byId.get(id)
    if (!node) continue
    if (syncStaticNodeOutput(node, nodes, edges, byId)) {
      updatedIds.push(id)
    }
  }
  return updatedIds
}
