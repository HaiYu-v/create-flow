<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ExternalLink, Minimize2, RefreshCw } from '@lucide/vue'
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
  presentation?: 'fullscreen' | 'dialog'
  dialogWidth?: number | string
  dialogHeight?: number | string
}>()

const emit = defineEmits<{
  (
    e: 'save-outputs',
    outputs: Record<string, string>,
    previewUrl?: string,
    widgets?: Record<string, WidgetValue>,
    replaceOutputs?: boolean,
  ): void
}>()

const settings = useSettingsStore()
const toast = useToastStore()
const iframeRef = ref<HTMLIFrameElement | null>(null)
const loading = ref(true)
const reloadSeq = ref(0)
const isDialog = computed(() => props.presentation === 'dialog')
const resolvedDialogWidth = computed(() => props.dialogWidth ?? 'min(1120px, 90vw)')
const resolvedDialogHeight = computed(() => {
  if (typeof props.dialogHeight === 'number') return `${props.dialogHeight}px`
  return props.dialogHeight ?? 'min(720px, 80vh)'
})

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
      theme: settings.uiTheme === 'light' ? 'light' : 'dark',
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

watch(open, (isOpen) => {
  if (isOpen) loading.value = true
})

function handleKeydown(event: KeyboardEvent) {
  if (open.value && event.key === 'Escape') {
    open.value = false
  }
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

  if (data.type === 'cf:close-modal') {
    open.value = false
    return
  }

  if (data.type === 'cf:save') {
    const replaceOutputs = data.replaceOutputs === true
    const nextOutputs: Record<string, string> = replaceOutputs ? {} : { ...props.outputs }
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
    let nextWidgets: Record<string, WidgetValue> | undefined
    if (data.widgets && typeof data.widgets === 'object') {
      nextWidgets = {}
      for (const [k, v] of Object.entries(data.widgets as Record<string, unknown>)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          nextWidgets[k] = v
        } else if (v !== undefined && v !== null) {
          nextWidgets[k] = JSON.stringify(v)
        }
      }
    }
    emit('save-outputs', nextOutputs, undefined, nextWidgets, replaceOutputs)
    if (!data.silent) {
      toast.push('success', '已保存到画布节点', props.title)
    }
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
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('message', handleWindowMessage)
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <!-- 居中弹窗模式（如素材列表选择素材弹窗） -->
  <a-modal
    v-if="isDialog"
    v-model:open="open"
    :width="resolvedDialogWidth"
    centered
    destroy-on-close
    :footer="null"
    :body-style="{ padding: '0' }"
  >
    <template #title>
      <div class="flex items-center justify-between gap-2 pr-7">
        <span class="truncate text-[13px] font-medium text-ui-100">{{ title }}</span>
        <a-button size="small" class="flex items-center gap-1" @click="reloadIframe">
          <RefreshCw :size="12" />
          <span>刷新</span>
        </a-button>
      </div>
    </template>

    <!-- 弹窗 iframe 内容区 -->
    <div
      class="relative w-full overflow-hidden rounded-b-lg bg-black/20"
      :style="{ height: resolvedDialogHeight }"
    >
      <div
        v-if="loading"
        class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/30"
      >
        <a-spin tip="正在加载..." />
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

  <!-- 全屏预览层 -->
  <a-modal
    v-else
    :open="open"
    :footer="null"
    :closable="false"
    width="100vw"
    :style="{ top: '0px', paddingBottom: '0px', maxWidth: '100vw' }"
    :body-style="{ padding: '0px', height: '100vh' }"
    @cancel="open = false"
  >
    <div class="flex h-full flex-col bg-ui-950">
      <!-- 顶部精简操作栏 -->
      <div class="flex h-10 shrink-0 items-center justify-between bg-ui-900/95 px-3">
        <span class="truncate text-[13px] font-medium text-ui-100">{{ title }}</span>
        <div class="flex items-center gap-1.5">
          <a-button size="small" @click="reloadIframe">
            <RefreshCw :size="12" />
            <span>刷新</span>
          </a-button>
          <a-button
            v-if="fullSrc"
            size="small"
            :href="fullSrc"
            target="_blank"
          >
            <ExternalLink :size="12" />
            <span>新窗口</span>
          </a-button>
          <a-button type="primary" size="small" @click="open = false">
            <Minimize2 :size="12" />
            <span>退出全屏</span>
          </a-button>
        </div>
      </div>

      <!-- 全屏内容区 -->
      <div class="relative min-h-0 flex-1 bg-black/20">
        <div
          v-if="loading"
          class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/30"
        >
          <a-spin tip="正在加载..." />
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
    </div>
  </a-modal>
</template>
