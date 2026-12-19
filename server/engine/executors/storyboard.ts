import { z } from 'zod'
import type { PlanStep } from '../../../src/types/plan'
import { runAcpPrompt } from '../../runners/acpRunner'
import { runCliPrompt } from '../../runners/cliRunner'
import { resolveCredential } from '../../storage/credentials'
import { cacheGeneratedMedia } from '../../storage/mediaCache'
import { buildWorkbenchSceneFromCardList, parseCardListData } from '../../../src/utils/cardListSchema'
import { bundleMotionCanvasHtml, type MotionCanvasSceneInput } from '../../runners/motionCanvasRunner'
import { piRunAgent, piTool as tool } from '../../agent/piRuntime'
import { parseBoundAgentTools, StoryboardReactAgent } from '../../agent/index'
import { synthesizeEdgeTts, synthesizeOpenAiTts } from '../../runners/ttsRunner'
import { composeStoryboardVideo } from '../../runners/videoComposer'
import { runAutoExecutor } from './index'
import {
  buildLanguageModel,
  callAiImage,
  callAiText,
  getApiConfig,
  paramStr,
  parseAcpConfig,
  parseCliConfig,
  type AutoExecuteResult,
  type ExecutorContext,
  type NodeExecutor,
} from '../llmClient'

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
    ...(paramStr(textStep, 'reasoningEffort') ? { reasoningEffort: paramStr(textStep, 'reasoningEffort') } : {}),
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

async function execStoryboard(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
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
              reasoningEffort: paramStr(step, 'reasoningEffort') || undefined,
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

async function execCanvasStoryboard(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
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
                shotType:
                  x.shotType === 'image' || x.shotType === 'video' || x.shotType === 'html' || x.shotType === 'canvas'
                    ? (x.shotType as MotionCanvasSceneInput['shotType'])
                    : undefined,
                mediaUrl: typeof x.mediaUrl === 'string' && x.mediaUrl.trim() ? x.mediaUrl.trim() : undefined,
                imageEffect:
                  x.imageEffect === 'none' ||
                  x.imageEffect === 'zoom-in' ||
                  x.imageEffect === 'zoom-out' ||
                  x.imageEffect === 'pan-left' ||
                  x.imageEffect === 'pan-right'
                    ? (x.imageEffect as MotionCanvasSceneInput['imageEffect'])
                    : undefined,
                keepAudio: x.keepAudio === true ? true : undefined,
                trimStartSec:
                  typeof x.trimStartSec === 'number' && Number.isFinite(x.trimStartSec) && x.trimStartSec > 0
                    ? x.trimStartSec
                    : undefined,
                trimEndSec:
                  typeof x.trimEndSec === 'number' && Number.isFinite(x.trimEndSec) && x.trimEndSec > 0
                    ? x.trimEndSec
                    : undefined,
                htmlCode: typeof x.htmlCode === 'string' && x.htmlCode.trim() ? x.htmlCode : undefined,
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
              .filter((x) => {
                const t = x.shotType ?? 'canvas'
                if (t === 'image' || t === 'video') return Boolean(x.mediaUrl || x.code.trim())
                if (t === 'html') return Boolean(x.htmlCode || x.code.trim())
                return x.code.trim().length > 0
              })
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
      const masterVolRaw = step.params?.masterVolume
      const masterVolume =
        masterVolRaw !== '' && masterVolRaw !== null && masterVolRaw !== undefined && Number.isFinite(Number(masterVolRaw))
          ? Math.max(0, Math.min(2, Number(masterVolRaw)))
          : 1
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
          masterVolume,
          bgmVolume,
          sfxVolume,
          scenes,
        })
        bundledUrl = bundled.url
        bundledCount = bundled.sceneCount
      }
      // 构建供「Canvas编辑台」接收的统一多轨编排 JSON
      const aspect =
        Math.abs(width - height) <= 16 ? '1:1' : height > width ? '9:16' : '16:9'
      let cursor = 0
      const animClips: Array<Record<string, unknown>> = []
      const textClips: Array<Record<string, unknown>> = []
      const voiceClips: Array<Record<string, unknown>> = []
      const sfxClips: Array<Record<string, unknown>> = []
      for (let i = 0; i < scenes.length; i += 1) {
        const s = scenes[i]
        const dur = Math.max(0.5, Math.round((s.durationSec ?? 4) * 100) / 100)
        const start = Math.round(cursor * 100) / 100
        const shotType = s.shotType ?? 'canvas'
        animClips.push({
          id: `sb-anim-${s.id || i + 1}`,
          type: shotType === 'video' ? '视频' : shotType === 'image' ? '图片' : 'MotionCanvas',
          shotType,
          code: s.code,
          imageEffect: s.imageEffect,
          htmlCode: s.htmlCode,
          keepAudio: s.keepAudio,
          trimStartSec: s.trimStartSec,
          trimEndSec: s.trimEndSec,
          animated: s.animated !== false,
          cues: s.cues,
          triggers: s.triggers,
          start,
          duration: dur,
          text: s.name || `第 ${i + 1} 镜`,
          src: s.mediaUrl || '',
          color: '#718de0',
          action: '静止',
          volume: 100,
          x: 0,
          y: 0,
          scale: 100,
          endX: 0,
          endY: 0,
          endScale: 100,
        })
        if (s.subtitle?.trim()) {
          textClips.push({
            id: `sb-txt-${s.id || i + 1}`,
            type: '字幕',
            start,
            duration: dur,
            text: s.subtitle.trim(),
            src: '',
            color: '#ffffff',
            action: '静止',
            volume: 100,
            x: 0,
            y: 36,
            scale: 100,
            endX: 0,
            endY: 36,
            endScale: 100,
          })
        }
        if (s.audio?.trim()) {
          voiceClips.push({
            id: `sb-voice-${s.id || i + 1}`,
            type: '配音',
            start,
            duration: dur,
            text: `${s.name || `第 ${i + 1} 镜`} 配音`,
            src: s.audio.trim(),
            color: '#34d399',
            action: '静止',
            volume: 100,
            x: 0,
            y: 0,
            scale: 100,
            endX: 0,
            endY: 0,
            endScale: 100,
          })
        }
        if (s.sfx?.trim()) {
          sfxClips.push({
            id: `sb-sfx-${s.id || i + 1}`,
            type: '音效',
            start,
            duration: dur,
            text: `${s.name || `第 ${i + 1} 镜`} 音效`,
            src: s.sfx.trim(),
            color: '#34d399',
            action: '静止',
            volume: Math.round((s.sfxVolume ?? sfxVolume) * 100),
            x: 0,
            y: 0,
            scale: 100,
            endX: 0,
            endY: 0,
            endScale: 100,
          })
        }
        cursor += dur
      }
      const arrangementTracks: Array<Record<string, unknown>> = [
        { id: 'track-camera-1', kind: 'camera', name: '视角 1', locked: false, muted: false, clips: [] },
        { id: 'track-anim-1', kind: 'animation', name: '分镜画面', locked: false, muted: false, clips: animClips },
        { id: 'track-text-1', kind: 'text', name: '字幕', locked: false, muted: false, clips: textClips },
        { id: 'track-voice-1', kind: 'audio', name: '配音', locked: false, muted: false, clips: voiceClips },
      ]
      if (sfxClips.length > 0) {
        arrangementTracks.push({ id: 'track-sfx-1', kind: 'audio', name: '音效', locked: false, muted: false, clips: sfxClips })
      }
      if (bgmUrl && cursor > 0) {
        arrangementTracks.push({
          id: 'track-bgm-1',
          kind: 'audio',
          name: 'BGM',
          locked: false,
          muted: false,
          clips: [{
            id: 'sb-bgm-1',
            type: 'BGM',
            start: 0,
            duration: Math.round(cursor * 100) / 100,
            text: '背景音乐',
            src: bgmUrl,
            color: '#34d399',
            action: '静止',
            volume: Math.round(bgmVolume * 100),
            x: 0,
            y: 0,
            scale: 100,
            endX: 0,
            endY: 0,
            endScale: 100,
          }],
        })
      }
      const timelineJson = JSON.stringify({
        aspect,
        fps,
        ...(background ? { background } : {}),
        title: step.title || '分镜-canvas',
        sourceNodeId: step.id,
        tracks: arrangementTracks,
      })

      const existingVideo = paramStr(step, 'videoUrl')
      onStepOutputs?.({
        timeline: timelineJson,
        ITEMS_JSON: rawItems,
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
          timeline: timelineJson,
          ITEMS_JSON: rawItems,
          HTML: bundledUrl,
          ...(existingVideo ? { VIDEO: existingVideo } : {}),
        },
        previewUrl: bundledUrl,
        logMessage: `分镜-canvas 已输出编排（${bundledCount} 个分镜）`,
      }
}

async function execCardList(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, onStepOutputs } = ctx
  const raw = paramStr(step, 'cardListJson')
  const data = parseCardListData(raw)
  let changed = false
  for (const card of data.cards) {
    if (card.kind === 'web' && card.motionCanvasCode?.trim() && !card.htmlUrl?.trim()) {
      try {
        const bundled = await bundleMotionCanvasHtml({
          title: card.title,
          width: 1280,
          height: 720,
          fps: 30,
          cardMode: true,
          scenes: [
            {
              id: card.id,
              name: card.title,
              shotType: 'canvas',
              code: card.motionCanvasCode,
              durationSec: card.durationSec || 4,
            },
          ],
        })
        card.htmlUrl = bundled.url
        changed = true
      } catch {
        /* ignore single card compile error */
      }
    }
  }
  const schemaStr = JSON.stringify(buildWorkbenchSceneFromCardList(data), null, 2)
  if (changed) {
    onStepOutputs?.({
      schema: schemaStr,
      __SYNC_WIDGETS__: JSON.stringify([
        { nodeId: step.id, key: 'cardListJson', value: JSON.stringify(data) },
      ]),
    })
  }
  return {
    handled: true,
    outputs: { schema: schemaStr },
    previewText: `${data.name}（${data.chapters.length} 章 · ${data.cards.length} 张卡片）`,
    logMessage: `卡片列表已输出场景 JSON（${data.chapters.length} 章，${data.cards.length} 张卡片）`,
  }
}

const execDirectorTimeline: NodeExecutor = async ({ step }) => {
  const videoUrl = paramStr(step, 'videoUrl').trim()
  const htmlUrl = paramStr(step, 'htmlUrl').trim()
  return {
    handled: true,
    outputs: {
      ...(videoUrl ? { VIDEO: videoUrl } : {}),
      ...(htmlUrl ? { HTML: htmlUrl } : {}),
    },
    previewText: videoUrl ? '3D 镜头编排（已导出视频）' : '3D 镜头编排',
    logMessage: videoUrl ? `已输出 3D 编排视频：${videoUrl}` : '3D 镜头编排已就绪',
  }
}

export const storyboardExecutors: Record<string, NodeExecutor> = {
  storyboard: execStoryboard,
  'canvas-storyboard': execCanvasStoryboard,
  'card-list': execCardList,
  'canvas-editor': async ({ step, resolvedInputs, onStepOutputs }) => {
    const incoming = (resolvedInputs.arrangement ?? resolvedInputs.timeline ?? '').trim()
    const finalTimeline = incoming || paramStr(step, 'timelineJson') || '{"aspect":"16:9","tracks":[]}'
    const videoUrl = paramStr(step, 'videoUrl').trim()
    const outputs: Record<string, string> = {
      timeline: finalTimeline,
      ...(videoUrl ? { VIDEO: videoUrl } : {}),
    }
    if (incoming) {
      onStepOutputs?.({
        ...outputs,
        __SYNC_WIDGETS__: JSON.stringify([{ nodeId: step.id, key: 'timelineJson', value: finalTimeline }]),
      })
    }
    return {
      handled: true,
      outputs,
      previewText: videoUrl ? 'Canvas编辑台（已导出视频）' : 'Canvas编辑台',
      logMessage: incoming ? 'Canvas编辑台已接收上游编排并输出时间轴' : '已输出 Canvas 时间轴',
    }
  },
  'director-timeline': execDirectorTimeline,
}
