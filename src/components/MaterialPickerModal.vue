<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileText,
  Film,
  Filter,
  FolderOpen,
  Image as ImageIcon,
  LoaderCircle,
  Music,
  RefreshCw,
  Search,
  Star,
  Tags,
  X,
} from '@lucide/vue'
import MaterialCascadeSelect from './material/MaterialCascadeSelect.vue'
import MaterialTagModePicker from './material/MaterialTagModePicker.vue'
import {
  FORMAT_TREE,
  KIND_KEYS,
  TAG_MODE_LABEL,
  type CascadeOption,
  type TagFilterMode,
  type TagGroupFilter,
} from './material/materialFormats'
import {
  fetchMaterialWorkbench,
  type WorkbenchAssetItem,
  type WorkbenchTagEdgeItem,
  type WorkbenchTagGroupItem,
  type WorkbenchTagItem,
} from '@/services/cloudApi'
import { useSettingsStore } from '@/stores/useSettingsStore'

const props = defineProps<{
  open: boolean
  selectedIds: number[]
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'confirm', assets: WorkbenchAssetItem[]): void
}>()

const settings = useSettingsStore()

type SortKey = 'createdAt' | 'name' | 'size' | 'rating'

const loading = ref(false)
const error = ref('')
const assets = ref<WorkbenchAssetItem[]>([])
const tags = ref<WorkbenchTagItem[]>([])
const tagEdges = ref<WorkbenchTagEdgeItem[]>([])
const tagGroups = ref<WorkbenchTagGroupItem[]>([])

/* ── Filter state (ported from material-work/library-home.vue) ── */
const tagKeyword = ref('')
const expandedKeys = ref<Set<string>>(new Set())
const tagMode = ref<TagFilterMode>('all')
const includeAll = ref<number[]>([])
const includeAny = ref<number[]>([])
const exclude = ref<number[]>([])
const untaggedOnly = ref(false)

/** 大类 + 具体扩展名一锅端（与 material-work FORMAT_TREE 完全一致） */
const formatIds = ref<string[]>([])
const dateFrom = ref('')
const dateTo = ref('')
const minRating = ref(0)
const keyword = ref('')
const sortKey = ref<SortKey>('createdAt')
const sortDesc = ref(true)

const draftIds = ref<number[]>([])

const tagFilter = computed<TagGroupFilter>({
  get: () => ({
    includeAll: includeAll.value,
    includeAny: includeAny.value,
    exclude: exclude.value,
  }),
  set: (next) => {
    untaggedOnly.value = false
    includeAll.value = next.includeAll
    includeAny.value = next.includeAny
    exclude.value = next.exclude
  },
})

/* ── DAG Tag Tree & Descendant Closure ── */

interface DagNode {
  nodeKey: string
  tag: WorkbenchTagItem
  depth: number
  children: DagNode[]
}

const tagMap = computed(() => new Map(tags.value.map((t) => [t.id, t])))

const childrenMap = computed(() => {
  const m = new Map<number, number[]>()
  for (const e of tagEdges.value) {
    const list = m.get(e.parentId) ?? []
    list.push(e.childId)
    m.set(e.parentId, list)
  }
  return m
})

const hasParentSet = computed(() => new Set(tagEdges.value.map((e) => e.childId)))

const descendantMap = computed(() => {
  const cache = new Map<number, Set<number>>()
  const visit = (id: number, visiting: Set<number>): Set<number> => {
    const hit = cache.get(id)
    if (hit) return hit
    const res = new Set<number>([id])
    visiting.add(id)
    for (const childId of childrenMap.value.get(id) ?? []) {
      if (visiting.has(childId)) continue
      for (const d of visit(childId, visiting)) res.add(d)
    }
    visiting.delete(id)
    cache.set(id, res)
    return res
  }
  for (const t of tags.value) visit(t.id, new Set())
  return cache
})

const dagRoots = computed<DagNode[]>(() => {
  const build = (tagId: number, pathKey: string, depth: number, seen: Set<number>): DagNode | null => {
    const tag = tagMap.value.get(tagId)
    if (!tag || seen.has(tagId)) return null
    const nextSeen = new Set(seen)
    nextSeen.add(tagId)
    const kids: DagNode[] = []
    for (const cid of childrenMap.value.get(tagId) ?? []) {
      const node = build(cid, `${pathKey}/${cid}`, depth + 1, nextSeen)
      if (node) kids.push(node)
    }
    return { nodeKey: pathKey, tag, depth, children: kids }
  }
  const roots = tags.value.filter((t) => !hasParentSet.value.has(t.id))
  const out: DagNode[] = []
  for (const r of roots) {
    const node = build(r.id, String(r.id), 0, new Set())
    if (node) out.push(node)
  }
  return out
})

/** Feed the same DAG tag tree into MaterialTagModePicker (级联多列面板). */
const tagCascadeOptions = computed<CascadeOption<number>[]>(() => {
  const toOpt = (node: DagNode): CascadeOption<number> => ({
    value: node.tag.id,
    title: node.tag.name,
    color: node.tag.color,
    ...(node.children.length ? { children: node.children.map(toOpt) } : {}),
  })
  return dagRoots.value.map(toOpt)
})

const formatOptionMap = computed(() => {
  const m = new Map<string, CascadeOption<string>>()
  const walk = (list: CascadeOption<string>[]) => {
    for (const item of list) {
      m.set(item.value, item)
      if (item.children?.length) walk(item.children)
    }
  }
  walk(FORMAT_TREE)
  return m
})

const flatTreeRows = computed(() => {
  const out: Array<{ nodeKey: string; tag: WorkbenchTagItem; depth: number; hasChildren: boolean }> = []
  const walk = (nodes: DagNode[]) => {
    for (const n of nodes) {
      const hasChildren = n.children.length > 0
      out.push({ nodeKey: n.nodeKey, tag: n.tag, depth: n.depth, hasChildren })
      if (hasChildren && expandedKeys.value.has(n.nodeKey)) {
        walk(n.children)
      }
    }
  }
  walk(dagRoots.value)
  return out
})

const tagSearchRows = computed(() => {
  const q = tagKeyword.value.trim().toLowerCase()
  if (!q) return []
  return tags.value.filter((t) => t.name.toLowerCase().includes(q))
})

const effectiveTagCounts = computed(() => {
  const counts = new Map<number, number>()
  for (const t of tags.value) {
    const desc = descendantMap.value.get(t.id) ?? new Set([t.id])
    let c = 0
    for (const a of assets.value) {
      if (a.tags.some((at) => desc.has(at.id))) c++
    }
    counts.set(t.id, c)
  }
  return counts
})

const untaggedCount = computed(() => assets.value.filter((a) => a.tags.length === 0).length)

const allTagFilterActive = computed(
  () =>
    !untaggedOnly.value &&
    includeAll.value.length === 0 &&
    includeAny.value.length === 0 &&
    exclude.value.length === 0,
)

function expandFirstLevel() {
  const next = new Set<string>()
  for (const r of dagRoots.value) {
    if (r.children.length > 0) next.add(r.nodeKey)
  }
  expandedKeys.value = next
}

function expandAll() {
  const next = new Set<string>()
  const walk = (nodes: DagNode[]) => {
    for (const n of nodes) {
      if (n.children.length > 0) {
        next.add(n.nodeKey)
        walk(n.children)
      }
    }
  }
  walk(dagRoots.value)
  expandedKeys.value = next
}

function collapseAll() {
  expandedKeys.value = new Set()
}

function toggleExpand(key: string) {
  const next = new Set(expandedKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expandedKeys.value = next
}

function tagActiveMode(tagId: number): TagFilterMode | null {
  if (includeAll.value.includes(tagId)) return 'all'
  if (includeAny.value.includes(tagId)) return 'any'
  if (exclude.value.includes(tagId)) return 'not'
  return null
}

function removeTagFilter(tagId: number) {
  includeAll.value = includeAll.value.filter((id) => id !== tagId)
  includeAny.value = includeAny.value.filter((id) => id !== tagId)
  exclude.value = exclude.value.filter((id) => id !== tagId)
}

/** 左栏单击标签：同 material-work，独占选中这一个标签，再点一次取消回到全部素材。 */
function selectOnlyTag(tagId: number, mode: TagFilterMode = tagMode.value) {
  const isOnly =
    (mode === 'all' && includeAll.value.length === 1 && includeAll.value[0] === tagId && includeAny.value.length === 0 && exclude.value.length === 0) ||
    (mode === 'any' && includeAny.value.length === 1 && includeAny.value[0] === tagId && includeAll.value.length === 0 && exclude.value.length === 0) ||
    (mode === 'not' && exclude.value.length === 1 && exclude.value[0] === tagId && includeAll.value.length === 0 && includeAny.value.length === 0)

  includeAll.value = []
  includeAny.value = []
  exclude.value = []
  untaggedOnly.value = false
  if (isOnly) return
  if (mode === 'all') includeAll.value = [tagId]
  else if (mode === 'any') includeAny.value = [tagId]
  else exclude.value = [tagId]
}

function applyTagGroup(group: WorkbenchTagGroupItem) {
  untaggedOnly.value = false
  includeAll.value = [...group.filter.includeAll]
  includeAny.value = [...group.filter.includeAny]
  exclude.value = [...group.filter.exclude]
}

function selectAllView() {
  untaggedOnly.value = false
  includeAll.value = []
  includeAny.value = []
  exclude.value = []
}

function selectUntaggedView() {
  includeAll.value = []
  includeAny.value = []
  exclude.value = []
  untaggedOnly.value = true
}

function removeFormatId(val: string) {
  formatIds.value = formatIds.value.filter((item) => item !== val)
}

const hasTagRow = computed(
  () => untaggedOnly.value || includeAll.value.length + includeAny.value.length + exclude.value.length > 0,
)
const hasFormatRow = computed(() => formatIds.value.length > 0)
const hasDateOrRatingRow = computed(() => Boolean(dateFrom.value || dateTo.value || minRating.value > 0))

const hasAnyFilter = computed(
  () => hasTagRow.value || hasFormatRow.value || hasDateOrRatingRow.value || Boolean(keyword.value.trim()),
)

function clearAllFilters() {
  untaggedOnly.value = false
  includeAll.value = []
  includeAny.value = []
  exclude.value = []
  formatIds.value = []
  dateFrom.value = ''
  dateTo.value = ''
  minRating.value = 0
  keyword.value = ''
}

/* ── Asset matching & sorting ── */

function assetMatchesTag(assetTagIds: Set<number>, targetTagId: number): boolean {
  const desc = descendantMap.value.get(targetTagId)
  if (!desc) return assetTagIds.has(targetTagId)
  for (const id of desc) {
    if (assetTagIds.has(id)) return true
  }
  return false
}

const filteredAssets = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  const kindTokens = formatIds.value.filter((token) => KIND_KEYS.includes(token))
  const extTokens = formatIds.value.filter((token) => !KIND_KEYS.includes(token))
  const fromMs = dateFrom.value ? new Date(`${dateFrom.value}T00:00:00`).getTime() : 0
  const toMs = dateTo.value ? new Date(`${dateTo.value}T23:59:59.999`).getTime() : 0

  const list = assets.value.filter((a) => {
    const assetTagIds = new Set(a.tags.map((t) => t.id))

    if (untaggedOnly.value) {
      if (assetTagIds.size > 0) return false
    } else {
      for (const reqId of includeAll.value) {
        if (!assetMatchesTag(assetTagIds, reqId)) return false
      }
      if (includeAny.value.length > 0) {
        if (!includeAny.value.some((anyId) => assetMatchesTag(assetTagIds, anyId))) return false
      }
      for (const exId of exclude.value) {
        if (assetMatchesTag(assetTagIds, exId)) return false
      }
    }

    if (kindTokens.length > 0 || extTokens.length > 0) {
      const k = (a.kind || '').toLowerCase()
      const e = (a.ext || '').toLowerCase()
      if (!kindTokens.includes(k) && !extTokens.includes(e)) return false
    }

    if (fromMs && a.createdAt < fromMs) return false
    if (toMs && a.createdAt > toMs) return false
    if (minRating.value > 0 && a.rating < minRating.value) return false

    if (q) {
      const hay = `${a.name} ${a.description} ${a.link} ${a.tags.map((t) => t.name).join(' ')}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  const dir = sortDesc.value ? -1 : 1
  return [...list].sort((a, b) => {
    if (sortKey.value === 'name') return a.name.localeCompare(b.name, 'zh-Hans-CN') * dir
    if (sortKey.value === 'size') return (a.size - b.size) * dir
    if (sortKey.value === 'rating') return (a.rating - b.rating) * dir
    return (a.createdAt - b.createdAt) * dir
  })
})

/* ── Load & Selection ── */

async function loadAssets() {
  loading.value = true
  error.value = ''
  try {
    const res = await fetchMaterialWorkbench(settings.normalizedUrl)
    if (!res.ok) {
      error.value = res.error || '无法读取本地素材工作台数据库'
      return
    }
    assets.value = res.assets
    tags.value = res.tags
    tagEdges.value = res.tagEdges
    tagGroups.value = res.tagGroups
    expandFirstLevel()
  } finally {
    loading.value = false
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      draftIds.value = [...props.selectedIds]
      void loadAssets()
    }
  },
  { immediate: true },
)

function isSelected(id: number): boolean {
  return draftIds.value.includes(id)
}

function toggleSelect(id: number) {
  if (isSelected(id)) {
    draftIds.value = draftIds.value.filter((x) => x !== id)
  } else {
    draftIds.value = [...draftIds.value, id]
  }
}

function thumbUrl(asset: WorkbenchAssetItem): string {
  const raw = (asset.cover || (asset.kind === 'image' ? asset.link : '')).trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw
  return `${settings.normalizedUrl}/api/local-file?path=${encodeURIComponent(raw)}`
}

function confirmSelection() {
  const byId = new Map(assets.value.map((a) => [a.id, a]))
  const chosen = draftIds.value
    .map((id) => byId.get(id))
    .filter((x): x is WorkbenchAssetItem => Boolean(x))
  emit('confirm', chosen)
  emit('close')
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.stopImmediatePropagation()
    event.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[150] flex items-center justify-center bg-black/55 p-5"
      @click.self="emit('close')"
    >
      <div
        class="animate-rise flex h-[min(780px,calc(100vh-40px))] w-[min(1120px,calc(100vw-40px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-ui-850 shadow-float"
        role="dialog"
        aria-modal="true"
        aria-label="选择素材"
      >
        <!-- Header -->
        <div class="flex shrink-0 items-center justify-between border-b border-line px-5 py-3">
          <div class="flex min-w-0 items-center gap-2">
            <FolderOpen :size="15" class="shrink-0 text-accent-hi" />
            <h3 class="truncate text-[14px] font-medium text-ui-100">
              素材列表（素材工作台）
            </h3>
            <span class="mono shrink-0 rounded bg-[var(--overlay-hover)] px-1.5 py-[1px] text-[10px] text-ui-400">
              {{ filteredAssets.length }} / {{ assets.length }}
            </span>
          </div>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="btn h-7 px-2 text-[10.5px]"
              :disabled="loading"
              title="刷新素材库"
              @click="loadAssets"
            >
              <RefreshCw :size="11" :class="loading && 'animate-spin-slow'" />
              刷新
            </button>
            <button
              type="button"
              class="grid size-7 place-items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              aria-label="关闭"
              @click="emit('close')"
            >
              <X :size="14" />
            </button>
          </div>
        </div>

        <!-- Body: Left DAG Tag Tree | Right Filter Chips + Cascade Toolbar + Grid -->
        <div class="flex min-h-0 flex-1 overflow-hidden">
          <!-- Left: DAG Tag Tree Panel (ported from tag-panel.vue) -->
          <aside class="flex w-[224px] shrink-0 flex-col border-r border-line bg-ui-900/50 p-3">
            <div class="mb-2 flex shrink-0 items-center justify-between">
              <div class="flex items-center gap-1.5 text-[11.5px] font-medium text-ui-200">
                <Tags :size="12" class="text-ui-400" />
                <span>标签</span>
                <span class="mono text-[10px] text-ui-500">{{ tags.length }}</span>
              </div>
              <div class="flex items-center gap-0.5">
                <button
                  type="button"
                  class="grid size-6 place-items-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="全部展开"
                  @click="expandAll"
                >
                  <ChevronsUpDown :size="12" />
                </button>
                <button
                  type="button"
                  class="grid size-6 place-items-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="全部折叠"
                  @click="collapseAll"
                >
                  <ChevronsDownUp :size="12" />
                </button>
              </div>
            </div>

            <!-- Tag search -->
            <div class="relative mb-2 shrink-0">
              <Search :size="11" class="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ui-500" />
              <input
                v-model="tagKeyword"
                class="field h-7 w-full pl-6 pr-2 text-[10.5px]"
                placeholder="搜索标签"
                spellcheck="false"
              />
            </div>

            <!-- Root entries + Saved Tag Groups + DAG Tree -->
            <div class="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
              <button
                type="button"
                class="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[11px] transition"
                :class="
                  allTagFilterActive
                    ? 'bg-[var(--overlay-hover)] font-medium text-ui-100'
                    : 'text-ui-300 hover:bg-[var(--overlay-soft)]'
                "
                @click="selectAllView"
              >
                <span class="min-w-0 flex-1 truncate">全部素材</span>
                <span class="mono text-[9.5px] text-ui-500">{{ assets.length }}</span>
              </button>

              <button
                type="button"
                class="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[11px] transition"
                :class="
                  untaggedOnly
                    ? 'bg-[var(--overlay-hover)] font-medium text-ui-100'
                    : 'text-ui-300 hover:bg-[var(--overlay-soft)]'
                "
                @click="selectUntaggedView"
              >
                <span class="min-w-0 flex-1 truncate">无标签素材</span>
                <span class="mono text-[9.5px] text-ui-500">{{ untaggedCount }}</span>
              </button>

              <!-- Saved Tag Groups -->
              <template v-if="tagGroups.length > 0 && !tagKeyword.trim()">
                <div class="pb-0.5 pt-2 text-[9.5px] font-medium text-ui-500">标签组</div>
                <button
                  v-for="g in tagGroups"
                  :key="g.id"
                  type="button"
                  class="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[11px] text-ui-300 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
                  :title="g.description || '点击应用该标签组筛选'"
                  @click="applyTagGroup(g)"
                >
                  <Filter :size="10" class="shrink-0 text-accent-hi" />
                  <span class="min-w-0 flex-1 truncate">{{ g.name }}</span>
                </button>
              </template>

              <div class="my-1.5 border-t border-line" />

              <!-- Flat search results -->
              <template v-if="tagKeyword.trim()">
                <button
                  v-for="t in tagSearchRows"
                  :key="t.id"
                  type="button"
                  class="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[11px] transition"
                  :class="
                    tagActiveMode(t.id)
                      ? 'bg-[var(--overlay-hover)] text-ui-100'
                      : 'text-ui-300 hover:bg-[var(--overlay-soft)]'
                  "
                  @click="selectOnlyTag(t.id)"
                >
                  <span class="inline-block size-2 shrink-0 rounded-full" :style="{ background: t.color }" />
                  <span class="min-w-0 flex-1 truncate">{{ t.name }}</span>
                  <span
                    v-if="tagActiveMode(t.id)"
                    class="rounded px-1 text-[8.5px]"
                    :class="
                      tagActiveMode(t.id) === 'not'
                        ? 'bg-danger/20 text-danger'
                        : 'bg-accent/20 text-accent-hi'
                    "
                  >
                    {{ TAG_MODE_LABEL[tagActiveMode(t.id)!] }}
                  </span>
                  <span class="mono text-[9.5px] text-ui-500">{{ effectiveTagCounts.get(t.id) ?? 0 }}</span>
                </button>
              </template>

              <!-- Hierarchical DAG tree -->
              <template v-else>
                <div
                  v-for="row in flatTreeRows"
                  :key="row.nodeKey"
                  class="flex h-7 items-center gap-1 rounded-md pr-1.5 text-[11px] transition"
                  :class="
                    tagActiveMode(row.tag.id)
                      ? 'bg-[var(--overlay-hover)] text-ui-100'
                      : 'text-ui-300 hover:bg-[var(--overlay-soft)]'
                  "
                  :style="{ paddingLeft: `${4 + row.depth * 13}px` }"
                >
                  <button
                    v-if="row.hasChildren"
                    type="button"
                    class="grid size-4 shrink-0 place-items-center rounded text-ui-500 hover:text-ui-200"
                    @click.stop="toggleExpand(row.nodeKey)"
                  >
                    <ChevronDown v-if="expandedKeys.has(row.nodeKey)" :size="11" />
                    <ChevronRight v-else :size="11" />
                  </button>
                  <span v-else class="size-4 shrink-0" />
                  <button
                    type="button"
                    class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    :title="row.tag.description || row.tag.name"
                    @click="selectOnlyTag(row.tag.id)"
                  >
                    <span class="inline-block size-2 shrink-0 rounded-full" :style="{ background: row.tag.color }" />
                    <span class="min-w-0 flex-1 truncate">{{ row.tag.name }}</span>
                    <span
                      v-if="tagActiveMode(row.tag.id)"
                      class="shrink-0 rounded px-1 text-[8.5px]"
                      :class="
                        tagActiveMode(row.tag.id) === 'not'
                          ? 'bg-danger/20 text-danger'
                          : 'bg-accent/20 text-accent-hi'
                      "
                    >
                      {{ TAG_MODE_LABEL[tagActiveMode(row.tag.id)!] }}
                    </span>
                    <span class="mono shrink-0 text-[9.5px] text-ui-500">
                      {{ effectiveTagCounts.get(row.tag.id) ?? 0 }}
                    </span>
                  </button>
                </div>
              </template>
            </div>
          </aside>

          <!-- Right: 3-Row Selected Chips + Material Workbench Toolbar + Asset Grid -->
          <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
            <!-- Selected Chips Area (exact 3-row layout from library-home.vue) -->
            <div
              v-if="hasTagRow || hasFormatRow || hasDateOrRatingRow"
              class="flex shrink-0 items-center gap-3 border-b border-line bg-ui-900/30 px-4 py-2"
            >
              <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                <!-- Row 1: Selected Tags (包含 / 单一 / 排除) -->
                <div v-if="hasTagRow" class="flex flex-wrap items-center gap-1.5">
                  <span
                    v-if="untaggedOnly"
                    class="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-accent/15 px-2 py-0.5 text-[10px] text-accent-hi"
                  >
                    无标签素材
                    <button type="button" class="hover:text-ui-100" @click="untaggedOnly = false">
                      <X :size="10" />
                    </button>
                  </span>
                  <span
                    v-for="id in includeAll"
                    :key="`all-${id}`"
                    class="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-accent/15 px-2 py-0.5 text-[10px] text-accent-hi"
                  >
                    <span
                      v-if="tagMap.get(id)?.color"
                      class="inline-block size-1.5 rounded-full"
                      :style="{ background: tagMap.get(id)?.color }"
                    />
                    <span>{{ TAG_MODE_LABEL.all }} · {{ tagMap.get(id)?.name ?? id }}</span>
                    <button type="button" class="hover:text-ui-100" @click="removeTagFilter(id)">
                      <X :size="10" />
                    </button>
                  </span>
                  <span
                    v-for="id in includeAny"
                    :key="`any-${id}`"
                    class="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300"
                  >
                    <span
                      v-if="tagMap.get(id)?.color"
                      class="inline-block size-1.5 rounded-full"
                      :style="{ background: tagMap.get(id)?.color }"
                    />
                    <span>{{ TAG_MODE_LABEL.any }} · {{ tagMap.get(id)?.name ?? id }}</span>
                    <button type="button" class="hover:text-ui-100" @click="removeTagFilter(id)">
                      <X :size="10" />
                    </button>
                  </span>
                  <span
                    v-for="id in exclude"
                    :key="`not-${id}`"
                    class="inline-flex items-center gap-1 rounded-md border border-danger/40 bg-danger/15 px-2 py-0.5 text-[10px] text-danger"
                  >
                    <span
                      v-if="tagMap.get(id)?.color"
                      class="inline-block size-1.5 rounded-full"
                      :style="{ background: tagMap.get(id)?.color }"
                    />
                    <span>{{ TAG_MODE_LABEL.not }} · {{ tagMap.get(id)?.name ?? id }}</span>
                    <button type="button" class="hover:text-ui-100" @click="removeTagFilter(id)">
                      <X :size="10" />
                    </button>
                  </span>
                </div>

                <!-- Row 2: Selected File Formats (大类 + 具体扩展名) -->
                <div v-if="hasFormatRow" class="flex flex-wrap items-center gap-1.5">
                  <span
                    v-for="val in formatIds"
                    :key="val"
                    class="inline-flex items-center gap-1 rounded-md border border-line-strong bg-ui-800 px-2 py-0.5 text-[10px] text-ui-200"
                  >
                    <component
                      :is="formatOptionMap.get(val)?.icon"
                      v-if="formatOptionMap.get(val)?.icon"
                      :size="10"
                      :style="formatOptionMap.get(val)?.color ? { color: formatOptionMap.get(val)?.color } : undefined"
                    />
                    <span>{{ formatOptionMap.get(val)?.title ?? val.toUpperCase() }}</span>
                    <button type="button" class="hover:text-ui-100" @click="removeFormatId(val)">
                      <X :size="10" />
                    </button>
                  </span>
                </div>

                <!-- Row 3: Date Range & Rating -->
                <div v-if="hasDateOrRatingRow" class="flex flex-wrap items-center gap-1.5">
                  <span
                    v-if="dateFrom || dateTo"
                    class="inline-flex items-center gap-1 rounded-md border border-line-strong bg-ui-800 px-2 py-0.5 text-[10px] text-ui-200"
                  >
                    <Calendar :size="10" class="text-ui-400" />
                    <span>{{ dateFrom || '不限' }} ~ {{ dateTo || '不限' }}</span>
                    <button type="button" class="hover:text-ui-100" @click="dateFrom = ''; dateTo = ''">
                      <X :size="10" />
                    </button>
                  </span>
                  <span
                    v-if="minRating > 0"
                    class="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-300"
                  >
                    <Star :size="10" />
                    <span>评分 ≥ {{ minRating }}</span>
                    <button type="button" class="hover:text-ui-100" @click="minRating = 0">
                      <X :size="10" />
                    </button>
                  </span>
                </div>
              </div>

              <!-- Right-aligned 清空 -->
              <button
                v-if="hasAnyFilter"
                type="button"
                class="shrink-0 text-[10.5px] text-accent-hi transition hover:underline"
                @click="clearAllFilters"
              >
                清空
              </button>
            </div>

            <!-- Filter Toolbar: TagModePicker (+标签) | CascadeSelect (+类型) | Date Range | Rating | Search + Sort -->
            <div class="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-ui-900/20 px-4 py-2.5">
              <MaterialTagModePicker
                v-model="tagFilter"
                v-model:mode="tagMode"
                :options="tagCascadeOptions"
                placeholder="标签"
              />

              <MaterialCascadeSelect
                v-model="formatIds"
                :options="FORMAT_TREE"
                placeholder="类型"
              />

              <!-- Date range -->
              <div class="flex items-center gap-1">
                <input
                  v-model="dateFrom"
                  type="date"
                  class="field mono h-7 w-[114px] px-1.5 text-[10px] text-ui-200"
                  title="入库开始日期"
                />
                <span class="text-[10px] text-ui-500">~</span>
                <input
                  v-model="dateTo"
                  type="date"
                  class="field mono h-7 w-[114px] px-1.5 text-[10px] text-ui-200"
                  title="入库结束日期"
                />
              </div>

              <!-- Rating -->
              <select
                v-model.number="minRating"
                class="field h-7 w-[82px] px-1.5 text-[10.5px] text-ui-200"
                title="筛选评分"
              >
                <option :value="0">评分</option>
                <option :value="1">≥ 1 星</option>
                <option :value="2">≥ 2 星</option>
                <option :value="3">≥ 3 星</option>
                <option :value="4">≥ 4 星</option>
                <option :value="5">5 星</option>
              </select>

              <!-- Search + Sort -->
              <div class="ml-auto flex items-center gap-1.5">
                <div class="relative w-[160px]">
                  <Search :size="11" class="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ui-500" />
                  <input
                    v-model="keyword"
                    class="field h-7 w-full pl-6 pr-2 text-[10.5px]"
                    placeholder="搜索文件名"
                    spellcheck="false"
                  />
                </div>
                <select
                  v-model="sortKey"
                  class="field h-7 w-[84px] px-1.5 text-[10.5px] text-ui-200"
                  title="排序字段"
                >
                  <option value="createdAt">入库时间</option>
                  <option value="name">名称</option>
                  <option value="size">大小</option>
                  <option value="rating">评分</option>
                </select>
                <button
                  type="button"
                  class="btn grid size-7 place-items-center p-0"
                  :title="sortDesc ? '当前降序，点击切换升序' : '当前升序，点击切换降序'"
                  @click="sortDesc = !sortDesc"
                >
                  <ArrowDownWideNarrow v-if="sortDesc" :size="12" />
                  <ArrowUpNarrowWide v-else :size="12" />
                </button>
              </div>
            </div>

            <!-- Assets Grid -->
            <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
              <div v-if="loading && assets.length === 0" class="flex h-full items-center justify-center gap-2 text-[12px] text-ui-400">
                <LoaderCircle :size="15" class="animate-spin-slow" />
                <span>正在读取本地素材库…</span>
              </div>

              <div v-else-if="error" class="rounded-xl border border-danger/30 bg-danger/10 p-4 text-[11.5px] text-danger">
                {{ error }}
              </div>

              <div v-else-if="filteredAssets.length === 0" class="py-16 text-center text-[12px] text-ui-500">
                当前筛选条件下没有匹配的素材
              </div>

              <div v-else class="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
                <div
                  v-for="asset in filteredAssets"
                  :key="asset.id"
                  class="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border transition"
                  :class="
                    isSelected(asset.id)
                      ? 'border-accent bg-accent/10 ring-1 ring-accent/40'
                      : 'border-line bg-ui-900/60 hover:border-line-strong'
                  "
                  @click="toggleSelect(asset.id)"
                >
                  <span
                    class="absolute right-2 top-2 z-10 grid size-5 place-items-center rounded-full border transition"
                    :class="
                      isSelected(asset.id)
                        ? 'border-accent bg-accent text-white'
                        : 'border-white/30 bg-black/45 text-transparent group-hover:border-white/60'
                    "
                  >
                    <Check :size="11" />
                  </span>

                  <div class="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-ui-950">
                    <img
                      v-if="thumbUrl(asset)"
                      :src="thumbUrl(asset)"
                      :alt="asset.name"
                      loading="lazy"
                      class="h-full w-full object-cover"
                    />
                    <Film v-else-if="asset.kind === 'video'" :size="24" class="text-ui-500" />
                    <Music v-else-if="asset.kind === 'audio'" :size="24" class="text-ui-500" />
                    <ImageIcon v-else-if="asset.kind === 'image'" :size="24" class="text-ui-500" />
                    <FileText v-else :size="24" class="text-ui-500" />
                    <span class="mono absolute bottom-1.5 left-1.5 rounded bg-black/65 px-1.5 py-[1px] text-[9px] uppercase text-ui-200">
                      {{ asset.ext || asset.kind }}
                    </span>
                    <span
                      v-if="asset.rating > 0"
                      class="mono absolute bottom-1.5 right-1.5 inline-flex items-center gap-0.5 rounded bg-black/65 px-1.5 py-[1px] text-[9px] text-amber-300"
                    >
                      <Star :size="8.5" />
                      {{ asset.rating }}
                    </span>
                  </div>

                  <div class="flex min-h-0 flex-1 flex-col gap-1 p-2">
                    <div class="truncate text-[11px] font-medium text-ui-100" :title="asset.name">
                      {{ asset.name }}
                    </div>
                    <div
                      v-if="asset.description"
                      class="line-clamp-2 text-[9.5px] leading-snug text-ui-400"
                      :title="asset.description"
                    >
                      {{ asset.description }}
                    </div>
                    <div v-if="asset.tags.length > 0" class="mt-auto flex flex-wrap gap-1 pt-1">
                      <span
                        v-for="t in asset.tags.slice(0, 3)"
                        :key="t.id"
                        class="inline-flex items-center gap-1 rounded bg-ui-800 px-1.5 py-[1px] text-[8.5px] text-ui-300"
                      >
                        <span class="inline-block size-1.5 rounded-full" :style="{ background: t.color }" />
                        {{ t.name }}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex shrink-0 items-center justify-between border-t border-line px-5 py-3">
          <div class="flex items-center gap-2 text-[11px] text-ui-400">
            <span>已选择 <strong class="text-ui-100">{{ draftIds.length }}</strong> 个素材</span>
            <button
              v-if="draftIds.length > 0"
              type="button"
              class="text-[10.5px] text-ui-500 hover:text-ui-200"
              @click="draftIds = []"
            >
              清空已选
            </button>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" class="btn h-8 px-3 text-[11px]" @click="emit('close')">
              取消
            </button>
            <button
              type="button"
              class="btn h-8 border-accent/50 bg-accent/20 px-4 text-[11px] text-accent-hi hover:bg-accent/30"
              @click="confirmSelection"
            >
              确定选择
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
