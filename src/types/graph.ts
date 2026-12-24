import type { Component } from 'vue'
import type { ImageCapabilities, ModelKind } from '@/types/model'
import type { Edge, Node } from '@vue-flow/core'
import type { PluginNodeUiView } from '@/types/plugin'

/** Strict port types: content/media types, MEDIA aggregator, TOOL capability, CONFIG sync. */
export type PortType =
  | 'TEXT'
  | 'IMAGE'
  | 'AUDIO'
  | 'VIDEO'
  | 'HTML'
  | 'FILE'
  | 'MEDIA'
  | 'TOOL'
  | 'CONFIG'

export type NodeCategory = 'input' | 'generate' | 'transform' | 'output'

export type BuiltinNodeKind =
  | 'text-input'
  | 'image-input'
  | 'pdf-input'
  | 'json-builder'
  | 'text-to-image'
  | 'text-to-text'
  | 'text-to-audio'
  | 'image-to-text'
  | 'storyboard'
  | 'canvas-storyboard'
  | 'card-list'
  | 'canvas-editor'
  | 'director-timeline'
  | 'video-editor'
  | 'video-download'
  | 'video-read'
  | 'media-capture'
  | 'ffmpeg-skill'
  | 'sfx-skill'
  | 'subtitle-asr'
  | 'publish-kuaishou'
  | 'publish-xiaohongshu'
  | 'publish-douyin'
  | 'publish-bilibili'
  | 'publish-wechat-mp'
  | 'publish-wechat-channels'
  | 'publish-pdd'
  | 'search-kuaishou'
  | 'search-xiaohongshu'
  | 'search-douyin'
  | 'search-bilibili'
  | 'search-wechat-mp'
  | 'search-wechat-channels'
  | 'search-pdd'
  | 'preview-work-kuaishou'
  | 'preview-work-xiaohongshu'
  | 'preview-work-douyin'
  | 'preview-work-bilibili'
  | 'preview-work-wechat-mp'
  | 'preview-work-wechat-channels'
  | 'preview-work-pdd'
  | 'task-list'
  | 'text-tree'
  | 'api-request'
  | 'api-filter'
  | 'jev-judge'
  | 'judge'
  | 'quality-judge'
  | 'data-filter'
  | 'wechat-ilink'
  | 'ego-skill'
  | 'agent'
  | 'chat-agent'
  | 'goal-agent'
  | 'prompt-tuner'
  | 'argument-dag'
  | 'agent-memory'
  | 'system-prompt'
  | 'tool-manager'
  | 'python-scripts'
  | 'git-repo'
  | 'project-read'
  | 'douyin-cli'
  | 'shell-cli'
  | 'cli-client'
  | 'web-search'
  | 'vector-kb'
  | 'prompt-template'
  | 'preview'
  | 'json-preview'
  | 'save-file'
  | 'group'

export type NodeKind = BuiltinNodeKind | `plugin:${string}`

export type WidgetKind =
  | 'slider'
  | 'number'
  | 'text'
  | 'textarea'
  | 'select'
  | 'seed'
  | 'file'
  | 'directory'
  | 'model'
  | 'toggle'

export type WidgetValue = string | number | boolean

export interface WidgetDef {
  key: string
  label: string
  kind: WidgetKind
  default: WidgetValue
  min?: number
  max?: number
  step?: number
  options?: string[]
  placeholder?: string
  hint?: string
  rows?: number
  /** For kind: 'model' — which models the picker offers. */
  modelKind?: ModelKind
  /** When set on image nodes, hides this widget if the selected model API doesn't support it. */
  capability?: keyof ImageCapabilities
}

export interface PortDef {
  /** Stable handle id; also the key used in the exported execution plan. */
  id: string
  label: string
  type: PortType
  optional?: boolean
  /** When true, multiple incoming edges can connect to this input port. */
  multiple?: boolean
  /** Optional handle placement; `'top'` renders tool ports on the node header top edge. */
  placement?: 'top'
}

export type NodeExecutionMode = 'static' | 'dynamic'

export interface NodeDefinition {
  kind: NodeKind
  title: string
  /** Human-facing type name, shown under the node title. */
  typeName: string
  category: NodeCategory
  /** 两类节点都接收上游输入，静态自动输出，动态等待手动输出。 */
  executionMode?: NodeExecutionMode
  icon: Component
  description: string
  inputs: PortDef[]
  outputs: PortDef[]
  widgets: WidgetDef[]
  width: number
  /** Whether this node inherits from the base Agent/ReAct architecture (tools port, AGENT_TOOL port, shared widgets). */
  isAgentBased?: boolean
  /** Extra legacy input handle IDs accepted as tool ports in addition to `type === 'TOOL'` inputs. */
  extraToolHandles?: string[]
  /** Plugin metadata when dynamically registered from an installed plugin. */
  pluginId?: string
  pluginName?: string
  pluginNodeKey?: string
  pluginUiUrl?: string
  pluginUiView?: PluginNodeUiView
}

export type StepExecutor = 'auto' | 'agent'

export type NodeRuntimeState = 'idle' | 'queued' | 'waiting' | 'running' | 'done' | 'error'

/** 一次输入事件的端口快照，随工作流保存。 */
export interface QueuedNodeInput {
  id: string
  sourceLabel: string
  preview: string
  sources: Record<string, Record<string, string>>
}

/** Plain object type so it stays assignable to Vue Flow's ElementData. */
export type GraphNodeData = {
  kind: NodeKind
  title: string
  widgets: Record<string, WidgetValue>
  executor?: StepExecutor
  locked?: boolean
  width?: number
  height?: number
  state: NodeRuntimeState
  progress: number
  assignee?: string
  preview?: string
  previewText?: string
  outputs?: Record<string, string>
  /** 最近一次正式发出的端口值，与节点内正在处理的结果隔离。 */
  releasedOutputs?: Record<string, string>
  awaitingOutput?: boolean
  inputQueue?: QueuedNodeInput[]
  activeInput?: QueuedNodeInput
  /** 已启动的本机任务。刷新后只恢复订阅，避免重复执行。 */
  jobId?: string
  jobInputId?: string
  jobBatchId?: string
  imageJobIds?: Record<string, string>
  /** 仅执行期间的上游快照。 */
  inputSnapshot?: Record<string, string>
  queuePaused?: boolean
  elapsedMs?: number
  error?: string
}

export type FlowNode = Node<GraphNodeData> & {
  /** Vue Flow types `data` as optional; every node in this app carries one. */
  data: GraphNodeData
  selected?: boolean
  dimensions?: { width: number; height: number }
}

export type GraphEdgeData = {
  portType: PortType
}

export type FlowEdge = Edge<GraphEdgeData>

export interface ValidationIssue {
  nodeId?: string
  severity: 'error' | 'warning'
  message: string
}
