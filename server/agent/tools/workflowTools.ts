import { z } from 'zod'
import type { PlanStep } from '../../../src/types/plan'
import {
  formatFormFieldsHint,
  getValidFormFields,
  parseOutputFormConfig,
  renderMessageTemplate,
  validateFormOptionFields,
  validateRequiredFormFields,
} from '../../../src/types/formTool'
import { isPublishNodeKind } from '../../../src/data/publishPlatforms'
import { parseCardListData } from '../../../src/utils/cardListSchema'
import { extractSchemaCards, parseDirectorTimeline } from '../../../src/utils/directorTimeline'
import { exportCardsAsImages, exportCardsAsVideos } from '../../runners/cardExportRunner'
import { registerDirectorTimelineTools } from './directorTimelineTools'
import { artifactUriFor, extractArtifactId, normalizeArtifactRefsInJson } from '../../storage/artifactStore'
import { piTool as tool, type PiToolDef as Tool } from '../piRuntime'
import {
  dedupeJsonValueByUniqueKeys,
  extractStrictJson,
  mergeArraysWithUniqueKeys,
  parseVisualConfigUniqueKeys,
  type AgentToolHost,
} from '../types'
import {
  recordGoalDispatch,
  updateGoalTreeNode,
} from '../goalTaskTree'
import {
  broadcastLivePatches,
  getLiveNodeOutput,
  hasLiveEventClients,
  isNodeTaskRunning,
  markNodeTaskRunning,
  unmarkNodeTaskRunning,
} from '../livePatchBus'
import {
  deliverChildReportToParent,
  getGlobalCancelEpoch,
  getNodeCancelEpoch,
} from '../helpers/chatHelper'

interface NodeTaskResult {
  ok: boolean
  outputs?: Record<string, string>
  imageUrl?: string
  imageUrls?: string[]
  audioUrl?: string
  text?: string
  error?: string
}

export function registerWorkflowTools(host: AgentToolHost, tools: Record<string, Tool>) {
  // 2.6 JSON Preview tools (push structured JSON data & configure table columns)
  if (host.jsonPreviewTools.length > 0) {
    const resolveJsonPreview = (previewName?: string) =>
      (previewName ? host.jsonPreviewTools.find((j) => j.name === previewName) : undefined) ??
      host.jsonPreviewTools[0]

    const visualFieldModeEnum = z.enum(['auto', 'resource', 'image', 'markdown', 'text', 'link', 'video', 'audio', 'tags'])
    const visualConfigPatchSchema = z.object({
      sourcePath: z.string().optional().describe('数据源路径：根数组为 ""，嵌套数组如 "data.items"'),
      selectedFields: z.array(z.string()).optional().describe('要显示的表格列字段路径列表（按列顺序）'),
      fieldLabels: z.record(z.string(), z.string()).optional().describe('字段路径到中文/自定义列标题的映射'),
      fieldModes: z
        .record(z.string(), visualFieldModeEnum)
        .optional()
        .describe('字段渲染方式：auto/resource/image/markdown/text/link/video/audio/tags'),
      alignX: z.enum(['left', 'center', 'right']).optional().describe('水平对齐方式'),
      alignY: z.enum(['top', 'middle', 'bottom']).optional().describe('垂直对齐方式'),
      uniqueKeys: z.array(z.string()).optional().describe('可选：唯一键字段列表（支持单字段或多字段联合去重）'),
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
      if (patch.uniqueKeys !== undefined) {
        base.uniqueKeys = Array.from(
          new Set(patch.uniqueKeys.map((k) => k.trim()).filter(Boolean)),
        )
      }

      return { serialized: JSON.stringify(base), merged: base }
    }

    const hasWritableJsonPreview = host.jsonPreviewTools.some((j) => !j.readOnly)
    const hasManageableJsonPreview = host.jsonPreviewTools.some((j) => !j.readOnly && j.canManage)

    // 校验已锁定字段的 JSON 预览：禁止写入/新增未在 selectedFields 中定义的新字段
    const validateLockedFields = (
      target: { name: string; locked: boolean; visualConfig: string },
      records: unknown[],
    ): string | null => {
      if (!target.locked || !target.visualConfig.trim()) return null
      try {
        const cfg = JSON.parse(target.visualConfig) as {
          selectedFields?: unknown
          fieldLabels?: Record<string, string>
        }
        if (!Array.isArray(cfg.selectedFields) || cfg.selectedFields.length === 0) return null
        const lockedFields = cfg.selectedFields
          .map((f) => (typeof f === 'string' ? f.trim() : ''))
          .filter(Boolean)
        if (lockedFields.length === 0) return null
        const allowedTopKeys = new Set(lockedFields.map((f) => f.split('.')[0]))
        const extraKeys = new Set<string>()
        for (const item of records) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue
          for (const k of Object.keys(item as Record<string, unknown>)) {
            if (!allowedTopKeys.has(k)) extraKeys.add(k)
          }
        }
        if (extraKeys.size > 0) {
          const allowedDesc = lockedFields
            .map((f) => {
              const label = cfg.fieldLabels?.[f]?.trim()
              return label ? `${f}(${label})` : f
            })
            .join('、')
          return `JSON 预览「${target.name}」已锁定字段，禁止添加新字段（检测到未允许字段：${Array.from(extraKeys).join('、')}）。请严格只使用已锁定的字段：${allowedDesc}`
        }
      } catch {
        /* ignore malformed visualConfig */
      }
      return null
    }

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
        const checkItems = Array.isArray(parsed.value)
          ? parsed.value
          : parsed.value && typeof parsed.value === 'object'
            ? Object.values(parsed.value as Record<string, unknown>).find((v) => Array.isArray(v))
            : undefined
        if (Array.isArray(checkItems)) {
          const lockErr = validateLockedFields(target, checkItems)
          if (lockErr) return { ok: false, error: lockErr }
        }
        const effectiveVisualCfg =
          !target.locked && visualConfig && Object.keys(visualConfig).length > 0
            ? applyVisualConfigPatch(target.visualConfig, visualConfig).serialized
            : target.visualConfig
        const { uniqueKeys, sourcePath } = parseVisualConfigUniqueKeys(effectiveVisualCfg)
        const deduped = dedupeJsonValueByUniqueKeys(parsed.value, uniqueKeys, sourcePath)
        const normalizedValue = normalizeArtifactRefsInJson(deduped.value)
        const finalFormatted = JSON.stringify(normalizedValue, null, 2)
        target.content = finalFormatted
        host.emitWidgetSync(target.nodeId, '__PREVIEW_TEXT__', finalFormatted)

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
    const getArrayContainer = (target: { nodeId: string; content: string; visualConfig: string }) => {
      // 多子智能体并发读写同一个 JSON 预览节点时，仅同步本轮快照之后（updatedAt > snapshotAt）的新实时写入，避免旧轮次缓存覆盖当前画布最新数据
      const liveLatest = getLiveNodeOutput(target.nodeId, undefined, host.snapshotAt)
      if (typeof liveLatest === 'string') {
        target.content = liveLatest
      }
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
      const normalized = normalizeArtifactRefsInJson(nextRoot)
      const formatted = JSON.stringify(normalized, null, 2)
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
        const lockErr = validateLockedFields(target, toAdd)
        if (lockErr) return { ok: false, error: lockErr }

        const { list, setList } = getArrayContainer(target)
        const { uniqueKeys } = parseVisualConfigUniqueKeys(target.visualConfig)
        let next: unknown[]
        let addedCount = toAdd.length
        let skippedCount = 0
        if (uniqueKeys.length > 0) {
          const merged = mergeArraysWithUniqueKeys(list, toAdd, uniqueKeys)
          next = merged.items
          addedCount = merged.added
          skippedCount = merged.skipped
        } else {
          next = [...list]
          if (insertAt !== undefined) {
            const pos = Math.max(0, Math.min(next.length, insertAt - 1))
            next.splice(pos, 0, ...toAdd)
          } else {
            next.push(...toAdd)
          }
        }
        saveJsonContainer(target, setList(next))
        host.pushLog(
          `[JSON预览] 向「${target.name}」新增 ${addedCount} 条记录${skippedCount > 0 ? `（按唯一键去重跳过 ${skippedCount} 条）` : ''}（共 ${next.length} 条）`,
        )
        return {
          ok: true,
          previewName: target.name,
          added: addedCount,
          ...(skippedCount > 0 ? { skipped: skippedCount } : {}),
          total: next.length,
        }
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
        const lockErr = validateLockedFields(target, [patchObj])
        if (lockErr) return { ok: false, error: lockErr }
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
    'goal-agent',
    'quality-judge',
    'data-filter',
    'prompt-tuner',
    'api-filter',
    'video-download',
    'storyboard',
    'canvas-storyboard',
  ])
  const isAgentBasedKind = (kind: string) => AGENT_BASED_KINDS.has(kind) || kind.startsWith('publish-')
  const isCurrentChildAgent = host.ctx.step.params?.__subAgentRole === 'child'

  const parseCachedStepInputs = (step: PlanStep): Record<string, string> => {
    const out: Record<string, string> = {}
    const raw = step.params?.__cachedInputsJson
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof v === 'string' && v.trim()) out[k] = v
          }
        }
      } catch {
        /* ignore */
      }
    }
    // 优先使用同会话内通过实时事件刚写入上游节点的最新输出（如临时素材预览刚被素材抓取写入新记录），避免读到旧快照
    const srcRaw = step.params?.__upstreamPortSourcesJson
    if (typeof srcRaw === 'string' && srcRaw.trim()) {
      try {
        const srcMap = JSON.parse(srcRaw) as Record<string, Array<{ nodeId?: string; outKey?: string }>>
        if (srcMap && typeof srcMap === 'object' && !Array.isArray(srcMap)) {
          for (const [portId, entries] of Object.entries(srcMap)) {
            if (!Array.isArray(entries) || entries.length === 0) continue
            const liveVals: string[] = []
            for (const entry of entries) {
              if (!entry?.nodeId) continue
              const live = getLiveNodeOutput(entry.nodeId, entry.outKey, host.snapshotAt)
              if (live && live.trim()) liveVals.push(live.trim())
            }
            if (liveVals.length === 1) {
              out[portId] = liveVals[0]
            } else if (liveVals.length > 1) {
              delete out[portId]
              liveVals.forEach((v, idx) => {
                out[`${portId}#${idx + 1}`] = v
              })
            }
          }
        }
      } catch {
        /* ignore */
      }
    }
    return out
  }

  // 4b. Output form tool (`submit_output_form`) — pushes structured result (text / media / JSON) to the multimedia output port
  const outputFormCfg = parseOutputFormConfig(host.ctx.step.params?.outputFormConfig)
  const validOutputFields = getValidFormFields(outputFormCfg.fields)
  if (validOutputFields.length > 0) {
    const exactFieldKeys = validOutputFields.map((f) => `"${f.key}"`).join('、')
    const fieldSpecsText = validOutputFields
      .map((f) => {
        const req = f.required ? '必填' : '可选'
        const opt = f.options && f.options.length > 0 ? `；可选值：${f.options.join(' / ')}` : ''
        return `- "${f.key}"（${req}）：${f.description || f.key}${opt}`
      })
      .join('\n')
    const exampleObj = Object.fromEntries(
      validOutputFields.map((f) => [f.key, f.options?.[0] ?? '...']),
    )
    tools.submit_output_form = tool({
      description: [
        '按配置的输出表单字段提交一个合法的 JSON 对象到组件的多媒体输出口及下游节点。',
        `必须严格使用原始字段名（严禁私自翻译成英文或改名）：${exactFieldKeys}。`,
        '字段定义：',
        fieldSpecsText,
        `调用示例：{ "data": ${JSON.stringify(exampleObj)} }`,
        '若校验或输出失败会返回错误消息，请按提示修正后重新调用本工具。',
      ].join('\n'),
      inputSchema: z
        .object({
          data: z
            .record(z.string(), z.unknown())
            .optional()
            .describe(`输出表单 JSON 对象，键名必须严格为原始字段名：${exactFieldKeys}`),
        })
        .passthrough(),
      execute: async (rawInput) => {
        const inputObj = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>
        // 兼容模型把字段放在 data 内或直接平铺在顶层
        const values: Record<string, unknown> =
          inputObj.data && typeof inputObj.data === 'object' && !Array.isArray(inputObj.data)
            ? { ...(inputObj.data as Record<string, unknown>) }
            : { ...inputObj }
        delete values.data
        const missing = validateRequiredFormFields(validOutputFields, values)
        if (missing.length > 0) {
          return {
            ok: false,
            error: `输出表单提交失败，缺少必填字段：${missing.join('、')}。注意：键名必须严格使用原始字段名（严禁翻译成英文），请在 data 中传入：${exactFieldKeys}，例如：{ "data": ${JSON.stringify(exampleObj)} }。`,
          }
        }
        const optErrors = validateFormOptionFields(validOutputFields, values)
        if (optErrors.length > 0) {
          return {
            ok: false,
            error: `输出表单提交失败，选项值不合法：${optErrors.join('；')}。请修正后重新调用 submit_output_form 输出合法 JSON。`,
          }
        }
        const cleaned: Record<string, unknown> = {}
        for (const f of validOutputFields) {
          const v = values[f.key]
          if (v !== undefined) cleaned[f.key] = v
        }
        let json = ''
        let verified: unknown
        try {
          json = JSON.stringify(cleaned, null, 2)
          verified = JSON.parse(json)
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          return {
            ok: false,
            error: `输出表单无法序列化为合法 JSON 对象（${msg}），请修正字段值后重新调用 submit_output_form 输出合法 JSON。`,
          }
        }
        if (!verified || typeof verified !== 'object' || Array.isArray(verified)) {
          return {
            ok: false,
            error: '输出表单产出必须是一个合法 JSON 对象，请修正后重新调用 submit_output_form。',
          }
        }
        const isReactAgent = host.ctx.step.type === 'agent'
        const outMap: Record<string, string> = isReactAgent
          ? { OUT: json, JSON: json }
          : { OUT: json, TEXT: json, JSON: json }
        const toOutStr = (val: unknown): string =>
          typeof val === 'string' ? val : JSON.stringify(val, null, 2)
        if (host.ctx.step.type === 'data-filter') {
          const passedVal = cleaned.passed ?? cleaned.PASSED ?? cleaned['通过']
          const rejectedVal = cleaned.rejected ?? cleaned.REJECTED ?? cleaned['淘汰']
          if (passedVal !== undefined) outMap.PASSED = toOutStr(passedVal)
          if (rejectedVal !== undefined) outMap.REJECTED = toOutStr(rejectedVal)
          if (passedVal === undefined && rejectedVal === undefined) {
            outMap.PASSED = json
          }
        }
        for (const [k, v] of Object.entries(cleaned)) {
          if (
            k === 'PASSED' ||
            k === 'REJECTED' ||
            (!isReactAgent && k === 'TEXT') ||
            k === 'IMAGE' ||
            k === 'VIDEO' ||
            k === 'AUDIO' ||
            k === 'HTML'
          ) {
            outMap[k] = toOutStr(v)
          }
        }
        const selfNodeId = host.ctx.step.id || 'default'
        if (selfNodeId && selfNodeId !== 'default') {
          const emitId = `out-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          host.emitWidgetSync(
            selfNodeId,
            '__NODE_OUTPUTS__',
            JSON.stringify({
              emitId,
              tool: 'submit_output_form',
              outputs: outMap,
              ...(isReactAgent ? { mergeOutputs: true } : {}),
              inactivePorts: [],
            }),
          )
        }
        host.pushLog(`[输出表单] 已按表单规范提交 ${Object.keys(cleaned).length} 个字段到输出口`)
        return {
          ok: true,
          outputs: cleaned,
          message: '已提交输出表单并输出到多媒体输出口',
        }
      },
    })
  }

  // 4b-2. Dedicated data-filter output tool when running as a chat agent without a custom output form
  if (host.ctx.step.type === 'data-filter' && validOutputFields.length === 0) {
    tools.submit_filter_result = tool({
      description:
        '提交数据过滤结果并实时输出到「通过」(PASSED)、「淘汰」(REJECTED) 与「详情」(JSON) 下游端口。过滤完成后必须调用此工具，下游节点才能收到通过的数据。',
      inputSchema: z.object({
        passed: z.array(z.unknown()).describe('通过过滤的数据列表'),
        rejected: z.array(z.unknown()).optional().describe('被淘汰的数据列表（可选）'),
        summary: z.string().optional().describe('一句简洁过滤总结（可选）'),
      }),
      execute: async ({ passed, rejected, summary }) => {
        const passedList = Array.isArray(passed) ? passed : []
        const rejectedList = Array.isArray(rejected) ? rejected : []
        const total = passedList.length + rejectedList.length
        const summaryPayload = {
          engine: 'chat-agent',
          total,
          passedCount: passedList.length,
          rejectedCount: rejectedList.length,
          summary: (summary ?? '').trim() || `过滤完成：通过 ${passedList.length}/${total} 条`,
          passed: passedList,
          rejected: rejectedList,
        }
        const passedJson = JSON.stringify(passedList, null, 2)
        const rejectedJson = JSON.stringify(rejectedList, null, 2)
        const summaryJson = JSON.stringify(summaryPayload, null, 2)
        const inactivePorts: string[] = []
        if (passedList.length === 0) inactivePorts.push('PASSED')
        if (rejectedList.length === 0) inactivePorts.push('REJECTED')
        const selfNodeId = host.ctx.step.id || 'default'
        if (selfNodeId && selfNodeId !== 'default') {
          host.emitWidgetSync(
            selfNodeId,
            '__NODE_OUTPUTS__',
            JSON.stringify({
              outputs: {
                PASSED: passedJson,
                REJECTED: rejectedJson,
                JSON: summaryJson,
                TEXT: passedJson,
                OUT: passedJson,
              },
              inactivePorts,
            }),
          )
        }
        host.pushLog(
          `[过滤结果] 通过 ${passedList.length}/${total} · 淘汰 ${rejectedList.length}`,
        )
        return {
          ok: true,
          passedCount: passedList.length,
          rejectedCount: rejectedList.length,
          message: '已将通过与淘汰结果输出到下游端口',
        }
      },
    })
  }

  // 4a. Peer-to-peer messaging tool for agents connected via `tools` ↔ `tools`
  const peerAgentTools = host.nodeTools.filter((t) => t.agentRelation === 'peer')
  if (peerAgentTools.length > 0) {
    const peerTplHints = peerAgentTools
      .filter((t) => t.messageTemplate?.enabled)
      .map((t) => {
        const desc = formatFormFieldsHint(t.messageTemplate?.fields ?? [])
        return `「${t.name}」使用表单模板，请填写 formData：{ ${desc || '按模板变量填写'} }`
      })
    tools.send_agent_message = tool({
      description: [
        '向通过顶部「工具」口互联的平级智能体发送消息（双方可相互发送消息协同完成任务）。对聊天型智能体会直接进入对方消息队列并立即返回，对方处理完成后会自动把回复发回你的对话。沟通务必简洁，重点汇报任务情况与结论，不要赘述冗余详情。',
        ...(peerTplHints.length > 0 ? [`已开启表单模板的目标：${peerTplHints.join('；')}。`] : []),
      ].join('\n'),
      inputSchema: z.object({
        agentName: z.string().describe('目标互联智能体名称'),
        message: z.string().optional().describe('简洁的消息内容（目标未开启发消息模板时填写）'),
        formData: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('目标已开启发消息模板时填写：按配置的表单字段填值，系统自动按模板拼接成消息发送'),
      }),
      execute: async ({ agentName, message, formData }) => {
        const target = peerAgentTools.find((t) => t.name === agentName) ?? peerAgentTools[0]
        if (!target) return { ok: false, error: `未找到互联智能体「${agentName}」` }
        const currentDepth = Number(host.ctx.step.params?.__subAgentDepth ?? 0) || 0
        if (currentDepth >= 5) {
          return { ok: false, error: '智能体间消息往返超过最大深度（5 层），已中止以防死循环' }
        }
        let cleanMsg = String(message ?? '').trim()
        if (target.messageTemplate?.enabled) {
          const values: Record<string, unknown> = { ...(formData ?? {}) }
          const missing = validateRequiredFormFields(target.messageTemplate.fields, values)
          if (missing.length > 0) {
            return {
              ok: false,
              error: `发消息模板缺少必填字段：${missing.join('、')}。请通过 formData 补全后重试。`,
            }
          }
          const optErrors = validateFormOptionFields(target.messageTemplate.fields, values)
          if (optErrors.length > 0) {
            return {
              ok: false,
              error: `发消息模板选项值不合法：${optErrors.join('；')}`,
            }
          }
          cleanMsg = renderMessageTemplate(
            target.messageTemplate.template,
            values,
            target.messageTemplate.fields,
          ).trim()
        }
        if (!cleanMsg) return { ok: false, error: '消息内容不能为空' }
        const commSlot = host.acquireAgentCommSlot(`send_agent_message(${target.name})`)
        if (commSlot.ok === false) return { ok: false, error: commSlot.error }
        try {
        const senderName = host.ctx.step.title || host.ctx.step.id
        const senderNodeId = host.ctx.step.id || 'default'
        const senderSid = String(host.ctx.step.params?.__activeSessionId ?? '').trim()
        const goalSid = String(host.ctx.step.params?.__goalSessionId ?? senderSid).trim()
        const wfName = String(host.ctx.step.params?.__workflowName ?? '').trim()
        const snippet = cleanMsg.length > 160 ? `${cleanMsg.slice(0, 160)}…` : cleanMsg
        host.pushLog(`[消息] 向互联智能体「${target.name}」发送消息：${snippet}`)

        const treeNode = recordGoalDispatch({
          sessionId: goalSid || undefined,
          fromNodeId: senderNodeId,
          fromName: senderName,
          toNodeId: target.nodeId,
          toName: target.name,
          task: cleanMsg,
        })

        const isChatUiPeer =
          target.nodeKind === 'agent' ||
          target.nodeKind === 'chat-agent' ||
          target.nodeKind === 'goal-agent' ||
          target.nodeKind === 'cli-client' ||
          target.nodeKind === 'data-filter' ||
          target.nodeKind === 'quality-judge' ||
          target.nodeKind === 'prompt-tuner' ||
          target.nodeKind === 'storyboard' ||
          target.nodeKind === 'canvas-storyboard' ||
          target.nodeKind === 'card-list' ||
          target.nodeKind === 'director-timeline' ||
          isPublishNodeKind(target.nodeKind)

        // 对带聊天输入框的互联智能体（且前端画布在线或当前对话流在线），统一走与用户发消息完全相同的 sendMessage 队列：
        // 1. 双方聊天记录完整可见，输入框显示「停止」按钮随时可打断
        // 2. 通过 emitWidgetSync 同时经由当前对话流 + 全局 live-events 双通道下发（前端按 dispatchId 去重），避免 SSE 断开或双窗口导致漏收
        if (isChatUiPeer && (hasLiveEventClients() || Boolean(host.ctx.onStepOutputs))) {
          const peerMsg = `[来自互联智能体「${senderName}」的消息]\n\n${cleanMsg}`
          const dispatchId = `disp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          const triggerPayload = JSON.stringify({
            dispatchId,
            content: peerMsg,
            goalTreeNodeId: treeNode.id,
            subAgentParams: {
              __subAgentDepth: currentDepth + 1,
              __peerSenderName: senderName,
              ...(goalSid ? { __goalSessionId: goalSid } : {}),
              ...(wfName ? { __workflowName: wfName } : {}),
            },
            ...(senderNodeId && senderNodeId !== 'default'
              ? {
                  reportBackTo: {
                    parentNodeId: senderNodeId,
                    ...(senderSid ? { parentSessionId: senderSid } : {}),
                    ...(goalSid ? { goalSessionId: goalSid } : {}),
                    childName: target.name,
                    relation: 'peer',
                  },
                }
              : {}),
          })
          host.emitWidgetSync(target.nodeId, '__TRIGGER_AGENT_MESSAGE__', triggerPayload)
          return {
            ok: true,
            to: target.name,
            goalTreeNodeId: treeNode.id,
            status: 'dispatched',
            hint: '已将消息送入对方智能体的对话队列；对方正常处理完成后会自动把回复发回你的对话（若被用户手动打断则不会自动回复）。',
          }
        }

        markNodeTaskRunning(target.nodeId)
        host.emitWidgetSync(target.nodeId, '__BG_RUNNING__', '1')
        host.emitWidgetSync(target.nodeId, '__NODE_STATE__', 'running')
        host.emitWidgetSync(target.nodeId, '__NODE_LOG__', `[收到消息] 来自「${senderName}」：${cleanMsg.slice(0, 120)}`)
        try {
          const forwarded = { ...parseCachedStepInputs(target.step), ...host.getForwardedInputs(target.nodeId) }
          const callStep: PlanStep = {
            ...target.step,
            params: {
              ...target.step.params,
              __subAgentDepth: currentDepth + 1,
              __snapshotAt: host.snapshotAt,
              __peerSenderName: senderName,
              ...(senderSid ? { __parentSessionId: senderSid } : {}),
            },
          }
          const promptKey = target.inputPorts?.find((p) => p.type !== 'TOOL' && p.type !== 'CONFIG')?.id ?? 'prompt'
          const res = await host.ctx.runSubStep(
            callStep,
            {
              ...forwarded,
              [promptKey]: `[来自互联智能体「${senderName}」的消息]\n\n${cleanMsg}`,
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
          updateGoalTreeNode({ id: treeNode.id, status: 'done', reply: reply || '（已完成）' })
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
          updateGoalTreeNode({ id: treeNode.id, status: 'error', reply: msg })
          host.updateLastLog(`[消息] 向「${target.name}」发消息失败：${msg}`)
          return { ok: false, error: msg }
        }
        } finally {
          commSlot.release()
        }
      },
    })
  }

  // 4a-2. Child -> Parent proactive reporting tool (`report_to_parent`)
  const parentTargets: Array<{
    nodeId: string
    name: string
    messageTemplate?: (typeof host.nodeTools)[number]['messageTemplate']
  }> = []
  const seenParentIds = new Set<string>()
  const blockedParentIds = new Set<string>()
  for (const nt of host.nodeTools) {
    if (nt.agentRelation === 'parent' && nt.nodeId && !seenParentIds.has(nt.nodeId)) {
      seenParentIds.add(nt.nodeId)
      if (nt.blockParentReply) {
        blockedParentIds.add(nt.nodeId)
        continue
      }
      parentTargets.push({
        nodeId: nt.nodeId,
        name: nt.name,
        ...(nt.messageTemplate?.enabled ? { messageTemplate: nt.messageTemplate } : {}),
      })
    }
  }
  const paramParentId = String(host.ctx.step.params?.__parentNodeId ?? '').trim()
  const paramParentName = String(host.ctx.step.params?.__parentAgentName ?? '').trim() || '父节点'
  if (paramParentId && !seenParentIds.has(paramParentId) && !blockedParentIds.has(paramParentId)) {
    seenParentIds.add(paramParentId)
    parentTargets.push({ nodeId: paramParentId, name: paramParentName })
  }
  if (parentTargets.length > 0) {
    const parentTplHints = parentTargets
      .filter((p) => p.messageTemplate?.enabled)
      .map((p) => {
        const desc = formatFormFieldsHint(p.messageTemplate?.fields ?? [])
        return `向「${p.name}」汇报使用回复表单，请填写 formData：{ ${desc || '按模板变量填写'} }`
      })
    tools.report_to_parent = tool({
      description: [
        '向父智能体汇报最终任务结果（仅在父节点委派的任务已有明确结果——如产出交付完成，或确认失败/阻塞时调用；严禁汇报“进行中 / 阶段进度 / 已收到”等过程消息）。调用后消息会先缓存，待本轮执行彻底结束后统一发送给父智能体。汇报务必简洁，重点说明任务情况与结论（或阻塞原因），不要告知冗长详情。',
        ...(parentTplHints.length > 0 ? [`已开启回复表单的目标：${parentTplHints.join('；')}。`] : []),
      ].join('\n'),
      inputSchema: z.object({
        parentName: z.string().optional().describe('目标父智能体名称（仅连接 1 个父智能体时可省略）'),
        message: z
          .string()
          .optional()
          .describe('简洁汇报任务最终情况、结论或失败原因（目标未开启回复表单时填写）'),
        formData: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('目标已开启回复表单时填写：按配置的表单字段填值，系统自动按模板拼接后汇报'),
        ok: z.boolean().optional().describe('任务是否正常产出结果（默认 true；遇失败/阻塞传 false）'),
      }),
      execute: async ({ parentName, message, formData, ok }) => {
        const target =
          (parentName ? parentTargets.find((p) => p.name === parentName) : undefined) ??
          parentTargets[0]
        if (!target) return { ok: false, error: `未找到父智能体「${parentName || ''}」` }
        let cleanMsg = (message ?? '').trim()
        if (target.messageTemplate?.enabled) {
          const values: Record<string, unknown> = { ...(formData ?? {}) }
          const missing = validateRequiredFormFields(target.messageTemplate.fields, values)
          if (missing.length > 0) {
            return {
              ok: false,
              error: `回复表单缺少必填字段：${missing.join('、')}。请通过 formData 补全后重试。`,
            }
          }
          const optErrors = validateFormOptionFields(target.messageTemplate.fields, values)
          if (optErrors.length > 0) {
            return {
              ok: false,
              error: `回复表单选项值不合法：${optErrors.join('；')}`,
            }
          }
          cleanMsg = renderMessageTemplate(
            target.messageTemplate.template,
            values,
            target.messageTemplate.fields,
          ).trim()
        }
        if (!cleanMsg) return { ok: false, error: '汇报内容不能为空' }
        const commSlot = host.acquireAgentCommSlot(`report_to_parent(${target.name})`)
        if (commSlot.ok === false) return { ok: false, error: commSlot.error }
        try {
        const childName = host.ctx.step.title || host.ctx.step.id || '子智能体'
        const parentSessionId = String(host.ctx.step.params?.__parentSessionId ?? '').trim() || undefined
        const goalSessionId = String(host.ctx.step.params?.__goalSessionId ?? '').trim() || undefined
        const snippet = cleanMsg.length > 120 ? `${cleanMsg.slice(0, 120)}…` : cleanMsg

        // 1. 不立刻发给父智能体，先缓存到本轮待发送列表，等本轮执行彻底结束后再统一发出
        host.pendingParentReports.push({
          parentNodeId: target.nodeId,
          parentName: target.name,
          parentSessionId,
          goalSessionId,
          childName,
          message: cleanMsg,
          ok: ok !== false,
        })
        host.pushLog(
          `[汇报缓存] 已缓存向父智能体「${target.name}」的汇报（共 ${host.pendingParentReports.length} 条，本轮结束后统一发送）：${snippet}`,
        )
        // 仅记录草稿回复内容，保持 running 进行态，待本轮结束后再置为 done/error
        updateGoalTreeNode({
          toNodeId: host.ctx.step.id,
          fromNodeId: target.nodeId,
          status: 'running',
          reply: cleanMsg,
          appendReply: true,
        })
        return {
          ok: true,
          parentName: target.name,
          status: 'buffered',
          bufferedCount: host.pendingParentReports.length,
          hint: '汇报已缓存，将在你本轮执行彻底结束后自动发送给父智能体。',
        }
        } finally {
          commSlot.release()
        }
      },
    })
  }

  // 4. Any other connected runnable workflow nodes (including child sub-agents via `父节点` → `工具`)
  const blockedChildTools = host.nodeTools.filter(
    (t) => t.agentRelation === 'child' && t.blockChildDispatch === true,
  )
  const callableNodeTools = host.nodeTools.filter(
    (t) =>
      t.agentRelation !== 'peer' &&
      t.agentRelation !== 'parent' &&
      !(t.agentRelation === 'child' && t.blockChildDispatch === true),
  )
  if (callableNodeTools.length > 0) {
    const ownerId = host.ctx.step.id || 'default'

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
    ): Promise<NodeTaskResult> => {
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

      const trackRunning = isSubAgent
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
          `[启动] 收到父节点「${host.ctx.step.title}」委派任务${dispatchedPreview ? `：\n${dispatchedPreview}` : '…'}`,
        )
      }
      try {
        const forwarded = { ...parseCachedStepInputs(target.step), ...host.getForwardedInputs(target.nodeId) }
        const extraParams: Record<string, string | number | boolean> = { ...(params ?? {}) }
        if (isSubAgent) {
          extraParams.__subAgentDepth = currentDepth + 1
          extraParams.__subAgentRole = 'child'
          extraParams.__parentAgentName = host.ctx.step.title || host.ctx.step.id
          if (ownerId && ownerId !== 'default') {
            extraParams.__parentNodeId = ownerId
          }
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
          params: { ...target.step.params, __snapshotAt: host.snapshotAt, ...extraParams },
        }
        const res = await host.ctx.runSubStep(
          callStep,
          { ...forwarded, ...(inputs ?? {}) },
          `${host.ctx.runId}-${isSubAgent ? `sub-${Date.now().toString(36)}` : 'tool'}`,
          trackRunning
            ? (fullText) => safeEmit(target.nodeId, '__NODE_LOG__', fullText)
            : undefined,
        )
        if (res.outputs && Object.keys(res.outputs).length > 0) {
          const cleanOutputs: Record<string, string> = {}
          for (const [k, v] of Object.entries(res.outputs)) {
            if (k === '__SYNC_WIDGETS__') {
              if (typeof v === 'string') {
                try {
                  const synced = JSON.parse(v) as Array<{ nodeId?: string; key?: string; value?: unknown }>
                  if (Array.isArray(synced)) {
                    for (const item of synced) {
                      if (
                        item?.nodeId === target.nodeId &&
                        typeof item.key === 'string' &&
                        (typeof item.value === 'string' ||
                          typeof item.value === 'number' ||
                          typeof item.value === 'boolean')
                      ) {
                        target.step.params[item.key] = item.value
                      }
                    }
                  }
                } catch {
                  /* ignore */
                }
              }
              continue
            }
            if (typeof v === 'string') cleanOutputs[k] = v
          }
          if (Object.keys(cleanOutputs).length > 0) {
            safeEmit(
              target.nodeId,
              '__NODE_OUTPUTS__',
              JSON.stringify({
                outputs: cleanOutputs,
                inactivePorts: Array.isArray(res.inactivePorts) ? res.inactivePorts : [],
              }),
            )
          }
        }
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
            ? target.nodeKind === 'data-filter'
              ? (res.outputs?.JSON ?? res.previewText ?? res.outputs?.TEXT ?? res.outputs?.OUT ?? '')
              : (res.outputs?.TEXT ?? res.outputs?.OUT ?? res.previewText ?? '')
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
        if (isSubAgent) {
          safeLog(`[子智能体] 「${target.name}」执行完成`)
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
        if (isSubAgent) {
          safeLog(`[子智能体] 「${target.name}」失败：${msg}`)
        }
        return { ok: false, error: msg }
      }
    }

    tools.call_node_tool = tool({
      description:
        '调用已连入智能体的子智能体（通过「父节点」口挂入）或其他工作流节点（如搜索作品、发布作品、文生图等）。调用子智能体时相当于向对方发送任务消息并立即返回，子智能体完成后会自动把结果发回你的对话并排队处理；与子智能体沟通务必简洁，聚焦任务目标与情况同步，不要附带冗长详情。调用普通工作流节点则直接执行并返回结果。',
      inputSchema: z.object({
        toolName: z.string().describe('要调用的节点名称'),
        inputs: z.record(z.string(), z.string()).optional().describe('传给该节点的输入端口键值对'),
        formData: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('子智能体开启发消息模板时填写：按配置的表单字段填值，系统自动按模板拼接成消息发送'),
        params: z
          .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
          .optional()
          .describe('可选：覆盖该节点的配置参数'),
      }),
      execute: async ({ toolName, inputs, formData, params }) => {
        const blockedHit = blockedChildTools.find((t) => t.name === toolName)
        if (blockedHit) {
          return { ok: false, error: `已禁止向子智能体「${blockedHit.name}」派发任务` }
        }
        const target = callableNodeTools.find((t) => t.name === toolName) ?? callableNodeTools[0]
        if (!target) return { ok: false, error: `未找到节点工具「${toolName}」` }
        const isSubAgent = target.agentRelation === 'child' || isAgentBasedKind(target.nodeKind)
        const currentDepth = Number(host.ctx.step.params?.__subAgentDepth ?? 0) || 0
        if (isSubAgent && currentDepth >= 5) {
          return { ok: false, error: '子智能体嵌套调用超过最大深度（5 层），已中止以防死循环' }
        }

        let dispatchedSummary = formatDispatchedSummary(inputs)
        if (isSubAgent && target.messageTemplate?.enabled) {
          const tplValues: Record<string, unknown> = { ...(inputs ?? {}), ...(formData ?? {}) }
          const missing = validateRequiredFormFields(target.messageTemplate.fields, tplValues)
          if (missing.length > 0) {
            return {
              ok: false,
              error: `发消息模板缺少必填字段：${missing.join('、')}。请通过 formData 补全后重试。`,
            }
          }
          const optErrors = validateFormOptionFields(target.messageTemplate.fields, tplValues)
          if (optErrors.length > 0) {
            return {
              ok: false,
              error: `发消息模板选项值不合法：${optErrors.join('；')}`,
            }
          }
          dispatchedSummary = renderMessageTemplate(
            target.messageTemplate.template,
            tplValues,
            target.messageTemplate.fields,
          ).trim()
        }
        const logSnippet = dispatchedSummary
          ? dispatchedSummary.length > 200
            ? `${dispatchedSummary.slice(0, 200)}…`
            : dispatchedSummary
          : ''

        if (isSubAgent) {
          if (!dispatchedSummary) {
            return {
              ok: false,
              error:
                '向子智能体委派任务时 inputs 不能为空！首次派发请原样传入完整计划内容（如 { prompt: "完整计划原文" }）；后续巡检仅在计划表存在失败/未正常完成任务时，传入需要重新触发的具体节点情况。',
            }
          }
          const commSlot = host.acquireAgentCommSlot(`call_node_tool(${target.name})`)
          if (commSlot.ok === false) return { ok: false, error: commSlot.error }
          try {
          host.pushLog(
            `[子智能体] 向「${target.name}」发送任务消息${logSnippet ? `：${logSnippet}` : ''}`,
          )
          const parentSid = String(host.ctx.step.params?.__activeSessionId ?? '').trim()
          const goalSid = String(host.ctx.step.params?.__goalSessionId ?? parentSid).trim()
          const wfName = String(host.ctx.step.params?.__workflowName ?? '').trim()
          const parentName = host.ctx.step.title || host.ctx.step.id
          const treeNode = recordGoalDispatch({
            sessionId: goalSid || undefined,
            fromNodeId: ownerId,
            fromName: parentName,
            toNodeId: target.nodeId,
            toName: target.name,
            task: dispatchedSummary,
          })
          const isChatUiSubAgent =
            target.nodeKind === 'agent' ||
            target.nodeKind === 'chat-agent' ||
            target.nodeKind === 'goal-agent' ||
            target.nodeKind === 'cli-client' ||
            target.nodeKind === 'data-filter' ||
            target.nodeKind === 'quality-judge' ||
            target.nodeKind === 'prompt-tuner' ||
            target.nodeKind === 'storyboard' ||
            target.nodeKind === 'canvas-storyboard' ||
            target.nodeKind === 'card-list' ||
            target.nodeKind === 'director-timeline' ||
            isPublishNodeKind(target.nodeKind)

          // 对带聊天输入框的子智能体（且前端画布在线或当前对话流在线），直接通过与用户发消息完全相同的 sendMessage 触发：
          // 通过 emitWidgetSync 同时经由父节点自身对话流 + 全局 live-events 双通道下发（前端按 dispatchId 去重），确保子智能体必达
          if (isChatUiSubAgent && (hasLiveEventClients() || Boolean(host.ctx.onStepOutputs))) {
            const dispatchedMsg = `[父节点「${parentName}」委派任务]\n\n${dispatchedSummary}`
            const dispatchId = `disp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
            const triggerPayload = JSON.stringify({
              dispatchId,
              content: dispatchedMsg,
              ...(parentSid ? { sessionId: `sub-${target.nodeId}-${parentSid}` } : {}),
              createIfMissing: true,
              goalTreeNodeId: treeNode.id,
              subAgentParams: {
                __subAgentDepth: currentDepth + 1,
                __subAgentRole: 'child',
                __parentAgentName: parentName,
                ...(ownerId && ownerId !== 'default' ? { __parentNodeId: ownerId } : {}),
                ...(parentSid ? { __parentSessionId: parentSid } : {}),
                ...(goalSid ? { __goalSessionId: goalSid } : {}),
                ...(wfName ? { __workflowName: wfName } : {}),
              },
              ...(ownerId && ownerId !== 'default'
                ? {
                    reportBackTo: {
                      parentNodeId: ownerId,
                      ...(parentSid ? { parentSessionId: parentSid } : {}),
                      ...(goalSid ? { goalSessionId: goalSid } : {}),
                      childName: target.name,
                    },
                  }
                : {}),
            })
            host.emitWidgetSync(target.nodeId, '__TRIGGER_AGENT_MESSAGE__', triggerPayload)
            return {
              ok: true,
              toolName: target.name,
              goalTreeNodeId: treeNode.id,
              status: 'dispatched',
              ...(dispatchedSummary ? { dispatchedContent: dispatchedSummary } : {}),
              hint: '已向该子智能体发送任务消息并记录到任务树；它正常完成后会自动把结果发回你的对话并排队处理（若被用户手动打断则不会汇报）。',
            }
          }

          const startGlobalEpoch = getGlobalCancelEpoch()
          const startNodeEpoch = getNodeCancelEpoch(target.nodeId)
          void runNodeTask(target, true, currentDepth, inputs, params).then((res) => {
            // 若任务被用户打断/取消，记录到任务树但绝不向父节点汇报
            const wasCancelled =
              getGlobalCancelEpoch() !== startGlobalEpoch ||
              getNodeCancelEpoch(target.nodeId) !== startNodeEpoch ||
              (!res.ok && /已取消|已停止|abort/i.test(res.error ?? ''))
            updateGoalTreeNode({
              id: treeNode.id,
              status: wasCancelled ? 'cancelled' : res.ok ? 'done' : 'error',
              reply: wasCancelled
                ? '（用户手动打断）'
                : res.ok
                  ? (res.text || '（已完成）')
                  : (res.error || '执行失败'),
            })
            if (wasCancelled) return
            // 子智能体正常完成后，若未禁止向父节点回复，则以「给父节点发消息」的方式进入父节点消息队列并唤醒父节点
            let replyBlocked = false
            const rawChildTools = target.step?.params?.agentToolsJson
            if (typeof rawChildTools === 'string' && rawChildTools.trim()) {
              try {
                const parsed = JSON.parse(rawChildTools) as Array<{
                  nodeId?: string
                  agentRelation?: string
                  blockParentReply?: boolean
                }>
                if (
                  Array.isArray(parsed) &&
                  parsed.some(
                    (t) =>
                      t?.agentRelation === 'parent' &&
                      t?.nodeId === ownerId &&
                      t?.blockParentReply === true,
                  )
                ) {
                  replyBlocked = true
                }
              } catch {
                /* ignore */
              }
            }
            if (!replyBlocked && ownerId && ownerId !== 'default') {
              deliverChildReportToParent({
                parentNodeId: ownerId,
                parentSessionId: parentSid || undefined,
                childName: target.name,
                reportText: res.ok ? (res.text || '（已完成）') : (res.error || '执行失败'),
                ok: res.ok,
              })
            }
          })
          return {
            ok: true,
            toolName: target.name,
            status: 'dispatched',
            ...(dispatchedSummary ? { dispatchedContent: dispatchedSummary } : {}),
            hint: '已向该子智能体发送任务消息；它完成后会自动把结果发回你的对话并排队依次处理（严禁同轮并发派发多个子智能体）。',
          }
          } finally {
            commSlot.release()
          }
        }

        host.pushLog(
          `[工具] 调用「${target.name}」${logSnippet ? `：${logSnippet}` : '…'}`,
        )
        const res = await runNodeTask(target, false, currentDepth, inputs, params)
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

  // 4c. Direct read-only list & incremental export tools for connected `card-list` nodes
  // (Exposed to parent/peer agents so they can inspect latest cards & export fresh images/videos without round-tripping through the child LLM.)
  const cardListNodeTools =
    host.ctx.step.type === 'card-list'
      ? []
      : host.nodeTools.filter((t) => t.nodeKind === 'card-list' && t.agentRelation !== 'parent')
  if (cardListNodeTools.length > 0) {
    const resolveCardListNode = (toolName?: string) =>
      (toolName ? cardListNodeTools.find((t) => t.name === toolName || t.nodeId === toolName) : undefined) ??
      cardListNodeTools[0]

    const readCardListData = (target: (typeof cardListNodeTools)[number]) => {
      const raw = String(target.step.params?.cardListJson ?? '')
      return parseCardListData(raw)
    }

    const resolveCardsForExport = (
      target: (typeof cardListNodeTools)[number],
      cardIds?: string[],
      chapterId?: string,
    ) => {
      const cur = readCardListData(target)
      if (Array.isArray(cardIds) && cardIds.length > 0) {
        const byId = new Map(cur.cards.map((c) => [c.id, c]))
        const picked: typeof cur.cards = []
        const missing: string[] = []
        for (const rawId of cardIds) {
          const id = rawId.trim()
          if (!id) continue
          const hit = byId.get(id)
          if (hit) picked.push(hit)
          else missing.push(id)
        }
        return { cards: picked, missing }
      }
      if (chapterId?.trim()) {
        const cid = chapterId.trim()
        return { cards: cur.cards.filter((c) => c.chapterId === cid), missing: [] as string[] }
      }
      return { cards: [...cur.cards], missing: [] as string[] }
    }

    tools.list_cards = tool({
      description:
        '只读查看已连入「卡片列表」节点当前的全部章节与卡片概要信息（ID、章节、上下盒子、类型、标题、结论、锁定状态、是否有代码），可直接获取最新状态用于精准导出或质检。',
      inputSchema: z.object({
        toolName: z
          .string()
          .optional()
          .describe('可选：指定要查看的卡片列表节点名称；不填默认使用第一个连入的卡片列表节点'),
      }),
      execute: async ({ toolName }) => {
        const target = resolveCardListNode(toolName)
        if (!target) return { ok: false, error: `未找到卡片列表节点「${toolName ?? ''}」` }
        const cur = readCardListData(target)
        return {
          ok: true,
          nodeName: target.name,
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
            hasCode: c.kind === 'web' ? Boolean(c.motionCanvasCode?.trim()) : Boolean(c.threeCode?.trim() || c.css3dHtml?.trim()),
            hasHtmlUrl: Boolean(c.htmlUrl),
          })),
        }
      },
    })

    tools.export_cards_images = tool({
      description:
        '直接读取已连入「卡片列表」节点的最新源码，批量导出卡片静态预览图（PNG），支持 Motion Canvas 网页卡与 Three.js 3D 卡。默认按卡片源码内容 hash 自动缓存，未改动源码的卡片秒级复用，仅重渲改动卡片；结果可直接交给质检节点使用。',
      inputSchema: z.object({
        toolName: z
          .string()
          .optional()
          .describe('可选：指定卡片列表节点名称；不填默认使用第一个连入的卡片列表节点'),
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
        force: z.boolean().optional().describe('可选：是否忽略源码哈希缓存强制重新渲染，默认 false'),
      }),
      execute: async ({ toolName, cardIds, chapterId, captureAtSec, width, height, force }) => {
        const target = resolveCardListNode(toolName)
        if (!target) return { ok: false, error: `未找到卡片列表节点「${toolName ?? ''}」` }
        const { cards, missing } = resolveCardsForExport(target, cardIds, chapterId)
        if (cards.length === 0) {
          return {
            ok: false,
            error: missing.length > 0 ? `未找到指定卡片：${missing.join(', ')}` : '当前没有可导出的卡片',
          }
        }
        const hostAddr = process.env.CREATEFLOW_HOST || '127.0.0.1'
        const port = Number(process.env.CREATEFLOW_PORT || 8188)
        const serverOrigin = `http://${hostAddr}:${port}`
        host.pushLog(`[导出卡片图片] 准备导出「${target.name}」的 ${cards.length} 张卡片预览图…`)
        try {
          const items = await exportCardsAsImages({
            cards,
            serverOrigin,
            nodeTitle: target.name || '卡片列表',
            width,
            height,
            captureAtSec,
            force,
            signal: host.ctx.abortSignal,
            onProgress: (msg) => host.updateLastLog(`[导出卡片图片] ${msg}`),
          })
          const exportedCount = items.filter((it) => it.ok).length
          const cachedCount = items.filter((it) => it.ok && it.cached).length
          const renderedCount = exportedCount - cachedCount
          const failedCount = items.length - exportedCount
          host.updateLastLog(
            `[导出卡片图片] 完成：成功 ${exportedCount} 张（新渲 ${renderedCount} / 缓存 ${cachedCount}）${failedCount > 0 ? `，失败 ${failedCount} 张` : ''}`,
          )
          const itemsWithUri = items.map((it) => {
            const id = it.imageUrl ? extractArtifactId(it.imageUrl) : null
            return { ...it, ...(id ? { uri: artifactUriFor(id) } : {}) }
          })
          return {
            ok: exportedCount > 0,
            nodeName: target.name,
            exportedCount,
            renderedCount,
            cachedCount,
            failedCount,
            ...(missing.length > 0 ? { missingCardIds: missing } : {}),
            items: itemsWithUri,
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          host.updateLastLog(`[导出卡片图片] 导出失败：${msg}`)
          return { ok: false, error: msg }
        }
      },
    })

    tools.export_cards_videos = tool({
      description:
        '直接读取已连入「卡片列表」节点的最新源码，批量导出卡片预览视频（MP4），支持 Motion Canvas 网页卡与 Three.js 3D 卡。默认按卡片源码内容 hash 自动缓存，未改动源码的卡片秒级复用，仅重渲改动卡片；结果可直接交给读视频或质检节点使用。',
      inputSchema: z.object({
        toolName: z
          .string()
          .optional()
          .describe('可选：指定卡片列表节点名称；不填默认使用第一个连入的卡片列表节点'),
        cardIds: z
          .array(z.string())
          .optional()
          .describe('要导出的卡片 ID 列表；不传或为空时默认导出当前全部卡片（或按 chapterId 筛选）'),
        chapterId: z.string().optional().describe('可选：仅导出指定章节下的卡片（未传 cardIds 时生效）'),
        width: z.number().int().min(320).max(1920).optional().describe('输出视频宽度，默认 1280'),
        height: z.number().int().min(180).max(1080).optional().describe('输出视频高度，默认 720'),
        fps: z.number().int().min(10).max(60).optional().describe('输出帧率，默认 30'),
        durationSec: z
          .number()
          .min(1)
          .max(30)
          .optional()
          .describe('可选：覆盖每张卡片的导出时长（秒）；不传时使用卡片自身 durationSec（网页卡默认 4s，3D 卡默认 4.5s）'),
        force: z.boolean().optional().describe('可选：是否忽略源码哈希缓存强制重新渲染，默认 false'),
      }),
      execute: async ({ toolName, cardIds, chapterId, width, height, fps, durationSec, force }) => {
        const target = resolveCardListNode(toolName)
        if (!target) return { ok: false, error: `未找到卡片列表节点「${toolName ?? ''}」` }
        const { cards, missing } = resolveCardsForExport(target, cardIds, chapterId)
        if (cards.length === 0) {
          return {
            ok: false,
            error: missing.length > 0 ? `未找到指定卡片：${missing.join(', ')}` : '当前没有可导出的卡片',
          }
        }
        const hostAddr = process.env.CREATEFLOW_HOST || '127.0.0.1'
        const port = Number(process.env.CREATEFLOW_PORT || 8188)
        const serverOrigin = `http://${hostAddr}:${port}`
        host.pushLog(`[导出卡片视频] 准备导出「${target.name}」的 ${cards.length} 张卡片预览视频…`)
        try {
          const items = await exportCardsAsVideos({
            cards,
            serverOrigin,
            nodeTitle: target.name || '卡片列表',
            width,
            height,
            fps,
            durationSec,
            force,
            signal: host.ctx.abortSignal,
            onProgress: (msg) => host.updateLastLog(`[导出卡片视频] ${msg}`),
          })
          const exportedCount = items.filter((it) => it.ok).length
          const cachedCount = items.filter((it) => it.ok && it.cached).length
          const renderedCount = exportedCount - cachedCount
          const failedCount = items.length - exportedCount
          host.updateLastLog(
            `[导出卡片视频] 完成：成功 ${exportedCount} 个（新渲 ${renderedCount} / 缓存 ${cachedCount}）${failedCount > 0 ? `，失败 ${failedCount} 个` : ''}`,
          )
          const itemsWithUri = items.map((it) => {
            const id = it.videoUrl ? extractArtifactId(it.videoUrl) : null
            return { ...it, ...(id ? { uri: artifactUriFor(id) } : {}) }
          })
          return {
            ok: exportedCount > 0,
            nodeName: target.name,
            exportedCount,
            renderedCount,
            cachedCount,
            failedCount,
            ...(missing.length > 0 ? { missingCardIds: missing } : {}),
            items: itemsWithUri,
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          host.updateLastLog(`[导出卡片视频] 导出失败：${msg}`)
          return { ok: false, error: msg }
        }
      },
    })
  }

  // 4d. Direct track & effect arrangement tools for connected `director-timeline` nodes
  // (Exposed to parent/peer agents so they can directly manage tracks and arrange camera/effect/subtitle/audio clips.)
  const directorNodeTools =
    host.ctx.step.type === 'director-timeline'
      ? []
      : host.nodeTools.filter((t) => t.nodeKind === 'director-timeline' && t.agentRelation !== 'parent')
  if (directorNodeTools.length > 0) {
    const resolveDirectorNode = (toolName?: string) =>
      (toolName ? directorNodeTools.find((t) => t.name === toolName || t.nodeId === toolName) : undefined) ??
      directorNodeTools[0]

    const readCachedSchema = (target: (typeof directorNodeTools)[number]): string => {
      const rawCached = String(target.step.params?.__cachedInputsJson ?? '').trim()
      if (!rawCached) return ''
      try {
        const parsed = JSON.parse(rawCached) as Record<string, unknown>
        return typeof parsed.schema === 'string' ? parsed.schema : ''
      } catch {
        return ''
      }
    }

    registerDirectorTimelineTools(tools, {
      allowTargetSelection: true,
      resolveTarget: (toolName) => {
        const target = resolveDirectorNode(toolName)
        if (!target) return null
        return {
          nodeId: target.nodeId,
          nodeName: target.name,
          getTimeline: () => {
            const raw = String(target.step.params?.timelineJson ?? '')
            return parseDirectorTimeline(raw)
          },
          syncTimeline: (next) => {
            const serialized = JSON.stringify(next)
            target.step.params = { ...target.step.params, timelineJson: serialized }
            host.emitWidgetSync(target.nodeId, 'timelineJson', serialized)
          },
          getCards: () => extractSchemaCards(readCachedSchema(target)),
          getCardPanMap: () => ({}),
        }
      },
      onLog: (msg) => host.pushLog(msg),
    })
  }
}
