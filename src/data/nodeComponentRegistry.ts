import { defineAsyncComponent, markRaw, reactive, type AsyncComponentLoader, type Component } from 'vue'
import type { NodeTypesObject } from '@vue-flow/core'
import { PREVIEW_WORK_PLATFORMS } from '@/data/previewWorkPlatforms'
import { PUBLISH_PLATFORMS } from '@/data/publishPlatforms'
import { SEARCH_PLATFORMS } from '@/data/searchPlatforms'

function lazyNode(loader: AsyncComponentLoader<Component>) {
  return markRaw(defineAsyncComponent(loader))
}

const BaseNode = lazyNode(() => import('@/nodes/core/BaseNode.vue'))
const PluginNode = lazyNode(() => import('@/nodes/core/PluginNode.vue'))
const MaterialAiNode = lazyNode(() => import('@/nodes/media/MaterialAiNode.vue'))
const PublishNode = lazyNode(() => import('@/nodes/publish/PublishNode.vue'))
const SearchWorkNode = lazyNode(() => import('@/nodes/publish/SearchWorkNode.vue'))
const WorkPreviewNode = lazyNode(() => import('@/nodes/publish/WorkPreviewNode.vue'))

/**
 * Vue Flow's NodeComponent type demands the full NodeProps surface; our nodes only
 * declare the props they actually read, so the registry is widened once here.
 * 所有节点均按需异步加载，避免首屏一次性加载 50+ 节点及其重型依赖（Three / MotionCanvas / WebAV 等）。
 */
export const canvasNodeTypes = reactive<Record<string, unknown>>({
  'text-input': lazyNode(() => import('@/nodes/core/TextInputNode.vue')),
  'image-input': lazyNode(() => import('@/nodes/core/ImageInputNode.vue')),
  'text-to-image': lazyNode(() => import('@/nodes/ai/TextToImageNode.vue')),
  'text-to-text': BaseNode,
  'text-to-audio': lazyNode(() => import('@/nodes/ai/TextToAudioNode.vue')),
  'image-to-text': BaseNode,
  storyboard: lazyNode(() => import('@/nodes/media/StoryboardNode.vue')),
  'canvas-storyboard': lazyNode(() => import('@/nodes/media/CanvasStoryboardNode.vue')),
  'card-list': lazyNode(() => import('@/nodes/media/CardListNode.vue')),
  'canvas-editor': lazyNode(() => import('@/nodes/media/CanvasEditorNode.vue')),
  'director-timeline': lazyNode(() => import('@/nodes/media/DirectorTimelineNode.vue')),
  'video-editor': lazyNode(() => import('@/nodes/media/VideoEditorNode.vue')),
  'video-download': lazyNode(() => import('@/nodes/media/VideoDownloadNode.vue')),
  'video-read': lazyNode(() => import('@/nodes/media/VideoReadNode.vue')),
  'media-capture': lazyNode(() => import('@/nodes/media/MediaCaptureNode.vue')),
  'ffmpeg-skill': lazyNode(() => import('@/nodes/media/FfmpegSkillNode.vue')),
  'sfx-skill': lazyNode(() => import('@/nodes/media/SfxSkillNode.vue')),
  'subtitle-asr': lazyNode(() => import('@/nodes/media/SubtitleAsrNode.vue')),
  'system-prompt': lazyNode(() => import('@/nodes/ai/SystemPromptNode.vue')),
  'tool-manager': lazyNode(() => import('@/nodes/ai/ToolManagerNode.vue')),
  'material-list': lazyNode(() => import('@/nodes/media/MaterialListNode.vue')),
  'material-extract': MaterialAiNode,
  'material-save': MaterialAiNode,
  'task-list': lazyNode(() => import('@/nodes/ai/TaskListNode.vue')),
  'text-tree': lazyNode(() => import('@/nodes/ai/TextTreeNode.vue')),
  'skill-ref': lazyNode(() => import('@/nodes/ai/SkillRefNode.vue')),
  'wechat-ilink': lazyNode(() => import('@/nodes/integration/WechatIlinkNode.vue')),
  ...Object.fromEntries(PUBLISH_PLATFORMS.map((p) => [p.kind, PublishNode])),
  ...Object.fromEntries(SEARCH_PLATFORMS.map((p) => [p.kind, SearchWorkNode])),
  ...Object.fromEntries(PREVIEW_WORK_PLATFORMS.map((p) => [p.kind, WorkPreviewNode])),
  'prompt-template': lazyNode(() => import('@/nodes/core/PromptTemplateNode.vue')),
  preview: lazyNode(() => import('@/nodes/publish/PreviewNode.vue')),
  'json-preview': lazyNode(() => import('@/nodes/publish/JsonPreviewNode.vue')),
  'save-file': lazyNode(() => import('@/nodes/core/SaveFileNode.vue')),
  'api-request': lazyNode(() => import('@/nodes/integration/ApiRequestNode.vue')),
  'api-filter': lazyNode(() => import('@/nodes/integration/ApiFilterNode.vue')),
  'jev-judge': lazyNode(() => import('@/nodes/integration/JevJudgeNode.vue')),
  'quality-judge': lazyNode(() => import('@/nodes/integration/QualityJudgeNode.vue')),
  'data-filter': lazyNode(() => import('@/nodes/integration/DataFilterNode.vue')),
  'ego-skill': lazyNode(() => import('@/nodes/ai/EgoSkillNode.vue')),
  agent: lazyNode(() => import('@/nodes/ai/AgentNode.vue')),
  'chat-agent': lazyNode(() => import('@/nodes/ai/SmartAgentNode.vue')),
  'goal-agent': lazyNode(() => import('@/nodes/ai/GoalAgentNode.vue')),
  'prompt-tuner': lazyNode(() => import('@/nodes/ai/PromptTunerNode.vue')),
  'agent-memory': lazyNode(() => import('@/nodes/ai/MemoryNode.vue')),
  'python-scripts': lazyNode(() => import('@/nodes/integration/PythonScriptsNode.vue')),
  'git-repo': lazyNode(() => import('@/nodes/integration/GitRepoNode.vue')),
  'project-read': lazyNode(() => import('@/nodes/integration/ProjectReadNode.vue')),
  'douyin-cli': lazyNode(() => import('@/nodes/integration/DouyinCliNode.vue')),
  'shell-cli': lazyNode(() => import('@/nodes/integration/ShellCliNode.vue')),
  'cli-client': lazyNode(() => import('@/nodes/integration/CliClientNode.vue')),
  'web-search': lazyNode(() => import('@/nodes/integration/WebSearchNode.vue')),
  'vector-kb': lazyNode(() => import('@/nodes/ai/VectorKbNode.vue')),
  group: lazyNode(() => import('@/nodes/core/GroupNode.vue')),
}) as unknown as NodeTypesObject

export function syncPluginNodeComponents(pluginKinds: string[]) {
  const reg = canvasNodeTypes as unknown as Record<string, unknown>
  for (const key of Object.keys(reg)) {
    if (key.startsWith('plugin:')) {
      delete reg[key]
    }
  }
  for (const kind of pluginKinds) {
    reg[kind] = PluginNode
  }
}

export function ensurePluginNodeComponent(kind: string) {
  if (!kind.startsWith('plugin:')) return
  const reg = canvasNodeTypes as unknown as Record<string, unknown>
  if (!reg[kind]) {
    reg[kind] = PluginNode
  }
}
