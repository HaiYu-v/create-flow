import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  deleteCredential as deleteRemoteCredential,
  listCredentials,
  renameCredential as renameRemoteCredential,
  setCredential as setRemoteCredential,
} from '@/services/cloudApi'
import { useSettingsStore } from '@/stores/useSettingsStore'

/**
 * 凭据状态：只缓存「引用 → 脱敏预览」，明文密钥从不进入前端。
 * 保存时写一次（只写），之后只能看到 `sk-••••••abcd` 这样的预览。
 */
export const useCredentialStore = defineStore('credentials', () => {
  const previews = ref<Record<string, string>>({})
  const loaded = ref(false)
  const error = ref<string | null>(null)

  const configured = computed(() => (ref_: string) => Boolean(previews.value[ref_]))

  function previewOf(ref_: string) {
    return previews.value[ref_] ?? ''
  }

  async function refresh() {
    const settings = useSettingsStore()
    try {
      const list = await listCredentials(settings.normalizedUrl)
      const next: Record<string, string> = {}
      for (const item of list) next[item.ref] = item.preview
      previews.value = next
      error.value = null
      loaded.value = true
    } catch (caught) {
      error.value = caught instanceof Error ? caught.message : String(caught)
    }
  }

  /** 只写：服务端回脱敏预览，明文不留在内存里。 */
  async function save(ref_: string, value: string) {
    const settings = useSettingsStore()
    const info = await setRemoteCredential(settings.normalizedUrl, ref_, value)
    previews.value = { ...previews.value, [info.ref]: info.preview }
    return info.preview
  }

  async function remove(ref_: string) {
    const settings = useSettingsStore()
    await deleteRemoteCredential(settings.normalizedUrl, ref_)
    const next = { ...previews.value }
    delete next[ref_]
    previews.value = next
  }

  async function rename(oldRef: string, newRef: string) {
    const settings = useSettingsStore()
    const info = await renameRemoteCredential(settings.normalizedUrl, oldRef, newRef)
    const next = { ...previews.value }
    delete next[oldRef]
    next[info.ref] = info.preview
    previews.value = next
    return info
  }

  return { previews, loaded, error, configured, previewOf, refresh, save, remove, rename }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useCredentialStore, import.meta.hot))
}
