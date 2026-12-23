import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Agent, type AgentMessage } from '@mariozechner/pi-agent-core'
import type { AssistantMessage, Usage } from '@mariozechner/pi-ai'
import { dataLocalDir } from './db'
import {
  extractPiToolResultText,
  formatToolPayloadText,
  type ChatToolCallRecord,
} from '../agent/types'

export interface PiSessionRecord {
  sessionId: string
  nodeId: string
  title: string
  summary: string
  messages: AgentMessage[]
  createdAt: number
  updatedAt: number
}

let dbInstance: DatabaseSync | null = null
const MAX_LIVE_AGENTS = 6
const liveAgents = new Map<string, Agent>()

/** 按 LRU 淘汰空闲的智能体内存实例（正在流式执行中的会话绝不淘汰；再次访问时从 SQLite 自动懒加载） */
function evictIdleLiveAgents(keepId?: string): void {
  if (liveAgents.size <= MAX_LIVE_AGENTS) return
  for (const [sid, agent] of liveAgents.entries()) {
    if (liveAgents.size <= MAX_LIVE_AGENTS) break
    if (sid === keepId) continue
    if (agent.state?.isStreaming) continue
    liveAgents.delete(sid)
  }
}

function resolveSessionDbPath(): string {
  const custom = process.env.CREATEFLOW_PI_SESSION_DB_PATH?.trim()
  if (custom) return custom
  return join(dataLocalDir(), 'CreateFlow', 'pi_sessions.db')
}

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance
  const dbPath = resolveSessionDbPath()
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;

    CREATE TABLE IF NOT EXISTS pi_sessions (
      session_id TEXT PRIMARY KEY,
      node_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      messages_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pi_sessions_node ON pi_sessions(node_id);
  `)
  dbInstance = db
  return db
}

function parseMessagesJson(raw: unknown): AgentMessage[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as AgentMessage[]) : []
  } catch {
    return []
  }
}

export function getPiSessionRecord(sessionId: string): PiSessionRecord | null {
  const id = sessionId.trim()
  if (!id) return null
  const db = getDb()
  const row = db
    .prepare(
      `SELECT session_id, node_id, title, summary, messages_json, created_at, updated_at
       FROM pi_sessions WHERE session_id = ?`,
    )
    .get(id) as
    | {
        session_id: string
        node_id: string
        title: string
        summary: string
        messages_json: string
        created_at: number
        updated_at: number
      }
    | undefined
  if (!row) return null
  return {
    sessionId: row.session_id,
    nodeId: row.node_id,
    title: row.title,
    summary: row.summary,
    messages: parseMessagesJson(row.messages_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * Get (or lazily rehydrate from SQLite) the stateful `pi-agent-core` `Agent`
 * instance that owns this session's `AgentMessage[]` transcript.
 */
export function getOrCreatePiAgent(sessionId: string): Agent {
  const id = sessionId.trim()
  const existing = liveAgents.get(id)
  if (existing) {
    // 刷新 LRU 访问顺序
    liveAgents.delete(id)
    liveAgents.set(id, existing)
    return existing
  }

  const persisted = getPiSessionRecord(id)
  const agent = new Agent({
    sessionId: id,
    initialState: {
      messages: persisted ? [...persisted.messages] : [],
    },
  })
  liveAgents.set(id, agent)
  evictIdleLiveAgents(id)
  return agent
}

export function savePiSession(
  sessionId: string,
  opts: {
    nodeId?: string
    title?: string
    summary?: string
    messages: AgentMessage[]
  },
): void {
  const id = sessionId.trim()
  if (!id) return
  const db = getDb()
  const now = Date.now()
  const prev = getPiSessionRecord(id)
  const nodeId = opts.nodeId ?? prev?.nodeId ?? ''
  const title = opts.title ?? prev?.title ?? ''
  const summary = opts.summary !== undefined ? opts.summary : (prev?.summary ?? '')
  const createdAt = prev?.createdAt ?? now
  const messagesJson = JSON.stringify(opts.messages)

  db.prepare(
    `INSERT INTO pi_sessions (session_id, node_id, title, summary, messages_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       node_id = excluded.node_id,
       title = excluded.title,
       summary = excluded.summary,
       messages_json = excluded.messages_json,
       updated_at = excluded.updated_at`,
  ).run(id, nodeId, title, summary, messagesJson, createdAt, now)
  evictIdleLiveAgents(id)
}

export function replacePiSessionMessages(
  sessionId: string,
  messages: AgentMessage[],
  opts?: { nodeId?: string; title?: string; summary?: string },
): void {
  const id = sessionId.trim()
  if (!id) return
  const agent = getOrCreatePiAgent(id)
  agent.state.messages = [...messages]
  savePiSession(id, {
    nodeId: opts?.nodeId,
    title: opts?.title,
    summary: opts?.summary,
    messages: [...agent.state.messages],
  })
}

export function resetPiSession(sessionId: string): void {
  const id = sessionId.trim()
  if (!id) return
  const agent = liveAgents.get(id)
  if (agent) {
    agent.reset()
  }
  savePiSession(id, { summary: '', messages: [] })
}

/**
 * 按用户消息轮次截断 Pi 会话（保留前 `keepUserTurns` 轮的完整上下文，含所有 toolCall / toolResult）。
 * 用于「编辑并重发」和「重新生成」，避免覆盖丢失更早轮次的工具执行记录。
 * 返回 false 表示会话中历史不足或不存在，调用方应回退到前端纯文本历史。
 */
export function truncatePiSessionToUserTurns(sessionId: string, keepUserTurns: number): boolean {
  const id = sessionId.trim()
  if (!id || keepUserTurns < 0) return false
  const agent = getOrCreatePiAgent(id)
  const msgs = agent.state.messages
  if (keepUserTurns === 0) {
    agent.state.messages = []
    savePiSession(id, { messages: [] })
    return true
  }
  let seenUsers = 0
  let cutIndex = -1
  for (let i = 0; i < msgs.length; i += 1) {
    if (msgs[i]?.role === 'user') {
      seenUsers += 1
      if (seenUsers === keepUserTurns + 1) {
        cutIndex = i
        break
      }
    }
  }
  if (seenUsers < keepUserTurns) {
    return false
  }
  const kept = cutIndex >= 0 ? msgs.slice(0, cutIndex) : [...msgs]
  agent.state.messages = kept
  savePiSession(id, { messages: kept })
  return true
}

/**
 * 从 Pi 会话的完整 `AgentMessage[]` 中，按「用户消息 -> 助手回复」轮次提取每轮的工具调用与返回结果，
 * 供前端回填老会话中已保存但此前未展示的工具执行记录。
 */
export function extractToolCallsByAssistantTurn(messages: AgentMessage[]): ChatToolCallRecord[][] {
  const turns: ChatToolCallRecord[][] = []
  let currentTurn: ChatToolCallRecord[] | null = null
  const byId = new Map<string, ChatToolCallRecord>()

  for (const m of messages) {
    const role = (m as { role?: string }).role
    const ts = typeof (m as { timestamp?: number }).timestamp === 'number' ? (m as { timestamp: number }).timestamp : Date.now()
    if (role === 'user') {
      if (currentTurn) {
        turns.push(currentTurn)
      }
      currentTurn = []
      continue
    }
    if (role === 'assistant') {
      if (!currentTurn) currentTurn = []
      const content = (m as { content?: unknown }).content
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!block || typeof block !== 'object') continue
          const b = block as { type?: string; id?: string; name?: string; arguments?: unknown }
          if (b.type === 'toolCall' && b.name) {
            const id = String(b.id || `tc-${currentTurn.length + 1}`)
            const rec: ChatToolCallRecord = {
              id,
              toolName: b.name,
              args: formatToolPayloadText(b.arguments, 4000) || undefined,
              status: 'done',
              startedAt: ts,
            }
            currentTurn.push(rec)
            byId.set(id, rec)
          }
        }
      }
    } else if (role === 'toolResult') {
      const tr = m as {
        toolCallId?: string
        toolName?: string
        content?: unknown
        details?: unknown
        isError?: boolean
        timestamp?: number
      }
      const id = String(tr.toolCallId || '')
      const resText = extractPiToolResultText({ content: tr.content, details: tr.details }, 8000)
      const existing = id ? byId.get(id) : undefined
      if (existing) {
        existing.result = resText || undefined
        existing.status = tr.isError ? 'error' : 'done'
        existing.endedAt = typeof tr.timestamp === 'number' ? tr.timestamp : ts
      } else {
        if (!currentTurn) currentTurn = []
        currentTurn.push({
          id: id || `tr-${currentTurn.length + 1}`,
          toolName: tr.toolName || 'tool',
          result: resText || undefined,
          status: tr.isError ? 'error' : 'done',
          startedAt: ts,
          endedAt: ts,
        })
      }
    }
  }
  if (currentTurn) {
    turns.push(currentTurn)
  }
  return turns
}

export function deletePiSession(sessionId: string): void {
  const id = sessionId.trim()
  if (!id) return
  const agent = liveAgents.get(id)
  if (agent) {
    try {
      agent.abort()
    } catch {
      /* ignore */
    }
    liveAgents.delete(id)
  }
  const db = getDb()
  db.prepare(`DELETE FROM pi_sessions WHERE session_id = ?`).run(id)
}

/** Pi's official default compaction settings (`packages/coding-agent/src/core/compaction/compaction.ts`). */
export interface PiCompactionSettings {
  enabled: boolean
  reserveTokens: number
  keepRecentTokens: number
}

export const PI_DEFAULT_COMPACTION_SETTINGS: PiCompactionSettings = {
  enabled: true,
  reserveTokens: 16384,
  keepRecentTokens: 20000,
}

const ESTIMATED_IMAGE_CHARS = 4800

function calculateUsageTokens(usage: Usage): number {
  return usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite
}

/** Pi's `estimateTokens(message)` (`chars / 4` heuristic). */
export function estimatePiMessageTokens(message: AgentMessage): number {
  let chars = 0
  const role = (message as { role?: string }).role
  const content = (message as { content?: unknown }).content
  if (role === 'assistant' && Array.isArray(content)) {
    for (const block of content) {
      if (!block || typeof block !== 'object') continue
      const b = block as { type?: string; text?: string; thinking?: string; name?: string; arguments?: unknown }
      if (b.type === 'text' && b.text) chars += b.text.length
      else if (b.type === 'thinking' && b.thinking) chars += b.thinking.length
      else if (b.type === 'toolCall') chars += (b.name?.length ?? 0) + JSON.stringify(b.arguments ?? {}).length
    }
  } else if (typeof content === 'string') {
    chars = content.length
  } else if (Array.isArray(content)) {
    for (const block of content) {
      if (!block || typeof block !== 'object') continue
      const b = block as { type?: string; text?: string }
      if (b.type === 'text' && b.text) chars += b.text.length
      else if (b.type === 'image') chars += ESTIMATED_IMAGE_CHARS
    }
  }
  return Math.ceil(chars / 4)
}

/**
 * Pi's `estimateContextTokens(messages)`:
 * Uses the last valid assistant message's `usage.totalTokens` + estimated tokens for trailing messages,
 * falling back to summing `estimatePiMessageTokens` when no usage is present.
 */
export function estimatePiContextTokens(messages: AgentMessage[]): number {
  let lastUsage: { usage: Usage; index: number } | undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'assistant' && 'usage' in m) {
      const am = m as AssistantMessage
      if (
        am.stopReason !== 'aborted' &&
        am.stopReason !== 'error' &&
        am.usage &&
        calculateUsageTokens(am.usage) > 0
      ) {
        lastUsage = { usage: am.usage, index: i }
        break
      }
    }
  }
  if (!lastUsage) {
    let total = 0
    for (const m of messages) total += estimatePiMessageTokens(m)
    return total
  }
  let trailing = 0
  for (let i = lastUsage.index + 1; i < messages.length; i++) {
    trailing += estimatePiMessageTokens(messages[i])
  }
  return calculateUsageTokens(lastUsage.usage) + trailing
}

/** Pi's `shouldCompact(contextTokens, contextWindow, settings)`. */
export function shouldCompactPiContext(
  contextTokens: number,
  contextWindow: number,
  settings: PiCompactionSettings = PI_DEFAULT_COMPACTION_SETTINGS,
): boolean {
  if (!settings.enabled) return false
  return contextTokens > contextWindow - settings.reserveTokens
}

/**
 * Convert Pi's full `AgentMessage[]` (including tool calls & tool results) into
 * compact plain text turns suitable for LLM summarization / compaction.
 */
export function piMessagesToPlainTurns(
  messages: AgentMessage[],
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const out: Array<{ role: 'user' | 'assistant'; content: string }> = []
  for (const m of messages) {
    const role = (m as { role?: string }).role
    const content = (m as { content?: unknown }).content
    if (role === 'user') {
      let text = ''
      if (typeof content === 'string') {
        text = content
      } else if (Array.isArray(content)) {
        text = content
          .map((p) => {
            if (!p || typeof p !== 'object') return ''
            const rec = p as { type?: string; text?: string }
            if (rec.type === 'text' && rec.text) return rec.text
            if (rec.type === 'image') return '[图片]'
            return ''
          })
          .filter(Boolean)
          .join('\n')
      }
      if (text.trim()) out.push({ role: 'user', content: text.trim() })
    } else if (role === 'assistant') {
      const parts: string[] = []
      if (Array.isArray(content)) {
        for (const p of content) {
          if (!p || typeof p !== 'object') continue
          const rec = p as { type?: string; text?: string; name?: string }
          if (rec.type === 'text' && rec.text?.trim()) parts.push(rec.text.trim())
          else if (rec.type === 'toolCall' && rec.name) parts.push(`[调用工具: ${rec.name}]`)
        }
      } else if (typeof content === 'string' && content.trim()) {
        parts.push(content.trim())
      }
      if (parts.length > 0) out.push({ role: 'assistant', content: parts.join('\n') })
    } else if (role === 'toolResult') {
      const rec = m as { toolName?: string; content?: unknown }
      let snippet = ''
      if (Array.isArray(rec.content)) {
        snippet = rec.content
          .map((p) => (p && typeof p === 'object' && (p as { type?: string }).type === 'text' ? (p as { text?: string }).text ?? '' : ''))
          .join(' ')
          .trim()
      }
      if (snippet) {
        out.push({
          role: 'assistant',
          content: `[工具 ${rec.toolName || 'tool'} 返回]: ${snippet.slice(0, 600)}`,
        })
      }
    }
  }
  return out
}
