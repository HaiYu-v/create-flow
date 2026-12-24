import { createReadStream, existsSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseFileBuffer } from '../utils/fileTextParser'
import { cleanupExpiredRuns, listRunArtifacts } from '../storage/artifactStore'
import {
  cacheGeneratedMedia,
  runWithNodeDirScope,
  cacheMediaBuffer,
  deleteCachedMedia,
  lookupMediaMeta,
  mediaUrlFor,
  resolveCachedMediaLocalPath,
  resolveCachedMediaStreamTarget,
  resolveMediaDir,
  syncResourcesHtmlCache,
} from '../storage/mediaCache'
import { trimTtsSilence } from '../runners/ttsRunner'
import { renderVideoEditorProject } from '../runners/videoEditorRenderer'
import {
  readJsonBody,
  readRawBody,
  revealInFileManager,
  sendJson,
  setCors,
  type RouteContext,
} from './router'

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
}

function guessMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
}

function resolveLocalFilePath(raw: string): string | null {
  let trimmed = raw.trim().replace(/^["'`]+|["'`]+$/g, '')
  if (!trimmed) return null
  if (/^file:\/\//i.test(trimmed)) {
    try {
      trimmed = fileURLToPath(trimmed)
    } catch {
      return null
    }
  }
  if (isAbsolute(trimmed)) {
    const full = resolve(trimmed)
    return existsSync(full) ? full : null
  }
  const inResources = resolve(resolveMediaDir(), trimmed)
  if (existsSync(inResources)) return inResources
  const inCwd = resolve(process.cwd(), trimmed)
  return existsSync(inCwd) ? inCwd : null
}

export async function handleMediaRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, db } = ctx

  // --- Run Temp Artifacts ---
  if (req.method === 'POST' && pathname === '/api/artifacts/cleanup') {
    const result = cleanupExpiredRuns()
    sendJson(res, 200, { ok: true, ...result })
    return true
  }

  const runArtifactsMatch = pathname.match(/^\/api\/artifacts\/run\/([^/]+)$/)
  if (runArtifactsMatch && req.method === 'GET') {
    const runId = decodeURIComponent(runArtifactsMatch[1])
    sendJson(res, 200, { ok: true, runId, items: listRunArtifacts(runId) })
    return true
  }

  // --- File Upload & Text Extraction (PDF / MD / TXT / SRT) ---
  if (req.method === 'POST' && (pathname === '/api/media/parse-file' || pathname === '/api/media/parse-pdf')) {
    try {
      const fullContentType = String(req.headers['content-type'] ?? 'application/octet-stream')
      const rawMime = fullContentType.split(';')[0].trim().toLowerCase()

      if (rawMime === 'application/json') {
        const body = (await readJsonBody(req)) as { filePath?: unknown } | undefined
        const rawPath = typeof body?.filePath === 'string' ? body.filePath : ''
        const resolvedPath = resolveLocalFilePath(rawPath)
        if (!resolvedPath) {
          sendJson(res, 404, { error: '文件不存在' })
          return true
        }
        const buf = await readFile(resolvedPath)
        const info = await stat(resolvedPath)
        const name = basename(resolvedPath)
        const parsed = await parseFileBuffer(buf, name, resolvedPath)
        sendJson(res, 200, {
          ok: true,
          filename: name,
          filePath: resolvedPath,
          size: info.size,
          pages: parsed.pages,
          text: parsed.text,
          charCount: parsed.text.length,
          method: parsed.method,
        })
        return true
      }

      const rawNameHeader = req.headers['x-file-name']
      const rawName =
        url.searchParams.get('name') ??
        (Array.isArray(rawNameHeader) ? rawNameHeader[0] : (rawNameHeader ?? ''))
      let fileName = 'document'
      try {
        fileName = basename(decodeURIComponent(rawName || 'document')) || 'document'
      } catch {
        fileName = basename(rawName || 'document') || 'document'
      }

      const MAX_FILE_BYTES = 100 * 1024 * 1024
      let buffer: Buffer = await readRawBody(req, MAX_FILE_BYTES)
      if (buffer.byteLength === 0) {
        sendJson(res, 400, { error: '上传文件为空' })
        return true
      }

      // 兼容 multipart/form-data 上传
      if (rawMime === 'multipart/form-data') {
        const bMatch = fullContentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i)
        const boundary = (bMatch?.[1] || bMatch?.[2] || '').trim()
        if (boundary) {
          const delim = Buffer.from(`--${boundary}`)
          const sep = Buffer.from('\r\n\r\n')
          let pos = buffer.indexOf(delim)
          while (pos >= 0) {
            const partStart = pos + delim.length
            if (buffer.subarray(partStart, partStart + 2).toString('utf8') === '--') break
            const nextPos = buffer.indexOf(delim, partStart)
            if (nextPos < 0) break
            const hdrEnd = buffer.indexOf(sep, partStart)
            if (hdrEnd > partStart && hdrEnd < nextPos) {
              const hdrText = buffer.subarray(partStart, hdrEnd).toString('utf8')
              const bodyStart = hdrEnd + 4
              let bodyEnd = nextPos
              if (bodyEnd >= 2 && buffer[bodyEnd - 2] === 13 && buffer[bodyEnd - 1] === 10) {
                bodyEnd -= 2
              }
              const fnMatch = hdrText.match(/filename="([^"]+)"/i)
              if (fnMatch?.[1]) {
                fileName = basename(fnMatch[1]) || fileName
                buffer = buffer.subarray(bodyStart, bodyEnd)
                break
              }
            }
            pos = nextPos
          }
        }
      }

      const ext = extname(fileName).toLowerCase()
      const isPdfMagic = buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-'
      const isPdf = isPdfMagic || ext === '.pdf'
      const isTextDoc =
        ext === '.md' ||
        ext === '.markdown' ||
        ext === '.txt' ||
        ext === '.srt' ||
        rawMime === 'text/markdown' ||
        rawMime === 'text/plain' ||
        rawMime === 'application/x-subrip'
      if (!isPdf && !isTextDoc) {
        sendJson(res, 400, { error: '仅支持 PDF / MD / TXT / SRT 文件' })
        return true
      }

      // 统一保存到用户配置的素材目录下
      const targetDir = join(resolveMediaDir(), isPdf ? 'pdf' : 'files')
      await mkdir(targetDir, { recursive: true })
      const safeExt = ext || (isPdf ? '.pdf' : '.txt')
      const safeStem = basename(fileName, extname(fileName))
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
        .trim() || 'document'
      const savedName = `${safeStem}-${Date.now().toString(36)}${safeExt}`
      const savedPath = join(targetDir, savedName)
      await writeFile(savedPath, buffer)

      const parsed = await parseFileBuffer(buffer, fileName, savedPath)

      sendJson(res, 200, {
        ok: true,
        filename: fileName,
        filePath: savedPath,
        size: buffer.byteLength,
        pages: parsed.pages,
        text: parsed.text,
        charCount: parsed.text.length,
        method: parsed.method,
      })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Local Media Cache ---
  if (req.method === 'POST' && pathname === '/api/media/upload') {
    try {
      const rawNameHeader = req.headers['x-file-name']
      const rawName =
        url.searchParams.get('name') ??
        (Array.isArray(rawNameHeader) ? rawNameHeader[0] : (rawNameHeader ?? ''))
      let fileName = 'file'
      try {
        fileName = basename(decodeURIComponent(rawName || 'file')) || 'file'
      } catch {
        fileName = basename(rawName || 'file') || 'file'
      }
      const fullContentType = String(req.headers['content-type'] ?? 'application/octet-stream')
      let rawMime = fullContentType.split(';')[0].trim().toLowerCase()

      const MAX_UPLOAD_BYTES = 512 * 1024 * 1024
      let buffer: Buffer = await readRawBody(req, MAX_UPLOAD_BYTES)
      if (buffer.byteLength === 0) {
        sendJson(res, 400, { error: '上传文件为空' })
        return true
      }

      // 兼容 multipart/form-data 上传：解包提取真实文件二进制与文件名/MIME，避免把边界头存成坏图
      if (rawMime === 'multipart/form-data') {
        const bMatch = fullContentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i)
        const boundary = (bMatch?.[1] || bMatch?.[2] || '').trim()
        if (boundary) {
          const delim = Buffer.from(`--${boundary}`)
          const sep = Buffer.from('\r\n\r\n')
          let pos = buffer.indexOf(delim)
          while (pos >= 0) {
            const partStart = pos + delim.length
            if (buffer.subarray(partStart, partStart + 2).toString('utf8') === '--') break
            const nextPos = buffer.indexOf(delim, partStart)
            if (nextPos < 0) break
            const hdrEnd = buffer.indexOf(sep, partStart)
            if (hdrEnd > partStart && hdrEnd < nextPos) {
              const hdrText = buffer.subarray(partStart, hdrEnd).toString('utf8')
              const bodyStart = hdrEnd + 4
              let bodyEnd = nextPos
              if (bodyEnd >= 2 && buffer[bodyEnd - 2] === 13 && buffer[bodyEnd - 1] === 10) {
                bodyEnd -= 2
              }
              const fnMatch = hdrText.match(/filename="([^"]+)"/i)
              const ctMatch = hdrText.match(/content-type:\s*([^\r\n;]+)/i)
              if (fnMatch?.[1] || ctMatch?.[1]) {
                if (fnMatch?.[1] && fileName === 'file') {
                  fileName = basename(fnMatch[1]) || fileName
                }
                rawMime = (ctMatch?.[1] ?? 'application/octet-stream').trim().toLowerCase()
                buffer = buffer.subarray(bodyStart, bodyEnd)
                break
              }
            }
            pos = nextPos
          }
        }
      }

      const ext = extname(fileName).toLowerCase()
      // 按文件魔数兜底识别真实图片 MIME
      if (!rawMime || rawMime === 'application/octet-stream' || rawMime === 'multipart/form-data') {
        if (buffer.length >= 4 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
          rawMime = 'image/png'
        } else if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
          rawMime = 'image/jpeg'
        } else if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'GIF8') {
          rawMime = 'image/gif'
        } else if (
          buffer.length >= 12 &&
          buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
          buffer.subarray(8, 12).toString('ascii') === 'WEBP'
        ) {
          rawMime = 'image/webp'
        } else if (/^\s*(?:<\?xml[\s\S]*?)?<svg[\s>]/i.test(buffer.subarray(0, 256).toString('utf8'))) {
          rawMime = 'image/svg+xml'
        }
      }

      const inferKind = (): 'image' | 'video' | 'audio' | 'html' => {
        if (rawMime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(ext)) return 'image'
        if (rawMime.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v|avi|flv)$/.test(ext)) return 'video'
        if (rawMime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(ext)) return 'audio'
        if (rawMime === 'text/html' || /\.(html|htm)$/.test(ext)) return 'html'
        return 'image'
      }
      const kind = inferKind()

      const effectiveMime =
        rawMime && rawMime !== 'application/octet-stream' && rawMime !== 'multipart/form-data'
          ? rawMime
          : kind === 'video'
            ? 'video/mp4'
            : kind === 'audio'
              ? 'audio/mpeg'
              : kind === 'html'
                ? 'text/html'
                : 'image/png'

      const mediaUrl = await cacheMediaBuffer({
        kind,
        buffer,
        mime: effectiveMime,
        prompt: fileName,
        model: 'local-upload',
        nodeTitle: fileName,
      })
      sendJson(res, 200, { ok: true, kind, filename: fileName, mime: effectiveMime, size: buffer.byteLength, url: mediaUrl })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/media/meta') {
    const body = (await readJsonBody(req)) as { ids?: unknown } | undefined
    const rawIds = Array.isArray(body?.ids) ? body.ids : []
    const ids = Array.from(
      new Set(
        rawIds
          .map((x) => (typeof x === 'string' ? x.trim() : ''))
          .filter(Boolean)
          .slice(0, 500),
      ),
    )
    const items: Record<string, { id: string; kind: string; mime: string; name?: string }> = {}
    for (const id of ids) {
      const meta = lookupMediaMeta(db, id)
      if (meta) items[id] = meta
    }
    sendJson(res, 200, { items })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/media/generated') {
    const body = await readJsonBody(req) as {
      kind: 'image' | 'audio'; source: string; prompt: string; model: string
      nodeTitle: string; nodeId: string; workflowName?: string
    }
    if (!body?.source || !['image', 'audio'].includes(body.kind)) {
      sendJson(res, 400, { error: '缺少媒体内容' })
      return true
    }
    if (body.kind === 'audio' && body.source.startsWith('data:audio/mpeg;base64,')) {
      const audio = await trimTtsSilence(Buffer.from(body.source.split(',')[1], 'base64'))
      body.source = 'data:audio/mpeg;base64,' + audio.toString('base64')
    }
    const cached = await runWithNodeDirScope({
      workflowName: body.workflowName, componentName: body.nodeTitle, componentId: body.nodeId,
    }, () => cacheGeneratedMedia(body))
    sendJson(res, 200, { url: cached })
    return true
  }

  if (req.method === 'GET' && pathname === '/api/media') {
    syncResourcesHtmlCache(db)
    if (url.searchParams.get('syncOnly') === '1') {
      sendJson(res, 200, { ok: true })
      return true
    }
    const items = db.listMedia(300).map((item) => ({
      ...item,
      url: mediaUrlFor(item.id),
    }))
    sendJson(res, 200, { items })
    return true
  }

  const mediaRevealMatch = pathname.match(/^\/api\/media\/([^/]+)\/reveal$/)
  if (mediaRevealMatch && req.method === 'POST') {
    const mediaId = decodeURIComponent(mediaRevealMatch[1])
    const filePath = resolveCachedMediaLocalPath(mediaUrlFor(mediaId))
    if (!filePath) {
      sendJson(res, 404, { error: `找不到缓存文件 ${mediaId}` })
      return true
    }
    const targetDir = existsSync(filePath) ? dirname(filePath) : resolveMediaDir()
    try {
      const openedPath = revealInFileManager(filePath, targetDir)
      sendJson(res, 200, { ok: true, path: openedPath })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  const mediaMatch = pathname.match(/^\/api\/media\/([^/]+)$/)
  if (mediaMatch) {
    const mediaId = decodeURIComponent(mediaMatch[1])
    if (req.method === 'GET' || req.method === 'HEAD') {
      const hit = resolveCachedMediaStreamTarget(db, mediaId)
      if (!hit) {
        sendJson(res, 404, { error: `找不到缓存文件 ${mediaId}` })
        return true
      }
      setCors(res)
      const total = hit.size
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'Content-Type': hit.mime,
          'Content-Length': String(total),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-cache',
        })
        res.end()
        return true
      }
      const range = req.headers.range
      if (range) {
        const match = range.match(/bytes=(\d*)-(\d*)/)
        const start = match?.[1] ? Number(match[1]) : 0
        const end = match?.[2] ? Math.min(Number(match[2]), total - 1) : total - 1
        if (start >= total || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` })
          res.end()
          return true
        }
        res.writeHead(206, {
          'Content-Type': hit.mime,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
          'Cache-Control': 'no-cache',
        })
        const stream = createReadStream(hit.filePath, { start, end })
        res.on('close', () => stream.destroy())
        stream.on('error', () => {
          if (!res.writableEnded) res.end()
        })
        stream.pipe(res)
        return true
      }
      res.writeHead(200, {
        'Content-Type': hit.mime,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
      })
      const stream = createReadStream(hit.filePath)
      res.on('close', () => stream.destroy())
      stream.on('error', () => {
        if (!res.writableEnded) res.end()
      })
      stream.pipe(res)
      return true
    }
    if (req.method === 'DELETE') {
      const ok = await deleteCachedMedia(db, mediaId)
      sendJson(res, ok ? 200 : 404, { ok })
      return true
    }
  }

  // --- Local File Preview ---
  if (req.method === 'GET' && pathname === '/api/local-file/text') {
    const rawPath = url.searchParams.get('path') ?? ''
    const fullPath = resolveLocalFilePath(rawPath)
    if (!fullPath) {
      sendJson(res, 404, { error: `找不到本地文件：${rawPath}` })
      return true
    }
    const info = await stat(fullPath).catch(() => null)
    if (!info || !info.isFile()) {
      sendJson(res, 400, { error: '目标不是普通文件' })
      return true
    }
    const MAX_BYTES = 512 * 1024
    const buf = await readFile(fullPath)
    const truncated = buf.byteLength > MAX_BYTES
    const content = (truncated ? buf.subarray(0, MAX_BYTES) : buf).toString('utf-8')
    sendJson(res, 200, {
      ok: true,
      name: basename(fullPath),
      path: fullPath,
      size: info.size,
      ext: extname(fullPath).toLowerCase(),
      content,
      truncated,
    })
    return true
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/local-file') {
    const rawPath = url.searchParams.get('path') ?? ''
    const fullPath = resolveLocalFilePath(rawPath)
    if (!fullPath) {
      sendJson(res, 404, { error: `找不到本地文件：${rawPath}` })
      return true
    }
    const info = await stat(fullPath).catch(() => null)
    if (!info || !info.isFile()) {
      sendJson(res, 400, { error: '目标不是普通文件' })
      return true
    }
    const mime = guessMimeType(fullPath)
    const range = req.headers.range
    setCors(res)
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(info.size),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
      })
      res.end()
      return true
    }
    if (range) {
      const match = range.match(/bytes=(\d*)-(\d*)/)
      const start = match?.[1] ? Number(match[1]) : 0
      const end = match?.[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1
      if (start >= info.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${info.size}` })
        res.end()
        return true
      }
      res.writeHead(206, {
        'Content-Type': mime,
        'Content-Range': `bytes ${start}-${end}/${info.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'Cache-Control': 'no-cache',
      })
      const stream = createReadStream(fullPath, { start, end })
      res.on('close', () => stream.destroy())
      stream.on('error', () => {
        if (!res.writableEnded) res.end()
      })
      stream.pipe(res)
      return true
    }
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': String(info.size),
      'Accept-Ranges': 'bytes',
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(basename(fullPath))}`,
      'Cache-Control': 'no-cache',
    })
    const stream = createReadStream(fullPath)
    res.on('close', () => stream.destroy())
    stream.on('error', () => {
      if (!res.writableEnded) res.end()
    })
    stream.pipe(res)
    return true
  }

  // --- Video Editor FFmpeg Render ---
  if (req.method === 'POST' && pathname === '/api/video-editor/render') {
    const body = (await readJsonBody(req)) as
      | { project?: Parameters<typeof renderVideoEditorProject>[0]['project']; nodeTitle?: string }
      | undefined
    if (!body?.project) {
      sendJson(res, 400, { error: '缺少剪辑工程数据 project' })
      return true
    }
    try {
      const result = await renderVideoEditorProject({
        project: body.project,
        nodeTitle: body.nodeTitle,
      })
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  return false
}
