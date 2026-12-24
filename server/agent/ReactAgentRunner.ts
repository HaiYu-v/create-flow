import { z } from 'zod'
import type { PlanStep } from '../../src/types/plan'
import {
  formatFormFieldsHint,
  getValidFormFields,
  parseOutputFormConfig,
  type AgentMessageTemplateConfig,
} from '../../src/types/formTool'
import {
  buildPiSystemPrompt,
  getDefaultSubtaskConcurrency,
  getGlobalSystemPrompt,
  piRunAgent,
  piTool as tool,
  withNetworkRetry,
  type PiToolDef as Tool,
} from './piRuntime'
import { resolvePythonScriptsDir } from '../runners/pythonScriptRunner'
import { broadcastLivePatches } from './livePatchBus'
import { resolveMediaDir } from '../storage/mediaCache'
import { getNodeBuiltinPromptOverride } from '../storage/nodePrompts'
import { listTasks } from '../storage/taskStore'
import { listKbDocuments, type EmbedConfig } from '../storage/vectorStore'
import { deliverChildReportToParent } from './helpers/chatHelper'
import { updateGoalTreeNode } from './goalTaskTree'
import { registerJudgeTools } from './tools/judgeTools'
import { registerKnowledgeTools } from './tools/knowledgeTools'
import { registerMediaTools } from './tools/mediaTools'
import type { CliConfig } from '../../src/types/model'
import { registerProjectReadTools, type ProjectReadToolConfig } from './tools/projectReadTools'
import { registerScriptTools } from './tools/scriptTools'
import { registerWorkflowTools } from './tools/workflowTools'
import {
  extractPiToolResultText,
  extractStrictJson,
  formatToolPayloadText,
  REQUIRE_JSON_SYSTEM_RULE,
  type AgentToolHost,
  type AgentToolRecord,
  type ChatToolCallRecord,
  type ChatTraceEntry,
  type MemoryItemRecord,
  type PendingParentReport,
  type PyScriptItem,
  type ReactAgentContext,
  type ReactSubStepResult,
} from './types'

/**
 * Base ReAct Agent runner used directly by the `ReAct` (`agent`) node
 * and extended by specialized ReAct nodes such as `ApiFilterReactAgent` (`api-filter`).
 */
export class ReactAgentRunner {
  protected readonly ctx: ReactAgentContext
  protected readonly memoryStates = new Map<
    string,
    {
      nodeId: string
      name: string
      locked: boolean
      writePrompt: string
      usageNote?: string
      maxItems: number
      maxChars: number
      items: MemoryItemRecord[]
    }
  >()
  protected readonly pyStates = new Map<
    string,
    { nodeId: string; name: string; locked: boolean; usageNote?: string; scriptsDir: string; scripts: PyScriptItem[] }
  >()
  protected readonly egoSkills: Array<{ nodeId: string; name: string; usageNote?: string; timeoutMs: number; note: string }> = []
  protected readonly douyinTools: Array<{ nodeId: string; name: string; usageNote?: string; note: string }> = []
  protected readonly shellTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    cwd: string
    shell: 'auto' | 'powershell' | 'cmd' | 'bash'
    timeoutMs: number
    note: string
  }> = []
  protected readonly cliClientTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    cli: CliConfig
    messages: Array<{ id: string; role: 'user' | 'assistant' | 'error'; text: string; cliLabel?: string; at: number }>
  }> = []
  protected readonly webSearchTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    provider: 'deepseek' | 'agent-reach'
    baseUrl: string
    apiKeyEnv: string
    channel: string
    cliPath: string
    defaultCount: number
    note: string
  }> = []
  protected readonly jsonPreviewTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    readOnly?: boolean
    canManage: boolean
    usageNote?: string
    visualConfig: string
    content: string
  }> = []
  protected readonly taskListTools: Array<{
    nodeId: string
    name: string
    tableName: string
    locked: boolean
    canCreateTask: boolean
    excludeInputFields?: string[]
    usageNote?: string
  }> = []
  protected readonly textTreeTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    treeJson: string
    usageNote?: string
  }> = []
  protected readonly argumentDagTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    dagJson: string
    usageNote?: string
  }> = []
  protected readonly textInputTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    text: string
    itemsJson: string
    usageNote?: string
  }> = []
  protected readonly imageInputTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    file: string
    itemsJson: string
    usageNote?: string
  }> = []
  protected readonly promptTemplateTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    template: string
    upstreamVariables: string[]
    usageNote?: string
  }> = []
  protected readonly previewTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    text: string
    image: string
    images: string[]
    video: string
    audio: string
    html: string
    usageNote?: string
  }> = []
  protected readonly videoReadTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    step: PlanStep
  }> = []
  protected readonly mediaCaptureTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    timeoutMs: number
    note: string
    fineScanMaxSec: number
    maxDownloadSec: number
    clipMinHeight: number
    clipMaxHeight: number
    clipWithAudio: boolean
    step: PlanStep
  }> = []
  protected readonly ffmpegTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    timeoutMs: number
    note: string
  }> = []
  protected readonly sfxTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    note: string
  }> = []
  protected readonly subtitleAsrTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    step: PlanStep
  }> = []
  protected readonly jevJudgeTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    step: PlanStep
  }> = []
  protected readonly judgeTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    step: PlanStep
  }> = []
  protected readonly projectReadTools: ProjectReadToolConfig[] = []
  protected readonly systemPromptTools: Array<{
    nodeId: string
    name: string
    content: string
    usageNote?: string
  }> = []
  /** 由「工具管理」节点取消勾选禁用的 tool 名称集合 */
  protected readonly disabledToolNames = new Set<string>()
  /** 当前智能体挂到后台异步执行的工具任务表（不阻塞后续工具调用） */
  private readonly backgroundToolJobs = new Map<
    string,
    {
      id: string
      toolName: string
      label: string
      status: 'running' | 'done' | 'error'
      startedAt: number
      finishedAt?: number
      result?: unknown
      error?: string
      promise: Promise<void>
    }
  >()
  private bgJobSeq = 0
  protected readonly kbTools: Array<{
    nodeId: string
    name: string
    kbId: string
    locked: boolean
    usageNote?: string
    topK: number
    chunkSize: number
    chunkOverlap: number
    embedConfig?: EmbedConfig
  }> = []
  protected readonly apiTools: Array<{ nodeId: string; name: string; usageNote?: string; step: PlanStep }> = []
  protected readonly nodeTools: Array<{
    nodeId: string
    name: string
    nodeKind: string
    agentRelation?: 'peer' | 'child' | 'parent'
    messageTemplate?: AgentMessageTemplateConfig
    blockParentReply?: boolean
    blockChildDispatch?: boolean
    description?: string
    usageNote?: string
    inputPorts?: Array<{ id: string; label: string; type: string; optional?: boolean }>
    step: PlanStep
  }> = []
  protected readonly pendingWidgetPatches = new Map<string, { nodeId: string; key: string; value: string }>()
  protected readonly stepLog: string[] = []
  protected readonly toolCalls: ChatToolCallRecord[] = []
  protected readonly traceTimeline: ChatTraceEntry[] = []
  protected activeThinkingEntryId = ''
  protected readonly reasoningSegments: string[] = []
  protected currentTurnReasoning = ''
  protected readonly generatedImageUrls: string[] = []
  protected readonly savedMaterialUrls: string[] = []
  /** 本轮通过 report_to_parent 缓存的父节点汇报消息，等本轮执行彻底结束后统一发送 */
  protected readonly pendingParentReports: PendingParentReport[] = []
  /** 当前模型回复轮次是否已调用过智能体通信工具（严禁同轮并发调用多个智能体通信工具） */
  protected agentCommCalledTargetsInTurn = new Set<string>()
  protected agentCommInFlightTargets = new Set<string>()
  protected finishedResult = ''
  protected isFinished = false
  protected egoSkillGuideBlock = ''
  /** 本次请求携带画布快照的基准时间戳（子智能体继承父智能体） */
  protected readonly snapshotAt: number

  constructor(ctx: ReactAgentContext) {
    this.ctx = ctx
    const inherited = Number(ctx.step.params?.__snapshotAt)
    this.snapshotAt = Number.isFinite(inherited) && inherited > 0 ? inherited : Date.now()
    this.initBoundTools(ctx.boundTools)
  }

  protected get requireJsonOutput(): boolean {
    return this.ctx.step.params?.__requireJsonOutput === true
  }

  protected get temperature(): number {
    return 0.3
  }

  protected get finishToolName(): string {
    return 'finish'
  }

  protected get startStatusText(): string {
    return '智能体启动中…'
  }

  private initBoundTools(boundTools: AgentToolRecord[]) {
    for (const t of boundTools) {
      if (t.toolKind === 'memory') {
        let items: MemoryItemRecord[] = []
        if (typeof t.items === 'string' && t.items.trim()) {
          try {
            const p = JSON.parse(t.items) as unknown
            if (Array.isArray(p)) {
              items = p
                .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
                .map((x, idx) => ({
                  id: String(x.id ?? `mem-${idx + 1}`),
                  content: String(x.content ?? x.title ?? ''),
                  locked: x.locked === true,
                  updatedAt: typeof x.updatedAt === 'number' ? x.updatedAt : Date.now(),
                }))
            }
          } catch {
            items = []
          }
        }
        // Legacy migration from single `content` string
        if (items.length === 0 && typeof t.content === 'string' && t.content.trim()) {
          items = [
            {
              id: 'mem-legacy-1',
              content: t.content,
              locked: false,
              updatedAt: Date.now(),
            },
          ]
        }
        this.memoryStates.set(t.name, {
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true || t.readOnly === true,
          writePrompt: String(t.writePrompt ?? '').trim(),
          usageNote: t.usageNote?.trim() || undefined,
          maxItems: typeof t.maxItems === 'number' && t.maxItems >= 0 ? Math.round(t.maxItems) : 20,
          maxChars: typeof t.maxChars === 'number' && t.maxChars >= 0 ? Math.round(t.maxChars) : 500,
          items,
        })
      } else if (t.toolKind === 'system-prompt') {
        const text = String(t.content ?? '').trim()
        if (text) {
          this.systemPromptTools.push({
            nodeId: t.nodeId,
            name: t.name,
            content: text,
            usageNote: t.usageNote?.trim() || undefined,
          })
        }
      } else if (t.toolKind === 'tool-manager') {
        if (Array.isArray(t.disabledTools)) {
          for (const toolName of t.disabledTools) {
            const clean = String(toolName ?? '').trim()
            if (clean) this.disabledToolNames.add(clean)
          }
        }
      } else if (t.toolKind === 'python-scripts') {
        let list: PyScriptItem[] = []
        try {
          const p = JSON.parse(t.scripts || '[]') as unknown
          if (Array.isArray(p)) {
            list = p
              .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
              .map((x, idx) => ({
                id: String(x.id ?? `py-${idx + 1}`),
                name: String(x.name ?? `script_${idx + 1}.py`),
                description: String(x.description ?? ''),
                code: String(x.code ?? ''),
                updatedAt: typeof x.updatedAt === 'number' ? x.updatedAt : Date.now(),
              }))
          }
        } catch {
          list = []
        }
        this.pyStates.set(t.name, {
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true,
          usageNote: t.usageNote?.trim() || undefined,
          scriptsDir: String(t.scriptsDir ?? '').trim(),
          scripts: list,
        })
      } else if (t.toolKind === 'douyin-cli') {
        this.douyinTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          note: String(t.note ?? '').trim(),
        })
      } else if (t.toolKind === 'shell-cli') {
        const sec =
          typeof t.timeoutSec === 'number' && t.timeoutSec > 0
            ? Math.min(Math.max(t.timeoutSec, 5), 600)
            : 60
        const shellRaw = String(t.shell ?? 'auto')
        const shell: 'auto' | 'powershell' | 'cmd' | 'bash' =
          shellRaw === 'powershell' || shellRaw === 'cmd' || shellRaw === 'bash' ? shellRaw : 'auto'
        this.shellTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          cwd: String(t.cwd ?? '').trim(),
          shell,
          timeoutMs: sec * 1000,
          note: String(t.note ?? '').trim(),
        })
      } else if (t.toolKind === 'cli-client') {
        let cli: CliConfig | null = null
        const rawCfg = String(t.cliConfigJson ?? '').trim()
        if (rawCfg) {
          try {
            const parsed = JSON.parse(rawCfg) as Partial<CliConfig>
            if (parsed && typeof parsed === 'object' && parsed.tool) {
              cli = {
                tool: parsed.tool,
                command: parsed.command || (parsed.tool === 'custom' ? '' : parsed.tool),
                model: parsed.model ?? '',
                sessionMode: parsed.sessionMode || 'new',
                sessionId: parsed.sessionId ?? '',
                extraArgs: parsed.extraArgs ?? '',
                cwd: parsed.cwd ?? '',
              }
            }
          } catch {
            /* ignore invalid cli config */
          }
        }
        if (!cli) {
          cli = {
            tool: 'agy',
            command: 'agy',
            model: '',
            sessionMode: 'new',
            sessionId: '',
            extraArgs: '',
            cwd: '',
          }
        }
        let messages: Array<{ id: string; role: 'user' | 'assistant' | 'error'; text: string; cliLabel?: string; at: number }> = []
        if (typeof t.messagesJson === 'string' && t.messagesJson.trim()) {
          try {
            const parsed = JSON.parse(t.messagesJson) as unknown
            if (Array.isArray(parsed)) {
              messages = parsed.filter(
                (m): m is { id: string; role: 'user' | 'assistant' | 'error'; text: string; cliLabel?: string; at: number } =>
                  Boolean(m) && typeof m === 'object' && typeof (m as { text?: unknown }).text === 'string',
              )
            }
          } catch {
            /* ignore */
          }
        }
        this.cliClientTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          cli,
          messages,
        })
      } else if (t.toolKind === 'ego-skill') {
        const sec =
          typeof t.timeoutSec === 'number' && t.timeoutSec > 0
            ? Math.min(Math.max(t.timeoutSec, 15), 300)
            : 90
        this.egoSkills.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          timeoutMs: sec * 1000,
          note: String(t.note ?? '').trim(),
        })
      } else if (t.toolKind === 'ffmpeg-skill') {
        const sec =
          typeof t.timeoutSec === 'number' && t.timeoutSec >= 15
            ? Math.min(600, Math.round(t.timeoutSec))
            : 300
        this.ffmpegTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          timeoutMs: sec * 1000,
          note: String(t.note ?? '').trim(),
        })
      } else if (t.toolKind === 'sfx-skill') {
        this.sfxTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          note: String(t.note ?? '').trim(),
        })
      } else if (t.toolKind === 'web-search') {
        const cfg = t.webSearchConfig
        this.webSearchTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          provider: cfg?.provider === 'deepseek' ? 'deepseek' : 'agent-reach',
          baseUrl: String(cfg?.baseUrl ?? '').trim() || 'https://api.deepseek.com',
          apiKeyEnv: String(cfg?.apiKeyEnv ?? '').trim() || 'DEEPSEEK_API_KEY',
          channel: String(cfg?.channel ?? '').trim() || 'web',
          cliPath: String(cfg?.cliPath ?? '').trim(),
          defaultCount:
            typeof cfg?.defaultCount === 'number' && cfg.defaultCount >= 1
              ? Math.min(30, Math.round(cfg.defaultCount))
              : 10,
          note: String(t.note ?? '').trim(),
        })
      } else if (t.toolKind === 'project-read') {
        const cfg = t.projectReadConfig
        const rootDir = String(cfg?.rootDir ?? t.cwd ?? '').trim()
        if (rootDir) {
          this.projectReadTools.push({
            nodeId: t.nodeId,
            name: t.name,
            rootDir,
            includePaths: Array.isArray(cfg?.includePaths) ? cfg.includePaths : [],
            excludePatterns: Array.isArray(cfg?.excludePatterns) ? cfg.excludePatterns : [],
            enabledTools: Array.isArray(cfg?.enabledTools) && cfg.enabledTools.length > 0
              ? cfg.enabledTools
              : ['read', 'grep', 'find', 'ls'],
            usageNote: t.usageNote?.trim() || undefined,
          })
        }
      } else if (t.toolKind === 'json-preview') {
        const rawCfg = String(t.visualConfig ?? '').trim()
        let cfgLocked = false
        if (rawCfg) {
          try {
            const parsed = JSON.parse(rawCfg) as { locked?: unknown }
            cfgLocked = parsed?.locked === true
          } catch {
            /* ignore */
          }
        }
        const isReadOnly = t.readOnly === true
        this.jsonPreviewTools.push({
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true || cfgLocked,
          readOnly: isReadOnly,
          canManage: !isReadOnly && t.canManageJson === true,
          usageNote: t.usageNote?.trim() || undefined,
          visualConfig: rawCfg,
          content: String(t.content ?? '').trim(),
        })
      } else if (t.toolKind === 'vector-kb') {
        this.kbTools.push({
          nodeId: t.nodeId,
          name: t.name,
          kbId: String(t.kbId || t.nodeId),
          locked: t.locked === true,
          usageNote: t.usageNote?.trim() || undefined,
          topK: typeof t.topK === 'number' && t.topK >= 1 ? Math.min(20, Math.round(t.topK)) : 5,
          chunkSize: typeof t.chunkSize === 'number' && t.chunkSize >= 100 ? Math.round(t.chunkSize) : 500,
          chunkOverlap: typeof t.chunkOverlap === 'number' && t.chunkOverlap >= 0 ? Math.round(t.chunkOverlap) : 80,
          embedConfig: t.embedConfig,
        })
      } else if (t.toolKind === 'task-list') {
        const isLocked = t.locked === true || t.readOnly === true
        const excludeInputFields = Array.isArray(t.taskExcludeInputFields)
          ? t.taskExcludeInputFields.map((s) => String(s).trim()).filter(Boolean)
          : []
        this.taskListTools.push({
          nodeId: t.nodeId,
          name: t.name,
          tableName: String(t.taskTableName ?? '').trim() || t.name,
          locked: isLocked,
          canCreateTask: !isLocked && t.canCreateTask === true,
          ...(excludeInputFields.length > 0 ? { excludeInputFields } : {}),
          usageNote: t.usageNote?.trim() || undefined,
        })
      } else if (t.toolKind === 'text-tree') {
        this.textTreeTools.push({
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true,
          treeJson: String(t.treeJson ?? '[]'),
          usageNote: t.usageNote?.trim() || undefined,
        })
      } else if (t.toolKind === 'argument-dag') {
        this.argumentDagTools.push({
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true || t.canEditDag !== true,
          dagJson: String(t.dagJson ?? '{}'),
          usageNote: t.usageNote?.trim() || undefined,
        })
      } else if (t.toolKind === 'text-input') {
        this.textInputTools.push({
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true || t.readOnly === true,
          text: String(t.content ?? ''),
          itemsJson: String(t.items ?? ''),
          usageNote: t.usageNote?.trim() || undefined,
        })
      } else if (t.toolKind === 'image-input') {
        this.imageInputTools.push({
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true || t.readOnly === true,
          file: String(t.content ?? ''),
          itemsJson: String(t.items ?? ''),
          usageNote: t.usageNote?.trim() || undefined,
        })
      } else if (t.toolKind === 'prompt-template') {
        this.promptTemplateTools.push({
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true || t.readOnly === true,
          template: String(t.content ?? ''),
          upstreamVariables: Array.isArray(t.upstreamVariables)
            ? t.upstreamVariables.map(String).filter(Boolean)
            : [],
          usageNote: t.usageNote?.trim() || undefined,
        })
      } else if (t.toolKind === 'preview') {
        const pd = t.previewData ?? {}
        this.previewTools.push({
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true || t.readOnly === true,
          text: String(pd.text ?? ''),
          image: String(pd.image ?? ''),
          images: Array.isArray(pd.images) ? pd.images.map(String).filter(Boolean) : [],
          video: String(pd.video ?? ''),
          audio: String(pd.audio ?? ''),
          html: String(pd.html ?? ''),
          usageNote: t.usageNote?.trim() || undefined,
        })
      } else if (t.toolKind === 'video-read' && t.step) {
        this.videoReadTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          step: t.step,
        })
      } else if (t.toolKind === 'media-capture' && t.step) {
        // 复合技能「视图抓取」：同质继承 Ego 浏览器 + 读视频，并附加本地截取 / 网上录屏能力
        const sec =
          typeof t.timeoutSec === 'number' && t.timeoutSec > 0
            ? Math.min(Math.max(t.timeoutSec, 10), 600)
            : 300
        const fineScanMaxSec =
          typeof t.fineScanMaxSec === 'number' && t.fineScanMaxSec >= 15
            ? Math.min(180, Math.round(t.fineScanMaxSec))
            : 60
        const maxDownloadSec =
          typeof t.maxDownloadSec === 'number' && t.maxDownloadSec >= 5
            ? Math.min(30, Math.round(t.maxDownloadSec))
            : 30
        const clipMinHeight =
          typeof t.clipMinHeight === 'number' && t.clipMinHeight >= 0
            ? Math.round(t.clipMinHeight)
            : 720
        const clipMaxHeight =
          typeof t.clipMaxHeight === 'number' && t.clipMaxHeight >= 0
            ? Math.round(t.clipMaxHeight)
            : 1080
        const clipWithAudio = t.clipWithAudio !== false
        const note = String(t.note ?? '').trim()

        this.egoSkills.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          timeoutMs: sec * 1000,
          note,
        })
        this.videoReadTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          step: t.step,
        })
        this.mediaCaptureTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          timeoutMs: sec * 1000,
          note,
          fineScanMaxSec,
          maxDownloadSec,
          clipMinHeight,
          clipMaxHeight,
          clipWithAudio,
          step: t.step,
        })
      } else if (t.toolKind === 'subtitle-asr' && t.step) {
        this.subtitleAsrTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          step: t.step,
        })
      } else if (t.toolKind === 'jev-judge' && t.step) {
        this.jevJudgeTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          step: t.step,
        })
      } else if (t.toolKind === 'judge' && t.step) {
        this.judgeTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          step: t.step,
        })
      } else if (t.toolKind === 'api-request' && t.step) {
        this.apiTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          step: t.step,
        })
      } else if (
        (t.toolKind === 'node' || t.toolKind === 'image-gen' || t.toolKind === 'audio-tts') &&
        t.step
      ) {
        this.nodeTools.push({
          nodeId: t.nodeId,
          name: t.name,
          nodeKind: t.nodeKind,
          ...(t.agentRelation ? { agentRelation: t.agentRelation } : {}),
          ...(t.messageTemplate?.enabled ? { messageTemplate: t.messageTemplate } : {}),
          ...(t.blockParentReply ? { blockParentReply: true } : {}),
          ...(t.blockChildDispatch ? { blockChildDispatch: true } : {}),
          description: t.description,
          usageNote: t.usageNote?.trim() || undefined,
          inputPorts: t.inputPorts,
          step: t.step,
        })
      }
    }
  }

  protected emitWidgetSync(nodeId: string, key: string, value: string) {
    const patch = { nodeId, key, value }
    const mapKey =
      key === '__TRIGGER_AGENT_MESSAGE__'
        ? `${nodeId}:${key}:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        : `${nodeId}:${key}`
    this.pendingWidgetPatches.set(mapKey, patch)
    // 同步通过常驻 SSE 通道广播，确保后台子智能体写入 JSON 预览/记忆/任务表/分镜时前端实时生效
    broadcastLivePatches([patch])
    try {
      this.ctx.onStepOutputs?.({
        __SYNC_WIDGETS__: JSON.stringify(Array.from(this.pendingWidgetPatches.values())),
      })
    } catch {
      /* ignore if parent SSE stream already closed */
    }
  }

  protected getSyncOutputs(): Record<string, string> {
    return this.pendingWidgetPatches.size > 0
      ? { __SYNC_WIDGETS__: JSON.stringify(Array.from(this.pendingWidgetPatches.values())) }
      : {}
  }

  protected getForwardedInputs(nodeId: string): Record<string, string> {
    const out: Record<string, string> = {}
    const prefixes = [`__agentTool__${nodeId}__`, `__apiTool__${nodeId}__`]
    for (const [k, v] of Object.entries(this.ctx.resolvedInputs ?? {})) {
      for (const prefix of prefixes) {
        if (k.startsWith(prefix)) {
          out[k.slice(prefix.length)] = v
          break
        }
      }
    }
    return out
  }

  protected pushLog(line: string) {
    this.stepLog.push(line)
    this.ctx.onStreamText?.(this.stepLog.join('\n'))
  }

  protected updateLastLog(line: string) {
    if (this.stepLog.length === 0) {
      this.stepLog.push(line)
    } else {
      this.stepLog[this.stepLog.length - 1] = line
    }
    this.ctx.onStreamText?.(this.stepLog.join('\n'))
  }

  /** Shared helper to clone an `api-request` PlanStep with queryOverrides & bodyPatch applied. */
  protected buildApiCallStep(
    baseStep: PlanStep,
    queryOverrides?: Record<string, string>,
    bodyPatch?: Record<string, unknown>,
  ): PlanStep {
    const clonedParams: Record<string, string | number | boolean> = { ...baseStep.params }
    clonedParams.concurrency = 1
    clonedParams.batchMode = 'single'

    if (queryOverrides && Object.keys(queryOverrides).length > 0) {
      let qRows: Array<{ key: string; value: string; enabled: boolean }> = []
      try {
        const p = JSON.parse(String(clonedParams.queryParams ?? '[]')) as unknown
        if (Array.isArray(p)) qRows = p as Array<{ key: string; value: string; enabled: boolean }>
      } catch {
        qRows = []
      }
      for (const [k, v] of Object.entries(queryOverrides)) {
        const ex = qRows.find((r) => r.key === k)
        if (ex) {
          ex.value = String(v)
          ex.enabled = true
        } else {
          qRows.push({ key: k, value: String(v), enabled: true })
        }
      }
      clonedParams.queryParams = JSON.stringify(qRows)
    }

    if (bodyPatch && Object.keys(bodyPatch).length > 0) {
      let baseObj: Record<string, unknown> = {}
      const rawBody = String(clonedParams.body ?? '').trim()
      if (rawBody) {
        try {
          const pb = JSON.parse(rawBody) as unknown
          if (pb && typeof pb === 'object' && !Array.isArray(pb)) {
            baseObj = pb as Record<string, unknown>
          }
        } catch {
          /* ignore non-JSON body */
        }
      }
      clonedParams.body = JSON.stringify({ ...baseObj, ...bodyPatch }, null, 2)
      if (!clonedParams.bodyType || clonedParams.bodyType === 'none') {
        clonedParams.bodyType = 'json'
      }
    }

    return {
      ...baseStep,
      params: clonedParams,
    }
  }


  protected createToolHost(): AgentToolHost {
    const self = this
    return {
      ctx: this.ctx,
      snapshotAt: this.snapshotAt,
      memoryStates: this.memoryStates,
      pyStates: this.pyStates,
      egoSkills: this.egoSkills,
      douyinTools: this.douyinTools,
      shellTools: this.shellTools,
      cliClientTools: this.cliClientTools,
      webSearchTools: this.webSearchTools,
      jsonPreviewTools: this.jsonPreviewTools,
      taskListTools: this.taskListTools,
      textTreeTools: this.textTreeTools,
      argumentDagTools: this.argumentDagTools,
      textInputTools: this.textInputTools,
      imageInputTools: this.imageInputTools,
      promptTemplateTools: this.promptTemplateTools,
      previewTools: this.previewTools,
      videoReadTools: this.videoReadTools,
      mediaCaptureTools: this.mediaCaptureTools,
      ffmpegTools: this.ffmpegTools,
      sfxTools: this.sfxTools,
      subtitleAsrTools: this.subtitleAsrTools,
      jevJudgeTools: this.jevJudgeTools,
      judgeTools: this.judgeTools,
      kbTools: this.kbTools,
      apiTools: this.apiTools,
      nodeTools: this.nodeTools,
      generatedImageUrls: this.generatedImageUrls,
      savedMaterialUrls: this.savedMaterialUrls,
      pendingParentReports: this.pendingParentReports,
      get egoSkillGuideBlock() {
        return self.egoSkillGuideBlock
      },
      set egoSkillGuideBlock(val: string) {
        self.egoSkillGuideBlock = val
      },
      emitWidgetSync: (nodeId, key, value) => this.emitWidgetSync(nodeId, key, value),
      acquireAgentCommSlot: (toolLabel) => this.acquireAgentCommSlot(toolLabel),
      getForwardedInputs: (nodeId) => this.getForwardedInputs(nodeId),
      pushLog: (line) => this.pushLog(line),
      updateLastLog: (line) => this.updateLastLog(line),
      buildApiCallStep: (baseStep, queryOverrides, bodyPatch) =>
        this.buildApiCallStep(baseStep, queryOverrides, bodyPatch),
    }
  }

  protected async buildTools(): Promise<Record<string, Tool>> {
    const tools: Record<string, Tool> = {}
    const host = this.createToolHost()
    registerJudgeTools(host, tools)
    registerKnowledgeTools(host, tools)
    await registerScriptTools(host, tools)
    registerMediaTools(host, tools)
    registerWorkflowTools(host, tools)
    registerProjectReadTools(this.projectReadTools, tools, (line) => this.pushLog(line))

    // 后台挂起工具（不阻塞下个工具的执行）与后台任务状态查询/等待
    tools.run_tool_background = tool({
      description:
        '把任意已启用的耗时工具（如 run_python_code、run_shell_command、web_search、web_fetch、call_api、jev_judge、run_ego_script、transcribe_subtitles 等）挂到后台异步运行，立即返回 jobId，不阻塞下一个工具的执行。后续需要结果时调用 check_background_tools 查询或等待。',
      inputSchema: z.object({
        toolName: z.string().describe('要挂到后台运行的工具名称'),
        args: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('传给该工具的参数对象（与直接调用该工具时的入参完全一致）'),
        label: z.string().optional().describe('可选：用简短中文说明该后台任务的用途，便于在聊天步骤中展示'),
      }),
      execute: async ({ toolName, args, label }) => {
        const cleanName = (toolName ?? '').trim()
        if (!cleanName) return { ok: false, error: '请提供要后台运行的 toolName' }
        if (
          cleanName === 'run_tool_background' ||
          cleanName === 'check_background_tools'
        ) {
          return { ok: false, error: `工具「${cleanName}」不支持嵌套挂起` }
        }
        const targetTool = this.builtTools[cleanName] ?? tools[cleanName]
        if (!targetTool) {
          return {
            ok: false,
            error: `未找到或已禁用工具「${cleanName}」（当前可用：${Object.keys(this.builtTools).join(', ')}）`,
          }
        }
        this.bgJobSeq += 1
        const jobId = `bg-${this.bgJobSeq}-${Date.now().toString(36).slice(-4)}`
        const displayLabel = (label ?? '').trim() || cleanName
        this.pushLog(`[后台工具] 启动「${displayLabel}」(${jobId})，不阻塞后续执行`)
        const job: {
          id: string
          toolName: string
          label: string
          status: 'running' | 'done' | 'error'
          startedAt: number
          finishedAt?: number
          result?: unknown
          error?: string
          promise: Promise<void>
        } = {
          id: jobId,
          toolName: cleanName,
          label: displayLabel,
          status: 'running',
          startedAt: Date.now(),
          promise: Promise.resolve(),
        }
        job.promise = Promise.resolve()
          .then(async () => {
            const rawInput = args && typeof args === 'object' ? args : {}
            const parsedInput = targetTool.inputSchema
              ? targetTool.inputSchema.parse(rawInput)
              : rawInput
            const res = await targetTool.execute(parsedInput)
            job.status = 'done'
            job.finishedAt = Date.now()
            job.result = res
            this.pushLog(`[后台工具] 「${displayLabel}」(${jobId}) 已完成`)
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : String(err)
            job.status = 'error'
            job.finishedAt = Date.now()
            job.error = msg
            this.pushLog(`[后台工具] 「${displayLabel}」(${jobId}) 失败：${msg.slice(0, 120)}`)
          })
        this.backgroundToolJobs.set(jobId, job)
        return {
          ok: true,
          jobId,
          toolName: cleanName,
          label: displayLabel,
          status: 'running',
          hint: '已在后台启动，你可以立刻执行下一个工具；稍后需要结果时调用 check_background_tools({ jobIds, wait: true }) 获取。',
        }
      },
    })

    tools.check_background_tools = tool({
      description:
        '查询或等待通过 run_tool_background 挂到后台运行的工具任务状态与结果。wait=false 立即返回当前快照；wait=true 等待指定（或全部）后台任务完成后返回完整结果。',
      inputSchema: z.object({
        jobIds: z.array(z.string()).optional().describe('可选：指定要查询/等待的 jobId 列表；留空表示全部后台任务'),
        wait: z.boolean().optional().describe('是否等待任务完成（默认 false，传 true 则阻塞等待直到完成或超时）'),
        timeoutSec: z.number().int().min(1).max(300).optional().describe('wait=true 时的最长等待秒数（默认 60 秒）'),
      }),
      execute: async ({ jobIds, wait, timeoutSec }) => {
        const targets =
          Array.isArray(jobIds) && jobIds.length > 0
            ? jobIds
                .map((id) => this.backgroundToolJobs.get(id))
                .filter((j): j is NonNullable<typeof j> => Boolean(j))
            : Array.from(this.backgroundToolJobs.values())
        if (targets.length === 0) {
          return { ok: true, total: 0, running: 0, done: 0, error: 0, jobs: [] }
        }
        if (wait) {
          const runningPromises = targets.filter((j) => j.status === 'running').map((j) => j.promise)
          if (runningPromises.length > 0) {
            const ms = Math.max(1000, Math.min(300_000, (timeoutSec ?? 60) * 1000))
            await Promise.race([
              Promise.allSettled(runningPromises),
              new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, ms)
                this.ctx.abortSignal?.addEventListener(
                  'abort',
                  () => {
                    clearTimeout(timer)
                    resolve()
                  },
                  { once: true },
                )
              }),
            ])
          }
        }
        const jobs = targets.map((j) => ({
          jobId: j.id,
          toolName: j.toolName,
          label: j.label,
          status: j.status,
          elapsedMs: (j.finishedAt ?? Date.now()) - j.startedAt,
          ...(j.status === 'done' ? { result: j.result } : {}),
          ...(j.status === 'error' ? { error: j.error } : {}),
        }))
        return {
          ok: true,
          total: jobs.length,
          running: jobs.filter((j) => j.status === 'running').length,
          done: jobs.filter((j) => j.status === 'done').length,
          error: jobs.filter((j) => j.status === 'error').length,
          jobs,
        }
      },
    })

    // 并发子任务工具：仅当节点开启「并发」开关时注册
    if (this.ctx.parallelTools) {
      tools.run_subtasks = tool({
      description:
        '并发派发多个独立子任务并行执行并汇总结果。每个子任务拥有独立上下文，可直接使用当前已挂载的分镜、生图、记忆、素材预览、Python、命令行等工具；适用于批量编写分镜代码、批量分析/生成内容等互不依赖的并行工作（注意：不要用并发子任务同时操作同一个浏览器标签页）。',
      inputSchema: z.object({
        tasks: z
          .array(
            z.object({
              id: z.string().optional().describe('可选：子任务标识'),
              title: z.string().optional().describe('可选：子任务简短标题（用于进度日志）'),
              prompt: z.string().describe('交给该子任务独立完成的完整指令与必要上下文'),
            }),
          )
          .min(1)
          .max(50)
          .describe('待并发执行的子任务列表（1~50 条）'),
        concurrency: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe('可选：最大并发数（1~20），不填则使用全局设置（默认 5）'),
        maxStepsPerTask: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe('可选：单个子任务最多执行轮数，默认 20'),
      }),
      execute: async ({ tasks, concurrency: reqConc, maxStepsPerTask }) => {
        if (!this.ctx.model) {
          return { ok: false, error: '当前运行模式未绑定直连模型，无法启动进程内并发子任务' }
        }
        const defaultConc = getDefaultSubtaskConcurrency()
        const maxConcurrency = Math.max(
          1,
          Math.min(20, Math.round(Number(reqConc ?? defaultConc) || defaultConc)),
        )
        const workerCount = Math.min(maxConcurrency, tasks.length)
        const stepLimit =
          typeof maxStepsPerTask === 'number' && Number.isFinite(maxStepsPerTask)
            ? Math.max(1, Math.min(50, Math.round(maxStepsPerTask)))
            : 20

        // 继承父智能体已构建的工具，但剔除 run_subtasks / finish / ask_user_options / set_result 防止套娃、阻塞或覆写父节点交付物
        const childTools: Record<string, Tool> = {}
        const sourceTools = Object.keys(this.builtTools).length > 0 ? this.builtTools : tools
        for (const [k, v] of Object.entries(sourceTools)) {
          if (k === 'run_subtasks' || k === 'finish' || k === 'ask_user_options' || k === 'set_result') continue
          childTools[k] = v
        }

        const subSystem = buildPiSystemPrompt({
          customPrompt:
            '你是主智能体派发的独立并发子任务执行器。请专注于完成分配给你的单个子任务：需要调用工具时直接调用（写入共享分镜/记忆/表格时请精确按 id 或字段操作，勿改动无关条目），完成后直接给出简明准确的结果摘要。',
          tools: childTools,
        })

        this.pushLog(`[并发子任务] 启动 ${tasks.length} 个子任务（并发 ${workerCount}）…`)

        type SubtaskResult = {
          index: number
          id: string
          title: string
          ok: boolean
          result?: string
          error?: string
          steps?: number
        }
        const results: SubtaskResult[] = new Array(tasks.length)
        let nextIdx = 0
        let completed = 0
        let succeeded = 0
        let failed = 0

        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (true) {
              if (this.ctx.abortSignal?.aborted) break
              const idx = nextIdx++
              if (idx >= tasks.length) break
              const task = tasks[idx]
              const id = (task.id ?? '').trim() || `sub-${idx + 1}`
              const title = (task.title ?? '').trim() || `子任务 ${idx + 1}`
              try {
                const subRes = await piRunAgent({
                  bundle: this.ctx.model,
                  system: subSystem,
                  prompt: task.prompt,
                  tools: childTools,
                  maxSteps: stepLimit,
                  ...(this.ctx.reasoningEffort ? { reasoningEffort: this.ctx.reasoningEffort } : {}),
                  temperature: this.temperature,
                  signal: this.ctx.abortSignal,
                })
                succeeded += 1
                results[idx] = {
                  index: idx,
                  id,
                  title,
                  ok: true,
                  result: (subRes.text ?? '').trim().slice(0, 12_000),
                  steps: subRes.steps,
                }
              } catch (err) {
                failed += 1
                results[idx] = {
                  index: idx,
                  id,
                  title,
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                }
              } finally {
                completed += 1
                this.updateLastLog(
                  `[并发子任务] 进度 ${completed}/${tasks.length}（并发 ${workerCount}，成功 ${succeeded}${failed > 0 ? `，失败 ${failed}` : ''}）…`,
                )
              }
            }
          }),
        )

        const finalResults = results.filter(Boolean)
        this.updateLastLog(
          `[并发子任务] 完成 ${succeeded}/${tasks.length}（并发 ${workerCount}${failed > 0 ? `，失败 ${failed}` : ''}）`,
        )

        return {
          ok: succeeded > 0,
          total: tasks.length,
          succeeded,
          failed,
          concurrency: workerCount,
          results: finalResults,
        }
      },
    })
    }

    return this.filterDisabledTools(tools)
  }

  /** 根据「工具管理」节点的勾选状态过滤已禁用的 tool，并应用节点库自定义的工具使用介绍（键名 `tool:<name>`） */
  protected filterDisabledTools(tools: Record<string, Tool>): Record<string, Tool> {
    const filtered: Record<string, Tool> = {}
    for (const [name, def] of Object.entries(tools)) {
      if (this.disabledToolNames.has(name)) continue
      const customDesc = getNodeBuiltinPromptOverride(`tool:${name}`)
      filtered[name] =
        customDesc !== undefined
          ? { ...def, description: customDesc }
          : def
    }
    return filtered
  }

  /** 从工具说明文本中剔除「工具管理」取消勾选的 tool，避免未启用工具出现在系统提示词中 */
  protected sanitizeToolDocByManager(doc: string): string {
    if (!doc || this.disabledToolNames.size === 0) return doc
    const disabledList = Array.from(this.disabledToolNames)
    const lines = doc.split('\n')
    const kept: string[] = []
    for (const line of lines) {
      let nextLine = line
      // 若整行是某个被禁用工具的独立调用说明（如 `- **工具**：\`foo\` / \`bar\``），只移除被禁用的片段
      let mentionsOnlyDisabled = false
      const backtickMatches = [...line.matchAll(/`([a-zA-Z_][a-zA-Z0-9_]*)(?:\([^`]*\))?`/g)]
      if (backtickMatches.length > 0) {
        const disabledInLine = backtickMatches.filter((m) => this.disabledToolNames.has(m[1]))
        if (disabledInLine.length === backtickMatches.length) {
          mentionsOnlyDisabled = true
        } else if (disabledInLine.length > 0) {
          for (const d of disabledList) {
            const escaped = d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            nextLine = nextLine
              .replace(new RegExp(`\\s*/\\s*\`${escaped}(?:\\([^)]*\\))?\`(?:（[^）]*）)?`, 'g'), '')
              .replace(new RegExp(`\`${escaped}(?:\\([^)]*\\))?\`(?:（[^）]*）)?\\s*/\\s*`, 'g'), '')
              .replace(new RegExp(`\`${escaped}(?:\\([^)]*\\))?\``, 'g'), '')
          }
        }
      }
      if (!mentionsOnlyDisabled) {
        kept.push(nextLine)
      }
    }
    return kept.join('\n').trim()
  }

  private inspectPythonScriptUsage(code: string): string {
    const hints: string[] = []
    // Extract explicit # usage: / # args: lines
    for (const line of code.split(/\r?\n/).slice(0, 16)) {
      const m = line.trim().match(/^#\s*(?:usage|args|参数|用法)\s*[:：]\s*(.+)$/i)
      if (m?.[1]) hints.push(m[1].trim())
    }
    // Extract argparse add_argument flags
    const argFlags: string[] = []
    const argRe = /add_argument\(\s*(['"][^'"]+['"](?:\s*,\s*['"][^'"]+['"])?)/g
    let match: RegExpExecArray | null
    while ((match = argRe.exec(code)) !== null) {
      const cleaned = match[1].replace(/['"\s]/g, '')
      if (cleaned && !argFlags.includes(cleaned)) argFlags.push(cleaned)
    }
    if (argFlags.length > 0) hints.push(`CLI参数: ${argFlags.join(', ')}`)
    else if (/\bsys\.argv\b/.test(code)) hints.push('支持位置参数 sys.argv')
    if (/\bsys\.stdin\b|\binput\s*\(/.test(code)) hints.push('支持 stdin 输入')
    return hints.join(' | ')
  }

  private describeApiTool(a: { name: string; usageNote?: string; step: PlanStep }): string {
    const p = a.step.params
    const method = String(p.method ?? 'GET').toUpperCase()
    const url = String(p.url ?? '').trim()
    const details: string[] = [`- API 请求「${a.name}」：${method} ${url || '(未配置 URL)'}`]
    if (a.usageNote) details.push(`  使用备注（请遵循）：${a.usageNote}`)

    // Query params
    try {
      const qRows = JSON.parse(String(p.queryParams ?? '[]')) as Array<{
        key?: string
        value?: string
        enabled?: boolean
      }>
      if (Array.isArray(qRows)) {
        const active = qRows.filter((r) => r && r.enabled !== false && r.key?.trim())
        if (active.length > 0) {
          details.push(
            `  Query 参数（可用 queryOverrides 覆盖）：${active.map((r) => `${r.key}=${r.value ?? ''}`).join(', ')}`,
          )
        }
      }
    } catch {
      /* ignore */
    }

    // Body type & template
    const bodyType = String(p.bodyType ?? 'none')
    if (bodyType === 'form') {
      try {
        const fRows = JSON.parse(String(p.formRows ?? '[]')) as Array<{
          key?: string
          value?: string
          enabled?: boolean
        }>
        if (Array.isArray(fRows)) {
          const active = fRows.filter((r) => r && r.enabled !== false && r.key?.trim())
          if (active.length > 0) {
            details.push(`  Form 字段：${active.map((r) => `${r.key}=${r.value ?? ''}`).join(', ')}`)
          }
        }
      } catch {
        /* ignore */
      }
    } else if (bodyType === 'json' || bodyType === 'raw') {
      const bodyStr = String(p.body ?? '').trim()
      if (bodyStr) {
        const compact = bodyStr.replace(/\s+/g, ' ').slice(0, 360)
        details.push(
          `  Body（${bodyType}${bodyType === 'json' ? '，可用 bodyPatch 合并字段' : ''}）：${compact}${bodyStr.length > 360 ? '…' : ''}`,
        )
      }
    }

    // Detect {{var}} placeholders across URL, Query, Body
    const scanText = [url, String(p.queryParams ?? ''), String(p.body ?? ''), String(p.formRows ?? '')].join('\n')
    const vars = new Set<string>()
    for (const m of scanText.matchAll(/\{\{([^{}]+)\}\}/g)) {
      const k = m[1].trim()
      if (k) vars.add(k)
    }
    if (vars.size > 0) {
      details.push(`  模板变量（可用 vars 注入）：${Array.from(vars).map((v) => `{{${v}}}`).join(', ')}`)
    }

    const extractPath = String(p.extractPath ?? '').trim()
    if (extractPath) {
      details.push(`  默认提取字段路径：${extractPath}`)
    }
    details.push(`  调用方式：call_api({ toolName: "${a.name}", vars?, queryOverrides?, bodyPatch? })`)
    return details.join('\n')
  }

  private describeJsonPreviewTool(j: {
    name: string
    locked: boolean
    readOnly?: boolean
    canManage: boolean
    usageNote?: string
    visualConfig: string
    content: string
  }): string {
    let curCount: number | null = null
    if (j.content.trim()) {
      try {
        const parsed = JSON.parse(j.content) as unknown
        if (Array.isArray(parsed)) curCount = parsed.length
        else if (parsed && typeof parsed === 'object') {
          const firstArr = Object.values(parsed as Record<string, unknown>).find((v) => Array.isArray(v))
          if (Array.isArray(firstArr)) curCount = firstArr.length
        }
      } catch {
        /* ignore */
      }
    }
    const appendVisualSchemaHint = (targetLines: string[]) => {
      if (!j.visualConfig) return
      try {
        const cfg = JSON.parse(j.visualConfig) as {
          sourcePath?: string
          selectedFields?: string[]
          fieldLabels?: Record<string, string>
          fieldModes?: Record<string, string>
        }
        if (Array.isArray(cfg.selectedFields) && cfg.selectedFields.length > 0) {
          const cols = cfg.selectedFields.map((f) => {
            const label = cfg.fieldLabels?.[f]
            const mode = cfg.fieldModes?.[f]
            const meta = [label, mode && mode !== 'auto' ? mode : ''].filter(Boolean).join('/')
            return meta ? `\`${f}\`(${meta})` : `\`${f}\``
          })
          targetLines.push(
            `- **表格列字段**：${cols.join('、')}${j.locked ? '（**已锁定**：写入/新增数据时只能使用这些字段名，严禁自行添加未定义的新字段）' : ''}`,
          )
        }
      } catch {
        /* ignore */
      }
    }

    if (j.readOnly) {
      const roLines = [
        `### JSON 预览 · ${j.name}`,
        `- **状态**：${curCount !== null ? `当前已有 **${curCount}** 条记录` : '当前为空'}；**只读（仅可读取，禁止新增、修改或删除）**`,
        `- **调用**：\`get_json_preview({ previewName: "${j.name}", startIndex?, endIndex? })\``,
      ]
      if (j.usageNote) roLines.push(`- **使用备注**：${j.usageNote}`)
      return roLines.join('\n')
    }
    if (!j.canManage) {
      const appendOnlyLines = [
        `### JSON 预览 · ${j.name}`,
        `- **状态**：${curCount !== null ? `当前已有 **${curCount}** 条记录` : '当前为空'}；**仅允许预览与新增（未开启「管理」权限，禁止修改、删除、清空或覆写）**${j.locked ? '；表格字段已锁定' : ''}`,
        `- **可用工具**：`,
        `  - 查看现有记录：\`get_json_preview({ previewName: "${j.name}", startIndex?, endIndex? })\``,
        `  - 增量新增记录：\`add_json_preview_items({ previewName: "${j.name}", items: [...], insertAt? })\``,
      ]
      if (j.usageNote) appendOnlyLines.push(`- **使用备注**：${j.usageNote}`)
      appendVisualSchemaHint(appendOnlyLines)
      return appendOnlyLines.join('\n')
    }
    const details = [
      `### JSON 预览 · ${j.name}`,
      `- **状态**：${curCount !== null ? `当前已有 **${curCount}** 条记录` : '当前为空'}；已开启「管理」权限，${j.locked ? '表格列配置已锁定（可增删改数据，不可修改列配置，也不可新增未定义字段）' : '可增删改数据与修改表格列配置'}`,
      `- **增量操作工具（优先使用，避免每次全量覆盖旧数据）**：`,
      `  - 查看现有记录：\`get_json_preview({ previewName: "${j.name}", startIndex?, endIndex? })\``,
      `  - 新增记录：\`add_json_preview_items({ previewName: "${j.name}", items: [...], insertAt? })\``,
      `  - 修改单条：\`update_json_preview_item({ previewName: "${j.name}", index? | matchField+matchValue, patch: {...}, replace? })\``,
      `  - 删除记录：\`delete_json_preview_items({ previewName: "${j.name}", indices? | matchField+matchValue })\``,
      `  - 清空全部：\`clear_json_preview({ previewName: "${j.name}" })\`（仅在需要清空重来时使用）`,
      j.locked
        ? `- **全量覆盖**：\`show_json_preview({ previewName: "${j.name}", data })\`（仅首次写入或需要整体替换时使用）。`
        : `- **全量覆盖 / 列配置**：\`show_json_preview({ previewName: "${j.name}", data, visualConfig? })\` / \`configure_json_preview({ previewName: "${j.name}", sourcePath?, selectedFields?, fieldLabels?, fieldModes?, alignX?, alignY? })\`。`,
    ]
    if (j.usageNote) details.push(`- **使用备注**：${j.usageNote}`)
    appendVisualSchemaHint(details)
    return details.join('\n')
  }

  protected buildToolInventoryLines(): string[] {
    const lines: string[] = []
    for (const m of this.memoryStates.values()) {
      const lockedCnt = m.items.filter((i) => i.locked).length
      const parts = [
        `### 记忆 · ${m.name}`,
        `- 已注入系统提示词（共 **${m.items.length}** 条记忆，上限 ${m.maxItems || '不限'} 条，每条 ${m.maxChars || '不限'} 字，已锁定 ${lockedCnt} 条）。`,
        `- **工具**：\`add_memory\` / \`update_memory\` / \`delete_memory\``,
      ]
      if (m.usageNote) parts.push(`- **使用备注**：${m.usageNote}`)
      lines.push(parts.join('\n'))
    }
    for (const p of this.pyStates.values()) {
      const dir = resolvePythonScriptsDir(p.scriptsDir, p.nodeId)
      const parts = [
        `### Python 脚本库 · ${p.name}`,
        `- **目录**：\`${dir}\`（${p.locked ? '已锁定 · 仅可执行' : '可新建 / 修改 / 删除 / 执行'}）`,
        `- **临时脚本（不落盘、跑完即弃）**：\`run_python_code({ boxName: "${p.name}", purpose: "用一句话说明本次执行目的", code, args?, stdin? })\``,
        `- **长期脚本（持久化 .py）**：\`list_python_scripts\` / \`read_python_script\` / \`run_python_script({ boxName: "${p.name}", scriptName, purpose: "用一句话说明本次执行目的", args?, stdin? })\`${p.locked ? '' : ' / `save_python_script`（仅保存需长期复用的脚本） / `delete_python_script`'}`,
      ]
      if (p.usageNote) parts.push(`- **使用备注**：${p.usageNote}`)
      if (p.scripts.length === 0) {
        parts.push('- **脚本列表**：_当前目录暂无脚本_')
      } else {
        parts.push('- **脚本列表**：')
        for (const s of p.scripts) {
          const usage = this.inspectPythonScriptUsage(s.code)
          const desc = s.description ? ` — ${s.description}` : ''
          const usagePart = usage ? ` _(${usage})_` : ''
          parts.push(`  - \`${s.name}\`${desc}${usagePart}`)
        }
      }
      lines.push(parts.join('\n'))
    }
    for (const d of this.douyinTools) {
      const parts = [
        `### 抖音开放 CLI · ${d.name}`,
        '- **调用**：`douyin_cli({ command, args?, data? })`，只读查询本人抖音账号数据（需已在「设置 → 工具 CLI」登录）。',
        '- **命令**：`video list`（自己的作品，args: ["--count","10"]）、`video text`（作品文本，args: ["--video-id","作品ID"]）、`user favorites`（收藏作品，args: ["--count","10"]）。',
      ]
      if (d.usageNote) parts.push(`- **使用备注**：${d.usageNote}`)
      if (d.note) parts.push(`- **补充说明**：${d.note}`)
      lines.push(parts.join('\n'))
    }
    for (const s of this.shellTools) {
      const shellLabel =
        s.shell === 'auto' ? (process.platform === 'win32' ? 'PowerShell' : 'Bash') : s.shell
      const parts = [
        `### 命令行 · ${s.name}`,
        `- **调用**：\`run_shell_command({ command, cwd?, summary? })\`（${shellLabel}，超时 ${Math.round(s.timeoutMs / 1000)}s${s.cwd ? `，默认目录 \`${s.cwd}\`` : '，默认目录为素材存储目录'}）。`,
      ]
      if (s.usageNote) parts.push(`- **使用备注**：${s.usageNote}`)
      if (s.note) parts.push(`- **补充说明**：${s.note}`)
      lines.push(parts.join('\n'))
    }
    for (const c of this.cliClientTools) {
      const sessionHint =
        c.cli.sessionMode === 'specific' && c.cli.sessionId
          ? `指定会话 ${c.cli.sessionId.slice(0, 8)}`
          : c.cli.sessionMode === 'continue'
            ? '继续最近会话'
            : '新建会话'
      const parts = [
        `### Cli端 · ${c.name}`,
        `- **调用**：\`send_cli_message({ message, toolName?, sessionMode?, sessionId? })\`，向本地 CLI（\`${c.cli.command || c.cli.tool}\`，${sessionHint}）发送消息并等待接收其返回值。`,
      ]
      if (c.usageNote) parts.push(`- **使用备注**：${c.usageNote}`)
      lines.push(parts.join('\n'))
    }
    for (const e of this.egoSkills) {
      if (this.mediaCaptureTools.some((mc) => mc.nodeId === e.nodeId)) continue
      const parts = [
        `### Ego 浏览器 · ${e.name}`,
        '- **调用**：`run_ego_script({ summary, code })` 操控本机已登录的 Ego 浏览器（完整 API 指南见文末）。',
      ]
      if (e.usageNote) parts.push(`- **使用备注**：${e.usageNote}`)
      lines.push(parts.join('\n'))
    }
    for (const ws of this.webSearchTools) {
      const engineDesc =
        ws.provider === 'agent-reach'
          ? `- 引擎：**Agent Reach**（本地 \`agent-reach\` CLI · 默认渠道 \`${ws.channel}\`，\`web_fetch\` 自动按链接识别平台）。`
          : `- 引擎：**DeepSeek 模型内置联网**（\`deepseek-flash\` · Responses API \`web_search\`，免独立搜索费）。`
      const callDesc =
        ws.provider === 'agent-reach'
          ? `- **调用**：\`web_search({ query, count?, channel? })\`（支持 \`web\`/\`bilibili\`/\`github\`/\`youtube\`/\`v2ex\`/\`xiaohongshu\`/\`reddit\`/\`twitter\`/\`xueqiu\` 等渠道搜索）与 \`web_fetch({ url })\`（自动按链接读取正文）。`
          : `- **调用**：\`web_search({ query, count?, ori_question? })\`（返回整理结果与引用来源）与 \`web_fetch({ url })\`（读取网页正文转 Markdown）。`
      const details = [
        `### 联网搜索 · ${ws.name}`,
        engineDesc,
        ws.note ? `- **说明**：${ws.note}` : '',
        ws.usageNote ? `- **使用备注**：${ws.usageNote}` : '',
        callDesc,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const j of this.jsonPreviewTools) {
      lines.push(this.describeJsonPreviewTool(j))
    }
    for (const tl of this.taskListTools) {
      const curItems = listTasks({ tableName: tl.tableName })
      const pendingCount = curItems.filter((i) => i.state === 'pending').length
      const permLabel = tl.locked
        ? '已锁定 · 仅可查询'
        : tl.canCreateTask
          ? '已开启创建权限 · 可创建与增删改查'
          : '仅可查询与修改（无创建任务权限，禁止创建新任务）'
      const allowedCalls = tl.locked
        ? ''
        : tl.canCreateTask
          ? ' / `batch_create_tasks` / `update_task` / `batch_update_tasks` / `batch_delete_tasks`'
          : ' / `update_task` / `batch_update_tasks`'
      const details = [
        `### 任务列表 · ${tl.tableName}`,
        `- 共 **${curItems.length}** 条任务（pending **${pendingCount}** 条，${permLabel}）。`,
        '- 每条任务含 `write_back_output` 字段（默认 `false`）：仅当该任务 `write_back_output` 为 `true` 时才需要在结束时回写 `output_data`，否则只需更新 `state` 即可。',
        tl.excludeInputFields?.length
          ? `- **已屏蔽输入字段**：查询返回中已自动移除 \`input_data\` 的 ${tl.excludeInputFields.map((f) => `\`${f}\``).join('、')} 字段。`
          : '',
        tl.usageNote ? `- **使用备注**：${tl.usageNote}` : '',
        `- **调用**：\`batch_query_tasks({ tableName: "${tl.tableName}", states?, ids?, date?, readyOnly? })\`${allowedCalls}`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const tt of this.textTreeTools) {
      let rootCount = 0
      try {
        const parsed = JSON.parse(tt.treeJson || '[]') as unknown
        if (Array.isArray(parsed)) rootCount = parsed.length
      } catch {
        rootCount = 0
      }
      const details = [
        `### 文本树 · ${tt.name}`,
        `- 当前 **${rootCount}** 个根节点（${tt.locked ? '已锁定 · 仅可读取' : '可读写树形 Markdown，自动保护已锁定节点'}）。`,
        tt.usageNote ? `- **使用备注**：${tt.usageNote}` : '',
        `- **调用**：\`get_text_tree({ treeName: "${tt.name}" })\`${tt.locked ? '' : ' / `upsert_tree_node` / `set_text_tree` / `delete_tree_node`'}`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const ad of this.argumentDagTools) {
      let topic = ''
      let nodeCount = 0
      try {
        const parsed = JSON.parse(ad.dagJson || '{}') as { topic?: string; nodes?: unknown[] }
        topic = String(parsed.topic ?? '').trim()
        nodeCount = Array.isArray(parsed.nodes) ? parsed.nodes.length : 0
      } catch {
        /* ignore */
      }
      const details = [
        `### 论点树 · ${ad.name}`,
        `- 主题「${topic || '未设定'}」，当前 **${nodeCount}** 个原子节点（${ad.locked ? '只读 · 仅提供只读工具，如需编辑请在已连接工具中开启「编辑」' : '可读写 DAG 论点图谱；节点分「分论/结论」(无需数据) 与「事实」(需数据验实)；保护已锁定节点与叶点'}）。`,
        ad.usageNote ? `- **使用备注**：${ad.usageNote}` : '',
        `- **调用**：\`get_argument_dag({ dagName: "${ad.name}" })\` / \`get_argument_article\` / \`git_log_argument_dag\` / \`git_diff_argument_dag\`${ad.locked ? '' : ' / `upsert_argument_node` / `delete_argument_node` / `upsert_argument_link` / `delete_argument_link` / `replace_argument_dag` / `set_narrative_order` / `update_narrative_order` / `set_argument_article` / `edit_argument_article` / `git_commit_argument_dag` / `git_restore_argument_dag`'}`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const ti of this.textInputTools) {
      let modeSummary = `单文本（当前 ${ti.text.length} 字符）`
      try {
        const parsed = ti.itemsJson ? (JSON.parse(ti.itemsJson) as unknown) : null
        if (Array.isArray(parsed) && parsed.length >= 2) {
          const keys = parsed
            .map((it) => String((it as { key?: unknown })?.key ?? '').trim())
            .filter(Boolean)
          modeSummary = `多文本（共 ${parsed.length} 项${keys.length ? `，Key：${keys.join('、')}` : ''}）`
        }
      } catch {
        /* ignore */
      }
      const details = [
        `### 文本输入 · ${ti.name}`,
        `- ${modeSummary}（${ti.locked ? '只读 · 仅可读取' : '可读取并实时修改，变更同步到画布'}）。`,
        ti.usageNote ? `- **使用备注**：${ti.usageNote}` : '',
        `- **调用**：\`read_text_input({ nodeName: "${ti.name}" })\`${ti.locked ? '' : ` / \`write_text_input({ nodeName: "${ti.name}", text?, key?, items?, mode? })\``}`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const ii of this.imageInputTools) {
      let modeSummary = ii.file.trim() ? '单图片（已选 1 张）' : '单图片（未选择）'
      try {
        const parsed = ii.itemsJson ? (JSON.parse(ii.itemsJson) as unknown) : null
        if (Array.isArray(parsed) && parsed.length >= 2) {
          const keys = parsed
            .map((it) => String((it as { key?: unknown })?.key ?? '').trim())
            .filter(Boolean)
          modeSummary = `多图片（共 ${parsed.length} 项${keys.length ? `，Key：${keys.join('、')}` : ''}）`
        }
      } catch {
        /* ignore */
      }
      const details = [
        `### 图片输入 · ${ii.name}`,
        `- ${modeSummary}（${ii.locked ? '只读 · 仅可读取' : '可读取并实时修改，支持图片 URL 或本机路径'}）。`,
        ii.usageNote ? `- **使用备注**：${ii.usageNote}` : '',
        `- **调用**：\`read_image_input({ nodeName: "${ii.name}" })\`${ii.locked ? '' : ` / \`write_image_input({ nodeName: "${ii.name}", imageUrl?, key?, items? })\``}`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const pt of this.promptTemplateTools) {
      const varHint =
        pt.upstreamVariables.length > 0
          ? `；可用变量：${pt.upstreamVariables.map((v) => `\`{{${v}}}\``).join('、')}`
          : ''
      const details = [
        `### 提示词模板 · ${pt.name}`,
        `- 当前模板 ${pt.template.length} 字符${varHint}（${pt.locked ? '只读 · 仅可读取' : '可读取并实时修改模板内容'}）。`,
        pt.usageNote ? `- **使用备注**：${pt.usageNote}` : '',
        `- **调用**：\`read_prompt_template({ nodeName: "${pt.name}" })\`${pt.locked ? '' : ` / \`write_prompt_template({ nodeName: "${pt.name}", template?, mode?, search?, replaceWith? })\``}`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const pv of this.previewTools) {
      const kinds: string[] = []
      if (pv.text) kinds.push(`文本(${pv.text.length}字)`)
      if (pv.images.length > 1) kinds.push(`多图(${pv.images.length}张)`)
      else if (pv.image) kinds.push('图片')
      if (pv.video) kinds.push('视频')
      if (pv.audio) kinds.push('音频')
      if (pv.html) kinds.push('HTML')
      const summary = kinds.length > 0 ? kinds.join(' / ') : '暂无内容'
      const details = [
        `### 预览 · ${pv.name}`,
        `- 当前内容：${summary}（${pv.locked ? '只读 · 仅可查看' : '可查看并实时修改内容'}）。`,
        pv.usageNote ? `- **使用备注**：${pv.usageNote}` : '',
        `- **调用**：\`read_preview({ nodeName: "${pv.name}" })\`${pv.locked ? '' : ` / \`write_preview({ nodeName: "${pv.name}", content?, mode?, search?, replaceWith? })\` / \`replace_preview_text({ nodeName: "${pv.name}", search?, replaceWith?, replaceAll?, replacements? })\``}`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const asr of this.subtitleAsrTools) {
      const m = String(asr.step.params?.model ?? 'small')
      const lang = String(asr.step.params?.language ?? 'auto')
      const details = [
        `### 字幕识别 · ${asr.name}`,
        `- 使用本机 faster-whisper（CUDA 显卡，默认模型 \`${m}\`，语言 \`${lang}\`）。`,
        asr.usageNote ? `- **使用备注**：${asr.usageNote}` : '',
        `- **调用**：\`transcribe_subtitles({ toolName: "${asr.name}", mediaUrl?, language?, model? })\``,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const vr of this.videoReadTools) {
      if (this.mediaCaptureTools.some((mc) => mc.nodeId === vr.nodeId)) continue
      const quality = String(vr.step.params?.quality ?? 'standard')
      const mode = String(vr.step.params?.mode ?? 'grid')
      const details = [
        `### 读视频技能 · ${vr.name}`,
        `- 支持本地视频或网页视频链接（免整片下载），按场景/跳点抽帧拼宫格并由视觉模型分析（默认 \`${quality}/${mode}\`）。`,
        vr.usageNote ? `- **使用备注**：${vr.usageNote}` : '',
        `- **快速过视频**：\`read_video_overview({ toolName: "${vr.name}", videoUrl?, startSec?, endSec?, detail?: "coarse"|"standard"|"fine", prompt? })\` 不传区间则过全量，传入区间+细度可局部卡秒。`,
        `- **单帧精看**：\`inspect_video_frame({ toolName: "${vr.name}", videoUrl?, timestampSec, question? })\` 截取指定秒数高清满幅帧细看。`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const mc of this.mediaCaptureTools) {
      const fmtH = (h: number) => (h === 0 ? '原画' : h === 1440 ? '2K' : `${h}p`)
      const resLabel =
        mc.clipMinHeight === mc.clipMaxHeight
          ? fmtH(mc.clipMaxHeight)
          : `${fmtH(mc.clipMinHeight)}~${fmtH(mc.clipMaxHeight)}`
      const audioLabel = mc.clipWithAudio ? '保留原声' : '静音'
      const details = [
        `### 视图抓取技能 · ${mc.name}（继承 Ego 浏览器 + 读视频）`,
        `- 规格限制：精看最大区间 \`${mc.fineScanMaxSec}s\`，单次最大下载 \`${mc.maxDownloadSec}s\`（硬上限 30s），画质 \`${resLabel}\`，\`${audioLabel}\`，所有素材统一存入设置里的素材目录。`,
        mc.note ? `- **抓取偏好**：${mc.note}` : '',
        mc.usageNote ? `- **使用备注**：${mc.usageNote}` : '',
        `- **视频素材标准 4 步流程（严禁整片下载，严禁滥用单帧精看）**：`,
        `  1. **全片粗看 → 锁定 ≤${mc.fineScanMaxSec}s 区间**：调用 \`read_video_overview({ toolName: "${mc.name}", videoUrl, detail: "coarse", prompt })\` 快速扫整个视频，确认一个不超过 ${mc.fineScanMaxSec} 秒的候选区间。`,
        `  2. **区间精看 → 锁定 ≤${mc.maxDownloadSec}s 区间并下载**：对该 ≤${mc.fineScanMaxSec}s 区间调用 \`read_video_overview({ toolName: "${mc.name}", videoUrl, startSec, endSec, detail: "fine", prompt })\` 一次看宫格定位出 ≤${mc.maxDownloadSec}s 的目标区间，然后调用 \`record_web_video({ url, startSec, endSec })\` 下载到本地。`,
        `  3. **本地精看 → 卡准精确起止秒数**：对刚下载到本地的片段再调一次 \`read_video_overview({ toolName: "${mc.name}", videoUrl: localPath, detail: "fine", prompt })\`，精准确认 10~20s 的入点与出点。`,
        `  4. **精准裁剪为最终素材**：调用 \`clip_local_video({ source: localPath, startSec, endSec })\` 裁剪为 **10~20 秒** 的干净素材。`,
        `- **注意**：定位片段一律用 \`read_video_overview(detail: "fine")\` 一次看宫格，**不要反复调用 \`inspect_video_frame\` 逐秒查帧**（仅在极少数需要辨认小字/水印时偶尔调用，最多 3 次）。`,
        `- 网页图文/图片：直接用 \`run_ego_script\` 提取并保存到素材目录（CREATEFLOW_MEDIA_DIR）。`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const ff of this.ffmpegTools) {
      const details = [
        `### FFmpeg 沙箱技能 · ${ff.name}`,
        `- 严格沙箱执行（超时 \`${Math.round(ff.timeoutMs / 1000)}s\`，无 Shell 注入、禁止联网、输入仅限素材目录内文件、输出自动按素材命名规则落盘）。`,
        ff.note ? `- **处理偏好**：${ff.note}` : '',
        ff.usageNote ? `- **使用备注**：${ff.usageNote}` : '',
        `- **探测信息**：\`ffprobe_media({ inputPath })\` 查看时长、分辨率、帧率、编码与音轨。`,
        `- **执行裁剪/处理**：\`run_ffmpeg({ inputs: [...], inputArgs?, args: [...], outputFilename, dataFlow? })\`（不要在 \`args\` 中传 \`-i\` 或输出路径，由沙箱自动拼接与落盘）。`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const sfx of this.sfxTools) {
      const details = [
        `### SFX 音效生成 · ${sfx.name}`,
        '- 只支持基础波形和自定义采样，按代码合成 WAV 并保存到素材目录。',
        sfx.note ? `- **风格偏好**：${sfx.note}` : '',
        sfx.usageNote ? `- **使用备注**：${sfx.usageNote}` : '',
        '调用 generate_audio，传入 code 即可生成 WAV。例如 {"code":"sample({duration:1},t=>sin(2*PI*440*t)*exp(-4*t))"}。可选 filename、duration、fps、volume、seed。分轨请分别调用并复用返回的 mediaUrl。',
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const pr of this.projectReadTools) {
      const enabledStr = pr.enabledTools.map((x) => `\`${x}\``).join('、')
      const scopeStr =
        pr.includePaths.length > 0
          ? `仅限子目录：${pr.includePaths.join(', ')}`
          : '整个项目根目录'
      const details = [
        `### 项目阅读（只读源码工具） · ${pr.name}`,
        `- **项目根目录**：\`${pr.rootDir}\``,
        `- **允许阅读范围**：${scopeStr}`,
        pr.excludePatterns.length > 0 ? `- **排除路径**：${pr.excludePatterns.join(', ')}` : '',
        `- **可用工具**：${enabledStr}（均为安全只读操作，不会修改源码）`,
        pr.usageNote ? `- **使用备注**：${pr.usageNote}` : '',
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const jj of this.jevJudgeTools) {
      const mode = String(jj.step.params?.mode ?? 'noul')
      const instr = String(jj.step.params?.instructions ?? '').trim()
      const details = [
        `### Jev 多模态质检 · ${jj.name}`,
        `- 对接 Jev / Gemini Decisions API（默认模式 \`${mode}\`，支持图片、本地视频自动抽帧、文本与批量素材列表并行评估）。`,
        instr && mode !== 'multi' ? `- **默认判断问题**：${instr}` : '',
        jj.usageNote ? `- **使用备注**：${jj.usageNote}` : '',
        `- **单条判断**：\`jev_judge({ toolName: "${jj.name}", media?: "本地路径或URL", text?: "标题/说明/上下文", instructions?, mode? })\``,
        `- **批量筛查**：\`jev_judge({ toolName: "${jj.name}", items: [{ title, image, description, ... }] })\` 返回通过/未通过分组与各维度概率。`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const jt of this.judgeTools) {
      let count = 0
      try {
        const arr = JSON.parse(String(jt.step.params?.criteriaItemsJson ?? '[]')) as unknown
        if (Array.isArray(arr)) count = arr.length
      } catch {
        /* ignore */
      }
      const details = [
        `### 判断器 · ${jt.name}`,
        `- 复合质量判断工具（已配置 ${count} 组评分项，支持 AI / Jev / Python 脚本批量评判）。`,
        jt.usageNote ? `- **使用备注**：${jt.usageNote}` : '',
        `- **执行评判**：\`run_judge({ toolName: "${jt.name}", content?: "...", items?: [...] })\``,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const kb of this.kbTools) {
      const { docs, totalChunks } = listKbDocuments(kb.kbId)
      const docPreview =
        docs.length > 0
          ? docs
              .slice(0, 10)
              .map((d) => `\`${d.source}\` (${d.chunkCount}块, id=${d.id})`)
              .join('、') + (docs.length > 10 ? ` 等共 ${docs.length} 篇` : '')
          : '_暂无文档_'
      const modeDesc =
        kb.embedConfig?.mode === 'api' && kb.embedConfig.model
          ? `在线向量 \`${kb.embedConfig.model}\``
          : '内置本地向量'
      const details = [
        `### 向量知识库 · ${kb.name}`,
        `- SQLite（${modeDesc}，共 **${docs.length}** 篇 / **${totalChunks}** 块，默认 Top-${kb.topK}，${kb.locked ? '已锁定 · 仅可检索' : '可检索与写入'}）。`,
        kb.usageNote ? `- **使用备注**：${kb.usageNote}` : '',
        `- **已存文档**：${docPreview}`,
        `- **调用**：\`search_knowledge({ kbName: "${kb.name}", query, topK? })\`${kb.locked ? '' : ` / \`add_knowledge({ kbName: "${kb.name}", source, content })\``}`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const a of this.apiTools) {
      lines.push(this.describeApiTool(a))
    }
    for (const nt of this.nodeTools) {
      if (nt.agentRelation === 'parent' || nt.agentRelation === 'child' || nt.agentRelation === 'peer') {
        const roleLabel =
          nt.agentRelation === 'parent'
            ? '父智能体'
            : nt.agentRelation === 'peer'
              ? '互联智能体'
              : '子智能体'
        const desc = nt.description?.trim()
        const descBlock = desc
          ? desc.includes('\n')
            ? `- **身份和职责**：\n${desc
                .split(/\r?\n/)
                .map((l) => `  ${l}`)
                .join('\n')}`
            : `- **身份和职责**：${desc}`
          : ''
        const cardListDirectHint =
          nt.nodeKind === 'card-list' && nt.agentRelation !== 'parent' && this.ctx.step.type !== 'card-list'
            ? `- **直连只读与增量导出**：你已直接拥有 \`list_cards({ toolName: "${nt.name}" })\`、\`export_cards_images({ toolName: "${nt.name}", cardIds?, chapterId?, force? })\` 与 \`export_cards_videos({ toolName: "${nt.name}", cardIds?, chapterId?, force? })\` 工具，可直接读取该卡片列表最新源码并导出图/视频（按源码内容 hash 自动缓存，未改动卡片秒级复用），质检前直接调用即可，无需发消息让子智能体重新导出。`
            : ''
        const directorDirectHint =
          nt.nodeKind === 'director-timeline' && nt.agentRelation !== 'parent' && this.ctx.step.type !== 'director-timeline'
            ? `- **直连轨道与效果编排**：你已直接拥有 \`get_director_state({ toolName: "${nt.name}" })\`、\`manage_director_track\`、\`upsert_director_clip\`、\`set_director_timeline\`、\`delete_director_clip\` 与 \`update_director_settings\` 工具，可直接管理该节点的 5 类轨道（镜头/动效/字幕/音效/BGM）并编排轨道上的运镜、卡片动效、立起、进出 2D、字幕与音频效果，改动会实时同步到画布预览。`
            : ''
        let commHint = ''
        if (nt.agentRelation === 'peer') {
          if (nt.messageTemplate?.enabled) {
            const fieldHint = formatFormFieldsHint(nt.messageTemplate.fields)
            commHint = `- **互联通信（表单模板）**：\`send_agent_message({ agentName: "${nt.name}", formData: { ... } })\`（已开启发消息模板，请按字段填写 formData：${fieldHint || '见模板占位符'}）`
          } else {
            commHint = `- **互联通信**：\`send_agent_message({ agentName: "${nt.name}", message: "要发送的消息内容" })\`（工具口互联，双方可相互发送消息并获取回复）`
          }
        } else if (nt.agentRelation === 'child') {
          if (nt.blockChildDispatch) {
            commHint = `- **派发已禁止**：禁止向子智能体「${nt.name}」派发任务消息。`
          } else if (nt.messageTemplate?.enabled) {
            const fieldHint = formatFormFieldsHint(nt.messageTemplate.fields)
            commHint = `- **委派子任务（表单模板）**：\`call_node_tool({ toolName: "${nt.name}", formData: { ... } })\`（已开启发消息模板，请按字段填写 formData：${fieldHint || '见模板占位符'}）`
          } else {
            commHint = `- **委派子任务**：\`call_node_tool({ toolName: "${nt.name}", inputs: { prompt: "具体任务指令" } })\`（相当于向该子智能体发送任务消息并立即返回；它完成后会自动把结果发回你的对话并排队依次处理）`
          }
        } else if (nt.agentRelation === 'parent') {
          if (nt.blockParentReply) {
            commHint = `- **父节点回复已禁止**：禁止向父智能体「${nt.name}」主动汇报或回复结果。`
          } else if (nt.messageTemplate?.enabled) {
            const fieldHint = formatFormFieldsHint(nt.messageTemplate.fields)
            commHint = `- **向父节点汇报（回复表单）**：\`report_to_parent({ parentName: "${nt.name}", formData: { ... }, ok? })\`（已开启回复表单，请按字段填写 formData：${fieldHint || '见模板占位符'}）`
          } else {
            commHint = `- **向父节点汇报**：\`report_to_parent({ parentName: "${nt.name}", message: "简洁汇报任务结论或阻塞原因", ok? })\``
          }
        }
        lines.push(
          [
            `### ${roleLabel} · ${nt.name}`,
            descBlock,
            commHint,
            cardListDirectHint,
            directorDirectHint,
            nt.usageNote ? `- **备注**：${nt.usageNote}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        )
        continue
      }
      const heading = `### 工作流节点 · ${nt.name} (\`${nt.nodeKind}\`)`
      const details = [
        heading,
        nt.description ? `> ${nt.description}` : '',
      ].filter(Boolean)
      if (nt.usageNote) details.push(`- **使用备注**：${nt.usageNote}`)
      if (nt.inputPorts && nt.inputPorts.length > 0) {
        const portsStr = nt.inputPorts
          .map((p) => `\`${p.id}\`(${p.label}, ${p.type}${p.optional ? ', 可选' : ', 必填'})`)
          .join('、')
        details.push(`- **输入端口**：${portsStr}`)
      }
      const keyParams = Object.entries(nt.step.params)
        .filter(([k, v]) => {
          if (v === '' || v === undefined || v === null) return false
          if (/apiKey|secret|token|cookie|password|cliConfig|sessionsJson|visualConfig|basePrompt|refImages/i.test(k)) return false
          return String(v).length <= 120
        })
        .slice(0, 8)
        .map(([k, v]) => `\`${k}=${JSON.stringify(v)}\``)
      if (keyParams.length > 0) {
        details.push(`- **当前参数**：${keyParams.join('、')}`)
      }
      if (nt.nodeKind === 'card-list' && this.ctx.step.type !== 'card-list') {
        details.push(
          `- **直连只读与增量导出**：可直接调用 \`list_cards({ toolName: "${nt.name}" })\` 查看最新卡片清单，或调用 \`export_cards_images\` / \`export_cards_videos\` 直接读取最新源码导出图/视频（按源码内容 hash 自动缓存，未改动卡片秒级复用）。`,
        )
      }
      if (nt.nodeKind === 'director-timeline' && this.ctx.step.type !== 'director-timeline') {
        details.push(
          `- **直连轨道与效果编排**：可直接调用 \`get_director_state({ toolName: "${nt.name}" })\`、\`manage_director_track\`、\`upsert_director_clip\`、\`set_director_timeline\`、\`delete_director_clip\` 与 \`update_director_settings\` 管理轨道并编排镜头/动效/字幕/音频效果。`,
        )
      }
      if (nt.nodeKind === 'text-to-image') {
        const conc = Math.max(1, Math.min(20, Math.round(Number(nt.step.params?.concurrency ?? 5) || 5)))
        details.push(
          `- **并发生图**：支持批量并发生图（当前配置默认 **${conc} 并发**）。生成 **2 张及以上**图片时，请优先使用 \`batch_generate_images({ toolName: "${nt.name}", tasks: [{ label?, prompt, aspectRatio?, clarity?, images? }, ...], concurrency? })\` 一次性并发生成，不要逐张串行调用。`,
        )
        const bp = String(nt.step.params?.basePrompt ?? '').trim()
        if (bp) {
          details.push(
            `- **已连入生图的基础提示词/风格规范**（调用该生图工具时会自动合并，你传入的 \`inputs.prompt\` 必须严格遵循此规范，不得写出与之冲突的画风或背景色）：\n${bp
              .split('\n')
              .map((line) => `  > ${line}`)
              .join('\n')}`,
          )
        }
        const rawRefs = String(nt.step.params?.refImages ?? '').trim()
        if (rawRefs) {
          try {
            const parsedRefs = JSON.parse(rawRefs) as unknown
            if (Array.isArray(parsedRefs) && parsedRefs.length > 0) {
              details.push(
                `- **已连入生图的参考图片（${parsedRefs.length} 张）**：${parsedRefs.join('、')}（调用该生图工具时会自动作为参考图传入，如需额外参考图可通过 \`inputs.images\` 补充）`,
              )
            }
          } catch {
            /* ignore */
          }
        }
      }
      details.push(`- **调用**：\`call_node_tool({ toolName: "${nt.name}", inputs?, params? })\``)
      lines.push(details.join('\n'))
    }
    return lines
  }

  protected buildMemoryContextBlock(): string {
    if (this.memoryStates.size === 0) return ''
    const blocks: string[] = []
    for (const m of this.memoryStates.values()) {
      const meta = `当前 ${m.items.length} / ${m.maxItems || '不限'} 条，每条上限 ${m.maxChars || '不限'} 字，${m.locked ? '只读' : '可维护未锁定条目'}`
      const parts = [`### ${m.name}`, `> ${meta}`]
      if (m.writePrompt) {
        parts.push(`> **写入规范**：${m.writePrompt}`)
      }
      if (m.items.length > 0) {
        m.items.forEach((item, idx) => {
          const status = item.locked ? '仅不可修改' : '可修改'
          const indented = item.content
            .split(/\r?\n/)
            .map((l) => `  ${l}`)
            .join('\n')
          parts.push(`${idx + 1}. **\`${item.id}\`** _(${status})_\n${indented}`)
        })
      } else {
        parts.push('_暂无记忆条目_')
      }
      blocks.push(parts.join('\n\n'))
    }
    return blocks.join('\n\n')
  }

  protected builtTools: Record<string, Tool> = {}

  protected get resourceDirRule(): string {
    const dir = resolveMediaDir().replace(/\\/g, '/')
    const wfName = String(this.ctx.step.params?.__workflowName ?? '').trim() || '默认工作流'
    const compName = (this.ctx.step.title || this.ctx.step.id || '智能体').trim()
    const compId = (this.ctx.step.id || 'node').trim()
    const nodeDirPath = `${dir}/${wfName}/${compName}-${compId}`
    return [
      '【素材存储、临时文件与跨智能体文件传输规范（必须严格遵守）】',
      `- 所有下载、抓取、生成、导出、缓存或中间产物文件，**必须统一放在设置里配置的素材目录**：\`${dir}\`。`,
      '- **跨智能体传文件统一用句柄，严禁手拼本地路径**：智能体之间交接文件一律使用工具返回的 `uri`（`artifact://<id>`）或 `mediaUrl`（`/api/media/<id>`）；不确定上游产出了哪些临时文件时，直接调用 `list_run_files` 查看。',
      '- **临时文件 vs 正式素材分层（统一归属到当前节点目录）**：',
      `  - 临时脚本/草稿/中间调试文件：统一放入**当前节点目录**下的 \`.tmp/\`（\`${nodeDirPath}/.tmp/\`，已注入 \`CREATEFLOW_TEMP_DIR\` / \`TMP\` / \`TEMP\` / \`TMPDIR\`），严禁放到素材根目录的 \`.tmp/\` 或项目根目录。`,
      `  - 仅本次运行用到的中间产物/草稿/临时片段：优先调用 \`save_temp_file({ filename, source?, content?, base64? })\`，落盘到当前节点目录下的 \`.runs/<runId>/\`（\`${nodeDirPath}/.runs/<runId>/\`）并返回 \`artifact://...\`，过期会自动清理，不污染正式素材库。`,
      '  - 需要长期保留的最终成果：调用 `save_material({ filename, source?, content?, base64?, dataFlow? })`（可直接传 `source: "artifact://..."` 将临时文件晋升为正式素材），按 `工作流名称/[数据流/]组件名-组件id/素材名称` 归档。',
      `  - 当前节点正式素材默认路径示例：\`${nodeDirPath}/素材名称\`（无数据流时省略数据流层级）。`,
      '- **避免重复保存**：`run_ffmpeg`、`generate_audio`、`clip_local_video`、`record_web_video` 的产出已自动落盘并注册返回 `mediaUrl`（`/api/media/...` 直链），**严禁**对它们的产出文件再调用 `save_material` 制造重复副本，也不要把同一素材重复写入下游预览表两次。',
      '- **严禁**在项目根目录、素材根目录 `.tmp/` 或任意其他位置新建 `tmp/`、`temp/`、`output/` 等目录存放临时文件；若通过 Python / Ego / 命令行写临时脚本或文件，一律使用当前节点目录 `.tmp/`（环境变量 `CREATEFLOW_TEMP_DIR` / `CREATEFLOW_NODE_DIR`）。',
    ].join('\n')
  }

  protected get childAgentConstraintRule(): string {
    if (this.ctx.step.params?.__subAgentRole !== 'child') return ''
    const parentName = String(this.ctx.step.params?.__parentAgentName ?? '').trim() || '父节点'
    return [
      '【子智能体身份约束】',
      '你当前作为父节点「' + parentName + '」的子智能体执行任务。',
      '仅在父节点委派的任务已有明确最终结果（全部产出完成，或遇到无法自行解决的失败/阻塞）时，再调用 `report_to_parent` 或在最终回复中汇总交付结果；**严禁在任务进行中汇报进度、阶段状态或“已收到/正在执行”类消息**；严禁向其他平级智能体发起对话。',
      '沟通与汇报务必简洁，重点说明任务情况、结果结论（或阻塞原因），不要展开冗长详情。',
    ].join('\n')
  }

  protected buildAgentProfileSection(): string {
    const demoteH1 = (raw: string) => raw.replace(/^#(\s+)/gm, '##$1')
    const agentName = String(this.ctx.step.title ?? '').trim()
    const agentDesc = String(this.ctx.step.params?.agentDescription ?? '').trim()
    const builtinMem = String(this.ctx.step.params?.builtinMemory ?? '').trim()
    const outForm = parseOutputFormConfig(this.ctx.step.params?.outputFormConfig)
    const outFields = getValidFormFields(outForm.fields)
    const outFormBlock =
      outFields.length > 0
        ? `# 输出表单\n\n完成任务后必须调用 \`submit_output_form({ data: { ... } })\`，严格按以下**原始字段名**（严禁翻译成英文或改名）填写并**输出合法的 JSON 对象**（不限于文本，可按描述提供数字、布尔、数组/对象或图片/视频/音频链接、` +
          '`artifact://` 句柄等）到多媒体输出口；若工具返回失败消息，请根据错误提示修正后重新调用 \`submit_output_form\` 直到输出成功：\n' +
          outFields
            .map((f) => {
              const optNote = f.options && f.options.length > 0 ? `；可选值：${f.options.join(' / ')}` : ''
              return `- \`${f.key}\`（${f.required ? '必填' : '可选'}）：${f.description || '无描述'}${optNote}`
            })
            .join('\n')
        : this.ctx.step.type === 'data-filter'
          ? '# 数据过滤输出\n\n过滤完成后请务必调用 `submit_filter_result({ passed, rejected, summary })` 将通过与淘汰的数据输出到下游端口（否则下游节点无法收到结果）。'
          : ''
    const parts = [
      agentName ? `# 智能体名称\n\n${agentName}` : '',
      agentDesc ? `# 身份和职责\n\n${demoteH1(agentDesc)}` : '',
      builtinMem ? `# 内置记忆\n\n${demoteH1(builtinMem)}` : '',
      outFormBlock,
    ].filter(Boolean)
    return parts.join('\n\n')
  }

  /** 将工具说明块（原 buildToolInventoryLines 输出）归属到对应的工具分类 */
  private resolveInventoryGroup(block: string, hasMediaCapture: boolean): string {
    const firstLine = block.split(/\r?\n/, 1)[0]?.trim() ?? ''
    if (/^###\s*记忆\b/.test(firstLine)) return '记忆管理'
    if (/^###\s*Python/i.test(firstLine)) return 'Python 脚本'
    if (/^###\s*抖音/.test(firstLine)) return '抖音开放 CLI'
    if (/^###\s*命令行/.test(firstLine)) return '命令行'
    if (/^###\s*Ego\b/i.test(firstLine) || /^#+\s*Ego\b/i.test(firstLine)) {
      return hasMediaCapture ? '视图抓取' : 'Ego 浏览器'
    }
    if (/^###\s*联网搜索/.test(firstLine)) return '联网搜索'
    if (/^###\s*JSON\s*预览/i.test(firstLine)) return 'JSON 预览'
    if (/^###\s*素材列表/.test(firstLine)) return '素材列表'
    if (/^###\s*任务列表/.test(firstLine)) return '任务列表'
    if (/^###\s*文本树/.test(firstLine)) return '文本树'
    if (/^###\s*字幕识别/.test(firstLine)) return '语音转字幕'
    if (/^###\s*读视频/.test(firstLine)) return hasMediaCapture ? '视图抓取' : '视频理解'
    if (/^###\s*视图抓取/.test(firstLine)) return '视图抓取'
    if (/^###\s*FFmpeg/i.test(firstLine)) return 'FFmpeg 技能'
    if (/^###\s*SFX/i.test(firstLine)) return '音效生成'
    if (/^###\s*Jev/i.test(firstLine)) return 'Jev 质检'
    if (/^###\s*向量知识库/.test(firstLine)) return '向量知识库'
    if (/^###\s*(?:API|HTTP)/i.test(firstLine)) return 'API 请求'
    if (/^###\s*(?:父智能体|子智能体|互联智能体|工作流节点)/.test(firstLine)) return '智能体与节点协作'
    return '其他工具'
  }

  /** 将当前已挂载的工具与对应工具说明按「工具分类 → 具体 tool + 说明」两层树结构格式化为 Markdown */
  protected buildToolListSection(inventoryBlocks: string[] = []): string {
    const entries = Object.entries(this.builtTools)
    if (entries.length === 0 && inventoryBlocks.length === 0) return ''

    const hasMediaCapture = this.ctx.boundTools.some(
      (t) => t.toolKind === 'media-capture' || t.nodeKind === 'media-capture',
    )

    const groupDefs: Array<{ label: string; tools: string[] }> = [
      {
        label: '内置协作',
        tools: [
          'ask_user_options',
          'run_subtasks',
          'run_tool_background',
          'check_background_tools',
          'save_material',
          'set_result',
          'finish',
        ],
      },
      {
        label: '提示词调优',
        tools: [
          'list_child_prompts',
          'get_child_prompt',
          'overwrite_child_prompt',
          'append_child_prompt',
          'replace_child_prompt',
          'commit_child_prompt_version',
          'list_child_prompt_versions',
          'restore_child_prompt_version',
          'rollback_child_prompt',
        ],
      },
      {
        label: '目标监督',
        tools: ['get_goal_task_tree', 'read_goal_task_node', 'finish_goal', 'pause_goal'],
      },
      {
        label: '分镜编辑',
        tools: ['get_shots', 'set_shots', 'update_shot', 'delete_shot', 'generate_shot_image', 'generate_shot_audio'],
      },
      {
        label: 'Canvas 分镜',
        tools: [
          'get_canvas_shots',
          'grep_canvas_shots',
          'read_canvas_shot_code',
          'patch_canvas_shot_code',
          'batch_patch_canvas_shots',
          'set_canvas_shots',
          'add_canvas_shot',
          'update_canvas_shot',
          'delete_canvas_shot',
          'git_commit_canvas',
          'git_log_canvas',
          'git_restore_canvas',
        ],
      },
      {
        label: '卡片列表',
        tools: [
          'list_cards',
          'set_chapters',
          'upsert_card',
          'delete_card',
          'get_card_code',
          'annotate_card_animations',
          'export_cards_images',
          'export_cards_videos',
        ],
      },
      { label: '记忆管理', tools: ['add_memory', 'update_memory', 'delete_memory'] },
      { label: '向量知识库', tools: ['search_knowledge', 'add_knowledge', 'delete_knowledge'] },
      {
        label: '任务列表',
        tools: ['batch_query_tasks', 'batch_create_tasks', 'update_task', 'batch_update_tasks', 'batch_delete_tasks'],
      },
      { label: '文本树', tools: ['get_text_tree', 'upsert_tree_node', 'set_text_tree', 'delete_tree_node'] },
      { label: '文本输入', tools: ['read_text_input', 'write_text_input'] },
      { label: '图片输入', tools: ['read_image_input', 'write_image_input'] },
      { label: '提示词模板', tools: ['read_prompt_template', 'write_prompt_template'] },
      { label: '预览', tools: ['read_preview', 'write_preview', 'replace_preview_text'] },
      {
        label: 'Python 脚本',
        tools: [
          'list_python_scripts',
          'read_python_script',
          'run_python_code',
          'run_python_script',
          'save_python_script',
          'delete_python_script',
        ],
      },
      { label: '命令行', tools: ['run_shell_command'] },
      { label: '联网搜索', tools: ['web_search', 'web_fetch'] },
      ...(hasMediaCapture
        ? [
            {
              label: '视图抓取',
              tools: [
                'read_ego_guide',
                'run_ego_script',
                'read_video_overview',
                'inspect_video_frame',
                'clip_local_video',
                'record_web_video',
              ],
            },
          ]
        : [
            { label: 'Ego 浏览器', tools: ['read_ego_guide', 'run_ego_script'] },
            { label: '视频理解', tools: ['read_video_overview', 'inspect_video_frame'] },
            { label: '视图抓取', tools: ['clip_local_video', 'record_web_video'] },
          ]),
      { label: 'FFmpeg 技能', tools: ['ffprobe_media', 'run_ffmpeg'] },
      { label: '音效生成', tools: ['generate_audio'] },
      { label: '语音转字幕', tools: ['transcribe_subtitles'] },
      { label: 'Jev 质检', tools: ['jev_judge'] },
      { label: '抖音开放 CLI', tools: ['douyin_cli'] },
      {
        label: 'JSON 预览',
        tools: [
          'get_json_preview',
          'add_json_preview_items',
          'show_json_preview',
          'configure_json_preview',
          'update_json_preview_item',
          'delete_json_preview_items',
          'clear_json_preview',
        ],
      },
      { label: 'API 请求', tools: ['call_api'] },
      {
        label: '智能体与节点协作',
        tools: ['call_node_tool', 'send_agent_message', 'send_message_to_agent', 'report_to_parent', 'generate_image'],
      },
    ]

    const toolToGroup = new Map<string, string>()
    const orderedLabels: string[] = []
    for (const g of groupDefs) {
      orderedLabels.push(g.label)
      for (const t of g.tools) {
        if (!toolToGroup.has(t)) toolToGroup.set(t, g.label)
      }
    }

    const buckets = new Map<string, Array<[string, Tool]>>()
    for (const entry of entries) {
      const label = toolToGroup.get(entry[0]) ?? '其他工具'
      const list = buckets.get(label) ?? []
      list.push(entry)
      buckets.set(label, list)
    }

    const docBuckets = new Map<string, string[]>()
    for (const rawBlock of inventoryBlocks) {
      const clean = rawBlock.trim()
      if (!clean) continue
      const label = this.resolveInventoryGroup(clean, hasMediaCapture)
      const list = docBuckets.get(label) ?? []
      list.push(clean)
      docBuckets.set(label, list)
    }

    const allLabels = [...orderedLabels, '其他工具']
    const lines: string[] = []
    for (const label of allLabels) {
      const toolList = buckets.get(label) ?? []
      const docs = docBuckets.get(label) ?? []
      if (toolList.length === 0 && docs.length === 0) continue
      lines.push(`- **${label}**`)
      for (const [name, def] of toolList) {
        const snippet = (def.description || '').replace(/\s+/g, ' ').trim().slice(0, 600)
        lines.push(snippet ? `  - \`${name}\`: ${snippet}` : `  - \`${name}\``)
      }
      for (const doc of docs) {
        const docLines = doc.split(/\r?\n/)
        const first = docLines[0]?.trim() ?? ''
        const headingMatch = first.match(/^#{1,6}\s+(.+)$/)
        if (headingMatch) {
          lines.push(`  - **${headingMatch[1].trim()}**`)
          for (const restLine of docLines.slice(1)) {
            if (!restLine.trim()) continue
            lines.push(`    ${restLine}`)
          }
        } else {
          for (const dl of docLines) {
            if (!dl.trim()) continue
            lines.push(`  ${dl}`)
          }
        }
      }
    }
    return lines.join('\n')
  }

  protected async buildDefaultSystemPrompt(): Promise<string> {
    // 1. 全局系统提示词：完全与全局设置保持一致（未填写则为空，不塞额外默认文案）
    const globalText = getGlobalSystemPrompt().trim()

    // 2. 组件介绍（优先采用节点库实时自定义的组件介绍，其次回退步骤携带的默认描述）
    const rawComponentIntro = String(this.ctx.step.params?.__componentIntro ?? '').trim()
    const overrideIntro = getNodeBuiltinPromptOverride(this.ctx.step.type)
    const componentIntro = (overrideIntro !== undefined ? overrideIntro : rawComponentIntro).trim()
    const introParts = [
      componentIntro,
      ...this.systemPromptTools.map((sp) => sp.content.trim()).filter(Boolean),
      this.ctx.systemPromptExtra?.trim() || '',
      this.childAgentConstraintRule,
      this.requireJsonOutput ? REQUIRE_JSON_SYSTEM_RULE : '',
    ].filter(Boolean)

    // 3. 智能体名称 + 身份和职责 + 内置记忆
    const profileSection = this.buildAgentProfileSection()

    // 4. 工具列表（两层树结构：工具分类 → 具体 tool + 对应说明融合在一起）
    const rawInventory = this.buildToolInventoryLines()
      .map((block) => this.sanitizeToolDocByManager(block))
      .filter(Boolean)
    const seenToolPromptKinds = new Set<string>()
    for (const t of this.ctx.boundTools) {
      // 其他智能体（父/子/互联）在系统提示词中仅介绍「智能体名称 + 身份和职责」，不注入其组件介绍
      if (t.agentRelation === 'parent' || t.agentRelation === 'child' || t.agentRelation === 'peer') continue
      const tk = t.nodeKind || t.toolKind
      if (!tk || seenToolPromptKinds.has(tk)) continue
      seenToolPromptKinds.add(tk)
      const toolOverride = getNodeBuiltinPromptOverride(tk)?.trim()
      if (toolOverride) {
        rawInventory.push(`### ${t.name || tk}（组件介绍）\n${toolOverride}`)
      }
    }
    const egoEnabled =
      !this.disabledToolNames.has('read_ego_guide') || !this.disabledToolNames.has('run_ego_script')
    if (egoEnabled && this.egoSkillGuideBlock.trim()) {
      rawInventory.push(this.sanitizeToolDocByManager(this.egoSkillGuideBlock))
    }
    const toolListText = this.buildToolListSection(rawInventory)

    // 5. 记忆组件所记录的记忆
    const memoryText = this.buildMemoryContextBlock().trim()

    const sections: string[] = [
      ...(globalText ? [`# 全局系统提示词\n\n${globalText}`] : []),
      ...(introParts.length > 0 ? [`# 组件介绍\n\n${introParts.join('\n\n')}`] : []),
      ...(profileSection ? [profileSection] : []),
      ...(toolListText ? [`# 工具列表\n\n${toolListText}`] : []),
      ...(memoryText ? [`# 记忆组件所记录的记忆\n\n${memoryText}`] : []),
    ]

    return buildPiSystemPrompt({
      forceSystemPrompt: sections.join('\n\n'),
    })
  }

  protected async buildSystemPrompt(): Promise<string> {
    return await this.buildDefaultSystemPrompt()
  }

  /** 生成当前智能体内置的完整默认系统提示词（供「系统提示词」组件反向拉取同步）。 */
  public async previewDefaultSystemPrompt(): Promise<string> {
    this.builtTools = await this.buildTools()
    const prev = this.systemPromptTools.splice(0, this.systemPromptTools.length)
    try {
      return await this.buildSystemPrompt()
    } finally {
      this.systemPromptTools.push(...prev)
    }
  }

  protected buildUserPrompt(): string {
    return this.ctx.userPrompt
  }

  protected buildGenerateInput():
    | { prompt: string; messages?: undefined }
    | {
        prompt?: undefined
        messages: Array<{
          role: 'user' | 'assistant'
          content: string | Array<{ type: 'text'; text: string } | { type: 'image'; image: string }>
        }>
      } {
    const imgs = this.ctx.userImages?.filter((i) => i.image.trim()) ?? []
    const userContent: string | Array<{ type: 'text'; text: string } | { type: 'image'; image: string }> =
      imgs.length > 0
        ? [
            { type: 'text', text: this.buildUserPrompt() },
            ...imgs.map((img) => ({ type: 'image' as const, image: img.image })),
          ]
        : this.buildUserPrompt()

    if (imgs.length > 0) {
      return {
        messages: [{ role: 'user', content: userContent }],
      }
    }
    return { prompt: this.buildUserPrompt() }
  }

  public getStepLog(): string[] {
    return [...this.stepLog]
  }

  public getToolCalls(): ChatToolCallRecord[] {
    return this.toolCalls.map((t) => ({ ...t }))
  }

  public getTraceTimeline(): ChatTraceEntry[] {
    return this.traceTimeline.map((e) => ({ ...e }))
  }

  protected emitTraceTimelineUpdate() {
    const entries = this.getTraceTimeline()
    this.ctx.onTraceTimelineUpdate?.(entries)
    if (this.ctx.step.id) {
      broadcastLivePatches([
        {
          nodeId: this.ctx.step.id,
          key: '__LIVE_TRACE_TIMELINE__',
          value: JSON.stringify(entries),
        },
      ])
    }
  }

  protected clearLiveTraceTimelineBroadcast() {
    if (this.ctx.step.id) {
      broadcastLivePatches([
        {
          nodeId: this.ctx.step.id,
          key: '__LIVE_TRACE_TIMELINE__',
          value: '[]',
        },
      ])
    }
  }

  protected finalizeActiveThinkingEntry() {
    if (!this.activeThinkingEntryId) return
    const entry = this.traceTimeline.find((e) => e.id === this.activeThinkingEntryId)
    if (entry && entry.status === 'running') {
      entry.status = 'done'
      entry.endedAt = Date.now()
    }
    this.activeThinkingEntryId = ''
  }

  public getReasoning(): string {
    const parts = [...this.reasoningSegments]
    if (this.currentTurnReasoning.trim()) {
      parts.push(this.currentTurnReasoning.trim())
    }
    return parts.join('\n\n---\n\n').slice(-16_000)
  }

  protected emitReasoningUpdate(turnReasoning: string) {
    this.currentTurnReasoning = turnReasoning
    const trimmed = turnReasoning.trim()
    if (trimmed) {
      if (!this.activeThinkingEntryId) {
        const id = `think-${this.traceTimeline.length + 1}-${Date.now().toString(36)}`
        this.activeThinkingEntryId = id
        this.traceTimeline.push({
          id,
          kind: 'thinking',
          text: trimmed,
          status: 'running',
          startedAt: Date.now(),
        })
      } else {
        const cur = this.traceTimeline.find((e) => e.id === this.activeThinkingEntryId)
        if (cur) cur.text = trimmed
      }
      this.emitTraceTimelineUpdate()
    }
    const combined = this.getReasoning()
    this.ctx.onReasoningUpdate?.(combined)
    if (this.ctx.step.id) {
      broadcastLivePatches([
        {
          nodeId: this.ctx.step.id,
          key: '__LIVE_REASONING__',
          value: combined,
        },
      ])
    }
  }

  protected clearLiveReasoningBroadcast() {
    if (this.ctx.step.id) {
      broadcastLivePatches([
        {
          nodeId: this.ctx.step.id,
          key: '__LIVE_REASONING__',
          value: '',
        },
      ])
    }
  }

  protected emitToolCallsUpdate() {
    const calls = this.getToolCalls()
    this.ctx.onToolCallsUpdate?.(calls)
    if (this.ctx.step.id) {
      broadcastLivePatches([
        {
          nodeId: this.ctx.step.id,
          key: '__LIVE_TOOL_CALLS__',
          value: JSON.stringify(calls),
        },
      ])
    }
  }

  protected clearLiveToolCallsBroadcast() {
    if (this.ctx.step.id) {
      broadcastLivePatches([
        {
          nodeId: this.ctx.step.id,
          key: '__LIVE_TOOL_CALLS__',
          value: '[]',
        },
      ])
    }
  }

  public getWidgetPatches(): Array<{ nodeId: string; key: string; value: string }> {
    return Array.from(this.pendingWidgetPatches.values())
  }

  protected appendMissingGeneratedImages(text: string): string {
    if (this.generatedImageUrls.length === 0 || this.requireJsonOutput) return text
    const missing = this.generatedImageUrls.filter((u) => !text.includes(u))
    if (missing.length === 0) return text
    const imgsMd = missing.map((u, i) => `![生成图片${missing.length > 1 ? ` ${i + 1}` : ''}](${u})`).join('\n\n')
    return text.trim() ? `${text.trim()}\n\n${imgsMd}` : imgsMd
  }

  protected buildResult(stepCount: number, fallbackText: string): ReactSubStepResult {
    // 若本轮已通过 submit_output_form 提交输出表单，优先以表单产出的纯 JSON 作为输出口结果，避免被对话总结文本/代码块覆盖
    let submittedFormJson = ''
    const selfOutPatch = this.pendingWidgetPatches.get(`${this.ctx.step.id}:__NODE_OUTPUTS__`)
    if (selfOutPatch?.value) {
      try {
        const parsedPatch = JSON.parse(selfOutPatch.value) as {
          outputs?: Record<string, string>
        }
        const candidate = parsedPatch?.outputs?.JSON ?? parsedPatch?.outputs?.OUT ?? ''
        if (typeof candidate === 'string' && candidate.trim()) {
          const check = JSON.parse(candidate) as unknown
          if (check && typeof check === 'object') {
            submittedFormJson = JSON.stringify(check, null, 2)
          }
        }
      } catch {
        submittedFormJson = ''
      }
    }
    const outFormCfg = parseOutputFormConfig(this.ctx.step.params?.outputFormConfig)
    const hasOutputForm = getValidFormFields(outFormCfg.fields).length > 0
    const isReactAgent = this.ctx.step.type === 'agent'
    const aiReplyText = (this.finishedResult || fallbackText || '').trim()
    if (submittedFormJson) {
      return {
        handled: true,
        outputs: {
          TEXT: isReactAgent ? aiReplyText : submittedFormJson,
          JSON: submittedFormJson,
          OUT: submittedFormJson,
          ...this.getSyncOutputs(),
        },
        previewText: [
          ...this.stepLog,
          `[完成] ReAct 共执行 ${stepCount} 步，输出表单 JSON 已输出至下游端口`,
        ].join('\n'),
        logMessage: `智能体完成（ReAct ${stepCount} 步 · 输出表单 JSON）`,
      }
    }
    // 已配置输出表单但未调用 submit_output_form 时，严禁把对话总结文本写入表单输出口 OUT（ReAct 仅写入结果口 TEXT）
    if (hasOutputForm) {
      return {
        handled: true,
        outputs: {
          ...(isReactAgent && aiReplyText ? { TEXT: aiReplyText } : {}),
          ...this.getSyncOutputs(),
        },
        previewText: [
          ...this.stepLog,
          `[未输出] 已配置输出表单，但本轮未调用 submit_output_form，输出口保持为空`,
        ].join('\n'),
        logMessage: `智能体完成（ReAct ${stepCount} 步 · 未提交输出表单）`,
      }
    }
    let finalOut = (this.finishedResult || fallbackText || '').trim()
    if (this.requireJsonOutput) {
      const parsed = extractStrictJson(finalOut)
      if (!parsed.ok) {
        throw new Error(
          `节点「${this.ctx.step.title}」下游已接入「JSON 预览」，但未能生成合法的 JSON 数据`,
        )
      }
      finalOut = parsed.formatted
    } else {
      finalOut = this.appendMissingGeneratedImages(finalOut)
    }
    // OUT（「结果」）输出纯粹的交付产物：若本轮生成了图片（且非强制 JSON），直接只输出图片地址（多张按行分隔）；TEXT（「输出」）保持完整图文回复
    const cleanOut =
      !this.requireJsonOutput && this.generatedImageUrls.length > 0
        ? this.generatedImageUrls.join('\n')
        : finalOut
    return {
      handled: true,
      outputs: {
        TEXT: finalOut,
        ...(this.requireJsonOutput ? { JSON: finalOut } : {}),
        OUT: cleanOut,
        ...(this.generatedImageUrls.length > 0 ? { IMAGE: this.generatedImageUrls[0] } : {}),
        ...(this.generatedImageUrls.length > 1
          ? { IMAGES: JSON.stringify(this.generatedImageUrls) }
          : {}),
        ...this.getSyncOutputs(),
      },
      previewText: [
        ...this.stepLog,
        `[完成] ReAct 共执行 ${stepCount} 步${this.requireJsonOutput ? '（已校验 JSON）' : ''}，结果已输出至下游端口`,
      ].join('\n'),
      logMessage: `智能体完成（ReAct ${stepCount} 步${this.requireJsonOutput ? ' · JSON' : ''}）`,
    }
  }

  protected getSessionOptions(): {
    sessionId?: string
    sessionTitle?: string
    summary?: string
    resetHistory?: boolean
    truncateToUserTurns?: number
  } {
    return {}
  }

  protected acquireAgentCommSlot(
    toolLabel: string,
  ): { ok: true; release: () => void } | { ok: false; error: string } {
    const key = toolLabel.trim() || '__default__'
    if (this.agentCommInFlightTargets.has(key) || this.agentCommCalledTargetsInTurn.has(key)) {
      this.pushLog(`[通信拦截] 同轮禁止重复调用同一智能体通信（${key}）`)
      return {
        ok: false,
        error: `同轮回复内对同一目标智能体（${key}）最多只能发起 1 次通信，请勿重复或并发向同一个智能体发送消息（不同子智能体之间可分别发送）。`,
      }
    }
    this.agentCommCalledTargetsInTurn.add(key)
    this.agentCommInFlightTargets.add(key)
    let released = false
    return {
      ok: true,
      release: () => {
        if (released) return
        released = true
        this.agentCommInFlightTargets.delete(key)
      },
    }
  }

  /** 本轮智能体执行彻底结束后，若存在缓存的父节点汇报消息，必须统一发送给父智能体 */
  protected flushPendingParentReports(aborted = false): void {
    if (this.pendingParentReports.length === 0) return
    const buffered = this.pendingParentReports.splice(0, this.pendingParentReports.length)
    if (aborted || this.ctx.abortSignal?.aborted) return

    const grouped = new Map<string, PendingParentReport[]>()
    for (const item of buffered) {
      const list = grouped.get(item.parentNodeId) ?? []
      // 同一父节点过滤完全重复的汇报内容，防止重复发送
      if (!list.some((existing) => existing.message === item.message)) {
        list.push(item)
      }
      grouped.set(item.parentNodeId, list)
    }

    for (const [parentNodeId, items] of grouped.entries()) {
      const first = items[0]
      const combined = items.map((i) => i.message).join('\n\n---\n\n')
      const allOk = items.every((i) => i.ok)
      updateGoalTreeNode({
        toNodeId: this.ctx.step.id,
        fromNodeId: parentNodeId,
        status: allOk ? 'done' : 'error',
        reply: combined,
      })
      deliverChildReportToParent({
        parentNodeId,
        parentSessionId: first.parentSessionId,
        goalSessionId: first.goalSessionId,
        childName: first.childName,
        reportText: combined,
        ok: allOk,
      })
      this.pushLog(
        `[汇报已发] 本轮执行结束，已将缓存的 ${items.length} 条汇报发送给父智能体「${first.parentName}」`,
      )
    }
  }

  public async execute(): Promise<ReactSubStepResult> {
    this.isFinished = false
    this.stepLog.length = 0
    this.toolCalls.length = 0
    this.traceTimeline.length = 0
    this.activeThinkingEntryId = ''
    this.reasoningSegments.length = 0
    this.currentTurnReasoning = ''
    this.pendingParentReports.length = 0
    this.savedMaterialUrls.length = 0
    this.agentCommCalledTargetsInTurn.clear()
    this.agentCommInFlightTargets.clear()
    const tools = await this.buildTools()
    this.builtTools = tools
    const system = await this.buildSystemPrompt()
    const input = this.buildGenerateInput()
    const sessionOpts = this.getSessionOptions()

    this.pushLog(`[启动] ${this.startStatusText}`)

    let reactRes: Awaited<ReturnType<typeof piRunAgent>>
    try {
      reactRes = await piRunAgent({
        bundle: this.ctx.model,
        system,
        ...input,
        tools,
        maxSteps: this.ctx.maxSteps ?? 200,
        parallelTools: this.ctx.parallelTools === true,
        ...(this.ctx.reasoningEffort ? { reasoningEffort: this.ctx.reasoningEffort } : {}),
        temperature: this.temperature,
        signal: this.ctx.abortSignal,
        shouldStop: () => this.isFinished,
        nodeId: this.ctx.step.id,
        onReasoning: (turnReasoning) => {
          this.emitReasoningUpdate(turnReasoning)
        },
        onEvent: (ev) => {
          if (ev.type === 'message_start' && ev.message.role === 'assistant') {
            this.agentCommCalledTargetsInTurn.clear()
            this.agentCommInFlightTargets.clear()
          } else if (ev.type === 'message_end' && ev.message.role === 'assistant') {
            const blocks = Array.isArray(ev.message.content) ? ev.message.content : []
            const fullThinking = blocks
              .filter((b): b is { type: 'thinking'; thinking: string } => b?.type === 'thinking' && typeof b.thinking === 'string')
              .map((b) => b.thinking)
              .join('')
              .trim()
            const hasToolCall = blocks.some((b) => b?.type === 'toolCall')
            const intermediateText = hasToolCall
              ? blocks
                  .filter((b): b is { type: 'text'; text: string } => b?.type === 'text' && typeof b.text === 'string')
                  .map((b) => b.text)
                  .join('')
                  .trim()
              : ''

            // 若流式期间未收到 thinking_delta，但 message_end 带有 thinking 块，补入时间线
            if (fullThinking && !this.activeThinkingEntryId) {
              this.traceTimeline.push({
                id: `think-${this.traceTimeline.length + 1}-${Date.now().toString(36)}`,
                kind: 'thinking',
                text: fullThinking,
                status: 'done',
                startedAt: Date.now(),
                endedAt: Date.now(),
              })
              this.reasoningSegments.push(fullThinking)
            }
            this.finalizeActiveThinkingEntry()
            if (this.currentTurnReasoning.trim()) {
              this.reasoningSegments.push(this.currentTurnReasoning.trim())
              this.currentTurnReasoning = ''
            }
            // 复刻 deepseek-ai/chat-demo ReplyArea：调用工具前的过程性说明文本也作为思考步骤展示在时间线里
            if (intermediateText) {
              this.traceTimeline.push({
                id: `note-${this.traceTimeline.length + 1}-${Date.now().toString(36)}`,
                kind: 'thinking',
                text: intermediateText,
                status: 'done',
                startedAt: Date.now(),
                endedAt: Date.now(),
              })
            }
            if (this.traceTimeline.length > 0) this.emitTraceTimelineUpdate()
          } else if (ev.type === 'tool_execution_start') {
            this.finalizeActiveThinkingEntry()
            const id = String(ev.toolCallId || `tc-${this.toolCalls.length + 1}`)
            const argsText = formatToolPayloadText(ev.args, 4000)
            const startedAt = Date.now()
            this.toolCalls.push({
              id,
              toolName: ev.toolName,
              ...(argsText ? { args: argsText } : {}),
              status: 'running',
              startedAt,
            })
            this.traceTimeline.push({
              id: `tl-${id}`,
              kind: 'tool',
              toolName: ev.toolName,
              ...(argsText ? { args: argsText } : {}),
              status: 'running',
              startedAt,
            })
            this.emitToolCallsUpdate()
            this.emitTraceTimelineUpdate()
          } else if (ev.type === 'tool_execution_end') {
            const id = String(ev.toolCallId || '')
            const resultText = extractPiToolResultText(ev.result, 8000)
            const endedAt = Date.now()
            const target = this.toolCalls.find((t) => t.id === id)
            if (target) {
              target.result = resultText || undefined
              target.status = ev.isError ? 'error' : 'done'
              target.endedAt = endedAt
            } else {
              this.toolCalls.push({
                id: id || `tc-${this.toolCalls.length + 1}`,
                toolName: ev.toolName,
                ...(resultText ? { result: resultText } : {}),
                status: ev.isError ? 'error' : 'done',
                startedAt: endedAt,
                endedAt,
              })
            }
            const tlTarget = this.traceTimeline.find((e) => e.id === `tl-${id}`)
            if (tlTarget) {
              tlTarget.result = resultText || undefined
              tlTarget.status = ev.isError ? 'error' : 'done'
              tlTarget.endedAt = endedAt
            } else {
              this.traceTimeline.push({
                id: `tl-${id || this.traceTimeline.length + 1}`,
                kind: 'tool',
                toolName: ev.toolName,
                ...(resultText ? { result: resultText } : {}),
                status: ev.isError ? 'error' : 'done',
                startedAt: endedAt,
                endedAt,
              })
            }
            this.emitToolCallsUpdate()
            this.emitTraceTimelineUpdate()
          }
        },
        onRetry: (attempt, maxAttempts, delayMs, errMsg) => {
          const shortErr = errMsg.replace(/\s+/g, ' ').slice(0, 80)
          this.pushLog(`[重试 ${attempt}/${maxAttempts}] 网络波动（${shortErr}），${Math.round(delayMs / 1000)}s 后继续…`)
        },
        ...sessionOpts,
      })
    } finally {
      this.finalizeActiveThinkingEntry()
      this.clearLiveToolCallsBroadcast()
      this.clearLiveReasoningBroadcast()
      this.clearLiveTraceTimelineBroadcast()
    }

    this.flushPendingParentReports()
    return this.buildResult(reactRes.steps, reactRes.text)
  }

  /**
   * 统一的 ACP Agent 多轮工具调用循环（ReAct 节点与对话智能体共用同一套实现）。
   */
  protected async runAcpToolLoop(
    invokeAcpPrompt: (prompt: string) => Promise<{ text: string; commandLabel: string }>,
    opts?: {
      abortSignal?: AbortSignal
      historyLines?: string
      textAttachments?: string
      stopOnQuestionCard?: () => boolean
    },
  ): Promise<{ text: string; rounds: number }> {
    const tools = await this.buildTools()
    this.builtTools = tools
    const systemPrompt = await this.buildSystemPrompt()

    // 序列化每个工具的名称、说明和 JSON Schema
    const toolSchemas: string[] = []
    for (const [name, t] of Object.entries(tools)) {
      if (name === 'finish') continue
      const toolAny = t as unknown as { description?: string; inputSchema?: z.ZodTypeAny }
      let schemaStr = '{}'
      try {
        if (toolAny.inputSchema) {
          const js = z.toJSONSchema(toolAny.inputSchema) as Record<string, unknown>
          delete js.$schema
          schemaStr = JSON.stringify(js)
        }
      } catch {
        schemaStr = '{}'
      }
      toolSchemas.push(`- **${name}**：${toolAny.description ?? ''}\n  参数 JSON Schema：${schemaStr}`)
    }

    const toolProtocolBlock =
      toolSchemas.length > 0
        ? [
            '\n【CreateFlow 工作流工具调用协议（ACP 模式）】',
            '你可以通过输出 ```tool-call 代码块来调用下方任意 CreateFlow 工作流工具（单轮可输出多个代码块）。',
            '格式要求（严格输出合法 JSON）：',
            '```tool-call',
            '{"name": "工具名", "arguments": { ... }}',
            '```',
            '规则：',
            '1. 需要读写记忆、操作文本树、操作分镜表、读写任务清单、运行脚本、调用生图/Ego/JSON预览或向用户展示选项卡片时，务必输出 ```tool-call 代码块并停止，等待系统执行并返回【工具执行结果】。',
            '2. 当不需要调用工具，或已拿到工具结果可以回答用户时，直接输出自然语言回复（不要再包含 ```tool-call 代码块）。',
            '\n可用工具列表：',
            ...toolSchemas,
          ].join('\n')
        : ''

    const scratchpad: string[] = []
    const maxRounds = Math.min(Math.max(2, this.ctx.maxSteps || 200), 200)
    let lastText = ''
    let executedRounds = 0

    for (let round = 1; round <= maxRounds; round += 1) {
      if (opts?.abortSignal?.aborted || this.ctx.abortSignal?.aborted) {
        throw new Error('已取消执行')
      }
      executedRounds = round

      const fullPrompt = [
        systemPrompt,
        toolProtocolBlock,
        opts?.historyLines ? `\n【历史对话】\n${opts.historyLines}` : '',
        opts?.textAttachments ? `\n【本轮附件】\n${opts.textAttachments}` : '',
        `\n【用户本轮消息】\n${this.buildUserPrompt()}`,
        scratchpad.length > 0
          ? `\n【本轮已执行的工具记录与返回结果】\n${scratchpad.join('\n\n')}\n\n请根据以上工具执行结果继续调用下一步工具，或直接向用户输出最终回复。`
          : '',
      ]
        .filter(Boolean)
        .join('\n')

      this.pushLog(`[ACP 第 ${round} 轮] 正在思考…`)
      const res = await withNetworkRetry(() => invokeAcpPrompt(fullPrompt), {
        signal: opts?.abortSignal,
        onRetry: (attempt, maxAttempts, delayMs, errMsg) => {
          const shortErr = errMsg.replace(/\s+/g, ' ').slice(0, 80)
          this.pushLog(`[ACP 重试 ${attempt}/${maxAttempts}] 网络波动（${shortErr}），${Math.round(delayMs / 1000)}s 后继续…`)
        },
      })
      lastText = (res.text ?? '').trim()

      const calls: Array<{ name: string; arguments: Record<string, unknown> }> = []
      const callRe = /```tool-call\s*([\s\S]*?)```/gi
      let match: RegExpExecArray | null
      while ((match = callRe.exec(lastText)) !== null) {
        const rawBlock = (match[1] ?? '').trim()
        if (!rawBlock) continue
        try {
          const parsed = JSON.parse(rawBlock) as {
            name?: unknown
            arguments?: unknown
            args?: unknown
          }
          const name = typeof parsed?.name === 'string' ? parsed.name.trim() : ''
          const argsObj =
            parsed?.arguments && typeof parsed.arguments === 'object'
              ? (parsed.arguments as Record<string, unknown>)
              : parsed?.args && typeof parsed.args === 'object'
                ? (parsed.args as Record<string, unknown>)
                : {}
          if (name) calls.push({ name, arguments: argsObj })
        } catch (err) {
          this.pushLog(`[ACP 工具解析失败] ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      if (calls.length === 0) {
        this.pushLog(`[ACP (${res.commandLabel})] 完成响应（${lastText.length} 字）`)
        return { text: lastText, rounds: executedRounds }
      }

      const roundResults: string[] = []
      let finishedReply: string | null = null
      let onlyAskedOptions = true

      for (let ci = 0; ci < calls.length; ci += 1) {
        const c = calls[ci]
        if (c.name !== 'ask_user_options') onlyAskedOptions = false
        if (c.name === 'finish') {
          finishedReply = String(c.arguments.result ?? c.arguments.text ?? '').trim()
          break
        }
        const targetTool = tools[c.name] as unknown as
          | { execute?: (args: Record<string, unknown>, ctx: Record<string, unknown>) => Promise<unknown> }
          | undefined
        if (!targetTool?.execute) {
          const errMsg = `未找到名为「${c.name}」的工具`
          this.pushLog(`[ACP 工具] ${errMsg}`)
          roundResults.push(`工具 ${c.name} 执行失败：${errMsg}`)
          continue
        }
        const acpCallId = `acp-${round}-${ci}`
        const acpArgsText = formatToolPayloadText(c.arguments, 4000)
        const acpRec: ChatToolCallRecord = {
          id: acpCallId,
          toolName: c.name,
          ...(acpArgsText ? { args: acpArgsText } : {}),
          status: 'running',
          startedAt: Date.now(),
        }
        this.toolCalls.push(acpRec)
        this.emitToolCallsUpdate()
        try {
          this.pushLog(`[ACP 工具] 调用 ${c.name}…`)
          const out = await targetTool.execute(c.arguments, {
            toolCallId: acpCallId,
            messages: [],
          })
          const outStr = typeof out === 'string' ? out : JSON.stringify(out)
          acpRec.result = formatToolPayloadText(out, 8000) || undefined
          acpRec.status = 'done'
          acpRec.endedAt = Date.now()
          this.emitToolCallsUpdate()
          this.pushLog(`[ACP 工具] ${c.name} 完成`)
          roundResults.push(`工具 ${c.name} 返回：\n${outStr}`)
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err)
          acpRec.result = errMsg
          acpRec.status = 'error'
          acpRec.endedAt = Date.now()
          this.emitToolCallsUpdate()
          this.pushLog(`[ACP 工具] ${c.name} 失败：${errMsg}`)
          roundResults.push(`工具 ${c.name} 执行出错：${errMsg}`)
        }
      }

      if (finishedReply !== null) {
        this.finishedResult = finishedReply
        return { text: finishedReply, rounds: executedRounds }
      }

      if (onlyAskedOptions && opts?.stopOnQuestionCard?.()) {
        const prose = lastText.replace(callRe, '').trim()
        return { text: prose || '请从下方选项中选择你的偏好：', rounds: executedRounds }
      }

      scratchpad.push(`第 ${round} 轮工具调用结果：\n${roundResults.join('\n\n')}`)
    }

    const cleaned = lastText.replace(/```tool-call[\s\S]*?```/gi, '').trim()
    return { text: cleaned || '（已完成工具执行）', rounds: executedRounds }
  }

  /** ReAct 流水线节点复用统一 ACP 循环，并通过 buildResult() 产出 TEXT / OUT / IMAGE / __SYNC_WIDGETS__。 */
  public async executeAcpPipeline(
    invokeAcpPrompt: (prompt: string) => Promise<{ text: string; commandLabel: string }>,
    abortSignal?: AbortSignal,
  ): Promise<ReactSubStepResult> {
    this.isFinished = false
    this.finishedResult = ''
    this.savedMaterialUrls.length = 0
    this.pendingParentReports.length = 0
    this.agentCommCalledTargetsInTurn.clear()
    this.agentCommInFlightTargets.clear()
    this.pushLog(`[启动] ${this.startStatusText}`)
    const { text, rounds } = await this.runAcpToolLoop(invokeAcpPrompt, { abortSignal })
    this.flushPendingParentReports(Boolean(abortSignal?.aborted))
    return this.buildResult(rounds, text)
  }
}
