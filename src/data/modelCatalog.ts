import type { ModelProvider, ModelEntry } from '@/types/model'

/**
 * Built-in provider catalog — the "第三方模型提供商" picker on the add card.
 * Same shape as pi-ai's catalog: route id, endpoint, protocol, starter models.
 */
export interface CatalogProvider {
  id: string
  name: string
  protocol: ModelProvider['protocol']
  baseURL: string
  models: Array<Pick<ModelEntry, 'id' | 'name'> & { image?: boolean }>
}

export const CATALOG: CatalogProvider[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai-completions',
    baseURL: 'https://api.deepseek.com',
    models: [
      { id: 'deepseek-chat', name: 'DeepSeek V3' },
      { id: 'deepseek-reasoner', name: 'DeepSeek R1' },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai-completions',
    baseURL: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-4o', name: 'GPT-4o', image: true },
      { id: 'gpt-4o-mini', name: 'GPT-4o mini', image: true },
    ],
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    protocol: 'anthropic-messages',
    baseURL: 'https://api.anthropic.com',
    models: [{ id: 'claude-sonnet-4', name: 'Claude Sonnet 4', image: true }],
  },
  {
    id: 'moonshotai',
    name: 'Moonshot / Kimi',
    protocol: 'openai-completions',
    baseURL: 'https://api.moonshot.cn/v1',
    models: [{ id: 'kimi-k2', name: 'Kimi K2' }],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    protocol: 'gemini',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    models: [{ id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', image: true }],
  },
]

export function catalogEntry(id: string): CatalogProvider | undefined {
  return CATALOG.find((item) => item.id === id)
}

export function catalogModel(
  model: CatalogProvider['models'][number],
): ModelEntry {
  return {
    id: model.id,
    name: model.name,
    contextWindow: '',
    maxTokens: '',
    input: { text: true, image: model.image === true },
    outImage: false,
    reasoningEfforts: null,
  }
}

/** Seed providers on first run: one text provider, one local image service. */
export function createDefaultProviders(): ModelProvider[] {
  return [
    {
      id: 'deepseek',
      name: 'DeepSeek 官方',
      protocol: 'openai-completions',
      baseURL: 'https://api.deepseek.com',
      apiKeyEnv: '',
      models: [
        catalogModel({ id: 'deepseek-chat', name: 'DeepSeek V3' }),
        catalogModel({ id: 'deepseek-reasoner', name: 'DeepSeek R1' }),
      ],
    },
    {
      id: 'local',
      name: '本地服务',
      protocol: 'openai-completions',
      baseURL: 'http://127.0.0.1:8188',
      apiKeyEnv: '',
      models: [
        {
          id: 'flux-dev',
          name: 'Flux.1 Dev',
          contextWindow: '',
          maxTokens: '',
          input: { text: true, image: false },
          outImage: true,
          reasoningEfforts: null,
        },
        {
          id: 'sdxl',
          name: 'SDXL',
          contextWindow: '',
          maxTokens: '',
          input: { text: true, image: false },
          outImage: true,
          reasoningEfforts: null,
        },
        {
          id: 'qwen2.5-vl',
          name: 'Qwen2.5-VL',
          contextWindow: '',
          maxTokens: '',
          input: { text: true, image: true },
          outImage: false,
          reasoningEfforts: null,
        },
      ],
    },
  ]
}

export function newProviderId(): string {
  return `provider-${Math.random().toString(36).slice(2, 8)}`
}

/** Default credential reference for a route: `<ROUTE>_API_KEY`, like DSH derives. */
export function deriveKeyEnv(id: string): string {
  return `${id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`
}

/** Route ids: lowercase start, then lowercase letters, digits and dashes. */
export function isValidProviderId(id: string): boolean {
  return /^[a-z][a-z0-9-]*$/.test(id)
}
