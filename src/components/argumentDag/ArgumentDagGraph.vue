<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ForceGraph, { type LinkObject, type NodeObject } from 'force-graph'
import { LocateFixed, Plus, Trash2 } from '@lucide/vue'
import {
  ARGUMENT_RELATION_META,
  ARGUMENT_ROLE_META,
  type ArgumentDagData,
  type ArgumentDagLink,
  type ArgumentNodeRole,
  type AtomicArgumentNode,
} from '@/types/argumentDag'

type DagLayoutMode = 'td' | 'lr' | 'radialout' | 'free'

interface FGNode extends NodeObject {
  id: string
  raw: AtomicArgumentNode
  __hitR?: number
  __labelW?: number
  __labelH?: number
}

interface FGLink extends LinkObject<FGNode> {
  id: string
  raw: ArgumentDagLink
  __curvature?: number
  __isTreeEdge?: boolean
  __controlPoints?: number[]
}

const props = defineProps<{
  dag: ArgumentDagData
  selectedId: string | null
  compact?: boolean
  pickerMode?: boolean
}>()

const emit = defineEmits<{
  (e: 'select', nodeId: string | null): void
  (e: 'dblclick-node', nodeId: string): void
  (e: 'add-root'): void
  (e: 'clear'): void
}>()

const containerRef = ref<HTMLDivElement | null>(null)
const layoutMode = ref<DagLayoutMode>('td')
let graphInstance: ForceGraph<FGNode, FGLink> | null = null
let resizeObserver: ResizeObserver | null = null
let fitTimer: ReturnType<typeof setTimeout> | null = null
let hoveredId: string | null = null
let pointerDownPos: { x: number; y: number } | null = null
let cleanupPointerListeners: (() => void) | null = null

const LAYOUT_OPTIONS: Array<{ value: DagLayoutMode; label: string }> = [
  { value: 'td', label: '树形' },
  { value: 'lr', label: '横向' },
  { value: 'radialout', label: '径向' },
  { value: 'free', label: '自由' },
]

function isLightTheme(): boolean {
  return document.documentElement.classList.contains('theme-light')
}

function nodeDotRadius(role: ArgumentNodeRole): number {
  if (role === 'root') return 15
  if (role === 'claim' || role === 'conclusion') return 10.5
  return 8.5
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.lineTo(x + w - rr, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr)
  ctx.lineTo(x + w, y + h - rr)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h)
  ctx.lineTo(x + rr, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr)
  ctx.lineTo(x, y + rr)
  ctx.quadraticCurveTo(x, y, x + rr, y)
  ctx.closePath()
}

function truncateText(text: string, maxChars: number): string {
  const s = text.trim()
  if (s.length <= maxChars) return s
  return `${s.slice(0, maxChars)}…`
}

/** 将文本按像素宽度折行，最多返回 maxLines 行，超出部分末尾加省略号 */
function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const s = text.trim().replace(/\s+/g, ' ')
  if (!s) return ['未命名论点']
  const lines: string[] = []
  let line = ''
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    const next = line + ch
    if (ctx.measureText(next).width > maxWidth && line.length > 0) {
      lines.push(line)
      if (lines.length === maxLines) {
        // 第 maxLines 行截断并补充省略号
        let last = lines[maxLines - 1]
        while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
          last = last.slice(0, -1)
        }
        lines[maxLines - 1] = `${last}…`
        return lines
      }
      line = ch === ' ' ? '' : ch
    } else {
      line = next
    }
    i += 1
  }
  if (line) lines.push(line)
  return lines.slice(0, maxLines)
}

/**
 * 严格按层排布（一层一行，父节点居中对齐子树，无重叠）：
 * 1. 先沿 parent 与有向语义连线做最长路径拓扑分层，得到严格单调的层号（绝不下层窜到上层）
 * 2. 为每个节点选定上一层的主父节点构建排版骨架树，自底向上累加子树宽度，保证父节点居中在子节点正上方
 * 3. 同层所有节点严格位于同一水平行（td）/ 垂直列（lr），最后对每层做保序防重叠微调
 */
function computeTreeLayout(
  nodes: AtomicArgumentNode[],
  links: ArgumentDagLink[],
  direction: 'td' | 'lr',
): {
  pos: Map<string, { x: number; y: number }>
  layerMap: Map<string, number>
  treeLinkIds: Set<string>
} {
  const pos = new Map<string, { x: number; y: number }>()
  const layerMap = new Map<string, number>()
  const treeLinkIds = new Set<string>()
  if (nodes.length === 0) return { pos, layerMap, treeLinkIds }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const validLinks = links.filter(
    (l) => nodeMap.has(l.source) && nodeMap.has(l.target) && l.source !== l.target,
  )

  // 1. 收集用于分层的有向层级边（上层 -> 下层）
  const hasParentIn = new Set<string>()
  const hierarchyEdges: Array<{ from: string; to: string }> = []
  for (const l of validLinks) {
    if (l.relation === 'parent') {
      hasParentIn.add(l.target)
      hierarchyEdges.push({ from: l.source, to: l.target })
    }
  }

  for (const n of nodes) {
    if (hasParentIn.has(n.id) || n.role === 'root') continue
    const incoming = validLinks.filter((l) => l.target === n.id)
    if (incoming.length > 0) {
      for (const l of incoming) {
        hierarchyEdges.push({ from: l.source, to: n.id })
      }
      continue
    }
    const outgoing = validLinks.filter((l) => l.source === n.id)
    if (outgoing.length > 0 && (n.kind === 'fact' || n.role === 'evidence')) {
      for (const l of outgoing) {
        hierarchyEdges.push({ from: l.target, to: n.id })
      }
    }
  }

  // 2. 最长路径松弛计算层号
  const depthMap = new Map<string, number>()
  for (const n of nodes) depthMap.set(n.id, 0)

  for (let pass = 0; pass < nodes.length; pass += 1) {
    let changed = false
    for (const e of hierarchyEdges) {
      const fromD = depthMap.get(e.from) ?? 0
      const toD = depthMap.get(e.to) ?? 0
      if (fromD + 1 > toD && fromD + 1 < nodes.length) {
        depthMap.set(e.to, fromD + 1)
        changed = true
      }
    }
    if (!changed) break
  }

  const hasRootRole = nodes.some((n) => n.role === 'root')
  if (hasRootRole) {
    for (const n of nodes) {
      if (n.role !== 'root' && (depthMap.get(n.id) ?? 0) === 0) {
        depthMap.set(n.id, 1)
      }
    }
  }

  const hasParentOut = new Set(validLinks.filter((l) => l.relation === 'parent').map((l) => l.source))
  let maxNonConclusionDepth = 0
  for (const n of nodes) {
    if (n.role !== 'conclusion') {
      const d = depthMap.get(n.id) ?? 0
      if (d > maxNonConclusionDepth) maxNonConclusionDepth = d
    }
  }
  for (const n of nodes) {
    if (n.role === 'conclusion' && !hasParentOut.has(n.id) && nodes.some((x) => x.role !== 'conclusion')) {
      const cur = depthMap.get(n.id) ?? 0
      if (cur <= maxNonConclusionDepth) {
        depthMap.set(n.id, maxNonConclusionDepth + 1)
      }
    }
  }

  // 压缩空层，得到连续的层号 0, 1, 2, ...
  const uniqueDepths = Array.from(new Set(nodes.map((n) => depthMap.get(n.id) ?? 0))).sort(
    (a, b) => a - b,
  )
  const compressIdx = new Map(uniqueDepths.map((d, i) => [d, i]))
  for (const n of nodes) {
    layerMap.set(n.id, compressIdx.get(depthMap.get(n.id) ?? 0) ?? 0)
  }

  // 3. 为每个节点选定唯一的主父节点（严格来自更上层，优先 parent 边与紧邻上一层）
  const treeParent = new Map<string, string>()
  const treeChildren = new Map<string, string[]>()
  for (const n of nodes) treeChildren.set(n.id, [])

  for (const n of nodes) {
    const myLayer = layerMap.get(n.id) ?? 0
    if (myLayer === 0) continue

    const candidates: Array<{ id: string; linkId: string; score: number }> = []
    for (const l of validLinks) {
      if (l.target === n.id) {
        const pLayer = layerMap.get(l.source) ?? 0
        if (pLayer < myLayer) {
          const isParentRel = l.relation === 'parent' ? 100 : 50
          const distPenalty = (myLayer - pLayer) * 10
          candidates.push({ id: l.source, linkId: l.id, score: isParentRel - distPenalty })
        }
      } else if (l.source === n.id) {
        const pLayer = layerMap.get(l.target) ?? 0
        if (pLayer < myLayer) {
          const distPenalty = (myLayer - pLayer) * 10
          candidates.push({ id: l.target, linkId: l.id, score: 30 - distPenalty })
        }
      }
    }
    if (candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score)
      const best = candidates[0]
      treeParent.set(n.id, best.id)
      treeLinkIds.add(best.linkId)
      treeChildren.get(best.id)!.push(n.id)
    }
  }

  // 4. 自底向上计算子树槽宽，再自顶向下把每个父节点精准居中在子节点正上方（紧凑间距）
  const slotGap = direction === 'td' ? 104 : 60
  const levelGap = direction === 'td' ? 84 : 136

  const spanMap = new Map<string, number>()
  const visitedMeasure = new Set<string>()
  function measureSpan(id: string): number {
    if (visitedMeasure.has(id)) return 1
    visitedMeasure.add(id)
    const kids = (treeChildren.get(id) ?? []).filter((k) => !visitedMeasure.has(k))
    treeChildren.set(id, kids)
    if (kids.length === 0) {
      spanMap.set(id, 1)
      return 1
    }
    let total = 0
    for (const k of kids) total += measureSpan(k)
    const span = Math.max(1, total)
    spanMap.set(id, span)
    return span
  }

  const treeRoots = nodes.filter((n) => !treeParent.has(n.id))
  let totalRootSpan = 0
  for (const r of treeRoots) totalRootSpan += measureSpan(r.id)

  const initialPrimary = new Map<string, number>()
  function assignPrimary(id: string, startSlot: number) {
    const span = spanMap.get(id) ?? 1
    const centerSlot = startSlot + span / 2 - totalRootSpan / 2
    initialPrimary.set(id, centerSlot * slotGap)
    let cursor = startSlot
    for (const k of treeChildren.get(id) ?? []) {
      const kSpan = spanMap.get(k) ?? 1
      assignPrimary(k, cursor)
      cursor += kSpan
    }
  }

  let rootCursor = 0
  for (const r of treeRoots) {
    const rSpan = spanMap.get(r.id) ?? 1
    assignPrimary(r.id, rootCursor)
    rootCursor += rSpan
  }

  // 5. 按层严格「一层一行」输出坐标，并在同层做保序防重叠兜底
  const layerBuckets = new Map<number, AtomicArgumentNode[]>()
  for (const n of nodes) {
    const lIdx = layerMap.get(n.id) ?? 0
    const arr = layerBuckets.get(lIdx) ?? []
    arr.push(n)
    layerBuckets.set(lIdx, arr)
  }

  for (const [layerIdx, row] of layerBuckets.entries()) {
    row.sort((a, b) => (initialPrimary.get(a.id) ?? 0) - (initialPrimary.get(b.id) ?? 0))

    interface Cluster {
      start: number
      count: number
      sumIdeal: number
    }
    const clusterLeft = (c: Cluster) =>
      c.sumIdeal / c.count - ((c.count - 1) * slotGap) / 2
    const clusterRight = (c: Cluster) =>
      c.sumIdeal / c.count + ((c.count - 1) * slotGap) / 2

    const clusters: Cluster[] = []
    for (let idx = 0; idx < row.length; idx += 1) {
      const ideal = initialPrimary.get(row[idx].id) ?? 0
      clusters.push({ start: idx, count: 1, sumIdeal: ideal })
      while (clusters.length >= 2) {
        const prev = clusters[clusters.length - 2]
        const curr = clusters[clusters.length - 1]
        if (clusterRight(prev) + slotGap > clusterLeft(curr) + 1e-3) {
          prev.count += curr.count
          prev.sumIdeal += curr.sumIdeal
          clusters.pop()
        } else {
          break
        }
      }
    }

    const secondary = layerIdx * levelGap
    for (const c of clusters) {
      const left = clusterLeft(c)
      for (let k = 0; k < c.count; k += 1) {
        const node = row[c.start + k]
        const primary = left + k * slotGap
        pos.set(node.id, direction === 'td' ? { x: primary, y: secondary } : { x: secondary, y: primary })
      }
    }
  }

  return { pos, layerMap, treeLinkIds }
}

function syncGraphData(autoFit = false) {
  if (!graphInstance) return

  const mode = layoutMode.value
  const useDeterministicTree = mode === 'td' || mode === 'lr'
  const layoutResult = useDeterministicTree
    ? computeTreeLayout(props.dag.nodes, props.dag.links, mode)
    : null
  const treePos = layoutResult?.pos ?? null
  const layerMap = layoutResult?.layerMap ?? null
  const treeLinkIds = layoutResult?.treeLinkIds ?? null

  const prevNodes = new Map<string, FGNode>()
  for (const n of graphInstance.graphData().nodes) {
    if (n.id) prevNodes.set(String(n.id), n)
  }

  const fgNodes: FGNode[] = props.dag.nodes.map((node) => {
    if (useDeterministicTree) {
      const p = treePos?.get(node.id) ?? { x: 0, y: 0 }
      return {
        id: node.id,
        raw: node,
        x: p.x,
        y: p.y,
        fx: p.x,
        fy: p.y,
      }
    }
    const prev = prevNodes.get(node.id)
    return {
      id: node.id,
      raw: node,
      ...(prev && typeof prev.x === 'number' && typeof prev.y === 'number'
        ? { x: prev.x, y: prev.y }
        : {}),
    }
  })

  const nodeIds = new Set(fgNodes.map((n) => n.id))
  const validRawLinks = props.dag.links.filter(
    (l) => nodeIds.has(l.source) && nodeIds.has(l.target),
  )

  // 统计同一对节点之间的平行边数量，用于仅对平行边/同层边/跨多层边加弧度
  const pairTotals = new Map<string, number>()
  const pairSeen = new Map<string, number>()
  const pairKeyOf = (a: string, b: string) => (a < b ? `${a}::${b}` : `${b}::${a}`)
  for (const l of validRawLinks) {
    const key = pairKeyOf(l.source, l.target)
    pairTotals.set(key, (pairTotals.get(key) ?? 0) + 1)
  }

  let jumpIdx = 0
  const fgLinks: FGLink[] = validRawLinks.map((l) => {
    const key = pairKeyOf(l.source, l.target)
    const total = pairTotals.get(key) ?? 1
    const seen = pairSeen.get(key) ?? 0
    pairSeen.set(key, seen + 1)

    let curvature = 0
    if (total > 1) {
      // 同一对节点有多条连线时紧凑对称微弯分开（不鼓大包）
      const dir = l.source < l.target ? 1 : -1
      curvature = dir * (seen - (total - 1) / 2) * 0.16
    } else {
      const srcL = layerMap?.get(l.source)
      const tgtL = layerMap?.get(l.target)
      const srcP = treePos?.get(l.source)
      const tgtP = treePos?.get(l.target)
      if (srcL !== undefined && tgtL !== undefined) {
        const diff = Math.abs(srcL - tgtL)
        if (diff === 0) {
          // 同层连线紧凑拱起，避开同层中间节点
          const sign = jumpIdx % 2 === 0 ? 1 : -1
          curvature = sign * 0.22
          jumpIdx += 1
        } else if (diff >= 2) {
          // 跨多层连线紧凑弯曲，绕开中间层
          const sign = jumpIdx % 2 === 0 ? 1 : -1
          curvature = sign * 0.2
          jumpIdx += 1
        } else {
          // 相邻两层连线：紧凑弧线，不向外过度鼓出
          const dx = (tgtP?.x ?? 0) - (srcP?.x ?? 0)
          const goingDown = (tgtP?.y ?? 0) >= (srcP?.y ?? 0)
          if (Math.abs(dx) < 8) {
            curvature = l.relation === 'parent' ? 0.08 : 0.12
          } else {
            const outwardSign = (dx > 0 ? -1 : 1) * (goingDown ? 1 : -1)
            curvature = outwardSign * (l.relation === 'parent' ? 0.14 : 0.18)
          }
        }
      } else {
        curvature = l.relation === 'parent' ? 0.14 : 0.18
      }
    }

    return {
      id: l.id,
      source: l.source,
      target: l.target,
      raw: l,
      __curvature: curvature,
      __isTreeEdge: l.relation === 'parent' || Boolean(treeLinkIds?.has(l.id)),
    }
  })

  graphInstance
    .dagMode((mode === 'radialout' ? 'radialout' : null) as unknown as 'td')
    .dagLevelDistance(110)
    .graphData({ nodes: fgNodes, links: fgLinks })

  if (autoFit && fgNodes.length > 0) {
    if (fitTimer) clearTimeout(fitTimer)
    fitTimer = setTimeout(() => {
      graphInstance?.zoomToFit(320, 48)
    }, useDeterministicTree ? 120 : 320)
  }
}

function applyLayoutMode(mode: DagLayoutMode) {
  layoutMode.value = mode
  if (!graphInstance) return
  syncGraphData(true)
  graphInstance.d3ReheatSimulation()
}

function zoomToFit() {
  graphInstance?.zoomToFit(320, 48)
}

function initGraph() {
  const el = containerRef.value
  if (!el) return
  const width = Math.max(180, el.clientWidth)
  const height = Math.max(180, el.clientHeight)

  const fg = new ForceGraph<FGNode, FGLink>(el)
    .width(width)
    .height(height)
    .backgroundColor('rgba(0,0,0,0)')
    .onDagError(() => false)
    .cooldownTicks(100)
    .d3AlphaDecay(0.03)
    .linkCurvature((l) => l.__curvature ?? (l.raw.relation === 'parent' ? 0 : 0.24))
    .linkDirectionalArrowLength((l) => (l.raw.relation === 'parent' ? 0 : 3.6))
    .linkDirectionalArrowRelPos(0.92)
    .linkWidth((l) => {
      const isCross = l.raw.relation !== 'parent'
      const focusId = hoveredId || props.selectedId
      const srcId = String(typeof l.source === 'object' ? l.source?.id : l.source)
      const tgtId = String(typeof l.target === 'object' ? l.target?.id : l.target)
      const isRelated = Boolean(focusId && (srcId === focusId || tgtId === focusId))
      if (isRelated) return isCross ? 2.2 : 1.6
      return isCross ? 1.35 : 1
    })
    .linkColor((l) => {
      const focusId = hoveredId || props.selectedId
      const src = typeof l.source === 'object' ? (l.source as FGNode) : undefined
      const tgt = typeof l.target === 'object' ? (l.target as FGNode) : undefined
      const srcId = String(src?.id ?? l.source)
      const tgtId = String(tgt?.id ?? l.target)
      const isRelated = !focusId || srcId === focusId || tgtId === focusId

      // 取下层子节点（若同层则取 target），使连线颜色与子节点角色色保持一致
      let childNode: FGNode | undefined = tgt
      if (src && tgt && typeof src.y === 'number' && typeof tgt.y === 'number') {
        if (layoutMode.value === 'lr' && typeof src.x === 'number' && typeof tgt.x === 'number') {
          childNode = src.x > tgt.x ? src : tgt
        } else {
          childNode = src.y > tgt.y ? src : tgt
        }
      }
      const childRole =
        childNode?.raw?.role ?? props.dag.nodes.find((n) => n.id === tgtId)?.role ?? 'claim'
      const base = ARGUMENT_ROLE_META[childRole]?.color ?? '#38bdf8'
      if (!isRelated) return `${base}36`
      if (focusId) return base
      return `${base}b8`
    })
    .linkLineDash((l) => (l.__isTreeEdge || l.raw.relation === 'parent' ? [] : [5, 4]))
    .linkCanvasObjectMode(() => 'after')
    .linkCanvasObject((link, ctx, globalScale) => {
      if (link.raw.relation === 'parent' && !link.raw.label?.trim()) return

      const focusId = hoveredId || props.selectedId
      const src = link.source as FGNode
      const tgt = link.target as FGNode
      if (
        !src ||
        !tgt ||
        typeof src.x !== 'number' ||
        typeof src.y !== 'number' ||
        typeof tgt.x !== 'number' ||
        typeof tgt.y !== 'number'
      ) {
        return
      }
      const isRelated = Boolean(focusId && (src.id === focusId || tgt.id === focusId))
      // 当连线密集且已有选中/悬浮节点时，仅高亮显示相关连线的标签，保持画面清爽
      if (focusId && !isRelated && props.dag.links.length > 10) return
      if (!isRelated && globalScale < 0.42) return

      const meta = ARGUMENT_RELATION_META[link.raw.relation]
      const rawText = link.raw.label?.trim() || meta?.label || ''
      if (!rawText) return
      const text = isRelated ? truncateText(rawText, 10) : truncateText(rawText, 5)

      const cp = link.__controlPoints
      const evalPoint = (t: number) => {
        if (Array.isArray(cp) && cp.length >= 2) {
          const mt = 1 - t
          return {
            x: mt * mt * src.x! + 2 * mt * t * cp[0] + t * t * tgt.x!,
            y: mt * mt * src.y! + 2 * mt * t * cp[1] + t * t * tgt.y!,
          }
        }
        return {
          x: src.x! + (tgt.x! - src.x!) * t,
          y: src.y! + (tgt.y! - src.y!) * t,
        }
      }

      // 优先取中点；若靠近任意节点则沿连线微调位置避开节点圆点与标题
      const allNodes = graphInstance?.graphData().nodes ?? []
      let bestPt = evalPoint(0.5)
      let bestClearance = -1
      for (const t of [0.5, 0.4, 0.6, 0.32, 0.68]) {
        const pt = evalPoint(t)
        let minDist = Infinity
        for (const n of allNodes) {
          if (typeof n.x !== 'number' || typeof n.y !== 'number') continue
          const d = Math.hypot(pt.x - n.x, pt.y - (n.y + 10))
          if (d < minDist) minDist = d
        }
        if (minDist > bestClearance) {
          bestClearance = minDist
          bestPt = pt
        }
        if (minDist >= 48) break
      }
      const mx = bestPt.x
      const my = bestPt.y

      const fontSize = Math.max(7.5, Math.min(10, 9 / Math.sqrt(Math.max(0.55, globalScale))))
      ctx.font = `500 ${fontSize}px system-ui, -apple-system, sans-serif`
      const tw = ctx.measureText(text).width
      const padX = 4.5
      const padY = 2
      const boxW = tw + padX * 2
      const boxH = fontSize + padY * 2
      const childNode =
        layoutMode.value === 'lr'
          ? src.x > tgt.x
            ? src
            : tgt
          : src.y > tgt.y
            ? src
            : tgt
      const color = ARGUMENT_ROLE_META[childNode.raw.role]?.color ?? '#38bdf8'
      const light = isLightTheme()

      drawRoundedRect(ctx, mx - boxW / 2, my - boxH / 2, boxW, boxH, 4)
      ctx.fillStyle = light ? 'rgba(255, 255, 255, 0.94)' : 'rgba(11, 17, 32, 0.92)'
      ctx.fill()
      ctx.lineWidth = isRelated ? 1.3 : 1
      ctx.strokeStyle = color
      ctx.stroke()

      ctx.fillStyle = color
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, mx, my + 0.4)
    })
    .nodeCanvasObject((node, ctx, globalScale) => {
      const x = node.x ?? 0
      const y = node.y ?? 0
      const raw = node.raw
      const roleMeta = ARGUMENT_ROLE_META[raw.role] ?? ARGUMENT_ROLE_META.claim
      const isSelected = props.selectedId === node.id
      const isHovered = hoveredId === node.id
      const light = isLightTheme()

      // 若有选中节点，检查当前节点是否与其直接相连，弱化无关节点突出焦点
      const activeId = props.selectedId
      const isNeighbor = Boolean(
        activeId &&
          !isSelected &&
          props.dag.links.some(
            (l) =>
              (l.source === activeId && l.target === node.id) ||
              (l.target === activeId && l.source === node.id),
          ),
      )
      const isDimmed = Boolean(activeId && !isSelected && !isHovered && !isNeighbor)

      ctx.save()
      if (isDimmed) ctx.globalAlpha = 0.38

      const r = nodeDotRadius(raw.role)
      node.__hitR = r + 6

      // 选中态：脉冲外光环 + 清晰高亮描边圈
      if (isSelected) {
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 260)
        ctx.save()
        ctx.beginPath()
        ctx.arc(x, y, r + 6 + pulse * 3.5, 0, Math.PI * 2)
        ctx.fillStyle = roleMeta.bg
        ctx.globalAlpha = 0.55 - pulse * 0.25
        ctx.fill()
        ctx.restore()

        ctx.save()
        ctx.beginPath()
        ctx.arc(x, y, r + 4.5, 0, Math.PI * 2)
        ctx.fillStyle = roleMeta.bg
        ctx.fill()
        ctx.lineWidth = 2
        ctx.strokeStyle = roleMeta.color
        ctx.stroke()
        ctx.restore()
      } else if (raw.role === 'root' || isHovered) {
        ctx.save()
        ctx.beginPath()
        ctx.arc(x, y, r + (isHovered ? 4 : 3), 0, Math.PI * 2)
        ctx.fillStyle = roleMeta.bg
        ctx.fill()
        if (isHovered) {
          ctx.lineWidth = 1.2
          ctx.strokeStyle = roleMeta.color
          ctx.stroke()
        }
        ctx.restore()
      }

      ctx.save()
      ctx.shadowColor = roleMeta.color
      ctx.shadowBlur = isSelected ? 18 : raw.role === 'root' ? 14 : isHovered ? 12 : 6
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fillStyle = roleMeta.color
      ctx.fill()
      if (isSelected) {
        ctx.lineWidth = 1.6
        ctx.strokeStyle = light ? '#0f172a' : '#ffffff'
        ctx.stroke()
      }
      ctx.restore()

      const pendingCount =
        raw.kind === 'fact' ? raw.evidences.filter((e) => e.status === 'pending').length : 0
      if (pendingCount > 0) {
        ctx.beginPath()
        ctx.arc(x + r * 0.82, y - r * 0.82, 3.2, 0, Math.PI * 2)
        ctx.fillStyle = '#f59e0b'
        ctx.fill()
      }

      // 锁定节点：左上角琥珀色小锁点
      if (raw.locked) {
        ctx.beginPath()
        ctx.arc(x - r * 0.82, y - r * 0.82, 3.2, 0, Math.PI * 2)
        ctx.fillStyle = '#f59e0b'
        ctx.fill()
        ctx.lineWidth = 1
        ctx.strokeStyle = '#0b1120'
        ctx.stroke()
      }

      // 叶点：右下角翡翠小圆点标记（不可再细分）
      if (raw.isLeaf) {
        ctx.beginPath()
        ctx.arc(x + r * 0.82, y + r * 0.82, 3, 0, Math.PI * 2)
        ctx.fillStyle = '#10b981'
        ctx.fill()
        ctx.lineWidth = 1
        ctx.strokeStyle = '#0b1120'
        ctx.stroke()
      }

      const isRoot = raw.role === 'root'
      const isBranch = raw.role === 'claim' || raw.role === 'conclusion'
      const baseFont = isRoot ? 12.5 : isSelected ? 11.2 : isBranch ? 10.5 : 9.5
      const fontSize = Math.max(8, Math.min(baseFont + 1.5, baseFont / Math.sqrt(Math.max(0.65, globalScale))))
      ctx.font = `${isRoot || isSelected ? '600' : '400'} ${fontSize}px system-ui, -apple-system, sans-serif`

      // 最多支持 2 行，超出按像素宽度截断并显示省略号（收窄文字宽度以适配更紧凑的节点间距）
      const maxLabelW = isRoot ? 148 : isSelected || isHovered ? 124 : 96
      const lines = wrapTextLines(ctx, raw.title || '未命名论点', maxLabelW, 2)
      const lineHeight = fontSize * 1.32
      const maxLineW = Math.max(...lines.map((ln) => ctx.measureText(ln).width))
      const textBlockH = lines.length * lineHeight
      const padX = isSelected ? 6 : 3.5
      const padY = isSelected ? 3.5 : 2
      const boxTop = y + r + 4
      const boxW = maxLineW + padX * 2
      const boxH = textBlockH + padY * 2

      node.__labelW = boxW + 2
      node.__labelH = boxH + 2

      // 选中节点标题加高亮胶囊背景与同色描边
      drawRoundedRect(ctx, x - boxW / 2, boxTop, boxW, boxH, isSelected ? 5 : 3)
      ctx.fillStyle = isSelected
        ? light
          ? 'rgba(255, 255, 255, 0.96)'
          : 'rgba(15, 23, 42, 0.95)'
        : light
          ? 'rgba(248, 250, 252, 0.78)'
          : 'rgba(11, 17, 32, 0.72)'
      ctx.fill()
      if (isSelected) {
        ctx.lineWidth = 1.25
        ctx.strokeStyle = roleMeta.color
        ctx.stroke()
      }

      ctx.fillStyle = light
        ? isRoot || isSelected
          ? '#0f172a'
          : '#334155'
        : isRoot || isSelected
          ? '#ffffff'
          : '#cbd5e1'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      lines.forEach((ln, idx) => {
        const ly = boxTop + padY + lineHeight * (idx + 0.5)
        ctx.fillText(ln, x, ly)
      })
      ctx.restore()
    })
    .autoPauseRedraw(false)
    .enableNodeDrag(false)
    .nodePointerAreaPaint((node, paintColor, ctx) => {
      const x = node.x ?? 0
      const y = node.y ?? 0
      const r = node.__hitR ?? 12
      const lw = node.__labelW ?? 80
      const lh = node.__labelH ?? 16
      ctx.fillStyle = paintColor
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillRect(x - lw / 2, y + r - 4, lw, lh + 6)
    })

  // 自由/径向模式增大斥力与连线距离
  const charge = fg.d3Force('charge') as { strength?: (n: number) => void } | undefined
  charge?.strength?.(-520)
  const linkForce = fg.d3Force('link') as { distance?: (n: number) => void } | undefined
  linkForce?.distance?.(135)

  graphInstance = fg
  syncGraphData(true)

  // 兼容外层画布 CSS transform scale 缩放：使用归一化坐标直接做节点命中检测
  const canvasEl = el.querySelector('canvas')
  const findNodeAtPointer = (clientX: number, clientY: number): FGNode | null => {
    if (!graphInstance || !canvasEl) return null
    const rect = canvasEl.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const scaleX = canvasEl.clientWidth > 0 ? canvasEl.clientWidth / rect.width : 1
    const scaleY = canvasEl.clientHeight > 0 ? canvasEl.clientHeight / rect.height : 1
    const localX = (clientX - rect.left) * scaleX
    const localY = (clientY - rect.top) * scaleY
    const pt = graphInstance.screen2GraphCoords(localX, localY)
    const nodes = graphInstance.graphData().nodes
    // 倒序遍历，优先命中上层节点
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const n = nodes[i]
      const nx = n.x ?? 0
      const ny = n.y ?? 0
      const r = (n.__hitR ?? 12) + 4
      const dx = pt.x - nx
      const dy = pt.y - ny
      if (dx * dx + dy * dy <= r * r) return n
      const lw = (n.__labelW ?? 80) + 6
      const lh = (n.__labelH ?? 16) + 6
      if (pt.x >= nx - lw / 2 && pt.x <= nx + lw / 2 && pt.y >= ny + r * 0.3 && pt.y <= ny + r * 0.3 + lh + 6) {
        return n
      }
    }
    return null
  }

  const onPointerMove = (e: PointerEvent) => {
    const hit = findNodeAtPointer(e.clientX, e.clientY)
    hoveredId = hit?.id ?? null
    if (canvasEl) {
      canvasEl.style.cursor = hit ? 'pointer' : 'grab'
    }
  }
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    pointerDownPos = { x: e.clientX, y: e.clientY }
  }
  const onPointerUp = (e: PointerEvent) => {
    if (!pointerDownPos) return
    const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y)
    pointerDownPos = null
    if (dist > 6) return
    const hit = findNodeAtPointer(e.clientX, e.clientY)
    emit('select', hit ? hit.id : null)
  }
  const onPointerLeave = () => {
    hoveredId = null
    pointerDownPos = null
  }
  const onDblClick = (e: MouseEvent) => {
    const hit = findNodeAtPointer(e.clientX, e.clientY)
    if (hit) {
      e.preventDefault()
      e.stopPropagation()
      emit('dblclick-node', hit.id)
    }
  }

  if (canvasEl) {
    canvasEl.addEventListener('pointermove', onPointerMove)
    canvasEl.addEventListener('pointerdown', onPointerDown)
    canvasEl.addEventListener('pointerup', onPointerUp)
    canvasEl.addEventListener('pointerleave', onPointerLeave)
    canvasEl.addEventListener('dblclick', onDblClick)
    cleanupPointerListeners = () => {
      canvasEl.removeEventListener('pointermove', onPointerMove)
      canvasEl.removeEventListener('pointerdown', onPointerDown)
      canvasEl.removeEventListener('pointerup', onPointerUp)
      canvasEl.removeEventListener('pointerleave', onPointerLeave)
      canvasEl.removeEventListener('dblclick', onDblClick)
    }
  }

  resizeObserver = new ResizeObserver((entries) => {
    const entry = entries[0]
    if (!entry || !graphInstance) return
    const w = Math.floor(entry.contentRect.width)
    const h = Math.floor(entry.contentRect.height)
    if (w > 20 && h > 20) {
      graphInstance.width(w).height(h)
    }
  })
  resizeObserver.observe(el)
}

watch(
  () => [props.dag.nodes, props.dag.links],
  ([nextNodes], [prevNodes]) => {
    const countChanged = (nextNodes?.length ?? 0) !== (prevNodes?.length ?? 0)
    syncGraphData(countChanged)
  },
  { deep: true },
)

onMounted(() => {
  initGraph()
})

onBeforeUnmount(() => {
  if (fitTimer) clearTimeout(fitTimer)
  cleanupPointerListeners?.()
  cleanupPointerListeners = null
  resizeObserver?.disconnect()
  resizeObserver = null
  graphInstance?._destructor()
  graphInstance = null
})
</script>

<template>
  <div
    class="relative flex h-full min-h-[240px] w-full flex-col overflow-hidden rounded-lg bg-[#0b1120] [.theme-light_&]:bg-slate-50"
    @mousedown.stop
    @wheel.stop
  >
    <!-- 顶部浮层工具栏：布局切换与快捷操作 -->
    <div class="pointer-events-none absolute inset-x-2 top-2 z-10 flex items-center justify-between gap-1.5">
      <div class="pointer-events-auto flex items-center gap-0.5 rounded-md bg-ui-900/80 p-0.5 backdrop-blur-sm">
        <button
          v-for="opt in LAYOUT_OPTIONS"
          :key="opt.value"
          type="button"
          class="rounded px-1.5 py-0.5 text-[10px] transition"
          :class="
            layoutMode === opt.value
              ? 'bg-accent/25 text-accent-hi'
              : 'text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-100'
          "
          @click.stop="applyLayoutMode(opt.value)"
        >
          {{ opt.label }}
        </button>
      </div>

      <div class="pointer-events-auto flex items-center gap-1">
        <a-tooltip v-if="!pickerMode" title="清空图谱">
          <button
            type="button"
            class="flex size-[24px] items-center justify-center rounded-md bg-ui-900/80 text-ui-300 backdrop-blur-sm transition hover:bg-danger/20 hover:text-danger disabled:opacity-35"
            :disabled="dag.nodes.length === 0"
            @click.stop="emit('clear')"
          >
            <Trash2 :size="12" />
          </button>
        </a-tooltip>
        <a-tooltip title="居中适配">
          <button
            type="button"
            class="flex size-[24px] items-center justify-center rounded-md bg-ui-900/80 text-ui-300 backdrop-blur-sm transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            @click.stop="zoomToFit"
          >
            <LocateFixed :size="12" />
          </button>
        </a-tooltip>
        <button
          v-if="!pickerMode"
          type="button"
          class="inline-flex h-[24px] items-center justify-center gap-1 rounded-md bg-accent/25 px-2 text-[10px] text-accent-hi backdrop-blur-sm transition hover:bg-accent/40"
          @click.stop="emit('add-root')"
        >
          <Plus :size="11" />
          <span>论点</span>
        </button>
      </div>
    </div>

    <!-- ForceGraph 画布容器 -->
    <div ref="containerRef" class="h-full w-full flex-1" />

    <!-- 空状态引导 -->
    <div
      v-if="dag.nodes.length === 0"
      class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center"
    >
      <div class="text-[11.5px] font-medium text-ui-300">暂无原子论点</div>
      <div class="text-[10px] text-ui-500">在上方对话区让智能体拆解，或点右上角手动添加</div>
    </div>

    <!-- 底部角色图例 -->
    <div
      v-if="dag.nodes.length > 0"
      class="pointer-events-none absolute bottom-1.5 left-2 z-10 flex flex-wrap items-center gap-2 rounded-md bg-ui-900/75 px-2 py-0.5 text-[9.5px] text-ui-400 backdrop-blur-sm"
    >
      <span
        v-for="(meta, key) in ARGUMENT_ROLE_META"
        :key="key"
        class="inline-flex items-center gap-1"
      >
        <span class="inline-block size-1.5 rounded-full" :style="{ backgroundColor: meta.color }" />
        <span>{{ meta.label }}</span>
      </span>
    </div>
  </div>
</template>
