<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import Sortable from 'sortablejs'
import { useVueFlow } from '@vue-flow/core'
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
  ExternalLink,
  SlidersHorizontal,
} from '@lucide/vue'
import { lockSortableFallbackAxis } from '@/utils/sortableAxisLock'
import {
  collectFieldPaths,
  discoverDataSources,
  extractImageUrls,
  getByPath,
  inferFieldRenderKind,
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
}

const props = defineProps<{
  data: unknown
  configJson?: string
}>()

const emit = defineEmits<{
  (e: 'update:configJson', value: string): void
  (e: 'preview-image', url: string): void
}>()

const { viewport } = useVueFlow()

const FIELD_MODE_CYCLE: FieldRenderKind[] = [
  'auto',
  'image',
  'markdown',
  'text',
  'link',
  'video',
  'audio',
  'tags',
]

const FIELD_MODE_LABELS: Record<FieldRenderKind, string> = {
  auto: '自动',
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

watch(
  () => props.configJson,
  (next) => {
    const parsed = parseConfig(next)
    if (JSON.stringify(parsed) !== JSON.stringify(config.value)) {
      config.value = parsed
    }
  },
)

function saveConfig(patch: Partial<VisualConfig>) {
  const merged: VisualConfig = { ...config.value, ...patch }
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

const selectedFields = computed<string[]>(() => {
  const available = new Set(allFields.value)
  const saved = config.value.selectedFields?.filter((f) => available.has(f))
  if (saved && saved.length > 0) return saved
  return pickDefaultFields(allFields.value, flatSampleItems.value, 5)
})

function isFieldSelected(field: string): boolean {
  return selectedFields.value.includes(field)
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
  saveConfig({ selectedFields: [...allFields.value] })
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

function resolveKind(field: string, value: unknown): ResolvedRenderKind {
  const explicit = fieldModeOf(field)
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
const resizingField = ref<string | null>(null)

function setAlignX(v: AlignX) {
  saveConfig({ alignX: v })
}

function setAlignY(v: AlignY) {
  saveConfig({ alignY: v })
}

const cellAlignClass = computed(() => {
  const x =
    alignX.value === 'center'
      ? 'text-center'
      : alignX.value === 'right'
        ? 'text-right'
        : 'text-left'
  const y =
    alignY.value === 'middle'
      ? 'align-middle'
      : alignY.value === 'bottom'
        ? 'align-bottom'
        : 'align-top'
  return `${x} ${y}`
})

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
  if (kind === 'video' || kind === 'audio') return 170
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

function resetColWidth(field: string) {
  const widths = { ...(config.value.colWidths ?? {}) }
  delete widths[field]
  saveConfig({ colWidths: widths })
}

function startColResize(field: string, ev: MouseEvent) {
  ev.stopPropagation()
  ev.preventDefault()
  const thEl = (ev.currentTarget as HTMLElement | null)?.parentElement
  const startX = ev.clientX
  const startW = thEl ? Math.round(thEl.getBoundingClientRect().width / (viewport.value.zoom || 1)) : colWidthOf(field)
  resizingField.value = field

  const onMove = (e: MouseEvent) => {
    const zoom = viewport.value.zoom || 1
    const dx = (e.clientX - startX) / zoom
    const nextW = Math.max(48, Math.min(640, Math.round(startW + dx)))
    config.value = {
      ...config.value,
      colWidths: { ...(config.value.colWidths ?? {}), [field]: nextW },
    }
  }

  const onUp = () => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    resizingField.value = null
    emit('update:configJson', JSON.stringify(config.value))
  }

  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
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
      animation: 220,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      direction: 'horizontal',
      swapThreshold: 0.65,
      forceFallback: true,
      fallbackOnBody: true,
      fallbackTolerance: 4,
      draggable: 'th[data-col-field]',
      filter: 'input, button, [data-col-resize]',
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

onBeforeUnmount(() => {
  destroyColSortable()
})

// Inline column header rename (double-click)
const editingColField = ref<string | null>(null)
const editingColDraft = ref('')
const colInputRef = ref<HTMLInputElement | HTMLInputElement[] | null>(null)

function startEditCol(field: string) {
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

const sortedItems = computed<Record<string, unknown>[]>(() => {
  const items = activeSource.value?.items ?? []
  const rules = activeSorts.value
  if (rules.length === 0) return items
  return [...items].sort((rowA, rowB) => {
    for (const rule of rules) {
      const aVal = getByPath(rowA, rule.field)
      const bVal = getByPath(rowB, rule.field)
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
            class="mono shrink-0 rounded px-1.5 py-0.5 text-[9px] transition"
            :class="
              activeSource?.path === src.path
                ? 'bg-accent/18 font-medium text-accent-hi'
                : 'text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
            "
            @click.stop="saveConfig({ sourcePath: src.path })"
          >
            {{ src.path || '列表' }}
          </button>
        </template>
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <button
          v-if="allFields.length > 0"
          type="button"
          class="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] transition"
          :class="
            showFieldPicker
              ? 'border-accent/50 bg-accent/15 text-accent-hi'
              : 'border-line bg-ui-900/70 text-ui-300 hover:border-line-strong hover:text-ui-100'
          "
          title="选择要显示的表格列、自定义列名与渲染方式"
          @click.stop="showFieldPicker = !showFieldPicker"
        >
          <SlidersHorizontal :size="9" />
          <span>字段 {{ selectedFields.length }}/{{ allFields.length }}</span>
        </button>
      </div>
    </div>

    <!-- Field picker panel (checkbox + JSON path + custom column label + render mode) -->
    <div
      v-if="showFieldPicker && allFields.length > 0"
      class="shrink-0 border-b border-line bg-ui-900/85 px-2 py-1.5"
    >
      <div class="mb-1 flex items-center justify-between text-[9px] text-ui-500">
        <span>勾选列 · 可自定义列名称 · 点击标签切换预览类型</span>
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="text-ui-400 hover:text-accent-hi"
            @click.stop="resetSmartFields"
          >
            智能推荐
          </button>
          <button
            type="button"
            class="text-ui-400 hover:text-accent-hi"
            @click.stop="selectAllFields"
          >
            全选
          </button>
        </div>
      </div>
      <div class="max-h-[132px] space-y-0.5 overflow-y-auto pr-0.5">
        <div
          v-for="field in allFields"
          :key="field"
          class="flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-[var(--overlay-hover)]"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            @click.stop="toggleField(field)"
          >
            <span
              class="grid size-3 shrink-0 place-items-center rounded border transition"
              :class="
                isFieldSelected(field)
                  ? 'border-accent bg-accent text-white'
                  : 'border-line-strong bg-ui-950'
              "
            >
              <Check v-if="isFieldSelected(field)" :size="8.5" :stroke-width="3" />
            </span>
            <span class="mono truncate text-[9.5px] text-ui-200" :title="field">
              {{ field }}
            </span>
          </button>

          <input
            :value="fieldLabelOf(field)"
            class="nodrag nopan field h-[19px] w-[72px] shrink-0 px-1 text-[9px]"
            placeholder="自定义列名"
            spellcheck="false"
            @mousedown.stop
            @input="setFieldLabel(field, ($event.target as HTMLInputElement).value)"
          />

          <button
            type="button"
            class="w-[34px] shrink-0 rounded border py-[1px] text-center text-[8.5px] transition hover:brightness-110"
            :class="modeBadgeClass(fieldModeOf(field))"
            title="点击切换该列的预览方式（自动/图片/MD/文本/链接/视频/音频/标签）"
            @click.stop="cycleFieldMode(field)"
          >
            {{ FIELD_MODE_LABELS[fieldModeOf(field)] }}
          </button>
        </div>
      </div>
    </div>

    <!-- Table list view -->
    <div class="min-h-0 flex-1 overflow-auto" @scroll="hideHoverPreview">
      <div
        v-if="!activeSource || activeSource.items.length === 0"
        class="py-6 text-center text-[10px] text-ui-500"
      >
        当前 JSON 暂无可可视化的列表或字段
      </div>

      <table
        v-else
        class="w-max min-w-full table-fixed border-collapse text-[10px]"
      >
        <colgroup>
          <col style="width: 30px" />
          <col
            v-for="field in selectedFields"
            :key="field"
            :style="{ width: `${colWidthOf(field)}px` }"
          />
        </colgroup>

        <thead class="sticky top-0 z-10 bg-ui-900/95 backdrop-blur-sm">
          <tr ref="headerRowRef" class="border-b border-line text-[9.5px] text-ui-400">
            <th class="mono whitespace-nowrap border-r border-line/60 px-1.5 py-1.5 text-center font-medium text-ui-500">
              #
            </th>
            <th
              v-for="field in selectedFields"
              :key="field"
              :data-col-field="field"
              class="nodrag nopan group/col relative cursor-grab select-none border-r border-line/60 bg-ui-900/95 px-1.5 py-1 font-medium transition-colors active:cursor-grabbing last:border-r-0"
              :title="`${displayColumnTitle(field)} (${field}) · 拖动排序列 · 双击重命名`"
            >
              <div class="flex items-center justify-between gap-1 pr-1">
                <input
                  v-if="editingColField === field"
                  ref="colInputRef"
                  v-model="editingColDraft"
                  class="nodrag nopan h-[18px] min-w-0 flex-1 rounded border border-accent/70 bg-ui-950 px-1 text-[9.5px] font-medium text-ui-100 focus:outline-none"
                  spellcheck="false"
                  @mousedown.stop
                  @keydown.enter.prevent="commitEditCol(field)"
                  @keydown.escape.prevent.stop="cancelEditCol"
                  @blur="commitEditCol(field)"
                />
                <span
                  v-else
                  class="min-w-0 flex-1 cursor-text truncate"
                  :class="
                    alignX === 'center'
                      ? 'text-center'
                      : alignX === 'right'
                        ? 'text-right'
                        : 'text-left'
                  "
                  @dblclick.stop="startEditCol(field)"
                >
                  {{ displayColumnTitle(field) }}
                </span>

                <!-- Up / Down multi-column sort buttons -->
                <div class="nodrag nopan flex shrink-0 items-center gap-0.5">
                  <div class="flex flex-col leading-none">
                    <button
                      type="button"
                      class="grid h-[8px] w-[11px] place-items-center rounded-xs transition"
                      :class="
                        sortInfoOf(field)?.dir === 'asc'
                          ? 'text-accent-hi'
                          : 'text-ui-600 hover:text-ui-200'
                      "
                      title="升序排列（支持多列同时排序）"
                      @mousedown.stop
                      @click.stop="toggleSort(field, 'asc')"
                    >
                      <ChevronUp :size="9" :stroke-width="2.4" />
                    </button>
                    <button
                      type="button"
                      class="grid h-[8px] w-[11px] place-items-center rounded-xs transition"
                      :class="
                        sortInfoOf(field)?.dir === 'desc'
                          ? 'text-accent-hi'
                          : 'text-ui-600 hover:text-ui-200'
                      "
                      title="降序排列（支持多列同时排序）"
                      @mousedown.stop
                      @click.stop="toggleSort(field, 'desc')"
                    >
                      <ChevronDown :size="9" :stroke-width="2.4" />
                    </button>
                  </div>
                  <span
                    v-if="activeSorts.length > 1 && sortInfoOf(field)"
                    class="mono grid size-[11px] place-items-center rounded-full bg-accent/20 text-[7.5px] font-semibold text-accent-hi"
                    :title="`第 ${sortInfoOf(field)?.order} 排序优先级`"
                  >
                    {{ sortInfoOf(field)?.order }}
                  </span>
                </div>
              </div>

              <span
                data-col-resize
                class="nodrag nopan absolute inset-y-0 right-0 w-[6px] cursor-col-resize transition-colors"
                :class="
                  resizingField === field
                    ? 'bg-accent/70'
                    : 'hover:bg-accent/45'
                "
                title="拖动调整列宽（双击重置）"
                @mousedown.stop.prevent="startColResize(field, $event)"
                @dblclick.stop="resetColWidth(field)"
              />
            </th>
          </tr>
        </thead>

        <tbody class="divide-y divide-line/70">
          <tr
            v-for="(item, idx) in sortedItems"
            :key="idx"
            class="transition-colors hover:bg-[var(--overlay-faint)]"
          >
            <td
              class="mono border-r border-line/50 px-1.5 py-1.5 text-center text-[9px] text-ui-500"
              :class="
                alignY === 'middle'
                  ? 'align-middle'
                  : alignY === 'bottom'
                    ? 'align-bottom'
                    : 'align-top'
              "
            >
              {{ idx + 1 }}
            </td>

            <td
              v-for="field in selectedFields"
              :key="field"
              class="overflow-hidden border-r border-line/50 px-2 py-1.5 last:border-r-0"
              :class="cellAlignClass"
            >
              <template
                v-if="
                  getByPath(item, field) === undefined ||
                  getByPath(item, field) === null ||
                  getByPath(item, field) === ''
                "
              >
                <span class="text-[9.5px] text-ui-600">—</span>
              </template>

              <!-- Image / image array -->
              <template v-else-if="resolveKind(field, getByPath(item, field)) === 'image'">
                <div
                  v-if="extractImageUrls(getByPath(item, field), field).length > 0"
                  class="flex w-full flex-col gap-1.5"
                >
                  <template
                    v-for="(imgUrl, iIdx) in extractImageUrls(getByPath(item, field), field).slice(0, 3)"
                    :key="iIdx"
                  >
                    <img
                      v-if="!brokenImages[imgUrl]"
                      :src="imgUrl"
                      referrerpolicy="no-referrer"
                      alt="图片预览"
                      class="block h-auto w-full cursor-zoom-in rounded border border-line bg-ui-950 transition hover:border-accent/70"
                      @mouseenter="showHoverPreview(imgUrl, $event)"
                      @mouseleave="hideHoverPreview"
                      @click.stop="hideHoverPreview(); emit('preview-image', imgUrl)"
                      @error="brokenImages[imgUrl] = true"
                    />
                    <a
                      v-else
                      :href="imgUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="mono max-w-full truncate text-[9px] text-ui-400 hover:text-accent-hi"
                    >
                      失效图片
                    </a>
                  </template>
                  <span
                    v-if="extractImageUrls(getByPath(item, field), field).length > 3"
                    class="mono self-center rounded bg-ui-850 px-1.5 py-0.5 text-[8.5px] text-ui-400"
                  >
                    +{{ extractImageUrls(getByPath(item, field), field).length - 3 }} 张
                  </span>
                </div>
                <div v-else class="break-all text-ui-300">
                  {{ formatPlainValue(getByPath(item, field)) }}
                </div>
              </template>

              <!-- Video -->
              <video
                v-else-if="resolveKind(field, getByPath(item, field)) === 'video'"
                :src="String(getByPath(item, field)).trim()"
                controls
                class="inline-block max-h-[96px] w-full rounded border border-line bg-black object-contain"
                @mousedown.stop
              />

              <!-- Audio -->
              <audio
                v-else-if="resolveKind(field, getByPath(item, field)) === 'audio'"
                :src="String(getByPath(item, field)).trim()"
                controls
                class="inline-block h-7 w-full"
                @mousedown.stop
              />

              <!-- Markdown -->
              <div
                v-else-if="resolveKind(field, getByPath(item, field)) === 'markdown'"
                class="json-md max-h-[120px] select-text overflow-y-auto text-[10px] leading-relaxed text-ui-200"
                v-html="renderMarkdown(formatPlainValue(getByPath(item, field)))"
              />

              <!-- Link -->
              <a
                v-else-if="resolveKind(field, getByPath(item, field)) === 'link'"
                :href="String(getByPath(item, field)).trim()"
                target="_blank"
                rel="noopener noreferrer"
                class="mono inline-flex max-w-full items-center gap-1 rounded bg-ui-900/80 px-1.5 py-0.5 text-[9.5px] text-accent-hi hover:underline"
                @click.stop
              >
                <ExternalLink :size="9" class="shrink-0" />
                <span class="truncate">{{ String(getByPath(item, field)).trim() }}</span>
              </a>

              <!-- Tags -->
              <div
                v-else-if="resolveKind(field, getByPath(item, field)) === 'tags'"
                class="flex flex-wrap gap-1"
                :class="flexJustifyClass"
              >
                <span
                  v-for="(tag, tIdx) in toTagList(getByPath(item, field))"
                  :key="tIdx"
                  class="rounded-full border border-line bg-ui-850 px-1.5 py-[1px] text-[8.5px] text-ui-200"
                >
                  {{ tag }}
                </span>
              </div>

              <!-- Plain text -->
              <div
                v-else
                class="max-h-[96px] select-text overflow-y-auto whitespace-pre-wrap break-all leading-snug text-ui-200"
              >
                {{ formatPlainValue(getByPath(item, field)) }}
              </div>
            </td>
          </tr>
        </tbody>
      </table>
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
