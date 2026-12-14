import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dataLocalDir } from '../storage/db'
import { broadcastLivePatches } from './livePatchBus'

export type GoalTreeNodeStatus = 'running' | 'waiting_children' | 'done' | 'error' | 'cancelled'

export interface GoalTreeNode {
  id: string
  sessionId: string
  parentId: string | null
  /** 该条计划对应的执行节点 ID 与节点名 */
  nodeId: string
  nodeName: string
  fromNodeId: string
  fromName: string
  toNodeId: string
  toName: string
  task: string
  reply: string
  status: GoalTreeNodeStatus
  /** 本节点自身执行轮次是否已回复完成（所有子节点也完成后，status 变为 done） */
  selfDone?: boolean
  createdAt: number
  updatedAt: number
  finishedAt?: number
}

const DEFAULT_SESSION_KEY = '__default__'
const MAX_NODES_PER_SESSION = 200
const MAX_SESSIONS = 60

/** 按会话 ID 组织的计划树：一个会话严格对应一棵独立计划树 */
const treesBySession = new Map<string, GoalTreeNode[]>()
/** 任务树节点 ID -> 所属会话 ID 的反查索引 */
const nodeSessionIndex = new Map<string, string>()
let treeSeq = 0

function resolveGoalTreePath(): string {
  const custom = process.env.CREATEFLOW_GOAL_TREE_PATH?.trim()
  if (custom) return custom
  return join(dataLocalDir(), 'CreateFlow', 'goal_task_tree.json')
}

function loadPersistedTrees(): void {
  try {
    const filePath = resolveGoalTreePath()
    if (!existsSync(filePath)) return
    const raw = readFileSync(filePath, 'utf-8').trim()
    if (!raw) return
    const parsed = JSON.parse(raw) as {
      seq?: number
      treesBySession?: Record<string, GoalTreeNode[]>
    }
    if (typeof parsed.seq === 'number' && Number.isFinite(parsed.seq)) {
      treeSeq = Math.max(0, Math.round(parsed.seq))
    }
    if (parsed.treesBySession && typeof parsed.treesBySession === 'object') {
      for (const [sid, list] of Object.entries(parsed.treesBySession)) {
        if (!Array.isArray(list) || list.length === 0) continue
        const key = normalizeSessionKey(sid)
        treesBySession.set(key, list)
        for (const n of list) {
          if (n?.id) nodeSessionIndex.set(n.id, key)
        }
      }
    }
  } catch {
    /* ignore corrupted file */
  }
}

function persistTreesToDisk(): void {
  try {
    const filePath = resolveGoalTreePath()
    mkdirSync(dirname(filePath), { recursive: true })
    const serialized = JSON.stringify(
      {
        seq: treeSeq,
        treesBySession: listGoalTreesBySession(),
        updatedAt: Date.now(),
      },
      null,
      2,
    )
    writeFileSync(filePath, serialized, 'utf-8')
  } catch {
    /* ignore write error */
  }
}

loadPersistedTrees()

function normalizeSessionKey(sessionId?: string | null): string {
  const s = typeof sessionId === 'string' ? sessionId.trim() : ''
  return s || DEFAULT_SESSION_KEY
}

function getOrCreateSessionTree(sessionId: string): GoalTreeNode[] {
  let list = treesBySession.get(sessionId)
  if (!list) {
    list = []
    treesBySession.set(sessionId, list)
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
}

function getDirectChildren(treeNodes: GoalTreeNode[], parentId: string): GoalTreeNode[] {
  return treeNodes.filter((n) => n.parentId === parentId)
}

function areAllChildrenDone(treeNodes: GoalTreeNode[], parentId: string): boolean {
  const children = getDirectChildren(treeNodes, parentId)
  return children.length > 0 && children.every((c) => c.status === 'done')
}

/** 向上联动刷新父/祖先状态：有子未完成则父保持进行态；所有子完成后父自动完成 */
function reconcileAncestors(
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
    const children = getDirectChildren(treeNodes, parent.id)
    const allChildrenDone = children.length > 0 && children.every((c) => c.status === 'done')

    if (!allChildrenDone) {
      // 只要还有子任务在进行/未完成，父节点就处于进行态
      if (parent.status === 'done') {
        parent.status = 'running'
        parent.finishedAt = undefined
        parent.updatedAt = now
      }
    } else {
      // 所有子任务都已回复完成：若该父节点自身也已回复，自动标为 done
      if (parent.selfDone) {
        parent.status = 'done'
        parent.finishedAt = now
        parent.updatedAt = now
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
  persistTreesToDisk()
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
    nodeSessionIndex.clear()
  }
  syncTreeToFrontend()
}

/**
 * 父智能体向子智能体发消息（或同级协作发消息）时记录到当前会话的唯一计划树：
 * 1. 同一个会话只维护一棵树；
 * 2. 若父节点尚未入树，自动建立唯一父根节点，父、子同时进入 running（进行态）；
 * 3. 同一父节点下对同一子节点的重复对话复用同一个任务节点（更新通信内容并重新进入 running），不再堆出一堆重复任务。
 */
export function recordGoalDispatch(opts: {
  sessionId?: string
  parentTreeId?: string | null
  fromNodeId: string
  fromName: string
  toNodeId: string
  toName: string
  task: string
}): GoalTreeNode {
  const now = Date.now()
  const cleanTask = (opts.task ?? '').trim()

  // 确定所属会话 ID：优先显式 sessionId -> 其次 parentTreeId 所属会话 -> 否则按发送方已有节点所在会话兜底
  let sid = opts.sessionId?.trim() || ''
  if (!sid && opts.parentTreeId) {
    sid = nodeSessionIndex.get(opts.parentTreeId) || ''
  }
  if (!sid && opts.fromNodeId) {
    for (const [candSid, list] of Array.from(treesBySession.entries()).reverse()) {
      if (list.some((n) => n.toNodeId === opts.fromNodeId || n.fromNodeId === opts.fromNodeId)) {
        sid = candSid
        break
      }
    }
  }
  sid = normalizeSessionKey(sid)

  const treeNodes = getOrCreateSessionTree(sid)

  // 1. 若发送方本身已经是当前会话树中的某个子节点（例如中间层「任务调度」），则挂在它下面并让它进入进行态；
  //    若发送方是顶层发起方（例如「目标」组件），不再把「目标」自己作为一行塞进计划表，直接作为顶层条目（parentId = null）。
  let parentNode: GoalTreeNode | undefined
  if (opts.parentTreeId) {
    parentNode = treeNodes.find((n) => n.id === opts.parentTreeId)
  }
  if (!parentNode && opts.fromNodeId) {
    parentNode =
      [...treeNodes].reverse().find((n) => n.toNodeId === opts.fromNodeId && n.status !== 'done') ??
      [...treeNodes].reverse().find((n) => n.toNodeId === opts.fromNodeId)
  }
  if (parentNode) {
    parentNode.status = 'running'
    parentNode.finishedAt = undefined
    parentNode.updatedAt = now
  }

  const parentId = parentNode?.id ?? null

  // 2. 复用同一父节点下的同一子节点（避免同一对父子反复聊天生成一堆重复条目）
  let childNode = treeNodes.find(
    (n) => n.parentId === parentId && n.toNodeId === opts.toNodeId,
  )

  if (childNode) {
    childNode.nodeId = opts.toNodeId || childNode.nodeId
    childNode.nodeName = opts.toName || childNode.nodeName || opts.toNodeId
    childNode.fromName = opts.fromName || childNode.fromName
    childNode.toName = opts.toName || childNode.toName
    if (cleanTask) {
      childNode.task = cleanTask
    }
    childNode.status = 'running'
    childNode.selfDone = false
    childNode.finishedAt = undefined
    childNode.updatedAt = now
  } else {
    treeSeq += 1
    const resolvedNodeName = opts.toName || opts.toNodeId
    childNode = {
      id: `gt-${now.toString(36)}-${treeSeq}`,
      sessionId: sid,
      parentId,
      nodeId: opts.toNodeId,
      nodeName: resolvedNodeName,
      fromNodeId: opts.fromNodeId,
      fromName: opts.fromName || opts.fromNodeId,
      toNodeId: opts.toNodeId,
      toName: resolvedNodeName,
      task: cleanTask,
      reply: '',
      status: 'running',
      selfDone: false,
      createdAt: now,
      updatedAt: now,
    }
    treeNodes.push(childNode)
    nodeSessionIndex.set(childNode.id, sid)
    if (treeNodes.length > MAX_NODES_PER_SESSION) {
      const removed = treeNodes.splice(0, treeNodes.length - MAX_NODES_PER_SESSION)
      for (const r of removed) nodeSessionIndex.delete(r.id)
    }
  }

  // 3. 向上确保所有祖先父节点都同步进入进行态
  if (parentId) {
    reconcileAncestors(treeNodes, parentId, now)
  }

  syncTreeToFrontend()
  return { ...childNode }
}

/**
 * 子节点回复/完成/失败/被打断时更新节点状态，并自动向上检查：
 * - 若子节点没有未完成的子任务 -> 子节点直接标为 done；
 * - 若父节点下所有子节点都已 done -> 父节点自动标为 done。
 */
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

  const directChildren = getDirectChildren(treeNodes, target.id)
  const hasPendingChildren = directChildren.length > 0 && !areAllChildrenDone(treeNodes, target.id)

  if (opts.status === 'done') {
    target.selfDone = true
    if (!hasPendingChildren) {
      target.status = 'done'
      target.finishedAt = now
    } else {
      // 下面还有孙节点未回复，保持进行态，等全部孙节点回复后再自动完成
      target.status = 'running'
      target.finishedAt = undefined
    }
  } else if (opts.status === 'error' || opts.status === 'cancelled') {
    target.selfDone = false
    target.status = opts.status
    target.finishedAt = now
  } else if (opts.status === 'running' || opts.status === 'waiting_children') {
    target.selfDone = opts.status === 'waiting_children'
    target.status = 'running'
    target.finishedAt = undefined
  }

  target.updatedAt = now
  if (target.parentId) {
    reconcileAncestors(treeNodes, target.parentId, now)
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
    waiting_children: '进行中',
    done: '已完成',
    error: '失败',
    cancelled: '已打断',
  }
  const lines: string[] = []
  const walk = (parentId: string | null, depth: number) => {
    const children = byParent.get(parentId) ?? []
    const indent = '  '.repeat(depth)
    for (const c of children) {
      const execNodeName = c.nodeName || c.toName
      lines.push(
        `${indent}- [${statusLabel[c.status]}] (${c.id}) 节点「${execNodeName}」（${c.fromName} → ${execNodeName}）：${clip(c.task) || '（无内容）'}`,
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
