import { isDynamicNode, isStaticNode } from '@/data/nodeDefs'
import type { FlowNode } from '@/types/graph'
import type { ExecutionPlan, PlanStep } from '@/types/plan'
import { collectCachedOutputs } from './stepBuilder'
import { isBranchOutput } from './portResolver'

function triggerInputs(step: PlanStep) {
  const entries = Object.entries(step.inputs)
  if (step.type === 'agent' || step.type === 'chat-agent') {
    return entries.filter(([key]) => key === 'message' || key.startsWith('message#') || key === 'trigger')
  }
  return entries.filter(([key]) => !key.startsWith('__agentTool__'))
}

/** 计划已经按拓扑排序。每条输入连线只向前看一跳，动态节点只能作为本轮执行的终点。 */
export function buildTriggerPlan(
  plan: ExecutionPlan,
  nodes: FlowNode[],
  targetId?: string,
  queued?: Record<string, Record<string, string>>,
): ExecutionPlan {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const steps = new Map(plan.steps.map((step) => [step.id, step]))
  const starts = new Set<string>()
  const target = targetId ? steps.get(targetId) : undefined
  if (target) {
    if (!queued) {
      for (const [, [sourceId]] of triggerInputs(target)) {
        const source = byId.get(sourceId)
        if (source && !source.data.locked && isStaticNode(source.data.kind)) starts.add(sourceId)
      }
    }
    if (!starts.size) starts.add(target.id)
  } else if (!targetId) {
    for (const step of plan.steps) {
      if (!Object.keys(step.inputs).length) starts.add(step.id)
    }
  }

  const running = new Map<string, PlanStep>()
  const snapshots = new Map<string, PlanStep>()
  for (const step of plan.steps) {
    const node = byId.get(step.id)
    if (!node || node.data.locked) continue
    const received = triggerInputs(step).filter(([, [id]]) => {
      const source = running.get(id)
      return source && !source.deferInput && isStaticNode(source.type)
    })
    if (!starts.has(step.id) && !received.length) continue

    // 消息由画布发送。后端只收集本轮命中的消息口，回复产生后再继续下游。
    if (received.length && (step.type === 'agent' || step.type === 'chat-agent') && step.executor !== 'agent') {
      running.set(step.id, { ...step, inputs: Object.fromEntries(received), deferInput: true })
      continue
    }

    const inputs: PlanStep['inputs'] = {}
    for (const [key, link] of Object.entries(step.inputs)) {
      const [sourceId, port] = link
      const source = byId.get(sourceId)
      const sourceStep = steps.get(sourceId)
      if (!source || !sourceStep) continue
      // 同轮并行分支汇合时，绝不能把正在处理的动态节点接回计划。
      if (running.has(sourceId)) {
        if (!running.get(sourceId)?.deferInput && isStaticNode(source.data.kind)) inputs[key] = link
        continue
      }
      const fromQueue = queued && step.id === targetId
      if (fromQueue && !Object.hasOwn(queued[sourceId] ?? {}, port)) continue
      const cached = snapshots.get(sourceId)?.cachedOutputs ??
        (fromQueue ? queued[sourceId] : collectCachedOutputs(source))
      if (!Object.keys(cached).length || (isBranchOutput(port) && !cached[port])) continue
      snapshots.set(sourceId, {
        ...sourceStep,
        inputs: {},
        locked: true,
        snapshot: true,
        cachedOutputs: cached,
      })
      inputs[key] = link
    }
    // 上游没有已发出的数据时等待，禁止递归补跑。
    const hasInput = Object.keys(inputs).length > 0
    if (!hasInput && (Object.keys(step.inputs).length || (queued && step.id === targetId))) continue
    const blocked = isDynamicNode(step.type) && (
      node.data.awaitingOutput ||
      node.data.state === 'running' ||
      node.data.state === 'waiting' ||
      (step.id !== targetId && !!node.data.inputQueue?.length)
    )
    if (blocked && !hasInput) continue
    running.set(step.id, { ...step, inputs, deferInput: blocked || undefined })
  }

  return {
    ...plan,
    steps: running.size ? [...snapshots.values(), ...running.values()] : [],
  }
}
