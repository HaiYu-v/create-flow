import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import type { AcpConfig, CliConfig } from '../../src/types/model'
import type { PlanStep } from '../../src/types/plan'
import { runAcpPrompt } from '../runners/acpRunner'
import { runCliPrompt } from '../runners/cliRunner'
import { resolveCredential } from '../storage/credentials'
import { cacheGeneratedMedia, resolveCachedMediaLocalPath, resolveMediaDir } from '../storage/mediaCache'
import { getNodeBuiltinPromptOverride } from '../storage/nodePrompts'
import {
  buildPiModel,
  piCompleteText,
  piRunAgent,
  piStreamText,
  type PiToolDef as Tool,
} from '../agent/piRuntime'
import { extractStrictJson, REQUIRE_JSON_SYSTEM_RULE, type AgentToolRecord } from '../agent/index'

export interface ExecutorContext {
  step: PlanStep
  resolvedInputs: Record<string, string>
  runId: string
  onStreamText?: (fullText: string) => void
  onStepOutputs?: (outputs: Record<string, string>) => void
  runSubStep: (
    step: PlanStep,
    resolvedInputs: Record<string, string>,
    runId?: string,
    onStreamText?: (fullText: string) => void,
    onStepOutputs?: (outputs: Record<string, string>) => void,
  ) => Promise<AutoExecuteResult>
}

export type NodeExecutor = (ctx: ExecutorContext) => Promise<AutoExecuteResult>

export interface AutoExecuteResult {
  handled: boolean
  reason?: string
  /** 为 true 时节点进入 waiting 挂起态（如人工审核），同时保留 outputs 下发给前端审阅界面。 */
  waitForHuman?: boolean
  outputs?: Record<string, string>
  /** 条件路由节点未命中的输出端口 ID 列表，仅连入这些端口的下游分支将被自动跳过。 */
  inactivePorts?: string[]
  previewUrl?: string
  previewText?: string
  logMessage?: string
}

export function paramStr(step: PlanStep, key: string, fallback = ''): string {
  const val = step.params?.[key]
  if (val === undefined || val === null) return fallback
  const str = String(val).trim()
  return str || fallback
}

let customSaveFileDir = ''

export function defaultSaveFileDir(): string {
  return join(homedir(), 'CreateFlow')
}

export function setCustomSaveFileDir(dir?: string) {
  customSaveFileDir = typeof dir === 'string' ? dir.trim() : ''
}

export function resolveSaveFileDir(nodeDir?: string): string {
  const fromNode = typeof nodeDir === 'string' ? nodeDir.trim() : ''
  if (fromNode) return expandHome(fromNode)
  if (customSaveFileDir) return expandHome(customSaveFileDir)
  return defaultSaveFileDir()
}

export function expandHome(inputPath: string): string {
  const trimmed = inputPath.trim() || '~/CreateFlow'
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(homedir(), trimmed.slice(2))
  }
  return resolve(trimmed)
}

export function formatFileName(naming: string, ext: string, seqIndex?: number): string {
  const now = new Date()
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('')
  const time = [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('')
  const idxStr =
    typeof seqIndex === 'number' && seqIndex > 0
      ? String(seqIndex).padStart(2, '0')
      : String(Math.floor(Math.random() * 900 + 100))
  const rawNaming = naming.trim() || '{date}-{index}'
  let base = rawNaming
    .replaceAll('{date}', date)
    .replaceAll('{time}', time)
    .replaceAll('{index}', idxStr)
  if (typeof seqIndex === 'number' && seqIndex > 0 && !rawNaming.includes('{index}')) {
    base = `${base}-${idxStr}`
  }
  base = base.replace(/[<>:"/\\|?*]+/g, '_')
  const cleanExt = ext.replace(/^\.+/, '')
  return base.endsWith(`.${cleanExt}`) ? base : `${base}.${cleanExt}`
}

export function inferExtFromMime(mime: string, fallback = 'bin'): string {
  const lower = mime.toLowerCase().split(';')[0].trim()
  if (lower === 'video/mp4') return 'mp4'
  if (lower === 'video/webm') return 'webm'
  if (lower === 'video/quicktime') return 'mov'
  if (lower === 'audio/mpeg' || lower === 'audio/mp3') return 'mp3'
  if (lower === 'audio/wav' || lower === 'audio/x-wav') return 'wav'
  if (lower === 'audio/ogg') return 'ogg'
  if (lower === 'audio/mp4' || lower === 'audio/m4a') return 'm4a'
  if (lower === 'audio/flac') return 'flac'
  if (lower === 'image/png') return 'png'
  if (lower === 'image/jpeg' || lower === 'image/jpg') return 'jpg'
  if (lower === 'image/webp') return 'webp'
  if (lower === 'image/gif') return 'gif'
  if (lower === 'image/svg+xml') return 'svg'
  if (lower === 'text/html') return 'html'
  if (lower === 'application/json') return 'json'
  if (lower === 'text/markdown') return 'md'
  if (lower === 'text/plain') return 'txt'
  if (lower === 'application/pdf') return 'pdf'
  return fallback
}

export function getApiConfig(step: PlanStep): { baseUrl: string; apiKey: string; protocol: string } | null {
  const apiKey =
    resolveCredential(paramStr(step, 'apiKeyEnv')) ||
    process.env.OPENAI_API_KEY?.trim() ||
    process.env.CREATEFLOW_API_KEY?.trim()
  if (!apiKey) return null

  const baseUrl = (
    paramStr(step, 'apiBaseUrl') ||
    process.env.OPENAI_BASE_URL ||
    process.env.CREATEFLOW_API_BASE_URL ||
    'https://api.openai.com/v1'
  ).replace(/\/+$/, '')

  const protocol = paramStr(step, 'modelProtocol', 'openai-completions')
  return { baseUrl, apiKey, protocol }
}

/** Custom fetch wrapper: attaches OpenCode session headers when needed & retries `{base}/v1/...` on 404/405. */
export function makeProviderFetch(baseUrl: string, sessionId: string, requestId: string): typeof fetch {
  const isOpenCode = baseUrl.toLowerCase().includes('opencode.ai')

  return async (input, init) => {
    const nextInit: RequestInit = { ...init }
    if (isOpenCode) {
      const headers = new Headers(init?.headers)
      if (!headers.has('x-opencode-session')) {
        headers.set('x-opencode-session', sessionId)
      }
      if (!headers.has('x-opencode-request')) {
        headers.set('x-opencode-request', requestId)
      }
      nextInit.headers = headers
    }

    const res = await fetch(input, nextInit)
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (
      (res.status === 404 || res.status === 405) &&
      !baseUrl.endsWith('/v1') &&
      urlStr.startsWith(`${baseUrl}/`) &&
      !urlStr.startsWith(`${baseUrl}/v1/`)
    ) {
      const rest = urlStr.slice(baseUrl.length)
      return fetch(`${baseUrl}/v1${rest}`, nextInit)
    }
    return res
  }
}

export function buildLanguageModel(
  cfg: { baseUrl: string; apiKey: string; protocol: string },
  modelId: string,
  providerName: string,
  runId: string,
  stepId: string,
) {
  return buildPiModel(cfg, modelId, providerName, runId, stepId)
}

export function parseCliConfig(raw: string): CliConfig | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as CliConfig
    if (parsed && typeof parsed.command === 'string') return parsed
  } catch {
    /* ignore */
  }
  return null
}

export function parseAcpConfig(raw: string): AcpConfig | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as AcpConfig
    if (parsed && typeof parsed.command === 'string') return parsed
  } catch {
    /* ignore */
  }
  return null
}

export async function callAiText(
  prompt: string,
  imageUrl: string | undefined,
  step: PlanStep,
  runId: string,
  onStreamText?: (fullText: string) => void,
  tools?: Record<string, Tool>,
): Promise<AutoExecuteResult> {
  const requireJson = step.params?.__requireJsonOutput === true

  if (paramStr(step, 'modelProtocol') === 'local-cli') {
    const cli = parseCliConfig(paramStr(step, 'cliConfig'))
    if (!cli) {
      throw new Error(`节点「${step.title}」缺少本地 CLI 配置`)
    }
    const basePrompt = imageUrl ? `${prompt}\n\n[参考图片]: ${imageUrl}` : prompt
    const finalPrompt = requireJson ? `${basePrompt}\n\n${REQUIRE_JSON_SYSTEM_RULE}` : basePrompt
    const rawTimeout = step.params?.timeoutMs
    const timeoutMs =
      rawTimeout !== undefined && Number.isFinite(Number(rawTimeout))
        ? Math.max(0, Number(rawTimeout))
        : undefined
    const res = await runCliPrompt({ cli, prompt: finalPrompt, onStreamText, timeoutMs })
    if (requireJson) {
      const parsed = extractStrictJson(res.text)
      if (!parsed.ok) {
        throw new Error(`节点「${step.title}」下游已接入「JSON 预览」，但模型输出不是合法的 JSON 数据`)
      }
      onStreamText?.(parsed.formatted)
      return {
        handled: true,
        outputs: { TEXT: parsed.formatted, JSON: parsed.formatted },
        previewText: parsed.formatted,
        logMessage: `本地 CLI (${res.commandLabel}) 生成了 JSON（${parsed.formatted.length} 字）`,
      }
    }
    return {
      handled: true,
      outputs: { TEXT: res.text },
      previewText: res.text,
      logMessage: `本地 CLI (${res.commandLabel}) 生成了 ${res.text.length} 字`,
    }
  }

  if (paramStr(step, 'modelProtocol') === 'acp') {
    const acp = parseAcpConfig(paramStr(step, 'acpConfig'))
    if (!acp) {
      throw new Error(`节点「${step.title}」缺少 ACP 配置`)
    }
    const basePrompt = imageUrl ? `${prompt}\n\n[参考图片]: ${imageUrl}` : prompt
    const finalPrompt = requireJson ? `${basePrompt}\n\n${REQUIRE_JSON_SYSTEM_RULE}` : basePrompt
    const rawTimeout = step.params?.timeoutMs
    const timeoutMs =
      rawTimeout !== undefined && Number.isFinite(Number(rawTimeout))
        ? Math.max(0, Number(rawTimeout))
        : undefined
    const res = await runAcpPrompt({ acp, prompt: finalPrompt, onStreamText, timeoutMs })
    if (requireJson) {
      const parsed = extractStrictJson(res.text)
      if (!parsed.ok) {
        throw new Error(`节点「${step.title}」下游已接入「JSON 预览」，但 ACP 输出不是合法的 JSON 数据`)
      }
      onStreamText?.(parsed.formatted)
      return {
        handled: true,
        outputs: { TEXT: parsed.formatted, JSON: parsed.formatted },
        previewText: parsed.formatted,
        logMessage: `ACP (${res.commandLabel}) 生成了 JSON（${parsed.formatted.length} 字）`,
      }
    }
    return {
      handled: true,
      outputs: { TEXT: res.text },
      previewText: res.text,
      logMessage: `ACP (${res.commandLabel}) 生成了 ${res.text.length} 字`,
    }
  }

  const cfg = getApiConfig(step)
  if (!cfg) {
    return {
      handled: false,
      reason: '未配置 API Key，已转为等待外部 Agent 通过 MCP 认领完成',
    }
  }

  const modelId = paramStr(step, 'model', process.env.CREATEFLOW_TEXT_MODEL || 'gpt-4o-mini')
  const rawLen = Number(step.params?.length) || 512
  const maxOutputTokens = requireJson ? Math.max(rawLen, 2048) : rawLen
  const temperature = requireJson ? Math.min(Number(step.params?.temperature ?? 0.3), 0.3) : Number(step.params?.temperature ?? 0.7)
  const model = buildLanguageModel(
    cfg,
    modelId,
    paramStr(step, 'modelProvider', 'custom'),
    runId,
    step.id,
  )

  let text = ''
  let reasoning = ''

  const inputPayload = imageUrl
    ? {
        messages: [
          {
            role: 'user' as const,
            content: [
              { type: 'text' as const, text: prompt },
              { type: 'image' as const, image: imageUrl },
            ],
          },
        ],
      }
    : { prompt }

  const onText = (full: string) => {
    text = full
    onStreamText?.(full)
  }
  const onReasoning = (full: string) => {
    reasoning = full
    if (!text) onStreamText?.(`> 思考中…\n\n${full}`)
  }

  const nodePromptOverride = getNodeBuiltinPromptOverride(step.type)?.trim() || ''
  const combinedSystem = [nodePromptOverride, requireJson ? REQUIRE_JSON_SYSTEM_RULE : '']
    .filter(Boolean)
    .join('\n\n')

  if (tools && Object.keys(tools).length > 0) {
    const res = await piRunAgent({
      bundle: model,
      system: combinedSystem,
      ...inputPayload,
      tools,
      maxSteps: 12,
      temperature,
      maxTokens: maxOutputTokens,
      onText,
      onReasoning,
    })
    text = res.text || text
  } else {
    const res = await piStreamText({
      bundle: model,
      ...(combinedSystem ? { system: combinedSystem } : {}),
      ...inputPayload,
      temperature,
      maxTokens: maxOutputTokens,
      onText,
      onReasoning,
    })
    text = res.text || text
    reasoning = res.reasoning || reasoning
  }

  if (!text.trim()) {
    if (reasoning.trim()) {
      text = `> 提示：模型在思考阶段耗尽了字数上限（${maxOutputTokens}），未输出正文。请调大该节点的「字数上限」后重试。\n\n${reasoning}`
      onStreamText?.(text)
      return {
        handled: true,
        outputs: { TEXT: text },
        previewText: text,
        logMessage: `模型思考耗尽字数上限 (${maxOutputTokens})`,
      }
    }
    throw new Error(`模型返回空内容 (model=${modelId})`)
  }

  if (requireJson) {
    let parsed = extractStrictJson(text)
    if (!parsed.ok) {
      onStreamText?.('下游已接入 JSON 预览，正在自动修正为合法 JSON…')
      const repair = await piCompleteText({
        bundle: model,
        system: REQUIRE_JSON_SYSTEM_RULE,
        prompt: `请将以下内容整理并转换为严格合法的纯 JSON（推荐对象数组 [...] 或对象 {...}），不要包含任何 Markdown 代码块或解释文字：\n\n${text}`,
        temperature: 0.1,
        maxTokens: Math.max(maxOutputTokens, 2048),
      })
      parsed = extractStrictJson(repair.text)
    }
    if (!parsed.ok) {
      throw new Error(`节点「${step.title}」下游已接入「JSON 预览」，但模型未能生成合法的 JSON 数据`)
    }
    text = parsed.formatted
    onStreamText?.(text)
    return {
      handled: true,
      outputs: { TEXT: text, JSON: text },
      previewText: text,
      logMessage: `pi-ai (${modelId}) 生成了 JSON（${text.length} 字）`,
    }
  }

  onStreamText?.(text)
  return {
    handled: true,
    outputs: { TEXT: text },
    previewText: text,
    logMessage: `Vercel AI SDK (${modelId}) 流式生成了 ${text.length} 字`,
  }
}

export async function sourceToImageBlob(src: string): Promise<{ blob: Blob; filename: string; dataUrl: string } | null> {
  if (!src) return null
  const localPath = resolveCachedMediaLocalPath(src) ?? (existsSync(src) ? src : null)
  if (localPath && existsSync(localPath)) {
    const buf = readFileSync(localPath)
    const ext = extname(localPath).replace(/^\./, '').toLowerCase() || 'png'
    const mime =
      ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'webp'
          ? 'image/webp'
          : ext === 'gif'
            ? 'image/gif'
            : 'image/png'
    return {
      blob: new Blob([buf], { type: mime }),
      filename: `ref.${ext}`,
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    }
  }
  if (src.startsWith('data:')) {
    const match = src.match(/^data:([^;]+);base64,(.+)$/)
    if (!match) return null
    const mime = match[1]
    const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png'
    const buf = Buffer.from(match[2], 'base64')
    return { blob: new Blob([buf], { type: mime }), filename: `ref.${ext}`, dataUrl: src }
  }
  if (src.startsWith('http://') || src.startsWith('https://')) {
    const resp = await fetch(src)
    if (!resp.ok) return null
    const mime = resp.headers.get('content-type')?.split(';')[0].trim() || 'image/png'
    const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png'
    const buf = Buffer.from(await resp.arrayBuffer())
    return {
      blob: new Blob([buf], { type: mime }),
      filename: `ref.${ext}`,
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    }
  }
  return null
}

export async function callAiImage(
  prompt: string,
  step: PlanStep,
  runId: string,
  refImages: string[] = [],
): Promise<AutoExecuteResult> {
  const cfg = getApiConfig(step)
  if (!cfg) {
    return {
      handled: false,
      reason: `节点「${step.title}」未配置生图 API Key，已转为等待外部 Agent 通过 MCP 认领完成`,
    }
  }

  const model = paramStr(step, 'model', process.env.CREATEFLOW_IMAGE_MODEL || 'dall-e-3')
  const ratio = paramStr(step, 'aspectRatio', '1:1').trim() || '1:1'
  const clarity = paramStr(step, 'clarity', '1K').trim().toUpperCase()
  const count = Math.max(1, Math.min(20, Math.round(Number(step.params?.count ?? 1) || 1)))
  const concurrency = Math.max(1, Math.min(20, Math.round(Number(step.params?.concurrency ?? 5) || 5)))

  const resolveExactImageSize = (r: string, c: string): string => {
    const table: Record<string, Record<string, string>> = {
      '1K': {
        '1:1': '1024x1024',
        '4:3': '1152x864',
        '3:4': '864x1152',
        '16:9': '1280x720',
        '9:16': '720x1280',
        '3:2': '1248x832',
        '2:3': '832x1248',
      },
      '2K': {
        '1:1': '2048x2048',
        '4:3': '2048x1536',
        '3:4': '1536x2048',
        '16:9': '2560x1440',
        '9:16': '1440x2560',
        '3:2': '2304x1536',
        '2:3': '1536x2304',
      },
      '4K': {
        '1:1': '4096x4096',
        '4:3': '4096x3072',
        '3:4': '3072x4096',
        '16:9': '3840x2160',
        '9:16': '2160x3840',
        '3:2': '3840x2560',
        '2:3': '2560x3840',
      },
    }
    const tier = table[c] ?? table['1K']
    if (tier[r]) return tier[r]
    // 动态解析任意自定义比例（如 21:9 / 5:4），按 16 像素对齐
    const m = r.match(/^(\d+(?:\.\d+)?)\s*[:xX]\s*(\d+(?:\.\d+)?)$/)
    if (m) {
      const rw = Number(m[1])
      const rh = Number(m[2])
      if (rw > 0 && rh > 0) {
        const baseArea = c === '4K' ? 3840 * 2160 : c === '2K' ? 2048 * 1536 : 1024 * 1024
        const h = Math.max(256, Math.round(Math.sqrt(baseArea * (rh / rw)) / 16) * 16)
        const w = Math.max(256, Math.round((h * (rw / rh)) / 16) * 16)
        return `${w}x${h}`
      }
    }
    return tier['1:1']
  }

  const size = resolveExactImageSize(ratio, clarity)

  const uniqueRefs = Array.from(new Set(refImages.map((s) => s.trim()).filter(Boolean)))
  const loadedRefBlobs =
    uniqueRefs.length > 0
      ? (await Promise.all(uniqueRefs.map((src) => sourceToImageBlob(src)))).filter(
          (b): b is NonNullable<typeof b> => b !== null,
        )
      : []

  const generateOne = async (index: number): Promise<string> => {
    const fetcher = makeProviderFetch(
      cfg.baseUrl,
      runId,
      count > 1 ? `${runId}-${step.id}-${index + 1}` : `${runId}-${step.id}`,
    )

    const sendRequest = async (reqSize: string): Promise<Response> => {
      if (loadedRefBlobs.length > 0) {
        const form = new FormData()
        form.append('model', model)
        form.append('prompt', prompt)
        form.append('size', reqSize)
        form.append('aspect_ratio', ratio)
        form.append('n', '1')
        if (clarity === '2K' || clarity === '4K') {
          form.append('quality', 'high')
        }
        if (step.params?.transparent === true) {
          form.append('background', 'transparent')
        }
        const fieldName = loadedRefBlobs.length > 1 ? 'image[]' : 'image'
        loadedRefBlobs.forEach((b, idx) => {
          form.append(fieldName, b.blob, `ref-${idx + 1}-${b.filename}`)
        })

        const editResp = await fetcher(`${cfg.baseUrl}/images/edits`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
          },
          body: form,
        })
        if (editResp.status !== 404 && editResp.status !== 405) {
          return editResp
        }
      }

      const payload: Record<string, unknown> = {
        model,
        prompt,
        size: reqSize,
        aspect_ratio: ratio,
        n: 1,
      }
      if (clarity === '2K' || clarity === '4K') {
        payload.quality = 'high'
      }
      if (step.params?.transparent === true) {
        payload.background = 'transparent'
      }
      if (uniqueRefs.length > 0) {
        // 远程 /images/generations 无法访问本机 127.0.0.1，优先传内联 dataUrl 让远端也能拿到参考图
        payload.image_urls =
          loadedRefBlobs.length > 0 ? loadedRefBlobs.map((b) => b.dataUrl) : uniqueRefs
      }

      return fetcher(`${cfg.baseUrl}/images/generations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify(payload),
      })
    }

    const resp = await sendRequest(size)

    if (!resp.ok) {
      const body = await resp.text()
      throw new Error(`生图 API 返回错误 (${resp.status}): ${body.slice(0, 200)}`)
    }

    const data = (await resp.json()) as {
      data?: Array<{ url?: string; b64_json?: string }>
    }
    const first = data.data?.[0]
    const rawImageUrl = first?.url || (first?.b64_json ? `data:image/png;base64,${first.b64_json}` : '')
    if (!rawImageUrl) {
      throw new Error('生图 API 未返回图片地址或 base64 数据')
    }

    return cacheGeneratedMedia({
      kind: 'image',
      source: rawImageUrl,
      prompt,
      model,
      nodeTitle: step.title,
    })
  }

  if (count === 1) {
    const imageUrl = await generateOne(0)
    return {
      handled: true,
      outputs: { IMAGE: imageUrl },
      previewUrl: imageUrl,
      logMessage:
        uniqueRefs.length > 0
          ? `API (${model}) 参考 ${uniqueRefs.length} 张图生图完成`
          : `API (${model}) 生图完成`,
    }
  }

  // 多张并发生成（受 concurrency 限制，默认 5 并发）
  const workerCount = Math.min(concurrency, count)
  const results: Array<{ url?: string; error?: Error }> = new Array(count)
  let nextIdx = 0
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = nextIdx++
        if (idx >= count) break
        try {
          const url = await generateOne(idx)
          results[idx] = { url }
        } catch (err) {
          results[idx] = { error: err instanceof Error ? err : new Error(String(err)) }
        }
      }
    }),
  )

  const urls = results.map((r) => r?.url).filter((u): u is string => Boolean(u))
  if (urls.length === 0) {
    const firstErr = results.find((r) => r?.error)?.error
    throw firstErr ?? new Error('并发生图全部失败')
  }

  return {
    handled: true,
    outputs: {
      IMAGE: urls[0],
      IMAGES: JSON.stringify(urls),
    },
    previewUrl: urls[0],
    logMessage:
      uniqueRefs.length > 0
        ? `API (${model}) 参考 ${uniqueRefs.length} 张图并发生图完成 ${urls.length}/${count} 张（并发 ${workerCount}）`
        : `API (${model}) 并发生图完成 ${urls.length}/${count} 张（并发 ${workerCount}）`,
  }
}


export function resolveImageForVisionHelper(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''
  if (/^data:image\//i.test(trimmed)) return trimmed
  const localPath = resolveCachedMediaLocalPath(trimmed) || (existsSync(trimmed) ? trimmed : null)
  if (localPath && existsSync(localPath)) {
    try {
      const buf = readFileSync(localPath)
      const ext = extname(localPath).toLowerCase()
      const mime =
        ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.gif'
              ? 'image/gif'
              : 'image/jpeg'
      return `data:${mime};base64,${buf.toString('base64')}`
    } catch {
      return trimmed
    }
  }
  return trimmed
}

export function inferMultimodalKind(val: string, portType: string): 'image' | 'video' | 'audio' | 'text' {
  if (portType === 'IMAGE') return 'image'
  if (portType === 'VIDEO') return 'video'
  if (portType === 'AUDIO') return 'audio'
  const trimmed = val.trim()
  if (/^data:image\//i.test(trimmed)) return 'image'
  if (/^data:video\//i.test(trimmed)) return 'video'
  if (/^data:audio\//i.test(trimmed)) return 'audio'
  const cleanPath = trimmed.split('?')[0].toLowerCase()
  if (/\.(png|jpe?g|webp|gif|bmp|avif)$/.test(cleanPath)) return 'image'
  if (/\.(mp4|mov|webm|mkv|m4v|avi|flv)$/.test(cleanPath)) return 'video'
  if (/\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(cleanPath)) return 'audio'
  return 'text'
}

export function buildMultimodalPayload(
  items: Array<{ label: string; portType: string; value: string }>,
  boundTools: AgentToolRecord[],
  baseMessage = '',
): {
  prompt: string
  userImages: Array<{ label: string; image: string; rawUrl: string }>
  userVideos: Array<{ label: string; url: string }>
} {
  const textEntries: Array<{ label: string; content: string }> = []
  const userImages: Array<{ label: string; image: string; rawUrl: string }> = []
  const userVideos: Array<{ label: string; url: string }> = []
  const userAudios: Array<{ label: string; url: string }> = []

  for (const item of items) {
    const rawVal = (item.value ?? '').trim()
    if (!rawVal) continue
    const kind = inferMultimodalKind(rawVal, item.portType)
    if (kind === 'image') {
      const resolvedImg = resolveImageForVisionHelper(rawVal)
      if (resolvedImg) userImages.push({ label: item.label, image: resolvedImg, rawUrl: rawVal })
    } else if (kind === 'video') {
      userVideos.push({ label: item.label, url: rawVal })
    } else if (kind === 'audio') {
      userAudios.push({ label: item.label, url: rawVal })
    } else {
      textEntries.push({ label: item.label, content: rawVal })
    }
  }

  const hasVideoReader = boundTools.some(
    (t) => t.toolKind === 'video-read' || t.toolKind === 'media-capture',
  )
  const parts: string[] = []
  if (
    !baseMessage.trim() &&
    textEntries.length === 1 &&
    userImages.length === 0 &&
    userVideos.length === 0 &&
    userAudios.length === 0
  ) {
    parts.push(textEntries[0].content)
  } else {
    for (const t of textEntries) {
      parts.push(`【上游输入 · ${t.label}】\n${t.content}`)
    }
  }

  const mediaLines: string[] = []
  for (const img of userImages) {
    mediaLines.push(`- [图片 · ${img.label}] ${img.rawUrl}（已附带图片画面，可直接观察）`)
  }
  for (const vid of userVideos) {
    mediaLines.push(
      `- [视频 · ${vid.label}] ${vid.url}${
        hasVideoReader ? '（可调用 read_video_overview / inspect_video_frame 查看视频画面内容）' : ''
      }`,
    )
  }
  for (const aud of userAudios) {
    mediaLines.push(`- [音频 · ${aud.label}] ${aud.url}`)
  }
  if (mediaLines.length > 0) {
    parts.push(`【已连入上游媒体 / 文件】\n${mediaLines.join('\n')}`)
  }

  if (baseMessage.trim()) {
    parts.push(baseMessage.trim())
  } else if (mediaLines.length > 0 && textEntries.length === 0) {
    parts.push('请结合已连入的工具与技能，分析并处理以上输入的文件或媒体内容。')
  }

  return { prompt: parts.filter(Boolean).join('\n\n'), userImages, userVideos }
}

export function collectStepMultimodalInputs(
  step: PlanStep,
  resolvedInputs: Record<string, string>,
  boundTools: AgentToolRecord[],
) {
  interface InputMetaEntry {
    inputKey: string
    label: string
    portType: string
  }
  let metaList: InputMetaEntry[] = []
  const rawMetaJson = paramStr(step, '__inputMetaJson')
  if (rawMetaJson) {
    try {
      const parsed = JSON.parse(rawMetaJson) as unknown
      if (Array.isArray(parsed)) {
        metaList = parsed.filter(
          (x): x is InputMetaEntry => Boolean(x && typeof x === 'object' && typeof (x as InputMetaEntry).inputKey === 'string'),
        )
      }
    } catch {
      metaList = []
    }
  }
  if (metaList.length === 0) {
    const nonInternalKeys = Object.keys(resolvedInputs).filter(
      (k) => !k.startsWith('__') && (resolvedInputs[k] ?? '').trim().length > 0,
    )
    if (nonInternalKeys.length > 0) {
      metaList = nonInternalKeys.map((k, idx) => ({
        inputKey: k,
        label: k === 'prompt' ? '任务输入' : k === 'data' || k.startsWith('data#') ? '输入数据' : `输入 ${idx + 1}`,
        portType: 'ANY',
      }))
    }
  }
  const items = metaList
    .map((m) => ({
      label: m.label,
      portType: m.portType,
      value: (resolvedInputs[m.inputKey] ?? '').trim(),
    }))
    .filter((x) => Boolean(x.value))
  return buildMultimodalPayload(items, boundTools)
}

