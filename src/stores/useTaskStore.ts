import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { executeWorkflow, type Sources } from '@/runtime/workflowRuntime'
import { handleWorkflowRequest, type WorkflowRequest } from '@/runtime/workflowRequests'
import { executeNode } from '@/runtime/nodeExecutor'
import { generateImages } from '@/runtime/mediaGeneration'
import { followNodeJob, type NodeResult } from '@/runtime/nodeJob'
import { latestRun, recordRun } from '@/services/projectRepository'
import { outputPortLabel } from '@/mappers/portResolver'
import { isAwaitingOutput, isDynamicNode } from '@/data/nodeDefs'
import { buildTriggerPlan } from '@/mappers/triggerPlan'
import { collectNodeResult, hasNodeResult } from '@/mappers/stepBuilder'
import type { FlowNode, QueuedNodeInput } from '@/types/graph'
import { applyNodeWidgetPatches, bgRunningNodeIds, type LiveWidgetPatch } from '@/composables/useLivePatchEvents'
import { stopAllFrontendAgentChats } from '@/composables/useAgentChat'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { TaskProgressEvent } from '@/types/plan'
import { formatClock, formatDuration } from '@/utils/format'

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

  let currentRun: AbortController | undefined
  let logSeq = 0
  let dispatchRelease: ((id: string) => void) | undefined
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

  function log(level: LogLevel, text: string) {
    logs.value = [...logs.value, { id: ++logSeq, at: formatClock(), level, text }].slice(-200)
  }

  function saveHistory() {
    if (!taskId.value || !startedAt.value) return
    recordRun(useSettingsStore().normalizedUrl, useProjectStore().activeId, {
      id: taskId.value, startedAt: startedAt.value, finishedAt: finishedAt.value ?? Date.now(),
      status: status.value === 'idle' ? 'cancelled' : status.value,
      logs: logs.value.slice(-200),
    })
  }

  function reset() {
    dispatchRelease = undefined
    currentRun?.abort('detach')
    currentRun = undefined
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
    const graph = useGraphStore()
    dispatchRelease = undefined
    currentRun?.abort()
    currentRun = undefined
    for (const node of graph.nodes) {
      retainInput(node)
      if (node.data.outputs?.__HUMAN_REVIEW__) delete node.data.outputs.__HUMAN_REVIEW__
      node.data.jobId = undefined
      node.data.jobInputId = undefined
      node.data.jobBatchId = undefined
      node.data.imageJobIds = undefined
    }
    // 同步中止所有前端智能体流与后端智能体/子智能体/工作流运行
    stopAllFrontendAgentChats()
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
    graph.touch()
    status.value = 'idle'
    activeNodeId.value = null
    progress.value = 0
    finishedAt.value = Date.now()
    log('warn', '已停止所有运行')
    saveHistory()
    useProjectStore().flush()
    useToastStore().push('warning', '已停止所有运行')
  }

  function applyJobUpdate(node: FlowNode, event: TaskProgressEvent) {
    const data = node.data
    if (event.state) data.state = event.state
    if (event.progress !== undefined) data.progress = event.progress
    if (event.assignee !== undefined) data.assignee = event.assignee
    if (event.previewText !== undefined) data.previewText = event.previewText
    if (event.previewUrl !== undefined) data.preview = event.previewUrl
    if (event.message) log(event.level ?? 'info', event.message)
    if (event.outputs) {
      data.outputs = event.outputs.__HUMAN_REVIEW__ ? { ...event.outputs } : { ...data.outputs, ...event.outputs }
      applyWidgetUpdates(event.outputs)
    }
    if (event.state === 'waiting') graphStore.touch()
  }

  function applyWidgetUpdates(outputs: Record<string, string>) {
    if (!outputs.__SYNC_WIDGETS__) return
    try {
      const patches = JSON.parse(outputs.__SYNC_WIDGETS__) as LiveWidgetPatch[]
      if (Array.isArray(patches)) applyNodeWidgetPatches(graphStore, patches)
    } catch {
      log('warn', '节点返回的更新内容无效')
    }
  }

  function completeNode(node: FlowNode, result: NodeResult) {
    const data = node.data
    const outputs = { ...result.outputs }
    for (const port of result.inactivePorts ?? []) delete outputs[port]
    data.outputs = data.kind === 'agent' ? { ...data.outputs, ...outputs } : outputs
    data.preview = result.previewUrl
    data.previewText = result.previewText
    if (data.kind === 'storyboard' && outputs.ITEMS_JSON) {
      data.widgets = { ...data.widgets, items: outputs.ITEMS_JSON }
    }
    applyWidgetUpdates(outputs)
    data.awaitingOutput = isDynamicNode(data.kind) && hasNodeResult(node)
    data.state = 'done'
    data.progress = 100
    data.jobId = undefined
    data.jobInputId = undefined
    data.jobBatchId = undefined
    data.imageJobIds = undefined
    graphStore.touch()
    return { ...result, outputs }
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
    const node = graphStore.nodes.find((item) => item.id === nodeId)
    if (!node || node.data.locked) return
    const busy = node.data.state === 'running' || node.data.state === 'waiting'
    if (source === 'manual' && (busy || node.data.state === 'error')) return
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
    if (!busy) {
      node.data.state = 'done'
      node.data.progress = 100
    }
    graphStore.propagateStaticFrom([nodeId], { triggerAsync: true, release: true })
    graphStore.touch()
    log('ok', '已输出「' + node.data.title + '」')
  }

  const graphStore = useGraphStore()

  function snapshotInput(sources: Sources, id = runtimeId()) {
    const ids = Object.keys(sources)
    if (!ids.length) return
    const labels = ids.map((id) => graphStore.nodes.find((item) => item.id === id)?.data.title || id)
    const value = Object.values(sources[ids[0]])[0] ?? ''
    const item: QueuedNodeInput = {
      id,
      sourceLabel: labels.join('、'),
      preview: value.replace(/\s+/g, ' ').slice(0, 120),
      sources,
    }
    return item
  }

  function enqueueInput(node: FlowNode, sources: Sources, id = runtimeId()) {
    const item = snapshotInput(sources, id)
    if (!item) return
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

  function pauseQueue(nodeId: string) {
    const node = graphStore.nodes.find((item) => item.id === nodeId)
    if (!node) return
    node.data.queuePaused = true
    graphStore.touch()
  }

  function resumeQueue(nodeId: string) {
    const node = graphStore.nodes.find((item) => item.id === nodeId)
    if (!node) return
    node.data.queuePaused = false
    graphStore.touch()
  }

  graphStore.registerInputRunner((triggers) => {
    const batchId = runtimeId()
    for (const { targetNodeId, sources } of triggers) {
      const node = graphStore.nodes.find((item) => item.id === targetNodeId)
      if (node && !node.data.locked) enqueueInput(node, sources, batchId)
    }
    dispatchRelease?.(batchId)
  })

  function runtimeId() {
    return globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2)
  }

  function jobCallbacks(node: FlowNode, signal: AbortSignal, inputId?: string, batchId?: string) {
    return {
      signal,
      started(id: string, index?: number) {
        if (signal.aborted) return
        if (index !== undefined) node.data.imageJobIds = { ...node.data.imageJobIds, [index]: id }
        node.data.jobId = id
        node.data.jobInputId = inputId
        node.data.jobBatchId = batchId
        graphStore.touch()
        useProjectStore().flush()
      },
      update(event: TaskProgressEvent) {
        if (!signal.aborted && !node.data.locked) applyJobUpdate(node, event)
      },
    }
  }

  function retainInput(node: FlowNode) {
    const input = node.data.activeInput
    if (!input) return
    if (!node.data.inputQueue?.some((item) => item.id === input.id)) {
      node.data.inputQueue = [input, ...(node.data.inputQueue ?? [])]
    }
    node.data.activeInput = undefined
    node.data.queuePaused = true
  }

  function markFailed(node: FlowNode, message: string) {
    node.data.state = 'error'
    if (node.data.outputs?.__HUMAN_REVIEW__) delete node.data.outputs.__HUMAN_REVIEW__
    node.data.error = message
    retainInput(node)
    node.data.jobId = undefined
    node.data.jobInputId = undefined
    node.data.jobBatchId = undefined
    node.data.imageJobIds = undefined
    if (node.data.inputQueue?.length) node.data.queuePaused = true
    log('error', '「' + node.data.title + '」' + message)
    graphStore.touch()
  }

  let requests = Promise.resolve()
  function acceptWorkflow(id: string) {
    requests = requests.then(() => handleWorkflowRequest(useSettingsStore().normalizedUrl, id, async (projectId, request) => {
      if (anyRunning.value) throw new Error('已有任务正在运行')
      const projects = useProjectStore()
      await projects.select(projectId)
      request.controller.signal.throwIfAborted()
      if (projects.activeId !== projectId || projects.tabLoading) throw new Error('工作流加载失败')
      await execute(undefined, undefined, request)
    })).catch((error) => { log('error', String(error)) })
  }

  async function execute(nodeId?: string, queued?: QueuedNodeInput, request?: WorkflowRequest) {
    const graph = graphStore
    const toast = useToastStore()
    if (status.value === 'running') {
      if (request) throw new Error('已有任务正在运行')
      toast.push('info', '已有任务正在运行')
      return
    }
    if (!graph.nodes.length) {
      if (request) throw new Error('画布是空的')
      toast.push('warning', '画布是空的')
      return
    }
    const issue = graph.issues.find((item) => item.severity === 'error')
    if (issue) {
      if (queued && nodeId) {
        const target = graph.nodes.find((item) => item.id === nodeId)
        if (target) target.data.queuePaused = true
      }
      if (request) throw new Error(issue.message)
      toast.push('error', '工作流存在错误', issue.message)
      return
    }
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
    const target = nodeId ? nodes.get(nodeId) : undefined
    if (nodeId && (!target || target.data.locked)) return
    function prepare(targetId?: string, batchId?: string) {
      const batch = batchId ? new Map<string, Sources>() : undefined
      if (batch) {
        for (const { id, data } of graph.nodes) {
          const head = data.inputQueue?.[0]
          if (head && head.id === batchId && canConsume(data)) batch.set(id, head.sources)
        }
      }
      const plan = buildTriggerPlan(graph.plan, graph.nodes, targetId, batch)
      for (const id of batch?.keys() ?? []) {
        if (!plan.steps.some((step) => step.id === id && !step.snapshot)) removeQueuedInput(id, batchId)
      }
      return { plan, batch, batchId: batchId ?? runtimeId() }
    }
    const initial = prepare(nodeId, queued?.id)
    const { plan } = initial
    if (!plan.steps.length) {
      if (request) throw new Error('没有可执行的节点')
      if (queued && nodeId) removeQueuedInput(nodeId, queued.id)
      else toast.push('info', '请先让上游节点输出')
      return
    }
    if (!nodeId) logs.value = []
    const label = target?.data.title ?? graph.workflowName
    const controller = request?.controller ?? new AbortController()
    const signal = controller.signal
    request?.report({ type: 'started' }, plan)
    currentRun = controller
    taskId.value = request?.id ?? runtimeId()
    startedAt.value = Date.now()
    finishedAt.value = null
    progress.value = 0
    errorMessage.value = null
    status.value = 'running'
    log('info', '触发「' + label + '」')
    const completed = new Set<string>()
    const baseUrl = useSettingsStore().normalizedUrl
    const edges = [...graph.edges]
    const graphNodes = [...graph.nodes]
    function runBatch({ plan, batch, batchId }: ReturnType<typeof prepare>) {
      return executeWorkflow(plan, signal, {
        async execute(step, input) {
          const node = nodes.get(step.id)
          if (!node || !graph.nodes.includes(node) || node.data.locked) return
          const data = node.data
          const isQueueHead = batch?.has(node.id)
          if (isAwaitingOutput(data) || data.state === 'running' || data.state === 'waiting' ||
              (!isQueueHead && data.inputQueue?.length)) {
            enqueueInput(node, input.sources)
            return
          }
          const start = Date.now()
          activeNodeId.value = node.id
          data.activeInput = isQueueHead ? data.inputQueue?.[0] : snapshotInput(input.sources)
          data.state = 'running'
          graph.touch()
          data.error = undefined
          data.assignee = undefined
          data.progress = 0
          request?.report({ type: 'step', nodeId: node.id, state: 'running' })
          log('run', '开始「' + data.title + '」')
          const result = await executeNode(node, step, input, {
            ...jobCallbacks(node, signal, data.activeInput?.id, batchId),
            parentRunId: request?.id, baseUrl, workflowName: plan.name, nodes: graphNodes, edges,
          })
          signal.throwIfAborted()
          if (!graph.nodes.includes(node)) return
          if (isQueueHead) removeQueuedInput(node.id, batchId)
          data.activeInput = undefined
          data.elapsedMs = Date.now() - start
          completed.add(node.id)
          if (data.locked) {
            data.state = 'idle'
            data.jobId = undefined
            data.jobInputId = undefined
            data.jobBatchId = undefined
            data.imageJobIds = undefined
            return
          }
          const output = result ? completeNode(node, result) : undefined
          data.progress = 100
          graph.touch()
          request?.report({ type: 'step', nodeId: node.id, state: 'done', progress: 100, outputs: data.outputs })
          log('ok', '完成「' + data.title + '」')
          if (step.type === 'judge' && output) {
            for (const edge of edges) {
              if (edge.source !== node.id || !edge.sourceHandle || !output.outputs[edge.sourceHandle]) continue
              const downstream = nodes.get(edge.target)
              if (!downstream) continue
              const port = outputPortLabel(node, edge.sourceHandle)
              log('info', port + ' → ' + downstream.data.title + (downstream.data.locked ? '（已锁定，跳过）' : ''))
            }
          }
          return output
        },
        skip(step, reason) {
          log('info', '跳过「' + step.title + '」' + reason)
          if (batch?.has(step.id)) removeQueuedInput(step.id, batchId)
          request?.report({ type: 'step', nodeId: step.id, state: 'done', progress: 100, message: reason })
        },
        progress(percent) {
          progress.value = percent
          request?.report({ type: 'progress', overallProgress: percent })
        },
        failure(step, error) {
          request?.report({ type: 'step', nodeId: step.id, state: 'error', message: error.message })
          const node = nodes.get(step.id)
          if (node) markFailed(node, error.message)
        },
      })
    }

    // 表单或手动输出可在另一个分支仍运行时继续，整轮结束前等待所有已派发的分支。
    const branches = new Set<Promise<void>>()
    let branchError: unknown
    function dispatch(batch: ReturnType<typeof prepare>) {
      const work = runBatch(batch).then(() => {}, (error) => { branchError ??= error })
      branches.add(work)
      void work.finally(() => branches.delete(work))
    }
    dispatchRelease = (id) => {
      if (!signal.aborted) dispatch(prepare(undefined, id))
    }
    try {
      dispatch(initial)
      while (branches.size) await Promise.all(branches)
      signal.throwIfAborted()
      if (branchError) throw branchError
      status.value = 'success'
      progress.value = 100
      const pending = pendingNodes.value.filter((node) => completed.has(node.id))
      if (pending.length) toast.push('info', pendingOutputLabel(pending))
      else if (completed.size) toast.push('success', '「' + label + '」执行完成', '用时 ' + formatDuration(Date.now() - startedAt.value))
    } catch (error) {
      if (signal.aborted) {
        if (currentRun === controller) cancel()
        return
      }
      status.value = 'error'
      errorMessage.value = error instanceof Error ? error.message : String(error)
      toast.push('error', '执行失败', errorMessage.value)
      if (request) throw error
    } finally {
      if (currentRun === controller) {
        currentRun = undefined
        dispatchRelease = undefined
        activeNodeId.value = null
        finishedAt.value = Date.now()
        saveHistory()
        useProjectStore().flush()
      }
    }
  }

  async function recover(first: FlowNode, jobId: string) {
    const controller = new AbortController()
    const { signal } = controller
    const baseUrl = useSettingsStore().normalizedUrl
    const group = first.data.jobBatchId
    const jobs = group
      ? graphStore.nodes.filter(({ data }) => data.jobId && data.jobBatchId === group)
      : [first]
    currentRun = controller
    status.value = 'running'
    taskId.value = group || jobId
    activeNodeId.value = first.id
    startedAt.value = Date.now()
    finishedAt.value = null
    errorMessage.value = null
    progress.value = 0
    let completed = 0

    async function reconnect(node: FlowNode) {
      const id = node.data.jobId
      if (!id) return
      node.data.state = 'running'
      try {
        const callbacks = jobCallbacks(node, signal)
        const follow = (key: string) => followNodeJob(baseUrl, key, callbacks, true)
        const ids = Object.values(node.data.imageJobIds ?? {})
        const result = ids.length
          ? await generateImages(ids.length, ids.length, signal, (index) => follow(ids[index]))
          : await follow(id)
        if (signal.aborted || !graphStore.nodes.includes(node) || node.data.jobId !== id) return
        if (node.data.jobInputId) removeQueuedInput(node.id, node.data.jobInputId)
        node.data.activeInput = undefined
        completeNode(node, result)
        return node.id
      } catch (error) {
        if (signal.aborted || !graphStore.nodes.includes(node)) return
        errorMessage.value = error instanceof Error ? error.message : String(error)
        markFailed(node, errorMessage.value)
      } finally {
        if (!signal.aborted) progress.value = Math.round(++completed * 100 / jobs.length)
      }
    }

    try {
      const successful = (await Promise.all(jobs.map(reconnect))).filter((id): id is string => !!id)
      if (signal.aborted) return
      if (successful.length) graphStore.propagateStaticFrom(successful, { triggerAsync: true })
      status.value = errorMessage.value ? 'error' : 'success'
    } finally {
      if (currentRun === controller) {
        currentRun = undefined
        activeNodeId.value = null
        finishedAt.value = Date.now()
        saveHistory()
        useProjectStore().flush()
      }
    }
  }

  function canConsume(data: FlowNode['data']) {
    return data.inputQueue?.length && !data.queuePaused && !data.locked && !isAwaitingOutput(data) &&
      data.state !== 'running' && data.state !== 'waiting'
  }

  watch(() => graphStore.workspaceVersion, reset, { flush: 'sync' })
  watch(() => useProjectStore().activeId, async (id) => {
    logs.value = []
    if (!id) return
    const last = await latestRun(useSettingsStore().normalizedUrl, id).catch(() => undefined)
    if (last && id === useProjectStore().activeId && !logs.value.length) {
      logs.value = last.logs
      logSeq = Math.max(logSeq, ...last.logs.map((entry) => entry.id))
    }
  }, { immediate: true })
  watch(() => {
    if (status.value === 'running') return
    const job = graphStore.nodes.find((node) => node.data.jobId)
    if (job) return job
    return graphStore.nodes.find(({ data }) => canConsume(data))
  }, (node) => {
    if (!node) return
    if (node.data.jobId) void recover(node, node.data.jobId)
    else if (node.data.inputQueue?.length) void execute(node.id, node.data.inputQueue[0])
  }, { immediate: true })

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
    pauseQueue,
    resumeQueue,
    log,
    run,
    runFromNode,
    acceptWorkflow,
    releaseOutput,
    cancel,
    reset,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTaskStore, import.meta.hot))
}
