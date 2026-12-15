<script setup lang="ts">
import { computed, ref } from 'vue'
import { ImagePlus, Plus, Upload, X } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { parseMultiInputItems, type MultiInputItem } from '@/utils/multiInputHelper'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const file = computed(() => String(props.data.widgets.file ?? ''))
const items = computed<MultiInputItem[]>(() => parseMultiInputItems(props.data.widgets.items))
const isMulti = computed(() => items.value.length >= 2)

function resolveImgSrc(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  return s.startsWith('/api/') ? `${settings.normalizedUrl}${s}` : s
}

const fileInputRef = ref<HTMLInputElement | null>(null)
const pickingIdx = ref<number | null>(null)

function saveItems(next: MultiInputItem[]) {
  if (next.length <= 1) {
    const only = next[0]
    graph.updateWidget(props.id, 'items', '')
    graph.updateWidget(props.id, 'file', only?.value ?? '')
    return
  }
  graph.updateWidget(props.id, 'items', JSON.stringify(next))
  const firstImg = next.find((it) => it.value.trim())?.value ?? ''
  graph.updateWidget(props.id, 'file', firstImg)
}

function addItem() {
  if (!isMulti.value) {
    const baseTitle = props.data.title.trim() || '图片'
    saveItems([
      { id: `img-${Date.now()}-1`, key: `${baseTitle}1`, value: file.value },
      { id: `img-${Date.now()}-2`, key: `${baseTitle}2`, value: '' },
    ])
    return
  }
  const idx = items.value.length + 1
  saveItems([
    ...items.value,
    { id: `img-${Date.now()}-${idx}`, key: `图片${idx}`, value: '' },
  ])
}

function patchItem(idx: number, patch: Partial<MultiInputItem>) {
  saveItems(items.value.map((it, i) => (i === idx ? { ...it, ...patch } : it)))
}

function removeItem(idx: number) {
  saveItems(items.value.filter((_, i) => i !== idx))
}

function triggerPick(idx: number | null) {
  pickingIdx.value = idx
  fileInputRef.value?.click()
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const picked = input.files?.[0]
  input.value = ''
  if (!picked) return
  const targetIdx = pickingIdx.value
  const reader = new FileReader()
  reader.onload = () => {
    const dataUrl = String(reader.result ?? '')
    if (targetIdx === null) {
      graph.updateWidget(props.id, 'file', dataUrl)
    } else {
      patchItem(targetIdx, { value: dataUrl })
    }
  }
  reader.readAsDataURL(picked)
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <input
        ref="fileInputRef"
        type="file"
        accept="image/*"
        class="hidden"
        @change="onFileChange"
      />

      <!-- 单图片模式（默认，组件名即为 key） -->
      <div v-if="!isMulti" class="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          v-if="file"
          class="group/img relative min-h-[60px] flex-1 overflow-hidden rounded-lg border border-line bg-ui-950"
          :class="!data.height && 'aspect-square'"
        >
          <img :src="resolveImgSrc(file)" alt="输入图片" class="block size-full object-cover" />
          <div class="absolute right-1.5 top-1.5 flex items-center gap-1 opacity-0 transition group-hover/img:opacity-100">
            <button
              type="button"
              class="nodrag nopan grid size-5 place-items-center rounded bg-black/70 text-white/90 hover:bg-black"
              title="更换图片"
              @mousedown.stop
              @click.stop="triggerPick(null)"
            >
              <Upload :size="10" />
            </button>
            <button
              type="button"
              class="nodrag nopan grid size-5 place-items-center rounded bg-black/70 text-white/90 hover:bg-danger"
              title="清空图片"
              @mousedown.stop
              @click.stop="graph.updateWidget(id, 'file', '')"
            >
              <X :size="10" />
            </button>
          </div>
        </div>
        <button
          v-else
          type="button"
          class="nodrag nopan grid min-h-[60px] w-full flex-1 cursor-pointer place-items-center rounded-lg border border-dashed border-line-strong bg-[var(--overlay-faint)] transition hover:border-accent/60"
          :class="!data.height && 'aspect-[4/3]'"
          @mousedown.stop
          @click.stop="triggerPick(null)"
        >
          <div class="flex flex-col items-center gap-1.5 text-ui-500">
            <ImagePlus :size="17" :stroke-width="1.7" />
            <span class="text-[10px]">点击选择图片</span>
          </div>
        </button>

        <div class="mt-1 flex shrink-0 items-center justify-between text-[9px] text-ui-500">
          <span>{{ file ? '已选 1 张' : '未选择' }}</span>
          <button
            type="button"
            class="nodrag nopan inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
            title="切换为多图片输入（可为每张图单独设置 Key）"
            @mousedown.stop
            @click.stop="addItem"
          >
            <Plus :size="9.5" />
            <span>添加图片</span>
          </button>
        </div>
      </div>

      <!-- 多图片模式（每张独立 Key） -->
      <div v-else class="mt-2 flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden">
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
                :placeholder="`图片${idx + 1}`"
                spellcheck="false"
                @mousedown.stop
                @input="patchItem(idx, { key: ($event.target as HTMLInputElement).value })"
              />
              <button
                type="button"
                class="nodrag nopan grid size-4 shrink-0 place-items-center rounded text-ui-400 transition hover:text-accent-hi"
                title="选择/更换图片"
                @mousedown.stop
                @click.stop="triggerPick(idx)"
              >
                <Upload :size="9.5" />
              </button>
              <button
                type="button"
                class="nodrag nopan grid size-4 shrink-0 place-items-center rounded text-ui-500 transition hover:text-danger"
                title="删除此图"
                @mousedown.stop
                @click.stop="removeItem(idx)"
              >
                <X :size="10" />
              </button>
            </div>

            <div
              v-if="item.value"
              class="overflow-hidden rounded border border-line bg-ui-950"
            >
              <img
                :src="resolveImgSrc(item.value)"
                :alt="item.key || `图片${idx + 1}`"
                class="block max-h-[88px] w-full cursor-pointer object-cover"
                @mousedown.stop
                @click.stop="triggerPick(idx)"
              />
            </div>
            <button
              v-else
              type="button"
              class="nodrag nopan flex h-[48px] w-full cursor-pointer items-center justify-center gap-1 rounded border border-dashed border-line-strong bg-[var(--overlay-faint)] text-[9.5px] text-ui-500 transition hover:border-accent/60 hover:text-ui-300"
              @mousedown.stop
              @click.stop="triggerPick(idx)"
            >
              <ImagePlus :size="12" />
              <span>选择图片</span>
            </button>
          </div>
        </div>

        <div class="flex shrink-0 items-center justify-between text-[9px] text-ui-500">
          <span>共 {{ items.length }} 张（各自 Key 可用 &#123;&#123;key&#125;&#125; 引用）</span>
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
