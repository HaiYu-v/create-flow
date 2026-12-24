import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { nativeStorage } from '@/services/projectRepository'
import {
  deleteMediaCacheItem,
  fetchMediaCache,
  fetchMediaMetaBatch,
  type MediaMetaItem,
  uploadMediaCacheFile,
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

  let revision = 0
  const uploads = new WeakMap<File, ReturnType<typeof uploadMediaCacheFile>>()

  function upload(file: File) {
    const pending = uploads.get(file)
    if (pending) return pending
    const request = uploadMediaCacheFile(useSettingsStore().normalizedUrl, file)
      .then((result) => {
        if (result.ok) void refresh()
        return result
      })
      .finally(() => uploads.delete(file))
    uploads.set(file, request)
    return request
  }

  async function readIndex(baseUrl: string) {
    if (!nativeStorage(baseUrl)) return fetchMediaCache(baseUrl)
    try {
      // 先让本机扫描资源目录中的 HTML，列表和筛选由画布读取。
      await fetch(baseUrl + '/api/media?syncOnly=1', { signal: AbortSignal.timeout(5000) }).catch(() => {})
      const records = await invoke<string[]>('media_index')
      return records.map((value) => {
        const item = JSON.parse(value) as MediaCacheItem
        item.url = baseUrl + '/api/media/' + encodeURIComponent(item.id)
        return item
      })
    } catch {
      return fetchMediaCache(baseUrl)
    }
  }

  async function refresh() {
    const request = ++revision
    const settings = useSettingsStore()
    loading.value = true
    try {
      const rows = await readIndex(settings.normalizedUrl)
      if (request === revision) items.value = rows
    } catch {
      /* server may be offline */
    } finally {
      if (request === revision) loading.value = false
    }
  }

  async function metadata(baseUrl: string, ids: string[]) {
    if (baseUrl !== useSettingsStore().normalizedUrl) return fetchMediaMetaBatch(baseUrl, ids)
    const index = new Map(items.value.map((item) => [item.id, item]))
    const found: Record<string, MediaMetaItem> = Object.create(null)
    const missing: string[] = []
    for (const id of ids) {
      const item = index.get(id)
      if (item) found[id] = { id, kind: item.kind, mime: item.mime, name: item.prompt || item.filename }
      else missing.push(id)
    }
    if (missing.length) Object.assign(found, await fetchMediaMetaBatch(baseUrl, missing))
    return found
  }

  async function remove(id: string): Promise<boolean> {
    const settings = useSettingsStore()
    const ok = await deleteMediaCacheItem(settings.normalizedUrl, id)
    if (ok) {
      revision++
      loading.value = false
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
    metadata,
    upload,
    remove,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useMediaStore, import.meta.hot))
}
