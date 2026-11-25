export type PublishNodeKind =
  | 'publish-kuaishou'
  | 'publish-xiaohongshu'
  | 'publish-douyin'
  | 'publish-bilibili'
  | 'publish-wechat-mp'
  | 'publish-wechat-channels'
  | 'publish-pdd'

export type PublishMode = 'draft' | 'publish' | 'schedule'

export interface PublishPlatformSpec {
  kind: PublishNodeKind
  title: string
  platformName: string
  shortLabel: string
  accent: string
  uploadUrl: string
  sop: string
}

export const PUBLISH_PLATFORMS: PublishPlatformSpec[] = [
  {
    kind: 'publish-kuaishou',
    title: '快手发布',
    platformName: '快手创作者服务平台',
    shortLabel: '快手',
    accent: '#ff6600',
    uploadUrl: 'https://cp.kuaishou.com/article/publish/video',
    sop: '打开快手创作者服务平台发布页 → 点击上传视频/图文 → 在系统文件框粘贴本地绝对路径上传 → 填写作品描述与 #话题（输入后回车选中）→ 若提供封面则上传自定义封面。',
  },
  {
    kind: 'publish-xiaohongshu',
    title: '小红书发布',
    platformName: '小红书创作服务平台',
    shortLabel: '小红书',
    accent: '#ff2442',
    uploadUrl: 'https://creator.xiaohongshu.com/publish/publish',
    sop: '打开小红书创作服务平台 → 根据素材类型选择“上传视频”或“上传图文” → 粘贴本地绝对路径上传 → 填写标题（≤20字）与正文，逐个输入 #话题 并点击下拉高亮 → 若提供封面则设置封面。',
  },
  {
    kind: 'publish-douyin',
    title: '抖音发布',
    platformName: '抖音创作者中心',
    shortLabel: '抖音',
    accent: '#fe2c55',
    uploadUrl: 'https://creator.douyin.com/creator-micro/content/upload',
    sop: '打开抖音创作者中心上传页 → 根据素材类型选择发布视频或图文 → 粘贴本地绝对路径上传并等待转码完成 → 填写标题、作品简介及 #话题（空格或回车确认）→ 若提供封面则设置自定义封面。',
  },
  {
    kind: 'publish-bilibili',
    title: 'B站发布',
    platformName: '哔哩哔哩创作中心',
    shortLabel: 'B站',
    accent: '#00a1d6',
    uploadUrl: 'https://member.bilibili.com/platform/upload/video/frame',
    sop: '打开 B 站创作中心投稿页 → 点击上传视频并粘贴本地绝对路径 → 勾选自制/转载并选择合适分区 → 填写标题、标签（回车生成标签芯片）与简介 → 若提供封面则上传自定义封面。',
  },
  {
    kind: 'publish-wechat-mp',
    title: '微信公众号发布',
    platformName: '微信公众平台',
    shortLabel: '公众号',
    accent: '#07c160',
    uploadUrl: 'https://mp.weixin.qq.com/',
    sop: '打开微信公众平台 → 进入“内容管理 / 新的创作”（写新图文或发视频/小绿书）→ 填写标题与正文内容 → 若提供媒体或封面图，通过本地上传选择对应绝对路径插入正文与封面。',
  },
  {
    kind: 'publish-wechat-channels',
    title: '微信视频号发布',
    platformName: '微信视频号助手',
    shortLabel: '视频号',
    accent: '#fa9d3b',
    uploadUrl: 'https://channels.weixin.qq.com/platform/post/create',
    sop: '打开微信视频号助手「发表动态」页 → 点击上传视频/图文并在系统文件框粘贴本地绝对路径上传 → 填写视频描述与 #话题、短标题 → 若提供封面则点击更换封面上传本地封面图 → 按需勾选原创声明或定时发表。',
  },
  {
    kind: 'publish-pdd',
    title: '多多视频发布',
    platformName: '多多视频创作者平台（拼多多）',
    shortLabel: '多多视频',
    accent: '#e02e24',
    uploadUrl: 'https://live.pinduoduo.com/',
    sop: '打开多多视频创作者平台（live.pinduoduo.com）→ 进入视频管理 / 发布视频入口 → 通过系统文件框粘贴本地绝对路径上传视频素材 → 填写视频标题、描述、标签及封面（如有），按需关联商品。',
  },
]

export const PUBLISH_PLATFORM_MAP: Record<PublishNodeKind, PublishPlatformSpec> = Object.fromEntries(
  PUBLISH_PLATFORMS.map((spec) => [spec.kind, spec]),
) as Record<PublishNodeKind, PublishPlatformSpec>

export function isPublishNodeKind(kind: string): kind is PublishNodeKind {
  return kind in PUBLISH_PLATFORM_MAP
}
