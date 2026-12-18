import { execFile } from 'node:child_process'
import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

interface CachedProxy {
  url: string | null
  expiresAt: number
}

let cachedProxy: CachedProxy = { url: null, expiresAt: 0 }
let installed = false

function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!h) return true
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0') return true
  if (h.endsWith('.local') || h.endsWith('.localhost')) return true
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true
  return false
}

function parseProxyServerValue(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  // 支持 Windows 注册表分协议格式：http=127.0.0.1:7890;https=127.0.0.1:7890
  if (trimmed.includes('=')) {
    const map: Record<string, string> = {}
    for (const part of trimmed.split(';')) {
      const idx = part.indexOf('=')
      if (idx <= 0) continue
      const k = part.slice(0, idx).trim().toLowerCase()
      const v = part.slice(idx + 1).trim()
      if (k && v) map[k] = v
    }
    const chosen = map.https || map.http || Object.values(map)[0]
    if (!chosen) return null
    return /^https?:\/\//i.test(chosen) ? chosen : `http://${chosen}`
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
}

export async function detectSystemProxyUrl(): Promise<string | null> {
  const now = Date.now()
  if (now < cachedProxy.expiresAt) return cachedProxy.url

  const envProxy = (
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    ''
  ).trim()
  if (envProxy) {
    const normalized = /^https?:\/\//i.test(envProxy) ? envProxy : `http://${envProxy}`
    cachedProxy = { url: normalized, expiresAt: now + 15_000 }
    return normalized
  }

  if (process.platform === 'win32') {
    try {
      const { stdout: enableOut } = await execFileAsync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyEnable'],
        { windowsHide: true, timeout: 2500 },
      )
      if (/0x1\b/i.test(enableOut)) {
        const { stdout: serverOut } = await execFileAsync(
          'reg',
          ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer'],
          { windowsHide: true, timeout: 2500 },
        )
        const m = /ProxyServer\s+REG_SZ\s+(.+)/i.exec(serverOut)
        const parsed = m?.[1] ? parseProxyServerValue(m[1]) : null
        cachedProxy = { url: parsed, expiresAt: now + 15_000 }
        return parsed
      }
    } catch {
      /* ignore registry query errors */
    }
  }

  cachedProxy = { url: null, expiresAt: now + 15_000 }
  return null
}

async function normalizeRequestBody(body: BodyInit | null | undefined): Promise<Buffer | null> {
  if (body === null || body === undefined) return null
  if (typeof body === 'string') return Buffer.from(body, 'utf-8')
  if (Buffer.isBuffer(body)) return body
  if (body instanceof ArrayBuffer) return Buffer.from(body)
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  }
  if (body instanceof URLSearchParams) return Buffer.from(body.toString(), 'utf-8')
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return Buffer.from(await body.arrayBuffer())
  }
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) chunks.push(value)
    }
    return Buffer.concat(chunks)
  }
  return Buffer.from(String(body), 'utf-8')
}

function incomingMessageToResponse(res: http.IncomingMessage): Response {
  const status = res.statusCode ?? 502
  const statusText = res.statusMessage ?? ''
  const headers = new Headers()
  for (const [k, v] of Object.entries(res.headers)) {
    if (v === undefined) continue
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item)
    } else {
      headers.set(k, v)
    }
  }

  // 204 / 205 / 304 响应不允许带 body
  if (status === 204 || status === 205 || status === 304) {
    res.resume()
    return new Response(null, { status, statusText, headers })
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      res.on('data', (chunk: Buffer) => {
        try {
          controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))
        } catch {
          /* already closed */
        }
      })
      res.on('end', () => {
        try {
          controller.close()
        } catch {
          /* already closed */
        }
      })
      res.on('error', (err) => {
        try {
          controller.error(err)
        } catch {
          /* already closed */
        }
      })
    },
    cancel() {
      res.destroy()
    },
  })

  return new Response(stream, { status, statusText, headers })
}

async function fetchViaHttpProxy(
  targetUrl: URL,
  proxyUrlStr: string,
  method: string,
  headersObj: Record<string, string>,
  bodyBuf: Buffer | null,
  signal?: AbortSignal | null,
): Promise<Response> {
  const proxy = new URL(proxyUrlStr)
  const proxyHost = proxy.hostname
  const proxyPort = Number(proxy.port || (proxy.protocol === 'https:' ? 443 : 80))
  const proxyAuth =
    proxy.username || proxy.password
      ? `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}`
      : undefined

  const reqHeaders: Record<string, string> = { ...headersObj }
  delete reqHeaders['content-length']
  delete reqHeaders['host']
  // 避免未解压的压缩流直接交给消费方
  reqHeaders['accept-encoding'] = 'identity'
  if (bodyBuf && bodyBuf.byteLength > 0) {
    reqHeaders['content-length'] = String(bodyBuf.byteLength)
  }

  if (targetUrl.protocol === 'http:') {
    if (proxyAuth) reqHeaders['proxy-authorization'] = proxyAuth
    return await new Promise<Response>((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
      const req = http.request(
        {
          host: proxyHost,
          port: proxyPort,
          method,
          path: targetUrl.toString(),
          headers: { ...reqHeaders, host: targetUrl.host },
        },
        (res) => resolve(incomingMessageToResponse(res)),
      )
      const onAbort = () => {
        req.destroy(new DOMException('Aborted', 'AbortError'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      req.on('close', () => signal?.removeEventListener('abort', onAbort))
      req.on('error', reject)
      if (bodyBuf && bodyBuf.byteLength > 0) req.write(bodyBuf)
      req.end()
    })
  }

  const targetPort = Number(targetUrl.port || 443)
  return await new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    let settled = false
    const fail = (err: unknown) => {
      if (settled) return
      settled = true
      reject(err)
    }

    const connectReq = http.request({
      host: proxyHost,
      port: proxyPort,
      method: 'CONNECT',
      path: `${targetUrl.hostname}:${targetPort}`,
      headers: {
        Host: `${targetUrl.hostname}:${targetPort}`,
        ...(proxyAuth ? { 'Proxy-Authorization': proxyAuth } : {}),
      },
    })

    const onAbortConnect = () => {
      connectReq.destroy(new DOMException('Aborted', 'AbortError'))
      fail(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbortConnect, { once: true })

    connectReq.on('connect', (connectRes, socket) => {
      signal?.removeEventListener('abort', onAbortConnect)
      if (connectRes.statusCode !== 200) {
        socket.destroy()
        return fail(new Error(`代理 CONNECT 失败 (HTTP ${connectRes.statusCode})`))
      }
      const tlsSocket = tls.connect({
        socket,
        servername: targetUrl.hostname,
      })
      const req = https.request(
        {
          host: targetUrl.hostname,
          port: targetPort,
          method,
          path: `${targetUrl.pathname}${targetUrl.search}`,
          headers: { ...reqHeaders, host: targetUrl.host },
          createConnection: () => tlsSocket,
        },
        (res) => {
          if (settled) return
          settled = true
          resolve(incomingMessageToResponse(res))
        },
      )
      const onAbortReq = () => {
        req.destroy(new DOMException('Aborted', 'AbortError'))
        fail(new DOMException('Aborted', 'AbortError'))
      }
      signal?.addEventListener('abort', onAbortReq, { once: true })
      req.on('close', () => signal?.removeEventListener('abort', onAbortReq))
      req.on('error', fail)
      if (bodyBuf && bodyBuf.byteLength > 0) req.write(bodyBuf)
      req.end()
    })

    connectReq.on('error', (err) => {
      signal?.removeEventListener('abort', onAbortConnect)
      fail(err)
    })
    connectReq.end()
  })
}

/**
 * 为 Node.js 全局 `fetch` 挂载系统代理自动适配（支持流式 SSE 响应）：
 * - 本机/局域网地址始终直连
 * - 外网请求自动读取环境变量或 Windows 系统代理，若代理不可用则自动回退直连
 */
export function installSystemProxyFetch() {
  if (installed) return
  installed = true
  const originalFetch = globalThis.fetch.bind(globalThis)

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    let targetUrl: URL
    try {
      targetUrl = new URL(rawUrl)
    } catch {
      return originalFetch(input, init)
    }
    if (
      (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') ||
      isLocalHost(targetUrl.hostname)
    ) {
      return originalFetch(input, init)
    }

    const proxyUrl = await detectSystemProxyUrl()
    if (!proxyUrl) {
      return originalFetch(input, init)
    }

    const reqObj = input instanceof Request ? input : null
    const method = (init?.method ?? reqObj?.method ?? 'GET').toUpperCase()
    const mergedHeaders = new Headers(reqObj?.headers)
    if (init?.headers) {
      const h = new Headers(init.headers)
      h.forEach((v, k) => mergedHeaders.set(k, v))
    }
    const headersObj: Record<string, string> = {}
    mergedHeaders.forEach((v, k) => {
      headersObj[k.toLowerCase()] = v
    })
    const signal = init?.signal ?? reqObj?.signal ?? undefined
    const bodyBuf =
      init?.body !== undefined
        ? await normalizeRequestBody(init.body)
        : reqObj && reqObj.body
          ? Buffer.from(await reqObj.clone().arrayBuffer())
          : null

    try {
      return await fetchViaHttpProxy(targetUrl, proxyUrl, method, headersObj, bodyBuf, signal)
    } catch (proxyErr) {
      if (signal?.aborted) throw proxyErr
      // 若代理服务未启动或拒绝连接，回退直连
      return originalFetch(input, init)
    }
  }) as typeof fetch
}
