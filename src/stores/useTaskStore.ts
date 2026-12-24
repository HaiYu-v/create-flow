import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { cancelRun, submitPlan, subscribeRunEvents } from '@/services/cloudApi'
import { isDynamicNode, isStaticNode } from '@/data/nodeDefs'
import { isPreviewWorkNodeKind } from '@/data/previewWorkPlatforms'
import { collectCachedOutputs, outputPortId, renderPromptTemplateLive } from '@/mappers/workflowMapper'
import { applyNodeWidgetPatches, bgRunningNodeIds } from '@/composables/useLivePatchEvents'
import { stopAllFrontendAgentChats, triggerFrontendAgentMessage } from '@/composables/useAgentChat'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { ExecutionPlan, PlanStep, TaskProgressEvent } from '@/types/plan'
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

export interface QueuedStaticTask {
  id: string
  nodeId: string
  sourceNodeId: string
  sourceLabel: string
  sourcePort: string
  preview: string
  cachedOutputs: Record<string, string>
  createdAt: number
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
    // 若有静态节点排队任务，暂停队列等待用户手动恢复（与智能体消息队列一致）
    for (const [nid, list] of Object.entries(staticNodeQueues.value)) {
      if (list.length > 0) {
        staticQueuePaused.value = { ...staticQueuePaused.value, [nid]: true }
      }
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

    if (event.nodeId) {
      const node = graph.nodes.find((item) => item.id === event.nodeId)
      if (node) {
        if (event.state) node.data.state = event.state
        if (typeof event.progress === 'number') node.data.progress = event.progress
        if (event.assignee !== undefined) node.data.assignee = event.assignee
        if (node.data.locked !== true) {
          let mutated = false
          if (event.outputs) {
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
          if (mutated) {
            if (!activeRunCachedStepIds.has(event.nodeId)) {
              graph.propagateStaticFrom([event.nodeId], { triggerAsync: true })
            }
            graph.touch()
          }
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
      closeStream()
      activeNodeId.value = null
      progress.value = 100
      status.value = 'success'
      finishedAt.value = Date.now()
      useProjectStore().flush()
      toast.push(
        'success',
        currentRunLabel ? `「${currentRunLabel}」重新生成完成` : '工作流执行完成',
        `用时 ${formatDuration(elapsed.value)}`,
      )
      currentRunLabel = null
    } else if (event.type === 'error') {
      closeStream()
      activeNodeId.value = null
      status.value = 'error'
      errorMessage.value = event.message ?? '执行失败'
      finishedAt.value = Date.now()
      useProjectStore().flush()
      toast.push(
        'error',
        currentRunLabel ? `「${currentRunLabel}」重新生成失败` : '工作流执行失败',
        errorMessage.value,
      )
      currentRunLabel = null
    } else if (event.type === 'cancelled') {
      closeStream()
      activeNodeId.value = null
      status.value = 'idle'
      finishedAt.value = Date.now()
      useProjectStore().flush()
      currentRunLabel = null
    }
  }

  async function run() {
    const graph = useGraphStore()
    const settings = useSettingsStore()
    const toast = useToastStore()

    if (anyRunning.value) {
      cancel()
      return
    }
    if (graph.nodes.length === 0) {
      toast.push('warning', '画布是空的', '先添加一个节点')
      return
    }
    if (graph.issueCount.errors > 0) {
      status.value = 'error'
      errorMessage.value = graph.issues.find((i) => i.severity === 'error')?.message ?? '工作流存在校验错误'
      log('error', `无法运行：${errorMessage.value}`)
      toast.push('error', '工作流存在错误', errorMessage.value)
      return
    }

    closeStream()
    logs.value = []
    errorMessage.value = null
    finishedAt.value = null
    startedAt.value = Date.now()
    progress.value = 0
    graph.resetRuntimeState()

    const token = ++runToken
    currentRunLabel = null
    activeRunStepIds.clear()
    activeRunCachedStepIds.clear()
    for (const s of graph.plan.steps) activeRunStepIds.add(s.id)
    status.value = 'running'
    log('info', `提交到 ${settings.normalizedUrl}`)

    try {
      const planToRun: ExecutionPlan = {
        ...graph.plan,
        steps: graph.plan.steps.map((s) => ({ ...s, params: { ...(s.params ?? {}) } })),
      }
      const result = await submitPlan(settings.normalizedUrl, planToRun)
      if (token !== runToken) return
      taskId.value = result.taskId
      settings.serverOnline = true
      log('ok', `已创建运行任务 ${result.taskId}`)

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
      settings.serverOnline = false
      status.value = 'error'
      errorMessage.value = error instanceof Error ? error.message : String(error)
      finishedAt.value = Date.now()
      log('error', errorMessage.value)
      toast.push('error', '无法连接 Engine', '请先运行 pnpm server 启动控制面服务')
    }
  }

  /** Re-run a single node (reusing cached upstream outputs when available, plus direct downstream preview/save). */
  async function runFromNode(
    nodeId: string,
    opts?: { skipUpstreamDynamic?: boolean; overrideSingleSource?: QueuedStaticTask },
  ) {
    const graph = useGraphStore()
    const settings = useSettingsStore()
    const toast = useToastStore()

    if (status.value === 'running') {
      toast.push('info', '已有任务正在运行', '请等待完成或先取消')
      return
    }
    if (!opts?.skipUpstreamDynamic && graph.issueCount.errors > 0) {
      toast.push('error', '工作流存在错误', graph.issues.find((i) => i.severity === 'error')?.message ?? '')
      return
    }

    const fullPlan = graph.plan
    const stepMap = new Map(fullPlan.steps.map((s) => [s.id, s]))
    const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]))
    const targetNode = nodeMap.get(nodeId)
    if (targetNode?.data.locked === true) {
      toast.push('info', '该节点已锁定', '请先解锁后再重新生成')
      return
    }
    const targetStep = stepMap.get(nodeId)
    if (!targetStep) return

    // 若本次由静态排队队列按单路输入触发，则仅保留该触发源的输入连线，逐条独立处理
    let effectiveTargetStep = targetStep
    if (opts?.overrideSingleSource) {
      const ov = opts.overrideSingleSource
      const filteredInputs: typeof targetStep.inputs = {}
      for (const [k, link] of Object.entries(targetStep.inputs)) {
        if (link[0] === ov.sourceNodeId && (!ov.sourcePort || link[1] === ov.sourcePort)) {
          filteredInputs[k] = link
        }
      }
      if (Object.keys(filteredInputs).length === 0) {
        for (const [k, link] of Object.entries(targetStep.inputs)) {
          if (link[0] === ov.sourceNodeId) filteredInputs[k] = link
        }
      }
      if (Object.keys(filteredInputs).length > 0) {
        effectiveTargetStep = { ...targetStep, inputs: filteredInputs }
        stepMap.set(nodeId, effectiveTargetStep)
      }
    }

    const PURE_TYPES = new Set<PlanStep['type']>(['text-input', 'image-input', 'pdf-input', 'prompt-template'])
    const isPureAggregator = (type: PlanStep['type']) =>
      PURE_TYPES.has(type) || isPreviewWorkNodeKind(type)

    // 规则：
    // 1. 从当前点击节点出发往前走，触发每条输入链路上碰到的第一个未锁定动态节点（若当前节点本身是动态节点，直接触发它自身）。
    // 2. 触发的节点完成后，自动沿数据流串行刷新其下游连续的未锁定静态节点，直到遇到下一个动态节点停下。
    const forceRerun = new Set<string>()
    const triggerDynamicIds = new Set<string>()
    let hitLockedDynamic = false

    const targetIsDynamic = targetNode ? isDynamicNode(targetNode.data.kind) : !isStaticNode(targetStep.type)
    if (targetIsDynamic) {
      triggerDynamicIds.add(nodeId)
    } else if (!opts?.skipUpstreamDynamic) {
      const walkBackToFirstDynamic = (id: string, seen = new Set<string>()) => {
        if (seen.has(id)) return
        seen.add(id)
        const st = stepMap.get(id)
        if (!st) return
        for (const [srcId] of Object.values(st.inputs)) {
          const srcNode = nodeMap.get(srcId)
          const srcStep = stepMap.get(srcId)
          if (!srcStep || !srcNode) continue
          if (isDynamicNode(srcNode.data.kind)) {
            if (srcNode.data.locked === true) {
              hitLockedDynamic = true
            } else {
              triggerDynamicIds.add(srcId)
            }
            // 碰到动态节点即停下，不再沿该链路继续往前触发更早的动态节点
            continue
          }
          if (srcNode.data.locked === true) continue
          walkBackToFirstDynamic(srcId, seen)
        }
      }
      walkBackToFirstDynamic(nodeId)
    }

    if (triggerDynamicIds.size === 0 && hitLockedDynamic) {
      toast.push('info', '上游动态节点已锁定', '请先解锁上游动态节点后再重新生成')
      return
    }

    // 向下游串行扩展所有连续的未锁定静态节点，遇到动态节点立刻停下
    const expandStaticDownstream = (startId: string) => {
      const queue: string[] = [startId]
      while (queue.length > 0) {
        const curId = queue.shift()!
        for (const step of fullPlan.steps) {
          if (forceRerun.has(step.id)) continue
          const dn = nodeMap.get(step.id)
          if (!dn || dn.data.locked === true) continue
          if (!Object.values(step.inputs).some(([srcId]) => srcId === curId)) continue
          // 遇到动态节点即停下（动态节点必须人工触发）
          if (isDynamicNode(dn.data.kind)) continue
          forceRerun.add(step.id)
          queue.push(step.id)
        }
      }
    }

    if (triggerDynamicIds.size > 0) {
      for (const dynId of triggerDynamicIds) {
        forceRerun.add(dynId)
        expandStaticDownstream(dynId)
      }
      // 确保点击的静态目标节点本身及其后续静态链包含在内
      if (!targetIsDynamic && !forceRerun.has(nodeId)) {
        forceRerun.add(nodeId)
        expandStaticDownstream(nodeId)
      }
    } else {
      // 上游整条链路都是静态节点：仅刷新当前静态节点及下游连续静态节点（不触发后续动态节点）
      forceRerun.add(nodeId)
      expandStaticDownstream(nodeId)
    }

    const needed = new Set<string>(forceRerun)
    const cachedSteps = new Map<string, PlanStep>()
    const upstreamVisited = new Set<string>()

    const collectUpstream = (id: string) => {
      if (upstreamVisited.has(id)) return
      upstreamVisited.add(id)
      const step = stepMap.get(id)
      if (!step) return
      for (const [srcId] of Object.values(step.inputs)) {
        if (forceRerun.has(srcId)) {
          collectUpstream(srcId)
          continue
        }
        if (needed.has(srcId)) continue
        const srcNode = nodeMap.get(srcId)
        const srcStep = stepMap.get(srcId)
        if (!srcStep) continue
        // Reuse upstream cache only if it actually has cached outputs (never short-circuit an empty locked node to {}).
        // Preview-work nodes are pure zero-cost aggregators: always re-aggregate fresh upstream media/text unless explicitly locked WITH non-empty cache.
        if (srcNode) {
          const overrideMatch =
            opts?.overrideSingleSource && opts.overrideSingleSource.sourceNodeId === srcId
              ? opts.overrideSingleSource
              : null
          const cached = overrideMatch
            ? { ...overrideMatch.cachedOutputs }
            : collectCachedOutputs(srcNode)
          const hasCache = Object.keys(cached).length > 0
          if (hasCache && (overrideMatch || srcNode.data.locked === true || !isPureAggregator(srcStep.type))) {
            needed.add(srcId)
            cachedSteps.set(srcId, {
              ...srcStep,
              locked: true,
              cachedOutputs: cached,
              inputs: {},
            })
            continue
          }
        }
        needed.add(srcId)
        collectUpstream(srcId)
      }
    }
    for (const id of Array.from(forceRerun)) {
      collectUpstream(id)
    }

    const subSteps: PlanStep[] = fullPlan.steps
      .filter((s) => needed.has(s.id))
      .map(
        (s) =>
          cachedSteps.get(s.id) ??
          (s.id === nodeId
            ? { ...effectiveTargetStep, locked: false, cachedOutputs: undefined }
            : { ...s, locked: false, cachedOutputs: undefined }),
      )

    const subPlan: ExecutionPlan = {
      version: 1,
      name: `${fullPlan.name} · ${targetStep.title}`,
      steps: subSteps,
    }

    // 重置即将重跑的非缓存节点状态，并清空旧数据（仅开启缓存模式的 JSON 预览保留已有数据）
    for (const s of subSteps) {
      if (cachedSteps.has(s.id)) continue
      const node = nodeMap.get(s.id)
      if (!node) continue
      node.data.state = 'idle'
      node.data.progress = 0
      node.data.assignee = undefined
      node.data.error = undefined
      node.data.elapsedMs = undefined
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
    currentRunLabel = targetStep.title
    activeRunStepIds.clear()
    activeRunCachedStepIds.clear()
    for (const s of subSteps) activeRunStepIds.add(s.id)
    for (const cid of cachedSteps.keys()) activeRunCachedStepIds.add(cid)
    status.value = 'running'
    log('info', `重新生成「${targetStep.title}」`)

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
      settings.serverOnline = false
      status.value = 'error'
      errorMessage.value = error instanceof Error ? error.message : String(error)
      finishedAt.value = Date.now()
      log('error', errorMessage.value)
      toast.push('error', '重新生成失败', errorMessage.value)
    }
  }

  // 统一接入静态级联队列（参考智能体消息队列）：
  // 多个上游同时或连续到达时，按来源逐条快照入队并串行处理，互不覆盖、互不混拼。
  const graphStore = useGraphStore()
  const activeRunStepIds = new Set<string>()
  const activeRunCachedStepIds = new Set<string>()
  const staticNodeQueues = ref<Record<string, QueuedStaticTask[]>>({})
  const staticQueuePaused = ref<Record<string, boolean>>({})
  const recentStaticFingerprints = new Map<string, number>()
  let asyncStaticTimer: ReturnType<typeof setTimeout> | null = null

  function extractEdgeOutputValue(
    src: (typeof graphStore.nodes)[number],
    sourceHandle?: string | null,
  ): { outKey: string; value: string; cached: Record<string, string> } {
    const outKey = outputPortId(src, sourceHandle)
    const isBranchPort =
      outKey.startsWith('qj-branch-') ||
      outKey.startsWith('jev-branch-') ||
      outKey === 'PASSED' ||
      outKey === 'FAILED'
    const cached = collectCachedOutputs(src)
    const value =
      src.data.kind === 'prompt-template'
        ? renderPromptTemplateLive(src, graphStore.nodes, graphStore.edges)
        : isBranchPort
          ? String(cached[outKey] ?? '').trim()
          : String(
              cached[outKey] ??
                cached.JSON ??
                cached.OUT ??
                cached.TEXT ??
                cached.IMAGE ??
                cached.VIDEO ??
                cached.AUDIO ??
                src.data.previewText ??
                src.data.preview ??
                '',
            ).trim()
    return { outKey, value, cached }
  }

  function getStaticQueue(nodeId: string): QueuedStaticTask[] {
    return staticNodeQueues.value[nodeId] ?? []
  }

  function isStaticQueuePaused(nodeId: string): boolean {
    return staticQueuePaused.value[nodeId] === true
  }

  function removeStaticQueueItem(nodeId: string, itemId: string) {
    const list = staticNodeQueues.value[nodeId] ?? []
    const next = list.filter((item) => item.id !== itemId)
    if (next.length === 0) {
      const copy = { ...staticNodeQueues.value }
      delete copy[nodeId]
      staticNodeQueues.value = copy
      if (staticQueuePaused.value[nodeId]) {
        const pCopy = { ...staticQueuePaused.value }
        delete pCopy[nodeId]
        staticQueuePaused.value = pCopy
      }
    } else {
      staticNodeQueues.value = { ...staticNodeQueues.value, [nodeId]: next }
    }
  }

  function clearStaticQueue(nodeId: string) {
    const copy = { ...staticNodeQueues.value }
    delete copy[nodeId]
    staticNodeQueues.value = copy
    if (staticQueuePaused.value[nodeId]) {
      const pCopy = { ...staticQueuePaused.value }
      delete pCopy[nodeId]
      staticQueuePaused.value = pCopy
    }
  }

  function pauseStaticQueue(nodeId: string) {
    staticQueuePaused.value = { ...staticQueuePaused.value, [nodeId]: true }
  }

  function resumeStaticQueue(nodeId: string) {
    if (staticQueuePaused.value[nodeId]) {
      const pCopy = { ...staticQueuePaused.value }
      delete pCopy[nodeId]
      staticQueuePaused.value = pCopy
    }
    drainStaticQueues()
  }

  function drainStaticQueues() {
    if (status.value === 'running') return
    for (const [nodeId, list] of Object.entries(staticNodeQueues.value)) {
      if (!list || list.length === 0) continue
      if (staticQueuePaused.value[nodeId]) continue
      const node = graphStore.nodes.find((n) => n.id === nodeId)
      if (!node || node.data.locked === true || node.data.state === 'running') continue
      const [nextTask, ...rest] = list
      if (rest.length === 0) {
        const copy = { ...staticNodeQueues.value }
        delete copy[nodeId]
        staticNodeQueues.value = copy
      } else {
        staticNodeQueues.value = { ...staticNodeQueues.value, [nodeId]: rest }
      }
      if (!nextTask) continue
      void runFromNode(nodeId, {
        skipUpstreamDynamic: true,
        overrideSingleSource: nextTask,
      })
      return
    }
  }

  graphStore.registerAsyncStaticRunner((triggers) => {
    const byId = new Map(graphStore.nodes.map((n) => [n.id, n]))
    const now = Date.now()
    let enqueuedBackendTask = false

    for (const trigger of triggers) {
      const targetId = trigger.targetNodeId
      const node = byId.get(targetId)
      if (!node || node.data.locked === true) continue

      // ReAct / 智能体节点：按每个实际触发的上游逐条推入其自身消息队列（queuedMessages），依次处理
      if (node.data.kind === 'agent' || node.data.kind === 'chat-agent') {
        const sourceSet = new Set(trigger.sourceNodeIds)
        const triggerEdges = graphStore.edges.filter(
          (e) =>
            e.target === targetId &&
            (e.targetHandle === 'message' || e.targetHandle === 'trigger') &&
            (sourceSet.size === 0 || sourceSet.has(e.source)),
        )
        for (const edge of triggerEdges) {
          const src = byId.get(edge.source)
          if (!src) continue
          const { value } = extractEdgeOutputValue(src, edge.sourceHandle)
          if (!value) continue
          triggerFrontendAgentMessage(targetId, value)
        }
        continue
      }

      // 其他需要后端执行的静态节点（如判断器）：按每个实际触发的上游快照独立入队，逐条处理
      const sourceSet = new Set(trigger.sourceNodeIds)
      const incomingEdges = graphStore.edges.filter(
        (e) =>
          e.target === targetId &&
          e.sourceHandle !== 'TOOL' &&
          e.targetHandle !== 'TOOL' &&
          e.targetHandle !== 'tools' &&
          e.targetHandle !== 'tool' &&
          e.targetHandle !== 'VISUAL_CONFIG' &&
          e.targetHandle !== 'visualConfig' &&
          (sourceSet.size === 0 || sourceSet.has(e.source)),
      )
      for (const edge of incomingEdges) {
        const src = byId.get(edge.source)
        if (!src) continue
        const { outKey, value, cached } = extractEdgeOutputValue(src, edge.sourceHandle)
        if (!value) continue
        // 1.5s 短窗口去重（防止 SSE 与对话流双通道把完全同一条输出入队两次）
        const fp = `${targetId}::${src.id}::${outKey}::${value.length}:${value.slice(0, 80)}`
        const prevAt = recentStaticFingerprints.get(fp)
        if (prevAt && now - prevAt < 1500) continue
        recentStaticFingerprints.set(fp, now)
        if (recentStaticFingerprints.size > 200) {
          for (const [k, ts] of recentStaticFingerprints.entries()) {
            if (now - ts > 10_000) recentStaticFingerprints.delete(k)
          }
        }
        const snapshotOutputs: Record<string, string> = { ...cached }
        if (!snapshotOutputs[outKey]) snapshotOutputs[outKey] = value
        const item: QueuedStaticTask = {
          id: `sq-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          nodeId: targetId,
          sourceNodeId: src.id,
          sourceLabel: src.data.title.trim() || src.id,
          sourcePort: outKey,
          preview: value.replace(/\s+/g, ' ').slice(0, 120),
          cachedOutputs: snapshotOutputs,
          createdAt: now,
        }
        const prevList = staticNodeQueues.value[targetId] ?? []
        staticNodeQueues.value = {
          ...staticNodeQueues.value,
          [targetId]: [...prevList, item],
        }
        enqueuedBackendTask = true
      }
    }

    if (!enqueuedBackendTask) return
    if (asyncStaticTimer) clearTimeout(asyncStaticTimer)
    asyncStaticTimer = setTimeout(() => {
      asyncStaticTimer = null
      drainStaticQueues()
    }, 120)
  })

  watch(status, (st) => {
    if (st !== 'running') {
      activeRunStepIds.clear()
      activeRunCachedStepIds.clear()
      drainStaticQueues()
    }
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
    staticNodeQueues,
    staticQueuePaused,
    getStaticQueue,
    isStaticQueuePaused,
    removeStaticQueueItem,
    clearStaticQueue,
    pauseStaticQueue,
    resumeStaticQueue,
    log,
    run,
    runFromNode,
    cancel,
    reset,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTaskStore, import.meta.hot))
}
