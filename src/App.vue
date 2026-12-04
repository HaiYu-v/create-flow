<script setup lang="ts">
import { computed, markRaw, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { theme as antdThemeApi } from 'ant-design-vue'
import zhCN from 'ant-design-vue/es/locale/zh_CN'
import { ConnectionMode, VueFlow } from '@vue-flow/core'
import type { Connection, EdgeMouseEvent, NodeMouseEvent, NodeTypesObject, VueFlowStore } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import {
  Bot,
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
  Plus,
  Redo2,
  Search,
  Send,
  Sparkles,
  Trash,
  Type,
  Undo2,
  Ungroup,
  Unlock,
  Unplug,
  Wand2,
  Webhook,
  Workflow,
  X,
} from '@lucide/vue'
import ActionBar from '@/components/ActionBar.vue'
import SideNav from '@/components/SideNav.vue'
import Inspector from '@/components/Inspector.vue'
import JsonDialog from '@/components/JsonDialog.vue'
import LogDrawer from '@/components/LogDrawer.vue'
import StatusBar from '@/components/StatusBar.vue'
import ToastHost from '@/components/ToastHost.vue'
import ContextMenu from '@/components/ContextMenu.vue'
import TabStrip from '@/components/TabStrip.vue'
import SettingsModal from '@/components/SettingsModal.vue'
import SkillLibraryView from '@/components/SkillLibraryView.vue'
import WelcomeDialog from '@/components/WelcomeDialog.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import AgentNode from '@/nodes/AgentNode.vue'
import ApiFilterNode from '@/nodes/ApiFilterNode.vue'
import ApiRequestNode from '@/nodes/ApiRequestNode.vue'
import BaseNode from '@/nodes/BaseNode.vue'
import EgoSkillNode from '@/nodes/EgoSkillNode.vue'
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
import GitRepoNode from '@/nodes/GitRepoNode.vue'
import DouyinCliNode from '@/nodes/DouyinCliNode.vue'
import SearchWorkNode from '@/nodes/SearchWorkNode.vue'
import SkillRefNode from '@/nodes/SkillRefNode.vue'
import SmartAgentNode from '@/nodes/SmartAgentNode.vue'
import StoryboardNode from '@/nodes/StoryboardNode.vue'
import CanvasStoryboardNode from '@/nodes/CanvasStoryboardNode.vue'
import TaskListNode from '@/nodes/TaskListNode.vue'
import TextInputNode from '@/nodes/TextInputNode.vue'
import TextTreeNode from '@/nodes/TextTreeNode.vue'
import TextToAudioNode from '@/nodes/TextToAudioNode.vue'
import TextToImageNode from '@/nodes/TextToImageNode.vue'
import VectorKbNode from '@/nodes/VectorKbNode.vue'
import VideoDownloadNode from '@/nodes/VideoDownloadNode.vue'
import VideoEditorNode from '@/nodes/VideoEditorNode.vue'
import VideoReadNode from '@/nodes/VideoReadNode.vue'
import SubtitleAsrNode from '@/nodes/SubtitleAsrNode.vue'
import SystemPromptNode from '@/nodes/SystemPromptNode.vue'
import WechatIlinkNode from '@/nodes/WechatIlinkNode.vue'
import WorkPreviewNode from '@/nodes/WorkPreviewNode.vue'
import { CATEGORY_META, NODE_DEFS, NODE_LIST } from '@/data/nodeDefs'
import { PREVIEW_WORK_PLATFORMS } from '@/data/previewWorkPlatforms'
import { PUBLISH_PLATFORMS } from '@/data/publishPlatforms'
import { SEARCH_PLATFORMS } from '@/data/searchPlatforms'
import { useGraphStore } from '@/stores/useGraphStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useMediaStore } from '@/stores/useMediaStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useTabsStore } from '@/stores/useTabsStore'
import { pingServer, subscribeWorkspaceEvents, uploadMediaCacheFile, type MediaCacheItem } from '@/services/cloudApi'
import { computeLayout } from '@/utils/autoLayout'
import type { NodeKind } from '@/types/graph'
import type { MenuItem } from '@/types/menu'

const graph = useGraphStore()
const task = useTaskStore()
const toast = useToastStore()
const confirm = useConfirmStore()
const projects = useProjectStore()
const media = useMediaStore()
const settings = useSettingsStore()
const tabs = useTabsStore()

projects.init()

watch(
  [() => graph.nodes, () => graph.edges, () => graph.workflowName],
  () => {
    if (!projects.ready) return
    projects.syncActive(graph.toJSON())
  },
  { deep: true },
)

/**
 * Vue Flow's NodeComponent type demands the full NodeProps surface; our nodes only
 * declare the props they actually read, so the registry is widened once here.
 */
const nodeTypes = {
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

const flow = shallowRef<VueFlowStore | null>(null)
const canvas = ref<HTMLElement | null>(null)
const jsonOpen = ref(false)
const settingsOpen = ref(false)
const activeView = ref<'canvas' | 'skills'>('canvas')
/** 首运行：没确认过版本须知就先弹 */
const welcomeOpen = ref(
  (() => {
    try {
      return !localStorage.getItem('createflow.welcome.v1')
    } catch {
      return false
    }
  })(),
)
const dragOver = ref(false)

const gridColor = computed(() =>
  settings.isLight ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.085)',
)

type MenuState = {
  kind: 'pane' | 'node' | 'selection' | 'group' | 'edge'
  x: number
  y: number
  nodeId?: string
  edgeId?: string
  selectedIds?: string[]
  flow: { x: number; y: number }
}

const menu = ref<MenuState | null>(null)

interface MarqueeState {
  startX: number
  startY: number
  currX: number
  currY: number
  active: boolean
}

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
    return [
      { id: 'delete-edge', label: '删除连线', icon: Trash, shortcut: 'Del', danger: true },
    ]
  }

  if (state.kind === 'pane') {
    const inputKinds: NodeKind[] = ['text-input', 'image-input']
    const aiGenKinds: NodeKind[] = ['text-to-image', 'text-to-text', 'text-to-audio', 'image-to-text']
    const agentKinds: NodeKind[] = [
      'chat-agent',
      'agent',
      'system-prompt',
      'agent-memory',
      'vector-kb',
      'text-tree',
      'skill-ref',
      'video-read',
      'subtitle-asr',
      'python-scripts',
      'git-repo',
      'ego-skill',
    ]
    const apiKinds: NodeKind[] = ['api-request', 'api-filter', 'wechat-ilink']
    const previewKinds: NodeKind[] = ['preview', 'json-preview']
    const materialKinds: NodeKind[] = ['material-list', 'material-extract', 'material-save']
    const specialKinds = new Set<NodeKind>(['storyboard', 'canvas-storyboard', 'video-editor', 'video-download'])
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

    const remainingDefs = NODE_LIST.filter((def) => !groupedKinds.has(def.kind))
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
      {
        id: 'group-inputs',
        label: '输入组件',
        icon: Type,
        children: toMenuDefs(inputKinds),
      },
      {
        id: 'group-ai-gen',
        label: 'AI 生成',
        icon: Wand2,
        children: toMenuDefs(aiGenKinds),
      },
      {
        id: 'group-agent',
        label: '智能体',
        icon: Bot,
        children: toMenuDefs(agentKinds),
      },
      {
        id: 'group-api',
        label: 'API',
        icon: Webhook,
        children: toMenuDefs(apiKinds),
      },
      {
        id: 'group-preview',
        label: '预览',
        icon: Eye,
        children: toMenuDefs(previewKinds),
      },
      ...remainingDefs.map((def) => ({
        id: `add:${def.kind}`,
        label: def.title,
        icon: def.icon,
      })),
      {
        id: 'material-management',
        label: '素材管理',
        icon: FolderKanban,
        children: toMenuDefs(materialKinds),
      },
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
          })),
          {
            id: 'special-search',
            label: '搜索作品',
            icon: Search,
            children: searchDefs.map((def) => ({
              id: `add:${def.kind}`,
              label: def.title,
              icon: def.icon,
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
            })),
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

function onInit(instance: VueFlowStore) {
  flow.value = instance
  // Nodes need one measured frame before we can frame the graph ourselves.
  window.setTimeout(() => frameGraph('smart'), 120)
}

function frameGraph(mode: 'smart' | 'all', duration = 0) {
  const instance = flow.value
  const host = canvas.value
  if (!instance || !host || graph.nodes.length === 0) return

  const rect = host.getBoundingClientRect()
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of graph.nodes) {
    if (node.parentNode) continue
    const styleObj = node.style && typeof node.style === 'object' ? (node.style as Record<string, unknown>) : null
    const width =
      node.dimensions?.width ??
      (styleObj?.width ? Number.parseFloat(String(styleObj.width)) : NODE_DEFS[node.data.kind]?.width ?? 240)
    const height =
      node.dimensions?.height ??
      (styleObj?.height ? Number.parseFloat(String(styleObj.height)) : 160)
    minX = Math.min(minX, node.position.x)
    minY = Math.min(minY, node.position.y)
    maxX = Math.max(maxX, node.position.x + width)
    maxY = Math.max(maxY, node.position.y + height)
  }

  const pad = 28
  const fitZoom = Math.min(
    (rect.width - pad * 2) / Math.max(maxX - minX, 1),
    (rect.height - pad * 2) / Math.max(maxY - minY, 1),
  )
  const zoom =
    mode === 'all'
      ? Math.min(Math.max(fitZoom, 0.22), 1)
      : fitZoom >= 0.72
        ? Math.min(fitZoom, 0.9)
        : 0.72

  const centerX = (minX + maxX) / 2
  const centerY = (minY + maxY) / 2
  const contentWidth = (maxX - minX) * zoom
  // When the graph is wider than the viewport, start at the left edge so the
  // reading order (source → sink) is preserved instead of cutting both ends.
  const offsetX =
    contentWidth > rect.width - pad * 2
      ? pad - minX * zoom
      : rect.width / 2 - centerX * zoom

  instance.setViewport(
    {
      x: offsetX,
      y: rect.height / 2 - centerY * zoom,
      zoom,
    },
    duration ? { duration } : undefined,
  )
}

function fit() {
  frameGraph('all', 280)
}

function onConnect(connection: Connection) {
  const result = graph.connect(connection)
  if (!result.ok) toast.push('warning', '无法连接', result.reason)
}

function projectPoint(clientX: number, clientY: number) {
  const rect = canvas.value?.getBoundingClientRect()
  const local = {
    x: clientX - (rect?.left ?? 0),
    y: clientY - (rect?.top ?? 0),
  }
  return flow.value?.project(local) ?? local
}

function openAddMenu(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const x = rect.left
  const y = rect.bottom + 6
  menu.value = { kind: 'pane', x, y, flow: projectPoint(x, y) }
}

function openAddMenuAtCenter() {
  const rect = canvas.value?.getBoundingClientRect()
  if (!rect) return
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  menu.value = { kind: 'pane', x, y, flow: projectPoint(x, y) }
}

function onDragOver(event: DragEvent) {
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  dragOver.value = true
}

function onDragLeave(event: DragEvent) {
  const next = event.relatedTarget as Node | null
  if (!next || !canvas.value?.contains(next)) dragOver.value = false
}

function classifyDroppedFile(file: File): 'image' | 'video' | 'audio' | 'html' | 'text' | 'other' {
  const mime = (file.type || '').toLowerCase()
  const name = (file.name || '').toLowerCase()
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(name)) return 'image'
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v|avi|flv)$/.test(name)) return 'video'
  if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(name)) return 'audio'
  if (mime === 'text/html' || /\.(html|htm)$/.test(name)) return 'html'
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    /\.(txt|md|markdown|json|jsonl|csv|tsv|xml|yml|yaml|log|py|js|ts|tsx|jsx|vue|css|scss|sql|sh|bat|ps1|ini|toml|env|conf)$/.test(
      name,
    )
  ) {
    return 'text'
  }
  return 'other'
}

async function importDroppedFilesToCanvas(files: File[], clientX: number, clientY: number) {
  const basePoint = projectPoint(clientX, clientY)
  let uploadedMedia = false

  const patchPreviewNode = (nodeId: string, patch: Partial<(typeof graph.nodes)[number]['data']>) => {
    const live = graph.nodes.find((n) => n.id === nodeId)
    if (!live) return
    live.data = { ...live.data, ...patch }
    graph.dirty = true
  }

  await Promise.all(
    files.map(async (file, idx) => {
      const pos = {
        x: basePoint.x - 140 + idx * 36,
        y: basePoint.y - 60 + idx * 36,
      }
      const created = graph.addNode('preview', pos)
      const nodeId = created.id
      const title = file.name || '未命名文件'
      const fileKind = classifyDroppedFile(file)

      if (fileKind === 'text') {
        try {
          const text = await file.text()
          patchPreviewNode(nodeId, {
            title,
            locked: true,
            state: 'done',
            progress: 100,
            previewText: text,
            outputs: { TEXT: text },
          })
        } catch (err) {
          patchPreviewNode(nodeId, {
            title,
            state: 'error',
            error: err instanceof Error ? err.message : '读取文本文件失败',
          })
        }
        return
      }

      patchPreviewNode(nodeId, {
        title,
        state: 'running',
        previewText: '正在导入文件…',
      })
      try {
        const res = await uploadMediaCacheFile(settings.normalizedUrl, file)
        if (!res.ok || !res.url) {
          throw new Error(res.error || '导入文件失败')
        }
        uploadedMedia = true
        if (fileKind === 'image') {
          patchPreviewNode(nodeId, {
            locked: true,
            state: 'done',
            progress: 100,
            preview: res.url,
            previewText: undefined,
            outputs: { IMAGE: res.url },
          })
        } else if (fileKind === 'video') {
          patchPreviewNode(nodeId, {
            locked: true,
            state: 'done',
            progress: 100,
            previewText: undefined,
            outputs: { VIDEO: res.url },
          })
        } else if (fileKind === 'audio') {
          patchPreviewNode(nodeId, {
            locked: true,
            state: 'done',
            progress: 100,
            previewText: undefined,
            outputs: { AUDIO: res.url },
          })
        } else if (fileKind === 'html') {
          patchPreviewNode(nodeId, {
            locked: true,
            state: 'done',
            progress: 100,
            previewText: res.url,
            outputs: { HTML: res.url, TEXT: res.url },
          })
        } else {
          patchPreviewNode(nodeId, {
            locked: true,
            state: 'done',
            progress: 100,
            previewText: `[${title}](${res.url})`,
            outputs: { TEXT: res.url, OUT: res.url },
          })
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '导入文件失败'
        patchPreviewNode(nodeId, {
          state: 'error',
          previewText: undefined,
          error: msg,
        })
        toast.push('error', `导入「${title}」失败`, msg)
      }
    }),
  )

  if (uploadedMedia) {
    void media.refresh()
  }
  toast.push(
    'success',
    files.length === 1 ? '已导入预览节点' : `已导入 ${files.length} 个预览节点`,
    files.length === 1 ? `「${files[0].name}」已锁定缓存` : '文件已添加到工作台并锁定',
  )
}

function onDrop(event: DragEvent) {
  event.preventDefault()
  dragOver.value = false
  const mediaRaw = event.dataTransfer?.getData('application/x-createflow-media')
  if (mediaRaw) {
    try {
      const item = JSON.parse(mediaRaw) as MediaCacheItem
      const point = projectPoint(event.clientX, event.clientY)
      const created = graph.addNode('preview', { x: point.x - 140, y: point.y - 60 })
      const title = item.nodeTitle || item.filename
      created.data.title = title
      created.data.locked = true
      created.data.state = 'done'
      created.data.progress = 100
      if (item.kind === 'image') {
        created.data.preview = item.url
        created.data.outputs = { IMAGE: item.url }
      } else if (item.kind === 'audio') {
        created.data.outputs = { AUDIO: item.url }
      } else if (item.kind === 'video') {
        created.data.outputs = { VIDEO: item.url }
      } else if (item.kind === 'html') {
        created.data.outputs = { HTML: item.url, TEXT: item.url }
        created.data.previewText = item.url
      }
      graph.dirty = true
      toast.push('success', '已拖入预览节点', `「${title}」已锁定缓存`)
    } catch {
      /* ignore malformed drag payload */
    }
    return
  }

  const kind = event.dataTransfer?.getData('application/x-createflow-node') as NodeKind | undefined
  if (kind && NODE_DEFS[kind]) {
    const point = projectPoint(event.clientX, event.clientY)
    graph.addNode(kind, { x: point.x - 110, y: point.y - 40 })
    return
  }

  const droppedFiles = Array.from(event.dataTransfer?.files ?? [])
  if (droppedFiles.length > 0) {
    void importDroppedFilesToCanvas(droppedFiles, event.clientX, event.clientY)
  }
}

function tidy() {
  graph.captureHistorySnapshot()
  const positions = computeLayout(graph.nodes, graph.edges)
  for (const node of graph.nodes) {
    const next = positions[node.id]
    if (next) node.position = next
  }
  nextTick(() => window.setTimeout(() => frameGraph('all', 320), 30))
  toast.push('info', '布局已整理', '按 DAG 层级重新排列')
}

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
  if (flow.value) {
    flow.value.removeSelectedNodes(flow.value.getSelectedNodes.value)
  }
}

/** Right-click press & drag on canvas draws a marquee box to multi-select nodes. */
function onCanvasMouseDown(event: MouseEvent) {
  if (event.button !== 2) return
  if (isTyping(event.target)) return
  const target = event.target as HTMLElement | null
  // Only start marquee from blank canvas pane (not inside a non-group node).
  const nodeEl = target?.closest('.vue-flow__node') as HTMLElement | null
  if (nodeEl && !nodeEl.classList.contains('vue-flow__node-group')) return

  const host = canvas.value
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

    const p1 = projectPoint(rect.left + Math.min(m.startX, currX), rect.top + Math.min(m.startY, currY))
    const p2 = projectPoint(rect.left + Math.max(m.startX, currX), rect.top + Math.max(m.startY, currY))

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
          flow: projectPoint(upEvent.clientX, upEvent.clientY),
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
  // Nodes and edges handle their own menus; text fields keep the native one.
  if (target?.closest('.vue-flow__node') || target?.closest('.vue-flow__edge')) return
  if (isTyping(event.target)) return
  event.preventDefault()
  menu.value = {
    kind: 'pane',
    x: event.clientX,
    y: event.clientY,
    flow: projectPoint(event.clientX, event.clientY),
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
  if (isTyping(event.target)) return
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

async function requestUngroup(groupId: string) {
  const target = graph.nodes.find((item) => item.id === groupId && item.data.kind === 'group')
  if (!target) return

  const ok = await confirm.ask({
    title: `解散分组「${target.data.title}」？`,
    message: '解散后组内节点和连线会保留在当前画布位置。',
    confirmLabel: '解散分组',
  })
  if (!ok) return

  graph.ungroup(groupId)
  toast.push('info', '已解散分组', target.data.title)
}

async function requestDelete(nodeId: string) {
  const target = graph.nodes.find((item) => item.id === nodeId)
  if (!target) return
  if (target.data.kind === 'group') {
    await requestUngroup(nodeId)
    return
  }

  const ok = await confirm.ask({
    title: `删除「${target.data.title}」？`,
    message: '这个节点的所有连线会一起移除，操作无法撤销。',
    confirmLabel: '删除节点',
  })
  if (!ok) return

  graph.removeNode(nodeId)
  toast.push('info', '已删除节点', target.data.title)
}

async function requestDeleteMultiple(ids: string[]) {
  if (ids.length === 0) return
  const ok = await confirm.ask({
    title: `删除选中的 ${ids.length} 个节点？`,
    message: '相关连线（以及分组内子节点）会一并移除，可通过 Ctrl+Z 撤销。',
    confirmLabel: '删除节点',
  })
  if (!ok) return
  const removed = graph.removeNodes(ids)
  clearMultiSelection()
  if (removed > 0) {
    toast.push('info', `已删除 ${removed} 个节点`)
  }
}

function copyToClipboard(ids: string[]) {
  if (ids.length === 0) return
  const count = graph.copyNodes(ids)
  if (count > 0) {
    toast.push('info', `已复制 ${count} 个节点`, '按 Ctrl+V 或右键画布粘贴到鼠标位置（支持跨流水线）')
  }
}

function pasteFromClipboard(targetPos?: { x: number; y: number }) {
  if (!graph.hasClipboard) return
  let pos = targetPos
  if (!pos) {
    if (lastPointer.valid) {
      pos = projectPoint(lastPointer.x, lastPointer.y)
    } else if (canvas.value) {
      const rect = canvas.value.getBoundingClientRect()
      pos = projectPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    } else {
      pos = { x: 160, y: 120 }
    }
  }
  const createdIds = graph.pasteClipboard(pos)
  if (createdIds.length === 0) return
  multiSelectedIds.value = createdIds.length > 1 ? createdIds : []
  const createdSet = new Set(createdIds)
  for (const n of graph.nodes) {
    n.selected = createdSet.has(n.id)
  }
  toast.push('success', `已粘贴 ${createdIds.length} 个节点`)
}

function onMenuSelect(id: string) {
  const state = menu.value
  if (!state) return

  if (id === 'paste') {
    pasteFromClipboard(state.flow)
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
      copyToClipboard(state.selectedIds)
    } else if (id === 'delete-selected' && state.selectedIds?.length) {
      void requestDeleteMultiple(state.selectedIds)
    } else if (id === 'clear-selection') {
      clearMultiSelection()
    }
    return
  }

  if (state.kind === 'group' && state.nodeId) {
    const groupId = state.nodeId
    if (id === 'copy-group') {
      copyToClipboard([groupId])
    } else if (id === 'toggle-group-lock') {
      graph.toggleGroupLock(groupId)
    } else if (id === 'focus') {
      graph.requestFocus(groupId)
    } else if (id === 'ungroup') {
      void requestUngroup(groupId)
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
        copyToClipboard([nodeId])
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
        void requestDelete(nodeId)
        break
      default:
        break
    }
    return
  }

  switch (id) {
    case 'tidy':
      tidy()
      break
    case 'fit':
      fit()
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

function miniMapColor(node: { data?: { kind?: NodeKind } }) {
  const kind = node.data?.kind
  if (!kind) return '#3b424f'
  return CATEGORY_META[NODE_DEFS[kind].category].accent
}

function isTyping(target: EventTarget | null) {
  const element = target as HTMLElement | null
  if (!element) return false
  return (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) || element.isContentEditable === true
  )
}

type PanDir = 'up' | 'down' | 'left' | 'right'

const PAN_KEY_MAP: Record<string, PanDir> = {
  w: 'up',
  arrowup: 'up',
  s: 'down',
  arrowdown: 'down',
  a: 'left',
  arrowleft: 'left',
  d: 'right',
  arrowright: 'right',
}

const heldPanDirs = new Set<PanDir>()
let panFast = false
let panRafId: number | null = null
let panLastTime = 0

function stopPanLoop() {
  heldPanDirs.clear()
  panFast = false
  if (panRafId !== null) {
    cancelAnimationFrame(panRafId)
    panRafId = null
  }
}

function stepPan(now: number) {
  if (heldPanDirs.size === 0 || !flow.value || settingsOpen.value || confirm.open || jsonOpen.value) {
    stopPanLoop()
    return
  }
  const dt = Math.min(0.05, Math.max(0.001, (now - panLastTime) / 1000))
  panLastTime = now

  let vx = 0
  let vy = 0
  if (heldPanDirs.has('left')) vx += 1
  if (heldPanDirs.has('right')) vx -= 1
  if (heldPanDirs.has('up')) vy += 1
  if (heldPanDirs.has('down')) vy -= 1

  if (vx !== 0 || vy !== 0) {
    if (vx !== 0 && vy !== 0) {
      vx *= Math.SQRT1_2
      vy *= Math.SQRT1_2
    }
    const speed = panFast ? 1350 : 720
    const vp = flow.value.getViewport()
    flow.value.setViewport({
      x: vp.x + vx * speed * dt,
      y: vp.y + vy * speed * dt,
      zoom: vp.zoom,
    })
  }

  panRafId = requestAnimationFrame(stepPan)
}

function startPanLoop() {
  if (panRafId !== null) return
  panLastTime = performance.now()
  panRafId = requestAnimationFrame(stepPan)
}

function onKeyup(event: KeyboardEvent) {
  if (event.key === 'Shift') panFast = false
  const dir = PAN_KEY_MAP[event.key.toLowerCase()]
  if (!dir) return
  heldPanDirs.delete(dir)
  if (heldPanDirs.size === 0 && panRafId !== null) {
    cancelAnimationFrame(panRafId)
    panRafId = null
  }
}

function onKeydown(event: KeyboardEvent) {
  if (settingsOpen.value) return
  if (confirm.open) return
  if (menu.value && event.key !== 'Escape') return
  const meta = event.metaKey || event.ctrlKey
  const key = event.key.toLowerCase()

  if (meta && key === 'enter') {
    event.preventDefault()
    task.run()
    return
  }
  if (meta && key === 's') {
    event.preventDefault()
    projects.flush()
    toast.push('success', '流水线已保存')
    return
  }
  if (meta && key === 'e') {
    event.preventDefault()
    jsonOpen.value = true
    return
  }
  if (isTyping(event.target)) return

  // WASD / Arrow keys: smooth viewport panning (ignore when modifiers or modal dialogs are active)
  const panDir = PAN_KEY_MAP[key]
  if (panDir && !meta && !event.altKey && !jsonOpen.value && !document.querySelector('[role="dialog"]')) {
    event.preventDefault()
    panFast = event.shiftKey
    heldPanDirs.add(panDir)
    startPanLoop()
    return
  }
  if (event.key === 'Shift' && heldPanDirs.size > 0) {
    panFast = true
  }

  if (meta && key === 'z') {
    event.preventDefault()
    if (event.shiftKey) {
      graph.redo()
    } else {
      graph.undo()
    }
    return
  }
  if (meta && key === 'y') {
    event.preventDefault()
    graph.redo()
    return
  }

  if (meta && key === 'c') {
    // Let native text copy work when the user has highlighted text (e.g. in response preview)
    if (window.getSelection()?.toString()) return
    if (multiSelectedIds.value.length > 0) {
      event.preventDefault()
      copyToClipboard(multiSelectedIds.value)
      return
    }
    if (graph.selectedNodeId) {
      event.preventDefault()
      copyToClipboard([graph.selectedNodeId])
      return
    }
  }
  if (meta && key === 'v') {
    if (graph.hasClipboard) {
      event.preventDefault()
      pasteFromClipboard()
      return
    }
  }
  if (meta && key === 'd') {
    if (multiSelectedIds.value.length > 1) {
      event.preventDefault()
      const createdIds = graph.duplicateNodes(multiSelectedIds.value)
      multiSelectedIds.value = createdIds
      const createdSet = new Set(createdIds)
      for (const n of graph.nodes) n.selected = createdSet.has(n.id)
      return
    }
    if (graph.selectedNodeId) {
      event.preventDefault()
      graph.duplicateNode(graph.selectedNodeId)
      return
    }
  }
  if (event.key === 'Delete') {
    if (multiSelectedIds.value.length > 1) {
      event.preventDefault()
      void requestDeleteMultiple(multiSelectedIds.value)
      return
    }
    if (graph.selectedEdgeId) {
      event.preventDefault()
      graph.removeEdge(graph.selectedEdgeId)
      toast.push('info', '已删除连线')
      return
    }
    if (graph.selectedNodeId) {
      event.preventDefault()
      void requestDelete(graph.selectedNodeId)
      return
    }
  }
  if (event.key === 'Escape') {
    if (menu.value) {
      menu.value = null
      return
    }
    jsonOpen.value = false
    graph.selectNode(null)
    graph.selectEdge(null)
  }
}

watch(
  () => settings.panelCollapsed,
  () => nextTick(() => window.setTimeout(() => frameGraph('smart'), 180)),
)

watch(
  () => graph.frameRequest,
  () => nextTick(() => frameGraph('smart')),
)

watch(
  () => graph.focusRequest,
  (request) => {
    if (!request || !flow.value) return
    const node = graph.nodes.find((item) => item.id === request.id)
    if (!node) return
    const width = node.dimensions?.width ?? 220
    const height = node.dimensions?.height ?? 150
    flow.value.setCenter(node.position.x + width / 2, node.position.y + height / 2, {
      zoom: 1,
      duration: 320,
    })
  },
  { deep: true },
)

let stopWorkspaceEvents: (() => void) | null = null

async function checkEngineStatus() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const res = await pingServer(settings.normalizedUrl)
    settings.serverOnline = res.ok
    settings.serverDetail = res.detail
    if (res.ok) {
      if (res.dbPath) settings.dbPath = res.dbPath
      await Promise.all([settings.hydrateFromDb(), projects.hydrateFromDb(), media.refresh()])
      stopWorkspaceEvents?.()
      stopWorkspaceEvents = subscribeWorkspaceEvents(settings.normalizedUrl, (ev) => {
        if (ev.type === 'workspace_updated') {
          void projects.hydrateFromDb()
        } else if (ev.type === 'media-updated') {
          void media.refresh()
        }
      })
      return
    }
    await new Promise((resolve) => window.setTimeout(resolve, 300))
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('keyup', onKeyup)
  window.addEventListener('blur', stopPanLoop)
  void checkEngineStatus()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('keyup', onKeyup)
  window.removeEventListener('blur', stopPanLoop)
  stopPanLoop()
  stopWorkspaceEvents?.()
})

const antdTheme = computed(() => {
  const isDark = settings.uiTheme === 'dark'
  return {
    algorithm: isDark
      ? [antdThemeApi.darkAlgorithm, antdThemeApi.compactAlgorithm]
      : [antdThemeApi.compactAlgorithm],
    token: {
      colorPrimary: isDark ? '#5686fe' : '#3b6fe0',
      colorSuccess: isDark ? '#4ed17e' : '#15803d',
      colorWarning: isDark ? '#f5a623' : '#b45309',
      colorError: isDark ? '#f25a5a' : '#dc2626',
      borderRadius: 8,
      fontSize: 12,
      ...(isDark
        ? {
            colorBgBase: '#1b1b1c',
            colorBgContainer: '#1f1f21',
            colorBgElevated: '#232324',
            colorBorder: 'rgba(255, 255, 255, 0.1)',
            colorBorderSecondary: 'rgba(255, 255, 255, 0.07)',
          }
        : {
            colorBgBase: '#f4f4f5',
            colorBgContainer: '#ffffff',
            colorBgElevated: '#ffffff',
          }),
    },
  }
})
</script>

<template>
  <a-config-provider :locale="zhCN" :theme="antdTheme">
    <a-app class="h-screen">
      <div class="flex h-screen overflow-hidden bg-ui-950 text-ui-100">
    <SideNav
      :collapsed="settings.panelCollapsed"
      :active-view="activeView"
      @toggle="settings.toggleCollapsed()"
      @open-settings="settingsOpen = true"
      @select-view="activeView = $event"
    />

    <SkillLibraryView v-if="activeView === 'skills'" />

    <div v-else class="flex min-w-0 flex-1 flex-col">
      <div class="flex h-11 shrink-0 items-center bg-ui-900 pr-2">
        <TabStrip />
        <ActionBar @open-json="jsonOpen = true" />
      </div>

      <div class="flex min-h-0 flex-1">
        <main
          ref="canvas"
          class="relative min-w-0 flex-1 overflow-hidden bg-ui-950"
          @mousemove="onCanvasMouseMove"
          @mousedown="onCanvasMouseDown"
          @dragover="onDragOver"
          @dragleave="onDragLeave"
          @drop="onDrop"
        >
          <div class="pointer-events-none absolute inset-0 bg-ui-950" />

          <VueFlow
            v-model:nodes="graph.nodes"
            v-model:edges="graph.edges"
            :node-types="nodeTypes"
            :default-viewport="{ x: 60, y: 40, zoom: 0.75 }"
            :min-zoom="0.2"
            :max-zoom="1.75"
            :snap-to-grid="true"
            :snap-grid="[16, 16]"
            :delete-key-code="null"
            :selection-key-code="'Shift'"
            :zoom-on-double-click="false"
            :connection-mode="ConnectionMode.Loose"
            :connection-radius="42"
            :elevate-edges-on-select="false"
            :elevate-nodes-on-select="false"
            @init="onInit"
            @connect="onConnect"
            @node-drag-start="graph.captureHistorySnapshot()"
            @node-drag="({ node }) => node.parentNode && graph.expandGroupLive(node.parentNode)"
            @node-drag-stop="({ node }) => node.parentNode && graph.fitGroupBounds(node.parentNode)"
            @node-click="({ node }) => graph.selectNode(node.id)"
            @edge-click="onEdgeClick"
            @edge-context-menu="onEdgeContextMenu"
            @pane-click="() => { graph.selectNode(null); graph.selectEdge(null) }"
            @pane-context-menu="onPaneContextMenu"
            @node-context-menu="onNodeContextMenu"
          >
            <Background
              v-if="settings.showGrid"
              variant="dots"
              :gap="22"
              :size="1.4"
              :color="gridColor"
            />
          <Controls position="bottom-left" :show-interactive="false" />
          <MiniMap
            v-if="settings.showMinimap && graph.nodes.length > 0"
            :node-color="miniMapColor"
            :node-stroke-width="0"
            :node-border-radius="3"
            :width="168"
            :height="112"
            position="bottom-right"
            pannable
            zoomable
          />
        </VueFlow>

        <!-- right-click marquee selection box -->
        <div
          v-if="marqueeBox"
          class="pointer-events-none absolute z-30 rounded-lg border border-accent bg-accent/10"
          :style="{
            left: `${marqueeBox.left}px`,
            top: `${marqueeBox.top}px`,
            width: `${marqueeBox.width}px`,
            height: `${marqueeBox.height}px`,
          }"
        >
          <span
            v-if="multiSelectedIds.length > 0"
            class="mono absolute -top-6 left-0 rounded bg-accent px-1.5 py-0.5 text-[9.5px] font-medium text-white shadow-float"
          >
            已选 {{ multiSelectedIds.length }} 个节点
          </span>
        </div>

        <!-- canvas toolbar -->
        <div
          class="absolute right-3 top-3 z-10 flex items-center gap-0.5 rounded-lg border border-line bg-ui-850/95 p-0.5 shadow-float backdrop-blur"
        >
          <button
            class="grid size-6 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:pointer-events-none disabled:opacity-35"
            title="撤销 (Ctrl+Z)"
            aria-label="撤销"
            :disabled="!graph.canUndo"
            @click="graph.undo()"
          >
            <Undo2 :size="12" />
          </button>
          <button
            class="grid size-6 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:pointer-events-none disabled:opacity-35"
            title="重做 (Ctrl+Shift+Z / Ctrl+Y)"
            aria-label="重做"
            :disabled="!graph.canRedo"
            @click="graph.redo()"
          >
            <Redo2 :size="12" />
          </button>
          <button
            class="flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            title="添加节点"
            @click="openAddMenu"
          >
            <Plus :size="11" />
            节点
          </button>
          <button
            class="flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            title="按 DAG 层级整理布局"
            @click="tidy"
          >
            <LayoutGrid :size="11" />
            整理
          </button>
          <button
            class="flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            title="适应视图"
            @click="fit"
          >
            <Maximize2 :size="11" />
            适应
          </button>
          <button
            class="grid size-6 place-items-center rounded-md transition hover:bg-[var(--overlay-hover)]"
            :class="settings.showMinimap ? 'text-accent-hi' : 'text-ui-500'"
            title="切换小地图"
            @click="settings.showMinimap = !settings.showMinimap"
          >
            <Map :size="11" />
          </button>
        </div>

        <!-- no open pipeline -->
        <div
          v-if="tabs.tabs.length === 0"
          class="pointer-events-none absolute inset-0 z-[6] flex items-center justify-center"
        >
          <div
            class="pointer-events-auto flex w-[304px] flex-col items-center rounded-xl border border-line bg-ui-900 px-6 py-7 text-center"
          >
            <div
              class="grid size-10 place-items-center rounded-lg border border-line bg-ui-850 text-ui-400"
            >
              <Workflow :size="17" :stroke-width="1.7" />
            </div>
            <p class="mt-3 text-[13px] font-medium text-ui-100">没有打开的流水线</p>
            <p class="mt-1 text-[11px] leading-relaxed text-ui-500">
              从左侧「项目组」点一条流水线，或新建一条开始编排。
            </p>
          </div>
        </div>

        <!-- empty canvas -->
        <div
          v-else-if="graph.nodes.length === 0"
          class="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center"
        >
          <div
            class="pointer-events-auto flex w-[304px] flex-col items-center rounded-xl border border-line bg-ui-900 px-6 py-7 text-center"
          >
            <div
              class="grid size-10 place-items-center rounded-lg border border-line bg-ui-850 text-ui-400"
            >
              <Sparkles :size="17" :stroke-width="1.7" />
            </div>
            <p class="mt-3 text-[13px] font-medium text-ui-100">画布还是空的</p>
            <p class="mt-1 text-[11px] leading-relaxed text-ui-500">
              在画布空白处右键添加节点，或先载入一份示例工作流看看效果。
            </p>
            <div class="mt-4 flex w-full gap-2">
              <button class="btn flex-1" @click="openAddMenuAtCenter">添加节点</button>
              <button class="btn btn-primary flex-1" @click="graph.loadExample()">
                载入示例
              </button>
            </div>
          </div>
        </div>

        <!-- drag hint -->
        <div
          v-if="dragOver"
          class="pointer-events-none absolute inset-2 z-20 rounded-xl border border-accent/40 bg-accent/[0.04]"
        >
          <div
            class="absolute left-1/2 top-4 -translate-x-1/2 rounded-lg border border-line bg-ui-850 px-3 py-1 text-[11px] text-ui-200 shadow-float"
          >
            松开鼠标放置节点
          </div>
        </div>
        </main>

        <Inspector @open-json="jsonOpen = true" />
      </div>

      <LogDrawer v-if="task.logOpen" />
      <StatusBar />
    </div>

    <JsonDialog :open="jsonOpen" @close="jsonOpen = false" />
    <SettingsModal v-model:open="settingsOpen" />
    <WelcomeDialog v-model:open="welcomeOpen" />
    <ConfirmDialog />
    <ContextMenu
      :open="menu !== null"
      :x="menu?.x ?? 0"
      :y="menu?.y ?? 0"
      :items="menuItems"
      @select="onMenuSelect"
      @close="menu = null"
    />
    <ToastHost />
      </div>
    </a-app>
  </a-config-provider>
</template>
