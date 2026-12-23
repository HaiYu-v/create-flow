/**
 * 通用表单工具定义与纯辅助函数（供前端智能体组件与后端执行引擎共用）
 * 字段包含：字段名（key）、字段描述（description）、必填/可选（required）
 */

export interface FormFieldDef {
  /** 字段名 / 变量键名 */
  key: string
  /** 字段描述（注入 AI 工具参数描述） */
  description: string
  /** true=必填，false=可选 */
  required: boolean
}

export interface AgentOutputFormConfig {
  /** @deprecated 不再需要开关，只要存在有效字段即自动生效 */
  enabled?: boolean
  /** 输出表单字段列表 */
  fields: FormFieldDef[]
}

export interface AgentMessageTemplateConfig {
  /** 是否开启消息模板（开启后 AI 填写表单，后端按模板拼接发送） */
  enabled: boolean
  /** 消息模板，支持 {{字段名}} 占位符 */
  template: string
  /** 表单字段列表 */
  fields: FormFieldDef[]
}

function normalizeFields(raw: unknown): FormFieldDef[] {
  if (!Array.isArray(raw)) return []
  const out: FormFieldDef[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    out.push({
      key: typeof rec.key === 'string' ? rec.key : '',
      description: typeof rec.description === 'string' ? rec.description : '',
      required: rec.required === true,
    })
  }
  return out
}

/** 获取有效（key 非空且去重）的字段列表 */
export function getValidFormFields(fields: FormFieldDef[]): FormFieldDef[] {
  const seen = new Set<string>()
  const out: FormFieldDef[] = []
  for (const f of fields) {
    const k = String(f.key ?? '').trim()
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push({
      key: k,
      description: String(f.description ?? '').trim(),
      required: f.required === true,
    })
  }
  return out
}

export function createEmptyOutputFormConfig(): AgentOutputFormConfig {
  return { fields: [] }
}

export function createEmptyMessageTemplateConfig(): AgentMessageTemplateConfig {
  return { enabled: false, template: '', fields: [] }
}

export function parseOutputFormConfig(raw: unknown): AgentOutputFormConfig {
  if (!raw) return createEmptyOutputFormConfig()
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return createEmptyOutputFormConfig()
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return createEmptyOutputFormConfig()
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return createEmptyOutputFormConfig()
  }
  const rec = parsed as Record<string, unknown>
  return {
    fields: normalizeFields(rec.fields),
  }
}

export function parseMessageTemplatesMap(raw: unknown): Record<string, AgentMessageTemplateConfig> {
  if (!raw) return {}
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return {}
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return {}
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {}
  }
  const out: Record<string, AgentMessageTemplateConfig> = {}
  for (const [nodeId, val] of Object.entries(parsed as Record<string, unknown>)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue
    const rec = val as Record<string, unknown>
    out[nodeId] = {
      enabled: rec.enabled === true,
      template: typeof rec.template === 'string' ? rec.template : '',
      fields: normalizeFields(rec.fields),
    }
  }
  return out
}

/** 从模板中提取 {{变量名}} 占位符（按首次出现顺序去重） */
export function extractTemplateKeys(template: string): string[] {
  const keys: string[] = []
  const seen = new Set<string>()
  const re = /\{\{\s*([^{}]+?)\s*\}\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(template)) !== null) {
    const k = m[1].trim()
    if (k && !seen.has(k)) {
      seen.add(k)
      keys.push(k)
    }
  }
  return keys
}

/** 按模板替换 {{变量名}} 拼接消息文本；若未填写模板则返回字段键值对文本 */
export function renderMessageTemplate(
  template: string,
  values: Record<string, unknown>,
  fields?: FormFieldDef[],
): string {
  const tpl = String(template ?? '')
  if (!tpl.trim()) {
    const valid = fields ? getValidFormFields(fields) : []
    const keys = valid.length > 0 ? valid.map((f) => f.key) : Object.keys(values)
    const lines: string[] = []
    for (const k of keys) {
      const v = values[k]
      if (v === undefined || v === null || String(v).trim() === '') continue
      lines.push(`${k}: ${String(v).trim()}`)
    }
    return lines.join('\n')
  }
  return tpl.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_match, rawKey: string) => {
    const key = rawKey.trim()
    const val = values[key]
    if (val === undefined || val === null) return ''
    return typeof val === 'string' ? val : JSON.stringify(val)
  })
}

/** 校验必填表单字段，返回缺失字段列表 */
export function validateRequiredFormFields(
  fields: FormFieldDef[],
  values: Record<string, unknown>,
): string[] {
  const missing: string[] = []
  for (const f of getValidFormFields(fields)) {
    if (!f.required) continue
    const v = values[f.key]
    if (v === undefined || v === null) {
      missing.push(f.key)
      continue
    }
    if (typeof v === 'string' && v.trim() === '') {
      missing.push(f.key)
      continue
    }
    if (Array.isArray(v) && v.length === 0) {
      missing.push(f.key)
    }
  }
  return missing
}
