import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { runEgoNodeScript } from './egoBrowserRunner'
import { resolveFfmpeg, resolveYtDlp } from './videoDownloadRunner'
import {
  cacheMediaBuffer,
  createMediaTempDir,
  resolveCachedMediaLocalPath,
} from '../storage/mediaCache'

const EGO_CAPTURE_SPACE_NAME = 'CreateFlow 素材抓取'
const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|m4v|avi|flv|ts|m3u8)(?:[?#].*)?$/i

export interface VideoSegmentResult {
  mediaUrl: string
  localPath: string
  durationSec: number
  width: number
  height: number
  sizeBytes: number
  method: 'local-ffmpeg' | 'direct-ffmpeg' | 'yt-dlp-section' | 'ego-mediarecorder' | 'ego-cdp-screencast'
  hasAudio: boolean
}

export interface SampledWebFrame {
  timeSec: number
  jpegPath: string
}

export interface SampledWebVideoResult {
  durationSec: number
  width: number
  height: number
  title: string
  stageDir: string
  frames: SampledWebFrame[]
  cleanup: () => void
}

/** 判断输入是否为需要通过浏览器打开的网页视频链接（而非本地文件、缓存媒体或直链视频文件） */
export function isWebPageVideoUrl(source: string): boolean {
  const s = source.trim()
  if (!/^https?:\/\//i.test(s)) return false
  if (s.includes('/api/media/')) return false
  if (DIRECT_VIDEO_EXT_RE.test(s)) return false
  return true
}

function runBin(
  cmd: string,
  args: string[],
  timeoutMs = 120_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        reject(new Error(`${cmd} 执行超时（>${Math.round(timeoutMs / 1000)}s）`))
      }
    }, timeoutMs)

    child.stdout?.on('data', (d) => {
      if (stdout.length < 256_000) stdout += String(d)
    })
    child.stderr?.on('data', (d) => {
      if (stderr.length < 128_000) stderr += String(d)
    })
    child.on('error', (err) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        reject(err)
      }
    })
    child.on('close', (code) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve({ code: code ?? 1, stdout, stderr })
      }
    })
  })
}

async function probeVideoMeta(
  ffmpegBin: { cmd: string; prefixArgs: string[] },
  localPath: string,
): Promise<{ durationSec: number; width: number; height: number; hasAudio: boolean }> {
  const res = await runBin(ffmpegBin.cmd, [...ffmpegBin.prefixArgs, '-i', localPath], 15_000)
  const stderr = res.stderr
  const durM = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
  const durationSec = durM ? Number(durM[1]) * 3600 + Number(durM[2]) * 60 + Number(durM[3]) : 0
  const dimM = /Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})(?:[\s,[]|$)/.exec(stderr)
  const width = dimM ? Number(dimM[1]) : 0
  const height = dimM ? Number(dimM[2]) : 0
  const hasAudio = /Audio:\s*/.test(stderr)
  return { durationSec: Number(durationSec.toFixed(2)), width, height, hasAudio }
}

function normalizeClipRange(opts: {
  startSec?: number
  durationSec?: number
  endSec?: number
  defaultDurationSec?: number
  maxDurationSec?: number
}): { startSec: number; durationSec: number; endSec: number } {
  const startSec = Math.max(0, Number(opts.startSec) || 0)
  const maxDur = opts.maxDurationSec ?? 180
  let durationSec = opts.defaultDurationSec ?? 15
  if (opts.endSec != null && Number.isFinite(opts.endSec) && opts.endSec > startSec) {
    durationSec = opts.endSec - startSec
  } else if (opts.durationSec != null && Number.isFinite(opts.durationSec) && opts.durationSec > 0) {
    durationSec = opts.durationSec
  }
  durationSec = Math.min(maxDur, Math.max(1, Number(durationSec.toFixed(2))))
  return {
    startSec: Number(startSec.toFixed(2)),
    durationSec,
    endSec: Number((startSec + durationSec).toFixed(2)),
  }
}

function parseJsonMarker<T>(stdout: string, marker: string): T | null {
  const idx = stdout.lastIndexOf(marker)
  if (idx < 0) return null
  const rest = stdout.slice(idx + marker.length).trim()
  const firstLine = rest.split(/\r?\n/)[0]?.trim()
  if (!firstLine) return null
  try {
    return JSON.parse(firstLine) as T
  } catch {
    return null
  }
}

/** 构造 Ego 浏览器内复用 TaskSpace 并打开/定位目标视频页面的公共引导脚本片段 */
function buildEgoOpenPagePrelude(targetUrl: string): string {
  return `
const TARGET_URL = ${JSON.stringify(targetUrl)};
const SPACE_NAME = ${JSON.stringify(EGO_CAPTURE_SPACE_NAME)};

async function openTargetPage() {
  const spaces = await listTaskSpaces();
  const existing = spaces.find((s) => s.name === SPACE_NAME);
  const task = !existing
    ? await taskSpace(SPACE_NAME)
    : existing.ownership === 'user'
      ? await claimTaskSpace(existing.id)
      : existing.ownership === 'agentDelegatedToUser'
        ? await takeOverTaskSpace(existing.id)
        : await taskSpace(existing.id);

  let page = null;
  const tabs = await task.tabs();
  const norm = (u) => String(u || '').split('#')[0].replace(/\\/+$/, '');
  const want = norm(TARGET_URL);
  const matched = tabs.find((t) => norm(t.url) === want);
  if (matched) {
    page = matched.label ? task.page(matched.label) : await task.adopt(matched.page);
  } else {
    const pages = await task.pages();
    page = pages[0] ?? (tabs[0] ? await task.adopt(tabs[0].page) : await task.newPage());
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  }
  await page.waitForTimeout(1200);
  return { task, page };
}

async function waitForMainVideo(page, maxWaitMs = 15_000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const info = await page.evaluate(() => {
      const collectVideos = (root, out = []) => {
        if (!root) return out;
        for (const v of root.querySelectorAll('video')) out.push(v);
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) collectVideos(el.shadowRoot, out);
        }
        return out;
      };
      const vids = collectVideos(document);
      let best = null;
      let bestScore = -1;
      for (const v of vids) {
        const r = v.getBoundingClientRect();
        const area = Math.max(0, r.width) * Math.max(0, r.height);
        const ready = v.readyState >= 1 ? 1 : 0;
        const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
        const score = (ready ? 1e9 : 0) + (dur > 0 ? 1e8 : 0) + area;
        if (score > bestScore && (area > 400 || ready)) {
          bestScore = score;
          best = v;
        }
      }
      if (!best) return null;
      try { best.scrollIntoView({ block: 'center', inline: 'center' }); } catch {}
      const r = best.getBoundingClientRect();
      return {
        readyState: best.readyState,
        duration: Number.isFinite(best.duration) ? best.duration : 0,
        videoWidth: best.videoWidth || Math.round(r.width) || 0,
        videoHeight: best.videoHeight || Math.round(r.height) || 0,
        rect: {
          x: Math.max(0, Math.floor(r.left)),
          y: Math.max(0, Math.floor(r.top)),
          width: Math.max(16, Math.floor(r.width)),
          height: Math.max(16, Math.floor(r.height)),
        },
        title: document.title || '',
        currentSrc: best.currentSrc || best.src || '',
      };
    });
    if (info && info.readyState >= 1 && info.videoWidth > 0) {
      return info;
    }
    // 尝试轻点播放触发延迟加载
    await page.evaluate(() => {
      const v = document.querySelector('video');
      if (v) {
        v.muted = true;
        try { v.play()?.catch?.(() => {}); } catch {}
      }
    }).catch(() => {});
    await page.waitForTimeout(700);
  }
  return null;
}
`
}

/**
 * 能力 1 底层支撑（供 videoReadRunner 同质调用）：
 * 在 Ego 浏览器中不下载整条视频，按指定区间 [startSec, endSec] 均匀跳点抓取关键帧 JPEG，
 * 交给 videoReadRunner 统一走 dsh-see-now 宫格装箱与视觉分析。
 */
export async function sampleWebVideoFrames(opts: {
  url: string
  startSec?: number
  endSec?: number
  frameCount?: number
  timeoutMs?: number
}): Promise<SampledWebVideoResult> {
  const stageDir = createMediaTempDir('cf-ego-scan-')
  const cleanup = () => {
    try {
      rmSync(stageDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }

  const frameCount = Math.min(36, Math.max(4, Math.round(opts.frameCount ?? 16)))
  const reqStart = opts.startSec != null && Number.isFinite(opts.startSec) ? Math.max(0, opts.startSec) : null
  const reqEnd = opts.endSec != null && Number.isFinite(opts.endSec) ? Math.max(0, opts.endSec) : null

  const script = `
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
${buildEgoOpenPagePrelude(opts.url)}

const STAGE_DIR = ${JSON.stringify(stageDir)};
const FRAME_COUNT = ${frameCount};
const REQ_START = ${JSON.stringify(reqStart)};
const REQ_END = ${JSON.stringify(reqEnd)};

const { page } = await openTargetPage();
const meta = await waitForMainVideo(page, 18_000);
if (!meta) {
  throw new Error('未在页面中检测到可播放的 <video> 元素（可能需要先登录或页面不含视频）');
}

const totalDur = meta.duration > 0 ? meta.duration : 60;
const segStart = REQ_START !== null ? Math.min(Math.max(0, REQ_START), Math.max(0, totalDur - 0.5)) : 0;
const segEnd = REQ_END !== null && REQ_END > segStart ? Math.min(totalDur, REQ_END) : totalDur;
const span = Math.max(0.5, segEnd - segStart);

const timestamps = [];
for (let i = 0; i < FRAME_COUNT; i++) {
  const ratio = FRAME_COUNT === 1 ? 0.5 : i / (FRAME_COUNT - 1);
  const t = Math.min(Math.max(segStart, segStart + span * ratio), Math.max(0, totalDur - 0.15));
  timestamps.push(Number(t.toFixed(2)));
}

// 暂停视频避免跳点后继续播放漂移
await page.evaluate(() => {
  const v = document.querySelector('video');
  if (v) { v.muted = true; try { v.pause(); } catch {} }
}).catch(() => {});

let useCdpScreenshot = false;
const frames = [];

for (let i = 0; i < timestamps.length; i++) {
  const ts = timestamps[i];
  const seekRes = await page.evaluate(async ({ targetTime, tryCanvas }) => {
    const collectVideos = (root, out = []) => {
      if (!root) return out;
      for (const v of root.querySelectorAll('video')) out.push(v);
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) collectVideos(el.shadowRoot, out);
      }
      return out;
    };
    const vids = collectVideos(document);
    let best = null;
    let bestArea = -1;
    for (const v of vids) {
      const r = v.getBoundingClientRect();
      const area = Math.max(0, r.width) * Math.max(0, r.height);
      if (v.readyState >= 1 && area >= bestArea) { bestArea = area; best = v; }
    }
    if (!best) return { ok: false, reason: 'no-video' };
    best.muted = true;
    try { best.pause(); } catch {}

    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; best.removeEventListener('seeked', finish); resolve(); } };
      best.addEventListener('seeked', finish, { once: true });
      try { best.currentTime = targetTime; } catch { finish(); }
      setTimeout(finish, 2500);
    });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const r = best.getBoundingClientRect();
    const rect = {
      x: Math.max(0, Math.floor(r.left)),
      y: Math.max(0, Math.floor(r.top)),
      width: Math.max(16, Math.floor(r.width)),
      height: Math.max(16, Math.floor(r.height)),
    };

    if (tryCanvas && best.videoWidth > 0 && best.videoHeight > 0) {
      try {
        const maxW = 640;
        const scale = best.videoWidth > maxW ? maxW / best.videoWidth : 1;
        const w = Math.max(16, Math.round(best.videoWidth * scale));
        const h = Math.max(16, Math.round(best.videoHeight * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.drawImage(best, 0, 0, w, h);
        const dataUrl = c.toDataURL('image/jpeg', 0.8);
        return { ok: true, actualTime: best.currentTime, dataUrl, rect };
      } catch {
        return { ok: true, actualTime: best.currentTime, tainted: true, rect };
      }
    }
    return { ok: true, actualTime: best.currentTime, tainted: true, rect };
  }, { targetTime: ts, tryCanvas: !useCdpScreenshot });

  if (!seekRes || !seekRes.ok) continue;

  const outFile = join(STAGE_DIR, 'frame_' + String(i + 1).padStart(3, '0') + '.jpg');
  if (seekRes.dataUrl && seekRes.dataUrl.startsWith('data:image/')) {
    const b64 = seekRes.dataUrl.slice(seekRes.dataUrl.indexOf(',') + 1);
    writeFileSync(outFile, Buffer.from(b64, 'base64'));
  } else {
    useCdpScreenshot = true;
    const clip = seekRes.rect || meta.rect;
    const shot = await page.cdp('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 78,
      clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 1 },
    });
    if (shot && shot.data) {
      writeFileSync(outFile, Buffer.from(shot.data, 'base64'));
    } else {
      continue;
    }
  }
  frames.push({
    timeSec: Number((Number.isFinite(seekRes.actualTime) ? seekRes.actualTime : ts).toFixed(2)),
    jpegPath: outFile,
  });
}

console.log('__EGO_SCAN_JSON__' + JSON.stringify({
  durationSec: Number(totalDur.toFixed(1)),
  width: meta.videoWidth,
  height: meta.videoHeight,
  title: meta.title || '',
  frames,
}));
`

  const res = await runEgoNodeScript(script, opts.timeoutMs ?? 300_000)
  const parsed = parseJsonMarker<{
    durationSec: number
    width: number
    height: number
    title: string
    frames: SampledWebFrame[]
  }>(res.stdout, '__EGO_SCAN_JSON__')

  if (!res.ok || !parsed || parsed.frames.length === 0) {
    cleanup()
    const errMsg = (res.stderr || res.stdout || 'Ego 网页视频扫帧失败').slice(-400)
    throw new Error(`Ego 网页视频扫帧失败：${errMsg}`)
  }

  return {
    durationSec: parsed.durationSec,
    width: parsed.width,
    height: parsed.height,
    title: parsed.title,
    stageDir,
    frames: parsed.frames.filter((f) => existsSync(f.jpegPath)),
    cleanup,
  }
}

/**
 * 能力 1 单帧精看支撑（供 videoReadRunner.extractSingleVideoFrame 同质调用）：
 * 在 Ego 浏览器中将网页视频跳转到指定秒数并截取单张高清帧 Buffer。
 */
export async function captureWebVideoSingleFrameBuffer(opts: {
  url: string
  timestampSec: number
  timeoutMs?: number
}): Promise<{ buffer: Buffer; actualTimeSec: number }> {
  const stageDir = createMediaTempDir('cf-ego-frame-')
  const outPath = join(stageDir, 'single.jpg')
  try {
    const ts = Math.max(0, Number(opts.timestampSec) || 0)
    const script = `
import { writeFileSync } from 'node:fs';
${buildEgoOpenPagePrelude(opts.url)}

const OUT_PATH = ${JSON.stringify(outPath)};
const TARGET_TS = ${ts};

const { page } = await openTargetPage();
const meta = await waitForMainVideo(page, 15_000);
if (!meta) throw new Error('未在页面中检测到可播放的 <video> 元素');

const res = await page.evaluate(async (targetTime) => {
  const v = document.querySelector('video');
  if (!v) return { ok: false };
  v.muted = true;
  try { v.pause(); } catch {}
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; v.removeEventListener('seeked', finish); resolve(); } };
    v.addEventListener('seeked', finish, { once: true });
    try { v.currentTime = targetTime; } catch { finish(); }
    setTimeout(finish, 3000);
  });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const r = v.getBoundingClientRect();
  const rect = {
    x: Math.max(0, Math.floor(r.left)),
    y: Math.max(0, Math.floor(r.top)),
    width: Math.max(16, Math.floor(r.width)),
    height: Math.max(16, Math.floor(r.height)),
  };
  try {
    const maxW = 1280;
    const scale = v.videoWidth > maxW ? maxW / v.videoWidth : 1;
    const w = Math.max(16, Math.round(v.videoWidth * scale));
    const h = Math.max(16, Math.round(v.videoHeight * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d').drawImage(v, 0, 0, w, h);
    return { ok: true, actualTime: v.currentTime, dataUrl: c.toDataURL('image/jpeg', 0.9), rect };
  } catch {
    return { ok: true, actualTime: v.currentTime, tainted: true, rect };
  }
}, TARGET_TS);

if (!res || !res.ok) throw new Error('跳转视频失败');
if (res.dataUrl && res.dataUrl.startsWith('data:image/')) {
  writeFileSync(OUT_PATH, Buffer.from(res.dataUrl.slice(res.dataUrl.indexOf(',') + 1), 'base64'));
} else {
  const clip = res.rect || meta.rect;
  const shot = await page.cdp('Page.captureScreenshot', {
    format: 'jpeg',
    quality: 88,
    clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 1 },
  });
  if (!shot?.data) throw new Error('CDP 截帧失败');
  writeFileSync(OUT_PATH, Buffer.from(shot.data, 'base64'));
}
console.log('__EGO_FRAME_JSON__' + JSON.stringify({ actualTimeSec: res.actualTime ?? TARGET_TS }));
`
    const run = await runEgoNodeScript(script, opts.timeoutMs ?? 300_000)
    const parsed = parseJsonMarker<{ actualTimeSec: number }>(run.stdout, '__EGO_FRAME_JSON__')
    if (!run.ok || !existsSync(outPath)) {
      throw new Error(`Ego 网页视频单帧截取失败：${(run.stderr || run.stdout).slice(-300)}`)
    }
    return {
      buffer: readFileSync(outPath),
      actualTimeSec: parsed?.actualTimeSec ?? ts,
    }
  } finally {
    try {
      rmSync(stageDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

/**
 * 能力 2：截取本地视频片段（纯本地 FFmpeg 极速精准裁剪，输出标准 MP4 并落盘到素材目录）
 */
export async function clipLocalVideo(opts: {
  source: string
  startSec: number
  durationSec?: number
  endSec?: number
  maxHeight?: number
  withAudio?: boolean
  nodeTitle?: string
}): Promise<VideoSegmentResult> {
  const ffmpegBin = await resolveFfmpeg()
  if (!ffmpegBin) {
    throw new Error('本机未检测到 FFmpeg，请先安装 FFmpeg 后再截取视频片段')
  }

  const trimmed = opts.source.trim().replace(/^["']|["']$/g, '')
  const resolved = resolveCachedMediaLocalPath(trimmed) ?? (existsSync(trimmed) ? trimmed : null)
  if (!resolved || !existsSync(resolved)) {
    throw new Error(`未找到本地视频文件：${trimmed.slice(0, 120)}`)
  }

  const { startSec, durationSec, endSec } = normalizeClipRange({
    startSec: opts.startSec,
    durationSec: opts.durationSec,
    endSec: opts.endSec,
    defaultDurationSec: 15,
  })
  const withAudio = opts.withAudio !== false
  const maxHeight = opts.maxHeight && opts.maxHeight >= 240 ? Math.round(opts.maxHeight) : 0

  const stage = createMediaTempDir('cf-clip-local-')
  try {
    const outPath = join(stage, 'clip.mp4')
    const args: string[] = [
      ...ffmpegBin.prefixArgs,
      '-y',
      '-ss',
      String(startSec),
      '-i',
      resolved,
      '-t',
      String(durationSec),
    ]
    if (maxHeight > 0) {
      args.push('-vf', `scale=-2:'min(ih,${maxHeight})'`)
    }
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p')
    if (withAudio) {
      args.push('-c:a', 'aac', '-b:a', '96k')
    } else {
      args.push('-an')
    }
    args.push('-movflags', '+faststart', outPath)

    const res = await runBin(ffmpegBin.cmd, args, 120_000)
    if (res.code !== 0 || !existsSync(outPath)) {
      throw new Error(`FFmpeg 截取本地视频失败：${res.stderr.slice(-300)}`)
    }

    const buf = readFileSync(outPath)
    const meta = await probeVideoMeta(ffmpegBin, outPath)
    const mediaUrl = await cacheMediaBuffer({
      kind: 'video',
      buffer: buf,
      mime: 'video/mp4',
      prompt: `本地视频截取 ${startSec}s-${endSec}s`,
      model: 'clip-local-video',
      nodeTitle: opts.nodeTitle || '视图抓取',
    })
    const localPath = resolveCachedMediaLocalPath(mediaUrl) ?? ''

    return {
      mediaUrl,
      localPath,
      durationSec: meta.durationSec || durationSec,
      width: meta.width,
      height: meta.height,
      sizeBytes: buf.length,
      method: 'local-ffmpeg',
      hasAudio: withAudio && meta.hasAudio,
    }
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

/**
 * 能力 3：录制网上视频片段（不下载整片，只取指定十几秒低清片段并落盘到素材目录）
 * 自动三级策略：
 * - Tier 1: 直链 FFmpeg / yt-dlp --download-sections 极速截流（2~5s）
 * - Tier 2: Ego 页面内 <video>.captureStream() + MediaRecorder 录制（干净、支持有声/静音）
 * - Tier 3: Ego CDP 区域录屏兜底（100% 绕开 CORS 跨域限制，纯画面）
 */
export async function recordWebVideo(opts: {
  url: string
  startSec?: number
  durationSec?: number
  endSec?: number
  maxDurationSec?: number
  minHeight?: number
  maxHeight?: number
  withAudio?: boolean
  timeoutMs?: number
  nodeTitle?: string
}): Promise<VideoSegmentResult> {
  const url = opts.url.trim()
  if (!/^https?:\/\//i.test(url)) {
    throw new Error(`请提供合法的 http/https 视频链接：${url.slice(0, 100)}`)
  }

  const ffmpegBin = await resolveFfmpeg()
  if (!ffmpegBin) {
    throw new Error('本机未检测到 FFmpeg，请先安装 FFmpeg 后再录制视频片段')
  }

  // 硬限制：单次最多下载/录制 30 秒，超限直接报错拒绝，不做静默截断
  const maxAllowedSec = Math.min(30, Math.max(5, Math.round(opts.maxDurationSec ?? 30)))
  const rawStart = Math.max(0, Number(opts.startSec) || 0)
  if (opts.endSec != null && Number.isFinite(opts.endSec) && opts.endSec <= rawStart) {
    throw new Error(`参数错误：endSec(${opts.endSec}s) 必须大于 startSec(${rawStart}s)`)
  }
  const requestedDur =
    opts.endSec != null && Number.isFinite(opts.endSec)
      ? opts.endSec - rawStart
      : opts.durationSec != null && Number.isFinite(opts.durationSec)
        ? opts.durationSec
        : Math.min(20, maxAllowedSec)
  if (requestedDur <= 0) {
    throw new Error(`参数错误：下载时长必须大于 0 秒（当前为 ${requestedDur}s）`)
  }
  if (requestedDur > maxAllowedSec) {
    throw new Error(
      `下载区间超限：请求下载 ${requestedDur.toFixed(1)}s（${rawStart}s ~ ${(rawStart + requestedDur).toFixed(1)}s），超过允许的最大下载区间 ${maxAllowedSec}s（硬上限 30s）。请先精读缩小范围，确保下载时长 ≤${maxAllowedSec}s 后重新调用。`,
    )
  }
  const { startSec, durationSec, endSec } = normalizeClipRange({
    startSec: rawStart,
    durationSec: requestedDur,
    defaultDurationSec: Math.min(20, maxAllowedSec),
    maxDurationSec: maxAllowedSec,
  })
  const minHeight = opts.minHeight != null && Number.isFinite(opts.minHeight) && opts.minHeight >= 0
    ? Math.round(opts.minHeight)
    : 720
  const maxHeight = opts.maxHeight != null && Number.isFinite(opts.maxHeight) && opts.maxHeight >= 0
    ? Math.round(opts.maxHeight)
    : 1080
  const scaleArgs = maxHeight > 0 ? ['-vf', `scale=-2:'min(ih,${maxHeight})'`] : []
  const resTag = maxHeight === 0 ? '原画' : `${minHeight}-${maxHeight}p`
  const withAudio = opts.withAudio !== false
  const stage = createMediaTempDir('cf-rec-web-')

  const finalizeMp4 = async (
    mp4Path: string,
    method: VideoSegmentResult['method'],
    hasAudioExpected: boolean,
  ): Promise<VideoSegmentResult> => {
    const buf = readFileSync(mp4Path)
    if (buf.length < 2048) {
      throw new Error(`生成的视频文件异常过小（${buf.length} 字节）`)
    }
    const meta = await probeVideoMeta(ffmpegBin, mp4Path)
    const mediaUrl = await cacheMediaBuffer({
      kind: 'video',
      buffer: buf,
      mime: 'video/mp4',
      prompt: `网页视频录屏 ${startSec}s-${endSec}s (${resTag}) ${url}`,
      model: method,
      nodeTitle: opts.nodeTitle || '视图抓取',
    })
    const localPath = resolveCachedMediaLocalPath(mediaUrl) ?? ''
    return {
      mediaUrl,
      localPath,
      durationSec: meta.durationSec || durationSec,
      width: meta.width,
      height: meta.height,
      sizeBytes: buf.length,
      method,
      hasAudio: hasAudioExpected && meta.hasAudio,
    }
  }

  try {
    // Tier 1A: 直链 MP4/M3U8 直接用 FFmpeg 只截指定区间
    if (!isWebPageVideoUrl(url)) {
      const outPath = join(stage, 'direct.mp4')
      const args = [
        ...ffmpegBin.prefixArgs,
        '-y',
        '-ss',
        String(startSec),
        '-i',
        url,
        '-t',
        String(durationSec),
        ...scaleArgs,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '24',
        '-pix_fmt',
        'yuv420p',
        ...(withAudio ? ['-c:a', 'aac', '-b:a', '96k'] : ['-an']),
        '-movflags',
        '+faststart',
        outPath,
      ]
      const res = await runBin(ffmpegBin.cmd, args, 45_000)
      if (res.code === 0 && existsSync(outPath) && statSync(outPath).size > 2048) {
        return await finalizeMp4(outPath, 'direct-ffmpeg', withAudio)
      }
    }

    // Tier 1B: 尝试 yt-dlp --download-sections 按画质范围极速截段（超时短，失败立刻降级 Ego）
    const ytDlp = await resolveYtDlp()
    if (ytDlp) {
      const ytOutTemplate = join(stage, 'yt_clip.%(ext)s')
      const minFilter = minHeight > 0 ? `[height>=${minHeight}]` : ''
      const maxFilter = maxHeight > 0 ? `[height<=${maxHeight}]` : ''
      const rangeFilter = `${minFilter}${maxFilter}`
      const fmt = withAudio
        ? [
            rangeFilter ? `bestvideo${rangeFilter}[ext=mp4]+bestaudio[ext=m4a]` : '',
            rangeFilter ? `best${rangeFilter}[ext=mp4]` : '',
            rangeFilter ? `bestvideo${rangeFilter}+bestaudio` : '',
            maxFilter ? `bestvideo${maxFilter}[ext=mp4]+bestaudio[ext=m4a]` : '',
            maxFilter ? `best${maxFilter}` : '',
            'bestvideo+bestaudio/best',
          ]
            .filter(Boolean)
            .join('/')
        : [
            rangeFilter ? `bestvideo${rangeFilter}[ext=mp4]` : '',
            rangeFilter ? `bestvideo${rangeFilter}` : '',
            maxFilter ? `bestvideo${maxFilter}` : '',
            'bestvideo/best',
          ]
            .filter(Boolean)
            .join('/')
      const ytArgs = [
        ...ytDlp.prefixArgs,
        '--no-playlist',
        '--no-warnings',
        '--download-sections',
        `*${startSec}-${endSec}`,
        '--force-keyframes-at-cuts',
        '-f',
        fmt,
        '--merge-output-format',
        'mp4',
        '-o',
        ytOutTemplate,
        url,
      ]
      try {
        const ytRes = await runBin(ytDlp.cmd, ytArgs, 28_000)
        if (ytRes.code === 0) {
          const produced = readdirSync(stage).find((f) => f.startsWith('yt_clip.') && !f.endsWith('.part'))
          if (produced) {
            const rawPath = join(stage, produced)
            if (statSync(rawPath).size > 2048) {
              // 统一规范化分辨率、音频开关与 faststart
              const normPath = join(stage, 'yt_norm.mp4')
              const normArgs = [
                ...ffmpegBin.prefixArgs,
                '-y',
                '-i',
                rawPath,
                '-t',
                String(durationSec + 0.5),
                ...scaleArgs,
                '-c:v',
                'libx264',
                '-preset',
                'veryfast',
                '-crf',
                '24',
                '-pix_fmt',
                'yuv420p',
                ...(withAudio ? ['-c:a', 'aac', '-b:a', '96k'] : ['-an']),
                '-movflags',
                '+faststart',
                normPath,
              ]
              const nRes = await runBin(ffmpegBin.cmd, normArgs, 45_000)
              if (nRes.code === 0 && existsSync(normPath) && statSync(normPath).size > 2048) {
                return await finalizeMp4(normPath, 'yt-dlp-section', withAudio)
              }
            }
          }
        }
      } catch {
        // yt-dlp 失败或超时，平滑降级到 Ego 浏览器录制
      }
    }

    // Tier 2 & Tier 3: Ego 浏览器内录（优先 captureStream + MediaRecorder，遇跨域自动降级 CDP 区域录屏）
    const webmPath = join(stage, 'ego_rec.webm')
    const framesDir = join(stage, 'cdp_frames')
    const egoTimeoutMs = Math.max(opts.timeoutMs ?? 300_000, (durationSec + 20) * 1000)
    const videoBps =
      maxHeight === 0 || maxHeight >= 1440
        ? 5_500_000
        : maxHeight >= 1080
          ? 3_200_000
          : maxHeight >= 720
            ? 1_800_000
            : 900_000

    const egoScript = `
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
${buildEgoOpenPagePrelude(url)}

const START_SEC = ${startSec};
const DURATION_SEC = ${durationSec};
const WITH_AUDIO = ${JSON.stringify(withAudio)};
const VIDEO_BPS = ${videoBps};
const WEBM_PATH = ${JSON.stringify(webmPath)};
const FRAMES_DIR = ${JSON.stringify(framesDir)};

const { page } = await openTargetPage();
const meta = await waitForMainVideo(page, 18_000);
if (!meta) {
  throw new Error('未在页面中检测到可播放的 <video> 元素（请确认页面可正常播放视频）');
}

// Tier 2: 尝试页面内 <video>.captureStream() + MediaRecorder
const mrResult = await page.evaluate(async ({ startSec, durationSec, withAudio, videoBps }) => {
  const collectVideos = (root, out = []) => {
    if (!root) return out;
    for (const v of root.querySelectorAll('video')) out.push(v);
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) collectVideos(el.shadowRoot, out);
    }
    return out;
  };
  const vids = collectVideos(document);
  let best = null;
  let bestArea = -1;
  for (const v of vids) {
    const r = v.getBoundingClientRect();
    const area = Math.max(0, r.width) * Math.max(0, r.height);
    if (v.readyState >= 1 && area >= bestArea) { bestArea = area; best = v; }
  }
  if (!best) return { ok: false, reason: 'no-video' };
  const captureFn = best.captureStream || best.mozCaptureStream;
  if (typeof captureFn !== 'function' || typeof MediaRecorder === 'undefined') {
    return { ok: false, reason: 'unsupported' };
  }

  try {
    best.muted = !withAudio;
    if (withAudio) { try { best.volume = 1; } catch {} }
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; best.removeEventListener('seeked', finish); resolve(); } };
      best.addEventListener('seeked', finish, { once: true });
      try { best.currentTime = startSec; } catch { finish(); }
      setTimeout(finish, 3000);
    });
    try { await best.play(); } catch {
      best.muted = true;
      await best.play().catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 250));

    const rawStream = captureFn.call(best);
    const tracks = withAudio ? rawStream.getTracks() : rawStream.getVideoTracks();
    if (!tracks || tracks.length === 0) return { ok: false, reason: 'no-tracks' };
    const stream = new MediaStream(tracks);

    const mimeCandidates = [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: videoBps,
    });

    const chunks = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const stopped = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = (e) => reject(e?.error || new Error('MediaRecorder error'));
    });

    recorder.start(500);
    await new Promise((r) => setTimeout(r, Math.round(durationSec * 1000)));
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    try { best.pause(); } catch {}

    const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
    if (blob.size < 4096) return { ok: false, reason: 'empty-blob' };

    const ab = await blob.arrayBuffer();
    const bytes = new Uint8Array(ab);
    let binary = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return {
      ok: true,
      base64: btoa(binary),
      bytes: blob.size,
      hasAudio: withAudio && rawStream.getAudioTracks().length > 0,
    };
  } catch (err) {
    return { ok: false, reason: String(err?.message || err) };
  }
}, { startSec: START_SEC, durationSec: DURATION_SEC, withAudio: WITH_AUDIO, videoBps: VIDEO_BPS });

if (mrResult && mrResult.ok && mrResult.base64) {
  writeFileSync(WEBM_PATH, Buffer.from(mrResult.base64, 'base64'));
  console.log('__EGO_REC_JSON__' + JSON.stringify({
    mode: 'mediarecorder',
    hasAudio: Boolean(mrResult.hasAudio),
  }));
} else {
  // Tier 3: CDP 区域录屏兜底（无视跨域限制，纯画面）
  mkdirSync(FRAMES_DIR, { recursive: true });
  const prep = await page.evaluate(async (startSec) => {
    const v = document.querySelector('video');
    if (!v) return null;
    v.muted = true;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; v.removeEventListener('seeked', finish); resolve(); } };
      v.addEventListener('seeked', finish, { once: true });
      try { v.currentTime = startSec; } catch { finish(); }
      setTimeout(finish, 3000);
    });
    try { v.scrollIntoView({ block: 'center', inline: 'center' }); } catch {}
    await v.play().catch(() => {});
    const r = v.getBoundingClientRect();
    return {
      x: Math.max(0, Math.floor(r.left)),
      y: Math.max(0, Math.floor(r.top)),
      width: Math.max(16, Math.floor(r.width)),
      height: Math.max(16, Math.floor(r.height)),
    };
  }, START_SEC);
  const clip = prep || meta.rect;
  const startedAt = Date.now();
  const targetMs = Math.round(DURATION_SEC * 1000);
  let idx = 0;
  while (Date.now() - startedAt < targetMs) {
    const t0 = Date.now();
    const shot = await page.cdp('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 75,
      clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 1 },
    });
    if (shot && shot.data) {
      idx += 1;
      writeFileSync(join(FRAMES_DIR, 'f_' + String(idx).padStart(5, '0') + '.jpg'), Buffer.from(shot.data, 'base64'));
    }
    const elapsed = Date.now() - t0;
    if (elapsed < 100) await page.waitForTimeout(100 - elapsed);
  }
  const actualSec = Math.max(1, (Date.now() - startedAt) / 1000);
  await page.evaluate(() => { const v = document.querySelector('video'); if (v) try { v.pause(); } catch {} }).catch(() => {});
  console.log('__EGO_REC_JSON__' + JSON.stringify({
    mode: 'cdp-screencast',
    frameCount: idx,
    actualSec: Number(actualSec.toFixed(2)),
    fallbackReason: mrResult?.reason || 'mediarecorder-unavailable',
    hasAudio: false,
  }));
}
`

    const egoRes = await runEgoNodeScript(egoScript, egoTimeoutMs)
    const recInfo = parseJsonMarker<{
      mode: 'mediarecorder' | 'cdp-screencast'
      hasAudio?: boolean
      frameCount?: number
      actualSec?: number
      fallbackReason?: string
    }>(egoRes.stdout, '__EGO_REC_JSON__')

    if (!egoRes.ok || !recInfo) {
      throw new Error(`Ego 录制网上视频失败：${(egoRes.stderr || egoRes.stdout).slice(-400)}`)
    }

    const finalMp4 = join(stage, 'ego_final.mp4')
    if (recInfo.mode === 'mediarecorder' && existsSync(webmPath)) {
      const convArgs = [
        ...ffmpegBin.prefixArgs,
        '-y',
        '-i',
        webmPath,
        ...scaleArgs,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '24',
        '-pix_fmt',
        'yuv420p',
        ...(withAudio && recInfo.hasAudio ? ['-c:a', 'aac', '-b:a', '96k'] : ['-an']),
        '-movflags',
        '+faststart',
        finalMp4,
      ]
      const convRes = await runBin(ffmpegBin.cmd, convArgs, 60_000)
      if (convRes.code !== 0 || !existsSync(finalMp4)) {
        throw new Error(`录制结果转 MP4 失败：${convRes.stderr.slice(-300)}`)
      }
      return await finalizeMp4(finalMp4, 'ego-mediarecorder', Boolean(withAudio && recInfo.hasAudio))
    }

    // Tier 3: 把 CDP 序列帧按真实帧率合成流畅 MP4
    const frameCount = recInfo.frameCount ?? 0
    if (frameCount < 2 || !existsSync(framesDir)) {
      throw new Error('CDP 区域录屏未捕获到足够画面帧')
    }
    const actualSec = Math.max(1, recInfo.actualSec ?? durationSec)
    const achievedFps = Math.max(2, Math.min(20, frameCount / actualSec))
    const cdpArgs = [
      ...ffmpegBin.prefixArgs,
      '-y',
      '-framerate',
      achievedFps.toFixed(2),
      '-i',
      join(framesDir, 'f_%05d.jpg'),
      ...scaleArgs,
      '-r',
      '24',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '24',
      '-pix_fmt',
      'yuv420p',
      '-an',
      '-movflags',
      '+faststart',
      finalMp4,
    ]
    const cdpRes = await runBin(ffmpegBin.cmd, cdpArgs, 60_000)
    if (cdpRes.code !== 0 || !existsSync(finalMp4)) {
      throw new Error(`CDP 录屏合成 MP4 失败：${cdpRes.stderr.slice(-300)}`)
    }
    return await finalizeMp4(finalMp4, 'ego-cdp-screencast', false)
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}
