import { cleanBaseUrl } from './http'

export interface CredentialInfo {
  ref: string
  preview: string
}

export async function listCredentials(baseUrl: string): Promise<CredentialInfo[]> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/credentials`, { signal: AbortSignal.timeout(4000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const data = (await response.json()) as { credentials?: CredentialInfo[] }
  return data.credentials ?? []
}

/** Write-only: the server answers with the masked preview and never the value. */
export async function setCredential(
  baseUrl: string,
  ref: string,
  value: string,
): Promise<CredentialInfo> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/credentials/${encodeURIComponent(ref)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `保存失败 (HTTP ${response.status})`)
  }
  return (await response.json()) as CredentialInfo
}

export async function deleteCredential(baseUrl: string, ref: string): Promise<void> {
  const root = cleanBaseUrl(baseUrl)
  await fetch(`${root}/api/credentials/${encodeURIComponent(ref)}`, { method: 'DELETE' })
}

export async function renameCredential(
  baseUrl: string,
  oldRef: string,
  newRef: string,
): Promise<CredentialInfo> {
  const root = cleanBaseUrl(baseUrl)
  const response = await fetch(`${root}/api/credentials/${encodeURIComponent(oldRef)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ newRef }),
  })
  const data = (await response.json().catch(() => ({}))) as CredentialInfo & { error?: string }
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return { ref: data.ref, preview: data.preview }
}

/* ── 模型发现（llm/discoverModels） ───────────────────── */

