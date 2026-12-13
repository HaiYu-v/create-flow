import { generateSynthSfx } from '../runners/audioSynthRunner'
import {
  abortHeadlessRender,
  buildHeadlessWorkerHtml,
  completeHeadlessWorkerSegment,
  getHeadlessRenderStatus,
  reportHeadlessWorkerError,
  reportHeadlessWorkerProgress,
  startHeadlessParallelRender,
  type MotionCanvasAudioTrack,
} from '../runners/headlessVideoRenderer'
import {
  abortMotionCanvasVideoSession,
  appendMotionCanvasVideoFrames,
  appendMotionCanvasVideoFramesBinary,
  bundleMotionCanvasHtml,
  compileMotionCanvasScene,
  finishMotionCanvasVideoSession,
  muxH264AnnexBToMp4,
  startMotionCanvasVideoSession,
  type MotionCanvasSceneInput,
} from '../runners/motionCanvasRunner'
import { readJsonBody, readRawBody, sendJson, setCors, type RouteContext } from './router'

export async function handleMotionCanvasRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, host, port } = ctx
  if (!pathname.startsWith('/api/motion-canvas/')) return false

  if (req.method === 'POST' && pathname === '/api/motion-canvas/compile') {
    try {
      const body = (await readJsonBody(req)) as { code?: string }
      const resData = await compileMotionCanvasScene(String(body?.code ?? ''))
      sendJson(res, 200, resData)
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/motion-canvas/bundle-html') {
    try {
      const body = (await readJsonBody(req)) as {
        title?: string
        width?: number
        height?: number
        fps?: number
        subtitleLeadMs?: number
        subtitleGapMs?: number
        background?: string
        bgmUrl?: string
        masterVolume?: number
        bgmVolume?: number
        sfxVolume?: number
        cardMode?: boolean
        scenes?: MotionCanvasSceneInput[]
      }
      const resData = await bundleMotionCanvasHtml({
        title: body?.title,
        width: body?.width,
        height: body?.height,
        fps: body?.fps,
        subtitleLeadMs: body?.subtitleLeadMs,
        subtitleGapMs: body?.subtitleGapMs,
        background: body?.background,
        bgmUrl: body?.bgmUrl,
        masterVolume: body?.masterVolume,
        bgmVolume: body?.bgmVolume,
        sfxVolume: body?.sfxVolume,
        cardMode: Boolean(body?.cardMode),
        scenes: Array.isArray(body?.scenes) ? body.scenes : [],
      })
      sendJson(res, 200, resData)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/motion-canvas/render-mp4-parallel') {
    try {
      const body = (await readJsonBody(req)) as {
        htmlUrl?: string
        title?: string
        workerCount?: number
      }
      const htmlUrl = String(body?.htmlUrl ?? '').trim()
      if (!htmlUrl) {
        sendJson(res, 400, { error: '缺少 htmlUrl 参数' })
        return true
      }
      const status = startHeadlessParallelRender({
        htmlUrl,
        title: body?.title,
        serverOrigin: `http://${host}:${port}`,
        workerCount: typeof body?.workerCount === 'number' ? body.workerCount : undefined,
      })
      sendJson(res, 200, status)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'GET' && pathname === '/api/motion-canvas/render-mp4-parallel/status') {
    const jobId = url.searchParams.get('jobId') ?? ''
    const status = getHeadlessRenderStatus(jobId)
    if (!status) {
      sendJson(res, 404, { error: '未找到渲染任务' })
      return true
    }
    sendJson(res, 200, status)
    return true
  }

  if (req.method === 'POST' && pathname === '/api/motion-canvas/render-mp4-parallel/abort') {
    const jobId = url.searchParams.get('jobId') ?? ''
    sendJson(res, 200, { ok: abortHeadlessRender(jobId) })
    return true
  }

  if (req.method === 'GET' && pathname === '/api/motion-canvas/render-worker') {
    const jobId = url.searchParams.get('jobId') ?? ''
    const seg = Number(url.searchParams.get('seg') ?? 0)
    const workers = Number(url.searchParams.get('workers') ?? 1)
    const html = buildHeadlessWorkerHtml(jobId, seg, workers)
    if (!html) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Render job not found')
      return true
    }
    setCors(res)
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(html)
    return true
  }

  if (req.method === 'POST' && pathname === '/api/motion-canvas/render-worker/progress') {
    try {
      const body = (await readJsonBody(req)) as {
        jobId?: string
        seg?: number
        rendered?: number
        totalFrames?: number
        fps?: number
      }
      if (body?.jobId) {
        reportHeadlessWorkerProgress({
          jobId: body.jobId,
          seg: Number(body.seg ?? 0),
          rendered: Number(body.rendered ?? 0),
          totalFrames: typeof body.totalFrames === 'number' ? body.totalFrames : undefined,
          fps: typeof body.fps === 'number' ? body.fps : undefined,
        })
      }
      sendJson(res, 200, { ok: true })
    } catch {
      sendJson(res, 200, { ok: false })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/motion-canvas/render-worker/error') {
    try {
      const body = (await readJsonBody(req)) as { jobId?: string; seg?: number; error?: string }
      if (body?.jobId) {
        reportHeadlessWorkerError(body.jobId, Number(body.seg ?? 0), String(body.error ?? '渲染失败'))
      }
      sendJson(res, 200, { ok: true })
    } catch {
      sendJson(res, 200, { ok: false })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/motion-canvas/render-worker/done') {
    try {
      const jobId = url.searchParams.get('jobId') ?? ''
      const seg = Number(url.searchParams.get('seg') ?? 0)
      const rawBody = await readRawBody(req)
      let meta: { fps?: number; totalFrames?: number; audioTracks?: MotionCanvasAudioTrack[] } = {}
      let h264Buffer = rawBody
      if (rawBody.byteLength >= 4) {
        const metaLen = rawBody.readUInt32LE(0)
        if (metaLen > 0 && 4 + metaLen <= rawBody.byteLength) {
          meta = JSON.parse(rawBody.subarray(4, 4 + metaLen).toString('utf-8')) as typeof meta
          h264Buffer = rawBody.subarray(4 + metaLen)
        }
      }
      void completeHeadlessWorkerSegment({ jobId, seg, h264Buffer, meta })
      sendJson(res, 200, { ok: true })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/motion-canvas/mux-h264') {
    try {
      const rawBody = await readRawBody(req)
      let meta: {
        fps?: number
        frameCount?: number
        title?: string
        audioTracks?: Array<{ url: string; startSec: number; volume?: number; loop?: boolean }>
      } = {}
      let h264Buffer = rawBody

      if (req.headers['x-mc-body-meta'] === '1' && rawBody.byteLength >= 4) {
        const metaLen = rawBody.readUInt32LE(0)
        if (metaLen > 0 && 4 + metaLen <= rawBody.byteLength) {
          meta = JSON.parse(rawBody.subarray(4, 4 + metaLen).toString('utf-8')) as typeof meta
          h264Buffer = rawBody.subarray(4 + metaLen)
        }
      } else {
        const metaHeader = String(req.headers['x-mc-meta'] ?? '').trim()
        if (metaHeader) {
          meta = JSON.parse(Buffer.from(metaHeader, 'base64').toString('utf-8')) as typeof meta
        }
      }

      const out = await muxH264AnnexBToMp4({
        h264Buffer,
        fps: Number(meta.fps ?? 30) || 30,
        frameCount: Number(meta.frameCount ?? 1) || 1,
        title: meta.title,
        audioTracks: Array.isArray(meta.audioTracks) ? meta.audioTracks : undefined,
      })
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/motion-canvas/video-session/start') {
    try {
      const body = (await readJsonBody(req)) as { fps?: number; title?: string }
      const started = await startMotionCanvasVideoSession({ fps: body?.fps, title: body?.title })
      sendJson(res, 200, started)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  const mcFramesBinMatch = pathname.match(/^\/api\/motion-canvas\/video-session\/([^/]+)\/frames-bin$/)
  if (mcFramesBinMatch && req.method === 'POST') {
    try {
      const sid = decodeURIComponent(mcFramesBinMatch[1])
      const rawBuf = await readRawBody(req)
      const out = await appendMotionCanvasVideoFramesBinary(sid, rawBuf)
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  const mcFramesMatch = pathname.match(/^\/api\/motion-canvas\/video-session\/([^/]+)\/frames$/)
  if (mcFramesMatch && req.method === 'POST') {
    try {
      const sid = decodeURIComponent(mcFramesMatch[1])
      const body = (await readJsonBody(req)) as {
        frames?: Array<{ index: number; dataUrl: string }>
      }
      const out = await appendMotionCanvasVideoFrames(
        sid,
        Array.isArray(body?.frames) ? body.frames : [],
      )
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  const mcFinishMatch = pathname.match(/^\/api\/motion-canvas\/video-session\/([^/]+)\/finish$/)
  if (mcFinishMatch && req.method === 'POST') {
    try {
      const sid = decodeURIComponent(mcFinishMatch[1])
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        audioTracks?: Array<{ url: string; startSec: number; volume?: number; loop?: boolean }>
      }
      const resData = await finishMotionCanvasVideoSession(
        sid,
        Array.isArray(body?.audioTracks) ? body.audioTracks : undefined,
      )
      sendJson(res, 200, resData)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  const mcAbortMatch = pathname.match(/^\/api\/motion-canvas\/video-session\/([^/]+)\/abort$/)
  if (mcAbortMatch && req.method === 'POST') {
    const sid = decodeURIComponent(mcAbortMatch[1])
    abortMotionCanvasVideoSession(sid)
    sendJson(res, 200, { ok: true })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/motion-canvas/synth-sfx') {
    try {
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        preset?: string
        durationSec?: number
      }
      const out = await generateSynthSfx({
        preset: body?.preset,
        durationSec: body?.durationSec,
      })
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  return false
}
