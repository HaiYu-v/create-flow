<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eraser,
  GitBranch,
  Pause,
  Play,
  RefreshCw,
  XCircle,
} from '@lucide/vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import { triggerFrontendAgentMessage } from '@/composables/useAgentChat'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import { useGoalTaskTreeStore, type GoalTreeNode, type GoalTreeNodeStatus } from '@/stores/useGoalTaskTreeStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const projects = useProjectStore()
const settings = useSettingsStore()
const task = useTaskStore()
const toast = useToastStore()
const goalTree = useGoalTaskTreeStore()

const locked = computed(() => props.data.locked === true)

const goalText = computed({
  get: () => String(props.data.widgets?.goalText ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'goalText', v),
})

const goalActive = computed({
  get: () => props.data.widgets?.goalActive === true || props.data.widgets?.goalActive === 'true',
  set: (v: boolean) => graph.updateWidget(props.id, 'goalActive', v),
})

const goalStatus = computed({
  get: () => String(props.data.widgets?.goalStatus ?? 'idle'),
  set: (v: string) => graph.updateWidget(props.id, 'goalStatus', v),
})

const checkIntervalSec = computed({
  get: () => {
    const n = Number(props.data.widgets?.checkIntervalSec)
    return Number.isFinite(n) && n >= 15 ? Math.round(n) : 30
  },
  set: (v: number) => {
    const n = Number(v)
    graph.updateWidget(props.id, 'checkIntervalSec', Number.isFinite(n) && n >= 15 ? Math.round(n) : 30)
  },
})

const maxStagnantChecks = computed(() => {
  const n = Number(props.data.widgets?.maxStagnantChecks)
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : 3
})

const maxPatrolRounds = computed<number>({
  get: () => {
    const raw = props.data.widgets?.maxPatrolRounds
    if (raw === undefined || raw === null || raw === '') return 0
    const n = Number(raw)
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0
  },
  set: (v: number) => {
    const n = Number(v)
    graph.updateWidget(props.id, 'maxPatrolRounds', Number.isFinite(n) && n >= 0 ? Math.round(n) : 0)
  },
})

const INTERVAL_OPTIONS = [
  { label: '30秒', value: 30 },
  { label: '1分钟', value: 60 },
  { label: '3分钟', value: 180 },
]

const MAX_ROUNDS_OPTIONS = [
  { label: '限10轮', value: 10 },
  { label: '限20轮', value: 20 },
  { label: '限50轮', value: 50 },
  { label: '不限轮', value: 0 },
]

const RELOAD_RESUME_DELAY_SEC = 6

interface PersistedMonitorState {
  active: boolean
  stagnantCount: number
  lastSignature: string
  patrolRounds: number
  updatedAt: number
}

function monitorStorageKey(): string {
  return `createflow.goalMonitor.v1:${props.id}`
}

function readPersistedMonitor(): PersistedMonitorState | null {
  try {
    const raw = localStorage.getItem(monitorStorageKey())
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedMonitorState>
    if (typeof parsed.active !== 'boolean') return null
    return {
      active: parsed.active,
      stagnantCount: Number.isFinite(Number(parsed.stagnantCount)) ? Math.max(0, Number(parsed.stagnantCount)) : 0,
      lastSignature: typeof parsed.lastSignature === 'string' ? parsed.lastSignature : '',
      patrolRounds: Number.isFinite(Number(parsed.patrolRounds)) ? Math.max(0, Number(parsed.patrolRounds)) : 0,
      updatedAt: Number(parsed.updatedAt) || Date.now(),
    }
  } catch {
    return null
  }
}

function savePersistedMonitor(forceActive?: boolean) {
  const activeFlag = typeof forceActive === 'boolean' ? forceActive : goalActive.value
  try {
    const payload: PersistedMonitorState = {
      active: activeFlag,
      stagnantCount,
      lastSignature,
      patrolRounds: patrolRounds.value,
      updatedAt: Date.now(),
    }
    localStorage.setItem(monitorStorageKey(), JSON.stringify(payload))
  } catch {
    /* ignore storage quota */
  }
  graph.updateWidget(props.id, 'stagnantCount', stagnantCount)
  graph.updateWidget(props.id, 'lastSignature', lastSignature)
  graph.updateWidget(props.id, 'patrolRounds', patrolRounds.value)
}

const treeOpen = ref(true)
const expandedTreeNodeIds = ref<Record<string, boolean>>({})
const countdownSec = ref(checkIntervalSec.value)
const lastCheckNote = ref('')
const patrolRounds = ref(
  Number.isFinite(Number(props.data.widgets?.patrolRounds))
    ? Math.max(0, Math.round(Number(props.data.widgets?.patrolRounds)))
    : 0,
)
const resumedFromReload = ref(false)
let unmounted = false
let tickTimer: ReturnType<typeof setInterval> | null = null
let stagnantCount = Number.isFinite(Number(props.data.widgets?.stagnantCount))
  ? Math.max(0, Math.round(Number(props.data.widgets?.stagnantCount)))
  : 0
let lastSignature = String(props.data.widgets?.lastSignature ?? '')

const activeSessionId = computed(() => String(props.data.widgets?.activeSessionId ?? '').trim())
const currentTreeNodes = computed(() => goalTree.nodesForSession(activeSessionId.value))
const currentTreeSignature = computed(() => goalTree.signatureForSession(activeSessionId.value))

interface FlatTreeRow {
  node: GoalTreeNode
  depth: number
}

const flatTreeRows = computed<FlatTreeRow[]>(() => {
  const list = currentTreeNodes.value
  if (list.length === 0) return []
  const idSet = new Set(list.map((n) => n.id))
  const byParent = new Map<string | null, GoalTreeNode[]>()
  for (const n of list) {
    const key = n.parentId && idSet.has(n.parentId) ? n.parentId : null
    const arr = byParent.get(key) ?? []
    arr.push(n)
    byParent.set(key, arr)
  }
  const rows: FlatTreeRow[] = []
  const walk = (pid: string | null, depth: number) => {
    for (const child of byParent.get(pid) ?? []) {
      rows.push({ node: child, depth })
      walk(child.id, depth + 1)
    }
  }
  walk(null, 0)
  return rows
})

function statusMeta(status: GoalTreeNodeStatus): { label: string; cls: string } {
  if (status === 'running') return { label: '运行中', cls: 'bg-accent/15 text-accent-hi' }
  if (status === 'waiting_children') return { label: '等子任务', cls: 'bg-cyan-500/15 text-cyan-300' }
  if (status === 'done') return { label: '完成', cls: 'bg-emerald-500/15 text-emerald-400' }
  if (status === 'error') return { label: '失败', cls: 'bg-danger/15 text-danger' }
  return { label: '已打断', cls: 'bg-amber-500/15 text-amber-300' }
}

function toggleTreeNodeDetail(id: string) {
  expandedTreeNodeIds.value = {
    ...expandedTreeNodeIds.value,
    [id]: !expandedTreeNodeIds.value[id],
  }
}

/** 采集当前画布各节点的精简状态概览，供目标监督智能体参考 */
function buildCanvasNodesSnapshot() {
  return graph.nodes
    .filter((n) => n.id !== props.id && n.data.kind !== 'group')
    .map((n) => {
      const kind = n.data.kind
      const title = n.data.title || n.id
      const state = n.data.state || 'idle'
      let summary = ''
      let detail = ''
      let tableName: string | undefined

      if (kind === 'json-preview') {
        const raw = String(n.data.previewText ?? n.data.outputs?.JSON ?? n.data.outputs?.OUT ?? '').trim()
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as unknown
            if (Array.isArray(parsed)) {
              summary = `共 ${parsed.length} 条记录`
            } else if (parsed && typeof parsed === 'object') {
              const keys = Object.keys(parsed as Record<string, unknown>)
              summary = `JSON 对象（字段：${keys.slice(0, 6).join(', ')}）`
            }
          } catch {
            summary = `文本 ${raw.length} 字`
          }
          detail = raw.slice(0, 8000)
        } else {
          summary = '空'
        }
      } else if (kind === 'task-list') {
        tableName = String(n.data.widgets?.tableName ?? '').trim() || `task-${n.id}`
        summary = `任务表 ${tableName}`
      } else if (kind === 'storyboard' || kind === 'canvas-storyboard') {
        const rawItems = String(n.data.widgets?.items ?? '').trim()
        if (rawItems) {
          try {
            const arr = JSON.parse(rawItems) as Array<{ name?: string; subtitle?: string; mediaUrl?: string }>
            if (Array.isArray(arr)) {
              summary = `共 ${arr.length} 个分镜`
              detail = JSON.stringify(
                arr.map((it, idx) => ({
                  index: idx + 1,
                  name: it.name ?? '',
                  subtitle: (it.subtitle ?? '').slice(0, 80),
                  hasMedia: Boolean(it.mediaUrl),
                })),
                null,
                2,
              ).slice(0, 6000)
            }
          } catch {
            summary = '分镜数据'
          }
        } else {
          summary = '暂无分镜'
        }
      } else if (kind === 'agent-memory') {
        const rawItems = String(n.data.widgets?.items ?? '').trim()
        try {
          const arr = JSON.parse(rawItems || '[]') as Array<{ content?: string }>
          summary = `共 ${Array.isArray(arr) ? arr.length : 0} 条记忆`
          detail = rawItems.slice(0, 4000)
        } catch {
          summary = '记忆'
        }
      } else if (kind === 'text-tree') {
        const rawTree = String(n.data.widgets?.treeJson ?? '').trim()
        summary = rawTree ? `文本树（${rawTree.length} 字符）` : '空'
        detail = rawTree.slice(0, 6000)
      } else if (kind === 'chat-agent') {
        const rawSess = String(n.data.widgets?.sessionsJson ?? '').trim()
        try {
          const sessions = JSON.parse(rawSess || '[]') as Array<{
            id?: string
            title?: string
            messages?: Array<{ role?: string; content?: string }>
          }>
          const activeId = String(n.data.widgets?.activeSessionId ?? '')
          const cur = sessions.find((s) => s.id === activeId) ?? sessions[0]
          const msgs = cur?.messages ?? []
          summary = `当前会话 ${msgs.length} 条消息`
          detail = msgs
            .slice(-6)
            .map((m) => `[${m.role}] ${(m.content ?? '').slice(0, 600)}`)
            .join('\n\n')
        } catch {
          summary = '智能体'
        }
      } else {
        const txt = String(n.data.previewText ?? n.data.outputs?.TEXT ?? n.data.outputs?.OUT ?? '').trim()
        summary = txt ? `输出 ${txt.length} 字` : '无输出'
        detail = txt.slice(0, 4000)
      }

      return {
        id: n.id,
        kind,
        title,
        state,
        summary,
        ...(tableName ? { tableName } : {}),
        ...(detail ? { detail } : {}),
      }
    })
}

function buildGoalExtraPayload() {
  const runningNodes = graph.nodes
    .filter((n) => n.data.kind !== 'goal-agent' && n.data.state === 'running')
    .map((n) => ({
      id: n.id,
      title: n.data.title || n.id,
      kind: n.data.kind,
    }))
  return {
    goalMode: {
      goalText: goalText.value.trim(),
      runningNodes,
      canvasNodes: buildCanvasNodesSnapshot(),
    },
  }
}

function triggerPatrolCheck(manual = false) {
  const nodes = currentTreeNodes.value
  const isReloadResume = !manual && resumedFromReload.value
  const liveRunningNodes = graph.nodes.filter(
    (n) => n.data.kind !== 'goal-agent' && n.data.state === 'running',
  )
  const liveRunningIdSet = new Set(liveRunningNodes.map((n) => n.id))
  const liveRunningLine =
    liveRunningNodes.length > 0
      ? `【当前正在运行的节点】：${liveRunningNodes.map((n) => `「${n.data.title || n.id}」(${n.data.kind})`).join('、')}`
      : '【当前正在运行的节点】：无（所有业务节点均未在运行）'

  // 仅当任务树里进行中的节点在画布上也确实正在运行时，才视为真正进行中（排除异常中断的僵尸状态）
  const hasRealRunningTreeTask = nodes.some(
    (n) =>
      n.toNodeId !== props.id &&
      (n.status === 'running' || n.status === 'waiting_children') &&
      liveRunningIdSet.has(n.toNodeId),
  )
  if (!manual && (task.anyRunning || (hasRealRunningTreeTask && !isReloadResume))) {
    lastCheckNote.value = hasRealRunningTreeTask
      ? '计划表中有任务正在运行，跳过本轮巡检'
      : '有节点运行中，跳过本轮巡检'
    return
  }

  if (!manual) {
    // 防死循环保险丝 1：最大巡检轮次上限
    if (maxPatrolRounds.value > 0 && patrolRounds.value >= maxPatrolRounds.value) {
      goalActive.value = false
      goalStatus.value = 'paused'
      resumedFromReload.value = false
      lastCheckNote.value = `已达到最大循环上限（${maxPatrolRounds.value} 轮），自动暂停`
      savePersistedMonitor()
      toast.push('warning', '目标监工已自动暂停', `已达到最大巡检上限（${maxPatrolRounds.value} 轮）`)
      return
    }

    // 防死循环保险丝 2：连续无新进展次数（持久化跨热重载累计）
    const curSig = currentTreeSignature.value
    if (curSig === lastSignature && nodes.length > 0 && !isReloadResume) {
      stagnantCount += 1
      if (stagnantCount >= maxStagnantChecks.value) {
        goalActive.value = false
        goalStatus.value = 'paused'
        lastCheckNote.value = `连续 ${stagnantCount} 次巡检无新进展，已自动暂停`
        savePersistedMonitor()
        toast.push('warning', '目标监工已自动暂停', `连续 ${stagnantCount} 次巡检无新进展，请人工检查`)
        return
      }
    } else {
      stagnantCount = 0
      lastSignature = curSig
    }
    patrolRounds.value += 1
    savePersistedMonitor()
  } else {
    stagnantCount = 0
    lastSignature = currentTreeSignature.value
    savePersistedMonitor()
  }

  const g = goalText.value.trim()
  let patrolMsg: string
  const reloadNotice = isReloadResume
    ? '【热重载断点续跑】页面刚刚因代码更新热重载恢复，上一轮运行中的任务可能已被打断。请核查最新状态与未完成项并继续推进。\n\n'
    : ''
  if (isReloadResume) {
    resumedFromReload.value = false
  }

  if (nodes.length === 0) {
    // 首次派发：只发计划原文，一字不改
    patrolMsg = [
      `${reloadNotice}${liveRunningLine}`,
      manual ? '[首次启动]' : '[首次巡检]',
      '当前计划表为空，尚未开始执行。请将以下计划原文**一字不改**地转发给对应子智能体（调用 call_node_tool 时必须在 inputs 中传入完整计划原文，严禁空传）：',
      g ? g : '（请以当前会话里用户给出的计划原文为准）',
    ].join('\n\n')
  } else {
    // 后续巡检：只发计划表与未正常完成项；计划表标为进行中但实际不在运行列表的，也视为异常中断项
    const abnormal = nodes.filter(
      (n) =>
        n.status === 'error' ||
        n.status === 'cancelled' ||
        ((n.status === 'running' || n.status === 'waiting_children') &&
          !liveRunningIdSet.has(n.toNodeId)) ||
        (n.status === 'done' && !n.reply?.trim()),
    )
    const planLines = nodes.map((n) => {
      const stale =
        (n.status === 'running' || n.status === 'waiting_children') &&
        !liveRunningIdSet.has(n.toNodeId)
      const stLabel = stale ? `${statusMeta(n.status).label}·实际已停止` : statusMeta(n.status).label
      return `- [${stLabel}] 节点「${n.nodeName || n.toName}」（${n.fromName} → ${n.nodeName || n.toName}）${n.reply ? '（已回复）' : '（无回复）'}`
    })
    if (abnormal.length > 0) {
      const abnormalLines = abnormal.map((n) => {
        const stale =
          (n.status === 'running' || n.status === 'waiting_children') &&
          !liveRunningIdSet.has(n.toNodeId)
        const stLabel = stale ? '异常中断(实际未运行)' : statusMeta(n.status).label
        return `- [${stLabel}] 节点「${n.nodeName || n.toName}」（${n.fromName} → ${n.nodeName || n.toName}，${n.reply ? n.reply.slice(0, 80) : '无回复'}）`
      })
      patrolMsg = [
        `${reloadNotice}${liveRunningLine}`,
        manual ? '[手动巡检]' : '[定时巡检]',
        '当前计划表如下：\n' + planLines.join('\n'),
        '以下任务未正常完成（或实际已停止运行），需要重新触发：\n' + abnormalLines.join('\n'),
        '请将上述未正常完成的计划表情况发给对应子智能体要求重新触发,只告知哪个任务失败,在哪条链路上失败, 不再多进行描述；不要修改原计划，也不要重派已正常完成的任务。',
      ].join('\n\n')
    } else {
      patrolMsg = [
        `${reloadNotice}${liveRunningLine}`,
        manual ? '[手动巡检]' : '[定时巡检]',
        '当前计划表所有任务均已正常完成且有回复：\n' + planLines.join('\n'),
        '请直接根据已有结果判断目标是否达成：如果任务没有完成, 请告知子智能体(只告知哪个任务失败,在哪条链路上失败, 不再多进行描述);已达成请立即调用 finish_goal 结束监工；若持续阻塞需人工介入请调用 pause_goal。',
      ].join('\n\n')
    }
  }

  lastCheckNote.value = isReloadResume
    ? `热重载后已自动续跑（第 ${patrolRounds.value} 轮）`
    : manual
      ? '已发起手动巡检'
      : `已发起第 ${patrolRounds.value} 轮定时巡检`
  triggerFrontendAgentMessage(props.id, patrolMsg)
}

function toggleGoalActive() {
  if (locked.value) return
  if (goalActive.value) {
    stopTimer()
    goalActive.value = false
    resumedFromReload.value = false
    if (goalStatus.value === 'supervising') goalStatus.value = 'paused'
    lastCheckNote.value = '已暂停监工'
    savePersistedMonitor(false)
    projects.flush(true)
    return
  }
  if (!goalText.value.trim()) {
    toast.push('warning', '请先填写目标内容')
    return
  }
  goalActive.value = true
  goalStatus.value = 'supervising'
  resumedFromReload.value = false
  stagnantCount = 0
  patrolRounds.value = 0
  lastSignature = ''
  countdownSec.value = checkIntervalSec.value
  savePersistedMonitor(true)
  projects.flush(true)
  // 启动监工时若画布空闲，立即发起首轮检查推进
  if (!task.anyRunning) {
    triggerPatrolCheck(true)
  } else {
    lastCheckNote.value = '监工已启动，等待当前运行节点完成后巡检'
  }
}

async function handleClearTree() {
  await goalTree.clearSession(settings.normalizedUrl, activeSessionId.value)
  stagnantCount = 0
  patrolRounds.value = 0
  lastSignature = ''
  savePersistedMonitor()
  toast.push('info', '已清空当前会话任务树')
}

function startTimer(initialDelaySec?: number) {
  if (unmounted || !goalActive.value) return
  if (tickTimer) clearInterval(tickTimer)
  countdownSec.value =
    typeof initialDelaySec === 'number' && initialDelaySec > 0
      ? initialDelaySec
      : checkIntervalSec.value
  tickTimer = setInterval(() => {
    if (unmounted || !goalActive.value) {
      stopTimer()
      return
    }
    if (countdownSec.value > 1) {
      countdownSec.value -= 1
      return
    }
    countdownSec.value = checkIntervalSec.value
    triggerPatrolCheck(false)
  }, 1000)
}

function stopTimer() {
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
}

watch(goalActive, (active) => {
  savePersistedMonitor(active)
  projects.flush(true)
  if (active) {
    if (!tickTimer) startTimer()
  } else {
    stopTimer()
    resumedFromReload.value = false
    if (goalStatus.value === 'paused' && !lastCheckNote.value.includes('暂停')) {
      lastCheckNote.value = '已停止监工'
    }
  }
})

watch(activeSessionId, () => {
  stagnantCount = 0
  patrolRounds.value = 0
  lastSignature = currentTreeSignature.value
  expandedTreeNodeIds.value = {}
  savePersistedMonitor()
})

watch(checkIntervalSec, (sec) => {
  if (countdownSec.value > sec) countdownSec.value = sec
})

onMounted(async () => {
  await goalTree.fetchFromServer(settings.normalizedUrl)
  if (unmounted) return
  const stored = readPersistedMonitor()
  if (stored) {
    stagnantCount = stored.stagnantCount
    lastSignature = stored.lastSignature || lastSignature
    patrolRounds.value = stored.patrolRounds
    // 若节点本身已明确处于 paused / completed，绝不允许旧的 localStorage 反向复活监工
    if (goalStatus.value === 'paused' || goalStatus.value === 'completed') {
      if (goalActive.value) goalActive.value = false
      if (stored.active) savePersistedMonitor(false)
    } else if (stored.active && !goalActive.value) {
      goalActive.value = true
      goalStatus.value = 'supervising'
    } else if (!stored.active && goalActive.value) {
      // localStorage 已明确标记关闭（如停止所有工作流后），同步关闭节点状态
      goalActive.value = false
      if (goalStatus.value === 'supervising') goalStatus.value = 'paused'
    }
  }
  if (goalActive.value && !unmounted) {
    // 页面热重载/刷新恢复：给 6 秒短缓冲，方便人工暂停或自动快速续跑
    resumedFromReload.value = true
    lastCheckNote.value = `热重载已恢复监工，${RELOAD_RESUME_DELAY_SEC}s 后自动续跑`
    startTimer(Math.min(RELOAD_RESUME_DELAY_SEC, checkIntervalSec.value))
  }
})

onBeforeUnmount(() => {
  unmounted = true
  stopTimer()
})
</script>

<template>
  <AgentNodeShell :id="id" :data="data" :selected="selected" :show-model-select="false" v-slot="{ model }">
    <div class="nodrag nopan flex min-h-0 flex-1 flex-col gap-1.5" @mousedown.stop>
      <!-- 顶部：目标监督控制栏 -->
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-1 rounded-lg bg-ui-950/70 px-2 py-1 text-[10px]">
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="inline-flex items-center justify-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium transition"
            :class="
              goalActive
                ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                : 'bg-accent text-white hover:opacity-90'
            "
            :disabled="locked"
            @click.stop="toggleGoalActive"
          >
            <Pause v-if="goalActive" :size="10" />
            <Play v-else :size="10" />
            <span>{{ goalActive ? '暂停监工' : '启动监工' }}</span>
          </button>

          <span
            v-if="goalStatus === 'completed'"
            class="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] text-emerald-400"
          >
            <CheckCircle2 :size="9.5" />
            已完成
          </span>
          <span
            v-else-if="goalActive"
            class="mono text-[9.5px]"
            :class="resumedFromReload ? 'text-amber-300' : 'text-ui-400'"
          >
            {{ resumedFromReload ? `续跑 ${countdownSec}s` : `${countdownSec}s 后巡检` }}
            <template v-if="maxPatrolRounds > 0">
              · {{ patrolRounds }}/{{ maxPatrolRounds }}轮
            </template>
          </span>
          <span
            v-else-if="goalStatus === 'paused'"
            class="inline-flex items-center gap-0.5 rounded bg-ui-800 px-1.5 py-0.5 text-[9px] text-ui-400"
          >
            <XCircle :size="9.5" />
            已暂停
          </span>
        </div>

        <div class="flex items-center gap-1">
          <a-select
            v-model:value="checkIntervalSec"
            size="small"
            class="w-[64px]"
            :options="INTERVAL_OPTIONS"
            :disabled="locked"
          />
          <a-select
            v-model:value="maxPatrolRounds"
            size="small"
            class="w-[68px]"
            :options="MAX_ROUNDS_OPTIONS"
            :disabled="locked"
            title="最大自动巡检轮数（防死循环保护）"
          />
          <button
            type="button"
            class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            title="立即巡检一次"
            @click.stop="triggerPatrolCheck(true)"
          >
            <RefreshCw :size="10.5" />
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9.5px] transition"
            :class="treeOpen ? 'bg-accent/15 text-accent-hi' : 'text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'"
            title="展开/收起父子任务树"
            @click.stop="treeOpen = !treeOpen"
          >
            <GitBranch :size="10" />
            <span>任务树 {{ currentTreeNodes.length }}</span>
          </button>
          <button
            v-if="currentTreeNodes.length > 0 && !locked"
            type="button"
            class="flex size-5 items-center justify-center rounded text-ui-500 transition hover:bg-danger/15 hover:text-danger"
            title="清空当前会话任务树"
            @click.stop="handleClearTree"
          >
            <Eraser :size="10" />
          </button>
        </div>
      </div>

      <!-- 目标描述输入框 -->
      <div class="shrink-0">
        <a-textarea
          v-model:value="goalText"
          :auto-size="{ minRows: 2, maxRows: 4 }"
          size="small"
          :disabled="locked"
          placeholder="输入最终目标，例如：完成前 10 个分镜的素材抓取、去水印质检并写入分镜表…"
          class="text-[10.5px]"
        />
        <div v-if="lastCheckNote" class="mt-0.5 truncate px-0.5 text-[9px] text-ui-500">
          {{ lastCheckNote }}
        </div>
      </div>

      <!-- 可折叠父子任务树视图（自动记录父节点派发与子节点回复） -->
      <div
        v-if="treeOpen"
        class="max-h-[150px] shrink-0 overflow-y-auto rounded-lg bg-ui-950/70 p-1.5 text-[9.5px]"
        @wheel.stop
      >
        <div
          v-if="flatTreeRows.length === 0"
          class="py-2 text-center text-[9.5px] text-ui-500"
        >
          暂无任务树记录（父子智能体互发消息后自动生成）
        </div>
        <div v-else class="space-y-1">
          <div
            v-for="row in flatTreeRows"
            :key="row.node.id"
            class="rounded-md bg-ui-900/60 px-1.5 py-1"
            :style="{ marginLeft: `${Math.min(row.depth, 4) * 12}px` }"
          >
            <button
              type="button"
              class="flex w-full items-center gap-1 text-left"
              @click.stop="toggleTreeNodeDetail(row.node.id)"
            >
              <span class="flex size-3.5 shrink-0 items-center justify-center text-ui-500">
                <ChevronDown v-if="expandedTreeNodeIds[row.node.id]" :size="9.5" />
                <ChevronRight v-else :size="9.5" />
              </span>
              <span
                class="shrink-0 rounded px-1 py-[0.5px] text-[8.5px]"
                :class="statusMeta(row.node.status).cls"
              >
                {{ statusMeta(row.node.status).label }}
              </span>
              <span class="shrink-0 font-medium text-ui-200">
                {{
                  row.node.parentId === null && row.node.fromNodeId === row.node.toNodeId
                    ? row.node.toName
                    : `${row.node.fromName} → ${row.node.toName}`
                }}
              </span>
              <span class="min-w-0 flex-1 truncate text-ui-400">
                {{ row.node.task }}
              </span>
            </button>

            <div
              v-if="expandedTreeNodeIds[row.node.id]"
              class="mt-1 space-y-1 pl-4 text-[9px] leading-relaxed"
            >
              <div class="rounded bg-ui-950/80 px-1.5 py-1 text-ui-300">
                <span class="text-ui-500">节点：</span>{{ row.node.nodeName || row.node.toName }}
                <span class="ml-2 text-ui-500">来源：</span>{{ row.node.fromName }}
              </div>
              <div class="rounded bg-ui-950/80 p-1.5 text-ui-300">
                <span class="text-ui-500">派发：</span>{{ row.node.task }}
              </div>
              <div v-if="row.node.reply" class="rounded bg-ui-950/80 p-1.5 text-ui-200">
                <span class="text-emerald-400">回复：</span>{{ row.node.reply }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 智能体多轮对话面板 -->
      <AgentChatPanel
        :node-id="id"
        :node-title="data.title"
        :data="data"
        :model="model"
        :extra-payload="buildGoalExtraPayload"
        placeholder="直接向目标监工对话，或点击上方「启动监工」自动巡检…"
      />
    </div>
  </AgentNodeShell>
</template>
