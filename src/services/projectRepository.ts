import { invoke, isTauri } from '@tauri-apps/api/core'
import { useToastStore } from '@/stores/useToastStore'
import type { ProjectRecord } from '@/stores/useProjectStore'
import type { StoredProjectSummary } from './workflowApi'
import * as remote from './workflowApi'

type StoredProject = StoredProjectSummary & { workflow: string }
type Index = [string, StoredProjectSummary[], StoredProject | null]

let nativeAvailable = true

export function nativeStorage(baseUrl: string) {
  return nativeAvailable && typeof window !== 'undefined' && isTauri() && /^http:\/\/(localhost|127\.0\.0\.1):8188\/?$/.test(baseUrl)
}

function decode(project: StoredProject): ProjectRecord {
  return { ...project, workflow: JSON.parse(project.workflow) }
}

function encode(project: ProjectRecord) {
  return {
    ...project,
    workflow: project.workflowLoaded === false ? null : JSON.stringify(project.workflow),
  }
}

// 保存时立即冻结修改内容。切换项目、队列消费和定时保存共用写入顺序。
let writes = Promise.resolve(true)

function schedule(write: () => Promise<boolean>) {
  const next = writes.then(write).catch(() => false).then((ok) => {
    if (!ok) useToastStore().push('error', '项目保存失败，请重新保存')
    return ok
  })
  writes = next
  return next
}

export async function fetchStoredProjectsSummary(baseUrl: string) {
  await writes
  if (!nativeStorage(baseUrl)) return remote.fetchStoredProjectsSummary<ProjectRecord>(baseUrl)
  try {
    const [activeId, projects, active] = await invoke<Index>('project_index')
    return { activeId, projects, activeProject: active && decode(active) }
  } catch {
    // 开发时旧桌面壳可能尚未重启，沿用同一数据库的 HTTP 接口。
    nativeAvailable = false
    return remote.fetchStoredProjectsSummary<ProjectRecord>(baseUrl)
  }
}

export async function fetchStoredProject(baseUrl: string, id: string) {
  await writes
  if (!nativeStorage(baseUrl)) return remote.fetchStoredProject<ProjectRecord>(baseUrl, id)
  const record = await invoke<StoredProject | null>('project_load', { id })
  return record && decode(record)
}

export function saveStoredProjects(baseUrl: string, payload: { projects: ProjectRecord[]; activeId: string }) {
  if (nativeStorage(baseUrl)) {
    const projects = payload.projects.map(encode)
    return schedule(async () => {
      await invoke('project_save', { projects, active: payload.activeId, full: true })
      return true
    })
  }
  const snapshot = JSON.parse(JSON.stringify(payload))
  return schedule(() => remote.saveStoredProjects(baseUrl, snapshot))
}

export function saveStoredProject(
  baseUrl: string, project: ProjectRecord, activeId?: string, options?: { keepalive?: boolean },
) {
  if (nativeStorage(baseUrl)) {
    const projects = [encode(project)]
    return schedule(async () => {
      await invoke('project_save', { projects, active: activeId ?? null, full: false })
      return true
    })
  }
  const snapshot = JSON.parse(JSON.stringify(project))
  return schedule(() => remote.saveStoredProject(baseUrl, snapshot, activeId, options))
}

export async function fetchStoredSettings<T>(baseUrl: string): Promise<T | null> {
  if (nativeStorage(baseUrl)) {
    try {
      const value = await invoke<string | null>('storage_read', { projectId: null })
      return value ? JSON.parse(value) : null
    } catch {
      nativeAvailable = false
    }
  }
  return remote.fetchStoredSettings<T>(baseUrl)
}

let settingsWrites = Promise.resolve(true)

export function saveStoredSettings(baseUrl: string, settings: unknown) {
  const value = JSON.stringify(settings)
  settingsWrites = settingsWrites.then(async () => {
    if (!nativeStorage(baseUrl)) return remote.saveStoredSettings(baseUrl, JSON.parse(value))
    await invoke('storage_write', { projectId: null, value })
    const response = await fetch(baseUrl + '/api/storage/settings', { method: 'POST' })
    return response.ok
  }).catch(() => false).then((ok) => {
    if (!ok) useToastStore().push('error', '设置保存失败')
    return ok
  })
  return settingsWrites
}

export interface RunSummary {
  id: string
  status: string
  startedAt: number
  finishedAt: number
  logs: Array<{ id: number; at: string; level: 'info' | 'ok' | 'warn' | 'error' | 'run'; text: string }>
}

let historyWrites = Promise.resolve()

async function readHistory(baseUrl: string, projectId: string): Promise<RunSummary[]> {
  if (nativeStorage(baseUrl)) {
    const raw = await invoke<string | null>('storage_read', { projectId })
    return raw ? JSON.parse(raw) : []
  }
  const response = await fetch(baseUrl + '/api/storage/history?projectId=' + encodeURIComponent(projectId))
  if (!response.ok) throw new Error('读取执行记录失败')
  return response.json()
}

export async function latestRun(baseUrl: string, projectId: string) {
  await historyWrites
  const history = await readHistory(baseUrl, projectId)
  return history[0]
}

export function recordRun(baseUrl: string, projectId: string, summary: RunSummary) {
  if (!projectId) return
  historyWrites = historyWrites.then(async () => {
    const history = await readHistory(baseUrl, projectId)
    const value = JSON.stringify([summary, ...history.filter((item) => item.id !== summary.id)].slice(0, 30))
    if (nativeStorage(baseUrl)) {
      await invoke('storage_write', { projectId, value })
    } else {
      const response = await fetch(baseUrl + '/api/storage/history?projectId=' + encodeURIComponent(projectId), {
        method: 'PUT', body: value, headers: { 'Content-Type': 'application/json' },
      })
      if (!response.ok) throw new Error('保存执行记录失败')
    }
  }).catch(() => { useToastStore().push('warning', '执行记录保存失败') })
}
