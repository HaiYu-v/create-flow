import { z } from 'zod'
import { piTool as tool, type PiToolDef as Tool } from '../piRuntime'
import {
  gitCommitArgumentDag,
  gitDiffRepo,
  gitLogRepo,
  gitRestoreArgumentDag,
} from '../../runners/gitRunner'
import type { AgentToolHost } from '../types'
import {
  ARGUMENT_RELATION_META,
  type ArgumentDagData,
  type ArgumentDagLink,
  type ArgumentEvidence,
  type ArgumentNodeKind,
  type ArgumentNodeRole,
  type ArgumentRelationType,
  type AtomicArgumentNode,
} from '../../../src/types/argumentDag'
import {
  genArgumentId,
  getArgumentDagStats,
  normalizeNarrativeRef,
  parseArgumentDag,
  parseNarrativeRef,
  toNarrativeBlankRef,
  toNarrativeLinkRef,
  topoSortArgumentDag,
  wouldCreateCycle,
} from '../../../src/utils/argumentDag'

const KIND_ENUM = z.enum(['argument', 'fact'])
const ROLE_ENUM = z.enum(['root', 'claim', 'evidence', 'conclusion'])
const RELATION_ENUM = z.enum(['parent', 'support', 'causal', 'progressive', 'contrast', 'rebut'])
const EVIDENCE_SCHEMA = z.object({
  id: z.string().optional(),
  content: z.string().describe('一句话描述这个数据怎么验实'),
  source: z.string().optional().describe('数据来源标注（财报/论文/统计公报/用户提供资料）'),
  url: z.string().optional().describe('可选：数据来源目标网址，点击可跳转'),
  status: z
    .enum(['verified', 'pending'])
    .default('verified')
    .describe('verified=已验实，pending=待补充/待验实'),
})

/**
 * 为已挂载「论点树」工具节点的任意智能体注册论点树读写工具。
 * 支持同时连接多个论点树节点（通过可选参数 dagName 指定，默认第 1 个）。
 */
export function registerArgumentDagHostTools(host: AgentToolHost, tools: Record<string, Tool>) {
  if (host.argumentDagTools.length === 0) return

  const canWriteAny = host.argumentDagTools.some((t) => !t.locked)

  const resolveDagTarget = (dagName?: string) =>
    (dagName ? host.argumentDagTools.find((t) => t.name === dagName) : undefined) ??
    host.argumentDagTools[0]

  const readWorkingDag = (target: AgentToolHost['argumentDagTools'][number]): ArgumentDagData =>
    parseArgumentDag(target.dagJson)

  const saveWorkingDag = (
    target: AgentToolHost['argumentDagTools'][number],
    next: ArgumentDagData,
  ) => {
    const serialized = JSON.stringify(next)
    target.dagJson = serialized
    host.emitWidgetSync?.(target.nodeId, 'dagJson', serialized)
  }

  tools.get_argument_dag = tool({
    description:
      '读取已连入「论点树」节点的完整状态：主题、所有原子节点（分论/事实/结论、Markdown 论述、数据验实、锁定与叶点状态）、父子与跨分支语义连线、叙事顺序以及当前文章字数。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
    }),
    execute: async ({ dagName }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      const dag = readWorkingDag(target)
      return {
        ok: true,
        dagName: target.name,
        locked: target.locked,
        stats: getArgumentDagStats(dag),
        dag: {
          ...dag,
          article: dag.article
            ? `[已生成文章，共 ${dag.article.length} 字]`
            : '',
        },
      }
    },
  })

  tools.get_argument_article = tool({
    description:
      '读取论点树的「叙事顺序」详细清单（含节点标题、角色、叙事角色与过渡提示）以及完整的「成文」Markdown 正文，便于局部修改或校对。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
    }),
    execute: async ({ dagName }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      const dag = readWorkingDag(target)
      const nodeMap = new Map(dag.nodes.map((n) => [n.id, n]))
      const linkMap = new Map(dag.links.map((l) => [l.id, l]))
      const nodeIds = new Set(nodeMap.keys())
      const linkIds = new Set(linkMap.keys())
      const narrative = dag.narrativeOrder
        .map((rawRef, idx) => {
          const parsed = parseNarrativeRef(rawRef, nodeIds, linkIds)
          if (!parsed) return null
          if (parsed.type === 'blank') {
            return {
              index: idx,
              type: 'blank' as const,
              ref: rawRef,
              note: parsed.note ?? '',
            }
          }
          if (parsed.type === 'link') {
            const l = linkMap.get(parsed.id)
            if (!l) return null
            return {
              index: idx,
              type: 'link' as const,
              ref: rawRef,
              id: l.id,
              relation: l.relation,
              label: l.label?.trim() || ARGUMENT_RELATION_META[l.relation]?.label || l.relation,
              source: l.source,
              sourceTitle: nodeMap.get(l.source)?.title ?? l.source,
              target: l.target,
              targetTitle: nodeMap.get(l.target)?.title ?? l.target,
            }
          }
          const n = nodeMap.get(parsed.id)
          if (!n) return null
          return {
            index: idx,
            type: 'node' as const,
            ref: rawRef,
            id: n.id,
            title: n.title,
            role: n.role,
            kind: n.kind,
            narrativeRole: n.narrativeRole ?? '',
            transitionHint: n.transitionHint ?? '',
          }
        })
        .filter(Boolean)
      return {
        ok: true,
        dagName: target.name,
        locked: target.locked,
        topic: dag.topic,
        narrativeOrder: dag.narrativeOrder,
        narrative,
        article: dag.article,
        articleLength: dag.article.length,
      }
    },
  })

  // --- Git 版本只读查询工具（始终提供） ---
  const repoFallbackFor = (target: AgentToolHost['argumentDagTools'][number]) =>
    `argument-dag-${target.nodeId}`

  tools.git_log_argument_dag = tool({
    description: '查看论点树的 Git 版本提交历史（版本号、时间、提交说明）。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      limit: z.number().int().min(1).max(100).default(20).describe('最多返回条数'),
    }),
    execute: async ({ dagName, limit }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      try {
        const res = await gitLogRepo({
          fallbackName: repoFallbackFor(target),
          limit,
        })
        return { ok: true, dagName: target.name, ...res }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  })

  tools.git_diff_argument_dag = tool({
    description: '查看指定 Git 提交的改动详情（commitHash），不传则查看工作区差异。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      commitHash: z.string().optional().describe('可选：要查看的提交 hash'),
    }),
    execute: async ({ dagName, commitHash }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      try {
        const res = await gitDiffRepo({
          fallbackName: repoFallbackFor(target),
          commitHash,
        })
        return { ok: true, dagName: target.name, ...res }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  })

  // 默认只读：仅当至少连接了 1 个已开启编辑的论点树时，才注册写入与回滚工具
  if (!canWriteAny) return

  tools.upsert_argument_node = tool({
    description:
      '新增或更新一个原子节点（标题、类型、Markdown 论述、数据验实、叙事角色与过渡提示）。节点分为论点（claim/conclusion，无需数据）与事实（evidence，需数据验实）；已锁定节点不可修改；已设为叶点的节点不可再往下细分添加 parent 子节点。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      id: z.string().optional().describe('节点 ID；不传则新建原子节点'),
      kind: KIND_ENUM.optional().describe('argument=论点（无需数据支持），fact=事实（需要数据支持）。不传时 role=evidence 自动归为 fact'),
      title: z.string().describe('一句话核心主张或客观事实'),
      role: ROLE_ENUM.default('claim').describe('节点角色：root/claim/evidence/conclusion'),
      elaboration: z.string().default('').describe('论点阐述或事实说明（Markdown 格式）'),
      evidences: z
        .array(EVIDENCE_SCHEMA)
        .optional()
        .describe('仅 fact（事实）节点需要的数据/信源支撑列表；论点节点无需填写'),
      narrativeRole: z.string().optional().describe('叙事角色（如：开头钩子/冲突引入/数据实锤/收束升华）'),
      transitionHint: z.string().optional().describe('叙事层衔接上下文的过渡提示'),
      parentId: z.string().optional().describe('可选：父节点 ID，自动建立 parentId -> 本节点 的连线（叶点不可作为父节点）'),
      isLeaf: z.boolean().optional().describe('是否设为叶点（true 后不能再往下细分添加子节点）'),
      relation: RELATION_ENUM.optional().describe('与 parentId 的关系：父子拆解请用 parent（实线），其他跨分支语义关系用 support/causal/progressive/contrast/rebut（虚线），默认 parent'),
      linkLabel: z.string().optional().describe('可选：与 parentId 连线的自定义说明'),
    }),
    execute: async (args) => {
      const target = resolveDagTarget(args.dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」已锁定或设为只读，不可修改` }

      const workingDag = readWorkingDag(target)
      const existingIdx = args.id
        ? workingDag.nodes.findIndex((n) => n.id === args.id)
        : -1
      if (existingIdx !== -1 && workingDag.nodes[existingIdx].locked) {
        return {
          ok: false,
          error: `节点「${workingDag.nodes[existingIdx].title}」已锁定，不可修改`,
        }
      }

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
      }

      const nodeId =
        existingIdx !== -1 ? workingDag.nodes[existingIdx].id : args.id?.trim() || genArgumentId('arg')
      const prev = existingIdx !== -1 ? workingDag.nodes[existingIdx] : undefined
      const evidences: ArgumentEvidence[] = args.evidences
        ? args.evidences.map((e, idx) => ({
            id: e.id?.trim() || genArgumentId(`ev${idx}`),
            content: e.content.trim(),
            ...(e.source?.trim() ? { source: e.source.trim() } : {}),
            ...(e.url?.trim() ? { url: e.url.trim() } : {}),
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

      saveWorkingDag(target, workingDag)
      host.pushLog(`[论点树] ${existingIdx !== -1 ? '更新' : '新增'}节点「${nextNode.title}」`)
      return {
        ok: true,
        dagName: target.name,
        node: nextNode,
        ...(linkAdded ? { linkAdded } : {}),
        stats: getArgumentDagStats(workingDag),
      }
    },
  })

  tools.delete_argument_node = tool({
    description: '删除指定原子节点及其关联连线（已锁定节点不可删除）。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      nodeId: z.string().describe('要删除的原子节点 ID'),
    }),
    execute: async ({ dagName, nodeId }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」已锁定或设为只读，不可修改` }
      const workingDag = readWorkingDag(target)
      const node = workingDag.nodes.find((n) => n.id === nodeId)
      if (!node) return { ok: false, error: `未找到节点 ${nodeId}` }
      if (node.locked) return { ok: false, error: `节点「${node.title}」已锁定，不可删除` }
      workingDag.nodes = workingDag.nodes.filter((n) => n.id !== nodeId)
      const removedLinkRefs = new Set(
        workingDag.links
          .filter((l) => l.source === nodeId || l.target === nodeId)
          .map((l) => toNarrativeLinkRef(l.id)),
      )
      workingDag.links = workingDag.links.filter((l) => l.source !== nodeId && l.target !== nodeId)
      workingDag.narrativeOrder = workingDag.narrativeOrder.filter(
        (ref) => ref !== nodeId && !removedLinkRefs.has(ref),
      )
      saveWorkingDag(target, workingDag)
      host.pushLog(`[论点树] 删除节点「${node.title}」`)
      return { ok: true, deletedId: nodeId, stats: getArgumentDagStats(workingDag) }
    },
  })

  tools.upsert_argument_link = tool({
    description:
      '在两个原子节点之间新增或更新一条有向语义连线（parent/support/causal/progressive/contrast/rebut），自动检测环路并阻止在叶点下添加 parent 子节点。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      source: z.string().describe('起点原子节点 ID'),
      target: z.string().describe('终点原子节点 ID'),
      relation: RELATION_ENUM.describe('语义关系类型'),
      label: z.string().optional().describe('可选自定义关系说明'),
    }),
    execute: async ({ dagName, source, target: targetNodeId, relation, label }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」已锁定或设为只读，不可修改` }
      const workingDag = readWorkingDag(target)
      const sourceNode = workingDag.nodes.find((n) => n.id === source)
      if (!sourceNode) return { ok: false, error: `未找到起点节点 ${source}` }
      if (!workingDag.nodes.some((n) => n.id === targetNodeId)) {
        return { ok: false, error: `未找到终点节点 ${targetNodeId}` }
      }
      if (relation === 'parent' && sourceNode.isLeaf) {
        return {
          ok: false,
          error: `节点「${sourceNode.title}」已设为叶点，不能再往下细分添加子节点`,
        }
      }
      if (wouldCreateCycle(workingDag.links, source, targetNodeId)) {
        return { ok: false, error: '该连线会形成环路，DAG 不允许出现闭环' }
      }
      const existing = workingDag.links.find(
        (l) => l.source === source && l.target === targetNodeId && l.relation === relation,
      )
      if (existing) {
        if (label !== undefined) existing.label = label.trim() || undefined
        saveWorkingDag(target, workingDag)
        return { ok: true, link: existing, updated: true }
      }
      const link: ArgumentDagLink = {
        id: genArgumentId('lnk'),
        source,
        target: targetNodeId,
        relation: relation as ArgumentRelationType,
        ...(label?.trim() ? { label: label.trim() } : {}),
      }
      workingDag.links.push(link)
      saveWorkingDag(target, workingDag)
      host.pushLog(`[论点树] 新增连线 ${source} —(${label || relation})→ ${targetNodeId}`)
      return { ok: true, link }
    },
  })

  tools.delete_argument_link = tool({
    description: '删除指定 ID 的关系连线。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      linkId: z.string().describe('连线 ID'),
    }),
    execute: async ({ dagName, linkId }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」已锁定或设为只读，不可修改` }
      const workingDag = readWorkingDag(target)
      const before = workingDag.links.length
      workingDag.links = workingDag.links.filter((l) => l.id !== linkId)
      if (workingDag.links.length === before) {
        return { ok: false, error: `未找到连线 ${linkId}` }
      }
      const linkRef = toNarrativeLinkRef(linkId)
      workingDag.narrativeOrder = workingDag.narrativeOrder.filter(
        (ref) => ref !== linkRef && ref !== linkId,
      )
      saveWorkingDag(target, workingDag)
      return { ok: true, deletedId: linkId }
    },
  })

  tools.replace_argument_dag = tool({
    description:
      '一次性批量写入整棵论点 DAG 树。已锁定的现有节点会被自动保留，叶点下不会生成新的 parent 子节点。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      topic: z.string().optional().describe('文章主题或核心立场'),
      nodes: z
        .array(
          z.object({
            id: z.string().describe('节点唯一 ID，如 n1、n2'),
            kind: KIND_ENUM.optional().describe('argument=论点（无需数据支持），fact=事实（需要数据支持）'),
            title: z.string().describe('一句话原子论点或客观事实'),
            role: ROLE_ENUM.default('claim'),
            elaboration: z.string().default('').describe('Markdown 格式的论述'),
            evidences: z.array(EVIDENCE_SCHEMA).default([]),
            isLeaf: z.boolean().optional(),
            narrativeRole: z.string().optional(),
            transitionHint: z.string().optional(),
          }),
        )
        .describe('原子节点列表'),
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
      const target = resolveDagTarget(args.dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」已锁定或设为只读，不可修改` }
      const workingDag = readWorkingDag(target)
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
              ...(e.url?.trim() ? { url: e.url.trim() } : {}),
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
      const validLinkIds = new Set(cleanLinks.map((l) => l.id))
      nextDag.narrativeOrder =
        args.narrativeOrder && args.narrativeOrder.length > 0
          ? args.narrativeOrder
              .map((ref) => normalizeNarrativeRef(ref, validIds, validLinkIds))
              .filter((ref): ref is string => Boolean(ref))
          : topoSortArgumentDag(nextDag)
      saveWorkingDag(target, nextDag)
      const stats = getArgumentDagStats(nextDag)
      host.pushLog(`[论点树] 已写入完整图谱（${stats.nodeCount} 节点 / ${stats.linkCount} 连线）`)
      return { ok: true, stats }
    },
  })

  tools.set_narrative_order = tool({
    description:
      '编排「叙事层」线性阅读顺序：支持放入原子节点 ID 或关系连线 ID（link:<linkId> 或直接传 <linkId>），允许同一节点或关系重复出现，并可同时更新节点的叙事角色和过渡提示。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      order: z
        .array(z.string())
        .describe('按阅读先后排列的叙事项列表（节点 ID、关系 link:<linkId> 或空白 blank:<可选说明>，允许重复）'),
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
    execute: async ({ dagName, order, annotations }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」已锁定或设为只读，不可修改` }
      const workingDag = readWorkingDag(target)
      const validIds = new Set(workingDag.nodes.map((n) => n.id))
      const validLinkIds = new Set(workingDag.links.map((l) => l.id))
      const cleanOrder = order
        .map((ref) => normalizeNarrativeRef(ref, validIds, validLinkIds))
        .filter((ref): ref is string => Boolean(ref))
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
      saveWorkingDag(target, workingDag)
      host.pushLog(`[论点树] 已更新叙事顺序（共 ${cleanOrder.length} 节）`)
      return { ok: true, narrativeOrder: cleanOrder }
    },
  })

  tools.update_narrative_order = tool({
    description:
      '增量修改「叙事顺序」：节点和关系连线（link:<linkId> 或直接传 linkId）均可作为叙事项且允许重复添加。支持整表覆盖(set)、插入(insert)、移动(move)、移除(remove)或按拓扑重排(topo)。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      action: z
        .enum(['set', 'insert', 'move', 'remove', 'topo'])
        .describe('操作类型：set=全量设置，insert=插入节点或关系（可重复），move=移动项到指定索引，remove=移除指定索引或匹配项，topo=按 DAG 拓扑序重排'),
      order: z.array(z.string()).optional().describe('action=set 时的完整列表（节点 ID 或 link:<linkId>，允许重复）'),
      itemId: z.string().optional().describe('要操作的节点 ID、关系 ID（link:<linkId>）或空白（blank:<可选说明>）'),
      nodeId: z.string().optional().describe('兼容参数：要操作的节点 ID'),
      linkId: z.string().optional().describe('要操作的关系连线 ID'),
      blank: z.boolean().optional().describe('为 true 时插入空白叙事项'),
      note: z.string().optional().describe('blank=true 时的可选空白说明'),
      fromIndex: z.number().int().min(0).optional().describe('action=move 时要移动的源索引（0-based，重复项时优先使用）'),
      index: z.number().int().min(0).optional().describe('action=insert/move 时的目标位置，或 action=remove 时要移除的精确索引（0-based）'),
      annotations: z
        .array(
          z.object({
            nodeId: z.string(),
            narrativeRole: z.string().optional(),
            transitionHint: z.string().optional(),
          }),
        )
        .optional()
        .describe('可选：同步更新节点的叙事角色与过渡提示'),
    }),
    execute: async ({ dagName, action, order, itemId, nodeId, linkId, blank, note, fromIndex, index, annotations }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」已锁定或设为只读，不可修改` }
      const workingDag = readWorkingDag(target)
      const validIds = new Set(workingDag.nodes.map((n) => n.id))
      const validLinkIds = new Set(workingDag.links.map((l) => l.id))
      let nextOrder = workingDag.narrativeOrder
        .map((ref) => normalizeNarrativeRef(ref, validIds, validLinkIds))
        .filter((ref): ref is string => Boolean(ref))

      const resolveRef = (): string | null => {
        if (blank) {
          return toNarrativeBlankRef(note ?? '')
        }
        if (linkId?.trim()) {
          return normalizeNarrativeRef(toNarrativeLinkRef(linkId.trim()), validIds, validLinkIds)
        }
        const raw = (itemId ?? nodeId ?? '').trim()
        if (!raw) return null
        return normalizeNarrativeRef(raw, validIds, validLinkIds)
      }

      if (action === 'set') {
        if (!Array.isArray(order)) return { ok: false, error: 'action=set 时必须提供 order 列表' }
        nextOrder = order
          .map((ref) => normalizeNarrativeRef(ref, validIds, validLinkIds))
          .filter((ref): ref is string => Boolean(ref))
      } else if (action === 'topo') {
        nextOrder = topoSortArgumentDag(workingDag)
      } else if (action === 'insert') {
        const ref = resolveRef()
        if (!ref) return { ok: false, error: '未找到对应的节点或关系连线' }
        const targetIdx = index === undefined ? nextOrder.length : Math.max(0, Math.min(index, nextOrder.length))
        nextOrder.splice(targetIdx, 0, ref)
      } else if (action === 'move') {
        let srcIdx = fromIndex
        if (srcIdx === undefined) {
          const ref = resolveRef()
          if (!ref) return { ok: false, error: 'action=move 时请提供 fromIndex 或 itemId/nodeId/linkId' }
          srcIdx = nextOrder.indexOf(ref)
        }
        if (srcIdx < 0 || srcIdx >= nextOrder.length) {
          return { ok: false, error: '叙事顺序中未找到要移动的项' }
        }
        const [moved] = nextOrder.splice(srcIdx, 1)
        const targetIdx = index === undefined ? nextOrder.length : Math.max(0, Math.min(index, nextOrder.length))
        nextOrder.splice(targetIdx, 0, moved)
      } else if (action === 'remove') {
        if (index !== undefined) {
          if (index < 0 || index >= nextOrder.length) {
            return { ok: false, error: `索引 ${index} 超出叙事顺序范围` }
          }
          nextOrder.splice(index, 1)
        } else {
          const ref = resolveRef()
          if (!ref) return { ok: false, error: 'action=remove 时请提供 index 或 itemId/nodeId/linkId' }
          nextOrder = nextOrder.filter((x) => x !== ref)
        }
      }

      workingDag.narrativeOrder = nextOrder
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
      saveWorkingDag(target, workingDag)
      host.pushLog(`[论点树] 已修改叙事顺序（${action}，共 ${nextOrder.length} 节）`)
      return { ok: true, action, narrativeOrder: nextOrder }
    },
  })

  tools.set_argument_article = tool({
    description:
      '将「表达层」最终生成的 Markdown 文章全量写入论点树节点。严格遵循信源隔离原则：只使用事实节点已核实的数据，缺数据的位置保留 [待补充数据] 占位。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      article: z.string().describe('完整的 Markdown 文章正文'),
    }),
    execute: async ({ dagName, article }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」已锁定或设为只读，不可修改` }
      const workingDag = readWorkingDag(target)
      workingDag.article = article.trim()
      saveWorkingDag(target, workingDag)
      host.pushLog(`[论点树] 已写入成文（${workingDag.article.length} 字）`)
      return { ok: true, length: workingDag.article.length }
    },
  })

  tools.edit_argument_article = tool({
    description:
      '对论点树的「成文」Markdown 正文进行局部修改或清空：支持精确片段替换(replace)、末尾追加(append)、开头插入(prepend)、全量覆盖(overwrite)或清空(clear)，适合分段润色与校对。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      mode: z
        .enum(['replace', 'append', 'prepend', 'overwrite', 'clear'])
        .describe('修改模式：replace=替换指定片段，append=末尾追加，prepend=开头插入，overwrite=全量覆盖，clear=清空成文'),
      oldText: z.string().optional().describe('mode=replace 时必填：要被替换的原文本片段（需精确匹配）'),
      content: z.string().optional().describe('替换后的新文本、要追加/插入的内容或全量正文（mode=clear 时可省略）'),
      replaceAll: z.boolean().default(false).describe('mode=replace 时是否替换全部匹配项，默认仅替换首处'),
    }),
    execute: async ({ dagName, mode, oldText, content, replaceAll }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」已锁定或设为只读，不可修改` }
      const workingDag = readWorkingDag(target)
      const current = workingDag.article ?? ''
      let nextArticle = current
      let replacedCount = 0

      if (mode === 'clear') {
        nextArticle = ''
      } else if (mode === 'replace') {
        const replacement = content ?? ''
        if (!oldText) return { ok: false, error: 'mode=replace 时必须提供 oldText' }
        if (!current.includes(oldText)) {
          return { ok: false, error: '未在当前成文中找到要替换的 oldText 片段，请先调用 get_argument_article 确认原文' }
        }
        if (replaceAll) {
          const parts = current.split(oldText)
          replacedCount = parts.length - 1
          nextArticle = parts.join(replacement)
        } else {
          replacedCount = 1
          nextArticle = current.replace(oldText, replacement)
        }
      } else if (mode === 'append') {
        const text = content ?? ''
        nextArticle = current ? `${current.trimEnd()}\n\n${text.trimStart()}` : text.trim()
      } else if (mode === 'prepend') {
        const text = content ?? ''
        nextArticle = current ? `${text.trimEnd()}\n\n${current.trimStart()}` : text.trim()
      } else {
        nextArticle = (content ?? '').trim()
      }

      workingDag.article = nextArticle
      saveWorkingDag(target, workingDag)
      host.pushLog(
        mode === 'clear'
          ? '[论点树] 已清空成文'
          : `[论点树] 已修改成文（${mode}，当前 ${workingDag.article.length} 字）`,
      )
      return {
        ok: true,
        mode,
        ...(mode === 'replace' ? { replacedCount } : {}),
        length: workingDag.article.length,
      }
    },
  })

  // --- Git 版本写入工具（仅可编辑时注册） ---
  tools.git_commit_argument_dag = tool({
    description:
      '将当前论点树快照（含 dag.json、每个节点的 Markdown 文件、叙事顺序 narrative.md 与成文 article.md）提交为一个 Git 版本。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      message: z.string().describe('本次提交的版本说明（简洁中文，概括改动内容）'),
    }),
    execute: async ({ dagName, message }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」为只读状态，不可提交` }
      const workingDag = readWorkingDag(target)
      try {
        const res = await gitCommitArgumentDag({
          fallbackName: repoFallbackFor(target),
          message,
          payload: workingDag as unknown as {
            topic?: string
            nodes: Array<Record<string, unknown>>
            links: Array<Record<string, unknown>>
            narrativeOrder?: string[]
            article?: string
          },
        })
        if (res.committed) {
          host.pushLog(`[论点树 Git] 已提交 ${res.shortHash}：${res.message}`)
        }
        return { ok: true, ...res }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  })

  tools.git_restore_argument_dag = tool({
    description: '将论点树回滚恢复到指定的 Git 提交版本，并实时同步回画布。',
    inputSchema: z.object({
      dagName: z.string().optional().describe('论点树节点名称；仅连接 1 个时可省略'),
      commitHash: z.string().describe('要回滚到的 Git 提交 hash（可先用 git_log_argument_dag 查询）'),
    }),
    execute: async ({ dagName, commitHash }) => {
      const target = resolveDagTarget(dagName)
      if (!target) return { ok: false, error: '未找到已连入的论点树节点' }
      if (target.locked) return { ok: false, error: `论点树「${target.name}」已锁定或设为只读，不可回滚` }
      try {
        const res = await gitRestoreArgumentDag({
          fallbackName: repoFallbackFor(target),
          commitHash,
        })
        const restored = parseArgumentDag(res.payload)
        saveWorkingDag(target, restored)
        const stats = getArgumentDagStats(restored)
        host.pushLog(`[论点树 Git] 已回滚至 ${commitHash.slice(0, 7)}（${stats.nodeCount} 节点）`)
        return { ok: true, commitHash: res.commitHash, stats }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  })
}
