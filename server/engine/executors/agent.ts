import { runAcpPrompt } from '../../runners/acpRunner'
import { resolveCredential } from '../../storage/credentials'
import { getEgoSkillGuide } from '../../runners/egoBrowserRunner'
import {
  ChatAgentRunner,
  compactChatHistory,
  parseBoundAgentTools,
  type ChatTurnMessage,
} from '../../agent/index'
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

  const chatOpts = {
    singleTurn: opts.singleTurn,
    history: opts.history ?? [],
    summary: opts.summary,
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

async function execChatAgent(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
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

  const history: ChatTurnMessage[] = (activeSession?.messages ?? []).map((m) => ({
    role: m.role,
    content: m.content,
  }))

  // 实时以增量消息的方式写入智能体聊天记录（与用户手动输入一段话完全一致的保存逻辑，且不会覆盖已有会话）
  const now = Date.now()
  const turnUid = `${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const userMsgId = `msg-${turnUid}-u`
  const assistantMsgId = `msg-${turnUid}-a`

  const emitChatMsg = (msg: {
    id: string
    role: 'user' | 'assistant'
    content: string
    steps?: string[]
    createdAt: number
  }) => {
    const patches = [{ nodeId: step.id, key: '__UPSERT_CHAT_MSG__', value: JSON.stringify(msg) }]
    broadcastLivePatches(patches)
    try {
      ctx.onStepOutputs?.({ __SYNC_WIDGETS__: JSON.stringify(patches) })
    } catch {
      /* ignore if parent SSE stream already closed */
    }
  }

  const isChildRole = step.params?.__subAgentRole === 'child'
  const parentName = String(step.params?.__parentAgentName ?? '').trim()
  const userBubbleText =
    isChildRole && parentName && !mm.prompt.startsWith('[')
      ? `[父节点「${parentName}」委派任务]\n\n${mm.prompt}`
      : mm.prompt

  // 1. 立即写入用户消息气泡（展示派发的完整内容）
  emitChatMsg({
    id: userMsgId,
    role: 'user',
    content: userBubbleText,
    createdAt: now,
  })

  // 2. 运行期间实时把步骤流写入助手气泡，结束后写入完整回复
  let latestSteps: string[] = []
  const wrappedCtx: ExecutorContext = {
    ...ctx,
    onStreamText: (fullText: string) => {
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
          createdAt: now + 1,
        })
      }
    },
  }

  try {
    const res = await runSmartAgentPipelineTurn(wrappedCtx, {
      singleTurn: false,
      prompt: mm.prompt,
      userImages: mm.userImages,
      userVideos: mm.userVideos,
      boundTools,
      history,
      summary: activeSession?.summary,
    })

    const replyText = String(res.outputs?.TEXT ?? res.outputs?.OUT ?? '').trim()
    const stepsLog = String(res.previewText ?? '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    const finalSteps = stepsLog.length > 0 ? stepsLog : latestSteps
    if (res.handled && (replyText || finalSteps.length > 0)) {
      emitChatMsg({
        id: assistantMsgId,
        role: 'assistant',
        content: replyText || '（已完成）',
        ...(finalSteps.length > 0 ? { steps: finalSteps } : {}),
        createdAt: Date.now(),
      })
    }

    return res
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
}
