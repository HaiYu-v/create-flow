import { exportArgumentDagMarkdown, parseArgumentDag } from '@/utils/argumentDag'
import { NODE_DEFS } from '@/data/nodeDefs'
import { runWorkflowAgent } from '@/composables/useAgentChat'
import { isDynamicNode } from '@/data/nodeDefs'
import { outputPortId } from '@/mappers/portResolver'
import type { FlowEdge, FlowNode } from '@/types/graph'
import type { ExecutionPlan, PlanStep } from '@/types/plan'
import { canRefreshLocally, syncStaticNodeOutput } from '@/utils/staticCascade'
import { startNodeJob, type JobCallbacks, type NodeResult } from './nodeJob'
import { executeWorkflow, type NodeInput, type Sources } from './workflowRuntime'
import { generateImages } from './mediaGeneration'
import { executeDirectModel } from './aiRuntime'

export function isConversation(node: FlowNode) {
  return node.data.executor !== 'agent' && (node.data.kind === 'agent' || node.data.kind === 'chat-agent')
}

function localResult(
  node: FlowNode, step: PlanStep, sources: Sources, nodes: FlowNode[], edges: FlowEdge[],
): NodeResult {
  // 使用本轮输入快照计算，避免排队时读取到上游的下一次结果。
  const local: FlowNode = {
    ...node,
    data: { ...node.data, widgets: step.params, state: 'running', error: undefined },
  }
  const inputs: FlowNode[] = [local]
  for (const upstream of nodes) {
    const outputs = sources[upstream.id]
    if (!outputs) continue
    inputs.push({
      ...upstream,
      data: {
        ...upstream.data,
        inputSnapshot: outputs,
        outputs,
        releasedOutputs: outputs,
        preview: outputs.IMAGE,
        previewText: outputs.TEXT,
      },
    })
  }
  const byId = new Map(inputs.map((item) => [item.id, item]))
  const incoming = edges.filter((edge) => {
    if (edge.target !== node.id) return false
    const src = byId.get(edge.source)
    return src && Object.hasOwn(sources[src.id], outputPortId(src, edge.sourceHandle))
  })
  syncStaticNodeOutput(local, inputs, incoming, byId, true)
  if (local.data.error) throw new Error(local.data.error)
  return {
    outputs: local.data.outputs ?? {},
    previewText: local.data.previewText,
    previewUrl: local.data.preview,
  }
}

export interface ExecutionContext extends JobCallbacks {
  baseUrl: string
  workflowName: string
  nodes: FlowNode[]
  edges: FlowEdge[]
}

export async function executeNode(
  node: FlowNode, step: PlanStep, input: NodeInput, context: ExecutionContext,
): Promise<NodeResult | undefined> {
  if (step.type === 'argument-dag' && step.executor !== 'agent') {
    const dag = parseArgumentDag(String(step.params.dagJson ?? ''))
    const text = dag.article.trim() || exportArgumentDagMarkdown(dag)
    const json = JSON.stringify(dag, null, 2)
    return { outputs: { TEXT: text, JSON: json, OUT: text }, previewText: text || json }
  }
  if (step.type === 'task-list' && step.executor !== 'agent') {
    const query = new URLSearchParams({ table: String(step.params.tableName || step.title || '任务列表') })
    const state = step.params.stateFilter
    if (state && state !== 'all') query.set('state', String(state))
    const response = await fetch(context.baseUrl + '/api/tasks?' + query, { signal: context.signal })
    if (!response.ok) throw new Error('读取任务列表失败')
    const json = JSON.stringify((await response.json()).items ?? [], null, 2)
    return { outputs: { TEXT: json, JSON: json, OUT: json }, previewText: json }
  }
  if (isConversation(node)) {
    const messages: string[] = []
    const media = []
    const seen = new Set<string>()
    for (const edge of context.edges) {
      if (edge.target !== step.id || !['prompt', 'message'].includes(edge.targetHandle ?? '')) continue
      const source = context.nodes.find((item) => item.id === edge.source)
      if (!source) continue
      const port = outputPortId(source, edge.sourceHandle)
      const value = input.sources[source.id]?.[port]?.trim()
      const key = JSON.stringify([source.id, port])
      if (!value || seen.has(key)) continue
      seen.add(key)
      const portType = NODE_DEFS[source.data.kind]?.outputs.find((item) => item.id === port)?.type ?? 'MEDIA'
      if (['IMAGE', 'AUDIO', 'VIDEO'].includes(portType) || /^(data:(image|video|audio)\/|https?:\/\/\S+\/api\/media\/(img|ima|aud|vid)-)/i.test(value)) {
        const kind = value.match(/\/api\/media\/(img|ima|aud|vid)-/i)?.[1]
        const type = kind === 'aud' ? 'AUDIO' : kind === 'vid' ? 'VIDEO' : kind ? 'IMAGE' : portType
        media.push({ label: source.data.title, portType: type, value })
      } else {
        messages.push(value)
      }
    }
    const message = messages.join('\n\n') || (media.length ? '请处理收到的媒体。' : '')
    await runWorkflowAgent(node, message, context.signal, media, step.params.__requireJsonOutput === true)
    // 表单工具单独发布 OUT，ReAct 正文只参与本轮 TEXT 连线。
    if (node.data.kind === 'agent' && node.data.outputs?.TEXT) {
      return { outputs: { TEXT: node.data.outputs.TEXT }, previewText: node.data.previewText, inactivePorts: ['OUT'] }
    }
    return
  }
  if (step.executor !== 'agent' && !isDynamicNode(step.type) && canRefreshLocally(step.type) &&
      !(step.type === 'pdf-input' && Object.keys(input.values).length)) {
    return localResult(node, step, input.sources, context.nodes, context.edges)
  }
  return executeCapability(step, input.values, context)
}

export async function executeCapability(
  step: PlanStep, inputs: Record<string, string>, context: JobCallbacks & { baseUrl: string; workflowName: string },
): Promise<NodeResult> {
  const count = Math.max(1, Math.min(20, Math.round(Number(step.params.count) || 1)))
  if (step.type === 'text-to-image' && step.executor !== 'agent' && count > 1) {
    const concurrency = Math.max(1, Math.min(20, Math.round(Number(step.params.concurrency) || 5)))
    const single = { ...step, params: { ...step.params, count: 1 } }
    return generateImages(count, concurrency, context.signal, (index) => executeCapability(single, inputs, {
      ...context, started: (id) => context.started(id, index),
    }))
  }
  const direct = await executeDirectModel(context.baseUrl, step, inputs, context.signal, (previewText) => {
    context.update({ type: 'progress', runId: step.id, nodeId: step.id, previewText, progress: 50 })
  })
  if (direct) return direct
  return startNodeJob(context.baseUrl, {
    workflowName: context.workflowName,
    parentRunId: context.parentRunId,
    step,
    inputs,
  }, context)
}

/** 分镜行的局部生成也由渲染进程编排，临时步骤不写回画布上的工具节点。 */
export async function runShotPlan(baseUrl: string, plan: ExecutionPlan, signal: AbortSignal) {
  return executeWorkflow(plan, signal, {
    async execute(step, input) {
      if (step.type === 'text-input') return { outputs: { TEXT: String(step.params.text ?? '') } }
      return executeCapability(step, input.values, {
        baseUrl, workflowName: plan.name, signal,
        started() {},
        update(event) {
          if (event.state === 'waiting') throw new Error(event.message || '请检查模型配置')
        },
      })
    },
    skip() {},
    failure() {},
    progress() {},
  })
}
