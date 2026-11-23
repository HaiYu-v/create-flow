import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { generateText, hasToolCall, stepCountIs, streamText, tool } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { z } from 'zod'
import type { CliConfig } from '../src/types/model'
import type { PlanStep } from '../src/types/plan'
import { runCliPrompt } from './cliRunner'
import { resolveCredential } from './credentials'
import { cacheGeneratedMedia, resolveCachedMediaLocalPath, resolveMediaDir } from './mediaCache'
import { synthesizeEdgeTts, synthesizeOpenAiTts } from './ttsRunner'
import { composeStoryboardVideo } from './videoComposer'
import { renderVideoEditorProject } from './videoEditorRenderer'
import { parseEditorProject } from '../src/types/videoEditor'
import { isPublishNodeKind, PUBLISH_PLATFORM_MAP } from '../src/data/publishPlatforms'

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

function expandHome(inputPath: string): string {
  const trimmed = inputPath.trim() || '~/CreateFlow'
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(homedir(), trimmed.slice(2))
  }
  return resolve(trimmed)
}

function formatFileName(naming: string, ext: string): string {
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
  const base = (naming.trim() || '{date}-{index}')
    .replaceAll('{date}', date)
    .replaceAll('{time}', time)
    .replaceAll('{index}', String(Math.floor(Math.random() * 900 + 100)))
    .replace(/[<>:"/\\|?*]+/g, '_')
  return base.endsWith(`.${ext}`) ? base : `${base}.${ext}`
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
  const customFetch = makeProviderFetch(cfg.baseUrl, runId, `${runId}-${stepId}`)
  if (cfg.protocol === 'anthropic-messages') {
    const anthropic = createAnthropic({
      baseURL: cfg.baseUrl.endsWith('/v1') ? cfg.baseUrl : `${cfg.baseUrl}/v1`,
      apiKey: cfg.apiKey,
      fetch: customFetch,
    })
    return anthropic(modelId)
  }
  if (cfg.protocol === 'gemini') {
    const google = createGoogleGenerativeAI({
      baseURL: cfg.baseUrl,
      apiKey: cfg.apiKey,
      fetch: customFetch,
    })
    return google(modelId)
  }
  if (cfg.protocol === 'openai-responses') {
    const openai = createOpenAI({
      baseURL: cfg.baseUrl,
      apiKey: cfg.apiKey,
      fetch: customFetch,
    })
    return openai.responses(modelId)
  }
  const compat = createOpenAICompatible({
    name: providerName || 'custom',
    baseURL: cfg.baseUrl,
    apiKey: cfg.apiKey,
    fetch: customFetch,
  })
  return compat.chatModel(modelId)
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

async function callAiText(
  prompt: string,
  imageUrl: string | undefined,
  step: PlanStep,
  runId: string,
  onStreamText?: (fullText: string) => void,
): Promise<AutoExecuteResult> {
  if (paramStr(step, 'modelProtocol') === 'local-cli') {
    const cli = parseCliConfig(paramStr(step, 'cliConfig'))
    if (!cli) {
      throw new Error(`节点「${step.title}」缺少本地 CLI 配置`)
    }
    const finalPrompt = imageUrl ? `${prompt}\n\n[参考图片]: ${imageUrl}` : prompt
    const rawTimeout = step.params?.timeoutMs
    const timeoutMs =
      rawTimeout !== undefined && Number.isFinite(Number(rawTimeout))
        ? Math.max(0, Number(rawTimeout))
        : undefined
    const res = await runCliPrompt({ cli, prompt: finalPrompt, onStreamText, timeoutMs })
    return {
      handled: true,
      outputs: { TEXT: res.text },
      previewText: res.text,
      logMessage: `本地 CLI (${res.commandLabel}) 生成了 ${res.text.length} 字`,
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
  const maxOutputTokens = Number(step.params?.length) || 512
  const temperature = Number(step.params?.temperature ?? 0.7)
  const model = buildLanguageModel(
    cfg,
    modelId,
    paramStr(step, 'modelProvider', 'custom'),
    runId,
    step.id,
  )

  const result = imageUrl
    ? streamText({
        model,
        maxOutputTokens,
        temperature,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image', image: imageUrl },
            ],
          },
        ],
      })
    : streamText({
        model,
        maxOutputTokens,
        temperature,
        prompt,
      })

  let text = ''
  let reasoning = ''
  let lastEmit = 0

  const emitPreview = (force = false) => {
    if (!onStreamText) return
    const now = Date.now()
    if (!force && now - lastEmit < 40) return
    lastEmit = now
    if (text) {
      onStreamText(text)
    } else if (reasoning) {
      onStreamText(`> 思考中…\n\n${reasoning}`)
    }
  }

  for await (const rawPart of result.fullStream) {
    const part = rawPart as { type: string; text?: string; delta?: string; error?: unknown }
    if (part.type === 'text-delta') {
      const chunk = part.text ?? part.delta ?? ''
      if (chunk) {
        text += chunk
        emitPreview()
      }
    } else if (part.type === 'reasoning-delta') {
      const chunk = part.text ?? part.delta ?? ''
      if (chunk) {
        reasoning += chunk
        emitPreview()
      }
    } else if (part.type === 'error') {
      const err = part.error
      throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : JSON.stringify(err))
    }
  }

  const finishReason = await result.finishReason

  if (!text.trim()) {
    if (reasoning.trim()) {
      text = `> 提示：模型在思考阶段耗尽了字数上限（${maxOutputTokens}），未输出正文。请调大该节点的「字数上限」后重试。\n\n${reasoning}`
      emitPreview(true)
      return {
        handled: true,
        outputs: { TEXT: text },
        previewText: text,
        logMessage: `模型思考耗尽字数上限 (${maxOutputTokens}, finishReason=${finishReason})`,
      }
    }
    throw new Error(`模型返回空内容 (model=${modelId}, finishReason=${finishReason})`)
  }

  emitPreview(true)
  return {
    handled: true,
    outputs: { TEXT: text },
    previewText: text,
    logMessage: `Vercel AI SDK (${modelId}) 流式生成了 ${text.length} 字`,
  }
}

async function sourceToImageBlob(src: string): Promise<{ blob: Blob; filename: string } | null> {
  if (!src) return null
  if (src.startsWith('data:')) {
    const match = src.match(/^data:([^;]+);base64,(.+)$/)
    if (!match) return null
    const mime = match[1]
    const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png'
    const buf = Buffer.from(match[2], 'base64')
    return { blob: new Blob([buf], { type: mime }), filename: `ref.${ext}` }
  }
  if (src.startsWith('http://') || src.startsWith('https://')) {
    const resp = await fetch(src)
    if (!resp.ok) return null
    const mime = resp.headers.get('content-type')?.split(';')[0].trim() || 'image/png'
    const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png'
    const arr = await resp.arrayBuffer()
    return { blob: new Blob([arr], { type: mime }), filename: `ref.${ext}` }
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
  const ratio = paramStr(step, 'aspectRatio', '1:1')
  const clarity = paramStr(step, 'clarity', '1K')
  const size =
    ratio === '16:9' || ratio === '3:2' || ratio === '4:3'
      ? '1536x1024'
      : ratio === '9:16' || ratio === '2:3' || ratio === '3:4'
        ? '1024x1536'
        : '1024x1024'

  const fetcher = makeProviderFetch(cfg.baseUrl, runId, `${runId}-${step.id}`)
  const uniqueRefs = Array.from(new Set(refImages.map((s) => s.trim()).filter(Boolean)))

  let resp: Response | null = null

  if (uniqueRefs.length > 0) {
    const blobs = (await Promise.all(uniqueRefs.map((src) => sourceToImageBlob(src)))).filter(
      (b): b is NonNullable<typeof b> => b !== null,
    )
    if (blobs.length > 0) {
      const form = new FormData()
      form.append('model', model)
      form.append('prompt', prompt)
      form.append('size', size)
      form.append('n', '1')
      if (clarity === '2K' || clarity === '4K') {
        form.append('quality', 'high')
      }
      if (step.params?.transparent === true) {
        form.append('background', 'transparent')
      }
      const fieldName = blobs.length > 1 ? 'image[]' : 'image'
      blobs.forEach((b, idx) => {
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
        resp = editResp
      }
    }
  }

  if (!resp) {
    const payload: Record<string, unknown> = {
      model,
      prompt,
      size,
      n: 1,
    }
    if (clarity === '2K' || clarity === '4K') {
      payload.quality = 'high'
    }
    if (step.params?.transparent === true) {
      payload.background = 'transparent'
    }
    if (uniqueRefs.length > 0) {
      payload.image_urls = uniqueRefs
    }

    resp = await fetcher(`${cfg.baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(payload),
    })
  }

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

  const imageUrl = await cacheGeneratedMedia({
    kind: 'image',
    source: rawImageUrl,
    prompt,
    model,
    nodeTitle: step.title,
  })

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
  // Local CLI mode for storyboard text generation
  if (paramStr(textStep, 'modelProtocol') === 'local-cli') {
    const cli = parseCliConfig(paramStr(textStep, 'cliConfig'))
    if (!cli) {
      throw new Error('分镜文本模型缺少本地 CLI 配置')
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
    const res = await runCliPrompt({ cli, prompt: cliPrompt })
    const generated = parseStoryboardJsonArray(res.text)
    if (generated.length === 0) {
      throw new Error(`本地 CLI（${res.commandLabel}）未返回有效的分镜 JSON 数组`)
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

  const result = await generateText({
    model,
    system: systemPrompt,
    prompt: `请根据以下文案拆解并完善分镜表：\n\n${script}`,
    tools,
    temperature: 0.7,
    maxOutputTokens: 4096,
    stopWhen: [stepCountIs(30), hasToolCall('finish_storyboard')],
  })

  if (mutated) {
    return {
      rows: working,
      note: `ReAct ${result.steps.length} 步拆解完成`,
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
    `分镜 ReAct 未生成任何分镜（model=${textModelId}，steps=${result.steps.length}）`,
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
      const text = String(step.params?.text ?? '')
      return { handled: true, outputs: { TEXT: text }, previewText: text }
    }

    case 'image-input': {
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
      let video = resolvedInputs.video
      let audio = resolvedInputs.audio
      let text = resolvedInputs.text
      const unified = resolvedInputs.in

      if (unified && !image && !video && !audio && !text) {
        const lower = unified.trim().toLowerCase()
        const cleanUrl = lower.split(/[?#]/)[0]
        if (
          lower.startsWith('data:video/') ||
          /\/api\/media\/vid-/i.test(lower) ||
          /\.(mp4|webm|mov|m4v)$/.test(cleanUrl)
        ) {
          video = unified
        } else if (
          lower.startsWith('data:audio/') ||
          /\/api\/media\/aud-/i.test(lower) ||
          /\.(mp3|wav|ogg|m4a|flac)$/.test(cleanUrl)
        ) {
          audio = unified
        } else if (
          lower.startsWith('data:image/') ||
          /\/api\/media\/ima-/i.test(lower) ||
          /\/api\/media\/img-/i.test(lower) ||
          /\.(png|jpg|jpeg|webp|gif|svg|bmp|avif)$/.test(cleanUrl)
        ) {
          image = unified
        } else {
          text = unified
        }
      }

      const passthrough = video || image || audio || text || unified || ''
      return {
        handled: true,
        outputs: {
          ...(passthrough ? { OUT: passthrough } : {}),
          ...(image ? { IMAGE: image } : {}),
          ...(video ? { VIDEO: video } : {}),
          ...(audio ? { AUDIO: audio } : {}),
          ...(text ? { TEXT: text } : {}),
        },
        previewUrl: image || undefined,
        previewText: text || undefined,
        logMessage: video
          ? '已更新视频预览'
          : image
            ? '已更新图片预览'
            : audio
              ? '已更新语音预览'
              : '已更新文本预览',
      }
    }

    case 'save-file': {
      const dir = expandHome(String(step.params?.directory ?? '~/CreateFlow'))
      const naming = String(step.params?.naming ?? '{date}-{index}')
      await mkdir(dir, { recursive: true })

      const image = resolvedInputs.image
      const video = resolvedInputs.video
      const audio = resolvedInputs.audio
      const text = resolvedInputs.text

      if (video) {
        if (video.startsWith('data:video/')) {
          const match = video.match(/^data:video\/([a-zA-Z0-9+.-]+);base64,(.+)$/)
          if (match) {
            const ext = match[1] === 'quicktime' ? 'mov' : match[1]
            const filePath = join(dir, formatFileName(naming, ext))
            await writeFile(filePath, Buffer.from(match[2], 'base64'))
            return {
              handled: true,
              outputs: { FILE: filePath },
              logMessage: `已保存视频到 ${filePath}`,
            }
          }
        } else if (/^https?:\/\//i.test(video)) {
          const resp = await fetch(video)
          if (resp.ok) {
            const arr = await resp.arrayBuffer()
            const filePath = join(dir, formatFileName(naming, 'mp4'))
            await writeFile(filePath, Buffer.from(arr))
            return {
              handled: true,
              outputs: { FILE: filePath },
              logMessage: `已保存视频到 ${filePath}`,
            }
          }
        }
      }

      if (audio) {
        if (audio.startsWith('data:audio/')) {
          const match = audio.match(/^data:audio\/([a-zA-Z0-9+.-]+);base64,(.+)$/)
          if (match) {
            const ext = match[1] === 'mpeg' ? 'mp3' : match[1]
            const filePath = join(dir, formatFileName(naming, ext))
            await writeFile(filePath, Buffer.from(match[2], 'base64'))
            return {
              handled: true,
              outputs: { FILE: filePath },
              logMessage: `已保存语音到 ${filePath}`,
            }
          }
        } else if (/^https?:\/\//i.test(audio)) {
          const resp = await fetch(audio)
          if (resp.ok) {
            const arr = await resp.arrayBuffer()
            const filePath = join(dir, formatFileName(naming, 'mp3'))
            await writeFile(filePath, Buffer.from(arr))
            return {
              handled: true,
              outputs: { FILE: filePath },
              logMessage: `已保存语音到 ${filePath}`,
            }
          }
        }
      }

      if (image && image.startsWith('data:image/')) {
        const match = image.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/)
        if (match) {
          const ext = match[1] === 'jpeg' ? 'jpg' : match[1]
          const filePath = join(dir, formatFileName(naming, ext))
          await writeFile(filePath, Buffer.from(match[2], 'base64'))
          return {
            handled: true,
            outputs: { FILE: filePath },
            logMessage: `已保存图片到 ${filePath}`,
          }
        }
      }

      const content = text ?? image ?? ''
      const filePath = join(dir, formatFileName(naming, 'txt'))
      await writeFile(filePath, content, 'utf-8')
      return {
        handled: true,
        outputs: { FILE: filePath },
        logMessage: `已保存文件到 ${filePath}`,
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

      // Phase 1: ReAct 循环生成并完善分镜文案（尊重每行各自的 lockText）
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
        const textStep: PlanStep = {
          ...step,
          params: {
            ...step.params,
            model: textModelId,
            modelProvider: paramStr(step, 'textModelProvider', paramStr(step, 'modelProvider')),
            modelProtocol: paramStr(step, 'textModelProtocol', paramStr(step, 'modelProtocol', 'openai-completions')),
            apiBaseUrl: paramStr(step, 'textApiBaseUrl', paramStr(step, 'apiBaseUrl')),
            apiKeyEnv: paramStr(step, 'textApiKeyEnv', paramStr(step, 'apiKeyEnv')),
            ...(paramStr(step, 'textCliConfig') ? { cliConfig: paramStr(step, 'textCliConfig') } : {}),
          },
        }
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
      }

      // Phase 2: 仅当开启「自动生图」开关时，才在分镜就绪后通过内循环生图组件并发出图（跳过每行 lockImage === true 的行）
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
            if (!loop) return null
            return { row, fullShotPrompt, loop }
          })
          .filter((task): task is NonNullable<typeof task> => task !== null)

        if (imageTasks.length === 0 && !unifiedLoop && Object.keys(shotLoops).length === 0) {
          noLoopWired = true
        }

        let cursor = 0
        const workerCount = Math.min(concurrency, imageTasks.length)
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (cursor < imageTasks.length) {
              const current = imageTasks[cursor++]
              if (!current) break
              const { row, fullShotPrompt, loop } = current
              try {
                const imgRes = await executeImageLoop(loop, fullShotPrompt, runId)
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

      // Phase 3: 仅当开启「自动语音」开关时，通过内循环语音组件并发合成每条分镜的字幕语音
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
            if (!loop) return null
            return { row, subtitle, loop }
          })
          .filter((task): task is NonNullable<typeof task> => task !== null)

        if (audioTasks.length === 0 && !unifiedAudioLoop && Object.keys(shotAudioLoops).length === 0) {
          noAudioLoopWired = true
        }

        let cursor = 0
        const workerCount = Math.min(concurrency, audioTasks.length)
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (cursor < audioTasks.length) {
              const current = audioTasks[cursor++]
              if (!current) break
              const { row, subtitle, loop } = current
              try {
                const audioRes = await executeAudioLoop(loop, subtitle, runId)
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
        noLoopWired ? '未连线内循环生图组件，跳过生图' : '',
        generatedCount > 0 ? `已输出 ${generatedCount} 张图片` : '',
        imageErrors.length > 0 ? `${imageErrors.length} 张生图失败` : '',
        noAudioLoopWired ? '未连线内循环语音组件，跳过语音' : '',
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
        },
        previewUrl: firstImage,
        previewText: textOut,
        logMessage:
          notes.length > 0
            ? `已完成 ${rows.length} 条分镜（${notes.join('，')}）`
            : `已完成 ${rows.length} 条分镜`,
      }
    }

    case 'news-fetch': {
      interface NewsRow {
        id: string
        name: string
        desc: string
        model?: string
        result: string
        lockPlan?: boolean
        lockResult?: boolean
      }

      const mainPrompt = resolvedInputs.prompt?.trim() ?? ''
      const itemsRaw = paramStr(step, 'items', '[]')
      let rows: NewsRow[] = []
      try {
        const parsed = JSON.parse(itemsRaw) as Array<Record<string, unknown>>
        if (Array.isArray(parsed)) {
          rows = parsed.map((item, idx) => ({
            id: String(item.id || `n${idx + 1}`),
            name: String(item.name ?? ''),
            desc: String(item.desc ?? ''),
            model: String(item.model ?? ''),
            result: String(item.result ?? ''),
            lockPlan: item.lockPlan === true,
            lockResult: item.lockResult === true,
          }))
        }
      } catch {
        rows = []
      }

      // Phase 1: 使用规划模型生成待抓取的资讯列表
      const rawTimeoutSec = Number(step.params?.timeoutSec)
      const timeoutMs =
        Number.isFinite(rawTimeoutSec) && rawTimeoutSec >= 0
          ? Math.round(rawTimeoutSec * 1000)
          : 300_000
      const allPlanLocked = rows.length > 0 && rows.every((r) => r.lockPlan === true)
      const planModelId = paramStr(step, 'planModel')
      let planNote = ''
      if (allPlanLocked) {
        planNote = '列表已全部锁定，跳过规划'
      } else if (!mainPrompt) {
        planNote = '未传入提示词，保留当前资讯列表'
      } else if (!planModelId) {
        planNote = '未选择列表规划模型，保留当前资讯列表'
      } else {
        const planStep: PlanStep = {
          ...step,
          params: {
            ...step.params,
            model: planModelId,
            length: 8192,
            temperature: 0.7,
            timeoutMs,
            modelProvider: paramStr(step, 'planModelProvider', paramStr(step, 'modelProvider')),
            modelProtocol: paramStr(step, 'planModelProtocol', paramStr(step, 'modelProtocol', 'openai-completions')),
            apiBaseUrl: paramStr(step, 'planApiBaseUrl', paramStr(step, 'apiBaseUrl')),
            apiKeyEnv: paramStr(step, 'planApiKeyEnv', paramStr(step, 'apiKeyEnv')),
            ...(paramStr(step, 'planCliConfig') ? { cliConfig: paramStr(step, 'planCliConfig') } : {}),
          },
        }
        const planPrompt = `你是一名专业的资讯编辑与信息检索规划师。请根据用户的需求，规划出需要抓取的资讯清单。

请严格只输出一个标准 JSON 数组（不要输出任何解释或多余文字），每个元素包含以下中文字段：
- "name": 资讯标题/主题名称（简明扼要，4-14字）
- "desc": 抓取要求与关注要点（说明需要重点收集的事实、数据、来源或维度）

用户需求：
${mainPrompt}`

        const planRes = await callAiText(planPrompt, undefined, planStep, runId)
        if (!planRes.handled) {
          throw new Error(planRes.reason || '列表规划模型未配置 API Key，无法生成资讯列表')
        }
        const generated = parseStoryboardJsonArray(planRes.outputs?.TEXT ?? '')
        if (generated.length === 0) {
          throw new Error(`列表规划模型（${planModelId}）未返回有效的资讯 JSON 数组`)
        }
        const count = Math.max(rows.length, generated.length)
        const merged: NewsRow[] = []
        for (let idx = 0; idx < count; idx += 1) {
          const existing = rows[idx]
          const g = generated[idx]
          if (existing?.lockPlan) {
            merged.push(existing)
          } else if (g) {
            merged.push({
              id: existing?.id || `n${Date.now().toString(36)}${idx + 1}`,
              name: String(g.name ?? `资讯 ${idx + 1}`),
              desc: String(g.desc ?? ''),
              model: existing?.model ?? '',
              result: existing?.lockResult ? existing.result : '',
              lockPlan: false,
              lockResult: existing?.lockResult === true,
            })
          }
        }
        rows = merged
        onStepOutputs?.({ ITEMS_JSON: JSON.stringify(rows) })
        planNote = `已规划 ${rows.length} 条资讯`
      }

      // Phase 2: 并发执行每条资讯抓取
      const autoFetch = step.params?.autoFetch !== false
      let fetchedCount = 0
      const fetchErrors: string[] = []
      if (autoFetch) {
        const concurrency = Math.max(1, Math.min(20, Number(step.params?.fetchConcurrency) || 5))
        let rowModelMap: Record<
          string,
          { provider: string; protocol: string; baseURL: string; apiKeyEnv: string; cliConfig?: string }
        > = {}
        const rowCfgRaw = paramStr(step, 'rowModelConfigs')
        if (rowCfgRaw) {
          try {
            rowModelMap = JSON.parse(rowCfgRaw)
          } catch {
            /* ignore */
          }
        }

        const tasks = rows
          .map((row) => {
            if (row.lockResult) return null
            const chosenModel = row.model?.trim() || paramStr(step, 'fetchModel')
            if (!chosenModel) return null
            const rowExtPrompt = resolvedInputs[`news-prompt-${row.id}`]?.trim() ?? ''
            if (!row.name.trim() && !row.desc.trim() && !rowExtPrompt) return null
            return { row, chosenModel, rowExtPrompt }
          })
          .filter((t): t is NonNullable<typeof t> => t !== null)

        let cursor = 0
        const workerCount = Math.min(concurrency, tasks.length)
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (cursor < tasks.length) {
              const current = tasks[cursor++]
              if (!current) break
              const { row, chosenModel, rowExtPrompt } = current
              const customOwner = rowModelMap[chosenModel]
              const fetchStep: PlanStep = {
                ...step,
                type: 'text-to-text',
                title: `${step.title} · ${row.name || row.id}`,
                params: {
                  model: chosenModel,
                  length: 4096,
                  temperature: 0.4,
                  timeoutMs,
                  modelProvider: customOwner?.provider || paramStr(step, 'fetchModelProvider', paramStr(step, 'modelProvider')),
                  modelProtocol: customOwner?.protocol || paramStr(step, 'fetchModelProtocol', paramStr(step, 'modelProtocol', 'openai-completions')),
                  apiBaseUrl: customOwner?.baseURL || paramStr(step, 'fetchApiBaseUrl', paramStr(step, 'apiBaseUrl')),
                  apiKeyEnv: customOwner?.apiKeyEnv || paramStr(step, 'fetchApiKeyEnv', paramStr(step, 'apiKeyEnv')),
                  ...(customOwner?.cliConfig
                    ? { cliConfig: customOwner.cliConfig }
                    : paramStr(step, 'fetchCliConfig')
                      ? { cliConfig: paramStr(step, 'fetchCliConfig') }
                      : {}),
                },
              }
              const itemPrompt = `你是一个静默执行并直接交付结果的抓取器。

【严格交付要求】
1. 只输出最终要交付的结果本身，严禁输出任何开场白、交付说明、执行步骤、状态汇报、解释或总结文字。
2. 若需交付文案/文字资讯：直接输出干净的分段文案，多段之间用空行分隔。
3. 若需交付图片、视频、音频、文档等文件：若可保存到本地，请统一保存到目录「${resolveMediaDir()}」中，然后只输出最终文件的本地绝对路径（每行一个，不要加编号、表格或说明）；否则只输出可直接访问的文件直链 URL（每行一个）。
4. 若同时包含文件与文案，先逐行输出文件路径/直链，空一行后再输出最终文案。

${mainPrompt ? `总体要求：${mainPrompt}\n` : ''}${rowExtPrompt ? `本条额外提示词：${rowExtPrompt}\n` : ''}资讯名称：${row.name}
资讯描述：${row.desc}`

              try {
                const res = await callAiText(itemPrompt, undefined, fetchStep, runId)
                if (res.handled && res.outputs?.TEXT) {
                  row.result = res.outputs.TEXT.trim()
                  fetchedCount += 1
                  onStepOutputs?.({
                    ITEMS_JSON: JSON.stringify(rows),
                    [`news-out-${row.id}`]: row.result,
                  })
                } else if (!res.handled) {
                  fetchErrors.push(`${row.name || row.id}：${res.reason || '未配置抓取模型 API Key'}`)
                }
              } catch (err) {
                fetchErrors.push(
                  `${row.name || row.id}：${err instanceof Error ? err.message : String(err)}`,
                )
              }
            }
          }),
        )

        if (fetchedCount === 0 && fetchErrors.length > 0) {
          throw new Error(`资讯抓取失败：${fetchErrors[0]}`)
        }
      }

      const perRowOutputs: Record<string, string> = {}
      for (const r of rows) {
        if (r.result) perRowOutputs[`news-out-${r.id}`] = r.result
      }
      const combinedText = rows
        .map((r, i) => {
          const body = r.result.trim() || r.desc.trim()
          return body ? `## ${i + 1}. ${r.name || `资讯 ${i + 1}`}\n\n${body}` : ''
        })
        .filter(Boolean)
        .join('\n\n---\n\n')

      const notes = [
        planNote,
        !autoFetch ? '未开启自动抓取' : '',
        fetchedCount > 0 ? `已抓取 ${fetchedCount} 条资讯` : '',
        fetchErrors.length > 0 ? `${fetchErrors.length} 条抓取失败` : '',
      ].filter(Boolean)

      return {
        handled: true,
        outputs: {
          TEXT: combinedText,
          ITEMS_JSON: JSON.stringify(rows),
          ...perRowOutputs,
        },
        previewText: combinedText,
        logMessage:
          notes.length > 0
            ? `已完成 ${rows.length} 条资讯（${notes.join('，')}）`
            : `已完成 ${rows.length} 条资讯`,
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
      for (const [k, v] of Object.entries(resolvedInputs)) {
        if ((k === 'images' || k.startsWith('images#')) && v.trim()) {
          refImages.push(v.trim())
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
      return callAiImage(resolvedInputs.prompt ?? '', step, runId, refImages)
    }

    default: {
      if (isPublishNodeKind(step.type)) {
        const platform = PUBLISH_PLATFORM_MAP[step.type]
        const agentModelId = paramStr(step, 'agentModel')
        const mediaPath = await resolveUploadFilePath(resolvedInputs.media)
        const coverPath = await resolveUploadFilePath(resolvedInputs.cover)
        const contentText = (resolvedInputs.content ?? '').trim()
        const title = paramStr(step, 'title')
        const tags = paramStr(step, 'tags')
        const extraPrompt = paramStr(step, 'extraPrompt')
        const publishMode = paramStr(step, 'publishMode', 'review')
        const rawTimeoutSec = Number(step.params?.timeoutSec)
        const timeoutSec = Number.isFinite(rawTimeoutSec) && rawTimeoutSec >= 0 ? Math.min(3600, Math.round(rawTimeoutSec)) : 600
        const timeoutMs = timeoutSec * 1000

        if (!agentModelId) {
          return {
            handled: false,
            reason: `节点「${step.title}」未指定本地执行 CLI，已转为等待外部带 Computer Use 能力的 MCP Agent 认领（平台：${platform.platformName}${mediaPath ? `，素材：${mediaPath}` : ''}）`,
          }
        }

        const modeInstruction =
          publishMode === 'publish'
            ? '完成上传与信息填写后，点击「发布」按钮完成正式发布，并汇报发布结果与作品链接（如有）。'
            : publishMode === 'draft'
              ? '完成上传与信息填写后，点击「保存草稿 / 存草稿」，严禁直接正式发布。'
              : '完成上传与所有信息填写后，停留在发布页面等待人工最后确认并点击发布，严禁替用户点击最终的「发布」按钮。'

        const publishPrompt = `你正在执行「${platform.platformName}」作品发布任务，请使用你的桌面操作（Computer Use）能力操控本机已登录的真实浏览器完成以下操作：

【目标平台】
- 平台名称：${platform.platformName}
- 发布页地址：${platform.uploadUrl}
- 推荐操作流程：${platform.sop}

【待发布素材（本机真实绝对路径，在系统文件选择框中直接粘贴路径即可上传）】
- 作品文件（视频/图片）：${mediaPath || '（未接入，如页面需要请提示用户）'}
- 封面图片：${coverPath || '（未提供，使用平台默认封面）'}

【作品信息】
- 作品标题：${title || '（未单独指定，请从下方正文/文案中提炼合适标题）'}
- 话题标签：${tags || '（无）'}
- 正文/文案：
${contentText || '（无）'}
${extraPrompt ? `\n【额外发布指令】\n${extraPrompt}\n` : ''}
【发布策略（必须严格遵守）】
- ${modeInstruction}

【风控与异常处理】
- 如果遇到需要扫码登录、短信验证、滑块/图形验证码，请立即停止点击，直接回复说明卡在什么验证步骤，等待人工处理。
- 完成后简洁汇报最终状态（已填好待确认 / 已存草稿 / 已发布 + 链接或异常原因）。`

        const agentStep: PlanStep = {
          ...step,
          type: 'text-to-text',
          params: {
            model: agentModelId,
            length: 2048,
            temperature: 0.2,
            timeoutMs,
            modelProvider: paramStr(step, 'agentModelProvider', paramStr(step, 'modelProvider')),
            modelProtocol: paramStr(step, 'agentModelProtocol', paramStr(step, 'modelProtocol', 'local-cli')),
            apiBaseUrl: paramStr(step, 'agentApiBaseUrl', paramStr(step, 'apiBaseUrl')),
            apiKeyEnv: paramStr(step, 'agentApiKeyEnv', paramStr(step, 'apiKeyEnv')),
            ...(paramStr(step, 'agentCliConfig') ? { cliConfig: paramStr(step, 'agentCliConfig') } : {}),
          },
        }

        const res = await withPublishMutex(() =>
          callAiText(publishPrompt, undefined, agentStep, runId, onStreamText),
        )
        if (!res.handled) return res
        const receipt = (res.outputs?.TEXT ?? res.previewText ?? '').trim() || `已完成「${platform.platformName}」发布操作`
        return {
          handled: true,
          outputs: { TEXT: receipt },
          previewText: receipt,
          logMessage: `${platform.title}：${receipt.slice(0, 80)}`,
        }
      }

      return {
        handled: false,
        reason: `未知节点类型 ${String(step.type)}，转由外部 Agent 处理`,
      }
    }
  }
}
