<script setup lang="ts">
import { computed } from 'vue'
import { Plus, X } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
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

function onSingleInput(event: Event) {
  graph.updateWidget(props.id, 'text', (event.target as HTMLTextAreaElement).value)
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
  saveItems(items.value.filter((_, i) => i !== idx))
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <!-- 单文本模式（默认，组件名即为 key） -->
      <div v-if="!isMulti" class="mt-1.5 flex min-h-0 flex-1 flex-col overflow-hidden">
        <textarea
          class="nodrag nopan min-h-[36px] w-full flex-1 resize-none rounded-lg border border-line bg-ui-950/60 px-2 py-1.5 text-[11px] leading-[1.6] text-ui-200 placeholder:text-ui-600 focus:border-accent/50 focus:outline-none"
          :rows="data.height ? undefined : 3"
          spellcheck="false"
          placeholder="写点什么…"
          :value="text"
          @mousedown.stop
          @wheel.stop
          @input="onSingleInput"
        />
        <div class="mt-1 flex shrink-0 items-center justify-between text-[9px] text-ui-500">
          <span>{{ text.length }} 字符</span>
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
            class="rounded-lg border border-line bg-ui-950/55 p-1.5"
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
                class="nodrag nopan grid size-4 shrink-0 place-items-center rounded text-ui-500 transition hover:text-danger"
                title="删除此项"
                @mousedown.stop
                @click.stop="removeItem(idx)"
              >
                <X :size="10" />
              </button>
            </div>
            <textarea
              :value="item.value"
              rows="2"
              spellcheck="false"
              placeholder="输入文本内容…"
              class="nodrag nopan field-compact min-h-[38px] w-full resize-none rounded border border-line/80 bg-ui-950/80 px-1.5 py-1 text-[10.5px] leading-[1.45] text-ui-200 placeholder:text-ui-600 focus:border-accent/50 focus:outline-none"
              @mousedown.stop
              @input="patchItem(idx, { value: ($event.target as HTMLTextAreaElement).value })"
            />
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
