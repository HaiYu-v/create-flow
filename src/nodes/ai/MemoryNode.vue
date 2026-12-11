<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Sortable from 'sortablejs'
import { ArrowDown, ArrowUp, GripVertical, Lock, Plus, Trash2, Unlock } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'
import { renderMarkdown } from '@/utils/markdown'
import { lockSortableFallbackAxis } from '@/utils/sortableAxisLock'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'
import type { GraphNodeData } from '@/types/graph'

export interface MemoryItem {
  id: string
  content: string
  locked: boolean
  updatedAt?: number
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const nodeLocked = computed(() => props.data.locked === true)

const writePrompt = computed({
  get: () => String(props.data.widgets.writePrompt ?? ''),
  set: (v: string) => {
    if (nodeLocked.value) return
    graph.updateWidget(props.id, 'writePrompt', v)
  },
})

const maxItems = computed({
  get: () => {
    const n = Number(props.data.widgets.maxItems)
    return Number.isFinite(n) && n >= 0 ? Math.min(500, Math.round(n)) : 20
  },
  set: (v: number) => {
    if (nodeLocked.value) return
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(500, Math.round(n))) : 20
    graph.updateWidget(props.id, 'maxItems', clamped)
  },
})

const maxChars = computed({
  get: () => {
    const n = Number(props.data.widgets.maxChars)
    return Number.isFinite(n) && n >= 0 ? Math.min(50000, Math.round(n)) : 500
  },
  set: (v: number) => {
    if (nodeLocked.value) return
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(50000, Math.round(n))) : 500
    graph.updateWidget(props.id, 'maxChars', clamped)
  },
})

const items = computed<MemoryItem[]>(() => {
  const raw = props.data.widgets.items
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        return parsed
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((x, idx) => ({
            id: String(x.id ?? `mem-${idx + 1}`),
            content: String(x.content ?? x.title ?? ''),
            locked: x.locked === true,
            updatedAt: typeof x.updatedAt === 'number' ? x.updatedAt : undefined,
          }))
      }
    } catch {
      /* fall through to legacy */
    }
  }
  const legacy = String(props.data.widgets.content ?? '').trim()
  if (legacy) {
    return [{ id: 'mem-legacy-1', content: legacy, locked: false }]
  }
  return []
})

const lockedCount = computed(() => items.value.filter((i) => i.locked).length)
const reachedMaxItems = computed(
  () => maxItems.value > 0 && items.value.length >= maxItems.value,
)

// Inline editing state (double-click to edit, blur to return to preview)
const editingId = ref<string | null>(null)
const draftContent = ref('')
const listContainerRef = ref<HTMLElement | null>(null)
let sortableInstance: Sortable | null = null

function initSortable() {
  sortableInstance?.destroy()
  sortableInstance = null
  const el = listContainerRef.value
  if (!el) return
  sortableInstance = Sortable.create(el, {
    animation: 150,
    handle: '.mem-drag-handle',
    draggable: '[data-mem-item]',
    forceFallback: true,
    fallbackOnBody: true,
    disabled: nodeLocked.value,
    onStart: () => {
      lockSortableFallbackAxis('y')
    },
    onEnd: (evt) => {
      const { oldIndex, newIndex } = evt
      if (
        nodeLocked.value ||
        oldIndex === undefined ||
        newIndex === undefined ||
        oldIndex === newIndex
      ) {
        return
      }
      const list = [...items.value]
      if (oldIndex < 0 || oldIndex >= list.length || newIndex < 0 || newIndex >= list.length) return
      const [moved] = list.splice(oldIndex, 1)
      list.splice(newIndex, 0, moved)
      saveItems(list)
    },
  })
}

onMounted(() => {
  initSortable()
})

watch(nodeLocked, (locked) => {
  sortableInstance?.option('disabled', locked)
})

onBeforeUnmount(() => {
  sortableInstance?.destroy()
  sortableInstance = null
})

function moveItem(index: number, delta: -1 | 1) {
  if (nodeLocked.value) return
  const target = index + delta
  if (target < 0 || target >= items.value.length) return
  const next = [...items.value]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved)
  saveItems(next)
}

function saveItems(next: MemoryItem[]) {
  graph.updateWidget(props.id, 'items', JSON.stringify(next))
  if (props.data.widgets.content) {
    graph.updateWidget(props.id, 'content', '')
  }
}

function autoSizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.max(48, el.scrollHeight)}px`
}

function focusActiveEditor(offset?: number) {
  void nextTick(() => {
    const el = listContainerRef.value?.querySelector<HTMLTextAreaElement>('textarea[data-mem-editor]')
    if (!el) return
    autoSizeTextarea(el)
    focusTextareaAtOffset(el, typeof offset === 'number' ? offset : el.value.length)
  })
}

function startEdit(item: MemoryItem, ev?: MouseEvent) {
  if (nodeLocked.value || item.locked) return
  const offset = ev ? resolveDblClickOffset(ev, item.content) : item.content.length
  editingId.value = item.id
  draftContent.value = item.content
  focusActiveEditor(offset)
}

function onEditorInput(event: Event) {
  const el = event.target as HTMLTextAreaElement
  const raw = el.value
  const limit = maxChars.value
  const clamped = limit > 0 && raw.length > limit ? raw.slice(0, limit) : raw
  draftContent.value = clamped
  if (el.value !== clamped) el.value = clamped
  autoSizeTextarea(el)
}

function commitEdit(itemId: string) {
  if (editingId.value !== itemId) return
  const limit = maxChars.value
  const nextContent =
    limit > 0 && draftContent.value.length > limit
      ? draftContent.value.slice(0, limit)
      : draftContent.value

  editingId.value = null
  const current = items.value.find((m) => m.id === itemId)
  if (!current || current.locked || nodeLocked.value) return
  if (current.content === nextContent) return

  saveItems(
    items.value.map((m) =>
      m.id === itemId ? { ...m, content: nextContent, updatedAt: Date.now() } : m,
    ),
  )
}

function createItem() {
  if (nodeLocked.value) return
  if (reachedMaxItems.value) {
    toast.push('warning', `已达到记忆条数上限（${maxItems.value} 条）`)
    return
  }
  const id = `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const next: MemoryItem[] = [
    ...items.value,
    { id, content: '', locked: false, updatedAt: Date.now() },
  ]
  saveItems(next)
  editingId.value = id
  draftContent.value = ''
  focusActiveEditor()
  void nextTick(() => {
    if (listContainerRef.value) {
      listContainerRef.value.scrollTop = listContainerRef.value.scrollHeight
    }
  })
}

function toggleItemLock(item: MemoryItem) {
  if (nodeLocked.value) return
  if (editingId.value === item.id && !item.locked) {
    commitEdit(item.id)
  }
  const next = items.value.map((m) =>
    m.id === item.id ? { ...m, locked: !m.locked, updatedAt: Date.now() } : m,
  )
  saveItems(next)
}

async function removeItem(item: MemoryItem, index: number) {
  if (nodeLocked.value || item.locked) return
  const snippet = item.content.trim().slice(0, 48)
  const ok = await confirm.ask({
    title: `删除第 ${index + 1} 条记忆？`,
    message: snippet ? `「${snippet}${item.content.trim().length > 48 ? '…' : ''}」删除后无法恢复。` : '该条记忆删除后无法恢复。',
    confirmLabel: '删除',
    danger: true,
  })
  if (!ok) return
  if (editingId.value === item.id) editingId.value = null
  saveItems(items.value.filter((m) => m.id !== item.id))
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-1.5">
        <!-- 顶部设置栏：条数上限 + 每条字数上限 + 新建 -->
        <div class="flex shrink-0 items-center justify-between gap-1 text-[9px]">
          <div class="flex items-center gap-1.5">
            <label class="flex items-center gap-0.5 text-ui-500" title="最多保留的记忆条数（0 表示不限）">
              <span>条数</span>
              <input
                type="number"
                min="0"
                max="500"
                step="5"
                :value="maxItems"
                :disabled="nodeLocked"
                class="nodrag nopan field mono h-[20px] w-[42px] px-1 text-center text-[9.5px] disabled:opacity-55"
                @mousedown.stop
                @change="maxItems = Number(($event.target as HTMLInputElement).value)"
              />
            </label>
            <label class="flex items-center gap-0.5 text-ui-500" title="每条记忆的最大字数（0 表示不限）">
              <span>每条</span>
              <input
                type="number"
                min="0"
                max="50000"
                step="100"
                :value="maxChars"
                :disabled="nodeLocked"
                class="nodrag nopan field mono h-[20px] w-[48px] px-1 text-center text-[9.5px] disabled:opacity-55"
                @mousedown.stop
                @change="maxChars = Number(($event.target as HTMLInputElement).value)"
              />
              <span>字</span>
            </label>
          </div>

          <button
            v-if="!nodeLocked"
            type="button"
            class="nodrag nopan inline-flex items-center gap-0.5 rounded border border-line bg-ui-900 px-1.5 py-0.5 text-[9px] text-ui-300 transition hover:border-accent/60 hover:text-accent-hi disabled:cursor-not-allowed disabled:opacity-45"
            :disabled="reachedMaxItems"
            :title="reachedMaxItems ? `已达条数上限 (${maxItems})` : '新建一条记忆'"
            @mousedown.stop
            @click.stop="createItem"
          >
            <Plus :size="9.5" />
            <span>新建</span>
          </button>
        </div>

        <!-- 写入提示词（智能体写记忆时参考） -->
        <div class="shrink-0">
          <div class="mb-0.5 text-[9px] text-ui-500">写入提示词（写记忆时参考）</div>
          <textarea
            v-model="writePrompt"
            rows="2"
            :readonly="nodeLocked"
            spellcheck="false"
            placeholder="例如：每条记录一个核心偏好或经验教训，内容精炼不重复…"
            class="nodrag nopan field field-compact !h-auto min-h-[40px] w-full resize-y px-2 py-1 text-[10px] leading-[1.45]"
            :class="nodeLocked ? 'cursor-not-allowed opacity-65' : ''"
            @mousedown.stop
            @wheel.stop
          />
        </div>

        <!-- 记忆列表（整表垂直滚动，每条完整展示，双击编辑、失焦回预览） -->
        <div
          ref="listContainerRef"
          class="nodrag nopan flex flex-col gap-1.5 overflow-y-auto rounded-lg border border-line bg-ui-950/75 p-1.5"
          :class="data.height ? 'min-h-[110px] flex-1' : 'max-h-[260px] min-h-[110px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div
            v-if="items.length === 0"
            class="grid flex-1 place-items-center py-5 text-center text-[10px] text-ui-500"
          >
            <div>
              <div>暂无记忆条目</div>
              <div class="mt-0.5 text-[9px] text-ui-600">
                点击「新建」手动添加，或连入「ReAct」自动维护
              </div>
            </div>
          </div>

          <div
            v-for="(item, idx) in items"
            :key="item.id"
            data-mem-item
            class="group/mem relative shrink-0 rounded-md border px-2 py-1.5 transition"
            :class="
              item.locked
                ? 'border-warn/35 bg-warn/[0.06]'
                : editingId === item.id
                  ? 'border-accent/60 bg-ui-900/95'
                  : 'border-line/80 bg-ui-900/75 hover:border-line-strong'
            "
            @dblclick.stop="startEdit(item, $event)"
          >
            <!-- 顶部操作栏：拖拽手柄 + 序号字数 + 上下移动 + 锁定 + 删除 -->
            <div class="mb-1 flex items-center justify-between gap-1 text-[8.5px] text-ui-500">
              <div class="flex items-center gap-1">
                <span
                  v-if="!nodeLocked && items.length > 1"
                  class="mem-drag-handle flex size-4 cursor-grab items-center justify-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-200 active:cursor-grabbing"
                  title="拖动调整记忆顺序"
                  @mousedown.stop
                >
                  <GripVertical :size="10" />
                </span>
                <span class="mono">
                  #{{ idx + 1 }} ·
                  {{ (editingId === item.id ? draftContent : item.content).length
                  }}{{ maxChars > 0 ? `/${maxChars}` : '' }}字
                </span>
              </div>

              <div class="flex items-center gap-0.5">
                <button
                  v-if="!nodeLocked && items.length > 1"
                  type="button"
                  class="flex size-4 items-center justify-center rounded text-ui-500 opacity-0 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:pointer-events-none disabled:opacity-25 group-hover/mem:opacity-100"
                  :disabled="idx === 0"
                  title="上移一条"
                  @mousedown.stop.prevent
                  @click.stop="moveItem(idx, -1)"
                >
                  <ArrowUp :size="9" />
                </button>
                <button
                  v-if="!nodeLocked && items.length > 1"
                  type="button"
                  class="flex size-4 items-center justify-center rounded text-ui-500 opacity-0 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:pointer-events-none disabled:opacity-25 group-hover/mem:opacity-100"
                  :disabled="idx === items.length - 1"
                  title="下移一条"
                  @mousedown.stop.prevent
                  @click.stop="moveItem(idx, 1)"
                >
                  <ArrowDown :size="9" />
                </button>
                <button
                  type="button"
                  class="flex size-4 items-center justify-center rounded transition"
                  :class="
                    item.locked
                      ? 'bg-warn/15 text-warn hover:bg-warn/25'
                      : 'text-ui-500 opacity-70 hover:bg-[var(--overlay-hover)] hover:text-warn group-hover/mem:opacity-100'
                  "
                  :disabled="nodeLocked"
                  :title="item.locked ? '已锁定（仅用户可解锁，ReAct 不可修改或删除）' : '锁定此条记忆（锁定后 ReAct 不可修改或删除）'"
                  @mousedown.stop.prevent
                  @click.stop="toggleItemLock(item)"
                >
                  <Lock v-if="item.locked" :size="9" />
                  <Unlock v-else :size="9" />
                </button>

                <button
                  v-if="!nodeLocked && !item.locked"
                  type="button"
                  class="grid size-4 place-items-center rounded text-ui-500 opacity-70 transition hover:bg-[var(--overlay-hover)] hover:text-danger group-hover/mem:opacity-100"
                  title="删除此条记忆"
                  @mousedown.stop.prevent
                  @click.stop="removeItem(item, idx)"
                >
                  <Trash2 :size="9" />
                </button>
              </div>
            </div>

            <!-- 内联编辑态：失焦自动保存并切回 Markdown 预览 -->
            <textarea
              v-if="editingId === item.id"
              data-mem-editor
              :value="draftContent"
              spellcheck="false"
              placeholder="输入记忆内容（支持 Markdown，失焦自动保存）…"
              class="nodrag nopan block w-full resize-none overflow-hidden bg-transparent p-0 text-[10.5px] leading-relaxed text-ui-100 placeholder:text-ui-600 focus:outline-none"
              @input="onEditorInput"
              @blur="commitEdit(item.id)"
              @keydown.escape.prevent.stop="commitEdit(item.id)"
            />

            <!-- 完整 Markdown 预览态（无单条滚动，双击进入编辑） -->
            <div
              v-else
              class="mem-md select-text break-words text-[10.5px] leading-relaxed text-ui-200"
              :class="item.locked || nodeLocked ? '' : 'cursor-text'"
              :title="item.locked ? '已锁定（只读）' : '双击编辑'"
              v-html="
                item.content.trim()
                  ? renderMarkdown(item.content)
                  : '<p style=&quot;opacity:.45&quot;>（空记忆，双击输入内容）</p>'
              "
            />
          </div>
        </div>

        <!-- 底部统计 -->
        <div class="flex shrink-0 items-center justify-between text-[9px] text-ui-500">
          <span class="mono" :class="reachedMaxItems ? 'text-warn' : ''">
            {{ items.length }}{{ maxItems > 0 ? ` / ${maxItems}` : '' }} 条
            <template v-if="lockedCount > 0">· {{ lockedCount }} 条已锁定</template>
          </span>
          <span>{{ nodeLocked ? '节点已锁定 · 只读' : '双击编辑 · 失焦保存' }}</span>
        </div>
      </div>
    </template>
  </BaseNode>
</template>

<style scoped>
.mem-md :deep(h1),
.mem-md :deep(h2),
.mem-md :deep(h3),
.mem-md :deep(h4) {
  margin: 4px 0 2px;
  font-weight: 600;
  color: var(--color-ui-100);
}
.mem-md :deep(h1) { font-size: 12.5px; }
.mem-md :deep(h2) { font-size: 11.5px; }
.mem-md :deep(h3),
.mem-md :deep(h4) { font-size: 10.5px; }
.mem-md :deep(p) { margin: 2px 0; }
.mem-md :deep(p:first-child) { margin-top: 0; }
.mem-md :deep(p:last-child) { margin-bottom: 0; }
.mem-md :deep(ul),
.mem-md :deep(ol) {
  margin: 3px 0;
  padding-left: 16px;
}
.mem-md :deep(ul) { list-style: disc; }
.mem-md :deep(ol) { list-style: decimal; }
.mem-md :deep(code) {
  font-family: var(--font-mono);
  font-size: 9.5px;
  background: var(--overlay-soft);
  padding: 0 3px;
  border-radius: 3px;
}
.mem-md :deep(pre) {
  margin: 4px 0;
  padding: 6px;
  border-radius: 6px;
  background: var(--color-ui-950);
  overflow-x: auto;
}
.mem-md :deep(blockquote) {
  margin: 3px 0;
  padding-left: 8px;
  border-left: 2px solid var(--color-line-strong);
  color: var(--color-ui-400);
}
</style>
