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
 * 为树形(td)与横向(lr)计算无重叠的确定性层级树坐标：
 * 1. 优先沿 parent 连线构建主骨架树（跨分支虚线不破坏树层级，避免拉成细长麻花）
 * 2. 没有 parent 入边的节点按角色分层：root 在顶层，claim 在第 1 层，conclusion 在最底层
 * 3. 按子树宽度自底向上分配水平槽位，保证同层节点间距 >= 185px，文字绝不挤在一起
 */
function computeTreeLayout(
  nodes: AtomicArgumentNode[],
  links: ArgumentDagLink[],
  direction: 'td' | 'lr',
): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>()
  if (nodes.length === 0) return pos

  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const childrenMap = new Map<string, string[]>()
  const parentOf = new Map<string, string>()
  for (const n of nodes) childrenMap.set(n.id, [])

  // 先用 parent 关系建树
  for (const l of links) {
    if (l.relation !== 'parent') continue
    if (!nodeMap.has(l.source) || !nodeMap.has(l.target)) continue
    if (parentOf.has(l.target) || l.source === l.target) continue
    parentOf.set(l.target, l.source)
    childrenMap.get(l.source)!.push(l.target)
  }

  // 若整个图几乎没有 parent 连线，则用所有连线做一次无环主树兜底
  if (parentOf.size === 0 && links.length > 0) {
    for (const l of links) {
      if (!nodeMap.has(l.source) || !nodeMap.has(l.target)) continue
      if (parentOf.has(l.target) || l.source === l.target) continue
      // 防止成环
      let cur: string | undefined = l.source
      let cycle = false
      while (cur) {
        if (cur === l.target) {
          cycle = true
          break
        }
        cur = parentOf.get(cur)
      }
      if (!cycle) {
        parentOf.set(l.target, l.source)
        childrenMap.get(l.source)!.push(l.target)
      }
    }
  }

  // 找出主树的根节点，并把无父节点的 conclusion 节点单独排到最底层
  const conclusionsBottom: AtomicArgumentNode[] = []
  const roots: AtomicArgumentNode[] = []
  for (const n of nodes) {
    if (!parentOf.has(n.id)) {
      if (n.role === 'conclusion' && nodes.some((x) => x.role !== 'conclusion')) {
        conclusionsBottom.push(n)
      } else {
        roots.push(n)
      }
    }
  }

  // root 角色优先排在中间/前面，其次 claim，再其次其他
  const roleWeight: Record<ArgumentNodeRole, number> = {
    root: 0,
    claim: 1,
    evidence: 2,
    counter: 3,
    conclusion: 4,
  }
  roots.sort((a, b) => roleWeight[a.role] - roleWeight[b.role])

  // 若存在唯一 root 节点，且存在其他游离（无 parent）的非 root 节点，把它们按深度 1 挂在虚拟根下或紧邻排开
  const primaryRoot = roots.find((r) => r.role === 'root')
  if (primaryRoot && roots.length > 1) {
    const others = roots.filter((r) => r.id !== primaryRoot.id)
    for (const o of others) {
      // 如果它有指向/来自 primaryRoot 的关系或没有父节点，挂为布局子节点（仅用于排版，不改真实连线）
      if (childrenMap.get(primaryRoot.id)!.length < 8) {
        childrenMap.get(primaryRoot.id)!.push(o.id)
        parentOf.set(o.id, primaryRoot.id)
      }
    }
  }

  const finalRoots = nodes.filter(
    (n) => !parentOf.has(n.id) && !conclusionsBottom.some((c) => c.id === n.id),
  )
  finalRoots.sort((a, b) => roleWeight[a.role] - roleWeight[b.role])

  // 计算每个节点的真实层级深度与子树（防止重复访问）
  const visited = new Set<string>()
  const depthMap = new Map<string, number>()

  function buildHierarchy(id: string, depth: number) {
    if (visited.has(id)) return
    visited.add(id)
    depthMap.set(id, depth)
    const kids = (childrenMap.get(id) ?? []).filter((k) => !visited.has(k))
    childrenMap.set(id, kids)
    for (const k of kids) {
      buildHierarchy(k, depth + 1)
    }
  }

  for (const r of finalRoots) {
    buildHierarchy(r.id, 0)
  }

  // 记录每个节点子树所需像素尺寸
  const subWMap = new Map<string, number>()
  const subHMap = new Map<string, number>()

  if (direction === 'td') {
    const NODE_COL_W = 195
    const COL_GAP = 24
    const LEVEL_GAP = 132
    const RIGHT_INDENT = 165
    const RIGHT_ROW_GAP = 76

    // 自底向上测量：第 1~3 层(depth 0,1,2)水平铺开；第 4 层(depth>=3)开始子节点往右偏移并纵向堆叠
    function measureTd(id: string): { w: number; h: number } {
      const depth = depthMap.get(id) ?? 0
      const kids = childrenMap.get(id) ?? []
      if (kids.length === 0) {
        subWMap.set(id, NODE_COL_W)
        subHMap.set(id, RIGHT_ROW_GAP)
        return { w: NODE_COL_W, h: RIGHT_ROW_GAP }
      }

      if (depth >= 2) {
        // 子节点位于第 4 层及更深层：整体往右缩进并纵向排列
        let maxChildW = 0
        let totalKidsH = 0
        for (const k of kids) {
          const m = measureTd(k)
          if (m.w > maxChildW) maxChildW = m.w
          totalKidsH += m.h
        }
        const w = Math.max(NODE_COL_W, RIGHT_INDENT + maxChildW)
        const h = RIGHT_ROW_GAP + totalKidsH
        subWMap.set(id, w)
        subHMap.set(id, h)
        return { w, h }
      }

      // 第 1~2 层节点的子节点（即第 2~3 层）：水平并排展开
      let totalKidsW = 0
      let maxChildH = 0
      kids.forEach((k, idx) => {
        const m = measureTd(k)
        totalKidsW += m.w + (idx > 0 ? COL_GAP : 0)
        if (m.h > maxChildH) maxChildH = m.h
      })
      const w = Math.max(NODE_COL_W, totalKidsW)
      const h = LEVEL_GAP + maxChildH
      subWMap.set(id, w)
      subHMap.set(id, h)
      return { w, h }
    }

    function assignTd(id: string, leftX: number, topY: number) {
      const depth = depthMap.get(id) ?? 0
      const kids = childrenMap.get(id) ?? []
      const ownW = subWMap.get(id) ?? NODE_COL_W

      if (depth >= 2) {
        // 本节点靠左侧基线，第 4 层起的子节点往右缩进并逐行向下展开
        const nodeX = leftX + NODE_COL_W / 2
        pos.set(id, { x: nodeX, y: topY })
        let curY = topY + RIGHT_ROW_GAP
        for (const k of kids) {
          assignTd(k, leftX + RIGHT_INDENT, curY)
          curY += subHMap.get(k) ?? RIGHT_ROW_GAP
        }
        return
      }

      // 第 1~3 层：父节点居中，子节点水平排布
      const nodeX = leftX + ownW / 2
      pos.set(id, { x: nodeX, y: topY })
      if (kids.length === 0) return
      let totalKidsW = 0
      kids.forEach((k, idx) => {
        totalKidsW += (subWMap.get(k) ?? NODE_COL_W) + (idx > 0 ? COL_GAP : 0)
      })
      let curX = nodeX - totalKidsW / 2
      for (const k of kids) {
        const kw = subWMap.get(k) ?? NODE_COL_W
        assignTd(k, curX, topY + LEVEL_GAP)
        curX += kw + COL_GAP
      }
    }

    let totalRootW = 0
    finalRoots.forEach((r, idx) => {
      const m = measureTd(r.id)
      totalRootW += m.w + (idx > 0 ? COL_GAP * 2 : 0)
    })
    let curRootX = -totalRootW / 2
    for (const r of finalRoots) {
      const rw = subWMap.get(r.id) ?? NODE_COL_W
      assignTd(r.id, curRootX, 0)
      curRootX += rw + COL_GAP * 2
    }

    // 把最底层的 conclusion 节点居中排在所有节点最下方
    if (conclusionsBottom.length > 0) {
      let maxY = 0
      for (const p of pos.values()) {
        if (p.y > maxY) maxY = p.y
      }
      const bottomY = maxY + LEVEL_GAP
      conclusionsBottom.forEach((c, idx) => {
        const offset = (idx - (conclusionsBottom.length - 1) / 2) * NODE_COL_W
        pos.set(c.id, { x: offset, y: bottomY })
      })
    }
    return pos
  }

  // 横向(lr)布局保持等宽槽位树排布
  const spanMap = new Map<string, number>()
  function measureLr(id: string): number {
    const kids = childrenMap.get(id) ?? []
    if (kids.length === 0) {
      spanMap.set(id, 1)
      return 1
    }
    let total = 0
    for (const k of kids) total += measureLr(k)
    const span = Math.max(1, total)
    spanMap.set(id, span)
    return span
  }

  let totalRootSpan = 0
  for (const r of finalRoots) totalRootSpan += measureLr(r.id)

  const slotGap = 92
  const levelGap = 225

  function assignLr(id: string, startSlot: number) {
    const span = spanMap.get(id) ?? 1
    const depth = depthMap.get(id) ?? 0
    const centerSlot = startSlot + span / 2 - totalRootSpan / 2
    pos.set(id, { x: depth * levelGap, y: centerSlot * slotGap })

    let cursor = startSlot
    for (const k of childrenMap.get(id) ?? []) {
      const kSpan = spanMap.get(k) ?? 1
      assignLr(k, cursor)
      cursor += kSpan
    }
  }

  let rootCursor = 0
  for (const r of finalRoots) {
    const rSpan = spanMap.get(r.id) ?? 1
    assignLr(r.id, rootCursor)
    rootCursor += rSpan
  }

  if (conclusionsBottom.length > 0) {
    let maxDepth = 0
    for (const d of depthMap.values()) {
      if (d > maxDepth) maxDepth = d
    }
    const bottomDepth = maxDepth + 1
    conclusionsBottom.forEach((c, idx) => {
      const offset = (idx - (conclusionsBottom.length - 1) / 2) * slotGap
      pos.set(c.id, { x: bottomDepth * levelGap, y: offset })
    })
  }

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
