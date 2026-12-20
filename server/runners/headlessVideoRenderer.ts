import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { cpus } from 'node:os'
import { createAppTempDir, resolveAppTempRootDir } from '../storage/mediaCache'
import { join } from 'node:path'
import { muxH264AnnexBToMp4 } from './motionCanvasRunner'

export interface MotionCanvasAudioTrack {
  url: string
  startSec: number
  volume?: number
  loop?: boolean
}

export interface HeadlessRenderStatus {
  jobId: string
  status: 'running' | 'muxing' | 'done' | 'error' | 'aborted'
  progress: number
  message: string
  workerCount: number
  renderedFrames: number
  totalFrames: number
  url?: string
  filename?: string
  durationSec?: number
  frameCount?: number
  error?: string
}

interface HeadlessRenderJob {
  jobId: string
  htmlUrl: string
  title: string
  workerCount: number
  status: 'running' | 'muxing' | 'done' | 'error' | 'aborted'
  progress: number
  message: string
  totalFrames: number
  fps: number
  audioTracks: MotionCanvasAudioTrack[]
  workerRendered: number[]
  segments: Array<Buffer | null>
  children: ChildProcess[]
  profileDirs: string[]
  timeoutTimer: ReturnType<typeof setTimeout> | null
  url?: string
  filename?: string
  durationSec?: number
  frameCount?: number
  error?: string
  createdAt: number
}

const jobs = new Map<string, HeadlessRenderJob>()

/** 查找本机可用的 Chromium / Edge / Chrome 可执行文件 */
export function resolveHeadlessBrowserExe(): string | null {
  const candidates: string[] = []
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files'
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const local = process.env.LOCALAPPDATA || ''
    candidates.push(
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local ? join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      local ? join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '',
    )
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    )
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge')
  }
  for (const p of candidates) {
    if (p && existsSync(p)) return p
  }
  return null
}

const warmProfilesInUse = new Set<string>()

function acquireWorkerProfileDir(jobId: string, idx: number): { dir: string; persistent: boolean } {
  const warmDir = join(resolveAppTempRootDir(), `cf-gpu-warm-profile-${idx}`)
  if (!warmProfilesInUse.has(warmDir)) {
    try {
      mkdirSync(warmDir, { recursive: true })
      warmProfilesInUse.add(warmDir)
      return { dir: warmDir, persistent: true }
    } catch {
      /* fallback to ephemeral profile */
    }
  }
  return { dir: createAppTempDir(`cf-mc-wp-${jobId}-${idx}-`), persistent: false }
}

function cleanupJobProcesses(job: HeadlessRenderJob) {
  if (job.timeoutTimer) {
    clearTimeout(job.timeoutTimer)
    job.timeoutTimer = null
  }
  for (const child of job.children) {
    try {
      if (!child.killed) child.kill('SIGKILL')
    } catch {
      /* ignore */
    }
  }
  job.children = []
  // 持久化热启动目录仅释放占用标记（保留 GPU 着色器缓存与 HTTP/V8 缓存）；临时目录延迟删除
  const dirs = job.profileDirs.splice(0, job.profileDirs.length)
  if (dirs.length > 0) {
    setTimeout(() => {
      for (const dir of dirs) {
        if (warmProfilesInUse.has(dir)) {
          warmProfilesInUse.delete(dir)
          continue
        }
        try {
          rmSync(dir, { recursive: true, force: true })
        } catch {
          /* ignore */
        }
      }
    }, 1000)
  }
}

function pruneOldJobs() {
  const now = Date.now()
  for (const [id, job] of jobs.entries()) {
    if (job.status !== 'running' && job.status !== 'muxing' && now - job.createdAt > 10 * 60_000) {
      jobs.delete(id)
    }
  }
}

export function startHeadlessParallelRender(opts: {
  htmlUrl: string
  title?: string
  serverOrigin: string
  workerCount?: number
  workerPageUrlBuilder?: (seg: number, workerCount: number, jobId: string) => string
}): HeadlessRenderStatus {
  pruneOldJobs()
  const exe = resolveHeadlessBrowserExe()
  if (!exe) {
    throw new Error('未检测到本机 Chrome 或 Edge 浏览器，无法启动多进程渲染')
  }

  const cpuCount = Math.max(2, cpus().length || 4)
  const workerCount = Math.max(
    1,
    Math.min(6, opts.workerCount ?? Math.max(2, Math.floor(cpuCount / 2))),
  )
  const jobId = `hr-${randomBytes(6).toString('hex')}`
  const job: HeadlessRenderJob = {
    jobId,
    htmlUrl: opts.htmlUrl,
    title: opts.title?.trim() || 'Motion Canvas 分镜视频',
    workerCount,
    status: 'running',
    progress: 4,
    message: `正在启动 ${workerCount} 个独立显卡渲染进程…`,
    totalFrames: 0,
    fps: 30,
    audioTracks: [],
    workerRendered: new Array(workerCount).fill(0),
    segments: new Array(workerCount).fill(null),
    children: [],
    profileDirs: [],
    timeoutTimer: null,
    createdAt: Date.now(),
  }
  jobs.set(jobId, job)

  // 全局 8 分钟兜底超时，防止僵尸浏览器进程残留
  job.timeoutTimer = setTimeout(() => {
    if (job.status === 'running') {
      job.status = 'error'
      job.error = '多进程无头渲染超时'
      job.message = job.error
      cleanupJobProcesses(job)
    }
  }, 8 * 60_000)

  const origin = opts.serverOrigin.replace(/\/+$/, '')
  const gpuArgs =
    process.platform === 'win32'
      ? ['--use-gl=angle', '--use-angle=d3d11']
      : []
  for (let i = 0; i < workerCount; i++) {
    const profile = acquireWorkerProfileDir(jobId, i)
    job.profileDirs.push(profile.dir)
    const workerUrl = opts.workerPageUrlBuilder
      ? opts.workerPageUrlBuilder(i, workerCount, jobId)
      : `${origin}/api/motion-canvas/render-worker?jobId=${encodeURIComponent(jobId)}&seg=${i}&workers=${workerCount}`
    const child = spawn(
      exe,
      [
        '--headless=new',
        `--user-data-dir=${profile.dir}`,
        ...gpuArgs,
        '--enable-gpu-rasterization',
        '--enable-accelerated-video-encode',
        '--ignore-gpu-blocklist',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-sync',
        '--disable-default-apps',
        '--disable-component-update',
        '--disable-background-networking',
        '--disable-features=Translate,BackForwardCache',
        '--metrics-recording-only',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--autoplay-policy=no-user-gesture-required',
        '--mute-audio',
        workerUrl,
      ],
      { windowsHide: true, stdio: 'ignore' },
    )
    job.children.push(child)
    child.on('error', (err) => {
      if (job.status === 'running') {
        job.status = 'error'
        job.error = `启动渲染进程 #${i + 1} 失败：${err.message}`
        job.message = job.error
        cleanupJobProcesses(job)
      }
    })
  }

  return getHeadlessRenderStatus(jobId)!
}

export function getHeadlessRenderStatus(jobId: string): HeadlessRenderStatus | null {
  const job = jobs.get(jobId)
  if (!job) return null
  const renderedFrames = job.workerRendered.reduce((a, b) => a + b, 0)
  return {
    jobId: job.jobId,
    status: job.status,
    progress: job.progress,
    message: job.message,
    workerCount: job.workerCount,
    renderedFrames,
    totalFrames: job.totalFrames,
    ...(job.url ? { url: job.url } : {}),
    ...(job.filename ? { filename: job.filename } : {}),
    ...(job.durationSec !== undefined ? { durationSec: job.durationSec } : {}),
    ...(job.frameCount !== undefined ? { frameCount: job.frameCount } : {}),
    ...(job.error ? { error: job.error } : {}),
  }
}

export function abortHeadlessRender(jobId: string): boolean {
  const job = jobs.get(jobId)
  if (!job) return false
  job.status = 'aborted'
  job.message = '已取消视频合成'
  cleanupJobProcesses(job)
  return true
}

/** 启动无头渲染并异步等待其完成，返回最终 MP4 产物信息（供单镜导出等后端工具直接调用） */
export async function renderMotionCanvasHtmlToMp4(opts: {
  htmlUrl: string
  title?: string
  serverOrigin: string
  workerCount?: number
  signal?: AbortSignal
  onProgress?: (status: HeadlessRenderStatus) => void
}): Promise<HeadlessRenderStatus> {
  if (opts.signal?.aborted) {
    throw new Error('已取消渲染')
  }
  const initial = startHeadlessParallelRender({
    htmlUrl: opts.htmlUrl,
    title: opts.title,
    serverOrigin: opts.serverOrigin,
    workerCount: opts.workerCount ?? 1,
  })
  const jobId = initial.jobId

  return await new Promise<HeadlessRenderStatus>((resolve, reject) => {
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearInterval(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const onAbort = () => {
      abortHeadlessRender(jobId)
      finish(() => reject(new Error('已取消渲染')))
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    const timer = setInterval(() => {
      const st = getHeadlessRenderStatus(jobId)
      if (!st) {
        finish(() => reject(new Error('渲染任务已丢失')))
        return
      }
      opts.onProgress?.(st)
      if (st.status === 'done') {
        finish(() => resolve(st))
      } else if (st.status === 'error' || st.status === 'aborted') {
        finish(() => reject(new Error(st.error || st.message || '无头渲染失败')))
      }
    }, 400)
  })
}

export function reportHeadlessWorkerProgress(input: {
  jobId: string
  seg: number
  rendered: number
  totalFrames?: number
  fps?: number
}) {
  const job = jobs.get(input.jobId)
  if (!job || job.status !== 'running') return
  if (input.totalFrames && input.totalFrames > 0) job.totalFrames = input.totalFrames
  if (input.fps && input.fps > 0) job.fps = input.fps
  if (input.seg >= 0 && input.seg < job.workerCount) {
    job.workerRendered[input.seg] = Math.max(0, input.rendered)
  }
  const sum = job.workerRendered.reduce((a, b) => a + b, 0)
  if (job.totalFrames > 0) {
    job.progress = Math.min(92, Math.round((sum / job.totalFrames) * 86) + 6)
    job.message = `${job.workerCount} 进程并发显卡渲染 ${sum} / ${job.totalFrames} 帧…`
  }
}

export function reportHeadlessWorkerError(jobId: string, seg: number, error: string) {
  const job = jobs.get(jobId)
  if (!job || job.status !== 'running') return
  job.status = 'error'
  job.error = `渲染进程 #${seg + 1} 失败：${error}`
  job.message = job.error
  cleanupJobProcesses(job)
}

export async function completeHeadlessWorkerSegment(input: {
  jobId: string
  seg: number
  h264Buffer: Buffer
  meta?: {
    fps?: number
    totalFrames?: number
    audioTracks?: MotionCanvasAudioTrack[]
  }
}) {
  const job = jobs.get(input.jobId)
  if (!job || job.status !== 'running') return
  if (input.meta?.fps && input.meta.fps > 0) job.fps = input.meta.fps
  if (input.meta?.totalFrames && input.meta.totalFrames > 0) job.totalFrames = input.meta.totalFrames
  if (Array.isArray(input.meta?.audioTracks) && input.meta.audioTracks.length > 0) {
    job.audioTracks = input.meta.audioTracks
  }
  if (input.seg >= 0 && input.seg < job.workerCount) {
    job.segments[input.seg] = input.h264Buffer
  }

  // 检查是否全部分片均已就绪
  if (!job.segments.every((s) => s !== null)) return

  job.status = 'muxing'
  job.progress = 95
  job.message = job.audioTracks.length > 0 ? '正在混音无损封装 MP4…' : '正在无损封装 MP4…'
  cleanupJobProcesses(job)

  try {
    const mergedH264 = Buffer.concat(job.segments as Buffer[])
    const muxed = await muxH264AnnexBToMp4({
      h264Buffer: mergedH264,
      fps: job.fps || 30,
      frameCount: job.totalFrames || 1,
      title: job.title,
      audioTracks: job.audioTracks,
    })
    job.status = 'done'
    job.progress = 100
    job.message = `视频合成完成（${job.workerCount} 进程并发显卡直出）`
    job.url = muxed.url
    job.filename = muxed.filename
    job.durationSec = muxed.durationSec
    job.frameCount = muxed.frameCount
  } catch (err) {
    job.status = 'error'
    job.error = err instanceof Error ? err.message : String(err)
    job.message = job.error
  }
}

/** 生成运行在每个独立无头浏览器进程中的分片渲染器 HTML 页面 */
export function buildHeadlessWorkerHtml(jobId: string, seg: number, workers: number): string | null {
  const job = jobs.get(jobId)
  if (!job) return null
  const safeHtmlUrl = JSON.stringify(job.htmlUrl)
  const safeJobId = JSON.stringify(jobId)
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="UTF-8" /><title>CreateFlow Headless Render Worker #${seg}</title></head>
<body style="margin:0;background:#000;overflow:hidden;">
<script>
(async () => {
  const jobId = ${safeJobId};
  const seg = ${seg};
  const workers = ${workers};
  const htmlUrl = ${safeHtmlUrl};

  const reportError = async (msg) => {
    try {
      await fetch('/api/motion-canvas/render-worker/error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId, seg, error: String(msg || '未知渲染错误') }),
      });
    } catch {}
  };

  try {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
      throw new Error('当前无头浏览器不支持 WebCodecs VideoEncoder');
    }

    const htmlResp = await fetch(htmlUrl);
    if (!htmlResp.ok) throw new Error('读取 HTML 视频失败 (' + htmlResp.status + ')');
    let htmlText = await htmlResp.text();
    const inject = '<script>window.__CF_EXPORT_MODE__=true;<\\/script>';
    htmlText = htmlText.includes('<head>')
      ? htmlText.replace('<head>', '<head>' + inject)
      : inject + htmlText;

    const blobUrl = URL.createObjectURL(new Blob([htmlText], { type: 'text/html; charset=utf-8' }));
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px;border:0;';
    document.body.appendChild(iframe);
    iframe.src = blobUrl;

    const api = await new Promise((resolve, reject) => {
      const deadline = Date.now() + 90000;
      const timer = setInterval(() => {
        const win = iframe.contentWindow;
        if (win && win.__CF_HTML_VIDEO__) {
          clearInterval(timer);
          resolve(win.__CF_HTML_VIDEO__);
          return;
        }
        const errPre = iframe.contentDocument && iframe.contentDocument.querySelector('#mc-stage pre');
        if (errPre && errPre.textContent && errPre.textContent.trim()) {
          clearInterval(timer);
          reject(new Error(errPre.textContent.trim().slice(0, 300)));
          return;
        }
        if (Date.now() > deadline) {
          clearInterval(timer);
          reject(new Error('等待 HTML 视频初始化超时'));
        }
      }, 25);
    });

    const totalFrames = Math.max(1, api.totalFrames);
    const fps = Math.max(10, Math.min(60, api.fps || 30));
    const width = api.width || 1920;
    const height = api.height || 1080;
    const audioTracks = Array.isArray(api.audioTracks) ? api.audioTracks : [];

    // 计算当前进程负责的连续帧段 [start, end)
    const baseChunk = Math.floor(totalFrames / workers);
    const rem = totalFrames % workers;
    let start = 0;
    for (let i = 0; i < seg; i++) start += baseChunk + (i < rem ? 1 : 0);
    const len = baseChunk + (seg < rem ? 1 : 0);
    const end = start + len;

    if (len <= 0) {
      await fetch('/api/motion-canvas/render-worker/done?jobId=' + encodeURIComponent(jobId) + '&seg=' + seg, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(0),
      });
      return;
    }

    const encW = width & ~1;
    const encH = height & ~1;
    const is4k = encW * encH > 1920 * 1080;
    const codecs = is4k
      ? ['avc1.640033', 'avc1.4d0033', 'avc1.420033']
      : fps > 30
        ? ['avc1.64002a', 'avc1.4d002a', 'avc1.42002a']
        : ['avc1.640028', 'avc1.64002a', 'avc1.4d0028', 'avc1.420028'];
    const bitrate = Math.max(2000000, Math.min(20000000, Math.round(encW * encH * fps * 0.12)));

    let chosenCfg = null;
    for (const codec of codecs) {
      const cfg = {
        codec,
        width: encW,
        height: encH,
        bitrate,
        framerate: fps,
        hardwareAcceleration: 'prefer-hardware',
        avc: { format: 'annexb' },
      };
      try {
        const sup = await VideoEncoder.isConfigSupported(cfg);
        if (sup.supported) { chosenCfg = cfg; break; }
      } catch {}
    }
    if (!chosenCfg) throw new Error('无头浏览器无可用的 H.264 硬件编码器');

    const chunks = [];
    let totalBytes = 0;
    let encodeErr = null;
    const encoder = new VideoEncoder({
      output: (chunk) => {
        const buf = new Uint8Array(chunk.byteLength);
        chunk.copyTo(buf);
        chunks.push(buf);
        totalBytes += buf.byteLength;
      },
      error: (err) => {
        encodeErr = err instanceof Error ? err : new Error(String(err));
      },
    });
    encoder.configure(chosenCfg);

    let evenCanvas = null;
    let evenCtx = null;
    if (encW !== width || encH !== height) {
      evenCanvas = document.createElement('canvas');
      evenCanvas.width = encW;
      evenCanvas.height = encH;
      evenCtx = evenCanvas.getContext('2d');
    }

    const frameDurationUs = Math.round(1000000 / Math.max(1, fps));
    const keyInterval = Math.max(1, Math.round(fps * 2));
    let lastReportAt = 0;

    for (let f = start; f < end; f++) {
      if (encodeErr) throw encodeErr;
      while (encoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 4));
        if (encodeErr) throw encodeErr;
      }
      const renderedCanvas = await api.seekAndRender(f);
      let src = renderedCanvas;
      if (evenCanvas && evenCtx) {
        evenCtx.clearRect(0, 0, encW, encH);
        evenCtx.drawImage(renderedCanvas, 0, 0, encW, encH);
        src = evenCanvas;
      }
      const localIdx = f - start;
      const vf = new VideoFrame(src, {
        timestamp: Math.round((localIdx * 1000000) / Math.max(1, fps)),
        duration: frameDurationUs,
      });
      try {
        encoder.encode(vf, { keyFrame: localIdx === 0 || localIdx % keyInterval === 0 });
      } finally {
        vf.close();
      }

      const doneInSeg = localIdx + 1;
      const now = Date.now();
      if (now - lastReportAt >= 200 || doneInSeg === len) {
        lastReportAt = now;
        void fetch('/api/motion-canvas/render-worker/progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobId, seg, rendered: doneInSeg, totalFrames, fps }),
        }).catch(() => {});
      }
    }

    await encoder.flush();
    encoder.close();
    if (encodeErr) throw encodeErr;

    const metaBytes = new TextEncoder().encode(
      JSON.stringify(seg === 0 ? { fps, totalFrames, audioTracks } : { fps, totalFrames }),
    );
    const packet = new Uint8Array(4 + metaBytes.byteLength + totalBytes);
    new DataView(packet.buffer).setUint32(0, metaBytes.byteLength, true);
    packet.set(metaBytes, 4);
    let offset = 4 + metaBytes.byteLength;
    for (const c of chunks) {
      packet.set(c, offset);
      offset += c.byteLength;
    }

    const doneResp = await fetch(
      '/api/motion-canvas/render-worker/done?jobId=' + encodeURIComponent(jobId) + '&seg=' + seg,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: packet,
      },
    );
    if (!doneResp.ok) throw new Error('上传分片 H.264 失败 (' + doneResp.status + ')');
  } catch (err) {
    await reportError(err && err.message ? err.message : String(err));
  }
})();
</script>
</body>
</html>`
}
