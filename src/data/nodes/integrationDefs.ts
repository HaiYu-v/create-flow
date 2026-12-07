import {
  Filter,
  GitBranch,
  GitFork,
  Music2,
  Terminal,
  Webhook,
} from '@lucide/vue'
import { WechatIcon } from '@/components/icons/PlatformIcons'
import type { NodeDefinition } from '@/types/graph'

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
  'api-filter': {
    kind: 'api-filter',
    title: '筛选 API 数据',
    typeName: 'ApiFilter',
    category: 'transform',
    icon: Filter,
    description: 'ReAct 智能数据筛选节点：把连入的 API 请求组件作为工具自主调用（支持多页翻页），按外部输入的筛选要求保留符合条件的数据。',
    width: 348,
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
  },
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
  'jev-judge': {
    kind: 'jev-judge',
    title: 'Jev 判断',
    typeName: 'JevJudge',
    category: 'transform',
    icon: GitFork,
    description:
      '对接 TypeSafe AI 官方 Jev API，支持是非（Noul）、单选（Choice）、打分（Score）三种结构化判断，并按命中结果自动路由下游分支。',
    width: 344,
    inputs: [
      { id: 'state', label: '待判断内容', type: 'MEDIA', optional: true },
    ],
    outputs: [
      { id: 'RESULT', label: '判断结论', type: 'TEXT' },
      { id: 'JSON', label: '完整 JSON', type: 'TEXT' },
    ],
    widgets: [
      { key: 'endpoint', label: 'API 地址', kind: 'text', default: 'https://api.typesafe.ai/v1/systemone', placeholder: 'https://api.typesafe.ai/v1/systemone' },
      { key: 'apiKey', label: 'API Key', kind: 'text', default: '', placeholder: 'jv_live_... 或 {{TYPESAFE_API_KEY}}' },
      { key: 'model', label: '模型', kind: 'text', default: 'jev-latest', placeholder: 'jev-latest' },
      { key: 'mode', label: '判断模式', kind: 'select', default: 'noul', options: ['noul', 'choice', 'score'] },
      { key: 'instructions', label: '判断问题', kind: 'textarea', rows: 2, default: '', placeholder: '例如：这条内容是否需要人工介入处理？' },
      { key: 'threshold', label: '通过阈值', kind: 'number', default: 0.5, min: 0, max: 1, step: 0.05 },
      {
        key: 'criteriaJson',
        label: '单选选项',
        kind: 'textarea',
        rows: 3,
        default: JSON.stringify([
          { key: 'yes', description: '符合条件' },
          { key: 'no', description: '不符合条件' },
        ]),
      },
      {
        key: 'levelsJson',
        label: '打分等级',
        kind: 'textarea',
        rows: 2,
        default: JSON.stringify(['low', 'medium', 'high']),
      },
      { key: 'timeoutSec', label: '超时(秒)', kind: 'number', default: 30, min: 5, max: 300, step: 5 },
    ],
  },
} satisfies Record<string, NodeDefinition>
