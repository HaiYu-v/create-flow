import { cleanBaseUrl } from './http'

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

export type MediaMetaKind = 'image' | 'audio' | 'video' | 'html' | 'text' | 'file'

export interface MediaMetaItem {
  id: string
  kind: MediaMetaKind
  mime: string
  name?: string
}

export async function fetchMediaMetaBatch(
  baseUrl: string,
  ids: string[],
): Promise<Record<string, MediaMetaItem>> {
  const uniqueIds = Array.from(new Set(ids.map((s) => s.trim()).filter(Boolean)))
  if (uniqueIds.length === 0) return {}
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/media/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: uniqueIds }),
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const data = (await response.json()) as { items?: Record<string, MediaMetaItem> }
  return data.items ?? {}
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

