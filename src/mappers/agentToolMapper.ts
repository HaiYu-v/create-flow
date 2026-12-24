import { NODE_DEFS } from '@/data/nodeDefs'
import { parseMessageTemplatesMap, type AgentMessageTemplateConfig } from '@/types/formTool'
import { exposedInputKeysOfNode, parseMultiInputItems } from '@/utils/multiInputHelper'
import type { FlowEdge, FlowNode, NodeKind } from '@/types/graph'
import type { PlanLink, PlanStep } from '@/types/plan'
import { outputPortId, outputPortLabel } from './portResolver'
import { buildStepForNode, collectCachedOutputs } from './stepBuilder'

export interface AgentToolEntry {
  toolKind: 'memory' | 'system-prompt' | 'tool-manager' | 'python-scripts' | 'git-repo' | 'project-read' | 'douyin-cli' | 'shell-cli' | 'cli-client' | 'web-search' | 'ego-skill' | 'media-capture' | 'ffmpeg-skill' | 'sfx-skill' | 'json-preview' | 'preview' | 'vector-kb' | 'task-list' | 'text-tree' | 'argument-dag' | 'text-input' | 'image-input' | 'prompt-template' | 'video-read' | 'subtitle-asr' | 'jev-judge' | 'judge' | 'api-request' | 'image-gen' | 'audio-tts' | 'node'
  nodeId: string
  name: string
  nodeKind: NodeKind
  /** 智能体拓扑关系：peer=工具口互联（相互发消息），child=通过「父节点」口挂入的子智能体 */
  agentRelation?: 'peer' | 'child' | 'parent'
  /** 智能体通信消息模板配置（开启后 AI 填写表单，按模板拼接发送） */
  messageTemplate?: AgentMessageTemplateConfig
  /** 是否禁止向该父节点回复/汇报 */
  blockParentReply?: boolean
  /** 是否禁止向该子智能体派发任务 */
  blockChildDispatch?: boolean
  description?: string
  usageNote?: string
  inputPorts?: Array<{ id: string; label: string; type: string; optional?: boolean }>
  locked?: boolean
  readOnly?: boolean
  /** 任务列表工具是否允许创建任务（默认 false，仅允许查询和修改） */
  canCreateTask?: boolean
  /** 任务列表工具禁止获取的任务输入 (input_data) 字段路径列表 */
  taskExcludeInputFields?: string[]
  /** JSON 预览工具是否允许管理（修改/删除/清空/覆写；默认 false，仅允许预览和新增） */
  canManageJson?: boolean
  /** 论点树工具是否允许编辑（默认 false，仅提供只读工具） */
  canEditDag?: boolean
  writePrompt?: string
  items?: string
  content?: string
  /** 预览节点当前内容快照 */
  previewData?: {
    text?: string
    image?: string
    images?: string[]
    video?: string
    audio?: string
    html?: string
  }
  /** 工具管理节点禁用（取消勾选）的 tool 名称列表 */
  disabledTools?: string[]
  maxItems?: number
  maxChars?: number
  scriptsDir?: string
  scripts?: string
  cwd?: string
  shell?: 'auto' | 'powershell' | 'cmd' | 'bash'
  cliConfigJson?: string
  messagesJson?: string
  timeoutSec?: number
  note?: string
  fineScanMaxSec?: number
  maxDownloadSec?: number
  clipMinHeight?: number
  clipMaxHeight?: number
  clipWithAudio?: boolean
  webSearchConfig?: {
    provider?: 'deepseek' | 'agent-reach'
    baseUrl?: string
    apiKeyEnv?: string
    channel?: string
    cliPath?: string
    defaultCount?: number
  }
  visualConfig?: string
  taskTableName?: string
  treeJson?: string
  dagJson?: string
  upstreamVariables?: string[]
  kbId?: string
  topK?: number
  chunkSize?: number
  chunkOverlap?: number
  embedConfig?: { mode?: 'local' | 'api'; baseUrl?: string; apiKeyEnv?: string; model?: string }
  step?: PlanStep
  forwardedInputs: Record<string, PlanLink>
}

export interface AgentToolExtraction {
  agentToolEdgeIds: Set<string>
  agentToolOwnedNodeIds: Set<string>
  toolsByAgent: Map<string, AgentToolEntry[]>
}

/**
 * 动态获取节点的工具输入口集合：
 * 自动读取 `NODE_DEFS[kind]` 中所有 `type === 'TOOL'` 的输入口与 `extraToolHandles`，
 * 新增基于 `defineAgentNode` 的 ReAct 派生节点无需在此处手工登记。
 */
function getReactToolHandles(kind: NodeKind): Set<string> | null {
  const def = NODE_DEFS[kind]
  if (!def) return null
  const handles = new Set<string>()
  for (const port of def.inputs) {
    if (port.type === 'TOOL') handles.add(port.id)
  }
  for (const extra of def.extraToolHandles ?? []) {
    handles.add(extra)
  }
  return handles.size > 0 ? handles : null
}

/** 判断一条边是否为两个智能体顶部工具口双向互联（tools ↔ tools） */
function isPeerToolEdge(byId: Map<string, FlowNode>, edge: FlowEdge): boolean {
  const src = byId.get(edge.source)
  const dst = byId.get(edge.target)
  if (!src || !dst) return false
  if (!NODE_DEFS[src.data.kind]?.isAgentBased || !NODE_DEFS[dst.data.kind]?.isAgentBased) {
    return false
  }
  const srcHandles = getReactToolHandles(src.data.kind)
  const dstHandles = getReactToolHandles(dst.data.kind)
  return Boolean(
    edge.sourceHandle &&
      edge.targetHandle &&
      srcHandles?.has(edge.sourceHandle) &&
      dstHandles?.has(edge.targetHandle),
  )
}

function isReactToolEdge(byId: Map<string, FlowNode>, edge: FlowEdge): boolean {
  if (isPeerToolEdge(byId, edge)) return true
  const target = byId.get(edge.target)
  if (!target) return false
  const handles = getReactToolHandles(target.data.kind)
  if (!handles || !edge.targetHandle) return false
  if (handles.has(edge.targetHandle)) return true
  if (
    target.data.kind === 'api-filter' &&
    (edge.targetHandle === 'visualConfig' || edge.targetHandle === 'VISUAL_CONFIG')
  ) {
    return true
  }
  return false
}

/**
 * Shared ReAct tool extractor for `ReAct` (`agent`) and all derived Agent/ReAct nodes.
 */
export function extractAgentTools(execNodes: FlowNode[], edges: FlowEdge[]): AgentToolExtraction {
  const byId = new Map(execNodes.map((n) => [n.id, n]))
  const agentToolEdgeIds = new Set<string>()
  const agentToolOwnedNodeIds = new Set<string>()
  const toolsByAgent = new Map<string, AgentToolEntry[]>()

  const reactNodes = execNodes.filter((n) => Boolean(getReactToolHandles(n.data.kind)))
  for (const agentNode of reactNodes) {
    const allowedHandles = getReactToolHandles(agentNode.data.kind)!
    const incoming = edges.filter(
      (e) =>
        (e.target === agentNode.id && Boolean(e.targetHandle && allowedHandles.has(e.targetHandle))) ||
        (e.source === agentNode.id && isPeerToolEdge(byId, e)),
    )
    const parentEdges = NODE_DEFS[agentNode.data.kind]?.isAgentBased
      ? edges.filter((e) => {
          if (e.source !== agentNode.id || isPeerToolEdge(byId, e)) return false
          const dst = byId.get(e.target)
          if (!dst || !NODE_DEFS[dst.data.kind]?.isAgentBased) return false
          const dstHandles = getReactToolHandles(dst.data.kind)
          return Boolean(e.targetHandle && dstHandles?.has(e.targetHandle))
        })
      : []
    if (incoming.length === 0 && parentEdges.length === 0) continue

    let toolNotesMap: Record<string, string> = {}
    const rawToolNotes = agentNode.data.widgets?.toolNotes
    if (typeof rawToolNotes === 'string' && rawToolNotes.trim()) {
      try {
        const parsed = JSON.parse(rawToolNotes) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          toolNotesMap = parsed as Record<string, string>
        }
      } catch {
        toolNotesMap = {}
      }
    }

    let toolReadOnlyMap: Record<string, boolean> = {}
    const rawToolReadOnly = agentNode.data.widgets?.toolReadOnly
    if (typeof rawToolReadOnly === 'string' && rawToolReadOnly.trim()) {
      try {
        const parsed = JSON.parse(rawToolReadOnly) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (v === true) toolReadOnlyMap[k] = true
          }
        }
      } catch {
        toolReadOnlyMap = {}
      }
    }

    let toolCanCreateTaskMap: Record<string, boolean> = {}
    const rawToolCanCreateTask = agentNode.data.widgets?.toolCanCreateTask
    if (typeof rawToolCanCreateTask === 'string' && rawToolCanCreateTask.trim()) {
      try {
        const parsed = JSON.parse(rawToolCanCreateTask) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (v === true) toolCanCreateTaskMap[k] = true
          }
        }
      } catch {
        toolCanCreateTaskMap = {}
      }
    }

    let toolCanManageJsonMap: Record<string, boolean> = {}
    const rawToolCanManageJson = agentNode.data.widgets?.toolCanManageJson
    if (typeof rawToolCanManageJson === 'string' && rawToolCanManageJson.trim()) {
      try {
        const parsed = JSON.parse(rawToolCanManageJson) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (v === true) toolCanManageJsonMap[k] = true
          }
        }
      } catch {
        toolCanManageJsonMap = {}
      }
    }

    let toolCanEditDagMap: Record<string, boolean> = {}
    const rawToolCanEditDag = agentNode.data.widgets?.toolCanEditDag
    if (typeof rawToolCanEditDag === 'string' && rawToolCanEditDag.trim()) {
      try {
        const parsed = JSON.parse(rawToolCanEditDag) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (v === true) toolCanEditDagMap[k] = true
          }
        }
      } catch {
        toolCanEditDagMap = {}
      }
    }

    let toolTaskExcludeInputFieldsMap: Record<string, string[]> = {}
    const rawTaskExclude = agentNode.data.widgets?.toolTaskExcludeInputFields
    if (typeof rawTaskExclude === 'string' && rawTaskExclude.trim()) {
      try {
        const parsed = JSON.parse(rawTaskExclude) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof v === 'string' && v.trim()) {
              const fields = v
                .split(/[,，\s]+/)
                .map((s) => s.trim())
                .filter(Boolean)
              if (fields.length > 0) toolTaskExcludeInputFieldsMap[k] = fields
            }
          }
        }
      } catch {
        toolTaskExcludeInputFieldsMap = {}
      }
    }

    const toolMessageTemplatesMap = parseMessageTemplatesMap(
      agentNode.data.widgets?.toolMessageTemplates,
    )
    let blockParentReplyMap: Record<string, boolean> = {}
    const rawBlockParentReply = agentNode.data.widgets?.toolBlockParentReply
    if (typeof rawBlockParentReply === 'string' && rawBlockParentReply.trim()) {
      try {
        const parsed = JSON.parse(rawBlockParentReply) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (v === true) blockParentReplyMap[k] = true
          }
        }
      } catch {
        blockParentReplyMap = {}
      }
    }

    let blockChildDispatchMap: Record<string, boolean> = {}
    const rawBlockChildDispatch = agentNode.data.widgets?.toolBlockChildDispatch
    if (typeof rawBlockChildDispatch === 'string' && rawBlockChildDispatch.trim()) {
      try {
        const parsed = JSON.parse(rawBlockChildDispatch) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (v === true) blockChildDispatchMap[k] = true
          }
        }
      } catch {
        blockChildDispatchMap = {}
      }
    }

    const entries: AgentToolEntry[] = []
    const seenToolNodeIds = new Set<string>()
    for (const edge of incoming) {
      const peerEdge = isPeerToolEdge(byId, edge)
      const src = peerEdge
        ? byId.get(edge.source === agentNode.id ? edge.target : edge.source)
        : byId.get(edge.source)
      if (!src || seenToolNodeIds.has(src.id)) continue
      seenToolNodeIds.add(src.id)
      const agentRelation: 'peer' | 'child' | undefined = peerEdge
        ? 'peer'
        : NODE_DEFS[agentNode.data.kind]?.isAgentBased && NODE_DEFS[src.data.kind]?.isAgentBased
          ? 'child'
          : undefined
      const usageNote = typeof toolNotesMap[src.id] === 'string' ? toolNotesMap[src.id].trim() || undefined : undefined
      const toolReadOnly = toolReadOnlyMap[src.id] === true

      agentToolEdgeIds.add(edge.id)
      // Also mark any companion VISUAL_CONFIG edge from this source node to an api-filter node
      if (agentNode.data.kind === 'api-filter') {
        for (const ve of edges) {
          if (
            ve.source === src.id &&
            ve.target === agentNode.id &&
            (ve.targetHandle === 'visualConfig' || ve.targetHandle === 'VISUAL_CONFIG')
          ) {
            agentToolEdgeIds.add(ve.id)
          }
        }
      }
      const otherOutgoing = edges.some(
        (e) => e.source === src.id && !isReactToolEdge(byId, e),
      )
      // 若双方通过工具口形成互连环路（含 tools ↔ tools 平级互联），则不互相吞并，避免节点从顶层计划消失
      const hasReverseToolPath = (fromId: string, targetId: string): boolean => {
        const seen = new Set<string>([fromId])
        const queue = [fromId]
        while (queue.length > 0) {
          const cur = queue.shift()!
          for (const e of edges) {
            if (e.source !== cur || !isReactToolEdge(byId, e)) continue
            if (e.target === targetId) return true
            if (!seen.has(e.target)) {
              seen.add(e.target)
              queue.push(e.target)
            }
          }
        }
        return false
      }
      const hasDataIncoming = edges.some(
        (e) => e.target === src.id && !isReactToolEdge(byId, e) && e.targetHandle !== 'visualConfig' && e.targetHandle !== 'VISUAL_CONFIG',
      )
      if (!peerEdge && !otherOutgoing && !hasDataIncoming && !hasReverseToolPath(agentNode.id, src.id)) {
        agentToolOwnedNodeIds.add(src.id)
      }

      const name = src.data.title.trim() || src.id
      if (src.data.kind === 'agent-memory') {
        const rawMaxItems = Number(src.data.widgets?.maxItems)
        const rawMaxChars = Number(src.data.widgets?.maxChars)
        entries.push({
          toolKind: 'memory',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true || toolReadOnly,
          ...(toolReadOnly ? { readOnly: true } : {}),
          writePrompt: String(src.data.widgets?.writePrompt ?? ''),
          items: String(src.data.widgets?.items ?? ''),
          content: String(src.data.widgets?.content ?? ''),
          maxItems: Number.isFinite(rawMaxItems) && rawMaxItems >= 0 ? Math.round(rawMaxItems) : 20,
          maxChars: Number.isFinite(rawMaxChars) && rawMaxChars >= 0 ? Math.round(rawMaxChars) : 500,
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'system-prompt') {
        entries.push({
          toolKind: 'system-prompt',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          content: String(src.data.widgets?.content ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'tool-manager') {
        let disabledTools: string[] = []
        const rawDisabled = String(src.data.widgets?.disabledToolsJson ?? '').trim()
        if (rawDisabled) {
          try {
            const parsed = JSON.parse(rawDisabled) as unknown
            if (Array.isArray(parsed)) {
              disabledTools = parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            }
          } catch {
            disabledTools = []
          }
        }
        entries.push({
          toolKind: 'tool-manager',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          disabledTools,
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'web-search') {
        const rawCount = Number(src.data.widgets?.defaultCount)
        const provider = src.data.widgets?.provider === 'deepseek' ? 'deepseek' : 'agent-reach'
        entries.push({
          toolKind: 'web-search',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          note: String(src.data.widgets?.note ?? ''),
          webSearchConfig: {
            provider,
            baseUrl: String(src.data.widgets?.baseUrl ?? 'https://api.deepseek.com'),
            apiKeyEnv: String(src.data.widgets?.apiKeyEnv ?? 'DEEPSEEK_API_KEY'),
            channel: String(src.data.widgets?.channel ?? 'web'),
            cliPath: String(src.data.widgets?.cliPath ?? ''),
            defaultCount: Number.isFinite(rawCount) && rawCount >= 1 ? Math.min(30, Math.round(rawCount)) : 10,
          },
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'git-repo') {
        entries.push({
          toolKind: 'git-repo',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          scriptsDir: String(src.data.widgets?.repoDir ?? ''),
          forwardedInputs: {},
          branch: String(src.data.widgets?.branch ?? 'main'),
        } as AgentToolEntry)
        continue
      }

      if (src.data.kind === 'project-read') {
        const splitList = (raw: unknown): string[] =>
          String(raw ?? '')
            .split(/[\n,;，；]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        let enabledTools: Array<'read' | 'grep' | 'find' | 'ls'> = ['read', 'grep', 'find', 'ls']
        try {
          const parsed = JSON.parse(String(src.data.widgets?.enabledToolsJson ?? '[]')) as unknown
          if (Array.isArray(parsed) && parsed.length > 0) {
            enabledTools = parsed.filter(
              (x): x is 'read' | 'grep' | 'find' | 'ls' =>
                x === 'read' || x === 'grep' || x === 'find' || x === 'ls',
            )
          }
        } catch {
          /* ignore */
        }
        entries.push({
          toolKind: 'project-read',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          cwd: String(src.data.widgets?.rootDir ?? '').trim(),
          projectReadConfig: {
            rootDir: String(src.data.widgets?.rootDir ?? '').trim(),
            includePaths: splitList(src.data.widgets?.includePaths),
            excludePatterns: splitList(src.data.widgets?.excludePatterns),
            enabledTools,
          },
          forwardedInputs: {},
        } as AgentToolEntry)
        continue
      }

      if (src.data.kind === 'python-scripts') {
        entries.push({
          toolKind: 'python-scripts',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          scriptsDir: String(src.data.widgets?.scriptsDir ?? ''),
          scripts: String(src.data.widgets?.scripts ?? '[]'),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'douyin-cli') {
        entries.push({
          toolKind: 'douyin-cli',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          note: String(src.data.widgets?.note ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'shell-cli') {
        const rawTimeout = Number(src.data.widgets?.timeoutSec)
        const shellRaw = String(src.data.widgets?.shell ?? 'auto')
        const shell: 'auto' | 'powershell' | 'cmd' | 'bash' =
          shellRaw === 'powershell' || shellRaw === 'cmd' || shellRaw === 'bash' ? shellRaw : 'auto'
        entries.push({
          toolKind: 'shell-cli',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          cwd: String(src.data.widgets?.cwd ?? '').trim(),
          shell,
          timeoutSec: Number.isFinite(rawTimeout) && rawTimeout >= 5 ? Math.round(rawTimeout) : 60,
          note: String(src.data.widgets?.note ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'cli-client') {
        entries.push({
          toolKind: 'cli-client',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          cliConfigJson: String(src.data.widgets?.cliConfigJson ?? '').trim(),
          messagesJson: String(src.data.widgets?.messagesJson ?? '[]'),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'ego-skill') {
        const rawTimeout = Number(src.data.widgets?.timeoutSec)
        entries.push({
          toolKind: 'ego-skill',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          timeoutSec: Number.isFinite(rawTimeout) && rawTimeout >= 10 ? Math.round(rawTimeout) : 60,
          note: String(src.data.widgets?.note ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'ffmpeg-skill') {
        const rawTimeout = Number(src.data.widgets?.timeoutSec)
        entries.push({
          toolKind: 'ffmpeg-skill',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          timeoutSec: Number.isFinite(rawTimeout) && rawTimeout >= 15 ? Math.min(600, Math.round(rawTimeout)) : 300,
          note: String(src.data.widgets?.note ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'sfx-skill') {
        entries.push({
          toolKind: 'sfx-skill',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          note: String(src.data.widgets?.note ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'json-preview') {
        const rawVisualConfig = String(src.data.widgets?.visualConfig ?? '')
        let configLocked = false
        if (rawVisualConfig.trim()) {
          try {
            const parsed = JSON.parse(rawVisualConfig) as { locked?: unknown }
            configLocked = parsed?.locked === true
          } catch {
            /* ignore */
          }
        }
        const curJsonContent = String(
          src.data.previewText ?? src.data.outputs?.JSON ?? src.data.outputs?.TEXT ?? src.data.outputs?.OUT ?? '',
        ).trim()
        entries.push({
          toolKind: 'json-preview',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true || configLocked,
          ...(toolReadOnly ? { readOnly: true } : {}),
          canManageJson: !toolReadOnly && toolCanManageJsonMap[src.id] === true,
          visualConfig: rawVisualConfig,
          content: curJsonContent,
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'task-list') {
        const isLocked = src.data.locked === true || toolReadOnly
        const allowCreate = !isLocked && toolCanCreateTaskMap[src.id] === true
        const excludeInputFields = toolTaskExcludeInputFieldsMap[src.id]
        entries.push({
          toolKind: 'task-list',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: isLocked,
          ...(toolReadOnly ? { readOnly: true } : {}),
          canCreateTask: allowCreate,
          ...(excludeInputFields?.length ? { taskExcludeInputFields: excludeInputFields } : {}),
          taskTableName: String(src.data.widgets?.tableName ?? '').trim() || `task-${src.id}`,
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'text-tree') {
        entries.push({
          toolKind: 'text-tree',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          treeJson: String(src.data.widgets?.treeJson ?? '[]'),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'argument-dag') {
        const canEdit = src.data.locked !== true && toolCanEditDagMap[src.id] === true
        entries.push({
          toolKind: 'argument-dag',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: !canEdit,
          canEditDag: canEdit,
          dagJson: String(src.data.widgets?.dagJson ?? '{}'),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'text-input') {
        entries.push({
          toolKind: 'text-input',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true || toolReadOnly,
          ...(toolReadOnly ? { readOnly: true } : {}),
          content: String(src.data.widgets?.text ?? ''),
          items: String(src.data.widgets?.items ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'image-input') {
        entries.push({
          toolKind: 'image-input',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true || toolReadOnly,
          ...(toolReadOnly ? { readOnly: true } : {}),
          content: String(src.data.widgets?.file ?? ''),
          items: String(src.data.widgets?.items ?? ''),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'preview') {
        const cached = collectCachedOutputs(src)
        let images: string[] = []
        if (cached.IMAGES) {
          try {
            const parsed = JSON.parse(cached.IMAGES) as unknown
            if (Array.isArray(parsed)) {
              images = parsed.map((x) => String(x ?? '').trim()).filter(Boolean)
            }
          } catch {
            /* ignore */
          }
        }
        let image = String(cached.IMAGE || src.data.preview || '').trim()
        let video = String(cached.VIDEO || '').trim()
        let audio = String(cached.AUDIO || '').trim()
        let html = String(cached.HTML || '').trim()
        let text = String(cached.TEXT || cached.OUT || src.data.previewText || '').trim()

        // 若预览节点尚未运行缓存，回退读取直连上游节点的最新输出
        if (!text && !image && images.length === 0 && !video && !audio && !html) {
          const inEdge = edges.find((e) => e.target === src.id && e.targetHandle === 'in')
          const up = inEdge ? byId.get(inEdge.source) : undefined
          if (up) {
            if (up.data.kind === 'prompt-template') {
              text = renderPromptTemplateLive(up, Array.from(byId.values()), edges).trim()
            } else {
              const upCached = collectCachedOutputs(up)
              const upPort = outputPortId(up, inEdge?.sourceHandle)
              image = String(upCached.IMAGE || up.data.preview || '').trim()
              video = String(upCached.VIDEO || '').trim()
              audio = String(upCached.AUDIO || '').trim()
              html = String(upCached.HTML || '').trim()
              text = String(
                upCached[upPort] ||
                  upCached.TEXT ||
                  upCached.JSON ||
                  upCached.OUT ||
                  up.data.previewText ||
                  '',
              ).trim()
            }
          }
        }

        entries.push({
          toolKind: 'preview',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true || toolReadOnly,
          ...(toolReadOnly ? { readOnly: true } : {}),
          previewData: {
            ...(text ? { text } : {}),
            ...(image ? { image } : {}),
            ...(images.length > 0 ? { images } : {}),
            ...(video ? { video } : {}),
            ...(audio ? { audio } : {}),
            ...(html ? { html } : {}),
          },
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'prompt-template') {
        const defaultTemplate = String(
          NODE_DEFS['prompt-template'].widgets.find((w) => w.key === 'template')?.default ?? '',
        )
        const upstreamVariables: string[] = []
        const seenVars = new Set<string>()
        for (const e of edges) {
          if (e.target !== src.id) continue
          const up = byId.get(e.source)
          if (!up) continue
          for (const key of exposedInputKeysOfNode(up)) {
            if (!seenVars.has(key)) {
              seenVars.add(key)
              upstreamVariables.push(key)
            }
          }
        }
        entries.push({
          toolKind: 'prompt-template',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true || toolReadOnly,
          ...(toolReadOnly ? { readOnly: true } : {}),
          content: String(src.data.widgets?.template ?? defaultTemplate),
          ...(upstreamVariables.length > 0 ? { upstreamVariables } : {}),
          forwardedInputs: {},
        })
        continue
      }

      if (src.data.kind === 'vector-kb') {
        const rawTopK = Number(src.data.widgets?.topK)
        const rawChunkSize = Number(src.data.widgets?.chunkSize)
        const chunkSizeVal = Number.isFinite(rawChunkSize) && rawChunkSize >= 100 ? Math.round(rawChunkSize) : 500
        const mode = String(src.data.widgets?.embedMode ?? 'local') === 'api' ? 'api' : 'local'
        entries.push({
          toolKind: 'vector-kb',
          nodeId: src.id,
          name,
          nodeKind: src.data.kind,
          ...(usageNote ? { usageNote } : {}),
          locked: src.data.locked === true,
          kbId: String(src.data.widgets?.kbId ?? '').trim() || src.id,
          topK: Number.isFinite(rawTopK) && rawTopK >= 1 ? Math.min(20, Math.round(rawTopK)) : 5,
          chunkSize: chunkSizeVal,
          chunkOverlap: Math.min(120, Math.round(chunkSizeVal * 0.16)),
          embedConfig: {
            mode,
            baseUrl: String(src.data.widgets?.embedBaseUrl ?? '').trim() || undefined,
            apiKeyEnv: String(src.data.widgets?.embedApiKeyEnv ?? '').trim() || undefined,
            model: String(src.data.widgets?.embedModel ?? '').trim() || undefined,
          },
          forwardedInputs: {},
        })
        continue
      }

      const toolStep = buildStepForNode(src, byId, edges)
      if (!toolStep) continue
      const forwardedInputs: Record<string, PlanLink> = {}
      for (const [k, link] of Object.entries(toolStep.inputs)) {
        forwardedInputs[k] = link
      }
      // For text-to-image bound as a tool, also embed any cached reference images wired to its `images` input
      // and any wired base prompt / prompt-template connected to its `prompt` input.
      if (src.data.kind === 'text-to-image') {
        const extRefUrls: string[] = []
        const basePrompts: string[] = []
        for (const e of edges) {
          if (e.target !== src.id) continue
          const refNode = byId.get(e.source)
          if (!refNode) continue
          if (e.targetHandle === 'images') {
            const cached = collectCachedOutputs(refNode)
            if (cached.IMAGE) extRefUrls.push(cached.IMAGE)
          } else if (e.targetHandle === 'prompt') {
            const cached = collectCachedOutputs(refNode)
            const txt =
              refNode.data.kind === 'prompt-template'
                ? renderPromptTemplateLive(refNode, Array.from(byId.values()), edges).trim() ||
                  String(refNode.data.widgets?.template ?? cached.TEXT ?? '').trim()
                : refNode.data.kind === 'system-prompt'
                  ? String(refNode.data.widgets?.content ?? cached.TEXT ?? '').trim()
                  : String(
                      cached.TEXT ??
                        cached.OUT ??
                        refNode.data.widgets?.text ??
                        refNode.data.widgets?.content ??
                        refNode.data.previewText ??
                        '',
                    ).trim()
            if (txt) basePrompts.push(txt)
          }
        }
        if (extRefUrls.length > 0) {
          toolStep.params.refImages = JSON.stringify(extRefUrls)
        }
        if (basePrompts.length > 0) {
          toolStep.params.basePrompt = basePrompts.join('\n')
        }
      }
      if (src.data.kind === 'video-read') {
        for (const e of edges) {
          if (e.target !== src.id || e.targetHandle !== 'video') continue
          const vNode = byId.get(e.source)
          if (!vNode) continue
          const cached = collectCachedOutputs(vNode)
          const vUrl = String(cached.VIDEO ?? vNode.data.preview ?? '').trim()
          if (vUrl) {
            toolStep.params.defaultVideo = vUrl
            break
          }
        }
      }
      // 通用兜底：把连入该工具/子智能体所有非 TOOL/CONFIG 数据端口的上游当前缓存数据打包进 __cachedInputsJson，
      // 这样即使通过智能体对话调用（无顶层 DAG 调度），子智能体（如「数据过滤」连入「临时素材预览」）也能拿到完整输入数据。
      const srcDefForInputs = NODE_DEFS[src.data.kind]
      const cachedInputsMap: Record<string, string> = {}
      const cachedPortValues = new Map<string, string[]>()
      const upstreamPortSources = new Map<string, Array<{ nodeId: string; outKey: string }>>()
      for (const e of edges) {
        if (e.target !== src.id) continue
        const handleId = e.targetHandle || srcDefForInputs?.inputs.find((p) => p.type !== 'TOOL' && p.type !== 'CONFIG')?.id
        if (!handleId) continue
        const portDef = srcDefForInputs?.inputs.find((p) => p.id === handleId)
        if (portDef && (portDef.type === 'TOOL' || portDef.type === 'CONFIG')) continue
        const upNode = byId.get(e.source)
        if (!upNode) continue
        const cached = collectCachedOutputs(upNode)
        const outKey = outputPortId(upNode, e.sourceHandle)
        const srcList = upstreamPortSources.get(handleId) ?? []
        srcList.push({ nodeId: upNode.id, outKey })
        upstreamPortSources.set(handleId, srcList)
        const rawVal =
          cached[outKey] ??
          cached.OUT ??
          cached.JSON ??
          cached.TEXT ??
          cached.IMAGE ??
          cached.VIDEO ??
          cached.AUDIO ??
          (upNode.data.kind === 'prompt-template'
            ? renderPromptTemplateLive(upNode, Array.from(byId.values()), edges)
            : '') ??
          upNode.data.previewText ??
          upNode.data.preview ??
          String(upNode.data.widgets?.text ?? upNode.data.widgets?.content ?? '')
        const val = String(rawVal ?? '').trim()
        if (!val) continue
        const arr = cachedPortValues.get(handleId) ?? []
        arr.push(val)
        cachedPortValues.set(handleId, arr)
      }
      for (const [portId, vals] of cachedPortValues.entries()) {
        if (vals.length === 1) {
          cachedInputsMap[portId] = vals[0]
        } else {
          vals.forEach((v, idx) => {
            cachedInputsMap[`${portId}#${idx + 1}`] = v
          })
        }
      }
      if (Object.keys(cachedInputsMap).length > 0) {
        toolStep.params.__cachedInputsJson = JSON.stringify(cachedInputsMap)
      }
      if (upstreamPortSources.size > 0) {
        const srcObj: Record<string, Array<{ nodeId: string; outKey: string }>> = {}
        for (const [k, v] of upstreamPortSources.entries()) srcObj[k] = v
        toolStep.params.__upstreamPortSourcesJson = JSON.stringify(srcObj)
      }
      if (src.data.kind === 'data-filter') {
        for (const e of edges) {
          if (e.source !== src.id) continue
          if (e.sourceHandle === 'TOOL' || e.targetHandle === 'TOOL' || e.targetHandle === 'VISUAL_CONFIG') continue
          const down = byId.get(e.target)
          if (!down || down.data.kind !== 'json-preview') continue
          const cfgRaw = String(down.data.widgets?.visualConfig ?? '').trim()
          if (!cfgRaw) continue
          try {
            const cfg = JSON.parse(cfgRaw) as {
              selectedFields?: unknown
              fieldLabels?: Record<string, string>
              locked?: unknown
            }
            if (Array.isArray(cfg.selectedFields) && cfg.selectedFields.length > 0) {
              toolStep.params.__downstreamSchemaJson = JSON.stringify({
                fields: cfg.selectedFields.filter((f): f is string => typeof f === 'string' && Boolean(f.trim())),
                labels: cfg.fieldLabels ?? {},
                locked: cfg.locked === true,
              })
              break
            }
          } catch {
            /* ignore */
          }
        }
      }
      toolStep.inputs = {}

      const srcDef = NODE_DEFS[src.data.kind]
      const resolvedToolKind: AgentToolEntry['toolKind'] =
        src.data.kind === 'api-request'
          ? 'api-request'
          : src.data.kind === 'text-to-image'
            ? 'image-gen'
            : src.data.kind === 'text-to-audio'
              ? 'audio-tts'
              : src.data.kind === 'video-read'
                ? 'video-read'
                : src.data.kind === 'media-capture'
                  ? 'media-capture'
                  : src.data.kind === 'subtitle-asr'
                    ? 'subtitle-asr'
                    : src.data.kind === 'jev-judge'
                      ? 'jev-judge'
                      : src.data.kind === 'judge'
                        ? 'judge'
                        : 'node'
      const mediaCaptureExtra =
        src.data.kind === 'media-capture'
          ? {
              timeoutSec:
                Number.isFinite(Number(src.data.widgets?.timeoutSec)) && Number(src.data.widgets?.timeoutSec) >= 10
                  ? Math.min(600, Math.round(Number(src.data.widgets?.timeoutSec)))
                  : 300,
              note: String(src.data.widgets?.note ?? ''),
              fineScanMaxSec:
                Number.isFinite(Number(src.data.widgets?.fineScanMaxSec)) && Number(src.data.widgets?.fineScanMaxSec) >= 15
                  ? Math.min(180, Math.round(Number(src.data.widgets?.fineScanMaxSec)))
                  : 60,
              maxDownloadSec:
                Number.isFinite(Number(src.data.widgets?.maxDownloadSec)) && Number(src.data.widgets?.maxDownloadSec) >= 5
                  ? Math.min(30, Math.round(Number(src.data.widgets?.maxDownloadSec)))
                  : 30,
              clipMinHeight:
                Number.isFinite(Number(src.data.widgets?.clipMinHeight)) && Number(src.data.widgets?.clipMinHeight) >= 0
                  ? Math.round(Number(src.data.widgets?.clipMinHeight))
                  : 720,
              clipMaxHeight:
                Number.isFinite(Number(src.data.widgets?.clipMaxHeight)) && Number(src.data.widgets?.clipMaxHeight) >= 0
                  ? Math.round(Number(src.data.widgets?.clipMaxHeight))
                  : 1080,
              clipWithAudio: src.data.widgets?.clipWithAudio !== false,
            }
          : {}
      const msgTpl =
        agentRelation === 'peer' || agentRelation === 'child'
          ? toolMessageTemplatesMap[src.id]
          : undefined
      entries.push({
        toolKind: resolvedToolKind,
        nodeId: src.id,
        name,
        nodeKind: src.data.kind,
        ...(agentRelation ? { agentRelation } : {}),
        ...(msgTpl && msgTpl.enabled ? { messageTemplate: msgTpl } : {}),
        ...(agentRelation === 'child' && blockChildDispatchMap[src.id] ? { blockChildDispatch: true } : {}),
        ...(usageNote ? { usageNote } : {}),
        ...mediaCaptureExtra,
        description: agentRelation || srcDef?.isAgentBased
          ? String(src.data.widgets?.agentDescription ?? '').trim()
          : String(src.data.widgets?.agentDescription ?? '').trim() || srcDef?.description,
        inputPorts: srcDef?.inputs
          .filter((p) => p.type !== 'TOOL' && p.type !== 'CONFIG')
          .map((p) => ({
            id: p.id,
            label: p.label,
            type: p.type,
            ...(p.optional ? { optional: true } : {}),
          })),
        locked: src.data.locked === true,
        step: toolStep,
        forwardedInputs,
      })
    }

    for (const pe of parentEdges) {
      const parentNode = byId.get(pe.target)
      if (!parentNode || seenToolNodeIds.has(parentNode.id)) continue
      seenToolNodeIds.add(parentNode.id)
      const parentTpl = toolMessageTemplatesMap[parentNode.id]
      entries.push({
        toolKind: 'node',
        nodeId: parentNode.id,
        name: parentNode.data.title.trim() || parentNode.id,
        nodeKind: parentNode.data.kind,
        description: String(parentNode.data.widgets?.agentDescription ?? '').trim(),
        agentRelation: 'parent',
        ...(parentTpl && parentTpl.enabled ? { messageTemplate: parentTpl } : {}),
        ...(blockParentReplyMap[parentNode.id] ? { blockParentReply: true } : {}),
        forwardedInputs: {},
        step: {
          id: parentNode.id,
          type: parentNode.data.kind,
          title: parentNode.data.title.trim() || parentNode.id,
          executor: 'auto',
          inputs: {},
          params: {},
        },
      })
    }

    if (entries.length > 0) {
      const rawOrder = agentNode.data.widgets?.toolOrder
      if (typeof rawOrder === 'string' && rawOrder.trim()) {
        try {
          const parsedOrder = JSON.parse(rawOrder) as unknown
          if (Array.isArray(parsedOrder)) {
            const rank = new Map<string, number>()
            parsedOrder.forEach((tid, idx) => {
              if (typeof tid === 'string' && !rank.has(tid)) rank.set(tid, idx)
            })
            entries.sort((a, b) => {
              const ra = rank.has(a.nodeId) ? rank.get(a.nodeId)! : Number.MAX_SAFE_INTEGER
              const rb = rank.has(b.nodeId) ? rank.get(b.nodeId)! : Number.MAX_SAFE_INTEGER
              return ra - rb
            })
          }
        } catch {
          /* ignore */
        }
      }
      toolsByAgent.set(agentNode.id, entries)
    }
  }

  // Pass 2: 为作为子工具挂载的 ReAct / 智能体 / 派生节点递归注入它们自身挂载的工具链（带祖先集防环，且不原地污染源表）
  const stripNestedHeavyParams = (step: PlanStep): PlanStep => {
    if (!step.params || !('sessionsJson' in step.params)) return step
    const { sessionsJson: _s, ...restParams } = step.params
    return { ...step, params: restParams }
  }

  const serializeToolsFor = (
    ownerId: string,
    ancestors: Set<string>,
  ): Array<Omit<AgentToolEntry, 'forwardedInputs'>> => {
    const raw = toolsByAgent.get(ownerId)
    if (!raw || raw.length === 0) return []
    const out: Array<Omit<AgentToolEntry, 'forwardedInputs'>> = []
    for (const entry of raw) {
      if (entry.agentRelation !== 'parent' && ancestors.has(entry.nodeId)) continue
      const { forwardedInputs: _f, ...rest } = entry
      const lightStep = rest.step ? stripNestedHeavyParams(rest.step) : undefined
      if (rest.agentRelation !== 'parent' && lightStep && toolsByAgent.has(entry.nodeId)) {
        const nextAncestors = new Set(ancestors)
        nextAncestors.add(entry.nodeId)
        const nested = serializeToolsFor(entry.nodeId, nextAncestors)
        if (nested.length > 0) {
          out.push({
            ...rest,
            step: {
              ...lightStep,
              params: {
                ...lightStep.params,
                agentToolsJson: JSON.stringify(nested),
              },
            },
          })
          continue
        }
      }
      out.push(lightStep ? { ...rest, step: lightStep } : rest)
    }
    return out
  }

  const hydratedToolsByAgent = new Map<string, AgentToolEntry[]>()
  for (const [ownerId, entries] of toolsByAgent.entries()) {
    const baseAncestors = new Set<string>([ownerId])
    const hydrated = entries.map((entry) => {
      if (entry.agentRelation === 'parent' || !entry.step || !toolsByAgent.has(entry.nodeId)) return entry
      const nextAncestors = new Set(baseAncestors)
      nextAncestors.add(entry.nodeId)
      const nested = serializeToolsFor(entry.nodeId, nextAncestors)
      if (nested.length === 0) return entry
      return {
        ...entry,
        step: {
          ...entry.step,
          params: {
            ...entry.step.params,
            agentToolsJson: JSON.stringify(nested),
          },
        },
      }
    })
    hydratedToolsByAgent.set(ownerId, hydrated)
  }

  return { agentToolEdgeIds, agentToolOwnedNodeIds, toolsByAgent: hydratedToolsByAgent }
}

export function extractBoundToolsForNode(
  nodes: FlowNode[],
  edges: FlowEdge[],
  nodeId: string,
): Array<Omit<AgentToolEntry, 'forwardedInputs'>> {
  const execNodes = nodes.filter((n) => n.data.kind !== 'group')
  const { toolsByAgent } = extractAgentTools(execNodes, edges)
  const list = toolsByAgent.get(nodeId) ?? []
  return list.map(({ forwardedInputs: _f, ...rest }) => rest)
}

export interface UpstreamInputPayload {
  label: string
  portType: string
  value: string
}

/** 提取连入指定节点 `prompt` 多元输入端口的所有上游节点当前可用值（用于智能体交互对话）。 */
/**
 * Live-render a `prompt-template` node by substituting all `{{varName}}` placeholders
 * from its connected upstream nodes (supports multi-item text-input, subtitle-asr, chained templates, etc.).
 */
export function renderPromptTemplateLive(
  tplNode: FlowNode,
  nodes: FlowNode[],
  edges: FlowEdge[],
  visited = new Set<string>(),
): string {
  const rawTemplate = String(tplNode.data.widgets?.template ?? '').trim()
  const cachedOut = String(tplNode.data.outputs?.TEXT ?? tplNode.data.previewText ?? '').trim()
  if (!rawTemplate) return cachedOut
  if (visited.has(tplNode.id)) return cachedOut || rawTemplate
  visited.add(tplNode.id)

  const byId = new Map(nodes.map((n) => [n.id, n]))
  const varMap = new Map<string, string>()

  const incomingEdges = edges.filter((e) => e.target === tplNode.id)
  const countBySource = new Map<string, number>()
  for (const edge of incomingEdges) {
    countBySource.set(edge.source, (countBySource.get(edge.source) ?? 0) + 1)
  }

  let defaultInput = ''
  for (const edge of incomingEdges) {
    const src = byId.get(edge.source)
    if (!src) continue

    if (src.data.kind === 'text-input') {
      const items = parseMultiInputItems(src.data.widgets?.items)
      if (items.length >= 2) {
        items.forEach((it, idx) => {
          const k = it.key.trim() || `${src.data.title.trim() || src.id}_${idx + 1}`
          const v = it.value.trim()
          if (k) varMap.set(k, v)
          if (!defaultInput && v) defaultInput = v
        })
        continue
      }
    }

    let val = ''
    const outPortId = outputPortId(src, edge.sourceHandle)
    const isBranchPort =
      outPortId.startsWith('qj-branch-') ||
      outPortId.startsWith('jev-branch-') ||
      outPortId === 'PASSED' ||
      outPortId === 'FAILED'
    if (src.data.kind === 'prompt-template') {
      val = renderPromptTemplateLive(src, nodes, edges, new Set(visited))
    } else {
      const cached = collectCachedOutputs(src)
      if (isBranchPort) {
        val = String(cached[outPortId] ?? '').trim()
      } else {
        const candidates = [
          cached[outPortId],
          cached.TEXT,
          cached.SRT,
          cached.OUT,
          src.data.previewText,
          src.data.widgets?.text,
        ]
        val = candidates.map((c) => String(c ?? '').trim()).find(Boolean) ?? ''
      }
    }

    if (!defaultInput && val) defaultInput = val
    const title = src.data.title.trim() || src.id
    const portLabel = outputPortLabel(src, edge.sourceHandle)
    const combinedKey = `${title}-${portLabel}`
    if ((countBySource.get(edge.source) ?? 0) >= 2) {
      varMap.set(combinedKey, val)
    } else {
      const keys = exposedInputKeysOfNode(src)
      for (const k of keys) {
        if (k && val) varMap.set(k, val)
      }
      if (val) varMap.set(combinedKey, val)
    }
    const titleKey = src.data.title.trim()
    if (titleKey && val && !varMap.has(titleKey)) {
      varMap.set(titleKey, val)
    }
  }

  let hasPlaceholder = false
  let hasUnresolved = false
  const rendered = rawTemplate.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (full, rawKey: string) => {
    const key = rawKey.trim()
    if (key === '输入' && defaultInput) {
      hasPlaceholder = true
      return defaultInput
    }
    if (varMap.has(key)) {
      hasPlaceholder = true
      return varMap.get(key)!
    }
    hasUnresolved = true
    return full
  })

  if (hasUnresolved && cachedOut && !/\{\{[^{}]+\}\}/.test(cachedOut)) {
    return cachedOut
  }
  if (!hasPlaceholder && defaultInput) {
    return `${rawTemplate}\n${defaultInput}`
  }
  return rendered
}

export function extractUpstreamInputsForNode(
  nodes: FlowNode[],
  edges: FlowEdge[],
  nodeId: string,
): UpstreamInputPayload[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const result: UpstreamInputPayload[] = []
  for (const edge of edges) {
    if (
      edge.target !== nodeId ||
      (edge.targetHandle !== 'prompt' &&
        edge.targetHandle !== 'script' &&
        edge.targetHandle !== 'input')
    ) {
      continue
    }
    const src = byId.get(edge.source)
    if (!src) continue
    const def = NODE_DEFS[src.data.kind]
    const outPortId = outputPortId(src, edge.sourceHandle)
    const outPortDef = def?.outputs.find((o) => o.id === outPortId) ?? def?.outputs[0]
    const portType = outPortDef?.type ?? 'MEDIA'
    const cached = collectCachedOutputs(src)
    let val = ''
    if (src.data.kind === 'prompt-template') {
      val = renderPromptTemplateLive(src, nodes, edges)
    } else {
      val = String(cached[outPortId] ?? '').trim()
      if (!val) {
        val = String(
          cached.VIDEO ??
            cached.IMAGE ??
            cached.AUDIO ??
            cached.TEXT ??
            cached.JSON ??
            src.data.preview ??
            src.data.previewText ??
            src.data.widgets?.text ??
            src.data.widgets?.url ??
            '',
        ).trim()
      }
    }
    if (!val) continue
    result.push({
      label: src.data.title.trim() || src.id,
      portType,
      value: val,
    })
  }
  return result
}

