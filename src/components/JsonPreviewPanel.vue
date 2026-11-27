<script setup lang="ts">
import { computed, ref } from 'vue'
import { Braces, Check, Code2, Copy, ExternalLink, LayoutList, X } from '@lucide/vue'
import JsonTreeNode from '@/components/JsonTreeNode.vue'
import JsonVisualPreview from '@/components/JsonVisualPreview.vue'

const props = withDefaults(
  defineProps<{
    text: string
    visualConfig?: string
    fillHeight?: boolean
    defaultHeightClass?: string
    emptyText?: string
  }>(),
  {
    visualConfig: '',
    fillHeight: false,
    defaultHeightClass: 'h-[260px]',
    emptyText: '等待上游 JSON 数据输入…',
  },
)

const emit = defineEmits<{
  'update:visualConfig': [value: string]
}>()

const parsedJson = computed<{ ok: true; value: unknown } | { ok: false }>(() => {
  const raw = props.text.trim()
  if (!raw || (raw[0] !== '{' && raw[0] !== '[')) return { ok: false }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown }
  } catch {
    return { ok: false }
  }
})

const viewMode = ref<'visual' | 'tree' | 'raw'>('visual')
const expandSignal = ref<{ mode: 'expand' | 'collapse'; seq: number }>({
  mode: 'expand',
  seq: 0,
})
const copied = ref(false)
const lightboxUrl = ref<string | null>(null)
let copyTimer: ReturnType<typeof setTimeout> | null = null

function triggerExpandAll(mode: 'expand' | 'collapse') {
  expandSignal.value = { mode, seq: expandSignal.value.seq + 1 }
}

function openLightbox(url: string) {
  lightboxUrl.value = url
}

function closeLightbox() {
  lightboxUrl.value = null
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
    <div class="flex shrink-0 items-center justify-between gap-1 border-b border-line bg-ui-900/70 px-2 py-1">
      <div class="flex items-center gap-1">
        <span
          class="mono rounded px-1 py-[1px] text-[8.5px] font-medium"
          :class="
            parsedJson.ok
              ? 'bg-emerald-500/15 text-emerald-400'
              : 'bg-[var(--overlay-soft)] text-ui-400'
          "
        >
          {{ parsedJson.ok ? 'JSON' : 'TEXT' }}
        </span>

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
          class="grid size-4 place-items-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          :title="copied ? '已复制' : '复制内容'"
          @click.stop="copyText"
        >
          <Check v-if="copied" :size="9.5" class="text-emerald-400" />
          <Copy v-else :size="9.5" />
        </button>
      </div>
    </div>

    <!-- 空状态 -->
    <div v-if="!text.trim()" class="grid min-h-0 flex-1 place-items-center px-3 text-center text-[10px] text-ui-500">
      {{ emptyText }}
    </div>

    <!-- 表格可视化视图 -->
    <JsonVisualPreview
      v-else-if="parsedJson.ok && viewMode === 'visual'"
      :data="parsedJson.value"
      :config-json="visualConfig"
      class="min-h-0 flex-1"
      @update:config-json="emit('update:visualConfig', $event)"
      @preview-image="openLightbox"
    />

    <!-- JSON 树形 / 源码视图 -->
    <div v-else class="min-h-0 flex-1 select-text overflow-auto px-2 py-1.5">
      <JsonTreeNode
        v-if="parsedJson.ok && viewMode === 'tree'"
        :value="parsedJson.value"
        :expand-signal="expandSignal"
        @preview-image="openLightbox"
      />
      <pre
        v-else
        class="mono m-0 whitespace-pre-wrap break-all text-[9.5px] leading-relaxed text-ui-300"
      >{{ text }}</pre>
    </div>
  </div>

  <!-- 图片大图灯箱预览 -->
  <Teleport to="body">
    <div
      v-if="lightboxUrl"
      class="fixed inset-0 z-[10000] flex flex-col items-center justify-center bg-black/82 p-6 backdrop-blur-sm"
      @mousedown.stop
      @click.self="closeLightbox"
    >
      <div class="mb-3 flex items-center gap-2">
        <a
          :href="lightboxUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="btn h-7 px-2.5 text-[11px]"
          @click.stop
        >
          <ExternalLink :size="12" />
          原图链接
        </a>
        <button
          type="button"
          class="btn h-7 px-2.5 text-[11px]"
          @click.stop="closeLightbox"
        >
          <X :size="12" />
          关闭
        </button>
      </div>
      <img
        :src="lightboxUrl"
        referrerpolicy="no-referrer"
        alt="大图预览"
        class="max-h-[82vh] max-w-[88vw] rounded-xl border border-line-strong bg-ui-950 object-contain shadow-float"
      />
    </div>
  </Teleport>
</template>
