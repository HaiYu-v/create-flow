export type AssetKind = 'image' | 'video' | 'audio' | 'pdf' | 'html' | 'text' | 'file'

export interface FetchedAsset {
  id: string
  name: string
  source: string
  previewUrl: string
  kind: AssetKind
  isLocal: boolean
  ext: string
}

export interface ParsedFetchResult {
  raw: string
  assets: FetchedAsset[]
  images: FetchedAsset[]
  otherFiles: FetchedAsset[]
  textSegments: string[]
  markdownWithLocalImages: string
  hasAssets: boolean
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico', 'avif'])
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'])
const PDF_EXTS = new Set(['pdf'])
const HTML_EXTS = new Set(['html', 'htm'])
const TEXT_EXTS = new Set([
  'md',
  'markdown',
  'txt',
  'json',
  'csv',
  'tsv',
  'xml',
  'yaml',
  'yml',
  'log',
  'ini',
  'toml',
  'ts',
  'tsx',
  'js',
  'jsx',
  'py',
  'sh',
  'ps1',
  'sql',
  'css',
])
const OTHER_FILE_EXTS = new Set(['zip', 'tar', 'gz', '7z', 'rar', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'])

const ALL_KNOWN_EXTS = new Set([
  ...IMAGE_EXTS,
  ...VIDEO_EXTS,
  ...AUDIO_EXTS,
  ...PDF_EXTS,
  ...HTML_EXTS,
  ...TEXT_EXTS,
  ...OTHER_FILE_EXTS,
])

function extractExt(target: string): string {
  const clean = target.split(/[?#]/)[0].replace(/\\/g, '/')
  const seg = clean.split('/').pop() ?? ''
  const dot = seg.lastIndexOf('.')
  if (dot <= 0 || dot === seg.length - 1) return ''
  return seg.slice(dot + 1).toLowerCase()
}

function classifyExt(ext: string): AssetKind | null {
  if (IMAGE_EXTS.has(ext)) return 'image'
  if (VIDEO_EXTS.has(ext)) return 'video'
  if (AUDIO_EXTS.has(ext)) return 'audio'
  if (PDF_EXTS.has(ext)) return 'pdf'
  if (HTML_EXTS.has(ext)) return 'html'
  if (TEXT_EXTS.has(ext)) return 'text'
  if (OTHER_FILE_EXTS.has(ext)) return 'file'
  return null
}

/** Detect if a string is standalone HTML source (or a single ```html fenced code block). */
export function extractRawHtml(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const fenceMatch = trimmed.match(/^```html?\s*\r?\n([\s\S]*?)\r?\n```$/i)
  const candidate = (fenceMatch ? fenceMatch[1] : trimmed).trim()
  if (/^<!doctype\s+html/i.test(candidate) || /^<html[\s>]/i.test(candidate)) {
    return candidate
  }
  return null
}

function isRemoteUrl(target: string): boolean {
  return /^https?:\/\//i.test(target)
}

function isDataUrl(target: string): boolean {
  return /^data:(image|video|audio)\//i.test(target)
}

function isLocalPath(target: string): boolean {
  return (
    /^file:\/\//i.test(target) ||
    /^[A-Za-z]:[\\/]/.test(target) ||
    /^\.{1,2}[\\/]/.test(target) ||
    /^\/(?!\/)/.test(target)
  )
}

function cleanTarget(raw: string): string {
  return raw
    .trim()
    .replace(/^[<("'`【「]+/, '')
    .replace(/[>)"'`】」.,;!?，。；！？]+$/, '')
    .trim()
}

function fileBasename(target: string, fallback: string): string {
  if (isDataUrl(target)) return fallback
  const clean = target.split(/[?#]/)[0].replace(/\\/g, '/')
  const base = clean.split('/').filter(Boolean).pop()
  if (!base) return fallback
  try {
    return decodeURIComponent(base)
  } catch {
    return base
  }
}

export function buildLocalFileUrl(apiBaseUrl: string, filePath: string): string {
  const base = apiBaseUrl.replace(/\/+$/, '')
  return `${base}/api/local-file?path=${encodeURIComponent(filePath)}`
}

export function buildLocalFileTextUrl(apiBaseUrl: string, filePath: string): string {
  const base = apiBaseUrl.replace(/\/+$/, '')
  return `${base}/api/local-file/text?path=${encodeURIComponent(filePath)}`
}

export function parseFetchResult(raw: string, apiBaseUrl: string): ParsedFetchResult {
  const text = raw ?? ''
  if (!text.trim()) {
    return {
      raw: text,
      assets: [],
      images: [],
      otherFiles: [],
      textSegments: [],
      markdownWithLocalImages: '',
      hasAssets: false,
    }
  }

  const assets: FetchedAsset[] = []
  const seen = new Set<string>()

  const register = (rawTarget: string, label?: string, forceImage = false) => {
    const target = cleanTarget(rawTarget)
    if (!target) return
    const key = target.toLowerCase()
    if (seen.has(key)) return

    if (isDataUrl(target)) {
      const kind: AssetKind = target.startsWith('data:video/')
        ? 'video'
        : target.startsWith('data:audio/')
          ? 'audio'
          : 'image'
      seen.add(key)
      assets.push({
        id: `a-${assets.length + 1}`,
        name: label?.trim() || `${kind}-${assets.length + 1}`,
        source: target,
        previewUrl: target,
        kind,
        isLocal: false,
        ext: kind,
      })
      return
    }

    const ext = extractExt(target)
    const cleanTargetUrl = target.split(/[?#]/)[0]
    const isApiMedia = /^\/api\//i.test(target)
    const remote = isRemoteUrl(target)
    const local = !isApiMedia && isLocalPath(target)
    if (!remote && !local && !isApiMedia) {
      // Also allow relative paths like `downloads/foo.png` when ext is known
      if (!ext || !ALL_KNOWN_EXTS.has(ext) || !/[\\/]/.test(target)) return
    }

    let kind = classifyExt(ext)
    if (!kind) {
      if (/\/api\/media\/(?:ima|img)-[a-z0-9_-]+$/i.test(cleanTargetUrl)) kind = 'image'
      else if (/\/api\/media\/vid-[a-z0-9_-]+$/i.test(cleanTargetUrl)) kind = 'video'
      else if (/\/api\/media\/aud-[a-z0-9_-]+$/i.test(cleanTargetUrl)) kind = 'audio'
      else if (/\/api\/media\/htm-[a-z0-9_-]+$/i.test(cleanTargetUrl)) kind = 'html'
    }
    if (!kind && forceImage) kind = 'image'
    // Ignore plain web page links like https://example.com/news/123 (no known file extension)
    if (!kind) return

    seen.add(key)
    const isLocalFile = !remote && !isApiMedia
    const previewUrl = isApiMedia
      ? `${apiBaseUrl.replace(/\/+$/, '')}${target}`
      : isLocalFile
        ? buildLocalFileUrl(apiBaseUrl, target)
        : target
    assets.push({
      id: `a-${assets.length + 1}`,
      name: label?.trim() || fileBasename(target, `文件 ${assets.length + 1}`),
      source: target,
      previewUrl,
      kind,
      isLocal: isLocalFile,
      ext,
    })
  }

  // 1. Markdown images: ![alt](target)
  const mdImgRe = /!\[([^\]]*)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g
  let m: RegExpExecArray | null
  while ((m = mdImgRe.exec(text)) !== null) {
    const target = m[2].replace(/\s+"[^"]*"$/, '')
    register(target, m[1], true)
  }

  // 2. Markdown links: [label](target)
  const mdLinkRe = /(?<!!)\[([^\]]+)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g
  while ((m = mdLinkRe.exec(text)) !== null) {
    const target = m[2].replace(/\s+"[^"]*"$/, '')
    register(target, m[1], false)
  }

  // 3. Inline data: URIs
  const dataRe = /data:(?:image|video|audio)\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g
  while ((m = dataRe.exec(text)) !== null) {
    register(m[0])
  }

  // 4. Windows absolute paths (supports spaces only inside backticks/quotes, or non-space paths)
  const quotedWinPathRe = /[`"']([A-Za-z]:[\\/][^`"'<>\r\n|*?]+\.[A-Za-z0-9]{1,8})[`"']/g
  while ((m = quotedWinPathRe.exec(text)) !== null) {
    register(m[1])
  }
  const bareWinPathRe = /([A-Za-z]:[\\/][^\s`"'<>|*?()[\]{}，。；！？、]+\.[A-Za-z0-9]{1,8})/g
  while ((m = bareWinPathRe.exec(text)) !== null) {
    register(m[1])
  }

  // 5. file:/// URIs
  const fileUriRe = /file:\/\/\/[^\s`"'<>()[\]{}]+/gi
  while ((m = fileUriRe.exec(text)) !== null) {
    register(m[0])
  }

  // 6. Relative local file paths inside backticks/quotes or starting with ./
  const relPathRe = /(?:\.{1,2}[\\/]|[`"'])([A-Za-z0-9_\-./\\]+\.[A-Za-z0-9]{1,8})(?:[`"']|(?=[\s,.;:!?()[\]{}，。；！？]|$))/g
  while ((m = relPathRe.exec(text)) !== null) {
    const full = m[0].startsWith('.') ? cleanTarget(m[0]) : cleanTarget(m[1])
    if (/[\\/]/.test(full)) register(full)
  }

  // 7. Direct HTTP(S) URLs pointing to media or files
  const urlRe = /https?:\/\/[^\s`"'<>()[\]{}，。；！？]+/gi
  while ((m = urlRe.exec(text)) !== null) {
    register(m[0])
  }

  // Rewrite local image paths inside markdown ![alt](E:\...) to /api/local-file?path=...
  const markdownWithLocalImages = text.replace(
    /!\[([^\]]*)\]\(([^)\s]+)\)/g,
    (full, alt: string, rawUrl: string) => {
      const target = cleanTarget(rawUrl)
      if (!target || isRemoteUrl(target) || isDataUrl(target)) return full
      if (isLocalPath(target) || /[\\/]/.test(target)) {
        return `![${alt}](${buildLocalFileUrl(apiBaseUrl, target)})`
      }
      return full
    },
  )

  const images = assets.filter((a) => a.kind === 'image')
  const otherFiles = assets.filter((a) => a.kind !== 'image')

  // Extract clean text segments (strip standalone lines that are purely an already-detected file path/URL)
  const assetSourceSet = new Set(assets.map((a) => a.source.toLowerCase()))
  const keptLines = markdownWithLocalImages.split(/\r?\n/).filter((line) => {
    const trimmed = line.trim()
    if (!trimmed) return true
    const strippedBullet = trimmed.replace(/^[-*•\d.)、\s]+/, '').trim()
    const cleaned = cleanTarget(strippedBullet)
    if (cleaned && assetSourceSet.has(cleaned.toLowerCase())) return false
    // Also skip standalone markdown image/link lines whose target is already in assets
    const singleMd = strippedBullet.match(/^!?\[[^\]]*\]\(([^)\s]+)\)$/)
    if (singleMd && assetSourceSet.has(cleanTarget(singleMd[1]).toLowerCase())) return false
    return true
  })
  const textSegments = keptLines
    .join('\n')
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean)

  return {
    raw: text,
    assets,
    images,
    otherFiles,
    textSegments,
    markdownWithLocalImages,
    hasAssets: assets.length > 0,
  }
}
