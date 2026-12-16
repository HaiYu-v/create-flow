import { extractStrictJson, parseBoundAgentTools } from '../../agent/index'
import { consumeJevVerdicts, extractJevMatchKeys } from './jev'
import {
  collectStepMultimodalInputs,
  paramStr,
  type AutoExecuteResult,
  type ExecutorContext,
  type NodeExecutor,
} from '../llmClient'
import { runSmartAgentPipelineTurn } from './agent'

interface ParsedFilterReply {
  passed: unknown[]
  rejected: unknown[]
  summary?: string
}

function toFilterReply(parsed: unknown): ParsedFilterReply | null {
  if (Array.isArray(parsed)) {
    return { passed: parsed, rejected: [] }
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    if (Array.isArray(obj.passed)) {
      return {
        passed: obj.passed,
        rejected: Array.isArray(obj.rejected) ? obj.rejected : [],
        summary: typeof obj.summary === 'string' ? obj.summary.trim() : undefined,
      }
    }
  }
  return null
}

function tryExtractFilterJson(rawText: string): ParsedFilterReply | null {
  const trimmed = rawText.trim()
  if (!trimmed) return null

  // 1. 优先扫描全部 ```json / ``` 代码块（从后往前，跳过前置非 JSON 文本代码块）
  const jsonFences: string[] = []
  const otherFences: string[] = []
  for (const m of trimmed.matchAll(/```([^\n`]*)\r?\n?([\s\S]*?)```/g)) {
    const lang = (m[1] ?? '').trim().toLowerCase()
    const body = (m[2] ?? '').trim()
    if (!body) continue
    if (lang === 'json' || lang === 'jsonc' || lang === 'json5') {
      jsonFences.push(body)
    } else {
      otherFences.push(body)
    }
  }
  for (const list of [jsonFences, otherFences]) {
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const ext = extractStrictJson(list[i])
      if (ext.ok) {
        const res = toFilterReply(ext.value)
        if (res) return res
      }
    }
  }

  // 2. 兜底：使用通用严格 JSON 提取器扫描整段文本中的平衡 JSON 对象或数组
  const extracted = extractStrictJson(trimmed)
  if (extracted.ok) {
    const res = toFilterReply(extracted.value)
    if (res) return res
  }
  return null
}

/** 基于 ReAct 智能体的数据过滤执行器：可自主调用已连入的 Python 脚本、Jev 判断、JSON 预览等工具 */
export async function executeDataFilter(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
  const filterPrompt = paramStr(step, 'filterPrompt', '').trim()
  const rawMaxKeep = Number(step.params?.maxKeep ?? 0)
  const maxKeep = Number.isFinite(rawMaxKeep) && rawMaxKeep > 0 ? Math.round(rawMaxKeep) : 0

  const boundTools = parseBoundAgentTools(step)
  const mm = collectStepMultimodalInputs(step, resolvedInputs, boundTools)

  const hasPyTool = boundTools.some((t) => t.toolKind === 'python-scripts')
  const hasJevTool = boundTools.some((t) => t.toolKind === 'jev-judge')

  const strategyHints: string[] = []
  if (hasPyTool && hasJevTool) {
    strategyHints.push(
      '你同时连入了「Python 脚本」和「Jev 判断」工具：建议采用两层漏斗——先用 Python 脚本做快速硬指标过滤（如分辨率、文件完整性、字段非空、去重），再将初筛通过的完整候选对象列表传给 `jev_judge` 做多模态视觉/语义质量评估与按分排序。',
    )
  } else if (hasPyTool) {
    strategyHints.push(
      '你连入了「Python 脚本」工具：请编写或运行 Python 脚本对输入数据执行精确筛选，保留原始数据结构。',
    )
  } else if (hasJevTool) {
    strategyHints.push(
      '你连入了「Jev 判断」工具：请调用 `jev_judge` 对候选数据（支持图片/视频自动抽帧与批量列表）进行质量打分与筛选。',
    )
  } else {
    strategyHints.push('未连入外部过滤工具，请直接根据过滤要求逐条分析输入数据并完成筛选。')
  }
  if (hasJevTool) {
    strategyHints.push(
      '**Jev 判断入参要求**：调用 `jev_judge` 时必须把每条素材的**图片/视频路径、标题（title）、描述（description）**一并传入（批量调用直接传包含完整字段的 `items` 对象数组；单条调用同时传 `media` 和包含标题与描述的 `text`），严禁只传裸文件路径而丢弃标题和描述。',
    )
  }

  let downstreamSchemaRule = ''
  const rawDownSchema = paramStr(step, '__downstreamSchemaJson', '').trim()
  if (rawDownSchema) {
    try {
      const ds = JSON.parse(rawDownSchema) as {
        fields?: string[]
        labels?: Record<string, string>
        locked?: boolean
      }
      if (Array.isArray(ds.fields) && ds.fields.length > 0) {
        const desc = ds.fields
          .map((f) => {
            const label = ds.labels?.[f]?.trim()
            return label ? `\`${f}\`(${label})` : `\`${f}\``
          })
          .join('、')
        downstreamSchemaRule = `- **下游预览字段约束${ds.locked ? '（已锁定，必须严格遵守）' : ''}**：下游节点期待的字段为 ${desc}。输出的 \`passed\` 数组中每条记录**必须保留并完整填充这些字段名**，不要丢弃原字段，也不要改用其他字段名。`
      }
    } catch {
      /* ignore */
    }
  }

  const systemPromptExtra = [
    '你是 CreateFlow 的「数据过滤」ReAct 智能体，负责按用户要求筛选出符合条件的数据并区分「通过」与「淘汰」。',
    '',
    '## 执行策略',
    ...strategyHints.map((s) => `- ${s}`),
    maxKeep > 0 ? `- **保留数量上限**：最终 passed 最多保留质量最高的 **${maxKeep}** 条，超出的放入 rejected。` : '',
    '- **严禁异常放行（铁律）**：如果调用 `jev_judge` 或 Python 工具报错、返回 `ok: false`、或无法读取图片/视频画面，**绝对禁止**绕过视觉质检改用纯文本猜测放行！工具失败时必须将该素材放入 `rejected` 并注明失败原因，若所有候选都因工具异常无法完成质检，必须输出 `"passed": []` 并在 `summary` 中如实报告错误（不得伪造通过）。',
    '- **严禁违背 Jev 必过项放行（铁律）**：凡是 `jev_judge` 返回 `passed: false`（尤其是必过维度如「无水印」未通过）的素材，**一律必须放入 `rejected`**，绝对禁止因为总分尚可、水印较小或缺少备选而擅自放行到 `passed`。',
    downstreamSchemaRule || '- 尽量保留每条原始数据的完整字段（如有评分/淘汰原因，可在对象上附带 `_jev` 或 `_filterReason` 字段）。',
    '',
    '## 最终输出格式（严格遵守）',
    '完成所有工具调用后，你的最终回复**必须**是一个合法 JSON 对象（可用 ```json 围栏包裹），结构如下：',
    '```json',
    '{',
    '  "passed": [ /* 符合要求的数据数组，按质量从高到低排列 */ ],',
    '  "rejected": [ /* 被淘汰的数据数组 */ ],',
    '  "summary": "一句简洁中文总结筛选过程与结果"',
    '}',
    '```',
  ]
    .filter(Boolean)
    .join('\n')

  const userPromptParts = [
    filterPrompt ? `【过滤要求】\n${filterPrompt}` : '【过滤要求】\n请结合已连入的工具筛选出高质量、符合要求的数据。',
    mm.prompt ? `【待过滤输入数据】\n${mm.prompt}` : '',
  ].filter(Boolean)

  const agentRes = await runSmartAgentPipelineTurn(ctx, {
    singleTurn: true,
    prompt: userPromptParts.join('\n\n'),
    userImages: mm.userImages,
    userVideos: mm.userVideos,
    systemPromptExtra,
    boundTools,
  })

  const jevVerdicts = consumeJevVerdicts(ctx.runId)

  if (!agentRes.handled) return agentRes

  const rawReply = String(agentRes.outputs?.TEXT ?? agentRes.outputs?.OUT ?? '').trim()
  const parsed = tryExtractFilterJson(rawReply)

  let passed = parsed?.passed ?? []
  let rejected = parsed?.rejected ?? []

  // 代码级硬拦截：
  // 1) 若某条数据携带了 _jev 失败/异常标记，直接移入淘汰
  // 2) 若本轮调用过 jev_judge 且该素材在 Jev 判决中为 passed === false（如必过项「无水印」未过），
  //    即便大模型擅自丢弃 _jev 字段并试图放行到 passed，也强制移入 rejected
  const findLatestVerdict = (item: unknown) => {
    if (jevVerdicts.length === 0) return undefined
    const itemKeys = extractJevMatchKeys(item)
    if (itemKeys.length === 0) return undefined
    const itemKeySet = new Set(itemKeys)
    // 从后往前匹配最新一次 Jev 判决（优先匹配路径/文件名，再匹配标题）
    for (let i = jevVerdicts.length - 1; i >= 0; i -= 1) {
      const v = jevVerdicts[i]
      if (v.keys.some((k) => !k.startsWith('title:') && itemKeySet.has(k))) {
        return v
      }
    }
    for (let i = jevVerdicts.length - 1; i >= 0; i -= 1) {
      const v = jevVerdicts[i]
      if (v.keys.some((k) => k.startsWith('title:') && itemKeySet.has(k))) {
        return v
      }
    }
    return undefined
  }

  let hardInterceptedCount = 0
  const cleanPassed: unknown[] = []
  for (const item of passed) {
    const jevMeta =
      item && typeof item === 'object' && !Array.isArray(item)
        ? ((item as Record<string, unknown>)._jev as Record<string, unknown> | undefined)
        : undefined
    if (jevMeta && (jevMeta.error || jevMeta.passed === false)) {
      hardInterceptedCount += 1
      rejected.push(item)
      continue
    }
    const verdict = findLatestVerdict(item)
    if (verdict && !verdict.passed) {
      hardInterceptedCount += 1
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const obj = item as Record<string, unknown>
        const interceptMsg =
          verdict.failedRequired.length > 0
            ? `[Jev 必过项硬拦截] 未通过：${verdict.failedRequired.join('、')}`
            : `[Jev 质检硬拦截] ${verdict.label || '未通过质检'}`
        const prevReason = typeof obj.reason === 'string' ? obj.reason.trim() : ''
        rejected.push({
          ...obj,
          reason: prevReason ? `${interceptMsg}；${prevReason}` : interceptMsg,
        })
      } else {
        rejected.push(item)
      }
      continue
    }
    cleanPassed.push(item)
  }
  passed = cleanPassed

  if (maxKeep > 0 && passed.length > maxKeep) {
    rejected = [...passed.slice(maxKeep), ...rejected]
    passed = passed.slice(0, maxKeep)
  }

  const total = passed.length + rejected.length
  const interceptNote =
    hardInterceptedCount > 0 ? `（系统硬拦截 ${hardInterceptedCount} 条 Jev 未通过素材）` : ''
  const summaryText =
    (parsed?.summary ? `${parsed.summary}${interceptNote}` : '') ||
    (parsed ? `ReAct 过滤完成：通过 ${passed.length}/${total} 条${interceptNote}` : 'ReAct 过滤完成')

  const summaryPayload = {
    engine: 'react',
    total,
    passedCount: passed.length,
    rejectedCount: rejected.length,
    summary: summaryText,
    passed,
    rejected,
    ...(parsed ? {} : { rawReply }),
  }

  const outputs: Record<string, string> = {
    ...(agentRes.outputs?.__SYNC_WIDGETS__
      ? { __SYNC_WIDGETS__: agentRes.outputs.__SYNC_WIDGETS__ }
      : {}),
    PASSED: parsed ? JSON.stringify(passed, null, 2) : rawReply,
    REJECTED: JSON.stringify(rejected, null, 2),
    JSON: JSON.stringify(summaryPayload, null, 2),
    TEXT: parsed ? JSON.stringify(passed, null, 2) : rawReply,
  }

  const inactivePorts: string[] = []
  if (parsed && passed.length === 0) inactivePorts.push('PASSED')
  if (rejected.length === 0) inactivePorts.push('REJECTED')

  const traceLog = String(agentRes.previewText ?? '').trim()
  const resultLine = parsed
    ? `[过滤结果] 通过 ${passed.length}/${total} · 淘汰 ${rejected.length}${summaryText ? ` — ${summaryText}` : ''}`
    : ''
  const finalPreviewText = [traceLog, resultLine].filter(Boolean).join('\n') || outputs.JSON

  return {
    handled: true,
    outputs,
    inactivePorts,
    previewText: finalPreviewText,
    logMessage: parsed
      ? `ReAct 过滤完成：通过 ${passed.length}/${total}（${summaryText.slice(0, 60)}）`
      : agentRes.logMessage ?? 'ReAct 过滤完成',
  }
}

export const dataFilterExecutors: Record<string, NodeExecutor> = {
  'data-filter': executeDataFilter,
}
