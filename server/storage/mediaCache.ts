import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, statSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import { dataLocalDir, type Database, type MediaKind, type MediaRecord } from './db'

interface MediaBridge {
  db: Database
  baseUrl: string
  onUpdated: () => void
}

let bridge: MediaBridge | null = null
let customResourcesDir = ''

function expandDirPath(raw: string): string {
  const trimmed = raw.trim().replace(/^["']+|["']+$/g, '')
  if (!trimmed) return ''
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(homedir(), trimmed.slice(2))
  }
  return isAbsolute(trimmed) ? resolve(trimmed) : resolve(process.cwd(), trimmed)
}

export function defaultResourcesDir(): string {
  return resolve(process.cwd(), 'resources')
}

export function legacyMediaDir(): string {
  return join(dataLocalDir(), 'CreateFlow', 'media')
}

export function setCustomResourcesDir(dir?: string) {
  customResourcesDir = typeof dir === 'string' ? dir.trim() : ''
  try {
    mkdirSync(resolveMediaDir(), { recursive: true })
  } catch {
    /* ignore invalid path until user finishes typing */
  }
}

export function setMediaCacheBridge(db: Database, baseUrl: string, onUpdated: () => void) {
  bridge = { db, baseUrl: baseUrl.replace(/\/+$/, ''), onUpdated }
  mkdirSync(resolveMediaDir(), { recursive: true })
}

export function resolveMediaDir(): string {
  const fromSetting = expandDirPath(customResourcesDir)
  if (fromSetting) return fromSetting
  const fromEnv = expandDirPath(process.env.CREATEFLOW_MEDIA_DIR ?? '')
  if (fromEnv) return fromEnv
  return defaultResourcesDir()
}

/** 统一临时文件根目录：位于当前素材目录下的 `.tmp`，便于随素材目录一键清理。 */
export function resolveTempRootDir(): string {
  const dir = join(resolveMediaDir(), '.tmp')
  mkdirSync(dir, { recursive: true })
  return dir
}

/** 在素材目录 `.tmp/` 下创建唯一临时子目录（替代 OS tmpdir）。 */
export function createMediaTempDir(prefix: string): string {
  return mkdtempSync(join(resolveTempRootDir(), prefix))
}

function locateCachedFile(filename: string): string | null {
  const primary = join(resolveMediaDir(), filename)
  if (existsSync(primary)) return primary
  const fallbackDefault = join(defaultResourcesDir(), filename)
  if (fallbackDefault !== primary && existsSync(fallbackDefault)) return fallbackDefault
  const legacy = join(legacyMediaDir(), filename)
  if (legacy !== primary && existsSync(legacy)) return legacy
  return null
}

function extFromMime(mime: string, kind: MediaKind): string {
  const lower = mime.toLowerCase().split(';')[0].trim()
  if (lower === 'image/png') return 'png'
  if (lower === 'image/jpeg' || lower === 'image/jpg') return 'jpg'
  if (lower === 'image/webp') return 'webp'
  if (lower === 'image/gif') return 'gif'
  if (lower === 'audio/mpeg' || lower === 'audio/mp3') return 'mp3'
  if (lower === 'audio/wav' || lower === 'audio/x-wav') return 'wav'
  if (lower === 'audio/ogg') return 'ogg'
  if (lower === 'video/mp4') return 'mp4'
  if (lower === 'video/webm') return 'webm'
  if (lower === 'text/html') return 'html'
  return kind === 'audio' ? 'mp3' : kind === 'video' ? 'mp4' : kind === 'html' ? 'html' : 'png'
}

export function mediaUrlFor(id: string): string {
  const base = bridge?.baseUrl || `http://${process.env.CREATEFLOW_HOST || '127.0.0.1'}:${process.env.CREATEFLOW_PORT || 8188}`
  return `${base}/api/media/${encodeURIComponent(id)}`
}

/**
 * Persists a generated media item (data URL or remote HTTP URL) to local disk & SQLite.
 * Never auto-deleted on close or regeneration. Returns the stable local HTTP URL.
 */
export async function cacheGeneratedMedia(input: {
  kind: MediaKind
  source: string
  prompt?: string
  model?: string
  nodeTitle?: string
}): Promise<string> {
  if (!bridge) return input.source
  const { source, kind } = input
  if (!source) return source

  // Already a local cached URL on this server
  if (source.startsWith(`${bridge.baseUrl}/api/media/`)) return source

  let buffer: Buffer
  let mime =
    kind === 'audio'
      ? 'audio/mpeg'
      : kind === 'video'
        ? 'video/mp4'
        : kind === 'html'
          ? 'text/html; charset=utf-8'
          : 'image/png'

  if (source.startsWith('data:')) {
    const match = source.match(/^data:([^;]+);base64,(.+)$/)
    if (match) {
      mime = match[1]
      buffer = Buffer.from(match[2], 'base64')
    } else if (kind === 'html' && source.startsWith('data:text/html')) {
      const comma = source.indexOf(',')
      if (comma === -1) return source
      buffer = Buffer.from(decodeURIComponent(source.slice(comma + 1)), 'utf-8')
    } else {
      return source
    }
  } else if (source.startsWith('http://') || source.startsWith('https://')) {
    try {
      const resp = await fetch(source)
      if (!resp.ok) return source
      const ct = resp.headers.get('content-type')
      if (ct) mime = ct.split(';')[0].trim()
      buffer = Buffer.from(await resp.arrayBuffer())
    } catch {
      return source
    }
  } else if (kind === 'html' && /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(source)) {
    buffer = Buffer.from(source, 'utf-8')
  } else if (kind === 'html' && existsSync(source)) {
    try {
      buffer = await readFile(source)
    } catch {
      return source
    }
  } else {
    return source
  }

  const ext = extFromMime(mime, kind)
  const id = `${kind.slice(0, 3)}-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`
  const filename = `${id}.${ext}`
  const dir = resolveMediaDir()
  mkdirSync(dir, { recursive: true })
  await writeFile(join(dir, filename), buffer)

  const record: MediaRecord = {
    id,
    kind,
    filename,
    mime,
    size: buffer.byteLength,
    prompt: (input.prompt ?? '').slice(0, 1000),
    model: input.model ?? '',
    nodeTitle: input.nodeTitle ?? '',
    createdAt: Date.now(),
  }

  bridge.db.insertMedia(record)
  bridge.onUpdated()
  return mediaUrlFor(id)
}

/** Persists an in-memory Buffer directly to local disk & SQLite without base64 round-tripping. */
export async function cacheMediaBuffer(input: {
  kind: MediaKind
  buffer: Buffer
  mime?: string
  prompt?: string
  model?: string
  nodeTitle?: string
}): Promise<string> {
  if (!bridge) throw new Error('媒体缓存尚未初始化')
  const mime =
    input.mime ||
    (input.kind === 'audio'
      ? 'audio/mpeg'
      : input.kind === 'video'
        ? 'video/mp4'
        : input.kind === 'html'
          ? 'text/html; charset=utf-8'
          : 'image/png')
  const ext = extFromMime(mime, input.kind)
  const id = `${input.kind.slice(0, 3)}-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`
  const filename = `${id}.${ext}`
  const dir = resolveMediaDir()
  mkdirSync(dir, { recursive: true })
  await writeFile(join(dir, filename), input.buffer)

  const record: MediaRecord = {
    id,
    kind: input.kind,
    filename,
    mime,
    size: input.buffer.byteLength,
    prompt: (input.prompt ?? '').slice(0, 1000),
    model: input.model ?? '',
    nodeTitle: input.nodeTitle ?? '',
    createdAt: Date.now(),
  }

  bridge.db.insertMedia(record)
  bridge.onUpdated()
  return mediaUrlFor(id)
}

function guessMimeByFilename(filename: string): { mime: string; kind: MediaKind } {
  const ext = extname(filename).toLowerCase()
  if (ext === '.png') return { mime: 'image/png', kind: 'image' }
  if (ext === '.jpg' || ext === '.jpeg') return { mime: 'image/jpeg', kind: 'image' }
  if (ext === '.webp') return { mime: 'image/webp', kind: 'image' }
  if (ext === '.gif') return { mime: 'image/gif', kind: 'image' }
  if (ext === '.svg') return { mime: 'image/svg+xml', kind: 'image' }
  if (ext === '.bmp') return { mime: 'image/bmp', kind: 'image' }
  if (ext === '.avif') return { mime: 'image/avif', kind: 'image' }
  if (ext === '.mp4' || ext === '.m4v') return { mime: 'video/mp4', kind: 'video' }
  if (ext === '.webm') return { mime: 'video/webm', kind: 'video' }
  if (ext === '.mov') return { mime: 'video/quicktime', kind: 'video' }
  if (ext === '.mp3') return { mime: 'audio/mpeg', kind: 'audio' }
  if (ext === '.wav') return { mime: 'audio/wav', kind: 'audio' }
  if (ext === '.ogg') return { mime: 'audio/ogg', kind: 'audio' }
  if (ext === '.m4a') return { mime: 'audio/mp4', kind: 'audio' }
  if (ext === '.html' || ext === '.htm') return { mime: 'text/html; charset=utf-8', kind: 'html' }
  return { mime: 'application/octet-stream', kind: 'image' }
}

function locateDirectResourceFile(rawId: string): string | null {
  const trimmed = rawId.trim()
  if (!trimmed || trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
    return null
  }
  const safeName = basename(trimmed)
  if (!safeName || safeName !== trimmed) return null
  return locateCachedFile(safeName)
}

export async function readCachedMedia(
  db: Database,
  id: string,
): Promise<{ record: MediaRecord; data: Buffer } | null> {
  const record = db.getMedia(id)
  if (record) {
    const filePath = locateCachedFile(record.filename)
    if (!filePath) return null
    try {
      const data = await readFile(filePath)
      return { record, data }
    } catch {
      return null
    }
  }

  // 兼容直接下载/保存到素材目录下的本地文件（如 Python/Shell 写入的 /api/media/xxx.jpg）
  const directPath = locateDirectResourceFile(id)
  if (!directPath) return null
  try {
    const data = await readFile(directPath)
    const { mime, kind } = guessMimeByFilename(directPath)
    const st = statSync(directPath)
    return {
      record: {
        id,
        kind,
        filename: basename(directPath),
        mime,
        size: data.byteLength,
        prompt: basename(directPath),
        model: 'local-file',
        nodeTitle: basename(directPath),
        createdAt: Math.round(st.mtimeMs || Date.now()),
      },
      data,
    }
  } catch {
    return null
  }
}

/** Resolves a local `/api/media/:id` URL back to its real absolute file path on disk (for Computer Use file upload). */
export function resolveCachedMediaLocalPath(url: string): string | null {
  if (!url) return null
  const m = url.match(/\/api\/media\/([^/?#]+)/)
  if (!m) return null
  const id = decodeURIComponent(m[1])
  if (bridge) {
    const record = bridge.db.getMedia(id)
    if (record) {
      return locateCachedFile(record.filename) ?? join(resolveMediaDir(), record.filename)
    }
  }
  return locateDirectResourceFile(id)
}

export async function deleteCachedMedia(db: Database, id: string): Promise<boolean> {
  const record = db.getMedia(id)
  if (!record) return false
  db.deleteMedia(id)
  const filePath = locateCachedFile(record.filename)
  if (filePath) {
    try {
      await unlink(filePath)
    } catch {
      /* file already gone */
    }
  }
  bridge?.onUpdated()
  return true
}

/**
 * Scan the active resources directory for `.html`/`.htm` files not yet indexed
 * in `media_cache` (e.g. HTML reports written by CLI/agent runs) and register them.
 */
export function syncResourcesHtmlCache(db: Database): void {
  const dir = resolveMediaDir()
  if (!existsSync(dir)) return
  try {
    const existingNames = new Set(db.listMedia(500).map((m) => m.filename))
    for (const entry of readdirSync(dir)) {
      if (!/\.(?:html|htm)$/i.test(entry)) continue
      if (existingNames.has(entry)) continue
      const fullPath = join(dir, entry)
      try {
        const st = statSync(fullPath)
        if (!st.isFile()) continue
        db.insertMedia({
          id: `htm-${randomUUID().slice(0, 12)}`,
          kind: 'html',
          filename: entry,
          mime: 'text/html; charset=utf-8',
          size: st.size,
          prompt: fullPath,
          model: 'html',
          nodeTitle: entry.replace(/\.(?:html|htm)$/i, ''),
          createdAt: Math.round(st.mtimeMs || Date.now()),
        })
      } catch {
        /* ignore unreadable file */
      }
    }
  } catch {
    /* ignore */
  }
}
