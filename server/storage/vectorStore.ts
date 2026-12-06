import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { resolveCredential } from './credentials'
import { dataLocalDir } from './db'

export interface EmbedConfig {
  /** Empty / 'local' means built-in zero-config local hashing vector (no API needed). */
  mode?: 'local' | 'api'
  baseUrl?: string
  apiKey?: string
  apiKeyEnv?: string
  model?: string
}

export interface KbDocumentSummary {
  id: string
  kbId: string
  source: string
  charCount: number
  chunkCount: number
  embedMode: string
  createdAt: number
}

export interface KbSearchHit {
  docId: string
  source: string
  chunkIndex: number
  text: string
  score: number
}

function resolveVectorDbPath(): string {
  const custom = process.env.CREATEFLOW_VECTOR_DB_PATH?.trim()
  if (custom) return custom
  return join(dataLocalDir(), 'CreateFlow', 'vector_kb.db')
}

let dbInstance: DatabaseSync | null = null

function getVectorDb(): DatabaseSync {
  if (dbInstance) return dbInstance
  const dbPath = resolveVectorDbPath()
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS kb_documents (
      id TEXT PRIMARY KEY,
      kb_id TEXT NOT NULL,
      source TEXT NOT NULL,
      content TEXT NOT NULL,
      char_count INTEGER NOT NULL DEFAULT 0,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      embed_mode TEXT NOT NULL DEFAULT 'local',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_kb_docs_kbid ON kb_documents(kb_id);

    CREATE TABLE IF NOT EXISTS kb_chunks (
      id TEXT PRIMARY KEY,
      kb_id TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      text TEXT NOT NULL,
      embedding BLOB NOT NULL,
      dims INTEGER NOT NULL,
      norm REAL NOT NULL,
      FOREIGN KEY (doc_id) REFERENCES kb_documents(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_kb_chunks_kbid ON kb_chunks(kb_id);
    CREATE INDEX IF NOT EXISTS idx_kb_chunks_docid ON kb_chunks(doc_id);
  `)
  dbInstance = db
  return db
}

/**
 * Splits text into overlapping semantic chunks by paragraph / sentence boundaries.
 */
export function chunkText(text: string, chunkSize = 500, overlap = 80): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim()
  if (!clean) return []
  const size = Math.max(100, Math.min(4000, Math.round(chunkSize)))
  const ov = Math.max(0, Math.min(Math.floor(size / 2), Math.round(overlap)))
  if (clean.length <= size) return [clean]

  const paragraphs = clean.split(/\n{2,}/)
  const chunks: string[] = []
  let current = ''

  const pushWithOverlap = (piece: string) => {
    const trimmed = piece.trim()
    if (trimmed) chunks.push(trimmed)
  }

  for (const para of paragraphs) {
    if (para.length > size) {
      if (current.trim()) {
        pushWithOverlap(current)
        current = ''
      }
      // Hard-split oversized paragraph with overlap
      let start = 0
      while (start < para.length) {
        const end = Math.min(para.length, start + size)
        pushWithOverlap(para.slice(start, end))
        if (end >= para.length) break
        start = Math.max(start + 1, end - ov)
      }
      continue
    }

    if (!current) {
      current = para
    } else if (current.length + 2 + para.length <= size) {
      current = `${current}\n\n${para}`
    } else {
      pushWithOverlap(current)
      const tail = ov > 0 ? current.slice(-ov).trim() : ''
      current = tail ? `${tail}\n\n${para}` : para
      if (current.length > size) {
        current = para
      }
    }
  }
  if (current.trim()) pushWithOverlap(current)
  return chunks
}

// ---------------------------------------------------------------------------
// Embeddings: OpenAI-compatible API + built-in zero-config local hashing vector
// ---------------------------------------------------------------------------

const LOCAL_DIMS = 512

function fnv1a32(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}

function tokenizeForLocalVector(text: string): string[] {
  const lower = text.toLowerCase()
  const tokens: string[] = []
  // English / number words
  for (const m of lower.matchAll(/[a-z0-9_]{2,}/g)) {
    tokens.push(m[0])
  }
  // Chinese / CJK unigrams & bigrams for strong semantic+lexical recall
  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g) ?? []
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length; i++) {
      tokens.push(run[i])
      if (i + 1 < run.length) {
        tokens.push(run.slice(i, i + 2))
      }
      if (i + 2 < run.length) {
        tokens.push(run.slice(i, i + 3))
      }
    }
  }
  return tokens
}

function embedLocal(text: string): Float32Array {
  const vec = new Float32Array(LOCAL_DIMS)
  const tokens = tokenizeForLocalVector(text)
  for (const tok of tokens) {
    const h = fnv1a32(tok)
    const idx = h % LOCAL_DIMS
    const sign = (h & 1) === 0 ? 1 : -1
    const weight = tok.length >= 2 ? 1.5 : 0.6
    vec[idx] += sign * weight
  }
  // Sublinear TF scaling
  for (let i = 0; i < LOCAL_DIMS; i++) {
    if (vec[i] > 0) vec[i] = 1 + Math.log1p(vec[i])
    else if (vec[i] < 0) vec[i] = -(1 + Math.log1p(-vec[i]))
  }
  return vec
}

function l2Norm(vec: Float32Array): number {
  let sum = 0
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i]
  return Math.sqrt(sum)
}

function toBuffer(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength)
}

function fromBuffer(buf: Uint8Array): Float32Array {
  const copy = new Uint8Array(buf.byteLength)
  copy.set(buf)
  return new Float32Array(copy.buffer)
}

function isApiEmbedEnabled(cfg?: EmbedConfig): boolean {
  return Boolean(cfg && cfg.mode === 'api' && cfg.baseUrl?.trim() && cfg.model?.trim())
}

async function computeEmbeddings(
  texts: string[],
  cfg?: EmbedConfig,
): Promise<{ vectors: Float32Array[]; embedMode: string }> {
  if (!isApiEmbedEnabled(cfg)) {
    return {
      vectors: texts.map((t) => embedLocal(t)),
      embedMode: 'local',
    }
  }

  const baseUrl = cfg!.baseUrl!.trim().replace(/\/+$/, '')
  const model = cfg!.model!.trim()
  const apiKey =
    (cfg?.apiKeyEnv ? resolveCredential(cfg.apiKeyEnv) : undefined) ||
    cfg?.apiKey?.trim() ||
    process.env.OPENAI_API_KEY?.trim() ||
    ''

  const endpoint = baseUrl.endsWith('/embeddings') ? baseUrl : `${baseUrl}/embeddings`
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`

  // Batch up to 32 chunks per request
  const vectors: Float32Array[] = []
  const BATCH = 32
  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH)
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, input: batch }),
      signal: AbortSignal.timeout(60_000),
    })
    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => '')
      throw new Error(`Embedding 接口调用失败 (${resp.status}): ${errTxt.slice(0, 240)}`)
    }
    const json = (await resp.json()) as {
      data?: Array<{ embedding?: number[]; index?: number }>
    }
    if (!Array.isArray(json.data) || json.data.length !== batch.length) {
      throw new Error('Embedding 接口返回格式异常')
    }
    const sorted = [...json.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    for (const item of sorted) {
      if (!Array.isArray(item.embedding)) {
        throw new Error('Embedding 缺少向量数组')
      }
      vectors.push(Float32Array.from(item.embedding))
    }
  }

  return { vectors, embedMode: `api:${model}` }
}

/** 测试 OpenAI 兼容 Embeddings 接口连通性，并返回实际向量维度与耗时 */
export async function testEmbeddingConnection(
  cfg: EmbedConfig,
  sampleText = '你好，测试本地向量服务',
): Promise<{ ok: true; dims: number; latencyMs: number; model: string; endpoint: string }> {
  const baseUrl = (cfg.baseUrl ?? '').trim().replace(/\/+$/, '')
  const model = (cfg.model ?? '').trim()
  if (!baseUrl) throw new Error('请填写接口地址（Base URL）')
  if (!model) throw new Error('请填写向量模型名称')

  const endpoint = baseUrl.endsWith('/embeddings') ? baseUrl : `${baseUrl}/embeddings`
  const t0 = Date.now()
  const { vectors } = await computeEmbeddings([sampleText.trim() || '你好，测试本地向量服务'], {
    ...cfg,
    mode: 'api',
    baseUrl,
    model,
  })
  const first = vectors[0]
  if (!first || first.length === 0) {
    throw new Error('接口未返回有效向量')
  }
  return {
    ok: true,
    dims: first.length,
    latencyMs: Date.now() - t0,
    model,
    endpoint,
  }
}

// ---------------------------------------------------------------------------
// Public CRUD & Vector Search API
// ---------------------------------------------------------------------------

export function listKbDocuments(kbId: string): {
  docs: KbDocumentSummary[]
  totalChunks: number
} {
  const db = getVectorDb()
  const rows = db
    .prepare(
      `SELECT id, kb_id, source, char_count, chunk_count, embed_mode, created_at
       FROM kb_documents WHERE kb_id = ? ORDER BY created_at DESC`,
    )
    .all(kbId) as Array<{
    id: string
    kb_id: string
    source: string
    char_count: number
    chunk_count: number
    embed_mode: string
    created_at: number
  }>

  const docs: KbDocumentSummary[] = rows.map((r) => ({
    id: r.id,
    kbId: r.kb_id,
    source: r.source,
    charCount: r.char_count,
    chunkCount: r.chunk_count,
    embedMode: r.embed_mode,
    createdAt: r.created_at,
  }))
  const totalChunks = docs.reduce((sum, d) => sum + d.chunkCount, 0)
  return { docs, totalChunks }
}

export async function addKbDocument(opts: {
  kbId: string
  source: string
  content: string
  chunkSize?: number
  chunkOverlap?: number
  embedConfig?: EmbedConfig
}): Promise<{ doc: KbDocumentSummary; totalChunks: number }> {
  const kbId = opts.kbId.trim()
  const source = opts.source.trim() || '未命名文档'
  const content = opts.content.trim()
  if (!kbId) throw new Error('缺少知识库 ID')
  if (!content) throw new Error('文档内容不能为空')

  const chunks = chunkText(content, opts.chunkSize ?? 500, opts.chunkOverlap ?? 80)
  if (chunks.length === 0) throw new Error('文档分块为空')

  const { vectors, embedMode } = await computeEmbeddings(chunks, opts.embedConfig)
  const db = getVectorDb()
  const docId = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const now = Date.now()

  const insertDoc = db.prepare(
    `INSERT INTO kb_documents (id, kb_id, source, content, char_count, chunk_count, embed_mode, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const insertChunk = db.prepare(
    `INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, text, embedding, dims, norm)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )

  db.exec('BEGIN')
  try {
    insertDoc.run(docId, kbId, source, content, content.length, chunks.length, embedMode, now)
    for (let i = 0; i < chunks.length; i++) {
      const vec = vectors[i]
      const norm = l2Norm(vec) || 1
      insertChunk.run(
        `${docId}-c${i}`,
        kbId,
        docId,
        i,
        chunks[i],
        toBuffer(vec),
        vec.length,
        norm,
      )
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  const { totalChunks } = listKbDocuments(kbId)
  return {
    doc: {
      id: docId,
      kbId,
      source,
      charCount: content.length,
      chunkCount: chunks.length,
      embedMode,
      createdAt: now,
    },
    totalChunks,
  }
}

export function deleteKbDocument(kbId: string, docId: string): { deleted: boolean } {
  const db = getVectorDb()
  const info = db
    .prepare(`DELETE FROM kb_documents WHERE kb_id = ? AND id = ?`)
    .run(kbId, docId) as { changes?: number }
  return { deleted: Number(info.changes ?? 0) > 0 }
}

export function clearKbDocuments(kbId: string): { deletedDocs: number } {
  const db = getVectorDb()
  const info = db
    .prepare(`DELETE FROM kb_documents WHERE kb_id = ?`)
    .run(kbId) as { changes?: number }
  return { deletedDocs: Number(info.changes ?? 0) }
}

export async function searchKb(opts: {
  kbId: string
  query: string
  topK?: number
  embedConfig?: EmbedConfig
}): Promise<{ hits: KbSearchHit[]; totalScanned: number }> {
  const kbId = opts.kbId.trim()
  const query = opts.query.trim()
  const topK = Math.max(1, Math.min(30, Math.round(opts.topK ?? 5)))
  if (!kbId || !query) return { hits: [], totalScanned: 0 }

  const db = getVectorDb()
  const rows = db
    .prepare(
      `SELECT c.doc_id, c.chunk_index, c.text, c.embedding, c.dims, c.norm, d.source
       FROM kb_chunks c
       JOIN kb_documents d ON d.id = c.doc_id
       WHERE c.kb_id = ?`,
    )
    .all(kbId) as Array<{
    doc_id: string
    chunk_index: number
    text: string
    embedding: Uint8Array
    dims: number
    norm: number
    source: string
  }>

  if (rows.length === 0) return { hits: [], totalScanned: 0 }

  // Compute query vector matching stored chunk dimensions (API vector or local fallback)
  let apiQueryVec: Float32Array | null = null
  let apiQueryNorm = 1
  if (isApiEmbedEnabled(opts.embedConfig)) {
    const res = await computeEmbeddings([query], opts.embedConfig)
    apiQueryVec = res.vectors[0] ?? null
    if (apiQueryVec) apiQueryNorm = l2Norm(apiQueryVec) || 1
  }
  const localQueryVec = embedLocal(query)
  const localQueryNorm = l2Norm(localQueryVec) || 1
  const queryLower = query.toLowerCase()

  const scored: KbSearchHit[] = []
  for (const row of rows) {
    const chunkVec = fromBuffer(row.embedding)
    let score = 0
    if (apiQueryVec && chunkVec.length === apiQueryVec.length) {
      let dot = 0
      for (let i = 0; i < chunkVec.length; i++) dot += chunkVec[i] * apiQueryVec[i]
      score = dot / ((row.norm || 1) * apiQueryNorm)
    } else if (chunkVec.length === localQueryVec.length) {
      let dot = 0
      for (let i = 0; i < chunkVec.length; i++) dot += chunkVec[i] * localQueryVec[i]
      score = dot / ((row.norm || 1) * localQueryNorm)
    } else {
      // Cross-dimension fallback: compute local similarity on the fly
      const fallbackVec = embedLocal(row.text)
      const fallbackNorm = l2Norm(fallbackVec) || 1
      let dot = 0
      for (let i = 0; i < LOCAL_DIMS; i++) dot += fallbackVec[i] * localQueryVec[i]
      score = dot / (fallbackNorm * localQueryNorm)
    }

    // Mild exact substring boost so exact proper nouns rank cleanly
    if (queryLower.length >= 2 && row.text.toLowerCase().includes(queryLower)) {
      score += 0.12
    }

    scored.push({
      docId: row.doc_id,
      source: row.source,
      chunkIndex: row.chunk_index,
      text: row.text,
      score: Math.round(score * 10000) / 10000,
    })
  }

  scored.sort((a, b) => b.score - a.score)
  return {
    hits: scored.slice(0, topK),
    totalScanned: rows.length,
  }
}
