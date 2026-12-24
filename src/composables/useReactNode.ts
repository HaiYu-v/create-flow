import { computed, watch } from 'vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import type { GraphNodeData, NodeKind, PortType } from '@/types/graph'
import {
  createEmptyMessageTemplateConfig,
  parseMessageTemplatesMap,
  parseOutputFormConfig,
  type AgentMessageTemplateConfig,
  type AgentOutputFormConfig,
} from '@/types/formTool'

export interface ConnectedReactTool {
  id: string
  name: string
  kind: NodeKind
  locked: boolean
  /** 智能体拓扑关系：peer=工具口互联（相互发消息），child=通过「父节点」口挂入的子智能体，parent=本节点「父节点」口连出的父智能体 */
  relation?: 'peer' | 'child' | 'parent'
}

export interface UseReactNodeOptions {
  toolHandles?: string[]
  defaultMaxSteps?: number
  preferOnlineModel?: boolean
  autoSelectModel?: boolean
}

/**
 * Shared ReAct node composable (model selection, maxSteps, connected tools, status label).
 * Used as the frontend base by `AgentNode` (`ReAct`) and derived ReAct nodes like `ApiFilterNode`.
 */
export function useReactNode(
  getId: () => string,
  getData: () => GraphNodeData,
  options: UseReactNodeOptions = {},
) {
  const graph = useGraphStore()
  const models = useModelStore()
  const toolHandles = computed(() => {
    if (options.toolHandles && options.toolHandles.length > 0) {
      return new Set(options.toolHandles)
    }
    const def = NODE_DEFS[getData().kind]
    const handles = new Set<string>()
    for (const port of def?.inputs ?? []) {
      if (port.type === 'TOOL') handles.add(port.id)
    }
    for (const extra of def?.extraToolHandles ?? []) {
      handles.add(extra)
    }
    if (handles.size === 0) handles.add('tools')
    return handles
  })
  const defaultMaxSteps = options.defaultMaxSteps ?? 200
  const preferOnlineModel = options.preferOnlineModel ?? true
  const autoSelectModel = options.autoSelectModel ?? true

  const textModelGroups = computed(() => models.groupedModelsFor('text', { excludeCli: true }))

  const model = computed({
    get: () => String(getData().widgets.model ?? ''),
    set: (v: string) => graph.updateWidget(getId(), 'model', v),
  })

  const reasoningEffort = computed({
    get: () => String(getData().widgets.reasoningEffort ?? ''),
    set: (v: string) => graph.updateWidget(getId(), 'reasoningEffort', v),
  })

  watch(
    textModelGroups,
    (groups) => {
      if (!autoSelectModel) return
      if (!model.value) {
        const apiGroup = preferOnlineModel
          ? groups.find((g) => g.id !== 'local-cli' && !g.id.startsWith('cli-group:') && g.models.length > 0)
          : undefined
        const first = apiGroup?.models[0]?.id ?? groups[0]?.models[0]?.id
        if (first) model.value = first
      }
    },
    { immediate: true },
  )

  const maxSteps = computed({
    get: () => {
      const n = Number(getData().widgets.maxSteps)
      return Number.isFinite(n) && n >= 2 ? Math.min(500, Math.round(n)) : defaultMaxSteps
    },
    set: (v: number) => {
      const n = Number(v)
      const clamped = Number.isFinite(n) ? Math.max(2, Math.min(500, Math.round(n))) : defaultMaxSteps
      graph.updateWidget(getId(), 'maxSteps', clamped)
    },
  })

  const toolOrderIds = computed<string[]>(() => {
    const raw = getData().widgets?.toolOrder
    if (typeof raw !== 'string' || !raw.trim()) return []
    try {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        return parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      }
    } catch {
      /* ignore */
    }
    return []
  })

  function setToolOrder(orderedIds: string[]) {
    const unique: string[] = []
    const seen = new Set<string>()
    for (const id of orderedIds) {
      if (id && !seen.has(id)) {
        seen.add(id)
        unique.push(id)
      }
    }
    graph.updateWidget(getId(), 'toolOrder', JSON.stringify(unique))
  }

  const connectedTools = computed<ConnectedReactTool[]>(() => {
    const id = getId()
    const selfIsAgent = NODE_DEFS[getData().kind]?.isAgentBased === true
    const list: ConnectedReactTool[] = []
    const seen = new Set<string>()

    const pushTool = (node: (typeof graph.nodes)[number], relation?: 'peer' | 'child' | 'parent') => {
      if (seen.has(node.id)) return
      seen.add(node.id)
      let isLocked = node.data.locked === true
      if (!isLocked && node.data.kind === 'json-preview') {
        const rawCfg = String(node.data.widgets?.visualConfig ?? '')
        if (rawCfg.trim()) {
          try {
            const parsed = JSON.parse(rawCfg) as { locked?: unknown }
            if (parsed?.locked === true) isLocked = true
          } catch {
            /* ignore */
          }
        }
      }
      list.push({
        id: node.id,
        name: node.data.title.trim() || node.id,
        kind: node.data.kind,
        locked: isLocked,
        ...(relation ? { relation } : {}),
      })
    }

    for (const edge of graph.edges) {
      // 1. 连入本节点工具口的边（可能是普通工具、子智能体「父节点」→「工具」，或平级「工具」↔「工具」）
      if (edge.target === id && edge.targetHandle && toolHandles.value.has(edge.targetHandle)) {
        const src = graph.nodes.find((n) => n.id === edge.source)
        if (!src) continue
        const srcDef = NODE_DEFS[src.data.kind]
        const srcIsToolInput = Boolean(
          edge.sourceHandle &&
            srcDef?.inputs.some((p) => p.id === edge.sourceHandle && p.type === 'TOOL'),
        )
        const relation: 'peer' | 'child' | undefined =
          selfIsAgent && srcDef?.isAgentBased
            ? srcIsToolInput
              ? 'peer'
              : 'child'
            : undefined
        pushTool(src, relation)
        continue
      }

      // 2. 本节点工具口主动连出到另一智能体工具口的互联边（tools ↔ tools）
      if (
        selfIsAgent &&
        edge.source === id &&
        edge.sourceHandle &&
        toolHandles.value.has(edge.sourceHandle)
      ) {
        const dst = graph.nodes.find((n) => n.id === edge.target)
        if (!dst) continue
        const dstDef = NODE_DEFS[dst.data.kind]
        const dstIsToolInput = Boolean(
          edge.targetHandle &&
            dstDef?.inputs.some((p) => p.id === edge.targetHandle && p.type === 'TOOL'),
        )
        if (dstDef?.isAgentBased && dstIsToolInput) {
          pushTool(dst, 'peer')
        }
        continue
      }

      // 3. 本节点作为子智能体连出到父智能体工具口的边（AGENT_TOOL → tools）
      if (selfIsAgent && edge.source === id && edge.sourceHandle === 'AGENT_TOOL') {
        const dst = graph.nodes.find((n) => n.id === edge.target)
        if (!dst) continue
        const dstDef = NODE_DEFS[dst.data.kind]
        const dstIsToolInput = Boolean(
          edge.targetHandle &&
            dstDef?.inputs.some((p) => p.id === edge.targetHandle && p.type === 'TOOL'),
        )
        if (dstDef?.isAgentBased && dstIsToolInput) {
          pushTool(dst, 'parent')
        }
      }
    }
    const order = toolOrderIds.value
    if (order.length > 0) {
      const rank = new Map(order.map((tid, idx) => [tid, idx]))
      list.sort((a, b) => {
        const ra = rank.has(a.id) ? rank.get(a.id)! : Number.MAX_SAFE_INTEGER
        const rb = rank.has(b.id) ? rank.get(b.id)! : Number.MAX_SAFE_INTEGER
        return ra - rb
      })
    }
    return list
  })

  const connectedInputs = computed(() => {
    const id = getId()
    const def = NODE_DEFS[getData().kind]
    const dataInputIds = new Set(
      (def?.inputs ?? [])
        .filter((p) => p.type !== 'TOOL' && p.type !== 'CONFIG')
        .map((p) => p.id),
    )
    return graph.edges
      .filter(
        (e) =>
          e.target === id &&
          Boolean(e.targetHandle) &&
          dataInputIds.has(e.targetHandle!) &&
          !toolHandles.value.has(e.targetHandle!),
      )
      .map((e) => {
        const src = graph.nodes.find((n) => n.id === e.source)
        const srcDef = src ? NODE_DEFS[src.data.kind] : undefined
        const outPort = srcDef?.outputs.find((o) => o.id === e.sourceHandle) ?? srcDef?.outputs[0]
        const portType: PortType = outPort?.type ?? 'MEDIA'
        return {
          id: e.id,
          label: src?.data.title?.trim() || src?.id || '输入',
          portType,
        }
      })
  })

  const statusLabel = computed(() => {
    const st = getData().state
    if (st === 'running') return '执行中…'
    if (st === 'done') return '已完成'
    if (st === 'error') return '执行失败'
    return '待执行'
  })

  function toolBadgeClass(kind: NodeKind): string {
    if (kind === 'agent') return 'bg-violet-500/15 text-violet-300'
    if (kind === 'chat-agent') return 'bg-indigo-500/15 text-indigo-300'
    if (NODE_DEFS[kind]?.isAgentBased) return 'bg-violet-500/15 text-violet-300'
    if (kind === 'jev-judge') return 'bg-emerald-500/15 text-emerald-300'
    if (kind === 'text-to-image' || kind === 'sfx-skill') return 'bg-fuchsia-500/15 text-fuchsia-300'
    if (kind === 'text-to-audio') return 'bg-amber-500/15 text-amber-300'
    if (kind === 'text-input') return 'bg-sky-500/15 text-sky-300'
    if (kind === 'image-input') return 'bg-fuchsia-500/15 text-fuchsia-300'
    if (kind === 'prompt-template') return 'bg-amber-500/15 text-amber-300'
    if (kind === 'task-list') return 'bg-sky-500/15 text-sky-300'
    if (kind === 'text-tree') return 'bg-teal-500/15 text-teal-300'
    if (kind === 'argument-dag') return 'bg-rose-500/15 text-rose-300'
    if (kind === 'agent-memory') return 'bg-violet-500/15 text-violet-300'
    if (kind === 'python-scripts' || kind === 'ffmpeg-skill') return 'bg-amber-500/15 text-amber-300'
    if (kind === 'git-repo') return 'bg-orange-500/15 text-orange-300'
    if (kind === 'ego-skill' || kind === 'media-capture') return 'bg-cyan-500/15 text-cyan-300'
    if (kind === 'douyin-cli') return 'bg-pink-500/15 text-pink-300'
    if (kind === 'shell-cli' || kind === 'cli-client') return 'bg-emerald-500/15 text-emerald-300'
    if (kind === 'web-search') return 'bg-sky-500/15 text-sky-300'
    if (kind === 'json-preview') return 'bg-teal-500/15 text-teal-300'
    if (kind === 'preview') return 'bg-sky-500/15 text-sky-300'
    if (kind === 'vector-kb') return 'bg-indigo-500/15 text-indigo-300'
    if (kind === 'api-request') return 'bg-emerald-500/15 text-emerald-300'
    return 'bg-sky-500/15 text-sky-300'
  }

  const toolNotes = computed<Record<string, string>>(() => {
    const raw = getData().widgets.toolNotes
    if (typeof raw !== 'string' || !raw.trim()) return {}
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, string> = {}
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string') out[k] = v
        }
        return out
      }
    } catch {
      /* ignore */
    }
    return {}
  })

  function getToolNote(toolNodeId: string): string {
    return toolNotes.value[toolNodeId] ?? ''
  }

  function setToolNote(toolNodeId: string, note: string) {
    const next = { ...toolNotes.value }
    if (note) {
      next[toolNodeId] = note
    } else {
      delete next[toolNodeId]
    }
    graph.updateWidget(getId(), 'toolNotes', JSON.stringify(next))
  }

  const toolReadOnlyMap = computed<Record<string, boolean>>(() => {
    const raw = getData().widgets.toolReadOnly
    if (typeof raw !== 'string' || !raw.trim()) return {}
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, boolean> = {}
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v === true) out[k] = true
        }
        return out
      }
    } catch {
      /* ignore */
    }
    return {}
  })

  function isToolReadOnly(toolNodeId: string): boolean {
    return toolReadOnlyMap.value[toolNodeId] === true
  }

  function setToolReadOnly(toolNodeId: string, readOnly: boolean) {
    const next = { ...toolReadOnlyMap.value }
    if (readOnly) {
      next[toolNodeId] = true
    } else {
      delete next[toolNodeId]
    }
    graph.updateWidget(getId(), 'toolReadOnly', JSON.stringify(next))
  }

  const toolCanCreateTaskMap = computed<Record<string, boolean>>(() => {
    const raw = getData().widgets.toolCanCreateTask
    if (typeof raw !== 'string' || !raw.trim()) return {}
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, boolean> = {}
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v === true) out[k] = true
        }
        return out
      }
    } catch {
      /* ignore */
    }
    return {}
  })

  function canCreateTask(toolNodeId: string): boolean {
    return toolCanCreateTaskMap.value[toolNodeId] === true
  }

  function setCanCreateTask(toolNodeId: string, allow: boolean) {
    const next = { ...toolCanCreateTaskMap.value }
    if (allow) {
      next[toolNodeId] = true
      // 开启创建任务权限时，若同时处于只读则自动取消只读
      if (toolReadOnlyMap.value[toolNodeId]) {
        setToolReadOnly(toolNodeId, false)
      }
    } else {
      delete next[toolNodeId]
    }
    graph.updateWidget(getId(), 'toolCanCreateTask', JSON.stringify(next))
  }

  const toolCanManageJsonMap = computed<Record<string, boolean>>(() => {
    const raw = getData().widgets.toolCanManageJson
    if (typeof raw !== 'string' || !raw.trim()) return {}
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, boolean> = {}
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v === true) out[k] = true
        }
        return out
      }
    } catch {
      /* ignore */
    }
    return {}
  })

  function canManageJson(toolNodeId: string): boolean {
    return toolCanManageJsonMap.value[toolNodeId] === true
  }

  function setCanManageJson(toolNodeId: string, allow: boolean) {
    const next = { ...toolCanManageJsonMap.value }
    if (allow) {
      next[toolNodeId] = true
      // 开启管理权限时，若同时处于只读则自动取消只读
      if (toolReadOnlyMap.value[toolNodeId]) {
        setToolReadOnly(toolNodeId, false)
      }
    } else {
      delete next[toolNodeId]
    }
    graph.updateWidget(getId(), 'toolCanManageJson', JSON.stringify(next))
  }

  const toolCanEditDagMap = computed<Record<string, boolean>>(() => {
    const raw = getData().widgets.toolCanEditDag
    if (typeof raw !== 'string' || !raw.trim()) return {}
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, boolean> = {}
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v === true) out[k] = true
        }
        return out
      }
    } catch {
      /* ignore */
    }
    return {}
  })

  function canEditDag(toolNodeId: string): boolean {
    return toolCanEditDagMap.value[toolNodeId] === true
  }

  function setCanEditDag(toolNodeId: string, allow: boolean) {
    const next = { ...toolCanEditDagMap.value }
    if (allow) {
      next[toolNodeId] = true
    } else {
      delete next[toolNodeId]
    }
    graph.updateWidget(getId(), 'toolCanEditDag', JSON.stringify(next))
  }

  const toolTaskExcludeInputFieldsMap = computed<Record<string, string>>(() => {
    const raw = getData().widgets.toolTaskExcludeInputFields
    if (typeof raw !== 'string' || !raw.trim()) return {}
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, string> = {}
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string' && v.trim()) out[k] = v
        }
        return out
      }
    } catch {
      /* ignore */
    }
    return {}
  })

  function getTaskExcludeInputFields(toolNodeId: string): string {
    return toolTaskExcludeInputFieldsMap.value[toolNodeId] ?? ''
  }

  function setTaskExcludeInputFields(toolNodeId: string, rawFields: string) {
    const next = { ...toolTaskExcludeInputFieldsMap.value }
    if (rawFields.trim()) {
      next[toolNodeId] = rawFields
    } else {
      delete next[toolNodeId]
    }
    graph.updateWidget(getId(), 'toolTaskExcludeInputFields', JSON.stringify(next))
  }

  const outputFormConfig = computed<AgentOutputFormConfig>(() =>
    parseOutputFormConfig(getData().widgets?.outputFormConfig),
  )

  function setOutputFormConfig(cfg: AgentOutputFormConfig) {
    graph.updateWidget(getId(), 'outputFormConfig', JSON.stringify(cfg))
  }

  const messageTemplatesMap = computed<Record<string, AgentMessageTemplateConfig>>(() =>
    parseMessageTemplatesMap(getData().widgets?.toolMessageTemplates),
  )

  function getMessageTemplate(toolNodeId: string): AgentMessageTemplateConfig {
    return messageTemplatesMap.value[toolNodeId] ?? createEmptyMessageTemplateConfig()
  }

  function setMessageTemplate(toolNodeId: string, cfg: AgentMessageTemplateConfig) {
    const next = { ...messageTemplatesMap.value }
    if (!cfg.enabled && !cfg.template.trim() && cfg.fields.length === 0) {
      delete next[toolNodeId]
    } else {
      next[toolNodeId] = cfg
    }
    graph.updateWidget(getId(), 'toolMessageTemplates', JSON.stringify(next))
  }

  const blockParentReplyMap = computed<Record<string, boolean>>(() => {
    const raw = getData().widgets?.toolBlockParentReply
    if (typeof raw !== 'string' || !raw.trim()) return {}
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, boolean> = {}
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v === true) out[k] = true
        }
        return out
      }
    } catch {
      /* ignore */
    }
    return {}
  })

  function isParentReplyBlocked(toolNodeId: string): boolean {
    return blockParentReplyMap.value[toolNodeId] === true
  }

  function setParentReplyBlocked(toolNodeId: string, blocked: boolean) {
    const next = { ...blockParentReplyMap.value }
    if (blocked) {
      next[toolNodeId] = true
    } else {
      delete next[toolNodeId]
    }
    graph.updateWidget(getId(), 'toolBlockParentReply', JSON.stringify(next))
  }

  const blockChildDispatchMap = computed<Record<string, boolean>>(() => {
    const raw = getData().widgets?.toolBlockChildDispatch
    if (typeof raw !== 'string' || !raw.trim()) return {}
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, boolean> = {}
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v === true) out[k] = true
        }
        return out
      }
    } catch {
      /* ignore */
    }
    return {}
  })

  function isChildDispatchBlocked(toolNodeId: string): boolean {
    return blockChildDispatchMap.value[toolNodeId] === true
  }

  function setChildDispatchBlocked(toolNodeId: string, blocked: boolean) {
    const next = { ...blockChildDispatchMap.value }
    if (blocked) {
      next[toolNodeId] = true
    } else {
      delete next[toolNodeId]
    }
    graph.updateWidget(getId(), 'toolBlockChildDispatch', JSON.stringify(next))
  }

  return {
    textModelGroups,
    model,
    reasoningEffort,
    maxSteps,
    connectedTools,
    connectedInputs,
    statusLabel,
    toolBadgeClass,
    toolNotes,
    getToolNote,
    setToolNote,
    isToolReadOnly,
    setToolReadOnly,
    canCreateTask,
    setCanCreateTask,
    canManageJson,
    setCanManageJson,
    canEditDag,
    setCanEditDag,
    getTaskExcludeInputFields,
    setTaskExcludeInputFields,
    outputFormConfig,
    setOutputFormConfig,
    getMessageTemplate,
    setMessageTemplate,
    isParentReplyBlocked,
    setParentReplyBlocked,
    isChildDispatchBlocked,
    setChildDispatchBlocked,
    setToolOrder,
  }
}
