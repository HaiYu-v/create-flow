<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import {
  BookmarkPlus,
  ChevronDown,
  Layers,
  LoaderCircle,
  Plus,
  Sparkles,
  Trash2,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { aiGenerateJevRule } from '@/services/agentApi'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import {
  createDefaultJevTemplates,
  useSettingsStore,
  type JevJudgeTemplate,
  type JevTemplateQuestion,
} from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

type JevUiMode = 'score' | 'choice' | 'multi'

interface ChoiceOption {
  key: string
  description: string
}

interface JevDimensionPreview {
  key: string
  label: string
  passed: boolean
  winner: string
  score100?: number
  expectedScore?: number
  maxScore?: number
}

interface JevResultPreview {
  mode: string
  winner: string
  label?: string
  passed?: boolean
  batch?: boolean
  total?: number
  passedCount?: number
  failedCount?: number
  score100?: number
  expectedScore?: number
  maxScore?: number
  probability?: number
  confidence?: number
  dimensions?: JevDimensionPreview[]
}

interface BranchPort {
  id: string
  label: string
  key: string
  color: string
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
const { updateNodeInternals } = useVueFlow()

const MODE_OPTIONS = [
  { label: '打分', value: 'score' },
  { label: '选项', value: 'choice' },
  { label: '多维', value: 'multi' },
]

const DIM_TYPE_OPTIONS = [
  { label: '打分', value: 'score' },
  { label: '选项', value: 'choice' },
]

const SCORE_SCALES: Record<3 | 5 | 10, string[]> = {
  3: ['1分：不合格，无法使用', '2分：基本可用，略有瑕疵', '3分：优秀，强烈推荐'],
  5: [
    '1分：模糊、带水印或明显残缺',
    '2分：清晰度一般或构图杂乱',
    '3分：清晰干净、基本可用',
    '4分：高清锐利、光影构图优秀',
    '5分：电影级纪录片质感，强烈推荐',
  ],
  10: Array.from({ length: 10 }, (_, i) => `${i + 1}分`),
}

/* 节点内一站式展开状态 */
const aiOpen = ref(false)
const aiPrompt = ref('')
const aiGenerating = ref(false)
const rubricOpen = ref(false)
const expandedDimIdx = ref<number | null>(null)
const saveTplOpen = ref(false)
const newTplName = ref('')

const jevModel = computed<string>({
  get: () => String(props.data.widgets?.model ?? '').trim(),
  set: (val) => graph.updateWidget(props.id, 'model', val ?? ''),
})

const jevModelOptions = computed(() => {
  const globalModel = settings.jevConfig.model || 'gemini-decision-1'
  const builtIns = [
    { value: 'gemini-decision-1', label: 'gemini-decision-1 (Gemini Decisions)' },
    { value: 'jev-latest', label: 'jev-latest (TypeSafe AI)' },
  ]
  const opts = [
    { value: '', label: `全局默认（${globalModel}）` },
    ...builtIns,
  ]
  if (
    jevModel.value &&
    !opts.some((o) => o.value === jevModel.value)
  ) {
    opts.push({ value: jevModel.value, label: jevModel.value })
  }
  return opts
})

onMounted(() => {
  if (!credentials.loaded) void credentials.refresh()
})

const templates = computed<JevJudgeTemplate[]>(() => settings.jevConfig.templates ?? [])

const activeTemplate = computed(() => {
  const id = String(props.data.widgets?.templateId ?? '').trim()
  return id ? templates.value.find((t) => t.id === id) ?? null : null
})

const mode = computed<JevUiMode>({
  get: () => {
    const raw = String(props.data.widgets?.mode ?? 'score')
    if (raw === 'choice' || raw === 'multi' || raw === 'score') return raw
    return 'score'
  },
  set: (val) => {
    graph.updateWidget(props.id, 'mode', val)
    expandedDimIdx.value = null
  },
})

const instructions = computed({
  get: () => String(props.data.widgets?.instructions ?? ''),
  set: (val: string) => graph.updateWidget(props.id, 'instructions', val),
})

const threshold = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.threshold ?? 0.7)
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.7
  },
  set: (val) => graph.updateWidget(props.id, 'threshold', Math.max(0, Math.min(1, val))),
})

const scoreLevels = computed<string[]>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.levelsJson ?? '[]')) as unknown
    if (Array.isArray(parsed) && parsed.length >= 2) {
      return parsed.map((item) => String(item ?? '').trim()).filter(Boolean)
    }
  } catch {
    /* ignore */
  }
  return SCORE_SCALES[5]
})

const scoreMax = computed<number>({
  get: () => {
    const raw = Number(props.data.widgets?.maxScore)
    if (Number.isFinite(raw) && raw >= 2) return Math.min(1000, raw)
    return Math.max(2, scoreLevels.value.length)
  },
  set: (val) => {
    const prev = scoreMax.value || 5
    const next = Math.max(2, Math.min(1000, Number(val) || 5))
    graph.updateWidget(props.id, 'maxScore', next)
    // 按原及格比例平滑缩放及格分，避免越界
    const ratio = prev > 0 ? minScore.value / prev : 0.7
    const scaled = Math.round(next * ratio * 10) / 10
    graph.updateWidget(props.id, 'minScore', Math.max(0, Math.min(next, scaled)))
  },
})

const minScore = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.minScore ?? 3.5)
    return Number.isFinite(n)
      ? Math.max(0, Math.min(scoreMax.value, n))
      : Math.round(scoreMax.value * 0.7 * 10) / 10
  },
  set: (val) =>
    graph.updateWidget(props.id, 'minScore', Math.max(0, Math.min(scoreMax.value, val))),
})

const topK = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.topK ?? 0)
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
  },
  set: (val) => graph.updateWidget(props.id, 'topK', Math.max(0, Math.round(Number(val) || 0))),
})

const choiceOptions = computed<ChoiceOption[]>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.criteriaJson ?? '[]')) as unknown
    if (Array.isArray(parsed) && parsed.length >= 2) {
      return parsed.map((item) => ({
        key: String((item as { key?: unknown })?.key ?? ''),
        description: String((item as { description?: unknown })?.description ?? ''),
      }))
    }
  } catch {
    /* ignore */
  }
  return [
    { key: '通过', description: '符合要求' },
    { key: '不通过', description: '不符合要求' },
  ]
})

const multiQuestions = computed<JevTemplateQuestion[]>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.questionsJson ?? '[]')) as unknown
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as JevTemplateQuestion[]
    }
  } catch {
    /* ignore */
  }
  return createDefaultJevTemplates()[0]?.questions ?? []
})

const hasGlobalKey = computed(() => {
  const env = settings.jevConfig.apiKeyEnv || 'GEMINI_DECISION_API_KEY'
  return Boolean(
    credentials.previewOf(env) ||
      credentials.previewOf('GEMINI_DECISION_API_KEY') ||
      credentials.previewOf('TYPESAFE_API_KEY') ||
      credentials.previewOf('JEV_API_KEY'),
  )
})

/* ---------- 打分分档行内编辑 ---------- */
function applyQuickScale(n: 5 | 10 | 100) {
  graph.updateWidget(props.id, 'maxScore', n)
  if (n === 5) {
    graph.updateWidget(props.id, 'levelsJson', JSON.stringify(SCORE_SCALES[5]))
    graph.updateWidget(props.id, 'minScore', 3.5)
  } else {
    graph.updateWidget(props.id, 'minScore', Math.round(n * 0.7))
  }
}

function updateLevel(idx: number, val: string) {
  const next = scoreLevels.value.map((item, i) => (i === idx ? val : item))
  graph.updateWidget(props.id, 'levelsJson', JSON.stringify(next))
}

function addLevel() {
  const next = [...scoreLevels.value, `${scoreLevels.value.length + 1}分：`]
  graph.updateWidget(props.id, 'levelsJson', JSON.stringify(next))
}

function removeLevel(idx: number) {
  if (scoreLevels.value.length <= 2) return
  const next = scoreLevels.value.filter((_, i) => i !== idx)
  graph.updateWidget(props.id, 'levelsJson', JSON.stringify(next))
  if (minScore.value > next.length) minScore.value = next.length
}

/* ---------- 选项行内编辑 ---------- */
function updateChoice(idx: number, field: 'key' | 'description', val: string) {
  const next = choiceOptions.value.map((item, i) => (i === idx ? { ...item, [field]: val } : item))
  graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(next))
}

function addChoice() {
  const next = [
    ...choiceOptions.value,
    { key: `选项${choiceOptions.value.length + 1}`, description: '' },
  ]
  graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(next))
}

function removeChoice(idx: number) {
  if (choiceOptions.value.length <= 2) return
  graph.updateWidget(
    props.id,
    'criteriaJson',
    JSON.stringify(choiceOptions.value.filter((_, i) => i !== idx)),
  )
}

/* ---------- 多维手风琴行内编辑 ---------- */
function saveMulti(list: JevTemplateQuestion[]) {
  graph.updateWidget(props.id, 'questionsJson', JSON.stringify(list))
}

function updateDim(idx: number, patch: Partial<JevTemplateQuestion>) {
  const next = multiQuestions.value.map((q, i) => (i === idx ? { ...q, ...patch } : q))
  saveMulti(next)
}

function changeDimType(idx: number, nextType: 'score' | 'choice') {
  const q = multiQuestions.value[idx]
  if (!q) return
  const patch: Partial<JevTemplateQuestion> = { type: nextType }
  if (nextType === 'score' && (!q.levels || q.levels.length < 2)) {
    patch.levels = [...SCORE_SCALES[5]]
    patch.minScore = 3.2
  }
  if (nextType === 'choice' && (!q.criteria || q.criteria.length < 2)) {
    patch.criteria = [
      { key: '通过', description: '符合要求' },
      { key: '不通过', description: '不符合要求' },
    ]
    patch.passValues = ['通过']
  }
  updateDim(idx, patch)
}

function toggleDimPassValue(idx: number, key: string) {
  const q = multiQuestions.value[idx]
  if (!q) return
  const cur = q.passValues ?? []
  const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]
  updateDim(idx, { passValues: next })
}

function updateDimChoice(
  dimIdx: number,
  optIdx: number,
  field: 'key' | 'description',
  val: string,
) {
  const q = multiQuestions.value[dimIdx]
  if (!q) return
  const list = [...(q.criteria ?? [])]
  const oldKey = list[optIdx]?.key
  list[optIdx] = { ...list[optIdx], [field]: val }
  const patch: Partial<JevTemplateQuestion> = { criteria: list }
  if (field === 'key' && oldKey && q.passValues?.includes(oldKey)) {
    patch.passValues = q.passValues.map((k) => (k === oldKey ? val : k))
  }
  updateDim(dimIdx, patch)
}

function addDimChoice(dimIdx: number) {
  const q = multiQuestions.value[dimIdx]
  if (!q) return
  const list = [...(q.criteria ?? [])]
  list.push({ key: `选项${list.length + 1}`, description: '' })
  updateDim(dimIdx, { criteria: list })
}

function removeDimChoice(dimIdx: number, optIdx: number) {
  const q = multiQuestions.value[dimIdx]
  if (!q || !q.criteria || q.criteria.length <= 2) return
  const removedKey = q.criteria[optIdx]?.key
  const nextCriteria = q.criteria.filter((_, i) => i !== optIdx)
  const nextPass = (q.passValues ?? []).filter((k) => k !== removedKey)
  updateDim(dimIdx, { criteria: nextCriteria, passValues: nextPass })
}

function addDim() {
  const idx = multiQuestions.value.length + 1
  const next: JevTemplateQuestion[] = [
    ...multiQuestions.value,
    {
      key: `dim_${Date.now().toString(36)}_${idx}`,
      label: `维度 ${idx}`,
      type: 'score',
      instructions: '',
      levels: [...SCORE_SCALES[5]],
      minScore: 3.2,
      weight: 1,
      required: true,
    },
  ]
  saveMulti(next)
  expandedDimIdx.value = next.length - 1
}

function removeDim(idx: number) {
  if (multiQuestions.value.length <= 1) return
  const next = multiQuestions.value.filter((_, i) => i !== idx)
  saveMulti(next)
  if (expandedDimIdx.value === idx) expandedDimIdx.value = null
  else if (expandedDimIdx.value !== null && expandedDimIdx.value > idx) {
    expandedDimIdx.value -= 1
  }
}

function toggleDimExpand(idx: number) {
  if (expandedDimIdx.value === idx) {
    expandedDimIdx.value = null
    return
  }
  const q = multiQuestions.value[idx]
  if (q && q.type !== 'score' && (!q.criteria || q.criteria.length < 2)) {
    updateDim(idx, {
      type: 'choice',
      criteria: [
        { key: '通过', description: '符合要求' },
        { key: '不通过', description: '不符合要求' },
      ],
      passValues: ['通过'],
    })
  }
  expandedDimIdx.value = idx
}

/* ---------- 模板套用 & 存为模板 ---------- */
function applyTemplate(tpl: JevJudgeTemplate) {
  const mappedMode: JevUiMode =
    tpl.mode === 'choice' || tpl.mode === 'multi' || tpl.mode === 'score' ? tpl.mode : 'score'
  graph.updateWidget(props.id, 'templateId', tpl.id)
  graph.updateWidget(props.id, 'mode', mappedMode)
  if (typeof tpl.instructions === 'string') {
    graph.updateWidget(props.id, 'instructions', tpl.instructions)
  }
  if (typeof tpl.threshold === 'number') {
    graph.updateWidget(props.id, 'threshold', tpl.threshold)
  }
  if (typeof tpl.maxScore === 'number') {
    graph.updateWidget(props.id, 'maxScore', tpl.maxScore)
  } else if (Array.isArray(tpl.levels) && tpl.levels.length >= 2) {
    graph.updateWidget(props.id, 'maxScore', tpl.levels.length)
  }
  if (typeof tpl.minScore === 'number') {
    graph.updateWidget(props.id, 'minScore', tpl.minScore)
  }
  if (typeof tpl.topK === 'number') {
    graph.updateWidget(props.id, 'topK', tpl.topK)
  }
  if (Array.isArray(tpl.criteria) && tpl.criteria.length >= 2) {
    graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(tpl.criteria))
  }
  if (Array.isArray(tpl.levels) && tpl.levels.length >= 2) {
    graph.updateWidget(props.id, 'levelsJson', JSON.stringify(tpl.levels))
  }
  if (Array.isArray(tpl.questions) && tpl.questions.length > 0) {
    graph.updateWidget(props.id, 'questionsJson', JSON.stringify(tpl.questions))
  }
  expandedDimIdx.value = null
  rubricOpen.value = false
}

function saveCurrentAsTemplate() {
  const name = newTplName.value.trim()
  if (!name) {
    toast.push('warning', '请先输入模板名称')
    return
  }
  const tpl: JevJudgeTemplate = {
    id: `tpl-${Date.now().toString(36)}`,
    name,
    mode: mode.value,
    instructions: instructions.value,
    threshold: threshold.value,
    maxScore: scoreMax.value,
    minScore: minScore.value,
    topK: topK.value,
    criteria: choiceOptions.value,
    levels: scoreLevels.value,
    questions: multiQuestions.value,
  }
  settings.saveJevTemplate(tpl)
  graph.updateWidget(props.id, 'templateId', tpl.id)
  saveTplOpen.value = false
  newTplName.value = ''
  toast.push('success', `已保存模板「${name}」`)
}

/* ---------- AI 一句话生成规则 ---------- */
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
    const cfg = await aiGenerateJevRule(settings.normalizedUrl, {
      prompt,
      mode: 'auto',
      modelConfig,
    })
    graph.updateWidget(props.id, 'templateId', '')
    graph.updateWidget(props.id, 'mode', cfg.mode)
    if (typeof cfg.instructions === 'string') {
      graph.updateWidget(props.id, 'instructions', cfg.instructions)
    }
    if (typeof cfg.threshold === 'number') {
      graph.updateWidget(props.id, 'threshold', cfg.threshold)
    }
    if (typeof cfg.minScore === 'number') {
      graph.updateWidget(props.id, 'minScore', cfg.minScore)
    }
    if (typeof cfg.topK === 'number') {
      graph.updateWidget(props.id, 'topK', cfg.topK)
    }
    if (Array.isArray(cfg.criteria) && cfg.criteria.length >= 2) {
      graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(cfg.criteria))
    }
    if (Array.isArray(cfg.levels) && cfg.levels.length >= 2) {
      graph.updateWidget(props.id, 'levelsJson', JSON.stringify(cfg.levels))
    }
    if (Array.isArray(cfg.questions) && cfg.questions.length > 0) {
      graph.updateWidget(props.id, 'questionsJson', JSON.stringify(cfg.questions))
    }
    aiPrompt.value = ''
    aiOpen.value = false
    toast.push('success', '已自动生成判断规则')
  } catch (err) {
    toast.push('error', '生成规则失败', err instanceof Error ? err.message : String(err))
  } finally {
    aiGenerating.value = false
  }
}

/* ---------- 动态路由分支口 ---------- */
const branchPorts = computed<BranchPort[]>(() => {
  if (mode.value === 'choice') {
    const seen = new Set<string>()
    return choiceOptions.value
      .map((opt) => opt.key.trim())
      .filter((k) => {
        if (!k || seen.has(k)) return false
        seen.add(k)
        return true
      })
      .map((k) => ({ id: `jev-branch-${k}`, label: k, key: k, color: '#5686fe' }))
  }
  return [
    { id: 'jev-branch-pass', label: '通过', key: 'pass', color: '#4ed17e' },
    { id: 'jev-branch-fail', label: '未通过', key: 'fail', color: '#f25a5a' },
  ]
})

watch(
  () => branchPorts.value.map((p) => p.id).join('|'),
  () => {
    nextTick(() => updateNodeInternals([props.id]))
  },
  { immediate: true },
)

const lastResult = computed<JevResultPreview | null>(() => {
  const raw = props.data.outputs?.JSON ?? props.data.previewText ?? ''
  if (!raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as Partial<JevResultPreview>
    if (parsed && typeof parsed === 'object' && parsed.winner) {
      return parsed as JevResultPreview
    }
  } catch {
    /* ignore */
  }
  return null
})

function isBranchHit(branchKey: string): boolean {
  if (!lastResult.value) return false
  if (lastResult.value.batch) {
    if (branchKey === 'pass') return (lastResult.value.passedCount ?? 0) > 0
    if (branchKey === 'fail') return (lastResult.value.failedCount ?? 0) > 0
  }
  return lastResult.value.winner === branchKey
}

const resultPercent = computed(() => {
  const r = lastResult.value
  if (!r) return 0
  if (typeof r.score100 === 'number') return Math.max(0, Math.min(100, r.score100))
  if (typeof r.probability === 'number') return Math.round(r.probability * 100)
  if (typeof r.confidence === 'number') return Math.round(r.confidence * 100)
  return 0
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部操作：套用模板 + 存为模板 + AI 生成规则 -->
    <template #header-actions>
      <a-dropdown :trigger="['click']" placement="bottomRight">
        <button
          type="button"
          class="nodrag nopan flex h-5 items-center justify-center gap-1 rounded-md px-1.5 text-[10px] transition-colors"
          :class="
            activeTemplate
              ? 'bg-accent/15 text-accent-hi'
              : 'text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
          "
          title="选择判断模板"
          @mousedown.stop
        >
          <Layers :size="10.5" />
          <span class="max-w-[78px] truncate">{{ activeTemplate?.name ?? '模板' }}</span>
        </button>
        <template #overlay>
          <a-menu>
            <a-menu-item v-for="tpl in templates" :key="tpl.id" @click="applyTemplate(tpl)">
              <div class="flex items-center justify-between gap-4">
                <span>{{ tpl.name }}</span>
                <span class="text-[10px] text-ui-500">
                  {{ tpl.mode === 'choice' ? '选项' : tpl.mode === 'multi' ? '多维' : '打分' }}
                </span>
              </div>
            </a-menu-item>
            <a-menu-item v-if="templates.length === 0" disabled>
              暂无模板（可在设置中添加）
            </a-menu-item>
          </a-menu>
        </template>
      </a-dropdown>

      <button
        type="button"
        class="nodrag nopan flex size-5 items-center justify-center rounded-md text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
        title="将当前规则存为模板"
        @mousedown.stop
        @click.stop="saveTplOpen = !saveTplOpen"
      >
        <BookmarkPlus :size="11" />
      </button>

      <!-- 右上角 AI 生成规则（与 JSON 预览保持一致） -->
      <a-popover v-model:open="aiOpen" trigger="click" placement="bottomRight">
        <template #content>
          <div class="nodrag nopan w-[276px] space-y-2" @mousedown.stop>
            <div class="flex items-center gap-1.5 text-[12px] font-medium text-ui-100">
              <span class="flex size-5 items-center justify-center rounded-md bg-violet-500/15 text-violet-300">
                <Sparkles :size="11" />
              </span>
              <span>AI 生成判断规则</span>
            </div>
            <a-textarea
              v-model:value="aiPrompt"
              :auto-size="{ minRows: 2, maxRows: 4 }"
              size="small"
              :disabled="aiGenerating"
              placeholder="用大白话写筛选要求，例如：筛高清无水印的动物纪录片写真，按画质排前3"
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
                生成规则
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
          title="AI 一句话生成判断规则"
          @mousedown.stop
        >
          <LoaderCircle v-if="aiGenerating" :size="11" class="animate-spin-slow" />
          <Sparkles v-else :size="11" />
        </button>
      </a-popover>
    </template>

    <!-- 右侧精简分支输出口 -->
    <template #ports-right>
      <div
        v-for="port in branchPorts"
        :key="port.id"
        class="relative flex h-[15px] items-center"
      >
        <span
          class="max-w-[132px] truncate text-[10px] leading-none transition-colors"
          :class="isBranchHit(port.key) ? 'font-medium text-success' : 'text-ui-400'"
          :title="port.label"
        >
          {{ port.label }}
        </span>
        <Handle
          type="source"
          :position="Position.Right"
          :id="port.id"
          :style="{ '--handle-color': port.color, right: '-11px' }"
        />
      </div>
    </template>

    <!-- 节点内一站式交互主体（无弹窗） -->
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 行内另存为模板条 -->
        <div
          v-if="saveTplOpen"
          class="flex items-center gap-1 rounded-lg bg-accent/10 p-1.5"
        >
          <a-input
            v-model:value="newTplName"
            size="small"
            class="min-w-0 flex-1"
            placeholder="输入新模板名称"
            @press-enter="saveCurrentAsTemplate"
          />
          <a-button size="small" type="primary" @click="saveCurrentAsTemplate">保存</a-button>
        </div>

        <!-- Jev 模型选择 -->
        <a-select
          v-model:value="jevModel"
          :options="jevModelOptions"
          size="small"
          :popup-match-select-width="false"
          class="w-full"
        />

        <!-- 三模式切换：打分 / 选项 / 多维 -->
        <a-segmented
          v-model:value="mode"
          :options="MODE_OPTIONS"
          size="small"
          block
        />

        <!-- 模式一：打分（行内展开分档标准） -->
        <template v-if="mode === 'score'">
          <a-textarea
            v-model:value="instructions"
            :auto-size="{ minRows: 2, maxRows: 3 }"
            size="small"
            placeholder="输入评分要求，例如：综合清晰度、构图与无水印程度打分"
          />

          <div class="flex items-center justify-between gap-1.5">
            <div class="flex items-center gap-1">
              <span class="shrink-0 text-[10.5px] text-ui-400">满分</span>
              <a-input-number
                v-model:value="scoreMax"
                :min="2"
                :max="1000"
                :step="1"
                size="small"
                :style="{ width: '62px' }"
                class="mono shrink-0"
              />
              <div class="flex items-center gap-0.5 rounded-lg bg-[var(--overlay-faint)] p-0.5">
                <button
                  v-for="n in ([5, 10, 100] as const)"
                  :key="n"
                  type="button"
                  class="rounded-md px-1.5 py-0.5 text-[10px] transition-colors"
                  :class="
                    scoreMax === n
                      ? 'bg-accent/20 font-medium text-accent-hi'
                      : 'text-ui-400 hover:text-ui-200'
                  "
                  @click="applyQuickScale(n)"
                >
                  {{ n }}
                </button>
              </div>
            </div>
            <button
              type="button"
              class="flex items-center gap-0.5 text-[10.5px] text-ui-400 transition-colors hover:text-accent-hi"
              @click="rubricOpen = !rubricOpen"
            >
              <span>分档标准</span>
              <ChevronDown
                :size="11"
                class="transition-transform"
                :class="rubricOpen ? 'rotate-180' : ''"
              />
            </button>
          </div>

          <!-- 原地展开：各档评分标准 -->
          <div v-if="rubricOpen" class="flex flex-col gap-1 rounded-lg bg-[var(--overlay-faint)] p-1.5">
            <div v-for="(lvl, idx) in scoreLevels" :key="idx" class="flex items-center gap-1">
              <span class="mono w-6 shrink-0 text-center text-[10px] text-accent-hi">
                {{ idx + 1 }}分
              </span>
              <a-input
                :value="lvl"
                size="small"
                class="min-w-0 flex-1"
                @update:value="(v: string) => updateLevel(idx, v)"
              />
              <button
                type="button"
                class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 transition-colors hover:text-danger disabled:opacity-30"
                :disabled="scoreLevels.length <= 2"
                @click="removeLevel(idx)"
              >
                <Trash2 :size="10.5" />
              </button>
            </div>
            <button
              type="button"
              class="flex h-5 items-center justify-center gap-1 rounded text-[10px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              @click="addLevel"
            >
              <Plus :size="10" />
              <span>加一档</span>
            </button>
          </div>

          <div class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2.5 py-1.5">
            <span class="shrink-0 text-[10.5px] text-ui-400">及格</span>
            <a-slider
              v-model:value="minScore"
              :min="0"
              :max="scoreMax"
              :step="scoreMax >= 20 ? 0.5 : 0.1"
              class="my-0 flex-1"
            />
            <span class="mono w-14 shrink-0 text-right text-[11px] font-medium text-ui-100">
              {{ minScore }}/{{ scoreMax }}
            </span>
          </div>
        </template>

        <!-- 模式二：选项（行内直改） -->
        <template v-else-if="mode === 'choice'">
          <a-textarea
            v-model:value="instructions"
            :auto-size="{ minRows: 1, maxRows: 3 }"
            size="small"
            placeholder="输入分类问题（2 个选项即为是非判断）"
          />

          <div class="flex flex-col gap-1.5">
            <div
              v-for="(opt, idx) in choiceOptions"
              :key="idx"
              class="group/opt flex items-center gap-1.5"
            >
              <div class="w-[84px] shrink-0">
                <a-input
                  :value="opt.key"
                  size="small"
                  placeholder="选项名"
                  @update:value="(v: string) => updateChoice(idx, 'key', v)"
                />
              </div>
              <div class="min-w-0 flex-1">
                <a-input
                  :value="opt.description"
                  size="small"
                  placeholder="判定说明"
                  @update:value="(v: string) => updateChoice(idx, 'description', v)"
                />
              </div>
              <button
                v-if="choiceOptions.length > 2"
                type="button"
                class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 transition-colors hover:bg-[var(--overlay-hover)] hover:text-danger"
                title="删除选项"
                @click="removeChoice(idx)"
              >
                <Trash2 :size="11" />
              </button>
            </div>
            <button
              type="button"
              class="flex h-6 items-center justify-center gap-1 rounded-lg bg-[var(--overlay-faint)] text-[10.5px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              @click="addChoice"
            >
              <Plus :size="11" />
              <span>添加选项</span>
            </button>
          </div>
        </template>

        <!-- 模式三：多维（节点内手风琴就地编辑） -->
        <template v-else>
          <div class="flex flex-col gap-1">
            <div
              v-for="(q, idx) in multiQuestions"
              :key="`${q.key}-${idx}`"
              class="overflow-hidden rounded-lg bg-[var(--overlay-faint)]"
            >
              <!-- 维度摘要行（点击就地展开） -->
              <div
                class="flex cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 transition-colors hover:bg-[var(--overlay-hover)]"
                @click="toggleDimExpand(idx)"
              >
                <div class="flex min-w-0 items-center gap-1.5">
                  <span
                    class="size-1.5 shrink-0 rounded-full"
                    :class="q.required !== false ? 'bg-accent' : 'bg-ui-600'"
                    :title="q.required !== false ? '必过维度' : '加权维度'"
                  />
                  <span class="truncate text-[11px] font-medium text-ui-100">
                    {{ q.label || q.key }}
                  </span>
                </div>
                <div class="flex shrink-0 items-center gap-1.5 text-[10px] text-ui-400">
                  <span>{{ q.type === 'score' ? '打分' : '选项' }}</span>
                  <span class="mono text-ui-500">×{{ q.weight ?? 1 }}</span>
                  <ChevronDown
                    :size="11"
                    class="transition-transform"
                    :class="expandedDimIdx === idx ? 'rotate-180' : ''"
                  />
                </div>
              </div>

              <!-- 维度原地展开编辑区 -->
              <div
                v-if="expandedDimIdx === idx"
                class="flex flex-col gap-1.5 bg-[var(--overlay-soft)] p-2"
              >
                <div class="flex items-center gap-1">
                  <a-input
                    :value="q.label"
                    size="small"
                    class="min-w-0 flex-1"
                    placeholder="维度名称"
                    @update:value="(v: string) => updateDim(idx, { label: v })"
                  />
                  <a-segmented
                    :value="q.type === 'score' ? 'score' : 'choice'"
                    :options="DIM_TYPE_OPTIONS"
                    size="small"
                    @update:value="(v: 'score' | 'choice') => changeDimType(idx, v)"
                  />
                  <button
                    type="button"
                    class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 transition-colors hover:text-danger disabled:opacity-30"
                    :disabled="multiQuestions.length <= 1"
                    title="删除维度"
                    @click="removeDim(idx)"
                  >
                    <Trash2 :size="11" />
                  </button>
                </div>

                <a-textarea
                  :value="q.instructions"
                  :auto-size="{ minRows: 1, maxRows: 3 }"
                  size="small"
                  placeholder="输入该维度的判定或评分标准"
                  @update:value="(v: string) => updateDim(idx, { instructions: v })"
                />

                <div class="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] text-ui-400">
                  <a-tooltip title="计算综合总分时的占比权重，数值越大该维度影响越大">
                    <div class="flex items-center gap-1">
                      <span>权重</span>
                      <a-input-number
                        :value="q.weight ?? 1"
                        :min="1"
                        :max="10"
                        size="small"
                        :style="{ width: '48px' }"
                        @update:value="(v: number | null) => updateDim(idx, { weight: Number(v) || 1 })"
                      />
                    </div>
                  </a-tooltip>
                  <template v-if="q.type === 'score'">
                    <div class="flex items-center gap-1">
                      <span>满分</span>
                      <a-input-number
                        :value="q.maxScore ?? ((q.levels ?? []).length || 5)"
                        :min="2"
                        :max="1000"
                        size="small"
                        :style="{ width: '56px' }"
                        @update:value="(v: number | null) => updateDim(idx, { maxScore: Math.max(2, Number(v) || 5) })"
                      />
                    </div>
                    <div class="flex items-center gap-1">
                      <span>及格</span>
                      <a-input-number
                        :value="q.minScore ?? 3.2"
                        :min="0"
                        :max="q.maxScore ?? ((q.levels ?? []).length || 5)"
                        :step="0.5"
                        size="small"
                        :style="{ width: '56px' }"
                        @update:value="(v: number | null) => updateDim(idx, { minScore: Math.max(0, Number(v) || 0) })"
                      />
                    </div>
                  </template>
                  <button
                    type="button"
                    class="rounded-md px-1.5 py-0.5 text-[10px] transition-colors"
                    :class="
                      q.required !== false
                        ? 'bg-accent/20 text-accent-hi'
                        : 'bg-[var(--overlay-faint)] text-ui-400'
                    "
                    title="开启后该维度不达标直接淘汰"
                    @click="updateDim(idx, { required: q.required === false })"
                  >
                    {{ q.required !== false ? '必过' : '可选' }}
                  </button>
                </div>

                <!-- 选项型维度：行内自定义选项 + 勾选算通过 -->
                <div v-if="q.type !== 'score'" class="flex flex-col gap-1.5">
                  <div
                    v-for="(opt, optIdx) in q.criteria ?? []"
                    :key="optIdx"
                    class="flex items-center gap-1"
                  >
                    <button
                      type="button"
                      class="flex h-5 shrink-0 items-center justify-center rounded px-1.5 text-[9.5px] transition-colors"
                      :class="
                        (q.passValues ?? []).includes(opt.key)
                          ? 'bg-success/20 text-success'
                          : 'bg-[var(--overlay-faint)] text-ui-500'
                      "
                      title="点击切换该选项是否算作通过"
                      @click="toggleDimPassValue(idx, opt.key)"
                    >
                      过
                    </button>
                    <div class="w-[70px] shrink-0">
                      <a-input
                        :value="opt.key"
                        size="small"
                        placeholder="选项"
                        @update:value="(v: string) => updateDimChoice(idx, optIdx, 'key', v)"
                      />
                    </div>
                    <div class="min-w-0 flex-1">
                      <a-input
                        :value="opt.description"
                        size="small"
                        placeholder="说明"
                        @update:value="(v: string) => updateDimChoice(idx, optIdx, 'description', v)"
                      />
                    </div>
                    <button
                      v-if="(q.criteria?.length ?? 0) > 2"
                      type="button"
                      class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 transition-colors hover:bg-[var(--overlay-hover)] hover:text-danger"
                      title="删除选项"
                      @click="removeDimChoice(idx, optIdx)"
                    >
                      <Trash2 :size="10" />
                    </button>
                  </div>
                  <button
                    type="button"
                    class="flex h-5 items-center justify-center gap-1 rounded bg-[var(--overlay-faint)] text-[10px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    @click="addDimChoice(idx)"
                  >
                    <Plus :size="10" />
                    <span>添加选项</span>
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              class="flex h-6 items-center justify-center gap-1 rounded-lg bg-[var(--overlay-faint)] text-[10.5px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              @click="addDim"
            >
              <Plus :size="11" />
              <span>添加维度</span>
            </button>
          </div>

          <div class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2.5 py-1.5">
            <span class="shrink-0 text-[10.5px] text-ui-400">及格</span>
            <a-slider v-model:value="threshold" :min="0" :max="1" :step="0.05" class="my-0 flex-1" />
            <span class="mono w-9 shrink-0 text-right text-[11px] font-medium text-ui-100">
              {{ Math.round(threshold * 100) }}分
            </span>
          </div>
        </template>

        <!-- 批量精选 Top N（仅打分 / 多维模式） -->
        <div
          v-if="mode !== 'choice'"
          class="flex items-center justify-between px-0.5 text-[10.5px] text-ui-400"
        >
          <span>批量按分取 Top N（0 不限）</span>
          <a-input-number
            v-model:value="topK"
            :min="0"
            :max="100"
            size="small"
            :style="{ width: '62px' }"
            class="mono"
          />
        </div>

        <!-- 未配置 API Key 提示 -->
        <div
          v-if="credentials.loaded && !hasGlobalKey"
          class="rounded-lg bg-warn/10 px-2.5 py-1.5 text-[10.5px] text-warn"
        >
          请先在「设置 → 模型 → Jev 判断」配置 API Key
        </div>

        <!-- 结果展示区 -->
        <div
          v-if="lastResult"
          class="space-y-1.5 rounded-lg p-2"
          :class="lastResult.passed === false ? 'bg-danger/10' : 'bg-success/10'"
        >
          <div class="flex items-baseline justify-between gap-2">
            <span
              class="truncate text-[11px] font-medium"
              :class="lastResult.passed === false ? 'text-danger' : 'text-success'"
            >
              {{ lastResult.label ?? lastResult.winner }}
            </span>
            <span class="mono shrink-0 text-[12px] font-semibold text-ui-100">
              <template v-if="lastResult.batch">
                {{ lastResult.passedCount ?? 0 }}/{{ lastResult.total ?? 0 }}
              </template>
              <template v-else-if="lastResult.expectedScore !== undefined && lastResult.maxScore !== undefined">
                {{ lastResult.expectedScore }}/{{ lastResult.maxScore }}
              </template>
              <template v-else>
                {{ resultPercent }}%
              </template>
            </span>
          </div>

          <div class="h-1 w-full overflow-hidden rounded-full bg-[var(--overlay-strong)]">
            <div
              class="h-full rounded-full transition-[width] duration-200"
              :class="lastResult.passed === false ? 'bg-danger' : 'bg-success'"
              :style="{ width: `${resultPercent}%` }"
            />
          </div>

          <div
            v-if="lastResult.dimensions && lastResult.dimensions.length > 0"
            class="flex flex-wrap gap-1 pt-0.5"
          >
            <span
              v-for="dim in lastResult.dimensions"
              :key="dim.key"
              class="rounded px-1.5 py-0.5 text-[9.5px]"
              :class="dim.passed ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'"
            >
              {{ dim.label }}
              {{
                dim.expectedScore !== undefined && dim.maxScore !== undefined
                  ? `${dim.expectedScore}/${dim.maxScore}`
                  : dim.score100 !== undefined
                    ? `${dim.score100}分`
                    : dim.winner
              }}
            </span>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
