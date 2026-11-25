<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import { FolderOpen, X } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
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

watch(
  () => selectedIds.value.join(','),
  () => {
    void nextTick(() => updateNodeInternals([props.id]))
  },
)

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
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 space-y-2">
        <button
          type="button"
          class="nodrag nopan btn h-7 w-full justify-center text-[10.5px]"
          @mousedown.stop
          @click.stop="pickerOpen = true"
        >
          <FolderOpen :size="11.5" />
          <span>{{ selectedAssets.length > 0 ? `选择素材（已选 ${selectedAssets.length} 个）` : '从素材库选择素材' }}</span>
        </button>

        <!-- 无左右边距贴边列表，每行右侧独立输出端口 -->
        <div
          v-if="selectedAssets.length > 0"
          class="nodrag nopan -mx-2.5 divide-y divide-line border-y border-line bg-ui-950/60"
          @mousedown.stop
        >
          <div
            v-for="asset in selectedAssets"
            :key="asset.id"
            class="relative flex items-center gap-2 px-2.5 py-1.5 pr-4 transition hover:bg-[var(--overlay-faint)]"
          >
            <img
              v-if="thumbUrl(asset)"
              :src="thumbUrl(asset)"
              :alt="asset.name"
              class="size-7 shrink-0 rounded object-cover"
            />
            <span
              v-else
              class="mono grid size-7 shrink-0 place-items-center rounded bg-ui-800 text-[8.5px] uppercase text-ui-400"
            >
              {{ asset.ext || asset.kind }}
            </span>
            <div class="min-w-0 flex-1">
              <div class="truncate text-[10.5px] font-medium text-ui-100" :title="asset.name">
                {{ asset.name }}
              </div>
              <div class="truncate text-[9px] text-ui-500" :title="asset.link">
                {{ asset.tags?.length ? asset.tags.join(' · ') : asset.link }}
              </div>
            </div>
            <button
              type="button"
              class="grid size-5 shrink-0 place-items-center rounded text-ui-500 transition hover:bg-danger/15 hover:text-danger"
              title="移除"
              @click.stop="removeAsset(asset.id)"
            >
              <X :size="10.5" />
            </button>
            <Handle
              type="source"
              :position="Position.Right"
              :id="`mat-out-${asset.id}`"
              :style="{ '--handle-color': PORT_COLORS.ANY, right: '-1px', top: '50%' }"
              :title="`输出素材「${asset.name}」`"
            />
          </div>
        </div>

        <div v-else class="-mx-2.5 border-y border-dashed border-line px-2.5 py-3 text-center text-[10px] text-ui-500">
          尚未选择素材，点击上方按钮弹窗挑选
        </div>
      </div>

      <MaterialPickerModal
        :open="pickerOpen"
        :selected-ids="selectedIds"
        @confirm="onConfirm"
        @close="pickerOpen = false"
      />
    </template>
  </BaseNode>
</template>
