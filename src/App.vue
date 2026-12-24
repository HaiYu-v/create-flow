<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { theme as antdThemeApi } from 'ant-design-vue'
import zhCN from 'ant-design-vue/es/locale/zh_CN'
import { ConnectionMode, VueFlow } from '@vue-flow/core'
import type { Connection, ViewportTransform, VueFlowStore } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import {
  Copy,
  FolderPlus,
  LayoutGrid,
  Map,
  Maximize2,
  PanelRight,
  Plus,
  Redo2,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Workflow,
  X,
} from '@lucide/vue'
import ActionBar from '@/components/ActionBar.vue'
import LoadingBar from '@/components/LoadingBar.vue'
import SideNav from '@/components/SideNav.vue'
import Inspector from '@/components/Inspector.vue'
import StatusBar from '@/components/StatusBar.vue'
import ToastHost from '@/components/ToastHost.vue'
import ContextMenu from '@/components/ContextMenu.vue'
import TabStrip from '@/components/TabStrip.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'

// 非首屏弹窗与独立视图按需异步加载，减少工作台首屏包体与解析耗时
const CommandPalette = defineAsyncComponent(() => import('@/components/CommandPalette.vue'))
const JsonDialog = defineAsyncComponent(() => import('@/components/JsonDialog.vue'))
const LogDrawer = defineAsyncComponent(() => import('@/components/LogDrawer.vue'))
const SettingsModal = defineAsyncComponent(() => import('@/components/SettingsModal.vue'))
const NodeLibraryView = defineAsyncComponent(() => import('@/components/NodeLibraryView.vue'))
const PluginSidebarView = defineAsyncComponent(() => import('@/components/PluginSidebarView.vue'))
const WelcomeDialog = defineAsyncComponent(() => import('@/components/WelcomeDialog.vue'))
import { CATEGORY_META, NODE_DEFS } from '@/data/nodeDefs'
import { canvasNodeTypes as nodeTypes } from '@/data/nodeComponentRegistry'
import { useCanvasActions } from '@/composables/useCanvasActions'
import { useCanvasContextMenu } from '@/composables/useCanvasContextMenu'
import { useCanvasDropImport } from '@/composables/useCanvasDropImport'
import { useCanvasShortcuts } from '@/composables/useCanvasShortcuts'
import { useLivePatchEvents } from '@/composables/useLivePatchEvents'
import { useGraphStore, type NodeLayoutSnapshot } from '@/stores/useGraphStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'
import { useModelStore } from '@/stores/useModelStore'
import { useMediaStore } from '@/stores/useMediaStore'
import { useNodePromptStore } from '@/stores/useNodePromptStore'
import { usePluginStore, type PluginSidebarMenuEntry } from '@/stores/usePluginStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import {
  isToolTab,
  NODE_LIBRARY_TAB_KEY,
  PLUGIN_TAB_PREFIX,
  useTabsStore,
} from '@/stores/useTabsStore'
import { pingServer, subscribeWorkspaceEvents } from '@/services/workflowApi'
import { computeLayout } from '@/utils/autoLayout'
import type { NodeKind } from '@/types/graph'

const graph = useGraphStore()
const task = useTaskStore()
const toast = useToastStore()
const projects = useProjectStore()
const media = useMediaStore()
const nodePrompts = useNodePromptStore()
const plugins = usePluginStore()
const settings = useSettingsStore()
const tabs = useTabsStore()
useLivePatchEvents()

projects.init()

let isDraggingNode = false
let preDragLayout: globalThis.Map<string, NodeLayoutSnapshot> | null = null
let syncActiveTimer: ReturnType<typeof setTimeout> | null = null

function onNodeDragStart() {
  isDraggingNode = true
  preDragLayout = graph.captureLayoutSnapshot()
}

function onNodeDragStop(node: { parentNode?: string }) {
  isDraggingNode = false
  if (preDragLayout) {
    graph.commitDragHistorySnapshot(preDragLayout)
    preDragLayout = null
  }
  if (node.parentNode) graph.fitGroupBounds(node.parentNode)
  graph.touch()
  scheduleSyncActive(120)
}

function scheduleSyncActive(delayMs = 300) {
  if (!projects.ready || isDraggingNode) return
  if (syncActiveTimer) clearTimeout(syncActiveTimer)
  syncActiveTimer = setTimeout(() => {
    syncActiveTimer = null
    if (!projects.ready || isDraggingNode) return
    projects.syncActive(graph.toJSON())
  }, delayMs)
}

watch(
  () => graph.revision,
  () => {
    scheduleSyncActive(300)
  },
)

function onBeforeUnload() {
  if (syncActiveTimer) {
    clearTimeout(syncActiveTimer)
    syncActiveTimer = null
  }
  projects.flush(true)
}

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    if (syncActiveTimer) {
      clearTimeout(syncActiveTimer)
      syncActiveTimer = null
    }
    projects.flush(true)
  }
}

const flow = shallowRef<VueFlowStore | null>(null)
const canvas = ref<HTMLElement | null>(null)
const jsonOpen = ref(false)
const settingsOpen = ref(false)
const paletteOpen = ref(false)
const hasNodeLibraryTab = computed(() =>
  tabs.tabs.some((t) => t.key === NODE_LIBRARY_TAB_KEY),
)
const isNodeLibraryTabActive = computed(
  () => tabs.activeKey === NODE_LIBRARY_TAB_KEY,
)
const activeTab = computed(() => tabs.tabs.find((t) => t.key === tabs.activeKey) ?? null)
const isToolTabActive = computed(() => isToolTab(activeTab.value))

/** 记录每个插件最近一次激活的菜单项，切回其他标签时保持对应 iframe 停留在原路由 */
const lastActivePluginMenus = ref<Record<string, PluginSidebarMenuEntry>>({})

const activePluginTabMenu = computed<PluginSidebarMenuEntry | null>(() => {
  const tab = activeTab.value
  if (!tab || tab.kind !== 'plugin') return null
  const menuId = tab.pluginMenuId ?? tab.key.slice(PLUGIN_TAB_PREFIX.length)
  return plugins.sidebarMenus.find((m) => m.id === menuId) ?? null
})

watch(
  activePluginTabMenu,
  (entry) => {
    if (!entry) return
    lastActivePluginMenus.value = {
      ...lastActivePluginMenus.value,
      [entry.pluginId]: entry,
    }
  },
  { immediate: true },
)

/** 按 pluginId 聚合当前已打开的插件菜单标签，同插件共用一个保活 iframe */
const openPluginTabGroups = computed<Array<{ pluginId: string; menu: PluginSidebarMenuEntry }>>(
  () => {
    const grouped = new globalThis.Map<string, PluginSidebarMenuEntry[]>()
    for (const tab of tabs.tabs) {
      if (tab.kind !== 'plugin' && !tab.key.startsWith(PLUGIN_TAB_PREFIX)) continue
      const menuId = tab.pluginMenuId ?? tab.key.slice(PLUGIN_TAB_PREFIX.length)
      const entry = plugins.sidebarMenus.find((m) => m.id === menuId)
      if (!entry) continue
      const list = grouped.get(entry.pluginId) ?? []
      list.push(entry)
      grouped.set(entry.pluginId, list)
    }
    const result: Array<{ pluginId: string; menu: PluginSidebarMenuEntry }> = []
    for (const [pluginId, entries] of grouped.entries()) {
      const current = activePluginTabMenu.value
      const last = lastActivePluginMenus.value[pluginId]
      const menu =
        current?.pluginId === pluginId
          ? current
          : last && entries.some((e) => e.id === last.id)
            ? last
            : entries[0]
      result.push({ pluginId, menu })
    }
    return result
  },
)

function openNodeLibraryTab() {
  tabs.openNodeLibrary()
}

function openPluginMenuTab(item: PluginSidebarMenuEntry) {
  tabs.openPluginMenu(item)
}

watch(
  () => plugins.sidebarMenus,
  (menus) => {
    if (!plugins.initialized) return
    const validMap = new globalThis.Map(menus.map((m) => [m.id, m]))
    const toClose: string[] = []
    for (const tab of tabs.tabs) {
      if (tab.kind !== 'plugin' && !tab.key.startsWith(PLUGIN_TAB_PREFIX)) continue
      const menuId = tab.pluginMenuId ?? tab.key.slice(PLUGIN_TAB_PREFIX.length)
      const matched = validMap.get(menuId)
      if (!matched) {
        toClose.push(tab.key)
      } else {
        if (tab.title !== matched.title) tab.title = matched.title
        if (tab.icon !== matched.icon) tab.icon = matched.icon
      }
    }
    for (const key of toClose) {
      const next = tabs.close(key)
      if (next && !isToolTab(tabs.tabs.find((t) => t.key === next)) && projects.activeId !== next) {
        projects.select(next)
      } else if (!next) {
        projects.deactivate()
      }
    }
  },
)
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

const gridColor = computed(() =>
  settings.isLight ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.085)',
)

/** 画布视口缩放/平移优化：仅用单层透明遮罩屏蔽拖动画布途中的 hover 命中，不修改任何子节点样式避免首帧整图重绘 */
const CANVAS_LOD_ZOOM_THRESHOLD = 0.45
const isCanvasPanning = ref(false)
const isLowZoomLod = ref(false)
let isPointerDownForPan = false
let panStartTransform: ViewportTransform | null = null

function syncZoomLod(zoom: number) {
  const nextLow = zoom < CANVAS_LOD_ZOOM_THRESHOLD
  if (isLowZoomLod.value !== nextLow) {
    isLowZoomLod.value = nextLow
  }
}

function onViewportChangeStart(vp: ViewportTransform) {
  panStartTransform = { ...vp }
  syncZoomLod(vp.zoom)
}

function onViewportChange(vp: ViewportTransform) {
  syncZoomLod(vp.zoom)
  if (
    isPointerDownForPan &&
    !isCanvasPanning.value &&
    panStartTransform &&
    (Math.abs(vp.x - panStartTransform.x) > 1 || Math.abs(vp.y - panStartTransform.y) > 1)
  ) {
    isCanvasPanning.value = true
  }
}

function onViewportChangeEnd(vp: ViewportTransform) {
  syncZoomLod(vp.zoom)
  panStartTransform = null
  if (isCanvasPanning.value) isCanvasPanning.value = false
}

function onInit(instance: VueFlowStore) {
  flow.value = instance
  syncZoomLod(instance.viewport.value.zoom)
  window.setTimeout(() => frameGraph('smart'), 120)
}

watch(
  () => projects.tabLoading,
  (loading, prev) => {
    if (prev && !loading) {
      void nextTick(() => window.setTimeout(() => frameGraph('smart'), 80))
    }
  },
)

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

const { dragOver, onDragOver, onDragLeave, onDrop } = useCanvasDropImport({
  canvas,
  projectPoint,
})

const {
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
} = useCanvasContextMenu({
  canvas,
  flow,
  projectPoint,
  tidy,
  fit,
})

const {
  requestUngroup,
  requestDelete,
  requestDeleteMultiple,
  copyToClipboard,
  pasteFromClipboard,
} = useCanvasActions({
  canvas,
  multiSelectedIds,
  lastPointer,
  projectPoint,
  clearMultiSelection,
})

const onMenuSelect = createMenuSelectHandler({
  pasteFromClipboard,
  copyToClipboard,
  requestDeleteMultiple,
  requestUngroup,
  requestDelete,
})

useCanvasShortcuts({
  flow,
  settingsOpen,
  jsonOpen,
  paletteOpen,
  menu,
  multiSelectedIds,
  copyToClipboard,
  pasteFromClipboard,
  requestDelete,
  requestDeleteMultiple,
})

function addNodeAtCenter(kind: NodeKind) {
  if (!NODE_DEFS[kind]) return
  if (isToolTabActive.value && projects.activeId) {
    tabs.activate(projects.activeId)
  }
  const rect = canvas.value?.getBoundingClientRect()
  const pos = projectPoint(
    (rect?.left ?? 0) + (rect?.width ?? 800) / 2,
    (rect?.top ?? 0) + (rect?.height ?? 600) / 2,
  )
  const created = graph.addNode(kind, { x: pos.x - 160, y: pos.y - 60 }, true)
  toast.push('success', '已添加节点', NODE_DEFS[kind].title)
  void nextTick(() => graph.requestFocus(created.id))
}

function groupSelectedNodes() {
  if (multiSelectedIds.value.length < 2) return
  graph.captureHistorySnapshot()
  const grp = graph.groupNodes(multiSelectedIds.value)
  if (grp) {
    clearMultiSelection()
    toast.push('success', '已创建节点组', grp.data.title)
  }
}

function miniMapColor(node: { data?: { kind?: NodeKind } }) {
  const kind = node.data?.kind
  if (!kind) return '#3b424f'
  return CATEGORY_META[NODE_DEFS[kind].category].accent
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
    const flowNode = flow.value.findNode(request.id)
    const storeNode = graph.nodes.find((item) => item.id === request.id)
    if (!flowNode && !storeNode) return

    // 优先使用 VueFlow 内部计算好的绝对坐标与真实渲染尺寸，兼容分组内子节点与动态高度节点
    let absX = flowNode?.computedPosition?.x
    let absY = flowNode?.computedPosition?.y
    if (typeof absX !== 'number' || !Number.isFinite(absX) || typeof absY !== 'number' || !Number.isFinite(absY)) {
      absX = 0
      absY = 0
      let cur = storeNode
      const visited = new Set<string>()
      while (cur && !visited.has(cur.id)) {
        visited.add(cur.id)
        absX += cur.position.x
        absY += cur.position.y
        cur = cur.parentNode ? graph.nodes.find((item) => item.id === cur!.parentNode) : undefined
      }
    }

    const styleObj =
      storeNode?.style && typeof storeNode.style === 'object'
        ? (storeNode.style as Record<string, unknown>)
        : null
    const width =
      (flowNode?.dimensions?.width && flowNode.dimensions.width > 0 ? flowNode.dimensions.width : 0) ||
      (storeNode?.dimensions?.width && storeNode.dimensions.width > 0 ? storeNode.dimensions.width : 0) ||
      (styleObj?.width ? Number.parseFloat(String(styleObj.width)) : 0) ||
      (storeNode ? NODE_DEFS[storeNode.data.kind]?.width : 0) ||
      240
    const height =
      (flowNode?.dimensions?.height && flowNode.dimensions.height > 0 ? flowNode.dimensions.height : 0) ||
      (storeNode?.dimensions?.height && storeNode.dimensions.height > 0 ? storeNode.dimensions.height : 0) ||
      (styleObj?.height ? Number.parseFloat(String(styleObj.height)) : 0) ||
      160

    let zoom = 1
    if (canvas.value) {
      const rect = canvas.value.getBoundingClientRect()
      if (rect.width > 120 && rect.height > 120) {
        const fitZoom = Math.min((rect.width - 80) / Math.max(width, 1), (rect.height - 80) / Math.max(height, 1))
        zoom = Math.max(0.45, Math.min(1, fitZoom))
      }
    }

    flow.value.setCenter(absX + width / 2, absY + height / 2, {
      zoom,
      duration: 320,
    })
  },
  { deep: true },
)

let stopWorkspaceEvents: (() => void) | null = null
let engineStatusDisposed = false

async function checkEngineStatus() {
  let attempt = 0
  while (!engineStatusDisposed) {
    const res = await pingServer(settings.normalizedUrl)
    if (engineStatusDisposed) return
    settings.serverOnline = res.ok
    settings.serverDetail = res.detail
    if (res.ok) {
      if (res.dbPath) settings.dbPath = res.dbPath
      // 恢复工作流和输入队列前先加载模型、插件和运行配置。
      await Promise.all([
        useModelStore().hydrateFromDb(settings.normalizedUrl),
        settings.hydrateFromDb(),
        plugins.refresh(),
        nodePrompts.refresh(),
      ])
      if (engineStatusDisposed) return
      await projects.hydrateFromDb()
      if (engineStatusDisposed) return
      stopWorkspaceEvents?.()
      stopWorkspaceEvents = subscribeWorkspaceEvents(settings.normalizedUrl, (ev) => {
        if (ev.type === 'run_started' && ev.runId) {
          task.acceptWorkflow(ev.runId)
        } else if (ev.type === 'workspace_updated') {
          void projects.hydrateFromDb()
        } else if (ev.type === 'media-updated') {
          void media.refresh()
        } else if (ev.type === 'node_prompts_updated') {
          void nodePrompts.refresh()
        }
      })
      // 媒体缓存列表延后到首屏画布就绪后再拉取，避免抢占首屏资源
      window.setTimeout(() => {
        if (!engineStatusDisposed) void media.refresh()
      }, 600)
      return
    }
    attempt += 1
    // 前 10 次快速探测（每 300ms），之后每 2 秒持续重试直到后端就绪，避免冷启动慢于 1.5s 导致停在旧数据
    const delayMs = attempt < 10 ? 300 : 2000
    await new Promise((resolve) => window.setTimeout(resolve, delayMs))
  }
}

// 父页面按住鼠标拖拽时仅直接屏蔽页面上实际存在的 0~2 个 iframe，避免修改 document.body.className 触发全页样式重算
const shieldedIframes = new globalThis.Map<HTMLIFrameElement, string>()
function onParentPointerDown(e: PointerEvent) {
  if (e.button === 0 || e.button === 1) {
    isPointerDownForPan = true
  }
  if (e.button !== 0) return
  const iframes = document.getElementsByTagName('iframe')
  for (let i = 0; i < iframes.length; i++) {
    const frame = iframes[i]
    if (!shieldedIframes.has(frame)) {
      shieldedIframes.set(frame, frame.style.pointerEvents)
      frame.style.pointerEvents = 'none'
    }
  }
}
function clearParentDragging() {
  isPointerDownForPan = false
  if (isCanvasPanning.value) isCanvasPanning.value = false
  if (shieldedIframes.size > 0) {
    for (const [frame, prev] of shieldedIframes) {
      frame.style.pointerEvents = prev
    }
    shieldedIframes.clear()
  }
}

onMounted(() => {
  engineStatusDisposed = false
  void checkEngineStatus()
  window.addEventListener('beforeunload', onBeforeUnload)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pointerdown', onParentPointerDown, true)
  window.addEventListener('pointerup', clearParentDragging, true)
  window.addEventListener('pointercancel', clearParentDragging, true)
  window.addEventListener('blur', clearParentDragging)
})
onBeforeUnmount(() => {
  engineStatusDisposed = true
  window.removeEventListener('beforeunload', onBeforeUnload)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('pointerdown', onParentPointerDown, true)
  window.removeEventListener('pointerup', clearParentDragging, true)
  window.removeEventListener('pointercancel', clearParentDragging, true)
  window.removeEventListener('blur', clearParentDragging)
  clearParentDragging()
  if (syncActiveTimer) {
    clearTimeout(syncActiveTimer)
    syncActiveTimer = null
  }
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
            colorBgContainer: '#232324',
            colorBgElevated: '#262628',
            colorBorder: 'rgba(255, 255, 255, 0.09)',
            colorBorderSecondary: 'rgba(255, 255, 255, 0.06)',
            controlItemBgHover: 'rgba(255, 255, 255, 0.07)',
            controlItemBgActive: 'rgba(86, 134, 254, 0.18)',
            controlOutline: 'rgba(86, 134, 254, 0.22)',
            controlOutlineWidth: 2,
          }
        : {
            colorBgBase: '#f4f4f5',
            colorBgContainer: '#ffffff',
            colorBgElevated: '#ffffff',
            colorBorder: 'rgba(0, 0, 0, 0.1)',
            colorBorderSecondary: 'rgba(0, 0, 0, 0.06)',
            controlItemBgHover: 'rgba(0, 0, 0, 0.05)',
            controlItemBgActive: 'rgba(59, 111, 224, 0.12)',
            controlOutline: 'rgba(59, 111, 224, 0.18)',
            controlOutlineWidth: 2,
          }),
    },
    components: {
      Select: {
        borderRadius: 8,
        borderRadiusSM: 7,
        optionPadding: '5px 10px',
      },
      Input: {
        borderRadius: 8,
        borderRadiusSM: 7,
      },
      InputNumber: {
        borderRadius: 8,
        borderRadiusSM: 7,
      },
      Segmented: {
        borderRadius: 8,
        borderRadiusSM: 7,
      },
    },
  }
})
</script>

<template>
  <a-config-provider :locale="zhCN" :theme="antdTheme">
    <a-app class="h-screen">
      <!-- 全局顶部加载进度条 -->
      <LoadingBar />

      <div class="flex h-screen overflow-hidden bg-ui-950 text-ui-100">
        <!-- 左侧：导航与项目面板 -->
        <SideNav
          :collapsed="settings.panelCollapsed"
          @toggle="settings.toggleCollapsed()"
          @open-settings="settingsOpen = true"
          @open-nodes-tab="openNodeLibraryTab"
          @open-plugin-tab="openPluginMenuTab"
        />

        <!-- 主工作区：顶部标签栏 + 画布/节点库/插件视图 + 属性检查器 -->
        <div class="flex min-w-0 flex-1 flex-col">
          <div class="flex h-11 shrink-0 items-center bg-ui-900 pr-2">
            <TabStrip />
            <ActionBar v-if="!isToolTabActive" @open-json="jsonOpen = true" />
          </div>

          <!-- 节点库标签页内容（保活，切换标签不重置状态与滚动位置） -->
          <NodeLibraryView v-if="hasNodeLibraryTab" v-show="isNodeLibraryTabActive" />

          <!-- 插件菜单标签页内容（按插件保活，同插件切菜单只发 postMessage 不重刷） -->
          <PluginSidebarView
            v-for="group in openPluginTabGroups"
            :key="group.pluginId"
            v-show="activePluginTabMenu?.pluginId === group.pluginId"
            :menu="group.menu"
          />

          <div v-show="!isToolTabActive" class="flex min-h-0 flex-1 flex-col">
          <div class="flex min-h-0 flex-1">
            <!-- 画布主容器 -->
            <main
              ref="canvas"
              class="relative min-w-0 flex-1 overflow-hidden bg-ui-950"
              :class="{ 'cf-canvas-lod-low': isLowZoomLod }"
              @mousemove="onCanvasMouseMove"
              @mousedown="onCanvasMouseDown"
              @dragover="onDragOver"
              @dragleave="onDragLeave"
              @drop="onDrop"
            >
              <div class="pointer-events-none absolute inset-0 bg-ui-950" />

              <VueFlow
                :key="projects.canvasReloadSeq"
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
                :nodes-focusable="false"
                :edges-focusable="false"
                :disable-keyboard-a11y="true"
                @init="onInit"
                @connect="onConnect"
                @viewport-change-start="onViewportChangeStart"
                @viewport-change="onViewportChange"
                @viewport-change-end="onViewportChangeEnd"
                @node-drag-start="onNodeDragStart"
                @node-drag="({ node }) => node.parentNode && graph.expandGroupLive(node.parentNode)"
                @node-drag-stop="({ node }) => onNodeDragStop(node)"
                @node-click="({ node }) => graph.selectNode(node.id)"
                @edge-click="onEdgeClick"
                @edge-context-menu="onEdgeContextMenu"
                @pane-click="() => { graph.selectNode(null); graph.selectEdge(null) }"
                @pane-context-menu="onPaneContextMenu"
                @node-context-menu="onNodeContextMenu"
              >
                <template #zoom-pane>
                  <!-- 拖动画布平移期单层透明护盾：零子节点样式重算即可拦截滑过节点时的 hover 命中计算 -->
                  <div v-show="isCanvasPanning" class="cf-viewport-shield" />
                </template>
                <Background
                  v-if="settings.showGrid && !isLowZoomLod"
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

              <!-- 大型标签页或首屏项目加载遮罩 -->
              <div
                v-if="projects.tabLoading || !projects.dbHydrated"
                class="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-ui-950/60 backdrop-blur-[1px]"
              >
                <a-spin :tip="projects.dbHydrated ? '正在加载画布…' : '正在连接引擎并加载工作台…'" />
              </div>

              <!-- 右键框选区域 -->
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

              <!-- 画布右上浮动工具条 -->
              <div
                class="absolute right-3 top-3 z-10 flex items-center gap-0.5 rounded-xl bg-ui-850/95 p-1 shadow-float"
              >
                <button
                  class="flex h-6 items-center justify-center gap-1 rounded-lg px-2 text-[11px] text-ui-300 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="快捷命令面板 (Ctrl+K)"
                  @click="paletteOpen = true"
                >
                  <Search :size="11" />
                  <span class="mono text-[10px] text-ui-500">⌘K</span>
                </button>
                <button
                  class="flex size-6 items-center justify-center rounded-lg text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:pointer-events-none disabled:opacity-35"
                  title="撤销 (Ctrl+Z)"
                  aria-label="撤销"
                  :disabled="!graph.canUndo"
                  @click="graph.undo()"
                >
                  <Undo2 :size="12" />
                </button>
                <button
                  class="flex size-6 items-center justify-center rounded-lg text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:pointer-events-none disabled:opacity-35"
                  title="重做 (Ctrl+Shift+Z / Ctrl+Y)"
                  aria-label="重做"
                  :disabled="!graph.canRedo"
                  @click="graph.redo()"
                >
                  <Redo2 :size="12" />
                </button>
                <button
                  class="flex h-6 items-center justify-center gap-1 rounded-lg px-2 text-[11px] text-ui-200 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="添加节点"
                  @click="openAddMenu"
                >
                  <Plus :size="11" />
                  节点
                </button>
                <button
                  class="flex h-6 items-center justify-center gap-1 rounded-lg px-2 text-[11px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="按 DAG 层级整理布局"
                  @click="tidy"
                >
                  <LayoutGrid :size="11" />
                  整理
                </button>
                <button
                  class="flex h-6 items-center justify-center gap-1 rounded-lg px-2 text-[11px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="适应视图"
                  @click="fit"
                >
                  <Maximize2 :size="11" />
                  适应
                </button>
                <button
                  class="flex size-6 items-center justify-center rounded-lg transition-colors hover:bg-[var(--overlay-hover)]"
                  :class="settings.showMinimap ? 'text-accent-hi' : 'text-ui-500'"
                  title="切换小地图"
                  @click="settings.showMinimap = !settings.showMinimap"
                >
                  <Map :size="11" />
                </button>
                <button
                  class="flex size-6 items-center justify-center rounded-lg transition-colors hover:bg-[var(--overlay-hover)]"
                  :class="!settings.inspectorCollapsed ? 'text-accent-hi' : 'text-ui-500'"
                  :title="settings.inspectorCollapsed ? '展开右侧属性栏' : '收起右侧属性栏'"
                  @click="settings.toggleInspector()"
                >
                  <PanelRight :size="12" />
                </button>
              </div>

              <!-- 多选节点底部浮动批量操作条 -->
              <Transition
                enter-active-class="transition-[opacity,transform] duration-150 ease-out"
                enter-from-class="opacity-0 translate-y-2"
                leave-active-class="transition-[opacity,transform] duration-120 ease-out"
                leave-to-class="opacity-0 translate-y-2"
              >
                <div
                  v-if="multiSelectedIds.length > 1"
                  class="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-xl bg-ui-850/95 px-2 py-1 shadow-float"
                >
                  <span class="mono px-1.5 text-[11px] font-medium text-accent-hi">
                    已选 {{ multiSelectedIds.length }} 项
                  </span>
                  <button
                    type="button"
                    class="flex h-6 items-center justify-center gap-1 rounded-lg px-2 text-[11px] text-ui-200 transition-colors hover:bg-[var(--overlay-hover)]"
                    @click="groupSelectedNodes"
                  >
                    <FolderPlus :size="11" />
                    <span>打组</span>
                  </button>
                  <button
                    type="button"
                    class="flex h-6 items-center justify-center gap-1 rounded-lg px-2 text-[11px] text-ui-200 transition-colors hover:bg-[var(--overlay-hover)]"
                    @click="copyToClipboard(multiSelectedIds)"
                  >
                    <Copy :size="11" />
                    <span>复制</span>
                  </button>
                  <button
                    type="button"
                    class="flex h-6 items-center justify-center gap-1 rounded-lg px-2 text-[11px] text-danger transition-colors hover:bg-danger/15"
                    @click="requestDeleteMultiple(multiSelectedIds)"
                  >
                    <Trash2 :size="11" />
                    <span>删除</span>
                  </button>
                  <button
                    type="button"
                    class="flex size-6 items-center justify-center rounded-lg text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    title="取消多选"
                    @click="clearMultiSelection"
                  >
                    <X :size="11" />
                  </button>
                </div>
              </Transition>

              <!-- 无打开流水线空态 -->
              <div
                v-if="projects.dbHydrated && tabs.tabs.length === 0"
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

              <!-- 空画布提示 -->
              <div
                v-else-if="projects.dbHydrated && graph.nodes.length === 0"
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

              <!-- 拖拽提示层 -->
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

            <!-- 右侧：属性检查器 -->
            <Inspector @open-json="jsonOpen = true" />
          </div>

          <LogDrawer v-if="task.logOpen" />
          <StatusBar />
          </div>
        </div>

        <!-- 全局弹窗与浮层 -->
        <CommandPalette
          v-if="paletteOpen"
          v-model:open="paletteOpen"
          @add-node="addNodeAtCenter"
          @tidy="tidy"
          @fit="fit"
          @open-settings="settingsOpen = true"
        />
        <JsonDialog v-if="jsonOpen" :open="jsonOpen" @close="jsonOpen = false" />
        <SettingsModal v-if="settingsOpen" v-model:open="settingsOpen" />
        <WelcomeDialog v-if="welcomeOpen" v-model:open="welcomeOpen" />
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
