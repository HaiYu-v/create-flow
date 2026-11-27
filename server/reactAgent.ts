import { generateText, stepCountIs, tool, type Tool } from 'ai'
import { z } from 'zod'
import type { PlanStep } from '../src/types/plan'
import { getEgoSkillGuide, runEgoNodeScript } from './egoBrowserRunner'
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
  toolKind: 'memory' | 'python-scripts' | 'ego-skill' | 'json-preview' | 'vector-kb' | 'api-request' | 'node'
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

export type AiSdkModel = Parameters<typeof generateText>[0]['model']

export interface ReactAgentContext {
  step: PlanStep
  resolvedInputs: Record<string, string>
  runId: string
  model: AiSdkModel
  maxSteps: number
  userPrompt: string
  systemPromptExtra?: string
  boundTools: AgentToolRecord[]
  runSubStep: (
    step: PlanStep,
    resolvedInputs: Record<string, string>,
    runId: string,
  ) => Promise<ReactSubStepResult>
  onStreamText?: (fullText: string) => void
  onStepOutputs?: (outputs: Record<string, string>) => void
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
  protected readonly jsonPreviewTools: Array<{ nodeId: string; name: string; usageNote?: string; visualConfig: string }> = []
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
        this.jsonPreviewTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          visualConfig: String(t.visualConfig ?? '').trim(),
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
      } else if (t.toolKind === 'api-request' && t.step) {
        this.apiTools.push({
          nodeId: t.nodeId,
          name: t.name,
          usageNote: t.usageNote?.trim() || undefined,
          step: t.step,
        })
      } else if (t.toolKind === 'node' && t.step) {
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
    for (const [k, v] of Object.entries(this.ctx.resolvedInputs)) {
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
        const listed = await listPythonScriptsInDir(box.scriptsDir)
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

      tools.save_python_script = tool({
        description: '在 Python 脚本节点所在目录中新建或更新一个 .py 脚本文件（节点锁定时禁止修改）。',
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
          const del = await deletePythonScriptInDir(box.scriptsDir, scriptName)
          if (!del.deleted) return { ok: false, error: `未找到脚本「${scriptName}」` }
          await refreshPyBox(box)
          this.emitWidgetSync(box.nodeId, 'scripts', JSON.stringify(box.scripts))
          this.pushLog(`[Python] 删除脚本「${del.name}」`)
          return { ok: true, deleted: del.name }
        },
      })

      tools.run_python_script = tool({
        description: '执行 Python 脚本节点所在目录中的指定脚本（锁定状态下仍可执行），返回 stdout / stderr / exitCode。',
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
          }).catch(() =>
            runPythonScript(found.code, {
              args,
              stdin,
              dir: box.scriptsDir,
              timeoutMs: 60_000,
            }),
          )
          this.updateLastLog(`[Python] 运行「${found.name}」(${pyRes.ok ? '成功' : '失败'})`)
          return pyRes
        },
      })
    }

    // 2.5 Ego browser skill tool
    if (this.egoSkills.length > 0) {
      const egoTimeoutMs = Math.max(...this.egoSkills.map((e) => e.timeoutMs))
      const egoNotes = this.egoSkills.map((e) => e.note).filter(Boolean).join('\n')
      const skillGuide = await getEgoSkillGuide()
      this.egoSkillGuideBlock = [
        '\n【Ego 浏览器操控规则】',
        '1. 通过 `run_ego_script` 执行 `ego-browser nodejs` ESM 脚本（支持 top-level await 和中文，直接复用本机已登录的 Ego 浏览器）。',
        '2. 整个任务尽量复用同一个 TaskSpace（记录首次返回的 spaceId，后续用 `await taskSpace(spaceId)` 续用）和同一个 Page（如 `p1`）。',
        '3. 优先用 `page.evaluate(...)` 一次性提取数据，并用 `console.log(...)` 输出结果；遇到登录/验证码拦截立即停止并说明。',
        egoNotes ? `\n【用户补充的 Ego 浏览器说明】\n${egoNotes}` : '',
        '\n=== 以下为本机实时的 ego-browser 官方技能包使用指南 ===',
        skillGuide,
      ]
        .filter(Boolean)
        .join('\n')

      let egoCount = 0
      tools.run_ego_script = tool({
        description:
          '在 `ego-browser nodejs` 运行时中执行一段 ESM JavaScript 脚本（支持 top-level await，直接操控本机已登录的 Ego 浏览器）。返回 stdout / stderr。',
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

    // 2.6 JSON Preview tool (push structured JSON directly to connected JSON 预览 node)
    if (this.jsonPreviewTools.length > 0) {
      tools.show_json_preview = tool({
        description:
          '将结构化 JSON 数据推送到已连入的「JSON 预览」节点上进行可视化表格/树形展示。data 必须是严格合法的 JSON 字符串（推荐对象数组 [...] 或包含数组字段的对象 {...}）。',
        inputSchema: z.object({
          previewName: z.string().optional().describe('JSON 预览节点名称；仅连接 1 个时可省略'),
          data: z.string().describe('严格合法的 JSON 字符串（数组或对象）'),
        }),
        execute: async ({ previewName, data }) => {
          const target =
            (previewName ? this.jsonPreviewTools.find((j) => j.name === previewName) : undefined) ??
            this.jsonPreviewTools[0]
          if (!target) return { ok: false, error: '未找到 JSON 预览节点' }
          const parsed = extractStrictJson(data)
          if (!parsed.ok) {
            return {
              ok: false,
              error: 'data 必须是严格合法的 JSON 字符串（数组 [...] 或对象 {...}），请修正后重试',
            }
          }
          this.emitWidgetSync(target.nodeId, '__PREVIEW_TEXT__', parsed.formatted)
          const itemCount = Array.isArray(parsed.value) ? parsed.value.length : undefined
          this.pushLog(
            `[JSON预览] 已推送数据到「${target.name}」${itemCount !== undefined ? `（${itemCount} 条）` : `（${parsed.formatted.length} 字符）`}`,
          )
          return {
            ok: true,
            previewName: target.name,
            ...(itemCount !== undefined ? { itemCount } : {}),
            length: parsed.formatted.length,
          }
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
            const callStep: PlanStep = {
              ...target.step,
              params: { ...target.step.params, ...(params ?? {}) },
            }
            const res = await this.ctx.runSubStep(
              callStep,
              { ...this.getForwardedInputs(target.nodeId), ...(inputs ?? {}) },
              `${this.ctx.runId}-tool`,
            )
            const txt = (res.previewText ?? res.outputs?.TEXT ?? res.outputs?.JSON ?? res.outputs?.OUT ?? '').trim()
            this.updateLastLog(`[工具] 执行「${target.name}」(完成)`)
            return { ok: true, outputs: res.outputs, text: txt.slice(0, 16_000) }
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) }
          }
        },
      })
    }

    // 5. Generic finish tool
    tools.finish = tool({
      description: this.requireJsonOutput
        ? '完成所有思考与工具调用后，调用此工具输出严格合法的纯 JSON 字符串作为最终结果并结束循环。'
        : '完成所有思考与工具调用后，调用此工具输出最终结果并结束循环。',
      inputSchema: z.object({
        result: z
          .string()
          .describe(
            this.requireJsonOutput
              ? '最终输出内容（必须是严格合法的纯 JSON 字符串，如 JSON 数组或对象）'
              : '最终输出内容',
          ),
      }),
      execute: async ({ result }) => {
        if (this.requireJsonOutput) {
          const parsed = extractStrictJson(result)
          if (!parsed.ok) {
            this.pushLog('[JSON校验] finish 输出非合法 JSON，已要求智能体修正重试…')
            return {
              done: false,
              ok: false,
              error:
                '下游已接入「JSON 预览」组件，result 必须是严格合法的纯 JSON 字符串（如 JSON 数组 [...] 或对象 {...}），当前内容无法解析为 JSON，请修正后重新调用 finish。',
            }
          }
          this.finishedResult = parsed.formatted
          this.isFinished = true
          return { done: true, ok: true }
        }
        this.finishedResult = result
        this.isFinished = true
        return { done: true }
      },
    })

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

  private describeJsonPreviewTool(j: { name: string; usageNote?: string; visualConfig: string }): string {
    const details = [
      `- JSON 预览「${j.name}」：调用 show_json_preview({ previewName: "${j.name}", data }) 可将 JSON 数据推送到该节点以表格/树形展示。`,
    ]
    if (j.usageNote) details.push(`  使用备注（请遵循）：${j.usageNote}`)
    if (j.visualConfig) {
      try {
        const cfg = JSON.parse(j.visualConfig) as {
          sourcePath?: string
          selectedFields?: string[]
          fieldLabels?: Record<string, string>
        }
        if (Array.isArray(cfg.selectedFields) && cfg.selectedFields.length > 0) {
          const cols = cfg.selectedFields.map((f) =>
            cfg.fieldLabels?.[f] ? `${f}(${cfg.fieldLabels[f]})` : f,
          )
          details.push(`  已配置表格列（建议输出包含这些字段）：${cols.join(', ')}`)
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
      const noteLine = m.usageNote ? `\n  使用备注（请遵循）：${m.usageNote}` : ''
      lines.push(
        `- 记忆「${m.name}」：已直接注入全部 ${m.items.length} 条记忆到下方（上限 ${m.maxItems || '不限'} 条，每条 ${m.maxChars || '不限'} 字，已锁定 ${lockedCnt} 条）；需要增删改时调用 add_memory / update_memory / delete_memory。${noteLine}`,
      )
    }
    for (const p of this.pyStates.values()) {
      const dir = resolvePythonScriptsDir(p.scriptsDir)
      const header = `- Python 脚本库「${p.name}」（目录：${dir}，${p.locked ? '已锁定·仅可执行' : '可新建/修改/执行'}，调用 run_python_script({ boxName: "${p.name}", scriptName, args?, stdin? })）：`
      const noteLine = p.usageNote ? `  使用备注（请遵循）：${p.usageNote}` : ''
      if (p.scripts.length === 0) {
        lines.push([header, noteLine, '  （当前目录暂无脚本）'].filter(Boolean).join('\n'))
      } else {
        const scriptLines = p.scripts.map((s) => {
          const usage = this.inspectPythonScriptUsage(s.code)
          const desc = s.description ? `：${s.description}` : ''
          const usagePart = usage ? ` [${usage}]` : ''
          return `  · ${s.name}${desc}${usagePart}`
        })
        lines.push([header, noteLine, ...scriptLines].filter(Boolean).join('\n'))
      }
    }
    for (const e of this.egoSkills) {
      const noteLine = e.usageNote ? `\n  使用备注（请遵循）：${e.usageNote}` : ''
      lines.push(
        `- Ego 技能「${e.name}」：调用 run_ego_script({ summary, code }) 操控本机已登录的 Ego 浏览器（完整 API 指南见下方）。${noteLine}`,
      )
    }
    for (const j of this.jsonPreviewTools) {
      lines.push(this.describeJsonPreviewTool(j))
    }
    for (const kb of this.kbTools) {
      const { docs, totalChunks } = listKbDocuments(kb.kbId)
      const docPreview =
        docs.length > 0
          ? docs
              .slice(0, 10)
              .map((d) => `${d.source}(${d.chunkCount}块, id=${d.id})`)
              .join(', ') + (docs.length > 10 ? ` 等共 ${docs.length} 篇` : '')
          : '暂无文档'
      const modeDesc =
        kb.embedConfig?.mode === 'api' && kb.embedConfig.model
          ? `在线向量 ${kb.embedConfig.model}`
          : '内置本地向量'
      const details = [
        `- 向量知识库「${kb.name}」（SQLite，${modeDesc}，共 ${docs.length} 篇文档 / ${totalChunks} 个分块，默认 Top-${kb.topK}，${kb.locked ? '已锁定·仅可检索' : '可检索与写入'}）`,
        kb.usageNote ? `  使用备注（请遵循）：${kb.usageNote}` : '',
        `  已存文档：${docPreview}`,
        `  调用方式：search_knowledge({ kbName: "${kb.name}", query, topK? })${kb.locked ? '' : ` / add_knowledge({ kbName: "${kb.name}", source, content })`}`,
      ].filter(Boolean)
      lines.push(details.join('\n'))
    }
    for (const a of this.apiTools) {
      lines.push(this.describeApiTool(a))
    }
    for (const nt of this.nodeTools) {
      const details = [`- 工作流节点「${nt.name}」（类型：${nt.nodeKind}）${nt.description ? `：${nt.description}` : ''}`]
      if (nt.usageNote) details.push(`  使用备注（请遵循）：${nt.usageNote}`)
      if (nt.inputPorts && nt.inputPorts.length > 0) {
        const portsStr = nt.inputPorts
          .map((p) => `${p.id}(${p.label}, ${p.type}${p.optional ? ', 可选' : ', 必填'})`)
          .join(', ')
        details.push(`  输入端口（通过 inputs 传入）：${portsStr}`)
      }
      const keyParams = Object.entries(nt.step.params)
        .filter(([k, v]) => {
          if (v === '' || v === undefined || v === null) return false
          if (/apiKey|secret|token|cookie|password|cliConfig|sessionsJson|visualConfig/i.test(k)) return false
          return String(v).length <= 120
        })
        .slice(0, 8)
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      if (keyParams.length > 0) {
        details.push(`  当前参数（可用 params 覆盖）：${keyParams.join(', ')}`)
      }
      details.push(`  调用方式：call_node_tool({ toolName: "${nt.name}", inputs?, params? })`)
      lines.push(details.join('\n'))
    }
    return lines
  }

  protected buildMemoryContextBlock(): string {
    if (this.memoryStates.size === 0) return ''
    const blocks: string[] = []
    for (const m of this.memoryStates.values()) {
      const header = `【已注入的记忆 · 「${m.name}」】（当前 ${m.items.length} / ${m.maxItems || '不限'} 条，每条上限 ${m.maxChars || '不限'} 字，${m.locked ? '节点已锁定·只读' : '可增删改未锁定条目'}）`
      const promptLine = m.writePrompt
        ? `写入提示词（新建/编辑此记忆时必须参考遵循）：${m.writePrompt}`
        : ''
      const bodyLines =
        m.items.length > 0
          ? m.items.map(
              (item, idx) =>
                `${idx + 1}. [id=${item.id} | ${item.locked ? '已锁定·只读' : '可修改'}]\n${item.content}`,
            )
          : ['（暂无记忆条目）']
      blocks.push([header, promptLine, ...bodyLines].filter(Boolean).join('\n'))
    }
    return `\n${blocks.join('\n\n')}`
  }

  protected async buildSystemPrompt(): Promise<string> {
    const inventoryLines = this.buildToolInventoryLines()
    const memoryBlock = this.buildMemoryContextBlock()
    return [
      '你是 CreateFlow 中的通用 ReAct 智能体，可以通过工具循环自主完成复杂任务。',
      this.ctx.systemPromptExtra ? `\n【系统角色与规则】\n${this.ctx.systemPromptExtra}` : '',
      inventoryLines.length > 0 ? `\n【已连入的可用工具】\n${inventoryLines.join('\n')}` : '',
      memoryBlock,
      '\n工作原则：',
      '1. 若连入了「记忆」节点，其全部记忆条目已直接注入在上方，直接参考使用即可（无需调用工具读取）；有值得长期记住的新结论时，可按需使用 add_memory / update_memory / delete_memory 维护未锁定条目（被用户锁定的条目仅可读不可修改/删除；若配置了「写入提示词」，务必严格参考其格式与要求）。',
      '2. 若连入了「Python 脚本」节点，可先 list_python_scripts 查看现有脚本，按需 run_python_script 执行；若未锁定，可自己用 save_python_script 编写或维护脚本。',
      '3. 完成任务后务必调用 finish({ result }) 输出最终结果。',
      this.requireJsonOutput ? `\n${REQUIRE_JSON_SYSTEM_RULE}` : '',
      this.egoSkillGuideBlock,
    ]
      .filter(Boolean)
      .join('\n')
  }

  protected buildUserPrompt(): string {
    return this.ctx.userPrompt
  }

  protected buildGenerateInput():
    | { prompt: string; messages?: undefined }
    | { prompt?: undefined; messages: Array<{ role: 'user' | 'assistant'; content: string }> } {
    return { prompt: this.buildUserPrompt() }
  }

  public getStepLog(): string[] {
    return [...this.stepLog]
  }

  public getWidgetPatches(): Array<{ nodeId: string; key: string; value: string }> {
    return Array.from(this.pendingWidgetPatches.values())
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
    }
    return {
      handled: true,
      outputs: {
        TEXT: finalOut,
        ...(this.requireJsonOutput ? { JSON: finalOut } : {}),
        OUT: finalOut,
        ...this.getSyncOutputs(),
      },
      previewText: [
        ...this.stepLog,
        `[完成] ReAct 共执行 ${stepCount} 步${this.requireJsonOutput ? '（已校验 JSON）' : ''}，结果已输出至下游端口`,
      ].join('\n'),
      logMessage: `智能体完成（ReAct ${stepCount} 步${this.requireJsonOutput ? ' · JSON' : ''}）`,
    }
  }

  public async execute(): Promise<ReactSubStepResult> {
    this.isFinished = false
    this.stepLog.length = 0
    const tools = await this.buildTools()
    const system = await this.buildSystemPrompt()
    const input = this.buildGenerateInput()

    this.pushLog(`[启动] ${this.startStatusText}`)

    const reactRes = await generateText({
      model: this.ctx.model,
      system,
      ...input,
      tools,
      temperature: this.temperature,
      maxOutputTokens: 4096,
      stopWhen: [stepCountIs(this.ctx.maxSteps), () => this.isFinished],
    })

    return this.buildResult(reactRes.steps.length, reactRes.text)
  }
}

// ---------------------------------------------------------------------------
// Specialized subclass: ChatAgentRunner extends ReactAgentRunner
// ---------------------------------------------------------------------------

export interface ChatTurnMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ChatAgentOptions {
  history: ChatTurnMessage[]
  summary?: string
}

/**
 * Multi-turn conversational Smart Agent (`chat-agent`), inheriting directly from `ReactAgentRunner`.
 * Every chat message triggers a full ReAct loop with access to all connected tools
 * (Memory, Python Scripts, Ego Skill, API Request, other workflow nodes).
 */
export class ChatAgentRunner extends ReactAgentRunner {
  private readonly chatOpts: ChatAgentOptions

  constructor(ctx: ReactAgentContext, chatOpts: ChatAgentOptions) {
    super(ctx)
    this.chatOpts = chatOpts
  }

  protected override get startStatusText(): string {
    return '智能体思考中…'
  }

  protected override async buildSystemPrompt(): Promise<string> {
    const base = await super.buildSystemPrompt()
    const summaryBlock = this.chatOpts.summary?.trim()
      ? `\n【历史对话压缩摘要】\n${this.chatOpts.summary.trim()}`
      : ''
    return [
      base,
      '\n【多轮对话模式】',
      '你正在与用户进行多轮交互对话。请结合上下文历史自然回复；需要查资料、读写记忆、执行 Python 或操控浏览器时主动调用已连入的工具，完成后调用 finish({ result }) 输出给用户的回复。',
      summaryBlock,
    ]
      .filter(Boolean)
      .join('\n')
  }

  protected override buildGenerateInput(): {
    messages: Array<{ role: 'user' | 'assistant'; content: string }>
  } {
    const cleanHistory = this.chatOpts.history
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
      .map((m) => ({ role: m.role, content: m.content }))
    return {
      messages: [...cleanHistory, { role: 'user', content: this.ctx.userPrompt }],
    }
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

  // Keep latest 4 messages (2 turns) verbatim when there are > 4 messages; otherwise compress all.
  const keepCount = valid.length > 4 ? 4 : 0
  const toCompress = keepCount > 0 ? valid.slice(0, valid.length - keepCount) : valid
  const keptMessages = keepCount > 0 ? valid.slice(valid.length - keepCount) : []

  const transcript = toCompress
    .map((m) => `${m.role === 'user' ? '用户' : '智能体'}：${m.content}`)
    .join('\n\n')

  const promptParts = [
    opts.previousSummary?.trim() ? `【已有历史摘要】\n${opts.previousSummary.trim()}` : '',
    `【待压缩的对话记录（共 ${toCompress.length} 条）】\n${transcript}`,
    '请将以上对话压缩为一份精炼、结构化的中文 Markdown 摘要（保留关键目标、已达成的结论、重要参数/文件路径、未完成事项与用户偏好，去除寒暄与冗余过程，控制在 600 字以内）。',
  ].filter(Boolean)

  const res = await generateText({
    model: opts.model,
    system: '你是专业的对话上下文压缩助手，擅长提炼关键信息并保持准确无遗漏。',
    prompt: promptParts.join('\n\n'),
    temperature: 0.2,
    maxOutputTokens: 1200,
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
