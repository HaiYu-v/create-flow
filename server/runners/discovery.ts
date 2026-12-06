import { resolveCredential } from '../storage/credentials'

export interface DiscoverInput {
  baseURL: string
  protocol: string
  apiKeyRef?: string
}

export async function discoverModels(input: DiscoverInput) {
  const base = input.baseURL.trim().replace(/\/+$/, '')
  if (!base) throw new Error('需要填写 API 地址')
  const key = resolveCredential(input.apiKeyRef)

  let response: Response
  if (input.protocol === 'anthropic-messages') {
    const url = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`
    response = await fetch(url, {
      headers: {
        'anthropic-version': '2023-06-01',
        ...(key ? { 'x-api-key': key } : {}),
      },
      signal: AbortSignal.timeout(12000),
    })
  } else if (input.protocol === 'gemini') {
    const url = key ? `${base}/models?key=${encodeURIComponent(key)}` : `${base}/models`
    response = await fetch(url, { signal: AbortSignal.timeout(12000) })
  } else {
    const headers: Record<string, string> = key ? { Authorization: `Bearer ${key}` } : {}
    response = await fetch(`${base}/models`, {
      headers,
      signal: AbortSignal.timeout(12000),
    })
    if ((response.status === 404 || response.status === 405) && !base.endsWith('/v1')) {
      response = await fetch(`${base}/v1/models`, {
        headers,
        signal: AbortSignal.timeout(12000),
      })
    }
  }

  const body = await response.text()
  if (!response.ok) {
    throw new Error(`端点返回 HTTP ${response.status}：${body.slice(0, 160)}`)
  }

  const payload = JSON.parse(body) as Record<string, unknown>

  if (input.protocol === 'anthropic-messages') {
    const rows = Array.isArray(payload.data) ? payload.data : []
    return {
      models: rows
        .map((row: Record<string, unknown>) => ({
          id: String(row.id ?? ''),
          ...(typeof row.display_name === 'string' ? { name: row.display_name } : {}),
        }))
        .filter((m) => m.id),
    }
  }

  if (input.protocol === 'gemini') {
    const rows = Array.isArray(payload.models) ? payload.models : []
    return {
      models: rows
        .map((row: Record<string, unknown>) => {
          const raw = String(row.name ?? '')
          const id = raw.replace(/^models\//, '')
          return {
            id,
            ...(typeof row.displayName === 'string' ? { name: row.displayName } : {}),
            ...(typeof row.inputTokenLimit === 'number'
              ? { contextWindow: row.inputTokenLimit }
              : {}),
            ...(typeof row.outputTokenLimit === 'number'
              ? { maxTokens: row.outputTokenLimit }
              : {}),
          }
        })
        .filter((m) => m.id),
    }
  }

  const rows = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.models)
      ? payload.models
      : []

  return {
    models: rows
      .map((row: Record<string, unknown>) => ({
        id: String(row.id ?? ''),
        ...(typeof row.name === 'string' ? { name: row.name } : {}),
        ...(typeof row.context_length === 'number' ? { contextWindow: row.context_length } : {}),
        ...(typeof row.max_tokens === 'number' ? { maxTokens: row.max_tokens } : {}),
      }))
      .filter((m) => m.id),
  }
}
