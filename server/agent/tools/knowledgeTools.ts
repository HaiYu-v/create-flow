import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { z } from 'zod'
import { piTool as tool, type PiToolDef as Tool } from '../piRuntime'
import { broadcastLivePatches } from '../livePatchBus'
import { saveStructuredMaterial } from '../../storage/mediaCache'
import {
  createTasksBatch,
  deleteTasksBatch,
  getTaskById,
  listTasks,
  replaceTask,
  updateTask,
  updateTasksBatch,
  type UpdateTaskPatch,
} from '../../storage/taskStore'
import { addKbDocument, deleteKbDocument, listKbDocuments, searchKb } from '../../storage/vectorStore'
import type { AgentToolHost, MemoryItemRecord } from '../types'
import { registerArgumentDagHostTools } from './argumentDagTools'

export function registerKnowledgeTools(host: AgentToolHost, tools: Record<string, Tool>) {
  // 1. Memory list tools (ReAct can read / add / update / delete; locking or readOnly blocks writes)
  if (host.memoryStates.size > 0 && Array.from(host.memoryStates.values()).some((m) => !m.locked)) {
    const defaultMemName = Array.from(host.memoryStates.keys())[0]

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
        const mem = (memoryName ? host.memoryStates.get(memoryName) : undefined) ?? host.memoryStates.get(defaultMemName)
        if (!mem) return { ok: false, error: '未找到指定记忆节点' }
        if (mem.locked) {
          host.pushLog(`[记忆] 「${mem.name}」已锁定，拒绝新建`)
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
        host.emitWidgetSync(mem.nodeId, 'items', JSON.stringify(mem.items))
        host.pushLog(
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
        const mem = (memoryName ? host.memoryStates.get(memoryName) : undefined) ?? host.memoryStates.get(defaultMemName)
        if (!mem) return { ok: false, error: '未找到指定记忆节点' }
        if (mem.locked) {
          host.pushLog(`[记忆] 「${mem.name}」已锁定，拒绝编辑`)
          return { ok: false, error: `记忆节点「${mem.name}」已锁定，不可修改` }
        }
        const target = findMemItem(mem.items, itemId, index)
        if (!target) {
          return { ok: false, error: `未找到目标记忆条目（itemId=${itemId ?? ''}, index=${index ?? ''}）` }
        }
        if (target.locked) {
          host.pushLog(`[记忆] 条目 ${target.id} 已被用户锁定，拒绝编辑`)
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
        host.emitWidgetSync(mem.nodeId, 'items', JSON.stringify(mem.items))
        host.pushLog(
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
        const mem = (memoryName ? host.memoryStates.get(memoryName) : undefined) ?? host.memoryStates.get(defaultMemName)
        if (!mem) return { ok: false, error: '未找到指定记忆节点' }
        if (mem.locked) {
          host.pushLog(`[记忆] 「${mem.name}」已锁定，拒绝删除`)
          return { ok: false, error: `记忆节点「${mem.name}」已锁定，不可删除` }
        }
        const target = findMemItem(mem.items, itemId, index)
        if (!target) {
          return { ok: false, error: `未找到目标记忆条目（itemId=${itemId ?? ''}, index=${index ?? ''}）` }
        }
        if (target.locked) {
          host.pushLog(`[记忆] 条目 ${target.id} 已被用户锁定，拒绝删除`)
          return { ok: false, error: `该条记忆（${target.id}）已被用户锁定，不可删除` }
        }
        mem.items = mem.items.filter((m) => m.id !== target.id)
        host.emitWidgetSync(mem.nodeId, 'items', JSON.stringify(mem.items))
        host.pushLog(`[记忆] 删除记忆 ${target.id}`)
        return { ok: true, deletedId: target.id, count: mem.items.length }
      },
    })
  }


  // 2.7 SQLite Vector Knowledge Base tools
  if (host.kbTools.length > 0) {
    const resolveKb = (kbName?: string) =>
      (kbName ? host.kbTools.find((k) => k.name === kbName) : undefined) ?? host.kbTools[0]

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
        host.pushLog(`[知识库] 检索「${kb.name}」: ${query.slice(0, 40)}…`)
        const res = await searchKb({
          kbId: kb.kbId,
          query,
          topK: topK ?? kb.topK,
          embedConfig: kb.embedConfig,
        })
        host.updateLastLog(`[知识库] 检索「${kb.name}」命中 ${res.hits.length} 条片段`)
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
          host.pushLog(`[知识库] 「${kb.name}」已锁定，拒绝写入`)
          return { ok: false, error: `知识库「${kb.name}」已锁定，不可写入新文档` }
        }
        host.pushLog(`[知识库] 写入「${source}」到「${kb.name}」…`)
        const res = await addKbDocument({
          kbId: kb.kbId,
          source,
          content,
          chunkSize: kb.chunkSize,
          chunkOverlap: kb.chunkOverlap,
          embedConfig: kb.embedConfig,
        })
        host.emitWidgetSync(kb.nodeId, 'kbRev', String(Date.now()))
        host.updateLastLog(`[知识库] 已入库「${source}」（${res.doc.chunkCount} 个分块）`)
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
        host.emitWidgetSync(kb.nodeId, 'kbRev', String(Date.now()))
        host.pushLog(`[知识库] 删除文档 ${docId}`)
        return { ok: true, deletedDocId: docId }
      },
    })
  }


  // 2.9 Task List (任务列表) CRUD tools
  if (host.taskListTools.length > 0) {
    const resolveTaskList = (tableName?: string) =>
      (tableName
        ? host.taskListTools.find((t) => t.tableName === tableName || t.name === tableName)
        : undefined) ?? host.taskListTools[0]

    const deleteByPath = (target: unknown, segments: string[], idx: number): void => {
      if (target == null || typeof target !== 'object') return
      if (Array.isArray(target)) {
        for (const item of target) deleteByPath(item, segments, idx)
        return
      }
      const obj = target as Record<string, unknown>
      const key = segments[idx]
      if (!key) return
      if (idx === segments.length - 1) {
        delete obj[key]
        return
      }
      if (key in obj) {
        deleteByPath(obj[key], segments, idx + 1)
      }
    }

    const stripInputDataFields = (raw: string, excludeFields?: string[]): string => {
      if (!excludeFields || excludeFields.length === 0) return raw
      if (excludeFields.includes('*')) return '{}'
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        return raw
      }
      if (parsed == null || typeof parsed !== 'object') return raw
      for (const field of excludeFields) {
        const segments = field
          .split('.')
          .map((s) => s.trim())
          .filter(Boolean)
        if (segments.length > 0) {
          deleteByPath(parsed, segments, 0)
        }
      }
      return JSON.stringify(parsed)
    }

    const sanitizeTasks = <T extends { table_name?: string; input_data: string }>(
      items: T[],
      fallbackTool?: (typeof host.taskListTools)[number],
    ): T[] =>
      items.map((item) => {
        const matched =
          (item.table_name
            ? host.taskListTools.find((t) => t.tableName === item.table_name)
            : undefined) ?? fallbackTool
        const excludes = matched?.excludeInputFields
        if (!excludes || excludes.length === 0) return item
        return {
          ...item,
          input_data: stripInputDataFields(item.input_data, excludes),
        }
      })

    const taskStateEnum = z.enum(['pending', 'running', 'success', 'failed', 'expired', 'canceled'])

    tools.batch_query_tasks = tool({
      description:
        '批量查询已连入「任务列表」中的任务（支持按多状态 states、多任务 ids、多实体 e_ids、日期、关键词筛选；自动将超期任务标为 expired 并计算 ready）。',
      inputSchema: z.object({
        tableName: z.string().optional().describe('任务列表组件名；仅连接 1 个时可省略'),
        tableNames: z.array(z.string()).optional().describe('可选：同时查询多个任务列表'),
        ids: z.array(z.string()).optional().describe('可选：按多个任务 id 批量查询'),
        e_ids: z.array(z.string()).optional().describe('可选：按多个实体 e_id 批量查询'),
        states: z.array(taskStateEnum).optional().describe('可选：按多个状态批量筛选'),
        state: taskStateEnum.optional().describe('可选：按单个状态筛选'),
        date: z.string().optional().describe('按日期 YYYY-MM-dd 筛选'),
        keyword: z.string().optional().describe('按任务名/id/e_id/数据关键词筛选'),
        readyOnly: z.boolean().optional().describe('true 时仅返回当前已满足时间与前置条件、可直接执行的 pending 任务'),
        limit: z.number().int().min(1).max(500).optional().describe('最多返回条数，默认 200'),
      }),
      execute: async ({ tableName, tableNames, ids, e_ids, states, state, date, keyword, readyOnly, limit }) => {
        const target = resolveTaskList(tableName)
        const tbl = target?.tableName ?? tableName ?? '任务列表'
        const resolvedTables = tableNames?.length
          ? tableNames.map((n) => resolveTaskList(n)?.tableName ?? n)
          : undefined
        const items = listTasks({
          tableName: resolvedTables ? undefined : tbl,
          tableNames: resolvedTables,
          ids,
          eIds: e_ids,
          states,
          state,
          date,
          keyword,
          readyOnly,
          limit,
        })
        const sanitized = sanitizeTasks(items, target)
        host.pushLog(`[任务列表] 批量查询「${resolvedTables?.join(', ') || tbl}」命中 ${sanitized.length} 条`)
        return { ok: true, tableName: resolvedTables?.join(', ') || tbl, count: sanitized.length, tasks: sanitized }
      },
    })

    if (host.taskListTools.some((t) => !t.locked && t.canCreateTask)) {
    tools.batch_create_tasks = tool({
      description:
        '向已开启「创建任务」权限的「任务列表」中批量新增任务（1~200 条单事务原子写入；无 opening 时 deadline 默认 创建时间+24h；有 opening 时默认 opening+24h）。',
      inputSchema: z.object({
        tableName: z.string().optional().describe('默认任务列表组件名；仅连接 1 个时可省略'),
        tasks: z
          .array(
            z.object({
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
              write_back_output: z.boolean().optional().describe('是否需要回写输出 output_data，默认 false（不需要）'),
              retry_count: z.number().int().min(0).optional().describe('重试次数，默认 0'),
              state: taskStateEnum.optional().describe('初始状态，默认 pending'),
              deadline: z.string().optional().describe('截止时间 YYYY-MM-dd HH:mm:ss（留空自动按规则计算）'),
            }),
          )
          .min(1)
          .max(200)
          .describe('待批量新增的任务数组'),
      }),
      execute: async ({ tableName, tasks }) => {
        const target = resolveTaskList(tableName)
        if (target?.locked) {
          return { ok: false, error: `任务列表「${target.name}」已锁定，不可新增任务` }
        }
        if (target && !target.canCreateTask) {
          return { ok: false, error: `任务列表「${target.name}」未开启「创建任务」权限，仅允许查询和修改任务` }
        }
        const tbl = target?.tableName ?? tableName ?? '任务列表'
        const items = createTasksBatch(
          tasks.map((t) => {
            if (t.write_back_output !== true) {
              const { output_data: _ignored, ...rest } = t
              return { ...rest, write_back_output: false, table_name: tbl }
            }
            return { ...t, table_name: tbl }
          }),
        )
        if (target) host.emitWidgetSync(target.nodeId, 'taskRev', String(Date.now()))
        broadcastLivePatches([{ nodeId: '__ALL__', key: '__TASKS_CHANGED__', value: tbl }])
        const sanitized = sanitizeTasks(items, target)
        host.pushLog(`[任务列表] 批量新增 ${sanitized.length} 条任务到「${tbl}」`)
        return { ok: true, count: sanitized.length, tasks: sanitized }
      },
    })
    }

    if (host.taskListTools.some((t) => !t.locked)) {
    const setByPath = (target: Record<string, unknown>, segments: string[], val: unknown): void => {
      let cur: Record<string, unknown> = target
      for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i]
        const next = cur[seg]
        if (next == null || typeof next !== 'object' || Array.isArray(next)) {
          cur[seg] = {}
        }
        cur = cur[seg] as Record<string, unknown>
      }
      const last = segments[segments.length - 1]
      if (last) cur[last] = val
    }

    const ALLOWED_TASK_FIELDS = new Set([
      'e_id',
      'task_name',
      'date',
      'opening',
      'pre_task_table',
      'pre_id',
      'pre_state',
      'input_data',
      'output_data',
      'extra_dict',
      'write_back_output',
      'retry_count',
      'state',
      'deadline',
    ])

    const JSON_TASK_FIELDS = new Set(['input_data', 'output_data', 'extra_dict'])

    tools.update_task = tool({
      description:
        '修改「任务列表」中的某一条任务：支持两种模式——mode="patch"（默认，仅修改指定字段，支持通过 field + value 精准修改单个顶层字段或 input_data.xxx / output_data.xxx / extra_dict.xxx 嵌套 JSON 字段，也支持直接传任意顶层字段局部更新）和 mode="replace"（覆盖整个任务，保留 id/table_name/created_at，其余未传字段重置为默认值）。',
      inputSchema: z.object({
        tableName: z.string().optional().describe('任务列表组件名；仅连接 1 个时可省略'),
        id: z.string().describe('要修改的任务 id'),
        mode: z
          .enum(['patch', 'replace'])
          .optional()
          .default('patch')
          .describe('修改模式：patch=局部修改某个或多个字段（默认）；replace=覆盖整个任务'),
        field: z
          .string()
          .optional()
          .describe(
            'mode="patch" 时可选：要修改的单个字段名或嵌套路径（如 "state"、"task_name"、"deadline"、"input_data.aspectRatio"、"extra_dict.note"）',
          ),
        value: z
          .unknown()
          .optional()
          .describe('与 field 配合使用的新字段值（字符串、数字、布尔值、对象或数组）'),
        e_id: z.string().optional().describe('对应实体 id（字符串）'),
        task_name: z.string().optional().describe('任务名'),
        date: z.string().optional().describe('任务日期 YYYY-MM-dd'),
        opening: z.string().optional().describe('开始时间 YYYY-MM-dd HH:mm:ss（空表示随时可执行）'),
        pre_task_table: z.string().optional().describe('前置任务组件名（空表示无前置）'),
        pre_id: z.string().optional().describe('前置任务 id'),
        pre_state: z.union([taskStateEnum, z.literal('')]).optional().describe('前置任务需达到的状态（空字符串表示清空）'),
        input_data: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe('启动数据 JSON 字符串或对象'),
        output_data: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe('结束数据 JSON 字符串或对象'),
        extra_dict: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe('附加信息 JSON 字符串或对象'),
        write_back_output: z.boolean().optional().describe('是否需要回写输出 output_data'),
        retry_count: z.number().int().min(0).optional().describe('重试次数（非负整数）'),
        state: taskStateEnum.optional().describe('任务状态'),
        deadline: z.string().optional().describe('截止时间 YYYY-MM-dd HH:mm:ss'),
      }),
      execute: async ({
        tableName,
        id,
        mode = 'patch',
        field,
        value,
        e_id,
        task_name,
        date,
        opening,
        pre_task_table,
        pre_id,
        pre_state,
        input_data,
        output_data,
        extra_dict,
        write_back_output,
        retry_count,
        state,
        deadline,
      }) => {
        const cleanId = String(id ?? '').trim()
        if (!cleanId) {
          return { ok: false, error: '请提供要修改的任务 id' }
        }
        const existing = getTaskById(cleanId)
        if (!existing) {
          return { ok: false, error: `未找到任务（id=${cleanId}）` }
        }
        const target =
          (tableName ? resolveTaskList(tableName) : undefined) ??
          host.taskListTools.find((t) => t.tableName === existing.table_name) ??
          resolveTaskList()
        if (target?.locked) {
          return { ok: false, error: `任务列表「${target.name}」已锁定，不可修改任务` }
        }

        if (mode === 'replace') {
          const allowWriteBack = write_back_output === true
          const nextData: UpdateTaskPatch = {
            e_id,
            task_name,
            date,
            opening,
            pre_task_table,
            pre_id,
            pre_state,
            input_data,
            output_data: allowWriteBack ? output_data : '{}',
            extra_dict,
            write_back_output: allowWriteBack,
            retry_count,
            state,
            deadline,
          }
          const replaced = replaceTask(cleanId, nextData)
          if (!replaced) {
            return { ok: false, error: `覆盖任务失败（id=${cleanId}）` }
          }
          const tbl = target?.tableName ?? existing.table_name ?? tableName ?? ''
          if (target) host.emitWidgetSync(target.nodeId, 'taskRev', String(Date.now()))
          broadcastLivePatches([{ nodeId: '__ALL__', key: '__TASKS_CHANGED__', value: tbl || '*' }])
          const sanitized = sanitizeTasks([replaced], target)[0]
          host.pushLog(`[任务列表] 覆盖任务「${sanitized.task_name}」(${cleanId})`)
          return { ok: true, mode: 'replace', task: sanitized }
        }

        // patch 模式：合并显式传入的字段和 field/value
        const patch: UpdateTaskPatch = {}
        if (e_id !== undefined) patch.e_id = e_id
        if (task_name !== undefined) patch.task_name = task_name
        if (date !== undefined) patch.date = date
        if (opening !== undefined) patch.opening = opening
        if (pre_task_table !== undefined) patch.pre_task_table = pre_task_table
        if (pre_id !== undefined) patch.pre_id = pre_id
        if (pre_state !== undefined) patch.pre_state = pre_state
        if (input_data !== undefined) patch.input_data = input_data
        if (output_data !== undefined) patch.output_data = output_data
        if (extra_dict !== undefined) patch.extra_dict = extra_dict
        if (write_back_output !== undefined) patch.write_back_output = write_back_output
        if (retry_count !== undefined) patch.retry_count = retry_count
        if (state !== undefined) patch.state = state
        if (deadline !== undefined) patch.deadline = deadline

        const cleanField = (field ?? '').trim()
        if (cleanField) {
          const dotIdx = cleanField.indexOf('.')
          if (dotIdx > 0) {
            const rootField = cleanField.slice(0, dotIdx).trim()
            const subPath = cleanField
              .slice(dotIdx + 1)
              .split('.')
              .map((s) => s.trim())
              .filter(Boolean)
            if (!JSON_TASK_FIELDS.has(rootField) || subPath.length === 0) {
              return {
                ok: false,
                error: `嵌套字段路径仅支持 input_data.* / output_data.* / extra_dict.*（当前：${cleanField}）`,
              }
            }
            const baseRaw =
              (patch[rootField as 'input_data' | 'output_data' | 'extra_dict'] ??
                existing[rootField as 'input_data' | 'output_data' | 'extra_dict']) ||
              '{}'
            let parsedObj: Record<string, unknown> = {}
            if (typeof baseRaw === 'string') {
              try {
                const parsed = JSON.parse(baseRaw)
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  parsedObj = parsed as Record<string, unknown>
                }
              } catch {
                parsedObj = {}
              }
            } else if (baseRaw && typeof baseRaw === 'object' && !Array.isArray(baseRaw)) {
              parsedObj = { ...(baseRaw as Record<string, unknown>) }
            }
            setByPath(parsedObj, subPath, value)
            patch[rootField as 'input_data' | 'output_data' | 'extra_dict'] = JSON.stringify(parsedObj)
          } else {
            if (!ALLOWED_TASK_FIELDS.has(cleanField)) {
              return {
                ok: false,
                error: `不支持修改字段「${cleanField}」，可选字段：${Array.from(ALLOWED_TASK_FIELDS).join(', ')}`,
              }
            }
            ;(patch as Record<string, unknown>)[cleanField] = value
          }
        }

        if (Object.keys(patch).length === 0) {
          return { ok: false, error: '请提供要修改的字段（如 field + value，或直接传入具体字段）' }
        }

        const allowWriteBack =
          typeof patch.write_back_output === 'boolean'
            ? patch.write_back_output
            : existing.write_back_output === true
        if (!allowWriteBack && 'output_data' in patch) {
          delete patch.output_data
          if (Object.keys(patch).length === 0) {
            return {
              ok: false,
              error: `该任务（id=${cleanId}）未开启 write_back_output，不允许回写 output_data`,
            }
          }
        }

        const updated = updateTask(cleanId, patch)
        if (!updated) {
          return { ok: false, error: `修改任务失败（id=${cleanId}）` }
        }
        const tbl = target?.tableName ?? existing.table_name ?? tableName ?? ''
        if (target) host.emitWidgetSync(target.nodeId, 'taskRev', String(Date.now()))
        broadcastLivePatches([{ nodeId: '__ALL__', key: '__TASKS_CHANGED__', value: tbl || '*' }])
        const sanitized = sanitizeTasks([updated], target)[0]
        const changedKeys = cleanField ? [cleanField] : Object.keys(patch)
        host.pushLog(`[任务列表] 修改任务「${sanitized.task_name}」(${cleanId}) 字段：${changedKeys.join(', ')}`)
        return { ok: true, mode: 'patch', changedFields: changedKeys, task: sanitized }
      },
    })

    tools.batch_update_tasks = tool({
      description:
        '批量修改任务（支持 items 逐条传不同字段修改，或传 ids + patch 统一批量改状态/数据，单事务原子写入）。',
      inputSchema: z.object({
        tableName: z.string().optional().describe('任务列表组件名；仅连接 1 个时可省略'),
        items: z
          .array(
            z.object({
              id: z.string().describe('任务 id'),
              state: taskStateEnum.optional(),
              output_data: z.string().optional().describe('结束数据 JSON 字符串'),
              input_data: z.string().optional(),
              extra_dict: z.string().optional(),
              write_back_output: z.boolean().optional().describe('是否需要回写输出 output_data'),
              retry_count: z.number().int().min(0).optional().describe('重试次数'),
              task_name: z.string().optional(),
              opening: z.string().optional(),
              deadline: z.string().optional(),
            }),
          )
          .optional()
          .describe('逐条修改列表（每条可含不同字段）'),
        ids: z.array(z.string()).optional().describe('统一批量修改的任务 id 列表（与 patch 配合使用）'),
        patch: z
          .object({
            state: taskStateEnum.optional(),
            output_data: z.string().optional(),
            input_data: z.string().optional(),
            extra_dict: z.string().optional(),
            write_back_output: z.boolean().optional().describe('是否需要回写输出 output_data'),
            retry_count: z.number().int().min(0).optional().describe('重试次数'),
            task_name: z.string().optional(),
            opening: z.string().optional(),
            deadline: z.string().optional(),
          })
          .optional()
          .describe('与 ids 配合使用的统一更新字段'),
      }),
      execute: async ({ tableName, items, ids, patch }) => {
        const target = resolveTaskList(tableName)
        if (target?.locked) {
          return { ok: false, error: `任务列表「${target.name}」已锁定，不可修改任务` }
        }
        const rawEntries: Array<{ id: string; patch: Record<string, unknown> }> = []
        if (Array.isArray(items) && items.length > 0) {
          for (const it of items) {
            const { id, ...rest } = it
            rawEntries.push({ id, patch: rest })
          }
        } else if (Array.isArray(ids) && ids.length > 0 && patch) {
          for (const id of ids) rawEntries.push({ id, patch: { ...patch } })
        }
        if (rawEntries.length === 0) {
          return { ok: false, error: '请提供 items 或 ids + patch' }
        }
        // 按每条任务自身的 write_back_output 字段决定是否允许回写 output_data（默认 false 不回写）
        const existingMap = new Map(
          listTasks({
            ids: rawEntries.map((e) => e.id),
            includeDeleted: true,
            retentionHours: 0,
          }).map((t) => [t.id, t]),
        )
        const entries = rawEntries.map(({ id, patch: p }) => {
          const allowWriteBack =
            typeof p.write_back_output === 'boolean'
              ? p.write_back_output
              : existingMap.get(id)?.write_back_output === true
          if (!allowWriteBack && 'output_data' in p) {
            const { output_data: _ignored, ...rest } = p
            return { id, patch: rest }
          }
          return { id, patch: p }
        })
        const { updated, missingIds } = updateTasksBatch(entries)
        const tbl = target?.tableName ?? tableName ?? ''
        if (target) host.emitWidgetSync(target.nodeId, 'taskRev', String(Date.now()))
        broadcastLivePatches([{ nodeId: '__ALL__', key: '__TASKS_CHANGED__', value: tbl || '*' }])
        const sanitized = sanitizeTasks(updated, target)
        host.pushLog(`[任务列表] 批量修改 ${sanitized.length} 条任务${missingIds.length ? `（${missingIds.length} 条未找到）` : ''}`)
        return { ok: true, count: sanitized.length, tasks: sanitized, missingIds }
      },
    })

    if (host.taskListTools.some((t) => !t.locked && t.canCreateTask)) {
    tools.batch_delete_tasks = tool({
      description: '按任务 id 列表批量删除任务（单事务原子删除，仅对已开启「创建任务」权限的任务列表可用）。',
      inputSchema: z.object({
        tableName: z.string().optional(),
        ids: z.array(z.string()).min(1).max(200).describe('待删除的任务 id 数组'),
      }),
      execute: async ({ tableName, ids }) => {
        const target = resolveTaskList(tableName)
        if (target?.locked) {
          return { ok: false, error: `任务列表「${target.name}」已锁定，不可删除任务` }
        }
        if (target && !target.canCreateTask) {
          return { ok: false, error: `任务列表「${target.name}」未开启「创建任务」权限，仅允许查询和修改任务` }
        }
        const res = deleteTasksBatch(ids)
        const tbl = target?.tableName ?? tableName ?? ''
        if (target) host.emitWidgetSync(target.nodeId, 'taskRev', String(Date.now()))
        broadcastLivePatches([{ nodeId: '__ALL__', key: '__TASKS_CHANGED__', value: tbl || '*' }])
        host.pushLog(`[任务列表] 批量删除 ${res.deleted} 条任务`)
        return { ok: true, ...res }
      },
    })
    }
    }
  }


  // 2.10 Text Tree (文本树) read/write tools
  if (host.textTreeTools.length > 0) {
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
      (treeName ? host.textTreeTools.find((t) => t.name === treeName) : undefined) ??
      host.textTreeTools[0]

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
          host.emitWidgetSync(target.nodeId, 'treeJson', target.treeJson)
          host.pushLog(`[文本树] 更新节点「${existing.title}」`)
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
        host.emitWidgetSync(target.nodeId, 'treeJson', target.treeJson)
        host.pushLog(`[文本树] 新增节点「${newNode.title}」`)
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
        host.emitWidgetSync(target.nodeId, 'treeJson', target.treeJson)
        host.pushLog(`[文本树] 已写入 ${nextNodes.length} 个根节点到「${target.name}」`)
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
        host.emitWidgetSync(target.nodeId, 'treeJson', target.treeJson)
        host.pushLog(`[文本树] 已删除节点「${found.title}」`)
        return { ok: true, deletedId: id }
      },
    })
  }

  // 2.10b Text Input (文本输入) read/write tools
  if (host.textInputTools.length > 0) {
    type MultiItem = { id: string; key: string; value: string }
    const parseItems = (raw: string): MultiItem[] => {
      if (!raw.trim()) return []
      try {
        const parsed = JSON.parse(raw) as unknown
        if (!Array.isArray(parsed)) return []
        return parsed
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((x, idx) => ({
            id: String(x.id ?? `t-${Date.now()}-${idx + 1}`),
            key: String(x.key ?? ''),
            value: String(x.value ?? ''),
          }))
      } catch {
        return []
      }
    }
    const resolveTextInput = (nodeName?: string) =>
      (nodeName ? host.textInputTools.find((t) => t.name === nodeName) : undefined) ??
      host.textInputTools[0]

    tools.read_text_input = tool({
      description: '读取已连入「文本输入」节点的当前内容（支持单文本和多文本 Key-Value 模式）。',
      inputSchema: z.object({
        nodeName: z.string().optional().describe('文本输入节点名称；仅连接 1 个时可省略'),
      }),
      execute: async ({ nodeName }) => {
        const target = resolveTextInput(nodeName)
        if (!target) return { ok: false, error: '未找到已连入的文本输入节点' }
        const items = parseItems(target.itemsJson)
        if (items.length >= 2) {
          return {
            ok: true,
            nodeName: target.name,
            locked: target.locked,
            mode: 'multi',
            items: items.map((it) => ({ key: it.key, value: it.value })),
          }
        }
        return {
          ok: true,
          nodeName: target.name,
          locked: target.locked,
          mode: 'single',
          text: target.text,
        }
      },
    })

    if (host.textInputTools.some((t) => !t.locked)) {
      tools.write_text_input = tool({
        description:
          '修改已连入「文本输入」节点的内容并实时同步到画布。支持单文本覆盖/追加、按 key 修改或新增多文本项，或传入 items 数组批量设置。',
        inputSchema: z.object({
          nodeName: z.string().optional().describe('文本输入节点名称；仅连接 1 个时可省略'),
          text: z.string().optional().describe('写入的文本内容（单文本模式，或配合 key 修改指定项）'),
          key: z.string().optional().describe('多文本模式下指定要修改或新增的 Key'),
          mode: z.enum(['replace', 'append']).optional().describe('写入模式：replace 覆盖（默认），append 追加'),
          items: z
            .array(z.object({ key: z.string(), value: z.string() }))
            .optional()
            .describe('批量覆盖所有项（>=2 项自动切换多文本模式，1 项切回单文本模式，空数组清空）'),
        }),
        execute: async ({ nodeName, text, key, mode, items }) => {
          const target = resolveTextInput(nodeName)
          if (!target) return { ok: false, error: '未找到已连入的文本输入节点' }
          if (target.locked) {
            return { ok: false, error: `文本输入「${target.name}」为只读或已锁定，不可修改` }
          }
          const writeMode = mode ?? 'replace'

          if (items !== undefined) {
            if (items.length <= 1) {
              const only = items[0]?.value ?? ''
              target.itemsJson = ''
              target.text = only
            } else {
              const next: MultiItem[] = items.map((it, idx) => ({
                id: `t-${Date.now()}-${idx + 1}`,
                key: it.key.trim() || `文本${idx + 1}`,
                value: it.value,
              }))
              target.itemsJson = JSON.stringify(next)
              target.text = next[0]?.value ?? ''
            }
            host.emitWidgetSync(target.nodeId, 'items', target.itemsJson)
            host.emitWidgetSync(target.nodeId, 'text', target.text)
            host.pushLog(`[文本输入] 已更新「${target.name}」（共 ${items.length} 项）`)
            return { ok: true, nodeName: target.name, mode: items.length >= 2 ? 'multi' : 'single', count: items.length }
          }

          const incomingText = text ?? ''
          const existingItems = parseItems(target.itemsJson)
          const cleanKey = key?.trim()

          if (cleanKey) {
            if (existingItems.length >= 2) {
              const idx = existingItems.findIndex((it) => it.key.trim() === cleanKey)
              if (idx >= 0) {
                existingItems[idx].value =
                  writeMode === 'append' && existingItems[idx].value
                    ? `${existingItems[idx].value}\n${incomingText}`
                    : incomingText
              } else {
                existingItems.push({
                  id: `t-${Date.now()}-${existingItems.length + 1}`,
                  key: cleanKey,
                  value: incomingText,
                })
              }
              target.itemsJson = JSON.stringify(existingItems)
              target.text = existingItems[0]?.value ?? ''
            } else {
              const baseTitle = target.name || '文本'
              if (target.text.trim() && cleanKey !== baseTitle) {
                const next: MultiItem[] = [
                  { id: `t-${Date.now()}-1`, key: baseTitle, value: target.text },
                  { id: `t-${Date.now()}-2`, key: cleanKey, value: incomingText },
                ]
                target.itemsJson = JSON.stringify(next)
                target.text = next[0].value
              } else {
                target.itemsJson = ''
                target.text =
                  writeMode === 'append' && target.text ? `${target.text}\n${incomingText}` : incomingText
              }
            }
            host.emitWidgetSync(target.nodeId, 'items', target.itemsJson)
            host.emitWidgetSync(target.nodeId, 'text', target.text)
            host.pushLog(`[文本输入] 已更新「${target.name}」Key=${cleanKey}`)
            return { ok: true, nodeName: target.name, key: cleanKey }
          }

          // No key specified: update single text (or first item if in multi mode)
          if (existingItems.length >= 2) {
            existingItems[0].value =
              writeMode === 'append' && existingItems[0].value
                ? `${existingItems[0].value}\n${incomingText}`
                : incomingText
            target.itemsJson = JSON.stringify(existingItems)
            target.text = existingItems[0].value
          } else {
            target.itemsJson = ''
            target.text =
              writeMode === 'append' && target.text ? `${target.text}\n${incomingText}` : incomingText
          }
          host.emitWidgetSync(target.nodeId, 'items', target.itemsJson)
          host.emitWidgetSync(target.nodeId, 'text', target.text)
          host.pushLog(`[文本输入] 已更新「${target.name}」（${target.text.length} 字符）`)
          return { ok: true, nodeName: target.name, length: target.text.length }
        },
      })
    }
  }

  // 2.10c Image Input (图片输入) read/write tools
  if (host.imageInputTools.length > 0) {
    type MultiItem = { id: string; key: string; value: string }
    const parseItems = (raw: string): MultiItem[] => {
      if (!raw.trim()) return []
      try {
        const parsed = JSON.parse(raw) as unknown
        if (!Array.isArray(parsed)) return []
        return parsed
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((x, idx) => ({
            id: String(x.id ?? `img-${Date.now()}-${idx + 1}`),
            key: String(x.key ?? ''),
            value: String(x.value ?? ''),
          }))
      } catch {
        return []
      }
    }
    const summarizeImageRef = (raw: string): string => {
      const s = raw.trim()
      if (!s) return ''
      if (s.startsWith('data:')) {
        const mimeMatch = /^data:([^;,]+)/i.exec(s)
        const kb = Math.max(1, Math.round((s.length * 0.75) / 1024))
        return `[data-url: ${mimeMatch?.[1] ?? 'image'}, ~${kb}KB]`
      }
      return s
    }
    const normalizeImageSource = async (
      raw: string,
      target: { nodeId: string; name: string },
    ): Promise<string> => {
      const s = raw.trim()
      if (!s) return ''
      if (
        s.startsWith('artifact://') ||
        s.startsWith('/api/media/') ||
        s.startsWith('http://') ||
        s.startsWith('https://') ||
        s.startsWith('data:')
      ) {
        return s
      }
      const unquoted = s.replace(/^["']|["']$/g, '')
      if (existsSync(unquoted)) {
        try {
          const saved = await saveStructuredMaterial({
            filename: basename(unquoted) || 'image.png',
            source: unquoted,
            componentName: target.name,
            componentId: target.nodeId,
          })
          if (saved.mediaUrl) return saved.mediaUrl
        } catch {
          /* fall back to raw string */
        }
      }
      return s
    }
    const resolveImageInput = (nodeName?: string) =>
      (nodeName ? host.imageInputTools.find((t) => t.name === nodeName) : undefined) ??
      host.imageInputTools[0]

    tools.read_image_input = tool({
      description: '读取已连入「图片输入」节点的当前图片信息（支持单图和多图 Key-Value 模式）。',
      inputSchema: z.object({
        nodeName: z.string().optional().describe('图片输入节点名称；仅连接 1 个时可省略'),
      }),
      execute: async ({ nodeName }) => {
        const target = resolveImageInput(nodeName)
        if (!target) return { ok: false, error: '未找到已连入的图片输入节点' }
        const items = parseItems(target.itemsJson)
        if (items.length >= 2) {
          return {
            ok: true,
            nodeName: target.name,
            locked: target.locked,
            mode: 'multi',
            items: items.map((it) => ({
              key: it.key,
              imageUrl: summarizeImageRef(it.value),
              hasImage: Boolean(it.value.trim()),
            })),
          }
        }
        return {
          ok: true,
          nodeName: target.name,
          locked: target.locked,
          mode: 'single',
          imageUrl: summarizeImageRef(target.file),
          hasImage: Boolean(target.file.trim()),
        }
      },
    })

    if (host.imageInputTools.some((t) => !t.locked)) {
      tools.write_image_input = tool({
        description:
          '修改已连入「图片输入」节点的图片并实时同步到画布。支持传入 /api/media/...、http(s) URL 或本机图片路径（自动归档到素材目录）；传空字符串可清空。',
        inputSchema: z.object({
          nodeName: z.string().optional().describe('图片输入节点名称；仅连接 1 个时可省略'),
          imageUrl: z.string().optional().describe('图片 URL 或本机路径（单图模式，或配合 key 修改指定项；空字符串表示清空）'),
          key: z.string().optional().describe('多图模式下指定要修改或新增的 Key'),
          items: z
            .array(z.object({ key: z.string(), imageUrl: z.string() }))
            .optional()
            .describe('批量覆盖所有图片项（>=2 项切换多图模式，1 项切回单图模式，空数组清空）'),
        }),
        execute: async ({ nodeName, imageUrl, key, items }) => {
          const target = resolveImageInput(nodeName)
          if (!target) return { ok: false, error: '未找到已连入的图片输入节点' }
          if (target.locked) {
            return { ok: false, error: `图片输入「${target.name}」为只读或已锁定，不可修改` }
          }

          if (items !== undefined) {
            if (items.length <= 1) {
              const only = items[0] ? await normalizeImageSource(items[0].imageUrl, target) : ''
              target.itemsJson = ''
              target.file = only
            } else {
              const next: MultiItem[] = []
              for (let idx = 0; idx < items.length; idx++) {
                const normalized = await normalizeImageSource(items[idx].imageUrl, target)
                next.push({
                  id: `img-${Date.now()}-${idx + 1}`,
                  key: items[idx].key.trim() || `图片${idx + 1}`,
                  value: normalized,
                })
              }
              target.itemsJson = JSON.stringify(next)
              target.file = next.find((it) => it.value.trim())?.value ?? ''
            }
            host.emitWidgetSync(target.nodeId, 'items', target.itemsJson)
            host.emitWidgetSync(target.nodeId, 'file', target.file)
            host.pushLog(`[图片输入] 已更新「${target.name}」（共 ${items.length} 张）`)
            return { ok: true, nodeName: target.name, mode: items.length >= 2 ? 'multi' : 'single', count: items.length }
          }

          const normalized = await normalizeImageSource(imageUrl ?? '', target)
          const existingItems = parseItems(target.itemsJson)
          const cleanKey = key?.trim()

          if (cleanKey) {
            if (existingItems.length >= 2) {
              const idx = existingItems.findIndex((it) => it.key.trim() === cleanKey)
              if (idx >= 0) {
                existingItems[idx].value = normalized
              } else {
                existingItems.push({
                  id: `img-${Date.now()}-${existingItems.length + 1}`,
                  key: cleanKey,
                  value: normalized,
                })
              }
              target.itemsJson = JSON.stringify(existingItems)
              target.file = existingItems.find((it) => it.value.trim())?.value ?? ''
            } else {
              const baseTitle = target.name || '图片'
              if (target.file.trim() && cleanKey !== baseTitle) {
                const next: MultiItem[] = [
                  { id: `img-${Date.now()}-1`, key: baseTitle, value: target.file },
                  { id: `img-${Date.now()}-2`, key: cleanKey, value: normalized },
                ]
                target.itemsJson = JSON.stringify(next)
                target.file = next.find((it) => it.value.trim())?.value ?? ''
              } else {
                target.itemsJson = ''
                target.file = normalized
              }
            }
            host.emitWidgetSync(target.nodeId, 'items', target.itemsJson)
            host.emitWidgetSync(target.nodeId, 'file', target.file)
            host.pushLog(`[图片输入] 已更新「${target.name}」Key=${cleanKey}`)
            return { ok: true, nodeName: target.name, key: cleanKey, imageUrl: summarizeImageRef(normalized) }
          }

          if (existingItems.length >= 2) {
            existingItems[0].value = normalized
            target.itemsJson = JSON.stringify(existingItems)
            target.file = existingItems.find((it) => it.value.trim())?.value ?? ''
          } else {
            target.itemsJson = ''
            target.file = normalized
          }
          host.emitWidgetSync(target.nodeId, 'items', target.itemsJson)
          host.emitWidgetSync(target.nodeId, 'file', target.file)
          host.pushLog(`[图片输入] 已更新「${target.name}」`)
          return { ok: true, nodeName: target.name, imageUrl: summarizeImageRef(normalized) }
        },
      })
    }
  }

  // 2.10d Prompt Template (提示词模板) read/write tools
  if (host.promptTemplateTools.length > 0) {
    const resolvePromptTemplate = (nodeName?: string) =>
      (nodeName ? host.promptTemplateTools.find((t) => t.name === nodeName) : undefined) ??
      host.promptTemplateTools[0]

    tools.read_prompt_template = tool({
      description: '读取已连入「提示词模板」节点的当前模板文本及可用上游变量列表。',
      inputSchema: z.object({
        nodeName: z.string().optional().describe('提示词模板节点名称；仅连接 1 个时可省略'),
      }),
      execute: async ({ nodeName }) => {
        const target = resolvePromptTemplate(nodeName)
        if (!target) return { ok: false, error: '未找到已连入的提示词模板节点' }
        return {
          ok: true,
          nodeName: target.name,
          locked: target.locked,
          template: target.template,
          upstreamVariables: target.upstreamVariables,
        }
      },
    })

    if (host.promptTemplateTools.some((t) => !t.locked)) {
      tools.write_prompt_template = tool({
        description:
          '修改已连入「提示词模板」节点的模板内容并实时同步到画布。支持全量覆盖（replace）、末尾追加（append）或局部文本替换（patch）。',
        inputSchema: z.object({
          nodeName: z.string().optional().describe('提示词模板节点名称；仅连接 1 个时可省略'),
          mode: z
            .enum(['replace', 'append', 'patch'])
            .optional()
            .describe('修改模式：replace 全量覆盖（默认），append 末尾追加，patch 局部替换'),
          template: z.string().optional().describe('replace/append 模式下要写入的模板文本'),
          search: z.string().optional().describe('patch 模式下要查找替换的原片段'),
          replaceWith: z.string().optional().describe('patch 模式下替换后的新片段'),
        }),
        execute: async ({ nodeName, mode, template, search, replaceWith }) => {
          const target = resolvePromptTemplate(nodeName)
          if (!target) return { ok: false, error: '未找到已连入的提示词模板节点' }
          if (target.locked) {
            return { ok: false, error: `提示词模板「${target.name}」为只读或已锁定，不可修改` }
          }
          const writeMode = mode ?? 'replace'
          if (writeMode === 'patch') {
            if (!search) {
              return { ok: false, error: 'patch 模式必须提供 search 参数' }
            }
            if (!target.template.includes(search)) {
              return { ok: false, error: '未在当前模板中找到指定的 search 文本' }
            }
            target.template = target.template.replace(search, replaceWith ?? '')
          } else if (writeMode === 'append') {
            const extra = template ?? ''
            target.template = target.template ? `${target.template}\n${extra}` : extra
          } else {
            target.template = template ?? ''
          }
          host.emitWidgetSync(target.nodeId, 'template', target.template)
          host.pushLog(`[提示词模板] 已更新「${target.name}」（${target.template.length} 字符）`)
          return { ok: true, nodeName: target.name, mode: writeMode, length: target.template.length }
        },
      })
    }
  }


  // 2.10e Preview (预览) read-only viewing tool
  if (host.previewTools.length > 0) {
    const resolvePreview = (nodeName?: string) =>
      (nodeName ? host.previewTools.find((t) => t.name === nodeName) : undefined) ??
      host.previewTools[0]

    tools.read_preview = tool({
      description:
        '查看已连入「预览」节点当前展示的内容（支持文本、图片、多图、视频、音频与 HTML）。大文本可通过 offset/limit 分段查看。',
      inputSchema: z.object({
        nodeName: z.string().optional().describe('预览节点名称；仅连接 1 个时可省略'),
        offset: z.number().int().min(0).optional().describe('文本起始字符偏移（默认 0）'),
        limit: z
          .number()
          .int()
          .min(100)
          .max(40000)
          .optional()
          .describe('单次返回的最大字符数（默认 16000）'),
      }),
      execute: async ({ nodeName, offset, limit }) => {
        const target = resolvePreview(nodeName)
        if (!target) return { ok: false, error: '未找到已连入的预览节点' }
        const start = Math.max(0, offset ?? 0)
        const maxLen = Math.min(40000, Math.max(100, limit ?? 16000))
        const fullText = target.text
        const slicedText = fullText ? fullText.slice(start, start + maxLen) : ''
        const hasMore = start + slicedText.length < fullText.length
        const mediaKind = target.video
          ? 'video'
          : target.audio
            ? 'audio'
            : target.images.length > 1
              ? 'images'
              : target.image
                ? 'image'
                : target.html
                  ? 'html'
                  : fullText
                    ? 'text'
                    : 'empty'
        return {
          ok: true,
          nodeName: target.name,
          locked: target.locked,
          mediaKind,
          ...(fullText
            ? {
                text: slicedText,
                totalChars: fullText.length,
                offset: start,
                hasMore,
              }
            : {}),
          ...(target.image ? { image: target.image } : {}),
          ...(target.images.length > 0 ? { images: target.images } : {}),
          ...(target.video ? { video: target.video } : {}),
          ...(target.audio ? { audio: target.audio } : {}),
          ...(target.html ? { html: target.html } : {}),
        }
      },
    })

    if (host.previewTools.some((t) => !t.locked)) {
      const isSingleImageRef = (raw: string): boolean => {
        const t = raw.trim()
        if (!t || /\s/.test(t)) return false
        const low = t.toLowerCase()
        const clean = low.split(/[?#]/)[0]
        return (
          low.startsWith('data:image/') ||
          /^(?:https?:\/\/[^\s]+)?\/api\/media\/(?:ima|img)-[a-z0-9_-]+$/i.test(clean) ||
          /\.(png|jpg|jpeg|webp|gif|svg|bmp|avif)$/.test(clean)
        )
      }
      const isSingleVideoRef = (raw: string): boolean => {
        const t = raw.trim()
        if (!t || /\s/.test(t)) return false
        const low = t.toLowerCase()
        const clean = low.split(/[?#]/)[0]
        return (
          low.startsWith('data:video/') ||
          /^(?:https?:\/\/[^\s]+)?\/api\/media\/vid-[a-z0-9_-]+$/i.test(clean) ||
          /\.(mp4|webm|mov|m4v)$/.test(clean)
        )
      }
      const isSingleAudioRef = (raw: string): boolean => {
        const t = raw.trim()
        if (!t || /\s/.test(t)) return false
        const low = t.toLowerCase()
        const clean = low.split(/[?#]/)[0]
        return (
          low.startsWith('data:audio/') ||
          /^(?:https?:\/\/[^\s]+)?\/api\/media\/aud-[a-z0-9_-]+$/i.test(clean) ||
          /\.(mp3|wav|ogg|m4a|flac)$/.test(clean)
        )
      }
      const isSingleHtmlRef = (raw: string): boolean => {
        const t = raw.trim()
        if (!t || /\s/.test(t)) return false
        const low = t.toLowerCase()
        const clean = low.split(/[?#]/)[0]
        return (
          /^(?:https?:\/\/[^\s]+)?\/api\/media\/htm-[a-z0-9_-]+$/i.test(clean) ||
          /\.html?$/.test(clean)
        )
      }

      const applyPreviewUnifiedContent = (
        target: (typeof host.previewTools)[number],
        nextUnified: string,
      ) => {
        const trimmed = nextUnified.trim()
        const lines = trimmed
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)

        let nextImage = ''
        let nextImages: string[] = []
        let nextVideo = ''
        let nextAudio = ''
        let nextHtml = ''
        let nextText = ''

        if (lines.length > 1 && lines.every((l) => isSingleImageRef(l))) {
          nextImages = lines
          nextImage = lines[0]
        } else if (isSingleVideoRef(trimmed)) {
          nextVideo = trimmed
        } else if (isSingleAudioRef(trimmed)) {
          nextAudio = trimmed
        } else if (isSingleHtmlRef(trimmed)) {
          nextHtml = trimmed
        } else if (isSingleImageRef(trimmed)) {
          nextImage = trimmed
        } else {
          nextText = nextUnified
        }

        target.text = nextText
        target.image = nextImage
        target.images = nextImages
        target.video = nextVideo
        target.audio = nextAudio
        target.html = nextHtml

        const nextOutputs: Record<string, string> = {}
        if (trimmed) nextOutputs.OUT = nextUnified
        if (nextImage) nextOutputs.IMAGE = nextImage
        if (nextImages.length > 0) nextOutputs.IMAGES = JSON.stringify(nextImages)
        if (nextVideo) nextOutputs.VIDEO = nextVideo
        if (nextAudio) nextOutputs.AUDIO = nextAudio
        if (nextHtml) nextOutputs.HTML = nextHtml
        if (nextText) nextOutputs.TEXT = nextText

        host.emitWidgetSync(
          target.nodeId,
          '__NODE_OUTPUTS__',
          JSON.stringify({
            outputs: nextOutputs,
            replaceOutputs: true,
            previewUrl: nextImage || null,
            previewText: nextText || null,
          }),
        )
      }

      tools.write_preview = tool({
        description:
          '修改已连入「预览」节点的展示内容并实时同步到画布（支持文本、图片/多图链接、视频/音频/HTML 链接）。支持全量覆盖（replace）、末尾追加（append）或局部文本替换（patch）。',
        inputSchema: z.object({
          nodeName: z.string().optional().describe('预览节点名称；仅连接 1 个时可省略'),
          mode: z
            .enum(['replace', 'append', 'patch'])
            .optional()
            .describe('修改模式：replace 全量覆盖（默认），append 末尾追加，patch 局部替换'),
          content: z.string().optional().describe('replace/append 模式下要写入的内容（文本或媒体 URL）'),
          search: z.string().optional().describe('patch 模式下要查找替换的原片段'),
          replaceWith: z.string().optional().describe('patch 模式下替换后的新片段'),
        }),
        execute: async ({ nodeName, mode, content, search, replaceWith }) => {
          const target = resolvePreview(nodeName)
          if (!target) return { ok: false, error: '未找到已连入的预览节点' }
          if (target.locked) {
            return { ok: false, error: `预览节点「${target.name}」为只读或已锁定，不可修改` }
          }
          const writeMode = mode ?? 'replace'
          const prevUnified =
            target.text ||
            (target.images.length > 1 ? target.images.join('\n') : '') ||
            target.image ||
            target.video ||
            target.audio ||
            target.html ||
            ''

          let nextUnified = ''
          if (writeMode === 'patch') {
            if (!search) {
              return { ok: false, error: 'patch 模式必须提供 search 参数' }
            }
            if (!prevUnified.includes(search)) {
              return { ok: false, error: '未在当前预览内容中找到指定的 search 文本' }
            }
            nextUnified = prevUnified.replace(search, replaceWith ?? '')
          } else if (writeMode === 'append') {
            const extra = content ?? ''
            nextUnified = prevUnified ? `${prevUnified}\n${extra}` : extra
          } else {
            nextUnified = content ?? ''
          }

          applyPreviewUnifiedContent(target, nextUnified)
          host.pushLog(`[预览] 已更新「${target.name}」（${nextUnified.length} 字符）`)
          return {
            ok: true,
            nodeName: target.name,
            mode: writeMode,
            length: nextUnified.length,
          }
        },
      })

      tools.replace_preview_text = tool({
        description:
          '局部替换已连入「预览」节点中的指定文本片段并实时同步到画布（支持单处替换、全部替换 replaceAll 以及多组批量替换 replacements），无需重写全文。',
        inputSchema: z.object({
          nodeName: z.string().optional().describe('预览节点名称；仅连接 1 个时可省略'),
          search: z.string().optional().describe('要查找替换的原文本片段（单组替换时必填）'),
          replaceWith: z.string().optional().describe('替换后的新文本（可为空字符串表示删除）'),
          replaceAll: z
            .boolean()
            .optional()
            .describe('是否替换全部匹配项（默认 false，仅替换首次匹配）'),
          replacements: z
            .array(
              z.object({
                search: z.string().min(1).describe('要查找替换的原文本片段'),
                replaceWith: z.string().describe('替换后的新文本'),
                replaceAll: z.boolean().optional().describe('是否替换全部匹配项（默认 false）'),
              }),
            )
            .optional()
            .describe('批量替换规则列表（按顺序依次执行）'),
        }),
        execute: async ({ nodeName, search, replaceWith, replaceAll, replacements }) => {
          const target = resolvePreview(nodeName)
          if (!target) return { ok: false, error: '未找到已连入的预览节点' }
          if (target.locked) {
            return { ok: false, error: `预览节点「${target.name}」为只读或已锁定，不可修改` }
          }
          const rules: Array<{ search: string; replaceWith: string; replaceAll?: boolean }> =
            Array.isArray(replacements) && replacements.length > 0
              ? replacements
              : search
                ? [{ search, replaceWith: replaceWith ?? '', replaceAll }]
                : []
          if (rules.length === 0) {
            return { ok: false, error: '请提供 search 或 replacements 参数' }
          }

          let nextText =
            target.text ||
            (target.images.length > 1 ? target.images.join('\n') : '') ||
            target.image ||
            target.video ||
            target.audio ||
            target.html ||
            ''

          let totalReplaced = 0
          const notFound: string[] = []
          for (const r of rules) {
            if (!r.search || !nextText.includes(r.search)) {
              notFound.push(r.search)
              continue
            }
            if (r.replaceAll) {
              const parts = nextText.split(r.search)
              totalReplaced += parts.length - 1
              nextText = parts.join(r.replaceWith)
            } else {
              nextText = nextText.replace(r.search, r.replaceWith)
              totalReplaced += 1
            }
          }

          if (totalReplaced === 0) {
            return {
              ok: false,
              error: `未在预览节点「${target.name}」中找到要替换的文本`,
              notFound,
            }
          }

          applyPreviewUnifiedContent(target, nextText)
          host.pushLog(
            `[预览] 已替换「${target.name}」中 ${totalReplaced} 处文本（共 ${nextText.length} 字符）`,
          )
          return {
            ok: true,
            nodeName: target.name,
            replacedCount: totalReplaced,
            ...(notFound.length > 0 ? { notFound } : {}),
            length: nextText.length,
          }
        },
      })
    }
  }

  // 2.11 Argument DAG (论点树) read/write tools
  registerArgumentDagHostTools(host, tools)
}
