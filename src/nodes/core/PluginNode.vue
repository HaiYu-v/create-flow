<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ExternalLink, Maximize2, Minimize2, RefreshCw } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import WidgetField from '@/components/WidgetField.vue'
import PluginUiModal from '@/components/PluginUiModal.vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import { savePluginAssetApi } from '@/services/pluginApi'
import { cleanBaseUrl } from '@/services/http'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData, WidgetValue } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const toast = useToastStore()

const modalOpen = ref(false)
const inlineWrapRef = ref<HTMLElement | null>(null)
const isNativeFullscreen = ref(false)
const inlineIframeRef = ref<HTMLIFrameElement | null>(null)
const inlineLoading = ref(true)
const inlineReloadSeq = ref(0)

async function openFullscreenPreview() {
  const el = inlineWrapRef.value
  if (el && typeof el.requestFullscreen === 'function') {
    try {
      await el.requestFullscreen()
      return
    } catch {
      /* 不支持或被拦截时回退到单实例全屏弹层 */
    }
  }
  modalOpen.value = true
}

async function exitFullscreenPreview() {
  if (document.fullscreenElement) {
    try {
      await document.exitFullscreen()
    } catch {
      /* ignore */
    }
  }
}

function handleFullscreenChange() {
  isNativeFullscreen.value = Boolean(inlineWrapRef.value && document.fullscreenElement === inlineWrapRef.value)
}

const def = computed(() => NODE_DEFS[props.data.kind])

const resolvedUiUrl = computed(() => {
  const rel = def.value?.pluginUiUrl
  if (!rel) return ''
  const base = `${cleanBaseUrl(settings.normalizedUrl)}${rel.startsWith('/') ? '' : '/'}${rel}`
  const route = def.value?.pluginUiView?.route?.trim() || ''
  return route ? `${base}${route}` : base
})

const inlineSrc = computed(() => {
  if (!resolvedUiUrl.value) return ''
  const [basePart, hashPart] = resolvedUiUrl.value.split('#')
  const sep = basePart!.includes('?') ? '&' : '?'
  const withSeq = `${basePart}${sep}_v=${inlineReloadSeq.value}`
  return hashPart ? `${withSeq}#${hashPart}` : withSeq
})

/** 收集连入当前节点的上游输出（直接联动上游 widgets 与 outputs，连线或上游修改后立即同步） */
const upstreamInputs = computed<Record<string, string>>(() => {
  const result: Record<string, string> = {}
  const incoming = graph.edges.filter((e) => e.target === props.id)
  for (const edge of incoming) {
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    const targetPort = edge.targetHandle || def.value?.inputs[0]?.id || 'in'
    const srcPort = edge.sourceHandle || ''
    const outMap = collectCachedOutputs(src)
    const val =
      (srcPort && outMap[srcPort]) ||
      outMap.schema ||
      outMap.TEXT ||
      outMap.OUT ||
      src.data.previewText ||
      src.data.preview ||
      ''
    if (val) result[targetPort] = String(val)
  }
  return result
})

const currentOutputs = computed<Record<string, string>>(() => {
  const merged: Record<string, string> = { ...(props.data.outputs ?? {}) }
  const raw = props.data.widgets?.__pluginOutputs
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v && !merged[k]) merged[k] = v
      }
    } catch {
      /* ignore */
    }
  }
  return merged
})

const previewImageUrl = computed(() => {
  if (props.data.preview) return props.data.preview
  const imgPort = def.value?.outputs.find((p) => p.type === 'IMAGE' || p.type === 'MEDIA')
  if (imgPort && currentOutputs.value[imgPort.id]) {
    const u = currentOutputs.value[imgPort.id]!
    if (u.startsWith('http') || u.startsWith('/') || u.startsWith('data:image')) return u
  }
  return ''
})

function onWidgetUpdate(key: string, val: WidgetValue) {
  graph.updateWidget(props.id, key, val)
}

function handleSaveOutputs(
  outputs: Record<string, string>,
  previewUrl?: string,
  widgets?: Record<string, WidgetValue>,
) {
  if (widgets) {
    for (const [k, v] of Object.entries(widgets)) {
      if (k === '__pluginOutputs') continue
      graph.updateWidget(props.id, k, v)
    }
  }
  graph.updateWidget(props.id, '__pluginOutputs', JSON.stringify(outputs))
  const node = graph.nodes.find((n) => n.id === props.id)
  if (node) {
    node.data.outputs = { ...(node.data.outputs ?? {}), ...outputs }
    if (previewUrl) node.data.preview = previewUrl
    if (outputs.schema && !node.data.previewText) {
      node.data.previewText = outputs.schema.slice(0, 240)
    } else if (outputs.TEXT && !node.data.previewText) {
      node.data.previewText = outputs.TEXT.slice(0, 240)
    }
  }
}

function postInitToInlineIframe() {
  const win = inlineIframeRef.value?.contentWindow
  if (!win || !def.value) return
  win.postMessage(
    {
      type: 'cf:init',
      pluginId: def.value.pluginId || '',
      nodeId: props.id,
      nodeKey: def.value.pluginNodeKey || '',
      theme: settings.uiTheme === 'light' ? 'light' : 'dark',
      inputs: { ...upstreamInputs.value },
      widgets: { ...props.data.widgets },
      outputs: { ...currentOutputs.value },
    },
    '*',
  )
}

function handleInlineLoad() {
  inlineLoading.value = false
  postInitToInlineIframe()
}

function reloadInlineIframe() {
  inlineLoading.value = true
  inlineReloadSeq.value += 1
}

// 上游输入或主题变化时自动同步到内联工作台
watch(
  () => JSON.stringify(upstreamInputs.value),
  () => {
    if (def.value?.pluginUiView?.mode === 'inline' && !inlineLoading.value) {
      postInitToInlineIframe()
    }
  },
)

watch(
  () => settings.uiTheme,
  (theme) => {
    if (def.value?.pluginUiView?.mode !== 'inline' || inlineLoading.value) return
    inlineIframeRef.value?.contentWindow?.postMessage(
      { type: 'cf:theme', theme: theme === 'light' ? 'light' : 'dark' },
      '*',
    )
  },
)

async function handleInlineMessage(event: MessageEvent) {
  if (def.value?.pluginUiView?.mode !== 'inline') return
  if (!inlineIframeRef.value?.contentWindow || event.source !== inlineIframeRef.value.contentWindow) {
    return
  }
  const msg = event.data as Record<string, unknown> | null
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return

  if (msg.type === 'cf:ready') {
    postInitToInlineIframe()
    return
  }

  if (msg.type === 'cf:save') {
    const nextOutputs: Record<string, string> = { ...currentOutputs.value }
    if (msg.outputs && typeof msg.outputs === 'object') {
      for (const [k, v] of Object.entries(msg.outputs as Record<string, unknown>)) {
        if (typeof v === 'string') nextOutputs[k] = v
        else if (v !== undefined && v !== null) nextOutputs[k] = JSON.stringify(v, null, 2)
      }
    }
    if (msg.schema !== undefined) {
      nextOutputs.schema =
        typeof msg.schema === 'string' ? msg.schema : JSON.stringify(msg.schema, null, 2)
    }
    let nextWidgets: Record<string, WidgetValue> | undefined
    if (msg.widgets && typeof msg.widgets === 'object') {
      nextWidgets = {}
      for (const [k, v] of Object.entries(msg.widgets as Record<string, unknown>)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          nextWidgets[k] = v
        } else if (v !== undefined && v !== null) {
          nextWidgets[k] = JSON.stringify(v)
        }
      }
    }
    handleSaveOutputs(nextOutputs, undefined, nextWidgets)
    if (!msg.silent) {
      toast.push('success', '已保存到画布节点', props.data.title)
    }
    return
  }

  if (msg.type === 'cf:export-asset') {
    const dataUrl = typeof msg.dataUrl === 'string' ? msg.dataUrl : ''
    if (!dataUrl) return
    const portId = typeof msg.portId === 'string' && msg.portId ? msg.portId : 'image'
    try {
      const res = await savePluginAssetApi(settings.normalizedUrl, {
        pluginId: def.value?.pluginId || '',
        dataUrl,
        kind: msg.kind === 'video' || msg.kind === 'audio' || msg.kind === 'html' ? msg.kind : 'image',
        nodeTitle: props.data.title,
      })
      const nextOutputs: Record<string, string> = { ...currentOutputs.value, [portId]: res.url }
      if (msg.schema !== undefined) {
        nextOutputs.schema =
          typeof msg.schema === 'string' ? msg.schema : JSON.stringify(msg.schema, null, 2)
      }
      handleSaveOutputs(nextOutputs, res.url)
      toast.push('success', '已导出到素材目录', props.data.title)
    } catch (err) {
      toast.push('error', '导出素材失败', err instanceof Error ? err.message : String(err))
    }
  }
}

const inlineBoxSize = ref({ w: 0, h: 0 })
let inlineResizeObserver: ResizeObserver | null = null

/** 画布小窗口内默认按至少 1440px 虚拟高清视口渲染插件工作台（如 3D 画布）；常规表单/列表组件声明 nativeViewport 时按 1:1 渲染 */
const VIRTUAL_INLINE_MIN_W = 1440
const inlineIframeStyle = computed(() => {
  if (def.value?.pluginUiView?.nativeViewport) {
    return { width: '100%', height: '100%' }
  }
  const { w, h } = inlineBoxSize.value
  if (isNativeFullscreen.value || w <= 0 || h <= 0 || w >= VIRTUAL_INLINE_MIN_W) {
    return { width: '100%', height: '100%' }
  }
  const scale = w / VIRTUAL_INLINE_MIN_W
  const virtualH = Math.max(200, Math.round(h / scale))
  return {
    width: `${VIRTUAL_INLINE_MIN_W}px`,
    height: `${virtualH}px`,
    transformOrigin: '0 0',
    transform: `scale(${scale})`,
  }
})

watch(
  inlineWrapRef,
  (el) => {
    inlineResizeObserver?.disconnect()
    inlineResizeObserver = null
    if (!el) return
    const sync = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        inlineBoxSize.value = { w: el.clientWidth, h: el.clientHeight }
      }
    }
    sync()
    inlineResizeObserver = new ResizeObserver(sync)
    inlineResizeObserver.observe(el)
  },
  { immediate: true },
)

onMounted(() => {
  window.addEventListener('message', handleInlineMessage)
  document.addEventListener('fullscreenchange', handleFullscreenChange)
})

onBeforeUnmount(() => {
  inlineResizeObserver?.disconnect()
  inlineResizeObserver = null
  window.removeEventListener('message', handleInlineMessage)
  document.removeEventListener('fullscreenchange', handleFullscreenChange)
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #header-actions>
      <template v-if="def?.pluginUiView?.mode === 'inline' && resolvedUiUrl">
        <button
          class="nodrag nopan flex size-5 items-center justify-center rounded-md text-ui-400 transition-colors duration-150 hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          title="刷新工作台"
          @mousedown.stop
          @click.stop="reloadInlineIframe"
        >
          <RefreshCw :size="11" />
        </button>
        <button
          class="nodrag nopan flex h-5 items-center justify-center gap-1 rounded-md bg-[var(--overlay-soft)] px-1.5 text-[10px] text-ui-200 transition-colors duration-150 hover:bg-accent/20 hover:text-accent-hi"
          title="全屏预览"
          @mousedown.stop
          @click.stop="openFullscreenPreview"
        >
          <Maximize2 :size="10" />
          <span>全屏</span>
        </button>
      </template>
    </template>

    <template #widgets>
      <div class="mt-1.5 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 声明式参数表单 -->
        <WidgetField
          v-for="widget in def?.widgets ?? []"
          :key="widget.key"
          :widget="widget"
          :value="data.widgets[widget.key] ?? widget.default"
          @update="(val: WidgetValue) => onWidgetUpdate(widget.key, val)"
        />

        <!-- 交互快照预览（非内联视图时展示） -->
        <div
          v-if="previewImageUrl && def?.pluginUiView?.mode !== 'inline'"
          class="overflow-hidden rounded-lg bg-black/20"
        >
          <img
            :src="previewImageUrl"
            alt="插件预览"
            class="max-h-36 w-full object-cover"
          />
        </div>

        <!-- 内联 UI 视图：直接在工作区画布内渲染（全屏弹窗回退打开时自动卸载，保证永远单实例） -->
        <div
          v-if="def?.pluginUiView?.mode === 'inline' && inlineSrc && !modalOpen"
          ref="inlineWrapRef"
          class="nodrag nopan relative min-h-[260px] flex-1 overflow-hidden rounded-xl bg-black/15"
          :style="isNativeFullscreen || data.height ? undefined : { height: `${def.pluginUiView.height ?? 420}px` }"
          @mousedown.stop
          @wheel.stop
        >
          <div
            v-if="inlineLoading"
            class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/25"
          >
            <a-spin size="small" />
          </div>

          <!-- 原生全屏时左上角悬浮退出按钮 -->
          <div
            v-if="isNativeFullscreen"
            class="absolute left-4 top-4 z-20 flex items-center gap-1.5"
          >
            <a-button type="primary" size="small" shape="round" @click="exitFullscreenPreview">
              <Minimize2 :size="12" />
              <span>退出全屏</span>
            </a-button>
          </div>

          <iframe
            ref="inlineIframeRef"
            :src="inlineSrc"
            class="absolute left-0 top-0 border-0"
            :style="inlineIframeStyle"
            allow="clipboard-read; clipboard-write; fullscreen"
            @load="handleInlineLoad"
          />
        </div>

        <!-- 弹窗式交互入口按钮 -->
        <a-button
          v-if="def?.pluginUiView?.mode === 'modal' && resolvedUiUrl"
          type="primary"
          size="small"
          block
          class="nodrag nopan"
          @mousedown.stop
          @click.stop="modalOpen = true"
        >
          <ExternalLink :size="12" />
          <span>{{ def.pluginUiView.buttonLabel || '打开插件工作台' }}</span>
        </a-button>
      </div>
    </template>
  </BaseNode>

  <!-- 全屏弹窗工作台（modal 模式主入口 / inline 模式点击右上角全屏查看） -->
  <PluginUiModal
    v-if="def?.pluginUiView && resolvedUiUrl"
    v-model:open="modalOpen"
    :title="`${def.pluginName || '插件'} · ${data.title}`"
    :plugin-id="def.pluginId || ''"
    :node-id="id"
    :node-key="def.pluginNodeKey || ''"
    :ui-url="resolvedUiUrl"
    :inputs="upstreamInputs"
    :widgets="data.widgets"
    :outputs="currentOutputs"
    @save-outputs="handleSaveOutputs"
  />
</template>
