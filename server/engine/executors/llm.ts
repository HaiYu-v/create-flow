import type { CliConfig } from '../../../src/types/model'
import { formatCliChatHistory, parseCliMessagesJson } from '../../../src/utils/cliChatHistory'
import { resolveCredential } from '../../storage/credentials'
import { cacheGeneratedMedia } from '../../storage/mediaCache'
import { getNodeBuiltinPromptOverride } from '../../storage/nodePrompts'
import { runCliPrompt } from '../../runners/cliRunner'
import { synthesizeEdgeTts, synthesizeOpenAiTts } from '../../runners/ttsRunner'
import {
  callAiImage,
  callAiText,
  paramStr,
  type AutoExecuteResult,
  type ExecutorContext,
  type NodeExecutor,
} from '../llmClient'

async function execTextToText(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      return callAiText(resolvedInputs.prompt ?? '', undefined, step, runId, onStreamText)

}

async function execTextToAudio(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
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

async function execImageToText(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      return callAiText(
        paramStr(step, 'question', '描述这张图片的内容'),
        resolvedInputs.image || undefined,
        step,
        runId,
        onStreamText,
      )

}

async function execTextToImage(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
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
      const builtinPrompt = getNodeBuiltinPromptOverride('text-to-image')?.trim() ?? ''
      const basePrompt = [builtinPrompt, paramStr(step, 'basePrompt').trim()].filter(Boolean).join('\n')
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

async function execCliClient(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, onStreamText } = ctx
  const upstreamMedia = Object.values(resolvedInputs)
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
  const manualMessage = paramStr(step, 'message').trim()
  if (upstreamMedia.length === 0 && !manualMessage) {
    throw new Error(`节点「${step.title}」缺少多媒体输入或发送消息`)
  }
  let cli: CliConfig | null = null
  const rawCliJson = paramStr(step, 'cliConfigJson') || paramStr(step, 'cliConfig')
  if (rawCliJson) {
    try {
      const parsed = JSON.parse(rawCliJson) as Partial<CliConfig>
      if (parsed && typeof parsed === 'object' && parsed.tool) {
        cli = {
          tool: parsed.tool,
          command: parsed.command || (parsed.tool === 'custom' ? '' : parsed.tool),
          model: parsed.model ?? '',
          reasoningEffort: parsed.reasoningEffort ?? paramStr(step, 'reasoningEffort'),
          sessionMode: parsed.sessionMode || 'new',
          sessionId: parsed.sessionId ?? '',
          extraArgs: parsed.extraArgs ?? '',
          cwd: parsed.cwd ?? '',
        }
      }
    } catch {
      /* ignore invalid json */
    }
  }
  if (!cli) {
    const tool = (paramStr(step, 'cliTool', 'agy') || 'agy') as CliConfig['tool']
    cli = {
      tool,
      command: paramStr(step, 'cliCommand') || (tool === 'custom' ? '' : tool),
      model: paramStr(step, 'cliModel'),
      reasoningEffort: paramStr(step, 'reasoningEffort'),
      sessionMode: (paramStr(step, 'sessionMode', 'new') || 'new') as CliConfig['sessionMode'],
      sessionId: paramStr(step, 'sessionId'),
      extraArgs: paramStr(step, 'extraArgs'),
      cwd: paramStr(step, 'cwd'),
    }
  }
  if (!cli.command.trim()) {
    throw new Error(`节点「${step.title}」未配置 CLI 命令`)
  }
  const res = await runCliPrompt({
    cli,
    prompt: manualMessage,
    mediaInputs: upstreamMedia,
    mcpNodeId: step.id,
    nodeId: step.id,
    agentProfile: {
      title: step.title,
      agentDescription: paramStr(step, 'agentDescription'),
      builtinMemory: paramStr(step, 'builtinMemory'),
    },
    onStreamText,
  })
  const existingMessages = parseCliMessagesJson(paramStr(step, 'messagesJson'))
  const userText = [
    ...upstreamMedia.map((m) => (m.length > 140 ? `${m.slice(0, 140)}…` : `[媒体] ${m}`)),
    manualMessage,
  ]
    .filter(Boolean)
    .join('\n')
  const updatedMessages = [
    ...existingMessages,
    ...(userText ? [{ role: 'user', text: userText }] : []),
    ...(res.text.trim() ? [{ role: 'assistant', text: res.text.trim() }] : []),
  ]
  const historyOutput = formatCliChatHistory(updatedMessages)
  const outputs: Record<string, string> = {
    OUT: historyOutput,
    TEXT: historyOutput,
  }
  if (res.mcpOutput && res.mcpOutputType && res.mcpOutputType !== 'MEDIA' && res.mcpOutputType !== 'TEXT') {
    outputs[res.mcpOutputType] = res.mcpOutput
  }
  return {
    handled: true,
    outputs,
    previewText: historyOutput || res.text,
    logMessage: `CLI（${res.commandLabel}）已完成回复，输出本次会话聊天记录（${historyOutput.length} 字）`,
  }
}

export const llmExecutors: Record<string, NodeExecutor> = {
  'text-to-text': execTextToText,
  'text-to-audio': execTextToAudio,
  'image-to-text': execImageToText,
  'text-to-image': execTextToImage,
  'cli-client': execCliClient,
}
