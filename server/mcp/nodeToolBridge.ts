import { z } from 'zod'
import type { Database, ProjectRecord } from '../storage/db'
import type {
  AgentToolHost,
  MemoryItemRecord,
  MemoryStateEntry,
  PyScriptItem,
  PyStateEntry,
  ReactAgentContext,
} from '../agent/types'
import type { PiToolDef as Tool } from '../agent/piRuntime'
import { broadcastLivePatches, getLiveNodeOutput } from '../agent/livePatchBus'
import { registerJudgeTools } from '../agent/tools/judgeTools'
import { registerKnowledgeTools } from '../agent/tools/knowledgeTools'
import { registerScriptTools } from '../agent/tools/scriptTools'
import { registerMediaTools } from '../agent/tools/mediaTools'
import { registerWorkflowTools } from '../agent/tools/workflowTools'
import { registerProjectReadTools, type ProjectReadToolConfig } from '../agent/tools/projectReadTools'
import type { PlanStep } from '../../src/types/plan'

interface RawWorkflowNode {
  id: string
  data?: {
    kind?: string
    title?: string
    widgets?: Record<string, unknown>
    outputs?: Record<string, string>
    preview?: string
    previewText?: string
  }
}

interface RawWorkflowEdge {
  source: string
  target: string
  sourceHandle?: string
  targetHandle?: string
}

interface LocatedContext {
  project: ProjectRecord
  nodes: RawWorkflowNode[]
  edges: RawWorkflowEdge[]
  self: RawWorkflowNode
}

function locateNodeContext(db: Database, nodeId: string): LocatedContext | null {
  const cleanId = nodeId.trim()
  if (!cleanId) return null
  const payload = db.loadProjects()
  const ordered = [
    ...payload.projects.filter((p) => p.id === payload.activeId),
    ...payload.projects.filter((p) => p.id !== payload.activeId),
  ]
  for (const proj of ordered) {
    const wf = (proj.workflow ?? {}) as { nodes?: RawWorkflowNode[]; edges?: RawWorkflowEdge[] }
    const nodes = Array.isArray(wf.nodes) ? wf.nodes : []
    const edges = Array.isArray(wf.edges) ? wf.edges : []
    const self = nodes.find((n) => n.id === cleanId)
    if (self) {
      return { project: proj, nodes, edges, self }
    }
  }
  return null
}

function parseJsonObject<T = Record<string, unknown>>(raw: unknown): T {
  if (typeof raw !== 'string' || !raw.trim()) return {} as T
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T
    }
  } catch {
    /* ignore */
  }
  return {} as T
}

function parseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x ?? '').trim()).filter(Boolean)
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        return parsed.map((x) => String(x ?? '').trim()).filter(Boolean)
      }
    } catch {
      return raw
        .split(/[,，\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    }
  }
  return []
}

function isToolIncomingEdge(edge: RawWorkflowEdge, nodeId: string): boolean {
  if (edge.target !== nodeId) return false
  const th = String(edge.targetHandle ?? '').toLowerCase()
  const sh = String(edge.sourceHandle ?? '').toLowerCase()
  return th === 'tools' || th.includes('tool') || sh.includes('tool')
}

interface BuiltBridge {
  project: ProjectRecord
  self: RawWorkflowNode
  connectedNodes: Array<{ nodeId: string; kind: string; title: string; readOnly?: boolean }>
  tools: Record<string, Tool>
  logs: string[]
}

async function buildNodeToolBridge(db: Database, nodeId: string): Promise<BuiltBridge | { error: string }> {
  const located = locateNodeContext(db, nodeId)
  if (!located) {
    return { error: `未找到节点「${nodeId}」，请确认 nodeId 正确且项目已保存` }
  }

  const { project, nodes, edges, self } = located
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const selfWidgets = (self.data?.widgets ?? {}) as Record<string, unknown>

  const toolNotesMap = parseJsonObject<Record<string, string>>(selfWidgets.toolNotes)
  const toolReadOnlyMap = parseJsonObject<Record<string, boolean>>(selfWidgets.toolReadOnly)
  const toolCanCreateTaskMap = parseJsonObject<Record<string, boolean>>(selfWidgets.toolCanCreateTask)
  const toolCanManageJsonMap = parseJsonObject<Record<string, boolean>>(selfWidgets.toolCanManageJson)
  const toolCanEditDagMap = parseJsonObject<Record<string, boolean>>(selfWidgets.toolCanEditDag)
  const rawTaskExcludeMap = parseJsonObject<Record<string, string>>(selfWidgets.toolTaskExcludeInputFields)

  const memoryStates = new Map<string, MemoryStateEntry>()
  const pyStates = new Map<string, PyStateEntry>()
  const egoSkills: AgentToolHost['egoSkills'] = []
  const douyinTools: AgentToolHost['douyinTools'] = []
  const shellTools: AgentToolHost['shellTools'] = []
  const cliClientTools: AgentToolHost['cliClientTools'] = []
  const webSearchTools: AgentToolHost['webSearchTools'] = []
  const jsonPreviewTools: AgentToolHost['jsonPreviewTools'] = []
  const taskListTools: AgentToolHost['taskListTools'] = []
  const textTreeTools: AgentToolHost['textTreeTools'] = []
  const argumentDagTools: AgentToolHost['argumentDagTools'] = []
  const textInputTools: AgentToolHost['textInputTools'] = []
  const imageInputTools: AgentToolHost['imageInputTools'] = []
  const promptTemplateTools: AgentToolHost['promptTemplateTools'] = []
  const previewTools: AgentToolHost['previewTools'] = []
  const videoReadTools: AgentToolHost['videoReadTools'] = []
  const mediaCaptureTools: AgentToolHost['mediaCaptureTools'] = []
  const ffmpegTools: AgentToolHost['ffmpegTools'] = []
  const sfxTools: AgentToolHost['sfxTools'] = []
  const subtitleAsrTools: AgentToolHost['subtitleAsrTools'] = []
  const jevJudgeTools: AgentToolHost['jevJudgeTools'] = []
  const judgeTools: AgentToolHost['judgeTools'] = []
  const kbTools: AgentToolHost['kbTools'] = []
  const apiTools: AgentToolHost['apiTools'] = []
  const nodeTools: AgentToolHost['nodeTools'] = []
  const projectReadTools: ProjectReadToolConfig[] = []
  const disabledToolNames = new Set<string>()
  const connectedNodes: BuiltBridge['connectedNodes'] = []
  const seenSrcIds = new Set<string>()

  for (const edge of edges) {
    if (!isToolIncomingEdge(edge, self.id)) continue
    const src = byId.get(edge.source)
    if (!src || seenSrcIds.has(src.id)) continue
    seenSrcIds.add(src.id)

    const kind = String(src.data?.kind ?? '').trim()
    const name = String(src.data?.title ?? src.id).trim() || src.id
    const w = (src.data?.widgets ?? {}) as Record<string, unknown>
    const outs = (src.data?.outputs ?? {}) as Record<string, string>
    const usageNote = typeof toolNotesMap[src.id] === 'string' ? toolNotesMap[src.id].trim() || undefined : undefined
    const isReadOnly = toolReadOnlyMap[src.id] === true

    connectedNodes.push({
      nodeId: src.id,
      kind,
      title: name,
      ...(isReadOnly ? { readOnly: true } : {}),
    })

    if (kind === 'tool-manager') {
      const disabled = parseStringArray(w.disabledToolsJson ?? w.disabledTools)
      for (const d of disabled) disabledToolNames.add(d)
      continue
    }

    if (kind === 'json-preview') {
      const rawCfg = String(w.visualConfig ?? '').trim()
      let cfgLocked = false
      if (rawCfg) {
        try {
          const parsed = JSON.parse(rawCfg) as { locked?: unknown }
          cfgLocked = parsed?.locked === true
        } catch {
          /* ignore */
        }
      }
      const liveText = getLiveNodeOutput(src.id)
      const content = String(
        liveText ?? src.data?.previewText ?? outs.JSON ?? outs.OUT ?? w.content ?? '',
      ).trim()
      jsonPreviewTools.push({
        nodeId: src.id,
        name,
        locked: w.locked === true || cfgLocked,
        readOnly: isReadOnly,
        canManage: !isReadOnly && toolCanManageJsonMap[src.id] === true,
        usageNote,
        visualConfig: rawCfg,
        content,
      })
      continue
    }

    if (kind === 'preview') {
      const liveText = getLiveNodeOutput(src.id)
      const text = String(liveText ?? src.data?.previewText ?? outs.TEXT ?? outs.OUT ?? '').trim()
      const imagesRaw = outs.IMAGES ?? ''
      let images: string[] = []
      if (imagesRaw) {
        try {
          const parsed = JSON.parse(imagesRaw) as unknown
          if (Array.isArray(parsed)) images = parsed.map(String).filter(Boolean)
        } catch {
          images = imagesRaw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
        }
      }
      previewTools.push({
        nodeId: src.id,
        name,
        locked: w.locked === true || isReadOnly,
        text,
        image: String(outs.IMAGE ?? src.data?.preview ?? ''),
        images,
        video: String(outs.VIDEO ?? ''),
        audio: String(outs.AUDIO ?? ''),
        html: String(outs.HTML ?? ''),
        usageNote,
      })
      continue
    }

    if (kind === 'agent-memory') {
      let items: MemoryItemRecord[] = []
      const rawItems = String(w.items ?? w.itemsJson ?? '').trim()
      if (rawItems) {
        try {
          const p = JSON.parse(rawItems) as unknown
          if (Array.isArray(p)) {
            items = p
              .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
              .map((x, idx) => ({
                id: String(x.id ?? `mem-${idx + 1}`),
                content: String(x.content ?? x.title ?? ''),
                locked: x.locked === true,
                updatedAt: typeof x.updatedAt === 'number' ? x.updatedAt : Date.now(),
              }))
          }
        } catch {
          items = []
        }
      }
      if (items.length === 0 && typeof w.content === 'string' && w.content.trim()) {
        items = [{ id: 'mem-legacy-1', content: w.content, locked: false, updatedAt: Date.now() }]
      }
      memoryStates.set(name, {
        nodeId: src.id,
        name,
        locked: w.locked === true || isReadOnly,
        writePrompt: String(w.writePrompt ?? '').trim(),
        usageNote,
        maxItems: typeof w.maxItems === 'number' && w.maxItems >= 0 ? Math.round(w.maxItems) : 20,
        maxChars: typeof w.maxChars === 'number' && w.maxChars >= 0 ? Math.round(w.maxChars) : 500,
        items,
      })
      continue
    }

    if (kind === 'text-tree') {
      textTreeTools.push({
        nodeId: src.id,
        name,
        locked: w.locked === true || isReadOnly,
        treeJson: String(w.treeJson ?? '[]'),
        usageNote,
      })
      continue
    }

    if (kind === 'argument-dag') {
      argumentDagTools.push({
        nodeId: src.id,
        name,
        locked: w.locked === true || toolCanEditDagMap[src.id] !== true,
        dagJson: String(w.dagJson ?? '{}'),
        usageNote,
      })
      continue
    }

    if (kind === 'task-list') {
      const isLocked = w.locked === true || isReadOnly
      const rawExcl = rawTaskExcludeMap[src.id]
      const excludeInputFields =
        typeof rawExcl === 'string' && rawExcl.trim()
          ? rawExcl.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean)
          : []
      taskListTools.push({
        nodeId: src.id,
        name,
        tableName: String(w.tableName ?? '').trim() || name,
        locked: isLocked,
        canCreateTask: !isLocked && toolCanCreateTaskMap[src.id] === true,
        ...(excludeInputFields.length > 0 ? { excludeInputFields } : {}),
        usageNote,
      })
      continue
    }

    if (kind === 'text-input') {
      textInputTools.push({
        nodeId: src.id,
        name,
        locked: w.locked === true || isReadOnly,
        text: String(w.text ?? ''),
        itemsJson: String(w.itemsJson ?? ''),
        usageNote,
      })
      continue
    }

    if (kind === 'image-input') {
      imageInputTools.push({
        nodeId: src.id,
        name,
        locked: w.locked === true || isReadOnly,
        file: String(w.file ?? w.url ?? ''),
        itemsJson: String(w.itemsJson ?? ''),
        usageNote,
      })
      continue
    }

    if (kind === 'prompt-template') {
      promptTemplateTools.push({
        nodeId: src.id,
        name,
        locked: w.locked === true || isReadOnly,
        template: String(w.template ?? ''),
        upstreamVariables: [],
        usageNote,
      })
      continue
    }

    if (kind === 'vector-kb') {
      kbTools.push({
        nodeId: src.id,
        name,
        kbId: String(w.kbId || src.id),
        locked: w.locked === true || isReadOnly,
        usageNote,
        topK: typeof w.topK === 'number' && w.topK >= 1 ? Math.min(20, Math.round(w.topK)) : 5,
        chunkSize: typeof w.chunkSize === 'number' && w.chunkSize >= 100 ? Math.round(w.chunkSize) : 500,
        chunkOverlap: typeof w.chunkOverlap === 'number' && w.chunkOverlap >= 0 ? Math.round(w.chunkOverlap) : 80,
      })
      continue
    }

    if (kind === 'python-scripts') {
      let scripts: PyScriptItem[] = []
      const rawScripts = String(w.scripts ?? w.scriptsJson ?? '[]')
      try {
        const p = JSON.parse(rawScripts) as unknown
        if (Array.isArray(p)) {
          scripts = p
            .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
            .map((x, idx) => ({
              id: String(x.id ?? `py-${idx + 1}`),
              name: String(x.name ?? `script_${idx + 1}.py`),
              description: String(x.description ?? ''),
              code: String(x.code ?? ''),
              updatedAt: typeof x.updatedAt === 'number' ? x.updatedAt : Date.now(),
            }))
        }
      } catch {
        scripts = []
      }
      pyStates.set(name, {
        nodeId: src.id,
        name,
        locked: w.locked === true || isReadOnly,
        usageNote,
        scriptsDir: String(w.scriptsDir ?? '').trim(),
        scripts,
      })
      continue
    }

    if (kind === 'shell-cli') {
      const sec = typeof w.timeoutSec === 'number' && w.timeoutSec > 0 ? Math.min(Math.max(w.timeoutSec, 5), 600) : 60
      const shellRaw = String(w.shell ?? 'auto')
      const shell: 'auto' | 'powershell' | 'cmd' | 'bash' =
        shellRaw === 'powershell' || shellRaw === 'cmd' || shellRaw === 'bash' ? shellRaw : 'auto'
      shellTools.push({
        nodeId: src.id,
        name,
        usageNote,
        cwd: String(w.cwd ?? '').trim(),
        shell,
        timeoutMs: sec * 1000,
        note: String(w.note ?? '').trim(),
      })
      continue
    }

    if (kind === 'douyin-cli') {
      douyinTools.push({
        nodeId: src.id,
        name,
        usageNote,
        note: String(w.note ?? '').trim(),
      })
      continue
    }

    if (kind === 'web-search') {
      webSearchTools.push({
        nodeId: src.id,
        name,
        usageNote,
        provider: w.provider === 'deepseek' ? 'deepseek' : 'agent-reach',
        baseUrl: String(w.baseUrl ?? '').trim() || 'https://api.deepseek.com',
        apiKeyEnv: String(w.apiKeyEnv ?? '').trim() || 'DEEPSEEK_API_KEY',
        channel: String(w.channel ?? '').trim() || 'web',
        cliPath: String(w.cliPath ?? '').trim(),
        defaultCount: typeof w.defaultCount === 'number' && w.defaultCount >= 1 ? Math.min(30, Math.round(w.defaultCount)) : 10,
        note: String(w.note ?? '').trim(),
      })
      continue
    }

    if (kind === 'ego-skill') {
      const sec = typeof w.timeoutSec === 'number' && w.timeoutSec > 0 ? Math.min(Math.max(w.timeoutSec, 15), 300) : 90
      egoSkills.push({
        nodeId: src.id,
        name,
        usageNote,
        timeoutMs: sec * 1000,
        note: String(w.note ?? '').trim(),
      })
      continue
    }

    if (kind === 'ffmpeg-skill') {
      const sec = typeof w.timeoutSec === 'number' && w.timeoutSec >= 15 ? Math.min(600, Math.round(w.timeoutSec)) : 300
      ffmpegTools.push({
        nodeId: src.id,
        name,
        usageNote,
        timeoutMs: sec * 1000,
        note: String(w.note ?? '').trim(),
      })
      continue
    }

    if (kind === 'sfx-skill') {
      sfxTools.push({
        nodeId: src.id,
        name,
        usageNote,
        note: String(w.note ?? '').trim(),
      })
      continue
    }

    if (kind === 'project-read') {
      const rootDir = String(w.rootDir ?? w.cwd ?? '').trim()
      if (rootDir) {
        const validPrTools = new Set(['read', 'grep', 'find', 'ls'])
        const enabledTools = parseStringArray(w.enabledToolsJson ?? w.enabledTools).filter(
          (t): t is 'read' | 'grep' | 'find' | 'ls' => validPrTools.has(t),
        )
        projectReadTools.push({
          nodeId: src.id,
          name,
          rootDir,
          includePaths: parseStringArray(w.includePaths),
          excludePatterns: parseStringArray(w.excludePatterns),
          enabledTools: enabledTools.length > 0 ? enabledTools : ['read', 'grep', 'find', 'ls'],
          usageNote,
        })
      }
      continue
    }
  }

  const logs: string[] = []
  let egoSkillGuideBlock = ''

  const persistWidgetSync = (targetNodeId: string, key: string, value: string) => {
    const target = byId.get(targetNodeId)
    if (target) {
      if (!target.data) target.data = {}
      if (key === '__PREVIEW_TEXT__') {
        target.data.previewText = value
        if (target.data.kind === 'json-preview') {
          target.data.outputs = {
            ...(target.data.outputs ?? {}),
            JSON: value,
            OUT: value,
          }
        }
      } else if (key === '__NODE_OUTPUTS__') {
        try {
          const parsed = JSON.parse(value) as {
            outputs?: Record<string, string>
            inactivePorts?: string[]
            previewUrl?: string | null
            previewText?: string | null
          }
          if (parsed?.outputs && typeof parsed.outputs === 'object') {
            const nextOutputs: Record<string, string> = { ...parsed.outputs }
            if (Array.isArray(parsed.inactivePorts)) {
              for (const portId of parsed.inactivePorts) delete nextOutputs[portId]
            }
            target.data.outputs = Object.keys(nextOutputs).length > 0 ? nextOutputs : undefined
          }
          if (parsed?.previewUrl !== undefined) {
            target.data.preview = parsed.previewUrl || undefined
          }
          if (parsed?.previewText !== undefined) {
            target.data.previewText = parsed.previewText || undefined
          }
        } catch {
          /* ignore */
        }
      } else if (!key.startsWith('__')) {
        if (!target.data.widgets) target.data.widgets = {}
        target.data.widgets[key] = value
      }
      project.updatedAt = Date.now()
      db.saveProject(project)
    }
    broadcastLivePatches([{ nodeId: targetNodeId, key, value }])
  }

  const dummyStep: PlanStep = {
    id: self.id,
    type: (self.data?.kind || 'cli-client') as PlanStep['type'],
    title: String(self.data?.title ?? self.id),
    params: {},
    inputs: {},
  }

  const dummyCtx: ReactAgentContext = {
    step: dummyStep,
    resolvedInputs: {},
    runId: `mcp-${Date.now()}`,
    model: {} as ReactAgentContext['model'],
    userPrompt: '',
    boundTools: [],
    runSubStep: async () => ({ handled: false, outputs: {} }),
  }

  const host: AgentToolHost = {
    ctx: dummyCtx,
    snapshotAt: 0,
    memoryStates,
    pyStates,
    egoSkills,
    douyinTools,
    shellTools,
    cliClientTools,
    webSearchTools,
    jsonPreviewTools,
    taskListTools,
    textTreeTools,
    argumentDagTools,
    textInputTools,
    imageInputTools,
    promptTemplateTools,
    previewTools,
    videoReadTools,
    mediaCaptureTools,
    ffmpegTools,
    sfxTools,
    subtitleAsrTools,
    jevJudgeTools,
    judgeTools,
    kbTools,
    apiTools,
    nodeTools,
    generatedImageUrls: [],
    savedMaterialUrls: [],
    pendingParentReports: [],
    get egoSkillGuideBlock() {
      return egoSkillGuideBlock
    },
    set egoSkillGuideBlock(val: string) {
      egoSkillGuideBlock = val
    },
    emitWidgetSync: persistWidgetSync,
    acquireAgentCommSlot: () => ({ ok: true, release: () => {} }),
    getForwardedInputs: () => ({}),
    pushLog: (line) => {
      logs.push(line)
    },
    updateLastLog: (line) => {
      if (logs.length === 0) logs.push(line)
      else logs[logs.length - 1] = line
    },
    buildApiCallStep: (baseStep) => ({ ...baseStep, params: { ...baseStep.params } }),
  }

  const tools: Record<string, Tool> = {}
  registerJudgeTools(host, tools)
  registerKnowledgeTools(host, tools)
  await registerScriptTools(host, tools)
  registerMediaTools(host, tools)
  registerWorkflowTools(host, tools)
  registerProjectReadTools(projectReadTools, tools, (line) => logs.push(line))

  for (const disabledName of disabledToolNames) {
    delete tools[disabledName]
  }

  return { project, self, connectedNodes, tools, logs }
}

function serializeToolSchema(def: Tool): Record<string, unknown> {
  if (def.jsonSchema && typeof def.jsonSchema === 'object') {
    return def.jsonSchema
  }
  if (def.inputSchema) {
    try {
      const schema = z.toJSONSchema(def.inputSchema, { unrepresentable: 'any' }) as Record<string, unknown>
      if (schema && typeof schema === 'object') {
        delete schema.$schema
        return schema
      }
    } catch {
      /* fallback */
    }
  }
  return { type: 'object', properties: {} }
}

/** 列出指定画布节点通过「工具」口连入的所有组件工具（含描述与 JSON Schema） */
export async function listNodeToolsForMcp(db: Database, nodeId: string) {
  const built = await buildNodeToolBridge(db, nodeId)
  if ('error' in built) {
    return { ok: false, error: built.error }
  }
  const toolList = Object.entries(built.tools).map(([name, def]) => ({
    name,
    description: def.description,
    inputSchema: serializeToolSchema(def),
  }))
  return {
    ok: true,
    nodeId: built.self.id,
    nodeTitle: String(built.self.data?.title ?? built.self.id),
    projectName: built.project.name,
    connectedNodes: built.connectedNodes,
    toolCount: toolList.length,
    tools: toolList,
  }
}

/** 调用指定画布节点通过「工具」口连入的任意组件工具，自动持久化并实时广播到画布 */
export async function callNodeToolForMcp(
  db: Database,
  nodeId: string,
  toolName: string,
  args?: Record<string, unknown>,
) {
  const cleanTool = toolName.trim()
  if (!cleanTool) {
    return { ok: false, error: 'toolName 不能为空' }
  }
  const built = await buildNodeToolBridge(db, nodeId)
  if ('error' in built) {
    return { ok: false, error: built.error }
  }
  const targetTool = built.tools[cleanTool]
  if (!targetTool) {
    return {
      ok: false,
      error: `节点「${built.self.data?.title ?? built.self.id}」未绑定工具「${cleanTool}」`,
      availableTools: Object.keys(built.tools),
    }
  }

  let validatedInput: unknown = args ?? {}
  if (targetTool.inputSchema) {
    const parsed = targetTool.inputSchema.safeParse(validatedInput)
    if (!parsed.success) {
      return {
        ok: false,
        error: `参数校验失败：${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`,
        inputSchema: serializeToolSchema(targetTool),
      }
    }
    validatedInput = parsed.data
  }

  try {
    const result = await targetTool.execute(validatedInput)
    return {
      ok: true,
      nodeId: built.self.id,
      toolName: cleanTool,
      result,
      ...(built.logs.length > 0 ? { logs: built.logs } : {}),
    }
  } catch (err) {
    return {
      ok: false,
      nodeId: built.self.id,
      toolName: cleanTool,
      error: err instanceof Error ? err.message : String(err),
      ...(built.logs.length > 0 ? { logs: built.logs } : {}),
    }
  }
}
