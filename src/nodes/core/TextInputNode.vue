<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { Plus, X } from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'
import { parseMultiInputItems, type MultiInputItem } from '@/utils/multiInputHelper'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const text = computed(() => String(props.data.widgets.text ?? ''))
const items = computed<MultiInputItem[]>(() => parseMultiInputItems(props.data.widgets.items))
const isMulti = computed(() => items.value.length >= 2)

// 单文本模式：Markdown 预览，双击当前鼠标所在行编辑，失焦保存
const editingSingle = ref(false)
const singleDraft = ref('')
const singleEditorRef = ref<HTMLTextAreaElement | null>(null)

function startEditSingle(ev?: MouseEvent) {
  const raw = text.value
  const offset = raw.trim() ? resolveDblClickOffset(ev, raw) : 0
  singleDraft.value = raw
  editingSingle.value = true
  void nextTick(() => focusTextareaAtOffset(singleEditorRef.value, offset))
}

function saveSingle() {
  if (!editingSingle.value) return
  editingSingle.value = false
  if (singleDraft.value !== text.value) {
    graph.updateWidget(props.id, 'text', singleDraft.value)
  }
}

function cancelSingle() {
  if (!editingSingle.value) return
  editingSingle.value = false
}

function onSingleKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    saveSingle()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    cancelSingle()
  }
}

// 多文本模式：每项支持 Markdown 预览，双击当前鼠标所在行编辑，失焦保存
const editingItemId = ref<string | null>(null)
const itemDraft = ref('')
const itemEditorRefs = new Map<string, HTMLTextAreaElement>()

function setItemEditorRef(itemId: string, el: unknown) {
  if (el instanceof HTMLTextAreaElement) itemEditorRefs.set(itemId, el)
  else itemEditorRefs.delete(itemId)
}

function startEditItem(item: MultiInputItem, ev?: MouseEvent) {
  if (editingItemId.value && editingItemId.value !== item.id) {
    saveItem(editingItemId.value)
  }
  const raw = item.value ?? ''
  const offset = raw.trim() ? resolveDblClickOffset(ev, raw) : 0
  itemDraft.value = raw
  editingItemId.value = item.id
  void nextTick(() => focusTextareaAtOffset(itemEditorRefs.get(item.id), offset))
}

function saveItem(itemId: string) {
  if (editingItemId.value !== itemId) return
  editingItemId.value = null
  const idx = items.value.findIndex((it) => it.id === itemId)
  if (idx < 0) return
  if (itemDraft.value !== (items.value[idx]?.value ?? '')) {
    patchItem(idx, { value: itemDraft.value })
  }
}

function cancelItem(itemId: string) {
  if (editingItemId.value !== itemId) return
  editingItemId.value = null
}

function onItemKeydown(e: KeyboardEvent, itemId: string) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    saveItem(itemId)
  } else if (e.key === 'Escape') {
    e.preventDefault()
    cancelItem(itemId)
  }
}

function saveItems(next: MultiInputItem[]) {
  if (next.length <= 1) {
    const only = next[0]
    graph.updateWidget(props.id, 'items', '')
    graph.updateWidget(props.id, 'text', only?.value ?? '')
    return
  }
  graph.updateWidget(props.id, 'items', JSON.stringify(next))
  graph.updateWidget(props.id, 'text', next[0]?.value ?? '')
}

function addItem() {
  if (editingSingle.value) saveSingle()
  if (editingItemId.value) saveItem(editingItemId.value)
  if (!isMulti.value) {
    const baseTitle = props.data.title.trim() || '文本'
    saveItems([
      { id: `t-${Date.now()}-1`, key: `${baseTitle}1`, value: text.value },
      { id: `t-${Date.now()}-2`, key: `${baseTitle}2`, value: '' },
    ])
    return
  }
  const idx = items.value.length + 1
  saveItems([
    ...items.value,
    { id: `t-${Date.now()}-${idx}`, key: `文本${idx}`, value: '' },
  ])
}

function patchItem(idx: number, patch: Partial<MultiInputItem>) {
  saveItems(items.value.map((it, i) => (i === idx ? { ...it, ...patch } : it)))
}

function removeItem(idx: number) {
  const target = items.value[idx]
  if (target && editingItemId.value === target.id) {
    editingItemId.value = null
  }
  saveItems(items.value.filter((_, i) => i !== idx))
}

onBeforeUnmount(() => {
  if (editingSingle.value) saveSingle()
  if (editingItemId.value) saveItem(editingItemId.value)
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <!-- 单文本模式（默认，组件名即为 key） -->
      <div v-if="!isMulti" class="mt-1.5 flex min-h-0 flex-1 flex-col overflow-hidden">
        <!-- 编辑态：失焦保存 -->
        <textarea
          v-if="editingSingle"
          ref="singleEditorRef"
          v-model="singleDraft"
          class="nodrag nopan min-h-[64px] w-full flex-1 resize-none rounded-lg border border-accent/50 bg-ui-950/75 px-2 py-1.5 text-[11px] leading-[1.6] text-ui-200 placeholder:text-ui-600 focus:outline-none"
          :rows="data.height ? undefined : 4"
          spellcheck="false"
          placeholder="写点什么…"
          @mousedown.stop
          @wheel.stop
          @blur="saveSingle"
          @keydown="onSingleKeydown"
        />
        <!-- 预览态：Markdown 渲染，双击当前鼠标所在行进入编辑 -->
        <div
          v-else
          class="nodrag nopan min-h-[64px] w-full flex-1 cursor-text select-text overflow-y-auto rounded-lg bg-ui-950/60 px-2.5 py-1.5 text-[11px] leading-[1.6] transition-colors hover:bg-ui-950/90"
          :class="text.trim() ? 'text-ui-200' : 'text-ui-500'"
          title="双击编辑文本"
          @mousedown.stop
          @wheel.stop
          @dblclick.stop="startEditSingle"
        >
          <MarkdownRenderer v-if="text.trim()" :source="text" />
          <span v-else>双击输入文本…</span>
        </div>
        <div class="mt-1 flex shrink-0 items-center justify-between text-[9px] text-ui-500">
          <span>{{ (editingSingle ? singleDraft : text).length }} 字符</span>
          <button
            type="button"
            class="nodrag nopan inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
            title="切换为多文本输入（可为每项单独设置 Key）"
            @mousedown.stop
            @click.stop="addItem"
          >
            <Plus :size="9.5" />
            <span>添加项</span>
          </button>
        </div>
      </div>

      <!-- 多文本模式（每项独立 Key） -->
      <div v-else class="mt-1.5 flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden">
        <div
          class="nodrag nopan flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5"
          :class="!data.height && 'max-h-[260px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div
            v-for="(item, idx) in items"
            :key="item.id"
            class="rounded-lg bg-ui-950/55 p-1.5"
          >
            <div class="mb-1 flex items-center gap-1">
              <span class="mono shrink-0 text-[8.5px] text-ui-500">Key</span>
              <input
                :value="item.key"
                class="nodrag nopan field mono h-[20px] min-w-0 flex-1 px-1.5 text-[9.5px] text-accent-hi"
                :placeholder="`文本${idx + 1}`"
                spellcheck="false"
                @mousedown.stop
                @input="patchItem(idx, { key: ($event.target as HTMLInputElement).value })"
              />
              <button
                type="button"
                class="nodrag nopan flex size-4 shrink-0 items-center justify-center rounded text-ui-500 transition hover:text-danger"
                title="删除此项"
                @mousedown.stop
                @click.stop="removeItem(idx)"
              >
                <X :size="10" />
              </button>
            </div>
            <!-- 多文本项编辑态 -->
            <textarea
              v-if="editingItemId === item.id"
              :ref="(el: unknown) => setItemEditorRef(item.id, el)"
              v-model="itemDraft"
              rows="3"
              spellcheck="false"
              placeholder="输入文本内容…"
              class="nodrag nopan field-compact min-h-[48px] w-full resize-none rounded-md border border-accent/50 bg-ui-950/85 px-1.5 py-1 text-[10.5px] leading-[1.5] text-ui-200 placeholder:text-ui-600 focus:outline-none"
              @mousedown.stop
              @wheel.stop
              @blur="saveItem(item.id)"
              @keydown="onItemKeydown($event, item.id)"
            />
            <!-- 多文本项 Markdown 预览态 -->
            <div
              v-else
              class="nodrag nopan min-h-[42px] max-h-[160px] w-full cursor-text select-text overflow-y-auto rounded-md bg-ui-950/80 px-2 py-1 text-[10.5px] leading-[1.5] transition-colors hover:bg-ui-950"
              :class="item.value.trim() ? 'text-ui-200' : 'text-ui-500'"
              title="双击编辑文本"
              @mousedown.stop
              @wheel.stop
              @dblclick.stop="startEditItem(item, $event)"
            >
              <MarkdownRenderer v-if="item.value.trim()" :source="item.value" />
              <span v-else>双击输入文本内容…</span>
            </div>
          </div>
        </div>

        <div class="flex shrink-0 items-center justify-between text-[9px] text-ui-500">
          <span>共 {{ items.length }} 项（各自 Key 可用 &#123;&#123;key&#125;&#125; 引用）</span>
          <button
            type="button"
            class="nodrag nopan inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
            @mousedown.stop
            @click.stop="addItem"
          >
            <Plus :size="9.5" />
            <span>添加</span>
          </button>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
