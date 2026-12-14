import { computed, ref, type Ref, type ShallowRef } from 'vue'
import type { EdgeMouseEvent, NodeMouseEvent, VueFlowStore } from '@vue-flow/core'
import {
  Bot,
  Brain,
  Clapperboard,
  ClipboardPaste,
  Copy,
  Crosshair,
  Eraser,
  Eye,
  FolderKanban,
  Group,
  LayoutGrid,
  Lock,
  Map,
  Maximize2,
  Puzzle,
  Search,
  Send,
  Sparkles,
  Trash,
  Type,
  Ungroup,
  Unlock,
  Unplug,
  Wand2,
  Webhook,
  Wrench,
  X,
} from '@lucide/vue'
import { NODE_DEFS, NODE_LIST } from '@/data/nodeDefs'
import { PREVIEW_WORK_PLATFORMS } from '@/data/previewWorkPlatforms'
import { PUBLISH_PLATFORMS } from '@/data/publishPlatforms'
import { SEARCH_PLATFORMS } from '@/data/searchPlatforms'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { NodeKind } from '@/types/graph'
import type { MenuItem } from '@/types/menu'
import { isTypingTarget } from './useCanvasActions'

export type MenuState = {
  kind: 'pane' | 'node' | 'selection' | 'group' | 'edge'
  x: number
  y: number
  nodeId?: string
  edgeId?: string
  selectedIds?: string[]
  flow: { x: number; y: number }
}

interface MarqueeState {
  startX: number
  startY: number
  currX: number
  currY: number
  active: boolean
}

export function useCanvasContextMenu(opts: {
  canvas: Ref<HTMLElement | null>
  flow: ShallowRef<VueFlowStore | null>
  projectPoint: (clientX: number, clientY: number) => { x: number; y: number }
  tidy: () => void
  fit: () => void
}) {
  const graph = useGraphStore()
  const settings = useSettingsStore()
  const toast = useToastStore()

  const menu = ref<MenuState | null>(null)
  const marquee = ref<MarqueeState | null>(null)
  const multiSelectedIds = ref<string[]>([])
  let suppressNextContextMenu = false
  const lastPointer = { x: 0, y: 0, valid: false }

  function onCanvasMouseMove(event: MouseEvent) {
    lastPointer.x = event.clientX
    lastPointer.y = event.clientY
    lastPointer.valid = true
  }

  const marqueeBox = computed(() => {
    const m = marquee.value
    if (!m || !m.active) return null
    const left = Math.min(m.startX, m.currX)
    const top = Math.min(m.startY, m.currY)
    const width = Math.abs(m.currX - m.startX)
    const height = Math.abs(m.currY - m.startY)
    return { left, top, width, height }
  })

  function getAbsoluteNodeRect(node: (typeof graph.nodes)[number]) {
    let x = node.position.x
    let y = node.position.y
    if (node.parentNode) {
      const parent = graph.nodes.find((n) => n.id === node.parentNode)
      if (parent) {
        x += parent.position.x
        y += parent.position.y
      }
    }
    const w = node.dimensions?.width ?? NODE_DEFS[node.data.kind]?.width ?? 240
    const h = node.dimensions?.height ?? 150
    return { x1: x, y1: y, x2: x + w, y2: y + h }
  }

  function clearMultiSelection() {
    multiSelectedIds.value = []
    for (const node of graph.nodes) {
      if (node.selected) node.selected = false
    }
    if (opts.flow.value) {
      opts.flow.value.removeSelectedNodes(opts.flow.value.getSelectedNodes.value)
    }
  }

  function openAddMenu(event: MouseEvent) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const x = rect.left
    const y = rect.bottom + 6
    menu.value = { kind: 'pane', x, y, flow: opts.projectPoint(x, y) }
  }

  function openAddMenuAtCenter() {
    const rect = opts.canvas.value?.getBoundingClientRect()
    if (!rect) return
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    menu.value = { kind: 'pane', x, y, flow: opts.projectPoint(x, y) }
  }

  /** Right-click press & drag on canvas draws a marquee box to multi-select nodes. */
  function onCanvasMouseDown(event: MouseEvent) {
    if (event.button !== 2) return
    if (isTypingTarget(event.target)) return
    const target = event.target as HTMLElement | null
    const nodeEl = target?.closest('.vue-flow__node') as HTMLElement | null
    if (nodeEl && !nodeEl.classList.contains('vue-flow__node-group')) return

    const host = opts.canvas.value
    if (!host) return
    const rect = host.getBoundingClientRect()
    const startX = event.clientX - rect.left
    const startY = event.clientY - rect.top

    marquee.value = { startX, startY, currX: startX, currY: startY, active: false }

    const onMove = (moveEvent: MouseEvent) => {
      const m = marquee.value
      if (!m) return
      const currX = moveEvent.clientX - rect.left
      const currY = moveEvent.clientY - rect.top
      m.currX = currX
      m.currY = currY
      if (!m.active && Math.hypot(currX - m.startX, currY - m.startY) > 6) {
        m.active = true
        menu.value = null
      }
      if (!m.active) return

      const p1 = opts.projectPoint(rect.left + Math.min(m.startX, currX), rect.top + Math.min(m.startY, currY))
      const p2 = opts.projectPoint(rect.left + Math.max(m.startX, currX), rect.top + Math.max(m.startY, currY))

      const matched: string[] = []
      for (const node of graph.nodes) {
        if (node.data.kind === 'group') {
          node.selected = false
          continue
        }
        const box = getAbsoluteNodeRect(node)
        const hit = box.x1 <= p2.x && box.x2 >= p1.x && box.y1 <= p2.y && box.y2 >= p1.y
        node.selected = hit
        if (hit) matched.push(node.id)
      }
      multiSelectedIds.value = matched
    }

    const onUp = (upEvent: MouseEvent) => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)

      const wasActive = marquee.value?.active === true
      marquee.value = null

      if (wasActive) {
        suppressNextContextMenu = true
        window.setTimeout(() => {
          suppressNextContextMenu = false
        }, 150)

        if (multiSelectedIds.value.length > 0) {
          menu.value = {
            kind: 'selection',
            x: upEvent.clientX,
            y: upEvent.clientY,
            selectedIds: [...multiSelectedIds.value],
            flow: opts.projectPoint(upEvent.clientX, upEvent.clientY),
          }
        }
      }
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  function onPaneContextMenu(event: MouseEvent) {
    if (suppressNextContextMenu) {
      event.preventDefault()
      suppressNextContextMenu = false
      return
    }
    const target = event.target as HTMLElement | null
    if (target?.closest('.vue-flow__node') || target?.closest('.vue-flow__edge')) return
    if (isTypingTarget(event.target)) return
    event.preventDefault()
    menu.value = {
      kind: 'pane',
      x: event.clientX,
      y: event.clientY,
      flow: opts.projectPoint(event.clientX, event.clientY),
    }
  }

  function onNodeContextMenu(payload: NodeMouseEvent) {
    const event = payload.event
    if (!(event instanceof MouseEvent)) return
    if (suppressNextContextMenu) {
      event.preventDefault()
      suppressNextContextMenu = false
      return
    }
    if (isTypingTarget(event.target)) return

    // 仅在节点外框（边框热区 / 标题栏 / 端口外框）右键时弹出节点菜单，不干涉组件内部内容区的右键行为
    const targetEl = event.target instanceof Element ? event.target : null
    const contentEl = targetEl?.closest('[data-node-content="true"]') ?? null
    if (contentEl) {
      const nodeEl = targetEl?.closest('.vue-flow__node')
      const rect = nodeEl?.getBoundingClientRect()
      const borderHotZone = 10
      const onNodeBorder =
        rect != null &&
        (event.clientX - rect.left <= borderHotZone ||
          rect.right - event.clientX <= borderHotZone ||
          event.clientY - rect.top <= borderHotZone ||
          rect.bottom - event.clientY <= borderHotZone)
      if (!onNodeBorder) return
    }

    event.preventDefault()
    graph.selectNode(payload.node.id)
    const isGroup = payload.node.type === 'group'
    menu.value = {
      kind: isGroup ? 'group' : 'node',
      x: event.clientX,
      y: event.clientY,
      nodeId: payload.node.id,
      flow: { x: 0, y: 0 },
    }
  }

  function onEdgeClick(payload: EdgeMouseEvent) {
    graph.selectEdge(payload.edge.id)
  }

  function onEdgeContextMenu(payload: EdgeMouseEvent) {
    const event = payload.event
    if (!(event instanceof MouseEvent)) return
    if (suppressNextContextMenu) {
      event.preventDefault()
      suppressNextContextMenu = false
      return
    }
    event.preventDefault()
    graph.selectEdge(payload.edge.id)
    menu.value = {
      kind: 'edge',
      x: event.clientX,
      y: event.clientY,
      edgeId: payload.edge.id,
      flow: { x: 0, y: 0 },
    }
  }

  const menuItems = computed<MenuItem[]>(() => {
    const state = menu.value
    if (!state) return []

    if (state.kind === 'selection') {
      const count = state.selectedIds?.length ?? 0
      return [
        { id: 'sel-header', header: `已框选 ${count} 个节点` },
        { id: 'group-selected', label: `固定为组（${count} 个节点）`, icon: Group },
        { id: 'copy-selected', label: `复制选中节点（${count} 个）`, icon: Copy, shortcut: '⌘C' },
        { id: 'sep-sel', separator: true },
        { id: 'clear-selection', label: '取消选择', icon: X },
        { id: 'delete-selected', label: `删除选中节点（${count} 个）`, icon: Trash, shortcut: 'Del', danger: true },
      ]
    }

    if (state.kind === 'group' && state.nodeId) {
      const group = graph.nodes.find((n) => n.id === state.nodeId)
      const isLocked = group?.data.locked === true
      return [
        { id: 'copy-group', label: '复制分组', icon: Copy, shortcut: '⌘C' },
        {
          id: 'toggle-group-lock',
          label: isLocked ? '解锁组内节点' : '锁定组内节点',
          icon: isLocked ? Unlock : Lock,
        },
        { id: 'focus', label: '定位到分组', icon: Crosshair },
        { id: 'sep-g', separator: true },
        { id: 'ungroup', label: '解散分组', icon: Ungroup, danger: true },
      ]
    }

    if (state.kind === 'edge' && state.edgeId) {
      return [{ id: 'delete-edge', label: '删除连线', icon: Trash, shortcut: 'Del', danger: true }]
    }

    if (state.kind === 'pane') {
      const inputKinds: NodeKind[] = ['text-input', 'image-input']
      const aiGenKinds: NodeKind[] = ['text-to-image', 'text-to-text', 'text-to-audio', 'image-to-text']
      // 智能体：三级菜单（智能体 → 分类 → 组件）
      const agentCoreKinds: NodeKind[] = ['chat-agent', 'goal-agent', 'agent', 'quality-judge', 'data-filter', 'prompt-tuner']
      const agentMemoryKinds: NodeKind[] = ['system-prompt', 'agent-memory', 'vector-kb', 'text-tree', 'skill-ref']
      const agentMediaKinds: NodeKind[] = ['video-read', 'media-capture', 'ffmpeg-skill', 'sfx-skill', 'subtitle-asr']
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
      const pluginMenuItem: MenuItem[] =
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
                  })),
                })),
              },
            ]
          : []
      const toMenuDefs = (kinds: NodeKind[]) =>
        kinds.map((k) => NODE_DEFS[k]).map((def) => ({
          id: `add:${def.kind}`,
          label: def.title,
          icon: def.icon,
        }))
      const specialDefs = NODE_LIST.filter((def) => specialKinds.has(def.kind))
      const publishDefs = PUBLISH_PLATFORMS.map((p) => NODE_DEFS[p.kind])
      const searchDefs = SEARCH_PLATFORMS.map((p) => NODE_DEFS[p.kind])
      const previewWorkDefs = PREVIEW_WORK_PLATFORMS.map((p) => NODE_DEFS[p.kind])

      return [
        ...(graph.hasClipboard
          ? [
              {
                id: 'paste',
                label: `粘贴（${graph.clipboardCount} 个节点）`,
                icon: ClipboardPaste,
                shortcut: '⌘V',
              },
              { id: 'sep-paste', separator: true },
            ]
          : []),
        { id: 'add-header', header: '添加节点' },
        { id: 'group-inputs', label: '输入组件', icon: Type, children: toMenuDefs(inputKinds) },
        { id: 'group-ai-gen', label: 'AI 生成', icon: Wand2, children: toMenuDefs(aiGenKinds) },
        { id: 'group-agent', label: '智能体', icon: Bot, children: [
            { id: 'agent-core', label: '智能体核心', icon: Bot, children: toMenuDefs(agentCoreKinds) },
            { id: 'agent-memory-group', label: '记忆与知识', icon: Brain, children: toMenuDefs(agentMemoryKinds) },
            { id: 'agent-media-group', label: '视频与媒体', icon: Clapperboard, children: toMenuDefs(agentMediaKinds) },
            { id: 'agent-tool-group', label: '工具与执行', icon: Wrench, children: toMenuDefs(agentToolKinds) },
          ],
        },
        { id: 'group-api', label: 'API', icon: Webhook, children: toMenuDefs(apiKinds) },
        { id: 'group-preview', label: '预览', icon: Eye, children: toMenuDefs(previewKinds) },
        ...remainingDefs.map((def) => ({
          id: `add:${def.kind}`,
          label: def.title,
          icon: def.icon,
        })),
        { id: 'material-management', label: '素材管理', icon: FolderKanban, children: toMenuDefs(materialKinds) },
        ...pluginMenuItem,
        {
          id: 'special-components',
          label: '特殊组件',
          icon: Sparkles,
          searchable: true,
          children: [
            ...specialDefs.map((def) => ({ id: `add:${def.kind}`, label: def.title, icon: def.icon })),
            {
              id: 'special-search',
              label: '搜索作品',
              icon: Search,
              children: searchDefs.map((def) => ({ id: `add:${def.kind}`, label: def.title, icon: def.icon })),
            },
            {
              id: 'special-publish',
              label: '发布作品',
              icon: Send,
              children: publishDefs.map((def) => ({ id: `add:${def.kind}`, label: def.title, icon: def.icon })),
            },
            {
              id: 'special-preview-work',
              label: '作品预览',
              icon: Eye,
              children: previewWorkDefs.map((def) => ({ id: `add:${def.kind}`, label: def.title, icon: def.icon })),
            },
          ],
        },
        { id: 'sep-1', divider: true },
        { id: 'tidy', label: '整理布局', icon: LayoutGrid },
        { id: 'fit', label: '适应视图', icon: Maximize2 },
        { id: 'minimap', label: settings.showMinimap ? '隐藏小地图' : '显示小地图', icon: Map },
        { id: 'sep-2', separator: true },
        { id: 'clear', label: '清空画布', icon: Eraser, danger: true },
      ]
    }

    return [
      { id: 'copy-node', label: '复制节点', icon: Copy, shortcut: '⌘C' },
      { id: 'focus', label: '定位到节点', icon: Crosshair },
      { id: 'disconnect', label: '断开所有连线', icon: Unplug },
      { id: 'sep-3', separator: true },
      { id: 'delete', label: '删除节点', icon: Trash, shortcut: 'Del', danger: true },
    ]
  })

  function createMenuSelectHandler(actions: {
    pasteFromClipboard: (pos?: { x: number; y: number }) => void
    copyToClipboard: (ids: string[]) => void
    requestDeleteMultiple: (ids: string[]) => Promise<void>
    requestUngroup: (groupId: string) => Promise<void>
    requestDelete: (nodeId: string) => Promise<void>
  }) {
    return function onMenuSelect(id: string) {
      const state = menu.value
      if (!state) return

      if (id === 'paste') {
        actions.pasteFromClipboard(state.flow)
        return
      }

      if (id.startsWith('add:')) {
        const kind = id.slice(4) as NodeKind
        if (NODE_DEFS[kind]) {
          graph.addNode(kind, { x: state.flow.x - 110, y: state.flow.y - 24 })
        }
        return
      }

      if (state.kind === 'selection') {
        if (id === 'group-selected' && state.selectedIds?.length) {
          const created = graph.groupNodes(state.selectedIds)
          multiSelectedIds.value = []
          if (created) {
            toast.push('success', '已固定为分组', `${created.data.title} · ${state.selectedIds.length} 个节点`)
          }
        } else if (id === 'copy-selected' && state.selectedIds?.length) {
          actions.copyToClipboard(state.selectedIds)
        } else if (id === 'delete-selected' && state.selectedIds?.length) {
          void actions.requestDeleteMultiple(state.selectedIds)
        } else if (id === 'clear-selection') {
          clearMultiSelection()
        }
        return
      }

      if (state.kind === 'group' && state.nodeId) {
        const groupId = state.nodeId
        if (id === 'copy-group') {
          actions.copyToClipboard([groupId])
        } else if (id === 'toggle-group-lock') {
          graph.toggleGroupLock(groupId)
        } else if (id === 'focus') {
          graph.requestFocus(groupId)
        } else if (id === 'ungroup') {
          void actions.requestUngroup(groupId)
        }
        return
      }

      if (state.kind === 'edge' && state.edgeId) {
        if (id === 'delete-edge') {
          graph.removeEdge(state.edgeId)
          toast.push('info', '已删除连线')
        }
        return
      }

      if (state.kind === 'node' && state.nodeId) {
        const nodeId = state.nodeId
        switch (id) {
          case 'copy-node':
            actions.copyToClipboard([nodeId])
            break
          case 'focus':
            graph.requestFocus(nodeId)
            break
          case 'disconnect': {
            const removed = graph.disconnectNode(nodeId)
            if (removed > 0) toast.push('info', `已断开 ${removed} 条连线`)
            else toast.push('info', '这个节点没有连线')
            break
          }
          case 'delete':
            void actions.requestDelete(nodeId)
            break
          default:
            break
        }
        return
      }

      switch (id) {
        case 'tidy':
          opts.tidy()
          break
        case 'fit':
          opts.fit()
          break
        case 'minimap':
          settings.showMinimap = !settings.showMinimap
          break
        case 'example':
          graph.loadExample()
          toast.push('info', '已载入示例工作流')
          break
        case 'clear':
          graph.clear()
          toast.push('info', '画布已清空')
          break
        default:
          break
      }
    }
  }

  return {
    menu,
    menuItems,
    marqueeBox,
    multiSelectedIds,
    lastPointer,
    clearMultiSelection,
    openAddMenu,
    openAddMenuAtCenter,
    onCanvasMouseMove,
    onCanvasMouseDown,
    onPaneContextMenu,
    onNodeContextMenu,
    onEdgeClick,
    onEdgeContextMenu,
    createMenuSelectHandler,
  }
}
