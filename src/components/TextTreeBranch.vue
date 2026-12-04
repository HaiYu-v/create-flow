<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  ChevronDown,
  ChevronRight,
  Eye,
  LoaderCircle,
  Lock,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Unlock,
} from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'

export interface TextTreeItem {
  id: string
  title: string
  content: string
  locked: boolean
  collapsed?: boolean
  children: TextTreeItem[]
}

defineOptions({ name: 'TextTreeBranch' })

const props = defineProps<{
  node: TextTreeItem
  depth: number
  editingId: string | null
  regeneratingId: string | null
}>()

const emit = defineEmits<{
  'toggle-lock': [id: string]
  'toggle-collapse': [id: string]
  'update-title': [id: string, title: string]
  'update-content': [id: string, content: string]
  'set-editing': [id: string | null]
  'add-child': [parentId: string]
  'remove-node': [id: string]
  'regenerate': [id: string]
}>()

function isSubtreeAllLocked(item: TextTreeItem): boolean {
  if (!item.locked) return false
  return item.children.every((child) => isSubtreeAllLocked(child))
}

function hasAnyLocked(item: TextTreeItem): boolean {
  if (item.locked) return true
  return item.children.some((child) => hasAnyLocked(child))
}

function countSubtreeChars(item: TextTreeItem): number {
  let count = (item.content ?? '').replace(/\s+/g, '').length
  for (const child of item.children) {
    count += countSubtreeChars(child)
  }
  return count
}

const subtreeChars = computed(() => countSubtreeChars(props.node))
const allLocked = computed(() => isSubtreeAllLocked(props.node))
const partialLocked = computed(() => !allLocked.value && hasAnyLocked(props.node))
const isEditing = computed(() => props.editingId === props.node.id && !props.node.locked)
const isRegenerating = computed(() => props.regeneratingId === props.node.id)

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const pendingScrollRatio = ref<number | null>(null)
const pendingClickY = ref<number | null>(null)

function onPreviewDblClick(ev: MouseEvent) {
  if (props.node.locked) return
  const el = ev.currentTarget as HTMLElement | null
  if (el) {
    const rect = el.getBoundingClientRect()
    const ratio = rect.height > 0 ? (ev.clientY - rect.top) / rect.height : 0
    pendingScrollRatio.value = Math.min(1, Math.max(0, ratio))
    pendingClickY.value = ev.clientY
  } else {
    pendingScrollRatio.value = 0
    pendingClickY.value = null
  }
  emit('set-editing', props.node.id)
}

watch(isEditing, async (editing) => {
  if (!editing) return
  await nextTick()
  const ta = textareaRef.value
  if (!ta) return

  const ratio = pendingScrollRatio.value
  const clickY = pendingClickY.value
  pendingScrollRatio.value = null
  pendingClickY.value = null

  ta.focus({ preventScroll: true })

  if (ratio !== null) {
    // 1. 按双击的纵向比例定位光标到对应行
    const text = ta.value
    const lines = text.split('\n')
    const targetLine = Math.min(lines.length - 1, Math.max(0, Math.floor(ratio * lines.length)))
    let offset = 0
    for (let i = 0; i < targetLine; i += 1) {
      offset += lines[i].length + 1
    }
    ta.setSelectionRange(offset, offset)

    // 2. 将文本框内部滚动到鼠标双击对应的位置
    const targetScrollTop = Math.max(0, ratio * ta.scrollHeight - ta.clientHeight * 0.45)
    ta.scrollTop = targetScrollTop

    // 3. 若外层滚动容器偏离了鼠标位置，微调外层滚动使编辑区对齐鼠标所在处
    if (clickY !== null) {
      const taRect = ta.getBoundingClientRect()
      const scrollParent = ta.closest('.overflow-y-auto') as HTMLElement | null
      if (scrollParent) {
        const targetYInTa = taRect.top + Math.min(taRect.height * 0.5, taRect.height * ratio)
        const delta = targetYInTa - clickY
        if (Math.abs(delta) > 24) {
          scrollParent.scrollTop += delta
        }
      }
    }
  }
})

function onTextareaBlur(ev: FocusEvent) {
  const ta = ev.target as HTMLTextAreaElement | null
  if (ta && ta.value !== props.node.content) {
    emit('update-content', props.node.id, ta.value)
  }
  if (isEditing.value) {
    emit('set-editing', null)
  }
}

const lockTitle = computed(() => {
  if (allLocked.value) {
    return props.node.children.length > 0 ? '已全锁，点击全部解锁' : '已锁定，点击解锁'
  }
  if (partialLocked.value) {
    return '存在未锁定子节点，点击一键全锁'
  }
  return props.node.children.length > 0 ? '点击锁定本节点及全部子节点' : '点击锁定本节点'
})
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <!-- 当前树节点卡片 -->
    <div
      class="group/tree rounded-lg bg-ui-900/75 p-2 transition hover:bg-ui-900"
      :class="node.locked ? 'ring-1 ring-warn/25' : ''"
    >
      <!-- 节点头部：折叠 + 标题 + 操作按钮 -->
      <div class="flex items-center gap-1">
        <button
          v-if="node.children.length > 0"
          type="button"
          class="flex size-5 shrink-0 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          :title="node.collapsed ? '展开子节点' : '折叠子节点'"
          @click.stop="emit('toggle-collapse', node.id)"
        >
          <ChevronRight v-if="node.collapsed" :size="11" />
          <ChevronDown v-else :size="11" />
        </button>
        <span
          v-else
          class="flex size-5 shrink-0 items-center justify-center text-[10px] text-ui-600"
        >
          ·
        </span>

        <!-- 标题 -->
        <input
          :value="node.title"
          :readonly="node.locked"
          class="min-w-0 flex-1 rounded bg-transparent px-1 py-0.5 text-[11px] font-medium text-ui-100 placeholder:text-ui-600 focus:bg-ui-950/80 focus:outline-none"
          :class="node.locked && 'cursor-default opacity-80'"
          placeholder="节点标题…"
          spellcheck="false"
          @mousedown.stop
          @input="emit('update-title', node.id, ($event.target as HTMLInputElement).value)"
        />

        <!-- 本节点（含子节点）字数 -->
        <span
          v-if="subtreeChars > 0"
          class="mono shrink-0 px-1 text-[9px] text-ui-500"
          :title="node.children.length > 0 ? '本节点及子节点正文总字数' : '本节点正文字数'"
        >
          {{ subtreeChars }}字
        </span>

        <!-- 操作按钮区 -->
        <div class="flex shrink-0 items-center gap-0.5">
          <!-- 锁定 / 解锁（父子级联） -->
          <button
            type="button"
            class="relative flex size-5 items-center justify-center rounded transition"
            :class="
              allLocked
                ? 'bg-warn/20 text-warn hover:bg-warn/30'
                : partialLocked
                  ? 'bg-warn/10 text-warn/80 hover:bg-warn/25'
                  : 'text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
            "
            :title="lockTitle"
            @click.stop="emit('toggle-lock', node.id)"
          >
            <Lock v-if="allLocked || partialLocked" :size="10" />
            <Unlock v-else :size="10" />
            <span
              v-if="partialLocked"
              class="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-accent-hi"
            />
          </button>

          <!-- AI 重新生成 -->
          <button
            type="button"
            class="flex size-5 items-center justify-center rounded bg-accent/15 text-accent-hi transition hover:bg-accent/30 disabled:opacity-35"
            :title="node.locked ? '节点已锁定，请先解锁再重新生成' : 'AI 重新生成本节点文本'"
            :disabled="node.locked || Boolean(regeneratingId)"
            @click.stop="emit('regenerate', node.id)"
          >
            <LoaderCircle v-if="isRegenerating" :size="10" class="animate-spin-slow" />
            <Sparkles v-else :size="10" />
          </button>

          <!-- 预览 / 编辑切换 -->
          <button
            type="button"
            class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-35"
            :title="isEditing ? '切换为 Markdown 预览' : node.locked ? '节点已锁定（只读预览）' : '编辑 Markdown 文本'"
            :disabled="node.locked"
            @mousedown.prevent
            @click.stop="emit('set-editing', isEditing ? null : node.id)"
          >
            <Eye v-if="isEditing" :size="10" />
            <Pencil v-else :size="10" />
          </button>

          <!-- 添加子节点 -->
          <button
            type="button"
            class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
            title="添加子节点"
            @click.stop="emit('add-child', node.id)"
          >
            <Plus :size="10.5" />
          </button>

          <!-- 删除节点 -->
          <button
            type="button"
            class="flex size-5 items-center justify-center rounded text-ui-500 transition hover:bg-danger/15 hover:text-danger disabled:opacity-35"
            :title="node.locked ? '节点已锁定，无法删除' : '删除本节点及子节点'"
            :disabled="node.locked"
            @click.stop="emit('remove-node', node.id)"
          >
            <Trash2 :size="10" />
          </button>
        </div>
      </div>

      <!-- 节点正文：默认 Markdown 预览 / 可切为编辑态 -->
      <div class="mt-1.5 pl-6">
        <textarea
          v-if="isEditing"
          ref="textareaRef"
          :value="node.content"
          rows="6"
          class="field h-auto min-h-[110px] w-full resize-y px-2 py-1.5 text-[10.5px] leading-relaxed"
          placeholder="输入 Markdown 文本…"
          spellcheck="false"
          @mousedown.stop
          @wheel.stop
          @input="emit('update-content', node.id, ($event.target as HTMLTextAreaElement).value)"
          @blur="onTextareaBlur"
          @keydown.esc.prevent="($event.target as HTMLTextAreaElement).blur()"
        />
        <div
          v-else
          class="select-text rounded-md bg-ui-950/65 px-2.5 py-1.5 text-[10.5px] text-ui-200"
          :class="!node.locked && 'cursor-text'"
          @dblclick.stop="onPreviewDblClick"
        >
          <MarkdownRenderer v-if="node.content.trim()" :source="node.content" />
          <div v-else class="py-1 text-[10px] text-ui-600">
            暂无内容，双击编辑或点击右上角星星重新生成
          </div>
        </div>
      </div>
    </div>

    <!-- 递归子节点列表 -->
    <div
      v-if="node.children.length > 0 && !node.collapsed"
      class="ml-3 flex flex-col gap-1.5 border-l border-line/60 pl-2.5"
    >
      <TextTreeBranch
        v-for="child in node.children"
        :key="child.id"
        :node="child"
        :depth="depth + 1"
        :editing-id="editingId"
        :regenerating-id="regeneratingId"
        @toggle-lock="emit('toggle-lock', $event)"
        @toggle-collapse="emit('toggle-collapse', $event)"
        @update-title="(id, t) => emit('update-title', id, t)"
        @update-content="(id, c) => emit('update-content', id, c)"
        @set-editing="emit('set-editing', $event)"
        @add-child="emit('add-child', $event)"
        @remove-node="emit('remove-node', $event)"
        @regenerate="emit('regenerate', $event)"
      />
    </div>
  </div>
</template>
