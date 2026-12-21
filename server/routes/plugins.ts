import { existsSync, readFileSync } from 'node:fs'
import { dirname, extname } from 'node:path'
import {
  defaultPluginsDir,
  ensurePluginProxyTarget,
  executePluginNodeDirect,
  getPluginById,
  installPluginFromDirectory,
  installPluginFromZipBuffer,
  listPlugins,
  reloadPlugins,
  resolvePluginsDir,
  resolvePluginUiAsset,
  setCustomPluginsDir,
  togglePlugin,
  uninstallPlugin,
  updatePluginConfig,
} from '../plugins/pluginManager'
import { cacheMediaBuffer } from '../storage/mediaCache'
import { readJsonBody, revealInFileManager, sendJson, setCors, type RouteContext } from './router'
import type { WidgetValue } from '../../src/types/graph'

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

export async function handlePluginRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname } = ctx
  if (pathname !== '/api/plugins' && !pathname.startsWith('/api/plugins/')) return false

  // ALL /api/plugins/:id/proxy/* — 同源反向代理（自动读取 runtime.json 并注入令牌）
  const proxyMatch = pathname.match(/^\/api\/plugins\/([^/]+)\/proxy(?:(\/.*))?$/)
  if (proxyMatch) {
    if (req.method === 'OPTIONS') {
      setCors(res)
      res.writeHead(204)
      res.end()
      return true
    }
    const pluginId = decodeURIComponent(proxyMatch[1]!)
    const subPath = proxyMatch[2] || '/'
    let target
    try {
      target = await ensurePluginProxyTarget(pluginId)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      sendJson(res, 503, { code: 503, message: msg, error: msg })
      return true
    }
    try {
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) {
        if (!v) continue
        const lower = k.toLowerCase()
        if (lower === 'host' || lower === 'connection' || lower === 'content-length' || lower === 'origin' || lower === 'referer') {
          continue
        }
        headers.set(k, Array.isArray(v) ? v.join(', ') : v)
      }
      const method = (req.method || 'GET').toUpperCase()
      const hasBody = method !== 'GET' && method !== 'HEAD'
      let bodyBuf: Buffer | undefined
      if (hasBody) {
        const chunks: Buffer[] = []
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        }
        if (chunks.length > 0) bodyBuf = Buffer.concat(chunks)
      }
      const doForward = async (t: typeof target) => {
        const upstreamUrl = new URL(`${t.baseUrl}${subPath}${url.search}`)
        if (t.token && t.tokenQuery && !upstreamUrl.searchParams.has(t.tokenQuery)) {
          upstreamUrl.searchParams.set(t.tokenQuery, t.token)
        }
        const fwdHeaders = new Headers(headers)
        if (t.token && t.tokenHeader) {
          fwdHeaders.set(t.tokenHeader, t.token)
        }
        return fetch(upstreamUrl, {
          method,
          headers: fwdHeaders,
          body: bodyBuf ? new Uint8Array(bodyBuf) : undefined,
          redirect: 'manual',
        })
      }
      let upstreamRes: Response
      try {
        upstreamRes = await doForward(target)
      } catch (err) {
        if (err instanceof Error && /ECONNREFUSED|fetch failed/i.test(err.message)) {
          target = await ensurePluginProxyTarget(pluginId, { forceRestart: true })
          upstreamRes = await doForward(target)
        } else {
          throw err
        }
      }
      const respHeaders: Record<string, string> = {}
      for (const key of ['content-type', 'cache-control', 'etag', 'last-modified', 'content-length', 'content-range', 'accept-ranges']) {
        const val = upstreamRes.headers.get(key)
        if (val) respHeaders[key] = val
      }
      setCors(res)
      res.writeHead(upstreamRes.status, respHeaders)
      if (method === 'HEAD') {
        res.end()
        return true
      }
      const ab = await upstreamRes.arrayBuffer()
      res.end(Buffer.from(ab))
    } catch (err) {
      const msg =
        err instanceof Error && /ECONNREFUSED|fetch failed/i.test(err.message)
          ? '后端服务未启动或连接失败，请确认对应程序已运行'
          : err instanceof Error
            ? err.message
            : String(err)
      sendJson(res, 503, { code: 503, message: msg, error: msg })
    }
    return true
  }

  // POST /api/plugins/:id/run/:nodeKey — 由插件 UI 直接调用自身节点执行器
  const runMatch = pathname.match(/^\/api\/plugins\/([^/]+)\/run\/([^/]+)$/)
  if (runMatch && req.method === 'POST') {
    const pluginId = decodeURIComponent(runMatch[1]!)
    const nodeKey = decodeURIComponent(runMatch[2]!)
    const body = (await readJsonBody(req)) as {
      inputs?: Record<string, string>
      widgets?: Record<string, WidgetValue>
    } | undefined
    const hostHeader = req.headers.host || `127.0.0.1:${process.env.PORT || '8188'}`
    try {
      const result = await executePluginNodeDirect({
        pluginId,
        nodeKey,
        inputs: body?.inputs,
        widgets: body?.widgets,
        hostBaseUrl: `http://${hostHeader}`,
      })
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // POST /api/plugins/:id/reveal-local — 在系统文件管理器中定位本地文件/目录
  const revealLocalMatch = pathname.match(/^\/api\/plugins\/([^/]+)\/reveal-local$/)
  if (revealLocalMatch && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { path?: string } | undefined
    const targetPath = (body?.path ?? '').trim()
    if (!targetPath) {
      sendJson(res, 400, { error: '缺少本地路径' })
      return true
    }
    try {
      const opened = revealInFileManager(targetPath, existsSync(targetPath) ? dirname(targetPath) : targetPath)
      sendJson(res, 200, { ok: true, path: opened })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // GET /api/plugins/:id/ui/* — 静态托管插件前端页面与资源
  const uiMatch = pathname.match(/^\/api\/plugins\/([^/]+)\/ui(?:\/(.*))?$/)
  if (uiMatch && req.method === 'GET') {
    const pluginId = decodeURIComponent(uiMatch[1]!)
    const subPath = uiMatch[2] ?? ''
    const filePath = resolvePluginUiAsset(pluginId, subPath)
    if (!filePath) {
      sendJson(res, 404, { error: '插件资源不存在' })
      return true
    }
    const ext = extname(filePath).toLowerCase()
    const mime = MIME_MAP[ext] ?? 'application/octet-stream'
    let buf = readFileSync(filePath)
    // 若为插件入口 HTML 且插件配置了反向代理，自动注入同源代理地址与嵌入标记
    if ((ext === '.html' || ext === '.htm') && (!subPath || subPath.endsWith('.html') || subPath.endsWith('.htm'))) {
      const plugin = getPluginById(pluginId)
      if (plugin?.manifest.proxy) {
        const proxyBase = `/api/plugins/${encodeURIComponent(pluginId)}/proxy`
        const injectScript = `<script>window.__CF_PLUGIN_ID__=${JSON.stringify(pluginId)};window.__CF_PLUGIN_EMBED__=true;window.__CF_HOST_BASE__="";window.__MATERIAL_API_BASE__=${JSON.stringify(proxyBase)};</script>`
        const html = buf.toString('utf-8')
        const injected = /<head([^>]*)>/i.test(html)
          ? html.replace(/<head([^>]*)>/i, `<head$1>${injectScript}`)
          : `${injectScript}${html}`
        buf = Buffer.from(injected, 'utf-8')
      }
    }
    setCors(res)
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'no-cache',
    })
    res.end(buf)
    return true
  }

  // GET /api/plugins — 获取已安装插件列表
  if (pathname === '/api/plugins' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      pluginsDir: resolvePluginsDir(),
      defaultPluginsDir: defaultPluginsDir(),
      plugins: listPlugins(),
    })
    return true
  }

  // POST /api/plugins/reload — 重新扫描并同步执行器
  if (pathname === '/api/plugins/reload' && req.method === 'POST') {
    try {
      const plugins = reloadPlugins()
      sendJson(res, 200, { ok: true, plugins })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // POST /api/plugins/dir — 修改插件目录
  if (pathname === '/api/plugins/dir' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { dir?: string }
    try {
      setCustomPluginsDir(typeof body?.dir === 'string' ? body.dir : '')
      const plugins = reloadPlugins()
      sendJson(res, 200, {
        ok: true,
        pluginsDir: resolvePluginsDir(),
        defaultPluginsDir: defaultPluginsDir(),
        plugins,
      })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // POST /api/plugins/reveal — 在文件管理器中打开插件目录
  if (pathname === '/api/plugins/reveal' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { path?: string }
    const target = revealInFileManager(body?.path || '', resolvePluginsDir())
    sendJson(res, 200, { ok: true, path: target })
    return true
  }

  // POST /api/plugins/install-dir — 从本地目录导入插件
  if (pathname === '/api/plugins/install-dir' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { dir?: string; copy?: boolean }
    try {
      if (!body?.dir?.trim()) {
        sendJson(res, 400, { error: '请提供插件目录路径' })
        return true
      }
      const plugin = installPluginFromDirectory({
        dir: body.dir.trim(),
        copy: Boolean(body.copy),
      })
      sendJson(res, 200, { ok: true, plugin, plugins: listPlugins() })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // POST /api/plugins/install-zip — 从 ZIP 导入插件
  if (pathname === '/api/plugins/install-zip' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { zipBase64?: string; fileName?: string }
    try {
      if (!body?.zipBase64) {
        sendJson(res, 400, { error: '请上传插件 ZIP 文件' })
        return true
      }
      const plugin = await installPluginFromZipBuffer({
        zipBase64: body.zipBase64,
        fileName: body.fileName,
      })
      sendJson(res, 200, { ok: true, plugin, plugins: listPlugins() })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // POST /api/plugins/toggle — 启用或禁用插件
  if (pathname === '/api/plugins/toggle' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { id?: string; enabled?: boolean }
    try {
      if (!body?.id) {
        sendJson(res, 400, { error: '缺少插件 id' })
        return true
      }
      const plugins = togglePlugin(body.id, Boolean(body.enabled))
      sendJson(res, 200, { ok: true, plugins })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // PUT /api/plugins/config — 保存插件配置
  if (pathname === '/api/plugins/config' && req.method === 'PUT') {
    const body = (await readJsonBody(req)) as { id?: string; config?: Record<string, WidgetValue> }
    try {
      if (!body?.id) {
        sendJson(res, 400, { error: '缺少插件 id' })
        return true
      }
      const plugins = updatePluginConfig(body.id, body.config ?? {})
      sendJson(res, 200, { ok: true, plugins })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // DELETE /api/plugins?id=xxx — 卸载插件
  if (pathname === '/api/plugins' && req.method === 'DELETE') {
    const id = url.searchParams.get('id') ?? ''
    try {
      if (!id) {
        sendJson(res, 400, { error: '缺少插件 id' })
        return true
      }
      const plugins = uninstallPlugin(id)
      sendJson(res, 200, { ok: true, plugins })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // POST /api/plugins/save-asset — 将插件导出的图片/视频/HTML 统一写入素材目录
  if (pathname === '/api/plugins/save-asset' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as {
      pluginId?: string
      dataUrl?: string
      kind?: 'image' | 'video' | 'audio' | 'html'
      nodeTitle?: string
    }
    try {
      const raw = body?.dataUrl?.trim()
      if (!raw) {
        sendJson(res, 400, { error: '缺少素材数据 dataUrl' })
        return true
      }
      const match = raw.match(/^data:([^;]+);base64,(.+)$/)
      if (!match) {
        sendJson(res, 400, { error: '仅支持 base64 dataUrl 格式' })
        return true
      }
      const mime = match[1]!
      const buffer = Buffer.from(match[2]!, 'base64')
      const kind =
        body?.kind ??
        (mime.startsWith('video/')
          ? 'video'
          : mime.startsWith('audio/')
            ? 'audio'
            : mime.includes('html')
              ? 'html'
              : 'image')
      const mediaUrl = await cacheMediaBuffer({
        kind,
        buffer,
        mime,
        nodeTitle: body?.nodeTitle || body?.pluginId || '插件导出',
      })
      sendJson(res, 200, { ok: true, url: mediaUrl })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  return false
}
