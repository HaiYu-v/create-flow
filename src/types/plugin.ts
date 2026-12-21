import type { NodeCategory, PortDef, WidgetDef, WidgetValue } from './graph'

export type PluginRunnerType = 'passthrough' | 'node' | 'python' | 'http'

export interface PluginNodeUiView {
  /** 'modal': 节点内显示按钮，点击全屏/大弹窗打开；'inline': 节点内直接嵌 iframe 预览 */
  mode: 'modal' | 'inline'
  buttonLabel?: string
  /** 追加在 ui.entry 后的 hash 或 query 路由，例如 '#/workbench/infographic' */
  route?: string
  height?: number
  width?: number
  /** 为 true 时按 1:1 原生视口渲染 iframe（不做 1440px 虚拟缩放），适合常规表单/列表类插件组件 */
  nativeViewport?: boolean
  /** 为 true 时移除宿主机节点内容区的左右内边距，使插件列表可贴边铺满 */
  flushContent?: boolean
}

export interface PluginNodeManifest {
  key: string
  title: string
  description?: string
  category: NodeCategory
  width?: number
  inputs: PortDef[]
  outputs: PortDef[]
  widgets: WidgetDef[]
  runner?: PluginRunnerType
  /** node / python 为相对插件目录的脚本路径；http 为接口 URL */
  entry?: string
  uiView?: PluginNodeUiView
}

export interface PluginSidebarMenuManifest {
  key: string
  title: string
  /** 可选图标名（如 'folder' | 'tags' | 'boxes' | 'book' | 'database' | 'sparkles'） */
  icon?: string
  /** 追加在 ui.entry 后的 hash 或 query 路由，例如 '#/workbench/library' */
  route?: string
}

export interface PluginProxyAutostartManifest {
  /** 可执行文件路径（相对插件目录或绝对路径） */
  command: string
  /** 启动参数 */
  args?: string[]
  /** 环境变量（值支持 %APPDATA%、${APPDATA} 展开） */
  env?: Record<string, string>
  /** 等待服务就绪的超时时间（毫秒），默认 15000 */
  readyTimeoutMs?: number
}

export interface PluginProxyManifest {
  /** 本机运行时信息 JSON 文件路径（支持 %APPDATA%、${APPDATA} 或绝对路径，读取 port/token） */
  runtimeFile?: string
  /** 固定目标 HTTP 地址（无 runtimeFile 时使用） */
  baseUrl?: string
  /** 自动注入的鉴权请求头名，如 'X-Material-Token' */
  tokenHeader?: string
  /** 自动注入的鉴权 query 参数名，如 'token' */
  tokenQuery?: string
  /** 后端未启动时自动在后台静默拉起 */
  autostart?: PluginProxyAutostartManifest
}

export interface PluginManifest {
  id: string
  name: string
  version: string
  description?: string
  author?: string
  ui?: {
    /** 相对插件目录的入口 HTML，例如 'ui/index.html' */
    entry: string
  }
  /** 声明式左侧导航菜单入口 */
  sidebarMenus?: PluginSidebarMenuManifest[]
  /** 可选的同源反向代理配置 */
  proxy?: PluginProxyManifest
  configSchema?: WidgetDef[]
  nodes: PluginNodeManifest[]
}

export interface InstalledPluginRecord {
  id: string
  manifest: PluginManifest
  enabled: boolean
  sourceType: 'directory' | 'zip' | 'builtin-dir'
  sourcePath: string
  installDir: string
  config: Record<string, WidgetValue>
  installedAt: string
  /** 后端托管的前端入口 URL（相对路径，如 /api/plugins/<id>/ui/index.html） */
  uiEntryUrl?: string
  error?: string
}

export function makePluginNodeKind(pluginId: string, nodeKey: string): `plugin:${string}` {
  return `plugin:${pluginId}:${nodeKey}`
}

export function parsePluginNodeKind(kind: string): { pluginId: string; nodeKey: string } | null {
  if (!kind.startsWith('plugin:')) return null
  const rest = kind.slice('plugin:'.length)
  const sep = rest.indexOf(':')
  if (sep <= 0 || sep >= rest.length - 1) return null
  return {
    pluginId: rest.slice(0, sep),
    nodeKey: rest.slice(sep + 1),
  }
}
