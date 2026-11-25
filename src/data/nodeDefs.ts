import {
  Braces,
  Eye,
  FileSearch,
  Film,
  Filter,
  FolderOpen,
  FolderPlus,
  Globe,
  Group,
  Image as ImageIcon,
  ImagePlus,
  Newspaper,
  Save,
  ScanEye,
  Scissors,
  Send,
  Sparkles,
  Type,
  Volume2,
  Webhook,
} from '@lucide/vue'
import type { NodeCategory, NodeDefinition, NodeKind, PortType } from '@/types/graph'
import { PUBLISH_PLATFORM_ICONS, SEARCH_PLATFORM_ICONS } from '@/components/icons/PlatformIcons'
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
  FILE: '#81858c',
  SYNC: '#22d3ee',
  ANY: '#adb2b8',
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
      description: `通过本地 Computer Use 智能体操作真实浏览器向「${p.platformName}」发布作品（自动串行防抢焦点）。`,
      width: 316,
      inputs: [
        { id: 'media', label: '视频/图片', type: 'ANY' as PortType, optional: true },
        { id: 'cover', label: '封面', type: 'IMAGE' as PortType, optional: true },
        { id: 'content', label: '文案', type: 'TEXT' as PortType, optional: true },
      ],
      outputs: [{ id: 'TEXT', label: '发布结果', type: 'TEXT' as PortType }],
      widgets: [
        { key: 'siteSessionId', label: '账号会话', kind: 'text' as const, default: '' },
        { key: 'agentModel', label: '执行智能体', kind: 'model' as const, modelKind: 'text' as const, default: '' },
        { key: 'publishMode', label: '发布策略', kind: 'select' as const, default: 'draft', options: ['draft', 'publish', 'schedule'] },
        { key: 'scheduleAt', label: '定时发布时间', kind: 'text' as const, default: '' },
        { key: 'title', label: '作品标题', kind: 'text' as const, default: '', placeholder: '留空则从文案自动提取' },
        { key: 'summary', label: '作品简介', kind: 'text' as const, default: '', placeholder: '留空则使用上游文案' },
        { key: 'tagGroups', label: '标签组', kind: 'text' as const, default: '' },
        { key: 'tags', label: '话题标签', kind: 'text' as const, default: '', placeholder: '#话题1 #话题2' },
        { key: 'extraPrompt', label: '额外发布指令', kind: 'textarea' as const, rows: 2, default: '', placeholder: '如：定时明天18点、勾选原创声明…' },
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
    outputs: [{ id: 'IMAGE', label: '图片', type: 'IMAGE' }],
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
    outputs: [{ id: 'AUDIO', label: '语音', type: 'AUDIO' }],
    widgets: [
      { key: 'ttsProvider', label: 'TTS 服务', kind: 'select', default: '', options: [] },
      { key: 'voice', label: '音色', kind: 'select', default: '', options: [] },
      { key: 'rate', label: '语速', kind: 'select', default: '', options: [] },
      { key: 'pitch', label: '音调', kind: 'select', default: '', options: [] },
    ],
  },

  storyboard: {
    kind: 'storyboard',
    title: '分镜',
    typeName: 'Storyboard',
    category: 'generate',
    icon: Film,
    description: '支持文本模型 ReAct 自动拆解分镜，并通过内循环连线生图组件统一或单条独立生图与预览。',
    width: 780,
    inputs: [
      { id: 'script', label: '文案', type: 'TEXT', optional: true },
      { id: 'prompt', label: '分镜提示词', type: 'TEXT', optional: true },
    ],
    outputs: [{ id: 'VIDEO', label: '视频', type: 'VIDEO' }],
    widgets: [
      { key: 'textModel', label: '分镜文本模型', kind: 'model', modelKind: 'text', default: '' },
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

  'news-fetch': {
    kind: 'news-fetch',
    title: '资讯抓取',
    typeName: 'NewsFetch',
    category: 'generate',
    icon: Newspaper,
    description: '先用规划模型生成待抓取资讯列表，再用抓取模型并发执行抓取，支持统一输出与单条独立输入/输出。',
    width: 720,
    inputs: [{ id: 'prompt', label: '提示词', type: 'TEXT', optional: true }],
    outputs: [{ id: 'TEXT', label: '全部资讯', type: 'TEXT' }],
    widgets: [
      { key: 'planModel', label: '列表规划模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'fetchModel', label: '统一抓取模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'fetchConcurrency', label: '抓取并发数', kind: 'slider', default: 5, min: 1, max: 20, step: 1 },
      { key: 'timeoutSec', label: '超时(秒)', kind: 'number', default: 300, min: 0, max: 3600, step: 30 },
      { key: 'autoFetch', label: '自动抓取', kind: 'toggle', default: true },
      {
        key: 'items',
        label: '资讯列表',
        kind: 'textarea',
        rows: 4,
        default: '[]',
      },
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
      { id: 'media', label: '素材/分镜', type: 'ANY', optional: true, multiple: true },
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

  'material-list': {
    kind: 'material-list',
    title: '素材列表',
    typeName: 'MaterialList',
    category: 'input',
    icon: FolderOpen,
    description: '弹窗浏览本地素材工作台（material.db），按类型与标签筛选并勾选素材输出给下游。',
    width: 288,
    inputs: [],
    outputs: [
      { id: 'OUT', label: '素材', type: 'ANY' },
      { id: 'TEXT', label: '素材清单', type: 'TEXT' },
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
    description: '配置具备 MCP 能力的 AI（如 DSH），根据提示词调用 mcp__material__* 工具检索并返回相关素材。',
    width: 304,
    inputs: [
      { id: 'prompt', label: '需求/文案', type: 'TEXT', optional: true },
    ],
    outputs: [{ id: 'TEXT', label: '提取结果', type: 'TEXT' }],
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
    description: '配置具备 MCP 能力的 AI（如 DSH），根据提示词调用 mcp__material__* 工具将素材超链接与元数据存入素材库。',
    width: 304,
    inputs: [
      { id: 'media', label: '素材链接/文件', type: 'ANY', optional: true },
      { id: 'content', label: '素材信息/文案', type: 'TEXT', optional: true },
    ],
    outputs: [{ id: 'TEXT', label: '存入结果', type: 'TEXT' }],
    widgets: [
      { key: 'agentModel', label: '执行 AI（MCP）', kind: 'model', modelKind: 'text', default: '' },
      { key: 'prompt', label: '存入提示词', kind: 'textarea', rows: 3, default: '', placeholder: '描述入库规则、标签归类与命名规范…' },
      { key: 'timeoutSec', label: '超时(秒)', kind: 'number', default: 180, min: 0, max: 3600, step: 30 },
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
      { id: 'data', label: '数据', type: 'ANY', optional: true, multiple: true },
    ],
    outputs: [
      { id: 'JSON', label: '响应 JSON', type: 'TEXT' },
      { id: 'VISUAL_CONFIG', label: '表格配置', type: 'SYNC' },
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
      { id: 'apiTool', label: 'API 工具', type: 'ANY', optional: true, multiple: true },
      { id: 'criteria', label: '筛选要求', type: 'TEXT' },
      { id: 'visualConfig', label: '表格配置', type: 'SYNC', optional: true },
    ],
    outputs: [
      { id: 'JSON', label: '筛选 JSON', type: 'TEXT' },
      { id: 'VISUAL_CONFIG', label: '表格配置', type: 'SYNC' },
    ],
    widgets: [
      { key: 'model', label: '判断模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'apiDoc', label: 'API 调用说明', kind: 'textarea', rows: 3, default: '', placeholder: '例如：分页参数为 page（从 1 开始）或 cursor（取上一页 data.cursor），当 has_more 为 false 时停止' },
      { key: 'maxKeep', label: '最多保留', kind: 'number', default: 0, min: 0, max: 500, step: 1 },
      { key: 'maxSteps', label: '最大轮次', kind: 'number', default: 15, min: 2, max: 50, step: 1 },
      { key: 'visualConfig', label: '视图配置', kind: 'textarea', rows: 2, default: '' },
    ],
  },

  'ego-agent': {
    kind: 'ego-agent',
    title: 'Ego 浏览器 Agent',
    typeName: 'EgoAgent',
    category: 'generate',
    icon: Globe,
    description: '内置 ego-browser 技能包的 ReAct 浏览器 Agent：直接用在线模型自主操控本机已登录的 Ego 浏览器完成网页抓取、填表、发布等任务，无需外部 CLI。',
    width: 336,
    inputs: [
      { id: 'data', label: '输入数据', type: 'ANY', optional: true, multiple: true },
    ],
    outputs: [
      { id: 'TEXT', label: '执行结果', type: 'TEXT' },
      { id: 'OUT', label: '输出', type: 'ANY' },
    ],
    widgets: [
      { key: 'model', label: '执行模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'startUrl', label: '起始网址', kind: 'text', default: '', placeholder: '可选，如 https://www.xiaohongshu.com' },
      { key: 'prompt', label: '任务指令', kind: 'textarea', rows: 4, default: '', placeholder: '描述要让 Ego 浏览器完成的任务，可用 {{节点名}} 引用上游数据…' },
      { key: 'maxSteps', label: '最大步数', kind: 'number', default: 15, min: 2, max: 50, step: 1 },
      { key: 'timeoutSec', label: '单步超时(秒)', kind: 'number', default: 60, min: 10, max: 300, step: 10 },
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
    inputs: [{ id: 'in', label: '输入', type: 'ANY', optional: true }],
    outputs: [{ id: 'OUT', label: '输出', type: 'ANY' }],
    widgets: [],
  },

  'save-file': {
    kind: 'save-file',
    title: '保存文件',
    typeName: 'SaveFile',
    category: 'output',
    icon: Save,
    description: '把结果保存到本地目录。',
    width: 252,
    inputs: [
      { id: 'image', label: '图片', type: 'IMAGE', optional: true },
      { id: 'video', label: '视频', type: 'VIDEO', optional: true },
      { id: 'audio', label: '语音', type: 'AUDIO', optional: true },
      { id: 'text', label: '文本', type: 'TEXT', optional: true },
    ],
    outputs: [],
    widgets: [
      { key: 'directory', label: '目录', kind: 'text', default: '~/CreateFlow', placeholder: '~/CreateFlow' },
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
