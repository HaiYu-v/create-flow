import { cleanBaseUrl } from './http'
import { useLoadingStore } from '@/stores/useLoadingStore'
import type { WidgetValue } from '@/types/graph'
import type { InstalledPluginRecord } from '@/types/plugin'

export interface PluginsListResponse {
  ok: boolean
  pluginsDir: string
  defaultPluginsDir: string
  plugins: InstalledPluginRecord[]
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const loading = useLoadingStore()
  loading.start()
  try {
    const res = await fetch(url, init)
    const data = (await res.json().catch(() => ({}))) as T & { error?: string }
    if (!res.ok) {
      throw new Error(data?.error || `请求失败 (${res.status})`)
    }
    return data
  } finally {
    loading.done()
  }
}

export function fetchPlugins(baseUrl: string): Promise<PluginsListResponse> {
  return requestJson<PluginsListResponse>(`${cleanBaseUrl(baseUrl)}/api/plugins`)
}

export function reloadPluginsApi(baseUrl: string): Promise<{ ok: boolean; plugins: InstalledPluginRecord[] }> {
  return requestJson(`${cleanBaseUrl(baseUrl)}/api/plugins/reload`, { method: 'POST' })
}

export function installPluginFromDirApi(
  baseUrl: string,
  dir: string,
  copy = false,
): Promise<{ ok: boolean; plugin: InstalledPluginRecord; plugins: InstalledPluginRecord[] }> {
  return requestJson(`${cleanBaseUrl(baseUrl)}/api/plugins/install-dir`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dir, copy }),
  })
}

export function installPluginFromZipApi(
  baseUrl: string,
  zipBase64: string,
  fileName: string,
): Promise<{ ok: boolean; plugin: InstalledPluginRecord; plugins: InstalledPluginRecord[] }> {
  return requestJson(`${cleanBaseUrl(baseUrl)}/api/plugins/install-zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ zipBase64, fileName }),
  })
}

export function togglePluginApi(
  baseUrl: string,
  id: string,
  enabled: boolean,
): Promise<{ ok: boolean; plugins: InstalledPluginRecord[] }> {
  return requestJson(`${cleanBaseUrl(baseUrl)}/api/plugins/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, enabled }),
  })
}

export function savePluginConfigApi(
  baseUrl: string,
  id: string,
  config: Record<string, WidgetValue>,
): Promise<{ ok: boolean; plugins: InstalledPluginRecord[] }> {
  return requestJson(`${cleanBaseUrl(baseUrl)}/api/plugins/config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, config }),
  })
}

export function uninstallPluginApi(
  baseUrl: string,
  id: string,
): Promise<{ ok: boolean; plugins: InstalledPluginRecord[] }> {
  return requestJson(`${cleanBaseUrl(baseUrl)}/api/plugins?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function revealPluginsDirApi(baseUrl: string, path?: string): Promise<{ ok: boolean; path: string }> {
  return requestJson(`${cleanBaseUrl(baseUrl)}/api/plugins/reveal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: path ?? '' }),
  })
}

export function savePluginAssetApi(
  baseUrl: string,
  payload: {
    pluginId: string
    dataUrl: string
    kind?: 'image' | 'video' | 'audio' | 'html'
    nodeTitle?: string
  },
): Promise<{ ok: boolean; url: string }> {
  return requestJson(`${cleanBaseUrl(baseUrl)}/api/plugins/save-asset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}
