import { randomUUID } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { ExecutionPlan, PlanLink, PlanStep } from '../../src/types/plan'
import { PUBLISH_PLATFORMS } from '../../src/data/publishPlatforms'
import type { Database, ProjectRecord, ProjectsPayload } from '../storage/db'
import type { WorkflowEngine } from '../engine/engine'
import { recordCliMcpOutput } from './cliOutputBus'

export interface WorkspaceEvent {
  type: 'workspace_updated' | 'run_started' | 'media-updated' | 'node_prompts_updated'
  reason?: string
  projectId?: string
  runId?: string
}

const NODE_SPECS = [
  {
    type: 'text-input',
    title: '文本输入',
    category: 'input',
    inputs: [],
    outputs: [{ id: 'TEXT', type: 'TEXT', label: '文本' }],
    defaultWidgets: { text: '' },
  },
  {
    type: 'image-input',
    title: '图片输入',
    category: 'input',
    inputs: [],
    outputs: [{ id: 'IMAGE', type: 'IMAGE', label: '图片' }],
    defaultWidgets: { file: '', max_size: 1024 },
  },
  {
    type: 'text-to-image',
    title: '生图',
    category: 'generate',
    inputs: [
      { id: 'prompt', type: 'TEXT', label: '提示词' },
      { id: 'images', type: 'IMAGE', label: '参考图片', optional: true, multiple: true },
    ],
    outputs: [{ id: 'IMAGE', type: 'IMAGE', label: '图片' }],
    defaultWidgets: {
      model: '',
      clarity: '1K',
      aspectRatio: '1:1',
      count: 1,
      animated: false,
      transparent: false,
    },
  },
  {
    type: 'text-to-text',
    title: '文生文',
    category: 'generate',
    inputs: [{ id: 'prompt', type: 'TEXT', label: '提示词' }],
    outputs: [{ id: 'TEXT', type: 'TEXT', label: '文本' }],
    defaultWidgets: { model: '', length: 512, temperature: 0.7 },
  },
  {
    type: 'text-to-audio',
    title: '生成语音',
    category: 'generate',
    inputs: [{ id: 'text', type: 'TEXT', label: '文本' }],
    outputs: [{ id: 'AUDIO', type: 'AUDIO', label: '语音' }],
    defaultWidgets: { ttsProvider: '', voice: '', rate: '', pitch: '' },
  },
  {
    type: 'image-to-text',
    title: '看图说话',
    category: 'generate',
    inputs: [{ id: 'image', type: 'IMAGE', label: '图片' }],
    outputs: [{ id: 'TEXT', type: 'TEXT', label: '文本' }],
    defaultWidgets: { model: '', question: '描述这张图片的内容', language: '中文' },
  },
  {
    type: 'storyboard',
    title: '分镜',
    category: 'generate',
    inputs: [
      { id: 'script', type: 'TEXT', label: '文案', optional: true },
      { id: 'prompt', type: 'TEXT', label: '分镜提示词', optional: true },
    ],
    outputs: [{ id: 'VIDEO', type: 'VIDEO', label: '视频' }],
    defaultWidgets: {
      textModel: '',
      imageConcurrency: 5,
      autoGenerateImage: false,
      audioConcurrency: 5,
      autoGenerateAudio: false,
      items: '[]',
    },
  },
  {
    type: 'video-editor',
    title: '视频剪辑',
    category: 'transform',
    inputs: [
      { id: 'media', type: 'ANY', label: '素材/分镜', optional: true, multiple: true },
      { id: 'audio', type: 'AUDIO', label: '配音/BGM', optional: true, multiple: true },
    ],
    outputs: [{ id: 'VIDEO', type: 'VIDEO', label: '视频' }],
    defaultWidgets: {
      project: '{"version":1,"width":1080,"height":1920,"fps":30,"bgColor":"#000000","clips":[]}',
    },
  },
  ...PUBLISH_PLATFORMS.map((p) => ({
    type: p.kind,
    title: p.title,
    category: 'output' as const,
    inputs: [
      { id: 'media', type: 'ANY' as const, label: '视频/图片', optional: true },
      { id: 'cover', type: 'IMAGE' as const, label: '封面', optional: true },
      { id: 'content', type: 'TEXT' as const, label: '文案', optional: true },
    ],
    outputs: [{ id: 'TEXT' as const, type: 'TEXT' as const, label: '发布结果' }],
    defaultWidgets: {
      agentModel: '',
      publishMode: 'review',
      title: '',
      tags: '',
      extraPrompt: '',
      timeoutSec: 600,
    },
  })),
  {
    type: 'prompt-template',
    title: '提示词模板',
    category: 'transform',
    inputs: [{ id: 'text', type: 'TEXT', label: '文本', optional: true, multiple: true }],
    outputs: [{ id: 'TEXT', type: 'TEXT', label: '文本' }],
    defaultWidgets: { template: '{{输入}}，电影感，35mm，超高细节' },
  },
  {
    type: 'preview',
    title: '预览',
    category: 'output',
    inputs: [{ id: 'in', type: 'ANY', label: '输入', optional: true }],
    outputs: [{ id: 'OUT', type: 'ANY', label: '输出' }],
    defaultWidgets: {},
  },
  {
    type: 'save-file',
    title: '保存文件',
    category: 'output',
    inputs: [
      { id: 'image', type: 'IMAGE', label: '图片', optional: true },
      { id: 'video', type: 'VIDEO', label: '视频', optional: true },
      { id: 'audio', type: 'AUDIO', label: '语音', optional: true },
      { id: 'text', type: 'TEXT', label: '文本', optional: true },
    ],
    outputs: [],
    defaultWidgets: { directory: '~/CreateFlow', naming: '{date}-{index}' },
  },
] as const

function findSpec(kind: string) {
  return NODE_SPECS.find((s) => s.type === kind)
}

function resolveProjectIndex(payload: ProjectsPayload, projectId?: string): number {
  if (payload.projects.length === 0) {
    throw new Error('当前没有任何流水线项目，请先调用 create_project 创建项目')
  }
  const target = projectId?.trim() || payload.activeId
  const idx = payload.projects.findIndex((p) => p.id === target)
  if (idx !== -1) return idx
  if (projectId?.trim()) throw new Error(`找不到项目 ${projectId}`)
  return 0
}

function nextNodeId(nodes: Array<Record<string, unknown>>): string {
  let max = 0
  for (const n of nodes) {
    const num = Number.parseInt(String(n.id ?? ''), 10)
    if (!Number.isNaN(num) && num > max) max = num
  }
  return String(max + 1)
}

function compileWorkflowToPlan(project: ProjectRecord): ExecutionPlan {
  const wf = project.workflow as {
    nodes?: Array<{
      id: string
      type: PlanStep['type']
      data?: {
        kind?: PlanStep['type']
        title?: string
        executor?: 'auto' | 'agent'
        widgets?: Record<string, string | number | boolean>
      }
    }>
    edges?: Array<{
      source: string
      target: string
      sourceHandle?: string
      targetHandle?: string
    }>
  }

  const nodes = wf.nodes ?? []
  const edges = wf.edges ?? []
  if (nodes.length === 0) throw new Error('工作流画布为空，请先添加节点')

  const ids = nodes.map((n) => n.id)
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const indegree = new Map(ids.map((id) => [id, 0]))
  const outgoing = new Map<string, string[]>(ids.map((id) => [id, []]))

  for (const edge of edges) {
    if (!indegree.has(edge.source) || !indegree.has(edge.target)) continue
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1)
    outgoing.get(edge.source)?.push(edge.target)
  }

  const queue = ids.filter((id) => (indegree.get(id) ?? 0) === 0)
  const order: string[] = []
  while (queue.length) {
    const id = queue.shift()!
    order.push(id)
    for (const next of outgoing.get(id) ?? []) {
      const left = (indegree.get(next) ?? 0) - 1
      indegree.set(next, left)
      if (left === 0) queue.push(next)
    }
  }
  if (order.length < ids.length) throw new Error('检测到环路，无法运行工作流')

  const steps: PlanStep[] = order.map((id) => {
    const node = byId.get(id)!
    const type = node.type ?? node.data?.kind ?? 'text-input'
    const inputs: Record<string, PlanLink> = {}
    for (const edge of edges) {
      if (edge.target === id && edge.targetHandle) {
        const link: PlanLink = [edge.source, edge.sourceHandle || 'TEXT']
        if (type === 'prompt-template' && edge.targetHandle === 'text') {
          const srcNode = byId.get(edge.source)
          const key = srcNode?.data?.title?.trim() || edge.source
          inputs[key] = link
          if (!inputs.text) inputs.text = link
        } else {
          inputs[edge.targetHandle] = link
        }
      }
    }
    return {
      id,
      type,
      title: node.data?.title || type,
      executor: node.data?.executor ?? 'auto',
      params: { ...(node.data?.widgets ?? {}) },
      inputs,
    }
  })

  return { version: 1, name: project.name, steps }
}

function jsonText(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] }
}

export function createCreateFlowMcpServer(
  engine: WorkflowEngine,
  db: Database,
  emitWorkspace: (ev: WorkspaceEvent) => void,
): McpServer {
  const server = new McpServer({ name: 'create-flow', version: '0.1.0' })

  // ---------- Workflow Authoring & Management ----------

  server.registerTool(
    'list_node_types',
    {
      title: '列出节点类型',
      description: '列出 CreateFlow 支持的所有节点类型、输入/输出端口 ID 及默认参数。',
      inputSchema: {},
    },
    async () => jsonText(NODE_SPECS),
  )

  server.registerTool(
    'list_projects',
    {
      title: '列出流水线项目',
      description: '列出所有流水线项目及当前激活项目 ID。',
      inputSchema: {},
    },
    async () => {
      const payload = db.loadProjects()
      return jsonText({
        activeId: payload.activeId,
        projects: payload.projects.map((p) => {
          const wf = p.workflow as { nodes?: unknown[]; edges?: unknown[] }
          return {
            id: p.id,
            name: p.name,
            nodeCount: Array.isArray(wf.nodes) ? wf.nodes.length : 0,
            edgeCount: Array.isArray(wf.edges) ? wf.edges.length : 0,
            updatedAt: p.updatedAt,
          }
        }),
      })
    },
  )

  server.registerTool(
    'get_workflow',
    {
      title: '获取工作流结构',
      description: '读取指定项目（默认当前激活项目）的完整节点与连线。',
      inputSchema: {
        projectId: z.string().optional().describe('可选，项目 ID'),
      },
    },
    async ({ projectId }) => {
      const payload = db.loadProjects()
      const idx = resolveProjectIndex(payload, projectId)
      const p = payload.projects[idx]
      return jsonText({ projectId: p.id, name: p.name, workflow: p.workflow })
    },
  )

  server.registerTool(
    'create_project',
    {
      title: '新建流水线项目',
      description: '新建一条空流水线项目并设为当前激活项目，画布会实时同步。',
      inputSchema: {
        name: z.string().describe('流水线名称'),
      },
    },
    async ({ name }) => {
      const cleanName = name.trim() || 'AI 流水线'
      const payload = db.loadProjects()
      const id = `p-${randomUUID().slice(0, 8)}`
      const now = Date.now()
      payload.projects.unshift({
        id,
        name: cleanName,
        workflow: { version: 1, name: cleanName, nodes: [], edges: [] },
        createdAt: now,
        updatedAt: now,
      })
      payload.activeId = id
      db.saveProjects(payload)
      emitWorkspace({ type: 'workspace_updated', reason: 'create_project', projectId: id })
      return jsonText({ ok: true, projectId: id, name: cleanName })
    },
  )

  server.registerTool(
    'add_node',
    {
      title: '添加节点',
      description: '向当前或指定流水线添加一个节点，并实时同步到画布。',
      inputSchema: {
        projectId: z.string().optional(),
        type: z.string().describe('节点类型，如 text-input, text-to-text, storyboard, text-to-image, preview'),
        title: z.string().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        widgets: z.record(z.string(), z.unknown()).optional(),
        executor: z.enum(['auto', 'agent']).optional(),
      },
    },
    async ({ projectId, type, title, x, y, widgets, executor }) => {
      const spec = findSpec(type)
      if (!spec) throw new Error(`不支持的节点类型 ${type}，请先调用 list_node_types`)

      const payload = db.loadProjects()
      const idx = resolveProjectIndex(payload, projectId)
      const project = payload.projects[idx]
      const wf = project.workflow as { nodes?: Array<Record<string, unknown>>; edges?: unknown[] }
      if (!Array.isArray(wf.nodes)) wf.nodes = []

      const id = nextNodeId(wf.nodes)
      const last = wf.nodes[wf.nodes.length - 1] as { position?: { x?: number; y?: number } } | undefined
      const posX = Math.round(x ?? (last ? (last.position?.x ?? 0) + 310 : 60))
      const posY = Math.round(y ?? (last ? (last.position?.y ?? 160) : 160))

      const node = {
        id,
        type,
        position: { x: posX, y: posY },
        data: {
          kind: type,
          title: title?.trim() || spec.title,
          widgets: { ...spec.defaultWidgets, ...(widgets ?? {}) },
          executor: executor ?? 'auto',
          state: 'idle',
          progress: 0,
        },
      }

      wf.nodes.push(node)
      project.updatedAt = Date.now()
      db.saveProjects(payload)
      emitWorkspace({ type: 'workspace_updated', reason: 'add_node', projectId: project.id })
      return jsonText({ ok: true, projectId: project.id, node })
    },
  )

  server.registerTool(
    'update_node',
    {
      title: '更新节点',
      description: '修改节点的标题、参数（widgets 合并更新）、执行方式或坐标位置。',
      inputSchema: {
        projectId: z.string().optional(),
        nodeId: z.string(),
        title: z.string().optional(),
        widgets: z.record(z.string(), z.unknown()).optional(),
        executor: z.enum(['auto', 'agent']).optional(),
        x: z.number().optional(),
        y: z.number().optional(),
      },
    },
    async ({ projectId, nodeId, title, widgets, executor, x, y }) => {
      const payload = db.loadProjects()
      const idx = resolveProjectIndex(payload, projectId)
      const project = payload.projects[idx]
      const wf = project.workflow as { nodes?: Array<Record<string, unknown>> }
      const node = wf.nodes?.find((n) => n.id === nodeId) as
        | { position: { x: number; y: number }; data: Record<string, unknown> }
        | undefined
      if (!node) throw new Error(`找不到节点 ${nodeId}`)

      if (title !== undefined) node.data.title = title
      if (executor !== undefined) node.data.executor = executor
      if (x !== undefined) node.position.x = Math.round(x)
      if (y !== undefined) node.position.y = Math.round(y)
      if (widgets) {
        node.data.widgets = { ...((node.data.widgets as Record<string, unknown>) ?? {}), ...widgets }
      }

      project.updatedAt = Date.now()
      db.saveProjects(payload)
      emitWorkspace({ type: 'workspace_updated', reason: 'update_node', projectId: project.id })
      return jsonText({ ok: true, projectId: project.id, node })
    },
  )

  server.registerTool(
    'remove_node',
    {
      title: '删除节点',
      description: '删除指定节点及其所有关联连线。',
      inputSchema: {
        projectId: z.string().optional(),
        nodeId: z.string(),
      },
    },
    async ({ projectId, nodeId }) => {
      const payload = db.loadProjects()
      const idx = resolveProjectIndex(payload, projectId)
      const project = payload.projects[idx]
      const wf = project.workflow as {
        nodes?: Array<{ id: string }>
        edges?: Array<{ source: string; target: string }>
      }
      const before = wf.nodes?.length ?? 0
      wf.nodes = (wf.nodes ?? []).filter((n) => n.id !== nodeId)
      if (wf.nodes.length === before) throw new Error(`找不到节点 ${nodeId}`)
      wf.edges = (wf.edges ?? []).filter((e) => e.source !== nodeId && e.target !== nodeId)
      project.updatedAt = Date.now()
      db.saveProjects(payload)
      emitWorkspace({ type: 'workspace_updated', reason: 'remove_node', projectId: project.id })
      return jsonText({ ok: true, projectId: project.id, removedNodeId: nodeId })
    },
  )

  server.registerTool(
    'connect_nodes',
    {
      title: '连接节点',
      description: '连接两个节点的输出端口与输入端口（不传 handle 时自动匹配对应类型的默认端口）。',
      inputSchema: {
        projectId: z.string().optional(),
        sourceId: z.string(),
        sourceHandle: z.string().optional(),
        targetId: z.string(),
        targetHandle: z.string().optional(),
      },
    },
    async ({ projectId, sourceId, sourceHandle, targetId, targetHandle }) => {
      if (sourceId === targetId) throw new Error('节点不能连接到自身')
      const payload = db.loadProjects()
      const idx = resolveProjectIndex(payload, projectId)
      const project = payload.projects[idx]
      const wf = project.workflow as {
        nodes?: Array<{ id: string; type: string }>
        edges?: Array<{
          id: string
          source: string
          target: string
          sourceHandle: string
          targetHandle: string
        }>
      }

      const srcNode = wf.nodes?.find((n) => n.id === sourceId)
      const tgtNode = wf.nodes?.find((n) => n.id === targetId)
      if (!srcNode) throw new Error(`找不到上游节点 ${sourceId}`)
      if (!tgtNode) throw new Error(`找不到下游节点 ${targetId}`)

      const srcSpec = findSpec(srcNode.type)
      const tgtSpec = findSpec(tgtNode.type)
      if (!srcSpec || !tgtSpec) throw new Error('未知节点类型')

      const srcPort = sourceHandle
        ? srcSpec.outputs.find((p) => p.id === sourceHandle)
        : srcSpec.outputs[0]
      if (!srcPort) throw new Error(`上游节点 ${sourceId} 没有可用的输出端口`)

      const tgtPort = targetHandle
        ? tgtSpec.inputs.find((p) => p.id === targetHandle)
        : (tgtSpec.inputs.find((p) => p.type === srcPort.type) ?? tgtSpec.inputs[0])
      if (!tgtPort) throw new Error(`下游节点 ${targetId} 没有可用的输入端口`)
      if (srcPort.type !== tgtPort.type) {
        throw new Error(`端口类型不匹配：${srcPort.type} → ${tgtPort.type}`)
      }

      if (!Array.isArray(wf.edges)) wf.edges = []
      const isMulti = 'multiple' in tgtPort && tgtPort.multiple === true
      if (isMulti) {
        wf.edges = wf.edges.filter(
          (e) =>
            !(
              e.source === sourceId &&
              e.sourceHandle === srcPort.id &&
              e.target === targetId &&
              e.targetHandle === tgtPort.id
            ),
        )
      } else {
        wf.edges = wf.edges.filter((e) => !(e.target === targetId && e.targetHandle === tgtPort.id))
      }
      const edge = {
        id: `e-${sourceId}-${srcPort.id}-${targetId}-${tgtPort.id}`,
        source: sourceId,
        target: targetId,
        sourceHandle: srcPort.id,
        targetHandle: tgtPort.id,
      }
      wf.edges.push(edge)
      project.updatedAt = Date.now()
      db.saveProjects(payload)
      emitWorkspace({ type: 'workspace_updated', reason: 'connect_nodes', projectId: project.id })
      return jsonText({ ok: true, projectId: project.id, edge })
    },
  )

  server.registerTool(
    'disconnect_nodes',
    {
      title: '断开连线',
      description: '断开指定连线（可按 edgeId 或 sourceId + targetId）。',
      inputSchema: {
        projectId: z.string().optional(),
        edgeId: z.string().optional(),
        sourceId: z.string().optional(),
        targetId: z.string().optional(),
      },
    },
    async ({ projectId, edgeId, sourceId, targetId }) => {
      if (!edgeId && (!sourceId || !targetId)) {
        throw new Error('请提供 edgeId，或同时提供 sourceId 与 targetId')
      }
      const payload = db.loadProjects()
      const idx = resolveProjectIndex(payload, projectId)
      const project = payload.projects[idx]
      const wf = project.workflow as {
        edges?: Array<{ id: string; source: string; target: string }>
      }
      const before = wf.edges?.length ?? 0
      wf.edges = (wf.edges ?? []).filter((e) => {
        if (edgeId) return e.id !== edgeId
        return !(e.source === sourceId && e.target === targetId)
      })
      const removed = before - wf.edges.length
      project.updatedAt = Date.now()
      db.saveProjects(payload)
      emitWorkspace({ type: 'workspace_updated', reason: 'disconnect_nodes', projectId: project.id })
      return jsonText({ ok: true, projectId: project.id, removed })
    },
  )

  server.registerTool(
    'run_workflow',
    {
      title: '运行工作流',
      description: '触发当前或指定流水线开始运行，返回 runId。',
      inputSchema: {
        projectId: z.string().optional(),
      },
    },
    async ({ projectId }) => {
      const payload = db.loadProjects()
      const idx = resolveProjectIndex(payload, projectId)
      const project = payload.projects[idx]
      const plan = compileWorkflowToPlan(project)
      const res = engine.submit(plan)
      emitWorkspace({ type: 'run_started', projectId: project.id, runId: res.taskId })
      return jsonText({ ok: true, projectId: project.id, runId: res.taskId, status: res.status })
    },
  )

  // ---------- Execution Collaboration ----------

  server.registerTool(
    'list_runs',
    {
      title: '列出工作流运行记录',
      description: '查看 CreateFlow 当前运行中、等待 Agent 认领以及已完成的工作流和各节点状态。',
      inputSchema: {},
    },
    async () => jsonText(engine.listRuns()),
  )

  server.registerTool(
    'list_pending_steps',
    {
      title: '列出待认领节点',
      description: '获取所有处于 waiting 状态、等待外部 Agent 认领并完成的节点。',
      inputSchema: {
        runId: z.string().optional(),
      },
    },
    async ({ runId }) => jsonText(engine.listPendingSteps(runId)),
  )

  server.registerTool(
    'claim_step',
    {
      title: '认领节点任务',
      description: '认领一个处于 waiting 状态的节点，防止其他 Agent 重复执行。',
      inputSchema: {
        runId: z.string(),
        stepId: z.string(),
        agentName: z.string().default('external-agent'),
      },
    },
    async ({ runId, stepId, agentName }) => jsonText(engine.claimStep(runId, stepId, agentName)),
  )

  server.registerTool(
    'report_progress',
    {
      title: '上报节点执行进度',
      description: '更新已认领节点的进度百分比（0-100）并推送实时日志到 CreateFlow 画布。',
      inputSchema: {
        runId: z.string(),
        stepId: z.string(),
        progress: z.number().min(0).max(100),
        message: z.string().optional(),
      },
    },
    async ({ runId, stepId, progress, message }) =>
      jsonText(engine.reportProgress(runId, stepId, progress, message)),
  )

  server.registerTool(
    'complete_step',
    {
      title: '提交节点产出并推进下游',
      description: '提交节点的最终输出结果（如 { "TEXT": "..." } 或 { "IMAGE": "..." }），引擎会自动唤醒下游节点。',
      inputSchema: {
        runId: z.string(),
        stepId: z.string(),
        outputs: z.record(z.string(), z.string()),
        message: z.string().optional(),
      },
    },
    async ({ runId, stepId, outputs, message }) =>
      jsonText(engine.completeStep(runId, stepId, outputs, message)),
  )

  server.registerTool(
    'fail_step',
    {
      title: '标记节点失败',
      description: '当无法完成该节点任务时上报失败原因。',
      inputSchema: {
        runId: z.string(),
        stepId: z.string(),
        error: z.string(),
      },
    },
    async ({ runId, stepId, error }) => jsonText(engine.failStep(runId, stepId, error)),
  )

  server.registerTool(
    'cli_submit_output',
    {
      title: '回传 Cli端 节点输出',
      description:
        '供本地 CLI（Codex / DSH / Antigravity 等）将最终输出结果（文本、JSON、或生成的图片/视频/音频文件路径或 URL）直接回传到 CreateFlow 画布上指定的 Cli端 节点输出口，并推送给下游节点。',
      inputSchema: {
        nodeId: z.string().describe('目标 Cli端 节点的 ID'),
        output: z.string().describe('要输出给下游节点的内容（文本、JSON、或本地媒体文件路径/URL）'),
        outputType: z
          .enum(['MEDIA', 'TEXT', 'IMAGE', 'VIDEO', 'AUDIO'])
          .optional()
          .describe('输出类型，默认为 MEDIA'),
        summary: z.string().optional().describe('可选的一句话输出摘要'),
      },
    },
    async ({ nodeId, output, outputType, summary }) => {
      if (!nodeId.trim()) {
        return jsonText({ ok: false, error: 'nodeId 不能为空' })
      }
      if (!output.trim()) {
        return jsonText({ ok: false, error: 'output 不能为空' })
      }
      const rec = recordCliMcpOutput({
        nodeId,
        output,
        outputType: outputType ?? 'MEDIA',
        summary,
      })
      return jsonText({
        ok: true,
        nodeId: rec.nodeId,
        outputType: rec.outputType,
        bytes: rec.output.length,
        at: rec.at,
      })
    },
  )

  return server
}
