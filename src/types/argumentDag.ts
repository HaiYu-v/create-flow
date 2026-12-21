export type ArgumentNodeKind = 'argument' | 'fact'

export type ArgumentNodeRole = 'root' | 'claim' | 'evidence' | 'counter' | 'conclusion'

export type ArgumentRelationType =
  | 'parent'
  | 'support'
  | 'causal'
  | 'progressive'
  | 'contrast'
  | 'rebut'

export type ArgumentEvidenceStatus = 'verified' | 'pending'

export interface ArgumentEvidence {
  id: string
  /** 一句话描述这个数据怎么验实 */
  content: string
  /** 数据来源标注（如财报、论文、统计公报等） */
  source?: string
  /** 数据来源目标网址（有网址时可点击跳转） */
  url?: string
  /** verified=已核实，pending=待验实/待补充 */
  status: ArgumentEvidenceStatus
}

export interface AtomicArgumentNode {
  id: string
  /** 节点大类：argument=论点（无需数据支持），fact=事实（需要数据/信源支持） */
  kind: ArgumentNodeKind
  /** 原子论点或事实的一句话核心主张 */
  title: string
  /** 节点角色 */
  role: ArgumentNodeRole
  /** 论点阐述或事实说明（机制、逻辑推演） */
  elaboration: string
  /** 仅事实点需要：绑定在原子节点上的数据/事实支撑 */
  evidences: ArgumentEvidence[]
  /** 锁定后不可再修改或删除 */
  locked?: boolean
  /** 叶点：开启后为叶子节点，不能再往下细分添加子节点 */
  isLeaf?: boolean
  /** 叙事层角色（如：开头钩子 / 冲突引入 / 展开论证 / 数据实锤 / 收束升华） */
  narrativeRole?: string
  /** 叙事层与上下文的过渡提示 */
  transitionHint?: string
}

export interface ArgumentDagLink {
  id: string
  /** 起点原子节点 ID */
  source: string
  /** 终点原子节点 ID */
  target: string
  /** 语义关系类型 */
  relation: ArgumentRelationType
  /** 可选自定义关系说明 */
  label?: string
}

export interface ArgumentDagData {
  /** 文章主题或核心立场 */
  topic: string
  /** 逻辑层：原子论点节点列表 */
  nodes: AtomicArgumentNode[]
  /** 逻辑层：父子与跨分支语义连线（构成 DAG） */
  links: ArgumentDagLink[]
  /** 叙事层：拉平后的线性阅读节点 ID 顺序 */
  narrativeOrder: string[]
  /** 表达层：严格按叙事层与原子节点素材生成的 Markdown 文章 */
  article: string
}

export const ARGUMENT_KIND_META: Record<
  ArgumentNodeKind,
  { label: string; color: string; bg: string }
> = {
  argument: { label: '论点', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.16)' },
  fact: { label: '事实', color: '#34d399', bg: 'rgba(52, 211, 153, 0.16)' },
}

export const ARGUMENT_ROLE_META: Record<
  ArgumentNodeRole,
  { label: string; color: string; bg: string }
> = {
  root: { label: '核心论点', color: '#f43f5e', bg: 'rgba(244, 63, 94, 0.22)' },
  claim: { label: '分论点', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.2)' },
  evidence: { label: '事实/数据', color: '#34d399', bg: 'rgba(52, 211, 153, 0.2)' },
  counter: { label: '反驳/质疑', color: '#fb923c', bg: 'rgba(251, 146, 60, 0.2)' },
  conclusion: { label: '结论/收束', color: '#a78bfa', bg: 'rgba(167, 139, 250, 0.2)' },
}

export const ARGUMENT_RELATION_META: Record<
  ArgumentRelationType,
  { label: string; color: string; dashed?: boolean }
> = {
  parent: { label: '拆解', color: '#64748b' },
  support: { label: '支撑', color: '#34d399', dashed: true },
  causal: { label: '因果', color: '#f59e0b', dashed: true },
  progressive: { label: '递进', color: '#a78bfa', dashed: true },
  contrast: { label: '对比/转折', color: '#38bdf8', dashed: true },
  rebut: { label: '反驳', color: '#fb7185', dashed: true },
}
