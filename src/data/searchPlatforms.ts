import type { SiteId } from './siteSessions'

export type SearchNodeKind =
  | 'search-kuaishou'
  | 'search-xiaohongshu'
  | 'search-douyin'
  | 'search-bilibili'
  | 'search-wechat-mp'
  | 'search-wechat-channels'
  | 'search-pdd'

export interface SearchFilterOption {
  value: string
  label: string
}

export interface SearchFilterDef {
  key: string
  label: string
  default: string
  options: SearchFilterOption[]
}

export interface SearchPlatformSpec {
  kind: SearchNodeKind
  siteId: SiteId
  title: string
  platformName: string
  shortLabel: string
  accent: string
  searchUrl: string
  sop: string
  filters: SearchFilterDef[]
}

export const SEARCH_PLATFORMS: SearchPlatformSpec[] = [
  {
    kind: 'search-kuaishou',
    siteId: 'kuaishou',
    title: '快手搜索',
    platformName: '快手网页版',
    shortLabel: '快手',
    accent: '#ff6600',
    searchUrl: 'https://www.kuaishou.com/search/video',
    sop: '打开快手搜索页 → 输入搜索词回车 → 点击「筛选」并依次选中指定的排序方式、发布时间、视频时长 → 浏览并提取前 N 条作品的标题、作者、点赞数、发布时间、时长与链接。',
    filters: [
      {
        key: 'sort',
        label: '排序方式',
        default: 'comprehensive',
        options: [
          { value: 'comprehensive', label: '综合排序' },
          { value: 'latest', label: '最新发布' },
          { value: 'most_liked', label: '最多点赞' },
        ],
      },
      {
        key: 'publishTime',
        label: '发布时间',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'day', label: '一天内' },
          { value: 'week', label: '一周内' },
          { value: 'month', label: '一月内' },
        ],
      },
      {
        key: 'duration',
        label: '视频时长',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'lt1', label: '1分钟以下' },
          { value: '1to5', label: '1~5分钟' },
          { value: 'gt5', label: '5分钟以上' },
        ],
      },
    ],
  },
  {
    kind: 'search-xiaohongshu',
    siteId: 'xiaohongshu',
    title: '小红书搜索',
    platformName: '小红书网页版',
    shortLabel: '小红书',
    accent: '#ff2442',
    searchUrl: 'https://www.xiaohongshu.com/search_result',
    sop: '打开小红书搜索页 → 输入搜索词回车 → 点击「筛选」并依次设置排序依据、笔记类型、发布时间、搜索范围与位置距离 → 直接从搜索结果列表页一次性读取前 N 条笔记卡片（标题、作者、点赞数、链接等可见字段，无需逐条点进详情页）。',
    filters: [
      {
        key: 'sort',
        label: '排序依据',
        default: 'comprehensive',
        options: [
          { value: 'comprehensive', label: '综合' },
          { value: 'latest', label: '最新' },
          { value: 'most_liked', label: '最多点赞' },
          { value: 'most_commented', label: '最多评论' },
          { value: 'most_collected', label: '最多收藏' },
        ],
      },
      {
        key: 'noteType',
        label: '笔记类型',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'video', label: '视频' },
          { value: 'image', label: '图文' },
        ],
      },
      {
        key: 'publishTime',
        label: '发布时间',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'day', label: '一天内' },
          { value: 'week', label: '一周内' },
          { value: 'half_year', label: '半年内' },
        ],
      },
      {
        key: 'searchScope',
        label: '搜索范围',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'seen', label: '已看过' },
          { value: 'unseen', label: '未看过' },
          { value: 'following', label: '已关注' },
        ],
      },
      {
        key: 'location',
        label: '位置距离',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'same_city', label: '同城' },
          { value: 'nearby', label: '附近' },
        ],
      },
    ],
  },
  {
    kind: 'search-douyin',
    siteId: 'douyin',
    title: '抖音搜索',
    platformName: '抖音网页版',
    shortLabel: '抖音',
    accent: '#fe2c55',
    searchUrl: 'https://www.douyin.com/search/',
    sop: '打开抖音网页版搜索页 → 输入搜索词回车 → 切换到指定内容类型（综合/视频/图文）并展开「筛选」选择排序依据、发布时间、视频时长 → 提取前 N 条作品的标题、作者、点赞数、发布时间、时长与链接。',
    filters: [
      {
        key: 'sort',
        label: '排序依据',
        default: 'comprehensive',
        options: [
          { value: 'comprehensive', label: '综合排序' },
          { value: 'latest', label: '最新发布' },
          { value: 'most_liked', label: '最多点赞' },
        ],
      },
      {
        key: 'publishTime',
        label: '发布时间',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'day', label: '一天内' },
          { value: 'week', label: '一周内' },
          { value: 'half_year', label: '半年内' },
        ],
      },
      {
        key: 'duration',
        label: '视频时长',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'lt1', label: '1分钟以下' },
          { value: '1to5', label: '1~5分钟' },
          { value: 'gt5', label: '5分钟以上' },
        ],
      },
      {
        key: 'contentType',
        label: '内容类型',
        default: 'all',
        options: [
          { value: 'all', label: '综合' },
          { value: 'video', label: '视频' },
          { value: 'image', label: '图文' },
        ],
      },
    ],
  },
  {
    kind: 'search-bilibili',
    siteId: 'bilibili',
    title: 'B站搜索',
    platformName: '哔哩哔哩搜索',
    shortLabel: 'B站',
    accent: '#00a1d6',
    searchUrl: 'https://search.bilibili.com/video',
    sop: '打开 B 站视频搜索页 → 输入搜索词回车 → 点击「更多筛选」并选中指定的排序方式、视频时长、发布时间 → 提取前 N 条视频的标题、UP主、播放量、弹幕数、时长、发布时间与 BV 链接。',
    filters: [
      {
        key: 'sort',
        label: '排序方式',
        default: 'comprehensive',
        options: [
          { value: 'comprehensive', label: '综合排序' },
          { value: 'most_played', label: '最多播放' },
          { value: 'latest', label: '最新发布' },
          { value: 'most_danmaku', label: '最多弹幕' },
          { value: 'most_collected', label: '最多收藏' },
        ],
      },
      {
        key: 'duration',
        label: '视频时长',
        default: 'all',
        options: [
          { value: 'all', label: '全部时长' },
          { value: 'lt10', label: '10分钟以下' },
          { value: '10to30', label: '10~30分钟' },
          { value: '30to60', label: '30~60分钟' },
          { value: 'gt60', label: '60分钟以上' },
        ],
      },
      {
        key: 'publishTime',
        label: '发布时间',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'day', label: '最近一天' },
          { value: 'week', label: '最近一周' },
          { value: 'half_year', label: '最近半年' },
        ],
      },
    ],
  },
  {
    kind: 'search-wechat-mp',
    siteId: 'wechat-mp',
    title: '微信公众号搜索',
    platformName: '微信搜一搜 / 搜狗微信',
    shortLabel: '公众号',
    accent: '#07c160',
    searchUrl: 'https://weixin.sogou.com/weixin?type=2',
    sop: '打开搜狗微信或微信搜一搜公众号文章检索页 → 输入搜索词 → 按指定的排序方式、发布时间、内容类型筛选 → 提取前 N 篇文章的标题、公众号名称、发布时间、摘要与链接。',
    filters: [
      {
        key: 'sort',
        label: '排序方式',
        default: 'comprehensive',
        options: [
          { value: 'comprehensive', label: '综合相关' },
          { value: 'latest', label: '最新发布' },
          { value: 'hot', label: '最热' },
        ],
      },
      {
        key: 'publishTime',
        label: '发布时间',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'day', label: '一天内' },
          { value: 'week', label: '一周内' },
          { value: 'month', label: '一月内' },
          { value: 'year', label: '一年内' },
        ],
      },
      {
        key: 'contentType',
        label: '文章类型',
        default: 'all',
        options: [
          { value: 'all', label: '全部文章' },
          { value: 'original', label: '原创文章' },
          { value: 'video', label: '含视频' },
        ],
      },
    ],
  },
  {
    kind: 'search-wechat-channels',
    siteId: 'wechat-channels',
    title: '微信视频号搜索',
    platformName: '微信视频号',
    shortLabel: '视频号',
    accent: '#fa9d3b',
    searchUrl: 'https://channels.weixin.qq.com/',
    sop: '通过微信 PC 端视频号或视频号助手检索入口输入搜索词 → 按指定的排序方式、发布时间、视频时长筛选 → 提取前 N 条视频的标题/描述、视频号名称、点赞/转发/收藏数、时长与发布时间。',
    filters: [
      {
        key: 'sort',
        label: '排序方式',
        default: 'comprehensive',
        options: [
          { value: 'comprehensive', label: '综合排序' },
          { value: 'hot', label: '最热' },
          { value: 'latest', label: '最新' },
        ],
      },
      {
        key: 'publishTime',
        label: '发布时间',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'day', label: '一天内' },
          { value: 'week', label: '一周内' },
          { value: 'month', label: '一月内' },
        ],
      },
      {
        key: 'duration',
        label: '视频时长',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'lt1', label: '1分钟以下' },
          { value: '1to5', label: '1~5分钟' },
          { value: '5to15', label: '5~15分钟' },
          { value: 'gt15', label: '15分钟以上' },
        ],
      },
    ],
  },
  {
    kind: 'search-pdd',
    siteId: 'pdd',
    title: '多多视频搜索',
    platformName: '多多视频（拼多多）',
    shortLabel: '多多视频',
    accent: '#e02e24',
    searchUrl: 'https://live.pinduoduo.com/',
    sop: '打开多多视频相关检索入口 → 输入搜索词 → 按指定的排序方式、发布时间、视频时长筛选 → 提取前 N 条作品的标题、创作者、点赞/互动数据、时长及带货商品信息（如有）。',
    filters: [
      {
        key: 'sort',
        label: '排序方式',
        default: 'comprehensive',
        options: [
          { value: 'comprehensive', label: '综合排序' },
          { value: 'hot', label: '最热' },
          { value: 'latest', label: '最新' },
        ],
      },
      {
        key: 'publishTime',
        label: '发布时间',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'day', label: '一天内' },
          { value: 'week', label: '一周内' },
          { value: 'month', label: '一月内' },
        ],
      },
      {
        key: 'duration',
        label: '视频时长',
        default: 'all',
        options: [
          { value: 'all', label: '不限' },
          { value: 'lt1', label: '1分钟以下' },
          { value: '1to5', label: '1~5分钟' },
          { value: 'gt5', label: '5分钟以上' },
        ],
      },
    ],
  },
]

export const SEARCH_PLATFORM_MAP: Record<SearchNodeKind, SearchPlatformSpec> = Object.fromEntries(
  SEARCH_PLATFORMS.map((spec) => [spec.kind, spec]),
) as Record<SearchNodeKind, SearchPlatformSpec>

export function isSearchNodeKind(kind: string): kind is SearchNodeKind {
  return kind in SEARCH_PLATFORM_MAP
}

/**
 * Build a direct search URL with keyword (and native URL query params where supported)
 * so the agent lands straight on the results page without wasting turns typing into a search box.
 */
export function buildDirectSearchUrl(
  kind: SearchNodeKind,
  keyword: string,
  filters: Record<string, string>,
): string {
  const kw = encodeURIComponent(keyword.trim())
  switch (kind) {
    case 'search-xiaohongshu':
      return `https://www.xiaohongshu.com/search_result?keyword=${kw}&source=web_search_result_notes`
    case 'search-douyin':
      return `https://www.douyin.com/search/${kw}?type=general`
    case 'search-kuaishou':
      return `https://www.kuaishou.com/search/video?searchKey=${kw}`
    case 'search-bilibili': {
      const params = new URLSearchParams({ keyword: keyword.trim() })
      const orderMap: Record<string, string> = {
        most_played: 'click',
        latest: 'pubdate',
        most_danmaku: 'dm',
        most_collected: 'stow',
      }
      const durMap: Record<string, string> = {
        lt10: '1',
        '10to30': '2',
        '30to60': '3',
        gt60: '4',
      }
      if (filters.sort && orderMap[filters.sort]) params.set('order', orderMap[filters.sort])
      if (filters.duration && durMap[filters.duration]) params.set('duration', durMap[filters.duration])
      return `https://search.bilibili.com/video?${params.toString()}`
    }
    case 'search-wechat-mp':
      return `https://weixin.sogou.com/weixin?type=2&query=${kw}`
    case 'search-wechat-channels':
      return 'https://channels.weixin.qq.com/'
    case 'search-pdd':
      return 'https://live.pinduoduo.com/'
  }
}
