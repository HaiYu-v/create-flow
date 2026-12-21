import { existsSync, mkdirSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveMediaDir } from '../storage/mediaCache'

export interface CliCanvasEditorRef {
  nodeId: string
  title: string
  filePath: string
  previewUrl?: string
}

export interface CliAgentProfile {
  title?: string
  agentDescription?: string
  builtinMemory?: string
  parentNames?: string[]
  peerNames?: string[]
  canvasEditors?: CliCanvasEditorRef[]
}

const SECTION_HEADING = '## 工作流规划'

/** 将用户文本中的一级/二级标题降级为四级标题，避免破坏 `## 工作流规划` 章节边界 */
function demoteHeadings(raw: string): string {
  return raw
    .replace(/^#\s+/gm, '#### ')
    .replace(/^##\s+/gm, '#### ')
    .trim()
}

/** 按智能体系统提示词结构生成 `## 工作流规划` 章节内容 */
export function buildCliWorkflowSection(nodeId: string, profile: CliAgentProfile): string {
  const name = (profile.title ?? '').trim()
  const desc = (profile.agentDescription ?? '').trim()
  const mem = (profile.builtinMemory ?? '').trim()
  const parents = (profile.parentNames ?? []).map((s) => s.trim()).filter(Boolean)
  const peers = (profile.peerNames ?? []).map((s) => s.trim()).filter(Boolean)

  const blocks: string[] = [SECTION_HEADING]
  if (name) {
    blocks.push(`### 智能体名称\n\n${name}`)
  }
  if (desc) {
    blocks.push(`### 身份和职责\n\n${demoteHeadings(desc)}`)
  }
  if (mem) {
    blocks.push(`### 内置记忆\n\n${demoteHeadings(mem)}`)
  }

  const mcpLines: string[] = [
    '### 协作与 MCP 通信规范',
    '',
    `- **当前节点 ID**：\`${nodeId}\``,
    `- **组件工具调用**：操作已连入本节点「工具」口的画布组件（如 JSON 预览/议题预览、预览节点、记忆、文本树、任务列表、知识库、脚本等）时，先调用 \`list_node_tools({ nodeId: "${nodeId}" })\` 查看可用工具及参数，再调用 \`call_node_tool({ nodeId: "${nodeId}", toolName: "...", args: { ... } })\` 执行（自动落盘并实时刷新画布）。`,
    `- **输出回传**：需要把最终结果（文本、JSON、或生成的图片/视频/音频文件路径）传递给下游节点时，调用 CreateFlow MCP 工具 \`cli_submit_output({ nodeId: "${nodeId}", output: "...", outputType: "MEDIA|TEXT|IMAGE|VIDEO|AUDIO" })\`。`,
  ]
  if (parents.length > 0) {
    mcpLines.push(
      `- **父节点汇报**（已连接父节点：${parents.map((p) => `「${p}」`).join('、')}）：仅在父节点委派的任务已有明确最终结果或无法自行解决的阻塞时，调用 CreateFlow MCP 工具 \`report_to_parent({ nodeId: "${nodeId}", parentName: "${parents[0]}", message: "简洁汇报任务结论或阻塞原因", ok: true })\`；严禁在任务进行中汇报阶段进度。`,
    )
  } else {
    mcpLines.push(
      `- **父节点汇报**：若本节点已连入父智能体「工具」口，任务完成或阻塞时调用 CreateFlow MCP 工具 \`report_to_parent({ nodeId: "${nodeId}", message: "...", ok: true })\`。`,
    )
  }
  if (peers.length > 0) {
    mcpLines.push(
      `- **互联智能体通信**（已互联：${peers.map((p) => `「${p}」`).join('、')}）：可调用 CreateFlow MCP 工具 \`send_agent_message({ nodeId: "${nodeId}", agentName: "${peers[0]}", message: "要发送的消息内容" })\` 与对方协同沟通。`,
    )
  } else {
    mcpLines.push(
      `- **互联智能体通信**：若与其他智能体通过顶部「工具」口互联，可调用 CreateFlow MCP 工具 \`send_agent_message({ nodeId: "${nodeId}", agentName: "对方名称", message: "..." })\` 互发消息。`,
    )
  }
  blocks.push(mcpLines.join('\n'))

  const canvasEditors = (profile.canvasEditors ?? []).filter((c) => c?.filePath?.trim())
  if (canvasEditors.length > 0) {
    const editorLines: string[] = [
      '### 已挂载的 Canvas编辑台（本地文件双向同步）',
      '',
      '以下 `Canvas编辑台` 已连入你的工具口并开启本地文件双向同步：**直接读写或编辑对应的 `timeline.json` 文件并保存，CreateFlow 画布会实时自动校验并刷新预览**。',
      '',
      ...canvasEditors.map((c) => {
        const previewLine = c.previewUrl?.trim()
          ? `\n  - **浏览器预览链接**（AI 质检直接打开，无需从头渲染）：\`${c.previewUrl.trim()}\`（支持 \`?t=秒数\` 定位到指定时间帧，页面暴露 \`window.__canvasPreview.seek(秒数)\`）`
          : ''
        return `- **${c.title || 'Canvas编辑台'}**（节点 ID: \`${c.nodeId}\`）：\n  - 时间轴文件：\`${c.filePath}\`${previewLine}`
      }),
      '',
      '**`timeline.json` 核心结构规范**：',
      '- 顶层 `Board`：`{ aspect: "16:9" | "9:16" | "1:1" | "4:3" | "3:4", fps?: number, background?: string, title?: string, tracks: Lane[] }`',
      '- 轨道 `Lane`：`{ id: string, kind: "camera" | "animation" | "text" | "audio", name: string, locked: boolean, muted: boolean, clips: Clip[] }`',
      '- 片段 `Clip`：`{ id, type, start, duration, text, src, color, action, volume, x, y, scale, endX, endY, endScale, shotType?, code?, htmlCode?, easing?, typography?, imageEffect?, cues?, triggers? }`',
      '- 注意：修改后请保证为合法 JSON，且 `aspect` 与每个轨道的 `kind` 必须符合上述枚举值。',
    ]
    blocks.push(editorLines.join('\n'))
  }

  return blocks.join('\n\n')
}

/**
 * 将 Cli端 的系统提示词同步写入工作目录下的 `AGENTS.md`：
 * - 若文件存在且包含 `## 工作流规划`，原地替换该章节（直到下一个 `# ` / `## ` 标题或文件末尾）
 * - 若文件存在但无 `## 工作流规划`，在文件最底下追加
 * - 若文件不存在，自动创建并写入
 */
export async function syncCliAgentsMd(options: {
  cwd?: string
  nodeId: string
  profile: CliAgentProfile
}): Promise<{ filePath: string; action: 'created' | 'updated' | 'appended' }> {
  const dir = options.cwd?.trim() || resolveMediaDir()
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    /* ignore */
  }
  const filePath = join(dir, 'AGENTS.md')
  const section = buildCliWorkflowSection(options.nodeId.trim() || 'cli-node', options.profile)

  if (!existsSync(filePath)) {
    await writeFile(filePath, `${section}\n`, 'utf-8')
    return { filePath, action: 'created' }
  }

  const existing = await readFile(filePath, 'utf-8')
  const headingRe = /^##\s+工作流规划[ \t]*$/m
  const match = headingRe.exec(existing)

  if (!match || match.index === undefined) {
    const trimmed = existing.replace(/\s+$/, '')
    const next = trimmed ? `${trimmed}\n\n${section}\n` : `${section}\n`
    await writeFile(filePath, next, 'utf-8')
    return { filePath, action: 'appended' }
  }

  const startIdx = match.index
  const afterHeadingStart = startIdx + match[0].length
  const rest = existing.slice(afterHeadingStart)
  const nextHeadingMatch = /\r?\n(?:#|##)\s+/.exec(rest)
  const endIdx = nextHeadingMatch ? afterHeadingStart + nextHeadingMatch.index : existing.length

  const before = existing.slice(0, startIdx).replace(/\s+$/, '')
  const after = existing.slice(endIdx).replace(/^\s+/, '')
  const parts = [before, section, after].filter(Boolean)
  const next = `${parts.join('\n\n')}\n`
  await writeFile(filePath, next, 'utf-8')
  return { filePath, action: 'updated' }
}
