import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Database } from '../storage/db'
import type { WorkflowEngine } from '../engine/engine'
import type { WorkspaceEvent } from '../mcp/mcp'

export interface RouteContext {
  req: IncomingMessage
  res: ServerResponse
  url: URL
  pathname: string
  method: string
  host: string
  port: number
  db: Database
  engine: WorkflowEngine
  workspaceListeners: Set<(ev: WorkspaceEvent) => void>
  emitWorkspace: (ev: WorkspaceEvent) => void
}

export type RouteHandler = (ctx: RouteContext) => Promise<boolean>

export function setCors(res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Mcp-Session-Id, X-File-Name, X-Mc-Meta, X-Mc-Body-Meta',
  )
}

export function sendJson(res: ServerResponse, status: number, body: unknown) {
  setCors(res)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim()
  if (!raw) return undefined
  return JSON.parse(raw)
}

export async function readRawBody(req: IncomingMessage, maxBytes?: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  await new Promise<void>((resolveRead, rejectRead) => {
    req.on('data', (chunk: Buffer) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.length
      if (maxBytes && total > maxBytes) {
        rejectRead(new Error(`文件体积超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限`))
        req.destroy()
        return
      }
      chunks.push(buf)
    })
    req.on('end', () => resolveRead())
    req.on('error', (err) => rejectRead(err))
  })
  return Buffer.concat(chunks)
}

export function revealInFileManager(filePath: string, fallbackDir: string): string {
  const hasFile = Boolean(filePath && existsSync(filePath))
  if (process.platform === 'win32') {
    const args = hasFile ? [`/select,${filePath}`] : [fallbackDir]
    const child = spawn('explorer.exe', args, { detached: true, stdio: 'ignore' })
    child.unref()
  } else if (process.platform === 'darwin') {
    const args = hasFile ? ['-R', filePath] : [fallbackDir]
    const child = spawn('open', args, { detached: true, stdio: 'ignore' })
    child.unref()
  } else {
    const child = spawn('xdg-open', [fallbackDir], { detached: true, stdio: 'ignore' })
    child.unref()
  }
  return hasFile ? filePath : fallbackDir
}
