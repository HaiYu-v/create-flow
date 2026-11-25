/** 作品发布节点的「标签组」：每个发布节点各自维护一套，可按组启用 / 停用。 */
export interface PublishTagGroup {
  id: string
  name: string
  /** 空格 / 逗号 / 换行分隔的话题，带不带 # 均可 */
  tags: string
  enabled: boolean
}

function makeGroupId(): string {
  return `tg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export function createTagGroup(name = '新标签组', tags = ''): PublishTagGroup {
  return { id: makeGroupId(), name, tags, enabled: true }
}

export function parseTagGroups(raw: unknown): PublishTagGroup[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const out: PublishTagGroup[] = []
    const seen = new Set<string>()
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Partial<PublishTagGroup>
      const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : makeGroupId()
      if (seen.has(id)) continue
      seen.add(id)
      out.push({
        id,
        name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : '未命名标签组',
        tags: typeof rec.tags === 'string' ? rec.tags : '',
        enabled: rec.enabled !== false,
      })
    }
    return out
  } catch {
    return []
  }
}

export function serializeTagGroups(groups: PublishTagGroup[]): string {
  return JSON.stringify(
    groups.map((g) => ({ id: g.id, name: g.name, tags: g.tags, enabled: g.enabled })),
  )
}

/** 把一段文本拆成规范化话题（统一补 #、去重）。 */
export function splitTags(text: string): string[] {
  const parts = text
    .split(/[\s,，、;；#＃]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  return parts.map((s) => `#${s}`)
}

/** 合并所有已启用标签组与临时标签，得到最终要发布的话题列表。 */
export function resolvePublishTags(groupsRaw: unknown, extraTags: string): string[] {
  const merged: string[] = []
  for (const g of parseTagGroups(groupsRaw)) {
    if (g.enabled) merged.push(...splitTags(g.tags))
  }
  merged.push(...splitTags(extraTags))
  const seen = new Set<string>()
  return merged.filter((t) => {
    const key = t.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
