import {
  BookOpen,
  Bot,
  Braces,
  Captions,
  Database,
  Download,
  Eye,
  FileSearch,
  Film,
  Filter,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Globe,
  Music2,
  Group,
  Image as ImageIcon,
  ImagePlus,
  ListTodo,
  ListTree,
  MessageSquare,
  Save,
  ScanEye,
  Scissors,
  ScrollText,
  Send,
  Sparkles,
  Terminal,
  Type,
  Volume2,
  Webhook,
} from '@lucide/vue'
import type { NodeCategory, NodeDefinition, NodeKind, PortType } from '@/types/graph'
import {
  PREVIEW_WORK_PLATFORM_ICONS,
  PUBLISH_PLATFORM_ICONS,
  SEARCH_PLATFORM_ICONS,
  WechatIcon,
} from '@/components/icons/PlatformIcons'
import { PREVIEW_WORK_PLATFORMS, type PreviewWorkNodeKind } from './previewWorkPlatforms'
import { PUBLISH_PLATFORMS, type PublishNodeKind } from './publishPlatforms'
import { SEARCH_PLATFORMS, type SearchNodeKind } from './searchPlatforms'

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

const PUBLISH_NODE_DEFS: Record<PublishNodeKind, NodeDefinition> = Object.fromEntries(
  PUBLISH_PLATFORMS.map((p) => [
    p.kind,
    {
      kind: p.kind,
      title: p.title,
      typeName: p.kind
        .split('-')
        .map((s) => s[0].toUpperCase() + s.slice(1))
        .join(''),
      category: 'output' as NodeCategory,
      icon: PUBLISH_PLATFORM_ICONS[p.kind] ?? Send,
      description: `接收「作品预览」输出的完整作品数据，自动向「${p.platformName}」发布（串行防抢焦点）。`,
      width: 296,
      inputs: [
        { id: 'tools', label: '工具', type: 'TOOL' as PortType, optional: true, multiple: true, placement: 'top' as const },
        { id: 'work', label: '预览数据', type: 'MEDIA' as PortType },
      ],
      outputs: [{ id: 'TEXT', label: '发布结果', type: 'TEXT' as PortType }],
      widgets: [
        { key: 'siteSessionId', label: '账号会话', kind: 'text' as const, default: '' },
        { key: 'agentModel', label: '执行智能体', kind: 'model' as const, modelKind: 'text' as const, default: '' },
        { key: 'publishMode', label: '发布规则', kind: 'select' as const, default: 'draft', options: ['publish', 'draft', 'schedule'] },
        { key: 'scheduleAt', label: '定时发布时间', kind: 'text' as const, default: '' },
        { key: 'extraPrompt', label: '发布提示词', kind: 'textarea' as const, rows: 2, default: '', placeholder: '用于指导发布（如：勾选原创、挂商品、选合集…）' },
        { key: 'timeoutSec', label: '超时(秒)', kind: 'number' as const, default: 600, min: 0, max: 3600, step: 30 },
      ],
    },
  ]),
) as Record<PublishNodeKind, NodeDefinition>

const SEARCH_NODE_DEFS: Record<SearchNodeKind, NodeDefinition> = Object.fromEntries(
  SEARCH_PLATFORMS.map((p) => [
    p.kind,
    {
      kind: p.kind,
      title: p.title,
      typeName: p.kind
        .split('-')
        .map((s) => s[0].toUpperCase() + s.slice(1))
        .join(''),
      category: 'input' as NodeCategory,
      icon: SEARCH_PLATFORM_ICONS[p.kind] ?? Send,
      description: `在「${p.platformName}」按平台专属筛选条件搜索作品并提取结构化列表。`,
      width: 316,
      inputs: [
        { id: 'keyword', label: '搜索词', type: 'TEXT' as PortType, optional: true },
      ],
      outputs: [{ id: 'TEXT', label: '搜索结果', type: 'TEXT' as PortType }],
      widgets: [
        { key: 'siteSessionId', label: '账号会话', kind: 'text' as const, default: '' },
        { key: 'agentModel', label: '执行智能体', kind: 'model' as const, modelKind: 'text' as const, default: '' },
        { key: 'keyword', label: '搜索词', kind: 'text' as const, default: '', placeholder: '输入搜索关键词（留空则读取上游）' },
        { key: 'limit', label: '条数', kind: 'number' as const, default: 10, min: 1, max: 100, step: 1 },
        ...p.filters.map((f) => ({
          key: `filter_${f.key}`,
          label: f.label,
          kind: 'select' as const,
          default: f.default,
          options: f.options.map((o) => o.value),
        })),
        { key: 'extraPrompt', label: '额外提取要求', kind: 'textarea' as const, rows: 2, default: '', placeholder: '如：只要点赞>1万、附带评论区高频痛点…' },
        { key: 'timeoutSec', label: '超时(秒)', kind: 'number' as const, default: 300, min: 0, max: 3600, step: 30 },
      ],
    },
  ]),
) as Record<SearchNodeKind, NodeDefinition>

const PREVIEW_WORK_NODE_DEFS = Object.fromEntries(
  PREVIEW_WORK_PLATFORMS.map((spec) => [
    spec.kind,
    {
      kind: spec.kind,
      title: spec.title,
      typeName: `Preview${spec.shortLabel}`,
      category: 'output' as NodeCategory,
      icon: PREVIEW_WORK_PLATFORM_ICONS[spec.kind] ?? Eye,
      description: `模拟${spec.platformName}真实客户端界面预览待发布作品效果（支持视频/多图封面、标题、正文、话题与作者展示），并透传数据供下游发布节点使用。`,
      width: spec.layout === 'bilibili-video' || spec.layout === 'wechat-article' ? 356 : 316,
      inputs: [
        { id: 'media', label: '媒体/图文', type: 'MEDIA' as PortType, optional: true, multiple: true },
        { id: 'cover', label: '封面', type: 'IMAGE' as PortType, optional: true },
        { id: 'title', label: '标题', type: 'TEXT' as PortType, optional: true },
        { id: 'content', label: '正文/文案', type: 'TEXT' as PortType, optional: true },
        { id: 'tags', label: '话题/标签', type: 'TEXT' as PortType, optional: true },
      ],
      outputs: [{ id: 'OUT', label: '预览数据', type: 'MEDIA' as PortType }],
      widgets: [
        { key: 'author', label: '作者昵称', kind: 'text' as const, default: spec.defaultAuthor },
        { key: 'title', label: '标题', kind: 'text' as const, default: '', placeholder: '可由上游连入或手动填写' },
        { key: 'content', label: '正文/文案', kind: 'textarea' as const, rows: 2, default: '', placeholder: '可由上游连入或手动填写' },
        { key: 'tags', label: '话题/标签', kind: 'text' as const, default: '', placeholder: '例如：#AI创作 #干货' },
      ],
    },
  ]),
) as Record<PreviewWorkNodeKind, NodeDefinition>

export const NODE_DEFS: Record<NodeKind, NodeDefinition> = {
  'text-input': {
    kind: 'text-input',
    title: '文本输入',
    typeName: 'TextInput',
    category: 'input',
    icon: Type,
    description: '手动写一段文本，作为提示词或文案。',
    width: 264,
    inputs: [],
    outputs: [{ id: 'TEXT', label: '文本', type: 'TEXT' }],
    widgets: [
      {
        key: 'text',
        label: '内容',
        kind: 'textarea',
        default: '',
        rows: 4,
        placeholder: '写点什么…',
        hint: '可以直接在节点上编辑',
      },
    ],
  },

  'image-input': {
    kind: 'image-input',
    title: '图片输入',
    typeName: 'ImageInput',
    category: 'input',
    icon: ImageIcon,
    description: '选择一张本地图片，作为后续节点的输入。',
    width: 248,
    inputs: [],
    outputs: [{ id: 'IMAGE', label: '图片', type: 'IMAGE' }],
    widgets: [
      { key: 'file', label: '图片', kind: 'file', default: '', hint: '支持 png / jpg / webp' },
      {
        key: 'max_size',
        label: '最大边长',
        kind: 'slider',
        default: 1024,
        min: 256,
        max: 2048,
        step: 64,
      },
    ],
  },

  'text-to-image': {
    kind: 'text-to-image',
    title: '生图',
    typeName: 'ImageGen',
    category: 'generate',
    icon: ImagePlus,
    description: '根据提示词及可选的多张参考图片生成图片。',
    width: 268,
    inputs: [
      { id: 'prompt', label: '提示词', type: 'TEXT' },
      { id: 'images', label: '参考图片', type: 'IMAGE', optional: true, multiple: true },
    ],
    outputs: [
      { id: 'IMAGE', label: '图片', type: 'IMAGE' },
      { id: 'IMAGE_TOOL', label: '生图工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'model', label: '模型', kind: 'model', modelKind: 'image', default: '' },
      {
        key: 'clarity',
        label: '清晰度',
        kind: 'select',
        capability: 'clarity',
        default: '1K',
        options: ['1K', '2K', '4K'],
      },
      {
        key: 'aspectRatio',
        label: '比例',
        kind: 'select',
        capability: 'aspectRatio',
        default: '1:1',
        options: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'],
      },
      { key: 'count', label: '张数', kind: 'slider', default: 1, min: 1, max: 4, step: 1 },
      { key: 'concurrency', label: '并发数', kind: 'slider', default: 5, min: 1, max: 20, step: 1 },
      {
        key: 'animated',
        label: '动图',
        kind: 'toggle',
        capability: 'animated',
        default: false,
      },
      {
        key: 'transparent',
        label: '背景透明',
        kind: 'toggle',
        capability: 'transparent',
        default: false,
      },
    ],
  },

  'text-to-text': {
    kind: 'text-to-text',
    title: '文生文',
    typeName: 'TextToText',
    category: 'generate',
    icon: Sparkles,
    description: '根据提示词生成文案或改写内容。',
    width: 256,
    inputs: [{ id: 'prompt', label: '提示词', type: 'TEXT' }],
    outputs: [{ id: 'TEXT', label: '文本', type: 'TEXT' }],
    widgets: [
      { key: 'model', label: '模型', kind: 'model', modelKind: 'text', default: '' },
      {
        key: 'length',
        label: '字数上限',
        kind: 'slider',
        default: 2048,
        min: 64,
        max: 8192,
        step: 64,
      },
      {
        key: 'temperature',
        label: '发散度',
        kind: 'slider',
        default: 0.7,
        min: 0,
        max: 1.5,
        step: 0.1,
      },
    ],
  },

  'image-to-text': {
    kind: 'image-to-text',
    title: '看图说话',
    typeName: 'ImageToText',
    category: 'generate',
    icon: ScanEye,
    description: '让模型描述一张图片，输出文本。',
    width: 248,
    inputs: [{ id: 'image', label: '图片', type: 'IMAGE' }],
    outputs: [{ id: 'TEXT', label: '文本', type: 'TEXT' }],
    widgets: [
      { key: 'model', label: '模型', kind: 'model', modelKind: 'vision', default: '' },
      {
        key: 'question',
        label: '问题',
        kind: 'text',
        default: '描述这张图片的内容',
        placeholder: '描述这张图片的内容',
      },
      {
        key: 'language',
        label: '语言',
        kind: 'select',
        default: '中文',
        options: ['中文', 'English'],
      },
    ],
  },

  'text-to-audio': {
    kind: 'text-to-audio',
    title: '生成语音',
    typeName: 'TextToAudio',
    category: 'generate',
    icon: Volume2,
    description: '将输入文本合成为语音音频，支持 Edge TTS 及其他已配置的 TTS 服务与音色。',
    width: 280,
    inputs: [{ id: 'text', label: '文本', type: 'TEXT' }],
    outputs: [
      { id: 'AUDIO', label: '语音', type: 'AUDIO' },
      { id: 'AUDIO_TOOL', label: '语音工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'ttsProvider', label: 'TTS 服务', kind: 'select', default: '', options: [] },
      { key: 'voice', label: '音色', kind: 'select', default: '', options: [] },
      { key: 'rate', label: '语速', kind: 'select', default: '', options: [] },
      { key: 'pitch', label: '音调', kind: 'select', default: '', options: [] },
    ],
  },

  storyboard: {
    kind: 'storyboard',
    title: '视频-图片分镜',
    typeName: 'Storyboard',
    category: 'generate',
    icon: Film,
    description: '基于智能体的分镜工作台，支持对话拆解与编辑分镜，可将「生图」「生成语音」「记忆」「知识库」等作为工具连入顶部工具口，自动生成画面、配音并合成带字幕视频。',
    width: 840,
    inputs: [
      { id: 'tools', label: '工具', type: 'TOOL', optional: true, multiple: true, placement: 'top' },
      { id: 'script', label: '文案', type: 'TEXT', optional: true },
      { id: 'prompt', label: '分镜提示词', type: 'TEXT', optional: true },
    ],
    outputs: [{ id: 'VIDEO', label: '视频', type: 'VIDEO' }],
    widgets: [
      { key: 'sessionsJson', label: '会话列表', kind: 'text', default: '' },
      { key: 'activeSessionId', label: '当前会话', kind: 'text', default: '' },
      { key: 'maxSteps', label: '最大步数', kind: 'number', default: 200, min: 2, max: 500, step: 1 },
      { key: 'textModel', label: '分镜文本模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'maxSteps', label: '最大轮次', kind: 'number', default: 200, min: 2, max: 500, step: 1 },
      { key: 'toolNotes', label: '工具备注', kind: 'textarea', rows: 2, default: '{}' },
      { key: 'imageConcurrency', label: '生图并发数', kind: 'slider', default: 5, min: 1, max: 20, step: 1 },
      { key: 'autoGenerateImage', label: '自动生图', kind: 'toggle', default: false },
      { key: 'audioConcurrency', label: '语音并发数', kind: 'slider', default: 5, min: 1, max: 20, step: 1 },
      { key: 'autoGenerateAudio', label: '自动语音', kind: 'toggle', default: false },
      {
        key: 'items',
        label: '分镜列表',
        kind: 'textarea',
        rows: 4,
        default: JSON.stringify([
          {
            id: 's1',
            name: '开场全景',
            desc: '电影感全景镜头，晨雾缭绕的江南石桥，主角身着素雅古装立于桥头远眺江面，远处青山如黛，柔和晨光，35mm 胶片质感',
            model: '',
            image: '',
          },
          {
            id: 's2',
            name: '人物特写',
            desc: '电影感特写镜头，主角面容清晰，微风轻拂发丝与衣领，眼神沉静坚定，暖金色侧逆光勾勒轮廓，浅景深虚化背景',
            model: '',
            image: '',
          },
          {
            id: 's3',
            name: '高潮定格',
            desc: '戏剧感中景镜头，暮色与暖灯交织，主角在书案前挥毫落笔，衣袖微扬，丁达尔光影，电影级构图与质感',
            model: '',
            image: '',
          },
        ]),
      },
    ],
  },

  'canvas-storyboard': {
    kind: 'canvas-storyboard',
    title: '分镜-canvas',
    typeName: 'CanvasStoryboard',
    category: 'generate',
    icon: Film,
    description:
      '基于 Motion Canvas 的代码动效分镜工作台：将视频拆解为多个独立 Motion Canvas 2D 分镜，支持单分镜预览/编辑、AI 对话编写与修改动效，最终统一合成独立 HTML 或 MP4 视频。',
    width: 860,
    inputs: [
      { id: 'tools', label: '工具', type: 'TOOL', optional: true, multiple: true, placement: 'top' },
      { id: 'script', label: '文案', type: 'TEXT', optional: true },
      { id: 'prompt', label: '分镜提示词', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'HTML', label: 'HTML', type: 'HTML' },
      { id: 'VIDEO', label: '视频', type: 'VIDEO' },
    ],
    widgets: [
      { key: 'sessionsJson', label: '会话列表', kind: 'text', default: '' },
      { key: 'activeSessionId', label: '当前会话', kind: 'text', default: '' },
      { key: 'textModel', label: '分镜模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'resolution', label: '分辨率', kind: 'text', default: '1920x1080' },
      { key: 'fps', label: '帧率', kind: 'number', default: 30, min: 10, max: 60, step: 1 },
      { key: 'subtitleGapMs', label: '字幕间隔(ms)', kind: 'number', default: 200, min: 0, max: 5000, step: 50 },
      { key: 'items', label: '分镜列表', kind: 'textarea', rows: 4, default: '' },
      { key: 'bgmUrl', label: '背景音乐', kind: 'text', default: '' },
      { key: 'bgmVolume', label: 'BGM 音量', kind: 'number', default: 0.22, min: 0, max: 1, step: 0.05 },
      { key: 'sfxVolume', label: '音效音量', kind: 'number', default: 0.6, min: 0, max: 1, step: 0.05 },
      { key: 'htmlUrl', label: 'HTML 缓存', kind: 'text', default: '' },
      { key: 'videoUrl', label: '视频缓存', kind: 'text', default: '' },
      { key: 'toolNotes', label: '工具备注', kind: 'textarea', rows: 2, default: '{}' },
    ],
  },

  'video-read': {
    kind: 'video-read',
    title: '读视频',
    typeName: 'VideoRead',
    category: 'generate',
    icon: ScanEye,
    description:
      '参考 dsh-see-now 的视频阅读技能组件：按场景变化量自适应抽帧并拼成 42px 对齐宫格图，交给视觉模型做带时间码的视频理解；支持作为 ReAct 技能连入智能体，并按时间码精看任意单帧。',
    width: 356,
    inputs: [
      { id: 'video', label: '视频', type: 'VIDEO', optional: true },
      { id: 'prompt', label: '分析要求', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'TEXT', label: '视频理解', type: 'TEXT' },
      { id: 'SHEETS', label: '宫格图集', type: 'TEXT' },
      { id: 'VIDEO_READ_TOOL', label: '读视频技能', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'model', label: '视觉模型', kind: 'model', modelKind: 'text', default: '' },
      {
        key: 'prompt',
        label: '分析提示词',
        kind: 'textarea',
        rows: 2,
        default: '请按时间线拆解这个视频的核心画面、场景切换与关键信息，尽量标注对应时间码。',
      },
      { key: 'sheetsJson', label: '宫格缓存', kind: 'text', default: '[]' },
    ],
  },

  'subtitle-asr': {
    kind: 'subtitle-asr',
    title: '字幕识别',
    typeName: 'SubtitleAsr',
    category: 'generate',
    icon: Captions,
    description:
      '使用本机 faster-whisper（CUDA 显卡加速）识别视频或音频字幕，输出 SRT、纯文本与时间轴分段；可作为工具连入智能体或 ReAct。',
    width: 340,
    inputs: [
      { id: 'media', label: '视频/音频', type: 'MEDIA', optional: true },
      { id: 'prompt', label: '提示词', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'SRT', label: 'SRT 字幕', type: 'TEXT' },
      { id: 'TEXT', label: '纯文本', type: 'TEXT' },
      { id: 'SEGMENTS', label: '分段 JSON', type: 'TEXT' },
      { id: 'SUBTITLE_ASR_TOOL', label: '字幕识别工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      {
        key: 'model',
        label: 'Whisper 模型',
        kind: 'select',
        default: 'small',
        options: ['tiny', 'base', 'small', 'medium', 'large-v3-turbo', 'large-v3'],
      },
      {
        key: 'language',
        label: '识别语言',
        kind: 'select',
        default: 'auto',
        options: ['auto', 'zh', 'en', 'ja', 'ko', 'yue'],
      },
      { key: 'srtText', label: 'SRT 缓存', kind: 'textarea', rows: 2, default: '' },
      { key: 'segmentsJson', label: '分段缓存', kind: 'text', default: '[]' },
      { key: 'metaJson', label: '元信息', kind: 'text', default: '' },
    ],
  },

  'video-download': {
    kind: 'video-download',
    title: '视频下载',
    typeName: 'VideoDownload',
    category: 'transform',
    icon: Download,
    description: '基于 ReAct 智能体的视频下载组件：输入视频网页或直链，自主解析（yt-dlp / 网页提取 / HLS / 外接工具）并下载输出本地视频。',
    width: 340,
    inputs: [
      { id: 'url', label: '链接', type: 'TEXT', optional: true },
      { id: 'tools', label: '工具', type: 'TOOL', optional: true, multiple: true, placement: 'top' },
    ],
    outputs: [
      { id: 'VIDEO', label: '视频', type: 'VIDEO' },
      { id: 'META', label: '元信息', type: 'TEXT' },
    ],
    widgets: [
      { key: 'url', label: '视频链接', kind: 'text', default: '', placeholder: '粘贴视频网页链接或直链（连入「链接」端口时优先使用上游）' },
      { key: 'model', label: '执行模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'maxSteps', label: '最大步数', kind: 'number', default: 200, min: 2, max: 500, step: 1 },
      { key: 'quality', label: '画质偏好', kind: 'select', default: 'best', options: ['best', '1080p', '720p'] },
    ],
  },

  'video-editor': {
    kind: 'video-editor',
    title: '视频剪辑',
    typeName: 'VideoEditor',
    category: 'transform',
    icon: Scissors,
    description: '专业多轨视频剪辑工作台：WebAV 60fps 实时画布拖拽缩放、音频波形时间轴与本机 FFmpeg 高质量导出。',
    width: 340,
    inputs: [
      { id: 'media', label: '素材/分镜', type: 'MEDIA', optional: true, multiple: true },
      { id: 'audio', label: '配音/BGM', type: 'AUDIO', optional: true, multiple: true },
    ],
    outputs: [{ id: 'VIDEO', label: '视频', type: 'VIDEO' }],
    widgets: [
      {
        key: 'project',
        label: '剪辑工程',
        kind: 'textarea',
        rows: 3,
        default: '{"version":1,"width":1080,"height":1920,"fps":30,"bgColor":"#000000","clips":[]}',
      },
    ],
  },

  ...PUBLISH_NODE_DEFS,
  ...SEARCH_NODE_DEFS,
  ...PREVIEW_WORK_NODE_DEFS,

  'material-list': {
    kind: 'material-list',
    title: '素材列表',
    typeName: 'MaterialList',
    category: 'input',
    icon: FolderOpen,
    description: '弹窗浏览本地素材工作台（material.db），按类型与标签筛选并勾选素材输出给下游，也可作为 ReAct 工具连入智能体。',
    width: 620,
    inputs: [],
    outputs: [
      { id: 'OUT', label: '素材', type: 'MEDIA' },
      { id: 'TEXT', label: '素材清单', type: 'TEXT' },
      { id: 'MATERIAL_TOOL', label: '素材工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'selectedAssets', label: '已选素材', kind: 'text', default: '[]' },
    ],
  },

  'material-extract': {
    kind: 'material-extract',
    title: '素材提取',
    typeName: 'MaterialExtract',
    category: 'generate',
    icon: FileSearch,
    description: '配置具备 MCP 能力的 AI（如 DSH），根据提示词调用 mcp__material__* 工具检索并返回相关素材，也可作为 ReAct 工具连入智能体。',
    width: 304,
    inputs: [
      { id: 'prompt', label: '需求/文案', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'TEXT', label: '提取结果', type: 'TEXT' },
      { id: 'MATERIAL_TOOL', label: '提取工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'agentModel', label: '执行 AI（MCP）', kind: 'model', modelKind: 'text', default: '' },
      { key: 'limit', label: '条数', kind: 'number', default: 10, min: 1, max: 50, step: 1 },
      { key: 'prompt', label: '提取提示词', kind: 'textarea', rows: 3, default: '', placeholder: '描述需要找的素材类型、主题、标签或用途…' },
      { key: 'timeoutSec', label: '超时(秒)', kind: 'number', default: 180, min: 0, max: 3600, step: 30 },
    ],
  },

  'material-save': {
    kind: 'material-save',
    title: '素材存入',
    typeName: 'MaterialSave',
    category: 'output',
    icon: FolderPlus,
    description: '配置具备 MCP 能力的 AI（如 DSH），根据提示词调用 mcp__material__* 工具将素材超链接与元数据存入素材库，也可作为 ReAct 工具连入智能体。',
    width: 304,
    inputs: [
      { id: 'media', label: '素材链接/文件', type: 'MEDIA', optional: true },
      { id: 'content', label: '素材信息/文案', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'TEXT', label: '存入结果', type: 'TEXT' },
      { id: 'MATERIAL_TOOL', label: '存入工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'agentModel', label: '执行 AI（MCP）', kind: 'model', modelKind: 'text', default: '' },
      { key: 'prompt', label: '存入提示词', kind: 'textarea', rows: 3, default: '', placeholder: '描述入库规则、标签归类与命名规范…' },
      { key: 'timeoutSec', label: '超时(秒)', kind: 'number', default: 180, min: 0, max: 3600, step: 30 },
    ],
  },

  'task-list': {
    kind: 'task-list',
    title: '任务列表',
    typeName: 'TaskList',
    category: 'transform',
    icon: ListTodo,
    description: '持久化任务调度表（支持开始时间、截止时间、前置任务依赖、输入输出 JSON 与状态流转），可独立管理也可作为 ReAct 工具连入智能体。',
    width: 780,
    inputs: [],
    outputs: [
      { id: 'JSON', label: '任务 JSON', type: 'TEXT' },
      { id: 'TASK_TOOL', label: '任务工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'tableName', label: '任务表名', kind: 'text', default: '' },
      { key: 'stateFilter', label: '状态筛选', kind: 'text', default: 'all' },
      { key: 'taskRev', label: '同步版本', kind: 'text', default: '' },
    ],
  },

  'text-tree': {
    kind: 'text-tree',
    title: '文本树',
    typeName: 'TextTree',
    category: 'generate',
    icon: ListTree,
    description: '树形结构长文本创作与管理，每个节点支持 Markdown 预览、独立/级联锁定与 AI 重新生成，输出完整 Markdown 文档。',
    width: 560,
    inputs: [
      { id: 'prompt', label: '提示词', type: 'TEXT', optional: true },
      { id: 'context', label: '参考内容', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'TEXT', label: 'Markdown', type: 'TEXT' },
      { id: 'JSON', label: '树 JSON', type: 'TEXT' },
      { id: 'TEXT_TREE_TOOL', label: '文本树工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'model', label: '生成模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'treeJson', label: '树数据', kind: 'text', default: '[]' },
    ],
  },

  'skill-ref': {
    kind: 'skill-ref',
    title: 'Skill 技能',
    typeName: 'SkillRef',
    category: 'input',
    icon: BookOpen,
    description: '从 SKILL 库勾选一个或多个技能挂载到智能体（自动注入 SKILL.md 规范并支持按需读取 references/scripts 资源）。',
    width: 300,
    inputs: [],
    outputs: [
      { id: 'TEXT', label: '技能指令', type: 'TEXT' },
      { id: 'SKILL_TOOL', label: '技能工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'skillsDir', label: '技能目录', kind: 'text', default: '' },
      { key: 'selectedSkillIds', label: '已选技能', kind: 'text', default: '[]' },
    ],
  },

  'wechat-ilink': {
    kind: 'wechat-ilink',
    title: '微信接入',
    typeName: 'WechatIlink',
    category: 'transform',
    icon: WechatIcon,
    description: '基于微信 iLink Bot API 扫码绑定个人微信，支持消息拉取与回复发送。',
    width: 316,
    inputs: [
      { id: 'text', label: '发送文本', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'TEXT', label: '收到消息', type: 'TEXT' },
    ],
    widgets: [
      { key: 'baseUrl', label: '网关地址', kind: 'text', default: 'https://ilinkai.weixin.qq.com' },
      { key: 'accountKey', label: '绑定键', kind: 'text', default: '' },
    ],
  },

  'api-request': {
    kind: 'api-request',
    title: 'API 请求',
    typeName: 'ApiRequest',
    category: 'transform',
    icon: Webhook,
    description: '通用 HTTP API 请求节点：支持自定义方法、请求头、密钥注入、JSON 字段提取以及多条并发池执行。',
    width: 316,
    inputs: [
      { id: 'data', label: '数据', type: 'MEDIA', optional: true, multiple: true },
    ],
    outputs: [
      { id: 'JSON', label: '响应 JSON', type: 'TEXT' },
      { id: 'API_TOOL', label: 'API 工具', type: 'TOOL', placement: 'top' },
      { id: 'VISUAL_CONFIG', label: '表格配置', type: 'CONFIG', placement: 'top' },
    ],
    widgets: [
      { key: 'method', label: '方法', kind: 'select', default: 'GET', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
      { key: 'url', label: '请求地址', kind: 'text', default: '', placeholder: 'https://api.example.com/v1/...（支持 {{item}}）' },
      { key: 'queryParams', label: 'Query 参数', kind: 'textarea', rows: 2, default: '' },
      { key: 'headerRows', label: '请求头列表', kind: 'textarea', rows: 2, default: '' },
      { key: 'bodyType', label: 'Body 类型', kind: 'select', default: 'none', options: ['none', 'json', 'form', 'raw'] },
      { key: 'formRows', label: 'Form 字段', kind: 'textarea', rows: 2, default: '' },
      { key: 'concurrency', label: '并发数', kind: 'number', default: 1, min: 1, max: 20, step: 1 },
      { key: 'batchMode', label: '批量模式', kind: 'select', default: 'auto', options: ['auto', 'single'] },
      { key: 'timeoutSec', label: '超时(秒)', kind: 'number', default: 30, min: 1, max: 600, step: 5 },
      { key: 'headers', label: '请求头', kind: 'textarea', rows: 2, default: '', placeholder: 'JSON 或每行 Key: Value（支持 {{SECRET}}）' },
      { key: 'body', label: '请求体', kind: 'textarea', rows: 3, default: '', placeholder: 'JSON 或文本（支持 {{item}} / {{body}}）' },
      { key: 'extractPath', label: '提取路径', kind: 'text', default: '', placeholder: '可选，如 data.url 或 choices.0.message.content' },
    ],
  },

  'api-filter': {
    kind: 'api-filter',
    title: '筛选 API 数据',
    typeName: 'ApiFilter',
    category: 'transform',
    icon: Filter,
    description: 'ReAct 智能数据筛选节点：把连入的 API 请求组件作为工具自主调用（支持多页翻页），按外部输入的筛选要求保留符合条件的数据。',
    width: 348,
    inputs: [
      { id: 'apiTool', label: 'API 工具', type: 'TOOL', optional: true, multiple: true, placement: 'top' },
      { id: 'criteria', label: '筛选要求', type: 'TEXT' },
    ],
    outputs: [
      { id: 'JSON', label: '筛选 JSON', type: 'TEXT' },
      { id: 'VISUAL_CONFIG', label: '表格配置', type: 'CONFIG', placement: 'top' },
    ],
    widgets: [
      { key: 'model', label: '判断模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'apiDoc', label: 'API 调用说明', kind: 'textarea', rows: 3, default: '', placeholder: '例如：分页参数为 page（从 1 开始）或 cursor（取上一页 data.cursor），当 has_more 为 false 时停止' },
      { key: 'maxKeep', label: '最多保留', kind: 'number', default: 0, min: 0, max: 500, step: 1 },
      { key: 'maxSteps', label: '最大轮次', kind: 'number', default: 200, min: 2, max: 500, step: 1 },
      { key: 'visualConfig', label: '视图配置', kind: 'textarea', rows: 2, default: '' },
    ],
  },

  'ego-skill': {
    kind: 'ego-skill',
    title: 'Ego 技能',
    typeName: 'EgoSkill',
    category: 'input',
    icon: Globe,
    description: 'Ego 浏览器技能包：连入 ReAct 节点的「工具」端口后，自动注入本机 ego-browser 指南并赋予 ReAct 操控已登录 Ego 浏览器的能力。',
    width: 268,
    inputs: [],
    outputs: [
      { id: 'EGO', label: 'Ego 工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'timeoutSec', label: '单步超时(秒)', kind: 'number', default: 60, min: 10, max: 300, step: 10 },
      { key: 'note', label: '补充说明', kind: 'textarea', rows: 2, default: '', placeholder: '可选：补充常用网址、账号偏好或操作约束…' },
    ],
  },

  agent: {
    kind: 'agent',
    title: 'ReAct',
    typeName: 'Agent',
    category: 'generate',
    icon: Bot,
    description: '通用 ReAct 循环节点：支持同时连入多个文本、图片、视频、音频或文件作为多元输入，并挂载任意工具/技能自主推理执行。',
    width: 312,
    inputs: [
      { id: 'tools', label: '工具', type: 'TOOL', optional: true, multiple: true, placement: 'top' },
      { id: 'prompt', label: '多元输入', type: 'MEDIA', multiple: true },
    ],
    outputs: [
      { id: 'TEXT', label: '输出', type: 'TEXT' },
      { id: 'OUT', label: '结果', type: 'MEDIA' },
    ],
    widgets: [
      { key: 'model', label: '执行模型', kind: 'model', modelKind: 'text', default: '' },
    ],
  },

  'chat-agent': {
    kind: 'chat-agent',
    title: '智能体',
    typeName: 'SmartAgent',
    category: 'generate',
    icon: MessageSquare,
    description: '基于 ReAct 的多轮对话智能体：内置对话框，每次对话触发 ReAct 工具循环，支持多会话切换、清空与 AI 压缩聊天记录；可连入记忆、Python、API、Ego、JSON 预览等工具。',
    width: 440,
    inputs: [
      { id: 'tools', label: '工具', type: 'TOOL', optional: true, multiple: true, placement: 'top' },
      { id: 'prompt', label: '多元输入', type: 'MEDIA', optional: true, multiple: true },
    ],
    outputs: [],
    widgets: [
      { key: 'model', label: '执行模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'sessionsJson', label: '会话数据', kind: 'textarea', rows: 2, default: '[]' },
      { key: 'activeSessionId', label: '当前会话', kind: 'text', default: '' },
    ],
  },

  'agent-memory': {
    kind: 'agent-memory',
    title: '记忆',
    typeName: 'AgentMemory',
    category: 'input',
    icon: BookOpen,
    description: '可连入 ReAct 的多条 Markdown 记忆列表：支持设置记忆条数与每条字数上限，ReAct 可新建/编辑/删除，用户可单独锁定某条记忆防止被修改。',
    width: 328,
    inputs: [],
    outputs: [
      { id: 'MEMORY', label: '记忆工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'writePrompt', label: '写入提示词', kind: 'textarea', rows: 2, default: '', placeholder: '规定智能体写入/更新记忆时应遵循的格式、重点或禁忌…' },
      { key: 'items', label: '记忆列表', kind: 'textarea', rows: 4, default: '[]' },
      { key: 'maxItems', label: '条数上限', kind: 'number', default: 20, min: 0, max: 500, step: 5 },
      { key: 'maxChars', label: '每条字数上限', kind: 'number', default: 500, min: 0, max: 50000, step: 100 },
    ],
  },

  'system-prompt': {
    kind: 'system-prompt',
    title: '系统提示词',
    typeName: 'SystemPrompt',
    category: 'input',
    icon: ScrollText,
    description: '作为工具连入 ReAct 或智能体顶部「工具」口，自动将该系统提示词同步注入到智能体的 System Prompt 中。',
    width: 312,
    inputs: [],
    outputs: [
      { id: 'SYSTEM_PROMPT', label: '系统提示词', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      {
        key: 'content',
        label: '系统提示词',
        kind: 'textarea',
        rows: 6,
        default: '',
        placeholder: '输入角色设定、回复规范、输出格式或行为约束…',
      },
    ],
  },

  'python-scripts': {
    kind: 'python-scripts',
    title: 'Python 脚本',
    typeName: 'PythonScripts',
    category: 'transform',
    icon: Terminal,
    description: '可连入智能体的 Python 脚本工具箱：展示可用脚本列表，智能体可自主创建、维护并执行脚本；锁定后仅可执行不可修改。',
    width: 328,
    inputs: [],
    outputs: [
      { id: 'SCRIPTS', label: '脚本工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'scriptsDir', label: '脚本目录', kind: 'text', default: '', placeholder: '留空使用全局设置目录' },
      { key: 'scripts', label: '脚本列表', kind: 'textarea', rows: 4, default: '[]' },
    ],
  },

  'git-repo': {
    kind: 'git-repo',
    title: 'Git 版本管理',
    typeName: 'GitRepo',
    category: 'transform',
    icon: GitBranch,
    description: '连入「分镜-canvas」顶部工具口后，可将所有分镜 TSX 代码与字幕配置同步到本地 Git 仓库，支持一键提交版本、查看变更与任意历史回滚。',
    width: 300,
    inputs: [],
    outputs: [
      { id: 'GIT', label: 'Git 工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'repoDir', label: '仓库目录', kind: 'text', default: '', placeholder: '留空自动创建本地 Git 仓库' },
      { key: 'branch', label: '分支', kind: 'text', default: 'main' },
    ],
  },

  'douyin-cli': {
    kind: 'douyin-cli',
    title: '抖音开放 CLI',
    typeName: 'DouyinCli',
    category: 'input',
    icon: Music2,
    description:
      '抖音开放 CLI 工具组件：连入 ReAct / 智能体的「工具」端口后，即可查询自己的作品列表、解析作品文本、查询收藏作品（需先在「设置 → 工具 CLI」安装并扫码登录）。',
    width: 268,
    inputs: [],
    outputs: [
      { id: 'DOUYIN', label: '抖音工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'note', label: '补充说明', kind: 'textarea', rows: 2, default: '', placeholder: '可选：补充查询偏好或使用约束…' },
    ],
  },

  'vector-kb': {
    kind: 'vector-kb',
    title: '向量知识库',
    typeName: 'VectorKB',
    category: 'input',
    icon: Database,
    description: '基于本地 SQLite 的轻量向量知识库：支持文档导入、自动分块、本地免配置向量或在线 Embedding 语义检索，连入 ReAct / 智能体即可作为知识库工具使用。',
    width: 340,
    inputs: [
      { id: 'query', label: '查询文本', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'KB_TOOL', label: '知识库工具', type: 'TOOL', placement: 'top' },
      { id: 'TEXT', label: '检索结果', type: 'TEXT' },
    ],
    widgets: [
      { key: 'kbId', label: '库 ID', kind: 'text', default: '' },
      { key: 'embedMode', label: '向量模式', kind: 'select', default: 'local', options: ['local', 'api'] },
      { key: 'embedProviderId', label: '向量服务商', kind: 'text', default: '' },
      { key: 'embedBaseUrl', label: 'API 地址', kind: 'text', default: '' },
      { key: 'embedApiKeyEnv', label: '密钥名', kind: 'text', default: '' },
      { key: 'embedModel', label: 'Embedding 模型', kind: 'text', default: 'text-embedding-3-small' },
      { key: 'topK', label: 'Top-K', kind: 'number', default: 5, min: 1, max: 20, step: 1 },
      { key: 'chunkSize', label: '分块字数', kind: 'number', default: 500, min: 100, max: 4000, step: 100 },
    ],
  },

  'prompt-template': {
    kind: 'prompt-template',
    title: '提示词模板',
    typeName: 'PromptTemplate',
    category: 'transform',
    icon: Braces,
    description: '支持接入多个上游文本，用 {{节点名}} 引用对应节点的输出。',
    width: 280,
    inputs: [{ id: 'text', label: '文本', type: 'TEXT', optional: true, multiple: true }],
    outputs: [{ id: 'TEXT', label: '文本', type: 'TEXT' }],
    widgets: [
      {
        key: 'template',
        label: '模板',
        kind: 'textarea',
        default: '{{输入}}，电影感，35mm，超高细节',
        rows: 3,
        hint: '支持接入多条连线，用 {{节点名}} 替换对应上游输出（也兼容 {{输入}}）',
      },
    ],
  },

  preview: {
    kind: 'preview',
    title: '预览',
    typeName: 'Preview',
    category: 'output',
    icon: Eye,
    description: '查看并透传任意图片、视频、语音或文本结果，配合锁定可作为工作流缓存节点。',
    width: 320,
    inputs: [{ id: 'in', label: '输入', type: 'MEDIA', optional: true }],
    outputs: [{ id: 'OUT', label: '输出', type: 'MEDIA' }],
    widgets: [],
  },

  'json-preview': {
    kind: 'json-preview',
    title: 'JSON 预览',
    typeName: 'JsonPreview',
    category: 'output',
    icon: Braces,
    description: '通用 JSON 可视化预览节点：支持表格视图（图片/Markdown/排序/列宽/AI 配置）、树形折叠与源码视图，支持表格配置双向同步与数据透传。',
    width: 380,
    inputs: [
      { id: 'in', label: '输入', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'OUT', label: '输出', type: 'TEXT' },
      { id: 'JSON_PREVIEW_TOOL', label: 'JSON 预览工具', type: 'TOOL', placement: 'top' },
      { id: 'VISUAL_CONFIG', label: '表格配置', type: 'CONFIG', placement: 'top' },
    ],
    widgets: [
      { key: 'visualConfig', label: '视图配置', kind: 'textarea', rows: 2, default: '' },
    ],
  },

  'save-file': {
    kind: 'save-file',
    title: '保存文件',
    typeName: 'SaveFile',
    category: 'output',
    icon: Save,
    description: '支持同时连入多种、多类型文件（视频/HTML/图片/音频/文本等），批量保存到全局或指定目录。',
    width: 260,
    inputs: [
      { id: 'files', label: '多媒体 / 文件', type: 'MEDIA', optional: true, multiple: true },
    ],
    outputs: [],
    widgets: [
      { key: 'directory', label: '保存目录', kind: 'text', default: '', placeholder: '留空使用全局保存目录' },
      {
        key: 'naming',
        label: '命名规则',
        kind: 'text',
        default: '{date}-{index}',
        placeholder: '{date}-{index}',
      },
    ],
  },

  group: {
    kind: 'group',
    title: '节点组',
    typeName: 'Group',
    category: 'transform',
    icon: Group,
    description: '把多个节点固定为一个分组，支持整体拖动与锁定位置。',
    width: 360,
    inputs: [],
    outputs: [],
    widgets: [],
  },
}

export const NODE_LIST: NodeDefinition[] = Object.values(NODE_DEFS).filter(
  (def) => def.kind !== 'group',
)

export const CATEGORY_ORDER: NodeCategory[] = ['input', 'generate', 'transform', 'output']

export function getDef(kind: NodeKind): NodeDefinition {
  return NODE_DEFS[kind]
}

export function defaultWidgets(kind: NodeKind): Record<string, string | number | boolean> {
  const def = NODE_DEFS[kind]
  return Object.fromEntries(def.widgets.map((w) => [w.key, w.default]))
}
