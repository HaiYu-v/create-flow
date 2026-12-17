import type { Component } from 'vue'
import {
  Bot,
  Brain,
  Clapperboard,
  Eye,
  FolderKanban,
  Puzzle,
  Search,
  Send,
  Sparkles,
  Type,
  Wand2,
  Webhook,
  Wrench,
} from '@lucide/vue'
import { NODE_DEFS, NODE_LIST } from '@/data/nodeDefs'
import { PREVIEW_WORK_PLATFORMS } from '@/data/previewWorkPlatforms'
import { PUBLISH_PLATFORMS } from '@/data/publishPlatforms'
import { SEARCH_PLATFORMS } from '@/data/searchPlatforms'
import type { NodeKind } from '@/types/graph'
import type { MenuItem } from '@/types/menu'

export interface NodeMenuTreeItem {
  id: string
  label: string
  icon: Component
  kind?: NodeKind
  searchable?: boolean
  children?: NodeMenuTreeItem[]
}

/**
 * 构建与工作台画布右键「添加节点」完全一致的菜单树结构。
 * 供工作台右键菜单与「节点库」左侧目录树共用，保持 100% 一致。
 */
export function buildNodeMenuTree(): NodeMenuTreeItem[] {
  const inputKinds: NodeKind[] = ['text-input', 'image-input']
  const aiGenKinds: NodeKind[] = ['text-to-image', 'text-to-text', 'text-to-audio', 'image-to-text']
  const agentCoreKinds: NodeKind[] = [
    'chat-agent',
    'goal-agent',
    'agent',
    'quality-judge',
    'data-filter',
    'prompt-tuner',
  ]
  const agentMemoryKinds: NodeKind[] = [
    'system-prompt',
    'agent-memory',
    'vector-kb',
    'text-tree',
    'skill-ref',
  ]
  const agentMediaKinds: NodeKind[] = [
    'video-read',
    'media-capture',
    'ffmpeg-skill',
    'sfx-skill',
    'subtitle-asr',
  ]
  const agentToolKinds: NodeKind[] = [
    'tool-manager',
    'python-scripts',
    'shell-cli',
    'git-repo',
    'project-read',
    'ego-skill',
    'web-search',
    'jev-judge',
  ]
  const agentKinds: NodeKind[] = [
    ...agentCoreKinds,
    ...agentMemoryKinds,
    ...agentMediaKinds,
    ...agentToolKinds,
  ]
  const apiKinds: NodeKind[] = ['api-request', 'api-filter', 'wechat-ilink']
  const previewKinds: NodeKind[] = ['preview', 'json-preview']
  const materialKinds: NodeKind[] = ['material-list', 'material-extract', 'material-save']
  const specialKinds = new Set<NodeKind>([
    'storyboard',
    'canvas-storyboard',
    'card-list',
    'canvas-editor',
    'director-timeline',
    'video-editor',
    'video-download',
    'douyin-cli',
  ])
  const publishKinds = new Set<NodeKind>(PUBLISH_PLATFORMS.map((p) => p.kind))
  const searchKinds = new Set<NodeKind>(SEARCH_PLATFORMS.map((p) => p.kind))
  const previewWorkKinds = new Set<NodeKind>(PREVIEW_WORK_PLATFORMS.map((p) => p.kind))

  const groupedKinds = new Set<NodeKind>([
    ...inputKinds,
    ...aiGenKinds,
    ...agentKinds,
    ...apiKinds,
    ...previewKinds,
    ...materialKinds,
    ...specialKinds,
    ...publishKinds,
    ...searchKinds,
    ...previewWorkKinds,
  ])

  const remainingDefs = NODE_LIST.filter(
    (def) => !groupedKinds.has(def.kind) && !def.kind.startsWith('plugin:'),
  )
  const pluginDefs = NODE_LIST.filter((def) => def.kind.startsWith('plugin:'))
  const pluginGroups: Record<string, typeof pluginDefs> = {}
  for (const def of pluginDefs) {
    const groupName = def.pluginName || def.typeName || '插件'
    if (!pluginGroups[groupName]) pluginGroups[groupName] = []
    pluginGroups[groupName]!.push(def)
  }

  const pluginTreeItem: NodeMenuTreeItem[] =
    pluginDefs.length > 0
      ? [
          {
            id: 'group-plugins',
            label: '插件组件',
            icon: Puzzle,
            children: Object.entries(pluginGroups).map(([pluginName, defs]) => ({
              id: `plugin-group:${pluginName}`,
              label: pluginName,
              icon: Puzzle,
              children: defs.map((def) => ({
                id: `add:${def.kind}`,
                label: def.title,
                icon: def.icon,
                kind: def.kind,
              })),
            })),
          },
        ]
      : []

  const toLeafItems = (kinds: NodeKind[]): NodeMenuTreeItem[] =>
    kinds
      .map((k) => NODE_DEFS[k])
      .filter((def): def is NonNullable<typeof def> => Boolean(def))
      .map((def) => ({
        id: `add:${def.kind}`,
        label: def.title,
        icon: def.icon,
        kind: def.kind,
      }))

  const specialDefs = NODE_LIST.filter((def) => specialKinds.has(def.kind))
  const publishDefs = PUBLISH_PLATFORMS.map((p) => NODE_DEFS[p.kind]).filter(Boolean)
  const searchDefs = SEARCH_PLATFORMS.map((p) => NODE_DEFS[p.kind]).filter(Boolean)
  const previewWorkDefs = PREVIEW_WORK_PLATFORMS.map((p) => NODE_DEFS[p.kind]).filter(Boolean)

  return [
    { id: 'group-inputs', label: '输入组件', icon: Type, children: toLeafItems(inputKinds) },
    { id: 'group-ai-gen', label: 'AI 生成', icon: Wand2, children: toLeafItems(aiGenKinds) },
    {
      id: 'group-agent',
      label: '智能体',
      icon: Bot,
      children: [
        { id: 'agent-core', label: '智能体核心', icon: Bot, children: toLeafItems(agentCoreKinds) },
        {
          id: 'agent-memory-group',
          label: '记忆与知识',
          icon: Brain,
          children: toLeafItems(agentMemoryKinds),
        },
        {
          id: 'agent-media-group',
          label: '视频与媒体',
          icon: Clapperboard,
          children: toLeafItems(agentMediaKinds),
        },
        {
          id: 'agent-tool-group',
          label: '工具与执行',
          icon: Wrench,
          children: toLeafItems(agentToolKinds),
        },
      ],
    },
    { id: 'group-api', label: 'API', icon: Webhook, children: toLeafItems(apiKinds) },
    { id: 'group-preview', label: '预览', icon: Eye, children: toLeafItems(previewKinds) },
    ...remainingDefs.map((def) => ({
      id: `add:${def.kind}`,
      label: def.title,
      icon: def.icon,
      kind: def.kind,
    })),
    {
      id: 'material-management',
      label: '素材管理',
      icon: FolderKanban,
      children: toLeafItems(materialKinds),
    },
    ...pluginTreeItem,
    {
      id: 'special-components',
      label: '特殊组件',
      icon: Sparkles,
      searchable: true,
      children: [
        ...specialDefs.map((def) => ({
          id: `add:${def.kind}`,
          label: def.title,
          icon: def.icon,
          kind: def.kind,
        })),
        {
          id: 'special-search',
          label: '搜索作品',
          icon: Search,
          children: searchDefs.map((def) => ({
            id: `add:${def.kind}`,
            label: def.title,
            icon: def.icon,
            kind: def.kind,
          })),
        },
        {
          id: 'special-publish',
          label: '发布作品',
          icon: Send,
          children: publishDefs.map((def) => ({
            id: `add:${def.kind}`,
            label: def.title,
            icon: def.icon,
            kind: def.kind,
          })),
        },
        {
          id: 'special-preview-work',
          label: '作品预览',
          icon: Eye,
          children: previewWorkDefs.map((def) => ({
            id: `add:${def.kind}`,
            label: def.title,
            icon: def.icon,
            kind: def.kind,
          })),
        },
      ],
    },
  ]
}

/** 转为右键菜单 ContextMenu 所需的 MenuItem 结构 */
export function nodeMenuTreeToContextItems(items: NodeMenuTreeItem[]): MenuItem[] {
  return items.map((item) => ({
    id: item.id,
    label: item.label,
    icon: item.icon,
    ...(item.searchable ? { searchable: true } : {}),
    ...(item.children ? { children: nodeMenuTreeToContextItems(item.children) } : {}),
  }))
}

/** 递归收集子树下全部节点类型（去重并保持菜单顺序） */
export function collectKindsFromTree(items: NodeMenuTreeItem[]): NodeKind[] {
  const out: NodeKind[] = []
  const seen = new Set<NodeKind>()
  const walk = (list: NodeMenuTreeItem[]) => {
    for (const item of list) {
      if (item.kind && !seen.has(item.kind)) {
        seen.add(item.kind)
        out.push(item.kind)
      }
      if (item.children?.length) {
        walk(item.children)
      }
    }
  }
  walk(items)
  return out
}

/** 在菜单树中按 id 查找指定节点/目录 */
export function findTreeItemById(items: NodeMenuTreeItem[], id: string): NodeMenuTreeItem | null {
  for (const item of items) {
    if (item.id === id) return item
    if (item.children?.length) {
      const found = findTreeItemById(item.children, id)
      if (found) return found
    }
  }
  return null
}
