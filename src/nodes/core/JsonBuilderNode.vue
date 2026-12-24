<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Brackets, Braces, Check, Copy, Eye, Plus } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import JsonBuilderTreeRow, {
  type DragFieldPayload,
  type DragTreePayload,
} from '@/nodes/core/JsonBuilderTreeRow.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import {
  buildJsonFromBuilderNode,
  insertIntoContainer,
  isDescendant,
  makeBuilderNodeId,
  parseBuilderSchema,
  removeTreeNode,
  updateTreeNode,
  type JsonBuilderInputField,
  type JsonBuilderTreeNode,
} from '@/utils/jsonBuilder'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const showPreview = ref(false)
const copied = ref(false)
const rootDragOver = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

const schema = computed<JsonBuilderTreeNode[]>(() =>
  parseBuilderSchema(props.data.widgets?.schemaJson),
)

function saveSchema(next: JsonBuilderTreeNode[]) {
  graph.updateWidget(props.id, 'schemaJson', JSON.stringify(next))
}

const byId = computed(() => new Map(graph.nodes.map((n) => [n.id, n])))

const computedResult = computed(() => {
  const selfNode = byId.value.get(props.id)
  if (!selfNode) {
    return {
      value: {} as Record<string, unknown>,
      json: '',
      snapshot: { fields: [] as JsonBuilderInputField[], valuesByNodeId: new Map<string, unknown>() },
    }
  }
  return buildJsonFromBuilderNode(selfNode, graph.nodes, graph.edges, byId.value)
})

// 实时同步重组后的 JSON 到输出口及下游静态节点
watch(
  () => computedResult.value.json,
  (nextJson) => {
    const selfNode = byId.value.get(props.id)
    if (!selfNode || selfNode.data.locked) return
    const prevOut = selfNode.data.outputs?.JSON ?? ''
    if (prevOut === nextJson && (selfNode.data.previewText ?? '') === nextJson) return
    selfNode.data.outputs = nextJson
      ? { JSON: nextJson, OUT: nextJson, TEXT: nextJson }
      : undefined
    selfNode.data.previewText = nextJson || undefined
    graph.propagateStaticFrom([props.id])
  },
  { immediate: true },
)

interface FlatInputRow {
  field: JsonBuilderInputField
  depth: number
}

const flatInputFields = computed<FlatInputRow[]>(() => {
  const rows: FlatInputRow[] = []
  const walk = (list: JsonBuilderInputField[], depth: number) => {
    for (const f of list) {
      rows.push({ field: f, depth })
      if (f.children && f.children.length > 0) {
        walk(f.children, depth + 1)
      }
    }
  }
  walk(computedResult.value.snapshot.fields, 0)
  return rows
})

function onFieldDragStart(ev: DragEvent, field: JsonBuilderInputField) {
  ev.stopPropagation()
  if (!ev.dataTransfer) return
  const payload: DragFieldPayload = {
    type: 'input-field',
    key: field.label,
    sourceNodeId: field.sourceNodeId,
    sourcePath: field.path,
  }
  ev.dataTransfer.setData('application/x-jb-payload', JSON.stringify(payload))
  ev.dataTransfer.effectAllowed = 'copy'
}

function addInputField(field: JsonBuilderInputField, containerId: string | null = null) {
  const newNode: JsonBuilderTreeNode = {
    id: makeBuilderNodeId('f'),
    key: field.label,
    checked: true,
    kind: 'field',
    sourceNodeId: field.sourceNodeId,
    sourcePath: [...field.path],
  }
  saveSchema(insertIntoContainer(schema.value, containerId, newNode))
}

function addContainer(kind: 'object' | 'array', containerId: string | null = null) {
  const newNode: JsonBuilderTreeNode = {
    id: makeBuilderNodeId(kind === 'object' ? 'obj' : 'arr'),
    key: kind === 'object' ? 'group' : 'list',
    checked: true,
    kind,
    expanded: true,
    children: [],
  }
  saveSchema(insertIntoContainer(schema.value, containerId, newNode))
}

function handleDrop(containerId: string | null, payload: DragFieldPayload | DragTreePayload) {
  if (payload.type === 'input-field') {
    const newNode: JsonBuilderTreeNode = {
      id: makeBuilderNodeId('f'),
      key: payload.key,
      checked: true,
      kind: 'field',
      sourceNodeId: payload.sourceNodeId,
      sourcePath: [...payload.sourcePath],
    }
    saveSchema(insertIntoContainer(schema.value, containerId, newNode))
    return
  }
  if (payload.type === 'tree-node') {
    if (containerId === payload.nodeId) return
    if (containerId && isDescendant(schema.value, payload.nodeId, containerId)) return
    const { next, removed } = removeTreeNode(schema.value, payload.nodeId)
    if (!removed) return
    saveSchema(insertIntoContainer(next, containerId, removed))
  }
}

function onRootDragOver(ev: DragEvent) {
  ev.preventDefault()
  ev.stopPropagation()
  rootDragOver.value = true
}

function onRootDragLeave() {
  rootDragOver.value = false
}

function onRootDrop(ev: DragEvent) {
  ev.preventDefault()
  ev.stopPropagation()
  rootDragOver.value = false
  const raw = ev.dataTransfer?.getData('application/x-jb-payload')
  if (!raw) return
  try {
    const payload = JSON.parse(raw) as DragFieldPayload | DragTreePayload
    handleDrop(null, payload)
  } catch {
    /* ignore */
  }
}

function onToggleExpand(id: string) {
  saveSchema(updateTreeNode(schema.value, id, (n) => ({ ...n, expanded: n.expanded === false })))
}

function onToggleCheck(id: string, checked: boolean) {
  saveSchema(updateTreeNode(schema.value, id, (n) => ({ ...n, checked })))
}

function onRename(id: string, key: string) {
  saveSchema(updateTreeNode(schema.value, id, (n) => ({ ...n, key })))
}

function onUpdateStatic(id: string, staticValue: string) {
  saveSchema(updateTreeNode(schema.value, id, (n) => ({ ...n, staticValue })))
}

function onRemove(id: string) {
  saveSchema(removeTreeNode(schema.value, id).next)
}

async function copyJson() {
  const txt = computedResult.value.json
  if (!txt) return
  try {
    await navigator.clipboard.writeText(txt)
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 1400)
  } catch {
    /* ignore */
  }
}
</script>

<template>
  <!-- JSON 组装静态组件：左侧上游字段树可拖拽/点击，右侧树形勾选重构 JSON 输出 -->
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #header-actions>
      <!-- 切换 JSON 结果预览 -->
      <button
        type="button"
        class="nodrag nopan flex size-5 items-center justify-center rounded-md transition"
        :class="
          showPreview
            ? 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
            : 'text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
        "
        title="预览重构后的 JSON"
        @mousedown.stop
        @click.stop="showPreview = !showPreview"
      >
        <Eye :size="11" />
      </button>
    </template>

    <template #widgets>
      <div class="nodrag nopan mt-1.5 flex min-h-0 flex-1 flex-col gap-1.5" @mousedown.stop @wheel.stop>
        <!-- 主区：左输入字段 + 右输出树 -->
        <div class="grid min-h-[132px] flex-1 grid-cols-[minmax(118px,0.85fr)_minmax(0,1.35fr)] gap-1.5">
          <!-- 左侧：上游解析字段 -->
          <div class="flex min-h-0 flex-col overflow-hidden rounded-lg bg-[var(--overlay-faint)] p-1.5">
            <div class="mb-1 flex shrink-0 items-center justify-between px-0.5 text-[9.5px] text-ui-400">
              <span>输入字段</span>
              <span class="mono text-[9px] text-ui-500">{{ flatInputFields.length }}</span>
            </div>

            <div
              v-if="flatInputFields.length === 0"
              class="flex flex-1 items-center justify-center text-center text-[10px] text-ui-500"
            >
              请接入上游数据
            </div>

            <div v-else class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pr-0.5">
              <div
                v-for="row in flatInputFields"
                :key="row.field.uid"
                draggable="true"
                class="group/src flex cursor-grab items-center justify-between gap-1 rounded px-1.5 py-0.5 text-[10px] transition hover:bg-[var(--overlay-hover)] active:cursor-grabbing"
                :style="{ marginLeft: `${row.depth * 10}px` }"
                :title="`拖拽或点击添加「${row.field.label}」`"
                @dragstart="onFieldDragStart($event, row.field)"
                @click.stop="addInputField(row.field)"
              >
                <span class="mono truncate text-ui-200">{{ row.field.label }}</span>
                <div class="flex shrink-0 items-center gap-0.5">
                  <span class="mono rounded bg-[var(--overlay-soft)] px-1 text-[8px] text-ui-400">
                    {{ row.field.typeLabel }}
                  </span>
                  <Plus
                    :size="9.5"
                    class="text-ui-500 opacity-0 transition group-hover/src:opacity-100"
                  />
                </div>
              </div>
            </div>
          </div>

          <!-- 右侧：重构输出树 -->
          <div
            class="flex min-h-0 flex-col overflow-hidden rounded-lg p-1.5 transition"
            :class="
              rootDragOver
                ? 'bg-accent/15 ring-1 ring-accent/40'
                : 'bg-[var(--overlay-faint)]'
            "
            @dragover="onRootDragOver"
            @dragleave="onRootDragLeave"
            @drop="onRootDrop"
          >
            <div class="mb-1 flex shrink-0 items-center justify-between gap-1 px-0.5 text-[9.5px] text-ui-400">
              <span>输出结构</span>
              <div class="flex items-center gap-0.5">
                <button
                  type="button"
                  class="flex items-center justify-center gap-0.5 rounded bg-[var(--overlay-soft)] px-1 py-[1px] text-[9px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="新增对象分组"
                  @click.stop="addContainer('object')"
                >
                  <Braces :size="9" />
                  <span>对象</span>
                </button>
                <button
                  type="button"
                  class="flex items-center justify-center gap-0.5 rounded bg-[var(--overlay-soft)] px-1 py-[1px] text-[9px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="新增数组分组"
                  @click.stop="addContainer('array')"
                >
                  <Brackets :size="9" />
                  <span>数组</span>
                </button>
              </div>
            </div>

            <div
              v-if="schema.length === 0"
              class="flex flex-1 items-center justify-center text-center text-[10px] text-ui-500"
            >
              拖入字段或直接透传
            </div>

            <div v-else class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pr-0.5">
              <JsonBuilderTreeRow
                v-for="item in schema"
                :key="item.id"
                :node="item"
                :depth="0"
                @toggle-expand="onToggleExpand"
                @toggle-check="onToggleCheck"
                @rename="onRename"
                @remove="onRemove"
                @add-child="(parentId, kind) => addContainer(kind, parentId)"
                @drop-on-container="handleDrop"
                @update-static="onUpdateStatic"
              />
            </div>
          </div>
        </div>

        <!-- 重构后 JSON 预览区 -->
        <div
          v-if="showPreview"
          class="flex max-h-[120px] shrink-0 flex-col overflow-hidden rounded-lg bg-ui-950/90"
        >
          <div class="flex shrink-0 items-center justify-between px-2 py-1 text-[9px] text-ui-400">
            <span class="mono">输出预览</span>
            <button
              v-if="computedResult.json"
              type="button"
              class="flex size-4 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              :title="copied ? '已复制' : '复制 JSON'"
              @click.stop="copyJson"
            >
              <Check v-if="copied" :size="9.5" class="text-emerald-400" />
              <Copy v-else :size="9.5" />
            </button>
          </div>
          <pre
            class="mono min-h-0 flex-1 overflow-auto px-2 pb-1.5 text-[9.5px] leading-[1.45] text-ui-200"
          >{{ computedResult.json || '{}' }}</pre>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
