import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import {
  buildPiModel,
  piCompleteText,
  piRunAgent,
  piStreamText,
  piTool as tool,
  toPiMessages,
  type PiToolDef as Tool,
} from './piRuntime'
import {
  estimatePiContextTokens,
  getOrCreatePiAgent,
  PI_DEFAULT_COMPACTION_SETTINGS,
  piMessagesToPlainTurns,
  replacePiSessionMessages,
  shouldCompactPiContext,
} from './piSessionStore'
import { z } from 'zod'
import type { AcpConfig, CliConfig } from '../src/types/model'
import type { PlanStep } from '../src/types/plan'
import { runAcpPrompt } from './acpRunner'
import { runCliPrompt } from './cliRunner'
import { resolveCredential } from './credentials'
import { cacheGeneratedMedia, resolveCachedMediaLocalPath, resolveMediaDir } from './mediaCache'
import { synthesizeEdgeTts, synthesizeOpenAiTts } from './ttsRunner'
import { composeStoryboardVideo } from './videoComposer'
import { renderVideoEditorProject } from './videoEditorRenderer'
import { parseEditorProject } from '../src/types/videoEditor'
import { isPublishNodeKind, PUBLISH_PLATFORM_MAP } from '../src/data/publishPlatforms'
import { buildDirectSearchUrl, isSearchNodeKind, SEARCH_PLATFORM_MAP } from '../src/data/searchPlatforms'
import { BROWSER_SPEC_MAP, isBrowserId, isSiteId } from '../src/data/siteSessions'
import { resolvePublishTags } from '../src/data/publishTags'
import { launchSiteSession } from './siteSessionRunner'
import { withMaterialMcpTools } from './materialMcpClient'
import { getEgoSkillGuide, runEgoNodeScript } from './egoBrowserRunner'
import { isPreviewWorkNodeKind, PREVIEW_WORK_PLATFORM_MAP } from '../src/data/previewWorkPlatforms'
import { searchKb, type EmbedConfig } from './vectorStore'
import { listTasks } from './taskStore'
import { getSkillDetail, mergeSkillStructured, type SkillTranslation } from './skillStore'
import { getWechatAccountStatus, pollWechatUpdates, sendWechatTextMessage } from './wechatIlink'
import { extractFirstVideoUrl } from './videoDownloadRunner'
import {
  extractSingleVideoFrame,
  extractVideoContactSheets,
  formatTimecode,
  type VideoReadMode,
  type VideoReadQuality,
} from './videoReadRunner'
import { runLocalWhisperGpu } from './whisperRunner'
import { bundleMotionCanvasHtml, type MotionCanvasSceneInput } from './motionCanvasRunner'
import {
  ApiFilterReactAgent,
  ChatAgentRunner,
  compactChatHistory,
  compactForPrompt,
  extractStrictJson,
  locatePrimaryArray,
  parseBoundAgentTools,
  ReactAgentRunner,
  REQUIRE_JSON_SYSTEM_RULE,
  StoryboardReactAgent,
  VideoDownloadReactAgent,
  type AgentQuestionCard,
  type AgentToolRecord,
  type CanvasStoryboardShotRecord,
  type ChatAttachmentInput,
  type ChatTurnMessage,
  type StoryboardShotRecord,
} from './reactAgent'

export interface AutoExecuteResult {
  handled: boolean
  reason?: string
  outputs?: Record<string, string>
  previewUrl?: string
  previewText?: string
  logMessage?: string
}

function paramStr(step: PlanStep, key: string, fallback = ''): string {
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

function expandHome(inputPath: string): string {
  const trimmed = inputPath.trim() || '~/CreateFlow'
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(homedir(), trimmed.slice(2))
  }
  return resolve(trimmed)
}

function formatFileName(naming: string, ext: string, seqIndex?: number): string {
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

function inferExtFromMime(mime: string, fallback = 'bin'): string {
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

function getApiConfig(step: PlanStep): { baseUrl: string; apiKey: string; protocol: string } | null {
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
function makeProviderFetch(baseUrl: string, sessionId: string, requestId: string): typeof fetch {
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

function buildLanguageModel(
  cfg: { baseUrl: string; apiKey: string; protocol: string },
  modelId: string,
  providerName: string,
  runId: string,
  stepId: string,
) {
  return buildPiModel(cfg, modelId, providerName, runId, stepId)
}

function parseCliConfig(raw: string): CliConfig | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as CliConfig
    if (parsed && typeof parsed.command === 'string') return parsed
  } catch {
    /* ignore */
  }
  return null
}

function parseAcpConfig(raw: string): AcpConfig | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as AcpConfig
    if (parsed && typeof parsed.command === 'string') return parsed
  } catch {
    /* ignore */
  }
  return null
}

async function callAiText(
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

  if (tools && Object.keys(tools).length > 0) {
    const res = await piRunAgent({
      bundle: model,
      system: requireJson ? REQUIRE_JSON_SYSTEM_RULE : '',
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
      ...(requireJson ? { system: REQUIRE_JSON_SYSTEM_RULE } : {}),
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

async function sourceToImageBlob(src: string): Promise<{ blob: Blob; filename: string; dataUrl: string } | null> {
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

async function callAiImage(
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

function parseStoryboardJsonArray(rawText: string): Array<Record<string, unknown>> {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')

  // 1. Fast path: complete [...] JSON array
  const match = cleaned.match(/\[[\s\S]*\]/)
  if (match) {
    try {
      const parsed = JSON.parse(match[0])
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as Array<Record<string, unknown>>
      }
    } catch {
      /* fall through to resilient object extraction */
    }
  }

  // 2. Resilient fallback: extract every complete top-level `{ ... }` object (handles truncated output)
  const startIdx = cleaned.indexOf('[')
  const scan = startIdx >= 0 ? cleaned.slice(startIdx + 1) : cleaned
  const items: Array<Record<string, unknown>> = []
  let depth = 0
  let inString = false
  let escaped = false
  let objStart = -1

  for (let i = 0; i < scan.length; i += 1) {
    const ch = scan[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      if (depth === 0) objStart = i
      depth += 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 0 && objStart >= 0) {
        const slice = scan.slice(objStart, i + 1)
        try {
          const obj = JSON.parse(slice) as Record<string, unknown>
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            items.push(obj)
          }
        } catch {
          /* skip malformed object */
        }
        objStart = -1
      }
    }
  }
  return items
}

interface ShotRow {
  id: string
  name: string
  desc: string
  attrs?: Record<string, string>
  model?: string
  image: string
  audio?: string
  lockText?: boolean
  lockImage?: boolean
  lockAudio?: boolean
}

function parseShotDurationSec(attrs?: Record<string, string>): number | undefined {
  if (!attrs) return undefined
  for (const [k, v] of Object.entries(attrs)) {
    if (/时长|秒|duration/i.test(k) && v?.trim()) {
      const m = v.trim().match(/(\d+(?:\.\d+)?)/)
      if (m) {
        const n = Number.parseFloat(m[1])
        if (Number.isFinite(n) && n >= 0.3 && n <= 120) return n
      }
    }
  }
  return undefined
}

function findSubtitleText(attrs?: Record<string, string>): string {
  if (!attrs) return ''
  const entries = Object.entries(attrs).filter(([, v]) => Boolean(v?.trim()))
  if (entries.length === 0) return ''
  const exact = entries.find(([k]) => k.trim() === '字幕' || k.toLowerCase().trim() === 'subtitle')
  if (exact) return exact[1].trim()
  const sub = entries.find(([k]) => /字幕|subtitle/i.test(k))
  if (sub) return sub[1].trim()
  const alt = entries.find(([k]) => /旁白|台词|配音|口播|解说|narration|voiceover|caption|tts/i.test(k))
  return alt ? alt[1].trim() : ''
}

function normalizeShotAttrs(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw) return out
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>
        const k = String(rec.key ?? rec.name ?? '').trim()
        const v = String(rec.value ?? rec.val ?? '').trim()
        if (k) out[k] = v
      }
    }
    return out
  }
  if (typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const key = k.trim()
      if (!key) continue
      out[key] = v === null || v === undefined ? '' : typeof v === 'string' ? v.trim() : String(v)
    }
  }
  return out
}

/**
 * ReAct loop for Storyboard Phase 1 using Vercel AI SDK (`generateText` + tools + `stopWhen`).
 * Streams each `add_shot` / `update_shot` / `remove_shot` mutation to the canvas live.
 */
async function runStoryboardReactAgent(
  rows: ShotRow[],
  script: string,
  sys: string,
  textStep: PlanStep,
  textModelId: string,
  runId: string,
  onStepOutputs?: (outputs: Record<string, string>) => void,
): Promise<{ rows: ShotRow[]; note: string }> {
  // Local CLI / ACP mode for storyboard text generation
  if (paramStr(textStep, 'modelProtocol') === 'local-cli' || paramStr(textStep, 'modelProtocol') === 'acp') {
    const isAcp = paramStr(textStep, 'modelProtocol') === 'acp'
    const cli = isAcp ? null : parseCliConfig(paramStr(textStep, 'cliConfig'))
    const acp = isAcp ? parseAcpConfig(paramStr(textStep, 'acpConfig')) : null
    if (!isAcp && !cli) {
      throw new Error('分镜文本模型缺少本地 CLI 配置')
    }
    if (isAcp && !acp) {
      throw new Error('分镜文本模型缺少 ACP 配置')
    }
    const cliPrompt = `你是一名专业的影视分镜师。请严格按照以下文案的完整结构与叙事节奏逐一拆解分镜：
1. 完整覆盖文案中的所有章节、段落、情节或要点，严禁删减或压缩数量，顺序与文案完全一致。
2. 每个分镜聚焦一个清晰可拍的具体画面。
3. 根据提示词要求为每个分镜生成结构化的额外属性（key-value 键值对，例如景别、运镜、时长、旁白、色调、音效等；若提示词指定了特定属性字段，必须严格按指定键名生成）。
${sys ? `4. 统一提示词与属性要求：${sys}\n` : ''}
请严格只输出一个标准 JSON 数组（不要输出其他解释文字），每个元素包含：
- "name": 分镜名称（4-10字）
- "desc": 中文分镜描述（50-100字，直接用于生图）
- "attrs": 额外属性对象（key-value 字符串映射，如 {"景别": "特写", "运镜": "缓慢推进"}）

文案内容：
${script}`
    const res = isAcp
      ? await runAcpPrompt({ acp: acp!, prompt: cliPrompt })
      : await runCliPrompt({ cli: cli!, prompt: cliPrompt })
    const generated = parseStoryboardJsonArray(res.text)
    if (generated.length === 0) {
      throw new Error(`${isAcp ? 'ACP' : '本地 CLI'}（${res.commandLabel}）未返回有效的分镜 JSON 数组`)
    }
    const count = Math.max(rows.length, generated.length)
    const merged: ShotRow[] = []
    for (let idx = 0; idx < count; idx += 1) {
      const existing = rows[idx]
      const g = generated[idx]
      if (existing?.lockText) {
        merged.push(existing)
      } else if (g) {
        merged.push({
          id: existing?.id || `s${idx + 1}`,
          name: String(g.name ?? `分镜 ${idx + 1}`),
          desc: String(g.desc || g.prompt || ''),
          attrs: normalizeShotAttrs(g.attrs ?? g.attributes ?? g.extra),
          model: existing?.model ?? '',
          image: existing?.lockImage ? existing.image : '',
          audio: existing?.lockAudio ? existing.audio ?? '' : '',
          lockText: false,
          lockImage: existing?.lockImage === true,
          lockAudio: existing?.lockAudio === true,
        })
      }
    }
    onStepOutputs?.({ ITEMS_JSON: JSON.stringify(merged) })
    return { rows: merged, note: `本地 CLI (${res.commandLabel}) 拆解完成` }
  }

  const cfg = getApiConfig(textStep)
  if (!cfg) {
    throw new Error('分镜文本模型未配置 API Key，无法生成分镜文案')
  }

  const model = buildLanguageModel(
    cfg,
    textModelId,
    paramStr(textStep, 'modelProvider', 'custom'),
    runId,
    `${textStep.id}-react`,
  )

  const working: ShotRow[] = rows.map((r) => ({ ...r }))
  let seq = 0
  let mutated = false

  const emitLive = () => {
    onStepOutputs?.({ ITEMS_JSON: JSON.stringify(working) })
  }

  const tools = {
    get_storyboard: tool({
      description: '查看当前分镜列表（含 1 起始序号、分镜名、画面描述、额外属性及文案/图片锁定状态）。',
      inputSchema: z.object({}),
      execute: async () => ({
        total: working.length,
        shots: working.map((r, i) => ({
          index: i + 1,
          id: r.id,
          name: r.name,
          desc: r.desc,
          attrs: r.attrs ?? {},
          lockText: r.lockText === true,
          lockImage: r.lockImage === true,
        })),
      }),
    }),

    add_shot: tool({
      description: '新增一条分镜。不传 insertAt 时追加到末尾；传 1 起始序号 insertAt 可插入到指定位置。',
      inputSchema: z.object({
        name: z.string().min(1).describe('分镜名称（4-10字，贴合对应文案段落主题）'),
        desc: z
          .string()
          .min(1)
          .describe('中文分镜画面描述（50-100字，直接用于生图，包含景别、主体人物与动作、环境道具、光影与氛围）'),
        attrs: z
          .record(z.string(), z.string())
          .optional()
          .describe('可选，根据提示词要求生成的额外 key-value 属性（如 {"景别": "特写", "运镜": "推镜", "时长": "3s"}）'),
        insertAt: z.number().int().min(1).optional().describe('可选，1 起始插入位置'),
      }),
      execute: async ({ name, desc, attrs, insertAt }) => {
        seq += 1
        const item: ShotRow = {
          id: `s${Date.now().toString(36)}${seq}`,
          name: name.trim(),
          desc: desc.trim(),
          attrs: normalizeShotAttrs(attrs),
          model: '',
          image: '',
          lockText: false,
          lockImage: false,
        }
        const pos =
          insertAt !== undefined
            ? Math.max(0, Math.min(working.length, insertAt - 1))
            : working.length
        working.splice(pos, 0, item)
        mutated = true
        emitLive()
        return { ok: true, index: pos + 1, id: item.id, name: item.name, total: working.length }
      },
    }),

    update_shot: tool({
      description: '更新指定序号（1 起始）的未锁定分镜名称、描述与额外属性。若该行文案已锁定会被拒绝。',
      inputSchema: z.object({
        index: z.number().int().min(1).describe('分镜序号（从 1 开始）'),
        name: z.string().min(1).describe('新的分镜名称（4-10字）'),
        desc: z
          .string()
          .min(1)
          .describe('新的中文分镜画面描述（50-100字，直接用于生图，包含景别、主体人物与动作、环境道具、光影与氛围）'),
        attrs: z
          .record(z.string(), z.string())
          .optional()
          .describe('可选，根据提示词要求生成的额外 key-value 属性'),
      }),
      execute: async ({ index, name, desc, attrs }) => {
        const target = working[index - 1]
        if (!target) {
          return { ok: false, error: `分镜 #${index} 不存在（当前共 ${working.length} 条）` }
        }
        if (target.lockText) {
          return { ok: false, error: `分镜 #${index}「${target.name}」文案已锁定，不能修改，请保留原样` }
        }
        target.name = name.trim()
        target.desc = desc.trim()
        if (attrs !== undefined) {
          target.attrs = normalizeShotAttrs(attrs)
        }
        if (!target.lockImage) {
          target.image = ''
        }
        mutated = true
        emitLive()
        return { ok: true, index, id: target.id, name: target.name, total: working.length }
      },
    }),

    remove_shot: tool({
      description: '删除指定序号（1 起始）的多余未锁定分镜。已锁定的分镜无法删除。',
      inputSchema: z.object({
        index: z.number().int().min(1).describe('要删除的分镜序号（从 1 开始）'),
      }),
      execute: async ({ index }) => {
        const target = working[index - 1]
        if (!target) {
          return { ok: false, error: `分镜 #${index} 不存在` }
        }
        if (target.lockText) {
          return { ok: false, error: `分镜 #${index}「${target.name}」文案已锁定，不能删除` }
        }
        working.splice(index - 1, 1)
        mutated = true
        emitLive()
        return { ok: true, removedIndex: index, total: working.length }
      },
    }),

    finish_storyboard: tool({
      description: '确认所有文案段落都已完整拆解为分镜且顺序正确后，调用此工具结束任务。',
      inputSchema: z.object({
        summary: z.string().describe('简短总结拆解的分镜总数与覆盖情况'),
      }),
      execute: async ({ summary }) => ({
        ok: true,
        total: working.length,
        summary,
      }),
    }),
  }

  const systemPrompt = `你是一名专业的影视分镜师，正在通过工具逐步构建完整、精准的中文分镜表。

工作流程（ReAct）：
1. 先调用 get_storyboard 查看现有分镜（注意哪些行是 lockText=true 已锁定的，哪些是未锁定的旧/占位分镜）。
2. 仔细通读输入文案，严格按照文案的完整结构（所有章节、段落、核心情节/画面节点）逐一拆解分镜：
   - 严禁随意删减、跳过或强行压缩分镜数量；文案有多少个独立段落/场景/情节节点，就拆解出对应数量的分镜，顺序与文案完全一致。
   - 每个分镜只聚焦一个清晰可拍的具体画面，不要把多个完全不同的情节塞进同一个分镜。
   - 根据提示词要求，在 add_shot / update_shot 的 attrs 字段中生成每个分镜的 key-value 额外属性（例如景别、运镜、时长、旁白、色调、音效等；若提示词明确指定了属性键名，必须严格按指定键名填写）。
   - 已有的未锁定占位/旧分镜可直接用 update_shot 覆盖，不够的用 add_shot 逐条补齐，多余的未锁定分镜用 remove_shot 删除。
   - 任何 lockText=true 的分镜绝对不要修改或删除，围绕它们做好前后衔接即可。
3. 拆解完成后，先核对分镜列表是否完整覆盖文案每一段；确认无遗漏后调用 finish_storyboard 结束。${sys ? `\n\n统一提示词与属性要求：${sys}` : ''}`

  const result = await piRunAgent({
    bundle: model,
    system: systemPrompt,
    prompt: `请根据以下文案拆解并完善分镜表：\n\n${script}`,
    tools,
    temperature: 0.7,
    maxTokens: 4096,
    maxSteps: 30,
    stopOnToolNames: ['finish_storyboard'],
  })

  if (mutated) {
    return {
      rows: working,
      note: `ReAct ${result.steps} 步拆解完成`,
    }
  }

  // Fallback: if a provider/model doesn't support tool calling and replied with raw JSON array text
  const fallback = parseStoryboardJsonArray(result.text ?? '')
  if (fallback.length > 0) {
    const count = Math.max(working.length, fallback.length)
    const merged: ShotRow[] = []
    for (let idx = 0; idx < count; idx += 1) {
      const existing = working[idx]
      const g = fallback[idx]
      if (existing?.lockText) {
        merged.push(existing)
      } else if (g) {
        merged.push({
          id: existing?.id || `s${idx + 1}`,
          name: String(g.name ?? `分镜 ${idx + 1}`),
          desc: String(g.desc || g.prompt || ''),
          attrs: normalizeShotAttrs(g.attrs ?? g.attributes ?? g.extra),
          model: existing?.model ?? '',
          image: existing?.lockImage ? existing.image : '',
          audio: existing?.lockAudio ? existing.audio ?? '' : '',
          lockText: false,
          lockImage: existing?.lockImage === true,
          lockAudio: existing?.lockAudio === true,
        })
      }
    }
    onStepOutputs?.({ ITEMS_JSON: JSON.stringify(merged) })
    return { rows: merged, note: '文本模型 JSON 回退解析完成' }
  }

  throw new Error(
    `分镜 ReAct 未生成任何分镜（model=${textModelId}，steps=${result.steps}）`,
  )
}

interface ImageLoopConfig {
  entryNodeId: string
  entryPort: string
  exitNodeId: string
  exitPort: string
  steps: PlanStep[]
}

/** Execute an in-loop image generation subgraph wired into a storyboard node. */
async function executeImageLoop(
  loop: ImageLoopConfig,
  promptText: string,
  runId: string,
): Promise<AutoExecuteResult> {
  const outputsByNode = new Map<string, Record<string, string>>()

  for (const innerStep of loop.steps) {
    const resolved: Record<string, string> = {}
    for (const [inputKey, [srcId, srcPort]] of Object.entries(innerStep.inputs)) {
      const srcOut = outputsByNode.get(srcId)
      if (!srcOut) continue
      const val = srcOut[srcPort] ?? srcOut[srcPort.toUpperCase()] ?? Object.values(srcOut)[0]
      if (val !== undefined) resolved[inputKey] = val
    }
    if (innerStep.id === loop.entryNodeId) {
      resolved[loop.entryPort] = promptText
    }
    const res = await runAutoExecutor(innerStep, resolved, runId)
    if (!res.handled) {
      return res
    }
    outputsByNode.set(innerStep.id, res.outputs ?? {})
  }

  const exitOut = outputsByNode.get(loop.exitNodeId) ?? {}
  const image = exitOut[loop.exitPort] ?? exitOut.IMAGE ?? Object.values(exitOut)[0]
  if (!image) {
    throw new Error('内循环生图组件未输出图片')
  }
  return { handled: true, outputs: { IMAGE: image }, previewUrl: image }
}

/** Execute an in-loop TTS audio generation subgraph wired into a storyboard node. */
async function executeAudioLoop(
  loop: ImageLoopConfig,
  subtitleText: string,
  runId: string,
): Promise<AutoExecuteResult> {
  const outputsByNode = new Map<string, Record<string, string>>()

  for (const innerStep of loop.steps) {
    const resolved: Record<string, string> = {}
    for (const [inputKey, [srcId, srcPort]] of Object.entries(innerStep.inputs)) {
      const srcOut = outputsByNode.get(srcId)
      if (!srcOut) continue
      const val = srcOut[srcPort] ?? srcOut[srcPort.toUpperCase()] ?? Object.values(srcOut)[0]
      if (val !== undefined) resolved[inputKey] = val
    }
    if (innerStep.id === loop.entryNodeId) {
      resolved[loop.entryPort] = subtitleText
    }
    const res = await runAutoExecutor(innerStep, resolved, runId)
    if (!res.handled) {
      return res
    }
    outputsByNode.set(innerStep.id, res.outputs ?? {})
  }

  const exitOut = outputsByNode.get(loop.exitNodeId) ?? {}
  const audio = exitOut[loop.exitPort] ?? exitOut.AUDIO ?? Object.values(exitOut)[0]
  if (!audio) {
    throw new Error('内循环语音组件未输出语音')
  }
  return { handled: true, outputs: { AUDIO: audio } }
}

/** Global serial mutex for Computer Use publish nodes so parallel branches never fight over mouse/keyboard. */
let publishMutexTail: Promise<void> = Promise.resolve()

async function withPublishMutex<T>(fn: () => Promise<T>): Promise<T> {
  const prev = publishMutexTail
  let release!: () => void
  publishMutexTail = new Promise<void>((resolve) => {
    release = resolve
  })
  await prev
  try {
    return await fn()
  } finally {
    release()
  }
}

async function resolveUploadFilePath(raw?: string): Promise<string> {
  const val = (raw ?? '').trim()
  if (!val) return ''
  const cached = resolveCachedMediaLocalPath(val)
  if (cached) return cached
  if (val.startsWith('data:')) {
    const kind = val.startsWith('data:video/')
      ? 'video'
      : val.startsWith('data:audio/')
        ? 'audio'
        : 'image'
    const cachedUrl = await cacheGeneratedMedia({ kind, source: val, nodeTitle: '发布作品' })
    return resolveCachedMediaLocalPath(cachedUrl) ?? val
  }
  return val
}

export async function runAutoExecutor(
  step: PlanStep,
  resolvedInputs: Record<string, string>,
  runId = 'run-default',
  onStreamText?: (fullText: string) => void,
  onStepOutputs?: (outputs: Record<string, string>) => void,
): Promise<AutoExecuteResult> {
  switch (step.type) {
    case 'text-input': {
      const rawItems = paramStr(step, 'items')
      if (rawItems) {
        try {
          const parsed = JSON.parse(rawItems) as unknown
          if (Array.isArray(parsed) && parsed.length >= 2) {
            const kvMap: Record<string, string> = {}
            parsed.forEach((entry, idx) => {
              if (!entry || typeof entry !== 'object') return
              const obj = entry as Record<string, unknown>
              const k = String(obj.key ?? '').trim() || `${step.title.trim() || step.id}_${idx + 1}`
              kvMap[k] = String(obj.value ?? '')
            })
            const jsonText = JSON.stringify(kvMap, null, 2)
            return {
              handled: true,
              outputs: { TEXT: jsonText, ...kvMap },
              previewText: jsonText,
            }
          }
        } catch {
          /* fall back to single text */
        }
      }
      const text = String(step.params?.text ?? '')
      return { handled: true, outputs: { TEXT: text }, previewText: text }
    }

    case 'image-input': {
      const rawItems = paramStr(step, 'items')
      if (rawItems) {
        try {
          const parsed = JSON.parse(rawItems) as unknown
          if (Array.isArray(parsed) && parsed.length >= 2) {
            const kvMap: Record<string, string> = {}
            let firstImg = ''
            parsed.forEach((entry, idx) => {
              if (!entry || typeof entry !== 'object') return
              const obj = entry as Record<string, unknown>
              const k = String(obj.key ?? '').trim() || `${step.title.trim() || step.id}_${idx + 1}`
              const v = String(obj.value ?? '')
              kvMap[k] = v
              if (!firstImg && v.trim()) firstImg = v.trim()
            })
            return {
              handled: true,
              outputs: { IMAGE: firstImg, IMAGES_JSON: JSON.stringify(kvMap), ...kvMap },
              previewUrl: firstImg || undefined,
            }
          }
        } catch {
          /* fall back to single file */
        }
      }
      const file = String(step.params?.file ?? '')
      return { handled: true, outputs: { IMAGE: file }, previewUrl: file || undefined }
    }

    case 'prompt-template': {
      const template = String(step.params?.template ?? '')
      const defaultInput = resolvedInputs.text ?? Object.values(resolvedInputs)[0] ?? ''
      let hasPlaceholder = false
      const rendered = template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (match, rawKey: string) => {
        const key = rawKey.trim()
        if (key === '输入') {
          if (Object.keys(resolvedInputs).length === 0) return match
          hasPlaceholder = true
          return defaultInput
        }
        if (Object.prototype.hasOwnProperty.call(resolvedInputs, key)) {
          hasPlaceholder = true
          return resolvedInputs[key] ?? ''
        }
        return match
      })

      const finalText = hasPlaceholder
        ? rendered
        : defaultInput
          ? `${template}\n${defaultInput}`
          : template
      return { handled: true, outputs: { TEXT: finalText }, previewText: finalText }
    }

    case 'preview': {
      let image = resolvedInputs.image
      let images: string[] = []
      let video = resolvedInputs.video
      let audio = resolvedInputs.audio
      let html = resolvedInputs.html
      let text = resolvedInputs.text
      const unified = resolvedInputs.in

      const isSingleImageToken = (raw: string): boolean => {
        const t = raw.trim()
        if (!t || /\s/.test(t)) return false
        const low = t.toLowerCase()
        const clean = low.split(/[?#]/)[0]
        return (
          low.startsWith('data:image/') ||
          /^(?:https?:\/\/[^\s]+)?\/api\/media\/(?:ima|img)-[a-z0-9_-]+$/i.test(clean) ||
          /\.(png|jpg|jpeg|webp|gif|svg|bmp|avif)$/.test(clean)
        )
      }

      if (unified && !image && !video && !audio && !html && !text) {
        const trimmed = unified.trim()
        const lines = trimmed
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
        const isSingleToken = Boolean(trimmed) && !/\s/.test(trimmed)
        const lower = trimmed.toLowerCase()
        const cleanUrl = lower.split(/[?#]/)[0]
        if (lines.length > 1 && lines.every((l) => isSingleImageToken(l))) {
          images = lines
          image = lines[0]
        } else if (
          isSingleToken &&
          (lower.startsWith('data:video/') ||
            /^(?:https?:\/\/[^\s]+)?\/api\/media\/vid-[a-z0-9_-]+$/i.test(cleanUrl) ||
            /\.(mp4|webm|mov|m4v)$/.test(cleanUrl))
        ) {
          video = trimmed
        } else if (
          isSingleToken &&
          (lower.startsWith('data:audio/') ||
            /^(?:https?:\/\/[^\s]+)?\/api\/media\/aud-[a-z0-9_-]+$/i.test(cleanUrl) ||
            /\.(mp3|wav|ogg|m4a|flac)$/.test(cleanUrl))
        ) {
          audio = trimmed
        } else if (
          isSingleToken &&
          (lower.startsWith('data:text/html') ||
            /^(?:https?:\/\/[^\s]+)?\/api\/media\/htm-[a-z0-9_-]+$/i.test(cleanUrl) ||
            /\.html?$/.test(cleanUrl))
        ) {
          html = trimmed
        } else if (isSingleImageToken(trimmed)) {
          image = trimmed
        } else {
          text = unified
        }
      }

      const passthrough = video || html || (images.length > 1 ? images.join('\n') : image) || audio || text || unified || ''
      return {
        handled: true,
        outputs: {
          ...(passthrough ? { OUT: passthrough } : {}),
          ...(image ? { IMAGE: image } : {}),
          ...(images.length > 1 ? { IMAGES: JSON.stringify(images) } : {}),
          ...(video ? { VIDEO: video } : {}),
          ...(audio ? { AUDIO: audio } : {}),
          ...(html ? { HTML: html } : {}),
          ...(text ? { TEXT: text } : {}),
        },
        previewUrl: image || '',
        previewText: text || '',
        logMessage: video
          ? '已更新视频预览'
          : images.length > 1
            ? `已更新图片预览（${images.length} 张）`
            : image
              ? '已更新图片预览'
              : audio
                ? '已更新语音预览'
                : '已更新文本预览',
      }
    }

    case 'json-preview': {
      const raw = (resolvedInputs.in ?? resolvedInputs.text ?? '').trim()
      const visualCfgOut = (resolvedInputs.visualConfig ?? '').trim() || paramStr(step, 'visualConfig')
      const extracted = extractStrictJson(raw)
      const formatted = extracted.ok ? extracted.formatted : raw
      const isJson = extracted.ok
      return {
        handled: true,
        outputs: {
          ...(formatted ? { OUT: formatted, JSON: formatted, TEXT: formatted } : {}),
          ...(visualCfgOut ? { VISUAL_CONFIG: visualCfgOut } : {}),
        },
        previewText: formatted || undefined,
        logMessage: isJson ? '已更新 JSON 预览' : '已更新文本预览',
      }
    }

    case 'api-request': {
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

    case 'api-filter': {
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
            runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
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

    case 'ego-skill': {
      return {
        handled: true,
        outputs: { EGO: 'ego-browser', TEXT: 'Ego 技能包已就绪（请连入 ReAct 节点的「工具」端口）' },
        previewText: 'Ego 技能包已就绪',
      }
    }

    case 'agent-memory': {
      let items: Array<{ title?: string; content?: string; locked?: boolean }> = []
      const rawItems = String(step.params?.items ?? '').trim()
      if (rawItems) {
        try {
          const parsed = JSON.parse(rawItems) as unknown
          if (Array.isArray(parsed)) {
            items = parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          }
        } catch {
          items = []
        }
      }
      const fallback = String(step.params?.content ?? '').trim()
      const md =
        items.length > 0
          ? items
              .map((m) => String(m.content ?? m.title ?? '').trim())
              .filter(Boolean)
              .join('\n\n---\n\n')
          : fallback
      return {
        handled: true,
        outputs: { MEMORY: md, TEXT: md },
        previewText: md,
        logMessage: `记忆节点：共 ${items.length || (fallback ? 1 : 0)} 条`,
      }
    }

    case 'python-scripts': {
      const rawScripts = paramStr(step, 'scripts', '[]')
      let count = 0
      try {
        const parsed = JSON.parse(rawScripts) as unknown
        if (Array.isArray(parsed)) count = parsed.length
      } catch {
        count = 0
      }
      return {
        handled: true,
        outputs: { SCRIPTS: rawScripts, TEXT: `Python 脚本库（${count} 个脚本）` },
        previewText: `Python 脚本库（${count} 个脚本）`,
      }
    }

    case 'vector-kb': {
      const kbId = paramStr(step, 'kbId') || step.id
      const query = (resolvedInputs.query ?? '').trim()
      const rawTopK = Number(step.params?.topK)
      const topK = Number.isFinite(rawTopK) && rawTopK >= 1 ? Math.min(20, Math.round(rawTopK)) : 5
      const embedMode = paramStr(step, 'embedMode', 'local') === 'api' ? 'api' : 'local'
      const embedConfig: EmbedConfig = {
        mode: embedMode,
        baseUrl: paramStr(step, 'embedBaseUrl') || undefined,
        apiKeyEnv: paramStr(step, 'embedApiKeyEnv') || undefined,
        model: paramStr(step, 'embedModel') || undefined,
      }
      if (!query) {
        return {
          handled: true,
          outputs: { KB_TOOL: kbId, TEXT: '' },
          previewText: '向量知识库就绪（可连入 ReAct / 智能体工具端口，或接入查询文本进行检索）',
        }
      }
      const res = await searchKb({ kbId, query, topK, embedConfig })
      const formatted = res.hits
        .map((h, i) => `[${i + 1}] (${h.source} · 相关度 ${(h.score * 100).toFixed(1)}%)\n${h.text}`)
        .join('\n\n---\n\n')
      return {
        handled: true,
        outputs: { KB_TOOL: kbId, TEXT: formatted, OUT: formatted },
        previewText: formatted || '未检索到相关文档片段',
        logMessage: `向量检索命中 ${res.hits.length} 条（扫描 ${res.totalScanned} 个分块）`,
      }
    }

    case 'agent': {
      const modelId = paramStr(step, 'model')
      if (!modelId) {
        throw new Error(`节点「${step.title}」未选择执行模型`)
      }
      const rawSys = paramStr(step, 'systemPrompt')
      const rawPrompt = paramStr(step, 'prompt')
      const maxSteps = 200

      const namedInputs: Record<string, string> = {}
      for (const [k, v] of Object.entries(resolvedInputs)) {
        if (!k.includes('#') && !k.startsWith('__agentTool__')) {
          namedInputs[k] = v
        }
      }

      const renderVars = (tpl: string): string =>
        tpl.replace(/\{\{([^{}]+)\}\}/g, (full, rawKey: string) => {
          const key = rawKey.trim()
          if (!key) return full
          if (key in namedInputs) return namedInputs[key]
          const cred = resolveCredential(key)
          return cred ?? full
        })

      // 解析所有连入「多元输入」端口的文本、图片、视频、音频与文件
      interface InputMetaEntry {
        inputKey: string
        label: string
        portType: string
        sourceKind: string
        sourcePort: string
      }
      let inputMetaList: InputMetaEntry[] = []
      const rawMetaJson = paramStr(step, '__inputMetaJson')
      if (rawMetaJson) {
        try {
          const parsed = JSON.parse(rawMetaJson) as unknown
          if (Array.isArray(parsed)) {
            inputMetaList = parsed.filter(
              (x): x is InputMetaEntry => Boolean(x && typeof x === 'object' && typeof (x as InputMetaEntry).inputKey === 'string'),
            )
          }
        } catch {
          inputMetaList = []
        }
      }
      if (inputMetaList.length === 0) {
        const promptKeys = Object.keys(resolvedInputs).filter((k) => k.startsWith('prompt#'))
        if (promptKeys.length > 0) {
          inputMetaList = promptKeys.map((k, idx) => ({
            inputKey: k,
            label: `输入 ${idx + 1}`,
            portType: 'ANY',
            sourceKind: '',
            sourcePort: '',
          }))
        } else if ((resolvedInputs.prompt ?? '').trim()) {
          inputMetaList = [
            { inputKey: 'prompt', label: '任务输入', portType: 'TEXT', sourceKind: '', sourcePort: '' },
          ]
        }
      }

      const resolveImageForVision = (rawUrl: string): string => {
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

      const inferMediaKind = (val: string, portType: string): 'image' | 'video' | 'audio' | 'text' => {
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

      const textEntries: Array<{ label: string; content: string }> = []
      const userImages: Array<{ label: string; image: string; rawUrl: string }> = []
      const userVideos: Array<{ label: string; url: string }> = []
      const userAudios: Array<{ label: string; url: string }> = []

      for (const meta of inputMetaList) {
        const rawVal = (resolvedInputs[meta.inputKey] ?? '').trim()
        if (!rawVal) continue
        const kind = inferMediaKind(rawVal, meta.portType)
        if (kind === 'image') {
          const resolvedImg = resolveImageForVision(rawVal)
          if (resolvedImg) {
            userImages.push({ label: meta.label, image: resolvedImg, rawUrl: rawVal })
          }
        } else if (kind === 'video') {
          userVideos.push({ label: meta.label, url: rawVal })
        } else if (kind === 'audio') {
          userAudios.push({ label: meta.label, url: rawVal })
        } else {
          textEntries.push({ label: meta.label, content: rawVal })
        }
      }

      const inlinePrompt = renderVars(rawPrompt).trim()
      const boundTools = parseBoundAgentTools(step)
      const hasVideoReader = boundTools.some((t) => t.toolKind === 'video-read')

      const promptParts: string[] = []
      if (textEntries.length === 1 && userImages.length === 0 && userVideos.length === 0 && userAudios.length === 0) {
        promptParts.push(textEntries[0].content)
      } else {
        for (const t of textEntries) {
          promptParts.push(`【输入 · ${t.label}】\n${t.content}`)
        }
      }
      if (inlinePrompt) {
        promptParts.push(inlinePrompt)
      }

      const mediaLines: string[] = []
      for (const img of userImages) {
        mediaLines.push(`- [图片 · ${img.label}] ${img.rawUrl}（已附带图片画面，可直接观察）`)
      }
      for (const vid of userVideos) {
        mediaLines.push(
          `- [视频 · ${vid.label}] ${vid.url}${
            hasVideoReader
              ? '（可调用 read_video_overview / inspect_video_frame 查看视频画面内容）'
              : ''
          }`,
        )
      }
      for (const aud of userAudios) {
        mediaLines.push(`- [音频 · ${aud.label}] ${aud.url}`)
      }
      if (mediaLines.length > 0) {
        promptParts.push(`【已输入媒体 / 文件】\n${mediaLines.join('\n')}`)
        if (textEntries.length === 0 && !inlinePrompt) {
          promptParts.push('请结合已连入的工具与技能，分析并处理以上输入的文件或媒体内容。')
        }
      }

      const finalPrompt = promptParts.filter(Boolean).join('\n\n')
      if (!finalPrompt) {
        throw new Error(`节点「${step.title}」缺少输入，请连接上游文本、图片、视频或文件到「多元输入」端口`)
      }

      const protocol = paramStr(step, 'modelProtocol')
      if (protocol === 'acp') {
        const acp = parseAcpConfig(paramStr(step, 'acpConfig'))
        if (!acp) {
          throw new Error(`节点「${step.title}」所选 ACP Agent 缺少配置，请在设置中检查 ACP 配置`)
        }
        const runner = new ReactAgentRunner({
          step,
          resolvedInputs,
          runId,
          model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
          maxSteps,
          userPrompt: finalPrompt,
          ...(userImages.length > 0 ? { userImages } : {}),
          ...(userVideos.length > 0 ? { userVideos } : {}),
          systemPromptExtra: rawSys ? renderVars(rawSys) : undefined,
          boundTools,
          runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
          onStreamText,
          onStepOutputs,
        })
        return await runner.executeAcpPipeline((prompt) =>
          runAcpPrompt({
            acp,
            prompt,
            onStreamText: (txt) => onStreamText?.(`ACP 响应中（已接收 ${txt.length} 字）…`),
          }),
        )
      }

      const cfg = getApiConfig(step)
      if (!cfg) {
        throw new Error(`节点「${step.title}」所选模型未配置 API Key，请先在设置中配置服务商或切换可用模型`)
      }

      const model = buildLanguageModel(
        cfg,
        modelId,
        paramStr(step, 'modelProvider', 'custom'),
        runId,
        `${step.id}-agent`,
      )

      const runner = new ReactAgentRunner({
        step,
        resolvedInputs,
        runId,
        model,
        maxSteps,
        userPrompt: finalPrompt,
        ...(userImages.length > 0 ? { userImages } : {}),
        ...(userVideos.length > 0 ? { userVideos } : {}),
        systemPromptExtra: rawSys ? renderVars(rawSys) : undefined,
        boundTools,
        runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
        onStreamText,
        onStepOutputs,
      })

      return await runner.execute()
    }

    case 'chat-agent': {
      // Pipeline run mode: if upstream prompt/media inputs are wired, run one ReAct turn in the active session;
      // otherwise pass through the active session's latest assistant reply to downstream nodes.
      const modelId = paramStr(step, 'model')
      const maxSteps = 200

      interface StoredSession {
        id: string
        title: string
        summary?: string
        messages: Array<{ id?: string; role: 'user' | 'assistant'; content: string; steps?: string[] }>
      }
      let sessions: StoredSession[] = []
      try {
        const parsed = JSON.parse(String(step.params?.sessionsJson ?? '[]')) as unknown
        if (Array.isArray(parsed)) sessions = parsed as StoredSession[]
      } catch {
        sessions = []
      }
      const activeId = paramStr(step, 'activeSessionId')
      const activeSession = sessions.find((s) => s.id === activeId) ?? sessions[0]

      const boundTools = parseBoundAgentTools(step)
      const mm = collectStepMultimodalInputs(step, resolvedInputs, boundTools)

      if (!mm.prompt) {
        const lastAssistant = [...(activeSession?.messages ?? [])]
          .reverse()
          .find((m) => m.role === 'assistant' && m.content.trim())
        const out = lastAssistant?.content.trim() ?? ''
        return {
          handled: true,
          outputs: { TEXT: out, OUT: out },
          previewText: out ? `[智能体] 已透传当前会话最新回复（${out.length} 字）` : '暂无对话记录',
          logMessage: out ? `智能体透传最新回复（${out.length} 字）` : '智能体当前会话无回复',
        }
      }

      if (!modelId) {
        throw new Error(`节点「${step.title}」未选择执行模型`)
      }
      const protocol = paramStr(step, 'modelProtocol')
      if (protocol === 'acp') {
        const acp = parseAcpConfig(paramStr(step, 'acpConfig'))
        if (!acp) {
          throw new Error(`节点「${step.title}」所选 ACP Agent 缺少配置，请在设置中检查 ACP 配置`)
        }
        const runner = new ReactAgentRunner({
          step,
          resolvedInputs,
          runId,
          model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
          maxSteps,
          userPrompt: mm.prompt,
          ...(mm.userImages.length > 0 ? { userImages: mm.userImages } : {}),
          ...(mm.userVideos.length > 0 ? { userVideos: mm.userVideos } : {}),
          boundTools,
          runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
          onStreamText,
          onStepOutputs,
        })
        return await runner.executeAcpPipeline((prompt) =>
          runAcpPrompt({
            acp,
            prompt,
            onStreamText: (txt) => onStreamText?.(`ACP 响应中（已接收 ${txt.length} 字）…`),
          }),
        )
      }

      const cfg = getApiConfig(step)
      if (!cfg) {
        throw new Error(`节点「${step.title}」所选模型未配置 API Key，请先在设置中配置服务商或切换可用模型`)
      }

      const model = buildLanguageModel(
        cfg,
        modelId,
        paramStr(step, 'modelProvider', 'custom'),
        runId,
        `${step.id}-chat-agent`,
      )

      const history: ChatTurnMessage[] = (activeSession?.messages ?? []).map((m) => ({
        role: m.role,
        content: m.content,
      }))

      const runner = new ChatAgentRunner(
        {
          step,
          resolvedInputs,
          runId,
          model,
          maxSteps,
          userPrompt: mm.prompt,
          ...(mm.userImages.length > 0 ? { userImages: mm.userImages } : {}),
          ...(mm.userVideos.length > 0 ? { userVideos: mm.userVideos } : {}),
          boundTools,
          runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
          onStreamText,
          onStepOutputs,
        },
        {
          history,
          summary: activeSession?.summary,
        },
      )

      return await runner.execute()
    }

    case 'save-file': {
      const nodeDir = String(step.params?.directory ?? '').trim()
      const dir = resolveSaveFileDir(nodeDir)
      const naming = String(step.params?.naming ?? '{date}-{index}')
      await mkdir(dir, { recursive: true })

      // 收集所有连入的多媒体 / 文件（支持多连接 files#... 端口，同时兼容旧版 image/video/audio/html/text 端口）
      const incomingItems: Array<{ slot: string; value: string }> = []
      const seenValues = new Set<string>()
      const addCandidate = (slot: string, raw?: string) => {
        const val = (raw ?? '').trim()
        if (!val) return
        // 支持多行纯媒体地址列表（例如 ReAct「结果」端口输出多张图片 URL）
        const lines = val
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
        if (
          lines.length > 1 &&
          lines.every(
            (l) =>
              !/\s/.test(l) &&
              (/^(?:https?:\/\/|\/api\/media\/|data:(?:image|video|audio|text\/html))/i.test(l) ||
                /^[a-zA-Z]:[\\/]/.test(l)),
          )
        ) {
          lines.forEach((line, idx) => {
            if (!seenValues.has(line)) {
              seenValues.add(line)
              incomingItems.push({ slot: `${slot}#${idx + 1}`, value: line })
            }
          })
          return
        }
        if (seenValues.has(val)) return
        seenValues.add(val)
        incomingItems.push({ slot, value: val })
      }

      for (const [k, v] of Object.entries(resolvedInputs)) {
        if (k.startsWith('files#') || k === 'files') {
          addCandidate(k, v)
        }
      }
      for (const legacyKey of ['video', 'html', 'audio', 'image', 'text', 'in']) {
        if (resolvedInputs[legacyKey]) {
          addCandidate(legacyKey, resolvedInputs[legacyKey])
        }
      }

      if (incomingItems.length === 0) {
        throw new Error('「保存文件」未收到任何可保存的输入内容')
      }

      const savedPaths: string[] = []
      const usedPaths = new Set<string>()
      const allocPath = (ext: string, idx: number): string => {
        let candidate = join(dir, formatFileName(naming, ext, incomingItems.length > 1 ? idx : undefined))
        let dup = 2
        while (usedPaths.has(candidate)) {
          candidate = join(dir, formatFileName(`${naming}-${dup}`, ext, incomingItems.length > 1 ? idx : undefined))
          dup += 1
        }
        usedPaths.add(candidate)
        return candidate
      }

      for (let i = 0; i < incomingItems.length; i += 1) {
        const val = incomingItems[i].value
        const seq = i + 1

        // 1. 本地缓存媒体 URL（/api/media/...）直接从磁盘读取保存，保留真实扩展名（mp4 / html / png / mp3 等）
        const localCached = resolveCachedMediaLocalPath(val)
        if (localCached && existsSync(localCached)) {
          const extMatch = localCached.match(/\.([a-zA-Z0-9]{1,8})$/)
          const ext = extMatch ? extMatch[1].toLowerCase() : 'bin'
          const filePath = allocPath(ext, seq)
          await writeFile(filePath, await readFile(localCached))
          savedPaths.push(filePath)
          continue
        }

        // 2. Data URL（支持视频 / 音频 / 图片 / HTML / 任意二进制）
        if (val.startsWith('data:')) {
          const b64Match = val.match(/^data:([^;]+);base64,(.+)$/s)
          if (b64Match) {
            const ext = inferExtFromMime(b64Match[1], 'bin')
            const filePath = allocPath(ext, seq)
            await writeFile(filePath, Buffer.from(b64Match[2], 'base64'))
            savedPaths.push(filePath)
            continue
          }
          const rawMatch = val.match(/^data:([^,;]+),(.*)$/s)
          if (rawMatch) {
            const ext = inferExtFromMime(rawMatch[1], 'txt')
            const filePath = allocPath(ext, seq)
            await writeFile(filePath, decodeURIComponent(rawMatch[2]), 'utf-8')
            savedPaths.push(filePath)
            continue
          }
        }

        // 3. 远程 HTTP(S) URL
        if (/^https?:\/\/\S+$/i.test(val)) {
          const resp = await fetch(val)
          if (resp.ok) {
            const ct = resp.headers.get('content-type') || ''
            const cleanUrl = val.split(/[?#]/)[0]
            const urlExtMatch = cleanUrl.match(/\.([a-zA-Z0-9]{1,6})$/)
            const ext = inferExtFromMime(ct, urlExtMatch ? urlExtMatch[1].toLowerCase() : 'bin')
            const arr = await resp.arrayBuffer()
            const filePath = allocPath(ext, seq)
            await writeFile(filePath, Buffer.from(arr))
            savedPaths.push(filePath)
            continue
          }
        }

        // 4. 本机已有文件路径直接复制
        if (!val.includes('\n') && val.length < 320 && existsSync(val)) {
          try {
            const buf = await readFile(val)
            const extMatch = val.match(/\.([a-zA-Z0-9]{1,8})$/)
            const ext = extMatch ? extMatch[1].toLowerCase() : 'bin'
            const filePath = allocPath(ext, seq)
            await writeFile(filePath, buf)
            savedPaths.push(filePath)
            continue
          } catch {
            /* fall through to text save */
          }
        }

        // 5. 原始 HTML / JSON / 文本内容
        let ext = 'txt'
        if (/^\s*(?:<!doctype\s+html|<html[\s>])/i.test(val)) {
          ext = 'html'
        } else if ((val.startsWith('{') && val.endsWith('}')) || (val.startsWith('[') && val.endsWith(']'))) {
          try {
            JSON.parse(val)
            ext = 'json'
          } catch {
            ext = 'txt'
          }
        }
        const filePath = allocPath(ext, seq)
        await writeFile(filePath, val, 'utf-8')
        savedPaths.push(filePath)
      }

      return {
        handled: true,
        outputs: {
          FILE: savedPaths[0],
          FILES: JSON.stringify(savedPaths),
        },
        previewText: savedPaths.join('\n'),
        logMessage:
          savedPaths.length === 1
            ? `已保存文件到 ${savedPaths[0]}`
            : `已保存 ${savedPaths.length} 个文件到 ${dir}`,
      }
    }

    case 'storyboard': {
      const sys = resolvedInputs.prompt?.trim() ?? ''
      const itemsRaw = paramStr(step, 'items', '[]')
      let rows: ShotRow[] = []
      try {
        const parsed = JSON.parse(itemsRaw) as Array<Record<string, unknown>>
        if (Array.isArray(parsed)) {
          rows = parsed.map((item, idx) => ({
            id: String(item.id || `s${idx + 1}`),
            name: String(item.name ?? ''),
            desc: String(item.desc || item.prompt || ''),
            attrs: normalizeShotAttrs(item.attrs),
            model: String(item.model ?? ''),
            image: String(item.image ?? ''),
            audio: String(item.audio ?? ''),
            lockText: item.lockText === true,
            lockImage: item.lockImage === true,
            lockAudio: item.lockAudio === true,
          }))
        }
      } catch {
        rows = []
      }

      const boundTools = parseBoundAgentTools(step)
      const boundImageTool = boundTools.find((t) => (t.toolKind === 'image-gen' || t.nodeKind === 'text-to-image') && t.step)
      const boundAudioTool = boundTools.find((t) => (t.toolKind === 'audio-tts' || t.nodeKind === 'text-to-audio') && t.step)
      let reactSyncOutputs: Record<string, string> = {}

      // Phase 1: 基于 ReactAgentRunner（StoryboardReactAgent）生成并完善分镜文案（尊重每行各自的 lockText）
      const allTextLocked = rows.length > 0 && rows.every((r) => r.lockText === true)
      const script = resolvedInputs.script?.trim()
      const textModelId = paramStr(step, 'textModel')
      let textPhaseNote = ''
      if (allTextLocked) {
        textPhaseNote = '文案已全部锁定，跳过文案生成'
      } else if (!script) {
        textPhaseNote = '未接入文案，保留当前分镜文案'
      } else if (!textModelId) {
        textPhaseNote = '未选择分镜文本模型，保留当前分镜文案'
      } else {
        const textProtocol = paramStr(step, 'textModelProtocol', paramStr(step, 'modelProtocol', 'openai-completions'))
        const textStep: PlanStep = {
          ...step,
          params: {
            ...step.params,
            model: textModelId,
            modelProvider: paramStr(step, 'textModelProvider', paramStr(step, 'modelProvider')),
            modelProtocol: textProtocol,
            apiBaseUrl: paramStr(step, 'textApiBaseUrl', paramStr(step, 'apiBaseUrl')),
            apiKeyEnv: paramStr(step, 'textApiKeyEnv', paramStr(step, 'apiKeyEnv')),
            ...(paramStr(step, 'textCliConfig') ? { cliConfig: paramStr(step, 'textCliConfig') } : {}),
            ...(paramStr(step, 'textAcpConfig') ? { acpConfig: paramStr(step, 'textAcpConfig') } : {}),
          },
        }
        if (textProtocol === 'local-cli' || textProtocol === 'acp') {
          const reactRes = await runStoryboardReactAgent(
            rows,
            script,
            sys,
            textStep,
            textModelId,
            runId,
            onStepOutputs,
          )
          rows = reactRes.rows
          textPhaseNote = reactRes.note
        } else {
          const cfg = getApiConfig(textStep)
          if (!cfg) {
            throw new Error('分镜文本模型未配置 API Key，请检查「设置 → 模型」')
          }
          const model = buildLanguageModel(
            cfg,
            textModelId,
            paramStr(textStep, 'modelProvider', 'custom'),
            runId,
            `${step.id}-sb-react`,
          )
          const rawMaxSteps = Number(step.params?.maxSteps)
          const maxSteps =
            Number.isFinite(rawMaxSteps) && rawMaxSteps >= 2 ? Math.min(500, Math.round(rawMaxSteps)) : 200
          const sbAgent = new StoryboardReactAgent(
            {
              step,
              resolvedInputs,
              runId,
              model,
              maxSteps,
              userPrompt: '请开始按文案与要求拆解并完善所有分镜，完成后调用 finish。',
              boundTools,
              runSubStep: (subStep, subInputs, subRunId) =>
                runAutoExecutor(subStep, subInputs, subRunId),
              onStreamText,
              onStepOutputs,
            },
            {
              rows,
              script,
              sys,
            },
          )
          const sbRes = await sbAgent.execute()
          rows = sbAgent.getRows()
          textPhaseNote = sbAgent.getFinishSummary() || sbRes.logMessage || `ReAct 拆解了 ${rows.length} 个分镜`
          if (sbRes.outputs?.__SYNC_WIDGETS__) {
            reactSyncOutputs = { __SYNC_WIDGETS__: sbRes.outputs.__SYNC_WIDGETS__ }
          }
        }
      }

      // Phase 2: 开启「自动生图」时，优先使用顶部「工具」口注入的生图工具（兼容旧内循环生图）并发出图
      const autoGenerateImage = step.params?.autoGenerateImage === true
      let generatedCount = 0
      const imageErrors: string[] = []
      let noLoopWired = false
      if (autoGenerateImage) {
        const concurrency = Math.max(1, Math.min(20, Number(step.params?.imageConcurrency) || 5))
        let unifiedLoop: ImageLoopConfig | null = null
        let shotLoops: Record<string, ImageLoopConfig> = {}

        const unifiedRaw = paramStr(step, 'unifiedImageLoop')
        if (unifiedRaw) {
          try {
            unifiedLoop = JSON.parse(unifiedRaw) as ImageLoopConfig
          } catch {
            /* ignore */
          }
        }
        const shotsRaw = paramStr(step, 'shotImageLoops')
        if (shotsRaw) {
          try {
            shotLoops = JSON.parse(shotsRaw) as Record<string, ImageLoopConfig>
          } catch {
            /* ignore */
          }
        }

        const imageTasks = rows
          .map((row) => {
            if (row.lockImage) return null
            const shotExternal = resolvedInputs[`shot-${row.id}`]?.trim()
            const fullShotPrompt = shotExternal || row.desc.trim()
            if (!fullShotPrompt) return null
            const loop = shotLoops[row.id] ?? unifiedLoop
            const toolStep = boundImageTool?.step ?? null
            if (!toolStep && !loop) return null
            return { row, fullShotPrompt, loop, toolStep }
          })
          .filter((task): task is NonNullable<typeof task> => task !== null)

        if (imageTasks.length === 0 && !boundImageTool?.step && !unifiedLoop && Object.keys(shotLoops).length === 0) {
          noLoopWired = true
        }

        let cursor = 0
        const workerCount = Math.min(concurrency, imageTasks.length)
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (cursor < imageTasks.length) {
              const current = imageTasks[cursor++]
              if (!current) break
              const { row, fullShotPrompt, loop, toolStep } = current
              try {
                const forwardedPrompt = boundImageTool
                  ? (resolvedInputs[`__agentTool__${boundImageTool.nodeId}__prompt`]?.trim() ?? '')
                  : ''
                const effectiveToolStep =
                  toolStep && forwardedPrompt
                    ? { ...toolStep, params: { ...toolStep.params, basePrompt: forwardedPrompt } }
                    : toolStep
                const imgRes = effectiveToolStep
                  ? await runAutoExecutor(effectiveToolStep, { prompt: fullShotPrompt }, `${runId}-img-${row.id}`)
                  : await executeImageLoop(loop!, fullShotPrompt, runId)
                if (imgRes.handled && imgRes.outputs?.IMAGE) {
                  row.image = imgRes.outputs.IMAGE
                  generatedCount += 1
                  onStepOutputs?.({ ITEMS_JSON: JSON.stringify(rows) })
                } else if (!imgRes.handled) {
                  imageErrors.push(`${row.name || row.id}：${imgRes.reason || '未配置生图 API Key'}`)
                }
              } catch (err) {
                imageErrors.push(
                  `${row.name || row.id}：${err instanceof Error ? err.message : String(err)}`,
                )
              }
            }
          }),
        )

        if (generatedCount === 0 && imageErrors.length > 0) {
          throw new Error(`分镜生图失败：${imageErrors[0]}`)
        }
      }

      // Phase 3: 开启「自动语音」时，优先使用顶部「工具」口注入的语音工具（兼容旧内循环语音）并发合成语音
      const autoGenerateAudio = step.params?.autoGenerateAudio === true
      let generatedAudioCount = 0
      const audioErrors: string[] = []
      let noAudioLoopWired = false
      if (autoGenerateAudio) {
        const concurrency = Math.max(1, Math.min(20, Number(step.params?.audioConcurrency) || 5))
        let unifiedAudioLoop: ImageLoopConfig | null = null
        let shotAudioLoops: Record<string, ImageLoopConfig> = {}

        const unifiedAudioRaw = paramStr(step, 'unifiedAudioLoop')
        if (unifiedAudioRaw) {
          try {
            unifiedAudioLoop = JSON.parse(unifiedAudioRaw) as ImageLoopConfig
          } catch {
            /* ignore */
          }
        }
        const shotsAudioRaw = paramStr(step, 'shotAudioLoops')
        if (shotsAudioRaw) {
          try {
            shotAudioLoops = JSON.parse(shotsAudioRaw) as Record<string, ImageLoopConfig>
          } catch {
            /* ignore */
          }
        }

        const audioTasks = rows
          .map((row) => {
            if (row.lockAudio) return null
            const subtitle = findSubtitleText(row.attrs)
            if (!subtitle) return null
            const loop = shotAudioLoops[row.id] ?? unifiedAudioLoop
            const toolStep = boundAudioTool?.step ?? null
            if (!toolStep && !loop) return null
            return { row, subtitle, loop, toolStep }
          })
          .filter((task): task is NonNullable<typeof task> => task !== null)

        if (audioTasks.length === 0 && !boundAudioTool?.step && !unifiedAudioLoop && Object.keys(shotAudioLoops).length === 0) {
          noAudioLoopWired = true
        }

        let cursor = 0
        const workerCount = Math.min(concurrency, audioTasks.length)
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (cursor < audioTasks.length) {
              const current = audioTasks[cursor++]
              if (!current) break
              const { row, subtitle, loop, toolStep } = current
              try {
                const audioRes = toolStep
                  ? await runAutoExecutor(toolStep, { text: subtitle }, `${runId}-aud-${row.id}`)
                  : await executeAudioLoop(loop!, subtitle, runId)
                if (audioRes.handled && audioRes.outputs?.AUDIO) {
                  row.audio = audioRes.outputs.AUDIO
                  generatedAudioCount += 1
                  onStepOutputs?.({ ITEMS_JSON: JSON.stringify(rows) })
                } else if (!audioRes.handled) {
                  audioErrors.push(`${row.name || row.id}：${audioRes.reason || '语音生成未完成'}`)
                }
              } catch (err) {
                audioErrors.push(
                  `${row.name || row.id}：${err instanceof Error ? err.message : String(err)}`,
                )
              }
            }
          }),
        )

        if (generatedAudioCount === 0 && audioErrors.length > 0) {
          throw new Error(`分镜语音生成失败：${audioErrors[0]}`)
        }
      }

      // Phase 4: 将已有图片的分镜串联，叠加对应录音与字幕，合成为 MP4 视频输出
      let videoUrl = ''
      let videoNote = ''
      const shotsWithImages = rows.filter((r) => Boolean(r.image?.trim()))
      if (shotsWithImages.length > 0) {
        let subtitleStyle: Record<string, unknown> | null = null
        const rawSubStyle = paramStr(step, 'subtitleStyle')
        if (rawSubStyle) {
          try {
            subtitleStyle = JSON.parse(rawSubStyle) as Record<string, unknown>
          } catch {
            /* use default yellow+black centered-below style */
          }
        }
        const composed = await composeStoryboardVideo({
          shots: shotsWithImages.map((r) => ({
            id: r.id,
            name: r.name,
            image: r.image,
            audio: r.audio,
            subtitle: findSubtitleText(r.attrs),
            durationSec: parseShotDurationSec(r.attrs),
          })),
          nodeTitle: step.title,
          subtitleStyle,
        })
        videoUrl = composed.url
        videoNote = `已合成 ${composed.shotCount} 镜视频（${composed.durationSec.toFixed(1)}s）`
      }

      const combined = rows
        .map((r, i) => {
          const p = resolvedInputs[`shot-${r.id}`]?.trim() || r.desc.trim()
          return p ? `${i + 1}. ${r.name}：${p}` : ''
        })
        .filter(Boolean)
      const firstImage = rows.find((r) => r.image)?.image
      const textOut =
        combined.length === 0
          ? script ?? sys
          : sys
            ? `${sys}\n\n${combined.join('\n')}`
            : combined.join('\n')

      const notes = [
        textPhaseNote,
        !autoGenerateImage ? '未开启自动生图' : '',
        noLoopWired ? '未在顶部工具口接入生图工具，跳过生图' : '',
        generatedCount > 0 ? `已输出 ${generatedCount} 张图片` : '',
        imageErrors.length > 0 ? `${imageErrors.length} 张生图失败` : '',
        noAudioLoopWired ? '未在顶部工具口接入语音工具，跳过语音' : '',
        generatedAudioCount > 0 ? `已合成 ${generatedAudioCount} 条语音` : '',
        audioErrors.length > 0 ? `${audioErrors.length} 条语音失败` : '',
        videoNote,
      ].filter(Boolean)

      return {
        handled: true,
        outputs: {
          TEXT: textOut,
          ITEMS_JSON: JSON.stringify(rows),
          ...(firstImage ? { IMAGE: firstImage } : {}),
          ...(videoUrl ? { VIDEO: videoUrl } : {}),
          ...reactSyncOutputs,
        },
        previewUrl: firstImage,
        previewText: textOut,
        logMessage:
          notes.length > 0
            ? `已完成 ${rows.length} 条分镜（${notes.join('，')}）`
            : `已完成 ${rows.length} 条分镜`,
      }
    }

    case 'video-editor': {
      const project = parseEditorProject(paramStr(step, 'project'))
      if (project.clips.length === 0) {
        // Fallback: if timeline is empty but an upstream video/image was connected, render it directly
        const fallbackMedia = Object.entries(resolvedInputs)
          .filter(([k, v]) => (k === 'media' || k.startsWith('media#')) && v.trim())
          .map(([, v]) => v.trim())
        const fallbackAudios = Object.entries(resolvedInputs)
          .filter(([k, v]) => (k === 'audio' || k.startsWith('audio#')) && v.trim())
          .map(([, v]) => v.trim())

        let cursor = 0
        fallbackMedia.forEach((src, i) => {
          const lower = src.toLowerCase().split(/[?#]/)[0]
          const isVideo =
            lower.startsWith('data:video/') ||
            /\/api\/media\/vid-/i.test(lower) ||
            /\.(mp4|webm|mov|m4v)$/.test(lower)
          project.clips.push({
            id: `auto-v-${i + 1}`,
            kind: isVideo ? 'video' : 'image',
            track: 0,
            name: `素材 ${i + 1}`,
            src,
            start: cursor,
            duration: 3.5,
            trimStart: 0,
            opacity: 1,
            volume: 1,
            motion: isVideo ? 'none' : 'auto-alternate',
          })
          cursor += 3.5
        })
        let aCursor = 0
        fallbackAudios.forEach((src, i) => {
          project.clips.push({
            id: `auto-a-${i + 1}`,
            kind: 'audio',
            track: 0,
            name: `音频 ${i + 1}`,
            src,
            start: aCursor,
            duration: 3.5,
            trimStart: 0,
            volume: 1,
          })
          aCursor += 3.5
        })
      }

      if (project.clips.length === 0) {
        throw new Error(`节点「${step.title}」时间轴为空，请先打开剪辑器导入素材`)
      }

      const rendered = await renderVideoEditorProject({
        project,
        nodeTitle: step.title,
      })

      return {
        handled: true,
        outputs: { VIDEO: rendered.url },
        logMessage: `FFmpeg 多轨导出完成（${rendered.clipCount} 个片段，${rendered.durationSec.toFixed(1)}s）`,
      }
    }

    case 'text-to-text':
      return callAiText(resolvedInputs.prompt ?? '', undefined, step, runId, onStreamText)

    case 'text-to-audio': {
      const text = (resolvedInputs.text ?? Object.values(resolvedInputs)[0] ?? '').trim()
      if (!text) {
        throw new Error(`节点「${step.title}」缺少要合成的文本输入`)
      }
      const protocol = paramStr(step, 'ttsProtocol', 'edge')
      const voice = paramStr(step, 'ttsVoice', paramStr(step, 'voice', 'zh-CN-XiaoxiaoNeural'))
      const rate = paramStr(step, 'ttsRate', paramStr(step, 'rate', '+0%'))
      const pitch = paramStr(step, 'ttsPitch', paramStr(step, 'pitch', '+0Hz'))
      const providerName = paramStr(step, 'ttsProviderName', protocol === 'edge' ? 'Edge TTS' : 'TTS')

      let buf: Buffer
      if (protocol === 'openai-tts') {
        const baseURL = paramStr(step, 'ttsBaseURL')
        const apiKeyEnv = paramStr(step, 'ttsApiKeyEnv')
        const apiKey = apiKeyEnv ? resolveCredential(apiKeyEnv) ?? '' : ''
        const model = paramStr(step, 'ttsModel', 'tts-1')
        buf = await synthesizeOpenAiTts({ text, baseURL, apiKey, model, voice })
      } else {
        buf = await synthesizeEdgeTts({ text, voice, rate, pitch })
      }

      const audioUrl = await cacheGeneratedMedia({
        kind: 'audio',
        source: `data:audio/mpeg;base64,${buf.toString('base64')}`,
        prompt: text,
        model: `${providerName}:${voice}`,
        nodeTitle: step.title,
      })

      return {
        handled: true,
        outputs: { AUDIO: audioUrl },
        logMessage: `${providerName}（${voice}）语音合成完成（${Math.round(buf.byteLength / 1024)} KB）`,
      }
    }

    case 'image-to-text':
      return callAiText(
        paramStr(step, 'question', '描述这张图片的内容'),
        resolvedInputs.image || undefined,
        step,
        runId,
        onStreamText,
      )

    case 'text-to-image': {
      const refImages: string[] = []
      for (const [k, v] of Object.entries(resolvedInputs ?? {})) {
        if ((k === 'images' || k.startsWith('images#')) && typeof v === 'string' && v.trim()) {
          for (const part of v.split(/\r?\n/)) {
            if (part.trim()) refImages.push(part.trim())
          }
        }
      }
      const staticRefs = paramStr(step, 'refImages')
      if (staticRefs) {
        try {
          const parsed = JSON.parse(staticRefs) as string[]
          if (Array.isArray(parsed)) {
            for (const u of parsed) {
              if (typeof u === 'string' && u.trim()) refImages.push(u.trim())
            }
          }
        } catch {
          /* ignore */
        }
      }
      const basePrompt = paramStr(step, 'basePrompt').trim()
      const dynPrompt = (resolvedInputs.prompt ?? '').trim()
      let finalPrompt = dynPrompt
      if (basePrompt) {
        if (!dynPrompt) {
          finalPrompt = basePrompt
        } else if (/\{\{\s*(?:输入|input|prompt|desc|提示词)\s*\}\}/i.test(basePrompt)) {
          finalPrompt = basePrompt.replace(/\{\{\s*(?:输入|input|prompt|desc|提示词)\s*\}\}/gi, dynPrompt)
        } else if (dynPrompt.includes(basePrompt)) {
          finalPrompt = dynPrompt
        } else {
          finalPrompt = `${basePrompt}\n${dynPrompt}`
        }
      }
      return callAiImage(finalPrompt, step, runId, refImages)
    }

    case 'video-download': {
      const rawUrlInput = (resolvedInputs.url ?? '').trim() || paramStr(step, 'url')
      const sourceUrl = extractFirstVideoUrl(rawUrlInput)
      if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) {
        throw new Error(
          rawUrlInput
            ? `未在输入文本中识别到合法的视频链接：${rawUrlInput.slice(0, 80)}`
            : '请输入或连入待下载的视频链接',
        )
      }
      const qualityRaw = paramStr(step, 'quality', 'best')
      const quality: 'best' | '1080p' | '720p' =
        qualityRaw === '1080p' || qualityRaw === '720p' ? qualityRaw : 'best'
      const rawMaxSteps = Number(step.params?.maxSteps)
      const maxSteps =
        Number.isFinite(rawMaxSteps) && rawMaxSteps >= 2 ? Math.min(500, Math.round(rawMaxSteps)) : 200
      const cfg = getApiConfig(step)
      if (!cfg) throw new Error('请先为「视频下载」选择已配置 API Key 的文本模型')
      const modelId = paramStr(step, 'model')
      const providerId = paramStr(step, 'modelProvider', 'custom')
      const model = buildLanguageModel(cfg, modelId, providerId, runId, step.id)
      const boundTools = parseBoundAgentTools(step)

      const dlAgent = new VideoDownloadReactAgent(
        {
          step,
          resolvedInputs,
          runId,
          model,
          maxSteps,
          userPrompt:
            rawUrlInput !== sourceUrl
              ? `请下载以下视频并缓存到本地媒体库：\n链接：${sourceUrl}\n原始消息：${rawUrlInput}`
              : `请下载以下视频并缓存到本地媒体库：${sourceUrl}`,
          boundTools,
          runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
          onStreamText,
          onStepOutputs,
        },
        { sourceUrl, quality },
      )
      return await dlAgent.execute()
    }

    case 'canvas-storyboard': {
      const rawItems = paramStr(step, 'items')
      let scenes: MotionCanvasSceneInput[] = []
      if (rawItems) {
        try {
          const parsed = JSON.parse(rawItems) as unknown
          if (Array.isArray(parsed)) {
            scenes = parsed
              .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
              .map((x, i) => ({
                id: String(x.id ?? `mc-${i + 1}`),
                name: String(x.name ?? `第 ${i + 1} 帧`),
                subtitle: String(x.subtitle ?? '').trim() || undefined,
                audio: typeof x.audio === 'string' && x.audio.trim() ? x.audio.trim() : undefined,
                lineAudios: Array.isArray(x.lineAudios)
                  ? (x.lineAudios as MotionCanvasSceneInput['lineAudios'])
                  : undefined,
                sfx: typeof x.sfx === 'string' && x.sfx.trim() ? x.sfx.trim() : undefined,
                sfxVolume:
                  typeof x.sfxVolume === 'number' && Number.isFinite(x.sfxVolume)
                    ? Math.max(0, Math.min(1, x.sfxVolume))
                    : undefined,
                cues: Array.isArray(x.cues) ? (x.cues as MotionCanvasSceneInput['cues']) : undefined,
                triggers: Array.isArray(x.triggers) ? (x.triggers as MotionCanvasSceneInput['triggers']) : undefined,
                code: String(x.code ?? ''),
                animated: x.animated === false ? false : true,
                durationSec:
                  typeof x.durationSec === 'number' && Number.isFinite(x.durationSec) && x.durationSec > 0
                    ? x.durationSec
                    : undefined,
              }))
              .filter((x) => x.code.trim().length > 0)
          }
        } catch {
          scenes = []
        }
      }
      if (scenes.length === 0) {
        throw new Error('「分镜-canvas」暂无可合成的分镜场景')
      }
      const resStr = paramStr(step, 'resolution', '1920x1080')
      const [wRaw, hRaw] = resStr.split('x').map(Number)
      const width = Number.isFinite(wRaw) && wRaw >= 320 ? wRaw : 1920
      const height = Number.isFinite(hRaw) && hRaw >= 240 ? hRaw : 1080
      const fps = Number(step.params?.fps ?? 30) || 30
      const subtitleGapMs = Number(step.params?.subtitleGapMs ?? 200)
      const background = paramStr(step, 'background') || undefined
      const bgmUrl = paramStr(step, 'bgmUrl') || undefined
      const bgmVolRaw = step.params?.bgmVolume
      const bgmVolume =
        bgmVolRaw !== '' && bgmVolRaw !== null && bgmVolRaw !== undefined && Number.isFinite(Number(bgmVolRaw))
          ? Math.max(0, Math.min(1, Number(bgmVolRaw)))
          : 0.22
      const sfxVolRaw = step.params?.sfxVolume
      const sfxVolume =
        sfxVolRaw !== '' && sfxVolRaw !== null && sfxVolRaw !== undefined && Number.isFinite(Number(sfxVolRaw))
          ? Math.max(0, Math.min(1, Number(sfxVolRaw)))
          : 0.6

      // 若前端已提前打包了最新 HTML 视频（例如「先打包 HTML 再渲染视频」流程），直接复用，避免重复打包
      const prebuiltHtml = paramStr(step, 'prebuiltHtmlUrl')
      let bundledUrl = prebuiltHtml
      let bundledCount = scenes.length
      if (!bundledUrl) {
        onStreamText?.(`正在打包 ${scenes.length} 个 Motion Canvas 分镜为独立 HTML 视频…`)
        const bundled = await bundleMotionCanvasHtml({
          title: step.title || 'Motion Canvas 分镜视频',
          width,
          height,
          fps,
          subtitleGapMs: Number.isFinite(subtitleGapMs) && subtitleGapMs >= 0 ? subtitleGapMs : 200,
          background,
          bgmUrl,
          bgmVolume,
          sfxVolume,
          scenes,
        })
        bundledUrl = bundled.url
        bundledCount = bundled.sceneCount
      }
      const existingVideo = paramStr(step, 'videoUrl')
      onStepOutputs?.({
        HTML: bundledUrl,
        ...(existingVideo ? { VIDEO: existingVideo } : {}),
        __SYNC_WIDGETS__: JSON.stringify([
          { nodeId: step.id, key: 'htmlUrl', value: bundledUrl },
          ...(existingVideo ? [{ nodeId: step.id, key: 'videoUrl', value: existingVideo }] : []),
        ]),
      })
      return {
        handled: true,
        outputs: {
          HTML: bundledUrl,
          ...(existingVideo ? { VIDEO: existingVideo } : {}),
        },
        previewUrl: bundledUrl,
        logMessage: `分镜-canvas 已生成独立 HTML 视频（${bundledCount} 个分镜）`,
      }
    }

    case 'subtitle-asr': {
      const mediaSource = (
        resolvedInputs.media ??
        resolvedInputs.video ??
        resolvedInputs.audio ??
        ''
      ).trim()
      if (!mediaSource) {
        throw new Error('缺少音视频输入：请将视频或音频节点连入「字幕识别」的输入口')
      }
      const model = paramStr(step, 'model', 'small') || 'small'
      const language = paramStr(step, 'language', 'auto') || 'auto'
      const initialPrompt = (resolvedInputs.prompt ?? '').trim() || paramStr(step, 'initialPrompt')
      const vadRaw = step.params?.vadFilter
      const vadFilter = vadRaw === false || vadRaw === 'false' ? false : true

      onStreamText?.(`正在启动本机 Whisper（${model} · CUDA）…`)
      const res = await runLocalWhisperGpu({
        mediaSource,
        model,
        language,
        initialPrompt,
        vadFilter,
        onProgress: (msg) => onStreamText?.(msg),
      })

      const segmentsJson = JSON.stringify(res.segments)
      const metaJson = JSON.stringify({
        model: res.model,
        device: res.device,
        computeType: res.computeType,
        language: res.language,
        duration: res.duration,
        count: res.segments.length,
      })
      onStepOutputs?.({
        SRT: res.srt,
        TEXT: res.text,
        SEGMENTS: segmentsJson,
        __SYNC_WIDGETS__: JSON.stringify([
          { nodeId: step.id, key: 'srtText', value: res.srt },
          { nodeId: step.id, key: 'segmentsJson', value: segmentsJson },
          { nodeId: step.id, key: 'metaJson', value: metaJson },
        ]),
      })

      return {
        handled: true,
        outputs: {
          SRT: res.srt,
          TEXT: res.text,
          SEGMENTS: segmentsJson,
        },
        previewText: res.srt || res.text,
        logMessage: `字幕识别完成（${res.model} · ${res.device}/${res.computeType} · ${res.language || 'auto'} · 共 ${res.segments.length} 条）`,
      }
    }

    case 'video-read': {
      const videoSource = (resolvedInputs.video ?? '').trim()
      if (!videoSource) {
        throw new Error('缺少视频输入：请将上游视频输出（如「视频下载」）连入「读视频」的 video 端口')
      }
      const cfg = getApiConfig(step)
      if (!cfg) throw new Error('请先为「读视频」选择已配置 API Key 的视觉模型')
      const modelId = paramStr(step, 'model')
      if (!modelId) throw new Error('请先为「读视频」选择一个视觉模型')
      const providerId = paramStr(step, 'modelProvider', 'custom')
      const model = buildLanguageModel(cfg, modelId, providerId, runId, step.id)

      const action = paramStr(step, '__action', 'overview')
      if (action === 'inspect-frame') {
        const tsSec = Math.max(0, Number(step.params?.__timestampSec ?? 0) || 0)
        const question =
          (resolvedInputs.prompt ?? '').trim() ||
          paramStr(step, 'prompt') ||
          `请仔细观察 ${formatTimecode(tsSec)} 这一帧的高清画面，详细描述其中的文字、人物动作、界面细节或关键元素。`
        onStreamText?.(`正在截取 ${formatTimecode(tsSec)} 高清单帧…`)
        const frame = await extractSingleVideoFrame({
          videoSource,
          timestampSec: tsSec,
          width: 1260,
          nodeTitle: step.title,
        })
        onStreamText?.(`已截取 ${frame.timeLabel} 单帧，正在调用视觉模型精看…`)
        const { text } = await piCompleteText({
          bundle: model,
          temperature: 0.2,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `这是视频在 ${frame.timeLabel}（${frame.timeSec.toFixed(1)}s）处的高清满幅单帧截图。\n\n${question}`,
                },
                { type: 'image', image: frame.dataUrl },
              ],
            },
          ],
        })
        const finalText = text.trim()
        return {
          handled: true,
          outputs: {
            TEXT: finalText,
            FRAME_URL: frame.url,
            TIME_LABEL: frame.timeLabel,
          },
          previewUrl: frame.url,
          previewText: finalText,
          logMessage: `读视频精看 @ ${frame.timeLabel} 完成（${finalText.length} 字）`,
        }
      }

      const qualityRaw = paramStr(step, 'quality', 'standard')
      const quality: VideoReadQuality =
        qualityRaw === 'low' || qualityRaw === 'high' ? qualityRaw : 'standard'
      const modeRaw = paramStr(step, 'mode', 'grid')
      const mode: VideoReadMode = modeRaw === 'scene' ? 'scene' : 'grid'
      const rawMaxSheets = Number(step.params?.maxSheets)
      const maxSheets = Number.isFinite(rawMaxSheets) && rawMaxSheets >= 1 ? Math.min(20, Math.round(rawMaxSheets)) : 6
      const userPrompt =
        (resolvedInputs.prompt ?? '').trim() ||
        paramStr(step, 'prompt') ||
        '请按时间线梳理这个视频的核心内容、画面变化、文字信息与重点总结。'

      onStreamText?.('正在用 FFmpeg 提取关键帧并拼装宫格图…')
      const extracted = await extractVideoContactSheets({
        videoSource,
        quality,
        mode,
        maxSheets,
        nodeTitle: step.title,
      })

      const publicSheets = extracted.sheets.map((s) => ({
        url: s.url,
        startSec: s.startSec,
        endSec: s.endSec,
        startLabel: s.startLabel,
        endLabel: s.endLabel,
        frameCount: s.frameCount,
        frameLabels: s.frameLabels,
      }))
      const sheetsJson = JSON.stringify(publicSheets)
      const syncPayload = JSON.stringify([{ nodeId: step.id, key: 'sheetsJson', value: sheetsJson }])
      onStepOutputs?.({ __SYNC_WIDGETS__: syncPayload })
      onStreamText?.(
        `已提取 ${extracted.frameCount} 帧（时长 ${formatTimecode(extracted.durationSec)}），拼装为 ${extracted.sheets.length} 张${mode === 'scene' ? '场景帧' : '宫格图'}，正在调用视觉模型分析…`,
      )

      const timelineLines = extracted.sheets.map(
        (s, idx) =>
          `- 图 ${idx + 1}（${s.startLabel} ~ ${s.endLabel}，共 ${s.frameCount} 帧，按从左到右、从上到下顺序）：${s.frameLabels.join('、')}`,
      )
      const systemPrompt = [
        '你是一名专业的视频内容分析助手。用户提供了通过 dsh-see-now 自适应密度分级与 2D 装箱生成的视频宫格图：',
        '- 每格画面左上角烧录了黄色描边编号（1, 2, 3…），与下方时间码索引 `#1, #2, #3…` 一一对应（大格表示慢镜头/停留较久，小格表示快切）；',
        '- 宫格底部的细条为音轨响度波形条（青色柱=声音/人声强弱，深灰=静音段，顶部黄色短竖线=镜头切点刻度）。',
        '请结合给定的精确时间码（MM:SS）准确回答用户需求：',
        '- 尽量在关键事件、转场、画面文字或演示步骤旁标注对应时间码（如 `[00:12]`）；',
        '- 只陈述画面中真实可见的信息，不编造未出现的细节；',
        '- 如果某个细节在宫格中较小看不清，可以明确标注该时间码，便于后续单帧精看。',
      ].join('\n')

      const contentParts: Array<{ type: 'text'; text: string } | { type: 'image'; image: string }> = [
        {
          type: 'text',
          text: [
            `视频总时长：${formatTimecode(extracted.durationSec)}（${extracted.durationSec}s），共提取 ${extracted.frameCount} 个关键帧，分为 ${extracted.sheets.length} 张图：`,
            ...timelineLines,
            '',
            `【分析要求】\n${userPrompt}`,
          ].join('\n'),
        },
        ...extracted.sheets.map((s) => ({ type: 'image' as const, image: s.dataUrl })),
      ]

      const { text } = await piStreamText({
        bundle: model,
        system: systemPrompt,
        temperature: 0.3,
        messages: [{ role: 'user', content: contentParts }],
        onText: (full) => onStreamText?.(full),
      })
      const finalText = text.trim() || '（视觉模型未返回内容）'
      onStreamText?.(finalText)

      return {
        handled: true,
        outputs: {
          TEXT: finalText,
          SHEETS: sheetsJson,
          __SYNC_WIDGETS__: syncPayload,
        },
        previewText: finalText,
        logMessage: `读视频完成：提取 ${extracted.frameCount} 帧 / ${extracted.sheets.length} 张图，输出 ${finalText.length} 字`,
      }
    }

    case 'wechat-ilink': {
      const accountKey = paramStr(step, 'accountKey') || step.id
      const textToSend = (resolvedInputs.text ?? '').trim()
      if (textToSend) {
        await sendWechatTextMessage({ nodeId: accountKey, text: textToSend })
        return {
          handled: true,
          outputs: { TEXT: textToSend },
          previewText: `已发送到微信：${textToSend.slice(0, 120)}`,
          logMessage: `微信 iLink 已发送消息（${textToSend.length} 字）`,
        }
      }
      // 作为消息源运行时：先做一次短超时拉取，确保刚发来的微信消息能立即拿到
      let status = getWechatAccountStatus(accountKey)
      if (!status.bound) {
        throw new Error('微信接入节点尚未扫码绑定，请先点击「扫码绑定」')
      }
      try {
        const polled = await pollWechatUpdates(accountKey, 3000)
        status = polled.account
      } catch {
        /* 网络波动时回退到最近缓存消息 */
      }
      const latest = (status.lastMessageText ?? '').trim()
      if (!latest) {
        throw new Error('尚未收到微信消息，请先在微信给 Bot 发一条包含链接的消息')
      }
      return {
        handled: true,
        outputs: { TEXT: latest },
        previewText: latest.slice(0, 200),
        logMessage: `微信 iLink 已输出最新消息（${latest.length} 字）`,
      }
    }

    case 'skill-ref': {
      const dir = paramStr(step, 'skillsDir') || undefined
      let ids: string[] = []
      try {
        const parsed = JSON.parse(paramStr(step, 'selectedSkillIds', '[]')) as unknown
        if (Array.isArray(parsed)) ids = parsed.map(String).filter(Boolean)
      } catch {
        ids = []
      }
      const blocks: string[] = []
      for (const sid of ids) {
        try {
          const d = getSkillDetail(sid, dir)
          blocks.push(`# Skill: ${d.meta.name}\n\n${d.skillMd}`)
        } catch {
          /* skip missing */
        }
      }
      const text = blocks.join('\n\n---\n\n')
      return {
        handled: true,
        outputs: { TEXT: text, OUT: text },
        previewText: text,
        logMessage: `已加载 ${blocks.length} 个 Skill 技能`,
      }
    }

    case 'text-tree': {
      interface TreeNode {
        id: string
        title: string
        content: string
        locked?: boolean
        children?: TreeNode[]
      }
      const rawJson = paramStr(step, 'treeJson', '[]')
      let nodes: TreeNode[] = []
      try {
        const parsed = JSON.parse(rawJson) as unknown
        if (Array.isArray(parsed)) nodes = parsed as TreeNode[]
      } catch {
        nodes = []
      }
      const renderMd = (list: TreeNode[], depth = 1): string[] => {
        const out: string[] = []
        for (const item of list) {
          const hashes = '#'.repeat(Math.min(6, depth))
          if (item.title?.trim()) out.push(`${hashes} ${item.title.trim()}`)
          if (item.content?.trim()) out.push(item.content.trim())
          if (Array.isArray(item.children) && item.children.length > 0) {
            out.push(...renderMd(item.children, depth + 1))
          }
        }
        return out
      }
      const markdown = renderMd(nodes).join('\n\n')
      const jsonOut = JSON.stringify(nodes, null, 2)
      return {
        handled: true,
        outputs: { TEXT: markdown, JSON: jsonOut, OUT: markdown },
        previewText: markdown || jsonOut,
        logMessage: `文本树已输出（${markdown.length} 字）`,
      }
    }

    case 'task-list': {
      const tableName = paramStr(step, 'tableName') || step.title || '任务列表'
      const stateFilter = paramStr(step, 'stateFilter')
      const items = listTasks({
        tableName,
        state: stateFilter && stateFilter !== 'all' ? stateFilter : undefined,
      })
      const jsonStr = JSON.stringify(items, null, 2)
      return {
        handled: true,
        outputs: { JSON: jsonStr, TEXT: jsonStr, OUT: jsonStr },
        previewText: jsonStr,
        logMessage: `任务列表「${tableName}」共 ${items.length} 条任务`,
      }
    }

    case 'material-list': {
      const raw = paramStr(step, 'selectedAssets', '[]')
      let items: Array<{
        id?: number
        name?: string
        kind?: string
        ext?: string
        link?: string
        description?: string
        tags?: string[]
      }> = []
      try {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) items = parsed
      } catch {
        items = []
      }
      if (items.length === 0) {
        throw new Error(`节点「${step.title}」尚未选择素材，请先点击「选择素材」勾选`)
      }
      const links = items.map((a) => (a.link ?? '').trim()).filter(Boolean)
      const outPrimary = links.length === 1 ? links[0] : links.join('\n')
      const mdLines = items.map((a, idx) => {
        const tagPart = Array.isArray(a.tags) && a.tags.length > 0 ? ` [${a.tags.join(' / ')}]` : ''
        const descPart = a.description?.trim() ? `\n  - 说明：${a.description.trim()}` : ''
        return `${idx + 1}. **${a.name || `素材 ${idx + 1}`}**（${a.kind || 'file'}）${tagPart}\n  - 链接：${a.link || '（无）'}${descPart}`
      })
      const text = mdLines.join('\n')
      const perItemOutputs: Record<string, string> = {}
      for (const a of items) {
        if (a.id !== undefined && a.link?.trim()) {
          perItemOutputs[`mat-out-${a.id}`] = a.link.trim()
        }
      }
      return {
        handled: true,
        outputs: { OUT: outPrimary, TEXT: text, ...perItemOutputs },
        previewText: text,
        logMessage: `素材列表：已输出 ${items.length} 个素材`,
      }
    }

    case 'material-extract': {
      const agentModelId = paramStr(step, 'agentModel')
      const userPrompt = paramStr(step, 'prompt')
      const upstreamPrompt = (resolvedInputs.prompt ?? '').trim()
      const rawLimit = Number(step.params?.limit)
      const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(50, Math.round(rawLimit)) : 10
      const rawTimeoutSec = Number(step.params?.timeoutSec)
      const timeoutSec =
        Number.isFinite(rawTimeoutSec) && rawTimeoutSec >= 0
          ? Math.min(3600, Math.round(rawTimeoutSec))
          : 180
      const timeoutMs = timeoutSec * 1000

      if (!userPrompt && !upstreamPrompt) {
        throw new Error(`节点「${step.title}」缺少提取提示词，请填写提示词或连接上游需求`)
      }
      if (!agentModelId) {
        return {
          handled: false,
          reason: `节点「${step.title}」未指定本地 MCP 执行 AI（如 DSH），已转为等待外部 Agent 认领`,
        }
      }

      const extractPrompt = `你正在执行本地「素材工作台（Material Workbench）」的素材检索与提取任务请直接调用已注册\`mcp__material__*\` 系列 MCP 工具（本stdio MCP：\`material-workbench.exe --mcp\`，库内存储素材超链接与元数据，不存文件本体），不要自己写脚本或绕MCP
【提取要求${userPrompt || '根据下方上游需求检索最匹配的相关素材'}
${upstreamPrompt ? `\n【上游需/ 文案】\n${upstreamPrompt}\n` : ''}
【数量限制- 最多返${limit} 条最相关的素材
【极速执行约束（必须严格遵守，防止超时）1. **仅通过 \`mcp__material__*\` 查询素材库的元数据与超链接（1~2 次工具调用内完成*2. **严禁打开、读取或解析任何本地文件本体（如 \`.html\`、\`.pdf\`、\`.md\`、视图片等）或访问外部网址**（除非上方【提取要求】明确要求读取文件正文内容）3. 拿到 MCP 返回的素材元数据后，**立刻输出 Markdown 列表并结束任*，不要再执行额外的详情读取或扩展操作
【输出要求- 直接输出清晰、结构化Markdown 列表（不要寒暄或工具调用过程废话），每条包含：素ID、名称、类型（image/video/audio 等）、标签、完整超链接/本地路径、简介及匹配理由- 若库中没有完全匹配的素材，请明确说明并给出最接近的候选或缺失提示。`

      const agentStep: PlanStep = {
        ...step,
        type: 'text-to-text',
        params: {
          model: agentModelId,
          length: 8192,
          temperature: 0.2,
          timeoutMs,
          modelProvider: paramStr(step, 'agentModelProvider', paramStr(step, 'modelProvider')),
          modelProtocol: paramStr(step, 'agentModelProtocol', paramStr(step, 'modelProtocol', 'local-cli')),
          apiBaseUrl: paramStr(step, 'agentApiBaseUrl', paramStr(step, 'apiBaseUrl')),
          apiKeyEnv: paramStr(step, 'agentApiKeyEnv', paramStr(step, 'apiKeyEnv')),
          ...(paramStr(step, 'agentCliConfig') ? { cliConfig: paramStr(step, 'agentCliConfig') } : {}),
              ...(paramStr(step, 'agentAcpConfig') ? { acpConfig: paramStr(step, 'agentAcpConfig') } : {}),
        },
      }

      const res =
        paramStr(agentStep, 'modelProtocol') === 'local-cli'
          ? await callAiText(extractPrompt, undefined, agentStep, runId, onStreamText)
          : await withMaterialMcpTools((tools) =>
              callAiText(extractPrompt, undefined, agentStep, runId, onStreamText, tools),
            )
      if (!res.handled) return res
      const text = (res.outputs?.TEXT ?? res.previewText ?? '').trim() || '已完成素材提取'
      return {
        handled: true,
        outputs: { TEXT: text },
        previewText: text,
        logMessage: `素材提取：返回 ${text.length} 字`,
      }
    }

    case 'material-save': {
      const agentModelId = paramStr(step, 'agentModel')
      const userPrompt = paramStr(step, 'prompt')
      const rawMedia = (resolvedInputs.media ?? '').trim()
      const resolvedMedia = rawMedia ? (await resolveUploadFilePath(rawMedia)) || rawMedia : ''
      const contentText = (resolvedInputs.content ?? '').trim()
      const rawTimeoutSec = Number(step.params?.timeoutSec)
      const timeoutSec =
        Number.isFinite(rawTimeoutSec) && rawTimeoutSec >= 0
          ? Math.min(3600, Math.round(rawTimeoutSec))
          : 180
      const timeoutMs = timeoutSec * 1000

      if (!resolvedMedia && !contentText && !userPrompt) {
        throw new Error(`节点「${step.title}」没有待存入的素材链接或信息，请连接上游或填写存入提示词`)
      }
      if (!agentModelId) {
        return {
          handled: false,
          reason: `节点「${step.title}」未指定本地 MCP 执行 AI（如 DSH），已转为等待外部 Agent 认领`,
        }
      }

      const savePrompt = `你正在执行本地「素材工作台（Material Workbench）」的素材入库任务请直接调用已注册\`mcp__material__*\` 系列 MCP 工具（本stdio MCP：\`material-workbench.exe --mcp\`，库内只存超链接和元数据，不存文件本体），不要自己写脚本或直接改 SQLite
【待存入素材- 素材超链/ 本机路径：${resolvedMedia || '（未单独接入，请从下方素材信息或提示词中提取链接/路径'}
- 上游素材信息 / 文案${contentText || '（无）'}

【存入提示词 / 归类规则${userPrompt || '将上述素材以合适的名称、类型、简洁描述及已有或新建的合适标签存入素材库'}

【输出要求- 仅调\`mcp__material__*\` 完成存入（不要读取大文件本体或执行多余步骤），存入后立刻输出简洁的入库回执（包含存入的素材 ID、名称、超链接/路径、打上的标签）并结束任务。`

      const agentStep: PlanStep = {
        ...step,
        type: 'text-to-text',
        params: {
          model: agentModelId,
          length: 8192,
          temperature: 0.2,
          timeoutMs,
          modelProvider: paramStr(step, 'agentModelProvider', paramStr(step, 'modelProvider')),
          modelProtocol: paramStr(step, 'agentModelProtocol', paramStr(step, 'modelProtocol', 'local-cli')),
          apiBaseUrl: paramStr(step, 'agentApiBaseUrl', paramStr(step, 'apiBaseUrl')),
          apiKeyEnv: paramStr(step, 'agentApiKeyEnv', paramStr(step, 'apiKeyEnv')),
          ...(paramStr(step, 'agentCliConfig') ? { cliConfig: paramStr(step, 'agentCliConfig') } : {}),
              ...(paramStr(step, 'agentAcpConfig') ? { acpConfig: paramStr(step, 'agentAcpConfig') } : {}),
        },
      }

      const res =
        paramStr(agentStep, 'modelProtocol') === 'local-cli'
          ? await callAiText(savePrompt, undefined, agentStep, runId, onStreamText)
          : await withMaterialMcpTools((tools) =>
              callAiText(savePrompt, undefined, agentStep, runId, onStreamText, tools),
            )
      if (!res.handled) return res
      const text = (res.outputs?.TEXT ?? res.previewText ?? '').trim() || '已完成素材存入'
      return {
        handled: true,
        outputs: { TEXT: text },
        previewText: text,
        logMessage: `素材存入：${text.slice(0, 80)}`,
      }
    }

    default: {
      if (isPreviewWorkNodeKind(step.type)) {
    const spec = PREVIEW_WORK_PLATFORM_MAP[step.type]
    const mediaList: string[] = []
    const seenMedia = new Set<string>()
    for (const [k, v] of Object.entries(resolvedInputs)) {
      if ((k === 'media' || k.startsWith('media#')) && v.trim()) {
        for (const line of v.split(/\r?\n/)) {
          const t = line.trim()
          if (t && !seenMedia.has(t)) {
            seenMedia.add(t)
            mediaList.push(t)
          }
        }
      }
    }
    const coverLines = (resolvedInputs.cover ?? '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    const cover = coverLines.join('\n')
    const title = (resolvedInputs.title ?? '').trim() || paramStr(step, 'title')
    const content = (resolvedInputs.content ?? '').trim() || paramStr(step, 'content')
    const rawTags = (resolvedInputs.tags ?? '').trim() || paramStr(step, 'tags')
    const tags = rawTags
      .split(/[\s,，、;；]+/)
      .map((t) => t.trim().replace(/^#+/, ''))
      .filter(Boolean)
    const author = paramStr(step, 'author', spec.defaultAuthor)

    const payload = JSON.stringify(
      {
        platform: spec.platformName,
        author,
        title,
        content,
        tags,
        cover,
        mediaList: mediaList.length > 0 ? mediaList : coverLines,
      },
      null,
      2,
    )
    return {
      handled: true,
      outputs: { OUT: payload, TEXT: payload },
      previewText: payload,
      logMessage: `已更新「${spec.title}」`,
    }
  }

  if (isPublishNodeKind(step.type)) {
        const platform = PUBLISH_PLATFORM_MAP[step.type]
        const agentModelId = paramStr(step, 'agentModel')
        // Primary input: structured JSON payload from `作品预览` (`work` port)
        let previewPayload: {
          title?: string
          content?: string
          tags?: string[]
          cover?: string
          mediaList?: string[]
        } | null = null
        const rawWork = (resolvedInputs.work ?? '').trim()
        if (rawWork.startsWith('{')) {
          try {
            previewPayload = JSON.parse(rawWork) as typeof previewPayload
          } catch {
            /* fallback to plain text / legacy ports */
          }
        }
        const rawMediaList: string[] = []
        const seenRawMedia = new Set<string>()
        const pushMediaRaw = (val?: string) => {
          if (!val) return
          for (const line of val.split(/\r?\n/)) {
            const t = line.trim()
            if (t && !seenRawMedia.has(t)) {
              seenRawMedia.add(t)
              rawMediaList.push(t)
            }
          }
        }
        if (Array.isArray(previewPayload?.mediaList)) {
          for (const m of previewPayload.mediaList) {
            if (typeof m === 'string') pushMediaRaw(m)
          }
        }
        if (rawMediaList.length === 0 && resolvedInputs.media) {
          pushMediaRaw(resolvedInputs.media)
        }
        const resolvedMediaPaths: string[] = []
        for (const m of rawMediaList) {
          const p = await resolveUploadFilePath(m)
          if (p && !resolvedMediaPaths.includes(p)) resolvedMediaPaths.push(p)
        }
        const mediaPath = resolvedMediaPaths.join('\n  ')

        const rawCoverCandidates: string[] = []
        for (const src of [previewPayload?.cover, resolvedInputs.cover]) {
          if (!src) continue
          for (const line of src.split(/\r?\n/)) {
            const t = line.trim()
            if (t && !rawCoverCandidates.includes(t)) rawCoverCandidates.push(t)
          }
        }
        const resolvedCoverPaths: string[] = []
        for (const c of rawCoverCandidates) {
          const p = await resolveUploadFilePath(c)
          if (p && !resolvedCoverPaths.includes(p)) resolvedCoverPaths.push(p)
        }
        const coverPath = resolvedCoverPaths.join('\n  ')
        const contentText = (previewPayload?.content ?? resolvedInputs.content ?? (!previewPayload ? rawWork : '')).trim()
        const title = (previewPayload?.title ?? paramStr(step, 'title')).trim()
        const summary = paramStr(step, 'summary')
        const payloadTags = Array.isArray(previewPayload?.tags)
          ? previewPayload.tags
              .map((t) => String(t ?? '').trim().replace(/^#+/, ''))
              .filter(Boolean)
              .map((t) => `#${t}`)
          : []
        const tags =
          payloadTags.length > 0
            ? payloadTags.join(' ')
            : resolvePublishTags(step.params?.tagGroups, paramStr(step, 'tags')).join(' ')
        const summaryWithTags = summary && tags ? `${summary}\n${tags}` : summary || ''
        const extraPrompt = paramStr(step, 'extraPrompt')
        const publishMode = paramStr(step, 'publishMode', 'draft')
        const scheduleAt = paramStr(step, 'scheduleAt').replace('T', ' ')
        const siteSessionId = paramStr(step, 'siteSessionId')
        const rawBrowser = paramStr(step, 'siteSessionBrowser')
        const rawSite = paramStr(step, 'siteSessionSite')
        const siteSessionName = paramStr(step, 'siteSessionName')
        const rawProfileMode = paramStr(step, 'siteSessionProfileMode')
        const siteSessionProfileDir = paramStr(step, 'siteSessionProfileDirectory')
        const rawTimeoutSec = Number(step.params?.timeoutSec)
        const timeoutSec = Number.isFinite(rawTimeoutSec) && rawTimeoutSec >= 0 ? Math.min(3600, Math.round(rawTimeoutSec)) : 600
        const timeoutMs = timeoutSec * 1000

        if (!agentModelId) {
          throw new Error(`节点「${step.title}」未选择执行模型，请先在节点中选择在线模型或 ACP Agent`)
        }

        const modeInstruction =
          publishMode === 'publish'
            ? '完成上传与信息填写后，点击「发布」按钮完成正式发布，并汇报发布结果与作品链接（如有）。'
            : publishMode === 'schedule'
              ? scheduleAt
                ? `完成上传与信息填写后，开启/勾选「定时发布」，将发布时间精确设置为「${scheduleAt}」（到分钟），然后点击定时发布/确认按钮完成排期并汇报结果。`
                : '完成上传与信息填写后，开启/勾选「定时发布」（如未指定具体时间请提示用户），完成定时排期并汇报结果。'
              : '完成上传与信息填写后，点击「保存草稿 / 存草稿」，严禁直接正式发布。'

        const res = await withPublishMutex(async () => {
          const agentProtocol = paramStr(step, 'agentModelProtocol', paramStr(step, 'modelProtocol', 'openai-completions'))

          const publishPrompt = [
            `你正在执行「${platform.platformName}」作品发布任务，请通过 ego-browser 直接操控本机已登录的 Ego 浏览器完成以下发布流程：`,
            '',
            '【目标平台】',
            `- 平台名称：${platform.platformName}`,
            `- 发布页地址：${platform.uploadUrl}`,
            `- 推荐操作流程：${platform.sop}`,
            siteSessionName ? `- 目标账号参考：${siteSessionName}` : '',
            '',
            '【待发布素材（本机真实绝对路径，在 ego-browser 中通过文件选择器 / FileChooser 传入绝对路径即可上传）】',
            `- 作品文件（视频/图片）：${mediaPath || '（未接入，如页面需要请提示用户）'}`,
            `- 封面图片：${coverPath || '（未提供，使用平台默认封面）'}`,
            '',
            '【作品信息】',
            `- 作品标题：${title || '（未单独指定，请从下方正文/文案中提炼合适标题）'}`,
            `- 作品简介：${summaryWithTags || '（未单独指定，使用下方正文/文案）'}`,
            `- 话题标签：${tags || '（无）'}`,
            `- 正文/文案：${contentText || '（无）'}`,
            extraPrompt ? `\n【额外发布指令】\n${extraPrompt}` : '',
            '',
            '【发布策略（必须严格遵守）】',
            `- ${modeInstruction}`,
            '',
            '【风控与异常处理】',
            '- 如果遇到需要扫码登录、短信验证、滑块/图形验证码，请立即停止操作并调用 finish 说明卡在什么验证步骤，等待人工处理。',
            '- 完成后请调用 finish 简洁汇报最终状态（已存草稿 / 已定时 / 已发布 + 作品链接或异常原因）。',
          ]
            .filter(Boolean)
            .join('\n')

          const agentStep: PlanStep = {
            ...step,
            params: {
              ...step.params,
              model: agentModelId,
              length: 8192,
              temperature: 0.2,
              timeoutMs,
              modelProvider: paramStr(step, 'agentModelProvider', paramStr(step, 'modelProvider')),
              modelProtocol: agentProtocol,
              apiBaseUrl: paramStr(step, 'agentApiBaseUrl', paramStr(step, 'apiBaseUrl')),
              apiKeyEnv: paramStr(step, 'agentApiKeyEnv', paramStr(step, 'apiKeyEnv')),
              ...(paramStr(step, 'agentCliConfig') ? { cliConfig: paramStr(step, 'agentCliConfig') } : {}),
              ...(paramStr(step, 'agentAcpConfig') ? { acpConfig: paramStr(step, 'agentAcpConfig') } : {}),
            },
          }

          // Legacy fallback only when user explicitly selected a local CLI
          if (agentProtocol === 'local-cli') {
            return callAiText(publishPrompt, undefined, { ...agentStep, type: 'text-to-text' }, runId, onStreamText)
          }

          // 合并用户连入的工具，并确保内置 Ego 浏览器工具可用
          const boundTools = parseBoundAgentTools(step)
          const perScriptTimeoutSec =
            timeoutSec > 0 ? Math.min(180, Math.max(30, Math.round(timeoutSec / 2))) : 90
          if (!boundTools.some((t) => t.toolKind === 'ego-skill')) {
            boundTools.push({
              toolKind: 'ego-skill',
              nodeId: `${step.id}-builtin-ego`,
              name: 'Ego 浏览器',
              nodeKind: 'ego-skill',
              timeoutSec: perScriptTimeoutSec,
              note: `用于自动操作「${platform.platformName}」创作者后台上传与发布作品`,
            })
          }

          const publishSystemExtra = [
            `你是 CreateFlow 内置的「${platform.platformName}」自动发布 Agent，通过 ReAct 工具循环操控用户本机已登录的 Ego 浏览器（及已连入的任意工作流工具）完成作品上传与发布。`,
            '核心要求：',
            '1. 上传本地视频/封面文件时，使用 ego-browser 的文件选择器（FileChooser）API 传入本机绝对路径，等待上传进度条或预览就绪后再填写标题、简介、话题标签。',
            '2. 严格遵守【发布策略】：若为「存草稿」绝不可误点正式发布；若遇到登录/验证码拦截立即停止并说明。',
          ].join('\n')

          if (agentProtocol === 'acp') {
            const acp = parseAcpConfig(paramStr(agentStep, 'acpConfig'))
            if (!acp) {
              throw new Error(`节点「${step.title}」所选 ACP Agent 缺少配置，请在设置中检查 ACP 配置`)
            }
            const runner = new ReactAgentRunner({
              step: agentStep,
              resolvedInputs,
              runId,
              model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
              maxSteps: 200,
              userPrompt: publishPrompt,
              systemPromptExtra: publishSystemExtra,
              boundTools,
              runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
              onStreamText,
              onStepOutputs,
            })
            return await runner.executeAcpPipeline((prompt) =>
              runAcpPrompt({
                acp,
                prompt,
                onStreamText: (txt) => onStreamText?.(`ACP 响应中（已接收 ${txt.length} 字）…`),
              }),
            )
          }

          const cfg = getApiConfig(agentStep)
          if (!cfg) {
            throw new Error(`节点「${step.title}」所选模型未配置 API Key，请先在设置中配置服务商或切换可用模型`)
          }

          const model = buildLanguageModel(
            cfg,
            agentModelId,
            paramStr(agentStep, 'modelProvider', 'custom'),
            runId,
            `${step.id}-publish-react`,
          )

          const runner = new ReactAgentRunner({
            step: agentStep,
            resolvedInputs,
            runId,
            model,
            maxSteps: 200,
            userPrompt: publishPrompt,
            systemPromptExtra: publishSystemExtra,
            boundTools,
            runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
            onStreamText,
            onStepOutputs,
          })

          return await runner.execute()
        })
        if (!res.handled) return res
        const receipt = (res.outputs?.TEXT ?? res.previewText ?? '').trim() || `已完成「${platform.platformName}」发布操作`
        return {
          handled: true,
          outputs: {
            ...(res.outputs ?? {}),
            TEXT: receipt,
          },
          previewText: res.previewText || receipt,
          logMessage: `${platform.title}：${receipt.slice(0, 80)}`,
        }
      }

      if (isSearchNodeKind(step.type)) {
        const platform = SEARCH_PLATFORM_MAP[step.type]
        const agentModelId = paramStr(step, 'agentModel')
        const keyword = paramStr(step, 'keyword') || (resolvedInputs.keyword ?? '').trim()
        const rawLimit = Number(step.params?.limit)
        const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(100, Math.round(rawLimit)) : 10
        const extraPrompt = paramStr(step, 'extraPrompt')
        const siteSessionId = paramStr(step, 'siteSessionId')
        const rawBrowser = paramStr(step, 'siteSessionBrowser')
        const rawSite = paramStr(step, 'siteSessionSite')
        const siteSessionName = paramStr(step, 'siteSessionName')
        const rawProfileMode = paramStr(step, 'siteSessionProfileMode')
        const siteSessionProfileDir = paramStr(step, 'siteSessionProfileDirectory')
        const rawTimeoutSec = Number(step.params?.timeoutSec)
        const timeoutSec = Number.isFinite(rawTimeoutSec) && rawTimeoutSec >= 0 ? Math.min(3600, Math.round(rawTimeoutSec)) : 300
        const timeoutMs = timeoutSec * 1000

        if (!keyword) {
          throw new Error(`节点「${step.title}」缺少搜索词，请在节点内填写或连接上游搜索词`)
        }

        const filterValues: Record<string, string> = {}
        const nonDefaultFilterLines: string[] = []
        for (const f of platform.filters) {
          const val = paramStr(step, `filter_${f.key}`, f.default)
          filterValues[f.key] = val
          if (val !== f.default) {
            const opt = f.options.find((o) => o.value === val)
            nonDefaultFilterLines.push(`- ${f.label}：${opt ? opt.label : val}`)
          }
        }
        const directUrl = buildDirectSearchUrl(step.type, keyword, filterValues)
        const filterInstructionBlock =
          nonDefaultFilterLines.length > 0
            ? `【需要手动切换的筛选条件（其余保持页面默认即可，无需点击）】\n${nonDefaultFilterLines.join('\n')}`
            : `【筛选条件】\n- 全部为默认（综合/不限），**无需打开筛选面板，也无需任何筛选点击**，打开页面后直接提取结果！`

        if (!agentModelId) {
          return {
            handled: false,
            reason: `节点「${step.title}」未指定本地执行 CLI，已转为等待外部 MCP Agent 认领（平台：${platform.platformName}，搜索词：${keyword}）`,
          }
        }

        const res = await withPublishMutex(async () => {
          let sessionContextBlock = ''
          if (siteSessionId && isBrowserId(rawBrowser) && isSiteId(rawSite)) {
            const browserLabel = BROWSER_SPEC_MAP[rawBrowser].name
            sessionContextBlock = `
【参考登录会话（后台静默抓取，无需主动弹出可见浏览器窗口）- 浏览器：${browserLabel}
- 账号会话：${siteSessionName || siteSessionId}${siteSessionProfileDir ? `\n- 浏览器配置：${siteSessionProfileDir}` : ''}
- 请优先在后台静默完成网页抓取/检索，不要打断用户桌面`
          } else {
            sessionContextBlock = `
【执行方式（后台静默模式）- 未指定账号，请直接在后台静默检索并提取结果（无需弹出可见浏览器窗口，不要抢占用户桌面焦点）`
          }

          const domHint =
            step.type === 'search-xiaohongshu'
              ? '\n- 小红书列表页常用 DOM：`section.note-item` 内取 `.title`、`.author .name`、`.like-wrapper .count`、`a[href]`，一次 JS evaluate 即可全部取出。'
              : ''

          const searchPrompt = `你正在执行「${platform.platformName}」作品搜索与信息提取任务，请尽量2~4 步内快速完成并返回结果
【直达搜索页（已带搜索词，直接打开URL 即可，无需先去首页找搜索框）- 直达地址：${directUrl}
- 平台名称：${platform.platformName}
${sessionContextBlock}
【搜索目标- 搜索词：${keyword}
- 提取条数：前 ${limit} ${filterInstructionBlock}
${extraPrompt ? `\n【额外筛选与提取要求】\n${extraPrompt}\n` : ''}
【极速提取原则（必须严格遵守，防止超时）1. 直接打开上面的「直达地址」，等待列表渲染完成后，*一JS evaluate 或单次页面文本读*直接拿齐${limit} 条卡片，不要反复截图/snapshot 浪费轮次：${domHint}
2. 若筛选条件为空（均为默认），**严禁点击筛选面*；若需要筛选，一次性点完所需选项后直接提取，不要每点一下都做整页分析3. **严禁逐个点进单条帖子/视频详情*（除非上方「额外筛选与提取要求」明确要求进入详情页查评论或正文）4. 列表页未直接展示的字段直接填」或省略，拿到列表后**立刻输出 Markdown 列表并结束任*
【输出要求- 直接输出清晰、结构化Markdown 列表（不要寒暄或过程废话），每条包含列表页可见的：序号、标描述、作者、互动数据（点赞/播放/收藏等）、时发布时间（列表页有则填，无则略过）、链接（如有）- 如果遇到必须登录或人机验证导致完全看不到搜索列表，请明确说明卡在什么步骤。`

          const agentStep: PlanStep = {
            ...step,
            type: 'text-to-text',
            params: {
              model: agentModelId,
              length: 8192,
              temperature: 0.2,
              timeoutMs,
              modelProvider: paramStr(step, 'agentModelProvider', paramStr(step, 'modelProvider')),
              modelProtocol: paramStr(step, 'agentModelProtocol', paramStr(step, 'modelProtocol', 'local-cli')),
              apiBaseUrl: paramStr(step, 'agentApiBaseUrl', paramStr(step, 'apiBaseUrl')),
              apiKeyEnv: paramStr(step, 'agentApiKeyEnv', paramStr(step, 'apiKeyEnv')),
              ...(paramStr(step, 'agentCliConfig') ? { cliConfig: paramStr(step, 'agentCliConfig') } : {}),
              ...(paramStr(step, 'agentAcpConfig') ? { acpConfig: paramStr(step, 'agentAcpConfig') } : {}),
            },
          }

          return callAiText(searchPrompt, undefined, agentStep, runId, onStreamText)
        })

        if (!res.handled) return res
        const text = (res.outputs?.TEXT ?? res.previewText ?? '').trim() || `已完成「${platform.platformName}」搜索：${keyword}`
        return {
          handled: true,
          outputs: { TEXT: text },
          previewText: text,
          logMessage: `${platform.title}「${keyword}」：返回 ${text.length} 字`,
        }
      }

      return {
        handled: false,
        reason: `未知节点类型 ${String(step.type)}，转由外部 Agent 处理`,
      }
    }
  }
}

export interface JsonVisualConfigRequest {
  prompt: string
  sources: Array<{ path: string; label: string }>
  currentSourcePath: string
  availableFields: string[]
  sampleRows: Record<string, unknown>[]
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
  }
}

export interface JsonVisualConfigResult {
  sourcePath?: string
  selectedFields: string[]
  fieldLabels: Record<string, string>
  fieldModes: Record<string, string>
}

const ALLOWED_VISUAL_MODES = new Set([
  'auto',
  'image',
  'markdown',
  'text',
  'link',
  'video',
  'audio',
  'tags',
])

export async function generateJsonVisualConfig(
  req: JsonVisualConfigRequest,
): Promise<JsonVisualConfigResult> {
  const userPrompt = (req.prompt ?? '').trim()
  if (!userPrompt) {
    throw new Error('请输入配置提示词')
  }
  const mc = req.modelConfig
  if (!mc?.model) {
    throw new Error('请先在「设置 → 模型」配置文本模型')
  }

  const compactSample = JSON.stringify(req.sampleRows.slice(0, 2), null, 2).slice(0, 4500)
  const sourcesDesc = req.sources.map((s) => `- "${s.path}" (${s.label})`).join('\n')

  const systemPrompt = [
    '你是一个 JSON 表格预览配置助手。请根据用户的要求和给定的 JSON 字段/示例数据，返回一个 JSON 配置对象，用于决定表格展示哪些列、每列的中文/自定义表头名称、以及每列的渲染类型。',
    '',
    '可选数据源路径 (sources):',
    sourcesDesc || '- "" (根数组)',
    `当前数据源路径: "${req.currentSourcePath}"`,
    '',
    `当前数据源可用字段路径 (availableFields): ${JSON.stringify(req.availableFields)}`,
    '',
    '示例数据（前 2 条）:',
    compactSample,
    '',
    `用户要求: ${userPrompt}`,
    '',
    '请严格只输出一个合法 JSON 对象（不要任何多余说明或 Markdown 包裹），格式如下：',
    '{',
    '  "sourcePath": "数据源路径（从 sources 中选，若不切换则保持当前路径）",',
    '  "selectedFields": ["字段路径1", "字段路径2"],',
    '  "fieldLabels": { "字段路径1": "列标题1", "字段路径2": "列标题2" },',
    '  "fieldModes": { "字段路径1": "image", "字段路径2": "markdown" }',
    '}',
    '',
    '规则：',
    '1. selectedFields 中的每一项必须严格取自 availableFields（若切换了 sourcePath，可取该数据源下真实存在的字段路径），按用户希望的列顺序排列。',
    '2. fieldLabels 为对应字段设置简洁易读的列标题（如中文名称）。',
    '3. fieldModes 只能使用以下枚举值之一："auto" | "image" | "markdown" | "text" | "link" | "video" | "audio" | "tags"。',
  ].join('\n')

  const syntheticStep: PlanStep = {
    id: 'json-visual-config',
    type: 'text-to-text',
    title: 'AI 配置表格预览',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      length: 2048,
      temperature: 0.2,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
      ...(mc.cliConfig ? { cliConfig: mc.cliConfig } : {}),
    },
  }

  const res = await callAiText(systemPrompt, undefined, syntheticStep, `visual-${Date.now()}`)
  if (!res.handled) {
    throw new Error(res.reason || '所选模型缺少 API Key 或无法调用，请检查模型设置')
  }
  const rawText = (res.outputs?.TEXT ?? res.previewText ?? '').trim()
  if (!rawText) {
    throw new Error('模型未返回有效配置')
  }

  const fenceMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenceMatch ? fenceMatch[1].trim() : rawText
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error(`模型返回格式无法解析为 JSON：${rawText.slice(0, 160)}`)
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>
  } catch {
    throw new Error(`模型返回了无效 JSON：${candidate.slice(0, 160)}`)
  }

  const validSources = new Set(req.sources.map((s) => s.path))
  const sourcePath =
    typeof parsed.sourcePath === 'string' && validSources.has(parsed.sourcePath)
      ? parsed.sourcePath
      : req.currentSourcePath

  const selectedFields = Array.isArray(parsed.selectedFields)
    ? parsed.selectedFields.filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
    : []

  const fieldLabels: Record<string, string> = {}
  if (parsed.fieldLabels && typeof parsed.fieldLabels === 'object' && !Array.isArray(parsed.fieldLabels)) {
    for (const [k, v] of Object.entries(parsed.fieldLabels as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) fieldLabels[k] = v.trim()
    }
  }

  const fieldModes: Record<string, string> = {}
  if (parsed.fieldModes && typeof parsed.fieldModes === 'object' && !Array.isArray(parsed.fieldModes)) {
    for (const [k, v] of Object.entries(parsed.fieldModes as Record<string, unknown>)) {
      if (typeof v === 'string' && ALLOWED_VISUAL_MODES.has(v)) {
        if (v !== 'auto') fieldModes[k] = v
      }
    }
  }

  return {
    sourcePath,
    selectedFields,
    fieldLabels,
    fieldModes,
  }
}

export interface ApiRequestConfigAiRequest {
  prompt: string
  savedCredentialKeys: string[]
  connectedInputNames?: string[]
  currentConfig?: {
    method?: string
    url?: string
    queryParams?: Array<{ key: string; value: string; enabled: boolean }>
    headerRows?: Array<{ key: string; value: string; enabled: boolean }>
    bodyType?: string
    formRows?: Array<{ key: string; value: string; enabled: boolean }>
    body?: string
    concurrency?: number
    timeoutSec?: number
    extractPath?: string
  }
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
  }
}

export interface ApiRequestConfigAiResult {
  method?: string
  url?: string
  queryParams?: Array<{ key: string; value: string; enabled: boolean }>
  headerRows?: Array<{ key: string; value: string; enabled: boolean }>
  bodyType?: 'none' | 'json' | 'form' | 'raw'
  formRows?: Array<{ key: string; value: string; enabled: boolean }>
  body?: string
  concurrency?: number
  timeoutSec?: number
  extractPath?: string
}

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
const ALLOWED_BODY_TYPES = new Set(['none', 'json', 'form', 'raw'])

function sanitizeKvList(raw: unknown): Array<{ key: string; value: string; enabled: boolean }> | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r) => ({
      key: String(r.key ?? '').trim(),
      value: String(r.value ?? ''),
      enabled: r.enabled !== false,
    }))
    .filter((r) => r.key || r.value)
}

export async function generateApiRequestConfig(
  req: ApiRequestConfigAiRequest,
): Promise<ApiRequestConfigAiResult> {
  const userPrompt = (req.prompt ?? '').trim()
  if (!userPrompt) {
    throw new Error('请输入 API 请求配置要求（支持自然语言、接口文档或 cURL）')
  }
  const mc = req.modelConfig
  if (!mc?.model) {
    throw new Error('请先在「设置 → 模型」配置文本模型')
  }

  const credList =
    req.savedCredentialKeys?.length > 0
      ? req.savedCredentialKeys.join(', ')
      : '（暂无已存密钥）'

  const inputList =
    req.connectedInputNames && req.connectedInputNames.length > 0
      ? req.connectedInputNames.join(', ')
      : '（暂无连入的上游节点）'

  const currentSummary = req.currentConfig
    ? JSON.stringify(req.currentConfig, null, 2).slice(0, 2000)
    : '{}'

  const systemPrompt = [
    '你是一个 HTTP API 请求配置助手。请根据用户的自然语言描述、接口文档片段或 cURL 命令，生成结构化的 API 请求配置 JSON。',
    '',
    `已连入的上游节点名（在 URL / Params / Headers / Body 中可用 {{节点名}} 或 {{节点名.字段}} 注入数据）：${inputList}`,
    `用户已在系统中保存的密钥名称（可用 {{密钥名}} 引用，切勿编造明文密钥）：${credList}`,
    '',
    '当前节点已有配置（如用户要求局部修改，请保留未提及的原有字段）：',
    currentSummary,
    '',
    `用户要求：\n${userPrompt}`,
    '',
    '请严格只输出一个合法 JSON 对象（不要任何多余说明或 Markdown 包裹），所有字段均可选，格式如下：',
    '{',
    '  "method": "GET | POST | PUT | PATCH | DELETE",',
    '  "url": "https://api.example.com/v1/...",',
    '  "queryParams": [{ "key": "page", "value": "1", "enabled": true }],',
    '  "headerRows": [{ "key": "X-API-Key", "value": "{{MY_KEY}}", "enabled": true }],',
    '  "bodyType": "none | json | form | raw",',
    '  "formRows": [{ "key": "k", "value": "v", "enabled": true }],',
    '  "body": "{\\n  \\"keyword\\": \\"测试\\"\\n}",',
    '  "concurrency": 1,',
    '  "timeoutSec": 30,',
    '  "extractPath": ""',
    '}',
  ].join('\n')

  const syntheticStep: PlanStep = {
    id: 'api-request-config',
    type: 'text-to-text',
    title: 'AI 配置 API 请求',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      length: 2048,
      temperature: 0.2,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
      ...(mc.cliConfig ? { cliConfig: mc.cliConfig } : {}),
    },
  }

  const res = await callAiText(systemPrompt, undefined, syntheticStep, `apiconf-${Date.now()}`)
  if (!res.handled) {
    throw new Error(res.reason || '所选模型缺少 API Key 或无法调用，请检查模型设置')
  }
  const rawText = (res.outputs?.TEXT ?? res.previewText ?? '').trim()
  if (!rawText) {
    throw new Error('模型未返回有效配置')
  }

  const fenceMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenceMatch ? fenceMatch[1].trim() : rawText
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error(`模型返回格式无法解析为 JSON：${rawText.slice(0, 160)}`)
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>
  } catch {
    throw new Error(`模型返回了无效 JSON：${candidate.slice(0, 160)}`)
  }

  const out: ApiRequestConfigAiResult = {}
  if (typeof parsed.method === 'string') {
    const m = parsed.method.trim().toUpperCase()
    if (ALLOWED_METHODS.has(m)) out.method = m
  }
  if (typeof parsed.url === 'string') out.url = parsed.url.trim()
  const qp = sanitizeKvList(parsed.queryParams)
  if (qp !== undefined) out.queryParams = qp
  const hr = sanitizeKvList(parsed.headerRows)
  if (hr !== undefined) out.headerRows = hr
  const fr = sanitizeKvList(parsed.formRows)
  if (fr !== undefined) out.formRows = fr
  if (typeof parsed.bodyType === 'string' && ALLOWED_BODY_TYPES.has(parsed.bodyType)) {
    out.bodyType = parsed.bodyType as ApiRequestConfigAiResult['bodyType']
  }
  if (parsed.body !== undefined && parsed.body !== null) {
    out.body = typeof parsed.body === 'string' ? parsed.body : JSON.stringify(parsed.body, null, 2)
  }
  if (typeof parsed.concurrency === 'number' && Number.isFinite(parsed.concurrency)) {
    out.concurrency = Math.max(1, Math.min(20, Math.round(parsed.concurrency)))
  }
  if (typeof parsed.timeoutSec === 'number' && Number.isFinite(parsed.timeoutSec)) {
    out.timeoutSec = Math.max(1, Math.min(600, Math.round(parsed.timeoutSec)))
  }
  if (typeof parsed.extractPath === 'string') out.extractPath = parsed.extractPath.trim()
  return out
}

export interface ApiNodeAgentRequest {
  prompt: string
  savedCredentialKeys: string[]
  connectedInputNames?: string[]
  currentRequest?: {
    method?: string
    url?: string
    queryParams?: Array<{ key: string; value: string; enabled: boolean }>
    headerRows?: Array<{ key: string; value: string; enabled: boolean }>
    bodyType?: 'none' | 'json' | 'form' | 'raw'
    formRows?: Array<{ key: string; value: string; enabled: boolean }>
    body?: string
    concurrency?: number
    timeoutSec?: number
    extractPath?: string
  }
  currentVisual?: {
    sourcePath?: string
    selectedFields?: string[]
    fieldLabels?: Record<string, string>
    fieldModes?: Record<string, string>
    alignX?: 'left' | 'center' | 'right'
    alignY?: 'top' | 'middle' | 'bottom'
    sorts?: Array<{ field: string; dir: 'asc' | 'desc' }>
  }
  currentResponseText?: string
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
  }
}

export interface ApiNodeAgentResult {
  requestConfig?: ApiRequestConfigAiResult
  visualConfig?: {
    sourcePath?: string
    selectedFields?: string[]
    fieldLabels?: Record<string, string>
    fieldModes?: Record<string, string>
    alignX?: 'left' | 'center' | 'right'
    alignY?: 'top' | 'middle' | 'bottom'
    sorts?: Array<{ field: string; dir: 'asc' | 'desc' }>
  }
  testResponseText?: string
  switchToVisual?: boolean
  summary: string
  steps: number
}

function inspectJsonResponseSummary(rawText: string): {
  isJson: boolean
  sources: Array<{ path: string; count: number; fields: string[]; sample: Record<string, unknown>[] }>
  rawSnippet: string
} {
  const trimmed = rawText.trim()
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) {
    return { isJson: false, sources: [], rawSnippet: trimmed.slice(0, 800) }
  }
  try {
    const root = JSON.parse(trimmed) as unknown
    const sources: Array<{ path: string; count: number; fields: string[]; sample: Record<string, unknown>[] }> = []
    const seen = new Set<string>()

    const collectFields = (items: Record<string, unknown>[]): string[] => {
      const fSeen = new Set<string>()
      const out: string[] = []
      const walk = (obj: Record<string, unknown>, prefix: string, depth: number) => {
        for (const [k, v] of Object.entries(obj)) {
          if (out.length >= 48) return
          const p = prefix ? `${prefix}.${k}` : k
          if (v !== null && typeof v === 'object' && !Array.isArray(v) && depth < 3) {
            walk(v as Record<string, unknown>, p, depth + 1)
          } else if (!fSeen.has(p)) {
            fSeen.add(p)
            out.push(p)
          }
        }
      }
      for (const item of items.slice(0, 5)) walk(item, '', 1)
      return out
    }

    const queue: Array<{ path: string; val: unknown; depth: number }> = [{ path: '', val: root, depth: 0 }]
    while (queue.length > 0) {
      const cur = queue.shift()!
      if (Array.isArray(cur.val)) {
        if (cur.val.length > 0 && !seen.has(cur.path)) {
          seen.add(cur.path)
          const items = cur.val.map((item, idx) =>
            item !== null && typeof item === 'object' && !Array.isArray(item)
              ? (item as Record<string, unknown>)
              : { [`#${idx + 1}`]: item, value: item },
          )
          sources.push({
            path: cur.path,
            count: cur.val.length,
            fields: collectFields(items),
            sample: items.slice(0, 2),
          })
        }
        continue
      }
      if (cur.val !== null && typeof cur.val === 'object' && cur.depth < 4) {
        for (const [k, v] of Object.entries(cur.val as Record<string, unknown>)) {
          if (v !== null && typeof v === 'object') {
            queue.push({ path: cur.path ? `${cur.path}.${k}` : k, val: v, depth: cur.depth + 1 })
          }
        }
      }
    }

    if (sources.length === 0 && root !== null && typeof root === 'object' && !Array.isArray(root)) {
      const rootObj = root as Record<string, unknown>
      const obj =
        rootObj.data && typeof rootObj.data === 'object' && !Array.isArray(rootObj.data)
          ? { path: 'data', item: rootObj.data as Record<string, unknown> }
          : { path: '__root__', item: rootObj }
      sources.push({
        path: obj.path,
        count: 1,
        fields: collectFields([obj.item]),
        sample: [obj.item],
      })
    }

    return { isJson: true, sources, rawSnippet: trimmed.slice(0, 1200) }
  } catch {
    return { isJson: false, sources: [], rawSnippet: trimmed.slice(0, 800) }
  }
}

export async function runApiNodeReactAgent(req: ApiNodeAgentRequest): Promise<ApiNodeAgentResult> {
  const userPrompt = (req.prompt ?? '').trim()
  if (!userPrompt) throw new Error('请输入你的配置要求')
  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先在「设置 → 模型」配置文本模型')

  const workingRequest: ApiRequestConfigAiResult = { ...(req.currentRequest ?? {}) }
  const workingVisual: NonNullable<ApiNodeAgentResult['visualConfig']> = {
    ...(req.currentVisual ?? {}),
  }
  let workingResponseText = req.currentResponseText ?? ''
  let requestMutated = false
  let visualMutated = false
  let testedLive = false
  let finishSummary = ''

  const syntheticStep: PlanStep = {
    id: 'api-node-react',
    type: 'text-to-text',
    title: 'API 节点 AI 助手',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      length: 4096,
      temperature: 0.2,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
      ...(mc.cliConfig ? { cliConfig: mc.cliConfig } : {}),
    },
  }

  if (mc.modelProtocol === 'local-cli') {
    const cli = parseCliConfig(mc.cliConfig ?? '')
    if (!cli) throw new Error('所选本地 CLI 缺少配置')
    const respInfo = inspectJsonResponseSummary(workingResponseText)
    const cliPrompt = [
      '你是 API 请求节点配置助手。请根据用户要求决定修改 API 请求配置、响应表格预览配置，或两者同时修改。',
      `已连入上游节点名（可用 {{节点名}} 引用）：${req.connectedInputNames?.join(', ') || '无'}`,
      `已存密钥名（可用 {{密钥名}} 引用）：${req.savedCredentialKeys?.join(', ') || '无'}`,
      `当前请求配置：${JSON.stringify(workingRequest).slice(0, 1500)}`,
      `当前响应摘要：${JSON.stringify(respInfo).slice(0, 2500)}`,
      `用户要求：${userPrompt}`,
      '严格只输出一个 JSON 对象：{ "requestConfig"?: {...}, "visualConfig"?: { "sourcePath"?: "", "selectedFields"?: [], "fieldLabels"?: {}, "fieldModes"?: {}, "alignX"?: "left"|"center"|"right", "alignY"?: "top"|"middle"|"bottom", "sorts"?: [] }, "summary": "简短中文总结" }',
    ].join('\n\n')
    const res = await runCliPrompt({ cli, prompt: cliPrompt })
    const raw = res.text.trim()
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
    const cand = fence ? fence[1].trim() : raw
    const s = cand.indexOf('{')
    const e = cand.lastIndexOf('}')
    if (s < 0 || e <= s) throw new Error('本地 CLI 未返回有效 JSON 配置')
    const parsed = JSON.parse(cand.slice(s, e + 1)) as {
      requestConfig?: ApiRequestConfigAiResult
      visualConfig?: ApiNodeAgentResult['visualConfig']
      summary?: string
    }
    return {
      ...(parsed.requestConfig ? { requestConfig: parsed.requestConfig } : {}),
      ...(parsed.visualConfig ? { visualConfig: parsed.visualConfig, switchToVisual: true } : {}),
      summary: parsed.summary || 'AI 已完成配置',
      steps: 1,
    }
  }

  const cfg = getApiConfig(syntheticStep)
  if (!cfg) {
    throw new Error('所选模型未配置 API Key，请检查「设置 → 模型」')
  }

  const model = buildLanguageModel(
    cfg,
    mc.model,
    mc.modelProvider || 'custom',
    `api-agent-${Date.now()}`,
    'api-node-react',
  )

  const kvRowSchema = z.object({
    key: z.string(),
    value: z.string(),
    enabled: z.boolean().optional().default(true),
  })

  const tools = {
    get_node_state: tool({
      description:
        '查看当前 API 请求节点的完整状态：现有请求配置、已连入上游节点名、已保存密钥名、当前响应内容摘要及 JSON 可用字段。',
      inputSchema: z.object({}),
      execute: async () => {
        const respInfo = inspectJsonResponseSummary(workingResponseText)
        return {
          connectedInputNames: req.connectedInputNames ?? [],
          savedCredentialKeys: req.savedCredentialKeys ?? [],
          currentRequest: workingRequest,
          currentVisual: workingVisual,
          hasResponse: Boolean(workingResponseText.trim()),
          responseSummary: {
            isJson: respInfo.isJson,
            sources: respInfo.sources.map((s) => ({
              path: s.path,
              count: s.count,
              fields: s.fields,
              sample: JSON.stringify(s.sample).slice(0, 2200),
            })),
            ...(respInfo.isJson ? {} : { rawSnippet: respInfo.rawSnippet }),
          },
        }
      },
    }),

    update_api_request: tool({
      description:
        '更新 API 请求配置（支持局部更新，只传需要修改的字段）。在 URL / Params / Headers / Body 中可用 {{节点名}} 引用上游数据、用 {{密钥名}} 引用已存密钥。',
      inputSchema: z.object({
        method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
        url: z.string().optional(),
        queryParams: z.array(kvRowSchema).optional(),
        headerRows: z.array(kvRowSchema).optional(),
        bodyType: z.enum(['none', 'json', 'form', 'raw']).optional(),
        formRows: z.array(kvRowSchema).optional(),
        body: z.string().optional(),
        concurrency: z.number().int().min(1).max(20).optional(),
        timeoutSec: z.number().int().min(1).max(600).optional(),
        extractPath: z.string().optional(),
      }),
      execute: async (patch) => {
        if (patch.method !== undefined) workingRequest.method = patch.method
        if (patch.url !== undefined) workingRequest.url = patch.url.trim()
        if (patch.queryParams !== undefined) workingRequest.queryParams = patch.queryParams
        if (patch.headerRows !== undefined) workingRequest.headerRows = patch.headerRows
        if (patch.bodyType !== undefined) workingRequest.bodyType = patch.bodyType
        if (patch.formRows !== undefined) workingRequest.formRows = patch.formRows
        if (patch.body !== undefined) workingRequest.body = patch.body
        if (patch.concurrency !== undefined) workingRequest.concurrency = patch.concurrency
        if (patch.timeoutSec !== undefined) workingRequest.timeoutSec = patch.timeoutSec
        if (patch.extractPath !== undefined) workingRequest.extractPath = patch.extractPath.trim()
        requestMutated = true
        return { ok: true, updatedRequest: workingRequest }
      },
    }),

    test_api_request: tool({
      description:
        '使用当前的 API 请求配置发起一次真实测试请求，并返回响应摘要及解析后的 JSON 字段列表，便于继续配置响应表格预览。',
      inputSchema: z.object({}),
      execute: async () => {
        const testStep: PlanStep = {
          id: 'api-node-test',
          type: 'api-request',
          title: 'AI 测试请求',
          executor: 'auto',
          inputs: {},
          params: {
            method: workingRequest.method || 'GET',
            url: workingRequest.url || '',
            queryParams: JSON.stringify(workingRequest.queryParams ?? []),
            headerRows: JSON.stringify(workingRequest.headerRows ?? []),
            bodyType: workingRequest.bodyType ?? 'none',
            formRows: JSON.stringify(workingRequest.formRows ?? []),
            body: workingRequest.body ?? '',
            concurrency: 1,
            batchMode: 'single',
            timeoutSec: Math.min(30, workingRequest.timeoutSec ?? 20),
            extractPath: workingRequest.extractPath ?? '',
          },
        }
        try {
          const execRes = await runAutoExecutor(testStep, {}, `api-test-${Date.now()}`)
          const txt = execRes.previewText ?? execRes.outputs?.JSON ?? execRes.outputs?.TEXT ?? ''
          workingResponseText = txt
          testedLive = true
          const respInfo = inspectJsonResponseSummary(txt)
          return {
            ok: true,
            isJson: respInfo.isJson,
            sources: respInfo.sources.map((s) => ({
              path: s.path,
              count: s.count,
              fields: s.fields,
              sample: JSON.stringify(s.sample).slice(0, 2200),
            })),
            ...(respInfo.isJson ? {} : { rawSnippet: respInfo.rawSnippet }),
          }
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }
        }
      },
    }),

    update_visual_preview: tool({
      description:
        '配置 JSON 响应的表格可视化预览：选择数据源路径、展示列顺序、自定义中文/别名表头、每列渲染类型、对齐方式及默认排序。',
      inputSchema: z.object({
        sourcePath: z.string().optional().describe('数据源数组路径，如 data、data.items 或空字符串表示根数组'),
        selectedFields: z.array(z.string()).optional().describe('要展示的字段路径数组（按列顺序排列）'),
        fieldLabels: z.record(z.string(), z.string()).optional().describe('字段路径 -> 自定义列标题映射'),
        fieldModes: z
          .record(z.string(), z.enum(['auto', 'image', 'markdown', 'text', 'link', 'video', 'audio', 'tags']))
          .optional()
          .describe('字段路径 -> 渲染类型映射'),
        alignX: z.enum(['left', 'center', 'right']).optional(),
        alignY: z.enum(['top', 'middle', 'bottom']).optional(),
        sorts: z
          .array(z.object({ field: z.string(), dir: z.enum(['asc', 'desc']) }))
          .optional(),
      }),
      execute: async (patch) => {
        if (patch.sourcePath !== undefined) workingVisual.sourcePath = patch.sourcePath
        if (patch.selectedFields !== undefined) workingVisual.selectedFields = patch.selectedFields
        if (patch.fieldLabels !== undefined) {
          workingVisual.fieldLabels = { ...(workingVisual.fieldLabels ?? {}), ...patch.fieldLabels }
        }
        if (patch.fieldModes !== undefined) {
          const nextModes: Record<string, string> = { ...(workingVisual.fieldModes ?? {}) }
          for (const [k, v] of Object.entries(patch.fieldModes)) {
            if (v === 'auto') delete nextModes[k]
            else nextModes[k] = v
          }
          workingVisual.fieldModes = nextModes
        }
        if (patch.alignX !== undefined) workingVisual.alignX = patch.alignX
        if (patch.alignY !== undefined) workingVisual.alignY = patch.alignY
        if (patch.sorts !== undefined) workingVisual.sorts = patch.sorts
        visualMutated = true
        return { ok: true, updatedVisual: workingVisual }
      },
    }),

    finish: tool({
      description: '完成所有配置后调用此工具结束，并给出简洁的中文操作总结。',
      inputSchema: z.object({
        summary: z.string().describe('一句简短的中文总结，说明已完成哪些配置'),
      }),
      execute: async ({ summary }) => {
        finishSummary = summary
        return { done: true, summary }
      },
    }),
  }

  const systemPrompt = `你是 CreateFlow「API 请求」节点的智能配置 Agent，通过 ReAct 工具循环帮用户完成 API 请求配置、接口测试与 JSON 响应表格预览配置。

工作流程（ReAct）：
1. 先调用 get_node_state 了解当前节点配置、已连入上游节点名（可用 {{节点名}} 或 {{节点名.字段}} 注入）、已存密钥名（可用 {{密钥名}} 引用，切勿编造明文密钥）以及是否已有响应数据。
2. 根据用户意图灵活组合工具：
   - 若用户要求编写/修改请求（自然语言、接口文档、cURL、改并发/超时/请求头/请求体等），调用 update_api_request。
   - 若用户同时要求配置响应预览但目前还没有响应数据（或刚改完请求想看真实结果），可调用 test_api_request 发起一次真实请求获取响应结构，再调用 update_visual_preview。
   - 若用户要求配置/优化响应表格预览（挑字段、改中文列名、图片/Markdown/链接/视频/标签渲染、对齐、排序等），调用 update_visual_preview。
3. 全部完成后调用 finish 结束，用一句简洁中文总结所做的改动。`

  const result = await piRunAgent({
    bundle: model,
    system: systemPrompt,
    prompt: userPrompt,
    tools,
    temperature: 0.2,
    maxTokens: 4096,
    maxSteps: 12,
    stopOnToolNames: ['finish'],
  })

  return {
    ...(requestMutated ? { requestConfig: workingRequest } : {}),
    ...(visualMutated ? { visualConfig: workingVisual, switchToVisual: true } : {}),
    ...(testedLive ? { testResponseText: workingResponseText } : {}),
    summary: finishSummary || result.text.trim().slice(0, 120) || 'AI 已完成配置',
    steps: result.steps,
  }
}

export interface ChatAgentTurnRequest {
  nodeId: string
  nodeTitle?: string
  sessionId?: string
  sessionTitle?: string
  resetSessionHistory?: boolean
  message: string
  history?: ChatTurnMessage[]
  summary?: string
  maxSteps?: number
  requireJsonOutput?: boolean
  boundTools?: AgentToolRecord[]
  attachments?: ChatAttachmentInput[]
  upstreamInputs?: Array<{ label: string; portType: string; value: string }>
  upstreamInjectedInHistory?: boolean
  storyboard?: {
    items: StoryboardShotRecord[]
    script?: string
    prompt?: string
  }
  canvasStoryboard?: {
    items: CanvasStoryboardShotRecord[]
    width: number
    height: number
    fps: number
    background?: string
    script?: string
    prompt?: string
  }
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
    acpConfig?: string
  }
}

export interface ChatAgentTurnResult {
  reply: string
  stepsLog: string[]
  widgetPatches: Array<{ nodeId: string; key: string; value: string }>
  questionCard?: AgentQuestionCard
  compactedState?: {
    summary: string
    keptCount: number
  }
}

function isContextOverflowError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  return /context[_ ]?length|maximum context|too many tokens|token limit|prompt is too long|max_tokens/i.test(
    msg,
  )
}

function buildAcpContextBlock(req: ChatAgentTurnRequest): string {
  const sections: string[] = []
  const tools = Array.isArray(req.boundTools) ? req.boundTools : []

  // 1. 注入已连入的「记忆」节点内容
  const memoryBlocks: string[] = []
  for (const t of tools) {
    if (t.toolKind !== 'memory') continue
    let items: Array<{ content?: string; title?: string; locked?: boolean }> = []
    if (typeof t.items === 'string' && t.items.trim()) {
      try {
        const parsed = JSON.parse(t.items) as unknown
        if (Array.isArray(parsed)) items = parsed as typeof items
      } catch {
        /* ignore */
      }
    }
    if (items.length === 0) continue
    const lines = items
      .map((item, i) => {
        const text = String(item.content ?? item.title ?? '').trim()
        if (!text) return ''
        return `  #${i + 1}${item.locked ? ' [已锁定]' : ''}：${text}`
      })
      .filter(Boolean)
    if (lines.length > 0) {
      memoryBlocks.push(`【记忆 · ${t.name || '记忆'}】\n${lines.join('\n')}`)
    }
  }
  if (memoryBlocks.length > 0) {
    sections.push(
      '以下为用户在工作流中连入的持久化「记忆」，你在回复与决策时必须严格遵守其中的约束与偏好，不要重复向用户询问记忆中已经明确的信息：\n' +
        memoryBlocks.join('\n\n'),
    )
  }

  // 2. 注入已连入的「SKILL 引用」指南
  for (const t of tools) {
    if (t.toolKind !== 'skill-ref' || !Array.isArray(t.skillIds) || t.skillIds.length === 0) continue
    for (const sid of t.skillIds) {
      try {
        const detail = getSkillDetail(String(sid), t.skillsDir?.trim() || undefined)
        if (detail.skillMd.trim()) {
          sections.push(`【SKILL 规范 · ${detail.meta.name}】\n${detail.skillMd.trim().slice(0, 8000)}`)
        }
      } catch {
        /* ignore missing skill */
      }
    }
  }

  // 3. 注入已连入的「文本树」内容
  for (const t of tools) {
    if (t.toolKind !== 'text-tree' || typeof t.treeJson !== 'string' || !t.treeJson.trim()) continue
    try {
      const parsed = JSON.parse(t.treeJson) as Array<{
        title?: string
        content?: string
        locked?: boolean
        children?: unknown[]
      }>
      if (Array.isArray(parsed) && parsed.length > 0) {
        const lines: string[] = []
        const walk = (arr: typeof parsed, depth: number) => {
          for (const node of arr) {
            const pad = '  '.repeat(depth)
            const lock = node.locked ? ' [已锁定]' : ''
            const body = String(node.content ?? '').trim()
            lines.push(`${pad}- ${node.title || '未命名'}${lock}${body ? `：${body.slice(0, 200)}` : ''}`)
            if (Array.isArray(node.children) && node.children.length > 0) {
              walk(node.children as typeof parsed, depth + 1)
            }
          }
        }
        walk(parsed, 0)
        sections.push(`【文本树 · ${t.name || '文本树'}】\n${lines.join('\n')}`)
      }
    } catch {
      /* ignore */
    }
  }

  // 4. 注入分镜上下文
  if (req.storyboard) {
    const sbParts: string[] = []
    if (req.storyboard.prompt?.trim()) sbParts.push(`分镜提示词：${req.storyboard.prompt.trim()}`)
    if (req.storyboard.script?.trim()) sbParts.push(`原始文案：${req.storyboard.script.trim()}`)
    if (Array.isArray(req.storyboard.items) && req.storyboard.items.length > 0) {
      const shotSummary = req.storyboard.items
        .map((s, i) => `  ${i + 1}. ${s.name || '未命名'}：${(s.desc || '').slice(0, 120)}`)
        .join('\n')
      sbParts.push(`当前分镜列表（共 ${req.storyboard.items.length} 条）：\n${shotSummary}`)
    }
    if (sbParts.length > 0) sections.push(`【分镜上下文】\n${sbParts.join('\n')}`)
  }

  // 5. 注入文本附件
  const textAtts = (req.attachments ?? []).filter((a) => a.kind !== 'image' && a.textContent)
  for (const att of textAtts) {
    sections.push(`【附件 · ${att.name}】\n${String(att.textContent).slice(0, 12_000)}`)
  }

  return sections.join('\n\n')
}

/** 从回复文本中自动提取交互式选项提问卡片（支持 ```agent-options JSON 块或标准 Markdown 选项列表） */
export function extractQuestionCardFromReply(reply: string): {
  cleanReply: string
  questionCard?: AgentQuestionCard
} {
  const raw = (reply ?? '').trim()
  if (!raw) return { cleanReply: raw }

  // 1. 优先识别显式 ```agent-options JSON 代码块
  const fenceMatch = /```agent-options\s*\r?\n([\s\S]*?)\r?\n```/i.exec(raw)
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1]) as Partial<AgentQuestionCard>
      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
        const cleanReply = raw.replace(fenceMatch[0], '').trim() || '请选择你的偏好：'
        return {
          cleanReply,
          questionCard: {
            ...(parsed.title ? { title: String(parsed.title) } : {}),
            questions: parsed.questions.map((q, qi) => ({
              id: q.id || `q-${qi + 1}`,
              question: String(q.question || '').trim(),
              multiSelect: q.multiSelect === true,
              allowCustom: q.allowCustom !== false,
              options: Array.isArray(q.options)
                ? q.options.map((o) => ({
                    label: String(o.label || '').trim(),
                    ...(o.description ? { description: String(o.description).trim() } : {}),
                    ...(o.recommended ? { recommended: true } : {}),
                  }))
                : [],
            })),
          },
        }
      }
    } catch {
      /* fall through to markdown parser */
    }
  }

  // 2. 自动识别 Markdown 提问 + 选项列表（如 Antigravity ACP 输出的 "- [1] (Recommended) ..."）
  const lines = raw.split(/\r?\n/)
  const optionLineRe =
    /^\s*(?:[-*+]\s+)?(?:\[\d+\]|\d+[.)、]|[A-Da-d][.)、])\s+(.+)$/

  const questions: AgentQuestionCard['questions'] = []
  const consumedIndices = new Set<number>()

  let i = 0
  while (i < lines.length) {
    const trimmed = lines[i].trim()
    const cleanQ = trimmed
      .replace(/^#{1,6}\s+/, '')
      .replace(/^\d+[.)、]\s+/, '')
      .replace(/^\*\*(.+)\*\*$/, '$1')
      .trim()

    // 匹配问题行：以 ? / ？ 结尾，或包含「请选择」「你希望」且紧跟选项行
    const looksLikeQuestion =
      cleanQ.length >= 3 &&
      cleanQ.length <= 160 &&
      !optionLineRe.test(lines[i]) &&
      (/[?？]$/.test(cleanQ) || /(请选择|你希望|想选哪|倾向哪|目标受众|产出哪些)/.test(cleanQ))

    if (looksLikeQuestion) {
      let j = i + 1
      while (j < lines.length && lines[j].trim() === '') j++
      const opts: Array<{ label: string; description?: string; recommended?: boolean }> = []
      const optIndices: number[] = []
      while (j < lines.length) {
        const line = lines[j]
        if (line.trim() === '') {
          // 允许选项间有一个空行，如果下一行仍是选项则继续
          if (j + 1 < lines.length && optionLineRe.test(lines[j + 1])) {
            j++
            continue
          }
          break
        }
        const m = optionLineRe.exec(line)
        if (!m) break
        let body = m[1].trim()
        let recommended = false
        if (/^(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])\s*/i.test(body)) {
          recommended = true
          body = body.replace(/^(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])\s*/i, '').trim()
        } else if (/\s*(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])$/i.test(body)) {
          recommended = true
          body = body.replace(/\s*(?:\(Recommended\)|（推荐）|【推荐】|\[推荐\])$/i, '').trim()
        }
        body = body.replace(/^\*\*(.+?)\*\*(.*)$/, '$1$2').trim()

        let label = body
        let description: string | undefined
        const parenMatch = /^(.+?)[（(]([^）)]{4,})[）)]$/.exec(body)
        const colonMatch = /^([^：:]{2,32})[：:]\s*(.{4,})$/.exec(body)
        if (parenMatch) {
          label = parenMatch[1].trim()
          description = parenMatch[2].trim()
        } else if (colonMatch) {
          label = colonMatch[1].trim()
          description = colonMatch[2].trim()
        }
        if (label) {
          opts.push({
            label,
            ...(description ? { description } : {}),
            ...(recommended ? { recommended: true } : {}),
          })
          optIndices.push(j)
        }
        j++
      }

      if (opts.length >= 2) {
        const multiSelect = /(哪些|多选|可多选|select all|multiple)/i.test(cleanQ)
        questions.push({
          id: `q-${questions.length + 1}`,
          question: cleanQ,
          multiSelect,
          allowCustom: true,
          options: opts,
        })
        consumedIndices.add(i)
        for (const idx of optIndices) consumedIndices.add(idx)
        i = j
        continue
      }
    }
    i++
  }

  if (questions.length === 0) {
    return { cleanReply: raw }
  }

  const remainingLines = lines.filter((_, idx) => !consumedIndices.has(idx))
  const cleanReply = remainingLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return {
    cleanReply: cleanReply || '请从下方选项中选择你的偏好：',
    questionCard: { questions },
  }
}

function resolveImageForVisionHelper(rawUrl: string): string {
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

function inferMultimodalKind(val: string, portType: string): 'image' | 'video' | 'audio' | 'text' {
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

function buildMultimodalPayload(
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

  const hasVideoReader = boundTools.some((t) => t.toolKind === 'video-read')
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

function collectStepMultimodalInputs(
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
    const promptKeys = Object.keys(resolvedInputs).filter((k) => k.startsWith('prompt#'))
    if (promptKeys.length > 0) {
      metaList = promptKeys.map((k, idx) => ({ inputKey: k, label: `输入 ${idx + 1}`, portType: 'ANY' }))
    } else if ((resolvedInputs.prompt ?? '').trim()) {
      metaList = [{ inputKey: 'prompt', label: '任务输入', portType: 'TEXT' }]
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

export async function runChatAgentTurn(
  req: ChatAgentTurnRequest,
  callbacks: {
    onProgress?: (logText: string) => void
    onWidgetSync?: (patches: Array<{ nodeId: string; key: string; value: string }>) => void
    abortSignal?: AbortSignal
  } = {},
): Promise<ChatAgentTurnResult> {
  const userMessage = (req.message ?? '').trim()
  if (!userMessage) throw new Error('请输入对话内容')
  const boundTools = Array.isArray(req.boundTools) ? req.boundTools : []
  const hasPriorAssistant =
    Array.isArray(req.history) && req.history.some((m) => m.role === 'assistant' && m.content.trim())
  const rawUpstream = Array.isArray(req.upstreamInputs) ? req.upstreamInputs : []
  const upstreamMm =
    rawUpstream.length > 0
      ? buildMultimodalPayload(rawUpstream, boundTools, req.upstreamInjectedInHistory ? '' : userMessage)
      : { prompt: userMessage, userImages: [], userVideos: [] }
  // 上游输入已在会话消息列表开头注入时，本轮不再重复拼接上游文本，也不在后续轮次重复发送图片
  const effectiveUserPrompt = req.upstreamInjectedInHistory ? userMessage : upstreamMm.prompt || userMessage
  const effectiveUserImages = req.upstreamInjectedInHistory && hasPriorAssistant ? [] : upstreamMm.userImages
  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先选择执行模型')
  if (mc.modelProtocol === 'local-cli') {
    throw new Error('智能体 ReAct 对话需要支持工具调用的在线 API 模型或 ACP Agent，请在模型下拉框中选择')
  }
  if (mc.modelProtocol === 'acp') {
    const acp = parseAcpConfig(mc.acpConfig ?? '')
    if (!acp) throw new Error('所选 ACP Agent 缺少配置')
    const maxStepsAcp =
      typeof req.maxSteps === 'number' && Number.isFinite(req.maxSteps) && req.maxSteps >= 2
        ? Math.min(500, Math.round(req.maxSteps))
        : 200
    const acpStep: PlanStep = {
      id: req.nodeId || 'chat-agent',
      type: 'chat-agent',
      title: req.nodeTitle || '智能体',
      executor: 'auto',
      inputs: {},
      params: {
        model: mc.model,
        modelProvider: mc.modelProvider || 'acp',
        modelProtocol: 'acp',
      },
    }
    const acpRunId = `acp-chat-${Date.now().toString(36)}`
    const runner = new ChatAgentRunner(
      {
        runId: acpRunId,
        step: acpStep,
        resolvedInputs: {},
        model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
        userPrompt: effectiveUserPrompt,
        ...(effectiveUserImages.length > 0 ? { userImages: effectiveUserImages } : {}),
        ...(upstreamMm.userVideos.length > 0 ? { userVideos: upstreamMm.userVideos } : {}),
        boundTools,
        maxSteps: maxStepsAcp,
        abortSignal: callbacks.abortSignal,
        runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
        onStreamText: callbacks.onProgress,
        onStepOutputs: (outputs) => {
          const raw = outputs.__SYNC_WIDGETS__
          if (raw && callbacks.onWidgetSync) {
            try {
              const patches = JSON.parse(raw) as Array<{
                nodeId: string
                key: string
                value: string
              }>
              if (Array.isArray(patches)) callbacks.onWidgetSync(patches)
            } catch {
              /* ignore */
            }
          }
        },
      },
      {
        history: Array.isArray(req.history) ? req.history : [],
        summary: req.summary,
        attachments: Array.isArray(req.attachments) ? req.attachments : undefined,
        storyboard: req.storyboard,
        canvasStoryboard: req.canvasStoryboard,
      },
    )

    const { reply: rawReply } = await runner.executeWithAcp(
      (prompt) =>
        runAcpPrompt({
          acp,
          prompt,
          onStreamText: (txt) => callbacks.onProgress?.(`ACP 响应中（已接收 ${txt.length} 字）…`),
        }),
      callbacks.abortSignal,
    )
    const toolQuestionCard = runner.getQuestionCard()
    if (toolQuestionCard) {
      return {
        reply: rawReply,
        stepsLog: runner.getStepLog(),
        widgetPatches: runner.getWidgetPatches(),
        questionCard: toolQuestionCard,
      }
    }
    const { cleanReply, questionCard } = extractQuestionCardFromReply(rawReply)
    return {
      reply: cleanReply,
      stepsLog: runner.getStepLog(),
      widgetPatches: runner.getWidgetPatches(),
      ...(questionCard ? { questionCard } : {}),
    }
  }

  const maxSteps =
    typeof req.maxSteps === 'number' && Number.isFinite(req.maxSteps) && req.maxSteps >= 2
      ? Math.min(500, Math.round(req.maxSteps))
      : 200

  const syntheticStep: PlanStep = {
    id: req.nodeId || 'chat-agent',
    type: 'chat-agent',
    title: req.nodeTitle || '智能体',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      maxSteps,
      ...(req.requireJsonOutput ? { __requireJsonOutput: true } : {}),
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
    },
  }

  const cfg = getApiConfig(syntheticStep)
  if (!cfg) {
    throw new Error('所选模型未配置 API Key，请先在「设置 → 密钥」中配置')
  }

  const runId = `chat-${Date.now().toString(36)}`
  const model = buildLanguageModel(
    cfg,
    mc.model,
    mc.modelProvider || 'custom',
    runId,
    syntheticStep.id,
  )

  const sessionId = req.sessionId?.trim() || ''
  let effectiveHistory: ChatTurnMessage[] = Array.isArray(req.history) ? req.history : []
  let effectiveSummary: string | undefined = req.summary
  let effectiveResetHistory = Boolean(req.resetSessionHistory)
  let compactedState: { summary: string; keptCount: number } | undefined

  // 使用 Pi 官方默认压缩判定：contextTokens > contextWindow - reserveTokens (16384)
  const piSessionMsgs = sessionId && !effectiveResetHistory ? getOrCreatePiAgent(sessionId).state.messages : []
  const contextTokens =
    piSessionMsgs.length > 0
      ? estimatePiContextTokens(piSessionMsgs)
      : Math.ceil(effectiveHistory.reduce((acc, m) => acc + (m.content?.length ?? 0), 0) / 4)
  const sourceTurns =
    piSessionMsgs.length > 0 ? piMessagesToPlainTurns(piSessionMsgs) : effectiveHistory
  if (shouldCompactPiContext(contextTokens, model.model.contextWindow, PI_DEFAULT_COMPACTION_SETTINGS)) {
    callbacks.onProgress?.('[上下文] 历史对话较长，正在自动压缩较早记录…')
    try {
      const comp = await compactChatHistory({
        model,
        previousSummary: effectiveSummary,
        messages: sourceTurns,
      })
      effectiveSummary = comp.summary
      effectiveHistory = comp.keptMessages
      effectiveResetHistory = true
      compactedState = { summary: comp.summary, keptCount: comp.keptMessages.length }
      if (sessionId) {
        const keptPi = await toPiMessages({ messages: comp.keptMessages }, model)
        replacePiSessionMessages(sessionId, keptPi, {
          nodeId: req.nodeId,
          title: req.sessionTitle,
          summary: comp.summary,
        })
      }
    } catch {
      // 压缩失败时保留最近 4 条继续执行
      effectiveHistory = effectiveHistory.slice(-4)
      effectiveResetHistory = true
    }
  }

  const runOnce = async (hist: ChatTurnMessage[], sum?: string, resetHist = effectiveResetHistory) => {
    const runner = new ChatAgentRunner(
      {
        step: syntheticStep,
        resolvedInputs: {},
        runId,
        model,
        maxSteps,
        userPrompt: effectiveUserPrompt,
        ...(effectiveUserImages.length > 0 ? { userImages: effectiveUserImages } : {}),
        ...(upstreamMm.userVideos.length > 0 ? { userVideos: upstreamMm.userVideos } : {}),
        boundTools,
        runSubStep: (subStep, subInputs, subRunId) => runAutoExecutor(subStep, subInputs, subRunId),
        onStreamText: callbacks.onProgress,
        abortSignal: callbacks.abortSignal,
        onStepOutputs: (outputs) => {
          if (outputs.__SYNC_WIDGETS__ && callbacks.onWidgetSync) {
            try {
              const patches = JSON.parse(outputs.__SYNC_WIDGETS__) as Array<{
                nodeId: string
                key: string
                value: string
              }>
              if (Array.isArray(patches)) callbacks.onWidgetSync(patches)
            } catch {
              /* ignore */
            }
          }
        },
      },
      {
        sessionId: sessionId || undefined,
        sessionTitle: req.sessionTitle,
        resetSessionHistory: resetHist,
        history: hist,
        summary: sum,
        attachments: Array.isArray(req.attachments) ? req.attachments : undefined,
        storyboard: req.storyboard,
        canvasStoryboard: req.canvasStoryboard,
      },
    )
    const res = await runner.execute()
    const rawReply = res.outputs?.TEXT ?? res.outputs?.OUT ?? ''
    const toolQuestionCard = runner.getQuestionCard()
    if (toolQuestionCard) {
      return {
        reply: rawReply,
        stepsLog: runner.getStepLog(),
        widgetPatches: runner.getWidgetPatches(),
        questionCard: toolQuestionCard,
        ...(compactedState ? { compactedState } : {}),
      }
    }
    const { cleanReply, questionCard } = extractQuestionCardFromReply(rawReply)
    return {
      reply: cleanReply,
      stepsLog: runner.getStepLog(),
      widgetPatches: runner.getWidgetPatches(),
      ...(questionCard ? { questionCard } : {}),
      ...(compactedState ? { compactedState } : {}),
    }
  }

  try {
    return await runOnce(effectiveHistory, effectiveSummary)
  } catch (err) {
    // 第三层兜底：若仍触发上下文超限错误，自动强制压缩历史后重试一次
    if (!callbacks.abortSignal?.aborted && isContextOverflowError(err) && effectiveHistory.length > 0) {
      callbacks.onProgress?.('[上下文] 检测到上下文超限，正在自动压缩历史并重试…')
      try {
        const comp = await compactChatHistory({
          model,
          previousSummary: effectiveSummary,
          messages: effectiveHistory,
        })
        effectiveSummary = comp.summary
        effectiveHistory = comp.keptMessages.slice(-2)
        compactedState = { summary: comp.summary, keptCount: effectiveHistory.length }
      } catch {
        effectiveHistory = effectiveHistory.slice(-2)
      }
      return await runOnce(effectiveHistory, effectiveSummary, true)
    }
    throw err
  }
}

export async function previewAgentSystemPrompt(req: {
  targetKind?: string
  nodeId?: string
  nodeTitle?: string
  boundTools?: AgentToolRecord[]
  requireJsonOutput?: boolean
}): Promise<{ systemPrompt: string }> {
  const kind = (req.targetKind ?? 'chat-agent').trim() || 'chat-agent'
  const syntheticStep: PlanStep = {
    id: req.nodeId || kind,
    type: kind,
    title: req.nodeTitle || (kind === 'chat-agent' ? '智能体' : 'ReAct'),
    executor: 'auto',
    inputs: {},
    params: {
      ...(req.requireJsonOutput ? { __requireJsonOutput: true } : {}),
    },
  }
  const tools = (Array.isArray(req.boundTools) ? req.boundTools : []).filter(
    (t) => t.toolKind !== 'system-prompt',
  )
  const baseCtx = {
    step: syntheticStep,
    resolvedInputs: {},
    runId: `sys-preview-${Date.now().toString(36)}`,
    model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
    maxSteps: 20,
    userPrompt: '',
    boundTools: tools,
    runSubStep: async () => ({ handled: false }),
  }

  const runner =
    kind === 'chat-agent'
      ? new ChatAgentRunner(baseCtx, { history: [] })
      : new ReactAgentRunner(baseCtx)
  const systemPrompt = await runner.previewDefaultSystemPrompt()
  return { systemPrompt }
}

export interface CompactChatRequest {
  sessionId?: string
  previousSummary?: string
  messages: ChatTurnMessage[]
  modelConfig: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
  }
}

export async function runCompactChatHistory(req: CompactChatRequest) {
  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先选择执行模型')
  const syntheticStep: PlanStep = {
    id: 'chat-compact',
    type: 'text-to-text',
    title: '压缩对话记录',
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
    },
  }
  const cfg = getApiConfig(syntheticStep)
  if (!cfg) throw new Error('所选模型未配置 API Key，请先在「设置 → 密钥」中配置')
  const model = buildLanguageModel(
    cfg,
    mc.model,
    mc.modelProvider || 'custom',
    `compact-${Date.now().toString(36)}`,
    'chat-compact',
  )
  const sid = req.sessionId?.trim() || ''
  const piMsgs = sid ? getOrCreatePiAgent(sid).state.messages : []
  const turnsToCompact =
    piMsgs.length > 0
      ? piMessagesToPlainTurns(piMsgs)
      : Array.isArray(req.messages)
        ? req.messages
        : []
  const result = await compactChatHistory({
    model,
    previousSummary: req.previousSummary,
    messages: turnsToCompact,
  })
  if (sid) {
    const keptPi = await toPiMessages({ messages: result.keptMessages }, model)
    replacePiSessionMessages(sid, keptPi, { summary: result.summary })
  }
  return result
}

export interface TranslateSkillRequest {
  skillId: string
  dir?: string
  modelConfig?: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
    acpConfig?: string
  }
}

const SKILL_TRANSLATE_SYSTEM_PROMPT = `你是专业的技术文档翻译，精通英文到简体中文的翻译。
你的任务是把一个 skill（AI 技能）的元信息和正文翻译成简体中文。

规则：
- name_cn：翻译为简洁、准确的中文短语，保留原语义
- description_cn：翻译为通顺的中文描述
- content_cn：整篇正文（不含顶部的 --- frontmatter --- 块）翻译为中文，保留所有 Markdown 结构、标题层级、代码块、列表、表格、链接等；代码块内的代码保持原样，仅可翻译注释
- 如果内容本身已经是简体中文，将 already_chinese 设为 true，其余标签留空

请严格按以下 XML 标签格式输出，不要添加任何多余解释：
<already_chinese>false</already_chinese>
<name_cn>中文名称</name_cn>
<description_cn>中文简介</description_cn>
<content_cn>
翻译后的完整 Markdown 正文
</content_cn>`

function extractXmlTag(text: string, tag: string): string | null {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const m = text.match(re)
  if (!m) return null
  const val = m[1].trim()
  return val ? val : null
}

export async function runTranslateSkill(req: TranslateSkillRequest): Promise<{
  translation: SkillTranslation | null
  alreadyChinese: boolean
}> {
  const skillId = (req.skillId ?? '').trim()
  if (!skillId) throw new Error('缺少 Skill ID')

  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先选择翻译使用的文本模型')

  const detail = getSkillDetail(skillId, req.dir)
  const rawMd = detail.skillMd.trim()
  if (!rawMd) throw new Error('SKILL.md 内容为空，无法翻译')

  const syntheticStep: PlanStep = {
    id: 'skill-translate',
    type: 'text-to-text',
    title: `翻译 Skill: ${detail.meta.name}`,
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
    },
  }

  let rawOutput = ''
  if (mc.modelProtocol === 'local-cli' && mc.cliConfig) {
    const cliCfg = JSON.parse(mc.cliConfig) as CliConfig
    const out = await runCliPrompt({
      cli: cliCfg,
      model: mc.model,
      prompt: `${SKILL_TRANSLATE_SYSTEM_PROMPT}\n\n---\n\n${rawMd}`,
    })
    rawOutput = out.text
  } else if (mc.modelProtocol === 'acp' && mc.acpConfig) {
    const acpCfg = JSON.parse(mc.acpConfig) as AcpConfig
    const out = await runAcpPrompt({
      acp: acpCfg,
      model: mc.model,
      prompt: `${SKILL_TRANSLATE_SYSTEM_PROMPT}\n\n---\n\n${rawMd}`,
    })
    rawOutput = out.text
  } else {
    const cfg = getApiConfig(syntheticStep)
    if (!cfg) throw new Error(`所选模型（${mc.model}）未配置 API Key，请切换已配置密钥的模型或到「设置 → 密钥」中配置`)
    const model = buildLanguageModel(
      cfg,
      mc.model,
      mc.modelProvider || 'custom',
      `skill-translate-${Date.now().toString(36)}`,
      'skill-translate',
    )
    const { text } = await piCompleteText({
      bundle: model,
      system: SKILL_TRANSLATE_SYSTEM_PROMPT,
      prompt: rawMd,
      temperature: 0.2,
    })
    rawOutput = text
  }

  const trimmedOut = rawOutput.trim()
  if (!trimmedOut) throw new Error('模型返回为空，请重试')

  // 1. 优先解析 XML 标签（彻底规避长 Markdown 内含代码块/引号导致 JSON 解析失败）
  const alreadyFlag = extractXmlTag(trimmedOut, 'already_chinese')
  if (alreadyFlag && alreadyFlag.toLowerCase() === 'true') {
    return { translation: null, alreadyChinese: true }
  }

  let translation: SkillTranslation = {
    name_cn: extractXmlTag(trimmedOut, 'name_cn'),
    description_cn: extractXmlTag(trimmedOut, 'description_cn'),
    content_cn: extractXmlTag(trimmedOut, 'content_cn'),
  }

  // 2. 兼容模型返回 JSON 的情况
  if (!translation.name_cn && !translation.description_cn && !translation.content_cn) {
    const parsed = extractStrictJson(trimmedOut) as Record<string, unknown> | null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const pickStr = (v: unknown): string | null =>
        typeof v === 'string' && v.trim() ? v.trim() : null
      translation = {
        name_cn: pickStr(parsed.name_cn ?? parsed.name),
        description_cn: pickStr(parsed.description_cn ?? parsed.description),
        content_cn: pickStr(parsed.content_cn ?? parsed.content),
      }
    } else if (!trimmedOut.includes('<already_chinese>')) {
      // 3. 兜底：模型直接输出了译文 Markdown 正文
      translation = { name_cn: null, description_cn: null, content_cn: trimmedOut }
    }
  }

  const isEmpty = !translation.name_cn && !translation.description_cn && !translation.content_cn
  if (isEmpty) {
    return { translation: null, alreadyChinese: true }
  }

  mergeSkillStructured(skillId, translation as Record<string, unknown>, req.dir)
  return { translation, alreadyChinese: false }
}
