import { markRaw, reactive } from 'vue'
import type { NodeTypesObject } from '@vue-flow/core'
import AgentNode from '@/nodes/ai/AgentNode.vue'
import ApiFilterNode from '@/nodes/integration/ApiFilterNode.vue'
import ApiRequestNode from '@/nodes/integration/ApiRequestNode.vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import PluginNode from '@/nodes/core/PluginNode.vue'
import CanvasStoryboardNode from '@/nodes/media/CanvasStoryboardNode.vue'
import CardListNode from '@/nodes/media/CardListNode.vue'
import DirectorTimelineNode from '@/nodes/media/DirectorTimelineNode.vue'
import DataFilterNode from '@/nodes/integration/DataFilterNode.vue'
import CliClientNode from '@/nodes/integration/CliClientNode.vue'
import DouyinCliNode from '@/nodes/integration/DouyinCliNode.vue'
import EgoSkillNode from '@/nodes/ai/EgoSkillNode.vue'
import FfmpegSkillNode from '@/nodes/media/FfmpegSkillNode.vue'
import GitRepoNode from '@/nodes/integration/GitRepoNode.vue'
import ProjectReadNode from '@/nodes/integration/ProjectReadNode.vue'
import GroupNode from '@/nodes/core/GroupNode.vue'
import ImageInputNode from '@/nodes/core/ImageInputNode.vue'
import JevJudgeNode from '@/nodes/integration/JevJudgeNode.vue'
import QualityJudgeNode from '@/nodes/integration/QualityJudgeNode.vue'
import JsonPreviewNode from '@/nodes/publish/JsonPreviewNode.vue'
import MaterialAiNode from '@/nodes/media/MaterialAiNode.vue'
import MaterialListNode from '@/nodes/media/MaterialListNode.vue'
import MediaCaptureNode from '@/nodes/media/MediaCaptureNode.vue'
import MemoryNode from '@/nodes/ai/MemoryNode.vue'
import PreviewNode from '@/nodes/publish/PreviewNode.vue'
import PromptTemplateNode from '@/nodes/core/PromptTemplateNode.vue'
import PublishNode from '@/nodes/publish/PublishNode.vue'
import PythonScriptsNode from '@/nodes/integration/PythonScriptsNode.vue'
import SaveFileNode from '@/nodes/core/SaveFileNode.vue'
import SearchWorkNode from '@/nodes/publish/SearchWorkNode.vue'
import SfxSkillNode from '@/nodes/media/SfxSkillNode.vue'
import ShellCliNode from '@/nodes/integration/ShellCliNode.vue'
import SkillRefNode from '@/nodes/ai/SkillRefNode.vue'
import SmartAgentNode from '@/nodes/ai/SmartAgentNode.vue'
import PromptTunerNode from '@/nodes/ai/PromptTunerNode.vue'
import GoalAgentNode from '@/nodes/ai/GoalAgentNode.vue'
import StoryboardNode from '@/nodes/media/StoryboardNode.vue'
import SubtitleAsrNode from '@/nodes/media/SubtitleAsrNode.vue'
import SystemPromptNode from '@/nodes/ai/SystemPromptNode.vue'
import ToolManagerNode from '@/nodes/ai/ToolManagerNode.vue'
import TaskListNode from '@/nodes/ai/TaskListNode.vue'
import TextInputNode from '@/nodes/core/TextInputNode.vue'
import TextToAudioNode from '@/nodes/ai/TextToAudioNode.vue'
import TextToImageNode from '@/nodes/ai/TextToImageNode.vue'
import TextTreeNode from '@/nodes/ai/TextTreeNode.vue'
import VectorKbNode from '@/nodes/ai/VectorKbNode.vue'
import VideoDownloadNode from '@/nodes/media/VideoDownloadNode.vue'
import VideoEditorNode from '@/nodes/media/VideoEditorNode.vue'
import VideoReadNode from '@/nodes/media/VideoReadNode.vue'
import WebSearchNode from '@/nodes/integration/WebSearchNode.vue'
import WechatIlinkNode from '@/nodes/integration/WechatIlinkNode.vue'
import WorkPreviewNode from '@/nodes/publish/WorkPreviewNode.vue'
import { PREVIEW_WORK_PLATFORMS } from '@/data/previewWorkPlatforms'
import { PUBLISH_PLATFORMS } from '@/data/publishPlatforms'
import { SEARCH_PLATFORMS } from '@/data/searchPlatforms'

/**
 * Vue Flow's NodeComponent type demands the full NodeProps surface; our nodes only
 * declare the props they actually read, so the registry is widened once here.
 */
export const canvasNodeTypes = reactive<Record<string, unknown>>({
  'text-input': markRaw(TextInputNode),
  'image-input': markRaw(ImageInputNode),
  'text-to-image': markRaw(TextToImageNode),
  'text-to-text': markRaw(BaseNode),
  'text-to-audio': markRaw(TextToAudioNode),
  'image-to-text': markRaw(BaseNode),
  storyboard: markRaw(StoryboardNode),
  'canvas-storyboard': markRaw(CanvasStoryboardNode),
  'card-list': markRaw(CardListNode),
  'director-timeline': markRaw(DirectorTimelineNode),
  'video-editor': markRaw(VideoEditorNode),
  'video-download': markRaw(VideoDownloadNode),
  'video-read': markRaw(VideoReadNode),
  'media-capture': markRaw(MediaCaptureNode),
  'ffmpeg-skill': markRaw(FfmpegSkillNode),
  'sfx-skill': markRaw(SfxSkillNode),
  'subtitle-asr': markRaw(SubtitleAsrNode),
  'system-prompt': markRaw(SystemPromptNode),
  'tool-manager': markRaw(ToolManagerNode),
  'material-list': markRaw(MaterialListNode),
  'material-extract': markRaw(MaterialAiNode),
  'material-save': markRaw(MaterialAiNode),
  'task-list': markRaw(TaskListNode),
  'text-tree': markRaw(TextTreeNode),
  'skill-ref': markRaw(SkillRefNode),
  'wechat-ilink': markRaw(WechatIlinkNode),
  ...Object.fromEntries(PUBLISH_PLATFORMS.map((p) => [p.kind, markRaw(PublishNode)])),
  ...Object.fromEntries(SEARCH_PLATFORMS.map((p) => [p.kind, markRaw(SearchWorkNode)])),
  ...Object.fromEntries(PREVIEW_WORK_PLATFORMS.map((p) => [p.kind, markRaw(WorkPreviewNode)])),
  'prompt-template': markRaw(PromptTemplateNode),
  preview: markRaw(PreviewNode),
  'json-preview': markRaw(JsonPreviewNode),
  'save-file': markRaw(SaveFileNode),
  'api-request': markRaw(ApiRequestNode),
  'api-filter': markRaw(ApiFilterNode),
  'jev-judge': markRaw(JevJudgeNode),
  'quality-judge': markRaw(QualityJudgeNode),
  'data-filter': markRaw(DataFilterNode),
  'ego-skill': markRaw(EgoSkillNode),
  agent: markRaw(AgentNode),
  'chat-agent': markRaw(SmartAgentNode),
  'goal-agent': markRaw(GoalAgentNode),
  'prompt-tuner': markRaw(PromptTunerNode),
  'agent-memory': markRaw(MemoryNode),
  'python-scripts': markRaw(PythonScriptsNode),
  'git-repo': markRaw(GitRepoNode),
  'project-read': markRaw(ProjectReadNode),
  'douyin-cli': markRaw(DouyinCliNode),
  'shell-cli': markRaw(ShellCliNode),
  'cli-client': markRaw(CliClientNode),
  'web-search': markRaw(WebSearchNode),
  'vector-kb': markRaw(VectorKbNode),
  group: markRaw(GroupNode),
}) as unknown as NodeTypesObject

export function syncPluginNodeComponents(pluginKinds: string[]) {
  const reg = canvasNodeTypes as unknown as Record<string, unknown>
  for (const key of Object.keys(reg)) {
    if (key.startsWith('plugin:')) {
      delete reg[key]
    }
  }
  const rawPluginNode = markRaw(PluginNode)
  for (const kind of pluginKinds) {
    reg[kind] = rawPluginNode
  }
}

export function ensurePluginNodeComponent(kind: string) {
  if (!kind.startsWith('plugin:')) return
  const reg = canvasNodeTypes as unknown as Record<string, unknown>
  if (!reg[kind]) {
    reg[kind] = markRaw(PluginNode)
  }
}
