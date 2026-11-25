<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronRight, ExternalLink, FileText, Image as ImageIcon } from '@lucide/vue'
import {
  isHttpUrl,
  isImageUrl,
  looksLikeMarkdown,
} from '@/utils/jsonPreviewHelper'
import { renderMarkdown } from '@/utils/markdown'

defineOptions({ name: 'JsonTreeNode' })

const props = withDefaults(
  defineProps<{
    name?: string | number
    value: unknown
    depth?: number
    isLast?: boolean
    expandSignal?: { mode: 'expand' | 'collapse'; seq: number }
  }>(),
  {
    depth: 0,
    isLast: true,
  },
)

const emit = defineEmits<{
  (e: 'preview-image', url: string): void
}>()

const isArray = computed(() => Array.isArray(props.value))
const isObject = computed(
  () => props.value !== null && typeof props.value === 'object' && !Array.isArray(props.value),
)
const isExpandable = computed(() => isArray.value || isObject.value)

const entries = computed<Array<[string | number, unknown]>>(() => {
  if (isArray.value) {
    return (props.value as unknown[]).map((v, i) => [i, v])
  }
  if (isObject.value) {
    return Object.entries(props.value as Record<string, unknown>)
  }
  return []
})

const isEmpty = computed(() => entries.value.length === 0)
const open = ref(props.depth < 2)
const showInlinePreview = ref(false)

watch(
  () => props.expandSignal?.seq,
  () => {
    if (!props.expandSignal || !isExpandable.value || isEmpty.value) return
    if (props.expandSignal.mode === 'expand') {
      open.value = true
    } else {
      open.value = props.depth === 0
    }
  },
)

const openBracket = computed(() => (isArray.value ? '[' : '{'))
const closeBracket = computed(() => (isArray.value ? ']' : '}'))
const comma = computed(() => (props.isLast ? '' : ','))

const keyHint = computed(() => (typeof props.name === 'string' ? props.name : undefined))
const strValue = computed(() => (typeof props.value === 'string' ? props.value : ''))
const isImg = computed(() => typeof props.value === 'string' && isImageUrl(props.value, keyHint.value))
const isLink = computed(() => !isImg.value && typeof props.value === 'string' && isHttpUrl(props.value))
const isMd = computed(
  () =>
    !isImg.value &&
    !isLink.value &&
    typeof props.value === 'string' &&
    looksLikeMarkdown(props.value, keyHint.value),
)
const mdHtml = computed(() => (showInlinePreview.value && isMd.value ? renderMarkdown(strValue.value) : ''))

const primitiveClass = computed(() => {
  if (props.value === null) return 'text-ui-500 italic'
  if (typeof props.value === 'string') return 'text-emerald-400 break-all'
  if (typeof props.value === 'number') return 'text-amber-300'
  if (typeof props.value === 'boolean') return 'text-violet-400'
  return 'text-ui-300'
})

const primitiveText = computed(() => {
  if (props.value === null) return 'null'
  if (typeof props.value === 'string') return JSON.stringify(props.value)
  return String(props.value)
})
</script>

<template>
  <div class="mono text-[10px] leading-[1.55]">
    <!-- Primitive or empty container -->
    <div v-if="!isExpandable || isEmpty">
      <div class="group/val flex items-start pl-[14px]">
        <span v-if="name !== undefined" class="mr-1 shrink-0 text-sky-300/95">
          <template v-if="typeof name === 'string'">"{{ name }}"</template>
          <template v-else class="text-ui-500">{{ name }}</template><span class="text-ui-500">:</span>
        </span>
        <span v-if="isExpandable" class="text-ui-400">{{ openBracket }}{{ closeBracket }}{{ comma }}</span>
        <span v-else class="min-w-0 flex-1" :class="primitiveClass">
          <span>{{ primitiveText }}</span><span v-if="comma" class="text-ui-500">{{ comma }}</span>
          <button
            v-if="isImg"
            type="button"
            class="ml-1 inline-flex items-center gap-0.5 rounded border border-line bg-ui-850/90 px-1 py-[1px] align-middle font-sans text-[8.5px] text-sky-300 transition hover:border-accent/60 hover:text-accent-hi"
            :title="showInlinePreview ? '收起图片预览' : '预览图片'"
            @click.stop="showInlinePreview = !showInlinePreview"
          >
            <ImageIcon :size="8.5" />
            <span>{{ showInlinePreview ? '收起' : '预览' }}</span>
          </button>
          <button
            v-else-if="isMd"
            type="button"
            class="ml-1 inline-flex items-center gap-0.5 rounded border border-line bg-ui-850/90 px-1 py-[1px] align-middle font-sans text-[8.5px] text-violet-300 transition hover:border-accent/60 hover:text-accent-hi"
            :title="showInlinePreview ? '收起 Markdown 渲染' : 'Markdown 渲染预览'"
            @click.stop="showInlinePreview = !showInlinePreview"
          >
            <FileText :size="8.5" />
            <span>{{ showInlinePreview ? '收起' : 'MD' }}</span>
          </button>
          <a
            v-else-if="isLink"
            :href="strValue.trim()"
            target="_blank"
            rel="noopener noreferrer"
            class="ml-1 inline-flex items-center align-middle text-ui-500 transition hover:text-accent-hi"
            title="在浏览器中打开链接"
            @click.stop
          >
            <ExternalLink :size="9" />
          </a>
        </span>
      </div>

      <!-- Inline image preview -->
      <div v-if="showInlinePreview && isImg" class="my-1 ml-[24px]">
        <img
          :src="strValue.trim()"
          referrerpolicy="no-referrer"
          alt="图片预览"
          class="max-h-[120px] max-w-full cursor-zoom-in rounded-md border border-line bg-ui-900 object-contain transition hover:border-accent/60"
          @click.stop="emit('preview-image', strValue.trim())"
        />
      </div>

      <!-- Inline Markdown preview -->
      <div
        v-else-if="showInlinePreview && isMd"
        class="json-md my-1 ml-[24px] rounded-md border border-line bg-ui-900/80 px-2 py-1.5 font-sans text-[10.5px] leading-relaxed text-ui-200"
        v-html="mdHtml"
      />
    </div>

    <!-- Expandable non-empty object / array -->
    <div v-else>
      <div
        class="group/jn -mx-1 flex cursor-pointer select-none items-center rounded px-1 hover:bg-[var(--overlay-hover)]"
        @click.stop="open = !open"
      >
        <span class="mr-0.5 grid size-3 shrink-0 place-items-center text-ui-500 group-hover/jn:text-ui-200">
          <ChevronRight
            :size="10"
            class="transition-transform duration-150"
            :class="open ? 'rotate-90' : ''"
          />
        </span>
        <span v-if="name !== undefined" class="mr-1 shrink-0 text-sky-300/95">
          <template v-if="typeof name === 'string'">"{{ name }}"</template>
          <template v-else class="text-ui-500">{{ name }}</template><span class="text-ui-500">:</span>
        </span>
        <span class="text-ui-400">{{ openBracket }}</span>
        <template v-if="!open">
          <span class="mx-1 rounded bg-ui-850 px-1 text-[9px] text-ui-400">
            {{ entries.length }} {{ isArray ? 'items' : 'keys' }}
          </span>
          <span class="text-ui-400">{{ closeBracket }}{{ comma }}</span>
        </template>
      </div>

      <div v-if="open" class="ml-[5px] border-l border-line pl-2.5">
        <JsonTreeNode
          v-for="([k, v], idx) in entries"
          :key="k"
          :name="isArray ? undefined : k"
          :value="v"
          :depth="depth + 1"
          :is-last="idx === entries.length - 1"
          :expand-signal="expandSignal"
          @preview-image="emit('preview-image', $event)"
        />
      </div>
      <div v-if="open" class="pl-[14px] text-ui-400">
        {{ closeBracket }}{{ comma }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.json-md :deep(h1),
.json-md :deep(h2),
.json-md :deep(h3),
.json-md :deep(h4) {
  margin: 4px 0 2px;
  font-weight: 600;
  color: var(--color-ui-100);
}
.json-md :deep(h1) { font-size: 13px; }
.json-md :deep(h2) { font-size: 12px; }
.json-md :deep(h3),
.json-md :deep(h4) { font-size: 11px; }
.json-md :deep(p) { margin: 2px 0; }
.json-md :deep(ul),
.json-md :deep(ol) {
  margin: 2px 0;
  padding-left: 16px;
}
.json-md :deep(ul) { list-style: disc; }
.json-md :deep(ol) { list-style: decimal; }
.json-md :deep(code) {
  font-family: var(--font-mono);
  font-size: 9.5px;
  background: var(--overlay-soft);
  padding: 0 3px;
  border-radius: 3px;
}
.json-md :deep(pre) {
  margin: 4px 0;
  padding: 6px;
  border-radius: 6px;
  background: var(--color-ui-950);
  overflow-x: auto;
}
.json-md :deep(blockquote) {
  margin: 3px 0;
  padding-left: 8px;
  border-left: 2px solid var(--color-line-strong);
  color: var(--color-ui-400);
}
.json-md :deep(a) {
  color: var(--color-accent-hi);
  text-decoration: underline;
}
</style>
