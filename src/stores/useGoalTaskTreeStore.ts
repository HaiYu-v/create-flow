import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref } from 'vue'

export type GoalTreeNodeStatus = 'running' | 'waiting_children' | 'done' | 'error' | 'cancelled'

export interface GoalTreeNode {
  id: string
  sessionId?: string
  parentId: string | null
  nodeId?: string
  nodeName?: string
  fromNodeId: string
  fromName: string
  toNodeId: string
  toName: string
  task: string
  reply: string
  status: GoalTreeNodeStatus
  createdAt: number
  updatedAt: number
  finishedAt?: number
}

const DEFAULT_SESSION_KEY = '__default__'
const STORAGE_KEY = 'createflow.goalTaskTree.v1'

function loadCachedTrees(): Record<string, GoalTreeNode[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, GoalTreeNode[]>
    }
  } catch {
    /* ignore */
  }
  return {}
}

function saveCachedTrees(map: Record<string, GoalTreeNode[]>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    /* ignore */
  }
}

function normalizeSid(sessionId?: string | null): string {
  const s = typeof sessionId === 'string' ? sessionId.trim() : ''
  return s || DEFAULT_SESSION_KEY
}

export const useGoalTaskTreeStore = defineStore('goalTaskTree', () => {
  /** 按会话 ID 组织的计划树：一个会话对应一棵独立计划树（初始化先读本地缓存，防刷新闪空） */
  const treesBySession = ref<Record<string, GoalTreeNode[]>>(loadCachedTrees())

  /** 全部会话节点平铺（兼容旧引用） */
  const nodes = computed<GoalTreeNode[]>(() => Object.values(treesBySession.value).flat())

  /** 获取指定会话对应的计划树节点列表 */
  function nodesForSession(sessionId?: string | null): GoalTreeNode[] {
    const sid = normalizeSid(sessionId)
    return treesBySession.value[sid] ?? []
  }

  /** 用于判断两轮巡检间该会话的任务树是否发生过任何进展 */
  function signatureForSession(sessionId?: string | null): string {
    return nodesForSession(sessionId)
      .map((n) => `${n.id}:${n.status}:${n.updatedAt}`)
      .join('|')
  }

  const signature = computed(() =>
    nodes.value.map((n) => `${n.id}:${n.status}:${n.updatedAt}`).join('|'),
  )

  function replaceAllBySession(map: Record<string, GoalTreeNode[]>) {
    const next: Record<string, GoalTreeNode[]> = {}
    if (map && typeof map === 'object') {
      for (const [sid, list] of Object.entries(map)) {
        if (Array.isArray(list)) {
          next[normalizeSid(sid)] = list
        }
      }
    }
    treesBySession.value = next
    saveCachedTrees(next)
  }

  function replaceAll(payload: Record<string, GoalTreeNode[]> | GoalTreeNode[]) {
    if (Array.isArray(payload)) {
      const grouped: Record<string, GoalTreeNode[]> = {}
      for (const item of payload) {
        const sid = normalizeSid(item.sessionId)
        const arr = grouped[sid] ?? []
        arr.push(item)
        grouped[sid] = arr
      }
      treesBySession.value = grouped
      saveCachedTrees(grouped)
      return
    }
    replaceAllBySession(payload)
  }

  async function fetchFromServer(baseUrl: string) {
    try {
      const resp = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/goal/task-tree`)
      const data = (await resp.json().catch(() => ({}))) as {
        nodes?: GoalTreeNode[]
        treesBySession?: Record<string, GoalTreeNode[]>
      }
      if (!resp.ok) return
      if (data.treesBySession && typeof data.treesBySession === 'object') {
        replaceAllBySession(data.treesBySession)
      } else if (Array.isArray(data.nodes)) {
        replaceAll(data.nodes)
      }
    } catch {
      /* ignore */
    }
  }

  async function clearSession(baseUrl: string, sessionId?: string | null) {
    const sid = normalizeSid(sessionId)
    const next = { ...treesBySession.value }
    delete next[sid]
    treesBySession.value = next
    saveCachedTrees(next)
    try {
      await fetch(`${baseUrl.replace(/\/+$/, '')}/api/goal/task-tree/clear`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid }),
      })
    } catch {
      /* ignore */
    }
  }

  async function clearAll(baseUrl: string) {
    treesBySession.value = {}
    saveCachedTrees({})
    try {
      await fetch(`${baseUrl.replace(/\/+$/, '')}/api/goal/task-tree/clear`, { method: 'POST' })
    } catch {
      /* ignore */
    }
  }

  async function reportNodeUpdate(
    baseUrl: string,
    payload: {
      id?: string
      sessionId?: string
      toNodeId?: string
      fromNodeId?: string
      status?: GoalTreeNodeStatus
      reply?: string
      appendReply?: boolean
    },
  ) {
    try {
      await fetch(`${baseUrl.replace(/\/+$/, '')}/api/goal/task-tree/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    } catch {
      /* ignore */
    }
  }

  return {
    treesBySession,
    nodes,
    signature,
    nodesForSession,
    signatureForSession,
    replaceAllBySession,
    replaceAll,
    fetchFromServer,
    clearSession,
    clearAll,
    reportNodeUpdate,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useGoalTaskTreeStore, import.meta.hot))
}
