import { isDynamicNode, isStaticNode } from '@/data/nodeDefs'
import { isNonDataFlowEdge, outputPortId, topologicalOrder } from '@/mappers/portResolver'
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import { renderPromptTemplateLive } from '@/mappers/agentToolMapper'
import { buildJsonFromBuilderNode } from '@/utils/jsonBuilder'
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
    if (!raw) {
      // 开启缓存模式时保留已有缓存数据；未开启缓存时随上游清空旧数据
      if (isCacheMode) return false
      if (!node.data.outputs && !node.data.preview && !node.data.previewText) return false
      node.data.outputs = undefined
      node.data.preview = undefined
      node.data.previewText = undefined
      return true
    }
    // 开启缓存模式且已有缓存数据时，交由运行执行器做增量合并，避免静态级联直接覆盖旧缓存
    if (isCacheMode && (node.data.previewText?.trim() || node.data.outputs?.JSON?.trim())) {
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

/** 需要后端异步执行的静态节点集合（由静态级联统一发现并交由任务队列执行） */
const ASYNC_STATIC_NODE_KINDS = new Set<string>(['judge', 'agent'])

export function isAsyncStaticNode(kind: string): boolean {
  return ASYNC_STATIC_NODE_KINDS.has(kind)
}

export interface AsyncStaticTrigger {
  /** 被触发的目标节点 ID */
  targetNodeId: string
  /** 实际触发本次级联的上游输入源节点 ID 列表（紧邻 targetNodeId 的上游） */
  sourceNodeIds: string[]
}

/**
 * 静态组件串行级联传播：
 * 从变更节点出发，沿数据流边按拓扑顺序串行刷新后续未锁定的静态节点，遇到动态节点立刻停下。
 */
export function propagateStaticCascade(
  nodes: FlowNode[],
  edges: FlowEdge[],
  startNodeIds?: string[],
  outAsyncTriggers?: AsyncStaticTrigger[],
): string[] {
  if (nodes.length === 0) return []
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const startSet = new Set(startNodeIds ?? [])

  // 构造数据流邻接表（排除 TOOL / CONFIG 非数据流边；对 ReAct / 智能体仅认「消息」message / 兼容旧 trigger 端口）
  const outgoing = new Map<string, string[]>()
  const messageTargetIds = new Set<string>()
  for (const edge of edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue
    if (isNonDataFlowEdge(edge, byId)) continue
    const dst = byId.get(edge.target)
    const isAgentMsgTarget = dst?.data.kind === 'agent' || dst?.data.kind === 'chat-agent'
    if (isAgentMsgTarget) {
      if (edge.targetHandle !== 'message' && edge.targetHandle !== 'trigger') continue
      messageTargetIds.add(edge.target)
    }
    const list = outgoing.get(edge.source) ?? []
    if (!list.includes(edge.target)) list.push(edge.target)
    outgoing.set(edge.source, list)
  }

  // 确定可达的静态节点集合：从 startNodeIds 出发，仅穿过未锁定的静态节点，遇到动态节点即停
  // 同时记录每个被触发异步目标节点的实际直接上游源节点列表（用于多上游分别排队处理）
  const reachableStatic = new Set<string>()
  const triggerSourcesByTarget = new Map<string, string[]>()
  const recordTriggerSource = (targetId: string, sourceId: string) => {
    const list = triggerSourcesByTarget.get(targetId) ?? []
    if (!list.includes(sourceId)) {
      list.push(sourceId)
      triggerSourcesByTarget.set(targetId, list)
    }
  }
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
        recordTriggerSource(nextId, id)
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
    if (curNode.data.locked === true) continue
    // 智能体「消息」口被上游触发时加入异步触发集合，但不继续向其下游传播
    if (curNode.data.kind === 'chat-agent' && messageTargetIds.has(curId)) {
      reachableStatic.add(curId)
      continue
    }
    // 遇到其他动态节点：立刻停下，不继续往其下游传播
    if (isDynamicNode(curNode.data.kind)) continue
    reachableStatic.add(curId)
    // 异步静态节点（如判断器 / ReAct）需先等待执行完毕后再由其结果继续向下游传播
    if (ASYNC_STATIC_NODE_KINDS.has(curNode.data.kind)) continue
    for (const nextId of outgoing.get(curId) ?? []) {
      recordTriggerSource(nextId, curId)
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
    if (
      ASYNC_STATIC_NODE_KINDS.has(node.data.kind) ||
      (node.data.kind === 'chat-agent' && messageTargetIds.has(id))
    ) {
      // 仅在由上游触发（非初始全量加载、非编辑节点自身）时加入待异步执行列表
      if (outAsyncTriggers && startSet.size > 0 && !startSet.has(id)) {
        outAsyncTriggers.push({
          targetNodeId: id,
          sourceNodeIds: triggerSourcesByTarget.get(id) ?? [],
        })
      }
      continue
    }
    if (syncStaticNodeOutput(node, nodes, edges, byId)) {
      updatedIds.push(id)
    }
  }
  return updatedIds
}
