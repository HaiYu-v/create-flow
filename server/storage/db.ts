import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export interface ProjectRecord {
  id: string
  name: string
  workflow: Record<string, unknown>
  nodeCount?: number
  workflowLoaded?: boolean
  locked?: boolean
  parentId?: string
  createdAt: number
  updatedAt: number
}

export interface ProjectSummaryRecord {
  id: string
  name: string
  nodeCount: number
  locked?: boolean
  parentId?: string
  createdAt: number
  updatedAt: number
}

export interface ProjectsPayload {
  activeId: string
  projects: ProjectRecord[]
}

export interface ProjectsSummaryPayload {
  activeId: string
  projects: ProjectSummaryRecord[]
  activeProject: ProjectRecord | null
}

export type MediaKind = 'image' | 'audio' | 'video' | 'html'

export interface MediaRecord {
  id: string
  kind: MediaKind
  filename: string
  mime: string
  size: number
  prompt: string
  model: string
  nodeTitle: string
  createdAt: number
}

export function dataLocalDir(): string {
  if (process.platform === 'win32') {
    return process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support')
  }
  return process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
}

export function resolveDbPath(): string {
  const custom = process.env.CREATEFLOW_DB_PATH?.trim()
  if (custom) return custom
  return join(dataLocalDir(), 'CreateFlow', 'createflow.db')
}

export class Database {
  private readonly db: DatabaseSync
  readonly path: string

  constructor(dbPath = resolveDbPath()) {
    this.path = dbPath
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)

    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        workflow_json TEXT NOT NULL,
        locked INTEGER NOT NULL DEFAULT 0,
        parent_id TEXT DEFAULT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS kv_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        workflow_name TEXT NOT NULL,
        plan_json TEXT NOT NULL,
        status TEXT NOT NULL,
        progress INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        finished_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS run_steps (
        run_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        executor TEXT NOT NULL,
        state TEXT NOT NULL,
        progress INTEGER NOT NULL,
        assignee TEXT,
        inputs_json TEXT NOT NULL,
        outputs_json TEXT NOT NULL,
        error TEXT,
        PRIMARY KEY (run_id, step_id),
        FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS media_cache (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        filename TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        prompt TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        node_title TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_media_cache_created_at ON media_cache(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_media_cache_filename ON media_cache(filename);
      CREATE INDEX IF NOT EXISTS idx_runs_created_at ON runs(created_at DESC);
    `)

    // Migrate existing projects table if `locked` / `parent_id` columns do not yet exist
    const projectCols = this.db.prepare(`PRAGMA table_info(projects)`).all() as Array<{ name: string }>
    if (!projectCols.some((c) => c.name === 'locked')) {
      this.db.exec(`ALTER TABLE projects ADD COLUMN locked INTEGER NOT NULL DEFAULT 0`)
    }
    if (!projectCols.some((c) => c.name === 'parent_id')) {
      this.db.exec(`ALTER TABLE projects ADD COLUMN parent_id TEXT DEFAULT NULL`)
    }
  }

  // ---------- Projects ----------

  loadProjects(): ProjectsPayload {
    const rows = this.db
      .prepare(
        `SELECT id, name, workflow_json, locked, parent_id, created_at, updated_at
         FROM projects
         ORDER BY sort_order ASC, updated_at DESC`,
      )
      .all() as Array<{
      id: string
      name: string
      workflow_json: string
      locked: number
      parent_id: string | null
      created_at: number
      updated_at: number
    }>

    const projects: ProjectRecord[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      workflow: safeJsonParse<Record<string, unknown>>(row.workflow_json, {}),
      locked: Boolean(row.locked),
      ...(row.parent_id ? { parentId: row.parent_id } : {}),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }))

    const activeRow = this.db
      .prepare(`SELECT value_json FROM kv_settings WHERE key = 'active_project_id'`)
      .get() as { value_json: string } | undefined

    const activeId = activeRow ? safeJsonParse<string>(activeRow.value_json, '') : ''
    return { activeId, projects }
  }

  /**
   * 轻量读取项目目录摘要 + 当前激活项目完整画布（避免启动与同步时将全部历史项目 10MB+ JSON 一次性拉入内存）。
   */
  loadProjectsSummary(): ProjectsSummaryPayload {
    const rows = this.db
      .prepare(
        `SELECT id, name,
                COALESCE(json_array_length(workflow_json, '$.nodes'), 0) AS node_count,
                locked, parent_id, created_at, updated_at
         FROM projects
         ORDER BY sort_order ASC, updated_at DESC`,
      )
      .all() as Array<{
      id: string
      name: string
      node_count: number
      locked: number
      parent_id: string | null
      created_at: number
      updated_at: number
    }>

    const projects: ProjectSummaryRecord[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      nodeCount: Number(row.node_count) || 0,
      locked: Boolean(row.locked),
      ...(row.parent_id ? { parentId: row.parent_id } : {}),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }))

    const activeRow = this.db
      .prepare(`SELECT value_json FROM kv_settings WHERE key = 'active_project_id'`)
      .get() as { value_json: string } | undefined
    const savedActiveId = activeRow ? safeJsonParse<string>(activeRow.value_json, '') : ''
    const effectiveActiveId = projects.some((p) => p.id === savedActiveId)
      ? savedActiveId
      : (projects[0]?.id ?? '')
    const activeProject = effectiveActiveId ? this.loadProject(effectiveActiveId) : null

    return {
      activeId: effectiveActiveId,
      projects,
      activeProject,
    }
  }

  saveProjects(payload: ProjectsPayload): void {
    const existingRows = this.db
      .prepare(`SELECT id, name, workflow_json FROM projects`)
      .all() as Array<{ id: string; name: string; workflow_json: string }>
    const existingMap = new Map(existingRows.map((r) => [r.id, r]))
    const patchNameStmt = this.db.prepare(`SELECT json_set(?, '$.name', ?) AS patched`)

    this.db.exec('BEGIN')
    try {
      this.db.exec('DELETE FROM projects')
      const insert = this.db.prepare(
        `INSERT INTO projects (id, name, workflow_json, locked, parent_id, created_at, updated_at, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      payload.projects.forEach((project, idx) => {
        const prev = existingMap.get(project.id)
        let workflowJson: string
        if (project.workflowLoaded === false && prev) {
          if (prev.name !== project.name) {
            const patched = patchNameStmt.get(prev.workflow_json, project.name) as { patched?: string } | undefined
            workflowJson = patched?.patched || prev.workflow_json
          } else {
            workflowJson = prev.workflow_json
          }
        } else {
          workflowJson = JSON.stringify(project.workflow ?? {})
        }
        insert.run(
          project.id,
          project.name,
          workflowJson,
          project.locked ? 1 : 0,
          project.parentId ?? null,
          project.createdAt,
          project.updatedAt,
          idx,
        )
      })
      this.db
        .prepare(
          `INSERT INTO kv_settings (key, value_json) VALUES ('active_project_id', ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
        )
        .run(JSON.stringify(payload.activeId ?? ''))
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** 读取单个项目（避免切换大型标签页时拉取全部工作流） */
  loadProject(id: string): ProjectRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, name, workflow_json, locked, parent_id, created_at, updated_at
         FROM projects WHERE id = ?`,
      )
      .get(id) as
      | {
          id: string
          name: string
          workflow_json: string
          locked: number
          parent_id: string | null
          created_at: number
          updated_at: number
        }
      | undefined
    if (!row) return null
    return {
      id: row.id,
      name: row.name,
      workflow: safeJsonParse<Record<string, unknown>>(row.workflow_json, { version: 1, name: row.name, nodes: [], edges: [] }),
      locked: row.locked === 1,
      ...(row.parent_id ? { parentId: row.parent_id } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  /** 增量保存单个项目（仅更新单行，避免全量删除重写全部工作流） */
  saveProject(project: ProjectRecord, activeId?: string): void {
    this.db.exec('BEGIN')
    try {
      const existing = this.db
        .prepare(`SELECT sort_order FROM projects WHERE id = ?`)
        .get(project.id) as { sort_order: number } | undefined
      const sortOrder = existing?.sort_order ?? 0
      this.db
        .prepare(
          `INSERT INTO projects (id, name, workflow_json, locked, parent_id, created_at, updated_at, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             workflow_json = excluded.workflow_json,
             locked = excluded.locked,
             parent_id = excluded.parent_id,
             updated_at = excluded.updated_at`,
        )
        .run(
          project.id,
          project.name,
          JSON.stringify(project.workflow ?? {}),
          project.locked ? 1 : 0,
          project.parentId ?? null,
          project.createdAt,
          project.updatedAt,
          sortOrder,
        )
      if (typeof activeId === 'string') {
        this.db
          .prepare(
            `INSERT INTO kv_settings (key, value_json) VALUES ('active_project_id', ?)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
          )
          .run(JSON.stringify(activeId))
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  // ---------- Settings ----------

  loadSettings(): unknown | null {
    return this.loadKv<unknown>('app_settings')
  }

  saveSettings(value: unknown): void {
    this.saveKv('app_settings', value)
  }

  loadKv<T = unknown>(key: string): T | null {
    const row = this.db
      .prepare(`SELECT value_json FROM kv_settings WHERE key = ?`)
      .get(key) as { value_json: string } | undefined
    return row ? safeJsonParse<T | null>(row.value_json, null) : null
  }

  saveKv(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO kv_settings (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run(key, JSON.stringify(value))
  }

  // ---------- Runs & Steps ----------

  upsertRun(
    id: string,
    workflowName: string,
    planJson: string,
    status: string,
    progress: number,
    createdAt: number,
    finishedAt?: number,
  ): void {
    this.db
      .prepare(
        `INSERT INTO runs (id, workflow_name, plan_json, status, progress, created_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           progress = excluded.progress,
           finished_at = excluded.finished_at`,
      )
      .run(id, workflowName, planJson, status, progress, createdAt, finishedAt ?? null)
  }

  upsertStep(
    runId: string,
    stepId: string,
    sortOrder: number,
    type: string,
    title: string,
    executor: string,
    state: string,
    progress: number,
    assignee: string | undefined,
    inputs: Record<string, string>,
    outputs: Record<string, string>,
    error: string | undefined,
  ): void {
    this.db
      .prepare(
        `INSERT INTO run_steps (
          run_id, step_id, sort_order, type, title, executor,
          state, progress, assignee, inputs_json, outputs_json, error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id, step_id) DO UPDATE SET
          state = excluded.state,
          progress = excluded.progress,
          assignee = excluded.assignee,
          inputs_json = excluded.inputs_json,
          outputs_json = excluded.outputs_json,
          error = excluded.error`,
      )
      .run(
        runId,
        stepId,
        sortOrder,
        type,
        title,
        executor,
        state,
        progress,
        assignee ?? null,
        JSON.stringify(inputs),
        JSON.stringify(outputs),
        error ?? null,
      )
  }

  loadRecentRuns(limit = 50, runId?: string): Array<Record<string, unknown>> {
    const runs = this.db
      .prepare(
        `SELECT id, workflow_name, status, progress, created_at, finished_at
         FROM runs
         ${runId ? 'WHERE id = ?' : ''}
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(...(runId ? [runId, limit] : [limit])) as Array<{
      id: string
      workflow_name: string
      status: string
      progress: number
      created_at: number
      finished_at: number | null
    }>

    const stepStmt = this.db.prepare(
      `SELECT step_id, type, title, executor, state, progress, assignee, inputs_json, outputs_json, error
       FROM run_steps
       WHERE run_id = ?
       ORDER BY sort_order ASC`,
    )

    return runs.map((run) => {
      const steps = stepStmt.all(run.id) as Array<{
        step_id: string
        type: string
        title: string
        executor: string
        state: string
        progress: number
        assignee: string | null
        inputs_json: string
        outputs_json: string
        error: string | null
      }>
      return {
        runId: run.id,
        workflowName: run.workflow_name,
        status: run.status,
        progress: run.progress,
        createdAt: run.created_at,
        finishedAt: run.finished_at ?? undefined,
        steps: steps.map((s) => ({
          stepId: s.step_id,
          type: s.type,
          title: s.title,
          executor: s.executor,
          state: s.state,
          progress: s.progress,
          assignee: s.assignee ?? undefined,
          inputs: safeJsonParse<Record<string, string>>(s.inputs_json, {}),
          outputs: safeJsonParse<Record<string, string>>(s.outputs_json, {}),
          error: s.error ?? undefined,
        })),
      }
    })
  }

  // ---------- Media Cache ----------

  insertMedia(record: MediaRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO media_cache
           (id, kind, filename, mime, size, prompt, model, node_title, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.kind,
        record.filename,
        record.mime,
        record.size,
        record.prompt,
        record.model,
        record.nodeTitle,
        record.createdAt,
      )
  }

  insertMediaBatch(records: MediaRecord[]): void {
    if (records.length === 0) return
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO media_cache
         (id, kind, filename, mime, size, prompt, model, node_title, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    this.db.exec('BEGIN')
    try {
      for (const record of records) {
        stmt.run(
          record.id,
          record.kind,
          record.filename,
          record.mime,
          record.size,
          record.prompt,
          record.model,
          record.nodeTitle,
          record.createdAt,
        )
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  listMediaFilenames(): Set<string> {
    const rows = this.db
      .prepare(`SELECT DISTINCT filename FROM media_cache`)
      .all() as Array<{ filename: string }>
    return new Set(rows.map((r) => r.filename))
  }

  /** 清理历史 bug 导致的重复 html 缓存记录（同一 filename 仅保留最新一条） */
  dedupeHtmlMediaCache(): number {
    const info = this.db
      .prepare(
        `DELETE FROM media_cache
         WHERE kind = 'html'
           AND rowid NOT IN (
             SELECT MAX(rowid) FROM media_cache WHERE kind = 'html' GROUP BY filename
           )`,
      )
      .run()
    return Number(info.changes ?? 0)
  }

  /** 清理过旧的历史运行记录（保留最近 keep 条，外键级联删除 run_steps） */
  pruneOldRuns(keep = 100): number {
    const info = this.db
      .prepare(
        `DELETE FROM runs
         WHERE id NOT IN (
           SELECT id FROM runs ORDER BY created_at DESC LIMIT ?
         )`,
      )
      .run(keep)
    return Number(info.changes ?? 0)
  }

  /** 收缩数据库空闲页并截断 WAL 文件 */
  compact(): void {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM;')
  }

  listMedia(limit = 300): MediaRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, kind, filename, mime, size, prompt, model, node_title, created_at
         FROM media_cache
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(limit) as Array<{
      id: string
      kind: string
      filename: string
      mime: string
      size: number
      prompt: string
      model: string
      node_title: string
      created_at: number
    }>
    return rows.map((r) => ({
      id: r.id,
      kind: (r.kind === 'audio' || r.kind === 'video' || r.kind === 'html' ? r.kind : 'image') as MediaKind,
      filename: r.filename,
      mime: r.mime,
      size: Number(r.size),
      prompt: r.prompt,
      model: r.model,
      nodeTitle: r.node_title,
      createdAt: Number(r.created_at),
    }))
  }

  getMedia(id: string): MediaRecord | null {
    const r = this.db
      .prepare(
        `SELECT id, kind, filename, mime, size, prompt, model, node_title, created_at
         FROM media_cache
         WHERE id = ?`,
      )
      .get(id) as
      | {
          id: string
          kind: string
          filename: string
          mime: string
          size: number
          prompt: string
          model: string
          node_title: string
          created_at: number
        }
      | undefined
    if (!r) return null
    return {
      id: r.id,
      kind: (r.kind === 'audio' || r.kind === 'video' || r.kind === 'html' ? r.kind : 'image') as MediaKind,
      filename: r.filename,
      mime: r.mime,
      size: Number(r.size),
      prompt: r.prompt,
      model: r.model,
      nodeTitle: r.node_title,
      createdAt: Number(r.created_at),
    }
  }

  deleteMedia(id: string): boolean {
    const info = this.db.prepare(`DELETE FROM media_cache WHERE id = ?`).run(id)
    return Number(info.changes ?? 0) > 0
  }
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
