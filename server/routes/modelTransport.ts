import { randomUUID } from 'node:crypto'
import { buildLanguageModel, getApiConfig, paramStr } from '../engine/llmClient'
import { piStreamText } from '../agent/piRuntime'
import type { PlanStep } from '../../src/types/plan'
import { readJsonBody, sendJson, type RouteContext } from './router'

/** 模型协议与凭据适配。提示词、输出格式、修复与后续步骤均由调用方决定。 */
export async function streamModel({ req, res }: RouteContext) {
  const body = await readJsonBody(req) as {
    step: PlanStep
    prompt: string
    system?: string
    image?: string
    temperature: number
    maxTokens: number
  }
  if (!body?.step?.params || typeof body.prompt !== 'string') {
    sendJson(res, 400, { error: '缺少模型输入' })
    return
  }
  const { step, prompt, image } = body
  const cfg = getApiConfig(step)
  if (!cfg) {
    sendJson(res, 422, { error: '请先设置模型密钥' })
    return
  }
  const model = paramStr(step, 'model', process.env.CREATEFLOW_TEXT_MODEL || 'gpt-4o-mini')
  const bundle = buildLanguageModel(cfg, model, paramStr(step, 'modelProvider', 'custom'), randomUUID(), step.id)
  const controller = new AbortController()
  res.on('close', () => { if (!res.writableEnded) controller.abort() })
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache, no-transform' })
  function send(value: Record<string, string>) {
    if (!controller.signal.aborted) res.write(JSON.stringify(value) + '\n')
  }
  try {
    const result = await piStreamText({
      bundle, system: body.system, temperature: body.temperature, maxTokens: body.maxTokens,
      signal: controller.signal,
      messages: [{
        role: 'user',
        content: image ? [{ type: 'text', text: prompt }, { type: 'image', image }] : prompt,
      }],
      onText: (text) => send({ text }),
      onReasoning: (reasoning) => send({ reasoning }),
    })
    send({ result: result.text, reasoning: result.reasoning })
  } catch (error) {
    send({ error: error instanceof Error ? error.message : String(error) })
  } finally {
    res.end()
  }
}
