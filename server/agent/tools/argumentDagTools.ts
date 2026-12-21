import { z } from 'zod'
import { piTool as tool } from '../piRuntime'
import type {
  ArgumentDagData,
  ArgumentDagLink,
  ArgumentEvidence,
  ArgumentNodeKind,
  ArgumentNodeRole,
  ArgumentRelationType,
  AtomicArgumentNode,
} from '../../../src/types/argumentDag'
import {
  genArgumentId,
  getArgumentDagStats,
  parseArgumentDag,
  topoSortArgumentDag,
  wouldCreateCycle,
} from '../../../src/utils/argumentDag'

export interface ArgumentDagModeContext {
  dag: ArgumentDagData
}

const KIND_ENUM = z.enum(['argument', 'fact'])
const ROLE_ENUM = z.enum(['root', 'claim', 'evidence', 'counter', 'conclusion'])
const RELATION_ENUM = z.enum(['parent', 'support', 'causal', 'progressive', 'contrast', 'rebut'])
const EVIDENCE_SCHEMA = z.object({
  id: z.string().optional(),
  content: z.string().describe('具体数据、事实、案例或引文内容'),
  source: z.string().optional().describe('信源出处（财报/论文/实测/用户提供资料）'),
  status: z
    .enum(['verified', 'pending'])
    .default('verified')
    .describe('verified=已核实数据，pending=待补充数据占位'),
})

export function registerArgumentDagTools(
  tools: Record<string, ReturnType<typeof tool>>,
  initialDag: ArgumentDagData,
  emitSync: (dagJson: string) => void,
  pushLog: (msg: string) => void,
): { getWorkingDag: () => ArgumentDagData } {
  let workingDag = parseArgumentDag(JSON.stringify(initialDag))

  const persist = () => {
    emitSync(JSON.stringify(workingDag))
  }

  tools.get_argument_dag = tool({
    description:
      '读取当前「论点树」完整状态：主题、所有原子论点节点（含阐述与数据支撑）、父子与跨分支语义连线、叙事顺序以及当前文章字数。',
    inputSchema: z.object({}),
    execute: async () => ({
      ok: true,
      stats: getArgumentDagStats(workingDag),
      dag: {
        ...workingDag,
        article: workingDag.article
          ? `[已生成文章，共 ${workingDag.article.length} 字；如需查看全文请直接读取或覆盖]`
          : '',
      },
    }),
  })

  tools.upsert_argument_node = tool({
    description:
      '新增或更新一个原子论点节点（论点主张、阐述、数据支撑、叙事角色与过渡提示）。可同时传入 parentId 与 relation 直接连到父节点下；已锁定的节点不可修改。',
    inputSchema: z.object({
      id: z.string().optional().describe('节点 ID；不传则新建原子节点'),
      kind: KIND_ENUM.optional().describe('节点类型：argument=论点（无需数据支持），fact=事实（需要数据/信源支持）。不传时 role=evidence 自动归为 fact，其余为 argument'),
      title: z.string().describe('一句话核心主张或客观事实'),
      role: ROLE_ENUM.default('claim').describe('节点角色'),
      elaboration: z.string().default('').describe('论点阐述或事实说明（Markdown 格式）'),
      evidences: z
        .array(EVIDENCE_SCHEMA)
        .optional()
        .describe('仅 fact（事实）节点需要的数据/信源支撑列表；论点节点无需填写'),
      narrativeRole: z.string().optional().describe('叙事角色（如：开头钩子/冲突引入/数据实锤/收束升华）'),
      transitionHint: z.string().optional().describe('叙事层衔接上下文的过渡提示'),
      parentId: z.string().optional().describe('可选：父节点 ID，自动建立 parentId -> 本节点 的连线（叶点不可作为父节点）'),
      isLeaf: z.boolean().optional().describe('是否设为叶点（true 后不能再往下细分添加子节点）'),
      relation: RELATION_ENUM.optional().describe('与 parentId 的语义关系，默认 parent'),
      linkLabel: z.string().optional().describe('可选：与 parentId 连线的自定义说明'),
    }),
    execute: async (args) => {
      const existingIdx = args.id
        ? workingDag.nodes.findIndex((n) => n.id === args.id)
        : -1
      if (existingIdx !== -1 && workingDag.nodes[existingIdx].locked) {
        return {
          ok: false,
          error: `节点「${workingDag.nodes[existingIdx].title}」已锁定，不可修改`,
        }
      }
      const nodeId = existingIdx !== -1 ? workingDag.nodes[existingIdx].id : args.id?.trim() || genArgumentId('arg')
      const prev = existingIdx !== -1 ? workingDag.nodes[existingIdx] : undefined
      const evidences: ArgumentEvidence[] = args.evidences
        ? args.evidences.map((e, idx) => ({
            id: e.id?.trim() || genArgumentId(`ev${idx}`),
            content: e.content.trim(),
            ...(e.source?.trim() ? { source: e.source.trim() } : {}),
            status: e.status === 'pending' ? 'pending' : 'verified',
          }))
        : prev?.evidences ?? []

      const resolvedRole = (args.role ?? prev?.role ?? 'claim') as ArgumentNodeRole
      const resolvedKind: ArgumentNodeKind =
        args.kind ?? prev?.kind ?? (resolvedRole === 'evidence' ? 'fact' : 'argument')
      const nextNode: AtomicArgumentNode = {
        id: nodeId,
        kind: resolvedKind,
        title: args.title.trim(),
        role: resolvedRole,
        elaboration: args.elaboration ?? prev?.elaboration ?? '',
        evidences,
        locked: prev?.locked ?? false,
        isLeaf: args.isLeaf !== undefined ? args.isLeaf : prev?.isLeaf ?? false,
        ...(args.narrativeRole !== undefined
          ? args.narrativeRole.trim()
            ? { narrativeRole: args.narrativeRole.trim() }
            : {}
          : prev?.narrativeRole
            ? { narrativeRole: prev.narrativeRole }
            : {}),
        ...(args.transitionHint !== undefined
          ? args.transitionHint.trim()
            ? { transitionHint: args.transitionHint.trim() }
            : {}
          : prev?.transitionHint
            ? { transitionHint: prev.transitionHint }
            : {}),
      }

      if (existingIdx !== -1) {
        workingDag.nodes[existingIdx] = nextNode
      } else {
        workingDag.nodes.push(nextNode)
        if (!workingDag.narrativeOrder.includes(nodeId)) {
          workingDag.narrativeOrder.push(nodeId)
        }
      }

      let linkAdded: ArgumentDagLink | undefined
      if (args.parentId?.trim()) {
        const parentId = args.parentId.trim()
        const parentNode = workingDag.nodes.find((n) => n.id === parentId)
        const rel: ArgumentRelationType = (args.relation ?? 'parent') as ArgumentRelationType
        if (parentNode && rel === 'parent' && parentNode.isLeaf) {
          return {
            ok: false,
            error: `节点「${parentNode.title}」已设为叶点，不能再往下细分添加子节点`,
          }
        }
        if (parentNode && parentId !== nodeId && !wouldCreateCycle(workingDag.links, parentId, nodeId)) {
          const exists = workingDag.links.some(
            (l) => l.source === parentId && l.target === nodeId && l.relation === rel,
          )
          if (!exists) {
            linkAdded = {
              id: genArgumentId('lnk'),
              source: parentId,
              target: nodeId,
              relation: rel,
              ...(args.linkLabel?.trim() ? { label: args.linkLabel.trim() } : {}),
            }
            workingDag.links.push(linkAdded)
          }
        }
      }

      persist()
      pushLog(`[论点树] ${existingIdx !== -1 ? '更新' : '新增'}原子论点「${nextNode.title}」`)
      return {
        ok: true,
        node: nextNode,
        ...(linkAdded ? { linkAdded } : {}),
        stats: getArgumentDagStats(workingDag),
      }
    },
  })

  tools.delete_argument_node = tool({
    description: '删除指定原子论点节点及其关联连线（已锁定节点不可删除）。',
    inputSchema: z.object({
      nodeId: z.string().describe('要删除的原子节点 ID'),
    }),
    execute: async ({ nodeId }) => {
      const target = workingDag.nodes.find((n) => n.id === nodeId)
      if (!target) return { ok: false, error: `未找到节点 ${nodeId}` }
      if (target.locked) return { ok: false, error: `节点「${target.title}」已锁定，不可删除` }
      workingDag.nodes = workingDag.nodes.filter((n) => n.id !== nodeId)
      workingDag.links = workingDag.links.filter((l) => l.source !== nodeId && l.target !== nodeId)
      workingDag.narrativeOrder = workingDag.narrativeOrder.filter((id) => id !== nodeId)
      persist()
      pushLog(`[论点树] 删除原子论点「${target.title}」`)
      return { ok: true, deletedId: nodeId, stats: getArgumentDagStats(workingDag) }
    },
  })

  tools.upsert_argument_link = tool({
    description:
      '在两个原子论点之间新增或更新一条有向语义连线（parent/support/causal/progressive/contrast/rebut），自动检测 DAG 环路。',
    inputSchema: z.object({
      source: z.string().describe('起点原子节点 ID'),
      target: z.string().describe('终点原子节点 ID'),
      relation: RELATION_ENUM.describe('语义关系类型'),
      label: z.string().optional().describe('可选自定义关系说明'),
    }),
    execute: async ({ source, target, relation, label }) => {
      const sourceNode = workingDag.nodes.find((n) => n.id === source)
      if (!sourceNode) {
        return { ok: false, error: `未找到起点节点 ${source}` }
      }
      if (!workingDag.nodes.some((n) => n.id === target)) {
        return { ok: false, error: `未找到终点节点 ${target}` }
      }
      if (relation === 'parent' && sourceNode.isLeaf) {
        return {
          ok: false,
          error: `节点「${sourceNode.title}」已设为叶点，不能再往下细分添加子节点`,
        }
      }
      if (wouldCreateCycle(workingDag.links, source, target)) {
        return { ok: false, error: '该连线会形成环路，DAG 不允许出现闭环' }
      }
      const existing = workingDag.links.find(
        (l) => l.source === source && l.target === target && l.relation === relation,
      )
      if (existing) {
        if (label !== undefined) existing.label = label.trim() || undefined
        persist()
        return { ok: true, link: existing, updated: true }
      }
      const link: ArgumentDagLink = {
        id: genArgumentId('lnk'),
        source,
        target,
        relation: relation as ArgumentRelationType,
        ...(label?.trim() ? { label: label.trim() } : {}),
      }
      workingDag.links.push(link)
      persist()
      pushLog(`[论点树] 新增连线 ${source} —(${label || relation})→ ${target}`)
      return { ok: true, link }
    },
  })

  tools.delete_argument_link = tool({
    description: '删除指定 ID 的关系连线。',
    inputSchema: z.object({
      linkId: z.string().describe('连线 ID'),
    }),
    execute: async ({ linkId }) => {
      const before = workingDag.links.length
      workingDag.links = workingDag.links.filter((l) => l.id !== linkId)
      if (workingDag.links.length === before) {
        return { ok: false, error: `未找到连线 ${linkId}` }
      }
      persist()
      return { ok: true, deletedId: linkId }
    },
  })

  tools.replace_argument_dag = tool({
    description:
      '一次性批量写入整棵论点 DAG 树（适合首次讨论主题后快速构建完整骨架）。已锁定的现有节点会被自动保留。',
    inputSchema: z.object({
      topic: z.string().optional().describe('文章主题或核心立场'),
      nodes: z
        .array(
          z.object({
            id: z.string().describe('节点唯一 ID，如 n1、n2'),
            kind: KIND_ENUM.optional().describe('argument=论点（无需数据支持），fact=事实（需要数据支持）'),
            title: z.string().describe('一句话原子论点或客观事实'),
            role: ROLE_ENUM.default('claim'),
            elaboration: z.string().default(''),
            evidences: z.array(EVIDENCE_SCHEMA).default([]),
            isLeaf: z.boolean().optional(),
            narrativeRole: z.string().optional(),
            transitionHint: z.string().optional(),
          }),
        )
        .describe('原子论点节点列表'),
      links: z
        .array(
          z.object({
            source: z.string(),
            target: z.string(),
            relation: RELATION_ENUM.default('parent'),
            label: z.string().optional(),
          }),
        )
        .default([])
        .describe('父子与跨分支语义连线列表'),
      narrativeOrder: z.array(z.string()).optional().describe('可选：叙事层线性顺序节点 ID 列表'),
    }),
    execute: async (args) => {
      const lockedNodes = workingDag.nodes.filter((n) => n.locked)
      const lockedIds = new Set(lockedNodes.map((n) => n.id))
      const incomingNodes: AtomicArgumentNode[] = args.nodes
        .filter((n) => !lockedIds.has(n.id))
        .map((n) => {
          const role = n.role as ArgumentNodeRole
          const kind: ArgumentNodeKind = n.kind ?? (role === 'evidence' ? 'fact' : 'argument')
          return {
          id: n.id.trim(),
          kind,
          title: n.title.trim(),
          role,
          elaboration: n.elaboration ?? '',
          evidences: (n.evidences ?? []).map((e, i) => ({
            id: e.id?.trim() || genArgumentId(`ev${i}`),
            content: e.content.trim(),
            ...(e.source?.trim() ? { source: e.source.trim() } : {}),
            status: e.status === 'pending' ? 'pending' : 'verified',
          })),
          locked: false,
          isLeaf: n.isLeaf === true,
          ...(n.narrativeRole?.trim() ? { narrativeRole: n.narrativeRole.trim() } : {}),
          ...(n.transitionHint?.trim() ? { transitionHint: n.transitionHint.trim() } : {}),
          }
        })

      const mergedNodes = [...lockedNodes, ...incomingNodes]
      const mergedMap = new Map(mergedNodes.map((n) => [n.id, n]))
      const validIds = new Set(mergedNodes.map((n) => n.id))
      const cleanLinks: ArgumentDagLink[] = []
      for (const l of args.links ?? []) {
        if (!validIds.has(l.source) || !validIds.has(l.target) || l.source === l.target) continue
        if (l.relation === 'parent' && mergedMap.get(l.source)?.isLeaf) continue
        if (wouldCreateCycle(cleanLinks, l.source, l.target)) continue
        cleanLinks.push({
          id: genArgumentId('lnk'),
          source: l.source,
          target: l.target,
          relation: l.relation as ArgumentRelationType,
          ...(l.label?.trim() ? { label: l.label.trim() } : {}),
        })
      }

      const nextDag: ArgumentDagData = {
        topic: args.topic !== undefined ? args.topic.trim() : workingDag.topic,
        nodes: mergedNodes,
        links: cleanLinks,
        narrativeOrder: [],
        article: workingDag.article,
      }
      const rawOrder =
        args.narrativeOrder && args.narrativeOrder.length > 0
          ? args.narrativeOrder.filter((id, idx, arr) => validIds.has(id) && arr.indexOf(id) === idx)
          : topoSortArgumentDag(nextDag)
      nextDag.narrativeOrder = rawOrder
      workingDag = nextDag
      persist()
      const stats = getArgumentDagStats(workingDag)
      pushLog(`[论点树] 已写入完整图谱（${stats.nodeCount} 论点 / ${stats.linkCount} 连线）`)
      return { ok: true, stats }
    },
  })

  tools.set_narrative_order = tool({
    description:
      '编排「叙事层」线性阅读顺序：将 DAG 节点按最适合读者阅读的节奏拉平排序（如把震撼数据前置当钩子、把反驳放中段制造冲突），可同时更新节点的叙事角色和过渡提示。',
    inputSchema: z.object({
      order: z.array(z.string()).describe('按阅读先后排列的原子节点 ID 列表'),
      annotations: z
        .array(
          z.object({
            nodeId: z.string(),
            narrativeRole: z.string().optional(),
            transitionHint: z.string().optional(),
          }),
        )
        .optional()
        .describe('可选：为节点补充叙事角色与过渡提示'),
    }),
    execute: async ({ order, annotations }) => {
      const validIds = new Set(workingDag.nodes.map((n) => n.id))
      const cleanOrder = order.filter((id, idx, arr) => validIds.has(id) && arr.indexOf(id) === idx)
      workingDag.narrativeOrder = cleanOrder
      if (annotations) {
        const annMap = new Map(annotations.map((a) => [a.nodeId, a]))
        for (const n of workingDag.nodes) {
          if (n.locked) continue
          const ann = annMap.get(n.id)
          if (!ann) continue
          if (ann.narrativeRole !== undefined) n.narrativeRole = ann.narrativeRole.trim() || undefined
          if (ann.transitionHint !== undefined) n.transitionHint = ann.transitionHint.trim() || undefined
        }
      }
      persist()
      pushLog(`[论点树] 已更新叙事顺序（共 ${cleanOrder.length} 节）`)
      return { ok: true, narrativeOrder: cleanOrder }
    },
  })

  tools.set_argument_article = tool({
    description:
      '将「表达层」最终生成的 Markdown 文章写入组件。必须严格遵循信源隔离原则：只使用原子节点已核实的数据，缺数据的位置保留 [待补充数据] 占位。',
    inputSchema: z.object({
      article: z.string().describe('完整的 Markdown 文章正文'),
    }),
    execute: async ({ article }) => {
      workingDag.article = article.trim()
      persist()
      pushLog(`[论点树] 已写入成文（${workingDag.article.length} 字）`)
      return { ok: true, length: workingDag.article.length }
    },
  })

  return {
    getWorkingDag: () => workingDag,
  }
}

export function buildArgumentDagSystemPromptBlock(dag: ArgumentDagData): string {
  const stats = getArgumentDagStats(dag)
  const lines = [
    '你当前是「论点树（DAG）」写作智能体：将文章创作拆解为「逻辑层（原子论点 DAG）→ 叙事层（线性大纲）→ 表达层（严格信源成文）」三层工程流水线。',
    `当前状态：主题「${dag.topic || '未设定'}」，共 ${stats.nodeCount} 个节点（${stats.argumentCount} 论点 / ${stats.factCount} 事实）、${stats.linkCount} 条语义连线、${stats.verifiedEvidence} 条已核实数据、${stats.pendingEvidence} 条待补充数据、叙事编排 ${stats.narrativeCount} 节、成文 ${stats.articleChars} 字。`,
    '### 核心铁律（严格遵守）',
    '1. **区分「论点」与「事实」**：节点分为 `kind: "argument"`（论点：观点、判断、逻辑推演、机制分析，**不需要**数据支持）与 `kind: "fact"`（事实：具体统计数字、案例、财报、论文结论，**只有事实点才需要**填写 `evidences`）。不要强行给纯逻辑/观点论点塞数据支撑。',
    '2. **严格信源隔离（防幻觉）**：严禁凭记忆编造任何数字、年份、财报或案例。事实点只允许引用用户提供的材料、上游连入的资料或已挂载工具查到的真实数据；若某个**事实点**缺少数据支撑，在 `evidences` 中显式写入 `status: "pending"`，并在成文时使用 `[待补充数据]` 占位。',
    '3. **原子化拆解（保深度）**：每个节点必须是一个不可再分的原子论点或单一事实（拒绝“分析现状、提出建议”式空话），写清核心主张 `title` 与 Markdown 格式的阐述 `elaboration`。',
    '3. **语义化 DAG 连线**：父子拆解用 `parent`，跨分支逻辑必须标注明确语义：`support`（支撑）、`causal`（因果）、`progressive`（递进）、`contrast`（对比/转折）、`rebut`（反驳），不可形成环路。',
    '4. **先叙事编排再成文（去 PPT 味）**：不要直接按树机械拼接段落；先调用 `set_narrative_order` 按读者阅读节奏拉平排序（例如把震撼数据前置做开头钩子、把反驳放中段制造冲突）并写好 `transitionHint`，最后严格按叙事顺序与原子节点素材调用 `set_argument_article` 成文。',
    '5. **实时同步与状态约束**：讨论中每确定论点、修改阐述、补充数据、调整叙事顺序或生成文章时，立即调用对应工具同步到画布图谱。已锁定（`locked: true`）的节点不可修改或删除；已设为叶点（`isLeaf: true`）的节点不可再往下细分添加 `parent` 子节点。',
  ]
  return `<argument_dag>\n${lines.join('\n')}\n</argument_dag>`
}
