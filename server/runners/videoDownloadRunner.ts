import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createMediaTempDir } from '../storage/mediaCache'
import { extname, join } from 'node:path'
import { cacheMediaBuffer } from '../storage/mediaCache'

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface DownloadedVideoResult {
  mediaUrl: string
  sizeBytes: number
  mime: string
  title?: string
  duration?: number
  sourceUrl: string
  method: 'yt-dlp' | 'direct' | 'ffmpeg-hls' | 'bilibili-api'
}

function runProcess(
  cmd: string,
  args: string[],
  timeoutMs = 180_000,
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
      if (stderr.length < 64_000) stderr += String(d)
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

interface ResolvedBinary {
  cmd: string
  prefixArgs: string[]
}

let cachedYtDlp: ResolvedBinary | null | undefined
let cachedFfmpeg: ResolvedBinary | null | undefined

async function tryBinary(cmd: string, prefixArgs: string[], versionFlag: string): Promise<boolean> {
  try {
    const res = await runProcess(cmd, [...prefixArgs, versionFlag], 6000)
    return res.code === 0
  } catch {
    return false
  }
}

export async function resolveYtDlp(): Promise<ResolvedBinary | null> {
  if (cachedYtDlp !== undefined) return cachedYtDlp
  const candidates: ResolvedBinary[] = [
    { cmd: 'yt-dlp', prefixArgs: [] },
    { cmd: 'python', prefixArgs: ['-m', 'yt_dlp'] },
    { cmd: 'python3', prefixArgs: ['-m', 'yt_dlp'] },
    { cmd: 'py', prefixArgs: ['-m', 'yt_dlp'] },
  ]
  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || ''
    const appData = process.env.APPDATA || ''
    for (const root of [join(localApp, 'Programs', 'Python'), join(appData, 'Python')]) {
      if (!root || !existsSync(root)) continue
      try {
        for (const sub of readdirSync(root)) {
          const exe = join(root, sub, 'Scripts', 'yt-dlp.exe')
          if (existsSync(exe)) candidates.unshift({ cmd: exe, prefixArgs: [] })
        }
      } catch {
        /* ignore */
      }
    }
    const wingetLink = join(localApp, 'Microsoft', 'WinGet', 'Links', 'yt-dlp.exe')
    if (existsSync(wingetLink)) candidates.unshift({ cmd: wingetLink, prefixArgs: [] })
  }
  for (const c of candidates) {
    if (await tryBinary(c.cmd, c.prefixArgs, '--version')) {
      cachedYtDlp = c
      return c
    }
  }
  cachedYtDlp = null
  return null
}

export async function resolveFfmpeg(): Promise<ResolvedBinary | null> {
  if (cachedFfmpeg !== undefined) return cachedFfmpeg
  const candidates: ResolvedBinary[] = [{ cmd: 'ffmpeg', prefixArgs: [] }]
  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || ''
    const wingetLink = join(localApp, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe')
    if (existsSync(wingetLink)) candidates.push({ cmd: wingetLink, prefixArgs: [] })
  }
  for (const c of candidates) {
    // ffmpeg 使用单横杠 -version（传 --version 会返回非 0 退出码）
    if (await tryBinary(c.cmd, c.prefixArgs, '-version')) {
      cachedFfmpeg = c
      return c
    }
  }
  cachedFfmpeg = null
  return null
}

function mimeFromExt(ext: string): string {
  const lower = ext.toLowerCase()
  if (lower === '.webm') return 'video/webm'
  if (lower === '.mov') return 'video/quicktime'
  if (lower === '.mkv') return 'video/x-matroska'
  return 'video/mp4'
}

/** 从分享文案或纯链接中提取第一个合法的 http(s) URL（兼容抖音/B站/小红书微信分享口令） */
export function extractFirstVideoUrl(raw: string): string {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return ''
  const m = trimmed.match(/https?:\/\/[^\s"'<>，。！？、）】\]]+/i)
  return m ? m[0].replace(/[.,;!?]+$/, '') : trimmed
}

/** 解析 B站视频链接（支持 bilibili.com/video/BV... 与 b23.tv 短链），直接获取免合并 MP4 直链 */
export async function resolveBilibiliDirectMp4(rawUrl: string): Promise<{
  bvid: string
  cid: number
  title: string
  duration?: number
  mp4Url: string
  sizeBytes?: number
  referer: string
} | null> {
  let targetUrl = extractFirstVideoUrl(rawUrl)
  if (!/(?:bilibili\.com|b23\.tv)/i.test(targetUrl)) return null

  const headers = {
    'User-Agent': BROWSER_UA,
    Referer: 'https://www.bilibili.com',
  }

  // b23.tv 短链先跟随重定向拿到真实 BV 链接
  if (/b23\.tv/i.test(targetUrl)) {
    try {
      const resp = await fetch(targetUrl, {
        redirect: 'follow',
        headers,
        signal: AbortSignal.timeout(10_000),
      })
      if (resp.url) targetUrl = resp.url
    } catch {
      /* ignore */
    }
  }

  const bvMatch = targetUrl.match(/\b(BV[0-9A-Za-z]{10})\b/)
  const avMatch = targetUrl.match(/\bav(\d+)\b/i)
  if (!bvMatch && !avMatch) return null

  const pageMatch = targetUrl.match(/[?&]p=(\d+)/i)
  const pageIdx = pageMatch ? Math.max(1, Number(pageMatch[1])) : 1

  const viewQuery = bvMatch ? `bvid=${encodeURIComponent(bvMatch[1])}` : `aid=${avMatch![1]}`
  const viewResp = await fetch(`https://api.bilibili.com/x/web-interface/view?${viewQuery}`, {
    headers,
    signal: AbortSignal.timeout(12_000),
  })
  if (!viewResp.ok) return null
  const viewJson = (await viewResp.json()) as {
    code?: number
    data?: {
      bvid?: string
      cid?: number
      title?: string
      duration?: number
      pages?: Array<{ page?: number; cid?: number; part?: string }>
    }
  }
  if (viewJson.code !== 0 || !viewJson.data) return null

  const bvid = viewJson.data.bvid || bvMatch?.[1] || ''
  const targetPage = viewJson.data.pages?.find((p) => p.page === pageIdx)
  const cid = targetPage?.cid || viewJson.data.cid
  if (!bvid || !cid) return null

  const playUrl = `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=64&fnval=1&platform=html5&high_quality=1`
  const playResp = await fetch(playUrl, { headers, signal: AbortSignal.timeout(12_000) })
  if (!playResp.ok) return null
  const playJson = (await playResp.json()) as {
    code?: number
    data?: {
      durl?: Array<{ url?: string; size?: number; backup_url?: string[] }>
    }
  }
  const durl = playJson.data?.durl?.[0]
  const mp4Url = durl?.url || durl?.backup_url?.[0]
  if (!mp4Url) return null

  return {
    bvid,
    cid,
    title: viewJson.data.title || bvid,
    duration: viewJson.data.duration,
    mp4Url,
    sizeBytes: durl?.size,
    referer: `https://www.bilibili.com/video/${bvid}`,
  }
}

/** 直接通过 B站公开接口下载免合并 MP4 视频（无需本机安装 yt-dlp 或 FFmpeg） */
export async function downloadBilibiliVideo(opts: {
  url: string
  nodeTitle?: string
}): Promise<DownloadedVideoResult> {
  const resolved = await resolveBilibiliDirectMp4(opts.url)
  if (!resolved) {
    throw new Error('未能通过 B站接口解析出直链 MP4（可能需要登录或链接无效）')
  }
  const res = await downloadDirectVideo({
    videoUrl: resolved.mp4Url,
    referer: resolved.referer,
    title: resolved.title,
    nodeTitle: opts.nodeTitle,
  })
  return {
    ...res,
    title: resolved.title,
    duration: resolved.duration,
    sourceUrl: extractFirstVideoUrl(opts.url),
    method: 'bilibili-api',
  }
}

/** 探测视频链接：检查直链、尝试 B站直链解析 / yt-dlp 元信息解析，并从网页 HTML 提取候选视频流地址 */
export async function inspectVideoUrl(url: string): Promise<{
  url: string
  isDirectVideo: boolean
  isHls: boolean
  hasYtDlp: boolean
  hasFfmpeg: boolean
  bilibiliInfo?: {
    bvid: string
    title: string
    duration?: number
    mp4Url: string
    referer: string
    sizeMB?: number
  }
  ytDlpInfo?: {
    title?: string
    duration?: number
    extractor?: string
    uploader?: string
    formatCount?: number
  }
  ytDlpError?: string
  pageTitle?: string
  candidateUrls: string[]
}> {
  const cleanUrl = extractFirstVideoUrl(url)
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('请输入合法的 http:// 或 https:// 视频链接')
  }

  const [ytDlpBin, ffmpegBin] = await Promise.all([resolveYtDlp(), resolveFfmpeg()])
  const hasYtDlp = Boolean(ytDlpBin)
  const hasFfmpeg = Boolean(ffmpegBin)

  const isHls = /\.m3u8(?:$|\?)/i.test(cleanUrl)
  let isDirectVideo = /\.(mp4|webm|mov|m4v|mkv)(?:$|\?)/i.test(cleanUrl)
  const candidateSet = new Set<string>()
  if (isDirectVideo || isHls) candidateSet.add(cleanUrl)

  let bilibiliInfo:
    | { bvid: string; title: string; duration?: number; mp4Url: string; referer: string; sizeMB?: number }
    | undefined
  if (/(?:bilibili\.com|b23\.tv)/i.test(cleanUrl)) {
    try {
      const bRes = await resolveBilibiliDirectMp4(cleanUrl)
      if (bRes) {
        bilibiliInfo = {
          bvid: bRes.bvid,
          title: bRes.title,
          duration: bRes.duration,
          mp4Url: bRes.mp4Url,
          referer: bRes.referer,
          sizeMB: bRes.sizeBytes ? Number((bRes.sizeBytes / 1024 / 1024).toFixed(2)) : undefined,
        }
        candidateSet.add(bRes.mp4Url)
      }
    } catch {
      /* ignore */
    }
  }

  let ytDlpInfo:
    | { title?: string; duration?: number; extractor?: string; uploader?: string; formatCount?: number }
    | undefined
  let ytDlpError: string | undefined

  if (ytDlpBin && !isDirectVideo) {
    try {
      const res = await runProcess(
        ytDlpBin.cmd,
        [...ytDlpBin.prefixArgs, '--dump-single-json', '--no-warnings', '--no-playlist', '--skip-download', cleanUrl],
        25_000,
      )
      if (res.code === 0 && res.stdout.trim()) {
        const json = JSON.parse(res.stdout.trim()) as {
          title?: string
          duration?: number
          extractor?: string
          uploader?: string
          formats?: unknown[]
          url?: string
        }
        ytDlpInfo = {
          title: json.title,
          duration: json.duration,
          extractor: json.extractor,
          uploader: json.uploader,
          formatCount: Array.isArray(json.formats) ? json.formats.length : undefined,
        }
        if (json.url && /^https?:\/\//i.test(json.url)) {
          candidateSet.add(json.url)
        }
      } else {
        ytDlpError = (res.stderr || res.stdout).trim().slice(0, 300)
      }
    } catch (err) {
      ytDlpError = err instanceof Error ? err.message : String(err)
    }
  }

  let pageTitle: string | undefined
  if (!isDirectVideo && !isHls) {
    try {
      const resp = await fetch(cleanUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(12_000),
      })
      const ct = (resp.headers.get('content-type') || '').toLowerCase()
      if (ct.startsWith('video/')) {
        isDirectVideo = true
        candidateSet.add(resp.url || cleanUrl)
      } else if (ct.includes('text/html') || ct.includes('application/xhtml')) {
        const html = (await resp.text()).slice(0, 300_000)
        const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
        if (titleM) pageTitle = titleM[1].replace(/\s+/g, ' ').trim().slice(0, 120)

        const ogVideoRe = /<meta[^>]+property=["']og:video(?::url|:secure_url)?["'][^>]+content=["']([^"']+)["']/gi
        let m: RegExpExecArray | null
        while ((m = ogVideoRe.exec(html)) !== null) {
          if (/^https?:\/\//i.test(m[1])) candidateSet.add(m[1])
        }
        const mediaRe = /https?:\/\/[^\s"'<>\\]+?\.(?:mp4|m3u8|webm|mov)(?:\?[^\s"'<>\\]*)?/gi
        while ((m = mediaRe.exec(html)) !== null) {
          candidateSet.add(m[0].replace(/\\u002F/gi, '/'))
          if (candidateSet.size >= 12) break
        }
      }
    } catch {
      /* ignore HTML probe failure */
    }
  }

  return {
    url: cleanUrl,
    isDirectVideo,
    isHls,
    hasYtDlp,
    hasFfmpeg,
    ...(bilibiliInfo ? { bilibiliInfo } : {}),
    ...(ytDlpInfo ? { ytDlpInfo } : {}),
    ...(ytDlpError ? { ytDlpError } : {}),
    ...(pageTitle ? { pageTitle } : {}),
    candidateUrls: Array.from(candidateSet).slice(0, 10),
  }
}

/** 使用本机 yt-dlp 下载视频并缓存到本地媒体库 */
export async function downloadVideoWithYtDlp(opts: {
  url: string
  quality?: 'best' | '1080p' | '720p'
  cookiesFromBrowser?: string
  nodeTitle?: string
}): Promise<DownloadedVideoResult> {
  const cleanUrl = extractFirstVideoUrl(opts.url)
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('无效的视频链接')
  }
  const ytDlpBin = await resolveYtDlp()
  if (!ytDlpBin) {
    throw new Error('本机未检测到 yt-dlp，请先安装 yt-dlp 或改用直链/HLS 下载')
  }

  const stage = createMediaTempDir('cf-vdl-')
  try {
    const outTpl = join(stage, 'video.%(ext)s')
    const quality = opts.quality || 'best'
    const formatExpr =
      quality === '720p'
        ? 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/bv*[height<=720]+ba/b[height<=720]/best'
        : quality === '1080p'
          ? 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b[height<=1080]/best'
          : 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/best'

    const args = [
      '--no-playlist',
      '--no-warnings',
      '--merge-output-format',
      'mp4',
      '-f',
      formatExpr,
      '-o',
      outTpl,
      '--print',
      'after_move:%(title)s|||%(duration)s|||%(filepath)s',
    ]
    if (opts.cookiesFromBrowser?.trim()) {
      args.push('--cookies-from-browser', opts.cookiesFromBrowser.trim())
    }
    args.push(cleanUrl)

    const res = await runProcess(ytDlpBin.cmd, [...ytDlpBin.prefixArgs, ...args], 240_000)
    if (res.code !== 0) {
      throw new Error(`yt-dlp 下载失败：${(res.stderr || res.stdout).trim().slice(0, 320)}`)
    }

    let title: string | undefined
    let duration: number | undefined
    let filePath = ''
    const lines = res.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    const metaLine = [...lines].reverse().find((l) => l.includes('|||'))
    if (metaLine) {
      const [t, d, fp] = metaLine.split('|||')
      if (t && t !== 'NA') title = t.trim()
      if (d && Number.isFinite(Number(d))) duration = Number(d)
      if (fp && existsSync(fp.trim())) filePath = fp.trim()
    }
    if (!filePath) {
      const files = readdirSync(stage).filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl'))
      if (files.length === 0) throw new Error('yt-dlp 未输出视频文件')
      files.sort((a, b) => statSync(join(stage, b)).size - statSync(join(stage, a)).size)
      filePath = join(stage, files[0])
    }

    const buffer = readFileSync(filePath)
    if (buffer.byteLength < 1024) {
      throw new Error('下载到的视频文件过小或无效')
    }
    const mime = mimeFromExt(extname(filePath))
    const mediaUrl = await cacheMediaBuffer({
      kind: 'video',
      buffer,
      mime,
      prompt: cleanUrl,
      model: 'yt-dlp',
      nodeTitle: opts.nodeTitle || '视频下载',
    })
    return {
      mediaUrl,
      sizeBytes: buffer.byteLength,
      mime,
      title,
      duration,
      sourceUrl: cleanUrl,
      method: 'yt-dlp',
    }
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

/** 直接下载视频文件直链（MP4/WebM/MOV）并缓存到本地媒体库 */
export async function downloadDirectVideo(opts: {
  videoUrl: string
  referer?: string
  title?: string
  nodeTitle?: string
}): Promise<DownloadedVideoResult> {
  const cleanUrl = extractFirstVideoUrl(opts.videoUrl)
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('无效的视频直链')
  }
  const headers: Record<string, string> = { 'User-Agent': BROWSER_UA }
  if (opts.referer?.trim()) headers.Referer = opts.referer.trim()

  const resp = await fetch(cleanUrl, {
    redirect: 'follow',
    headers,
    signal: AbortSignal.timeout(180_000),
  })
  if (!resp.ok) {
    throw new Error(`直链下载失败：HTTP ${resp.status}`)
  }
  const ct = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (ct.includes('text/html') || ct.includes('application/json')) {
    throw new Error(`目标地址返回的是 ${ct} 而非视频文件，请先解析真实视频流地址`)
  }

  const buffer = Buffer.from(await resp.arrayBuffer())
  if (buffer.byteLength < 1024) {
    throw new Error('下载到的内容过小，不是有效视频')
  }
  const mime = ct.startsWith('video/') ? ct : mimeFromExt(extname(new URL(cleanUrl).pathname) || '.mp4')
  const mediaUrl = await cacheMediaBuffer({
    kind: 'video',
    buffer,
    mime,
    prompt: cleanUrl,
    model: 'direct-download',
    nodeTitle: opts.nodeTitle || '视频下载',
  })
  return {
    mediaUrl,
    sizeBytes: buffer.byteLength,
    mime,
    title: opts.title,
    sourceUrl: cleanUrl,
    method: 'direct',
  }
}

/** 使用本机 FFmpeg 下载并封装 HLS (.m3u8) 视频流为 MP4 */
export async function downloadHlsVideoWithFfmpeg(opts: {
  m3u8Url: string
  referer?: string
  title?: string
  nodeTitle?: string
}): Promise<DownloadedVideoResult> {
  const cleanUrl = extractFirstVideoUrl(opts.m3u8Url)
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('无效的 m3u8 链接')
  }
  const ffmpegBin = await resolveFfmpeg()
  if (!ffmpegBin) {
    throw new Error('本机未检测到 ffmpeg，无法合并 HLS (.m3u8) 视频流')
  }

  const stage = createMediaTempDir('cf-hls-')
  try {
    const outPath = join(stage, 'output.mp4')
    const headerLines = [`User-Agent: ${BROWSER_UA}`]
    if (opts.referer?.trim()) headerLines.push(`Referer: ${opts.referer.trim()}`)

    const args = [
      '-y',
      '-headers',
      `${headerLines.join('\r\n')}\r\n`,
      '-i',
      cleanUrl,
      '-c',
      'copy',
      '-bsf:a',
      'aac_adtstoasc',
      '-movflags',
      '+faststart',
      outPath,
    ]
    const res = await runProcess(ffmpegBin.cmd, [...ffmpegBin.prefixArgs, ...args], 240_000)
    if (res.code !== 0 || !existsSync(outPath)) {
      throw new Error(`FFmpeg 下载 HLS 失败：${res.stderr.trim().slice(-300)}`)
    }
    const buffer = readFileSync(outPath)
    if (buffer.byteLength < 1024) {
      throw new Error('FFmpeg 输出的视频文件为空或损坏')
    }
    const mediaUrl = await cacheMediaBuffer({
      kind: 'video',
      buffer,
      mime: 'video/mp4',
      prompt: cleanUrl,
      model: 'ffmpeg-hls',
      nodeTitle: opts.nodeTitle || '视频下载',
    })
    return {
      mediaUrl,
      sizeBytes: buffer.byteLength,
      mime: 'video/mp4',
      title: opts.title,
      sourceUrl: cleanUrl,
      method: 'ffmpeg-hls',
    }
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}
