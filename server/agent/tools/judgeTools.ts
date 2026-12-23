import { z } from 'zod'
import { piTool as tool, type PiToolDef as Tool } from '../piRuntime'
import type { AgentToolHost } from '../types'

interface JudgeOptionItem {
  key: string
  description?: string
}

interface JudgeChildCriterion {
  id: string
  label: string
  judgeType: 'score' | 'choice'
  instructions?: string
  maxScore?: number
  minScore?: number
  levels?: string[]
  options?: JudgeOptionItem[]
  passOptions?: string[]
  weight?: number
  required?: boolean
}

interface JudgeCriterion extends JudgeChildCriterion {
  evaluator: 'agent' | 'jev' | 'python' | 'human'
  pythonCode?: string
  jevModel?: string
  aiPreReview?: boolean
  children?: JudgeChildCriterion[]
}

interface JudgeWorkingState {
  criteria: JudgeCriterion[]
  passThreshold: number
  enableScoreThreshold: boolean
  locked: boolean
}

function parseJudgeCriteria(raw: unknown): JudgeCriterion[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]')) as unknown
    if (Array.isArray(parsed)) return parsed as JudgeCriterion[]
  } catch {
    /* ignore */
  }
  return []
}

function parseLocked(raw: unknown): boolean {
  return raw === true || raw === 'true'
}

export function registerJudgeTools(host: AgentToolHost, tools: Record<string, Tool>) {
  if (host.judgeTools.length === 0) return

  const resolveJudgeTool = (toolName?: string) =>
    (toolName ? host.judgeTools.find((t) => t.name === toolName) : undefined) ??
    host.judgeTools[0]

  // 按节点 ID 维护本次调用周期内的工作副本，保证同一轮内先改评分项再运行评判能立即生效
  const stateMap = new Map<string, JudgeWorkingState>()
  const getState = (target: AgentToolHost['judgeTools'][number]): JudgeWorkingState => {
    const existing = stateMap.get(target.nodeId)
    if (existing) return existing
    const st: JudgeWorkingState = {
      criteria: parseJudgeCriteria(target.step.params?.criteriaItemsJson),
      passThreshold: Number(target.step.params?.passThreshold ?? 70) || 70,
      enableScoreThreshold:
        target.step.params?.enableScoreThreshold === true ||
        target.step.params?.enableScoreThreshold === 'true',
      locked: parseLocked(target.step.params?.criteriaLocked),
    }
    stateMap.set(target.nodeId, st)
    return st
  }

  const syncCriteria = (target: AgentToolHost['judgeTools'][number], st: JudgeWorkingState) => {
    host.emitWidgetSync(target.nodeId, 'criteriaItemsJson', JSON.stringify(st.criteria))
  }

  // 1) 执行评判（始终可用，支持 AI / Jev / Python）
  tools.run_judge = tool({
    description:
      '按已连入的「判断器」节点当前配置的评分项（支持 Jev 多维/视觉评分、Python 脚本质检、AI 评分）对输入内容或批量素材执行评判，返回逐条逐项得分与通过结果，并同步更新节点结果。',
    inputSchema: z.object({
      toolName: z.string().optional().describe('判断器节点名称；仅连接 1 个时可省略'),
      content: z
        .string()
        .optional()
        .describe('单条待判内容（文本、图片/视频 URL 或本地路径，或 JSON 字符串/数组）'),
      items: z
        .array(z.union([z.string(), z.record(z.string(), z.unknown())]))
        .optional()
        .describe('批量待判条目列表（每项可为字符串或包含 title/mediaUrl/imageUrl/videoUrl/path 等字段的对象）'),
      mediaField: z
        .string()
        .optional()
        .describe('可选：指定每条对象里存放图片/视频 URL 或路径的字段名（默认自动识别常见媒体字段）'),
      skipHuman: z
        .boolean()
        .optional()
        .default(true)
        .describe('工具调用时是否跳过人工判断项（默认 true，避免卡住等待人工审核）'),
    }),
    execute: async ({ toolName, content, items, mediaField, skipHuman }) => {
      const target = resolveJudgeTool(toolName)
      if (!target) return { ok: false, error: '未找到已连入的「判断器」节点' }

      const st = getState(target)
      if (st.criteria.length === 0) {
        return { ok: false, error: `判断器「${target.name}」没有配置任何评分项，无法执行评判` }
      }

      const skippedHumanLabels: string[] = []
      const effectiveCriteria =
        skipHuman !== false
          ? st.criteria.filter((c) => {
              if (c.evaluator === 'human') {
                skippedHumanLabels.push(c.label)
                return false
              }
              return true
            })
          : st.criteria

      if (effectiveCriteria.length === 0) {
        return {
          ok: false,
          error: `判断器「${target.name}」的全部评分项均为「人工判断」（${skippedHumanLabels.join('、')}），无自动评分项可执行`,
        }
      }

      let inputPayload = ''
      if (Array.isArray(items) && items.length > 0) {
        inputPayload = JSON.stringify(items)
      } else if (typeof content === 'string' && content.trim()) {
        inputPayload = content.trim()
      } else {
        return { ok: false, error: '请提供要评判的 content 或 items 数据' }
      }

      const judgeStep = {
        ...target.step,
        type: 'judge' as const,
        executor: 'auto' as const,
        params: {
          ...target.step.params,
          // 若判断器节点自身未指定 AI 模型，则沿用当前调用智能体的模型配置
          ...(target.step.params?.model
            ? {}
            : {
                model: host.ctx.step.params?.model,
                modelProvider: host.ctx.step.params?.modelProvider,
                modelProtocol: host.ctx.step.params?.modelProtocol,
                apiBaseUrl: host.ctx.step.params?.apiBaseUrl,
                apiKeyEnv: host.ctx.step.params?.apiKeyEnv,
                cliConfig: host.ctx.step.params?.cliConfig,
                acpConfig: host.ctx.step.params?.acpConfig,
              }),
          criteriaItemsJson: JSON.stringify(effectiveCriteria),
          enableScoreThreshold: st.enableScoreThreshold,
          passThreshold: st.passThreshold,
          ...(mediaField?.trim() ? { mediaField: mediaField.trim() } : {}),
        },
      }

      host.pushLog(`[判断器 · ${target.name}] 开始执行评判（${effectiveCriteria.length} 组标准）…`)
      const res = await host.ctx.runSubStep(
        judgeStep,
        { in: inputPayload },
        `${host.ctx.runId}-judge-${Date.now().toString(36)}`,
        (txt) => host.pushLog(`[判断器 · ${target.name}] ${txt}`),
      )

      const outputs = res.outputs ?? {}
      if (outputs.__SYNC_WIDGETS__) {
        try {
          const patches = JSON.parse(outputs.__SYNC_WIDGETS__) as Array<{
            nodeId: string
            key: string
            value: string
          }>
          for (const p of patches) {
            if (p.key === 'criteriaItemsJson') {
              try {
                st.criteria = JSON.parse(p.value) as JudgeCriterion[]
              } catch {
                /* ignore */
              }
            }
            host.emitWidgetSync(target.nodeId, p.key, p.value)
          }
        } catch {
          /* ignore */
        }
      }

      const resultRaw = outputs.RESULT ?? outputs.TEXT ?? outputs.PASSED ?? outputs.FAILED ?? ''
      if (outputs.RESULT) {
        host.emitWidgetSync(target.nodeId, 'lastResultJson', outputs.RESULT)
      }

      const cleanOutputs: Record<string, string> = {}
      for (const [k, v] of Object.entries(outputs)) {
        if (k.startsWith('__')) continue
        if (typeof v === 'string') cleanOutputs[k] = v
      }
      if (Object.keys(cleanOutputs).length > 0 || (res.inactivePorts && res.inactivePorts.length > 0)) {
        host.emitWidgetSync(
          target.nodeId,
          '__NODE_OUTPUTS__',
          JSON.stringify({
            outputs: cleanOutputs,
            inactivePorts: res.inactivePorts ?? [],
          }),
        )
      }

      let parsedResult: unknown = resultRaw
      if (resultRaw) {
        try {
          parsedResult = JSON.parse(resultRaw)
        } catch {
          /* keep raw */
        }
      }

      return {
        ok: true,
        toolName: target.name,
        previewText: res.previewText || res.logMessage || '',
        ...(skippedHumanLabels.length > 0 ? { skippedHumanCriteria: skippedHumanLabels } : {}),
        result: parsedResult,
      }
    },
  })

  // 仅当存在至少一个未锁定的「判断器」节点时，注册编辑评分项与及格线的工具
  const hasUnlocked = host.judgeTools.some((t) => !parseLocked(t.step.params?.criteriaLocked))
  if (!hasUnlocked) return

  const optionItemSchema = z.object({
    key: z.string().describe('选项名称'),
    description: z.string().optional().default('').describe('选项说明'),
  })

  // 2) 新增或修改评分项/分组
  tools.upsert_judge_criterion = tool({
    description:
      '新增或修改「判断器」节点的评分项/分组（两层结构：第一层决定判断方式 evaluator，第二层通过 parentId 挂在某第一层分组下，继承其判断方式）。传已有 id 则局部更新，不传 id 或 id 不存在则新增。',
    inputSchema: z.object({
      toolName: z.string().optional().describe('判断器节点名称；仅连接 1 个时可省略'),
      id: z.string().optional().describe('要修改的评分项/分组 ID；新增时可省略自动生成'),
      parentId: z
        .string()
        .optional()
        .describe('可选：若要新增/修改某第一层分组下的二级子项，传该第一层分组的 ID'),
      label: z.string().optional().describe('评分项或分组名称（新增时必填）'),
      evaluator: z
        .enum(['agent', 'jev', 'python', 'human'])
        .optional()
        .describe('仅第一层有效：判断方式（agent=AI智能体 / jev=Jev模型 / python=Python脚本 / human=人工）'),
      judgeType: z.enum(['score', 'choice']).optional().describe('评判形式：score=打分 / choice=选项'),
      instructions: z.string().optional().describe('评分标准或分组说明'),
      maxScore: z.number().optional().describe('满分（默认 5）'),
      minScore: z.number().optional().describe('及格分（默认 3.5）'),
      levels: z.array(z.string()).optional().describe('分档说明列表，如 ["1分：...", "5分：..."]'),
      options: z.array(optionItemSchema).optional().describe('选项型（choice）的可选列表'),
      passOptions: z.array(z.string()).optional().describe('选项型（choice）中视为通过的选项 key 列表'),
      pythonCode: z.string().optional().describe('仅第一层 evaluator=python 时有效：Python 判断脚本代码'),
      jevModel: z.string().optional().describe('仅第一层 evaluator=jev 时有效：Jev 模型 ID'),
      aiPreReview: z.boolean().optional().describe('仅第一层 evaluator=human 时有效：是否启用 AI 预审'),
      weight: z.number().optional().describe('权重（默认 1）'),
      required: z.boolean().optional().describe('是否必过项（默认 true）'),
    }),
    execute: async (input) => {
      const target = resolveJudgeTool(input.toolName)
      if (!target) return { ok: false, error: '未找到已连入的「判断器」节点' }
      const st = getState(target)
      if (st.locked) return { ok: false, error: `判断器「${target.name}」的评分项已锁定，不可修改` }

      const targetId = input.id?.trim() || ''
      const parentId = input.parentId?.trim() || ''

      const buildPatch = (prev?: Partial<JudgeCriterion | JudgeChildCriterion>) => ({
        ...(input.label !== undefined ? { label: input.label.trim() || prev?.label || '未命名评分项' } : {}),
        ...(input.judgeType !== undefined ? { judgeType: input.judgeType } : {}),
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        ...(input.maxScore !== undefined ? { maxScore: input.maxScore } : {}),
        ...(input.minScore !== undefined ? { minScore: input.minScore } : {}),
        ...(input.levels !== undefined ? { levels: input.levels } : {}),
        ...(input.options !== undefined
          ? { options: input.options.map((o) => ({ key: o.key, description: o.description ?? '' })) }
          : {}),
        ...(input.passOptions !== undefined ? { passOptions: input.passOptions } : {}),
        ...(input.weight !== undefined ? { weight: Math.max(0.1, input.weight) } : {}),
        ...(input.required !== undefined ? { required: input.required } : {}),
      })

      if (parentId) {
        const group = st.criteria.find((g) => g.id === parentId)
        if (!group) {
          return { ok: false, error: `未找到第一层分组「${parentId}」` }
        }
        if (!Array.isArray(group.children)) group.children = []
        const existIdx = targetId ? group.children.findIndex((c) => c.id === targetId) : -1
        if (existIdx >= 0) {
          group.children[existIdx] = {
            ...group.children[existIdx],
            ...buildPatch(group.children[existIdx]),
          }
          syncCriteria(target, st)
          host.pushLog(`[判断器 · ${target.name}] 更新子项「${group.children[existIdx].label}」`)
          return { ok: true, action: 'updated_child', parentId, item: group.children[existIdx] }
        }
        const newId = targetId || `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
        const created: JudgeChildCriterion = {
          id: newId,
          label: input.label?.trim() || `子项 ${group.children.length + 1}`,
          judgeType: input.judgeType ?? 'score',
          instructions: input.instructions ?? '',
          maxScore: input.maxScore ?? 5,
          minScore: input.minScore ?? 3.5,
          levels: input.levels ?? [],
          options: (input.options ?? []).map((o) => ({ key: o.key, description: o.description ?? '' })),
          passOptions: input.passOptions ?? [],
          weight: Math.max(0.1, input.weight ?? 1),
          required: input.required ?? true,
        }
        group.children.push(created)
        syncCriteria(target, st)
        host.pushLog(`[判断器 · ${target.name}] 新增子项「${created.label}」（所属分组：${group.label}）`)
        return { ok: true, action: 'created_child', parentId, item: created }
      }

      if (targetId) {
        const topIdx = st.criteria.findIndex((g) => g.id === targetId)
        if (topIdx >= 0) {
          const prev = st.criteria[topIdx]
          st.criteria[topIdx] = {
            ...prev,
            ...buildPatch(prev),
            ...(input.evaluator !== undefined ? { evaluator: input.evaluator } : {}),
            ...(input.pythonCode !== undefined ? { pythonCode: input.pythonCode } : {}),
            ...(input.jevModel !== undefined ? { jevModel: input.jevModel } : {}),
            ...(input.aiPreReview !== undefined ? { aiPreReview: input.aiPreReview } : {}),
          }
          syncCriteria(target, st)
          host.pushLog(`[判断器 · ${target.name}] 更新「${st.criteria[topIdx].label}」`)
          return { ok: true, action: 'updated', item: st.criteria[topIdx] }
        }
        for (const g of st.criteria) {
          if (!Array.isArray(g.children)) continue
          const cIdx = g.children.findIndex((c) => c.id === targetId)
          if (cIdx >= 0) {
            g.children[cIdx] = {
              ...g.children[cIdx],
              ...buildPatch(g.children[cIdx]),
            }
            syncCriteria(target, st)
            host.pushLog(`[判断器 · ${target.name}] 更新子项「${g.children[cIdx].label}」`)
            return { ok: true, action: 'updated_child', parentId: g.id, item: g.children[cIdx] }
          }
        }
      }

      const newId = targetId || `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
      const created: JudgeCriterion = {
        id: newId,
        label: input.label?.trim() || `评分项 ${st.criteria.length + 1}`,
        evaluator: input.evaluator ?? 'agent',
        judgeType: input.judgeType ?? 'score',
        instructions: input.instructions ?? '',
        maxScore: input.maxScore ?? 5,
        minScore: input.minScore ?? 3.5,
        levels: input.levels ?? [],
        options: (input.options ?? []).map((o) => ({ key: o.key, description: o.description ?? '' })),
        passOptions: input.passOptions ?? [],
        ...(input.pythonCode !== undefined ? { pythonCode: input.pythonCode } : {}),
        ...(input.jevModel !== undefined ? { jevModel: input.jevModel } : {}),
        ...(input.aiPreReview !== undefined ? { aiPreReview: input.aiPreReview } : {}),
        weight: Math.max(0.1, input.weight ?? 1),
        required: input.required ?? true,
      }
      st.criteria.push(created)
      syncCriteria(target, st)
      host.pushLog(`[判断器 · ${target.name}] 新增「${created.label}」`)
      return { ok: true, action: 'created', item: created }
    },
  })

  // 3) 删除评分项或分组
  tools.delete_judge_criterion = tool({
    description: '按 ID 删除「判断器」节点中的一个评分项或分组（若删除第一层分组，其下子项会一并删除）。',
    inputSchema: z.object({
      toolName: z.string().optional().describe('判断器节点名称；仅连接 1 个时可省略'),
      id: z.string().describe('要删除的评分项或分组 ID'),
    }),
    execute: async ({ toolName, id }) => {
      const target = resolveJudgeTool(toolName)
      if (!target) return { ok: false, error: '未找到已连入的「判断器」节点' }
      const st = getState(target)
      if (st.locked) return { ok: false, error: `判断器「${target.name}」的评分项已锁定，不可删除` }

      const targetId = id.trim()
      const topIdx = st.criteria.findIndex((g) => g.id === targetId)
      if (topIdx >= 0) {
        const [removed] = st.criteria.splice(topIdx, 1)
        syncCriteria(target, st)
        host.pushLog(`[判断器 · ${target.name}] 删除「${removed.label}」`)
        return { ok: true, deletedId: targetId, label: removed.label }
      }
      for (const g of st.criteria) {
        if (!Array.isArray(g.children)) continue
        const cIdx = g.children.findIndex((c) => c.id === targetId)
        if (cIdx >= 0) {
          const [removed] = g.children.splice(cIdx, 1)
          syncCriteria(target, st)
          host.pushLog(`[判断器 · ${target.name}] 删除子项「${removed.label}」`)
          return { ok: true, deletedId: targetId, parentId: g.id, label: removed.label }
        }
      }
      return { ok: false, error: `未找到 ID 为「${targetId}」的评分项` }
    },
  })

  // 4) 修改综合加权及格线
  tools.set_judge_pass_threshold = tool({
    description: '修改「判断器」节点的综合加权及格线百分比（0~100）。',
    inputSchema: z.object({
      toolName: z.string().optional().describe('判断器节点名称；仅连接 1 个时可省略'),
      passThreshold: z.number().min(0).max(100).describe('综合及格线百分比（0~100）'),
    }),
    execute: async ({ toolName, passThreshold }) => {
      const target = resolveJudgeTool(toolName)
      if (!target) return { ok: false, error: '未找到已连入的「判断器」节点' }
      const st = getState(target)
      if (st.locked) return { ok: false, error: `判断器「${target.name}」的评分项已锁定，不可修改及格线` }

      const clamped = Math.max(0, Math.min(100, Math.round(passThreshold)))
      st.passThreshold = clamped
      host.emitWidgetSync(target.nodeId, 'passThreshold', String(clamped))
      host.pushLog(`[判断器 · ${target.name}] 综合及格线更新为 ${clamped}%`)
      return { ok: true, passThreshold: clamped }
    },
  })
}
