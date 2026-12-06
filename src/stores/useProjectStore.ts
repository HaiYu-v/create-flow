import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { createExampleWorkflow } from '@/data/exampleWorkflow'
import { fetchStoredProjects, saveStoredProjects } from '@/services/cloudApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useTabsStore } from '@/stores/useTabsStore'
import type { SerializedWorkflow } from '@/types/workflow'

const STORAGE_KEY = 'createflow.projects.v1'

export interface ProjectRecord {
  id: string
  name: string
  workflow: SerializedWorkflow
  locked?: boolean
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

function makeProject(name: string, workflow: SerializedWorkflow): ProjectRecord {
  const now = Date.now()
  return { id: uid(), name, workflow, createdAt: now, updatedAt: now }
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
  let hydrating = false
  let persistTimer: ReturnType<typeof setTimeout> | null = null

  const active = computed(() => projects.value.find((item) => item.id === activeId.value) ?? null)

  function writeLocalCache(payload: PersistedProjects) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
    } catch {
      /* storage quota exceeded or unavailable; SQLite remains the source of truth */
    }
  }

  function persist() {
    if (!ready.value || hydrating) return
    const payload: PersistedProjects = {
      version: 1,
      activeId: activeId.value,
      projects: projects.value,
    }
    writeLocalCache(payload)
    // 必须等后端 SQLite 首屏拉取完成后再写回数据库，防止启动时用陈旧的 localStorage 覆盖掉 SQLite 里已保存的预览结果
    if (!dbHydrated.value) return
    const settings = useSettingsStore()
    void saveStoredProjects(settings.normalizedUrl, {
      activeId: payload.activeId,
      projects: payload.projects,
    })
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
          useGraphStore().loadWorkflow(current.workflow)
          const tabs = useTabsStore()
          tabs.reset()
          tabs.open(current.id, current.name)
        }
        writeLocalCache({
          version: 1,
          activeId: activeId.value,
          projects: projects.value,
        })
      } finally {
        hydrating = false
        dbHydrated.value = true
      }
      return
    }
    // First run with an empty SQLite DB: migrate current projects into SQLite.
    dbHydrated.value = true
    persist()
  }

  function schedulePersist() {
    if (hydrating) return
    if (persistTimer) clearTimeout(persistTimer)
    persistTimer = setTimeout(persist, 350)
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
    hydrating = true
    try {
      const saved = read()
      if (saved) {
        projects.value = saved.projects
        activeId.value = saved.projects.some((item) => item.id === saved.activeId)
          ? saved.activeId
          : saved.projects[0].id
      } else {
        const workflow = createExampleWorkflow()
        const project = makeProject(workflow.name, workflow)
        projects.value = [project]
        activeId.value = project.id
      }
      ready.value = true
      useGraphStore().loadWorkflow(active.value!.workflow)
      useTabsStore().open(active.value!.id, active.value!.name)
    } finally {
      hydrating = false
    }
  }

  /** Write the canvas back into the active project (called on every change). */
  function syncActive(workflow: SerializedWorkflow) {
    if (hydrating) return
    const project = active.value
    if (!project) return
    project.workflow = workflow
    project.name = workflow.name
    project.updatedAt = Date.now()
    useGraphStore().markClean()
    schedulePersist()
  }

  function flush() {
    const graph = useGraphStore()
    syncActive(graph.toJSON())
    persist()
    return true
  }

  function select(id: string) {
    if (id === activeId.value) return
    const target = projects.value.find((item) => item.id === id)
    if (!target) return
    flush()
    activeId.value = id
    useGraphStore().loadWorkflow(target.workflow)
    useTabsStore().open(target.id, target.name)
    persist()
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
    const workflow: SerializedWorkflow = JSON.parse(JSON.stringify(source.workflow))
    workflow.name = `${source.name} 副本`
    const project = makeProject(workflow.name, workflow)
    projects.value = [project, ...projects.value]
    activeId.value = project.id
    useGraphStore().loadWorkflow(project.workflow)
    useTabsStore().open(project.id, project.name)
    persist()
    return project
  }

  function remove(id: string): boolean {
    const target = projects.value.find((item) => item.id === id)
    if (!target || target.locked) return false

    const wasActive = activeId.value === id
    const tabs = useTabsStore()
    projects.value = projects.value.filter((item) => item.id !== id)
    const nextKey = tabs.close(id)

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
    const list = projects.value
    if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return
    const next = [...list]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    projects.value = next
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
    activeId,
    active,
    ready,
    init,
    hydrateFromDb,
    syncActive,
    flush,
    select,
    create,
    duplicate,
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
