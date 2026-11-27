export type PreviewWorkNodeKind =
  | 'preview-work-kuaishou'
  | 'preview-work-xiaohongshu'
  | 'preview-work-douyin'
  | 'preview-work-bilibili'
  | 'preview-work-wechat-mp'
  | 'preview-work-wechat-channels'
  | 'preview-work-pdd'

export type PreviewWorkLayout =
  | 'vertical-video'
  | 'wechat-channels'
  | 'xhs-note'
  | 'bilibili-video'
  | 'wechat-article'
  | 'pdd-video'

export interface PreviewWorkPlatformSpec {
  kind: PreviewWorkNodeKind
  title: string
  platformName: string
  shortLabel: string
  accent: string
  layout: PreviewWorkLayout
  titleMaxLen?: number
  defaultAuthor: string
}

export const PREVIEW_WORK_PLATFORMS: PreviewWorkPlatformSpec[] = [
  {
    kind: 'preview-work-kuaishou',
    title: '快手作品预览',
    platformName: '快手',
    shortLabel: '快手',
    accent: '#ff6600',
    layout: 'vertical-video',
    defaultAuthor: '快手创作者',
  },
  {
    kind: 'preview-work-xiaohongshu',
    title: '小红书作品预览',
    platformName: '小红书',
    shortLabel: '小红书',
    accent: '#ff2442',
    layout: 'xhs-note',
    titleMaxLen: 20,
    defaultAuthor: '小红书博主',
  },
  {
    kind: 'preview-work-douyin',
    title: '抖音作品预览',
    platformName: '抖音',
    shortLabel: '抖音',
    accent: '#fe2c55',
    layout: 'vertical-video',
    defaultAuthor: '抖音创作者',
  },
  {
    kind: 'preview-work-bilibili',
    title: 'B站作品预览',
    platformName: '哔哩哔哩',
    shortLabel: 'B站',
    accent: '#00a1d6',
    layout: 'bilibili-video',
    titleMaxLen: 80,
    defaultAuthor: 'UP主',
  },
  {
    kind: 'preview-work-wechat-mp',
    title: '微信公众号预览',
    platformName: '微信公众号',
    shortLabel: '公众号',
    accent: '#07c160',
    layout: 'wechat-article',
    titleMaxLen: 64,
    defaultAuthor: '公众号作者',
  },
  {
    kind: 'preview-work-wechat-channels',
    title: '微信视频号预览',
    platformName: '微信视频号',
    shortLabel: '视频号',
    accent: '#fa9d3b',
    layout: 'wechat-channels',
    defaultAuthor: '视频号创作者',
  },
  {
    kind: 'preview-work-pdd',
    title: '多多视频预览',
    platformName: '多多视频',
    shortLabel: '多多视频',
    accent: '#e02e24',
    layout: 'pdd-video',
    defaultAuthor: '多多达人',
  },
]

export const PREVIEW_WORK_PLATFORM_MAP: Record<PreviewWorkNodeKind, PreviewWorkPlatformSpec> =
  Object.fromEntries(
    PREVIEW_WORK_PLATFORMS.map((spec) => [spec.kind, spec]),
  ) as Record<PreviewWorkNodeKind, PreviewWorkPlatformSpec>

export function isPreviewWorkNodeKind(kind: string): kind is PreviewWorkNodeKind {
  return kind in PREVIEW_WORK_PLATFORM_MAP
}
