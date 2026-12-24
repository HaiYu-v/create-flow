import { extractStrictJson, parseBoundAgentTools } from '../../agent/index'
import { runPythonScript } from '../../runners/pythonScriptRunner'
import { materializeArtifactRefsForExternal, resolveArtifactPath } from '../../storage/artifactStore'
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
  type JevMultiQuestion,
  type JevSingleResult,
} from './jev'

export type CriterionEvaluator = 'agent' | 'jev' | 'python' | 'human'
export type CriterionJudgeType = 'score' | 'choice'

export interface QualityCriterion {
  id: string
  label: string
  evaluator: CriterionEvaluator
  inheritEvaluator?: boolean
  judgeType: CriterionJudgeType
  instructions: string
  maxScore: number
  minScore: number
  levels: string[]
  options: ChoiceOption[]
  passOptions: string[]
  pythonCode?: string
  jevModel?: string
  aiPreReview?: boolean
  weight: number
  required: boolean
  children?: QualityCriterion[]
}

interface ResolvedLeaf {
  criterion: QualityCriterion
  effectiveEvaluator: CriterionEvaluator
  effectiveJevModel: string
  parentId: string | null
  parentInstructions: string
  pathLabel: string
}

export interface CriterionVerdict {
  criterionId: string
  label: string
  pathLabel?: string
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
  isGroup?: boolean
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
  /** 所有叶子评分项结果 */
  verdicts: CriterionVerdict[]
  /** 所有父分组节点的自底向上聚合结果（按 groupId 索引展示） */
  groupVerdicts?: CriterionVerdict[]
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
  enableScoreThreshold?: boolean
  includeBranchDetails?: boolean
  passThreshold: number
  topK: number
  /** 树形原始评分项定义 */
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
  if (/(?:^artifact:\/\/|\/api\/media\/)(img|ima)-/i.test(s)) return 'image'
  if (/(?:^artifact:\/\/|\/api\/media\/)(vid|video)-/i.test(s)) return 'video'
  if (/(?:^artifact:\/\/|\/api\/media\/)(aud|audio)-/i.test(s)) return 'audio'
  if (/^artifact:\/\//i.test(s) || /\/api\/media\//i.test(s)) {
    const localPath = resolveArtifactPath(s)
    if (localPath) {
      if (IMAGE_EXT_RE.test(localPath)) return 'image'
      if (VIDEO_EXT_RE.test(localPath)) return 'video'
      if (AUDIO_EXT_RE.test(localPath)) return 'audio'
    }
  }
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

function parseInputItems(
  resolvedInputs: Record<string, string>,
  requireJson = false,
): { batch: boolean; items: unknown[]; rawInput: string; inputError?: string } {
  const entries = Object.entries(resolvedInputs)
  // multiple 端口在 stepBuilder 中会同时生成 input#<srcId> 槽位键与 <节点名>/input 别名，优先按槽位键取值避免重复拼接
  const slotValues = entries
    .filter(([k]) => k.startsWith('input#'))
    .map(([, v]) => String(v ?? '').trim())
    .filter(Boolean)

  let values: string[]
  if (slotValues.length > 0) {
    values = slotValues
  } else if (String(resolvedInputs.input ?? '').trim()) {
    values = [String(resolvedInputs.input).trim()]
  } else if (String(resolvedInputs.in ?? '').trim()) {
    values = [String(resolvedInputs.in).trim()]
  } else {
    values = Array.from(
      new Set(entries.map(([, v]) => String(v ?? '').trim()).filter(Boolean)),
    )
  }

  const rawText = values.join('\n\n').trim()
  if (!rawText) {
    return requireJson
      ? { batch: false, items: [''], rawInput: '', inputError: '待判断内容为空，判定未通过' }
      : { batch: false, items: [''], rawInput: '' }
  }

  // 支持纯 JSON、```json 代码块包裹的 JSON、以及前后带简短说明的嵌套 JSON
  const parseOneJson = (text: string): { ok: true; value: unknown; formatted: string } | { ok: false } => {
    try {
      const direct = JSON.parse(text) as unknown
      if (direct && typeof direct === 'object') {
        return { ok: true, value: direct, formatted: text }
      }
    } catch {
      /* fallback to extractStrictJson */
    }
    const extracted = extractStrictJson(text)
    if (extracted.ok && extracted.value && typeof extracted.value === 'object') {
      return { ok: true, value: extracted.value, formatted: extracted.formatted }
    }
    return { ok: false }
  }

  // 多路输入时逐路解析，避免拼成 `{...}\n\n{...}` 导致合法 JSON 变成非法 JSON
  if (values.length > 1) {
    const parsedItems: unknown[] = []
    let anyParsed = false
    for (const v of values) {
      const res = parseOneJson(v)
      if (res.ok) {
        anyParsed = true
        if (Array.isArray(res.value)) parsedItems.push(...res.value)
        else parsedItems.push(res.value)
      } else if (!requireJson) {
        parsedItems.push(v)
      }
    }
    if (anyParsed && (!requireJson || parsedItems.length > 0)) {
      return { batch: true, items: parsedItems, rawInput: JSON.stringify(parsedItems, null, 2) }
    }
  }

  const single = parseOneJson(rawText)
  if (single.ok) {
    const parsed = single.value
    if (Array.isArray(parsed)) return { batch: true, items: parsed, rawInput: single.formatted }
    if (parsed && typeof parsed === 'object') {
      // 判断器（requireJson=true）接收单个 JSON 对象时原样整体判断，不拆包内部数组字段，保证通过/失败口原封不动输出原输入
      if (!requireJson) {
        const obj = parsed as Record<string, unknown>
        for (const k of ['items', 'list', 'data', 'results', 'passed', 'records']) {
          if (Array.isArray(obj[k])) return { batch: true, items: obj[k] as unknown[], rawInput: single.formatted }
        }
      }
      return { batch: false, items: [parsed], rawInput: single.formatted }
    }
  }
  if (requireJson) {
    const preview = rawText.replace(/\s+/g, ' ').slice(0, 120)
    return {
      batch: false,
      items: [rawText],
      rawInput: rawText,
      inputError: `输入不是合法 JSON（对象或数组），判定未通过；当前收到：${preview}${rawText.length > 120 ? '…' : ''}`,
    }
  }
  return { batch: false, items: [rawText], rawInput: rawText }
}

function normalizeCriteriaTree(rawArr: unknown[], prefix = 'c'): QualityCriterion[] {
  return rawArr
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
        Math.min(
          maxScore,
          Number.isFinite(Number(x.minScore))
            ? Number(x.minScore)
            : maxScore === 5
              ? 3.5
              : Math.round(maxScore * 0.7),
        ),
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
      const id = String(x.id ?? `${prefix}-${idx + 1}`)
      const children =
        Array.isArray(x.children) && x.children.length > 0
          ? normalizeCriteriaTree(x.children, id)
          : undefined
      return {
        id,
        label: String(x.label ?? `评分项 ${idx + 1}`).trim() || `评分项 ${idx + 1}`,
        evaluator,
        inheritEvaluator: x.inheritEvaluator === false ? false : true,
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
        ...(children ? { children } : {}),
      }
    })
}

function parseCriteriaItems(step: ExecutorContext['step']): QualityCriterion[] {
  const raw = paramStr(step, 'criteriaItemsJson', '[]')
  try {
    const arr = JSON.parse(raw) as unknown
    if (Array.isArray(arr) && arr.length > 0) {
      return normalizeCriteriaTree(arr)
    }
  } catch {
    /* ignore */
  }
  return []
}

/** 收集两层树中的所有叶子评分项：严格仅由第一层决定谁来判（evaluator / jevModel / aiPreReview） */
function collectResolvedLeaves(nodes: QualityCriterion[]): ResolvedLeaf[] {
  const out: ResolvedLeaf[] = []
  for (const top of nodes) {
    const groupEvaluator = top.evaluator
    const groupJevModel = top.jevModel || ''
    if (top.children && top.children.length > 0) {
      for (const child of top.children) {
        out.push({
          criterion: {
            ...child,
            evaluator: groupEvaluator,
            aiPreReview: top.aiPreReview !== false,
          },
          effectiveEvaluator: groupEvaluator,
          effectiveJevModel: groupJevModel,
          parentId: top.id,
          parentInstructions: top.instructions,
          pathLabel: `${top.label} / ${child.label}`,
        })
      }
    } else {
      out.push({
        criterion: top,
        effectiveEvaluator: groupEvaluator,
        effectiveJevModel: groupJevModel,
        parentId: null,
        parentInstructions: '',
        pathLabel: top.label,
      })
    }
  }
  return out
}

function normalizeCriterionVerdict(
  leaf: ResolvedLeaf,
  raw: {
    passed?: unknown
    score?: unknown
    winner?: unknown
    reason?: unknown
  },
  overridePendingHuman = false,
): CriterionVerdict {
  const c = leaf.criterion
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : undefined
  if (c.judgeType === 'choice') {
    const validKeys = c.options.map((o) => o.key)
    let winner = typeof raw.winner === 'string' ? raw.winner.trim() : ''
    if (!winner && validKeys.length > 0) winner = validKeys[0]
    const passSet = new Set(c.passOptions.length > 0 ? c.passOptions : validKeys.slice(0, 1))
    const hasValidWinner = validKeys.length > 0 && validKeys.includes(winner)
    const passed = hasValidWinner
      ? passSet.has(winner)
      : typeof raw.passed === 'boolean'
        ? raw.passed
        : passSet.has(winner)
    return {
      criterionId: c.id,
      label: c.label,
      pathLabel: leaf.pathLabel,
      evaluator: leaf.effectiveEvaluator,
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
    scoreNum !== undefined
      ? scoreNum >= c.minScore && raw.passed !== false
      : typeof raw.passed === 'boolean'
        ? raw.passed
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
    pathLabel: leaf.pathLabel,
    evaluator: leaf.effectiveEvaluator,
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

/** 树形自底向上聚合：先计算每个父分组的综合分与是否通过，再汇总顶层结果 */
function aggregateTreeRecord(
  rec: QualityItemRecord,
  criteriaTree: QualityCriterion[],
  passThreshold: number,
  enableScoreThreshold = false,
): QualityItemRecord {
  const leafById = new Map(rec.verdicts.map((v) => [v.criterionId, v]))
  const groupVerdicts: CriterionVerdict[] = []
  const failReasons: string[] = []
  let anyRequiredLeafFailed = false

  const evalNode = (
    node: QualityCriterion,
    parentEval: CriterionEvaluator | null,
  ): { passed: boolean; score100: number; weight: number; required: boolean; winner: string } => {
    const effEval: CriterionEvaluator =
      parentEval && node.inheritEvaluator !== false ? parentEval : node.evaluator

    if (!node.children || node.children.length === 0) {
      const v = leafById.get(node.id)
      if (!v) {
        return { passed: true, score100: 100, weight: node.weight, required: node.required, winner: 'pass' }
      }
      if (v.required && !v.passed) {
        anyRequiredLeafFailed = true
        failReasons.push(`${v.pathLabel || v.label}${v.reason ? `(${v.reason})` : '未通过'}`)
      }
      return {
        passed: v.passed,
        score100: v.score100,
        weight: v.weight,
        required: v.required,
        winner: v.winner,
      }
    }

    let wSum = 0
    let sSum = 0
    let allReqOk = true
    for (const child of node.children) {
      const sub = evalNode(child, effEval)
      const w = sub.weight > 0 ? sub.weight : 1
      wSum += w
      sSum += sub.score100 * w
      if (sub.required && !sub.passed) allReqOk = false
    }
    const groupScore100 = wSum > 0 ? round1(sSum / wSum) : 100
    const groupPassed = allReqOk && (!enableScoreThreshold || groupScore100 >= passThreshold)
    groupVerdicts.push({
      criterionId: node.id,
      label: node.label,
      evaluator: effEval,
      judgeType: 'score',
      weight: node.weight,
      required: node.required,
      passed: groupPassed,
      score100: groupScore100,
      winner: groupPassed ? 'pass' : 'fail',
      isGroup: true,
    })
    return {
      passed: groupPassed,
      score100: groupScore100,
      weight: node.weight,
      required: node.required,
      winner: groupPassed ? 'pass' : 'fail',
    }
  }

  // 仅单项叶子且为选项模式时，直接沿用该选项 winner
  if (
    criteriaTree.length === 1 &&
    (!criteriaTree[0].children || criteriaTree[0].children.length === 0) &&
    criteriaTree[0].judgeType === 'choice'
  ) {
    const v = leafById.get(criteriaTree[0].id)
    if (v) {
      return {
        ...rec,
        groupVerdicts: [],
        passed: v.passed,
        score100: v.score100,
        winner: v.winner,
        reason: v.reason,
      }
    }
  }

  let rootWSum = 0
  let rootSSum = 0
  let rootReqOk = true
  for (const top of criteriaTree) {
    const res = evalNode(top, null)
    const w = res.weight > 0 ? res.weight : 1
    rootWSum += w
    rootSSum += res.score100 * w
    if (res.required && !res.passed) rootReqOk = false
  }

  const score100 = rootWSum > 0 ? round1(rootSSum / rootWSum) : 100
  // 任意必过子项未通过直接一票否决；仅开启加权分数线开关时才额外要求综合分达标
  const passed =
    !anyRequiredLeafFailed && rootReqOk && (!enableScoreThreshold || score100 >= passThreshold)
  const summaryReason =
    failReasons.length > 0
      ? `未通过项：${failReasons.join('；')}`
      : rec.verdicts
          .map((v) => v.reason)
          .filter(Boolean)
          .slice(0, 2)
          .join('；') || undefined

  return {
    ...rec,
    groupVerdicts,
    passed,
    score100,
    winner: passed ? 'pass' : 'fail',
    reason: summaryReason,
  }
}

/** 执行单个或分组 Python 评分脚本 */
async function runPythonLeavesBatch(
  code: string,
  batchLabel: string,
  leaves: ResolvedLeaf[],
  items: unknown[],
  timeoutSec: number,
  nodeId: string,
): Promise<Map<string, CriterionVerdict>> {
  const resultMap = new Map<string, CriterionVerdict>()
  const trimmed = code.trim()
  if (!trimmed) {
    throw new Error(`Python 评分项「${batchLabel}」脚本代码为空`)
  }
  const leafById = new Map(leaves.map((l) => [l.criterion.id, l]))
  // 外部 Python 脚本不认识 artifact:// 逻辑句柄，传入前统一转为真实本地文件路径
  const externalItems = materializeArtifactRefsForExternal(items)
  const stdinPayload = JSON.stringify({
    batch: externalItems.length > 1,
    items: externalItems,
    criteria: leaves.map((l) => ({
      id: l.criterion.id,
      label: l.criterion.label,
      pathLabel: l.pathLabel,
      judgeType: l.criterion.judgeType,
      instructions: l.criterion.instructions,
      maxScore: l.criterion.maxScore,
      minScore: l.criterion.minScore,
      options: l.criterion.options,
      passOptions: l.criterion.passOptions,
    })),
    // 兼容单项脚本读取 criterion 字段
    criterion: leaves.length === 1 ? leaves[0].criterion : undefined,
  })
  const res = await runPythonScript(trimmed, {
    stdin: stdinPayload,
    timeoutMs: Math.max(5, Math.min(300, timeoutSec)) * 1000,
    nodeId,
  })
  if (!res.ok) {
    throw new Error(`Python 评分项「${batchLabel}」执行失败：${res.stderr || res.stdout || `exit=${res.exitCode}`}`)
  }
  const extracted = extractStrictJson(res.stdout.trim())
  if (!extracted.ok) {
    throw new Error(`Python 评分项「${batchLabel}」输出不是合法 JSON：${res.stdout.slice(0, 240)}`)
  }
  const val = extracted.value as unknown
  const arr = Array.isArray(val)
    ? val
    : val && typeof val === 'object' && Array.isArray((val as Record<string, unknown>).results)
      ? ((val as Record<string, unknown>).results as unknown[])
      : [val]

  arr.forEach((entry, pos) => {
    if (!entry || typeof entry !== 'object') return
    const obj = entry as Record<string, unknown>
    const idx = typeof obj.index === 'number' ? obj.index : pos
    // 支持分组多子项格式：{ index: 0, criteria: [{ criterionId, passed, score, reason }] }
    if (Array.isArray(obj.criteria)) {
      for (const ce of obj.criteria) {
        if (!ce || typeof ce !== 'object') continue
        const cObj = ce as Record<string, unknown>
        const cid = String(cObj.criterionId ?? cObj.id ?? '').trim()
        const leaf = leafById.get(cid)
        if (leaf) {
          resultMap.set(`${idx}::${cid}`, normalizeCriterionVerdict(leaf, cObj))
        }
      }
    } else if (leaves.length === 1) {
      const leaf = leaves[0]
      resultMap.set(`${idx}::${leaf.criterion.id}`, normalizeCriterionVerdict(leaf, obj))
    } else {
      const cid = String(obj.criterionId ?? obj.id ?? '').trim()
      const leaf = leafById.get(cid)
      if (leaf) {
        resultMap.set(`${idx}::${cid}`, normalizeCriterionVerdict(leaf, obj))
      }
    }
  })
  return resultMap
}

/** 一次 Jev multi 请求同时评完同模型下的多个评分项！ */
async function runJevMultiLeavesBatch(
  step: ExecutorContext['step'],
  jevModel: string,
  leaves: ResolvedLeaf[],
  records: QualityItemRecord[],
  concurrency: number,
): Promise<Map<string, CriterionVerdict>> {
  const resultMap = new Map<string, CriterionVerdict>()
  if (leaves.length === 0 || records.length === 0) return resultMap

  const isMulti = leaves.length > 1
  const singleLeaf = leaves[0]

  const multiQuestions: JevMultiQuestion[] = leaves.map((l) => {
    const c = l.criterion
    const fullInstr = [l.parentInstructions, c.instructions || c.label].filter(Boolean).join('；')
    if (c.judgeType === 'choice') {
      return {
        key: c.id,
        label: c.label,
        type: 'choice',
        instructions: fullInstr,
        criteria: c.options,
        passValues: c.passOptions.length > 0 ? c.passOptions : c.options.slice(0, 1).map((o) => o.key),
        weight: c.weight,
        required: c.required,
      }
    }
    return {
      key: c.id,
      label: c.label,
      type: 'score',
      instructions: fullInstr,
      maxScore: c.maxScore,
      minScore: c.minScore,
      levels: c.levels,
      weight: c.weight,
      required: c.required,
    }
  })

  const fakeStep: ExecutorContext['step'] = {
    ...step,
    params: {
      ...step.params,
      // 质量检测统一走设置里配置好的全局 Jev（不再用单个评分项里的 jevModel 覆盖）
      mode: isMulti ? 'multi' : singleLeaf.criterion.judgeType === 'choice' ? 'choice' : 'score',
      instructions: isMulti
        ? ''
        : [singleLeaf.parentInstructions, singleLeaf.criterion.instructions || singleLeaf.criterion.label]
            .filter(Boolean)
            .join('；'),
      maxScore: singleLeaf.criterion.maxScore,
      minScore: singleLeaf.criterion.minScore,
      levelsJson: JSON.stringify(singleLeaf.criterion.levels),
      criteriaJson: JSON.stringify(singleLeaf.criterion.options),
      questionsJson: JSON.stringify(multiQuestions),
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

      if (isMulti && Array.isArray(jevRes.dimensions)) {
        const dimByKey = new Map(jevRes.dimensions.map((d) => [d.key, d]))
        for (const leaf of leaves) {
          const d = dimByKey.get(leaf.criterion.id)
          if (!d) continue
          const c = leaf.criterion
          const passSet = new Set(
            c.passOptions.length > 0 ? c.passOptions : c.options.slice(0, 1).map((o) => o.key),
          )
          resultMap.set(
            `${rec.index}::${c.id}`,
            normalizeCriterionVerdict(leaf, {
              passed: c.judgeType === 'choice' ? passSet.has(d.winner) : d.passed,
              score: d.expectedScore ?? d.score100,
              winner: d.winner,
              reason:
                d.reason ||
                `${d.label}: ${d.expectedScore !== undefined ? `${d.expectedScore}/${d.maxScore ?? c.maxScore}` : d.winner}`,
            }),
          )
        }
      } else {
        const c = singleLeaf.criterion
        const passSet = new Set(
          c.passOptions.length > 0 ? c.passOptions : c.options.slice(0, 1).map((o) => o.key),
        )
        resultMap.set(
          `${rec.index}::${c.id}`,
          normalizeCriterionVerdict(singleLeaf, {
            passed: c.judgeType === 'choice' ? passSet.has(jevRes.winner) : jevRes.passed,
            score: jevRes.expectedScore ?? jevRes.score100,
            winner: jevRes.winner,
            reason: jevRes.label,
          }),
        )
      }
    }
  })
  await Promise.all(workers)
  return resultMap
}

/** 用智能体一次批量评估全部 `agent` 叶子 + 开启 AI 预审的 `human` 叶子 */
async function runAgentCriteriaBatch(
  ctx: ExecutorContext,
  targetLeaves: ResolvedLeaf[],
  records: QualityItemRecord[],
): Promise<Map<string, CriterionVerdict>> {
  const map = new Map<string, CriterionVerdict>()
  if (targetLeaves.length === 0 || records.length === 0) return map

  const boundTools = parseBoundAgentTools(ctx.step)
  const mm = collectStepMultimodalInputs(ctx.step, ctx.resolvedInputs, boundTools)

  const criteriaSpec = targetLeaves.map((l) => {
    const c = l.criterion
    return {
      criterionId: c.id,
      path: l.pathLabel,
      label: c.label,
      isHumanPreReview: l.effectiveEvaluator === 'human',
      judgeType: c.judgeType,
      instructions: [l.parentInstructions, c.instructions].filter(Boolean).join('；'),
      ...(c.judgeType === 'score'
        ? { maxScore: c.maxScore, minScore: c.minScore, levels: c.levels }
        : { options: c.options, passOptions: c.passOptions }),
    }
  })

  const itemsPayload = records.map((rec) => ({
    index: rec.index,
    content: rec.raw,
  }))

  const prompt = [
    '请作为专业质量评判智能体，一次性对下方树形评分项中的全部子项逐一评判。',
    '注意：标记为 `isHumanPreReview: true` 的项是给人工审核提供的 AI 预审参考，同样需要客观给出分数/选项与简明理由。',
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
    throw new Error(`智能体质量评判未能输出合法 JSON，原始回复：${rawText.slice(0, 260)}`)
  }

  const leafById = new Map(targetLeaves.map((l) => [l.criterion.id, l]))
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
      const leaf = leafById.get(cid)
      if (!leaf) continue
      const verdict = normalizeCriterionVerdict(leaf, ce, leaf.effectiveEvaluator === 'human')
      if (leaf.effectiveEvaluator === 'human') {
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
  criteriaTree: QualityCriterion[],
  records: QualityItemRecord[],
  passThreshold: number,
  topK: number,
  enableScoreThreshold = false,
  rawInput?: string,
  includeBranchDetails = false,
): {
  outputs: Record<string, string>
  inactivePorts: string[]
  previewText: string
  logMessage: string
} {
  const aggregated = records.map((r) =>
    aggregateTreeRecord(r, criteriaTree, passThreshold, enableScoreThreshold),
  )
  let passedRecords = aggregated.filter((r) => r.passed)
  let failedRecords = aggregated.filter((r) => !r.passed)

  if (batch && topK > 0 && passedRecords.length > topK) {
    passedRecords.sort((a, b) => b.score100 - a.score100)
    const overflow = passedRecords.slice(topK)
    passedRecords = passedRecords.slice(0, topK)
    failedRecords = [...failedRecords, ...overflow]
  }

  const singleChoiceMode =
    criteriaTree.length === 1 &&
    (!criteriaTree[0].children || criteriaTree[0].children.length === 0) &&
    criteriaTree[0].judgeType === 'choice'
  const choiceOptions = singleChoiceMode ? criteriaTree[0].options : []
  const outputs: Record<string, string> = {}
  const inactivePorts: string[] = []

  // 每条命中分支只发送一次，实际端口和兼容别名共用同一份数据。
  function writeBranch(passed: boolean, input: unknown, details: object, original?: string) {
    let value: string
    if (includeBranchDetails) {
      value = JSON.stringify({ input, details }, null, 2)
    } else if (original?.trim()) {
      value = original
    } else {
      value = typeof input === 'string' ? input : JSON.stringify(input, null, 2)
    }
    outputs[passed ? 'PASSED' : 'FAILED'] = value
    outputs[passed ? 'qj-branch-pass' : 'qj-branch-fail'] = value
  }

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
        groupVerdicts: r.groupVerdicts,
      })),
    }
    outputs.RESULT = JSON.stringify(summaryPayload, null, 2)
    outputs.TEXT = outputs.RESULT

    if (singleChoiceMode && choiceOptions.length > 0) {
      for (const opt of choiceOptions) {
        const matched = aggregated.filter((r) => r.winner === opt.key).map((r) => r.raw)
        const pid = `qj-branch-${opt.key}`
        if (matched.length > 0) outputs[pid] = JSON.stringify(matched, null, 2)
        else inactivePorts.push(pid)
      }
    } else {
      if (passedItems.length > 0) {
        writeBranch(true, passedItems, summaryPayload, failedItems.length ? undefined : rawInput)
      } else {
        inactivePorts.push('qj-branch-pass', 'PASSED')
      }
      if (failedItems.length > 0) {
        writeBranch(false, failedItems, summaryPayload, passedItems.length ? undefined : rawInput)
      } else {
        inactivePorts.push('qj-branch-fail', 'FAILED')
      }
    }

    return {
      outputs,
      inactivePorts,
      previewText: outputs.RESULT,
      logMessage: `批量质检完成：通过 ${passedRecords.length}/${aggregated.length} 条`,
    }
  }

  const rec = aggregated[0]
  const fallbackRawStr = typeof rec.raw === 'string' ? rec.raw : JSON.stringify(rec.raw, null, 2)
  const rawStr = rawInput && rawInput.trim() ? rawInput : fallbackRawStr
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
    groupVerdicts: rec.groupVerdicts,
  }
  outputs.RESULT = JSON.stringify(singlePayload, null, 2)
  outputs.TEXT = outputs.RESULT

  if (singleChoiceMode && choiceOptions.length > 0) {
    const activePort = `qj-branch-${rec.winner}`
    outputs[activePort] = rawStr
    for (const opt of choiceOptions) {
      const pid = `qj-branch-${opt.key}`
      if (pid !== activePort) inactivePorts.push(pid)
    }
  } else if (rec.passed) {
    writeBranch(true, rec.raw, singlePayload, rawStr)
    inactivePorts.push('qj-branch-fail', 'FAILED')
  } else {
    writeBranch(false, rec.raw, singlePayload, rawStr)
    inactivePorts.push('qj-branch-pass', 'PASSED')
  }

  return {
    outputs,
    inactivePorts,
    previewText: outputs.RESULT,
    logMessage: singlePayload.label,
  }
}

/** 合并人工按项审阅决定并按树形自底向上汇总 */
export function buildOutputsFromHumanDecisions(
  reviewPayload: HumanReviewPayload,
  decisions: HumanItemDecision[],
): {
  outputs: Record<string, string>
  inactivePorts: string[]
  previewText: string
  logMessage: string
} {
  const leaves = collectResolvedLeaves(reviewPayload.criteria)
  const leafById = new Map(leaves.map((l) => [l.criterion.id, l]))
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
      const leaf = leafById.get(v.criterionId)
      if (!leaf) return v
      const updated = normalizeCriterionVerdict(leaf, {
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
    reviewPayload.enableScoreThreshold === true,
    undefined,
    reviewPayload.includeBranchDetails === true,
  )
}

/** 查找树中指定 id 的节点 */
function findNodeInTree(nodes: QualityCriterion[], id: string): QualityCriterion | null {
  for (const n of nodes) {
    if (n.id === id) return n
    if (n.children) {
      const hit = findNodeInTree(n.children, id)
      if (hit) return hit
    }
  }
  return null
}

/** 使用当前智能体根据评分项定义自动编写可复用的 Python 质检脚本 */
async function generatePythonScriptWithCurrentAgent(
  ctx: ExecutorContext,
  groupLabel: string,
  groupInstructions: string,
  leaves: ResolvedLeaf[],
  sampleItems: unknown[],
): Promise<string> {
  const isGroup = leaves.length > 1
  const criteriaSpec = leaves.map((l) => ({
    criterionId: l.criterion.id,
    label: l.criterion.label,
    judgeType: l.criterion.judgeType,
    instructions: [groupInstructions, l.criterion.instructions].filter(Boolean).join('；'),
    ...(l.criterion.judgeType === 'score'
      ? { maxScore: l.criterion.maxScore, minScore: l.criterion.minScore }
      : { options: l.criterion.options, passOptions: l.criterion.passOptions }),
  }))

  const outputFormat = isGroup
    ? `{"results":[{"index":0,"criteria":[{"criterionId":"评分项id","passed":true,"score":5,"winner":"选项key或pass","reason":"简短中文原因"}]}]}`
    : `{"results":[{"index":0,"passed":true,"score":5,"winner":"选项key或pass","reason":"简短中文原因"}]}`

  const prompt = [
    `请为质量评判分组「${groupLabel}」编写一段可直接执行的 Python 3 质检脚本（仅使用 Python 标准库，确保零第三方依赖可直接运行）。`,
    '',
    '### 评分项要求',
    '```json',
    JSON.stringify(criteriaSpec, null, 2),
    '```',
    '',
    sampleItems.length > 0
      ? `### 输入数据样本（供参考字段结构）\n\`\`\`json\n${JSON.stringify(sampleItems.slice(0, 2), null, 2).slice(0, 1200)}\n\`\`\``
      : '',
    '',
    '### 脚本输入输出协议（必须严格遵守）',
    '1. 从 `sys.stdin.read()` 读取 UTF-8 JSON：`payload = json.loads(sys.stdin.read() or "{}")`，其中 `items = payload.get("items", [])`。',
    '2. 对 `items` 中每一条（带索引 `idx`）按评分项要求执行确定性检查。',
    `3. 最后仅通过 \`print(json.dumps(..., ensure_ascii=False))\` 输出严格合法 JSON，格式为：`,
    outputFormat,
    '4. 只输出一个 ```python 代码块，不要输出多余解释。',
  ]
    .filter(Boolean)
    .join('\n')

  const turn = await runSmartAgentPipelineTurn(ctx, {
    singleTurn: true,
    prompt,
    userImages: [],
    userVideos: [],
    boundTools: [],
  })
  const raw = (turn.outputs?.TEXT ?? turn.previewText ?? '').trim()
  const pyMatch = /```(?:python|py)?\s*([\s\S]*?)```/i.exec(raw)
  const code = (pyMatch?.[1] ?? raw).trim()
  if (!code) {
    throw new Error(`智能体未能为「${groupLabel}」生成有效的 Python 质检脚本`)
  }
  return code
}

/** 树形复合质量评判主执行器：同组 Jev 一次 multi 请求、AI 一次批量评完、Py 由智能体写好并复用，人工在组件内完成 */
export async function executeQualityJudge(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId } = ctx
  const criteriaTree = parseCriteriaItems(step)
  const leaves = collectResolvedLeaves(criteriaTree)
  if (leaves.length === 0) {
    throw new Error('请至少添加一个评分项')
  }

  const includeBranchDetails = step.type === 'judge' &&
    (step.params?.includeBranchDetails === true || step.params?.includeBranchDetails === 'true')
  const enableScoreThreshold =
    step.params?.enableScoreThreshold === true || step.params?.enableScoreThreshold === 'true'
  const passThreshold = Math.max(0, Math.min(100, readNumParam(step, 'passThreshold', 70)))
  const topK = Math.max(0, Math.round(readNumParam(step, 'topK', 0)))
  const mediaField = paramStr(step, 'mediaField', '')
  const concurrency = Math.max(1, Math.min(8, Math.round(readNumParam(step, 'concurrency', 3))))
  const timeoutSec = Math.max(5, Math.min(300, Math.round(readNumParam(step, 'timeoutSec', 30))))

  const { batch, items, rawInput, inputError } = parseInputItems(resolvedInputs, step.type === 'judge')
  if (inputError) {
    const failRecord: QualityItemRecord = {
      index: 0,
      raw: items[0] ?? rawInput,
      preview: buildItemPreview(items[0] ?? rawInput, mediaField),
      verdicts: leaves.map((leaf) =>
        normalizeCriterionVerdict(leaf, {
          passed: false,
          score: leaf.criterion.judgeType === 'score' ? leaf.criterion.minScore : 0,
          winner: 'fail',
          reason: inputError,
        }),
      ),
      passed: false,
      score100: 0,
      winner: 'fail',
      reason: inputError,
    }
    const failRes = finalizeQualityJudgeOutputs(
      false,
      criteriaTree,
      [failRecord],
      passThreshold,
      topK,
      enableScoreThreshold,
      rawInput,
      includeBranchDetails,
    )
    return {
      handled: true,
      outputs: failRes.outputs,
      inactivePorts: failRes.inactivePorts,
      previewText: failRes.previewText,
      logMessage: inputError,
    }
  }
  if (items.length === 0) {
    const emptyRes = finalizeQualityJudgeOutputs(
      true,
      criteriaTree,
      [],
      passThreshold,
      topK,
      enableScoreThreshold,
    )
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

  const verdictStore = new Map<string, CriterionVerdict>()
  let criteriaTreeMutated = false

  // 1. 执行 Python 评分项（按顶层 Python 分组/单项执行；若脚本为空则先由当前智能体编写并写回节点复用）
  for (const top of criteriaTree) {
    if (top.evaluator !== 'python') continue
    const groupLeaves = leaves.filter(
      (l) => l.parentId === top.id || (l.parentId === null && l.criterion.id === top.id),
    )
    if (groupLeaves.length === 0) continue

    let scriptCode = (top.pythonCode ?? '').trim()
    if (!scriptCode) {
      ctx.onStreamText?.(`智能体正在为「${top.label}」编写 Python 判断脚本…`)
      scriptCode = await generatePythonScriptWithCurrentAgent(
        ctx,
        top.label,
        top.instructions,
        groupLeaves,
        items,
      )
      top.pythonCode = scriptCode
      criteriaTreeMutated = true
    }

    ctx.onStreamText?.(
      groupLeaves.length > 1
        ? `正在运行 Python 脚本「${top.label}」（一次评 ${groupLeaves.length} 项）…`
        : `正在运行 Python 脚本「${top.label}」…`,
    )
    const pyMap = await runPythonLeavesBatch(
      scriptCode,
      top.label,
      groupLeaves,
      items,
      timeoutSec,
      `${step.id}_${top.id}`,
    )
    for (const [k, v] of pyMap.entries()) verdictStore.set(k, v)
  }

  // 2. 执行 Jev 评分项（同 Jev 模型的多个项合并为一次 Jev multi 请求！）
  const jevLeaves = leaves.filter((l) => l.effectiveEvaluator === 'jev')
  // 2. 统一通过设置里配置好的 Jev 一次评完所有 Jev 评分项
  if (jevLeaves.length > 0) {
    ctx.onStreamText?.(
      `正在通过 Jev 一次评判 ${jevLeaves.length} 个评分项（${jevLeaves.map((l) => l.criterion.label).join('、')}）…`,
    )
    const jevMap = await runJevMultiLeavesBatch(step, '', jevLeaves, records, concurrency)
    for (const [k, v] of jevMap.entries()) verdictStore.set(k, v)
  }

  // 3. 统一通过智能体一次批量评完所有 `agent` 项 + 开启 AI 预审的 `human` 项
  const agentAndPreReviewLeaves = leaves.filter(
    (l) => l.effectiveEvaluator === 'agent' || (l.effectiveEvaluator === 'human' && l.criterion.aiPreReview !== false),
  )
  if (agentAndPreReviewLeaves.length > 0) {
    ctx.onStreamText?.(
      `正在通过 AI 一次评判 ${agentAndPreReviewLeaves.length} 个评分项（${agentAndPreReviewLeaves.map((l) => l.criterion.label).join('、')}）…`,
    )
    const aiMap = await runAgentCriteriaBatch(ctx, agentAndPreReviewLeaves, records)
    for (const [k, v] of aiMap.entries()) verdictStore.set(k, v)
  }

  // 组装每条数据的所有叶子判定
  for (const rec of records) {
    rec.verdicts = leaves.map((leaf) => {
      const existing = verdictStore.get(`${rec.index}::${leaf.criterion.id}`)
      if (existing) return existing
      const c = leaf.criterion
      return normalizeCriterionVerdict(
        leaf,
        {
          passed: true,
          score: c.judgeType === 'score' ? c.minScore : undefined,
          winner: c.judgeType === 'choice' ? c.options[0]?.key : 'pass',
        },
        leaf.effectiveEvaluator === 'human',
      )
    })
  }

  const syncWidgetsOutput = criteriaTreeMutated
    ? {
        __SYNC_WIDGETS__: JSON.stringify([
          { nodeId: step.id, key: 'criteriaItemsJson', value: JSON.stringify(criteriaTree) },
        ]),
      }
    : {}

  const humanLeaves = leaves.filter((l) => l.effectiveEvaluator === 'human')
  if (humanLeaves.length > 0) {
    const aggregatedPreview = records.map((r) =>
      aggregateTreeRecord(r, criteriaTree, passThreshold, enableScoreThreshold),
    )
    const reviewPayload: HumanReviewPayload = {
      runId,
      stepId: step.id,
      title: step.title,
      batch,
      enableScoreThreshold,
      includeBranchDetails,
      passThreshold,
      topK,
      criteria: criteriaTree,
      items: aggregatedPreview,
      createdAt: Date.now(),
    }
    return {
      handled: true,
      waitForHuman: true,
      outputs: {
        ...syncWidgetsOutput,
        __HUMAN_REVIEW__: JSON.stringify(reviewPayload),
      },
      previewText: `等待人工审核（${records.length} 条 · ${humanLeaves.length} 个待审项）`,
      reason: `节点「${step.title}」有 ${humanLeaves.length} 个评分项等待人工审核（共 ${records.length} 条）`,
    }
  }

  const final = finalizeQualityJudgeOutputs(
    batch,
    criteriaTree,
    records,
    passThreshold,
    topK,
    enableScoreThreshold,
    rawInput,
    includeBranchDetails,
  )
  return {
    handled: true,
    outputs: {
      ...syncWidgetsOutput,
      ...final.outputs,
    },
    inactivePorts: final.inactivePorts,
    previewText: final.previewText,
    logMessage: final.logMessage,
  }
}

export const qualityJudgeExecutors: Record<string, NodeExecutor> = {
  'quality-judge': executeQualityJudge,
  'judge': executeQualityJudge,
}
