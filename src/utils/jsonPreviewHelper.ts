export type FieldRenderKind =
  | 'auto'
  | 'resource'
  | 'image'
  | 'markdown'
  | 'text'
  | 'link'
  | 'video'
  | 'audio'
  | 'tags'

export type ResolvedRenderKind = Exclude<FieldRenderKind, 'auto' | 'resource'> | 'html'

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif|bmp|svg|ico)(\?.*|#.*)?$/i
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|m3u8|mkv|avi|flv|ogv)(\?.*|#.*)?$/i
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|flac|aac|opus|wma|aiff|weba|amr)(\?.*|#.*)?$/i
const HTML_EXT_RE = /\.(html?|xhtml)(\?.*|#.*)?$/i

const IMAGE_KEY_RE = /(img|image|cover|avatar|thumb|poster|pic|photo|icon|banner|logo|预览图|图片|封面|截图|配图)/i
const VIDEO_KEY_RE = /(video|play_?url|mp4|stream|movie|clip|预览视频|视频|录屏)/i
const AUDIO_KEY_RE = /(audio|voice|music|mp3|sound|tts|speech|podcast|bgm|音频|配音|语音|音乐|音效)/i
const MD_KEY_RE = /(markdown|md|content|desc|description|summary|body|article|note|text|prompt|answer|reply|message)/i

const LOCAL_MEDIA_URL_RE =
  /(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?)?\/api\/media\/([^/?#\s"'`<>\]\)]+)/gi

/**
 * 将字符串中的本机 `/api/media/<id>`（含 `http://127.0.0.1:8188/api/media/<id>`）
 * 统一转为 `artifact://<id>` 逻辑句柄（不影响外部 http(s) 链接）。
 */
export function normalizeArtifactRefsInString(input: string): string {
  if (!input || !input.includes('/api/media/')) return input
  return input.replace(LOCAL_MEDIA_URL_RE, (_full, rawId: string) => {
    try {
      return `artifact://${encodeURIComponent(decodeURIComponent(rawId))}`
    } catch {
      return `artifact://${rawId}`
    }
  })
}

/** 递归将任意 JSON 结构中的本机媒体 URL 统一转为 `artifact://<id>`。 */
export function normalizeArtifactRefsInJson<T>(value: T): T {
  if (typeof value === 'string') {
    return normalizeArtifactRefsInString(value) as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeArtifactRefsInJson(item)) as T
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = normalizeArtifactRefsInJson(v)
    }
    return out as T
  }
  return value
}

export function isHttpUrl(val: unknown): val is string {
  if (typeof val !== 'string') return false
  const s = val.trim()
  return /^https?:\/\/\S+$/i.test(s)
}

export function isLocalFilePath(val: unknown): val is string {
  if (typeof val !== 'string') return false
  const s = val.trim()
  if (!s || /\r|\n/.test(s)) return false
  if (/^file:\/\/\//i.test(s)) return true
  if (/^[a-zA-Z]:[\\/]/.test(s)) return true
  if (/^\/(?!api\/)[^\s]+\.[a-z0-9]{2,5}$/i.test(s)) return true
  return false
}

export function isMediaUrlLike(val: unknown): val is string {
  if (typeof val !== 'string') return false
  const s = val.trim()
  if (!s) return false
  return (
    /^https?:\/\/\S+$/i.test(s) ||
    /^artifact:\/\/\S+$/i.test(s) ||
    /^\/api\/(?:media|local-file)\b\S*$/i.test(s) ||
    /^blob:\S+$/i.test(s) ||
    /^data:(image|video|audio)\//i.test(s) ||
    isLocalFilePath(s)
  )
}

export type MediaMetaKind = 'image' | 'video' | 'audio' | 'html' | 'text' | 'file'
export type MediaKindMap = Readonly<Record<string, MediaMetaKind>>

const KNOWN_MEDIA_ID_PREFIX_RE = /^(img|ima|vid|video|aud|audio|htm)-/i

/**
 * 从 `artifact://<id>` 或本机 `/api/media/<id>` 中提取媒体/临时文件 ID。
 */
export function extractMediaIdFromRef(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  const artMatch = /^artifact:\/\/([^/?#\s]+)/i.exec(s)
  if (artMatch) {
    try {
      return decodeURIComponent(artMatch[1])
    } catch {
      return artMatch[1]
    }
  }
  const mediaMatch =
    /^(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?)?\/api\/media\/([^/?#\s]+)/i.exec(s)
  if (mediaMatch) {
    try {
      return decodeURIComponent(mediaMatch[1])
    } catch {
      return mediaMatch[1]
    }
  }
  return null
}

/**
 * 将 `artifact://<id>`、`/api/...`、`file:///` 或本地绝对路径解析为前端可直接加载的 URL。
 */
export function resolvePreviewMediaSrc(raw: string, baseUrl: string): string {
  const s = raw.trim()
  if (!s) return s
  const root = baseUrl.replace(/\/+$/, '')
  const artMatch = /^artifact:\/\/([^/?#\s]+)/i.exec(s)
  if (artMatch) {
    return `${root}/api/media/${artMatch[1]}`
  }
  if (s.startsWith('/api/')) return `${root}${s}`
  if (/^file:\/\/\//i.test(s)) {
    const localPath = decodeURIComponent(s.replace(/^file:\/\/\/?/i, '')).replace(/\\/g, '/')
    return `${root}/api/local-file?path=${encodeURIComponent(localPath)}`
  }
  if (/^[a-zA-Z]:[\\/]/.test(s) || /^\/(?!api\/)[^\s]+\.[a-z0-9]{2,5}$/i.test(s)) {
    return `${root}/api/local-file?path=${encodeURIComponent(s.replace(/\\/g, '/'))}`
  }
  return s
}

function lookupKnownMediaKind(val: string, mediaKinds?: MediaKindMap): MediaMetaKind | undefined {
  if (!mediaKinds) return undefined
  const id = extractMediaIdFromRef(val)
  if (!id) return undefined
  return mediaKinds[id]
}

/**
 * 收集 JSON 数据中所有无法仅凭前缀或扩展名判断类型的本机媒体 / artifact ID（如 `tmp-*`）。
 */
export function collectUnknownMediaIds(root: unknown, maxCount = 500): string[] {
  const found = new Set<string>()
  const stack: Array<{ val: unknown; depth: number }> = [{ val: root, depth: 0 }]

  while (stack.length > 0 && found.size < maxCount) {
    const cur = stack.pop()!
    if (typeof cur.val === 'string') {
      const s = cur.val.trim()
      if (!s || (!s.includes('artifact://') && !s.includes('/api/media/'))) continue
      const id = extractMediaIdFromRef(s)
      if (!id) continue
      if (KNOWN_MEDIA_ID_PREFIX_RE.test(id)) continue
      if (IMAGE_EXT_RE.test(s) || VIDEO_EXT_RE.test(s) || AUDIO_EXT_RE.test(s) || HTML_EXT_RE.test(s)) {
        continue
      }
      found.add(id)
      continue
    }
    if (cur.depth >= 8 || cur.val === null || typeof cur.val !== 'object') continue
    if (Array.isArray(cur.val)) {
      for (const item of cur.val) {
        if (item !== null && (typeof item === 'object' || typeof item === 'string')) {
          stack.push({ val: item, depth: cur.depth + 1 })
        }
      }
    } else {
      for (const v of Object.values(cur.val as Record<string, unknown>)) {
        if (v !== null && (typeof v === 'object' || typeof v === 'string')) {
          stack.push({ val: v, depth: cur.depth + 1 })
        }
      }
    }
  }

  return Array.from(found)
}

export function isImageUrl(val: unknown, keyHint?: string, mediaKinds?: MediaKindMap): val is string {
  if (typeof val !== 'string') return false
  const s = val.trim()
  if (!s) return false
  const knownKind = lookupKnownMediaKind(s, mediaKinds)
  if (knownKind) return knownKind === 'image'
  if (s.startsWith('data:video/') || s.startsWith('data:audio/')) return false
  if (VIDEO_EXT_RE.test(s) || AUDIO_EXT_RE.test(s)) return false
  if (/(?:\/api\/media\/|^artifact:\/\/)(vid|video|aud|audio)-/i.test(s)) return false
  if (s.startsWith('data:image/') || /(?:\/api\/media\/|^artifact:\/\/)(img|ima)-/i.test(s)) return true
  if (!isMediaUrlLike(s)) return false
  if (IMAGE_EXT_RE.test(s)) return true
  if (keyHint && IMAGE_KEY_RE.test(keyHint) && !VIDEO_KEY_RE.test(keyHint) && !AUDIO_KEY_RE.test(keyHint)) {
    return true
  }
  // Common image CDN patterns without file extension
  if (
    /sns-webpic|xhscdn\.com|p\d+-sign|douyinpic\.com|hdslb\.com\/bfs|qpic\.cn|mmbiz\.qpic\.cn|alicdn\.com.*!|twimg\.com\/media/i.test(
      s,
    )
  ) {
    return true
  }
  return false
}

export function isVideoUrl(val: unknown, keyHint?: string, mediaKinds?: MediaKindMap): val is string {
  if (typeof val !== 'string') return false
  const s = val.trim()
  if (!s) return false
  const knownKind = lookupKnownMediaKind(s, mediaKinds)
  if (knownKind) return knownKind === 'video'
  if (s.startsWith('data:video/') || /(?:\/api\/media\/|^artifact:\/\/)(vid|video)-/i.test(s)) return true
  if (!isMediaUrlLike(s)) return false
  if (VIDEO_EXT_RE.test(s)) return true
  if (keyHint && VIDEO_KEY_RE.test(keyHint) && !IMAGE_EXT_RE.test(s) && !AUDIO_EXT_RE.test(s)) {
    return true
  }
  return false
}

export function isAudioUrl(val: unknown, keyHint?: string, mediaKinds?: MediaKindMap): val is string {
  if (typeof val !== 'string') return false
  const s = val.trim()
  if (!s) return false
  const knownKind = lookupKnownMediaKind(s, mediaKinds)
  if (knownKind) return knownKind === 'audio'
  if (s.startsWith('data:audio/') || /(?:\/api\/media\/|^artifact:\/\/)(aud|audio)-/i.test(s)) return true
  if (!isMediaUrlLike(s)) return false
  if (AUDIO_EXT_RE.test(s)) return true
  if (keyHint && AUDIO_KEY_RE.test(keyHint) && !IMAGE_EXT_RE.test(s) && !VIDEO_EXT_RE.test(s)) {
    return true
  }
  return false
}

export function looksLikeMarkdown(val: unknown, keyHint?: string): boolean {
  if (typeof val !== 'string') return false
  const s = val.trim()
  if (s.length < 16) return false
  if (/^https?:\/\/\S+$/i.test(s)) return false
  if (
    /(^|\n)\s{0,3}(#{1,4}\s+|[-*+]\s+|\d+\.\s+|>\s+|```)/.test(s) ||
    /\*\*[^*]+\*\*/.test(s) ||
    /\[[^\]]+\]\(https?:\/\/[^\s)]+\)/.test(s)
  ) {
    return true
  }
  if (s.includes('\n') && s.length >= 40) return true
  if (keyHint && MD_KEY_RE.test(keyHint) && s.length >= 60) return true
  return false
}

export function extractImageUrls(val: unknown, keyHint?: string, mediaKinds?: MediaKindMap): string[] {
  const allow = (s: string) => {
    const known = lookupKnownMediaKind(s, mediaKinds)
    return !known || known === 'image'
  }
  if (typeof val === 'string') {
    const s = val.trim()
    return s && allow(s) && (isImageUrl(s, keyHint, mediaKinds) || isMediaUrlLike(s)) ? [s] : []
  }
  if (Array.isArray(val)) {
    const out: string[] = []
    for (const item of val) {
      if (typeof item === 'string' && isMediaUrlLike(item) && allow(item.trim())) {
        out.push(item.trim())
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>
        const urlCandidate =
          obj.url ?? obj.src ?? obj.url_default ?? obj.info_list ?? obj.image ?? obj.cover
        if (typeof urlCandidate === 'string' && isMediaUrlLike(urlCandidate) && allow(urlCandidate.trim())) {
          out.push(urlCandidate.trim())
        }
      }
    }
    return out
  }
  return []
}

export function extractVideoUrls(val: unknown, keyHint?: string, mediaKinds?: MediaKindMap): string[] {
  const allow = (s: string) => {
    const known = lookupKnownMediaKind(s, mediaKinds)
    return !known || known === 'video'
  }
  if (typeof val === 'string') {
    const s = val.trim()
    return s && allow(s) && (isVideoUrl(s, keyHint, mediaKinds) || isMediaUrlLike(s)) ? [s] : []
  }
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>
    const candidate = obj.url ?? obj.src ?? obj.video ?? obj.video_url ?? obj.play_url
    if (typeof candidate === 'string' && isMediaUrlLike(candidate) && allow(candidate.trim())) {
      return [candidate.trim()]
    }
    return []
  }
  if (Array.isArray(val)) {
    const out: string[] = []
    for (const item of val) {
      if (typeof item === 'string' && isMediaUrlLike(item) && allow(item.trim())) {
        out.push(item.trim())
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>
        const candidate = obj.url ?? obj.src ?? obj.video ?? obj.video_url ?? obj.play_url
        if (typeof candidate === 'string' && isMediaUrlLike(candidate) && allow(candidate.trim())) {
          out.push(candidate.trim())
        }
      }
    }
    return out
  }
  return []
}

export function extractAudioUrls(val: unknown, keyHint?: string, mediaKinds?: MediaKindMap): string[] {
  const allow = (s: string) => {
    const known = lookupKnownMediaKind(s, mediaKinds)
    return !known || known === 'audio'
  }
  if (typeof val === 'string') {
    const s = val.trim()
    return s && allow(s) && (isAudioUrl(s, keyHint, mediaKinds) || isMediaUrlLike(s)) ? [s] : []
  }
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>
    const candidate = obj.url ?? obj.src ?? obj.audio ?? obj.audio_url ?? obj.voice_url
    if (typeof candidate === 'string' && isMediaUrlLike(candidate) && allow(candidate.trim())) {
      return [candidate.trim()]
    }
    return []
  }
  if (Array.isArray(val)) {
    const out: string[] = []
    for (const item of val) {
      if (typeof item === 'string' && isMediaUrlLike(item) && allow(item.trim())) {
        out.push(item.trim())
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>
        const candidate = obj.url ?? obj.src ?? obj.audio ?? obj.audio_url ?? obj.voice_url
        if (typeof candidate === 'string' && isMediaUrlLike(candidate) && allow(candidate.trim())) {
          out.push(candidate.trim())
        }
      }
    }
    return out
  }
  return []
}

export function isHtmlUrl(val: unknown, mediaKinds?: MediaKindMap): val is string {
  if (typeof val !== 'string') return false
  const s = val.trim()
  if (!s) return false
  const knownKind = lookupKnownMediaKind(s, mediaKinds)
  if (knownKind) return knownKind === 'html'
  if (s.startsWith('data:text/html')) return true
  if (/(?:\/api\/media\/|^artifact:\/\/)htm-/i.test(s)) return true
  if (isMediaUrlLike(s) && HTML_EXT_RE.test(s)) return true
  return false
}

export function isRawHtmlSnippet(val: unknown): val is string {
  if (typeof val !== 'string') return false
  const s = val.trim()
  if (s.length < 7) return false
  return /^<!doctype\s+html\b/i.test(s) || /^<(?:html|div|section|main|article|svg|canvas|style|iframe|table)\b/i.test(s)
}

export function extractHtmlItems(
  val: unknown,
  mediaKinds?: MediaKindMap,
): Array<{ url?: string; html?: string }> {
  const pushOne = (v: unknown, out: Array<{ url?: string; html?: string }>) => {
    if (typeof v !== 'string') return
    const s = v.trim()
    if (!s) return
    if (isRawHtmlSnippet(s)) {
      out.push({ html: s })
    } else if (isHtmlUrl(s, mediaKinds)) {
      out.push({ url: s })
    }
  }
  const out: Array<{ url?: string; html?: string }> = []
  if (Array.isArray(val)) {
    for (const item of val) pushOne(item, out)
  } else {
    pushOne(val, out)
  }
  return out
}

/** 资源列（视频 / 图片 / 音频 / HTML / 链接）按单条单元格实际内容自动分流渲染类型 */
export function inferResourceRenderKind(
  val: unknown,
  keyHint?: string,
  mediaKinds?: MediaKindMap,
): ResolvedRenderKind {
  if (typeof val === 'string') {
    if (isVideoUrl(val, keyHint, mediaKinds)) return 'video'
    if (isAudioUrl(val, keyHint, mediaKinds)) return 'audio'
    if (isHtmlUrl(val, mediaKinds) || isRawHtmlSnippet(val)) return 'html'
    if (isImageUrl(val, keyHint, mediaKinds)) return 'image'
    if (isHttpUrl(val)) return 'link'
    return 'text'
  }
  if (Array.isArray(val) && val.length > 0) {
    if (extractVideoUrls(val, keyHint, mediaKinds).some((u) => isVideoUrl(u, keyHint, mediaKinds))) {
      return 'video'
    }
    if (extractAudioUrls(val, keyHint, mediaKinds).some((u) => isAudioUrl(u, keyHint, mediaKinds))) {
      return 'audio'
    }
    if (extractHtmlItems(val, mediaKinds).length > 0) return 'html'
    if (extractImageUrls(val, keyHint, mediaKinds).some((u) => isImageUrl(u, keyHint, mediaKinds))) {
      return 'image'
    }
  }
  return inferFieldRenderKind(val, keyHint, mediaKinds)
}

export function inferFieldRenderKind(
  val: unknown,
  keyHint?: string,
  mediaKinds?: MediaKindMap,
): ResolvedRenderKind {
  if (typeof val === 'string') {
    if (isVideoUrl(val, keyHint, mediaKinds)) return 'video'
    if (isAudioUrl(val, keyHint, mediaKinds)) return 'audio'
    if (isHtmlUrl(val, mediaKinds) || isRawHtmlSnippet(val)) return 'html'
    if (isImageUrl(val, keyHint, mediaKinds)) return 'image'
    if (isHttpUrl(val)) return 'link'
    if (looksLikeMarkdown(val, keyHint)) return 'markdown'
    return 'text'
  }
  if (Array.isArray(val) && val.length > 0) {
    const vids = extractVideoUrls(val, keyHint, mediaKinds).filter((u) =>
      isVideoUrl(u, keyHint, mediaKinds),
    )
    if (vids.length > 0 && (vids.length >= val.length / 2 || (keyHint && VIDEO_KEY_RE.test(keyHint)))) {
      return 'video'
    }
    const auds = extractAudioUrls(val, keyHint, mediaKinds).filter((u) =>
      isAudioUrl(u, keyHint, mediaKinds),
    )
    if (auds.length > 0 && (auds.length >= val.length / 2 || (keyHint && AUDIO_KEY_RE.test(keyHint)))) {
      return 'audio'
    }
    const imgs = extractImageUrls(val, keyHint, mediaKinds).filter((u) =>
      isImageUrl(u, keyHint, mediaKinds),
    )
    if (imgs.length > 0 && (imgs.length >= val.length / 2 || (keyHint && IMAGE_KEY_RE.test(keyHint)))) {
      return 'image'
    }
    if (val.every((x) => typeof x === 'string' && x.length <= 40)) {
      return 'tags'
    }
  }
  return 'text'
}

export interface DataSourceOption {
  path: string
  label: string
  items: Record<string, unknown>[]
  isArray: boolean
}

function normalizeItems(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) {
    return raw.map((item, idx) =>
      item !== null && typeof item === 'object' && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : { [`#${idx + 1}`]: item, value: item },
    )
  }
  if (raw !== null && typeof raw === 'object') {
    return [raw as Record<string, unknown>]
  }
  return []
}

/**
 * Breadth-first discovery of visualizable arrays and primary objects in a JSON payload.
 */
export function discoverDataSources(root: unknown): DataSourceOption[] {
  const results: DataSourceOption[] = []
  const seen = new Set<string>()

  const queue: Array<{ path: string; val: unknown; depth: number }> = [
    { path: '', val: root, depth: 0 },
  ]

  while (queue.length > 0) {
    const cur = queue.shift()!
    if (Array.isArray(cur.val)) {
      if (cur.val.length > 0 && !seen.has(cur.path)) {
        seen.add(cur.path)
        const items = normalizeItems(cur.val)
        results.push({
          path: cur.path,
          label: `${cur.path || '根数组'} (${cur.val.length})`,
          items,
          isArray: true,
        })
      }
      continue
    }

    if (cur.val !== null && typeof cur.val === 'object' && cur.depth < 4) {
      for (const [k, v] of Object.entries(cur.val as Record<string, unknown>)) {
        if (v !== null && typeof v === 'object') {
          queue.push({
            path: cur.path ? `${cur.path}.${k}` : k,
            val: v,
            depth: cur.depth + 1,
          })
        }
      }
    }
  }

  // Fallback to primary object or root object ONLY when no array was found
  if (results.length === 0 && root !== null && typeof root === 'object' && !Array.isArray(root)) {
    const rootObj = root as Record<string, unknown>
    if (
      rootObj.data &&
      typeof rootObj.data === 'object' &&
      !Array.isArray(rootObj.data)
    ) {
      results.push({
        path: 'data',
        label: 'data',
        items: [rootObj.data as Record<string, unknown>],
        isArray: false,
      })
    } else {
      results.push({
        path: '__root__',
        label: '对象',
        items: [rootObj],
        isArray: false,
      })
    }
  }

  return results
}

const PREFERRED_FIELD_RE =
  /(cover|image|img|avatar|thumb|poster|pic|title|name|nickname|author|desc|description|content|summary|text|url|link|video|audio|tags|likes|count|price)/i

export function pickDefaultFields(
  allKeys: string[],
  items: Record<string, unknown>[],
  maxCount = 5,
  mediaKinds?: MediaKindMap,
): string[] {
  if (allKeys.length <= maxCount) return [...allKeys]
  const sample = items.slice(0, 5)
  const scored = allKeys.map((k, idx) => {
    let score = 0
    if (PREFERRED_FIELD_RE.test(k)) score += 30
    for (const row of sample) {
      const v = row[k]
      if (v === undefined || v === null || v === '') continue
      const kind = inferFieldRenderKind(v, k, mediaKinds)
      if (kind === 'image') score += 45
      else if (kind === 'video' || kind === 'audio') score += 40
      else if (kind === 'markdown') score += 35
      else if (kind === 'link') score += 20
      else if (kind === 'tags') score += 20
      else if (typeof v === 'string' && v.length > 0 && v.length < 300) score += 10
      break
    }
    return { k, score, idx }
  })
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx)
  return scored
    .slice(0, maxCount)
    .sort((a, b) => a.idx - b.idx)
    .map((s) => s.k)
}

export function getByPath(obj: Record<string, unknown>, path: string): unknown {
  if (path in obj) return obj[path]
  let cur: unknown = obj
  for (const seg of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[seg]
  }
  return cur
}

export function collectFieldPaths(items: Record<string, unknown>[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const sample = items.slice(0, 8)

  const walk = (obj: Record<string, unknown>, prefix: string, depth: number) => {
    for (const [k, v] of Object.entries(obj)) {
      if (out.length >= 48) return
      const path = prefix ? `${prefix}.${k}` : k
      if (v === null || v === undefined || Array.isArray(v)) {
        if (!seen.has(path)) {
          seen.add(path)
          out.push(path)
        }
        continue
      }
      if (typeof v === 'object') {
        if (depth < 3) {
          walk(v as Record<string, unknown>, path, depth + 1)
        } else if (!seen.has(path)) {
          seen.add(path)
          out.push(path)
        }
        continue
      }
      if (!seen.has(path)) {
        seen.add(path)
        out.push(path)
      }
    }
  }

  for (const item of sample) {
    walk(item, '', 1)
  }
  return out
}

function normalizeUniqueKeyPart(val: unknown): string {
  if (val === undefined || val === null) return ''
  if (typeof val === 'string') {
    const trimmed = val.trim()
    if (/^[a-zA-Z]:[\\/]/.test(trimmed)) return trimmed.replace(/\\/g, '/').toLowerCase()
    return trimmed
  }
  if (typeof val === 'number' || typeof val === 'boolean') return String(val)
  try {
    return JSON.stringify(val)
  } catch {
    return String(val)
  }
}

export function buildUniqueKeySignature(item: unknown, uniqueKeys: string[]): string | null {
  if (uniqueKeys.length === 0) return null
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const rec = item as Record<string, unknown>
  const parts = uniqueKeys.map((k) => normalizeUniqueKeyPart(getByPath(rec, k)))
  if (parts.every((p) => p === '')) return null
  return JSON.stringify(parts)
}

export function parseVisualConfigUniqueKeys(visualConfigRaw?: string): {
  uniqueKeys: string[]
  sourcePath?: string
} {
  const raw = (visualConfigRaw ?? '').trim()
  if (!raw) return { uniqueKeys: [] }
  try {
    const cfg = JSON.parse(raw) as { uniqueKeys?: unknown; sourcePath?: unknown }
    const uniqueKeys = Array.isArray(cfg?.uniqueKeys)
      ? Array.from(
          new Set(
            cfg.uniqueKeys
              .map((k) => (typeof k === 'string' ? k.trim() : ''))
              .filter(Boolean),
          ),
        )
      : []
    const sourcePath = typeof cfg?.sourcePath === 'string' ? cfg.sourcePath : undefined
    return { uniqueKeys, sourcePath }
  } catch {
    return { uniqueKeys: [] }
  }
}

export function dedupeArrayByUniqueKeys(
  items: unknown[],
  uniqueKeys: string[],
): { items: unknown[]; removed: number } {
  if (uniqueKeys.length === 0 || items.length <= 1) return { items, removed: 0 }
  const seen = new Set<string>()
  const out: unknown[] = []
  let removed = 0
  for (const item of items) {
    const sig = buildUniqueKeySignature(item, uniqueKeys)
    if (sig !== null) {
      if (seen.has(sig)) {
        removed += 1
        continue
      }
      seen.add(sig)
    }
    out.push(item)
  }
  return { items: out, removed }
}

export function mergeArraysWithUniqueKeys(
  existing: unknown[],
  incoming: unknown[],
  uniqueKeys: string[],
): { items: unknown[]; added: number; skipped: number } {
  const seen = new Set<string>()
  const merged: unknown[] = []
  for (const item of existing) {
    const sig = uniqueKeys.length > 0 ? buildUniqueKeySignature(item, uniqueKeys) : JSON.stringify(item)
    if (sig !== null) {
      if (seen.has(sig)) continue
      seen.add(sig)
    }
    merged.push(item)
  }
  let added = 0
  let skipped = 0
  for (const item of incoming) {
    const sig = uniqueKeys.length > 0 ? buildUniqueKeySignature(item, uniqueKeys) : JSON.stringify(item)
    if (sig !== null) {
      if (seen.has(sig)) {
        skipped += 1
        continue
      }
      seen.add(sig)
    }
    merged.push(item)
    added += 1
  }
  return { items: merged, added, skipped }
}

export function dedupeJsonValueByUniqueKeys(
  value: unknown,
  uniqueKeys: string[],
  sourcePath?: string,
): { value: unknown; removed: number } {
  if (uniqueKeys.length === 0) return { value, removed: 0 }
  if (Array.isArray(value)) {
    const { items, removed } = dedupeArrayByUniqueKeys(value, uniqueKeys)
    return { value: items, removed }
  }
  if (value && typeof value === 'object') {
    const root = value as Record<string, unknown>
    if (sourcePath && sourcePath.trim()) {
      const segs = sourcePath.trim().split('.').filter(Boolean)
      const target = getByPath(root, sourcePath.trim())
      if (Array.isArray(target) && segs.length > 0) {
        const { items, removed } = dedupeArrayByUniqueKeys(target, uniqueKeys)
        if (removed === 0) return { value, removed: 0 }
        const clone = structuredClone(root)
        let cur: Record<string, unknown> = clone
        for (let i = 0; i < segs.length - 1; i += 1) {
          cur = cur[segs[i]] as Record<string, unknown>
        }
        cur[segs[segs.length - 1]] = items
        return { value: clone, removed }
      }
    }
    for (const [k, v] of Object.entries(root)) {
      if (Array.isArray(v) && v.some((x) => x && typeof x === 'object' && !Array.isArray(x))) {
        const { items, removed } = dedupeArrayByUniqueKeys(v, uniqueKeys)
        if (removed === 0) return { value, removed: 0 }
        return { value: { ...root, [k]: items }, removed }
      }
    }
  }
  return { value, removed: 0 }
}
