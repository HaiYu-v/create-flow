<script setup lang="ts">
import { computed, ref } from 'vue'
import { ExternalLink, Puzzle } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import WidgetField from '@/components/WidgetField.vue'
import PluginUiModal from '@/components/PluginUiModal.vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { cleanBaseUrl } from '@/services/http'
import type { GraphNodeData, WidgetValue } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const modalOpen = ref(false)

const def = computed(() => NODE_DEFS[props.data.kind])

const resolvedUiUrl = computed(() => {
  const rel = def.value?.pluginUiUrl
  if (!rel) return ''
  const base = `${cleanBaseUrl(settings.normalizedUrl)}${rel.startsWith('/') ? '' : '/'}${rel}`
  const route = def.value?.pluginUiView?.route?.trim() || ''
  return route ? `${base}${route}` : base
})

/** 收集连入当前节点的上游输出（方便交互弹窗打开时直接拿到上游 Schema/数据） */
const upstreamInputs = computed<Record<string, string>>(() => {
  const result: Record<string, string> = {}
  const incoming = graph.edges.filter((e) => e.target === props.id)
  for (const edge of incoming) {
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    const targetPort = edge.targetHandle || def.value?.inputs[0]?.id || 'in'
    const srcPort = edge.sourceHandle || ''
    const outMap = src.data.outputs ?? {}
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

function handleSaveOutputs(outputs: Record<string, string>, previewUrl?: string) {
  graph.updateWidget(props.id, '__pluginOutputs', JSON.stringify(outputs))
  const node = graph.nodes.find((n) => n.id === props.id)
  if (node) {
    node.data.outputs = { ...(node.data.outputs ?? {}), ...outputs }
    if (previewUrl) node.data.preview = previewUrl
    if (outputs.schema && !node.data.previewText) {
      node.data.previewText = outputs.schema.slice(0, 240)
    }
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-1.5 flex flex-col gap-2">
        <!-- 插件来源标识 -->
        <div
          v-if="def?.pluginName"
          class="flex items-center gap-1.5 rounded-lg bg-[var(--overlay-faint)] px-2 py-1 text-[10px] text-ui-400"
        >
          <span class="flex items-center justify-center text-accent-hi">
            <Puzzle :size="11" />
          </span>
          <span class="truncate">{{ def.pluginName }}</span>
        </div>

        <!-- 声明式参数表单 -->
        <WidgetField
          v-for="widget in def?.widgets ?? []"
          :key="widget.key"
          :widget="widget"
          :value="data.widgets[widget.key] ?? widget.default"
          @update="(val: WidgetValue) => onWidgetUpdate(widget.key, val)"
        />

        <!-- 交互快照预览 -->
        <div
          v-if="previewImageUrl"
          class="overflow-hidden rounded-lg bg-black/20"
        >
          <img
            :src="previewImageUrl"
            alt="插件预览"
            class="max-h-36 w-full object-cover"
          />
        </div>

        <!-- 内联 UI 视图 -->
        <div
          v-if="def?.pluginUiView?.mode === 'inline' && resolvedUiUrl"
          class="nodrag nopan overflow-hidden rounded-lg bg-black/20"
          :style="{ height: `${def.pluginUiView.height ?? 220}px` }"
        >
          <iframe
            :src="resolvedUiUrl"
            class="h-full w-full border-0"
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
          <span class="flex items-center justify-center gap-1.5">
            <ExternalLink :size="12" />
            {{ def.pluginUiView.buttonLabel || '打开插件工作台' }}
          </span>
        </a-button>
      </div>
    </template>
  </BaseNode>

  <!-- 插件弹窗工作台 -->
  <PluginUiModal
    v-if="def?.pluginUiView?.mode === 'modal' && resolvedUiUrl"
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
