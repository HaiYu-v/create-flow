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
  readJevOptionsFromStep,
  runJevSingleEvaluation,
  type ChoiceOption,
  type JevEvalOptions,
  type JevSingleResult,
} from './jev'

export type CriterionEvaluator = 'agent' | 'jev' | 'python' | 'human'
export type CriterionJudgeType = 'score' | 'choice'

export interface QualityCriterion {
  id: string
  label: string
  evaluator: CriterionEvaluator
  judgeType: CriterionJudgeType
  instructions: string
  /** 打分模式：满分与及格线、分档说明 */
  maxScore: number
  minScore: number
  levels: string[]
  /** 选项模式：可选项与视为“通过”的选项 key 列表 */
  options: ChoiceOption[]
  passOptions: string[]
  /** Python 脚本模式专属代码 */
  pythonCode?: string
  /** Jev 模型模式专属模型覆盖 */
  jevModel?: string
  /** 人工判断模式：是否先由 AI 生成预审建议 */
  aiPreReview?: boolean
  /** 汇总权重与是否必过（一票否决） */
  weight: number
  required: boolean
}

export interface CriterionVerdict {
  criterionId: string
  label: string
  evaluator: CriterionEvaluator
  judgeType: CriterionJudgeType
  weight: number
  required: boolean
  passed: boolean
  score?: number
  maxScore?: number
  score100: number
  winner: string
  reason?: string
  /** 人工项在挂起前由 AI 预审生成的参考建议 */
  preReview?: {
    passed: boolean
    score?: number
    winner: string
    reason?: string
  }
  pendingHuman?: boolean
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
  verdicts: CriterionVerdict[]
  passed: boolean
  score100: number
  winner: string
  reason?: string
}

export interface HumanReviewPayload {
  runId: string
  stepId: string
  title: string
  batch: boolean
  passThreshold: number
  topK: number
  criteria: QualityCriterion[]
  items: QualityItemRecord[]
  createdAt: number
}

export interface HumanCriterionDecision {
  criterionId: string
  passed: boolean
  score?: number
  winner?: string
  reason?: string
}

export interface HumanItemDecision {
  index: number
  /** 按评分项提交的人工判定 */
  criteriaDecisions: HumanCriterionDecision[]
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
    const decoded = decodeURIComponent(s)
    if (IMAGE_EXT_RE.test(decoded)) return 'image'
    if (VIDEO_EXT_RE.test(decoded)) return 'video'
    if (AUDIO_EXT_RE.test(decoded)) return 'audio'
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
  return { mediaType: 'text', textSnippet: String(item ?? '').slice(0, 400) }
}

function parseInputItems(resolvedInputs: Record<string, string>): { batch: boolean; items: unknown[] } {
  const rawText = Object.values(resolvedInputs)
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .join('\n\n')
    .trim()
  if (!rawText) return { batch: false, items: [''] }
  try {
    const parsed = JSON.parse(rawText) as unknown
    if (Array.isArray(parsed)) return { batch: true, items: parsed }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>
      for (const k of ['items', 'list', 'data', 'results', 'passed', 'records']) {
        if (Array.isArray(obj[k])) return { batch: true, items: obj[k] as unknown[] }
      }
      return { batch: false, items: [parsed] }
    }
  } catch {
    /* plain text */
  }
  return { batch: false, items: [rawText] }
}

function parseCriteriaItems(step: ExecutorContext['step']): QualityCriterion[] {
  const raw = paramStr(step, 'criteriaItemsJson', '[]')
  try {
    const arr = JSON.parse(raw) as unknown
    if (Array.isArray(arr) && arr.length > 0) {
      return arr
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map((x, idx) => {
          const evaluatorRaw = String(x.evaluator ?? 'agent')
          const evaluator: CriterionEvaluator =
            evaluatorRaw === 'jev' || evaluatorRaw === 'python' || evaluatorRaw === 'human'
              ? evaluatorRaw
              : 'agent'
          const judgeType: CriterionJudgeType = String(x.judgeType ?? 'score') === 'choice' ? 'choice' : 'score'
          const maxScore = Math.max(2, Math.min(1000, Math.round(Number(x.maxScore) || 5)))
          const minScore = Math.max(
            0,
            Math.min(maxScore, Number.isFinite(Number(x.minScore)) ? Number(x.minScore) : maxScore === 5 ? 3.5 : Math.round(maxScore * 0.7)),
          )
          const levels = Array.isArray(x.levels)
            ? x.levels.map((l) => String(l ?? '').trim()).filter(Boolean)
            : []
          const options: ChoiceOption[] = Array.isArray(x.options)
            ? x.options
                .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
                .map((o) => ({
                  key: String(o.key ?? '').trim(),
                  description: String(o.description ?? '').trim(),
                }))
                .filter((o) => o.key)
            : [
                { key: '合格', description: '符合要求' },
                { key: '不合格', description: '不符合要求' },
              ]
          const passOptions = Array.isArray(x.passOptions)
            ? x.passOptions.map((p) => String(p ?? '').trim()).filter(Boolean)
            : options[0]
              ? [options[0].key]
              : []
          return {
            id: String(x.id ?? `c-${idx + 1}`),
            label: String(x.label ?? `评分项 ${idx + 1}`).trim() || `评分项 ${idx + 1}`,
            evaluator,
            judgeType,
            instructions: String(x.instructions ?? '').trim(),
            maxScore,
            minScore,
            levels,
            options,
            passOptions,
            pythonCode: typeof x.pythonCode === 'string' ? x.pythonCode : '',
            jevModel: typeof x.jevModel === 'string' ? x.jevModel.trim() : '',
            aiPreReview: x.aiPreReview !== false,
            weight: Number.isFinite(Number(x.weight)) && Number(x.weight) > 0 ? Number(x.weight) : 1,
            required: x.required !== false,
          }
        })
    }
  } catch {
    /* ignore */
  }
  return []
}

function normalizeCriterionVerdict(
  c: QualityCriterion,
  raw: {
    passed?: unknown
    score?: unknown
    winner?: unknown
    reason?: unknown
  },
  overridePendingHuman = false,
): CriterionVerdict {
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : undefined
  if (c.judgeType === 'choice') {
    const validKeys = c.options.map((o) => o.key)
    let winner = typeof raw.winner === 'string' ? raw.winner.trim() : ''
    if (!winner && validKeys.length > 0) winner = validKeys[0]
    const passSet = new Set(c.passOptions.length > 0 ? c.passOptions : validKeys.slice(0, 1))
    const passed = typeof raw.passed === 'boolean' ? raw.passed : passSet.has(winner)
    return {
      criterionId: c.id,
      label: c.label,
      evaluator: c.evaluator,
      judgeType: c.judgeType,
      weight: c.weight,
      required: c.required,
      passed,
      score100: passed ? 100 : 0,
      winner: winner || (passed ? '通过' : '未通过'),
      reason,
      pendingHuman: overridePendingHuman || undefined,
    }
  }

  const scoreNum =
    typeof raw.score === 'number' && Number.isFinite(raw.score)
      ? round1(Math.max(0, Math.min(c.maxScore, raw.score)))
      : undefined
  const passed =
    typeof raw.passed === 'boolean'
      ? raw.passed
      : scoreNum !== undefined
        ? scoreNum >= c.minScore
        : false
  const score100 =
    scoreNum !== undefined && c.maxScore > 0
      ? round1((scoreNum / c.maxScore) * 100)
      : passed
        ? 100
        : 0
  return {
    criterionId: c.id,
    label: c.label,
    evaluator: c.evaluator,
    judgeType: c.judgeType,
    weight: c.weight,
    required: c.required,
    passed,
    score: scoreNum,
    maxScore: c.maxScore,
    score100,
    winner: passed ? 'pass' : 'fail',
    reason,
    pendingHuman: overridePendingHuman || undefined,
  }
}

/** 汇总单条数据的所有评分项结果 */
function aggregateRecord(
  rec: QualityItemRecord,
  criteria: QualityCriterion[],
  passThreshold: number,
): QualityItemRecord {
  const verdicts = rec.verdicts
  if (verdicts.length === 0) {
    return { ...rec, passed: true, score100: 100, winner: 'pass' }
  }

  // 仅单项且为选项模式时，winner 直接沿用该项的选中项
  if (criteria.length === 1 && criteria[0].judgeType === 'choice') {
    const v = verdicts[0]
    return {
      ...rec,
      passed: v.passed,
      score100: v.score100,
      winner: v.winner,
      reason: v.reason,
    }
  }

  let weightSum = 0
  let scoreSum = 0
  let allRequiredPassed = true
  const failReasons: string[] = []

  for (const v of verdicts) {
    const w = v.weight > 0 ? v.weight : 1
    weightSum += w
    scoreSum += v.score100 * w
    if (v.required && !v.passed) {
      allRequiredPassed = false
      failReasons.push(`${v.label}${v.reason ? `(${v.reason})` : '未通过'}`)
    }
  }

  const score100 = weightSum > 0 ? round1(scoreSum / weightSum) : 0
  const passed = allRequiredPassed && score100 >= passThreshold
  const summaryReason =
    failReasons.length > 0
      ? `未通过项：${failReasons.join('；')}`
      : verdicts
          .map((v) => v.reason)
          .filter(Boolean)
          .slice(0, 2)
          .join('；') || undefined

  return {
    ...rec,
    passed,
    score100,
    winner: passed ? 'pass' : 'fail',
    reason: summaryReason,
  }
}

/** 执行单个 Python 评分项（一次性处理全部条目） */
async function runPythonCriterion(
  c: QualityCriterion,
  items: unknown[],
  timeoutSec: number,
  nodeId: string,
): Promise<Map<number, CriterionVerdict>> {
  const resultMap = new Map<number, CriterionVerdict>()
  const code = (c.pythonCode ?? '').trim()
  if (!code) {
    throw new Error(`评分项「${c.label}」选择了 Python 脚本，但脚本代码为空`)
  }
  const stdinPayload = JSON.stringify({
    batch: items.length > 1,
    items,
    criterion: {
      id: c.id,
      label: c.label,
      judgeType: c.judgeType,
      instructions: c.instructions,
      maxScore: c.maxScore,
      minScore: c.minScore,
      options: c.options,
      passOptions: c.passOptions,
    },
  })
  const res = await runPythonScript(code, {
    stdin: stdinPayload,
    timeoutMs: Math.max(5, Math.min(300, timeoutSec)) * 1000,
    nodeId: `${nodeId}_${c.id}`,
  })
  if (!res.ok) {
    throw new Error(`评分项「${c.label}」Python 脚本执行失败：${res.stderr || res.stdout || `exit=${res.exitCode}`}`)
  }
  const extracted = extractStrictJson(res.stdout.trim())
  if (!extracted.ok) {
    throw new Error(`评分项「${c.label}」Python 脚本输出不是合法 JSON：${res.stdout.slice(0, 240)}`)
  }
  const val = extracted.value as unknown
  const arr = Array.isArray(val)
    ? val
    : val && typeof val === 'object' && Array.isArray((val as Record<string, unknown>).results)
      ? ((val as Record<string, unknown>).results as unknown[])
      : [val]
  arr.forEach((entry, pos) => {
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>
      const idx = typeof obj.index === 'number' ? obj.index : pos
      resultMap.set(idx, normalizeCriterionVerdict(c, obj))
    }
  })
  return resultMap
}

/** 执行单个 Jev 评分项（并发评估全部条目） */
async function runJevCriterion(
  step: ExecutorContext['step'],
  c: QualityCriterion,
  records: QualityItemRecord[],
  concurrency: number,
): Promise<Map<number, CriterionVerdict>> {
  const resultMap = new Map<number, CriterionVerdict>()
  const fakeStep: ExecutorContext['step'] = {
    ...step,
    params: {
      ...step.params,
      model: c.jevModel || '',
      mode: c.judgeType === 'choice' ? 'choice' : 'score',
      instructions: c.instructions || c.label,
      maxScore: c.maxScore,
      minScore: c.minScore,
      levelsJson: JSON.stringify(c.levels),
      criteriaJson: JSON.stringify(c.options),
    },
  }
  const jevOptions: JevEvalOptions = readJevOptionsFromStep(fakeStep)

  const workerCount = Math.max(1, Math.min(concurrency, records.length))
  let cursor = 0
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < records.length) {
      const pos = cursor++
      const rec = records[pos]
      const rawStr = typeof rec.raw === 'string' ? rec.raw : JSON.stringify(rec.raw)
      const extraMedia = rec.preview.mediaUrl ? [rec.preview.mediaUrl] : undefined
      const jevRes: JevSingleResult = await runJevSingleEvaluation(rawStr, jevOptions, extraMedia)
      const verdict = normalizeCriterionVerdict(c, {
        passed:
          c.judgeType === 'choice'
            ? (c.passOptions.length > 0 ? c.passOptions : c.options.slice(0, 1).map((o) => o.key)).includes(jevRes.winner)
            : jevRes.passed,
        score: jevRes.expectedScore ?? jevRes.score100,
        winner: jevRes.winner,
        reason: jevRes.label,
      })
      resultMap.set(rec.index, verdict)
    }
  })
  await Promise.all(workers)
  return resultMap
}

/** 用智能体统一评估所有 `agent` 项 + 开启了 AI 预审的 `human` 项 */
async function runAgentCriteriaBatch(
  ctx: ExecutorContext,
  targetCriteria: QualityCriterion[],
  records: QualityItemRecord[],
): Promise<Map<string, CriterionVerdict>> {
  // key = `${itemIndex}::${criterionId}`
  const map = new Map<string, CriterionVerdict>()
  if (targetCriteria.length === 0 || records.length === 0) return map

  const boundTools = parseBoundAgentTools(ctx.step)
  const mm = collectStepMultimodalInputs(ctx.step, ctx.resolvedInputs, boundTools)

  const criteriaSpec = targetCriteria.map((c) => ({
    criterionId: c.id,
    label: c.label,
    isHumanPreReview: c.evaluator === 'human',
    judgeType: c.judgeType,
    instructions: c.instructions,
    ...(c.judgeType === 'score'
      ? { maxScore: c.maxScore, minScore: c.minScore, levels: c.levels }
      : { options: c.options, passOptions: c.passOptions }),
  }))

  const itemsPayload = records.map((rec) => ({
    index: rec.index,
    content: rec.raw,
  }))

  const prompt = [
    '请作为专业质量评判智能体，根据下方「评分项列表」逐项对每条内容进行评判。',
    '注意：标记为 `isHumanPreReview: true` 的评分项是给人工审核提供的 AI 预审参考，同样需要客观给出分数/选项与简明理由。',
    '',
    '### 评分项列表',
    '```json',
    JSON.stringify(criteriaSpec, null, 2),
    '```',
    '',
    '### 待评判内容',
    '```json',
    JSON.stringify(itemsPayload, null, 2),
    '```',
    '',
    '### 输出要求（必须严格遵守）',
    '1. 如连入了外部工具且需要查验，可先调用工具获取信息。',
    '2. 最终回复必须包含一个 ```json 代码块，格式严格为：',
    '```json',
    '{"results":[{"index":0,"criteria":[{"criterionId":"评分项id","passed":true,"score":4.2,"winner":"选项key或pass","reason":"简短中文理由"}]}]}',
    '```',
    '3. 每个条目的 criteria 必须覆盖全部评分项的 criterionId；打分项给 score（0~maxScore），选项项给 winner（必须是 options 里的 key）。',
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

  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`智能体质量判断未能输出合法 JSON，原始回复：${rawText.slice(0, 260)}`)
  }

  const criterionById = new Map(targetCriteria.map((c) => [c.id, c]))
  const obj = parsed as Record<string, unknown>
  const rows = Array.isArray(parsed)
    ? parsed
    : Array.isArray(obj.results)
      ? obj.results
      : [obj]

  rows.forEach((row, pos) => {
    if (!row || typeof row !== 'object') return
    const rObj = row as Record<string, unknown>
    const itemIdx = typeof rObj.index === 'number' ? rObj.index : records[pos]?.index ?? pos
    const cList = Array.isArray(rObj.criteria) ? rObj.criteria : []
    for (const cEntry of cList) {
      if (!cEntry || typeof cEntry !== 'object') continue
      const ce = cEntry as Record<string, unknown>
      const cid = String(ce.criterionId ?? ce.id ?? '').trim()
      const cDef = criterionById.get(cid)
      if (!cDef) continue
      const verdict = normalizeCriterionVerdict(cDef, ce, cDef.evaluator === 'human')
      if (cDef.evaluator === 'human') {
        verdict.preReview = {
          passed: verdict.passed,
          score: verdict.score,
          winner: verdict.winner,
          reason: verdict.reason,
        }
      }
      map.set(`${itemIdx}::${cid}`, verdict)
    }
  })

  return map
}

/** 生成最终 outputs 与分支 inactivePorts */
export function finalizeQualityJudgeOutputs(
  batch: boolean,
  criteria: QualityCriterion[],
  records: QualityItemRecord[],
  passThreshold: number,
  topK: number,
): {
  outputs: Record<string, string>
  inactivePorts: string[]
  previewText: string
  logMessage: string
} {
  const aggregated = records.map((r) => aggregateRecord(r, criteria, passThreshold))
  let passedRecords = aggregated.filter((r) => r.passed)
  let failedRecords = aggregated.filter((r) => !r.passed)

  if (batch && topK > 0 && passedRecords.length > topK) {
    passedRecords.sort((a, b) => b.score100 - a.score100)
    const overflow = passedRecords.slice(topK)
    passedRecords = passedRecords.slice(0, topK)
    failedRecords = [...failedRecords, ...overflow]
  }

  const singleChoiceMode = criteria.length === 1 && criteria[0].judgeType === 'choice'
  const choiceOptions = singleChoiceMode ? criteria[0].options : []
  const outputs: Record<string, string> = {}
  const inactivePorts: string[] = []

  if (batch) {
    const passedItems = passedRecords.map((r) => r.raw)
    const failedItems = failedRecords.map((r) => r.raw)
    const summaryPayload = {
      batch: true,
      total: aggregated.length,
      passedCount: passedRecords.length,
      failedCount: failedRecords.length,
      passed: passedRecords.length > 0,
      winner: passedRecords.length > 0 ? 'pass' : 'fail',
      label: `通过 ${passedRecords.length}/${aggregated.length} 条`,
      items: aggregated.map((r) => ({
        index: r.index,
        title: r.preview.title,
        passed: r.passed,
        score100: r.score100,
        winner: r.winner,
        reason: r.reason,
        verdicts: r.verdicts,
      })),
    }
    outputs.RESULT = JSON.stringify(summaryPayload, null, 2)
    outputs.TEXT = outputs.RESULT
    outputs.PASSED = JSON.stringify(passedItems, null, 2)
    outputs.FAILED = JSON.stringify(failedItems, null, 2)

    if (singleChoiceMode && choiceOptions.length > 0) {
      for (const opt of choiceOptions) {
        const matched = aggregated.filter((r) => r.winner === opt.key).map((r) => r.raw)
        const pid = `qj-branch-${opt.key}`
        if (matched.length > 0) outputs[pid] = JSON.stringify(matched, null, 2)
        else inactivePorts.push(pid)
      }
    } else {
      if (passedItems.length > 0) outputs['qj-branch-pass'] = outputs.PASSED
      else inactivePorts.push('qj-branch-pass')
      if (failedItems.length > 0) outputs['qj-branch-fail'] = outputs.FAILED
      else inactivePorts.push('qj-branch-fail')
    }

    return {
      outputs,
      inactivePorts,
      previewText: outputs.RESULT,
      logMessage: `批量质检完成：通过 ${passedRecords.length}/${aggregated.length} 条`,
    }
  }

  const rec = aggregated[0]
  const rawStr = typeof rec.raw === 'string' ? rec.raw : JSON.stringify(rec.raw, null, 2)
  const singlePayload = {
    batch: false,
    passed: rec.passed,
    score100: rec.score100,
    winner: rec.winner,
    reason: rec.reason,
    label: singleChoiceMode
      ? rec.winner
      : rec.passed
        ? `通过 (${rec.score100}分)`
        : `未通过 (${rec.score100}分)`,
    verdicts: rec.verdicts,
  }
  outputs.RESULT = JSON.stringify(singlePayload, null, 2)
  outputs.TEXT = outputs.RESULT
  outputs.PASSED = rec.passed ? rawStr : ''
  outputs.FAILED = rec.passed ? '' : rawStr

  if (singleChoiceMode && choiceOptions.length > 0) {
    const activePort = `qj-branch-${rec.winner}`
    outputs[activePort] = rawStr
    for (const opt of choiceOptions) {
      const pid = `qj-branch-${opt.key}`
      if (pid !== activePort) inactivePorts.push(pid)
    }
  } else {
    const activePort = rec.passed ? 'qj-branch-pass' : 'qj-branch-fail'
    const inactivePort = rec.passed ? 'qj-branch-fail' : 'qj-branch-pass'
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

/** 合并人工按项审阅决定并输出最终结果 */
export function buildOutputsFromHumanDecisions(
  reviewPayload: HumanReviewPayload,
  decisions: HumanItemDecision[],
): {
  outputs: Record<string, string>
  inactivePorts: string[]
  previewText: string
  logMessage: string
} {
  const criteriaById = new Map(reviewPayload.criteria.map((c) => [c.id, c]))
  const decisionByItem = new Map<number, Map<string, HumanCriterionDecision>>()
  for (const d of decisions) {
    const subMap = new Map<string, HumanCriterionDecision>()
    for (const cd of d.criteriaDecisions ?? []) {
      subMap.set(cd.criterionId, cd)
    }
    decisionByItem.set(d.index, subMap)
  }

  const updatedRecords: QualityItemRecord[] = reviewPayload.items.map((rec) => {
    const subMap = decisionByItem.get(rec.index)
    if (!subMap) return rec
    const nextVerdicts = rec.verdicts.map((v) => {
      const dec = subMap.get(v.criterionId)
      if (!dec) return v
      const cDef = criteriaById.get(v.criterionId)
      if (!cDef) return v
      const updated = normalizeCriterionVerdict(cDef, {
        passed: dec.passed,
        score: dec.score ?? v.score,
        winner: dec.winner ?? v.winner,
        reason: dec.reason ?? v.reason,
      })
      return {
        ...updated,
        preReview: v.preReview,
        pendingHuman: false,
      }
    })
    return { ...rec, verdicts: nextVerdicts }
  })

  return finalizeQualityJudgeOutputs(
    reviewPayload.batch,
    reviewPayload.criteria,
    updatedRecords,
    reviewPayload.passThreshold,
    reviewPayload.topK,
  )
}

/** 复合质量判断主执行器：按每个评分项指定的判断方式（Python / Jev / AI / 人工）独立调度并汇总 */
export async function executeQualityJudge(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId } = ctx
  const criteria = parseCriteriaItems(step)
  if (criteria.length === 0) {
    throw new Error('请至少添加一个评分项')
  }

  const passThreshold = Math.max(0, Math.min(100, readNumParam(step, 'passThreshold', 70)))
  const topK = Math.max(0, Math.round(readNumParam(step, 'topK', 0)))
  const mediaField = paramStr(step, 'mediaField', '')
  const concurrency = Math.max(1, Math.min(8, Math.round(readNumParam(step, 'concurrency', 3))))
  const timeoutSec = Math.max(5, Math.min(300, Math.round(readNumParam(step, 'timeoutSec', 30))))

  const { batch, items } = parseInputItems(resolvedInputs)
  if (items.length === 0) {
    const emptyRes = finalizeQualityJudgeOutputs(true, criteria, [], passThreshold, topK)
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
    verdicts: [],
    passed: true,
    score100: 100,
    winner: 'pass',
  }))

  // 存放每个 (itemIndex, criterionId) 的判定结果
  const verdictStore = new Map<string, CriterionVerdict>()

  // 1. 执行所有 Python 评分项
  const pythonCriteria = criteria.filter((c) => c.evaluator === 'python')
  for (let i = 0; i < pythonCriteria.length; i += 1) {
    const c = pythonCriteria[i]
    ctx.onStreamText?.(`正在执行 Python 脚本项：${c.label} (${i + 1}/${pythonCriteria.length})…`)
    const pyMap = await runPythonCriterion(c, items, timeoutSec, step.id)
    for (const [idx, v] of pyMap.entries()) {
      verdictStore.set(`${idx}::${c.id}`, v)
    }
  }

  // 2. 执行所有 Jev 评分项
  const jevCriteria = criteria.filter((c) => c.evaluator === 'jev')
  for (let i = 0; i < jevCriteria.length; i += 1) {
    const c = jevCriteria[i]
    ctx.onStreamText?.(`正在执行 Jev 模型项：${c.label} (${i + 1}/${jevCriteria.length})…`)
    const jevMap = await runJevCriterion(step, c, records, concurrency)
    for (const [idx, v] of jevMap.entries()) {
      verdictStore.set(`${idx}::${c.id}`, v)
    }
  }

  // 3. 统一通过智能体执行所有 `agent` 评分项 + 开启 AI 预审的 `human` 评分项
  const agentAndPreReviewCriteria = criteria.filter(
    (c) => c.evaluator === 'agent' || (c.evaluator === 'human' && c.aiPreReview !== false),
  )
  if (agentAndPreReviewCriteria.length > 0) {
    ctx.onStreamText?.(
      `正在由智能体评判 ${agentAndPreReviewCriteria.length} 个评分项（${agentAndPreReviewCriteria.map((c) => c.label).join('、')}）…`,
    )
    const aiMap = await runAgentCriteriaBatch(ctx, agentAndPreReviewCriteria, records)
    for (const [k, v] of aiMap.entries()) {
      verdictStore.set(k, v)
    }
  }

  // 组装每条数据的所有评分项结果（保持配置顺序）
  for (const rec of records) {
    rec.verdicts = criteria.map((c) => {
      const existing = verdictStore.get(`${rec.index}::${c.id}`)
      if (existing) return existing
      return normalizeCriterionVerdict(
        c,
        {
          passed: true,
          score: c.judgeType === 'score' ? c.minScore : undefined,
          winner: c.judgeType === 'choice' ? c.options[0]?.key : 'pass',
        },
        c.evaluator === 'human',
      )
    })
  }

  const hasHumanCriteria = criteria.some((c) => c.evaluator === 'human')
  if (hasHumanCriteria) {
    const aggregatedPreview = records.map((r) => aggregateRecord(r, criteria, passThreshold))
    const reviewPayload: HumanReviewPayload = {
      runId,
      stepId: step.id,
      title: step.title,
      batch,
      passThreshold,
      topK,
      criteria,
      items: aggregatedPreview,
      createdAt: Date.now(),
    }
    const humanCount = criteria.filter((c) => c.evaluator === 'human').length
    return {
      handled: true,
      waitForHuman: true,
      outputs: {
        __HUMAN_REVIEW__: JSON.stringify(reviewPayload),
      },
      previewText: `等待人工审核（${records.length} 条 · ${humanCount} 个待审项）`,
      reason: `节点「${step.title}」有 ${humanCount} 个评分项等待人工审核（共 ${records.length} 条）`,
    }
  }

  const final = finalizeQualityJudgeOutputs(batch, criteria, records, passThreshold, topK)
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
