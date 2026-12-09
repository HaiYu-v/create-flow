<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import {
  BookmarkPlus,
  Layers,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import JevRuleEditor from '@/components/common/JevRuleEditor.vue'
import NodeAiConfigButton, { type AiConfigModelPayload } from '@/components/common/NodeAiConfigButton.vue'
import { aiGenerateJevRule } from '@/services/agentApi'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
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
const toast = useToastStore()
const { updateNodeInternals } = useVueFlow()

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
async function handleAiGenerate(modelConfig: AiConfigModelPayload) {
  const prompt = aiPrompt.value.trim()
  if (!prompt || aiGenerating.value) return
  if (!modelConfig?.model) {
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

      <!-- 右上角 AI 生成规则 -->
      <NodeAiConfigButton
        v-model:open="aiOpen"
        v-model:prompt="aiPrompt"
        title="AI 生成判断规则"
        button-title="AI 一句话生成判断规则"
        placeholder="用大白话写筛选要求，例如：筛高清无水印的动物纪录片写真，按画质排前3"
        submit-label="生成规则"
        :loading="aiGenerating"
        @submit="handleAiGenerate"
      />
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

        <!-- 共用 Jev 判断规则配置器（与设置页判断模板共用同一套组件） -->
        <JevRuleEditor
          v-model:mode="mode"
          v-model:instructions="instructions"
          v-model:max-score="scoreMax"
          v-model:min-score="minScore"
          v-model:threshold="threshold"
          v-model:top-k="topK"
          :levels="scoreLevels"
          :criteria="choiceOptions"
          :questions="multiQuestions"
          @update:levels="(v) => graph.updateWidget(props.id, 'levelsJson', JSON.stringify(v))"
          @update:criteria="(v) => graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(v))"
          @update:questions="(v) => graph.updateWidget(props.id, 'questionsJson', JSON.stringify(v))"
        />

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
