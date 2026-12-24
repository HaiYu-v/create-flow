import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import {
  isBrowserId,
  isSiteId,
  type SiteId,
  type SiteLoginStatus,
  type SiteSessionConfig,
} from '@/data/siteSessions'
import {
  createDefaultQualityTemplates,
  jevTemplateToQualityTemplate,
  loadCustomQualityTemplates,
  type QualityJudgePresetTemplate,
} from '@/data/qualityJudgeTemplates'
import { fetchStoredSettings, saveStoredSettings } from '@/services/projectRepository'

export type ThemeId = 'dark' | 'light'
export type TtsProtocol = 'edge' | 'openai-tts'

export interface TtsProviderConfig {
  id: string
  name: string
  protocol: TtsProtocol
  voice: string
  rate?: string
  pitch?: string
  baseURL?: string
  apiKeyEnv?: string
  model?: string
}

export interface EmbeddingProviderConfig {
  id: string
  name: string
  baseURL: string
  model: string
  /** 本地/占位密钥（例如 "none"），无需进入系统密钥库 */
  apiKey?: string
  /** 可选：从「设置 → 密钥」引用的密钥名 */
  apiKeyEnv?: string
  /** 最近测试测得的向量维度（例如 1024） */
  dimensions?: number
}

export interface JevTemplateQuestion {
  key: string
  label: string
  type: 'noul' | 'choice' | 'score'
  instructions: string
  threshold?: number
  maxScore?: number
  minScore?: number
  weight?: number
  required?: boolean
  criteria?: Array<{ key: string; description: string }>
  levels?: string[]
  passValues?: string[]
}

export interface JevJudgeTemplate {
  id: string
  name: string
  mode: 'score' | 'choice' | 'multi' | 'noul'
  instructions?: string
  threshold?: number
  maxScore?: number
  minScore?: number
  topK?: number
  criteria?: Array<{ key: string; description: string }>
  levels?: string[]
  questions?: JevTemplateQuestion[]
}

export interface JevConfig {
  endpoint: string
  model: string
  /** 凭据引用名（只存引用，明文保存在系统密钥库） */
  apiKeyEnv: string
  /** 自定义判断/质检模板列表 */
  templates: JevJudgeTemplate[]
}

const KEY = 'createflow.settings.v1'

interface Persisted {
  baseUrl: string
  clientId: string
  uiTheme: ThemeId
  showGrid: boolean
  showMinimap: boolean
  panelCollapsed: boolean
  inspectorCollapsed: boolean
  nodeFontSize: number
  agentSubtaskConcurrency: number
  autoCompactTokens: number
  globalSystemPrompt: string
  resourcesDir: string
  saveFileDir: string
  pythonScriptsDir: string
  ttsProviders: TtsProviderConfig[]
  defaultTtsId: string
  embeddingProviders: EmbeddingProviderConfig[]
  defaultEmbeddingId: string
  jevConfig: JevConfig
  /** 统一判断模板列表（合并原 Jev 模板与质量评判模板） */
  judgeTemplates: QualityJudgePresetTemplate[]
  siteSessions: SiteSessionConfig[]
  /** Legacy fields (auto-migrated into ttsProviders) */
  ttsVoice?: string
  ttsRate?: string
  ttsPitch?: string
}

export function createDefaultJevTemplates(): JevJudgeTemplate[] {
  return [
    {
      id: 'tpl-doc-material',
      name: '纪录片素材质检',
      mode: 'multi',
      threshold: 0.7,
      topK: 0,
      questions: [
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
        {
          key: 'style',
          label: '纪实质感',
          type: 'choice',
          instructions: '判断该素材的视觉风格类型。',
          criteria: [
            { key: 'documentary', description: '真实摄影或自然纪实画面，适合纪录片' },
            { key: 'commercial', description: '电商白底图、宣传海报或商业广告图' },
            { key: 'low_quality', description: '表情包、截图拼贴或廉价 AI 塑料感画面' },
          ],
          passValues: ['documentary'],
          weight: 2,
          required: true,
        },
      ],
    },
    {
      id: 'tpl-photo-score',
      name: '画面综合打分（5分制）',
      mode: 'score',
      instructions: '综合画质清晰度、光影构图、无水印程度与专业摄影感，为该素材打分。',
      minScore: 3.5,
      topK: 3,
      levels: [
        '1分：模糊、带水印或明显残缺',
        '2分：清晰度一般或构图杂乱',
        '3分：清晰干净、基本可用',
        '4分：高清锐利、光影构图优秀',
        '5分：电影级纪录片质感，强烈推荐',
      ],
    },
  ]
}

function normalizeJevTemplates(raw?: unknown): JevJudgeTemplate[] {
  if (!Array.isArray(raw)) return createDefaultJevTemplates()
  const out: JevJudgeTemplate[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<JevJudgeTemplate>
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `tpl-${Date.now()}-${out.length}`
    if (seen.has(id)) continue
    seen.add(id)
    const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : '未命名模板'
    const mode: JevJudgeTemplate['mode'] =
      rec.mode === 'choice' || rec.mode === 'score' || rec.mode === 'multi' ? rec.mode : 'score'
    out.push({
      id,
      name,
      mode,
      ...(typeof rec.instructions === 'string' ? { instructions: rec.instructions } : {}),
      ...(typeof rec.threshold === 'number' && Number.isFinite(rec.threshold)
        ? { threshold: Math.max(0, Math.min(1, rec.threshold)) }
        : {}),
      ...(typeof rec.maxScore === 'number' && Number.isFinite(rec.maxScore) && rec.maxScore >= 2
        ? { maxScore: rec.maxScore }
        : {}),
      ...(typeof rec.minScore === 'number' && Number.isFinite(rec.minScore) && rec.minScore >= 0
        ? { minScore: rec.minScore }
        : {}),
      ...(typeof rec.topK === 'number' && Number.isFinite(rec.topK) && rec.topK >= 0
        ? { topK: Math.round(rec.topK) }
        : {}),
      ...(Array.isArray(rec.criteria) ? { criteria: rec.criteria.map((c) => ({ key: String(c.key ?? ''), description: String(c.description ?? '') })) } : {}),
      ...(Array.isArray(rec.levels) ? { levels: rec.levels.map((l) => String(l ?? '')).filter(Boolean) } : {}),
      ...(Array.isArray(rec.questions) ? { questions: rec.questions.map((q) => ({ ...q })) } : {}),
    })
  }
  return out
}

export function createDefaultJevConfig(overrides?: Partial<JevConfig>): JevConfig {
  return {
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/decisions',
    model: 'gemini-decision-1',
    apiKeyEnv: 'GEMINI_DECISION_API_KEY',
    templates: createDefaultJevTemplates(),
    ...overrides,
  }
}

function normalizeJevConfig(raw?: unknown): JevConfig {
  const defaults = createDefaultJevConfig()
  if (!raw || typeof raw !== 'object') return defaults
  const rec = raw as Partial<JevConfig>
  const rawEndpoint = typeof rec.endpoint === 'string' ? rec.endpoint.trim() : ''
  const rawModel = typeof rec.model === 'string' ? rec.model.trim() : ''
  const rawEnv = typeof rec.apiKeyEnv === 'string' ? rec.apiKeyEnv.trim() : ''
  const isLegacyTypesafe =
    rawModel.toLowerCase().startsWith('jev-') || rawEndpoint.toLowerCase().includes('typesafe.ai')
  return {
    endpoint: !isLegacyTypesafe && rawEndpoint ? rawEndpoint : defaults.endpoint,
    model: !isLegacyTypesafe && rawModel ? rawModel : defaults.model,
    apiKeyEnv:
      !isLegacyTypesafe && rawEnv && rawEnv !== 'TYPESAFE_API_KEY' ? rawEnv : defaults.apiKeyEnv,
    templates: normalizeJevTemplates(rec.templates),
  }
}

export function createDefaultLocalEmbedding(
  overrides?: Partial<EmbeddingProviderConfig>,
): EmbeddingProviderConfig {
  return {
    id: 'local-qwen3-embed',
    name: '本地向量服务 (Qwen3)',
    baseURL: 'http://127.0.0.1:8080/v1',
    model: 'qwen3-embedding-0.6b',
    apiKey: 'none',
    dimensions: 1024,
    ...overrides,
  }
}

function normalizeEmbeddingProviders(raw?: unknown): EmbeddingProviderConfig[] {
  if (!Array.isArray(raw)) return [createDefaultLocalEmbedding()]
  const list: EmbeddingProviderConfig[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<EmbeddingProviderConfig>
    const id = String(rec.id ?? '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    list.push({
      id,
      name: String(rec.name ?? '').trim() || id,
      baseURL: String(rec.baseURL ?? '').trim() || 'http://127.0.0.1:8080/v1',
      model: String(rec.model ?? '').trim() || 'qwen3-embedding-0.6b',
      ...(typeof rec.apiKey === 'string' && rec.apiKey.trim() ? { apiKey: rec.apiKey.trim() } : {}),
      ...(typeof rec.apiKeyEnv === 'string' && rec.apiKeyEnv.trim()
        ? { apiKeyEnv: rec.apiKeyEnv.trim() }
        : {}),
      ...(typeof rec.dimensions === 'number' && Number.isFinite(rec.dimensions) && rec.dimensions > 0
        ? { dimensions: Math.round(rec.dimensions) }
        : {}),
    })
  }
  return list
}

export function createDefaultEdgeTts(overrides?: Partial<TtsProviderConfig>): TtsProviderConfig {
  return {
    id: 'edge-default',
    name: 'Edge TTS',
    protocol: 'edge',
    voice: 'zh-CN-XiaoxiaoNeural',
    rate: '+0%',
    pitch: '+0Hz',
    ...overrides,
  }
}

function normalizeTtsProviders(
  raw: unknown,
  legacy?: { ttsVoice?: string; ttsRate?: string; ttsPitch?: string },
): TtsProviderConfig[] {
  if (Array.isArray(raw) && raw.length > 0) {
    return raw
      .filter((item): item is Partial<TtsProviderConfig> => Boolean(item && typeof item === 'object'))
      .map((item, idx) => {
        const protocol: TtsProtocol = item.protocol === 'openai-tts' ? 'openai-tts' : 'edge'
        return {
          id: item.id?.trim() || `tts-${idx + 1}`,
          name: item.name?.trim() || (protocol === 'edge' ? 'Edge TTS' : '自定义 TTS'),
          protocol,
          voice: item.voice?.trim() || (protocol === 'edge' ? 'zh-CN-XiaoxiaoNeural' : 'alloy'),
          rate: item.rate?.trim() || '+0%',
          pitch: item.pitch?.trim() || '+0Hz',
          baseURL: item.baseURL?.trim() || '',
          apiKeyEnv: item.apiKeyEnv?.trim() || '',
          model: item.model?.trim() || '',
        }
      })
  }
  return [
    createDefaultEdgeTts({
      ...(legacy?.ttsVoice?.trim() ? { voice: legacy.ttsVoice.trim() } : {}),
      ...(legacy?.ttsRate?.trim() ? { rate: legacy.ttsRate.trim() } : {}),
      ...(legacy?.ttsPitch?.trim() ? { pitch: legacy.ttsPitch.trim() } : {}),
    }),
  ]
}

function normalizeSiteSessions(raw: unknown): SiteSessionConfig[] {
  if (!Array.isArray(raw)) return []
  const out: SiteSessionConfig[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<SiteSessionConfig>
    if (!isBrowserId(rec.browser) || !isSiteId(rec.site)) continue
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    const loginStatus: SiteLoginStatus | undefined =
      rec.loginStatus === 'logged_in' ||
      rec.loginStatus === 'logged_out' ||
      rec.loginStatus === 'error' ||
      rec.loginStatus === 'unknown'
        ? rec.loginStatus
        : undefined
    out.push({
      id,
      browser: rec.browser,
      site: rec.site,
      name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : '默认账号',
      note: typeof rec.note === 'string' ? rec.note.trim() : '',
      profileMode: rec.profileMode === 'isolated' ? 'isolated' : 'native',
      ...(typeof rec.profileDirectory === 'string' && rec.profileDirectory.trim()
        ? { profileDirectory: rec.profileDirectory.trim() }
        : {}),
      createdAt: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now(),
      ...(typeof rec.lastLoginAt === 'number' && Number.isFinite(rec.lastLoginAt)
        ? { lastLoginAt: rec.lastLoginAt }
        : {}),
      ...(loginStatus ? { loginStatus } : {}),
      ...(typeof rec.loginDetail === 'string' && rec.loginDetail ? { loginDetail: rec.loginDetail } : {}),
      ...(typeof rec.lastCheckedAt === 'number' && Number.isFinite(rec.lastCheckedAt)
        ? { lastCheckedAt: rec.lastCheckedAt }
        : {}),
    })
  }
  return out
}

function makeClientId(): string {
  return `createflow-${Math.random().toString(36).slice(2, 10)}`
}

function clampNodeFontSize(raw: unknown): number {
  const n = Number(raw)
  return Number.isFinite(n) ? Math.max(10, Math.min(24, Math.round(n))) : 14
}

function clampSubtaskConcurrency(raw: unknown): number {
  const n = Number(raw)
  return Number.isFinite(n) && n >= 1 ? Math.min(20, Math.round(n)) : 5
}

function clampAutoCompactTokens(raw: unknown): number {
  const n = Number(raw)
  return Number.isFinite(n) && n >= 8000 ? Math.min(200000, Math.round(n)) : 32000
}

function normalizeJudgeTemplates(
  rawTemplates?: unknown,
  legacyJevTemplates?: JevJudgeTemplate[],
): QualityJudgePresetTemplate[] {
  const defaults = createDefaultQualityTemplates()
  const baseList: QualityJudgePresetTemplate[] = []
  const seen = new Set<string>()

  const pushUnique = (tpl: QualityJudgePresetTemplate) => {
    if (!tpl || typeof tpl !== 'object' || !tpl.id || seen.has(tpl.id)) return
    seen.add(tpl.id)
    baseList.push({
      id: String(tpl.id),
      name: String(tpl.name ?? '未命名模板').trim() || '未命名模板',
      tag: String(tpl.tag ?? '').trim() || '自定义',
      description: String(tpl.description ?? '').trim(),
      passThreshold:
        typeof tpl.passThreshold === 'number' && Number.isFinite(tpl.passThreshold)
          ? Math.max(0, Math.min(100, Math.round(tpl.passThreshold)))
          : 70,
      criteria: Array.isArray(tpl.criteria)
        ? (JSON.parse(JSON.stringify(tpl.criteria)) as QualityJudgePresetTemplate['criteria'])
        : [],
      ...(tpl.custom ? { custom: true } : {}),
    })
  }

  if (Array.isArray(rawTemplates) && rawTemplates.length > 0) {
    for (const item of rawTemplates) {
      if (item && typeof item === 'object') {
        pushUnique(item as QualityJudgePresetTemplate)
      }
    }
    return baseList
  }

  // 首次迁移：合并旧质量评判自定义模板 + 旧 Jev 自定义模板 + 统一默认模板
  for (const custom of loadCustomQualityTemplates()) {
    pushUnique(custom)
  }
  if (Array.isArray(legacyJevTemplates)) {
    for (const jt of legacyJevTemplates) {
      if (jt.id === 'tpl-doc-material' || jt.id === 'tpl-photo-score') continue
      pushUnique(jevTemplateToQualityTemplate(jt))
    }
  }
  for (const d of defaults) {
    pushUnique(d)
  }
  return baseList
}

function load(): Persisted {
  const defaultList = [createDefaultEdgeTts()]
  const defaultEmbeds = [createDefaultLocalEmbedding()]
  const fallback: Persisted = {
    baseUrl: 'http://127.0.0.1:8188',
    clientId: makeClientId(),
    uiTheme: 'dark',
    showGrid: true,
    showMinimap: true,
    panelCollapsed: false,
    inspectorCollapsed: false,
    nodeFontSize: 14,
    agentSubtaskConcurrency: 5,
    autoCompactTokens: 32000,
    globalSystemPrompt: '',
    resourcesDir: '',
    saveFileDir: '',
    pythonScriptsDir: '',
    ttsProviders: defaultList,
    defaultTtsId: defaultList[0].id,
    embeddingProviders: defaultEmbeds,
    defaultEmbeddingId: defaultEmbeds[0].id,
    jevConfig: createDefaultJevConfig(),
    judgeTemplates: normalizeJudgeTemplates(),
    siteSessions: [],
  }
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<Persisted>
    const ttsProviders = normalizeTtsProviders(parsed.ttsProviders, parsed)
    const defaultTtsId =
      parsed.defaultTtsId && ttsProviders.some((p) => p.id === parsed.defaultTtsId)
        ? parsed.defaultTtsId
        : ttsProviders[0].id
    const embeddingProviders = normalizeEmbeddingProviders(parsed.embeddingProviders)
    const defaultEmbeddingId =
      parsed.defaultEmbeddingId && embeddingProviders.some((p) => p.id === parsed.defaultEmbeddingId)
        ? parsed.defaultEmbeddingId
        : (embeddingProviders[0]?.id ?? '')
    return {
      baseUrl: parsed.baseUrl?.trim() || fallback.baseUrl,
      clientId: parsed.clientId || fallback.clientId,
      uiTheme: parsed.uiTheme === 'light' ? 'light' : 'dark',
      showGrid: parsed.showGrid !== false,
      showMinimap: parsed.showMinimap !== false,
      panelCollapsed: parsed.panelCollapsed === true,
      inspectorCollapsed: parsed.inspectorCollapsed === true,
      nodeFontSize: clampNodeFontSize(parsed.nodeFontSize),
      agentSubtaskConcurrency: clampSubtaskConcurrency(parsed.agentSubtaskConcurrency),
      autoCompactTokens: clampAutoCompactTokens(parsed.autoCompactTokens),
      globalSystemPrompt: typeof parsed.globalSystemPrompt === 'string' ? parsed.globalSystemPrompt : '',
      resourcesDir: typeof parsed.resourcesDir === 'string' ? parsed.resourcesDir.trim() : '',
      saveFileDir: typeof parsed.saveFileDir === 'string' ? parsed.saveFileDir.trim() : '',
      pythonScriptsDir: typeof parsed.pythonScriptsDir === 'string' ? parsed.pythonScriptsDir.trim() : '',
      ttsProviders,
      defaultTtsId,
      embeddingProviders,
      defaultEmbeddingId,
      jevConfig: normalizeJevConfig(parsed.jevConfig),
      judgeTemplates: normalizeJudgeTemplates(
        parsed.judgeTemplates,
        Array.isArray(parsed.jevConfig?.templates) ? parsed.jevConfig.templates : undefined,
      ),
      siteSessions: normalizeSiteSessions(parsed.siteSessions),
    }
  } catch {
    return fallback
  }
}

export const useSettingsStore = defineStore('settings', () => {
  const initial = load()

  const baseUrl = ref(initial.baseUrl)
  const clientId = ref(initial.clientId)
  const uiTheme = ref<ThemeId>(initial.uiTheme)
  const showGrid = ref(initial.showGrid)
  const showMinimap = ref(initial.showMinimap)
  const panelCollapsed = ref(initial.panelCollapsed)
  const inspectorCollapsed = ref(initial.inspectorCollapsed)
  const nodeFontSize = ref(initial.nodeFontSize)
  const agentSubtaskConcurrency = ref(initial.agentSubtaskConcurrency)
  const autoCompactTokens = ref(initial.autoCompactTokens)
  const globalSystemPrompt = ref(initial.globalSystemPrompt)
  const resourcesDir = ref(initial.resourcesDir)
  const resolvedResourcesDir = ref('')
  const defaultResourcesDir = ref('')
  const saveFileDir = ref(initial.saveFileDir)
  const resolvedSaveFileDir = ref('')
  const defaultSaveFileDir = ref('')
  const pythonScriptsDir = ref(initial.pythonScriptsDir)
  const resolvedPythonScriptsDir = ref('')
  const defaultPythonScriptsDir = ref('')
  const ttsProviders = ref<TtsProviderConfig[]>(initial.ttsProviders)
  const defaultTtsId = ref(initial.defaultTtsId)
  const embeddingProviders = ref<EmbeddingProviderConfig[]>(initial.embeddingProviders)
  const defaultEmbeddingId = ref(initial.defaultEmbeddingId)
  const jevConfig = ref<JevConfig>(initial.jevConfig)
  const judgeTemplates = ref<QualityJudgePresetTemplate[]>(initial.judgeTemplates)
  const siteSessions = ref<SiteSessionConfig[]>(initial.siteSessions)

  const serverOnline = ref<boolean | null>(null)
  const serverDetail = ref('未检测')
  const dbPath = ref('')
  const checking = ref(false)
  let hydrating = false

  const normalizedUrl = computed(() => baseUrl.value.replace(/\/+$/, ''))
  const isLight = computed(() => uiTheme.value === 'light')

  function applyTheme() {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    root.dataset.theme = uiTheme.value
    root.style.colorScheme = uiTheme.value
  }

  watch(uiTheme, applyTheme, { immediate: true })

  watch(
    nodeFontSize,
    (size) => {
      if (typeof document === 'undefined') return
      document.documentElement.style.setProperty(
        '--node-content-font-size',
        `${clampNodeFontSize(size)}px`,
      )
    },
    { immediate: true },
  )

  const activeTts = computed<TtsProviderConfig>(
    () =>
      ttsProviders.value.find((p) => p.id === defaultTtsId.value) ??
      ttsProviders.value[0] ??
      createDefaultEdgeTts(),
  )

  const activeEmbedding = computed<EmbeddingProviderConfig | null>(
    () =>
      embeddingProviders.value.find((p) => p.id === defaultEmbeddingId.value) ??
      embeddingProviders.value[0] ??
      null,
  )

  function snapshot(): Persisted {
    return {
      baseUrl: baseUrl.value,
      clientId: clientId.value,
      uiTheme: uiTheme.value,
      showGrid: showGrid.value,
      showMinimap: showMinimap.value,
      panelCollapsed: panelCollapsed.value,
      inspectorCollapsed: inspectorCollapsed.value,
      nodeFontSize: clampNodeFontSize(nodeFontSize.value),
      agentSubtaskConcurrency: clampSubtaskConcurrency(agentSubtaskConcurrency.value),
      autoCompactTokens: clampAutoCompactTokens(autoCompactTokens.value),
      globalSystemPrompt: globalSystemPrompt.value,
      resourcesDir: resourcesDir.value.trim(),
      saveFileDir: saveFileDir.value.trim(),
      pythonScriptsDir: pythonScriptsDir.value.trim(),
      ttsProviders: ttsProviders.value.map((p) => ({ ...p })),
      defaultTtsId: defaultTtsId.value,
      embeddingProviders: embeddingProviders.value.map((p) => ({ ...p })),
      defaultEmbeddingId: defaultEmbeddingId.value,
      jevConfig: { ...jevConfig.value },
      judgeTemplates: judgeTemplates.value.map((t) =>
        JSON.parse(JSON.stringify(t)) as QualityJudgePresetTemplate,
      ),
      siteSessions: siteSessions.value.map((s) => ({ ...s })),
    }
  }

  async function hydrateFromDb() {
    const saved = await fetchStoredSettings<Partial<Persisted>>(normalizedUrl.value)
    if (!saved) {
      void saveStoredSettings(normalizedUrl.value, snapshot())
      return
    }
    hydrating = true
    try {
      if (saved.baseUrl?.trim()) baseUrl.value = saved.baseUrl.trim()
      if (saved.clientId) clientId.value = saved.clientId
      if (saved.uiTheme === 'light' || saved.uiTheme === 'dark') uiTheme.value = saved.uiTheme
      if (typeof saved.showGrid === 'boolean') showGrid.value = saved.showGrid
      if (typeof saved.showMinimap === 'boolean') showMinimap.value = saved.showMinimap
      if (typeof saved.panelCollapsed === 'boolean') panelCollapsed.value = saved.panelCollapsed
      if (typeof saved.inspectorCollapsed === 'boolean') inspectorCollapsed.value = saved.inspectorCollapsed
      if (typeof saved.nodeFontSize === 'number') {
        nodeFontSize.value = clampNodeFontSize(saved.nodeFontSize)
      }
      if (typeof saved.agentSubtaskConcurrency === 'number') {
        agentSubtaskConcurrency.value = clampSubtaskConcurrency(saved.agentSubtaskConcurrency)
      }
      if (typeof saved.autoCompactTokens === 'number') {
        autoCompactTokens.value = clampAutoCompactTokens(saved.autoCompactTokens)
      }
      if (typeof saved.globalSystemPrompt === 'string') {
        globalSystemPrompt.value = saved.globalSystemPrompt
      }
      if (typeof saved.resourcesDir === 'string') {
        resourcesDir.value = saved.resourcesDir.trim()
      }
      if (typeof saved.saveFileDir === 'string') {
        saveFileDir.value = saved.saveFileDir.trim()
      }
      if (typeof saved.pythonScriptsDir === 'string') {
        pythonScriptsDir.value = saved.pythonScriptsDir.trim()
      }
      if (saved.ttsProviders || saved.ttsVoice) {
        const list = normalizeTtsProviders(saved.ttsProviders, saved)
        ttsProviders.value = list
        defaultTtsId.value =
          saved.defaultTtsId && list.some((p) => p.id === saved.defaultTtsId)
            ? saved.defaultTtsId
            : list[0].id
      }
      if (Array.isArray(saved.embeddingProviders)) {
        const list = normalizeEmbeddingProviders(saved.embeddingProviders)
        embeddingProviders.value = list
        defaultEmbeddingId.value =
          saved.defaultEmbeddingId && list.some((p) => p.id === saved.defaultEmbeddingId)
            ? saved.defaultEmbeddingId
            : (list[0]?.id ?? '')
      }
      if (saved.jevConfig && typeof saved.jevConfig === 'object') {
        jevConfig.value = normalizeJevConfig(saved.jevConfig)
      }
      if (Array.isArray(saved.judgeTemplates) && saved.judgeTemplates.length > 0) {
        judgeTemplates.value = normalizeJudgeTemplates(saved.judgeTemplates)
      } else if (Array.isArray(saved.jevConfig?.templates)) {
        judgeTemplates.value = normalizeJudgeTemplates(undefined, saved.jevConfig.templates)
      }
      if (Array.isArray(saved.siteSessions)) {
        siteSessions.value = normalizeSiteSessions(saved.siteSessions)
      }
    } finally {
      hydrating = false
    }
  }

  function saveJevConfig(next: Partial<JevConfig>) {
    jevConfig.value = normalizeJevConfig({ ...jevConfig.value, ...next })
  }

  function saveJudgeTemplate(tpl: QualityJudgePresetTemplate) {
    const copy: QualityJudgePresetTemplate = JSON.parse(
      JSON.stringify(tpl),
    ) as QualityJudgePresetTemplate
    const idx = judgeTemplates.value.findIndex((item) => item.id === copy.id)
    if (idx === -1) {
      judgeTemplates.value = [copy, ...judgeTemplates.value]
    } else {
      judgeTemplates.value = judgeTemplates.value.map((item, i) => (i === idx ? copy : item))
    }
  }

  function removeJudgeTemplate(id: string) {
    judgeTemplates.value = judgeTemplates.value.filter((item) => item.id !== id)
  }

  function resetJudgeTemplates() {
    judgeTemplates.value = createDefaultQualityTemplates()
  }

  function saveJevTemplate(tpl: JevJudgeTemplate) {
    const copy: JevJudgeTemplate = JSON.parse(JSON.stringify(tpl)) as JevJudgeTemplate
    const list = [...jevConfig.value.templates]
    const idx = list.findIndex((item) => item.id === copy.id)
    if (idx === -1) {
      list.push(copy)
    } else {
      list[idx] = copy
    }
    jevConfig.value = normalizeJevConfig({ ...jevConfig.value, templates: list })
  }

  function removeJevTemplate(id: string) {
    const list = jevConfig.value.templates.filter((item) => item.id !== id)
    jevConfig.value = normalizeJevConfig({ ...jevConfig.value, templates: list })
  }

  function resetJevTemplates() {
    jevConfig.value = normalizeJevConfig({
      ...jevConfig.value,
      templates: createDefaultJevTemplates(),
    })
  }

  function saveTtsProvider(next: TtsProviderConfig) {
    const copy: TtsProviderConfig = { ...next }
    const idx = ttsProviders.value.findIndex((p) => p.id === copy.id)
    if (idx === -1) {
      ttsProviders.value = [...ttsProviders.value, copy]
      if (!defaultTtsId.value) defaultTtsId.value = copy.id
    } else {
      ttsProviders.value = ttsProviders.value.map((p, i) => (i === idx ? copy : p))
    }
  }

  function removeTtsProvider(id: string) {
    ttsProviders.value = ttsProviders.value.filter((p) => p.id !== id)
    if (defaultTtsId.value === id) {
      defaultTtsId.value = ttsProviders.value[0]?.id ?? ''
    }
  }

  function saveEmbeddingProvider(next: EmbeddingProviderConfig) {
    const copy: EmbeddingProviderConfig = { ...next }
    const idx = embeddingProviders.value.findIndex((p) => p.id === copy.id)
    if (idx === -1) {
      embeddingProviders.value = [...embeddingProviders.value, copy]
      if (!defaultEmbeddingId.value) defaultEmbeddingId.value = copy.id
    } else {
      embeddingProviders.value = embeddingProviders.value.map((p, i) => (i === idx ? copy : p))
    }
  }

  function removeEmbeddingProvider(id: string) {
    embeddingProviders.value = embeddingProviders.value.filter((p) => p.id !== id)
    if (defaultEmbeddingId.value === id) {
      defaultEmbeddingId.value = embeddingProviders.value[0]?.id ?? ''
    }
  }

  function saveSiteSession(next: SiteSessionConfig) {
    const copy: SiteSessionConfig = { ...next }
    const idx = siteSessions.value.findIndex((s) => s.id === copy.id)
    if (idx === -1) {
      siteSessions.value = [...siteSessions.value, copy]
    } else {
      siteSessions.value = siteSessions.value.map((s, i) => (i === idx ? copy : s))
    }
  }

  function removeSiteSession(id: string) {
    siteSessions.value = siteSessions.value.filter((s) => s.id !== id)
  }

  function markSiteSessionLogin(id: string) {
    siteSessions.value = siteSessions.value.map((s) =>
      s.id === id ? { ...s, lastLoginAt: Date.now() } : s,
    )
  }

  function updateSiteSessionStatus(
    id: string,
    status: SiteLoginStatus,
    detail: string,
    checkedAt = Date.now(),
  ) {
    siteSessions.value = siteSessions.value.map((s) =>
      s.id === id
        ? {
            ...s,
            loginStatus: status,
            loginDetail: detail,
            lastCheckedAt: checkedAt,
          }
        : s,
    )
  }

  function siteSessionsFor(site: SiteId): SiteSessionConfig[] {
    return siteSessions.value.filter((s) => s.site === site)
  }

  watch(
    [
      baseUrl,
      uiTheme,
      showGrid,
      showMinimap,
      panelCollapsed,
      inspectorCollapsed,
      nodeFontSize,
      agentSubtaskConcurrency,
      autoCompactTokens,
      globalSystemPrompt,
      resourcesDir,
      saveFileDir,
      pythonScriptsDir,
      ttsProviders,
      defaultTtsId,
      embeddingProviders,
      defaultEmbeddingId,
      jevConfig,
      judgeTemplates,
      siteSessions,
    ],
    () => {
      const data = snapshot()
      try {
        localStorage.setItem(KEY, JSON.stringify(data))
      } catch {
        /* storage unavailable */
      }
      if (!hydrating) {
        void saveStoredSettings(normalizedUrl.value, data)
      }
    },
    { deep: true },
  )

  function toggleCollapsed() {
    panelCollapsed.value = !panelCollapsed.value
  }

  function toggleInspector() {
    inspectorCollapsed.value = !inspectorCollapsed.value
  }

  return {
    baseUrl,
    normalizedUrl,
    clientId,
    uiTheme,
    isLight,
    showGrid,
    showMinimap,
    panelCollapsed,
    inspectorCollapsed,
    nodeFontSize,
    agentSubtaskConcurrency,
    autoCompactTokens,
    globalSystemPrompt,
    resourcesDir,
    resolvedResourcesDir,
    defaultResourcesDir,
    saveFileDir,
    resolvedSaveFileDir,
    defaultSaveFileDir,
    pythonScriptsDir,
    resolvedPythonScriptsDir,
    defaultPythonScriptsDir,
    ttsProviders,
    defaultTtsId,
    activeTts,
    saveTtsProvider,
    removeTtsProvider,
    embeddingProviders,
    defaultEmbeddingId,
    activeEmbedding,
    saveEmbeddingProvider,
    removeEmbeddingProvider,
    jevConfig,
    judgeTemplates,
    saveJudgeTemplate,
    removeJudgeTemplate,
    resetJudgeTemplates,
    saveJevConfig,
    saveJevTemplate,
    removeJevTemplate,
    resetJevTemplates,
    siteSessions,
    saveSiteSession,
    removeSiteSession,
    markSiteSessionLogin,
    updateSiteSessionStatus,
    siteSessionsFor,
    serverOnline,
    serverDetail,
    dbPath,
    checking,
    hydrateFromDb,
    toggleCollapsed,
    toggleInspector,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useSettingsStore, import.meta.hot))
}
