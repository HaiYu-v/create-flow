import { z } from 'zod'
import type { PlanStep } from '../../../src/types/plan'
import { runCliPrompt } from '../../runners/cliRunner'
import { runAutoExecutor } from '../../engine/executors/index'
import {
  buildLanguageModel,
  callAiText,
  getApiConfig,
  parseAcpConfig,
  parseCliConfig,
} from '../../engine/llmClient'
import { piRunAgent, piTool as tool, type PiToolDef as Tool } from '../piRuntime'
import { extractStrictJson } from '../types'

export interface JsonVisualConfigRequest {
  prompt: string
  sources: Array<{ path: string; label: string }>
  currentSourcePath: string
  availableFields: string[]
  sampleRows: Record<string, unknown>[]
  currentConfig?: {
    selectedFields?: string[]
    fieldLabels?: Record<string, string>
    fieldModes?: Record<string, string>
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

export interface JsonVisualConfigResult {
  sourcePath?: string
  selectedFields: string[]
  fieldLabels: Record<string, string>
  fieldModes: Record<string, string>
}

const ALLOWED_VISUAL_MODES = new Set([
  'auto',
  'resource',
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

  const compactSample =
    req.sampleRows.length > 0
      ? JSON.stringify(req.sampleRows.slice(0, 2), null, 2).slice(0, 4500)
      : '（当前暂无源数据，可直接按用户要求定义自定义字段列）'
  const sourcesDesc = req.sources.map((s) => `- "${s.path}" (${s.label})`).join('\n')
  const currentConfigDesc = req.currentConfig
    ? JSON.stringify(
        {
          selectedFields: req.currentConfig.selectedFields ?? [],
          fieldLabels: req.currentConfig.fieldLabels ?? {},
          fieldModes: req.currentConfig.fieldModes ?? {},
        },
        null,
        2,
      )
    : '（无已有配置）'

  const systemPrompt = [
    '你是一个 JSON 表格预览配置助手。请根据用户的要求、当前已有表格配置、以及给定的 JSON 字段/示例数据，返回一个 JSON 配置对象，用于决定表格展示哪些列、每列的表头名称、以及每列的渲染类型。',
    '',
    '可选数据源路径 (sources):',
    sourcesDesc || '- "" (根数组)',
    `当前数据源路径: "${req.currentSourcePath}"`,
    '',
    `当前源数据已有字段路径 (availableFields): ${JSON.stringify(req.availableFields)}`,
    '',
    '当前表格已有配置 (currentConfig):',
    currentConfigDesc,
    '',
    '示例数据（前 2 条）:',
    compactSample,
    '',
    `用户要求: ${userPrompt}`,
    '',
    '请严格只输出一个合法 JSON 对象（不要任何多余说明或 Markdown 包裹），格式如下：',
    '{',
    '  "sourcePath": "数据源路径（从 sources 中选，若不切换则保持当前路径）",',
    '  "selectedFields": ["字段键1", "字段键2"],',
    '  "fieldLabels": { "字段键1": "列标题1", "字段键2": "列标题2" },',
    '  "fieldModes": { "字段键1": "image", "字段键2": "markdown" }',
    '}',
    '',
    '必须严格遵守以下规则：',
    '1. 【允许新增自定义字段，严禁偷换已有字段改名顶替】selectedFields 不必局限于 availableFields！如果用户要求添加/包含某个源数据中尚不存在的新字段（例如「分镜序号」「备注」「主选/备选」等），必须直接在 selectedFields 中新增一个独立的字段键（如 "shotIndex" 或 "分镜序号"，并在 fieldLabels 中映射对应中文表头，如 `"shotIndex": "分镜序号"`）；源数据缺失该字段时表格会自动显示空白列。严禁把语义不同的已有字段（如 title、description、category 等）强行改名来冒充用户要求的新字段！',
    '2. 【已有字段重命名原则】只有当源数据中确实存在语义完全一致的字段（如 title→标题、image→图片），或用户明确指定把某列改名时，才修改该字段的 fieldLabels。',
    '3. 【增量修改保留原有配置】当 currentConfig 已有配置且用户只是做局部增删改（例如“加一个分镜序号字段”“删除某列”“把某列改成视频预览”）时，必须完整保留其余未提及的列及其 fieldLabels 和 fieldModes，不要擅自丢弃或改名原有列。',
    '4. selectedFields 去重并按用户希望的列顺序排列；fieldModes 只能使用枚举值："auto" | "resource" | "image" | "markdown" | "text" | "link" | "video" | "audio" | "tags"（其中 "resource" 表示混合资源列，可同时自动预览视频、图片、音频、HTML 等）。',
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
      ...(mc.acpConfig ? { acpConfig: mc.acpConfig } : {}),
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

  const extracted = extractStrictJson(rawText)
  if (!extracted.ok || !extracted.value || typeof extracted.value !== 'object' || Array.isArray(extracted.value)) {
    throw new Error(`模型返回格式无法解析为 JSON 对象：${rawText.slice(0, 160)}`)
  }
  const parsed = extracted.value as Record<string, unknown>

  const validSources = new Set(req.sources.map((s) => s.path))
  const sourcePath =
    typeof parsed.sourcePath === 'string' && validSources.has(parsed.sourcePath)
      ? parsed.sourcePath
      : req.currentSourcePath

  const seenFields = new Set<string>()
  const selectedFields: string[] = []
  if (Array.isArray(parsed.selectedFields)) {
    for (const f of parsed.selectedFields) {
      if (typeof f !== 'string') continue
      const trimmedField = f.trim()
      if (!trimmedField || seenFields.has(trimmedField)) continue
      seenFields.add(trimmedField)
      selectedFields.push(trimmedField)
    }
  }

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
    acpConfig?: string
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
      ...(mc.acpConfig ? { acpConfig: mc.acpConfig } : {}),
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
    acpConfig?: string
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
      ...(mc.acpConfig ? { acpConfig: mc.acpConfig } : {}),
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
          .record(z.string(), z.enum(['auto', 'resource', 'image', 'markdown', 'text', 'link', 'video', 'audio', 'tags']))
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
    maxTokens: Math.max(8192, Math.min(model.model.maxTokens || 16384, 32768)),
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

export interface JevRuleAiRequest {
  prompt: string
  mode?: 'auto' | 'score' | 'choice' | 'multi'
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

export interface JevRuleAiResult {
  mode: 'score' | 'choice' | 'multi'
  instructions?: string
  threshold?: number
  minScore?: number
  topK?: number
  criteria?: Array<{ key: string; description: string }>
  levels?: string[]
  questions?: Array<{
    key: string
    label: string
    type: 'score' | 'choice'
    instructions: string
    weight?: number
    required?: boolean
    levels?: string[]
    minScore?: number
    criteria?: Array<{ key: string; description: string }>
    passValues?: string[]
  }>
}

/** 根据一句自然语言需求，用 AI 自动生成结构化的 Jev 规则配置（打分 / 选项 / 多维） */
export async function generateJevRuleConfig(req: JevRuleAiRequest): Promise<JevRuleAiResult> {
  const userPrompt = (req.prompt ?? '').trim()
  if (!userPrompt) {
    throw new Error('请先输入你的判断或筛选需求')
  }
  const mc = req.modelConfig
  if (!mc?.model) {
    throw new Error('请先在「设置 → 模型」配置一个可用的文本模型')
  }

  const modeHint =
    req.mode && req.mode !== 'auto'
      ? `用户已指定模式为 "${req.mode}"，请严格返回该模式的配置。`
      : '请根据需求自动选择最合适的模式：单一质量评分用 "score"；互斥分类或二选一用 "choice"；需要同时考察多个条件（如无水印+清晰度+贴合度+风格）用 "multi"。'

  const systemPrompt = `你是 Jev 多模态质检规则生成助手。请将用户的自然语言筛选/判断需求，转换成严格 JSON 格式的 Jev 规则配置（不要输出任何 Markdown 围栏或多余解释，只输出合法 JSON 对象）。

${modeHint}

输出 JSON 格式规范：
1. 若 mode = "score"：
{
  "mode": "score",
  "instructions": "清晰的评分要求",
  "levels": ["1分：...", "2分：...", "3分：...", "4分：...", "5分：..."],
  "minScore": 3.5,
  "topK": 0
}
2. 若 mode = "choice"：
{
  "mode": "choice",
  "instructions": "清晰的分类判断问题",
  "criteria": [
    { "key": "中文选项名", "description": "判定说明" }
  ]
}
3. 若 mode = "multi"：
{
  "mode": "multi",
  "threshold": 0.7,
  "topK": 0,
  "questions": [
    {
      "key": "dim_1",
      "label": "简短中文维度名",
      "type": "score" | "choice",
      "instructions": "该维度的清晰判定标准",
      "weight": 1~5,
      "required": true | false,
      "levels": ["1分：...", ..., "5分：..."],
      "minScore": 3.2,
      "criteria": [{ "key": "通过", "description": "..." }, { "key": "不通过", "description": "..." }],
      "passValues": ["通过"]
    }
  ]
}

规则要求：
- 如果用户提到“前3张 / Top 5”等数量要求，设置对应的 topK，否则为 0。
- multi 模式下建议生成 2~4 个精准、不重复的维度，每个维度说明具体可观测，便于视觉模型判断。
- 所有字段名严格按上述 JSON 结构返回。`

  const syntheticStep: PlanStep = {
    id: 'jev-rule-ai',
    type: 'text-to-text',
    title: 'AI 生成 Jev 规则',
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
      ...(mc.acpConfig ? { acpConfig: mc.acpConfig } : {}),
    },
  }

  const res = await callAiText(
    `${systemPrompt}\n\n用户需求：${userPrompt}`,
    undefined,
    syntheticStep,
    `jev-rule-${Date.now()}`,
  )
  if (!res.handled) {
    throw new Error(res.reason || '所选模型缺少 API Key 或无法调用，请检查模型设置')
  }
  const rawText = (res.outputs?.TEXT ?? res.previewText ?? '').trim()

  const trimmed = rawText.trim()
  const jsonMatch = /\{[\s\S]*\}/.exec(trimmed)
  if (!jsonMatch) {
    throw new Error('AI 未返回有效的 JSON 规则配置，请重试')
  }
  const parsed = JSON.parse(jsonMatch[0]) as Partial<JevRuleAiResult>
  const mode: 'score' | 'choice' | 'multi' =
    parsed.mode === 'choice' || parsed.mode === 'multi' || parsed.mode === 'score'
      ? parsed.mode
      : req.mode && req.mode !== 'auto'
        ? req.mode
        : 'score'

  return {
    mode,
    ...(typeof parsed.instructions === 'string' ? { instructions: parsed.instructions } : {}),
    ...(typeof parsed.threshold === 'number' ? { threshold: Math.max(0, Math.min(1, parsed.threshold)) } : {}),
    ...(typeof parsed.minScore === 'number' && parsed.minScore > 0 ? { minScore: parsed.minScore } : {}),
    ...(typeof parsed.topK === 'number' && parsed.topK >= 0 ? { topK: Math.round(parsed.topK) } : {}),
    ...(Array.isArray(parsed.criteria) ? { criteria: parsed.criteria } : {}),
    ...(Array.isArray(parsed.levels) ? { levels: parsed.levels } : {}),
    ...(Array.isArray(parsed.questions) ? { questions: parsed.questions } : {}),
  }
}

export interface DataFilterAiRequest {
  prompt: string
  engine?: 'auto' | 'python' | 'jev' | 'hybrid'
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

export interface DataFilterAiResult {
  engine: 'python' | 'jev' | 'hybrid'
  pythonCode?: string
  jev?: JevRuleAiResult & { maxScore?: number }
}

/** 一句话让 AI 同时生成数据过滤的 Python 脚本和/或 Jev 多模态筛选规则 */
export async function generateDataFilterConfig(
  req: DataFilterAiRequest,
): Promise<DataFilterAiResult> {
  const userPrompt = (req.prompt ?? '').trim()
  if (!userPrompt) {
    throw new Error('请输入过滤需求')
  }
  const mc = req.modelConfig
  if (!mc?.model) {
    throw new Error('请先在「设置 → 模型」配置一个可用的文本模型')
  }

  const engineHint =
    req.engine && req.engine !== 'auto'
      ? `用户已指定过滤方式为 "${req.engine}"。`
      : '请自动选择最合适的 engine：纯字段/正则/分辨率/文件大小/去重用 "python"；纯主观语义/视觉画质判断用 "jev"；同时包含硬指标（如分辨率/去重）和主观视觉质量（如无水印/清晰度/质感）用 "hybrid"。'

  const systemPrompt = `你是 CreateFlow「数据过滤」节点的智能配置助手。请根据用户需求输出严格合法的 JSON 对象（不要输出 Markdown 围栏或多余解释）。

${engineHint}

JSON 格式：
{
  "engine": "python" | "jev" | "hybrid",
  "pythonCode": "当 engine 为 python 或 hybrid 时提供：完整的 Python 代码，定义 def keep(item, index): 返回 True 保留，返回 (False, '原因') 淘汰；可直接用 os/re/json/math/PIL.Image",
  "jev": {
    "mode": "score" | "choice" | "multi",
    "instructions": "评分或判断要求",
    "maxScore": 5,
    "minScore": 3.5,
    "threshold": 0.7,
    "topK": 0,
    "levels": ["1分：...", "2分：...", "3分：...", "4分：...", "5分：..."],
    "criteria": [{ "key": "选项名", "description": "说明" }],
    "questions": [
      {
        "key": "dim_1",
        "label": "中文维度名",
        "type": "score" | "choice",
        "instructions": "判定标准",
        "weight": 1,
        "required": true,
        "maxScore": 5,
        "minScore": 3.2,
        "levels": ["1分：...", ..., "5分：..."],
        "criteria": [{ "key": "通过", "description": "..." }, { "key": "不通过", "description": "..." }],
        "passValues": ["通过"]
      }
    ]
  }
}

注意：
- engine 为 "python" 时省略 jev；为 "jev" 时省略 pythonCode；为 "hybrid" 时两者都提供。
- Python 代码中要做好 isinstance(item, dict) 兼容，避免 KeyError。`

  const syntheticStep: PlanStep = {
    id: 'data-filter-ai',
    type: 'text-to-text',
    title: 'AI 生成数据过滤配置',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      length: 3000,
      temperature: 0.2,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
      ...(mc.cliConfig ? { cliConfig: mc.cliConfig } : {}),
      ...(mc.acpConfig ? { acpConfig: mc.acpConfig } : {}),
    },
  }

  const res = await callAiText(
    `${systemPrompt}\n\n用户需求：${userPrompt}`,
    undefined,
    syntheticStep,
    `data-filter-ai-${Date.now()}`,
  )
  if (!res.handled) {
    throw new Error(res.reason || '所选模型缺少 API Key 或无法调用，请检查模型设置')
  }
  const rawText = (res.outputs?.TEXT ?? res.previewText ?? '').trim()
  const jsonMatch = /\{[\s\S]*\}/.exec(rawText)
  if (!jsonMatch) {
    throw new Error('AI 未返回有效的 JSON 配置，请重试')
  }
  const parsed = JSON.parse(jsonMatch[0]) as Partial<DataFilterAiResult>
  const engine: 'python' | 'jev' | 'hybrid' =
    parsed.engine === 'python' || parsed.engine === 'jev' || parsed.engine === 'hybrid'
      ? parsed.engine
      : req.engine && req.engine !== 'auto'
        ? req.engine
        : 'hybrid'

  return {
    engine,
    ...(typeof parsed.pythonCode === 'string' && parsed.pythonCode.trim()
      ? { pythonCode: parsed.pythonCode }
      : {}),
    ...(parsed.jev && typeof parsed.jev === 'object' ? { jev: parsed.jev } : {}),
  }
}

export interface QualityJudgeScriptRequest {
  groupLabel: string
  groupInstructions?: string
  criteria: Array<{
    id: string
    label: string
    judgeType: 'score' | 'choice'
    instructions?: string
    maxScore?: number
    minScore?: number
    options?: Array<{ key: string; description: string }>
    passOptions?: string[]
  }>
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

/** 根据质量判断分组下的评分项定义，由当前智能体模型编写可复用的 Python 质检脚本 */
export async function generateQualityJudgeScript(
  req: QualityJudgeScriptRequest,
): Promise<{ pythonCode: string }> {
  const mc = req.modelConfig
  if (!mc?.model) {
    throw new Error('请先在当前质量判断节点选择一个可用模型')
  }
  const list = Array.isArray(req.criteria) ? req.criteria : []
  const isGroup = list.length > 1
  const outputFormat = isGroup
    ? `{"results":[{"index":0,"criteria":[{"criterionId":"评分项id","passed":true,"score":5,"winner":"选项key或pass","reason":"简短中文原因"}]}]}`
    : `{"results":[{"index":0,"passed":true,"score":5,"winner":"选项key或pass","reason":"简短中文原因"}]}`

  const prompt = [
    `请为质量判断分组「${req.groupLabel || '脚本判断'}」编写一段可直接运行的 Python 3 质检脚本（仅使用 Python 标准库，确保零第三方依赖）。`,
    req.groupInstructions ? `分组总体说明：${req.groupInstructions}` : '',
    '',
    '### 评分项要求',
    '```json',
    JSON.stringify(list, null, 2),
    '```',
    '',
    '### 输入输出协议（必须严格遵守）',
    '1. 从 `sys.stdin.read()` 读取 UTF-8 JSON：`payload = json.loads(sys.stdin.read() or "{}")`，其中 `items = payload.get("items", [])`。',
    '2. 逐条检查 `items` 中每条数据（兼容字符串或 JSON 对象）。',
    `3. 仅通过 \`print(json.dumps(..., ensure_ascii=False))\` 输出严格合法 JSON，格式：${outputFormat}`,
    '4. 只输出一个 ```python 代码块，不要输出多余说明。',
  ]
    .filter(Boolean)
    .join('\n')

  const syntheticStep: PlanStep = {
    id: 'quality-judge-script-ai',
    type: 'text-to-text',
    title: '智能体编写质检脚本',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      length: 3000,
      temperature: 0.2,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
      ...(mc.cliConfig ? { cliConfig: mc.cliConfig } : {}),
      ...(mc.acpConfig ? { acpConfig: mc.acpConfig } : {}),
    },
  }

  const res = await callAiText(prompt, undefined, syntheticStep, `qj-script-${Date.now()}`)
  if (!res.handled) {
    throw new Error(res.reason || '当前模型无法调用，请检查模型配置')
  }
  const raw = (res.outputs?.TEXT ?? res.previewText ?? '').trim()
  const match = /```(?:python|py)?\s*([\s\S]*?)```/i.exec(raw)
  const pythonCode = (match?.[1] ?? raw).trim()
  if (!pythonCode) {
    throw new Error('智能体未返回有效的 Python 代码，请重试')
  }
  return { pythonCode }
}


