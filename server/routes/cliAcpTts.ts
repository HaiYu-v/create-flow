import type { AcpConfig, CliConfig } from '../../src/types/model'
import { detectInstalledAcpAgents, listAcpModels, testAcpConnection } from '../runners/acpRunner'
import { abortCliForNode, detectInstalledClis, listCliModels, listCliSessions, readCliSessionHistory, runCliPrompt } from '../runners/cliRunner'
import { syncCliAgentsMd, type CliAgentProfile } from '../runners/agentsMdSync'
import {
  clearCanvasEditorProject,
  ensureCanvasEditorFileSync,
  getCanvasPreviewAppOrigin,
  readCanvasEditorTimeline,
} from '../runners/canvasEditorFileSync'
import { startHeadlessParallelRender } from '../runners/headlessVideoRenderer'
import { broadcastLivePatches } from '../agent/livePatchBus'
import { resolveCredential } from '../storage/credentials'
import { listEdgeVoices, synthesizeEdgeTts, synthesizeOpenAiTts } from '../runners/ttsRunner'
import { readJsonBody, sendJson, setCors, type RouteContext } from './router'

export async function handleCliAcpTtsRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname, host, port } = ctx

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

  if (req.method === 'GET' && pathname === '/api/cli/session-history') {
    const tool = (url.searchParams.get('tool') || 'agy') as 'agy' | 'codex' | 'dsh' | 'custom'
    const sessionId = (url.searchParams.get('sessionId') || '').trim()
    const limit = Math.min(200, Math.max(10, Number(url.searchParams.get('limit') || 80) || 80))
    if (!sessionId) {
      sendJson(res, 200, { messages: [] })
      return true
    }
    const messages = await readCliSessionHistory(tool, sessionId, limit)
    sendJson(res, 200, { messages })
    return true
  }

  if (req.method === 'GET' && pathname === '/api/cli/models') {
    const tool = (url.searchParams.get('tool') || 'agy') as 'agy' | 'codex' | 'dsh' | 'custom'
    const command = url.searchParams.get('command') || undefined
    const models = await listCliModels(tool, command)
    sendJson(res, 200, { models })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/cli/cancel') {
    const body = (await readJsonBody(req).catch(() => ({}))) as { nodeId?: string } | null
    const nodeId = String(body?.nodeId ?? '').trim()
    const aborted = nodeId ? abortCliForNode(nodeId) : 0
    if (nodeId) {
      broadcastLivePatches([{ nodeId, key: '__NODE_STATE__', value: 'idle' }])
    }
    sendJson(res, 200, { ok: true, aborted })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/cli/canvas-editor-sync') {
    const body = (await readJsonBody(req)) as {
      nodeId?: string
      nodeTitle?: string
      workflowName?: string
      timelineJson?: string
      forceWrite?: boolean
      appOrigin?: string
    } | null
    const nodeId = String(body?.nodeId ?? '').trim()
    if (!nodeId) {
      sendJson(res, 400, { ok: false, error: '缺少 nodeId' })
      return true
    }
    try {
      const result = await ensureCanvasEditorFileSync({
        nodeId,
        nodeTitle: body?.nodeTitle,
        workflowName: body?.workflowName,
        timelineJson: body?.timelineJson,
        forceWrite: body?.forceWrite === true,
        appOrigin: body?.appOrigin,
      })
      const appOrigin = getCanvasPreviewAppOrigin()
      const encodedId = encodeURIComponent(nodeId)
      sendJson(res, 200, {
        ok: true,
        ...result,
        previewUrl: `${appOrigin}/?canvasPreview=${encodedId}`,
      })
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Canvas编辑台 实时时间轴接口 ---
  if (req.method === 'GET' && (pathname === '/api/canvas-editor/timeline' || pathname.startsWith('/api/canvas-editor/timeline/'))) {
    const rawId =
      pathname === '/api/canvas-editor/timeline'
        ? url.searchParams.get('nodeId') || ''
        : decodeURIComponent(pathname.slice('/api/canvas-editor/timeline/'.length))
    const nodeId = rawId.trim()
    if (!nodeId) {
      sendJson(res, 400, { ok: false, error: '缺少 nodeId' })
      return true
    }
    try {
      const data = await readCanvasEditorTimeline(nodeId)
      if (!data) {
        sendJson(res, 404, { ok: false, error: '未找到该 Canvas编辑台 的同步时间轴，请先在画布中打开节点' })
        return true
      }
      sendJson(res, 200, { ok: true, ...data })
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Canvas编辑台 清空工程并删除关联动画目录 ---
  if (req.method === 'POST' && pathname === '/api/canvas-editor/clear') {
    const body = (await readJsonBody(req)) as {
      nodeId?: string
      nodeTitle?: string
      workflowName?: string
      dirName?: string
      timelineJson?: string
    } | null
    const nodeId = String(body?.nodeId ?? '').trim()
    if (!nodeId) {
      sendJson(res, 400, { ok: false, error: '缺少 nodeId' })
      return true
    }
    try {
      const result = await clearCanvasEditorProject({
        nodeId,
        nodeTitle: body?.nodeTitle,
        workflowName: body?.workflowName,
        dirName: body?.dirName,
        timelineJson: body?.timelineJson,
      })
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Canvas编辑台 多进程 GPU 并发导出 MP4 ---
  if (req.method === 'POST' && pathname === '/api/canvas-editor/export-mp4') {
    const body = (await readJsonBody(req)) as {
      nodeId?: string
      nodeTitle?: string
      workflowName?: string
      timelineJson?: string
      appOrigin?: string
      masterVolume?: number
      workerCount?: number
    } | null
    const nodeId = String(body?.nodeId ?? '').trim()
    if (!nodeId) {
      sendJson(res, 400, { ok: false, error: '缺少 nodeId' })
      return true
    }
    try {
      await ensureCanvasEditorFileSync({
        nodeId,
        nodeTitle: body?.nodeTitle,
        workflowName: body?.workflowName,
        timelineJson: body?.timelineJson,
        forceWrite: Boolean(body?.timelineJson),
        appOrigin: body?.appOrigin,
      })
      const appOrigin = getCanvasPreviewAppOrigin()
      const serverOrigin = `http://${host}:${port}`
      const masterVol =
        typeof body?.masterVolume === 'number' && Number.isFinite(body.masterVolume)
          ? Math.max(0, Math.min(200, Math.round(body.masterVolume)))
          : 100
      const previewBase = `${appOrigin}/?canvasPreview=${encodeURIComponent(nodeId)}`
      const status = startHeadlessParallelRender({
        htmlUrl: previewBase,
        title: body?.nodeTitle?.trim() || 'Canvas编辑台',
        serverOrigin,
        // 默认 3 进程并发，契合消费级显卡 NVENC 会话上限并减少冷启动抢占
        workerCount: typeof body?.workerCount === 'number' ? body.workerCount : 3,
        workerPageUrlBuilder: (seg, workers, jobId) =>
          `${previewBase}&renderJobId=${encodeURIComponent(jobId)}&seg=${seg}&workers=${workers}&apiBase=${encodeURIComponent(serverOrigin)}&masterVolume=${masterVol}`,
      })
      sendJson(res, 200, { ok: true, ...status })
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/cli/sync-agents-md') {
    const body = (await readJsonBody(req)) as {
      cwd?: string
      nodeId?: string
      agentProfile?: CliAgentProfile
    } | null
    const nodeId = String(body?.nodeId ?? '').trim()
    if (!nodeId) {
      sendJson(res, 400, { ok: false, error: '缺少 nodeId' })
      return true
    }
    try {
      const result = await syncCliAgentsMd({
        cwd: body?.cwd,
        nodeId,
        profile: body?.agentProfile ?? {},
      })
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/cli/send') {
    const body = (await readJsonBody(req)) as {
      cli?: CliConfig
      prompt?: string
      mediaInputs?: string[]
      timeoutMs?: number
      nodeId?: string
      agentProfile?: CliAgentProfile
    } | null
    const prompt = String(body?.prompt ?? '').trim()
    const mediaInputs = Array.isArray(body?.mediaInputs)
      ? body.mediaInputs.map((v) => String(v ?? '').trim()).filter(Boolean)
      : []
    if (!body?.cli) {
      sendJson(res, 400, { error: '请先选择 CLI' })
      return true
    }
    if (!prompt && mediaInputs.length === 0) {
      sendJson(res, 400, { error: '请输入要发送的消息或多媒体内容' })
      return true
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    })
    const abortController = new AbortController()
    req.on('close', () => {
      if (!res.writableEnded) abortController.abort()
    })
    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`)
      }
    }
    try {
      const result = await runCliPrompt({
        cli: body.cli,
        prompt,
        mediaInputs,
        mcpNodeId: body.nodeId,
        agentProfile: body.agentProfile,
        timeoutMs: body.timeoutMs ?? 300_000,
        abortSignal: abortController.signal,
        nodeId: body.nodeId,
        onSessionId: (sessionId) => sendEvent({ type: 'session', sessionId }),
        onStreamText: (fullText) => sendEvent({ type: 'delta', text: fullText }),
        onTraceUpdate: (trace) =>
          sendEvent({
            type: 'trace',
            reasoning: trace.reasoning,
            toolCalls: trace.toolCalls,
            traceTimeline: trace.traceTimeline,
          }),
      })
      sendEvent({
        type: 'done',
        text: result.text,
        commandLabel: result.commandLabel,
        ...(result.sessionId ? { sessionId: result.sessionId } : {}),
        ...(result.mcpOutput !== undefined ? { mcpOutput: result.mcpOutput } : {}),
        ...(result.mcpOutputType ? { mcpOutputType: result.mcpOutputType } : {}),
        ...(result.mcpOutputSummary ? { mcpOutputSummary: result.mcpOutputSummary } : {}),
        ...(result.reasoning ? { reasoning: result.reasoning } : {}),
        ...(result.toolCalls && result.toolCalls.length > 0 ? { toolCalls: result.toolCalls } : {}),
        ...(result.traceTimeline && result.traceTimeline.length > 0
          ? { traceTimeline: result.traceTimeline }
          : {}),
      })
    } catch (err) {
      if (!abortController.signal.aborted) {
        sendEvent({ type: 'error', error: err instanceof Error ? err.message : String(err) })
      }
    } finally {
      if (!res.writableEnded) res.end()
    }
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
