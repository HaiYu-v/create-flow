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
import { cacheGeneratedMedia } from './mediaCache'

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
    const res = await runCliPrompt({ cli, prompt: finalPrompt, onStreamText })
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
  model?: string
  image: string
  lockText?: boolean
  lockImage?: boolean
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
${sys ? `3. 统一视觉风格要求：${sys}\n` : ''}
请严格只输出一个标准 JSON 数组（不要输出其他解释文字），每个元素包含：
- "name": 分镜名称（4-10字）
- "desc": 中文分镜描述（50-100字，直接用于生图）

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
          model: existing?.model ?? '',
          image: existing?.lockImage ? existing.image : '',
          lockText: false,
          lockImage: existing?.lockImage === true,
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
      description: '查看当前分镜列表（含 1 起始序号、分镜名、画面描述及文案/图片锁定状态）。',
      inputSchema: z.object({}),
      execute: async () => ({
        total: working.length,
        shots: working.map((r, i) => ({
          index: i + 1,
          id: r.id,
          name: r.name,
          desc: r.desc,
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
        insertAt: z.number().int().min(1).optional().describe('可选，1 起始插入位置'),
      }),
      execute: async ({ name, desc, insertAt }) => {
        seq += 1
        const item: ShotRow = {
          id: `s${Date.now().toString(36)}${seq}`,
          name: name.trim(),
          desc: desc.trim(),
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
      description: '更新指定序号（1 起始）的未锁定分镜名称与描述。若该行文案已锁定会被拒绝。',
      inputSchema: z.object({
        index: z.number().int().min(1).describe('分镜序号（从 1 开始）'),
        name: z.string().min(1).describe('新的分镜名称（4-10字）'),
        desc: z
          .string()
          .min(1)
          .describe('新的中文分镜画面描述（50-100字，直接用于生图，包含景别、主体人物与动作、环境道具、光影与氛围）'),
      }),
      execute: async ({ index, name, desc }) => {
        const target = working[index - 1]
        if (!target) {
          return { ok: false, error: `分镜 #${index} 不存在（当前共 ${working.length} 条）` }
        }
        if (target.lockText) {
          return { ok: false, error: `分镜 #${index}「${target.name}」文案已锁定，不能修改，请保留原样` }
        }
        target.name = name.trim()
        target.desc = desc.trim()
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
   - 已有的未锁定占位/旧分镜可直接用 update_shot 覆盖，不够的用 add_shot 逐条补齐，多余的未锁定分镜用 remove_shot 删除。
   - 任何 lockText=true 的分镜绝对不要修改或删除，围绕它们做好前后衔接即可。
3. 拆解完成后，先核对分镜列表是否完整覆盖文案每一段；确认无遗漏后调用 finish_storyboard 结束。${sys ? `\n\n统一视觉风格要求：${sys}` : ''}`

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
          model: existing?.model ?? '',
          image: existing?.lockImage ? existing.image : '',
          lockText: false,
          lockImage: existing?.lockImage === true,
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
      const image = resolvedInputs.image
      const text = resolvedInputs.text
      return {
        handled: true,
        outputs: {
          ...(image ? { IMAGE: image } : {}),
          ...(text ? { TEXT: text } : {}),
        },
        previewUrl: image || undefined,
        previewText: text || undefined,
        logMessage: image ? '已更新图片预览' : '已更新文本预览',
      }
    }

    case 'save-file': {
      const dir = expandHome(String(step.params?.directory ?? '~/CreateFlow'))
      const naming = String(step.params?.naming ?? '{date}-{index}')
      await mkdir(dir, { recursive: true })

      const image = resolvedInputs.image
      const text = resolvedInputs.text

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
            model: String(item.model ?? ''),
            image: String(item.image ?? ''),
            lockText: item.lockText === true,
            lockImage: item.lockImage === true,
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
            const bodyPrompt = shotExternal || row.desc.trim()
            if (!bodyPrompt) return null
            const fullShotPrompt = [sys, bodyPrompt].filter(Boolean).join('，')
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
      ].filter(Boolean)

      return {
        handled: true,
        outputs: {
          TEXT: textOut,
          ITEMS_JSON: JSON.stringify(rows),
          ...(firstImage ? { IMAGE: firstImage } : {}),
        },
        previewUrl: firstImage,
        previewText: textOut,
        logMessage:
          notes.length > 0
            ? `已完成 ${rows.length} 条分镜（${notes.join('，')}）`
            : `已完成 ${rows.length} 条分镜`,
      }
    }

    case 'text-to-text':
      return callAiText(resolvedInputs.prompt ?? '', undefined, step, runId, onStreamText)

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

    default:
      return {
        handled: false,
        reason: `未知节点类型 ${String(step.type)}，转由外部 Agent 处理`,
      }
  }
}
