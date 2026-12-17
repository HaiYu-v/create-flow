import {randomUUID} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {foleyPresets, presetNames, renderFoley, type Preset} from '../../../src/utils/foleySynth'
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
import {
  BGM_STYLES,
  generateSandboxedBgm,
  generateSandboxedSfx,
  SFX_PRESETS,
} from '../../runners/audioSynthRunner'
import { runSandboxedFfmpeg, runSandboxedFfprobe } from '../../runners/ffmpegSandboxRunner'
import { clipLocalVideo, isWebPageVideoUrl, recordWebVideo } from '../../runners/videoSegmentRunner'
import { loadMaterialWorkbenchSnapshot } from '../../storage/materialWorkbench'
import {
  artifactUriFor,
  extractArtifactId,
  listRunArtifacts,
  putTempArtifact,
} from '../../storage/artifactStore'
import { saveStructuredMaterial, resolveStructuredMaterialPath, registerExistingMediaFile } from '../../storage/mediaCache'
import { piTool as tool, type PiToolDef as Tool } from '../piRuntime'
import type { AgentToolHost } from '../types'

export function registerMediaTools(host: AgentToolHost, tools: Record<string, Tool>) {
  // 2.0 通用「保存素材」工具（所有智能体默认可用，自动按统一目录规则落盘，支持将 artifact:// 临时文件晋升为正式素材）
  tools.save_material = tool({
    description:
      '将最终产出或需要保留的文件保存为正式素材（落盘到：工作流名称/数据流/组件名-组件id/yyyy-mm-dd~HH-mm-ss/素材名称）。支持从 artifact:// 临时文件句柄晋升、或从 /api/media/ 链接、本地路径、远程 URL、DataURL、文本/Base64 保存，返回统一 FileRef（uri + mediaUrl）。',
    inputSchema: z.object({
      filename: z.string().describe('素材名称（建议带扩展名，如 开场空镜.mp4、封面图.jpg、摘要.md）'),
      source: z
        .string()
        .optional()
        .describe('可选：待保存的 artifact://... 句柄、/api/media/... 链接、本地路径、data URL 或 http(s):// 链接'),
      content: z.string().optional().describe('可选：直接写入的 UTF-8 文本内容（如 JSON / Markdown / TXT / HTML）'),
      base64: z.string().optional().describe('可选：原始 Base64 编码二进制内容'),
      dataFlow: z.string().optional().describe('可选：所属数据流名称；如果没有数据流则不要传'),
      workflowName: z.string().optional().describe('可选：工作流名称；不传自动使用当前工作流名称'),
      batchTimestamp: z
        .string()
        .optional()
        .describe('可选：yyyy-mm-dd~HH-mm-ss；同一批次保存多个素材到同一目录时，可复用首次返回的 timestamp'),
    }),
    execute: async ({ filename, source, content, base64, dataFlow, workflowName, batchTimestamp }) => {
      const wf =
        workflowName?.trim() ||
        String(host.ctx.step.params?.__workflowName ?? '').trim() ||
        '默认工作流'
      const compName = host.ctx.step.title || host.ctx.step.id || '智能体'
      const compId = host.ctx.step.id || 'node'
      host.pushLog(`[保存素材] 正在保存「${filename}」…`)
      try {
        const saved = await saveStructuredMaterial({
          filename,
          source,
          content,
          base64,
          workflowName: wf,
          dataFlow: dataFlow?.trim() || undefined,
          componentName: compName,
          componentId: compId,
          timestamp: batchTimestamp?.trim() || undefined,
        })
        const assetId = extractArtifactId(saved.mediaUrl) || ''
        const uri = assetId ? artifactUriFor(assetId) : saved.mediaUrl
        host.updateLastLog(
          `[保存素材] 已保存：${saved.relativePath} (${(saved.sizeBytes / 1024).toFixed(1)} KB)`,
        )
        return {
          ok: true,
          uri,
          scope: 'asset' as const,
          fullPath: saved.fullPath,
          relativePath: saved.relativePath,
          dirPath: saved.dirPath,
          timestamp: saved.timestamp,
          mediaUrl: saved.mediaUrl,
          sizeBytes: saved.sizeBytes,
        }
      } catch (err) {
        host.updateLastLog(`[保存素材] 保存失败`)
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  })

  // 2.0b 运行期临时文件保存工具（中间产物写入 .runs/<runId>/，不污染正式素材库，可自动过期清理）
  tools.save_temp_file = tool({
    description:
      '将本次运行的中间产物/临时文件存入隔离临时区（素材目录/.runs/<runId>/），返回统一句柄 uri（artifact://...）和 mediaUrl（/api/media/...）。智能体之间传递临时文件请一律使用返回的 uri，不要传本机物理路径；流程结束或过期后会自动清理，不污染正式素材库。',
    inputSchema: z.object({
      filename: z.string().describe('临时文件名（建议带扩展名，如 draft.json、frame_01.png、clip.mp4）'),
      source: z
        .string()
        .optional()
        .describe('可选：来源 artifact://...、/api/media/...、本地路径、data URL 或 http(s):// 链接'),
      content: z.string().optional().describe('可选：直接写入的 UTF-8 文本内容'),
      base64: z.string().optional().describe('可选：原始 Base64 编码二进制内容'),
      mime: z.string().optional().describe('可选：显式指定 MIME 类型'),
    }),
    execute: async ({ filename, source, content, base64, mime }) => {
      const runId = host.ctx.runId || 'default-run'
      const producer = host.ctx.step.title || host.ctx.step.id || '智能体'
      host.pushLog(`[临时文件] 正在写入「${filename}」…`)
      try {
        const ref = await putTempArtifact({
          runId,
          filename,
          source,
          content,
          base64,
          mime,
          producer,
        })
        host.updateLastLog(
          `[临时文件] 已保存：${ref.name} -> ${ref.uri} (${(ref.sizeBytes / 1024).toFixed(1)} KB)`,
        )
        return {
          ok: true,
          uri: ref.uri,
          mediaUrl: ref.mediaUrl,
          id: ref.id,
          name: ref.name,
          kind: ref.kind,
          scope: ref.scope,
          mime: ref.mime,
          sizeBytes: ref.sizeBytes,
          runId: ref.runId,
        }
      } catch (err) {
        host.updateLastLog(`[临时文件] 写入失败`)
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  })

  // 2.0c 列出当前运行期产生的全部可用临时文件（防止找不到上游文件或猜路径）
  tools.list_run_files = tool({
    description:
      '列出当前工作流运行期间（runId）所有仍然有效的临时文件（含 uri、mediaUrl、文件名、类型、大小），便于直接引用上游智能体产出的文件。',
    inputSchema: z.object({}),
    execute: async () => {
      const runId = host.ctx.runId || 'default-run'
      const items = listRunArtifacts(runId)
      return {
        ok: true,
        runId,
        count: items.length,
        items,
      }
    },
  })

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

    let inspectFrameCallCount = 0
    const MAX_INSPECT_FRAME_CALLS = 3

    tools.read_video_overview = tool({
      description:
        '快速过本地或网上视频（网页视频免整片下载，通过 Ego 跳点抽帧；本地视频用 FFmpeg 场景切分），同质生成带时间码宫格图并调用视觉模型分析。支持可选片段 [startSec, endSec] 与细度 detail：coarse（粗看全片锁定 ≤60s 区间）、standard（标准）、fine（精看，区间长度不可超过精看上限，默认 60s；下载后的 ≤30s 本地视频可直接 fine 全段精看定位精确裁剪点）。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('读视频/视图抓取节点名称；仅连接 1 个时可省略'),
        videoUrl: z
          .string()
          .optional()
          .describe('本地视频路径、缓存 URL（/api/media/...）或网页视频链接（如 B站/抖音/YouTube/小红书等）；若节点已连入上游视频可省略'),
        startSec: z.number().min(0).optional().describe('可选：只看从第几秒开始的片段（不传默认从头）'),
        endSec: z.number().min(0).optional().describe('可选：只看到第几秒结束（fine 精看时 endSec - startSec 不得超过精看最大区间，默认 60s）'),
        detail: z
          .enum(['coarse', 'standard', 'fine'])
          .optional()
          .describe('细度：coarse(快速粗看全片)/standard(标准)/fine(在 ≤60s 区间内精看卡秒)'),
        prompt: z.string().optional().describe('本次想重点分析的内容或选段要求'),
        quality: z.enum(['low', 'standard', 'high']).optional().describe('可选覆盖清晰度：low / standard / high'),
        mode: z.enum(['grid', 'scene']).optional().describe('可选覆盖模式：grid(多帧宫格) / scene(单帧场景)'),
        maxSheets: z.number().int().min(1).max(20).optional().describe('最多生成的宫格图数量（1-20）'),
      }),
      execute: async ({ toolName, videoUrl, startSec, endSec, detail, prompt, quality, mode, maxSheets }) => {
        const target = resolveVideoReader(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「读视频/视图抓取」节点' }
        const source = resolveVideoSource(target, videoUrl)
        if (!source) {
          return {
            ok: false,
            error: '未提供 videoUrl，且节点未连入上游视频；请传入视频链接或本地路径',
          }
        }

        // 精读区间硬约束（代码层严格校验，超限直接报错拒绝，让 AI 按要求重新调用）
        const mcNode = host.mediaCaptureTools.find((m) => m.nodeId === target.nodeId)
        const fineMaxSec = mcNode?.fineScanMaxSec ?? 60
        if (startSec != null && endSec != null && endSec <= startSec) {
          return {
            ok: false,
            error: `参数错误：endSec(${endSec}s) 必须大于 startSec(${startSec}s)，请修正起止时间后重新调用。`,
          }
        }
        if (detail === 'fine') {
          if (isWebPageVideoUrl(source) && (startSec == null || endSec == null)) {
            return {
              ok: false,
              error: `网页视频精读（detail="fine"）必须显式传入不超过 ${fineMaxSec}s 的区间 [startSec, endSec]。请先用 detail="coarse" 粗看全片确认一个 ≤${fineMaxSec}s 的区间后再精读。`,
            }
          }
          if (startSec != null && endSec != null) {
            const reqSpan = Number((endSec - startSec).toFixed(2))
            if (reqSpan > fineMaxSec) {
              return {
                ok: false,
                error: `精读区间超限：你请求了 ${reqSpan}s（${startSec}s ~ ${endSec}s），超过允许的最大精读区间 ${fineMaxSec}s。请缩小区间至 ≤${fineMaxSec}s 后重新调用。`,
              }
            }
          }
        }

        const rangeLabel =
          startSec != null || endSec != null
            ? `（${startSec ?? 0}s-${endSec != null ? `${endSec}s` : '尾'}）`
            : '（全量）'
        host.pushLog(`[读视频] 正在${detail === 'fine' ? '精读' : detail === 'coarse' ? '粗看' : '分析'}${rangeLabel}…`)
        try {
          const callStep: PlanStep = {
            ...target.step,
            params: {
              ...target.step.params,
              __action: 'overview',
              fineScanMaxSec: fineMaxSec,
              ...(startSec != null ? { __startSec: startSec } : {}),
              ...(endSec != null ? { __endSec: endSec } : {}),
              ...(detail ? { detail } : {}),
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
          host.updateLastLog(`[读视频] 视频分析完成（${analysis.length} 字）`)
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
        '【低频兜底工具，单次任务最多调用 3 次】对指定秒数截取单张高清满幅画面，仅用于辨认小字或水印。定位时间段请直接用 read_video_overview(detail="fine", startSec, endSec) 一次看宫格，严禁反复调用本工具逐秒查帧。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('读视频/视图抓取节点名称；仅连接 1 个时可省略'),
        videoUrl: z.string().optional().describe('本地视频路径、缓存 URL 或网页视频链接'),
        timestampSec: z.number().min(0).describe('要精看的视频时间点（单位：秒，例如 42.5）'),
        question: z.string().optional().describe('针对这一帧的具体提问'),
      }),
      execute: async ({ toolName, videoUrl, timestampSec, question }) => {
        if (inspectFrameCallCount >= MAX_INSPECT_FRAME_CALLS) {
          return {
            ok: false,
            error: `单帧精看次数已达上限（${MAX_INSPECT_FRAME_CALLS} 次）。请改用 read_video_overview(detail="fine", startSec, endSec) 在 ≤60s 区间内一次性查看宫格定位时间段。`,
          }
        }
        const target = resolveVideoReader(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「读视频」节点' }
        const source = resolveVideoSource(target, videoUrl)
        if (!source) {
          return { ok: false, error: '未提供 videoUrl，且「读视频」节点未连入上游视频' }
        }
        inspectFrameCallCount += 1
        host.pushLog(`[读视频] 正在精看 ${timestampSec.toFixed(1)}s 单帧（${inspectFrameCallCount}/${MAX_INSPECT_FRAME_CALLS}）…`)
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

  // 2.12b Media Capture (视图抓取) local clip & web video segment recording tools
  if (host.mediaCaptureTools.length > 0) {
    const resolveCaptureTool = (toolName?: string) =>
      (toolName ? host.mediaCaptureTools.find((t) => t.name === toolName) : undefined) ??
      host.mediaCaptureTools[0]

    tools.clip_local_video = tool({
      description:
        '截取本地视频的指定片段（FFmpeg 秒级精准裁剪），常用于将下载好的 ≤30s 区间视频精剪为 10~20s 的干净素材，输出标准 MP4 并统一保存到素材目录。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('视图抓取节点名称；仅连接 1 个时可省略'),
        source: z.string().describe('本地视频路径或 /api/media/... 缓存 URL'),
        startSec: z.number().min(0).describe('起始时间（秒）'),
        durationSec: z.number().min(1).max(60).optional().describe('裁剪时长（秒），建议 10~20 秒，默认 15 秒'),
        endSec: z.number().min(0).optional().describe('结束时间（秒），若传入则优先按 endSec - startSec 计算时长'),
        maxHeight: z.number().min(0).max(2160).optional().describe('画质上限（如 720 / 1080 / 0=原画），不传默认用节点配置'),
        withAudio: z.boolean().optional().describe('是否保留原声，不传默认用节点配置'),
      }),
      execute: async ({ toolName, source, startSec, durationSec, endSec, maxHeight, withAudio }) => {
        const target = resolveCaptureTool(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「视图抓取」节点' }
        const dur = durationSec ?? 15
        host.pushLog(`[视图抓取] 正在裁剪本地视频 ${startSec}s 起约 ${endSec ? (endSec - startSec).toFixed(1) : dur}s…`)
        try {
          const res = await clipLocalVideo({
            source,
            startSec,
            durationSec: dur,
            endSec,
            maxHeight: maxHeight ?? target.clipMaxHeight,
            withAudio: withAudio ?? target.clipWithAudio,
            nodeTitle: target.name,
          })
          host.updateLastLog(
            `[视图抓取] 本地裁剪完成：${res.durationSec}s (${(res.sizeBytes / 1024 / 1024).toFixed(2)} MB)`,
          )
          return { ok: true, ...res }
        } catch (err) {
          host.updateLastLog(`[视图抓取] 本地裁剪失败`)
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    })

    tools.record_web_video = tool({
      description:
        '下载/录制网上视频的指定区间（严禁整片下载，单次最多 30 秒，超限直接报错拒绝），自动按「极速截流 -> Ego 页面内录 -> CDP 区域录屏」降级，输出标准 MP4 存入素材目录。下载后可继续精读并调用 clip_local_video 精剪为 10~20s 素材。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('视图抓取节点名称；仅连接 1 个时可省略'),
        url: z.string().describe('网页视频链接或视频流 URL'),
        startSec: z.number().min(0).describe('起始时间（秒）'),
        durationSec: z.number().min(1).optional().describe('下载/录制时长（秒，不得超过最大下载区间，硬上限 30 秒）'),
        endSec: z.number().min(0).optional().describe('结束时间（秒），若传入则按 endSec - startSec 计算，超限直接报错'),
        minHeight: z.number().min(0).max(2160).optional().describe('画质下限（480 / 720 / 1080 / 1440=2K / 0=原画），不传默认用节点配置'),
        maxHeight: z.number().min(0).max(2160).optional().describe('画质上限（480 / 720 / 1080 / 1440=2K / 0=原画），不传默认用节点配置'),
        withAudio: z.boolean().optional().describe('是否保留原声，不传默认用节点配置'),
      }),
      execute: async ({ toolName, url, startSec, durationSec, endSec, minHeight, maxHeight, withAudio }) => {
        const target = resolveCaptureTool(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「视图抓取」节点' }
        const maxDl = Math.min(30, target.maxDownloadSec)
        if (endSec != null && endSec <= startSec) {
          return {
            ok: false,
            error: `参数错误：endSec(${endSec}s) 必须大于 startSec(${startSec}s)，请修正起止时间后重新调用。`,
          }
        }
        const rawDur =
          endSec != null
            ? Number((endSec - startSec).toFixed(2))
            : durationSec != null
              ? Number(durationSec.toFixed(2))
              : Math.min(20, maxDl)
        if (rawDur <= 0) {
          return {
            ok: false,
            error: `参数错误：下载时长必须大于 0 秒（当前为 ${rawDur}s）。`,
          }
        }
        if (rawDur > maxDl) {
          return {
            ok: false,
            error: `下载区间超限：你请求下载 ${rawDur}s（${startSec}s ~ ${Number((startSec + rawDur).toFixed(2))}s），超过允许的最大下载区间 ${maxDl}s（硬上限 30s）。请先用 read_video_overview(detail="fine") 精读缩小范围，确保下载时长 ≤${maxDl}s 后重新调用。`,
          }
        }
        const minH = minHeight ?? target.clipMinHeight
        const maxH = maxHeight ?? target.clipMaxHeight
        const fmtH = (h: number) => (h === 0 ? '原画' : h === 1440 ? '2K' : `${h}p`)
        const resLabel = minH === maxH ? fmtH(maxH) : `${fmtH(minH)}~${fmtH(maxH)}`
        host.pushLog(
          `[视图抓取] 正在获取网上视频区间 ${startSec}s 起 ${rawDur}s (${resLabel}，上限 ${maxDl}s)…`,
        )
        try {
          const res = await recordWebVideo({
            url,
            startSec,
            durationSec: rawDur,
            maxDurationSec: maxDl,
            minHeight: minH,
            maxHeight: maxH,
            withAudio: withAudio ?? target.clipWithAudio,
            timeoutMs: target.timeoutMs,
            nodeTitle: target.name,
          })
          host.updateLastLog(
            `[视图抓取] 网上视频录制完成 [${res.method}]：${res.durationSec}s (${(res.sizeBytes / 1024 / 1024).toFixed(2)} MB)`,
          )
          return { ok: true, ...res }
        } catch (err) {
          host.updateLastLog(`[视图抓取] 网上视频录制失败`)
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    })
  }

  // 2.12c Sandboxed FFmpeg / FFprobe skill tools (no shell, no network, media-dir only)
  if (host.ffmpegTools.length > 0) {
    const resolveFfmpegTool = (toolName?: string) =>
      (toolName ? host.ffmpegTools.find((t) => t.name === toolName) : undefined) ??
      host.ffmpegTools[0]

    tools.ffprobe_media = tool({
      description:
        '【FFmpeg 沙箱】探测素材目录内音视频文件的时长、分辨率、帧率、编码格式与音轨信息（禁止访问外部磁盘与网络地址）。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('FFmpeg 技能节点名称；仅连接 1 个时可省略'),
        inputPath: z.string().describe('素材目录内的本地文件路径、相对路径或 /api/media/... 缓存 URL'),
      }),
      execute: async ({ toolName, inputPath }) => {
        const target = resolveFfmpegTool(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「FFmpeg 技能」节点' }
        host.pushLog(`[FFmpeg] 探测媒体信息：${inputPath.slice(-60)}`)
        try {
          const info = await runSandboxedFfprobe({
            inputPath,
            timeoutMs: Math.min(30_000, target.timeoutMs),
          })
          host.updateLastLog(
            `[FFmpeg] 探测完成：${info.durationSec}s · ${info.width}x${info.height} · ${info.hasAudio ? '有声' : '无声'}`,
          )
          return { ok: true, ...info }
        } catch (err) {
          host.updateLastLog(`[FFmpeg] 探测失败`)
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    })

    tools.run_ffmpeg = tool({
      description:
        '【FFmpeg 沙箱】安全执行 FFmpeg 视频/音频裁剪、拼接、画面裁切（crop）、缩放（scale）、静音、变速、转码等操作。严禁在 args 中传入 -i 或输出路径；输入文件通过 inputs 传入（仅限素材目录内），输出已由沙箱按素材命名规则自动落盘并注册返回 mediaUrl（/api/media/... 直链），严禁对产出文件再重复调用 save_material。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('FFmpeg 技能节点名称；仅连接 1 个时可省略'),
        inputs: z
          .array(z.string())
          .min(1)
          .max(12)
          .describe('输入文件列表（素材目录内路径或 /api/media/... 缓存 URL），沙箱会依次转为 -i 参数'),
        inputArgs: z
          .array(z.string())
          .optional()
          .describe('可选：放在第一个 -i 之前的输入选项数组（如快速定位 ["-ss", "12.5"]）'),
        args: z
          .array(z.string())
          .describe(
            '放在 -i 之后、输出文件之前的 FFmpeg 处理参数数组，例如 ["-t", "15", "-vf", "scale=-2:1080", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-movflags", "+faststart"]',
          ),
        outputFilename: z.string().describe('输出素材文件名（带扩展名，如 裁剪片段_01.mp4）'),
        dataFlow: z.string().optional().describe('可选：所属数据流名称；无则不传'),
        batchTimestamp: z
          .string()
          .optional()
          .describe('可选：yyyy-mm-dd~HH-mm-ss；同批次输出想放进同一目录时复用'),
      }),
      execute: async ({ toolName, inputs, inputArgs, args, outputFilename, dataFlow, batchTimestamp }) => {
        const target = resolveFfmpegTool(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「FFmpeg 技能」节点' }
        const wf = String(host.ctx.step.params?.__workflowName ?? '').trim() || '默认工作流'
        const compName = host.ctx.step.title || host.ctx.step.id || '智能体'
        const compId = host.ctx.step.id || 'node'
        host.pushLog(`[FFmpeg] 正在处理并输出「${outputFilename}」…`)
        try {
          const res = await runSandboxedFfmpeg({
            inputs,
            inputArgs,
            args,
            outputFilename,
            workflowName: wf,
            dataFlow: dataFlow?.trim() || undefined,
            componentName: compName,
            componentId: compId,
            batchTimestamp: batchTimestamp?.trim() || undefined,
            timeoutMs: target.timeoutMs,
          })
          host.updateLastLog(
            `[FFmpeg] 处理完成：${res.relativePath}（${res.durationSec}s / ${(res.sizeBytes / 1024 / 1024).toFixed(2)} MB）`,
          )
          return { ok: true, ...res }
        } catch (err) {
          host.updateLastLog(`[FFmpeg] 执行失败`)
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    })
  }

  // 2.12d Sandboxed SFX & BGM offline synthesizer tools (zero shell, zero network, structured media-dir output)
  if (host.sfxTools.length > 0) {
    const resolveSfxTool = (toolName?: string) =>
      (toolName ? host.sfxTools.find((t) => t.name === toolName) : undefined) ??
      host.sfxTools[0]

    tools.generate_foley = tool({
      description: '离线合成环境声、动作音与多事件时间轴，返回立体声 WAV 的 mediaUrl。单音也传一个 events 元素。每个事件用 time 秒或 frame 帧定位，允许叠加。预设：' +
        presetNames.map(name => name + '(' + foleyPresets[name][0] + ')').join('、'),
      inputSchema: z.object({
        toolName: z.string().optional().describe('音效生成节点名称'),
        events: z.array(z.object({
          preset: z.enum(presetNames as [Preset, ...Preset[]]),
          time: z.number().min(0).max(120).optional().describe('起点秒数，默认 0，与 frame 二选一'),
          frame: z.number().int().min(0).optional().describe('从 0 开始的绝对帧号'),
          durationSec: z.number().min(.05).max(120).optional().describe('持续声长度或短音截断时长，秒'),
          pan: z.number().min(-1).max(1).optional().describe('声像，-1 左，0 中，1 右'),
          volume: z.number().min(0).max(1).optional().describe('相对音量，默认 1'),
        }).strict()).min(1).max(512).describe('按时间排列的声音，累计时长不超过 480 秒'),
        fps: z.number().min(1).max(120).optional().describe('帧率，默认 30'),
        durationSec: z.number().min(.05).max(120).optional().describe('整轨时长，默认到最后一个声音结束，最多 120 秒'),
        volume: z.number().min(0).max(1).optional().describe('总音量，默认 0.85'),
        seed: z.number().int().min(0).max(4294967295).optional().describe('固定随机种子可复现声音'),
        outputFilename: z.string().max(100).optional(),
        dataFlow: z.string().optional(),
        batchTimestamp: z.string().optional(),
      }).strict(),
      execute: async ({toolName, outputFilename, dataFlow, batchTimestamp, ...plan}) => {
        const target = toolName ? host.sfxTools.find(t => t.name === toolName) : host.sfxTools[0]
        if (!target) return {ok:false, error:'未找到已连接的音效生成节点'}
        host.pushLog(`[音效生成] 正在合成 ${plan.events.length} 个声音…`)
        try {
          const {wav, ...info} = renderFoley(plan)
          const name = outputFilename?.trim().replace(/\.wav$/i,'') || foleyPresets[plan.events[0].preset][0]
          const path = resolveStructuredMaterialPath({
            workflowName: String(host.ctx.step.params?.__workflowName || '默认工作流'),
            componentName: target.name, componentId: target.nodeId, dataFlow, timestamp: batchTimestamp,
            filename: name + '-' + randomUUID().slice(0,8) + '.wav',
          })
          await writeFile(path.fullPath, new Uint8Array(wav), {flag:'wx'})
          const mediaUrl = registerExistingMediaFile({...path, model:'ts-foley', prompt:name, nodeTitle:target.name})
          if (!mediaUrl) throw Error('音效已保存但未能登记素材：' + path.relativePath)
          host.emitWidgetSync(target.nodeId,'latestAudio',mediaUrl)
          host.updateLastLog(`[音效生成] 已生成 ${info.durationSec} 秒 · ${path.relativePath}`)
          return {ok:true, ...path, ...info, sizeBytes:wav.byteLength, mediaUrl}
        } catch (error) {
          host.updateLastLog('[音效生成] 合成失败')
          return {ok:false,error:error instanceof Error ? error.message : String(error)}
        }
      },
    })

    tools.generate_sfx = tool({
      description:
        '【SFX 沙箱】纯离线程序化合成转场与强调音效 WAV（零联网、零 Shell），自动按统一素材命名规则落盘到素材目录。支持预设：whoosh(转场呼啸)、pop(弹出)、chime(重点叮声)、click(轻点)、riser(悬念推进)、success(完成)、impact(重音)、typing(打字)。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('音效生成节点名称；仅连接 1 个时可省略'),
        preset: z
          .enum(SFX_PRESETS as unknown as [string, ...string[]])
          .describe('音效预设：whoosh / pop / chime / click / riser / success / impact / typing'),
        durationSec: z.number().min(0.1).optional().describe('可选时长（秒，上限 4 秒，超限直接报错）'),
        volume: z.number().min(0.1).max(1).optional().describe('音量（0.1~1，默认 0.85）'),
        outputFilename: z.string().optional().describe('输出文件名（如 转场呼啸.wav；自动规范化为 .wav）'),
        dataFlow: z.string().optional().describe('可选：所属数据流名称；无则不传'),
        batchTimestamp: z.string().optional().describe('可选：yyyy-mm-dd~HH-mm-ss，同批次复用目录'),
      }),
      execute: async ({ toolName, preset, durationSec, volume, outputFilename, dataFlow, batchTimestamp }) => {
        const target = resolveSfxTool(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「音效生成」节点' }
        const wf = String(host.ctx.step.params?.__workflowName ?? '').trim() || '默认工作流'
        const compName = host.ctx.step.title || host.ctx.step.id || '智能体'
        const compId = host.ctx.step.id || 'node'
        host.pushLog(`[SFX] 正在合成音效（${preset}）…`)
        try {
          const res = await generateSandboxedSfx({
            preset,
            durationSec,
            volume,
            outputFilename,
            workflowName: wf,
            dataFlow: dataFlow?.trim() || undefined,
            componentName: compName,
            componentId: compId,
            batchTimestamp: batchTimestamp?.trim() || undefined,
          })
          host.updateLastLog(
            `[SFX] 音效已生成：${res.relativePath}（${res.durationSec}s / ${(res.sizeBytes / 1024).toFixed(1)} KB）`,
          )
          return { ok: true, ...res }
        } catch (err) {
          host.updateLastLog(`[SFX] 音效合成失败`)
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    })

    tools.generate_bgm = tool({
      description:
        '【SFX 沙箱】纯离线程序化合成背景音乐 BGM（WAV，零联网、零 Shell、自带淡入淡出），自动按统一素材命名规则落盘到素材目录。支持风格：lofi(柔和解说)、tech(科技感)、ambient(空灵氛围)、upbeat(轻快种草)、cinematic(大气史诗)、suspense(悬疑紧张)。',
      inputSchema: z.object({
        toolName: z.string().optional().describe('音效生成节点名称；仅连接 1 个时可省略'),
        style: z
          .enum(BGM_STYLES as unknown as [string, ...string[]])
          .describe('BGM 风格：lofi / tech / ambient / upbeat / cinematic / suspense'),
        durationSec: z.number().min(5).optional().describe('时长（秒，5~120 秒，超限直接报错；不传默认用节点配置）'),
        bpm: z.number().min(60).max(160).optional().describe('可选节奏速度 BPM（60~160）'),
        volume: z.number().min(0.1).max(1).optional().describe('音量（0.1~1，默认 0.75）'),
        fadeInSec: z.number().min(0).max(10).optional().describe('淡入时长（秒，默认 1.2）'),
        fadeOutSec: z.number().min(0).max(15).optional().describe('淡出时长（秒，默认 1.8）'),
        outputFilename: z.string().optional().describe('输出文件名（如 背景音乐_lofi.wav；自动规范化为 .wav）'),
        dataFlow: z.string().optional().describe('可选：所属数据流名称；无则不传'),
        batchTimestamp: z.string().optional().describe('可选：yyyy-mm-dd~HH-mm-ss，同批次复用目录'),
      }),
      execute: async ({
        toolName,
        style,
        durationSec,
        bpm,
        volume,
        fadeInSec,
        fadeOutSec,
        outputFilename,
        dataFlow,
        batchTimestamp,
      }) => {
        const target = resolveSfxTool(toolName)
        if (!target) return { ok: false, error: '未找到已连入的「音效生成」节点' }
        const wf = String(host.ctx.step.params?.__workflowName ?? '').trim() || '默认工作流'
        const compName = host.ctx.step.title || host.ctx.step.id || '智能体'
        const compId = host.ctx.step.id || 'node'
        const dur = durationSec ?? target.defaultBgmSec
        host.pushLog(`[SFX] 正在合成 ${style} 风格 BGM（${dur}s）…`)
        try {
          const res = await generateSandboxedBgm({
            style,
            durationSec: dur,
            bpm,
            volume,
            fadeInSec,
            fadeOutSec,
            outputFilename,
            workflowName: wf,
            dataFlow: dataFlow?.trim() || undefined,
            componentName: compName,
            componentId: compId,
            batchTimestamp: batchTimestamp?.trim() || undefined,
          })
          host.updateLastLog(
            `[SFX] BGM 已生成：${res.relativePath}（${res.durationSec}s / ${res.bpm} BPM / ${(res.sizeBytes / 1024 / 1024).toFixed(2)} MB）`,
          )
          return { ok: true, ...res }
        } catch (err) {
          host.updateLastLog(`[SFX] BGM 合成失败`)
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
