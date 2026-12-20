import type { PlanStep } from '../../../src/types/plan'
import { runWithNodeDirScope } from '../../storage/mediaCache'
import type { AutoExecuteResult, ExecutorContext, NodeExecutor } from '../llmClient'
import { agentExecutors } from './agent'
import { apiExecutors } from './api'
import { basicExecutors } from './basic'
import { dataFilterExecutors } from './dataFilter'
import { jevExecutors } from './jev'
import { qualityJudgeExecutors } from './qualityJudge'
import { llmExecutors } from './llm'
import { mediaExecutors } from './media'
import { executeFallbackNode } from './publish'
import { storyboardExecutors } from './storyboard'
import { webSearchExecutors } from './webSearch'

const EXECUTOR_REGISTRY = new Map<string, NodeExecutor>(
  Object.entries({
    ...basicExecutors,
    ...llmExecutors,
    ...apiExecutors,
    ...dataFilterExecutors,
    ...jevExecutors,
    ...qualityJudgeExecutors,
    ...agentExecutors,
    ...storyboardExecutors,
    ...mediaExecutors,
    ...webSearchExecutors,
  }),
)

export function registerNodeExecutor(kind: string, executor: NodeExecutor) {
  EXECUTOR_REGISTRY.set(kind, executor)
}

export function unregisterNodeExecutor(kind: string) {
  EXECUTOR_REGISTRY.delete(kind)
}

export async function runAutoExecutor(
  step: PlanStep,
  resolvedInputs: Record<string, string>,
  runId = 'run-default',
  onStreamText?: (fullText: string) => void,
  onStepOutputs?: (outputs: Record<string, string>) => void,
): Promise<AutoExecuteResult> {
  const ctx: ExecutorContext = {
    step,
    resolvedInputs,
    runId,
    onStreamText,
    onStepOutputs,
    runSubStep: (subStep, subInputs, subRunId, subOnStreamText, subOnStepOutputs) =>
      runAutoExecutor(subStep, subInputs, subRunId, subOnStreamText, subOnStepOutputs ?? onStepOutputs),
  }
  const handler = EXECUTOR_REGISTRY.get(step.type)
  return runWithNodeDirScope(
    {
      workflowName: String(step.params?.__workflowName ?? '').trim() || undefined,
      componentName: step.title || step.id || 'node',
      componentId: step.id || 'node',
      runId,
    },
    () => (handler ? handler(ctx) : executeFallbackNode(ctx)),
  )
}
