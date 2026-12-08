import { z } from 'zod'
import type { PlanStep } from '../../../src/types/plan'
import { piTool as tool, type PiToolDef as Tool } from '../piRuntime'
import { extractStrictJson, type AgentToolHost } from '../types'
import {
  broadcastLivePatches,
  isNodeTaskRunning,
  markNodeTaskRunning,
  unmarkNodeTaskRunning,
} from '../livePatchBus'
import { deliverChildReportToParent } from '../helpers/chatHelper'

interface BackgroundSubtaskResult {
  ok: boolean
  outputs?: Record<string, string>
  imageUrl?: string
  imageUrls?: string[]
  audioUrl?: string
  text?: string
  error?: string
}

interface BackgroundSubtaskRecord {
  taskId: string
  ownerNodeId: string
  toolName: string
  nodeId: string
  status: 'running' | 'done' | 'error'
  startedAt: number
  finishedAt?: number
  result?: BackgroundSubtaskResult
  promise: Promise<BackgroundSubtaskResult>
}

// 按父智能体节点 ID 持久化后台子任务记录（支持同轮并行汇合，也支持多轮对话跨轮查询/等待）
const backgroundSubtasksByOwner = new Map<string, Map<string, BackgroundSubtaskRecord>>()

function getOwnerBgTasks(ownerNodeId: string): Map<string, BackgroundSubtaskRecord> {
  let map = backgroundSubtasksByOwner.get(ownerNodeId)
  if (!map) {
    map = new Map()
    backgroundSubtasksByOwner.set(ownerNodeId, map)
  }
  // 清理超过 2 小时的已完成旧记录，避免内存堆积
  const cutoff = Date.now() - 2 * 60 * 60 * 1000
  for (const [id, rec] of map.entries()) {
    if (rec.status !== 'running' && (rec.finishedAt ?? rec.startedAt) < cutoff) {
      map.delete(id)
    }
  }
  return map
}

export function registerWorkflowTools(host: AgentToolHost, tools: Record<string, Tool>) {
  // 2.6 JSON Preview tools (push structured JSON data & configure table columns)
  if (host.jsonPreviewTools.length > 0) {
    const resolveJsonPreview = (previewName?: string) =>
      (previewName ? host.jsonPreviewTools.find((j) => j.name === previewName) : undefined) ??
      host.jsonPreviewTools[0]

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

    const hasWritableJsonPreview = host.jsonPreviewTools.some((j) => !j.readOnly)
    const hasManageableJsonPreview = host.jsonPreviewTools.some((j) => !j.readOnly && j.canManage)

    if (hasManageableJsonPreview) {
      tools.show_json_preview = tool({
        description:
          '将结构化 JSON 数据全量覆写推送到已开启「管理」权限的「JSON 预览」节点进行可视化表格/树形展示。data 必须是严格合法的 JSON 字符串（推荐对象数组 [...] 或包含数组字段的对象 {...}）；若该节点未锁定，也可通过 visualConfig 一并配置表格列字段。',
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
          if (target.readOnly) {
            return { ok: false, error: `JSON 预览「${target.name}」已设为只读，仅可读取不可修改` }
          }
          if (!target.canManage) {
            return { ok: false, error: `JSON 预览「${target.name}」未开启「管理」权限，当前仅允许预览和新增记录（请使用 add_json_preview_items）` }
          }
        const parsed = extractStrictJson(data)
        if (!parsed.ok) {
          return {
            ok: false,
            error: 'data 必须是严格合法的 JSON 字符串（数组 [...] 或对象 {...}），请修正后重试',
          }
        }
        target.content = parsed.formatted
        host.emitWidgetSync(target.nodeId, '__PREVIEW_TEXT__', parsed.formatted)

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
            host.emitWidgetSync(target.nodeId, 'visualConfig', serialized)
            configUpdated = true
          }
        }

        const itemCount = Array.isArray(parsed.value) ? parsed.value.length : undefined
        host.pushLog(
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
        if (target.readOnly) {
          return { ok: false, error: `JSON 预览「${target.name}」已设为只读，仅可读取不可修改` }
        }
        if (!target.canManage) {
          return { ok: false, error: `JSON 预览「${target.name}」未开启「管理」权限，无法修改表格配置` }
        }
        if (target.locked) {
          return {
            ok: false,
            error: `「${target.name}」的表格配置已锁定，无法修改表格字段或配置；如需展示数据请直接调用 show_json_preview 推送 JSON 数据。`,
          }
        }
        const { serialized, merged } = applyVisualConfigPatch(target.visualConfig, patch)
        target.visualConfig = serialized
        host.emitWidgetSync(target.nodeId, 'visualConfig', serialized)
        const fieldCount = Array.isArray(merged.selectedFields) ? merged.selectedFields.length : undefined
        host.pushLog(
          `[JSON预览] 已更新「${target.name}」表格配置${fieldCount !== undefined ? `（${fieldCount} 列）` : ''}`,
        )
        return {
          ok: true,
          previewName: target.name,
          visualConfig: merged,
        }
      },
    })
    }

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
      host.emitWidgetSync(target.nodeId, '__PREVIEW_TEXT__', formatted)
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

    if (hasWritableJsonPreview) {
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
          if (target.readOnly) {
            return { ok: false, error: `JSON 预览「${target.name}」已设为只读，仅可读取不可修改` }
          }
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
        host.pushLog(`[JSON预览] 向「${target.name}」新增 ${toAdd.length} 条记录（共 ${next.length} 条）`)
        return { ok: true, previewName: target.name, added: toAdd.length, total: next.length }
      },
    })
    }

    if (hasManageableJsonPreview) {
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
        if (target.readOnly) {
          return { ok: false, error: `JSON 预览「${target.name}」已设为只读，仅可读取不可修改` }
        }
        if (!target.canManage) {
          return { ok: false, error: `JSON 预览「${target.name}」未开启「管理」权限，当前仅允许预览和新增记录` }
        }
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
        host.pushLog(`[JSON预览] 已修改「${target.name}」第 #${hitIdx + 1} 条记录`)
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
        if (target.readOnly) {
          return { ok: false, error: `JSON 预览「${target.name}」已设为只读，仅可读取不可修改` }
        }
        if (!target.canManage) {
          return { ok: false, error: `JSON 预览「${target.name}」未开启「管理」权限，当前仅允许预览和新增记录` }
        }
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
        host.pushLog(`[JSON预览] 已从「${target.name}」删除 ${deleted} 条记录（剩余 ${next.length} 条）`)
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
        if (target.readOnly) {
          return { ok: false, error: `JSON 预览「${target.name}」已设为只读，仅可读取不可修改` }
        }
        if (!target.canManage) {
          return { ok: false, error: `JSON 预览「${target.name}」未开启「管理」权限，禁止清空数据` }
        }
        const { setList } = getArrayContainer(target)
        saveJsonContainer(target, setList([]))
        host.pushLog(`[JSON预览] 已清空「${target.name}」数据`)
        return { ok: true, previewName: target.name, total: 0 }
      },
    })
    }
  }


  // 3. Connected API Request tools
  if (host.apiTools.length > 0) {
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
        const target = (toolName ? host.apiTools.find((t) => t.name === toolName) : undefined) ?? host.apiTools[0]
        if (!target) return { ok: false, error: '未找到指定 API 节点' }
        const callStep = host.buildApiCallStep(target.step, queryOverrides, bodyPatch)
        host.pushLog(`[API] 调用「${target.name}」…`)
        try {
          const res = await host.ctx.runSubStep(
            callStep,
            { ...host.getForwardedInputs(target.nodeId), ...(vars ?? {}) },
            `${host.ctx.runId}-api`,
          )
          const txt = (res.previewText ?? res.outputs?.JSON ?? res.outputs?.TEXT ?? '').trim()
          host.updateLastLog(`[API] 调用「${target.name}」(完成，${txt.length} 字符)`)
          return { ok: true, response: txt.slice(0, 16_000) }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    })
  }


  const AGENT_BASED_KINDS = new Set([
    'agent',
    'chat-agent',
    'data-filter',
    'api-filter',
    'video-download',
    'storyboard',
    'canvas-storyboard',
  ])
  const isAgentBasedKind = (kind: string) => AGENT_BASED_KINDS.has(kind) || kind.startsWith('publish-')
  const isCurrentChildAgent = host.ctx.step.params?.__subAgentRole === 'child'

  const parseCachedStepInputs = (step: PlanStep): Record<string, string> => {
    const raw = step.params?.__cachedInputsJson
    if (typeof raw !== 'string' || !raw.trim()) return {}
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, string> = {}
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string' && v.trim()) out[k] = v
        }
        return out
      }
    } catch {
      /* ignore */
    }
    return {}
  }

  // 4a. Peer-to-peer messaging tool for agents connected via `tools` ↔ `tools`
  const peerAgentTools = isCurrentChildAgent
    ? []
    : host.nodeTools.filter((t) => t.agentRelation === 'peer')
  if (peerAgentTools.length > 0) {
    tools.send_agent_message = tool({
      description:
        '向通过顶部「工具」口互联的平级智能体发送消息并等待其回复（双方可相互发送消息协同完成任务）。',
      inputSchema: z.object({
        agentName: z.string().describe('目标互联智能体名称'),
        message: z.string().describe('要发送给对方的消息内容或协作请求'),
      }),
      execute: async ({ agentName, message }) => {
        const target = peerAgentTools.find((t) => t.name === agentName) ?? peerAgentTools[0]
        if (!target) return { ok: false, error: `未找到互联智能体「${agentName}」` }
        const currentDepth = Number(host.ctx.step.params?.__subAgentDepth ?? 0) || 0
        if (currentDepth >= 5) {
          return { ok: false, error: '智能体间消息往返超过最大深度（5 层），已中止以防死循环' }
        }
        const senderName = host.ctx.step.title || host.ctx.step.id
        host.pushLog(`[消息] 向互联智能体「${target.name}」发送消息…`)
        markNodeTaskRunning(target.nodeId)
        host.emitWidgetSync(target.nodeId, '__BG_RUNNING__', '1')
        host.emitWidgetSync(target.nodeId, '__NODE_STATE__', 'running')
        host.emitWidgetSync(target.nodeId, '__NODE_LOG__', `[收到消息] 来自「${senderName}」：${message.slice(0, 120)}`)
        try {
          const forwarded = { ...parseCachedStepInputs(target.step), ...host.getForwardedInputs(target.nodeId) }
          const callStep: PlanStep = {
            ...target.step,
            params: {
              ...target.step.params,
              __subAgentDepth: currentDepth + 1,
              __peerSenderName: senderName,
            },
          }
          const promptKey = target.inputPorts?.find((p) => p.type !== 'TOOL' && p.type !== 'CONFIG')?.id ?? 'prompt'
          const res = await host.ctx.runSubStep(
            callStep,
            {
              ...forwarded,
              [promptKey]: `[来自互联智能体「${senderName}」的消息]\n\n${message}`,
            },
            `${host.ctx.runId}-peer`,
            (fullText) => {
              broadcastLivePatches([{ nodeId: target.nodeId, key: '__NODE_LOG__', value: fullText }])
              host.emitWidgetSync(target.nodeId, '__NODE_LOG__', fullText)
            },
          )
          if (res.previewText) {
            broadcastLivePatches([{ nodeId: target.nodeId, key: '__NODE_LOG__', value: res.previewText }])
            host.emitWidgetSync(target.nodeId, '__NODE_LOG__', res.previewText)
          }
          unmarkNodeTaskRunning(target.nodeId, 'done')
          if (!isNodeTaskRunning(target.nodeId)) {
            host.emitWidgetSync(target.nodeId, '__BG_RUNNING__', '0')
            host.emitWidgetSync(target.nodeId, '__NODE_STATE__', 'done')
          }
          const reply = (res.outputs?.TEXT ?? res.outputs?.OUT ?? res.outputs?.JSON ?? res.previewText ?? '').trim()
          host.updateLastLog(`[消息] 收到「${target.name}」回复（${reply.length} 字）`)
          return {
            ok: true,
            from: target.name,
            reply: reply.slice(0, 16_000),
            outputs: res.outputs,
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          unmarkNodeTaskRunning(target.nodeId, 'error', msg)
          if (!isNodeTaskRunning(target.nodeId)) {
            host.emitWidgetSync(target.nodeId, '__BG_RUNNING__', '0')
            host.emitWidgetSync(target.nodeId, '__NODE_ERROR__', msg)
          }
          host.updateLastLog(`[消息] 向「${target.name}」发消息失败：${msg}`)
          return { ok: false, error: msg }
        }
      },
    })
  }

  // 4. Any other connected runnable workflow nodes (including child sub-agents via `父节点` → `工具`)
  const callableNodeTools = host.nodeTools.filter((t) => t.agentRelation !== 'peer')
  if (callableNodeTools.length > 0) {
    const ownerId = host.ctx.step.id || 'default'
    const bgMap = getOwnerBgTasks(ownerId)

    const formatDispatchedSummary = (inputs?: Record<string, string>): string => {
      if (!inputs) return ''
      if (typeof inputs.prompt === 'string' && inputs.prompt.trim()) {
        return inputs.prompt.trim()
      }
      const pairs = Object.entries(inputs)
        .filter(([, v]) => typeof v === 'string' && v.trim())
        .map(([k, v]) => `${k}: ${v.trim()}`)
      return pairs.join('\n')
    }

    const runNodeTask = async (
      target: (typeof callableNodeTools)[number],
      isSubAgent: boolean,
      currentDepth: number,
      inputs: Record<string, string> | undefined,
      params: Record<string, string | number | boolean> | undefined,
      isBackground: boolean,
      taskId?: string,
    ): Promise<BackgroundSubtaskResult> => {
      const safeEmit = (nodeId: string, key: string, value: string) => {
        broadcastLivePatches([{ nodeId, key, value }])
        try {
          host.emitWidgetSync(nodeId, key, value)
        } catch {
          /* ignore if parent stream already closed */
        }
      }
      const safeLog = (line: string, updateLast = false) => {
        try {
          if (updateLast) host.updateLastLog(line)
          else host.pushLog(line)
        } catch {
          /* ignore if parent stream already closed */
        }
      }

      const dispatchedText = formatDispatchedSummary(inputs)
      const dispatchedPreview = dispatchedText
        ? dispatchedText.length > 260
          ? `${dispatchedText.slice(0, 260)}…`
          : dispatchedText
        : ''

      const trackRunning = isSubAgent || isBackground
      if (trackRunning) {
        markNodeTaskRunning(target.nodeId)
        try {
          host.emitWidgetSync(target.nodeId, '__BG_RUNNING__', '1')
          host.emitWidgetSync(target.nodeId, '__NODE_STATE__', 'running')
        } catch {
          /* ignore */
        }
        safeEmit(
          target.nodeId,
          '__NODE_LOG__',
          `[启动] 收到父节点「${host.ctx.step.title}」${isBackground ? '后台' : ''}委派任务${dispatchedPreview ? `：\n${dispatchedPreview}` : '…'}`,
        )
      }
      try {
        const forwarded = { ...parseCachedStepInputs(target.step), ...host.getForwardedInputs(target.nodeId) }
        const extraParams: Record<string, string | number | boolean> = { ...(params ?? {}) }
        if (isSubAgent) {
          extraParams.__subAgentDepth = currentDepth + 1
          extraParams.__subAgentRole = 'child'
          extraParams.__parentAgentName = host.ctx.step.title || host.ctx.step.id
          const parentSid = String(host.ctx.step.params?.__activeSessionId ?? '').trim()
          if (parentSid) {
            extraParams.__parentSessionId = parentSid
          }
        }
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
        const res = await host.ctx.runSubStep(
          callStep,
          { ...forwarded, ...(inputs ?? {}) },
          `${host.ctx.runId}-${isBackground ? `bg-${taskId}` : 'tool'}`,
          trackRunning
            ? (fullText) => safeEmit(target.nodeId, '__NODE_LOG__', fullText)
            : undefined,
        )
        if (trackRunning) {
          if (res.previewText) {
            safeEmit(target.nodeId, '__NODE_LOG__', res.previewText)
          }
          unmarkNodeTaskRunning(target.nodeId, 'done')
          if (!isNodeTaskRunning(target.nodeId)) {
            try {
              host.emitWidgetSync(target.nodeId, '__BG_RUNNING__', '0')
              host.emitWidgetSync(target.nodeId, '__NODE_STATE__', 'done')
            } catch {
              /* ignore */
            }
          }
        }
        const txt = (
          isSubAgent
            ? (res.outputs?.TEXT ?? res.outputs?.OUT ?? res.previewText ?? '')
            : (res.previewText ?? res.outputs?.TEXT ?? res.outputs?.JSON ?? res.outputs?.OUT ?? '')
        ).trim()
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
          if (!host.generatedImageUrls.includes(u)) {
            host.generatedImageUrls.push(u)
          }
        }
        if (isBackground) {
          safeLog(`[后台子任务] 「${target.name}」(${taskId}) 执行完成`)
        } else {
          safeLog(`[工具] 执行「${target.name}」(完成)`, true)
        }
        return {
          ok: true,
          outputs: res.outputs,
          ...(imageUrl ? { imageUrl } : {}),
          ...(imageUrls.length > 1 ? { imageUrls } : {}),
          ...(audioUrl ? { audioUrl } : {}),
          text: txt.slice(0, 16_000),
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (trackRunning) {
          unmarkNodeTaskRunning(target.nodeId, 'error', msg)
          if (!isNodeTaskRunning(target.nodeId)) {
            try {
              host.emitWidgetSync(target.nodeId, '__BG_RUNNING__', '0')
              host.emitWidgetSync(target.nodeId, '__NODE_ERROR__', msg)
            } catch {
              /* ignore */
            }
          }
        }
        if (isBackground) {
          safeLog(`[后台子任务] 「${target.name}」(${taskId}) 失败：${msg}`)
        }
        return { ok: false, error: msg }
      }
    }

    tools.call_node_tool = tool({
      description:
        '调用已连入智能体的子智能体（通过「父节点」口挂入，完成后仅向你汇报结果）或其他工作流节点（如搜索作品、发布作品、文生图等）。支持同步等待（background=false，默认）或挂入后台异步执行（background=true，立即返回 taskId，稍后可用 get_background_task / wait_background_tasks 查看或等待结果）。',
      inputSchema: z.object({
        toolName: z.string().describe('要调用的节点名称'),
        inputs: z.record(z.string(), z.string()).optional().describe('传给该节点的输入端口键值对'),
        params: z
          .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
          .optional()
          .describe('可选：覆盖该节点的配置参数'),
        background: z
          .boolean()
          .optional()
          .describe('是否挂入后台异步执行：false(默认)=等待子任务完成并返回结果；true=立即返回 taskId 挂后台执行，你可继续处理其他事务或稍后汇合结果'),
      }),
      execute: async ({ toolName, inputs, params, background }) => {
        const target = callableNodeTools.find((t) => t.name === toolName) ?? callableNodeTools[0]
        if (!target) return { ok: false, error: `未找到节点工具「${toolName}」` }
        const isSubAgent = target.agentRelation === 'child' || isAgentBasedKind(target.nodeKind)
        const currentDepth = Number(host.ctx.step.params?.__subAgentDepth ?? 0) || 0
        if (isSubAgent && currentDepth >= 5) {
          return { ok: false, error: '子智能体嵌套调用超过最大深度（5 层），已中止以防死循环' }
        }

        const dispatchedSummary = formatDispatchedSummary(inputs)
        const logSnippet = dispatchedSummary
          ? dispatchedSummary.length > 200
            ? `${dispatchedSummary.slice(0, 200)}…`
            : dispatchedSummary
          : ''

        if (background === true) {
          const taskId = `bg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          host.pushLog(
            `${isSubAgent ? '[后台子任务]' : '[后台任务]'} 委派给「${target.name}」(${taskId})${logSnippet ? `：${logSnippet}` : ''}`,
          )
          const rec: BackgroundSubtaskRecord = {
            taskId,
            ownerNodeId: ownerId,
            toolName: target.name,
            nodeId: target.nodeId,
            status: 'running',
            startedAt: Date.now(),
            promise: Promise.resolve({ ok: true }),
          }
          const parentSid = String(host.ctx.step.params?.__activeSessionId ?? '').trim()
          rec.promise = runNodeTask(target, isSubAgent, currentDepth, inputs, params, true, taskId).then((res) => {
            rec.status = res.ok ? 'done' : 'error'
            rec.finishedAt = Date.now()
            rec.result = res
            // 后台子智能体完成后，以「给父节点发消息」的方式把完成汇报写入父节点聊天记录并唤醒父节点
            if (isSubAgent && ownerId && ownerId !== 'default') {
              deliverChildReportToParent({
                parentNodeId: ownerId,
                parentSessionId: parentSid || undefined,
                childName: target.name,
                reportText: res.ok ? (res.text || '（已完成）') : (res.error || '执行失败'),
                ok: res.ok,
              })
            }
            return res
          })
          bgMap.set(taskId, rec)
          return {
            ok: true,
            background: true,
            taskId,
            toolName: target.name,
            status: 'running',
            ...(dispatchedSummary ? { dispatchedContent: dispatchedSummary } : {}),
            hint: '已挂入后台执行；你可以继续其他操作、直接回复用户（请说明已派发给该子智能体的任务内容），或稍后调用 get_background_task / wait_background_tasks 查询与等待结果。',
          }
        }

        host.pushLog(
          `${isSubAgent ? '[子智能体]' : '[工具]'} 委派给「${target.name}」${logSnippet ? `：${logSnippet}` : '…'}`,
        )
        const res = await runNodeTask(target, isSubAgent, currentDepth, inputs, params, false)
        if (!res.ok) return { ok: false, error: res.error }
        return {
          ok: true,
          outputs: res.outputs,
          ...(res.imageUrl ? { imageUrl: res.imageUrl, previewHint: `请在回复中使用 ![生成图片](${res.imageUrl}) 直接展示给用户预览` } : {}),
          ...(res.imageUrls && res.imageUrls.length > 1 ? { imageUrls: res.imageUrls } : {}),
          ...(res.audioUrl ? { audioUrl: res.audioUrl } : {}),
          text: res.text ?? '',
        }
      },
    })

    tools.get_background_task = tool({
      description:
        '非阻塞查询挂在后台执行的子任务状态与结果；不传 taskId 时列出当前节点所有后台子任务概览。',
      inputSchema: z.object({
        taskId: z.string().optional().describe('可选：指定要查询的后台任务 taskId；省略则返回全部后台任务列表'),
      }),
      execute: async ({ taskId }) => {
        if (taskId) {
          const rec = bgMap.get(taskId)
          if (!rec) return { ok: false, error: `未找到后台任务「${taskId}」` }
          const elapsedSec = Math.round(((rec.finishedAt ?? Date.now()) - rec.startedAt) / 100) / 10
          return {
            ok: true,
            taskId: rec.taskId,
            toolName: rec.toolName,
            status: rec.status,
            elapsedSec,
            ...(rec.result ? { result: rec.result } : {}),
          }
        }
        const tasks = Array.from(bgMap.values()).map((rec) => ({
          taskId: rec.taskId,
          toolName: rec.toolName,
          status: rec.status,
          elapsedSec: Math.round(((rec.finishedAt ?? Date.now()) - rec.startedAt) / 100) / 10,
          ...(rec.result?.error ? { error: rec.result.error } : {}),
          ...(rec.result?.text ? { preview: rec.result.text.slice(0, 300) } : {}),
        }))
        return { ok: true, count: tasks.length, tasks }
      },
    })

    tools.wait_background_tasks = tool({
      description:
        '等待一个或多个挂在后台的子任务完成并收集它们的完整结果；不传 taskIds 时等待当前所有运行中的后台子任务。',
      inputSchema: z.object({
        taskIds: z.array(z.string()).optional().describe('可选：要等待的后台任务 taskId 列表；省略则等待所有运行中的后台任务'),
        timeoutSec: z
          .number()
          .min(1)
          .max(600)
          .optional()
          .describe('可选：最长等待秒数（默认等待至全部完成）'),
      }),
      execute: async ({ taskIds, timeoutSec }) => {
        const targets = taskIds?.length
          ? taskIds.map((id) => bgMap.get(id)).filter((r): r is BackgroundSubtaskRecord => Boolean(r))
          : Array.from(bgMap.values()).filter((r) => r.status === 'running')
        if (targets.length === 0) {
          return { ok: true, count: 0, results: [], message: '当前没有需要等待的后台子任务' }
        }
        host.pushLog(`[后台子任务] 等待 ${targets.length} 个后台任务完成…`)
        const allPromise = Promise.all(targets.map((r) => r.promise))
        if (timeoutSec && timeoutSec > 0) {
          await Promise.race([
            allPromise,
            new Promise((resolve) => setTimeout(resolve, timeoutSec * 1000)),
          ])
        } else {
          await allPromise
        }
        const results = targets.map((rec) => ({
          taskId: rec.taskId,
          toolName: rec.toolName,
          status: rec.status,
          elapsedSec: Math.round(((rec.finishedAt ?? Date.now()) - rec.startedAt) / 100) / 10,
          ...(rec.result ?? {}),
        }))
        const doneCount = results.filter((r) => r.status !== 'running').length
        host.updateLastLog(`[后台子任务] 等待结束：已完成 ${doneCount}/${results.length}`)
        return { ok: true, count: results.length, completedCount: doneCount, results }
      },
    })

    // 4b. Concurrent batch image generation tool when a `text-to-image` node is connected
    const imageNodeTools = host.nodeTools.filter((t) => t.nodeKind === 'text-to-image')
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

          const baseForwarded = { ...host.getForwardedInputs(target.nodeId) }
          const baseExtraParams: Record<string, string | number | boolean> = {}
          if (baseForwarded.prompt?.trim()) {
            const existingBase = String(target.step.params?.basePrompt ?? '').trim()
            const fwd = baseForwarded.prompt.trim()
            baseExtraParams.basePrompt =
              existingBase && !existingBase.includes(fwd) ? `${existingBase}\n${fwd}` : existingBase || fwd
            delete baseForwarded.prompt
          }

          host.pushLog(`[并发生图] 启动 ${tasks.length} 张（并发 ${workerCount}）…`)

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
                  const res = await host.ctx.runSubStep(
                    callStep,
                    itemInputs,
                    `${host.ctx.runId}-img-${idx + 1}`,
                  )
                  const imageUrl = res.outputs?.IMAGE || res.previewUrl || undefined
                  if (imageUrl && !host.generatedImageUrls.includes(imageUrl)) {
                    host.generatedImageUrls.push(imageUrl)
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
                  host.updateLastLog(
                    `[并发生图] 进度 ${completed}/${tasks.length}（并发 ${workerCount}）…`,
                  )
                }
              }
            }),
          )

          const succeeded = results.filter((r) => r?.ok).length
          const failed = tasks.length - succeeded
          host.updateLastLog(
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

}
