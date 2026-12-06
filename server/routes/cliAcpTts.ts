import type { AcpConfig } from '../../src/types/model'
import { detectInstalledAcpAgents, listAcpModels, testAcpConnection } from '../runners/acpRunner'
import { detectInstalledClis, listCliModels, listCliSessions } from '../runners/cliRunner'
import { resolveCredential } from '../storage/credentials'
import { listEdgeVoices, synthesizeEdgeTts, synthesizeOpenAiTts } from '../runners/ttsRunner'
import { readJsonBody, sendJson, setCors, type RouteContext } from './router'

export async function handleCliAcpTtsRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname } = ctx

  // --- Local CLI Detection & Sessions ---
  if (req.method === 'GET' && pathname === '/api/cli/detect') {
    const tools = await detectInstalledClis()
    sendJson(res, 200, { tools })
    return true
  }

  if (req.method === 'GET' && pathname === '/api/cli/sessions') {
    const tool = (url.searchParams.get('tool') || 'agy') as 'agy' | 'codex' | 'dsh' | 'custom'
    const sessions = await listCliSessions(tool)
    sendJson(res, 200, { sessions })
    return true
  }

  if (req.method === 'GET' && pathname === '/api/cli/models') {
    const tool = (url.searchParams.get('tool') || 'agy') as 'agy' | 'codex' | 'dsh' | 'custom'
    const models = await listCliModels(tool)
    sendJson(res, 200, { models })
    return true
  }

  // --- ACP (Agent Client Protocol) Detection & Test ---
  if (req.method === 'GET' && pathname === '/api/acp/detect') {
    const agents = await detectInstalledAcpAgents()
    sendJson(res, 200, { agents })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/acp/test') {
    const body = (await readJsonBody(req)) as { acp?: AcpConfig } | null
    if (!body?.acp?.command?.trim()) {
      sendJson(res, 400, { ok: false, detail: '缺少 ACP 启动命令' })
      return true
    }
    const result = await testAcpConnection(body.acp)
    sendJson(res, result.ok ? 200 : 400, result)
    return true
  }

  if (req.method === 'POST' && pathname === '/api/acp/models') {
    const body = (await readJsonBody(req)) as { acp?: AcpConfig } | null
    if (!body?.acp?.command?.trim()) {
      sendJson(res, 400, { models: [], error: '缺少 ACP 启动命令' })
      return true
    }
    const result = await listAcpModels(body.acp)
    sendJson(res, 200, result)
    return true
  }

  // --- TTS (Edge Neural Voices & Preview) ---
  if (req.method === 'GET' && pathname === '/api/tts/voices') {
    const refresh = url.searchParams.get('refresh') === '1'
    try {
      const voices = await listEdgeVoices(refresh)
      sendJson(res, 200, { voices })
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/tts/preview') {
    const body = (await readJsonBody(req)) as
      | {
          protocol?: 'edge' | 'openai-tts'
          text?: string
          voice?: string
          rate?: string
          pitch?: string
          baseURL?: string
          apiKeyEnv?: string
          apiKey?: string
          model?: string
        }
      | undefined
    try {
      const text = body?.text || '你好，这是语音合成音色试听。'
      const audio =
        body?.protocol === 'openai-tts'
          ? await synthesizeOpenAiTts({
              text,
              baseURL: body.baseURL || '',
              apiKey:
                body.apiKey?.trim() ||
                (body.apiKeyEnv ? resolveCredential(body.apiKeyEnv) ?? '' : ''),
              model: body.model,
              voice: body.voice,
            })
          : await synthesizeEdgeTts({
              text,
              voice: body?.voice,
              rate: body?.rate,
              pitch: body?.pitch,
            })
      setCors(res)
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(audio.byteLength),
        'Cache-Control': 'no-cache',
      })
      res.end(audio)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  return false
}
