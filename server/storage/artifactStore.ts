import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataLocalDir } from './db'
import {
  getCurrentNodeDirScope,
  mediaUrlFor,
  resolveMediaDir,
  resolveNodeDir,
  sanitizePathSegment,
  saveStructuredMaterial,
  type NodeDirScope,
} from './mediaCache'

export type ArtifactKind = 'image' | 'video' | 'audio' | 'html' | 'text' | 'file'
export type ArtifactScope = 'run' | 'asset'

/** 智能体之间统一传输的文件引用信封（FileRef） */
export interface FileRef {
  /** 标准逻辑句柄：artifact://<id> */
  uri: string
  /** 兼容前端预览与历史工具的本地直链：/api/media/<id> */
  mediaUrl: string
  /** 唯一标识 */
  id: string
  /** 文件类型 */
  kind: ArtifactKind
  /** 可读文件名（带扩展名） */
  name: string
  /** 生命周期：run=本次运行临时文件，asset=已入库的正式素材 */
  scope: ArtifactScope
  /** MIME 类型 */
  mime: string
  /** 字节数 */
  sizeBytes: number
  /** 归属运行 ID（scope=run 时必填） */
  runId?: string
  /** 创建时间戳（ms） */
  createdAt: number
}

interface ArtifactManifestEntry extends FileRef {
  /** 相对于 `.runs/<runId>/` 的文件名（scope=run）或相对素材目录路径 */
  filename: string
  /** 产出该文件的节点/智能体名称 */
  producer?: string
  /** 若已晋升为正式素材，记录正式素材的 mediaUrl 与路径 */
  promotedMediaUrl?: string
  promotedPath?: string
}

interface RunManifest {
  runId: string
  createdAt: number
  updatedAt: number
  artifacts: Record<string, ArtifactManifestEntry>
}

interface IndexedTempArtifact {
  entry: ArtifactManifestEntry
  fullPath: string
}

/** 内存热索引：artifactId -> 临时文件路径与元数据 */
const tempIndex = new Map<string, IndexedTempArtifact>()

/** 外部提供的 mediaCache 路径回退解析器（通过 hoisted 函数避免循环导入 TDZ） */
function getFallbackSlot(): { resolver: ((ref: string) => string | null) | null } {
  const g = globalThis as Record<string, unknown>
  if (!g.__cfArtifactMediaFallback) {
    g.__cfArtifactMediaFallback = { resolver: null }
  }
  return g.__cfArtifactMediaFallback as { resolver: ((ref: string) => string | null) | null }
}

export function setArtifactMediaFallbackResolver(fn: (ref: string) => string | null): void {
  getFallbackSlot().resolver = fn
}

function hasValidNodeScope(scope?: NodeDirScope): scope is NodeDirScope {
  return Boolean(scope && (scope.componentId?.trim() || scope.componentName?.trim()))
}

/** 应用级运行期临时目录根路径：<AppData>/CreateFlow/.runs（用于非节点任务，避免污染素材根目录） */
function resolveAppRunsRootDir(): string {
  return join(dataLocalDir(), 'CreateFlow', '.runs')
}

/** 统一运行期临时目录根路径：在节点上下文中位于 `<节点目录>/.runs`，否则回退到应用级 `.runs` */
export function resolveRunsRootDir(scope?: NodeDirScope): string {
  const effective = hasValidNodeScope(scope) ? scope : getCurrentNodeDirScope()
  const dir = hasValidNodeScope(effective)
    ? join(resolveNodeDir(effective), '.runs')
    : resolveAppRunsRootDir()
  mkdirSync(dir, { recursive: true })
  return dir
}

/** 获取指定 runId 的临时工作目录：`<节点目录>/.runs/<runId>`（无节点上下文时回退到应用级 `.runs/<runId>`） */
export function resolveRunDir(runId: string, scope?: NodeDirScope): string {
  const safeRunId = sanitizePathSegment(runId, 'default-run')
  const dir = join(resolveRunsRootDir(scope), safeRunId)
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * 收集磁盘上所有存在的 `.runs` 根目录：
 * - 各节点目录下的 `<素材目录>/<工作流名称>/[数据流/]<组件名-组件id>/.runs`
 * - 历史遗留的 `<素材目录>/.runs`
 * - 应用级 `<AppData>/CreateFlow/.runs`
 */
function collectAllRunsRoots(): string[] {
  const found = new Set<string>()
  const appRuns = resolveAppRunsRootDir()
  if (existsSync(appRuns)) found.add(appRuns)

  const mediaRoot = resolveMediaDir()
  if (existsSync(mediaRoot)) {
    const walk = (dir: string, depth: number) => {
      if (depth > 3) return
      let entries: string[]
      try {
        entries = readdirSync(dir)
      } catch {
        return
      }
      for (const name of entries) {
        if (name === '.runs') {
          const p = join(dir, name)
          try {
            if (statSync(p).isDirectory()) found.add(p)
          } catch {
            /* ignore */
          }
          continue
        }
        if (name.startsWith('.')) continue
        if (depth >= 3) continue
        const p = join(dir, name)
        try {
          if (statSync(p).isDirectory()) walk(p, depth + 1)
        } catch {
          /* ignore */
        }
      }
    }
    walk(mediaRoot, 0)
  }

  return Array.from(found)
}

export function artifactUriFor(id: string): string {
  return `artifact://${encodeURIComponent(id)}`
}

const LOCAL_MEDIA_URL_RE =
  /(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?)?\/api\/media\/([^/?#\s"'`<>\]\)]+)/gi

/**
 * 将字符串中的本机 `/api/media/<id>`（含 `http://127.0.0.1:8188/api/media/<id>`）
 * 统一规范为 `artifact://<id>` 逻辑句柄，不影响外部 http(s) 链接。
 */
export function normalizeArtifactRefsInString(input: string): string {
  if (!input || !input.includes('/api/media/')) return input
  return input.replace(LOCAL_MEDIA_URL_RE, (_full, rawId: string) => {
    try {
      return artifactUriFor(decodeURIComponent(rawId))
    } catch {
      return `artifact://${rawId}`
    }
  })
}

/**
 * 递归将任意 JSON 结构（对象、数组、字符串）中的本机媒体 URL 统一转为 `artifact://<id>`。
 * 供 JSON 预览存取、卡片导出与智能体交接数据时使用。
 */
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

const ARTIFACT_URI_RE = /artifact:\/\/([^/?#\s"'`<>\]\)]+)/gi

/**
 * 外部工具隔离层：将 `artifact://<id>` 具象化为真实存在的本机磁盘绝对路径
 * （供 Python 脚本、FFmpeg、CLI 等不认识 `artifact://` 协议的外部进程直接读取）。
 */
export function materializeArtifactRefsForExternal<T>(value: T): T {
  if (typeof value === 'string') {
    if (!value.includes('artifact://')) return value
    const trimmed = value.trim()
    if (/^artifact:\/\/[^/?#\s"'`<>\]\)]+$/i.test(trimmed)) {
      const localPath = resolveArtifactPath(trimmed)
      if (localPath) return localPath as T
      const id = extractArtifactId(trimmed)
      return (id ? mediaUrlFor(id) : value) as T
    }
    return value.replace(ARTIFACT_URI_RE, (full, rawId: string) => {
      const localPath = resolveArtifactPath(full)
      if (localPath) return localPath
      try {
        return mediaUrlFor(decodeURIComponent(rawId))
      } catch {
        return full
      }
    }) as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => materializeArtifactRefsForExternal(item)) as T
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = materializeArtifactRefsForExternal(v)
    }
    return out as T
  }
  return value
}

export function extractArtifactId(raw: string): string | null {
  const trimmed = String(raw ?? '').trim().replace(/^["'`]+|["'`]+$/g, '')
  if (!trimmed) return null
  const artMatch = /^artifact:\/\/([^/?#\s]+)/i.exec(trimmed)
  if (artMatch) {
    try {
      return decodeURIComponent(artMatch[1])
    } catch {
      return artMatch[1]
    }
  }
  const mediaMatch = /\/api\/media\/([^/?#\s]+)/i.exec(trimmed)
  if (mediaMatch) {
    try {
      return decodeURIComponent(mediaMatch[1])
    } catch {
      return mediaMatch[1]
    }
  }
  return null
}

function guessMimeAndKind(filename: string, explicitMime?: string): { mime: string; kind: ArtifactKind } {
  const lowerMime = (explicitMime ?? '').toLowerCase().split(';')[0].trim()
  if (lowerMime) {
    if (lowerMime.startsWith('image/')) return { mime: lowerMime, kind: 'image' }
    if (lowerMime.startsWith('video/')) return { mime: lowerMime, kind: 'video' }
    if (lowerMime.startsWith('audio/')) return { mime: lowerMime, kind: 'audio' }
    if (lowerMime === 'text/html') return { mime: 'text/html; charset=utf-8', kind: 'html' }
    if (lowerMime.startsWith('text/') || lowerMime === 'application/json') {
      return { mime: lowerMime, kind: 'text' }
    }
  }
  const ext = extname(filename).toLowerCase()
  switch (ext) {
    case '.png':
      return { mime: 'image/png', kind: 'image' }
    case '.jpg':
    case '.jpeg':
      return { mime: 'image/jpeg', kind: 'image' }
    case '.webp':
      return { mime: 'image/webp', kind: 'image' }
    case '.gif':
      return { mime: 'image/gif', kind: 'image' }
    case '.svg':
      return { mime: 'image/svg+xml', kind: 'image' }
    case '.bmp':
      return { mime: 'image/bmp', kind: 'image' }
    case '.avif':
      return { mime: 'image/avif', kind: 'image' }
    case '.mp4':
    case '.m4v':
      return { mime: 'video/mp4', kind: 'video' }
    case '.webm':
      return { mime: 'video/webm', kind: 'video' }
    case '.mov':
      return { mime: 'video/quicktime', kind: 'video' }
    case '.mp3':
      return { mime: 'audio/mpeg', kind: 'audio' }
    case '.wav':
      return { mime: 'audio/wav', kind: 'audio' }
    case '.ogg':
      return { mime: 'audio/ogg', kind: 'audio' }
    case '.m4a':
      return { mime: 'audio/mp4', kind: 'audio' }
    case '.flac':
      return { mime: 'audio/flac', kind: 'audio' }
    case '.html':
    case '.htm':
      return { mime: 'text/html; charset=utf-8', kind: 'html' }
    case '.json':
      return { mime: 'application/json; charset=utf-8', kind: 'text' }
    case '.md':
    case '.markdown':
      return { mime: 'text/markdown; charset=utf-8', kind: 'text' }
    case '.txt':
    case '.csv':
    case '.srt':
    case '.ass':
    case '.vtt':
    case '.log':
      return { mime: 'text/plain; charset=utf-8', kind: 'text' }
    case '.pdf':
      return { mime: 'application/pdf', kind: 'file' }
    default:
      return { mime: lowerMime || 'application/octet-stream', kind: 'file' }
  }
}

function extFromMimeSimple(mime: string): string {
  const lower = mime.toLowerCase().split(';')[0].trim()
  if (lower === 'image/png') return '.png'
  if (lower === 'image/jpeg' || lower === 'image/jpg') return '.jpg'
  if (lower === 'image/webp') return '.webp'
  if (lower === 'image/gif') return '.gif'
  if (lower === 'video/mp4') return '.mp4'
  if (lower === 'video/webm') return '.webm'
  if (lower === 'audio/mpeg' || lower === 'audio/mp3') return '.mp3'
  if (lower === 'audio/wav' || lower === 'audio/x-wav') return '.wav'
  if (lower === 'audio/ogg') return '.ogg'
  if (lower === 'text/html') return '.html'
  if (lower === 'application/json') return '.json'
  if (lower.startsWith('text/')) return '.txt'
  return ''
}

function sanitizeFilename(raw: string): string {
  const base = basename(String(raw ?? '').trim())
  const cleaned = base
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 120)
  return cleaned || `file-${Date.now()}`
}

function manifestPathForRun(runDir: string): string {
  return join(runDir, 'manifest.json')
}

function loadRunManifest(runId: string, explicitRunDir?: string): RunManifest {
  const dir = explicitRunDir || resolveRunDir(runId)
  const mp = manifestPathForRun(dir)
  if (existsSync(mp)) {
    try {
      const parsed = JSON.parse(readFileSync(mp, 'utf-8')) as RunManifest
      if (parsed && typeof parsed === 'object' && parsed.artifacts) {
        return parsed
      }
    } catch {
      /* corrupted manifest, recreate */
    }
  }
  const now = Date.now()
  return { runId: sanitizePathSegment(runId, 'default-run'), createdAt: now, updatedAt: now, artifacts: {} }
}

function saveRunManifest(runId: string, manifest: RunManifest, explicitRunDir?: string): void {
  const dir = explicitRunDir || resolveRunDir(runId)
  mkdirSync(dir, { recursive: true })
  manifest.updatedAt = Date.now()
  writeFileSync(manifestPathForRun(dir), JSON.stringify(manifest, null, 2), 'utf-8')
}

/** 按需从磁盘各节点 `.runs/<runId>/manifest.json`（及历史根 `.runs/`）检索临时文件（兼容服务重启） */
function scanDiskTempArtifact(id: string): IndexedTempArtifact | null {
  for (const runsRoot of collectAllRunsRoots()) {
    try {
      for (const entryName of readdirSync(runsRoot)) {
        const runDir = join(runsRoot, entryName)
        const mp = manifestPathForRun(runDir)
        if (!existsSync(mp)) continue
        try {
          const manifest = JSON.parse(readFileSync(mp, 'utf-8')) as RunManifest
          const item = manifest?.artifacts?.[id]
          if (item) {
            const fullPath = join(runDir, item.filename)
            if (existsSync(fullPath)) {
              const hit: IndexedTempArtifact = { entry: item, fullPath }
              tempIndex.set(id, hit)
              return hit
            }
            return null
          }
        } catch {
          /* ignore unreadable manifest */
        }
      }
    } catch {
      /* ignore */
    }
  }
  return null
}

/** 查找某个临时 artifact 的磁盘记录（保证磁盘文件真实存在） */
export function lookupTempArtifact(id: string): IndexedTempArtifact | null {
  const cached = tempIndex.get(id)
  if (cached) {
    if (existsSync(cached.fullPath)) return cached
    // 文件已被用户删除，清除内存幽灵索引
    tempIndex.delete(id)
    return null
  }
  return scanDiskTempArtifact(id)
}

/**
 * 将中间产物写入当前节点运行临时区 `<节点目录>/.runs/<runId>/`（无节点上下文时回退到应用级 `.runs/<runId>/`），
 * 登记到 manifest 并返回统一的 FileRef（含 artifact:// 与 /api/media/）。
 */
export async function putTempArtifact(opts: {
  runId: string
  filename: string
  source?: string
  buffer?: Buffer
  content?: string
  base64?: string
  mime?: string
  producer?: string
  scope?: NodeDirScope
}): Promise<FileRef & { fullPath: string }> {
  const runId = sanitizePathSegment(opts.runId, 'default-run')
  let buf: Buffer
  let inferredMime = opts.mime
  let inferredExt = ''

  const src = (opts.source ?? '').trim()
  if (opts.buffer) {
    buf = opts.buffer
  } else if (src) {
    if (/^data:([^;,]+);base64,/i.test(src)) {
      const m = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(src)
      if (!m) throw new Error('无效的 data URL')
      inferredMime = inferredMime || m[1]
      inferredExt = extFromMimeSimple(m[1])
      buf = Buffer.from(m[2], 'base64')
    } else {
      const localPath = resolveArtifactPath(src)
      if (localPath) {
        buf = await readFile(localPath)
        inferredExt = extname(localPath)
      } else if (/^https?:\/\//i.test(src)) {
        const resp = await fetch(src, { redirect: 'follow', signal: AbortSignal.timeout(60_000) })
        if (!resp.ok) throw new Error(`下载远程文件失败：HTTP ${resp.status}`)
        const ct = resp.headers.get('content-type') || ''
        if (ct) {
          inferredMime = inferredMime || ct.split(';')[0].trim()
          inferredExt = extFromMimeSimple(ct)
        }
        buf = Buffer.from(await resp.arrayBuffer())
      } else {
        throw new Error(`找不到源文件（可能已被清理或删除）：${src.slice(0, 120)}`)
      }
    }
  } else if (typeof opts.base64 === 'string' && opts.base64.trim()) {
    buf = Buffer.from(opts.base64.trim(), 'base64')
  } else if (typeof opts.content === 'string') {
    buf = Buffer.from(opts.content, 'utf-8')
    inferredExt = '.txt'
    inferredMime = inferredMime || 'text/plain; charset=utf-8'
  } else {
    throw new Error('请至少提供 source、buffer、content 或 base64 之一')
  }

  let displayName = sanitizeFilename(opts.filename)
  if (inferredExt && !extname(displayName)) {
    displayName = `${displayName}${inferredExt}`
  }

  const { mime, kind } = guessMimeAndKind(displayName, inferredMime)
  const id = `tmp-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`
  const ext = extname(displayName)
  const diskFilename = `${id}${ext}`
  const runDir = resolveRunDir(runId, opts.scope)
  const fullPath = join(runDir, diskFilename)
  await writeFile(fullPath, buf)

  const entry: ArtifactManifestEntry = {
    id,
    uri: artifactUriFor(id),
    mediaUrl: mediaUrlFor(id),
    kind,
    name: displayName,
    scope: 'run',
    mime,
    sizeBytes: buf.byteLength,
    runId,
    createdAt: Date.now(),
    filename: diskFilename,
    producer: opts.producer,
  }

  const manifest = loadRunManifest(runId, runDir)
  manifest.artifacts[id] = entry
  saveRunManifest(runId, manifest, runDir)
  tempIndex.set(id, { entry, fullPath })

  return {
    uri: entry.uri,
    mediaUrl: entry.mediaUrl,
    id: entry.id,
    kind: entry.kind,
    name: entry.name,
    scope: entry.scope,
    mime: entry.mime,
    sizeBytes: entry.sizeBytes,
    runId: entry.runId,
    createdAt: entry.createdAt,
    fullPath,
  }
}

/**
 * 将一个已落盘到临时区（或外部工具刚生成的本地文件）零拷贝/拷贝登记为临时 Artifact，
 * 返回标准 FileRef。
 */
export async function registerTempFileArtifact(opts: {
  runId: string
  filePath: string
  name?: string
  producer?: string
}): Promise<FileRef & { fullPath: string }> {
  if (!existsSync(opts.filePath)) {
    throw new Error(`找不到要登记的文件：${opts.filePath}`)
  }
  const displayName = opts.name?.trim() || basename(opts.filePath)
  return putTempArtifact({
    runId: opts.runId,
    filename: displayName,
    source: opts.filePath,
    producer: opts.producer,
  })
}

/**
 * 将临时文件（或任意有效文件引用）晋升为正式素材：
 * 按规范落盘到素材目录并注册到持久化媒体库，返回 scope='asset' 的 FileRef。
 */
export async function promoteArtifactToAsset(opts: {
  ref: string
  filename?: string
  workflowName?: string
  dataFlow?: string
  componentName?: string
  componentId?: string
}): Promise<FileRef & { fullPath: string; relativePath: string; dirPath: string }> {
  const localPath = resolveArtifactStrict(opts.ref)
  const id = extractArtifactId(opts.ref)
  const tempHit = id ? lookupTempArtifact(id) : null
  const finalName = opts.filename?.trim() || tempHit?.entry.name || basename(localPath)

  const saved = await saveStructuredMaterial({
    filename: finalName,
    source: localPath,
    workflowName: opts.workflowName,
    dataFlow: opts.dataFlow,
    componentName: opts.componentName,
    componentId: opts.componentId,
  })

  const assetId = extractArtifactId(saved.mediaUrl) || `ast-${Date.now().toString(36)}`
  const { mime, kind } = guessMimeAndKind(finalName)

  if (tempHit?.entry.runId) {
    try {
      const originRunDir = dirname(tempHit.fullPath)
      const manifest = loadRunManifest(tempHit.entry.runId, originRunDir)
      if (manifest.artifacts[tempHit.entry.id]) {
        manifest.artifacts[tempHit.entry.id].promotedMediaUrl = saved.mediaUrl
        manifest.artifacts[tempHit.entry.id].promotedPath = saved.fullPath
        saveRunManifest(tempHit.entry.runId, manifest, originRunDir)
      }
    } catch {
      /* ignore manifest update failure */
    }
  }

  return {
    id: assetId,
    uri: artifactUriFor(assetId),
    mediaUrl: saved.mediaUrl,
    kind,
    name: basename(saved.fullPath),
    scope: 'asset',
    mime,
    sizeBytes: saved.sizeBytes,
    createdAt: Date.now(),
    fullPath: saved.fullPath,
    relativePath: saved.relativePath,
    dirPath: saved.dirPath,
  }
}

/**
 * 统一文件解析入口（所有智能体、工具、执行器共用）：
 * 支持 artifact://<id>、/api/media/<id>、http://.../api/media/<id>、file://、绝对路径、相对素材目录路径。
 * 强制校验磁盘文件真实存在；若文件已被删除，返回 null（绝不返回幽灵路径）。
 */
export function resolveArtifactPath(raw: string): string | null {
  let trimmed = String(raw ?? '').trim().replace(/^["'`]+|["'`]+$/g, '')
  if (!trimmed) return null

  // 1. artifact://<id> 或 /api/media/<id>
  const id = extractArtifactId(trimmed)
  if (id) {
    // 1a. 先查运行期临时文件（.runs/<runId>/）
    const tempHit = lookupTempArtifact(id)
    if (tempHit && existsSync(tempHit.fullPath)) {
      return tempHit.fullPath
    }
    // 1b. 再查正式媒体缓存（mediaCache）
    const fallbackResolver = getFallbackSlot().resolver
    if (fallbackResolver) {
      const resolved = fallbackResolver(mediaUrlFor(id))
      if (resolved && existsSync(resolved)) return resolved
    }
    return null
  }

  // 2. file:// URL
  if (/^file:\/\//i.test(trimmed)) {
    try {
      trimmed = fileURLToPath(trimmed)
    } catch {
      return null
    }
  }

  // 3. 远程 HTTP(S) 不是本地路径
  if (/^https?:\/\//i.test(trimmed) || /^data:/i.test(trimmed)) {
    return null
  }

  // 4. 绝对路径
  if (isAbsolute(trimmed)) {
    const full = resolve(trimmed)
    return existsSync(full) ? full : null
  }

  // 5. 相对于素材目录的路径
  const inMedia = resolve(resolveMediaDir(), trimmed)
  if (existsSync(inMedia)) return inMedia

  return null
}

/**
 * 严格模式解析：文件不存在或已被用户删除时，抛出清晰易懂的中文业务错误。
 */
export function resolveArtifactStrict(raw: string, label?: string): string {
  const resolved = resolveArtifactPath(raw)
  if (resolved) return resolved
  const tag = label ? `（${label}）` : ''
  throw new Error(`找不到所需文件${tag}，可能已被清理或删除：${String(raw ?? '').slice(0, 120)}`)
}

/**
 * 读取临时 Artifact 的二进制内容与元数据（供 /api/media/:id 与 /api/artifacts/:id 路由直接复用）。
 */
export async function readTempArtifactBuffer(
  id: string,
): Promise<{ entry: ArtifactManifestEntry; data: Buffer } | null> {
  const hit = lookupTempArtifact(id)
  if (!hit) return null
  try {
    const data = await readFile(hit.fullPath)
    return { entry: hit.entry, data }
  } catch {
    tempIndex.delete(id)
    return null
  }
}

/** 列出指定 runId 下所有节点 `.runs/<runId>/` 中仍然存在的临时文件 */
export function listRunArtifacts(runId: string): FileRef[] {
  const safeRunId = sanitizePathSegment(runId, 'default-run')
  const out: FileRef[] = []
  const seen = new Set<string>()
  for (const runsRoot of collectAllRunsRoots()) {
    const runDir = join(runsRoot, safeRunId)
    const mp = manifestPathForRun(runDir)
    if (!existsSync(mp)) continue
    try {
      const manifest = JSON.parse(readFileSync(mp, 'utf-8')) as RunManifest
      for (const item of Object.values(manifest.artifacts ?? {})) {
        if (seen.has(item.id)) continue
        const fullPath = join(runDir, item.filename)
        if (!existsSync(fullPath)) continue
        seen.add(item.id)
        out.push({
          uri: item.uri,
          mediaUrl: item.mediaUrl,
          id: item.id,
          kind: item.kind,
          name: item.name,
          scope: item.scope,
          mime: item.mime,
          sizeBytes: item.sizeBytes,
          runId: item.runId,
          createdAt: item.createdAt,
        })
      }
    } catch {
      /* ignore unreadable manifest */
    }
  }
  out.sort((a, b) => a.createdAt - b.createdAt)
  return out
}

/**
 * 校验节点缓存输出中引用的所有本地文件（artifact:// 与 /api/media/）是否依然存在于磁盘。
 * 若有任意文件已被用户删除，返回缺失列表，供引擎判定缓存失效并自动重跑上游。
 */
export function findMissingOutputArtifacts(outputs: Record<string, string>): string[] {
  const missing: string[] = []
  const seen = new Set<string>()
  const refRegex = /(?:artifact:\/\/[^/?#\s"'`<>\]\)]+|(?:https?:\/\/[^\s"'`<>\]\)]+)?\/api\/media\/[^/?#\s"'`<>\]\)]+)/gi

  for (const val of Object.values(outputs ?? {})) {
    if (typeof val !== 'string' || !val) continue
    let m: RegExpExecArray | null
    refRegex.lastIndex = 0
    while ((m = refRegex.exec(val)) !== null) {
      const ref = m[0]
      if (seen.has(ref)) continue
      seen.add(ref)
      if (!resolveArtifactPath(ref)) {
        missing.push(ref)
      }
    }
  }
  return missing
}

/**
 * 自动清理过期的 `.runs/` 临时目录（覆盖所有节点 `.runs/`、历史 `<素材目录>/.runs/` 与应用级 `.runs/`）：
 * - 默认保留最近 24 小时内的运行目录，且最多保留最近 20 次运行；
 * - 正在运行中的 `activeRunIds` 不会被清理；
 * - 若清理后历史 `<素材目录>/.runs` 为空，顺手移除空目录。
 */
export function cleanupExpiredRuns(opts?: {
  maxAgeMs?: number
  keepLatest?: number
  activeRunIds?: Set<string>
}): { removedRuns: number; freedBytes: number } {
  const maxAgeMs = opts?.maxAgeMs ?? 24 * 60 * 60 * 1000
  const keepLatest = opts?.keepLatest ?? 20
  const active = opts?.activeRunIds ?? new Set<string>()
  const runsRoots = collectAllRunsRoots()
  if (runsRoots.length === 0) return { removedRuns: 0, freedBytes: 0 }

  interface RunDirInfo {
    name: string
    fullPath: string
    runsRoot: string
    mtimeMs: number
  }
  const byRunName = new Map<string, number>()
  const dirs: RunDirInfo[] = []
  for (const runsRoot of runsRoots) {
    try {
      for (const entryName of readdirSync(runsRoot)) {
        const fullPath = join(runsRoot, entryName)
        try {
          const st = statSync(fullPath)
          if (!st.isDirectory()) continue
          dirs.push({ name: entryName, fullPath, runsRoot, mtimeMs: st.mtimeMs })
          const prev = byRunName.get(entryName) ?? 0
          if (st.mtimeMs > prev) byRunName.set(entryName, st.mtimeMs)
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }

  // 按 runId 最新修改时间降序，保留最近 keepLatest 次运行（同一 runId 跨多个节点的目录同步保留或清理）
  const keptRunNames = new Set(
    Array.from(byRunName.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, keepLatest)
      .map(([name]) => name),
  )
  const now = Date.now()
  let removedRuns = 0
  let freedBytes = 0

  const dirSize = (dirPath: string): number => {
    let total = 0
    try {
      for (const name of readdirSync(dirPath)) {
        const p = join(dirPath, name)
        const st = statSync(p)
        total += st.isDirectory() ? dirSize(p) : st.size
      }
    } catch {
      /* ignore */
    }
    return total
  }

  for (const d of dirs) {
    if (active.has(d.name)) continue
    const latestMtime = byRunName.get(d.name) ?? d.mtimeMs
    const expired = now - latestMtime > maxAgeMs
    const overLimit = !keptRunNames.has(d.name)
    if (!expired && !overLimit) continue
    try {
      freedBytes += dirSize(d.fullPath)
      rmSync(d.fullPath, { recursive: true, force: true })
      removedRuns += 1
      // 清除内存索引中属于该物理目录的项
      for (const [k, v] of tempIndex.entries()) {
        if (v.entry.runId === d.name && v.fullPath.startsWith(d.fullPath)) tempIndex.delete(k)
      }
    } catch {
      /* ignore locked files */
    }
  }

  // 若某个 `.runs` 目录已完全为空，顺手移除避免残留空目录
  const legacyMediaRuns = join(resolveMediaDir(), '.runs')
  for (const runsRoot of runsRoots) {
    if (runsRoot === resolveAppRunsRootDir()) continue
    try {
      if (existsSync(runsRoot) && readdirSync(runsRoot).length === 0) {
        rmSync(runsRoot, { recursive: true, force: true })
      }
    } catch {
      /* ignore */
    }
  }
  if (existsSync(legacyMediaRuns)) {
    try {
      if (readdirSync(legacyMediaRuns).length === 0) {
        rmSync(legacyMediaRuns, { recursive: true, force: true })
      }
    } catch {
      /* ignore */
    }
  }

  return { removedRuns, freedBytes }
}
