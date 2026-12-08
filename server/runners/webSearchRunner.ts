import { resolveCredential } from '../storage/credentials'

export interface WebSearchResultItem {
  title: string
  url: string
  snippet: string
  site_name?: string
  published_at?: string
}

export interface WebSearchRequest {
  query: string
  count?: number
  oriQuestion?: string
  model?: string
  baseUrl?: string
  apiKeyEnv?: string
  timeoutSec?: number
}

export interface WebSearchResponse {
  model: string
  query: string
  answer: string
  count: number
  results: WebSearchResultItem[]
}

export interface WebFetchRequest {
  url: string
  model?: string
  baseUrl?: string
  apiKeyEnv?: string
  timeoutSec?: number
}

export interface WebFetchResponse {
  model: string
  url: string
  title: string
  content: string
  sources: WebSearchResultItem[]
}

const DEFAULT_DEEPSEEK_BASE = 'https://api.deepseek.com'
const DEFAULT_DEEPSEEK_MODEL = 'deepseek-chat'

function normalizeBaseUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '')
  return trimmed || DEFAULT_DEEPSEEK_BASE
}

function resolveDeepSeekKey(apiKeyEnv?: string): string {
  const envName = (apiKeyEnv ?? '').trim() || 'DEEPSEEK_API_KEY'
  const hit = resolveCredential(envName) ?? resolveCredential('DEEPSEEK_API_KEY')
  if (!hit) {
    throw new Error(`未配置密钥「${envName}」，请前往「设置 → 密钥」填写 DeepSeek API Key`)
  }
  return hit
}

function extractDeepSeekError(status: number, raw: string): string {
  let msg = raw.trim().slice(0, 260)
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; message?: unknown; detail?: unknown }
    const pick = (v: unknown): string => {
      if (typeof v === 'string') return v.trim()
      if (v && typeof v === 'object') {
        const obj = v as { message?: unknown; error?: unknown }
        if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim()
        if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim()
        return JSON.stringify(v).slice(0, 260)
      }
      return ''
    }
    msg = pick(parsed.error) || pick(parsed.message) || pick(parsed.detail) || msg
  } catch {
    /* ignore */
  }
  return `DeepSeek 内置联网请求失败 (${status})：${msg || `HTTP ${status}`}`
}

interface ParsedResponsesOutput {
  answer: string
  sources: WebSearchResultItem[]
}

function parseResponsesPayload(data: Record<string, unknown>): ParsedResponsesOutput {
  const textParts: string[] = []
  const sources: WebSearchResultItem[] = []
  const seenUrls = new Set<string>()

  const pushSource = (item: Partial<WebSearchResultItem>) => {
    const url = String(item.url ?? '').trim()
    if (!url || seenUrls.has(url)) return
    seenUrls.add(url)
    sources.push({
      title: String(item.title ?? '').trim() || url,
      url,
      snippet: String(item.snippet ?? '').trim(),
      ...(item.site_name ? { site_name: String(item.site_name).trim() } : {}),
      ...(item.published_at ? { published_at: String(item.published_at).trim() } : {}),
    })
  }

  const output = Array.isArray(data.output) ? data.output : []
  for (const rawItem of output) {
    if (!rawItem || typeof rawItem !== 'object') continue
    const item = rawItem as Record<string, unknown>

    // 1. 提取 web_search_call 中的来源列表
    if (item.type === 'web_search_call' && item.action && typeof item.action === 'object') {
      const action = item.action as { sources?: unknown[] }
      if (Array.isArray(action.sources)) {
        for (const s of action.sources) {
          if (!s || typeof s !== 'object') continue
          const src = s as Record<string, unknown>
          pushSource({
            title: String(src.title ?? ''),
            url: String(src.url ?? ''),
            snippet: String(src.snippet ?? ''),
            site_name: typeof src.site_name === 'string' ? src.site_name : undefined,
            published_at: typeof src.published_at === 'string' ? src.published_at : undefined,
          })
        }
      }
    }

    // 2. 提取 message 文本与 url_citation 引用
    if (item.type === 'message' && Array.isArray(item.content)) {
      for (const rawBlock of item.content) {
        if (!rawBlock || typeof rawBlock !== 'object') continue
        const block = rawBlock as Record<string, unknown>
        if (typeof block.text === 'string' && block.text.trim()) {
          textParts.push(block.text.trim())
        }
        const annotations = Array.isArray(block.annotations)
          ? block.annotations
          : Array.isArray(block.citations)
            ? block.citations
            : []
        for (const rawAnn of annotations) {
          if (!rawAnn || typeof rawAnn !== 'object') continue
          const ann = rawAnn as Record<string, unknown>
          if (typeof ann.url === 'string' && ann.url.trim()) {
            pushSource({
              title: typeof ann.title === 'string' ? ann.title : '',
              url: ann.url,
              snippet: typeof ann.cited_text === 'string' ? ann.cited_text : '',
            })
          }
        }
      }
    }
  }

  const topOutputText = typeof data.output_text === 'string' ? data.output_text.trim() : ''
  const answer = textParts.join('\n\n').trim() || topOutputText
  return { answer, sources }
}

async function callDeepSeekResponsesWebSearch(opts: {
  input: string
  model?: string
  baseUrl?: string
  apiKeyEnv?: string
  timeoutSec?: number
}): Promise<{ model: string; parsed: ParsedResponsesOutput }> {
  const model = (opts.model ?? '').trim() || DEFAULT_DEEPSEEK_MODEL
  const timeoutMs = Math.max(10, Math.min(180, Number(opts.timeoutSec ?? 60) || 60)) * 1000
  const apiKey = resolveDeepSeekKey(opts.apiKeyEnv)
  const base = normalizeBaseUrl(opts.baseUrl)
  const endpoint = base.endsWith('/v1') ? `${base}/responses` : `${base}/v1/responses`

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      tools: [{ type: 'web_search' }],
      input: opts.input,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const raw = await res.text()
  if (!res.ok) {
    throw new Error(extractDeepSeekError(res.status, raw))
  }
  const data = JSON.parse(raw) as Record<string, unknown>
  return { model, parsed: parseResponsesPayload(data) }
}

/** 调用 DeepSeek 模型内置联网搜索（POST /v1/responses + tools: [{ type: "web_search" }]，免独立搜索费） */
export async function runWebSearch(req: WebSearchRequest): Promise<WebSearchResponse> {
  const query = req.query.trim()
  if (!query) throw new Error('搜索关键词不能为空')
  const count = Math.max(1, Math.min(30, Math.round(Number(req.count ?? 10) || 10)))
  const prompt = [
    `请务必使用内置联网搜索工具检索以下关键词，并给出客观、准确、带来源信息的中文整理结果（尽量覆盖最多 ${count} 条高质量来源）：`,
    `搜索词：${query}`,
    req.oriQuestion?.trim() ? `原始问题背景：${req.oriQuestion.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  const { model, parsed } = await callDeepSeekResponsesWebSearch({
    input: prompt,
    model: req.model,
    baseUrl: req.baseUrl,
    apiKeyEnv: req.apiKeyEnv,
    timeoutSec: req.timeoutSec,
  })
  const results = parsed.sources.slice(0, count)
  return {
    model,
    query,
    answer: parsed.answer,
    count: results.length,
    results,
  }
}

/** 调用 DeepSeek 模型内置联网读取指定网页内容（免独立抓取费） */
export async function runWebFetch(req: WebFetchRequest): Promise<WebFetchResponse> {
  const targetUrl = req.url.trim()
  if (!/^https?:\/\//i.test(targetUrl)) {
    throw new Error('请输入有效的 http:// 或 https:// 网址')
  }
  const prompt = `请使用内置联网工具读取并提取以下网页的核心正文内容，以清晰简洁的 Markdown 格式输出（保留关键数据、事实与小标题，不要编造未出现的信息）：\n${targetUrl}`
  const { model, parsed } = await callDeepSeekResponsesWebSearch({
    input: prompt,
    model: req.model,
    baseUrl: req.baseUrl,
    apiKeyEnv: req.apiKeyEnv,
    timeoutSec: req.timeoutSec,
  })
  const title = parsed.sources.find((s) => s.url === targetUrl)?.title || parsed.sources[0]?.title || targetUrl
  return {
    model,
    url: targetUrl,
    title,
    content: parsed.answer,
    sources: parsed.sources,
  }
}
