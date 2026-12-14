import {
  Filter,
  GitBranch,
  GitFork,
  Globe,
  Music2,
  ShieldCheck,
  Terminal,
  Webhook,
} from '@lucide/vue'
import { WechatIcon } from '@/components/icons/PlatformIcons'
import type { NodeDefinition } from '@/types/graph'
import { defineAgentNode } from './agentBaseDef'

export const INTEGRATION_NODE_DEFS = {
  'api-request': {
    kind: 'api-request',
    title: 'API 请求',
    typeName: 'ApiRequest',
    category: 'transform',
    icon: Webhook,
    description: '通用 HTTP API 请求节点：支持自定义方法、请求头、密钥注入、JSON 字段提取以及多条并发池执行。',
    width: 316,
    inputs: [
      { id: 'data', label: '数据', type: 'MEDIA', optional: true, multiple: true },
    ],
    outputs: [
      { id: 'JSON', label: '响应 JSON', type: 'TEXT' },
      { id: 'API_TOOL', label: 'API 工具', type: 'TOOL', placement: 'top' },
      { id: 'VISUAL_CONFIG', label: '表格配置', type: 'CONFIG', placement: 'top' },
    ],
    widgets: [
      { key: 'method', label: '方法', kind: 'select', default: 'GET', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
      { key: 'url', label: '请求地址', kind: 'text', default: '', placeholder: 'https://api.example.com/v1/...（支持 {{item}}）' },
      { key: 'queryParams', label: 'Query 参数', kind: 'textarea', rows: 2, default: '' },
      { key: 'headerRows', label: '请求头列表', kind: 'textarea', rows: 2, default: '' },
      { key: 'bodyType', label: 'Body 类型', kind: 'select', default: 'none', options: ['none', 'json', 'form', 'raw'] },
      { key: 'formRows', label: 'Form 字段', kind: 'textarea', rows: 2, default: '' },
      { key: 'concurrency', label: '并发数', kind: 'number', default: 1, min: 1, max: 20, step: 1 },
      { key: 'batchMode', label: '批量模式', kind: 'select', default: 'auto', options: ['auto', 'single'] },
      { key: 'timeoutSec', label: '超时(秒)', kind: 'number', default: 30, min: 1, max: 600, step: 5 },
      { key: 'headers', label: '请求头', kind: 'textarea', rows: 2, default: '', placeholder: 'JSON 或每行 Key: Value（支持 {{SECRET}}）' },
      { key: 'body', label: '请求体', kind: 'textarea', rows: 3, default: '', placeholder: 'JSON 或文本（支持 {{item}} / {{body}}）' },
      { key: 'extractPath', label: '提取路径', kind: 'text', default: '', placeholder: '可选，如 data.url 或 choices.0.message.content' },
    ],
  },
  'api-filter': defineAgentNode({
    kind: 'api-filter',
    title: '筛选 API 数据',
    typeName: 'ApiFilter',
    category: 'transform',
    icon: Filter,
    description: 'ReAct 智能数据筛选节点：把连入的 API 请求组件作为工具自主调用（支持多页翻页），按外部输入的筛选要求保留符合条件的数据。',
    width: 348,
    extraToolHandles: ['apiTool', 'tools', 'data'],
    inputs: [
      { id: 'apiTool', label: 'API 工具', type: 'TOOL', optional: true, multiple: true, placement: 'top' },
      { id: 'criteria', label: '筛选要求', type: 'TEXT' },
    ],
    outputs: [
      { id: 'JSON', label: '筛选 JSON', type: 'TEXT' },
      { id: 'VISUAL_CONFIG', label: '表格配置', type: 'CONFIG', placement: 'top' },
    ],
    widgets: [
      { key: 'model', label: '判断模型', kind: 'model', modelKind: 'text', default: '' },
      { key: 'apiDoc', label: 'API 调用说明', kind: 'textarea', rows: 3, default: '', placeholder: '例如：分页参数为 page（从 1 开始）或 cursor（取上一页 data.cursor），当 has_more 为 false 时停止' },
      { key: 'maxKeep', label: '最多保留', kind: 'number', default: 0, min: 0, max: 500, step: 1 },
      { key: 'maxSteps', label: '最大轮次', kind: 'number', default: 200, min: 2, max: 500, step: 1 },
      { key: 'visualConfig', label: '视图配置', kind: 'textarea', rows: 2, default: '' },
    ],
  }),
  'wechat-ilink': {
    kind: 'wechat-ilink',
    title: '微信接入',
    typeName: 'WechatIlink',
    category: 'transform',
    icon: WechatIcon,
    description: '基于微信 iLink Bot API 扫码绑定个人微信，支持消息拉取与回复发送。',
    width: 316,
    inputs: [
      { id: 'text', label: '发送文本', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'TEXT', label: '收到消息', type: 'TEXT' },
    ],
    widgets: [
      { key: 'baseUrl', label: '网关地址', kind: 'text', default: 'https://ilinkai.weixin.qq.com' },
      { key: 'accountKey', label: '绑定键', kind: 'text', default: '' },
    ],
  },
  'python-scripts': {
    kind: 'python-scripts',
    title: 'Python 脚本',
    typeName: 'PythonScripts',
    category: 'transform',
    icon: Terminal,
    description: '可连入智能体的 Python 脚本工具箱：展示可用脚本列表，智能体可自主创建、维护并执行脚本；锁定后仅可执行不可修改。',
    width: 328,
    inputs: [],
    outputs: [
      { id: 'SCRIPTS', label: '脚本工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'scriptsDir', label: '脚本目录', kind: 'text', default: '', placeholder: '留空使用全局设置目录' },
      { key: 'scripts', label: '脚本列表', kind: 'textarea', rows: 4, default: '[]' },
    ],
  },
  'git-repo': {
    kind: 'git-repo',
    title: 'Git 版本管理',
    typeName: 'GitRepo',
    category: 'transform',
    icon: GitBranch,
    description: '连入「分镜-canvas」顶部工具口后，可将所有分镜 TSX 代码与字幕配置同步到本地 Git 仓库，支持一键提交版本、查看变更与任意历史回滚。',
    width: 300,
    inputs: [],
    outputs: [
      { id: 'GIT', label: 'Git 工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'repoDir', label: '仓库目录', kind: 'text', default: '', placeholder: '留空自动创建本地 Git 仓库' },
      { key: 'branch', label: '分支', kind: 'text', default: 'main' },
    ],
  },
  'douyin-cli': {
    kind: 'douyin-cli',
    title: '抖音开放 CLI',
    typeName: 'DouyinCli',
    category: 'input',
    icon: Music2,
    description:
      '抖音开放 CLI 工具组件：连入 ReAct / 智能体的「工具」端口后，即可查询自己的作品列表、解析作品文本、查询收藏作品（需先在「设置 → 工具 CLI」安装并扫码登录）。',
    width: 268,
    inputs: [],
    outputs: [
      { id: 'DOUYIN', label: '抖音工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'note', label: '补充说明', kind: 'textarea', rows: 2, default: '', placeholder: '可选：补充查询偏好或使用约束…' },
    ],
  },
  'shell-cli': {
    kind: 'shell-cli',
    title: '命令行',
    typeName: 'ShellCli',
    category: 'transform',
    icon: Terminal,
    description:
      '命令行执行工具：连入 ReAct / 智能体 / 发布组件的「工具」端口后，智能体可在本机终端执行命令（如 ffmpeg、python、git、文件处理等）并获取输出。',
    width: 280,
    inputs: [],
    outputs: [
      { id: 'SHELL', label: '命令行工具', type: 'TOOL', placement: 'top' },
    ],
    widgets: [
      { key: 'cwd', label: '工作目录', kind: 'text', default: '', placeholder: '留空使用素材存储目录' },
      { key: 'shell', label: '终端类型', kind: 'select', default: 'auto', options: ['auto', 'powershell', 'cmd', 'bash'] },
      { key: 'timeoutSec', label: '超时(秒)', kind: 'number', default: 60, min: 5, max: 600, step: 5 },
      { key: 'note', label: '补充说明', kind: 'textarea', rows: 2, default: '', placeholder: '可选：给智能体的命令使用说明或约束…' },
    ],
  },
  'web-search': {
    kind: 'web-search',
    title: '联网搜索',
    typeName: 'WebSearch',
    category: 'input',
    icon: Globe,
    description:
      '基于 DeepSeek 模型服务端内置联网（Responses API web_search，免独立搜索费）的联网搜索与网页读取工具：连入任意智能体顶部「工具」口即可赋予 web_search 与 web_fetch 能力。',
    width: 304,
    inputs: [
      { id: 'query', label: '搜索词/网址', type: 'TEXT', optional: true },
    ],
    outputs: [
      { id: 'WEB_SEARCH_TOOL', label: '联网工具', type: 'TOOL', placement: 'top' },
      { id: 'JSON', label: '搜索结果', type: 'TEXT' },
    ],
    widgets: [
      { key: 'baseUrl', label: 'API 地址', kind: 'text', default: 'https://api.deepseek.com' },
      { key: 'apiKeyEnv', label: '密钥名', kind: 'text', default: 'DEEPSEEK_API_KEY' },
      { key: 'defaultCount', label: '参考来源数', kind: 'number', default: 10, min: 1, max: 30, step: 1 },
      { key: 'query', label: '搜索词/网址', kind: 'text', default: '' },
      { key: 'note', label: '补充说明', kind: 'text', default: '' },
    ],
  },
  'jev-judge': {
    kind: 'jev-judge',
    title: 'Jev 判断',
    typeName: 'JevJudge',
    category: 'transform',
    icon: GitFork,
    description:
      '对接 Jev / Gemini Decisions API，支持多媒体（图片/视频抽帧/文本/批量列表）打分、选项分类与多维加权质检，支持按分排序取 Top N，也可作为 Agent 技能使用。',
    width: 348,
    inputs: [
      { id: 'state', label: '多媒体输入', type: 'MEDIA', optional: true },
    ],
    outputs: [
      { id: 'JEV_TOOL', label: 'Jev 技能', type: 'TOOL', placement: 'top' },
      { id: 'JSON', label: '详情', type: 'TEXT' },
    ],
    widgets: [
      { key: 'templateId', label: '模板', kind: 'text', default: '' },
      { key: 'model', label: 'Jev 模型', kind: 'text', default: '' },
      { key: 'mode', label: '判断模式', kind: 'select', default: 'score', options: ['score', 'choice', 'multi'] },
      { key: 'instructions', label: '判断问题', kind: 'textarea', rows: 2, default: '', placeholder: '例如：综合画质、构图与无水印程度为该素材打分' },
      { key: 'threshold', label: '通过阈值', kind: 'number', default: 0.7, min: 0, max: 1, step: 0.05 },
      { key: 'maxScore', label: '满分基准', kind: 'number', default: 5, min: 2, max: 1000, step: 1 },
      { key: 'minScore', label: '及格分', kind: 'number', default: 3.5, min: 0, max: 1000, step: 0.5 },
      { key: 'topK', label: 'Top N', kind: 'number', default: 0, min: 0, max: 100, step: 1 },
      {
        key: 'criteriaJson',
        label: '单选选项',
        kind: 'textarea',
        rows: 3,
        default: JSON.stringify([
          { key: 'documentary', description: '真实摄影或自然纪实画面' },
          { key: 'commercial', description: '商业广告或白底产品图' },
          { key: 'other', description: '其他不适合的画面' },
        ]),
      },
      {
        key: 'levelsJson',
        label: '打分刻度',
        kind: 'textarea',
        rows: 3,
        default: JSON.stringify([
          '1分：模糊、带水印或明显残缺',
          '2分：清晰度一般或构图杂乱',
          '3分：清晰干净、基本可用',
          '4分：高清锐利、光影构图优秀',
          '5分：电影级纪录片质感，强烈推荐',
        ]),
      },
      {
        key: 'questionsJson',
        label: '多维质检项',
        kind: 'textarea',
        rows: 4,
        default: JSON.stringify([
          {
            key: 'no_watermark',
            label: '无水印',
            type: 'noul',
            instructions:
              '仔细检查画面四角、边缘与中央：画面是否完全干净，没有任何平台水印/角标LOGO、图库半透明水印（如 Getty/Shutterstock/视觉中国/摄图网）、网站域名、作者署名、大面积字幕遮挡、拼图边框或二维码？只要出现任何水印、角标或文字水印都判定为否。',
            threshold: 0.8,
            weight: 2,
            required: true,
          },
          {
            key: 'clarity',
            label: '画质构图',
            type: 'score',
            instructions: '按 1~5 分评估画面的清晰度、对焦和构图质量。',
            levels: [
              '1分：严重模糊、马赛克或主体被裁断',
              '2分：偏糊或构图杂乱',
              '3分：清晰可用、构图正常',
              '4分：高清锐利、构图良好',
              '5分：电影/纪录片大片质感',
            ],
            minScore: 3.2,
            weight: 3,
            required: true,
          },
          {
            key: 'relevance',
            label: '主题贴合',
            type: 'noul',
            instructions: '画面主体是否与描述/标题中的主题高度贴合？',
            threshold: 0.6,
            weight: 2,
            required: true,
          },
        ]),
      },
      { key: 'mediaField', label: '媒体字段', kind: 'text', default: '', placeholder: '留空自动识别 image/video/path 等字段' },
      { key: 'concurrency', label: '批量并发', kind: 'number', default: 3, min: 1, max: 8, step: 1 },
      { key: 'timeoutSec', label: '超时(秒)', kind: 'number', default: 30, min: 5, max: 300, step: 5 },
    ],
  },
  'data-filter': defineAgentNode({
    kind: 'data-filter',
    title: '数据过滤',
    typeName: 'DataFilter',
    category: 'transform',
    icon: Filter,
    description:
      '基于 ReAct 智能体的数据过滤节点：顶部可连入「Python 脚本」「Jev 判断」等工具，自主编排硬过滤与多模态视觉质检，输出通过与淘汰两路数据。',
    width: 344,
    defaultParallelTools: true,
    inputs: [
      { id: 'data', label: '待过滤数据', type: 'MEDIA', optional: true, multiple: true },
    ],
    outputs: [
      { id: 'PASSED', label: '通过', type: 'TEXT' },
      { id: 'REJECTED', label: '淘汰', type: 'TEXT' },
      { id: 'JSON', label: '详情', type: 'TEXT' },
    ],
    widgets: [
      {
        key: 'filterPrompt',
        label: '过滤要求',
        kind: 'textarea',
        rows: 4,
        default: '',
        placeholder: '例如：先用 Python 脚本筛掉宽度小于 1080px 或重复的图片，再用 Jev 判断按无水印和清晰度打分，保留最高分的前 3 条。',
      },
      { key: 'maxKeep', label: '最多保留', kind: 'number', default: 0, min: 0, max: 500, step: 1 },
    ],
  }),
  'quality-judge': defineAgentNode({
    kind: 'quality-judge',
    title: '质量判断',
    typeName: 'QualityJudge',
    category: 'transform',
    icon: ShieldCheck,
    description:
      '基于智能体的复合质量判断节点：可自由组合 Python 脚本初筛、AI 模型 / Jev 模型评估与人工逐条终审（含 AI 预审），支持打分、选项与多维质检并按结果分流。',
    width: 368,
    defaultParallelTools: true,
    inputs: [
      { id: 'input', label: '待评判内容', type: 'MEDIA', optional: true, multiple: true },
    ],
    outputs: [
      { id: 'RESULT', label: '详情', type: 'TEXT' },
    ],
    widgets: [
      { key: 'enablePython', label: 'Python 脚本', kind: 'toggle', default: false },
      { key: 'enableAi', label: 'AI 评估', kind: 'toggle', default: true },
      { key: 'aiEngine', label: 'AI 引擎', kind: 'text', default: 'agent' },
      { key: 'jevModel', label: 'Jev 模型', kind: 'text', default: '' },
      { key: 'enableHuman', label: '人工审核', kind: 'toggle', default: false },
      { key: 'humanAiPreReview', label: '人工 AI 预审', kind: 'toggle', default: true },
      { key: 'shortCircuit', label: '漏斗短路', kind: 'toggle', default: true },
      {
        key: 'pythonCode',
        label: 'Python 质检脚本',
        kind: 'textarea',
        rows: 5,
        default: `import json, sys

payload = json.loads(sys.stdin.read() or "{}")
items = payload.get("items", [])
results = []
for idx, item in enumerate(items):
    text = item if isinstance(item, str) else json.dumps(item, ensure_ascii=False)
    ok = len(text.strip()) > 0
    results.append({
        "index": idx,
        "passed": ok,
        "score": 5 if ok else 1,
        "reason": "基础内容完整" if ok else "内容为空"
    })
print(json.dumps({"results": results}, ensure_ascii=False))`,
      },
      { key: 'templateId', label: '评判模板', kind: 'text', default: '' },
      { key: 'mode', label: '判断方式', kind: 'text', default: 'score' },
      { key: 'instructions', label: '评判标准', kind: 'textarea', rows: 2, default: '' },
      { key: 'maxScore', label: '满分', kind: 'number', default: 5, min: 2, max: 1000, step: 1 },
      { key: 'minScore', label: '及格线', kind: 'number', default: 3.5, min: 0, max: 1000, step: 0.5 },
      { key: 'threshold', label: '通过阈值', kind: 'number', default: 0.7, min: 0, max: 1, step: 0.05 },
      { key: 'topK', label: 'Top-K', kind: 'number', default: 0, min: 0, max: 500, step: 1 },
      {
        key: 'criteriaJson',
        label: '选项列表',
        kind: 'textarea',
        rows: 3,
        default: JSON.stringify([
          { key: 'pass', description: '合格，可直接用于后续环节' },
          { key: 'revise', description: '需修改，存在可修复的小问题' },
          { key: 'reject', description: '不合格，淘汰' },
        ]),
      },
      {
        key: 'levelsJson',
        label: '打分刻度',
        kind: 'textarea',
        rows: 3,
        default: JSON.stringify([
          '1分：不合格，无法使用',
          '2分：明显瑕疵，不建议使用',
          '3分：基本可用，略有不足',
          '4分：质量优秀，符合预期',
          '5分：精品级别，强烈推荐',
        ]),
      },
      {
        key: 'questionsJson',
        label: '多维质检项',
        kind: 'textarea',
        rows: 4,
        default: JSON.stringify([
          {
            key: 'completeness',
            label: '完整性',
            type: 'score',
            instructions: '内容结构是否完整、无关键信息缺失？',
            levels: [
              '1分：严重残缺',
              '2分：缺少关键部分',
              '3分：基本完整',
              '4分：完整清晰',
              '5分：非常完整详实',
            ],
            minScore: 3.5,
            weight: 2,
            required: true,
          },
          {
            key: 'quality',
            label: '综合质量',
            type: 'score',
            instructions: '从表达流畅度、准确度或视觉观感综合打分。',
            levels: [
              '1分：质量极差',
              '2分：质量偏低',
              '3分：达到及格线',
              '4分：表现优秀',
              '5分：专业精品水准',
            ],
            minScore: 3.5,
            weight: 3,
            required: true,
          },
        ]),
      },
      { key: 'mediaField', label: '媒体字段', kind: 'text', default: '', placeholder: '留空自动识别 image/video/path 等字段' },
      { key: 'concurrency', label: '批量并发', kind: 'number', default: 3, min: 1, max: 8, step: 1 },
      { key: 'timeoutSec', label: '超时(秒)', kind: 'number', default: 30, min: 5, max: 300, step: 5 },
    ],
  }),
} satisfies Record<string, NodeDefinition>
