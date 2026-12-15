import { z } from 'zod'
import {
  formatCompactGoalTree,
  getGoalTreeNode,
  listGoalTreeNodes,
} from './goalTaskTree'
import { generateSynthSfx } from '../runners/audioSynthRunner'
import { exportCardsAsImages, exportCardsAsVideos } from '../runners/cardExportRunner'
import { gitCommitCanvas, gitLogRepo, gitRestoreCanvas } from '../runners/gitRunner'
import { renderMotionCanvasHtmlToMp4 } from '../runners/headlessVideoRenderer'
import {
  bundleMotionCanvasHtml,
  compileMotionCanvasScene,
  type MotionCanvasSceneInput,
} from '../runners/motionCanvasRunner'
import { resolveCachedMediaLocalPath } from '../storage/mediaCache'
import {
  buildPiSystemPrompt,
  piCompleteText,
  piTool as tool,
  type PiToolDef as Tool,
} from './piRuntime'
import { ReactAgentRunner } from './ReactAgentRunner'
import type { StoryboardShotRecord } from './StoryboardAgent'
import type { CardListWorkspaceData } from '../../src/types/cardList'
import type {
  DirectorAudioClip,
  DirectorCameraClip,
  DirectorMotionActionType,
  DirectorSubtitleClip,
  DirectorTimelineData,
  DirectorTrackDef,
  DirectorTrackKind,
  SchemaCardSummary,
} from '../../src/types/directorTimeline'
import {
  findNextFreeStart,
  frameToMs,
  msToFrame,
  parseDirectorTimeline,
} from '../../src/utils/directorTimeline'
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
  shotType?: 'canvas' | 'image' | 'video' | 'html'
  mediaUrl?: string
  imageEffect?: 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right'
  keepAudio?: boolean
  trimStartSec?: number
  trimEndSec?: number
  htmlCode?: string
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
  truncateToUserTurns?: number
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
    masterVolume?: number
    bgmVolume?: number
    sfxVolume?: number
    script?: string
    prompt?: string
  }
  cardList?: {
    data: CardListWorkspaceData
    script?: string
    prompt?: string
  }
  directorTimeline?: {
    data: DirectorTimelineData
    cards: SchemaCardSummary[]
    cardPanMap?: Record<string, { panX: number; panY: number }>
    script?: string
  }
  /** 「质量判断」模式上下文：完整两层评分标准、Python 脚本与最近评分结果 */
  qualityJudgeMode?: {
    passThreshold: number
    /** 为 true 时锁定评分项，不向智能体暴露修改/删除评分项与及格线的工具 */
    criteriaLocked?: boolean
    /** 全局 Jev 模型配置（来自设置 → Jev） */
    jevConfig?: {
      endpoint?: string
      model?: string
      apiKeyEnv?: string
    }
    /** 评分表历史版本（参考提示词优化） */
    versions?: Array<{
      id: string
      desc: string
      criteria: Array<Record<string, unknown>>
      passThreshold: number
      at: number
    }>
    criteria: Array<{
      id: string
      label: string
      evaluator: string
      judgeType?: string
      instructions?: string
      maxScore?: number
      minScore?: number
      levels?: string[]
      options?: Array<{ key: string; description: string }>
      passOptions?: string[]
      pythonCode?: string
      jevModel?: string
      aiPreReview?: boolean
      weight?: number
      required?: boolean
      children?: Array<{
        id: string
        label: string
        judgeType?: string
        instructions?: string
        maxScore?: number
        minScore?: number
        levels?: string[]
        options?: Array<{ key: string; description: string }>
        passOptions?: string[]
        weight?: number
        required?: boolean
      }>
    }>
    lastResult?: unknown
    pendingReviewCount?: number
  }
  /** 「提示词调优」模式上下文：所连子智能体及其当前内置记忆 */
  tunerMode?: {
    versions?: Record<string, Array<{ id: string; desc: string; prompt: string; at: number }>>
    targets: Array<{
      nodeId: string
      title: string
      kind: string
      builtinMemory: string
    }>
  }
  goalMode?: {
    goalText: string
    runningNodes?: Array<{
      id: string
      title: string
      kind: string
    }>
    canvasNodes: Array<{
      id: string
      kind: string
      title: string
      state: string
      summary: string
      tableName?: string
      detail?: string
    }>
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
  private workingCardList: CardListWorkspaceData | null = null
  private workingDirectorTimeline: DirectorTimelineData | null = null
  private questionCard: AgentQuestionCard | null = null

  constructor(ctx: ReactAgentContext, chatOpts: ChatAgentOptions) {
    super(ctx)
    this.chatOpts = chatOpts
    this.workingRows = (chatOpts.storyboard?.items ?? []).map((r) => ({
      ...r,
      attrs: { ...(r.attrs ?? {}) },
    }))
    this.workingCanvasShots = (chatOpts.canvasStoryboard?.items ?? []).map((s) => ({ ...s }))
    if (chatOpts.cardList?.data) {
      this.workingCardList = {
        name: chatOpts.cardList.data.name || '3D 信息图卡片集',
        chapters: (chatOpts.cardList.data.chapters ?? []).map((c) => ({ ...c })),
        cards: (chatOpts.cardList.data.cards ?? []).map((c) => ({ ...c })),
      }
    }
    if (chatOpts.directorTimeline?.data) {
      this.workingDirectorTimeline = parseDirectorTimeline(chatOpts.directorTimeline.data)
    }
  }

  private syncCanvasShots() {
    this.emitWidgetSync(this.ctx.step.id, 'items', JSON.stringify(this.workingCanvasShots))
  }

  private syncCardList() {
    if (!this.workingCardList) return
    this.emitWidgetSync(this.ctx.step.id, 'cardListJson', JSON.stringify(this.workingCardList))
  }

  private syncDirectorTimeline() {
    if (!this.workingDirectorTimeline) return
    this.emitWidgetSync(this.ctx.step.id, 'timelineJson', JSON.stringify(this.workingDirectorTimeline))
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
      truncateToUserTurns: this.chatOpts.truncateToUserTurns,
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

    if (this.chatOpts.cardList && this.workingCardList) {
      tools.list_cards = tool({
        description: '查看当前卡片列表中的所有章节与卡片概要信息（ID、章节、上下盒子、类型、标题、结论、锁定状态）。',
        inputSchema: z.object({}),
        execute: async () => {
          const cur = this.workingCardList!
          return {
            name: cur.name,
            chapters: cur.chapters,
            cards: cur.cards.map((c, idx) => ({
              index: idx + 1,
              id: c.id,
              chapterId: c.chapterId,
              position: c.position,
              kind: c.kind,
              title: c.title,
              conclusion: c.conclusion || '',
              locked: Boolean(c.locked),
              hasCode: c.kind === 'web' ? Boolean(c.motionCanvasCode?.trim()) : Boolean(c.css3dHtml?.trim()),
              hasHtmlUrl: Boolean(c.htmlUrl),
            })),
          }
        },
      })

      tools.set_chapters = tool({
        description: '设置或更新章节列表（每个章节对应 3D 信息图时间轴上的一个节点，可包含上盒子与下盒子）。',
        inputSchema: z.object({
          name: z.string().optional().describe('整组信息图名称'),
          chapters: z.array(
            z.object({
              id: z.string().describe('章节唯一 ID，如 ch-1'),
              shortLabel: z.string().describe('顶部导航栏短标签，如 01 内存布局'),
              title: z.string().describe('章节完整标题'),
              gapGrids: z.number().optional().describe('与上一章的网格间距，默认 4'),
            }),
          ),
        }),
        execute: async ({ name, chapters }) => {
          const cur = this.workingCardList!
          if (name?.trim()) cur.name = name.trim()
          if (chapters.length > 0) {
            cur.chapters = chapters.map((c, idx) => ({
              id: c.id.trim() || `ch-${idx + 1}`,
              shortLabel: c.shortLabel.trim() || c.title.trim(),
              title: c.title.trim() || c.shortLabel.trim(),
              gapGrids: typeof c.gapGrids === 'number' ? c.gapGrids : idx === 0 ? 0 : 4,
            }))
          }
          this.syncCardList()
          return { ok: true, chapterCount: cur.chapters.length, chapters: cur.chapters }
        },
      })

      tools.upsert_card = tool({
        description:
          '新增或按 id 更新一张卡片。网页卡（kind="web"）请提供标准 Motion Canvas 2D 源码 motionCanvasCode，系统会自动编译校验并打包为可循环播放 HTML；3D 卡（kind="3d"）请提供 Three.js 场景脚本 threeCode（已自动注入 THREE、scene、camera、width、height 及三点摄影棚灯光，返回可选的 (t, dt) => void 动效函数）。',
        inputSchema: z.object({
          id: z.string().optional().describe('卡片唯一 ID；传已有 ID 为更新，不传或新 ID 为新增'),
          chapterId: z.string().describe('所属章节 ID（需在 chapters 中存在）'),
          position: z.enum(['top', 'bottom']).default('top').describe('放在该章的上盒子 top 还是下盒子 bottom'),
          kind: z.enum(['web', '3d']).describe('web=Motion Canvas 2D 网页卡；3d=Three.js 3D 立体卡'),
          title: z.string().optional().describe('可选：卡片内部名称（仅用于列表与时间轴识别；卡片无上区，无需生成上区标题或 HTML，留空会自动取下区摘要）'),
          conclusion: z.string().optional().describe('卡片下方文字区内容（高度 30px，建议简洁一句话，支持纯文本或轻量 HTML）'),
          motionCanvasCode: z.string().optional().describe('当 kind="web" 时：完整 Motion Canvas 2D 代码'),
          durationSec: z.number().optional().describe('当 kind="web" 时：循环时长（秒），默认 4'),
          darkFrame: z.boolean().optional().describe('当 kind="web" 时：是否深色外壳，默认 false（默认背景色与盒子一致）'),
          threeCode: z.string().optional().describe('当 kind="3d" 时：Three.js 场景代码（无需 import，直接操作 THREE/scene/camera，可 return (t, dt) => {}）'),
        }),
        execute: async (input) => {
          const cur = this.workingCardList!
          const id = (input.id || `card-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`).trim()
          const existingIdx = cur.cards.findIndex((c) => c.id === id)
          if (existingIdx >= 0 && cur.cards[existingIdx]!.locked) {
            return { ok: false, error: `卡片「${cur.cards[existingIdx]!.title}」已锁定，跳过修改。` }
          }

          if (!cur.chapters.some((ch) => ch.id === input.chapterId)) {
            cur.chapters.push({
              id: input.chapterId,
              shortLabel: input.chapterId,
              title: input.chapterId,
              gapGrids: cur.chapters.length === 0 ? 0 : 4,
            })
          }

          if (input.kind === '3d' && input.threeCode?.trim()) {
            try {
              const cleaned = input.threeCode
                .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
                .trim()
              new Function('THREE', 'scene', 'camera', 'width', 'height', cleaned)
            } catch (err) {
              return {
                ok: false,
                error: `Three.js 代码语法错误，请修复后重试：${err instanceof Error ? err.message : String(err)}`,
              }
            }
          }

          const prev = existingIdx >= 0 ? cur.cards[existingIdx]! : null
          const resolvedTitle =
            (input.title ?? '').trim() ||
            prev?.title ||
            (input.conclusion ?? '').replace(/<[^>]+>/g, '').trim().slice(0, 32) ||
            id

          let htmlUrl = existingIdx >= 0 ? cur.cards[existingIdx]!.htmlUrl || '' : ''
          if (input.kind === 'web' && input.motionCanvasCode?.trim()) {
            try {
              await compileMotionCanvasScene(input.motionCanvasCode)
            } catch (err) {
              return {
                ok: false,
                error: `Motion Canvas 代码编译失败，请修复后重试：${err instanceof Error ? err.message : String(err)}`,
              }
            }
            const bundled = await bundleMotionCanvasHtml({
              title: resolvedTitle,
              width: 1280,
              height: 720,
              fps: 30,
              cardMode: true,
              scenes: [
                {
                  id,
                  name: resolvedTitle,
                  shotType: 'canvas',
                  code: input.motionCanvasCode,
                  durationSec: input.durationSec || 4,
                },
              ],
            })
            htmlUrl = bundled.url
          }

          const nextCard = {
            id,
            chapterId: input.chapterId,
            position: input.position,
            kind: input.kind,
            title: resolvedTitle,
            conclusion: input.conclusion ?? prev?.conclusion ?? '',
            motionCanvasCode: input.motionCanvasCode ?? prev?.motionCanvasCode ?? '',
            durationSec: input.durationSec ?? prev?.durationSec ?? 4,
            darkFrame: input.darkFrame ?? prev?.darkFrame ?? false,
            htmlUrl,
            threeCode: input.threeCode ?? prev?.threeCode ?? '',
            locked: prev?.locked ?? false,
          }

          if (existingIdx >= 0) {
            cur.cards[existingIdx] = nextCard
          } else {
            cur.cards.push(nextCard)
          }
          this.syncCardList()
          return {
            ok: true,
            id: nextCard.id,
            kind: nextCard.kind,
            htmlUrl: nextCard.htmlUrl || undefined,
            totalCards: cur.cards.length,
          }
        },
      })

      tools.delete_card = tool({
        description: '按卡片 id 删除未锁定的卡片。',
        inputSchema: z.object({
          id: z.string().describe('要删除的卡片 ID'),
        }),
        execute: async ({ id }) => {
          const cur = this.workingCardList!
          const idx = cur.cards.findIndex((c) => c.id === id)
          if (idx < 0) return { ok: false, error: `未找到卡片：${id}` }
          if (cur.cards[idx]!.locked) return { ok: false, error: '该卡片已锁定，无法删除' }
          cur.cards.splice(idx, 1)
          this.syncCardList()
          return { ok: true, totalCards: cur.cards.length }
        },
      })

      tools.get_card_code = tool({
        description: '读取指定卡片带行号的完整源码（便于查看结构并配合 annotate_card_animations 在源码中标注动效）。',
        inputSchema: z.object({
          cardId: z.string().describe('卡片 ID'),
        }),
        execute: async ({ cardId }) => {
          const cur = this.workingCardList!
          const card = cur.cards.find((c) => c.id === cardId)
          if (!card) return { ok: false, error: `未找到卡片：${cardId}` }
          const rawCode = card.kind === '3d' ? card.threeCode || '' : card.motionCanvasCode || ''
          const numbered = rawCode
            .split(/\r?\n/)
            .map((line, i) => `${i + 1}: ${line}`)
            .join('\n')
          return {
            ok: true,
            cardId: card.id,
            title: card.title,
            kind: card.kind,
            lineCount: rawCode ? rawCode.split(/\r?\n/).length : 0,
            code: numbered,
          }
        },
      })

      tools.annotate_card_animations = tool({
        description:
          '在指定卡片源码的动画执行语句上方插入标准动效标注注释（// @anim <层级> <名称> [开始s+时长s]），不改动原有代码逻辑。注意：对于 Three.js 3D 卡，请把 @anim 标注放在 return (t, dt) => { ... } 内部各独立动画语句上方（不要标在静态创建 Mesh 处），这样编排某一个动效时就能单独播放该动效而不影响其他动效；对于 Motion Canvas 网页卡，放在对应 yield* 语句上方。',
        inputSchema: z.object({
          cardId: z.string().describe('目标卡片 ID'),
          replaceExisting: z
            .boolean()
            .default(true)
            .describe('是否先清除源码中已有的 // @anim 标注行（默认 true，避免重复标注）'),
          annotations: z
            .array(
              z.object({
                line: z.number().int().min(1).describe('1-based 目标代码行号（标注将插入到该行正上方）'),
                level: z
                  .string()
                  .default('1')
                  .describe('层级编号，如 "1"、"1.1"、"1.2"、"2"、"2.1"（对应动效树 4~5 级）'),
                label: z.string().min(1).describe('动效名称，简洁明了，如 "底座展开"、"柱体拔起"'),
                startSec: z.number().min(0).optional().describe('可选：该动效在卡片内的起始时间（秒）'),
                durationSec: z.number().positive().optional().describe('可选：该动效持续时长（秒）'),
              }),
            )
            .min(1)
            .describe('要插入的动效标注列表'),
        }),
        execute: async ({ cardId, replaceExisting, annotations }) => {
          const cur = this.workingCardList!
          const card = cur.cards.find((c) => c.id === cardId)
          if (!card) return { ok: false, error: `未找到卡片：${cardId}` }
          if (card.locked) return { ok: false, error: `卡片「${card.title}」已锁定，无法标注` }

          const rawCode = card.kind === '3d' ? card.threeCode || '' : card.motionCanvasCode || ''
          if (!rawCode.trim()) return { ok: false, error: '该卡片暂无源码可标注' }

          const origLines = rawCode.split(/\r?\n/)
          // 按行号映射要插入的标注（保留原始行号对应关系，即使需要清除旧 @anim 行也准确）
          const insertMap = new Map<number, string[]>()
          for (const ann of annotations) {
            const lineIdx = Math.max(0, Math.min(origLines.length - 1, ann.line - 1))
            const indent = (origLines[lineIdx]?.match(/^(\s*)/)?.[1]) ?? ''
            const levelPart = (ann.level || '1').trim()
            const timePart =
              typeof ann.startSec === 'number' && typeof ann.durationSec === 'number'
                ? ` [${Number(ann.startSec.toFixed(2))}s+${Number(ann.durationSec.toFixed(2))}s]`
                : ''
            const commentLine = `${indent}// @anim ${levelPart} ${ann.label.trim()}${timePart}`
            const bucket = insertMap.get(lineIdx) ?? []
            bucket.push(commentLine)
            insertMap.set(lineIdx, bucket)
          }

          const outLines: string[] = []
          for (let i = 0; i < origLines.length; i++) {
            const toInsert = insertMap.get(i)
            if (toInsert) outLines.push(...toInsert)
            const curLine = origLines[i]!
            if (replaceExisting && /^\s*\/\/\s*@anim\b/i.test(curLine)) {
              continue
            }
            outLines.push(curLine)
          }
          const nextCode = outLines.join('\n')

          if (card.kind === '3d') {
            card.threeCode = nextCode
          } else {
            card.motionCanvasCode = nextCode
          }
          this.syncCardList()
          return {
            ok: true,
            cardId: card.id,
            annotatedCount: annotations.length,
          }
        },
      })

      const resolveTargetCards = (cardIds?: string[], chapterId?: string) => {
        const cur = this.workingCardList!
        if (Array.isArray(cardIds) && cardIds.length > 0) {
          const wanted = new Set(cardIds.map((id) => id.trim()).filter(Boolean))
          const matched = cur.cards.filter((c) => wanted.has(c.id))
          const missing = [...wanted].filter((id) => !cur.cards.some((c) => c.id === id))
          return { cards: matched, missing }
        }
        if (chapterId?.trim()) {
          const chId = chapterId.trim()
          return { cards: cur.cards.filter((c) => c.chapterId === chId), missing: [] as string[] }
        }
        return { cards: [...cur.cards], missing: [] as string[] }
      }

      tools.export_cards_images = tool({
        description:
          '批量导出多张卡片的静态预览图片（PNG），支持 Motion Canvas 网页卡与 Three.js 3D 卡。导出的图片统一保存到素材目录，返回每张卡片的 imageUrl（/api/media/...）、localPath 与宽高，可供视觉质检或后续流程使用。',
        inputSchema: z.object({
          cardIds: z
            .array(z.string())
            .optional()
            .describe('要导出的卡片 ID 列表；不传或为空时默认导出当前全部卡片（或按 chapterId 筛选）'),
          chapterId: z.string().optional().describe('可选：仅导出指定章节下的卡片（未传 cardIds 时生效）'),
          captureAtSec: z
            .number()
            .min(0)
            .optional()
            .describe('可选：截取动画的第几秒画面；不传时默认取动画中后段（网页卡 65% 处，3D 卡 2.8s）以避开初始入场空白'),
          width: z.number().int().min(320).max(1920).optional().describe('输出图片宽度，默认 1280'),
          height: z.number().int().min(180).max(1080).optional().describe('输出图片高度，默认 720'),
        }),
        execute: async ({ cardIds, chapterId, captureAtSec, width, height }) => {
          const { cards, missing } = resolveTargetCards(cardIds, chapterId)
          if (cards.length === 0) {
            return {
              ok: false,
              error: missing.length > 0 ? `未找到指定卡片：${missing.join(', ')}` : '当前没有可导出的卡片',
            }
          }
          const host = process.env.CREATEFLOW_HOST || '127.0.0.1'
          const port = Number(process.env.CREATEFLOW_PORT || 8188)
          const serverOrigin = `http://${host}:${port}`
          this.pushLog(`[导出卡片图片] 准备导出 ${cards.length} 张卡片预览图…`)
          try {
            const items = await exportCardsAsImages({
              cards,
              serverOrigin,
              nodeTitle: this.ctx.step.title || '卡片列表',
              width,
              height,
              captureAtSec,
              signal: this.ctx.abortSignal,
              onProgress: (msg) => this.updateLastLog(`[导出卡片图片] ${msg}`),
            })
            const exportedCount = items.filter((it) => it.ok).length
            const failedCount = items.length - exportedCount
            this.updateLastLog(
              `[导出卡片图片] 完成：成功 ${exportedCount} 张${failedCount > 0 ? `，失败 ${failedCount} 张` : ''}`,
            )
            return {
              ok: exportedCount > 0,
              exportedCount,
              failedCount,
              ...(missing.length > 0 ? { missingCardIds: missing } : {}),
              items,
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            this.updateLastLog(`[导出卡片图片] 导出失败：${msg}`)
            return { ok: false, error: msg }
          }
        },
      })

      tools.export_cards_videos = tool({
        description:
          '批量导出多张卡片的预览视频（MP4），支持 Motion Canvas 网页卡与 Three.js 3D 卡。导出的视频统一保存到素材目录，返回每张卡片的 videoUrl（/api/media/...）、localPath、时长与帧数，可供读视频或质检工具查看动效。',
        inputSchema: z.object({
          cardIds: z
            .array(z.string())
            .optional()
            .describe('要导出的卡片 ID 列表；不传或为空时默认导出当前全部卡片（或按 chapterId 筛选）'),
          chapterId: z.string().optional().describe('可选：仅导出指定章节下的卡片（未传 cardIds 时生效）'),
          fps: z.number().int().min(10).max(60).optional().describe('输出视频帧率，默认 30'),
          durationSec: z
            .number()
            .min(0.5)
            .max(30)
            .optional()
            .describe('可选：覆盖每张卡片的录制时长（秒）；不传时网页卡沿用卡片 durationSec（默认 4s），3D 卡默认 4.5s'),
          width: z.number().int().min(320).max(1920).optional().describe('输出视频宽度，默认 1280'),
          height: z.number().int().min(180).max(1080).optional().describe('输出视频高度，默认 720'),
        }),
        execute: async ({ cardIds, chapterId, fps, durationSec, width, height }) => {
          const { cards, missing } = resolveTargetCards(cardIds, chapterId)
          if (cards.length === 0) {
            return {
              ok: false,
              error: missing.length > 0 ? `未找到指定卡片：${missing.join(', ')}` : '当前没有可导出的卡片',
            }
          }
          const host = process.env.CREATEFLOW_HOST || '127.0.0.1'
          const port = Number(process.env.CREATEFLOW_PORT || 8188)
          const serverOrigin = `http://${host}:${port}`
          this.pushLog(`[导出卡片视频] 准备导出 ${cards.length} 张卡片预览视频…`)
          try {
            const items = await exportCardsAsVideos({
              cards,
              serverOrigin,
              nodeTitle: this.ctx.step.title || '卡片列表',
              width,
              height,
              fps,
              durationSec,
              signal: this.ctx.abortSignal,
              onProgress: (msg) => this.updateLastLog(`[导出卡片视频] ${msg}`),
            })
            const exportedCount = items.filter((it) => it.ok).length
            const failedCount = items.length - exportedCount
            this.updateLastLog(
              `[导出卡片视频] 完成：成功 ${exportedCount} 张${failedCount > 0 ? `，失败 ${failedCount} 张` : ''}`,
            )
            return {
              ok: exportedCount > 0,
              exportedCount,
              failedCount,
              ...(missing.length > 0 ? { missingCardIds: missing } : {}),
              items,
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            this.updateLastLog(`[导出卡片视频] 导出失败：${msg}`)
            return { ok: false, error: msg }
          }
        },
      })
    }

    if (this.chatOpts.directorTimeline && this.workingDirectorTimeline) {
      const cardsInfo = this.chatOpts.directorTimeline.cards || []
      const panMap = this.chatOpts.directorTimeline.cardPanMap || {}

      const ensureTrack = (kind: DirectorTrackKind, preferredTrackId?: string): string => {
        const cur = this.workingDirectorTimeline!
        if (preferredTrackId && cur.tracks.some((t) => t.id === preferredTrackId && t.kind === kind)) {
          return preferredTrackId
        }
        const existing = cur.tracks.find((t) => t.kind === kind && !t.locked)
        if (existing) return existing.id
        const count = cur.tracks.filter((t) => t.kind === kind).length
        const labelMap: Record<DirectorTrackKind, string> = {
          camera: '镜头',
          effect: '动效',
          subtitle: '字幕',
          voice: '音效',
          bgm: 'BGM',
        }
        const newTrk: DirectorTrackDef = {
          id: `trk-${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`,
          kind,
          name: `${labelMap[kind]} ${count + 1}`,
        }
        cur.tracks.push(newTrk)
        return newTrk.id
      }

      tools.get_director_state = tool({
        description:
          '查看当前「3D 镜头编排」的轨道列表、已有片段（含起始帧与持续帧），以及所有可编排卡片和它们的子动效列表。',
        inputSchema: z.object({}),
        execute: async () => {
          const cur = this.workingDirectorTimeline!
          const fps = cur.fps || 30
          return {
            fps,
            aspectRatio: cur.aspectRatio,
            tracks: cur.tracks,
            cameraAndEffectClips: cur.cameraClips.map((c) => ({
              id: c.id,
              trackId: c.trackId,
              actionType: c.actionType || 'camera',
              label: c.label,
              targetCellId: c.targetCellId,
              animKey: c.animKey,
              startFrame: msToFrame(c.startMs, fps),
              durationFrames: msToFrame(c.durationMs, fps),
              tiltX: c.tiltX,
              userScale: c.userScale,
            })),
            subtitleClips: cur.subtitleClips.map((s) => ({
              id: s.id,
              trackId: s.trackId,
              text: s.text,
              startFrame: msToFrame(s.startMs, fps),
              durationFrames: msToFrame(s.durationMs, fps),
            })),
            audioClips: cur.audioClips.map((a) => ({
              id: a.id,
              trackId: a.trackId,
              track: a.track,
              label: a.label,
              startFrame: msToFrame(a.startMs, fps),
              durationFrames: msToFrame(a.durationMs, fps),
              volume: a.volume,
            })),
            availableCards: cardsInfo.map((c) => ({
              id: c.id,
              title: c.title,
              kind: c.kind,
              chapterTitle: c.chapterTitle,
              position: c.position,
              durationFrames: msToFrame(c.durationMs, fps),
              subAnims: c.subAnims,
            })),
          }
        },
      })

      tools.manage_director_track = tool({
        description: '新增、重命名、静音或删除轨道（5 种轨道类型：camera 镜头 / effect 动效 / subtitle 字幕 / voice 音效 / bgm 背景音乐）。',
        inputSchema: z.object({
          action: z.enum(['add', 'rename', 'mute', 'delete']),
          kind: z.enum(['camera', 'effect', 'subtitle', 'voice', 'bgm']).optional().describe('action="add" 时必填'),
          trackId: z.string().optional().describe('rename/mute/delete 时必填'),
          name: z.string().optional().describe('轨道名称'),
          muted: z.boolean().optional().describe('action="mute" 时指定是否静音/隐藏'),
        }),
        execute: async (input) => {
          const cur = this.workingDirectorTimeline!
          if (input.action === 'add') {
            const kind = input.kind || 'effect'
            const count = cur.tracks.filter((t) => t.kind === kind).length
            const trk: DirectorTrackDef = {
              id: `trk-${kind}-${Date.now().toString(36)}`,
              kind,
              name: input.name?.trim() || `${kind} ${count + 1}`,
            }
            cur.tracks.push(trk)
            this.syncDirectorTimeline()
            return { ok: true, track: trk }
          }
          const idx = cur.tracks.findIndex((t) => t.id === input.trackId)
          if (idx < 0) return { ok: false, error: `未找到轨道：${input.trackId}` }
          if (input.action === 'rename' && input.name?.trim()) {
            cur.tracks[idx]!.name = input.name.trim()
          } else if (input.action === 'mute') {
            cur.tracks[idx]!.muted = input.muted ?? !cur.tracks[idx]!.muted
          } else if (input.action === 'delete') {
            if (cur.tracks.length <= 1) return { ok: false, error: '至少保留一条轨道' }
            const [removed] = cur.tracks.splice(idx, 1)
            cur.cameraClips = cur.cameraClips.filter((c) => c.trackId !== removed!.id)
            cur.subtitleClips = cur.subtitleClips.filter((c) => c.trackId !== removed!.id)
            cur.audioClips = cur.audioClips.filter((c) => c.trackId !== removed!.id)
          }
          this.syncDirectorTimeline()
          return { ok: true, tracks: cur.tracks }
        },
      })

      tools.upsert_director_clip = tool({
        description:
          '新增或更新一个镜头/动效/字幕片段（按帧编排，自动防同轨重叠）。镜头块（actionType="camera"）放 camera 轨，动效块（stand / enter-2d / exit-2d / card-anim）放 effect 轨，字幕放 subtitle 轨。',
        inputSchema: z.object({
          id: z.string().optional().describe('传已有 ID 为更新，不传为新增'),
          clipKind: z.enum(['motion', 'subtitle']).default('motion').describe('motion=镜头或动效块；subtitle=字幕块'),
          trackId: z.string().optional().describe('目标轨道 ID，不传自动匹配对应类型的第一条可用轨道'),
          actionType: z
            .enum(['camera', 'stand', 'enter-2d', 'exit-2d', 'card-anim'])
            .optional()
            .describe('clipKind="motion" 时必填：camera=移到居中/运镜，stand=立起，enter-2d=进2D，exit-2d=回3D，card-anim=卡片内部动效'),
          targetCellId: z.string().optional().describe('目标卡片 ID，或 "overview" 全景'),
          animKey: z.string().optional().describe('actionType="card-anim" 时：填子动效 level（如 "4.1"）或名称，填 "*" 表示整卡完整动效'),
          label: z.string().optional().describe('片段显示名称或字幕内容'),
          startFrame: z.number().int().min(0).describe('起始帧（0-based）'),
          durationFrames: z.number().int().min(1).describe('持续帧数（块宽 = 过渡或播放时长）'),
          tiltX: z.number().min(0).max(50).optional().describe('镜头倾角 0~50°'),
          userScale: z.number().min(0.1).max(3).optional().describe('镜头缩放 0.1~3.0'),
          easing: z.enum(['easeInOutCubic', 'easeOutExpo', 'easeInOutQuart', 'linear']).optional(),
          animOffsetFrames: z.number().int().min(0).optional().describe('card-anim 起始偏移帧'),
          animSourceDurationFrames: z.number().int().min(1).optional().describe('card-anim 原始动效帧数，用于拉长变慢'),
        }),
        execute: async (input) => {
          const cur = this.workingDirectorTimeline!
          const fps = cur.fps || 30
          const durationMs = frameToMs(input.durationFrames, fps)
          const desiredStartMs = frameToMs(input.startFrame, fps)

          if (input.clipKind === 'subtitle') {
            const trkId = ensureTrack('subtitle', input.trackId)
            const id = input.id || `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`
            const others = cur.subtitleClips.filter((c) => c.id !== id && c.trackId === trkId)
            const startMs = findNextFreeStart(others, desiredStartMs, durationMs, fps)
            const clip: DirectorSubtitleClip = {
              id,
              trackId: trkId,
              text: (input.label || '').trim() || '字幕',
              startMs,
              durationMs,
            }
            const idx = cur.subtitleClips.findIndex((c) => c.id === id)
            if (idx >= 0) cur.subtitleClips[idx] = clip
            else cur.subtitleClips.push(clip)
            this.syncDirectorTimeline()
            return { ok: true, id: clip.id, startFrame: msToFrame(startMs, fps), durationFrames: input.durationFrames }
          }

          const actionType: DirectorMotionActionType = input.actionType || 'camera'
          const trkKind: DirectorTrackKind = actionType === 'camera' ? 'camera' : 'effect'
          const trkId = ensureTrack(trkKind, input.trackId)
          const id = input.id || `cam-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`
          const others = cur.cameraClips.filter((c) => c.id !== id && c.trackId === trkId)
          const startMs = findNextFreeStart(others, desiredStartMs, durationMs, fps)
          const cellId = input.targetCellId || (actionType === 'exit-2d' ? 'overview' : cardsInfo[0]?.id || 'overview')
          const pan = cellId !== 'overview' && cellId !== 'custom' ? panMap[cellId] ?? { panX: 0, panY: 0 } : { panX: 0, panY: 0 }
          const clip: DirectorCameraClip = {
            id,
            trackId: trkId,
            actionType,
            label: input.label?.trim() || (actionType === 'camera' ? '移到居中' : actionType),
            startMs,
            durationMs,
            easing: input.easing || 'easeInOutCubic',
            targetCellId: cellId,
            panX: pan.panX,
            panY: pan.panY,
            userScale: input.userScale ?? (cellId === 'overview' ? 0.68 : 1.35),
            tiltX: input.tiltX ?? (cellId === 'overview' ? 32 : 26),
            tiltY: 0,
            animKey: actionType === 'card-anim' ? input.animKey || '*' : undefined,
            animSourceDurationMs:
              actionType === 'card-anim'
                ? frameToMs(input.animSourceDurationFrames ?? input.durationFrames, fps)
                : undefined,
            animOffsetMs:
              actionType === 'card-anim' ? frameToMs(input.animOffsetFrames ?? 0, fps) : 0,
            animSpeed: 1,
          }
          const idx = cur.cameraClips.findIndex((c) => c.id === id)
          if (idx >= 0) cur.cameraClips[idx] = clip
          else cur.cameraClips.push(clip)
          this.syncDirectorTimeline()
          return {
            ok: true,
            id: clip.id,
            trackId: trkId,
            actionType,
            startFrame: msToFrame(startMs, fps),
            durationFrames: input.durationFrames,
          }
        },
      })

      tools.set_director_timeline = tool({
        description:
          '一键替换并批量编排整条时间轴的镜头轨、动效轨与字幕轨片段（按帧编排，适合一次性完成全片节奏编排；若存在并行重叠动效，会自动分配多条动效轨防重叠）。',
        inputSchema: z.object({
          cameraMoves: z
            .array(
              z.object({
                label: z.string(),
                targetCellId: z.string().describe('"overview" 全景 或具体卡片 ID'),
                startFrame: z.number().int().min(0),
                durationFrames: z.number().int().min(1),
                tiltX: z.number().min(0).max(50).optional(),
                userScale: z.number().min(0.1).max(3).optional(),
                easing: z.enum(['easeInOutCubic', 'easeOutExpo', 'easeInOutQuart', 'linear']).optional(),
              }),
            )
            .optional(),
          effects: z
            .array(
              z.object({
                actionType: z.enum(['stand', 'enter-2d', 'exit-2d', 'card-anim']),
                label: z.string(),
                targetCellId: z.string(),
                animKey: z.string().optional().describe('card-anim 对应子动效 level/名称，或 "*" 整卡'),
                startFrame: z.number().int().min(0),
                durationFrames: z.number().int().min(1),
                animOffsetFrames: z.number().int().min(0).optional(),
                animSourceDurationFrames: z.number().int().min(1).optional(),
              }),
            )
            .optional(),
          subtitles: z
            .array(
              z.object({
                text: z.string(),
                startFrame: z.number().int().min(0),
                durationFrames: z.number().int().min(1),
              }),
            )
            .optional(),
        }),
        execute: async (input) => {
          const cur = this.workingDirectorTimeline!
          const fps = cur.fps || 30
          const nextClips: DirectorCameraClip[] = []

          if (Array.isArray(input.cameraMoves)) {
            const camTrkId = ensureTrack('camera')
            const placed: DirectorCameraClip[] = []
            for (const m of input.cameraMoves) {
              const durationMs = frameToMs(m.durationFrames, fps)
              const startMs = findNextFreeStart(placed, frameToMs(m.startFrame, fps), durationMs, fps)
              const pan =
                m.targetCellId !== 'overview' && m.targetCellId !== 'custom'
                  ? panMap[m.targetCellId] ?? { panX: 0, panY: 0 }
                  : { panX: 0, panY: 0 }
              const clip: DirectorCameraClip = {
                id: `cam-${Date.now().toString(36)}-${nextClips.length}`,
                trackId: camTrkId,
                actionType: 'camera',
                label: m.label,
                startMs,
                durationMs,
                easing: m.easing || 'easeInOutCubic',
                targetCellId: m.targetCellId,
                panX: pan.panX,
                panY: pan.panY,
                userScale: m.userScale ?? (m.targetCellId === 'overview' ? 0.68 : 1.35),
                tiltX: m.tiltX ?? (m.targetCellId === 'overview' ? 32 : 26),
                tiltY: 0,
              }
              placed.push(clip)
              nextClips.push(clip)
            }
          } else {
            nextClips.push(...cur.cameraClips.filter((c) => (c.actionType || 'camera') === 'camera'))
          }

          if (Array.isArray(input.effects)) {
            // 若多个动效时间重叠，自动分配到多条动效轨，保证同轨永不重叠
            const fxTrackBins: Array<{ trackId: string; clips: DirectorCameraClip[] }> = []
            const existingFxTracks = cur.tracks.filter((t) => t.kind === 'effect' && !t.locked)
            if (existingFxTracks.length > 0) {
              for (const t of existingFxTracks) fxTrackBins.push({ trackId: t.id, clips: [] })
            } else {
              fxTrackBins.push({ trackId: ensureTrack('effect'), clips: [] })
            }

            const sortedFx = [...input.effects].sort((a, b) => a.startFrame - b.startFrame)
            for (const fx of sortedFx) {
              const startMs = frameToMs(fx.startFrame, fps)
              const durationMs = frameToMs(fx.durationFrames, fps)
              let chosen = fxTrackBins.find((bin) =>
                bin.clips.every((o) => startMs + durationMs <= o.startMs || startMs >= o.startMs + o.durationMs),
              )
              if (!chosen) {
                const newId = `trk-effect-${Date.now().toString(36)}-${fxTrackBins.length + 1}`
                cur.tracks.push({
                  id: newId,
                  kind: 'effect',
                  name: `动效 ${cur.tracks.filter((t) => t.kind === 'effect').length + 1}`,
                })
                chosen = { trackId: newId, clips: [] }
                fxTrackBins.push(chosen)
              }
              const clip: DirectorCameraClip = {
                id: `fx-${Date.now().toString(36)}-${nextClips.length}`,
                trackId: chosen.trackId,
                actionType: fx.actionType,
                label: fx.label,
                startMs,
                durationMs,
                easing: 'easeInOutCubic',
                targetCellId: fx.targetCellId,
                panX: 0,
                panY: 0,
                userScale: 1,
                tiltX: 28,
                tiltY: 0,
                animKey: fx.actionType === 'card-anim' ? fx.animKey || '*' : undefined,
                animSourceDurationMs:
                  fx.actionType === 'card-anim'
                    ? frameToMs(fx.animSourceDurationFrames ?? fx.durationFrames, fps)
                    : undefined,
                animOffsetMs: fx.actionType === 'card-anim' ? frameToMs(fx.animOffsetFrames ?? 0, fps) : 0,
                animSpeed: 1,
              }
              chosen.clips.push(clip)
              nextClips.push(clip)
            }
          } else {
            nextClips.push(...cur.cameraClips.filter((c) => (c.actionType || 'camera') !== 'camera'))
          }

          cur.cameraClips = nextClips

          if (Array.isArray(input.subtitles)) {
            const subTrkId = ensureTrack('subtitle')
            const placedSubs: DirectorSubtitleClip[] = []
            for (const s of input.subtitles) {
              const durationMs = frameToMs(s.durationFrames, fps)
              const startMs = findNextFreeStart(placedSubs, frameToMs(s.startFrame, fps), durationMs, fps)
              placedSubs.push({
                id: `sub-${Date.now().toString(36)}-${placedSubs.length}`,
                trackId: subTrkId,
                text: s.text,
                startMs,
                durationMs,
              })
            }
            cur.subtitleClips = placedSubs
          }

          this.syncDirectorTimeline()
          return {
            ok: true,
            trackCount: cur.tracks.length,
            motionClipCount: cur.cameraClips.length,
            subtitleCount: cur.subtitleClips.length,
          }
        },
      })

      tools.delete_director_clip = tool({
        description: '按 ID 删除一个镜头、动效、字幕或音频片段。',
        inputSchema: z.object({
          clipId: z.string().describe('要删除的片段 ID'),
        }),
        execute: async ({ clipId }) => {
          const cur = this.workingDirectorTimeline!
          const before = cur.cameraClips.length + cur.subtitleClips.length + cur.audioClips.length
          cur.cameraClips = cur.cameraClips.filter((c) => c.id !== clipId)
          cur.subtitleClips = cur.subtitleClips.filter((c) => c.id !== clipId)
          cur.audioClips = cur.audioClips.filter((c) => c.id !== clipId)
          const after = cur.cameraClips.length + cur.subtitleClips.length + cur.audioClips.length
          if (before === after) return { ok: false, error: `未找到片段：${clipId}` }
          this.syncDirectorTimeline()
          return { ok: true, deletedId: clipId }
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
          '查看当前「分镜-canvas」的分镜列表或单个/指定范围分镜概要（默认不返回完整 code，仅返回 codeLines 行数以节省上下文；查看代码请优先用 grep_canvas_shots / read_canvas_shot_code，仅需整段源码时才传 includeCode: true）。',
        inputSchema: z.object({
          index: z.number().int().min(1).optional().describe('可选：指定单个分镜序号（1-based）'),
          startIndex: z.number().int().min(1).optional().describe('可选：分段查询起始序号（1-based，含）'),
          endIndex: z.number().int().min(1).optional().describe('可选：分段查询结束序号（1-based，含）'),
          includeCode: z
            .boolean()
            .optional()
            .describe('可选：是否包含完整 TSX code（默认 false；请优先用 read_canvas_shot_code 按行读取）'),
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
          const withCode = includeCode === true

          return {
            count: total,
            range: slice.length > 0 ? [slice[0].idx, slice[slice.length - 1].idx] : [],
            includeCode: withCode,
            shots: slice.map(({ shot: s, idx }) => {
              const codeStr = s.code ?? ''
              const codeLines = codeStr ? codeStr.replace(/\r\n/g, '\n').split('\n').length : 0
              return {
                index: idx,
                id: s.id,
                name: s.name,
                shotType: s.shotType ?? 'canvas',
                ...(s.mediaUrl ? { mediaUrl: s.mediaUrl } : {}),
                ...(s.imageEffect ? { imageEffect: s.imageEffect } : {}),
                ...(s.keepAudio ? { keepAudio: true } : {}),
                ...(s.trimStartSec ? { trimStartSec: s.trimStartSec } : {}),
                ...(s.trimEndSec ? { trimEndSec: s.trimEndSec } : {}),
                ...(s.htmlCode ? { hasHtmlCode: true, ...(withCode ? { htmlCode: s.htmlCode } : {}) } : {}),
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
                codeLines,
                codeLength: codeStr.length,
                ...(withCode ? { code: codeStr } : {}),
              }
            }),
          }
        },
      })

      tools.grep_canvas_shots = tool({
        description:
          '跨分镜快速检索代码或文案（支持关键词或正则），只返回命中的分镜序号、行号和少量上下文行，大幅节省上下文 token。',
        inputSchema: z.object({
          pattern: z.string().min(1).describe('要搜索的关键词或正则表达式'),
          isRegex: z.boolean().optional().describe('是否按正则表达式匹配，默认 false（字面子串）'),
          caseSensitive: z.boolean().optional().describe('是否区分大小写，默认 false'),
          field: z
            .enum(['code', 'subtitle', 'name', 'desc', 'all'])
            .optional()
            .describe('搜索字段，默认 code'),
          indices: z
            .array(z.number().int().min(1))
            .optional()
            .describe('可选：仅在指定分镜序号（1-based）中搜索'),
          contextLines: z
            .number()
            .int()
            .min(0)
            .max(3)
            .optional()
            .describe('命中行前后额外显示的上下文行数，默认 1'),
          maxMatches: z
            .number()
            .int()
            .min(1)
            .max(100)
            .optional()
            .describe('最多返回命中条数，默认 40'),
        }),
        execute: async ({
          pattern,
          isRegex,
          caseSensitive,
          field = 'code',
          indices,
          contextLines = 1,
          maxMatches = 40,
        }) => {
          let re: RegExp
          try {
            const flags = caseSensitive ? '' : 'i'
            const src = isRegex ? pattern : pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            re = new RegExp(src, flags)
          } catch (err) {
            return { ok: false, error: `无效正则表达式：${err instanceof Error ? err.message : String(err)}` }
          }

          const indexSet = indices && indices.length > 0 ? new Set(indices) : null
          const fieldsToScan: Array<'code' | 'subtitle' | 'name' | 'desc'> =
            field === 'all' ? ['code', 'subtitle', 'name', 'desc'] : [field]

          const matches: Array<{
            index: number
            name: string
            field: string
            line: number
            snippet: string
          }> = []
          let truncated = false

          for (let i = 0; i < this.workingCanvasShots.length; i += 1) {
            const shotIdx = i + 1
            if (indexSet && !indexSet.has(shotIdx)) continue
            const s = this.workingCanvasShots[i]
            for (const f of fieldsToScan) {
              const raw =
                f === 'code'
                  ? s.code ?? ''
                  : f === 'subtitle'
                    ? s.subtitle ?? ''
                    : f === 'name'
                      ? s.name ?? ''
                      : s.desc ?? ''
              if (!raw) continue
              const lines = raw.replace(/\r\n/g, '\n').split('\n')
              for (let li = 0; li < lines.length; li += 1) {
                if (!re.test(lines[li])) continue
                if (matches.length >= maxMatches) {
                  truncated = true
                  break
                }
                const from = Math.max(0, li - contextLines)
                const to = Math.min(lines.length - 1, li + contextLines)
                const snippet = lines
                  .slice(from, to + 1)
                  .map((text, offset) => `${from + offset + 1}: ${text}`)
                  .join('\n')
                matches.push({
                  index: shotIdx,
                  name: s.name,
                  field: f,
                  line: li + 1,
                  snippet,
                })
              }
              if (truncated) break
            }
            if (truncated) break
          }

          return {
            ok: true,
            totalShots: this.workingCanvasShots.length,
            matchCount: matches.length,
            truncated,
            matches,
          }
        },
      })

      tools.read_canvas_shot_code = tool({
        description:
          '按行号范围读取单个分镜的 TSX 画面代码（返回带行号的片段与总行数），用于查看和定位待局部修改的代码区间。',
        inputSchema: z.object({
          index: z.number().int().min(1).describe('分镜序号（1-based）'),
          startLine: z.number().int().min(1).optional().describe('起始行号（1-based，含，默认 1）'),
          endLine: z.number().int().min(1).optional().describe('结束行号（1-based，含，默认最多读取 120 行）'),
        }),
        execute: async ({ index, startLine, endLine }) => {
          const target = this.workingCanvasShots[index - 1]
          if (!target) return { ok: false, error: `第 #${index} 帧不存在` }
          const isHtml = target.shotType === 'html'
          const rawSrc = isHtml ? (target.htmlCode ?? target.code ?? '') : (target.code ?? '')
          const lines = rawSrc.replace(/\r\n/g, '\n').split('\n')
          const totalLines = lines.length
          const from = Math.max(1, Math.min(totalLines, startLine ?? 1))
          const to = Math.max(from, Math.min(totalLines, endLine ?? Math.min(totalLines, from + 119)))
          const numbered = lines
            .slice(from - 1, to)
            .map((line, offset) => `${from + offset}: ${line}`)
            .join('\n')
          return {
            ok: true,
            index,
            id: target.id,
            name: target.name,
            lockCode: target.lockCode === true,
            totalLines,
            startLine: from,
            endLine: to,
            hasMore: to < totalLines,
            code: numbered,
          }
        },
      })

      tools.patch_canvas_shot_code = tool({
        description:
          '对单个分镜的 TSX 画面代码做局部精准替换（省去全量重写），支持「原文匹配替换（target + replacement）」或「按行号范围替换（startLine + endLine + replacement）」，一次可提交多处修改并自动过 TSX 编译校验。',
        inputSchema: z.object({
          index: z.number().int().min(1).describe('分镜序号（1-based）'),
          edits: z
            .array(
              z.object({
                target: z.string().optional().describe('原文匹配模式：要替换的精确旧代码片段'),
                replaceAll: z.boolean().optional().describe('原文匹配时是否替换全部出现处，默认 false（仅替换唯一或首处）'),
                startLine: z.number().int().min(1).optional().describe('行号模式：起始行号（1-based，含）'),
                endLine: z.number().int().min(1).optional().describe('行号模式：结束行号（1-based，含）'),
                replacement: z.string().describe('替换后的新代码（传空字符串表示删除）'),
              }),
            )
            .min(1)
            .max(30)
            .describe('按顺序执行的局部修改列表'),
        }),
        execute: async ({ index, edits }) => {
          const target = this.workingCanvasShots[index - 1]
          if (!target) return { ok: false, error: `第 #${index} 帧不存在` }
          if (target.lockCode) return { ok: false, error: `第 #${index} 帧代码已锁定，不可修改` }

          const isHtml = target.shotType === 'html'
          let nextCode = (isHtml ? (target.htmlCode ?? target.code ?? '') : (target.code ?? '')).replace(/\r\n/g, '\n')
          let applied = 0

          for (let ei = 0; ei < edits.length; ei += 1) {
            const ed = edits[ei]
            if (ed.startLine !== undefined || ed.endLine !== undefined) {
              const lines = nextCode.split('\n')
              const from = Math.max(1, ed.startLine ?? 1)
              const to = Math.min(lines.length, ed.endLine ?? from)
              if (from > lines.length || from > to) {
                return {
                  ok: false,
                  error: `第 ${ei + 1} 处修改行号范围无效（${from}~${to}，当前共 ${lines.length} 行）`,
                }
              }
              const repLines = ed.replacement === '' ? [] : ed.replacement.replace(/\r\n/g, '\n').split('\n')
              lines.splice(from - 1, to - from + 1, ...repLines)
              nextCode = lines.join('\n')
              applied += 1
            } else if (typeof ed.target === 'string' && ed.target.length > 0) {
              const needle = ed.target.replace(/\r\n/g, '\n')
              if (!nextCode.includes(needle)) {
                return {
                  ok: false,
                  error: `第 ${ei + 1} 处修改未找到匹配片段（请用 read_canvas_shot_code 核对原文或改用 startLine/endLine 行号替换）`,
                }
              }
              if (ed.replaceAll) {
                nextCode = nextCode.split(needle).join(ed.replacement.replace(/\r\n/g, '\n'))
              } else {
                const pos = nextCode.indexOf(needle)
                nextCode =
                  nextCode.slice(0, pos) +
                  ed.replacement.replace(/\r\n/g, '\n') +
                  nextCode.slice(pos + needle.length)
              }
              applied += 1
            } else {
              return {
                ok: false,
                error: `第 ${ei + 1} 处修改必须提供 target 或 startLine/endLine`,
              }
            }
          }

          if (!isHtml) {
            try {
              await compileMotionCanvasScene(nextCode)
            } catch (err) {
              return {
                ok: false,
                error: `第 #${index} 帧局部修改后 TSX 编译失败（已回滚）：${err instanceof Error ? err.message : String(err)}`,
              }
            }
            target.code = nextCode
          } else {
            target.htmlCode = nextCode
          }
          this.syncCanvasShots()
          this.pushLog(`[分镜-canvas] 已局部修改第 #${index} 帧「${target.name}」（${applied} 处）`)
          return {
            ok: true,
            index,
            id: target.id,
            name: target.name,
            appliedEdits: applied,
            totalLines: nextCode.split('\n').length,
          }
        },
      })

      tools.batch_patch_canvas_shots = tool({
        description:
          '跨多个分镜一键批量局部替换代码（如统一修改主题色、字体、背景色、公共样式等），自动跳过已锁定分镜并逐帧做 TSX 编译校验。',
        inputSchema: z.object({
          target: z.string().min(1).describe('要替换的旧代码片段或正则表达式'),
          replacement: z.string().describe('替换后的新内容'),
          isRegex: z.boolean().optional().describe('是否按正则表达式全局替换，默认 false'),
          indices: z
            .array(z.number().int().min(1))
            .optional()
            .describe('可选：仅作用于指定分镜序号（1-based）；不填则作用于所有未锁定分镜'),
        }),
        execute: async ({ target: pattern, replacement, isRegex, indices }) => {
          let re: RegExp | null = null
          if (isRegex) {
            try {
              re = new RegExp(pattern, 'g')
            } catch (err) {
              return { ok: false, error: `无效正则表达式：${err instanceof Error ? err.message : String(err)}` }
            }
          }

          const indexSet = indices && indices.length > 0 ? new Set(indices) : null
          const updated: number[] = []
          const skippedLocked: number[] = []
          const failed: Array<{ index: number; error: string }> = []
          const normTarget = pattern.replace(/\r\n/g, '\n')
          const normRep = replacement.replace(/\r\n/g, '\n')

          for (let i = 0; i < this.workingCanvasShots.length; i += 1) {
            const shotIdx = i + 1
            if (indexSet && !indexSet.has(shotIdx)) continue
            const shot = this.workingCanvasShots[i]
            const prevCode = (shot.code ?? '').replace(/\r\n/g, '\n')
            const nextCode = re
              ? prevCode.replace(re, normRep)
              : prevCode.split(normTarget).join(normRep)
            if (nextCode === prevCode) continue
            if (shot.lockCode) {
              skippedLocked.push(shotIdx)
              continue
            }
            try {
              await compileMotionCanvasScene(nextCode)
              shot.code = nextCode
              updated.push(shotIdx)
            } catch (err) {
              failed.push({
                index: shotIdx,
                error: err instanceof Error ? err.message : String(err),
              })
            }
          }

          if (updated.length > 0) {
            this.syncCanvasShots()
            this.pushLog(`[分镜-canvas] 已批量局部修改 ${updated.length} 帧`)
          }

          return {
            ok: updated.length > 0 || failed.length === 0,
            updatedCount: updated.length,
            updatedIndices: updated,
            ...(skippedLocked.length > 0 ? { skippedLocked } : {}),
            ...(failed.length > 0 ? { failed } : {}),
          }
        },
      })

      tools.set_canvas_shots = tool({
        description:
          '批量写入或重置分镜-canvas 的全部帧列表（支持为每帧自主选择最合适的分镜类型 shotType: canvas / image / video；字幕单独存为 subtitle 字段；支持设置 animated 动画/静态帧、durationSec 跟随字幕时长、分镜描述与对应素材/代码）。',
        inputSchema: z.object({
          shots: z
            .array(
              z.object({
                id: z.string().optional(),
                name: z.string().describe('帧名称'),
                shotType: z
                  .enum(['canvas', 'image', 'video'])
                  .optional()
                  .describe('分镜类型：canvas(Motion Canvas 动画，适合动态图表/几何/多步卡点动效)、image(图片+推拉平移动效)、video(视频片段)'),
                mediaUrl: z.string().optional().describe('shotType 为 image/video 时的素材 URL'),
                imageEffect: z
                  .enum(['none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right'])
                  .optional()
                  .describe('shotType 为 image 时的推拉/平移动效'),
                keepAudio: z.boolean().optional().describe('shotType 为 video 时是否保留原声'),
                trimStartSec: z.number().min(0).optional().describe('shotType 为 video 时的裁剪起始秒数'),
                trimEndSec: z.number().min(0).optional().describe('shotType 为 video 时的裁剪结束秒数'),
                subtitle: z.string().optional().describe('该帧对应的单条字幕文本（独立字幕列）'),
                desc: z.string().optional().describe('画面与动效描述'),
                animated: z.boolean().optional().describe('是否播放动画：true=动画帧，false=静态帧（不播动画，静止展示满字幕时长）'),
                durationSec: z.number().positive().optional().describe('该帧时长（秒），留空则按字幕长度自动估算'),
                attrs: z.record(z.string(), z.string()).optional().describe('其他额外属性键值对（不含字幕）'),
                code: z
                  .string()
                  .optional()
                  .describe('shotType 为 canvas 时的 Motion Canvas 2D TSX 画面代码（export default makeScene2D(...)）'),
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
            const shotType = raw.shotType ?? existing?.shotType ?? 'canvas'
            const mediaUrl = (raw.mediaUrl ?? existing?.mediaUrl ?? '').trim() || undefined

            let finalCode = existing?.lockCode ? existing.code : (raw.code?.trim() ?? existing?.code?.trim() ?? '')
            if (shotType === 'canvas' && finalCode) {
              try {
                await compileMotionCanvasScene(finalCode)
              } catch (err) {
                return {
                  ok: false,
                  error: `第 ${i + 1} 帧「${raw.name}」TSX 编译失败：${err instanceof Error ? err.message : String(err)}`,
                }
              }
            }
            const resolvedDur = raw.durationSec ?? existing?.durationSec ?? estimateSubSec(subText)
            const resolvedImageEffect = raw.imageEffect ?? existing?.imageEffect
            const resolvedAnimated =
              shotType === 'image'
                ? (resolvedImageEffect ?? 'none') !== 'none'
                : (raw.animated ?? existing?.animated ?? true)
            next.push({
              id: raw.id?.trim() || existing?.id || `mc-${Date.now().toString(36)}-${i + 1}`,
              name: raw.name.trim() || `第 ${i + 1} 帧`,
              shotType,
              ...(mediaUrl ? { mediaUrl } : {}),
              ...(resolvedImageEffect ? { imageEffect: resolvedImageEffect } : {}),
              ...(raw.keepAudio ?? existing?.keepAudio ? { keepAudio: true } : {}),
              ...(raw.trimStartSec ?? existing?.trimStartSec ? { trimStartSec: raw.trimStartSec ?? existing?.trimStartSec } : {}),
              ...(raw.trimEndSec ?? existing?.trimEndSec ? { trimEndSec: raw.trimEndSec ?? existing?.trimEndSec } : {}),
              subtitle: subText,
              desc: (raw.desc ?? '').trim(),
              ...(mergedAttrs ? { attrs: mergedAttrs } : {}),
              animated: resolvedAnimated,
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
        description:
          '在分镜-canvas 中新增一帧（支持自主选择分镜类型 shotType: canvas / image / video，以及字幕、动效、时长与对应素材/代码）。',
        inputSchema: z.object({
          name: z.string().describe('帧名称'),
          shotType: z
            .enum(['canvas', 'image', 'video'])
            .optional()
            .describe('分镜类型：canvas(默认) / image / video'),
          mediaUrl: z.string().optional().describe('image/video 分镜的素材 URL'),
          imageEffect: z
            .enum(['none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right'])
            .optional()
            .describe('image 分镜的推拉/平移动效'),
          keepAudio: z.boolean().optional().describe('video 分镜是否保留原声'),
          trimStartSec: z.number().min(0).optional().describe('video 分镜裁剪起始秒数'),
          trimEndSec: z.number().min(0).optional().describe('video 分镜裁剪结束秒数'),
          subtitle: z.string().optional().describe('该帧对应的字幕文本（独立字幕列）'),
          desc: z.string().optional().describe('画面描述'),
          animated: z.boolean().optional().describe('是否播放动画（false=静态帧）'),
          durationSec: z.number().positive().optional().describe('帧时长（秒）'),
          attrs: z.record(z.string(), z.string()).optional().describe('其他额外属性（不含字幕）'),
          code: z.string().optional().describe('shotType 为 canvas 时的 Motion Canvas 2D TSX 画面代码'),
          insertAt: z.number().int().min(1).optional().describe('可选插入位置（1-based，默认追加到末尾）'),
        }),
        execute: async ({
          name,
          shotType,
          mediaUrl,
          imageEffect,
          keepAudio,
          trimStartSec,
          trimEndSec,
          subtitle,
          desc,
          animated,
          durationSec,
          attrs,
          code,
          insertAt,
        }) => {
          const subText = (subtitle ?? attrs?.['字幕'] ?? '').trim()
          const mergedAttrs = mergeExtraAttrs(undefined, attrs)
          const resolvedType = shotType ?? 'canvas'
          const finalCode = code?.trim() ?? ''
          if (resolvedType === 'canvas' && finalCode) {
            try {
              await compileMotionCanvasScene(finalCode)
            } catch (err) {
              return {
                ok: false,
                error: `新增帧「${name}」TSX 编译失败：${err instanceof Error ? err.message : String(err)}`,
              }
            }
          }
          const resolvedDur = durationSec ?? estimateSubSec(subText)
          const rec: CanvasStoryboardShotRecord = {
            id: `mc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            name: name.trim() || `第 ${this.workingCanvasShots.length + 1} 帧`,
            shotType: resolvedType,
            ...(mediaUrl?.trim() ? { mediaUrl: mediaUrl.trim() } : {}),
            ...(imageEffect ? { imageEffect } : {}),
            ...(keepAudio ? { keepAudio: true } : {}),
            ...(trimStartSec && trimStartSec > 0 ? { trimStartSec } : {}),
            ...(trimEndSec && trimEndSec > 0 ? { trimEndSec } : {}),
            subtitle: subText,
            desc: (desc ?? '').trim(),
            ...(mergedAttrs ? { attrs: mergedAttrs } : {}),
            animated: resolvedType === 'image' ? (imageEffect ?? 'none') !== 'none' : (animated ?? true),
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
          shotType: z.enum(['canvas', 'image', 'video']).optional().describe('分镜类型：canvas(默认) / image(图片+动效) / video(视频片段)'),
          mediaUrl: z.string().optional().describe('image/video 分镜的素材 URL'),
          imageEffect: z.enum(['none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right']).optional().describe('image 分镜的推拉/平移动效'),
          keepAudio: z.boolean().optional().describe('video 分镜是否保留原声'),
          trimStartSec: z.number().min(0).optional().describe('video 分镜裁剪起始秒数'),
          trimEndSec: z.number().min(0).optional().describe('video 分镜裁剪结束秒数'),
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
        execute: async ({ index, name, shotType, mediaUrl, imageEffect, keepAudio, trimStartSec, trimEndSec, subtitle, desc, animated, durationSec, audio, cues, triggers, sfx, sfxVolume, attrs, code }) => {
          const target = this.workingCanvasShots[index - 1]
          if (!target) return { ok: false, error: `第 #${index} 帧不存在` }
          if (shotType !== undefined) target.shotType = shotType
          if (mediaUrl !== undefined) target.mediaUrl = mediaUrl.trim() || undefined
          if (imageEffect !== undefined) target.imageEffect = imageEffect
          if (keepAudio !== undefined) target.keepAudio = keepAudio
          if (trimStartSec !== undefined) target.trimStartSec = trimStartSec > 0 ? trimStartSec : undefined
          if (trimEndSec !== undefined) target.trimEndSec = trimEndSec > 0 ? trimEndSec : undefined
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

      tools.export_canvas_shot_video = tool({
        description:
          '将指定序号（1-based）的单个「分镜-canvas」分镜预览渲染并导出为 MP4 视频，返回视频 URL（/api/media/...）、本地路径、时长与帧数（可供读视频或质检工具查看画面效果）。',
        inputSchema: z.object({
          index: z.number().int().min(1).describe('分镜序号（从 1 开始）'),
          includeBgm: z
            .boolean()
            .optional()
            .describe('是否混入全片背景音乐 BGM，默认 false（仅保留该分镜自身配音与音效）'),
          fps: z.number().int().min(10).max(60).optional().describe('可选覆盖导出帧率，默认沿用当前画布帧率'),
        }),
        execute: async ({ index, includeBgm, fps: overrideFps }) => {
          const row = this.workingCanvasShots[index - 1]
          if (!row) return { ok: false, error: `分镜 #${index} 不存在` }
          const shotType = row.shotType ?? 'canvas'
          const renderable =
            shotType === 'image' || shotType === 'video'
              ? Boolean(row.mediaUrl?.trim() || row.code?.trim())
              : shotType === 'html'
                ? Boolean(row.htmlCode?.trim() || row.code?.trim())
                : Boolean(row.code?.trim())
          if (!renderable) {
            return { ok: false, error: `分镜 #${index}「${row.name || row.id}」暂无可渲染的画面代码或媒体素材` }
          }

          const csbCfg = this.chatOpts.canvasStoryboard!
          const width = csbCfg.width || 1920
          const height = csbCfg.height || 1080
          const fps = overrideFps ?? csbCfg.fps ?? 30
          const title = `${this.ctx.step.title || '分镜-canvas'}-第${index}镜-${row.name || row.id}`
          const scene: MotionCanvasSceneInput = {
            id: row.id || `shot-${index}`,
            name: row.name || `第 ${index} 帧`,
            shotType,
            ...(row.mediaUrl?.trim() ? { mediaUrl: row.mediaUrl.trim() } : {}),
            ...(row.imageEffect ? { imageEffect: row.imageEffect } : {}),
            ...(row.keepAudio === true ? { keepAudio: true } : {}),
            ...(typeof row.trimStartSec === 'number' && row.trimStartSec > 0
              ? { trimStartSec: row.trimStartSec }
              : {}),
            ...(typeof row.trimEndSec === 'number' && row.trimEndSec > 0
              ? { trimEndSec: row.trimEndSec }
              : {}),
            ...(row.htmlCode?.trim() ? { htmlCode: row.htmlCode } : {}),
            ...(row.subtitle?.trim() ? { subtitle: row.subtitle.trim() } : {}),
            ...(row.audio?.trim() ? { audio: row.audio.trim() } : {}),
            ...(Array.isArray(row.lineAudios) ? { lineAudios: row.lineAudios } : {}),
            ...(row.sfx?.trim() ? { sfx: row.sfx.trim() } : {}),
            ...(typeof row.sfxVolume === 'number' ? { sfxVolume: row.sfxVolume } : {}),
            ...(Array.isArray(row.cues) ? { cues: row.cues } : {}),
            ...(Array.isArray(row.triggers) ? { triggers: row.triggers } : {}),
            code: row.code ?? '',
            animated: row.animated === false ? false : true,
            ...(typeof row.durationSec === 'number' && row.durationSec > 0
              ? { durationSec: row.durationSec }
              : {}),
          }

          this.pushLog(`[导出单镜] 正在打包第 #${index} 镜「${row.name || row.id}」预览…`)
          try {
            const bundled = await bundleMotionCanvasHtml({
              title,
              width,
              height,
              fps,
              background: csbCfg.background,
              bgmUrl: includeBgm ? csbCfg.bgmUrl : undefined,
              masterVolume: csbCfg.masterVolume,
              bgmVolume: csbCfg.bgmVolume,
              sfxVolume: csbCfg.sfxVolume,
              scenes: [scene],
            })
            const host = process.env.CREATEFLOW_HOST || '127.0.0.1'
            const port = Number(process.env.CREATEFLOW_PORT || 8188)
            const serverOrigin = `http://${host}:${port}`
            let lastPct = -1
            const rendered = await renderMotionCanvasHtmlToMp4({
              htmlUrl: bundled.url,
              title,
              serverOrigin,
              workerCount: 1,
              signal: this.ctx.abortSignal,
              onProgress: (st) => {
                if (st.progress !== lastPct && (st.progress === 100 || st.progress - lastPct >= 15)) {
                  lastPct = st.progress
                  this.updateLastLog(`[导出单镜] 第 #${index} 镜渲染中 ${st.progress}%（${st.message}）`)
                }
              },
            })
            const videoUrl = rendered.url || ''
            const localPath = videoUrl ? resolveCachedMediaLocalPath(videoUrl) : null
            this.updateLastLog(
              `[导出单镜] 第 #${index} 镜「${row.name || row.id}」已导出 MP4（${rendered.durationSec ?? '?'}s）`,
            )
            return {
              ok: true,
              index,
              id: row.id,
              name: row.name,
              videoUrl,
              ...(localPath ? { localPath } : {}),
              filename: rendered.filename,
              durationSec: rendered.durationSec,
              frameCount: rendered.frameCount,
              htmlUrl: bundled.url,
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            this.updateLastLog(`[导出单镜] 第 #${index} 镜导出失败：${msg}`)
            return { ok: false, error: msg }
          }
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

    if (this.chatOpts.storyboard) {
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
    }

    // 「提示词调优」专属工具：查看并修改所连子智能体的内置记忆
    const activeTunerMode =
      this.chatOpts.tunerMode ??
      (this.ctx.step.type === 'prompt-tuner' ? { targets: [], versions: {} } : undefined)
    if (activeTunerMode) {
      const targets = activeTunerMode.targets.map((t) => ({ ...t }))
      type TunerVersion = { id: string; desc: string; prompt: string; at: number }
      const versions: Record<string, TunerVersion[]> = JSON.parse(
        JSON.stringify(activeTunerMode.versions ?? {}),
      )
      const saveVersions = () => this.emitWidgetSync(this.ctx.step.id, 'versionsJson', JSON.stringify(versions))
      const verList = (id: string) => versions[id] ?? (versions[id] = [])
      const BASELINE_ERR = {
        ok: false,
        error: '该子智能体还没有任何版本。修改前必须先调用 commit_child_prompt_version 为当前内置记忆提交一个基线版本（description 写“初始版本”即可），再修改。',
      }
      const findTarget = (key: string) => {
        const k = key.trim()
        return targets.find((t) => t.nodeId === k) ?? targets.find((t) => t.title === k)
      }
      const notFound = (key: string) => ({
        ok: false,
        error: `未找到子智能体「${key}」，请先调用 list_child_prompts 查看可用对象`,
      })
      /** 读取/写回子智能体的「内置记忆」 */
      const readPrompt = (t: (typeof targets)[number]) => t.builtinMemory
      const writePrompt = (t: (typeof targets)[number], next: string) => {
        this.emitWidgetSync(t.nodeId, 'builtinMemory', next)
        t.builtinMemory = next
        this.pushLog(`[调优] 已修改「${t.title}」的内置记忆（${next.length} 字）`)
        return {
          ok: true,
          childNodeId: t.nodeId,
          title: t.title,
          length: next.length,
          hint: '已修改但尚未提交版本，完成修改后请调用 commit_child_prompt_version 用一句话描述本次改动',
        }
      }
      tools.list_child_prompts = tool({
        description: '列出已连入的所有子智能体（不含提示词全文，查看全文请用 get_child_prompt）。',
        inputSchema: z.object({}),
        execute: async () => ({
          ok: true,
          total: targets.length,
          children: targets.map((t) => ({
            childNodeId: t.nodeId,
            title: t.title,
            kind: t.kind,
            length: readPrompt(t).length,
          })),
        }),
      })
      tools.get_child_prompt = tool({
        description: '查看某个子智能体当前的内置记忆全文。',
        inputSchema: z.object({
          childNodeId: z.string().describe('子智能体节点 ID 或名称'),
        }),
        execute: async ({ childNodeId }) => {
          const t = findTarget(childNodeId)
          if (!t) return notFound(childNodeId)
          return {
            ok: true,
            childNodeId: t.nodeId,
            title: t.title,
            prompt: readPrompt(t),
          }
        },
      })
      tools.overwrite_child_prompt = tool({
        description: '覆盖：用新内容整体替换某个子智能体的内置记忆。',
        inputSchema: z.object({
          childNodeId: z.string().describe('子智能体节点 ID 或名称'),
          prompt: z.string().describe('新的完整内置记忆'),
        }),
        execute: async ({ childNodeId, prompt }) => {
          const t = findTarget(childNodeId)
          if (!t) return notFound(childNodeId)
          const gate = verList(t.nodeId).length === 0 ? BASELINE_ERR : null
          if (gate) return gate
          const text = prompt.trim()
          if (!text) return { ok: false, error: 'prompt 不能为空' }
          return writePrompt(t, text)
        },
      })
      tools.append_child_prompt = tool({
        description: '追加：在某个子智能体内置记忆末尾追加一段内容。',
        inputSchema: z.object({
          childNodeId: z.string().describe('子智能体节点 ID 或名称'),
          text: z.string().describe('要追加的内容'),
        }),
        execute: async ({ childNodeId, text }) => {
          const t = findTarget(childNodeId)
          if (!t) return notFound(childNodeId)
          if (verList(t.nodeId).length === 0) return BASELINE_ERR
          const add = text.trim()
          if (!add) return { ok: false, error: 'text 不能为空' }
          const old = readPrompt(t).trim()
          return writePrompt(t, old ? `${old}\n\n${add}` : add)
        },
      })
      tools.commit_child_prompt_version = tool({
        description: '为子智能体当前的内置记忆提交一个版本。没有版本时先提交基线再修改；修改后提交新版本。description 用一句话说明做了什么修改。',
        inputSchema: z.object({
          childNodeId: z.string().describe('子智能体节点 ID 或名称'),
          description: z.string().describe('一句话描述本版本的修改内容'),
        }),
        execute: async ({ childNodeId, description }) => {
          const t = findTarget(childNodeId)
          if (!t) return notFound(childNodeId)
          const desc = description.trim().replace(/\s+/g, ' ')
          if (!desc) return { ok: false, error: 'description 不能为空' }
          const list = verList(t.nodeId)
          const cur = readPrompt(t)
          if (list.length > 0 && list[list.length - 1].prompt === cur) {
            return { ok: false, error: '当前内置记忆与最新版本一致，无需重复提交' }
          }
          const ver = { id: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, desc, prompt: cur, at: Date.now() }
          list.push(ver)
          saveVersions()
          this.pushLog(`[调优] 「${t.title}」提交版本 v${list.length}：${desc}`)
          return { ok: true, childNodeId: t.nodeId, versionId: ver.id, versionNo: list.length, description: desc }
        },
      })
      tools.list_child_prompt_versions = tool({
        description: '查看某个子智能体的全部内置记忆版本（不含全文），并标明当前是否有未提交的修改。',
        inputSchema: z.object({ childNodeId: z.string().describe('子智能体节点 ID 或名称') }),
        execute: async ({ childNodeId }) => {
          const t = findTarget(childNodeId)
          if (!t) return notFound(childNodeId)
          const list = verList(t.nodeId)
          return {
            ok: true,
            childNodeId: t.nodeId,
            uncommitted: list.length > 0 && list[list.length - 1].prompt !== readPrompt(t),
            versions: list.map((v, i) => ({
              versionId: v.id,
              versionNo: i + 1,
              description: v.desc,
              length: v.prompt.length,
              at: new Date(v.at).toLocaleString('zh-CN'),
            })),
          }
        },
      })
      tools.restore_child_prompt_version = tool({
        description: '选中某个历史版本，用它覆盖子智能体当前的内置记忆。当前有未提交修改时会拒绝，需先提交版本。',
        inputSchema: z.object({
          childNodeId: z.string().describe('子智能体节点 ID 或名称'),
          versionId: z.string().describe('版本 ID'),
        }),
        execute: async ({ childNodeId, versionId }) => {
          const t = findTarget(childNodeId)
          if (!t) return notFound(childNodeId)
          const list = verList(t.nodeId)
          const ver = list.find((v) => v.id === versionId.trim())
          if (!ver) return { ok: false, error: `未找到版本「${versionId}」，请先调用 list_child_prompt_versions` }
          if (list.length > 0 && list[list.length - 1].prompt !== readPrompt(t)) {
            return { ok: false, error: '当前有未提交的修改，覆盖会丢失，请先调用 commit_child_prompt_version 提交当前内容' }
          }
          return { ...writePrompt(t, ver.prompt), restoredVersionId: ver.id, hint: undefined }
        },
      })
      tools.rollback_child_prompt = tool({
        description:
          '一键回退到上一版内置记忆：若当前有未提交的修改，则撤销修改回到最新已提交版本；否则回到当前版本的前一个历史版本。',
        inputSchema: z.object({
          childNodeId: z.string().describe('子智能体节点 ID 或名称'),
        }),
        execute: async ({ childNodeId }) => {
          const t = findTarget(childNodeId)
          if (!t) return notFound(childNodeId)
          const list = verList(t.nodeId)
          if (list.length === 0) {
            return { ok: false, error: '该子智能体还没有任何版本，无法回退' }
          }
          const cur = readPrompt(t)
          let targetIdx = -1
          if (cur !== list[list.length - 1].prompt) {
            // 有未提交修改：检查是否正好等于某个更早的历史版本，若是则再往前退一版，否则退回最新提交版
            let matchedIdx = -1
            for (let i = list.length - 1; i >= 0; i -= 1) {
              if (list[i].prompt === cur) {
                matchedIdx = i
                break
              }
            }
            targetIdx = matchedIdx >= 0 ? matchedIdx - 1 : list.length - 1
          } else {
            targetIdx = list.length - 2
          }
          if (targetIdx < 0) {
            return { ok: false, error: '当前已经是最初版本（v1），没有更早的上一版可回退' }
          }
          const prev = list[targetIdx]
          const res = writePrompt(t, prev.prompt)
          this.pushLog(`[调优] 「${t.title}」回退到上一版 v${targetIdx + 1}：${prev.desc}`)
          return {
            ...res,
            rolledBackToVersionId: prev.id,
            versionNo: targetIdx + 1,
            description: prev.desc,
            hint: undefined,
          }
        },
      })
      tools.replace_child_prompt = tool({
        description: '替换：把某个子智能体内置记忆中的指定文本替换为新文本（默认替换全部匹配）。',
        inputSchema: z.object({
          childNodeId: z.string().describe('子智能体节点 ID 或名称'),
          find: z.string().describe('要被替换的原文（需与现有提示词完全一致）'),
          replaceWith: z.string().describe('替换后的文本，可为空表示删除'),
          firstOnly: z.boolean().optional().describe('只替换第一处，默认替换全部'),
        }),
        execute: async ({ childNodeId, find, replaceWith, firstOnly }) => {
          const t = findTarget(childNodeId)
          if (!t) return notFound(childNodeId)
          if (verList(t.nodeId).length === 0) return BASELINE_ERR
          if (!find) return { ok: false, error: 'find 不能为空' }
          const old = readPrompt(t)
          const count = old.split(find).length - 1
          if (count === 0) return { ok: false, error: '内置记忆中没有找到要替换的原文，请先用 get_child_prompt 核对' }
          const next = firstOnly ? old.replace(find, () => replaceWith) : old.split(find).join(replaceWith)
          return { ...writePrompt(t, next), replaced: firstOnly ? 1 : count }
        },
      })
    }

    // 「目标」监督节点专属工具：查看全局任务树、查看某条任务详情、查看任意节点内部数据、结束或暂停目标
    if (this.chatOpts.goalMode) {
      const gm = this.chatOpts.goalMode
      const goalSessionId =
        String(this.ctx.step.params?.__goalSessionId ?? this.ctx.step.params?.__activeSessionId ?? '').trim()
      tools.get_goal_task_tree = tool({
        description:
          '查看当前会话自动记录的父子任务树（包含本会话内所有父节点派发的消息、子节点回复摘要与执行状态 running/done/error/cancelled）。',
        inputSchema: z.object({}),
        execute: async () => {
          const nodes = listGoalTreeNodes(goalSessionId || undefined)
          return {
            ok: true,
            sessionId: goalSessionId || undefined,
            total: nodes.length,
            running: nodes.filter((n) => n.status === 'running').length,
            done: nodes.filter((n) => n.status === 'done').length,
            error: nodes.filter((n) => n.status === 'error').length,
            cancelled: nodes.filter((n) => n.status === 'cancelled').length,
            treeText: formatCompactGoalTree(200, goalSessionId || undefined),
          }
        },
      })

      tools.read_goal_task_node = tool({
        description: '按任务树节点 ID 读取某条父子派发任务和子节点回复的完整原文。',
        inputSchema: z.object({
          id: z.string().describe('任务树节点 ID（如 gt-xxx-1）'),
        }),
        execute: async ({ id }) => {
          const found = getGoalTreeNode(id.trim())
          if (!found) return { ok: false, error: `未找到任务树节点「${id}」` }
          return { ok: true, node: found }
        },
      })

      tools.finish_goal = tool({
        description:
          '当你已结合任务树与当前信息核实目标彻底完成时调用本工具：将目标状态标记为「已完成」并自动停止每分钟定时巡检。',
        inputSchema: z.object({
          summary: z.string().describe('简洁清晰的最终验收总结（说明达成了哪些成果）'),
        }),
        execute: async ({ summary }) => {
          this.emitWidgetSync(this.ctx.step.id, 'goalActive', 'false')
          this.emitWidgetSync(this.ctx.step.id, 'goalStatus', 'completed')
          this.pushLog(`[目标达成] ${summary.slice(0, 120)}`)
          return { ok: true, status: 'completed', summary }
        },
      })

      tools.pause_goal = tool({
        description:
          '当发现持续阻塞、缺少人工决策或必须用户介入处理的问题时调用本工具：暂停定时巡检并向用户说明原因。',
        inputSchema: z.object({
          reason: z.string().describe('暂停监工的原因与需要用户协助处理的事项'),
        }),
        execute: async ({ reason }) => {
          this.emitWidgetSync(this.ctx.step.id, 'goalActive', 'false')
          this.emitWidgetSync(this.ctx.step.id, 'goalStatus', 'paused')
          this.pushLog(`[目标暂停] ${reason.slice(0, 120)}`)
          return { ok: true, status: 'paused', reason }
        },
      })
    }

    // 「质量判断」节点专属工具：执行评分（始终可用，支持 Jev / Python / AI）+ 编辑评分项（仅未锁定时可用）
    if (this.chatOpts.qualityJudgeMode) {
      const qjm = this.chatOpts.qualityJudgeMode
      type QjCriterion = NonNullable<ChatAgentOptions['qualityJudgeMode']>['criteria'][number]
      type QjChild = NonNullable<QjCriterion['children']>[number]
      let workingCriteria: QjCriterion[] = JSON.parse(
        JSON.stringify(qjm.criteria ?? []),
      ) as QjCriterion[]
      let workingThreshold = Number(qjm.passThreshold ?? 70)
      type QjVersion = {
        id: string
        desc: string
        criteria: QjCriterion[]
        passThreshold: number
        at: number
      }
      const workingVersions: QjVersion[] = JSON.parse(
        JSON.stringify(qjm.versions ?? []),
      ) as QjVersion[]
      const snapshotKey = (criteria: unknown, threshold: number) =>
        JSON.stringify({
          criteria: Array.isArray(criteria) ? criteria : [],
          passThreshold: Math.max(0, Math.min(100, Math.round(Number(threshold) || 70))),
        })
      const saveQualityVersions = () => {
        this.emitWidgetSync(this.ctx.step.id, 'versionsJson', JSON.stringify(workingVersions))
      }
      const applyQualitySnapshot = (criteria: QjCriterion[], threshold: number) => {
        workingCriteria = JSON.parse(JSON.stringify(criteria)) as QjCriterion[]
        workingThreshold = Math.max(0, Math.min(100, Math.round(Number(threshold) || 70)))
        this.emitWidgetSync(this.ctx.step.id, 'criteriaItemsJson', JSON.stringify(workingCriteria))
        this.emitWidgetSync(this.ctx.step.id, 'passThreshold', String(workingThreshold))
      }

      tools.list_quality_versions = tool({
        description:
          '查看当前「质量判断」节点的全部评分表历史版本，并标明当前是否有未提交的修改。',
        inputSchema: z.object({}),
        execute: async () => {
          const curSnap = snapshotKey(workingCriteria, workingThreshold)
          const uncommitted =
            workingVersions.length > 0 &&
            snapshotKey(
              workingVersions[workingVersions.length - 1].criteria,
              workingVersions[workingVersions.length - 1].passThreshold,
            ) !== curSnap
          return {
            ok: true,
            uncommitted,
            versions: workingVersions.map((v, i) => ({
              versionId: v.id,
              versionNo: i + 1,
              description: v.desc,
              criteriaCount: v.criteria.length,
              passThreshold: v.passThreshold,
              at: new Date(v.at).toLocaleString('zh-CN'),
            })),
          }
        },
      })

      tools.commit_quality_version = tool({
        description:
          '为当前「质量判断」节点的评分项树与综合及格线提交一个快照版本。没有版本时先提交基线再修改；每次修改后提交新版本，description 用一句话说明改动内容。',
        inputSchema: z.object({
          description: z.string().describe('一句话描述本版本的评分标准改动'),
        }),
        execute: async ({ description }) => {
          const desc = description.trim().replace(/\s+/g, ' ')
          if (!desc) return { ok: false, error: 'description 不能为空' }
          const curSnap = snapshotKey(workingCriteria, workingThreshold)
          if (
            workingVersions.length > 0 &&
            snapshotKey(
              workingVersions[workingVersions.length - 1].criteria,
              workingVersions[workingVersions.length - 1].passThreshold,
            ) === curSnap
          ) {
            return { ok: false, error: '当前评分表与最新版本一致，无需重复提交' }
          }
          const ver: QjVersion = {
            id: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
            desc,
            criteria: JSON.parse(JSON.stringify(workingCriteria)) as QjCriterion[],
            passThreshold: workingThreshold,
            at: Date.now(),
          }
          workingVersions.push(ver)
          saveQualityVersions()
          this.pushLog(`[评分项版本] 提交版本 v${workingVersions.length}：${desc}`)
          return {
            ok: true,
            versionId: ver.id,
            versionNo: workingVersions.length,
            description: desc,
          }
        },
      })

      tools.run_quality_judge = tool({
        description:
          '按本「质量判断」节点当前配置的评分项（支持 Jev 多维/视觉评分、Python 脚本质检、AI 评分）对输入内容或批量素材执行质检，返回逐条逐项得分与通过结果，并同步更新节点结果。支持单条文本/媒体或批量对象数组（对象中可含 mediaUrl / imageUrl / videoUrl / path / title / content 等字段）。',
        inputSchema: z.object({
          content: z
            .string()
            .optional()
            .describe('单条待评内容（文本、图片/视频 URL 或本地路径，或 JSON 字符串/数组）'),
          items: z
            .array(z.union([z.string(), z.record(z.string(), z.unknown())]))
            .optional()
            .describe('批量待评条目列表（每项可为字符串或包含 title/mediaUrl/imageUrl/videoUrl/path 等字段的对象）'),
          mediaField: z
            .string()
            .optional()
            .describe('可选：指定每条对象里存放图片/视频 URL 或路径的字段名（默认自动识别常见媒体字段）'),
          skipHuman: z
            .boolean()
            .optional()
            .default(true)
            .describe('对话内执行时是否跳过人工判断项（默认 true，避免卡住等待人工审核）'),
        }),
        execute: async ({ content, items, mediaField, skipHuman }) => {
          if (workingCriteria.length === 0) {
            return { ok: false, error: '当前没有配置任何评分项，无法执行质量判断' }
          }
          const skippedHumanLabels: string[] = []
          const effectiveCriteria =
            skipHuman !== false
              ? workingCriteria.filter((c) => {
                  if (c.evaluator === 'human') {
                    skippedHumanLabels.push(c.label)
                    return false
                  }
                  return true
                })
              : workingCriteria
          if (effectiveCriteria.length === 0) {
            return {
              ok: false,
              error: `所有评分项均为「人工判断」（${skippedHumanLabels.join('、')}），无自动评分项可执行`,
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

          const jevCfg = qjm.jevConfig
          const jevParams: Record<string, string> = {}
          if (jevCfg) {
            const m = (jevCfg.model ?? '').trim()
            if (m) jevParams.jevModel = m
            const ep = (jevCfg.endpoint ?? '').trim()
            if (m.toLowerCase().startsWith('gemini-decision')) {
              jevParams.jevEndpoint = ep.toLowerCase().includes('googleapis.com')
                ? ep
                : 'https://generativelanguage.googleapis.com/v1beta/decisions'
            } else if (m.toLowerCase().startsWith('jev-')) {
              jevParams.jevEndpoint = ep.toLowerCase().includes('typesafe.ai')
                ? ep
                : 'https://api.typesafe.ai/v1/systemone'
            } else if (ep) {
              jevParams.jevEndpoint = ep
            }
            if (jevCfg.apiKeyEnv?.trim()) jevParams.jevApiKeyEnv = jevCfg.apiKeyEnv.trim()
          }

          const judgeStep = {
            ...this.ctx.step,
            type: 'quality-judge' as const,
            executor: 'auto' as const,
            params: {
              ...this.ctx.step.params,
              ...jevParams,
              criteriaItemsJson: JSON.stringify(effectiveCriteria),
              passThreshold: workingThreshold,
              ...(mediaField?.trim() ? { mediaField: mediaField.trim() } : {}),
            },
          }

          this.pushLog(`[质量判断] 开始执行评分（${effectiveCriteria.length} 组标准）…`)
          const res = await this.ctx.runSubStep(
            judgeStep,
            { in: inputPayload },
            `${this.ctx.runId}-qj-${Date.now().toString(36)}`,
            (txt) => this.pushLog(`[质量判断] ${txt}`),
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
                    workingCriteria = JSON.parse(p.value) as QjCriterion[]
                  } catch {
                    /* ignore */
                  }
                }
              }
            } catch {
              /* ignore */
            }
          }

          const resultRaw = outputs.RESULT ?? outputs.TEXT ?? outputs.PASSED ?? outputs.FAILED ?? ''
          if (outputs.RESULT) {
            this.emitWidgetSync(this.ctx.step.id, 'lastResultJson', outputs.RESULT)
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
            previewText: res.previewText || res.logMessage || '',
            ...(skippedHumanLabels.length > 0 ? { skippedHumanCriteria: skippedHumanLabels } : {}),
            result: parsedResult,
          }
        },
      })

      if (!qjm.criteriaLocked) {
      const syncCriteria = () => {
        this.emitWidgetSync(this.ctx.step.id, 'criteriaItemsJson', JSON.stringify(workingCriteria))
      }

      const optionItemSchema = z.object({
        key: z.string().describe('选项名称'),
        description: z.string().optional().default('').describe('选项说明'),
      })

      tools.upsert_quality_criterion = tool({
        description:
          '新增或修改「质量判断」节点的评分项/分组（两层结构：第一层决定判断方式 evaluator，第二层通过 parentId 挂在某第一层分组下，继承其判断方式）。传已有 id 则局部更新，不传 id 或 id 不存在则新增。',
        inputSchema: z.object({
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
          const targetId = input.id?.trim() || ''
          const parentId = input.parentId?.trim() || ''

          const buildPatch = (prev?: Partial<QjCriterion | QjChild>) => ({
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

          // 1) 若指定了 parentId，操作该分组下的二级子项
          if (parentId) {
            const group = workingCriteria.find((g) => g.id === parentId)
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
              syncCriteria()
              this.pushLog(`[评分项] 更新子项「${group.children[existIdx].label}」`)
              return { ok: true, action: 'updated_child', parentId, item: group.children[existIdx] }
            }
            const newId = targetId || `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
            const created: QjChild = {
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
            syncCriteria()
            this.pushLog(`[评分项] 新增子项「${created.label}」（所属分组：${group.label}）`)
            return { ok: true, action: 'created_child', parentId, item: created }
          }

          // 2) 未指定 parentId，先按 id 在第一层或任意二级子项中查找更新
          if (targetId) {
            const topIdx = workingCriteria.findIndex((g) => g.id === targetId)
            if (topIdx >= 0) {
              const prev = workingCriteria[topIdx]
              workingCriteria[topIdx] = {
                ...prev,
                ...buildPatch(prev),
                ...(input.evaluator !== undefined ? { evaluator: input.evaluator } : {}),
                ...(input.pythonCode !== undefined ? { pythonCode: input.pythonCode } : {}),
                ...(input.jevModel !== undefined ? { jevModel: input.jevModel } : {}),
                ...(input.aiPreReview !== undefined ? { aiPreReview: input.aiPreReview } : {}),
              }
              syncCriteria()
              this.pushLog(`[评分项] 更新「${workingCriteria[topIdx].label}」`)
              return { ok: true, action: 'updated', item: workingCriteria[topIdx] }
            }
            for (const g of workingCriteria) {
              if (!Array.isArray(g.children)) continue
              const cIdx = g.children.findIndex((c) => c.id === targetId)
              if (cIdx >= 0) {
                g.children[cIdx] = {
                  ...g.children[cIdx],
                  ...buildPatch(g.children[cIdx]),
                }
                syncCriteria()
                this.pushLog(`[评分项] 更新子项「${g.children[cIdx].label}」`)
                return { ok: true, action: 'updated_child', parentId: g.id, item: g.children[cIdx] }
              }
            }
          }

          // 3) 新增第一层评分项
          const newId = targetId || `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
          const created: QjCriterion = {
            id: newId,
            label: input.label?.trim() || `评分项 ${workingCriteria.length + 1}`,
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
          workingCriteria.push(created)
          syncCriteria()
          this.pushLog(`[评分项] 新增「${created.label}」`)
          return { ok: true, action: 'created', item: created }
        },
      })

      tools.delete_quality_criterion = tool({
        description: '按 ID 删除「质量判断」节点中的一个评分项或分组（若删除第一层分组，其下子项会一并删除）。',
        inputSchema: z.object({
          id: z.string().describe('要删除的评分项或分组 ID'),
        }),
        execute: async ({ id }) => {
          const targetId = id.trim()
          const topIdx = workingCriteria.findIndex((g) => g.id === targetId)
          if (topIdx >= 0) {
            const [removed] = workingCriteria.splice(topIdx, 1)
            syncCriteria()
            this.pushLog(`[评分项] 删除「${removed.label}」`)
            return { ok: true, deletedId: targetId, label: removed.label }
          }
          for (const g of workingCriteria) {
            if (!Array.isArray(g.children)) continue
            const cIdx = g.children.findIndex((c) => c.id === targetId)
            if (cIdx >= 0) {
              const [removed] = g.children.splice(cIdx, 1)
              syncCriteria()
              this.pushLog(`[评分项] 删除子项「${removed.label}」`)
              return { ok: true, deletedId: targetId, parentId: g.id, label: removed.label }
            }
          }
          return { ok: false, error: `未找到 ID 为「${targetId}」的评分项` }
        },
      })

      tools.set_quality_pass_threshold = tool({
        description: '修改「质量判断」节点的综合加权及格线百分比（0~100）。',
        inputSchema: z.object({
          passThreshold: z.number().min(0).max(100).describe('综合及格线百分比（0~100）'),
        }),
        execute: async ({ passThreshold }) => {
          const clamped = Math.max(0, Math.min(100, Math.round(passThreshold)))
          workingThreshold = clamped
          this.emitWidgetSync(this.ctx.step.id, 'passThreshold', String(workingThreshold))
          this.pushLog(`[评分项] 综合及格线更新为 ${workingThreshold}%`)
          return { ok: true, passThreshold: workingThreshold }
        },
      })

      tools.restore_quality_version = tool({
        description:
          '选中某个历史版本，用它覆盖「质量判断」当前的评分项树与综合及格线。当前有未提交修改时会拒绝，需先调用 commit_quality_version 提交。',
        inputSchema: z.object({
          versionId: z.string().describe('版本 ID（可先调用 list_quality_versions 查看）'),
        }),
        execute: async ({ versionId }) => {
          const ver = workingVersions.find((v) => v.id === versionId.trim())
          if (!ver) {
            return { ok: false, error: `未找到版本「${versionId}」，请先调用 list_quality_versions` }
          }
          const curSnap = snapshotKey(workingCriteria, workingThreshold)
          if (
            workingVersions.length > 0 &&
            snapshotKey(
              workingVersions[workingVersions.length - 1].criteria,
              workingVersions[workingVersions.length - 1].passThreshold,
            ) !== curSnap
          ) {
            return {
              ok: false,
              error: '当前有未提交的修改，覆盖会丢失，请先调用 commit_quality_version 提交当前评分表',
            }
          }
          applyQualitySnapshot(ver.criteria, ver.passThreshold)
          this.pushLog(`[评分项版本] 恢复到版本：${ver.desc}`)
          return {
            ok: true,
            restoredVersionId: ver.id,
            description: ver.desc,
            passThreshold: workingThreshold,
            criteriaCount: workingCriteria.length,
          }
        },
      })

      tools.rollback_quality_version = tool({
        description:
          '一键回退到上一版评分表：若当前有未提交的修改，则撤销修改回到最新已提交版本；否则回到当前版本的前一个历史版本。',
        inputSchema: z.object({}),
        execute: async () => {
          if (workingVersions.length === 0) {
            return { ok: false, error: '当前还没有任何已提交版本，无法回退' }
          }
          const curSnap = snapshotKey(workingCriteria, workingThreshold)
          const latestSnap = snapshotKey(
            workingVersions[workingVersions.length - 1].criteria,
            workingVersions[workingVersions.length - 1].passThreshold,
          )
          let targetIdx = -1
          if (curSnap !== latestSnap) {
            let matchedIdx = -1
            for (let i = workingVersions.length - 1; i >= 0; i -= 1) {
              if (snapshotKey(workingVersions[i].criteria, workingVersions[i].passThreshold) === curSnap) {
                matchedIdx = i
                break
              }
            }
            targetIdx = matchedIdx >= 0 ? matchedIdx - 1 : workingVersions.length - 1
          } else {
            targetIdx = workingVersions.length - 2
          }
          if (targetIdx < 0) {
            return { ok: false, error: '当前已经是最初版本（v1），没有更早的上一版可回退' }
          }
          const prev = workingVersions[targetIdx]
          applyQualitySnapshot(prev.criteria, prev.passThreshold)
          this.pushLog(`[评分项版本] 回退到 v${targetIdx + 1}：${prev.desc}`)
          return {
            ok: true,
            rolledBackToVersionId: prev.id,
            versionNo: targetIdx + 1,
            description: prev.desc,
            passThreshold: workingThreshold,
            criteriaCount: workingCriteria.length,
          }
        },
      })
      }
    }

    return this.filterDisabledTools(tools)
  }

  protected override async buildSystemPrompt(): Promise<string> {
    const summaryBlock = this.chatOpts.summary?.trim()
      ? `<summary>\n${this.chatOpts.summary.trim()}\n</summary>`
      : ''
    const csb = this.chatOpts.canvasStoryboard
    const csbBlock = csb
      ? `<canvas_storyboard>\n${[
          `- 当前挂载在「分镜-canvas」节点（画布 ${csb.width}×${csb.height} @ ${csb.fps}fps，当前共 **${this.workingCanvasShots.length}** 个分镜）。`,
          '- **自主选择最佳分镜类型（`shotType`）**：制作或规划分镜时，不要一刀切全用 `canvas`，请按每个分镜的内容形态自主判断最合适的类型：\n  - `canvas`（Canvas 动画）：数据动态图表、流程图/架构演变、几何与图标动态演绎、需要和字幕精准卡点（`atCue`/`atTrigger`）的多步骤动效；\n  - `image`（图片 + 推拉/平移动效）：适合使用现成图片/插画/生图素材的画面，填 `mediaUrl` 并按画面情绪选择 `imageEffect`（`none` / `zoom-in` / `zoom-out` / `pan-left` / `pan-right`）；\n  - `video`（视频片段）：适合嵌入现成视频/录屏/裁剪片段，填 `mediaUrl`，按需设置 `keepAudio` 与 `trimStartSec`/`trimEndSec`。',
          '- **双轨解耦编排原则**：分镜采用 **轨道 1（字幕/语音轨 `cues[]`）+ 轨道 2（动画帧触发轨）** 双轨结构——**不是所有底层动画帧都要有字幕**，无字幕的开场/过渡/连贯动作可在任意时刻独立触发，需要和字幕卡点的动作则按字幕锚点触发；字幕一行算一条（自动编号 `s1, s2, s3...`，支持在 `cues[i].gapAfterSec` 设置句尾留白，留白期间字幕自动隐藏给无字幕过渡动画）；画布底部自动渲染字幕，画面 `code` 中不要重复绘制相同字幕文本；常规讲解/纯展示分镜设为静态（`animated: false`），关键分镜设为动画（`animated: true`）。',
          '- **精准卡点写法**：场景代码可从 `@createflow/timeline` 导入 `{ atCue, atTime, atTrigger }`（或直接使用）：`yield* atTime(0)`（无字幕开场/绝对时间触发）、`yield* atCue("s1", -0.15)`（在字幕 `s1` 开口前 0.15s 抢拍触发，负数为抢拍/正数为滞后）、无字幕连续动作直接紧跟上一 `yield*` 执行、`yield* atTrigger("t1")`（按 `triggers[]` 中 `start`/`subtitle`/`after_prev` 声明触发，且 `triggers[i].sfx` 会在同一时刻自动播放音效）。',
          '- 可调用 `get_canvas_shots`（概要）/ `grep_canvas_shots`（跨帧搜索）/ `read_canvas_shot_code`（按行读取）查看分镜；修改已有代码时**优先用 `patch_canvas_shot_code`（单帧局部替换，支持原文或行号）或 `batch_patch_canvas_shots`（多帧批量替换）以大幅节省 token**，仅在新建或整帧重写时才调用 `set_canvas_shots` / `add_canvas_shot` / `update_canvas_shot`；可调用 `delete_canvas_shot` 删除分镜；可调用 `set_canvas_bgm` 挂载背景音乐（BGM）、调用 `generate_canvas_shot_sfx` 本地生成各分镜转场/强调音效；若已连入「生成语音」工具，可调用 `generate_canvas_shot_audio` 按字幕行逐条合成配音；若已连入「Git 版本管理」工具，可调用 `git_commit_canvas` / `git_log_canvas` / `git_restore_canvas` 进行版本提交、查看历史与回滚；可调用 `export_canvas_shot_video` 将指定单个分镜的预览渲染并导出为 MP4 视频（用于视觉质检或抽帧检查）。',
          '- **先规划、按需生成画面代码**：如果用户只是让你拆解/规划分镜表（没有明确要求立刻生成动画或画面代码），调用 `set_canvas_shots` / `add_canvas_shot` 时只需填写 `name`、`shotType`、`subtitle`、`desc`、`durationSec`，**不要擅自生成动画 `code`**（留空即可）；等用户确认分镜或明确要求生成画面/动画时再补充 `code`。',
          '- 编写规范：每个 `canvas` 分镜的画面 `code` 必须 `export default makeScene2D(function* (view) { ... })`，仅从 `@motion-canvas/2d`（含 `Gradient` 等）、`@motion-canvas/core` 与 `@createflow/timeline` 导入，画布中心为 `(0, 0)`；单轴缩放请用 `node().scale.x(...)` / `node().scale.y(...)`（不要用 `scaleX`/`scaleY`）；`useTime()` 返回 `number` 而不是信号函数，若需在属性回调里响应式读取当前时间请写 `const time = () => useTime()` 或直接调用 `useTime()`。',
          csb.prompt?.trim() ? `### 已连入的分镜提示词\n\n${csb.prompt.trim()}` : '',
          csb.script?.trim() ? `### 已连入的原始文案\n\n${csb.script.trim()}` : '',
        ]
          .filter(Boolean)
          .join('\n\n')}\n</canvas_storyboard>`
      : ''

    const tm =
      this.chatOpts.tunerMode ??
      (this.ctx.step.type === 'prompt-tuner' ? { targets: [], versions: {} } : undefined)
    const tunerBlock = tm
      ? `<prompt_tuner>\n${[
          '你当前是「提示词调优」智能体：根据用户要求，查看并修改已连入的子智能体的内置记忆，不执行子智能体本身的业务任务。',
          '1. 先调用 `list_child_prompts` 查看子智能体，再用 `get_child_prompt` 查看某个子智能体的提示词全文；',
          '2. 【版本约束】子智能体没有任何版本时，必须先用 `commit_child_prompt_version` 为当前内置记忆提交基线版本，再修改；每次修改完成后必须再提交一个新版本，description 一句话说明改了什么；回退上一版直接用 `rollback_child_prompt`，回退指定版本用 `list_child_prompt_versions` + `restore_child_prompt_version`；',
          '3. 按用户意图修改：整体重写用 `overwrite_child_prompt`（覆盖），补充约束用 `append_child_prompt`（追加），局部改字用 `replace_child_prompt`（替换），务必保留原有有效约束；',
          '4. 修改后简要告知用户改了哪个子智能体、改了什么。',
          tm.targets.length === 0 ? '当前没有连入任何子智能体，请提示用户先把子智能体连到本组件的「工具」口。' : '',
        ]
          .filter(Boolean)
          .join('\n')}\n</prompt_tuner>`
      : ''
    const gm = this.chatOpts.goalMode
    const goalBlock = gm
      ? `<goal_supervisor>\n${[
          '你当前是「目标监督」智能体（纯监工角色）。你**不做任何安排、拆解、决策或计划**，不擅自修改或补充计划内容，只负责如实传达与情况汇报。',
          gm.goalText?.trim() ? `### 当前目标 / 计划原文\n${gm.goalText.trim()}` : '### 当前目标 / 计划原文\n（用户尚未在目标框填写固定目标，请以用户最新对话原文为准）',
          `### 当前会话父子任务树快照\n${formatCompactGoalTree(180, String(this.ctx.step.params?.__goalSessionId ?? this.ctx.step.params?.__activeSessionId ?? '').trim() || undefined)}`,
          `### 当前画布实时正在运行的节点（不含监工自身）\n${
            gm.runningNodes && gm.runningNodes.length > 0
              ? gm.runningNodes.map((n) => `- 「${n.title}」(${n.kind}, id=${n.id})`).join('\n')
              : '无（所有业务节点当前均未在运行；若上方计划表仍有任务显示「运行中/等子任务」，说明该任务已异常中断，应视为未完成项重新触发）'
          }`,
          gm.canvasNodes.length > 0
            ? `### 当前画布节点概览\n${gm.canvasNodes.map((n) => `- 「${n.title}」(${n.kind}, 状态:${n.state})${n.summary ? ` — ${n.summary}` : ''}`).join('\n')}`
            : '',
          '### 监工职责（严格遵守，不得越权）',
          '1. **首次派发只原样发计划内容**：当计划表为空时，把上述计划原文**一字不改**地通过 `call_node_tool` 的 `inputs` 传给对应子智能体（严禁空传 `inputs`，严禁改写或拆解计划）。',
          '2. **后续巡检只发计划表中的未完成项**：计划表已有记录后，**不要重发原计划，不要发空催促**；仅当计划表存在失败、被打断或无回复的任务时，把计划表里这些未正常完成的任务情况告知对应子智能体并要求重新触发。',
          '3. **禁止无故重复派发**：若计划表任务都在进行中，或全部任务已正常完成且有回复，**严禁**再向子智能体发消息。',
          '4. **收尾与暂停**：全部任务正常完成且达成目标时，立即调用 `finish_goal({ summary })` 停止监工；若持续阻塞需人工介入，调用 `pause_goal({ reason })` 暂停监工并告知用户。',
        ]
          .filter(Boolean)
          .join('\n\n')}\n</goal_supervisor>`
      : ''

    const cl = this.chatOpts.cardList
    const cardListBlock =
      cl && this.workingCardList
        ? `<card_list_workbench>\n${[
            `- 当前挂载在「卡片列表」节点（当前共 **${this.workingCardList.chapters.length}** 个章节、**${this.workingCardList.cards.length}** 张卡片），输出将直连「3D 信息图工作台」。`,
            '- 你可以通过 `set_chapters` 规划章节，通过 `upsert_card` 逐张新增或修改卡片，通过 `delete_card` 删除卡片，通过 `list_cards` 查看现状，通过 `get_card_code` 查看卡片带行号源码，通过 `annotate_card_animations` 在源码中标注动效位置、层级与时间；还可以调用 `export_cards_images` 批量导出多张卡片的静态预览图（PNG），或调用 `export_cards_videos` 批量导出多张卡片的预览视频（MP4）用于画面检查与质检。',
            '- **两种卡片规范**：\n  1. **网页卡（`kind: "web"`）**：用 **Motion Canvas 2D** 编写（1280×720 画布，16:9 比例，必须 `export default makeScene2D(function* (view) { ... })`，仅从 `@motion-canvas/2d` 和 `@motion-canvas/core` 导入；画布中心为 `(0, 0)`，**默认背景色与盒子背景色一致（`#FFFFFF`）**，`darkFrame` 默认 `false`；适合流程图、数据演进、代码动效、图文动画；动效结尾请 `yield* waitFor(1.5)` 留出观看停顿）。\n  2. **3D 卡（`kind: "3d"`）**：用 **Three.js** 编写（填 `threeCode` 字段，**不要写 import 语句**）：\n     - **严格坐标系约定（以 2D 画板为 XY 平面，+Z 为高度轴）**：`x` 为画板左右，`y` 为画板上下，`z = 0` 紧贴画板表面，**`z > 0` 为垂直画板平面向上拔地而起的高度**（1 unit ≈ 100px，主体建议放在 `x ∈ [-2.2, 2.2]`、`y ∈ [-1.1, 1.1]`、`z ∈ [0, 2.4]`）。\n     - **禁止绘制地基或底色底板**：3D 卡**不需要地基、大底座或底色背景板**，背景保持透明与盒子融为一体，所有 3D 立体物体直接落在 `z = 0` 画板平面上（如需辅助对齐，最多用极细虚线网格，绝不铺实心底色板）。\n     - 运行环境已自动注入 `THREE`、`scene`、`camera`、`width`、`height` 与三点摄影棚灯光，且相机焦距与画板透视（`1450px`）精确匹配并自动随画板倾角 `tiltX` 俯仰，**不要手动改动相机或让主体乱转**。\n     - 用 `ExtrudeGeometry` 可直接沿 `+Z` 轴挤出带圆角倒角的柱体/建筑/分层板（无需 `rotateX`）；用 `PlaneGeometry` 放在 `z = height` 可直接贴顶面数值/标签；需要动画时在末尾 `return (t, dt) => { ... }`。',
            '- **卡片版式（无上区）**：卡片为 16:9（1280×720）比例，**不需要生成上区内容**（`title` 可留空或仅作内部标识，不会显示）；只需生成卡片主体代码和下区说明（`conclusion`，显示在卡片下方 30px 文本区，建议精炼一句话，支持纯文本或轻量 HTML）。',
            '- **排版建议**：每个章节可放上盒子（`position: "top"`）和下盒子（`position: "bottom"`），每个盒子建议放 2~4 张卡片，网页卡与 3D 卡搭配展示效果最佳。',
            cl.prompt?.trim() ? `### 已连入的生成要求\n\n${cl.prompt.trim()}` : '',
            cl.script?.trim() ? `### 已连入的原始文案/大纲\n\n${cl.script.trim()}` : '',
          ]
            .filter(Boolean)
            .join('\n\n')}\n</card_list_workbench>`
        : ''

    const dt = this.chatOpts.directorTimeline
    const directorTimelineBlock =
      dt && this.workingDirectorTimeline
        ? `<director_timeline_workbench>\n${[
            `- 当前挂载在「3D 镜头编排」节点（${this.workingDirectorTimeline.fps}fps，${this.workingDirectorTimeline.aspectRatio}，共 ${this.workingDirectorTimeline.tracks.length} 条轨道、${dt.cards.length} 张可编排卡片）。`,
            '- 你可以通过 `get_director_state` 查看当前所有轨道、片段与卡片子动效树；通过 `set_director_timeline` 一键批量编排全片镜头/动效/字幕；通过 `upsert_director_clip`、`delete_director_clip`、`manage_director_track` 精调单条轨道与片段。',
            '- 编排规则：镜头块（`camera`）的块宽即飞镜过渡时长，两块之间的留白即停留欣赏时间；同一轨道内片段不可重叠，需同时触发多个动效时会自动分配到多条动效轨；`card-anim` 拉长块宽会自动变慢播放。',
            dt.script?.trim() ? `### 已连入的参考文案\n\n${dt.script.trim()}` : '',
          ]
            .filter(Boolean)
            .join('\n\n')}\n</director_timeline_workbench>`
        : ''

    const qjm = this.chatOpts.qualityJudgeMode
    const qualityJudgeBlock = qjm
      ? `<quality_judge>\n${[
          '你当前是「质量判断」智能体，以下是本节点当前配置的完整评分标准、判断脚本与最近一次评分结果：',
          `- **综合通过规则**：先满足全部必过项，且加权综合分 ≥ ${qjm.passThreshold ?? 70}%`,
          `- **执行评分工具**：你已内置 \`run_quality_judge\` 工具，可直接对文本、图片/视频 URL 或本地路径、批量条目列表发起质检（支持 Jev 视觉/多维模型${qjm.jevConfig?.model ? `，全局已配置：\`${qjm.jevConfig.model}\`` : ''}、Python 脚本与 AI 评分），无需等待人工或外部手动触发。`,
          qjm.criteriaLocked
            ? '- **评分项编辑权限**：已锁定（只读，不可修改评分项与及格线，但仍可调用 `run_quality_judge` 执行评分、`list_quality_versions` / `commit_quality_version` 管理快照）'
            : '- **评分项编辑权限**：已解锁（可调用 `upsert_quality_criterion` / `delete_quality_criterion` / `set_quality_pass_threshold` 修改评分项与及格线；支持版本控制：`list_quality_versions` / `commit_quality_version` / `restore_quality_version` / `rollback_quality_version`，建议重大修改前后先提交版本）',
          `- **版本历史**：当前已保存 ${qjm.versions?.length ?? 0} 个评分表版本`,
          qjm.pendingReviewCount && qjm.pendingReviewCount > 0
            ? `- **当前状态**：有 ${qjm.pendingReviewCount} 条数据正在组件内等待人工评分`
            : '',
          '### 评分标准与脚本（两层结构：第一层决定谁来判，第二层为具体评分项）',
          ...(qjm.criteria ?? []).map((g, gIdx) => {
            const evMap: Record<string, string> = {
              agent: 'AI（当前智能体）',
              jev: `Jev 模型${g.jevModel ? `(${g.jevModel})` : ''}`,
              python: 'Python 脚本',
              human: `人工判断${g.aiPreReview !== false ? '（含 AI 预审）' : ''}`,
            }
            const lines: string[] = [
              `${gIdx + 1}. **${g.label}** \`[id: ${g.id}]\`（判断方式：${evMap[g.evaluator] ?? g.evaluator}，权重：${g.weight ?? 1}，${g.required !== false ? '必过' : '加权'}）`,
            ]
            if (g.instructions) lines.push(`   - 分组说明：${g.instructions}`)
            if (g.children && g.children.length > 0) {
              for (const c of g.children) {
                const ruleStr =
                  c.judgeType === 'choice'
                    ? `选项：[${(c.options ?? []).map((o) => `${o.key}${c.passOptions?.includes(o.key) ? '(通过)' : ''}`).join(' / ')}]`
                    : `打分：满分 ${c.maxScore ?? 5}，及格线 ${c.minScore ?? 3.5}`
                lines.push(
                  `   - 子项「${c.label}」\`[id: ${c.id}]\`（${ruleStr}，权重 ${c.weight ?? 1}，${c.required !== false ? '必过' : '加权'}）${c.instructions ? `：${c.instructions}` : ''}`,
                )
              }
            } else {
              const ruleStr =
                g.judgeType === 'choice'
                  ? `选项：[${(g.options ?? []).map((o) => `${o.key}${g.passOptions?.includes(o.key) ? '(通过)' : ''}`).join(' / ')}]`
                  : `打分：满分 ${g.maxScore ?? 5}，及格线 ${g.minScore ?? 3.5}`
              lines.push(`   - 评分规则：${ruleStr}`)
            }
            if (g.evaluator === 'python') {
              lines.push(
                g.pythonCode?.trim()
                  ? `   - Python 判断脚本：\n\`\`\`python\n${g.pythonCode.trim()}\n\`\`\``
                  : '   - Python 判断脚本：当前为空（首次运行时将由当前智能体自动编写并保存复用）',
              )
            }
            return lines.join('\n')
          }),
          qjm.lastResult
            ? `### 最近一次评分结果\n\`\`\`json\n${JSON.stringify(qjm.lastResult, null, 2).slice(0, 2400)}\n\`\`\``
            : '### 最近一次评分结果\n暂无运行评分记录。',
        ]
          .filter(Boolean)
          .join('\n\n')}\n</quality_judge>`
      : ''

    if (this.systemPromptTools.length > 0) {
      const override = await super.buildSystemPrompt()
      const sb = this.chatOpts.storyboard
      const sbOverrideScript = sb?.script?.trim() ? `<script>\n${sb.script.trim()}\n</script>` : ''
      return [override, qualityJudgeBlock, tunerBlock, goalBlock, csbBlock, cardListBlock, directorTimelineBlock, sbOverrideScript, summaryBlock].filter(Boolean).join('\n\n')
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
    return [base, qualityJudgeBlock, tunerBlock, goalBlock, sbBlock, csbBlock, cardListBlock, directorTimelineBlock, summaryBlock].filter(Boolean).join('\n\n')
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
      .filter(
        (m) =>
          (m.role === 'user' || m.role === 'assistant') &&
          m.content.trim() &&
          !(m.role === 'user' && (m.content.includes('## 已注入的记忆') || m.content.startsWith('[记忆 · '))),
      )
      .map((m) => ({ role: m.role, content: m.content }))

    // 记忆已统一通过 buildSystemPrompt 注入系统提示词，不再作为 user 消息塞入对话历史
    const effectiveHistory = cleanHistory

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

    this.flushPendingParentReports(Boolean(abortSignal?.aborted))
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
