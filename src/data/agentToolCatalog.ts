import type { FlowEdge, FlowNode } from '@/types/graph'
import { NODE_DEFS } from '@/data/nodeDefs'

export interface ManagedToolItem {
  name: string
  label: string
}

export interface ManagedToolCategory {
  key: string
  label: string
  tools: ManagedToolItem[]
}

const TOOL_CATALOG_BY_KIND: Record<string, { label: string; tools: ManagedToolItem[] }> = {
  'agent-memory': {
    label: '记忆管理',
    tools: [
      { name: 'add_memory', label: '新增记忆' },
      { name: 'update_memory', label: '更新记忆' },
      { name: 'delete_memory', label: '删除记忆' },
    ],
  },
  'vector-kb': {
    label: '向量知识库',
    tools: [
      { name: 'search_knowledge', label: '检索知识库' },
      { name: 'add_knowledge', label: '写入知识库' },
      { name: 'delete_knowledge', label: '删除知识文档' },
    ],
  },
  'task-list': {
    label: '任务列表',
    tools: [
      { name: 'batch_query_tasks', label: '批量查询任务' },
      { name: 'batch_create_tasks', label: '批量创建任务' },
      { name: 'batch_update_tasks', label: '批量更新任务' },
      { name: 'batch_delete_tasks', label: '批量删除任务' },
    ],
  },
  'text-tree': {
    label: '文本树',
    tools: [
      { name: 'get_text_tree', label: '读取文本树' },
      { name: 'upsert_tree_node', label: '新增/更新树节点' },
      { name: 'set_text_tree', label: '整树覆盖写入' },
      { name: 'delete_tree_node', label: '删除树节点' },
    ],
  },
  'skill-ref': {
    label: '技能参考',
    tools: [
      { name: 'load_skill', label: '载入技能说明' },
      { name: 'read_skill_file', label: '读取技能文件' },
    ],
  },
  'python-scripts': {
    label: 'Python 脚本',
    tools: [
      { name: 'list_python_scripts', label: '列出脚本' },
      { name: 'read_python_script', label: '读取脚本源码' },
      { name: 'run_python_code', label: '运行临时代码' },
      { name: 'run_python_script', label: '运行持久化脚本' },
      { name: 'save_python_script', label: '保存/更新脚本' },
      { name: 'delete_python_script', label: '删除脚本' },
    ],
  },
  'shell-cli': {
    label: '命令行',
    tools: [{ name: 'run_shell_command', label: '执行本机命令' }],
  },
  'cli-client': {
    label: 'Cli端',
    tools: [{ name: 'send_cli_message', label: '向 CLI 发送消息并接收返回' }],
  },
  'project-read': {
    label: '项目阅读',
    tools: [
      { name: 'read', label: '读取文件内容' },
      { name: 'grep', label: '搜索代码内容' },
      { name: 'find', label: '按名查找文件' },
      { name: 'ls', label: '列出目录结构' },
    ],
  },
  'web-search': {
    label: '联网搜索',
    tools: [
      { name: 'web_search', label: '联网搜索' },
      { name: 'web_fetch', label: '抓取网页正文' },
    ],
  },
  'ego-skill': {
    label: 'Ego 浏览器',
    tools: [
      { name: 'read_ego_guide', label: '读取浏览器指南' },
      { name: 'run_ego_script', label: '执行浏览器脚本' },
    ],
  },
  'douyin-cli': {
    label: '抖音开放 CLI',
    tools: [{ name: 'douyin_cli', label: '调用抖音开放接口' }],
  },
  'material-list': {
    label: '素材列表',
    tools: [
      { name: 'browse_materials', label: '浏览素材库' },
      { name: 'select_materials', label: '挑选并输出素材' },
    ],
  },
  'video-read': {
    label: '视频理解',
    tools: [
      { name: 'read_video_overview', label: '读取视频概览' },
      { name: 'inspect_video_frame', label: '抽帧查看画面' },
    ],
  },
  'media-capture': {
    label: '视图抓取',
    tools: [
      { name: 'read_ego_guide', label: '读取浏览器指南' },
      { name: 'run_ego_script', label: '执行浏览器脚本' },
      { name: 'read_video_overview', label: '快速过视频选段' },
      { name: 'inspect_video_frame', label: '单帧高清精看' },
      { name: 'clip_local_video', label: '截取本地视频片段' },
      { name: 'record_web_video', label: '录制网上视频片段' },
    ],
  },
  'ffmpeg-skill': {
    label: 'FFmpeg 技能',
    tools: [
      { name: 'ffprobe_media', label: '探测音视频信息' },
      { name: 'run_ffmpeg', label: '安全执行 FFmpeg' },
    ],
  },
  'sfx-skill': {
    label: 'SFX 音效',
    tools: [
      { name: 'generate_sfx', label: '生成转场音效 (SFX)' },
      { name: 'generate_bgm', label: '生成背景音乐 (BGM)' },
    ],
  },
  'subtitle-asr': {
    label: '语音转字幕',
    tools: [{ name: 'transcribe_subtitles', label: '音频/视频转字幕' }],
  },
  'jev-judge': {
    label: 'Jev 质检',
    tools: [{ name: 'jev_judge', label: '多模态视觉质量判断' }],
  },
  'json-preview': {
    label: 'JSON 预览',
    tools: [
      { name: 'get_json_preview', label: '读取预览数据' },
      { name: 'add_json_preview_items', label: '追加数据行' },
      { name: 'show_json_preview', label: '全量覆盖预览' },
      { name: 'configure_json_preview', label: '配置表格列与样式' },
      { name: 'update_json_preview_item', label: '修改指定行' },
      { name: 'delete_json_preview_items', label: '删除指定行' },
      { name: 'clear_json_preview', label: '清空预览数据' },
    ],
  },
  'api-request': {
    label: 'API 请求',
    tools: [{ name: 'call_api', label: '调用 HTTP 接口' }],
  },
}

export interface ToolDisplayMeta {
  category: string
  label: string
  tone: string
}

const TOOL_TONE_BY_KIND: Record<string, string> = {
  'agent-memory': 'bg-violet-500/15 text-violet-300',
  'vector-kb': 'bg-indigo-500/15 text-indigo-300',
  'task-list': 'bg-sky-500/15 text-sky-300',
  'text-tree': 'bg-teal-500/15 text-teal-300',
  'skill-ref': 'bg-violet-500/15 text-violet-300',
  'python-scripts': 'bg-amber-500/15 text-amber-300',
  'shell-cli': 'bg-emerald-500/15 text-emerald-300',
  'cli-client': 'bg-emerald-500/15 text-emerald-300',
  'project-read': 'bg-cyan-500/15 text-cyan-300',
  'web-search': 'bg-sky-500/15 text-sky-300',
  'ego-skill': 'bg-cyan-500/15 text-cyan-300',
  'douyin-cli': 'bg-pink-500/15 text-pink-300',
  'material-list': 'bg-orange-500/15 text-orange-300',
  'video-read': 'bg-fuchsia-500/15 text-fuchsia-300',
  'media-capture': 'bg-cyan-500/15 text-cyan-300',
  'ffmpeg-skill': 'bg-amber-500/15 text-amber-300',
  'sfx-skill': 'bg-amber-500/15 text-amber-300',
  'subtitle-asr': 'bg-amber-500/15 text-amber-300',
  'jev-judge': 'bg-purple-500/15 text-purple-300',
  'json-preview': 'bg-teal-500/15 text-teal-300',
  'api-request': 'bg-emerald-500/15 text-emerald-300',
}

const TOOL_DISPLAY_MAP: Record<string, ToolDisplayMeta> = (() => {
  const map: Record<string, ToolDisplayMeta> = {
    ask_user_options: { category: '交互', label: '询问用户', tone: 'bg-accent/15 text-accent-hi' },
    run_subtasks: { category: '协作', label: '并发子任务', tone: 'bg-accent/15 text-accent-hi' },
    run_tool_background: { category: '协作', label: '后台运行', tone: 'bg-accent/15 text-accent-hi' },
    check_background_tools: { category: '协作', label: '查后台任务', tone: 'bg-accent/15 text-accent-hi' },
    generate_image: { category: '生图', label: '生成图片', tone: 'bg-fuchsia-500/15 text-fuchsia-300' },
    generate_audio: { category: '语音', label: '生成语音', tone: 'bg-amber-500/15 text-amber-300' },
    send_message_to_agent: { category: '智能体', label: '发送消息', tone: 'bg-sky-500/15 text-sky-300' },
    delegate_to_child_agent: { category: '子智能体', label: '委派任务', tone: 'bg-violet-500/15 text-violet-300' },
    call_tool: { category: '节点工具', label: '调用节点', tone: 'bg-emerald-500/15 text-emerald-300' },
  }
  for (const [kind, entry] of Object.entries(TOOL_CATALOG_BY_KIND)) {
    const tone = TOOL_TONE_BY_KIND[kind] || 'bg-ui-800 text-ui-300'
    for (const t of entry.tools) {
      if (!map[t.name]) {
        map[t.name] = { category: entry.label, label: t.label, tone }
      }
    }
  }
  return map
})()

export function resolveToolDisplay(toolName: string): ToolDisplayMeta {
  const hit = TOOL_DISPLAY_MAP[toolName]
  if (hit) return hit
  return {
    category: '工具',
    label: toolName,
    tone: 'bg-ui-800 text-ui-300',
  }
}

/**
 * 根据目标智能体节点及画布连线，计算两层工具树（第一层：工具分类，第二层：具体 tool）。
 */
export function buildManagedToolTreeForAgent(
  nodes: FlowNode[],
  edges: FlowEdge[],
  agentNodeId: string,
): ManagedToolCategory[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const agent = byId.get(agentNodeId)
  if (!agent) return []

  const categories: ManagedToolCategory[] = []
  const seenCatKeys = new Set<string>()
  const pushCat = (key: string, label: string, tools: ManagedToolItem[]) => {
    if (tools.length === 0 || seenCatKeys.has(key)) return
    seenCatKeys.add(key)
    categories.push({ key, label, tools })
  }

  // 1. 内置协作工具
  const builtinTools: ManagedToolItem[] = [
    { name: 'run_subtasks', label: '并发子任务' },
    { name: 'run_tool_background', label: '后台运行工具' },
    { name: 'check_background_tools', label: '查询/等待后台工具' },
  ]
  if (
    agent.data.kind === 'chat-agent' ||
    agent.data.kind === 'goal-agent' ||
    agent.data.kind === 'prompt-tuner' ||
    agent.data.kind === 'storyboard' ||
    agent.data.kind === 'canvas-storyboard'
  ) {
    builtinTools.unshift({ name: 'ask_user_options', label: '向用户发选项卡片' })
  }
  pushCat('builtin', '内置协作', builtinTools)

  // 1c. 提示词调优专属工具
  if (agent.data.kind === 'prompt-tuner') {
    pushCat('prompt-tuner', '提示词调优', [
      { name: 'list_child_prompts', label: '列出子智能体' },
      { name: 'get_child_prompt', label: '查看子智能体内置记忆' },
      { name: 'overwrite_child_prompt', label: '覆盖内置记忆' },
      { name: 'append_child_prompt', label: '追加内置记忆' },
      { name: 'replace_child_prompt', label: '替换内置记忆文本' },
      { name: 'commit_child_prompt_version', label: '提交内置记忆版本' },
      { name: 'list_child_prompt_versions', label: '查看内置记忆版本' },
      { name: 'restore_child_prompt_version', label: '选版本覆盖内置记忆' },
      { name: 'rollback_child_prompt', label: '回退到上一版' },
    ])
  }

  // 1b. 目标监工专属工具
  if (agent.data.kind === 'goal-agent') {
    pushCat('goal-supervisor', '目标监督与任务树', [
      { name: 'get_goal_task_tree', label: '查看全局任务树' },
      { name: 'read_goal_task_node', label: '查看任务树节点详情' },
      { name: 'finish_goal', label: '标记目标已完成' },
      { name: 'pause_goal', label: '暂停目标监工' },
    ])
  }

  // 2. 分镜 / Canvas 分镜专属工具
  if (agent.data.kind === 'storyboard') {
    pushCat('storyboard', '分镜编辑', [
      { name: 'get_shots', label: '读取分镜表' },
      { name: 'set_shots', label: '覆盖写入分镜表' },
      { name: 'update_shot', label: '更新单条分镜' },
      { name: 'delete_shot', label: '删除分镜' },
      { name: 'generate_shot_image', label: '生成分镜图片' },
      { name: 'generate_shot_audio', label: '生成分镜语音' },
    ])
  } else if (agent.data.kind === 'canvas-storyboard') {
    pushCat('canvas-storyboard', 'Canvas 分镜', [
      { name: 'get_canvas_shots', label: '读取分镜列表' },
      { name: 'grep_canvas_shots', label: '搜索分镜代码' },
      { name: 'read_canvas_shot_code', label: '按行读取代码' },
      { name: 'patch_canvas_shot_code', label: '局部替换代码' },
      { name: 'batch_patch_canvas_shots', label: '批量替换代码' },
      { name: 'set_canvas_shots', label: '全量设置分镜' },
      { name: 'add_canvas_shot', label: '新增分镜' },
      { name: 'update_canvas_shot', label: '更新分镜' },
      { name: 'delete_canvas_shot', label: '删除分镜' },
      { name: 'set_canvas_bgm', label: '设置背景音乐' },
      { name: 'generate_canvas_shot_sfx', label: '生成转场音效' },
      { name: 'generate_canvas_shot_audio', label: '合成逐句配音' },
      { name: 'export_canvas_shot_video', label: '导出单镜预览视频' },
      { name: 'git_commit_canvas', label: 'Git 提交版本' },
      { name: 'git_log_canvas', label: '查看 Git 历史' },
      { name: 'git_restore_canvas', label: '回滚 Git 版本' },
    ])
  }

  // 3. 扫描接入该智能体 tools 端口的所有工具节点
  const connectedKinds = new Set<string>()
  let hasCallableNode = false
  let hasPeerAgent = false
  let hasParentAgent = false
  let hasImageGenNode = false

  for (const e of edges) {
    if (e.target === agentNodeId && (e.targetHandle === 'tools' || e.targetHandle === 'tool')) {
      const src = byId.get(e.source)
      if (!src || src.data.kind === 'tool-manager' || src.data.kind === 'system-prompt') continue
      const isPeer =
        (e.sourceHandle === 'tools' || e.sourceHandle === 'tool') &&
        Boolean(NODE_DEFS[src.data.kind]?.isAgentBased)
      if (isPeer) {
        hasPeerAgent = true
        continue
      }
      connectedKinds.add(src.data.kind)
      if (src.data.kind === 'text-to-image') hasImageGenNode = true
      if (!TOOL_CATALOG_BY_KIND[src.data.kind] && src.data.kind !== 'git-repo') {
        hasCallableNode = true
      }
    } else if (e.source === agentNodeId && (e.sourceHandle === 'tools' || e.sourceHandle === 'tool')) {
      const dst = byId.get(e.target)
      if (dst && (e.targetHandle === 'tools' || e.targetHandle === 'tool') && NODE_DEFS[dst.data.kind]?.isAgentBased) {
        hasPeerAgent = true
      }
    } else if (e.source === agentNodeId && (e.targetHandle === 'tools' || e.targetHandle === 'tool')) {
      const dst = byId.get(e.target)
      if (dst && NODE_DEFS[dst.data.kind]?.isAgentBased) {
        hasParentAgent = true
      }
    }
  }

  for (const kind of connectedKinds) {
    const def = TOOL_CATALOG_BY_KIND[kind]
    if (def) {
      pushCat(kind, def.label, def.tools)
    }
  }

  // 4. 智能体间协作与工作流节点工具
  const collabTools: ManagedToolItem[] = []
  if (hasCallableNode) collabTools.push({ name: 'call_node_tool', label: '调用子智能体/工作流节点' })
  if (hasImageGenNode) collabTools.push({ name: 'batch_generate_images', label: '批量并发生图' })
  if (hasPeerAgent) collabTools.push({ name: 'send_agent_message', label: '向互联智能体发消息' })
  if (hasParentAgent) collabTools.push({ name: 'report_to_parent', label: '主动向父智能体汇报' })
  pushCat('workflow-collab', '智能体与节点', collabTools)

  return categories
}
