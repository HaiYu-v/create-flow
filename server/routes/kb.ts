import {
  addKbDocument,
  clearKbDocuments,
  deleteKbDocument,
  listKbDocuments,
  searchKb,
  testEmbeddingConnection,
  type EmbedConfig,
} from '../storage/vectorStore'
import { readJsonBody, sendJson, type RouteContext } from './router'

export async function handleKbRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname } = ctx
  if (!pathname.startsWith('/api/kb/')) return false

  if (pathname === '/api/kb/docs') {
    if (req.method === 'GET') {
      const kbId = (url.searchParams.get('kbId') ?? '').trim()
      if (!kbId) {
        sendJson(res, 400, { error: '缺少 kbId 参数' })
        return true
      }
      try {
        sendJson(res, 200, listKbDocuments(kbId))
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }

    if (req.method === 'POST') {
      const body = (await readJsonBody(req)) as {
        kbId?: string
        source?: string
        content?: string
        chunkSize?: number
        chunkOverlap?: number
        embedConfig?: EmbedConfig
      }
      try {
        const added = await addKbDocument({
          kbId: String(body?.kbId ?? ''),
          source: String(body?.source ?? '未命名文档'),
          content: String(body?.content ?? ''),
          chunkSize: typeof body?.chunkSize === 'number' ? body.chunkSize : 500,
          chunkOverlap: typeof body?.chunkOverlap === 'number' ? body.chunkOverlap : 80,
          embedConfig: body?.embedConfig,
        })
        const listed = listKbDocuments(String(body?.kbId ?? ''))
        sendJson(res, 200, { ok: true, doc: added.doc, ...listed })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }

    if (req.method === 'DELETE') {
      const body = (await readJsonBody(req)) as { kbId?: string; docId?: string }
      const kbId = String(body?.kbId ?? '').trim()
      const docId = String(body?.docId ?? '').trim()
      if (!kbId || !docId) {
        sendJson(res, 400, { error: '缺少 kbId 或 docId' })
        return true
      }
      try {
        const del = deleteKbDocument(kbId, docId)
        const listed = listKbDocuments(kbId)
        sendJson(res, 200, { ok: true, ...del, ...listed })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
  }

  if (req.method === 'POST' && pathname === '/api/kb/search') {
    const body = (await readJsonBody(req)) as {
      kbId?: string
      query?: string
      topK?: number
      embedConfig?: EmbedConfig
    }
    try {
      const result = await searchKb({
        kbId: String(body?.kbId ?? ''),
        query: String(body?.query ?? ''),
        topK: typeof body?.topK === 'number' ? body.topK : 5,
        embedConfig: body?.embedConfig,
      })
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/kb/embed/test') {
    const body = (await readJsonBody(req)) as {
      baseUrl?: string
      model?: string
      apiKey?: string
      apiKeyEnv?: string
      sampleText?: string
    }
    try {
      const result = await testEmbeddingConnection(
        {
          mode: 'api',
          baseUrl: String(body?.baseUrl ?? ''),
          model: String(body?.model ?? ''),
          apiKey: typeof body?.apiKey === 'string' ? body.apiKey : undefined,
          apiKeyEnv: typeof body?.apiKeyEnv === 'string' ? body.apiKeyEnv : undefined,
        },
        typeof body?.sampleText === 'string' ? body.sampleText : undefined,
      )
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/kb/clear') {
    const body = (await readJsonBody(req)) as { kbId?: string }
    const kbId = String(body?.kbId ?? '').trim()
    if (!kbId) {
      sendJson(res, 400, { error: '缺少 kbId' })
      return true
    }
    try {
      const result = clearKbDocuments(kbId)
      sendJson(res, 200, { ok: true, ...result, docs: [], totalChunks: 0 })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  return false
}
