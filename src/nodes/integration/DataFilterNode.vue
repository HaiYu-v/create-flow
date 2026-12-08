<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Code2, GitFork, Layers, LoaderCircle, Sparkles } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { aiGenerateDataFilterConfig } from '@/services/agentApi'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore, type JevJudgeTemplate } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

type FilterEngine = 'python' | 'jev' | 'hybrid'

interface FilterResultPreview {
  engine: FilterEngine
  total: number
  pyPassedCount?: number
  passedCount: number
  rejectedCount: number
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const credentials = useCredentialStore()
const models = useModelStore()
const toast = useToastStore()

const aiOpen = ref(false)
const aiPrompt = ref('')
const aiGenerating = ref(false)

onMounted(() => {
  if (!credentials.loaded) void credentials.refresh()
})

const ENGINE_OPTIONS = [
  { label: 'Python', value: 'python' },
  { label: 'Jev', value: 'jev' },
  { label: 'Py + Jev', value: 'hybrid' },
]

const PY_PRESETS = [
  {
    id: 'img-size',
    label: '图片尺寸 ≥ 1080',
    code: `from PIL import Image

def keep(item, index):
    path = item.get("image") or item.get("path") if isinstance(item, dict) else str(item)
    if not path or not os.path.exists(path):
        return False, "文件不存在"
    try:
        with Image.open(path) as im:
            w, h = im.size
            if w < 1080:
                return False, f"宽度不足({w}x{h})"
            return True
    except Exception as e:
        return False, str(e)
`,
  },
  {
    id: 'dedup',
    label: '非空与去重',
    code: `seen = set()

def keep(item, index):
    key = item.get("sourceUrl") or item.get("image") or item.get("title") if isinstance(item, dict) else str(item)
    if not key or key in seen:
        return False, "空值或重复"
    seen.add(key)
    return True
`,
  },
] as const

/* ---------- 检测顶部已连接的 Python 脚本 / Jev 判断工具节点 ---------- */
const connectedToolNodes = computed(() => {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  return graph.edges
    .filter((e) => e.target === props.id && e.targetHandle === 'tools')
    .map((e) => byId.get(e.source))
    .filter((n): n is NonNullable<typeof n> => Boolean(n))
})

const connectedPyNode = computed(
  () => connectedToolNodes.value.find((n) => n.data.kind === 'python-scripts') ?? null,
)
const connectedJevNode = computed(
  () => connectedToolNodes.value.find((n) => n.data.kind === 'jev-judge') ?? null,
)

const connectedPyScripts = computed<Array<{ name: string; description?: string }>>(() => {
  if (!connectedPyNode.value) return []
  try {
    const raw = String(connectedPyNode.value.data.widgets?.scripts ?? '[]')
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) {
      return parsed
        .filter((s): s is { name: string; description?: string } => Boolean(s && typeof (s as { name?: unknown }).name === 'string'))
    }
  } catch {
    /* ignore */
  }
  return []
})

const selectedScriptName = computed<string>({
  get: () => String(props.data.widgets?.selectedScriptName ?? '').trim(),
  set: (val) => graph.updateWidget(props.id, 'selectedScriptName', val ?? ''),
})

const engine = computed<FilterEngine>({
  get: () => {
    const raw = String(props.data.widgets?.engine ?? 'python')
    return raw === 'jev' || raw === 'hybrid' ? raw : 'python'
  },
  set: (val) => graph.updateWidget(props.id, 'engine', val),
})

const pythonCode = computed({
  get: () => String(props.data.widgets?.pythonCode ?? ''),
  set: (val: string) => graph.updateWidget(props.id, 'pythonCode', val),
})

const jevModel = computed<string>({
  get: () => String(props.data.widgets?.model ?? '').trim(),
  set: (val) => graph.updateWidget(props.id, 'model', val ?? ''),
})

const jevModelOptions = computed(() => {
  const globalModel = settings.jevConfig.model || 'gemini-decision-1'
  return [
    { value: '', label: `全局默认（${globalModel}）` },
    { value: 'gemini-decision-1', label: 'gemini-decision-1 (Gemini Decisions)' },
    { value: 'jev-latest', label: 'jev-latest (TypeSafe AI)' },
  ]
})

const templates = computed<JevJudgeTemplate[]>(() => settings.jevConfig.templates ?? [])
const activeTemplateId = computed(() => String(props.data.widgets?.jevTemplateId ?? '').trim())
const activeTemplate = computed(() =>
  activeTemplateId.value ? templates.value.find((t) => t.id === activeTemplateId.value) ?? null : null,
)

const jevMode = computed(() => {
  const raw = String(props.data.widgets?.jevMode ?? 'score')
  return raw === 'choice' || raw === 'multi' ? raw : 'score'
})

const instructions = computed({
  get: () => String(props.data.widgets?.instructions ?? ''),
  set: (val: string) => graph.updateWidget(props.id, 'instructions', val),
})

const maxScore = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.maxScore ?? 5)
    return Number.isFinite(n) && n >= 2 ? Math.min(1000, n) : 5
  },
  set: (val) => {
    const next = Math.max(2, Math.min(1000, Number(val) || 5))
    graph.updateWidget(props.id, 'maxScore', next)
    if (minScore.value > next) {
      graph.updateWidget(props.id, 'minScore', Math.round(next * 0.7 * 10) / 10)
    }
  },
})

const minScore = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.minScore ?? 3.5)
    return Number.isFinite(n) ? Math.max(0, Math.min(maxScore.value, n)) : 3.5
  },
  set: (val) => graph.updateWidget(props.id, 'minScore', Math.max(0, Math.min(maxScore.value, val))),
})

const threshold = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.threshold ?? 0.7)
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.7
  },
  set: (val) => graph.updateWidget(props.id, 'threshold', Math.max(0, Math.min(1, val))),
})

const topK = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.topK ?? 0)
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
  },
  set: (val) => graph.updateWidget(props.id, 'topK', Math.max(0, Math.round(Number(val) || 0))),
})

const hasGlobalJevKey = computed(() => {
  const env = settings.jevConfig.apiKeyEnv || 'GEMINI_DECISION_API_KEY'
  return Boolean(
    credentials.previewOf(env) ||
      credentials.previewOf('GEMINI_DECISION_API_KEY') ||
      credentials.previewOf('TYPESAFE_API_KEY') ||
      credentials.previewOf('JEV_API_KEY'),
  )
})

const multiDimCount = computed(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.questionsJson ?? '[]')) as unknown
    return Array.isArray(parsed) ? parsed.length : 0
  } catch {
    return 0
  }
})

function applyTemplate(tpl: JevJudgeTemplate) {
  const mappedMode = tpl.mode === 'choice' || tpl.mode === 'multi' ? tpl.mode : 'score'
  graph.updateWidget(props.id, 'jevTemplateId', tpl.id)
  graph.updateWidget(props.id, 'jevMode', mappedMode)
  if (typeof tpl.instructions === 'string') {
    graph.updateWidget(props.id, 'instructions', tpl.instructions)
  }
  if (typeof tpl.maxScore === 'number') {
    graph.updateWidget(props.id, 'maxScore', tpl.maxScore)
  } else if (Array.isArray(tpl.levels) && tpl.levels.length >= 2) {
    graph.updateWidget(props.id, 'maxScore', tpl.levels.length)
  }
  if (typeof tpl.minScore === 'number') {
    graph.updateWidget(props.id, 'minScore', tpl.minScore)
  }
  if (typeof tpl.threshold === 'number') {
    graph.updateWidget(props.id, 'threshold', tpl.threshold)
  }
  if (typeof tpl.topK === 'number') {
    graph.updateWidget(props.id, 'topK', tpl.topK)
  }
  if (Array.isArray(tpl.criteria)) {
    graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(tpl.criteria))
  }
  if (Array.isArray(tpl.levels)) {
    graph.updateWidget(props.id, 'levelsJson', JSON.stringify(tpl.levels))
  }
  if (Array.isArray(tpl.questions)) {
    graph.updateWidget(props.id, 'questionsJson', JSON.stringify(tpl.questions))
  }
}

/* ---------- 右上角 AI 生成 Python + Jev 配置 ---------- */
function pickTextModelConfig() {
  const groups = models.groupedModelsFor('text')
  const onlineProvider = models.providers.find(
    (p) => p.protocol !== 'local-cli' && p.protocol !== 'acp' && p.models.some((m) => !m.outImage),
  )
  const fallbackProvider = models.providers.find((p) => p.models.some((m) => !m.outImage))
  const provider = onlineProvider ?? fallbackProvider
  const modelObj = provider?.models.find((m) => !m.outImage) ?? groups[0]?.models[0]
  if (!provider || !modelObj) return null
  return {
    model: modelObj.id,
    modelProvider: provider.id,
    modelProtocol: provider.protocol,
    apiBaseUrl: provider.baseURL,
    apiKeyEnv: provider.apiKeyEnv,
    ...(provider.protocol === 'local-cli' && provider.cli
      ? { cliConfig: JSON.stringify(provider.cli) }
      : {}),
  }
}

async function handleAiGenerate() {
  const prompt = aiPrompt.value.trim()
  if (!prompt || aiGenerating.value) return
  const modelConfig = pickTextModelConfig()
  if (!modelConfig) {
    toast.push('warning', '请先在「设置 → 模型」配置一个文本模型')
    return
  }
  aiGenerating.value = true
  try {
    const cfg = await aiGenerateDataFilterConfig(settings.normalizedUrl, {
      prompt,
      engine: 'auto',
      modelConfig,
    })
    graph.updateWidget(props.id, 'engine', cfg.engine)
    if (cfg.pythonCode) {
      graph.updateWidget(props.id, 'pythonCode', cfg.pythonCode)
      graph.updateWidget(props.id, 'selectedScriptName', '')
    }
    if (cfg.jev) {
      const targetId = connectedJevNode.value ? connectedJevNode.value.id : props.id
      const isExternal = Boolean(connectedJevNode.value)
      if (isExternal) {
        graph.updateWidget(targetId, 'mode', cfg.jev.mode)
      } else {
        graph.updateWidget(props.id, 'jevTemplateId', '')
        graph.updateWidget(props.id, 'jevMode', cfg.jev.mode)
      }
      if (typeof cfg.jev.instructions === 'string') {
        graph.updateWidget(targetId, 'instructions', cfg.jev.instructions)
      }
      if (typeof cfg.jev.maxScore === 'number') {
        graph.updateWidget(targetId, 'maxScore', cfg.jev.maxScore)
      }
      if (typeof cfg.jev.minScore === 'number') {
        graph.updateWidget(targetId, 'minScore', cfg.jev.minScore)
      }
      if (typeof cfg.jev.threshold === 'number') {
        graph.updateWidget(targetId, 'threshold', cfg.jev.threshold)
      }
      if (typeof cfg.jev.topK === 'number') {
        graph.updateWidget(props.id, 'topK', cfg.jev.topK)
        if (isExternal) graph.updateWidget(targetId, 'topK', cfg.jev.topK)
      }
      if (Array.isArray(cfg.jev.criteria) && cfg.jev.criteria.length >= 2) {
        graph.updateWidget(targetId, 'criteriaJson', JSON.stringify(cfg.jev.criteria))
      }
      if (Array.isArray(cfg.jev.levels) && cfg.jev.levels.length >= 2) {
        graph.updateWidget(targetId, 'levelsJson', JSON.stringify(cfg.jev.levels))
      }
      if (Array.isArray(cfg.jev.questions) && cfg.jev.questions.length > 0) {
        graph.updateWidget(targetId, 'questionsJson', JSON.stringify(cfg.jev.questions))
      }
    }
    aiPrompt.value = ''
    aiOpen.value = false
    toast.push('success', '已自动生成过滤配置')
  } catch (err) {
    toast.push('error', '生成过滤配置失败', err instanceof Error ? err.message : String(err))
  } finally {
    aiGenerating.value = false
  }
}

const lastResult = computed<FilterResultPreview | null>(() => {
  const raw = props.data.outputs?.JSON ?? props.data.previewText ?? ''
  if (!raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as Partial<FilterResultPreview>
    if (parsed && typeof parsed === 'object' && typeof parsed.total === 'number') {
      return parsed as FilterResultPreview
    }
  } catch {
    /* ignore */
  }
  return null
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 右上角 AI 生成脚本与 Jev 配置 -->
    <template #header-actions>
      <a-popover v-model:open="aiOpen" trigger="click" placement="bottomRight">
        <template #content>
          <div class="nodrag nopan w-[288px] space-y-2" @mousedown.stop>
            <div class="flex items-center gap-1.5 text-[12px] font-medium text-ui-100">
              <span class="flex size-5 items-center justify-center rounded-md bg-violet-500/15 text-violet-300">
                <Sparkles :size="11" />
              </span>
              <span>AI 配置脚本与 Jev 过滤</span>
            </div>
            <a-textarea
              v-model:value="aiPrompt"
              :auto-size="{ minRows: 2, maxRows: 4 }"
              size="small"
              :disabled="aiGenerating"
              placeholder="例如：先用 Python 筛掉宽度小于1080和重复的图片，再用 Jev 按清晰度和无水印打分取前3"
              @keydown.ctrl.enter.prevent="handleAiGenerate"
            />
            <div class="flex justify-end gap-1.5">
              <a-button size="small" @click="aiOpen = false">取消</a-button>
              <a-button
                size="small"
                type="primary"
                :loading="aiGenerating"
                :disabled="!aiPrompt.trim()"
                @click="handleAiGenerate"
              >
                生成配置
              </a-button>
            </div>
          </div>
        </template>
        <button
          type="button"
          class="nodrag nopan flex size-5 items-center justify-center rounded-md transition-colors"
          :class="
            aiGenerating || aiOpen
              ? 'bg-violet-500/20 text-violet-300'
              : 'text-ui-400 hover:bg-violet-500/15 hover:text-violet-300'
          "
          title="AI 自动生成 Python 脚本与 Jev 筛选规则"
          @mousedown.stop
        >
          <LoaderCircle v-if="aiGenerating" :size="11" class="animate-spin-slow" />
          <Sparkles v-else :size="11" />
        </button>
      </a-popover>
    </template>

    <!-- 节点主体：Python / Jev / Py+Jev 两层漏斗过滤 -->
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 已连接的外部工具胶囊 -->
        <div
          v-if="connectedPyNode || connectedJevNode"
          class="flex flex-wrap items-center gap-1"
        >
          <span
            v-if="connectedPyNode"
            class="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300"
          >
            <Code2 :size="10" />
            <span>已连：{{ connectedPyNode.data.title }}</span>
          </span>
          <span
            v-if="connectedJevNode"
            class="inline-flex items-center gap-1 rounded-md bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-300"
          >
            <GitFork :size="10" />
            <span>已连：{{ connectedJevNode.data.title }}</span>
          </span>
        </div>

        <!-- 过滤方式切换 -->
        <a-segmented
          v-model:value="engine"
          :options="ENGINE_OPTIONS"
          size="small"
          block
        />

        <!-- Python 过滤区 -->
        <div
          v-if="engine === 'python' || engine === 'hybrid'"
          class="flex flex-col gap-1.5 rounded-lg bg-[var(--overlay-faint)] p-2"
        >
          <div class="flex items-center justify-between gap-1">
            <span class="flex items-center gap-1 text-[10.5px] font-medium text-ui-300">
              <Code2 :size="11" class="text-accent-hi" />
              <span>{{ engine === 'hybrid' ? '第 1 层 · Python 硬过滤' : 'Python 过滤脚本' }}</span>
            </span>
            <div v-if="!connectedPyNode" class="flex items-center gap-1">
              <button
                v-for="p in PY_PRESETS"
                :key="p.id"
                type="button"
                class="rounded px-1.5 py-0.5 text-[9.5px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click="pythonCode = p.code"
              >
                {{ p.label }}
              </button>
            </div>
          </div>

          <!-- 已连接 Python 脚本节点时，可直接选外部脚本 -->
          <template v-if="connectedPyNode">
            <a-select
              v-model:value="selectedScriptName"
              size="small"
              allow-clear
              :popup-match-select-width="false"
              :options="connectedPyScripts.map((s) => ({ label: s.name, value: s.name }))"
              placeholder="默认使用外部脚本节点的首个脚本"
              class="w-full"
            />
          </template>
          <a-textarea
            v-else
            v-model:value="pythonCode"
            :auto-size="{ minRows: 4, maxRows: 10 }"
            size="small"
            class="mono field-compact text-[11px]"
            spellcheck="false"
            placeholder="def keep(item, index): return True"
          />
        </div>

        <!-- Jev 筛选配置区 -->
        <div
          v-if="engine === 'jev' || engine === 'hybrid'"
          class="flex flex-col gap-1.5 rounded-lg bg-[var(--overlay-faint)] p-2"
        >
          <div class="flex items-center justify-between gap-1">
            <span class="flex items-center gap-1 text-[10.5px] font-medium text-ui-300">
              <Sparkles :size="11" class="text-violet-300" />
              <span>{{ engine === 'hybrid' ? '第 2 层 · Jev 视觉精筛' : 'Jev 筛选规则' }}</span>
            </span>

            <a-dropdown v-if="!connectedJevNode" :trigger="['click']" placement="bottomRight">
              <button
                type="button"
                class="flex h-5 items-center gap-1 rounded-md px-1.5 text-[10px] transition-colors"
                :class="
                  activeTemplate
                    ? 'bg-accent/15 text-accent-hi'
                    : 'bg-[var(--overlay-soft)] text-ui-400 hover:text-ui-100'
                "
              >
                <Layers :size="10" />
                <span class="max-w-[96px] truncate">{{ activeTemplate?.name ?? '套用模板' }}</span>
              </button>
              <template #overlay>
                <a-menu>
                  <a-menu-item v-for="tpl in templates" :key="tpl.id" @click="applyTemplate(tpl)">
                    {{ tpl.name }}
                  </a-menu-item>
                </a-menu>
              </template>
            </a-dropdown>
          </div>

          <!-- 已连接 Jev 判断节点时，直接复用外部 Jev 规则 -->
          <template v-if="connectedJevNode">
            <div class="flex items-center justify-between text-[10.5px] text-ui-300">
              <span>直接使用「{{ connectedJevNode.data.title }}」的规则与模型</span>
              <div class="flex items-center gap-1 text-ui-400">
                <span>Top</span>
                <a-input-number
                  v-model:value="topK"
                  :min="0"
                  :max="100"
                  size="small"
                  :style="{ width: '52px' }"
                  class="mono"
                />
              </div>
            </div>
          </template>

          <template v-else>
            <a-select
              v-model:value="jevModel"
              :options="jevModelOptions"
              size="small"
              :popup-match-select-width="false"
              class="w-full"
            />

            <a-textarea
              v-if="jevMode !== 'multi'"
              v-model:value="instructions"
              :auto-size="{ minRows: 1, maxRows: 3 }"
              size="small"
              placeholder="输入筛选条件或评分要求…"
            />
            <div v-else class="text-[10.5px] text-ui-400">
              已套用多维质检模板（共 {{ multiDimCount }} 维度）
            </div>

            <div class="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] text-ui-400">
              <template v-if="jevMode === 'score'">
                <div class="flex items-center gap-1">
                  <span>满分</span>
                  <a-input-number
                    v-model:value="maxScore"
                    :min="2"
                    :max="1000"
                    size="small"
                    :style="{ width: '54px' }"
                    class="mono"
                  />
                </div>
                <div class="flex items-center gap-1">
                  <span>及格</span>
                  <a-input-number
                    v-model:value="minScore"
                    :min="0"
                    :max="maxScore"
                    :step="0.5"
                    size="small"
                    :style="{ width: '54px' }"
                    class="mono"
                  />
                </div>
              </template>
              <div v-else-if="jevMode === 'multi'" class="flex items-center gap-1">
                <span>及格分</span>
                <a-input-number
                  :value="Math.round(threshold * 100)"
                  :min="0"
                  :max="100"
                  :step="5"
                  size="small"
                  :style="{ width: '56px' }"
                  class="mono"
                  @update:value="(v: number | null) => (threshold = (Number(v) || 0) / 100)"
                />
              </div>

              <div class="flex items-center gap-1">
                <span>Top</span>
                <a-input-number
                  v-model:value="topK"
                  :min="0"
                  :max="100"
                  size="small"
                  :style="{ width: '52px' }"
                  class="mono"
                />
              </div>
            </div>

            <div
              v-if="credentials.loaded && !hasGlobalJevKey"
              class="rounded-md bg-warn/10 px-2 py-1 text-[10px] text-warn"
            >
              请先在「设置 → 模型 → Jev 判断」配置 API Key
            </div>
          </template>
        </div>

        <!-- 最近过滤结果统计 -->
        <div
          v-if="lastResult"
          class="flex items-center justify-between gap-2 rounded-lg bg-success/10 px-2.5 py-1.5 text-[11px]"
        >
          <span class="font-medium text-success">
            <template v-if="lastResult.engine === 'hybrid'">
              {{ lastResult.total }} → Py {{ lastResult.pyPassedCount ?? 0 }} → 通过 {{ lastResult.passedCount }}
            </template>
            <template v-else>
              通过 {{ lastResult.passedCount }} / {{ lastResult.total }}
            </template>
          </span>
          <span class="mono text-[10.5px] text-ui-400">
            淘汰 {{ lastResult.rejectedCount }}
          </span>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
