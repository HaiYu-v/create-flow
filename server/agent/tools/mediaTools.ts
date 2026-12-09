import { z } from 'zod'
import type { PlanStep } from '../../../src/types/plan'
import {
  extractJevMatchKeys,
  readJevOptionsFromStep,
  recordJevVerdict,
  runJevBatchEvaluation,
  runJevSingleEvaluation,
  type JevEvalOptions,
  type JevMode,
} from '../../engine/executors/jev'
import { loadMaterialWorkbenchSnapshot } from '../../storage/materialWorkbench'
import { piTool as tool, type PiToolDef as Tool } from '../piRuntime'
import type { AgentToolHost } from '../types'

export function registerMediaTools(host: AgentToolHost, tools: Record<string, Tool>) {
  // 2.8 Material Library (素材列表) browse & select tools
  if (host.materialListTools.length > 0) {
    const resolveMatList = (listName?: string) =>
      (listName ? host.materialListTools.find((m) => m.name === listName) : undefined) ??
      host.materialListTools[0]

    const calcAspectRatio = (w: number, h: number): string => {
      if (!w || !h) return ''
      const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
      const g = gcd(Math.round(w), Math.round(h))
      return `${Math.round(w / g)}:${Math.round(h / g)}`
    }

    tools.browse_materials = tool({
      description:
        '浏览并筛选本地素材库（material.db）中的素材，返回完整元数据（id、名称、类型、扩展名、宽/高尺寸、宽高比、时长、标签、链接、缩略图封面与说明），同时返回素材库可用标签与当前「素材列表」节点已勾选的素材 ID。',
      inputSchema: z.object({
        listName: z.string().optional().describe('素材列表节点名称；仅连接 1 个时可省略'),
        keyword: z.string().optional().describe('关键词筛选（匹配名称、说明、标签或路径）'),
        kind: z.string().optional().describe('类型筛选：image / video / audio / other'),
        tag: z.string().optional().describe('按标签名称筛选'),
        orientation: z
          .enum(['landscape', 'portrait', 'square'])
          .optional()
          .describe('按画面方向筛选：landscape(横屏) / portrait(竖屏) / square(方图)'),
        limit: z.number().int().min(1).max(100).optional().describe('返回条数上限（默认 30，最大 100）'),
      }),
      execute: async ({ listName, keyword, kind, tag, orientation, limit }) => {
        const target = resolveMatList(listName)
        const snap = loadMaterialWorkbenchSnapshot()
        if (!snap.ok) {
          return { ok: false, error: snap.error || '无法读取本地素材库' }
        }
        const kw = keyword?.trim().toLowerCase() ?? ''
        const kindFilter = kind?.trim().toLowerCase() ?? ''
        const tagFilter = tag?.trim().toLowerCase() ?? ''
        const maxN = limit ?? 30

        let list = snap.assets
        if (kindFilter) {
          list = list.filter((a) => a.kind.toLowerCase() === kindFilter)
        }
        if (tagFilter) {
          list = list.filter((a) => a.tags.some((t) => t.name.toLowerCase().includes(tagFilter)))
        }
        if (orientation) {
          list = list.filter((a) => {
            if (!a.width || !a.height) return false
            if (orientation === 'landscape') return a.width > a.height
            if (orientation === 'portrait') return a.height > a.width
            return a.width === a.height
          })
        }
        if (kw) {
          list = list.filter((a) => {
            const hay = [a.name, a.description, a.link, ...a.tags.map((t) => t.name)].join(' ').toLowerCase()
            return hay.includes(kw)
          })
        }

        let currentSelectedIds: number[] = []
        if (target) {
          try {
            const parsed = JSON.parse(target.selectedAssets) as Array<{ id?: number }>
            if (Array.isArray(parsed)) {
              currentSelectedIds = parsed.map((x) => Number(x.id)).filter((n) => Number.isFinite(n))
            }
          } catch {
            /* ignore */
          }
        }

        host.pushLog(`[素材库] 浏览素材：命中 ${list.length} 条（返回前 ${Math.min(list.length, maxN)} 条）`)
        return {
          ok: true,
          totalInLibrary: snap.assets.length,
          matchedCount: list.length,
          currentSelectedIds,
          availableTags: snap.tags.map((t) => t.name),
          assets: list.slice(0, maxN).map((a) => ({
            id: a.id,
            name: a.name,
            kind: a.kind,
            ext: a.ext,
            width: a.width,
            height: a.height,
            aspectRatio: calcAspectRatio(a.width, a.height),
            duration: a.duration,
            size: a.size,
            rating: a.rating,
            link: a.link,
            cover: a.cover,
            description: a.description,
            tags: a.tags.map((t) => t.name),
          })),
        }
      },
    })

    tools.select_materials = tool({
      description:
        '将选中的素材（按 assetIds）写入已连入的「素材列表」节点中实时展示（包含缩略图、名称、标签与输出口），若节点已锁定则禁止修改。',
      inputSchema: z.object({
        listName: z.string().optional().describe('素材列表节点名称；仅连接 1 个时可省略'),
        assetIds: z.array(z.number().int()).describe('要选中并展示到素材列表节点的素材 ID 数组'),
        mode: z
          .enum(['replace', 'append'])
          .optional()
          .describe('replace（默认，替换当前已选）或 append（追加到当前已选）'),
      }),
      execute: async ({ listName, assetIds, mode }) => {
        const target = resolveMatList(listName)
        if (!target) return { ok: false, error: '未找到已连入的素材列表节点' }
        if (target.locked) {
          host.pushLog(`[素材库] 「${target.name}」已锁定，拒绝修改已选素材`)
          return { ok: false, error: `素材列表「${target.name}」已锁定，不可修改已选素材` }
        }
        const snap = loadMaterialWorkbenchSnapshot()
        if (!snap.ok) {
          return { ok: false, error: snap.error || '无法读取本地素材库' }
        }
        const byId = new Map(snap.assets.map((a) => [a.id, a]))

        type CompactAsset = {
          id: number
          name: string
          kind: string
          ext?: string
          link: string
          cover?: string
          description?: string
          tags?: string[]
        }

        let existing: CompactAsset[] = []
        if (mode === 'append') {
          try {
            const parsed = JSON.parse(target.selectedAssets) as unknown
            if (Array.isArray(parsed)) existing = parsed as CompactAsset[]
          } catch {
            existing = []
          }
        }

        const seen = new Set(existing.map((x) => x.id))
        const next: CompactAsset[] = [...existing]
        const missingIds: number[] = []
        for (const rawId of assetIds) {
          const id = Number(rawId)
          if (seen.has(id)) continue
          const asset = byId.get(id)
          if (!asset) {
            missingIds.push(id)
            continue
          }
          seen.add(id)
          next.push({
            id: asset.id,
            name: asset.name,
            kind: asset.kind,
            ext: asset.ext,
            link: asset.link,
            cover: asset.cover,
            description: asset.description,
            tags: asset.tags.map((t) => t.name),
          })
        }

        const serialized = JSON.stringify(next)
        target.selectedAssets = serialized
        host.emitWidgetSync(target.nodeId, 'selectedAssets', serialized)
        host.pushLog(`[素材库] 已向「${target.name}」推送展示 ${next.length} 个素材`)
        return {
          ok: true,
          listName: target.name,
          selectedCount: next.length,
          selected: next.map((a) => ({ id: a.id, name: a.name, kind: a.kind, link: a.link })),
          ...(missingIds.length > 0 ? { missingIds } : {}),
        }
      },
    })
  }


  // 2.13 Subtitle ASR tool (local Whisper GPU)
  if (host.subtitleAsrTools.length > 0) {
    const resolveAsr = (toolName?: string) =>
      (toolName ? host.subtitleAsrTools.find((t) => t.name === toolName) : undefined) ??
      host.subtitleAsrTools[0]

    const resolveMediaSource = (target: { nodeId: string; step: PlanStep }, mediaUrl?: string): string => {
      const direct = (mediaUrl ?? '').trim()
      if (direct) return direct
      const forwarded = host.getForwardedInputs(target.nodeId)
      if (forwarded.media?.trim()) return forwarded.media.trim()
      if (forwarded.video?.trim()) return forwarded.video.trim()
      if (forwarded.audio?.trim()) return forwarded.audio.trim()
      if (host.ctx.userVideos?.[0]?.url) return host.ctx.userVideos[0].url
      return ''
    }

    tools.transcribe_subtitles = tool({
      description:
        '使用本机 Whisper（CUDA 显卡加速）识别视频或音频中的语音，返回带时间码的 SRT 字幕、纯文本以及分段列表。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('字幕识别节点名称；仅连接 1 个时可省略'),
        mediaUrl: z
          .string()
          .optional()
          .describe('视频/音频路径或缓存 URL（如 /api/media/... 或本地路径）；若节点已连入上游音视频可省略'),
        language: z.string().optional().describe('可选语言代码，如 zh / en / ja / auto'),
        model: z.string().optional().describe('可选覆盖 Whisper 模型，如 small / medium / large-v3'),
      }),
      execute: async ({ toolName, mediaUrl, language, model }) => {
        const target = resolveAsr(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「字幕识别」节点' }
        const source = resolveMediaSource(target, mediaUrl)
        if (!source) {
          return {
            ok: false,
            error: '未提供 mediaUrl，且「字幕识别」节点未连入上游音视频；请先传入视频或音频路径/URL',
          }
        }
        host.pushLog(`[字幕识别] 正在使用本机 Whisper（CUDA）识别字幕…`)
        try {
          const callStep: PlanStep = {
            ...target.step,
            params: {
              ...target.step.params,
              ...(language ? { language } : {}),
              ...(model ? { model } : {}),
            },
          }
          const res = await host.ctx.runSubStep(
            callStep,
            { media: source },
            `${host.ctx.runId}-asr-${Date.now().toString(36)}`,
          )
          if (!res.handled) {
            return { ok: false, error: '字幕识别执行器未返回结果' }
          }
          const srt = res.outputs?.SRT ?? ''
          const text = res.outputs?.TEXT ?? ''
          let segments: unknown[] = []
          try {
            const parsed = JSON.parse(res.outputs?.SEGMENTS ?? '[]') as unknown
            if (Array.isArray(parsed)) segments = parsed
          } catch {
            /* ignore */
          }
          host.updateLastLog(`[字幕识别] 完成（共 ${segments.length} 条字幕）`)
          return {
            ok: true,
            count: segments.length,
            text,
            srt,
            segments,
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          host.updateLastLog(`[字幕识别] 失败：${msg}`)
          return { ok: false, error: msg }
        }
      },
    })
  }


  // 2.12 Video Read skill tools (contact-sheet overview + frame@ zoom-in)
  if (host.videoReadTools.length > 0) {
    const resolveVideoReader = (toolName?: string) =>
      (toolName ? host.videoReadTools.find((t) => t.name === toolName) : undefined) ??
      host.videoReadTools[0]

    const resolveVideoSource = (target: { nodeId: string; step: PlanStep }, videoUrl?: string): string => {
      const direct = (videoUrl ?? '').trim()
      if (direct) return direct
      const forwarded = host.getForwardedInputs(target.nodeId)
      if (forwarded.video?.trim()) return forwarded.video.trim()
      const defVideo = String(target.step.params?.defaultVideo ?? '').trim()
      if (defVideo) return defVideo
      if (host.ctx.userVideos?.[0]?.url) return host.ctx.userVideos[0].url
      return ''
    }

    tools.read_video_overview = tool({
      description:
        '使用「读视频」技能通过 FFmpeg 场景变化检测提取关键帧、拼装 42px 宫格图并调用视觉模型按时间线分析视频内容。返回带精确时间码的文字分析与宫格索引；若某时间点画面细节需要放大精看，可继续调用 inspect_video_frame。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('读视频节点名称；仅连接 1 个时可省略'),
        videoUrl: z
          .string()
          .optional()
          .describe('视频路径或缓存 URL（如 /api/media/... 或本地路径）；若读视频节点已连入上游视频可省略'),
        prompt: z.string().optional().describe('本次想重点分析的内容或问题'),
        quality: z.enum(['low', 'standard', 'high']).optional().describe('可选覆盖清晰度：low / standard / high'),
        mode: z.enum(['grid', 'scene']).optional().describe('可选覆盖模式：grid(多帧宫格) / scene(单帧场景)'),
        maxSheets: z.number().int().min(1).max(20).optional().describe('最多生成的宫格图数量（1-20）'),
      }),
      execute: async ({ toolName, videoUrl, prompt, quality, mode, maxSheets }) => {
        const target = resolveVideoReader(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「读视频」节点' }
        const source = resolveVideoSource(target, videoUrl)
        if (!source) {
          return {
            ok: false,
            error: '未提供 videoUrl，且「读视频」节点未连入上游视频；请先传入视频 URL 或本地路径',
          }
        }
        host.pushLog(`[读视频] 正在抽帧并分析视频…`)
        try {
          const callStep: PlanStep = {
            ...target.step,
            params: {
              ...target.step.params,
              __action: 'overview',
              ...(quality ? { quality } : {}),
              ...(mode ? { mode } : {}),
              ...(maxSheets ? { maxSheets } : {}),
            },
          }
          const res = await host.ctx.runSubStep(
            callStep,
            { video: source, ...(prompt?.trim() ? { prompt: prompt.trim() } : {}) },
            `${host.ctx.runId}-vread`,
          )
          if (res.outputs?.SHEETS) {
            host.emitWidgetSync(target.nodeId, 'sheetsJson', res.outputs.SHEETS)
          }
          const analysis = (res.outputs?.TEXT ?? res.previewText ?? '').trim()
          host.updateLastLog(`[读视频] 视频概览完成（${analysis.length} 字）`)
          return {
            ok: true,
            analysis: analysis.slice(0, 16_000),
            sheets: res.outputs?.SHEETS ? JSON.parse(res.outputs.SHEETS) : [],
          }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    })

    tools.inspect_video_frame = tool({
      description:
        '对视频指定时间点（秒）截取单张高清满幅画面，并用视觉模型精看细节（类似 frame@ 放大查看小字、代码、UI 或人物特写）。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('读视频节点名称；仅连接 1 个时可省略'),
        videoUrl: z.string().optional().describe('视频路径或缓存 URL；若读视频节点已连入上游视频可省略'),
        timestampSec: z.number().min(0).describe('要精看的视频时间点（单位：秒，例如 42.5）'),
        question: z.string().optional().describe('针对这一帧的具体提问，如读取屏幕文字或界面参数'),
      }),
      execute: async ({ toolName, videoUrl, timestampSec, question }) => {
        const target = resolveVideoReader(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「读视频」节点' }
        const source = resolveVideoSource(target, videoUrl)
        if (!source) {
          return { ok: false, error: '未提供 videoUrl，且「读视频」节点未连入上游视频' }
        }
        host.pushLog(`[读视频] 正在精看 ${timestampSec.toFixed(1)}s 单帧…`)
        try {
          const callStep: PlanStep = {
            ...target.step,
            params: {
              ...target.step.params,
              __action: 'inspect-frame',
              __timestampSec: timestampSec,
            },
          }
          const res = await host.ctx.runSubStep(
            callStep,
            { video: source, ...(question?.trim() ? { prompt: question.trim() } : {}) },
            `${host.ctx.runId}-vframe`,
          )
          const detail = (res.outputs?.TEXT ?? res.previewText ?? '').trim()
          host.updateLastLog(`[读视频] 单帧精看 @ ${res.outputs?.TIME_LABEL ?? `${timestampSec}s`} 完成`)
          return {
            ok: true,
            timeLabel: res.outputs?.TIME_LABEL ?? `${timestampSec}s`,
            frameUrl: res.outputs?.FRAME_URL ?? '',
            detail: detail.slice(0, 12_000),
          }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    })
  }

  // 2.13 Jev Judge skill tool (multimodal single + batch quality evaluation)
  if (host.jevJudgeTools.length > 0) {
    const resolveJevTool = (toolName?: string) =>
      (toolName ? host.jevJudgeTools.find((t) => t.name === toolName) : undefined) ??
      host.jevJudgeTools[0]

    tools.jev_judge = tool({
      description:
        '使用 Jev / Gemini Decisions API 对图片、视频（自动抽关键帧）及标题/描述进行多模态结构化质量判断。优先使用批量模式传入包含图片/视频、title、description 的完整对象列表 `items`；单条评估时请同时传 `media` 与包含标题和描述的 `text`，确保画面与文案信息一并参与评估。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('Jev 判断节点名称；仅连接 1 个时可省略'),
        media: z
          .union([z.string(), z.array(z.string())])
          .optional()
          .describe('单条评估时的图片/视频本地路径、/api/media/... 缓存路径或 URL（可传数组）'),
        text: z
          .string()
          .optional()
          .describe('单条评估时的标题、描述与上下文说明（建议与 media 一起传入）'),
        items: z
          .array(z.unknown())
          .optional()
          .describe('批量评估时的完整素材对象列表（推荐包含 image/video 路径、title、description 等字段）'),
        mode: z
          .enum(['noul', 'choice', 'score', 'multi'])
          .optional()
          .describe('可选覆盖判断模式；默认使用节点自身配置'),
        instructions: z
          .string()
          .optional()
          .describe('可选覆盖单问题模式下的判断问题'),
        threshold: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe('可选覆盖通过阈值（0~1）'),
        minScore: z
          .number()
          .positive()
          .optional()
          .describe('打分模式下可选覆盖及格分（如 3.5）'),
        topK: z
          .number()
          .int()
          .min(0)
          .max(100)
          .optional()
          .describe('批量评估时按分从高到低只取前 K 条（0 表示不限）'),
        concurrency: z
          .number()
          .int()
          .min(1)
          .max(8)
          .optional()
          .describe('批量评估并发数（1~8，默认 3）'),
      }),
      execute: async ({ toolName, media, text, items, mode, instructions, threshold, minScore, topK, concurrency }) => {
        const target = resolveJevTool(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「Jev 判断」节点' }

        try {
          const baseOpts = readJevOptionsFromStep(target.step)
          // 当 Jev 节点已配置多维质检规则（含必过项如无水印）时，不允许智能体私自覆盖 mode / threshold / minScore 绕过必过项
          const hasMultiRules = baseOpts.mode === 'multi' && (baseOpts.multiQuestions?.length ?? 0) > 0
          const opts: JevEvalOptions = {
            ...baseOpts,
            ...(!hasMultiRules && mode ? { mode: mode as JevMode } : {}),
            ...(!hasMultiRules && instructions?.trim() ? { instructions: instructions.trim() } : {}),
            ...(!hasMultiRules && threshold !== undefined ? { threshold } : {}),
            ...(!hasMultiRules && minScore !== undefined ? { minScore } : {}),
            ...(topK !== undefined ? { topK } : {}),
          }

          if (Array.isArray(items) && items.length > 0) {
            host.pushLog(`[Jev 质检] 正在批量评估 ${items.length} 条素材…`)
            const batch = await runJevBatchEvaluation(items, opts, concurrency ?? 3)
            // 按 runId 记录每条素材的真实 Jev 判决，供数据过滤执行器做代码级硬拦截
            for (const enriched of batch.items) {
              const jevMeta =
                enriched && typeof enriched === 'object' && !Array.isArray(enriched)
                  ? ((enriched as Record<string, unknown>)._jev as
                      | {
                          passed?: boolean
                          label?: string
                          error?: string
                          dimensions?: Array<{ label: string; required: boolean; passed: boolean }>
                        }
                      | undefined)
                  : undefined
              if (!jevMeta) continue
              const failedRequired = Array.isArray(jevMeta.dimensions)
                ? jevMeta.dimensions.filter((d) => d.required && !d.passed).map((d) => d.label)
                : []
              recordJevVerdict(host.ctx.runId, {
                passed: jevMeta.passed === true && !jevMeta.error,
                label: jevMeta.error ? `评估异常：${jevMeta.error}` : (jevMeta.label ?? ''),
                failedRequired,
                keys: extractJevMatchKeys(enriched),
              })
            }
            const topTag = batch.topK > 0 ? ` · Top ${batch.topK}` : ''
            host.updateLastLog(
              `[Jev 质检] 批量完成：通过 ${batch.passedCount}/${batch.total}${topTag}（已按分排序）`,
            )
            return {
              ok: true,
              batch: true,
              ...batch,
            }
          }

          const mediaRefs = Array.isArray(media)
            ? media.map((m) => m.trim()).filter(Boolean)
            : typeof media === 'string' && media.trim()
              ? [media.trim()]
              : []
          const rawText = (text ?? '').trim() || mediaRefs.join('\n')
          if (!rawText && mediaRefs.length === 0) {
            return { ok: false, error: '请提供 media（图片/视频路径）、text 或 items 参数' }
          }

          host.pushLog(`[Jev 质检] 正在评估素材${mediaRefs.length > 0 ? `（${mediaRefs.length} 个媒体）` : ''}…`)
          const result = await runJevSingleEvaluation(rawText, opts, mediaRefs)
          const failedRequired = Array.isArray(result.dimensions)
            ? result.dimensions.filter((d) => d.required && !d.passed).map((d) => d.label)
            : []
          recordJevVerdict(host.ctx.runId, {
            passed: result.passed,
            label: result.label,
            failedRequired,
            keys: extractJevMatchKeys(rawText, mediaRefs),
          })
          host.updateLastLog(`[Jev 质检] ${result.label}`)
          return {
            ok: true,
            passed: result.passed,
            winner: result.winner,
            label: result.label,
            score100: result.score100,
            expectedScore: result.expectedScore,
            maxScore: result.maxScore,
            minScore: result.minScore,
            probability: result.probability,
            confidence: result.confidence,
            dimensions: result.dimensions,
            mediaCount: result.mediaCount,
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          host.updateLastLog(`[Jev 质检] 失败：${msg}`)
          return { ok: false, error: msg }
        }
      },
    })
  }

}
