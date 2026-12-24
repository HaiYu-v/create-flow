import { execFile, spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { extname, join } from 'node:path'
import { connect as tlsConnect } from 'node:tls'
import { promisify } from 'node:util'
import { resolveFfmpeg } from '../../runners/videoDownloadRunner'
import { resolveCredential } from '../../storage/credentials'
import { createMediaTempDir, resolveCachedMediaLocalPath } from '../../storage/mediaCache'
import type { AutoExecuteResult, ExecutorContext, NodeExecutor } from '../llmClient'
import { paramStr } from '../llmClient'

export type JevMode = 'noul' | 'choice' | 'score' | 'multi'

export interface ChoiceOption {
  key: string
  description: string
}

export interface JevMultiQuestion {
  key: string
  label?: string
  type: 'noul' | 'choice' | 'score'
  instructions: string
  threshold?: number
  maxScore?: number
  minScore?: number
  weight?: number
  required?: boolean
  criteria?: ChoiceOption[]
  levels?: string[]
  passValues?: string[]
}

export interface JevDimensionResult {
  key: string
  label: string
  type: 'noul' | 'choice' | 'score'
  weight: number
  required: boolean
  passed: boolean
  winner: string
  score100: number
  probability?: number
  threshold?: number
  expectedScore?: number
  maxScore?: number
  minScore?: number
  confidence?: number
  probabilities?: Record<string, number>
  reason?: string
}

export interface JevSingleResult {
  mode: JevMode
  passed: boolean
  winner: string
  label: string
  /** 统一归一化百分制分值（0~100），便于排序与对比 */
  score100: number
  probability?: number
  threshold?: number
  /** 打分模式下的连续期望分（1 ~ maxScore） */
  expectedScore?: number
  maxScore?: number
  minScore?: number
  confidence?: number
  probabilities?: Record<string, number>
  dimensions?: JevDimensionResult[]
  passedDimensions?: number
  totalDimensions?: number
  mediaCount: number
  model: string
  usage?: Record<string, unknown>
  raw?: unknown
}

export interface JevEvalOptions {
  endpoint: string
  model: string
  apiKey: string
  mode: JevMode
  instructions?: string
  threshold?: number
  maxScore?: number
  minScore?: number
  topK?: number
  choiceOptions?: ChoiceOption[]
  scoreLevels?: string[]
  multiQuestions?: JevMultiQuestion[]
  mediaField?: string
  timeoutSec?: number
}

interface InlineMediaPart {
  mimeType: string
  base64: string
  source: string
  kind: 'image' | 'video-grid' | 'corner-grid'
  localPath?: string
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|m4v|avi|flv)$/i
const MAX_MEDIA_BYTES = 15 * 1024 * 1024
const DEFAULT_MEDIA_KEYS = [
  'image',
  'imageUrl',
  'image_url',
  'img',
  'video',
  'videoUrl',
  'video_url',
  'media',
  'mediaUrl',
  'media_url',
  'filePath',
  'filepath',
  'path',
  'file',
  'thumbnail',
  'cover',
  'src',
  '预览',
  '预览图',
  '图片',
  '视频',
  '文件路径',
  '素材路径',
  '封面',
]

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function resolveJevApiKey(apiKeyEnv: string, legacyRawInput: string): string {
  const envKey = apiKeyEnv.trim()
  if (envKey) {
    const secret = resolveCredential(envKey)
    if (secret) return secret
  }
  const trimmed = legacyRawInput.trim()
  if (trimmed) {
    const refMatch = /^\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}$/.exec(trimmed)
    if (refMatch) {
      const secret = resolveCredential(refMatch[1])
      if (secret) return secret
    } else {
      return resolveCredential(trimmed) ?? trimmed
    }
  }
  const fallback =
    resolveCredential('GEMINI_DECISION_API_KEY') ??
    resolveCredential('TYPESAFE_API_KEY') ??
    resolveCredential('JEV_API_KEY')
  if (!fallback) {
    throw new Error('未配置 Jev API Key，请前往「设置 → 模型 → Jev 判断」填写密钥')
  }
  return fallback
}

function isGeminiDecisionsEndpoint(endpoint: string, model: string): boolean {
  const lowerUrl = endpoint.toLowerCase()
  const lowerModel = model.toLowerCase()
  return (
    lowerUrl.includes('googleapis.com') ||
    lowerUrl.includes('/decisions') ||
    lowerModel.startsWith('gemini-decision')
  )
}

export function parseChoiceOptions(raw: string): ChoiceOption[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const out: ChoiceOption[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const key = String((item as { key?: unknown }).key ?? '').trim()
      if (!key || seen.has(key)) continue
      seen.add(key)
      const description = String((item as { description?: unknown }).description ?? '').trim()
      out.push({ key, description: description || key })
    }
    return out
  } catch {
    return []
  }
}

export function parseScoreLevels(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const out: string[] = []
    for (const item of parsed) {
      const lvl = String(item ?? '').trim()
      if (!lvl || seen.has(lvl)) continue
      seen.add(lvl)
      out.push(lvl)
    }
    return out
  } catch {
    return []
  }
}

export function parseMultiQuestions(raw: string): JevMultiQuestion[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const out: JevMultiQuestion[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const key = String(obj.key ?? '').trim()
      const instructions = String(obj.instructions ?? '').trim()
      if (!key || !instructions || seen.has(key)) continue
      seen.add(key)
      const rawType = String(obj.type ?? 'noul').toLowerCase()
      const type: 'noul' | 'choice' | 'score' =
        rawType === 'choice' || rawType === 'score' ? rawType : 'noul'
      const label = String(obj.label ?? '').trim() || key
      const thresholdNum = Number(obj.threshold)
      const threshold = Number.isFinite(thresholdNum)
        ? Math.max(0, Math.min(1, thresholdNum))
        : undefined
      const minScoreNum = Number(obj.minScore)
      const minScore = Number.isFinite(minScoreNum) && minScoreNum >= 0 ? minScoreNum : undefined
      const maxScoreNum = Number(obj.maxScore)
      const maxScore = Number.isFinite(maxScoreNum) && maxScoreNum >= 2 ? maxScoreNum : undefined
      const weightNum = Number(obj.weight)
      const weight = Number.isFinite(weightNum) && weightNum > 0 ? weightNum : 1
      const required = obj.required === false ? false : true
      const criteria = Array.isArray(obj.criteria)
        ? obj.criteria
            .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
            .map((c) => ({
              key: String(c.key ?? '').trim(),
              description: String(c.description ?? '').trim() || String(c.key ?? '').trim(),
            }))
            .filter((c) => Boolean(c.key))
        : undefined
      const levels = Array.isArray(obj.levels)
        ? obj.levels.map((l) => String(l ?? '').trim()).filter(Boolean)
        : undefined
      const passValues = Array.isArray(obj.passValues)
        ? obj.passValues.map((v) => String(v ?? '').trim()).filter(Boolean)
        : undefined
      out.push({
        key,
        label,
        type,
        instructions,
        ...(threshold !== undefined ? { threshold } : {}),
        ...(maxScore !== undefined ? { maxScore } : {}),
        ...(minScore !== undefined ? { minScore } : {}),
        weight,
        required,
        ...(criteria && criteria.length >= 2 ? { criteria } : {}),
        ...(levels && levels.length >= 2 ? { levels } : {}),
        ...(passValues && passValues.length > 0 ? { passValues } : {}),
      })
    }
    return out
  } catch {
    return []
  }
}

function parseStatePayload(rawText: string): unknown {
  const trimmed = rawText.trim()
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return rawText
    }
  }
  return rawText
}

function inferImageMime(filePathOrUrl: string, headerMime?: string | null): string {
  const cleanHeader = (headerMime ?? '').split(';')[0].trim().toLowerCase()
  if (cleanHeader.startsWith('image/')) return cleanHeader
  const clean = filePathOrUrl.split('?')[0].toLowerCase()
  const ext = extname(clean)
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.bmp') return 'image/bmp'
  if (ext === '.avif') return 'image/avif'
  return 'image/jpeg'
}

function isLikelyImageRef(raw: string): boolean {
  const s = raw.trim()
  if (!s) return false
  if (/^data:image\//i.test(s)) return true
  const clean = s.split('?')[0]
  return IMAGE_EXT_RE.test(clean)
}

function isLikelyVideoRef(raw: string): boolean {
  const s = raw.trim()
  if (!s) return false
  if (/^data:video\//i.test(s)) return true
  const clean = s.split('?')[0]
  return VIDEO_EXT_RE.test(clean)
}

function runFfmpegBin(cmd: string, args: string[], timeoutMs = 45_000): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        reject(new Error('FFmpeg 抽帧超时'))
      }
    }, timeoutMs)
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
        resolve(code ?? 1)
      }
    })
  })
}

/** 用 FFmpeg 把视频均匀抽取 4 帧并拼成 2×2 缩略图，便于 Jev 一次看清视频画面质量 */
async function extractVideoPreviewFrame(localVideoPath: string): Promise<InlineMediaPart | null> {
  const ffmpeg = await resolveFfmpeg()
  if (!ffmpeg) return null

  const tmpDir = createMediaTempDir('jev-vframe')
  const gridPath = join(tmpDir, 'grid.jpg')
  const singlePath = join(tmpDir, 'single.jpg')
  try {
    const gridArgs = [
      ...ffmpeg.prefixArgs,
      '-y',
      '-i',
      localVideoPath,
      '-vf',
      'thumbnail=n=30,scale=480:-2:force_original_aspect_ratio=decrease,tile=2x2',
      '-frames:v',
      '1',
      '-q:v',
      '4',
      gridPath,
    ]
    const code = await runFfmpegBin(ffmpeg.cmd, gridArgs).catch(() => 1)
    if (code === 0 && existsSync(gridPath) && statSync(gridPath).size > 0) {
      const buf = readFileSync(gridPath)
      return {
        mimeType: 'image/jpeg',
        base64: buf.toString('base64'),
        source: localVideoPath,
        kind: 'video-grid',
      }
    }

    const singleArgs = [
      ...ffmpeg.prefixArgs,
      '-y',
      '-i',
      localVideoPath,
      '-vf',
      'scale=960:-2:force_original_aspect_ratio=decrease',
      '-frames:v',
      '1',
      '-q:v',
      '4',
      singlePath,
    ]
    const singleCode = await runFfmpegBin(ffmpeg.cmd, singleArgs).catch(() => 1)
    if (singleCode === 0 && existsSync(singlePath) && statSync(singlePath).size > 0) {
      const buf = readFileSync(singlePath)
      return {
        mimeType: 'image/jpeg',
        base64: buf.toString('base64'),
        source: localVideoPath,
        kind: 'video-grid',
      }
    }
    return null
  } finally {
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

/**
 * 将本地图片的四个角落（左上/右上/左下/右下各 35%×35%）拼成 2×2 局部放大图，
 * 让视觉模型一眼看清角落水印、台标、LOGO 与半透明文字，避免整图缩放后漏检。
 */
async function buildCornerCloseupGrid(localImagePath: string): Promise<InlineMediaPart | null> {
  const ffmpeg = await resolveFfmpeg().catch(() => null)
  if (!ffmpeg) return null
  const tmpDir = createMediaTempDir('jev-corners-')
  const gridPath = join(tmpDir, 'corners.jpg')
  try {
    const filter = [
      'split=4[tl][tr][bl][br]',
      '[tl]crop=iw*0.35:ih*0.35:0:0,scale=480:360:force_original_aspect_ratio=decrease,pad=480:360:(ow-iw)/2:(oh-ih)/2:black[c1]',
      '[tr]crop=iw*0.35:ih*0.35:iw*0.65:0,scale=480:360:force_original_aspect_ratio=decrease,pad=480:360:(ow-iw)/2:(oh-ih)/2:black[c2]',
      '[bl]crop=iw*0.35:ih*0.35:0:ih*0.65,scale=480:360:force_original_aspect_ratio=decrease,pad=480:360:(ow-iw)/2:(oh-ih)/2:black[c3]',
      '[br]crop=iw*0.35:ih*0.35:iw*0.65:ih*0.65,scale=480:360:force_original_aspect_ratio=decrease,pad=480:360:(ow-iw)/2:(oh-ih)/2:black[c4]',
      '[c1][c2]hstack=inputs=2[top]',
      '[c3][c4]hstack=inputs=2[bot]',
      '[top][bot]vstack=inputs=2',
    ].join(';')
    const args = [
      ...ffmpeg.prefixArgs,
      '-y',
      '-i',
      localImagePath,
      '-filter_complex',
      filter,
      '-frames:v',
      '1',
      '-q:v',
      '3',
      gridPath,
    ]
    const code = await runFfmpegBin(ffmpeg.cmd, args, 15_000).catch(() => 1)
    if (code === 0 && existsSync(gridPath) && statSync(gridPath).size > 0) {
      const buf = readFileSync(gridPath)
      return {
        mimeType: 'image/jpeg',
        base64: buf.toString('base64'),
        source: `${localImagePath}#corners`,
        kind: 'corner-grid',
      }
    }
    return null
  } finally {
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

/** 清洗媒体引用：剥离「文件路径:」「图片：」等标签前缀、反引号/引号或 Markdown 链接包装 */
function normalizeMediaRef(rawRef: string): string {
  let s = rawRef.trim()
  if (!s) return ''
  // 剥离成对反引号/引号/尖括号
  s = s.replace(/^[`"'<（(【\[]+/, '').replace(/[`"'>）)】\]]+$/, '').trim()
  // 提取 Markdown 图片/链接：![alt](path) 或 [text](path)
  const mdMatch = /^!?\[[^\]]*\]\(([^)]+)\)$/.exec(s)
  if (mdMatch?.[1]) {
    s = mdMatch[1].trim().replace(/^[`"']+|[`"']+$/g, '').trim()
  }
  // 已经是干净的协议/路径/存在文件则直接返回
  if (
    /^data:image\//i.test(s) ||
    /^https?:\/\//i.test(s) ||
    /^file:\/\//i.test(s) ||
    /^artifact:\/\//i.test(s) ||
    /^\/api\/media\//i.test(s) ||
    /^\/api\/local-file\?/i.test(s) ||
    /^[A-Za-z]:[\\/]/.test(s)
  ) {
    return s
  }
  if (existsSync(s)) return s
  // 剥离类似「文件路径:E:\...」「图片：https://...」「素材: /api/media/...」的前缀说明
  const embeddedMatch =
    /(?:^|[:：\s])((?:data:image\/[^\s]+|https?:\/\/[^\s]+|file:\/\/[^\s]+|artifact:\/\/[^\s]+|\/api\/media\/[^\s]+|\/api\/local-file\?[^\s]+|[A-Za-z]:[\\/][^\r\n]+))/i.exec(
      s,
    )
  if (embeddedMatch?.[1]) {
    return embeddedMatch[1].trim().replace(/[`"'>）)】\]，。；;]+$/, '').trim()
  }
  return s
}

function resolveAnyLocalMediaPath(rawRef: string): string | null {
  const trimmed = normalizeMediaRef(rawRef)
  if (!trimmed) return null
  const cached = resolveCachedMediaLocalPath(trimmed)
  if (cached && existsSync(cached)) return cached
  // 支持 /api/local-file?path=... 或 http://127.0.0.1:xxxx/api/local-file?path=...
  const localFileMatch = /\/api\/local-file\?[^#]*\bpath=([^&#]+)/i.exec(trimmed)
  if (localFileMatch?.[1]) {
    try {
      const decoded = decodeURIComponent(localFileMatch[1])
      if (decoded && existsSync(decoded)) return decoded
    } catch {
      /* ignore */
    }
  }
  // 支持 file:///E:/... 或 file:///path/...
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const decoded = decodeURIComponent(trimmed.replace(/^file:\/\/\/?/i, ''))
      const winPath = /^[A-Za-z]:/.test(decoded) ? decoded : `/${decoded}`
      if (existsSync(winPath)) return winPath
    } catch {
      /* ignore */
    }
  }
  if (existsSync(trimmed)) return trimmed
  return null
}

async function loadSingleMediaRef(rawRef: string): Promise<InlineMediaPart | null> {
  const trimmed = normalizeMediaRef(rawRef)
  if (!trimmed) return null

  const dataMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i.exec(trimmed)
  if (dataMatch) {
    return {
      mimeType: dataMatch[1].toLowerCase(),
      base64: dataMatch[2].trim(),
      source: 'data-url',
      kind: 'image',
    }
  }

  const localPath = resolveAnyLocalMediaPath(trimmed)
  if (localPath && existsSync(localPath)) {
    const stat = statSync(localPath)
    if (!stat.isFile()) return null
    if (isLikelyVideoRef(localPath)) {
      return await extractVideoPreviewFrame(localPath)
    }
    if (
      isLikelyImageRef(localPath) ||
      trimmed.startsWith('artifact://') ||
      trimmed.startsWith('/api/media/') ||
      trimmed.includes('/api/local-file')
    ) {
      if (stat.size > MAX_MEDIA_BYTES) {
        throw new Error(`图片文件过大（${Math.round(stat.size / 1024 / 1024)}MB > 15MB）：${localPath}`)
      }
      const buf = readFileSync(localPath)
      return {
        mimeType: inferImageMime(localPath),
        base64: buf.toString('base64'),
        source: localPath,
        kind: 'image',
        localPath,
      }
    }
  }

  if (/^https?:\/\//i.test(trimmed) && !isLikelyVideoRef(trimmed)) {
    try {
      const res = await fetch(trimmed, {
        signal: AbortSignal.timeout(15_000),
        headers: { 'User-Agent': 'CreateFlow-Jev/1.0' },
      })
      if (!res.ok) return null
      const ct = (res.headers.get('content-type') ?? '').toLowerCase()
      if (!ct.startsWith('image/') && !isLikelyImageRef(trimmed)) return null
      const arrBuf = await res.arrayBuffer()
      if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_MEDIA_BYTES) return null
      const mimeType = inferImageMime(trimmed, res.headers.get('content-type'))
      return {
        mimeType,
        base64: Buffer.from(arrBuf).toString('base64'),
        source: trimmed,
        kind: 'image',
      }
    } catch {
      return null
    }
  }

  return null
}

function collectMediaRefsFromPayload(
  rawText: string,
  parsed: unknown,
  mediaField?: string,
  extraMediaRefs?: string[],
): { mediaRefs: string[]; textContext: string } {
  const refs: string[] = []
  const seen = new Set<string>()
  const pushRef = (val: unknown) => {
    if (typeof val !== 'string') return
    const s = normalizeMediaRef(val)
    if (!s || seen.has(s)) return
    if (
      isLikelyImageRef(s) ||
      isLikelyVideoRef(s) ||
      s.startsWith('artifact://') ||
      s.startsWith('/api/media/') ||
      s.includes('/api/local-file?path=') ||
      /^file:\/\//i.test(s) ||
      existsSync(s)
    ) {
      seen.add(s)
      refs.push(s)
    }
  }

  if (Array.isArray(extraMediaRefs)) {
    for (const r of extraMediaRefs) pushRef(r)
  }

  const trimmed = rawText.trim()
  if (typeof parsed === 'string') {
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    const nonMediaLines: string[] = []
    for (const line of lines) {
      const before = refs.length
      pushRef(line)
      if (refs.length === before) nonMediaLines.push(line)
    }
    return {
      mediaRefs: refs,
      textContext: nonMediaLines.join('\n').trim(),
    }
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>
    const candidateKeys = [
      ...(mediaField
        ? mediaField
            .split(/[,\s]+/)
            .map((k) => k.trim())
            .filter(Boolean)
        : []),
      ...DEFAULT_MEDIA_KEYS,
    ]
    for (const key of candidateKeys) {
      const v = obj[key]
      if (typeof v === 'string') {
        pushRef(v)
      } else if (Array.isArray(v)) {
        for (const item of v) pushRef(item)
      }
    }
    // 兜底扫描对象的全部其他字符串字段（防止自定义列如 abs / url / 素材 等未命中默认键名导致无图送检）
    for (const [k, v] of Object.entries(obj)) {
      if (k === '_jev') continue
      if (typeof v === 'string') {
        pushRef(v)
      } else if (Array.isArray(v)) {
        for (const item of v) pushRef(item)
      }
    }
    const metaCopy: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string' && v.startsWith('data:') && v.length > 200) continue
      metaCopy[k] = v
    }
    return {
      mediaRefs: refs,
      textContext: JSON.stringify(metaCopy, null, 2),
    }
  }

  return { mediaRefs: refs, textContext: trimmed }
}

function extractApiError(status: number, rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: unknown
      message?: unknown
      detail?: unknown
    }
    const toReadable = (v: unknown): string => {
      if (typeof v === 'string') return v.trim()
      if (v && typeof v === 'object') {
        const obj = v as { message?: unknown; error?: unknown }
        if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim()
        if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim()
        try {
          return JSON.stringify(v).slice(0, 300)
        } catch {
          return ''
        }
      }
      return ''
    }
    const msg = toReadable(parsed.error) || toReadable(parsed.message) || toReadable(parsed.detail)
    if (msg) return `Jev API 请求失败 (${status})：${msg}`
  } catch {
    /* ignore */
  }
  const snippet = rawBody.trim().slice(0, 260)
  return snippet ? `Jev API 请求失败 (${status})：${snippet}` : `Jev API 请求失败 (HTTP ${status})`
}

function buildQuestionDef(q: JevMultiQuestion): Record<string, unknown> {
  if (q.type === 'choice') {
    const opts = q.criteria ?? []
    if (opts.length < 2) {
      throw new Error(`维度「${q.key}」为单选模式，至少需要 2 个选项`)
    }
    const criteria: Record<string, string> = {}
    for (const opt of opts) {
      criteria[opt.key] = opt.description || opt.key
    }
    return {
      type: 'choice',
      instructions: q.instructions,
      criteria,
    }
  }
  if (q.type === 'score') {
    const lvls = q.levels ?? []
    if (lvls.length < 2) {
      throw new Error(`维度「${q.key}」为打分模式，至少需要 2 个评分档位`)
    }
    return {
      type: 'score',
      instructions: q.instructions,
      criteria: lvls,
    }
  }
  return {
    type: 'noul',
    instructions: q.instructions,
  }
}

/**
 * 从 score 响应计算 0..targetMax 的连续期望分值与 0..100 百分制分值
 * 支持任意自定义满分基准（如 5 / 10 / 21 / 30 / 100）
 */
function computeContinuousScore(
  levels: string[],
  rawScore: unknown,
  probabilities?: Record<string, number>,
  customMaxScore?: number,
): { expectedScore: number; maxScore: number; score100: number; bestLevel: string } {
  const levelCount = Math.max(2, levels.length)
  const targetMax =
    customMaxScore !== undefined && Number.isFinite(customMaxScore) && customMaxScore >= 2
      ? round2(customMaxScore)
      : levelCount

  let ratio = 0
  let bestLevel = levels[0] ?? '1'

  // 1. 优先用概率分布计算精确期望比例（0 ~ 1）
  let usedProbs = false
  if (probabilities && Object.keys(probabilities).length > 0) {
    let weightedSum = 0
    let probSum = 0
    let bestIdx = 0
    let bestProb = -1
    for (let i = 0; i < levels.length; i++) {
      const lvl = levels[i]
      const p = Number(probabilities[lvl] ?? probabilities[String(i)] ?? probabilities[String(i + 1)] ?? 0)
      if (Number.isFinite(p) && p >= 0) {
        weightedSum += p * (i / (levelCount - 1))
        probSum += p
        if (p > bestProb) {
          bestProb = p
          bestIdx = i
        }
      }
    }
    if (probSum > 0.01) {
      ratio = Math.max(0, Math.min(1, weightedSum / probSum))
      bestLevel = levels[bestIdx] ?? String(bestIdx + 1)
      usedProbs = true
    }
  }

  // 2. 其次用 API 返回的数值期望分
  if (!usedProbs && typeof rawScore === 'number' && Number.isFinite(rawScore)) {
    if (rawScore >= 0 && rawScore <= levelCount - 1) {
      ratio = rawScore / (levelCount - 1)
    } else if (rawScore > levelCount - 1 && rawScore <= levelCount) {
      ratio = (rawScore - 1) / (levelCount - 1)
    } else {
      ratio = Math.max(0, Math.min(1, rawScore / targetMax))
    }
    const idx = Math.max(0, Math.min(levelCount - 1, Math.round(ratio * (levelCount - 1))))
    bestLevel = levels[idx] ?? String(idx + 1)
  } else if (!usedProbs) {
    const strVal = String(rawScore ?? '').trim()
    const idx = levels.indexOf(strVal)
    const resolvedIdx = idx >= 0 ? idx : 0
    ratio = resolvedIdx / (levelCount - 1)
    bestLevel = levels[resolvedIdx] ?? strVal
  }

  const score100 = round1(Math.max(0, Math.min(100, ratio * 100)))
  // 若自定义满分与档位数一致（如 5 档 5 分制），保留 1..targetMax 习惯；否则按 0..targetMax 比例缩放
  const expectedScore =
    customMaxScore !== undefined && Math.abs(targetMax - levelCount) > 0.01
      ? round1(ratio * targetMax)
      : round2(1 + ratio * (targetMax - 1))

  return {
    expectedScore,
    maxScore: targetMax,
    score100,
    bestLevel,
  }
}

function evaluateSingleAnswer(
  q: JevMultiQuestion,
  answer: Record<string, unknown>,
  defaultThreshold: number,
  defaultMinScore?: number,
  defaultMaxScore?: number,
): JevDimensionResult {
  const label = q.label || q.key
  const required = q.required !== false
  const weight = typeof q.weight === 'number' && Number.isFinite(q.weight) && q.weight > 0 ? q.weight : 1

  if (q.type === 'noul') {
    const rawProb = answer.noul ?? answer.probability ?? answer.value
    const probability = typeof rawProb === 'number' ? rawProb : Number(rawProb)
    if (!Number.isFinite(probability)) {
      throw new Error(`Jev API 返回维度「${q.key}」缺少 noul 概率值`)
    }
    const th = q.threshold ?? defaultThreshold
    const passed = probability >= th
    return {
      key: q.key,
      label,
      type: 'noul',
      weight,
      required,
      passed,
      winner: passed ? 'pass' : 'fail',
      score100: round1(Math.max(0, Math.min(100, probability * 100))),
      probability,
      threshold: th,
    }
  }

  if (q.type === 'choice') {
    const winner = String(answer.choice ?? answer.winner ?? answer.value ?? '').trim()
    if (!winner) {
      throw new Error(`Jev API 返回维度「${q.key}」缺少 choice 命中选项`)
    }
    const confidence =
      typeof answer.confidence === 'number' && Number.isFinite(answer.confidence)
        ? answer.confidence
        : undefined
    const probabilities =
      answer.probabilities && typeof answer.probabilities === 'object'
        ? (answer.probabilities as Record<string, number>)
        : undefined
    const passList = q.passValues && q.passValues.length > 0 ? q.passValues : undefined
    const lowerWinner = winner.toLowerCase()
    const looksFailedChoice =
      ['no', 'fail', 'reject', 'rejected', 'bad', 'low', 'low_quality', 'watermark', 'has_watermark'].includes(
        lowerWinner,
      ) || /(?:不通过|不合格|有水印|含水印|带水印|淘汰|拒绝|失败)/.test(winner)
    const passed = passList ? passList.includes(winner) : !looksFailedChoice

    let score100: number
    if (passList && probabilities) {
      const passProb = passList.reduce((acc, k) => acc + (Number(probabilities[k]) || 0), 0)
      score100 = round1(Math.max(0, Math.min(100, passProb * 100)))
    } else if (confidence !== undefined) {
      score100 = round1(passed ? confidence * 100 : (1 - confidence) * 100)
    } else {
      score100 = passed ? 100 : 0
    }

    return {
      key: q.key,
      label,
      type: 'choice',
      weight,
      required,
      passed,
      winner,
      score100,
      confidence,
      probabilities,
    }
  }

  // score 模式：连续期望分 + 及格线
  const levels = q.levels ?? []
  const rawScore = answer.score ?? answer.level ?? answer.value
  const confidence =
    typeof answer.confidence === 'number' && Number.isFinite(answer.confidence)
      ? answer.confidence
      : undefined
  const probabilities =
    answer.probabilities && typeof answer.probabilities === 'object'
      ? (answer.probabilities as Record<string, number>)
      : undefined
  if (rawScore === undefined && !probabilities) {
    throw new Error(`Jev API 返回维度「${q.key}」缺少 score 打分结果`)
  }
  const { expectedScore, maxScore, score100, bestLevel } = computeContinuousScore(
    levels,
    rawScore,
    probabilities,
    q.maxScore ?? defaultMaxScore,
  )

  const resolvedMinScore =
    q.minScore !== undefined && Number.isFinite(q.minScore)
      ? q.minScore
      : defaultMinScore !== undefined && Number.isFinite(defaultMinScore)
        ? defaultMinScore
        : round2(1 + (maxScore - 1) * defaultThreshold)

  const passed =
    q.passValues && q.passValues.length > 0
      ? q.passValues.includes(bestLevel) || expectedScore >= resolvedMinScore
      : expectedScore >= resolvedMinScore

  return {
    key: q.key,
    label,
    type: 'score',
    weight,
    required,
    passed,
    winner: passed ? 'pass' : 'fail',
    score100,
    expectedScore,
    maxScore,
    minScore: resolvedMinScore,
    confidence,
    probabilities,
  }
}

/** 执行单条（可含多模态图片/视频抽帧、可含多维度）Jev 判断 */
export async function runJevSingleEvaluation(
  rawInput: string,
  options: JevEvalOptions,
  extraMediaRefs?: string[],
): Promise<JevSingleResult> {
  const {
    endpoint,
    model,
    apiKey,
    mode,
    instructions = '',
    threshold: rawTh = 0.6,
    maxScore,
    minScore,
    choiceOptions = [],
    scoreLevels = [],
    multiQuestions = [],
    mediaField,
    timeoutSec: rawTimeout = 30,
  } = options

  const threshold = Number.isFinite(rawTh) ? Math.max(0, Math.min(1, rawTh)) : 0.6
  const timeoutSec = Math.max(5, Math.min(300, Number(rawTimeout) || 30))

  // 1. 构造 questions 字典
  const questionsPayload: Record<string, Record<string, unknown>> = {}
  let normalizedQuestions: JevMultiQuestion[] = []

  if (mode === 'multi') {
    if (multiQuestions.length === 0) {
      throw new Error('多维判断模式至少需要配置 1 个有效判断维度')
    }
    normalizedQuestions = multiQuestions
    for (const q of multiQuestions) {
      questionsPayload[q.key] = buildQuestionDef(q)
    }
  } else {
    if (!instructions.trim()) {
      throw new Error('请填写判断问题')
    }
    const singleQ: JevMultiQuestion = {
      key: 'decision',
      label: '判断结论',
      type: mode,
      instructions: instructions.trim(),
      threshold,
      ...(maxScore !== undefined ? { maxScore } : {}),
      ...(minScore !== undefined ? { minScore } : {}),
      weight: 1,
      required: true,
      ...(mode === 'choice' ? { criteria: choiceOptions } : {}),
      ...(mode === 'score' ? { levels: scoreLevels } : {}),
    }
    normalizedQuestions = [singleQ]
    questionsPayload.decision = buildQuestionDef(singleQ)
  }

  // 2. 提取多媒体内容（图片 / 视频关键帧宫格 + 文本元信息）
  const parsed = parseStatePayload(rawInput)
  const { mediaRefs, textContext } = collectMediaRefsFromPayload(
    rawInput,
    parsed,
    mediaField,
    extraMediaRefs,
  )

  const mediaParts: InlineMediaPart[] = []
  let mediaLoadError = ''
  for (const ref of mediaRefs.slice(0, 6)) {
    try {
      const loaded = await loadSingleMediaRef(ref)
      if (loaded) mediaParts.push(loaded)
    } catch (err) {
      mediaLoadError = err instanceof Error ? err.message : String(err)
    }
  }

  const makeInputFailedResult = (reason: string): JevSingleResult => ({
    mode,
    passed: false,
    winner: 'fail',
    label: reason,
    score100: 0,
    ...(mode === 'multi'
      ? {
          dimensions: normalizedQuestions.map((q) => ({
            key: q.key,
            label: q.label || q.key,
            type: q.type,
            weight: Number.isFinite(Number(q.weight)) && Number(q.weight) > 0 ? Number(q.weight) : 1,
            required: q.required === true,
            passed: false,
            winner: 'fail',
            score100: 0,
            reason,
          })),
          passedDimensions: 0,
          totalDimensions: normalizedQuestions.length,
        }
      : {}),
    mediaCount: 0,
    model,
  })

  const hasWatermarkCheck = normalizedQuestions.some((q) =>
    /watermark|水印|角标|logo/i.test(`${q.key} ${q.label ?? ''} ${q.instructions}`),
  )

  if (mediaRefs.length > 0 && mediaParts.length === 0) {
    return makeInputFailedResult(
      mediaLoadError || `无法读取待质检的媒体文件（${mediaRefs[0]}），判定未通过`,
    )
  }
  if (!textContext && mediaParts.length === 0) {
    return makeInputFailedResult('待判断内容为空，判定未通过')
  }

  // 当包含水印/角标检测时，为本地图片自动附带「四角 2×2 局部放大图」，让左上/右上/左下/右下水印无处遁形
  if (hasWatermarkCheck && mediaParts.length > 0) {
    const cornerExtras: InlineMediaPart[] = []
    for (const mp of mediaParts) {
      if (mp.kind === 'image' && mp.localPath) {
        const cornerGrid = await buildCornerCloseupGrid(mp.localPath)
        if (cornerGrid) cornerExtras.push(cornerGrid)
      }
    }
    mediaParts.push(...cornerExtras)
  }

  // 3. 拼装请求体
  const isGemini = isGeminiDecisionsEndpoint(endpoint, model)
  let payload: Record<string, unknown>

  if (isGemini) {
    if (mediaParts.length > 0) {
      const inputParts: Array<Record<string, unknown>> = []
      if (textContext) {
        inputParts.push({ type: 'text', text: textContext })
      } else {
        inputParts.push({ type: 'text', text: '请根据附带的视觉素材进行结构化质量评估。' })
      }
      if (hasWatermarkCheck) {
        inputParts.push({
          type: 'text',
          text: '[质检提醒] 请重点逐一检查画面左上角、右上角、左下角、右下角及中央是否存在任何水印、平台LOGO、台标、作者署名、网站域名或半透明文字；只要有明显水印或角标，无水印维度必须判否。',
        })
      }
      for (const mp of mediaParts) {
        if (mp.kind === 'video-grid') {
          inputParts.push({ type: 'text', text: '[以下为视频均匀抽取的关键帧 2x2 拼图]' })
        } else if (mp.kind === 'corner-grid') {
          inputParts.push({
            type: 'text',
            text: '[以下为原图四个角落（左上/右上/左下/右下）的局部放大拼图，请重点检查左上角等角落是否有水印、LOGO或角标文字]',
          })
        }
        inputParts.push({
          type: 'image',
          data: mp.base64,
          mime_type: mp.mimeType,
          resolution: 'high',
        })
      }
      payload = {
        model,
        input: inputParts,
        questions: questionsPayload,
      }
    } else {
      payload = {
        model,
        input: typeof parsed === 'string' ? parsed : JSON.stringify(parsed),
        questions: questionsPayload,
      }
    }
  } else {
    const stateValue =
      mediaParts.length > 0
        ? {
            ...(textContext ? { text: textContext } : {}),
            images: mediaParts.map((mp) => `data:${mp.mimeType};base64,${mp.base64}`),
          }
        : parsed
    payload = {
      model,
      state: stateValue,
      questions: questionsPayload,
    }
  }

  const headers: Record<string, string> = isGemini
    ? {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      }
    : {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      }

  const execFileAsync = promisify(execFile)
  const rawBody = JSON.stringify(payload)
  const formatNetError = (err: unknown): string => {
    if (!(err instanceof Error)) return String(err)
    const cause = (err as Error & { cause?: unknown }).cause
    if (cause && typeof cause === 'object') {
      const c = cause as { code?: unknown; message?: unknown }
      const parts = [
        err.message,
        c.code ? `code=${String(c.code)}` : '',
        c.message && String(c.message) !== err.message ? String(c.message) : '',
      ].filter(Boolean)
      return parts.join(' | ')
    }
    return err.message
  }

  const detectProxyUrl = async (): Promise<string | null> => {
    const envProxy = (
      process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy ||
      ''
    ).trim()
    if (envProxy) return /^https?:\/\//i.test(envProxy) ? envProxy : `http://${envProxy}`
    if (process.platform !== 'win32') return null
    try {
      const { stdout: enableOut } = await execFileAsync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyEnable'],
        { timeout: 2000 },
      )
      if (!/0x1\b/i.test(enableOut)) return null
      const { stdout: serverOut } = await execFileAsync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer'],
        { timeout: 2000 },
      )
      const m = /ProxyServer\s+REG_SZ\s+(\S+)/i.exec(serverOut)
      const rawServer = m?.[1]?.trim() ?? ''
      if (!rawServer) return null
      const httpsPart = rawServer.split(';').find((s) => /^https=/i.test(s))
      const hostPort = httpsPart ? httpsPart.slice(6) : rawServer.includes('=') ? rawServer.split('=')[1] : rawServer
      if (!hostPort) return null
      return /^https?:\/\//i.test(hostPort) ? hostPort : `http://${hostPort}`
    } catch {
      return null
    }
  }

  const postViaProxy = async (proxyUrl: string): Promise<{ ok: boolean; status: number; text: string }> => {
    const target = new URL(endpoint)
    const proxy = new URL(proxyUrl)
    const targetPort = Number(target.port || (target.protocol === 'https:' ? 443 : 80))
    const proxyPort = Number(proxy.port || (proxy.protocol === 'https:' ? 443 : 80))

    return await new Promise((resolve, reject) => {
      let settled = false
      const done = (fn: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        fn()
      }
      const timer = setTimeout(() => {
        done(() => reject(new Error(`代理请求超时（${timeoutSec}s）`)))
      }, timeoutSec * 1000)

      const connectReq = httpRequest({
        host: proxy.hostname,
        port: proxyPort,
        method: 'CONNECT',
        path: `${target.hostname}:${targetPort}`,
      })
      connectReq.on('connect', (connectRes, socket) => {
        if (connectRes.statusCode !== 200) {
          socket.destroy()
          done(() => reject(new Error(`代理 CONNECT 失败：HTTP ${connectRes.statusCode}`)))
          return
        }
        const tlsSocket = tlsConnect({
          socket,
          servername: target.hostname,
        })
        const req = httpsRequest(
          {
            hostname: target.hostname,
            port: targetPort,
            path: `${target.pathname}${target.search}`,
            method: 'POST',
            headers: {
              ...headers,
              'Content-Length': String(Buffer.byteLength(rawBody, 'utf8')),
            },
            createConnection: () => tlsSocket,
          },
          (resp) => {
            const chunks: Buffer[] = []
            resp.on('data', (c: Buffer) => chunks.push(c))
            resp.on('end', () => {
              const status = resp.statusCode ?? 0
              const text = Buffer.concat(chunks).toString('utf8')
              done(() => resolve({ ok: status >= 200 && status < 300, status, text }))
            })
            resp.on('error', (err) => done(() => reject(err)))
          },
        )
        req.on('error', (err) => done(() => reject(err)))
        req.write(rawBody)
        req.end()
      })
      connectReq.on('error', (err) => done(() => reject(err)))
      connectReq.end()
    })
  }

  let status = 0
  let ok = false
  let rawText = ''
  let lastErr: unknown = null

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: rawBody,
        signal: AbortSignal.timeout(timeoutSec * 1000),
      })
      status = res.status
      ok = res.ok
      rawText = await res.text()
      lastErr = null
      if (ok || (status !== 502 && status !== 503 && status !== 504)) break
    } catch (err) {
      lastErr = err
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600))
      }
    }
  }

  // 直连失败时，自动探测环境变量或 Windows 系统代理并通过代理重试一次
  if (lastErr) {
    const proxyUrl = await detectProxyUrl()
    if (proxyUrl) {
      try {
        const proxied = await postViaProxy(proxyUrl)
        status = proxied.status
        ok = proxied.ok
        rawText = proxied.text
        lastErr = null
      } catch (proxyErr) {
        lastErr = new Error(`${formatNetError(lastErr)}；代理(${proxyUrl})重试也失败：${formatNetError(proxyErr)}`)
      }
    }
  }

  if (lastErr) {
    throw new Error(`无法连接 Jev API（${endpoint}）：${formatNetError(lastErr)}`)
  }
  if (!ok) {
    throw new Error(extractApiError(status, rawText))
  }

  let data: {
    model?: string
    usage?: Record<string, unknown>
    usageMetadata?: Record<string, unknown>
    answers?: Record<string, Record<string, unknown>>
  }
  try {
    data = JSON.parse(rawText) as typeof data
  } catch {
    throw new Error(`Jev API 返回非 JSON 响应：${rawText.slice(0, 200)}`)
  }

  const answers = data.answers ?? {}
  if (Object.keys(answers).length === 0) {
    throw new Error('Jev API 返回缺少 answers 判断结果')
  }

  // 4. 解析返回结果
  if (mode === 'multi') {
    const dimensions: JevDimensionResult[] = []
    for (const q of normalizedQuestions) {
      const ans = answers[q.key]
      if (!ans || typeof ans !== 'object') {
        throw new Error(`Jev API 返回缺少维度「${q.key}」的判断结果`)
      }
      dimensions.push(evaluateSingleAnswer(q, ans, threshold))
    }
    const passedDimensions = dimensions.filter((d) => d.passed).length
    const failedRequiredLabels = dimensions.filter((d) => d.required && !d.passed).map((d) => d.label)
    const requiredFailed = failedRequiredLabels.length > 0
    const totalWeight = dimensions.reduce((sum, d) => sum + d.weight, 0) || 1
    const weightedScore100 = round1(
      dimensions.reduce((sum, d) => sum + d.score100 * d.weight, 0) / totalWeight,
    )
    const minScore100 = round1(threshold * 100)
    const passed = !requiredFailed && weightedScore100 >= minScore100
    const failHint = requiredFailed ? `（必过项未过：${failedRequiredLabels.join('、')}）` : ''
    return {
      mode: 'multi',
      passed,
      winner: passed ? 'pass' : 'fail',
      label: passed
        ? `通过 · ${weightedScore100}分 (${passedDimensions}/${dimensions.length})`
        : `未通过${failHint} · ${weightedScore100}分 (${passedDimensions}/${dimensions.length})`,
      score100: weightedScore100,
      probability: round2(weightedScore100 / 100),
      threshold,
      dimensions,
      passedDimensions,
      totalDimensions: dimensions.length,
      mediaCount: mediaParts.length,
      model: data.model ?? model,
      usage: data.usage ?? data.usageMetadata,
      raw: answers,
    }
  }

  const singleQ = normalizedQuestions[0]
  const answer = answers.decision ?? Object.values(answers)[0]
  if (!answer || typeof answer !== 'object') {
    throw new Error('Jev API 返回缺少 answers 判断结果')
  }
  const dim = evaluateSingleAnswer(singleQ, answer, threshold, minScore, maxScore)

  let label = dim.winner
  if (mode === 'noul') {
    label = dim.passed ? '通过' : '未通过'
  } else if (mode === 'score' && dim.expectedScore !== undefined && dim.maxScore !== undefined) {
    label = `${dim.passed ? '通过' : '未通过'} · ${dim.expectedScore}/${dim.maxScore}分`
  }

  return {
    mode,
    passed: dim.passed,
    winner: dim.winner,
    label,
    score100: dim.score100,
    ...(dim.probability !== undefined ? { probability: dim.probability } : {}),
    ...(dim.threshold !== undefined ? { threshold: dim.threshold } : {}),
    ...(dim.expectedScore !== undefined ? { expectedScore: dim.expectedScore } : {}),
    ...(dim.maxScore !== undefined ? { maxScore: dim.maxScore } : {}),
    ...(dim.minScore !== undefined ? { minScore: dim.minScore } : {}),
    ...(dim.confidence !== undefined ? { confidence: dim.confidence } : {}),
    ...(dim.probabilities ? { probabilities: dim.probabilities } : {}),
    mediaCount: mediaParts.length,
    model: data.model ?? model,
    usage: data.usage ?? data.usageMetadata,
    raw: answer,
  }
}

export function readJevOptionsFromStep(step: ExecutorContext['step']): JevEvalOptions {
  const model = paramStr(step, 'jevModel', paramStr(step, 'model', 'gemini-decision-1'))
  let endpoint = paramStr(
    step,
    'jevEndpoint',
    paramStr(step, 'endpoint', 'https://generativelanguage.googleapis.com/v1beta/decisions'),
  )
  // 防止节点旧参数残留的 endpoint 与所选模型协议错配（如 gemini-decision-* 误打到 typesafe.ai 报 403）
  const lowerModel = model.toLowerCase()
  const lowerEp = endpoint.toLowerCase()
  if (lowerModel.startsWith('gemini-decision') && lowerEp.includes('typesafe.ai')) {
    endpoint = 'https://generativelanguage.googleapis.com/v1beta/decisions'
  }
  const apiKey = resolveJevApiKey(
    paramStr(step, 'jevApiKeyEnv', 'GEMINI_DECISION_API_KEY'),
    paramStr(step, 'apiKey', ''),
  )
  const rawMode = paramStr(step, 'mode', 'noul').toLowerCase()
  const mode: JevMode =
    rawMode === 'choice' || rawMode === 'score' || rawMode === 'multi' ? rawMode : 'noul'
  const instructions = paramStr(step, 'instructions', '')
  const rawThreshold = Number(step.params?.threshold ?? 0.6)
  const threshold = Number.isFinite(rawThreshold) ? Math.max(0, Math.min(1, rawThreshold)) : 0.6
  const rawMaxScore = Number(step.params?.maxScore)
  const maxScore = Number.isFinite(rawMaxScore) && rawMaxScore >= 2 ? rawMaxScore : undefined
  const rawMinScore = Number(step.params?.minScore)
  const minScore = Number.isFinite(rawMinScore) && rawMinScore >= 0 ? rawMinScore : undefined
  const rawTopK = Number(step.params?.topK ?? 0)
  const topK = Number.isFinite(rawTopK) && rawTopK > 0 ? Math.round(rawTopK) : 0
  const choiceOptions = parseChoiceOptions(paramStr(step, 'criteriaJson', '[]'))
  const scoreLevels = parseScoreLevels(paramStr(step, 'levelsJson', '[]'))
  const multiQuestions = parseMultiQuestions(paramStr(step, 'questionsJson', '[]'))
  const mediaField = paramStr(step, 'mediaField', '')
  const timeoutSec = Math.max(5, Math.min(300, Number(step.params?.timeoutSec ?? 30) || 30))

  return {
    endpoint,
    model,
    apiKey,
    mode,
    instructions,
    threshold,
    maxScore,
    minScore,
    topK,
    choiceOptions,
    scoreLevels,
    multiQuestions,
    mediaField: mediaField || undefined,
    timeoutSec,
  }
}

export interface JevVerdictRecord {
  passed: boolean
  label: string
  failedRequired: string[]
  keys: string[]
  ts: number
}

const jevVerdictLedger = new Map<string, JevVerdictRecord[]>()

function normalizePathOrUrlKey(raw: string): string[] {
  const s = raw.trim()
  if (!s || s.length > 1000) return []
  const norm = s.replace(/\\/g, '/').toLowerCase()
  const out = [norm]
  const clean = norm.split('?')[0].split('#')[0]
  if (clean && clean !== norm) out.push(clean)
  const lastSlash = clean.lastIndexOf('/')
  if (lastSlash >= 0 && lastSlash < clean.length - 1) {
    const base = clean.slice(lastSlash + 1)
    if (base.length >= 4 && /\.[a-z0-9]{2,5}$/i.test(base)) {
      out.push(`file:${base}`)
    }
  }
  return out
}

/** 从候选对象或文本/媒体路径中提取用于精确关联 Jev 判决结果的指纹键（路径、文件名、标题） */
export function extractJevMatchKeys(item: unknown, extraMediaRefs?: string[]): string[] {
  const keys = new Set<string>()
  const addMedia = (val: string) => {
    for (const k of normalizePathOrUrlKey(val)) keys.add(k)
  }
  if (Array.isArray(extraMediaRefs)) {
    for (const ref of extraMediaRefs) {
      if (typeof ref === 'string' && ref.trim()) addMedia(ref)
    }
  }
  if (typeof item === 'string') {
    addMedia(item)
    const fileMatches = item.match(/(?:artifact:\/\/[^\s"'`<>|]+|[A-Za-z]:[\\/][^\s"'`<>|]+|https?:\/\/[^\s"'`<>|]+|\/api\/[^\s"'`<>|]+)/g)
    if (fileMatches) {
      for (const m of fileMatches) addMedia(m)
    }
    return Array.from(keys)
  }
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    const obj = item as Record<string, unknown>
    for (const [k, v] of Object.entries(obj)) {
      if (k === '_jev') continue
      if (typeof v === 'string' && v.trim()) {
        const trimmed = v.trim()
        const lowerK = k.toLowerCase()
        if (
          DEFAULT_MEDIA_KEYS.some((mk) => mk.toLowerCase() === lowerK) ||
          isLikelyImageRef(trimmed) ||
          isLikelyVideoRef(trimmed) ||
          /^artifact:\/\//i.test(trimmed) ||
          /^https?:\/\//i.test(trimmed) ||
          /^[A-Za-z]:[\\/]/.test(trimmed)
        ) {
          addMedia(trimmed)
        } else if (lowerK === 'title' || lowerK === 'name' || k === '标题' || k === '名称') {
          if (trimmed.length >= 2) keys.add(`title:${trimmed.toLowerCase()}`)
        }
      }
    }
  }
  return Array.from(keys)
}

export function recordJevVerdict(runId: string, record: Omit<JevVerdictRecord, 'ts'>): void {
  if (!runId || record.keys.length === 0) return
  const now = Date.now()
  if (jevVerdictLedger.size > 64) {
    for (const [rid, list] of jevVerdictLedger.entries()) {
      const latest = list[list.length - 1]?.ts ?? 0
      if (now - latest > 10 * 60_000) jevVerdictLedger.delete(rid)
    }
  }
  const list = jevVerdictLedger.get(runId) ?? []
  list.push({ ...record, ts: now })
  jevVerdictLedger.set(runId, list)
}

export function consumeJevVerdicts(runId: string): JevVerdictRecord[] {
  if (!runId) return []
  const list = jevVerdictLedger.get(runId) ?? []
  jevVerdictLedger.delete(runId)
  return list
}

/** 批量并发评估并按 score100 从高到低排序，可选 Top-K 精选 */
export async function runJevBatchEvaluation(
  items: unknown[],
  options: JevEvalOptions,
  concurrency = 3,
): Promise<{
  total: number
  passedCount: number
  failedCount: number
  topK: number
  passedItems: unknown[]
  failedItems: unknown[]
  items: unknown[]
}> {
  const workers = Math.max(1, Math.min(8, Math.min(concurrency, items.length)))
  const results: Array<{ item: unknown; evalResult?: JevSingleResult; error?: string }> = new Array(
    items.length,
  )
  let nextIdx = 0
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (true) {
        const idx = nextIdx++
        if (idx >= items.length) break
        const item = items[idx]
        const itemText = typeof item === 'string' ? item : JSON.stringify(item)
        try {
          const evalResult = await runJevSingleEvaluation(itemText, options)
          results[idx] = { item, evalResult }
        } catch (err) {
          results[idx] = {
            item,
            error: err instanceof Error ? err.message : String(err),
          }
        }
      }
    }),
  )

  interface ScoredEntry {
    enriched: Record<string, unknown>
    passed: boolean
    score100: number
  }

  const passedEntries: ScoredEntry[] = []
  const failedEntries: ScoredEntry[] = []
  let errorCount = 0
  let firstError = ''

  for (const r of results) {
    if (r.error) {
      errorCount += 1
      if (!firstError) firstError = r.error
    }
    const score100 = r.evalResult?.score100 ?? 0
    const jevMeta = r.evalResult
      ? {
          passed: r.evalResult.passed,
          winner: r.evalResult.winner,
          label: r.evalResult.label,
          score100,
          ...(r.evalResult.expectedScore !== undefined
            ? { expectedScore: r.evalResult.expectedScore, maxScore: r.evalResult.maxScore }
            : {}),
          ...(r.evalResult.probability !== undefined ? { probability: r.evalResult.probability } : {}),
          ...(r.evalResult.confidence !== undefined ? { confidence: r.evalResult.confidence } : {}),
          ...(r.evalResult.dimensions ? { dimensions: r.evalResult.dimensions } : {}),
          mediaCount: r.evalResult.mediaCount,
        }
      : {
          passed: false,
          winner: 'error',
          label: '评估失败',
          score100: 0,
          error: r.error,
        }

    const enriched: Record<string, unknown> =
      r.item && typeof r.item === 'object' && !Array.isArray(r.item)
        ? { ...(r.item as Record<string, unknown>), _jev: jevMeta }
        : { value: r.item, _jev: jevMeta }

    if (r.evalResult?.passed) {
      passedEntries.push({ enriched, passed: true, score100 })
    } else {
      failedEntries.push({ enriched, passed: false, score100 })
    }
  }

  if (items.length > 0 && errorCount === items.length) {
    throw new Error(`Jev 批量评估全部失败：${firstError || '未知错误'}`)
  }

  // 按分数从高到低排序
  passedEntries.sort((a, b) => b.score100 - a.score100)
  failedEntries.sort((a, b) => b.score100 - a.score100)

  const topK = options.topK && options.topK > 0 ? options.topK : 0
  let finalPassed = passedEntries
  let finalFailed = failedEntries
  if (topK > 0 && passedEntries.length > topK) {
    finalPassed = passedEntries.slice(0, topK)
    const overflow = passedEntries.slice(topK).map((entry) => {
      const jevObj = (entry.enriched._jev ?? {}) as Record<string, unknown>
      return {
        ...entry,
        enriched: {
          ...entry.enriched,
          _jev: { ...jevObj, droppedByTopK: true },
        },
      }
    })
    finalFailed = [...overflow, ...failedEntries]
  }

  const passedItems = finalPassed.map((e) => e.enriched)
  const failedItems = finalFailed.map((e) => e.enriched)

  return {
    total: items.length,
    passedCount: passedItems.length,
    failedCount: failedItems.length,
    topK,
    passedItems,
    failedItems,
    items: [...passedItems, ...failedItems],
  }
}

export async function executeJevJudge(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
  const options = readJevOptionsFromStep(step)

  const stateText = (
    resolvedInputs.state ??
    Object.values(resolvedInputs).find((v) => typeof v === 'string' && v.trim().length > 0) ??
    ''
  ).trim()

  if (!stateText) {
    throw new Error('待判断内容为空，请连接上游多媒体或文本输入节点')
  }

  // 批量 JSON 数组输入（例如素材预览的 JSON 列表）
  const parsedTop = parseStatePayload(stateText)
  if (Array.isArray(parsedTop) && parsedTop.length > 0) {
    const rawConcurrency = Number(step.params?.concurrency ?? 3)
    const concurrency = Math.max(
      1,
      Math.min(8, Number.isFinite(rawConcurrency) ? Math.round(rawConcurrency) : 3),
    )
    const batch = await runJevBatchEvaluation(parsedTop, options, concurrency)
    const topTag = batch.topK > 0 ? ` · Top ${batch.topK}` : ''
    const summary = {
      mode: options.mode,
      batch: true,
      winner: batch.passedCount > 0 ? 'pass' : 'fail',
      label: `精选 ${batch.passedCount}/${batch.total}${topTag}`,
      passed: batch.passedCount > 0,
      score100: batch.total > 0 ? round1((batch.passedCount / batch.total) * 100) : 0,
      probability: batch.total > 0 ? round2(batch.passedCount / batch.total) : 0,
      ...batch,
    }

    const outputs: Record<string, string> = {
      RESULT: `${batch.passedCount}/${batch.total}`,
      SCORE: String(summary.score100),
      TEXT: `${batch.passedCount}/${batch.total}`,
      JSON: JSON.stringify(summary, null, 2),
    }

    const inactivePorts: string[] = []
    if (batch.passedCount > 0) {
      outputs['jev-branch-pass'] = JSON.stringify(batch.passedItems, null, 2)
    } else {
      inactivePorts.push('jev-branch-pass')
    }
    if (batch.failedCount > 0) {
      outputs['jev-branch-fail'] = JSON.stringify(batch.failedItems, null, 2)
    } else {
      inactivePorts.push('jev-branch-fail')
    }

    return {
      handled: true,
      outputs,
      inactivePorts,
      previewText: outputs.JSON,
      logMessage: `批量质检完成：通过 ${batch.passedCount}/${batch.total}${topTag}（已按分排序）`,
    }
  }

  // 单条判断
  const result = await runJevSingleEvaluation(stateText, options)
  const jsonText = JSON.stringify(result, null, 2)
  const scoreStr =
    options.mode === 'score' && result.expectedScore !== undefined
      ? String(result.expectedScore)
      : String(result.score100)
  const resultStr =
    options.mode === 'choice' ? result.winner : result.passed ? 'true' : 'false'

  const outputs: Record<string, string> = {
    RESULT: resultStr,
    SCORE: scoreStr,
    TEXT: resultStr,
    JSON: jsonText,
  }

  let inactivePorts: string[] = []
  let activePort = ''
  if (options.mode === 'choice') {
    activePort = `jev-branch-${result.winner}`
    inactivePorts = (options.choiceOptions ?? [])
      .map((opt) => opt.key)
      .filter((key) => key !== result.winner)
      .map((key) => `jev-branch-${key}`)
  } else {
    // noul / score / multi 统一走 通过 / 未通过 分支
    activePort = result.passed ? 'jev-branch-pass' : 'jev-branch-fail'
    inactivePorts = [result.passed ? 'jev-branch-fail' : 'jev-branch-pass']
  }
  outputs[activePort] = stateText

  const mediaTag = result.mediaCount > 0 ? ` · ${result.mediaCount} 媒体` : ''
  const logMessage =
    options.mode === 'score' && result.expectedScore !== undefined
      ? `${result.label}（及格线 ${result.minScore ?? '-'}）${mediaTag}`
      : options.mode === 'multi'
        ? `${result.label}${mediaTag}`
        : options.mode === 'noul'
          ? `${result.passed ? '通过' : '未通过'} (${Math.round((result.probability ?? 0) * 100)}% / 阈值 ${Math.round((result.threshold ?? 0.6) * 100)}%)${mediaTag}`
          : result.confidence !== undefined
            ? `命中「${result.winner}」(置信度 ${Math.round(result.confidence * 100)}%)${mediaTag}`
            : `命中「${result.winner}」${mediaTag}`

  return {
    handled: true,
    outputs,
    inactivePorts,
    previewText: jsonText,
    logMessage,
  }
}

export const jevExecutors: Record<string, NodeExecutor> = {
  'jev-judge': executeJevJudge,
}
