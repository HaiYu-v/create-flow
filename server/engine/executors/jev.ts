import { resolveCredential } from '../../storage/credentials'
import type { AutoExecuteResult, ExecutorContext, NodeExecutor } from '../llmClient'
import { paramStr } from '../llmClient'

type JevMode = 'noul' | 'choice' | 'score'

interface ChoiceOption {
  key: string
  description: string
}

function resolveJevApiKey(apiKeyEnv: string, legacyRawInput: string): string {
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

function parseChoiceOptions(raw: string): ChoiceOption[] {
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

function parseScoreLevels(raw: string): string[] {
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

export async function executeJevJudge(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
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
  const mode: JevMode = rawMode === 'choice' || rawMode === 'score' ? rawMode : 'noul'
  const instructions = paramStr(step, 'instructions', '')

  if (!instructions) {
    throw new Error('请填写判断问题')
  }

  const stateText = (
    resolvedInputs.state ??
    Object.values(resolvedInputs).find((v) => typeof v === 'string' && v.trim().length > 0) ??
    ''
  ).trim()

  if (!stateText) {
    throw new Error('待判断内容为空，请连接上游输入节点')
  }

  const timeoutSec = Math.max(5, Math.min(300, Number(step.params?.timeoutSec ?? 30) || 30))
  const questionKey = 'decision'
  let questionDef: Record<string, unknown>
  let choiceOptions: ChoiceOption[] = []
  let scoreLevels: string[] = []

  if (mode === 'noul') {
    questionDef = {
      type: 'noul',
      instructions,
    }
  } else if (mode === 'choice') {
    choiceOptions = parseChoiceOptions(paramStr(step, 'criteriaJson', '[]'))
    if (choiceOptions.length < 2) {
      throw new Error('单选（Choice）模式至少需要 2 个有效选项')
    }
    const criteria: Record<string, string> = {}
    for (const opt of choiceOptions) {
      criteria[opt.key] = opt.description
    }
    questionDef = {
      type: 'choice',
      instructions,
      criteria,
    }
  } else {
    scoreLevels = parseScoreLevels(paramStr(step, 'levelsJson', '[]'))
    if (scoreLevels.length < 2) {
      throw new Error('打分（Score）模式至少需要 2 个有效等级')
    }
    questionDef = {
      type: 'score',
      instructions,
      criteria: scoreLevels,
    }
  }

  const isGemini = isGeminiDecisionsEndpoint(endpoint, model)
  const payload = isGemini
    ? {
        model,
        input: parseStatePayload(stateText),
        questions: {
          [questionKey]: questionDef,
        },
      }
    : {
        model,
        state: parseStatePayload(stateText),
        questions: {
          [questionKey]: questionDef,
        },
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
  const answer = answers[questionKey] ?? Object.values(answers)[0]
  if (!answer || typeof answer !== 'object') {
    throw new Error('Jev API 返回缺少 answers 判断结果')
  }

  const outputs: Record<string, string> = {}
  let inactivePorts: string[] = []
  let logMessage = ''

  if (mode === 'noul') {
    const rawProb = answer.noul ?? answer.probability ?? answer.value
    const probability = typeof rawProb === 'number' ? rawProb : Number(rawProb)
    if (!Number.isFinite(probability)) {
      throw new Error('Jev API 返回缺少 noul 概率值')
    }
    const rawThreshold = Number(step.params?.threshold ?? 0.5)
    const threshold = Number.isFinite(rawThreshold) ? Math.max(0, Math.min(1, rawThreshold)) : 0.5
    const passed = probability >= threshold
    const activePort = passed ? 'jev-branch-pass' : 'jev-branch-fail'
    inactivePorts = [passed ? 'jev-branch-fail' : 'jev-branch-pass']

    const structured = {
      mode: 'noul',
      passed,
      winner: passed ? 'pass' : 'fail',
      label: passed ? '通过' : '未通过',
      probability,
      threshold,
      model: data.model ?? model,
      usage: data.usage ?? data.usageMetadata,
      raw: answer,
    }
    const jsonText = JSON.stringify(structured, null, 2)
    outputs.RESULT = passed ? 'true' : 'false'
    outputs.TEXT = outputs.RESULT
    outputs.JSON = jsonText
    outputs[activePort] = stateText
    logMessage = `${passed ? '通过' : '未通过'} (${Math.round(probability * 100)}% / 阈值 ${Math.round(threshold * 100)}%)`
  } else if (mode === 'choice') {
    const winner = String(answer.choice ?? answer.winner ?? answer.value ?? '').trim()
    if (!winner) {
      throw new Error('Jev API 返回缺少 choice 命中选项')
    }
    const confidence =
      typeof answer.confidence === 'number' && Number.isFinite(answer.confidence)
        ? answer.confidence
        : undefined
    const probabilities =
      answer.probabilities && typeof answer.probabilities === 'object'
        ? (answer.probabilities as Record<string, number>)
        : undefined
    const activePort = `jev-branch-${winner}`
    inactivePorts = choiceOptions
      .map((opt) => opt.key)
      .filter((key) => key !== winner)
      .map((key) => `jev-branch-${key}`)

    const structured = {
      mode: 'choice',
      winner,
      confidence,
      probabilities,
      model: data.model ?? model,
      usage: data.usage ?? data.usageMetadata,
      raw: answer,
    }
    const jsonText = JSON.stringify(structured, null, 2)
    outputs.RESULT = winner
    outputs.TEXT = winner
    outputs.JSON = jsonText
    outputs[activePort] = stateText
    logMessage =
      confidence !== undefined
        ? `命中「${winner}」(置信度 ${Math.round(confidence * 100)}%)`
        : `命中「${winner}」`
  } else {
    const rawScore = answer.score ?? answer.level ?? answer.value
    let winner = ''
    if (typeof rawScore === 'string' && rawScore.trim()) {
      winner = rawScore.trim()
    } else if (typeof rawScore === 'number' && Number.isFinite(rawScore)) {
      const idx = Math.max(0, Math.min(scoreLevels.length - 1, Math.round(rawScore)))
      winner = scoreLevels[idx] ?? String(rawScore)
    }
    if (!winner) {
      throw new Error('Jev API 返回缺少 score 打分结果')
    }
    const confidence =
      typeof answer.confidence === 'number' && Number.isFinite(answer.confidence)
        ? answer.confidence
        : undefined
    const probabilities =
      answer.probabilities && typeof answer.probabilities === 'object'
        ? (answer.probabilities as Record<string, number>)
        : undefined
    const activePort = `jev-branch-${winner}`
    inactivePorts = scoreLevels
      .filter((lvl) => lvl !== winner)
      .map((lvl) => `jev-branch-${lvl}`)

    const structured = {
      mode: 'score',
      winner,
      score: winner,
      ...(typeof rawScore === 'number' && Number.isFinite(rawScore) ? { expectedScore: rawScore } : {}),
      confidence,
      probabilities,
      model: data.model ?? model,
      usage: data.usage ?? data.usageMetadata,
      raw: answer,
    }
    const jsonText = JSON.stringify(structured, null, 2)
    outputs.RESULT = winner
    outputs.TEXT = winner
    outputs.JSON = jsonText
    outputs[activePort] = stateText
    logMessage =
      confidence !== undefined
        ? `评分「${winner}」(置信度 ${Math.round(confidence * 100)}%)`
        : `评分「${winner}」`
  }

  return {
    handled: true,
    outputs,
    inactivePorts,
    previewText: outputs.JSON,
    logMessage,
  }
}

export const jevExecutors: Record<string, NodeExecutor> = {
  'jev-judge': executeJevJudge,
}
