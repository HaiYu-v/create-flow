import { isPreviewWorkNodeKind } from '@/data/previewWorkPlatforms'
import { isDynamicNode, NODE_DEFS } from '@/data/nodeDefs'
import { buildTunerModePayload } from './tunerPayload'
import { exposedInputKeysOfNode, parseMultiInputItems } from '@/utils/multiInputHelper'
import type { FlowEdge, FlowNode } from '@/types/graph'
import type { PlanLink, PlanStep, PlanValue } from '@/types/plan'
import { buildWorkbenchSceneFromCardList, parseCardListData } from '@/utils/cardListSchema'
import { formatCliMessagesJson } from '@/utils/cliChatHistory'
import { shotsToCanvasBoard } from '@/utils/canvasBridge'
import type { CanvasShotItem } from '@/utils/motionCanvasRuntime'
import { outputPortId, outputPortLabel } from './portResolver'

/** 连线只能读取已发出的值。节点自己的预览和手动输出使用 collectNodeResult。 */
export function collectCachedOutputs(node: FlowNode): Record<string, string> {
  if (node.data.inputSnapshot) return node.data.inputSnapshot
  if (isDynamicNode(node.data.kind)) return { ...node.data.releasedOutputs }
  if (node.data.kind === 'text-input') return { ...node.data.outputs }
  return collectNodeResult(node)
}

export function hasNodeResult(node: FlowNode, outputs = collectNodeResult(node)) {
  const ports = NODE_DEFS[node.data.kind]?.outputs ?? []
  if (!node.data.kind.startsWith('plugin:') && !ports.some((port) => port.type !== 'TOOL' && port.type !== 'CONFIG')) {
    return false
  }
  return Object.entries(outputs).some(
    ([key, value]) => !key.startsWith('__') && typeof value === 'string' && value.trim(),
  )
}

export function collectNodeResult(node: FlowNode): Record<string, string> {
  const out: Record<string, string> = node.data.kind === 'text-input' ? {} : { ...node.data.outputs }
  if (node.data.preview && !out.IMAGE) out.IMAGE = node.data.preview
  if (node.data.previewText && !out.TEXT) out.TEXT = node.data.previewText
  if (
    (node.data.kind === 'preview' ||
      node.data.kind === 'json-preview' ||
      isPreviewWorkNodeKind(node.data.kind)) &&
    !out.OUT
  ) {
    const val = out.VIDEO || out.IMAGE || out.AUDIO || out.JSON || out.TEXT
    if (val) out.OUT = val
  }
  // 对于可直接编辑的输入/数据节点，始终以当前 widget 最新编辑内容为准，覆盖历史运行缓存
  if (node.data.kind === 'canvas-editor') {
    out.timeline = String(node.data.widgets?.timelineJson || NODE_DEFS['canvas-editor'].widgets[0].default)
    const liveVideo = String(node.data.widgets?.videoUrl ?? '').trim()
    if (liveVideo) out.VIDEO = liveVideo
  }
  if (node.data.kind === 'text-input') {
    const rawItems = String(node.data.widgets?.items ?? '').trim()
    let fromItems = ''
    if (rawItems) {
      try {
        const parsed = JSON.parse(rawItems) as unknown
        if (Array.isArray(parsed)) {
          fromItems = parsed
            .map((x) =>
              typeof x === 'string'
                ? x.trim()
                : x && typeof x === 'object'
                  ? String((x as { text?: unknown; content?: unknown }).text ?? (x as { content?: unknown }).content ?? '').trim()
                  : '',
            )
            .filter(Boolean)
            .join('\n\n')
        }
      } catch {
        /* ignore */
      }
    }
    const liveText = String(node.data.widgets?.text ?? '') || fromItems
    if (liveText) out.TEXT = liveText
    else delete out.TEXT
  }
  if (node.data.kind === 'subtitle-asr') {
    const srt = String(node.data.widgets?.srtText ?? '').trim()
    if (srt) {
      out.SRT = srt
      out.TEXT = srt
    } else {
      delete out.SRT
      delete out.TEXT
    }
  }
  if (node.data.kind === 'text-tree') {
    const rawJson = String(node.data.widgets?.treeJson ?? '').trim()
    out.JSON = '[]'
    let md = ''
    if (rawJson) {
      try {
        interface TreeItem {
          title?: string
          content?: string
          children?: TreeItem[]
        }
        const parsed = JSON.parse(rawJson) as unknown
        const renderMd = (list: TreeItem[], depth = 1): string[] => {
          const lines: string[] = []
          for (const item of list) {
            if (!item || typeof item !== 'object') continue
            const hashes = '#'.repeat(Math.min(6, depth))
            if (item.title?.trim()) lines.push(`${hashes} ${item.title.trim()}`)
            if (item.content?.trim()) lines.push(item.content.trim())
            if (Array.isArray(item.children) && item.children.length > 0) {
              lines.push(...renderMd(item.children, depth + 1))
            }
          }
          return lines
        }
        if (Array.isArray(parsed)) {
          out.JSON = JSON.stringify(parsed, null, 2)
          md = renderMd(parsed as TreeItem[]).join('\n\n').trim()
        }
      } catch {
        /* ignore */
      }
    }
    if (md) {
      out.TEXT = md
      out.OUT = md
    } else {
      delete out.TEXT
      delete out.OUT
    }
  }
  if (node.data.kind === 'system-prompt') {
    const content = String(node.data.widgets?.content ?? '').trim()
    if (content) {
      out.TEXT = content
      out.OUT = content
    } else {
      delete out.TEXT
      delete out.OUT
    }
  }
  if (node.data.kind === 'cli-client') {
    const historyOut = formatCliMessagesJson(node.data.widgets?.messagesJson)
    if (historyOut) {
      out.OUT = historyOut
      out.TEXT = historyOut
    } else {
      const mcpOut = String(node.data.widgets?.mcpOutput ?? '').trim()
      if (mcpOut) {
        if (!out.OUT) out.OUT = mcpOut
        if (!out.TEXT) out.TEXT = mcpOut
      } else {
        delete out.OUT
        delete out.TEXT
      }
    }
  }
  if (node.data.kind === 'image-input') {
    const file = String(node.data.widgets?.file ?? '').trim()
    if (file) out.IMAGE = file
    else delete out.IMAGE
  }
  if (node.data.kind === 'pdf-input') {
    const text = String(node.data.widgets?.text ?? '').trim()
    if (text) out.TEXT = text
    else delete out.TEXT
  }
  if (node.data.kind === 'storyboard') {
    const items = String(node.data.widgets?.items ?? '').trim()
    if (items) out.ITEMS_JSON = items
  }
  if (node.data.kind === 'card-list') {
    const raw = String(node.data.widgets?.cardListJson ?? '').trim()
    if (raw) {
      const parsed = parseCardListData(raw)
      if (parsed.cards.length > 0) {
        const schemaStr = JSON.stringify(buildWorkbenchSceneFromCardList(parsed), null, 2)
        out.schema = schemaStr
        out.TEXT = schemaStr
      }
    }
  }
  if (node.data.kind === 'canvas-storyboard') {
    const video = String(node.data.widgets?.videoUrl ?? '').trim()
    const html = String(node.data.widgets?.htmlUrl ?? '').trim()
    if (video) out.VIDEO = video
    if (html) out.HTML = html
    const rawItems = String(node.data.widgets?.items ?? '').trim()
    if (rawItems) {
      try {
        const parsed = JSON.parse(rawItems) as CanvasShotItem[]
        if (Array.isArray(parsed) && parsed.length > 0) {
          const aspect = String(node.data.widgets?.aspectRatio ?? '')
          const aspectResMap: Record<string, string> = {
            '16:9': '1920x1080',
            '4:3': '1440x1080',
            '3:4': '1080x1440',
            '9:16': '1080x1920',
          }
          const resolution =
            aspectResMap[aspect] || String(node.data.widgets?.resolution ?? '1920x1080')
          out.timeline = JSON.stringify(
            shotsToCanvasBoard({
              title: node.data.title || '分镜-canvas',
              sourceNodeId: node.id,
              items: parsed,
              aspectRatio: aspect || undefined,
              resolution,
              fps: Number(node.data.widgets?.fps ?? 30) || 30,
              background: String(node.data.widgets?.background ?? '') || undefined,
              bgmUrl: String(node.data.widgets?.bgmUrl ?? '') || undefined,
              bgmVolume: Number(node.data.widgets?.bgmVolume ?? 0.22),
              sfxVolume: Number(node.data.widgets?.sfxVolume ?? 0.6),
              subtitleGapMs: Number(node.data.widgets?.subtitleGapMs ?? 200),
            }),
          )
          out.shots = JSON.stringify(parsed, null, 2)
        }
      } catch {
        /* ignore invalid items JSON */
      }
    }
  }
  if (node.data.kind === 'text-input' || node.data.kind === 'image-input') {
    const items = parseMultiInputItems(node.data.widgets?.items)
    if (items.length >= 2) {
      const base = node.data.title.trim() || node.id
      const kvMap: Record<string, string> = {}
      items.forEach((it, idx) => {
        const k = it.key.trim() || `${base}_${idx + 1}`
        kvMap[k] = it.value
        out[k] = it.value
      })
      if (node.data.kind === 'text-input') {
        out.TEXT = JSON.stringify(kvMap, null, 2)
      } else if (node.data.kind === 'image-input') {
        const firstImg = items.find((it) => it.value.trim())?.value ?? ''
        if (firstImg) out.IMAGE = firstImg
        out.IMAGES_JSON = JSON.stringify(kvMap)
      }
    }
  }
  if (node.data.kind.startsWith('plugin:')) {
    const rawSaved = String(node.data.widgets?.__pluginOutputs ?? '').trim()
    if (rawSaved) {
      try {
        const parsed = JSON.parse(rawSaved) as Record<string, unknown>
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && v.trim()) out[k] = v
        }
      } catch {
        /* ignore */
      }
    }
  }
  return out
}

export function buildStepForNode(
  node: FlowNode,
  byId: Map<string, FlowNode>,
  edges: FlowEdge[],
): PlanStep | null {
  const def = NODE_DEFS[node.data.kind]
  if (!def) return null

  const params: Record<string, PlanValue> = {}
  for (const widget of def.widgets) {
    const raw = node.data.widgets?.[widget.key]
    params[widget.key] = raw === undefined || raw === null ? widget.default : raw
  }
  if (node.data.widgets) {
    for (const [k, v] of Object.entries(node.data.widgets)) {
      if (!(k in params) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
        params[k] = v
      }
    }
  }

  const inputs: Record<string, PlanLink> = {}
  const promptInputMeta: Array<{
    inputKey: string
    label: string
    portType: string
    sourceKind: string
    sourcePort: string
  }> = []
  for (const edge of edges) {
    if (edge.target !== node.id) continue
    const source = byId.get(edge.source)
    if (!source) continue
    const link: PlanLink = [edge.source, outputPortId(source, edge.sourceHandle)]

    // Dynamic per-shot prompt handles on storyboard nodes (`shot-<rowId>`).
    if (node.data.kind === 'storyboard' && edge.targetHandle?.startsWith('shot-')) {
      inputs[edge.targetHandle] = link
      continue
    }

    const port = def.inputs.find((item) => item.id === edge.targetHandle)
    if (!port) continue
    if (port.multiple) {
      const baseSlotKey = `${port.id}#${edge.source}`
      const slotKey = inputs[baseSlotKey] ? `${baseSlotKey}#${link[1]}` : baseSlotKey
      inputs[slotKey] = link
      const key = source.data.title.trim() || source.id
      const portLbl = outputPortLabel(source, edge.sourceHandle)
      const combinedKey = `${key}-${portLbl}`
      const sameSourceCount = edges.filter(
        (e) => e.target === node.id && e.source === edge.source,
      ).length
      if (sameSourceCount >= 2) {
        inputs[combinedKey] = link
      } else if (key !== port.id) {
        inputs[key] = link
        inputs[combinedKey] = link
      }
      if (
        (node.data.kind === 'agent' || node.data.kind === 'chat-agent') &&
        (port.id === 'prompt' || port.id === 'message')
      ) {
        const srcDef = NODE_DEFS[source.data.kind]
        const srcPortDef = srcDef?.outputs.find((o) => o.id === link[1])
        promptInputMeta.push({
          inputKey: slotKey,
          label: key,
          portType: srcPortDef?.type ?? 'MEDIA',
          sourceKind: source.data.kind,
          sourcePort: link[1],
        })
      }
      if (source.data.kind === 'text-input' || source.data.kind === 'image-input') {
        const multiItems = parseMultiInputItems(source.data.widgets?.items)
        if (multiItems.length >= 2) {
          for (const itemKey of exposedInputKeysOfNode(source)) {
            if (itemKey && itemKey !== port.id) {
              inputs[itemKey] = [edge.source, itemKey]
            }
          }
        }
      }
      if (!inputs[port.id]) {
        inputs[port.id] = link
      }
    } else {
      inputs[port.id] = link
    }
  }
  if (node.data.kind === 'json-builder') {
    const ids = new Set(Object.values(inputs).map(([id]) => id))
    params.__sourceTitles = JSON.stringify(Object.fromEntries(
      [...ids].map((id) => [id, byId.get(id)?.data.title.trim() || id]),
    ))
  }
  if (promptInputMeta.length > 0) {
    params.__inputMetaJson = JSON.stringify(promptInputMeta)
  }
  // JSON 预览开启缓存模式时：把当前已有数据传给后端执行器，重跑流水线时不清空旧数据并增量追加
  if (node.data.kind === 'json-preview' && node.data.widgets?.cacheMode === true) {
    params.cacheMode = true
    const existing = String(
      node.data.previewText ?? node.data.outputs?.JSON ?? node.data.outputs?.OUT ?? '',
    ).trim()
    if (existing) {
      params.__existingCacheJson = existing
    }
  }

  // 提示词调优组件：序列化所连子智能体内置记忆与版本快照，供工作流/子智能体调用时完整装载调优工具
  if (node.data.kind === 'prompt-tuner') {
    params.__tunerModeJson = JSON.stringify(buildTunerModePayload(Array.from(byId.values()), edges, node.id))
  }

  const isLocked = node.data.locked === true
  const cachedOutputs = isLocked ? collectCachedOutputs(node) : {}
  const hasCachedOutputs = Object.keys(cachedOutputs).length > 0
  return {
    id: node.id,
    type: node.data.kind,
    title: node.data.title,
    executor: node.data.executor ?? 'auto',
    ...(isLocked && hasCachedOutputs ? { locked: true, cachedOutputs } : {}),
    params,
    inputs,
  }
}

