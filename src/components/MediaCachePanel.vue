<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  Eye,
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Music,
  RefreshCw,
  Trash,
  X,
} from '@lucide/vue'
import ContextMenu from '@/components/ContextMenu.vue'
import HtmlFrame from '@/components/HtmlFrame.vue'
import { revealMediaCacheItem, type MediaCacheItem, type MediaKind } from '@/services/cloudApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useMediaStore } from '@/stores/useMediaStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { MenuItem } from '@/types/menu'

const media = useMediaStore()
const graph = useGraphStore()
const confirm = useConfirmStore()
const settings = useSettingsStore()
const toast = useToastStore()

const menu = ref<{ x: number; y: number; item: MediaCacheItem } | null>(null)
const lightbox = ref<MediaCacheItem | null>(null)

const FILTERS: Array<{ id: 'all' | MediaKind; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'image', label: '图片' },
  { id: 'audio', label: '音频' },
  { id: 'video', label: '视频' },
  { id: 'html', label: 'HTML' },
]

const menuItems = computed<MenuItem[]>(() => [
  { id: 'insert', label: '添加到画布预览', icon: Eye },
  { id: 'reveal', label: '打开文件所在位置', icon: FolderOpen },
  { id: 'sep', separator: true },
  { id: 'delete', label: '删除缓存文件', icon: Trash, danger: true },
])

onMounted(() => {
  void media.refresh()
})

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function onDragStart(event: DragEvent, item: MediaCacheItem) {
  if (!event.dataTransfer) return
  event.dataTransfer.setData('application/x-createflow-media', JSON.stringify(item))
  event.dataTransfer.effectAllowed = 'copy'
}

function onContextMenu(event: MouseEvent, item: MediaCacheItem) {
  event.preventDefault()
  menu.value = { x: event.clientX, y: event.clientY, item }
}

function insertAsPreview(item: MediaCacheItem) {
  const created = graph.addNode('preview', { x: 160 + Math.random() * 120, y: 120 + Math.random() * 100 })
  const title = item.nodeTitle || item.filename
  created.data.title = title
  created.data.locked = true
  created.data.state = 'done'
  created.data.progress = 100
  if (item.kind === 'image') {
    created.data.preview = item.url
    created.data.outputs = { IMAGE: item.url }
  } else if (item.kind === 'audio') {
    created.data.outputs = { AUDIO: item.url }
  } else if (item.kind === 'video') {
    created.data.outputs = { VIDEO: item.url }
  } else if (item.kind === 'html') {
    created.data.outputs = { HTML: item.url, TEXT: item.url }
    created.data.previewText = item.url
  }
  graph.dirty = true
  toast.push('success', '已添加到画布', `预览节点「${title}」已锁定缓存`)
}

async function onMenuSelect(action: string) {
  const target = menu.value?.item
  if (!target) return

  if (action === 'insert') {
    insertAsPreview(target)
    return
  }

  if (action === 'reveal') {
    const res = await revealMediaCacheItem(settings.normalizedUrl, target.id)
    if (!res.ok) {
      toast.push('error', '打开位置失败', res.error || '找不到该缓存文件')
    }
    return
  }

  if (action === 'delete') {
    const ok = await confirm.ask({
      title: `删除缓存「${target.nodeTitle || target.filename}」？`,
      message: '将永久删除本地缓存文件，操作无法撤销。',
      confirmLabel: '删除缓存',
    })
    if (!ok) return
    const deleted = await media.remove(target.id)
    if (deleted) {
      toast.push('info', '已删除缓存文件', target.filename)
    } else {
      toast.push('error', '删除失败', '找不到该缓存文件')
    }
  }
}
</script>

<template>
  <div class="flex h-full flex-col px-3 py-2.5">
    <!-- filter + refresh -->
    <div class="mb-2.5 flex items-center justify-between gap-1.5">
      <div class="flex gap-0.5 rounded-lg bg-ui-950 p-0.5">
        <button
          v-for="f in FILTERS"
          :key="f.id"
          class="h-6 rounded-md px-2 text-[10.5px] transition"
          :class="
            media.filter === f.id
              ? 'bg-ui-750 text-ui-100'
              : 'text-ui-400 hover:text-ui-200'
          "
          @click="media.filter = f.id"
        >
          {{ f.label }}
        </button>
      </div>

      <button
        class="grid size-6 shrink-0 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
        title="刷新缓存列表"
        @click="media.refresh()"
      >
        <RefreshCw :size="11" :class="media.loading && 'animate-spin-slow'" />
      </button>
    </div>

    <div class="mb-2 text-[10px] text-ui-500">
      共 {{ media.filteredItems.length }} 项 · 拖入画布创建预览，右键可删除
    </div>

    <!-- empty -->
    <div
      v-if="media.filteredItems.length === 0"
      class="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-ui-500"
    >
      <HardDrive :size="20" :stroke-width="1.6" />
      <span class="text-[11px]">暂无本地缓存文件</span>
      <span class="text-[10px] text-ui-600">运行生图后会自动永久缓存在本地</span>
    </div>

    <!-- media grid -->
    <div v-else class="grid grid-cols-2 gap-2 pb-4">
      <div
        v-for="item in media.filteredItems"
        :key="item.id"
        draggable="true"
        class="group relative flex cursor-grab flex-col overflow-hidden rounded-lg border border-line bg-ui-950 transition hover:border-accent/60 active:cursor-grabbing"
        :title="item.prompt || item.filename"
        @dragstart="onDragStart($event, item)"
        @contextmenu="onContextMenu($event, item)"
      >
        <!-- preview -->
        <div
          v-if="item.kind === 'image'"
          class="relative aspect-video w-full overflow-hidden bg-ui-900"
          @click="lightbox = item"
        >
          <img
            :src="item.url"
            :alt="item.nodeTitle || item.filename"
            decoding="async"
            loading="lazy"
            class="size-full object-cover transition duration-200 group-hover:scale-[1.03]"
          />
          <span
            class="mono absolute left-1 top-1 inline-flex items-center gap-0.5 rounded bg-black/65 px-1 py-[1px] text-[8px] text-white/80"
          >
            <ImageIcon :size="8" />
            IMG
          </span>
        </div>

        <div
          v-else-if="item.kind === 'video'"
          class="relative aspect-video w-full overflow-hidden bg-ui-900"
        >
          <video :src="item.url" muted preload="metadata" class="size-full object-cover" />
          <span
            class="mono absolute left-1 top-1 inline-flex items-center gap-0.5 rounded bg-black/65 px-1 py-[1px] text-[8px] text-white/80"
          >
            <Film :size="8" />
            VID
          </span>
        </div>

        <div
          v-else-if="item.kind === 'html'"
          class="relative aspect-video w-full cursor-pointer overflow-hidden bg-ui-900"
          @click="lightbox = item"
        >
          <HtmlFrame
            :src="item.url"
            :title="item.nodeTitle || item.filename"
            :width="1280"
            :height="720"
            :fill="false"
            class="pointer-events-none"
          />
          <span
            class="mono absolute left-1 top-1 inline-flex items-center gap-0.5 rounded bg-black/65 px-1 py-[1px] text-[8px] text-white/80"
          >
            <Globe :size="8" />
            HTML
          </span>
        </div>

        <div
          v-else
          class="flex aspect-video w-full flex-col items-center justify-center gap-1.5 bg-ui-900 px-2"
        >
          <Music :size="18" class="text-warn" />
          <audio :src="item.url" controls class="h-6 w-full" @mousedown.stop />
        </div>

        <!-- meta -->
        <div class="flex flex-col gap-0.5 px-1.5 py-1.5">
          <span class="truncate text-[10px] font-medium text-ui-200">
            {{ item.nodeTitle || item.filename }}
          </span>
          <div class="mono flex items-center justify-between text-[8.5px] text-ui-500">
            <span>{{ formatBytes(item.size) }}</span>
            <span>{{ formatTime(item.createdAt) }}</span>
          </div>
        </div>
      </div>
    </div>

    <ContextMenu
      :open="menu !== null"
      :x="menu?.x ?? 0"
      :y="menu?.y ?? 0"
      :items="menuItems"
      @select="onMenuSelect"
      @close="menu = null"
    />

    <!-- 大图预览 -->
    <Teleport to="body">
      <div
        v-if="lightbox"
        class="fixed inset-0 z-[200] flex items-center justify-center bg-black/75 p-8 backdrop-blur-sm"
        @click="lightbox = null"
      >
        <div
          class="relative max-h-[85vh] max-w-[85vw] overflow-hidden rounded-2xl border border-line-strong bg-ui-900 shadow-float"
          @click.stop
        >
          <div class="flex items-center justify-between gap-4 px-4 py-2.5">
            <span class="truncate text-[12px] font-medium text-ui-100">
              {{ lightbox.nodeTitle || lightbox.filename }}
            </span>
            <button
              class="grid size-6 shrink-0 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              @click="lightbox = null"
            >
              <X :size="13" />
            </button>
          </div>
          <div
            v-if="lightbox.kind === 'html'"
            class="h-[75vh] w-[80vw]"
          >
            <HtmlFrame
              :src="lightbox.url"
              :title="lightbox.nodeTitle || lightbox.filename"
              :fill="true"
            />
          </div>
          <img
            v-else
            :src="lightbox.url"
            :alt="lightbox.filename"
            class="block max-h-[75vh] max-w-[80vw] object-contain"
          />
        </div>
      </div>
    </Teleport>
  </div>
</template>
