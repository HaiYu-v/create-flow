import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { fetchStoredSettings, saveStoredSettings } from '@/services/cloudApi'

export type ThemeId = 'dark' | 'light'

const KEY = 'createflow.settings.v1'

interface Persisted {
  baseUrl: string
  clientId: string
  uiTheme: ThemeId
  showGrid: boolean
  showMinimap: boolean
  panelCollapsed: boolean
}

function makeClientId(): string {
  return `createflow-${Math.random().toString(36).slice(2, 10)}`
}

function load(): Persisted {
  const fallback: Persisted = {
    baseUrl: 'http://127.0.0.1:8188',
    clientId: makeClientId(),
    uiTheme: 'dark',
    showGrid: true,
    showMinimap: true,
    panelCollapsed: false,
  }
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<Persisted>
    return {
      baseUrl: parsed.baseUrl?.trim() || fallback.baseUrl,
      clientId: parsed.clientId || fallback.clientId,
      uiTheme: parsed.uiTheme === 'light' ? 'light' : 'dark',
      showGrid: parsed.showGrid !== false,
      showMinimap: parsed.showMinimap !== false,
      panelCollapsed: parsed.panelCollapsed === true,
    }
  } catch {
    return fallback
  }
}

export const useSettingsStore = defineStore('settings', () => {
  const initial = load()

  const baseUrl = ref(initial.baseUrl)
  const clientId = ref(initial.clientId)
  const uiTheme = ref<ThemeId>(initial.uiTheme)
  const showGrid = ref(initial.showGrid)
  const showMinimap = ref(initial.showMinimap)
  const panelCollapsed = ref(initial.panelCollapsed)

  const serverOnline = ref<boolean | null>(null)
  const serverDetail = ref('未检测')
  const dbPath = ref('')
  const checking = ref(false)
  let hydrating = false

  const normalizedUrl = computed(() => baseUrl.value.replace(/\/+$/, ''))
  const isLight = computed(() => uiTheme.value === 'light')

  function applyTheme() {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    root.dataset.theme = uiTheme.value
    root.style.colorScheme = uiTheme.value
  }

  watch(uiTheme, applyTheme, { immediate: true })

  function snapshot(): Persisted {
    return {
      baseUrl: baseUrl.value,
      clientId: clientId.value,
      uiTheme: uiTheme.value,
      showGrid: showGrid.value,
      showMinimap: showMinimap.value,
      panelCollapsed: panelCollapsed.value,
    }
  }

  async function hydrateFromDb() {
    const saved = await fetchStoredSettings<Partial<Persisted>>(normalizedUrl.value)
    if (!saved) {
      void saveStoredSettings(normalizedUrl.value, snapshot())
      return
    }
    hydrating = true
    try {
      if (saved.baseUrl?.trim()) baseUrl.value = saved.baseUrl.trim()
      if (saved.clientId) clientId.value = saved.clientId
      if (saved.uiTheme === 'light' || saved.uiTheme === 'dark') uiTheme.value = saved.uiTheme
      if (typeof saved.showGrid === 'boolean') showGrid.value = saved.showGrid
      if (typeof saved.showMinimap === 'boolean') showMinimap.value = saved.showMinimap
      if (typeof saved.panelCollapsed === 'boolean') panelCollapsed.value = saved.panelCollapsed
    } finally {
      hydrating = false
    }
  }

  watch(
    [baseUrl, uiTheme, showGrid, showMinimap, panelCollapsed],
    () => {
      const data = snapshot()
      try {
        localStorage.setItem(KEY, JSON.stringify(data))
      } catch {
        /* storage unavailable */
      }
      if (!hydrating) {
        void saveStoredSettings(normalizedUrl.value, data)
      }
    },
    { deep: false },
  )

  function toggleCollapsed() {
    panelCollapsed.value = !panelCollapsed.value
  }

  return {
    baseUrl,
    normalizedUrl,
    clientId,
    uiTheme,
    isLight,
    showGrid,
    showMinimap,
    panelCollapsed,
    serverOnline,
    serverDetail,
    dbPath,
    checking,
    hydrateFromDb,
    toggleCollapsed,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useSettingsStore, import.meta.hot))
}
