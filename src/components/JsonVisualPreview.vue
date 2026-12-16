<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Empty } from 'ant-design-vue'
import type { TableColumnsType } from 'ant-design-vue'
import Sortable from 'sortablejs'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  ExternalLink,
  KeyRound,
  Lock,
  Plus,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Video,
} from '@lucide/vue'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { lockSortableFallbackAxis } from '@/utils/sortableAxisLock'
import {
  collectFieldPaths,
  discoverDataSources,
  extractAudioUrls,
  extractHtmlItems,
  extractImageUrls,
  extractVideoUrls,
  getByPath,
  inferFieldRenderKind,
  inferResourceRenderKind,
  pickDefaultFields,
  type FieldRenderKind,
  type ResolvedRenderKind,
} from '@/utils/jsonPreviewHelper'
import { renderMarkdown } from '@/utils/markdown'

type AlignX = 'left' | 'center' | 'right'
type AlignY = 'top' | 'middle' | 'bottom'
type SortDir = 'asc' | 'desc'

interface SortRule {
  field: string
  dir: SortDir
}

interface VisualConfig {
  sourcePath?: string
  selectedFields?: string[]
  fieldLabels?: Record<string, string>
  fieldModes?: Record<string, FieldRenderKind>
  colWidths?: Record<string, number>
  alignX?: AlignX
  alignY?: AlignY
  sorts?: SortRule[]
  uniqueKeys?: string[]
  locked?: boolean
}

const props = defineProps<{
  data: unknown
  configJson?: string
  externalLocked?: boolean
  deletable?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:configJson', value: string): void
  (e: 'preview-image', url: string): void
  (e: 'preview-media', payload: { kind: 'image' | 'video' | 'audio' | 'html'; url: string; html?: string }): void
  (e: 'delete-row', payload: { sourcePath: string; origIndex: number }): void
  (e: 'delete-field', payload: { sourcePath: string; field: string }): void
}>()

const settings = useSettingsStore()

function resolveMediaSrc(raw: string): string {
  const s = raw.trim()
  if (!s) return s
  const artMatch = /^artifact:\/\/([^/?#\s]+)/i.exec(s)
  if (artMatch) {
    return `${settings.normalizedUrl}/api/media/${artMatch[1]}`
  }
  if (s.startsWith('/api/')) return `${settings.normalizedUrl}${s}`
  if (/^file:\/\/\//i.test(s)) {
    const localPath = decodeURIComponent(s.replace(/^file:\/\/\/?/i, '')).replace(/\\/g, '/')
    return `${settings.normalizedUrl}/api/local-file?path=${encodeURIComponent(localPath)}`
  }
  if (/^[a-zA-Z]:[\\/]/.test(s) || /^\/(?!api\/)[^\s]+\.[a-z0-9]{2,5}$/i.test(s)) {
    return `${settings.normalizedUrl}/api/local-file?path=${encodeURIComponent(s.replace(/\\/g, '/'))}`
  }
  return s
}


const FIELD_MODE_CYCLE: FieldRenderKind[] = [
  'auto',
  'resource',
  'image',
  'video',
  'audio',
  'markdown',
  'text',
  'link',
  'tags',
]

const FIELD_MODE_LABELS: Record<FieldRenderKind, string> = {
  auto: '自动',
  resource: '资源',
  image: '图片',
  markdown: 'MD',
  text: '文本',
  link: '链接',
  video: '视频',
  audio: '音频',
  tags: '标签',
}

function parseConfig(raw?: string): VisualConfig {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as VisualConfig
    }
  } catch {
    /* ignore */
  }
  return {}
}

const config = ref<VisualConfig>(parseConfig(props.configJson))
const showFieldPicker = ref(false)
const brokenImages = ref<Record<string, boolean>>({})
const brokenVideos = ref<Record<string, boolean>>({})
const brokenAudios = ref<Record<string, boolean>>({})

// 数据更新、后端地址变化或服务恢复在线时，自动清空失败缓存重新加载媒体
watch(
  () => [props.data, settings.normalizedUrl, settings.serverOnline] as const,
  () => {
    if (Object.keys(brokenImages.value).length > 0) brokenImages.value = {}
    if (Object.keys(brokenVideos.value).length > 0) brokenVideos.value = {}
    if (Object.keys(brokenAudios.value).length > 0) brokenAudios.value = {}
  },
)

// Hover 400px image preview popover
const hoverPreview = ref<{ url: string; style: Record<string, string> } | null>(null)

function showHoverPreview(url: string, ev: MouseEvent) {
  const el = ev.currentTarget as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  const popW = 412 // 400px image + padding/border
  const margin = 12
  let left = rect.right + margin
  if (left + popW > window.innerWidth - 8) {
    left = Math.max(8, rect.left - popW - margin)
  }
  const approxTop = Math.max(12, Math.min(rect.top, window.innerHeight - 320))
  hoverPreview.value = {
    url,
    style: {
      left: `${Math.round(left)}px`,
      top: `${Math.round(approxTop)}px`,
    },
  }
}

function hideHoverPreview() {
  hoverPreview.value = null
}

function onVideoWrapEnter(ev: MouseEvent) {
  const wrap = ev.currentTarget as HTMLElement | null
  const el = wrap?.querySelector('video') as HTMLVideoElement | null
  if (!el) return
  el.dataset.hovering = '1'
  el.muted = true
  el.defaultMuted = true
  if (el.readyState < 2) {
    el.preload = 'auto'
    const onReady = () => {
      if (el.dataset.hovering === '1') {
        void el.play().catch(() => {})
      }
    }
    el.addEventListener('canplay', onReady, { once: true })
    if (el.networkState === 0) el.load()
  }
  void el.play().catch(() => {})
}

function onVideoWrapLeave(ev: MouseEvent) {
  const wrap = ev.currentTarget as HTMLElement | null
  const el = wrap?.querySelector('video') as HTMLVideoElement | null
  if (!el) return
  el.dataset.hovering = '0'
  el.pause()
}

watch(
  () => props.configJson,
  (next) => {
    const parsed = parseConfig(next)
    if (JSON.stringify(parsed) !== JSON.stringify(config.value)) {
      config.value = parsed
    }
  },
)

const configLocked = computed(() => config.value.locked === true)
const fieldsLocked = computed(() => props.externalLocked === true || configLocked.value)

function saveConfig(patch: Partial<VisualConfig>) {
  if (fieldsLocked.value) return
  const merged: VisualConfig = { ...config.value, ...patch }
  config.value = merged
  emit('update:configJson', JSON.stringify(merged))
}

function toggleConfigLock() {
  if (props.externalLocked) return
  const nextLocked = !configLocked.value
  const merged: VisualConfig = { ...config.value }
  if (nextLocked) {
    merged.locked = true
  } else {
    delete merged.locked
  }
  config.value = merged
  emit('update:configJson', JSON.stringify(merged))
}

const sources = computed(() => discoverDataSources(props.data))

const activeSource = computed(() => {
  if (sources.value.length === 0) return null
  const saved = config.value.sourcePath
  if (saved !== undefined) {
    const match = sources.value.find((s) => s.path === saved)
    if (match) return match
  }
  return sources.value[0]
})

const allFields = computed<string[]>(() => {
  if (!activeSource.value) return []
  return collectFieldPaths(activeSource.value.items)
})

const flatSampleItems = computed<Record<string, unknown>[]>(() => {
  if (!activeSource.value) return []
  return activeSource.value.items.slice(0, 5).map((row) => {
    const flat: Record<string, unknown> = {}
    for (const f of allFields.value) {
      flat[f] = getByPath(row, f)
    }
    return flat
  })
})

const pickerFields = computed<string[]>(() => {
  const configured = Array.isArray(config.value.selectedFields)
    ? config.value.selectedFields.filter(Boolean)
    : []
  const out: string[] = []
  const seen = new Set<string>()
  for (const f of configured) {
    if (!seen.has(f)) {
      seen.add(f)
      out.push(f)
    }
  }
  for (const f of allFields.value) {
    if (f && !seen.has(f)) {
      seen.add(f)
      out.push(f)
    }
  }
  return out
})

const selectedFields = computed<string[]>(() => {
  if (Array.isArray(config.value.selectedFields)) {
    return config.value.selectedFields.filter(Boolean)
  }
  return pickDefaultFields(allFields.value, flatSampleItems.value, 5)
})

const newFieldKey = ref('')
const newFieldLabel = ref('')

function addCustomField() {
  if (fieldsLocked.value) return
  const key = newFieldKey.value.trim()
  if (!key) return
  const cur = [...selectedFields.value]
  if (!cur.includes(key)) cur.push(key)
  const labels = { ...(config.value.fieldLabels ?? {}) }
  const label = newFieldLabel.value.trim()
  if (label) labels[key] = label
  saveConfig({
    selectedFields: cur,
    ...(label ? { fieldLabels: labels } : {}),
  })
  newFieldKey.value = ''
  newFieldLabel.value = ''
}

function renameFieldKey(oldField: string, rawNext: string) {
  if (fieldsLocked.value) return
  const nextField = rawNext.trim()
  if (!nextField || nextField === oldField) return
  const cur = [...selectedFields.value]
  const idx = cur.indexOf(oldField)
  let nextSelected = cur
  if (idx >= 0) {
    if (cur.includes(nextField)) {
      nextSelected = cur.filter((f) => f !== oldField)
    } else {
      nextSelected = cur.map((f, i) => (i === idx ? nextField : f))
    }
  } else if (!cur.includes(nextField)) {
    nextSelected = [...cur, nextField]
  }
  const nextLabels = { ...(config.value.fieldLabels ?? {}) }
  if (oldField in nextLabels) {
    if (!(nextField in nextLabels)) nextLabels[nextField] = nextLabels[oldField]
    delete nextLabels[oldField]
  }
  const nextModes = { ...(config.value.fieldModes ?? {}) }
  if (oldField in nextModes) {
    if (!(nextField in nextModes)) nextModes[nextField] = nextModes[oldField]
    delete nextModes[oldField]
  }
  const nextWidths = { ...(config.value.colWidths ?? {}) }
  if (oldField in nextWidths) {
    if (!(nextField in nextWidths)) nextWidths[nextField] = nextWidths[oldField]
    delete nextWidths[oldField]
  }
  const nextSorts = (config.value.sorts ?? []).map((s) =>
    s.field === oldField ? { ...s, field: nextField } : s,
  )
  const nextUniqueKeys = Array.from(
    new Set(uniqueKeys.value.map((k) => (k === oldField ? nextField : k))),
  )
  saveConfig({
    selectedFields: nextSelected,
    fieldLabels: nextLabels,
    fieldModes: nextModes,
    colWidths: nextWidths,
    sorts: nextSorts,
    uniqueKeys: nextUniqueKeys,
  })
}

function deleteField(field: string) {
  if (fieldsLocked.value) return
  const nextSelected = selectedFields.value.filter((f) => f !== field)
  const nextLabels = { ...(config.value.fieldLabels ?? {}) }
  delete nextLabels[field]
  const nextModes = { ...(config.value.fieldModes ?? {}) }
  delete nextModes[field]
  const nextWidths = { ...(config.value.colWidths ?? {}) }
  delete nextWidths[field]
  const nextSorts = (config.value.sorts ?? []).filter((s) => s.field !== field)
  const nextUniqueKeys = uniqueKeys.value.filter((k) => k !== field)
  saveConfig({
    selectedFields: nextSelected,
    fieldLabels: nextLabels,
    fieldModes: nextModes,
    colWidths: nextWidths,
    sorts: nextSorts,
    uniqueKeys: nextUniqueKeys,
  })
  if (props.deletable && activeSource.value) {
    emit('delete-field', { sourcePath: activeSource.value.path, field })
  }
}

function isFieldSelected(field: string): boolean {
  return selectedFields.value.includes(field)
}

const uniqueKeys = computed<string[]>(() =>
  Array.isArray(config.value.uniqueKeys)
    ? config.value.uniqueKeys.map((k) => (typeof k === 'string' ? k.trim() : '')).filter(Boolean)
    : [],
)

function isUniqueKey(field: string): boolean {
  return uniqueKeys.value.includes(field)
}

function toggleUniqueKey(field: string) {
  if (fieldsLocked.value) return
  const cur = new Set(uniqueKeys.value)
  if (cur.has(field)) cur.delete(field)
  else cur.add(field)
  saveConfig({ uniqueKeys: Array.from(cur) })
}

function toggleField(field: string) {
  const cur = [...selectedFields.value]
  const idx = cur.indexOf(field)
  if (idx >= 0) {
    cur.splice(idx, 1)
  } else {
    cur.push(field)
  }
  saveConfig({ selectedFields: cur })
}

function selectAllFields() {
  saveConfig({ selectedFields: [...pickerFields.value] })
}

function resetSmartFields() {
  saveConfig({
    selectedFields: pickDefaultFields(allFields.value, flatSampleItems.value, 5),
    fieldLabels: {},
    fieldModes: {},
  })
}

function fieldLabelOf(field: string): string {
  return config.value.fieldLabels?.[field] ?? ''
}

function setFieldLabel(field: string, label: string) {
  const labels = { ...(config.value.fieldLabels ?? {}) }
  const trimmed = label.trim()
  if (trimmed) {
    labels[field] = trimmed
  } else {
    delete labels[field]
  }
  saveConfig({ fieldLabels: labels })
}

function displayColumnTitle(field: string): string {
  const custom = config.value.fieldLabels?.[field]?.trim()
  if (custom) return custom
  const parts = field.split('.')
  return parts.length <= 2 ? field : parts.slice(-2).join('.')
}

function fieldModeOf(field: string): FieldRenderKind {
  return config.value.fieldModes?.[field] ?? 'auto'
}

function cycleFieldMode(field: string) {
  const cur = fieldModeOf(field)
  const next = FIELD_MODE_CYCLE[(FIELD_MODE_CYCLE.indexOf(cur) + 1) % FIELD_MODE_CYCLE.length]
  const modes = { ...(config.value.fieldModes ?? {}), [field]: next }
  if (next === 'auto') delete modes[field]
  saveConfig({ fieldModes: modes })
}

const VIDEO_FILE_EXT_RE = /\.(?:mp4|webm|mov|m4v|mkv|ogg)(?:[?#].*)?$/i

function resolveKind(field: string, value: unknown): ResolvedRenderKind {
  const explicit = fieldModeOf(field)
  if (explicit === 'resource') {
    return inferResourceRenderKind(value, field)
  }
  if (explicit === 'image') {
    if (typeof value === 'string' && VIDEO_FILE_EXT_RE.test(value.trim())) return 'video'
    if (
      Array.isArray(value) &&
      value.some((v) => typeof v === 'string' && VIDEO_FILE_EXT_RE.test(v.trim()))
    ) {
      return 'video'
    }
  }
  if (explicit !== 'auto') return explicit
  return inferFieldRenderKind(value, field)
}

function formatPlainValue(val: unknown): string {
  if (val === null) return 'null'
  if (val === undefined) return ''
  if (typeof val === 'string') return val
  if (typeof val === 'number' || typeof val === 'boolean') return String(val)
  try {
    return JSON.stringify(val)
  } catch {
    return String(val)
  }
}

function toTagList(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((v) => formatPlainValue(v)).filter(Boolean)
  if (typeof val === 'string') {
    return val
      .split(/[,，\s#]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return [formatPlainValue(val)].filter(Boolean)
}

function modeBadgeClass(mode: FieldRenderKind): string {
  if (mode === 'resource') return 'border-teal-400/35 bg-teal-500/12 text-teal-300'
  if (mode === 'image') return 'border-sky-400/35 bg-sky-500/12 text-sky-300'
  if (mode === 'markdown') return 'border-violet-400/35 bg-violet-500/12 text-violet-300'
  if (mode === 'video') return 'border-amber-400/35 bg-amber-500/12 text-amber-300'
  if (mode === 'audio') return 'border-emerald-400/35 bg-emerald-500/12 text-emerald-300'
  if (mode === 'link') return 'border-accent/35 bg-accent/12 text-accent-hi'
  if (mode === 'tags') return 'border-line-strong bg-ui-800 text-ui-200'
  return 'border-line bg-ui-900 text-ui-400'
}

// Column width & alignment
const alignX = computed<AlignX>(() => config.value.alignX ?? 'left')
const alignY = computed<AlignY>(() => config.value.alignY ?? 'top')
function setAlignX(v: AlignX) {
  saveConfig({ alignX: v })
}

function setAlignY(v: AlignY) {
  saveConfig({ alignY: v })
}

const flexJustifyClass = computed(() =>
  alignX.value === 'center'
    ? 'justify-center'
    : alignX.value === 'right'
      ? 'justify-end'
      : 'justify-start',
)

function defaultColWidth(field: string): number {
  const sampleVal = flatSampleItems.value.find((r) => r[field] !== undefined)?.[field]
  const kind = resolveKind(field, sampleVal)
  if (kind === 'image') return 92
  if (kind === 'markdown') return 220
  if (kind === 'video' || kind === 'audio' || kind === 'html') return 210
  if (kind === 'link') return 150
  if (kind === 'tags') return 140
  return 128
}

function colWidthOf(field: string): number {
  const saved = config.value.colWidths?.[field]
  if (typeof saved === 'number' && Number.isFinite(saved) && saved >= 48) {
    return saved
  }
  return defaultColWidth(field)
}

// SortableJS smooth horizontal column reordering
const headerRowRef = ref<HTMLElement | null>(null)
let colSortable: Sortable | null = null
let unlockAxis: (() => void) | null = null

function destroyColSortable() {
  unlockAxis?.()
  unlockAxis = null
  colSortable?.destroy()
  colSortable = null
}

watch(
  headerRowRef,
  (el) => {
    destroyColSortable()
    if (!el) return
    colSortable = Sortable.create(el, {
      disabled: fieldsLocked.value,
      animation: 220,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      direction: 'horizontal',
      swapThreshold: 0.65,
      forceFallback: true,
      fallbackOnBody: true,
      fallbackTolerance: 4,
      draggable: 'th[data-col-field]',
      filter: 'input, button, [data-col-resize], .ant-table-resize-handle',
      preventOnFilter: false,
      ghostClass: 'sortable-ghost',
      fallbackClass: 'sortable-fallback',
      onStart(evt) {
        hideHoverPreview()
        const rect = evt.item.getBoundingClientRect()
        const fallback = document.querySelector<HTMLElement>('.sortable-fallback')
        if (fallback) {
          fallback.style.position = 'fixed'
          fallback.style.display = 'flex'
          fallback.style.alignItems = 'center'
          fallback.style.margin = '0'
          fallback.style.boxSizing = 'border-box'
          fallback.style.left = `${Math.round(rect.left)}px`
          fallback.style.top = `${Math.round(rect.top)}px`
          fallback.style.width = `${Math.round(rect.width)}px`
          fallback.style.height = `${Math.round(rect.height)}px`
          fallback.style.borderRadius = '6px'
          fallback.style.border = '1px solid var(--color-accent)'
          fallback.style.background = 'var(--color-ui-850)'
        }
        unlockAxis?.()
        unlockAxis = lockSortableFallbackAxis('x')
      },
      onMove(evt) {
        if (!(evt.related as HTMLElement | null)?.dataset?.colField) {
          return false
        }
        return true
      },
      onEnd(evt) {
        unlockAxis?.()
        unlockAxis = null
        const from = evt.oldDraggableIndex
        const to = evt.newDraggableIndex
        if (from === undefined || to === undefined || from === to) return
        // Revert DOM mutation so Vue's keyed v-for stays cleanly in sync
        const parent = evt.from
        const item = evt.item
        item.remove()
        const refNode = parent.children[evt.oldIndex ?? 0] ?? null
        parent.insertBefore(item, refNode)

        const list = [...selectedFields.value]
        if (from < 0 || from >= list.length || to < 0 || to >= list.length) return
        const [moved] = list.splice(from, 1)
        list.splice(to, 0, moved)
        saveConfig({ selectedFields: list })
      },
    })
  },
  { flush: 'post' },
)

watch(fieldsLocked, (locked) => {
  colSortable?.option('disabled', locked)
  if (locked) editingColField.value = null
})

onBeforeUnmount(() => {
  destroyColSortable()
})

// Inline column header rename (double-click)
const editingColField = ref<string | null>(null)
const editingColDraft = ref('')
const colInputRef = ref<HTMLInputElement | HTMLInputElement[] | null>(null)

function startEditCol(field: string) {
  if (fieldsLocked.value) return
  editingColField.value = field
  editingColDraft.value = fieldLabelOf(field) || displayColumnTitle(field)
  nextTick(() => {
    const raw = colInputRef.value
    const el = Array.isArray(raw) ? raw[0] : raw
    el?.focus()
    el?.select()
  })
}

function commitEditCol(field: string) {
  if (editingColField.value !== field) return
  editingColField.value = null
  const trimmed = editingColDraft.value.trim()
  const parts = field.split('.')
  const defaultTitle = parts.length <= 2 ? field : parts.slice(-2).join('.')
  if (!trimmed || trimmed === defaultTitle) {
    setFieldLabel(field, '')
  } else {
    setFieldLabel(field, trimmed)
  }
}

function cancelEditCol() {
  editingColField.value = null
}

// Multi-column sorting
const activeSorts = computed<SortRule[]>(() => {
  const raw = config.value.sorts
  if (!Array.isArray(raw)) return []
  const valid = new Set(selectedFields.value)
  return raw.filter(
    (s): s is SortRule =>
      Boolean(s && typeof s.field === 'string' && valid.has(s.field) && (s.dir === 'asc' || s.dir === 'desc')),
  )
})

function sortInfoOf(field: string): { dir: SortDir; order: number } | null {
  const idx = activeSorts.value.findIndex((s) => s.field === field)
  if (idx < 0) return null
  return { dir: activeSorts.value[idx].dir, order: idx + 1 }
}

function toggleSort(field: string, dir: SortDir) {
  const list = [...activeSorts.value]
  const idx = list.findIndex((s) => s.field === field)
  if (idx >= 0) {
    if (list[idx].dir === dir) {
      list.splice(idx, 1)
    } else {
      list[idx] = { field, dir }
    }
  } else {
    list.push({ field, dir })
  }
  saveConfig({ sorts: list })
}

function compareCellValues(a: unknown, b: unknown): number {
  const aEmpty = a === undefined || a === null || a === ''
  const bEmpty = b === undefined || b === null || b === ''
  if (aEmpty && bEmpty) return 0
  if (aEmpty) return 1
  if (bEmpty) return -1

  if (typeof a === 'number' && typeof b === 'number') {
    return a - b
  }
  const aNum = typeof a === 'number' ? a : typeof a === 'string' && /^-?\d+(\.\d+)?$/.test(a.trim()) ? Number(a.trim()) : Number.NaN
  const bNum = typeof b === 'number' ? b : typeof b === 'string' && /^-?\d+(\.\d+)?$/.test(b.trim()) ? Number(b.trim()) : Number.NaN
  if (Number.isFinite(aNum) && Number.isFinite(bNum)) {
    return aNum - bNum
  }

  const aStr = formatPlainValue(a)
  const bStr = formatPlainValue(b)
  return aStr.localeCompare(bStr, 'zh-CN', { numeric: true, sensitivity: 'base' })
}

const sortedEntries = computed<Array<{ item: Record<string, unknown>; origIndex: number }>>(() => {
  const items = activeSource.value?.items ?? []
  const indexed = items.map((item, origIndex) => ({ item, origIndex }))
  const rules = activeSorts.value
  if (rules.length === 0) return indexed
  return [...indexed].sort((a, b) => {
    for (const rule of rules) {
      const aVal = getByPath(a.item, rule.field)
      const bVal = getByPath(b.item, rule.field)
      const aEmpty = aVal === undefined || aVal === null || aVal === ''
      const bEmpty = bVal === undefined || bVal === null || bVal === ''
      if (aEmpty && bEmpty) continue
      if (aEmpty) return 1
      if (bEmpty) return -1
      const cmp = compareCellValues(aVal, bVal)
      if (cmp !== 0) return rule.dir === 'asc' ? cmp : -cmp
    }
    return 0
  })
})

const sortedItems = computed<Record<string, unknown>[]>(() => sortedEntries.value.map((e) => e.item))

/* ── Ant Table + Virtual Scroll ────────────────────────── */
interface TableRowRecord {
  __key: string | number
  __spacer?: 'top' | 'bottom'
  __height?: number
  __rowIdx: number
  __origIdx: number
  __raw: Record<string, unknown>
}

const VIRTUAL_THRESHOLD = 40
const VIRTUAL_OVERSCAN = 8
const tableWrapRef = ref<HTMLElement | null>(null)
const tableWrapHeight = ref(280)
const vScrollTop = ref(0)
let wrapResizeObserver: ResizeObserver | null = null
let boundBodyEl: HTMLElement | null = null
let scrollRaf = 0

function onAntBodyScroll() {
  hideHoverPreview()
  if (scrollRaf) return
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0
    if (boundBodyEl) {
      vScrollTop.value = boundBodyEl.scrollTop
    }
  })
}

function bindAntTableBody() {
  const nextHeaderRow = tableWrapRef.value?.querySelector<HTMLElement>('.ant-table-thead > tr') ?? null
  if (nextHeaderRow !== headerRowRef.value) {
    headerRowRef.value = nextHeaderRow
  }
  const nextBody = tableWrapRef.value?.querySelector<HTMLElement>('.ant-table-body') ?? null
  if (nextBody === boundBodyEl) return
  if (boundBodyEl) {
    boundBodyEl.removeEventListener('scroll', onAntBodyScroll)
  }
  boundBodyEl = nextBody
  if (boundBodyEl) {
    boundBodyEl.addEventListener('scroll', onAntBodyScroll, { passive: true })
    vScrollTop.value = boundBodyEl.scrollTop
  }
}

onMounted(() => {
  const el = tableWrapRef.value
  if (el) {
    const updateH = () => {
      tableWrapHeight.value = el.clientHeight || 280
      bindAntTableBody()
    }
    updateH()
    wrapResizeObserver = new ResizeObserver(updateH)
    wrapResizeObserver.observe(el)
  }
  nextTick(bindAntTableBody)
})

onBeforeUnmount(() => {
  wrapResizeObserver?.disconnect()
  if (boundBodyEl) {
    boundBodyEl.removeEventListener('scroll', onAntBodyScroll)
    boundBodyEl = null
  }
  if (scrollRaf) cancelAnimationFrame(scrollRaf)
})

watch(
  () => [selectedFields.value.length, sortedItems.value.length],
  () => {
    nextTick(bindAntTableBody)
  },
)

const tableScrollY = computed(() => Math.max(120, tableWrapHeight.value - 38))

const hasMediaColumn = computed(() => {
  const sample = sortedItems.value[0]
  if (!sample) return false
  return selectedFields.value.some((f) => {
    const k = resolveKind(f, getByPath(sample, f))
    return k === 'image' || k === 'video'
  })
})

const estimatedRowHeight = computed(() => (hasMediaColumn.value ? 104 : 38))

const virtualDataSource = computed<TableRowRecord[]>(() => {
  const list = sortedEntries.value
  const total = list.length
  if (total === 0) return []
  if (total <= VIRTUAL_THRESHOLD) {
    return list.map((entry, idx) => ({
      __key: entry.origIndex,
      __rowIdx: idx,
      __origIdx: entry.origIndex,
      __raw: entry.item,
    }))
  }

  const rowH = estimatedRowHeight.value
  const viewH = tableScrollY.value
  const start = Math.max(0, Math.floor(vScrollTop.value / rowH) - VIRTUAL_OVERSCAN)
  const visibleCount = Math.ceil(viewH / rowH) + VIRTUAL_OVERSCAN * 2
  const end = Math.min(total, start + visibleCount)

  const rows: TableRowRecord[] = []
  const topPad = start * rowH
  if (topPad > 0) {
    rows.push({
      __key: '__spacer_top__',
      __spacer: 'top',
      __height: topPad,
      __rowIdx: -1,
      __origIdx: -1,
      __raw: {},
    })
  }
  for (let i = start; i < end; i += 1) {
    rows.push({
      __key: list[i].origIndex,
      __rowIdx: i,
      __origIdx: list[i].origIndex,
      __raw: list[i].item,
    })
  }
  const bottomPad = Math.max(0, (total - end) * rowH)
  if (bottomPad > 0) {
    rows.push({
      __key: '__spacer_bottom__',
      __spacer: 'bottom',
      __height: bottomPad,
      __rowIdx: -2,
      __origIdx: -2,
      __raw: {},
    })
  }
  return rows
})

const antColumns = computed<TableColumnsType<TableRowRecord>>(() => {
  const showDelete = Boolean(props.deletable)
  const totalCols = selectedFields.value.length + 1 + (showDelete ? 1 : 0)
  const vAlign =
    alignY.value === 'middle' ? 'middle' : alignY.value === 'bottom' ? 'bottom' : 'top'

  const deleteCol = {
    title: '',
    key: '__delete',
    width: 30,
    align: 'center' as const,
    customCell: (record: TableRowRecord) =>
      record.__spacer
        ? { colSpan: totalCols, class: 'cf-vspacer-cell' }
        : { style: { verticalAlign: vAlign } },
  }

  const indexCol = {
    title: '#',
    key: '__index',
    width: 38,
    align: 'center' as const,
    customCell: (record: TableRowRecord) =>
      record.__spacer
        ? showDelete
          ? { colSpan: 0 }
          : { colSpan: totalCols, class: 'cf-vspacer-cell' }
        : { style: { verticalAlign: vAlign } },
  }

  const fieldCols = selectedFields.value.map((field) => ({
    title: displayColumnTitle(field),
    key: field,
    dataIndex: field,
    width: colWidthOf(field),
    minWidth: 56,
    maxWidth: 640,
    resizable: !fieldsLocked.value,
    align: alignX.value,
    customHeaderCell: () => ({
      'data-col-field': field,
      class: fieldsLocked.value
        ? 'nodrag nopan select-none'
        : 'nodrag nopan cursor-grab select-none active:cursor-grabbing',
    }),
    customCell: (record: TableRowRecord) =>
      record.__spacer
        ? { colSpan: 0 }
        : { style: { verticalAlign: vAlign } },
  }))

  return showDelete ? [deleteCol, indexCol, ...fieldCols] : [indexCol, ...fieldCols]
})

function handleAntResizeColumn(w: number, col: { key?: string | number }) {
  if (fieldsLocked.value) return
  const field = String(col.key ?? '')
  if (!field || field === '__index') return
  const clamped = Math.max(56, Math.min(640, Math.round(w)))
  saveConfig({
    colWidths: { ...(config.value.colWidths ?? {}), [field]: clamped },
  })
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <!-- Top bar: alignment controls + multi-list switcher (only if 2+ arrays) + AI + field picker -->
    <div class="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-line bg-ui-900/40 px-2 py-1">
      <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
        <!-- Horizontal & Vertical alignment controls -->
        <div
          v-if="allFields.length > 0"
          class="flex shrink-0 items-center gap-1"
        >
          <div
            class="flex items-center rounded border border-line bg-ui-950/80 p-[1px]"
            title="水平对齐（左 / 居中 / 右）"
          >
            <button
              type="button"
              class="grid size-[17px] place-items-center rounded transition"
              :class="alignX === 'left' ? 'bg-ui-750 text-ui-100' : 'text-ui-500 hover:text-ui-200'"
              title="左对齐"
              @click.stop="setAlignX('left')"
            >
              <AlignLeft :size="9.5" />
            </button>
            <button
              type="button"
              class="grid size-[17px] place-items-center rounded transition"
              :class="alignX === 'center' ? 'bg-ui-750 text-ui-100' : 'text-ui-500 hover:text-ui-200'"
              title="水平居中"
              @click.stop="setAlignX('center')"
            >
              <AlignCenter :size="9.5" />
            </button>
            <button
              type="button"
              class="grid size-[17px] place-items-center rounded transition"
              :class="alignX === 'right' ? 'bg-ui-750 text-ui-100' : 'text-ui-500 hover:text-ui-200'"
              title="右对齐"
              @click.stop="setAlignX('right')"
            >
              <AlignRight :size="9.5" />
            </button>
          </div>

          <div
            class="flex items-center rounded border border-line bg-ui-950/80 p-[1px]"
            title="垂直对齐（上 / 居中 / 下）"
          >
            <button
              type="button"
              class="grid size-[17px] place-items-center rounded transition"
              :class="alignY === 'top' ? 'bg-ui-750 text-ui-100' : 'text-ui-500 hover:text-ui-200'"
              title="顶部对齐"
              @click.stop="setAlignY('top')"
            >
              <AlignVerticalJustifyStart :size="9.5" />
            </button>
            <button
              type="button"
              class="grid size-[17px] place-items-center rounded transition"
              :class="alignY === 'middle' ? 'bg-ui-750 text-ui-100' : 'text-ui-500 hover:text-ui-200'"
              title="垂直居中"
              @click.stop="setAlignY('middle')"
            >
              <AlignVerticalJustifyCenter :size="9.5" />
            </button>
            <button
              type="button"
              class="grid size-[17px] place-items-center rounded transition"
              :class="alignY === 'bottom' ? 'bg-ui-750 text-ui-100' : 'text-ui-500 hover:text-ui-200'"
              title="底部对齐"
              @click.stop="setAlignY('bottom')"
            >
              <AlignVerticalJustifyEnd :size="9.5" />
            </button>
          </div>
        </div>

        <template v-if="sources.length > 1">
          <button
            v-for="src in sources"
            :key="src.path"
            type="button"
            class="mono shrink-0 rounded px-1.5 py-0.5 text-[9px] transition disabled:cursor-not-allowed disabled:opacity-50"
            :class="
              activeSource?.path === src.path
                ? 'bg-accent/18 font-medium text-accent-hi'
                : 'text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
            "
            :disabled="fieldsLocked"
            @click.stop="saveConfig({ sourcePath: src.path })"
          >
            {{ src.path || '列表' }}
          </button>
        </template>
      </div>

      <!-- 右侧：锁定表格配置 + 字段选择 -->
      <div class="flex shrink-0 items-center gap-1">
        <button
          type="button"
          class="inline-flex items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[9px] transition disabled:cursor-not-allowed"
          :class="
            fieldsLocked
              ? 'bg-warn/15 text-warn hover:bg-warn/25'
              : 'bg-ui-900/70 text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
          "
          :disabled="externalLocked"
          :title="
            externalLocked
              ? '节点已锁定，表格字段不可修改'
              : configLocked
                ? '表格字段已锁定（点击解锁）'
                : '锁定表格字段（锁定后无法修改字段与配置，智能体也不可修改）'
          "
          @click.stop="toggleConfigLock"
        >
          <Lock v-if="fieldsLocked" :size="9" />
          <Unlock v-else :size="9" />
          <span>{{ fieldsLocked ? '已锁定' : '锁定' }}</span>
        </button>

        <button
          type="button"
          class="inline-flex items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[9px] transition"
          :class="
            showFieldPicker
              ? 'bg-accent/15 text-accent-hi'
              : 'bg-ui-900/70 text-ui-300 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
          "
          :title="
            uniqueKeys.length > 0
              ? `管理列与唯一键（当前唯一键：${uniqueKeys.join(' + ')}）`
              : '新增、修改、删除表格列、自定义列名、渲染方式与唯一键去重'
          "
          @click.stop="showFieldPicker = !showFieldPicker"
        >
          <SlidersHorizontal :size="9" />
          <span>字段 {{ selectedFields.length }}/{{ pickerFields.length }}</span>
          <span
            v-if="uniqueKeys.length > 0"
            class="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 text-[8px] text-amber-300"
          >
            <KeyRound :size="8" />
            {{ uniqueKeys.length }}
          </span>
        </button>
      </div>
    </div>

    <!-- 字段管理面板（勾选列 + 修改字段名 + 自定义列名 + 渲染方式 + 删除/新增字段） -->
    <div
      v-if="showFieldPicker"
      class="shrink-0 border-b border-line bg-ui-900/85 px-2 py-1.5"
    >
      <div class="mb-1 flex items-center justify-between text-[9px] text-ui-500">
        <span :class="fieldsLocked ? 'text-warn' : ''">
          {{ fieldsLocked ? '表格配置已锁定，解锁后可新增、修改或删除字段' : '勾选列 · 可修改字段名与列名 · 源数据无此字段则留空' }}
        </span>
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="text-ui-400 hover:text-accent-hi disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="fieldsLocked || allFields.length === 0"
            @click.stop="resetSmartFields"
          >
            智能推荐
          </button>
          <button
            type="button"
            class="text-ui-400 hover:text-accent-hi disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="fieldsLocked || pickerFields.length === 0"
            @click.stop="selectAllFields"
          >
            全选
          </button>
        </div>
      </div>
      <div v-if="pickerFields.length > 0" class="max-h-[132px] space-y-0.5 overflow-y-auto pr-0.5">
        <div
          v-for="field in pickerFields"
          :key="field"
          class="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[var(--overlay-hover)]"
          :class="fieldsLocked ? 'opacity-70' : ''"
        >
          <button
            type="button"
            class="flex size-4 shrink-0 items-center justify-center disabled:cursor-not-allowed"
            :disabled="fieldsLocked"
            :title="isFieldSelected(field) ? '隐藏该列' : '显示该列'"
            @click.stop="toggleField(field)"
          >
            <span
              class="flex size-3 items-center justify-center rounded border transition"
              :class="
                isFieldSelected(field)
                  ? 'border-accent bg-accent text-white'
                  : 'border-line-strong bg-ui-950'
              "
            >
              <Check v-if="isFieldSelected(field)" :size="8.5" :stroke-width="3" />
            </span>
          </button>

          <!-- 可编辑字段 Key（失焦或回车生效） -->
          <input
            :value="field"
            :disabled="fieldsLocked"
            class="nodrag nopan field mono h-[19px] min-w-0 flex-1 px-1 text-[9.5px] text-ui-200 disabled:cursor-not-allowed disabled:opacity-60"
            placeholder="字段 key"
            spellcheck="false"
            title="修改字段名（回车或失焦生效）"
            @mousedown.stop
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            @blur="renameFieldKey(field, ($event.target as HTMLInputElement).value)"
          />

          <input
            :value="fieldLabelOf(field)"
            :disabled="fieldsLocked"
            class="nodrag nopan field h-[19px] w-[68px] shrink-0 px-1 text-[9px] disabled:cursor-not-allowed disabled:opacity-60"
            placeholder="自定义列名"
            spellcheck="false"
            @mousedown.stop
            @input="setFieldLabel(field, ($event.target as HTMLInputElement).value)"
          />

          <button
            type="button"
            class="w-[34px] shrink-0 rounded border py-[1px] text-center text-[8.5px] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
            :class="modeBadgeClass(fieldModeOf(field))"
            :disabled="fieldsLocked"
            title="点击切换该列的预览方式（自动/图片/MD/文本/链接/视频/音频/标签）"
            @click.stop="cycleFieldMode(field)"
          >
            {{ FIELD_MODE_LABELS[fieldModeOf(field)] }}
          </button>

          <button
            type="button"
            class="flex size-[18px] shrink-0 items-center justify-center rounded transition disabled:cursor-not-allowed disabled:opacity-40"
            :class="
              isUniqueKey(field)
                ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
            "
            :disabled="fieldsLocked"
            :title="
              isUniqueKey(field)
                ? '已设为唯一键（点击取消）'
                : '设为唯一键（支持多选组成联合唯一键，输入时自动去重）'
            "
            @click.stop="toggleUniqueKey(field)"
          >
            <KeyRound :size="9.5" />
          </button>

          <button
            type="button"
            class="flex size-[18px] shrink-0 items-center justify-center rounded text-ui-500 transition hover:bg-danger/15 hover:text-danger disabled:cursor-not-allowed disabled:opacity-35"
            :disabled="fieldsLocked"
            :title="fieldsLocked ? '已锁定，解锁后可删除字段' : `删除字段「${field}」`"
            @click.stop="deleteField(field)"
          >
            <Trash2 :size="10" />
          </button>
        </div>
      </div>

      <!-- 新增自定义字段行 -->
      <div
        v-if="!fieldsLocked"
        class="mt-1.5 flex items-center gap-1 pt-1"
      >
        <input
          v-model="newFieldKey"
          class="nodrag nopan field mono h-[20px] min-w-0 flex-1 px-1.5 text-[9.5px]"
          placeholder="新增字段名（如 remark）"
          spellcheck="false"
          @mousedown.stop
          @keydown.enter.prevent="addCustomField"
        />
        <input
          v-model="newFieldLabel"
          class="nodrag nopan field h-[20px] w-[68px] shrink-0 px-1.5 text-[9px]"
          placeholder="列名(可选)"
          spellcheck="false"
          @mousedown.stop
          @keydown.enter.prevent="addCustomField"
        />
        <button
          type="button"
          class="flex h-[20px] shrink-0 items-center justify-center gap-0.5 rounded bg-accent/20 px-2 text-[9px] font-medium text-accent-hi transition hover:bg-accent/30 disabled:cursor-not-allowed disabled:opacity-40"
          :disabled="!newFieldKey.trim()"
          @click.stop="addCustomField"
        >
          <Plus :size="9.5" />
          <span>新增</span>
        </button>
      </div>
    </div>

    <!-- Ant Table + 虚拟滚动视图 -->
    <div ref="tableWrapRef" class="cf-ant-table min-h-0 flex-1 overflow-hidden">
      <div
        v-if="(!activeSource || activeSource.items.length === 0) && selectedFields.length === 0"
        class="flex h-full items-center justify-center py-4"
      >
        <a-empty :image="Empty.PRESENTED_IMAGE_SIMPLE" description="当前 JSON 暂无可可视化的列表或字段" />
      </div>

      <a-table
        v-else
        size="small"
        :bordered="false"
        :pagination="false"
        :columns="antColumns"
        :data-source="virtualDataSource"
        :scroll="{ x: 'max-content', y: tableScrollY }"
        row-key="__key"
        @resize-column="handleAntResizeColumn"
      >
        <template #headerCell="{ column }">
          <span v-if="column.key === '__delete'" />
          <span v-else-if="column.key === '__index'" class="mono text-[9.5px] text-ui-500">#</span>
          <div
            v-else
            class="flex items-center justify-between gap-1"
            :title="
              fieldsLocked
                ? `${displayColumnTitle(String(column.key))} (${String(column.key)}) · 已锁定`
                : `${displayColumnTitle(String(column.key))} (${String(column.key)}) · 双击重命名`
            "
          >
            <input
              v-if="editingColField === String(column.key)"
              ref="colInputRef"
              v-model="editingColDraft"
              class="nodrag nopan h-[18px] min-w-0 flex-1 rounded border border-accent/70 bg-ui-950 px-1 text-[9.5px] font-medium text-ui-100 focus:outline-none"
              spellcheck="false"
              @mousedown.stop
              @keydown.enter.prevent="commitEditCol(String(column.key))"
              @keydown.escape.prevent.stop="cancelEditCol"
              @blur="commitEditCol(String(column.key))"
            />
            <span
              v-else
              class="inline-flex min-w-0 flex-1 cursor-text items-center gap-0.5 truncate text-[10px]"
              @dblclick.stop="startEditCol(String(column.key))"
            >
              <KeyRound
                v-if="isUniqueKey(String(column.key))"
                :size="8.5"
                class="shrink-0 text-amber-400"
                title="唯一键字段（输入自动去重）"
              />
              <span class="truncate">{{ displayColumnTitle(String(column.key)) }}</span>
            </span>

            <!-- Up / Down multi-column sort buttons -->
            <div class="nodrag nopan flex shrink-0 items-center gap-0.5">
              <div class="flex flex-col leading-none">
                <button
                  type="button"
                  class="grid h-[8px] w-[11px] place-items-center rounded-xs transition"
                  :class="
                    sortInfoOf(String(column.key))?.dir === 'asc'
                      ? 'text-accent-hi'
                      : 'text-ui-600 hover:text-ui-200'
                  "
                  title="升序排列（支持多列同时排序）"
                  @mousedown.stop
                  @click.stop="toggleSort(String(column.key), 'asc')"
                >
                  <ChevronUp :size="9" :stroke-width="2.4" />
                </button>
                <button
                  type="button"
                  class="grid h-[8px] w-[11px] place-items-center rounded-xs transition"
                  :class="
                    sortInfoOf(String(column.key))?.dir === 'desc'
                      ? 'text-accent-hi'
                      : 'text-ui-600 hover:text-ui-200'
                  "
                  title="降序排列（支持多列同时排序）"
                  @mousedown.stop
                  @click.stop="toggleSort(String(column.key), 'desc')"
                >
                  <ChevronDown :size="9" :stroke-width="2.4" />
                </button>
              </div>
              <span
                v-if="activeSorts.length > 1 && sortInfoOf(String(column.key))"
                class="mono grid size-[11px] place-items-center rounded-full bg-accent/20 text-[7.5px] font-semibold text-accent-hi"
                :title="`第 ${sortInfoOf(String(column.key))?.order} 排序优先级`"
              >
                {{ sortInfoOf(String(column.key))?.order }}
              </span>
            </div>
          </div>
        </template>

        <template #bodyCell="{ column, record }">
          <template v-if="record.__spacer">
            <div
              v-if="deletable ? column.key === '__delete' : column.key === '__index'"
              :style="{ height: `${record.__height}px` }"
            />
          </template>

          <div v-else-if="column.key === '__delete'" class="flex items-center justify-center">
            <button
              type="button"
              class="nodrag nopan flex size-5 items-center justify-center rounded text-ui-500 transition hover:bg-danger/15 hover:text-danger"
              title="删除该行"
              @mousedown.stop
              @click.stop="
                activeSource &&
                  emit('delete-row', { sourcePath: activeSource.path, origIndex: record.__origIdx })
              "
            >
              <Trash2 :size="10.5" />
            </button>
          </div>

          <span v-else-if="column.key === '__index'" class="mono text-[9.5px] text-ui-500">
            {{ record.__rowIdx + 1 }}
          </span>

          <template v-else>
            <template
              v-if="
                getByPath(record.__raw, String(column.key)) === undefined ||
                getByPath(record.__raw, String(column.key)) === null ||
                getByPath(record.__raw, String(column.key)) === ''
              "
            >
              <span class="text-[9.5px] text-ui-600">—</span>
            </template>

            <!-- HTML 资源内联预览（支持 .html 文件路径、/api/media/htm-* 或 HTML 代码片段，点击放大） -->
            <template
              v-else-if="resolveKind(String(column.key), getByPath(record.__raw, String(column.key))) === 'html'"
            >
              <div
                v-if="extractHtmlItems(getByPath(record.__raw, String(column.key))).length > 0"
                class="flex w-full flex-col gap-1.5"
              >
                <div
                  v-for="(item, hIdx) in extractHtmlItems(getByPath(record.__raw, String(column.key))).slice(0, 2)"
                  :key="hIdx"
                  class="relative h-[112px] w-full cursor-zoom-in overflow-hidden rounded-md bg-white"
                  title="点击放大预览 HTML"
                  @mousedown.stop
                  @click.stop="
                    emit('preview-media', {
                      kind: 'html',
                      url: item.url ? resolveMediaSrc(item.url) : '',
                      ...(item.html ? { html: item.html } : {}),
                    })
                  "
                >
                  <iframe
                    :src="item.url ? resolveMediaSrc(item.url) : undefined"
                    :srcdoc="item.html"
                    sandbox="allow-scripts allow-same-origin"
                    class="pointer-events-none h-[224px] w-[200%] origin-top-left scale-50 border-0 bg-white"
                  />
                  <span
                    class="pointer-events-none absolute right-1.5 top-1.5 flex items-center justify-center gap-0.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[9px] leading-none text-white/90"
                  >
                    <Code2 :size="9.5" />
                    <span>HTML</span>
                  </span>
                </div>
              </div>
              <div v-else class="break-all text-[10px] text-ui-300">
                {{ formatPlainValue(getByPath(record.__raw, String(column.key))) }}
              </div>
            </template>

            <!-- Image / image array -->
            <template
              v-else-if="resolveKind(String(column.key), getByPath(record.__raw, String(column.key))) === 'image'"
            >
              <div
                v-if="extractImageUrls(getByPath(record.__raw, String(column.key)), String(column.key)).length > 0"
                class="flex w-full flex-col gap-1.5"
              >
                <template
                  v-for="(imgUrl, iIdx) in extractImageUrls(getByPath(record.__raw, String(column.key)), String(column.key)).slice(0, 3)"
                  :key="iIdx"
                >
                  <img
                    v-if="!brokenImages[imgUrl]"
                    :src="resolveMediaSrc(imgUrl)"
                    referrerpolicy="no-referrer"
                    alt="图片预览"
                    class="block h-auto w-full cursor-zoom-in rounded bg-ui-950 transition hover:opacity-95"
                    @mouseenter="showHoverPreview(resolveMediaSrc(imgUrl), $event)"
                    @mouseleave="hideHoverPreview"
                    @click.stop="hideHoverPreview(); emit('preview-media', { kind: 'image', url: resolveMediaSrc(imgUrl) }); emit('preview-image', resolveMediaSrc(imgUrl))"
                    @error="brokenImages[imgUrl] = true"
                  />
                  <a
                    v-else
                    :href="resolveMediaSrc(imgUrl)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="mono max-w-full truncate text-[9px] text-ui-400 hover:text-accent-hi"
                  >
                    失效图片
                  </a>
                </template>
                <span
                  v-if="extractImageUrls(getByPath(record.__raw, String(column.key)), String(column.key)).length > 3"
                  class="mono self-center rounded bg-ui-850 px-1.5 py-0.5 text-[8.5px] text-ui-400"
                >
                  +{{ extractImageUrls(getByPath(record.__raw, String(column.key)), String(column.key)).length - 3 }} 张
                </span>
              </div>
              <div v-else class="break-all text-[10px] text-ui-300">
                {{ formatPlainValue(getByPath(record.__raw, String(column.key))) }}
              </div>
            </template>

            <!-- Video / video array -->
            <template
              v-else-if="resolveKind(String(column.key), getByPath(record.__raw, String(column.key))) === 'video'"
            >
              <div
                v-if="extractVideoUrls(getByPath(record.__raw, String(column.key)), String(column.key)).length > 0"
                class="flex w-full flex-col gap-1.5"
              >
                <template
                  v-for="(vidUrl, vIdx) in extractVideoUrls(getByPath(record.__raw, String(column.key)), String(column.key)).slice(0, 3)"
                  :key="vIdx"
                >
                  <!-- 表格内视频预览：无进度条，鼠标悬浮静音循环播放，点击直接放大播放，右上角常驻视频标识 -->
                  <div
                    v-if="!brokenVideos[vidUrl]"
                    class="relative w-full overflow-hidden rounded-md bg-black"
                    @mouseenter="onVideoWrapEnter"
                    @mouseleave="onVideoWrapLeave"
                  >
                    <video
                      :src="resolveMediaSrc(vidUrl)"
                      muted
                      loop
                      preload="metadata"
                      playsinline
                      class="block h-auto w-full cursor-zoom-in rounded-md bg-black"
                      @mousedown.stop
                      @click.stop="emit('preview-media', { kind: 'video', url: resolveMediaSrc(vidUrl) })"
                      @error="brokenVideos[vidUrl] = true"
                    />
                    <!-- 右上角常驻视频标识 -->
                    <span
                      class="pointer-events-none absolute right-1.5 top-1.5 flex items-center justify-center gap-0.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[9px] leading-none text-white/90"
                    >
                      <Video :size="9.5" />
                      <span>视频</span>
                    </span>
                  </div>
                  <div v-else class="flex items-center gap-1.5 text-[9px]">
                    <button
                      type="button"
                      class="shrink-0 rounded bg-ui-850 px-1.5 py-0.5 text-ui-200 transition hover:bg-ui-750"
                      @click.stop="delete brokenVideos[vidUrl]"
                    >
                      重试加载
                    </button>
                    <a
                      :href="resolveMediaSrc(vidUrl)"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="mono min-w-0 flex-1 truncate text-ui-400 hover:text-accent-hi"
                    >
                      打开链接
                    </a>
                  </div>
                </template>
                <span
                  v-if="extractVideoUrls(getByPath(record.__raw, String(column.key)), String(column.key)).length > 3"
                  class="mono self-center rounded bg-ui-850 px-1.5 py-0.5 text-[8.5px] text-ui-400"
                >
                  +{{ extractVideoUrls(getByPath(record.__raw, String(column.key)), String(column.key)).length - 3 }} 个视频
                </span>
              </div>
              <div v-else class="break-all text-[10px] text-ui-300">
                {{ formatPlainValue(getByPath(record.__raw, String(column.key))) }}
              </div>
            </template>

            <!-- Audio / audio array -->
            <template
              v-else-if="resolveKind(String(column.key), getByPath(record.__raw, String(column.key))) === 'audio'"
            >
              <div
                v-if="extractAudioUrls(getByPath(record.__raw, String(column.key)), String(column.key)).length > 0"
                class="flex w-full flex-col gap-1.5"
              >
                <template
                  v-for="(audUrl, aIdx) in extractAudioUrls(getByPath(record.__raw, String(column.key)), String(column.key)).slice(0, 3)"
                  :key="aIdx"
                >
                  <audio
                    v-if="!brokenAudios[audUrl]"
                    :src="resolveMediaSrc(audUrl)"
                    controls
                    preload="metadata"
                    class="block h-7 w-full"
                    @mousedown.stop
                    @error="brokenAudios[audUrl] = true"
                  />
                  <a
                    v-else
                    :href="resolveMediaSrc(audUrl)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="mono max-w-full truncate text-[9px] text-ui-400 hover:text-accent-hi"
                  >
                    音频加载失败（打开链接）
                  </a>
                </template>
                <span
                  v-if="extractAudioUrls(getByPath(record.__raw, String(column.key)), String(column.key)).length > 3"
                  class="mono self-center rounded bg-ui-850 px-1.5 py-0.5 text-[8.5px] text-ui-400"
                >
                  +{{ extractAudioUrls(getByPath(record.__raw, String(column.key)), String(column.key)).length - 3 }} 个音频
                </span>
              </div>
              <div v-else class="break-all text-[10px] text-ui-300">
                {{ formatPlainValue(getByPath(record.__raw, String(column.key))) }}
              </div>
            </template>

            <!-- Markdown -->
            <div
              v-else-if="resolveKind(String(column.key), getByPath(record.__raw, String(column.key))) === 'markdown'"
              class="json-md max-h-[120px] select-text overflow-y-auto text-[10px] leading-relaxed text-ui-200"
              v-html="renderMarkdown(formatPlainValue(getByPath(record.__raw, String(column.key))))"
            />

            <!-- Link -->
            <a
              v-else-if="resolveKind(String(column.key), getByPath(record.__raw, String(column.key))) === 'link'"
              :href="String(getByPath(record.__raw, String(column.key))).trim()"
              target="_blank"
              rel="noopener noreferrer"
              class="mono inline-flex max-w-full items-center gap-1 rounded bg-ui-900/80 px-1.5 py-0.5 text-[9.5px] text-accent-hi hover:underline"
              @click.stop
            >
              <ExternalLink :size="9" class="shrink-0" />
              <span class="truncate">{{ String(getByPath(record.__raw, String(column.key))).trim() }}</span>
            </a>

            <!-- Tags -->
            <div
              v-else-if="resolveKind(String(column.key), getByPath(record.__raw, String(column.key))) === 'tags'"
              class="flex flex-wrap gap-1"
              :class="flexJustifyClass"
            >
              <a-tag
                v-for="(tag, tIdx) in toTagList(getByPath(record.__raw, String(column.key)))"
                :key="tIdx"
                class="text-[9px]"
              >
                {{ tag }}
              </a-tag>
            </div>

            <!-- Plain text -->
            <div
              v-else
              class="max-h-[96px] select-text overflow-y-auto whitespace-pre-wrap break-all text-[10px] leading-snug text-ui-200"
            >
              {{ formatPlainValue(getByPath(record.__raw, String(column.key))) }}
            </div>
          </template>
        </template>
      </a-table>
    </div>

    <!-- 悬浮原图预览浮窗（宽度 400px） -->
    <Teleport to="body">
      <div
        v-if="hoverPreview"
        class="pointer-events-none fixed z-[9998] overflow-hidden rounded-xl border border-line-strong bg-ui-900/98 p-1.5 shadow-float backdrop-blur-md"
        :style="hoverPreview.style"
      >
        <img
          :src="hoverPreview.url"
          referrerpolicy="no-referrer"
          alt="原图预览"
          class="block h-auto max-h-[82vh] w-[400px] rounded-lg bg-ui-950 object-contain"
        />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.cf-ant-table :deep(.ant-table-wrapper),
.cf-ant-table :deep(.ant-spin-nested-loading),
.cf-ant-table :deep(.ant-spin-container),
.cf-ant-table :deep(.ant-table) {
  height: 100%;
  background: transparent;
}
.cf-ant-table :deep(.ant-table-thead > tr > th) {
  padding: 5px 8px;
  font-size: 10px;
}
.cf-ant-table :deep(.ant-table-tbody > tr > td) {
  padding: 5px 8px;
  font-size: 10px;
}
.cf-ant-table :deep(.ant-table-tbody > tr > td.cf-vspacer-cell) {
  padding: 0;
  border: none;
  background: transparent;
  pointer-events: none;
}
.cf-ant-table :deep(.ant-table-tbody > tr:has(> td.cf-vspacer-cell):hover > td) {
  background: transparent;
}
.json-md :deep(h1),
.json-md :deep(h2),
.json-md :deep(h3),
.json-md :deep(h4) {
  margin: 3px 0 2px;
  font-weight: 600;
  color: var(--color-ui-100);
}
.json-md :deep(h1) { font-size: 12px; }
.json-md :deep(h2) { font-size: 11px; }
.json-md :deep(h3),
.json-md :deep(h4) { font-size: 10.5px; }
.json-md :deep(p) { margin: 2px 0; }
.json-md :deep(ul),
.json-md :deep(ol) {
  margin: 2px 0;
  padding-left: 14px;
}
.json-md :deep(ul) { list-style: disc; }
.json-md :deep(ol) { list-style: decimal; }
.json-md :deep(code) {
  font-family: var(--font-mono);
  font-size: 9px;
  background: var(--overlay-soft);
  padding: 0 3px;
  border-radius: 3px;
}
.json-md :deep(pre) {
  margin: 3px 0;
  padding: 5px;
  border-radius: 5px;
  background: var(--color-ui-950);
  overflow-x: auto;
}
.json-md :deep(blockquote) {
  margin: 2px 0;
  padding-left: 6px;
  border-left: 2px solid var(--color-line-strong);
  color: var(--color-ui-400);
}
.json-md :deep(a) {
  color: var(--color-accent-hi);
  text-decoration: underline;
}
</style>
