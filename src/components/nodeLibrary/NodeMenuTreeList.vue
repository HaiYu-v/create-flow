<script setup lang="ts">
import { ChevronDown, ChevronRight } from '@lucide/vue'
import { isStaticNode } from '@/data/nodeDefs'
import { collectKindsFromTree, type NodeMenuTreeItem } from '@/data/nodeMenuTree'
import type { NodeKind } from '@/types/graph'

defineOptions({ name: 'NodeMenuTreeList' })

const props = withDefaults(
  defineProps<{
    items: NodeMenuTreeItem[]
    depth?: number
    expandedIds: Set<string>
    selectedId: string
    customizedKinds: Set<string>
  }>(),
  { depth: 0 },
)

const emit = defineEmits<{
  (event: 'select', item: NodeMenuTreeItem): void
  (event: 'toggle', id: string): void
}>()

function countLeaves(item: NodeMenuTreeItem): number {
  if (!item.children?.length) return item.kind ? 1 : 0
  return collectKindsFromTree(item.children).length
}

function hasCustomizedInside(item: NodeMenuTreeItem): boolean {
  if (item.kind) return props.customizedKinds.has(item.kind)
  if (!item.children?.length) return false
  return collectKindsFromTree(item.children).some((k: NodeKind) => props.customizedKinds.has(k))
}
</script>

<template>
  <!-- 节点分类递归树列表 -->
  <div class="space-y-0.5">
    <div v-for="item in props.items" :key="item.id">
      <div
        role="button"
        tabindex="0"
        class="group flex h-8 w-full cursor-pointer select-none items-center gap-1.5 rounded-lg pr-2 text-[12px] transition-colors"
        :class="
          props.selectedId === item.id
            ? 'bg-[var(--overlay-hover)] text-ui-100'
            : 'text-ui-300 hover:bg-[var(--overlay-soft)] hover:text-ui-100'
        "
        :style="{ paddingLeft: `${8 + props.depth * 14}px` }"
        @click="emit('select', item)"
        @keydown.enter.prevent="emit('select', item)"
      >
        <!-- 展开/收起箭头 -->
        <button
          v-if="item.children?.length"
          type="button"
          class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 transition hover:text-ui-100"
          @click.stop="emit('toggle', item.id)"
        >
          <ChevronDown v-if="props.expandedIds.has(item.id)" :size="12" />
          <ChevronRight v-else :size="12" />
        </button>
        <span v-else class="size-4 shrink-0" />

        <!-- 节点或目录图标 -->
        <span
          class="flex size-4 shrink-0 items-center justify-center"
          :class="props.selectedId === item.id ? 'text-accent-hi' : 'text-ui-400'"
        >
          <component :is="item.icon" :size="13" />
        </span>

        <!-- 名称 -->
        <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>

        <!-- 已自定义提示词圆点标识 -->
        <span
          v-if="hasCustomizedInside(item)"
          class="size-1.5 shrink-0 rounded-full bg-accent"
          title="包含已自定义提示词"
        />

        <!-- 静态 / 动态节点标识 -->
        <span
          v-if="item.kind && !item.children?.length"
          class="shrink-0 rounded px-1 py-[1px] text-[9.5px] leading-tight"
          :class="
            isStaticNode(item.kind)
              ? 'bg-sky-500/15 text-sky-300'
              : 'bg-amber-500/15 text-amber-300'
          "
        >
          {{ isStaticNode(item.kind) ? '静态' : '动态' }}
        </span>

        <!-- 目录节点数量 -->
        <span
          v-if="item.children?.length"
          class="mono shrink-0 text-[10px] text-ui-500"
        >
          {{ countLeaves(item) }}
        </span>
      </div>

      <!-- 子级菜单 -->
      <NodeMenuTreeList
        v-if="item.children?.length && props.expandedIds.has(item.id)"
        :items="item.children"
        :depth="props.depth + 1"
        :expanded-ids="props.expandedIds"
        :selected-id="props.selectedId"
        :customized-kinds="props.customizedKinds"
        @select="emit('select', $event)"
        @toggle="emit('toggle', $event)"
      />
    </div>
  </div>
</template>
