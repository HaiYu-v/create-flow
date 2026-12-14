import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dataLocalDir } from './db'

export interface CredentialView {
  ref: string
  preview: string
}

function storePath(): string {
  const custom = process.env.CREATEFLOW_CREDENTIALS_PATH?.trim()
  if (custom) return custom
  return join(dataLocalDir(), 'CreateFlow', 'credentials.json')
}

function readAll(): Record<string, string> {
  try {
    const raw = readFileSync(storePath(), 'utf-8')
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>
    }
    return {}
  } catch {
    return {}
  }
}

function writeAll(map: Record<string, string>): void {
  const path = storePath()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(map, null, 2), { encoding: 'utf-8', mode: 0o600 })
}

export function previewSecret(secret: string): string {
  const value = secret.trim()
  const chars = Array.from(value)
  if (chars.length <= 8) {
    return `${chars[0] ?? ''}••••••`
  }
  const head = chars.slice(0, 3).join('')
  const tail = chars.slice(-4).join('')
  return `${head}••••••${tail}`
}

export function listCredentials(): CredentialView[] {
  return Object.entries(readAll())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ref, secret]) => ({ ref, preview: previewSecret(secret) }))
}

export function setCredential(ref: string, value: string): CredentialView {
  const key = ref.trim()
  if (!key) throw new Error('缺少凭据引用')
  const trimmed = value.trim()
  if (!trimmed) throw new Error('密钥不能为空')
  if (!/^[\x21-\x7E]+$/.test(trimmed)) {
    throw new Error('密钥包含不可打印字符')
  }
  const map = readAll()
  map[key] = trimmed
  writeAll(map)
  return { ref: key, preview: previewSecret(trimmed) }
}

export function removeCredential(ref: string): void {
  const map = readAll()
  if (ref in map) {
    delete map[ref]
    writeAll(map)
  }
}

export function renameCredential(oldRef: string, newRef: string): CredentialView {
  const from = oldRef.trim()
  const to = newRef.trim()
  if (!from || !to) throw new Error('凭据名称不能为空')
  const map = readAll()
  if (!(from in map)) throw new Error(`未找到凭据「${from}」`)
  if (from === to) return { ref: to, preview: previewSecret(map[from]) }
  if (to in map) throw new Error(`凭据「${to}」已存在`)
  map[to] = map[from]
  delete map[from]
  writeAll(map)
  return { ref: to, preview: previewSecret(map[to]) }
}

export function resolveCredential(ref?: string): string | undefined {
  const key = ref?.trim()
  if (!key) return undefined
  const stored = readAll()[key]?.trim()
  if (stored) return stored
  const envVal = process.env[key]?.trim()
  return envVal || undefined
}

/** 返回凭据库中所有符合环境变量命名规范的键值（供本地 CLI 如 dsh/codex 继承） */
export function resolveEnvCredentials(): Record<string, string> {
  const map = readAll()
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(map)) {
    const key = k.trim()
    const val = typeof v === 'string' ? v.trim() : ''
    if (key && val && /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      out[key] = val
    }
  }
  return out
}
