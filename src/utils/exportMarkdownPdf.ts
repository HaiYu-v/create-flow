import { renderMarkdown } from '@/utils/markdown'

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizePdfFileName(raw?: string): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
  const base = cleaned || '成文'
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`
}

export function buildPrintableMarkdownHtml(opts: {
  markdown: string
  title?: string
  baseUrl?: string
}): string {
  const bodyHtml = renderMarkdown(opts.markdown, opts.baseUrl)
  const docTitle = escapeHtml((opts.title || '成文').trim() || '成文')

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${docTitle}</title>
<style>
  @page {
    size: A4;
    margin: 18mm 16mm 18mm 16mm;
  }
  * {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #1f2937;
    font-family: "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Source Han Sans SC", system-ui, -apple-system, sans-serif;
    font-size: 10.5pt;
    line-height: 1.75;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .pdf-article {
    max-width: 100%;
    word-wrap: break-word;
    overflow-wrap: break-word;
  }
  .pdf-article h1,
  .pdf-article h2,
  .pdf-article h3,
  .pdf-article h4,
  .pdf-article h5,
  .pdf-article h6 {
    color: #0f172a;
    font-weight: 700;
    line-height: 1.35;
    break-after: avoid;
    page-break-after: avoid;
    margin: 1.25em 0 0.55em;
  }
  .pdf-article h1 {
    font-size: 18pt;
    padding-bottom: 0.3em;
    border-bottom: 1px solid #e5e7eb;
    margin-top: 0;
  }
  .pdf-article h2 {
    font-size: 14pt;
    padding-bottom: 0.2em;
    border-bottom: 1px solid #f1f5f9;
  }
  .pdf-article h3 { font-size: 12pt; }
  .pdf-article h4 { font-size: 10.5pt; }
  .pdf-article p {
    margin: 0 0 0.8em;
    text-align: justify;
  }
  .pdf-article ul,
  .pdf-article ol {
    margin: 0 0 0.85em;
    padding-left: 1.6em;
  }
  .pdf-article li {
    margin: 0.22em 0;
  }
  .pdf-article blockquote {
    margin: 0.9em 0;
    padding: 0.55em 0.95em;
    border-left: 3px solid #6366f1;
    background: #f8fafc;
    color: #475569;
    border-radius: 0 6px 6px 0;
    break-inside: avoid;
  }
  .pdf-article blockquote > :last-child {
    margin-bottom: 0;
  }
  .pdf-article hr {
    border: 0;
    border-top: 1px solid #e2e8f0;
    margin: 1.3em 0;
  }
  .pdf-article a {
    color: #2563eb;
    text-decoration: none;
    word-break: break-all;
  }
  .pdf-article code {
    font-family: "Cascadia Code", "JetBrains Mono", Consolas, monospace;
    font-size: 9pt;
    background: #f1f5f9;
    color: #0f172a;
    padding: 0.12em 0.35em;
    border-radius: 4px;
  }
  .pdf-article pre {
    margin: 0.9em 0;
    padding: 10px 12px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    overflow: hidden;
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 8.8pt;
    line-height: 1.55;
    break-inside: avoid;
  }
  .pdf-article pre code {
    background: transparent;
    padding: 0;
    font-size: inherit;
  }
  .pdf-article .md-code-toolbar,
  .pdf-article button[data-md-copy] {
    display: none !important;
  }
  .pdf-article table {
    width: 100%;
    border-collapse: collapse;
    margin: 0.9em 0;
    font-size: 9.5pt;
    break-inside: avoid;
  }
  .pdf-article th,
  .pdf-article td {
    border: 1px solid #cbd5e1;
    padding: 6px 9px;
    text-align: left;
    vertical-align: top;
  }
  .pdf-article th {
    background: #f1f5f9;
    font-weight: 600;
    color: #0f172a;
  }
  .pdf-article img {
    max-width: 100%;
    height: auto;
    border-radius: 6px;
    display: block;
    margin: 0.8em auto;
    break-inside: avoid;
  }
</style>
</head>
<body>
  <article class="pdf-article md-prose">${bodyHtml}</article>
</body>
</html>`
}

export async function exportMarkdownArticleToPdf(opts: {
  serverUrl: string
  markdown: string
  title?: string
  initialDir?: string
}): Promise<{ ok: boolean; cancelled: boolean; path?: string; size?: number; error?: string }> {
  const html = buildPrintableMarkdownHtml({
    markdown: opts.markdown,
    title: opts.title,
    baseUrl: opts.serverUrl,
  })
  const defaultFileName = sanitizePdfFileName(opts.title)
  const resp = await fetch(`${opts.serverUrl}/api/export/markdown-pdf`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      html,
      defaultFileName,
      initialDir: opts.initialDir || undefined,
      title: '导出 PDF',
    }),
  })
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean
    cancelled?: boolean
    path?: string
    size?: number
    error?: string
  }
  if (!resp.ok || data.ok === false) {
    return {
      ok: false,
      cancelled: false,
      error: data.error || `导出 PDF 失败 (${resp.status})`,
    }
  }
  return {
    ok: true,
    cancelled: Boolean(data.cancelled),
    path: data.path,
    size: data.size,
  }
}
