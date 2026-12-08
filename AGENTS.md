## 技术栈：
- 框架：Vue3
- 构建：Vite + TypeScript
- 状态管理：Pinia
- 路由：Vue Router
- 样式：PostCSS + TailwindCSS
- 请求：Axios
- 图表：ECharts
- markdown: md-editor-v3
- UI：Ant Design Vue 
- 拖拽: sortablejs

## 我的要求:
- 能用tailwind就用，尽量少写css
- tailwind配置全局important, 不要使用!
- <template> 要给关键组件添加注释, 如`<!-- 左侧：目录树 -->`
- 尽可能使用ant官方组件
- 主题,配色相关的全局样式, 都写入style.css
- 已经对接后端的, 就不需要mock了
- 有的id,code我会用long, 前端请用str对应, 避免被截断
- 界面不要有多余的累赘描述
- 所有的素材, 不管是生图, 还是ego抓取的素材, 都统一放到素材目录下(在设置里配置的那个目录)

## 项目目录结构
```
create-flow/
├── AGENTS.md                        # Agent 总纲规则（常驻加载）
├── .agents/                         # Agent 细粒度规则与技能
│   ├── rules/                       # frontend-ui.md / node-dev.md / backend-sidecar.md
│   └── skills/                      # add-workflow-node / verify-release
│
├── src/                             # 前端渲染层（Vue 3 + Vite + TypeScript）
│   ├── main.ts                      # 入口：Pinia / Ant Design Vue / 样式挂载
│   ├── App.vue                      # 根容器：ConfigProvider 主题 + 布局骨架
│   ├── assets/                      # 全局样式与静态资源（main.css 主题 token）
│   ├── types/                       # 纯 TypeScript 类型定义（graph / model / plan / videoEditor）
│   ├── data/                        # 静态注册表与常量（nodeDefs / modelCatalog / 平台规格）
│   │
│   ├── stores/                      # Pinia 状态管理
│   │   ├── useGraphStore.ts         # 画布节点、连线、撤销重做、分组
│   │   ├── useProjectStore.ts       # 多工作流项目管理与持久化
│   │   ├── useTaskStore.ts          # 执行状态、SSE 事件流、日志
│   │   ├── useModelStore.ts         # 模型提供商 / CLI / ACP / TTS 配置
│   │   ├── useSettingsStore.ts      # 外观、画布、目录、服务地址
│   │   ├── useCredentialStore.ts    # 脱敏凭据管理
│   │   └── useConfirmStore.ts / useToastStore.ts
│   │
│   ├── services/                    # 前端与后端通信层（按域拆分，替代单个大 cloudApi.ts）
│   │   ├── http.ts                  # 基础 fetch 封装、错误归一化
│   │   ├── workflowApi.ts           # 提交执行计划、SSE 订阅、项目读写
│   │   ├── modelApi.ts              # 模型发现、CLI/ACP 检测与测试、TTS 试听
│   │   ├── agentApi.ts              # 智能体对话、上下文压缩、向量知识库
│   │   └── mediaApi.ts              # 素材工作台、媒体缓存、目录选择器
│   │
│   ├── composables/                 # 可复用组合式逻辑（useReactNode / useVisualConfigSync / useCanvasShortcuts）
│   ├── mappers/                     # 数据转换（workflowMapper：画布 ↔ 执行计划）
│   ├── utils/                       # 纯工具函数（markdown / highlight / format / resultParser）
│   │
│   ├── components/                  # 通用与业务 UI 组件
│   │   ├── layout/                  # ActionBar / SideNav / TabStrip / StatusBar / Inspector / LogDrawer
│   │   ├── common/                  # WidgetField / DirectoryInput / ConfirmDialog / ToastHost / ContextMenu
│   │   ├── modals/                  # SettingsModal / JsonDialog / ResultPreviewModal / StoryboardSubtitleModal / VideoEditorModal
│   │   ├── preview/                 # JsonPreviewPanel / JsonVisualPreview / JsonTreeNode / AudioWaveformStrip
│   │   ├── material/                # 素材工作台相关组件
│   │   └── settings/                # ModelSettings / CliSettings / AcpSettings / TtsSettings / CredentialSettings / SiteSessionSettings
│   │
│   └── nodes/                       # 画布节点组件（按类别分文件夹，避免 20+ 文件平铺）
│       ├── core/                    # BaseNode / GroupNode / TextInput / ImageInput / PromptTemplate
│       ├── ai/                      # AgentNode / SmartAgentNode / MemoryNode / VectorKbNode / EgoSkillNode
│       ├── integration/             # ApiRequestNode / ApiFilterNode / PythonScriptsNode / NewsFetchNode
│       ├── media/                   # StoryboardNode / VideoEditorNode / TtsNode / MaterialListNode / MaterialAiNode
│       └── publish/                 # PreviewNode / JsonPreviewNode / WorkPreviewNode / PublishNode
│
├── server/                          # 后端 Sidecar 引擎（Node 24 + TS + node:sqlite）
│   ├── index.ts                     # HTTP/SSE 服务入口与路由分发
│   ├── routes/                      # 按业务拆分路由（workflow / acp / cli / kb / media / tts / system）
│   ├── engine/                      # 调度与执行引擎
│   │   ├── engine.ts                # DAG 拓扑调度器、运行态管理、SSE 广播
│   │   └── executors/               # 拆分目前 4000+ 行的 executors.ts
│   │       ├── index.ts             # 执行器注册分发
│   │       ├── llm.ts               # AI 文本/生图/视觉调用
│   │       ├── agent.ts             # ReAct / 智能体 / API Filter Agent（reactAgent.ts）
│   │       ├── storyboard.ts        # 分镜拆解、批量生图/语音、视频合成调用
│   │       ├── apiRequest.ts        # HTTP 请求与批量执行
│   │       └── publish.ts           # 多平台发布、作品预览、站点会话
│   ├── runners/                     # 外部能力适配层
│   │   ├── acpRunner.ts             # 标准 ACP JSON-RPC stdio 客户端
│   │   ├── cliRunner.ts             # 本地 CLI 执行与会话发现
│   │   ├── pythonScriptRunner.ts    # Python 脚本执行
│   │   ├── ttsRunner.ts             # Edge TTS / OpenAI TTS
│   │   ├── egoBrowserRunner.ts      # Ego 浏览器自动化
│   │   ├── siteSessionRunner.ts     # 浏览器登录态管理
│   │   ├── videoComposer.ts         # FFmpeg 分镜视频 + ASS 字幕合成
│   │   └── videoEditorRenderer.ts   # 时间线视频渲染
│   ├── storage/                     # 数据持久化层
│   │   ├── db.ts                    # 工作流与项目 SQLite
│   │   ├── vectorStore.ts           # 向量知识库 SQLite (vector_kb.db)
│   │   ├── credentials.ts           # 本机密钥存储
│   │   ├── mediaCache.ts            # 媒体文件缓存与解析
│   │   └── materialWorkbench.ts     # 素材库管理
│   └── mcp/                         # MCP 服务端与客户端（mcp.ts / materialMcpClient.ts）
│
├── src-tauri/                       # Tauri v2 桌面壳（Rust）
│   ├── src/                         # main.rs / lib.rs（Sidecar 启动与窗口管理）
│   ├── binaries/                    # 打包后的 sidecar 可执行文件
│   └── tauri.conf.json
│
├── resources/                       # 默认运行时素材目录（图片/视频/音频，建议 .gitignore）
├── python-scripts/                  # 默认 Python 脚本目录
├── package.json
├── tsconfig.json
└── vite.config.ts
```


### 主题样式
- 消息提示要简洁, 用大白话, 只讲业务和功能, 而不讲具体的实现细节
- 网页端悬浮显示的, 移动端点击显示
- 少用分割线划分
- 少用卡片嵌套
- 少用边框区分
- 尽可能使用圆角
- 组件之间的边距不要太大
- 所有图标水平+垂直居中(flex item-center justify-center)
- 涉及到新增, 删除, 移动的操作, 操作后前端的数据也要刷新, 而不是等下次请求
- 涉及到API的操作, 请设置加载动画
  - **全局兜底（不用每个调用处写）**：`api/request.ts` 的拦截器进出各 `useLoadingStore().start()/done()`，
    `views/components/loading-bar.vue` 在屏幕顶端走一条主色进度条（挂在 App.vue，登录页 / 工作台 / 用户页都盖得到）。
    ⚠ 成功、业务失败、网络失败三条路都 `done()`，否则进度条一直挂着；120ms 内的快请求不亮（免得闪屏）。
  - **局部（更精确的反馈）**：按钮加 `:loading`（登录 / 注册 / 新建收藏夹 / 移出素材 / 收藏弹窗确定）、
    `a-spin`（分类树、收藏夹列表首屏、卡片流底部、收藏弹窗内容）、拖拽收藏时目标行数字位置转圈、
    搜索框 `:loading`。新加接口时：全局那条自动就有，**耗时超过一眨眼的操作再补一个局部转圈**。


## 提交和推送
- 每次改完自动提交一版, 但不要推送
- 提交的描述请用中文
