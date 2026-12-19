import { cleanBaseUrl } from './http'

export interface DiscoveredModel {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
  image?: boolean
}

export interface ModelThinkingCapability {
  supported: boolean
  levels: string[]
  defaultLevel: string
  source?: 'catalog' | 'heuristic' | 'none'
}

export async function fetchModelThinkingLevels(
  baseUrl: string,
  items: Array<{
    key?: string
    modelId: string
    providerId?: string
    baseUrl?: string
    protocol?: string
  }>,
): Promise<Record<string, ModelThinkingCapability>> {
  if (items.length === 0) return {}
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/models/thinking-levels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) return {}
  const data = (await response.json().catch(() => ({}))) as {
    results?: Record<string, ModelThinkingCapability>
  }
  return data.results ?? {}
}

export async function discoverModels(
  baseUrl: string,
  body: { baseURL: string; protocol: string; apiKeyRef?: string },
): Promise<DiscoveredModel[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/models/discover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  })
  const data = (await response.json().catch(() => ({}))) as {
    models?: DiscoveredModel[]
    error?: string
  }
  if (!response.ok) throw new Error(data.error || `询问端点失败 (HTTP ${response.status})`)
  return data.models ?? []
}

/* ── 本地媒体缓存（图片 / 音频 / 视频） ───────────────── */


export interface DetectedCli {
  tool: 'agy' | 'codex' | 'dsh' | 'custom'
  label: string
  command: string
  path: string
  available: boolean
}

export interface CliSessionInfo {
  id: string
  title: string
  updatedAt: number
}

export interface CliModelInfo {
  id: string
  name: string
  group?: string
}

export async function detectLocalClis(baseUrl: string): Promise<DetectedCli[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/cli/detect`, { signal: AbortSignal.timeout(5000) })
  if (!response.ok) return []
  const data = (await response.json()) as { tools?: DetectedCli[] }
  return data.tools ?? []
}

export async function fetchCliSessions(
  baseUrl: string,
  tool: 'agy' | 'codex' | 'dsh' | 'custom',
): Promise<CliSessionInfo[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(
    `${root}/api/cli/sessions?tool=${encodeURIComponent(tool)}`,
    { signal: AbortSignal.timeout(5000) },
  )
  if (!response.ok) return []
  const data = (await response.json()) as { sessions?: CliSessionInfo[] }
  return data.sessions ?? []
}

export interface CliSessionHistoryMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  reasoning?: string
  toolCalls?: Array<{
    id: string
    toolName: string
    args?: string
    result?: string
    status: 'running' | 'done' | 'error'
    startedAt: number
    endedAt?: number
  }>
  traceTimeline?: Array<{
    id: string
    kind: 'thinking' | 'tool'
    text?: string
    toolName?: string
    args?: string
    result?: string
    status?: 'running' | 'done' | 'error'
    startedAt: number
    endedAt?: number
  }>
  at: number
}

export async function fetchCliSessionHistory(
  baseUrl: string,
  tool: 'agy' | 'codex' | 'dsh' | 'custom',
  sessionId: string,
  limit = 80,
): Promise<CliSessionHistoryMessage[]> {
  const sid = sessionId.trim()
  if (!sid) return []
  const root = cleanBaseUrl(baseUrl)
  const params = new URLSearchParams({ tool, sessionId: sid, limit: String(limit) })
  const response = await fetch(`${root}/api/cli/session-history?${params.toString()}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) return []
  const data = (await response.json()) as { messages?: CliSessionHistoryMessage[] }
  return data.messages ?? []
}

export async function fetchCliModels(
  baseUrl: string,
  tool: 'agy' | 'codex' | 'dsh' | 'custom',
  command?: string,
): Promise<CliModelInfo[]> {
  const root = cleanBaseUrl(baseUrl)
  const params = new URLSearchParams({ tool })
  if (command?.trim()) params.set('command', command.trim())
  const response = await fetch(
    `${root}/api/cli/models?${params.toString()}`,
    { cache: 'no-store', signal: AbortSignal.timeout(35_000) },
  )
  if (!response.ok) {
    throw new Error(`获取 CLI 模型列表失败 (HTTP ${response.status})`)
  }
  const data = (await response.json()) as { models?: CliModelInfo[] }
  return data.models ?? []
}

export interface CliCanvasEditorRefPayload {
  nodeId: string
  title: string
  filePath: string
  previewUrl?: string
}

export interface CliAgentProfilePayload {
  title?: string
  agentDescription?: string
  builtinMemory?: string
  parentNames?: string[]
  peerNames?: string[]
  canvasEditors?: CliCanvasEditorRefPayload[]
}

export async function syncCanvasEditorFile(
  baseUrl: string,
  payload: {
    nodeId: string
    nodeTitle?: string
    workflowName?: string
    timelineJson?: string
    forceWrite?: boolean
    appOrigin?: string
  },
): Promise<{
  ok: boolean
  filePath?: string
  dirPath?: string
  projectDirName?: string
  timelineJson?: string
  previewUrl?: string
  synced?: boolean
  error?: string
}> {
  const root = cleanBaseUrl(baseUrl)
  const appOrigin =
    payload.appOrigin ??
    (typeof window !== 'undefined' && /^https?:/i.test(window.location.protocol)
      ? window.location.origin
      : undefined)
  const response = await fetch(`${root}/api/cli/canvas-editor-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, appOrigin }),
    signal: AbortSignal.timeout(5000),
  })
  return (await response.json().catch(() => ({ ok: false }))) as {
    ok: boolean
    filePath?: string
    dirPath?: string
    projectDirName?: string
    timelineJson?: string
    previewUrl?: string
    synced?: boolean
    error?: string
  }
}

export async function clearCanvasEditorProjectApi(
  baseUrl: string,
  payload: {
    nodeId: string
    nodeTitle?: string
    workflowName?: string
    dirName?: string
    timelineJson?: string
  },
): Promise<{
  ok: boolean
  dirPath?: string
  filePath?: string
  deletedDirName?: string
  projectDirName?: string
  error?: string
}> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/canvas-editor/clear`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  })
  return (await response.json().catch(() => ({ ok: false }))) as {
    ok: boolean
    dirPath?: string
    filePath?: string
    deletedDirName?: string
    projectDirName?: string
    error?: string
  }
}

export async function syncCliAgentsMdFile(
  baseUrl: string,
  payload: {
    cwd?: string
    nodeId: string
    agentProfile: CliAgentProfilePayload
  },
): Promise<{ ok: boolean; filePath?: string; action?: string; error?: string }> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/cli/sync-agents-md`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  })
  return (await response.json().catch(() => ({ ok: false }))) as {
    ok: boolean
    filePath?: string
    action?: string
    error?: string
  }
}

export async function sendCliMessageStream(
  baseUrl: string,
  payload: {
    cli: {
      tool: 'agy' | 'codex' | 'dsh' | 'custom'
      command: string
      model?: string
      reasoningEffort?: string
      sessionMode: 'new' | 'continue' | 'specific'
      sessionId: string
      extraArgs?: string
      cwd?: string
    }
    prompt: string
    mediaInputs?: string[]
    timeoutMs?: number
    nodeId?: string
    agentProfile?: CliAgentProfilePayload
  },
  options?: {
    onDelta?: (fullText: string) => void
    onSessionId?: (sessionId: string) => void
    onTrace?: (trace: {
      reasoning: string
      toolCalls: Array<{
        id: string
        toolName: string
        args?: string
        result?: string
        status: 'running' | 'done' | 'error'
        startedAt: number
        endedAt?: number
      }>
      traceTimeline: Array<{
        id: string
        kind: 'thinking' | 'tool'
        text?: string
        toolName?: string
        args?: string
        result?: string
        status?: 'running' | 'done' | 'error'
        startedAt: number
        endedAt?: number
      }>
    }) => void
    signal?: AbortSignal
  },
): Promise<{
  text: string
  commandLabel: string
  sessionId?: string
  mcpOutput?: string
  mcpOutputType?: string
  mcpOutputSummary?: string
  reasoning?: string
  toolCalls?: Array<{
    id: string
    toolName: string
    args?: string
    result?: string
    status: 'running' | 'done' | 'error'
    startedAt: number
    endedAt?: number
  }>
  traceTimeline?: Array<{
    id: string
    kind: 'thinking' | 'tool'
    text?: string
    toolName?: string
    args?: string
    result?: string
    status?: 'running' | 'done' | 'error'
    startedAt: number
    endedAt?: number
  }>
}> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/cli/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: options?.signal,
  })
  if (!response.ok) {
    const errBody = (await response.json().catch(() => ({}))) as { error?: string }
    throw new Error(errBody.error || `请求失败 (${response.status})`)
  }
  const reader = response.body?.getReader()
  if (!reader) {
    throw new Error('响应流不可用')
  }
  const decoder = new TextDecoder()
  let buffer = ''
  let finalText = ''
  let finalReasoning = ''
  let finalToolCalls: Array<{
    id: string
    toolName: string
    args?: string
    result?: string
    status: 'running' | 'done' | 'error'
    startedAt: number
    endedAt?: number
  }> = []
  let finalTraceTimeline: Array<{
    id: string
    kind: 'thinking' | 'tool'
    text?: string
    toolName?: string
    args?: string
    result?: string
    status?: 'running' | 'done' | 'error'
    startedAt: number
    endedAt?: number
  }> = []
  let commandLabel = payload.cli.command || payload.cli.tool
  let detectedSessionId = ''
  let mcpOutput: string | undefined
  let mcpOutputType: string | undefined
  let mcpOutputSummary: string | undefined

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const chunks = buffer.split('\n\n')
    buffer = chunks.pop() ?? ''
    for (const chunk of chunks) {
      const line = chunk
        .split(/\r?\n/)
        .find((l) => l.startsWith('data:'))
      if (!line) continue
      const raw = line.slice(5).trim()
      if (!raw) continue
      const evt = JSON.parse(raw) as {
        type?: 'session' | 'delta' | 'trace' | 'done' | 'error'
        sessionId?: string
        mcpOutput?: string
        mcpOutputType?: string
        mcpOutputSummary?: string
        text?: string
        reasoning?: string
        toolCalls?: typeof finalToolCalls
        traceTimeline?: typeof finalTraceTimeline
        commandLabel?: string
        error?: string
      }
      if (evt.type === 'session' && typeof evt.sessionId === 'string' && evt.sessionId.trim()) {
        detectedSessionId = evt.sessionId.trim()
        options?.onSessionId?.(detectedSessionId)
      } else if (evt.type === 'delta' && typeof evt.text === 'string') {
        finalText = evt.text
        options?.onDelta?.(evt.text)
      } else if (evt.type === 'trace') {
        if (typeof evt.reasoning === 'string') finalReasoning = evt.reasoning
        if (Array.isArray(evt.toolCalls)) finalToolCalls = evt.toolCalls
        if (Array.isArray(evt.traceTimeline)) finalTraceTimeline = evt.traceTimeline
        options?.onTrace?.({
          reasoning: finalReasoning,
          toolCalls: finalToolCalls,
          traceTimeline: finalTraceTimeline,
        })
      } else if (evt.type === 'done') {
        finalText = evt.text ?? finalText
        if (typeof evt.sessionId === 'string' && evt.sessionId.trim()) {
          detectedSessionId = evt.sessionId.trim()
          options?.onSessionId?.(detectedSessionId)
        }
        if (typeof evt.mcpOutput === 'string') mcpOutput = evt.mcpOutput
        if (typeof evt.mcpOutputType === 'string') mcpOutputType = evt.mcpOutputType
        if (typeof evt.mcpOutputSummary === 'string') mcpOutputSummary = evt.mcpOutputSummary
        if (typeof evt.reasoning === 'string') finalReasoning = evt.reasoning
        if (Array.isArray(evt.toolCalls)) finalToolCalls = evt.toolCalls
        if (Array.isArray(evt.traceTimeline)) finalTraceTimeline = evt.traceTimeline
        if (evt.commandLabel) commandLabel = evt.commandLabel
      } else if (evt.type === 'error') {
        throw new Error(evt.error || 'CLI 执行失败')
      }
    }
  }

  return {
    text: finalText,
    commandLabel,
    ...(detectedSessionId ? { sessionId: detectedSessionId } : {}),
    ...(mcpOutput !== undefined ? { mcpOutput } : {}),
    ...(mcpOutputType ? { mcpOutputType } : {}),
    ...(mcpOutputSummary ? { mcpOutputSummary } : {}),
    ...(finalReasoning ? { reasoning: finalReasoning } : {}),
    ...(finalToolCalls.length > 0 ? { toolCalls: finalToolCalls } : {}),
    ...(finalTraceTimeline.length > 0 ? { traceTimeline: finalTraceTimeline } : {}),
  }
}

/* ── ACP (Agent Client Protocol) 检测与测试 ────────────── */

export interface DetectedAcpAgent {
  agent: 'agy' | 'claude' | 'codex' | 'opencode' | 'custom'
  label: string
  command: string
  defaultArgs: string
  path: string
  available: boolean
  version?: string
}

export interface AcpTestResult {
  ok: boolean
  agentName?: string
  agentVersion?: string
  protocolVersion?: number | string
  detail: string
}

export interface AcpModelInfo {
  id: string
  name: string
  description?: string
  isCurrent?: boolean
}

export async function fetchAcpModels(
  baseUrl: string,
  acp: {
    agent: string
    command: string
    args: string
    model?: string
    cwd?: string
    env?: string
    autoApprove?: boolean
  },
): Promise<{ models: AcpModelInfo[]; source?: string; note?: string }> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/acp/models`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acp }),
    signal: AbortSignal.timeout(30000),
  })
  const data = (await response.json().catch(() => ({}))) as {
    models?: AcpModelInfo[]
    source?: string
    note?: string
  }
  return {
    models: data.models ?? [],
    source: data.source,
    note: data.note,
  }
}

export async function detectAcpAgents(baseUrl: string): Promise<DetectedAcpAgent[]> {
  const root = cleanBaseUrl(baseUrl)
  try {
    const response = await fetch(`${root}/api/acp/detect`, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return []
    const data = (await response.json()) as { agents?: DetectedAcpAgent[] }
    return data.agents ?? []
  } catch {
    return []
  }
}

export async function testAcpAgent(
  baseUrl: string,
  acp: {
    agent: string
    command: string
    args: string
    model?: string
    cwd?: string
    env?: string
    autoApprove?: boolean
  },
): Promise<AcpTestResult> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/acp/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acp }),
    signal: AbortSignal.timeout(30000),
  })
  const data = (await response.json().catch(() => ({}))) as Partial<AcpTestResult> & {
    error?: string
  }
  if (!response.ok) {
    return {
      ok: false,
      detail: data.detail || data.error || `测试失败（HTTP ${response.status}）`,
    }
  }
  return {
    ok: Boolean(data.ok),
    agentName: data.agentName,
    agentVersion: data.agentVersion,
    protocolVersion: data.protocolVersion,
    detail: data.detail || (data.ok ? 'ACP 握手成功' : 'ACP 握手失败'),
  }
}

/* ── Edge TTS 音色与试听 ───────────────────────────────── */

export interface TtsVoiceInfo {
  id: string
  name: string
  locale: string
  gender: string
}

export async function fetchTtsVoices(baseUrl: string, refresh = false): Promise<TtsVoiceInfo[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(
    `${root}/api/tts/voices${refresh ? '?refresh=1' : ''}`,
    { signal: AbortSignal.timeout(12000) },
  )
  if (!response.ok) return []
  const data = (await response.json()) as { voices?: TtsVoiceInfo[] }
  return data.voices ?? []
}

export async function synthesizeTtsPreview(
  baseUrl: string,
  payload: {
    protocol?: 'edge' | 'openai-tts'
    text: string
    voice: string
    rate?: string
    pitch?: string
    baseURL?: string
    apiKeyEnv?: string
    apiKey?: string
    model?: string
  },
): Promise<Blob> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/tts/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) {
    const errText = await response.text().catch(() => `HTTP ${response.status}`)
    throw new Error(errText || `HTTP ${response.status}`)
  }
  return response.blob()
}

/* ── 视频剪辑器 FFmpeg 导出渲染 ────────────────────────── */

