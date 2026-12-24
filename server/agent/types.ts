import type { CliConfig } from '../../src/types/model'
import type { PlanStep } from '../../src/types/plan'
import type { AgentMessageTemplateConfig } from '../../src/types/formTool'
import type { PiModelBundle } from './piRuntime'
import type { EmbedConfig } from '../storage/vectorStore'

export const REQUIRE_JSON_SYSTEM_RULE = [
  '【输出格式强制要求 · 下游已接入 JSON 预览】',
  '下游已连接「JSON 预览」组件，你的最终输出必须是严格合法的纯 JSON 字符串（推荐对象数组 `[ { ... }, ... ]` 或包含数组字段的对象 `{ "items": [ ... ] }`，便于表格可视化展示）。',
  '严禁在输出中包含 Markdown 代码块标记（如 ```json）或任何 JSON 之外的解释文字。',
].join('\n')

/**
 * Scan balanced top-level `{...}` / `[...]` substrings while respecting JSON string quotes and escapes.
 */
function scanBalancedJsonCandidates(text: string): string[] {
  const candidates: string[] = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch !== '{' && ch !== '[') {
      i += 1
      continue
    }
    const stack: string[] = [ch === '{' ? '}' : ']']
    let inString = false
    let escaped = false
    let j = i + 1
    for (; j < text.length && stack.length > 0; j += 1) {
      const c = text[j]
      if (inString) {
        if (escaped) {
          escaped = false
        } else if (c === '\\') {
          escaped = true
        } else if (c === '"') {
          inString = false
        }
        continue
      }
      if (c === '"') {
        inString = true
      } else if (c === '{') {
        stack.push('}')
      } else if (c === '[') {
        stack.push(']')
      } else if (c === '}' || c === ']') {
        if (stack[stack.length - 1] === c) {
          stack.pop()
        } else {
          break
        }
      }
    }
    if (stack.length === 0) {
      candidates.push(text.slice(i, j))
      i = j
    } else {
      i += 1
    }
  }
  return candidates
}

/**
 * 修复大模型输出 JSON 中最常见的语法瑕疵：
 * 1) 字符串内部未转义的双引号（如 `"输出"具体内容"结论"`）
 * 2) 字符串内部未转义的裸换行/制表符
 * 3) 非法反斜杠转义（如 Windows 路径 `E:\foo`）
 * 4) 对象/数组末尾多余逗号
 */
export function repairLlmJson(input: string): string {
  let out = ''
  let inString = false
  let escaped = false
  const len = input.length

  const peekNextNonWs = (from: number): string => {
    for (let k = from; k < len; k += 1) {
      const ch = input[k]
      if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') return ch
    }
    return ''
  }

  for (let i = 0; i < len; i += 1) {
    const ch = input[i]
    if (inString) {
      if (escaped) {
        out += ch
        escaped = false
        continue
      }
      if (ch === '\\') {
        const next = i + 1 < len ? input[i + 1] : ''
        if ('"\\/bfnrtu'.includes(next)) {
          out += ch
          escaped = true
        } else {
          // 非法反斜杠转义（如 Windows 路径未双写），自动补全转义
          out += '\\\\'
        }
        continue
      }
      if (ch === '\n') {
        out += '\\n'
        continue
      }
      if (ch === '\r') {
        out += '\\r'
        continue
      }
      if (ch === '\t') {
        out += '\\t'
        continue
      }
      if (ch === '"') {
        const nextNonWs = peekNextNonWs(i + 1)
        // 合法字符串结束引号后面只能是 : , } ] 或文本末尾
        if (
          nextNonWs === '' ||
          nextNonWs === ':' ||
          nextNonWs === ',' ||
          nextNonWs === '}' ||
          nextNonWs === ']'
        ) {
          inString = false
          out += ch
        } else {
          out += '\\"'
        }
        continue
      }
      out += ch
    } else {
      if (ch === '"') {
        inString = true
      }
      out += ch
    }
  }

  // 去除对象/数组末尾多余逗号
  return out.replace(/,\s*([}\]])/g, '$1')
}

/**
 * Extracts and validates strict JSON from model text (tolerating multiple markdown code fences
 * such as plain ASCII tables before a ```json block, unescaped inner quotes, or leading/trailing prose).
 */
export function extractStrictJson(
  raw: string,
): { ok: true; formatted: string; value: unknown } | { ok: false } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false }

  const tryParse = (candidate: string): { ok: true; formatted: string; value: unknown } | null => {
    const attempt = (str: string) => {
      try {
        const parsed = JSON.parse(str) as unknown
        if (parsed !== null && typeof parsed === 'object') {
          return { ok: true as const, formatted: JSON.stringify(parsed, null, 2), value: parsed }
        }
        return null
      } catch {
        return null
      }
    }
    return attempt(candidate) ?? attempt(repairLlmJson(candidate))
  }

  // 1. Direct parse
  const direct = tryParse(trimmed)
  if (direct) return direct

  // 2. Scan ALL fenced code blocks: prioritize ```json blocks (last to first), then untagged ``` blocks
  const jsonFences: string[] = []
  const otherFences: string[] = []
  const fenceRegex = /```([^\n`]*)\r?\n?([\s\S]*?)```/g
  for (const m of trimmed.matchAll(fenceRegex)) {
    const lang = (m[1] ?? '').trim().toLowerCase()
    const body = (m[2] ?? '').trim()
    if (!body) continue
    if (lang === 'json' || lang === 'jsonc' || lang === 'json5') {
      jsonFences.push(body)
    } else {
      otherFences.push(body)
    }
  }
  for (let i = jsonFences.length - 1; i >= 0; i -= 1) {
    const fenced = tryParse(jsonFences[i])
    if (fenced) return fenced
  }
  for (let i = otherFences.length - 1; i >= 0; i -= 1) {
    const fenced = tryParse(otherFences[i])
    if (fenced) return fenced
  }

  // 3. Scan balanced {...} / [...] candidates, preferring the longest valid JSON payload
  const balanced = scanBalancedJsonCandidates(trimmed)
  let best: { ok: true; formatted: string; value: unknown; len: number } | null = null
  for (const cand of balanced) {
    const parsed = tryParse(cand)
    if (parsed && (!best || cand.length >= best.len)) {
      best = { ...parsed, len: cand.length }
    }
  }
  if (best) return { ok: true, formatted: best.formatted, value: best.value }

  return { ok: false }
}

function getNestedValueByPath(obj: unknown, path: string): unknown {
  if (!path || obj === null || obj === undefined) return undefined
  let cur: unknown = obj
  for (const part of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

function normalizeUniqueKeyPart(val: unknown): string {
  if (val === undefined || val === null) return ''
  if (typeof val === 'string') {
    const trimmed = val.trim()
    if (/^[a-zA-Z]:[\\/]/.test(trimmed)) return trimmed.replace(/\\/g, '/').toLowerCase()
    return trimmed
  }
  if (typeof val === 'number' || typeof val === 'boolean') return String(val)
  try {
    return JSON.stringify(val)
  } catch {
    return String(val)
  }
}

export function buildUniqueKeySignature(item: unknown, uniqueKeys: string[]): string | null {
  if (uniqueKeys.length === 0) return null
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const parts = uniqueKeys.map((k) => normalizeUniqueKeyPart(getNestedValueByPath(item, k)))
  if (parts.every((p) => p === '')) return null
  return JSON.stringify(parts)
}

export function parseVisualConfigUniqueKeys(visualConfigRaw?: string): {
  uniqueKeys: string[]
  sourcePath?: string
} {
  const raw = (visualConfigRaw ?? '').trim()
  if (!raw) return { uniqueKeys: [] }
  try {
    const cfg = JSON.parse(raw) as { uniqueKeys?: unknown; sourcePath?: unknown }
    const uniqueKeys = Array.isArray(cfg?.uniqueKeys)
      ? Array.from(
          new Set(
            cfg.uniqueKeys
              .map((k) => (typeof k === 'string' ? k.trim() : ''))
              .filter(Boolean),
          ),
        )
      : []
    const sourcePath = typeof cfg?.sourcePath === 'string' ? cfg.sourcePath : undefined
    return { uniqueKeys, sourcePath }
  } catch {
    return { uniqueKeys: [] }
  }
}

export function dedupeArrayByUniqueKeys(
  items: unknown[],
  uniqueKeys: string[],
): { items: unknown[]; removed: number } {
  if (uniqueKeys.length === 0 || items.length <= 1) return { items, removed: 0 }
  const seen = new Set<string>()
  const out: unknown[] = []
  let removed = 0
  for (const item of items) {
    const sig = buildUniqueKeySignature(item, uniqueKeys)
    if (sig !== null) {
      if (seen.has(sig)) {
        removed += 1
        continue
      }
      seen.add(sig)
    }
    out.push(item)
  }
  return { items: out, removed }
}

export function mergeArraysWithUniqueKeys(
  existing: unknown[],
  incoming: unknown[],
  uniqueKeys: string[],
): { items: unknown[]; added: number; skipped: number } {
  const seen = new Set<string>()
  const merged: unknown[] = []
  for (const item of existing) {
    const sig = uniqueKeys.length > 0 ? buildUniqueKeySignature(item, uniqueKeys) : JSON.stringify(item)
    if (sig !== null) {
      if (seen.has(sig)) continue
      seen.add(sig)
    }
    merged.push(item)
  }
  let added = 0
  let skipped = 0
  for (const item of incoming) {
    const sig = uniqueKeys.length > 0 ? buildUniqueKeySignature(item, uniqueKeys) : JSON.stringify(item)
    if (sig !== null) {
      if (seen.has(sig)) {
        skipped += 1
        continue
      }
      seen.add(sig)
    }
    merged.push(item)
    added += 1
  }
  return { items: merged, added, skipped }
}

export function dedupeJsonValueByUniqueKeys(
  value: unknown,
  uniqueKeys: string[],
  sourcePath?: string,
): { value: unknown; removed: number } {
  if (uniqueKeys.length === 0) return { value, removed: 0 }
  if (Array.isArray(value)) {
    const { items, removed } = dedupeArrayByUniqueKeys(value, uniqueKeys)
    return { value: items, removed }
  }
  if (value && typeof value === 'object') {
    const root = value as Record<string, unknown>
    if (sourcePath && sourcePath.trim()) {
      const segs = sourcePath.trim().split('.').filter(Boolean)
      const target = getNestedValueByPath(root, sourcePath.trim())
      if (Array.isArray(target) && segs.length > 0) {
        const { items, removed } = dedupeArrayByUniqueKeys(target, uniqueKeys)
        if (removed === 0) return { value, removed: 0 }
        const clone = structuredClone(root)
        let cur: Record<string, unknown> = clone
        for (let i = 0; i < segs.length - 1; i += 1) {
          cur = cur[segs[i]] as Record<string, unknown>
        }
        cur[segs[segs.length - 1]] = items
        return { value: clone, removed }
      }
    }
    for (const [k, v] of Object.entries(root)) {
      if (Array.isArray(v) && v.some((x) => x && typeof x === 'object' && !Array.isArray(x))) {
        const { items, removed } = dedupeArrayByUniqueKeys(v, uniqueKeys)
        if (removed === 0) return { value, removed: 0 }
        return { value: { ...root, [k]: items }, removed }
      }
    }
  }
  return { value, removed: 0 }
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
  toolKind: 'memory' | 'system-prompt' | 'tool-manager' | 'python-scripts' | 'git-repo' | 'project-read' | 'douyin-cli' | 'shell-cli' | 'cli-client' | 'web-search' | 'ego-skill' | 'media-capture' | 'ffmpeg-skill' | 'sfx-skill' | 'json-preview' | 'preview' | 'vector-kb' | 'task-list' | 'text-tree' | 'argument-dag' | 'text-input' | 'image-input' | 'prompt-template' | 'video-read' | 'subtitle-asr' | 'jev-judge' | 'judge' | 'api-request' | 'image-gen' | 'audio-tts' | 'node'
  nodeId: string
  name: string
  nodeKind: string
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
  /** 在已连接工具里勾选「只读」后为 true（仅可读取，禁止修改） */
  readOnly?: boolean
  /** 任务列表工具是否开启「创建任务」权限（默认 false，未开启时仅允许查询和修改任务） */
  canCreateTask?: boolean
  /** 任务列表工具禁止获取的任务输入 (input_data) 字段路径列表 */
  taskExcludeInputFields?: string[]
  /** JSON 预览工具是否开启「管理」权限（默认 false，未开启时仅允许预览和新增记录） */
  canManageJson?: boolean
  /** 论点树工具是否开启「编辑」权限（默认 false，未开启时仅提供只读工具） */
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
  projectReadConfig?: {
    rootDir: string
    includePaths?: string[]
    excludePatterns?: string[]
    enabledTools?: Array<'read' | 'grep' | 'find' | 'ls'>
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

export interface ChatToolCallRecord {
  id: string
  toolName: string
  args?: string
  result?: string
  status: 'running' | 'done' | 'error'
  startedAt: number
  endedAt?: number
}

/** 思维链与工具调用按真实发生顺序排列的统一时间线条目 */
export interface ChatTraceEntry {
  id: string
  kind: 'thinking' | 'tool'
  text?: string
  toolName?: string
  args?: string
  result?: string
  status?: 'running' | 'done' | 'error'
  startedAt: number
  endedAt?: number
}

export function formatToolPayloadText(raw: unknown, maxChars = 4000): string {
  if (raw === undefined || raw === null) return ''
  let text = ''
  if (typeof raw === 'string') {
    text = raw
  } else {
    try {
      text = JSON.stringify(raw, null, 2)
    } catch {
      text = String(raw)
    }
  }
  const trimmed = text.trim()
  if (!trimmed) return ''
  if (trimmed.length <= maxChars) return trimmed
  return `${trimmed.slice(0, maxChars)}\n...（共 ${trimmed.length} 字符，已截断显示）`
}

export function extractPiToolResultText(raw: unknown, maxChars = 8000): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw === 'string') {
    return formatToolPayloadText(raw, maxChars)
  }
  if (typeof raw === 'object') {
    const rec = raw as { content?: unknown; details?: unknown; message?: unknown }
    if (Array.isArray(rec.content)) {
      const parts = rec.content
        .map((block) => {
          if (!block || typeof block !== 'object') return ''
          const b = block as { type?: string; text?: string }
          if (b.type === 'text' && typeof b.text === 'string') return b.text
          if (b.type === 'image') return '[图片]'
          return ''
        })
        .filter(Boolean)
      if (parts.length > 0) {
        const joined = parts.join('\n').trim()
        // 若是紧凑 JSON 字符串则美化缩进，便于界面阅读
        if ((joined.startsWith('{') && joined.endsWith('}')) || (joined.startsWith('[') && joined.endsWith(']'))) {
          try {
            return formatToolPayloadText(JSON.parse(joined), maxChars)
          } catch {
            /* keep raw */
          }
        }
        return formatToolPayloadText(joined, maxChars)
      }
    }
    if (rec.details !== undefined) {
      return formatToolPayloadText(rec.details, maxChars)
    }
    if (typeof rec.message === 'string' && rec.message.trim()) {
      return formatToolPayloadText(rec.message, maxChars)
    }
  }
  return formatToolPayloadText(raw, maxChars)
}

export interface ReactAgentContext {
  step: PlanStep
  resolvedInputs: Record<string, string>
  runId: string
  model: AiSdkModel
  maxSteps?: number
  /** 是否允许同轮并发调用多个独立工具及启用 run_subtasks（默认 false，需在节点开启并发开关） */
  parallelTools?: boolean
  /** 思考强度（空/auto=自动，off=关闭，minimal/low/medium/high/xhigh/max） */
  reasoningEffort?: string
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
  onToolCallsUpdate?: (toolCalls: ChatToolCallRecord[]) => void
  onReasoningUpdate?: (reasoning: string) => void
  onTraceTimelineUpdate?: (entries: ChatTraceEntry[]) => void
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

export interface PendingParentReport {
  parentNodeId: string
  parentName: string
  parentSessionId?: string
  goalSessionId?: string
  childName: string
  message: string
  ok: boolean
}

export interface AgentToolHost {
  readonly ctx: ReactAgentContext
  /** 本次请求携带画布快照的基准时间戳（子智能体继承父智能体）；仅采用晚于该时刻的 livePatchBus 缓存 */
  readonly snapshotAt: number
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
  readonly cliClientTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    cli: CliConfig
    messages: Array<{ id: string; role: 'user' | 'assistant' | 'error'; text: string; cliLabel?: string; at: number }>
  }>
  readonly webSearchTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    provider: 'deepseek' | 'agent-reach'
    baseUrl: string
    apiKeyEnv: string
    channel: string
    cliPath: string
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
  readonly taskListTools: Array<{
    nodeId: string
    name: string
    tableName: string
    locked: boolean
    canCreateTask: boolean
    excludeInputFields?: string[]
    usageNote?: string
  }>
  readonly textTreeTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    treeJson: string
    usageNote?: string
  }>
  readonly argumentDagTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    dagJson: string
    usageNote?: string
  }>
  readonly textInputTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    text: string
    itemsJson: string
    usageNote?: string
  }>
  readonly imageInputTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    file: string
    itemsJson: string
    usageNote?: string
  }>
  readonly promptTemplateTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    template: string
    upstreamVariables: string[]
    usageNote?: string
  }>
  readonly previewTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    text: string
    image: string
    images: string[]
    video: string
    audio: string
    html: string
    usageNote?: string
  }>
  readonly videoReadTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    step: PlanStep
  }>
  readonly mediaCaptureTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    timeoutMs: number
    note: string
    fineScanMaxSec: number
    maxDownloadSec: number
    clipMinHeight: number
    clipMaxHeight: number
    clipWithAudio: boolean
    step: PlanStep
  }>
  readonly ffmpegTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    timeoutMs: number
    note: string
  }>
  readonly sfxTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    note: string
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
  readonly judgeTools: Array<{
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
    agentRelation?: 'peer' | 'child' | 'parent'
    messageTemplate?: AgentMessageTemplateConfig
    blockParentReply?: boolean
    blockChildDispatch?: boolean
    description?: string
    usageNote?: string
    inputPorts?: Array<{ id: string; label: string; type: string; optional?: boolean }>
    step: PlanStep
  }>
  readonly generatedImageUrls: string[]
  readonly savedMaterialUrls: string[]
  readonly pendingParentReports: PendingParentReport[]
  egoSkillGuideBlock: string
  emitWidgetSync(nodeId: string, key: string, value: string): void
  /** 智能体通信工具同轮串行互斥守卫：严禁并发调用智能体通信工具 */
  acquireAgentCommSlot(
    toolLabel: string,
  ): { ok: true; release: () => void } | { ok: false; error: string }
  getForwardedInputs(nodeId: string): Record<string, string>
  pushLog(line: string): void
  updateLastLog(line: string): void
  buildApiCallStep(
    baseStep: PlanStep,
    queryOverrides?: Record<string, string>,
    bodyPatch?: Record<string, unknown>,
  ): PlanStep
}
