import { resolveCredential } from '../storage/credentials'
import {
  formatAgentReachItemsAsMarkdown,
  normalizeAgentReachChannel,
  runAgentReachCommand,
} from './agentReachRunner'

export type WebSearchProvider = 'deepseek' | 'agent-reach'

export interface WebSearchResultItem {
  title: string
  url: string
  snippet: string
  site_name?: string
  published_at?: string
}

export interface WebSearchRequest {
  provider?: WebSearchProvider
  query: string
  count?: number
  oriQuestion?: string
  baseUrl?: string
  apiKeyEnv?: string
  channel?: string
  cliPath?: string
  timeoutSec?: number
}

export interface WebSearchResponse {
  provider: WebSearchProvider
  model: string
  query: string
  answer: string
  count: number
  results: WebSearchResultItem[]
}

export interface WebFetchRequest {
  provider?: WebSearchProvider
  url: string
  baseUrl?: string
  apiKeyEnv?: string
  cliPath?: string
  timeoutSec?: number
}

export interface WebFetchResponse {
  provider: WebSearchProvider
  model: string
  url: string
  title: string
  content: string
  sources: WebSearchResultItem[]
}

const DEFAULT_DEEPSEEK_BASE = 'https://api.deepseek.com'
const DEEPSEEK_WEB_SEARCH_MODEL = 'deepseek-flash'

function normalizeAnthropicMessagesUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '') || DEFAULT_DEEPSEEK_BASE
  if (trimmed.endsWith('/anthropic/v1/messages')) return trimmed
  if (trimmed.endsWith('/anthropic/v1')) return `${trimmed}/messages`
  if (trimmed.endsWith('/anthropic')) return `${trimmed}/v1/messages`
  if (trimmed.endsWith('/v1')) return `${trimmed.slice(0, -3)}/anthropic/v1/messages`
  return `${trimmed}/anthropic/v1/messages`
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

interface ParsedAnthropicWebOutput {
  answer: string
  sources: WebSearchResultItem[]
  toolUsed: boolean
}

function parseAnthropicWebPayload(data: Record<string, unknown>): ParsedAnthropicWebOutput {
  const textParts: string[] = []
  const sources: WebSearchResultItem[] = []
  const seenUrls = new Set<string>()
  let toolUsed = false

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

  const blocks = Array.isArray(data.content) ? data.content : []
  for (const rawBlock of blocks) {
    if (!rawBlock || typeof rawBlock !== 'object') continue
    const block = rawBlock as Record<string, unknown>
    const bType = String(block.type ?? '')

    if (bType === 'server_tool_use') {
      toolUsed = true
      continue
    }

    // 1. 提取 web_search_tool_result / read_url 结果块里的真实搜索条目
    if (bType.endsWith('_tool_result') && Array.isArray(block.content)) {
      toolUsed = true
      for (const item of block.content) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Record<string, unknown>
        if (typeof rec.url === 'string' && rec.url.trim()) {
          pushSource({
            title: typeof rec.title === 'string' ? rec.title : '',
            url: rec.url,
            snippet:
              typeof rec.snippet === 'string'
                ? rec.snippet
                : typeof rec.content === 'string'
                  ? rec.content.slice(0, 600)
                  : '',
            site_name: typeof rec.site_name === 'string' ? rec.site_name : undefined,
            published_at:
              typeof rec.published_at === 'string'
                ? rec.published_at
                : typeof rec.page_age === 'string'
                  ? rec.page_age
                  : undefined,
          })
        }
      }
      continue
    }

    // 2. 提取最终文本回复及其 citations 引用
    if (bType === 'text') {
      if (typeof block.text === 'string' && block.text.trim()) {
        textParts.push(block.text.trim())
      }
      const citations = Array.isArray(block.citations) ? block.citations : []
      for (const rawCit of citations) {
        if (!rawCit || typeof rawCit !== 'object') continue
        const cit = rawCit as Record<string, unknown>
        if (typeof cit.url === 'string' && cit.url.trim()) {
          pushSource({
            title: typeof cit.title === 'string' ? cit.title : '',
            url: cit.url,
            snippet: typeof cit.cited_text === 'string' ? cit.cited_text : '',
          })
        }
      }
    }
  }

  return {
    answer: textParts.join('\n\n').trim(),
    sources,
    toolUsed,
  }
}

async function callDeepSeekAnthropicWeb(opts: {
  prompt: string
  tools: Array<{ type: string; name: string }>
  baseUrl?: string
  apiKeyEnv?: string
  timeoutSec?: number
}): Promise<{ model: string; parsed: ParsedAnthropicWebOutput }> {
  const model = DEEPSEEK_WEB_SEARCH_MODEL
  const timeoutMs = Math.max(10, Math.min(180, Number(opts.timeoutSec ?? 60) || 60)) * 1000
  const apiKey = resolveDeepSeekKey(opts.apiKeyEnv)
  const endpoint = normalizeAnthropicMessagesUrl(opts.baseUrl)

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      tools: opts.tools,
      messages: [{ role: 'user', content: opts.prompt }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const raw = await res.text()
  if (!res.ok) {
    throw new Error(extractDeepSeekError(res.status, raw))
  }
  const data = JSON.parse(raw) as Record<string, unknown>
  return { model, parsed: parseAnthropicWebPayload(data) }
}

/** 联网搜索（支持 DeepSeek 模型内置联网 与 本地 agent-reach CLI） */
export async function runWebSearch(req: WebSearchRequest): Promise<WebSearchResponse> {
  const query = req.query.trim()
  if (!query) throw new Error('搜索关键词不能为空')
  const count = Math.max(1, Math.min(30, Math.round(Number(req.count ?? 10) || 10)))
  const provider: WebSearchProvider = req.provider === 'agent-reach' ? 'agent-reach' : 'deepseek'

  if (provider === 'agent-reach') {
    const channel = normalizeAgentReachChannel(req.channel)
    const timeoutSec = Math.max(10, Math.min(180, Math.round(Number(req.timeoutSec ?? 60) || 60)))
    const env = await runAgentReachCommand(
      [channel, 'search', query, '--limit', String(count), '--timeout', String(timeoutSec)],
      { cliPath: req.cliPath, timeoutSec },
    )
    const items = Array.isArray(env.items) ? env.items : []
    const results: WebSearchResultItem[] = items.slice(0, count).map((item) => {
      const url = String(item.url ?? '').trim()
      const title = String(item.title ?? '').trim() || url || '（无标题）'
      const snippet = String(item.text ?? '').trim().slice(0, 600)
      return {
        title,
        url,
        snippet,
        ...(item.author ? { site_name: String(item.author).trim() } : {}),
        ...(item.published_at ? { published_at: String(item.published_at).trim() } : {}),
      }
    })
    const backendLabel = String(env.backend ?? '').trim()
    return {
      provider: 'agent-reach',
      model: `agent-reach:${channel}${backendLabel ? `/${backendLabel}` : ''}`,
      query,
      answer: formatAgentReachItemsAsMarkdown(items.slice(0, count)),
      count: results.length,
      results,
    }
  }

  const prompt = [
    `请务必调用 deepseek_web_search 工具实时检索以下关键词，并基于检索结果给出客观、准确的中文整理（不要凭记忆编造未检索到的信息）：`,
    `搜索词：${query}`,
    req.oriQuestion?.trim() ? `原始问题背景：${req.oriQuestion.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  const { model, parsed } = await callDeepSeekAnthropicWeb({
    prompt,
    tools: [
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
    ],
    baseUrl: req.baseUrl,
    apiKeyEnv: req.apiKeyEnv,
    timeoutSec: req.timeoutSec,
  })
  const results = parsed.sources.slice(0, count)
  if (!parsed.toolUsed && results.length === 0) {
    throw new Error(`DeepSeek 服务端未触发联网搜索工具，拒绝返回未验证内容（query: ${query}）`)
  }
  return {
    provider: 'deepseek',
    model,
    query,
    answer: parsed.answer,
    count: results.length,
    results,
  }
}

/** 网页读取（支持 DeepSeek 模型内置读取 与 本地 agent-reach read 自动分流） */
export async function runWebFetch(req: WebFetchRequest): Promise<WebFetchResponse> {
  const targetUrl = req.url.trim()
  if (!/^https?:\/\//i.test(targetUrl)) {
    throw new Error('请输入有效的 http:// 或 https:// 网址')
  }
  const provider: WebSearchProvider = req.provider === 'agent-reach' ? 'agent-reach' : 'deepseek'

  if (provider === 'agent-reach') {
    const timeoutSec = Math.max(10, Math.min(180, Math.round(Number(req.timeoutSec ?? 60) || 60)))
    const env = await runAgentReachCommand(['read', targetUrl, '--timeout', String(timeoutSec)], {
      cliPath: req.cliPath,
      timeoutSec,
    })
    const items = Array.isArray(env.items) ? env.items : []
    const content = formatAgentReachItemsAsMarkdown(items)
    const sources: WebSearchResultItem[] = items
      .filter((item) => Boolean(String(item.url ?? '').trim() || String(item.title ?? '').trim()))
      .map((item) => ({
        title: String(item.title ?? '').trim() || String(item.url ?? targetUrl).trim(),
        url: String(item.url ?? targetUrl).trim(),
        snippet: String(item.text ?? '').trim().slice(0, 600),
        ...(item.author ? { site_name: String(item.author).trim() } : {}),
        ...(item.published_at ? { published_at: String(item.published_at).trim() } : {}),
      }))
    const channelLabel = String(env.channel ?? 'read').trim() || 'read'
    const backendLabel = String(env.backend ?? '').trim()
    const title = String(items[0]?.title ?? '').trim() || sources[0]?.title || targetUrl
    return {
      provider: 'agent-reach',
      model: `agent-reach:${channelLabel}${backendLabel ? `/${backendLabel}` : ''}`,
      url: targetUrl,
      title,
      content,
      sources,
    }
  }

  const prompt = `请务必调用 deepseek_read_url 工具真实读取以下网页，并将页面核心正文整理为清晰简洁的 Markdown（严禁凭记忆编造，若网页无法访问请如实说明）：\n${targetUrl}`
  const { model, parsed } = await callDeepSeekAnthropicWeb({
    prompt,
    tools: [
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
    ],
    baseUrl: req.baseUrl,
    apiKeyEnv: req.apiKeyEnv,
    timeoutSec: req.timeoutSec,
  })
  if (!parsed.toolUsed && parsed.sources.length === 0) {
    throw new Error(`DeepSeek 服务端未触发网页读取工具，拒绝返回未验证内容（${targetUrl}）`)
  }
  const title = parsed.sources.find((s) => s.url === targetUrl)?.title || parsed.sources[0]?.title || targetUrl
  return {
    provider: 'deepseek',
    model,
    url: targetUrl,
    title,
    content: parsed.answer,
    sources: parsed.sources,
  }
}
