import { Eye, Send } from '@lucide/vue'
import {
  PREVIEW_WORK_PLATFORM_ICONS,
  PUBLISH_PLATFORM_ICONS,
  SEARCH_PLATFORM_ICONS,
} from '@/components/icons/PlatformIcons'
import type { NodeCategory, NodeDefinition, PortType } from '@/types/graph'
import { PREVIEW_WORK_PLATFORMS, type PreviewWorkNodeKind } from '../previewWorkPlatforms'
import { PUBLISH_PLATFORMS, type PublishNodeKind } from '../publishPlatforms'
import { SEARCH_PLATFORMS, type SearchNodeKind } from '../searchPlatforms'

export const PUBLISH_NODE_DEFS: Record<PublishNodeKind, NodeDefinition> = Object.fromEntries(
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

export const SEARCH_NODE_DEFS: Record<SearchNodeKind, NodeDefinition> = Object.fromEntries(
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

export const PREVIEW_WORK_NODE_DEFS = Object.fromEntries(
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
