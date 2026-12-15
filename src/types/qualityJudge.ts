export type CriterionEvaluator = 'agent' | 'jev' | 'python' | 'human'
export type CriterionJudgeType = 'score' | 'choice'

export interface CriterionOptionItem {
  key: string
  description: string
}

export interface QualityCriterionItem {
  id: string
  label: string
  /** 当前节点的判断方式；当作为子节点且 inheritEvaluator=true 时，运行时自动继承父节点方式 */
  evaluator: CriterionEvaluator
  /** 是否继承父节点的判断方式（仅子节点有效，默认 true） */
  inheritEvaluator?: boolean
  judgeType: CriterionJudgeType
  instructions: string
  maxScore: number
  minScore: number
  levels: string[]
  options: CriterionOptionItem[]
  passOptions: string[]
  pythonCode?: string
  jevModel?: string
  aiPreReview?: boolean
  weight: number
  required: boolean
  /** 子评分项（有非空 children 时视为分组节点，运行时可由父组的 Jev/AI/Py 一次批量评完并自底向上聚合） */
  children?: QualityCriterionItem[]
}

export interface FlatCriterionRow {
  item: QualityCriterionItem
  depth: number
  parentId: string | null
  parentEvaluator: CriterionEvaluator | null
  effectiveEvaluator: CriterionEvaluator
  isGroup: boolean
  pathLabels: string[]
}

/** 将两层评分项树展平为可视化列表：严格限制最多 2 层，第二层强制继承第一层的判断方式 */
export function flattenCriteriaTree(
  nodes: QualityCriterionItem[],
  depth = 0,
  parentId: string | null = null,
  parentEvaluator: CriterionEvaluator | null = null,
  parentPath: string[] = [],
  collapsedIds?: Set<string>,
): FlatCriterionRow[] {
  const out: FlatCriterionRow[] = []
  for (const node of nodes) {
    const canHaveChildren = depth === 0
    const isGroup = canHaveChildren && Array.isArray(node.children) && node.children.length > 0
    const effectiveEvaluator: CriterionEvaluator =
      depth > 0 && parentEvaluator ? parentEvaluator : node.evaluator
    const pathLabels = [...parentPath, node.label]
    out.push({
      item: node,
      depth,
      parentId,
      parentEvaluator,
      effectiveEvaluator,
      isGroup,
      pathLabels,
    })
    if (isGroup && !(collapsedIds && collapsedIds.has(node.id))) {
      out.push(
        ...flattenCriteriaTree(
          node.children!,
          1,
          node.id,
          effectiveEvaluator,
          pathLabels,
          collapsedIds,
        ),
      )
    }
  }
  return out
}

/** 仅提取全部叶子评分项（实际参与打分/选选项的最小项） */
export function collectLeafCriteria(nodes: QualityCriterionItem[]): FlatCriterionRow[] {
  return flattenCriteriaTree(nodes).filter((r) => !r.isGroup)
}

/** 递归更新树中指定 id 的节点 */
export function patchCriterionInTree(
  nodes: QualityCriterionItem[],
  id: string,
  patch: Partial<QualityCriterionItem>,
): QualityCriterionItem[] {
  return nodes.map((n) => {
    if (n.id === id) {
      return { ...n, ...patch }
    }
    if (n.children && n.children.length > 0) {
      return { ...n, children: patchCriterionInTree(n.children, id, patch) }
    }
    return n
  })
}

/** 递归向指定父节点追加一个子评分项 */
export function appendChildInTree(
  nodes: QualityCriterionItem[],
  parentId: string,
  child: QualityCriterionItem,
): QualityCriterionItem[] {
  return nodes.map((n) => {
    if (n.id === parentId) {
      return { ...n, children: [...(n.children ?? []), child] }
    }
    if (n.children && n.children.length > 0) {
      return { ...n, children: appendChildInTree(n.children, parentId, child) }
    }
    return n
  })
}

/** 递归删除树中指定 id 的节点 */
export function removeCriterionInTree(
  nodes: QualityCriterionItem[],
  id: string,
): QualityCriterionItem[] {
  return nodes
    .filter((n) => n.id !== id)
    .map((n) =>
      n.children && n.children.length > 0
        ? { ...n, children: removeCriterionInTree(n.children, id) }
        : n,
    )
}

/** 统计树中所有节点数量 */
export function countTreeNodes(nodes: QualityCriterionItem[]): number {
  let count = 0
  for (const n of nodes) {
    count += 1
    if (n.children && n.children.length > 0) {
      count += countTreeNodes(n.children)
    }
  }
  return count
}

export interface QualityJudgeVersion {
  id: string
  desc: string
  criteria: QualityCriterionItem[]
  passThreshold: number
  at: number
}

export function parseQualityJudgeVersions(raw: unknown): QualityJudgeVersion[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
      .map((v) => ({
        id: String(v.id ?? ''),
        desc: String(v.desc ?? ''),
        criteria: Array.isArray(v.criteria) ? (v.criteria as QualityCriterionItem[]) : [],
        passThreshold:
          typeof v.passThreshold === 'number' && Number.isFinite(v.passThreshold)
            ? Math.max(0, Math.min(100, Math.round(v.passThreshold)))
            : 70,
        at: typeof v.at === 'number' ? v.at : 0,
      }))
      .filter((v) => v.id)
  } catch {
    return []
  }
}

export function serializeQualityJudgeSnapshot(
  criteria: unknown,
  passThreshold: number,
): string {
  const normalizedThreshold = Math.max(0, Math.min(100, Math.round(Number(passThreshold) || 70)))
  return JSON.stringify({ criteria: Array.isArray(criteria) ? criteria : [], passThreshold: normalizedThreshold })
}
