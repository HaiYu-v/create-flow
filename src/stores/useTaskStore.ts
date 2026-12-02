import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { cancelRun, submitPlan, subscribeRunEvents } from '@/services/cloudApi'
import { isPreviewWorkNodeKind } from '@/data/previewWorkPlatforms'
import { collectCachedOutputs } from '@/mappers/workflowMapper'
import { useGraphStore } from '@/stores/useGraphStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { ExecutionPlan, PlanStep, TaskProgressEvent } from '@/types/plan'
import { formatClock, formatDuration } from '@/utils/format'
import { isVisualConfigLocked, syncConnectedVisualConfig } from '@/utils/visualConfigSync'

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

  const elapsed = computed(() => {
    if (!startedAt.value) return 0
    return (finishedAt.value ?? Date.now()) - startedAt.value
  })

  const waitingCount = computed(() => {
    const graph = useGraphStore()
    return graph.nodes.filter((n) => n.data.state === 'waiting').length
  })

  const statusLabel = computed(() => {
    switch (status.value) {
      case 'running':
        return waitingCount.value > 0 ? `等待 Agent (${waitingCount.value})` : '执行中'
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
    if (status.value !== 'running') return
    const currentId = taskId.value
    const settings = useSettingsStore()
    closeStream()
    runToken += 1
    if (currentId) {
      void cancelRun(settings.normalizedUrl, currentId)
    }
    useGraphStore().resetRuntimeState()
    status.value = 'idle'
    activeNodeId.value = null
    progress.value = 0
    finishedAt.value = Date.now()
    log('warn', '已取消执行')
    useToastStore().push('warning', '执行已取消')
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
          if (event.outputs) node.data.outputs = { ...event.outputs }
          if (event.previewUrl !== undefined) node.data.preview = event.previewUrl
          if (event.previewText !== undefined) node.data.previewText = event.previewText
          if (node.data.kind === 'storyboard' && event.outputs?.ITEMS_JSON) {
            node.data.widgets = { ...node.data.widgets, items: event.outputs.ITEMS_JSON }
            graph.dirty = true
          }
          if (event.outputs?.__SYNC_WIDGETS__) {
            try {
              const patches = JSON.parse(event.outputs.__SYNC_WIDGETS__) as Array<{
                nodeId?: string
                key?: string
                value?: string | number | boolean
              }>
              if (Array.isArray(patches)) {
                for (const p of patches) {
                  if (!p?.nodeId || !p.key || p.value === undefined) continue
                  const target = graph.nodes.find((item) => item.id === p.nodeId)
                  if (!target) continue
                  if (p.key === '__PREVIEW_TEXT__') {
                    const txt = String(p.value)
                    target.data.previewText = txt
                    target.data.outputs = {
                      ...(target.data.outputs ?? {}),
                      JSON: txt,
                      OUT: txt,
                      TEXT: txt,
                    }
                    target.data.state = 'done'
                    graph.dirty = true
                    continue
                  }
                  if (target.data.locked === true) continue
                  if (p.key === 'visualConfig') {
                    if (isVisualConfigLocked(target.data.widgets?.visualConfig)) continue
                    syncConnectedVisualConfig(graph, target.id, String(p.value))
                    continue
                  }
                  target.data.widgets = { ...target.data.widgets, [p.key]: p.value }
                  graph.dirty = true
                }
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

    if (status.value === 'running') {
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
    status.value = 'running'
    log('info', `提交到 ${settings.normalizedUrl}`)

    try {
      const result = await submitPlan(settings.normalizedUrl, graph.plan)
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
  async function runFromNode(nodeId: string) {
    const graph = useGraphStore()
    const settings = useSettingsStore()
    const toast = useToastStore()

    if (status.value === 'running') {
      toast.push('info', '已有任务正在运行', '请等待完成或先取消')
      return
    }
    if (graph.issueCount.errors > 0) {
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

    const PURE_TYPES = new Set<PlanStep['type']>(['text-input', 'image-input', 'prompt-template'])
    const isPureAggregator = (type: PlanStep['type']) =>
      PURE_TYPES.has(type) || isPreviewWorkNodeKind(type)
    const OUTPUT_TYPES = new Set<PlanStep['type']>(['preview', 'save-file'])

    // Determine which nodes MUST re-run fresh (never served from cache):
    const forceRerun = new Set<string>([nodeId])

    if (OUTPUT_TYPES.has(targetStep.type)) {
      // Clicking refresh on a preview/save node means: regenerate its unlocked upstream generator(s).
      let foundUnlockedGenerator = false
      const walkToGenerators = (id: string, seen = new Set<string>()) => {
        if (seen.has(id)) return
        seen.add(id)
        const st = stepMap.get(id)
        if (!st) return
        for (const [srcId] of Object.values(st.inputs)) {
          const srcNode = nodeMap.get(srcId)
          const srcStep = stepMap.get(srcId)
          if (!srcStep || srcNode?.data.locked === true) continue
          forceRerun.add(srcId)
          if (OUTPUT_TYPES.has(srcStep.type) || srcStep.type === 'prompt-template') {
            walkToGenerators(srcId, seen)
          } else {
            foundUnlockedGenerator = true
          }
        }
      }
      walkToGenerators(nodeId)
      if (!foundUnlockedGenerator && Object.keys(targetStep.inputs).length > 0) {
        toast.push('info', '上游节点已锁定', '请先解锁上游生成节点后再重新生成')
        return
      }
    } else if (PURE_TYPES.has(targetStep.type)) {
      // Clicking refresh on an input/template node propagates regeneration to its unlocked downstream nodes.
      const walkDownstream = (id: string) => {
        for (const step of fullPlan.steps) {
          if (forceRerun.has(step.id)) continue
          if (nodeMap.get(step.id)?.data.locked === true) continue
          if (Object.values(step.inputs).some(([srcId]) => srcId === id)) {
            forceRerun.add(step.id)
            walkDownstream(step.id)
          }
        }
      }
      walkDownstream(nodeId)
    }

    // Also include direct unlocked downstream preview / save-file nodes of any regenerated node.
    for (const step of fullPlan.steps) {
      if (!OUTPUT_TYPES.has(step.type)) continue
      if (nodeMap.get(step.id)?.data.locked === true) continue
      if (Object.values(step.inputs).some(([srcId]) => forceRerun.has(srcId))) {
        forceRerun.add(step.id)
      }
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
          const cached = collectCachedOutputs(srcNode)
          const hasCache = Object.keys(cached).length > 0
          if (hasCache && (srcNode.data.locked === true || !isPureAggregator(srcStep.type))) {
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
      .map((s) => cachedSteps.get(s.id) ?? { ...s, locked: false, cachedOutputs: undefined })

    const subPlan: ExecutionPlan = {
      version: 1,
      name: `${fullPlan.name} · ${targetStep.title}`,
      steps: subSteps,
    }

    // Reset runtime state only for the non-cached nodes being re-run.
    for (const s of subSteps) {
      if (cachedSteps.has(s.id)) continue
      const node = nodeMap.get(s.id)
      if (!node) continue
      node.data.state = 'idle'
      node.data.progress = 0
      node.data.assignee = undefined
      node.data.error = undefined
      node.data.outputs = undefined
      node.data.preview = undefined
      node.data.previewText = undefined
    }

    closeStream()
    errorMessage.value = null
    finishedAt.value = null
    startedAt.value = Date.now()
    progress.value = 0

    const token = ++runToken
    currentRunLabel = targetStep.title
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
    statusLabel,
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
