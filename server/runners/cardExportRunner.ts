import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import type { CardListItem } from '../../src/types/cardList'
import { renderMotionCanvasHtmlToMp4, resolveHeadlessBrowserExe } from './headlessVideoRenderer'
import { bundleMotionCanvasHtml } from './motionCanvasRunner'
import { resolveFfmpeg } from './videoDownloadRunner'
import {
  registerExistingMediaFile,
  resolveCachedMediaLocalPath,
  resolveMediaDir,
  sanitizePathSegment,
} from '../storage/mediaCache'

class CardExportCdpClient {
  private ws: WebSocket
  private nextId = 1
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

  constructor(ws: WebSocket) {
    this.ws = ws
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          id?: number
          result?: unknown
          error?: { message?: string }
        }
        if (typeof msg.id === 'number') {
          const item = this.pending.get(msg.id)
          if (item) {
            this.pending.delete(msg.id)
            if (msg.error) item.reject(new Error(msg.error.message || 'CDP error'))
            else item.resolve(msg.result)
          }
        }
      } catch {
        /* ignore */
      }
    })
  }

  static async connect(wsUrl: string): Promise<CardExportCdpClient> {
    const ws = new WebSocket(wsUrl)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连接浏览器调试端口超时')), 12000)
      ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolve()
      })
      ws.addEventListener('error', () => {
        clearTimeout(timer)
        reject(new Error('无法连接浏览器调试端口'))
      })
    })
    return new CardExportCdpClient(ws)
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async evalAsync<T = unknown>(expression: string): Promise<T> {
    const res = await this.send<{
      result?: { value?: T }
      exceptionDetails?: { text?: string; exception?: { description?: string } }
    }>('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      const detail = res.exceptionDetails.exception?.description || res.exceptionDetails.text || '页面脚本执行失败'
      throw new Error(detail)
    }
    return res.result?.value as T
  }

  close() {
    try {
      this.ws.close()
    } catch {
      /* ignore */
    }
  }
}

interface HeadlessSession {
  child: ChildProcess
  cdp: CardExportCdpClient
  close: () => void
}

async function launchHeadlessChrome(url: string, width: number, height: number): Promise<HeadlessSession> {
  const chromePath = resolveHeadlessBrowserExe()
  if (!chromePath) {
    throw new Error('未检测到 Chrome / Edge 无头浏览器，无法渲染导出卡片')
  }
  const port = 29222 + Math.floor(Math.random() * 10000)
  const child = spawn(
    chromePath,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--window-size=${width},${height}`,
      '--hide-scrollbars',
      '--mute-audio',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--enable-webgl',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-first-run',
      '--no-default-browser-check',
      url,
    ],
    { stdio: 'ignore' },
  )

  let wsUrl = ''
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/json/list`)
      if (resp.ok) {
        const targets = (await resp.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl
          break
        }
      }
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 150))
  }

  if (!wsUrl) {
    try {
      child.kill()
    } catch {
      /* ignore */
    }
    throw new Error('无头浏览器启动超时，请确认本机已安装 Chrome 或 Edge')
  }

  const cdp = await CardExportCdpClient.connect(wsUrl)
  await cdp.send('Page.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  })

  return {
    child,
    cdp,
    close: () => {
      cdp.close()
      try {
        child.kill()
      } catch {
        /* ignore */
      }
    },
  }
}

async function waitUntilTruthy(
  cdp: CardExportCdpClient,
  expression: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('已取消导出')
    try {
      const ok = await cdp.evalAsync<boolean>(expression)
      if (ok) return
    } catch {
      /* wait during navigation */
    }
    await new Promise((r) => setTimeout(r, 80))
  }
  throw new Error('等待卡片渲染环境初始化超时')
}

function writeBufferToStdin(stream: NodeJS.WritableStream, buf: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (stream.write(buf)) {
      resolve()
    } else {
      stream.once('drain', resolve)
      stream.once('error', reject)
    }
  })
}

function stripDataUrlPrefix(dataUrl: string): Buffer {
  const idx = dataUrl.indexOf(',')
  if (idx < 0) throw new Error('无效的画布图像数据')
  return Buffer.from(dataUrl.slice(idx + 1), 'base64')
}

function cleanCardLabel(card: CardListItem): string {
  const plain = (card.title || card.id || 'card').replace(/<[^>]+>/g, '').trim()
  return sanitizePathSegment(plain || card.id, 'card')
}

export interface ExportedCardImageItem {
  cardId: string
  title: string
  kind: 'web' | '3d'
  ok: boolean
  imageUrl?: string
  localPath?: string
  filename?: string
  width?: number
  height?: number
  capturedAtSec?: number
  cached?: boolean
  sourceHash?: string
  error?: string
}

export interface ExportedCardVideoItem {
  cardId: string
  title: string
  kind: 'web' | '3d'
  ok: boolean
  videoUrl?: string
  localPath?: string
  filename?: string
  durationSec?: number
  frameCount?: number
  width?: number
  height?: number
  cached?: boolean
  sourceHash?: string
  error?: string
}

interface CardExportCacheEntry {
  url: string
  localPath: string
  filename: string
  width: number
  height: number
  capturedAtSec?: number
  durationSec?: number
  frameCount?: number
  sourceHash: string
  updatedAt: number
}

const CACHE_INDEX_FILENAME = '.card-export-cache.json'
const MAX_CACHE_ENTRIES = 600

function computeCardSourceHash(kind: 'web' | '3d', code: string): string {
  return createHash('sha1').update(`${kind}\n${code}`).digest('hex').slice(0, 16)
}

function readExportCacheIndex(exportDir: string): Record<string, CardExportCacheEntry> {
  const indexPath = join(exportDir, CACHE_INDEX_FILENAME)
  try {
    if (!existsSync(indexPath)) return {}
    const raw = readFileSync(indexPath, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, CardExportCacheEntry>
    }
  } catch {
    /* ignore corrupt cache index */
  }
  return {}
}

function writeExportCacheIndex(exportDir: string, index: Record<string, CardExportCacheEntry>) {
  const indexPath = join(exportDir, CACHE_INDEX_FILENAME)
  try {
    const entries = Object.entries(index)
    if (entries.length > MAX_CACHE_ENTRIES) {
      entries.sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0))
      index = Object.fromEntries(entries.slice(0, MAX_CACHE_ENTRIES))
    }
    writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8')
  } catch {
    /* ignore write error */
  }
}

function resolveCachedEntryUrl(
  entry: CardExportCacheEntry | undefined,
  mediaRoot: string,
  meta: { prompt: string; model: string; nodeTitle: string },
): { url: string; localPath: string; filename: string } | null {
  if (!entry?.localPath || !existsSync(entry.localPath)) return null
  const existingResolved = entry.url ? resolveCachedMediaLocalPath(entry.url) : null
  if (existingResolved && existsSync(existingResolved)) {
    return {
      url: entry.url,
      localPath: entry.localPath,
      filename: entry.filename || basename(entry.localPath),
    }
  }
  try {
    const relPath = relative(mediaRoot, entry.localPath)
    const reRegisteredUrl = registerExistingMediaFile({
      fullPath: entry.localPath,
      relativePath: relPath,
      prompt: meta.prompt,
      model: meta.model,
      nodeTitle: meta.nodeTitle,
    })
    return {
      url: reRegisteredUrl,
      localPath: entry.localPath,
      filename: entry.filename || basename(entry.localPath),
    }
  } catch {
    return null
  }
}

/**
 * 批量导出多张卡片（支持 Motion Canvas 网页卡与 Three.js 3D 卡）的静态预览图（PNG）。
 * 所有导出的图片统一保存到当前配置的素材目录（card-exports/）并注册到媒体缓存。
 * 默认按卡片源码内容计算 hash 做增量缓存，未改动源码的卡片直接复用上次结果。
 */
export async function exportCardsAsImages(opts: {
  cards: CardListItem[]
  serverOrigin: string
  nodeTitle?: string
  width?: number
  height?: number
  captureAtSec?: number
  force?: boolean
  signal?: AbortSignal
  onProgress?: (message: string) => void
}): Promise<ExportedCardImageItem[]> {
  const width = Math.max(320, Math.min(1920, Math.round(opts.width ?? 1280)))
  const height = Math.max(180, Math.min(1080, Math.round(opts.height ?? 720)))
  const mediaRoot = resolveMediaDir()
  const exportDir = join(mediaRoot, 'card-exports')
  mkdirSync(exportDir, { recursive: true })

  const cacheIndex = readExportCacheIndex(exportDir)
  let cacheDirty = false
  const force = opts.force === true

  const results: ExportedCardImageItem[] = []
  let session: HeadlessSession | null = null
  let loadedThreeHost = false

  const ensureSession = async () => {
    if (!session) {
      session = await launchHeadlessChrome('about:blank', width, height)
    }
    return session
  }

  try {
    for (let i = 0; i < opts.cards.length; i++) {
      if (opts.signal?.aborted) {
        throw new Error('已取消导出')
      }
      const card = opts.cards[i]!
      const label = cleanCardLabel(card)

      try {
        if (card.kind === 'web') {
          const code = card.motionCanvasCode?.trim() || ''
          if (!code) {
            results.push({
              cardId: card.id,
              title: card.title,
              kind: 'web',
              ok: false,
              error: '该网页卡暂无 Motion Canvas 代码',
            })
            continue
          }

          const durationSec = typeof card.durationSec === 'number' && card.durationSec > 0 ? card.durationSec : 4
          const sourceHash = computeCardSourceHash('web', code)
          const cacheKey = `img:web:${sourceHash}:${width}x${height}:${typeof opts.captureAtSec === 'number' ? opts.captureAtSec : 'auto'}`
          if (!force) {
            const hit = resolveCachedEntryUrl(cacheIndex[cacheKey], mediaRoot, {
              prompt: `卡片预览图：${card.title || card.id}`,
              model: 'card-export-image',
              nodeTitle: opts.nodeTitle || '卡片列表',
            })
            if (hit) {
              if (cacheIndex[cacheKey] && cacheIndex[cacheKey]!.url !== hit.url) {
                cacheIndex[cacheKey]!.url = hit.url
                cacheDirty = true
              }
              opts.onProgress?.(`命中缓存 (${i + 1}/${opts.cards.length})：${label}`)
              results.push({
                cardId: card.id,
                title: card.title,
                kind: 'web',
                ok: true,
                imageUrl: hit.url,
                localPath: hit.localPath,
                filename: hit.filename,
                width: cacheIndex[cacheKey]?.width ?? width,
                height: cacheIndex[cacheKey]?.height ?? height,
                capturedAtSec: cacheIndex[cacheKey]?.capturedAtSec,
                cached: true,
                sourceHash,
              })
              continue
            }
          }

          opts.onProgress?.(`正在导出卡片图片 (${i + 1}/${opts.cards.length})：${label}`)
          const bundled = await bundleMotionCanvasHtml({
            title: label,
            width,
            height,
            fps: 30,
            cardMode: true,
            scenes: [
              {
                id: card.id,
                name: label,
                shotType: 'canvas',
                code,
                durationSec,
              },
            ],
          })

          const nonce = `cfimg_${Date.now()}_${i}`
          const baseUrl = /^https?:\/\//i.test(bundled.url)
            ? bundled.url
            : `${opts.serverOrigin}${bundled.url.startsWith('/') ? '' : '/'}${bundled.url}`
          const targetUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}export=1&__cf_nonce=${nonce}`
          const sess = await ensureSession()
          loadedThreeHost = false
          await sess.cdp.send('Page.navigate', { url: targetUrl })
          await waitUntilTruthy(
            sess.cdp,
            `location.href.includes(${JSON.stringify(nonce)}) && Boolean(window.__CF_HTML_VIDEO__)`,
            30000,
            opts.signal,
          )

          const captured = await sess.cdp.evalAsync<{
            dataUrl: string
            capturedAtSec: number
            width: number
            height: number
          }>(`(async () => {
            const api = window.__CF_HTML_VIDEO__;
            const total = Math.max(1, Number(api.totalFrames) || 1);
            const fps = Math.max(1, Number(api.fps) || 30);
            const explicitSec = ${typeof opts.captureAtSec === 'number' ? opts.captureAtSec : 'null'};
            const targetFrame = explicitSec !== null
              ? Math.min(total - 1, Math.max(0, Math.round(explicitSec * fps)))
              : Math.min(total - 1, Math.max(0, Math.floor((total - 1) * 0.65)));
            const canvas = await api.seekAndRender(targetFrame);
            return {
              dataUrl: canvas.toDataURL('image/png'),
              capturedAtSec: Number((targetFrame / fps).toFixed(2)),
              width: canvas.width || api.width || ${width},
              height: canvas.height || api.height || ${height},
            };
          })()`)

          const buf = stripDataUrlPrefix(captured.dataUrl)
          const fileName = `card-img-${label}-${sourceHash}.png`
          const fullPath = join(exportDir, fileName)
          writeFileSync(fullPath, buf)
          const relPath = relative(mediaRoot, fullPath)
          const imageUrl = registerExistingMediaFile({
            fullPath,
            relativePath: relPath,
            prompt: `卡片预览图：${card.title || card.id}`,
            model: 'card-export-image',
            nodeTitle: opts.nodeTitle || '卡片列表',
          })

          cacheIndex[cacheKey] = {
            url: imageUrl,
            localPath: fullPath,
            filename: fileName,
            width: captured.width,
            height: captured.height,
            capturedAtSec: captured.capturedAtSec,
            sourceHash,
            updatedAt: Date.now(),
          }
          cacheDirty = true

          results.push({
            cardId: card.id,
            title: card.title,
            kind: 'web',
            ok: true,
            imageUrl,
            localPath: fullPath,
            filename: fileName,
            width: captured.width,
            height: captured.height,
            capturedAtSec: captured.capturedAtSec,
            cached: false,
            sourceHash,
          })
        } else {
          const code = card.threeCode?.trim() || ''
          if (!code) {
            results.push({
              cardId: card.id,
              title: card.title,
              kind: '3d',
              ok: false,
              error: '该 3D 卡暂无 Three.js 代码',
            })
            continue
          }

          const captureSec = typeof opts.captureAtSec === 'number' ? opts.captureAtSec : 2.8
          const sourceHash = computeCardSourceHash('3d', code)
          const cacheKey = `img:3d:${sourceHash}:${width}x${height}:${captureSec}`
          if (!force) {
            const hit = resolveCachedEntryUrl(cacheIndex[cacheKey], mediaRoot, {
              prompt: `3D 卡片预览图：${card.title || card.id}`,
              model: 'card-export-image',
              nodeTitle: opts.nodeTitle || '卡片列表',
            })
            if (hit) {
              if (cacheIndex[cacheKey] && cacheIndex[cacheKey]!.url !== hit.url) {
                cacheIndex[cacheKey]!.url = hit.url
                cacheDirty = true
              }
              opts.onProgress?.(`命中缓存 (${i + 1}/${opts.cards.length})：${label}`)
              results.push({
                cardId: card.id,
                title: card.title,
                kind: '3d',
                ok: true,
                imageUrl: hit.url,
                localPath: hit.localPath,
                filename: hit.filename,
                width: cacheIndex[cacheKey]?.width ?? width,
                height: cacheIndex[cacheKey]?.height ?? height,
                capturedAtSec: cacheIndex[cacheKey]?.capturedAtSec ?? Number(captureSec.toFixed(2)),
                cached: true,
                sourceHash,
              })
              continue
            }
          }

          opts.onProgress?.(`正在导出卡片图片 (${i + 1}/${opts.cards.length})：${label}`)
          const hostUrl = `${opts.serverOrigin}/api/card-render/three-host`
          const sess = await ensureSession()
          if (!loadedThreeHost) {
            await sess.cdp.send('Page.navigate', { url: hostUrl })
            await waitUntilTruthy(
              sess.cdp,
              `location.pathname === '/api/card-render/three-host' && Boolean(window.__cardThreeReady)`,
              20000,
              opts.signal,
            )
            loadedThreeHost = true
          }

          const dataUrl = await sess.cdp.evalAsync<string>(`(() => {
            window.__cardThreeLoad(${JSON.stringify(code)}, ${width}, ${height});
            window.__cardThreeRenderAt(${captureSec}, 0);
            return window.__cardThreeCapturePng();
          })()`)

          const buf = stripDataUrlPrefix(dataUrl)
          const fileName = `card-img-${label}-${sourceHash}.png`
          const fullPath = join(exportDir, fileName)
          writeFileSync(fullPath, buf)
          const relPath = relative(mediaRoot, fullPath)
          const imageUrl = registerExistingMediaFile({
            fullPath,
            relativePath: relPath,
            prompt: `3D 卡片预览图：${card.title || card.id}`,
            model: 'card-export-image',
            nodeTitle: opts.nodeTitle || '卡片列表',
          })

          cacheIndex[cacheKey] = {
            url: imageUrl,
            localPath: fullPath,
            filename: fileName,
            width,
            height,
            capturedAtSec: Number(captureSec.toFixed(2)),
            sourceHash,
            updatedAt: Date.now(),
          }
          cacheDirty = true

          results.push({
            cardId: card.id,
            title: card.title,
            kind: '3d',
            ok: true,
            imageUrl,
            localPath: fullPath,
            filename: fileName,
            width,
            height,
            capturedAtSec: Number(captureSec.toFixed(2)),
            cached: false,
            sourceHash,
          })
        }
      } catch (err) {
        results.push({
          cardId: card.id,
          title: card.title,
          kind: card.kind,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
  } finally {
    session?.close()
    if (cacheDirty) writeExportCacheIndex(exportDir, cacheIndex)
  }

  return results
}

/**
 * 批量导出多张卡片（支持 Motion Canvas 网页卡与 Three.js 3D 卡）的预览视频（MP4）。
 * 所有导出的视频统一保存到当前配置的素材目录并注册到媒体缓存。
 * 默认按卡片源码内容计算 hash 做增量缓存，未改动源码的卡片直接复用上次结果。
 */
export async function exportCardsAsVideos(opts: {
  cards: CardListItem[]
  serverOrigin: string
  nodeTitle?: string
  width?: number
  height?: number
  fps?: number
  durationSec?: number
  force?: boolean
  signal?: AbortSignal
  onProgress?: (message: string) => void
}): Promise<ExportedCardVideoItem[]> {
  const width = Math.max(320, Math.min(1920, Math.round(opts.width ?? 1280)))
  const height = Math.max(180, Math.min(1080, Math.round(opts.height ?? 720)))
  const fps = Math.max(10, Math.min(60, Math.round(opts.fps ?? 30)))
  const mediaRoot = resolveMediaDir()
  const exportDir = join(mediaRoot, 'card-exports')
  mkdirSync(exportDir, { recursive: true })

  const cacheIndex = readExportCacheIndex(exportDir)
  let cacheDirty = false
  const force = opts.force === true

  const results: ExportedCardVideoItem[] = []
  let threeSession: HeadlessSession | null = null

  const ensureThreeSession = async () => {
    if (!threeSession) {
      const hostUrl = `${opts.serverOrigin}/api/card-render/three-host`
      threeSession = await launchHeadlessChrome(hostUrl, width, height)
      await waitUntilTruthy(threeSession.cdp, 'Boolean(window.__cardThreeReady)', 20000, opts.signal)
    }
    return threeSession
  }

  try {
    for (let i = 0; i < opts.cards.length; i++) {
      if (opts.signal?.aborted) {
        throw new Error('已取消导出')
      }
      const card = opts.cards[i]!
      const label = cleanCardLabel(card)

      try {
        if (card.kind === 'web') {
          const code = card.motionCanvasCode?.trim() || ''
          if (!code) {
            results.push({
              cardId: card.id,
              title: card.title,
              kind: 'web',
              ok: false,
              error: '该网页卡暂无 Motion Canvas 代码',
            })
            continue
          }

          const dur =
            typeof opts.durationSec === 'number' && opts.durationSec > 0
              ? opts.durationSec
              : typeof card.durationSec === 'number' && card.durationSec > 0
                ? card.durationSec
                : 4

          const sourceHash = computeCardSourceHash('web', code)
          const cacheKey = `vid:web:${sourceHash}:${width}x${height}:${fps}fps:${dur}s`
          if (!force) {
            const hit = resolveCachedEntryUrl(cacheIndex[cacheKey], mediaRoot, {
              prompt: `卡片预览视频：${card.title || card.id}`,
              model: 'card-export-video',
              nodeTitle: opts.nodeTitle || '卡片列表',
            })
            if (hit) {
              if (cacheIndex[cacheKey] && cacheIndex[cacheKey]!.url !== hit.url) {
                cacheIndex[cacheKey]!.url = hit.url
                cacheDirty = true
              }
              opts.onProgress?.(`命中缓存 (${i + 1}/${opts.cards.length})：${label}`)
              results.push({
                cardId: card.id,
                title: card.title,
                kind: 'web',
                ok: true,
                videoUrl: hit.url,
                localPath: hit.localPath,
                filename: hit.filename,
                durationSec: cacheIndex[cacheKey]?.durationSec ?? dur,
                frameCount: cacheIndex[cacheKey]?.frameCount,
                width: cacheIndex[cacheKey]?.width ?? width,
                height: cacheIndex[cacheKey]?.height ?? height,
                cached: true,
                sourceHash,
              })
              continue
            }
          }

          opts.onProgress?.(`正在导出卡片视频 (${i + 1}/${opts.cards.length})：${label}`)
          const bundled = await bundleMotionCanvasHtml({
            title: `${opts.nodeTitle || '卡片列表'}-${label}`,
            width,
            height,
            fps,
            cardMode: true,
            scenes: [
              {
                id: card.id,
                name: label,
                shotType: 'canvas',
                code,
                durationSec: dur,
              },
            ],
          })

          let lastPct = -1
          const rendered = await renderMotionCanvasHtmlToMp4({
            htmlUrl: bundled.url,
            title: `${opts.nodeTitle || '卡片列表'}-${label}`,
            serverOrigin: opts.serverOrigin,
            workerCount: 1,
            signal: opts.signal,
            onProgress: (st) => {
              if (st.progress !== lastPct && (st.progress === 100 || st.progress - lastPct >= 25)) {
                lastPct = st.progress
                opts.onProgress?.(`卡片视频 (${i + 1}/${opts.cards.length})「${label}」渲染 ${st.progress}%`)
              }
            },
          })

          const videoUrl = rendered.url || ''
          const localPath = videoUrl ? resolveCachedMediaLocalPath(videoUrl) : null
          if (videoUrl && localPath) {
            cacheIndex[cacheKey] = {
              url: videoUrl,
              localPath,
              filename: rendered.filename || basename(localPath),
              width,
              height,
              durationSec: rendered.durationSec ?? dur,
              frameCount: rendered.frameCount,
              sourceHash,
              updatedAt: Date.now(),
            }
            cacheDirty = true
          }

          results.push({
            cardId: card.id,
            title: card.title,
            kind: 'web',
            ok: true,
            videoUrl,
            ...(localPath ? { localPath } : {}),
            filename: rendered.filename,
            durationSec: rendered.durationSec ?? dur,
            frameCount: rendered.frameCount,
            width,
            height,
            cached: false,
            sourceHash,
          })
        } else {
          const code = card.threeCode?.trim() || ''
          if (!code) {
            results.push({
              cardId: card.id,
              title: card.title,
              kind: '3d',
              ok: false,
              error: '该 3D 卡暂无 Three.js 代码',
            })
            continue
          }

          const dur =
            typeof opts.durationSec === 'number' && opts.durationSec > 0
              ? opts.durationSec
              : typeof card.durationSec === 'number' && card.durationSec > 0
                ? card.durationSec
                : 4.5
          const sourceHash = computeCardSourceHash('3d', code)
          const cacheKey = `vid:3d:${sourceHash}:${width}x${height}:${fps}fps:${dur}s`
          if (!force) {
            const hit = resolveCachedEntryUrl(cacheIndex[cacheKey], mediaRoot, {
              prompt: `3D 卡片预览视频：${card.title || card.id}`,
              model: 'card-export-video',
              nodeTitle: opts.nodeTitle || '卡片列表',
            })
            if (hit) {
              if (cacheIndex[cacheKey] && cacheIndex[cacheKey]!.url !== hit.url) {
                cacheIndex[cacheKey]!.url = hit.url
                cacheDirty = true
              }
              opts.onProgress?.(`命中缓存 (${i + 1}/${opts.cards.length})：${label}`)
              results.push({
                cardId: card.id,
                title: card.title,
                kind: '3d',
                ok: true,
                videoUrl: hit.url,
                localPath: hit.localPath,
                filename: hit.filename,
                durationSec: cacheIndex[cacheKey]?.durationSec ?? dur,
                frameCount: cacheIndex[cacheKey]?.frameCount,
                width: cacheIndex[cacheKey]?.width ?? width,
                height: cacheIndex[cacheKey]?.height ?? height,
                cached: true,
                sourceHash,
              })
              continue
            }
          }

          opts.onProgress?.(`正在导出卡片视频 (${i + 1}/${opts.cards.length})：${label}`)
          const ff = await resolveFfmpeg()
          if (!ff) {
            throw new Error('未检测到 FFmpeg，无法合成 3D 卡片预览视频')
          }

          const totalFrames = Math.max(1, Math.round(dur * fps))
          const sess = await ensureThreeSession()
          await sess.cdp.evalAsync(`window.__cardThreeLoad(${JSON.stringify(code)}, ${width}, ${height})`)

          const fileName = `card-vid-${label}-${sourceHash}.mp4`
          const outputPath = join(exportDir, fileName)
          const ffArgs = [
            '-y',
            '-f',
            'image2pipe',
            '-vcodec',
            'mjpeg',
            '-framerate',
            String(fps),
            '-i',
            'pipe:0',
            '-c:v',
            'libx264',
            '-preset',
            'medium',
            '-crf',
            '18',
            '-pix_fmt',
            'yuv420p',
            '-r',
            String(fps),
            '-movflags',
            '+faststart',
            outputPath,
          ]

          const ffChild = spawn(ff.cmd, [...ff.prefixArgs, ...ffArgs], { stdio: ['pipe', 'ignore', 'pipe'] })
          let ffStderr = ''
          ffChild.stderr?.on('data', (chunk) => {
            ffStderr += String(chunk)
            if (ffStderr.length > 3000) ffStderr = ffStderr.slice(-3000)
          })

          const ffDone = new Promise<void>((resolve, reject) => {
            ffChild.on('error', (err) => reject(new Error(`FFmpeg 启动失败: ${err.message}`)))
            ffChild.on('close', (codeExit) => {
              if (opts.signal?.aborted) resolve()
              else if (codeExit === 0) resolve()
              else reject(new Error(`FFmpeg 编码失败 (exit=${codeExit}): ${ffStderr.slice(-300)}`))
            })
          })

          const dt = 1 / fps
          try {
            for (let f = 0; f < totalFrames; f++) {
              if (opts.signal?.aborted) {
                ffChild.stdin?.destroy()
                ffChild.kill()
                throw new Error('已取消导出')
              }
              const tSec = f * dt
              const dataUrl = await sess.cdp.evalAsync<string>(`(() => {
                window.__cardThreeRenderAt(${tSec}, ${dt});
                return window.__cardThreeCaptureJpeg(0.92);
              })()`)
              const frameBuf = stripDataUrlPrefix(dataUrl)
              if (ffChild.stdin && !ffChild.stdin.destroyed) {
                await writeBufferToStdin(ffChild.stdin, frameBuf)
              }
              if (f === totalFrames - 1 || (f > 0 && f % Math.max(1, Math.floor(totalFrames / 4)) === 0)) {
                const pct = Math.round(((f + 1) / totalFrames) * 100)
                opts.onProgress?.(`3D 卡片视频 (${i + 1}/${opts.cards.length})「${label}」渲染 ${pct}%`)
              }
            }
            ffChild.stdin?.end()
            await ffDone
          } catch (innerErr) {
            try {
              ffChild.stdin?.destroy()
              ffChild.kill()
            } catch {
              /* ignore */
            }
            throw innerErr
          }

          const relPath = relative(mediaRoot, outputPath)
          const videoUrl = registerExistingMediaFile({
            fullPath: outputPath,
            relativePath: relPath,
            prompt: `3D 卡片预览视频：${card.title || card.id}`,
            model: 'card-export-video',
            nodeTitle: opts.nodeTitle || '卡片列表',
          })

          const finalDurationSec = Number((totalFrames / fps).toFixed(2))
          cacheIndex[cacheKey] = {
            url: videoUrl,
            localPath: outputPath,
            filename: fileName,
            width,
            height,
            durationSec: finalDurationSec,
            frameCount: totalFrames,
            sourceHash,
            updatedAt: Date.now(),
          }
          cacheDirty = true

          results.push({
            cardId: card.id,
            title: card.title,
            kind: '3d',
            ok: true,
            videoUrl,
            localPath: outputPath,
            filename: fileName,
            durationSec: finalDurationSec,
            frameCount: totalFrames,
            width,
            height,
            cached: false,
            sourceHash,
          })
        }
      } catch (err) {
        results.push({
          cardId: card.id,
          title: card.title,
          kind: card.kind,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
  } finally {
    threeSession?.close()
    if (cacheDirty) writeExportCacheIndex(exportDir, cacheIndex)
  }

  return results
}
