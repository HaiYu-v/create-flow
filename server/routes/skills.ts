import { runTranslateSkill } from '../agent/aiHelpers'
import {
  createRootFolder,
  deleteRootPath,
  deleteSkill,
  getSkillDetail,
  getSkillsRootTree,
  importSkillFromText,
  importSkillsFromGithub,
  importSkillsFromZipBuffer,
  inspectGithubSkills,
  listSkills,
  readRootRelativeFile,
  readSkillFile,
  readSkillStructured,
  renameRootPath,
  revealSkillDir,
  setCustomSkillsDir,
  writeRootRelativeFile,
  writeSkillFile,
} from '../storage/skillStore'
import { readJsonBody, sendJson, type RouteContext } from './router'

export async function handleSkillRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, pathname } = ctx
  if (pathname !== '/api/skills' && !pathname.startsWith('/api/skills/')) return false

  if (pathname === '/api/skills' && req.method === 'GET') {
    const dirParam = url.searchParams.get('dir') ?? ''
    try {
      sendJson(res, 200, { ok: true, ...listSkills(dirParam) })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/dir' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { dir?: string }
    try {
      setCustomSkillsDir(typeof body?.dir === 'string' ? body.dir : '')
      sendJson(res, 200, { ok: true, ...listSkills() })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/detail' && req.method === 'GET') {
    const id = url.searchParams.get('id') ?? ''
    const dirParam = url.searchParams.get('dir') ?? ''
    try {
      sendJson(res, 200, { ok: true, ...getSkillDetail(id, dirParam) })
    } catch (err) {
      sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/structured' && req.method === 'GET') {
    const id = url.searchParams.get('id') ?? ''
    const dirParam = url.searchParams.get('dir') ?? ''
    try {
      sendJson(res, 200, { ok: true, structured: readSkillStructured(id, dirParam) })
    } catch (err) {
      sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/translate' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as {
      id?: string
      dir?: string
      modelConfig?: {
        model: string
        modelProvider?: string
        modelProtocol?: string
        apiBaseUrl?: string
        apiKeyEnv?: string
        cliConfig?: string
        acpConfig?: string
      }
    }
    try {
      const result = await runTranslateSkill({
        skillId: String(body?.id ?? ''),
        dir: typeof body?.dir === 'string' ? body.dir : undefined,
        modelConfig: body?.modelConfig,
      })
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/file') {
    if (req.method === 'GET') {
      const id = url.searchParams.get('id') ?? ''
      const filePath = url.searchParams.get('path') ?? 'SKILL.md'
      const dirParam = url.searchParams.get('dir') ?? ''
      try {
        sendJson(res, 200, { ok: true, ...readSkillFile(id, filePath, dirParam) })
      } catch (err) {
        sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      const body = (await readJsonBody(req)) as {
        id?: string
        path?: string
        content?: string
        dir?: string
      }
      try {
        const saved = writeSkillFile(
          String(body?.id ?? ''),
          String(body?.path ?? 'SKILL.md'),
          String(body?.content ?? ''),
          typeof body?.dir === 'string' ? body.dir : undefined,
        )
        sendJson(res, 200, saved)
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
  }

  if (pathname === '/api/skills/delete' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { id?: string; dir?: string }
    try {
      const deleted = deleteSkill(
        String(body?.id ?? ''),
        typeof body?.dir === 'string' ? body.dir : undefined,
      )
      sendJson(res, 200, { ok: true, deleted })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/reveal' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { id?: string; dir?: string }
    try {
      const opened = revealSkillDir(
        typeof body?.id === 'string' && body.id.trim() ? body.id.trim() : undefined,
        typeof body?.dir === 'string' ? body.dir : undefined,
      )
      sendJson(res, 200, { ok: true, path: opened })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/tree' && req.method === 'GET') {
    const dirParam = url.searchParams.get('dir') ?? ''
    try {
      sendJson(res, 200, { ok: true, ...getSkillsRootTree(dirParam) })
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/root-file') {
    if (req.method === 'GET') {
      const relPath = url.searchParams.get('path') ?? ''
      const dirParam = url.searchParams.get('dir') ?? ''
      try {
        sendJson(res, 200, { ok: true, ...readRootRelativeFile(relPath, dirParam) })
      } catch (err) {
        sendJson(res, 404, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      const body = (await readJsonBody(req)) as {
        path?: string
        content?: string
        dir?: string
        createOnly?: boolean
      }
      try {
        sendJson(
          res,
          200,
          writeRootRelativeFile(
            String(body?.path ?? ''),
            String(body?.content ?? ''),
            typeof body?.dir === 'string' ? body.dir : undefined,
            { createOnly: Boolean(body?.createOnly) },
          ),
        )
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }
  }

  if (pathname === '/api/skills/root-folder' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { path?: string; dir?: string }
    try {
      sendJson(
        res,
        200,
        createRootFolder(String(body?.path ?? ''), typeof body?.dir === 'string' ? body.dir : undefined),
      )
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/root-rename' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { path?: string; newName?: string; dir?: string }
    try {
      sendJson(
        res,
        200,
        renameRootPath(
          String(body?.path ?? ''),
          String(body?.newName ?? ''),
          typeof body?.dir === 'string' ? body.dir : undefined,
        ),
      )
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/root-delete' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { path?: string; dir?: string }
    try {
      const deleted = deleteRootPath(
        String(body?.path ?? ''),
        typeof body?.dir === 'string' ? body.dir : undefined,
      )
      sendJson(res, 200, { ok: true, deleted })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/import/text' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as {
      name?: string
      targetDir?: string
      description?: string
      content?: string
      dir?: string
    }
    try {
      const meta = importSkillFromText({
        name: String(body?.name ?? ''),
        targetDir: typeof body?.targetDir === 'string' ? body.targetDir : undefined,
        description: typeof body?.description === 'string' ? body.description : undefined,
        content: String(body?.content ?? ''),
        dir: typeof body?.dir === 'string' ? body.dir : undefined,
      })
      sendJson(res, 200, { ok: true, skill: meta })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/import/zip' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as {
      zipBase64?: string
      fileName?: string
      targetDir?: string
      dir?: string
    }
    try {
      const skills = await importSkillsFromZipBuffer({
        zipBase64: String(body?.zipBase64 ?? ''),
        fileName: typeof body?.fileName === 'string' ? body.fileName : undefined,
        targetDir: typeof body?.targetDir === 'string' ? body.targetDir : undefined,
        dir: typeof body?.dir === 'string' ? body.dir : undefined,
      })
      sendJson(res, 200, { ok: true, skills })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/import/github/inspect' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as { url?: string }
    try {
      const result = await inspectGithubSkills(String(body?.url ?? ''))
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (pathname === '/api/skills/import/github' && req.method === 'POST') {
    const body = (await readJsonBody(req)) as {
      url?: string
      targetDir?: string
      dir?: string
      selectedPaths?: string[]
    }
    try {
      const skills = await importSkillsFromGithub({
        url: String(body?.url ?? ''),
        targetDir: typeof body?.targetDir === 'string' ? body.targetDir : undefined,
        dir: typeof body?.dir === 'string' ? body.dir : undefined,
        selectedPaths: Array.isArray(body?.selectedPaths) ? body.selectedPaths.map(String) : undefined,
      })
      sendJson(res, 200, { ok: true, skills })
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  return false
}
