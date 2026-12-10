import { broadcastLivePatches } from './livePatchBus'

export type GoalTreeNodeStatus = 'running' | 'waiting_children' | 'done' | 'error' | 'cancelled'

export interface GoalTreeNode {
  id: string
  parentId: string | null
  fromNodeId: string
  fromName: string
  toNodeId: string
  toName: string
  task: string
  reply: string
  status: GoalTreeNodeStatus
  /** 本节点自身执行轮次是否已正常完成（只有自身完成且全部子节点也完成时，status 才能标为 done） */
  selfDone?: boolean
  createdAt: number
  updatedAt: number
  finishedAt?: number
}

const treeNodes: GoalTreeNode[] = []
/** 每个节点当前正在执行的最新任务树节点 ID（用于多级嵌套：父 -> 子 -> 孙） */
const activeTreeIdByNode = new Map<string, string>()
let treeSeq = 0

function getDirectChildren(parentId: string): GoalTreeNode[] {
  return treeNodes.filter((n) => n.parentId === parentId)
}

/** 只有当直接子节点全部为 done（因为每个子节点自身也递归遵循此规则）时，才视为子任务全部完成 */
function areAllChildrenDone(parentId: string): boolean {
  const children = getDirectChildren(parentId)
  return children.every((c) => c.status === 'done')
}

/** 向上联动刷新父/祖先节点状态：绝不允许在仍有未完成子任务时标为 done */
function reconcileAncestors(startParentId: string | null, now: number): void {
  const visited = new Set<string>()
  let curId = startParentId
  while (curId && !visited.has(curId)) {
    visited.add(curId)
    const parent = treeNodes.find((n) => n.id === curId)
    if (!parent) break
    const allDone = areAllChildrenDone(parent.id)
    if (parent.status === 'done' && !allDone) {
      parent.selfDone = true
      parent.status = 'waiting_children'
      parent.finishedAt = undefined
      parent.updatedAt = now
      if (parent.toNodeId) {
        activeTreeIdByNode.set(parent.toNodeId, parent.id)
      }
    } else if (parent.status === 'waiting_children' && parent.selfDone && allDone) {
      parent.status = 'done'
      parent.finishedAt = now
      parent.updatedAt = now
      if (activeTreeIdByNode.get(parent.toNodeId) === parent.id) {
        activeTreeIdByNode.delete(parent.toNodeId)
      }
    }
    curId = parent.parentId
  }
}

function syncTreeToFrontend(): void {
  broadcastLivePatches([
    {
      nodeId: '__ALL__',
      key: '__GOAL_TREE_SYNC__',
      value: JSON.stringify(treeNodes),
    },
  ])
}

export function listGoalTreeNodes(): GoalTreeNode[] {
  return treeNodes.map((n) => ({ ...n }))
}

export function getGoalTreeNode(id: string): GoalTreeNode | undefined {
  const found = treeNodes.find((n) => n.id === id)
  return found ? { ...found } : undefined
}

export function clearGoalTaskTree(): void {
  treeNodes.length = 0
  activeTreeIdByNode.clear()
  syncTreeToFrontend()
}

export function recordGoalDispatch(opts: {
  parentTreeId?: string | null
  fromNodeId: string
  fromName: string
  toNodeId: string
  toName: string
  task: string
}): GoalTreeNode {
  treeSeq += 1
  const now = Date.now()
  const resolvedParentId =
    opts.parentTreeId !== undefined
      ? opts.parentTreeId
      : (activeTreeIdByNode.get(opts.fromNodeId) ?? null)

  const node: GoalTreeNode = {
    id: `gt-${now.toString(36)}-${treeSeq}`,
    parentId: resolvedParentId,
    fromNodeId: opts.fromNodeId,
    fromName: opts.fromName || opts.fromNodeId,
    toNodeId: opts.toNodeId,
    toName: opts.toName || opts.toNodeId,
    task: (opts.task ?? '').trim(),
    reply: '',
    status: 'running',
    createdAt: now,
    updatedAt: now,
  }
  treeNodes.push(node)
  if (treeNodes.length > 300) {
    treeNodes.splice(0, treeNodes.length - 300)
  }
  if (opts.toNodeId) {
    activeTreeIdByNode.set(opts.toNodeId, node.id)
  }
  if (resolvedParentId) {
    reconcileAncestors(resolvedParentId, now)
  }
  syncTreeToFrontend()
  return { ...node }
}

export function updateGoalTreeNode(opts: {
  id?: string
  toNodeId?: string
  fromNodeId?: string
  status?: GoalTreeNodeStatus
  reply?: string
  appendReply?: boolean
}): GoalTreeNode | null {
  let target: GoalTreeNode | undefined
  if (opts.id) {
    target = treeNodes.find((n) => n.id === opts.id)
  }
  if (!target && opts.toNodeId) {
    const activeId = activeTreeIdByNode.get(opts.toNodeId)
    if (activeId) target = treeNodes.find((n) => n.id === activeId)
    if (!target) {
      for (let i = treeNodes.length - 1; i >= 0; i -= 1) {
        const cur = treeNodes[i]
        if (
          cur.toNodeId === opts.toNodeId &&
          (!opts.fromNodeId || cur.fromNodeId === opts.fromNodeId)
        ) {
          target = cur
          break
        }
      }
    }
  }
  if (!target) return null
  const now = Date.now()
  if (typeof opts.reply === 'string') {
    const clean = opts.reply.trim()
    if (clean) {
      target.reply =
        opts.appendReply && target.reply
          ? `${target.reply}\n\n---\n\n${clean}`
          : clean
    }
  }
  if (opts.status === 'done') {
    target.selfDone = true
    if (areAllChildrenDone(target.id)) {
      target.status = 'done'
      target.finishedAt = now
      if (activeTreeIdByNode.get(target.toNodeId) === target.id) {
        activeTreeIdByNode.delete(target.toNodeId)
      }
    } else {
      // 子任务尚未全部完成（仍在运行、无回复、失败或被打断），绝不提前标为 done
      target.status = 'waiting_children'
      target.finishedAt = undefined
      if (target.toNodeId) {
        activeTreeIdByNode.set(target.toNodeId, target.id)
      }
    }
  } else if (opts.status === 'error' || opts.status === 'cancelled') {
    target.selfDone = false
    target.status = opts.status
    target.finishedAt = now
    if (activeTreeIdByNode.get(target.toNodeId) === target.id) {
      activeTreeIdByNode.delete(target.toNodeId)
    }
  } else if (opts.status === 'running' || opts.status === 'waiting_children') {
    target.selfDone = opts.status === 'waiting_children'
    target.status = opts.status
    target.finishedAt = undefined
    if (target.toNodeId) {
      activeTreeIdByNode.set(target.toNodeId, target.id)
    }
  }
  target.updatedAt = now
  if (target.parentId) {
    reconcileAncestors(target.parentId, now)
  }
  syncTreeToFrontend()
  return { ...target }
}

/** 生成精简版任务树摘要（供目标智能体巡检时阅读，省 Token） */
export function formatCompactGoalTree(maxSnippet = 180): string {
  if (treeNodes.length === 0) return '（当前任务树为空，尚未向子智能体派发任务）'
  const byParent = new Map<string | null, GoalTreeNode[]>()
  for (const n of treeNodes) {
    const key = n.parentId && treeNodes.some((x) => x.id === n.parentId) ? n.parentId : null
    const list = byParent.get(key) ?? []
    list.push(n)
    byParent.set(key, list)
  }
  const clip = (s: string) => {
    const oneLine = s.replace(/\s+/g, ' ').trim()
    return oneLine.length > maxSnippet ? `${oneLine.slice(0, maxSnippet)}…` : oneLine
  }
  const statusLabel: Record<GoalTreeNodeStatus, string> = {
    running: '进行中',
    waiting_children: '等子任务',
    done: '已完成',
    error: '失败',
    cancelled: '已打断',
  }
  const lines: string[] = []
  const walk = (parentId: string | null, depth: number) => {
    const children = byParent.get(parentId) ?? []
    const indent = '  '.repeat(depth)
    for (const c of children) {
      lines.push(
        `${indent}- [${statusLabel[c.status]}] (${c.id}) ${c.fromName} → ${c.toName}：${clip(c.task) || '（无内容）'}`,
      )
      if (c.reply) {
        lines.push(`${indent}  ↳ 回复：${clip(c.reply)}`)
      }
      walk(c.id, depth + 1)
    }
  }
  walk(null, 0)
  return lines.join('\n')
}
