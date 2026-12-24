import { turnChannel } from './turnBridge'
import { existsSync, readFileSync } from 'node:fs'
import { extname } from 'node:path'
import {
  runAgentLoop,
  runAgentLoopContinue,
  type AgentContext,
  type AgentEvent,
  type AgentMessage,
  type AgentTool,
  type AgentToolResult,
} from '@mariozechner/pi-agent-core'
import {
  getOrCreatePiAgent,
  savePiSession,
  truncatePiSessionToUserTurns,
} from '../storage/piSessionStore'
import {
  completeSimple,
  getModels,
  getProviders,
  getSupportedThinkingLevels,
  streamSimple,
  type Api,
  type AssistantMessage,
  type Context,
  type ImageContent,
  type KnownProvider,
  type Message,
  type Model,
  type TextContent,
  type ThinkingLevel,
  type UserMessage,
} from '@mariozechner/pi-ai'
import { z } from 'zod'
import { resolveCachedMediaLocalPath } from '../storage/mediaCache'

export interface PiModelBundle {
  model: Model<Api>
  apiKey: string
}

export interface PiToolDef<TInput = any> {
  description: string
  inputSchema?: z.ZodTypeAny
  jsonSchema?: Record<string, unknown>
  execute: (input: TInput) => Promise<unknown> | unknown
}

/** Drop-in helper for defining Zod or raw JSON-Schema tools for `pi-agent-core`. */
export function piTool<TSchema extends z.ZodTypeAny>(def: {
  description: string
  inputSchema: TSchema
  execute: (input: z.infer<TSchema>) => Promise<unknown> | unknown
}): PiToolDef<z.infer<TSchema>> {
  return def
}

export type InputMessageLike = {
  role: 'user' | 'assistant'
  content: string | Array<{ type: 'text'; text: string } | { type: 'image'; image: string }>
}

const resolvedV1BaseUrls = new Map<string, string>()

function isStatus404Or405(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  return /\b(404|405)\b/.test(msg)
}

/** 网络波动自动重试间隔：第 1/2/3 次分别等待 1s、5s、10s */
export const AGENT_RETRY_DELAYS_MS = [1000, 5000, 10000] as const

let defaultSubtaskConcurrency = 5

export function getDefaultSubtaskConcurrency(): number {
  return defaultSubtaskConcurrency
}

export function setDefaultSubtaskConcurrency(raw: unknown): number {
  const n = Number(raw)
  defaultSubtaskConcurrency = Number.isFinite(n) && n >= 1 ? Math.min(20, Math.round(n)) : 5
  return defaultSubtaskConcurrency
}

let autoCompactTokens = 32_000

export function getAutoCompactTokens(): number {
  return autoCompactTokens
}

export function setAutoCompactTokens(raw: unknown): number {
  const n = Number(raw)
  autoCompactTokens = Number.isFinite(n) && n >= 8_000 ? Math.min(200_000, Math.round(n)) : 32_000
  return autoCompactTokens
}

let globalSystemPrompt = ''

export function getGlobalSystemPrompt(): string {
  return globalSystemPrompt
}

export function setGlobalSystemPrompt(raw: unknown): string {
  globalSystemPrompt = typeof raw === 'string' ? raw.trim() : ''
  return globalSystemPrompt
}

export function isRetryableNetworkError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return false
  const msg = (err instanceof Error ? `${err.name} ${err.message}` : String(err ?? '')).toLowerCase()
  if (!msg) return false
  // 明确的客户端配置/权限/上下文超限错误不重试
  if (
    /\b(400|401|403|404|405|422)\b/.test(msg) ||
    /invalid[\s_-]?api[\s_-]?key|unauthorized|authentication|insufficient[\s_-]?quota|billing|context[\s_-]?length|maximum context|too many tokens|prompt is too long|context window/.test(
      msg,
    )
  ) {
    return false
  }
  return /fetch failed|econnreset|econnrefused|etimedout|enotfound|epipe|eai_again|und_err|socket hang up|other side closed|network|timeout|timed out|terminated|premature close|connection[\s_-]?(closed|reset|error|refused|timed[\s_-]?out)|stream|eof|tls|ssl|\b(429|500|502|503|504|520|522|524)\b|overloaded|rate[\s_-]?limit|bad gateway|service unavailable|gateway timeout|temporarily unavailable|aborted/.test(
    msg,
  )
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'))
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function withNetworkRetry<T>(
  fn: () => Promise<T>,
  opts: {
    signal?: AbortSignal
    delaysMs?: readonly number[]
    onRetry?: (attempt: number, maxAttempts: number, delayMs: number, errorMessage: string) => void
  } = {},
): Promise<T> {
  const delays = opts.delaysMs ?? AGENT_RETRY_DELAYS_MS
  let attempt = 0
  while (true) {
    try {
      return await fn()
    } catch (err) {
      if (attempt >= delays.length || !isRetryableNetworkError(err, opts.signal)) {
        throw err
      }
      const delayMs = delays[attempt]
      attempt += 1
      const errMsg = err instanceof Error ? err.message : String(err)
      opts.onRetry?.(attempt, delays.length, delayMs, errMsg)
      await sleepWithAbort(delayMs, opts.signal)
    }
  }
}

function nextV1FallbackBundle(bundle: PiModelBundle): PiModelBundle | null {
  const api = bundle.model.api
  if (api !== 'openai-completions' && api !== 'openai-responses') return null
  const cur = bundle.model.baseUrl.replace(/\/+$/, '')
  if (!cur || cur.endsWith('/v1')) return null
  const nextUrl = `${cur}/v1`
  resolvedV1BaseUrls.set(cur, nextUrl)
  return {
    ...bundle,
    model: { ...bundle.model, baseUrl: nextUrl },
  }
}

function mapProtocolToPiApi(protocol: string, providerId: string): Api {
  const p = (protocol || '').trim().toLowerCase()
  if (p === 'openai-completions') return 'openai-completions'
  if (p === 'openai-responses') return 'openai-responses'
  if (p === 'anthropic' || p === 'anthropic-messages') return 'anthropic-messages'
  if (p === 'google' || p === 'gemini' || p === 'google-generative-ai') return 'google-generative-ai'

  const prov = (providerId || '').toLowerCase()
  if (prov.includes('anthropic') || prov.includes('claude')) {
    return 'anthropic-messages'
  }
  if (prov.includes('google') || prov.includes('gemini')) {
    return 'google-generative-ai'
  }
  return 'openai-completions'
}

const REASONING_MODEL_RE =
  /(deepseek[-_./]?(?:v4|r1|reasoner)|glm[-_.]?5|kimi[-_.]?k2|minimax[-_.]?m2|mimo[-_.]?v2|qwen3|qwq|o[134](?:[-_.]|$)|gpt[-_.]?5|claude[-_.]?(?:3[-_.]?7|sonnet[-_.]?4|opus[-_.]?4|haiku[-_.]?4)|gemini[-_.]?(?:2\.5|3|4))/i

const XHIGH_HEURISTIC_RE =
  /(opus[-_.]?4[-_.]?6|sonnet[-_.]?4[-_.]?6|gpt[-_.]?5\.[2-9]|gpt[-_.]?5[-_.]?codex|gemini[-_.]?[34])/i

const ALWAYS_ON_REASONING_RE = /(?:^|\/)o[134](?:[-_.]|$)/i

function normalizeModelLookupId(id: string): string {
  return id.trim().toLowerCase().replace(/(\d)\.(\d)/g, '$1-$2')
}

export function lookupPiCatalogModel(
  modelId: string,
  opts?: { providerId?: string; baseUrl?: string; protocol?: string },
): Model<Api> | undefined {
  const rawId = (modelId ?? '').trim()
  if (!rawId) return undefined
  const bareId = rawId.includes('/') ? rawId.slice(rawId.lastIndexOf('/') + 1) : rawId
  const candidates = new Set([
    rawId.toLowerCase(),
    bareId.toLowerCase(),
    normalizeModelLookupId(rawId),
    normalizeModelLookupId(bareId),
  ])

  const lowerUrl = (opts?.baseUrl ?? '').toLowerCase()
  const lowerProvider = (opts?.providerId ?? '').toLowerCase()
  const lowerProtocol = (opts?.protocol ?? '').toLowerCase()

  const preferredPools: KnownProvider[] = []
  if (lowerUrl.includes('opencode.ai')) {
    preferredPools.push(...(lowerUrl.includes('/go') ? (['opencode-go', 'opencode'] as KnownProvider[]) : (['opencode', 'opencode-go'] as KnownProvider[])))
  }
  if (lowerProtocol === 'anthropic-messages' || lowerProvider.includes('anthropic') || lowerProvider.includes('claude')) {
    preferredPools.push('anthropic')
  }
  if (lowerProtocol === 'gemini' || lowerProvider.includes('google') || lowerProvider.includes('gemini')) {
    preferredPools.push('google')
  }
  if (lowerProtocol === 'openai-responses' || lowerProvider.includes('openai')) {
    preferredPools.push('openai')
  }
  if (lowerProvider.includes('openrouter') || lowerUrl.includes('openrouter.ai')) {
    preferredPools.push('openrouter')
  }
  // 优先主流原厂目录，避免误命中 github-copilot 等阉割了 reasoning 标记的代理条目
  const firstPartyPools: KnownProvider[] = [
    'openai',
    'anthropic',
    'google',
    'opencode-go',
    'opencode',
    'openrouter',
    'xai',
    'groq',
  ]
  for (const p of firstPartyPools) {
    if (!preferredPools.includes(p)) preferredPools.push(p)
  }

  const allProviders = getProviders()
  const orderedPools: KnownProvider[] = [
    ...preferredPools.filter((p) => allProviders.includes(p)),
    ...allProviders.filter((p) => !preferredPools.includes(p)),
  ]

  let fallbackHit: Model<Api> | undefined
  for (const pool of orderedPools) {
    try {
      const list = getModels(pool) as unknown as Model<Api>[]
      const hit = list.find((m) => {
        const lid = m.id.toLowerCase()
        if (candidates.has(lid) || candidates.has(normalizeModelLookupId(lid))) return true
        if (lid.includes('/')) {
          const b = lid.slice(lid.lastIndexOf('/') + 1)
          if (candidates.has(b) || candidates.has(normalizeModelLookupId(b))) return true
        }
        return false
      })
      if (hit) {
        if (hit.reasoning) return hit
        if (!fallbackHit) fallbackHit = hit
      }
    } catch {
      /* ignore */
    }
  }
  return fallbackHit
}

export interface ModelThinkingCapability {
  supported: boolean
  levels: string[]
  defaultLevel: string
  source: 'catalog' | 'heuristic' | 'none'
}

export function getModelThinkingLevels(opts: {
  modelId: string
  providerId?: string
  baseUrl?: string
  protocol?: string
}): ModelThinkingCapability {
  const protocol = (opts.protocol ?? '').trim().toLowerCase()
  if (protocol === 'local-cli' || protocol === 'acp') {
    return { supported: false, levels: [], defaultLevel: '', source: 'none' }
  }
  const modelId = (opts.modelId ?? '').trim()
  if (!modelId) {
    return { supported: false, levels: [], defaultLevel: '', source: 'none' }
  }

  const catalogHit = lookupPiCatalogModel(modelId, opts)
  if (catalogHit) {
    const levels = getSupportedThinkingLevels(catalogHit)
    if (!catalogHit.reasoning || levels.length <= 1) {
      return { supported: false, levels: [], defaultLevel: '', source: 'catalog' }
    }
    const defaultLevel = levels.includes('medium')
      ? 'medium'
      : levels[Math.floor(levels.length / 2)] ?? levels[0]
    return { supported: true, levels, defaultLevel, source: 'catalog' }
  }

  // 未命中内置模型目录时，按模型命名规则推断；未知自定义/中转模型仍提供基础档位（默认关闭）
  if (!REASONING_MODEL_RE.test(modelId)) {
    return {
      supported: true,
      levels: ['off', 'low', 'medium', 'high'],
      defaultLevel: 'off',
      source: 'heuristic',
    }
  }
  const levels: string[] = []
  if (!ALWAYS_ON_REASONING_RE.test(modelId)) levels.push('off')
  levels.push('minimal', 'low', 'medium', 'high')
  if (XHIGH_HEURISTIC_RE.test(modelId)) levels.push('xhigh')
  return {
    supported: true,
    levels,
    defaultLevel: 'medium',
    source: 'heuristic',
  }
}

export function buildPiModel(
  cfg: { baseUrl: string; apiKey: string; protocol: string },
  modelId: string,
  providerId = 'custom',
  runId = '',
  stepId = '',
): PiModelBundle {
  const api = mapProtocolToPiApi(cfg.protocol, providerId)
  let baseUrl = cfg.baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(chat\/completions|responses|messages)$/i, '')
  if (api === 'anthropic-messages') {
    baseUrl = baseUrl.replace(/\/v1$/i, '')
  } else if (resolvedV1BaseUrls.has(baseUrl)) {
    baseUrl = resolvedV1BaseUrls.get(baseUrl)!
  }
  const isOpenCode = baseUrl.toLowerCase().includes('opencode.ai')
  const catalogHit = lookupPiCatalogModel(modelId, {
    providerId,
    baseUrl,
    protocol: cfg.protocol,
  })
  const lowerModel = modelId.toLowerCase()
  const isDeepSeekReasoning = /deepseek[-_./]?(?:v4|r1|reasoner)/i.test(lowerModel)
  const isQwenReasoning = /qwen3/i.test(lowerModel)
  const isReasoningModel = Boolean(catalogHit?.reasoning) || REASONING_MODEL_RE.test(lowerModel)

  const headers: Record<string, string> | undefined = isOpenCode
    ? {
        'x-opencode-session': runId || `cf-${Date.now().toString(36)}`,
        'x-opencode-request': `${stepId || 'req'}-${Date.now().toString(36)}`,
      }
    : undefined

  // 为 OpenCode / DeepSeek / Qwen 等思考模型补齐 compat，确保多轮工具调用携带 reasoning_content
  const compat: Record<string, unknown> = {
    ...(((catalogHit as unknown as { compat?: Record<string, unknown> } | undefined)?.compat) ?? {}),
  }
  if (api === 'openai-completions') {
    if (isDeepSeekReasoning) {
      compat.requiresReasoningContentOnAssistantMessages = true
      if (!compat.thinkingFormat) compat.thinkingFormat = 'deepseek'
    } else if (isQwenReasoning && !compat.thinkingFormat) {
      compat.thinkingFormat = 'qwen'
    }
  }

  // 不限制输出上限：OpenAI / Gemini 等协议设 0 让 pi-ai 不发送 max_tokens；
  // Anthropic Messages API 必填 max_tokens，沿用模型目录上限或默认 64000（不封顶 32768）。
  const resolvedMaxTokens =
    api === 'anthropic-messages'
      ? (catalogHit?.maxTokens && catalogHit.maxTokens > 0 ? catalogHit.maxTokens : 64_000)
      : 0

  const model: Model<Api> = {
    id: modelId,
    name: modelId,
    api,
    provider: providerId || 'custom',
    baseUrl,
    reasoning: isReasoningModel,
    ...(catalogHit?.thinkingLevelMap ? { thinkingLevelMap: catalogHit.thinkingLevelMap } : {}),
    input: ['text', 'image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: catalogHit?.contextWindow ?? 128_000,
    maxTokens: resolvedMaxTokens,
    ...(headers ? { headers } : {}),
    ...(Object.keys(compat).length > 0 ? { compat } : {}),
  } as Model<Api>

  return { model, apiKey: cfg.apiKey }
}

function mimeFromExt(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.bmp') return 'image/bmp'
  return 'image/jpeg'
}

/** Converts a `data:` URL, `/api/media/...` local cache URL, local path, or HTTP URL into pi-ai `ImageContent`. */
export async function toPiImageContent(src: string): Promise<ImageContent | null> {
  const trimmed = (src ?? '').trim()
  if (!trimmed) return null

  // 1. data:image/...;base64,...
  const dataMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/i.exec(trimmed)
  if (dataMatch) {
    return {
      type: 'image',
      mimeType: dataMatch[1].toLowerCase(),
      data: dataMatch[2].replace(/\s+/g, ''),
    }
  }

  // 2. Local cached media (/api/media/...) or direct file path
  const localPath = resolveCachedMediaLocalPath(trimmed) || (existsSync(trimmed) ? trimmed : null)
  if (localPath && existsSync(localPath)) {
    try {
      const buf = readFileSync(localPath)
      return {
        type: 'image',
        mimeType: mimeFromExt(localPath),
        data: buf.toString('base64'),
      }
    } catch {
      return null
    }
  }

  // 3. Remote HTTP(S) image
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const resp = await fetch(trimmed, { redirect: 'follow', signal: AbortSignal.timeout(30_000) })
      if (!resp.ok) return null
      const ct = (resp.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      const buf = Buffer.from(await resp.arrayBuffer())
      return {
        type: 'image',
        mimeType: ct.startsWith('image/') ? ct : mimeFromExt(trimmed.split('?')[0]),
        data: buf.toString('base64'),
      }
    } catch {
      return null
    }
  }

  return null
}

function makeAssistantHistoryMessage(text: string, bundle: PiModelBundle, ts: number): AssistantMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: bundle.model.api,
    provider: bundle.model.provider,
    model: bundle.model.id,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: ts,
  }
}

export async function toPiMessages(
  input: { prompt?: string; messages?: InputMessageLike[] },
  bundle: PiModelBundle,
): Promise<Message[]> {
  const now = Date.now()
  if (Array.isArray(input.messages) && input.messages.length > 0) {
    const out: Message[] = []
    for (let i = 0; i < input.messages.length; i += 1) {
      const m = input.messages[i]
      const ts = now - (input.messages.length - i) * 10
      if (m.role === 'assistant') {
        const text =
          typeof m.content === 'string'
            ? m.content
            : m.content
                .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
                .map((p) => p.text)
                .join('\n')
        out.push(makeAssistantHistoryMessage(text, bundle, ts))
      } else if (typeof m.content === 'string') {
        out.push({ role: 'user', content: m.content, timestamp: ts })
      } else {
        const parts: Array<TextContent | ImageContent> = []
        for (const p of m.content) {
          if (p.type === 'text') {
            parts.push({ type: 'text', text: p.text })
          } else if (p.type === 'image') {
            const img = await toPiImageContent(p.image)
            if (img) parts.push(img)
          }
        }
        out.push({
          role: 'user',
          content: parts.length > 0 ? parts : '',
          timestamp: ts,
        })
      }
    }
    return out
  }

  return [{ role: 'user', content: input.prompt ?? '', timestamp: now }]
}

function extractAssistantText(msg: AssistantMessage): { text: string; reasoning: string } {
  let text = ''
  let reasoning = ''
  for (const block of msg.content) {
    if (block.type === 'text') text += block.text
    else if (block.type === 'thinking') reasoning += block.thinking
  }
  return { text, reasoning }
}

function resolveRequestMaxTokens(model: Model<Api>, explicitMaxTokens?: number): number | undefined {
  if (explicitMaxTokens !== undefined) return explicitMaxTokens
  if (model.api === 'anthropic-messages' && model.maxTokens > 0) {
    return model.maxTokens
  }
  return undefined
}

/** One-shot non-streaming text/vision completion via `@mariozechner/pi-ai`. */
export async function piCompleteText(opts: {
  bundle: PiModelBundle
  system?: string
  prompt?: string
  messages?: InputMessageLike[]
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
}): Promise<{ text: string; reasoning: string }> {
  const messages = await toPiMessages(
    { prompt: opts.prompt, messages: opts.messages },
    opts.bundle,
  )
  const ctx: Context = {
    ...(opts.system ? { systemPrompt: opts.system } : {}),
    messages,
  }
  const runCall = async (bundle: PiModelBundle) => {
    const reqMaxTokens = resolveRequestMaxTokens(bundle.model, opts.maxTokens)
    const res = await completeSimple(bundle.model, ctx, {
      apiKey: bundle.apiKey,
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      ...(reqMaxTokens !== undefined ? { maxTokens: reqMaxTokens } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    })
    if (res.stopReason === 'error') {
      throw new Error(res.errorMessage || '模型调用失败')
    }
    return extractAssistantText(res)
  }

  const executeWith404Fallback = async () => {
    try {
      return await runCall(opts.bundle)
    } catch (err) {
      if (!opts.signal?.aborted && isStatus404Or405(err)) {
        const retryBundle = nextV1FallbackBundle(opts.bundle)
        if (retryBundle) return await runCall(retryBundle)
      }
      throw err
    }
  }

  return await withNetworkRetry(executeWith404Fallback, { signal: opts.signal })
}

/** Streaming text/vision completion via `@mariozechner/pi-ai`. */
export async function piStreamText(opts: {
  bundle: PiModelBundle
  system?: string
  prompt?: string
  messages?: InputMessageLike[]
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  onText?: (fullText: string) => void
  onReasoning?: (fullReasoning: string) => void
}): Promise<{ text: string; reasoning: string }> {
  const messages = await toPiMessages(
    { prompt: opts.prompt, messages: opts.messages },
    opts.bundle,
  )
  const ctx: Context = {
    ...(opts.system ? { systemPrompt: opts.system } : {}),
    messages,
  }
  const runStream = async (bundle: PiModelBundle) => {
    const reqMaxTokens = resolveRequestMaxTokens(bundle.model, opts.maxTokens)
    const stream = streamSimple(bundle.model, ctx, {
      apiKey: bundle.apiKey,
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      ...(reqMaxTokens !== undefined ? { maxTokens: reqMaxTokens } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    })

    let text = ''
    let reasoning = ''
    let lastEmit = 0

    for await (const ev of stream) {
      if (ev.type === 'text_delta') {
        text += ev.delta
        const now = Date.now()
        if (opts.onText && now - lastEmit >= 40) {
          lastEmit = now
          opts.onText(text)
        }
      } else if (ev.type === 'thinking_delta') {
        reasoning += ev.delta
        const now = Date.now()
        if (opts.onReasoning && now - lastEmit >= 40) {
          lastEmit = now
          opts.onReasoning(reasoning)
        }
      } else if (ev.type === 'error') {
        throw new Error(ev.error.errorMessage || '模型流式调用失败')
      }
    }

    const finalMsg = await stream.result()
    if (finalMsg.stopReason === 'error') {
      throw new Error(finalMsg.errorMessage || '模型流式调用失败')
    }
    const extracted = extractAssistantText(finalMsg)
    const finalText = extracted.text || text
    const finalReasoning = extracted.reasoning || reasoning
    if (finalText) opts.onText?.(finalText)
    return { text: finalText, reasoning: finalReasoning }
  }

  const executeWith404Fallback = async () => {
    try {
      return await runStream(opts.bundle)
    } catch (err) {
      if (!opts.signal?.aborted && isStatus404Or405(err)) {
        const retryBundle = nextV1FallbackBundle(opts.bundle)
        if (retryBundle) return await runStream(retryBundle)
      }
      throw err
    }
  }

  return await withNetworkRetry(executeWith404Fallback, { signal: opts.signal })
}

function zodToJsonSchemaObj(schema?: z.ZodTypeAny): Record<string, unknown> {
  if (!schema) return { type: 'object', properties: {} }
  try {
    const raw = z.toJSONSchema(schema, { unrepresentable: 'any' }) as Record<string, unknown>
    // Strip $schema to keep provider compatibility clean
    const { $schema: _s, ...rest } = raw
    return rest
  } catch {
    return { type: 'object', properties: {} }
  }
}

/** Converts CreateFlow's tool dictionary into native `pi-agent-core` `AgentTool[]`. */
export function convertToPiAgentTools(tools: Record<string, PiToolDef>): AgentTool<any>[] {
  const out: AgentTool<any>[] = []
  for (const [name, def] of Object.entries(tools)) {
    const parameters = (def.jsonSchema ?? zodToJsonSchemaObj(def.inputSchema)) as any
    out.push({
      name,
      label: name,
      description: def.description,
      parameters,
      execute: async (_toolCallId, params): Promise<AgentToolResult<unknown>> => {
        let parsedParams: unknown = params ?? {}
        if (def.inputSchema) {
          const parsed = def.inputSchema.safeParse(parsedParams)
          if (parsed.success) {
            parsedParams = parsed.data
          }
        }
        const rawRes = await def.execute(parsedParams)
        const text =
          typeof rawRes === 'string'
            ? rawRes
            : JSON.stringify(rawRes ?? { ok: true })
        return {
          content: [{ type: 'text', text }],
          details: rawRes,
        }
      },
    })
  }
  return out
}

/**
 * Unified agent loop powered by `@mariozechner/pi-agent-core`'s `runAgentLoop`.
 * Supports multi-turn history, multimodal images, dynamic tool injection, maxSteps,
 * early stop conditions, and streaming text/tool callbacks.
 */
/**
 * 多步工具循环历史瘦身（分块折叠）：保留最近 keepRecent 条消息原文，
 * 按每 10 条为一个固定分块边界折叠更早的 toolCall 大段代码与超长 toolResult，
 * 避免每轮滑动破坏前缀缓存（Prompt Cache），同时防止旧代码滚雪球烧额度。
 */
function pruneStaleToolPayloadsForLlm(msgs: Message[], keepRecent = 6, chunkSize = 10): Message[] {
  const rawCutoff = msgs.length - keepRecent
  if (rawCutoff < chunkSize) return msgs
  const cutoff = Math.floor(rawCutoff / chunkSize) * chunkSize
  if (cutoff <= 0) return msgs

  const compactArgs = (toolName: string, rawArgs: unknown): unknown => {
    if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) return rawArgs
    const args = rawArgs as Record<string, unknown>
    let changed = false
    const next: Record<string, unknown> = { ...args }

    if (
      (toolName === 'update_canvas_shot' || toolName === 'add_canvas_shot') &&
      typeof args.code === 'string' &&
      args.code.length > 400
    ) {
      const lines = args.code.replace(/\r\n/g, '\n').split('\n').length
      next.code = `[已写入画面代码，共 ${lines} 行 / ${args.code.length} 字符，如需查看请调 read_canvas_shot_code]`
      changed = true
    } else if (toolName === 'set_canvas_shots' && Array.isArray(args.shots)) {
      let shotsChanged = false
      const nextShots = args.shots.map((item) => {
        if (!item || typeof item !== 'object') return item
        const s = item as Record<string, unknown>
        if (typeof s.code === 'string' && s.code.length > 300) {
          shotsChanged = true
          const lines = s.code.replace(/\r\n/g, '\n').split('\n').length
          return { ...s, code: `[已写入画面代码，共 ${lines} 行]` }
        }
        return item
      })
      if (shotsChanged) {
        next.shots = nextShots
        changed = true
      }
    }

    for (const [k, v] of Object.entries(next)) {
      if (typeof v === 'string' && v.length > 2000) {
        next[k] = `${v.slice(0, 300)}\n... [历史参数已折叠，原长 ${v.length} 字符]`
        changed = true
      }
    }
    return changed ? next : rawArgs
  }

  return msgs.map((m, idx) => {
    if (idx >= cutoff) return m

    if (m.role === 'assistant' && Array.isArray(m.content)) {
      let changed = false
      const nextContent = m.content.map((block) => {
        if (block && typeof block === 'object' && block.type === 'toolCall') {
          const tc = block as { type: 'toolCall'; id: string; name: string; arguments: Record<string, unknown> }
          const prunedArgs = compactArgs(tc.name, tc.arguments)
          if (prunedArgs !== tc.arguments) {
            changed = true
            return { ...tc, arguments: prunedArgs as Record<string, unknown> }
          }
        }
        return block
      })
      return changed ? ({ ...m, content: nextContent } as Message) : m
    }

    if (m.role === 'toolResult' && Array.isArray(m.content)) {
      let changed = false
      const nextContent = m.content.map((block) => {
        if (block && typeof block === 'object' && block.type === 'text') {
          const tb = block as TextContent
          if (tb.text.length > 1600) {
            changed = true
            return {
              ...tb,
              text: `${tb.text.slice(0, 500)}\n... [历史工具输出已折叠，原长 ${tb.text.length} 字符；如需原文请重新查询]`,
            }
          }
        }
        return block
      })
      return changed ? ({ ...m, content: nextContent } as Message) : m
    }

    return m
  })
}

/**
 * 将节点配置的思考强度映射为 pi-ai 的 ThinkingLevel。
 * - 'off' -> undefined（显式关闭思考）
 * - 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' -> 对应强度
 * - 'max' -> 'xhigh'
 * - 空字符串 / 'auto' -> 若模型本身支持思考则默认 'medium'，否则 undefined
 */
function resolvePiReasoningLevel(
  raw: string | undefined,
  modelSupportsReasoning: boolean,
): ThinkingLevel | undefined {
  const key = (raw ?? '').trim().toLowerCase()
  if (!key || key === 'auto') {
    return modelSupportsReasoning ? 'medium' : undefined
  }
  if (key === 'off' || key === 'none') return undefined
  if (key === 'minimal' || key === 'low' || key === 'medium' || key === 'high' || key === 'xhigh') {
    return key
  }
  if (key === 'max') return 'xhigh'
  return modelSupportsReasoning ? 'medium' : undefined
}

export async function piRunAgent(opts: {
  bundle: PiModelBundle
  system: string
  prompt?: string
  messages?: InputMessageLike[]
  tools?: Record<string, PiToolDef>
  maxSteps?: number
  /** 是否开启并发工具执行（默认 false 串行，开启后同轮多个工具并行执行） */
  parallelTools?: boolean
  /** 思考强度（空/auto=自动，off=关闭，minimal/low/medium/high/xhigh/max） */
  reasoningEffort?: string
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  shouldStop?: () => boolean
  stopOnToolNames?: string[]
  /** When set, Pi's stateful Agent + SQLite store owns and persists the session transcript. */
  sessionId?: string
  nodeId?: string
  sessionTitle?: string
  summary?: string
  /** Replace Pi's stored history with `messages` before running (e.g. edit-and-resend / regenerate). */
  resetHistory?: boolean
  /** Truncate Pi's stored session to the first N user turns (preserving earlier toolCall/toolResult). */
  truncateToUserTurns?: number
  onText?: (fullText: string) => void
  onReasoning?: (fullReasoning: string) => void
  onEvent?: (ev: AgentEvent) => void
  onRetry?: (attempt: number, maxAttempts: number, delayMs: number, errorMessage: string) => void
}): Promise<{ text: string; steps: number; messages: AgentMessage[]; sessionMessageCount?: number }> {
  const allMessages = await toPiMessages(
    { prompt: opts.prompt, messages: opts.messages },
    opts.bundle,
  )

  // Split history vs the final prompt message(s) for `runAgentLoop`
  let history: Message[] = []
  let prompts: UserMessage[] = []
  if (allMessages.length > 0 && allMessages[allMessages.length - 1].role === 'user') {
    history = allMessages.slice(0, -1)
    prompts = [allMessages[allMessages.length - 1] as UserMessage]
  } else {
    history = allMessages
    prompts = [{ role: 'user', content: opts.prompt ?? '', timestamp: Date.now() }]
  }

  const piTools = opts.tools ? convertToPiAgentTools(opts.tools) : []
  const maxTurns =
    typeof opts.maxSteps === 'number' && Number.isFinite(opts.maxSteps) && opts.maxSteps > 0
      ? Math.max(1, Math.round(opts.maxSteps))
      : Number.POSITIVE_INFINITY
  const stopNames = new Set(opts.stopOnToolNames ?? [])
  const nextTurn = turnChannel(opts.nodeId)
  let turnTools: string[] = []

  const isNonEmptyUserMsg = (m: AgentMessage): boolean => {
    if (m.role !== 'user') return false
    if (typeof m.content === 'string') return m.content.trim().length > 0
    if (Array.isArray(m.content)) {
      return m.content.some((part) => {
        if (!part || typeof part !== 'object') return false
        if (part.type === 'image') return true
        if (part.type === 'text') return String(part.text ?? '').trim().length > 0
        return false
      })
    }
    return false
  }

  // Stateful Pi session management: reuse Pi's Agent transcript (including prior tool calls/results)
  const sessionId = opts.sessionId?.trim() || ''
  const sessionAgent = sessionId ? getOrCreatePiAgent(sessionId) : null
  let baseMessages: AgentMessage[] = history
  if (sessionAgent) {
    // 清理可能因异常中断残留的空 user 消息（如 content === ""）
    sessionAgent.state.messages = sessionAgent.state.messages.filter(
      (m) => m.role !== 'user' || isNonEmptyUserMsg(m),
    )

    if (typeof opts.truncateToUserTurns === 'number' && opts.truncateToUserTurns >= 0) {
      const truncated = truncatePiSessionToUserTurns(sessionId, opts.truncateToUserTurns)
      if (!truncated && opts.resetHistory) {
        sessionAgent.state.messages = [...history]
      }
    } else if (opts.resetHistory) {
      sessionAgent.state.messages = [...history]
    } else if (history.length > 0) {
      // 若 Pi 会话为空，或界面可见的聊天轮数多于后端 pi_sessions（例如刷新/中断/切换 ACP 后后端缺历史），
      // 立即以界面可见的 history 重新对齐，保证智能体永远能看到界面上的完整聊天记录
      const piUserTurns = sessionAgent.state.messages.filter(isNonEmptyUserMsg).length
      const uiUserTurns = history.filter(isNonEmptyUserMsg).length
      if (sessionAgent.state.messages.length === 0 || uiUserTurns > piUserTurns) {
        sessionAgent.state.messages = [...history]
      }
    }
    sessionAgent.state.systemPrompt = opts.system
    sessionAgent.state.model = opts.bundle.model
    sessionAgent.state.tools = piTools
    baseMessages = [...sessionAgent.state.messages]
  }

  let turnCount = 0
  let latestAssistantText = ''
  let streamingText = ''
  let streamingReasoning = ''
  let lastEmit = 0
  let fatalError = ''
  let consecutiveRetries = 0

  const accumulatedNewMessages: AgentMessage[] = []
  let isFirstRun = true

  const reqMaxTokens = resolveRequestMaxTokens(opts.bundle.model, opts.maxTokens)
  const resolvedReasoning = resolvePiReasoningLevel(
    opts.reasoningEffort,
    Boolean(opts.bundle.model.reasoning),
  )
  // 若用户显式选择了非 off 的思考强度，而模型未被正则自动识别为 reasoning 模型，强制开启 reasoning 标记以传递参数
  const effectiveModel =
    resolvedReasoning && !opts.bundle.model.reasoning
      ? ({ ...opts.bundle.model, reasoning: true } as Model<Api>)
      : opts.bundle.model
  const loopConfig = {
    model: effectiveModel,
    apiKey: opts.bundle.apiKey,
    toolExecution: (opts.parallelTools ? 'parallel' : 'sequential') as 'parallel' | 'sequential',
    ...(resolvedReasoning ? { reasoning: resolvedReasoning } : {}),
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    ...(reqMaxTokens !== undefined ? { maxTokens: reqMaxTokens } : {}),
    convertToLlm: (msgs: AgentMessage[]) =>
      pruneStaleToolPayloadsForLlm(
        msgs.filter(
          (m): m is Message =>
            m.role === 'user' || m.role === 'assistant' || m.role === 'toolResult',
        ),
        6,
      ),
    shouldStopAfterTurn: ({
      message,
      toolResults,
    }: {
      message: AssistantMessage
      toolResults: Array<{ toolName: string }>
    }) => {
      if (message.stopReason === 'error') {
        fatalError = message.errorMessage || '智能体执行失败'
        return true
      }
      turnCount += 1
      consecutiveRetries = 0
      if (opts.shouldStop?.()) return true
      if (nextTurn) {
        turnTools = toolResults.map((result) => result.toolName)
        return true
      }
      if (stopNames.size > 0 && toolResults.some((tr) => stopNames.has(tr.toolName))) {
        return true
      }
      if (turnCount >= maxTurns) return true
      return false
    },
  }

  const handleEvent = (ev: AgentEvent) => {
    opts.onEvent?.(ev)
    if (ev.type === 'message_start' && ev.message.role === 'assistant') {
      streamingText = ''
      streamingReasoning = ''
    } else if (ev.type === 'message_update') {
      const ae = ev.assistantMessageEvent
      if (ae.type === 'text_delta') {
        streamingText += ae.delta
        const now = Date.now()
        if (opts.onText && now - lastEmit >= 40) {
          lastEmit = now
          opts.onText(streamingText)
        }
      } else if (ae.type === 'thinking_delta') {
        streamingReasoning += ae.delta
        const now = Date.now()
        if (opts.onReasoning && now - lastEmit >= 40) {
          lastEmit = now
          opts.onReasoning(streamingReasoning)
        }
      }
    } else if (ev.type === 'message_end' && ev.message.role === 'assistant') {
      const am = ev.message as AssistantMessage
      if (am.stopReason === 'error') {
        fatalError = am.errorMessage || '智能体调用模型失败'
        return
      }
      const extracted = extractAssistantText(am)
      if (extracted.text.trim()) {
        latestAssistantText = extracted.text
        opts.onText?.(latestAssistantText)
      }
    }
  }

  const stripTrailingErrorAssistant = (msgs: AgentMessage[]) => {
    while (msgs.length > 0) {
      const last = msgs[msgs.length - 1]
      if (last.role === 'assistant' && (last as AssistantMessage).stopReason === 'error') {
        msgs.pop()
      } else {
        break
      }
    }
  }

  while (true) {
    fatalError = ''
    turnTools = []
    let thrownErr: unknown = null
    try {
      let batch: AgentMessage[]
      if (isFirstRun) {
        isFirstRun = false
        const context: AgentContext = {
          systemPrompt: opts.system,
          messages: [...baseMessages],
          tools: piTools,
        }
        batch = await runAgentLoop(prompts, context, loopConfig, handleEvent, opts.signal)
      } else {
        const context: AgentContext = {
          systemPrompt: opts.system,
          messages: [...baseMessages, ...accumulatedNewMessages],
          tools: piTools,
        }
        batch = await runAgentLoopContinue(context, loopConfig, handleEvent, opts.signal)
      }
      accumulatedNewMessages.push(...batch)
    } catch (err) {
      thrownErr = err
    }

    const errToCheck = thrownErr ?? (fatalError ? new Error(fatalError) : null)
    if (!errToCheck) {
      if (!nextTurn || !turnTools.length || opts.shouldStop?.()) break
      const resume = await nextTurn(turnCount, turnTools, [...stopNames], opts.signal)
      if (!resume || turnCount >= maxTurns || opts.signal?.aborted) break
      continue
    }

    const errMsg = errToCheck instanceof Error ? errToCheck.message : String(errToCheck)
    if (
      !opts.shouldStop?.() &&
      consecutiveRetries < AGENT_RETRY_DELAYS_MS.length &&
      isRetryableNetworkError(errToCheck, opts.signal)
    ) {
      stripTrailingErrorAssistant(accumulatedNewMessages)
      // 若首轮直接抛错导致 prompts 尚未写入上下文，补回 prompts 以便 continue 续跑
      if (accumulatedNewMessages.length === 0) {
        accumulatedNewMessages.push(...prompts)
      }
      const delayMs = AGENT_RETRY_DELAYS_MS[consecutiveRetries]
      consecutiveRetries += 1
      opts.onRetry?.(consecutiveRetries, AGENT_RETRY_DELAYS_MS.length, delayMs, errMsg)
      await sleepWithAbort(delayMs, opts.signal)
      continue
    }

    if (thrownErr) {
      throw thrownErr
    }
    if (fatalError && !latestAssistantText && !opts.shouldStop?.()) {
      if (!opts.signal?.aborted && isStatus404Or405(fatalError)) {
        const retryBundle = nextV1FallbackBundle(opts.bundle)
        if (retryBundle) {
          return await piRunAgent({ ...opts, bundle: retryBundle })
        }
      }
      throw new Error(fatalError)
    }
    break
  }

  stripTrailingErrorAssistant(accumulatedNewMessages)
  const newMessages = accumulatedNewMessages.filter(
    (m) => m.role !== 'user' || isNonEmptyUserMsg(m),
  )

  if (sessionAgent && sessionId && newMessages.length > 0) {
    sessionAgent.state.messages = [...baseMessages, ...newMessages]
    savePiSession(sessionId, {
      nodeId: opts.nodeId,
      title: opts.sessionTitle,
      summary: opts.summary,
      messages: [...sessionAgent.state.messages],
    })
  }

  return {
    text: latestAssistantText,
    steps: Math.max(1, turnCount),
    messages: newMessages,
    ...(sessionAgent ? { sessionMessageCount: sessionAgent.state.messages.length } : {}),
  }
}

export interface PiSystemPromptOptions {
  /** Custom preamble overriding Pi's default preamble. */
  customPrompt?: string
  /** Force exact full system prompt (opaque override, e.g. from SystemPrompt node). */
  forceSystemPrompt?: string
  /** Registered tools map to build Pi's `<tools>` section. */
  tools?: Record<string, PiToolDef>
  /** Extra guideline bullets appended to Pi's `<rules>` section. */
  promptGuidelines?: string[]
  /** Optional user-defined extra prompt appended as `<addendum>`. */
  appendSystemPrompt?: string
  /** Additional XML-wrapped sections keyed by tag name (e.g. `tool_context`, `storyboard`, `summary`). */
  sections?: Record<string, string | undefined>
  /** Working directory (formatted with forward slashes, matching Pi). */
  cwd?: string
  /** 是否开启并发工具执行提示（仅在节点打开并发开关时注入） */
  parallelTools?: boolean
}

const PI_DEFAULT_PREAMBLE =
  'You are an assistant running inside pi, an agent harness inside CreateFlow. Help users inspect context, run tools, and complete tasks.'

/**
 * Build a minimal, section-structured system prompt modeled directly on Pi's
 * `packages/coding-agent/src/core/system-prompt.ts` (`preamble` + XML-tagged sections).
 */
export function buildPiSystemPrompt(opts: PiSystemPromptOptions = {}): string {
  if (opts.forceSystemPrompt !== undefined) {
    return opts.forceSystemPrompt
  }

  const promptSections: Record<string, string> = {}
  promptSections.preamble = opts.customPrompt?.trim() || PI_DEFAULT_PREAMBLE

  if (!opts.customPrompt?.trim()) {
    const toolEntries = Object.entries(opts.tools ?? {})
    const toolLines =
      toolEntries.length > 0
        ? toolEntries
            .map(([name, def]) => {
              const snippet = (def.description || '')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 140)
              return snippet ? `- ${name}: ${snippet}` : `- ${name}`
            })
            .join('\n')
        : '(none)'
    promptSections.tools = `${toolLines}\n\nAdditional tools may be available.`

    const rules: string[] = []
    const seen = new Set<string>()
    const addRule = (rule: string) => {
      const normalized = rule.trim()
      if (!normalized || seen.has(normalized)) return
      seen.add(normalized)
      rules.push(normalized)
    }
    for (const r of opts.promptGuidelines ?? []) addRule(r)
    if (opts.parallelTools) {
      addRule(
        '多个互不依赖的普通工具调用可在同一轮回复中并发发出；智能体通信工具（send_agent_message / report_to_parent / 向子智能体派发任务）单轮回复内对同一个目标智能体最多只能调用 1 次（不同目标可分别调用）',
      )
    } else {
      addRule(
        '智能体通信工具（send_agent_message / report_to_parent / 向子智能体派发任务）单轮回复内对同一个目标智能体最多只能调用 1 次（不同目标可分别调用）',
      )
    }
    addRule('Be concise in your responses')
    addRule('Show file paths clearly when working with files')
    promptSections.rules = rules.map((r) => `- ${r}`).join('\n')
  }

  if (opts.appendSystemPrompt?.trim()) {
    promptSections.addendum = opts.appendSystemPrompt.trim()
  }

  if (opts.cwd?.trim()) {
    promptSections.cwd = opts.cwd.trim().replace(/\\/g, '/')
  }

  for (const [name, content] of Object.entries(opts.sections ?? {})) {
    const trimmed = content?.trim()
    if (trimmed && name !== 'preamble') {
      promptSections[name] = trimmed
    }
  }

  const parts: string[] = [promptSections.preamble]
  for (const [name, content] of Object.entries(promptSections)) {
    if (name !== 'preamble') {
      parts.push(`<${name}>\n${content}\n</${name}>`)
    }
  }
  return parts.join('\n\n')
}
