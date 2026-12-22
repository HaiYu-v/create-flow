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
  __controlPoints?: number[]
}

const props = defineProps<{
  dag: ArgumentDagData
  selectedId: string | null
  compact?: boolean
}>()

const emit = defineEmits<{
  (e: 'select', nodeId: string | null): void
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
  if (role === 'root') return 10
  if (role === 'claim' || role === 'conclusion') return 6.5
  return 5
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
 * 严格按层排布（一层一行，无重叠）：
 * 1. 先沿 parent 连线与有向语义连线做最长路径分层，保证下游节点严格位于上游节点下方
 * 2. 事实/论据节点若仅通过 outgoing support 连向论点，则自动排在该论点下方，绝不跑到上层
 * 3. 同层所有节点严格在同一水平行（td）或同一垂直列（lr），按上层邻居重心排序并居中均匀展开
 */
function computeTreeLayout(
  nodes: AtomicArgumentNode[],
  links: ArgumentDagLink[],
  direction: 'td' | 'lr',
): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>()
  if (nodes.length === 0) return pos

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

  // 对没有 parent 入边的节点，利用其他连线确定其应在谁下方
  for (const n of nodes) {
    if (hasParentIn.has(n.id) || n.role === 'root') continue
    const incoming = validLinks.filter((l) => l.target === n.id)
    if (incoming.length > 0) {
      for (const l of incoming) {
        hierarchyEdges.push({ from: l.source, to: n.id })
      }
      continue
    }
    // 若是事实/论据节点且只有指向论点的 support/causal/rebut 出边，则应排在被支撑论点下方
    const outgoing = validLinks.filter((l) => l.source === n.id)
    if (outgoing.length > 0 && (n.kind === 'fact' || n.role === 'evidence' || n.role === 'counter')) {
      for (const l of outgoing) {
        hierarchyEdges.push({ from: l.target, to: n.id })
      }
    }
  }

  // 2. 最长路径松弛计算每个节点的层号（depth），上限为 nodes.length - 1 防环路
  const depthMap = new Map<string, number>()
  for (const n of nodes) depthMap.set(n.id, 0)

  const maxPasses = nodes.length
  for (let pass = 0; pass < maxPasses; pass += 1) {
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

  // 若存在核心根节点(role=root)，让无连线的孤立非根节点至少在第 1 层，不与根节点抢第 0 层
  const hasRootRole = nodes.some((n) => n.role === 'root')
  if (hasRootRole) {
    for (const n of nodes) {
      if (n.role !== 'root' && (depthMap.get(n.id) ?? 0) === 0) {
        depthMap.set(n.id, 1)
      }
    }
  }

  // 结论节点若没有作为其他节点的 parent，统一放在最底层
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

  // 3. 按层号分组并压缩空层，保证严格「一层一行」
  const rawLayers = new Map<number, AtomicArgumentNode[]>()
  for (const n of nodes) {
    const d = depthMap.get(n.id) ?? 0
    const bucket = rawLayers.get(d) ?? []
    bucket.push(n)
    rawLayers.set(d, bucket)
  }
  const sortedDepths = Array.from(rawLayers.keys()).sort((a, b) => a - b)

  // 建立双向邻接表用于同层重心排序，减少连线交叉
  const neighborsMap = new Map<string, string[]>()
  for (const n of nodes) neighborsMap.set(n.id, [])
  for (const l of validLinks) {
    neighborsMap.get(l.source)!.push(l.target)
    neighborsMap.get(l.target)!.push(l.source)
  }

  const slotGap = direction === 'td' ? 200 : 96
  const levelGap = direction === 'td' ? 132 : 230
  const assignedPrimary = new Map<string, number>()

  sortedDepths.forEach((rawD, layerIdx) => {
    const row = rawLayers.get(rawD) ?? []
    if (row.length === 0) return

    if (layerIdx === 0) {
      const totalW = (row.length - 1) * slotGap
      row.forEach((n, idx) => {
        const primary = idx * slotGap - totalW / 2
        assignedPrimary.set(n.id, primary)
        pos.set(n.id, direction === 'td' ? { x: primary, y: 0 } : { x: 0, y: primary })
      })
      return
    }

    // 1. 计算每个节点期望对齐的父/上层邻居中心坐标
    const desiredList = row.map((n, origIdx) => {
      const placed = (neighborsMap.get(n.id) ?? [])
        .map((nb) => assignedPrimary.get(nb))
        .filter((v): v is number => v !== undefined)
      const hasParent = placed.length > 0
      const target = hasParent
        ? placed.reduce((s, v) => s + v, 0) / placed.length
        : origIdx * slotGap
      return { node: n, target, hasParent, origIdx }
    })

    // 按期望位置从左到右排序
    desiredList.sort((a, b) => a.target - b.target || a.origIdx - b.origIdx)

    // 2. 对共享同一期望位置的同父兄弟，先围绕父节点对称扇形展开作为初始位置
    const idealPos: number[] = new Array(desiredList.length)
    let i = 0
    while (i < desiredList.length) {
      let j = i + 1
      while (
        j < desiredList.length &&
        Math.abs(desiredList[j].target - desiredList[i].target) < 1e-3
      ) {
        j += 1
      }
      const count = j - i
      const center = desiredList[i].target
      for (let k = 0; k < count; k += 1) {
        idealPos[i + k] = center + (k - (count - 1) / 2) * slotGap
      }
      i = j
    }

    // 3. 保序簇合并（Isotonic Cluster Averaging）：
    //    保证相邻节点间距 >= slotGap，同时让每组子节点尽量正对各自父节点，不再整体强行拉到 x=0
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
    for (let idx = 0; idx < desiredList.length; idx += 1) {
      clusters.push({ start: idx, count: 1, sumIdeal: idealPos[idx] })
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
        const item = desiredList[c.start + k]
        const primary = left + k * slotGap
        assignedPrimary.set(item.node.id, primary)
        if (direction === 'td') {
          pos.set(item.node.id, { x: primary, y: secondary })
        } else {
          pos.set(item.node.id, { x: secondary, y: primary })
        }
      }
    }
  })

  return pos
}

function syncGraphData(autoFit = false) {
  if (!graphInstance) return

  const mode = layoutMode.value
  const useDeterministicTree = mode === 'td' || mode === 'lr'
  const treePos = useDeterministicTree
    ? computeTreeLayout(props.dag.nodes, props.dag.links, mode)
    : null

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
  // 为跨分支连线分配略有错开的弧度，减少曲线与标签堆叠
  let crossIdx = 0
  const fgLinks: FGLink[] = props.dag.links
    .filter((l) => nodeIds.has(l.source) && nodeIds.has(l.target))
    .map((l) => {
      let curvature = 0
      if (l.relation !== 'parent') {
        const sign = crossIdx % 2 === 0 ? 1 : -1
        const mag = 0.18 + (crossIdx % 3) * 0.08
        curvature = sign * mag
        crossIdx += 1
      }
      return {
        id: l.id,
        source: l.source,
        target: l.target,
        raw: l,
        __curvature: curvature,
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
      const light = isLightTheme()
      const focusId = hoveredId || props.selectedId
      const srcId = String(typeof l.source === 'object' ? l.source?.id : l.source)
      const tgtId = String(typeof l.target === 'object' ? l.target?.id : l.target)
      const isRelated = !focusId || srcId === focusId || tgtId === focusId

      if (l.raw.relation === 'parent') {
        if (light) return isRelated ? 'rgba(100, 116, 139, 0.42)' : 'rgba(100, 116, 139, 0.16)'
        return isRelated ? 'rgba(148, 163, 184, 0.38)' : 'rgba(148, 163, 184, 0.14)'
      }
      const base = ARGUMENT_RELATION_META[l.raw.relation]?.color ?? '#34d399'
      if (!isRelated) return `${base}44`
      return base
    })
    .linkLineDash((l) => (l.raw.relation === 'parent' ? [] : [5, 4]))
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

      let mx = (src.x + tgt.x) / 2
      let my = (src.y + tgt.y) / 2
      const cp = link.__controlPoints
      if (Array.isArray(cp) && cp.length >= 2) {
        mx = 0.25 * src.x + 0.5 * cp[0] + 0.25 * tgt.x
        my = 0.25 * src.y + 0.5 * cp[1] + 0.25 * tgt.y
      }

      const fontSize = Math.max(7.5, Math.min(10, 9 / Math.sqrt(Math.max(0.55, globalScale))))
      ctx.font = `500 ${fontSize}px system-ui, -apple-system, sans-serif`
      const tw = ctx.measureText(text).width
      const padX = 4.5
      const padY = 2
      const boxW = tw + padX * 2
      const boxH = fontSize + padY * 2
      const color = meta?.color ?? '#34d399'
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
        ctx.arc(x + r * 0.85, y - r * 0.85, 2.5, 0, Math.PI * 2)
        ctx.fillStyle = '#f59e0b'
        ctx.fill()
      }

      // 锁定节点：左下角琥珀色小锁点
      if (raw.locked) {
        ctx.beginPath()
        ctx.arc(x - r * 0.85, y - r * 0.85, 2.6, 0, Math.PI * 2)
        ctx.fillStyle = '#f59e0b'
        ctx.fill()
        ctx.lineWidth = 0.8
        ctx.strokeStyle = '#0b1120'
        ctx.stroke()
      }

      // 叶点：底部居中翡翠小圆环标记（不可再细分）
      if (raw.isLeaf) {
        ctx.beginPath()
        ctx.arc(x + r * 0.85, y + r * 0.85, 2.3, 0, Math.PI * 2)
        ctx.fillStyle = '#10b981'
        ctx.fill()
        ctx.lineWidth = 0.8
        ctx.strokeStyle = '#0b1120'
        ctx.stroke()
      }

      const isRoot = raw.role === 'root'
      const isBranch = raw.role === 'claim' || raw.role === 'conclusion'
      const baseFont = isRoot ? 12.5 : isSelected ? 11.2 : isBranch ? 10.5 : 9.5
      const fontSize = Math.max(8, Math.min(baseFont + 1.5, baseFont / Math.sqrt(Math.max(0.65, globalScale))))
      ctx.font = `${isRoot || isSelected ? '600' : '400'} ${fontSize}px system-ui, -apple-system, sans-serif`

      // 最多支持 2 行，超出按像素宽度截断并显示省略号
      const maxLabelW = isRoot ? 240 : isSelected || isHovered ? 190 : 162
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

  if (canvasEl) {
    canvasEl.addEventListener('pointermove', onPointerMove)
    canvasEl.addEventListener('pointerdown', onPointerDown)
    canvasEl.addEventListener('pointerup', onPointerUp)
    canvasEl.addEventListener('pointerleave', onPointerLeave)
    cleanupPointerListeners = () => {
      canvasEl.removeEventListener('pointermove', onPointerMove)
      canvasEl.removeEventListener('pointerdown', onPointerDown)
      canvasEl.removeEventListener('pointerup', onPointerUp)
      canvasEl.removeEventListener('pointerleave', onPointerLeave)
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
        <a-tooltip title="清空图谱">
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
