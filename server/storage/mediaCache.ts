import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, statSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import { dataLocalDir, type Database, type MediaKind, type MediaRecord } from './db'
import {
  extractArtifactId,
  lookupTempArtifact,
  readTempArtifactBuffer,
  setArtifactMediaFallbackResolver,
} from './artifactStore'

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

export interface NodeDirScope {
  signal?: AbortSignal
  workflowName?: string
  dataFlow?: string
  componentName?: string
  componentId?: string
  runId?: string
}

const nodeDirScopeStorage = new AsyncLocalStorage<NodeDirScope>()

/** 在指定的节点目录作用域内执行异步逻辑，期间临时文件与运行期文件都会落盘到该节点目录下的 `.tmp` / `.runs`。 */
export function runWithNodeDirScope<T>(scope: NodeDirScope, fn: () => T): T {
  const prev = nodeDirScopeStorage.getStore()
  const merged: NodeDirScope = {
    workflowName: scope.workflowName?.trim() || prev?.workflowName,
    dataFlow: scope.dataFlow?.trim() || prev?.dataFlow,
    componentName: scope.componentName?.trim() || prev?.componentName,
    componentId: scope.componentId?.trim() || prev?.componentId,
    runId: scope.runId?.trim() || prev?.runId,
    signal: scope.signal ?? prev?.signal,
  }
  return nodeDirScopeStorage.run(merged, fn)
}

/** 获取当前异步执行链路上的节点目录作用域（若不在任何节点内则返回 undefined）。 */
export function getCurrentNodeDirScope(): NodeDirScope | undefined {
  return nodeDirScopeStorage.getStore()
}

function hasValidNodeScope(scope?: NodeDirScope): scope is NodeDirScope {
  return Boolean(scope && (scope.componentId?.trim() || scope.componentName?.trim()))
}

function buildNodeDirSegments(scope?: NodeDirScope): string[] {
  const wf = sanitizePathSegment(scope?.workflowName, '默认工作流')
  const df = scope?.dataFlow?.trim() ? sanitizePathSegment(scope.dataFlow, '') : ''
  const compName = sanitizePathSegment(scope?.componentName, '智能体')
  const compId = sanitizePathSegment(scope?.componentId, 'node')
  const compDir = `${compName}-${compId}`
  return [wf, ...(df ? [df] : []), compDir]
}

/** 计算并确保节点目录存在：<素材目录>/<工作流名称>/[数据流/]<组件名-组件id> */
export function resolveNodeDir(scope?: NodeDirScope): string {
  const effective = scope ?? getCurrentNodeDirScope()
  const dirPath = join(resolveMediaDir(), ...buildNodeDirSegments(effective))
  mkdirSync(dirPath, { recursive: true })
  return dirPath
}

/** 应用级临时目录（用于非节点任务或全局共享缓存，如 GPU 热启动 Profile、插件解压、登录态临时拷贝），避免污染素材根目录。 */
export function resolveAppTempRootDir(): string {
  const dir = join(dataLocalDir(), 'CreateFlow', '.tmp')
  mkdirSync(dir, { recursive: true })
  return dir
}

/** 在应用级临时目录下创建唯一临时子目录。 */
export function createAppTempDir(prefix: string): string {
  return mkdtempSync(join(resolveAppTempRootDir(), prefix))
}

/** 统一临时文件根目录：在节点执行上下文中位于 `<节点目录>/.tmp`，否则回退到应用级 `.tmp`。 */
export function resolveTempRootDir(scope?: NodeDirScope): string {
  const effective = hasValidNodeScope(scope) ? scope : getCurrentNodeDirScope()
  if (hasValidNodeScope(effective)) {
    const dir = join(resolveNodeDir(effective), '.tmp')
    mkdirSync(dir, { recursive: true })
    return dir
  }
  return resolveAppTempRootDir()
}

/** 在临时目录（节点 `<节点目录>/.tmp/` 或应用级 `.tmp/`）下创建唯一临时子目录（替代 OS tmpdir）。 */
export function createMediaTempDir(prefix: string, scope?: NodeDirScope): string {
  return mkdtempSync(join(resolveTempRootDir(scope), prefix))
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

export interface MediaMetaInfo {
  id: string
  kind: 'image' | 'video' | 'audio' | 'html' | 'text' | 'file'
  mime: string
  name?: string
}

/**
 * 轻量元数据查询：在不把视频/图片二进制读入内存的前提下，
 * 依次查询 media_cache、运行期临时产物（.runs/<runId>/manifest.json）与素材目录直链文件。
 */
export function lookupMediaMeta(db: Database, rawId: string): MediaMetaInfo | null {
  const id = rawId.trim()
  if (!id) return null

  const record = db.getMedia(id)
  if (record) {
    if (!locateCachedFile(record.filename)) return null
    return {
      id: record.id,
      kind: record.kind,
      mime: record.mime,
      name: record.prompt || record.filename,
    }
  }

  const tempHit = lookupTempArtifact(id)
  if (tempHit) {
    return {
      id: tempHit.entry.id,
      kind: tempHit.entry.kind,
      mime: tempHit.entry.mime,
      name: tempHit.entry.name,
    }
  }

  const directPath = locateDirectResourceFile(id)
  if (!directPath) return null
  const { mime, kind } = guessMimeByFilename(directPath)
  return { id, kind, mime, name: basename(directPath) }
}

/**
 * 解析缓存媒体（media_cache / 运行期临时产物 / 素材目录直链文件）对应的本地物理路径、MIME 与字节大小，
 * 供 HTTP Range 流式分片读取直接复用，避免将几十～几百 MB 的视频整块读入 Node Buffer。
 */
export function resolveCachedMediaStreamTarget(
  db: Database,
  id: string,
): { filePath: string; mime: string; size: number } | null {
  const record = db.getMedia(id)
  if (record) {
    const filePath = locateCachedFile(record.filename)
    if (!filePath) {
      try {
        db.deleteMedia(id)
      } catch {
        /* ignore */
      }
      return null
    }
    try {
      const st = statSync(filePath)
      if (!st.isFile()) return null
      return { filePath, mime: record.mime, size: st.size }
    } catch {
      return null
    }
  }

  const tempHit = lookupTempArtifact(id)
  if (tempHit && existsSync(tempHit.fullPath)) {
    try {
      const st = statSync(tempHit.fullPath)
      if (st.isFile()) {
        return { filePath: tempHit.fullPath, mime: tempHit.entry.mime, size: st.size }
      }
    } catch {
      /* fall through */
    }
  }

  const directPath = locateDirectResourceFile(id)
  if (!directPath) return null
  try {
    const st = statSync(directPath)
    if (!st.isFile()) return null
    const { mime } = guessMimeByFilename(directPath)
    return { filePath: directPath, mime, size: st.size }
  } catch {
    return null
  }
}

export async function readCachedMedia(
  db: Database,
  id: string,
): Promise<{ record: MediaRecord; data: Buffer } | null> {
  const record = db.getMedia(id)
  if (record) {
    const filePath = locateCachedFile(record.filename)
    if (!filePath) {
      // 文件已被用户手动删除：顺手清理数据库中的幽灵记录
      try {
        db.deleteMedia(id)
      } catch {
        /* ignore */
      }
      return null
    }
    try {
      const data = await readFile(filePath)
      return { record, data }
    } catch {
      return null
    }
  }

  // 兼容读取运行期临时文件（.runs/<runId>/）：让前端与工具可直接通过 /api/media/<tmpId> 预览
  const tempHit = await readTempArtifactBuffer(id)
  if (tempHit) {
    const k = tempHit.entry.kind
    const mediaKind: MediaKind =
      k === 'video' || k === 'audio' || k === 'html' ? k : 'image'
    return {
      record: {
        id: tempHit.entry.id,
        kind: mediaKind,
        filename: tempHit.entry.filename,
        mime: tempHit.entry.mime,
        size: tempHit.data.byteLength,
        prompt: tempHit.entry.name,
        model: 'run-temp-artifact',
        nodeTitle: tempHit.entry.producer ?? tempHit.entry.name,
        createdAt: tempHit.entry.createdAt,
      },
      data: tempHit.data,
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

/** 仅查持久化 mediaCache（供 artifactStore 回退调用，避免循环） */
function resolvePersistedMediaLocalPath(url: string): string | null {
  const id = extractArtifactId(url)
  if (!id) return null
  if (bridge) {
    const record = bridge.db.getMedia(id)
    if (record) {
      const found = locateCachedFile(record.filename)
      if (found) return found
      // 文件已被删除，不再返回幽灵路径
      return null
    }
  }
  return locateDirectResourceFile(id)
}

setArtifactMediaFallbackResolver(resolvePersistedMediaLocalPath)

/**
 * Resolves a local `artifact://:id` or `/api/media/:id` URL back to its real existing absolute file path on disk.
 * Always verifies the file still exists on disk; returns null if it was deleted.
 */
export function resolveCachedMediaLocalPath(url: string): string | null {
  if (!url) return null
  const id = extractArtifactId(url)
  if (!id) return null
  const tempHit = lookupTempArtifact(id)
  if (tempHit && existsSync(tempHit.fullPath)) {
    return tempHit.fullPath
  }
  return resolvePersistedMediaLocalPath(url)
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

let lastHtmlSyncDir = ''
let lastHtmlSyncDirMtime = -1
let lastHtmlSyncAt = 0

/**
 * Scan the active resources directory for `.html`/`.htm` files not yet indexed
 * in `media_cache` (e.g. HTML reports written by CLI/agent runs) and register them.
 */
export function syncResourcesHtmlCache(db: Database): void {
  const dir = resolveMediaDir()
  if (!existsSync(dir)) return
  try {
    const now = Date.now()
    const dirStat = statSync(dir)
    const dirMtime = Math.round(dirStat.mtimeMs)
    // 目录未变化且刚扫描过时直接跳过，避免每次列表请求重复扫盘
    if (dir === lastHtmlSyncDir && dirMtime === lastHtmlSyncDirMtime && now - lastHtmlSyncAt < 30_000) {
      return
    }
    lastHtmlSyncDir = dir
    lastHtmlSyncDirMtime = dirMtime
    lastHtmlSyncAt = now

    const existingNames = db.listMediaFilenames()
    const toInsert: MediaRecord[] = []
    for (const entry of readdirSync(dir)) {
      if (!/\.(?:html|htm)$/i.test(entry)) continue
      if (existingNames.has(entry)) continue
      const fullPath = join(dir, entry)
      try {
        const st = statSync(fullPath)
        if (!st.isFile()) continue
        toInsert.push({
          id: `htm-${randomUUID().slice(0, 12)}`,
          kind: 'html',
          filename: entry,
          mime: 'text/html; charset=utf-8',
          size: st.size,
          prompt: fullPath,
          model: 'html',
          nodeTitle: entry.replace(/\.(?:html|htm)$/i, ''),
          createdAt: Math.round(st.mtimeMs || now),
        })
      } catch {
        /* ignore unreadable file */
      }
    }
    if (toInsert.length > 0) {
      db.insertMediaBatch(toInsert)
    }
  } catch {
    /* ignore */
  }
}

/** 清洗路径分段：移除 Windows 非法字符与路径穿越符号 */
export function sanitizePathSegment(raw: string | undefined, fallback: string): string {
  const cleaned = String(raw ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.+/g, (m) => (m.length > 1 ? '_' : m))
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 80)
  return cleaned || fallback
}

/** 清洗素材文件名（保留扩展名，移除路径分隔符与非法字符） */
function sanitizeMaterialFilename(raw: string): string {
  const base = basename(String(raw ?? '').trim())
  const cleaned = base
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 120)
  return cleaned || `material-${Date.now()}`
}

export interface StructuredMaterialPathOptions {
  workflowName?: string
  dataFlow?: string
  componentName?: string
  componentId?: string
  filename: string
}

/**
 * 按统一规则生成素材落盘路径：
 * <素材目录>/工作流名称/数据流(没有就不要)/组件名-组件id/素材名称
 */
export function resolveStructuredMaterialPath(opts: StructuredMaterialPathOptions): {
  fullPath: string
  relativePath: string
  dirPath: string
} {
  const rootDir = resolveMediaDir()
  const file = sanitizeMaterialFilename(opts.filename)
  const segments = buildNodeDirSegments(opts)
  const dirPath = join(rootDir, ...segments)
  mkdirSync(dirPath, { recursive: true })
  const fullPath = join(dirPath, file)
  const relativePath = [...segments, file].join('/')
  return { fullPath, relativePath, dirPath }
}

/**
 * 将已经落盘在素材目录（含规范子目录）的文件零拷贝注册到媒体缓存表，返回稳定 /api/media/<id> 直链。
 */
export function registerExistingMediaFile(opts: {
  fullPath: string
  relativePath: string
  prompt?: string
  model?: string
  nodeTitle?: string
}): string {
  if (!bridge || !existsSync(opts.fullPath)) return ''
  try {
    const st = statSync(opts.fullPath)
    if (!st.isFile()) return ''
    const { mime, kind } = guessMimeByFilename(opts.fullPath)
    const id = `${kind.slice(0, 3)}-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`
    const record: MediaRecord = {
      id,
      kind,
      filename: opts.relativePath.replace(/\\/g, '/'),
      mime,
      size: st.size,
      prompt: (opts.prompt ?? opts.relativePath).slice(0, 1000),
      model: opts.model ?? 'structured-material',
      nodeTitle: opts.nodeTitle ?? '',
      createdAt: Date.now(),
    }
    bridge.db.insertMedia(record)
    bridge.onUpdated()
    return mediaUrlFor(id)
  } catch {
    return ''
  }
}

/**
 * 将素材（本地文件、/api/media/ 缓存、data URL、远程 URL、base64 或文本）
 * 按「工作流名称/[数据流/]组件名-组件id/素材名称」保存到素材目录，
 * 并自动零拷贝注册进媒体缓存返回 /api/media/<id> 可下载直链。
 */
export async function saveStructuredMaterial(opts: {
  filename: string
  source?: string
  content?: string
  base64?: string
  workflowName?: string
  dataFlow?: string
  componentName?: string
  componentId?: string
}): Promise<{
  fullPath: string
  relativePath: string
  dirPath: string
  sizeBytes: number
  mediaUrl: string
}> {
  let buffer: Buffer
  let inferredExt = ''
  const src = (opts.source ?? '').trim()

  if (src) {
    // 1. Data URL
    if (/^data:([^;,]+);base64,/i.test(src)) {
      const m = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(src)
      if (!m) throw new Error('无效的 data URL')
      const mime = m[1].toLowerCase()
      inferredExt = `.${extFromMime(mime, mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : mime.includes('html') ? 'html' : 'image')}`
      buffer = Buffer.from(m[2], 'base64')
    } else {
      // 2. 本地路径或 /api/media/... 缓存路径
      const cached = resolveCachedMediaLocalPath(src)
      const unquoted = src.replace(/^["']|["']$/g, '')
      const localFile = cached && existsSync(cached) ? cached : existsSync(unquoted) ? unquoted : null
      if (localFile) {
        buffer = await readFile(localFile)
        inferredExt = extname(localFile)
      } else if (/^https?:\/\//i.test(src)) {
        // 3. 远程 HTTP/HTTPS URL
        const resp = await fetch(src, { redirect: 'follow', signal: AbortSignal.timeout(60_000) })
        if (!resp.ok) throw new Error(`下载远程素材失败：HTTP ${resp.status}`)
        const ct = resp.headers.get('content-type') || ''
        if (ct) {
          const kind: MediaKind = ct.startsWith('video/')
            ? 'video'
            : ct.startsWith('audio/')
              ? 'audio'
              : ct.includes('html')
                ? 'html'
                : 'image'
          inferredExt = `.${extFromMime(ct, kind)}`
        }
        buffer = Buffer.from(await resp.arrayBuffer())
      } else {
        throw new Error(`找不到源素材文件或链接：${src.slice(0, 120)}`)
      }
    }
  } else if (typeof opts.base64 === 'string' && opts.base64.trim()) {
    buffer = Buffer.from(opts.base64.trim(), 'base64')
  } else if (typeof opts.content === 'string') {
    buffer = Buffer.from(opts.content, 'utf-8')
    inferredExt = '.txt'
  } else {
    throw new Error('请至少提供 source（文件路径/URL）、content（文本）或 base64 之一')
  }

  let finalFilename = opts.filename.trim()
  if (inferredExt && !extname(finalFilename)) {
    finalFilename = `${finalFilename}${inferredExt}`
  }

  const resolved = resolveStructuredMaterialPath({
    workflowName: opts.workflowName,
    dataFlow: opts.dataFlow,
    componentName: opts.componentName,
    componentId: opts.componentId,
    filename: finalFilename,
  })
  await writeFile(resolved.fullPath, buffer)
  const mediaUrl = registerExistingMediaFile({
    fullPath: resolved.fullPath,
    relativePath: resolved.relativePath,
    prompt: resolved.relativePath,
    model: 'save-material',
    nodeTitle: opts.componentName || '保存素材',
  })
  return {
    ...resolved,
    sizeBytes: buffer.length,
    mediaUrl,
  }
}
