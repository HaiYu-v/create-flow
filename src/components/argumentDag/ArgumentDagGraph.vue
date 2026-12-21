<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ForceGraph, { type LinkObject, type NodeObject } from 'force-graph'
import { LocateFixed, Plus } from '@lucide/vue'
import {
  ARGUMENT_RELATION_META,
  ARGUMENT_ROLE_META,
  type ArgumentDagData,
  type ArgumentDagLink,
  type AtomicArgumentNode,
} from '@/types/argumentDag'

type DagLayoutMode = 'td' | 'lr' | 'radialout' | 'free'

interface FGNode extends NodeObject {
  id: string
  raw: AtomicArgumentNode
  __pillW?: number
  __pillH?: number
}

interface FGLink extends LinkObject<FGNode> {
  id: string
  raw: ArgumentDagLink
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
  // 保留已有节点的坐标以减少重排抖动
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
      graphInstance?.zoomToFit(320, 36)
    }, 260)
  }
}

function applyLayoutMode(mode: DagLayoutMode) {
  layoutMode.value = mode
  if (!graphInstance) return
  graphInstance
    .dagMode((mode === 'free' ? null : mode) as 'td')
    .dagLevelDistance(mode === 'lr' ? 118 : 74)
    .d3ReheatSimulation()
  if (fitTimer) clearTimeout(fitTimer)
  fitTimer = setTimeout(() => {
    graphInstance?.zoomToFit(320, 36)
  }, 320)
}

function zoomToFit() {
  graphInstance?.zoomToFit(320, 36)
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
    .dagLevelDistance(74)
    .onDagError(() => false)
    .cooldownTicks(100)
    .linkDirectionalArrowLength(5)
    .linkDirectionalArrowRelPos(0.88)
    .linkWidth((l) => {
      const isSelectedLink =
        props.selectedId &&
        (String(typeof l.source === 'object' ? l.source?.id : l.source) === props.selectedId ||
          String(typeof l.target === 'object' ? l.target?.id : l.target) === props.selectedId)
      return isSelectedLink ? 2 : 1.25
    })
    .linkColor((l) => {
      const meta = ARGUMENT_RELATION_META[l.raw.relation]
      return meta?.color ?? '#8b95a5'
    })
    .linkLineDash((l) => (ARGUMENT_RELATION_META[l.raw.relation]?.dashed ? [4, 3] : []))
    .linkCanvasObjectMode(() => 'after')
    .linkCanvasObject((link, ctx, globalScale) => {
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
      // 默认父子拆解在缩放很小时不画文字以免遮挡，跨分支关系始终显示
      if (link.raw.relation === 'parent' && !link.raw.label?.trim() && globalScale < 0.75) return

      const mx = (src.x + tgt.x) / 2
      const my = (src.y + tgt.y) / 2
      const fontSize = Math.max(7.5, Math.min(10, 9 / Math.sqrt(Math.max(0.5, globalScale))))
      ctx.font = `500 ${fontSize}px system-ui, -apple-system, sans-serif`
      const tw = ctx.measureText(text).width
      const padX = 4
      const padY = 2
      const light = isLightTheme()
      ctx.fillStyle = light ? 'rgba(255,255,255,0.88)' : 'rgba(18,21,28,0.88)'
      drawRoundedRect(ctx, mx - tw / 2 - padX, my - fontSize / 2 - padY, tw + padX * 2, fontSize + padY * 2, 4)
      ctx.fill()
      ctx.fillStyle = meta?.color ?? (light ? '#475569' : '#94a3b8')
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, mx, my)
    })
    .nodeCanvasObject((node, ctx, globalScale) => {
      const x = node.x ?? 0
      const y = node.y ?? 0
      const raw = node.raw
      const roleMeta = ARGUMENT_ROLE_META[raw.role] ?? ARGUMENT_ROLE_META.claim
      const isSelected = props.selectedId === node.id
      const isHovered = hoveredId === node.id
      const light = isLightTheme()

      const label = truncateText(raw.title || '未命名论点', props.compact ? 11 : 15)
      const fontSize = Math.max(9.5, Math.min(12.5, 11 / Math.sqrt(Math.max(0.6, globalScale))))
      ctx.font = `${isSelected ? '600' : '500'} ${fontSize}px system-ui, -apple-system, sans-serif`
      const textWidth = ctx.measureText(label).width

      const verifiedCount = raw.evidences.filter((e) => e.status === 'verified').length
      const pendingCount = raw.evidences.filter((e) => e.status === 'pending').length
      const hasBadge = verifiedCount > 0 || pendingCount > 0

      const padX = 10
      const pillH = Math.max(24, fontSize + 13)
      const badgeExtra = hasBadge ? 22 : 0
      const pillW = Math.max(66, textWidth + padX * 2 + 10 + badgeExtra)
      node.__pillW = pillW
      node.__pillH = pillH

      const left = x - pillW / 2
      const top = y - pillH / 2

      // 选中光晕
      if (isSelected) {
        ctx.save()
        ctx.shadowColor = roleMeta.color
        ctx.shadowBlur = 12
        drawRoundedRect(ctx, left - 1.5, top - 1.5, pillW + 3, pillH + 3, 9)
        ctx.fillStyle = roleMeta.bg
        ctx.fill()
        ctx.restore()
      }

      // 节点卡片底色
      drawRoundedRect(ctx, left, top, pillW, pillH, 8)
      ctx.fillStyle = light
        ? isSelected
          ? '#ffffff'
          : isHovered
            ? '#f8fafc'
            : '#f1f5f9'
        : isSelected
          ? '#1e2433'
          : isHovered
            ? '#1a202d'
            : '#141821'
      ctx.fill()

      // 边框
      ctx.lineWidth = isSelected ? 1.8 : 1
      ctx.strokeStyle = isSelected
        ? roleMeta.color
        : isHovered
          ? roleMeta.color
          : light
            ? 'rgba(100,116,139,0.28)'
            : 'rgba(148,163,184,0.22)'
      ctx.stroke()

      // 左侧角色色点
      ctx.beginPath()
      ctx.arc(left + 9, y, 3.2, 0, Math.PI * 2)
      ctx.fillStyle = roleMeta.color
      ctx.fill()

      // 论点标题
      ctx.fillStyle = light ? '#0f172a' : '#e5e7eb'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, left + 16, y + 0.5)

      // 右侧数据状态小圆点/数字
      if (hasBadge) {
        const badgeText = pendingCount > 0 ? `?${pendingCount}` : `${verifiedCount}`
        const badgeColor = pendingCount > 0 ? '#f59e0b' : '#10b981'
        const bx = left + pillW - 12
        ctx.font = `600 ${Math.max(7.5, fontSize - 2.5)}px ui-monospace, monospace`
        ctx.fillStyle = badgeColor
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(badgeText, bx, y + 0.5)
      }
    })
    .nodePointerAreaPaint((node, paintColor, ctx) => {
      const w = (node.__pillW ?? 88) + 6
      const h = (node.__pillH ?? 28) + 6
      const x = (node.x ?? 0) - w / 2
      const y = (node.y ?? 0) - h / 2
      ctx.fillStyle = paintColor
      ctx.fillRect(x, y, w, h)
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
    class="relative flex h-full min-h-[240px] w-full flex-col overflow-hidden rounded-lg bg-ui-950/70"
    @mousedown.stop
    @wheel.stop
  >
    <!-- 顶部浮层工具栏：布局切换与快捷操作 -->
    <div class="pointer-events-none absolute inset-x-2 top-2 z-10 flex items-center justify-between gap-1.5">
      <div class="pointer-events-auto flex items-center gap-0.5 rounded-md bg-ui-900/85 p-0.5 backdrop-blur-sm">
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
            class="flex size-[24px] items-center justify-center rounded-md bg-ui-900/85 text-ui-300 backdrop-blur-sm transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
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
      <div class="text-[10px] text-ui-500">切到「对话」让智能体拆解，或点右上角手动添加</div>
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
