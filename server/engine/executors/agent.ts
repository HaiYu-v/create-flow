import { runAcpPrompt } from '../../runners/acpRunner'
import { resolveCredential } from '../../storage/credentials'
import { getEgoSkillGuide } from '../../runners/egoBrowserRunner'
import {
  ChatAgentRunner,
  compactChatHistory,
  parseBoundAgentTools,
  type AgentToolRecord,
  type ChatTurnMessage,
} from '../../agent/index'
import { runChatAgentTurn } from '../../agent/helpers/chatHelper'
import { broadcastLivePatches } from '../../agent/livePatchBus'
import { searchKb, type EmbedConfig } from '../../storage/vectorStore'
import {
  buildLanguageModel,
  collectStepMultimodalInputs,
  getApiConfig,
  paramStr,
  parseAcpConfig,
  type AutoExecuteResult,
  type ExecutorContext,
  type NodeExecutor,
} from '../llmClient'

async function execEgoSkill(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      return {
        handled: true,
        outputs: { EGO: 'ego-browser', TEXT: 'Ego 技能包已就绪（请连入 ReAct 节点的「工具」端口）' },
        previewText: 'Ego 技能包已就绪',
      }
}

async function execAgentMemory(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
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

async function execPythonScripts(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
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

async function execVectorKb(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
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

/** 统一 Pi / ACP 智能体执行入口：ReAct = 单轮智能体（singleTurn: true, history: []），智能体 = 多轮会话 */
export async function runSmartAgentPipelineTurn(
  ctx: ExecutorContext,
  opts: {
    singleTurn: boolean
    prompt: string
    userImages: Array<{ label: string; image: string; rawUrl: string }>
    userVideos: Array<{ label: string; url: string }>
    systemPromptExtra?: string
    boundTools: ReturnType<typeof parseBoundAgentTools>
    history?: ChatTurnMessage[]
    summary?: string
  },
): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  const modelId = paramStr(step, 'model')
  if (!modelId) {
    throw new Error(`节点「${step.title}」未选择执行模型`)
  }
  const maxSteps = 200
  const protocol = paramStr(step, 'modelProtocol')

  const baseCtx = {
    step,
    resolvedInputs,
    runId,
    maxSteps,
    parallelTools: step.params?.parallelTools === true,
    reasoningEffort: paramStr(step, 'reasoningEffort') || undefined,
    userPrompt: opts.prompt,
    ...(opts.userImages.length > 0 ? { userImages: opts.userImages } : {}),
    ...(opts.userVideos.length > 0 ? { userVideos: opts.userVideos } : {}),
    ...(opts.systemPromptExtra ? { systemPromptExtra: opts.systemPromptExtra } : {}),
    boundTools: opts.boundTools,
    runSubStep: (
      subStep: typeof step,
      subInputs: Record<string, string>,
      subRunId: string,
      subOnStreamText?: (fullText: string) => void,
    ) => runSubStep(subStep, subInputs, subRunId, subOnStreamText, onStepOutputs),
    onStreamText,
    onStepOutputs,
  }

  let tunerMode:
    | {
        versions?: Record<string, Array<{ id: string; desc: string; prompt: string; at: number }>>
        targets: Array<{ nodeId: string; title: string; kind: string; builtinMemory: string }>
      }
    | undefined
  if (step.type === 'prompt-tuner') {
    const rawTuner = paramStr(step, '__tunerModeJson')
    if (rawTuner) {
      try {
        const parsed = JSON.parse(rawTuner) as typeof tunerMode
        if (parsed && Array.isArray(parsed.targets)) {
          tunerMode = parsed
        }
      } catch {
        /* ignore */
      }
    }
    if (!tunerMode) tunerMode = { targets: [], versions: {} }
  }

  const chatOpts = {
    singleTurn: opts.singleTurn,
    history: opts.history ?? [],
    summary: opts.summary,
    ...(tunerMode ? { tunerMode } : {}),
  }

  if (protocol === 'acp') {
    const acp = parseAcpConfig(paramStr(step, 'acpConfig'))
    if (!acp) {
      throw new Error(`节点「${step.title}」所选 ACP Agent 缺少配置，请在设置中检查 ACP 配置`)
    }
    const runner = new ChatAgentRunner(
      {
        ...baseCtx,
        model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
      },
      chatOpts,
    )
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
    `${step.id}-${opts.singleTurn ? 'agent' : 'chat-agent'}`,
  )

  const runner = new ChatAgentRunner({ ...baseCtx, model }, chatOpts)
  return await runner.execute()
}

async function execAgent(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
  const rawSys = paramStr(step, 'systemPrompt')
  const rawPrompt = paramStr(step, 'prompt')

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

  const boundTools = parseBoundAgentTools(step)
  const mm = collectStepMultimodalInputs(step, resolvedInputs, boundTools)
  const inlinePrompt = renderVars(rawPrompt).trim()
  const finalPrompt =
    [mm.prompt, inlinePrompt].filter(Boolean).join('\n\n') ||
    '请根据系统提示词、记忆与已连入的工具执行任务。'

  return await runSmartAgentPipelineTurn(ctx, {
    singleTurn: true,
    prompt: finalPrompt,
    userImages: mm.userImages,
    userVideos: mm.userVideos,
    systemPromptExtra: rawSys ? renderVars(rawSys) : undefined,
    boundTools,
  })
}

function buildMemorySeedFromBoundTools(
  boundTools: AgentToolRecord[],
): { content: string; upstreamSignature: string } | null {
  const blocks: Array<{ name: string; items: Array<{ id: string; content: string; locked: boolean }> }> = []
  for (const t of boundTools) {
    if (t.toolKind !== 'memory') continue
    let items: Array<{ id: string; content: string; locked: boolean }> = []
    const raw = typeof t.items === 'string' ? t.items : ''
    if (raw.trim()) {
      try {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) {
          items = parsed
            .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
            .map((x, idx) => ({
              id: String(x.id ?? `mem-${idx + 1}`),
              content: String(x.content ?? x.title ?? '').trim(),
              locked: x.locked === true,
            }))
            .filter((x) => Boolean(x.content))
        }
      } catch {
        items = []
      }
    }
    if (items.length === 0 && typeof t.content === 'string' && t.content.trim()) {
      items = [{ id: 'mem-1', content: t.content.trim(), locked: t.locked === true }]
    }
    if (items.length > 0) {
      blocks.push({ name: t.name.trim() || '记忆', items })
    }
  }
  if (blocks.length === 0) return null
  const content = blocks
    .map((b) => `[记忆 · ${b.name}]\n${b.items.map((it) => it.content).join('\n\n')}`)
    .join('\n\n')
    .trim()
  if (!content) return null
  return { content, upstreamSignature: JSON.stringify(blocks) }
}

/** 按 (子节点 ID, 父节点会话 ID) 绑定子智能体固定会话，父节点不切换会话时绝不新建子会话 */
const boundChildSessionMap = new Map<string, { sessionId: string; turns: ChatTurnMessage[] }>()

async function execChatAgent(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
  interface StoredSession {
    id: string
    title: string
    summary?: string
    messages: Array<{
      id?: string
      role: 'user' | 'assistant'
      source?: 'upstream' | 'memory'
      upstreamSignature?: string
      content: string
      steps?: string[]
    }>
  }
  let sessions: StoredSession[] = []
  try {
    const parsed = JSON.parse(String(step.params?.sessionsJson ?? '[]')) as unknown
    if (Array.isArray(parsed)) sessions = parsed as StoredSession[]
  } catch {
    sessions = []
  }
  const activeId = paramStr(step, 'activeSessionId')
  const parentSessionId = paramStr(step, '__parentSessionId')
  const pairKey = parentSessionId ? `${step.id}::${parentSessionId}` : ''
  const cachedBinding = pairKey ? boundChildSessionMap.get(pairKey) : undefined

  // 只要有父会话 ID，就严格按 `sub-<子节点>-<父会话>` 一一绑定：
  // 父节点未切换会话时复用同一子会话；父节点切到新会话时必定对应新的子会话 ID（前端自动开新会话并切换）
  const targetSessionId = parentSessionId
    ? cachedBinding?.sessionId || `sub-${step.id}-${parentSessionId}`
    : activeId || sessions[0]?.id || `sess-${step.id}`

  const activeSession =
    sessions.find((s) => s.id === targetSessionId) ??
    (!parentSessionId ? sessions[0] : undefined)
  const isFreshSubSession = Boolean(parentSessionId && !cachedBinding && !activeSession)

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

  // 与用户手动发消息完全一致：每次触发前刷新「记忆」并注入到会话开头与历史消息中
  const now = Date.now()
  const turnUid = `${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const userMsgId = `msg-${turnUid}-u`
  const assistantMsgId = `msg-${turnUid}-a`

  const emitChatMsg = (msg: {
    id: string
    role: 'user' | 'assistant'
    sessionId?: string
    source?: 'upstream' | 'memory'
    upstreamSignature?: string
    content: string
    steps?: string[]
    createdAt: number
  }) => {
    const payload = { ...msg, sessionId: msg.sessionId || targetSessionId }
    const patches = [{ nodeId: step.id, key: '__UPSERT_CHAT_MSG__', value: JSON.stringify(payload) }]
    broadcastLivePatches(patches)
    try {
      ctx.onStepOutputs?.({ __SYNC_WIDGETS__: JSON.stringify(patches) })
    } catch {
      /* ignore if parent SSE stream already closed */
    }
  }

  // 记忆已统一注入系统提示词，不再作为用户消息气泡塞入会话历史
  const existingMsgs = (activeSession?.messages ?? []).filter((m) => m.source !== 'memory')
  const priorTurns: ChatTurnMessage[] =
    cachedBinding && cachedBinding.turns.length >= existingMsgs.length
      ? cachedBinding.turns
      : existingMsgs.map((m) => ({ role: m.role, content: m.content }))
  const historyWithMemory: ChatTurnMessage[] = priorTurns

  const isChildRole = step.params?.__subAgentRole === 'child'
  const parentName = String(step.params?.__parentAgentName ?? '').trim()
  const userBubbleText =
    isChildRole && parentName && !mm.prompt.startsWith('[')
      ? `[父节点「${parentName}」委派任务]\n\n${mm.prompt}`
      : mm.prompt

  // 2. 立即写入用户消息气泡（展示派发的完整内容）
  emitChatMsg({
    id: userMsgId,
    role: 'user',
    content: userBubbleText,
    createdAt: now + 1,
  })

  // 3. 统一复用 runChatAgentTurn（与用户直接对话走同一个核心函数，保证行为、记忆、会话、压缩、工具完全一致）
  let latestSteps: string[] = []
  const subAgentParams: Record<string, string | number | boolean> = {}
  for (const key of [
    '__subAgentDepth',
    '__subAgentRole',
    '__parentAgentName',
    '__parentNodeId',
    '__parentSessionId',
    '__peerSenderName',
    '__goalSessionId',
    '__workflowName',
    '__componentIntro',
    'agentDescription',
    'builtinMemory',
  ] as const) {
    const val = step.params?.[key]
    if (val !== undefined && val !== '') subAgentParams[key] = val
  }

  try {
    const turnRes = await runChatAgentTurn(
      {
        nodeId: step.id,
        nodeTitle: step.title,
        sessionId: targetSessionId,
        sessionTitle: activeSession?.title || `会话 ${Math.max(1, sessions.length + (isFreshSubSession ? 1 : 0))}`,
        ...(isFreshSubSession ? { resetSessionHistory: true } : {}),
        message: mm.prompt,
        history: historyWithMemory,
        summary: activeSession?.summary,
        parallelTools: step.params?.parallelTools === true,
        reasoningEffort: paramStr(step, 'reasoningEffort') || undefined,
        requireJsonOutput: step.params?.__requireJsonOutput === true,
        ...(Object.keys(subAgentParams).length > 0 ? { subAgentParams } : {}),
        boundTools,
        modelConfig: {
          model: paramStr(step, 'model'),
          modelProvider: paramStr(step, 'modelProvider') || undefined,
          modelProtocol: paramStr(step, 'modelProtocol') || undefined,
          apiBaseUrl: paramStr(step, 'apiBaseUrl') || undefined,
          apiKeyEnv: paramStr(step, 'apiKeyEnv') || undefined,
          cliConfig: paramStr(step, 'cliConfig') || undefined,
          acpConfig: paramStr(step, 'acpConfig') || undefined,
        },
      },
      {
        onProgress: (fullText) => {
          ctx.onStreamText?.(fullText)
          const lines = fullText
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
          if (lines.length > 0) {
            latestSteps = lines
            emitChatMsg({
              id: assistantMsgId,
              role: 'assistant',
              content: '',
              steps: lines,
              createdAt: now + 2,
            })
          }
        },
        onWidgetSync: (patches) => {
          if (patches.length === 0) return
          broadcastLivePatches(patches)
          try {
            ctx.onStepOutputs?.({ __SYNC_WIDGETS__: JSON.stringify(patches) })
          } catch {
            /* ignore if parent SSE stream already closed */
          }
        },
      },
    )

    const replyText = turnRes.reply.trim()
    const finalSteps = turnRes.stepsLog.length > 0 ? turnRes.stepsLog : latestSteps
    if (pairKey) {
      boundChildSessionMap.set(pairKey, {
        sessionId: targetSessionId,
        turns: [
          ...historyWithMemory,
          { role: 'user', content: mm.prompt },
          ...(replyText ? [{ role: 'assistant' as const, content: replyText }] : []),
        ],
      })
    }
    if (replyText || finalSteps.length > 0) {
      emitChatMsg({
        id: assistantMsgId,
        role: 'assistant',
        content: replyText || '（已完成）',
        ...(finalSteps.length > 0 ? { steps: finalSteps } : {}),
        createdAt: Date.now(),
      })
    }

    return {
      handled: true,
      outputs: {
        TEXT: replyText,
        OUT: replyText,
      },
      previewText: finalSteps.join('\n') || replyText,
      logMessage: `智能体完成回复（${replyText.length} 字）`,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    emitChatMsg({
      id: assistantMsgId,
      role: 'assistant',
      content: `执行失败：${msg}`,
      ...(latestSteps.length > 0 ? { steps: latestSteps } : {}),
      createdAt: Date.now(),
    })
    throw err
  }
}

export const agentExecutors: Record<string, NodeExecutor> = {
  'ego-skill': execEgoSkill,
  'agent-memory': execAgentMemory,
  'python-scripts': execPythonScripts,
  'vector-kb': execVectorKb,
  agent: execAgent,
  'chat-agent': execChatAgent,
  'goal-agent': execChatAgent,
  'prompt-tuner': execChatAgent,
  'argument-dag': execChatAgent,
}
