import { z } from 'zod'
import { generateSynthSfx } from '../runners/audioSynthRunner'
import { gitCommitCanvas, gitLogRepo, gitRestoreCanvas } from '../runners/gitRunner'
import { compileMotionCanvasScene } from '../runners/motionCanvasRunner'
import {
  buildPiSystemPrompt,
  piCompleteText,
  piTool as tool,
  type PiToolDef as Tool,
} from './piRuntime'
import { ReactAgentRunner } from './ReactAgentRunner'
import type { StoryboardShotRecord } from './StoryboardAgent'
import type { AiSdkModel, ReactAgentContext, ReactSubStepResult } from './types'

export interface ChatTurnMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ChatAttachmentInput {
  name: string
  kind: 'image' | 'text' | 'file'
  mime?: string
  dataUrl?: string
  textContent?: string
}

export interface CanvasStoryboardShotRecord {
  id: string
  name: string
  subtitle?: string
  desc: string
  attrs?: Record<string, string>
  animated?: boolean
  durationSec?: number
  /** 兼容旧版单条语音 URL */
  audio?: string
  /** 按字幕行逐条生成的语音列表（一行一个语音文件） */
  lineAudios?: Array<{ text: string; url: string; durationSec?: number }>
  /** 轨道 1：结构化字幕/语音时间轴（支持每句独立留白 gapAfterSec） */
  cues?: Array<{
    id: string
    text: string
    audioUrl?: string
    durationSec?: number
    gapAfterSec?: number
  }>
  /** 轨道 2：底层动画帧触发点（支持无字幕触发、抢拍/滞后触发与独立音效） */
  triggers?: Array<{
    id: string
    label?: string
    type: 'start' | 'subtitle' | 'after_prev'
    cueId?: string
    offsetSec?: number
    sfx?: string
    sfxVolume?: number
  }>
  sfx?: string
  sfxVolume?: number
  code: string
  lockCode?: boolean
  lockAudio?: boolean
}

export interface ChatAgentOptions {
  /** 单轮模式（用于 ReAct 节点）：复用智能体完整 Pi 链路，但关闭交互式选项卡片工具 */
  singleTurn?: boolean
  sessionId?: string
  sessionTitle?: string
  resetSessionHistory?: boolean
  history: ChatTurnMessage[]
  summary?: string
  attachments?: ChatAttachmentInput[]
  storyboard?: {
    items: StoryboardShotRecord[]
    script?: string
    prompt?: string
  }
  canvasStoryboard?: {
    items: CanvasStoryboardShotRecord[]
    width: number
    height: number
    fps: number
    background?: string
    bgmUrl?: string
    bgmVolume?: number
    script?: string
    prompt?: string
  }
}

function findSubtitleAttrKey(attrs?: Record<string, string>): string | null {
  if (!attrs) return null
  const keys = Object.keys(attrs)
  if (keys.length === 0) return null
  const exact = keys.find((k) => k.trim() === '字幕' || k.toLowerCase().trim() === 'subtitle')
  if (exact) return exact
  const sub = keys.find((k) => /字幕|subtitle/i.test(k))
  if (sub) return sub
  return keys.find((k) => /旁白|台词|配音|口播|解说|narration|voiceover|caption|tts/i.test(k)) ?? null
}

/**
 * Multi-turn conversational Smart Agent (`chat-agent`), inheriting directly from `ReactAgentRunner`.
 * Every chat message triggers a full ReAct loop with access to all connected tools
 * (Memory, Python Scripts, Ego Skill, API Request, other workflow nodes, and Storyboard tools when mounted in `storyboard`).
 */
export interface AgentQuestionOption {
  label: string
  description?: string
  recommended?: boolean
}

export interface AgentQuestionItem {
  id: string
  question: string
  multiSelect?: boolean
  allowCustom?: boolean
  options: AgentQuestionOption[]
}

export interface AgentQuestionCard {
  title?: string
  questions: AgentQuestionItem[]
}

export class ChatAgentRunner extends ReactAgentRunner {
  private readonly chatOpts: ChatAgentOptions
  private workingRows: StoryboardShotRecord[]
  private workingCanvasShots: CanvasStoryboardShotRecord[]
  private questionCard: AgentQuestionCard | null = null

  constructor(ctx: ReactAgentContext, chatOpts: ChatAgentOptions) {
    super(ctx)
    this.chatOpts = chatOpts
    this.workingRows = (chatOpts.storyboard?.items ?? []).map((r) => ({
      ...r,
      attrs: { ...(r.attrs ?? {}) },
    }))
    this.workingCanvasShots = (chatOpts.canvasStoryboard?.items ?? []).map((s) => ({ ...s }))
  }

  private syncCanvasShots() {
    this.emitWidgetSync(this.ctx.step.id, 'items', JSON.stringify(this.workingCanvasShots))
  }

  public getQuestionCard(): AgentQuestionCard | null {
    return this.questionCard
  }

  protected override getSessionOptions() {
    return {
      sessionId: this.chatOpts.sessionId,
      sessionTitle: this.chatOpts.sessionTitle,
      summary: this.chatOpts.summary,
      resetHistory: this.chatOpts.resetSessionHistory,
    }
  }

  protected override get startStatusText(): string {
    return this.chatOpts.storyboard ? '分镜智能体思考中…' : '智能体思考中…'
  }

  private normalizeShotAttrs(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {}
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const key = k.trim()
      if (!key) continue
      out[key] = v === null || v === undefined ? '' : String(v).trim()
    }
    return out
  }

  private syncStoryboardRows() {
    this.emitWidgetSync(this.ctx.step.id, 'items', JSON.stringify(this.workingRows))
  }

  protected override async buildTools(): Promise<Record<string, Tool>> {
    const tools = await super.buildTools()

    // 交互式选项提问工具：单轮 ReAct 模式不注册，多轮对话模式让前端渲染可点击的单选/多选/自定义输入卡片
    if (!this.chatOpts.singleTurn) {
      tools.ask_user_options = tool({
      description:
        '向用户展示交互式选项提问卡片（支持单选、多选、推荐项与自定义补充）。当需求不明确、需要用户决策风格/方案/方向时调用，调用后立即通过 finish 给出简短引导语并等待用户选择。',
      inputSchema: z.object({
        title: z.string().optional().describe('可选卡片标题，如「请确认创作方向」'),
        questions: z
          .array(
            z.object({
              id: z.string().optional(),
              question: z.string().describe('问题标题'),
              multiSelect: z.boolean().optional().describe('是否允许多选，默认 false（单选）'),
              allowCustom: z.boolean().optional().describe('是否允许用户填写其他自定义回答，默认 true'),
              options: z
                .array(
                  z.object({
                    label: z.string().describe('选项文案（简洁明了）'),
                    description: z.string().optional().describe('可选一句话补充说明'),
                    recommended: z.boolean().optional().describe('是否为推荐项'),
                  }),
                )
                .min(2),
            }),
          )
          .min(1),
      }),
      execute: async ({ title, questions }) => {
        const normalized: AgentQuestionItem[] = questions.map((q, qi) => ({
          id: q.id?.trim() || `q-${qi + 1}`,
          question: q.question.trim(),
          multiSelect: q.multiSelect === true,
          allowCustom: q.allowCustom !== false,
          options: q.options
            .map((o) => ({
              label: o.label.trim(),
              ...(o.description?.trim() ? { description: o.description.trim() } : {}),
              ...(o.recommended ? { recommended: true } : {}),
            }))
            .filter((o) => o.label.length > 0),
        }))
        this.questionCard = {
          ...(title?.trim() ? { title: title.trim() } : {}),
          questions: normalized,
        }
        this.pushLog(`[提问] 已生成交互式选项卡片（${normalized.length} 个问题）`)
        return {
          ok: true,
          shownToUser: true,
          questionCount: normalized.length,
          instruction: '选项卡片已展示给用户，请直接输出简短引导语并等待用户选择。',
        }
      },
    })
    }

    if (this.chatOpts.canvasStoryboard) {
      const makeFallbackShotCode = (shotName: string, subtitle?: string) => {
        const safeTitle = JSON.stringify(shotName || '分镜')
        const safeSub = JSON.stringify((subtitle ?? '').trim())
        return `import { makeScene2D, Txt } from '@motion-canvas/2d';
import { createRef, easeOutCubic, waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  const title = createRef<Txt>();
  const sub = createRef<Txt>();
  view.add(
    <>
      <Txt ref={title} text={${safeTitle}} fontSize={72} fontWeight={700} fill="#f8fafc" y={-30} opacity={0} />
      <Txt ref={sub} text={${safeSub}} fontSize={32} fill="#cbd5e1" y={60} opacity={0} />
    </>
  );
  yield* title().opacity(1, 0.5, easeOutCubic);
  if (${safeSub}) yield* sub().opacity(1, 0.4, easeOutCubic);
  yield* waitFor(1.5);
});`
      }

      const mergeExtraAttrs = (
        base: Record<string, string> | undefined,
        patch: Record<string, string> | undefined,
      ): Record<string, string> | undefined => {
        const next: Record<string, string> = { ...(base ?? {}), ...(patch ?? {}) }
        delete next['字幕']
        delete next.subtitle
        return Object.keys(next).length > 0 ? next : undefined
      }

      const estimateSubSec = (sub?: string): number | undefined => {
        const clean = (sub ?? '').replace(/[\s\p{P}\p{S}]+/gu, '')
        if (!clean) return undefined
        return Math.max(1.5, Math.min(30, Number((clean.length / 4.2).toFixed(1))))
      }

      tools.get_canvas_shots = tool({
        description:
          '查看当前「分镜-canvas」的分镜列表或单个/指定范围分镜详情。不传参数时返回全部分镜的精简摘要（不含 code，防止大列表被截断）；传入 index（1-based）或 startIndex/endIndex 可精准读取指定分镜的完整 TSX 代码、cues、triggers、配音与音效。',
        inputSchema: z.object({
          index: z.number().int().min(1).optional().describe('可选：指定单个分镜序号（1-based），默认返回完整 code 与双轨配置'),
          startIndex: z.number().int().min(1).optional().describe('可选：分段查询起始序号（1-based，含）'),
          endIndex: z.number().int().min(1).optional().describe('可选：分段查询结束序号（1-based，含）'),
          includeCode: z
            .boolean()
            .optional()
            .describe('可选：是否包含完整 TSX code（传 index 或范围 ≤ 3 时默认 true，全量查询默认 false）'),
        }),
        execute: async ({ index, startIndex, endIndex, includeCode }) => {
          const total = this.workingCanvasShots.length
          let from = 1
          let to = total
          if (index !== undefined) {
            from = index
            to = index
          } else {
            if (startIndex !== undefined) from = Math.max(1, startIndex)
            if (endIndex !== undefined) to = Math.min(total, endIndex)
          }
          const slice: Array<{ shot: CanvasStoryboardShotRecord; idx: number }> = []
          for (let i = from; i <= to; i += 1) {
            const s = this.workingCanvasShots[i - 1]
            if (s) slice.push({ shot: s, idx: i })
          }
          const withCode =
            includeCode !== undefined ? includeCode : index !== undefined || slice.length <= 3

          return {
            count: total,
            range: slice.length > 0 ? [slice[0].idx, slice[slice.length - 1].idx] : [],
            includeCode: withCode,
            shots: slice.map(({ shot: s, idx }) => ({
              index: idx,
              id: s.id,
              name: s.name,
              subtitle: s.subtitle ?? s.attrs?.['字幕'] ?? s.attrs?.subtitle ?? '',
              desc: s.desc,
              animated: s.animated !== false,
              ...(s.durationSec ? { durationSec: s.durationSec } : {}),
              ...(s.cues && s.cues.length > 0 ? { cues: s.cues } : {}),
              ...(s.triggers && s.triggers.length > 0 ? { triggers: s.triggers } : {}),
              ...(s.lineAudios && s.lineAudios.length > 0 ? { lineAudios: s.lineAudios } : {}),
              ...(s.audio ? { audio: s.audio } : {}),
              ...(s.sfx ? { sfx: s.sfx, ...(s.sfxVolume !== undefined ? { sfxVolume: s.sfxVolume } : {}) } : {}),
              ...(s.attrs && Object.keys(s.attrs).length > 0 ? { attrs: s.attrs } : {}),
              lockCode: s.lockCode === true,
              lockAudio: s.lockAudio === true,
              codeLength: (s.code ?? '').length,
              ...(withCode ? { code: s.code } : {}),
            })),
          }
        },
      })

      tools.set_canvas_shots = tool({
        description:
          '批量写入或重置分镜-canvas 的全部帧列表（一条字幕对应一帧；字幕单独存为 subtitle 字段，不再放进额外属性；支持设置 animated 动画/静态帧、durationSec 跟随字幕时长、分镜描述与画面 TSX 代码）。',
        inputSchema: z.object({
          shots: z
            .array(
              z.object({
                id: z.string().optional(),
                name: z.string().describe('帧名称'),
                subtitle: z.string().optional().describe('该帧对应的单条字幕文本（独立字幕列）'),
                desc: z.string().optional().describe('画面与动效描述'),
                animated: z.boolean().optional().describe('是否播放动画：true=动画帧，false=静态帧（不播动画，静止展示满字幕时长）'),
                durationSec: z.number().positive().optional().describe('该帧时长（秒），留空则按字幕长度自动估算'),
                attrs: z.record(z.string(), z.string()).optional().describe('其他额外属性键值对（不含字幕）'),
                code: z
                  .string()
                  .optional()
                  .describe('该帧的 Motion Canvas 2D TSX 画面代码（export default makeScene2D(...)）；静态帧只需 view.add(...) 画出静态构图即可'),
              }),
            )
            .min(1),
        }),
        execute: async ({ shots }) => {
          const prevById = new Map(this.workingCanvasShots.map((s) => [s.id, s]))
          const next: CanvasStoryboardShotRecord[] = []
          for (let i = 0; i < shots.length; i++) {
            const raw = shots[i]
            const existing = (raw.id ? prevById.get(raw.id) : undefined) ?? this.workingCanvasShots[i]
            const subText = (raw.subtitle ?? raw.attrs?.['字幕'] ?? existing?.subtitle ?? '').trim()
            const mergedAttrs = mergeExtraAttrs(existing?.attrs, raw.attrs)
            const candidateCode =
              raw.code?.trim() ||
              existing?.code?.trim() ||
              makeFallbackShotCode(raw.name.trim() || `第 ${i + 1} 帧`, subText)
            const finalCode = existing?.lockCode ? existing.code : candidateCode
            try {
              await compileMotionCanvasScene(finalCode)
            } catch (err) {
              return {
                ok: false,
                error: `第 ${i + 1} 帧「${raw.name}」TSX 编译失败：${err instanceof Error ? err.message : String(err)}`,
              }
            }
            const resolvedDur = raw.durationSec ?? existing?.durationSec ?? estimateSubSec(subText)
            next.push({
              id: raw.id?.trim() || existing?.id || `mc-${Date.now().toString(36)}-${i + 1}`,
              name: raw.name.trim() || `第 ${i + 1} 帧`,
              subtitle: subText,
              desc: (raw.desc ?? '').trim(),
              ...(mergedAttrs ? { attrs: mergedAttrs } : {}),
              animated: raw.animated ?? existing?.animated ?? true,
              ...(resolvedDur ? { durationSec: resolvedDur } : {}),
              code: finalCode,
              lockCode: existing?.lockCode === true,
            })
          }
          this.workingCanvasShots = next
          this.syncCanvasShots()
          this.pushLog(`[分镜-canvas] 已更新 ${next.length} 帧`)
          return { ok: true, count: next.length }
        },
      })

      tools.add_canvas_shot = tool({
        description: '在分镜-canvas 中新增一帧（支持设置独立字幕 subtitle、动画/静态帧、帧时长、描述与画面 TSX 代码）。',
        inputSchema: z.object({
          name: z.string().describe('帧名称'),
          subtitle: z.string().optional().describe('该帧对应的字幕文本（独立字幕列）'),
          desc: z.string().optional().describe('画面描述'),
          animated: z.boolean().optional().describe('是否播放动画（false=静态帧）'),
          durationSec: z.number().positive().optional().describe('帧时长（秒）'),
          attrs: z.record(z.string(), z.string()).optional().describe('其他额外属性（不含字幕）'),
          code: z.string().optional().describe('Motion Canvas 2D TSX 画面代码'),
          insertAt: z.number().int().min(1).optional().describe('可选插入位置（1-based，默认追加到末尾）'),
        }),
        execute: async ({ name, subtitle, desc, animated, durationSec, attrs, code, insertAt }) => {
          const subText = (subtitle ?? attrs?.['字幕'] ?? '').trim()
          const mergedAttrs = mergeExtraAttrs(undefined, attrs)
          const finalCode = code?.trim() || makeFallbackShotCode(name.trim() || '新帧', subText)
          try {
            await compileMotionCanvasScene(finalCode)
          } catch (err) {
            return {
              ok: false,
              error: `新增帧「${name}」TSX 编译失败：${err instanceof Error ? err.message : String(err)}`,
            }
          }
          const resolvedDur = durationSec ?? estimateSubSec(subText)
          const rec: CanvasStoryboardShotRecord = {
            id: `mc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            name: name.trim() || `第 ${this.workingCanvasShots.length + 1} 帧`,
            subtitle: subText,
            desc: (desc ?? '').trim(),
            ...(mergedAttrs ? { attrs: mergedAttrs } : {}),
            animated: animated ?? true,
            ...(resolvedDur ? { durationSec: resolvedDur } : {}),
            code: finalCode,
          }
          if (insertAt && insertAt >= 1 && insertAt <= this.workingCanvasShots.length) {
            this.workingCanvasShots.splice(insertAt - 1, 0, rec)
          } else {
            this.workingCanvasShots.push(rec)
          }
          this.syncCanvasShots()
          this.pushLog(`[分镜-canvas] 已新增帧「${rec.name}」`)
          return { ok: true, id: rec.id, count: this.workingCanvasShots.length }
        },
      })

      tools.update_canvas_shot = tool({
        description:
          '修改单个帧的名称（name）、独立字幕（subtitle）、描述（desc）、是否动画（animated）、时长（durationSec）、额外属性（attrs）或画面 TSX 代码（code）（1-based 序号，改哪项传哪项，实时同步到界面）。',
        inputSchema: z.object({
          index: z.number().int().min(1).describe('帧序号（从 1 开始）'),
          name: z.string().optional().describe('更新帧名称'),
          subtitle: z.string().optional().describe('更新独立字幕文本'),
          desc: z.string().optional().describe('更新分镜描述'),
          animated: z.boolean().optional().describe('切换动画帧(true) / 静态帧(false)'),
          durationSec: z.number().positive().optional().describe('更新分镜时长（秒）'),
          audio: z.string().optional().describe('更新本分镜配音音频 URL（如 /api/media/...）'),
          cues: z
            .array(
              z.object({
                id: z.string().describe('字幕条 ID，如 s1、s2'),
                text: z.string().describe('单条字幕文案'),
                audioUrl: z.string().optional(),
                durationSec: z.number().positive().optional(),
                gapAfterSec: z.number().min(0).optional().describe('说完后留白秒数（留给无字幕过渡动画）'),
              }),
            )
            .optional()
            .describe('轨道 1：结构化字幕/语音时间轴（支持句尾留白 gapAfterSec）'),
          triggers: z
            .array(
              z.object({
                id: z.string().describe('触发点 ID，如 t1、t2（可在代码中用 atTrigger("t1") 引用）'),
                label: z.string().optional(),
                type: z.enum(['start', 'subtitle', 'after_prev']).describe('触发方式：start(开头无字幕)、subtitle(绑定字幕)、after_prev(承接上一触发点)'),
                cueId: z.string().optional().describe('type=subtitle 时绑定的字幕 ID，如 s1'),
                offsetSec: z.number().optional().describe('相对偏移秒数（负数提前抢拍，正数滞后）'),
                sfx: z.string().optional().describe('该触发点附带的音效 URL'),
                sfxVolume: z.number().min(0).max(1).optional(),
              }),
            )
            .optional()
            .describe('轨道 2：底层动画帧触发点列表'),
          sfx: z.string().optional().describe('更新本分镜音效 URL（如 /api/media/...；传空字符串清除）'),
          sfxVolume: z.number().min(0).max(1).optional().describe('更新本分镜音效音量（0~1，默认 0.7）'),
          attrs: z.record(z.string(), z.string()).optional().describe('更新或新增其他额外属性键值对'),
          code: z.string().optional().describe('更新后的完整 Motion Canvas 2D TSX 画面代码'),
        }),
        execute: async ({ index, name, subtitle, desc, animated, durationSec, audio, cues, triggers, sfx, sfxVolume, attrs, code }) => {
          const target = this.workingCanvasShots[index - 1]
          if (!target) return { ok: false, error: `第 #${index} 帧不存在` }
          if (code !== undefined) {
            if (target.lockCode) return { ok: false, error: `第 #${index} 帧代码已锁定，不可修改` }
            try {
              await compileMotionCanvasScene(code)
            } catch (err) {
              return {
                ok: false,
                error: `第 #${index} 帧 TSX 编译失败：${err instanceof Error ? err.message : String(err)}`,
              }
            }
            target.code = code
          }
          if (name !== undefined && name.trim()) target.name = name.trim()
          if (desc !== undefined) target.desc = desc.trim()
          if (animated !== undefined) target.animated = animated
          if (durationSec !== undefined) target.durationSec = durationSec
          if (audio !== undefined) target.audio = audio.trim() || undefined
          if (cues !== undefined) {
            target.cues = cues
            if (subtitle === undefined && cues.length > 0) {
              target.subtitle = cues.map((c) => c.text.trim()).filter(Boolean).join('\n')
            }
          }
          if (triggers !== undefined) target.triggers = triggers
          if (sfx !== undefined) target.sfx = sfx.trim() || undefined
          if (sfxVolume !== undefined) target.sfxVolume = Math.max(0, Math.min(1, sfxVolume))
          if (subtitle !== undefined) {
            target.subtitle = subtitle.trim()
            if (durationSec === undefined && !target.durationSec) {
              const est = estimateSubSec(target.subtitle)
              if (est) target.durationSec = est
            }
          }
          if (attrs !== undefined) {
            target.attrs = mergeExtraAttrs(target.attrs, attrs)
          }
          this.syncCanvasShots()
          this.pushLog(`[分镜-canvas] 已修改第 #${index} 帧「${target.name}」`)
          return { ok: true, index, id: target.id, name: target.name }
        },
      })

      tools.delete_canvas_shot = tool({
        description: '删除指定序号的 Motion Canvas 分镜（1-based，已锁定的分镜不可删除）。',
        inputSchema: z.object({
          index: z.number().int().min(1),
        }),
        execute: async ({ index }) => {
          const target = this.workingCanvasShots[index - 1]
          if (!target) return { ok: false, error: `分镜 #${index} 不存在` }
          if (target.lockCode) return { ok: false, error: `分镜 #${index} 已锁定，不可删除` }
          this.workingCanvasShots.splice(index - 1, 1)
          this.syncCanvasShots()
          this.pushLog(`[分镜-canvas] 已删除第 #${index} 镜「${target.name}」`)
          return { ok: true, remaining: this.workingCanvasShots.length }
        },
      })

      tools.set_canvas_bgm = tool({
        description:
          '设置或清除「分镜-canvas」全片背景音乐（BGM）URL 与音量（0~1，建议 0.18~0.30 以免盖过人声）；设置后立即同步到界面，预览与合成视频会自动循环混入。',
        inputSchema: z.object({
          bgmUrl: z.string().describe('背景音乐音频 URL（如 /api/media/...；传空字符串清除 BGM）'),
          bgmVolume: z.number().min(0).max(1).optional().describe('BGM 音量（0~1，默认 0.22）'),
        }),
        execute: async ({ bgmUrl, bgmVolume }) => {
          const clean = bgmUrl.trim()
          this.emitWidgetSync(this.ctx.step.id, 'bgmUrl', clean)
          if (bgmVolume !== undefined) {
            this.emitWidgetSync(this.ctx.step.id, 'bgmVolume', String(Math.max(0, Math.min(1, bgmVolume))))
          }
          this.pushLog(clean ? `[分镜-canvas] 已设置背景音乐（BGM）` : `[分镜-canvas] 已清除背景音乐（BGM）`)
          return { ok: true, bgmUrl: clean, bgmVolume: bgmVolume ?? 0.22 }
        },
      })

      tools.generate_canvas_shot_sfx = tool({
        description:
          '本地直接合成转场/强调音效（SFX），无需外部 API 或模型，生成后自动挂到指定分镜并在预览与合成视频中同步触发。',
        inputSchema: z.object({
          index: z.number().int().min(1).describe('分镜序号（从 1 开始）'),
          preset: z
            .enum(['whoosh', 'pop', 'chime', 'click', 'riser', 'success', 'impact', 'typing'])
            .describe('音效预设：whoosh(转场呼啸)、pop(元素弹出)、chime(重点叮声)、click(轻点)、riser(悬念推进)、success(结论完成)、impact(重音定格)、typing(代码打字)'),
          sfxVolume: z.number().min(0).max(1).optional().describe('音效音量（0~1，默认 0.7）'),
        }),
        execute: async ({ index, preset, sfxVolume }) => {
          const row = this.workingCanvasShots[index - 1]
          if (!row) return { ok: false, error: `分镜 #${index} 不存在` }
          const out = await generateSynthSfx({ preset })
          row.sfx = out.url
          row.sfxVolume = sfxVolume !== undefined ? Math.max(0, Math.min(1, sfxVolume)) : 0.7
          this.syncCanvasShots()
          this.pushLog(`[分镜-canvas] 已为第 #${index} 镜生成音效（${preset}）`)
          return { ok: true, index, sfx: out.url, preset, sfxVolume: row.sfxVolume }
        },
      })

      const boundCanvasGitTool = this.ctx.boundTools.find(
        (t) => t.toolKind === 'git-repo' || t.nodeKind === 'git-repo',
      )
      if (boundCanvasGitTool) {
        const gitRepoDir = String(boundCanvasGitTool.scriptsDir ?? '')
        const gitBranch = String((boundCanvasGitTool as unknown as { branch?: string }).branch ?? 'main')
        const gitFallback = `git-${boundCanvasGitTool.nodeId}`

        tools.git_commit_canvas = tool({
          description:
            '将当前「分镜-canvas」的全部 TSX 代码与双轨字幕配置同步到本地 Git 仓库并创建一个版本提交（适合重大修改前备份或修改完成后存档）。',
          inputSchema: z.object({
            message: z.string().describe('本次 Git 提交说明（简明中文）'),
          }),
          execute: async ({ message }) => {
            this.pushLog(`[Git] 正在提交分镜版本：${message}…`)
            const res = await gitCommitCanvas({
              repoDir: gitRepoDir,
              branch: gitBranch,
              fallbackName: gitFallback,
              message,
              payload: {
                resolution: `${this.chatOpts.canvasStoryboard?.width ?? 1920}x${this.chatOpts.canvasStoryboard?.height ?? 1080}`,
                fps: this.chatOpts.canvasStoryboard?.fps ?? 30,
                bgmUrl: this.chatOpts.canvasStoryboard?.bgmUrl,
                bgmVolume: this.chatOpts.canvasStoryboard?.bgmVolume,
                items: this.workingCanvasShots as unknown as Array<Record<string, unknown>>,
              },
            })
            this.updateLastLog(
              res.committed ? `[Git] 已提交 ${res.shortHash}：${res.message}` : `[Git] ${res.message}`,
            )
            return { ok: true, ...res }
          },
        })

        tools.git_log_canvas = tool({
          description: '查看「分镜-canvas」关联的 Git 仓库最近提交历史。',
          inputSchema: z.object({
            limit: z.number().int().min(1).max(50).optional().describe('返回条数，默认 15'),
          }),
          execute: async ({ limit }) => {
            const out = await gitLogRepo({
              repoDir: gitRepoDir,
              branch: gitBranch,
              fallbackName: gitFallback,
              limit: limit ?? 15,
            })
            return { ok: true, ...out }
          },
        })

        tools.git_restore_canvas = tool({
          description: '将「分镜-canvas」的分镜列表回滚恢复到指定的 Git 提交版本，并实时同步到界面。',
          inputSchema: z.object({
            commitHash: z.string().describe('目标提交的 hash（完整或短 hash）'),
          }),
          execute: async ({ commitHash }) => {
            this.pushLog(`[Git] 正在回滚分镜到版本 ${commitHash}…`)
            const out = await gitRestoreCanvas({
              repoDir: gitRepoDir,
              fallbackName: gitFallback,
              commitHash,
            })
            this.workingCanvasShots = out.items as unknown as CanvasStoryboardShotRecord[]
            this.syncCanvasShots()
            this.updateLastLog(`[Git] 已回滚到 ${commitHash.slice(0, 7)}（共 ${out.items.length} 个分镜）`)
            return { ok: true, commitHash, count: out.items.length }
          },
        })
      }

      const boundCanvasAudioTool = this.ctx.boundTools.find(
        (t) => (t.toolKind === 'audio-tts' || t.nodeKind === 'text-to-audio') && t.step,
      )
      if (boundCanvasAudioTool?.step) {
        const audioStep = boundCanvasAudioTool.step
        tools.generate_canvas_shot_audio = tool({
          description:
            '调用已注入的「生成语音」工具为指定序号（1-based）的 Motion Canvas 分镜按字幕行逐条合成语音（一行一个独立语音文件）并自动回填到分镜表。',
          inputSchema: z.object({
            index: z.number().int().min(1).describe('分镜序号（从 1 开始）'),
            textOverride: z
              .string()
              .optional()
              .describe('可选：覆盖配音文本（多行则每行生成一个独立语音文件；留空则读取该分镜的 subtitle 字幕）'),
          }),
          execute: async ({ index, textOverride }) => {
            const row = this.workingCanvasShots[index - 1]
            if (!row) return { ok: false, error: `分镜 #${index} 不存在` }
            if (row.lockAudio) return { ok: false, error: `分镜 #${index} 语音已锁定` }
            const rawText = (textOverride ?? row.subtitle ?? '').replace(/\r\n/g, '\n')
            const lines = rawText
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean)
            if (lines.length === 0) return { ok: false, error: `分镜 #${index} 缺少字幕文本` }
            this.pushLog(
              `[分镜-canvas 语音] 正在为第 #${index} 镜「${row.name || row.id}」逐行合成 ${lines.length} 条语音…`,
            )
            try {
              const generated: Array<{ text: string; url: string }> = []
              for (let li = 0; li < lines.length; li += 1) {
                const lineText = lines[li]
                const res = await this.ctx.runSubStep(
                  audioStep,
                  { text: lineText },
                  `${this.ctx.runId}-csbaud-${index}-l${li + 1}`,
                )
                const audioUrl = res.outputs?.AUDIO || Object.values(res.outputs ?? {})[0] || ''
                if (res.handled && audioUrl) {
                  generated.push({ text: lineText, url: audioUrl })
                }
              }
              if (generated.length > 0) {
                row.lineAudios = generated
                row.cues = generated.map((g, gi) => ({
                  id: row.cues?.[gi]?.id || `s${gi + 1}`,
                  text: g.text,
                  audioUrl: g.url,
                  ...(row.cues?.[gi]?.gapAfterSec ? { gapAfterSec: row.cues[gi].gapAfterSec } : {}),
                }))
                row.audio = generated.length === 1 ? generated[0].url : undefined
                this.syncCanvasShots()
                this.updateLastLog(
                  `[分镜-canvas 语音] 第 #${index} 镜「${row.name || row.id}」已完成 ${generated.length} 条逐行语音`,
                )
                return { ok: true, index, count: generated.length, lineAudios: generated }
              }
              return { ok: false, error: '语音合成未返回有效音频' }
            } catch (err) {
              return { ok: false, error: err instanceof Error ? err.message : String(err) }
            }
          },
        })
      }
    }

    if (!this.chatOpts.storyboard) return tools

    tools.get_shots = tool({
      description: '查看当前分镜列表（包含每条分镜的序号、名称、描述、额外属性、图片/语音及锁定状态）。',
      inputSchema: z.object({}),
      execute: async () => ({
        count: this.workingRows.length,
        shots: this.workingRows.map((r, i) => ({
          index: i + 1,
          id: r.id,
          name: r.name,
          desc: r.desc,
          attrs: r.attrs ?? {},
          lockText: r.lockText === true,
          hasImage: Boolean(r.image),
          hasAudio: Boolean(r.audio),
        })),
      }),
    })

    tools.set_shots = tool({
      description:
        '批量写入或替换分镜列表（自动保留已锁定文案 lockText=true 的行），写入后会立即同步刷新前端分镜表。',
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
              attrs: this.normalizeShotAttrs(incoming.attrs),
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
        this.syncStoryboardRows()
        this.pushLog(`[分镜] 已写入 ${this.workingRows.length} 个分镜（更新 ${updated} 条）`)
        return { ok: true, total: this.workingRows.length, updated }
      },
    })

    tools.update_shot = tool({
      description: '修改指定序号（1-based）的单个分镜名称、画面描述或额外属性（若该行已锁定文案则跳过）。',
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
        if (attrs !== undefined) row.attrs = { ...(row.attrs ?? {}), ...this.normalizeShotAttrs(attrs) }
        this.syncStoryboardRows()
        this.pushLog(`[分镜] 已更新第 #${index} 镜「${row.name}」`)
        return { ok: true, index, shot: { name: row.name, desc: row.desc, attrs: row.attrs } }
      },
    })

    tools.delete_shot = tool({
      description: '删除指定序号（1-based）的单个分镜。',
      inputSchema: z.object({
        index: z.number().int().min(1).describe('要删除的分镜序号（从 1 开始）'),
      }),
      execute: async ({ index }) => {
        const row = this.workingRows[index - 1]
        if (!row) return { ok: false, error: `分镜 #${index} 不存在` }
        this.workingRows.splice(index - 1, 1)
        this.syncStoryboardRows()
        this.pushLog(`[分镜] 已删除第 #${index} 镜「${row.name}」`)
        return { ok: true, remaining: this.workingRows.length }
      },
    })

    const boundImageTool = this.ctx.boundTools.find(
      (t) => (t.toolKind === 'image-gen' || t.nodeKind === 'text-to-image') && t.step,
    )
    if (boundImageTool?.step) {
      const imgStep = boundImageTool.step
      tools.generate_shot_image = tool({
        description: '调用已注入的「生图」工具为指定序号（1-based）的分镜生成画面图片并自动回填到分镜表。',
        inputSchema: z.object({
          index: z.number().int().min(1).describe('分镜序号（从 1 开始）'),
          promptOverride: z.string().optional().describe('可选：覆盖本次生图提示词（留空则使用该分镜的 desc）'),
        }),
        execute: async ({ index, promptOverride }) => {
          const row = this.workingRows[index - 1]
          if (!row) return { ok: false, error: `分镜 #${index} 不存在` }
          if (row.lockImage) return { ok: false, error: `分镜 #${index} 图片已锁定` }
          const prompt = promptOverride?.trim() || row.desc.trim()
          if (!prompt) return { ok: false, error: `分镜 #${index} 缺少画面描述` }
          this.pushLog(`[生图] 正在为第 #${index} 镜「${row.name || row.id}」生成图片…`)
          try {
            const res = await this.ctx.runSubStep(imgStep, { prompt }, `${this.ctx.runId}-sbimg-${index}`)
            if (res.handled && res.outputs?.IMAGE) {
              row.image = res.outputs.IMAGE
              this.syncStoryboardRows()
              this.updateLastLog(`[生图] 第 #${index} 镜「${row.name || row.id}」出图完成`)
              return { ok: true, index, image: row.image }
            }
            return { ok: false, error: res.reason || '生图未返回有效图片' }
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) }
          }
        },
      })
    }

    const boundAudioTool = this.ctx.boundTools.find(
      (t) => (t.toolKind === 'audio-tts' || t.nodeKind === 'text-to-audio') && t.step,
    )
    if (boundAudioTool?.step) {
      const audioStep = boundAudioTool.step
      tools.generate_shot_audio = tool({
        description: '调用已注入的「生成语音」工具为指定序号（1-based）的分镜合成配音并自动回填到分镜表。',
        inputSchema: z.object({
          index: z.number().int().min(1).describe('分镜序号（从 1 开始）'),
          textOverride: z.string().optional().describe('可选：覆盖配音文本（留空则读取该分镜的字幕/旁白属性）'),
        }),
        execute: async ({ index, textOverride }) => {
          const row = this.workingRows[index - 1]
          if (!row) return { ok: false, error: `分镜 #${index} 不存在` }
          if (row.lockAudio) return { ok: false, error: `分镜 #${index} 语音已锁定` }
          const subKey = findSubtitleAttrKey(row.attrs)
          const text = textOverride?.trim() || (subKey ? (row.attrs?.[subKey] ?? '').trim() : '')
          if (!text) return { ok: false, error: `分镜 #${index} 缺少字幕/旁白文本` }
          this.pushLog(`[语音] 正在为第 #${index} 镜「${row.name || row.id}」合成语音…`)
          try {
            const res = await this.ctx.runSubStep(audioStep, { text }, `${this.ctx.runId}-sbaud-${index}`)
            const audioUrl = res.outputs?.AUDIO || Object.values(res.outputs ?? {})[0] || ''
            if (res.handled && audioUrl) {
              row.audio = audioUrl
              this.syncStoryboardRows()
              this.updateLastLog(`[语音] 第 #${index} 镜「${row.name || row.id}」语音完成`)
              return { ok: true, index, audio: row.audio }
            }
            return { ok: false, error: res.reason || '语音合成未返回有效音频' }
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) }
          }
        },
      })
    }

    return tools
  }

  protected override async buildSystemPrompt(): Promise<string> {
    const summaryBlock = this.chatOpts.summary?.trim()
      ? `<summary>\n${this.chatOpts.summary.trim()}\n</summary>`
      : ''
    const csb = this.chatOpts.canvasStoryboard
    const csbBlock = csb
      ? `<canvas_storyboard>\n${[
          `- 当前挂载在「分镜-canvas」节点（基于 Motion Canvas 2D，画布 ${csb.width}×${csb.height} @ ${csb.fps}fps，当前共 **${this.workingCanvasShots.length}** 个分镜）。`,
          '- **双轨解耦编排原则**：分镜采用 **轨道 1（字幕/语音轨 `cues[]`）+ 轨道 2（动画帧触发轨）** 双轨结构——**不是所有底层动画帧都要有字幕**，无字幕的开场/过渡/连贯动作可在任意时刻独立触发，需要和字幕卡点的动作则按字幕锚点触发；字幕一行算一条（自动编号 `s1, s2, s3...`，支持在 `cues[i].gapAfterSec` 设置句尾留白，留白期间字幕自动隐藏给无字幕过渡动画）；画布底部自动渲染字幕，画面 `code` 中不要重复绘制相同字幕文本；常规讲解/纯展示分镜设为静态（`animated: false`），关键分镜设为动画（`animated: true`）。',
          '- **精准卡点写法**：场景代码可从 `@createflow/timeline` 导入 `{ atCue, atTime, atTrigger }`（或直接使用）：`yield* atTime(0)`（无字幕开场/绝对时间触发）、`yield* atCue("s1", -0.15)`（在字幕 `s1` 开口前 0.15s 抢拍触发，负数为抢拍/正数为滞后）、无字幕连续动作直接紧跟上一 `yield*` 执行、`yield* atTrigger("t1")`（按 `triggers[]` 中 `start`/`subtitle`/`after_prev` 声明触发，且 `triggers[i].sfx` 会在同一时刻自动播放音效）。',
          '- 可调用 `get_canvas_shots` / `set_canvas_shots` / `add_canvas_shot` / `update_canvas_shot` / `delete_canvas_shot` 直接读写与修改每个分镜的 **名称 (`name`)、描述 (`desc`)、字幕 (`subtitle`)、字幕轨 (`cues`)、动画触发轨 (`triggers`)、是否动画 (`animated`)、时长 (`durationSec`)、配音 (`audio` / `lineAudios`)、音效 (`sfx` / `sfxVolume`) 与画面代码 (`code`)**；可调用 `set_canvas_bgm` 挂载背景音乐（BGM）、调用 `generate_canvas_shot_sfx` 本地生成各分镜转场/强调音效；若已连入「生成语音」工具，可调用 `generate_canvas_shot_audio` 按字幕行逐条合成配音；若已连入「Git 版本管理」工具，可调用 `git_commit_canvas` / `git_log_canvas` / `git_restore_canvas` 进行版本提交、查看历史与回滚。',
          '- 编写规范：每个分镜的画面 `code` 必须 `export default makeScene2D(function* (view) { ... })`，仅从 `@motion-canvas/2d`、`@motion-canvas/core` 与 `@createflow/timeline` 导入，画布中心为 `(0, 0)`；单轴缩放请用 `node().scale.x(...)` / `node().scale.y(...)`（不要用 `scaleX`/`scaleY`）。',
          csb.prompt?.trim() ? `### 已连入的分镜提示词\n\n${csb.prompt.trim()}` : '',
          csb.script?.trim() ? `### 已连入的原始文案\n\n${csb.script.trim()}` : '',
        ]
          .filter(Boolean)
          .join('\n\n')}\n</canvas_storyboard>`
      : ''

    if (this.systemPromptTools.length > 0) {
      const override = await super.buildSystemPrompt()
      const sb = this.chatOpts.storyboard
      const sbOverrideScript = sb?.script?.trim() ? `<script>\n${sb.script.trim()}\n</script>` : ''
      return [override, csbBlock, sbOverrideScript, summaryBlock].filter(Boolean).join('\n\n')
    }
    const base = await super.buildSystemPrompt()
    const sb = this.chatOpts.storyboard
    const sbBlock = sb
      ? `<storyboard>\n${[
          `- 当前挂载在「分镜」节点中，负责通过对话协助拆解、编辑、润色分镜表（当前共 **${this.workingRows.length}** 个分镜）。`,
          '- 可调用 `get_shots` / `set_shots` / `update_shot` / `delete_shot` 读写分镜表；若已注入生图或语音工具，可调用 `generate_shot_image` / `generate_shot_audio` 实时生成画面与配音，修改会同步到界面。',
          sb.prompt?.trim() ? `### 已连入的分镜提示词\n\n${sb.prompt.trim()}` : '',
          sb.script?.trim() ? `### 已连入的原始文案\n\n${sb.script.trim()}` : '',
        ]
          .filter(Boolean)
          .join('\n\n')}\n</storyboard>`
      : ''
    return [base, sbBlock, csbBlock, summaryBlock].filter(Boolean).join('\n\n')
  }

  protected override buildGenerateInput(): {
    messages: Array<{
      role: 'user' | 'assistant'
      content:
        | string
        | Array<{ type: 'text'; text: string } | { type: 'image'; image: string }>
    }>
  } {
    const cleanHistory = this.chatOpts.history
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
      .map((m) => ({ role: m.role, content: m.content }))

    // 若前端会话列表尚未预注入记忆消息，则作为首条 user 消息注入（绝不塞进 system prompt）
    const memoryBlock = this.buildMemoryContextBlock().trim()
    const hasMemoryInHistory = cleanHistory.some(
      (m) => m.role === 'user' && (m.content.includes('## 已注入的记忆') || m.content.includes('[记忆 · ')),
    )
    const effectiveHistory =
      memoryBlock && !hasMemoryInHistory
        ? [{ role: 'user' as const, content: memoryBlock }, ...cleanHistory]
        : cleanHistory

    const atts = this.chatOpts.attachments ?? []
    const textAttachments = atts
      .filter((a) => a.kind !== 'image')
      .map((a) =>
        a.textContent
          ? `[附件：${a.name}]\n\`\`\`\n${a.textContent.slice(0, 12_000)}\n\`\`\``
          : `[附件：${a.name}]`,
      )
    const imageAttachments = atts.filter((a) => a.kind === 'image' && a.dataUrl)
    const wiredImages = (this.ctx.userImages ?? []).filter((i) => i.image.trim())
    const combinedText = [this.ctx.userPrompt, ...textAttachments].filter(Boolean).join('\n\n')

    if (imageAttachments.length > 0 || wiredImages.length > 0) {
      return {
        messages: [
          ...effectiveHistory,
          {
            role: 'user',
            content: [
              { type: 'text', text: combinedText || '请查看附带的图片' },
              ...imageAttachments.map((img) => ({
                type: 'image' as const,
                image: img.dataUrl!,
              })),
              ...wiredImages.map((img) => ({
                type: 'image' as const,
                image: img.image,
              })),
            ],
          },
        ],
      }
    }

    return {
      messages: [...effectiveHistory, { role: 'user', content: combinedText }],
    }
  }

  /**
   * 为对话智能体提供 ACP 多轮工具调用循环（直接复用父类 ReactAgentRunner.runAcpToolLoop）。
   */
  public async executeWithAcp(
    invokeAcpPrompt: (prompt: string) => Promise<{ text: string; commandLabel: string }>,
    abortSignal?: AbortSignal,
  ): Promise<{ reply: string }> {
    const historyLines = this.chatOpts.history
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
      .slice(-12)
      .map((m) => `${m.role === 'user' ? '用户' : '助手'}：${m.content}`)
      .join('\n')

    const textAttachments = (this.chatOpts.attachments ?? [])
      .filter((a) => a.kind !== 'image' && a.textContent)
      .map((a) => `[附件：${a.name}]\n${String(a.textContent).slice(0, 12_000)}`)
      .join('\n\n')

    const { text } = await this.runAcpToolLoop(invokeAcpPrompt, {
      abortSignal,
      historyLines,
      textAttachments,
      stopOnQuestionCard: () => Boolean(this.questionCard),
    })

    if (this.questionCard) {
      return { reply: text }
    }
    return { reply: this.appendMissingGeneratedImages(text) }
  }
}

export async function compactChatHistory(opts: {
  model: AiSdkModel
  previousSummary?: string
  messages: ChatTurnMessage[]
}): Promise<{ summary: string; keptMessages: ChatTurnMessage[]; compressedCount: number }> {
  const valid = opts.messages.filter(
    (m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim(),
  )
  if (valid.length === 0) {
    return { summary: opts.previousSummary?.trim() ?? '', keptMessages: [], compressedCount: 0 }
  }

  // Match Pi's default `keepRecentTokens = 20000`: walk backwards from the end and keep recent messages up to 20k tokens.
  const keepRecentTokens = 20_000
  let accTokens = 0
  let cutIndex = valid.length
  for (let i = valid.length - 1; i >= 0; i--) {
    const est = Math.ceil(valid[i].content.length / 4)
    if (accTokens + est > keepRecentTokens) break
    accTokens += est
    cutIndex = i
  }
  // When user manually compacts a short conversation (everything fits in keepRecentTokens), summarize all.
  const toCompress = cutIndex > 0 ? valid.slice(0, cutIndex) : valid
  const keptMessages = cutIndex > 0 ? valid.slice(cutIndex) : []

  const transcript = toCompress
    .map((m) => `${m.role === 'user' ? '用户' : '智能体'}：${m.content}`)
    .join('\n\n')

  const promptParts = [
    opts.previousSummary?.trim() ? `【已有历史摘要】\n${opts.previousSummary.trim()}` : '',
    `【待压缩的对话记录（共 ${toCompress.length} 条）】\n${transcript}`,
    '请将以上对话压缩为一份精炼、结构化的中文 Markdown 摘要（保留关键目标、已达成的结论、重要参数/文件路径、未完成事项与用户偏好，去除寒暄与冗余过程，控制在 600 字以内）。',
  ].filter(Boolean)

  const res = await piCompleteText({
    bundle: opts.model,
    system: '你是专业的对话上下文压缩助手，擅长提炼关键信息并保持准确无遗漏。',
    prompt: promptParts.join('\n\n'),
    temperature: 0.2,
    maxTokens: 1200,
  })

  return {
    summary: res.text.trim(),
    keptMessages,
    compressedCount: toCompress.length,
  }
}

// ---------------------------------------------------------------------------
