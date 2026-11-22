import {
  Braces,
  Eye,
  Film,
  Group,
  Image as ImageIcon,
  ImagePlus,
  Save,
  ScanEye,
  Sparkles,
  Type,
} from '@lucide/vue'
import type { NodeCategory, NodeDefinition, NodeKind, PortType } from '@/types/graph'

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
  FILE: '#81858c',
}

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

  storyboard: {
    kind: 'storyboard',
    title: '分镜',
    typeName: 'Storyboard',
    category: 'generate',
    icon: Film,
    description: '支持文本模型 ReAct 自动拆解分镜，并通过内循环连线生图组件统一或单条独立生图与预览。',
    width: 680,
    inputs: [
      { id: 'script', label: '文案', type: 'TEXT', optional: true },
      { id: 'prompt', label: '统一提示词', type: 'TEXT', optional: true },
    ],
    outputs: [],
    widgets: [
      { key: 'textModel', label: '分镜文本模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'imageConcurrency', label: '生图并发数', kind: 'slider', default: 5, min: 1, max: 20, step: 1 },
      { key: 'autoGenerateImage', label: '自动生图', kind: 'toggle', default: false },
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
    description: '查看并透传图片或文本结果，配合锁定可作为工作流缓存节点。',
    width: 320,
    inputs: [
      { id: 'image', label: '图片', type: 'IMAGE', optional: true },
      { id: 'text', label: '文本', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'IMAGE', label: '图片', type: 'IMAGE' },
      { id: 'TEXT', label: '文本', type: 'TEXT' },
    ],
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
