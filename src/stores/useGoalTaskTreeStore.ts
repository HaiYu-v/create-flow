import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref } from 'vue'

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
  createdAt: number
  updatedAt: number
  finishedAt?: number
}

export const useGoalTaskTreeStore = defineStore('goalTaskTree', () => {
  const nodes = ref<GoalTreeNode[]>([])

  /** 用于判断两轮巡检间任务树是否发生过任何进展 */
  const signature = computed(() =>
    nodes.value.map((n) => `${n.id}:${n.status}:${n.updatedAt}`).join('|'),
  )

  function replaceAll(list: GoalTreeNode[]) {
    nodes.value = Array.isArray(list) ? list : []
  }

  async function fetchFromServer(baseUrl: string) {
    try {
      const resp = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/goal/task-tree`)
      const data = (await resp.json().catch(() => ({}))) as { nodes?: GoalTreeNode[] }
      if (resp.ok && Array.isArray(data.nodes)) {
        nodes.value = data.nodes
      }
    } catch {
      /* ignore */
    }
  }

  async function clearAll(baseUrl: string) {
    nodes.value = []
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
    nodes,
    signature,
    replaceAll,
    fetchFromServer,
    clearAll,
    reportNodeUpdate,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useGoalTaskTreeStore, import.meta.hot))
}
