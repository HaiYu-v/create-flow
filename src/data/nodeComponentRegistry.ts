import { markRaw } from 'vue'
import type { NodeTypesObject } from '@vue-flow/core'
import AgentNode from '@/nodes/AgentNode.vue'
import ApiFilterNode from '@/nodes/ApiFilterNode.vue'
import ApiRequestNode from '@/nodes/ApiRequestNode.vue'
import BaseNode from '@/nodes/BaseNode.vue'
import CanvasStoryboardNode from '@/nodes/CanvasStoryboardNode.vue'
import DouyinCliNode from '@/nodes/DouyinCliNode.vue'
import EgoSkillNode from '@/nodes/EgoSkillNode.vue'
import GitRepoNode from '@/nodes/GitRepoNode.vue'
import GroupNode from '@/nodes/GroupNode.vue'
import ImageInputNode from '@/nodes/ImageInputNode.vue'
import JsonPreviewNode from '@/nodes/JsonPreviewNode.vue'
import MaterialAiNode from '@/nodes/MaterialAiNode.vue'
import MaterialListNode from '@/nodes/MaterialListNode.vue'
import MemoryNode from '@/nodes/MemoryNode.vue'
import PreviewNode from '@/nodes/PreviewNode.vue'
import PromptTemplateNode from '@/nodes/PromptTemplateNode.vue'
import PublishNode from '@/nodes/PublishNode.vue'
import PythonScriptsNode from '@/nodes/PythonScriptsNode.vue'
import SaveFileNode from '@/nodes/SaveFileNode.vue'
import SearchWorkNode from '@/nodes/SearchWorkNode.vue'
import SkillRefNode from '@/nodes/SkillRefNode.vue'
import SmartAgentNode from '@/nodes/SmartAgentNode.vue'
import StoryboardNode from '@/nodes/StoryboardNode.vue'
import SubtitleAsrNode from '@/nodes/SubtitleAsrNode.vue'
import SystemPromptNode from '@/nodes/SystemPromptNode.vue'
import TaskListNode from '@/nodes/TaskListNode.vue'
import TextInputNode from '@/nodes/TextInputNode.vue'
import TextToAudioNode from '@/nodes/TextToAudioNode.vue'
import TextToImageNode from '@/nodes/TextToImageNode.vue'
import TextTreeNode from '@/nodes/TextTreeNode.vue'
import VectorKbNode from '@/nodes/VectorKbNode.vue'
import VideoDownloadNode from '@/nodes/VideoDownloadNode.vue'
import VideoEditorNode from '@/nodes/VideoEditorNode.vue'
import VideoReadNode from '@/nodes/VideoReadNode.vue'
import WechatIlinkNode from '@/nodes/WechatIlinkNode.vue'
import WorkPreviewNode from '@/nodes/WorkPreviewNode.vue'
import { PREVIEW_WORK_PLATFORMS } from '@/data/previewWorkPlatforms'
import { PUBLISH_PLATFORMS } from '@/data/publishPlatforms'
import { SEARCH_PLATFORMS } from '@/data/searchPlatforms'

/**
 * Vue Flow's NodeComponent type demands the full NodeProps surface; our nodes only
 * declare the props they actually read, so the registry is widened once here.
 */
export const canvasNodeTypes = {
  'text-input': markRaw(TextInputNode),
  'image-input': markRaw(ImageInputNode),
  'text-to-image': markRaw(TextToImageNode),
  'text-to-text': markRaw(BaseNode),
  'text-to-audio': markRaw(TextToAudioNode),
  'image-to-text': markRaw(BaseNode),
  storyboard: markRaw(StoryboardNode),
  'canvas-storyboard': markRaw(CanvasStoryboardNode),
  'video-editor': markRaw(VideoEditorNode),
  'video-download': markRaw(VideoDownloadNode),
  'video-read': markRaw(VideoReadNode),
  'subtitle-asr': markRaw(SubtitleAsrNode),
  'system-prompt': markRaw(SystemPromptNode),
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
  'ego-skill': markRaw(EgoSkillNode),
  agent: markRaw(AgentNode),
  'chat-agent': markRaw(SmartAgentNode),
  'agent-memory': markRaw(MemoryNode),
  'python-scripts': markRaw(PythonScriptsNode),
  'git-repo': markRaw(GitRepoNode),
  'douyin-cli': markRaw(DouyinCliNode),
  'vector-kb': markRaw(VectorKbNode),
  group: markRaw(GroupNode),
} as unknown as NodeTypesObject
