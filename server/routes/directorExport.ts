import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { evaluateDirectorFrameAt, getTimelineTotalDurationMs } from '../../src/utils/directorTimeline'
import type { DirectorAspectRatio, DirectorTimelineData } from '../../src/types/directorTimeline'
import { resolveFfmpeg } from '../runners/videoDownloadRunner'
import {
  registerExistingMediaFile,
  resolveCachedMediaLocalPath,
  resolveMediaDir,
  sanitizePathSegment,
} from '../storage/mediaCache'
import { readJsonBody, sendJson, type RouteContext } from './router'

interface DirectorExportJob {
  jobId: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  stage: string
  currentFrame: number
  totalFrames: number
  percent: number
  fps: number
  url?: string
  filePath?: string
  error?: string
  cancelled: boolean
  chromeChild?: ChildProcess | null
  ffChild?: ChildProcess | null
  cdp?: SimpleCdpClient | null
}

const exportJobs = new Map<string, DirectorExportJob>()

function findChromeBinary(): string | null {
  const candidates: string[] = []
  if (process.platform === 'win32') {
    const pf = process.env['ProgramFiles'] || 'C:\\Program Files'
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const local = process.env['LOCALAPPDATA'] || ''
    candidates.push(
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local ? join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    )
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    )
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser')
  }
  return candidates.find((p) => p && existsSync(p)) ?? null
}

function resolveDimensions(ar: DirectorAspectRatio): { width: number; height: number } {
  switch (ar) {
    case '4:3':
      return { width: 1440, height: 1080 }
    case '3:4':
      return { width: 1080, height: 1440 }
    case '9:16':
      return { width: 1080, height: 1920 }
    case '16:9':
    default:
      return { width: 1920, height: 1080 }
  }
}

class SimpleCdpClient {
  private ws: WebSocket
  private nextId = 1
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

  constructor(ws: WebSocket) {
    this.ws = ws
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message?: string } }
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

  static async connect(wsUrl: string): Promise<SimpleCdpClient> {
    const ws = new WebSocket(wsUrl)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连接浏览器调试端口超时')), 10000)
      ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolve()
      })
      ws.addEventListener('error', () => {
        clearTimeout(timer)
        reject(new Error('无法连接浏览器调试端口'))
      })
    })
    return new SimpleCdpClient(ws)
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

  async evalAsync(expression: string): Promise<unknown> {
    const res = await this.send<{ result?: { value?: unknown }; exceptionDetails?: { text?: string } }>(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
      },
    )
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || '页面脚本执行失败')
    }
    return res.result?.value
  }

  close() {
    try {
      this.ws.close()
    } catch {
      /* ignore */
    }
  }
}

async function launchChromeForCdp(chromePath: string, url: string, width: number, height: number) {
  const port = 19222 + Math.floor(Math.random() * 10000)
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
      /* wait */
    }
    await new Promise((r) => setTimeout(r, 200))
  }

  if (!wsUrl) {
    child.kill()
    throw new Error('无头浏览器启动超时，请确认本机已安装 Chrome 或 Edge')
  }

  const cdp = await SimpleCdpClient.connect(wsUrl)
  return { child, cdp }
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

function cleanupJobProcesses(job: DirectorExportJob) {
  try {
    job.cdp?.close()
  } catch {
    /* ignore */
  }
  job.cdp = null
  try {
    job.chromeChild?.kill()
  } catch {
    /* ignore */
  }
  job.chromeChild = null
  try {
    job.ffChild?.stdin?.destroy()
    job.ffChild?.kill()
  } catch {
    /* ignore */
  }
  job.ffChild = null
}

async function runExportJob(
  job: DirectorExportJob,
  opts: {
    host: string
    port: number
    title: string
    schemaRaw: string
    timeline: DirectorTimelineData
    cardPanMap: Record<string, { panX: number; panY: number }>
    chromePath: string
    ff: { cmd: string; prefixArgs: string[] }
  },
) {
  const { timeline, host, port } = opts
  const { fps, totalFrames } = job
  const { width, height } = resolveDimensions(timeline.aspectRatio || '16:9')

  try {
    const mediaRoot = resolveMediaDir()
    const exportDir = join(mediaRoot, 'director-exports')
    mkdirSync(exportDir, { recursive: true })
    const safeTitle = sanitizePathSegment(opts.title, '3d-director')
    const fileName = `${safeTitle}-${Date.now()}.mp4`
    const outputPath = join(exportDir, fileName)

    job.stage = '启动无头渲染引擎...'
    const pageUrl = `http://${host}:${port}/api/plugins/3d-vs-workbench/ui/ui/index.html?export=1`
    const launched = await launchChromeForCdp(opts.chromePath, pageUrl, width, height)
    job.chromeChild = launched.child
    job.cdp = launched.cdp
    if (job.cancelled) return

    await job.cdp.send('Page.enable')
    await job.cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    })

    job.stage = '加载 3D 舞台场景...'
    const readyDeadline = Date.now() + 20000
    while (Date.now() < readyDeadline) {
      if (job.cancelled) return
      const ready = await job.cdp.evalAsync('Boolean(window.__directorReady)')
      if (ready) break
      await new Promise((r) => setTimeout(r, 150))
    }

    if (opts.schemaRaw && opts.schemaRaw.trim()) {
      await job.cdp.evalAsync(`window.__directorLoadSchema(${opts.schemaRaw})`)
      await new Promise((r) => setTimeout(r, 350))
    }
    if (job.cancelled) return

    // 准备 FFmpeg 音视频合流参数（跳过已静音轨道）
    const mutedTrackIds = new Set((timeline.tracks || []).filter((t) => t.muted).map((t) => t.id))
    const audioInputs: Array<{ path: string; startMs: number; volume: number }> = []
    for (const clip of timeline.audioClips || []) {
      if (!clip.url?.trim()) continue
      if (clip.trackId && mutedTrackIds.has(clip.trackId)) continue
      const localPath = resolveCachedMediaLocalPath(clip.url) || (existsSync(clip.url) ? clip.url : null)
      if (localPath && existsSync(localPath)) {
        audioInputs.push({
          path: localPath,
          startMs: Math.max(0, Math.round(clip.startMs || 0)),
          volume: Math.max(0, Math.min(2, clip.volume ?? 1)),
        })
      }
    }

    const ffArgs: string[] = [
      '-y',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      '-framerate',
      String(fps),
      '-i',
      'pipe:0',
    ]
    for (const aud of audioInputs) {
      ffArgs.push('-i', aud.path)
    }
    if (audioInputs.length > 0) {
      const filterParts: string[] = []
      const mixLabels: string[] = []
      audioInputs.forEach((aud, i) => {
        const idx = i + 1
        const label = `a${idx}`
        filterParts.push(`[${idx}:a]adelay=${aud.startMs}|${aud.startMs},volume=${aud.volume.toFixed(2)}[${label}]`)
        mixLabels.push(`[${label}]`)
      })
      filterParts.push(`${mixLabels.join('')}amix=inputs=${audioInputs.length}:duration=longest:dropout_transition=2[aout]`)
      ffArgs.push('-filter_complex', filterParts.join(';'), '-map', '0:v:0', '-map', '[aout]')
    }
    ffArgs.push(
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
      '-shortest',
      outputPath,
    )

    const ffChild = spawn(opts.ff.cmd, [...opts.ff.prefixArgs, ...ffArgs], { stdio: ['pipe', 'ignore', 'pipe'] })
    job.ffChild = ffChild
    let ffStderr = ''
    ffChild.stderr?.on('data', (chunk) => {
      ffStderr += String(chunk)
      if (ffStderr.length > 4000) ffStderr = ffStderr.slice(-4000)
    })

    const ffDone = new Promise<void>((resolve, reject) => {
      ffChild.on('error', (err) => reject(new Error(`FFmpeg 启动失败: ${err.message}`)))
      ffChild.on('close', (code) => {
        if (job.cancelled) resolve()
        else if (code === 0) resolve()
        else reject(new Error(`FFmpeg 编码失败 (exit=${code}): ${ffStderr.slice(-400)}`))
      })
    })

    job.stage = '逐帧渲染中...'
    for (let f = 0; f < totalFrames; f++) {
      if (job.cancelled) return
      const timeMs = (f / fps) * 1000
      const frameState = evaluateDirectorFrameAt(timeline, timeMs, opts.cardPanMap, true)
      await job.cdp.evalAsync(`window.__directorApply(${JSON.stringify(frameState)})`)
      const shot = await job.cdp.send<{ data?: string }>('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 92,
      })
      if (job.cancelled) return
      if (shot.data && ffChild.stdin && !ffChild.stdin.destroyed) {
        await writeBufferToStdin(ffChild.stdin, Buffer.from(shot.data, 'base64'))
      }
      job.currentFrame = f + 1
      job.percent = Math.min(96, Math.round(((f + 1) / totalFrames) * 96))
    }

    job.stage = '正在封装 MP4 与混音...'
    ffChild.stdin?.end()
    await ffDone
    if (job.cancelled) return

    const relPath = relative(mediaRoot, outputPath)
    const mediaUrl = registerExistingMediaFile({
      fullPath: outputPath,
      relativePath: relPath,
      prompt: `3D 镜头编排导出 (${timeline.aspectRatio} ${fps}fps)`,
      model: 'director-timeline',
      nodeTitle: opts.title || '3D 镜头编排',
    })

    job.status = 'done'
    job.stage = '导出完成'
    job.percent = 100
    job.url = mediaUrl
    job.filePath = outputPath
  } catch (err) {
    if (!job.cancelled) {
      job.status = 'error'
      job.error = err instanceof Error ? err.message : String(err)
      job.stage = '导出失败'
    }
  } finally {
    cleanupJobProcesses(job)
  }
}

export async function handleDirectorExportRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, host, port } = ctx
  if (!pathname.startsWith('/api/director/export-video')) return false

  if (req.method === 'GET' && pathname === '/api/director/export-video/status') {
    const jobId = url.searchParams.get('jobId') || ''
    const job = exportJobs.get(jobId)
    if (!job) {
      sendJson(res, 404, { error: '未找到导出任务' })
      return true
    }
    sendJson(res, 200, {
      jobId: job.jobId,
      status: job.status,
      stage: job.stage,
      currentFrame: job.currentFrame,
      totalFrames: job.totalFrames,
      percent: job.percent,
      fps: job.fps,
      url: job.url,
      filePath: job.filePath,
      error: job.error,
    })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/director/export-video/cancel') {
    const body = (await readJsonBody(req).catch(() => ({}))) as { jobId?: string }
    const job = exportJobs.get(String(body?.jobId || ''))
    if (job && job.status === 'running') {
      job.cancelled = true
      job.status = 'cancelled'
      job.stage = '已取消导出'
      cleanupJobProcesses(job)
    }
    sendJson(res, 200, { cancelled: true })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/director/export-video') {
    try {
      const body = (await readJsonBody(req)) as {
        title?: string
        schemaRaw?: string
        timeline?: DirectorTimelineData
        cardPanMap?: Record<string, { panX: number; panY: number }>
      }
      const timeline = body?.timeline
      if (!timeline || !Array.isArray(timeline.cameraClips) || timeline.cameraClips.length === 0) {
        sendJson(res, 400, { error: '请先添加至少一个镜头再导出视频' })
        return true
      }
      const chromePath = findChromeBinary()
      if (!chromePath) {
        sendJson(res, 500, { error: '未找到本机 Chrome 或 Edge 浏览器，无法逐帧导出' })
        return true
      }
      const ff = await resolveFfmpeg()
      if (!ff) {
        sendJson(res, 500, { error: '未找到 FFmpeg，请先在系统环境配置 FFmpeg' })
        return true
      }

      const fps = Math.max(15, Math.min(60, Math.round(timeline.fps || 30)))
      const totalMs = getTimelineTotalDurationMs(timeline)
      const totalFrames = Math.max(1, Math.ceil((totalMs / 1000) * fps))
      const jobId = `dir-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

      const job: DirectorExportJob = {
        jobId,
        status: 'running',
        stage: '准备导出...',
        currentFrame: 0,
        totalFrames,
        percent: 0,
        fps,
        cancelled: false,
      }
      exportJobs.set(jobId, job)

      void runExportJob(job, {
        host,
        port,
        title: body.title || '3d-director',
        schemaRaw: body.schemaRaw || '',
        timeline,
        cardPanMap: body.cardPanMap || {},
        chromePath,
        ff,
      })

      sendJson(res, 200, {
        jobId,
        status: job.status,
        totalFrames,
        fps,
      })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  return false
}
