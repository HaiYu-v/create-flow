import type { BrowserId, SiteId, SiteLoginStatus } from '@/data/siteSessions'
import { cleanBaseUrl } from './http'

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

