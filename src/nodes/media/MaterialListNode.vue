<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import { FolderOpen, X } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import MaterialPickerModal from '@/components/MaterialPickerModal.vue'
import { PORT_COLORS } from '@/data/nodeDefs'
import type { WorkbenchAssetItem } from '@/services/cloudApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const { updateNodeInternals } = useVueFlow()
const pickerOpen = ref(false)
const previewImage = ref<{ url: string; title: string } | null>(null)

interface StoredAsset {
  id: number
  name: string
  kind: string
  ext?: string
  link: string
  cover?: string
  description?: string
  tags?: string[]
}

interface TableRowItem {
  __rowKey: string
  __spacer?: boolean
  __spacerHeight?: number
  asset?: StoredAsset
}

const selectedAssets = computed<StoredAsset[]>(() => {
  const raw = props.data.widgets.selectedAssets
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as StoredAsset[]) : []
  } catch {
    return []
  }
})

const selectedIds = computed(() => selectedAssets.value.map((a) => a.id))

// 表格列定义：封面（宽占满、高度按比例） + 标签（一行两个） + 描述 + 操作
const columns = [
  { title: '封面', key: 'cover', width: 136 },
  { title: '标签', key: 'tags', width: 148 },
  { title: '描述', key: 'description' },
  { title: '操作', key: 'actions', width: 52, align: 'center' as const },
]

// 动态行高虚拟滚动配置（最高一次性显示 10 个素材）
const DEFAULT_ROW_HEIGHT = 86
const MAX_VISIBLE_ROWS = 10
const OVERSCAN = 3
const VIRTUAL_THRESHOLD = 12
const tableHostRef = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
const rowHeights = ref<Record<number, number>>({})
let scrollBodyEl: HTMLElement | null = null
let rafScroll = 0
let rafMeasure = 0
let handleSyncTimer: ReturnType<typeof setTimeout> | null = null

const isVirtual = computed(() => selectedAssets.value.length > VIRTUAL_THRESHOLD)

const layoutMetrics = computed(() => {
  const list = selectedAssets.value
  const heights = rowHeights.value
  const offsets: number[] = new Array(list.length)
  let y = 0
  for (let i = 0; i < list.length; i += 1) {
    offsets[i] = y
    y += heights[list[i].id] ?? DEFAULT_ROW_HEIGHT
  }
  return { offsets, totalHeight: y }
})

// 最多同时展示 10 行高度（同时限制最大视口高度避免节点过高）
const tableScrollY = computed(() => {
  const list = selectedAssets.value
  const heights = rowHeights.value
  const count = Math.min(list.length, MAX_VISIBLE_ROWS)
  let h = 0
  for (let i = 0; i < count; i += 1) {
    h += heights[list[i].id] ?? DEFAULT_ROW_HEIGHT
  }
  return Math.min(Math.max(h, DEFAULT_ROW_HEIGHT), 560)
})

const tableDataSource = computed<TableRowItem[]>(() => {
  const list = selectedAssets.value
  if (list.length === 0) return []
  if (!isVirtual.value) {
    return list.map((asset) => ({ __rowKey: `asset-${asset.id}`, asset }))
  }
  const { offsets, totalHeight } = layoutMetrics.value
  const heights = rowHeights.value
  const top = scrollTop.value
  const bottom = top + tableScrollY.value

  let start = 0
  while (start < list.length && offsets[start] + (heights[list[start].id] ?? DEFAULT_ROW_HEIGHT) < top) {
    start += 1
  }
  let end = start
  while (end < list.length && offsets[end] < bottom && end - start < MAX_VISIBLE_ROWS) {
    end += 1
  }
  start = Math.max(0, start - OVERSCAN)
  end = Math.min(list.length, end + OVERSCAN)

  const rows: TableRowItem[] = []
  const topSpace = offsets[start] ?? 0
  if (topSpace > 0) {
    rows.push({ __rowKey: '__top_spacer__', __spacer: true, __spacerHeight: topSpace })
  }
  for (let i = start; i < end; i += 1) {
    const asset = list[i]
    rows.push({ __rowKey: `asset-${asset.id}`, asset })
  }
  const renderedBottom =
    end > 0 ? offsets[end - 1] + (heights[list[end - 1].id] ?? DEFAULT_ROW_HEIGHT) : 0
  const bottomSpace = Math.max(0, totalHeight - renderedBottom)
  if (bottomSpace > 0) {
    rows.push({ __rowKey: '__bottom_spacer__', __spacer: true, __spacerHeight: bottomSpace })
  }
  return rows
})

function measureRowHeights() {
  const host = tableHostRef.value
  if (!host) return
  const trs = host.querySelectorAll<HTMLTableRowElement>('tr.mat-data-row[data-row-key]')
  if (trs.length === 0) return
  const next = { ...rowHeights.value }
  let changed = false
  for (const tr of trs) {
    const key = tr.dataset.rowKey ?? ''
    if (!key.startsWith('asset-')) continue
    const id = Number(key.slice(6))
    const h = Math.round(tr.getBoundingClientRect().height)
    if (Number.isFinite(id) && h > 24 && next[id] !== h) {
      next[id] = h
      changed = true
    }
  }
  if (changed) {
    rowHeights.value = next
    scheduleHandleSync()
  }
}

function scheduleMeasure() {
  if (rafMeasure) return
  rafMeasure = requestAnimationFrame(() => {
    rafMeasure = 0
    measureRowHeights()
  })
}

function scheduleHandleSync() {
  const hasRowEdges = graph.edges.some(
    (e) =>
      e.source === props.id &&
      typeof e.sourceHandle === 'string' &&
      e.sourceHandle.startsWith('mat-out-'),
  )
  if (!hasRowEdges) return
  if (handleSyncTimer) clearTimeout(handleSyncTimer)
  handleSyncTimer = setTimeout(() => {
    handleSyncTimer = null
    updateNodeInternals([props.id])
  }, 120)
}

function onBodyScroll() {
  if (!scrollBodyEl || rafScroll) return
  rafScroll = requestAnimationFrame(() => {
    rafScroll = 0
    if (!scrollBodyEl) return
    scrollTop.value = scrollBodyEl.scrollTop
    scheduleMeasure()
    scheduleHandleSync()
  })
}

function bindTableScrollBody() {
  if (scrollBodyEl) {
    scrollBodyEl.removeEventListener('scroll', onBodyScroll)
    scrollBodyEl = null
  }
  const host = tableHostRef.value
  if (!host) return
  const body = host.querySelector<HTMLElement>('.ant-table-body')
  if (body) {
    scrollBodyEl = body
    scrollBodyEl.addEventListener('scroll', onBodyScroll, { passive: true })
  }
}

onMounted(() => {
  void nextTick(() => {
    bindTableScrollBody()
    scheduleMeasure()
  })
})

watch(
  () => selectedIds.value.join(','),
  () => {
    void nextTick(() => {
      bindTableScrollBody()
      if (scrollBodyEl && scrollTop.value > layoutMetrics.value.totalHeight) {
        scrollBodyEl.scrollTop = 0
        scrollTop.value = 0
      }
      scheduleMeasure()
      updateNodeInternals([props.id])
    })
  },
)

onBeforeUnmount(() => {
  if (scrollBodyEl) {
    scrollBodyEl.removeEventListener('scroll', onBodyScroll)
    scrollBodyEl = null
  }
  if (rafScroll) cancelAnimationFrame(rafScroll)
  if (rafMeasure) cancelAnimationFrame(rafMeasure)
  if (handleSyncTimer) clearTimeout(handleSyncTimer)
})

function cleanupRemovedEdges(keepIds: Set<number>) {
  const stale = graph.edges.filter(
    (e) =>
      e.source === props.id &&
      typeof e.sourceHandle === 'string' &&
      e.sourceHandle.startsWith('mat-out-') &&
      !keepIds.has(Number(e.sourceHandle.slice('mat-out-'.length))),
  )
  for (const e of stale) graph.removeEdge(e.id)
}

function onConfirm(chosen: WorkbenchAssetItem[]) {
  const compact: StoredAsset[] = chosen.map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    ext: a.ext,
    link: a.link,
    cover: a.cover,
    description: a.description,
    tags: a.tags.map((t) => t.name),
  }))
  cleanupRemovedEdges(new Set(compact.map((a) => a.id)))
  graph.updateWidget(props.id, 'selectedAssets', JSON.stringify(compact))
}

function removeAsset(assetId: number) {
  const next = selectedAssets.value.filter((a) => a.id !== assetId)
  cleanupRemovedEdges(new Set(next.map((a) => a.id)))
  graph.updateWidget(props.id, 'selectedAssets', JSON.stringify(next))
}

function thumbUrl(asset: StoredAsset): string {
  const raw = (asset.cover || (asset.kind === 'image' ? asset.link : '')).trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw
  return `${settings.normalizedUrl}/api/local-file?path=${encodeURIComponent(raw)}`
}

function openPreview(asset: StoredAsset) {
  const url = thumbUrl(asset)
  if (!url) return
  previewImage.value = { url, title: asset.name }
}

function customRow(record: TableRowItem) {
  if (record.__spacer) {
    return {
      class: 'mat-spacer-row',
      style: { height: `${record.__spacerHeight ?? 0}px` },
    }
  }
  return {
    class: 'mat-data-row',
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 space-y-2">
        <!-- 顶部：选择素材按钮 -->
        <button
          type="button"
          class="nodrag nopan btn flex h-7 w-full items-center justify-center text-[10.5px]"
          @mousedown.stop
          @click.stop="pickerOpen = true"
        >
          <FolderOpen :size="11.5" />
          <span>{{ selectedAssets.length > 0 ? `选择素材（已选 ${selectedAssets.length} 个）` : '从素材库选择素材' }}</span>
        </button>

        <!-- Ant Design 表格（封面宽度占满按比例适配 + 标签一行两个 + 虚拟滚动最高 10 行） -->
        <div
          v-if="selectedAssets.length > 0"
          ref="tableHostRef"
          class="mat-ant-table nodrag nopan -mx-2.5 overflow-hidden rounded-md bg-ui-950/60"
          @mousedown.stop
          @wheel.stop
        >
          <a-table
            :columns="columns"
            :data-source="tableDataSource"
            :pagination="false"
            :scroll="{ y: tableScrollY }"
            :custom-row="customRow"
            row-key="__rowKey"
            size="small"
            table-layout="fixed"
          >
            <template #bodyCell="{ column, record }">
              <template v-if="record.__spacer" />
              <template v-else-if="record.asset">
                <!-- 列 1：封面（宽度占满，高度随图片比例自适应） -->
                <template v-if="column.key === 'cover'">
                  <button
                    v-if="thumbUrl(record.asset)"
                    type="button"
                    class="block w-full overflow-hidden rounded-md bg-ui-900 transition hover:opacity-85"
                    :title="`点击预览「${record.asset.name}」`"
                    @click.stop="openPreview(record.asset)"
                  >
                    <img
                      :src="thumbUrl(record.asset)"
                      :alt="record.asset.name"
                      loading="lazy"
                      decoding="async"
                      class="block h-auto w-full"
                      @load="scheduleMeasure"
                    />
                  </button>
                  <div
                    v-else
                    class="mono flex aspect-video w-full items-center justify-center rounded-md bg-ui-800 text-[10px] uppercase text-ui-400"
                  >
                    {{ record.asset.ext || record.asset.kind }}
                  </div>
                </template>

                <!-- 列 2：标签（一行两个） -->
                <template v-else-if="column.key === 'tags'">
                  <div v-if="record.asset.tags?.length" class="grid grid-cols-2 gap-1">
                    <a-tag
                      v-for="tag in record.asset.tags"
                      :key="tag"
                      :bordered="false"
                      class="m-0 w-full truncate rounded px-1 text-center text-[9.5px] leading-[18px]"
                      :title="tag"
                    >
                      {{ tag }}
                    </a-tag>
                  </div>
                  <span v-else class="text-[10px] text-ui-600">-</span>
                </template>

                <!-- 列 3：描述（名称 + 描述） -->
                <template v-else-if="column.key === 'description'">
                  <div class="min-w-0 space-y-0.5">
                    <div
                      class="truncate text-[10.5px] font-medium text-ui-100"
                      :title="record.asset.name"
                    >
                      {{ record.asset.name }}
                    </div>
                    <div
                      class="line-clamp-3 break-words text-[9.5px] leading-relaxed text-ui-400"
                      :title="record.asset.description || record.asset.link"
                    >
                      {{ record.asset.description || record.asset.link }}
                    </div>
                  </div>
                </template>

                <!-- 列 4：操作 + 行右侧输出口 -->
                <template v-else-if="column.key === 'actions'">
                  <div class="relative flex items-center justify-center pr-1.5">
                    <button
                      type="button"
                      class="flex size-5 items-center justify-center rounded text-ui-500 transition hover:bg-danger/15 hover:text-danger"
                      title="移除"
                      @click.stop="removeAsset(record.asset.id)"
                    >
                      <X :size="11" />
                    </button>
                    <Handle
                      type="source"
                      :position="Position.Right"
                      :id="`mat-out-${record.asset.id}`"
                      :style="{ '--handle-color': PORT_COLORS.MEDIA, right: '-10px', top: '50%' }"
                      :title="`输出素材「${record.asset.name}」`"
                    />
                  </div>
                </template>
              </template>
            </template>
          </a-table>
        </div>

        <div v-else class="-mx-2.5 rounded-md bg-ui-950/40 px-2.5 py-3 text-center text-[10px] text-ui-500">
          尚未选择素材，点击上方按钮挑选或由智能体自动选择
        </div>
      </div>

      <!-- 封面大图预览 -->
      <Teleport to="body">
        <div
          v-if="previewImage"
          class="fixed inset-0 z-[10000] flex items-center justify-center bg-black/75 p-8 backdrop-blur-xs"
          @click="previewImage = null"
        >
          <div
            class="relative max-h-[85vh] max-w-[85vw] overflow-hidden rounded-2xl bg-ui-900 shadow-float"
            @click.stop
          >
            <div class="flex items-center justify-between px-4 py-2.5">
              <span class="truncate text-[12px] font-medium text-ui-100">{{ previewImage.title }}</span>
              <button
                type="button"
                class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click="previewImage = null"
              >
                <X :size="13" />
              </button>
            </div>
            <img
              :src="previewImage.url"
              :alt="previewImage.title"
              class="block max-h-[75vh] max-w-[80vw] object-contain"
            />
          </div>
        </div>
      </Teleport>

      <MaterialPickerModal
        :open="pickerOpen"
        :selected-ids="selectedIds"
        @confirm="onConfirm"
        @close="pickerOpen = false"
      />
    </template>
  </BaseNode>
</template>

<style scoped>
.mat-ant-table :deep(.ant-table) {
  background: transparent;
  font-size: 10.5px;
}
.mat-ant-table :deep(.ant-table-thead > tr > th) {
  padding: 5px 8px;
  font-size: 10px;
  font-weight: 500;
  color: var(--color-ui-400);
  background: var(--overlay-faint);
  border-bottom: none;
}
.mat-ant-table :deep(.ant-table-thead > tr > th::before) {
  display: none;
}
.mat-ant-table :deep(.ant-table-tbody > tr.mat-data-row > td) {
  padding: 6px 8px;
  border-bottom: none;
  vertical-align: middle;
  background: transparent;
}
.mat-ant-table :deep(.ant-table-tbody > tr.mat-data-row:hover > td) {
  background: var(--overlay-faint);
}
.mat-ant-table :deep(.ant-table-tbody > tr.mat-spacer-row > td) {
  padding: 0;
  border: none;
  background: transparent;
}
.mat-ant-table :deep(.ant-table-body) {
  overflow-x: hidden;
}
</style>
