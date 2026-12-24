import { randomUUID } from 'node:crypto'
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

export function registerJudgeTools(host: AgentToolHost, tools: Record<string, Tool>) {
  if (host.judgeTools.length === 0) return

  const resolveJudgeTool = (toolName?: string) =>
    (toolName ? host.judgeTools.find((t) => t.name === toolName) : undefined) ??
    host.judgeTools[0]

  // 按节点 ID 维护工作副本，确保同一轮内自动生成的脚本可复用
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
    }
    stateMap.set(target.nodeId, st)
    return st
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
            emitId: randomUUID(),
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
}
