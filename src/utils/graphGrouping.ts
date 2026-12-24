import { NODE_DEFS } from '@/data/nodeDefs'
import type { FlowNode } from '@/types/graph'
import { nextNodeId } from './graphEdgeUtils'

/** Compute absolute canvas position of a node (adding parent group offset if grouped). */
export function absoluteNodePosition(nodes: FlowNode[], node: FlowNode): { x: number; y: number } {
  if (!node.parentNode) return { x: node.position.x, y: node.position.y }
  const parent = nodes.find((n) => n.id === node.parentNode)
  if (!parent) return { x: node.position.x, y: node.position.y }
  return {
    x: parent.position.x + node.position.x,
    y: parent.position.y + node.position.y,
  }
}

/** Recompute a group's position & size to tightly wrap all its children. Returns whether the group was removed (empty). */
export function fitGroupBoundsInList(
  nodes: FlowNode[],
  groupId: string,
): { nodes: FlowNode[]; removed: boolean; changed: boolean } {
  const group = nodes.find((n) => n.id === groupId && n.data.kind === 'group')
  if (!group) return { nodes, removed: false, changed: false }
  const children = nodes.filter((n) => n.parentNode === groupId)
  if (children.length === 0) {
    return { nodes: nodes.filter((n) => n.id !== groupId), removed: true, changed: true }
  }

  const PAD_X = 24
  const PAD_TOP = 48
  const PAD_BOTTOM = 24

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const child of children) {
    const w = child.dimensions?.width ?? NODE_DEFS[child.data.kind]?.width ?? 260
    const h = child.dimensions?.height ?? 160
    minX = Math.min(minX, child.position.x)
    minY = Math.min(minY, child.position.y)
    maxX = Math.max(maxX, child.position.x + w)
    maxY = Math.max(maxY, child.position.y + h)
  }

  const shiftX = Math.round(minX - PAD_X)
  const shiftY = Math.round(minY - PAD_TOP)
  const newW = Math.max(280, Math.round(maxX - minX + PAD_X * 2))
  const newH = Math.max(180, Math.round(maxY - minY + PAD_TOP + PAD_BOTTOM))

  group.position = {
    x: Math.round(group.position.x + shiftX),
    y: Math.round(group.position.y + shiftY),
  }
  group.style = { width: `${newW}px`, height: `${newH}px` }

  if (shiftX !== 0 || shiftY !== 0) {
    for (const child of children) {
      child.position = {
        x: Math.round(child.position.x - shiftX),
        y: Math.round(child.position.y - shiftY),
      }
    }
  }
  return { nodes, removed: false, changed: true }
}

/** Lightweight live expansion on right/bottom edges while dragging a child node. */
export function expandGroupLiveInList(nodes: FlowNode[], groupId: string) {
  const group = nodes.find((n) => n.id === groupId && n.data.kind === 'group')
  if (!group) return
  const children = nodes.filter((n) => n.parentNode === groupId)
  if (children.length === 0) return

  const PAD_X = 24
  const PAD_BOTTOM = 24
  const styleObj =
    group.style && typeof group.style === 'object'
      ? (group.style as Record<string, string | number>)
      : {}
  const curW = Number.parseFloat(String(styleObj.width ?? 360)) || 360
  const curH = Number.parseFloat(String(styleObj.height ?? 240)) || 240

  let needW = curW
  let needH = curH
  for (const child of children) {
    const w = child.dimensions?.width ?? NODE_DEFS[child.data.kind]?.width ?? 260
    const h = child.dimensions?.height ?? 160
    needW = Math.max(needW, Math.round(child.position.x + w + PAD_X))
    needH = Math.max(needH, Math.round(child.position.y + h + PAD_BOTTOM))
  }

  if (needW !== curW || needH !== curH) {
    group.style = { width: `${needW}px`, height: `${needH}px` }
  }
}

function getGroupRect(
  nodes: FlowNode[],
  group: FlowNode,
): { x1: number; y1: number; x2: number; y2: number } {
  const abs = absoluteNodePosition(nodes, group)
  const styleObj =
    group.style && typeof group.style === 'object'
      ? (group.style as Record<string, string | number>)
      : {}
  const w = Number.parseFloat(String(styleObj.width ?? '')) || group.dimensions?.width || 360
  const h = Number.parseFloat(String(styleObj.height ?? '')) || group.dimensions?.height || 240
  return {
    x1: abs.x,
    y1: abs.y,
    x2: abs.x + w,
    y2: abs.y + h,
  }
}

/** Pin selected non-group nodes into a new movable group container. */
export function createGroupForNodes(
  nodes: FlowNode[],
  ids: string[],
  title?: string,
): { nodes: FlowNode[]; groupNode: FlowNode } | null {
  const targets = nodes.filter((n) => ids.includes(n.id) && n.data.kind !== 'group')
  if (targets.length === 0) return null

  const PAD_X = 24
  const PAD_TOP = 48
  const PAD_BOTTOM = 24

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  const absMap = new Map<string, { x: number; y: number }>()
  const targetIds = new Set<string>()

  const includeNode = (node: FlowNode) => {
    if (targetIds.has(node.id)) return false
    const abs = absoluteNodePosition(nodes, node)
    absMap.set(node.id, abs)
    targetIds.add(node.id)
    const w = node.dimensions?.width ?? NODE_DEFS[node.data.kind]?.width ?? 260
    const h = node.dimensions?.height ?? 160
    minX = Math.min(minX, abs.x)
    minY = Math.min(minY, abs.y)
    maxX = Math.max(maxX, abs.x + w)
    maxY = Math.max(maxY, abs.y + h)
    return true
  }

  for (const node of targets) {
    includeNode(node)
  }

  let groupX = Math.round(minX - PAD_X)
  let groupY = Math.round(minY - PAD_TOP)
  let groupW = Math.max(280, Math.round(maxX - minX + PAD_X * 2))
  let groupH = Math.max(180, Math.round(maxY - minY + PAD_TOP + PAD_BOTTOM))

  // Dissolve any existing group completely wrapped by the new group (or whose children are all selected).
  const dissolvedGroupIds = new Set<string>()
  const allGroups = nodes.filter((n) => n.data.kind === 'group')
  let changed = true
  while (changed) {
    changed = false
    const gx2Bound = groupX + groupW
    const gy2Bound = groupY + groupH
    for (const group of allGroups) {
      if (dissolvedGroupIds.has(group.id)) continue
      const children = nodes.filter((n) => n.parentNode === group.id)
      const rect = getGroupRect(nodes, group)
      const wrappedByBounds =
        rect.x1 >= groupX && rect.y1 >= groupY && rect.x2 <= gx2Bound && rect.y2 <= gy2Bound
      const allChildrenSelected =
        children.length > 0 && children.every((child) => targetIds.has(child.id))

      if (!wrappedByBounds && !allChildrenSelected) continue

      dissolvedGroupIds.add(group.id)
      for (const child of children) {
        if (child.data.kind !== 'group' && includeNode(child)) {
          changed = true
        }
      }
      if (changed) {
        groupX = Math.round(minX - PAD_X)
        groupY = Math.round(minY - PAD_TOP)
        groupW = Math.max(280, Math.round(maxX - minX + PAD_X * 2))
        groupH = Math.max(180, Math.round(maxY - minY + PAD_TOP + PAD_BOTTOM))
      }
    }
  }

  const existingGroups = nodes.filter(
    (n) => n.data.kind === 'group' && !dissolvedGroupIds.has(n.id),
  ).length
  const groupId = `g-${nextNodeId(nodes)}-${Date.now().toString(36).slice(-3)}`
  const groupNode: FlowNode = {
    id: groupId,
    type: 'group',
    position: { x: groupX, y: groupY },
    zIndex: -1,
    draggable: true,
    dragHandle: '.group-drag-handle',
    style: { width: `${groupW}px`, height: `${groupH}px` },
    data: {
      kind: 'group',
      title: title?.trim() || `节点组 ${existingGroups + 1}`,
      widgets: {},
      locked: false,
      state: 'idle',
      progress: 0,
    },
  }

  const updatedRest = nodes
    .filter((node) => !dissolvedGroupIds.has(node.id))
    .map((node) => {
      if (!targetIds.has(node.id)) return node
      const abs = absMap.get(node.id)!
      return {
        ...node,
        parentNode: groupId,
        position: {
          x: Math.round(abs.x - groupX),
          y: Math.round(abs.y - groupY),
        },
        selected: false,
        draggable: true,
      }
    })

  return {
    groupNode,
    nodes: [
      ...updatedRest.filter((n) => n.data.kind === 'group'),
      groupNode,
      ...updatedRest.filter((n) => n.data.kind !== 'group'),
    ],
  }
}
