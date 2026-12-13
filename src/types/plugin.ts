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
