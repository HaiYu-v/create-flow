<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { PluginSidebarMenuEntry } from '@/stores/usePluginStore'

const props = defineProps<{
  menu: PluginSidebarMenuEntry
}>()

const settings = useSettingsStore()
const iframeRef = ref<HTMLIFrameElement | null>(null)
const loading = ref(true)
/** 按插件记录首次加载时的入口 URL，同一插件切菜单只发 postMessage 不重刷 */
const mountedPluginId = ref('')
const iframeSrc = ref('')

const baseEntryUrl = computed(() => {
  if (!props.menu.uiEntryUrl) return ''
  const url = `${settings.normalizedUrl}${props.menu.uiEntryUrl}`
  const sep = url.includes('?') ? '&' : '?'
  const theme = settings.uiTheme === 'light' ? 'light' : 'dark'
  return `${url}${sep}embed=1&theme=${theme}`
})

function buildFullSrc(menu: PluginSidebarMenuEntry): string {
  const base = baseEntryUrl.value
  if (!base) return ''
  const route = menu.route?.trim() || ''
  if (!route) return base
  return `${base}${route.startsWith('#') ? route : `#${route}`}`
}

function sendToIframe(payload: Record<string, unknown>) {
  iframeRef.value?.contentWindow?.postMessage(payload, '*')
}

function syncRoute() {
  sendToIframe({
    type: 'cf:navigate',
    route: props.menu.route || '',
    theme: settings.uiTheme === 'light' ? 'light' : 'dark',
  })
}

watch(
  () => props.menu,
  (next) => {
    if (mountedPluginId.value !== next.pluginId || !iframeSrc.value) {
      loading.value = true
      mountedPluginId.value = next.pluginId
      iframeSrc.value = buildFullSrc(next)
      return
    }
    syncRoute()
  },
  { immediate: true },
)

watch(
  () => settings.uiTheme,
  (theme) => {
    sendToIframe({
      type: 'cf:theme',
      theme: theme === 'light' ? 'light' : 'dark',
    })
  },
)

function handleIframeLoad() {
  loading.value = false
  syncRoute()
}

function handleMessage(event: MessageEvent) {
  if (iframeRef.value?.contentWindow && event.source !== iframeRef.value.contentWindow) return
  const data = event.data as Record<string, unknown> | null
  if (!data || typeof data !== 'object' || typeof data.type !== 'string') return
  if (data.type === 'cf:ready') {
    loading.value = false
    syncRoute()
  }
}

onMounted(() => {
  window.addEventListener('message', handleMessage)
})

onBeforeUnmount(() => {
  window.removeEventListener('message', handleMessage)
})
</script>

<template>
  <!-- 插件侧栏独立视图 -->
  <div class="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-ui-950">
    <!-- 加载过渡 -->
    <div
      v-if="loading"
      class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-ui-950/60"
    >
      <a-spin tip="正在加载..." />
    </div>

    <iframe
      v-if="iframeSrc"
      ref="iframeRef"
      :src="iframeSrc"
      class="h-full w-full border-0"
      allow="clipboard-read; clipboard-write"
      @load="handleIframeLoad"
    />
  </div>
</template>
