import { resolveCredential } from '../storage/credentials'

export type WebSearchProvider = 'free' | 'deepseek'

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
  needContent?: boolean
  provider?: WebSearchProvider
  baseUrl?: string
  apiKeyEnv?: string
  timeoutSec?: number
}

export interface WebSearchResponse {
  provider: WebSearchProvider
  query: string
  count: number
  results: WebSearchResultItem[]
}

export interface WebFetchRequest {
  url: string
  provider?: WebSearchProvider
  baseUrl?: string
  apiKeyEnv?: string
  timeoutSec?: number
}

export interface WebFetchResponse {
  provider: WebSearchProvider
  url: string
  title: string
  content: string
}

const DEFAULT_DEEPSEEK_BASE = 'https://api.deepseek.com'
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function normalizeBaseUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '')
  return trimmed || DEFAULT_DEEPSEEK_BASE
}

function resolveDeepSeekKey(apiKeyEnv?: string): string {
  const envName = (apiKeyEnv ?? '').trim() || 'DEEPSEEK_API_KEY'
  const hit = resolveCredential(envName) ?? resolveCredential('DEEPSEEK_API_KEY')
  if (!hit) {
    throw new Error(`未配置密钥「${envName}」，请前往「设置 → 密钥」填写 DeepSeek API Key，或切换为「免费内置（免 Key）」模式`)
  }
  return hit
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function htmlToMarkdown(html: string): { title: string; content: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const title = titleMatch ? stripTags(titleMatch[1]) : ''

  let body = html
  const mainMatch =
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ??
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ??
    html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)
  if (mainMatch?.[1]) body = mainMatch[1]

  body = body
    .replace(/<(script|style|noscript|svg|iframe|template|header|footer|nav|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, (_, t) => `\n# ${stripTags(t)}\n\n`)
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, (_, t) => `\n## ${stripTags(t)}\n\n`)
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, (_, t) => `\n### ${stripTags(t)}\n\n`)
    .replace(/<h[4-6]\b[^>]*>([\s\S]*?)<\/h[4-6]>/gi, (_, t) => `\n#### ${stripTags(t)}\n\n`)
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, text) => {
      const label = stripTags(text)
      if (!label) return ''
      return /^https?:\/\//i.test(href) ? `[${label}](${href})` : label
    })
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, t) => `- ${stripTags(t)}\n`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|tr|blockquote|pre)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')

  const content = decodeHtmlEntities(body)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return { title, content }
}

function parseDdgRedirectUrl(rawHref: string): string {
  const href = decodeHtmlEntities(rawHref).trim()
  if (!href) return ''
  try {
    const full = href.startsWith('//') ? `https:${href}` : href
    const u = new URL(full, 'https://html.duckduckgo.com')
    const uddg = u.searchParams.get('uddg')
    if (uddg) return uddg
    return u.toString()
  } catch {
    return href
  }
}

async function searchDuckDuckGoFree(query: string, count: number, timeoutMs: number): Promise<WebSearchResultItem[]> {
  const endpoint = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`
  const res = await fetch(endpoint, {
    method: 'GET',
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error(`DuckDuckGo HTTP ${res.status}`)
  const html = await res.text()
  const items: WebSearchResultItem[] = []
  const blockRe = /<div[^>]*class="[^"]*\bresult\b[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi
  let m: RegExpExecArray | null
  while ((m = blockRe.exec(html)) !== null && items.length < count) {
    const block = m[1]
    const linkMatch = block.match(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
    if (!linkMatch) continue
    const url = parseDdgRedirectUrl(linkMatch[1])
    const title = stripTags(linkMatch[2])
    if (!url || !title || !/^https?:\/\//i.test(url)) continue
    const snipMatch = block.match(/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
      ?? block.match(/<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i)
    const snippet = snipMatch ? stripTags(snipMatch[1]) : ''
    items.push({ title, url, snippet })
  }
  return items
}

async function searchBingFree(query: string, count: number, timeoutMs: number): Promise<WebSearchResultItem[]> {
  const endpoint = `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${Math.min(50, Math.max(count, 10))}`
  const res = await fetch(endpoint, {
    method: 'GET',
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error(`Bing HTTP ${res.status}`)
  const html = await res.text()
  const items: WebSearchResultItem[] = []
  const liRe = /<li[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/gi
  let m: RegExpExecArray | null
  while ((m = liRe.exec(html)) !== null && items.length < count) {
    const block = m[1]
    const linkMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
    if (!linkMatch) continue
    const url = decodeHtmlEntities(linkMatch[1]).trim()
    const title = stripTags(linkMatch[2])
    if (!url || !title) continue
    const pMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
    const snippet = pMatch ? stripTags(pMatch[1]) : ''
    items.push({ title, url, snippet })
  }
  return items
}

export async function runWebSearch(req: WebSearchRequest): Promise<WebSearchResponse> {
  const query = req.query.trim()
  if (!query) throw new Error('搜索关键词不能为空')
  const count = Math.max(1, Math.min(50, Math.round(Number(req.count ?? 10) || 10)))
  const provider: WebSearchProvider = req.provider === 'deepseek' ? 'deepseek' : 'free'
  const timeoutMs = Math.max(5, Math.min(120, Number(req.timeoutSec ?? 25) || 25)) * 1000

  if (provider === 'deepseek') {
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
      let msg = raw.slice(0, 260)
      try {
        const parsed = JSON.parse(raw) as { error?: { message?: string } | string; message?: string }
        msg =
          (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ??
          parsed.message ??
          msg
      } catch {
        /* ignore */
      }
      throw new Error(`DeepSeek Search API 请求失败 (${res.status})：${msg}`)
    }
    const data = JSON.parse(raw) as { results?: WebSearchResultItem[] }
    const results = Array.isArray(data.results) ? data.results : []
    return { provider: 'deepseek', query, count: results.length, results }
  }

  // 免费内置模式：优先 Bing（国内直连稳定），失败或空结果回退 DuckDuckGo
  let results: WebSearchResultItem[] = []
  let lastErr = ''
  try {
    results = await searchBingFree(query, count, timeoutMs)
  } catch (err) {
    lastErr = err instanceof Error ? err.message : String(err)
  }
  if (results.length === 0) {
    try {
      results = await searchDuckDuckGoFree(query, count, timeoutMs)
    } catch (err) {
      const ddgErr = err instanceof Error ? err.message : String(err)
      if (!results.length && lastErr) {
        throw new Error(`免费搜索失败（Bing: ${lastErr}；DuckDuckGo: ${ddgErr}）`)
      }
    }
  }

  // 若要求拉取正文，在免费模式下并发抓取前 3 条网页正文
  if (req.needContent && results.length > 0) {
    await Promise.all(
      results.slice(0, 3).map(async (item) => {
        try {
          const fetched = await runWebFetch({ url: item.url, provider: 'free', timeoutSec: 12 })
          item.content = fetched.content.slice(0, 6000)
        } catch {
          /* ignore per-page fetch error */
        }
      }),
    )
  }

  return { provider: 'free', query, count: results.length, results }
}

export async function runWebFetch(req: WebFetchRequest): Promise<WebFetchResponse> {
  const targetUrl = req.url.trim()
  if (!/^https?:\/\//i.test(targetUrl)) {
    throw new Error('请输入有效的 http:// 或 https:// 网址')
  }
  const provider: WebSearchProvider = req.provider === 'deepseek' ? 'deepseek' : 'free'
  const timeoutMs = Math.max(5, Math.min(120, Number(req.timeoutSec ?? 25) || 25)) * 1000

  if (provider === 'deepseek') {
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
      let msg = raw.slice(0, 260)
      try {
        const parsed = JSON.parse(raw) as { error?: { message?: string } | string; message?: string }
        msg =
          (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ??
          parsed.message ??
          msg
      } catch {
        /* ignore */
      }
      throw new Error(`DeepSeek Fetch API 请求失败 (${res.status})：${msg}`)
    }
    const data = JSON.parse(raw) as { title?: string; content?: string }
    return {
      provider: 'deepseek',
      url: targetUrl,
      title: String(data.title ?? '').trim(),
      content: String(data.content ?? '').trim(),
    }
  }

  // 免费模式：先直接拉取并转 Markdown；若正文过短（SPA 渲染页）再回退免费 Jina Reader
  const res = await fetch(targetUrl, {
    method: 'GET',
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    throw new Error(`抓取网页失败 (HTTP ${res.status})：${targetUrl}`)
  }
  const ct = (res.headers.get('content-type') ?? '').toLowerCase()
  const raw = await res.text()
  if (!ct.includes('html')) {
    return {
      provider: 'free',
      url: targetUrl,
      title: targetUrl,
      content: raw.slice(0, 24_000),
    }
  }
  const parsed = htmlToMarkdown(raw)
  if (parsed.content.length < 180) {
    try {
      const jinaRes = await fetch(`https://r.jina.ai/${targetUrl}`, {
        headers: { Accept: 'text/markdown', 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(15_000),
      })
      if (jinaRes.ok) {
        const md = (await jinaRes.text()).trim()
        if (md.length > parsed.content.length) {
          return {
            provider: 'free',
            url: targetUrl,
            title: parsed.title || targetUrl,
            content: md.slice(0, 24_000),
          }
        }
      }
    } catch {
      /* keep direct parsed content */
    }
  }
  return {
    provider: 'free',
    url: targetUrl,
    title: parsed.title || targetUrl,
    content: parsed.content.slice(0, 24_000),
  }
}
