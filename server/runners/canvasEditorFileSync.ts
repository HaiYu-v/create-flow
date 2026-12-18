import { existsSync, mkdirSync, readdirSync, watch, type FSWatcher } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { broadcastLivePatches } from '../agent/livePatchBus'
import { resolveMediaDir } from '../storage/mediaCache'

const TIMELINE_FILENAME = 'timeline.json'
const VALID_ASPECTS = new Set(['16:9', '9:16', '1:1', '4:3', '3:4'])
const VALID_LANE_KINDS = new Set(['camera', 'animation', 'text', 'audio'])

interface SyncEntry {
  nodeId: string
  nodeTitle: string
  filePath: string
  dirPath: string
  watcher: FSWatcher | null
  debounceTimer: ReturnType<typeof setTimeout> | null
  lastCompactJson: string
  ignoreUntil: number
}

const activeSyncs = new Map<string, SyncEntry>()
let rememberedAppOrigin = (process.env.CREATEFLOW_APP_ORIGIN || 'http://127.0.0.1:5183').replace(/\/+$/, '')

export function rememberCanvasPreviewOrigin(origin?: string): string {
  const raw = (origin ?? '').trim().replace(/\/+$/, '')
  if (/^https?:\/\//i.test(raw)) {
    rememberedAppOrigin = raw
  }
  return rememberedAppOrigin
}

export function getCanvasPreviewAppOrigin(): string {
  return rememberedAppOrigin
}

function sanitizeSegment(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.+$/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 64)
  return cleaned || fallback
}

/**
 * 按统一素材目录规范生成 Canvas编辑台 的持久化双向同步文件路径：
 * <素材目录>/<工作流名称>/<组件名>-<组件id>/timeline.json
 */
export function resolveCanvasEditorSyncPath(opts: {
  workflowName?: string
  nodeTitle?: string
  nodeId: string
}): { dirPath: string; filePath: string } {
  const rootDir = resolveMediaDir()
  const wf = sanitizeSegment(opts.workflowName, '默认工作流')
  const compName = sanitizeSegment(opts.nodeTitle, 'Canvas编辑台')
  const compId = sanitizeSegment(opts.nodeId, 'canvas')
  const dirPath = join(rootDir, wf, `${compName}-${compId}`)
  mkdirSync(dirPath, { recursive: true })
  return { dirPath, filePath: join(dirPath, TIMELINE_FILENAME) }
}

function validateAndCompactTimelineJson(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = JSON.parse(trimmed) as {
      aspect?: unknown
      tracks?: Array<Record<string, unknown>>
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    if (!Array.isArray(parsed.tracks)) return null
    const aspect = typeof parsed.aspect === 'string' && VALID_ASPECTS.has(parsed.aspect)
      ? parsed.aspect
      : '16:9'
    const normalizedTracks = parsed.tracks
      .filter((t) => t && typeof t === 'object' && typeof t.kind === 'string' && VALID_LANE_KINDS.has(t.kind))
      .map((t) => ({
        ...t,
        clips: Array.isArray(t.clips) ? t.clips : [],
      }))
    return JSON.stringify({
      ...parsed,
      aspect,
      tracks: normalizedTracks,
    })
  } catch {
    return null
  }
}

function stopEntry(nodeId: string) {
  const prev = activeSyncs.get(nodeId)
  if (!prev) return
  if (prev.debounceTimer) clearTimeout(prev.debounceTimer)
  try {
    prev.watcher?.close()
  } catch {
    /* ignore */
  }
  activeSyncs.delete(nodeId)
}

function startWatchingEntry(entry: SyncEntry) {
  if (entry.watcher) return
  try {
    entry.watcher = watch(entry.dirPath, { persistent: false }, (_eventType, filename) => {
      if (filename && basename(String(filename)).toLowerCase() !== TIMELINE_FILENAME) return
      if (Date.now() < entry.ignoreUntil) return
      if (entry.debounceTimer) clearTimeout(entry.debounceTimer)
      entry.debounceTimer = setTimeout(async () => {
        entry.debounceTimer = null
        if (!existsSync(entry.filePath)) return
        try {
          const raw = await readFile(entry.filePath, 'utf-8')
          const compact = validateAndCompactTimelineJson(raw)
          if (!compact || compact === entry.lastCompactJson) return
          entry.lastCompactJson = compact
          broadcastLivePatches([
            { nodeId: entry.nodeId, key: 'timelineJson', value: compact },
          ])
        } catch {
          /* ignore partial writes while CLI is still editing */
        }
      }, 220)
    })
    entry.watcher.on('error', () => {
      /* keep server resilient */
    })
  } catch {
    entry.watcher = null
  }
}

/**
 * 注册或更新 Canvas编辑台 与本地资源目录 `timeline.json` 的双向同步：
 * - 若前端提供了新的 `timelineJson`（或文件尚不存在），写入本地美化 JSON 文件并开启防回环窗口
 * - 自动启动目录 `fs.watch`，一旦外部 CLI 修改并保存 `timeline.json`，立刻校验并实时推送回画布
 */
export async function ensureCanvasEditorFileSync(opts: {
  nodeId: string
  nodeTitle?: string
  workflowName?: string
  timelineJson?: string
  forceWrite?: boolean
  appOrigin?: string
}): Promise<{ filePath: string; dirPath: string; timelineJson?: string; synced: boolean }> {
  if (opts.appOrigin) rememberCanvasPreviewOrigin(opts.appOrigin)
  const nodeId = opts.nodeId.trim()
  let { dirPath, filePath } = resolveCanvasEditorSyncPath({
    workflowName: opts.workflowName,
    nodeTitle: opts.nodeTitle,
    nodeId,
  })
  // 被动同步时若按当前名称拼出的路径尚无文件，先兜底查找素材目录下是否已有同 nodeId 的旧 timeline.json（防止改名后新建空文件导致看不到内容）
  if (!existsSync(filePath) && !opts.forceWrite) {
    const existingLoc = findCanvasEditorSyncLocation(nodeId)
    if (existingLoc) {
      dirPath = existingLoc.dirPath
      filePath = existingLoc.filePath
    }
  }

  let entry = activeSyncs.get(nodeId)
  if (entry && entry.filePath !== filePath) {
    stopEntry(nodeId)
    entry = undefined
  }
  if (!entry) {
    entry = {
      nodeId,
      nodeTitle: opts.nodeTitle?.trim() || 'Canvas编辑台',
      filePath,
      dirPath,
      watcher: null,
      debounceTimer: null,
      lastCompactJson: '',
      ignoreUntil: 0,
    }
    activeSyncs.set(nodeId, entry)
  } else if (opts.nodeTitle?.trim()) {
    entry.nodeTitle = opts.nodeTitle.trim()
  }

  const incomingCompact = opts.timelineJson ? validateAndCompactTimelineJson(opts.timelineJson) : null
  const fileExists = existsSync(filePath)
  let diskCompact: string | undefined

  if (incomingCompact && (!fileExists || (opts.forceWrite && incomingCompact !== entry.lastCompactJson))) {
    const pretty = `${JSON.stringify(JSON.parse(incomingCompact), null, 2)}\n`
    entry.lastCompactJson = incomingCompact
    entry.ignoreUntil = Date.now() + 600
    await writeFile(filePath, pretty, 'utf-8')
    diskCompact = incomingCompact
  } else if (fileExists) {
    try {
      const existingRaw = await readFile(filePath, 'utf-8')
      const existingCompact = validateAndCompactTimelineJson(existingRaw)
      if (existingCompact) {
        entry.lastCompactJson = existingCompact
        diskCompact = existingCompact
      }
    } catch {
      /* ignore */
    }
  }

  startWatchingEntry(entry)
  return { filePath, dirPath, timelineJson: diskCompact, synced: true }
}

/**
 * 定位指定 Canvas编辑台 节点的本地 timeline.json：
 * 优先使用内存注册表，若服务重启后尚未重新同步，则在素材目录中按 `*-<nodeId>/timeline.json` 兜底查找。
 */
export function findCanvasEditorSyncLocation(nodeId: string): {
  nodeId: string
  nodeTitle: string
  dirPath: string
  filePath: string
} | null {
  const id = nodeId.trim()
  if (!id) return null
  const active = activeSyncs.get(id)
  if (active && existsSync(active.filePath)) {
    return {
      nodeId: id,
      nodeTitle: active.nodeTitle,
      dirPath: active.dirPath,
      filePath: active.filePath,
    }
  }
  const safeId = sanitizeSegment(id, 'canvas')
  const suffix = `-${safeId}`
  const rootDir = resolveMediaDir()
  if (!existsSync(rootDir)) return null
  try {
    for (const wfEntry of readdirSync(rootDir, { withFileTypes: true })) {
      if (!wfEntry.isDirectory()) continue
      const wfDir = join(rootDir, wfEntry.name)
      let compEntries
      try {
        compEntries = readdirSync(wfDir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const compEntry of compEntries) {
        if (!compEntry.isDirectory() || !compEntry.name.endsWith(suffix)) continue
        const dirPath = join(wfDir, compEntry.name)
        const filePath = join(dirPath, TIMELINE_FILENAME)
        if (existsSync(filePath)) {
          const title = compEntry.name.slice(0, -suffix.length) || 'Canvas编辑台'
          return { nodeId: id, nodeTitle: title, dirPath, filePath }
        }
      }
    }
  } catch {
    /* ignore */
  }
  return null
}

/** 读取指定 Canvas编辑台 节点的最新 timeline.json 数据与元信息 */
export async function readCanvasEditorTimeline(nodeId: string): Promise<{
  nodeId: string
  nodeTitle: string
  dirPath: string
  filePath: string
  board: Record<string, unknown>
} | null> {
  const loc = findCanvasEditorSyncLocation(nodeId)
  if (!loc) return null
  const raw = await readFile(loc.filePath, 'utf-8')
  const parsed = JSON.parse(raw) as Record<string, unknown>
  return { ...loc, board: parsed }
}
