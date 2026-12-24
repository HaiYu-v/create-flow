import { onBeforeUnmount, reactive, watch } from 'vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useGoalTaskTreeStore, type GoalTreeNode } from '@/stores/useGoalTaskTreeStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { isVisualConfigLocked, syncConnectedVisualConfig } from '@/utils/visualConfigSync'
import { extractEmbeddedJson } from '@/utils/extractJson'
import {
  dedupeJsonValueByUniqueKeys,
  mergeArraysWithUniqueKeys,
  normalizeArtifactRefsInJson,
  normalizeArtifactRefsInString,
  parseVisualConfigUniqueKeys,
} from '@/utils/jsonPreviewHelper'
import {
  syncExternalLiveReasoning,
  syncExternalLiveToolCalls,
  syncExternalLiveTraceTimeline,
  triggerFrontendAgentMessage,
  type ChatToolCallRecord,
  type ChatTraceEntry,
} from '@/composables/useAgentChat'
import { outputPortId } from '@/mappers/portResolver'
import type { GraphNodeData } from '@/types/graph'

export interface LiveWidgetPatch {
  nodeId: string
  key: string
  value: string
}

/** 当前正处于后台子任务运行中的节点 ID 集合（父节点结束本轮对话时不得重置其 running 状态） */
export const bgRunningNodeIds = new Set<string>()

/** 各节点的实时/最近一次思维链与工具调用记录（供 ReAct 节点等共享聊天记录组件直接读取） */
export const nodeTraceStore = reactive<
  Record<
    string,
    {
      liveTimeline: ChatTraceEntry[]
      liveReasoning: string
      liveToolCalls: ChatToolCallRecord[]
      lastTimeline: ChatTraceEntry[]
      lastReasoning: string
      lastToolCalls: ChatToolCallRecord[]
    }
  >
>({})

function ensureNodeTrace(nodeId: string) {
  if (!nodeTraceStore[nodeId]) {
    nodeTraceStore[nodeId] = {
      liveTimeline: [],
      liveReasoning: '',
      liveToolCalls: [],
      lastTimeline: [],
      lastReasoning: '',
      lastToolCalls: [],
    }
  }
  return nodeTraceStore[nodeId]
}

/** 已消费的 __NODE_OUTPUTS__ 输出事件 ID 集合（防止 SSE + 对话流双通道重复触发下游，同时允许同内容再次输出时正常触发） */
const processedOutputEmitIds = new Set<string>()

function markOutputEmitOnce(emitId: string): boolean {
  if (!emitId) return true
  if (processedOutputEmitIds.has(emitId)) return false
  processedOutputEmitIds.add(emitId)
  if (processedOutputEmitIds.size > 500) {
    const first = processedOutputEmitIds.values().next().value
    if (first) processedOutputEmitIds.delete(first)
  }
  return true
}

/** 已消费的 __TRIGGER_AGENT_MESSAGE__ 派发 ID 集合（防止父节点对话流 + 全局 live-events 双通道重复触发） */
const processedTriggerDispatchIds = new Set<string>()

function markTriggerDispatchOnce(dispatchId: string): boolean {
  if (!dispatchId) return true
  if (processedTriggerDispatchIds.has(dispatchId)) return false
  processedTriggerDispatchIds.add(dispatchId)
  if (processedTriggerDispatchIds.size > 500) {
    const first = processedTriggerDispatchIds.values().next().value
    if (first) processedTriggerDispatchIds.delete(first)
  }
  return true
}

/** 应用一组来自后端的节点状态 / 日志 / 聊天记录 / 组件配置补丁 */
export function applyNodeWidgetPatches(
  graph: ReturnType<typeof useGraphStore>,
  patches: LiveWidgetPatch[],
  activeSubNodeIds?: Set<string>,
): void {
  for (const p of patches) {
    if (!p?.nodeId || !p.key) continue
    if (p.key === '__GOAL_TREE_SYNC__') {
      try {
        const parsed = JSON.parse(p.value) as Record<string, GoalTreeNode[]> | GoalTreeNode[]
        if (parsed && typeof parsed === 'object') {
          useGoalTaskTreeStore().replaceAll(parsed)
        }
      } catch {
        /* ignore malformed goal tree sync */
      }
      continue
    }
    if (p.key === '__TASKS_CHANGED__') {
      const changedTable = (p.value ?? '').trim()
      const rev = String(Date.now())
      for (const n of graph.nodes) {
        if (n.data.kind !== 'task-list') continue
        const nTable = String(n.data.widgets?.tableName ?? '').trim() || `task-${n.id}`
        if (!changedTable || changedTable === '*' || nTable === changedTable) {
          graph.updateWidget(n.id, 'taskRev', rev)
        }
      }
      continue
    }
    const target = graph.nodes.find((n) => n.id === p.nodeId)
    if (!target) continue

    if (p.key === '__BG_RUNNING__') {
      if (p.value === '1') {
        bgRunningNodeIds.add(target.id)
      } else {
        bgRunningNodeIds.delete(target.id)
      }
      continue
    }

    if (p.key === '__NODE_STATE__') {
      const st = p.value as GraphNodeData['state']
      if (st === 'running' || st === 'done' || st === 'error' || st === 'idle' || st === 'waiting') {
        if (st === 'running') {
          target.data.state = 'running'
          target.data.error = undefined
          activeSubNodeIds?.add(target.id)
        } else {
          // 若该节点仍有后台并发子任务在运行（__BG_RUNNING__ 尚未置 0），绝不允许旧快照提前熄灭运行光圈
          if (bgRunningNodeIds.has(target.id)) continue
          target.data.state = st
          if (st === 'done') target.data.error = undefined
          activeSubNodeIds?.delete(target.id)
        }
      }
      continue
    }

    if (p.key === '__NODE_LOG__') {
      target.data.previewText = p.value
      continue
    }

    if (p.key === '__LIVE_TOOL_CALLS__') {
      try {
        const parsed = JSON.parse(p.value) as unknown
        if (Array.isArray(parsed)) {
          const calls = parsed as ChatToolCallRecord[]
          const rec = ensureNodeTrace(target.id)
          if (calls.length > 0) rec.lastToolCalls = calls
          rec.liveToolCalls = calls
          syncExternalLiveToolCalls(target.id, calls)
        }
      } catch {
        /* ignore malformed live tool calls patch */
      }
      continue
    }

    if (p.key === '__LIVE_REASONING__') {
      const val = p.value || ''
      const rec = ensureNodeTrace(target.id)
      if (val.trim()) rec.lastReasoning = val
      rec.liveReasoning = val
      syncExternalLiveReasoning(target.id, val)
      continue
    }

    if (p.key === '__LIVE_TRACE_TIMELINE__') {
      try {
        const parsed = JSON.parse(p.value) as unknown
        if (Array.isArray(parsed)) {
          const entries = parsed as ChatTraceEntry[]
          const rec = ensureNodeTrace(target.id)
          if (entries.length > 0) rec.lastTimeline = entries
          rec.liveTimeline = entries
          syncExternalLiveTraceTimeline(target.id, entries)
        }
      } catch {
        /* ignore malformed live trace timeline patch */
      }
      continue
    }

    if (p.key === '__NODE_ERROR__') {
      target.data.state = 'error'
      target.data.error = p.value
      activeSubNodeIds?.delete(target.id)
      bgRunningNodeIds.delete(target.id)
      continue
    }

    if (p.key === '__TRIGGER_AGENT_MESSAGE__') {
      try {
        const payload = JSON.parse(p.value) as {
          dispatchId?: string
          content?: string
          sessionId?: string
          createIfMissing?: boolean
          goalTreeNodeId?: string
          subAgentParams?: Record<string, string | number | boolean>
          reportBackTo?: {
            parentNodeId: string
            parentSessionId?: string
            goalSessionId?: string
            childName: string
            relation?: 'child' | 'peer'
          }
        }
        // 仅按单次派发的唯一 dispatchId 去重（绝不能用 goalTreeNodeId，因为重试同一子智能体会复用同一个树节点 ID）
        const dispatchKey =
          typeof payload?.dispatchId === 'string' && payload.dispatchId.trim()
            ? payload.dispatchId.trim()
            : ''
        if (dispatchKey && !markTriggerDispatchOnce(dispatchKey)) {
          continue
        }
        const content = typeof payload?.content === 'string' ? payload.content.trim() : ''
        const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : undefined
        if (content) {
          triggerFrontendAgentMessage(target.id, content, {
            ...(sessionId ? { sessionId } : {}),
            ...(payload.createIfMissing ? { createIfMissing: true } : {}),
            ...(payload.goalTreeNodeId ? { goalTreeNodeId: payload.goalTreeNodeId } : {}),
            ...(payload.subAgentParams ? { subAgentParams: payload.subAgentParams } : {}),
            ...(payload.reportBackTo ? { reportBackTo: payload.reportBackTo } : {}),
          })
        }
      } catch {
        /* ignore malformed trigger message patch */
      }
      continue
    }

    if (p.key === '__UPSERT_CHAT_MSG__') {
      try {
        const msg = JSON.parse(p.value) as {
          id?: string
          role?: 'user' | 'assistant'
          sessionId?: string
          source?: 'upstream' | 'memory'
          upstreamSignature?: string
          content?: string
          steps?: string[]
          createdAt?: number
        }
        if (!msg?.id || (msg.role !== 'user' && msg.role !== 'assistant')) continue
        interface StoredSess {
          id: string
          title: string
          summary?: string
          messages: Array<Record<string, unknown>>
          createdAt: number
        }
        let sessions: StoredSess[] = []
        const rawSessions = String(target.data.widgets?.sessionsJson ?? '')
        if (rawSessions.trim()) {
          try {
            const parsed = JSON.parse(rawSessions) as unknown
            if (Array.isArray(parsed)) sessions = parsed as StoredSess[]
          } catch {
            sessions = []
          }
        }
        const reqSessionId = typeof msg.sessionId === 'string' ? msg.sessionId.trim() : ''
        let activeId = String(target.data.widgets?.activeSessionId ?? '')
        let targetIdx = -1

        let nextActiveSessionId = ''
        if (reqSessionId) {
          targetIdx = sessions.findIndex((s) => s.id === reqSessionId)
          if (targetIdx < 0) {
            if (sessions.length === 0) {
              sessions = [{ id: reqSessionId, title: '会话 1', messages: [], createdAt: Date.now() }]
              targetIdx = 0
            } else if (sessions.length === 1 && (!Array.isArray(sessions[0].messages) || sessions[0].messages.length === 0)) {
              // 复用空默认会话并绑定到同一 sessionId，避免多出一个空会话
              sessions = [{ ...sessions[0], id: reqSessionId }]
              targetIdx = 0
            } else {
              sessions = [
                ...sessions,
                { id: reqSessionId, title: `会话 ${sessions.length + 1}`, messages: [], createdAt: Date.now() },
              ]
              targetIdx = sessions.length - 1
            }
          }
          if (activeId !== reqSessionId) {
            nextActiveSessionId = reqSessionId
          }
        } else {
          if (sessions.length === 0) {
            const defId = `sess-${Date.now().toString(36)}`
            sessions = [{ id: defId, title: '会话 1', messages: [], createdAt: Date.now() }]
            activeId = defId
            nextActiveSessionId = defId
          }
          targetIdx = Math.max(
            0,
            sessions.findIndex((s) => s.id === activeId),
          )
        }
        const sess = sessions[targetIdx]
        const nextMsgs = Array.isArray(sess.messages) ? [...sess.messages] : []
        const normalizedMsg: Record<string, unknown> = {
          id: msg.id,
          role: msg.role,
          ...(msg.source ? { source: msg.source } : {}),
          ...(msg.upstreamSignature ? { upstreamSignature: msg.upstreamSignature } : {}),
          content: typeof msg.content === 'string' ? msg.content : '',
          ...(Array.isArray(msg.steps) && msg.steps.length > 0 ? { steps: msg.steps } : {}),
          createdAt: typeof msg.createdAt === 'number' ? msg.createdAt : Date.now(),
        }
        if (msg.source === 'memory' || msg.source === 'upstream') {
          const seedIdx = nextMsgs.findIndex(
            (m) => m && typeof m === 'object' && m.source === msg.source,
          )
          if (seedIdx >= 0) {
            nextMsgs[seedIdx] = {
              ...nextMsgs[seedIdx],
              content: normalizedMsg.content,
              ...(msg.upstreamSignature ? { upstreamSignature: msg.upstreamSignature } : {}),
            }
          } else {
            nextMsgs.unshift(normalizedMsg)
          }
        } else {
          const existIdx = nextMsgs.findIndex((m) => m && typeof m === 'object' && m.id === msg.id)
          if (existIdx >= 0) {
            nextMsgs[existIdx] = normalizedMsg
          } else {
            nextMsgs.push(normalizedMsg)
          }
        }
        const nextSessions = sessions.map((s, idx) =>
          idx === targetIdx ? { ...s, messages: nextMsgs } : s,
        )
        graph.updateWidget(p.nodeId, 'sessionsJson', JSON.stringify(nextSessions))
        if (nextActiveSessionId) {
          graph.updateWidget(p.nodeId, 'activeSessionId', nextActiveSessionId)
        }
      } catch {
        /* ignore malformed chat msg patch */
      }
      continue
    }

    if (p.key === '__NODE_OUTPUTS__') {
      try {
        const parsed = JSON.parse(p.value) as {
          emitId?: string
          outputs?: Record<string, string>
          inactivePorts?: string[]
          replaceOutputs?: boolean
          mergeOutputs?: boolean
          previewUrl?: string | null
          previewText?: string | null
        }
        const emitId = typeof parsed?.emitId === 'string' ? parsed.emitId.trim() : ''
        if (emitId && !markOutputEmitOnce(emitId)) {
          continue
        }
        const outMap = parsed?.outputs
        const inactive = new Set(Array.isArray(parsed?.inactivePorts) ? parsed.inactivePorts : [])
        if (outMap && typeof outMap === 'object') {
          const nextOutputs: Record<string, string> = parsed.mergeOutputs
            ? { ...(target.data.outputs ?? {}), ...outMap }
            : { ...outMap }
          // 清除未命中分支口，确保节点只保留当前本次运行的输出数据
          for (const portId of inactive) {
            delete nextOutputs[portId]
          }
          const prevOutputsJson = JSON.stringify(target.data.outputs ?? null)
          const nextOutputsObj = Object.keys(nextOutputs).length > 0 ? nextOutputs : undefined
          const nextOutputsJson = JSON.stringify(nextOutputsObj ?? null)
          const outputsChanged = prevOutputsJson !== nextOutputsJson
          target.data.outputs = nextOutputsObj
          target.data.preview = parsed.previewUrl ? parsed.previewUrl : undefined
          target.data.previewText = parsed.previewText ? parsed.previewText : undefined
          // 带 emitId 的显式输出事件（如输出表单提交）即使内容与上次相同也要触发下游静态节点
          if (emitId || outputsChanged) {
            graph.propagateStaticFrom([target.id], { triggerAsync: true })
          }
          graph.touch()
          // 自动把输出端口数据同步到下游直连的 JSON 预览 / 预览节点（如数据过滤 PASSED → 素材预览）
          for (const edge of graph.edges) {
            if (edge.source !== target.id) continue
            if (
              edge.sourceHandle === 'TOOL' ||
              edge.targetHandle === 'TOOL' ||
              edge.targetHandle === 'VISUAL_CONFIG' ||
              edge.targetHandle === 'visualConfig'
            ) {
              continue
            }
            const outKey = outputPortId(target, edge.sourceHandle)
            if (inactive.has(outKey)) continue
            const down = graph.nodes.find((n) => n.id === edge.target)
            if (!down) continue
            if (down.data.kind !== 'json-preview' && down.data.kind !== 'preview') continue
            const isBranchPort =
              outKey.startsWith('qj-branch-') ||
              outKey.startsWith('jev-branch-') ||
              outKey === 'PASSED' ||
              outKey === 'FAILED'
            const val = isBranchPort
              ? outMap[outKey]
              : (outMap[outKey] ??
                outMap.OUT ??
                outMap.JSON ??
                outMap.TEXT ??
                outMap.IMAGE ??
                outMap.VIDEO ??
                outMap.AUDIO)
            if (typeof val !== 'string' || !val.trim()) continue
            let finalVal = val
            if (down.data.kind === 'json-preview') {
              // 每次接收时自动从混杂文本中提取合法 JSON，确保 JSON 预览始终展示表格
              const extractedIncoming = extractEmbeddedJson(val)
              if (extractedIncoming.ok) {
                finalVal = extractedIncoming.formatted
              }
              const cfgRaw = String(down.data.widgets?.visualConfig ?? '').trim()
              if (cfgRaw) {
                try {
                  const cfg = JSON.parse(cfgRaw) as {
                    locked?: unknown
                    selectedFields?: unknown
                    fieldLabels?: Record<string, string>
                  }
                  const lockedFields =
                    cfg?.locked === true && Array.isArray(cfg.selectedFields)
                      ? cfg.selectedFields.map((f) => (typeof f === 'string' ? f.trim() : '')).filter(Boolean)
                      : []
                  if (lockedFields.length > 0) {
                    const parsedVal = JSON.parse(finalVal) as unknown
                    if (Array.isArray(parsedVal)) {
                      const allowedTopKeys = new Set(lockedFields.map((f) => f.split('.')[0]))
                      let matchedAny = false
                      let hadObj = false
                      const extraKeys = new Set<string>()
                      const filteredArr = parsedVal.map((item) => {
                        if (!item || typeof item !== 'object' || Array.isArray(item)) return item
                        hadObj = true
                        const obj: Record<string, unknown> = {}
                        for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
                          if (allowedTopKeys.has(k)) {
                            obj[k] = v
                            matchedAny = true
                          } else {
                            extraKeys.add(k)
                          }
                        }
                        return obj
                      })
                      if (hadObj && !matchedAny && extraKeys.size > 0) {
                        down.data.state = 'error'
                        down.data.error = `已锁定字段，禁止新增列（上游字段 ${Array.from(extraKeys).slice(0, 5).join('、')} 不在锁定列中）`
                        graph.touch()
                        continue
                      }
                      finalVal = JSON.stringify(filteredArr, null, 2)
                    }
                  }
                } catch {
                  /* ignore non-json or malformed config */
                }
              }
              // 按唯一键自动去重（支持单字段或多字段联合唯一键）
              const { uniqueKeys, sourcePath } = parseVisualConfigUniqueKeys(cfgRaw)
              if (uniqueKeys.length > 0) {
                try {
                  const parsedForDedup = normalizeArtifactRefsInJson(JSON.parse(finalVal) as unknown)
                  const deduped = dedupeJsonValueByUniqueKeys(parsedForDedup, uniqueKeys, sourcePath)
                  finalVal = JSON.stringify(deduped.value, null, 2)
                } catch {
                  finalVal = normalizeArtifactRefsInString(finalVal)
                }
              }
              // JSON 预览开启缓存模式时：保留已有缓存并增量追加去重，不覆盖清空旧数据
              if (down.data.widgets?.cacheMode === true) {
                const existingRaw = String(down.data.previewText ?? '').trim()
                if (existingRaw) {
                  try {
                    const existingParsed = normalizeArtifactRefsInJson(JSON.parse(existingRaw) as unknown)
                    const incomingParsed = normalizeArtifactRefsInJson(JSON.parse(finalVal) as unknown)
                    if (Array.isArray(existingParsed) && Array.isArray(incomingParsed)) {
                      const { items: merged } = mergeArraysWithUniqueKeys(
                        existingParsed,
                        incomingParsed,
                        uniqueKeys,
                      )
                      finalVal = JSON.stringify(normalizeArtifactRefsInJson(merged), null, 2)
                    }
                  } catch {
                    /* fallback to finalVal */
                  }
                }
              }
            }
            if (down.data.kind === 'json-preview') {
              finalVal = normalizeArtifactRefsInString(finalVal)
              down.data.preview = undefined
              down.data.previewText = finalVal
              down.data.outputs = {
                JSON: finalVal,
                OUT: finalVal,
                TEXT: finalVal,
              }
            } else if (down.data.kind === 'preview') {
              if (outKey === 'IMAGE') {
                down.data.preview = finalVal
                down.data.previewText = undefined
                down.data.outputs = { OUT: finalVal, IMAGE: finalVal }
              } else if (outKey === 'VIDEO') {
                down.data.preview = undefined
                down.data.previewText = undefined
                down.data.outputs = { OUT: finalVal, VIDEO: finalVal }
              } else if (outKey === 'AUDIO') {
                down.data.preview = undefined
                down.data.previewText = undefined
                down.data.outputs = { OUT: finalVal, AUDIO: finalVal }
              } else if (outKey === 'HTML') {
                down.data.preview = undefined
                down.data.previewText = undefined
                down.data.outputs = { OUT: finalVal, HTML: finalVal }
              } else {
                down.data.preview = undefined
                down.data.previewText = finalVal
                down.data.outputs = { OUT: finalVal, TEXT: finalVal }
              }
            }
            down.data.state = 'done'
            down.data.error = undefined
            graph.touch()
          }
        }
      } catch {
        /* ignore malformed node outputs patch */
      }
      continue
    }

    if (p.key === '__PREVIEW_TEXT__') {
      let nextVal = p.value
      const { uniqueKeys, sourcePath } =
        target.data.kind === 'json-preview'
          ? parseVisualConfigUniqueKeys(String(target.data.widgets?.visualConfig ?? ''))
          : { uniqueKeys: [], sourcePath: undefined }
      if (target.data.kind === 'json-preview') {
        const extractedIncoming = extractEmbeddedJson(nextVal)
        if (extractedIncoming.ok) {
          const normalizedIncoming = normalizeArtifactRefsInJson(extractedIncoming.value)
          const deduped = dedupeJsonValueByUniqueKeys(normalizedIncoming, uniqueKeys, sourcePath)
          nextVal = JSON.stringify(deduped.value, null, 2)
        } else {
          nextVal = normalizeArtifactRefsInString(nextVal)
        }
      }
      // 开启缓存模式的 JSON 预览收到实时推送时，对数组数据做增量合并去重，防止并发子智能体互相覆盖或空数组冲掉旧数据
      if (target.data.kind === 'json-preview' && target.data.widgets?.cacheMode === true) {
        const existingRaw = String(target.data.previewText ?? '').trim()
        if (existingRaw) {
          try {
            const existingParsed = normalizeArtifactRefsInJson(JSON.parse(existingRaw) as unknown)
            const incomingParsed = normalizeArtifactRefsInJson(JSON.parse(nextVal) as unknown)
            if (Array.isArray(existingParsed) && Array.isArray(incomingParsed)) {
              if (incomingParsed.length === 0 && existingParsed.length > 0) {
                nextVal = JSON.stringify(existingParsed, null, 2)
              } else {
                const { items: merged } = mergeArraysWithUniqueKeys(
                  existingParsed,
                  incomingParsed,
                  uniqueKeys,
                )
                nextVal = JSON.stringify(normalizeArtifactRefsInJson(merged), null, 2)
              }
            }
          } catch {
            /* fallback to nextVal */
          }
        }
      }
      target.data.preview = undefined
      target.data.previewText = nextVal || undefined
      target.data.outputs = nextVal
        ? {
            JSON: nextVal,
            OUT: nextVal,
            TEXT: nextVal,
          }
        : undefined
      target.data.state = nextVal ? 'done' : 'idle'
      graph.touch()
      continue
    }

    // 分镜 / Canvas 分镜 / 卡片列表节点自身由用户对话生成的列表数据不受节点锁定拦截
    const isSelfStoryboardPatch =
      (target.data.kind === 'storyboard' ||
        target.data.kind === 'canvas-storyboard' ||
        target.data.kind === 'card-list') &&
      (p.key === 'items' ||
        p.key === 'cardListJson' ||
        p.key === 'bgmUrl' ||
        p.key === 'bgmVolume' ||
        p.key === 'sfxVolume' ||
        p.key === 'masterVolume' ||
        p.key === 'resolution' ||
        p.key === 'fps' ||
        p.key === 'background')
    if (p.key === 'taskRev' && target.data.kind === 'task-list') {
      graph.updateWidget(p.nodeId, 'taskRev', p.value)
      continue
    }
    if (target.data.locked === true && !isSelfStoryboardPatch) continue
    if (p.key === 'visualConfig') {
      if (isVisualConfigLocked(target.data.widgets?.visualConfig)) continue
      syncConnectedVisualConfig(graph, p.nodeId, p.value)
      continue
    }
    if (p.key === 'goalActive' && target.data.kind === 'goal-agent') {
      graph.updateWidget(p.nodeId, 'goalActive', p.value === 'true')
      continue
    }
    graph.updateWidget(p.nodeId, p.key, p.value)
  }
}

/** 订阅后端常驻实时事件流（接收后台子任务的状态、日志、聊天记录推送） */
export function useLivePatchEvents(): void {
  const graph = useGraphStore()
  const settings = useSettingsStore()
  let es: EventSource | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const clearReconnect = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  const close = () => {
    clearReconnect()
    if (es) {
      es.close()
      es = null
    }
  }

  const connect = (baseUrl: string) => {
    close()
    if (disposed) return
    try {
      const root = baseUrl.replace(/\/+$/, '')
      const source = new EventSource(`${root}/api/agent/live-events`)
      es = source
      source.onmessage = (ev) => {
        if (!ev.data) return
        try {
          const parsed = JSON.parse(ev.data) as {
            type?: string
            patches?: LiveWidgetPatch[]
          }
          if (parsed?.type === 'widget-sync' && Array.isArray(parsed.patches)) {
            applyNodeWidgetPatches(graph, parsed.patches)
          }
        } catch {
          /* ignore malformed event */
        }
      }
      source.onerror = () => {
        if (disposed || es !== source) return
        if (source.readyState === EventSource.CLOSED) {
          clearReconnect()
          reconnectTimer = setTimeout(() => {
            if (!disposed) connect(settings.normalizedUrl)
          }, 2500)
        }
      }
    } catch {
      clearReconnect()
      reconnectTimer = setTimeout(() => {
        if (!disposed) connect(settings.normalizedUrl)
      }, 2500)
    }
  }

  watch(
    () => settings.normalizedUrl,
    (url) => connect(url),
    { immediate: true },
  )

  onBeforeUnmount(() => {
    disposed = true
    close()
  })
}
