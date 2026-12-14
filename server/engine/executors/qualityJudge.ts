import { extractStrictJson, parseBoundAgentTools } from '../../agent/index'
import { runPythonScript } from '../../runners/pythonScriptRunner'
import {
  collectStepMultimodalInputs,
  paramStr,
  type AutoExecuteResult,
  type ExecutorContext,
  type NodeExecutor,
} from '../llmClient'
import { runSmartAgentPipelineTurn } from './agent'
import {
  parseChoiceOptions,
  parseMultiQuestions,
  parseScoreLevels,
  readJevOptionsFromStep,
  runJevBatchEvaluation,
  runJevSingleEvaluation,
  type ChoiceOption,
  type JevDimensionResult,
  type JevMultiQuestion,
  type JevSingleResult,
} from './jev'

export type QualityJudgeMode = 'score' | 'choice' | 'multi'
export type QualityAiEngine = 'agent' | 'jev'

export interface QualityStageVerdict {
  stage: 'python' | 'agent' | 'jev' | 'human'
  passed: boolean
  score?: number
  maxScore?: number
  score100?: number
  winner: string
  reason?: string
  dimensions?: JevDimensionResult[]
  error?: string
}

export interface QualityItemPreview {
  title?: string
  description?: string
  mediaUrl?: string
  mediaType: 'image' | 'video' | 'audio' | 'text'
  textSnippet: string
}

export interface QualityItemRecord {
  index: number
  raw: unknown
  preview: QualityItemPreview
  pythonVerdict?: QualityStageVerdict
  aiVerdict?: QualityStageVerdict
  humanVerdict?: QualityStageVerdict
  finalVerdict: QualityStageVerdict
}

export interface QualityJudgeRuleSnapshot {
  mode: QualityJudgeMode
  instructions: string
  maxScore: number
  minScore: number
  threshold: number
  topK: number
  levels: string[]
  criteria: ChoiceOption[]
  questions: JevMultiQuestion[]
}

export interface HumanReviewPayload {
  runId: string
  stepId: string
  title: string
  batch: boolean
  rule: QualityJudgeRuleSnapshot
  stages: {
    python: boolean
    ai: boolean
    aiEngine: QualityAiEngine
    human: boolean
    humanAiPreReview: boolean
  }
  items: QualityItemRecord[]
  createdAt: number
}

export interface HumanItemDecision {
  index: number
  passed: boolean
  score?: number
  winner?: string
  reason?: string
  dimensions?: JevDimensionResult[]
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif)(\?.*)?$/i
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|m4v|avi|flv)(\?.*)?$/i
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|flac|aac)(\?.*)?$/i

const MEDIA_KEYS = [
  'image',
  'imageUrl',
  'image_url',
  'img',
  'video',
  'videoUrl',
  'video_url',
  'audio',
  'audioUrl',
  'audio_url',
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
  '音频',
  '文件路径',
  '素材路径',
  '封面',
]

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function readBoolParam(step: ExecutorContext['step'], key: string, fallback: boolean): boolean {
  const val = step.params?.[key]
  if (val === undefined || val === null || val === '') return fallback
  if (typeof val === 'boolean') return val
  const s = String(val).trim().toLowerCase()
  if (s === 'true' || s === '1' || s === 'yes') return true
  if (s === 'false' || s === '0' || s === 'no') return false
  return fallback
}

function readNumParam(step: ExecutorContext['step'], key: string, fallback: number): number {
  const n = Number(step.params?.[key])
  return Number.isFinite(n) ? n : fallback
}

function detectMediaType(url: string): 'image' | 'video' | 'audio' | 'text' {
  const s = url.trim()
  if (!s) return 'text'
  if (s.startsWith('data:image/') || IMAGE_EXT_RE.test(s)) return 'image'
  if (s.startsWith('data:video/') || VIDEO_EXT_RE.test(s)) return 'video'
  if (s.startsWith('data:audio/') || AUDIO_EXT_RE.test(s)) return 'audio'
  if (/^\/api\/media\/file\?/i.test(s)) {
    if (IMAGE_EXT_RE.test(decodeURIComponent(s))) return 'image'
    if (VIDEO_EXT_RE.test(decodeURIComponent(s))) return 'video'
    if (AUDIO_EXT_RE.test(decodeURIComponent(s))) return 'audio'
  }
  return 'text'
}

function buildItemPreview(item: unknown, mediaField?: string): QualityItemPreview {
  if (typeof item === 'string') {
    const trimmed = item.trim()
    const mt = detectMediaType(trimmed)
    return {
      mediaUrl: mt !== 'text' ? trimmed : undefined,
      mediaType: mt,
      textSnippet: trimmed.slice(0, 400),
    }
  }
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    const obj = item as Record<string, unknown>
    const title = String(obj.title ?? obj.name ?? obj.标题 ?? obj.名称 ?? '').trim() || undefined
    const description =
      String(obj.description ?? obj.desc ?? obj.summary ?? obj.content ?? obj.text ?? obj.描述 ?? obj.简介 ?? '').trim() ||
      undefined
    let mediaUrl: string | undefined
    const keysToTry = mediaField ? [mediaField, ...MEDIA_KEYS] : MEDIA_KEYS
    for (const k of keysToTry) {
      const v = obj[k]
      if (typeof v === 'string' && v.trim()) {
        const mt = detectMediaType(v)
        if (mt !== 'text' || k === mediaField) {
          mediaUrl = v.trim()
          break
        }
      }
    }
    const mediaType = mediaUrl ? detectMediaType(mediaUrl) : 'text'
    const textSnippet =
      [title, description].filter(Boolean).join('\n').slice(0, 400) ||
      JSON.stringify(item).slice(0, 400)
    return { title, description, mediaUrl, mediaType, textSnippet }
  }
  const str = String(item ?? '')
  return { mediaType: 'text', textSnippet: str.slice(0, 400) }
}

function parseInputItems(resolvedInputs: Record<string, string>): { batch: boolean; items: unknown[]; rawText: string } {
  const parts = Object.values(resolvedInputs)
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
  const rawText = parts.join('\n\n').trim()
  if (!rawText) {
    return { batch: false, items: [''], rawText: '' }
  }
  try {
    const parsed = JSON.parse(rawText) as unknown
    if (Array.isArray(parsed)) {
      return { batch: true, items: parsed, rawText }
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>
      for (const k of ['items', 'list', 'data', 'results', 'passed', 'records']) {
        if (Array.isArray(obj[k])) {
          return { batch: true, items: obj[k] as unknown[], rawText }
        }
      }
      return { batch: false, items: [parsed], rawText }
    }
  } catch {
    // 非 JSON，按单条文本/媒体处理
  }
  return { batch: false, items: [rawText], rawText }
}

function readRuleSnapshot(step: ExecutorContext['step']): QualityJudgeRuleSnapshot {
  const rawMode = paramStr(step, 'mode', 'score')
  const mode: QualityJudgeMode =
    rawMode === 'choice' || rawMode === 'multi' || rawMode === 'score' ? rawMode : 'score'
  const maxScore = Math.max(2, Math.min(1000, Math.round(readNumParam(step, 'maxScore', 5))))
  const minScore = Math.max(0, Math.min(maxScore, readNumParam(step, 'minScore', maxScore === 5 ? 3.5 : Math.round(maxScore * 0.7))))
  const threshold = Math.max(0, Math.min(1, readNumParam(step, 'threshold', 0.7)))
  const topK = Math.max(0, Math.round(readNumParam(step, 'topK', 0)))
  const instructions = paramStr(step, 'instructions', '')
  const levels = parseScoreLevels(paramStr(step, 'levelsJson', '[]'))
  const criteria = parseChoiceOptions(paramStr(step, 'criteriaJson', '[]'))
  const questions = parseMultiQuestions(paramStr(step, 'questionsJson', '[]'))
  return {
    mode,
    instructions,
    maxScore,
    minScore,
    threshold,
    topK,
    levels,
    criteria,
    questions,
  }
}

function normalizeScore100(score: number | undefined, maxScore: number, passed: boolean): number {
  if (typeof score === 'number' && Number.isFinite(score) && maxScore > 0) {
    return round1(Math.max(0, Math.min(100, (score / maxScore) * 100)))
  }
  return passed ? 100 : 0
}

function computeVerdictFromScoreOrChoice(
  stage: QualityStageVerdict['stage'],
  rule: QualityJudgeRuleSnapshot,
  raw: {
    passed?: unknown
    score?: unknown
    winner?: unknown
    reason?: unknown
    dimensions?: unknown
  },
): QualityStageVerdict {
  const scoreNum = typeof raw.score === 'number' && Number.isFinite(raw.score) ? round1(raw.score) : undefined
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : undefined
  const dimensions = Array.isArray(raw.dimensions) ? (raw.dimensions as JevDimensionResult[]) : undefined

  if (rule.mode === 'score') {
    const passed =
      typeof raw.passed === 'boolean'
        ? raw.passed
        : scoreNum !== undefined
          ? scoreNum >= rule.minScore
          : false
    const score100 = normalizeScore100(scoreNum, rule.maxScore, passed)
    return {
      stage,
      passed,
      score: scoreNum,
      maxScore: rule.maxScore,
      score100,
      winner: passed ? 'pass' : 'fail',
      reason,
      dimensions,
    }
  }

  if (rule.mode === 'choice') {
    const validKeys = rule.criteria.map((c) => c.key)
    let winner = typeof raw.winner === 'string' ? raw.winner.trim() : ''
    if (!winner && validKeys.length > 0) winner = validKeys[0]
    const passed =
      typeof raw.passed === 'boolean'
        ? raw.passed
        : validKeys.length > 0
          ? winner === validKeys[0]
          : true
    return {
      stage,
      passed,
      score: scoreNum,
      maxScore: rule.maxScore,
      score100: normalizeScore100(scoreNum, rule.maxScore, passed),
      winner: winner || (passed ? 'pass' : 'fail'),
      reason,
      dimensions,
    }
  }

  // multi
  let passed = typeof raw.passed === 'boolean' ? raw.passed : false
  let score100 = normalizeScore100(scoreNum, 100, passed)
  if (dimensions && dimensions.length > 0) {
    let wSum = 0
    let sSum = 0
    let allRequiredOk = true
    for (const d of dimensions) {
      const w = typeof d.weight === 'number' && d.weight > 0 ? d.weight : 1
      wSum += w
      sSum += (typeof d.score100 === 'number' ? d.score100 : d.passed ? 100 : 0) * w
      if (d.required !== false && !d.passed) allRequiredOk = false
    }
    if (wSum > 0) score100 = round1(sSum / wSum)
    if (typeof raw.passed !== 'boolean') {
      passed = allRequiredOk && score100 >= rule.threshold * 100
    }
  }
  return {
    stage,
    passed,
    score: scoreNum ?? score100,
    maxScore: 100,
    score100,
    winner: passed ? 'pass' : 'fail',
    reason,
    dimensions,
  }
}

function jevResultToVerdict(res: JevSingleResult): QualityStageVerdict {
  return {
    stage: 'jev',
    passed: res.passed,
    score: res.expectedScore ?? res.score100,
    maxScore: res.maxScore ?? 100,
    score100: res.score100,
    winner: res.winner,
    reason: res.label,
    dimensions: res.dimensions,
  }
}

/** 阶段一：执行 Python 质量判断脚本 */
async function runPythonJudgeStage(
  code: string,
  batch: boolean,
  items: unknown[],
  rule: QualityJudgeRuleSnapshot,
  timeoutSec: number,
  nodeId: string,
): Promise<Map<number, QualityStageVerdict>> {
  const verdictMap = new Map<number, QualityStageVerdict>()
  const trimmed = code.trim()
  if (!trimmed) return verdictMap

  const stdinPayload = JSON.stringify({ batch, items, rule })
  const res = await runPythonScript(trimmed, {
    stdin: stdinPayload,
    timeoutMs: Math.max(5, Math.min(300, timeoutSec)) * 1000,
    nodeId,
  })

  if (!res.ok) {
    throw new Error(`Python 质检脚本执行失败：${res.stderr || res.stdout || `exit=${res.exitCode}`}`)
  }

  const out = res.stdout.trim()
  const extracted = extractStrictJson(out)
  if (!extracted.ok) {
    throw new Error(`Python 质检脚本输出不是合法 JSON，请通过 print(json.dumps(...)) 输出结果。原始输出：${out.slice(0, 300)}`)
  }

  const val = extracted.value as unknown
  if (Array.isArray(val)) {
    val.forEach((entry, idx) => {
      if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>
        const targetIdx = typeof obj.index === 'number' ? obj.index : idx
        verdictMap.set(targetIdx, computeVerdictFromScoreOrChoice('python', rule, obj))
      }
    })
  } else if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>
    if (Array.isArray(obj.results)) {
      obj.results.forEach((entry, idx) => {
        if (entry && typeof entry === 'object') {
          const itemObj = entry as Record<string, unknown>
          const targetIdx = typeof itemObj.index === 'number' ? itemObj.index : idx
          verdictMap.set(targetIdx, computeVerdictFromScoreOrChoice('python', rule, itemObj))
        }
      })
    } else {
      verdictMap.set(0, computeVerdictFromScoreOrChoice('python', rule, obj))
    }
  }

  return verdictMap
}

function buildRulePromptText(rule: QualityJudgeRuleSnapshot): string {
  const lines: string[] = []
  if (rule.mode === 'score') {
    lines.push(`- 评判模式：打分（满分 ${rule.maxScore} 分，及格线 ${rule.minScore} 分）`)
    if (rule.instructions) lines.push(`- 评判要求：${rule.instructions}`)
    if (rule.levels.length > 0) {
      lines.push(`- 分档标准：\n${rule.levels.map((l) => `  * ${l}`).join('\n')}`)
    }
  } else if (rule.mode === 'choice') {
    lines.push('- 评判模式：选项分类（从以下选项中选出最匹配的一项）')
    if (rule.instructions) lines.push(`- 评判要求：${rule.instructions}`)
    if (rule.criteria.length > 0) {
      lines.push(
        `- 可选项：\n${rule.criteria.map((c) => `  * "${c.key}"：${c.description || c.key}`).join('\n')}`,
      )
    }
  } else {
    lines.push(`- 评判模式：多维综合质检（综合及格线 ${Math.round(rule.threshold * 100)}%）`)
    if (rule.instructions) lines.push(`- 总体说明：${rule.instructions}`)
    if (rule.questions.length > 0) {
      lines.push('- 各评判维度：')
      for (const q of rule.questions) {
        const reqTag = q.required !== false ? '必过' : '加权'
        lines.push(`  * [${q.key}] ${q.label || q.key}（${q.type}，权重 ${q.weight ?? 1}，${reqTag}）：${q.instructions}`)
      }
    }
  }
  return lines.join('\n')
}

/** 阶段二（智能体模型）：使用 ReAct 智能体逐条/批量评估 */
async function runAgentJudgeStage(
  ctx: ExecutorContext,
  targetIndices: number[],
  records: QualityItemRecord[],
  rule: QualityJudgeRuleSnapshot,
  isPreReviewForHuman: boolean,
): Promise<Map<number, QualityStageVerdict>> {
  const verdictMap = new Map<number, QualityStageVerdict>()
  if (targetIndices.length === 0) return verdictMap

  const boundTools = parseBoundAgentTools(ctx.step)
  const mm = collectStepMultimodalInputs(ctx.step, ctx.resolvedInputs, boundTools)

  const itemsPayload = targetIndices.map((idx) => {
    const rec = records[idx]
    return {
      index: idx,
      content: rec.raw,
      pythonPreCheck: rec.pythonVerdict
        ? {
            passed: rec.pythonVerdict.passed,
            score: rec.pythonVerdict.score,
            winner: rec.pythonVerdict.winner,
            reason: rec.pythonVerdict.reason,
          }
        : undefined,
    }
  })

  const schemaDesc =
    rule.mode === 'score'
      ? `{"results":[{"index":0,"passed":true,"score":4.2,"reason":"简明评语"}]}`
      : rule.mode === 'choice'
        ? `{"results":[{"index":0,"winner":"选项key","passed":true,"reason":"简明评语"}]}`
        : `{"results":[{"index":0,"passed":true,"score":85,"reason":"简明总评","dimensions":[{"key":"维度key","label":"维度名","type":"score","weight":1,"required":true,"passed":true,"winner":"pass","score100":85}]}]}`

  const prompt = [
    isPreReviewForHuman
      ? '请作为 AI 预审专家，根据以下评判标准对每条待审内容进行质量预审，给出客观分数/选项与简明理由（供后续人工终审参考）。'
      : '请作为质量评判专家，严格按照以下评判标准对每条内容进行质量判断。',
    '',
    '### 评判标准',
    buildRulePromptText(rule),
    '',
    '### 待评判条目',
    '```json',
    JSON.stringify(itemsPayload, null, 2),
    '```',
    '',
    '### 输出要求（必须严格遵守）',
    `1. 如果连入了外部工具且有需要，可先调用工具获取额外信息。`,
    `2. 最终回复必须包含一个 \`\`\`json 代码块，格式严格为：`,
    schemaDesc,
    `3. results 数组必须覆盖全部待评判的 index，理由用简短中文大白话说明。`,
  ].join('\n')

  const turn = await runSmartAgentPipelineTurn(ctx, {
    singleTurn: true,
    prompt,
    userImages: mm.userImages,
    userVideos: mm.userVideos,
    boundTools,
  })

  const rawText = turn.outputs?.TEXT ?? turn.previewText ?? ''
  let parsed: unknown = null

  const fences = [...rawText.matchAll(/```(?:json|jsonc|json5)?\s*([\s\S]*?)```/gi)]
  for (let i = fences.length - 1; i >= 0; i -= 1) {
    const ext = extractStrictJson(fences[i][1].trim())
    if (ext.ok) {
      parsed = ext.value
      break
    }
  }
  if (!parsed) {
    const ext = extractStrictJson(rawText)
    if (ext.ok) parsed = ext.value
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(obj.results) ? obj.results : [obj]
    arr.forEach((entry, pos) => {
      if (entry && typeof entry === 'object') {
        const itemObj = entry as Record<string, unknown>
        const targetIdx =
          typeof itemObj.index === 'number' ? itemObj.index : targetIndices[pos] ?? pos
        verdictMap.set(targetIdx, computeVerdictFromScoreOrChoice('agent', rule, itemObj))
      }
    })
  } else {
    throw new Error(`智能体质量判断未能输出合法 JSON，原始回复：${rawText.slice(0, 260)}`)
  }

  return verdictMap
}

/** 阶段二（Jev 模型）：复用 Jev 多模态评估 */
async function runJevJudgeStage(
  step: ExecutorContext['step'],
  targetIndices: number[],
  records: QualityItemRecord[],
  concurrency: number,
): Promise<Map<number, QualityStageVerdict>> {
  const verdictMap = new Map<number, QualityStageVerdict>()
  if (targetIndices.length === 0) return verdictMap

  // 将 jevModel 映射到 Jev options 的 model 字段，避免与 AgentNodeShell 的主模型字段冲突
  const jevModelOverride = paramStr(step, 'jevModel', '')
  const fakeStep: ExecutorContext['step'] = {
    ...step,
    params: {
      ...step.params,
      model: jevModelOverride,
    },
  }
  const jevOptions = readJevOptionsFromStep(fakeStep)

  if (targetIndices.length === 1) {
    const idx = targetIndices[0]
    const rec = records[idx]
    const rawStr = typeof rec.raw === 'string' ? rec.raw : JSON.stringify(rec.raw)
    const extraMedia = rec.preview.mediaUrl ? [rec.preview.mediaUrl] : undefined
    const single = await runJevSingleEvaluation(rawStr, jevOptions, extraMedia)
    verdictMap.set(idx, jevResultToVerdict(single))
    return verdictMap
  }

  const subItems = targetIndices.map((idx) => records[idx].raw)
  const batchRes = await runJevBatchEvaluation(subItems, jevOptions, concurrency)
  batchRes.items.forEach((enriched, pos) => {
    const idx = targetIndices[pos]
    const obj = enriched && typeof enriched === 'object' ? (enriched as Record<string, unknown>) : null
    const jevMeta = obj?.__jev as JevSingleResult | undefined
    if (jevMeta) {
      verdictMap.set(idx, jevResultToVerdict(jevMeta))
    }
  })

  return verdictMap
}

/** 汇总所有条目的最终判定，生成统一 outputs 与分支 inactivePorts */
export function finalizeQualityJudgeOutputs(
  batch: boolean,
  rule: QualityJudgeRuleSnapshot,
  records: QualityItemRecord[],
  stagesMeta: HumanReviewPayload['stages'],
): {
  outputs: Record<string, string>
  inactivePorts: string[]
  previewText: string
  logMessage: string
} {
  // 批量模式支持 topK 截断
  let passedRecords = records.filter((r) => r.finalVerdict.passed)
  let failedRecords = records.filter((r) => !r.finalVerdict.passed)

  if (batch && rule.topK > 0 && passedRecords.length > rule.topK) {
    passedRecords.sort((a, b) => (b.finalVerdict.score100 ?? 0) - (a.finalVerdict.score100 ?? 0))
    const overflow = passedRecords.slice(rule.topK)
    passedRecords = passedRecords.slice(0, rule.topK)
    failedRecords = [...failedRecords, ...overflow]
  }

  const outputs: Record<string, string> = {}
  const inactivePorts: string[] = []

  if (batch) {
    const passedItems = passedRecords.map((r) => r.raw)
    const failedItems = failedRecords.map((r) => r.raw)
    const summaryPayload = {
      batch: true,
      mode: rule.mode,
      stages: stagesMeta,
      total: records.length,
      passedCount: passedRecords.length,
      failedCount: failedRecords.length,
      passed: passedRecords.length > 0,
      winner: passedRecords.length > 0 ? 'pass' : 'fail',
      label: `通过 ${passedRecords.length}/${records.length} 条`,
      items: records.map((r) => ({
        index: r.index,
        title: r.preview.title,
        passed: r.finalVerdict.passed,
        score: r.finalVerdict.score,
        maxScore: r.finalVerdict.maxScore,
        score100: r.finalVerdict.score100,
        winner: r.finalVerdict.winner,
        reason: r.finalVerdict.reason,
        stage: r.finalVerdict.stage,
        pythonVerdict: r.pythonVerdict,
        aiVerdict: r.aiVerdict,
        humanVerdict: r.humanVerdict,
      })),
    }

    outputs.RESULT = JSON.stringify(summaryPayload, null, 2)
    outputs.TEXT = outputs.RESULT
    outputs.PASSED = JSON.stringify(passedItems, null, 2)
    outputs.FAILED = JSON.stringify(failedItems, null, 2)

    if (rule.mode === 'choice' && rule.criteria.length > 0) {
      for (const opt of rule.criteria) {
        const matched = records.filter((r) => r.finalVerdict.winner === opt.key).map((r) => r.raw)
        const portId = `qj-branch-${opt.key}`
        if (matched.length > 0) {
          outputs[portId] = JSON.stringify(matched, null, 2)
        } else {
          inactivePorts.push(portId)
        }
      }
    } else {
      if (passedItems.length > 0) {
        outputs['qj-branch-pass'] = outputs.PASSED
      } else {
        inactivePorts.push('qj-branch-pass')
      }
      if (failedItems.length > 0) {
        outputs['qj-branch-fail'] = outputs.FAILED
      } else {
        inactivePorts.push('qj-branch-fail')
      }
    }

    return {
      outputs,
      inactivePorts,
      previewText: outputs.RESULT,
      logMessage: `批量质检完成：通过 ${passedRecords.length}/${records.length} 条`,
    }
  }

  // 单条模式
  const rec = records[0]
  const fv = rec.finalVerdict
  const rawStr = typeof rec.raw === 'string' ? rec.raw : JSON.stringify(rec.raw, null, 2)
  const singlePayload = {
    batch: false,
    mode: rule.mode,
    stages: stagesMeta,
    passed: fv.passed,
    winner: fv.winner,
    score: fv.score,
    maxScore: fv.maxScore,
    score100: fv.score100,
    reason: fv.reason,
    stage: fv.stage,
    label:
      rule.mode === 'choice'
        ? fv.winner
        : fv.passed
          ? `通过${fv.score !== undefined && fv.maxScore ? ` (${fv.score}/${fv.maxScore})` : ''}`
          : `未通过${fv.score !== undefined && fv.maxScore ? ` (${fv.score}/${fv.maxScore})` : ''}`,
    dimensions: fv.dimensions,
    pythonVerdict: rec.pythonVerdict,
    aiVerdict: rec.aiVerdict,
    humanVerdict: rec.humanVerdict,
  }

  outputs.RESULT = JSON.stringify(singlePayload, null, 2)
  outputs.TEXT = outputs.RESULT
  outputs.PASSED = fv.passed ? rawStr : ''
  outputs.FAILED = fv.passed ? '' : rawStr

  if (rule.mode === 'choice' && rule.criteria.length > 0) {
    const activePort = `qj-branch-${fv.winner}`
    outputs[activePort] = rawStr
    for (const opt of rule.criteria) {
      const pid = `qj-branch-${opt.key}`
      if (pid !== activePort) inactivePorts.push(pid)
    }
  } else {
    const activePort = fv.passed ? 'qj-branch-pass' : 'qj-branch-fail'
    const inactivePort = fv.passed ? 'qj-branch-fail' : 'qj-branch-pass'
    outputs[activePort] = rawStr
    inactivePorts.push(inactivePort)
  }

  return {
    outputs,
    inactivePorts,
    previewText: outputs.RESULT,
    logMessage: singlePayload.label,
  }
}

/** 接收前端人工审阅提交结果，计算最终 outputs 与 inactivePorts */
export function buildOutputsFromHumanDecisions(
  reviewPayload: HumanReviewPayload,
  decisions: HumanItemDecision[],
): {
  outputs: Record<string, string>
  inactivePorts: string[]
  previewText: string
  logMessage: string
} {
  const byIdx = new Map<number, HumanItemDecision>()
  for (const d of decisions) {
    byIdx.set(d.index, d)
  }

  const updatedRecords: QualityItemRecord[] = reviewPayload.items.map((rec) => {
    const dec = byIdx.get(rec.index)
    if (!dec) return rec
    const humanVerdict = computeVerdictFromScoreOrChoice('human', reviewPayload.rule, {
      passed: dec.passed,
      score: dec.score ?? rec.finalVerdict.score,
      winner: dec.winner ?? rec.finalVerdict.winner,
      reason: dec.reason ?? rec.finalVerdict.reason,
      dimensions: dec.dimensions ?? rec.finalVerdict.dimensions,
    })
    return {
      ...rec,
      humanVerdict,
      finalVerdict: humanVerdict,
    }
  })

  return finalizeQualityJudgeOutputs(
    reviewPayload.batch,
    reviewPayload.rule,
    updatedRecords,
    reviewPayload.stages,
  )
}

/** 复合质量判断主执行器：Python 脚本初筛 -> AI(智能体/Jev) 复核 -> 人工终审 */
export async function executeQualityJudge(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId } = ctx
  const enablePython = readBoolParam(step, 'enablePython', false)
  const enableAi = readBoolParam(step, 'enableAi', true)
  const enableHuman = readBoolParam(step, 'enableHuman', false)
  const humanAiPreReview = readBoolParam(step, 'humanAiPreReview', true)
  const shortCircuit = readBoolParam(step, 'shortCircuit', true)
  const rawAiEngine = paramStr(step, 'aiEngine', 'agent')
  const aiEngine: QualityAiEngine = rawAiEngine === 'jev' ? 'jev' : 'agent'
  const pythonCode = paramStr(step, 'pythonCode', '')
  const mediaField = paramStr(step, 'mediaField', '')
  const concurrency = Math.max(1, Math.min(8, Math.round(readNumParam(step, 'concurrency', 3))))
  const timeoutSec = Math.max(5, Math.min(300, Math.round(readNumParam(step, 'timeoutSec', 30))))

  if (!enablePython && !enableAi && !enableHuman) {
    throw new Error('请至少启用一种质量判断方式（Python 脚本 / AI 评估 / 人工审核）')
  }

  const rule = readRuleSnapshot(step)
  const { batch, items } = parseInputItems(resolvedInputs)

  if (items.length === 0) {
    const emptyRes = finalizeQualityJudgeOutputs(true, rule, [], {
      python: enablePython,
      ai: enableAi,
      aiEngine,
      human: enableHuman,
      humanAiPreReview,
    })
    return {
      handled: true,
      outputs: emptyRes.outputs,
      inactivePorts: emptyRes.inactivePorts,
      previewText: emptyRes.previewText,
      logMessage: '输入列表为空，无需质检',
    }
  }

  const records: QualityItemRecord[] = items.map((raw, index) => ({
    index,
    raw,
    preview: buildItemPreview(raw, mediaField),
    finalVerdict: {
      stage: enablePython ? 'python' : enableAi ? aiEngine : 'human',
      passed: true,
      winner: rule.mode === 'choice' && rule.criteria[0] ? rule.criteria[0].key : 'pass',
      score: rule.mode === 'score' ? rule.minScore : undefined,
      maxScore: rule.mode === 'score' ? rule.maxScore : 100,
      score100: 100,
    },
  }))

  // 1. 阶段一：Python 脚本硬指标判断
  if (enablePython) {
    if (!pythonCode.trim()) {
      throw new Error('已启用 Python 脚本判断，但脚本代码为空')
    }
    const pyVerdicts = await runPythonJudgeStage(
      pythonCode,
      batch,
      items,
      rule,
      timeoutSec,
      step.id,
    )
    for (const rec of records) {
      const v = pyVerdicts.get(rec.index)
      if (v) {
        rec.pythonVerdict = v
        rec.finalVerdict = v
      }
    }
  }

  // 2. 阶段二：AI 评估（或人工审核开启了 AI 预审）
  const shouldRunAi = enableAi || (enableHuman && humanAiPreReview)
  if (shouldRunAi) {
    const targetIndices = records
      .filter((r) => !(enablePython && shortCircuit && r.pythonVerdict && !r.pythonVerdict.passed))
      .map((r) => r.index)

    if (targetIndices.length > 0) {
      const isPreReviewOnly = !enableAi && enableHuman && humanAiPreReview
      const aiVerdicts =
        aiEngine === 'jev' && !isPreReviewOnly
          ? await runJevJudgeStage(step, targetIndices, records, concurrency)
          : await runAgentJudgeStage(ctx, targetIndices, records, rule, isPreReviewOnly)

      for (const idx of targetIndices) {
        const v = aiVerdicts.get(idx)
        if (v) {
          records[idx].aiVerdict = v
          records[idx].finalVerdict = v
        }
      }
    }
  }

  const stagesMeta: HumanReviewPayload['stages'] = {
    python: enablePython,
    ai: enableAi,
    aiEngine,
    human: enableHuman,
    humanAiPreReview,
  }

  // 3. 阶段三：人工终审（挂起等待人工提交）
  if (enableHuman) {
    const reviewPayload: HumanReviewPayload = {
      runId,
      stepId: step.id,
      title: step.title,
      batch,
      rule,
      stages: stagesMeta,
      items: records,
      createdAt: Date.now(),
    }
    const serialized = JSON.stringify(reviewPayload)
    return {
      handled: true,
      waitForHuman: true,
      outputs: {
        __HUMAN_REVIEW__: serialized,
      },
      previewText: `等待人工审核（共 ${records.length} 条）`,
      reason: `节点「${step.title}」正在等待人工审核（共 ${records.length} 条）`,
    }
  }

  // 无人工审核：直接输出最终结果与分支路由
  const final = finalizeQualityJudgeOutputs(batch, rule, records, stagesMeta)
  return {
    handled: true,
    outputs: final.outputs,
    inactivePorts: final.inactivePorts,
    previewText: final.previewText,
    logMessage: final.logMessage,
  }
}

export const qualityJudgeExecutors: Record<string, NodeExecutor> = {
  'quality-judge': executeQualityJudge,
}
