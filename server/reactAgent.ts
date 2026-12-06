import {
  buildPiSystemPrompt,
  piCompleteText,
  piRunAgent,
  piTool as tool,
  type PiModelBundle,
  type PiToolDef as Tool,
} from './piRuntime'
import { z } from 'zod'
import type { PlanStep } from '../src/types/plan'
import { compileMotionCanvasScene } from './motionCanvasRunner'
import { generateSynthSfx } from './audioSynthRunner'
import { gitCommitCanvas, gitLogRepo, gitRestoreCanvas } from './gitRunner'
import { getEgoSkillGuide, runEgoNodeScript } from './egoBrowserRunner'
import { resolveMediaDir } from './mediaCache'
import { getDouyinStatus, runDouyinReadCommand } from './douyinCliRunner'
import {
  deletePythonScriptInDir,
  listPythonScriptsInDir,
  resolvePythonScriptsDir,
  runPythonFileInDir,
  runPythonScript,
  savePythonScriptInDir,
} from './pythonScriptRunner'
import {
  addKbDocument,
  deleteKbDocument,
  listKbDocuments,
  searchKb,
  type EmbedConfig,
} from './vectorStore'
import { loadMaterialWorkbenchSnapshot } from './materialWorkbench'
import { createTask, deleteTask, listTasks, updateTask } from './taskStore'
import { getSkillDetail, readSkillFile, type SkillTreeEntry } from './skillStore'
import {
  downloadBilibiliVideo,
  downloadDirectVideo,
  downloadHlsVideoWithFfmpeg,
  downloadVideoWithYtDlp,
  inspectVideoUrl,
  type DownloadedVideoResult,
} from './videoDownloadRunner'

export const REQUIRE_JSON_SYSTEM_RULE = [
  '【输出格式强制要求 · 下游已接入 JSON 预览】',
  '下游已连接「JSON 预览」组件，你的最终输出必须是严格合法的纯 JSON 字符串（推荐对象数组 `[ { ... }, ... ]` 或包含数组字段的对象 `{ "items": [ ... ] }`，便于表格可视化展示）。',
  '严禁在输出中包含 Markdown 代码块标记（如 ```json）或任何 JSON 之外的解释文字。',
].join('\n')

/**
 * Extracts and validates strict JSON from model text (tolerating accidental markdown code fences
 * or leading/trailing prose around a top-level `{...}` / `[...]`).
 */
export function extractStrictJson(
  raw: string,
): { ok: true; formatted: string; value: unknown } | { ok: false } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false }

  const tryParse = (candidate: string): { ok: true; formatted: string; value: unknown } | null => {
    try {
      const parsed = JSON.parse(candidate) as unknown
      if (parsed !== null && typeof parsed === 'object') {
        return { ok: true, formatted: JSON.stringify(parsed, null, 2), value: parsed }
      }
      return null
    } catch {
      return null
    }
  }

  // 1. Direct parse
  const direct = tryParse(trimmed)
  if (direct) return direct

  // 2. Strip ```json ... ``` or ``` ... ``` fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenceMatch?.[1]) {
    const fenced = tryParse(fenceMatch[1].trim())
    if (fenced) return fenced
  }

  // 3. Extract outermost {...} or [...]
  const firstObj = trimmed.indexOf('{')
  const firstArr = trimmed.indexOf('[')
  let start = -1
  let endChar = ''
  if (firstArr !== -1 && (firstObj === -1 || firstArr < firstObj)) {
    start = firstArr
    endChar = ']'
  } else if (firstObj !== -1) {
    start = firstObj
    endChar = '}'
  }
  if (start !== -1) {
    const end = trimmed.lastIndexOf(endChar)
    if (end > start) {
      const sliced = tryParse(trimmed.slice(start, end + 1))
      if (sliced) return sliced
    }
  }

  return { ok: false }
}

export interface ReactSubStepResult {
  handled: boolean
  reason?: string
  outputs?: Record<string, string>
  previewUrl?: string
  previewText?: string
  logMessage?: string
}

export interface AgentToolRecord {
  toolKind: 'memory' | 'system-prompt' | 'python-scripts' | 'git-repo' | 'douyin-cli' | 'ego-skill' | 'json-preview' | 'vector-kb' | 'material-list' | 'task-list' | 'text-tree' | 'skill-ref' | 'video-read' | 'subtitle-asr' | 'api-request' | 'image-gen' | 'audio-tts' | 'node'
  nodeId: string
  name: string
  nodeKind: string
  description?: string
  usageNote?: string
  inputPorts?: Array<{ id: string; label: string; type: string; optional?: boolean }>
  locked?: boolean
  writePrompt?: string
  items?: string
  content?: string
  maxItems?: number
  maxChars?: number
  scriptsDir?: string
  scripts?: string
  timeoutSec?: number
  note?: string
  visualConfig?: string
  selectedAssets?: string
  taskTableName?: string
  treeJson?: string
  skillIds?: string[]
  skillsDir?: string
  kbId?: string
  topK?: number
  chunkSize?: number
  chunkOverlap?: number
  embedConfig?: EmbedConfig
  step?: PlanStep
}

interface PyScriptItem {
  id: string
  name: string
  description: string
  code: string
  updatedAt?: number
}

interface MemoryItemRecord {
  id: string
  content: string
  locked: boolean
  updatedAt?: number
}

export type AiSdkModel = PiModelBundle

export interface ReactAgentContext {
  step: PlanStep
  resolvedInputs: Record<string, string>
  runId: string
  model: AiSdkModel
  maxSteps?: number
  userPrompt: string
  userImages?: Array<{ label: string; image: string; rawUrl: string }>
  userVideos?: Array<{ label: string; url: string }>
  systemPromptExtra?: string
  boundTools: AgentToolRecord[]
  runSubStep: (
    step: PlanStep,
    resolvedInputs: Record<string, string>,
    runId: string,
  ) => Promise<ReactSubStepResult>
  onStreamText?: (fullText: string) => void
  onStepOutputs?: (outputs: Record<string, string>) => void
  abortSignal?: AbortSignal
}

export function parseBoundAgentTools(step: PlanStep): AgentToolRecord[] {
  const out: AgentToolRecord[] = []
  const rawAgent = String(step.params?.agentToolsJson ?? '').trim()
  if (rawAgent) {
    try {
      const parsed = JSON.parse(rawAgent) as unknown
      if (Array.isArray(parsed)) {
        for (const t of parsed) {
          if (t && typeof t === 'object' && typeof (t as AgentToolRecord).nodeId === 'string') {
            out.push(t as AgentToolRecord)
          }
        }
      }
    } catch {
      /* ignore */
    }
  }
  // Backward compatibility with legacy saved plans using `apiToolsJson`
  if (out.length === 0) {
    const rawApi = String(step.params?.apiToolsJson ?? '').trim()
    if (rawApi) {
      try {
        const parsed = JSON.parse(rawApi) as unknown
        if (Array.isArray(parsed)) {
          for (const t of parsed) {
            if (
              t &&
              typeof t === 'object' &&
              typeof (t as { nodeId?: unknown }).nodeId === 'string' &&
              (t as { step?: unknown }).step
            ) {
              const rec = t as { nodeId: string; name?: string; step: PlanStep }
              out.push({
                toolKind: 'api-request',
                nodeId: rec.nodeId,
                name: rec.name || rec.nodeId,
                nodeKind: 'api-request',
                step: rec.step,
              })
            }
          }
        }
      } catch {
        /* ignore */
      }
    }
  }
  return out
}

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
  protected readonly jsonPreviewTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    usageNote?: string
    visualConfig: string
    content: string
  }> = []
  protected readonly materialListTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    selectedAssets: string
    usageNote?: string
  }> = []
  protected readonly taskListTools: Array<{
    nodeId: string
    name: string
    tableName: string
    locked: boolean
    usageNote?: string
  }> = []
  protected readonly textTreeTools: Array<{
    nodeId: string
    name: string
    locked: boolean
    treeJson: string
    usageNote?: string
  }> = []
  protected readonly skillRefTools: Array<{
    nodeId: string
    name: string
    skillIds: string[]
    skillsDir?: string
    usageNote?: string
  }> = []
  protected readonly videoReadTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    step: PlanStep
  }> = []
  protected readonly subtitleAsrTools: Array<{
    nodeId: string
    name: string
    usageNote?: string
    step: PlanStep
  }> = []
  protected readonly systemPromptTools: Array<{
    nodeId: string
    name: string
    content: string
    usageNote?: string
  }> = []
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
    description?: string
    usageNote?: string
    inputPorts?: Array<{ id: string; label: string; type: string; optional?: boolean }>
    step: PlanStep
  }> = []
  protected readonly pendingWidgetPatches = new Map<string, { nodeId: string; key: string; value: string }>()
  protected readonly stepLog: string[] = []
  protected readonly generatedImageUrls: string[] = []
  protected finishedResult = ''
  protected isFinished = false
  protected egoSkillGuideBlock = ''

  constructor(ctx: ReactAgentContext) {
    this.ctx = ctx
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
          locked: t.locked === true,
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
        this.jsonPreviewTools.push({
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true || cfgLocked,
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
      } else if (t.toolKind === 'material-list') {
        this.materialListTools.push({
          nodeId: t.nodeId,
          name: t.name,
          locked: t.locked === true,
          selectedAssets: String(t.selectedAssets ?? '[]'),
          usageNote: t.usageNote?.trim() || undefined,
        })
      } else if (t.toolKind === 'task-list') {
        this.taskListTools.push({
          nodeId: t.nodeId,
          name: t.name,
          tableName: String(t.taskTableName ?? '').trim() || t.name,
          locked: t.locked === true,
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
      } else if (t.toolKind === 'skill-ref') {
        this.skillRefTools.push({
          nodeId: t.nodeId,
          name: t.name,
          skillIds: Array.isArray(t.skillIds) ? t.skillIds.map(String).filter(Boolean) : [],
          skillsDir: t.skillsDir?.trim() || undefined,
          usageNote: t.usageNote?.trim() || undefined,
        })
      } else if (t.toolKind === 'video-read' && t.step) {
        this.videoReadTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          step: t.step,
        })
      } else if (t.toolKind === 'subtitle-asr' && t.step) {
        this.subtitleAsrTools.push({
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
          description: t.description,
          usageNote: t.usageNote?.trim() || undefined,
          inputPorts: t.inputPorts,
          step: t.step,
        })
      }
    }
  }

  protected emitWidgetSync(nodeId: string, key: string, value: string) {
    this.pendingWidgetPatches.set(`${nodeId}:${key}`, { nodeId, key, value })
    this.ctx.onStepOutputs?.({
      __SYNC_WIDGETS__: JSON.stringify(Array.from(this.pendingWidgetPatches.values())),
    })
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

  protected async buildTools(): Promise<Record<string, Tool>> {
    const tools: Record<string, Tool> = {}

    // 1. Memory list tools (ReAct can read / add / update / delete; locking is strictly user-only)
    if (this.memoryStates.size > 0) {
      const defaultMemName = Array.from(this.memoryStates.keys())[0]

      const findMemItem = (
        items: MemoryItemRecord[],
        itemId?: string,
        index?: number,
      ): MemoryItemRecord | undefined => {
        if (itemId) {
          const byId = items.find((m) => m.id === itemId)
          if (byId) return byId
        }
        if (typeof index === 'number' && index >= 1 && index <= items.length) {
          return items[index - 1]
        }
        return undefined
      }

      tools.add_memory = tool({
        description:
          '在记忆节点中新建一条记忆（支持 Markdown）。写入时必须严格遵循该记忆节点配置的「写入提示词」；受条数上限（maxItems）和每条字数上限（maxChars）限制；若节点已锁定则禁止新建。',
        inputSchema: z.object({
          memoryName: z.string().optional().describe('记忆节点名称；仅连接 1 个记忆节点时可省略'),
          content: z.string().describe('记忆内容（Markdown）'),
        }),
        execute: async ({ memoryName, content }) => {
          const mem = (memoryName ? this.memoryStates.get(memoryName) : undefined) ?? this.memoryStates.get(defaultMemName)
          if (!mem) return { ok: false, error: '未找到指定记忆节点' }
          if (mem.locked) {
            this.pushLog(`[记忆] 「${mem.name}」已锁定，拒绝新建`)
            return { ok: false, error: `记忆节点「${mem.name}」已锁定，不可新建记忆` }
          }
          if (mem.maxItems > 0 && mem.items.length >= mem.maxItems) {
            return {
              ok: false,
              error: `记忆节点「${mem.name}」已达条数上限（${mem.maxItems} 条），请先使用 delete_memory 删除不再需要的未锁定条目，或使用 update_memory 更新已有未锁定条目。`,
            }
          }
          let finalContent = content
          let truncated = false
          if (mem.maxChars > 0 && finalContent.length > mem.maxChars) {
            finalContent = finalContent.slice(0, mem.maxChars)
            truncated = true
          }
          const item: MemoryItemRecord = {
            id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            content: finalContent,
            locked: false,
            updatedAt: Date.now(),
          }
          mem.items.push(item)
          this.emitWidgetSync(mem.nodeId, 'items', JSON.stringify(mem.items))
          this.pushLog(
            `[记忆] 新建第 ${mem.items.length} 条记忆（${finalContent.length} 字${truncated ? '，已按上限截断' : ''}）`,
          )
          return {
            ok: true,
            index: mem.items.length,
            id: item.id,
            length: finalContent.length,
            count: mem.items.length,
            maxItems: mem.maxItems,
            maxChars: mem.maxChars,
            truncated,
          }
        },
      })

      tools.update_memory = tool({
        description:
          '编辑或追加更新记忆节点中的某条记忆（按 itemId 或从 1 开始的 index 定位）。若该条记忆已被用户锁定（locked=true）或节点已锁定，则严禁修改。写入时须参考「写入提示词」并遵守每条字数上限。',
        inputSchema: z.object({
          memoryName: z.string().optional().describe('记忆节点名称；仅连接 1 个记忆节点时可省略'),
          itemId: z.string().optional().describe('要编辑的记忆条目 id（优先使用）'),
          index: z.number().int().min(1).optional().describe('要编辑的记忆条目序号（从 1 开始）'),
          mode: z.enum(['replace', 'append']).optional().default('replace').describe('replace 覆盖正文，append 追加到末尾'),
          content: z.string().describe('新的或要追加的 Markdown 内容'),
        }),
        execute: async ({ memoryName, itemId, index, mode, content }) => {
          const mem = (memoryName ? this.memoryStates.get(memoryName) : undefined) ?? this.memoryStates.get(defaultMemName)
          if (!mem) return { ok: false, error: '未找到指定记忆节点' }
          if (mem.locked) {
            this.pushLog(`[记忆] 「${mem.name}」已锁定，拒绝编辑`)
            return { ok: false, error: `记忆节点「${mem.name}」已锁定，不可修改` }
          }
          const target = findMemItem(mem.items, itemId, index)
          if (!target) {
            return { ok: false, error: `未找到目标记忆条目（itemId=${itemId ?? ''}, index=${index ?? ''}）` }
          }
          if (target.locked) {
            this.pushLog(`[记忆] 条目 ${target.id} 已被用户锁定，拒绝编辑`)
            return { ok: false, error: `该条记忆（${target.id}）已被用户锁定，不可修改` }
          }
          let next = mode === 'append' && target.content.trim() ? `${target.content.trim()}\n\n${content}` : content
          let truncated = false
          if (mem.maxChars > 0 && next.length > mem.maxChars) {
            next = next.slice(0, mem.maxChars)
            truncated = true
          }
          target.content = next
          target.updatedAt = Date.now()
          this.emitWidgetSync(mem.nodeId, 'items', JSON.stringify(mem.items))
          this.pushLog(
            `[记忆] 更新记忆 ${target.id}（${next.length} 字${truncated ? '，已按上限截断' : ''}）`,
          )
          return {
            ok: true,
            id: target.id,
            length: next.length,
            maxChars: mem.maxChars,
            truncated,
          }
        },
      })

      tools.delete_memory = tool({
        description:
          '删除记忆节点中的指定记忆条目（按 itemId 或从 1 开始的 index 定位）。若该条记忆已被用户锁定（locked=true）或节点已锁定，则严禁删除。',
        inputSchema: z.object({
          memoryName: z.string().optional().describe('记忆节点名称；仅连接 1 个记忆节点时可省略'),
          itemId: z.string().optional().describe('要删除的记忆条目 id（优先使用）'),
          index: z.number().int().min(1).optional().describe('要删除的记忆条目序号（从 1 开始）'),
        }),
        execute: async ({ memoryName, itemId, index }) => {
          const mem = (memoryName ? this.memoryStates.get(memoryName) : undefined) ?? this.memoryStates.get(defaultMemName)
          if (!mem) return { ok: false, error: '未找到指定记忆节点' }
          if (mem.locked) {
            this.pushLog(`[记忆] 「${mem.name}」已锁定，拒绝删除`)
            return { ok: false, error: `记忆节点「${mem.name}」已锁定，不可删除` }
          }
          const target = findMemItem(mem.items, itemId, index)
          if (!target) {
            return { ok: false, error: `未找到目标记忆条目（itemId=${itemId ?? ''}, index=${index ?? ''}）` }
          }
          if (target.locked) {
            this.pushLog(`[记忆] 条目 ${target.id} 已被用户锁定，拒绝删除`)
            return { ok: false, error: `该条记忆（${target.id}）已被用户锁定，不可删除` }
          }
          mem.items = mem.items.filter((m) => m.id !== target.id)
          this.emitWidgetSync(mem.nodeId, 'items', JSON.stringify(mem.items))
          this.pushLog(`[记忆] 删除记忆 ${target.id}`)
          return { ok: true, deletedId: target.id, count: mem.items.length }
        },
      })
    }

    // 2. Python script tools (backed by real .py files in resolved script directory)
    if (this.pyStates.size > 0) {
      const defaultPyName = Array.from(this.pyStates.keys())[0]

      const refreshPyBox = async (box: {
        nodeId: string
        name: string
        locked: boolean
        scriptsDir: string
        scripts: PyScriptItem[]
      }) => {
        const listed = await listPythonScriptsInDir(box.scriptsDir, box.nodeId)
        box.scripts = listed.scripts
        return listed.dir
      }

      // Pre-load live disk scripts before building system prompt / running tools
      for (const box of this.pyStates.values()) {
        await refreshPyBox(box)
      }

      tools.list_python_scripts = tool({
        description: '列出已连入的 Python 脚本节点所在目录中所有可用 .py 脚本的名称与简介。',
        inputSchema: z.object({
          boxName: z.string().optional().describe('Python 脚本节点名称；仅连接 1 个时可省略'),
        }),
        execute: async ({ boxName }) => {
          const box = (boxName ? this.pyStates.get(boxName) : undefined) ?? this.pyStates.get(defaultPyName)
          if (!box) return { ok: false, error: '未找到 Python 脚本节点' }
          const dir = await refreshPyBox(box)
          return {
            ok: true,
            name: box.name,
            dir,
            locked: box.locked,
            scripts: box.scripts.map((s) => ({ name: s.name, description: s.description })),
          }
        },
      })

      tools.read_python_script = tool({
        description: '读取指定 Python 脚本的完整源码。',
        inputSchema: z.object({
          boxName: z.string().optional(),
          scriptName: z.string().describe('脚本名称'),
        }),
        execute: async ({ boxName, scriptName }) => {
          const box = (boxName ? this.pyStates.get(boxName) : undefined) ?? this.pyStates.get(defaultPyName)
          if (!box) return { ok: false, error: '未找到 Python 脚本节点' }
          await refreshPyBox(box)
          const found = box.scripts.find(
            (s) => s.name === scriptName || s.name === `${scriptName}.py`,
          )
          if (!found) return { ok: false, error: `未找到脚本「${scriptName}」` }
          return { ok: true, name: found.name, description: found.description, code: found.code }
        },
      })

      tools.run_python_code = tool({
        description:
          '直接执行一次性临时 Python 代码（通过 python -c 内存运行，不保存 .py 文件、跑完即弃），适合临时计算、解析、验证或一次性处理。',
        inputSchema: z.object({
          boxName: z.string().optional(),
          code: z.string().describe('要立即执行的临时 Python 代码'),
          args: z.array(z.string()).optional().describe('命令行参数列表（对应 sys.argv[1:]）'),
          stdin: z.string().optional().describe('传给脚本的标准输入文本'),
        }),
        execute: async ({ boxName, code, args, stdin }) => {
          const box = (boxName ? this.pyStates.get(boxName) : undefined) ?? this.pyStates.get(defaultPyName)
          if (!box) return { ok: false, error: '未找到 Python 脚本节点' }
          if (!code.trim()) return { ok: false, error: 'Python 代码不能为空' }
          this.pushLog('[Python] 运行临时代码…')
          const pyRes = await runPythonScript(code, {
            args,
            stdin,
            dir: box.scriptsDir,
            nodeId: box.nodeId,
            timeoutMs: 60_000,
          })
          this.updateLastLog(`[Python] 运行临时代码(${pyRes.ok ? '成功' : '失败'})`)
          return pyRes
        },
      })

      tools.save_python_script = tool({
        description:
          '保存或更新一个需要长期复用的 .py 持久化脚本到 Python 脚本节点目录（节点锁定时禁止修改）。一次性临时脚本请直接用 run_python_code，不要落盘保存。',
        inputSchema: z.object({
          boxName: z.string().optional(),
          scriptName: z.string().describe('脚本名称，如 parse_data.py'),
          description: z.string().optional().describe('脚本功能简介'),
          code: z.string().describe('完整 Python 源码'),
        }),
        execute: async ({ boxName, scriptName, description, code }) => {
          const box = (boxName ? this.pyStates.get(boxName) : undefined) ?? this.pyStates.get(defaultPyName)
          if (!box) return { ok: false, error: '未找到 Python 脚本节点' }
          if (box.locked) {
            this.pushLog(`[Python] 「${box.name}」已锁定，拒绝写入 ${scriptName}`)
            return { ok: false, error: `Python 脚本节点「${box.name}」已锁定，不可创建或修改脚本` }
          }
          const cleanName = scriptName.trim()
          if (!cleanName) return { ok: false, error: '脚本名称不能为空' }
          const existed = box.scripts.some(
            (s) => s.name === cleanName || s.name === `${cleanName}.py`,
          )
          const saved = await savePythonScriptInDir({
            nodeDir: box.scriptsDir,
            nodeId: box.nodeId,
            name: cleanName,
            code,
            description,
          })
          await refreshPyBox(box)
          this.emitWidgetSync(box.nodeId, 'scripts', JSON.stringify(box.scripts))
          this.pushLog(`[Python] ${existed ? '更新' : '新建'}脚本「${saved.name}」`)
          return {
            ok: true,
            action: existed ? 'updated' : 'created',
            scriptName: saved.name,
            filePath: saved.filePath,
          }
        },
      })

      tools.delete_python_script = tool({
        description: '删除 Python 脚本节点所在目录中的指定 .py 脚本（节点锁定时禁止删除）。',
        inputSchema: z.object({
          boxName: z.string().optional(),
          scriptName: z.string().describe('要删除的脚本名称'),
        }),
        execute: async ({ boxName, scriptName }) => {
          const box = (boxName ? this.pyStates.get(boxName) : undefined) ?? this.pyStates.get(defaultPyName)
          if (!box) return { ok: false, error: '未找到 Python 脚本节点' }
          if (box.locked) {
            return { ok: false, error: `Python 脚本节点「${box.name}」已锁定，不可删除脚本` }
          }
          const del = await deletePythonScriptInDir(box.scriptsDir, scriptName, box.nodeId)
          if (!del.deleted) return { ok: false, error: `未找到脚本「${scriptName}」` }
          await refreshPyBox(box)
          this.emitWidgetSync(box.nodeId, 'scripts', JSON.stringify(box.scripts))
          this.pushLog(`[Python] 删除脚本「${del.name}」`)
          return { ok: true, deleted: del.name }
        },
      })

      tools.run_python_script = tool({
        description: '执行 Python 脚本节点目录中已保存的长期 .py 脚本（锁定状态下仍可执行），返回 stdout / stderr / exitCode。',
        inputSchema: z.object({
          boxName: z.string().optional(),
          scriptName: z.string().describe('要执行的脚本名称'),
          args: z.array(z.string()).optional().describe('命令行参数列表'),
          stdin: z.string().optional().describe('传给脚本的标准输入文本'),
        }),
        execute: async ({ boxName, scriptName, args, stdin }) => {
          const box = (boxName ? this.pyStates.get(boxName) : undefined) ?? this.pyStates.get(defaultPyName)
          if (!box) return { ok: false, error: '未找到 Python 脚本节点' }
          await refreshPyBox(box)
          const found = box.scripts.find(
            (s) => s.name === scriptName || s.name === `${scriptName}.py`,
          )
          if (!found) return { ok: false, error: `未找到脚本「${scriptName}」` }
          this.pushLog(`[Python] 运行「${found.name}」…`)
          const pyRes = await runPythonFileInDir(box.scriptsDir, found.name, {
            args,
            stdin,
            timeoutMs: 60_000,
            nodeId: box.nodeId,
          }).catch(() =>
            runPythonScript(found.code, {
              args,
              stdin,
              dir: box.scriptsDir,
              nodeId: box.nodeId,
              timeoutMs: 60_000,
            }),
          )
          this.updateLastLog(`[Python] 运行「${found.name}」(${pyRes.ok ? '成功' : '失败'})`)
          return pyRes
        },
      })
    }

    // 2.4 Douyin Open CLI tool (read-only)
    if (this.douyinTools.length > 0) {
      tools.douyin_cli = tool({
        description:
          '调用本机已登录的抖音开放 CLI（只读查询）。command 可选：video list（查询自己的作品）、video text / video parse（获取作品文本，需 --video-id）、user favorites（查询收藏作品）、help。args 为额外命令行参数，如 ["--count","10"]、["--video-id","123"]、["--max-time","1800000000000"]；data 为完整 JSON 参数（与快捷参数互斥）。不支持登录/退出/写入。',
        inputSchema: z.object({
          command: z
            .enum(['video list', 'video text', 'video parse', 'user favorites', 'help'])
            .describe('要执行的只读命令'),
          args: z.array(z.string()).optional().describe('额外命令行参数数组'),
          data: z.record(z.string(), z.unknown()).optional().describe('--data 完整 JSON 参数（可选）'),
        }),
        execute: async ({ command, args, data }) => {
          const st = await getDouyinStatus()
          if (!st.installed) {
            return { ok: false, error: '尚未安装抖音开放 CLI，请先到「设置 → 工具 CLI」一键安装' }
          }
          if (!st.loggedIn && command !== 'help') {
            return { ok: false, error: '尚未登录抖音，请先到「设置 → 工具 CLI」扫码登录' }
          }
          this.pushLog(`[抖音 CLI] ${command} ${(args ?? []).join(' ')}`.trim())
          const res = await runDouyinReadCommand({ command, data, extraArgs: args })
          this.updateLastLog(`[抖音 CLI] ${command} ${res.ok ? '完成' : '失败'}`)
          return {
            ok: res.ok && res.json?.ok !== false,
            result: res.json ?? res.stdout.trim().slice(0, 8000),
            ...(res.stderr.trim() ? { stderr: res.stderr.trim().slice(0, 1000) } : {}),
          }
        },
      })
    }

    // 2.5 Ego browser skill tool (lazy-loaded guide to avoid bloating system prompt)
    if (this.egoSkills.length > 0) {
      const egoTimeoutMs = Math.max(...this.egoSkills.map((e) => e.timeoutMs))
      const egoNotes = this.egoSkills.map((e) => e.note).filter(Boolean).join('\n')
      const mediaDir = resolveMediaDir()
      this.egoSkillGuideBlock = [
        '\n【Ego 浏览器工具（按需查阅指南）】',
        '1. 首次需要编写 Ego 浏览器脚本前，先调用 `read_ego_guide` 获取官方 API 速查（不需要操作浏览器时无需调用）。',
        '2. 通过 `run_ego_script` 执行 `ego-browser nodejs` ESM 脚本（支持 top-level await，直接复用本机已登录浏览器）；尽量复用同一个 `taskSpace(spaceId)` 和 Page，遇到登录/验证码拦截立即停止并说明。',
        `3. 抓取/下载/截图的素材必须直接保存到素材存储目录：\`${mediaDir}\`（已设为 \`process.cwd()\` 及 \`process.env.CREATEFLOW_MEDIA_DIR\`），严禁保存到 \`.cache\` 或临时目录。`,
        egoNotes ? `\n【用户补充的 Ego 浏览器说明】\n${egoNotes}` : '',
      ]
        .filter(Boolean)
        .join('\n')

      const trimEgoGuide = (raw: string, sectionQuery?: string): string => {
        // 按一级/二级标题切分，剔除无关的命令行拼接教程（我们已通过 run_ego_script 直接运行 .mjs）
        const parts = raw.split(/(?=^##\s+)/m)
        const skipped = new Set(['run browser scripts'])
        const kept = parts.filter((part) => {
          const m = part.match(/^##\s+(.+)/)
          if (!m) return true
          return !skipped.has(m[1].trim().toLowerCase())
        })
        if (sectionQuery?.trim()) {
          const q = sectionQuery.trim().toLowerCase()
          const matched = kept.filter((part) => part.toLowerCase().includes(q))
          if (matched.length > 0) return matched.join('\n\n').trim()
        }
        return kept.join('\n\n').trim()
      }

      tools.read_ego_guide = tool({
        description:
          '按需读取本机 ego-browser 官方 API 指南（已剔除无关的命令行拼接说明）。首次编写 Ego 浏览器脚本前调用一次即可，支持按章节关键词过滤。',
        inputSchema: z.object({
          section: z
            .string()
            .optional()
            .describe('可选：按章节关键词筛选（如 Spaces / Page operations / Files / receipts）；不填返回精简后的完整 API 指南'),
        }),
        execute: async ({ section }) => {
          try {
            const raw = await getEgoSkillGuide()
            const guide = trimEgoGuide(raw, section)
            return { ok: true, chars: guide.length, guide }
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) }
          }
        },
      })

      let egoCount = 0
      tools.run_ego_script = tool({
        description: `在 \`ego-browser nodejs\` 运行时中执行一段 ESM JavaScript 脚本（支持 top-level await，直接操控本机已登录的 Ego 浏览器）。首次调用前如不确定 API 写法，可先调 \`read_ego_guide\`。脚本默认工作目录已设为素材存储目录（${mediaDir}，环境变量 CREATEFLOW_MEDIA_DIR），抓取/下载的素材请直接保存到该目录，不要建 .cache 目录。返回 stdout / stderr。`,
        inputSchema: z.object({
          summary: z.string().optional().describe('本步浏览器操作的简短中文说明'),
          code: z
            .string()
            .describe('遵循 ego-browser 技能包 API 的 ESM JavaScript 脚本，用 console.log 打印需要查看的信息'),
        }),
        execute: async ({ code, summary }) => {
          egoCount++
          const label = summary?.trim() || `Ego 脚本 #${egoCount}`
          this.pushLog(`[Ego] ${label}…`)
          const res = await runEgoNodeScript(code, egoTimeoutMs)
          this.updateLastLog(`[Ego] ${label} (${res.ok ? '成功' : '失败'})`)
          return res
        },
      })
    }

    // 2.6 JSON Preview tools (push structured JSON data & configure table columns)
    if (this.jsonPreviewTools.length > 0) {
      const resolveJsonPreview = (previewName?: string) =>
        (previewName ? this.jsonPreviewTools.find((j) => j.name === previewName) : undefined) ??
        this.jsonPreviewTools[0]

      const visualFieldModeEnum = z.enum(['auto', 'image', 'markdown', 'text', 'link', 'video', 'audio', 'tags'])
      const visualConfigPatchSchema = z.object({
        sourcePath: z.string().optional().describe('数据源路径：根数组为 ""，嵌套数组如 "data.items"'),
        selectedFields: z.array(z.string()).optional().describe('要显示的表格列字段路径列表（按列顺序）'),
        fieldLabels: z.record(z.string(), z.string()).optional().describe('字段路径到中文/自定义列标题的映射'),
        fieldModes: z
          .record(z.string(), visualFieldModeEnum)
          .optional()
          .describe('字段渲染方式：auto/image/markdown/text/link/video/audio/tags'),
        alignX: z.enum(['left', 'center', 'right']).optional().describe('水平对齐方式'),
        alignY: z.enum(['top', 'middle', 'bottom']).optional().describe('垂直对齐方式'),
      })

      const applyVisualConfigPatch = (
        existingRaw: string,
        patch: z.infer<typeof visualConfigPatchSchema>,
      ): { serialized: string; merged: Record<string, unknown> } => {
        let base: Record<string, unknown> = {}
        if (existingRaw.trim()) {
          try {
            const parsed = JSON.parse(existingRaw) as unknown
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              base = { ...(parsed as Record<string, unknown>) }
            }
          } catch {
            base = {}
          }
        }

        if (patch.sourcePath !== undefined) {
          base.sourcePath = patch.sourcePath.trim()
        }
        if (patch.selectedFields !== undefined) {
          base.selectedFields = patch.selectedFields.map((f) => f.trim()).filter(Boolean)
        }
        if (patch.fieldLabels !== undefined) {
          const nextLabels: Record<string, string> = {}
          for (const [k, v] of Object.entries(patch.fieldLabels)) {
            const key = k.trim()
            const val = v.trim()
            if (key && val) nextLabels[key] = val
          }
          base.fieldLabels = nextLabels
        }
        if (patch.fieldModes !== undefined) {
          const nextModes: Record<string, string> = {}
          for (const [k, v] of Object.entries(patch.fieldModes)) {
            const key = k.trim()
            if (key && v !== 'auto') nextModes[key] = v
          }
          base.fieldModes = nextModes
        }
        if (patch.alignX !== undefined) {
          base.alignX = patch.alignX
        }
        if (patch.alignY !== undefined) {
          base.alignY = patch.alignY
        }

        return { serialized: JSON.stringify(base), merged: base }
      }

      tools.show_json_preview = tool({
        description:
          '将结构化 JSON 数据推送到已连入的「JSON 预览」节点进行可视化表格/树形展示。data 必须是严格合法的 JSON 字符串（推荐对象数组 [...] 或包含数组字段的对象 {...}）；若该节点未锁定，也可通过 visualConfig 一并配置表格列字段。',
        inputSchema: z.object({
          previewName: z.string().optional().describe('JSON 预览节点名称；仅连接 1 个时可省略'),
          data: z.string().describe('严格合法的 JSON 字符串（数组或对象）'),
          visualConfig: visualConfigPatchSchema
            .optional()
            .describe('可选的表格配置（节点已锁定时会被忽略，仅更新 JSON 数据）'),
        }),
        execute: async ({ previewName, data, visualConfig }) => {
          const target = resolveJsonPreview(previewName)
          if (!target) return { ok: false, error: '未找到 JSON 预览节点' }
          const parsed = extractStrictJson(data)
          if (!parsed.ok) {
            return {
              ok: false,
              error: 'data 必须是严格合法的 JSON 字符串（数组 [...] 或对象 {...}），请修正后重试',
            }
          }
          target.content = parsed.formatted
          this.emitWidgetSync(target.nodeId, '__PREVIEW_TEXT__', parsed.formatted)

          let configUpdated = false
          let configSkipped = false
          let configMessage: string | undefined
          if (visualConfig && Object.keys(visualConfig).length > 0) {
            if (target.locked) {
              configSkipped = true
              configMessage = '表格配置已锁定，已保留原有表格字段配置，仅更新了 JSON 数据'
            } else {
              const { serialized } = applyVisualConfigPatch(target.visualConfig, visualConfig)
              target.visualConfig = serialized
              this.emitWidgetSync(target.nodeId, 'visualConfig', serialized)
              configUpdated = true
            }
          }

          const itemCount = Array.isArray(parsed.value) ? parsed.value.length : undefined
          this.pushLog(
            `[JSON预览] 已推送数据到「${target.name}」${itemCount !== undefined ? `（${itemCount} 条）` : `（${parsed.formatted.length} 字符）`}${configUpdated ? '，并更新表格配置' : ''}`,
          )
          return {
            ok: true,
            previewName: target.name,
            ...(itemCount !== undefined ? { itemCount } : {}),
            length: parsed.formatted.length,
            ...(configUpdated ? { configUpdated: true } : {}),
            ...(configSkipped ? { configSkipped: true, configMessage } : {}),
          }
        },
      })

      tools.configure_json_preview = tool({
        description:
          '修改已连入的「JSON 预览」节点的表格配置（显示的列字段、自定义列名、渲染类型、数据源路径、对齐方式）；若该节点已锁定表格配置则禁止修改。',
        inputSchema: z.object({
          previewName: z.string().optional().describe('JSON 预览节点名称；仅连接 1 个时可省略'),
          sourcePath: visualConfigPatchSchema.shape.sourcePath,
          selectedFields: visualConfigPatchSchema.shape.selectedFields,
          fieldLabels: visualConfigPatchSchema.shape.fieldLabels,
          fieldModes: visualConfigPatchSchema.shape.fieldModes,
          alignX: visualConfigPatchSchema.shape.alignX,
          alignY: visualConfigPatchSchema.shape.alignY,
        }),
        execute: async ({ previewName, ...patch }) => {
          const target = resolveJsonPreview(previewName)
          if (!target) return { ok: false, error: '未找到 JSON 预览节点' }
          if (target.locked) {
            return {
              ok: false,
              error: `「${target.name}」的表格配置已锁定，无法修改表格字段或配置；如需展示数据请直接调用 show_json_preview 推送 JSON 数据。`,
            }
          }
          const { serialized, merged } = applyVisualConfigPatch(target.visualConfig, patch)
          target.visualConfig = serialized
          this.emitWidgetSync(target.nodeId, 'visualConfig', serialized)
          const fieldCount = Array.isArray(merged.selectedFields) ? merged.selectedFields.length : undefined
          this.pushLog(
            `[JSON预览] 已更新「${target.name}」表格配置${fieldCount !== undefined ? `（${fieldCount} 列）` : ''}`,
          )
          return {
            ok: true,
            previewName: target.name,
            visualConfig: merged,
          }
        },
      })

      // Helper: 定位 JSON 预览中的目标数组（支持根数组 [...] 或 visualConfig.sourcePath 指定的嵌套数组）
      const getArrayContainer = (target: { content: string; visualConfig: string }) => {
        let sourcePath = ''
        if (target.visualConfig.trim()) {
          try {
            const cfg = JSON.parse(target.visualConfig) as { sourcePath?: unknown }
            if (typeof cfg.sourcePath === 'string') sourcePath = cfg.sourcePath.trim()
          } catch {
            /* ignore */
          }
        }
        let root: unknown = []
        if (target.content.trim()) {
          try {
            root = JSON.parse(target.content)
          } catch {
            root = []
          }
        }
        if (Array.isArray(root)) {
          return {
            root,
            list: root as unknown[],
            setList: (next: unknown[]) => next as unknown,
          }
        }
        if (root && typeof root === 'object') {
          const obj = root as Record<string, unknown>
          if (sourcePath) {
            const segs = sourcePath.split('.').filter(Boolean)
            let cur: Record<string, unknown> = obj
            for (let i = 0; i < segs.length - 1; i += 1) {
              const s = segs[i]
              if (!cur[s] || typeof cur[s] !== 'object' || Array.isArray(cur[s])) {
                cur[s] = {}
              }
              cur = cur[s] as Record<string, unknown>
            }
            const last = segs[segs.length - 1]
            const existing = Array.isArray(cur[last]) ? (cur[last] as unknown[]) : []
            return {
              root: obj,
              list: existing,
              setList: (next: unknown[]) => {
                cur[last] = next
                return obj
              },
            }
          }
          for (const [k, v] of Object.entries(obj)) {
            if (Array.isArray(v)) {
              return {
                root: obj,
                list: v as unknown[],
                setList: (next: unknown[]) => {
                  obj[k] = next
                  return obj
                },
              }
            }
          }
        }
        return {
          root: [] as unknown[],
          list: [] as unknown[],
          setList: (next: unknown[]) => next as unknown,
        }
      }

      const saveJsonContainer = (
        target: { nodeId: string; name: string; content: string },
        nextRoot: unknown,
      ): string => {
        const formatted = JSON.stringify(nextRoot, null, 2)
        target.content = formatted
        this.emitWidgetSync(target.nodeId, '__PREVIEW_TEXT__', formatted)
        return formatted
      }

      tools.get_json_preview = tool({
        description:
          '查看「JSON 预览」节点当前的记录列表（支持按 1-based 序号范围分页查询），用于修改或删除前核对现有数据。',
        inputSchema: z.object({
          previewName: z.string().optional().describe('JSON 预览节点名称；仅连接 1 个时可省略'),
          startIndex: z.number().int().min(1).optional().describe('起始序号（1-based，默认 1）'),
          endIndex: z.number().int().min(1).optional().describe('结束序号（1-based，含）'),
        }),
        execute: async ({ previewName, startIndex, endIndex }) => {
          const target = resolveJsonPreview(previewName)
          if (!target) return { ok: false, error: '未找到 JSON 预览节点' }
          const { list } = getArrayContainer(target)
          const start = Math.max(1, startIndex ?? 1)
          const end = Math.min(list.length, endIndex ?? list.length)
          const slice = list.slice(start - 1, end).map((item, i) => ({ index: start + i, item }))
          return {
            ok: true,
            previewName: target.name,
            total: list.length,
            startIndex: start,
            endIndex: end,
            items: slice,
          }
        },
      })

      tools.add_json_preview_items = tool({
        description:
          '向「JSON 预览」节点的现有列表中增量新增 1 条或多条记录（保留原有数据，不清空）。支持追加到末尾或指定 1-based 插入位置。',
        inputSchema: z.object({
          previewName: z.string().optional().describe('JSON 预览节点名称；仅连接 1 个时可省略'),
          items: z
            .union([z.array(z.unknown()), z.string()])
            .describe('要新增的记录数组（推荐对象数组 [...]，也支持 JSON 字符串）'),
          insertAt: z.number().int().min(1).optional().describe('可选：1-based 插入位置；省略则追加到末尾'),
        }),
        execute: async ({ previewName, items, insertAt }) => {
          const target = resolveJsonPreview(previewName)
          if (!target) return { ok: false, error: '未找到 JSON 预览节点' }
          let toAdd: unknown[] = []
          if (typeof items === 'string') {
            const parsed = extractStrictJson(items)
            if (!parsed.ok) return { ok: false, error: 'items JSON 格式无效' }
            toAdd = Array.isArray(parsed.value) ? parsed.value : [parsed.value]
          } else {
            toAdd = items
          }
          if (toAdd.length === 0) return { ok: false, error: 'items 不能为空' }

          const { list, setList } = getArrayContainer(target)
          const next = [...list]
          if (insertAt !== undefined) {
            const pos = Math.max(0, Math.min(next.length, insertAt - 1))
            next.splice(pos, 0, ...toAdd)
          } else {
            next.push(...toAdd)
          }
          saveJsonContainer(target, setList(next))
          this.pushLog(`[JSON预览] 向「${target.name}」新增 ${toAdd.length} 条记录（共 ${next.length} 条）`)
          return { ok: true, previewName: target.name, added: toAdd.length, total: next.length }
        },
      })

      tools.update_json_preview_item = tool({
        description:
          '修改「JSON 预览」节点中的指定记录（保留其余数据）。可按 1-based 序号 `index` 定位，或按字段匹配 `matchField` + `matchValue` 定位。',
        inputSchema: z.object({
          previewName: z.string().optional().describe('JSON 预览节点名称；仅连接 1 个时可省略'),
          index: z.number().int().min(1).optional().describe('要修改的记录序号（1-based）'),
          matchField: z.string().optional().describe('按字段名匹配定位（如 "id"、"title"）'),
          matchValue: z.string().optional().describe('匹配字段值（字符串比较）'),
          patch: z
            .union([z.record(z.string(), z.unknown()), z.string()])
            .describe('要合并更新的字段键值对对象（或 JSON 字符串）'),
          replace: z.boolean().optional().describe('为 true 时整条替换，默认 false（仅合并 patch 中的字段）'),
        }),
        execute: async ({ previewName, index, matchField, matchValue, patch, replace }) => {
          const target = resolveJsonPreview(previewName)
          if (!target) return { ok: false, error: '未找到 JSON 预览节点' }
          let patchObj: unknown = patch
          if (typeof patch === 'string') {
            const parsed = extractStrictJson(patch)
            if (!parsed.ok) return { ok: false, error: 'patch JSON 格式无效' }
            patchObj = parsed.value
          }
          const { list, setList } = getArrayContainer(target)
          let hitIdx = -1
          if (index !== undefined) {
            hitIdx = index - 1
          } else if (matchField && matchValue !== undefined) {
            hitIdx = list.findIndex(
              (row) => row && typeof row === 'object' && String((row as Record<string, unknown>)[matchField] ?? '') === matchValue,
            )
          }
          if (hitIdx < 0 || hitIdx >= list.length) {
            return { ok: false, error: `未找到目标记录（当前共 ${list.length} 条）` }
          }
          const next = [...list]
          const prev = next[hitIdx]
          if (
            !replace &&
            prev &&
            typeof prev === 'object' &&
            !Array.isArray(prev) &&
            patchObj &&
            typeof patchObj === 'object' &&
            !Array.isArray(patchObj)
          ) {
            next[hitIdx] = { ...(prev as Record<string, unknown>), ...(patchObj as Record<string, unknown>) }
          } else {
            next[hitIdx] = patchObj
          }
          saveJsonContainer(target, setList(next))
          this.pushLog(`[JSON预览] 已修改「${target.name}」第 #${hitIdx + 1} 条记录`)
          return { ok: true, previewName: target.name, index: hitIdx + 1, item: next[hitIdx], total: next.length }
        },
      })

      tools.delete_json_preview_items = tool({
        description:
          '删除「JSON 预览」节点中的指定记录（保留其余数据）。可按 1-based 序号数组 `indices` 删除，或按 `matchField` + `matchValue` 匹配删除。',
        inputSchema: z.object({
          previewName: z.string().optional().describe('JSON 预览节点名称；仅连接 1 个时可省略'),
          indices: z.array(z.number().int().min(1)).optional().describe('要删除的 1-based 序号列表，如 [2, 5]'),
          matchField: z.string().optional().describe('按字段名匹配删除（如 "id"、"title"）'),
          matchValue: z.string().optional().describe('匹配字段值（字符串比较）'),
        }),
        execute: async ({ previewName, indices, matchField, matchValue }) => {
          const target = resolveJsonPreview(previewName)
          if (!target) return { ok: false, error: '未找到 JSON 预览节点' }
          const { list, setList } = getArrayContainer(target)
          const idxSet = new Set((indices ?? []).map((n) => n - 1))
          let deleted = 0
          const next = list.filter((row, i) => {
            if (idxSet.has(i)) {
              deleted += 1
              return false
            }
            if (
              matchField &&
              matchValue !== undefined &&
              row &&
              typeof row === 'object' &&
              String((row as Record<string, unknown>)[matchField] ?? '') === matchValue
            ) {
              deleted += 1
              return false
            }
            return true
          })
          if (deleted === 0) {
            return { ok: false, error: `未匹配到要删除的记录（当前共 ${list.length} 条）` }
          }
          saveJsonContainer(target, setList(next))
          this.pushLog(`[JSON预览] 已从「${target.name}」删除 ${deleted} 条记录（剩余 ${next.length} 条）`)
          return { ok: true, previewName: target.name, deleted, total: next.length }
        },
      })

      tools.clear_json_preview = tool({
        description: '清空「JSON 预览」节点中的全部数据记录（重置为空数组 []）。仅在用户明确要求清空或重做时调用。',
        inputSchema: z.object({
          previewName: z.string().optional().describe('JSON 预览节点名称；仅连接 1 个时可省略'),
        }),
        execute: async ({ previewName }) => {
          const target = resolveJsonPreview(previewName)
          if (!target) return { ok: false, error: '未找到 JSON 预览节点' }
          const { setList } = getArrayContainer(target)
          saveJsonContainer(target, setList([]))
          this.pushLog(`[JSON预览] 已清空「${target.name}」数据`)
          return { ok: true, previewName: target.name, total: 0 }
        },
      })
    }

    // 2.7 SQLite Vector Knowledge Base tools
    if (this.kbTools.length > 0) {
      const resolveKb = (kbName?: string) =>
        (kbName ? this.kbTools.find((k) => k.name === kbName) : undefined) ?? this.kbTools[0]

      tools.search_knowledge = tool({
        description:
          '在已连入的 SQLite 向量知识库中进行语义相似度检索，返回最相关的文档片段（含来源 source、相似度 score 与正文 text）。',
        inputSchema: z.object({
          kbName: z.string().optional().describe('知识库节点名称；仅连接 1 个时可省略'),
          query: z.string().describe('要检索的问题或关键词描述'),
          topK: z.number().int().min(1).max(20).optional().describe('返回条数（默认使用节点配置）'),
        }),
        execute: async ({ kbName, query, topK }) => {
          const kb = resolveKb(kbName)
          if (!kb) return { ok: false, error: '未找到向量知识库节点' }
          this.pushLog(`[知识库] 检索「${kb.name}」: ${query.slice(0, 40)}…`)
          const res = await searchKb({
            kbId: kb.kbId,
            query,
            topK: topK ?? kb.topK,
            embedConfig: kb.embedConfig,
          })
          this.updateLastLog(`[知识库] 检索「${kb.name}」命中 ${res.hits.length} 条片段`)
          return { ok: true, kbName: kb.name, totalScanned: res.totalScanned, hits: res.hits }
        },
      })

      tools.add_knowledge = tool({
        description:
          '向已连入的 SQLite 向量知识库写入新文档（自动分块并向量化存储）；若知识库节点已锁定则禁止写入。',
        inputSchema: z.object({
          kbName: z.string().optional().describe('知识库节点名称；仅连接 1 个时可省略'),
          source: z.string().describe('文档来源或标题，如 "小红书爆款标题规范.md"'),
          content: z.string().describe('完整文档正文'),
        }),
        execute: async ({ kbName, source, content }) => {
          const kb = resolveKb(kbName)
          if (!kb) return { ok: false, error: '未找到向量知识库节点' }
          if (kb.locked) {
            this.pushLog(`[知识库] 「${kb.name}」已锁定，拒绝写入`)
            return { ok: false, error: `知识库「${kb.name}」已锁定，不可写入新文档` }
          }
          this.pushLog(`[知识库] 写入「${source}」到「${kb.name}」…`)
          const res = await addKbDocument({
            kbId: kb.kbId,
            source,
            content,
            chunkSize: kb.chunkSize,
            chunkOverlap: kb.chunkOverlap,
            embedConfig: kb.embedConfig,
          })
          this.emitWidgetSync(kb.nodeId, 'kbRev', String(Date.now()))
          this.updateLastLog(`[知识库] 已入库「${source}」（${res.doc.chunkCount} 个分块）`)
          return { ok: true, doc: res.doc, totalChunks: res.totalChunks }
        },
      })

      tools.delete_knowledge = tool({
        description: '按 docId 从已连入的向量知识库中删除指定文档（节点锁定时禁止删除）。',
        inputSchema: z.object({
          kbName: z.string().optional(),
          docId: z.string().describe('要删除的文档 docId'),
        }),
        execute: async ({ kbName, docId }) => {
          const kb = resolveKb(kbName)
          if (!kb) return { ok: false, error: '未找到向量知识库节点' }
          if (kb.locked) {
            return { ok: false, error: `知识库「${kb.name}」已锁定，不可删除文档` }
          }
          const del = deleteKbDocument(kb.kbId, docId)
          if (!del.deleted) return { ok: false, error: `未找到文档 docId=${docId}` }
          this.emitWidgetSync(kb.nodeId, 'kbRev', String(Date.now()))
          this.pushLog(`[知识库] 删除文档 ${docId}`)
          return { ok: true, deletedDocId: docId }
        },
      })
    }

    // 2.8 Material Library (素材列表) browse & select tools
    if (this.materialListTools.length > 0) {
      const resolveMatList = (listName?: string) =>
        (listName ? this.materialListTools.find((m) => m.name === listName) : undefined) ??
        this.materialListTools[0]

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

          this.pushLog(`[素材库] 浏览素材：命中 ${list.length} 条（返回前 ${Math.min(list.length, maxN)} 条）`)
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
            this.pushLog(`[素材库] 「${target.name}」已锁定，拒绝修改已选素材`)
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
          this.emitWidgetSync(target.nodeId, 'selectedAssets', serialized)
          this.pushLog(`[素材库] 已向「${target.name}」推送展示 ${next.length} 个素材`)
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

    // 2.9 Task List (任务列表) CRUD tools
    if (this.taskListTools.length > 0) {
      const resolveTaskList = (tableName?: string) =>
        (tableName
          ? this.taskListTools.find((t) => t.tableName === tableName || t.name === tableName)
          : undefined) ?? this.taskListTools[0]

      const taskStateEnum = z.enum(['pending', 'running', 'success', 'failed', 'expired', 'canceled'])

      tools.list_tasks = tool({
        description:
          '查询已连入「任务列表」中的任务（自动将超过 deadline 的任务标记为 expired，并计算每条任务是否满足 opening 与前置依赖 ready）。',
        inputSchema: z.object({
          tableName: z.string().optional().describe('任务列表组件名；仅连接 1 个时可省略'),
          state: taskStateEnum.optional().describe('按任务状态筛选'),
          date: z.string().optional().describe('按日期 YYYY-MM-dd 筛选'),
          keyword: z.string().optional().describe('按任务名/id/e_id/数据关键词筛选'),
          readyOnly: z.boolean().optional().describe('true 时仅返回当前已满足时间与前置条件、可直接执行的 pending 任务'),
        }),
        execute: async ({ tableName, state, date, keyword, readyOnly }) => {
          const target = resolveTaskList(tableName)
          const tbl = target?.tableName ?? tableName ?? '任务列表'
          const items = listTasks({ tableName: tbl, state, date, keyword, readyOnly })
          this.pushLog(`[任务列表] 查询「${tbl}」命中 ${items.length} 条`)
          return { ok: true, tableName: tbl, count: items.length, tasks: items }
        },
      })

      tools.create_task = tool({
        description:
          '向已连入「任务列表」中新增一条任务（无 opening 时 deadline 默认 创建时间+24h；有 opening 时默认 opening+24h）。',
        inputSchema: z.object({
          tableName: z.string().optional().describe('任务列表组件名；仅连接 1 个时可省略'),
          id: z.string().optional().describe('自定义任务 id（字符串，留空自动生成）'),
          e_id: z.string().optional().describe('对应实体 id（字符串）'),
          task_name: z.string().describe('任务名'),
          date: z.string().optional().describe('任务日期 YYYY-MM-dd（默认今天）'),
          opening: z.string().optional().describe('开始时间 YYYY-MM-dd HH:mm:ss（空表示随时可执行）'),
          pre_task_table: z.string().optional().describe('前置任务组件名（空表示无前置）'),
          pre_id: z.string().optional().describe('前置任务 id'),
          pre_state: taskStateEnum.optional().describe('前置任务需达到的状态'),
          input_data: z.string().optional().describe('启动数据 JSON 字符串'),
          output_data: z.string().optional().describe('结束数据 JSON 字符串'),
          extra_dict: z.string().optional().describe('附加信息 JSON 字符串，默认 {}'),
          state: taskStateEnum.optional().describe('初始状态，默认 pending'),
          deadline: z.string().optional().describe('截止时间 YYYY-MM-dd HH:mm:ss（留空自动按规则计算）'),
        }),
        execute: async ({ tableName, ...rest }) => {
          const target = resolveTaskList(tableName)
          if (target?.locked) {
            return { ok: false, error: `任务列表「${target.name}」已锁定，不可新增任务` }
          }
          const tbl = target?.tableName ?? tableName ?? '任务列表'
          const item = createTask({ ...rest, table_name: tbl })
          if (target) this.emitWidgetSync(target.nodeId, 'taskRev', String(Date.now()))
          this.pushLog(`[任务列表] 新增任务「${item.task_name}」(#${item.id})`)
          return { ok: true, task: item }
        },
      })

      tools.update_task = tool({
        description: '更新任务状态（state）、output_data、extra_dict 或其他字段。',
        inputSchema: z.object({
          tableName: z.string().optional().describe('任务列表组件名；仅连接 1 个时可省略'),
          id: z.string().describe('任务 id'),
          state: taskStateEnum.optional(),
          output_data: z.string().optional().describe('结束数据 JSON 字符串'),
          input_data: z.string().optional(),
          extra_dict: z.string().optional(),
          task_name: z.string().optional(),
          opening: z.string().optional(),
          deadline: z.string().optional(),
        }),
        execute: async ({ tableName, id, ...patch }) => {
          const target = resolveTaskList(tableName)
          if (target?.locked) {
            return { ok: false, error: `任务列表「${target.name}」已锁定，不可修改任务` }
          }
          const updated = updateTask(id, patch)
          if (!updated) return { ok: false, error: `未找到任务 id=${id}` }
          if (target) this.emitWidgetSync(target.nodeId, 'taskRev', String(Date.now()))
          this.pushLog(`[任务列表] 更新任务「${updated.task_name}」→ ${updated.state}`)
          return { ok: true, task: updated }
        },
      })

      tools.delete_task = tool({
        description: '按任务 id 删除一条任务。',
        inputSchema: z.object({
          tableName: z.string().optional(),
          id: z.string().describe('任务 id'),
        }),
        execute: async ({ tableName, id }) => {
          const target = resolveTaskList(tableName)
          if (target?.locked) {
            return { ok: false, error: `任务列表「${target.name}」已锁定，不可删除任务` }
          }
          const ok = deleteTask(id)
          if (!ok) return { ok: false, error: `未找到任务 id=${id}` }
          if (target) this.emitWidgetSync(target.nodeId, 'taskRev', String(Date.now()))
          this.pushLog(`[任务列表] 删除任务 #${id}`)
          return { ok: true, deletedId: id }
        },
      })
    }

    // 2.10 Text Tree (文本树) read/write tools
    if (this.textTreeTools.length > 0) {
      type TreeNodeRec = {
        id: string
        title: string
        content: string
        locked: boolean
        collapsed?: boolean
        children: TreeNodeRec[]
      }

      const normalizeTree = (raw: unknown): TreeNodeRec[] => {
        if (!Array.isArray(raw)) return []
        return raw
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((x, idx) => ({
            id: String(x.id ?? `tn-${Date.now()}-${idx}`),
            title: String(x.title ?? `节点 ${idx + 1}`),
            content: String(x.content ?? ''),
            locked: x.locked === true,
            collapsed: x.collapsed === true,
            children: normalizeTree(x.children),
          }))
      }

      const parseTree = (raw: string): TreeNodeRec[] => {
        try {
          return normalizeTree(JSON.parse(raw || '[]'))
        } catch {
          return []
        }
      }

      const findInTree = (list: TreeNodeRec[], id: string): TreeNodeRec | null => {
        for (const n of list) {
          if (n.id === id) return n
          const sub = findInTree(n.children, id)
          if (sub) return sub
        }
        return null
      }

      const hasLockedInSubtree = (node: TreeNodeRec): boolean =>
        node.locked || node.children.some((c) => hasLockedInSubtree(c))

      const resolveTextTree = (treeName?: string) =>
        (treeName ? this.textTreeTools.find((t) => t.name === treeName) : undefined) ??
        this.textTreeTools[0]

      tools.get_text_tree = tool({
        description: '读取已连入「文本树」节点的完整树结构（含每个节点的 id、title、content、locked 与 children）。',
        inputSchema: z.object({
          treeName: z.string().optional().describe('文本树节点名称；仅连接 1 个时可省略'),
        }),
        execute: async ({ treeName }) => {
          const target = resolveTextTree(treeName)
          if (!target) return { ok: false, error: '未找到已连入的文本树节点' }
          const nodes = parseTree(target.treeJson)
          return { ok: true, treeName: target.name, locked: target.locked, nodes }
        },
      })

      tools.upsert_tree_node = tool({
        description:
          '在已连入「文本树」中新增或更新一个节点：传入 id 更新已有节点（若该节点已锁定则禁止修改）；不传 id 则新增节点（传 parentId 作为子节点，不传作为根节点），变更会实时刷新到界面。',
        inputSchema: z.object({
          treeName: z.string().optional().describe('文本树节点名称；仅连接 1 个时可省略'),
          id: z.string().optional().describe('要更新的节点 id；留空表示新增节点'),
          parentId: z.string().optional().describe('新增子节点时的父节点 id；留空表示添加为根节点'),
          title: z.string().optional().describe('节点标题'),
          content: z.string().optional().describe('节点 Markdown 正文内容'),
        }),
        execute: async ({ treeName, id, parentId, title, content }) => {
          const target = resolveTextTree(treeName)
          if (!target) return { ok: false, error: '未找到已连入的文本树节点' }
          if (target.locked) {
            return { ok: false, error: `文本树「${target.name}」已锁定，不可修改` }
          }
          const nodes = parseTree(target.treeJson)
          if (id?.trim()) {
            const existing = findInTree(nodes, id.trim())
            if (!existing) return { ok: false, error: `未找到节点 id=${id}` }
            if (existing.locked) {
              return { ok: false, error: `节点「${existing.title}」(${existing.id}) 已锁定，不可修改` }
            }
            if (title !== undefined) existing.title = title.trim()
            if (content !== undefined) existing.content = content
            target.treeJson = JSON.stringify(nodes)
            this.emitWidgetSync(target.nodeId, 'treeJson', target.treeJson)
            this.pushLog(`[文本树] 更新节点「${existing.title}」`)
            return { ok: true, action: 'updated', node: { id: existing.id, title: existing.title } }
          }

          const newNode: TreeNodeRec = {
            id: `tn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            title: title?.trim() || '新节点',
            content: content ?? '',
            locked: false,
            children: [],
          }
          if (parentId?.trim()) {
            const parent = findInTree(nodes, parentId.trim())
            if (!parent) return { ok: false, error: `未找到父节点 parentId=${parentId}` }
            parent.collapsed = false
            parent.children.push(newNode)
          } else {
            nodes.push(newNode)
          }
          target.treeJson = JSON.stringify(nodes)
          this.emitWidgetSync(target.nodeId, 'treeJson', target.treeJson)
          this.pushLog(`[文本树] 新增节点「${newNode.title}」`)
          return { ok: true, action: 'created', node: { id: newNode.id, title: newNode.title } }
        },
      })

      tools.set_text_tree = tool({
        description:
          '批量写入整棵文本树（接受树形 JSON 字符串数组，每个元素含 title、content、children；会保护已锁定节点）。',
        inputSchema: z.object({
          treeName: z.string().optional().describe('文本树节点名称；仅连接 1 个时可省略'),
          nodesJson: z.string().describe('JSON 数组字符串，例如 [{"title":"第一章","content":"...","children":[{"title":"1.1","content":"..."}]}]'),
        }),
        execute: async ({ treeName, nodesJson }) => {
          const target = resolveTextTree(treeName)
          if (!target) return { ok: false, error: '未找到已连入的文本树节点' }
          if (target.locked) {
            return { ok: false, error: `文本树「${target.name}」已锁定，不可覆盖` }
          }
          let parsed: unknown
          try {
            parsed = JSON.parse(nodesJson)
          } catch {
            return { ok: false, error: 'nodesJson 不是合法 JSON 数组' }
          }
          if (!Array.isArray(parsed)) {
            return { ok: false, error: 'nodesJson 必须是 JSON 数组' }
          }
          const prev = parseTree(target.treeJson)
          const prevById = new Map<string, TreeNodeRec>()
          const indexPrev = (list: TreeNodeRec[]) => {
            for (const n of list) {
              prevById.set(n.id, n)
              indexPrev(n.children)
            }
          }
          indexPrev(prev)

          const mergeIncoming = (rawList: unknown[]): TreeNodeRec[] =>
            rawList
              .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
              .map((x, idx) => {
                const incomingId = typeof x.id === 'string' && x.id.trim() ? x.id.trim() : ''
                const old = incomingId ? prevById.get(incomingId) : undefined
                if (old?.locked) {
                  return {
                    ...old,
                    children: Array.isArray(x.children) ? mergeIncoming(x.children) : old.children,
                  }
                }
                return {
                  id: incomingId || `tn-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
                  title: String(x.title ?? `节点 ${idx + 1}`),
                  content: String(x.content ?? ''),
                  locked: false,
                  children: Array.isArray(x.children) ? mergeIncoming(x.children) : [],
                }
              })

          const nextNodes = mergeIncoming(parsed)
          target.treeJson = JSON.stringify(nextNodes)
          this.emitWidgetSync(target.nodeId, 'treeJson', target.treeJson)
          this.pushLog(`[文本树] 已写入 ${nextNodes.length} 个根节点到「${target.name}」`)
          return { ok: true, rootCount: nextNodes.length }
        },
      })

      tools.delete_tree_node = tool({
        description: '按节点 id 删除文本树中的指定节点（若节点或其子节点已锁定则拒绝删除）。',
        inputSchema: z.object({
          treeName: z.string().optional(),
          id: z.string().describe('要删除的节点 id'),
        }),
        execute: async ({ treeName, id }) => {
          const target = resolveTextTree(treeName)
          if (!target) return { ok: false, error: '未找到已连入的文本树节点' }
          if (target.locked) {
            return { ok: false, error: `文本树「${target.name}」已锁定，不可删除` }
          }
          const nodes = parseTree(target.treeJson)
          const found = findInTree(nodes, id)
          if (!found) return { ok: false, error: `未找到节点 id=${id}` }
          if (hasLockedInSubtree(found)) {
            return { ok: false, error: `节点「${found.title}」或其子节点已锁定，无法删除` }
          }
          const removeRec = (list: TreeNodeRec[]): TreeNodeRec[] =>
            list.filter((n) => n.id !== id).map((n) => ({ ...n, children: removeRec(n.children) }))
          const next = removeRec(nodes)
          target.treeJson = JSON.stringify(next)
          this.emitWidgetSync(target.nodeId, 'treeJson', target.treeJson)
          this.pushLog(`[文本树] 已删除节点「${found.title}」`)
          return { ok: true, deletedId: id }
        },
      })
    }

    // 2.11 Skill Library reference tool (read resource files inside mounted skills)
    if (this.skillRefTools.length > 0) {
      const skillDirMap = new Map<string, string | undefined>()
      for (const sr of this.skillRefTools) {
        for (const sid of sr.skillIds) {
          skillDirMap.set(sid, sr.skillsDir)
        }
      }
      tools.read_skill_file = tool({
        description:
          '读取已挂载 Skill 技能包内的资源文件（如 references/xxx.md、scripts/xxx.py 等），按需加载详细参考规范。',
        inputSchema: z.object({
          skillId: z.string().describe('技能 ID（见下方已挂载 Skill 列表）'),
          path: z.string().describe('技能目录内的相对文件路径，例如 references/guide.md'),
        }),
        execute: async ({ skillId, path }) => {
          if (!skillDirMap.has(skillId)) {
            return { ok: false, error: `技能「${skillId}」未挂载到当前节点` }
          }
          try {
            const file = readSkillFile(skillId, path, skillDirMap.get(skillId))
            this.pushLog(`[Skill] 读取「${skillId}/${file.path}」`)
            return { ok: true, skillId, path: file.path, content: file.content.slice(0, 20_000) }
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) }
          }
        },
      })
    }

    // 2.13 Subtitle ASR tool (local Whisper GPU)
    if (this.subtitleAsrTools.length > 0) {
      const resolveAsr = (toolName?: string) =>
        (toolName ? this.subtitleAsrTools.find((t) => t.name === toolName) : undefined) ??
        this.subtitleAsrTools[0]

      const resolveMediaSource = (target: { nodeId: string; step: PlanStep }, mediaUrl?: string): string => {
        const direct = (mediaUrl ?? '').trim()
        if (direct) return direct
        const forwarded = this.getForwardedInputs(target.nodeId)
        if (forwarded.media?.trim()) return forwarded.media.trim()
        if (forwarded.video?.trim()) return forwarded.video.trim()
        if (forwarded.audio?.trim()) return forwarded.audio.trim()
        if (this.ctx.userVideos?.[0]?.url) return this.ctx.userVideos[0].url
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
          this.pushLog(`[字幕识别] 正在使用本机 Whisper（CUDA）识别字幕…`)
          try {
            const callStep: PlanStep = {
              ...target.step,
              params: {
                ...target.step.params,
                ...(language ? { language } : {}),
                ...(model ? { model } : {}),
              },
            }
            const res = await this.ctx.runSubStep(
              callStep,
              { media: source },
              `${this.ctx.runId}-asr-${Date.now().toString(36)}`,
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
            this.updateLastLog(`[字幕识别] 完成（共 ${segments.length} 条字幕）`)
            return {
              ok: true,
              count: segments.length,
              text,
              srt,
              segments,
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            this.updateLastLog(`[字幕识别] 失败：${msg}`)
            return { ok: false, error: msg }
          }
        },
      })
    }

    // 2.12 Video Read skill tools (contact-sheet overview + frame@ zoom-in)
    if (this.videoReadTools.length > 0) {
      const resolveVideoReader = (toolName?: string) =>
        (toolName ? this.videoReadTools.find((t) => t.name === toolName) : undefined) ??
        this.videoReadTools[0]

      const resolveVideoSource = (target: { nodeId: string; step: PlanStep }, videoUrl?: string): string => {
        const direct = (videoUrl ?? '').trim()
        if (direct) return direct
        const forwarded = this.getForwardedInputs(target.nodeId)
        if (forwarded.video?.trim()) return forwarded.video.trim()
        const defVideo = String(target.step.params?.defaultVideo ?? '').trim()
        if (defVideo) return defVideo
        if (this.ctx.userVideos?.[0]?.url) return this.ctx.userVideos[0].url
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
          this.pushLog(`[读视频] 正在抽帧并分析视频…`)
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
            const res = await this.ctx.runSubStep(
              callStep,
              { video: source, ...(prompt?.trim() ? { prompt: prompt.trim() } : {}) },
              `${this.ctx.runId}-vread`,
            )
            if (res.outputs?.SHEETS) {
              this.emitWidgetSync(target.nodeId, 'sheetsJson', res.outputs.SHEETS)
            }
            const analysis = (res.outputs?.TEXT ?? res.previewText ?? '').trim()
            this.updateLastLog(`[读视频] 视频概览完成（${analysis.length} 字）`)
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
          this.pushLog(`[读视频] 正在精看 ${timestampSec.toFixed(1)}s 单帧…`)
          try {
            const callStep: PlanStep = {
              ...target.step,
              params: {
                ...target.step.params,
                __action: 'inspect-frame',
                __timestampSec: timestampSec,
              },
            }
            const res = await this.ctx.runSubStep(
              callStep,
              { video: source, ...(question?.trim() ? { prompt: question.trim() } : {}) },
              `${this.ctx.runId}-vframe`,
            )
            const detail = (res.outputs?.TEXT ?? res.previewText ?? '').trim()
            this.updateLastLog(`[读视频] 单帧精看 @ ${res.outputs?.TIME_LABEL ?? `${timestampSec}s`} 完成`)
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

    // 3. Connected API Request tools
    if (this.apiTools.length > 0) {
      tools.call_api = tool({
        description:
          '调用已连入的 API 请求节点，支持 vars 注入 {{变量}}、queryOverrides 覆盖查询参数、bodyPatch 合并 JSON 请求体。',
        inputSchema: z.object({
          toolName: z.string().optional().describe('API 请求节点名称；仅连接 1 个时可省略'),
          vars: z.record(z.string(), z.string()).optional(),
          queryOverrides: z.record(z.string(), z.string()).optional(),
          bodyPatch: z.record(z.string(), z.unknown()).optional(),
        }),
        execute: async ({ toolName, vars, queryOverrides, bodyPatch }) => {
          const target = (toolName ? this.apiTools.find((t) => t.name === toolName) : undefined) ?? this.apiTools[0]
          if (!target) return { ok: false, error: '未找到指定 API 节点' }
          const callStep = this.buildApiCallStep(target.step, queryOverrides, bodyPatch)
          this.pushLog(`[API] 调用「${target.name}」…`)
          try {
            const res = await this.ctx.runSubStep(
              callStep,
              { ...this.getForwardedInputs(target.nodeId), ...(vars ?? {}) },
              `${this.ctx.runId}-api`,
            )
            const txt = (res.previewText ?? res.outputs?.JSON ?? res.outputs?.TEXT ?? '').trim()
            this.updateLastLog(`[API] 调用「${target.name}」(完成，${txt.length} 字符)`)
            return { ok: true, response: txt.slice(0, 16_000) }
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) }
          }
        },
      })
    }

    // 4. Any other connected runnable workflow nodes
    if (this.nodeTools.length > 0) {
      tools.call_node_tool = tool({
        description:
          '调用已连入智能体的其他工作流节点（如搜索作品、发布作品、文生图等），可传入 inputs 或覆盖参数 params。',
        inputSchema: z.object({
          toolName: z.string().describe('要调用的节点名称'),
          inputs: z.record(z.string(), z.string()).optional().describe('传给该节点的输入端口键值对'),
          params: z
            .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
            .optional()
            .describe('可选：覆盖该节点的配置参数'),
        }),
        execute: async ({ toolName, inputs, params }) => {
          const target = this.nodeTools.find((t) => t.name === toolName) ?? this.nodeTools[0]
          if (!target) return { ok: false, error: `未找到节点工具「${toolName}」` }
          this.pushLog(`[工具] 执行「${target.name}」…`)
          try {
            const forwarded = { ...this.getForwardedInputs(target.nodeId) }
            const extraParams: Record<string, string | number | boolean> = { ...(params ?? {}) }
            if (target.step.type === 'text-to-image' && forwarded.prompt?.trim()) {
              const existingBase = String(target.step.params?.basePrompt ?? '').trim()
              const fwd = forwarded.prompt.trim()
              extraParams.basePrompt =
                existingBase && !existingBase.includes(fwd) ? `${existingBase}\n${fwd}` : existingBase || fwd
              delete forwarded.prompt
            }
            const callStep: PlanStep = {
              ...target.step,
              params: { ...target.step.params, ...extraParams },
            }
            const res = await this.ctx.runSubStep(
              callStep,
              { ...forwarded, ...(inputs ?? {}) },
              `${this.ctx.runId}-tool`,
            )
            const txt = (res.previewText ?? res.outputs?.TEXT ?? res.outputs?.JSON ?? res.outputs?.OUT ?? '').trim()
            const imageUrl = res.outputs?.IMAGE || res.previewUrl || undefined
            const audioUrl = res.outputs?.AUDIO || undefined
            const imageUrls: string[] = []
            if (res.outputs?.IMAGES) {
              try {
                const parsed = JSON.parse(res.outputs.IMAGES) as unknown
                if (Array.isArray(parsed)) {
                  for (const u of parsed) {
                    if (typeof u === 'string' && u.trim() && !imageUrls.includes(u.trim())) {
                      imageUrls.push(u.trim())
                    }
                  }
                }
              } catch {
                /* ignore */
              }
            }
            if (imageUrl && !imageUrls.includes(imageUrl)) {
              imageUrls.unshift(imageUrl)
            }
            for (const u of imageUrls) {
              if (!this.generatedImageUrls.includes(u)) {
                this.generatedImageUrls.push(u)
              }
            }
            this.updateLastLog(`[工具] 执行「${target.name}」(完成)`)
            return {
              ok: true,
              outputs: res.outputs,
              ...(imageUrl ? { imageUrl, previewHint: `请在回复中使用 ![生成图片](${imageUrl}) 直接展示给用户预览` } : {}),
              ...(imageUrls.length > 1 ? { imageUrls } : {}),
              ...(audioUrl ? { audioUrl } : {}),
              text: txt.slice(0, 16_000),
            }
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) }
          }
        },
      })

      // 4b. Concurrent batch image generation tool when a `text-to-image` node is connected
      const imageNodeTools = this.nodeTools.filter((t) => t.nodeKind === 'text-to-image')
      if (imageNodeTools.length > 0) {
        tools.batch_generate_images = tool({
          description:
            '批量并发生图：一次提交多张图片的生成任务，按设定的并发数（默认 5 并发，可按节点配置或参数覆盖）同时生成。需要生成 2 张及以上图片时，优先使用本工具替代逐张串行调用。',
          inputSchema: z.object({
            toolName: z.string().optional().describe('可选：指定要使用的生图节点名称；不填默认使用第一个生图节点'),
            concurrency: z
              .number()
              .int()
              .min(1)
              .max(20)
              .optional()
              .describe('可选：最大并发数（1~20），不填则使用生图节点配置的并发数（默认 5）'),
            tasks: z
              .array(
                z.object({
                  label: z.string().optional().describe('可选：该张图片的标签/说明（如「封面」「分镜1」）'),
                  prompt: z.string().describe('该张图片的画面提示词（会自动与节点连入的基础提示词合并）'),
                  aspectRatio: z.string().optional().describe('可选：覆盖单张图片比例（如 16:9 / 9:16 / 1:1）'),
                  clarity: z.string().optional().describe('可选：覆盖单张图片清晰度（如 1K / 2K / 4K）'),
                  images: z.array(z.string()).optional().describe('可选：为该张图片补充的参考图 URL 列表'),
                }),
              )
              .min(1)
              .max(50)
              .describe('待并发生成的图片任务列表'),
          }),
          execute: async ({ toolName, concurrency: requestedConcurrency, tasks }) => {
            const target =
              (toolName ? imageNodeTools.find((t) => t.name === toolName) : undefined) ?? imageNodeTools[0]
            if (!target) return { ok: false, error: `未找到生图工具「${toolName ?? ''}」` }

            const nodeDefaultConc = Math.max(
              1,
              Math.min(20, Math.round(Number(target.step.params?.concurrency ?? 5) || 5)),
            )
            const maxConcurrency = Math.max(
              1,
              Math.min(20, Math.round(Number(requestedConcurrency ?? nodeDefaultConc) || nodeDefaultConc)),
            )
            const workerCount = Math.min(maxConcurrency, tasks.length)

            const baseForwarded = { ...this.getForwardedInputs(target.nodeId) }
            const baseExtraParams: Record<string, string | number | boolean> = {}
            if (baseForwarded.prompt?.trim()) {
              const existingBase = String(target.step.params?.basePrompt ?? '').trim()
              const fwd = baseForwarded.prompt.trim()
              baseExtraParams.basePrompt =
                existingBase && !existingBase.includes(fwd) ? `${existingBase}\n${fwd}` : existingBase || fwd
              delete baseForwarded.prompt
            }

            this.pushLog(`[并发生图] 启动 ${tasks.length} 张（并发 ${workerCount}）…`)

            type BatchItemResult = {
              index: number
              label?: string
              ok: boolean
              imageUrl?: string
              error?: string
            }
            const results: BatchItemResult[] = new Array(tasks.length)
            let nextIdx = 0
            let completed = 0

            await Promise.all(
              Array.from({ length: workerCount }, async () => {
                while (true) {
                  const idx = nextIdx++
                  if (idx >= tasks.length) break
                  const task = tasks[idx]
                  try {
                    const itemParams: Record<string, string | number | boolean> = {
                      ...target.step.params,
                      ...baseExtraParams,
                      count: 1,
                    }
                    if (task.aspectRatio?.trim()) itemParams.aspectRatio = task.aspectRatio.trim()
                    if (task.clarity?.trim()) itemParams.clarity = task.clarity.trim()

                    const itemInputs: Record<string, string> = {
                      ...baseForwarded,
                      prompt: task.prompt,
                    }
                    if (task.images && task.images.length > 0) {
                      const prevImages = itemInputs.images?.trim()
                      const extra = task.images.map((s) => s.trim()).filter(Boolean)
                      itemInputs.images = prevImages
                        ? `${prevImages}\n${extra.join('\n')}`
                        : extra.join('\n')
                    }

                    const callStep: PlanStep = {
                      ...target.step,
                      params: itemParams,
                    }
                    const res = await this.ctx.runSubStep(
                      callStep,
                      itemInputs,
                      `${this.ctx.runId}-img-${idx + 1}`,
                    )
                    const imageUrl = res.outputs?.IMAGE || res.previewUrl || undefined
                    if (imageUrl && !this.generatedImageUrls.includes(imageUrl)) {
                      this.generatedImageUrls.push(imageUrl)
                    }
                    results[idx] = {
                      index: idx,
                      ...(task.label ? { label: task.label } : {}),
                      ok: Boolean(imageUrl),
                      ...(imageUrl ? { imageUrl } : { error: '未返回图片地址' }),
                    }
                  } catch (err) {
                    results[idx] = {
                      index: idx,
                      ...(task.label ? { label: task.label } : {}),
                      ok: false,
                      error: err instanceof Error ? err.message : String(err),
                    }
                  } finally {
                    completed += 1
                    this.updateLastLog(
                      `[并发生图] 进度 ${completed}/${tasks.length}（并发 ${workerCount}）…`,
                    )
                  }
                }
              }),
            )

            const succeeded = results.filter((r) => r?.ok).length
            const failed = tasks.length - succeeded
            this.updateLastLog(
              `[并发生图] 完成 ${succeeded}/${tasks.length} 张（并发 ${workerCount}${failed > 0 ? `，失败 ${failed}` : ''}）`,
            )

            return {
              ok: succeeded > 0,
              total: tasks.length,
              succeeded,
              failed,
              concurrency: workerCount,
              results,
              previewHint:
                succeeded > 0
                  ? '请在回复中使用 Markdown 图片语法 ![标题](imageUrl) 展示所有成功生成的图片'
                  : undefined,
            }
          },
        })
      }
    }

    return tools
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
    const details = [
      `### JSON 预览 · ${j.name}`,
      `- **状态**：${curCount !== null ? `当前已有 **${curCount}** 条记录` : '当前为空'}；${j.locked ? '已锁定表格配置（仅可维护数据，不可修改列配置）' : '未锁定（可维护数据与表格列配置）'}`,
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
    if (j.visualConfig) {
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
          details.push(`- **表格列字段**：${cols.join('、')}${j.locked ? '（已锁定，请按此字段结构组织推送的数据）' : ''}`)
        }
      } catch {
        /* ignore */
      }
    }
    return details.join('\n')
  }

  protected buildToolInventoryLines(): string[] {
    const lines: string[] = []
    for (const m of this.memoryStates.values()) {
      const lockedCnt = m.items.filter((i) => i.locked).length
      const parts = [
        `### 记忆 · ${m.name}`,
        `- 已作为用户消息注入全部 **${m.items.length}** 条记忆（上限 ${m.maxItems || '不限'} 条，每条 ${m.maxChars || '不限'} 字，已锁定 ${lockedCnt} 条）。`,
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
        `- **临时脚本（不落盘、跑完即弃）**：\`run_python_code({ boxName: "${p.name}", code, args?, stdin? })\``,
        `- **长期脚本（持久化 .py）**：\`list_python_scripts\` / \`read_python_script\` / \`run_python_script({ boxName: "${p.name}", scriptName, args?, stdin? })\`${p.locked ? '' : ' / `save_python_script`（仅保存需长期复用的脚本） / `delete_python_script`'}`,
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
    for (const e of this.egoSkills) {
      const parts = [
        `### Ego 浏览器 · ${e.name}`,
        '- **调用**：`run_ego_script({ summary, code })` 操控本机已登录的 Ego 浏览器（完整 API 指南见文末）。',
      ]
      if (e.usageNote) parts.push(`- **使用备注**：${e.usageNote}`)
      lines.push(parts.join('\n'))
    }
    for (const j of this.jsonPreviewTools) {
      lines.push(this.describeJsonPreviewTool(j))
    }
    for (const ml of this.materialListTools) {
      let curCount = 0
      try {
        const parsed = JSON.parse(ml.selectedAssets) as unknown
        if (Array.isArray(parsed)) curCount = parsed.length
      } catch {
        curCount = 0
      }
      const details = [
        `### 素材列表 · ${ml.name}`,
        `- 当前已选 **${curCount}** 个素材（${ml.locked ? '已锁定 · 仅可浏览' : '可浏览并自动选中展示'}）。`,
        ml.usageNote ? `- **使用备注**：${ml.usageNote}` : '',
        `- **调用**：\`browse_materials({ listName: "${ml.name}", keyword?, kind?, tag?, orientation?, limit? })\`${ml.locked ? '' : ` / \`select_materials({ listName: "${ml.name}", assetIds, mode? })\``}`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const tl of this.taskListTools) {
      const curItems = listTasks({ tableName: tl.tableName })
      const pendingCount = curItems.filter((i) => i.state === 'pending').length
      const details = [
        `### 任务列表 · ${tl.tableName}`,
        `- 共 **${curItems.length}** 条任务（pending **${pendingCount}** 条，${tl.locked ? '已锁定 · 仅可查询' : '可增删改查'}）。`,
        tl.usageNote ? `- **使用备注**：${tl.usageNote}` : '',
        `- **调用**：\`list_tasks({ tableName: "${tl.tableName}", state?, date?, readyOnly? })\`${tl.locked ? '' : ' / `create_task` / `update_task` / `delete_task`'}`,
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
    for (const sr of this.skillRefTools) {
      const flattenFiles = (entries: SkillTreeEntry[]): string[] => {
        const out: string[] = []
        for (const e of entries) {
          if (e.isDir && e.children) out.push(...flattenFiles(e.children))
          else if (!e.isDir && e.path !== 'SKILL.md') out.push(e.path)
        }
        return out
      }
      for (const sid of sr.skillIds) {
        try {
          const detail = getSkillDetail(sid, sr.skillsDir)
          const extraFiles = flattenFiles(detail.tree)
          const block = [
            `### Skill 技能 · ${detail.meta.name} (\`${sid}\`)`,
            detail.meta.description ? `> ${detail.meta.description}` : '',
            sr.usageNote ? `- **使用备注**：${sr.usageNote}` : '',
            extraFiles.length > 0
              ? `- **附属资源**（可用 \`read_skill_file({ skillId: "${sid}", path })\` 按需读取）：${extraFiles.slice(0, 20).map((f) => `\`${f}\``).join('、')}`
              : '',
            `\n${detail.skillMd.slice(0, 6000)}`,
          ].filter(Boolean)
          lines.push(block.join('\n'))
        } catch {
          lines.push(`### Skill 技能 · \`${sid}\`\n- _未找到或目录不可读_`)
        }
      }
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
      const quality = String(vr.step.params?.quality ?? 'standard')
      const mode = String(vr.step.params?.mode ?? 'grid')
      const details = [
        `### 读视频技能 · ${vr.name}`,
        `- 基于 FFmpeg 关键帧切分 + 宫格拼图 + 视觉模型分析（默认 \`${quality}/${mode}\`）。`,
        vr.usageNote ? `- **使用备注**：${vr.usageNote}` : '',
        `- **整体概览**：\`read_video_overview({ toolName: "${vr.name}", videoUrl?, prompt? })\` 获取带精确时间码的画面分析。`,
        `- **单帧精看**：\`inspect_video_frame({ toolName: "${vr.name}", videoUrl?, timestampSec, question? })\` 截取指定秒数高清满幅帧细看。`,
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
      const details = [
        `### 工作流节点 · ${nt.name} (\`${nt.nodeKind}\`)`,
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
    const blocks: string[] = [
      '## 已注入的记忆（背景参考）',
      '> 以下记忆仅作为背景偏好与执行规范参考；**用户当前消息的优先级永远高于记忆内容**。「已锁定」仅代表你无权修改/删除该条目，不代表每轮都要自动执行其中任务。',
    ]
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

  protected async buildDefaultSystemPrompt(): Promise<string> {
    const inventoryLines = this.buildToolInventoryLines()
    return buildPiSystemPrompt({
      tools: this.builtTools,
      promptGuidelines: this.requireJsonOutput ? [REQUIRE_JSON_SYSTEM_RULE] : undefined,
      appendSystemPrompt: this.ctx.systemPromptExtra,
      cwd: process.cwd(),
      sections: {
        tool_context: inventoryLines.length > 0 ? inventoryLines.join('\n\n') : undefined,
        ego_guide: this.egoSkillGuideBlock || undefined,
      },
    })
  }

  protected async buildSystemPrompt(): Promise<string> {
    if (this.systemPromptTools.length > 0) {
      const override = this.systemPromptTools.map((sp) => sp.content).join('\n\n')
      return buildPiSystemPrompt({
        forceSystemPrompt: [
          override,
          this.requireJsonOutput && !override.includes('JSON 预览') ? `\n${REQUIRE_JSON_SYSTEM_RULE}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      })
    }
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
    const memoryBlock = this.buildMemoryContextBlock().trim()
    const imgs = this.ctx.userImages?.filter((i) => i.image.trim()) ?? []
    const userContent: string | Array<{ type: 'text'; text: string } | { type: 'image'; image: string }> =
      imgs.length > 0
        ? [
            { type: 'text', text: this.buildUserPrompt() },
            ...imgs.map((img) => ({ type: 'image' as const, image: img.image })),
          ]
        : this.buildUserPrompt()

    if (memoryBlock) {
      return {
        messages: [
          { role: 'user', content: memoryBlock },
          { role: 'user', content: userContent },
        ],
      }
    }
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
    let finalOut = (this.finishedResult || fallbackText || '').trim() || '智能体已完成任务'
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
  } {
    return {}
  }

  public async execute(): Promise<ReactSubStepResult> {
    this.isFinished = false
    this.stepLog.length = 0
    const tools = await this.buildTools()
    this.builtTools = tools
    const system = await this.buildSystemPrompt()
    const input = this.buildGenerateInput()
    const sessionOpts = this.getSessionOptions()

    this.pushLog(`[启动] ${this.startStatusText}`)

    const reactRes = await piRunAgent({
      bundle: this.ctx.model,
      system,
      ...input,
      tools,
      maxSteps: this.ctx.maxSteps ?? 200,
      temperature: this.temperature,
      maxTokens: 4096,
      signal: this.ctx.abortSignal,
      shouldStop: () => this.isFinished,
      nodeId: this.ctx.step.id,
      ...sessionOpts,
    })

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
    const memoryBlock = this.buildMemoryContextBlock().trim()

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
            '1. 需要读写记忆、操作文本树、操作分镜表、读写任务清单、读取 SKILL 文件、运行脚本、调用生图/Ego/JSON预览或向用户展示选项卡片时，务必输出 ```tool-call 代码块并停止，等待系统执行并返回【工具执行结果】。',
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
        memoryBlock && !opts?.historyLines?.includes('## 已注入的记忆') ? `\n${memoryBlock}` : '',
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
      const res = await invokeAcpPrompt(fullPrompt)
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
        try {
          this.pushLog(`[ACP 工具] 调用 ${c.name}…`)
          const out = await targetTool.execute(c.arguments, {
            toolCallId: `acp-${round}-${ci}`,
            messages: [],
          })
          const outStr = typeof out === 'string' ? out : JSON.stringify(out)
          this.pushLog(`[ACP 工具] ${c.name} 完成`)
          roundResults.push(`工具 ${c.name} 返回：\n${outStr}`)
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err)
          this.pushLog(`[ACP 工具] ${c.name} 失败：${errMsg}`)
          roundResults.push(`工具 ${c.name} 执行出错：${errMsg}`)
        }
      }

      if (finishedReply !== null) {
        this.finishedResult = finishedReply
        return { text: finishedReply || '（已完成）', rounds: executedRounds }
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
    this.pushLog(`[启动] ${this.startStatusText}`)
    const { text, rounds } = await this.runAcpToolLoop(invokeAcpPrompt, { abortSignal })
    return this.buildResult(rounds, text)
  }
}

// ---------------------------------------------------------------------------
// Specialized subclass: ChatAgentRunner extends ReactAgentRunner
// ---------------------------------------------------------------------------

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

    // 交互式选项提问工具：让前端渲染可点击的单选/多选/自定义输入卡片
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
            this.emitWidgetSync(this.ctx.step.id, 'bgmVolume', Math.max(0, Math.min(1, bgmVolume)))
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
// Specialized subclass: ApiFilterReactAgent extends ReactAgentRunner
// ---------------------------------------------------------------------------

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
    const memoryBlock = this.buildMemoryContextBlock()
    const { apiDoc, criteria, maxKeep } = this.filterOpts
    return [
      '你是一个基于 ReAct 工具循环的 API 数据采集与筛选 Agent。你可以自主多次调用已连入的 API 请求组件（如翻页/游标分页），逐批审查返回的数据，只保留符合用户筛选条件的条目；若同时连入了记忆、Python 脚本或 Ego 技能等工具，也可按需辅助使用。',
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
    const memoryBlock = this.buildMemoryContextBlock()
    const { script, sys } = this.sbOpts
    return [
      '你是一名基于 ReAct 架构的专业影视分镜导演。你的任务是根据用户文案与提示词要求，逐镜拆解并完善分镜列表（若连入了记忆、知识库、API 等工具，也可在拆解前先查询参考资料）。',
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
    const memoryBlock = this.buildMemoryContextBlock()
    return [
      '你是基于 ReAct 架构的智能视频下载专家。你的目标是根据用户提供的链接，成功将视频下载并缓存到本地媒体库。',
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
