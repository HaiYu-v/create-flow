import type { NodeKind, NodeRuntimeState, PortType, StepExecutor } from './graph'

/** Values a node contributes to the execution plan. */
export type PlanValue = string | number | boolean

/** `[sourceNodeId, sourcePortId]` — where an input value comes from. */
export type PlanLink = [nodeId: string, portId: string]

export interface PlanStep {
  id: string
  type: NodeKind
  title: string
  executor?: StepExecutor
  locked?: boolean
  /** 本轮仅引用已发出的结果，禁止重新执行此步骤。 */
  snapshot?: boolean
  /** 只收集本次命中的输入，由画布发给智能体或加入待处理队列。 */
  deferInput?: boolean
  cachedOutputs?: Record<string, string>
  params: Record<string, PlanValue>
  inputs: Record<string, PlanLink>
}

/**
 * The contract handed to the control-plane engine. One step per node, topologically sorted,
 * with linked inputs expressed as references — the engine resolves them in order.
 */
export interface ExecutionPlan {
  version: 1
  name: string
  steps: PlanStep[]
}

export interface TaskProgressEvent {
  type: 'started' | 'step' | 'progress' | 'log' | 'done' | 'error' | 'cancelled'
  runId: string
  nodeId?: string
  state?: NodeRuntimeState
  progress?: number
  overallProgress?: number
  assignee?: string
  level?: 'info' | 'ok' | 'warn' | 'error' | 'run'
  message?: string
  queuedSources?: Record<string, Record<string, string>>
  outputs?: Record<string, string>
  previewUrl?: string
  previewText?: string
}

export interface SubmitResult {
  taskId: string
  status: 'queued' | 'running'
}

export interface PingResult {
  ok: boolean
  detail: string
  version?: string
  mcpUrl?: string
  dbPath?: string
  resourcesDir?: string
  defaultResourcesDir?: string
  saveFileDir?: string
  defaultSaveFileDir?: string
  pythonScriptsDir?: string
  defaultPythonScriptsDir?: string
}

export type { NodeRuntimeState, PortType, StepExecutor }
