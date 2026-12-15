import type { AgentQuestionCardData } from '@/components/AgentQuestionCard.vue'
import { cleanBaseUrl } from './http'

export interface AgentWidgetPatch {
  nodeId: string
  key: string
  value: string
}

export interface ChatToolCallRecord {
  id: string
  toolName: string
  args?: string
  result?: string
  status: 'running' | 'done' | 'error'
  startedAt: number
  endedAt?: number
}

export interface ChatTraceEntry {
  id: string
  kind: 'thinking' | 'tool'
  text?: string
  toolName?: string
  args?: string
  result?: string
  status?: 'running' | 'done' | 'error'
  startedAt: number
  endedAt?: number
}

export interface AgentChatStreamEvent {
  type: 'progress' | 'tool-calls' | 'reasoning' | 'trace-timeline' | 'widget-sync' | 'done' | 'error'
  logText?: string
  toolCalls?: ChatToolCallRecord[]
  reasoning?: string
  traceTimeline?: ChatTraceEntry[]
  patches?: AgentWidgetPatch[]
  reply?: string
  stepsLog?: string[]
  widgetPatches?: AgentWidgetPatch[]
  questionCard?: AgentQuestionCardData
  compactedState?: { summary: string; keptCount: number }
  error?: string
}

export async function fetchAgentSessionToolCalls(
  baseUrl: string,
  sessionId: string,
): Promise<ChatToolCallRecord[][]> {
  const resp = await fetch(
    `${cleanBaseUrl(baseUrl)}/api/agent/sessions/${encodeURIComponent(sessionId)}`,
  )
  if (!resp.ok) return []
  const data = (await resp.json().catch(() => ({}))) as {
    toolCallsByTurn?: ChatToolCallRecord[][]
  }
  return Array.isArray(data.toolCallsByTurn) ? data.toolCallsByTurn : []
}

export async function deleteAgentSession(baseUrl: string, sessionId: string): Promise<void> {
  await fetch(`${cleanBaseUrl(baseUrl)}/api/agent/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  })
}

export async function resetAgentSession(baseUrl: string, sessionId: string): Promise<void> {
  await fetch(
    `${cleanBaseUrl(baseUrl)}/api/agent/sessions/${encodeURIComponent(sessionId)}/reset`,
    { method: 'POST' },
  )
}

export interface JevRuleAiConfig {
  mode: 'score' | 'choice' | 'multi'
  instructions?: string
  threshold?: number
  minScore?: number
  topK?: number
  criteria?: Array<{ key: string; description: string }>
  levels?: string[]
  questions?: Array<{
    key: string
    label: string
    type: 'score' | 'choice'
    instructions: string
    weight?: number
    required?: boolean
    levels?: string[]
    minScore?: number
    criteria?: Array<{ key: string; description: string }>
    passValues?: string[]
  }>
}

export async function aiGenerateJevRule(
  baseUrl: string,
  payload: {
    prompt: string
    mode?: 'auto' | 'score' | 'choice' | 'multi'
    modelConfig: {
      model: string
      modelProvider?: string
      modelProtocol?: string
      apiBaseUrl?: string
      apiKeyEnv?: string
      cliConfig?: string
      acpConfig?: string
    }
  },
): Promise<JevRuleAiConfig> {
  const resp = await fetch(`${cleanBaseUrl(baseUrl)}/api/ai/jev-rule-config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await resp.json().catch(() => ({}))) as {
    config?: JevRuleAiConfig
    error?: string
  }
  if (!resp.ok || !data.config) {
    throw new Error(data.error || `生成规则失败 (${resp.status})`)
  }
  return data.config
}

export interface DataFilterAiConfig {
  engine: 'python' | 'jev' | 'hybrid'
  pythonCode?: string
  jev?: JevRuleAiConfig & { maxScore?: number }
}

export async function aiGenerateDataFilterConfig(
  baseUrl: string,
  payload: {
    prompt: string
    engine?: 'auto' | 'python' | 'jev' | 'hybrid'
    modelConfig: {
      model: string
      modelProvider?: string
      modelProtocol?: string
      apiBaseUrl?: string
      apiKeyEnv?: string
      cliConfig?: string
      acpConfig?: string
    }
  },
): Promise<DataFilterAiConfig> {
  const resp = await fetch(`${cleanBaseUrl(baseUrl)}/api/ai/data-filter-config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await resp.json().catch(() => ({}))) as {
    config?: DataFilterAiConfig
    error?: string
  }
  if (!resp.ok || !data.config) {
    throw new Error(data.error || `生成过滤配置失败 (${resp.status})`)
  }
  return data.config
}

export async function aiGenerateQualityJudgeScript(
  baseUrl: string,
  payload: {
    groupLabel: string
    groupInstructions?: string
    criteria: Array<{
      id: string
      label: string
      judgeType: 'score' | 'choice'
      instructions?: string
      maxScore?: number
      minScore?: number
      options?: Array<{ key: string; description: string }>
      passOptions?: string[]
    }>
    modelConfig: {
      model: string
      modelProvider?: string
      modelProtocol?: string
      apiBaseUrl?: string
      apiKeyEnv?: string
      cliConfig?: string
      acpConfig?: string
    }
  },
): Promise<{ pythonCode: string }> {
  const resp = await fetch(`${cleanBaseUrl(baseUrl)}/api/ai/quality-judge-script`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await resp.json().catch(() => ({}))) as {
    pythonCode?: string
    error?: string
  }
  if (!resp.ok || !data.pythonCode) {
    throw new Error(data.error || `智能体编写脚本失败 (${resp.status})`)
  }
  return { pythonCode: data.pythonCode }
}

export async function compactAgentSession(
  baseUrl: string,
  payload: Record<string, unknown>,
): Promise<{
  summary?: string
  keptMessages?: Array<{ role: 'user' | 'assistant'; content: string }>
  compressedCount?: number
  error?: string
}> {
  const resp = await fetch(`${cleanBaseUrl(baseUrl)}/api/agent/compact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = (await resp.json().catch(() => ({}))) as {
    summary?: string
    keptMessages?: Array<{ role: 'user' | 'assistant'; content: string }>
    compressedCount?: number
    error?: string
  }
  if (!resp.ok || data.error) {
    throw new Error(data.error || `压缩失败 (${resp.status})`)
  }
  return data
}

export async function streamAgentChatTurn(
  baseUrl: string,
  payload: Record<string, unknown>,
  opts: {
    signal?: AbortSignal
    onEvent: (ev: AgentChatStreamEvent) => void
  },
): Promise<void> {
  const resp = await fetch(`${cleanBaseUrl(baseUrl)}/api/agent/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: opts.signal,
    body: JSON.stringify(payload),
  })
  if (!resp.ok || !resp.body) {
    throw new Error(`请求失败 (${resp.status})`)
  }

  const reader = resp.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const chunks = buffer.split('\n\n')
    buffer = chunks.pop() ?? ''

    for (const chunk of chunks) {
      const line = chunk
        .split('\n')
        .find((l) => l.startsWith('data:'))
        ?.slice(5)
        .trim()
      if (!line) continue
      try {
        const ev = JSON.parse(line) as AgentChatStreamEvent
        opts.onEvent(ev)
      } catch {
        /* ignore malformed SSE line */
      }
    }
  }
}
