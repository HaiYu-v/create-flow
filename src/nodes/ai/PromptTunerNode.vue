<script setup lang="ts">
import { computed, ref } from 'vue'
import { GitCommitHorizontal, RotateCcw, Trash2 } from '@lucide/vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

interface PromptVersion {
  id: string
  desc: string
  prompt: string
  at: number
}

interface TunerTarget {
  nodeId: string
  title: string
  kind: string
  promptNodeId?: string
  prompt: string
  agentDescription: string
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const view = ref<'chat' | 'versions'>('chat')

/** 收集接入「工具」口的子智能体及其已连入的系统提示词组件 */
const targets = computed<TunerTarget[]>(() => {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const list: TunerTarget[] = []
  for (const e of graph.edges) {
    if (e.target !== props.id || e.targetHandle !== 'tools') continue
    const child = byId.get(e.source)
    if (!child || !NODE_DEFS[child.data.kind]?.isAgentBased) continue
    if (list.some((t) => t.nodeId === child.id)) continue
    const promptEdge = graph.edges.find(
      (pe) =>
        pe.target === child.id &&
        pe.targetHandle === 'tools' &&
        byId.get(pe.source)?.data.kind === 'system-prompt',
    )
    const promptNode = promptEdge ? byId.get(promptEdge.source) : undefined
    list.push({
      nodeId: child.id,
      title: child.data.title,
      kind: child.data.kind,
      ...(promptNode ? { promptNodeId: promptNode.id } : {}),
      prompt: String(promptNode?.data.widgets?.content ?? ''),
      agentDescription: String(child.data.widgets?.agentDescription ?? ''),
    })
  }
  return list
})

const versionMap = computed<Record<string, PromptVersion[]>>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.versionsJson ?? '{}')) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, PromptVersion[]>)
      : {}
  } catch {
    return {}
  }
})

function saveVersionMap(next: Record<string, PromptVersion[]>) {
  graph.updateWidget(props.id, 'versionsJson', JSON.stringify(next))
}

function currentPrompt(t: TunerTarget): string {
  return t.promptNodeId ? t.prompt : t.agentDescription
}

function isDirty(t: TunerTarget): boolean {
  const list = versionMap.value[t.nodeId] ?? []
  return list.length > 0 && list[list.length - 1].prompt !== currentPrompt(t)
}

function fmtTime(at: number): string {
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

interface TreeItem {
  key: string
  kind: 'child' | 'version' | 'preview'
  title: string
  childId: string
  versionId?: string
  text?: string
  no?: number
  at?: number
  dirty?: boolean
  isLatest?: boolean
  children?: TreeItem[]
  isLeaf?: boolean
  selectable: boolean
}

const treeData = computed<TreeItem[]>(() =>
  targets.value.map((t) => {
    const list = versionMap.value[t.nodeId] ?? []
    return {
      key: `c:${t.nodeId}`,
      kind: 'child' as const,
      title: t.title,
      childId: t.nodeId,
      dirty: isDirty(t),
      selectable: false,
      children: list
        .map((v, i) => ({
          key: `v:${t.nodeId}:${v.id}`,
          kind: 'version' as const,
          title: v.desc,
          childId: t.nodeId,
          versionId: v.id,
          no: i + 1,
          at: v.at,
          isLatest: i === list.length - 1,
          selectable: false,
          children: [
            {
              key: `p:${t.nodeId}:${v.id}`,
              kind: 'preview' as const,
              title: '',
              childId: t.nodeId,
              text: v.prompt,
              isLeaf: true,
              selectable: false,
            },
          ],
        }))
        .reverse(),
    }
  }),
)

const expandedKeys = ref<string[]>([])

// 提交版本：为某个子智能体当前提示词打一个版本
const committingId = ref('')
const commitDesc = ref('')
const committingTarget = computed(() => targets.value.find((t) => t.nodeId === committingId.value))

function startCommit(childId: string) {
  committingId.value = childId
  const list = versionMap.value[childId] ?? []
  commitDesc.value = list.length === 0 ? '初始版本' : ''
}

function submitCommit() {
  const t = committingTarget.value
  const desc = commitDesc.value.trim().replace(/\s+/g, ' ')
  if (!t || !desc) return
  const list = versionMap.value[t.nodeId] ?? []
  if (list.length > 0 && list[list.length - 1].prompt === currentPrompt(t)) {
    toast.push('warning', '没有新的修改', '当前内容与最新版本一致')
    return
  }
  const ver: PromptVersion = {
    id: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    desc,
    prompt: currentPrompt(t),
    at: Date.now(),
  }
  saveVersionMap({ ...versionMap.value, [t.nodeId]: [...list, ver] })
  committingId.value = ''
  commitDesc.value = ''
  toast.push('success', '已提交版本')
}

async function restoreVersion(childId: string, versionId: string) {
  const t = targets.value.find((x) => x.nodeId === childId)
  const ver = (versionMap.value[childId] ?? []).find((v) => v.id === versionId)
  if (!t || !ver) return
  const ok = await confirm.ask({
    title: `用此版本覆盖「${t.title}」？`,
    message: isDirty(t) ? '当前有未提交的修改，覆盖后会丢失。' : '当前系统提示词将被此版本内容覆盖。',
    confirmLabel: '覆盖',
    danger: true,
  })
  if (!ok) return
  if (t.promptNodeId) graph.updateWidget(t.promptNodeId, 'content', ver.prompt)
  else graph.updateWidget(t.nodeId, 'agentDescription', ver.prompt)
  toast.push('success', '已覆盖为所选版本')
}

async function deleteVersion(childId: string, versionId: string) {
  const list = versionMap.value[childId] ?? []
  const ver = list.find((v) => v.id === versionId)
  if (!ver) return
  const ok = await confirm.ask({
    title: '删除这个版本？',
    message: ver.desc,
    confirmLabel: '删除',
    danger: true,
  })
  if (!ok) return
  saveVersionMap({ ...versionMap.value, [childId]: list.filter((v) => v.id !== versionId) })
  toast.push('success', '已删除版本')
}

/** 对话请求携带：子智能体列表 + 全部版本 */
function buildTunerExtraPayload() {
  return { tunerMode: { targets: targets.value, versions: versionMap.value } }
}
</script>

<template>
  <AgentNodeShell :id="id" :data="data" :selected="selected" v-slot="{ model }">
    <div class="nodrag nopan flex h-full min-h-0 flex-col gap-1.5">
      <!-- 视图切换：对话 / 版本管理 -->
      <a-segmented
        v-model:value="view"
        size="small"
        block
        :options="[
          { label: '对话', value: 'chat' },
          { label: '版本管理', value: 'versions' },
        ]"
        @mousedown.stop
      />

      <!-- 提示词调优对话面板 -->
      <div v-show="view === 'chat'" class="min-h-0 flex-1">
        <AgentChatPanel
          :node-id="id"
          :node-title="data.title"
          :data="data"
          :model="model"
          :extra-payload="buildTunerExtraPayload"
        />
      </div>

      <!-- 系统提示词版本管理：子智能体 → 版本 → 预览 -->
      <div v-show="view === 'versions'" class="flex min-h-0 flex-1 flex-col gap-1.5" @wheel.stop>
        <div v-if="targets.length === 0" class="py-6 text-center text-[11px] text-ui-500">
          请先把子智能体连到「工具」口
        </div>
        <a-tree
          v-else
          v-model:expanded-keys="expandedKeys"
          class="min-h-[160px] flex-1 overflow-y-auto rounded-lg bg-ui-950/60 p-1 text-[11px]"
          block-node
          :selectable="false"
          :tree-data="treeData"
        >
          <template #title="item">
            <!-- 子智能体一级节点 -->
            <div v-if="item.kind === 'child'" class="flex items-center justify-between gap-1">
              <span class="min-w-0 flex-1 truncate">
                {{ item.title }}
                <span v-if="item.dirty" class="ml-1 text-[10px] text-warn">有未提交修改</span>
              </span>
              <a-button type="text" size="small" class="flex items-center gap-1" @click.stop="startCommit(item.childId)">
                <GitCommitHorizontal :size="12" />
                提交版本
              </a-button>
            </div>

            <!-- 版本节点 -->
            <div v-else-if="item.kind === 'version'" class="flex items-center justify-between gap-1">
              <span class="min-w-0 flex-1 truncate" :title="item.title">
                <span class="mono text-ui-400">v{{ item.no }}</span>
                {{ item.title }}
                <span class="ml-1 text-[10px] text-ui-500">{{ fmtTime(item.at ?? 0) }}</span>
              </span>
              <a-tooltip title="用此版本覆盖">
                <a-button
                  type="text"
                  size="small"
                  class="flex items-center justify-center"
                  @click.stop="restoreVersion(item.childId, item.versionId ?? '')"
                >
                  <RotateCcw :size="12" />
                </a-button>
              </a-tooltip>
              <a-tooltip title="删除版本">
                <a-button
                  type="text"
                  danger
                  size="small"
                  class="flex items-center justify-center"
                  @click.stop="deleteVersion(item.childId, item.versionId ?? '')"
                >
                  <Trash2 :size="12" />
                </a-button>
              </a-tooltip>
            </div>

            <!-- 版本内容预览 -->
            <pre
              v-else
              class="max-h-[160px] overflow-y-auto whitespace-pre-wrap rounded-lg bg-ui-950/80 px-2 py-1.5 text-[10.5px] leading-relaxed text-ui-200"
              >{{ item.text || '（空）' }}</pre
            >
          </template>
        </a-tree>

        <!-- 提交版本：一句话描述本次修改 -->
        <div v-if="committingTarget" class="flex items-center gap-1.5">
          <a-input
            v-model:value="commitDesc"
            size="small"
            :placeholder="`为「${committingTarget.title}」的版本写一句话说明`"
            @press-enter="submitCommit"
          />
          <a-button size="small" type="primary" :disabled="!commitDesc.trim()" @click="submitCommit">确定</a-button>
          <a-button size="small" @click="committingId = ''">取消</a-button>
        </div>
      </div>
    </div>
  </AgentNodeShell>
</template>
