import type { NodeDefinition, PortDef, WidgetDef } from '@/types/graph'

/** 所有智能体 / ReAct 派生节点共用的顶部「工具」输入口（支持多连线） */
export const AGENT_TOOL_INPUT_PORT: PortDef = {
  id: 'tools',
  label: '工具',
  type: 'TOOL',
  optional: true,
  multiple: true,
  placement: 'top',
}

/** 所有智能体 / ReAct 派生节点共用的顶部「父节点」口（连入其他智能体的「工具」口后即作为其子智能体，仅向父节点汇报任务完成情况） */
export const AGENT_TOOL_OUTPUT_PORT: PortDef = {
  id: 'AGENT_TOOL',
  label: '父节点',
  type: 'TOOL',
  placement: 'top',
}

/** 所有智能体 / ReAct 派生节点共用的基础配置项 */
export const AGENT_BASE_WIDGETS: WidgetDef[] = [
  { key: 'model', label: '执行模型', kind: 'model', modelKind: 'text', default: '' },
  { key: 'reasoningEffort', label: '思考强度', kind: 'text', default: '' },
  { key: 'parallelTools', label: '并发执行', kind: 'toggle', default: false },
  { key: 'agentDescription', label: '身份和职责', kind: 'textarea', rows: 2, default: '' },
  { key: 'builtinMemory', label: '内置记忆', kind: 'textarea', rows: 8, default: '' },
  { key: 'toolNotes', label: '工具备注', kind: 'text', default: '{}' },
  { key: 'toolOrder', label: '工具顺序', kind: 'text', default: '[]' },
  { key: 'toolReadOnly', label: '只读工具', kind: 'text', default: '{}' },
  { key: 'toolCanCreateTask', label: '创建任务权限', kind: 'text', default: '{}' },
  { key: 'toolTaskExcludeInputFields', label: '任务输入排除字段', kind: 'text', default: '{}' },
  { key: 'toolCanManageJson', label: '管理JSON预览权限', kind: 'text', default: '{}' },
  { key: 'toolCanEditDag', label: '编辑论点树权限', kind: 'text', default: '{}' },
  { key: 'outputFormConfig', label: '输出表单配置', kind: 'text', default: '' },
  { key: 'toolMessageTemplates', label: '智能体通信模板', kind: 'text', default: '{}' },
  { key: 'toolBlockParentReply', label: '禁止向父节点回复', kind: 'text', default: '{}' },
  { key: 'toolBlockChildDispatch', label: '禁止派发子智能体', kind: 'text', default: '{}' },
]

export interface AgentNodeDefSpec extends Omit<NodeDefinition, 'isAgentBased'> {
  /** 是否默认继承顶部「智能体工具」输出口（默认 true） */
  asAgentTool?: boolean
  /** 是否默认继承顶部「工具」输入口（默认 true；若 inputs 中已声明自定义 TOOL 输入口则不重复添加） */
  acceptTools?: boolean
  /** 覆盖默认的并发工具开关初始值（默认 false） */
  defaultParallelTools?: boolean
}

/**
 * 定义基于智能体 / ReAct 的派生节点。
 * 自动继承：
 * 1. 顶部多连线「工具」输入口（tools）
 * 2. 顶部「智能体工具」输出口（AGENT_TOOL，可被其他智能体作为子工具调用）
 * 3. 通用智能体配置（model / parallelTools / toolNotes / toolReadOnly）
 * 4. isAgentBased: true 标记（供前端工具映射、连线输入标签、最小缩放尺寸等自动识别）
 */
export function defineAgentNode(spec: AgentNodeDefSpec): NodeDefinition {
  const { asAgentTool = true, acceptTools = true, defaultParallelTools, ...rest } = spec

  // 1. 继承顶部工具输入口
  const hasToolInput = rest.inputs.some((p) => p.type === 'TOOL')
  const inputs: PortDef[] =
    acceptTools && !hasToolInput ? [AGENT_TOOL_INPUT_PORT, ...rest.inputs] : [...rest.inputs]

  // 2. 继承顶部智能体工具输出口
  const hasAgentToolOutput = rest.outputs.some((p) => p.id === AGENT_TOOL_OUTPUT_PORT.id)
  const outputs: PortDef[] =
    asAgentTool && !hasAgentToolOutput
      ? [AGENT_TOOL_OUTPUT_PORT, ...rest.outputs]
      : [...rest.outputs]

  // 3. 合并基础智能体 widgets（子类同名 key 可覆盖默认值/标签，其余追加在后）
  const baseWidgets: WidgetDef[] = AGENT_BASE_WIDGETS.map((w) =>
    w.key === 'parallelTools' && defaultParallelTools !== undefined
      ? { ...w, default: defaultParallelTools }
      : { ...w },
  )
  const overrideMap = new Map<string, WidgetDef>()
  const extraWidgets: WidgetDef[] = []
  const baseKeys = new Set(baseWidgets.map((w) => w.key))
  for (const w of rest.widgets) {
    if (baseKeys.has(w.key)) {
      overrideMap.set(w.key, w)
    } else {
      extraWidgets.push(w)
    }
  }
  const widgets: WidgetDef[] = [
    ...baseWidgets.map((w) => overrideMap.get(w.key) ?? w),
    ...extraWidgets,
  ]

  return {
    ...rest,
    inputs,
    outputs,
    widgets,
    isAgentBased: true,
  }
}
