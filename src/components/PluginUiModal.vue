<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ExternalLink, RefreshCw } from '@lucide/vue'
import { savePluginAssetApi } from '@/services/pluginApi'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { WidgetValue } from '@/types/graph'

const open = defineModel<boolean>('open', { default: false })

const props = defineProps<{
  title: string
  pluginId: string
  nodeId: string
  nodeKey: string
  uiUrl: string
  inputs: Record<string, string>
  widgets: Record<string, WidgetValue>
  outputs: Record<string, string>
}>()

const emit = defineEmits<{
  (e: 'save-outputs', outputs: Record<string, string>, previewUrl?: string): void
}>()

const settings = useSettingsStore()
const toast = useToastStore()
const iframeRef = ref<HTMLIFrameElement | null>(null)
const loading = ref(true)
const reloadSeq = ref(0)

const fullSrc = computed(() => {
  if (!props.uiUrl) return ''
  const [basePart, hashPart] = props.uiUrl.split('#')
  const sep = basePart!.includes('?') ? '&' : '?'
  const withSeq = `${basePart}${sep}_v=${reloadSeq.value}`
  return hashPart ? `${withSeq}#${hashPart}` : withSeq
})

function postInitToIframe() {
  const win = iframeRef.value?.contentWindow
  if (!win) return
  win.postMessage(
    {
      type: 'cf:init',
      pluginId: props.pluginId,
      nodeId: props.nodeId,
      nodeKey: props.nodeKey,
      inputs: { ...props.inputs },
      widgets: { ...props.widgets },
      outputs: { ...props.outputs },
    },
    '*',
  )
}

function handleIframeLoad() {
  loading.value = false
  postInitToIframe()
}

function reloadIframe() {
  loading.value = true
  reloadSeq.value += 1
}

async function handleWindowMessage(event: MessageEvent) {
  if (!open.value) return
  if (iframeRef.value?.contentWindow && event.source !== iframeRef.value.contentWindow) return
  const data = event.data as Record<string, unknown> | null
  if (!data || typeof data !== 'object' || typeof data.type !== 'string') return

  if (data.type === 'cf:ready') {
    postInitToIframe()
    return
  }

  if (data.type === 'cf:save') {
    const nextOutputs: Record<string, string> = { ...props.outputs }
    if (data.outputs && typeof data.outputs === 'object') {
      for (const [k, v] of Object.entries(data.outputs as Record<string, unknown>)) {
        if (typeof v === 'string') nextOutputs[k] = v
        else if (v !== undefined && v !== null) nextOutputs[k] = JSON.stringify(v, null, 2)
      }
    }
    if (data.schema !== undefined) {
      nextOutputs.schema =
        typeof data.schema === 'string' ? data.schema : JSON.stringify(data.schema, null, 2)
    }
    emit('save-outputs', nextOutputs)
    toast.push('success', '已保存到画布节点', props.title)
    return
  }

  if (data.type === 'cf:export-asset') {
    const dataUrl = typeof data.dataUrl === 'string' ? data.dataUrl : ''
    if (!dataUrl) return
    const portId = typeof data.portId === 'string' && data.portId ? data.portId : 'image'
    try {
      const res = await savePluginAssetApi(settings.normalizedUrl, {
        pluginId: props.pluginId,
        dataUrl,
        kind: data.kind === 'video' || data.kind === 'audio' || data.kind === 'html' ? data.kind : 'image',
        nodeTitle: props.title,
      })
      const nextOutputs: Record<string, string> = { ...props.outputs, [portId]: res.url }
      if (data.schema !== undefined) {
        nextOutputs.schema =
          typeof data.schema === 'string' ? data.schema : JSON.stringify(data.schema, null, 2)
      }
      emit('save-outputs', nextOutputs, res.url)
      toast.push('success', '已导出到素材目录并回写节点', props.title)
    } catch (err) {
      toast.push('error', '导出素材失败', err instanceof Error ? err.message : String(err))
    }
  }
}

onMounted(() => {
  window.addEventListener('message', handleWindowMessage)
})

onBeforeUnmount(() => {
  window.removeEventListener('message', handleWindowMessage)
})
</script>

<template>
  <!-- 插件全屏交互弹窗 -->
  <a-modal
    v-model:open="open"
    width="94vw"
    centered
    :footer="null"
    :destroy-on-close="true"
  >
    <template #title>
      <div class="flex items-center justify-between pr-8">
        <span class="truncate text-[13px] font-medium">{{ title }}</span>
        <div class="flex items-center gap-1.5">
          <a-button size="small" @click="reloadIframe">
            <span class="flex items-center justify-center gap-1">
              <RefreshCw :size="12" />
              刷新
            </span>
          </a-button>
          <a-button
            v-if="fullSrc"
            size="small"
            :href="fullSrc"
            target="_blank"
          >
            <span class="flex items-center justify-center gap-1">
              <ExternalLink :size="12" />
              新窗口打开
            </span>
          </a-button>
        </div>
      </div>
    </template>

    <div class="relative h-[82vh] w-full overflow-hidden rounded-xl bg-black/20">
      <div
        v-if="loading"
        class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/30"
      >
        <a-spin tip="正在加载插件工作台..." />
      </div>
      <iframe
        v-if="fullSrc"
        ref="iframeRef"
        :src="fullSrc"
        class="h-full w-full border-0"
        allow="clipboard-read; clipboard-write"
        @load="handleIframeLoad"
      />
    </div>
  </a-modal>
</template>
