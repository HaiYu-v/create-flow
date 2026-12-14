import type { ImageLoopConfig } from '@/mappers/workflowMapper'
import type { ModelProvider } from '@/types/model'
import type { ExecutionPlan } from '@/types/plan'

export interface PlanEnrichSources {
  providers: ModelProvider[]
  ttsProviders: Array<{
    id: string
    protocol: string
    name: string
    voice: string
    rate?: string
    pitch?: string
    baseURL?: string
    apiKeyEnv?: string
    model?: string
  }>
  activeTts: {
    id: string
    protocol: string
    name: string
    voice: string
    rate?: string
    pitch?: string
    baseURL?: string
    apiKeyEnv?: string
    model?: string
  }
  siteSessions: Array<{
    id: string
    browser: string
    site: string
    name: string
    profileMode?: string
    profileDirectory?: string
  }>
  jevConfig?: {
    endpoint: string
    model: string
    apiKeyEnv: string
  }
}

const MODEL_FIELD_MAP: Array<{
  paramKey: string
  providerKey: string
  protocolKey: string
  baseUrlKey: string
  apiKeyEnvKey: string
  cliConfigKey: string
  acpConfigKey: string
}> = [
  {
    paramKey: 'model',
    providerKey: 'modelProvider',
    protocolKey: 'modelProtocol',
    baseUrlKey: 'apiBaseUrl',
    apiKeyEnvKey: 'apiKeyEnv',
    cliConfigKey: 'cliConfig',
    acpConfigKey: 'acpConfig',
  },
  {
    paramKey: 'textModel',
    providerKey: 'textModelProvider',
    protocolKey: 'textModelProtocol',
    baseUrlKey: 'textApiBaseUrl',
    apiKeyEnvKey: 'textApiKeyEnv',
    cliConfigKey: 'textCliConfig',
    acpConfigKey: 'textAcpConfig',
  },
  {
    paramKey: 'planModel',
    providerKey: 'planModelProvider',
    protocolKey: 'planModelProtocol',
    baseUrlKey: 'planApiBaseUrl',
    apiKeyEnvKey: 'planApiKeyEnv',
    cliConfigKey: 'planCliConfig',
    acpConfigKey: 'planAcpConfig',
  },
  {
    paramKey: 'fetchModel',
    providerKey: 'fetchModelProvider',
    protocolKey: 'fetchModelProtocol',
    baseUrlKey: 'fetchApiBaseUrl',
    apiKeyEnvKey: 'fetchApiKeyEnv',
    cliConfigKey: 'fetchCliConfig',
    acpConfigKey: 'fetchAcpConfig',
  },
  {
    paramKey: 'agentModel',
    providerKey: 'agentModelProvider',
    protocolKey: 'agentModelProtocol',
    baseUrlKey: 'agentApiBaseUrl',
    apiKeyEnvKey: 'agentApiKeyEnv',
    cliConfigKey: 'agentCliConfig',
    acpConfigKey: 'agentAcpConfig',
  },
]

/** 把模型归属（凭据引用 / 端点 / 协议）、TTS 与站点会话配置挂到执行计划的步骤参数上 */
export function enrichExecutionPlan(raw: ExecutionPlan, sources: PlanEnrichSources): ExecutionPlan {
  const findOwner = (id: string) =>
    id
      ? sources.providers.find((provider) => provider.models.some((model) => model.id === id))
      : undefined

  const enrichStepModel = <
    T extends { type?: string; params: Record<string, string | number | boolean> },
  >(
    step: T,
  ): T => {
    const extra: Record<string, string> = {}

    if (step.type === 'text-to-audio') {
      const chosenId = typeof step.params.ttsProvider === 'string' ? step.params.ttsProvider : ''
      const provider =
        sources.ttsProviders.find((p) => p.id === chosenId) ?? sources.activeTts
      extra.ttsProtocol = provider.protocol
      extra.ttsProviderName = provider.name
      extra.ttsVoice =
        (typeof step.params.voice === 'string' && step.params.voice.trim()) || provider.voice
      extra.ttsRate =
        (typeof step.params.rate === 'string' && step.params.rate.trim()) || provider.rate || '+0%'
      extra.ttsPitch =
        (typeof step.params.pitch === 'string' && step.params.pitch.trim()) ||
        provider.pitch ||
        '+0Hz'
      if (provider.baseURL) extra.ttsBaseURL = provider.baseURL
      if (provider.apiKeyEnv) extra.ttsApiKeyEnv = provider.apiKeyEnv
      if (provider.model) extra.ttsModel = provider.model
    }

    if (
      (step.type === 'jev-judge' || step.type === 'data-filter' || step.type === 'quality-judge') &&
      sources.jevConfig
    ) {
      const rawNodeModel =
        step.type === 'quality-judge' ? step.params.jevModel : step.params.model
      const nodeModel = typeof rawNodeModel === 'string' ? rawNodeModel.trim() : ''
      const effectiveModel = nodeModel || sources.jevConfig.model
      if (effectiveModel) extra.jevModel = effectiveModel
      if (effectiveModel.toLowerCase().startsWith('gemini-decision')) {
        extra.jevEndpoint =
          sources.jevConfig.endpoint.toLowerCase().includes('googleapis.com')
            ? sources.jevConfig.endpoint
            : 'https://generativelanguage.googleapis.com/v1beta/decisions'
      } else if (effectiveModel.toLowerCase().startsWith('jev-')) {
        extra.jevEndpoint =
          sources.jevConfig.endpoint.toLowerCase().includes('typesafe.ai')
            ? sources.jevConfig.endpoint
            : 'https://api.typesafe.ai/v1/systemone'
      } else if (sources.jevConfig.endpoint) {
        extra.jevEndpoint = sources.jevConfig.endpoint
      }
      if (sources.jevConfig.apiKeyEnv) extra.jevApiKeyEnv = sources.jevConfig.apiKeyEnv
    }

    for (const field of MODEL_FIELD_MAP) {
      const modelId = typeof step.params[field.paramKey] === 'string' ? String(step.params[field.paramKey]) : ''
      const owner = findOwner(modelId)
      if (!owner) continue
      extra[field.providerKey] = owner.id
      extra[field.protocolKey] = owner.protocol
      extra[field.baseUrlKey] = owner.baseURL
      extra[field.apiKeyEnvKey] = owner.apiKeyEnv
      if (owner.protocol === 'local-cli' && owner.cli) {
        extra[field.cliConfigKey] = JSON.stringify(owner.cli)
      } else if (owner.protocol === 'acp' && owner.acp) {
        extra[field.acpConfigKey] = JSON.stringify(owner.acp)
      }
    }

    const siteSessionId =
      typeof step.params.siteSessionId === 'string' ? step.params.siteSessionId.trim() : ''
    if (siteSessionId) {
      const session = sources.siteSessions.find((s) => s.id === siteSessionId)
      if (session) {
        extra.siteSessionId = session.id
        extra.siteSessionBrowser = session.browser
        extra.siteSessionSite = session.site
        extra.siteSessionName = session.name
        extra.siteSessionProfileMode = session.profileMode === 'isolated' ? 'isolated' : 'native'
        if (session.profileDirectory) {
          extra.siteSessionProfileDirectory = session.profileDirectory
        }
      }
    }

    if (typeof step.params.agentToolsJson === 'string') {
      try {
        const parsed = JSON.parse(step.params.agentToolsJson) as Array<{
          step?: { type?: string; params: Record<string, string | number | boolean> }
          [k: string]: unknown
        }>
        if (Array.isArray(parsed)) {
          const enriched = parsed.map((entry) =>
            entry?.step ? { ...entry, step: enrichStepModel(entry.step) } : entry,
          )
          extra.agentToolsJson = JSON.stringify(enriched)
        }
      } catch {
        /* ignore */
      }
    }

    if (Object.keys(extra).length === 0) return step
    return {
      ...step,
      params: {
        ...step.params,
        ...extra,
      },
    }
  }

  const enrichLoop = (loop: ImageLoopConfig): ImageLoopConfig => ({
    ...loop,
    steps: loop.steps.map((inner) => enrichStepModel(inner)),
  })

  const steps = raw.steps.map((rawStep) => {
    const step = enrichStepModel(rawStep)

    if (step.type !== 'storyboard') return step

    const extra: Record<string, string> = {}
    if (typeof step.params.unifiedImageLoop === 'string') {
      try {
        const parsed = JSON.parse(step.params.unifiedImageLoop) as ImageLoopConfig
        extra.unifiedImageLoop = JSON.stringify(enrichLoop(parsed))
      } catch {
        /* ignore */
      }
    }
    if (typeof step.params.shotImageLoops === 'string') {
      try {
        const parsed = JSON.parse(step.params.shotImageLoops) as Record<string, ImageLoopConfig>
        const enriched: Record<string, ImageLoopConfig> = {}
        for (const [k, v] of Object.entries(parsed)) {
          enriched[k] = enrichLoop(v)
        }
        extra.shotImageLoops = JSON.stringify(enriched)
      } catch {
        /* ignore */
      }
    }
    if (typeof step.params.unifiedAudioLoop === 'string') {
      try {
        const parsed = JSON.parse(step.params.unifiedAudioLoop) as ImageLoopConfig
        extra.unifiedAudioLoop = JSON.stringify(enrichLoop(parsed))
      } catch {
        /* ignore */
      }
    }
    if (typeof step.params.shotAudioLoops === 'string') {
      try {
        const parsed = JSON.parse(step.params.shotAudioLoops) as Record<string, ImageLoopConfig>
        const enriched: Record<string, ImageLoopConfig> = {}
        for (const [k, v] of Object.entries(parsed)) {
          enriched[k] = enrichLoop(v)
        }
        extra.shotAudioLoops = JSON.stringify(enriched)
      } catch {
        /* ignore */
      }
    }

    if (Object.keys(extra).length === 0) return step
    return {
      ...step,
      params: {
        ...step.params,
        ...extra,
      },
    }
  })

  return { ...raw, steps }
}
