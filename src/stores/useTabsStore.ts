import { acceptHMRUpdate, defineStore } from 'pinia'
import { ref } from 'vue'

export const NODE_LIBRARY_TAB_KEY = '__node_library__'

export type WorkbenchTabKind = 'workflow' | 'nodes'

/** One tab = one open pipeline or tool view (e.g. Node Library). Locked tabs survive "close all" and cannot be dragged. */
export interface WorkbenchTab {
  key: string
  title: string
  locked: boolean
  kind?: WorkbenchTabKind
}

/**
 * Tab strip model, ported from the material workbench:
 * open / close / close-others / close-right / close-all / lock / reorder.
 * Closing returns the key that should become active so callers can switch.
 */
export const useTabsStore = defineStore('tabs', () => {
  const tabs = ref<WorkbenchTab[]>([])
  const activeKey = ref('')

  function open(key: string, title: string, kind: WorkbenchTabKind = 'workflow') {
    const existing = tabs.value.find((tab) => tab.key === key)
    if (existing) {
      existing.title = title
      existing.kind = kind
      activeKey.value = key
      return
    }
    tabs.value = [...tabs.value, { key, title, locked: false, kind }]
    activeKey.value = key
  }

  function openNodeLibrary() {
    open(NODE_LIBRARY_TAB_KEY, '节点库', 'nodes')
  }

  function activate(key: string) {
    if (tabs.value.some((tab) => tab.key === key)) {
      activeKey.value = key
    }
  }

  function rename(key: string, title: string) {
    const tab = tabs.value.find((item) => item.key === key)
    if (tab && tab.title !== title) tab.title = title
  }

  function close(key: string): string {
    const index = tabs.value.findIndex((tab) => tab.key === key)
    if (index < 0) return activeKey.value
    if (tabs.value[index].locked) return activeKey.value

    tabs.value = tabs.value.filter((tab) => tab.key !== key)
    if (activeKey.value !== key) return activeKey.value

    const next = tabs.value[index - 1] ?? tabs.value[index] ?? null
    activeKey.value = next?.key ?? ''
    return activeKey.value
  }

  function closeOthers(key: string): string {
    tabs.value = tabs.value.filter((tab) => tab.locked || tab.key === key)
    activeKey.value = key
    return key
  }

  function closeRight(key: string): string {
    const index = tabs.value.findIndex((tab) => tab.key === key)
    if (index < 0) return activeKey.value

    const keep = tabs.value.slice(0, index + 1)
    const fixedRight = tabs.value.slice(index + 1).filter((tab) => tab.locked)
    const removed = tabs.value.slice(index + 1).filter((tab) => !tab.locked)
    tabs.value = [...keep, ...fixedRight]

    if (removed.some((tab) => tab.key === activeKey.value)) activeKey.value = key
    return activeKey.value
  }

  function closeAll(): string {
    tabs.value = tabs.value.filter((tab) => tab.locked)
    activeKey.value = tabs.value[0]?.key ?? ''
    return activeKey.value
  }

  function toggleLock(key: string) {
    const tab = tabs.value.find((item) => item.key === key)
    if (tab) tab.locked = !tab.locked
  }

  /** Live reorder while dragging; locked tabs stay put and cannot be targets. */
  function move(from: number, to: number) {
    const list = tabs.value
    if (from < 0 || from >= list.length || to < 0 || to >= list.length) return
    if (from === to) return
    if (list[from].locked || list[to].locked) return

    const [tab] = list.splice(from, 1)
    list.splice(to, 0, tab)
    tabs.value = [...list]
  }

  function reset() {
    tabs.value = []
    activeKey.value = ''
  }

  return {
    tabs,
    activeKey,
    open,
    openNodeLibrary,
    activate,
    rename,
    close,
    closeOthers,
    closeRight,
    closeAll,
    toggleLock,
    move,
    reset,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTabsStore, import.meta.hot))
}
