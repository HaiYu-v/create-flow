import { defineStore } from 'pinia'
import { computed, markRaw, ref } from 'vue'
import { Puzzle } from '@lucide/vue'
import {
  fetchPlugins,
  installPluginFromDirApi,
  installPluginFromZipApi,
  reloadPluginsApi,
  revealPluginsDirApi,
  savePluginConfigApi,
  togglePluginApi,
  uninstallPluginApi,
} from '@/services/pluginApi'
import { syncPluginNodeDefs } from '@/data/nodeDefs'
import { syncPluginNodeComponents } from '@/data/nodeComponentRegistry'
import { useSettingsStore } from './useSettingsStore'
import type { NodeDefinition, WidgetValue } from '@/types/graph'
import { makePluginNodeKind, type InstalledPluginRecord } from '@/types/plugin'

const PLUGINS_CACHE_KEY = 'cf_plugins_cache_v1'

export interface PluginSidebarMenuEntry {
  id: string
  pluginId: string
  pluginName: string
  key: string
  title: string
  icon?: string
  uiEntryUrl: string
  route?: string
}

export const usePluginStore = defineStore('plugins', () => {
  const settings = useSettingsStore()

  const plugins = ref<InstalledPluginRecord[]>([])
  const pluginsDir = ref('')
  const defaultPluginsDir = ref('')
  const loading = ref(false)
  const initialized = ref(false)

  const enabledPlugins = computed(() => plugins.value.filter((p) => p.enabled && !p.error))

  const sidebarMenus = computed<PluginSidebarMenuEntry[]>(() => {
    const out: PluginSidebarMenuEntry[] = []
    for (const plugin of enabledPlugins.value) {
      if (!plugin.uiEntryUrl || !plugin.manifest.sidebarMenus?.length) continue
      for (const m of plugin.manifest.sidebarMenus) {
        out.push({
          id: `${plugin.id}:${m.key}`,
          pluginId: plugin.id,
          pluginName: plugin.manifest.name,
          key: m.key,
          title: m.title,
          icon: m.icon,
          uiEntryUrl: plugin.uiEntryUrl,
          route: m.route,
        })
      }
    }
    return out
  })

  function applyPluginsToCanvas(list: InstalledPluginRecord[], persistCache = true) {
    plugins.value = list
    if (persistCache) {
      try {
        localStorage.setItem(PLUGINS_CACHE_KEY, JSON.stringify(list))
      } catch {
        /* ignore */
      }
    }
    const defs: NodeDefinition[] = []
    const kinds: string[] = []
    for (const plugin of list) {
      if (!plugin.enabled || plugin.error) continue
      for (const node of plugin.manifest.nodes) {
        const kind = makePluginNodeKind(plugin.id, node.key)
        kinds.push(kind)
        defs.push({
          kind,
          title: node.title,
          typeName: plugin.manifest.name,
          category: node.category,
          icon: markRaw(Puzzle),
          description: node.description || `${plugin.manifest.name} 插件节点`,
          inputs: node.inputs,
          outputs: node.outputs,
          widgets: node.widgets,
          width: node.width ?? 260,
          pluginId: plugin.id,
          pluginName: plugin.manifest.name,
          pluginNodeKey: node.key,
          pluginUiUrl: plugin.uiEntryUrl,
          pluginUiView: node.uiView,
        })
      }
    }
    syncPluginNodeDefs(defs)
    syncPluginNodeComponents(kinds)
  }

  // 启动或热重载时，先同步从本地缓存恢复已启用插件，避免首屏加载或 HMR 丢失插件节点
  try {
    const rawCache = localStorage.getItem(PLUGINS_CACHE_KEY)
    if (rawCache) {
      const cached = JSON.parse(rawCache) as InstalledPluginRecord[]
      if (Array.isArray(cached) && cached.length > 0) {
        applyPluginsToCanvas(cached, false)
      }
    }
  } catch {
    /* ignore */
  }

  async function refresh() {
    loading.value = true
    try {
      const res = await fetchPlugins(settings.normalizedUrl)
      pluginsDir.value = res.pluginsDir
      defaultPluginsDir.value = res.defaultPluginsDir
      applyPluginsToCanvas(res.plugins)
      initialized.value = true
      return res.plugins
    } catch {
      return plugins.value
    } finally {
      loading.value = false
    }
  }

  async function reload() {
    loading.value = true
    try {
      const res = await reloadPluginsApi(settings.normalizedUrl)
      applyPluginsToCanvas(res.plugins)
      return res.plugins
    } finally {
      loading.value = false
    }
  }

  async function installFromDir(dir: string, copy = false) {
    loading.value = true
    try {
      const res = await installPluginFromDirApi(settings.normalizedUrl, dir, copy)
      applyPluginsToCanvas(res.plugins)
      return res.plugin
    } finally {
      loading.value = false
    }
  }

  async function installFromZip(zipBase64: string, fileName: string) {
    loading.value = true
    try {
      const res = await installPluginFromZipApi(settings.normalizedUrl, zipBase64, fileName)
      applyPluginsToCanvas(res.plugins)
      return res.plugin
    } finally {
      loading.value = false
    }
  }

  async function toggle(id: string, enabled: boolean) {
    const res = await togglePluginApi(settings.normalizedUrl, id, enabled)
    applyPluginsToCanvas(res.plugins)
  }

  async function saveConfig(id: string, config: Record<string, WidgetValue>) {
    const res = await savePluginConfigApi(settings.normalizedUrl, id, config)
    applyPluginsToCanvas(res.plugins)
  }

  async function uninstall(id: string) {
    const res = await uninstallPluginApi(settings.normalizedUrl, id)
    applyPluginsToCanvas(res.plugins)
  }

  async function revealDir(path?: string) {
    return revealPluginsDirApi(settings.normalizedUrl, path)
  }

  return {
    plugins,
    pluginsDir,
    defaultPluginsDir,
    loading,
    initialized,
    enabledPlugins,
    sidebarMenus,
    refresh,
    reload,
    installFromDir,
    installFromZip,
    toggle,
    saveConfig,
    uninstall,
    revealDir,
  }
})
