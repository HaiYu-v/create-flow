import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type Dirent,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { dataLocalDir } from './db'

export interface SkillMeta {
  id: string // relative posix path e.g. "uncategorized/ELI5"
  name: string
  description: string
  category: string
  dirPath: string
  fileCount: number
  updatedAt: number
}

export interface SkillTreeEntry {
  name: string
  path: string // relative posix path
  isDir: boolean
  isSkill?: boolean
  size?: number
  children?: SkillTreeEntry[]
}

let customSkillsDir = ''

export function defaultSkillsDir(): string {
  // Prefer project-local skills dir if present, otherwise AppData/CreateFlow/skills
  const localProjectSkills = resolve(process.cwd(), 'skills')
  if (existsSync(localProjectSkills)) return localProjectSkills
  return join(dataLocalDir(), 'CreateFlow', 'skills')
}

export function setCustomSkillsDir(dir: string): void {
  customSkillsDir = dir.trim()
}

export function resolveSkillsDir(override?: string): string {
  const chosen = (override ?? '').trim() || customSkillsDir || defaultSkillsDir()
  mkdirSync(chosen, { recursive: true })
  return chosen
}

function parseFrontmatter(md: string): { name?: string; description?: string; body: string } {
  const cleaned = md.replace(/^\uFEFF/, '').trimStart()
  const m = cleaned.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/)
  if (!m) return { body: cleaned }
  const fm = m[1]
  const body = m[2]
  const clean = (s?: string) => (s ?? '').trim().replace(/^['"]|['"]$/g, '')

  const nameMatch = fm.match(/^name\s*:\s*(.+)$/m)
  let description = ''
  const lines = fm.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const dm = line.match(/^description\s*:\s*(.*)$/)
    if (!dm) continue
    const val = dm[1].trim()
    if (val === '|' || val === '>' || val === '|-' || val === '>-') {
      const block: string[] = []
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s+/.test(lines[j])) block.push(lines[j].trim())
        else if (lines[j].trim() === '') block.push('')
        else break
      }
      description = block.join(' ').trim()
    } else {
      description = clean(val)
    }
    break
  }
  return {
    name: clean(nameMatch?.[1]),
    description,
    body,
  }
}

/** 判断目录项是否为目录（跟随符号链接与 Windows Junction，与 Rust path.is_dir() 一致） */
function isDirEntry(fullPath: string, ent: Dirent): boolean {
  if (ent.isDirectory()) return true
  if (ent.isSymbolicLink()) {
    try {
      return statSync(fullPath).isDirectory()
    } catch {
      return false
    }
  }
  return false
}

function safeRealpath(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

function countFilesRecursive(dir: string, visited = new Set<string>()): { count: number; latestMtime: number } {
  const real = safeRealpath(dir)
  if (visited.has(real)) return { count: 0, latestMtime: 0 }
  visited.add(real)
  let count = 0
  let latestMtime = 0
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return { count: 0, latestMtime: 0 }
  }
  for (const ent of entries) {
    if (SKIP_SCAN_DIRS.has(ent.name)) continue
    const full = join(dir, ent.name)
    if (isDirEntry(full, ent)) {
      const sub = countFilesRecursive(full, visited)
      count += sub.count
      if (sub.latestMtime > latestMtime) latestMtime = sub.latestMtime
    } else {
      count += 1
      try {
        const st = statSync(full)
        if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs
      } catch {
        /* ignore */
      }
    }
  }
  return { count, latestMtime }
}

const SKIP_SCAN_DIRS = new Set([
  '.git',
  '.svn',
  '.hg',
  '.idea',
  '.vscode',
  '.DS_Store',
  'node_modules',
  '__pycache__',
  '__MACOSX',
  '.venv',
  'venv',
  'dist',
  'build',
  'target',
])

const STANDARD_SKILLS_CONTAINERS = [
  'skills',
  '.agents/skills',
  '.claude/skills',
  '.cursor/skills',
  '.codex/skills',
  '.gemini/skills',
  '.github/skills',
  'skill',
]

function findSkillMdFile(dir: string): string | null {
  const direct = join(dir, 'SKILL.md')
  if (existsSync(direct)) return direct
  try {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name)
      if (!isDirEntry(full, ent) && ent.name.toLowerCase() === 'skill.md') {
        return full
      }
    }
  } catch {
    /* ignore */
  }
  return null
}

/** 递归扫描所有包含 SKILL.md 的目录（对齐 skill-work 的 scan_skills_recursive，跟随符号链接并防环） */
function findSkillDirs(
  rootDir: string,
  curDir: string,
  depth: number,
  out: string[],
  opts?: { maxDepth?: number; visited?: Set<string> },
) {
  const maxDepth = opts?.maxDepth ?? 16
  if (depth > maxDepth) return
  const visited = opts?.visited ?? new Set<string>()
  const real = safeRealpath(curDir)
  if (visited.has(real)) return
  visited.add(real)

  if (curDir !== rootDir && findSkillMdFile(curDir)) {
    out.push(curDir)
    return
  }
  let entries
  try {
    entries = readdirSync(curDir, { withFileTypes: true })
  } catch {
    return
  }
  for (const ent of entries) {
    if (SKIP_SCAN_DIRS.has(ent.name)) continue
    const full = join(curDir, ent.name)
    if (!isDirEntry(full, ent)) continue
    findSkillDirs(rootDir, full, depth + 1, out, { maxDepth, visited })
  }
}

/** 优先在仓库的 skills 目录（如 skills/、.agents/skills/、.claude/skills/）中查找 Skill，未命中再递归扫描 */
function discoverSkillDirsInRepo(searchRoot: string): { skillsRoot: string; dirs: string[] } {
  if (findSkillMdFile(searchRoot)) {
    return { skillsRoot: '', dirs: [searchRoot] }
  }
  const matchedContainers: string[] = []
  const containerDirs: string[] = []
  for (const rel of STANDARD_SKILLS_CONTAINERS) {
    const candidate = join(searchRoot, rel)
    if (!existsSync(candidate)) continue
    const found: string[] = []
    findSkillDirs(candidate, candidate, 0, found, { maxDepth: 8 })
    if (found.length > 0) {
      matchedContainers.push(rel)
      containerDirs.push(...found)
    }
  }
  if (containerDirs.length > 0) {
    return { skillsRoot: matchedContainers.join(', '), dirs: containerDirs }
  }
  const fallback: string[] = []
  findSkillDirs(searchRoot, searchRoot, 0, fallback, { maxDepth: 10 })
  return { skillsRoot: '', dirs: fallback }
}

export function listSkills(overrideDir?: string): { dir: string; categories: string[]; skills: SkillMeta[] } {
  const rootDir = resolveSkillsDir(overrideDir)
  const dirs: string[] = []
  findSkillDirs(rootDir, rootDir, 0, dirs)

  const catSet = new Set<string>()
  const skills: SkillMeta[] = dirs.map((dirPath) => {
    const rel = relative(rootDir, dirPath).split(sep).join('/')
    const parts = rel.split('/')
    const category = parts.length > 1 ? parts[0] : 'uncategorized'
    catSet.add(category)

    let rawMd = ''
    try {
      const mdFile = findSkillMdFile(dirPath)
      rawMd = mdFile ? readFileSync(mdFile, 'utf8') : ''
    } catch {
      rawMd = ''
    }
    const fm = parseFrontmatter(rawMd)
    const fallbackName = parts[parts.length - 1] || rel
    const fallbackDesc = fm.body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'))
      ?.slice(0, 140) ?? ''

    const { count, latestMtime } = countFilesRecursive(dirPath)
    return {
      id: rel,
      name: fm.name || fallbackName,
      description: fm.description || fallbackDesc,
      category,
      dirPath,
      fileCount: count,
      updatedAt: latestMtime || Date.now(),
    }
  })

  skills.sort((a, b) => b.updatedAt - a.updatedAt)
  return {
    dir: rootDir,
    categories: Array.from(catSet).sort(),
    skills,
  }
}

function assertInside(baseDir: string, targetPath: string): string {
  const absBase = resolve(baseDir)
  const absTarget = resolve(targetPath)
  if (absTarget !== absBase && !absTarget.startsWith(absBase + sep)) {
    throw new Error('非法路径：超出 Skill 目录范围')
  }
  return absTarget
}

export function resolveSkillDirById(skillId: string, overrideDir?: string): string {
  const rootDir = resolveSkillsDir(overrideDir)
  const cleanId = skillId.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!cleanId || cleanId.includes('..')) throw new Error('无效的 Skill ID')
  return assertInside(rootDir, join(rootDir, cleanId))
}

function buildFileTree(skillDir: string, curDir: string, visited = new Set<string>()): SkillTreeEntry[] {
  const real = safeRealpath(curDir)
  if (visited.has(real)) return []
  visited.add(real)

  let entries
  try {
    entries = readdirSync(curDir, { withFileTypes: true })
  } catch {
    return []
  }
  const result: SkillTreeEntry[] = []
  for (const ent of entries) {
    if (SKIP_SCAN_DIRS.has(ent.name)) continue
    const full = join(curDir, ent.name)
    const rel = relative(skillDir, full).split(sep).join('/')
    if (isDirEntry(full, ent)) {
      result.push({
        name: ent.name,
        path: rel,
        isDir: true,
        children: buildFileTree(skillDir, full, visited),
      })
    } else {
      let size = 0
      try {
        size = statSync(full).size
      } catch {
        /* ignore */
      }
      result.push({ name: ent.name, path: rel, isDir: false, size })
    }
  }
  // SKILL.md first, then directories, then files alphabetically
  result.sort((a, b) => {
    if (a.name.toLowerCase() === 'skill.md') return -1
    if (b.name.toLowerCase() === 'skill.md') return 1
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  return result
}

export function getSkillDetail(skillId: string, overrideDir?: string): {
  meta: SkillMeta
  tree: SkillTreeEntry[]
  skillMd: string
} {
  const skillDir = resolveSkillDirById(skillId, overrideDir)
  if (!existsSync(skillDir)) throw new Error(`未找到 Skill：${skillId}`)
  const list = listSkills(overrideDir).skills
  const meta = list.find((s) => s.id === skillId) ?? {
    id: skillId,
    name: basename(skillDir),
    description: '',
    category: 'uncategorized',
    dirPath: skillDir,
    fileCount: 0,
    updatedAt: Date.now(),
  }
  let skillMd = ''
  try {
    const mdFile = findSkillMdFile(skillDir)
    skillMd = mdFile ? readFileSync(mdFile, 'utf8') : ''
  } catch {
    skillMd = ''
  }
  return {
    meta: { ...meta, dirPath: skillDir },
    tree: buildFileTree(skillDir, skillDir),
    skillMd,
  }
}

export function readSkillFile(skillId: string, relPath: string, overrideDir?: string): {
  path: string
  content: string
  ext: string
} {
  const skillDir = resolveSkillDirById(skillId, overrideDir)
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const abs = assertInside(skillDir, join(skillDir, cleanRel))
  if (!existsSync(abs)) throw new Error(`文件不存在：${cleanRel}`)
  const content = readFileSync(abs, 'utf8')
  return { path: cleanRel, content, ext: extname(abs).toLowerCase() }
}

export function writeSkillFile(
  skillId: string,
  relPath: string,
  content: string,
  overrideDir?: string,
): { ok: true; path: string } {
  const skillDir = resolveSkillDirById(skillId, overrideDir)
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const abs = assertInside(skillDir, join(skillDir, cleanRel))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, content, 'utf8')
  return { ok: true, path: cleanRel }
}

export interface SkillTranslation {
  name_cn?: string | null
  description_cn?: string | null
  content_cn?: string | null
}

/** 读取与 SKILL.md 同级的 structured.json（兼容 skill-work 的译文与知识点格式） */
export function readSkillStructured(
  skillId: string,
  overrideDir?: string,
): Record<string, unknown> | null {
  const skillDir = resolveSkillDirById(skillId, overrideDir)
  const filePath = assertInside(skillDir, join(skillDir, 'structured.json'))
  if (!existsSync(filePath)) return null
  try {
    const raw = readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** 将非空字段合并写入 structured.json（保留已有字段，如 skill-work 的 points） */
export function mergeSkillStructured(
  skillId: string,
  patch: Record<string, unknown>,
  overrideDir?: string,
): Record<string, unknown> {
  const skillDir = resolveSkillDirById(skillId, overrideDir)
  const filePath = assertInside(skillDir, join(skillDir, 'structured.json'))
  const existing = readSkillStructured(skillId, overrideDir) ?? {}
  const merged: Record<string, unknown> = { ...existing }
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined && v !== null) {
      merged[k] = v
    }
  }
  writeFileSync(filePath, JSON.stringify(merged, null, 2), 'utf8')
  return merged
}

export function deleteSkill(skillId: string, overrideDir?: string): boolean {
  const skillDir = resolveSkillDirById(skillId, overrideDir)
  if (!existsSync(skillDir)) return false
  rmSync(skillDir, { recursive: true, force: true })
  return true
}

export function revealSkillDir(skillId?: string, overrideDir?: string): string {
  const targetPath = skillId ? resolveSkillDirById(skillId, overrideDir) : resolveSkillsDir(overrideDir)
  let isFile = false
  try {
    isFile = statSync(targetPath).isFile()
  } catch {
    isFile = false
  }
  if (process.platform === 'win32') {
    const args = isFile ? ['/select,', targetPath] : [targetPath]
    const child = spawn('explorer.exe', args, { detached: true, stdio: 'ignore' })
    child.unref()
  } else if (process.platform === 'darwin') {
    const args = isFile ? ['-R', targetPath] : [targetPath]
    const child = spawn('open', args, { detached: true, stdio: 'ignore' })
    child.unref()
  } else {
    const dirToOpen = isFile ? dirname(targetPath) : targetPath
    const child = spawn('xdg-open', [dirToOpen], { detached: true, stdio: 'ignore' })
    child.unref()
  }
  return targetPath
}

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/^\.+|\.+$/g, '')
  return cleaned || fallback
}

function buildRootTreeRecursive(
  rootDir: string,
  curDir: string,
  depth: number,
  visited = new Set<string>(),
): SkillTreeEntry[] {
  if (depth > 16) return []
  const real = safeRealpath(curDir)
  if (visited.has(real)) return []
  visited.add(real)

  let entries
  try {
    entries = readdirSync(curDir, { withFileTypes: true })
  } catch {
    return []
  }
  const result: SkillTreeEntry[] = []
  for (const ent of entries) {
    if (SKIP_SCAN_DIRS.has(ent.name)) continue
    const full = join(curDir, ent.name)
    const rel = relative(rootDir, full).split(sep).join('/')
    if (isDirEntry(full, ent)) {
      const isSkill = Boolean(findSkillMdFile(full))
      result.push({
        name: ent.name,
        path: rel,
        isDir: true,
        isSkill,
        children: buildRootTreeRecursive(rootDir, full, depth + 1, visited),
      })
    } else {
      let size = 0
      try {
        size = statSync(full).size
      } catch {
        /* ignore */
      }
      result.push({ name: ent.name, path: rel, isDir: false, size })
    }
  }
  result.sort((a, b) => {
    if (a.name.toLowerCase() === 'skill.md') return -1
    if (b.name.toLowerCase() === 'skill.md') return 1
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  return result
}

export function getSkillsRootTree(overrideDir?: string): { dir: string; tree: SkillTreeEntry[] } {
  const rootDir = resolveSkillsDir(overrideDir)
  return {
    dir: rootDir,
    tree: buildRootTreeRecursive(rootDir, rootDir, 0),
  }
}

export function readRootRelativeFile(relPath: string, overrideDir?: string): {
  path: string
  content: string
  ext: string
} {
  const rootDir = resolveSkillsDir(overrideDir)
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const abs = assertInside(rootDir, join(rootDir, cleanRel))
  if (!existsSync(abs)) throw new Error(`文件不存在：${cleanRel}`)
  return { path: cleanRel, content: readFileSync(abs, 'utf8'), ext: extname(abs).toLowerCase() }
}

export function writeRootRelativeFile(
  relPath: string,
  content: string,
  overrideDir?: string,
  opts?: { createOnly?: boolean },
): {
  ok: true
  path: string
} {
  const rootDir = resolveSkillsDir(overrideDir)
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!cleanRel) throw new Error('文件名不能为空')
  const abs = assertInside(rootDir, join(rootDir, cleanRel))
  if (opts?.createOnly && existsSync(abs)) {
    throw new Error(`文件已存在：${cleanRel}`)
  }
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, content, 'utf8')
  return { ok: true, path: cleanRel }
}

export function createRootFolder(relPath: string, overrideDir?: string): { ok: true; path: string } {
  const rootDir = resolveSkillsDir(overrideDir)
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!cleanRel) throw new Error('文件夹名不能为空')
  const abs = assertInside(rootDir, join(rootDir, cleanRel))
  if (existsSync(abs)) throw new Error(`目录已存在：${cleanRel}`)
  mkdirSync(abs, { recursive: true })
  return { ok: true, path: cleanRel }
}

export function deleteRootPath(relPath: string, overrideDir?: string): boolean {
  const rootDir = resolveSkillsDir(overrideDir)
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!cleanRel) throw new Error('禁止删除根目录')
  const abs = assertInside(rootDir, join(rootDir, cleanRel))
  if (!existsSync(abs)) return false
  rmSync(abs, { recursive: true, force: true })
  return true
}

export function renameRootPath(oldRelPath: string, newName: string, overrideDir?: string): { ok: true; path: string } {
  const rootDir = resolveSkillsDir(overrideDir)
  const cleanOld = oldRelPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const safeNew = sanitizeSegment(newName, '')
  if (!cleanOld || !safeNew) throw new Error('无效的路径或新名称')
  const absOld = assertInside(rootDir, join(rootDir, cleanOld))
  if (!existsSync(absOld)) throw new Error(`目标不存在：${cleanOld}`)
  const absNew = assertInside(rootDir, join(dirname(absOld), safeNew))
  if (absNew !== absOld && existsSync(absNew)) {
    throw new Error(`名称已存在：${safeNew}`)
  }
  renameSync(absOld, absNew)
  return { ok: true, path: relative(rootDir, absNew).split(sep).join('/') }
}

export function importSkillFromText(opts: {
  name: string
  targetDir?: string
  description?: string
  content: string
  dir?: string
}): SkillMeta {
  const rootDir = resolveSkillsDir(opts.dir)
  const sub = (opts.targetDir ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const folder = sanitizeSegment(opts.name, `skill-${Date.now()}`)
  const relId = sub ? `${sub}/${folder}` : folder
  const targetDir = assertInside(rootDir, join(rootDir, relId))
  mkdirSync(targetDir, { recursive: true })

  let md = opts.content.trim()
  if (!md.startsWith('---')) {
    const fmLines = [
      '---',
      `name: ${opts.name.trim() || folder}`,
      opts.description?.trim() ? `description: ${opts.description.trim()}` : '',
      '---',
      '',
    ].filter(Boolean)
    md = `${fmLines.join('\n')}\n${md}\n`
  }
  writeFileSync(join(targetDir, 'SKILL.md'), md, 'utf8')
  return getSkillDetail(relId, opts.dir).meta
}

function runCommandAsync(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { stdio: 'pipe' })
    let stderr = ''
    child.stderr?.on('data', (d) => {
      stderr += String(d)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolvePromise()
      else reject(new Error(stderr.trim() || `${cmd} exited with code ${code}`))
    })
  })
}

async function extractZipToDir(zipPath: string, destDir: string): Promise<void> {
  mkdirSync(destDir, { recursive: true })
  if (process.platform === 'win32') {
    try {
      // Windows 10/11 内置 bsdtar，解压速度更快且不会因隐藏目录或执行策略报错
      await runCommandAsync('tar.exe', ['-xf', zipPath, '-C', destDir])
      return
    } catch {
      await runCommandAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
      ])
    }
  } else {
    await runCommandAsync('unzip', ['-o', zipPath, '-d', destDir])
  }
}

function copyDirRecursive(src: string, dest: string) {
  mkdirSync(dest, { recursive: true })
  for (const ent of readdirSync(src, { withFileTypes: true })) {
    if (ent.name === '__MACOSX' || ent.name === '.git') continue
    const s = join(src, ent.name)
    const d = join(dest, ent.name)
    if (isDirEntry(s, ent)) {
      copyDirRecursive(s, d)
    } else {
      writeFileSync(d, readFileSync(s))
    }
  }
}

export async function importSkillsFromZipBuffer(opts: {
  zipBase64: string
  fileName?: string
  targetDir?: string
  dir?: string
}): Promise<SkillMeta[]> {
  const rootDir = resolveSkillsDir(opts.dir)
  const sub = (opts.targetDir ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const stage = mkdtempSync(join(tmpdir(), 'cf-skill-zip-'))
  try {
    const zipPath = join(stage, 'upload.zip')
    const extractDir = join(stage, 'extracted')
    const rawB64 = opts.zipBase64.replace(/^data:[^;]+;base64,/, '')
    writeFileSync(zipPath, Buffer.from(rawB64, 'base64'))
    await extractZipToDir(zipPath, extractDir)

    const topDirs = readdirSync(extractDir, { withFileTypes: true }).filter(
      (e) => e.isDirectory() && !SKIP_SCAN_DIRS.has(e.name),
    )
    const scanRoot = topDirs.length === 1 && !findSkillMdFile(extractDir) ? join(extractDir, topDirs[0].name) : extractDir
    const { dirs: foundSkillDirs } = discoverSkillDirsInRepo(scanRoot)

    const imported: SkillMeta[] = []
    if (foundSkillDirs.length === 0) {
      throw new Error('压缩包中未检测到包含 SKILL.md 的技能目录')
    }

    for (const srcSkillDir of foundSkillDirs) {
      const mdPath = findSkillMdFile(srcSkillDir)
      if (!mdPath) continue
      const rawMd = readFileSync(mdPath, 'utf8')
      const fm = parseFrontmatter(rawMd)
      const fallbackName =
        srcSkillDir === extractDir
          ? basename(opts.fileName || 'imported-skill', '.zip')
          : basename(srcSkillDir)
      const folder = sanitizeSegment(fm.name || fallbackName, `skill-${Date.now()}`)
      const relId = sub ? `${sub}/${folder}` : folder
      const destDir = assertInside(rootDir, join(rootDir, relId))
      copyDirRecursive(srcSkillDir, destDir)
      imported.push(getSkillDetail(relId, opts.dir).meta)
    }
    return imported
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

export interface ParsedGithubUrl {
  owner: string
  repo: string
  branch: string
  subPath: string
}

export function parseGithubUrl(rawUrl: string): ParsedGithubUrl {
  const trimmed = rawUrl.trim()
  let normalized = trimmed
  if (/^[^/\s]+\/[^/\s]+$/.test(normalized)) {
    normalized = `https://github.com/${normalized}`
  } else if (/^github\.com\//i.test(normalized)) {
    normalized = `https://${normalized}`
  }
  const m = normalized.match(
    /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/\s]+)(?:\/([^#?]+))?)?\/?$/i,
  )
  if (!m) {
    throw new Error('请输入合法的 GitHub 仓库或子目录链接（如 https://github.com/owner/repo 或 owner/repo）')
  }
  let subPath = (m[4] || '').replace(/\/+$/, '')
  // 若直接粘贴了指向 SKILL.md 的 blob 链接，自动取其所在目录
  if (/\/?skill\.md$/i.test(subPath)) {
    subPath = subPath.replace(/\/?skill\.md$/i, '').replace(/\/+$/, '')
  }
  return {
    owner: m[1],
    repo: m[2],
    branch: m[3] || '',
    subPath,
  }
}

async function downloadGithubZipBuffer(owner: string, repo: string, branch: string): Promise<Buffer> {
  const urls = branch
    ? [`https://github.com/${owner}/${repo}/archive/refs/heads/${encodeURIComponent(branch)}.zip`]
    : [
        `https://github.com/${owner}/${repo}/archive/HEAD.zip`,
        `https://github.com/${owner}/${repo}/archive/refs/heads/main.zip`,
        `https://github.com/${owner}/${repo}/archive/refs/heads/master.zip`,
      ]
  let lastErr = ''
  for (const archiveUrl of urls) {
    try {
      const resp = await fetch(archiveUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': 'CreateFlow' },
      })
      if (!resp.ok) {
        lastErr = `HTTP ${resp.status}`
        continue
      }
      return Buffer.from(await resp.arrayBuffer())
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err)
    }
  }
  throw new Error(`下载 GitHub 仓库失败：${lastErr || '请检查链接或网络'}`)
}

export interface GithubSkillCandidate {
  path: string // 仓库内相对路径，如 "skills/deep-research"
  name: string
}

export interface GithubInspectResult {
  owner: string
  repo: string
  branch: string
  skillsRoot: string
  skills: GithubSkillCandidate[]
}

/** 扫描 GitHub 仓库，自动定位 skills 目录并列出可导入的 Skill */
export async function inspectGithubSkills(rawUrl: string): Promise<GithubInspectResult> {
  const { owner, repo, branch, subPath } = parseGithubUrl(rawUrl)
  const ref = branch || 'HEAD'

  // 优先走 GitHub Trees API（秒级返回，无需下载整个仓库）
  try {
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`
    const resp = await fetch(apiUrl, {
      headers: {
        'User-Agent': 'CreateFlow',
        Accept: 'application/vnd.github+json',
      },
    })
    if (resp.ok) {
      const data = (await resp.json()) as { tree?: Array<{ path?: string; type?: string }> }
      const blobs = (data.tree ?? [])
        .filter((item) => item.type === 'blob' && typeof item.path === 'string')
        .map((item) => item.path as string)

      const prefix = subPath ? `${subPath}/` : ''
      const skillDirs = new Set<string>()
      for (const p of blobs) {
        if (prefix && !p.startsWith(prefix)) continue
        const base = p.split('/').pop() || ''
        if (base.toLowerCase() !== 'skill.md') continue
        const dirRel = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
        skillDirs.add(dirRel)
      }

      const allDirs = Array.from(skillDirs).sort()
      // 若未指定子路径，优先筛出位于标准 skills 目录（如 skills/、.agents/skills/）下的 Skill
      let chosen = allDirs
      let skillsRoot = subPath
      if (!subPath && allDirs.length > 0) {
        const matchedContainers: string[] = []
        const inContainer: string[] = []
        for (const container of STANDARD_SKILLS_CONTAINERS) {
          const hits = allDirs.filter((d) => d === container || d.startsWith(`${container}/`))
          if (hits.length > 0) {
            matchedContainers.push(container)
            inContainer.push(...hits)
          }
        }
        if (inContainer.length > 0) {
          chosen = inContainer
          skillsRoot = matchedContainers.join(', ')
        }
      }

      return {
        owner,
        repo,
        branch: ref,
        skillsRoot,
        skills: chosen.map((p) => ({
          path: p,
          name: p ? p.split('/').pop() || repo : repo,
        })),
      }
    }
  } catch {
    // GitHub API 限流或网络波动时回退到 zip 解压扫描
  }

  // Fallback：下载 zip 并在本地扫描
  const zipBuf = await downloadGithubZipBuffer(owner, repo, branch)
  const stage = mkdtempSync(join(tmpdir(), 'cf-skill-gh-inspect-'))
  try {
    const zipPath = join(stage, 'repo.zip')
    const extractDir = join(stage, 'extracted')
    writeFileSync(zipPath, zipBuf)
    await extractZipToDir(zipPath, extractDir)
    const topEntries = readdirSync(extractDir, { withFileTypes: true }).filter((e) => e.isDirectory())
    const repoRoot = topEntries[0] ? join(extractDir, topEntries[0].name) : extractDir
    const searchRoot = subPath ? join(repoRoot, subPath) : repoRoot
    if (!existsSync(searchRoot)) {
      throw new Error(`仓库中未找到子路径：${subPath}`)
    }
    const { skillsRoot, dirs } = discoverSkillDirsInRepo(searchRoot)
    return {
      owner,
      repo,
      branch: ref,
      skillsRoot: subPath || skillsRoot,
      skills: dirs.map((d) => {
        const rel = relative(repoRoot, d).split(sep).join('/')
        return { path: rel, name: rel ? basename(d) : repo }
      }),
    }
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

/** 直接通过 GitHub Trees API + Blob/Raw 下载选中 Skill 文件（无需整包下载 codeload.zip 或本地解压） */
async function importGithubViaApi(opts: {
  owner: string
  repo: string
  branch: string
  subPath: string
  selectedPaths?: string[]
  rootDir: string
  sub: string
  dir?: string
}): Promise<SkillMeta[] | null> {
  const { owner, repo, branch, subPath, selectedPaths, rootDir, sub } = opts
  const ref = branch || 'HEAD'
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`
  const resp = await fetch(apiUrl, {
    headers: {
      'User-Agent': 'CreateFlow',
      Accept: 'application/vnd.github+json',
    },
  })
  if (!resp.ok) return null
  const data = (await resp.json()) as {
    sha?: string
    truncated?: boolean
    tree?: Array<{ path?: string; type?: string; sha?: string }>
  }
  if (data.truncated) return null
  const blobs = (data.tree ?? []).filter(
    (item): item is { path: string; type: string; sha: string } =>
      item.type === 'blob' && typeof item.path === 'string' && typeof item.sha === 'string',
  )

  // 确定要导入的 Skill 目录列表（仓库内相对路径）
  let targetSkillDirs: string[] = []
  if (Array.isArray(selectedPaths) && selectedPaths.length > 0) {
    targetSkillDirs = selectedPaths.map((p) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
  } else {
    const prefix = subPath ? `${subPath}/` : ''
    const found = new Set<string>()
    for (const b of blobs) {
      if (prefix && !b.path.startsWith(prefix)) continue
      const base = b.path.split('/').pop() || ''
      if (base.toLowerCase() !== 'skill.md') continue
      found.add(b.path.includes('/') ? b.path.slice(0, b.path.lastIndexOf('/')) : '')
    }
    const allDirs = Array.from(found).sort()
    if (!subPath && allDirs.length > 0) {
      const inContainer: string[] = []
      for (const container of STANDARD_SKILLS_CONTAINERS) {
        inContainer.push(...allDirs.filter((d) => d === container || d.startsWith(`${container}/`)))
      }
      targetSkillDirs = inContainer.length > 0 ? inContainer : allDirs
    } else {
      targetSkillDirs = allDirs
    }
  }

  if (targetSkillDirs.length === 0) {
    throw new Error('该 GitHub 仓库的 skills 目录及子路径下未检测到 SKILL.md 文件')
  }

  const downloadBlob = async (filePath: string, sha: string): Promise<Buffer> => {
    // 优先走 GitHub Blobs API（与扫描使用同一 api.github.com 域名，避免 raw/codeload 被拦截）
    const blobUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(sha)}`
    const bResp = await fetch(blobUrl, {
      headers: {
        'User-Agent': 'CreateFlow',
        Accept: 'application/vnd.github+json',
      },
    })
    if (bResp.ok) {
      const bJson = (await bResp.json()) as { content?: string; encoding?: string }
      if (typeof bJson.content === 'string') {
        if (bJson.encoding === 'base64') {
          return Buffer.from(bJson.content.replace(/\s+/g, ''), 'base64')
        }
        return Buffer.from(bJson.content, 'utf8')
      }
    }
    // 回退 raw.githubusercontent.com
    const rawRef = data.sha || ref
    const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(rawRef)}/${filePath.split('/').map(encodeURIComponent).join('/')}`
    const rResp = await fetch(rawUrl, { headers: { 'User-Agent': 'CreateFlow' } })
    if (!rResp.ok) throw new Error(`下载文件失败 (${filePath}): HTTP ${rResp.status}`)
    return Buffer.from(await rResp.arrayBuffer())
  }

  const imported: SkillMeta[] = []
  for (const skillRelDir of targetSkillDirs) {
    const dirPrefix = skillRelDir ? `${skillRelDir}/` : ''
    const dirFiles = blobs.filter((b) => (dirPrefix ? b.path.startsWith(dirPrefix) : true))
    const skillMdBlob = dirFiles.find((b) => {
      const rel = dirPrefix ? b.path.slice(dirPrefix.length) : b.path
      return !rel.includes('/') && rel.toLowerCase() === 'skill.md'
    })
    if (!skillMdBlob) continue

    const mdBuf = await downloadBlob(skillMdBlob.path, skillMdBlob.sha)
    const fm = parseFrontmatter(mdBuf.toString('utf8'))
    const fallbackName = skillRelDir ? skillRelDir.split('/').pop() || repo : repo
    const folder = sanitizeSegment(fm.name || fallbackName, `skill-${Date.now()}`)
    const relId = sub ? `${sub}/${folder}` : folder
    const destDir = assertInside(rootDir, join(rootDir, relId))
    mkdirSync(destDir, { recursive: true })

    for (const f of dirFiles) {
      const relFile = dirPrefix ? f.path.slice(dirPrefix.length) : f.path
      if (!relFile || relFile.split('/').some((seg) => seg === '..' || seg === '.git')) continue
      const targetPath = assertInside(destDir, join(destDir, relFile))
      mkdirSync(dirname(targetPath), { recursive: true })
      const content = f.path === skillMdBlob.path ? mdBuf : await downloadBlob(f.path, f.sha)
      writeFileSync(targetPath, content)
    }
    imported.push(getSkillDetail(relId, opts.dir).meta)
  }

  if (imported.length === 0) {
    throw new Error('选中的目录下未找到 SKILL.md 文件')
  }
  return imported
}

export async function importSkillsFromGithub(opts: {
  url: string
  targetDir?: string
  dir?: string
  selectedPaths?: string[]
}): Promise<SkillMeta[]> {
  const { owner, repo, branch, subPath } = parseGithubUrl(opts.url)
  const rootDir = resolveSkillsDir(opts.dir)
  const sub = (opts.targetDir ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')

  // 1. 优先走 GitHub API 直接拉取选中 Skill 文件（秒级完成，不依赖 codeload.zip 和本地解压）
  try {
    const apiResult = await importGithubViaApi({
      owner,
      repo,
      branch,
      subPath,
      selectedPaths: opts.selectedPaths,
      rootDir,
      sub,
      dir: opts.dir,
    })
    if (apiResult) return apiResult
  } catch (err) {
    // 若明确是仓库内没有 SKILL.md，直接抛出；网络/限流问题则回退到 zip 下载
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.includes('SKILL.md')) throw err
  }

  // 2. 回退：整包下载 zip 解压导入
  const zipBuf = await downloadGithubZipBuffer(owner, repo, branch)
  const stage = mkdtempSync(join(tmpdir(), 'cf-skill-gh-'))
  try {
    const zipPath = join(stage, 'repo.zip')
    const extractDir = join(stage, 'extracted')
    writeFileSync(zipPath, zipBuf)
    await extractZipToDir(zipPath, extractDir)

    const topEntries = readdirSync(extractDir, { withFileTypes: true }).filter((e) => e.isDirectory())
    const repoRoot = topEntries[0] ? join(extractDir, topEntries[0].name) : extractDir

    let foundSkillDirs: string[] = []
    if (Array.isArray(opts.selectedPaths) && opts.selectedPaths.length > 0) {
      for (const rel of opts.selectedPaths) {
        const clean = rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
        const abs = clean ? assertInside(repoRoot, join(repoRoot, clean)) : repoRoot
        if (existsSync(abs) && findSkillMdFile(abs)) {
          foundSkillDirs.push(abs)
        }
      }
    } else {
      const searchRoot = subPath ? join(repoRoot, subPath) : repoRoot
      if (!existsSync(searchRoot)) {
        throw new Error(`仓库中未找到子路径：${subPath}`)
      }
      foundSkillDirs = discoverSkillDirsInRepo(searchRoot).dirs
    }

    if (foundSkillDirs.length === 0) {
      throw new Error('该 GitHub 仓库的 skills 目录及子路径下未检测到 SKILL.md 文件')
    }

    const imported: SkillMeta[] = []
    for (const srcSkillDir of foundSkillDirs) {
      const mdPath = findSkillMdFile(srcSkillDir)
      if (!mdPath) continue
      const rawMd = readFileSync(mdPath, 'utf8')
      const fm = parseFrontmatter(rawMd)
      const fallbackName = srcSkillDir === repoRoot ? repo : basename(srcSkillDir)
      const folder = sanitizeSegment(fm.name || fallbackName, `skill-${Date.now()}`)
      const relId = sub ? `${sub}/${folder}` : folder
      const destDir = assertInside(rootDir, join(rootDir, relId))
      copyDirRecursive(srcSkillDir, destDir)
      imported.push(getSkillDetail(relId, opts.dir).meta)
    }
    return imported
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}
