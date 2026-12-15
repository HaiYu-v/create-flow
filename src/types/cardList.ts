export type CardListKind = 'web' | '3d'
export type CardBoardPosition = 'top' | 'bottom'
export type CardSlotMode = 'text' | 'html'
export type CardSlotAccent = 'dark' | 'emerald'

export interface CardSlotConfig {
  mode: CardSlotMode
  text?: string
  accent?: CardSlotAccent
  size?: 'md' | 'sm'
  html?: string
}

export interface CardChapterItem {
  id: string
  /** 顶部快捷导航短标签，例如 "01 核心原理" */
  shortLabel: string
  /** 章节标题 */
  title: string
  /** 与上一章之间的网格间距（默认 4） */
  gapGrids?: number
  /** 上盒子每行列数（不填则自动按卡片数自适应） */
  topColumns?: number
  /** 下盒子每行列数（不填则自动按卡片数自适应） */
  bottomColumns?: number
}

export interface CardListItem {
  id: string
  /** 所属章节 ID */
  chapterId: string
  /** 放入该章节的上盒子还是下盒子 */
  position: CardBoardPosition
  /** 'web': Motion Canvas 2D 代码动效；'3d': Three.js 3D 场景代码 */
  kind: CardListKind
  /** 卡片内部标识名（仅用于列表与时间轴识别，工作台无上区不展示） */
  title: string
  /** 下区结论/说明（卡片下方 30px 文字区） */
  conclusion?: string
  /** @deprecated 卡片已移除上区，保留仅用于兼容旧数据 */
  topSlot?: CardSlotConfig
  /** 下区详细配置（文本配色 或 自定义 HTML） */
  bottomSlot?: CardSlotConfig
  /** 网页卡：Motion Canvas 2D 源码 */
  motionCanvasCode?: string
  /** 网页卡：动效时长（秒），默认 4 */
  durationSec?: number
  /** 网页卡：深色外壳 */
  darkFrame?: boolean
  /** 网页卡：已打包的循环播放 HTML URL */
  htmlUrl?: string
  /** 3D 卡：Three.js 场景脚本（自动注入 THREE, scene, camera, width, height） */
  threeCode?: string
  /** 旧版兼容字段：纯 CSS 3D HTML 片段 */
  css3dHtml?: string
  /** 旧版兼容字段：纯 CSS 3D 样式 */
  css3dCss?: string
  /** 锁定后 AI 不会覆盖该卡 */
  locked?: boolean
}

export interface CardListWorkspaceData {
  name: string
  chapters: CardChapterItem[]
  cards: CardListItem[]
}
