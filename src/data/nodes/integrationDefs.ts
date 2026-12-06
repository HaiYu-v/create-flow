import {
  Filter,
  GitBranch,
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
} satisfies Record<string, NodeDefinition>
