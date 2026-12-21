import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { createExampleWorkflow } from '@/data/exampleWorkflow'
import {
  fetchStoredProject,
  fetchStoredProjects,
  saveStoredProject,
  saveStoredProjects,
} from '@/services/workflowApi'
import { bgRunningNodeIds } from '@/composables/useLivePatchEvents'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { isToolTab, NODE_LIBRARY_TAB_KEY, useTabsStore } from '@/stores/useTabsStore'
import type { SerializedWorkflow } from '@/types/workflow'

const STORAGE_KEY = 'createflow.projects.v1'
/** 超过该节点数的标签页不做画布/内存缓存，每次切换销毁重建并从后端重新加载 */
export const TAB_CACHE_MAX_NODES = 15

export interface ProjectRecord {
  id: string
  name: string
  workflow: SerializedWorkflow
  locked?: boolean
  /** 若有值，表示该条目是某个主工作流下的子集「数据流」 */
  parentId?: string
  createdAt: number
  updatedAt: number
}

interface PersistedProjects {
  version: 1
  activeId: string
  projects: ProjectRecord[]
}

function uid(): string {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function emptyWorkflow(name: string): SerializedWorkflow {
  return { version: 1, name, nodes: [], edges: [] }
}

function makeProject(
  name: string,
  workflow: SerializedWorkflow,
  parentId?: string,
): ProjectRecord {
  const now = Date.now()
  return {
    id: uid(),
    name,
    workflow,
    ...(parentId ? { parentId } : {}),
    createdAt: now,
    updatedAt: now,
  }
}

/** 深拷贝工作流并隔离外部持久化键（任务表 tableName、智能体会话 ID），确保不同数据流数据互不串台 */
function cloneWorkflowIsolated(source: SerializedWorkflow, nextName: string): SerializedWorkflow {
  const copy: SerializedWorkflow = JSON.parse(JSON.stringify(source))
  copy.name = nextName
  const stamp = Date.now().toString(36)
  for (const node of copy.nodes ?? []) {
    const widgets = node.data?.widgets
    if (!widgets) continue
    if (node.data.kind === 'task-list') {
      widgets.tableName = `task-${stamp}-${Math.random().toString(36).slice(2, 6)}`
    }
    if (typeof widgets.sessionsJson === 'string' && widgets.sessionsJson.trim().startsWith('[')) {
      try {
        const list = JSON.parse(widgets.sessionsJson) as Array<{ id?: string; [k: string]: unknown }>
        if (Array.isArray(list) && list.length > 0) {
          const idMap = new Map<string, string>()
          const nextList = list.map((s, idx) => {
            const oldId = String(s.id ?? '')
            const newId = `sess-${stamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`
            if (oldId) idMap.set(oldId, newId)
            return { ...s, id: newId }
          })
          widgets.sessionsJson = JSON.stringify(nextList)
          const oldActive = String(widgets.activeSessionId ?? '')
          if (oldActive && idMap.has(oldActive)) {
            widgets.activeSessionId = idMap.get(oldActive)!
          }
        }
      } catch {
        /* ignore malformed sessionsJson */
      }
    }
  }
  return copy
}

/**
 * A project group: every entry is one pipeline. The store owns persistence and
 * swaps the canvas contents when the user switches projects.
 */
export const useProjectStore = defineStore('projects', () => {
  const projects = ref<ProjectRecord[]>([])
  const activeId = ref('')
  const ready = ref(false)
  const dbHydrated = ref(false)
  const canvasReloadSeq = ref(0)
  const tabLoading = ref(false)
  let hydrating = false
  let selectToken = 0
  let persistTimer: ReturnType<typeof setTimeout> | null = null

  const active = computed(() => projects.value.find((item) => item.id === activeId.value) ?? null)
  const rootProjects = computed(() => projects.value.filter((item) => !item.parentId))

  function dataflowsOf(parentId: string): ProjectRecord[] {
    return projects.value.filter((item) => item.parentId === parentId)
  }

  function persist(): Promise<void> {
    if (!ready.value || hydrating) return Promise.resolve()
    // 后端 SQLite 为唯一数据源，不再每次操作同步序列化 1MB+ 全量项目写入 localStorage
    if (!dbHydrated.value) return Promise.resolve()
    const settings = useSettingsStore()
    return saveStoredProjects(settings.normalizedUrl, {
      activeId: activeId.value,
      projects: projects.value,
    }).then(() => undefined)
  }

  /** 增量保存当前单个项目（避免全量序列化与上传所有工作流） */
  function persistActiveProject(keepalive = false): Promise<void> {
    if (!ready.value || hydrating || !dbHydrated.value) return Promise.resolve()
    const project = active.value
    if (!project) return Promise.resolve()
    const settings = useSettingsStore()
    return saveStoredProject(settings.normalizedUrl, project, activeId.value, { keepalive }).then(
      () => undefined,
    )
  }

  function clearLegacyLocalStorage() {
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      /* ignore */
    }
  }

  async function hydrateFromDb() {
    const settings = useSettingsStore()
    const saved = await fetchStoredProjects<ProjectRecord>(settings.normalizedUrl)
    if (!saved) return
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    if (Array.isArray(saved.projects) && saved.projects.length > 0) {
      hydrating = true
      try {
        projects.value = saved.projects
        activeId.value = saved.projects.some((item) => item.id === saved.activeId)
          ? saved.activeId
          : saved.projects[0].id
        const current = active.value
        if (current) {
          const graphStore = useGraphStore()
          graphStore.loadWorkflow(current.workflow)
          // 保留正在后台运行的子智能体运行光圈，避免项目重载时熄灭
          if (bgRunningNodeIds.size > 0) {
            for (const n of graphStore.nodes) {
              if (bgRunningNodeIds.has(n.id)) {
                n.data.state = 'running'
              }
            }
          }
          const tabs = useTabsStore()
          const prevToolTabs = tabs.tabs.filter((t) => isToolTab(t))
          const prevActiveToolKey = isToolTab(tabs.tabs.find((t) => t.key === tabs.activeKey))
            ? tabs.activeKey
            : ''
          tabs.reset()
          tabs.open(current.id, current.name)
          for (const t of prevToolTabs) {
            if (t.kind === 'nodes' || t.key === NODE_LIBRARY_TAB_KEY) {
              tabs.openNodeLibrary()
            } else {
              tabs.open(t.key, t.title, t.kind, {
                icon: t.icon,
                pluginMenuId: t.pluginMenuId,
              })
            }
            if (t.locked) tabs.toggleLock(t.key)
          }
          if (prevActiveToolKey) {
            tabs.activate(prevActiveToolKey)
          } else {
            tabs.activate(current.id)
          }
        }
        clearLegacyLocalStorage()
      } finally {
        hydrating = false
        dbHydrated.value = true
      }
      return
    }
    // 首次启动且 SQLite 为空：仅此时尝试迁移旧 localStorage 或创建示例工作流
    hydrating = true
    try {
      const legacy = read()
      if (legacy) {
        projects.value = legacy.projects
        activeId.value = legacy.projects.some((item) => item.id === legacy.activeId)
          ? legacy.activeId
          : legacy.projects[0].id
        clearLegacyLocalStorage()
      } else {
        const workflow = createExampleWorkflow()
        const project = makeProject(workflow.name, workflow)
        projects.value = [project]
        activeId.value = project.id
      }
      const current = active.value
      if (current) {
        useGraphStore().loadWorkflow(current.workflow)
        const tabs = useTabsStore()
        tabs.reset()
        tabs.open(current.id, current.name)
      }
    } finally {
      hydrating = false
      dbHydrated.value = true
    }
    void persist()
  }

  function schedulePersist(incremental = false) {
    if (hydrating || !dbHydrated.value) return
    if (persistTimer) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => {
      persistTimer = null
      if (incremental) void persistActiveProject()
      else void persist()
    }, 400)
  }

  function read(): PersistedProjects | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as PersistedProjects
      if (!Array.isArray(parsed.projects) || parsed.projects.length === 0) return null
      return parsed
    } catch {
      return null
    }
  }

  function init() {
    // 不再在启动时回显过期的 localStorage 旧快照，等待后端 SQLite hydrateFromDb 载入真实最新数据
    ready.value = true
  }

  /** Write the canvas back into the active project (called on debounced change). */
  function syncActive(workflow: SerializedWorkflow, immediate = false) {
    if (hydrating || !dbHydrated.value) return
    const project = active.value
    if (!project) return
    project.workflow = workflow
    project.name = workflow.name
    project.updatedAt = Date.now()
    useGraphStore().markClean()
    if (!immediate) schedulePersist(true)
  }

  function flush(keepalive = false) {
    if (!dbHydrated.value || !active.value) return false
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    const graph = useGraphStore()
    syncActive(graph.toJSON(), true)
    void persistActiveProject(keepalive)
    return true
  }

  function select(id: string) {
    if (id === activeId.value) return
    const target = projects.value.find((item) => item.id === id)
    if (!target) return
    const prevNodeCount = active.value?.workflow?.nodes?.length ?? 0
    const targetNodeCount = target.workflow?.nodes?.length ?? 0
    const prevHeavy = prevNodeCount > TAB_CACHE_MAX_NODES
    const targetHeavy = targetNodeCount > TAB_CACHE_MAX_NODES

    const myToken = ++selectToken
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    syncActive(useGraphStore().toJSON(), true)
    const savePromise = persistActiveProject()
    activeId.value = id
    useTabsStore().open(target.id, target.name)

    // 切出或切入大节点数标签页时销毁并重建 VueFlow 实例，彻底释放旧画布 DOM/媒体缓存
    if (prevHeavy || targetHeavy) {
      canvasReloadSeq.value += 1
    }

    if (!targetHeavy) {
      tabLoading.value = false
      hydrating = true
      try {
        useGraphStore().loadWorkflow(target.workflow)
      } finally {
        hydrating = false
      }
      void persistActiveProject()
      return
    }

    // 节点数超过阈值：不复用内存缓存，清空画布并从后端 SQLite 单项目重新加载最新数据
    tabLoading.value = true
    hydrating = true
    try {
      useGraphStore().loadWorkflow(emptyWorkflow(target.name))
    } finally {
      hydrating = false
    }

    void (async () => {
      try {
        await savePromise
        if (myToken !== selectToken) return
        const settings = useSettingsStore()
        let nextWorkflow = target.workflow
        if (dbHydrated.value) {
          const fresh = await fetchStoredProject<ProjectRecord>(settings.normalizedUrl, id)
          if (myToken !== selectToken) return
          if (fresh?.workflow) {
            target.workflow = fresh.workflow
            target.name = fresh.name
            target.updatedAt = fresh.updatedAt
            nextWorkflow = fresh.workflow
          }
        }
        hydrating = true
        try {
          useGraphStore().loadWorkflow(nextWorkflow)
        } finally {
          hydrating = false
        }
        void persistActiveProject()
      } finally {
        if (myToken === selectToken) {
          tabLoading.value = false
        }
      }
    })()
  }

  function create(name = '未命名流水线') {
    flush()
    const project = makeProject(name, emptyWorkflow(name))
    projects.value = [project, ...projects.value]
    activeId.value = project.id
    useGraphStore().loadWorkflow(project.workflow)
    useTabsStore().open(project.id, project.name)
    persist()
    return project
  }

  function duplicate(id: string) {
    const source = projects.value.find((item) => item.id === id)
    if (!source) return null
    flush()
    const nextName = `${source.name} 副本`
    const workflow = cloneWorkflowIsolated(source.workflow, nextName)
    const project = makeProject(workflow.name, workflow, source.parentId)
    projects.value = [project, ...projects.value]
    activeId.value = project.id
    useGraphStore().loadWorkflow(project.workflow)
    useTabsStore().open(project.id, project.name)
    persist()
    return project
  }

  /** 将指定工作流拷贝一份作为其子集「数据流」（数据完全独立） */
  function createDataflow(parentId: string) {
    const parent = projects.value.find((item) => item.id === parentId && !item.parentId)
    if (!parent) return null
    flush()
    const existing = dataflowsOf(parent.id)
    const nextIdx = existing.length + 1
    let name = `数据流 ${nextIdx}`
    let seq = nextIdx
    while (existing.some((d) => d.name === name)) {
      seq += 1
      name = `数据流 ${seq}`
    }
    const workflow = cloneWorkflowIsolated(parent.workflow, name)
    const dataflow = makeProject(name, workflow, parent.id)
    projects.value = [...projects.value, dataflow]
    activeId.value = dataflow.id
    useGraphStore().loadWorkflow(dataflow.workflow)
    useTabsStore().open(dataflow.id, dataflow.name)
    persist()
    return dataflow
  }

  /** 将数据流拷贝覆盖回其所属的父工作流（保留父工作流名称） */
  function overwriteParentWorkflow(dataflowId: string): ProjectRecord | null {
    const dataflow = projects.value.find((item) => item.id === dataflowId && Boolean(item.parentId))
    if (!dataflow || !dataflow.parentId) return null
    const parent = projects.value.find((item) => item.id === dataflow.parentId)
    if (!parent || parent.locked) return null
    flush()
    const cloned = cloneWorkflowIsolated(dataflow.workflow, parent.name)
    parent.workflow = cloned
    parent.updatedAt = Date.now()
    if (activeId.value === parent.id) {
      useGraphStore().loadWorkflow(parent.workflow)
    }
    persist()
    return parent
  }

  function remove(id: string): boolean {
    const target = projects.value.find((item) => item.id === id)
    if (!target || target.locked) return false

    const removeIds = new Set<string>([id])
    if (!target.parentId) {
      for (const child of projects.value) {
        if (child.parentId === id && !child.locked) {
          removeIds.add(child.id)
        }
      }
    }

    const wasActive = removeIds.has(activeId.value)
    const tabs = useTabsStore()
    projects.value = projects.value.filter((item) => !removeIds.has(item.id))
    let nextKey: string | null = null
    for (const rid of removeIds) {
      nextKey = tabs.close(rid)
    }

    if (projects.value.length === 0) {
      const workflow = emptyWorkflow('未命名流水线')
      const project = makeProject(workflow.name, workflow)
      projects.value = [project]
      activeId.value = project.id
      useGraphStore().loadWorkflow(project.workflow)
      tabs.open(project.id, project.name)
    } else if (wasActive) {
      const next = projects.value.find((item) => item.id === nextKey) ?? projects.value[0]
      activeId.value = next.id
      useGraphStore().loadWorkflow(next.workflow)
      tabs.open(next.id, next.name)
    }

    persist()
    return true
  }

  function toggleLock(id: string): boolean {
    const project = projects.value.find((item) => item.id === id)
    if (!project) return false
    project.locked = !project.locked
    project.updatedAt = Date.now()
    persist()
    return project.locked
  }

  function reorder(from: number, to: number) {
    const roots = projects.value.filter((item) => !item.parentId)
    const children = projects.value.filter((item) => Boolean(item.parentId))
    if (from < 0 || from >= roots.length || to < 0 || to >= roots.length || from === to) return
    const nextRoots = [...roots]
    const [moved] = nextRoots.splice(from, 1)
    nextRoots.splice(to, 0, moved)
    projects.value = [...nextRoots, ...children]
    persist()
  }

  /** Close every tab: the canvas goes blank until a pipeline is opened again. */
  function deactivate() {
    flush()
    activeId.value = ''
    useGraphStore().clear()
    persist()
  }

  function rename(id: string, name: string) {
    const project = projects.value.find((item) => item.id === id)
    if (!project) return
    project.name = name
    project.workflow.name = name
    project.updatedAt = Date.now()
    useTabsStore().rename(id, name)
    if (activeId.value === id) useGraphStore().setWorkflowName(name)
    schedulePersist()
  }

  return {
    projects,
    rootProjects,
    dataflowsOf,
    activeId,
    active,
    ready,
    dbHydrated,
    canvasReloadSeq,
    tabLoading,
    init,
    hydrateFromDb,
    syncActive,
    flush,
    select,
    create,
    duplicate,
    createDataflow,
    overwriteParentWorkflow,
    remove,
    toggleLock,
    reorder,
    deactivate,
    rename,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useProjectStore, import.meta.hot))
}
