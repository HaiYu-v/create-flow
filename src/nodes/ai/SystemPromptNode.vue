<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Check, Copy, Eraser, Eye, Link2, Pencil, RefreshCw } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import { extractBoundToolsForNode } from '@/mappers/workflowMapper'
import { buildTunerModePayload } from '@/mappers/tunerPayload'
import { parseArgumentDag } from '@/utils/argumentDag'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const toast = useToastStore()

const content = computed({
  get: () => String(props.data.widgets.content ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'content', v),
})

const charCount = computed(() => content.value.trim().length)
const editing = ref(!content.value.trim())
const editorRef = ref<HTMLTextAreaElement | null>(null)

function enterEditMode(ev?: MouseEvent) {
  const offset = ev ? resolveDblClickOffset(ev, content.value) : 0
  editing.value = true
  void nextTick(() => {
    focusTextareaAtOffset(editorRef.value, offset)
  })
}

function exitEditModeOnBlur() {
  if (content.value.trim()) {
    editing.value = false
  }
}

const targetAgent = computed(() => {
  const edge = graph.edges.find((e) => e.source === props.id)
  if (!edge) return null
  return graph.nodes.find((n) => n.id === edge.target) ?? null
})

const syncing = ref(false)
const lastSyncedTargetId = ref('')

async function syncFromTarget(force = false) {
  const target = targetAgent.value
  if (!target) {
    if (force) toast.push('warning', '请先连接到智能体或 ReAct 顶部「工具」口')
    return
  }
  if (!force && content.value.trim()) return

  syncing.value = true
  try {
    const boundTools = extractBoundToolsForNode(graph.nodes, graph.edges, target.id).filter(
      (t) => t.nodeId !== props.id && t.toolKind !== 'system-prompt',
    )
    const requireJsonOutput = graph.edges.some((e) => {
      if (e.source !== target.id) return false
      const dst = graph.nodes.find((n) => n.id === e.target)
      return dst?.data.kind === 'json-preview' && e.targetHandle !== 'visualConfig'
    })
    const resp = await fetch(`${settings.normalizedUrl}/api/agent/system-prompt-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetKind: target.data.kind,
        nodeId: target.id,
        nodeTitle: target.data.title,
        componentIntro: NODE_DEFS[target.data.kind]?.description ?? '',
        agentDescription: String(target.data.widgets?.agentDescription ?? '').trim(),
        builtinMemory: String(target.data.widgets?.builtinMemory ?? '').trim(),
        boundTools,
        requireJsonOutput,
        ...(target.data.kind === 'prompt-tuner'
          ? { tunerMode: buildTunerModePayload(graph.nodes, graph.edges, target.id) }
          : {}),
        ...(target.data.kind === 'argument-dag'
          ? { argumentDagMode: { dag: parseArgumentDag(target.data.widgets?.dagJson) } }
          : {}),
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as { systemPrompt?: string; error?: string }
    if (!resp.ok || typeof data.systemPrompt !== 'string') {
      throw new Error(data.error || `同步失败 (${resp.status})`)
    }
    content.value = data.systemPrompt
    editing.value = false
    lastSyncedTargetId.value = target.id
    if (force) {
      toast.push('success', '已同步系统提示词', `已拉取「${target.data.title}」的完整默认系统提示词`)
    }
  } catch (err) {
    if (force) {
      toast.push('error', '同步系统提示词失败', err instanceof Error ? err.message : String(err))
    }
  } finally {
    syncing.value = false
  }
}

watch(
  () => targetAgent.value?.id ?? '',
  (nextId, prevId) => {
    if (!nextId) {
      lastSyncedTargetId.value = ''
      return
    }
    if (nextId !== prevId && !content.value.trim()) {
      void syncFromTarget(false)
    }
  },
  { immediate: true },
)

const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

async function copyPrompt() {
  if (!content.value.trim()) return
  try {
    await navigator.clipboard.writeText(content.value)
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 1400)
  } catch {
    /* ignore */
  }
}

function clearPrompt() {
  if (!content.value) return
  content.value = ''
  editing.value = true
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部右上角：字数 + 预览/编辑切换 + 重新同步 + 复制 + 清空 -->
    <template #header-actions>
      <div class="nodrag nopan flex items-center gap-1" @mousedown.stop>
        <span class="mono text-[9px] text-ui-500">{{ charCount }} 字</span>
        <button
          v-if="content.trim()"
          type="button"
          class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          :title="editing ? '切换 Markdown 预览' : '编辑源码'"
          @click.stop="editing ? (editing = false) : enterEditMode()"
        >
          <Eye v-if="editing" :size="10.5" />
          <Pencil v-else :size="10.5" />
        </button>
        <button
          type="button"
          class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-sky-300"
          :title="targetAgent ? `重新从「${targetAgent.data.title}」拉取最新系统提示词` : '请先连接到智能体'"
          :disabled="syncing || !targetAgent"
          @click.stop="syncFromTarget(true)"
        >
          <RefreshCw :size="10.5" :class="syncing ? 'animate-spin' : ''" />
        </button>
        <button
          v-if="content.trim()"
          type="button"
          class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          :title="copied ? '已复制' : '复制系统提示词'"
          @click.stop="copyPrompt"
        >
          <Check v-if="copied" :size="10.5" class="text-emerald-400" />
          <Copy v-else :size="10.5" />
        </button>
        <button
          v-if="content.trim()"
          type="button"
          class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-danger"
          title="清空"
          @click.stop="clearPrompt"
        >
          <Eraser :size="10.5" />
        </button>
      </div>
    </template>

    <template #widgets>
      <div class="nodrag nopan mt-2 flex min-h-0 flex-1 flex-col gap-1.5" @mousedown.stop @wheel.stop>
        <!-- 同步目标状态条 -->
        <div
          v-if="targetAgent"
          class="flex shrink-0 items-center justify-between gap-1.5 rounded-lg bg-sky-500/12 px-2 py-1 text-[9.5px] text-sky-300"
        >
          <div class="flex min-w-0 items-center gap-1">
            <span class="flex shrink-0 items-center justify-center">
              <Link2 :size="10" />
            </span>
            <span class="truncate">已同步 · {{ targetAgent.data.title }}</span>
          </div>
          <button
            type="button"
            class="shrink-0 rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] text-sky-200 transition hover:bg-sky-500/30"
            :disabled="syncing"
            @click.stop="syncFromTarget(true)"
          >
            {{ syncing ? '同步中…' : '重新拉取' }}
          </button>
        </div>

        <!-- Markdown 渲染预览区（双击可进入编辑） -->
        <div
          v-if="!editing && content.trim()"
          class="min-h-0 flex-1 select-text overflow-y-auto rounded-lg bg-ui-950/85 px-2.5 py-2 text-[10.5px] leading-relaxed text-ui-200"
          :class="data.height ? 'min-h-[120px]' : 'max-h-[260px] min-h-[160px]'"
          title="双击编辑 Markdown"
          @dblclick.stop="enterEditMode($event)"
        >
          <MarkdownRenderer :source="content" />
        </div>

        <!-- 系统提示词编辑区 -->
        <textarea
          v-else
          ref="editorRef"
          v-model="content"
          :rows="data.height ? undefined : 9"
          placeholder="连上智能体或 ReAct 后自动拉取其默认系统提示词，支持 Markdown 编辑并覆盖…"
          class="field w-full resize-none rounded-lg px-2.5 py-2 font-mono text-[10.5px] leading-relaxed text-ui-100 placeholder:text-ui-500"
          :class="data.height ? 'min-h-[120px] flex-1' : 'min-h-[180px]'"
          @blur="exitEditModeOnBlur"
          @keydown.esc.stop="exitEditModeOnBlur"
        />
      </div>
    </template>
  </BaseNode>
</template>
