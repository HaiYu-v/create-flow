export interface CliChatMessageLike {
  role?: string
  text?: string
}

/** 将 Cli端 当前会话的聊天记录格式化为纯文本/Markdown（供输出口 OUT / TEXT 传给下游节点） */
export function formatCliChatHistory(list: CliChatMessageLike[]): string {
  return list
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    .map((m) => `${m.role === 'user' ? '【用户】' : '【助手】'}\n${m.text!.trim()}`)
    .join('\n\n---\n\n')
}

export function parseCliMessagesJson(raw: unknown): CliChatMessageLike[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (m): m is CliChatMessageLike =>
          Boolean(m) && typeof m === 'object' && typeof (m as CliChatMessageLike).text === 'string',
      )
    }
  } catch {
    /* ignore */
  }
  return []
}

export function formatCliMessagesJson(raw: unknown): string {
  return formatCliChatHistory(parseCliMessagesJson(raw))
}
