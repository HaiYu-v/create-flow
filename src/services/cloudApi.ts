import type { ExecutionPlan, PingResult, SubmitResult, TaskProgressEvent } from '@/types/plan'
import type { BrowserId, SiteId, SiteLoginStatus } from '@/data/siteSessions'

function cleanBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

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
      skillsDir: data.skillsDir,
      defaultSkillsDir: data.defaultSkillsDir,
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
  type: 'workspace_updated' | 'run_started' | 'media-updated'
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

export interface CredentialInfo {
  ref: string
  preview: string
}

export async function listCredentials(baseUrl: string): Promise<CredentialInfo[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/credentials`, { signal: AbortSignal.timeout(4000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const data = (await response.json()) as { credentials?: CredentialInfo[] }
  return data.credentials ?? []
}

/** Write-only: the server answers with the masked preview and never the value. */
export async function setCredential(
  baseUrl: string,
  ref: string,
  value: string,
): Promise<CredentialInfo> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/credentials/${encodeURIComponent(ref)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `保存失败 (HTTP ${response.status})`)
  }
  return (await response.json()) as CredentialInfo
}

export async function deleteCredential(baseUrl: string, ref: string): Promise<void> {
  const root = cleanBaseUrl(baseUrl)
  await fetch(`${root}/api/credentials/${encodeURIComponent(ref)}`, { method: 'DELETE' })
}

export async function renameCredential(
  baseUrl: string,
  oldRef: string,
  newRef: string,
): Promise<CredentialInfo> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/credentials/${encodeURIComponent(oldRef)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ newRef }),
  })
  const data = (await response.json().catch(() => ({}))) as CredentialInfo & { error?: string }
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return { ref: data.ref, preview: data.preview }
}

/* ── 模型发现（llm/discoverModels） ───────────────────── */

export interface DiscoveredModel {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
  image?: boolean
}

export async function discoverModels(
  baseUrl: string,
  body: { baseURL: string; protocol: string; apiKeyRef?: string },
): Promise<DiscoveredModel[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/models/discover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  })
  const data = (await response.json().catch(() => ({}))) as {
    models?: DiscoveredModel[]
    error?: string
  }
  if (!response.ok) throw new Error(data.error || `询问端点失败 (HTTP ${response.status})`)
  return data.models ?? []
}

/* ── 本地媒体缓存（图片 / 音频 / 视频） ───────────────── */

export type MediaKind = 'image' | 'audio' | 'video' | 'html'

export interface MediaCacheItem {
  id: string
  kind: MediaKind
  filename: string
  mime: string
  size: number
  prompt: string
  model: string
  nodeTitle: string
  createdAt: number
  url: string
}

export async function fetchMediaCache(baseUrl: string): Promise<MediaCacheItem[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/media`, { signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const data = (await response.json()) as { items?: MediaCacheItem[] }
  return data.items ?? []
}

export async function deleteMediaCacheItem(baseUrl: string, id: string): Promise<boolean> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/media/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  return response.ok
}

export async function revealMediaCacheItem(baseUrl: string, id: string): Promise<{ ok: boolean; path?: string; error?: string }> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/media/${encodeURIComponent(id)}/reveal`, {
    method: 'POST',
  })
  const data = (await response.json().catch(() => ({}))) as { ok?: boolean; path?: string; error?: string }
  if (!response.ok) {
    return { ok: false, error: data.error || `HTTP ${response.status}` }
  }
  return { ok: true, path: data.path }
}

export async function uploadMediaCacheFile(
  baseUrl: string,
  file: File,
): Promise<{ ok: boolean; url?: string; kind?: MediaKind; filename?: string; error?: string }> {
  const root = cleanBaseUrl(baseUrl)
  const fileName = file.name || 'file'
  const response = await fetch(`${root}/api/media/upload?name=${encodeURIComponent(fileName)}`, {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: file,
  })
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean
    url?: string
    kind?: MediaKind
    filename?: string
    error?: string
  }
  if (!response.ok || !data.url) {
    return { ok: false, error: data.error || `HTTP ${response.status}` }
  }
  return { ok: true, url: data.url, kind: data.kind, filename: data.filename }
}

/* ── 本地 CLI 检测与会话发现 ───────────────────────────── */

export interface DetectedCli {
  tool: 'agy' | 'codex' | 'dsh' | 'custom'
  label: string
  command: string
  path: string
  available: boolean
}

export interface CliSessionInfo {
  id: string
  title: string
  updatedAt: number
}

export interface CliModelInfo {
  id: string
  name: string
  group?: string
}

export async function detectLocalClis(baseUrl: string): Promise<DetectedCli[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/cli/detect`, { signal: AbortSignal.timeout(5000) })
  if (!response.ok) return []
  const data = (await response.json()) as { tools?: DetectedCli[] }
  return data.tools ?? []
}

export async function fetchCliSessions(
  baseUrl: string,
  tool: 'agy' | 'codex' | 'dsh' | 'custom',
): Promise<CliSessionInfo[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(
    `${root}/api/cli/sessions?tool=${encodeURIComponent(tool)}`,
    { signal: AbortSignal.timeout(5000) },
  )
  if (!response.ok) return []
  const data = (await response.json()) as { sessions?: CliSessionInfo[] }
  return data.sessions ?? []
}

export async function fetchCliModels(
  baseUrl: string,
  tool: 'agy' | 'codex' | 'dsh' | 'custom',
): Promise<CliModelInfo[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(
    `${root}/api/cli/models?tool=${encodeURIComponent(tool)}`,
    { signal: AbortSignal.timeout(16000) },
  )
  if (!response.ok) return []
  const data = (await response.json()) as { models?: CliModelInfo[] }
  return data.models ?? []
}

/* ── ACP (Agent Client Protocol) 检测与测试 ────────────── */

export interface DetectedAcpAgent {
  agent: 'agy' | 'claude' | 'codex' | 'opencode' | 'custom'
  label: string
  command: string
  defaultArgs: string
  path: string
  available: boolean
  version?: string
}

export interface AcpTestResult {
  ok: boolean
  agentName?: string
  agentVersion?: string
  protocolVersion?: number | string
  detail: string
}

export interface AcpModelInfo {
  id: string
  name: string
  description?: string
  isCurrent?: boolean
}

export async function fetchAcpModels(
  baseUrl: string,
  acp: {
    agent: string
    command: string
    args: string
    model?: string
    cwd?: string
    env?: string
    autoApprove?: boolean
  },
): Promise<{ models: AcpModelInfo[]; source?: string; note?: string }> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/acp/models`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acp }),
    signal: AbortSignal.timeout(30000),
  })
  const data = (await response.json().catch(() => ({}))) as {
    models?: AcpModelInfo[]
    source?: string
    note?: string
  }
  return {
    models: data.models ?? [],
    source: data.source,
    note: data.note,
  }
}

export async function detectAcpAgents(baseUrl: string): Promise<DetectedAcpAgent[]> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/acp/detect`, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return []
    const data = (await response.json()) as { agents?: DetectedAcpAgent[] }
    return data.agents ?? []
  } catch {
    return []
  }
}

export async function testAcpAgent(
  baseUrl: string,
  acp: {
    agent: string
    command: string
    args: string
    model?: string
    cwd?: string
    env?: string
    autoApprove?: boolean
  },
): Promise<AcpTestResult> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/acp/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acp }),
    signal: AbortSignal.timeout(30000),
  })
  const data = (await response.json().catch(() => ({}))) as Partial<AcpTestResult> & {
    error?: string
  }
  if (!response.ok) {
    return {
      ok: false,
      detail: data.detail || data.error || `测试失败（HTTP ${response.status}）`,
    }
  }
  return {
    ok: Boolean(data.ok),
    agentName: data.agentName,
    agentVersion: data.agentVersion,
    protocolVersion: data.protocolVersion,
    detail: data.detail || (data.ok ? 'ACP 握手成功' : 'ACP 握手失败'),
  }
}

/* ── Edge TTS 音色与试听 ───────────────────────────────── */

export interface TtsVoiceInfo {
  id: string
  name: string
  locale: string
  gender: string
}

export async function fetchTtsVoices(baseUrl: string, refresh = false): Promise<TtsVoiceInfo[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(
    `${root}/api/tts/voices${refresh ? '?refresh=1' : ''}`,
    { signal: AbortSignal.timeout(12000) },
  )
  if (!response.ok) return []
  const data = (await response.json()) as { voices?: TtsVoiceInfo[] }
  return data.voices ?? []
}

export async function synthesizeTtsPreview(
  baseUrl: string,
  payload: {
    protocol?: 'edge' | 'openai-tts'
    text: string
    voice: string
    rate?: string
    pitch?: string
    baseURL?: string
    apiKeyEnv?: string
    apiKey?: string
    model?: string
  },
): Promise<Blob> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/tts/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) {
    const errText = await response.text().catch(() => `HTTP ${response.status}`)
    throw new Error(errText || `HTTP ${response.status}`)
  }
  return response.blob()
}

/* ── 视频剪辑器 FFmpeg 导出渲染 ────────────────────────── */

export async function renderVideoEditor(
  baseUrl: string,
  payload: { project: unknown; nodeTitle?: string },
): Promise<{ url: string; durationSec: number; clipCount: number }> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/video-editor/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(300_000),
  })
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean
    url?: string
    durationSec?: number
    clipCount?: number
    error?: string
  }
  if (!response.ok || !data.url) {
    throw new Error(data.error || `导出失败（HTTP ${response.status}）`)
  }
  return {
    url: data.url,
    durationSec: data.durationSec ?? 0,
    clipCount: data.clipCount ?? 0,
  }
}

/* ── 网站会话（多浏览器隔离登录） ──────────────────────── */

export interface DetectedBrowserProfile {
  directory: string
  name: string
}

export interface DetectedBrowserInfo {
  id: 'chrome' | 'edge' | 'ego'
  name: string
  shortName: string
  installed: boolean
  executablePath: string | null
  userDataDir?: string | null
  profiles?: DetectedBrowserProfile[]
}

export async function fetchInstalledBrowsers(baseUrl: string): Promise<DetectedBrowserInfo[]> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/site-sessions/browsers`, {
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) return []
    const data = (await response.json()) as { browsers?: DetectedBrowserInfo[] }
    return Array.isArray(data.browsers) ? data.browsers : []
  } catch {
    return []
  }
}

export async function launchSiteSessionBrowser(
  baseUrl: string,
  payload: {
    browser: BrowserId
    site: SiteId
    sessionId: string
    profileMode?: 'native' | 'isolated'
    profileDirectory?: string
    url?: string
  },
): Promise<{
  ok: boolean
  browserName: string
  executablePath: string
  profileMode: 'native' | 'isolated'
  profileDir: string
  url: string
}> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/site-sessions/launch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  })
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean
    browserName?: string
    executablePath?: string
    profileMode?: 'native' | 'isolated'
    profileDir?: string
    url?: string
    error?: string
  }
  if (!response.ok || !data.ok) {
    throw new Error(data.error || `启动浏览器失败（HTTP ${response.status}）`)
  }
  return {
    ok: true,
    browserName: data.browserName ?? payload.browser,
    executablePath: data.executablePath ?? '',
    profileMode: data.profileMode === 'isolated' ? 'isolated' : 'native',
    profileDir: data.profileDir ?? '',
    url: data.url ?? '',
  }
}

export async function checkSiteSessionStatus(
  baseUrl: string,
  payload: {
    browser: BrowserId
    site: SiteId
    sessionId: string
    profileMode?: 'native' | 'isolated'
    profileDirectory?: string
  },
): Promise<{
  ok: boolean
  status: SiteLoginStatus
  detail: string
  currentUrl?: string
  checkedAt: number
}> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/site-sessions/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(25000),
  })
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean
    status?: SiteLoginStatus
    detail?: string
    currentUrl?: string
    checkedAt?: number
    error?: string
  }
  if (!response.ok) {
    return {
      ok: false,
      status: 'error',
      detail: data.error || data.detail || `检查失败（HTTP ${response.status}）`,
      checkedAt: Date.now(),
    }
  }
  return {
    ok: Boolean(data.ok),
    status: data.status ?? 'error',
    detail: data.detail || '',
    currentUrl: data.currentUrl,
    checkedAt: data.checkedAt ?? Date.now(),
  }
}

export async function deleteSiteSessionProfile(
  baseUrl: string,
  payload: {
    browser: BrowserId
    site: SiteId
    sessionId: string
  },
): Promise<void> {
  const root = cleanBaseUrl(baseUrl)
  try {
    await fetch(`${root}/api/site-sessions/profile`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    })
  } catch {
    /* best-effort cleanup */
  }
}

/* ── 素材工作台（本地 material.db 列表） ────────────────── */

export interface WorkbenchTagItem {
  id: number
  name: string
  color: string
  description: string
}

export interface WorkbenchAssetItem {
  id: number
  name: string
  ext: string
  kind: string
  link: string
  cover: string
  description: string
  rating: number
  size: number
  width: number
  height: number
  duration: number
  createdAt: number
  tags: WorkbenchTagItem[]
}

export interface WorkbenchTagEdgeItem {
  parentId: number
  childId: number
}

export interface WorkbenchTagGroupItem {
  id: string
  name: string
  description: string
  filter: {
    includeAll: number[]
    includeAny: number[]
    exclude: number[]
  }
}

export async function fetchMaterialWorkbench(baseUrl: string): Promise<{
  ok: boolean
  dbPath: string
  assets: WorkbenchAssetItem[]
  tags: WorkbenchTagItem[]
  tagEdges: WorkbenchTagEdgeItem[]
  tagGroups: WorkbenchTagGroupItem[]
  error?: string
}> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/materials/workbench`, {
      signal: AbortSignal.timeout(8000),
    })
    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean
      dbPath?: string
      assets?: WorkbenchAssetItem[]
      tags?: WorkbenchTagItem[]
      tagEdges?: WorkbenchTagEdgeItem[]
      tagGroups?: WorkbenchTagGroupItem[]
      error?: string
    }
    return {
      ok: Boolean(response.ok && data.ok),
      dbPath: data.dbPath ?? '',
      assets: Array.isArray(data.assets) ? data.assets : [],
      tags: Array.isArray(data.tags) ? data.tags : [],
      tagEdges: Array.isArray(data.tagEdges) ? data.tagEdges : [],
      tagGroups: Array.isArray(data.tagGroups) ? data.tagGroups : [],
      error: data.error,
    }
  } catch (err) {
    return {
      ok: false,
      dbPath: '',
      assets: [],
      tags: [],
      tagEdges: [],
      tagGroups: [],
      error: err instanceof Error ? err.message : String(err),
    }
  }
}
