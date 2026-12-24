<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Braces, Check, Code2, Copy, Eraser, ExternalLink, LayoutList } from '@lucide/vue'
import JsonTreeNode from '@/components/JsonTreeNode.vue'
import JsonVisualPreview from '@/components/JsonVisualPreview.vue'
import { useMediaStore } from '@/stores/useMediaStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { extractEmbeddedJson } from '@/utils/extractJson'
import { collectUnknownMediaIds, type MediaMetaKind } from '@/utils/jsonPreviewHelper'

const resolvedMediaKindCache = new Map<string, MediaMetaKind>()

const props = withDefaults(
  defineProps<{
    text: string
    visualConfig?: string
    locked?: boolean
    fillHeight?: boolean
    defaultHeightClass?: string
    emptyText?: string
    clearable?: boolean
    deletable?: boolean
  }>(),
  {
    visualConfig: '',
    locked: false,
    fillHeight: false,
    defaultHeightClass: 'h-[260px]',
    emptyText: '等待上游 JSON 数据输入…',
    clearable: false,
    deletable: false,
  },
)

const emit = defineEmits<{
  'update:visualConfig': [value: string]
  clear: []
  'delete-row': [payload: { sourcePath: string; origIndex: number }]
  'delete-field': [payload: { sourcePath: string; field: string }]
}>()

const settings = useSettingsStore()

const parsedJson = computed<{ ok: true; value: unknown } | { ok: false }>(() => {
  const extracted = extractEmbeddedJson(props.text)
  return extracted.ok ? { ok: true, value: extracted.value } : { ok: false }
})

// 针对无扩展名、无固定前缀的 artifact://tmp-* 等本地文件句柄，批量向后端查询真实类型
const mediaStore = useMediaStore()
const mediaKinds = ref<Record<string, MediaMetaKind>>({})
let metaReqSeq = 0

watch(
  () => [parsedJson.value, settings.normalizedUrl, settings.serverOnline] as const,
  async ([parsed, baseUrl]) => {
    const seq = ++metaReqSeq
    if (!parsed.ok) {
      if (Object.keys(mediaKinds.value).length > 0) mediaKinds.value = {}
      return
    }
    const ids = collectUnknownMediaIds(parsed.value)
    if (ids.length === 0) {
      if (Object.keys(mediaKinds.value).length > 0) mediaKinds.value = {}
      return
    }
    const root = baseUrl.replace(/\/+$/, '')
    const next: Record<string, MediaMetaKind> = {}
    const missing: string[] = []
    for (const id of ids) {
      const hit = resolvedMediaKindCache.get(`${root}|${id}`)
      if (hit) next[id] = hit
      else missing.push(id)
    }
    if (Object.keys(next).length > 0) {
      mediaKinds.value = next
    }
    if (missing.length === 0) return
    try {
      const fetched = await mediaStore.metadata(root, missing)
      if (seq !== metaReqSeq) return
      const merged: Record<string, MediaMetaKind> = { ...next }
      for (const [id, meta] of Object.entries(fetched)) {
        if (!meta?.kind) continue
        resolvedMediaKindCache.set(`${root}|${id}`, meta.kind)
        merged[id] = meta.kind
      }
      mediaKinds.value = merged
    } catch {
      /* 后端暂不可用时保持现有回退判断，恢复在线后会自动重试 */
    }
  },
  { immediate: true },
)

const viewMode = ref<'visual' | 'tree' | 'raw'>('visual')
const expandSignal = ref<{ mode: 'expand' | 'collapse'; seq: number }>({
  mode: 'expand',
  seq: 0,
})
const copied = ref(false)
const lightboxMedia = ref<{ kind: 'image' | 'video' | 'audio' | 'html'; url: string; html?: string } | null>(null)
let copyTimer: ReturnType<typeof setTimeout> | null = null

function triggerExpandAll(mode: 'expand' | 'collapse') {
  expandSignal.value = { mode, seq: expandSignal.value.seq + 1 }
}

function openLightbox(url: string) {
  lightboxMedia.value = { kind: 'image', url }
}

function openMediaLightbox(payload: { kind: 'image' | 'video' | 'audio' | 'html'; url: string; html?: string }) {
  lightboxMedia.value = payload
}

function closeLightbox() {
  lightboxMedia.value = null
}

async function copyText() {
  if (!props.text) return
  try {
    await navigator.clipboard.writeText(props.text)
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 1400)
  } catch {
    /* ignore */
  }
}

defineExpose({
  parsedJson,
  setViewMode(mode: 'visual' | 'tree' | 'raw') {
    viewMode.value = mode
  },
})
</script>

<template>
  <div
    class="nodrag nopan flex flex-col overflow-hidden rounded-lg border border-line bg-ui-950/95"
    :class="fillHeight ? 'min-h-[120px] flex-1' : defaultHeightClass"
    @mousedown.stop
    @wheel.stop
  >
    <!-- 顶部视图切换与复制/清空栏（有数据时显示） -->
    <div
      v-if="text.trim()"
      class="flex shrink-0 items-center justify-between gap-1 border-b border-line bg-ui-900/70 px-2 py-1"
    >
      <div class="flex items-center gap-1">
        <div
          v-if="parsedJson.ok"
          class="flex items-center rounded bg-ui-950/90 p-[1.5px] text-[8.5px]"
        >
          <button
            type="button"
            class="inline-flex items-center gap-0.5 rounded px-1.5 py-[1px] transition"
            :class="
              viewMode === 'visual'
                ? 'bg-ui-750 font-medium text-ui-100'
                : 'text-ui-400 hover:text-ui-200'
            "
            title="表格可视化视图（支持图片、Markdown、视频、链接等预览）"
            @click.stop="viewMode = 'visual'"
          >
            <LayoutList :size="8.5" />
            <span>视图</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-0.5 rounded px-1.5 py-[1px] transition"
            :class="
              viewMode === 'tree'
                ? 'bg-ui-750 font-medium text-ui-100'
                : 'text-ui-400 hover:text-ui-200'
            "
            title="JSON 树形折叠视图"
            @click.stop="viewMode = 'tree'"
          >
            <Braces :size="8.5" />
            <span>树形</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-0.5 rounded px-1.5 py-[1px] transition"
            :class="
              viewMode === 'raw'
                ? 'bg-ui-750 font-medium text-ui-100'
                : 'text-ui-400 hover:text-ui-200'
            "
            title="原始文本"
            @click.stop="viewMode = 'raw'"
          >
            <Code2 :size="8.5" />
            <span>源码</span>
          </button>
        </div>
      </div>

      <div class="flex items-center gap-0.5 text-[9px] text-ui-400">
        <template v-if="parsedJson.ok && viewMode === 'tree'">
          <button
            type="button"
            class="rounded px-1 py-0.5 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            title="全部展开"
            @click.stop="triggerExpandAll('expand')"
          >
            展开
          </button>
          <button
            type="button"
            class="rounded px-1 py-0.5 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            title="全部折叠"
            @click.stop="triggerExpandAll('collapse')"
          >
            折叠
          </button>
        </template>
        <button
          v-if="text"
          type="button"
          class="flex size-4 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          :title="copied ? '已复制' : '复制内容'"
          @click.stop="copyText"
        >
          <Check v-if="copied" :size="9.5" class="text-emerald-400" />
          <Copy v-else :size="9.5" />
        </button>
        <button
          v-if="clearable && text"
          type="button"
          class="flex size-4 items-center justify-center rounded transition hover:bg-danger/15 hover:text-danger"
          title="清空数据"
          @click.stop="emit('clear')"
        >
          <Eraser :size="9.5" />
        </button>
      </div>
    </div>

    <!-- 表格可视化视图（数据为空时同样渲染，支持提前新增/修改/删除/锁定字段） -->
    <JsonVisualPreview
      v-if="viewMode === 'visual' && (parsedJson.ok || !text.trim())"
      :data="parsedJson.ok ? parsedJson.value : []"
      :config-json="visualConfig"
      :external-locked="locked"
      :deletable="deletable"
      :media-kinds="mediaKinds"
      class="min-h-0 flex-1"
      @update:config-json="emit('update:visualConfig', $event)"
      @delete-row="emit('delete-row', $event)"
      @delete-field="emit('delete-field', $event)"
      @preview-image="openLightbox"
      @preview-media="openMediaLightbox"
    />

    <!-- 空状态（树形 / 源码视图且无数据时） -->
    <div
      v-else-if="!text.trim()"
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-3 text-center text-[10px] text-ui-500"
    >
      <span>{{ emptyText }}</span>
    </div>

    <!-- JSON 树形 / 源码视图 -->
    <div v-else class="min-h-0 flex-1 select-text overflow-auto px-2 py-1.5">
      <JsonTreeNode
        v-if="parsedJson.ok && viewMode === 'tree'"
        :value="parsedJson.value"
        :expand-signal="expandSignal"
        :media-kinds="mediaKinds"
        @preview-image="openLightbox"
        @preview-media="openMediaLightbox"
      />
      <pre
        v-else
        class="mono m-0 whitespace-pre-wrap break-all text-[9.5px] leading-relaxed text-ui-300"
      >{{ text }}</pre>
    </div>
  </div>

  <!-- 媒体灯箱预览（图片 / 视频 / 音频） -->
  <a-modal
    :open="Boolean(lightboxMedia)"
    :footer="null"
    width="min(90vw, 1180px)"
    centered
    :body-style="{ padding: '12px' }"
    @cancel="closeLightbox"
  >
    <template #title>
      <div v-if="lightboxMedia" class="flex items-center gap-2">
        <span>
          {{
            lightboxMedia.kind === 'video'
              ? '视频预览'
              : lightboxMedia.kind === 'audio'
                ? '音频预览'
                : lightboxMedia.kind === 'html'
                  ? 'HTML 预览'
                  : '图片预览'
          }}
        </span>
        <a-button
          v-if="lightboxMedia.url"
          size="small"
          :href="lightboxMedia.url"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1"
        >
          <template #icon><ExternalLink :size="12" /></template>
          {{
            lightboxMedia.kind === 'video'
              ? '原视频链接'
              : lightboxMedia.kind === 'audio'
                ? '原音频链接'
                : lightboxMedia.kind === 'html'
                  ? '新窗口打开'
                  : '原图链接'
          }}
        </a-button>
      </div>
    </template>
    <div v-if="lightboxMedia" class="flex flex-col items-center justify-center">
      <img
        v-if="lightboxMedia.kind === 'image'"
        :src="lightboxMedia.url"
        referrerpolicy="no-referrer"
        alt="大图预览"
        class="max-h-[78vh] max-w-full rounded-xl bg-ui-950 object-contain"
      />
      <video
        v-else-if="lightboxMedia.kind === 'video'"
        :src="lightboxMedia.url"
        controls
        autoplay
        playsinline
        class="max-h-[78vh] max-w-full rounded-xl bg-black object-contain"
      />
      <iframe
        v-else-if="lightboxMedia.kind === 'html'"
        :src="lightboxMedia.html ? undefined : lightboxMedia.url"
        :srcdoc="lightboxMedia.html"
        sandbox="allow-scripts allow-same-origin"
        class="h-[78vh] w-full rounded-xl border-0 bg-white"
      />
      <div
        v-else
        class="flex w-[440px] max-w-full items-center justify-center rounded-xl bg-ui-900/95 p-5"
      >
        <audio
          :src="lightboxMedia.url"
          controls
          autoplay
          class="w-full"
        />
      </div>
    </div>
  </a-modal>
</template>
