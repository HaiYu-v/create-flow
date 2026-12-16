import { z } from 'zod'
import { piTool as tool, type PiToolDef as Tool } from './piRuntime'
import { ReactAgentRunner } from './ReactAgentRunner'
import type { ReactAgentContext, ReactSubStepResult } from './types'

export interface StoryboardShotRecord {
  id: string
  name: string
  desc: string
  attrs?: Record<string, string>
  model?: string
  image: string
  audio?: string
  lockText?: boolean
  lockImage?: boolean
  lockAudio?: boolean
}

export interface StoryboardReactOptions {
  rows: StoryboardShotRecord[]
  script: string
  sys: string
  onRowsUpdate?: (rows: StoryboardShotRecord[]) => void
}

/**
 * Storyboard ReAct Agent — inherits `ReactAgentRunner` so `分镜` shares all ReAct tool capabilities
 * (memory, vector KB, Python scripts, API tools, Ego skill, tool usage notes) while authoring shots
 * and using bound `生图` (`image-gen`) / `语音` (`audio-tts`) tools.
 */
export class StoryboardReactAgent extends ReactAgentRunner {
  private readonly sbOpts: StoryboardReactOptions
  private workingRows: StoryboardShotRecord[]
  private finishSummary = ''

  constructor(ctx: ReactAgentContext, sbOpts: StoryboardReactOptions) {
    super(ctx)
    this.sbOpts = sbOpts
    this.workingRows = sbOpts.rows.map((r) => ({ ...r, attrs: { ...(r.attrs ?? {}) } }))
  }

  public getRows(): StoryboardShotRecord[] {
    return this.workingRows
  }

  public getFinishSummary(): string {
    return this.finishSummary
  }

  private normalizeAttrs(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {}
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const key = k.trim()
      if (!key) continue
      out[key] = v === null || v === undefined ? '' : String(v).trim()
    }
    return out
  }

  private syncRows() {
    this.sbOpts.onRowsUpdate?.(this.workingRows)
    this.ctx.onStepOutputs?.({ ITEMS_JSON: JSON.stringify(this.workingRows) })
  }

  protected override async buildTools(): Promise<Record<string, Tool>> {
    const tools = await super.buildTools()

    tools.get_shots = tool({
      description: '查看当前分镜列表（包含每条分镜的索引、名称、描述、额外属性及锁定状态）。',
      inputSchema: z.object({}),
      execute: async () => ({
        count: this.workingRows.length,
        shots: this.workingRows.map((r, i) => ({
          index: i + 1,
          id: r.id,
          name: r.name,
          desc: r.desc,
          attrs: r.attrs,
          lockText: r.lockText,
          hasImage: Boolean(r.image),
          hasAudio: Boolean(r.audio),
        })),
      }),
    })

    tools.set_shots = tool({
      description:
        '批量写入分镜列表（自动跳过已锁定文案 lockText=true 的行）。每条需包含 name（4-10字）、desc（50-100字中文生图画面描述）、attrs（额外属性键值对象，如 字幕/景别/运镜/时长 等）。',
      inputSchema: z.object({
        shots: z.array(
          z.object({
            name: z.string().describe('分镜名称（4-10字）'),
            desc: z.string().describe('中文分镜画面描述（50-100字，直接用于生图）'),
            attrs: z
              .record(z.string(), z.string())
              .optional()
              .describe('额外属性对象，例如 {"字幕": "...", "景别": "特写", "运镜": "推进"}'),
          }),
        ),
      }),
      execute: async ({ shots }) => {
        const count = Math.max(this.workingRows.length, shots.length)
        const next: StoryboardShotRecord[] = []
        let updated = 0
        for (let i = 0; i < count; i += 1) {
          const prev = this.workingRows[i]
          const incoming = shots[i]
          if (prev?.lockText) {
            next.push(prev)
          } else if (incoming) {
            next.push({
              id: prev?.id || `s${i + 1}`,
              name: incoming.name.trim() || prev?.name || `镜头 ${i + 1}`,
              desc: incoming.desc.trim(),
              attrs: this.normalizeAttrs(incoming.attrs),
              model: prev?.model ?? '',
              image: prev?.image ?? '',
              audio: prev?.audio ?? '',
              lockText: false,
              lockImage: prev?.lockImage ?? false,
              lockAudio: prev?.lockAudio ?? false,
            })
            updated += 1
          }
        }
        this.workingRows = next
        this.syncRows()
        return { ok: true, total: this.workingRows.length, updated }
      },
    })

    tools.update_shot = tool({
      description: '修改指定序号（1-based）的单个分镜（若该行已锁定文案则跳过）。',
      inputSchema: z.object({
        index: z.number().int().min(1).describe('分镜序号（从 1 开始）'),
        name: z.string().optional(),
        desc: z.string().optional(),
        attrs: z.record(z.string(), z.string()).optional(),
      }),
      execute: async ({ index, name, desc, attrs }) => {
        const row = this.workingRows[index - 1]
        if (!row) return { ok: false, error: `分镜 #${index} 不存在` }
        if (row.lockText) return { ok: false, error: `分镜 #${index} 文案已锁定，无法修改` }
        if (name !== undefined) row.name = name.trim()
        if (desc !== undefined) row.desc = desc.trim()
        if (attrs !== undefined) row.attrs = { ...row.attrs, ...this.normalizeAttrs(attrs) }
        this.syncRows()
        return { ok: true, index, shot: { name: row.name, desc: row.desc, attrs: row.attrs } }
      },
    })

    tools.finish = tool({
      description: '完成所有分镜拆解与检查后调用此工具结束。',
      inputSchema: z.object({
        summary: z.string().describe('一句简短的中文总结（说明共拆解了几个分镜）'),
      }),
      execute: async ({ summary }) => {
        this.finishSummary = summary
        this.isFinished = true
        return { done: true, total: this.workingRows.length, summary }
      },
    })

    return tools
  }

  protected override async buildSystemPrompt(): Promise<string> {
    const inventoryLines = this.buildToolInventoryLines()
    const profileBlock = this.buildAgentProfileSection()
    const memoryBlock = this.buildMemoryContextBlock()
    const { script, sys } = this.sbOpts
    return [
      '你是一名基于 ReAct 架构的专业影视分镜导演。你的任务是根据用户文案与提示词要求，逐镜拆解并完善分镜列表（若连入了记忆、知识库、API 等工具，也可在拆解前先查询参考资料）。',
      profileBlock,
      inventoryLines.length > 0 ? `\n【已接入的可用工具】\n${inventoryLines.join('\n')}` : '',
      memoryBlock,
      sys ? `\n【统一分镜提示词与属性要求】\n${sys}` : '',
      `\n【原始文案】\n${script}`,
      '\n工作流程（ReAct）：',
      '1. 完整覆盖文案中的所有章节、段落、情节或要点，严禁删减或压缩镜头数量，顺序与文案完全一致。',
      '2. 每个分镜聚焦一个清晰可拍的具体画面；desc 用 50-100 字中文画面描述（直接用于生图）。',
      '3. 根据提示词要求在 attrs 中生成结构化额外属性（例如 字幕/旁白、景别、运镜、时长、色调 等；若提示词指定了属性键名，必须严格按指定键名生成）。',
      '4. 调用 set_shots 一次性写入所有分镜（已锁定文案的行会自动保留），必要时用 update_shot 微调；确认无误后调用 finish 结束。',
      this.egoSkillGuideBlock,
    ]
      .filter(Boolean)
      .join('\n')
  }

  protected override buildResult(stepCount: number): ReactSubStepResult {
    return {
      handled: true,
      outputs: {
        ITEMS_JSON: JSON.stringify(this.workingRows),
        ...this.getSyncOutputs(),
      },
      logMessage:
        this.finishSummary || `ReAct 分镜拆解完成，共 ${this.workingRows.length} 个镜头（${stepCount} 步）`,
    }
  }
}
