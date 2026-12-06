import { z } from 'zod'
import type { AcpConfig, CliConfig } from '../../src/types/model'
import type { PlanStep } from '../../src/types/plan'
import { runAcpPrompt } from '../runners/acpRunner'
import { runCliPrompt } from '../runners/cliRunner'
import { resolveCredential } from '../storage/credentials'
import { runAutoExecutor } from '../engine/executors/index'
import {
  buildLanguageModel,
  buildMultimodalPayload,
  callAiText,
  getApiConfig,
  parseAcpConfig,
  parseCliConfig,
  resolveImageForVisionHelper,
} from '../engine/llmClient'
import {
  piCompleteText,
  piRunAgent,
  piTool as tool,
  toPiMessages,
  type PiToolDef as Tool,
} from './piRuntime'
import {
  estimatePiContextTokens,
  getOrCreatePiAgent,
  PI_DEFAULT_COMPACTION_SETTINGS,
  piMessagesToPlainTurns,
  replacePiSessionMessages,
  shouldCompactPiContext,
} from '../storage/piSessionStore'
import {
  ChatAgentRunner,
  compactChatHistory,
  extractStrictJson,
  ReactAgentRunner,
  type AgentQuestionCard,
  type AgentToolRecord,
  type CanvasStoryboardShotRecord,
  type ChatAttachmentInput,
  type ChatTurnMessage,
  type StoryboardShotRecord,
} from './index'
import { getSkillDetail, mergeSkillStructured, type SkillTranslation } from '../storage/skillStore'

export interface JsonVisualConfigRequest {
  prompt: string
  sources: Array<{ path: string; label: string }>
  currentSourcePath: string
  availableFields: string[]
  sampleRows: Record<string, unknown>[]
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
  }
}

export interface JsonVisualConfigResult {
  sourcePath?: string
  selectedFields: string[]
  fieldLabels: Record<string, string>
  fieldModes: Record<string, string>
}

const ALLOWED_VISUAL_MODES = new Set([
  'auto',
  'image',
  'markdown',
  'text',
  'link',
  'video',
  'audio',
  'tags',
])

export async function generateJsonVisualConfig(
  req: JsonVisualConfigRequest,
): Promise<JsonVisualConfigResult> {
  const userPrompt = (req.prompt ?? '').trim()
  if (!userPrompt) {
    throw new Error('请输入配置提示词')
  }
  const mc = req.modelConfig
  if (!mc?.model) {
    throw new Error('请先在「设置 → 模型」配置文本模型')
  }

  const compactSample = JSON.stringify(req.sampleRows.slice(0, 2), null, 2).slice(0, 4500)
  const sourcesDesc = req.sources.map((s) => `- "${s.path}" (${s.label})`).join('\n')

  const systemPrompt = [
    '你是一个 JSON 表格预览配置助手。请根据用户的要求和给定的 JSON 字段/示例数据，返回一个 JSON 配置对象，用于决定表格展示哪些列、每列的中文/自定义表头名称、以及每列的渲染类型。',
    '',
    '可选数据源路径 (sources):',
    sourcesDesc || '- "" (根数组)',
    `当前数据源路径: "${req.currentSourcePath}"`,
    '',
    `当前数据源可用字段路径 (availableFields): ${JSON.stringify(req.availableFields)}`,
    '',
    '示例数据（前 2 条）:',
    compactSample,
    '',
    `用户要求: ${userPrompt}`,
    '',
    '请严格只输出一个合法 JSON 对象（不要任何多余说明或 Markdown 包裹），格式如下：',
    '{',
    '  "sourcePath": "数据源路径（从 sources 中选，若不切换则保持当前路径）",',
    '  "selectedFields": ["字段路径1", "字段路径2"],',
    '  "fieldLabels": { "字段路径1": "列标题1", "字段路径2": "列标题2" },',
    '  "fieldModes": { "字段路径1": "image", "字段路径2": "markdown" }',
    '}',
    '',
    '规则：',
    '1. selectedFields 中的每一项必须严格取自 availableFields（若切换了 sourcePath，可取该数据源下真实存在的字段路径），按用户希望的列顺序排列。',
    '2. fieldLabels 为对应字段设置简洁易读的列标题（如中文名称）。',
    '3. fieldModes 只能使用以下枚举值之一："auto" | "image" | "markdown" | "text" | "link" | "video" | "audio" | "tags"。',
  ].join('\n')

  const syntheticStep: PlanStep = {
    id: 'json-visual-config',
    type: 'text-to-text',
    title: 'AI 配置表格预览',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      length: 2048,
      temperature: 0.2,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
      ...(mc.cliConfig ? { cliConfig: mc.cliConfig } : {}),
    },
  }

  const res = await callAiText(systemPrompt, undefined, syntheticStep, `visual-${Date.now()}`)
  if (!res.handled) {
    throw new Error(res.reason || '所选模型缺少 API Key 或无法调用，请检查模型设置')
  }
  const rawText = (res.outputs?.TEXT ?? res.previewText ?? '').trim()
  if (!rawText) {
    throw new Error('模型未返回有效配置')
  }

  const fenceMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenceMatch ? fenceMatch[1].trim() : rawText
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error(`模型返回格式无法解析为 JSON：${rawText.slice(0, 160)}`)
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>
  } catch {
    throw new Error(`模型返回了无效 JSON：${candidate.slice(0, 160)}`)
  }

  const validSources = new Set(req.sources.map((s) => s.path))
  const sourcePath =
    typeof parsed.sourcePath === 'string' && validSources.has(parsed.sourcePath)
      ? parsed.sourcePath
      : req.currentSourcePath

  const selectedFields = Array.isArray(parsed.selectedFields)
    ? parsed.selectedFields.filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
    : []

  const fieldLabels: Record<string, string> = {}
  if (parsed.fieldLabels && typeof parsed.fieldLabels === 'object' && !Array.isArray(parsed.fieldLabels)) {
    for (const [k, v] of Object.entries(parsed.fieldLabels as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) fieldLabels[k] = v.trim()
    }
  }

  const fieldModes: Record<string, string> = {}
  if (parsed.fieldModes && typeof parsed.fieldModes === 'object' && !Array.isArray(parsed.fieldModes)) {
    for (const [k, v] of Object.entries(parsed.fieldModes as Record<string, unknown>)) {
      if (typeof v === 'string' && ALLOWED_VISUAL_MODES.has(v)) {
        if (v !== 'auto') fieldModes[k] = v
      }
    }
  }

  return {
    sourcePath,
    selectedFields,
    fieldLabels,
    fieldModes,
  }
}

export interface ApiRequestConfigAiRequest {
  prompt: string
  savedCredentialKeys: string[]
  connectedInputNames?: string[]
  currentConfig?: {
    method?: string
    url?: string
    queryParams?: Array<{ key: string; value: string; enabled: boolean }>
    headerRows?: Array<{ key: string; value: string; enabled: boolean }>
    bodyType?: string
    formRows?: Array<{ key: string; value: string; enabled: boolean }>
    body?: string
    concurrency?: number
    timeoutSec?: number
    extractPath?: string
  }
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
  }
}

export interface ApiRequestConfigAiResult {
  method?: string
  url?: string
  queryParams?: Array<{ key: string; value: string; enabled: boolean }>
  headerRows?: Array<{ key: string; value: string; enabled: boolean }>
  bodyType?: 'none' | 'json' | 'form' | 'raw'
  formRows?: Array<{ key: string; value: string; enabled: boolean }>
  body?: string
  concurrency?: number
  timeoutSec?: number
  extractPath?: string
}

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
const ALLOWED_BODY_TYPES = new Set(['none', 'json', 'form', 'raw'])

function sanitizeKvList(raw: unknown): Array<{ key: string; value: string; enabled: boolean }> | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r) => ({
      key: String(r.key ?? '').trim(),
      value: String(r.value ?? ''),
      enabled: r.enabled !== false,
    }))
    .filter((r) => r.key || r.value)
}

export async function generateApiRequestConfig(
  req: ApiRequestConfigAiRequest,
): Promise<ApiRequestConfigAiResult> {
  const userPrompt = (req.prompt ?? '').trim()
  if (!userPrompt) {
    throw new Error('请输入 API 请求配置要求（支持自然语言、接口文档或 cURL）')
  }
  const mc = req.modelConfig
  if (!mc?.model) {
    throw new Error('请先在「设置 → 模型」配置文本模型')
  }

  const credList =
    req.savedCredentialKeys?.length > 0
      ? req.savedCredentialKeys.join(', ')
      : '（暂无已存密钥）'

  const inputList =
    req.connectedInputNames && req.connectedInputNames.length > 0
      ? req.connectedInputNames.join(', ')
      : '（暂无连入的上游节点）'

  const currentSummary = req.currentConfig
    ? JSON.stringify(req.currentConfig, null, 2).slice(0, 2000)
    : '{}'

  const systemPrompt = [
    '你是一个 HTTP API 请求配置助手。请根据用户的自然语言描述、接口文档片段或 cURL 命令，生成结构化的 API 请求配置 JSON。',
    '',
    `已连入的上游节点名（在 URL / Params / Headers / Body 中可用 {{节点名}} 或 {{节点名.字段}} 注入数据）：${inputList}`,
    `用户已在系统中保存的密钥名称（可用 {{密钥名}} 引用，切勿编造明文密钥）：${credList}`,
    '',
    '当前节点已有配置（如用户要求局部修改，请保留未提及的原有字段）：',
    currentSummary,
    '',
    `用户要求：\n${userPrompt}`,
    '',
    '请严格只输出一个合法 JSON 对象（不要任何多余说明或 Markdown 包裹），所有字段均可选，格式如下：',
    '{',
    '  "method": "GET | POST | PUT | PATCH | DELETE",',
    '  "url": "https://api.example.com/v1/...",',
    '  "queryParams": [{ "key": "page", "value": "1", "enabled": true }],',
    '  "headerRows": [{ "key": "X-API-Key", "value": "{{MY_KEY}}", "enabled": true }],',
    '  "bodyType": "none | json | form | raw",',
    '  "formRows": [{ "key": "k", "value": "v", "enabled": true }],',
    '  "body": "{\\n  \\"keyword\\": \\"测试\\"\\n}",',
    '  "concurrency": 1,',
    '  "timeoutSec": 30,',
    '  "extractPath": ""',
    '}',
  ].join('\n')

  const syntheticStep: PlanStep = {
    id: 'api-request-config',
    type: 'text-to-text',
    title: 'AI 配置 API 请求',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      length: 2048,
      temperature: 0.2,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
      ...(mc.cliConfig ? { cliConfig: mc.cliConfig } : {}),
    },
  }

  const res = await callAiText(systemPrompt, undefined, syntheticStep, `apiconf-${Date.now()}`)
  if (!res.handled) {
    throw new Error(res.reason || '所选模型缺少 API Key 或无法调用，请检查模型设置')
  }
  const rawText = (res.outputs?.TEXT ?? res.previewText ?? '').trim()
  if (!rawText) {
    throw new Error('模型未返回有效配置')
  }

  const fenceMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenceMatch ? fenceMatch[1].trim() : rawText
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error(`模型返回格式无法解析为 JSON：${rawText.slice(0, 160)}`)
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>
  } catch {
    throw new Error(`模型返回了无效 JSON：${candidate.slice(0, 160)}`)
  }

  const out: ApiRequestConfigAiResult = {}
  if (typeof parsed.method === 'string') {
    const m = parsed.method.trim().toUpperCase()
    if (ALLOWED_METHODS.has(m)) out.method = m
  }
  if (typeof parsed.url === 'string') out.url = parsed.url.trim()
  const qp = sanitizeKvList(parsed.queryParams)
  if (qp !== undefined) out.queryParams = qp
  const hr = sanitizeKvList(parsed.headerRows)
  if (hr !== undefined) out.headerRows = hr
  const fr = sanitizeKvList(parsed.formRows)
  if (fr !== undefined) out.formRows = fr
  if (typeof parsed.bodyType === 'string' && ALLOWED_BODY_TYPES.has(parsed.bodyType)) {
    out.bodyType = parsed.bodyType as ApiRequestConfigAiResult['bodyType']
  }
  if (parsed.body !== undefined && parsed.body !== null) {
    out.body = typeof parsed.body === 'string' ? parsed.body : JSON.stringify(parsed.body, null, 2)
  }
  if (typeof parsed.concurrency === 'number' && Number.isFinite(parsed.concurrency)) {
    out.concurrency = Math.max(1, Math.min(20, Math.round(parsed.concurrency)))
  }
  if (typeof parsed.timeoutSec === 'number' && Number.isFinite(parsed.timeoutSec)) {
    out.timeoutSec = Math.max(1, Math.min(600, Math.round(parsed.timeoutSec)))
  }
  if (typeof parsed.extractPath === 'string') out.extractPath = parsed.extractPath.trim()
  return out
}

export interface ApiNodeAgentRequest {
  prompt: string
  savedCredentialKeys: string[]
  connectedInputNames?: string[]
  currentRequest?: {
    method?: string
    url?: string
    queryParams?: Array<{ key: string; value: string; enabled: boolean }>
    headerRows?: Array<{ key: string; value: string; enabled: boolean }>
    bodyType?: 'none' | 'json' | 'form' | 'raw'
    formRows?: Array<{ key: string; value: string; enabled: boolean }>
    body?: string
    concurrency?: number
    timeoutSec?: number
    extractPath?: string
  }
  currentVisual?: {
    sourcePath?: string
    selectedFields?: string[]
    fieldLabels?: Record<string, string>
    fieldModes?: Record<string, string>
    alignX?: 'left' | 'center' | 'right'
    alignY?: 'top' | 'middle' | 'bottom'
    sorts?: Array<{ field: string; dir: 'asc' | 'desc' }>
  }
  currentResponseText?: string
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
  }
}

export interface ApiNodeAgentResult {
  requestConfig?: ApiRequestConfigAiResult
  visualConfig?: {
    sourcePath?: string
    selectedFields?: string[]
    fieldLabels?: Record<string, string>
    fieldModes?: Record<string, string>
    alignX?: 'left' | 'center' | 'right'
    alignY?: 'top' | 'middle' | 'bottom'
    sorts?: Array<{ field: string; dir: 'asc' | 'desc' }>
  }
  testResponseText?: string
  switchToVisual?: boolean
  summary: string
  steps: number
}

function inspectJsonResponseSummary(rawText: string): {
  isJson: boolean
  sources: Array<{ path: string; count: number; fields: string[]; sample: Record<string, unknown>[] }>
  rawSnippet: string
} {
  const trimmed = rawText.trim()
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) {
    return { isJson: false, sources: [], rawSnippet: trimmed.slice(0, 800) }
  }
  try {
    const root = JSON.parse(trimmed) as unknown
    const sources: Array<{ path: string; count: number; fields: string[]; sample: Record<string, unknown>[] }> = []
    const seen = new Set<string>()

    const collectFields = (items: Record<string, unknown>[]): string[] => {
      const fSeen = new Set<string>()
      const out: string[] = []
      const walk = (obj: Record<string, unknown>, prefix: string, depth: number) => {
        for (const [k, v] of Object.entries(obj)) {
          if (out.length >= 48) return
          const p = prefix ? `${prefix}.${k}` : k
          if (v !== null && typeof v === 'object' && !Array.isArray(v) && depth < 3) {
            walk(v as Record<string, unknown>, p, depth + 1)
          } else if (!fSeen.has(p)) {
            fSeen.add(p)
            out.push(p)
          }
        }
      }
      for (const item of items.slice(0, 5)) walk(item, '', 1)
      return out
    }

    const queue: Array<{ path: string; val: unknown; depth: number }> = [{ path: '', val: root, depth: 0 }]
    while (queue.length > 0) {
      const cur = queue.shift()!
      if (Array.isArray(cur.val)) {
        if (cur.val.length > 0 && !seen.has(cur.path)) {
          seen.add(cur.path)
          const items = cur.val.map((item, idx) =>
            item !== null && typeof item === 'object' && !Array.isArray(item)
              ? (item as Record<string, unknown>)
              : { [`#${idx + 1}`]: item, value: item },
          )
          sources.push({
            path: cur.path,
            count: cur.val.length,
            fields: collectFields(items),
            sample: items.slice(0, 2),
          })
        }
        continue
      }
      if (cur.val !== null && typeof cur.val === 'object' && cur.depth < 4) {
        for (const [k, v] of Object.entries(cur.val as Record<string, unknown>)) {
          if (v !== null && typeof v === 'object') {
            queue.push({ path: cur.path ? `${cur.path}.${k}` : k, val: v, depth: cur.depth + 1 })
          }
        }
      }
    }

    if (sources.length === 0 && root !== null && typeof root === 'object' && !Array.isArray(root)) {
      const rootObj = root as Record<string, unknown>
      const obj =
        rootObj.data && typeof rootObj.data === 'object' && !Array.isArray(rootObj.data)
          ? { path: 'data', item: rootObj.data as Record<string, unknown> }
          : { path: '__root__', item: rootObj }
      sources.push({
        path: obj.path,
        count: 1,
        fields: collectFields([obj.item]),
        sample: [obj.item],
      })
    }

    return { isJson: true, sources, rawSnippet: trimmed.slice(0, 1200) }
  } catch {
    return { isJson: false, sources: [], rawSnippet: trimmed.slice(0, 800) }
  }
}

export async function runApiNodeReactAgent(req: ApiNodeAgentRequest): Promise<ApiNodeAgentResult> {
  const userPrompt = (req.prompt ?? '').trim()
  if (!userPrompt) throw new Error('请输入你的配置要求')
  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先在「设置 → 模型」配置文本模型')

  const workingRequest: ApiRequestConfigAiResult = { ...(req.currentRequest ?? {}) }
  const workingVisual: NonNullable<ApiNodeAgentResult['visualConfig']> = {
    ...(req.currentVisual ?? {}),
  }
  let workingResponseText = req.currentResponseText ?? ''
  let requestMutated = false
  let visualMutated = false
  let testedLive = false
  let finishSummary = ''

  const syntheticStep: PlanStep = {
    id: 'api-node-react',
    type: 'text-to-text',
    title: 'API 节点 AI 助手',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      length: 4096,
      temperature: 0.2,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
      ...(mc.cliConfig ? { cliConfig: mc.cliConfig } : {}),
    },
  }

  if (mc.modelProtocol === 'local-cli') {
    const cli = parseCliConfig(mc.cliConfig ?? '')
    if (!cli) throw new Error('所选本地 CLI 缺少配置')
    const respInfo = inspectJsonResponseSummary(workingResponseText)
    const cliPrompt = [
      '你是 API 请求节点配置助手。请根据用户要求决定修改 API 请求配置、响应表格预览配置，或两者同时修改。',
      `已连入上游节点名（可用 {{节点名}} 引用）：${req.connectedInputNames?.join(', ') || '无'}`,
      `已存密钥名（可用 {{密钥名}} 引用）：${req.savedCredentialKeys?.join(', ') || '无'}`,
      `当前请求配置：${JSON.stringify(workingRequest).slice(0, 1500)}`,
      `当前响应摘要：${JSON.stringify(respInfo).slice(0, 2500)}`,
      `用户要求：${userPrompt}`,
      '严格只输出一个 JSON 对象：{ "requestConfig"?: {...}, "visualConfig"?: { "sourcePath"?: "", "selectedFields"?: [], "fieldLabels"?: {}, "fieldModes"?: {}, "alignX"?: "left"|"center"|"right", "alignY"?: "top"|"middle"|"bottom", "sorts"?: [] }, "summary": "简短中文总结" }',
    ].join('\n\n')
    const res = await runCliPrompt({ cli, prompt: cliPrompt })
    const raw = res.text.trim()
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
    const cand = fence ? fence[1].trim() : raw
    const s = cand.indexOf('{')
    const e = cand.lastIndexOf('}')
    if (s < 0 || e <= s) throw new Error('本地 CLI 未返回有效 JSON 配置')
    const parsed = JSON.parse(cand.slice(s, e + 1)) as {
      requestConfig?: ApiRequestConfigAiResult
      visualConfig?: ApiNodeAgentResult['visualConfig']
      summary?: string
    }
    return {
      ...(parsed.requestConfig ? { requestConfig: parsed.requestConfig } : {}),
      ...(parsed.visualConfig ? { visualConfig: parsed.visualConfig, switchToVisual: true } : {}),
      summary: parsed.summary || 'AI 已完成配置',
      steps: 1,
    }
  }

  const cfg = getApiConfig(syntheticStep)
  if (!cfg) {
    throw new Error('所选模型未配置 API Key，请检查「设置 → 模型」')
  }

  const model = buildLanguageModel(
    cfg,
    mc.model,
    mc.modelProvider || 'custom',
    `api-agent-${Date.now()}`,
    'api-node-react',
  )

  const kvRowSchema = z.object({
    key: z.string(),
    value: z.string(),
    enabled: z.boolean().optional().default(true),
  })

  const tools = {
    get_node_state: tool({
      description:
        '查看当前 API 请求节点的完整状态：现有请求配置、已连入上游节点名、已保存密钥名、当前响应内容摘要及 JSON 可用字段。',
      inputSchema: z.object({}),
      execute: async () => {
        const respInfo = inspectJsonResponseSummary(workingResponseText)
        return {
          connectedInputNames: req.connectedInputNames ?? [],
          savedCredentialKeys: req.savedCredentialKeys ?? [],
          currentRequest: workingRequest,
          currentVisual: workingVisual,
          hasResponse: Boolean(workingResponseText.trim()),
          responseSummary: {
            isJson: respInfo.isJson,
            sources: respInfo.sources.map((s) => ({
              path: s.path,
              count: s.count,
              fields: s.fields,
              sample: JSON.stringify(s.sample).slice(0, 2200),
            })),
            ...(respInfo.isJson ? {} : { rawSnippet: respInfo.rawSnippet }),
          },
        }
      },
    }),

    update_api_request: tool({
      description:
        '更新 API 请求配置（支持局部更新，只传需要修改的字段）。在 URL / Params / Headers / Body 中可用 {{节点名}} 引用上游数据、用 {{密钥名}} 引用已存密钥。',
      inputSchema: z.object({
        method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
        url: z.string().optional(),
        queryParams: z.array(kvRowSchema).optional(),
        headerRows: z.array(kvRowSchema).optional(),
        bodyType: z.enum(['none', 'json', 'form', 'raw']).optional(),
        formRows: z.array(kvRowSchema).optional(),
        body: z.string().optional(),
        concurrency: z.number().int().min(1).max(20).optional(),
        timeoutSec: z.number().int().min(1).max(600).optional(),
        extractPath: z.string().optional(),
      }),
      execute: async (patch) => {
        if (patch.method !== undefined) workingRequest.method = patch.method
        if (patch.url !== undefined) workingRequest.url = patch.url.trim()
        if (patch.queryParams !== undefined) workingRequest.queryParams = patch.queryParams
        if (patch.headerRows !== undefined) workingRequest.headerRows = patch.headerRows
        if (patch.bodyType !== undefined) workingRequest.bodyType = patch.bodyType
        if (patch.formRows !== undefined) workingRequest.formRows = patch.formRows
        if (patch.body !== undefined) workingRequest.body = patch.body
        if (patch.concurrency !== undefined) workingRequest.concurrency = patch.concurrency
        if (patch.timeoutSec !== undefined) workingRequest.timeoutSec = patch.timeoutSec
        if (patch.extractPath !== undefined) workingRequest.extractPath = patch.extractPath.trim()
        requestMutated = true
        return { ok: true, updatedRequest: workingRequest }
      },
    }),

    test_api_request: tool({
      description:
        '使用当前的 API 请求配置发起一次真实测试请求，并返回响应摘要及解析后的 JSON 字段列表，便于继续配置响应表格预览。',
      inputSchema: z.object({}),
      execute: async () => {
        const testStep: PlanStep = {
          id: 'api-node-test',
          type: 'api-request',
          title: 'AI 测试请求',
          executor: 'auto',
          inputs: {},
          params: {
            method: workingRequest.method || 'GET',
            url: workingRequest.url || '',
            queryParams: JSON.stringify(workingRequest.queryParams ?? []),
            headerRows: JSON.stringify(workingRequest.headerRows ?? []),
            bodyType: workingRequest.bodyType ?? 'none',
            formRows: JSON.stringify(workingRequest.formRows ?? []),
            body: workingRequest.body ?? '',
            concurrency: 1,
            batchMode: 'single',
            timeoutSec: Math.min(30, workingRequest.timeoutSec ?? 20),
            extractPath: workingRequest.extractPath ?? '',
          },
        }
        try {
          const execRes = await runAutoExecutor(testStep, {}, `api-test-${Date.now()}`)
          const txt = execRes.previewText ?? execRes.outputs?.JSON ?? execRes.outputs?.TEXT ?? ''
          workingResponseText = txt
          testedLive = true
          const respInfo = inspectJsonResponseSummary(txt)
          return {
            ok: true,
            isJson: respInfo.isJson,
            sources: respInfo.sources.map((s) => ({
              path: s.path,
              count: s.count,
              fields: s.fields,
              sample: JSON.stringify(s.sample).slice(0, 2200),
            })),
            ...(respInfo.isJson ? {} : { rawSnippet: respInfo.rawSnippet }),
          }
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }
        }
      },
    }),

    update_visual_preview: tool({
      description:
        '配置 JSON 响应的表格可视化预览：选择数据源路径、展示列顺序、自定义中文/别名表头、每列渲染类型、对齐方式及默认排序。',
      inputSchema: z.object({
        sourcePath: z.string().optional().describe('数据源数组路径，如 data、data.items 或空字符串表示根数组'),
        selectedFields: z.array(z.string()).optional().describe('要展示的字段路径数组（按列顺序排列）'),
        fieldLabels: z.record(z.string(), z.string()).optional().describe('字段路径 -> 自定义列标题映射'),
        fieldModes: z
          .record(z.string(), z.enum(['auto', 'image', 'markdown', 'text', 'link', 'video', 'audio', 'tags']))
          .optional()
          .describe('字段路径 -> 渲染类型映射'),
        alignX: z.enum(['left', 'center', 'right']).optional(),
        alignY: z.enum(['top', 'middle', 'bottom']).optional(),
        sorts: z
          .array(z.object({ field: z.string(), dir: z.enum(['asc', 'desc']) }))
          .optional(),
      }),
      execute: async (patch) => {
        if (patch.sourcePath !== undefined) workingVisual.sourcePath = patch.sourcePath
        if (patch.selectedFields !== undefined) workingVisual.selectedFields = patch.selectedFields
        if (patch.fieldLabels !== undefined) {
          workingVisual.fieldLabels = { ...(workingVisual.fieldLabels ?? {}), ...patch.fieldLabels }
        }
        if (patch.fieldModes !== undefined) {
          const nextModes: Record<string, string> = { ...(workingVisual.fieldModes ?? {}) }
          for (const [k, v] of Object.entries(patch.fieldModes)) {
            if (v === 'auto') delete nextModes[k]
            else nextModes[k] = v
          }
          workingVisual.fieldModes = nextModes
        }
        if (patch.alignX !== undefined) workingVisual.alignX = patch.alignX
        if (patch.alignY !== undefined) workingVisual.alignY = patch.alignY
        if (patch.sorts !== undefined) workingVisual.sorts = patch.sorts
        visualMutated = true
        return { ok: true, updatedVisual: workingVisual }
      },
    }),

    finish: tool({
      description: '完成所有配置后调用此工具结束，并给出简洁的中文操作总结。',
      inputSchema: z.object({
        summary: z.string().describe('一句简短的中文总结，说明已完成哪些配置'),
      }),
      execute: async ({ summary }) => {
        finishSummary = summary
        return { done: true, summary }
      },
    }),
  }

  const systemPrompt = `你是 CreateFlow「API 请求」节点的智能配置 Agent，通过 ReAct 工具循环帮用户完成 API 请求配置、接口测试与 JSON 响应表格预览配置。

工作流程（ReAct）：
1. 先调用 get_node_state 了解当前节点配置、已连入上游节点名（可用 {{节点名}} 或 {{节点名.字段}} 注入）、已存密钥名（可用 {{密钥名}} 引用，切勿编造明文密钥）以及是否已有响应数据。
2. 根据用户意图灵活组合工具：
   - 若用户要求编写/修改请求（自然语言、接口文档、cURL、改并发/超时/请求头/请求体等），调用 update_api_request。
   - 若用户同时要求配置响应预览但目前还没有响应数据（或刚改完请求想看真实结果），可调用 test_api_request 发起一次真实请求获取响应结构，再调用 update_visual_preview。
   - 若用户要求配置/优化响应表格预览（挑字段、改中文列名、图片/Markdown/链接/视频/标签渲染、对齐、排序等），调用 update_visual_preview。
3. 全部完成后调用 finish 结束，用一句简洁中文总结所做的改动。`

  const result = await piRunAgent({
    bundle: model,
    system: systemPrompt,
    prompt: userPrompt,
    tools,
    temperature: 0.2,
    maxTokens: 4096,
    maxSteps: 12,
    stopOnToolNames: ['finish'],
  })

  return {
    ...(requestMutated ? { requestConfig: workingRequest } : {}),
    ...(visualMutated ? { visualConfig: workingVisual, switchToVisual: true } : {}),
    ...(testedLive ? { testResponseText: workingResponseText } : {}),
    summary: finishSummary || result.text.trim().slice(0, 120) || 'AI 已完成配置',
    steps: result.steps,
  }
}

export interface ChatAgentTurnRequest {
  nodeId: string
  nodeTitle?: string
  sessionId?: string
  sessionTitle?: string
  resetSessionHistory?: boolean
  message: string
  history?: ChatTurnMessage[]
  summary?: string
  maxSteps?: number
  requireJsonOutput?: boolean
  boundTools?: AgentToolRecord[]
  attachments?: ChatAttachmentInput[]
  upstreamInputs?: Array<{ label: string; portType: string; value: string }>
  upstreamInjectedInHistory?: boolean
  storyboard?: {
    items: StoryboardShotRecord[]
    script?: string
    prompt?: string
  }
  canvasStoryboard?: {
    items: CanvasStoryboardShotRecord[]
    width: number
    height: number
    fps: number
    background?: string
    script?: string
    prompt?: string
  }
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
    acpConfig?: string
  }
}

export interface ChatAgentTurnResult {
  reply: string
  stepsLog: string[]
  widgetPatches: Array<{ nodeId: string; key: string; value: string }>
  questionCard?: AgentQuestionCard
  compactedState?: {
    summary: string
    keptCount: number
  }
}

function isContextOverflowError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  return /context[_ ]?length|maximum context|too many tokens|token limit|prompt is too long|max_tokens/i.test(
    msg,
  )
}

function buildAcpContextBlock(req: ChatAgentTurnRequest): string {
  const sections: string[] = []
  const tools = Array.isArray(req.boundTools) ? req.boundTools : []

  // 1. 注入已连入的「记忆」节点内容
  const memoryBlocks: string[] = []
  for (const t of tools) {
    if (t.toolKind !== 'memory') continue
    let items: Array<{ content?: string; title?: string; locked?: boolean }> = []
    if (typeof t.items === 'string' && t.items.trim()) {
      try {
        const parsed = JSON.parse(t.items) as unknown
        if (Array.isArray(parsed)) items = parsed as typeof items
      } catch {
        /* ignore */
      }
    }
    if (items.length === 0) continue
    const lines = items
      .map((item, i) => {
        const text = String(item.content ?? item.title ?? '').trim()
        if (!text) return ''
        return `  #${i + 1}${item.locked ? ' [已锁定]' : ''}：${text}`
      })
      .filter(Boolean)
    if (lines.length > 0) {
      memoryBlocks.push(`【记忆 · ${t.name || '记忆'}】\n${lines.join('\n')}`)
    }
  }
  if (memoryBlocks.length > 0) {
    sections.push(
      '以下为用户在工作流中连入的持久化「记忆」，你在回复与决策时必须严格遵守其中的约束与偏好，不要重复向用户询问记忆中已经明确的信息：\n' +
        memoryBlocks.join('\n\n'),
    )
  }

  // 2. 注入已连入的「SKILL 引用」指南
  for (const t of tools) {
    if (t.toolKind !== 'skill-ref' || !Array.isArray(t.skillIds) || t.skillIds.length === 0) continue
    for (const sid of t.skillIds) {
      try {
        const detail = getSkillDetail(String(sid), t.skillsDir?.trim() || undefined)
        if (detail.skillMd.trim()) {
          sections.push(`【SKILL 规范 · ${detail.meta.name}】\n${detail.skillMd.trim().slice(0, 8000)}`)
        }
      } catch {
        /* ignore missing skill */
      }
    }
  }

  // 3. 注入已连入的「文本树」内容
  for (const t of tools) {
    if (t.toolKind !== 'text-tree' || typeof t.treeJson !== 'string' || !t.treeJson.trim()) continue
    try {
      const parsed = JSON.parse(t.treeJson) as Array<{
        title?: string
        content?: string
        locked?: boolean
        children?: unknown[]
      }>
      if (Array.isArray(parsed) && parsed.length > 0) {
        const lines: string[] = []
        const walk = (arr: typeof parsed, depth: number) => {
          for (const node of arr) {
            const pad = '  '.repeat(depth)
            const lock = node.locked ? ' [已锁定]' : ''
            const body = String(node.content ?? '').trim()
            lines.push(`${pad}- ${node.title || '未命名'}${lock}${body ? `：${body.slice(0, 200)}` : ''}`)
            if (Array.isArray(node.children) && node.children.length > 0) {
              walk(node.children as typeof parsed, depth + 1)
            }
          }
        }
        walk(parsed, 0)
        sections.push(`【文本树 · ${t.name || '文本树'}】\n${lines.join('\n')}`)
      }
    } catch {
      /* ignore */
    }
  }

  // 4. 注入分镜上下文
  if (req.storyboard) {
    const sbParts: string[] = []
    if (req.storyboard.prompt?.trim()) sbParts.push(`分镜提示词：${req.storyboard.prompt.trim()}`)
    if (req.storyboard.script?.trim()) sbParts.push(`原始文案：${req.storyboard.script.trim()}`)
    if (Array.isArray(req.storyboard.items) && req.storyboard.items.length > 0) {
      const shotSummary = req.storyboard.items
        .map((s, i) => `  ${i + 1}. ${s.name || '未命名'}：${(s.desc || '').slice(0, 120)}`)
        .join('\n')
      sbParts.push(`当前分镜列表（共 ${req.storyboard.items.length} 条）：\n${shotSummary}`)
    }
    if (sbParts.length > 0) sections.push(`【分镜上下文】\n${sbParts.join('\n')}`)
  }

  // 5. 注入文本附件
  const textAtts = (req.attachments ?? []).filter((a) => a.kind !== 'image' && a.textContent)
  for (const att of textAtts) {
    sections.push(`【附件 · ${att.name}】\n${String(att.textContent).slice(0, 12_000)}`)
  }

  return sections.join('\n\n')
}

/** 从回复文本中自动提取交互式选项提问卡片（支持 ```agent-options JSON 块或标准 Markdown 选项列表） */
export function extractQuestionCardFromReply(reply: string): {
  cleanReply: string
  questionCard?: AgentQuestionCard
} {
  const raw = (reply ?? '').trim()
  if (!raw) return { cleanReply: raw }

  // 1. 优先识别显式 ```agent-options JSON 代码块
  const fenceMatch = /```agent-options\s*\r?\n([\s\S]*?)\r?\n```/i.exec(raw)
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1]) as Partial<AgentQuestionCard>
      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
        const cleanReply = raw.replace(fenceMatch[0], '').trim() || '请选择你的偏好：'
        return {
          cleanReply,
          questionCard: {
            ...(parsed.title ? { title: String(parsed.title) } : {}),
            questions: parsed.questions.map((q, qi) => ({
              id: q.id || `q-${qi + 1}`,
              question: String(q.question || '').trim(),
              multiSelect: q.multiSelect === true,
              allowCustom: q.allowCustom !== false,
              options: Array.isArray(q.options)
                ? q.options.map((o) => ({
                    label: String(o.label || '').trim(),
                    ...(o.description ? { description: String(o.description).trim() } : {}),
                    ...(o.recommended ? { recommended: true } : {}),
                  }))
                : [],
            })),
          },
        }
      }
    } catch {
      /* fall through to markdown parser */
    }
  }

  // 2. 自动识别 Markdown 提问 + 选项列表（如 Antigravity ACP 输出的 "- [1] (Recommended) ..."）
  const lines = raw.split(/\r?\n/)
  const optionLineRe =
    /^\s*(?:[-*+]\s+)?(?:\[\d+\]|\d+[.)、]|[A-Da-d][.)、])\s+(.+)$/

  const questions: AgentQuestionCard['questions'] = []
  const consumedIndices = new Set<number>()

  let i = 0
  while (i < lines.length) {
    const trimmed = lines[i].trim()
    const cleanQ = trimmed
      .replace(/^#{1,6}\s+/, '')
      .replace(/^\d+[.)、]\s+/, '')
      .replace(/^\*\*(.+)\*\*$/, '$1')
      .trim()

    // 匹配问题行：以 ? / ？ 结尾，或包含「请选择」「你希望」且紧跟选项行
    const looksLikeQuestion =
      cleanQ.length >= 3 &&
      cleanQ.length <= 160 &&
      !optionLineRe.test(lines[i]) &&
      (/[?？]$/.test(cleanQ) || /(请选择|你希望|想选哪|倾向哪|目标受众|产出哪些)/.test(cleanQ))

    if (looksLikeQuestion) {
      let j = i + 1
      while (j < lines.length && lines[j].trim() === '') j++
      const opts: Array<{ label: string; description?: string; recommended?: boolean }> = []
      const optIndices: number[] = []
      while (j < lines.length) {
        const line = lines[j]
        if (line.trim() === '') {
          // 允许选项间有一个空行，如果下一行仍是选项则继续
          if (j + 1 < lines.length && optionLineRe.test(lines[j + 1])) {
            j++
            continue
          }
          break
        }
        const m = optionLineRe.exec(line)
        if (!m) break
        let body = m[1].trim()
        let recommended = false
        if (/^(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])\s*/i.test(body)) {
          recommended = true
          body = body.replace(/^(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])\s*/i, '').trim()
        } else if (/\s*(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])$/i.test(body)) {
          recommended = true
          body = body.replace(/\s*(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])$/i, '').trim()
        }
        body = body.replace(/^\*\*(.+?)\*\*(.*)$/, '$1$2').trim()

        let label = body
        let description: string | undefined
        const parenMatch = /^(.+?)[（(]([^）)]{4,})[）)]$/.exec(body)
        const colonMatch = /^([^：:]{2,32})[：:]\s*(.{4,})$/.exec(body)
        if (parenMatch) {
          label = parenMatch[1].trim()
          description = parenMatch[2].trim()
        } else if (colonMatch) {
          label = colonMatch[1].trim()
          description = colonMatch[2].trim()
        }
        if (label) {
          opts.push({
            label,
            ...(description ? { description } : {}),
            ...(recommended ? { recommended: true } : {}),
          })
          optIndices.push(j)
        }
        j++
      }

      if (opts.length >= 2) {
        const multiSelect = /(哪些|多选|可多选|select all|multiple)/i.test(cleanQ)
        questions.push({
          id: `q-${questions.length + 1}`,
          question: cleanQ,
          multiSelect,
          allowCustom: true,
          options: opts,
        })
        consumedIndices.add(i)
        for (const idx of optIndices) consumedIndices.add(idx)
        i = j
        continue
      }
    }
    i++
  }

  if (questions.length === 0) {
    return { cleanReply: raw }
  }

  const remainingLines = lines.filter((_, idx) => !consumedIndices.has(idx))
  const cleanReply = remainingLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return {
    cleanReply: cleanReply || '请从下方选项中选择你的偏好：',
    questionCard: { questions },
  }
}


export async function runChatAgentTurn(
  req: ChatAgentTurnRequest,
  callbacks: {
    onProgress?: (logText: string) => void
    onWidgetSync?: (patches: Array<{ nodeId: string; key: string; value: string }>) => void
    abortSignal?: AbortSignal
  } = {},
): Promise<ChatAgentTurnResult> {
  const userMessage = (req.message ?? '').trim()
  if (!userMessage) throw new Error('请输入对话内容')
  const boundTools = Array.isArray(req.boundTools) ? req.boundTools : []
  const hasPriorAssistant =
    Array.isArray(req.history) && req.history.some((m) => m.role === 'assistant' && m.content.trim())
  const rawUpstream = Array.isArray(req.upstreamInputs) ? req.upstreamInputs : []
  const upstreamMm =
    rawUpstream.length > 0
      ? buildMultimodalPayload(rawUpstream, boundTools, req.upstreamInjectedInHistory ? '' : userMessage)
      : { prompt: userMessage, userImages: [], userVideos: [] }
  // 上游输入已在会话消息列表开头注入时，本轮不再重复拼接上游文本，也不在后续轮次重复发送图片
  const effectiveUserPrompt = req.upstreamInjectedInHistory ? userMessage : upstreamMm.prompt || userMessage
  const effectiveUserImages = req.upstreamInjectedInHistory && hasPriorAssistant ? [] : upstreamMm.userImages
  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先选择执行模型')
  if (mc.modelProtocol === 'local-cli') {
    throw new Error('智能体 ReAct 对话需要支持工具调用的在线 API 模型或 ACP Agent，请在模型下拉框中选择')
  }
  if (mc.modelProtocol === 'acp') {
    const acp = parseAcpConfig(mc.acpConfig ?? '')
    if (!acp) throw new Error('所选 ACP Agent 缺少配置')
    const maxStepsAcp =
      typeof req.maxSteps === 'number' && Number.isFinite(req.maxSteps) && req.maxSteps >= 2
        ? Math.min(500, Math.round(req.maxSteps))
        : 200
    const acpStep: PlanStep = {
      id: req.nodeId || 'chat-agent',
      type: 'chat-agent',
      title: req.nodeTitle || '智能体',
      executor: 'auto',
      inputs: {},
      params: {
        model: mc.model,
        modelProvider: mc.modelProvider || 'acp',
        modelProtocol: 'acp',
      },
    }
    const acpRunId = `acp-chat-${Date.now().toString(36)}`
    const runner = new ChatAgentRunner(
      {
        runId: acpRunId,
        step: acpStep,
        resolvedInputs: {},
        model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
        userPrompt: effectiveUserPrompt,
        ...(effectiveUserImages.length > 0 ? { userImages: effectiveUserImages } : {}),
        ...(upstreamMm.userVideos.length > 0 ? { userVideos: upstreamMm.userVideos } : {}),
        boundTools,
        maxSteps: maxStepsAcp,
        abortSignal: callbacks.abortSignal,
        runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
        onStreamText: callbacks.onProgress,
        onStepOutputs: (outputs) => {
          const raw = outputs.__SYNC_WIDGETS__
          if (raw && callbacks.onWidgetSync) {
            try {
              const patches = JSON.parse(raw) as Array<{
                nodeId: string
                key: string
                value: string
              }>
              if (Array.isArray(patches)) callbacks.onWidgetSync(patches)
            } catch {
              /* ignore */
            }
          }
        },
      },
      {
        history: Array.isArray(req.history) ? req.history : [],
        summary: req.summary,
        attachments: Array.isArray(req.attachments) ? req.attachments : undefined,
        storyboard: req.storyboard,
        canvasStoryboard: req.canvasStoryboard,
      },
    )

    const { reply: rawReply } = await runner.executeWithAcp(
      (prompt) =>
        runAcpPrompt({
          acp,
          prompt,
          onStreamText: (txt) => callbacks.onProgress?.(`ACP 响应中（已接收 ${txt.length} 字）…`),
        }),
      callbacks.abortSignal,
    )
    const toolQuestionCard = runner.getQuestionCard()
    if (toolQuestionCard) {
      return {
        reply: rawReply,
        stepsLog: runner.getStepLog(),
        widgetPatches: runner.getWidgetPatches(),
        questionCard: toolQuestionCard,
      }
    }
    const { cleanReply, questionCard } = extractQuestionCardFromReply(rawReply)
    return {
      reply: cleanReply,
      stepsLog: runner.getStepLog(),
      widgetPatches: runner.getWidgetPatches(),
      ...(questionCard ? { questionCard } : {}),
    }
  }

  const maxSteps =
    typeof req.maxSteps === 'number' && Number.isFinite(req.maxSteps) && req.maxSteps >= 2
      ? Math.min(500, Math.round(req.maxSteps))
      : 200

  const syntheticStep: PlanStep = {
    id: req.nodeId || 'chat-agent',
    type: 'chat-agent',
    title: req.nodeTitle || '智能体',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      maxSteps,
      ...(req.requireJsonOutput ? { __requireJsonOutput: true } : {}),
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
    },
  }

  const cfg = getApiConfig(syntheticStep)
  if (!cfg) {
    throw new Error('所选模型未配置 API Key，请先在「设置 → 密钥」中配置')
  }

  const runId = `chat-${Date.now().toString(36)}`
  const model = buildLanguageModel(
    cfg,
    mc.model,
    mc.modelProvider || 'custom',
    runId,
    syntheticStep.id,
  )

  const sessionId = req.sessionId?.trim() || ''
  let effectiveHistory: ChatTurnMessage[] = Array.isArray(req.history) ? req.history : []
  let effectiveSummary: string | undefined = req.summary
  let effectiveResetHistory = Boolean(req.resetSessionHistory)
  let compactedState: { summary: string; keptCount: number } | undefined

  // 使用 Pi 官方默认压缩判定：contextTokens > contextWindow - reserveTokens (16384)
  const piSessionMsgs = sessionId && !effectiveResetHistory ? getOrCreatePiAgent(sessionId).state.messages : []
  const contextTokens =
    piSessionMsgs.length > 0
      ? estimatePiContextTokens(piSessionMsgs)
      : Math.ceil(effectiveHistory.reduce((acc, m) => acc + (m.content?.length ?? 0), 0) / 4)
  const sourceTurns =
    piSessionMsgs.length > 0 ? piMessagesToPlainTurns(piSessionMsgs) : effectiveHistory
  if (shouldCompactPiContext(contextTokens, model.model.contextWindow, PI_DEFAULT_COMPACTION_SETTINGS)) {
    callbacks.onProgress?.('[上下文] 历史对话较长，正在自动压缩较早记录…')
    try {
      const comp = await compactChatHistory({
        model,
        previousSummary: effectiveSummary,
        messages: sourceTurns,
      })
      effectiveSummary = comp.summary
      effectiveHistory = comp.keptMessages
      effectiveResetHistory = true
      compactedState = { summary: comp.summary, keptCount: comp.keptMessages.length }
      if (sessionId) {
        const keptPi = await toPiMessages({ messages: comp.keptMessages }, model)
        replacePiSessionMessages(sessionId, keptPi, {
          nodeId: req.nodeId,
          title: req.sessionTitle,
          summary: comp.summary,
        })
      }
    } catch {
      // 压缩失败时保留最近 4 条继续执行
      effectiveHistory = effectiveHistory.slice(-4)
      effectiveResetHistory = true
    }
  }

  const runOnce = async (hist: ChatTurnMessage[], sum?: string, resetHist = effectiveResetHistory) => {
    const runner = new ChatAgentRunner(
      {
        step: syntheticStep,
        resolvedInputs: {},
        runId,
        model,
        maxSteps,
        userPrompt: effectiveUserPrompt,
        ...(effectiveUserImages.length > 0 ? { userImages: effectiveUserImages } : {}),
        ...(upstreamMm.userVideos.length > 0 ? { userVideos: upstreamMm.userVideos } : {}),
        boundTools,
        runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
        onStreamText: callbacks.onProgress,
        abortSignal: callbacks.abortSignal,
        onStepOutputs: (outputs) => {
          if (outputs.__SYNC_WIDGETS__ && callbacks.onWidgetSync) {
            try {
              const patches = JSON.parse(outputs.__SYNC_WIDGETS__) as Array<{
                nodeId: string
                key: string
                value: string
              }>
              if (Array.isArray(patches)) callbacks.onWidgetSync(patches)
            } catch {
              /* ignore */
            }
          }
        },
      },
      {
        sessionId: sessionId || undefined,
        sessionTitle: req.sessionTitle,
        resetSessionHistory: resetHist,
        history: hist,
        summary: sum,
        attachments: Array.isArray(req.attachments) ? req.attachments : undefined,
        storyboard: req.storyboard,
        canvasStoryboard: req.canvasStoryboard,
      },
    )
    const res = await runner.execute()
    const rawReply = res.outputs?.TEXT ?? res.outputs?.OUT ?? ''
    const toolQuestionCard = runner.getQuestionCard()
    if (toolQuestionCard) {
      return {
        reply: rawReply,
        stepsLog: runner.getStepLog(),
        widgetPatches: runner.getWidgetPatches(),
        questionCard: toolQuestionCard,
        ...(compactedState ? { compactedState } : {}),
      }
    }
    const { cleanReply, questionCard } = extractQuestionCardFromReply(rawReply)
    return {
      reply: cleanReply,
      stepsLog: runner.getStepLog(),
      widgetPatches: runner.getWidgetPatches(),
      ...(questionCard ? { questionCard } : {}),
      ...(compactedState ? { compactedState } : {}),
    }
  }

  try {
    return await runOnce(effectiveHistory, effectiveSummary)
  } catch (err) {
    // 第三层兜底：若仍触发上下文超限错误，自动强制压缩历史后重试一次
    if (!callbacks.abortSignal?.aborted && isContextOverflowError(err) && effectiveHistory.length > 0) {
      callbacks.onProgress?.('[上下文] 检测到上下文超限，正在自动压缩历史并重试…')
      try {
        const comp = await compactChatHistory({
          model,
          previousSummary: effectiveSummary,
          messages: effectiveHistory,
        })
        effectiveSummary = comp.summary
        effectiveHistory = comp.keptMessages.slice(-2)
        compactedState = { summary: comp.summary, keptCount: effectiveHistory.length }
      } catch {
        effectiveHistory = effectiveHistory.slice(-2)
      }
      return await runOnce(effectiveHistory, effectiveSummary, true)
    }
    throw err
  }
}

export async function previewAgentSystemPrompt(req: {
  targetKind?: string
  nodeId?: string
  nodeTitle?: string
  boundTools?: AgentToolRecord[]
  requireJsonOutput?: boolean
}): Promise<{ systemPrompt: string }> {
  const kind = (req.targetKind ?? 'chat-agent').trim() || 'chat-agent'
  const syntheticStep: PlanStep = {
    id: req.nodeId || kind,
    type: kind,
    title: req.nodeTitle || (kind === 'chat-agent' ? '智能体' : 'ReAct'),
    executor: 'auto',
    inputs: {},
    params: {
      ...(req.requireJsonOutput ? { __requireJsonOutput: true } : {}),
    },
  }
  const tools = (Array.isArray(req.boundTools) ? req.boundTools : []).filter(
    (t) => t.toolKind !== 'system-prompt',
  )
  const baseCtx = {
    step: syntheticStep,
    resolvedInputs: {},
    runId: `sys-preview-${Date.now().toString(36)}`,
    model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
    maxSteps: 20,
    userPrompt: '',
    boundTools: tools,
    runSubStep: async () => ({ handled: false }),
  }

  const runner =
    kind === 'chat-agent'
      ? new ChatAgentRunner(baseCtx, { history: [] })
      : new ReactAgentRunner(baseCtx)
  const systemPrompt = await runner.previewDefaultSystemPrompt()
  return { systemPrompt }
}

export interface CompactChatRequest {
  sessionId?: string
  previousSummary?: string
  messages: ChatTurnMessage[]
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
  }
}

export async function runCompactChatHistory(req: CompactChatRequest) {
  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先选择执行模型')
  const syntheticStep: PlanStep = {
    id: 'chat-compact',
    type: 'text-to-text',
    title: '压缩对话记录',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
    },
  }
  const cfg = getApiConfig(syntheticStep)
  if (!cfg) throw new Error('所选模型未配置 API Key，请先在「设置 → 密钥」中配置')
  const model = buildLanguageModel(
    cfg,
    mc.model,
    mc.modelProvider || 'custom',
    `compact-${Date.now().toString(36)}`,
    'chat-compact',
  )
  const sid = req.sessionId?.trim() || ''
  const piMsgs = sid ? getOrCreatePiAgent(sid).state.messages : []
  const turnsToCompact =
    piMsgs.length > 0
      ? piMessagesToPlainTurns(piMsgs)
      : Array.isArray(req.messages)
        ? req.messages
        : []
  const result = await compactChatHistory({
    model,
    previousSummary: req.previousSummary,
    messages: turnsToCompact,
  })
  if (sid) {
    const keptPi = await toPiMessages({ messages: result.keptMessages }, model)
    replacePiSessionMessages(sid, keptPi, { summary: result.summary })
  }
  return result
}

export interface TranslateSkillRequest {
  skillId: string
  dir?: string
  modelConfig?: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
    acpConfig?: string
  }
}

const SKILL_TRANSLATE_SYSTEM_PROMPT = `你是专业的技术文档翻译，精通英文到简体中文的翻译。
你的任务是把一个 skill（AI 技能）的元信息和正文翻译成简体中文。

规则：
- name_cn：翻译为简洁、准确的中文短语，保留原语义
- description_cn：翻译为通顺的中文描述
- content_cn：整篇正文（不含顶部的 --- frontmatter --- 块）翻译为中文，保留所有 Markdown 结构、标题层级、代码块、列表、表格、链接等；代码块内的代码保持原样，仅可翻译注释
- 如果内容本身已经是简体中文，将 already_chinese 设为 true，其余标签留空

请严格按以下 XML 标签格式输出，不要添加任何多余解释：
<already_chinese>false</already_chinese>
<name_cn>中文名称</name_cn>
<description_cn>中文简介</description_cn>
<content_cn>
翻译后的完整 Markdown 正文
</content_cn>`

function extractXmlTag(text: string, tag: string): string | null {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const m = text.match(re)
  if (!m) return null
  const val = m[1].trim()
  return val ? val : null
}

export async function runTranslateSkill(req: TranslateSkillRequest): Promise<{
  translation: SkillTranslation | null
  alreadyChinese: boolean
}> {
  const skillId = (req.skillId ?? '').trim()
  if (!skillId) throw new Error('缺少 Skill ID')

  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先选择翻译使用的文本模型')

  const detail = getSkillDetail(skillId, req.dir)
  const rawMd = detail.skillMd.trim()
  if (!rawMd) throw new Error('SKILL.md 内容为空，无法翻译')

  const syntheticStep: PlanStep = {
    id: 'skill-translate',
    type: 'text-to-text',
    title: `翻译 Skill: ${detail.meta.name}`,
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
    },
  }

  let rawOutput = ''
  if (mc.modelProtocol === 'local-cli' && mc.cliConfig) {
    const cliCfg = JSON.parse(mc.cliConfig) as CliConfig
    const out = await runCliPrompt({
      cli: cliCfg,
      model: mc.model,
      prompt: `${SKILL_TRANSLATE_SYSTEM_PROMPT}\n\n---\n\n${rawMd}`,
    })
    rawOutput = out.text
  } else if (mc.modelProtocol === 'acp' && mc.acpConfig) {
    const acpCfg = JSON.parse(mc.acpConfig) as AcpConfig
    const out = await runAcpPrompt({
      acp: acpCfg,
      model: mc.model,
      prompt: `${SKILL_TRANSLATE_SYSTEM_PROMPT}\n\n---\n\n${rawMd}`,
    })
    rawOutput = out.text
  } else {
    const cfg = getApiConfig(syntheticStep)
    if (!cfg) throw new Error(`所选模型（${mc.model}）未配置 API Key，请切换已配置密钥的模型或到「设置 → 密钥」中配置`)
    const model = buildLanguageModel(
      cfg,
      mc.model,
      mc.modelProvider || 'custom',
      `skill-translate-${Date.now().toString(36)}`,
      'skill-translate',
    )
    const { text } = await piCompleteText({
      bundle: model,
      system: SKILL_TRANSLATE_SYSTEM_PROMPT,
      prompt: rawMd,
      temperature: 0.2,
    })
    rawOutput = text
  }

  const trimmedOut = rawOutput.trim()
  if (!trimmedOut) throw new Error('模型返回为空，请重试')

  // 1. 优先解析 XML 标签（彻底规避长 Markdown 内含代码块/引号导致 JSON 解析失败）
  const alreadyFlag = extractXmlTag(trimmedOut, 'already_chinese')
  if (alreadyFlag && alreadyFlag.toLowerCase() === 'true') {
    return { translation: null, alreadyChinese: true }
  }

  let translation: SkillTranslation = {
    name_cn: extractXmlTag(trimmedOut, 'name_cn'),
    description_cn: extractXmlTag(trimmedOut, 'description_cn'),
    content_cn: extractXmlTag(trimmedOut, 'content_cn'),
  }

  // 2. 兼容模型返回 JSON 的情况
  if (!translation.name_cn && !translation.description_cn && !translation.content_cn) {
    const parsed = extractStrictJson(trimmedOut) as Record<string, unknown> | null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const pickStr = (v: unknown): string | null =>
        typeof v === 'string' && v.trim() ? v.trim() : null
      translation = {
        name_cn: pickStr(parsed.name_cn ?? parsed.name),
        description_cn: pickStr(parsed.description_cn ?? parsed.description),
        content_cn: pickStr(parsed.content_cn ?? parsed.content),
      }
    } else if (!trimmedOut.includes('<already_chinese>')) {
      // 3. 兜底：模型直接输出了译文 Markdown 正文
      translation = { name_cn: null, description_cn: null, content_cn: trimmedOut }
    }
  }

  const isEmpty = !translation.name_cn && !translation.description_cn && !translation.content_cn
  if (isEmpty) {
    return { translation: null, alreadyChinese: true }
  }

  mergeSkillStructured(skillId, translation as Record<string, unknown>, req.dir)
  return { translation, alreadyChinese: false }
}

