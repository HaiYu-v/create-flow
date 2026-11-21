import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  deleteMediaCacheItem,
  fetchMediaCache,
  type MediaCacheItem,
  type MediaKind,
} from '@/services/cloudApi'
import { useSettingsStore } from '@/stores/useSettingsStore'

export const useMediaStore = defineStore('media', () => {
  const items = ref<MediaCacheItem[]>([])
  const loading = ref(false)
  const filter = ref<'all' | MediaKind>('all')

  const filteredItems = computed(() => {
    if (filter.value === 'all') return items.value
    return items.value.filter((item) => item.kind === filter.value)
  })

  async function refresh() {
    const settings = useSettingsStore()
    loading.value = true
    try {
      items.value = await fetchMediaCache(settings.normalizedUrl)
    } catch {
      /* server may be offline */
    } finally {
      loading.value = false
    }
  }

  async function remove(id: string): Promise<boolean> {
    const settings = useSettingsStore()
    const ok = await deleteMediaCacheItem(settings.normalizedUrl, id)
    if (ok) {
      items.value = items.value.filter((item) => item.id !== id)
    }
    return ok
  }

  return {
    items,
    loading,
    filter,
    filteredItems,
    refresh,
    remove,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useMediaStore, import.meta.hot))
}
