import { z } from 'zod'
import { formatCliChatHistory } from '../../../src/utils/cliChatHistory'
import { runCliPrompt } from '../../runners/cliRunner'
import { getDouyinStatus, runDouyinReadCommand } from '../../runners/douyinCliRunner'
import { getEgoSkillGuide, runEgoNodeScript } from '../../runners/egoBrowserRunner'
import { runShellCommand } from '../../runners/shellCliRunner'
import { runWebFetch, runWebSearch } from '../../runners/webSearchRunner'
import { resolveMediaDir } from '../../storage/mediaCache'
import { piTool as tool, type PiToolDef as Tool } from '../piRuntime'
import {
  deletePythonScriptInDir,
  listPythonScriptsInDir,
  resolvePythonScriptsDir,
  runPythonFileInDir,
  runPythonScript,
  savePythonScriptInDir,
} from '../../runners/pythonScriptRunner'
import type { AgentToolHost, PyScriptItem } from '../types'

export async function registerScriptTools(host: AgentToolHost, tools: Record<string, Tool>) {
  // 2. Python script tools (backed by real .py files in resolved script directory)
  if (host.pyStates.size > 0) {
    const defaultPyName = Array.from(host.pyStates.keys())[0]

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
    for (const box of host.pyStates.values()) {
      await refreshPyBox(box)
    }

    tools.list_python_scripts = tool({
      description: '列出已连入的 Python 脚本节点所在目录中所有可用 .py 脚本的名称与简介。',
      inputSchema: z.object({
        boxName: z.string().optional().describe('Python 脚本节点名称；仅连接 1 个时可省略'),
      }),
      execute: async ({ boxName }) => {
        const box = (boxName ? host.pyStates.get(boxName) : undefined) ?? host.pyStates.get(defaultPyName)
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
        const box = (boxName ? host.pyStates.get(boxName) : undefined) ?? host.pyStates.get(defaultPyName)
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
        '直接执行一次性临时 Python 代码（通过 python -c 内存运行，不保存 .py 文件、跑完即弃），适合临时计算、解析、验证或一次性处理。调用时必须填写 purpose，用一句话说明本次执行目的。',
      inputSchema: z.object({
        boxName: z.string().optional(),
        purpose: z
          .string()
          .describe('必填：用一句简洁中文说明本次执行该 Python 代码的目的（会直接展示在聊天记录中）'),
        code: z.string().describe('要立即执行的临时 Python 代码'),
        args: z.array(z.string()).optional().describe('命令行参数列表（对应 sys.argv[1:]）'),
        stdin: z.string().optional().describe('传给脚本的标准输入文本'),
      }),
      execute: async ({ boxName, purpose, code, args, stdin }) => {
        const box = (boxName ? host.pyStates.get(boxName) : undefined) ?? host.pyStates.get(defaultPyName)
        if (!box) return { ok: false, error: '未找到 Python 脚本节点' }
        if (!code.trim()) return { ok: false, error: 'Python 代码不能为空' }
        const cleanPurpose = (purpose ?? '').replace(/\s+/g, ' ').trim()
        host.pushLog(
          cleanPurpose ? `[Python] ${cleanPurpose}（运行临时代码…）` : '[Python] 运行临时代码…',
        )
        const pyRes = await runPythonScript(code, {
          args,
          stdin,
          dir: box.scriptsDir,
          nodeId: box.nodeId,
          timeoutMs: 60_000,
        })
        host.updateLastLog(
          cleanPurpose
            ? `[Python] ${cleanPurpose}（${pyRes.ok ? '成功' : '失败'}）`
            : `[Python] 运行临时代码（${pyRes.ok ? '成功' : '失败'}）`,
        )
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
        const box = (boxName ? host.pyStates.get(boxName) : undefined) ?? host.pyStates.get(defaultPyName)
        if (!box) return { ok: false, error: '未找到 Python 脚本节点' }
        if (box.locked) {
          host.pushLog(`[Python] 「${box.name}」已锁定，拒绝写入 ${scriptName}`)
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
        host.emitWidgetSync(box.nodeId, 'scripts', JSON.stringify(box.scripts))
        host.pushLog(`[Python] ${existed ? '更新' : '新建'}脚本「${saved.name}」`)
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
        const box = (boxName ? host.pyStates.get(boxName) : undefined) ?? host.pyStates.get(defaultPyName)
        if (!box) return { ok: false, error: '未找到 Python 脚本节点' }
        if (box.locked) {
          return { ok: false, error: `Python 脚本节点「${box.name}」已锁定，不可删除脚本` }
        }
        const del = await deletePythonScriptInDir(box.scriptsDir, scriptName, box.nodeId)
        if (!del.deleted) return { ok: false, error: `未找到脚本「${scriptName}」` }
        await refreshPyBox(box)
        host.emitWidgetSync(box.nodeId, 'scripts', JSON.stringify(box.scripts))
        host.pushLog(`[Python] 删除脚本「${del.name}」`)
        return { ok: true, deleted: del.name }
      },
    })

    tools.run_python_script = tool({
      description:
        '执行 Python 脚本节点目录中已保存的长期 .py 脚本（锁定状态下仍可执行），返回 stdout / stderr / exitCode。调用时必须填写 purpose，用一句话说明本次执行目的。',
      inputSchema: z.object({
        boxName: z.string().optional(),
        scriptName: z.string().describe('要执行的脚本名称'),
        purpose: z
          .string()
          .describe('必填：用一句简洁中文说明本次执行该脚本的目的（会直接展示在聊天记录中）'),
        args: z.array(z.string()).optional().describe('命令行参数列表'),
        stdin: z.string().optional().describe('传给脚本的标准输入文本'),
      }),
      execute: async ({ boxName, scriptName, purpose, args, stdin }) => {
        const box = (boxName ? host.pyStates.get(boxName) : undefined) ?? host.pyStates.get(defaultPyName)
        if (!box) return { ok: false, error: '未找到 Python 脚本节点' }
        await refreshPyBox(box)
        const found = box.scripts.find(
          (s) => s.name === scriptName || s.name === `${scriptName}.py`,
        )
        if (!found) return { ok: false, error: `未找到脚本「${scriptName}」` }
        const cleanPurpose = (purpose ?? '').replace(/\s+/g, ' ').trim()
        host.pushLog(
          cleanPurpose
            ? `[Python] ${cleanPurpose}（运行「${found.name}」…）`
            : `[Python] 运行「${found.name}」…`,
        )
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
        host.updateLastLog(
          cleanPurpose
            ? `[Python] ${cleanPurpose}（运行「${found.name}」${pyRes.ok ? '成功' : '失败'}）`
            : `[Python] 运行「${found.name}」（${pyRes.ok ? '成功' : '失败'}）`,
        )
        return pyRes
      },
    })
  }


  // 2.4 Douyin Open CLI tool (read-only)
  if (host.douyinTools.length > 0) {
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
        host.pushLog(`[抖音 CLI] ${command} ${(args ?? []).join(' ')}`.trim())
        const res = await runDouyinReadCommand({ command, data, extraArgs: args })
        host.updateLastLog(`[抖音 CLI] ${command} ${res.ok ? '完成' : '失败'}`)
        return {
          ok: res.ok && res.json?.ok !== false,
          result: res.json ?? res.stdout.trim().slice(0, 8000),
          ...(res.stderr.trim() ? { stderr: res.stderr.trim().slice(0, 1000) } : {}),
        }
      },
    })
  }


  // 2.4b Shell CLI tool (run local terminal commands)
  if (host.shellTools.length > 0) {
    const defaultShell = host.shellTools[0]
    const mediaDir = resolveMediaDir()
    const effectiveDefaultCwd = defaultShell.cwd || mediaDir
    tools.run_shell_command = tool({
      description: `在本机命令行（${defaultShell.shell === 'auto' ? (process.platform === 'win32' ? 'PowerShell' : 'Bash') : defaultShell.shell}）中执行命令并返回 stdout / stderr / exitCode。默认工作目录为「${effectiveDefaultCwd}」（已注入 CREATEFLOW_MEDIA_DIR=${mediaDir}、CREATEFLOW_NODE_DIR 及指向当前节点 .tmp/ 的 CREATEFLOW_TEMP_DIR / TMP / TEMP / TMPDIR）。临时脚本与中间文件请写入 CREATEFLOW_TEMP_DIR，不要放在素材根目录 .tmp/。适合调用 ffmpeg、git、python、文件处理、CLI 工具等。`,
      inputSchema: z.object({
        command: z.string().describe('要执行的命令行字符串'),
        cwd: z.string().optional().describe('可选：覆盖本次命令的工作目录（留空使用默认工作目录）'),
        summary: z.string().optional().describe('可选：本条命令的简短中文说明，用于实时执行日志展示'),
      }),
      execute: async ({ command, cwd, summary }) => {
        const label = summary?.trim() || command.trim().slice(0, 48)
        host.pushLog(`[命令行] ${label}…`)
        host.emitWidgetSync(defaultShell.nodeId, '__NODE_STATE__', 'running')
        try {
          const res = await runShellCommand({
            command,
            cwd: cwd?.trim() || defaultShell.cwd || undefined,
            shell: defaultShell.shell,
            timeoutMs: defaultShell.timeoutMs,
          })
          host.emitWidgetSync(defaultShell.nodeId, '__NODE_STATE__', res.ok ? 'done' : 'error')
          host.updateLastLog(`[命令行] ${label} (${res.ok ? '成功' : `失败 exit=${res.exitCode ?? 'err'}`})`)
          return res
        } catch (err) {
          host.emitWidgetSync(defaultShell.nodeId, '__NODE_STATE__', 'error')
          throw err
        }
      },
    })
  }

  // 2.4c CLI Client tool (send message to local CLI and receive reply)
  if (host.cliClientTools.length > 0) {
    const resolveCliTarget = (toolName?: string) =>
      (toolName ? host.cliClientTools.find((c) => c.name === toolName) : undefined) ??
      host.cliClientTools[0]

    tools.send_cli_message = tool({
      description:
        '向已连接的「Cli端」本地 CLI（如 agy / codex / dsh / 自定义 CLI）发送消息并接收返回值。默认使用节点上选择的 CLI 与会话，也可按需指定 sessionMode / sessionId。',
      inputSchema: z.object({
        message: z.string().min(1).describe('要发送给 CLI 的消息内容'),
        toolName: z.string().optional().describe('Cli端节点名称；仅连接 1 个时可省略'),
        sessionMode: z
          .enum(['new', 'continue', 'specific'])
          .optional()
          .describe('可选：覆盖会话模式（new=新建会话，continue=继续最近，specific=指定会话）'),
        sessionId: z.string().optional().describe('可选：sessionMode=specific 时的会话 ID'),
      }),
      execute: async ({ message, toolName, sessionMode, sessionId }) => {
        const target = resolveCliTarget(toolName)
        const cli = {
          ...target.cli,
          ...(sessionMode ? { sessionMode } : {}),
          ...(sessionId !== undefined ? { sessionId } : {}),
        }
        const label = cli.command || cli.tool
        host.pushLog(`[Cli端 · ${target.name}] 向 ${label} 发送消息…`)

        target.messages.push({
          id: `u-${Date.now()}`,
          role: 'user',
          text: message,
          at: Date.now(),
        })
        host.emitWidgetSync(target.nodeId, 'messagesJson', JSON.stringify(target.messages.slice(-40)))
        host.emitWidgetSync(target.nodeId, '__NODE_STATE__', 'running')

        try {
          let lastProgressTs = 0
          let latestStreamText = ''
          let latestReasoning = ''
          let latestToolCalls: unknown[] = []
          let latestTraceTimeline: unknown[] = []
          const emitCliLiveStream = () => {
            host.emitWidgetSync(
              target.nodeId,
              '__CLI_LIVE_STREAM__',
              JSON.stringify({
                running: true,
                text: latestStreamText,
                reasoning: latestReasoning,
                toolCalls: latestToolCalls,
                traceTimeline: latestTraceTimeline,
              }),
            )
          }
          const res = await runCliPrompt({
            cli,
            prompt: message,
            nodeId: target.nodeId,
            abortSignal: host.ctx.abortSignal,
            onStreamText: (fullText) => {
              latestStreamText = fullText
              emitCliLiveStream()
              const now = Date.now()
              if (now - lastProgressTs >= 1500) {
                lastProgressTs = now
                host.updateLastLog(`[Cli端 · ${target.name}] ${label} 正在输出（已收 ${fullText.length} 字）…`)
              }
            },
            onTraceUpdate: (trace) => {
              latestReasoning = trace.reasoning
              latestToolCalls = trace.toolCalls
              latestTraceTimeline = trace.traceTimeline
              emitCliLiveStream()
            },
          })
          const fullReply = (res.text ?? '').trim()
          target.messages.push({
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: fullReply,
            cliLabel: res.commandLabel,
            ...(res.reasoning ? { reasoning: res.reasoning } : {}),
            ...(res.toolCalls && res.toolCalls.length > 0 ? { toolCalls: res.toolCalls } : {}),
            ...(res.traceTimeline && res.traceTimeline.length > 0 ? { traceTimeline: res.traceTimeline } : {}),
            at: Date.now(),
          })
          const historyText = formatCliChatHistory(target.messages)
          host.emitWidgetSync(target.nodeId, '__CLI_LIVE_STREAM__', '')
          host.emitWidgetSync(target.nodeId, 'messagesJson', JSON.stringify(target.messages.slice(-40)))
          host.emitWidgetSync(target.nodeId, 'lastResponse', historyText)
          host.emitWidgetSync(
            target.nodeId,
            '__NODE_OUTPUTS__',
            JSON.stringify({
              outputs: { OUT: historyText, TEXT: historyText },
              previewText: historyText.slice(0, 300),
            }),
          )
          host.emitWidgetSync(target.nodeId, '__NODE_STATE__', 'done')
          host.updateLastLog(`[Cli端 · ${target.name}] 收到 ${res.commandLabel} 返回（${fullReply.length} 字）`)
          // 防止超长 CLI 日志撑爆智能体上下文窗口导致下一轮请求失败
          const MAX_AGENT_REPLY_CHARS = 32_000
          const replyForAgent =
            fullReply.length > MAX_AGENT_REPLY_CHARS
              ? `${fullReply.slice(0, 18_000)}\n\n...（中间省略 ${fullReply.length - 30_000} 字，完整原文已保存在 Cli端 节点）...\n\n${fullReply.slice(-12_000)}`
              : fullReply
          return {
            ok: true,
            nodeName: target.name,
            cli: res.commandLabel,
            reply: replyForAgent,
            totalLength: fullReply.length,
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err)
          const isAborted = errMsg.includes('已取消执行')
          target.messages.push({
            id: `e-${Date.now()}`,
            role: isAborted ? 'assistant' : 'error',
            text: isAborted ? '（已手动打断本次 CLI 执行）' : errMsg,
            at: Date.now(),
          })
          host.emitWidgetSync(target.nodeId, '__CLI_LIVE_STREAM__', '')
          host.emitWidgetSync(target.nodeId, 'messagesJson', JSON.stringify(target.messages.slice(-40)))
          host.emitWidgetSync(target.nodeId, '__NODE_STATE__', isAborted ? 'idle' : 'error')
          host.updateLastLog(
            isAborted
              ? `[Cli端 · ${target.name}] 已手动打断执行`
              : `[Cli端 · ${target.name}] 调用失败：${errMsg.slice(0, 80)}`,
          )
          return {
            ok: false,
            ...(isAborted ? { aborted: true } : {}),
            nodeName: target.name,
            cli: label,
            error: isAborted ? '用户已手动打断本次 CLI 执行' : errMsg,
          }
        }
      },
    })
  }

  // 2.4b Web Search & Fetch tools (DeepSeek built-in / Agent Reach CLI)
  if (host.webSearchTools.length > 0) {
    const resolveWs = (toolName?: string) =>
      (toolName ? host.webSearchTools.find((w) => w.name === toolName) : undefined) ??
      host.webSearchTools[0]
    const hasAgentReach = host.webSearchTools.some((w) => w.provider === 'agent-reach')

    tools.web_search = tool({
      description: hasAgentReach
        ? '联网搜索实时信息（支持 DeepSeek 内置联网或本地 Agent Reach 多平台搜索），返回整理结果与引用来源列表。'
        : '通过 DeepSeek 模型服务端内置联网搜索实时网页信息（免独立搜索费），返回整理后的回答与引用来源列表。',
      inputSchema: z.object({
        query: z.string().min(1).max(200).describe('搜索关键词或问题'),
        count: z.number().int().min(1).max(30).optional().describe('期望参考来源数量（1~30）'),
        channel: z
          .string()
          .max(32)
          .optional()
          .describe('可选（仅 Agent Reach 生效）：搜索渠道，如 web / bilibili / github / youtube / v2ex / xiaohongshu / reddit / twitter / xueqiu'),
        ori_question: z.string().max(200).optional().describe('可选：用户原始提问背景'),
        toolName: z.string().optional().describe('联网搜索节点名；仅连接 1 个时可省略'),
      }),
      execute: async ({ query, count, channel, ori_question, toolName }) => {
        const cfg = resolveWs(toolName)
        const activeChannel = channel?.trim() || cfg.channel
        host.pushLog(
          cfg.provider === 'agent-reach'
            ? `[联网搜索 · ${activeChannel}] 搜索「${query}」…`
            : `[联网搜索] 搜索「${query}」…`,
        )
        try {
          const res = await runWebSearch({
            provider: cfg.provider,
            query,
            count: count ?? cfg.defaultCount,
            channel: activeChannel,
            cliPath: cfg.cliPath,
            oriQuestion: ori_question,
            baseUrl: cfg.baseUrl,
            apiKeyEnv: cfg.apiKeyEnv,
          })
          host.updateLastLog(`[联网搜索] 「${query}」完成（${res.count} 条来源）`)
          return { ok: true, ...res }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          host.updateLastLog(`[联网搜索] 失败：${msg}`)
          return { ok: false, error: msg }
        }
      },
    })

    tools.web_fetch = tool({
      description: hasAgentReach
        ? '读取指定 URL 的网页或平台内容（DeepSeek 内置读取或 Agent Reach 自动按链接选渠道）。'
        : '通过 DeepSeek 模型服务端内置联网读取指定 URL 的网页正文并整理为 Markdown（免独立抓取费）。',
      inputSchema: z.object({
        url: z.string().url().describe('目标网页完整 URL（http:// 或 https://）'),
        toolName: z.string().optional().describe('联网搜索节点名；仅连接 1 个时可省略'),
      }),
      execute: async ({ url, toolName }) => {
        const cfg = resolveWs(toolName)
        host.pushLog(`[网页抓取] 读取 ${url.slice(0, 60)}…`)
        try {
          const res = await runWebFetch({
            provider: cfg.provider,
            url,
            cliPath: cfg.cliPath,
            baseUrl: cfg.baseUrl,
            apiKeyEnv: cfg.apiKeyEnv,
          })
          host.updateLastLog(`[网页抓取] 已读取「${res.title || url.slice(0, 40)}」（${res.content.length} 字）`)
          return {
            ok: true,
            url: res.url,
            title: res.title,
            content: res.content.slice(0, 20_000),
            sources: res.sources,
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          host.updateLastLog(`[网页抓取] 失败：${msg}`)
          return { ok: false, error: msg }
        }
      },
    })
  }

  // 2.5 Ego browser skill tool (lazy-loaded guide to avoid bloating system prompt)
  if (host.egoSkills.length > 0) {
    const egoTimeoutMs = Math.max(...host.egoSkills.map((e) => e.timeoutMs))
    const egoNotes = host.egoSkills.map((e) => e.note).filter(Boolean).join('\n')
    const mediaDir = resolveMediaDir()
    host.egoSkillGuideBlock = [
      '\n【Ego 浏览器工具（按需查阅指南）】',
      '1. 首次需要编写 Ego 浏览器脚本前，先调用 `read_ego_guide` 获取官方 API 速查（不需要操作浏览器时无需调用）。',
      '2. 通过 `run_ego_script` 执行 `ego-browser nodejs` ESM 脚本（支持 top-level await，直接复用本机已登录浏览器）；尽量复用同一个 `taskSpace(spaceId)` 和 Page，遇到登录/验证码拦截立即停止并说明。',
      `3. 抓取/下载/截图的正式素材保存到素材存储目录（\`${mediaDir}\`，已设为 \`process.cwd()\` 及 \`process.env.CREATEFLOW_MEDIA_DIR\`），临时脚本与中间文件写入当前节点 \`.tmp/\`（\`process.env.CREATEFLOW_TEMP_DIR\`），严禁保存到 \`.cache\` 或素材根目录 \`.tmp/\`。`,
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
      description: `在 \`ego-browser nodejs\` 运行时中执行一段 ESM JavaScript 脚本（支持 top-level await，直接操控本机已登录的 Ego 浏览器）。首次调用前如不确定 API 写法，可先调 \`read_ego_guide\`。脚本默认工作目录已设为素材存储目录（${mediaDir}，环境变量 CREATEFLOW_MEDIA_DIR），临时文件请写入当前节点 .tmp/（CREATEFLOW_TEMP_DIR），不要建 .cache 目录或在素材根目录建 .tmp/。返回 stdout / stderr。`,
      inputSchema: z.object({
        summary: z.string().optional().describe('本步浏览器操作的简短中文说明'),
        code: z
          .string()
          .describe('遵循 ego-browser 技能包 API 的 ESM JavaScript 脚本，用 console.log 打印需要查看的信息'),
      }),
      execute: async ({ code, summary }) => {
        egoCount++
        const label = summary?.trim() || `Ego 脚本 #${egoCount}`
        host.pushLog(`[Ego] ${label}…`)
        const res = await runEgoNodeScript(code, egoTimeoutMs)
        host.updateLastLog(`[Ego] ${label} (${res.ok ? '成功' : '失败'})`)
        return res
      },
    })
  }

}
