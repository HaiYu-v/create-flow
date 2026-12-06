import type { AcpConfig, CliConfig } from '../../../src/types/model'
import type { PlanStep } from '../../../src/types/plan'
import { runAcpPrompt } from '../../runners/acpRunner'
import { runCliPrompt } from '../../runners/cliRunner'
import { getSkillDetail, mergeSkillStructured, type SkillTranslation } from '../../storage/skillStore'
import { buildLanguageModel, getApiConfig } from '../../engine/llmClient'
import { extractStrictJson } from '../index'
import { piCompleteText } from '../piRuntime'

export interface TranslateSkillRequest {
  skillId: string
  dir?: string
  modelConfig?: {
    model: string
    modelProvider?: string
    modelProtocol?: string
    apiBaseUrl?: string
    apiKeyEnv?: string
    cliConfig?: string
    acpConfig?: string
  }
}

const SKILL_TRANSLATE_SYSTEM_PROMPT = `你是专业的技术文档翻译，精通英文到简体中文的翻译。
你的任务是把一个 skill（AI 技能）的元信息和正文翻译成简体中文。

规则：
- name_cn：翻译为简洁、准确的中文短语，保留原语义
- description_cn：翻译为通顺的中文描述
- content_cn：整篇正文（不含顶部的 --- frontmatter --- 块）翻译为中文，保留所有 Markdown 结构、标题层级、代码块、列表、表格、链接等；代码块内的代码保持原样，仅可翻译注释
- 如果内容本身已经是简体中文，将 already_chinese 设为 true，其余标签留空

请严格按以下 XML 标签格式输出，不要添加任何多余解释：
<already_chinese>false</already_chinese>
<name_cn>中文名称</name_cn>
<description_cn>中文简介</description_cn>
<content_cn>
翻译后的完整 Markdown 正文
</content_cn>`

function extractXmlTag(text: string, tag: string): string | null {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const m = text.match(re)
  if (!m) return null
  const val = m[1].trim()
  return val ? val : null
}

export async function runTranslateSkill(req: TranslateSkillRequest): Promise<{
  translation: SkillTranslation | null
  alreadyChinese: boolean
}> {
  const skillId = (req.skillId ?? '').trim()
  if (!skillId) throw new Error('缺少 Skill ID')

  const mc = req.modelConfig
  if (!mc?.model) throw new Error('请先选择翻译使用的文本模型')

  const detail = getSkillDetail(skillId, req.dir)
  const rawMd = detail.skillMd.trim()
  if (!rawMd) throw new Error('SKILL.md 内容为空，无法翻译')

  const syntheticStep: PlanStep = {
    id: 'skill-translate',
    type: 'text-to-text',
    title: `翻译 Skill: ${detail.meta.name}`,
    executor: 'auto',
    inputs: {},
    params: {
      model: mc.model,
      ...(mc.modelProvider ? { modelProvider: mc.modelProvider } : {}),
      ...(mc.modelProtocol ? { modelProtocol: mc.modelProtocol } : {}),
      ...(mc.apiBaseUrl ? { apiBaseUrl: mc.apiBaseUrl } : {}),
      ...(mc.apiKeyEnv ? { apiKeyEnv: mc.apiKeyEnv } : {}),
    },
  }

  let rawOutput = ''
  if (mc.modelProtocol === 'local-cli' && mc.cliConfig) {
    const cliCfg = JSON.parse(mc.cliConfig) as CliConfig
    const out = await runCliPrompt({
      cli: { ...cliCfg, ...(mc.model ? { model: mc.model } : {}) },
      prompt: `${SKILL_TRANSLATE_SYSTEM_PROMPT}\n\n---\n\n${rawMd}`,
    })
    rawOutput = out.text
  } else if (mc.modelProtocol === 'acp' && mc.acpConfig) {
    const acpCfg = JSON.parse(mc.acpConfig) as AcpConfig
    const out = await runAcpPrompt({
      acp: { ...acpCfg, ...(mc.model ? { model: mc.model } : {}) },
      prompt: `${SKILL_TRANSLATE_SYSTEM_PROMPT}\n\n---\n\n${rawMd}`,
    })
    rawOutput = out.text
  } else {
    const cfg = getApiConfig(syntheticStep)
    if (!cfg) throw new Error(`所选模型（${mc.model}）未配置 API Key，请切换已配置密钥的模型或到「设置 → 密钥」中配置`)
    const model = buildLanguageModel(
      cfg,
      mc.model,
      mc.modelProvider || 'custom',
      `skill-translate-${Date.now().toString(36)}`,
      'skill-translate',
    )
    const { text } = await piCompleteText({
      bundle: model,
      system: SKILL_TRANSLATE_SYSTEM_PROMPT,
      prompt: rawMd,
      temperature: 0.2,
    })
    rawOutput = text
  }

  const trimmedOut = rawOutput.trim()
  if (!trimmedOut) throw new Error('模型返回为空，请重试')

  // 1. 优先解析 XML 标签（彻底规避长 Markdown 内含代码块/引号导致 JSON 解析失败）
  const alreadyFlag = extractXmlTag(trimmedOut, 'already_chinese')
  if (alreadyFlag && alreadyFlag.toLowerCase() === 'true') {
    return { translation: null, alreadyChinese: true }
  }

  let translation: SkillTranslation = {
    name_cn: extractXmlTag(trimmedOut, 'name_cn'),
    description_cn: extractXmlTag(trimmedOut, 'description_cn'),
    content_cn: extractXmlTag(trimmedOut, 'content_cn'),
  }

  // 2. 兼容模型返回 JSON 的情况
  if (!translation.name_cn && !translation.description_cn && !translation.content_cn) {
    const parsed = extractStrictJson(trimmedOut) as Record<string, unknown> | null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const pickStr = (v: unknown): string | null =>
        typeof v === 'string' && v.trim() ? v.trim() : null
      translation = {
        name_cn: pickStr(parsed.name_cn ?? parsed.name),
        description_cn: pickStr(parsed.description_cn ?? parsed.description),
        content_cn: pickStr(parsed.content_cn ?? parsed.content),
      }
    } else if (!trimmedOut.includes('<already_chinese>')) {
      // 3. 兜底：模型直接输出了译文 Markdown 正文
      translation = { name_cn: null, description_cn: null, content_cn: trimmedOut }
    }
  }

  const isEmpty = !translation.name_cn && !translation.description_cn && !translation.content_cn
  if (isEmpty) {
    return { translation: null, alreadyChinese: true }
  }

  mergeSkillStructured(skillId, translation as Record<string, unknown>, req.dir)
  return { translation, alreadyChinese: false }
}


