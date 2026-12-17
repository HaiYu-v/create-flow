<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  ArrowRight,
  Bot,
  Braces,
  Check,
  Copy,
  HardDrive,
  Info,
  PanelRightClose,
  TriangleExclamationPoint,
  Waypoints,
  Workflow,
} from '@lucide/vue'
import AgentListPanel from './AgentListPanel.vue'
import MarkdownRenderer from './MarkdownRenderer.vue'
import MediaCachePanel from './MediaCachePanel.vue'
import { CATEGORY_META, NODE_DEFS } from '@/data/nodeDefs'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { StepExecutor } from '@/types/graph'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'

const emit = defineEmits<{ (event: 'open-json'): void }>()

const graph = useGraphStore()
const projects = useProjectStore()
const settings = useSettingsStore()
const toast = useToastStore()

const tab = ref<'node' | 'workflow' | 'agents' | 'cache'>('node')

const node = computed(() => graph.selectedNode)
const def = computed(() => (node.value ? NODE_DEFS[node.value.data.kind] : null))
const category = computed(() => (def.value ? CATEGORY_META[def.value.category] : null))
const isAgentNode = computed(() => def.value?.isAgentBased === true)

// 智能体名称（仅智能体及其派生组件可用，与节点名称双向同步）
const agentNameDraft = ref('')

watch(
  () => [node.value?.id, node.value?.data.title] as const,
  ([id, title], prev) => {
    const prevId = prev?.[0]
    const nextTitle = title ?? ''
    if (id !== prevId || nextTitle !== agentNameDraft.value.trim()) {
      agentNameDraft.value = nextTitle
    }
  },
  { immediate: true },
)

function onAgentNameInput() {
  const id = node.value?.id
  if (!id) return
  const trimmed = agentNameDraft.value.trim()
  if (trimmed) {
    graph.renameNode(id, trimmed)
  }
}

function commitAgentName(targetId?: string) {
  const id = targetId ?? node.value?.id
  if (!id) return
  const targetNode = graph.nodes.find((item) => item.id === id)
  if (!targetNode) return
  const trimmed = agentNameDraft.value.trim()
  if (trimmed) {
    if (trimmed !== targetNode.data.title) {
      graph.renameNode(id, trimmed)
    }
    if (id === node.value?.id) {
      agentNameDraft.value = trimmed
    }
  } else if (id === node.value?.id) {
    agentNameDraft.value = targetNode.data.title
  }
}

// 身份和职责（仅智能体及其派生组件可用，默认为空，双击进入编辑，失焦保存）
const editingAgentDesc = ref(false)
const agentDescDraft = ref('')
const agentDescInputRef = ref<{ focus?: () => void } | null>(null)

const agentDescription = computed(() => String(node.value?.data.widgets?.agentDescription ?? ''))

function startEditAgentDesc(ev?: MouseEvent) {
  if (!node.value) return
  const raw = agentDescription.value
  const offset = raw.trim() ? resolveDblClickOffset(ev, raw) : 0
  agentDescDraft.value = raw
  editingAgentDesc.value = true
  nextTick(() => focusTextareaAtOffset(agentDescInputRef.value, offset))
}

function saveAgentDesc(targetId?: string) {
  if (!editingAgentDesc.value) return
  editingAgentDesc.value = false
  const id = targetId ?? node.value?.id
  if (!id) return
  graph.updateWidget(id, 'agentDescription', agentDescDraft.value.trim())
}

// 内置记忆（默认八行，双击进入编辑，失焦保存）
const editingMemory = ref(false)
const memoryDraft = ref('')
const memoryInputRef = ref<{ focus?: () => void } | null>(null)

const builtinMemory = computed(() => String(node.value?.data.widgets?.builtinMemory ?? ''))

function startEditMemory(ev?: MouseEvent) {
  if (!node.value) return
  const raw = builtinMemory.value
  const offset = raw.trim() ? resolveDblClickOffset(ev, raw) : 0
  memoryDraft.value = raw
  editingMemory.value = true
  nextTick(() => focusTextareaAtOffset(memoryInputRef.value, offset))
}

function saveMemory(targetId?: string) {
  if (!editingMemory.value) return
  editingMemory.value = false
  const id = targetId ?? node.value?.id
  if (!id) return
  graph.updateWidget(id, 'builtinMemory', memoryDraft.value)
}

// 当前会话 ID 与一键复制
const activeSessionId = computed(() => {
  const saved = String(node.value?.data.widgets?.activeSessionId ?? '').trim()
  if (saved) return saved
  const rawCli = String(node.value?.data.widgets?.cliConfigJson ?? '').trim()
  if (rawCli) {
    try {
      const parsedCli = JSON.parse(rawCli) as { sessionId?: unknown }
      if (typeof parsedCli?.sessionId === 'string' && parsedCli.sessionId.trim()) {
        return parsedCli.sessionId.trim()
      }
    } catch {
      /* ignore */
    }
  }
  const raw = String(node.value?.data.widgets?.sessionsJson ?? '').trim()
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed) && parsed[0] && typeof (parsed[0] as { id?: unknown }).id === 'string') {
      return String((parsed[0] as { id: string }).id)
    }
  } catch {
    /* ignore */
  }
  return ''
})

async function copySessionId() {
  if (!activeSessionId.value) return
  try {
    await navigator.clipboard.writeText(activeSessionId.value)
    toast.push('success', '已复制会话 ID')
  } catch {
    toast.push('error', '复制失败')
  }
}

watch(
  () => graph.selectedNodeId,
  (id, prevId) => {
    // 切换选中节点前先落盘尚未失焦保存的编辑内容，避免点击其他节点或画布按钮时丢字
    if (editingAgentDesc.value && prevId) {
      saveAgentDesc(prevId)
    } else {
      editingAgentDesc.value = false
    }
    if (editingMemory.value && prevId) {
      saveMemory(prevId)
    } else {
      editingMemory.value = false
    }
    if (id) tab.value = 'node'
  },
)

const connections = computed(() => {
  if (!node.value || !def.value) return []
  return def.value.inputs.map((port) => {
    const matched = graph.edges
      .filter((item) => item.target === node.value!.id && item.targetHandle === port.id)
      .map((edge) => graph.nodes.find((item) => item.id === edge.source))
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
    return { port, sources: matched }
  })
})

const promptPreview = computed(() =>
  JSON.stringify(graph.plan, null, 2).split('\n').slice(0, 18).join('\n'),
)

const issueCount = computed(() => graph.issueCount)

const health = computed(() => {
  if (graph.nodes.length === 0) return { tone: 'idle' as const, label: '画布为空，先添加节点' }
  if (issueCount.value.errors > 0) {
    return { tone: 'error' as const, label: `${issueCount.value.errors} 个必填输入未连接` }
  }
  return { tone: 'ok' as const, label: '校验通过，可以运行' }
})

function rename(title: string) {
  if (!node.value) return
  graph.renameNode(node.value.id, title)
}

function setExecutor(executor: StepExecutor) {
  if (!node.value) return
  graph.setNodeExecutor(node.value.id, executor)
}
</script>

<template>
  <!-- 右侧属性检查器 -->
  <aside
    v-if="!settings.inspectorCollapsed"
    class="flex w-[318px] shrink-0 flex-col bg-ui-900"
  >
    <!-- 顶部页签与收起按钮 -->
    <div class="flex h-10 shrink-0 items-center gap-1 px-2">
      <div class="flex gap-0.5 rounded-lg bg-ui-950 p-0.5">
        <button
          class="flex h-6 items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors"
          :class="tab === 'node' ? 'bg-ui-750 text-ui-100' : 'text-ui-400 hover:text-ui-200'"
          @click="tab = 'node'"
        >
          <Waypoints :size="11" />
          节点
        </button>
        <button
          class="flex h-6 items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors"
          :class="tab === 'workflow' ? 'bg-ui-750 text-ui-100' : 'text-ui-400 hover:text-ui-200'"
          @click="tab = 'workflow'"
        >
          <Workflow :size="11" />
          工作流
        </button>
        <button
          class="flex h-6 items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors"
          :class="tab === 'agents' ? 'bg-ui-750 text-ui-100' : 'text-ui-400 hover:text-ui-200'"
          @click="tab = 'agents'"
        >
          <Bot :size="11" />
          智能体
        </button>
        <button
          class="flex h-6 items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors"
          :class="tab === 'cache' ? 'bg-ui-750 text-ui-100' : 'text-ui-400 hover:text-ui-200'"
          @click="tab = 'cache'"
        >
          <HardDrive :size="11" />
          缓存
        </button>
      </div>
      <span v-if="tab === 'node'" class="mono ml-auto min-w-0 truncate text-[10px] text-ui-500">ID {{ node?.id ?? '—' }}</span>
      <a-tooltip title="收起属性栏">
        <button
          type="button"
          class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          :class="tab !== 'node' ? 'ml-auto' : ''"
          aria-label="收起属性栏"
          @click="settings.toggleInspector()"
        >
          <PanelRightClose :size="13" />
        </button>
      </a-tooltip>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <!-- ---------- node tab ---------- -->
      <template v-if="tab === 'node'">
        <template v-if="node && def && category">
          <!-- 节点头部：图标与名称 -->
          <div class="px-3 pb-2 pt-3">
            <div class="flex items-center gap-2.5">
              <span
                class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--overlay-soft)]"
                :style="{ color: category.accent }"
              >
                <component :is="def.icon" :size="15" :stroke-width="2" />
              </span>
              <div class="min-w-0 flex-1">
                <input
                  :value="node.data.title"
                  class="w-full rounded-md bg-transparent px-1 py-0.5 text-[13px] font-medium text-ui-100 transition hover:bg-[var(--overlay-soft)] focus:bg-[var(--overlay-soft)] focus:outline-none"
                  spellcheck="false"
                  @change="rename(($event.target as HTMLInputElement).value)"
                />
                <div class="mt-0.5 flex items-center gap-1.5 px-1">
                  <span class="mono text-[9px] text-ui-500">{{ def.typeName }}</span>
                  <span
                    class="rounded px-1 py-[1px] text-[8.5px]"
                    :style="{ background: `${category.accent}1a`, color: category.accent }"
                  >
                    {{ category.label }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-3 px-3 pb-4 pt-1">
            <!-- 1. 组件介绍（Markdown 只读预览，不可修改） -->
            <section>
              <div class="mb-1.5 flex items-center justify-between">
                <span class="label-cap">组件介绍</span>
              </div>
              <div class="max-h-[260px] overflow-y-auto rounded-lg bg-ui-950/60 px-2.5 py-2 text-[11px] leading-relaxed text-ui-300">
                <MarkdownRenderer v-if="def.description?.trim()" :source="def.description" />
                <span v-else class="text-ui-500">暂无组件介绍</span>
              </div>
            </section>

            <!-- 以下四项仅智能体及继承自智能体的组件展示 -->
            <template v-if="isAgentNode">
              <!-- 2. 执行方式 -->
              <section>
                <div class="mb-1.5 flex items-center justify-between">
                  <span class="label-cap">执行方式</span>
                  <span class="mono text-[9px] text-ui-500">
                    {{ (node.data.executor ?? 'auto') === 'agent' ? 'MCP' : 'AUTO' }}
                  </span>
                </div>
                <div class="grid grid-cols-2 gap-0.5 rounded-lg bg-ui-950 p-0.5">
                  <button
                    class="h-7 rounded-md text-[11px] font-medium transition"
                    :class="
                      (node.data.executor ?? 'auto') === 'auto'
                        ? 'bg-ui-750 text-ui-100'
                        : 'text-ui-400 hover:text-ui-200'
                    "
                    @click="setExecutor('auto')"
                  >
                    自动执行
                  </button>
                  <button
                    class="h-7 rounded-md text-[11px] font-medium transition"
                    :class="
                      node.data.executor === 'agent'
                        ? 'bg-ui-750 text-ui-100'
                        : 'text-ui-400 hover:text-ui-200'
                    "
                    @click="setExecutor('agent')"
                  >
                    等待 Agent
                  </button>
                </div>
              </section>

              <!-- 3. 智能体名称（与节点名称保持同步） -->
              <section>
                <div class="mb-1.5 flex items-center justify-between">
                  <span class="label-cap">智能体名称</span>
                </div>
                <a-input
                  v-model:value="agentNameDraft"
                  size="small"
                  placeholder="输入智能体名称…"
                  class="rounded-lg text-[11px]"
                  @input="onAgentNameInput"
                  @blur="commitAgentName()"
                  @press-enter="($event.target as HTMLInputElement)?.blur()"
                />
              </section>

              <!-- 4. 身份和职责（默认为空，双击编辑，失焦保存） -->
              <section>
                <div class="mb-1.5 flex items-center justify-between">
                  <span class="label-cap">身份和职责</span>
                </div>
                <a-textarea
                  v-if="editingAgentDesc"
                  ref="agentDescInputRef"
                  v-model:value="agentDescDraft"
                  :auto-size="{ minRows: 2, maxRows: 5 }"
                  size="small"
                  placeholder="输入该智能体的身份和职责…"
                  class="rounded-lg text-[11px]"
                  @blur="saveAgentDesc()"
                />
                <div
                  v-else
                  class="min-h-[48px] max-h-[220px] cursor-text overflow-y-auto rounded-lg bg-ui-950/60 px-2.5 py-2 text-[11px] leading-relaxed transition hover:bg-ui-950/90"
                  :class="agentDescription.trim() ? 'text-ui-200' : 'text-ui-500'"
                  title="双击编辑身份和职责"
                  @dblclick="startEditAgentDesc"
                >
                  <MarkdownRenderer v-if="agentDescription.trim()" :source="agentDescription" />
                  <span v-else>双击编辑身份和职责</span>
                </div>
              </section>

              <!-- 5. 内置记忆（默认八行，双击编辑，失焦保存） -->
              <section>
                <div class="mb-1.5 flex items-center justify-between">
                  <span class="label-cap">内置记忆</span>
                </div>
                <a-textarea
                  v-if="editingMemory"
                  ref="memoryInputRef"
                  v-model:value="memoryDraft"
                  :rows="8"
                  size="small"
                  placeholder="输入该组件的内置记忆…"
                  class="rounded-lg text-[11px]"
                  @blur="saveMemory()"
                />
                <!-- 内置记忆 Markdown 预览态（双击进入编辑） -->
                <div
                  v-else
                  class="min-h-[144px] max-h-[260px] cursor-text overflow-y-auto rounded-lg bg-ui-950/60 px-2.5 py-2 text-[11px] leading-relaxed transition hover:bg-ui-950/90"
                  :class="builtinMemory.trim() ? 'text-ui-200' : 'text-ui-500'"
                  title="双击编辑内置记忆"
                  @dblclick="startEditMemory"
                >
                  <MarkdownRenderer v-if="builtinMemory.trim()" :source="builtinMemory" />
                  <span v-else>双击编辑内置记忆</span>
                </div>
              </section>
            </template>

            <!-- 4. 当前会话（仅显示会话 ID + 复制图标） -->
            <section>
              <div class="mb-1.5 flex items-center justify-between">
                <span class="label-cap">当前会话</span>
              </div>
              <div
                v-if="activeSessionId"
                class="flex items-center justify-between gap-2 rounded-lg bg-ui-950/60 px-2.5 py-1.5"
              >
                <span class="mono min-w-0 flex-1 truncate text-[10.5px] text-ui-200" :title="activeSessionId">
                  {{ activeSessionId }}
                </span>
                <a-tooltip title="复制会话 ID">
                  <button
                    type="button"
                    class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    @click="copySessionId"
                  >
                    <Copy :size="12" />
                  </button>
                </a-tooltip>
              </div>
              <div v-else class="rounded-lg bg-ui-950/60 px-2.5 py-1.5 text-[10.5px] text-ui-500">
                无
              </div>
            </section>

            <!-- 5. 接入端口 -->
            <section>
              <div class="mb-1.5 flex items-center justify-between">
                <span class="label-cap">接入端口</span>
                <span class="mono text-[9px] text-ui-500">
                  {{ connections.filter((item) => item.sources.length > 0).length }}/{{ connections.length }}
                </span>
              </div>
              <div v-if="connections.length === 0" class="rounded-lg bg-ui-950/60 px-2.5 py-2 text-[10.5px] text-ui-500">
                无接入端口
              </div>
              <div v-else class="flex flex-col gap-1">
                <div
                  v-for="item in connections"
                  :key="item.port.id"
                  class="flex items-center gap-2 rounded-lg bg-ui-950/60 px-2.5 py-1.5"
                >
                  <span
                    class="size-1.5 shrink-0 rounded-full"
                    :style="{
                      background: item.sources.length > 0 ? 'var(--color-success)' : 'var(--color-ui-500)',
                    }"
                  />
                  <span class="text-[10.5px] text-ui-200">{{ item.port.label }}</span>
                  <span class="mono text-[8.5px] text-ui-500">{{ item.port.type }}</span>
                  <span class="ml-auto max-w-[130px] truncate text-[9.5px] text-ui-400">
                    <template v-if="item.sources.length > 0">
                      {{ item.sources.map((s) => s.data.title).join('、') }}
                    </template>
                    <template v-else>未接入</template>
                  </span>
                </div>
              </div>
            </section>
          </div>
        </template>

        <!-- 未选中节点时的空状态 + 全局设置 -->
        <template v-else>
        <div class="p-3">
          <div class="rounded-xl border border-line bg-ui-850/70 p-3">
            <div class="flex items-center gap-2.5">
              <span class="grid size-8 place-items-center rounded-lg bg-[var(--overlay-soft)] text-ui-400">
                <Waypoints :size="15" :stroke-width="1.8" />
              </span>
              <div class="min-w-0 leading-tight">
                <div class="truncate text-[12.5px] font-medium text-ui-100">
                  {{ projects.active?.name ?? '未打开流水线' }}
                </div>
                <div class="mt-1 text-[10px] text-ui-500">未选中节点</div>
              </div>
            </div>

            <div class="mt-3 grid grid-cols-3 gap-1.5 text-center">
              <div
                v-for="item in [
                  { value: graph.stats.nodes, label: '节点' },
                  { value: graph.stats.edges, label: '连线' },
                  { value: graph.stats.outputs, label: '输出' },
                ]"
                :key="item.label"
                class="rounded-lg bg-ui-900 py-2"
              >
                <div class="mono text-[15px] font-medium leading-none text-ui-100">
                  {{ item.value }}
                </div>
                <div class="mt-1 text-[9px] text-ui-500">{{ item.label }}</div>
              </div>
            </div>

            <div
              class="mt-2.5 flex items-center gap-1.5 rounded-lg px-2 py-1.5"
              :class="{
                'bg-danger/[0.08] text-danger': health.tone === 'error',
                'bg-success/[0.08] text-success': health.tone === 'ok',
                'bg-[var(--overlay-soft)] text-ui-400': health.tone === 'idle',
              }"
            >
              <TriangleExclamationPoint v-if="health.tone === 'error'" :size="11" />
              <Check v-else-if="health.tone === 'ok'" :size="11" />
              <Info v-else :size="11" />
              <span class="text-[10px]">{{ health.label }}</span>
            </div>

            <button class="btn mt-3 w-full" @click="tab = 'workflow'">查看工作流详情</button>
          </div>

          <p class="mt-3 px-1 text-[10.5px] leading-relaxed text-ui-500">
            点击画布上的节点查看参数，拖动端口即可连线。
          </p>

          <div class="mt-3 space-y-1">
            <div
              v-for="item in [
                { k: '⌘ ↵', label: '运行工作流' },
                { k: '⌘ E', label: '查看执行计划' },
                { k: 'Del', label: '删除选中节点' },
                { k: 'Space', label: '拖动画布' },
              ]"
              :key="item.k"
              class="flex items-center justify-between rounded-lg border border-line px-2 py-1.5"
            >
              <span class="text-[10.5px] text-ui-400">{{ item.label }}</span>
              <span class="kbd">{{ item.k }}</span>
            </div>
          </div>
        </div>

        <!-- 全局设置（未选中节点时展示） -->
        <section class="px-3 pb-4 pt-1">
          <div class="rounded-xl border border-line bg-ui-850/60 p-3">
            <div class="mb-2.5 flex items-center justify-between">
              <span class="label-cap">全局设置</span>
              <button
                v-if="settings.nodeFontSize !== 14"
                class="text-[10px] text-ui-400 transition hover:text-ui-100"
                @click="settings.nodeFontSize = 14"
              >
                恢复默认
              </button>
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="text-[11px] text-ui-300">节点内容字号</span>
                <span class="mono text-[11px] font-medium text-ui-100">
                  {{ settings.nodeFontSize }}px
                </span>
              </div>
              <div class="flex items-center gap-2">
                <input
                  v-model.number="settings.nodeFontSize"
                  type="range"
                  min="10"
                  max="24"
                  step="1"
                  class="h-1.5 flex-1 cursor-pointer accent-[var(--color-accent)]"
                />
                <input
                  v-model.number="settings.nodeFontSize"
                  type="number"
                  min="10"
                  max="24"
                  step="1"
                  class="field mono h-6 w-12 px-1 text-center text-[10.5px] text-ui-200"
                />
              </div>
            </div>
          </div>
        </section>
        </template>
      </template>

      <!-- ---------- workflow tab ---------- -->
      <template v-else-if="tab === 'workflow'">
        <div class="px-3 py-3">
          <span class="label-cap">工作流名称</span>
          <input
            :value="graph.workflowName"
            class="field mt-1.5 text-[11.5px]"
            spellcheck="false"
            @change="graph.setWorkflowName(($event.target as HTMLInputElement).value)"
          />
        </div>

        <div class="grid grid-cols-2 gap-1.5 px-3 py-1">
          <div class="rounded-lg bg-ui-850/70 px-3 py-2.5">
            <div class="label-cap">节点</div>
            <div class="mono mt-0.5 text-[16px] font-medium text-ui-100">
              {{ graph.stats.nodes }}
            </div>
          </div>
          <div class="rounded-lg bg-ui-850/70 px-3 py-2.5">
            <div class="label-cap">连线</div>
            <div class="mono mt-0.5 text-[16px] font-medium text-ui-100">
              {{ graph.stats.edges }}
            </div>
          </div>
          <div class="rounded-lg bg-ui-850/70 px-3 py-2.5">
            <div class="label-cap">输出节点</div>
            <div class="mono mt-0.5 text-[16px] font-medium text-ui-100">
              {{ graph.stats.outputs }}
            </div>
          </div>
          <div class="rounded-lg bg-ui-850/70 px-3 py-2.5">
            <div class="label-cap">校验</div>
            <div class="mt-1 flex items-center gap-2">
              <span
                class="mono text-[12px]"
                :class="issueCount.errors ? 'text-danger' : 'text-success'"
              >
                {{ issueCount.errors }} 错误
              </span>
              <span class="mono text-[10px] text-ui-400">{{ issueCount.warnings }} 警告</span>
            </div>
          </div>
        </div>

        <section class="px-3 py-3">
          <div class="mb-2 flex items-center justify-between">
            <span class="label-cap">校验结果</span>
            <span class="mono text-[9px] text-ui-500">{{ graph.issues.length }}</span>
          </div>
          <div v-if="graph.issues.length === 0" class="flex items-center gap-2 text-[10.5px] text-success">
            <span class="size-1.5 rounded-full bg-success" />
            全部输入已连接，可以运行。
          </div>
          <div v-else class="space-y-1">
            <button
              v-for="(issue, index) in graph.issues"
              :key="index"
              class="flex w-full items-start gap-2 rounded-md border px-2 py-1.5 text-left transition"
              :class="
                issue.severity === 'error'
                  ? 'border-danger/20 bg-danger/[0.06] hover:border-danger/40'
                  : 'border-line bg-ui-850/60 hover:border-line-strong'
              "
              @click="issue.nodeId && graph.requestFocus(issue.nodeId)"
            >
              <TriangleExclamationPoint
                :size="11"
                class="mt-[1px] shrink-0"
                :class="issue.severity === 'error' ? 'text-danger' : 'text-accent-hi'"
              />
              <span class="text-[10px] leading-relaxed text-ui-200">{{ issue.message }}</span>
              <ArrowRight
                v-if="issue.nodeId"
                :size="10"
                class="ml-auto mt-[2px] shrink-0 text-ui-500"
              />
            </button>
          </div>
        </section>

        <section class="px-3 py-3">
          <div class="mb-2 flex items-center justify-between">
            <span class="label-cap">执行计划预览</span>
            <button
              class="flex items-center gap-1 text-[10px] text-accent-hi transition hover:text-accent-hi"
              @click="emit('open-json')"
            >
              查看完整
              <ArrowRight :size="10" />
            </button>
          </div>
          <pre
            class="max-h-[190px] overflow-hidden rounded-md border border-line bg-ui-950 p-2 font-mono text-[9px] leading-[1.6] text-ui-300"
          >{{ promptPreview }}</pre>
          <div class="mt-3 flex gap-2">
            <button class="btn flex-1" @click="graph.loadExample()">载入示例</button>
            <button class="btn flex-1" @click="graph.clear()">
              <Braces :size="12" />
              清空
            </button>
          </div>
        </section>
      </template>

      <!-- ---------- agents tab ---------- -->
      <AgentListPanel v-else-if="tab === 'agents'" />

      <!-- ---------- cache tab ---------- -->
      <MediaCachePanel v-else />
    </div>
  </aside>
</template>
