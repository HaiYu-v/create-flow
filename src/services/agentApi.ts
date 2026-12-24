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

interface AgentTurn {
  type: 'turn'
  token: string
  turn: number
  tools: string[]
  stopTools: string[]
}

async function advanceTurn(baseUrl: string, event: AgentTurn, maxSteps: number, signal?: AbortSignal) {
  const resume = event.turn < maxSteps && event.tools.length > 0 &&
    !event.tools.some((tool) => event.stopTools.includes(tool))
  const response = await fetch(cleanBaseUrl(baseUrl) + '/api/agent/turn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ token: event.token, resume }),
  })
  if (!response.ok) throw new Error('智能体本轮已结束，请重新触发')
}

export async function streamAgentChatTurn(
  baseUrl: string,
  payload: Record<string, unknown>,
  opts: {
    signal?: AbortSignal
    onEvent: (ev: AgentChatStreamEvent) => void
  },
): Promise<void> {
  const maxSteps = typeof payload.maxSteps === 'number' && payload.maxSteps >= 2
    ? Math.min(500, Math.round(payload.maxSteps)) : 200
  const resp = await fetch(`${cleanBaseUrl(baseUrl)}/api/agent/chat?driver=canvas`, {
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
  let completed = false
  try {
    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const chunks = buffer.split(/\r?\n\r?\n/)
      buffer = done ? '' : chunks.pop() ?? ''
      for (const chunk of chunks) {
        const data = chunk.split(/\r?\n/).filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart()).join('\n')
        if (!data) continue
        const event = JSON.parse(data) as AgentChatStreamEvent | AgentTurn
        if (event.type === 'turn') {
          await advanceTurn(baseUrl, event, maxSteps, opts.signal)
          continue
        }
        opts.onEvent(event)
        if (event.type === 'done' || event.type === 'error') completed = true
      }
      if (done) break
    }
    if (!completed) throw new Error('对话连接中断，请重试')
  } finally {
    if (!completed) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
