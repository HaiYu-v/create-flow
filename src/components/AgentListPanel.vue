<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { Bot, Check, ChevronRight, Copy, Crosshair, FileText, RefreshCw } from '@lucide/vue'
import MarkdownRenderer from './MarkdownRenderer.vue'
import { CATEGORY_META, NODE_DEFS } from '@/data/nodeDefs'
import { buildTunerModePayload } from '@/mappers/tunerPayload'
import { parseArgumentDag } from '@/utils/argumentDag'
import { extractBoundToolsForNode } from '@/mappers/workflowMapper'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'

const graph = useGraphStore()
const settings = useSettingsStore()
const toast = useToastStore()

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
  if (copyTimer) clearTimeout(copyTimer)
})

// 系统提示词预览弹窗
const previewOpen = ref(false)
const previewLoading = ref(false)
const previewTargetId = ref('')
const previewTargetTitle = ref('')
const previewContent = ref('')
const previewError = ref('')
const previewCopied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

async function loadSystemPromptPreview(nodeId: string) {
  const target = graph.nodes.find((item) => item.id === nodeId)
  if (!target) return

  // 若正在编辑该智能体的身份和职责，先落盘以确保预览拿到最新内容
  if (editingDescId.value === nodeId) {
    saveDesc(nodeId)
  }

  previewTargetId.value = target.id
  previewTargetTitle.value = target.data.title
  previewError.value = ''
  previewLoading.value = true

  try {
    const allBoundTools = extractBoundToolsForNode(graph.nodes, graph.edges, target.id)
    const customPromptTool = allBoundTools.find(
      (t) => t.toolKind === 'system-prompt' && String(t.content ?? '').trim().length > 0,
    )
    if (customPromptTool) {
      previewContent.value = String(customPromptTool.content ?? '').trim()
      return
    }

    const boundTools = allBoundTools.filter((t) => t.toolKind !== 'system-prompt')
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
      throw new Error(data.error || `获取系统提示词失败 (${resp.status})`)
    }
    previewContent.value = data.systemPrompt
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    previewError.value = msg
    toast.push('error', '获取系统提示词失败', msg)
  } finally {
    previewLoading.value = false
  }
}

function openSystemPromptPreview(nodeId: string) {
  previewContent.value = ''
  previewOpen.value = true
  void loadSystemPromptPreview(nodeId)
}

async function copyPreviewPrompt() {
  if (!previewContent.value.trim()) return
  try {
    await navigator.clipboard.writeText(previewContent.value)
    previewCopied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      previewCopied.value = false
    }, 1400)
    toast.push('success', '已复制系统提示词')
  } catch {
    toast.push('error', '复制失败')
  }
}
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
          <!-- 系统提示词 -->
          <section>
            <div class="mb-1 flex items-center justify-between">
              <span class="label-cap">系统提示词</span>
            </div>
            <a-button
              size="small"
              block
              :loading="previewLoading && previewTargetId === item.id"
              class="flex items-center justify-center gap-1.5 rounded-lg text-[11px]"
              @click="openSystemPromptPreview(item.id)"
            >
              <template #icon>
                <span class="flex items-center justify-center">
                  <FileText :size="12" />
                </span>
              </template>
              预览系统提示词
            </a-button>
          </section>
        </div>
      </div>
    </div>

    <!-- 系统提示词预览弹窗 -->
    <a-modal
      :open="previewOpen"
      :width="780"
      centered
      :footer="null"
      destroy-on-close
      :title="`系统提示词 — ${previewTargetTitle}`"
      @cancel="previewOpen = false"
    >
      <div class="flex flex-col gap-2.5 pt-1">
        <!-- 弹窗工具栏 -->
        <div class="flex items-center justify-between gap-2">
          <span class="mono text-[11px] text-ui-500">
            {{ previewContent.trim() ? `${previewContent.trim().length} 字` : '—' }}
          </span>
          <div class="flex items-center gap-1.5">
            <a-button
              size="small"
              :loading="previewLoading"
              class="flex items-center justify-center gap-1 rounded-lg text-[11px]"
              @click="previewTargetId && loadSystemPromptPreview(previewTargetId)"
            >
              <template #icon>
                <span class="flex items-center justify-center">
                  <RefreshCw :size="12" />
                </span>
              </template>
              刷新
            </a-button>
            <a-button
              size="small"
              type="primary"
              :disabled="!previewContent.trim()"
              class="flex items-center justify-center gap-1 rounded-lg text-[11px]"
              @click="copyPreviewPrompt"
            >
              <template #icon>
                <span class="flex items-center justify-center">
                  <Check v-if="previewCopied" :size="12" />
                  <Copy v-else :size="12" />
                </span>
              </template>
              {{ previewCopied ? '已复制' : '复制' }}
            </a-button>
          </div>
        </div>

        <!-- 系统提示词 Markdown 预览区 -->
        <a-spin :spinning="previewLoading">
          <div
            class="min-h-[240px] max-h-[68vh] overflow-y-auto rounded-xl bg-ui-950/70 px-4 py-3 text-[12px] leading-relaxed text-ui-200"
          >
            <div v-if="previewError" class="text-danger">{{ previewError }}</div>
            <MarkdownRenderer v-else-if="previewContent.trim()" :source="previewContent" />
            <div v-else-if="!previewLoading" class="text-ui-500">暂无系统提示词</div>
          </div>
        </a-spin>
      </div>
    </a-modal>
  </div>
</template>
