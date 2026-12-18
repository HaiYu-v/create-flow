import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { isPreviewWorkNodeKind, PREVIEW_WORK_PLATFORM_MAP } from '../../../src/data/previewWorkPlatforms'
import { isPublishNodeKind, PUBLISH_PLATFORM_MAP } from '../../../src/data/publishPlatforms'
import { resolvePublishTags } from '../../../src/data/publishTags'
import { buildDirectSearchUrl, isSearchNodeKind, SEARCH_PLATFORM_MAP } from '../../../src/data/searchPlatforms'
import { BROWSER_SPEC_MAP, isBrowserId, isSiteId } from '../../../src/data/siteSessions'
import type { PlanStep } from '../../../src/types/plan'
import { runAcpPrompt } from '../../runners/acpRunner'
import { runEgoNodeScript } from '../../runners/egoBrowserRunner'
import { cacheGeneratedMedia, resolveCachedMediaLocalPath } from '../../storage/mediaCache'
import { compactChatHistory, parseBoundAgentTools, ReactAgentRunner } from '../../agent/index'
import { launchSiteSession } from '../../runners/siteSessionRunner'
import {
  buildLanguageModel,
  callAiText,
  getApiConfig,
  paramStr,
  parseAcpConfig,
  type AutoExecuteResult,
  type ExecutorContext,
} from '../llmClient'

let publishMutexTail: Promise<unknown> = Promise.resolve()


async function withPublishMutex<T>(fn: () => Promise<T>): Promise<T> {
  const prev = publishMutexTail
  let release!: () => void
  publishMutexTail = new Promise<void>((resolve) => {
    release = resolve
  })
  await prev
  try {
    return await fn()
  } finally {
    release()
  }
}

export async function resolveUploadFilePath(raw?: string): Promise<string> {
  const val = (raw ?? '').trim()
  if (!val) return ''
  const cached = resolveCachedMediaLocalPath(val)
  if (cached) return cached
  if (val.startsWith('data:')) {
    const kind = val.startsWith('data:video/')
      ? 'video'
      : val.startsWith('data:audio/')
        ? 'audio'
        : 'image'
    const cachedUrl = await cacheGeneratedMedia({ kind, source: val, nodeTitle: '发布作品' })
    return resolveCachedMediaLocalPath(cachedUrl) ?? val
  }
  return val
}

export async function executeFallbackNode(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
      if (isPreviewWorkNodeKind(step.type)) {
    const spec = PREVIEW_WORK_PLATFORM_MAP[step.type]
    const mediaList: string[] = []
    const seenMedia = new Set<string>()
    for (const [k, v] of Object.entries(resolvedInputs)) {
      if ((k === 'media' || k.startsWith('media#')) && v.trim()) {
        for (const line of v.split(/\r?\n/)) {
          const t = line.trim()
          if (t && !seenMedia.has(t)) {
            seenMedia.add(t)
            mediaList.push(t)
          }
        }
      }
    }
    const coverLines = (resolvedInputs.cover ?? '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    const cover = coverLines.join('\n')
    const title = (resolvedInputs.title ?? '').trim() || paramStr(step, 'title')
    const content = (resolvedInputs.content ?? '').trim() || paramStr(step, 'content')
    const rawTags = (resolvedInputs.tags ?? '').trim() || paramStr(step, 'tags')
    const tags = rawTags
      .split(/[\s,，、;；]+/)
      .map((t) => t.trim().replace(/^#+/, ''))
      .filter(Boolean)
    const author = paramStr(step, 'author', spec.defaultAuthor)

    const payload = JSON.stringify(
      {
        platform: spec.platformName,
        author,
        title,
        content,
        tags,
        cover,
        mediaList: mediaList.length > 0 ? mediaList : coverLines,
      },
      null,
      2,
    )
    return {
      handled: true,
      outputs: { OUT: payload, TEXT: payload },
      previewText: payload,
      logMessage: `已更新「${spec.title}」`,
    }
  }

  if (isPublishNodeKind(step.type)) {
        const platform = PUBLISH_PLATFORM_MAP[step.type]
        // 统一复用智能体 model 字段，兼容历史工作流保存的 agentModel 字段
        const agentModelId = paramStr(step, 'model', paramStr(step, 'agentModel'))
        const maxSteps = Math.max(2, Math.min(500, Math.round(Number(step.params?.maxSteps ?? 200) || 200)))
        // Primary input: structured JSON payload from `作品预览` (`work` port)
        let previewPayload: {
          title?: string
          content?: string
          tags?: string[]
          cover?: string
          mediaList?: string[]
        } | null = null
        const rawWork = (resolvedInputs.work ?? '').trim()
        if (rawWork.startsWith('{')) {
          try {
            previewPayload = JSON.parse(rawWork) as typeof previewPayload
          } catch {
            /* fallback to plain text / legacy ports */
          }
        }
        const rawMediaList: string[] = []
        const seenRawMedia = new Set<string>()
        const pushMediaRaw = (val?: string) => {
          if (!val) return
          for (const line of val.split(/\r?\n/)) {
            const t = line.trim()
            if (t && !seenRawMedia.has(t)) {
              seenRawMedia.add(t)
              rawMediaList.push(t)
            }
          }
        }
        if (Array.isArray(previewPayload?.mediaList)) {
          for (const m of previewPayload.mediaList) {
            if (typeof m === 'string') pushMediaRaw(m)
          }
        }
        if (rawMediaList.length === 0 && resolvedInputs.media) {
          pushMediaRaw(resolvedInputs.media)
        }
        const resolvedMediaPaths: string[] = []
        for (const m of rawMediaList) {
          const p = await resolveUploadFilePath(m)
          if (p && !resolvedMediaPaths.includes(p)) resolvedMediaPaths.push(p)
        }
        const mediaPath = resolvedMediaPaths.join('\n  ')

        const rawCoverCandidates: string[] = []
        for (const src of [previewPayload?.cover, resolvedInputs.cover]) {
          if (!src) continue
          for (const line of src.split(/\r?\n/)) {
            const t = line.trim()
            if (t && !rawCoverCandidates.includes(t)) rawCoverCandidates.push(t)
          }
        }
        const resolvedCoverPaths: string[] = []
        for (const c of rawCoverCandidates) {
          const p = await resolveUploadFilePath(c)
          if (p && !resolvedCoverPaths.includes(p)) resolvedCoverPaths.push(p)
        }
        const coverPath = resolvedCoverPaths.join('\n  ')
        const contentText = (previewPayload?.content ?? resolvedInputs.content ?? (!previewPayload ? rawWork : '')).trim()
        const title = (previewPayload?.title ?? paramStr(step, 'title')).trim()
        const summary = paramStr(step, 'summary')
        const payloadTags = Array.isArray(previewPayload?.tags)
          ? previewPayload.tags
              .map((t) => String(t ?? '').trim().replace(/^#+/, ''))
              .filter(Boolean)
              .map((t) => `#${t}`)
          : []
        const tags =
          payloadTags.length > 0
            ? payloadTags.join(' ')
            : resolvePublishTags(step.params?.tagGroups, paramStr(step, 'tags')).join(' ')
        const summaryWithTags = summary && tags ? `${summary}\n${tags}` : summary || ''
        const extraPrompt = paramStr(step, 'extraPrompt')
        const publishMode = paramStr(step, 'publishMode', 'draft')
        const scheduleAt = paramStr(step, 'scheduleAt').replace('T', ' ')
        const siteSessionId = paramStr(step, 'siteSessionId')
        const rawBrowser = paramStr(step, 'siteSessionBrowser')
        const rawSite = paramStr(step, 'siteSessionSite')
        const siteSessionName = paramStr(step, 'siteSessionName')
        const rawProfileMode = paramStr(step, 'siteSessionProfileMode')
        const siteSessionProfileDir = paramStr(step, 'siteSessionProfileDirectory')
        const rawTimeoutSec = Number(step.params?.timeoutSec)
        const timeoutSec = Number.isFinite(rawTimeoutSec) && rawTimeoutSec >= 0 ? Math.min(3600, Math.round(rawTimeoutSec)) : 600
        const timeoutMs = timeoutSec * 1000

        if (!agentModelId) {
          throw new Error(`节点「${step.title}」未选择执行模型，请先在节点中选择在线模型或 ACP Agent`)
        }

        const modeInstruction =
          publishMode === 'publish'
            ? '完成上传与信息填写后，点击「发布」按钮完成正式发布，并汇报发布结果与作品链接（如有）。'
            : publishMode === 'schedule'
              ? scheduleAt
                ? `完成上传与信息填写后，开启/勾选「定时发布」，将发布时间精确设置为「${scheduleAt}」（到分钟），然后点击定时发布/确认按钮完成排期并汇报结果。`
                : '完成上传与信息填写后，开启/勾选「定时发布」（如未指定具体时间请提示用户），完成定时排期并汇报结果。'
              : '完成上传与信息填写后，点击「保存草稿 / 存草稿」，严禁直接正式发布。'

        const res = await withPublishMutex(async () => {
          const agentProtocol = paramStr(step, 'modelProtocol', paramStr(step, 'agentModelProtocol', 'openai-completions'))

          const publishPrompt = [
            `你正在执行「${platform.platformName}」作品发布任务，请通过 ego-browser 直接操控本机已登录的 Ego 浏览器完成以下发布流程：`,
            '',
            '【目标平台】',
            `- 平台名称：${platform.platformName}`,
            `- 发布页地址：${platform.uploadUrl}`,
            `- 推荐操作流程：${platform.sop}`,
            siteSessionName ? `- 目标账号参考：${siteSessionName}` : '',
            '',
            '【待发布素材（本机真实绝对路径，在 ego-browser 中通过文件选择器 / FileChooser 传入绝对路径即可上传）】',
            `- 作品文件（视频/图片）：${mediaPath || '（未接入，如页面需要请提示用户）'}`,
            `- 封面图片：${coverPath || '（未提供，使用平台默认封面）'}`,
            '',
            '【作品信息】',
            `- 作品标题：${title || '（未单独指定，请从下方正文/文案中提炼合适标题）'}`,
            `- 作品简介：${summaryWithTags || '（未单独指定，使用下方正文/文案）'}`,
            `- 话题标签：${tags || '（无）'}`,
            `- 正文/文案：${contentText || '（无）'}`,
            extraPrompt ? `\n【额外发布指令】\n${extraPrompt}` : '',
            '',
            '【发布策略（必须严格遵守）】',
            `- ${modeInstruction}`,
            '',
            '【风控与异常处理】',
            '- 如果遇到需要扫码登录、短信验证、滑块/图形验证码，请立即停止操作并调用 finish 说明卡在什么验证步骤，等待人工处理。',
            '- 完成后请调用 finish 简洁汇报最终状态（已存草稿 / 已定时 / 已发布 + 作品链接或异常原因）。',
          ]
            .filter(Boolean)
            .join('\n')

          const agentStep: PlanStep = {
            ...step,
            params: {
              ...step.params,
              model: agentModelId,
              length: 8192,
              temperature: 0.2,
              timeoutMs,
              modelProvider: paramStr(step, 'modelProvider', paramStr(step, 'agentModelProvider')),
              modelProtocol: agentProtocol,
              apiBaseUrl: paramStr(step, 'apiBaseUrl', paramStr(step, 'agentApiBaseUrl')),
              apiKeyEnv: paramStr(step, 'apiKeyEnv', paramStr(step, 'agentApiKeyEnv')),
              ...(paramStr(step, 'cliConfig') || paramStr(step, 'agentCliConfig')
                ? { cliConfig: paramStr(step, 'cliConfig', paramStr(step, 'agentCliConfig')) }
                : {}),
              ...(paramStr(step, 'acpConfig') || paramStr(step, 'agentAcpConfig')
                ? { acpConfig: paramStr(step, 'acpConfig', paramStr(step, 'agentAcpConfig')) }
                : {}),
            },
          }

          // Legacy fallback only when user explicitly selected a local CLI
          if (agentProtocol === 'local-cli') {
            return callAiText(publishPrompt, undefined, { ...agentStep, type: 'text-to-text' }, runId, onStreamText)
          }

          // 合并用户连入的工具，并确保内置 Ego 浏览器工具可用
          const boundTools = parseBoundAgentTools(step)
          const perScriptTimeoutSec =
            timeoutSec > 0 ? Math.min(180, Math.max(30, Math.round(timeoutSec / 2))) : 90
          if (!boundTools.some((t) => t.toolKind === 'ego-skill')) {
            boundTools.push({
              toolKind: 'ego-skill',
              nodeId: `${step.id}-builtin-ego`,
              name: 'Ego 浏览器',
              nodeKind: 'ego-skill',
              timeoutSec: perScriptTimeoutSec,
              note: `用于自动操作「${platform.platformName}」创作者后台上传与发布作品`,
            })
          }

          const publishSystemExtra = [
            `你是 CreateFlow 内置的「${platform.platformName}」自动发布 Agent，通过 ReAct 工具循环操控用户本机已登录的 Ego 浏览器（及已连入的任意工作流工具）完成作品上传与发布。`,
            '核心要求：',
            '1. 上传本地视频/封面文件时，使用 ego-browser 的文件选择器（FileChooser）API 传入本机绝对路径，等待上传进度条或预览就绪后再填写标题、简介、话题标签。',
            '2. 严格遵守【发布策略】：若为「存草稿」绝不可误点正式发布；若遇到登录/验证码拦截立即停止并说明。',
          ].join('\n')

          if (agentProtocol === 'acp') {
            const acp = parseAcpConfig(paramStr(agentStep, 'acpConfig'))
            if (!acp) {
              throw new Error(`节点「${step.title}」所选 ACP Agent 缺少配置，请在设置中检查 ACP 配置`)
            }
            const runner = new ReactAgentRunner({
              step: agentStep,
              resolvedInputs,
              runId,
              model: null as unknown as Parameters<typeof compactChatHistory>[0]['model'],
              maxSteps,
              userPrompt: publishPrompt,
              systemPromptExtra: publishSystemExtra,
              boundTools,
              runSubStep: (subStep, subInputs, subRunId) => runSubStep(subStep, subInputs, subRunId),
              onStreamText,
              onStepOutputs,
            })
            return await runner.executeAcpPipeline((prompt) =>
              runAcpPrompt({
                acp,
                prompt,
                onStreamText: (txt) => onStreamText?.(`ACP 响应中（已接收 ${txt.length} 字）…`),
              }),
            )
          }

          const cfg = getApiConfig(agentStep)
          if (!cfg) {
            throw new Error(`节点「${step.title}」所选模型未配置 API Key，请先在设置中配置服务商或切换可用模型`)
          }

          const model = buildLanguageModel(
            cfg,
            agentModelId,
            paramStr(agentStep, 'modelProvider', 'custom'),
            runId,
            `${step.id}-publish-react`,
          )

          const runner = new ReactAgentRunner({
            step: agentStep,
            resolvedInputs,
            runId,
            model,
            maxSteps,
            userPrompt: publishPrompt,
            systemPromptExtra: publishSystemExtra,
            boundTools,
            runSubStep: (subStep, subInputs, subRunId) => runSubStep(subStep, subInputs, subRunId),
            onStreamText,
            onStepOutputs,
          })

          return await runner.execute()
        })
        if (!res.handled) return res
        const receipt = (res.outputs?.TEXT ?? res.previewText ?? '').trim() || `已完成「${platform.platformName}」发布操作`
        return {
          handled: true,
          outputs: {
            ...(res.outputs ?? {}),
            TEXT: receipt,
          },
          previewText: res.previewText || receipt,
          logMessage: `${platform.title}：${receipt.slice(0, 80)}`,
        }
      }

      if (isSearchNodeKind(step.type)) {
        const platform = SEARCH_PLATFORM_MAP[step.type]
        const agentModelId = paramStr(step, 'agentModel')
        const keyword = paramStr(step, 'keyword') || (resolvedInputs.keyword ?? '').trim()
        const rawLimit = Number(step.params?.limit)
        const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(100, Math.round(rawLimit)) : 10
        const extraPrompt = paramStr(step, 'extraPrompt')
        const siteSessionId = paramStr(step, 'siteSessionId')
        const rawBrowser = paramStr(step, 'siteSessionBrowser')
        const rawSite = paramStr(step, 'siteSessionSite')
        const siteSessionName = paramStr(step, 'siteSessionName')
        const rawProfileMode = paramStr(step, 'siteSessionProfileMode')
        const siteSessionProfileDir = paramStr(step, 'siteSessionProfileDirectory')
        const rawTimeoutSec = Number(step.params?.timeoutSec)
        const timeoutSec = Number.isFinite(rawTimeoutSec) && rawTimeoutSec >= 0 ? Math.min(3600, Math.round(rawTimeoutSec)) : 300
        const timeoutMs = timeoutSec * 1000

        if (!keyword) {
          throw new Error(`节点「${step.title}」缺少搜索词，请在节点内填写或连接上游搜索词`)
        }

        const filterValues: Record<string, string> = {}
        const nonDefaultFilterLines: string[] = []
        for (const f of platform.filters) {
          const val = paramStr(step, `filter_${f.key}`, f.default)
          filterValues[f.key] = val
          if (val !== f.default) {
            const opt = f.options.find((o) => o.value === val)
            nonDefaultFilterLines.push(`- ${f.label}：${opt ? opt.label : val}`)
          }
        }
        const directUrl = buildDirectSearchUrl(step.type, keyword, filterValues)
        const filterInstructionBlock =
          nonDefaultFilterLines.length > 0
            ? `【需要手动切换的筛选条件（其余保持页面默认即可，无需点击）】\n${nonDefaultFilterLines.join('\n')}`
            : `【筛选条件】\n- 全部为默认（综合/不限），**无需打开筛选面板，也无需任何筛选点击**，打开页面后直接提取结果！`

        if (!agentModelId) {
          return {
            handled: false,
            reason: `节点「${step.title}」未指定本地执行 CLI，已转为等待外部 MCP Agent 认领（平台：${platform.platformName}，搜索词：${keyword}）`,
          }
        }

        const res = await withPublishMutex(async () => {
          let sessionContextBlock = ''
          if (siteSessionId && isBrowserId(rawBrowser) && isSiteId(rawSite)) {
            const browserLabel = BROWSER_SPEC_MAP[rawBrowser].name
            sessionContextBlock = `
【参考登录会话（后台静默抓取，无需主动弹出可见浏览器窗口）- 浏览器：${browserLabel}
- 账号会话：${siteSessionName || siteSessionId}${siteSessionProfileDir ? `\n- 浏览器配置：${siteSessionProfileDir}` : ''}
- 请优先在后台静默完成网页抓取/检索，不要打断用户桌面`
          } else {
            sessionContextBlock = `
【执行方式（后台静默模式）- 未指定账号，请直接在后台静默检索并提取结果（无需弹出可见浏览器窗口，不要抢占用户桌面焦点）`
          }

          const domHint =
            step.type === 'search-xiaohongshu'
              ? '\n- 小红书列表页常用 DOM：`section.note-item` 内取 `.title`、`.author .name`、`.like-wrapper .count`、`a[href]`，一次 JS evaluate 即可全部取出。'
              : ''

          const searchPrompt = `你正在执行「${platform.platformName}」作品搜索与信息提取任务，请尽量2~4 步内快速完成并返回结果
【直达搜索页（已带搜索词，直接打开URL 即可，无需先去首页找搜索框）- 直达地址：${directUrl}
- 平台名称：${platform.platformName}
${sessionContextBlock}
【搜索目标- 搜索词：${keyword}
- 提取条数：前 ${limit} ${filterInstructionBlock}
${extraPrompt ? `\n【额外筛选与提取要求】\n${extraPrompt}\n` : ''}
【极速提取原则（必须严格遵守，防止超时）1. 直接打开上面的「直达地址」，等待列表渲染完成后，*一JS evaluate 或单次页面文本读*直接拿齐${limit} 条卡片，不要反复截图/snapshot 浪费轮次：${domHint}
2. 若筛选条件为空（均为默认），**严禁点击筛选面*；若需要筛选，一次性点完所需选项后直接提取，不要每点一下都做整页分析3. **严禁逐个点进单条帖子/视频详情*（除非上方「额外筛选与提取要求」明确要求进入详情页查评论或正文）4. 列表页未直接展示的字段直接填」或省略，拿到列表后**立刻输出 Markdown 列表并结束任*
【输出要求- 直接输出清晰、结构化Markdown 列表（不要寒暄或过程废话），每条包含列表页可见的：序号、标描述、作者、互动数据（点赞/播放/收藏等）、时发布时间（列表页有则填，无则略过）、链接（如有）- 如果遇到必须登录或人机验证导致完全看不到搜索列表，请明确说明卡在什么步骤。`

          const agentStep: PlanStep = {
            ...step,
            type: 'text-to-text',
            params: {
              model: agentModelId,
              length: 8192,
              temperature: 0.2,
              timeoutMs,
              modelProvider: paramStr(step, 'agentModelProvider', paramStr(step, 'modelProvider')),
              modelProtocol: paramStr(step, 'agentModelProtocol', paramStr(step, 'modelProtocol', 'local-cli')),
              apiBaseUrl: paramStr(step, 'agentApiBaseUrl', paramStr(step, 'apiBaseUrl')),
              apiKeyEnv: paramStr(step, 'agentApiKeyEnv', paramStr(step, 'apiKeyEnv')),
              ...(paramStr(step, 'agentCliConfig') ? { cliConfig: paramStr(step, 'agentCliConfig') } : {}),
              ...(paramStr(step, 'agentAcpConfig') ? { acpConfig: paramStr(step, 'agentAcpConfig') } : {}),
            },
          }

          return callAiText(searchPrompt, undefined, agentStep, runId, onStreamText)
        })

        if (!res.handled) return res
        const text = (res.outputs?.TEXT ?? res.previewText ?? '').trim() || `已完成「${platform.platformName}」搜索：${keyword}`
        return {
          handled: true,
          outputs: { TEXT: text },
          previewText: text,
          logMessage: `${platform.title}「${keyword}」：返回 ${text.length} 字`,
        }
      }

      return {
        handled: false,
        reason: `未知节点类型 ${String(step.type)}，转由外部 Agent 处理`,
      }
}
