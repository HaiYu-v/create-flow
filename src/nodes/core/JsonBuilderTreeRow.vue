<script setup lang="ts">
import { ref } from 'vue'
import {
  Brackets,
  Braces,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Plus,
  Trash2,
} from '@lucide/vue'
import type { JsonBuilderTreeNode } from '@/utils/jsonBuilder'

export interface DragFieldPayload {
  type: 'input-field'
  key: string
  sourceNodeId: string
  sourcePath: string[]
}

export interface DragTreePayload {
  type: 'tree-node'
  nodeId: string
}

const props = defineProps<{
  node: JsonBuilderTreeNode
  depth: number
  isArrayItem?: boolean
}>()

const emit = defineEmits<{
  toggleExpand: [id: string]
  toggleCheck: [id: string, checked: boolean]
  rename: [id: string, key: string]
  remove: [id: string]
  addChild: [parentId: string, kind: 'object' | 'array']
  dropOnContainer: [containerId: string, payload: DragFieldPayload | DragTreePayload]
  updateStatic: [id: string, value: string]
}>()

const isDragOver = ref(false)

function onDragStart(ev: DragEvent) {
  ev.stopPropagation()
  if (!ev.dataTransfer) return
  const payload: DragTreePayload = { type: 'tree-node', nodeId: props.node.id }
  ev.dataTransfer.setData('application/x-jb-payload', JSON.stringify(payload))
  ev.dataTransfer.effectAllowed = 'move'
}

function onDragOver(ev: DragEvent) {
  if (props.node.kind === 'field') return
  ev.preventDefault()
  ev.stopPropagation()
  isDragOver.value = true
}

function onDragLeave(ev: DragEvent) {
  ev.stopPropagation()
  isDragOver.value = false
}

function onDrop(ev: DragEvent) {
  if (props.node.kind === 'field') return
  ev.preventDefault()
  ev.stopPropagation()
  isDragOver.value = false
  const raw = ev.dataTransfer?.getData('application/x-jb-payload')
  if (!raw) return
  try {
    const payload = JSON.parse(raw) as DragFieldPayload | DragTreePayload
    emit('dropOnContainer', props.node.id, payload)
  } catch {
    /* ignore */
  }
}
</script>

<template>
  <!-- JSON 组装树节点（支持拖拽移入容器、勾选、重命名、折叠、增删） -->
  <div class="flex flex-col gap-0.5">
    <div
      draggable="true"
      class="group/row flex items-center gap-1 rounded-md px-1.5 py-1 transition"
      :class="
        isDragOver
          ? 'bg-accent/20 ring-1 ring-accent/50'
          : 'bg-ui-900/75 hover:bg-ui-900'
      "
      :style="{ marginLeft: `${depth * 12}px` }"
      @dragstart="onDragStart"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <!-- 拖拽手柄 -->
      <span class="flex size-3.5 shrink-0 cursor-grab items-center justify-center text-ui-500 active:cursor-grabbing">
        <GripVertical :size="10" />
      </span>

      <!-- 勾选框 -->
      <a-checkbox
        class="shrink-0"
        :checked="node.checked"
        @update:checked="(v: boolean) => emit('toggleCheck', node.id, v)"
      />

      <!-- 展开/折叠按钮（仅容器节点） -->
      <button
        v-if="node.kind !== 'field'"
        type="button"
        class="flex size-4 shrink-0 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
        @click.stop="emit('toggleExpand', node.id)"
      >
        <ChevronDown v-if="node.expanded !== false" :size="11" />
        <ChevronRight v-else :size="11" />
      </button>

      <!-- 容器类型图标 -->
      <span
        v-if="node.kind === 'object'"
        class="flex size-4 shrink-0 items-center justify-center text-sky-400"
        title="对象"
      >
        <Braces :size="10.5" />
      </span>
      <span
        v-else-if="node.kind === 'array'"
        class="flex size-4 shrink-0 items-center justify-center text-amber-400"
        title="数组"
      >
        <Brackets :size="10.5" />
      </span>

      <!-- 字段名（数组子项可省略 key） -->
      <a-input
        v-if="!isArrayItem"
        size="small"
        class="mono min-w-0 flex-1 text-[10.5px]"
        :value="node.key"
        placeholder="键名"
        spellcheck="false"
        @update:value="(v: string) => emit('rename', node.id, v)"
      />
      <span v-else class="mono shrink-0 text-[9.5px] text-ui-500">[item]</span>

      <!-- 来源路径或静态值提示 -->
      <span
        v-if="node.kind === 'field' && node.sourceNodeId"
        class="mono max-w-[72px] shrink-0 truncate rounded bg-accent/15 px-1 py-[1px] text-[8.5px] text-accent-hi"
        :title="node.sourcePath?.length ? node.sourcePath.join('.') : '整值'"
      >
        {{ node.sourcePath?.length ? node.sourcePath[node.sourcePath.length - 1] : '整值' }}
      </span>
      <a-input
        v-else-if="node.kind === 'field' && !node.sourceNodeId"
        size="small"
        class="mono w-[74px] shrink-0 text-[10px]"
        :value="node.staticValue ?? ''"
        placeholder="值"
        spellcheck="false"
        @update:value="(v: string) => emit('updateStatic', node.id, v)"
      />

      <!-- 容器节点快捷添加子对象 -->
      <button
        v-if="node.kind !== 'field'"
        type="button"
        class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 opacity-0 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 group-hover/row:opacity-100"
        title="添加子对象"
        @click.stop="emit('addChild', node.id, 'object')"
      >
        <Plus :size="10" />
      </button>

      <!-- 删除按钮 -->
      <button
        type="button"
        class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-300 group-hover/row:opacity-100"
        title="删除"
        @click.stop="emit('remove', node.id)"
      >
        <Trash2 :size="10" />
      </button>
    </div>

    <!-- 递归子节点 -->
    <template v-if="node.kind !== 'field' && node.expanded !== false && node.children?.length">
      <JsonBuilderTreeRow
        v-for="child in node.children"
        :key="child.id"
        :node="child"
        :depth="depth + 1"
        :is-array-item="node.kind === 'array'"
        @toggle-expand="(id) => emit('toggleExpand', id)"
        @toggle-check="(id, checked) => emit('toggleCheck', id, checked)"
        @rename="(id, key) => emit('rename', id, key)"
        @remove="(id) => emit('remove', id)"
        @add-child="(parentId, kind) => emit('addChild', parentId, kind)"
        @drop-on-container="(cid, payload) => emit('dropOnContainer', cid, payload)"
        @update-static="(id, value) => emit('updateStatic', id, value)"
      />
    </template>
  </div>
</template>
