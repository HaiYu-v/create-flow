<script setup lang="ts">
import { ref } from 'vue'
import {
  BookOpen,
  Braces,
  ChevronDown,
  ChevronRight,
  Database,
  Globe,
  Lock,
  Terminal,
  Webhook,
  Wrench,
} from '@lucide/vue'
import type { ConnectedReactTool } from '@/composables/useReactNode'
import type { NodeKind } from '@/types/graph'

const props = withDefaults(
  defineProps<{
    tools: ConnectedReactTool[]
    toolBadgeClass: (kind: NodeKind) => string
    getToolNote: (toolNodeId: string) => string
    setToolNote: (toolNodeId: string, note: string) => void
    emptyText?: string
  }>(),
  {
    emptyText: '未连入工具（可连入记忆 / Python / Ego / API / JSON 预览等）',
  },
)

const expanded = ref(true)

function kindLabel(kind: NodeKind): string {
  if (kind === 'agent-memory') return '记忆'
  if (kind === 'python-scripts') return 'Python'
  if (kind === 'ego-skill') return 'Ego'
  if (kind === 'json-preview') return 'JSON 预览'
  if (kind === 'vector-kb') return '知识库'
  if (kind === 'api-request') return 'API'
  return '节点'
}

function onNoteInput(toolId: string, event: Event) {
  props.setToolNote(toolId, (event.target as HTMLInputElement).value)
}
</script>

<template>
  <div class="shrink-0 rounded-lg border border-line/80 bg-ui-950/65 px-2 py-1.5">
    <div class="flex items-center justify-between gap-1 text-[9px]">
      <button
        type="button"
        class="nodrag nopan flex items-center gap-1 text-ui-400 transition hover:text-ui-200"
        @mousedown.stop
        @click.stop="expanded = !expanded"
      >
        <ChevronDown v-if="expanded" :size="10" />
        <ChevronRight v-else :size="10" />
        <span>已连接工具</span>
        <span class="mono rounded bg-[var(--overlay-soft)] px-1 text-[8.5px] text-ui-300">
          {{ tools.length }}
        </span>
      </button>
      <slot name="header-extra" />
    </div>

    <div v-if="expanded" class="mt-1.5">
      <div
        v-if="tools.length === 0"
        class="py-1 text-[9px] text-ui-500/85"
      >
        {{ emptyText }}
      </div>

      <div
        v-else
        class="nodrag nopan flex max-h-[136px] flex-col gap-1 overflow-y-auto"
        @mousedown.stop
        @wheel.stop
      >
        <div
          v-for="t in tools"
          :key="t.id"
          class="flex flex-col gap-1 rounded-md border border-line/70 bg-ui-900/75 px-1.5 py-1"
        >
          <div class="flex items-center justify-between gap-1 text-[9.5px]">
            <div class="flex min-w-0 items-center gap-1">
              <span
                class="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-[1px] text-[8.5px]"
                :class="toolBadgeClass(t.kind)"
              >
                <BookOpen v-if="t.kind === 'agent-memory'" :size="8.5" />
                <Terminal v-else-if="t.kind === 'python-scripts'" :size="8.5" />
                <Globe v-else-if="t.kind === 'ego-skill'" :size="8.5" />
                <Braces v-else-if="t.kind === 'json-preview'" :size="8.5" />
                <Database v-else-if="t.kind === 'vector-kb'" :size="8.5" />
                <Webhook v-else-if="t.kind === 'api-request'" :size="8.5" />
                <Wrench v-else :size="8.5" />
                <span>{{ kindLabel(t.kind) }}</span>
              </span>
              <span class="truncate font-medium text-ui-100" :title="t.name">{{ t.name }}</span>
            </div>
            <Lock
              v-if="t.locked"
              :size="9"
              class="shrink-0 text-warn"
              title="该工具节点已锁定（只读/仅可执行）"
            />
          </div>

          <input
            type="text"
            :value="getToolNote(t.id)"
            placeholder="添加使用备注（指导 AI 何时及如何调用此工具）…"
            class="nodrag nopan field h-[20px] w-full px-1.5 text-[9px] text-ui-200 placeholder:text-ui-600"
            @mousedown.stop
            @input="onNoteInput(t.id, $event)"
          />
        </div>
      </div>
    </div>
  </div>
</template>
