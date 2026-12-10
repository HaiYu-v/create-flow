<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, ChevronRight, SlidersHorizontal } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { buildManagedToolTreeForAgent, type ManagedToolCategory } from '@/data/agentToolCatalog'
import { NODE_DEFS } from '@/data/nodeDefs'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

const locked = computed(() => props.data.locked === true)

const disabledTools = computed<Set<string>>(() => {
  const raw = String(props.data.widgets?.disabledToolsJson ?? '').trim()
  if (!raw) return new Set()
  try {
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))
    }
  } catch {
    /* ignore */
  }
  return new Set()
})

function saveDisabledTools(next: Set<string>) {
  if (locked.value) return
  graph.updateWidget(props.id, 'disabledToolsJson', JSON.stringify(Array.from(next)))
}

// 查找当前「工具管理」节点所连接的目标智能体节点
const targetAgent = computed(() => {
  const edge = graph.edges.find((e) => {
    if (e.source !== props.id) return false
    const dst = graph.nodes.find((n) => n.id === e.target)
    return Boolean(dst && NODE_DEFS[dst.data.kind]?.isAgentBased)
  })
  if (!edge) return null
  return graph.nodes.find((n) => n.id === edge.target) ?? null
})

// 两层工具树：第一层为工具分类，第二层为具体 tool
const categories = computed<ManagedToolCategory[]>(() => {
  if (!targetAgent.value) return []
  return buildManagedToolTreeForAgent(graph.nodes, graph.edges, targetAgent.value.id)
})

const totalToolCount = computed(() =>
  categories.value.reduce((sum, cat) => sum + cat.tools.length, 0),
)

const enabledToolCount = computed(() =>
  categories.value.reduce(
    (sum, cat) => sum + cat.tools.filter((t) => !disabledTools.value.has(t.name)).length,
    0,
  ),
)

const collapsedKeys = ref<Record<string, boolean>>({})

function toggleCollapse(key: string) {
  collapsedKeys.value = {
    ...collapsedKeys.value,
    [key]: !collapsedKeys.value[key],
  }
}

function isToolChecked(toolName: string): boolean {
  return !disabledTools.value.has(toolName)
}

function toggleTool(toolName: string, checked: boolean) {
  const next = new Set(disabledTools.value)
  if (checked) {
    next.delete(toolName)
  } else {
    next.add(toolName)
  }
  saveDisabledTools(next)
}

function categoryCheckedState(cat: ManagedToolCategory): {
  checked: boolean
  indeterminate: boolean
  enabledCount: number
} {
  const enabledCount = cat.tools.filter((t) => !disabledTools.value.has(t.name)).length
  return {
    checked: enabledCount === cat.tools.length && cat.tools.length > 0,
    indeterminate: enabledCount > 0 && enabledCount < cat.tools.length,
    enabledCount,
  }
}

function toggleCategory(cat: ManagedToolCategory, checked: boolean) {
  const next = new Set(disabledTools.value)
  for (const t of cat.tools) {
    if (checked) {
      next.delete(t.name)
    } else {
      next.add(t.name)
    }
  }
  saveDisabledTools(next)
}

function toggleAll(checked: boolean) {
  if (checked) {
    saveDisabledTools(new Set())
    return
  }
  const all = new Set<string>()
  for (const cat of categories.value) {
    for (const t of cat.tools) all.add(t.name)
  }
  saveDisabledTools(all)
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div
        class="nodrag nopan mt-1.5 flex min-h-0 flex-1 flex-col gap-1.5"
        :class="data.height ? 'min-h-[160px]' : 'h-[300px]'"
        @mousedown.stop
        @wheel.stop
      >
        <!-- 未连接智能体时的空状态 -->
        <div
          v-if="!targetAgent"
          class="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-lg bg-ui-950/60 px-3 py-5 text-center text-[10.5px] text-ui-500"
        >
          <SlidersHorizontal :size="16" class="text-ui-600" />
          <span>连入智能体的「工具」端口后，可勾选管理全部工具</span>
        </div>

        <template v-else>
          <!-- 顶部状态与全选/全不选栏 -->
          <div class="flex shrink-0 items-center justify-between gap-2 rounded-lg bg-ui-950/60 px-2 py-1 text-[10px]">
            <div class="flex min-w-0 items-center gap-1.5">
              <span class="truncate font-medium text-ui-200">{{ targetAgent.data.title }}</span>
              <span class="mono shrink-0 rounded bg-accent/15 px-1.5 py-[1px] text-[9px] text-accent-hi">
                {{ enabledToolCount }}/{{ totalToolCount }}
              </span>
            </div>
            <div v-if="!locked" class="flex shrink-0 items-center gap-1 text-[9.5px]">
              <button
                type="button"
                class="rounded px-1.5 py-0.5 text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click.stop="toggleAll(true)"
              >
                全选
              </button>
              <button
                type="button"
                class="rounded px-1.5 py-0.5 text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click.stop="toggleAll(false)"
              >
                全不选
              </button>
            </div>
          </div>

          <!-- 两层树状工具列表：第一层工具分类，第二层具体 tool -->
          <div class="min-h-0 flex-1 space-y-1 overflow-auto rounded-lg bg-ui-950/60 p-1.5">
            <div
              v-for="cat in categories"
              :key="cat.key"
              class="rounded-md bg-ui-900/50"
            >
              <!-- 第一层：工具分类 -->
              <div class="flex items-center gap-1.5 px-1.5 py-1">
                <button
                  type="button"
                  class="flex size-4 shrink-0 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click.stop="toggleCollapse(cat.key)"
                >
                  <ChevronRight v-if="collapsedKeys[cat.key]" :size="11" />
                  <ChevronDown v-else :size="11" />
                </button>
                <a-checkbox
                  :checked="categoryCheckedState(cat).checked"
                  :indeterminate="categoryCheckedState(cat).indeterminate"
                  :disabled="locked"
                  @change="(e: { target: { checked: boolean } }) => toggleCategory(cat, e.target.checked)"
                />
                <button
                  type="button"
                  class="flex min-w-0 flex-1 items-center justify-between gap-1 text-left"
                  @click.stop="toggleCollapse(cat.key)"
                >
                  <span class="truncate text-[10.5px] font-medium text-ui-200">{{ cat.label }}</span>
                  <span class="mono shrink-0 text-[9px] text-ui-500">
                    {{ categoryCheckedState(cat).enabledCount }}/{{ cat.tools.length }}
                  </span>
                </button>
              </div>

              <!-- 第二层：具体 tool 列表 -->
              <div
                v-if="!collapsedKeys[cat.key]"
                class="space-y-0.5 pb-1 pl-6 pr-2"
              >
                <label
                  v-for="t in cat.tools"
                  :key="t.name"
                  class="flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 transition hover:bg-[var(--overlay-hover)]"
                >
                  <a-checkbox
                    :checked="isToolChecked(t.name)"
                    :disabled="locked"
                    @change="(e: { target: { checked: boolean } }) => toggleTool(t.name, e.target.checked)"
                  />
                  <span
                    class="mono truncate text-[10px]"
                    :class="isToolChecked(t.name) ? 'text-ui-200' : 'text-ui-500 line-through'"
                  >
                    {{ t.name }}
                  </span>
                  <span class="ml-auto shrink-0 text-[9.5px] text-ui-500">{{ t.label }}</span>
                </label>
              </div>
            </div>
          </div>
        </template>
      </div>
    </template>
  </BaseNode>
</template>
