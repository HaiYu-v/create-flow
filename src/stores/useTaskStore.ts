import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { cancelRun, submitPlan, subscribeRunEvents } from '@/services/cloudApi'
import { isAwaitingOutput, isDynamicNode } from '@/data/nodeDefs'
import { buildTriggerPlan } from '@/mappers/triggerPlan'
import { collectNodeResult, hasNodeResult } from '@/mappers/stepBuilder'
import type { FlowNode, QueuedNodeInput } from '@/types/graph'
import { applyNodeWidgetPatches, bgRunningNodeIds } from '@/composables/useLivePatchEvents'
import { stopAllFrontendAgentChats, triggerFrontendAgentMessage } from '@/composables/useAgentChat'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { TaskProgressEvent } from '@/types/plan'
import { formatClock, formatDuration } from '@/utils/format'
import { extractEmbeddedJson } from '@/utils/extractJson'
import {
  dedupeJsonValueByUniqueKeys,
  normalizeArtifactRefsInJson,
  normalizeArtifactRefsInString,
  parseVisualConfigUniqueKeys,
} from '@/utils/jsonPreviewHelper'

export type TaskStatus = 'idle' | 'running' | 'success' | 'error'
export type LogLevel = 'info' | 'ok' | 'warn' | 'error' | 'run'

export interface LogEntry {
  id: number
  at: string
  level: LogLevel
  text: string
}

export const useTaskStore = defineStore('task', () => {
  const status = ref<TaskStatus>('idle')
  const progress = ref(0)
  const activeNodeId = ref<string | null>(null)
  const startedAt = ref<number | null>(null)
  const finishedAt = ref<number | null>(null)
  const errorMessage = ref<string | null>(null)
  const taskId = ref<string | null>(null)
  const logs = ref<LogEntry[]>([])
  const logOpen = ref(false)

  let runToken = 0
  let logSeq = 0
  let unsubscribe: (() => void) | null = null
  let currentRunLabel: string | null = null
  let queuedRun: { node: FlowNode; item: QueuedNodeInput } | undefined
  const pendingNodes = computed(() => useGraphStore().nodes.filter((node) => isAwaitingOutput(node.data)))

  function pendingOutputLabel(nodes: FlowNode[]) {
    const title = nodes[0].data.title || nodes[0].id
    return nodes.length === 1 ? `「${title}」待输出` : `「${title}」等 ${nodes.length} 个节点待输出`
  }

  const elapsed = computed(() => {
    if (!startedAt.value) return 0
    return (finishedAt.value ?? Date.now()) - startedAt.value
  })

  const waitingCount = computed(() => {
    const graph = useGraphStore()
    return graph.nodes.filter((n) => n.data.state === 'waiting').length
  })

  /** 只要有工作流、智能体、子智能体或 ReAct 等任意节点处于运行态，即视为全局运行中（「目标」节点自身的巡检不计入，否则巡检会把自己拦住） */
  const anyRunning = computed(
    () =>
      status.value === 'running' ||
      useGraphStore().nodes.some(
        (n) => n.data.kind !== 'goal-agent' && n.data.state === 'running',
      ),
  )

  /** 是否有「目标」节点正处于定时监工中 */
  const hasActiveGoalSupervisor = computed(() =>
    useGraphStore().nodes.some(
      (n) =>
        n.data.kind === 'goal-agent' &&
        (n.data.widgets?.goalActive === true || n.data.widgets?.goalActive === 'true'),
    ),
  )

  const statusLabel = computed(() => {
    if (anyRunning.value) {
      return waitingCount.value > 0 ? `等待 Agent (${waitingCount.value})` : '运行中'
    }
    if (pendingNodes.value.length && status.value !== 'error') return pendingOutputLabel(pendingNodes.value)
    switch (status.value) {
      case 'running':
        return waitingCount.value > 0 ? `等待 Agent (${waitingCount.value})` : '运行中'
      case 'success':
        return '执行完成'
      case 'error':
        return '执行失败'
      default:
        return '空闲'
    }
  })

  function closeStream() {
    if (unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }

  function log(level: LogLevel, text: string) {
    logs.value = [...logs.value, { id: ++logSeq, at: formatClock(), level, text }].slice(-200)
  }

  function reset() {
    closeStream()
    runToken += 1
    status.value = 'idle'
    progress.value = 0
    activeNodeId.value = null
    startedAt.value = null
    finishedAt.value = null
    errorMessage.value = null
    taskId.value = null
  }

  function cancel() {
    if (!anyRunning.value && !hasActiveGoalSupervisor.value) return
    const currentId = taskId.value
    const settings = useSettingsStore()
    const graph = useGraphStore()
    closeStream()
    runToken += 1
    restoreQueuedInput()
    if (currentId) {
      void cancelRun(settings.normalizedUrl, currentId)
    }
    // 同步中止所有前端智能体流与后端智能体/子智能体/工作流运行
    stopAllFrontendAgentChats()
    void fetch(`${settings.normalizedUrl}/api/agent/cancel-all`, { method: 'POST' }).catch(() => {})
    bgRunningNodeIds.clear()
    // 同步停止所有处于监工状态的「目标」组件，并同步清除 localStorage 中的监工持久化标记防止重载复活
    let stoppedAnyGoal = false
    for (const node of graph.nodes) {
      if (node.data.kind !== 'goal-agent') continue
      const isGoalOn =
        node.data.widgets?.goalActive === true ||
        node.data.widgets?.goalActive === 'true' ||
        node.data.widgets?.goalStatus === 'supervising'
      if (isGoalOn) {
        graph.updateWidget(node.id, 'goalActive', false)
        if (node.data.widgets?.goalStatus === 'supervising') {
          graph.updateWidget(node.id, 'goalStatus', 'paused')
        }
        stoppedAnyGoal = true
      }
      try {
        const storageKey = `createflow.goalMonitor.v1:${node.id}`
        const raw = localStorage.getItem(storageKey)
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, unknown>
          if (parsed && parsed.active !== false) {
            localStorage.setItem(
              storageKey,
              JSON.stringify({ ...parsed, active: false, updatedAt: Date.now() }),
            )
            stoppedAnyGoal = true
          }
        }
      } catch {
        /* ignore storage error */
      }
    }
    if (stoppedAnyGoal) {
      useProjectStore().flush(true)
    }
    for (const node of graph.nodes) {
      if (node.data.inputQueue?.length) node.data.queuePaused = true
    }
    graph.stopRunningState()
    status.value = 'idle'
    activeNodeId.value = null
    progress.value = 0
    finishedAt.value = Date.now()
    log('warn', '已停止所有运行')
    useToastStore().push('warning', '已停止所有运行')
  }

  function handleEvent(token: number, event: TaskProgressEvent) {
    if (token !== runToken) return
    const graph = useGraphStore()
    const toast = useToastStore()

    if (typeof event.overallProgress === 'number') {
      progress.value = event.overallProgress
    }

    if (event.message) {
      log(event.level ?? 'info', event.message)
    }

    if (event.nodeId && event.queuedSources) {
      // SSE 可能重放事件。按运行 ID、节点和输入快照去重，不依赖本地临时步骤集合。
      const inputKey =
        String(event.runId) + ':' + event.nodeId + ':' + JSON.stringify(event.queuedSources)
      if (!deliveredQueuedInputs.has(inputKey)) {
        deliveredQueuedInputs.add(inputKey)
        if (deliveredQueuedInputs.size > 500) {
          const first = deliveredQueuedInputs.values().next().value
          if (first) deliveredQueuedInputs.delete(first)
        }
        const node = graph.nodes.find((item) => item.id === event.nodeId)
        if (node && !node.data.locked) deliverInput(node, event.queuedSources)
      }
      deferredSteps.delete(event.nodeId)
      return
    }

    if (event.nodeId && activeRunStepIds.has(event.nodeId)) {
      const node = graph.nodes.find((item) => item.id === event.nodeId)
      if (node) {
        if (event.state) node.data.state = event.state
        if (typeof event.progress === 'number') node.data.progress = event.progress
        if (event.assignee !== undefined) node.data.assignee = event.assignee
        if (node.data.locked !== true) {
          let mutated = false
          // 智能体提交表单后，后续进度和最终对话摘要只更新运行状态与预览。
          if (event.outputs && !submittedFormNodes.has(node.id)) {
            if (node.data.kind === 'json-preview') {
              const { uniqueKeys, sourcePath } = parseVisualConfigUniqueKeys(
                String(node.data.widgets?.visualConfig ?? ''),
              )
              const normalizedOutputs = { ...event.outputs }
              for (const k of ['JSON', 'OUT', 'TEXT'] as const) {
                const rawVal = normalizedOutputs[k]
                if (typeof rawVal === 'string' && rawVal.trim()) {
                  const ext = extractEmbeddedJson(rawVal)
                  if (ext.ok) {
                    const deduped = dedupeJsonValueByUniqueKeys(ext.value, uniqueKeys, sourcePath)
                    normalizedOutputs[k] = JSON.stringify(deduped.value, null, 2)
                  }
                }
              }
              node.data.outputs = normalizedOutputs
            } else {
              node.data.outputs = { ...event.outputs }
            }
            // 用当前运行结果覆盖时，同步清理本次未返回的旧预览残留
            if (event.previewUrl === undefined) {
              node.data.preview = undefined
            }
            if (event.previewText === undefined) {
              node.data.previewText = undefined
            }
            mutated = true
          }
          if (event.previewUrl !== undefined) {
            node.data.preview = event.previewUrl
            mutated = true
          }
          if (event.previewText !== undefined) {
            if (node.data.kind === 'json-preview' && event.previewText.trim()) {
              const { uniqueKeys, sourcePath } = parseVisualConfigUniqueKeys(
                String(node.data.widgets?.visualConfig ?? ''),
              )
              const ext = extractEmbeddedJson(event.previewText)
              if (ext.ok) {
                const normalized = normalizeArtifactRefsInJson(ext.value)
                const deduped = dedupeJsonValueByUniqueKeys(normalized, uniqueKeys, sourcePath)
                node.data.previewText = JSON.stringify(deduped.value, null, 2)
              } else {
                node.data.previewText = normalizeArtifactRefsInString(event.previewText)
              }
            } else {
              node.data.previewText = event.previewText
            }
            mutated = true
          }
          if (node.data.kind === 'storyboard' && event.outputs?.ITEMS_JSON) {
            node.data.widgets = { ...node.data.widgets, items: event.outputs.ITEMS_JSON }
            mutated = true
          }
          // 下游已在同一次执行计划内，流式预览和完成事件都只更新本节点。
          if (mutated) graph.touch()
          if (event.outputs?.__SYNC_WIDGETS__) {
            try {
              const patches = JSON.parse(event.outputs.__SYNC_WIDGETS__) as Array<{
                nodeId?: string
                key?: string
                value?: string | number | boolean
              }>
              if (Array.isArray(patches)) {
                applyNodeWidgetPatches(
                  graph,
                  patches
                    .filter((p) => Boolean(p?.nodeId && p.key && p.value !== undefined))
                    .map((p) => ({
                      nodeId: String(p.nodeId),
                      key: String(p.key),
                      value: String(p.value),
                    })),
                )
              }
            } catch {
              /* ignore malformed sync payload */
            }
          }
        }
        if (event.state === 'done' && queuedRun?.node.id === node.id) queuedRun = undefined
        if (event.state === 'done' && !node.data.locked) {
          node.data.awaitingOutput =
            isDynamicNode(node.data.kind) && !submittedFormNodes.has(node.id) && hasNodeResult(node)
        }
        if (event.state === 'error' && event.message) node.data.error = event.message
        if (event.state === 'running') activeNodeId.value = event.nodeId
        if (
          event.state === 'done' ||
          event.outputs !== undefined ||
          event.previewUrl !== undefined ||
          event.previewText !== undefined
        ) {
          useProjectStore().syncActive(graph.toJSON())
        }
      }
    }

    if (event.type === 'done') {
      queuedRun = undefined
      closeStream()
      activeNodeId.value = null
      progress.value = 100
      status.value = 'success'
      finishedAt.value = Date.now()
      useProjectStore().flush()
      // 完成提示只报告本轮实际执行的节点，其他分支的待输出结果留在状态栏。
      const runPending = pendingNodes.value.filter((node) => activeRunStepIds.has(node.id))
      if (runPending.length) {
        toast.push('info', pendingOutputLabel(runPending))
      } else {
        toast.push(
          'success',
          currentRunLabel ? `「${currentRunLabel}」执行完成` : '工作流执行完成',
          `用时 ${formatDuration(elapsed.value)}`,
        )
      }
      currentRunLabel = null
    } else if (event.type === 'error') {
      restoreQueuedInput()
      closeStream()
      activeNodeId.value = null
      status.value = 'error'
      errorMessage.value = event.message ?? '执行失败'
      finishedAt.value = Date.now()
      useProjectStore().flush()
      toast.push(
        'error',
        currentRunLabel ? `「${currentRunLabel}」执行失败` : '工作流执行失败',
        errorMessage.value,
      )
      currentRunLabel = null
    } else if (event.type === 'cancelled') {
      restoreQueuedInput()
      closeStream()
      activeNodeId.value = null
      status.value = 'idle'
      finishedAt.value = Date.now()
      useProjectStore().flush()
      currentRunLabel = null
    }
  }

  function restoreQueuedInput() {
    if (!queuedRun) return
    const { node, item } = queuedRun
    queuedRun = undefined
    node.data.inputQueue = [item, ...(node.data.inputQueue ?? [])]
    node.data.queuePaused = true
    graphStore.touch()
  }

  function run() {
    if (anyRunning.value) {
      cancel()
      return
    }
    return execute()
  }

  function runFromNode(nodeId: string) {
    return execute(nodeId)
  }

  function releaseOutput(nodeId: string, source: 'manual' | 'submit_output_form' = 'manual') {
    const graph = useGraphStore()
    const node = graph.nodes.find((item) => item.id === nodeId)
    if (!node || node.data.locked) return
    const form = source === 'submit_output_form'
    const busy = node.data.state === 'running' || node.data.state === 'waiting'
    if (!form && (busy || node.data.state === 'error')) return
    const outputs = collectNodeResult(node)
    if (!hasNodeResult(node, outputs)) {
      useToastStore().push('info', '还没有可输出的结果')
      return
    }
    if (isDynamicNode(node.data.kind)) {
      node.data.releasedOutputs = outputs
      node.data.awaitingOutput = false
    } else {
      node.data.outputs = outputs
    }
    if (node.data.kind === 'text-input') node.data.previewText = outputs.TEXT
    if (form && status.value === 'running' && activeRunStepIds.has(nodeId)) {
      submittedFormNodes.add(nodeId)
    }
    // 表单可以在对话中途多次提交，下一条输入仍需等当前对话结束。
    if (!busy) {
      node.data.state = 'done'
      node.data.progress = 100
    }
    graph.propagateStaticFrom([nodeId], { triggerAsync: true, release: true })
    graph.touch()
    log('ok', '已输出「' + node.data.title + '」')
  }

  async function execute(nodeId?: string, queued?: QueuedNodeInput) {
    const graph = useGraphStore()
    const settings = useSettingsStore()
    const toast = useToastStore()
    if (status.value === 'running') {
      toast.push('info', '已有任务正在运行', '请等待完成或先取消')
      return
    }
    if (!graph.nodes.length) {
      toast.push('warning', '画布是空的', '先添加一个节点')
      return
    }
    const issue = graph.issues.find((item) => item.severity === 'error')
    if (issue) {
      restoreQueuedInput()
      toast.push('error', '工作流存在错误', issue.message)
      return
    }
    const nodeMap = new Map(graph.nodes.map((node) => [node.id, node]))
    const target = nodeId ? nodeMap.get(nodeId) : undefined
    if (target?.data.locked) {
      toast.push('info', '请先解锁节点')
      return
    }
    const subPlan = buildTriggerPlan(graph.plan, graph.nodes, nodeId, queued?.sources)
    if (!subPlan.steps.length) {
      queuedRun = undefined
      if (!queued) toast.push('info', '请先让上游节点输出')
      return
    }
    if (!nodeId) logs.value = []
    const label = target?.data.title
    if (label) subPlan.name += ' · ' + label

    // 重置即将重跑的非缓存节点状态，并清空旧数据（仅开启缓存模式的 JSON 预览保留已有数据）
    for (const s of subPlan.steps) {
      if (s.snapshot || s.deferInput) continue
      const node = nodeMap.get(s.id)
      if (!node) continue
      node.data.state = 'idle'
      node.data.progress = 0
      node.data.assignee = undefined
      node.data.error = undefined
      node.data.elapsedMs = undefined
      node.data.awaitingOutput = false
      if (!(node.data.kind === 'json-preview' && node.data.widgets?.cacheMode === true)) {
        node.data.outputs = undefined
        node.data.preview = undefined
        node.data.previewText = undefined
      }
    }

    closeStream()
    errorMessage.value = null
    finishedAt.value = null
    startedAt.value = Date.now()
    progress.value = 0

    const token = ++runToken
    currentRunLabel = label ?? null
    activeRunStepIds.clear()
    submittedFormNodes.clear()
    deferredSteps.clear()
    for (const step of subPlan.steps) {
      if (step.deferInput) deferredSteps.add(step.id)
      else if (!step.snapshot) activeRunStepIds.add(step.id)
    }
    taskId.value = null
    status.value = 'running'
    log('info', label ? '触发「' + label + '」' : '运行工作流')

    try {
      const result = await submitPlan(settings.normalizedUrl, subPlan)
      if (token !== runToken) return
      taskId.value = result.taskId
      settings.serverOnline = true

      unsubscribe = subscribeRunEvents(
        settings.normalizedUrl,
        result.taskId,
        (event) => handleEvent(token, event),
        () => {
          if (token !== runToken || status.value !== 'running') return
          log('warn', '事件流连接中断，等待重连…')
        },
      )
    } catch (error) {
      if (token !== runToken) return
      restoreQueuedInput()
      settings.serverOnline = false
      status.value = 'error'
      errorMessage.value = error instanceof Error ? error.message : String(error)
      finishedAt.value = Date.now()
      log('error', errorMessage.value)
      toast.push('error', '执行失败', errorMessage.value)
    }
  }

  const graphStore = useGraphStore()
  const activeRunStepIds = new Set<string>()
  const submittedFormNodes = new Set<string>()
  const deferredSteps = new Set<string>()
  const deliveredQueuedInputs = new Set<string>()

  function sendAgentInput(nodeId: string, sources: QueuedNodeInput['sources']) {
    const content = Object.values(sources)
      .flatMap((ports) => Object.values(ports))
      .map((value) => value.trim())
      .filter(Boolean)
      .join('\n\n')
    if (content) triggerFrontendAgentMessage(nodeId, content, { workflowInput: true })
  }

  function deliverInput(node: FlowNode, sources: QueuedNodeInput['sources']) {
    const agent = node.data.kind === 'agent' || node.data.kind === 'chat-agent'
    if (agent && !isAwaitingOutput(node.data) && !node.data.inputQueue?.length) {
      sendAgentInput(node.id, sources)
      return
    }
    const ids = Object.keys(sources)
    if (!ids.length) return
    const labels = ids.map((id) => graphStore.nodes.find((item) => item.id === id)?.data.title || id)
    const value = Object.values(sources[ids[0]])[0] ?? ''
    const item: QueuedNodeInput = {
      id: globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2),
      sourceLabel: labels.join('、'),
      preview: value.replace(/\s+/g, ' ').slice(0, 120),
      sources,
    }
    node.data.inputQueue = [...(node.data.inputQueue ?? []), item]
    graphStore.touch()
  }

  function removeQueuedInput(nodeId: string, itemId?: string) {
    const node = graphStore.nodes.find((item) => item.id === nodeId)
    if (!node) return
    node.data.inputQueue = itemId ? node.data.inputQueue?.filter((item) => item.id !== itemId) : []
    if (!node.data.inputQueue?.length) node.data.queuePaused = false
    graphStore.touch()
  }

  function resumeQueue(nodeId: string) {
    const node = graphStore.nodes.find((item) => item.id === nodeId)
    if (!node) return
    node.data.queuePaused = false
    graphStore.touch()
  }

  graphStore.registerInputRunner((triggers) => {
    const byId = new Map(graphStore.nodes.map((node) => [node.id, node]))
    for (const { targetNodeId, sources } of triggers) {
      const target = byId.get(targetNodeId)
      if (!target || target.data.locked) continue
      const alreadyPlanned = activeRunStepIds.has(target.id) || deferredSteps.has(target.id)
      const fromPlan = Object.keys(sources).every((id) => activeRunStepIds.has(id))
      if (status.value === 'running' && alreadyPlanned && fromPlan) continue
      deliverInput(target, sources)
    }
  })

  // 每次只消费队首。动态节点处理完一条后，必须等用户输出，其他分支仍可继续。
  const nextInput = computed(() => {
    if (status.value === 'running') return
    for (const node of graphStore.nodes) {
      const data = node.data
      const item = data.inputQueue?.[0]
      if (!item || data.queuePaused || data.locked || isAwaitingOutput(data)) continue
      if (data.state === 'running' || data.state === 'waiting') continue
      return { node, item }
    }
  })

  watch(nextInput, (next) => {
    if (!next) return
    const { node, item } = next
    removeQueuedInput(node.id, item.id)
    if (node.data.kind === 'agent' || node.data.kind === 'chat-agent') {
      sendAgentInput(node.id, item.sources)
      return
    }
    queuedRun = { node, item }
    void execute(node.id, item)
  })

  return {
    status,
    progress,
    activeNodeId,
    startedAt,
    finishedAt,
    errorMessage,
    taskId,
    logs,
    logOpen,
    elapsed,
    waitingCount,
    anyRunning,
    hasActiveGoalSupervisor,
    statusLabel,
    removeQueuedInput,
    resumeQueue,
    log,
    run,
    runFromNode,
    releaseOutput,
    cancel,
    reset,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTaskStore, import.meta.hot))
}
