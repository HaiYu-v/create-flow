/**
 * Provider / model shapes, mirroring `llm-pi-ai` in DSH's settings.yaml:
 *   providers.<route> = { displayName, api, baseURL, apiKeyEnv, models[] }
 *   models[] = { id, name, contextWindow, maxTokens, input[], reasoningEfforts{} }
 */

export type ModelKind = 'text' | 'vision' | 'image'

export type ModelProtocol =
  | 'openai-completions'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'gemini'
  | 'local-cli'
  | 'acp'

export type CliToolId = 'agy' | 'codex' | 'dsh' | 'custom'
export type CliSessionMode = 'new' | 'continue' | 'specific'

export type AcpAgentId = 'agy' | 'claude' | 'codex' | 'opencode' | 'custom'

export interface AcpConfig {
  agent: AcpAgentId
  /** Executable command or absolute path (`gemini`, `claude-code-acp`, `npx`, …). */
  command: string
  /** Command-line arguments to start ACP stdio mode (e.g. `--acp` or `--experimental-acp`). */
  args: string
  /** Optional model override. Empty = ACP agent default. */
  model?: string
  /** Optional working directory passed to `session/new`. Empty = server cwd. */
  cwd?: string
  /** Optional extra environment variables (one `KEY=VALUE` per line). */
  env?: string
  /** Auto-approve tool permission requests (`session/request_permission`), default true. */
  autoApprove?: boolean
}

export interface CliConfig {
  tool: CliToolId
  /** Executable command or absolute path (`agy`, `codex`, `dsh`, …). */
  command: string
  /** Optional model override (`gemini-4-neon-high`, `gpt-5.4`, `magpie::opencode-go/deepseek-v4.1-flash`, …). Empty = CLI default. */
  model?: string
  /** Optional reasoning effort (`none` | `low` | `medium` | `high` | `xhigh` | `max`). Empty = CLI default. */
  reasoningEffort?: string
  /** 'new' = fresh session, 'continue' = latest session, 'specific' = chosen sessionId */
  sessionMode: CliSessionMode
  /** Selected session / conversation ID when sessionMode === 'specific' */
  sessionId: string
  /** Optional extra CLI arguments */
  extraArgs?: string
  /** Optional working directory */
  cwd?: string
}

/** One reasoning tier and the API value it maps to (`low: low`). */
export interface ReasoningEffort {
  level: string
  value: string
}

/** Retry behaviour, mirroring `llm-pi-ai`'s `retryPolicy` profile field. */
export type RetryMode = 'normal' | 'always'

export interface RetryPolicy {
  mode?: RetryMode
  maxRetries?: number
  retryableCodes?: string[]
  initialDelayMs?: number
  maxDelayMs?: number
  jitterRatio?: number
}

/** The error codes the retry policy can select, with the page's labels. */
export const RETRY_CODES: Array<{ id: string; label: string }> = [
  { id: 'EMPTY_RESPONSE', label: '空响应' },
  { id: 'RATE_LIMIT', label: '请求限流' },
  { id: 'SERVER_ERROR', label: '服务器错误' },
  { id: 'TIMEOUT', label: '超时' },
  { id: 'TRANSPORT', label: '网络错误' },
  { id: 'STREAM_CLOSED', label: '流提前结束' },
  { id: 'MALFORMED_RESPONSE', label: '响应格式错误' },
  { id: 'QUOTA_EXCEEDED', label: '配额已用尽' },
]

export interface ImageCapabilities {
  /** 是否支持清晰度设置（1K / 2K / 4K） */
  clarity?: boolean
  /** 是否支持画面比例设置（1:1 / 16:9 / ...） */
  aspectRatio?: boolean
  /** 是否支持生成动图 */
  animated?: boolean
  /** 是否支持背景透明 */
  transparent?: boolean
}

export interface ModelEntry {
  /** Exact id sent to the provider (`deepseek-chat`, `flux-dev`, …) */
  id: string
  /** Display name; empty falls back to the id. */
  name: string
  /** Capacity hints; empty = inherit from the provider. */
  contextWindow: string
  maxTokens: string
  /** `input: [text, image]` */
  input: { text: boolean; image: boolean }
  /** Diffusion models only — CreateFlow's own extension. */
  outImage: boolean
  /** Supported image generation options; unsupported ones are hidden on the node. */
  imageCaps?: ImageCapabilities
  /** `null` = reasoning off; otherwise the tiers the picker offers. */
  reasoningEfforts: ReasoningEffort[] | null
}

export interface ModelProvider {
  id: string
  name: string
  protocol: ModelProtocol
  baseURL: string
  /** Credential reference resolved by the engine — never the secret itself. */
  apiKeyEnv: string
  models: ModelEntry[]
  /** Omitted = inherit the adapter default. */
  retryPolicy?: RetryPolicy
  /** Only used when protocol === 'local-cli'. */
  cli?: CliConfig
  /** Only used when protocol === 'acp'. */
  acp?: AcpConfig
}

export const PROTOCOLS: Array<{ id: ModelProtocol; label: string }> = [
  { id: 'openai-completions', label: 'OpenAI Chat Completions' },
  { id: 'openai-responses', label: 'OpenAI Responses' },
  { id: 'anthropic-messages', label: 'Anthropic Messages' },
  { id: 'gemini', label: 'Gemini API' },
  { id: 'local-cli', label: '本地 CLI（agy / codex / dsh）' },
  { id: 'acp', label: 'ACP（Agent Client Protocol）' },
]

/** Tiers the llm-pi-ai schema accepts as `reasoningEfforts` keys. */
export const REASONING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/** Default thinking intensity tiers offered in the UI when a model has no custom mapping. */
export const DEFAULT_REASONING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const

export const REASONING_LEVEL_LABELS: Record<string, string> = {
  '': '自动',
  auto: '自动',
  off: '关闭',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '最大',
}

export function reasoningLevelLabel(level?: string | null): string {
  const key = (level ?? '').trim().toLowerCase()
  return REASONING_LEVEL_LABELS[key] ?? (key || '自动')
}

export function protocolLabel(protocol: ModelProtocol): string {
  return PROTOCOLS.find((item) => item.id === protocol)?.label ?? protocol
}

/** A model's node-facing kind: image generator → 图片, image input → 视觉, else 文本. */
export function kindOf(model: ModelEntry): ModelKind {
  if (model.outImage) return 'image'
  if (model.input.image) return 'vision'
  return 'text'
}

export const MODEL_KIND_LABEL: Record<ModelKind, string> = {
  text: '文本',
  vision: '视觉',
  image: '图片',
}

/** Resolve which image generation options a model's API supports. */
export function imageCapsOf(model?: ModelEntry | null): Required<ImageCapabilities> {
  if (model?.imageCaps) {
    return {
      clarity: model.imageCaps.clarity === true,
      aspectRatio: model.imageCaps.aspectRatio === true,
      animated: model.imageCaps.animated === true,
      transparent: model.imageCaps.transparent === true,
    }
  }
  const id = (model?.id ?? '').toLowerCase()
  if (id.includes('gpt-image')) {
    return { clarity: true, aspectRatio: true, animated: false, transparent: true }
  }
  if (id.includes('dall-e') || id.includes('imagen') || id.includes('gemini')) {
    return { clarity: true, aspectRatio: true, animated: false, transparent: false }
  }
  if (id.includes('flux') || id.includes('sdxl') || id.includes('sd3')) {
    return { clarity: true, aspectRatio: true, animated: false, transparent: false }
  }
  // Unconfigured / generic image API: default to clarity + aspectRatio, hide animated & transparent.
  return { clarity: true, aspectRatio: true, animated: false, transparent: false }
}
