<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { Bot, ChevronRight, Crosshair } from '@lucide/vue'
import MarkdownRenderer from './MarkdownRenderer.vue'
import { CATEGORY_META, NODE_DEFS } from '@/data/nodeDefs'
import { useGraphStore } from '@/stores/useGraphStore'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'

const graph = useGraphStore()

const agentNodes = computed(() =>
  graph.nodes
    .filter((node) => NODE_DEFS[node.data?.kind]?.isAgentBased === true)
    .map((node) => {
      const def = NODE_DEFS[node.data.kind]!
      const category = CATEGORY_META[def.category] ?? CATEGORY_META.generate
      return {
        id: node.id,
        title: node.data.title,
        def,
        category,
        agentDescription: String(node.data.widgets?.agentDescription ?? ''),
      }
    }),
)

// 展开状态集合
const expandedIds = reactive<Record<string, boolean>>({})

// 名称编辑草稿（与画布节点名称双向同步）
const nameDrafts = reactive<Record<string, string>>({})

// 身份和职责：Markdown 预览，双击当前鼠标所在行进入编辑，失焦保存
const editingDescId = ref<string | null>(null)
const descDraft = ref('')
const descEditorRefs = new Map<string, unknown>()

const allExpanded = computed(
  () => agentNodes.value.length > 0 && agentNodes.value.every((item) => expandedIds[item.id]),
)

function toggleAll() {
  const next = !allExpanded.value
  if (!next && editingDescId.value) {
    saveDesc(editingDescId.value)
  }
  for (const item of agentNodes.value) {
    expandedIds[item.id] = next
  }
}

function toggleExpand(id: string) {
  if (expandedIds[id]) {
    if (editingDescId.value === id) {
      saveDesc(id)
    }
    expandedIds[id] = false
  } else {
    expandedIds[id] = true
  }
}

watch(
  agentNodes,
  (list) => {
    const validIds = new Set(list.map((item) => item.id))
    for (const item of list) {
      if (!(item.id in nameDrafts) || nameDrafts[item.id]?.trim() !== item.title) {
        nameDrafts[item.id] = item.title
      }
    }
    for (const key of Object.keys(nameDrafts)) {
      if (!validIds.has(key)) delete nameDrafts[key]
    }
    for (const key of Object.keys(expandedIds)) {
      if (!validIds.has(key)) delete expandedIds[key]
    }
    if (editingDescId.value && !validIds.has(editingDescId.value)) {
      editingDescId.value = null
    }
  },
  { immediate: true },
)

function onNameInput(id: string) {
  const trimmed = (nameDrafts[id] ?? '').trim()
  if (trimmed) {
    graph.renameNode(id, trimmed)
  }
}

function commitName(id: string) {
  const target = graph.nodes.find((item) => item.id === id)
  if (!target) return
  const trimmed = (nameDrafts[id] ?? '').trim()
  if (trimmed) {
    if (trimmed !== target.data.title) {
      graph.renameNode(id, trimmed)
    }
    nameDrafts[id] = trimmed
  } else {
    nameDrafts[id] = target.data.title
  }
}

function setDescEditorRef(id: string, el: unknown) {
  if (el) descEditorRefs.set(id, el)
  else descEditorRefs.delete(id)
}

function startEditDesc(id: string, raw: string, ev?: MouseEvent) {
  if (editingDescId.value && editingDescId.value !== id) {
    saveDesc(editingDescId.value)
  }
  const offset = raw.trim() ? resolveDblClickOffset(ev, raw) : 0
  descDraft.value = raw
  editingDescId.value = id
  void nextTick(() => focusTextareaAtOffset(descEditorRefs.get(id), offset))
}

function saveDesc(id: string) {
  if (editingDescId.value !== id) return
  editingDescId.value = null
  graph.updateWidget(id, 'agentDescription', descDraft.value.trim())
}

function cancelEditDesc(id: string) {
  if (editingDescId.value !== id) return
  editingDescId.value = null
}

function onDescKeydown(e: KeyboardEvent, id: string) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    saveDesc(id)
  } else if (e.key === 'Escape') {
    e.preventDefault()
    cancelEditDesc(id)
  }
}

onBeforeUnmount(() => {
  if (editingDescId.value) {
    saveDesc(editingDescId.value)
  }
})
</script>

<template>
  <!-- 智能体列表面板 -->
  <div class="flex flex-col gap-2 px-3 py-3">
    <!-- 顶部统计与展开切换 -->
    <div v-if="agentNodes.length > 0" class="flex items-center justify-between px-0.5">
      <span class="label-cap">共 {{ agentNodes.length }} 个智能体</span>
      <button
        v-if="agentNodes.length > 1"
        type="button"
        class="text-[10.5px] text-ui-400 transition-colors hover:text-ui-100"
        @click="toggleAll"
      >
        {{ allExpanded ? '全部收起' : '全部展开' }}
      </button>
    </div>

    <!-- 空状态 -->
    <div
      v-if="agentNodes.length === 0"
      class="flex flex-col items-center justify-center gap-2 rounded-xl bg-ui-950/60 px-4 py-10 text-ui-500"
    >
      <span class="flex size-9 items-center justify-center rounded-lg bg-[var(--overlay-soft)] text-ui-400">
        <Bot :size="18" />
      </span>
      <span class="text-[11px]">当前工作流暂无智能体</span>
    </div>

    <!-- 可展开的智能体列表 -->
    <div v-else class="flex flex-col gap-1.5">
      <div
        v-for="item in agentNodes"
        :key="item.id"
        class="overflow-hidden rounded-xl bg-ui-850/70 transition-colors"
      >
        <!-- 智能体折叠行头部 -->
        <div
          class="flex cursor-pointer items-center gap-2 px-2.5 py-2 transition-colors hover:bg-[var(--overlay-soft)]"
          @click="toggleExpand(item.id)"
        >
          <span
            class="flex size-4 shrink-0 items-center justify-center text-ui-400 transition-transform"
            :class="expandedIds[item.id] ? 'rotate-90 text-ui-200' : ''"
          >
            <ChevronRight :size="13" />
          </span>
          <span
            class="flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--overlay-soft)]"
            :style="{ color: item.category.accent }"
          >
            <component :is="item.def.icon" :size="13" :stroke-width="2" />
          </span>
          <span class="min-w-0 flex-1 truncate text-[12px] font-medium text-ui-100" :title="item.title">
            {{ item.title }}
          </span>
          <a-tooltip title="定位到画布">
            <button
              type="button"
              class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              @click.stop="graph.requestFocus(item.id)"
            >
              <Crosshair :size="12" />
            </button>
          </a-tooltip>
        </div>

        <!-- 展开内容：名称 + 身份和职责（Markdown 预览 / 双击当前行编辑 / 失焦保存） -->
        <div v-if="expandedIds[item.id]" class="flex flex-col gap-2.5 px-2.5 pb-3 pt-1">
          <!-- 名称 -->
          <section>
            <div class="mb-1 flex items-center justify-between">
              <span class="label-cap">名称</span>
            </div>
            <a-input
              v-model:value="nameDrafts[item.id]"
              size="small"
              placeholder="输入智能体名称…"
              class="rounded-lg text-[11px]"
              @input="onNameInput(item.id)"
              @blur="commitName(item.id)"
              @press-enter="($event.target as HTMLInputElement)?.blur()"
            />
          </section>

          <!-- 身份和职责 -->
          <section>
            <div class="mb-1 flex items-center justify-between">
              <span class="label-cap">身份和职责</span>
            </div>
            <a-textarea
              v-if="editingDescId === item.id"
              :ref="(el: unknown) => setDescEditorRef(item.id, el)"
              v-model:value="descDraft"
              :auto-size="{ minRows: 3, maxRows: 10 }"
              size="small"
              placeholder="输入该智能体的身份和职责…"
              class="rounded-lg text-[11px] leading-relaxed"
              @blur="saveDesc(item.id)"
              @keydown="onDescKeydown($event, item.id)"
            />
            <div
              v-else
              class="min-h-[56px] max-h-[240px] cursor-text overflow-y-auto rounded-lg bg-ui-950/60 px-2.5 py-2 text-[11px] leading-relaxed transition-colors hover:bg-ui-950/90"
              :class="item.agentDescription.trim() ? 'text-ui-200' : 'text-ui-500'"
              title="双击编辑身份和职责"
              @dblclick="startEditDesc(item.id, item.agentDescription, $event)"
            >
              <MarkdownRenderer v-if="item.agentDescription.trim()" :source="item.agentDescription" />
              <span v-else>双击编辑身份和职责</span>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>
