import { existsSync, readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { runAcpPrompt } from '../../runners/acpRunner'
import { resolveCredential } from '../../storage/credentials'
import { getEgoSkillGuide } from '../../runners/egoBrowserRunner'
import { resolveCachedMediaLocalPath } from '../../storage/mediaCache'
import {
  ChatAgentRunner,
  compactChatHistory,
  parseBoundAgentTools,
  ReactAgentRunner,
  type ChatTurnMessage,
} from '../../agent/index'
import { searchKb, type EmbedConfig } from '../../storage/vectorStore'
import {
  buildLanguageModel,
  callAiText,
  collectStepMultimodalInputs,
  getApiConfig,
  paramStr,
  parseAcpConfig,
  parseCliConfig,
  resolveImageForVisionHelper,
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

async function execAgent(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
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
          runSubStep: (subStep, subInputs, subRunId) => runSubStep(subStep, subInputs, subRunId),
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
        runSubStep: (subStep, subInputs, subRunId) => runSubStep(subStep, subInputs, subRunId),
        onStreamText,
        onStepOutputs,
      })

      return await runner.execute()
}

async function execChatAgent(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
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
          runSubStep: (subStep, subInputs, subRunId) => runSubStep(subStep, subInputs, subRunId),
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
          runSubStep: (subStep, subInputs, subRunId) => runSubStep(subStep, subInputs, subRunId),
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

export const agentExecutors: Record<string, NodeExecutor> = {
  'ego-skill': execEgoSkill,
  'agent-memory': execAgentMemory,
  'python-scripts': execPythonScripts,
  'vector-kb': execVectorKb,
  agent: execAgent,
  'chat-agent': execChatAgent,
}
