import { generateAudio } from '../../runners/generateAudio'
import type { PlanStep } from '../../../src/types/plan'
import { parseEditorProject } from '../../../src/types/videoEditor'
import { piCompleteText, piRunAgent, piStreamText } from '../../agent/piRuntime'
import { parseBoundAgentTools, VideoDownloadReactAgent } from '../../agent/index'
import { renderVideoEditorProject } from '../../runners/videoEditorRenderer'
import { extractFirstVideoUrl } from '../../runners/videoDownloadRunner'
import {
  extractSingleVideoFrame,
  extractVideoContactSheets,
  formatTimecode,
  type VideoReadDetail,
  type VideoReadMode,
  type VideoReadQuality,
} from '../../runners/videoReadRunner'
import { getWechatAccountStatus, pollWechatUpdates, sendWechatTextMessage } from '../../runners/wechatIlink'
import { runLocalWhisperGpu } from '../../runners/whisperRunner'
import {
  buildLanguageModel,
  callAiText,
  getApiConfig,
  paramStr,
  type AutoExecuteResult,
  type ExecutorContext,
  type NodeExecutor,
} from '../llmClient'
import { resolveUploadFilePath } from './publish'

async function execVideoEditor(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const project = parseEditorProject(paramStr(step, 'project'))
      if (project.clips.length === 0) {
        // Fallback: if timeline is empty but an upstream video/image was connected, render it directly
        const fallbackMedia = Object.entries(resolvedInputs)
          .filter(([k, v]) => (k === 'media' || k.startsWith('media#')) && v.trim())
          .map(([, v]) => v.trim())
        const fallbackAudios = Object.entries(resolvedInputs)
          .filter(([k, v]) => (k === 'audio' || k.startsWith('audio#')) && v.trim())
          .map(([, v]) => v.trim())

        let cursor = 0
        fallbackMedia.forEach((src, i) => {
          const lower = src.toLowerCase().split(/[?#]/)[0]
          const isVideo =
            lower.startsWith('data:video/') ||
            /\/api\/media\/vid-/i.test(lower) ||
            /\.(mp4|webm|mov|m4v)$/.test(lower)
          project.clips.push({
            id: `auto-v-${i + 1}`,
            kind: isVideo ? 'video' : 'image',
            track: 0,
            name: `素材 ${i + 1}`,
            src,
            start: cursor,
            duration: 3.5,
            trimStart: 0,
            opacity: 1,
            volume: 1,
            motion: isVideo ? 'none' : 'auto-alternate',
          })
          cursor += 3.5
        })
        let aCursor = 0
        fallbackAudios.forEach((src, i) => {
          project.clips.push({
            id: `auto-a-${i + 1}`,
            kind: 'audio',
            track: 0,
            name: `音频 ${i + 1}`,
            src,
            start: aCursor,
            duration: 3.5,
            trimStart: 0,
            volume: 1,
          })
          aCursor += 3.5
        })
      }

      if (project.clips.length === 0) {
        throw new Error(`节点「${step.title}」时间轴为空，请先打开剪辑器导入素材`)
      }

      const rendered = await renderVideoEditorProject({
        project,
        nodeTitle: step.title,
      })

      return {
        handled: true,
        outputs: { VIDEO: rendered.url },
        logMessage: `FFmpeg 多轨导出完成（${rendered.clipCount} 个片段，${rendered.durationSec.toFixed(1)}s）`,
      }
}

async function execVideoDownload(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const rawUrlInput = (resolvedInputs.url ?? '').trim() || paramStr(step, 'url')
      const sourceUrl = extractFirstVideoUrl(rawUrlInput)
      if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) {
        throw new Error(
          rawUrlInput
            ? `未在输入文本中识别到合法的视频链接：${rawUrlInput.slice(0, 80)}`
            : '请输入或连入待下载的视频链接',
        )
      }
      const qualityRaw = paramStr(step, 'quality', 'best')
      const quality: 'best' | '1080p' | '720p' =
        qualityRaw === '1080p' || qualityRaw === '720p' ? qualityRaw : 'best'
      const rawMaxSteps = Number(step.params?.maxSteps)
      const maxSteps =
        Number.isFinite(rawMaxSteps) && rawMaxSteps >= 2 ? Math.min(500, Math.round(rawMaxSteps)) : 200
      const cfg = getApiConfig(step)
      if (!cfg) throw new Error('请先为「视频下载」选择已配置 API Key 的文本模型')
      const modelId = paramStr(step, 'model')
      const providerId = paramStr(step, 'modelProvider', 'custom')
      const model = buildLanguageModel(cfg, modelId, providerId, runId, step.id)
      const boundTools = parseBoundAgentTools(step)

      const dlAgent = new VideoDownloadReactAgent(
        {
          step,
          resolvedInputs,
          runId,
          model,
          maxSteps,
          userPrompt:
            rawUrlInput !== sourceUrl
              ? `请下载以下视频并缓存到本地媒体库：\n链接：${sourceUrl}\n原始消息：${rawUrlInput}`
              : `请下载以下视频并缓存到本地媒体库：${sourceUrl}`,
          boundTools,
          runSubStep: (subStep, subInputs, subRunId) => runSubStep(subStep, subInputs, subRunId),
          onStreamText,
          onStepOutputs,
        },
        { sourceUrl, quality },
      )
      return await dlAgent.execute()
}

async function execSubtitleAsr(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const mediaSource = (
        resolvedInputs.media ??
        resolvedInputs.video ??
        resolvedInputs.audio ??
        ''
      ).trim()
      if (!mediaSource) {
        throw new Error('缺少音视频输入：请将视频或音频节点连入「字幕识别」的输入口')
      }
      const model = paramStr(step, 'model', 'small') || 'small'
      const language = paramStr(step, 'language', 'auto') || 'auto'
      const initialPrompt = (resolvedInputs.prompt ?? '').trim() || paramStr(step, 'initialPrompt')
      const vadRaw = step.params?.vadFilter
      const vadFilter = vadRaw === false || vadRaw === 'false' ? false : true

      onStreamText?.(`正在启动本机 Whisper（${model} · CUDA）…`)
      const res = await runLocalWhisperGpu({
        mediaSource,
        model,
        language,
        initialPrompt,
        vadFilter,
        onProgress: (msg) => onStreamText?.(msg),
      })

      const segmentsJson = JSON.stringify(res.segments)
      const metaJson = JSON.stringify({
        model: res.model,
        device: res.device,
        computeType: res.computeType,
        language: res.language,
        duration: res.duration,
        count: res.segments.length,
      })
      onStepOutputs?.({
        SRT: res.srt,
        TEXT: res.text,
        SEGMENTS: segmentsJson,
        __SYNC_WIDGETS__: JSON.stringify([
          { nodeId: step.id, key: 'srtText', value: res.srt },
          { nodeId: step.id, key: 'segmentsJson', value: segmentsJson },
          { nodeId: step.id, key: 'metaJson', value: metaJson },
        ]),
      })

      return {
        handled: true,
        outputs: {
          SRT: res.srt,
          TEXT: res.text,
          SEGMENTS: segmentsJson,
        },
        previewText: res.srt || res.text,
        logMessage: `字幕识别完成（${res.model} · ${res.device}/${res.computeType} · ${res.language || 'auto'} · 共 ${res.segments.length} 条）`,
      }
}

async function execVideoRead(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const videoSource = (resolvedInputs.video ?? '').trim()
      if (!videoSource) {
        throw new Error('缺少视频输入：请将上游视频输出（如「视频下载」）连入「读视频」的 video 端口')
      }
      const cfg = getApiConfig(step)
      if (!cfg) throw new Error('请先为「读视频」选择已配置 API Key 的视觉模型')
      const modelId = paramStr(step, 'model')
      if (!modelId) throw new Error('请先为「读视频」选择一个视觉模型')
      const providerId = paramStr(step, 'modelProvider', 'custom')
      const model = buildLanguageModel(cfg, modelId, providerId, runId, step.id)

      const action = paramStr(step, '__action', 'overview')
      const rawEgoTimeoutSec = Number(step.params?.timeoutSec)
      const egoTimeoutMs =
        Number.isFinite(rawEgoTimeoutSec) && rawEgoTimeoutSec >= 10
          ? Math.min(600, Math.round(rawEgoTimeoutSec)) * 1000
          : 300_000
      if (action === 'inspect-frame') {
        const tsSec = Math.max(0, Number(step.params?.__timestampSec ?? 0) || 0)
        const question =
          (resolvedInputs.prompt ?? '').trim() ||
          paramStr(step, 'prompt') ||
          `请仔细观察 ${formatTimecode(tsSec)} 这一帧的高清画面，详细描述其中的文字、人物动作、界面细节或关键元素。`
        onStreamText?.(`正在截取 ${formatTimecode(tsSec)} 高清单帧…`)
        const frame = await extractSingleVideoFrame({
          videoSource,
          timestampSec: tsSec,
          width: 1260,
          egoTimeoutMs,
          nodeTitle: step.title,
        })
        onStreamText?.(`已截取 ${frame.timeLabel} 单帧，正在调用视觉模型精看…`)
        const { text } = await piCompleteText({
          bundle: model,
          temperature: 0.2,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `这是视频在 ${frame.timeLabel}（${frame.timeSec.toFixed(1)}s）处的高清满幅单帧截图。\n\n${question}`,
                },
                { type: 'image', image: frame.dataUrl },
              ],
            },
          ],
        })
        const finalText = text.trim()
        return {
          handled: true,
          outputs: {
            TEXT: finalText,
            FRAME_URL: frame.url,
            TIME_LABEL: frame.timeLabel,
          },
          previewUrl: frame.url,
          previewText: finalText,
          logMessage: `读视频精看 @ ${frame.timeLabel} 完成（${finalText.length} 字）`,
        }
      }

      const qualityRaw = paramStr(step, 'quality', '')
      const quality: VideoReadQuality | undefined =
        qualityRaw === 'low' || qualityRaw === 'standard' || qualityRaw === 'high'
          ? qualityRaw
          : undefined
      const detailRaw = paramStr(step, 'detail', '')
      const detail: VideoReadDetail | undefined =
        detailRaw === 'coarse' || detailRaw === 'standard' || detailRaw === 'fine'
          ? detailRaw
          : undefined
      const modeRaw = paramStr(step, 'mode', 'grid')
      const mode: VideoReadMode = modeRaw === 'scene' ? 'scene' : 'grid'
      const rawMaxSheets = Number(step.params?.maxSheets)
      const maxSheets =
        Number.isFinite(rawMaxSheets) && rawMaxSheets >= 1
          ? Math.min(20, Math.round(rawMaxSheets))
          : undefined
      const rawStartSec = step.params?.__startSec !== undefined ? Number(step.params.__startSec) : undefined
      const startSec = rawStartSec !== undefined && Number.isFinite(rawStartSec) && rawStartSec >= 0 ? rawStartSec : undefined
      const rawEndSec = step.params?.__endSec !== undefined ? Number(step.params.__endSec) : undefined
      const endSec = rawEndSec !== undefined && Number.isFinite(rawEndSec) && rawEndSec > 0 ? rawEndSec : undefined
      const userPrompt =
        (resolvedInputs.prompt ?? '').trim() ||
        paramStr(step, 'prompt') ||
        '请按时间线梳理这个视频的核心内容、画面变化、文字信息与重点总结。'

      const rawFineMaxSec = Number(step.params?.fineScanMaxSec)
      const fineScanMaxSec =
        Number.isFinite(rawFineMaxSec) && rawFineMaxSec >= 15
          ? Math.min(180, Math.round(rawFineMaxSec))
          : 60

      onStreamText?.('正在快速抽帧并拼装宫格图…')
      const extracted = await extractVideoContactSheets({
        videoSource,
        startSec,
        endSec,
        detail,
        fineScanMaxSec,
        quality,
        mode,
        maxSheets,
        egoTimeoutMs,
        nodeTitle: step.title,
      })

      const publicSheets = extracted.sheets.map((s) => ({
        url: s.url,
        startSec: s.startSec,
        endSec: s.endSec,
        startLabel: s.startLabel,
        endLabel: s.endLabel,
        frameCount: s.frameCount,
        frameLabels: s.frameLabels,
      }))
      const sheetsJson = JSON.stringify(publicSheets)
      const syncPayload = JSON.stringify([{ nodeId: step.id, key: 'sheetsJson', value: sheetsJson }])
      onStepOutputs?.({ __SYNC_WIDGETS__: syncPayload })
      onStreamText?.(
        `已提取 ${extracted.frameCount} 帧（时长 ${formatTimecode(extracted.durationSec)}），拼装为 ${extracted.sheets.length} 张${mode === 'scene' ? '场景帧' : '宫格图'}，正在调用视觉模型分析…`,
      )

      const timelineLines = extracted.sheets.map(
        (s, idx) =>
          `- 图 ${idx + 1}（${s.startLabel} ~ ${s.endLabel}，共 ${s.frameCount} 帧，按从左到右、从上到下顺序）：${s.frameLabels.join('、')}`,
      )
      const systemPrompt = [
        '你是一名专业的视频内容分析助手。用户提供了通过 dsh-see-now 自适应密度分级与 2D 装箱生成的视频宫格图：',
        '- 每格画面左上角烧录了黄色描边编号（1, 2, 3…），与下方时间码索引 `#1, #2, #3…` 一一对应（大格表示慢镜头/停留较久，小格表示快切）；',
        '- 宫格底部的细条为音轨响度波形条（青色柱=声音/人声强弱，深灰=静音段，顶部黄色短竖线=镜头切点刻度）。',
        '请结合给定的精确时间码（MM:SS）准确回答用户需求：',
        '- 尽量在关键事件、转场、画面文字或演示步骤旁标注对应时间码（如 `[00:12]`）；',
        '- 只陈述画面中真实可见的信息，不编造未出现的细节；',
        '- 如果某个细节在宫格中较小看不清，可以明确标注该时间码，便于后续单帧精看。',
      ].join('\n')

      const contentParts: Array<{ type: 'text'; text: string } | { type: 'image'; image: string }> = [
        {
          type: 'text',
          text: [
            `视频总时长：${formatTimecode(extracted.durationSec)}（${extracted.durationSec}s），共提取 ${extracted.frameCount} 个关键帧，分为 ${extracted.sheets.length} 张图：`,
            ...timelineLines,
            '',
            `【分析要求】\n${userPrompt}`,
          ].join('\n'),
        },
        ...extracted.sheets.map((s) => ({ type: 'image' as const, image: s.dataUrl })),
      ]

      const { text } = await piStreamText({
        bundle: model,
        system: systemPrompt,
        temperature: 0.3,
        messages: [{ role: 'user', content: contentParts }],
        onText: (full) => onStreamText?.(full),
      })
      const finalText = text.trim() || '（视觉模型未返回内容）'
      onStreamText?.(finalText)

      return {
        handled: true,
        outputs: {
          TEXT: finalText,
          SHEETS: sheetsJson,
          __SYNC_WIDGETS__: syncPayload,
        },
        previewText: finalText,
        logMessage: `读视频完成：提取 ${extracted.frameCount} 帧 / ${extracted.sheets.length} 张图，输出 ${finalText.length} 字`,
      }
}

async function execWechatIlink(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const accountKey = paramStr(step, 'accountKey') || step.id
      const textToSend = (resolvedInputs.text ?? '').trim()
      if (textToSend) {
        await sendWechatTextMessage({ nodeId: accountKey, text: textToSend })
        return {
          handled: true,
          outputs: { TEXT: textToSend },
          previewText: `已发送到微信：${textToSend.slice(0, 120)}`,
          logMessage: `微信 iLink 已发送消息（${textToSend.length} 字）`,
        }
      }
      // 作为消息源运行时：先做一次短超时拉取，确保刚发来的微信消息能立即拿到
      let status = getWechatAccountStatus(accountKey)
      if (!status.bound) {
        throw new Error('微信接入节点尚未扫码绑定，请先点击「扫码绑定」')
      }
      try {
        const polled = await pollWechatUpdates(accountKey, 3000)
        status = polled.account
      } catch {
        /* 网络波动时回退到最近缓存消息 */
      }
      const latest = (status.lastMessageText ?? '').trim()
      if (!latest) {
        throw new Error('尚未收到微信消息，请先在微信给 Bot 发一条包含链接的消息')
      }
      return {
        handled: true,
        outputs: { TEXT: latest },
        previewText: latest.slice(0, 200),
        logMessage: `微信 iLink 已输出最新消息（${latest.length} 字）`,
      }
}

async function execMediaCapture(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const action = paramStr(ctx.step, '__action', '')
  // 当通过 Agent 读视频工具（overview / inspect-frame）子调用时，直接复用同质 execVideoRead
  if (action === 'overview' || action === 'inspect-frame') {
    return await execVideoRead(ctx)
  }
  const fineMax = Math.min(180, Math.max(15, Number(ctx.step.params?.fineScanMaxSec) || 60))
  const maxDl = Math.min(30, Number(ctx.step.params?.maxDownloadSec) || 30)
  const fmtH = (h: number) => (h === 0 ? '原画' : h === 1440 ? '2K' : `${h}p`)
  const minH = Number.isFinite(Number(ctx.step.params?.clipMinHeight)) ? Number(ctx.step.params?.clipMinHeight) : 720
  const maxH = Number.isFinite(Number(ctx.step.params?.clipMaxHeight)) ? Number(ctx.step.params?.clipMaxHeight) : 1080
  const resLabel = minH === maxH ? fmtH(maxH) : `${fmtH(minH)}~${fmtH(maxH)}`
  const audioLabel = ctx.step.params?.clipWithAudio === false ? '静音' : '保留原声'
  const summary = `视图抓取技能已就绪（精看≤${fineMax}s / 最大下载 ${maxDl}s / ${resLabel} / ${audioLabel}），请连入智能体工具端口使用`
  return {
    handled: true,
    outputs: { TEXT: summary },
    previewText: summary,
    logMessage: summary,
  }
}

async function execFfmpegSkill(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const timeoutSec = Math.min(600, Math.max(15, Number(ctx.step.params?.timeoutSec) || 300))
  const summary = `FFmpeg 沙箱技能已就绪（超时 ${timeoutSec}s，仅限素材目录内操作），请连入智能体工具端口使用`
  return {
    handled: true,
    outputs: { TEXT: summary },
    previewText: summary,
    logMessage: summary,
  }
}

async function execSfxSkill(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const code = String(ctx.resolvedInputs.code || paramStr(ctx.step, 'code') || '').trim()
  if (code) {
    const result = await generateAudio({code}, {
      workflowName: String(ctx.step.params?.__workflowName || '默认工作流'),
      componentName: ctx.step.title || '音效生成',
      componentId: ctx.step.id,
    })
    return {
      handled: true,
      outputs: { AUDIO: result.mediaUrl, __SYNC_WIDGETS__: JSON.stringify([
        {nodeId:ctx.step.id,key:'latestAudio',value:result.mediaUrl},
      ]) },
      previewText: `音效 · ${result.durationSec} 秒`,
      logMessage: `已保存音效 · ${result.relativePath}`,
    }
  }
  const summary = '请输入音效代码或连接智能体工具端口'
  return {
    handled: true,
    outputs: { TEXT: summary },
    previewText: summary,
    logMessage: summary,
  }
}

export const mediaExecutors: Record<string, NodeExecutor> = {
  'video-editor': execVideoEditor,
  'video-download': execVideoDownload,
  'subtitle-asr': execSubtitleAsr,
  'video-read': execVideoRead,
  'media-capture': execMediaCapture,
  'ffmpeg-skill': execFfmpegSkill,
  'sfx-skill': execSfxSkill,
  'wechat-ilink': execWechatIlink,
}
