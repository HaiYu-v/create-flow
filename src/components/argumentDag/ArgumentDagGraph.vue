<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ForceGraph, { type LinkObject, type NodeObject } from 'force-graph'
import { LocateFixed, Plus } from '@lucide/vue'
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
}>()

const containerRef = ref<HTMLDivElement | null>(null)
const layoutMode = ref<DagLayoutMode>('td')
let graphInstance: ForceGraph<FGNode, FGLink> | null = null
let resizeObserver: ResizeObserver | null = null
let fitTimer: ReturnType<typeof setTimeout> | null = null
let hoveredId: string | null = null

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
  if (role === 'root') return 9.5
  if (role === 'claim') return 6.5
  if (role === 'conclusion') return 6.5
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

function syncGraphData(autoFit = false) {
  if (!graphInstance) return
  const prevNodes = new Map<string, FGNode>()
  for (const n of graphInstance.graphData().nodes) {
    if (n.id) prevNodes.set(String(n.id), n)
  }

  const fgNodes: FGNode[] = props.dag.nodes.map((node) => {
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
  const fgLinks: FGLink[] = props.dag.links
    .filter((l) => nodeIds.has(l.source) && nodeIds.has(l.target))
    .map((l) => ({
      id: l.id,
      source: l.source,
      target: l.target,
      raw: l,
    }))

  graphInstance.graphData({ nodes: fgNodes, links: fgLinks })

  if (autoFit && fgNodes.length > 0) {
    if (fitTimer) clearTimeout(fitTimer)
    fitTimer = setTimeout(() => {
      graphInstance?.zoomToFit(320, 42)
    }, 280)
  }
}

function applyLayoutMode(mode: DagLayoutMode) {
  layoutMode.value = mode
  if (!graphInstance) return
  graphInstance
    .dagMode((mode === 'free' ? null : mode) as 'td')
    .dagLevelDistance(mode === 'lr' ? 140 : 88)
    .d3ReheatSimulation()
  if (fitTimer) clearTimeout(fitTimer)
  fitTimer = setTimeout(() => {
    graphInstance?.zoomToFit(320, 42)
  }, 320)
}

function zoomToFit() {
  graphInstance?.zoomToFit(320, 42)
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
    .dagMode(layoutMode.value === 'free' ? (null as unknown as 'td') : layoutMode.value)
    .dagLevelDistance(88)
    .onDagError(() => false)
    .cooldownTicks(110)
    // 增大斥力让同层文字标签自然错开、减少重叠
    .d3AlphaDecay(0.03)
    .linkCurvature((l) => (l.raw.relation === 'parent' ? 0 : 0.26))
    .linkDirectionalArrowLength((l) => (l.raw.relation === 'parent' ? 0 : 3.6))
    .linkDirectionalArrowRelPos(0.92)
    .linkWidth((l) => {
      const isCross = l.raw.relation !== 'parent'
      const srcId = String(typeof l.source === 'object' ? l.source?.id : l.source)
      const tgtId = String(typeof l.target === 'object' ? l.target?.id : l.target)
      const isRelated = Boolean(props.selectedId && (srcId === props.selectedId || tgtId === props.selectedId))
      if (isRelated) return isCross ? 2.1 : 1.5
      return isCross ? 1.45 : 1
    })
    .linkColor((l) => {
      const light = isLightTheme()
      if (l.raw.relation === 'parent') {
        return light ? 'rgba(100, 116, 139, 0.35)' : 'rgba(148, 163, 184, 0.32)'
      }
      return ARGUMENT_RELATION_META[l.raw.relation]?.color ?? '#34d399'
    })
    .linkLineDash((l) => (l.raw.relation === 'parent' ? [] : [5, 4]))
    .linkCanvasObjectMode(() => 'after')
    .linkCanvasObject((link, ctx, globalScale) => {
      // 父子结构线不画标签（除非用户显式写了自定义 label）
      if (link.raw.relation === 'parent' && !link.raw.label?.trim()) return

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

      const meta = ARGUMENT_RELATION_META[link.raw.relation]
      const text = link.raw.label?.trim() || meta?.label || ''
      if (!text) return

      // 若是二次贝塞尔曲线，使用 __controlPoints 精准定位曲线中点
      let mx = (src.x + tgt.x) / 2
      let my = (src.y + tgt.y) / 2
      const cp = link.__controlPoints
      if (Array.isArray(cp) && cp.length >= 2) {
        mx = 0.25 * src.x + 0.5 * cp[0] + 0.25 * tgt.x
        my = 0.25 * src.y + 0.5 * cp[1] + 0.25 * tgt.y
      }

      const fontSize = Math.max(7.5, Math.min(10, 9.2 / Math.sqrt(Math.max(0.55, globalScale))))
      ctx.font = `500 ${fontSize}px system-ui, -apple-system, sans-serif`
      const tw = ctx.measureText(text).width
      const padX = 5
      const padY = 2.2
      const boxW = tw + padX * 2
      const boxH = fontSize + padY * 2
      const color = meta?.color ?? '#34d399'
      const light = isLightTheme()

      drawRoundedRect(ctx, mx - boxW / 2, my - boxH / 2, boxW, boxH, 4)
      ctx.fillStyle = light ? 'rgba(255, 255, 255, 0.94)' : 'rgba(11, 17, 32, 0.92)'
      ctx.fill()
      ctx.lineWidth = 1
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

      const r = nodeDotRadius(raw.role)
      node.__hitR = r + 6

      // 根节点发光光晕 / 选中外圈光环
      if (raw.role === 'root' || isSelected || isHovered) {
        ctx.save()
        ctx.beginPath()
        ctx.arc(x, y, r + (isSelected ? 4.5 : 3), 0, Math.PI * 2)
        ctx.fillStyle = roleMeta.bg
        ctx.fill()
        if (isSelected) {
          ctx.lineWidth = 1.5
          ctx.strokeStyle = roleMeta.color
          ctx.stroke()
        }
        ctx.restore()
      }

      // 节点发光圆点
      ctx.save()
      ctx.shadowColor = roleMeta.color
      ctx.shadowBlur = raw.role === 'root' ? 14 : isSelected ? 12 : 6
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fillStyle = roleMeta.color
      ctx.fill()
      ctx.restore()

      // 若有待补充数据，在圆点右上角画一个琥珀色小提示点
      const pendingCount = raw.evidences.filter((e) => e.status === 'pending').length
      if (pendingCount > 0) {
        ctx.beginPath()
        ctx.arc(x + r * 0.85, y - r * 0.85, 2.5, 0, Math.PI * 2)
        ctx.fillStyle = '#f59e0b'
        ctx.fill()
      }

      // 圆点正下方的论点文字
      const isRoot = raw.role === 'root'
      const isBranch = raw.role === 'claim' || raw.role === 'conclusion'
      const baseFont = isRoot ? 12.5 : isBranch ? 10.5 : 9.5
      const fontSize = Math.max(8, Math.min(baseFont + 1.5, baseFont / Math.sqrt(Math.max(0.65, globalScale))))
      const label = truncateText(raw.title || '未命名论点', isRoot ? 22 : props.compact ? 16 : 20)
      ctx.font = `${isRoot || isSelected ? '600' : '400'} ${fontSize}px system-ui, -apple-system, sans-serif`
      const tw = ctx.measureText(label).width
      const labelY = y + r + fontSize * 0.85 + 3

      node.__labelW = tw + 8
      node.__labelH = fontSize + 6

      // 给文字加极浅底晕，避免被交叉连线遮挡看不清
      ctx.fillStyle = light ? 'rgba(248, 250, 252, 0.72)' : 'rgba(11, 17, 32, 0.65)'
      drawRoundedRect(ctx, x - tw / 2 - 3, labelY - fontSize / 2 - 1.5, tw + 6, fontSize + 3, 3)
      ctx.fill()

      ctx.fillStyle = light
        ? isRoot || isSelected
          ? '#0f172a'
          : '#334155'
        : isRoot || isSelected
          ? '#f8fafc'
          : '#cbd5e1'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, x, labelY)
    })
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
    .onNodeHover((node) => {
      hoveredId = node?.id ?? null
      if (containerRef.value) {
        containerRef.value.style.cursor = node ? 'pointer' : 'grab'
      }
    })
    .onNodeClick((node) => {
      emit('select', node.id)
    })
    .onBackgroundClick(() => {
      emit('select', null)
    })

  // 调大节点间斥力，让同层论点文字有足够水平间距
  const charge = fg.d3Force('charge') as { strength?: (n: number) => void } | undefined
  charge?.strength?.(-260)

  graphInstance = fg
  syncGraphData(true)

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
