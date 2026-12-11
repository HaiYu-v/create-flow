<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'

const props = withDefaults(
  defineProps<{
    modelValue: string
    placeholder?: string
    readonly?: boolean
    rows?: number
    preserveLineBreaks?: boolean
    minHeightClass?: string
  }>(),
  {
    placeholder: '双击编辑…',
    readonly: false,
    rows: 3,
    preserveLineBreaks: false,
    minHeightClass: 'min-h-[60px]',
  },
)

const emit = defineEmits<{
  (e: 'save', value: string): void
}>()

const editing = ref(false)
const draft = ref('')
const textareaRef = ref<HTMLTextAreaElement | null>(null)

const previewSource = computed(() => {
  const raw = props.modelValue ?? ''
  if (!raw.trim()) return ''
  if (!props.preserveLineBreaks) return raw
  // 保留单行换行（用于字幕每行一条），同时保留标准 Markdown 语法渲染
  return raw.replace(/\r\n/g, '\n').replace(/\n/g, '  \n')
})

function startEdit(ev?: MouseEvent) {
  if (props.readonly) return
  const raw = props.modelValue ?? ''
  const offset = raw.trim() ? resolveDblClickOffset(ev, raw) : 0
  draft.value = raw
  editing.value = true
  void nextTick(() => {
    focusTextareaAtOffset(textareaRef.value, offset)
  })
}

function commitEdit() {
  if (!editing.value) return
  editing.value = false
  if (draft.value !== (props.modelValue ?? '')) {
    emit('save', draft.value)
  }
}
</script>

<template>
  <!-- 编辑态：多行输入框，失焦或 Ctrl+Enter / Esc 保存并切回 MD 预览 -->
  <textarea
    v-if="editing"
    ref="textareaRef"
    v-model="draft"
    :rows="rows"
    class="field nodrag nopan h-full w-full min-w-0 flex-1 resize-none px-1.5 py-1 text-[10.5px] leading-relaxed text-ui-100"
    :class="minHeightClass"
    :placeholder="placeholder"
    spellcheck="false"
    @mousedown.stop
    @wheel.stop
    @blur="commitEdit"
    @keydown.esc.prevent="commitEdit"
    @keydown.ctrl.enter.prevent="commitEdit"
    @keydown.meta.enter.prevent="commitEdit"
  />
  <!-- 预览态：Markdown 渲染，双击进入编辑 -->
  <div
    v-else
    class="nodrag nopan h-full w-full min-w-0 flex-1 select-text overflow-y-auto rounded bg-ui-950/55 px-1.5 py-1 text-[10.5px] leading-relaxed text-ui-100 transition hover:bg-ui-950/80"
    :class="[minHeightClass, readonly ? 'cursor-default opacity-70' : 'cursor-text']"
    :title="readonly ? '已锁定（只读预览）' : '双击编辑文本'"
    @mousedown.stop
    @dblclick.stop="startEdit"
  >
    <MarkdownRenderer v-if="previewSource" :source="previewSource" />
    <span v-else class="text-[10px] text-ui-600">{{ placeholder }}</span>
  </div>
</template>
