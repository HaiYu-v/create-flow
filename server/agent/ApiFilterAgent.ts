import { z } from 'zod'
import { piTool as tool, type PiToolDef as Tool } from './piRuntime'
import { ReactAgentRunner } from './ReactAgentRunner'
import {
  extractStrictJson,
  type ReactAgentContext,
  type ReactSubStepResult,
} from './types'

export interface ApiFilterReactOptions {
  apiDoc: string
  criteria: string
  maxKeep: number
  visualConfigOut: string
}

interface ApiCallBatch {
  callId: number
  toolName: string
  rawRoot: unknown
  arrayPath: string[]
  items: unknown[]
}

export function locatePrimaryArray(
  root: unknown,
): { path: string[]; items: unknown[]; meta: Record<string, unknown> } | null {
  const extractScalarMeta = (obj: unknown, prefix = '', depth = 0): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || depth > 2) return out
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const p = prefix ? `${prefix}.${k}` : k
      if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        out[p] = typeof v === 'string' && v.length > 160 ? `${v.slice(0, 160)}…` : v
      } else if (typeof v === 'object' && !Array.isArray(v) && depth < 2) {
        Object.assign(out, extractScalarMeta(v, p, depth + 1))
      }
    }
    return out
  }

  if (Array.isArray(root)) {
    return { path: [], items: root, meta: {} }
  }
  if (root && typeof root === 'object') {
    const queue: Array<{ path: string[]; val: unknown; depth: number }> = [
      { path: [], val: root, depth: 0 },
    ]
    while (queue.length > 0) {
      const cur = queue.shift()!
      if (Array.isArray(cur.val)) {
        return { path: cur.path, items: cur.val, meta: extractScalarMeta(root) }
      }
      if (cur.val && typeof cur.val === 'object' && cur.depth < 4) {
        for (const [k, v] of Object.entries(cur.val as Record<string, unknown>)) {
          if (v && typeof v === 'object') {
            queue.push({ path: [...cur.path, k], val: v, depth: cur.depth + 1 })
          }
        }
      }
    }
  }
  return null
}

export function compactForPrompt(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return val
  if (typeof val === 'string') {
    if (val.startsWith('data:image/')) return '[base64_image]'
    return val.length > 240 ? `${val.slice(0, 240)}…` : val
  }
  if (typeof val === 'number' || typeof val === 'boolean') return val
  if (Array.isArray(val)) {
    if (depth >= 2) return `[Array(${val.length})]`
    return val.slice(0, 5).map((x) => compactForPrompt(x, depth + 1))
  }
  if (typeof val === 'object') {
    if (depth >= 3) return '[Object]'
    const out: Record<string, unknown> = {}
    const entries = Object.entries(val as Record<string, unknown>).slice(0, 18)
    for (const [k, v] of entries) {
      out[k] = compactForPrompt(v, depth + 1)
    }
    return out
  }
  return String(val)
}

/**
 * `筛选 API 数据` (`api-filter`) ReAct agent, inheriting directly from `ReactAgentRunner`.
 * Automatically inherits all base ReAct capabilities (Memory, Python Scripts, Ego Skill,
 * generic node tools, live widget sync, and the ReAct loop) while specializing `call_api`,
 * `keep_items`, `get_progress`, and `finish_filter` for paginated API data filtering.
 */
export class ApiFilterReactAgent extends ReactAgentRunner {
  private readonly filterOpts: ApiFilterReactOptions
  private readonly batches: ApiCallBatch[] = []
  private readonly keptItems: unknown[] = []
  private readonly keptFingerprints = new Set<string>()
  private finishSummary = ''

  constructor(ctx: ReactAgentContext, filterOpts: ApiFilterReactOptions) {
    super(ctx)
    this.filterOpts = filterOpts
  }

  protected override get temperature(): number {
    return 0.1
  }

  protected override get finishToolName(): string {
    return 'finish_filter'
  }

  protected override get startStatusText(): string {
    return 'ReAct 筛选 Agent 启动中…'
  }

  protected override async buildTools(): Promise<Record<string, Tool>> {
    // Inherit Memory, Python Scripts, Ego Skill, and generic node tools from ReactAgentRunner
    const tools = await super.buildTools()
    delete tools.finish

    const maxKeep = this.filterOpts.maxKeep

    // Specialize `call_api` with batch indexing + paginationMeta + compact item previews
    tools.call_api = tool({
      description:
        '调用已连入的 API 请求组件获取一页数据。可通过 vars 注入/覆盖 {{变量名}}，通过 queryOverrides 设置/覆盖 URL Query 参数（如分页 page、cursor），通过 bodyPatch 合并修改 JSON 请求体字段。返回 callId、分页元信息 paginationMeta 以及带 _idx 编号的本页数据摘要。',
      inputSchema: z.object({
        toolName: z
          .string()
          .optional()
          .describe('要调用的 API 组件名称；仅接入 1 个 API 组件时可省略'),
        vars: z
          .record(z.string(), z.string())
          .optional()
          .describe('注入或覆盖 {{变量名}} 的键值对，如 { "page": "2", "cursor": "xxx" }'),
        queryOverrides: z
          .record(z.string(), z.string())
          .optional()
          .describe('直接新增或覆盖 URL Query 参数，如 { "page": "2", "page_size": "20" }'),
        bodyPatch: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('浅合并到 JSON 请求体中的字段，如 { "page": 2, "cursor": "xxx" }'),
      }),
      execute: async ({ toolName, vars, queryOverrides, bodyPatch }) => {
        const target =
          (toolName ? this.apiTools.find((t) => t.name === toolName) : undefined) ??
          this.apiTools[0]
        if (!target) {
          return { ok: false, error: '未找到可调用的 API 组件' }
        }

        const callStep = this.buildApiCallStep(target.step, queryOverrides, bodyPatch)
        const callInputs: Record<string, string> = {
          ...this.getForwardedInputs(target.nodeId),
          ...(vars ?? {}),
        }

        const callId = this.batches.length + 1
        this.pushLog(
          `[API] 第 ${callId} 次调用「${target.name}」获取数据中…（当前已保留 ${this.keptItems.length} 条）`,
        )

        try {
          const execRes = await this.ctx.runSubStep(callStep, callInputs, `${this.ctx.runId}-c${callId}`)
          const txt = (execRes.previewText ?? execRes.outputs?.JSON ?? execRes.outputs?.TEXT ?? '').trim()
          if (!txt) {
            this.updateLastLog(`[API] 第 ${callId} 次调用「${target.name}」返回空内容`)
            return { ok: true, callId, toolName: target.name, itemCount: 0, items: [], rawSnippet: '' }
          }
          let parsed: unknown
          try {
            parsed = JSON.parse(txt) as unknown
          } catch {
            this.updateLastLog(`[API] 第 ${callId} 次调用「${target.name}」返回非 JSON 文本`)
            return {
              ok: true,
              callId,
              toolName: target.name,
              isJson: false,
              rawSnippet: txt.slice(0, 1200),
            }
          }

          const located = locatePrimaryArray(parsed)
          const items = located?.items ?? []
          const arrayPath = located?.path ?? []
          this.batches.push({
            callId,
            toolName: target.name,
            rawRoot: parsed,
            arrayPath,
            items,
          })

          this.updateLastLog(
            `[API] 第 ${callId} 次调用「${target.name}」返回 ${items.length} 条（已保留 ${this.keptItems.length} 条）`,
          )

          return {
            ok: true,
            callId,
            toolName: target.name,
            paginationMeta: located?.meta ?? {},
            itemCount: items.length,
            items: items.slice(0, 50).map((it, idx) => ({
              _idx: idx,
              data: compactForPrompt(it),
            })),
          }
        } catch (err) {
          return {
            ok: false,
            callId,
            toolName: target.name,
            error: err instanceof Error ? err.message : String(err),
          }
        }
      },
    })

    tools.keep_items = tool({
      description:
        '从某次 call_api 返回的批次中，按 _idx 编号保留符合用户筛选要求的原始数据条目（自动去重）。',
      inputSchema: z.object({
        callId: z.number().int().min(1).describe('call_api 返回的 callId'),
        indices: z.array(z.number().int().min(0)).describe('符合筛选要求的数据 _idx 编号列表'),
      }),
      execute: async ({ callId, indices }) => {
        const batch = this.batches.find((b) => b.callId === callId)
        if (!batch) {
          return { ok: false, error: `未找到 callId=${callId} 对应的数据批次` }
        }
        let newlyAdded = 0
        for (const idx of indices) {
          if (maxKeep > 0 && this.keptItems.length >= maxKeep) break
          if (idx < 0 || idx >= batch.items.length) continue
          const item = batch.items[idx]
          const fp = JSON.stringify(item)
          if (this.keptFingerprints.has(fp)) continue
          this.keptFingerprints.add(fp)
          this.keptItems.push(item)
          newlyAdded++
        }
        this.pushLog(
          `[筛选] 批次 #${callId} 新增保留 ${newlyAdded} 条，累计 ${this.keptItems.length}${maxKeep > 0 ? `/${maxKeep}` : ''} 条`,
        )
        return {
          ok: true,
          newlyAdded,
          keptTotal: this.keptItems.length,
          reachedMaxKeep: maxKeep > 0 && this.keptItems.length >= maxKeep,
        }
      },
    })

    tools.get_progress = tool({
      description: '查看当前已调用 API 次数、已保留数据条数及上限。',
      inputSchema: z.object({}),
      execute: async () => ({
        totalCalls: this.batches.length,
        keptTotal: this.keptItems.length,
        maxKeep,
        availableTools: this.apiTools.map((t) => ({
          name: t.name,
          method: t.step.params.method,
          url: t.step.params.url,
        })),
      }),
    })

    tools.finish_filter = tool({
      description: '当已收集够满足要求的数据、或分页已到达末尾没有更多数据时调用此工具结束筛选。',
      inputSchema: z.object({
        summary: z.string().describe('简短中文总结（说明共调用了几页/几次、保留了多少条）'),
      }),
      execute: async ({ summary }) => {
        this.finishSummary = summary
        this.isFinished = true
        return { done: true, keptTotal: this.keptItems.length, summary }
      },
    })

    return tools
  }

  protected override async buildSystemPrompt(): Promise<string> {
    const inventoryLines = this.buildToolInventoryLines()
    const profileBlock = this.buildAgentProfileSection()
    const memoryBlock = this.buildMemoryContextBlock()
    const { apiDoc, criteria, maxKeep } = this.filterOpts
    return [
      '你是一个基于 ReAct 工具循环的 API 数据采集与筛选 Agent。你可以自主多次调用已连入的 API 请求组件（如翻页/游标分页），逐批审查返回的数据，只保留符合用户筛选条件的条目；若同时连入了记忆、Python 脚本或 Ego 技能等工具，也可按需辅助使用。',
      profileBlock,
      inventoryLines.length > 0 ? `\n【已接入的可用工具】\n${inventoryLines.join('\n')}` : '',
      memoryBlock,
      apiDoc ? `\n【用户提供的 API 调用与分页说明】\n${apiDoc}` : '',
      `\n【数据筛选要求】\n${criteria}`,
      maxKeep > 0
        ? `\n【数量上限】最多保留 ${maxKeep} 条；一旦 keptTotal 达到 ${maxKeep} 条请立即调用 finish_filter 结束。`
        : '',
      '\n工作流程（ReAct）：',
      '1. 调用 call_api 获取第 1 页（或按 API 调用说明传入初始参数）。',
      '2. 仔细审查本页返回的 items，将所有符合筛选要求的 _idx 通过 keep_items 保留。',
      '3. 根据 paginationMeta（如 has_more、cursor、next_cursor、total、page）以及用户的 API 调用说明与数量要求，决定是否继续调用 call_api 拉取下一页；若没有更多数据、本页返回 0 条、或已达保留数量上限，则立即调用 finish_filter 结束。',
      '4. 严禁编造数据；所有保留的数据均由 keep_items 直接取自原始 API 响应。',
      this.egoSkillGuideBlock,
    ]
      .filter(Boolean)
      .join('\n')
  }

  protected override buildUserPrompt(): string {
    return '请开始按要求调用 API 获取数据并筛选保留符合条件的条目。'
  }

  protected override buildResult(stepCount: number): ReactSubStepResult {
    let resultRoot: unknown = this.keptItems
    const firstBatch = this.batches[0]
    if (
      firstBatch &&
      firstBatch.arrayPath.length > 0 &&
      firstBatch.rawRoot &&
      typeof firstBatch.rawRoot === 'object'
    ) {
      const cloned = JSON.parse(JSON.stringify(firstBatch.rawRoot)) as Record<string, unknown>
      let cursor: Record<string, unknown> = cloned
      for (let i = 0; i < firstBatch.arrayPath.length - 1; i++) {
        cursor = cursor[firstBatch.arrayPath[i]] as Record<string, unknown>
      }
      cursor[firstBatch.arrayPath[firstBatch.arrayPath.length - 1]] = this.keptItems
      resultRoot = cloned
    }

    const finalOut = JSON.stringify(resultRoot, null, 2)
    return {
      handled: true,
      outputs: {
        JSON: finalOut,
        TEXT: finalOut,
        OUT: finalOut,
        VISUAL_CONFIG: this.filterOpts.visualConfigOut,
        ...this.getSyncOutputs(),
      },
      previewText: finalOut,
      logMessage:
        this.finishSummary ||
        `ReAct 筛选完成：调用 API ${this.batches.length} 次，共保留 ${this.keptItems.length} 条（${stepCount} 步）`,
    }
  }
}
