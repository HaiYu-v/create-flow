import { broadcastLivePatches } from './livePatchBus'

export type GoalTreeNodeStatus = 'running' | 'waiting_children' | 'done' | 'error' | 'cancelled'

export interface GoalTreeNode {
  id: string
  sessionId: string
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

const DEFAULT_SESSION_KEY = '__default__'
const MAX_NODES_PER_SESSION = 300
const MAX_SESSIONS = 60

/** 按会话 ID 组织的计划树：一个会话对应一棵独立计划树 */
const treesBySession = new Map<string, GoalTreeNode[]>()
/** 每个「会话 + 节点」当前正在执行的最新任务树节点 ID（用于多级嵌套：父 -> 子 -> 孙） */
const activeTreeIdBySessionNode = new Map<string, string>()
/** 任务树节点 ID -> 所属会话 ID 的反查索引 */
const nodeSessionIndex = new Map<string, string>()
let treeSeq = 0

function normalizeSessionKey(sessionId?: string | null): string {
  const s = typeof sessionId === 'string' ? sessionId.trim() : ''
  return s || DEFAULT_SESSION_KEY
}

function sessionNodeKey(sessionId: string, nodeId: string): string {
  return `${sessionId}::${nodeId}`
}

function getOrCreateSessionTree(sessionId: string): GoalTreeNode[] {
  let list = treesBySession.get(sessionId)
  if (!list) {
    list = []
    treesBySession.set(sessionId, list)
    // 超出最大会话缓存数时淘汰最早的非活跃会话
    if (treesBySession.size > MAX_SESSIONS) {
      const oldestKey = treesBySession.keys().next().value
      if (oldestKey && oldestKey !== sessionId) {
        deleteSessionInternal(oldestKey)
      }
    }
  }
  return list
}

function deleteSessionInternal(sessionId: string): void {
  const list = treesBySession.get(sessionId)
  if (list) {
    for (const n of list) {
      nodeSessionIndex.delete(n.id)
    }
  }
  treesBySession.delete(sessionId)
  const prefix = `${sessionId}::`
  for (const key of Array.from(activeTreeIdBySessionNode.keys())) {
    if (key.startsWith(prefix)) {
      activeTreeIdBySessionNode.delete(key)
    }
  }
}

function getDirectChildren(treeNodes: GoalTreeNode[], parentId: string): GoalTreeNode[] {
  return treeNodes.filter((n) => n.parentId === parentId)
}

/** 只有当直接子节点全部为 done（因为每个子节点自身也递归遵循此规则）时，才视为子任务全部完成 */
function areAllChildrenDone(treeNodes: GoalTreeNode[], parentId: string): boolean {
  const children = getDirectChildren(treeNodes, parentId)
  return children.every((c) => c.status === 'done')
}

/** 向上联动刷新父/祖先节点状态：绝不允许在仍有未完成子任务时标为 done */
function reconcileAncestors(
  sessionId: string,
  treeNodes: GoalTreeNode[],
  startParentId: string | null,
  now: number,
): void {
  const visited = new Set<string>()
  let curId = startParentId
  while (curId && !visited.has(curId)) {
    visited.add(curId)
    const parent = treeNodes.find((n) => n.id === curId)
    if (!parent) break
    const allDone = areAllChildrenDone(treeNodes, parent.id)
    const activeKey = sessionNodeKey(sessionId, parent.toNodeId)
    if (parent.status === 'done' && !allDone) {
      parent.selfDone = true
      parent.status = 'waiting_children'
      parent.finishedAt = undefined
      parent.updatedAt = now
      if (parent.toNodeId) {
        activeTreeIdBySessionNode.set(activeKey, parent.id)
      }
    } else if (parent.status === 'waiting_children' && parent.selfDone && allDone) {
      parent.status = 'done'
      parent.finishedAt = now
      parent.updatedAt = now
      if (activeTreeIdBySessionNode.get(activeKey) === parent.id) {
        activeTreeIdBySessionNode.delete(activeKey)
      }
    }
    curId = parent.parentId
  }
}

export function listGoalTreesBySession(): Record<string, GoalTreeNode[]> {
  const out: Record<string, GoalTreeNode[]> = {}
  for (const [sid, list] of treesBySession.entries()) {
    out[sid] = list.map((n) => ({ ...n }))
  }
  return out
}

function syncTreeToFrontend(): void {
  broadcastLivePatches([
    {
      nodeId: '__ALL__',
      key: '__GOAL_TREE_SYNC__',
      value: JSON.stringify(listGoalTreesBySession()),
    },
  ])
}

export function listGoalTreeNodes(sessionId?: string): GoalTreeNode[] {
  if (sessionId && sessionId.trim()) {
    const sid = normalizeSessionKey(sessionId)
    return (treesBySession.get(sid) ?? []).map((n) => ({ ...n }))
  }
  const all: GoalTreeNode[] = []
  for (const list of treesBySession.values()) {
    for (const n of list) all.push({ ...n })
  }
  return all
}

export function getGoalTreeNode(id: string): GoalTreeNode | undefined {
  const sid = nodeSessionIndex.get(id)
  if (!sid) return undefined
  const found = treesBySession.get(sid)?.find((n) => n.id === id)
  return found ? { ...found } : undefined
}

/** 传 sessionId 时仅清空该会话的计划树；不传时清空全部会话计划树 */
export function clearGoalTaskTree(sessionId?: string): void {
  const cleanSid = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (cleanSid) {
    deleteSessionInternal(cleanSid)
  } else {
    treesBySession.clear()
    activeTreeIdBySessionNode.clear()
    nodeSessionIndex.clear()
  }
  syncTreeToFrontend()
}

export function recordGoalDispatch(opts: {
  sessionId?: string
  parentTreeId?: string | null
  fromNodeId: string
  fromName: string
  toNodeId: string
  toName: string
  task: string
}): GoalTreeNode {
  treeSeq += 1
  const now = Date.now()

  // 确定所属会话 ID：优先显式 sessionId -> 其次沿用 parentTreeId 所属会话 -> 否则按发送方活跃会话兜底
  let sid = opts.sessionId?.trim() || ''
  if (!sid && opts.parentTreeId) {
    sid = nodeSessionIndex.get(opts.parentTreeId) || ''
  }
  if (!sid && opts.fromNodeId) {
    const suffix = `::${opts.fromNodeId}`
    for (const key of activeTreeIdBySessionNode.keys()) {
      if (key.endsWith(suffix)) {
        sid = key.slice(0, key.length - suffix.length)
      }
    }
  }
  sid = normalizeSessionKey(sid)

  const treeNodes = getOrCreateSessionTree(sid)
  const resolvedParentId =
    opts.parentTreeId !== undefined
      ? opts.parentTreeId
      : (activeTreeIdBySessionNode.get(sessionNodeKey(sid, opts.fromNodeId)) ?? null)

  const node: GoalTreeNode = {
    id: `gt-${now.toString(36)}-${treeSeq}`,
    sessionId: sid,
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
  nodeSessionIndex.set(node.id, sid)
  if (treeNodes.length > MAX_NODES_PER_SESSION) {
    const removed = treeNodes.splice(0, treeNodes.length - MAX_NODES_PER_SESSION)
    for (const r of removed) nodeSessionIndex.delete(r.id)
  }
  if (opts.toNodeId) {
    activeTreeIdBySessionNode.set(sessionNodeKey(sid, opts.toNodeId), node.id)
  }
  if (resolvedParentId) {
    reconcileAncestors(sid, treeNodes, resolvedParentId, now)
  }
  syncTreeToFrontend()
  return { ...node }
}

export function updateGoalTreeNode(opts: {
  id?: string
  sessionId?: string
  toNodeId?: string
  fromNodeId?: string
  status?: GoalTreeNodeStatus
  reply?: string
  appendReply?: boolean
}): GoalTreeNode | null {
  let sid = ''
  let target: GoalTreeNode | undefined

  if (opts.id) {
    sid = nodeSessionIndex.get(opts.id) || ''
    if (sid) {
      target = treesBySession.get(sid)?.find((n) => n.id === opts.id)
    }
  }

  if (!target && opts.toNodeId) {
    const candidateSids = opts.sessionId?.trim()
      ? [normalizeSessionKey(opts.sessionId)]
      : Array.from(treesBySession.keys()).reverse()
    for (const candSid of candidateSids) {
      const list = treesBySession.get(candSid)
      if (!list) continue
      const activeId = activeTreeIdBySessionNode.get(sessionNodeKey(candSid, opts.toNodeId))
      if (activeId) {
        const found = list.find((n) => n.id === activeId)
        if (found) {
          sid = candSid
          target = found
          break
        }
      }
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const cur = list[i]
        if (
          cur.toNodeId === opts.toNodeId &&
          (!opts.fromNodeId || cur.fromNodeId === opts.fromNodeId)
        ) {
          sid = candSid
          target = cur
          break
        }
      }
      if (target) break
    }
  }

  if (!target || !sid) return null
  const treeNodes = treesBySession.get(sid)
  if (!treeNodes) return null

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
  const activeKey = sessionNodeKey(sid, target.toNodeId)
  if (opts.status === 'done') {
    target.selfDone = true
    if (areAllChildrenDone(treeNodes, target.id)) {
      target.status = 'done'
      target.finishedAt = now
      if (activeTreeIdBySessionNode.get(activeKey) === target.id) {
        activeTreeIdBySessionNode.delete(activeKey)
      }
    } else {
      // 子任务尚未全部完成（仍在运行、无回复、失败或被打断），绝不提前标为 done
      target.status = 'waiting_children'
      target.finishedAt = undefined
      if (target.toNodeId) {
        activeTreeIdBySessionNode.set(activeKey, target.id)
      }
    }
  } else if (opts.status === 'error' || opts.status === 'cancelled') {
    target.selfDone = false
    target.status = opts.status
    target.finishedAt = now
    if (activeTreeIdBySessionNode.get(activeKey) === target.id) {
      activeTreeIdBySessionNode.delete(activeKey)
    }
  } else if (opts.status === 'running' || opts.status === 'waiting_children') {
    target.selfDone = opts.status === 'waiting_children'
    target.status = opts.status
    target.finishedAt = undefined
    if (target.toNodeId) {
      activeTreeIdBySessionNode.set(activeKey, target.id)
    }
  }
  target.updatedAt = now
  if (target.parentId) {
    reconcileAncestors(sid, treeNodes, target.parentId, now)
  }
  syncTreeToFrontend()
  return { ...target }
}

/** 生成指定会话的精简版任务树摘要（供目标智能体巡检时阅读，省 Token） */
export function formatCompactGoalTree(maxSnippet = 180, sessionId?: string): string {
  const treeNodes = sessionId && sessionId.trim()
    ? (treesBySession.get(normalizeSessionKey(sessionId)) ?? [])
    : listGoalTreeNodes()
  if (treeNodes.length === 0) return '（当前会话任务树为空，尚未向子智能体派发任务）'
  const idSet = new Set(treeNodes.map((n) => n.id))
  const byParent = new Map<string | null, GoalTreeNode[]>()
  for (const n of treeNodes) {
    const key = n.parentId && idSet.has(n.parentId) ? n.parentId : null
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
