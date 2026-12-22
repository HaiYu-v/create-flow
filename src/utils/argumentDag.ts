import {
  ARGUMENT_RELATION_META,
  ARGUMENT_ROLE_META,
  type ArgumentDagData,
  type ArgumentDagLink,
  type ArgumentEvidence,
  type ArgumentNodeKind,
  type ArgumentNodeRole,
  type ArgumentRelationType,
  type AtomicArgumentNode,
} from '@/types/argumentDag'

const VALID_ROLES = new Set<ArgumentNodeRole>(['root', 'claim', 'evidence', 'conclusion'])
const VALID_RELATIONS = new Set<ArgumentRelationType>([
  'parent',
  'support',
  'causal',
  'progressive',
  'contrast',
  'rebut',
])

export function createEmptyArgumentDag(): ArgumentDagData {
  return {
    topic: '',
    nodes: [],
    links: [],
    narrativeOrder: [],
    article: '',
  }
}

export function genArgumentId(prefix = 'arg'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function normalizeEvidence(raw: unknown, idx: number): ArgumentEvidence | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const content = String(r.content ?? '').trim()
  const source = String(r.source ?? '').trim()
  const url = String(r.url ?? '').trim()
  const status = r.status === 'pending' ? 'pending' : 'verified'
  return {
    id: String(r.id ?? `ev-${idx + 1}`),
    content,
    ...(source ? { source } : {}),
    ...(url ? { url } : {}),
    status,
  }
}

function normalizeNode(raw: unknown, idx: number): AtomicArgumentNode | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const roleRaw = String(r.role ?? 'claim') as ArgumentNodeRole
  const role: ArgumentNodeRole = VALID_ROLES.has(roleRaw) ? roleRaw : 'claim'
  const kindRaw = String(r.kind ?? '')
  const kind: ArgumentNodeKind =
    kindRaw === 'fact' || kindRaw === 'argument'
      ? kindRaw
      : role === 'evidence'
        ? 'fact'
        : 'argument'
  const evidencesRaw = Array.isArray(r.evidences) ? r.evidences : []
  const evidences = evidencesRaw
    .map((e, i) => normalizeEvidence(e, i))
    .filter((e): e is ArgumentEvidence => Boolean(e))
  const narrativeRole = String(r.narrativeRole ?? '').trim()
  const transitionHint = String(r.transitionHint ?? '').trim()
  return {
    id: String(r.id ?? `arg-${idx + 1}`),
    kind,
    title: String(r.title ?? (kind === 'fact' ? `事实 ${idx + 1}` : `论点 ${idx + 1}`)),
    role,
    elaboration: String(r.elaboration ?? ''),
    evidences,
    locked: r.locked === true,
    isLeaf: r.isLeaf === true,
    ...(narrativeRole ? { narrativeRole } : {}),
    ...(transitionHint ? { transitionHint } : {}),
  }
}

function normalizeLink(raw: unknown, idx: number, nodeIds: Set<string>): ArgumentDagLink | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const source = String(
    typeof r.source === 'object' && r.source && 'id' in (r.source as Record<string, unknown>)
      ? (r.source as Record<string, unknown>).id
      : r.source ?? '',
  ).trim()
  const target = String(
    typeof r.target === 'object' && r.target && 'id' in (r.target as Record<string, unknown>)
      ? (r.target as Record<string, unknown>).id
      : r.target ?? '',
  ).trim()
  if (!source || !target || source === target) return null
  if (!nodeIds.has(source) || !nodeIds.has(target)) return null
  const relRaw = String(r.relation ?? 'parent') as ArgumentRelationType
  const relation: ArgumentRelationType = VALID_RELATIONS.has(relRaw) ? relRaw : 'parent'
  const label = String(r.label ?? '').trim()
  return {
    id: String(r.id ?? `lnk-${idx + 1}`),
    source,
    target,
    relation,
    ...(label ? { label } : {}),
  }
}

export const NARRATIVE_LINK_PREFIX = 'link:'
export const NARRATIVE_BLANK_PREFIX = 'blank:'

export function toNarrativeLinkRef(linkId: string): string {
  return `${NARRATIVE_LINK_PREFIX}${linkId}`
}

export function toNarrativeBlankRef(note = ''): string {
  return `${NARRATIVE_BLANK_PREFIX}${note}`
}

export function parseNarrativeRef(
  raw: string,
  nodeIds?: Set<string>,
  linkIds?: Set<string>,
): { type: 'node' | 'link' | 'blank'; id: string; note?: string } | null {
  const ref = raw.trim()
  if (!ref) return null
  if (ref === 'blank' || ref.startsWith(NARRATIVE_BLANK_PREFIX)) {
    const note = ref.startsWith(NARRATIVE_BLANK_PREFIX)
      ? ref.slice(NARRATIVE_BLANK_PREFIX.length)
      : ''
    return { type: 'blank', id: 'blank', note }
  }
  if (ref.startsWith(NARRATIVE_LINK_PREFIX)) {
    const id = ref.slice(NARRATIVE_LINK_PREFIX.length).trim()
    if (!id) return null
    if (linkIds && !linkIds.has(id)) return null
    return { type: 'link', id }
  }
  if (nodeIds && nodeIds.has(ref)) return { type: 'node', id: ref }
  if (linkIds && linkIds.has(ref)) return { type: 'link', id: ref }
  if (!nodeIds && !linkIds) return { type: 'node', id: ref }
  return null
}

export function normalizeNarrativeRef(
  raw: string,
  nodeIds: Set<string>,
  linkIds: Set<string>,
): string | null {
  const parsed = parseNarrativeRef(raw, nodeIds, linkIds)
  if (!parsed) return null
  if (parsed.type === 'blank') return toNarrativeBlankRef(parsed.note ?? '')
  return parsed.type === 'link' ? toNarrativeLinkRef(parsed.id) : parsed.id
}

export function parseArgumentDag(raw: unknown): ArgumentDagData {
  if (!raw) return createEmptyArgumentDag()
  let obj: unknown = raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return createEmptyArgumentDag()
    try {
      obj = JSON.parse(trimmed)
    } catch {
      return createEmptyArgumentDag()
    }
  }
  if (!obj || typeof obj !== 'object') return createEmptyArgumentDag()
  const r = obj as Record<string, unknown>
  const nodes = (Array.isArray(r.nodes) ? r.nodes : [])
    .map((n, i) => normalizeNode(n, i))
    .filter((n): n is AtomicArgumentNode => Boolean(n))
  const nodeIds = new Set(nodes.map((n) => n.id))
  const links = (Array.isArray(r.links) ? r.links : [])
    .map((l, i) => normalizeLink(l, i, nodeIds))
    .filter((l): l is ArgumentDagLink => Boolean(l))
  const linkIds = new Set(links.map((l) => l.id))
  const narrativeOrder = (Array.isArray(r.narrativeOrder) ? r.narrativeOrder : [])
    .map((id) => normalizeNarrativeRef(String(id ?? ''), nodeIds, linkIds))
    .filter((ref): ref is string => Boolean(ref))
  return {
    topic: String(r.topic ?? ''),
    nodes,
    links,
    narrativeOrder,
    article: String(r.article ?? ''),
  }
}

/** 检测添加 source -> target 连线后是否会产生环路 */
export function wouldCreateCycle(
  links: ArgumentDagLink[],
  source: string,
  target: string,
  ignoreLinkId?: string,
): boolean {
  if (source === target) return true
  const adj = new Map<string, string[]>()
  for (const l of links) {
    if (ignoreLinkId && l.id === ignoreLinkId) continue
    const list = adj.get(l.source) ?? []
    list.push(l.target)
    adj.set(l.source, list)
  }
  const visited = new Set<string>()
  const stack = [target]
  while (stack.length > 0) {
    const cur = stack.pop()!
    if (cur === source) return true
    if (visited.has(cur)) continue
    visited.add(cur)
    for (const next of adj.get(cur) ?? []) {
      stack.push(next)
    }
  }
  return false
}

/** 拓扑排序（用于一键生成默认叙事顺序） */
export function topoSortArgumentDag(dag: ArgumentDagData): string[] {
  const indeg = new Map<string, number>()
  const adj = new Map<string, string[]>()
  for (const n of dag.nodes) {
    indeg.set(n.id, 0)
    adj.set(n.id, [])
  }
  for (const l of dag.links) {
    if (!indeg.has(l.source) || !indeg.has(l.target)) continue
    adj.get(l.source)!.push(l.target)
    indeg.set(l.target, (indeg.get(l.target) ?? 0) + 1)
  }
  const queue: string[] = []
  for (const n of dag.nodes) {
    if ((indeg.get(n.id) ?? 0) === 0) queue.push(n.id)
  }
  const order: string[] = []
  while (queue.length > 0) {
    const cur = queue.shift()!
    order.push(cur)
    for (const next of adj.get(cur) ?? []) {
      const nextDeg = (indeg.get(next) ?? 1) - 1
      indeg.set(next, nextDeg)
      if (nextDeg === 0) queue.push(next)
    }
  }
  for (const n of dag.nodes) {
    if (!order.includes(n.id)) order.push(n.id)
  }
  return order
}

/** 统计原子节点的数据核实情况（仅统计「事实」节点的数据支持） */
export function getArgumentDagStats(dag: ArgumentDagData) {
  let verifiedEvidence = 0
  let pendingEvidence = 0
  let noEvidenceNodes = 0
  let argumentCount = 0
  let factCount = 0
  for (const n of dag.nodes) {
    if (n.kind === 'fact') {
      factCount += 1
      if (n.evidences.length === 0) {
        noEvidenceNodes += 1
      } else {
        for (const e of n.evidences) {
          if (e.status === 'pending') pendingEvidence += 1
          else verifiedEvidence += 1
        }
      }
    } else {
      argumentCount += 1
    }
  }
  return {
    nodeCount: dag.nodes.length,
    argumentCount,
    factCount,
    linkCount: dag.links.length,
    verifiedEvidence,
    pendingEvidence,
    noEvidenceNodes,
    narrativeCount: dag.narrativeOrder.length,
    articleChars: dag.article.replace(/\s+/g, '').length,
  }
}

/** 将 DAG 导出为结构化 Markdown（当尚未生成最终文章时，可作为文本输出兜底） */
export function exportArgumentDagMarkdown(dag: ArgumentDagData): string {
  const lines: string[] = []
  if (dag.topic.trim()) {
    lines.push(`# ${dag.topic.trim()}`, '')
  }
  const order = dag.narrativeOrder.length > 0 ? dag.narrativeOrder : topoSortArgumentDag(dag)
  const nodeMap = new Map(dag.nodes.map((n) => [n.id, n]))
  const linkMap = new Map(dag.links.map((l) => [l.id, l]))
  const nodeIds = new Set(nodeMap.keys())
  const linkIds = new Set(linkMap.keys())
  for (const rawRef of order) {
    const parsed = parseNarrativeRef(rawRef, nodeIds, linkIds)
    if (!parsed) continue
    if (parsed.type === 'blank') {
      lines.push(parsed.note?.trim() ? `## [空白] ${parsed.note.trim()}` : '---', '')
      continue
    }
    if (parsed.type === 'link') {
      const l = linkMap.get(parsed.id)
      if (!l) continue
      const src = nodeMap.get(l.source)
      const tgt = nodeMap.get(l.target)
      const relLabel = l.label?.trim() || ARGUMENT_RELATION_META[l.relation]?.label || l.relation
      lines.push(
        `## [关系·${relLabel}] ${src?.title ?? l.source} → ${tgt?.title ?? l.target}`,
        '',
      )
      continue
    }
    const n = nodeMap.get(parsed.id)
    if (!n) continue
    const roleLabel = ARGUMENT_ROLE_META[n.role]?.label ?? n.role
    lines.push(`## [${roleLabel}] ${n.title}`)
    if (n.narrativeRole) lines.push(`- 叙事角色：${n.narrativeRole}`)
    if (n.elaboration.trim()) lines.push('', n.elaboration.trim())
    if (n.kind === 'fact' && n.evidences.length > 0) {
      lines.push('', '**数据验实：**')
      for (const ev of n.evidences) {
        const tag = ev.status === 'pending' ? '[待补充数据] ' : ''
        const linkTarget = ev.url || (ev.source && /^https?:\/\//i.test(ev.source) ? ev.source : '')
        const src = ev.source
          ? linkTarget
            ? `（来源：[${ev.source}](${linkTarget})）`
            : `（来源：${ev.source}）`
          : linkTarget
            ? `（来源：[${linkTarget}](${linkTarget})）`
            : ''
        lines.push(`- ${tag}${ev.content || '待补充'}${src}`)
      }
    }
    const outLinks = dag.links.filter((l) => l.source === n.id)
    if (outLinks.length > 0) {
      lines.push('', '**关联推演：**')
      for (const l of outLinks) {
        const target = nodeMap.get(l.target)
        if (!target) continue
        const relLabel = l.label?.trim() || ARGUMENT_RELATION_META[l.relation]?.label || l.relation
        lines.push(`- —(${relLabel})→ ${target.title}`)
      }
    }
    lines.push('')
  }
  return lines.join('\n').trim()
}
