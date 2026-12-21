import { NODE_DEFS } from '@/data/nodeDefs'
import type { ExecutionPlan, PlanStep } from '@/types/plan'
import type { FlowEdge, FlowNode, ValidationIssue } from '@/types/graph'
import {
  findPluginDynamicOutputPort,
  isNonDataFlowEdge,
  isStoryboardLoopHandle,
  outputPortId,
  resolvePortType,
  storyboardLoopBase,
  topologicalOrder,
  isStoryboardAudioLoopHandle,
  type ImageLoopConfig,
} from './portResolver'
import { buildStepForNode, collectCachedOutputs } from './stepBuilder'
import { extractStoryboardLoops } from './storyboardLoopMapper'
import {
  extractAgentTools,
  extractBoundToolsForNode,
  extractUpstreamInputsForNode,
  renderPromptTemplateLive,
  type UpstreamInputPayload,
} from './agentToolMapper'

export {
  collectCachedOutputs,
  extractBoundToolsForNode,
  extractUpstreamInputsForNode,
  findPluginDynamicOutputPort,
  isStoryboardAudioLoopHandle,
  isStoryboardLoopHandle,
  outputPortId,
  renderPromptTemplateLive,
  resolvePortType,
  storyboardLoopBase,
  topologicalOrder,
  type ImageLoopConfig,
  type UpstreamInputPayload,
}

export function buildPlan(nodes: FlowNode[], edges: FlowEdge[], name = 'untitled'): ExecutionPlan {
  const execNodes = nodes.filter((node) => node.data.kind !== 'group')
  const {
    loopEdgeIds,
    loopOwnedNodeIds,
    unifiedBySb,
    shotsBySb,
    unifiedAudioBySb,
    shotAudiosBySb,
  } = extractStoryboardLoops(execNodes, edges)

  const { agentToolEdgeIds, agentToolOwnedNodeIds, toolsByAgent } = extractAgentTools(execNodes, edges)

  const ownedIds = new Set<string>([
    ...loopOwnedNodeIds,
    ...agentToolOwnedNodeIds,
  ])
  const execById = new Map(execNodes.map((n) => [n.id, n]))
  const outerNodes = execNodes.filter((n) => !ownedIds.has(n.id))
  const outerEdges = edges.filter(
    (e) =>
      !loopEdgeIds.has(e.id) &&
      !agentToolEdgeIds.has(e.id) &&
      !ownedIds.has(e.source) &&
      !ownedIds.has(e.target) &&
      !isNonDataFlowEdge(e, execById),
  )
  const { order } = topologicalOrder(outerNodes, outerEdges)
  const byId = new Map(outerNodes.map((node) => [node.id, node]))

  // Detect any upstream node whose output flows into a `json-preview` node (directly or via preview passthrough)
  const jsonConsumerIds = new Set<string>()
  const jsonQueue: string[] = outerNodes
    .filter((n) => n.data.kind === 'json-preview')
    .map((n) => n.id)
  while (jsonQueue.length > 0) {
    const targetId = jsonQueue.shift()!
    for (const e of outerEdges) {
      if (
        e.target !== targetId ||
        e.targetHandle === 'visualConfig' ||
        e.targetHandle === 'VISUAL_CONFIG'
      ) {
        continue
      }
      if (jsonConsumerIds.has(e.source)) continue
      jsonConsumerIds.add(e.source)
      const srcNode = byId.get(e.source)
      if (srcNode && (srcNode.data.kind === 'preview' || srcNode.data.kind === 'json-preview')) {
        jsonQueue.push(srcNode.id)
      }
    }
  }

  const steps: PlanStep[] = []

  for (const id of order) {
    const node = byId.get(id)
    if (!node) continue
    const step = buildStepForNode(node, byId, outerEdges)
    if (!step) continue

    if (jsonConsumerIds.has(node.id)) {
      step.params.__requireJsonOutput = true
    }

    if (node.data.kind === 'data-filter') {
      for (const e of outerEdges) {
        if (e.source !== node.id) continue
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
            step.params.__downstreamSchemaJson = JSON.stringify({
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

    if (node.data.kind === 'storyboard') {
      const unified = unifiedBySb.get(node.id)
      const shotLoops = shotsBySb.get(node.id)
      const unifiedAudio = unifiedAudioBySb.get(node.id)
      const shotAudioLoops = shotAudiosBySb.get(node.id)
      if (unified) step.params.unifiedImageLoop = JSON.stringify(unified)
      if (shotLoops) step.params.shotImageLoops = JSON.stringify(shotLoops)
      if (unifiedAudio) step.params.unifiedAudioLoop = JSON.stringify(unifiedAudio)
      if (shotAudioLoops) step.params.shotAudioLoops = JSON.stringify(shotAudioLoops)
    }

    const tools = toolsByAgent.get(node.id)
    if (tools && tools.length > 0) {
      step.params.agentToolsJson = JSON.stringify(
        tools.map(({ forwardedInputs: _f, ...rest }) => rest),
      )
      for (const t of tools) {
        for (const [k, link] of Object.entries(t.forwardedInputs)) {
          if (byId.has(link[0])) {
            step.inputs[`__agentTool__${t.nodeId}__${k}`] = link
          }
        }
      }
    }

    if (name) {
      step.params.__workflowName = name
    }
    const compIntro = NODE_DEFS[node.data.kind]?.description?.trim()
    if (compIntro) {
      step.params.__componentIntro = compIntro
    }

    steps.push(step)
  }

  return { version: 1, name, steps }
}

export function validateGraph(nodes: FlowNode[], edges: FlowEdge[]): ValidationIssue[] {
  const execNodes = nodes.filter((node) => node.data.kind !== 'group')
  const issues: ValidationIssue[] = []

  if (execNodes.length === 0) {
    return [{ severity: 'warning', message: '画布为空，先从左侧拖入一个节点。' }]
  }

  const { loopEdgeIds, loopOwnedNodeIds, incompleteWarnings } = extractStoryboardLoops(
    execNodes,
    edges,
  )
  issues.push(...incompleteWarnings)

  const { agentToolEdgeIds, agentToolOwnedNodeIds } = extractAgentTools(execNodes, edges)
  const ownedIds = new Set<string>([...loopOwnedNodeIds, ...agentToolOwnedNodeIds])

  const execById = new Map(execNodes.map((n) => [n.id, n]))
  const outerNodes = execNodes.filter((n) => !ownedIds.has(n.id))
  const outerEdges = edges.filter(
    (e) =>
      !loopEdgeIds.has(e.id) &&
      !agentToolEdgeIds.has(e.id) &&
      !ownedIds.has(e.source) &&
      !ownedIds.has(e.target) &&
      !isNonDataFlowEdge(e, execById),
  )

  const { cycle } = topologicalOrder(outerNodes, outerEdges)
  if (cycle.length) {
    const titles = cycle
      .map((id) => execNodes.find((node) => node.id === id)?.data.title ?? id)
      .join('、')
    issues.push({ severity: 'error', message: `检测到环路：${titles}。请断开其中一条连线。` })
  }

  for (const node of outerNodes) {
    const def = NODE_DEFS[node.data.kind]
    if (!def) continue

    if (node.data.locked !== true) {
      for (const port of def.inputs) {
        if (port.optional) continue
        const connected = outerEdges.some(
          (edge) => edge.target === node.id && edge.targetHandle === port.id,
        )
        if (!connected) {
          issues.push({
            nodeId: node.id,
            severity: 'warning',
            message: `「${node.data.title}」的${port.label}未连接，运行时将跳过`,
          })
        }
      }

      if (
        def.inputs.length > 0 &&
        def.inputs.every((port) => port.optional) &&
        def.category === 'output'
      ) {
        const connected = outerEdges.some((edge) => edge.target === node.id)
        if (!connected) {
          issues.push({
            nodeId: node.id,
            severity: 'warning',
            message: `「${node.data.title}」未连接输入，运行时将跳过`,
          })
        }
      }
    }

    for (const widget of def.widgets) {
      if (widget.kind !== 'textarea' && widget.kind !== 'text' && widget.kind !== 'file') continue
      if (node.data.kind === 'save-file' && widget.key === 'directory') continue
      const value = String(node.data.widgets?.[widget.key] ?? '').trim()
      if (!value) {
        issues.push({
          nodeId: node.id,
          severity: 'warning',
          message: `「${node.data.title}」的${widget.label}为空`,
        })
      }
    }
  }

  const hasOutput = execNodes.some(
    (node) =>
      NODE_DEFS[node.data.kind]?.category === 'output' ||
      node.data.kind === 'storyboard' ||
      node.data.kind === 'canvas-storyboard',
  )
  if (!hasOutput) {
    issues.push({ severity: 'warning', message: '没有预览或保存节点，结果不会落地。' })
  }

  return issues
}

export function countIssues(issues: ValidationIssue[]) {
  return {
    errors: issues.filter((issue) => issue.severity === 'error').length,
    warnings: issues.filter((issue) => issue.severity === 'warning').length,
  }
}

