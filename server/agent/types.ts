import type { PlanStep } from '../../src/types/plan'
import type { PiModelBundle } from './piRuntime'
import type { EmbedConfig } from '../storage/vectorStore'

export const REQUIRE_JSON_SYSTEM_RULE = [
  '【输出格式强制要求 · 下游已接入 JSON 预览】',
  '下游已连接「JSON 预览」组件，你的最终输出必须是严格合法的纯 JSON 字符串（推荐对象数组 `[ { ... }, ... ]` 或包含数组字段的对象 `{ "items": [ ... ] }`，便于表格可视化展示）。',
  '严禁在输出中包含 Markdown 代码块标记（如 ```json）或任何 JSON 之外的解释文字。',
].join('\n')

/**
 * Extracts and validates strict JSON from model text (tolerating accidental markdown code fences
 * or leading/trailing prose around a top-level `{...}` / `[...]`).
 */
export function extractStrictJson(
  raw: string,
): { ok: true; formatted: string; value: unknown } | { ok: false } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false }

  const tryParse = (candidate: string): { ok: true; formatted: string; value: unknown } | null => {
    try {
      const parsed = JSON.parse(candidate) as unknown
      if (parsed !== null && typeof parsed === 'object') {
        return { ok: true, formatted: JSON.stringify(parsed, null, 2), value: parsed }
      }
      return null
    } catch {
      return null
    }
  }

  // 1. Direct parse
  const direct = tryParse(trimmed)
  if (direct) return direct

  // 2. Strip ```json ... ``` or ``` ... ``` fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenceMatch?.[1]) {
    const fenced = tryParse(fenceMatch[1].trim())
    if (fenced) return fenced
  }

  // 3. Extract outermost {...} or [...]
  const firstObj = trimmed.indexOf('{')
  const firstArr = trimmed.indexOf('[')
  let start = -1
  let endChar = ''
  if (firstArr !== -1 && (firstObj === -1 || firstArr < firstObj)) {
    start = firstArr
    endChar = ']'
  } else if (firstObj !== -1) {
    start = firstObj
    endChar = '}'
  }
  if (start !== -1) {
    const end = trimmed.lastIndexOf(endChar)
    if (end > start) {
      const sliced = tryParse(trimmed.slice(start, end + 1))
      if (sliced) return sliced
    }
  }

  return { ok: false }
}

export interface ReactSubStepResult {
  handled: boolean
  reason?: string
  outputs?: Record<string, string>
  inactivePorts?: string[]
  previewUrl?: string
  previewText?: string
  logMessage?: string
}

export interface AgentToolRecord {
  toolKind: 'memory' | 'system-prompt' | 'python-scripts' | 'git-repo' | 'douyin-cli' | 'shell-cli' | 'web-search' | 'ego-skill' | 'json-preview' | 'vector-kb' | 'material-list' | 'task-list' | 'text-tree' | 'skill-ref' | 'video-read' | 'subtitle-asr' | 'jev-judge' | 'api-request' | 'image-gen' | 'audio-tts' | 'node'
  nodeId: string
  name: string
  nodeKind: string
  /** 智能体拓扑关系：peer=工具口互联（相互发消息），child=通过「父节点」口挂入的子智能体 */
  agentRelation?: 'peer' | 'child'
  description?: string
  usageNote?: string
  inputPorts?: Array<{ id: string; label: string; type: string; optional?: boolean }>
  locked?: boolean
  /** 在已连接工具里勾选「只读」后为 true（仅可读取，禁止修改） */
  readOnly?: boolean
  /** 任务列表工具是否开启「创建任务」权限（默认 false，未开启时仅允许查询和修改任务） */
  canCreateTask?: boolean
  /** JSON 预览工具是否开启「管理」权限（默认 false，未开启时仅允许预览和新增记录） */
  canManageJson?: boolean
  writePrompt?: string
  items?: string
  content?: string
  maxItems?: number
  maxChars?: number
  scriptsDir?: string
  scripts?: string
  cwd?: string
  shell?: 'auto' | 'powershell' | 'cmd' | 'bash'
  timeoutSec?: number
  note?: string
  webSearchConfig?: {
    baseUrl?: string
    apiKeyEnv?: string
    defaultCount?: number
  }
  visualConfig?: string
  selectedAssets?: string
  taskTableName?: string
  treeJson?: string
  skillIds?: string[]
  skillsDir?: string
  kbId?: string
  topK?: number
  chunkSize?: number
  chunkOverlap?: number
  embedConfig?: EmbedConfig
  step?: PlanStep
}


export interface PyScriptItem {
  id: string
  name: string
  description: string
  code: string
  updatedAt?: number
}

export interface MemoryItemRecord {
  id: string
  content: string
  locked: boolean
  updatedAt?: number
}

export type AiSdkModel = PiModelBundle

export interface ReactAgentContext {
  step: PlanStep
  resolvedInputs: Record<string, string>
  runId: string
  model: AiSdkModel
  maxSteps?: number
  /** 是否允许同轮并发调用多个独立工具及启用 run_subtasks（默认 false，需在节点开启并发开关） */
  parallelTools?: boolean
  userPrompt: string
  userImages?: Array<{ label: string; image: string; rawUrl: string }>
  userVideos?: Array<{ label: string; url: string }>
  systemPromptExtra?: string
  boundTools: AgentToolRecord[]
  runSubStep: (
    step: PlanStep,
    resolvedInputs: Record<string, string>,
    runId: string,
    onStreamText?: (fullText: string) => void,
  ) => Promise<ReactSubStepResult>
  onStreamText?: (fullText: string) => void
  onStepOutputs?: (outputs: Record<string, string>) => void
  abortSignal?: AbortSignal
}

export function parseBoundAgentTools(step: PlanStep): AgentToolRecord[] {
  const out: AgentToolRecord[] = []
  const rawAgent = String(step.params?.agentToolsJson ?? '').trim()
  if (rawAgent) {
    try {
      const parsed = JSON.parse(rawAgent) as unknown
      if (Array.isArray(parsed)) {
        for (const t of parsed) {
          if (t && typeof t === 'object' && typeof (t as AgentToolRecord).nodeId === 'string') {
            out.push(t as AgentToolRecord)
          }
        }
      }
    } catch {
      /* ignore */
    }
  }
  // Backward compatibility with legacy saved plans using `apiToolsJson`
  if (out.length === 0) {
    const rawApi = String(step.params?.apiToolsJson ?? '').trim()
    if (rawApi) {
      try {
        const parsed = JSON.parse(rawApi) as unknown
        if (Array.isArray(parsed)) {
          for (const t of parsed) {
            if (
              t &&
              typeof t === 'object' &&
              typeof (t as { nodeId?: unknown }).nodeId === 'string' &&
              (t as { step?: unknown }).step
            ) {
              const rec = t as { nodeId: string; name?: string; step: PlanStep }
              out.push({
                toolKind: 'api-request',
                nodeId: rec.nodeId,
                name: rec.name || rec.nodeId,
                nodeKind: 'api-request',
                step: rec.step,
              })
            }
          }
        }
      } catch {
        /* ignore */
      }
    }
  }
  return out
}

export interface MemoryStateEntry {
  nodeId: string
  name: string
  locked: boolean
  writePrompt: string
  usageNote?: string
  maxItems: number
  maxChars: number
  items: MemoryItemRecord[]
}

export interface PyStateEntry {
  nodeId: string
  name: string
  locked: boolean
  usageNote?: string
  scriptsDir: string
  scripts: PyScriptItem[]
}

export interface AgentToolHost {
  readonly ctx: ReactAgentContext
  readonly memoryStates: Map<string, MemoryStateEntry>
  readonly pyStates: Map<string, PyStateEntry>
  readonly egoSkills: Array<{ nodeId: string; name: string; usageNote?: string; timeoutMs: number; note: string }>
  readonly douyinTools: Array<{ nodeId: string; name: string; usageNote?: string; note: string }>
  readonly shellTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    cwd: string
    shell: 'auto' | 'powershell' | 'cmd' | 'bash'
    timeoutMs: number
    note: string
  }>
  readonly webSearchTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    baseUrl: string
    apiKeyEnv: string
    defaultCount: number
    note: string
  }>
  readonly jsonPreviewTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    readOnly?: boolean
    canManage: boolean
    usageNote?: string
    visualConfig: string
    content: string
  }>
  readonly materialListTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    selectedAssets: string
    usageNote?: string
  }>
  readonly taskListTools: Array<{
    nodeId: string
    name: string
    tableName: string
    locked: boolean
    canCreateTask: boolean
    usageNote?: string
  }>
  readonly textTreeTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    treeJson: string
    usageNote?: string
  }>
  readonly skillRefTools: Array<{
    nodeId: string
    name: string
    skillIds: string[]
    skillsDir?: string
    usageNote?: string
  }>
  readonly videoReadTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    step: PlanStep
  }>
  readonly subtitleAsrTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    step: PlanStep
  }>
  readonly jevJudgeTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    step: PlanStep
  }>
  readonly kbTools: Array<{
    nodeId: string
    name: string
    kbId: string
    locked: boolean
    usageNote?: string
    topK: number
    chunkSize: number
    chunkOverlap: number
    embedConfig?: EmbedConfig
  }>
  readonly apiTools: Array<{ nodeId: string; name: string; usageNote?: string; step: PlanStep }>
  readonly nodeTools: Array<{
    nodeId: string
    name: string
    nodeKind: string
    agentRelation?: 'peer' | 'child'
    description?: string
    usageNote?: string
    inputPorts?: Array<{ id: string; label: string; type: string; optional?: boolean }>
    step: PlanStep
  }>
  readonly generatedImageUrls: string[]
  egoSkillGuideBlock: string
  emitWidgetSync(nodeId: string, key: string, value: string): void
  getForwardedInputs(nodeId: string): Record<string, string>
  pushLog(line: string): void
  updateLastLog(line: string): void
  buildApiCallStep(
    baseStep: PlanStep,
    queryOverrides?: Record<string, string>,
    bodyPatch?: Record<string, unknown>,
  ): PlanStep
}
