import type { Ref } from 'vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'

export function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  if (!element) return false
  return (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) || element.isContentEditable === true
  )
}

export function useCanvasActions(opts: {
  canvas: Ref<HTMLElement | null>
  multiSelectedIds: Ref<string[]>
  lastPointer: { x: number; y: number; valid: boolean }
  projectPoint: (clientX: number, clientY: number) => { x: number; y: number }
  clearMultiSelection: () => void
}) {
  const graph = useGraphStore()
  const confirm = useConfirmStore()
  const toast = useToastStore()

  async function requestUngroup(groupId: string) {
    const target = graph.nodes.find((item) => item.id === groupId && item.data.kind === 'group')
    if (!target) return

    const ok = await confirm.ask({
      title: `解散分组「${target.data.title}」？`,
      message: '解散后组内节点和连线会保留在当前画布位置。',
      confirmLabel: '解散分组',
    })
    if (!ok) return

    graph.ungroup(groupId)
    toast.push('info', '已解散分组', target.data.title)
  }

  async function requestDelete(nodeId: string) {
    const target = graph.nodes.find((item) => item.id === nodeId)
    if (!target) return
    if (target.data.kind === 'group') {
      await requestUngroup(nodeId)
      return
    }

    const ok = await confirm.ask({
      title: `删除「${target.data.title}」？`,
      message: '这个节点的所有连线会一起移除，操作无法撤销。',
      confirmLabel: '删除节点',
    })
    if (!ok) return

    graph.removeNode(nodeId)
    toast.push('info', '已删除节点', target.data.title)
  }

  async function requestDeleteMultiple(ids: string[]) {
    if (ids.length === 0) return
    const ok = await confirm.ask({
      title: `删除选中的 ${ids.length} 个节点？`,
      message: '相关连线（以及分组内子节点）会一并移除，可通过 Ctrl+Z 撤销。',
      confirmLabel: '删除节点',
    })
    if (!ok) return
    const removed = graph.removeNodes(ids)
    opts.clearMultiSelection()
    if (removed > 0) {
      toast.push('info', `已删除 ${removed} 个节点`)
    }
  }

  function copyToClipboard(ids: string[]) {
    if (ids.length === 0) return
    const count = graph.copyNodes(ids)
    if (count > 0) {
      toast.push('info', `已复制 ${count} 个节点`, '按 Ctrl+V 或右键画布粘贴到鼠标位置（支持跨流水线）')
    }
  }

  function pasteFromClipboard(targetPos?: { x: number; y: number }) {
    if (!graph.hasClipboard) return
    let pos = targetPos
    if (!pos) {
      if (opts.lastPointer.valid) {
        pos = opts.projectPoint(opts.lastPointer.x, opts.lastPointer.y)
      } else if (opts.canvas.value) {
        const rect = opts.canvas.value.getBoundingClientRect()
        pos = opts.projectPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      } else {
        pos = { x: 160, y: 120 }
      }
    }
    const createdIds = graph.pasteClipboard(pos)
    if (createdIds.length === 0) return
    opts.multiSelectedIds.value = createdIds.length > 1 ? createdIds : []
    const createdSet = new Set(createdIds)
    for (const n of graph.nodes) {
      n.selected = createdSet.has(n.id)
    }
    toast.push('success', `已粘贴 ${createdIds.length} 个节点`)
  }

  return {
    requestUngroup,
    requestDelete,
    requestDeleteMultiple,
    copyToClipboard,
    pasteFromClipboard,
  }
}
