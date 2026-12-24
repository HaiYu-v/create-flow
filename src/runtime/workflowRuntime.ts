import { validateTypedOutputs } from '@/utils/validateNodeOutputs'
import { isBranchOutput } from '@/mappers/portResolver'
import type { QueuedNodeInput } from '@/types/graph'
import type { ExecutionPlan, PlanStep } from '@/types/plan'
import type { NodeResult } from './nodeJob'

export type Sources = QueuedNodeInput['sources']
export interface NodeInput {
  values: Record<string, string>
  sources: Sources
}

const requiresInput = new Set([
  'text-to-image', 'text-to-text', 'text-to-audio', 'image-to-text', 'preview', 'json-preview', 'save-file',
  'agent', 'chat-agent',
])
const typedPorts = new Set(['IMAGE', 'VIDEO', 'HTML', 'AUDIO'])

function collectInput(step: PlanStep, results: Map<string, NodeResult>): NodeInput {
  const values: Record<string, string> = Object.create(null)
  const sources: Sources = Object.create(null)
  for (const [key, [id, port]] of Object.entries(step.inputs)) {
    const result = results.get(id)
    if (!result || result.inactivePorts?.includes(port)) continue
    const outputs = result.outputs
    let value = outputs[port] ?? outputs[port.toUpperCase()]
    if (!value && isBranchOutput(port)) continue
    if (!value && typedPorts.has(port.toUpperCase())) throw new Error('「' + step.title + '」缺少上游 ' + port + ' 输出')
    if (!value) {
      value = outputs.OUT ?? outputs.TEXT ?? outputs.JSON ??
        Object.entries(outputs).find(([name]) => !name.startsWith('__'))?.[1] ?? ''
    }
    if (!value) continue
    if (typedPorts.has(port.toUpperCase())) validateTypedOutputs(step.title, { [port.toUpperCase()]: value })
    values[key] = value
    const ports = sources[id] ??= Object.create(null)
    ports[port] = value
  }
  return { values, sources }
}

export interface WorkflowCallbacks {
  execute: (step: PlanStep, input: NodeInput) => Promise<NodeResult | undefined>
  skip: (step: PlanStep, reason: string) => void
  progress: (percent: number) => void
  failure: (step: PlanStep, error: Error) => void
}

// 计划只存在于渲染进程。每个步骤等待自己的依赖，分支汇合按节点 ID 执行一次。
export async function executeWorkflow(plan: ExecutionPlan, signal: AbortSignal, callbacks: WorkflowCallbacks) {
  const results = new Map<string, NodeResult>()
  const tasks = new Map<string, Promise<void>>()
  const errors: Error[] = []
  const count = plan.steps.filter((step) => !step.snapshot && !step.locked).length
  let completed = 0

  async function run(step: PlanStep) {
    const dependencies = new Set(Object.values(step.inputs).map(([id]) => id))
    const ready = [...dependencies].map((id) => tasks.get(id))
    await Promise.all(ready)
    if (signal.aborted) return
    try {
      const input = collectInput(step, results)
      const triggered = !step.triggerKeys || step.triggerKeys.some((key) => Object.hasOwn(input.values, key))
      if (!triggered || (!Object.keys(input.values).length && (dependencies.size || requiresInput.has(step.type)))) {
        callbacks.skip(step, dependencies.size ? '未收到有效输入' : '未连接输入')
        return
      }
      const result = await callbacks.execute(step, input)
      if (result && !signal.aborted) results.set(step.id, result)
    } catch (cause) {
      if (signal.aborted) return
      const error = cause instanceof Error ? cause : new Error(String(cause))
      errors.push(error)
      callbacks.failure(step, error)
    } finally {
      if (!signal.aborted) callbacks.progress(Math.round(++completed * 100 / count))
    }
  }

  for (const step of plan.steps) {
    if (step.snapshot || step.locked) {
      results.set(step.id, { outputs: step.cachedOutputs ?? {} })
    } else {
      tasks.set(step.id, run(step))
    }
  }
  await Promise.all(tasks.values())
  signal.throwIfAborted()
  if (errors.length) throw errors[0]
  return results
}
