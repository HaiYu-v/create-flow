import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dataLocalDir, type Database, type MediaKind, type MediaRecord } from './db'

interface MediaBridge {
  db: Database
  baseUrl: string
  onUpdated: () => void
}

let bridge: MediaBridge | null = null

export function setMediaCacheBridge(db: Database, baseUrl: string, onUpdated: () => void) {
  bridge = { db, baseUrl: baseUrl.replace(/\/+$/, ''), onUpdated }
  mkdirSync(resolveMediaDir(), { recursive: true })
}

export function resolveMediaDir(): string {
  const custom = process.env.CREATEFLOW_MEDIA_DIR?.trim()
  if (custom) return custom
  return join(dataLocalDir(), 'CreateFlow', 'media')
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
  return kind === 'audio' ? 'mp3' : kind === 'video' ? 'mp4' : 'png'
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
  let mime = kind === 'audio' ? 'audio/mpeg' : kind === 'video' ? 'video/mp4' : 'image/png'

  if (source.startsWith('data:')) {
    const match = source.match(/^data:([^;]+);base64,(.+)$/)
    if (!match) return source
    mime = match[1]
    buffer = Buffer.from(match[2], 'base64')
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

export async function readCachedMedia(
  db: Database,
  id: string,
): Promise<{ record: MediaRecord; data: Buffer } | null> {
  const record = db.getMedia(id)
  if (!record) return null
  try {
    const data = await readFile(join(resolveMediaDir(), record.filename))
    return { record, data }
  } catch {
    return null
  }
}

export async function deleteCachedMedia(db: Database, id: string): Promise<boolean> {
  const record = db.getMedia(id)
  if (!record) return false
  db.deleteMedia(id)
  try {
    await unlink(join(resolveMediaDir(), record.filename))
  } catch {
    /* file already gone */
  }
  bridge?.onUpdated()
  return true
}
