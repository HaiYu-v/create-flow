import { onBeforeUnmount, onMounted, type Ref, type ShallowRef } from 'vue'
import type { VueFlowStore } from '@vue-flow/core'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'
import { isTypingTarget } from './useCanvasActions'
import type { MenuState } from './useCanvasContextMenu'

type PanDir = 'up' | 'down' | 'left' | 'right'

const PAN_KEY_MAP: Record<string, PanDir> = {
  w: 'up',
  arrowup: 'up',
  s: 'down',
  arrowdown: 'down',
  a: 'left',
  arrowleft: 'left',
  d: 'right',
  arrowright: 'right',
}

export function useCanvasShortcuts(opts: {
  flow: ShallowRef<VueFlowStore | null>
  settingsOpen: Ref<boolean>
  jsonOpen: Ref<boolean>
  paletteOpen?: Ref<boolean>
  menu: Ref<MenuState | null>
  multiSelectedIds: Ref<string[]>
  copyToClipboard: (ids: string[]) => void
  pasteFromClipboard: (pos?: { x: number; y: number }) => void
  requestDelete: (nodeId: string) => Promise<void>
  requestDeleteMultiple: (ids: string[]) => Promise<void>
}) {
  const graph = useGraphStore()
  const task = useTaskStore()
  const toast = useToastStore()
  const confirm = useConfirmStore()
  const projects = useProjectStore()

  const heldPanDirs = new Set<PanDir>()
  let panFast = false
  let panRafId: number | null = null
  let panLastTime = 0
  // 记录最后一次点击是否落在组件内部内容区（而非节点外边框/标题栏/画布空白处）
  let lastPointerInsideNodeContent = false

  function isPointInNodeContent(target: EventTarget | null, clientX?: number, clientY?: number): boolean {
    const el = target instanceof Element ? target : null
    const contentEl = el?.closest('[data-node-content="true"]') ?? null
    if (!contentEl) return false
    if (typeof clientX === 'number' && typeof clientY === 'number') {
      const nodeEl = el?.closest('.vue-flow__node')
      const rect = nodeEl?.getBoundingClientRect()
      const borderHotZone = 10
      const onNodeBorder =
        rect != null &&
        (clientX - rect.left <= borderHotZone ||
          rect.right - clientX <= borderHotZone ||
          clientY - rect.top <= borderHotZone ||
          rect.bottom - clientY <= borderHotZone)
      if (onNodeBorder) return false
    }
    return true
  }

  function onGlobalPointerDown(event: PointerEvent) {
    lastPointerInsideNodeContent = isPointInNodeContent(event.target, event.clientX, event.clientY)
  }

  function stopPanLoop() {
    heldPanDirs.clear()
    panFast = false
    if (panRafId !== null) {
      cancelAnimationFrame(panRafId)
      panRafId = null
    }
  }

  function stepPan(now: number) {
    if (
      heldPanDirs.size === 0 ||
      !opts.flow.value ||
      opts.settingsOpen.value ||
      confirm.open ||
      opts.jsonOpen.value ||
      opts.paletteOpen?.value
    ) {
      stopPanLoop()
      return
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - panLastTime) / 1000))
    panLastTime = now

    let vx = 0
    let vy = 0
    if (heldPanDirs.has('left')) vx += 1
    if (heldPanDirs.has('right')) vx -= 1
    if (heldPanDirs.has('up')) vy += 1
    if (heldPanDirs.has('down')) vy -= 1

    if (vx !== 0 || vy !== 0) {
      if (vx !== 0 && vy !== 0) {
        vx *= Math.SQRT1_2
        vy *= Math.SQRT1_2
      }
      const speed = panFast ? 1350 : 720
      const vp = opts.flow.value.getViewport()
      opts.flow.value.setViewport({
        x: vp.x + vx * speed * dt,
        y: vp.y + vy * speed * dt,
        zoom: vp.zoom,
      })
    }

    panRafId = requestAnimationFrame(stepPan)
  }

  function startPanLoop() {
    if (panRafId !== null) return
    panLastTime = performance.now()
    panRafId = requestAnimationFrame(stepPan)
  }

  function onKeyup(event: KeyboardEvent) {
    if (event.key === 'Shift') panFast = false
    const dir = PAN_KEY_MAP[event.key.toLowerCase()]
    if (!dir) return
    heldPanDirs.delete(dir)
    if (heldPanDirs.size === 0 && panRafId !== null) {
      cancelAnimationFrame(panRafId)
      panRafId = null
    }
  }

  function onKeydown(event: KeyboardEvent) {
    if (opts.settingsOpen.value) return
    if (confirm.open) return
    const meta = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()

    if (meta && key === 'k' && opts.paletteOpen) {
      event.preventDefault()
      opts.paletteOpen.value = !opts.paletteOpen.value
      return
    }
    if (opts.paletteOpen?.value) return
    if (opts.menu.value && event.key !== 'Escape') return

    if (meta && key === 'enter') {
      event.preventDefault()
      task.run()
      return
    }
    if (meta && key === 's') {
      event.preventDefault()
      projects.flush()
      toast.push('success', '流水线已保存')
      return
    }
    if (meta && key === 'e') {
      event.preventDefault()
      opts.jsonOpen.value = true
      return
    }
    if (isTypingTarget(event.target)) return
    // 焦点或最近点击位于组件内部内容区时，不触发画布/节点级快捷键（如 Delete 删除节点、方向键移画布、Ctrl+C/V/D/Z 等）
    if (
      lastPointerInsideNodeContent ||
      isPointInNodeContent(event.target) ||
      isPointInNodeContent(document.activeElement)
    ) {
      return
    }

    const panDir = PAN_KEY_MAP[key]
    if (
      panDir &&
      !meta &&
      !event.altKey &&
      !opts.jsonOpen.value &&
      !document.querySelector('[role="dialog"]')
    ) {
      event.preventDefault()
      panFast = event.shiftKey
      heldPanDirs.add(panDir)
      startPanLoop()
      return
    }
    if (event.key === 'Shift' && heldPanDirs.size > 0) {
      panFast = true
    }

    if (meta && key === 'z') {
      event.preventDefault()
      if (event.shiftKey) {
        graph.redo()
      } else {
        graph.undo()
      }
      return
    }
    if (meta && key === 'y') {
      event.preventDefault()
      graph.redo()
      return
    }

    if (meta && key === 'c') {
      if (window.getSelection()?.toString()) return
      if (opts.multiSelectedIds.value.length > 0) {
        event.preventDefault()
        opts.copyToClipboard(opts.multiSelectedIds.value)
        return
      }
      if (graph.selectedNodeId) {
        event.preventDefault()
        opts.copyToClipboard([graph.selectedNodeId])
        return
      }
    }
    if (meta && key === 'v') {
      if (graph.hasClipboard) {
        event.preventDefault()
        opts.pasteFromClipboard()
        return
      }
    }
    if (meta && key === 'd') {
      if (opts.multiSelectedIds.value.length > 1) {
        event.preventDefault()
        const createdIds = graph.duplicateNodes(opts.multiSelectedIds.value)
        opts.multiSelectedIds.value = createdIds
        const createdSet = new Set(createdIds)
        for (const n of graph.nodes) n.selected = createdSet.has(n.id)
        return
      }
      if (graph.selectedNodeId) {
        event.preventDefault()
        graph.duplicateNode(graph.selectedNodeId)
        return
      }
    }
    if (event.key === 'Delete') {
      if (opts.multiSelectedIds.value.length > 1) {
        event.preventDefault()
        void opts.requestDeleteMultiple(opts.multiSelectedIds.value)
        return
      }
      if (graph.selectedEdgeId) {
        event.preventDefault()
        graph.removeEdge(graph.selectedEdgeId)
        toast.push('info', '已删除连线')
        return
      }
      if (graph.selectedNodeId) {
        event.preventDefault()
        void opts.requestDelete(graph.selectedNodeId)
        return
      }
    }
    if (event.key === 'Escape') {
      if (opts.menu.value) {
        opts.menu.value = null
        return
      }
      opts.jsonOpen.value = false
      graph.selectNode(null)
      graph.selectEdge(null)
    }
  }

  onMounted(() => {
    window.addEventListener('pointerdown', onGlobalPointerDown, true)
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('keyup', onKeyup)
    window.addEventListener('blur', stopPanLoop)
  })

  onBeforeUnmount(() => {
    window.removeEventListener('pointerdown', onGlobalPointerDown, true)
    window.removeEventListener('keydown', onKeydown)
    window.removeEventListener('keyup', onKeyup)
    window.removeEventListener('blur', stopPanLoop)
    stopPanLoop()
  })
}
