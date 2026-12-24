import type { Component } from 'vue'
import {
  BellRing,
  ClipboardList,
  Clock,
  FilePlus2,
  FolderOpen,
  GitBranch,
  HardDriveDownload,
  MessageSquare,
  MessageSquareMore,
  Play,
  Workflow,
} from '@lucide/vue'
import type { NodeKind } from '@/types/graph'

export const TOOL_PROMPT_PREFIX = 'tool:'

export function toolPromptKey(toolName: string): string {
  return `${TOOL_PROMPT_PREFIX}${toolName}`
}

export interface ToolPromptSpec {
  /** 工具英文名（与后端 tool 注册名完全一致） */
  name: string
  /** 中文展示名称 */
  label: string
  /** 默认工具使用介绍（会注入 LLM function calling description 与系统提示词工具列表） */
  description: string
  /** 系统工具图标（节点下属工具可省略） */
  icon?: Component
  /** 系统工具分组标签 */
  group?: string
}

/**
 * 节点库顶部「系统工具」列表：不对应特定画布节点、直接内置给智能体调用的系统级工具。
 * 在节点库修改后会持久化到 node_builtin_prompts（键名 `tool:<name>`）并对所有工作流实时生效。
 */
export const SYSTEM_TOOLS_CATALOG: ToolPromptSpec[] = [
  {
    name: 'submit_output_form',
    label: '提交输出表单',
    group: '交互协作',
    icon: ClipboardList,
    description:
      '按组件配置的输出表单字段（字段名、描述、必填/可选、选项）填写内容，最终必须输出为一个合法的 JSON 对象并推送到组件多媒体输出口及下游节点。若校验或输出失败，工具会返回错误消息，请按提示修正后重新调用本工具输出。',
  },
  {
    name: 'ask_user_options',
    label: '询问用户选项',
    group: '交互协作',
    icon: MessageSquareMore,
    description:
      '向用户展示交互式选项提问卡片（支持单选、多选、推荐项与自定义补充）。当需求不明确、需要用户决策风格/方案/方向时调用，调用后立即给出简短引导语并等待用户选择。',
  },
  {
    name: 'run_subtasks',
    label: '并发子任务',
    group: '并发调度',
    icon: GitBranch,
    description:
      '并发派发多个独立子任务并行执行并汇总结果。每个子任务拥有独立上下文，可直接使用当前已挂载的分镜、生图、记忆、素材预览、Python、命令行等工具；适用于批量编写分镜代码、批量分析/生成内容等互不依赖的并行工作（注意：不要用并发子任务同时操作同一个浏览器标签页）。',
  },
  {
    name: 'run_tool_background',
    label: '后台运行工具',
    group: '并发调度',
    icon: Play,
    description:
      '把任意已启用的耗时工具（如 run_python_code、run_shell_command、web_search、web_fetch、call_api、jev_judge、run_ego_script、transcribe_subtitles 等）挂到后台异步运行，立即返回 jobId，不阻塞下一个工具的执行。后续需要结果时调用 check_background_tools 查询或等待。',
  },
  {
    name: 'check_background_tools',
    label: '查询/等待后台工具',
    group: '并发调度',
    icon: Clock,
    description:
      '查询或等待通过 run_tool_background 挂到后台运行的工具任务状态与结果。wait=false 立即返回当前快照；wait=true 等待指定（或全部）后台任务完成后返回完整结果。',
  },
  {
    name: 'save_material',
    label: '保存正式素材',
    group: '文件与素材',
    icon: HardDriveDownload,
    description:
      '将最终产出或需要保留的文件保存为正式素材（落盘到：工作流名称/数据流/组件名-组件id/素材名称）。支持从 artifact:// 临时文件句柄晋升、或从 /api/media/ 链接、本地路径、远程 URL、DataURL、文本/Base64 保存，返回统一 FileRef（uri + mediaUrl）。',
  },
  {
    name: 'save_temp_file',
    label: '保存运行期临时文件',
    group: '文件与素材',
    icon: FilePlus2,
    description:
      '将本次运行的中间产物/临时文件存入当前节点隔离临时区（<节点目录>/.runs/<runId>/），返回统一句柄 uri（artifact://...）和 mediaUrl（/api/media/...）。智能体之间传递临时文件请一律使用返回的 uri，不要传本机物理路径；流程结束或过期后会自动清理，不污染正式素材库。',
  },
  {
    name: 'list_run_files',
    label: '查看当前运行文件',
    group: '文件与素材',
    icon: FolderOpen,
    description:
      '列出当前工作流运行期间（runId）所有仍然有效的临时文件（含 uri、mediaUrl、文件名、类型、大小），便于直接引用上游智能体产出的文件。',
  },
  {
    name: 'call_node_tool',
    label: '调用工作流节点',
    group: '节点与多智能体',
    icon: Workflow,
    description:
      '调用已连入智能体的子智能体（通过「父节点」口挂入）或其他工作流节点（如搜索作品、发布作品、文生图等）。调用子智能体时相当于向对方发送任务消息并立即返回，子智能体完成后会自动把结果发回你的对话并排队处理；与子智能体沟通务必简洁，聚焦任务目标与情况同步。调用普通工作流节点则直接执行并返回结果。',
  },
  {
    name: 'send_agent_message',
    label: '向互联智能体发消息',
    group: '节点与多智能体',
    icon: MessageSquare,
    description:
      '向通过顶部「工具」口互联的平级智能体发送消息（双方可相互发送消息协同完成任务）。对聊天型智能体会直接进入对方消息队列并立即返回，对方处理完成后会自动把回复发回你的对话。沟通务必简洁，重点汇报任务情况与结论，不要赘述冗余详情。',
  },
  {
    name: 'report_to_parent',
    label: '向父智能体汇报',
    group: '节点与多智能体',
    icon: BellRing,
    description:
      '向父智能体汇报最终任务结果（仅在父节点委派的任务已有明确结果——如产出交付完成，或确认失败/阻塞时调用；严禁汇报“进行中 / 阶段进度 / 已收到”等过程消息）。调用后消息会先缓存，待本轮执行彻底结束后统一发送给父智能体。汇报务必简洁，重点说明任务情况与结论。',
  },
]

/**
 * 各画布节点对应的专属工具使用介绍目录：
 * 在节点库中展开/浏览对应节点卡片时，可一并预览和双击编辑每个工具的使用介绍。
 */
export const NODE_TOOL_SPECS: Partial<Record<NodeKind, ToolPromptSpec[]>> = {
  'card-list': [
    {
      name: 'list_cards',
      label: '查看卡片列表',
      description: '查看当前卡片列表中的所有章节与卡片概要信息（ID、章节、上下盒子、类型、标题、结论、锁定状态）。',
    },
    {
      name: 'set_chapters',
      label: '设置章节',
      description: '设置或更新章节列表（每个章节对应 3D 信息图时间轴上的一个节点，可包含上盒子与下盒子）。',
    },
    {
      name: 'upsert_card',
      label: '新增或更新卡片',
      description:
        '新增或按 id 更新一张卡片。网页卡（kind="web"）提供标准 Motion Canvas 2D 源码 motionCanvasCode，系统自动编译校验并打包；3D 卡（kind="3d"）提供 Three.js 场景脚本 threeCode（已注入 THREE、scene、camera、width、height 及三点灯光，返回可选的 (t, dt) => void 动效函数）。',
    },
    {
      name: 'delete_card',
      label: '删除卡片',
      description: '按卡片 id 删除未锁定的卡片。',
    },
    {
      name: 'get_card_code',
      label: '读取卡片源码',
      description: '读取指定卡片带行号的完整源码（便于查看结构并配合 annotate_card_animations 在源码中标注动效）。',
    },
    {
      name: 'annotate_card_animations',
      label: '标注卡片动效',
      description:
        '在指定卡片源码的动画执行语句上方插入标准动效标注注释（// @anim <层级> <名称> [开始s+时长s]），不改动原有代码逻辑。',
    },
    {
      name: 'export_cards_images',
      label: '导出多张卡片图片',
      description:
        '批量导出多张卡片的静态预览图片（PNG），支持 Motion Canvas 网页卡与 Three.js 3D 卡。导出的图片统一保存到素材目录，返回每张卡片的 imageUrl、localPath 与宽高。',
    },
    {
      name: 'export_cards_videos',
      label: '导出多张卡片预览视频',
      description:
        '批量导出多张卡片的预览视频（MP4），支持 Motion Canvas 网页卡与 Three.js 3D 卡。导出的视频统一保存到素材目录，返回每张卡片的 videoUrl、localPath、时长与帧数。',
    },
  ],
  'director-timeline': [
    {
      name: 'get_director_state',
      label: '查看编排状态',
      description:
        '查看当前「3D 镜头编排」的画幅/帧率/字幕样式、全部轨道列表（含静音/锁定/片段数）、已有镜头/动效/字幕/音频片段（含起始帧与持续帧），以及所有可编排卡片和它们的子动效树。',
    },
    {
      name: 'manage_director_track',
      label: '管理轨道',
      description:
        '管理 5 种轨道（camera 镜头 / effect 动效 / subtitle 字幕 / voice 音效 / bgm 背景音乐）：支持新增(add)、重命名(rename)、静音/隐藏(mute)、锁定/解锁(lock)、调整顺序(reorder)、清空轨道片段(clear)与删除(delete)。',
    },
    {
      name: 'upsert_director_clip',
      label: '新增或更新片段',
      description:
        '新增或按 ID 增量更新一条镜头、卡片动效（立起/进2D/回3D/子动效）、字幕或音频（音效/BGM）片段，自动防同轨重叠。',
    },
    {
      name: 'set_director_timeline',
      label: '批量编排时间轴',
      description: '一次性批量编排全片镜头、动效、字幕与音频时间轴，重叠动效自动分配多条动效轨。',
    },
    {
      name: 'delete_director_clip',
      label: '删除片段',
      description: '按 ID 单个或批量删除镜头、动效、字幕或音频片段（已锁定轨道自动保护）。',
    },
    {
      name: 'update_director_settings',
      label: '更新编排设置',
      description: '修改全局画幅比例、帧率、地面网格开关、字幕样式，或一键清空所有未锁定轨道的片段。',
    },
  ],
  storyboard: [
    {
      name: 'get_shots',
      label: '读取分镜表',
      description: '查看当前分镜列表（包含每条分镜的序号、名称、描述、额外属性、图片/语音及锁定状态）。',
    },
    {
      name: 'set_shots',
      label: '覆盖写入分镜表',
      description: '批量设置或重建分镜表内容（会保留已锁定分镜的文案/图片/语音）。',
    },
    {
      name: 'update_shot',
      label: '更新单条分镜',
      description: '修改指定序号（1-based）的单个分镜名称、画面描述或额外属性（若该行已锁定文案则跳过）。',
    },
    {
      name: 'delete_shot',
      label: '删除分镜',
      description: '删除指定序号（1-based）的单个分镜。',
    },
    {
      name: 'generate_shot_image',
      label: '生成分镜图片',
      description: '调用已注入的「生图」工具为指定序号（1-based）的分镜生成画面图片并自动回填到分镜表。',
    },
    {
      name: 'generate_shot_audio',
      label: '生成分镜语音',
      description: '调用已注入的「生成语音」工具为指定序号（1-based）的分镜合成配音并自动回填到分镜表。',
    },
  ],
  'canvas-storyboard': [
    {
      name: 'get_canvas_shots',
      label: '读取分镜列表',
      description: '读取当前「分镜-canvas」的分镜列表概要与媒体/字幕配置。',
    },
    {
      name: 'grep_canvas_shots',
      label: '搜索分镜代码',
      description: '跨所有分镜源码按关键词或正则搜索匹配行，快速定位需要修改的代码位置。',
    },
    {
      name: 'read_canvas_shot_code',
      label: '按行读取代码',
      description: '按行号范围读取指定分镜的完整或局部 Motion Canvas / HTML 源码。',
    },
    {
      name: 'patch_canvas_shot_code',
      label: '局部替换代码',
      description: '对单个分镜源码进行精准局部替换（支持原文匹配或行号范围），大幅节省 token。',
    },
    {
      name: 'batch_patch_canvas_shots',
      label: '批量替换代码',
      description: '一次性对多个分镜源码执行批量局部替换。',
    },
    {
      name: 'set_canvas_shots',
      label: '全量设置分镜',
      description: '全量写入或重建「分镜-canvas」的分镜列表。',
    },
    {
      name: 'add_canvas_shot',
      label: '新增分镜',
      description: '向「分镜-canvas」追加或插入一个新分镜。',
    },
    {
      name: 'update_canvas_shot',
      label: '更新分镜',
      description: '更新指定序号分镜的配置、字幕、素材或代码。',
    },
    {
      name: 'delete_canvas_shot',
      label: '删除分镜',
      description: '删除指定序号的 Motion Canvas 分镜（1-based，已锁定的分镜不可删除）。',
    },
  ],
  'argument-dag': [
    {
      name: 'get_argument_dag',
      label: '读取论点图谱',
      description: '读取当前论点树的主题、原子论点、语义连线、叙事顺序与文章字数。',
    },
    {
      name: 'get_argument_article',
      label: '读取叙事顺序与成文',
      description: '读取完整的叙事顺序明细与 Markdown 成文正文，便于局部修改或校对。',
    },
    {
      name: 'upsert_argument_node',
      label: '新增/更新原子论点',
      description: '新增或更新一个原子论点节点（含主张、阐述、数据支撑、叙事角色及可选父节点连线）。',
    },
    {
      name: 'delete_argument_node',
      label: '删除原子论点',
      description: '删除指定原子论点节点及其关联连线（已锁定节点不可删除）。',
    },
    {
      name: 'upsert_argument_link',
      label: '新增/更新语义连线',
      description: '在两个原子论点之间建立有向语义连线（拆解/支撑/因果/递进/对比/反驳），自动检测闭环。',
    },
    {
      name: 'delete_argument_link',
      label: '删除语义连线',
      description: '删除指定 ID 的关系连线。',
    },
    {
      name: 'replace_argument_dag',
      label: '批量写入完整图谱',
      description: '一次性写入整棵原子论点 DAG 树（自动保留已锁定节点）。',
    },
    {
      name: 'set_narrative_order',
      label: '编排叙事顺序',
      description: '将 DAG 节点与关系连线按读者阅读节奏排序（允许重复），并可标注叙事角色与过渡提示。',
    },
    {
      name: 'update_narrative_order',
      label: '增量修改叙事顺序',
      description: '增量插入、移动、移除节点或关系连线（允许重复）或按拓扑重排叙事顺序。',
    },
    {
      name: 'set_argument_article',
      label: '写入最终成文',
      description: '严格按叙事顺序与原子节点已核实数据全量写入最终 Markdown 文章。',
    },
    {
      name: 'edit_argument_article',
      label: '局部修改成文',
      description: '对成文正文执行精确片段替换、末尾追加、开头插入或全量覆盖。',
    },
    {
      name: 'git_commit_argument_dag',
      label: 'Git 提交版本',
      description: '将当前论点树快照（含节点 Markdown、叙事顺序 narrative.md 与成文 article.md）提交为一个 Git 版本。',
    },
    {
      name: 'git_log_argument_dag',
      label: 'Git 查看版本历史',
      description: '查看论点树的 Git 提交历史（版本号、时间、提交说明）。',
    },
    {
      name: 'git_diff_argument_dag',
      label: 'Git 查看版本改动',
      description: '查看指定 Git 提交的改动详情或工作区差异。',
    },
    {
      name: 'git_restore_argument_dag',
      label: 'Git 回滚版本',
      description: '将论点树回滚恢复到指定的 Git 提交版本并实时同步画布。',
    },
  ],
  'prompt-tuner': [
    {
      name: 'list_child_prompts',
      label: '列出子智能体',
      description: '列出已连入的所有子智能体（不含提示词全文，查看全文请用 get_child_prompt）。',
    },
    {
      name: 'get_child_prompt',
      label: '查看子智能体内置记忆',
      description: '查看某个子智能体当前的内置记忆全文。',
    },
    {
      name: 'overwrite_child_prompt',
      label: '覆盖内置记忆',
      description: '覆盖：用新内容整体替换某个子智能体的内置记忆。',
    },
    {
      name: 'append_child_prompt',
      label: '追加内置记忆',
      description: '追加：在某个子智能体内置记忆末尾追加一段内容。',
    },
    {
      name: 'replace_child_prompt',
      label: '替换内置记忆文本',
      description: '局部替换某个子智能体内置记忆中的指定文本片段。',
    },
    {
      name: 'commit_child_prompt_version',
      label: '提交内置记忆版本',
      description: '为子智能体当前的内置记忆提交一个版本。没有版本时先提交基线再修改；修改后提交新版本。',
    },
    {
      name: 'list_child_prompt_versions',
      label: '查看内置记忆版本',
      description: '查看某个子智能体的全部内置记忆版本（不含全文），并标明当前是否有未提交的修改。',
    },
    {
      name: 'restore_child_prompt_version',
      label: '选版本覆盖内置记忆',
      description: '选中某个历史版本，用它覆盖子智能体当前的内置记忆。',
    },
    {
      name: 'rollback_child_prompt',
      label: '回退到上一版',
      description: '将子智能体的内置记忆回退到上一个已提交版本。',
    },
  ],
  'goal-agent': [
    {
      name: 'get_goal_task_tree',
      label: '查看全局任务树',
      description: '查看当前目标监督任务的完整任务树进度与各节点状态。',
    },
    {
      name: 'read_goal_task_node',
      label: '查看任务树节点详情',
      description: '读取任务树中指定节点的详细执行日志与输出内容。',
    },
    {
      name: 'finish_goal',
      label: '标记目标已完成',
      description: '全部任务正常完成且达成目标时调用，正式结束目标监工并汇总最终交付结果。',
    },
    {
      name: 'pause_goal',
      label: '暂停目标监工',
      description: '遇到持续阻塞需要人工介入时调用，暂停监工并向用户说明原因。',
    },
  ],
  'agent-memory': [
    {
      name: 'add_memory',
      label: '新增记忆',
      description:
        '在记忆节点中新建一条记忆（支持 Markdown）。写入时必须严格遵循该记忆节点配置的「写入提示词」；受条数上限和每条字数上限限制；若节点已锁定则禁止新建。',
    },
    {
      name: 'update_memory',
      label: '更新记忆',
      description:
        '编辑或追加更新记忆节点中的某条记忆（按 itemId 或从 1 开始的 index 定位）。若该条记忆已被用户锁定或节点已锁定，则严禁修改。',
    },
    {
      name: 'delete_memory',
      label: '删除记忆',
      description: '删除记忆节点中的指定记忆条目（按 itemId 或从 1 开始的 index 定位）。已锁定的记忆或节点严禁删除。',
    },
  ],
  'vector-kb': [
    {
      name: 'search_knowledge',
      label: '检索知识库',
      description: '按语义相似度检索已连入向量知识库中的相关文档片段。',
    },
    {
      name: 'add_knowledge',
      label: '写入知识库',
      description: '将新文档或文本片段向量化并写入指定向量知识库（节点已锁定时禁止写入）。',
    },
    {
      name: 'delete_knowledge',
      label: '删除知识文档',
      description: '按文档 ID 删除向量知识库中的指定条目（节点已锁定时禁止删除）。',
    },
  ],
  'task-list': [
    {
      name: 'batch_query_tasks',
      label: '批量查询任务',
      description:
        '批量查询已连入「任务列表」中的任务（支持按多状态 states、多任务 ids、多实体 e_ids、日期、关键词筛选；自动将超期任务标为 expired 并计算 ready）。',
    },
    {
      name: 'batch_create_tasks',
      label: '批量创建任务',
      description: '向「任务列表」批量新建一条或多条任务记录。',
    },
    {
      name: 'update_task',
      label: '修改单个任务',
      description:
        '修改「任务列表」中的指定任务：支持局部修改某个字段（含 input_data/output_data/extra_dict 嵌套 JSON 路径）或整体覆盖整个任务。',
    },
    {
      name: 'batch_update_tasks',
      label: '批量更新任务',
      description: '批量更新「任务列表」中指定任务的状态、进度、结果或元数据。',
    },
    {
      name: 'batch_delete_tasks',
      label: '批量删除任务',
      description: '按任务 ID 批量删除「任务列表」中的指定任务。',
    },
  ],
  'text-tree': [
    {
      name: 'get_text_tree',
      label: '读取文本树',
      description: '读取当前「文本树」节点的完整树形结构与节点内容。',
    },
    {
      name: 'upsert_tree_node',
      label: '新增/更新树节点',
      description: '在「文本树」中按节点 ID 新增或更新单个树节点的标题与正文。',
    },
    {
      name: 'set_text_tree',
      label: '整树覆盖写入',
      description: '用新的树形结构整体覆盖写入「文本树」（会跳过已锁定的节点）。',
    },
    {
      name: 'delete_tree_node',
      label: '删除树节点',
      description: '按节点 id 删除文本树中的指定节点（若节点或其子节点已锁定则拒绝删除）。',
    },
  ],
  'text-input': [
    {
      name: 'read_text_input',
      label: '读取文本输入',
      description: '读取已连入的「文本输入」节点当前文本或键值条目内容。',
    },
    {
      name: 'write_text_input',
      label: '修改文本输入',
      description: '修改或追加写入未锁定的「文本输入」节点内容，并实时同步到画布。',
    },
  ],
  'image-input': [
    {
      name: 'read_image_input',
      label: '读取图片输入',
      description: '读取已连入的「图片输入」节点当前的图片链接或图片列表。',
    },
    {
      name: 'write_image_input',
      label: '修改图片输入',
      description: '更新未锁定的「图片输入」节点图片内容（支持图片 URL 或本机路径），并实时同步到画布。',
    },
  ],
  'prompt-template': [
    {
      name: 'read_prompt_template',
      label: '读取提示词模板',
      description: '读取已连入的「提示词模板」节点当前模板原文及占位变量。',
    },
    {
      name: 'write_prompt_template',
      label: '修改提示词模板',
      description: '覆写、追加或局部替换未锁定的「提示词模板」节点内容。',
    },
  ],
  preview: [
    {
      name: 'read_preview',
      label: '查看预览内容',
      description: '查看已连入的「预览」节点当前展示的文本、图片、视频、音频或 HTML 内容。',
    },
    {
      name: 'write_preview',
      label: '修改预览内容',
      description: '覆写、追加或局部替换未锁定的「预览」节点内容并实时同步到画布。',
    },
    {
      name: 'replace_preview_text',
      label: '替换预览文本',
      description: '精准查找并替换未锁定的「预览」节点中的指定文本片段（支持单处、全量或批量替换）。',
    },
  ],
  'python-scripts': [
    {
      name: 'list_python_scripts',
      label: '列出脚本',
      description: '列出已连入的 Python 脚本节点所在目录中所有可用 .py 脚本的名称与简介。',
    },
    {
      name: 'read_python_script',
      label: '读取脚本源码',
      description: '读取指定 Python 脚本的完整源码。',
    },
    {
      name: 'run_python_code',
      label: '运行临时代码',
      description: '在受控 Python 环境中直接执行一段临时 Python 代码（不落盘、跑完即弃），返回标准输出与错误。',
    },
    {
      name: 'run_python_script',
      label: '运行持久化脚本',
      description: '执行已保存的持久化 .py 脚本并传入命令行参数或标准输入。',
    },
    {
      name: 'save_python_script',
      label: '保存/更新脚本',
      description: '将需要长期复用的 Python 脚本保存到脚本目录中（节点已锁定时禁止修改）。',
    },
    {
      name: 'delete_python_script',
      label: '删除脚本',
      description: '删除指定名称的持久化 Python 脚本（节点已锁定时禁止删除）。',
    },
  ],
  'shell-cli': [
    {
      name: 'run_shell_command',
      label: '执行本机命令',
      description: '在指定工作目录中执行一条本机命令行指令，返回退出码与输出内容。',
    },
  ],
  'cli-client': [
    {
      name: 'send_cli_message',
      label: '向 CLI 发送消息',
      description: '向已绑定的本地 CLI 客户端（如 Claude Code / Codex / Gemini CLI 等）发送任务消息并接收完整回复。',
    },
  ],
  'web-search': [
    {
      name: 'web_search',
      label: '联网搜索',
      description: '执行实时联网搜索，返回相关网页标题、摘要与链接列表。',
    },
    {
      name: 'web_fetch',
      label: '抓取网页正文',
      description: '抓取指定 URL 的网页正文内容并清洗为易读文本。',
    },
  ],
  'ego-skill': [
    {
      name: 'read_ego_guide',
      label: '读取浏览器指南',
      description: '读取 Ego 浏览器自动化脚本文档与常用 API 写法。',
    },
    {
      name: 'run_ego_script',
      label: '执行浏览器脚本',
      description:
        '在 ego-browser nodejs 运行时中执行一段 ESM JavaScript 脚本（支持 top-level await，直接操控本机已登录的 Ego 浏览器），抓取/下载的素材默认保存到素材目录。',
    },
  ],
  'douyin-cli': [
    {
      name: 'douyin_cli',
      label: '调用抖音开放接口',
      description: '调用 douyin-open-cli 查询抖音开放平台作品列表、文案、收藏作品等数据。',
    },
  ],
  'video-read': [
    {
      name: 'read_video_overview',
      label: '读取视频概览',
      description:
        '快速过本地或网上视频，生成带时间码宫格图并调用视觉模型分析。支持可选片段 [startSec, endSec] 与细度 detail（coarse / standard / fine）。',
    },
    {
      name: 'inspect_video_frame',
      label: '抽帧查看画面',
      description: '抽取指定时间点的高清视频单帧并调用视觉模型精看细节。',
    },
  ],
  'media-capture': [
    {
      name: 'clip_local_video',
      label: '截取本地视频片段',
      description: '按起止时间裁剪本地视频文件并输出新片段到素材目录。',
    },
    {
      name: 'record_web_video',
      label: '录制网上视频片段',
      description: '通过 Ego 浏览器录制指定网页视频片段并保存到素材目录。',
    },
  ],
  'ffmpeg-skill': [
    {
      name: 'ffprobe_media',
      label: '探测音视频信息',
      description: '使用 ffprobe 探测音视频文件的分辨率、时长、帧率、编码与音轨信息。',
    },
    {
      name: 'run_ffmpeg',
      label: '安全执行 FFmpeg',
      description: '执行 FFmpeg 命令处理音视频转码、裁剪、拼接、混音与字幕烧录。',
    },
  ],
  'sfx-skill': [
    {
      name: 'generate_audio',
      label: '音效生成',
      description: '输入音效代码，离线合成基础波形或自定义采样并返回 WAV。',
    },
  ],
  'subtitle-asr': [
    {
      name: 'transcribe_subtitles',
      label: '音频/视频转字幕',
      description: '对音频或视频文件执行语音识别（ASR），生成带时间戳的逐句字幕与文本。',
    },
  ],
  'jev-judge': [
    {
      name: 'jev_judge',
      label: '多模态视觉质量判断',
      description:
        '使用 Jev / Gemini Decisions API 对图片、视频（自动抽关键帧）及标题/描述进行多模态结构化质量判断。优先使用批量模式传入包含图片/视频、title、description 的完整对象列表。',
    },
  ],
  'json-preview': [
    {
      name: 'get_json_preview',
      label: '读取预览数据',
      description: '查看「JSON 预览」节点当前的记录列表（支持按 1-based 序号范围分页查询），用于修改或删除前核对现有数据。',
    },
    {
      name: 'add_json_preview_items',
      label: '追加数据行',
      description: '向「JSON 预览」节点的现有列表中增量新增 1 条或多条记录（保留原有数据，不清空）。支持追加到末尾或指定 1-based 插入位置。',
    },
    {
      name: 'show_json_preview',
      label: '全量覆盖预览',
      description:
        '将结构化 JSON 数据全量覆写推送到已开启「管理」权限的「JSON 预览」节点进行可视化表格/树形展示；若节点未锁定，也可通过 visualConfig 一并配置表格列字段。',
    },
    {
      name: 'configure_json_preview',
      label: '配置表格列与样式',
      description: '修改已连入的「JSON 预览」节点的表格配置（显示的列字段、自定义列名、渲染类型、数据源路径、对齐方式）；若节点已锁定表格配置则禁止修改。',
    },
    {
      name: 'update_json_preview_item',
      label: '修改指定行',
      description: '修改「JSON 预览」节点中的指定记录（保留其余数据）。可按 1-based 序号 index 定位，或按字段匹配 matchField + matchValue 定位。',
    },
    {
      name: 'delete_json_preview_items',
      label: '删除指定行',
      description: '删除「JSON 预览」节点中的指定记录（保留其余数据）。可按 1-based 序号数组 indices 删除，或按 matchField + matchValue 匹配删除。',
    },
    {
      name: 'clear_json_preview',
      label: '清空预览数据',
      description: '清空「JSON 预览」节点中的全部数据记录（需开启「管理」权限）。',
    },
  ],
  'api-request': [
    {
      name: 'call_api',
      label: '调用 HTTP 接口',
      description: '调用已连入的「API 请求」节点对应的 HTTP 接口，支持按需覆盖查询参数与请求体并返回响应结果。',
    },
  ],
  'text-to-image': [
    {
      name: 'batch_generate_images',
      label: '批量并发生图',
      description:
        '批量并发生图：一次提交多张图片的生成任务，按设定的并发数（默认 5 并发，可按节点配置或参数覆盖）同时生成。需要生成 2 张及以上图片时，优先使用本工具替代逐张串行调用。',
    },
  ],
}

const TOOL_SPEC_BY_NAME: Record<string, ToolPromptSpec> = (() => {
  const map: Record<string, ToolPromptSpec> = {}
  for (const item of SYSTEM_TOOLS_CATALOG) {
    map[item.name] = item
  }
  for (const list of Object.values(NODE_TOOL_SPECS)) {
    if (!list) continue
    for (const item of list) {
      if (!map[item.name]) map[item.name] = item
    }
  }
  return map
})()

export function getNodeToolSpecs(kind: NodeKind): ToolPromptSpec[] {
  return NODE_TOOL_SPECS[kind] ?? []
}

export function getSystemToolByName(name: string): ToolPromptSpec | undefined {
  return SYSTEM_TOOLS_CATALOG.find((t) => t.name === name)
}

export function getDefaultToolDescription(toolName: string): string {
  return TOOL_SPEC_BY_NAME[toolName]?.description ?? ''
}
