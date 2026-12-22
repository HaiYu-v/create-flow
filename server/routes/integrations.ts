import { mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { isBrowserId, isSiteId } from '../../src/data/siteSessions'
import { pickSystemDirectory, pickSystemSaveFile } from '../runners/directoryPicker'
import { exportHtmlToPdf } from '../runners/pdfExporter'
import {
  douyinLoginBegin,
  douyinLoginComplete,
  douyinLogout,
  getDouyinStatus,
  installDouyinCli,
} from '../runners/douyinCliRunner'
import {
  gitClearRepo,
  gitCommitArgumentDag,
  gitCommitCanvas,
  gitDiffRepo,
  gitLogRepo,
  gitRestoreArgumentDag,
  gitRestoreCanvas,
  type ArgumentDagGitPayload,
  type CanvasGitPayload,
} from '../runners/gitRunner'
import {
  deletePythonScriptInDir,
  listPythonScriptsInDir,
  resolvePythonScriptsDir,
  runPythonScript,
  savePythonScriptInDir,
} from '../runners/pythonScriptRunner'
import {
  checkSiteSessionLogin,
  detectInstalledBrowsers,
  launchSiteSession,
  removeSessionProfileDir,
} from '../runners/siteSessionRunner'
import {
  getWechatAccountStatus,
  pollWechatQrStatus,
  pollWechatUpdates,
  sendWechatTextMessage,
  startWechatQrLogin,
  unbindWechatAccount,
} from '../runners/wechatIlink'
import { readJsonBody, revealInFileManager, sendJson, type RouteContext } from './router'

export async function handleIntegrationRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname } = ctx

  // --- Site Sessions (Browser Profiles) ---
  if (req.method === 'GET' && pathname === '/api/site-sessions/browsers') {
    sendJson(res, 200, { browsers: detectInstalledBrowsers() })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/site-sessions/launch') {
    const body = (await readJsonBody(req)) as {
      browser?: unknown
      site?: unknown
      sessionId?: unknown
      profileMode?: unknown
      profileDirectory?: unknown
      url?: unknown
    } | undefined
    if (
      !body ||
      !isBrowserId(body.browser) ||
      !isSiteId(body.site) ||
      typeof body.sessionId !== 'string' ||
      !body.sessionId.trim()
    ) {
      sendJson(res, 400, { error: '参数无效：需要 browser、site、sessionId' })
      return true
    }
    try {
      const result = await launchSiteSession({
        browser: body.browser,
        site: body.site,
        sessionId: body.sessionId.trim(),
        profileMode: body.profileMode === 'isolated' ? 'isolated' : 'native',
        profileDirectory: typeof body.profileDirectory === 'string' ? body.profileDirectory : undefined,
        url: typeof body.url === 'string' ? body.url : undefined,
      })
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/site-sessions/check') {
    const body = (await readJsonBody(req)) as {
      browser?: unknown
      site?: unknown
      sessionId?: unknown
      profileMode?: unknown
      profileDirectory?: unknown
    } | undefined
    if (
      !body ||
      !isBrowserId(body.browser) ||
      !isSiteId(body.site) ||
      typeof body.sessionId !== 'string' ||
      !body.sessionId.trim()
    ) {
      sendJson(res, 400, { error: '参数无效：需要 browser、site、sessionId' })
      return true
    }
    try {
      const result = await checkSiteSessionLogin({
        browser: body.browser,
        site: body.site,
        sessionId: body.sessionId.trim(),
        profileMode: body.profileMode === 'isolated' ? 'isolated' : 'native',
        profileDirectory: typeof body.profileDirectory === 'string' ? body.profileDirectory : undefined,
      })
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        status: 'error',
        detail: err instanceof Error ? err.message : String(err),
        checkedAt: Date.now(),
      })
    }
    return true
  }

  if (req.method === 'DELETE' && pathname === '/api/site-sessions/profile') {
    const body = (await readJsonBody(req)) as {
      browser?: unknown
      site?: unknown
      sessionId?: unknown
    } | undefined
    if (
      !body ||
      !isBrowserId(body.browser) ||
      !isSiteId(body.site) ||
      typeof body.sessionId !== 'string' ||
      !body.sessionId.trim()
    ) {
      sendJson(res, 400, { error: '参数无效' })
      return true
    }
    const removed = removeSessionProfileDir(body.browser, body.site, body.sessionId.trim())
    sendJson(res, 200, { ok: true, removed })
    return true
  }

  // --- Tool CLI: 抖音开放 CLI ---
  if (pathname.startsWith('/api/douyin/') && req.method === 'POST') {
    try {
      const body = (await readJsonBody(req).catch(() => ({}))) as { force?: boolean }
      if (pathname === '/api/douyin/install') {
        const out = await installDouyinCli(body?.force === true)
        sendJson(res, out.ok ? 200 : 500, { ...out, status: await getDouyinStatus() })
        return true
      }
      if (pathname === '/api/douyin/login/begin') {
        sendJson(res, 200, await douyinLoginBegin(body?.force === true))
        return true
      }
      if (pathname === '/api/douyin/login/complete') {
        sendJson(res, 200, await douyinLoginComplete())
        return true
      }
      if (pathname === '/api/douyin/logout') {
        const out = await douyinLogout()
        sendJson(res, 200, { ...out, status: await getDouyinStatus() })
        return true
      }
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      return true
    }
  }
  if (pathname === '/api/douyin/status' && req.method === 'GET') {
    try {
      sendJson(res, 200, await getDouyinStatus())
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Git Version Control for Canvas Storyboard ---
  if (req.method === 'POST' && pathname === '/api/git/log') {
    try {
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        repoDir?: string
        branch?: string
        fallbackName?: string
        limit?: number
      }
      const out = await gitLogRepo(body ?? {})
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/git/commit-canvas') {
    try {
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        repoDir?: string
        branch?: string
        fallbackName?: string
        message?: string
        payload?: CanvasGitPayload
      }
      const out = await gitCommitCanvas({
        repoDir: body?.repoDir,
        branch: body?.branch,
        fallbackName: body?.fallbackName,
        message: body?.message ?? '',
        payload: body?.payload ?? { items: [] },
      })
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/git/restore-canvas') {
    try {
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        repoDir?: string
        fallbackName?: string
        commitHash?: string
      }
      const out = await gitRestoreCanvas({
        repoDir: body?.repoDir,
        fallbackName: body?.fallbackName,
        commitHash: body?.commitHash ?? '',
      })
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/git/commit-argument-dag') {
    try {
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        repoDir?: string
        branch?: string
        fallbackName?: string
        message?: string
        payload?: ArgumentDagGitPayload
      }
      const out = await gitCommitArgumentDag({
        repoDir: body?.repoDir,
        branch: body?.branch,
        fallbackName: body?.fallbackName,
        message: body?.message ?? '',
        payload: body?.payload ?? { topic: '', nodes: [], links: [], narrativeOrder: [], article: '' },
      })
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/git/restore-argument-dag') {
    try {
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        repoDir?: string
        fallbackName?: string
        commitHash?: string
      }
      const out = await gitRestoreArgumentDag({
        repoDir: body?.repoDir,
        fallbackName: body?.fallbackName,
        commitHash: body?.commitHash ?? '',
      })
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/git/diff') {
    try {
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        repoDir?: string
        fallbackName?: string
        commitHash?: string
      }
      const out = await gitDiffRepo(body ?? {})
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (req.method === 'POST' && pathname === '/api/git/clear') {
    try {
      const body = (await readJsonBody(req).catch(() => ({}))) as {
        repoDir?: string
        branch?: string
        fallbackName?: string
      }
      const out = await gitClearRepo(body ?? {})
      sendJson(res, 200, out)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- System Native Directory Picker ---
  if (req.method === 'POST' && pathname === '/api/system/pick-directory') {
    const body = (await readJsonBody(req)) as { initialDir?: string; title?: string } | undefined
    try {
      const result = await pickSystemDirectory({
        initialDir: typeof body?.initialDir === 'string' ? body.initialDir : undefined,
        title: typeof body?.title === 'string' ? body.title : undefined,
      })
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        cancelled: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    return true
  }

  // --- Export Rendered Markdown HTML to PDF ---
  if (req.method === 'POST' && pathname === '/api/export/markdown-pdf') {
    const body = (await readJsonBody(req)) as
      | {
          html?: string
          defaultFileName?: string
          initialDir?: string
          outputPath?: string
          title?: string
        }
      | undefined
    const html = typeof body?.html === 'string' ? body.html : ''
    if (!html.trim()) {
      sendJson(res, 400, { ok: false, error: '没有可导出的正文内容' })
      return true
    }
    try {
      let targetPath = typeof body?.outputPath === 'string' ? body.outputPath.trim() : ''
      if (!targetPath) {
        const picked = await pickSystemSaveFile({
          initialDir: typeof body?.initialDir === 'string' ? body.initialDir : undefined,
          defaultFileName:
            typeof body?.defaultFileName === 'string' && body.defaultFileName.trim()
              ? body.defaultFileName.trim()
              : 'article.pdf',
          title: typeof body?.title === 'string' ? body.title : '导出 PDF',
          filter: 'PDF 文件 (*.pdf)|*.pdf|所有文件 (*.*)|*.*',
          defaultExt: 'pdf',
        })
        if (!picked.ok) {
          sendJson(res, 500, { ok: false, cancelled: false, error: picked.error || '打开保存对话框失败' })
          return true
        }
        if (picked.cancelled || !picked.path) {
          sendJson(res, 200, { ok: true, cancelled: true })
          return true
        }
        targetPath = picked.path
      }
      if (!/\.pdf$/i.test(targetPath)) {
        targetPath = `${targetPath}.pdf`
      }
      const exported = await exportHtmlToPdf({ html, outputPath: targetPath })
      sendJson(res, 200, { ok: true, cancelled: false, ...exported })
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        cancelled: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    return true
  }

  // --- 微信 iLink Bot 扫码绑定与消息收发 ---
  if (pathname === '/api/wechat/status' && req.method === 'GET') {
    const nodeId = (url.searchParams.get('nodeId') ?? 'default').trim()
    sendJson(res, 200, { ok: true, account: getWechatAccountStatus(nodeId) })
    return true
  }

  if (pathname === '/api/wechat/qr/start' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { baseUrl?: string }
    try {
      const qr = await startWechatQrLogin(typeof body?.baseUrl === 'string' ? body.baseUrl : undefined)
      sendJson(res, 200, { ok: true, ...qr })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/wechat/qr/poll' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as {
      nodeId?: string
      qrcode?: string
      baseUrl?: string
    }
    try {
      const result = await pollWechatQrStatus({
        nodeId: String(body?.nodeId ?? 'default'),
        qrcode: String(body?.qrcode ?? ''),
        baseUrl: typeof body?.baseUrl === 'string' ? body.baseUrl : undefined,
      })
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/wechat/unbind' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { nodeId?: string }
    sendJson(res, 200, { ok: true, account: unbindWechatAccount(String(body?.nodeId ?? 'default')) })
    return true
  }

  if (pathname === '/api/wechat/updates' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { nodeId?: string }
    try {
      const result = await pollWechatUpdates(String(body?.nodeId ?? 'default'))
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/wechat/send' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as {
      nodeId?: string
      text?: string
      toUserId?: string
      contextToken?: string
    }
    try {
      const result = await sendWechatTextMessage({
        nodeId: String(body?.nodeId ?? 'default'),
        text: String(body?.text ?? ''),
        toUserId: typeof body?.toUserId === 'string' ? body.toUserId : undefined,
        contextToken: typeof body?.contextToken === 'string' ? body.contextToken : undefined,
      })
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  // --- Python Scripts Directory CRUD & Manual Test Run ---
  if (pathname === '/api/python/scripts/reveal' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { dir?: string; nodeId?: string; name?: string }
    const targetDir = resolvePythonScriptsDir(
      typeof body?.dir === 'string' ? body.dir : undefined,
      typeof body?.nodeId === 'string' ? body.nodeId : undefined,
    )
    try {
      mkdirSync(targetDir, { recursive: true })
    } catch {
      /* ignore */
    }
    const safeName = typeof body?.name === 'string' ? basename(body.name.trim()) : ''
    const filePath = safeName ? join(targetDir, safeName) : ''
    try {
      const openedPath = revealInFileManager(filePath, targetDir)
      sendJson(res, 200, { ok: true, path: openedPath })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/python/scripts') {
    if (req.method === 'GET') {
      const dirParam = url.searchParams.get('dir') ?? ''
      const nodeIdParam = url.searchParams.get('nodeId') ?? ''
      try {
        const result = await listPythonScriptsInDir(dirParam, nodeIdParam)
        sendJson(res, 200, result)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }

    if (req.method === 'POST') {
      const body = (await readJsonBody(req)) as {
        dir?: string
        nodeId?: string
        name?: string
        code?: string
        description?: string
        previousName?: string
      }
      const name = typeof body?.name === 'string' ? body.name.trim() : ''
      const code = typeof body?.code === 'string' ? body.code : ''
      const nodeId = typeof body?.nodeId === 'string' ? body.nodeId : undefined
      if (!name) {
        sendJson(res, 400, { error: '脚本名称不能为空' })
        return true
      }
      try {
        const saved = await savePythonScriptInDir({
          nodeDir: typeof body?.dir === 'string' ? body.dir : undefined,
          nodeId,
          name,
          code,
          description: typeof body?.description === 'string' ? body.description : undefined,
          previousName: typeof body?.previousName === 'string' ? body.previousName : undefined,
        })
        const listed = await listPythonScriptsInDir(
          typeof body?.dir === 'string' ? body.dir : undefined,
          nodeId,
        )
        sendJson(res, 200, { ok: true, ...saved, scripts: listed.scripts })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }

    if (req.method === 'DELETE') {
      const body = (await readJsonBody(req)) as { dir?: string; nodeId?: string; name?: string }
      const name = typeof body?.name === 'string' ? body.name.trim() : ''
      const nodeId = typeof body?.nodeId === 'string' ? body.nodeId : undefined
      if (!name) {
        sendJson(res, 400, { error: '脚本名称不能为空' })
        return true
      }
      try {
        const del = await deletePythonScriptInDir(
          typeof body?.dir === 'string' ? body.dir : undefined,
          name,
          nodeId,
        )
        const listed = await listPythonScriptsInDir(
          typeof body?.dir === 'string' ? body.dir : undefined,
          nodeId,
        )
        sendJson(res, 200, { ok: true, ...del, scripts: listed.scripts })
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
  }

  if (req.method === 'POST' && pathname === '/api/python/run') {
    const body = (await readJsonBody(req)) as {
      code?: string
      dir?: string
      stdin?: string
      args?: string[]
      timeoutMs?: number
    }
    const code = typeof body?.code === 'string' ? body.code : ''
    if (!code.trim()) {
      sendJson(res, 400, { error: '脚本内容不能为空' })
      return true
    }
    try {
      const result = await runPythonScript(code, {
        dir: typeof body?.dir === 'string' ? body.dir : undefined,
        stdin: typeof body?.stdin === 'string' ? body.stdin : undefined,
        args: Array.isArray(body?.args) ? body.args.map(String) : undefined,
        timeoutMs: typeof body?.timeoutMs === 'number' ? body.timeoutMs : 30_000,
      })
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  return false
}
