import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfm } from 'micromark-extension-gfm'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { math } from 'micromark-extension-llm-math'
import { mathFromMarkdown } from 'mdast-util-math'
import katex from 'katex'
import Prism from 'prismjs'
import 'prismjs/components/prism-bash'
import 'prismjs/components/prism-c'
import 'prismjs/components/prism-cpp'
import 'prismjs/components/prism-css'
import 'prismjs/components/prism-diff'
import 'prismjs/components/prism-go'
import 'prismjs/components/prism-java'
import 'prismjs/components/prism-javascript'
import 'prismjs/components/prism-json'
import 'prismjs/components/prism-markdown'
import 'prismjs/components/prism-markup'
import 'prismjs/components/prism-python'
import 'prismjs/components/prism-rust'
import 'prismjs/components/prism-sql'
import 'prismjs/components/prism-typescript'
import 'prismjs/components/prism-yaml'
import type { Content, PhrasingContent, Root, TableCell, TableRow } from 'mdast'

const LANG_ALIASES: Record<string, string> = {
  py: 'python',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  vue: 'markup',
  yml: 'yaml',
  md: 'markdown',
  rs: 'rust',
  'c++': 'cpp',
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function isSafeUrl(url: string, allowDataImage = false): boolean {
  const trimmed = url.trim()
  if (!trimmed) return false
  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) return true
  if (trimmed.startsWith('/api/')) return true
  if (allowDataImage && /^data:image\/(?:png|jpe?g|gif|webp|svg\+xml);base64,/i.test(trimmed)) {
    return true
  }
  return false
}

function highlightWithPrism(code: string, rawLang?: string | null): { langLabel: string; html: string } {
  const cleaned = (rawLang ?? '').trim().toLowerCase().split(/\s+/)[0] || ''
  const resolved = LANG_ALIASES[cleaned] ?? cleaned
  const grammar = resolved ? Prism.languages[resolved] : undefined
  if (grammar) {
    try {
      return {
        langLabel: cleaned || resolved,
        html: Prism.highlight(code, grammar, resolved),
      }
    } catch {
      /* fallback */
    }
  }
  return {
    langLabel: cleaned || 'text',
    html: escapeHtml(code),
  }
}

function renderMath(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    })
  } catch {
    return `<code class="md-math-fallback">${escapeHtml(tex)}</code>`
  }
}

type ExtraNode = {
  type: string
  value?: string
  children?: Content[]
  ordered?: boolean
  start?: number | null
  checked?: boolean | null
  align?: Array<'left' | 'right' | 'center' | null> | null
  depth?: number
  lang?: string | null
  url?: string
  alt?: string | null
  title?: string | null
}

function resolveMediaUrl(url: string, apiBaseUrl?: string): string {
  const trimmed = url.trim()
  const artMatch = /^artifact:\/\/([^/?#\s]+)/i.exec(trimmed)
  if (artMatch) {
    const base = apiBaseUrl ? apiBaseUrl.replace(/\/+$/, '') : ''
    return `${base}/api/media/${artMatch[1]}`
  }
  if (trimmed.startsWith('/api/') && apiBaseUrl) {
    return `${apiBaseUrl.replace(/\/+$/, '')}${trimmed}`
  }
  return trimmed
}

function isLikelyImageUrl(url: string): boolean {
  const clean = url.trim().split(/[?#]/)[0].toLowerCase()
  return (
    /(?:\/api\/media\/|^artifact:\/\/)(?:ima|img)-[a-z0-9_-]+(?:\.[a-z0-9]+)?$/i.test(clean) ||
    /\.(?:png|jpe?g|webp|gif|svg|bmp|avif)$/i.test(clean)
  )
}

function isLikelyVideoUrl(url: string): boolean {
  const clean = url.trim().split(/[?#]/)[0].toLowerCase()
  return (
    /(?:\/api\/media\/|^artifact:\/\/)vid-[a-z0-9_-]+(?:\.[a-z0-9]+)?$/i.test(clean) ||
    /\.(?:mp4|webm|mov|m4v|ogv)$/i.test(clean)
  )
}

function renderVideoCard(resolvedUrl: string, caption?: string): string {
  const safeSrc = escapeHtml(resolvedUrl)
  const encodedSrc = encodeURIComponent(resolvedUrl)
  const label = (caption ?? '').trim() || resolvedUrl.split('/').pop() || '视频预览'
  return `<div class="nodrag nopan my-1.5 overflow-hidden rounded-lg bg-ui-950/80"><video src="${safeSrc}" controls preload="metadata" playsinline class="max-h-[240px] w-full bg-black object-contain"></video><div class="flex items-center justify-between gap-2 px-2 py-1 text-[10px] text-ui-400"><span class="min-w-0 flex-1 truncate" title="${escapeHtml(label)}">${escapeHtml(label)}</span><button type="button" data-md-video-preview="${encodedSrc}" class="shrink-0 rounded px-1.5 py-0.5 text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100">放大</button></div></div>`
}

const BARE_MEDIA_VIDEO_RE = /((?:https?:\/\/[^\s"'<>`]+)?\/api\/media\/vid-[a-z0-9_-]+(?:\.[a-z0-9]+)?)/gi

function renderInlineNodes(nodes?: PhrasingContent[], apiBaseUrl?: string): string {
  if (!nodes || nodes.length === 0) return ''
  return nodes.map((node) => renderNode(node as unknown as ExtraNode, apiBaseUrl)).join('')
}

function renderTable(node: ExtraNode, apiBaseUrl?: string): string {
  const rows = (node.children ?? []) as unknown as TableRow[]
  if (rows.length === 0) return ''
  const aligns = node.align ?? []

  const renderCells = (row: TableRow, tag: 'th' | 'td') =>
    (row.children as TableCell[])
      .map((cell, idx) => {
        const align = aligns[idx]
        const style = align ? ` style="text-align:${align}"` : ''
        return `<${tag}${style}>${renderInlineNodes(cell.children, apiBaseUrl)}</${tag}>`
      })
      .join('')

  const [head, ...body] = rows
  const thead = head ? `<thead><tr>${renderCells(head, 'th')}</tr></thead>` : ''
  const tbody =
    body.length > 0
      ? `<tbody>${body.map((r) => `<tr>${renderCells(r, 'td')}</tr>`).join('')}</tbody>`
      : ''

  return `<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`
}

function renderNode(node: ExtraNode, apiBaseUrl?: string): string {
  switch (node.type) {
    case 'text': {
      const raw = node.value ?? ''
      const matches = Array.from(raw.matchAll(BARE_MEDIA_VIDEO_RE))
      const escaped = escapeHtml(raw).replace(/\r?\n/g, '<br />')
      if (matches.length === 0) return escaped
      const seen = new Set<string>()
      const players: string[] = []
      for (const m of matches) {
        const u = m[1]
        if (!u || seen.has(u)) continue
        seen.add(u)
        players.push(renderVideoCard(resolveMediaUrl(u, apiBaseUrl)))
      }
      return `${escaped}${players.join('')}`
    }

    case 'strong':
      return `<strong>${renderInlineNodes(node.children as unknown as PhrasingContent[], apiBaseUrl)}</strong>`

    case 'emphasis':
      return `<em>${renderInlineNodes(node.children as unknown as PhrasingContent[], apiBaseUrl)}</em>`

    case 'delete':
      return `<del>${renderInlineNodes(node.children as unknown as PhrasingContent[], apiBaseUrl)}</del>`

    case 'inlineCode': {
      const val = (node.value ?? '').trim()
      const codeHtml = `<code class="md-inline-code">${escapeHtml(node.value ?? '')}</code>`
      if (isSafeUrl(val) && isLikelyVideoUrl(val)) {
        return `${codeHtml}${renderVideoCard(resolveMediaUrl(val, apiBaseUrl))}`
      }
      return codeHtml
    }

    case 'break':
      return '<br />'

    case 'inlineMath':
      return `<span class="md-math-inline">${renderMath(node.value ?? '', false)}</span>`

    case 'math':
      return `<div class="md-math-block">${renderMath(node.value ?? '', true)}</div>`

    case 'link': {
      const rawUrl = node.url ?? ''
      const label = renderInlineNodes(node.children as unknown as PhrasingContent[], apiBaseUrl)
      if (!isSafeUrl(rawUrl)) return label
      const resolved = resolveMediaUrl(rawUrl, apiBaseUrl)
      if (isLikelyVideoUrl(resolved)) {
        const plainLabel = label.replace(/<[^>]+>/g, '').trim()
        const caption = plainLabel && plainLabel !== rawUrl && plainLabel !== resolved ? plainLabel : ''
        return renderVideoCard(resolved, caption)
      }
      if (isLikelyImageUrl(resolved)) {
        const plainLabel = label.replace(/<[^>]+>/g, '').trim()
        if (!plainLabel || plainLabel === rawUrl || plainLabel === resolved) {
          return `<img src="${escapeHtml(resolved)}" alt="图片预览" loading="lazy" class="md-img cursor-zoom-in" />`
        }
      }
      const titleAttr = node.title ? ` title="${escapeHtml(node.title)}"` : ''
      return `<a href="${escapeHtml(resolved)}" target="_blank" rel="noopener noreferrer"${titleAttr}>${label}</a>`
    }

    case 'image': {
      const rawUrl = node.url ?? ''
      if (!isSafeUrl(rawUrl, true)) return ''
      const resolved = resolveMediaUrl(rawUrl, apiBaseUrl)
      if (isLikelyVideoUrl(resolved)) {
        return renderVideoCard(resolved, node.alt ?? '')
      }
      const alt = escapeHtml(node.alt ?? '')
      const titleAttr = node.title ? ` title="${escapeHtml(node.title)}"` : ''
      return `<img src="${escapeHtml(resolved)}" alt="${alt}"${titleAttr} loading="lazy" class="md-img cursor-zoom-in" />`
    }

    case 'paragraph':
      return `<p>${renderInlineNodes(node.children as unknown as PhrasingContent[], apiBaseUrl)}</p>`

    case 'heading': {
      const depth = Math.min(6, Math.max(1, node.depth ?? 2))
      return `<h${depth}>${renderInlineNodes(node.children as unknown as PhrasingContent[], apiBaseUrl)}</h${depth}>`
    }

    case 'thematicBreak':
      return '<hr />'

    case 'blockquote':
      return `<blockquote>${(node.children ?? []).map((c) => renderNode(c as unknown as ExtraNode, apiBaseUrl)).join('')}</blockquote>`

    case 'list': {
      const tag = node.ordered ? 'ol' : 'ul'
      const startAttr = node.ordered && node.start && node.start !== 1 ? ` start="${node.start}"` : ''
      const items = (node.children ?? []).map((c) => renderNode(c as unknown as ExtraNode, apiBaseUrl)).join('')
      return `<${tag}${startAttr}>${items}</${tag}>`
    }

    case 'listItem': {
      const checkbox =
        typeof node.checked === 'boolean'
          ? `<input type="checkbox" disabled ${node.checked ? 'checked' : ''} class="md-task-cb" />`
          : ''
      const inner = (node.children ?? []).map((c) => renderNode(c as unknown as ExtraNode, apiBaseUrl)).join('')
      return `<li${typeof node.checked === 'boolean' ? ' class="md-task-item"' : ''}>${checkbox}${inner}</li>`
    }

    case 'table':
      return renderTable(node, apiBaseUrl)

    case 'code': {
      const rawCode = node.value ?? ''
      const lang = (node.lang ?? '').trim().toLowerCase()
      const encoded = encodeURIComponent(rawCode)

      if (lang === 'mermaid') {
        return `<div class="md-mermaid-wrap"><div class="md-code-head"><span class="md-code-lang">mermaid</span><button type="button" class="md-code-copy" data-md-copy="${encoded}">复制</button></div><div class="md-mermaid" data-mermaid="${encoded}"><pre class="md-code-pre"><code>${escapeHtml(rawCode)}</code></pre></div></div>`
      }

      const { langLabel, html } = highlightWithPrism(rawCode, lang)
      return `<div class="md-code-wrap"><div class="md-code-head"><span class="md-code-lang">${escapeHtml(langLabel)}</span><button type="button" class="md-code-copy" data-md-copy="${encoded}">复制</button></div><pre class="md-code-pre"><code class="language-${escapeHtml(langLabel)}">${html}</code></pre></div>`
    }

    case 'html':
      // Escape raw HTML/XML blocks (e.g. Pi's <tools>/<rules> sections) while preserving line breaks
      return `<p>${escapeHtml(node.value ?? '').replace(/\r?\n/g, '<br />')}</p>`

    default:
      if (Array.isArray(node.children)) {
        return node.children.map((c) => renderNode(c as unknown as ExtraNode)).join('')
      }
      return node.value ? escapeHtml(node.value).replace(/\r?\n/g, '<br />') : ''
  }
}

/**
 * Full mdast + GFM + KaTeX + PrismJS Markdown renderer (ported from deepseek-ai/chat-demo stack).
 * Drop-in compatible across all nodes, previews, and chat panels.
 */
export function renderMarkdown(source: string, apiBaseUrl?: string): string {
  if (!source) return ''
  try {
    const normalized = source.replaceAll('\r\n', '\n')
    const tree: Root = fromMarkdown(normalized, {
      extensions: [gfm(), math()],
      mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
    })
    return tree.children.map((child) => renderNode(child as unknown as ExtraNode, apiBaseUrl)).join('')
  } catch {
    return `<p>${escapeHtml(source).replace(/\r?\n/g, '<br />')}</p>`
  }
}
