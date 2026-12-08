import { resolveCredential } from '../storage/credentials'

export interface WebSearchResultItem {
  title: string
  url: string
  snippet: string
  summary?: string
  content?: string
  rerank_score?: number
}

export interface WebSearchRequest {
  query: string
  count?: number
  oriQuestion?: string
  localization?: string
  needContent?: boolean
  baseUrl?: string
  apiKeyEnv?: string
  timeoutSec?: number
}

export interface WebSearchResponse {
  query: string
  count: number
  results: WebSearchResultItem[]
}

export interface WebFetchRequest {
  url: string
  baseUrl?: string
  apiKeyEnv?: string
  timeoutSec?: number
}

export interface WebFetchResponse {
  url: string
  title: string
  content: string
}

const DEFAULT_DEEPSEEK_BASE = 'https://api.deepseek.com'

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

function extractDeepSeekError(status: number, raw: string, label: string): string {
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
  return `DeepSeek ${label} 请求失败 (${status})：${msg || `HTTP ${status}`}`
}

/** 调用 DeepSeek Search API（POST /v1/tools/search） */
export async function runWebSearch(req: WebSearchRequest): Promise<WebSearchResponse> {
  const query = req.query.trim()
  if (!query) throw new Error('搜索关键词不能为空')
  const count = Math.max(1, Math.min(50, Math.round(Number(req.count ?? 10) || 10)))
  const timeoutMs = Math.max(5, Math.min(120, Number(req.timeoutSec ?? 25) || 25)) * 1000
  const apiKey = resolveDeepSeekKey(req.apiKeyEnv)
  const endpoint = `${normalizeBaseUrl(req.baseUrl)}/v1/tools/search`

  const body: Record<string, unknown> = {
    query: query.slice(0, 128),
    count,
    need_content: req.needContent === true,
  }
  if (req.oriQuestion?.trim()) {
    body.ori_question = req.oriQuestion.trim().slice(0, 128)
  }
  if (req.localization?.trim()) {
    body.localization = req.localization.trim()
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const raw = await res.text()
  if (!res.ok) {
    throw new Error(extractDeepSeekError(res.status, raw, 'Search API'))
  }
  const data = JSON.parse(raw) as { results?: WebSearchResultItem[] }
  const results = Array.isArray(data.results) ? data.results : []
  return { query, count: results.length, results }
}

/** 调用 DeepSeek Fetch API（POST /v1/tools/fetch） */
export async function runWebFetch(req: WebFetchRequest): Promise<WebFetchResponse> {
  const targetUrl = req.url.trim()
  if (!/^https?:\/\//i.test(targetUrl)) {
    throw new Error('请输入有效的 http:// 或 https:// 网址')
  }
  const timeoutMs = Math.max(5, Math.min(120, Number(req.timeoutSec ?? 25) || 25)) * 1000
  const apiKey = resolveDeepSeekKey(req.apiKeyEnv)
  const endpoint = `${normalizeBaseUrl(req.baseUrl)}/v1/tools/fetch`

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ url: targetUrl.slice(0, 8192) }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const raw = await res.text()
  if (!res.ok) {
    throw new Error(extractDeepSeekError(res.status, raw, 'Fetch API'))
  }
  const data = JSON.parse(raw) as { title?: string; content?: string }
  return {
    url: targetUrl,
    title: String(data.title ?? '').trim(),
    content: String(data.content ?? '').trim(),
  }
}
