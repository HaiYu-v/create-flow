import { z } from 'zod'
import { piTool as tool, type PiToolDef as Tool } from '../piRuntime'
import { broadcastLivePatches } from '../livePatchBus'
import { getSkillDetail, readSkillFile } from '../../storage/skillStore'
import { createTasksBatch, deleteTasksBatch, listTasks, updateTasksBatch } from '../../storage/taskStore'
import { addKbDocument, deleteKbDocument, listKbDocuments, searchKb } from '../../storage/vectorStore'
import type { AgentToolHost, MemoryItemRecord } from '../types'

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
        const items = createTasksBatch(tasks.map((t) => ({ ...t, table_name: tbl })))
        if (target) host.emitWidgetSync(target.nodeId, 'taskRev', String(Date.now()))
        broadcastLivePatches([{ nodeId: '__ALL__', key: '__TASKS_CHANGED__', value: tbl }])
        const sanitized = sanitizeTasks(items, target)
        host.pushLog(`[任务列表] 批量新增 ${sanitized.length} 条任务到「${tbl}」`)
        return { ok: true, count: sanitized.length, tasks: sanitized }
      },
    })
    }

    if (host.taskListTools.some((t) => !t.locked)) {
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
        const entries: Array<{ id: string; patch: Record<string, unknown> }> = []
        if (Array.isArray(items) && items.length > 0) {
          for (const it of items) {
            const { id, ...rest } = it
            entries.push({ id, patch: rest })
          }
        } else if (Array.isArray(ids) && ids.length > 0 && patch) {
          for (const id of ids) entries.push({ id, patch })
        }
        if (entries.length === 0) {
          return { ok: false, error: '请提供 items 或 ids + patch' }
        }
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


  // 2.11 Skill Library reference tool (read resource files inside mounted skills)
  if (host.skillRefTools.length > 0) {
    const skillDirMap = new Map<string, string | undefined>()
    for (const sr of host.skillRefTools) {
      for (const sid of sr.skillIds) {
        skillDirMap.set(sid, sr.skillsDir)
      }
    }
    tools.load_skill = tool({
      description:
        '按需载入指定 Skill 技能包的完整 SKILL.md 说明与文件目录（见系统提示词中的「SKILL列表」）。当任务匹配某个 Skill 时，先调用本工具载入详细指引再执行。',
      inputSchema: z.object({
        skillId: z.string().describe('技能 ID（见系统提示词中的「SKILL列表」）'),
      }),
      execute: async ({ skillId }) => {
        if (!skillDirMap.has(skillId)) {
          return { ok: false, error: `技能「${skillId}」未挂载到当前节点` }
        }
        try {
          const detail = getSkillDetail(skillId, skillDirMap.get(skillId))
          host.pushLog(`[Skill] 载入技能「${detail.meta.name || skillId}」`)
          return {
            ok: true,
            skillId,
            name: detail.meta.name,
            description: detail.meta.description,
            skillMd: detail.skillMd.slice(0, 20_000),
            tree: detail.tree,
          }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    })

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
          host.pushLog(`[Skill] 读取「${skillId}/${file.path}」`)
          return { ok: true, skillId, path: file.path, content: file.content.slice(0, 20_000) }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    })
  }

}
