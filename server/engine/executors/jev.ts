import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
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
  required?: boolean
  criteria?: ChoiceOption[]
  levels?: string[]
  passValues?: string[]
}

export interface JevDimensionResult {
  key: string
  label: string
  type: 'noul' | 'choice' | 'score'
  required: boolean
  passed: boolean
  winner: string
  probability?: number
  threshold?: number
  expectedScore?: number
  confidence?: number
  probabilities?: Record<string, number>
}

export interface JevSingleResult {
  mode: JevMode
  passed: boolean
  winner: string
  label: string
  probability?: number
  threshold?: number
  expectedScore?: number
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
  kind: 'image' | 'video-grid'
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
]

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
  if (IMAGE_EXT_RE.test(clean)) return true
  return false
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
        reject(new Error('FFmpeg 抽帧超时'))
      }
    }, timeoutMs)
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 16_000) stderr += String(chunk)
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
    // 尝试抽取 4 个代表帧拼成 2x2 宫格（宽度 960px）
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

    // 极短视频兜底：直接截第 1 帧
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

async function loadSingleMediaRef(rawRef: string): Promise<InlineMediaPart | null> {
  const trimmed = rawRef.trim()
  if (!trimmed) return null

  // 1. data:image/...;base64,...
  const dataMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i.exec(trimmed)
  if (dataMatch) {
    return {
      mimeType: dataMatch[1].toLowerCase(),
      base64: dataMatch[2].trim(),
      source: 'data-url',
      kind: 'image',
    }
  }

  // 2. 本地路径或 /api/media/... 缓存路径
  const localPath = resolveCachedMediaLocalPath(trimmed) || (existsSync(trimmed) ? trimmed : null)
  if (localPath && existsSync(localPath)) {
    const stat = statSync(localPath)
    if (!stat.isFile()) return null
    if (isLikelyVideoRef(localPath)) {
      return await extractVideoPreviewFrame(localPath)
    }
    if (isLikelyImageRef(localPath) || trimmed.startsWith('/api/media/')) {
      if (stat.size > MAX_MEDIA_BYTES) {
        throw new Error(`图片文件过大（${Math.round(stat.size / 1024 / 1024)}MB > 15MB）：${localPath}`)
      }
      const buf = readFileSync(localPath)
      return {
        mimeType: inferImageMime(localPath),
        base64: buf.toString('base64'),
        source: localPath,
        kind: 'image',
      }
    }
  }

  // 3. 远程 HTTP(S) 图片链接
  if (/^https?:\/\//i.test(trimmed) && isLikelyImageRef(trimmed)) {
    try {
      const res = await fetch(trimmed, {
        signal: AbortSignal.timeout(15_000),
        headers: { 'User-Agent': 'CreateFlow-Jev/1.0' },
      })
      if (!res.ok) return null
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
    const s = val.trim()
    if (!s || seen.has(s)) return
    if (
      isLikelyImageRef(s) ||
      isLikelyVideoRef(s) ||
      s.startsWith('/api/media/') ||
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
    // 直接传入单路径 / 多行路径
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
    // 保留精简文本元信息（过滤掉超长 base64）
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
      error?: string | { message?: string }
      message?: string
      detail?: string
    }
    const msg =
      (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ??
      parsed.message ??
      parsed.detail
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
      throw new Error(`维度「${q.key}」为打分模式，至少需要 2 个等级`)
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

function evaluateSingleAnswer(
  q: JevMultiQuestion,
  answer: Record<string, unknown>,
  defaultThreshold: number,
): JevDimensionResult {
  const label = q.label || q.key
  const required = q.required !== false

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
      required,
      passed,
      winner: passed ? 'pass' : 'fail',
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
    const passed =
      q.passValues && q.passValues.length > 0
        ? q.passValues.includes(winner)
        : !['no', 'fail', 'reject', 'bad', 'low'].includes(winner.toLowerCase())
    return {
      key: q.key,
      label,
      type: 'choice',
      required,
      passed,
      winner,
      confidence,
      probabilities,
    }
  }

  const levels = q.levels ?? []
  const rawScore = answer.score ?? answer.level ?? answer.value
  let winner = ''
  if (typeof rawScore === 'string' && rawScore.trim()) {
    winner = rawScore.trim()
  } else if (typeof rawScore === 'number' && Number.isFinite(rawScore)) {
    const idx = Math.max(0, Math.min(levels.length - 1, Math.round(rawScore)))
    winner = levels[idx] ?? String(rawScore)
  }
  if (!winner) {
    throw new Error(`Jev API 返回维度「${q.key}」缺少 score 打分结果`)
  }
  const confidence =
    typeof answer.confidence === 'number' && Number.isFinite(answer.confidence)
      ? answer.confidence
      : undefined
  const probabilities =
    answer.probabilities && typeof answer.probabilities === 'object'
      ? (answer.probabilities as Record<string, number>)
      : undefined
  let passed: boolean
  if (q.passValues && q.passValues.length > 0) {
    passed = q.passValues.includes(winner)
  } else {
    const idx = levels.indexOf(winner)
    passed = idx >= Math.floor(levels.length / 2)
  }
  return {
    key: q.key,
    label,
    type: 'score',
    required,
    passed,
    winner,
    ...(typeof rawScore === 'number' && Number.isFinite(rawScore) ? { expectedScore: rawScore } : {}),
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
    threshold: rawTh = 0.5,
    choiceOptions = [],
    scoreLevels = [],
    multiQuestions = [],
    mediaField,
    timeoutSec: rawTimeout = 30,
  } = options

  const threshold = Number.isFinite(rawTh) ? Math.max(0, Math.min(1, rawTh)) : 0.5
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
  for (const ref of mediaRefs.slice(0, 6)) {
    const loaded = await loadSingleMediaRef(ref)
    if (loaded) mediaParts.push(loaded)
  }

  if (!textContext && mediaParts.length === 0) {
    throw new Error('待判断内容为空，请连接上游文本、图片或视频素材')
  }

  // 3. 拼装请求体（Gemini Decisions API 原生支持 input: Part[] 多模态输入）
  const isGemini = isGeminiDecisionsEndpoint(endpoint, model)
  let payload: Record<string, unknown>

  if (isGemini) {
    if (mediaParts.length > 0) {
      const inputParts: Array<Record<string, unknown>> = []
      if (textContext) {
        inputParts.push({ text: textContext })
      } else {
        inputParts.push({ text: '请根据附带的视觉素材进行结构化质量评估。' })
      }
      for (const mp of mediaParts) {
        if (mp.kind === 'video-grid') {
          inputParts.push({ text: '[以下为视频均匀抽取的关键帧 2x2 拼图]' })
        }
        inputParts.push({
          inline_data: {
            mime_type: mp.mimeType,
            data: mp.base64,
          },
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
        input: parsed,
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

  let res: Response
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutSec * 1000),
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`无法连接 Jev API（${endpoint}）：${msg}`)
  }

  const rawText = await res.text()
  if (!res.ok) {
    throw new Error(extractApiError(res.status, rawText))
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
    const requiredFailed = dimensions.some((d) => d.required && !d.passed)
    const passRatio = dimensions.length > 0 ? passedDimensions / dimensions.length : 0
    const passed = !requiredFailed && passRatio >= threshold
    return {
      mode: 'multi',
      passed,
      winner: passed ? 'pass' : 'fail',
      label: passed
        ? `通过 (${passedDimensions}/${dimensions.length})`
        : `未通过 (${passedDimensions}/${dimensions.length})`,
      probability: passRatio,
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
  const dim = evaluateSingleAnswer(singleQ, answer, threshold)
  return {
    mode,
    passed: dim.passed,
    winner: dim.winner,
    label: mode === 'noul' ? (dim.passed ? '通过' : '未通过') : dim.winner,
    ...(dim.probability !== undefined ? { probability: dim.probability } : {}),
    ...(dim.threshold !== undefined ? { threshold: dim.threshold } : {}),
    ...(dim.expectedScore !== undefined ? { expectedScore: dim.expectedScore } : {}),
    ...(dim.confidence !== undefined ? { confidence: dim.confidence } : {}),
    ...(dim.probabilities ? { probabilities: dim.probabilities } : {}),
    mediaCount: mediaParts.length,
    model: data.model ?? model,
    usage: data.usage ?? data.usageMetadata,
    raw: answer,
  }
}

export function readJevOptionsFromStep(step: ExecutorContext['step']): JevEvalOptions {
  const endpoint = paramStr(
    step,
    'jevEndpoint',
    paramStr(step, 'endpoint', 'https://api.typesafe.ai/v1/systemone'),
  )
  const model = paramStr(step, 'jevModel', paramStr(step, 'model', 'jev-latest'))
  const apiKey = resolveJevApiKey(
    paramStr(step, 'jevApiKeyEnv', 'TYPESAFE_API_KEY'),
    paramStr(step, 'apiKey', ''),
  )
  const rawMode = paramStr(step, 'mode', 'noul').toLowerCase()
  const mode: JevMode =
    rawMode === 'choice' || rawMode === 'score' || rawMode === 'multi' ? rawMode : 'noul'
  const instructions = paramStr(step, 'instructions', '')
  const rawThreshold = Number(step.params?.threshold ?? 0.5)
  const threshold = Number.isFinite(rawThreshold) ? Math.max(0, Math.min(1, rawThreshold)) : 0.5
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
    choiceOptions,
    scoreLevels,
    multiQuestions,
    mediaField: mediaField || undefined,
    timeoutSec,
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

  // 检测是否为批量 JSON 数组输入（例如素材预览的 JSON 列表）
  const parsedTop = parseStatePayload(stateText)
  if (Array.isArray(parsedTop) && parsedTop.length > 0) {
    const rawConcurrency = Number(step.params?.concurrency ?? 3)
    const concurrency = Math.max(1, Math.min(8, Number.isFinite(rawConcurrency) ? Math.round(rawConcurrency) : 3))

    const results: Array<{ item: unknown; evalResult?: JevSingleResult; error?: string }> = new Array(
      parsedTop.length,
    )
    let nextIdx = 0
    const workers = Math.min(concurrency, parsedTop.length)
    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (true) {
          const idx = nextIdx++
          if (idx >= parsedTop.length) break
          const item = parsedTop[idx]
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

    const passedItems: unknown[] = []
    const failedItems: unknown[] = []
    const detailedItems: unknown[] = []

    for (const r of results) {
      const jevMeta = r.evalResult
        ? {
            passed: r.evalResult.passed,
            winner: r.evalResult.winner,
            label: r.evalResult.label,
            ...(r.evalResult.probability !== undefined ? { probability: r.evalResult.probability } : {}),
            ...(r.evalResult.confidence !== undefined ? { confidence: r.evalResult.confidence } : {}),
            ...(r.evalResult.dimensions ? { dimensions: r.evalResult.dimensions } : {}),
            mediaCount: r.evalResult.mediaCount,
          }
        : {
            passed: false,
            winner: 'error',
            label: '评估失败',
            error: r.error,
          }

      const enriched =
        r.item && typeof r.item === 'object' && !Array.isArray(r.item)
          ? { ...(r.item as Record<string, unknown>), _jev: jevMeta }
          : { value: r.item, _jev: jevMeta }

      detailedItems.push(enriched)
      if (r.evalResult?.passed) {
        passedItems.push(enriched)
      } else {
        failedItems.push(enriched)
      }
    }

    const total = parsedTop.length
    const passedCount = passedItems.length
    const failedCount = failedItems.length
    const summary = {
      mode: options.mode,
      batch: true,
      winner: passedCount > 0 ? 'pass' : 'fail',
      label: `批量通过 ${passedCount}/${total}`,
      passed: passedCount > 0,
      probability: total > 0 ? passedCount / total : 0,
      total,
      passedCount,
      failedCount,
      passedItems,
      failedItems,
      items: detailedItems,
    }

    const outputs: Record<string, string> = {
      RESULT: `通过 ${passedCount}/${total}`,
      TEXT: `通过 ${passedCount}/${total}`,
      JSON: JSON.stringify(summary, null, 2),
    }

    const inactivePorts: string[] = []
    if (passedCount > 0) {
      outputs['jev-branch-pass'] = JSON.stringify(passedItems, null, 2)
    } else {
      inactivePorts.push('jev-branch-pass')
    }
    if (failedCount > 0) {
      outputs['jev-branch-fail'] = JSON.stringify(failedItems, null, 2)
    } else {
      inactivePorts.push('jev-branch-fail')
    }

    return {
      handled: true,
      outputs,
      inactivePorts,
      previewText: outputs.JSON,
      logMessage: `批量质检完成：通过 ${passedCount}/${total}（并发 ${workers}）`,
    }
  }

  // 单条判断
  const result = await runJevSingleEvaluation(stateText, options)
  const jsonText = JSON.stringify(result, null, 2)
  const outputs: Record<string, string> = {
    RESULT: options.mode === 'noul' || options.mode === 'multi' ? (result.passed ? 'true' : 'false') : result.winner,
    TEXT: options.mode === 'noul' || options.mode === 'multi' ? (result.passed ? 'true' : 'false') : result.winner,
    JSON: jsonText,
  }

  let inactivePorts: string[] = []
  let activePort = ''
  if (options.mode === 'noul' || options.mode === 'multi') {
    activePort = result.passed ? 'jev-branch-pass' : 'jev-branch-fail'
    inactivePorts = [result.passed ? 'jev-branch-fail' : 'jev-branch-pass']
  } else if (options.mode === 'choice') {
    activePort = `jev-branch-${result.winner}`
    inactivePorts = (options.choiceOptions ?? [])
      .map((opt) => opt.key)
      .filter((key) => key !== result.winner)
      .map((key) => `jev-branch-${key}`)
  } else {
    activePort = `jev-branch-${result.winner}`
    inactivePorts = (options.scoreLevels ?? [])
      .filter((lvl) => lvl !== result.winner)
      .map((lvl) => `jev-branch-${lvl}`)
  }
  outputs[activePort] = stateText

  const mediaTag = result.mediaCount > 0 ? ` · ${result.mediaCount} 媒体` : ''
  const logMessage =
    options.mode === 'multi'
      ? `${result.label}${mediaTag}`
      : options.mode === 'noul'
        ? `${result.passed ? '通过' : '未通过'} (${Math.round((result.probability ?? 0) * 100)}% / 阈值 ${Math.round((result.threshold ?? 0.5) * 100)}%)${mediaTag}`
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
