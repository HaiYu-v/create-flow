import type { PublishNodeKind } from './publishPlatforms'

export type BrowserId = 'chrome' | 'edge' | 'ego'

export type SiteId =
  | 'xiaohongshu'
  | 'kuaishou'
  | 'douyin'
  | 'bilibili'
  | 'wechat-mp'
  | 'wechat-channels'
  | 'pdd'

export type SiteLoginStatus = 'unknown' | 'logged_in' | 'logged_out' | 'error'

export type BrowserProfileMode = 'native' | 'isolated'

export interface BrowserProfileInfo {
  directory: string
  name: string
}

export interface BrowserSpec {
  id: BrowserId
  name: string
  shortName: string
}

export interface CreatorSiteSpec {
  id: SiteId
  name: string
  shortName: string
  accent: string
  loginUrl: string
  checkUrl: string
  publishUrl: string
  publishKind: PublishNodeKind
}

export interface SiteSessionConfig {
  id: string
  browser: BrowserId
  site: SiteId
  /** Account / session label, e.g. "主号", "历史号" */
  name: string
  note?: string
  /** 'native' = use real local browser profile (default, syncs logins); 'isolated' = separate user-data-dir */
  profileMode?: BrowserProfileMode
  /** Real browser profile folder name (e.g. 'Default', 'Profile 1') when profileMode === 'native' */
  profileDirectory?: string
  createdAt: number
  lastLoginAt?: number
  loginStatus?: SiteLoginStatus
  loginDetail?: string
  lastCheckedAt?: number
}

export const BROWSER_SPECS: BrowserSpec[] = [
  { id: 'chrome', name: '谷歌浏览器 (Chrome)', shortName: '谷歌' },
  { id: 'edge', name: 'Edge 浏览器', shortName: 'Edge' },
  { id: 'ego', name: 'Ego 浏览器', shortName: 'Ego' },
]

export const BROWSER_SPEC_MAP: Record<BrowserId, BrowserSpec> = Object.fromEntries(
  BROWSER_SPECS.map((spec) => [spec.id, spec]),
) as Record<BrowserId, BrowserSpec>

export const CREATOR_SITES: CreatorSiteSpec[] = [
  {
    id: 'xiaohongshu',
    name: '小红书创作者平台',
    shortName: '小红书',
    accent: '#ff2442',
    loginUrl: 'https://creator.xiaohongshu.com/login',
    checkUrl: 'https://creator.xiaohongshu.com/new/home',
    publishUrl: 'https://creator.xiaohongshu.com/publish/publish',
    publishKind: 'publish-xiaohongshu',
  },
  {
    id: 'kuaishou',
    name: '快手创作者平台',
    shortName: '快手',
    accent: '#ff6600',
    loginUrl: 'https://cp.kuaishou.com/profile',
    checkUrl: 'https://cp.kuaishou.com/article/publish/video',
    publishUrl: 'https://cp.kuaishou.com/article/publish/video',
    publishKind: 'publish-kuaishou',
  },
  {
    id: 'douyin',
    name: '抖音创作者平台',
    shortName: '抖音',
    accent: '#fe2c55',
    loginUrl: 'https://creator.douyin.com/',
    checkUrl: 'https://creator.douyin.com/creator-micro/home',
    publishUrl: 'https://creator.douyin.com/creator-micro/content/upload',
    publishKind: 'publish-douyin',
  },
  {
    id: 'bilibili',
    name: 'B站创作者平台',
    shortName: 'B站',
    accent: '#00a1d6',
    loginUrl: 'https://member.bilibili.com/platform/home',
    checkUrl: 'https://member.bilibili.com/platform/home',
    publishUrl: 'https://member.bilibili.com/platform/upload/video/frame',
    publishKind: 'publish-bilibili',
  },
  {
    id: 'wechat-mp',
    name: '微信公众号创作者平台',
    shortName: '微信公众号',
    accent: '#07c160',
    loginUrl: 'https://mp.weixin.qq.com/',
    checkUrl: 'https://mp.weixin.qq.com/',
    publishUrl: 'https://mp.weixin.qq.com/',
    publishKind: 'publish-wechat-mp',
  },
  {
    id: 'wechat-channels',
    name: '微信视频号创作者平台',
    shortName: '微信视频号',
    accent: '#fa9d3b',
    loginUrl: 'https://channels.weixin.qq.com/login.html',
    checkUrl: 'https://channels.weixin.qq.com/platform/post/list',
    publishUrl: 'https://channels.weixin.qq.com/platform/post/create',
    publishKind: 'publish-wechat-channels',
  },
  {
    id: 'pdd',
    name: '多多视频创作者平台（拼多多）',
    shortName: '多多视频',
    accent: '#e02e24',
    loginUrl: 'https://live.pinduoduo.com/',
    checkUrl: 'https://live.pinduoduo.com/',
    publishUrl: 'https://live.pinduoduo.com/',
    publishKind: 'publish-pdd',
  },
]

export const CREATOR_SITE_MAP: Record<SiteId, CreatorSiteSpec> = Object.fromEntries(
  CREATOR_SITES.map((spec) => [spec.id, spec]),
) as Record<SiteId, CreatorSiteSpec>

export function siteIdForPublishKind(kind: string): SiteId | null {
  const found = CREATOR_SITES.find((s) => s.publishKind === kind)
  return found ? found.id : null
}

export function isBrowserId(val: unknown): val is BrowserId {
  return val === 'chrome' || val === 'edge' || val === 'ego'
}

export function isSiteId(val: unknown): val is SiteId {
  return (
    val === 'xiaohongshu' ||
    val === 'kuaishou' ||
    val === 'douyin' ||
    val === 'bilibili' ||
    val === 'wechat-mp' ||
    val === 'wechat-channels' ||
    val === 'pdd'
  )
}
