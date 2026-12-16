import { z } from 'zod'
import { piTool as tool, type PiToolDef as Tool } from './piRuntime'
import {
  downloadBilibiliVideo,
  downloadDirectVideo,
  downloadHlsVideoWithFfmpeg,
  downloadVideoWithYtDlp,
  inspectVideoUrl,
  type DownloadedVideoResult,
} from '../runners/videoDownloadRunner'
import { ReactAgentRunner } from './ReactAgentRunner'
import type { ReactAgentContext, ReactSubStepResult } from './types'

export interface VideoDownloadAgentOptions {
  sourceUrl: string
  quality: 'best' | '1080p' | '720p'
}

/**
 * 基于 ReAct 架构的视频下载智能体：
 * 输入视频网页链接或直链，自主探测链接类型并依次尝试 yt-dlp / 直链 / FFmpeg HLS / 外接浏览器或脚本工具，
 * 下载完成后将视频缓存到本地媒体库并输出 VIDEO + META。
 */
export class VideoDownloadReactAgent extends ReactAgentRunner {
  private readonly dlOpts: VideoDownloadAgentOptions
  private downloaded: DownloadedVideoResult | null = null
  private finishSummary = ''

  constructor(ctx: ReactAgentContext, dlOpts: VideoDownloadAgentOptions) {
    super(ctx)
    this.dlOpts = dlOpts
  }

  protected override get startStatusText(): string {
    return '视频下载 ReAct 启动中…'
  }

  protected override async buildTools(): Promise<Record<string, Tool>> {
    const tools = await super.buildTools()

    tools.inspect_video_url = tool({
      description: '探测视频链接：检查是否为直链/HLS、本机 yt-dlp/ffmpeg 可用性、解析视频元信息及网页中的候选视频流地址。',
      inputSchema: z.object({
        url: z.string().describe('待探测的网页或视频链接'),
      }),
      execute: async ({ url }) => {
        this.pushLog(`[探测] 正在解析链接…`)
        const info = await inspectVideoUrl(url)
        this.pushLog(
          `[探测] yt-dlp=${info.hasYtDlp ? '可用' : '缺失'}，候选流=${info.candidateUrls.length} 个`,
        )
        return info
      },
    })

    tools.download_bilibili_video = tool({
      description:
        '内置 B站直链解析下载器（支持 bilibili.com/video/BV... 与 b23.tv 短链，无需本机安装 yt-dlp 或 FFmpeg，直接下载音视频合一的 MP4 并缓存到本地媒体库）。',
      inputSchema: z.object({
        url: z.string().describe('B站视频链接或 b23.tv 短链'),
      }),
      execute: async ({ url }) => {
        this.pushLog(`[下载] 正在通过内置 B站接口解析并下载 MP4…`)
        const res = await downloadBilibiliVideo({
          url,
          nodeTitle: this.ctx.step.title,
        })
        this.downloaded = res
        this.pushLog(`[完成] B站视频下载成功（${(res.sizeBytes / 1024 / 1024).toFixed(2)} MB）`)
        return {
          ok: true,
          mediaUrl: res.mediaUrl,
          sizeMB: Number((res.sizeBytes / 1024 / 1024).toFixed(2)),
          title: res.title,
          duration: res.duration,
          method: res.method,
        }
      },
    })

    tools.download_with_ytdlp = tool({
      description: '使用本机 yt-dlp 下载视频网页（支持 B站/YouTube/抖音/小红书等主流站点）并缓存为本地 MP4。',
      inputSchema: z.object({
        url: z.string().describe('视频网页链接'),
        quality: z.enum(['best', '1080p', '720p']).optional().describe('画质偏好'),
        cookiesFromBrowser: z
          .string()
          .optional()
          .describe('可选：需要登录态时从浏览器读取 Cookie，如 edge / chrome'),
      }),
      execute: async ({ url, quality, cookiesFromBrowser }) => {
        this.pushLog(`[下载] 正在通过 yt-dlp 下载视频…`)
        const res = await downloadVideoWithYtDlp({
          url,
          quality: quality ?? this.dlOpts.quality,
          cookiesFromBrowser,
          nodeTitle: this.ctx.step.title,
        })
        this.downloaded = res
        this.pushLog(`[完成] yt-dlp 下载成功（${(res.sizeBytes / 1024 / 1024).toFixed(2)} MB）`)
        return {
          ok: true,
          mediaUrl: res.mediaUrl,
          sizeMB: Number((res.sizeBytes / 1024 / 1024).toFixed(2)),
          title: res.title,
          duration: res.duration,
          method: res.method,
        }
      },
    })

    tools.download_direct_video = tool({
      description: '直接下载 MP4/WebM/MOV 等视频文件直链并缓存到本地媒体库（可附带 Referer 防盗链）。',
      inputSchema: z.object({
        videoUrl: z.string().describe('视频文件直链 URL'),
        referer: z.string().optional().describe('可选：防盗链所需的 Referer 网页地址'),
        title: z.string().optional().describe('可选：视频标题'),
      }),
      execute: async ({ videoUrl, referer, title }) => {
        this.pushLog(`[下载] 正在直链下载视频…`)
        const res = await downloadDirectVideo({
          videoUrl,
          referer,
          title,
          nodeTitle: this.ctx.step.title,
        })
        this.downloaded = res
        this.pushLog(`[完成] 直链下载成功（${(res.sizeBytes / 1024 / 1024).toFixed(2)} MB）`)
        return {
          ok: true,
          mediaUrl: res.mediaUrl,
          sizeMB: Number((res.sizeBytes / 1024 / 1024).toFixed(2)),
          title: res.title,
          method: res.method,
        }
      },
    })

    tools.download_hls_ffmpeg = tool({
      description: '使用本机 FFmpeg 下载并合并 HLS (.m3u8) 视频流为本地 MP4。',
      inputSchema: z.object({
        m3u8Url: z.string().describe('HLS m3u8 播放列表链接'),
        referer: z.string().optional().describe('可选：防盗链 Referer'),
        title: z.string().optional().describe('可选：视频标题'),
      }),
      execute: async ({ m3u8Url, referer, title }) => {
        this.pushLog(`[下载] 正在通过 FFmpeg 合并 HLS 视频流…`)
        const res = await downloadHlsVideoWithFfmpeg({
          m3u8Url,
          referer,
          title,
          nodeTitle: this.ctx.step.title,
        })
        this.downloaded = res
        this.pushLog(`[完成] HLS 合并成功（${(res.sizeBytes / 1024 / 1024).toFixed(2)} MB）`)
        return {
          ok: true,
          mediaUrl: res.mediaUrl,
          sizeMB: Number((res.sizeBytes / 1024 / 1024).toFixed(2)),
          title: res.title,
          method: res.method,
        }
      },
    })

    tools.finish = tool({
      description: '视频下载完成或确认无法下载时调用此工具结束。',
      inputSchema: z.object({
        summary: z.string().describe('简短中文总结（说明下载方式、标题或失败原因）'),
      }),
      execute: async ({ summary }) => {
        this.finishSummary = summary
        this.isFinished = true
        return { done: true, hasVideo: Boolean(this.downloaded), summary }
      },
    })

    return tools
  }

  protected override async buildSystemPrompt(): Promise<string> {
    const inventoryLines = this.buildToolInventoryLines()
    const profileBlock = this.buildAgentProfileSection()
    const memoryBlock = this.buildMemoryContextBlock()
    return [
      '你是基于 ReAct 架构的智能视频下载专家。你的目标是根据用户提供的链接，成功将视频下载并缓存到本地媒体库。',
      profileBlock,
      inventoryLines.length > 0 ? `\n【已接入的额外工具】\n${inventoryLines.join('\n')}` : '',
      memoryBlock,
      `\n【目标视频链接】${this.dlOpts.sourceUrl}`,
      `【画质偏好】${this.dlOpts.quality}`,
      '\n推荐执行策略（ReAct）：',
      '1. 若链接是 B站（bilibili.com 或 b23.tv），优先直接调用 download_bilibili_video（内置免合并 MP4 解析，无需本机安装 yt-dlp 或 FFmpeg）。',
      '2. 其他链接先调用 inspect_video_url 探测链接类型（直链 / HLS / 网页）以及本机 yt-dlp / ffmpeg 可用性。',
      '3. 若是直链 MP4/WebM/MOV → 调用 download_direct_video；若是 .m3u8 → 调用 download_hls_ffmpeg；若是主流视频网站网页且 yt-dlp 可用 → 调用 download_with_ytdlp（遇登录校验可尝试带 cookiesFromBrowser: "edge" 或 "chrome"）。',
      '4. 若 yt-dlp 失败或未安装，从 inspect_video_url 返回的 candidateUrls 中挑选真实视频流用 download_direct_video / download_hls_ffmpeg（带上原网页作为 referer）；如连入了 Ego 浏览器或 Python 脚本工具，也可利用外接工具提取真实视频地址后再下载。',
      '5. 只要有一次下载成功拿到 mediaUrl，立即调用 finish 结束，不要重复下载。',
      this.egoSkillGuideBlock,
    ]
      .filter(Boolean)
      .join('\n')
  }

  protected override buildResult(stepCount: number): ReactSubStepResult {
    if (!this.downloaded) {
      throw new Error(this.finishSummary || '未能成功下载视频，请检查链接或网络/登录态')
    }
    const meta = {
      title: this.downloaded.title ?? '',
      sourceUrl: this.downloaded.sourceUrl,
      mediaUrl: this.downloaded.mediaUrl,
      sizeBytes: this.downloaded.sizeBytes,
      duration: this.downloaded.duration,
      mime: this.downloaded.mime,
      method: this.downloaded.method,
    }
    return {
      handled: true,
      outputs: {
        VIDEO: this.downloaded.mediaUrl,
        META: JSON.stringify(meta, null, 2),
        ...this.getSyncOutputs(),
      },
      previewUrl: this.downloaded.mediaUrl,
      logMessage:
        this.finishSummary ||
        `视频下载完成（${this.downloaded.method} · ${(this.downloaded.sizeBytes / 1024 / 1024).toFixed(2)} MB · ${stepCount} 步）`,
    }
  }
}

