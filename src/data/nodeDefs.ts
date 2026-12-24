import { markRaw, reactive } from 'vue'
import { Puzzle } from '@lucide/vue'
import type { BuiltinNodeKind, GraphNodeData, NodeCategory, NodeDefinition, NodeExecutionMode, NodeKind, PortType } from '@/types/graph'
import { isPreviewWorkNodeKind } from '@/data/previewWorkPlatforms'
import { AI_NODE_DEFS } from './nodes/aiDefs'
import { CORE_NODE_DEFS } from './nodes/coreDefs'
import { INTEGRATION_NODE_DEFS } from './nodes/integrationDefs'
import { MEDIA_NODE_DEFS } from './nodes/mediaDefs'
import {
  PREVIEW_WORK_NODE_DEFS,
  PUBLISH_NODE_DEFS,
  SEARCH_NODE_DEFS,
} from './nodes/platformDefs'

export const CATEGORY_META: Record<
  NodeCategory,
  { label: string; accent: string; description: string }
> = {
  input: { label: '输入', accent: '#4d93f8', description: '文本与图片' },
  generate: { label: '生成', accent: '#a78bfa', description: '调用 AI 生成内容' },
  transform: { label: '处理', accent: '#4ed17e', description: '拼接与加工' },
  output: { label: '输出', accent: '#f7ad31', description: '预览与保存' },
}

export const PORT_COLORS: Record<PortType, string> = {
  TEXT: '#4d93f8',
  IMAGE: '#e879f9',
  AUDIO: '#f7ad31',
  VIDEO: '#4ed17e',
  HTML: '#fb923c',
  FILE: '#94a3b8',
  MEDIA: '#e2e8f0',
  TOOL: '#a78bfa',
  CONFIG: '#22d3ee',
}

export const PORT_LABELS: Record<PortType, string> = {
  TEXT: '文本',
  IMAGE: '图片',
  AUDIO: '音频',
  VIDEO: '视频',
  HTML: 'HTML',
  FILE: '文件',
  MEDIA: '多媒体',
  TOOL: '工具',
  CONFIG: '配置',
}

const MEDIA_FAMILY = new Set<PortType>(['TEXT', 'IMAGE', 'AUDIO', 'VIDEO', 'HTML', 'FILE'])

/** 端口连线兼容判定：不同类型禁连，仅 MEDIA（多媒体）可与内容/媒体族互通；TOOL / CONFIG 严格隔离。 */
export function canConnectPort(source: PortType, target: PortType): boolean {
  if (source === target) return true
  if (source === 'MEDIA' && MEDIA_FAMILY.has(target)) return true
  if (target === 'MEDIA' && MEDIA_FAMILY.has(source)) return true
  return false
}

/** 兼容旧画布存储的 ANY / SYNC 端口类型。 */
export function normalizeLegacyPortType(raw: unknown, fallback: PortType = 'TEXT'): PortType {
  if (raw === 'SYNC') return 'CONFIG'
  if (raw === 'ANY') return fallback
  if (typeof raw === 'string' && raw in PORT_COLORS) return raw as PortType
  return fallback
}

const BUILTIN_NODE_DEFS: Record<BuiltinNodeKind, NodeDefinition> = {
  ...CORE_NODE_DEFS,
  ...AI_NODE_DEFS,
  ...MEDIA_NODE_DEFS,
  ...INTEGRATION_NODE_DEFS,
  ...PUBLISH_NODE_DEFS,
  ...SEARCH_NODE_DEFS,
  ...PREVIEW_WORK_NODE_DEFS,
}

export const NODE_DEFS = reactive<Record<string, NodeDefinition>>({
  ...BUILTIN_NODE_DEFS,
}) as Record<NodeKind, NodeDefinition>

export const NODE_LIST: NodeDefinition[] = reactive<NodeDefinition[]>(
  Object.values(BUILTIN_NODE_DEFS).filter((def) => def.kind !== 'group'),
)

export function syncPluginNodeDefs(pluginDefs: NodeDefinition[]) {
  const mutableDefs = NODE_DEFS as Record<string, NodeDefinition>
  for (const key of Object.keys(mutableDefs)) {
    if (key.startsWith('plugin:')) {
      delete mutableDefs[key]
    }
  }
  for (const def of pluginDefs) {
    mutableDefs[def.kind] = def
  }
  const nextList = Object.values(mutableDefs).filter((def) => def.kind !== 'group')
  NODE_LIST.splice(0, NODE_LIST.length, ...nextList)
}

/** 在插件列表尚未拉取完成或插件被临时停用时，返回兜底占位定义，防止画布加载时丢弃已有插件节点 */
export function ensurePluginPlaceholderDef(kind: string): NodeDefinition | null {
  if (!kind.startsWith('plugin:')) return null
  const mutableDefs = NODE_DEFS as Record<string, NodeDefinition>
  if (mutableDefs[kind]) return mutableDefs[kind]!
  const placeholder: NodeDefinition = {
    kind: kind as NodeKind,
    title: '插件节点',
    typeName: 'Plugin',
    category: 'transform',
    icon: markRaw(Puzzle),
    description: '正在加载插件或插件未启用',
    inputs: [{ id: 'schema', label: '输入', type: 'TEXT', optional: true }],
    outputs: [{ id: 'schema', label: '输出', type: 'TEXT' }],
    widgets: [],
    width: 320,
  }
  mutableDefs[kind] = placeholder
  return placeholder
}

export const CATEGORY_ORDER: NodeCategory[] = ['input', 'generate', 'transform', 'output']

/**
 * 收到输入后两类节点都会执行。静态节点完成即输出，动态节点等待用户手动输出。
 */
const STATIC_NODE_KINDS = new Set<string>([
  'text-input',
  'image-input',
  'pdf-input',
  'json-builder',
  'prompt-template',
  'preview',
  'json-preview',
  'save-file',
  'system-prompt',
  'agent-memory',
  'text-tree',
  'task-list',
  'tool-manager',
  'canvas-editor',
  'python-scripts',
  'shell-cli',
  'git-repo',
  'project-read',
  'ffmpeg-skill',
  'sfx-skill',
  'douyin-cli',
  'video-editor',
  'judge',
])

export function getNodeExecutionMode(kind: NodeKind): NodeExecutionMode {
  const def = NODE_DEFS[kind]
  if (def?.executionMode) return def.executionMode
  if (def?.isAgentBased) return 'dynamic'
  if (STATIC_NODE_KINDS.has(kind) || isPreviewWorkNodeKind(kind)) return 'static'
  return 'dynamic'
}

export function isStaticNode(kind: NodeKind): boolean {
  return getNodeExecutionMode(kind) === 'static'
}

export function isDynamicNode(kind: NodeKind): boolean {
  return getNodeExecutionMode(kind) === 'dynamic'
}

export function isAwaitingOutput(data: GraphNodeData): boolean {
  return data.awaitingOutput === true && isDynamicNode(data.kind)
}

export function getDef(kind: NodeKind): NodeDefinition {
  return NODE_DEFS[kind]
}

export function defaultWidgets(kind: NodeKind): Record<string, string | number | boolean> {
  const def = NODE_DEFS[kind]
  if (!def) return {}
  return Object.fromEntries(def.widgets.map((w) => [w.key, w.default]))
}
