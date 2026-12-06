import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export interface WorkbenchTag {
  id: number
  name: string
  color: string
  description: string
}

export interface WorkbenchAsset {
  id: number
  name: string
  ext: string
  kind: string
  link: string
  cover: string
  description: string
  rating: number
  size: number
  width: number
  height: number
  duration: number
  createdAt: number
  tags: WorkbenchTag[]
}

export interface WorkbenchTagEdge {
  parentId: number
  childId: number
}

export interface WorkbenchTagGroup {
  id: string
  name: string
  description: string
  filter: {
    includeAll: number[]
    includeAny: number[]
    exclude: number[]
  }
}

export interface MaterialWorkbenchSnapshot {
  ok: boolean
  dbPath: string
  assets: WorkbenchAsset[]
  tags: WorkbenchTag[]
  tagEdges: WorkbenchTagEdge[]
  tagGroups: WorkbenchTagGroup[]
  error?: string
}

export function resolveMaterialWorkbenchDir(): string {
  const envDir = process.env.MATERIAL_WORKBENCH_DIR?.trim()
  if (envDir) return envDir
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
    return join(appData, 'com.materialworkbench.desktop')
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'com.materialworkbench.desktop')
  }
  return join(homedir(), '.local', 'share', 'com.materialworkbench.desktop')
}

export function loadMaterialWorkbenchSnapshot(): MaterialWorkbenchSnapshot {
  const dir = resolveMaterialWorkbenchDir()
  const dbPath = join(dir, 'material.db')
  if (!existsSync(dbPath)) {
    return {
      ok: false,
      dbPath,
      assets: [],
      tags: [],
      tagEdges: [],
      tagGroups: [],
      error: `未找到素材库数据库：${dbPath}`,
    }
  }

  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const tagRows = db
      .prepare(
        `SELECT id, name, color, COALESCE(description, '') AS description
         FROM tags
         ORDER BY sort_order ASC, id ASC`,
      )
      .all() as Array<{ id: number; name: string; color: string; description: string }>

    const tagMap = new Map<number, WorkbenchTag>()
    const tags: WorkbenchTag[] = tagRows.map((r) => {
      const t: WorkbenchTag = {
        id: Number(r.id),
        name: String(r.name),
        color: String(r.color || '#64748b'),
        description: String(r.description || ''),
      }
      tagMap.set(t.id, t)
      return t
    })

    const linkRows = db
      .prepare(`SELECT asset_id, tag_id FROM asset_tags`)
      .all() as Array<{ asset_id: number; tag_id: number }>
    const assetTagMap = new Map<number, WorkbenchTag[]>()
    for (const row of linkRows) {
      const tag = tagMap.get(Number(row.tag_id))
      if (!tag) continue
      const aid = Number(row.asset_id)
      const list = assetTagMap.get(aid) ?? []
      list.push(tag)
      assetTagMap.set(aid, list)
    }

    const assetRows = db
      .prepare(
        `SELECT id, name, ext, kind, link, COALESCE(cover, '') AS cover,
                COALESCE(description, '') AS description,
                rating, size, width, height, duration, created_at
         FROM assets
         ORDER BY created_at DESC, id DESC`,
      )
      .all() as Array<{
      id: number
      name: string
      ext: string
      kind: string
      link: string
      cover: string
      description: string
      rating: number
      size: number
      width: number
      height: number
      duration: number
      created_at: number
    }>

    const assets: WorkbenchAsset[] = assetRows.map((r) => {
      const id = Number(r.id)
      return {
        id,
        name: String(r.name),
        ext: String(r.ext || ''),
        kind: String(r.kind || 'other'),
        link: String(r.link || ''),
        cover: String(r.cover || ''),
        description: String(r.description || ''),
        rating: Number(r.rating || 0),
        size: Number(r.size || 0),
        width: Number(r.width || 0),
        height: Number(r.height || 0),
        duration: Number(r.duration || 0),
        createdAt: Number(r.created_at || 0),
        tags: assetTagMap.get(id) ?? [],
      }
    })

    const edgeRows = db
      .prepare(`SELECT parent_id, child_id FROM tag_edges`)
      .all() as Array<{ parent_id: number; child_id: number }>
    const tagEdges: WorkbenchTagEdge[] = edgeRows.map((r) => ({
      parentId: Number(r.parent_id),
      childId: Number(r.child_id),
    }))

    const groupRows = db
      .prepare(
        `SELECT id, name, COALESCE(description, '') AS description, filter
         FROM tag_groups
         ORDER BY sort ASC, created_at ASC`,
      )
      .all() as Array<{ id: string; name: string; description: string; filter: string }>
    const tagGroups: WorkbenchTagGroup[] = groupRows.map((r) => {
      let parsed: { includeAll?: unknown; includeAny?: unknown; exclude?: unknown } = {}
      try {
        parsed = JSON.parse(r.filter) as typeof parsed
      } catch {
        parsed = {}
      }
      const toNums = (v: unknown): number[] =>
        Array.isArray(v) ? v.map(Number).filter((n) => Number.isFinite(n)) : []
      return {
        id: String(r.id),
        name: String(r.name),
        description: String(r.description || ''),
        filter: {
          includeAll: toNums(parsed.includeAll),
          includeAny: toNums(parsed.includeAny),
          exclude: toNums(parsed.exclude),
        },
      }
    })

    return { ok: true, dbPath, assets, tags, tagEdges, tagGroups }
  } catch (err) {
    return {
      ok: false,
      dbPath,
      assets: [],
      tags: [],
      tagEdges: [],
      tagGroups: [],
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    try {
      db?.close()
    } catch {
      /* ignore */
    }
  }
}
