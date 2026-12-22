import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { resolveMediaDir } from '../storage/mediaCache'

export interface GitCommitInfo {
  hash: string
  shortHash: string
  date: string
  message: string
}

export interface CanvasGitPayload {
  title?: string
  resolution?: string
  fps?: number
  subtitleLeadMs?: number
  subtitleGapMs?: number
  bgmUrl?: string
  bgmVolume?: number
  sfxVolume?: number
  items: Array<Record<string, unknown>>
}

function sanitizeSegment(raw: string, fallback = 'default'): string {
  const cleaned = raw.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, '-')
  return cleaned.slice(0, 48) || fallback
}

export function resolveGitRepoDir(rawDir?: string, fallbackName = 'canvas-storyboard'): string {
  const trimmed = (rawDir ?? '').trim()
  if (trimmed) return resolve(trimmed)
  return join(resolveMediaDir(), 'git-repos', sanitizeSegment(fallbackName, 'canvas-storyboard'))
}

function runGit(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      'git',
      args,
      {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message || '').trim()
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            rejectPromise(new Error('未检测到本机 git 命令，请先安装 Git 并加入 PATH'))
            return
          }
          rejectPromise(new Error(msg || `git ${args[0]} 执行失败`))
          return
        }
        resolvePromise((stdout ?? '').trim())
      },
    )
  })
}

export async function ensureGitRepo(
  rawDir?: string,
  branch = 'main',
  fallbackName?: string,
): Promise<{ repoDir: string; branch: string }> {
  const repoDir = resolveGitRepoDir(rawDir, fallbackName)
  mkdirSync(repoDir, { recursive: true })
  const targetBranch = (branch || 'main').trim() || 'main'

  if (!existsSync(join(repoDir, '.git'))) {
    try {
      await runGit(repoDir, ['init', '-b', targetBranch])
    } catch {
      await runGit(repoDir, ['init'])
    }
    // 兜底设置本地提交者，避免新环境 git commit 报 user.name / user.email 未配置
    await runGit(repoDir, ['config', 'user.name', 'CreateFlow']).catch(() => {})
    await runGit(repoDir, ['config', 'user.email', 'createflow@local']).catch(() => {})
    await runGit(repoDir, ['config', 'core.quotepath', 'false']).catch(() => {})
  }

  let currentBranch = targetBranch
  try {
    const b = await runGit(repoDir, ['symbolic-ref', '--short', 'HEAD'])
    if (b) currentBranch = b
  } catch {
    /* ignore */
  }
  return { repoDir, branch: currentBranch }
}

function syncCanvasFilesToRepo(repoDir: string, payload: CanvasGitPayload): void {
  const shotsDir = join(repoDir, 'shots')
  mkdirSync(shotsDir, { recursive: true })

  const keepFiles = new Set<string>()
  const manifestShots: Array<{ index: number; id: string; name: string; fileBase: string }> = []

  const items = Array.isArray(payload.items) ? payload.items : []
  items.forEach((item, idx) => {
    const num = String(idx + 1).padStart(2, '0')
    const id = String(item.id ?? `mc-${idx + 1}`)
    const name = String(item.name ?? `分镜 ${idx + 1}`)
    const fileBase = `${num}-${sanitizeSegment(id, `shot-${num}`)}`
    const tsxName = `${fileBase}.tsx`
    const metaName = `${fileBase}.meta.json`
    keepFiles.add(tsxName)
    keepFiles.add(metaName)

    const code = String(item.code ?? '')
    const meta = { ...item }
    delete meta.code

    writeFileSync(join(shotsDir, tsxName), code, 'utf8')
    writeFileSync(join(shotsDir, metaName), JSON.stringify(meta, null, 2), 'utf8')
    manifestShots.push({ index: idx + 1, id, name, fileBase })
  })

  // 清理已删除分镜残留的旧文件
  for (const fname of readdirSync(shotsDir)) {
    if (!keepFiles.has(fname)) {
      rmSync(join(shotsDir, fname), { force: true })
    }
  }

  const manifest = {
    version: 1,
    title: payload.title ?? '分镜-canvas',
    resolution: payload.resolution ?? '1920x1080',
    fps: payload.fps ?? 30,
    subtitleLeadMs: payload.subtitleLeadMs ?? 0,
    subtitleGapMs: payload.subtitleGapMs ?? 200,
    bgmUrl: payload.bgmUrl ?? '',
    bgmVolume: payload.bgmVolume ?? 0.22,
    sfxVolume: payload.sfxVolume ?? 0.6,
    shotCount: manifestShots.length,
    shots: manifestShots,
  }
  writeFileSync(join(repoDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
}

export async function gitCommitCanvas(opts: {
  repoDir?: string
  branch?: string
  fallbackName?: string
  message: string
  payload: CanvasGitPayload
}): Promise<{
  committed: boolean
  repoDir: string
  branch: string
  hash?: string
  shortHash?: string
  message: string
  summary?: string
}> {
  const { repoDir, branch } = await ensureGitRepo(opts.repoDir, opts.branch, opts.fallbackName)
  syncCanvasFilesToRepo(repoDir, opts.payload)
  await runGit(repoDir, ['add', '-A'])

  const status = await runGit(repoDir, ['status', '--porcelain'])
  if (!status) {
    return {
      committed: false,
      repoDir,
      branch,
      message: '工作区无改动，无需重复提交',
    }
  }

  const commitMsg = opts.message.trim() || `更新分镜 (${opts.payload.items.length} 镜)`
  await runGit(repoDir, ['commit', '-m', commitMsg])
  const hash = await runGit(repoDir, ['rev-parse', 'HEAD'])
  const shortHash = hash.slice(0, 7)
  const summary = await runGit(repoDir, ['show', '--stat', '--format=', 'HEAD']).catch(() => '')

  return {
    committed: true,
    repoDir,
    branch,
    hash,
    shortHash,
    message: commitMsg,
    summary,
  }
}

export async function gitLogRepo(opts: {
  repoDir?: string
  branch?: string
  fallbackName?: string
  limit?: number
}): Promise<{
  repoDir: string
  branch: string
  initialized: boolean
  dirtyCount: number
  commits: GitCommitInfo[]
}> {
  const repoDir = resolveGitRepoDir(opts.repoDir, opts.fallbackName)
  if (!existsSync(join(repoDir, '.git'))) {
    return {
      repoDir,
      branch: (opts.branch || 'main').trim() || 'main',
      initialized: false,
      dirtyCount: 0,
      commits: [],
    }
  }

  let branch = (opts.branch || 'main').trim() || 'main'
  try {
    const b = await runGit(repoDir, ['symbolic-ref', '--short', 'HEAD'])
    if (b) branch = b
  } catch {
    /* ignore */
  }

  const statusOut = await runGit(repoDir, ['status', '--porcelain']).catch(() => '')
  const dirtyCount = statusOut ? statusOut.split(/\r?\n/).filter(Boolean).length : 0

  const lim = Math.max(1, Math.min(100, Math.round(opts.limit ?? 20)))
  const rawLog = await runGit(repoDir, [
    'log',
    `-n`,
    String(lim),
    '--pretty=format:%H%x1f%h%x1f%ad%x1f%s',
    '--date=format:%m-%d %H:%M',
  ]).catch(() => '')

  const commits: GitCommitInfo[] = rawLog
    ? rawLog
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const [hash, shortHash, date, message] = line.split('\x1f')
          return {
            hash: hash ?? '',
            shortHash: shortHash ?? '',
            date: date ?? '',
            message: message ?? '',
          }
        })
        .filter((c) => Boolean(c.hash))
    : []

  return { repoDir, branch, initialized: true, dirtyCount, commits }
}

export async function gitDiffRepo(opts: {
  repoDir?: string
  fallbackName?: string
  commitHash?: string
}): Promise<{ repoDir: string; diff: string }> {
  const repoDir = resolveGitRepoDir(opts.repoDir, opts.fallbackName)
  if (!existsSync(join(repoDir, '.git'))) {
    return { repoDir, diff: '仓库尚未初始化' }
  }
  const hash = (opts.commitHash ?? '').trim()
  if (hash) {
    const out = await runGit(repoDir, ['show', '--stat', '--patch', '--no-color', hash])
    return { repoDir, diff: out }
  }
  const out = await runGit(repoDir, ['diff', '--stat', '--no-color'])
  return { repoDir, diff: out || '工作区干净，暂无未提交改动' }
}

export async function gitRestoreCanvas(opts: {
  repoDir?: string
  fallbackName?: string
  commitHash: string
}): Promise<{
  repoDir: string
  commitHash: string
  items: Array<Record<string, unknown>>
  settings: {
    resolution?: string
    fps?: number
    subtitleLeadMs?: number
    subtitleGapMs?: number
    bgmUrl?: string
    bgmVolume?: number
    sfxVolume?: number
  }
}> {
  const repoDir = resolveGitRepoDir(opts.repoDir, opts.fallbackName)
  if (!existsSync(join(repoDir, '.git'))) {
    throw new Error('Git 仓库尚未初始化，请先提交至少一个版本')
  }
  const hash = opts.commitHash.trim()
  if (!hash) throw new Error('请指定要回滚的提交版本号（commitHash）')

  // 先清理当前 shots 目录再从目标提交检出，确保多余分镜不会残留
  const shotsDir = join(repoDir, 'shots')
  if (existsSync(shotsDir)) {
    rmSync(shotsDir, { recursive: true, force: true })
  }
  await runGit(repoDir, ['checkout', hash, '--', 'manifest.json', 'shots'])

  const manifestPath = join(repoDir, 'manifest.json')
  if (!existsSync(manifestPath)) {
    throw new Error(`提交 ${hash} 中缺少 manifest.json`)
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    resolution?: string
    fps?: number
    subtitleLeadMs?: number
    subtitleGapMs?: number
    bgmUrl?: string
    bgmVolume?: number
    sfxVolume?: number
    shots?: Array<{ id: string; name: string; fileBase: string }>
  }

  const restoredItems: Array<Record<string, unknown>> = []
  for (const s of manifest.shots ?? []) {
    const tsxPath = join(shotsDir, `${s.fileBase}.tsx`)
    const metaPath = join(shotsDir, `${s.fileBase}.meta.json`)
    const code = existsSync(tsxPath) ? readFileSync(tsxPath, 'utf8') : ''
    let meta: Record<string, unknown> = { id: s.id, name: s.name }
    if (existsSync(metaPath)) {
      try {
        meta = JSON.parse(readFileSync(metaPath, 'utf8')) as Record<string, unknown>
      } catch {
        /* fallback */
      }
    }
    restoredItems.push({ ...meta, code })
  }

  return {
    repoDir,
    commitHash: hash,
    items: restoredItems,
    settings: {
      resolution: manifest.resolution,
      fps: manifest.fps,
      subtitleLeadMs: manifest.subtitleLeadMs,
      subtitleGapMs: manifest.subtitleGapMs,
      bgmUrl: manifest.bgmUrl,
      bgmVolume: manifest.bgmVolume,
      sfxVolume: manifest.sfxVolume,
    },
  }
}

export interface ArgumentDagGitPayload {
  topic?: string
  nodes: Array<Record<string, unknown>>
  links: Array<Record<string, unknown>>
  narrativeOrder?: string[]
  article?: string
}

function syncArgumentDagFilesToRepo(repoDir: string, payload: ArgumentDagGitPayload): void {
  const nodesDir = join(repoDir, 'nodes')
  mkdirSync(nodesDir, { recursive: true })

  const keepFiles = new Set<string>()
  const nodes = Array.isArray(payload.nodes) ? payload.nodes : []
  const nodeMap = new Map<string, Record<string, unknown>>()
  nodes.forEach((node, idx) => {
    const id = String(node.id ?? `arg-${idx + 1}`)
    nodeMap.set(id, node)
    const fname = `${sanitizeSegment(id, `arg-${idx + 1}`)}.md`
    keepFiles.add(fname)

    const title = String(node.title ?? '')
    const role = String(node.role ?? 'claim')
    const kind = String(node.kind ?? (role === 'evidence' ? 'fact' : 'argument'))
    const elaboration = String(node.elaboration ?? '')
    const evidences = Array.isArray(node.evidences)
      ? (node.evidences as Array<Record<string, unknown>>)
      : []

    const mdLines = [
      `# ${title || id}`,
      '',
      `- id: ${id}`,
      `- kind: ${kind}`,
      `- role: ${role}`,
      `- locked: ${node.locked === true}`,
      `- isLeaf: ${node.isLeaf === true}`,
      '',
      elaboration.trim(),
    ]
    if (kind === 'fact' && evidences.length > 0) {
      mdLines.push('', '## 数据验实')
      for (const ev of evidences) {
        const st = ev.status === 'pending' ? '待补充' : '已验实'
        const src = ev.source ? ` | 来源: ${String(ev.source)}` : ''
        const url = ev.url ? ` | 网址: ${String(ev.url)}` : ''
        mdLines.push(`- [${st}] ${String(ev.content ?? '')}${src}${url}`)
      }
    }
    writeFileSync(join(nodesDir, fname), mdLines.join('\n').trim() + '\n', 'utf8')
  })

  for (const fname of readdirSync(nodesDir)) {
    if (!keepFiles.has(fname)) {
      rmSync(join(nodesDir, fname), { force: true })
    }
  }

  const links = Array.isArray(payload.links) ? payload.links : []
  const linkMap = new Map<string, Record<string, unknown>>()
  links.forEach((l) => {
    const id = String(l.id ?? '')
    if (id) linkMap.set(id, l)
  })

  const narrativeOrder = Array.isArray(payload.narrativeOrder) ? payload.narrativeOrder : []
  const narrativeLines: string[] = [
    `# 叙事顺序${payload.topic ? `：${String(payload.topic)}` : ''}`,
    '',
  ]
  if (narrativeOrder.length === 0) {
    narrativeLines.push('（暂未编排叙事顺序）')
  } else {
    narrativeOrder.forEach((rawRef, idx) => {
      const ref = String(rawRef)
      if (ref === 'blank' || ref.startsWith('blank:')) {
        const note = ref.startsWith('blank:') ? ref.slice(6).trim() : ''
        narrativeLines.push(`${idx + 1}. [空白]${note ? ` ${note}` : ''}`)
        return
      }
      const isLinkRef = ref.startsWith('link:')
      const linkId = isLinkRef ? ref.slice(5) : ref
      const link = isLinkRef || !nodeMap.has(ref) ? linkMap.get(linkId) : undefined
      if (link) {
        const srcId = String(link.source ?? '')
        const tgtId = String(link.target ?? '')
        const srcTitle = String(nodeMap.get(srcId)?.title ?? srcId)
        const tgtTitle = String(nodeMap.get(tgtId)?.title ?? tgtId)
        const rel = String(link.label || link.relation || 'relation')
        narrativeLines.push(`${idx + 1}. [关系·link:${linkId}] ${srcTitle} —(${rel})→ ${tgtTitle}`)
        return
      }
      const node = nodeMap.get(ref)
      const title = node ? String(node.title ?? ref) : ref
      const role = node ? String(node.role ?? 'claim') : 'unknown'
      const nRole = node?.narrativeRole ? ` | 叙事角色: ${String(node.narrativeRole)}` : ''
      const hint = node?.transitionHint ? ` | 过渡: ${String(node.transitionHint)}` : ''
      narrativeLines.push(`${idx + 1}. [${ref}] ${title} (${role})${nRole}${hint}`)
    })
  }
  writeFileSync(join(repoDir, 'narrative.md'), narrativeLines.join('\n').trim() + '\n', 'utf8')

  writeFileSync(join(repoDir, 'dag.json'), JSON.stringify(payload, null, 2) + '\n', 'utf8')
  writeFileSync(join(repoDir, 'article.md'), String(payload.article ?? ''), 'utf8')
}

export async function gitCommitArgumentDag(opts: {
  repoDir?: string
  branch?: string
  fallbackName?: string
  message: string
  payload: ArgumentDagGitPayload
}): Promise<{
  committed: boolean
  repoDir: string
  branch: string
  hash?: string
  shortHash?: string
  message: string
  summary?: string
}> {
  const { repoDir, branch } = await ensureGitRepo(
    opts.repoDir,
    opts.branch,
    opts.fallbackName || 'argument-dag',
  )
  syncArgumentDagFilesToRepo(repoDir, opts.payload)
  await runGit(repoDir, ['add', '-A'])

  const status = await runGit(repoDir, ['status', '--porcelain'])
  if (!status) {
    return {
      committed: false,
      repoDir,
      branch,
      message: '工作区无改动，无需重复提交',
    }
  }

  const nodeCount = Array.isArray(opts.payload.nodes) ? opts.payload.nodes.length : 0
  const commitMsg = opts.message.trim() || `更新论点树 (${nodeCount} 节点)`
  await runGit(repoDir, ['commit', '-m', commitMsg])
  const hash = await runGit(repoDir, ['rev-parse', 'HEAD'])
  const shortHash = hash.slice(0, 7)
  const summary = await runGit(repoDir, ['show', '--stat', '--format=', 'HEAD']).catch(() => '')

  return {
    committed: true,
    repoDir,
    branch,
    hash,
    shortHash,
    message: commitMsg,
    summary,
  }
}

export async function gitRestoreArgumentDag(opts: {
  repoDir?: string
  fallbackName?: string
  commitHash: string
}): Promise<{
  repoDir: string
  commitHash: string
  payload: ArgumentDagGitPayload
}> {
  const repoDir = resolveGitRepoDir(opts.repoDir, opts.fallbackName || 'argument-dag')
  if (!existsSync(join(repoDir, '.git'))) {
    throw new Error('Git 仓库尚未初始化，请先提交至少一个版本')
  }
  const hash = opts.commitHash.trim()
  if (!hash) throw new Error('请指定要回滚的提交版本号（commitHash）')

  const nodesDir = join(repoDir, 'nodes')
  if (existsSync(nodesDir)) {
    rmSync(nodesDir, { recursive: true, force: true })
  }
  await runGit(repoDir, ['checkout', hash, '--', 'dag.json']).catch(() => {
    throw new Error(`提交 ${hash} 中缺少 dag.json`)
  })
  await runGit(repoDir, ['checkout', hash, '--', 'article.md']).catch(() => {})
  await runGit(repoDir, ['checkout', hash, '--', 'narrative.md']).catch(() => {})
  await runGit(repoDir, ['checkout', hash, '--', 'nodes']).catch(() => {})

  const dagPath = join(repoDir, 'dag.json')
  if (!existsSync(dagPath)) {
    throw new Error(`提交 ${hash} 中缺少 dag.json`)
  }
  const payload = JSON.parse(readFileSync(dagPath, 'utf8')) as ArgumentDagGitPayload
  const articlePath = join(repoDir, 'article.md')
  if ((payload.article === undefined || payload.article === null) && existsSync(articlePath)) {
    payload.article = readFileSync(articlePath, 'utf8')
  }
  return {
    repoDir,
    commitHash: hash,
    payload,
  }
}

export async function gitClearRepo(opts: {
  repoDir?: string
  branch?: string
  fallbackName?: string
}): Promise<{ ok: boolean; repoDir: string; branch: string }> {
  const repoDir = resolveGitRepoDir(opts.repoDir, opts.fallbackName)
  for (const target of ['.git', 'shots', 'manifest.json', 'nodes', 'dag.json', 'narrative.md', 'article.md']) {
    const p = join(repoDir, target)
    if (existsSync(p)) {
      rmSync(p, { recursive: true, force: true })
    }
  }
  const { branch } = await ensureGitRepo(opts.repoDir, opts.branch, opts.fallbackName)
  return { ok: true, repoDir, branch }
}
