import { generateLocalMedia } from './mediaGeneration'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useNodePromptStore } from '@/stores/useNodePromptStore'
import type { PlanStep } from '@/types/plan'
import { extractStrictJson, REQUIRE_JSON_SYSTEM_RULE } from '@/utils/modelJson'
import type { NodeResult } from './nodeJob'

async function localEndpoint(step: PlanStep) {
  const audio = step.type === 'text-to-audio'
  const base = audio ? step.params.ttsBaseURL : step.params.apiBaseUrl
  const ref = audio ? step.params.ttsApiKeyEnv : step.params.apiKeyEnv
  if (!base || (!audio && step.params.modelProtocol !== 'openai-completions')) return
  const url = new URL(String(base))
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return
  if (ref) {
    const credentials = useCredentialStore()
    if (!credentials.loaded) await credentials.refresh()
    if (!credentials.loaded || credentials.configured(String(ref))) return
  }
  return url.href.replace(/\/+$/, '')
}

type Content = string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>

export async function requestModel(
  url: string,
  payload: { model: string; messages: Array<{ role: string; content: Content }>; temperature?: number; max_tokens?: number },
  signal: AbortSignal,
  onText: (text: string) => void,
) {
  const response = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({ ...payload, stream: true }),
    headers: { 'Content-Type': 'application/json' },
    signal,
  })
  if (!response.ok || !response.body) throw new Error('模型请求失败 (' + response.status + ')')
  let text = ''
  if (response.headers.get('content-type')?.includes('application/json')) {
    const body = await response.json()
    text = body.choices?.[0]?.message?.content ?? ''
  } else {
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    let finished = false
    try {
      while (!finished) {
        const chunk = await reader.read()
        buffer += chunk.value ?? ''
        const lines = buffer.split(/\r?\n/)
        buffer = chunk.done ? '' : lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data:')) continue
          const data = line.slice(5).trim()
          if (data === '[DONE]') {
            finished = true
            break
          }
          if (!data) continue
          const event = JSON.parse(data)
          if (event.error) throw new Error(event.error.message || '模型请求失败')
          const choice = event.choices?.[0]
          if (choice?.delta?.content) {
            text += choice.delta.content
            onText(text)
          }
          if (choice?.finish_reason) finished = true
        }
        if (chunk.done && !finished) throw new Error('模型连接中断')
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  }
  if (!text.trim()) throw new Error('模型未返回内容')
  return text
}

interface TextRequest {
  step: PlanStep
  system: string
  prompt: string
  image?: string
  temperature: number
  maxTokens: number
}

async function modelText(
  baseUrl: string, local: string | undefined, request: TextRequest, signal: AbortSignal,
  onText: (value: string) => void,
) {
  const { step, system, prompt, image, temperature, maxTokens } = request
  if (local && (!image || /^(data:image\/|https?:\/\/)/i.test(image))) {
    const content: Content = image ? [
      { type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image } },
    ] : prompt
    const messages = system ? [{ role: 'system', content: system }] : []
    return requestModel(local + '/chat/completions', {
      model: String(step.params.model), temperature, max_tokens: maxTokens,
      messages: [...messages, { role: 'user', content }],
    }, signal, onText)
  }

  const response = await fetch(baseUrl + '/api/model/text', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify(request),
  })
  // 模型尚未调用，沿用外部 Agent 认领入口。
  if (response.status === 422 || response.status === 404) return
  if (!response.ok || !response.body) throw new Error('模型请求失败 (' + response.status + ')')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let text = ''
  try {
    while (true) {
      const chunk = await reader.read()
      buffer += chunk.value ?? ''
      const lines = buffer.split('\n')
      buffer = chunk.done ? '' : lines.pop() ?? ''
      for (const line of lines) {
        if (!line) continue
        const event = JSON.parse(line)
        if (event.error) throw new Error(event.error)
        if (typeof event.result === 'string') {
          if (event.result.trim()) return event.result as string
          if (event.reasoning) return '模型未输出正文，请调大字数上限。\n\n' + event.reasoning
          throw new Error('模型未返回内容')
        }
        if (event.text) text = event.text
        if (text || event.reasoning) onText(text || '> 思考中…\n\n' + event.reasoning)
      }
      if (chunk.done) throw new Error('模型连接中断')
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function executeDirectModel(
  baseUrl: string, step: PlanStep, inputs: Record<string, string>,
  signal: AbortSignal, onText: (text: string) => void,
): Promise<NodeResult | undefined> {
  if (step.executor === 'agent') return
  if (step.type === 'text-to-audio' || step.type === 'text-to-image') {
    if (step.type === 'text-to-audio' && step.params.ttsProtocol !== 'openai-tts') return
    const local = await localEndpoint(step)
    if (local) return generateLocalMedia(local, baseUrl, step, inputs, signal)
    return
  }
  if (step.type !== 'text-to-text' && step.type !== 'image-to-text') return
  if (['local-cli', 'acp'].includes(String(step.params.modelProtocol))) return
  const local = await localEndpoint(step)
  const vision = step.type === 'image-to-text'
  const json = step.params.__requireJsonOutput === true
  const system = [useNodePromptStore().overrides[step.type], json ? REQUIRE_JSON_SYSTEM_RULE : '']
    .filter(Boolean).join('\n\n')
  const request: TextRequest = {
    step: { ...step, inputs: {} }, system,
    prompt: vision ? String(step.params.question || '描述这张图片的内容') : inputs.prompt ?? '',
    image: vision ? inputs.image : undefined,
    temperature: json ? Math.min(Number(step.params.temperature ?? 0.3), 0.3) : Number(step.params.temperature ?? 0.7),
    maxTokens: Math.max(Number(step.params.length) || 512, json ? 2048 : 1),
  }
  const text = await modelText(baseUrl, local, request, signal, onText)
  if (text === undefined) return
  if (!json) return { outputs: { TEXT: text }, previewText: text }
  let parsed = extractStrictJson(text)
  if (!parsed.ok) {
    const repaired = await modelText(baseUrl, local, {
      ...request, image: undefined, system: REQUIRE_JSON_SYSTEM_RULE,
      prompt: '请修复以下 JSON：\n' + text, temperature: 0.1,
    }, signal, onText)
    parsed = extractStrictJson(repaired ?? '')
  }
  if (!parsed.ok) throw new Error('模型未输出有效 JSON')
  return { outputs: { TEXT: parsed.formatted, JSON: parsed.formatted }, previewText: parsed.formatted }
}
