import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dataLocalDir } from './db'

export type TaskState = 'pending' | 'running' | 'success' | 'failed' | 'expired' | 'canceled'

export const TASK_STATES: TaskState[] = [
  'pending',
  'running',
  'success',
  'failed',
  'expired',
  'canceled',
]

export interface TaskRecord {
  id: string
  table_name: string
  e_id: string
  task_name: string
  date: string
  opening: string
  pre_task_table: string
  pre_id: string
  pre_state: TaskState | ''
  input_data: string
  output_data: string
  extra_dict: string
  write_back_output: boolean
  retry_count: number
  state: TaskState
  deadline: string
  created_at: number
  updated_at: number
  ready?: boolean
}

export interface CreateTaskInput {
  id?: string
  table_name: string
  e_id?: string
  task_name: string
  date?: string
  opening?: string
  pre_task_table?: string
  pre_id?: string
  pre_state?: TaskState | ''
  input_data?: string | Record<string, unknown>
  output_data?: string | Record<string, unknown>
  extra_dict?: string | Record<string, unknown>
  write_back_output?: boolean
  retry_count?: number
  state?: TaskState
  deadline?: string
}

export interface UpdateTaskPatch {
  e_id?: string
  task_name?: string
  date?: string
  opening?: string
  pre_task_table?: string
  pre_id?: string
  pre_state?: TaskState | ''
  input_data?: string | Record<string, unknown>
  output_data?: string | Record<string, unknown>
  extra_dict?: string | Record<string, unknown>
  write_back_output?: boolean
  retry_count?: number
  state?: TaskState
  deadline?: string
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatDateYmd(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function formatDateTime(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

function parseDateTimeMs(raw: string): number | null {
  const s = raw.trim()
  if (!s) return null
  const normalized = s.includes('T') ? s : s.replace(' ', 'T')
  const t = Date.parse(normalized)
  return Number.isFinite(t) ? t : null
}

export function computeDefaultDeadline(opening: string, createdAtMs: number): string {
  const openMs = parseDateTimeMs(opening)
  const baseMs = openMs ?? createdAtMs
  return formatDateTime(baseMs + 24 * 3600 * 1000)
}

function normalizeJsonStr(val: string | Record<string, unknown> | undefined, fallback: string): string {
  if (val === undefined || val === null) return fallback
  if (typeof val === 'string') {
    const trimmed = val.trim()
    return trimmed || fallback
  }
  try {
    return JSON.stringify(val)
  } catch {
    return fallback
  }
}

function normalizeState(val: unknown, fallback: TaskState = 'pending'): TaskState {
  const s = String(val ?? '').trim().toLowerCase() as TaskState
  return TASK_STATES.includes(s) ? s : fallback
}

function normalizePreState(val: unknown): TaskState | '' {
  const s = String(val ?? '').trim().toLowerCase() as TaskState
  return TASK_STATES.includes(s) ? s : ''
}

function normalizeRetryCount(val: unknown, fallback = 0): number {
  if (val === undefined || val === null || val === '') return fallback
  const n = Number(val)
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : fallback
}

let cachedDb: DatabaseSync | null = null

function getTaskDb(): DatabaseSync {
  if (cachedDb) return cachedDb
  const dbPath = join(dataLocalDir(), 'CreateFlow', 'tasks.db')
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS workflow_tasks (
      id TEXT PRIMARY KEY,
      table_name TEXT NOT NULL DEFAULT '任务列表',
      e_id TEXT NOT NULL DEFAULT '',
      task_name TEXT NOT NULL DEFAULT '',
      date TEXT NOT NULL DEFAULT '',
      opening TEXT NOT NULL DEFAULT '',
      pre_task_table TEXT NOT NULL DEFAULT '',
      pre_id TEXT NOT NULL DEFAULT '',
      pre_state TEXT NOT NULL DEFAULT '',
      input_data TEXT NOT NULL DEFAULT '{}',
      output_data TEXT NOT NULL DEFAULT '{}',
      extra_dict TEXT NOT NULL DEFAULT '{}',
      write_back_output INTEGER NOT NULL DEFAULT 0,
      retry_count INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'pending',
      deadline TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER DEFAULT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_workflow_tasks_table_state ON workflow_tasks (table_name, state);
    CREATE INDEX IF NOT EXISTS idx_workflow_tasks_date ON workflow_tasks (date);
  `)
  // 兼容旧版 tasks.db：补充 deleted_at 逻辑删除列与 write_back_output 列
  try {
    db.exec(`ALTER TABLE workflow_tasks ADD COLUMN deleted_at INTEGER DEFAULT NULL`)
  } catch {
    /* column already exists */
  }
  try {
    db.exec(`ALTER TABLE workflow_tasks ADD COLUMN write_back_output INTEGER NOT NULL DEFAULT 0`)
  } catch {
    /* column already exists */
  }
  try {
    db.exec(`ALTER TABLE workflow_tasks ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0`)
  } catch {
    /* column already exists */
  }
  cachedDb = db
  return db
}

/** 将已完成（success）或失败（failed）超过保留时长的任务执行逻辑删除（标记 deleted_at），不再在任务表展示。 */
function softDeleteAgedTasks(db: DatabaseSync, tableName: string | undefined, retentionHours: number): void {
  if (!Number.isFinite(retentionHours) || retentionHours <= 0) return
  const now = Date.now()
  const cutoff = now - Math.round(retentionHours * 3600 * 1000)
  if (tableName?.trim()) {
    db.prepare(
      `UPDATE workflow_tasks SET deleted_at = ? WHERE deleted_at IS NULL AND table_name = ? AND state IN ('success', 'failed') AND updated_at <= ?`,
    ).run(now, tableName.trim(), cutoff)
  } else {
    db.prepare(
      `UPDATE workflow_tasks SET deleted_at = ? WHERE deleted_at IS NULL AND state IN ('success', 'failed') AND updated_at <= ?`,
    ).run(now, cutoff)
  }
}

function expireOverdueTasks(db: DatabaseSync): void {
  const now = Date.now()
  const rows = db
    .prepare(`SELECT id, deadline FROM workflow_tasks WHERE state IN ('pending', 'running') AND deadline != ''`)
    .all() as Array<{ id: string; deadline: string }>
  const stmt = db.prepare(`UPDATE workflow_tasks SET state = 'expired', updated_at = ? WHERE id = ?`)
  for (const r of rows) {
    const dl = parseDateTimeMs(r.deadline)
    if (dl !== null && dl <= now) {
      stmt.run(now, r.id)
    }
  }
}

function computeTaskReady(db: DatabaseSync, task: TaskRecord): boolean {
  if (task.state !== 'pending') return false
  const now = Date.now()
  const openMs = parseDateTimeMs(task.opening)
  if (openMs !== null && openMs > now) return false
  const dlMs = parseDateTimeMs(task.deadline)
  if (dlMs !== null && dlMs <= now) return false

  if (task.pre_task_table && task.pre_id && task.pre_state) {
    const pre = db
      .prepare(`SELECT state FROM workflow_tasks WHERE table_name = ? AND id = ? LIMIT 1`)
      .get(task.pre_task_table, task.pre_id) as { state?: string } | undefined
    if (!pre || pre.state !== task.pre_state) return false
  }
  return true
}

export function listTasks(opts: {
  tableName?: string
  tableNames?: string[]
  ids?: string[]
  eIds?: string[]
  state?: string
  states?: string[]
  date?: string
  keyword?: string
  readyOnly?: boolean
  limit?: number
  /** 已完成/失败任务保留小时数（默认 24 小时 = 1 天；0 表示永不自动隐藏） */
  retentionHours?: number
  includeDeleted?: boolean
} = {}): TaskRecord[] {
  const db = getTaskDb()
  expireOverdueTasks(db)
  const retentionHours =
    opts.retentionHours !== undefined && Number.isFinite(opts.retentionHours)
      ? Math.max(0, opts.retentionHours)
      : 24
  softDeleteAgedTasks(db, opts.tableName, retentionHours)

  const where: string[] = []
  const params: Array<string | number> = []

  if (!opts.includeDeleted) {
    where.push('deleted_at IS NULL')
  }

  const cleanTables = (opts.tableNames ?? []).map((t) => t.trim()).filter(Boolean)
  if (cleanTables.length > 0) {
    where.push(`table_name IN (${cleanTables.map(() => '?').join(',')})`)
    params.push(...cleanTables)
  } else if (opts.tableName?.trim()) {
    where.push('table_name = ?')
    params.push(opts.tableName.trim())
  }

  const cleanIds = (opts.ids ?? []).map((x) => String(x).trim()).filter(Boolean)
  if (cleanIds.length > 0) {
    where.push(`id IN (${cleanIds.map(() => '?').join(',')})`)
    params.push(...cleanIds)
  }

  const cleanEIds = (opts.eIds ?? []).map((x) => String(x).trim()).filter(Boolean)
  if (cleanEIds.length > 0) {
    where.push(`e_id IN (${cleanEIds.map(() => '?').join(',')})`)
    params.push(...cleanEIds)
  }

  const cleanStates = (opts.states ?? [])
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s && s !== 'all')
  if (cleanStates.length > 0) {
    where.push(`state IN (${cleanStates.map(() => '?').join(',')})`)
    params.push(...cleanStates)
  } else if (opts.state?.trim() && opts.state !== 'all') {
    where.push('state = ?')
    params.push(opts.state.trim().toLowerCase())
  }
  if (opts.date?.trim()) {
    where.push('date = ?')
    params.push(opts.date.trim())
  }
  if (opts.keyword?.trim()) {
    const kw = `%${opts.keyword.trim()}%`
    where.push('(task_name LIKE ? OR id LIKE ? OR e_id LIKE ? OR input_data LIKE ? OR output_data LIKE ?)')
    params.push(kw, kw, kw, kw, kw)
  }

  const limit = Math.max(1, Math.min(500, Number(opts.limit) || 200))
  const sql = `SELECT * FROM workflow_tasks ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?`
  params.push(limit)

  const rows = db.prepare(sql).all(...params) as unknown as Array<
    TaskRecord & { write_back_output?: number | boolean; retry_count?: number }
  >
  const enriched = rows.map((r) => ({
    ...r,
    id: String(r.id),
    e_id: String(r.e_id ?? ''),
    pre_id: String(r.pre_id ?? ''),
    write_back_output: Boolean(r.write_back_output),
    retry_count: normalizeRetryCount(r.retry_count, 0),
    ready: computeTaskReady(db, r),
  }))

  return opts.readyOnly ? enriched.filter((r) => r.ready) : enriched
}

export function createTask(input: CreateTaskInput): TaskRecord {
  const db = getTaskDb()
  const now = Date.now()
  const id =
    input.id?.trim() ||
    `${now}${Math.floor(Math.random() * 1000)
      .toString()
      .padStart(3, '0')}`
  const tableName = input.table_name?.trim() || '任务列表'
  const opening = (input.opening ?? '').trim()
  const deadline = (input.deadline ?? '').trim() || computeDefaultDeadline(opening, now)
  const record: TaskRecord = {
    id,
    table_name: tableName,
    e_id: String(input.e_id ?? '').trim(),
    task_name: String(input.task_name ?? '').trim() || `任务-${id.slice(-4)}`,
    date: (input.date ?? '').trim() || formatDateYmd(now),
    opening,
    pre_task_table: (input.pre_task_table ?? '').trim(),
    pre_id: String(input.pre_id ?? '').trim(),
    pre_state: normalizePreState(input.pre_state),
    input_data: normalizeJsonStr(input.input_data, '{}'),
    output_data: normalizeJsonStr(input.output_data, '{}'),
    extra_dict: normalizeJsonStr(input.extra_dict, '{}'),
    write_back_output: input.write_back_output === true,
    retry_count: normalizeRetryCount(input.retry_count, 0),
    state: normalizeState(input.state, 'pending'),
    deadline,
    created_at: now,
    updated_at: now,
  }

  db.prepare(
    `INSERT INTO workflow_tasks (
      id, table_name, e_id, task_name, date, opening,
      pre_task_table, pre_id, pre_state,
      input_data, output_data, extra_dict, write_back_output, retry_count,
      state, deadline, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    record.id,
    record.table_name,
    record.e_id,
    record.task_name,
    record.date,
    record.opening,
    record.pre_task_table,
    record.pre_id,
    record.pre_state,
    record.input_data,
    record.output_data,
    record.extra_dict,
    record.write_back_output ? 1 : 0,
    record.retry_count,
    record.state,
    record.deadline,
    record.created_at,
    record.updated_at,
  )

  return { ...record, ready: computeTaskReady(db, record) }
}

export function getTaskById(id: string): TaskRecord | null {
  const cleanId = String(id ?? '').trim()
  if (!cleanId) return null
  const db = getTaskDb()
  const row = db
    .prepare(`SELECT * FROM workflow_tasks WHERE id = ? LIMIT 1`)
    .get(cleanId) as unknown as (TaskRecord & { write_back_output?: number | boolean; retry_count?: number }) | undefined
  if (!row) return null
  const record: TaskRecord = {
    ...row,
    id: String(row.id),
    e_id: String(row.e_id ?? ''),
    pre_id: String(row.pre_id ?? ''),
    write_back_output: Boolean(row.write_back_output),
    retry_count: normalizeRetryCount(row.retry_count, 0),
  }
  return { ...record, ready: computeTaskReady(db, record) }
}

export function updateTask(id: string, patch: UpdateTaskPatch): TaskRecord | null {
  const db = getTaskDb()
  const existing = db
    .prepare(`SELECT * FROM workflow_tasks WHERE id = ? LIMIT 1`)
    .get(id) as unknown as (TaskRecord & { write_back_output?: number | boolean }) | undefined
  if (!existing) return null

  const now = Date.now()
  const nextOpening = patch.opening !== undefined ? patch.opening.trim() : existing.opening
  let nextDeadline = patch.deadline !== undefined ? patch.deadline.trim() : existing.deadline
  if (!nextDeadline) {
    nextDeadline = computeDefaultDeadline(nextOpening, existing.created_at)
  }

  const nextWriteBack =
    patch.write_back_output !== undefined
      ? Boolean(patch.write_back_output)
      : Boolean(existing.write_back_output)
  const existingRetryCount = normalizeRetryCount(existing.retry_count, 0)
  const nextRetryCount =
    patch.retry_count !== undefined
      ? normalizeRetryCount(patch.retry_count, existingRetryCount)
      : existingRetryCount

  const next: TaskRecord = {
    ...existing,
    e_id: patch.e_id !== undefined ? String(patch.e_id).trim() : existing.e_id,
    task_name: patch.task_name !== undefined ? String(patch.task_name).trim() : existing.task_name,
    date: patch.date !== undefined ? patch.date.trim() : existing.date,
    opening: nextOpening,
    pre_task_table:
      patch.pre_task_table !== undefined ? patch.pre_task_table.trim() : existing.pre_task_table,
    pre_id: patch.pre_id !== undefined ? String(patch.pre_id).trim() : existing.pre_id,
    pre_state: patch.pre_state !== undefined ? normalizePreState(patch.pre_state) : existing.pre_state,
    input_data:
      patch.input_data !== undefined
        ? normalizeJsonStr(patch.input_data, '{}')
        : existing.input_data,
    output_data:
      patch.output_data !== undefined
        ? normalizeJsonStr(patch.output_data, '{}')
        : existing.output_data,
    extra_dict:
      patch.extra_dict !== undefined
        ? normalizeJsonStr(patch.extra_dict, '{}')
        : existing.extra_dict,
    write_back_output: nextWriteBack,
    retry_count: nextRetryCount,
    state: patch.state !== undefined ? normalizeState(patch.state, existing.state) : existing.state,
    deadline: nextDeadline,
    updated_at: now,
  }

  db.prepare(
    `UPDATE workflow_tasks SET
      e_id = ?, task_name = ?, date = ?, opening = ?,
      pre_task_table = ?, pre_id = ?, pre_state = ?,
      input_data = ?, output_data = ?, extra_dict = ?, write_back_output = ?, retry_count = ?,
      state = ?, deadline = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    next.e_id,
    next.task_name,
    next.date,
    next.opening,
    next.pre_task_table,
    next.pre_id,
    next.pre_state,
    next.input_data,
    next.output_data,
    next.extra_dict,
    next.write_back_output ? 1 : 0,
    next.retry_count,
    next.state,
    next.deadline,
    next.updated_at,
    id,
  )

  return { ...next, ready: computeTaskReady(db, next) }
}

/** 整条覆盖任务（保留原 id / table_name / created_at，其余可编辑字段全部以新值替换，未传字段重置为默认值） */
export function replaceTask(id: string, data: UpdateTaskPatch): TaskRecord | null {
  const db = getTaskDb()
  const existing = db
    .prepare(`SELECT * FROM workflow_tasks WHERE id = ? LIMIT 1`)
    .get(id) as unknown as (TaskRecord & { write_back_output?: number | boolean }) | undefined
  if (!existing) return null

  const now = Date.now()
  const nextOpening = (data.opening ?? '').trim()
  const nextDeadline =
    (data.deadline ?? '').trim() || computeDefaultDeadline(nextOpening, now)
  const nextWriteBack = data.write_back_output === true

  const next: TaskRecord = {
    ...existing,
    id: String(existing.id),
    e_id: String(data.e_id ?? '').trim(),
    task_name: String(data.task_name ?? '').trim() || existing.task_name,
    date: (data.date ?? '').trim() || formatDateYmd(now),
    opening: nextOpening,
    pre_task_table: (data.pre_task_table ?? '').trim(),
    pre_id: String(data.pre_id ?? '').trim(),
    pre_state: normalizePreState(data.pre_state),
    input_data: normalizeJsonStr(data.input_data, '{}'),
    output_data: normalizeJsonStr(data.output_data, '{}'),
    extra_dict: normalizeJsonStr(data.extra_dict, '{}'),
    write_back_output: nextWriteBack,
    retry_count: normalizeRetryCount(data.retry_count, 0),
    state: normalizeState(data.state, 'pending'),
    deadline: nextDeadline,
    updated_at: now,
  }

  db.prepare(
    `UPDATE workflow_tasks SET
      e_id = ?, task_name = ?, date = ?, opening = ?,
      pre_task_table = ?, pre_id = ?, pre_state = ?,
      input_data = ?, output_data = ?, extra_dict = ?, write_back_output = ?, retry_count = ?,
      state = ?, deadline = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    next.e_id,
    next.task_name,
    next.date,
    next.opening,
    next.pre_task_table,
    next.pre_id,
    next.pre_state,
    next.input_data,
    next.output_data,
    next.extra_dict,
    next.write_back_output ? 1 : 0,
    next.retry_count,
    next.state,
    next.deadline,
    next.updated_at,
    id,
  )

  return { ...next, ready: computeTaskReady(db, next) }
}

export function deleteTask(id: string): boolean {
  const db = getTaskDb()
  const res = db.prepare(`DELETE FROM workflow_tasks WHERE id = ?`).run(id)
  return Number(res.changes ?? 0) > 0
}

/** 批量新增任务（单事务原子写入） */
export function createTasksBatch(inputs: CreateTaskInput[]): TaskRecord[] {
  if (!Array.isArray(inputs) || inputs.length === 0) return []
  const db = getTaskDb()
  const created: TaskRecord[] = []
  db.exec('BEGIN')
  try {
    for (const item of inputs) {
      created.push(createTask(item))
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return created
}

/** 批量修改任务（单事务原子更新，支持每条不同 patch） */
export function updateTasksBatch(
  entries: Array<{ id: string; patch: UpdateTaskPatch }>,
): { updated: TaskRecord[]; missingIds: string[] } {
  if (!Array.isArray(entries) || entries.length === 0) return { updated: [], missingIds: [] }
  const db = getTaskDb()
  const updated: TaskRecord[] = []
  const missingIds: string[] = []
  db.exec('BEGIN')
  try {
    for (const entry of entries) {
      const id = String(entry.id ?? '').trim()
      if (!id) continue
      const res = updateTask(id, entry.patch ?? {})
      if (res) updated.push(res)
      else missingIds.push(id)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { updated, missingIds }
}

/** 批量删除任务（单事务原子删除） */
export function deleteTasksBatch(ids: string[]): { deleted: number; deletedIds: string[] } {
  const cleanIds = Array.from(new Set((ids ?? []).map((x) => String(x).trim()).filter(Boolean)))
  if (cleanIds.length === 0) return { deleted: 0, deletedIds: [] }
  const db = getTaskDb()
  const deletedIds: string[] = []
  db.exec('BEGIN')
  try {
    const stmt = db.prepare(`DELETE FROM workflow_tasks WHERE id = ?`)
    for (const id of cleanIds) {
      const res = stmt.run(id)
      if (Number(res.changes ?? 0) > 0) deletedIds.push(id)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { deleted: deletedIds.length, deletedIds }
}

export function renameTaskTable(oldTableName: string, newTableName: string): number {
  const from = oldTableName.trim()
  const to = newTableName.trim()
  if (!from || !to || from === to) return 0
  const db = getTaskDb()
  const res = db
    .prepare(`UPDATE workflow_tasks SET table_name = ? WHERE table_name = ?`)
    .run(to, from)
  db.prepare(`UPDATE workflow_tasks SET pre_task_table = ? WHERE pre_task_table = ?`).run(to, from)
  return Number(res.changes ?? 0)
}

/** 清空指定任务表中的所有任务记录 */
export function clearTaskTable(tableName: string): { deleted: number } {
  const clean = tableName.trim()
  if (!clean) return { deleted: 0 }
  const db = getTaskDb()
  const res = db.prepare(`DELETE FROM workflow_tasks WHERE table_name = ?`).run(clean)
  return { deleted: Number(res.changes ?? 0) }
}
