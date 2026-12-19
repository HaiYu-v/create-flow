import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { cancelRun, submitPlan, subscribeRunEvents } from '@/services/cloudApi'
import { isDynamicNode, isStaticNode } from '@/data/nodeDefs'
import { isPreviewWorkNodeKind } from '@/data/previewWorkPlatforms'
import { collectCachedOutputs } from '@/mappers/workflowMapper'
import { applyNodeWidgetPatches, bgRunningNodeIds } from '@/composables/useLivePatchEvents'
import { stopAllFrontendAgentChats } from '@/composables/useAgentChat'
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
import {
  buildEffectiveShotCode,
  isShotRenderable,
  renderHtmlVideoToMp4,
  resolveShotDurationSec,
  type CanvasShotItem,
} from '@/utils/motionCanvasRuntime'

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
  let preRunAbort: AbortController | null = null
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
    if (preRunAbort) {
      preRunAbort.abort()
      preRunAbort = null
    }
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
            graph.propagateStaticFrom([event.nodeId])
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

  /**
   * For any unlocked / non-cached `canvas-storyboard` step in the plan that needs a video output,
   * render a fresh MP4 in the browser before submitting the plan so downstream preview/publish
   * nodes always receive the latest video instead of stale cached `videoUrl`.
   */
  async function renderCanvasVideosForPlan(token: number, plan: ExecutionPlan): Promise<void> {
    const graph = useGraphStore()
    const settings = useSettingsStore()

    const canvasSteps = plan.steps.filter((s) => {
      if (s.type !== 'canvas-storyboard') return false
      if (s.locked !== true) return true
      // 即使上游分镜节点处于缓存/锁定态，只要下游需要 VIDEO 输出但当前还没有 MP4（例如只有 HTML），也自动触发 HTML→MP4 渲染
      const node = graph.nodes.find((n) => n.id === s.id)
      const cachedVideo = String(
        s.cachedOutputs?.VIDEO ?? node?.data.outputs?.VIDEO ?? node?.data.widgets?.videoUrl ?? '',
      ).trim()
      return !cachedVideo
    })
    if (canvasSteps.length === 0) return

    preRunAbort = new AbortController()
    try {
      for (const step of canvasSteps) {
        if (token !== runToken) return
        const node = graph.nodes.find((n) => n.id === step.id)
        // 只看本次执行计划内真正消费该节点输出的下游端口：
        // 若本次运行只有下游接入了 HTML（即使画布上另有未参与本次运行的 VIDEO 连线），不触发转 MP4
        const consumedPorts = new Set<string>()
        for (const other of plan.steps) {
          if (other.id === step.id) continue
          for (const link of Object.values(other.inputs ?? {})) {
            if (Array.isArray(link) && link[0] === step.id && link[1]) {
              consumedPorts.add(link[1])
            }
          }
        }
        const outEdges = graph.edges.filter((e) => e.source === step.id)
        const needsVideo =
          consumedPorts.size > 0
            ? consumedPorts.has('VIDEO')
            : outEdges.length === 0 || outEdges.some((e) => e.sourceHandle === 'VIDEO')
        if (!needsVideo) continue

        const rawItems = String(step.params?.items ?? node?.data.widgets?.items ?? '').trim()
        if (!rawItems) continue
        let parsedItems: CanvasShotItem[] = []
        try {
          const arr = JSON.parse(rawItems) as unknown
          if (Array.isArray(arr)) {
            parsedItems = arr.filter(
              (x): x is CanvasShotItem => Boolean(x && typeof x === 'object' && isShotRenderable(x as CanvasShotItem)),
            )
          }
        } catch {
          parsedItems = []
        }
        if (parsedItems.length === 0) continue

        const resStr = String(step.params?.resolution ?? node?.data.widgets?.resolution ?? '1920x1080')
        const [wRaw, hRaw] = resStr.split('x').map(Number)
        const width = Number.isFinite(wRaw) && wRaw >= 320 ? wRaw : 1920
        const height = Number.isFinite(hRaw) && hRaw >= 240 ? hRaw : 1080
        const fpsRaw = Number(step.params?.fps ?? node?.data.widgets?.fps ?? 30)
        const fps = Number.isFinite(fpsRaw) && fpsRaw >= 10 && fpsRaw <= 60 ? Math.round(fpsRaw) : 30
        const leadRaw = Number(step.params?.subtitleLeadMs ?? node?.data.widgets?.subtitleLeadMs ?? 0)
        const subtitleLeadMs = Number.isFinite(leadRaw) && leadRaw >= 0 ? leadRaw : 0
        const subtitleLeadSec = subtitleLeadMs / 1000
        const gapRaw = Number(step.params?.subtitleGapMs ?? node?.data.widgets?.subtitleGapMs ?? 200)
        const subtitleGapMs = Number.isFinite(gapRaw) && gapRaw >= 0 ? gapRaw : 200
        const subtitleGapSec = subtitleGapMs / 1000
        const bgmUrl = String(step.params?.bgmUrl ?? node?.data.widgets?.bgmUrl ?? '').trim() || undefined
        const masterVolRaw = step.params?.masterVolume ?? node?.data.widgets?.masterVolume
        const masterVolume =
          masterVolRaw !== '' && masterVolRaw !== null && masterVolRaw !== undefined && Number.isFinite(Number(masterVolRaw))
            ? Math.max(0, Math.min(2, Number(masterVolRaw)))
            : 1
        const bgmVolRaw = step.params?.bgmVolume ?? node?.data.widgets?.bgmVolume
        const bgmVolume =
          bgmVolRaw !== '' && bgmVolRaw !== null && bgmVolRaw !== undefined && Number.isFinite(Number(bgmVolRaw))
            ? Math.max(0, Math.min(1, Number(bgmVolRaw)))
            : 0.22
        const sfxVolRaw = step.params?.sfxVolume ?? node?.data.widgets?.sfxVolume
        const sfxVolume =
          sfxVolRaw !== '' && sfxVolRaw !== null && sfxVolRaw !== undefined && Number.isFinite(Number(sfxVolRaw))
            ? Math.max(0, Math.min(1, Number(sfxVolRaw)))
            : 0.6

        activeNodeId.value = step.id
        if (node) {
          node.data.state = 'running'
          node.data.progress = 2
        }
        const existingHtml = String(node?.data.widgets?.htmlUrl ?? '').trim()
        log(
          'run',
          existingHtml
            ? `复用「${step.title}」已打包的 HTML 视频进行显卡渲染 MP4…`
            : `正在先打包「${step.title}」HTML 视频再通过显卡渲染 MP4（${parsedItems.length} 个分镜）…`,
        )

        const res = await renderHtmlVideoToMp4({
          apiBaseUrl: settings.normalizedUrl,
          title: node?.data.title || step.title || 'Motion Canvas 分镜视频',
          existingHtmlUrl: existingHtml || undefined,
          scenes: parsedItems.map((s) => ({
            id: s.id,
            name: s.name,
            shotType: s.shotType,
            mediaUrl: s.mediaUrl,
            imageEffect: s.imageEffect,
            keepAudio: s.keepAudio,
            trimStartSec: s.trimStartSec,
            trimEndSec: s.trimEndSec,
            htmlCode: s.htmlCode,
            subtitle: s.subtitle,
            cues: s.cues,
            triggers: s.triggers,
            code:
              (s.shotType ?? 'canvas') === 'canvas'
                ? s.code
                : buildEffectiveShotCode(s, width, height, resolveShotDurationSec(s, subtitleGapSec, subtitleLeadSec) || 4),
            animated: s.shotType === 'image' ? (s.imageEffect ?? 'none') !== 'none' : s.animated,
            durationSec: resolveShotDurationSec(s, subtitleGapSec, subtitleLeadSec),
            audio: s.audio,
            lineAudios: s.lineAudios,
            sfx: s.sfx,
            sfxVolume: s.sfxVolume,
          })),
          width,
          height,
          fps,
          subtitleLeadMs,
          subtitleGapMs,
          bgmUrl,
          masterVolume,
          bgmVolume,
          sfxVolume,
          signal: preRunAbort.signal,
          onHtmlBundled: (htmlUrl) => {
            if (token !== runToken) return
            step.params = { ...(step.params ?? {}), prebuiltHtmlUrl: htmlUrl }
            if (!existingHtml) {
              graph.updateWidget(step.id, 'htmlUrl', htmlUrl)
            }
            log('ok', `「${step.title}」HTML 视频打包完成，开始显卡渲染 MP4…`)
          },
          onProgress: (pct, msg) => {
            if (token !== runToken) return
            if (node) node.data.progress = Math.max(2, Math.min(95, pct))
            progress.value = Math.max(2, Math.min(75, Math.round(pct * 0.75)))
            if (pct === 6 || pct === 95) log('info', `「${step.title}」${msg}`)
          },
        })

        if (token !== runToken) return
        step.params = { ...(step.params ?? {}), prebuiltHtmlUrl: res.htmlUrl, videoUrl: res.url }
        // 视频已在前端渲染完成，强制走自动执行将新渲染的 VIDEO/HTML 透传给下游，避免节点设为外部 Agent 时卡在等待 MCP 认领
        if (step.executor === 'agent') {
          step.executor = 'auto'
        }
        if (step.cachedOutputs) {
          step.cachedOutputs = {
            ...step.cachedOutputs,
            VIDEO: res.url,
            ...(res.htmlUrl ? { HTML: res.htmlUrl } : {}),
          }
        }
        graph.updateWidget(step.id, 'videoUrl', res.url)
        if (node) {
          node.data.outputs = {
            ...(node.data.outputs ?? {}),
            VIDEO: res.url,
            ...(res.htmlUrl ? { HTML: res.htmlUrl } : {}),
          }
          node.data.state = 'done'
          node.data.progress = 100
          graph.touch()
        }
        // 若下游预览节点之前缓存了旧数据（如旧 HTML），解除缓存让它用新渲染的 MP4 重新执行
        for (const downstream of plan.steps) {
          if (downstream.locked !== true) continue
          const readsThisVideo = Object.values(downstream.inputs ?? {}).some(
            ([srcId, srcPort]) => srcId === step.id && srcPort.toUpperCase() === 'VIDEO',
          )
          if (readsThisVideo) {
            downstream.locked = false
            downstream.cachedOutputs = undefined
          }
        }
        if (!existingHtml) {
          graph.updateWidget(step.id, 'htmlUrl', res.htmlUrl)
        }
        graph.updateWidget(step.id, 'videoUrl', res.url)
        log('ok', `「${step.title}」视频渲染完成（${res.durationSec}s · ${res.frameCount} 帧）`)
      }
    } finally {
      preRunAbort = null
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
    status.value = 'running'
    log('info', `提交到 ${settings.normalizedUrl}`)

    try {
      const planToRun: ExecutionPlan = {
        ...graph.plan,
        steps: graph.plan.steps.map((s) => ({ ...s, params: { ...(s.params ?? {}) } })),
      }
      await renderCanvasVideosForPlan(token, planToRun)
      if (token !== runToken) return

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

    // 规则：
    // 1. 从当前点击节点出发往前走，触发每条输入链路上碰到的第一个未锁定动态节点（若当前节点本身是动态节点，直接触发它自身）。
    // 2. 触发的节点完成后，自动沿数据流串行刷新其下游连续的未锁定静态节点，直到遇到下一个动态节点停下。
    const forceRerun = new Set<string>()
    const triggerDynamicIds = new Set<string>()
    let hitLockedDynamic = false

    const targetIsDynamic = targetNode ? isDynamicNode(targetNode.data.kind) : !isStaticNode(targetStep.type)
    if (targetIsDynamic) {
      triggerDynamicIds.add(nodeId)
    } else {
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
    status.value = 'running'
    log('info', `重新生成「${targetStep.title}」`)

    try {
      await renderCanvasVideosForPlan(token, subPlan)
      if (token !== runToken) return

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
    anyRunning,
    hasActiveGoalSupervisor,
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
