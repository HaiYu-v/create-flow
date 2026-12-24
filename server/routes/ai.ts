import { streamModel } from './modelTransport'
import { resolveTurn, withTurnChannel } from '../agent/turnBridge'
import { discoverModels, type DiscoverInput } from '../runners/discovery'
import { getModelThinkingLevels } from '../agent/piRuntime'
import {
  generateQualityJudgeScript,
  type QualityJudgeScriptRequest,
} from '../agent/helpers/configHelpers'
import {
  cancelAgentTurnsForNode,
  cancelAllAgentTurns,
  generateApiRequestConfig,
  generateDataFilterConfig,
  generateJevRuleConfig,
  generateJsonVisualConfig,
  previewAgentSystemPrompt,
  runApiNodeReactAgent,
  runChatAgentTurn,
  runCompactChatHistory,
  type ApiNodeAgentRequest,
  type ApiRequestConfigAiRequest,
  type DataFilterAiRequest,
  type JevRuleAiRequest,
  type JsonVisualConfigRequest,
} from '../agent/aiHelpers'
import {
  deletePiSession,
  extractToolCallsByAssistantTurn,
  getPiSessionRecord,
  resetPiSession,
} from '../storage/piSessionStore'
import {
  clearGoalTaskTree,
  listGoalTreeNodes,
  listGoalTreesBySession,
  updateGoalTreeNode,
  type GoalTreeNodeStatus,
} from '../agent/goalTaskTree'
import { subscribeLiveEvents } from '../agent/livePatchBus'
import { getAgentReachStatus } from '../runners/agentReachRunner'
import { runWebFetch, runWebSearch, type WebSearchProvider } from '../runners/webSearchRunner'
import { readJsonBody, sendJson, type RouteContext } from './router'

export async function handleAiRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, pathname, url } = ctx
  if (req.method === 'POST' && pathname === '/api/model/text') {
    await streamModel(ctx)
    return true
  }

  // --- Model Discovery ---
  if (req.method === 'POST' && pathname === '/api/models/discover') {
    const input = (await readJsonBody(req)) as DiscoverInput
    try {
      const result = await discoverModels(input)
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Model Thinking Levels Capability Lookup ---
  if (req.method === 'POST' && pathname === '/api/models/thinking-levels') {
    const body = (await readJsonBody(req)) as
      | {
          items?: Array<{
            key?: string
            modelId: string
            providerId?: string
            baseUrl?: string
            protocol?: string
          }>
        }
      | undefined
    const items = Array.isArray(body?.items) ? body.items : []
    const results: Record<string, ReturnType<typeof getModelThinkingLevels>> = {}
    for (const item of items) {
      if (!item || typeof item.modelId !== 'string') continue
      const key = item.key || `${item.providerId ?? ''}::${item.modelId}`
      results[key] = getModelThinkingLevels(item)
    }
    sendJson(res, 200, { results })
    return true
  }

  // --- AI JSON Visual Table Config ---
  if (req.method === 'POST' && pathname === '/api/ai/json-visual-config') {
    const input = (await readJsonBody(req)) as JsonVisualConfigRequest
    try {
      const config = await generateJsonVisualConfig(input)
      sendJson(res, 200, { config })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- AI API Request Config ---
  if (req.method === 'POST' && pathname === '/api/ai/api-request-config') {
    const input = (await readJsonBody(req)) as ApiRequestConfigAiRequest
    try {
      const config = await generateApiRequestConfig(input)
      sendJson(res, 200, { config })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- AI Jev Rule Config ---
  if (req.method === 'POST' && pathname === '/api/ai/jev-rule-config') {
    const input = (await readJsonBody(req)) as JevRuleAiRequest
    try {
      const config = await generateJevRuleConfig(input)
      sendJson(res, 200, { config })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- AI Data Filter Config ---
  if (req.method === 'POST' && pathname === '/api/ai/data-filter-config') {
    const input = (await readJsonBody(req)) as DataFilterAiRequest
    try {
      const config = await generateDataFilterConfig(input)
      sendJson(res, 200, { config })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- AI Quality Judge Python Script ---
  if (req.method === 'POST' && pathname === '/api/ai/quality-judge-script') {
    const input = (await readJsonBody(req)) as QualityJudgeScriptRequest
    try {
      const result = await generateQualityJudgeScript(input)
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- AI API Node ReAct Agent ---
  if (req.method === 'POST' && pathname === '/api/ai/api-node-agent') {
    const input = (await readJsonBody(req)) as ApiNodeAgentRequest
    try {
      const result = await runApiNodeReactAgent(input)
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Agent Reach CLI status check ---
  if (req.method === 'GET' && pathname === '/api/web-search/agent-reach/status') {
    const cliPath = new URL(req.url || '/', 'http://127.0.0.1').searchParams.get('cliPath')?.trim() || ''
    try {
      const status = await getAgentReachStatus(cliPath)
      sendJson(res, 200, { ok: true, ...status })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Web Search / Fetch quick test endpoint (DeepSeek / Agent Reach) ---
  if (req.method === 'POST' && pathname === '/api/web-search/test') {
    const body = (await readJsonBody(req)) as {
      provider?: WebSearchProvider
      query?: string
      baseUrl?: string
      apiKeyEnv?: string
      channel?: string
      cliPath?: string
      count?: number
    }
    try {
      const raw = String(body.query ?? '').trim()
      if (!raw) {
        sendJson(res, 400, { error: '请输入搜索词或网址' })
        return true
      }
      const provider: WebSearchProvider = body.provider === 'deepseek' ? 'deepseek' : 'agent-reach'
      if (/^https?:\/\//i.test(raw)) {
        const fetched = await runWebFetch({
          provider,
          url: raw,
          baseUrl: body.baseUrl,
          apiKeyEnv: body.apiKeyEnv,
          cliPath: body.cliPath,
        })
        sendJson(res, 200, { ok: true, mode: 'fetch', ...fetched })
      } else {
        const searched = await runWebSearch({
          provider,
          query: raw,
          count: body.count,
          baseUrl: body.baseUrl,
          apiKeyEnv: body.apiKeyEnv,
          channel: body.channel,
          cliPath: body.cliPath,
        })
        sendJson(res, 200, { ok: true, mode: 'search', ...searched })
      }
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Goal Supervisor Task Tree endpoints ---
  if (req.method === 'GET' && pathname === '/api/goal/task-tree') {
    const sid = new URL(req.url || '/', 'http://127.0.0.1').searchParams.get('sessionId')?.trim() || ''
    sendJson(res, 200, {
      ok: true,
      nodes: sid ? listGoalTreeNodes(sid) : listGoalTreeNodes(),
      treesBySession: listGoalTreesBySession(),
    })
    return true
  }
  if (req.method === 'POST' && pathname === '/api/goal/task-tree/clear') {
    const body = (await readJsonBody(req).catch(() => ({}))) as { sessionId?: string } | undefined
    clearGoalTaskTree(body?.sessionId)
    sendJson(res, 200, { ok: true })
    return true
  }
  if (req.method === 'POST' && pathname === '/api/goal/task-tree/update') {
    const body = (await readJsonBody(req)) as
      | {
          id?: string
          sessionId?: string
          toNodeId?: string
          fromNodeId?: string
          status?: GoalTreeNodeStatus
          reply?: string
          appendReply?: boolean
        }
      | undefined
    const updated = updateGoalTreeNode(body ?? {})
    sendJson(res, 200, { ok: true, node: updated })
    return true
  }

  // --- Global Live Widget Patch Stream (SSE for background subtasks) ---
  if (req.method === 'GET' && pathname === '/api/agent/live-events') {
    subscribeLiveEvents(req, res)
    return true
  }

  // --- Cancel Single Agent Node ---
  if (req.method === 'POST' && pathname === '/api/agent/cancel-node') {
    const body = (await readJsonBody(req)) as { nodeId?: string } | undefined
    const nodeId = typeof body?.nodeId === 'string' ? body.nodeId.trim() : ''
    const cancelled = nodeId ? cancelAgentTurnsForNode(nodeId) : 0
    sendJson(res, 200, { ok: true, cancelled })
    return true
  }

  // --- Cancel All Running Agents, Sub-agents & Active Workflow Runs ---
  if (req.method === 'POST' && pathname === '/api/agent/cancel-all') {
    const agentCancelled = cancelAllAgentTurns()
    let workflowCancelled = 0
    for (const run of ctx.engine.listRuns()) {
      if (run.status === 'running' || run.status === 'waiting') {
        const rid = typeof run.runId === 'string' ? run.runId : String(run.runId ?? '')
        if (rid && ctx.engine.cancel(rid)) workflowCancelled += 1
      }
    }
    sendJson(res, 200, { ok: true, cancelled: agentCancelled + workflowCancelled })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/agent/turn') {
    const body = await readJsonBody(req) as { token?: string; resume?: boolean }
    const ok = !!body?.token && resolveTurn(body.token, body.resume === true)
    sendJson(res, ok ? 200 : 409, { ok })
    return true
  }

  // --- Smart Agent Multi-Turn ReAct Chat (SSE) & History Compaction ---
  if (req.method === 'POST' && pathname === '/api/agent/chat') {
    const body = (await readJsonBody(req)) as Parameters<typeof runChatAgentTurn>[0]
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    })
    const abortController = new AbortController()
    const onDisconnect = () => {
      if (!res.writableEnded) {
        abortController.abort()
      }
    }
    req.on('aborted', onDisconnect)
    res.on('close', onDisconnect)
    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`)
      }
    }
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n')
      }
    }, 15_000)
    try {
      const channel = url.searchParams.get('driver') === 'canvas'
        ? { nodeId: body.nodeId || 'chat-agent', signal: abortController.signal, send: sendEvent }
        : undefined
      const result = await withTurnChannel(channel, () => runChatAgentTurn(body, {
        onProgress: (logText) => sendEvent({ type: 'progress', logText }),
        onToolCalls: (toolCalls) => sendEvent({ type: 'tool-calls', toolCalls }),
        onReasoning: (reasoning) => sendEvent({ type: 'reasoning', reasoning }),
        onTraceTimeline: (traceTimeline) => sendEvent({ type: 'trace-timeline', traceTimeline }),
        onWidgetSync: (patches) => sendEvent({ type: 'widget-sync', patches }),
        abortSignal: abortController.signal,
      }))
      sendEvent({ type: 'done', ...result })
    } catch (err) {
      if (!abortController.signal.aborted) {
        sendEvent({ type: 'error', error: err instanceof Error ? err.message : String(err) })
      }
    } finally {
      clearInterval(heartbeat)
      if (!res.writableEnded) res.end()
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/agent/system-prompt-preview') {
    try {
      const body = (await readJsonBody(req)) as Parameters<typeof previewAgentSystemPrompt>[0]
      const resData = await previewAgentSystemPrompt(body ?? {})
      sendJson(res, 200, resData)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/agent/compact') {
    const body = (await readJsonBody(req)) as Parameters<typeof runCompactChatHistory>[0]
    try {
      const result = await runCompactChatHistory(body)
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Pi-Managed Stateful Agent Session APIs ---
  const piSessionResetMatch = pathname.match(/^\/api\/agent\/sessions\/([^/]+)\/reset$/)
  if (piSessionResetMatch && req.method === 'POST') {
    const sid = decodeURIComponent(piSessionResetMatch[1])
    resetPiSession(sid)
    sendJson(res, 200, { ok: true, sessionId: sid })
    return true
  }

  const piSessionMatch = pathname.match(/^\/api\/agent\/sessions\/([^/]+)$/)
  if (piSessionMatch) {
    const sid = decodeURIComponent(piSessionMatch[1])
    if (req.method === 'GET') {
      const rec = getPiSessionRecord(sid)
      sendJson(res, 200, {
        sessionId: sid,
        exists: Boolean(rec),
        summary: rec?.summary ?? '',
        messagesCount: rec?.messages.length ?? 0,
        messages: rec?.messages ?? [],
        toolCallsByTurn: rec ? extractToolCallsByAssistantTurn(rec.messages) : [],
      })
      return true
    }
    if (req.method === 'DELETE') {
      deletePiSession(sid)
      sendJson(res, 200, { ok: true, sessionId: sid })
      return true
    }
  }

  return false
}
