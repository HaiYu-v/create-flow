import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { resolveAppTempRootDir } from '../storage/mediaCache'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dataLocalDir } from '../storage/db'
import {
  BROWSER_SPECS,
  BROWSER_SPEC_MAP,
  CREATOR_SITE_MAP,
  type BrowserId,
  type BrowserProfileInfo,
  type BrowserProfileMode,
  type SiteId,
  type SiteLoginStatus,
} from '../../src/data/siteSessions'

export interface DetectedBrowserInfo {
  id: BrowserId
  name: string
  shortName: string
  installed: boolean
  executablePath: string | null
  userDataDir: string | null
  profiles: BrowserProfileInfo[]
}

interface ActiveSessionDebug {
  port: number
  pid?: number
  profileDir: string
}

/** Track CDP ports for isolated sessions launched from CreateFlow so we can inspect them while open. */
const activeSessionPorts = new Map<string, ActiveSessionDebug>()

function sessionKey(browser: BrowserId, site: SiteId, sessionId: string): string {
  return `${browser}:${site}:${sessionId}`
}

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => {
        if (port > 0) resolve(port)
        else reject(new Error('无法分配本地调试端口'))
      })
    })
  })
}

function queryWindowsAppPath(exeName: string): string | null {
  if (process.platform !== 'win32') return null
  const roots = [
    `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
    `HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
  ]
  for (const key of roots) {
    try {
      const out = execFileSync('reg', ['query', key, '/ve'], {
        encoding: 'utf-8',
        timeout: 2500,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const match = out.match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)/i)
      const raw = match?.[1]?.trim().replace(/^"+|"+$/g, '')
      if (raw && existsSync(raw)) return raw
    } catch {
      /* ignore missing key */
    }
  }
  return null
}

function candidatePaths(browser: BrowserId): string[] {
  if (process.platform === 'win32') {
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files'
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'
    const local = process.env.LOCALAPPDATA || ''
    if (browser === 'chrome') {
      return [
        join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        ...(local ? [join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
      ]
    }
    if (browser === 'edge') {
      return [
        join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        ...(local ? [join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe')] : []),
      ]
    }
    if (browser === 'ego') {
      return [
        join(pf, 'Citro Labs', 'ego lite', 'Application', 'ego.exe'),
        join(pf86, 'Citro Labs', 'ego lite', 'Application', 'ego.exe'),
        ...(local ? [join(local, 'Citro Labs', 'ego lite', 'Application', 'ego.exe')] : []),
      ]
    }
  }
  if (process.platform === 'darwin') {
    if (browser === 'chrome') return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    if (browser === 'edge') return ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
    if (browser === 'ego') return ['/Applications/Ego.app/Contents/MacOS/Ego']
  }
  return []
}

function regExeName(browser: BrowserId): string {
  if (browser === 'chrome') return 'chrome.exe'
  if (browser === 'edge') return 'msedge.exe'
  return 'ego.exe'
}

export function resolveBrowserExecutable(browser: BrowserId): string | null {
  for (const p of candidatePaths(browser)) {
    if (p && existsSync(p)) return p
  }
  const fromReg = queryWindowsAppPath(regExeName(browser))
  if (fromReg) return fromReg
  return null
}

export function resolveNativeUserDataDir(browser: BrowserId): string | null {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    const candidates =
      browser === 'chrome'
        ? [join(local, 'Google', 'Chrome', 'User Data')]
        : browser === 'edge'
          ? [join(local, 'Microsoft', 'Edge', 'User Data')]
          : [join(local, 'Citro Labs', 'ego lite', 'User Data')]
    for (const dir of candidates) {
      if (existsSync(dir)) return dir
    }
  } else if (process.platform === 'darwin') {
    const base = join(homedir(), 'Library', 'Application Support')
    const candidates =
      browser === 'chrome'
        ? [join(base, 'Google', 'Chrome')]
        : browser === 'edge'
          ? [join(base, 'Microsoft Edge')]
          : [join(base, 'Citro Labs', 'ego lite')]
    for (const dir of candidates) {
      if (existsSync(dir)) return dir
    }
  }
  return null
}

export function listNativeBrowserProfiles(browser: BrowserId): BrowserProfileInfo[] {
  const userDataDir = resolveNativeUserDataDir(browser)
  if (!userDataDir) return []
  const localStatePath = join(userDataDir, 'Local State')
  if (!existsSync(localStatePath)) {
    if (existsSync(join(userDataDir, 'Default'))) {
      return [{ directory: 'Default', name: '默认配置' }]
    }
    return []
  }
  try {
    const parsed = JSON.parse(readFileSync(localStatePath, 'utf-8')) as {
      profile?: {
        info_cache?: Record<
          string,
          { name?: string; gaia_name?: string; user_name?: string }
        >
      }
    }
    const cache = parsed.profile?.info_cache
    if (!cache || typeof cache !== 'object') return []
    return Object.entries(cache).map(([directory, info]) => {
      const displayName =
        info?.name?.trim() ||
        info?.gaia_name?.trim() ||
        info?.user_name?.trim() ||
        directory
      return { directory, name: displayName }
    })
  } catch {
    return []
  }
}

export function detectInstalledBrowsers(): DetectedBrowserInfo[] {
  return BROWSER_SPECS.map((spec) => {
    const executablePath = resolveBrowserExecutable(spec.id)
    const userDataDir = resolveNativeUserDataDir(spec.id)
    const profiles = listNativeBrowserProfiles(spec.id)
    return {
      id: spec.id,
      name: spec.name,
      shortName: spec.shortName,
      installed: Boolean(executablePath),
      executablePath,
      userDataDir,
      profiles,
    }
  })
}

function sanitizeSegment(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '')
  return cleaned || 'default'
}

export function resolveSessionProfileDir(
  browser: BrowserId,
  site: SiteId,
  sessionId: string,
): string {
  return join(
    dataLocalDir(),
    'CreateFlow',
    'site-sessions',
    sanitizeSegment(browser),
    sanitizeSegment(site),
    sanitizeSegment(sessionId),
  )
}

interface CdpTarget {
  id: string
  type: string
  url: string
  title: string
  webSocketDebuggerUrl?: string
}

async function fetchCdpTargets(port: number): Promise<CdpTarget[] | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(1200),
    })
    if (!res.ok) return null
    const data = (await res.json()) as unknown
    return Array.isArray(data) ? (data as CdpTarget[]) : null
  } catch {
    return null
  }
}

export interface LaunchSiteSessionResult {
  ok: boolean
  browser: BrowserId
  browserName: string
  executablePath: string
  profileMode: BrowserProfileMode
  profileDir: string
  url: string
  pid?: number
}

export async function launchSiteSession(opts: {
  browser: BrowserId
  site: SiteId
  sessionId: string
  profileMode?: BrowserProfileMode
  profileDirectory?: string
  url?: string
}): Promise<LaunchSiteSessionResult> {
  const executablePath = resolveBrowserExecutable(opts.browser)
  const browserSpec = BROWSER_SPEC_MAP[opts.browser]
  if (!executablePath) {
    throw new Error(`未在本机检测到「${browserSpec.name}」，请确认已安装该浏览器`)
  }
  const siteSpec = CREATOR_SITE_MAP[opts.site]
  const targetUrl = opts.url?.trim() || siteSpec.loginUrl
  const mode: BrowserProfileMode = opts.profileMode === 'isolated' ? 'isolated' : 'native'

  if (mode === 'native') {
    const profiles = listNativeBrowserProfiles(opts.browser)
    const chosenDir =
      opts.profileDirectory?.trim() ||
      profiles[0]?.directory ||
      ''
    const args = [
      ...(chosenDir ? [`--profile-directory=${chosenDir}`] : []),
      targetUrl,
    ]
    const child = spawn(executablePath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    })
    child.unref()

    const userDataDir = resolveNativeUserDataDir(opts.browser) || ''
    return {
      ok: true,
      browser: opts.browser,
      browserName: browserSpec.name,
      executablePath,
      profileMode: 'native',
      profileDir: chosenDir && userDataDir ? join(userDataDir, chosenDir) : userDataDir,
      url: targetUrl,
      pid: child.pid,
    }
  }

  // Isolated mode: dedicated --user-data-dir per account session
  const profileDir = resolveSessionProfileDir(opts.browser, opts.site, opts.sessionId)
  mkdirSync(profileDir, { recursive: true })

  const key = sessionKey(opts.browser, opts.site, opts.sessionId)
  const existing = activeSessionPorts.get(key)
  const existingAlive = existing ? Boolean(await fetchCdpTargets(existing.port)) : false

  const debugPort = existingAlive && existing ? existing.port : await findFreePort()

  const args = [
    `--user-data-dir=${profileDir}`,
    ...(existingAlive ? [] : [`--remote-debugging-port=${debugPort}`]),
    '--no-first-run',
    '--no-default-browser-check',
    targetUrl,
  ]

  const child = spawn(executablePath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  })
  child.unref()

  if (!existingAlive) {
    activeSessionPorts.set(key, { port: debugPort, pid: child.pid, profileDir })
  }

  return {
    ok: true,
    browser: opts.browser,
    browserName: browserSpec.name,
    executablePath,
    profileMode: 'isolated',
    profileDir,
    url: targetUrl,
    pid: child.pid,
  }
}

export function removeSessionProfileDir(
  browser: BrowserId,
  site: SiteId,
  sessionId: string,
): boolean {
  activeSessionPorts.delete(sessionKey(browser, site, sessionId))
  const dir = resolveSessionProfileDir(browser, site, sessionId)
  if (!existsSync(dir)) return false
  try {
    rmSync(dir, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
}

/* ── Login Status Inspection (Native SQLite + Isolated CDP) ─────────────── */

interface CdpCookie {
  name: string
  value: string
  domain: string
  expires: number
}

class SimpleCdpClient {
  private ws: WebSocket
  private seq = 1
  private pending = new Map<
    number,
    { resolve: (val: Record<string, unknown>) => void; reject: (err: Error) => void }
  >()

  private constructor(ws: WebSocket) {
    this.ws = ws
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          id?: number
          result?: Record<string, unknown>
          error?: { message?: string }
        }
        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id)
          if (entry) {
            this.pending.delete(msg.id)
            if (msg.error) {
              entry.reject(new Error(msg.error.message || 'CDP command failed'))
            } else {
              entry.resolve(msg.result ?? {})
            }
          }
        }
      } catch {
        /* ignore non-JSON frames */
      }
    })
  }

  static connect(wsUrl: string, timeoutMs = 4000): Promise<SimpleCdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl)
      const timer = setTimeout(() => {
        try {
          ws.close()
        } catch {
          /* ignore */
        }
        reject(new Error('连接浏览器调试通道超时'))
      }, timeoutMs)

      ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolve(new SimpleCdpClient(ws))
      })
      ws.addEventListener('error', () => {
        clearTimeout(timer)
        reject(new Error('无法连接浏览器调试通道'))
      })
    })
  }

  send(method: string, params?: Record<string, unknown>, timeoutMs = 5000): Promise<Record<string, unknown>> {
    const id = this.seq++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} 超时`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer)
          resolve(val)
        },
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })
      this.ws.send(JSON.stringify({ id, method, params: params ?? {} }))
    })
  }

  close() {
    try {
      this.ws.close()
    } catch {
      /* ignore */
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function hasValidCookie(cookies: CdpCookie[], names: string[]): boolean {
  const nowSec = Date.now() / 1000
  const wanted = new Set(names)
  return cookies.some(
    (c) =>
      wanted.has(c.name) &&
      Boolean(c.value) &&
      (c.expires === -1 || c.expires === 0 || c.expires > nowSec),
  )
}

function siteDomainHint(site: SiteId): string {
  switch (site) {
    case 'xiaohongshu':
      return 'xiaohongshu.com'
    case 'kuaishou':
      return 'kuaishou.com'
    case 'douyin':
      return 'douyin.com'
    case 'bilibili':
      return 'bilibili.com'
    case 'wechat-mp':
      return 'mp.weixin.qq.com'
    case 'wechat-channels':
      return 'channels.weixin.qq.com'
    case 'pdd':
      return 'pinduoduo.com'
  }
}

function classifySiteLogin(
  site: SiteId,
  currentUrl: string,
  cookies: CdpCookie[],
  hasVisitedCheckUrl: boolean,
): { status: SiteLoginStatus; detail: string } {
  const url = currentUrl.toLowerCase()
  const siteName = CREATOR_SITE_MAP[site].shortName

  switch (site) {
    case 'xiaohongshu': {
      if (url.includes('creator.xiaohongshu.com') && url.includes('/login')) {
        return { status: 'logged_out', detail: `${siteName}未登录或登录已过期，请点击「扫码登录」` }
      }
      if (
        url.includes('creator.xiaohongshu.com') &&
        !url.includes('/login') &&
        (hasVisitedCheckUrl || hasValidCookie(cookies, ['access-token-creator.xiaohongshu.com', 'galaxy_creator_session_id', 'web_session']))
      ) {
        return { status: 'logged_in', detail: `${siteName}登录状态有效` }
      }
      if (hasValidCookie(cookies, ['access-token-creator.xiaohongshu.com', 'galaxy_creator_session_id', 'web_session'])) {
        return { status: 'logged_in', detail: `${siteName}已检测到有效登录凭证` }
      }
      return { status: 'logged_out', detail: `${siteName}未检测到登录凭证，请点击「扫码登录」` }
    }

    case 'kuaishou': {
      if (url.includes('passport.kuaishou.com') || url.includes('/login')) {
        return { status: 'logged_out', detail: `${siteName}未登录或登录已过期，请点击「扫码登录」` }
      }
      if (hasValidCookie(cookies, ['kuaishou.web.cp.api_st', 'passToken', 'userId', 'kuaishou.web.cp.api_ph'])) {
        return { status: 'logged_in', detail: `${siteName}登录状态有效` }
      }
      return { status: 'logged_out', detail: `${siteName}未检测到登录凭证，请点击「扫码登录」` }
    }

    case 'douyin': {
      if (url.includes('creator.douyin.com/creator-micro/')) {
        return { status: 'logged_in', detail: `${siteName}登录状态有效` }
      }
      if (hasVisitedCheckUrl && url.includes('creator.douyin.com') && !url.includes('/creator-micro/')) {
        return { status: 'logged_out', detail: `${siteName}未登录或登录已过期，请点击「扫码登录」` }
      }
      if (hasValidCookie(cookies, ['sessionid', 'sessionid_ss', 'passport_auth_status'])) {
        return { status: 'logged_in', detail: `${siteName}已检测到有效登录凭证` }
      }
      return { status: 'logged_out', detail: `${siteName}未检测到登录凭证，请点击「扫码登录」` }
    }

    case 'bilibili': {
      if (url.includes('passport.bilibili.com')) {
        return { status: 'logged_out', detail: `${siteName}未登录或登录已过期，请点击「扫码登录」` }
      }
      if (hasValidCookie(cookies, ['SESSDATA', 'DedeUserID'])) {
        return { status: 'logged_in', detail: `${siteName}登录状态有效` }
      }
      return { status: 'logged_out', detail: `${siteName}未检测到登录凭证，请点击「扫码登录」` }
    }

    case 'wechat-mp': {
      if (url.includes('mp.weixin.qq.com/cgi-bin/') && url.includes('token=')) {
        return { status: 'logged_in', detail: `${siteName}登录状态有效` }
      }
      if (hasVisitedCheckUrl && url.startsWith('https://mp.weixin.qq.com/') && !url.includes('token=')) {
        return { status: 'logged_out', detail: `${siteName}未登录或登录已过期（微信公众号会话时效较短），请重新扫码` }
      }
      if (hasValidCookie(cookies, ['slave_sid', 'slave_user'])) {
        return { status: 'logged_in', detail: `${siteName}已检测到有效登录凭证` }
      }
      return { status: 'logged_out', detail: `${siteName}未检测到登录凭证，请点击「扫码登录」` }
    }

    case 'wechat-channels': {
      if (url.includes('channels.weixin.qq.com') && url.includes('/login')) {
        return { status: 'logged_out', detail: `${siteName}未登录或登录已过期，请点击「扫码登录」` }
      }
      if (url.includes('channels.weixin.qq.com/platform/')) {
        return { status: 'logged_in', detail: `${siteName}登录状态有效` }
      }
      if (hasValidCookie(cookies, ['sessionid', 'wxuin'])) {
        return { status: 'logged_in', detail: `${siteName}已检测到有效登录凭证` }
      }
      return { status: 'logged_out', detail: `${siteName}未检测到登录凭证，请点击「扫码登录」` }
    }

    case 'pdd': {
      if (url.includes('pinduoduo.com') && url.includes('login')) {
        return { status: 'logged_out', detail: `${siteName}未登录或登录已过期，请点击「扫码登录」` }
      }
      if (hasValidCookie(cookies, ['PASS_ID', 'PDDAccessToken', 'pdd_user_id', 'SUB_PASS_ID'])) {
        return { status: 'logged_in', detail: `${siteName}已检测到有效登录凭证` }
      }
      if (hasVisitedCheckUrl && (url.includes('live.pinduoduo.com/creator') || url.includes('mms.pinduoduo.com/home'))) {
        return { status: 'logged_in', detail: `${siteName}登录状态有效` }
      }
      return { status: 'logged_out', detail: `${siteName}未检测到登录凭证，请点击「扫码登录」` }
    }
  }
}

export interface CheckSiteSessionResult {
  ok: boolean
  status: SiteLoginStatus
  detail: string
  currentUrl?: string
  checkedAt: number
}

function cookieUrlsForSite(site: SiteId): string[] {
  const spec = CREATOR_SITE_MAP[site]
  const urls = new Set([spec.checkUrl, spec.loginUrl, spec.publishUrl])
  if (site === 'bilibili') urls.add('https://www.bilibili.com/')
  if (site === 'douyin') urls.add('https://www.douyin.com/')
  if (site === 'kuaishou') urls.add('https://www.kuaishou.com/')
  if (site === 'xiaohongshu') urls.add('https://www.xiaohongshu.com/')
  return [...urls]
}

function formatRelativeTime(tsMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000))
  if (diffSec < 60) return '刚刚'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`
  return `${Math.floor(diffSec / 86400)} 天前`
}

function historyLikePatternsForSite(site: SiteId): string[] {
  switch (site) {
    case 'xiaohongshu':
      return ['%creator.xiaohongshu.com%']
    case 'kuaishou':
      return ['%cp.kuaishou.com%', '%passport.kuaishou.com%']
    case 'douyin':
      return ['%creator.douyin.com%']
    case 'bilibili':
      return ['%member.bilibili.com%', '%passport.bilibili.com%']
    case 'wechat-mp':
      return ['%mp.weixin.qq.com%']
    case 'wechat-channels':
      return ['%channels.weixin.qq.com%']
    case 'pdd':
      return ['%live.pinduoduo.com%', '%mms.pinduoduo.com%']
  }
}

/**
 * Fallback when the native browser is currently running and holds an exclusive lock on
 * Network/Cookies: inspect the readable History SQLite DB for the latest visit to the platform.
 */
function checkNativeProfileViaHistoryDb(
  browser: BrowserId,
  site: SiteId,
  dirName: string,
  userDataDir: string,
): CheckSiteSessionResult {
  const checkedAt = Date.now()
  const siteName = CREATOR_SITE_MAP[site].shortName
  const browserName = BROWSER_SPEC_MAP[browser].shortName
  const historyPath = join(userDataDir, dirName, 'History')

  if (!existsSync(historyPath)) {
    return {
      ok: true,
      status: 'logged_out',
      detail: `${browserName}（${dirName}）中尚未访问过${siteName}，请点击「扫码登录」`,
      checkedAt,
    }
  }

  const tmpHist = join(resolveAppTempRootDir(), `cf-hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.db`)
  try {
    copyFileSync(historyPath, tmpHist)
    const db = new DatabaseSync(tmpHist, { readOnly: true })
    const patterns = historyLikePatternsForSite(site)
    const whereClause = patterns.map(() => 'url LIKE ?').join(' OR ')
    const rows = db
      .prepare(
        `SELECT url, CAST(last_visit_time / 1000000 - 11644473600 AS INTEGER) AS visit_sec
         FROM urls
         WHERE ${whereClause}
         ORDER BY last_visit_time DESC
         LIMIT 5`,
      )
      .all(...patterns) as Array<{ url: string; visit_sec: number }>
    db.close()

    if (rows.length === 0) {
      return {
        ok: true,
        status: 'logged_out',
        detail: `${browserName} 中尚未访问过${siteName}，请点击「扫码登录」`,
        checkedAt: Date.now(),
      }
    }

    const latest = rows[0]
    const latestUrl = latest.url.toLowerCase()
    const when = latest.visit_sec > 0 ? formatRelativeTime(latest.visit_sec * 1000) : ''
    const suffix = when ? `（最近访问：${when}）` : ''

    let isLoggedIn = false
    switch (site) {
      case 'xiaohongshu':
        isLoggedIn =
          latestUrl.includes('creator.xiaohongshu.com') &&
          !latestUrl.includes('/login')
        break
      case 'kuaishou':
        isLoggedIn =
          latestUrl.includes('cp.kuaishou.com') &&
          !latestUrl.includes('/login') &&
          !latestUrl.includes('passport.kuaishou.com')
        break
      case 'douyin':
        isLoggedIn = latestUrl.includes('creator.douyin.com/creator-micro/')
        break
      case 'bilibili':
        isLoggedIn =
          latestUrl.includes('member.bilibili.com/platform/') &&
          !latestUrl.includes('passport.bilibili.com')
        break
      case 'wechat-mp':
        isLoggedIn =
          latestUrl.includes('mp.weixin.qq.com/cgi-bin/') &&
          latestUrl.includes('token=')
        break
      case 'wechat-channels':
        isLoggedIn =
          latestUrl.includes('channels.weixin.qq.com/platform/') &&
          !latestUrl.includes('/login')
        break
      case 'pdd':
        isLoggedIn =
          (latestUrl.includes('live.pinduoduo.com') || latestUrl.includes('mms.pinduoduo.com')) &&
          !latestUrl.includes('login')
        break
    }

    if (isLoggedIn) {
      return {
        ok: true,
        status: 'logged_in',
        detail: `${siteName}已在 ${browserName} 登录并进入创作者后台${suffix}`,
        currentUrl: latest.url,
        checkedAt: Date.now(),
      }
    }

    return {
      ok: true,
      status: 'logged_out',
      detail: `${siteName}最近停留在登录页${suffix}，请点击「扫码登录」`,
      currentUrl: latest.url,
      checkedAt: Date.now(),
    }
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      detail: err instanceof Error ? err.message : String(err),
      checkedAt: Date.now(),
    }
  } finally {
    try {
      unlinkSync(tmpHist)
    } catch {
      /* ignore */
    }
  }
}

/**
 * Inspect a native Chromium profile's Network/Cookies SQLite metadata (host_key, name, expires_utc)
 * without needing to decrypt cookie values or launch an extra browser window.
 * If the browser is currently running and locks Cookies (EBUSY), seamlessly falls back to History.
 */
function checkNativeProfileViaCookieDb(
  browser: BrowserId,
  site: SiteId,
  profileDirectory?: string,
): CheckSiteSessionResult {
  const checkedAt = Date.now()
  const userDataDir = resolveNativeUserDataDir(browser)
  if (!userDataDir) {
    return {
      ok: false,
      status: 'error',
      detail: `未找到「${BROWSER_SPEC_MAP[browser].name}」的用户数据目录`,
      checkedAt,
    }
  }
  const profiles = listNativeBrowserProfiles(browser)
  const dirName = profileDirectory?.trim() || profiles[0]?.directory || 'Default'
  const cookieDbPaths = [
    join(userDataDir, dirName, 'Network', 'Cookies'),
    join(userDataDir, dirName, 'Cookies'),
  ]
  const cookieDbPath = cookieDbPaths.find((p) => existsSync(p))
  if (!cookieDbPath) {
    return checkNativeProfileViaHistoryDb(browser, site, dirName, userDataDir)
  }

  const tmpDb = join(resolveAppTempRootDir(), `cf-cookies-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.db`)
  try {
    copyFileSync(cookieDbPath, tmpDb)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
      // Browser is currently running and holds an exclusive lock on Cookies; fall back to History DB.
      return checkNativeProfileViaHistoryDb(browser, site, dirName, userDataDir)
    }
    return {
      ok: false,
      status: 'error',
      detail: err instanceof Error ? err.message : String(err),
      checkedAt,
    }
  }

  try {
    const db = new DatabaseSync(tmpDb, { readOnly: true })
    const domainHint = siteDomainHint(site)
    const rows = db
      .prepare(
        `SELECT host_key, name,
                CAST(expires_utc / 1000000 - 11644473600 AS INTEGER) AS expires_sec,
                has_expires
         FROM cookies
         WHERE host_key LIKE ?`,
      )
      .all(`%${domainHint}%`) as Array<{
      host_key: string
      name: string
      expires_sec: number
      has_expires: number
    }>
    db.close()

    const cookies: CdpCookie[] = rows.map((r) => ({
      name: r.name,
      value: 'present',
      domain: r.host_key,
      expires: r.has_expires && r.expires_sec > 0 ? r.expires_sec : -1,
    }))
    const judged = classifySiteLogin(site, '', cookies, false)
    return {
      ok: true,
      status: judged.status,
      detail: judged.detail,
      checkedAt: Date.now(),
    }
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      detail: err instanceof Error ? err.message : String(err),
      checkedAt: Date.now(),
    }
  } finally {
    try {
      unlinkSync(tmpDb)
    } catch {
      /* ignore */
    }
  }
}

export async function checkSiteSessionLogin(opts: {
  browser: BrowserId
  site: SiteId
  sessionId: string
  profileMode?: BrowserProfileMode
  profileDirectory?: string
}): Promise<CheckSiteSessionResult> {
  const mode: BrowserProfileMode = opts.profileMode === 'isolated' ? 'isolated' : 'native'
  if (mode === 'native') {
    return checkNativeProfileViaCookieDb(opts.browser, opts.site, opts.profileDirectory)
  }

  const checkedAt = Date.now()
  const siteSpec = CREATOR_SITE_MAP[opts.site]
  const profileDir = resolveSessionProfileDir(opts.browser, opts.site, opts.sessionId)
  const key = sessionKey(opts.browser, opts.site, opts.sessionId)

  // 1. If the user currently has this isolated session's browser window open via CreateFlow, inspect it directly via CDP.
  const active = activeSessionPorts.get(key)
  if (active) {
    const targets = await fetchCdpTargets(active.port)
    if (targets && targets.length > 0) {
      const hint = siteDomainHint(opts.site)
      const pageTargets = targets.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      const siteTab = pageTargets.find((t) => t.url.toLowerCase().includes(hint))
      const chosen = siteTab ?? pageTargets[0]
      if (chosen?.webSocketDebuggerUrl) {
        let client: SimpleCdpClient | null = null
        try {
          client = await SimpleCdpClient.connect(chosen.webSocketDebuggerUrl)
          const cookieRes = await client.send('Network.getCookies', {
            urls: cookieUrlsForSite(opts.site),
          })
          const cookies = (Array.isArray(cookieRes.cookies) ? cookieRes.cookies : []) as CdpCookie[]
          const judged = classifySiteLogin(opts.site, chosen.url, cookies, Boolean(siteTab))
          return {
            ok: true,
            status: judged.status,
            detail: judged.detail,
            currentUrl: chosen.url,
            checkedAt: Date.now(),
          }
        } catch {
          /* fall through to headless check or error */
        } finally {
          client?.close()
        }
      }
    } else {
      activeSessionPorts.delete(key)
    }
  }

  // 2. Fast-path: if profile folder has never been created or has no Cookies DB yet, it is definitely not logged in.
  const hasProfileData =
    existsSync(join(profileDir, 'Default', 'Network', 'Cookies')) ||
    existsSync(join(profileDir, 'Default', 'Cookies'))
  if (!hasProfileData) {
    return {
      ok: true,
      status: 'logged_out',
      detail: '尚未登录过该会话，请先点击「扫码登录」',
      checkedAt,
    }
  }

  // 3. Isolated browser window is closed: launch a short-lived headless check against the same isolated profile.
  const executablePath = resolveBrowserExecutable(opts.browser)
  const browserSpec = BROWSER_SPEC_MAP[opts.browser]
  if (!executablePath) {
    return {
      ok: false,
      status: 'error',
      detail: `未在本机检测到「${browserSpec.name}」`,
      checkedAt,
    }
  }

  const port = await findFreePort()
  let child: ChildProcess | null = null
  let client: SimpleCdpClient | null = null

  try {
    child = spawn(
      executablePath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--mute-audio',
        `--user-data-dir=${profileDir}`,
        `--remote-debugging-port=${port}`,
        siteSpec.checkUrl,
      ],
      {
        stdio: 'ignore',
        windowsHide: true,
      },
    )

    let target: CdpTarget | undefined
    const waitDeadline = Date.now() + 7000
    while (Date.now() < waitDeadline) {
      if (child.exitCode !== null) {
        return {
          ok: false,
          status: 'error',
          detail: '检测到该账号浏览器窗口正在运行，请先关闭它或通过本软件打开后再检查',
          checkedAt: Date.now(),
        }
      }
      const list = await fetchCdpTargets(port)
      target = list?.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (target) break
      await sleep(250)
    }

    if (!target?.webSocketDebuggerUrl) {
      return {
        ok: false,
        status: 'error',
        detail: '无法连接到无头浏览器检测页面（可能该会话窗口已被外部打开占用）',
        checkedAt: Date.now(),
      }
    }

    client = await SimpleCdpClient.connect(target.webSocketDebuggerUrl)

    let finalUrl = target.url
    const loadDeadline = Date.now() + 9000
    let readyCount = 0
    while (Date.now() < loadDeadline) {
      await sleep(450)
      try {
        const evalRes = await client.send('Runtime.evaluate', {
          expression: 'JSON.stringify({ href: location.href, ready: document.readyState })',
          returnByValue: true,
        })
        const val = (evalRes.result as { value?: string } | undefined)?.value
        if (val) {
          const parsed = JSON.parse(val) as { href?: string; ready?: string }
          if (parsed.href) finalUrl = parsed.href
          if (parsed.ready === 'complete' && !finalUrl.startsWith('about:')) {
            readyCount++
            if (readyCount >= 3) break
          }
        }
      } catch {
        /* page may be mid-navigation */
      }
    }

    const cookieRes = await client.send('Network.getCookies', {
      urls: cookieUrlsForSite(opts.site),
    })
    const cookies = (Array.isArray(cookieRes.cookies) ? cookieRes.cookies : []) as CdpCookie[]
    const judged = classifySiteLogin(opts.site, finalUrl, cookies, true)

    return {
      ok: true,
      status: judged.status,
      detail: judged.detail,
      currentUrl: finalUrl,
      checkedAt: Date.now(),
    }
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      detail: err instanceof Error ? err.message : String(err),
      checkedAt: Date.now(),
    }
  } finally {
    client?.close()
    if (child && child.exitCode === null) {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
    }
  }
}
