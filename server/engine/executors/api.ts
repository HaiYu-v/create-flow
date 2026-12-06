import type { PlanStep } from '../../../src/types/plan'
import { resolveCredential } from '../../storage/credentials'
import {
  ApiFilterReactAgent,
  compactForPrompt,
  extractStrictJson,
  locatePrimaryArray,
  parseBoundAgentTools,
  type AgentToolRecord,
} from '../../agent/index'
import {
  buildLanguageModel,
  callAiText,
  getApiConfig,
  paramStr,
  parseAcpConfig,
  parseCliConfig,
  type AutoExecuteResult,
  type ExecutorContext,
  type NodeExecutor,
} from '../llmClient'

async function execApiRequest(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const method = paramStr(step, 'method', 'GET').toUpperCase()
      const urlTemplate = paramStr(step, 'url') || (resolvedInputs.url ?? '').trim()
      if (!urlTemplate) {
        throw new Error(`节点「${step.title}」缺少请求 URL`)
      }
      const authTypeRaw = paramStr(step, 'authType')
      const credRef = paramStr(step, 'credentialRef')
      const authType =
        authTypeRaw === 'bearer' || authTypeRaw === 'apikey' || authTypeRaw === 'none'
          ? authTypeRaw
          : credRef
            ? 'bearer'
            : 'none'
      const authHeaderName = paramStr(step, 'authHeaderName', 'X-API-Key')
      const secret = authType !== 'none' && credRef ? resolveCredential(credRef) : undefined
      if (authType !== 'none' && credRef && !secret) {
        throw new Error(`节点「${step.title}」引用的密钥「${credRef}」未设置，请前往「设置 → 密钥」存入`)
      }

      const rawConcurrency = Number(step.params?.concurrency)
      const concurrency = Number.isFinite(rawConcurrency)
        ? Math.max(1, Math.min(20, Math.round(rawConcurrency)))
        : 1
      const batchMode = paramStr(step, 'batchMode', 'auto')
      const rawTimeoutSec = Number(step.params?.timeoutSec)
      const timeoutMs =
        Number.isFinite(rawTimeoutSec) && rawTimeoutSec >= 1
          ? Math.min(600, Math.round(rawTimeoutSec)) * 1000
          : 30_000
      const headersRaw = paramStr(step, 'headers')
      const headerRowsRaw = paramStr(step, 'headerRows')
      const queryParamsRaw = paramStr(step, 'queryParams')
      const formRowsRaw = paramStr(step, 'formRows')
      const bodyType = paramStr(
        step,
        'bodyType',
        method === 'GET' || method === 'DELETE' ? 'none' : 'json',
      )
      const bodyTemplate = paramStr(step, 'body')
      const upstreamData = (resolvedInputs.data ?? resolvedInputs.body ?? '').trim()
      const upstreamBody = (resolvedInputs.body ?? resolvedInputs.data ?? '').trim()
      const upstreamUrl = (resolvedInputs.url ?? '').trim()
      const extractPath = paramStr(step, 'extractPath')

      const namedInputs: Record<string, string> = {}
      for (const [k, v] of Object.entries(resolvedInputs)) {
        if (!k.includes('#')) {
          namedInputs[k] = v
        }
      }

      const extractByPath = (obj: unknown, pathExpr: string): unknown => {
        if (!pathExpr) return obj
        let cur: unknown = obj
        for (const seg of pathExpr.split('.').map((s) => s.trim()).filter(Boolean)) {
          if (cur === null || cur === undefined) return undefined
          if (Array.isArray(cur)) {
            const idx = Number(seg)
            cur = Number.isInteger(idx) ? cur[idx] : undefined
          } else if (typeof cur === 'object') {
            cur = (cur as Record<string, unknown>)[seg]
          } else {
            return undefined
          }
        }
        return cur
      }

      const renderVars = (tpl: string, itemVal: string): string => {
        let out = tpl
          .replaceAll('{{item}}', itemVal)
          .replaceAll('{{data}}', upstreamData)
          .replaceAll('{{body}}', upstreamBody)
          .replaceAll('{{url}}', upstreamUrl)
        if (secret) out = out.replaceAll('{{SECRET}}', secret)
        out = out.replace(/\{\{([^{}]+)\}\}/g, (full, rawKey: string) => {
          const key = rawKey.trim()
          if (!key) return full
          if (key in namedInputs) return namedInputs[key]
          const dotIdx = key.indexOf('.')
          if (dotIdx > 0) {
            const head = key.slice(0, dotIdx)
            const subPath = key.slice(dotIdx + 1)
            if (head in namedInputs && subPath) {
              try {
                const parsed = JSON.parse(namedInputs[head]) as unknown
                const extracted = extractByPath(parsed, subPath)
                if (extracted !== undefined && extracted !== null) {
                  return typeof extracted === 'string' ? extracted : JSON.stringify(extracted)
                }
              } catch {
                /* not JSON, fall through */
              }
            }
          }
          const v = resolveCredential(key)
          return v ?? full
        })
        return out
      }

      const parseKvRows = (raw: string): Array<{ key: string; value: string; enabled: boolean }> => {
        if (!raw) return []
        try {
          const parsed = JSON.parse(raw) as unknown
          if (!Array.isArray(parsed)) return []
          return parsed
            .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
            .map((r) => ({
              key: String(r.key ?? '').trim(),
              value: String(r.value ?? ''),
              enabled: r.enabled !== false,
            }))
            .filter((r) => r.enabled && r.key)
        } catch {
          return []
        }
      }

      const appendQueryParams = (baseUrl: string, itemVal: string): string => {
        const rows = parseKvRows(queryParamsRaw)
        if (rows.length === 0) return baseUrl
        try {
          const u = new URL(baseUrl)
          for (const r of rows) {
            u.searchParams.append(renderVars(r.key, itemVal), renderVars(r.value, itemVal))
          }
          return u.toString()
        } catch {
          const qs = rows
            .map((r) => `${encodeURIComponent(renderVars(r.key, itemVal))}=${encodeURIComponent(renderVars(r.value, itemVal))}`)
            .join('&')
          return baseUrl.includes('?') ? `${baseUrl}&${qs}` : `${baseUrl}?${qs}`
        }
      }

      const parseHeaders = (itemVal: string): Record<string, string> => {
        const result: Record<string, string> = {}
        for (const row of parseKvRows(headerRowsRaw)) {
          result[renderVars(row.key, itemVal)] = renderVars(row.value, itemVal)
        }
        const expanded = renderVars(headersRaw, itemVal).trim()
        if (expanded) {
          if (expanded.startsWith('{')) {
            try {
              const obj = JSON.parse(expanded) as Record<string, unknown>
              for (const [k, v] of Object.entries(obj)) {
                if (v !== undefined && v !== null) result[k] = String(v)
              }
            } catch {
              /* fall through */
            }
          }
          if (!expanded.startsWith('{')) {
            for (const line of expanded.split(/\r?\n/)) {
              const idx = line.indexOf(':')
              if (idx <= 0) continue
              const k = line.slice(0, idx).trim()
              const v = line.slice(idx + 1).trim()
              if (k) result[k] = v
            }
          }
        }
        if (secret) {
          if (authType === 'bearer') {
            const hasAuth = Object.keys(result).some((k) => k.toLowerCase() === 'authorization')
            if (!hasAuth) result.Authorization = `Bearer ${secret}`
          } else if (authType === 'apikey') {
            const headerKey = authHeaderName || 'X-API-Key'
            const hasKey = Object.keys(result).some((k) => k.toLowerCase() === headerKey.toLowerCase())
            if (!hasKey) result[headerKey] = secret
          }
        }
        return result
      }

      const usesItemPlaceholder = [urlTemplate, queryParamsRaw, headerRowsRaw, headersRaw, formRowsRaw, bodyTemplate].some(
        (s) => s.includes('{{item}}'),
      )

      let items: string[] = ['']
      if (batchMode === 'auto' && upstreamData && (usesItemPlaceholder || !bodyTemplate)) {
        let parsedArr: unknown[] | null = null
        if (upstreamData.startsWith('[')) {
          try {
            const arr = JSON.parse(upstreamData) as unknown
            if (Array.isArray(arr)) parsedArr = arr
          } catch {
            parsedArr = null
          }
        }
        if (parsedArr && parsedArr.length > 0) {
          items = parsedArr.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
        } else {
          const lines = upstreamData.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
          if (lines.length > 1) items = lines
          else items = [upstreamData]
        }
      } else if (batchMode === 'auto' && upstreamUrl) {
        const lines = upstreamUrl.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
        if (lines.length > 1) items = lines
      }

      const results = new Array<string>(items.length)
      let cursor = 0
      let completed = 0
      const workerCount = Math.min(concurrency, items.length)

      const runOne = async (idx: number, itemVal: string): Promise<string> => {
        const rawUrl = renderVars(
          upstreamUrl && !paramStr(step, 'url') ? itemVal || upstreamUrl : urlTemplate,
          itemVal,
        ).trim()
        const targetUrl = appendQueryParams(rawUrl, itemVal)
        const reqHeaders = parseHeaders(itemVal)
        let reqBody: string | undefined
        if (method !== 'GET' && method !== 'DELETE' && bodyType !== 'none') {
          if (bodyType === 'form') {
            const params = new URLSearchParams()
            for (const row of parseKvRows(formRowsRaw)) {
              params.append(renderVars(row.key, itemVal), renderVars(row.value, itemVal))
            }
            reqBody = params.toString()
            const hasCt = Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')
            if (!hasCt) reqHeaders['Content-Type'] = 'application/x-www-form-urlencoded'
          } else {
            const rawBody = bodyTemplate ? renderVars(bodyTemplate, itemVal) : itemVal || upstreamBody
            reqBody = rawBody
            const hasCt = Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')
            if (!hasCt && (bodyType === 'json' || rawBody.trim().startsWith('{'))) {
              reqHeaders['Content-Type'] = 'application/json'
            }
          }
        }
        const resp = await fetch(targetUrl, {
          method,
          headers: reqHeaders,
          body: reqBody,
          cache: 'no-store',
          signal: AbortSignal.timeout(timeoutMs),
        })
        const respText = await resp.text()
        if (!resp.ok) {
          throw new Error(`第 ${idx + 1} 条请求失败 (${resp.status}): ${respText.slice(0, 200)}`)
        }
        if (extractPath) {
          try {
            const json = JSON.parse(respText) as unknown
            const extracted = extractByPath(json, extractPath)
            return extracted === undefined
              ? ''
              : typeof extracted === 'string'
                ? extracted
                : JSON.stringify(extracted, null, 2)
          } catch {
            return respText
          }
        }
        try {
          const json = JSON.parse(respText) as unknown
          return JSON.stringify(json, null, 2)
        } catch {
          return respText
        }
      }

      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (cursor < items.length) {
            const idx = cursor++
            results[idx] = await runOne(idx, items[idx])
            completed++
            onStreamText?.(
              items.length > 1
                ? `已完成 ${completed}/${items.length} 条请求（并发 ${workerCount}）…`
                : results[idx].slice(0, 400),
            )
          }
        }),
      )

      const finalOut =
        results.length === 1
          ? results[0]
          : results.map((r, i) => `### 结果 ${i + 1}\n${r}`).join('\n\n')
      return {
        handled: true,
        outputs: { JSON: finalOut, TEXT: finalOut, OUT: finalOut, VISUAL_CONFIG: paramStr(step, 'visualConfig') },
        previewText: finalOut,
        logMessage: `${method} 请求完成：共 ${items.length} 条（并发 ${workerCount}）`,
      }
}

async function execApiFilter(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const userCriteria = ((resolvedInputs.criteria ?? '').trim() || paramStr(step, 'criteria')).trim()
      if (!userCriteria) {
        throw new Error(`节点「${step.title}」缺少筛选要求，请连接上游文本到「筛选要求」端口`)
      }
      const visualCfgOut = (resolvedInputs.visualConfig ?? '').trim() || paramStr(step, 'visualConfig')
      const modelId = paramStr(step, 'model')
      if (!modelId) {
        throw new Error(`节点「${step.title}」未选择判断模型`)
      }
      const apiDoc = paramStr(step, 'apiDoc')
      const rawMaxKeep = Number(step.params?.maxKeep)
      const maxKeep = Number.isFinite(rawMaxKeep) && rawMaxKeep > 0 ? Math.min(500, Math.round(rawMaxKeep)) : 0
      const rawMaxSteps = Number(step.params?.maxSteps)
      const maxSteps = Number.isFinite(rawMaxSteps) && rawMaxSteps >= 2 ? Math.min(500, Math.round(rawMaxSteps)) : 200

      // Parse bound ReAct tools (api-request, plus any inherited ReAct tools like memory / python-scripts / ego-skill)
      const boundTools = parseBoundAgentTools(step)
      const hasApiTool = boundTools.some((t) => t.toolKind === 'api-request' && t.step)

      // === Mode A: ReAct Agent Loop (inherits directly from ReactAgentRunner) ===
      if (hasApiTool) {
        const cfg = getApiConfig(step)
        if (!cfg) {
          return {
            handled: false,
            reason: `节点「${step.title}」所选模型未配置 API Key，已转为等待外部 Agent 认领`,
          }
        }

        const model = buildLanguageModel(
          cfg,
          modelId,
          paramStr(step, 'modelProvider', 'custom'),
          runId,
          `${step.id}-react`,
        )

        const filterAgent = new ApiFilterReactAgent(
          {
            step,
            resolvedInputs,
            runId,
            model,
            maxSteps,
            userPrompt: userCriteria,
            boundTools,
            runSubStep: (subStep, subInputs, subRunId) => runSubStep(subStep, subInputs, subRunId),
            onStreamText,
            onStepOutputs,
          },
          {
            apiDoc,
            criteria: userCriteria,
            maxKeep,
            visualConfigOut: visualCfgOut,
          },
        )
        return await filterAgent.execute()
      }

      // === Mode B: Fallback when static JSON is wired directly without an `api-request` tool ===
      const rawData = (resolvedInputs.apiTool ?? resolvedInputs.data ?? '').trim()
      if (!rawData) {
        throw new Error(`节点「${step.title}」请连入至少一个「API 请求」节点到「API 工具」端口，或提供上游 JSON 数据`)
      }

      let parsedRoot: unknown
      try {
        parsedRoot = JSON.parse(rawData) as unknown
      } catch {
        throw new Error(`节点「${step.title}」上游输入不是合法 JSON，无法筛选`)
      }

      const located = locatePrimaryArray(parsedRoot)
      const targetPath = located?.path ?? null
      const targetArray = located?.items ?? null

      if (!targetArray) {
        throw new Error(`节点「${step.title}」未在 JSON 中找到可筛选的列表数组`)
      }

      if (targetArray.length === 0) {
        const emptyOut = JSON.stringify(parsedRoot, null, 2)
        return {
          handled: true,
          outputs: { JSON: emptyOut, TEXT: emptyOut, OUT: emptyOut },
          previewText: emptyOut,
          logMessage: '上游列表为空（0 条）',
        }
      }

      const CHUNK_SIZE = 30
      const totalChunks = Math.ceil(targetArray.length / CHUNK_SIZE)
      const keptIndices = new Set<number>()

      for (let c = 0; c < totalChunks; c++) {
        const start = c * CHUNK_SIZE
        const end = Math.min(targetArray.length, start + CHUNK_SIZE)
        const slice = targetArray.slice(start, end).map((item, offset) => ({
          _idx: start + offset,
          data: compactForPrompt(item),
        }))

        onStreamText?.(
          totalChunks > 1
            ? `正在由 AI 筛选第 ${c + 1}/${totalChunks} 批数据（共 ${targetArray.length} 条）…`
            : `正在由 AI 筛选 ${targetArray.length} 条数据…`,
        )

        const filterPrompt = [
          '你是一个严谨的数据筛选助手。请逐条检查下方带有 `_idx` 编号的数据项，严格按照用户的【筛选要求】判断哪些数据符合条件需要保留。',
          '',
          `【筛选要求】\n${userCriteria}`,
          maxKeep > 0 ? `\n【数量上限】最多保留 ${maxKeep} 条最符合要求的数据。` : '',
          '',
          `【待筛选数据（共 ${slice.length} 条）】`,
          JSON.stringify(slice, null, 2),
          '',
          '请严格只输出一个合法 JSON 对象（不要任何多余说明或 Markdown 包裹），格式如下：',
          '{ "keepIndices": [0, 3, 5] }',
          '说明：keepIndices 中仅填写符合要求的数据的 `_idx` 整数编号；若全部不符合则输出 { "keepIndices": [] }。',
        ]
          .filter(Boolean)
          .join('\n')

        const aiStep: PlanStep = {
          ...step,
          type: 'text-to-text',
          params: {
            ...step.params,
            model: modelId,
            length: 2048,
            temperature: 0.1,
          },
        }

        const aiRes = await callAiText(filterPrompt, undefined, aiStep, runId)
        if (!aiRes.handled) return aiRes
        const respRaw = (aiRes.outputs?.TEXT ?? aiRes.previewText ?? '').trim()
        const fence = respRaw.match(/```(?:json)?\s*([\s\S]*?)```/i)
        const cand = fence ? fence[1].trim() : respRaw
        const firstB = cand.indexOf('{')
        const lastB = cand.lastIndexOf('}')
        let indices: number[] = []
        if (firstB >= 0 && lastB > firstB) {
          try {
            const obj = JSON.parse(cand.slice(firstB, lastB + 1)) as { keepIndices?: unknown }
            if (Array.isArray(obj.keepIndices)) {
              indices = obj.keepIndices
                .map((n) => Number(n))
                .filter((n) => Number.isInteger(n) && n >= start && n < end)
            }
          } catch {
            /* ignore */
          }
        } else {
          const arrMatch = cand.match(/\[[\s\d,]*\]/)
          if (arrMatch) {
            try {
              const arr = JSON.parse(arrMatch[0]) as unknown[]
              indices = arr
                .map((n) => Number(n))
                .filter((n) => Number.isInteger(n) && n >= start && n < end)
            } catch {
              /* ignore */
            }
          }
        }

        for (const idx of indices) keptIndices.add(idx)
      }

      let filteredItems = targetArray.filter((_, idx) => keptIndices.has(idx))
      if (maxKeep > 0 && filteredItems.length > maxKeep) {
        filteredItems = filteredItems.slice(0, maxKeep)
      }

      let resultRoot: unknown
      if (targetPath && targetPath.length > 0) {
        const cloned = JSON.parse(JSON.stringify(parsedRoot)) as Record<string, unknown>
        let cursor: Record<string, unknown> = cloned
        for (let i = 0; i < targetPath.length - 1; i++) {
          cursor = cursor[targetPath[i]] as Record<string, unknown>
        }
        cursor[targetPath[targetPath.length - 1]] = filteredItems
        resultRoot = cloned
      } else {
        resultRoot = filteredItems
      }

      const finalOut = JSON.stringify(resultRoot, null, 2)
      return {
        handled: true,
        outputs: { JSON: finalOut, TEXT: finalOut, OUT: finalOut, VISUAL_CONFIG: visualCfgOut },
        previewText: finalOut,
        logMessage: `AI 筛选完成：从 ${targetArray.length} 条中保留 ${filteredItems.length} 条`,
      }
}

export const apiExecutors: Record<string, NodeExecutor> = {
  'api-request': execApiRequest,
  'api-filter': execApiFilter,
}
