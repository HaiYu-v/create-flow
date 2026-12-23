import type { ExecutionPlan, PingResult, SubmitResult, TaskProgressEvent } from '@/types/plan'
import { cleanBaseUrl } from './http'

export async function pingServer(baseUrl: string): Promise<PingResult> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/ping`, {
      method: 'GET',
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) {
      return { ok: false, detail: `HTTP ${response.status} ${response.statusText}` }
    }
    const data = (await response.json()) as PingResult
    return {
      ok: Boolean(data.ok),
      detail: data.detail || '服务连接正常',
      version: data.version,
      mcpUrl: data.mcpUrl,
      dbPath: data.dbPath,
      resourcesDir: data.resourcesDir,
      defaultResourcesDir: data.defaultResourcesDir,
      saveFileDir: data.saveFileDir,
      defaultSaveFileDir: data.defaultSaveFileDir,
      pythonScriptsDir: data.pythonScriptsDir,
      defaultPythonScriptsDir: data.defaultPythonScriptsDir,
    }
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    }
  }
}

export async function submitPlan(baseUrl: string, plan: ExecutionPlan): Promise<SubmitResult> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(plan),
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(text || `提交失败 (HTTP ${response.status})`)
  }
  return (await response.json()) as SubmitResult
}

export async function cancelRun(baseUrl: string, runId: string): Promise<void> {
  const root = cleanBaseUrl(baseUrl)
  try {
    await fetch(`${root}/api/runs/${encodeURIComponent(runId)}/cancel`, {
      method: 'POST',
    })
  } catch {
    /* ignore network error on cancel */
  }
}

export function subscribeRunEvents(
  baseUrl: string,
  runId: string,
  handler: (event: TaskProgressEvent) => void,
  onError?: () => void,
): () => void {
  const root = cleanBaseUrl(baseUrl)
  const source = new EventSource(`${root}/api/runs/${encodeURIComponent(runId)}/events`)

  source.onmessage = (msg) => {
    try {
      const event = JSON.parse(msg.data) as TaskProgressEvent
      handler(event)
    } catch {
      /* ignore malformed event */
    }
  }

  source.onerror = () => {
    onError?.()
  }

  return () => {
    source.close()
  }
}

export interface WorkspaceSyncEvent {
  type: 'workspace_updated' | 'run_started' | 'media-updated' | 'node_prompts_updated'
  reason?: string
  projectId?: string
  runId?: string
}

export function subscribeWorkspaceEvents(
  baseUrl: string,
  handler: (event: WorkspaceSyncEvent) => void,
): () => void {
  const root = cleanBaseUrl(baseUrl)
  const source = new EventSource(`${root}/api/workspace/events`)
  source.onmessage = (msg) => {
    try {
      const event = JSON.parse(msg.data) as WorkspaceSyncEvent
      handler(event)
    } catch {
      /* ignore malformed event */
    }
  }
  return () => {
    source.close()
  }
}

export interface StoredProjectSummary {
  id: string
  name: string
  nodeCount: number
  locked?: boolean
  parentId?: string
  createdAt: number
  updatedAt: number
}

export async function fetchStoredProjectsSummary<T>(
  baseUrl: string,
): Promise<{ activeId: string; projects: StoredProjectSummary[]; activeProject: T | null } | null> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/storage/projects?summary=1`, {
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) return null
    return (await response.json()) as {
      activeId: string
      projects: StoredProjectSummary[]
      activeProject: T | null
    }
  } catch {
    return null
  }
}

export async function fetchStoredProjects<T>(
  baseUrl: string,
): Promise<{ activeId: string; projects: T[] } | null> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/storage/projects`, {
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) return null
    return (await response.json()) as { activeId: string; projects: T[] }
  } catch {
    return null
  }
}

export async function saveStoredProjects<T>(
  baseUrl: string,
  payload: { activeId: string; projects: T[] },
): Promise<boolean> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/storage/projects`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    return response.ok
  } catch {
    return false
  }
}

export async function fetchStoredProject<T>(
  baseUrl: string,
  id: string,
): Promise<T | null> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/storage/projects/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) return null
    const data = (await response.json()) as { project?: T | null }
    return data.project ?? null
  } catch {
    return null
  }
}

export async function saveStoredProject<T extends { id: string }>(
  baseUrl: string,
  project: T,
  activeId?: string,
  options?: { keepalive?: boolean },
): Promise<boolean> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/storage/projects/${encodeURIComponent(project.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, activeId }),
      ...(options?.keepalive ? { keepalive: true } : {}),
    })
    return response.ok
  } catch {
    return false
  }
}

export async function fetchStoredSettings<T>(baseUrl: string): Promise<T | null> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/storage/settings`, {
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) return null
    const data = (await response.json()) as { settings?: T | null }
    return data.settings ?? null
  } catch {
    return null
  }
}

export async function saveStoredSettings(baseUrl: string, settings: unknown): Promise<boolean> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/storage/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    })
    return response.ok
  } catch {
    return false
  }
}

/* ── 凭据（只写） ─────────────────────────────────────── */

export interface QualityJudgeCriterionDecision {
  criterionId: string
  passed: boolean
  score?: number
  winner?: string
  reason?: string
}

export interface QualityJudgeHumanDecision {
  index: number
  criteriaDecisions: QualityJudgeCriterionDecision[]
}

/** 提交人工质量评判结果，恢复挂起的工作流节点 */
export async function submitQualityJudgeReview(
  baseUrl: string,
  runId: string,
  stepId: string,
  payload: {
    decisions: QualityJudgeHumanDecision[]
    reviewPayload?: unknown
  },
): Promise<{ ok: boolean; error?: string }> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(
    `${root}/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}/quality-judge`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  )
  const data = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string }
  if (!response.ok) {
    throw new Error(data.error || `提交人工审核失败 (${response.status})`)
  }
  return { ok: true }
}


