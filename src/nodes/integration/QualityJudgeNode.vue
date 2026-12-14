<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import {
  BookmarkPlus,
  Bot,
  Check,
  Code2,
  Layers,
  UserCheck,
  X,
} from '@lucide/vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import JevRuleEditor from '@/components/common/JevRuleEditor.vue'
import NodeAiConfigButton, { type AiConfigModelPayload } from '@/components/common/NodeAiConfigButton.vue'
import QualityJudgeReviewModal, {
  type ReviewPayloadData,
} from '@/components/modals/QualityJudgeReviewModal.vue'
import { aiGenerateJevRule } from '@/services/agentApi'
import {
  submitQualityJudgeReview,
  type QualityJudgeHumanDecision,
} from '@/services/workflowApi'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
import {
  createDefaultJevTemplates,
  useSettingsStore,
  type JevJudgeTemplate,
  type JevTemplateQuestion,
} from '@/stores/useSettingsStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

type JudgeMode = 'score' | 'choice' | 'multi'
type AiEngineType = 'agent' | 'jev'

interface ChoiceOption {
  key: string
  description: string
}

interface BranchPort {
  id: string
  label: string
  key: string
  color: string
}

interface ResultPreview {
  mode?: string
  batch?: boolean
  passed?: boolean
  winner?: string
  label?: string
  score?: number
  maxScore?: number
  score100?: number
  reason?: string
  total?: number
  passedCount?: number
  failedCount?: number
  dimensions?: Array<{
    key: string
    label: string
    passed: boolean
    score100?: number
    winner?: string
  }>
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const credentials = useCredentialStore()
const task = useTaskStore()
const toast = useToastStore()
const { updateNodeInternals } = useVueFlow()

const aiOpen = ref(false)
const aiPrompt = ref('')
const aiGenerating = ref(false)
const saveTplOpen = ref(false)
const newTplName = ref('')
const reviewModalOpen = ref(false)
const reviewSubmitting = ref(false)
const pyEditorOpen = ref(false)

onMounted(() => {
  if (!credentials.loaded) void credentials.refresh()
})

/* ---------- 复合审核阶段配置 ---------- */
const enablePython = computed<boolean>({
  get: () => Boolean(props.data.widgets?.enablePython),
  set: (v) => graph.updateWidget(props.id, 'enablePython', v),
})

const enableAi = computed<boolean>({
  get: () => props.data.widgets?.enableAi !== false,
  set: (v) => graph.updateWidget(props.id, 'enableAi', v),
})

const enableHuman = computed<boolean>({
  get: () => Boolean(props.data.widgets?.enableHuman),
  set: (v) => graph.updateWidget(props.id, 'enableHuman', v),
})

const aiEngine = computed<AiEngineType>({
  get: () => (String(props.data.widgets?.aiEngine ?? 'agent') === 'jev' ? 'jev' : 'agent'),
  set: (v) => graph.updateWidget(props.id, 'aiEngine', v),
})

const jevModel = computed<string>({
  get: () => String(props.data.widgets?.jevModel ?? '').trim(),
  set: (v) => graph.updateWidget(props.id, 'jevModel', v ?? ''),
})

const humanAiPreReview = computed<boolean>({
  get: () => props.data.widgets?.humanAiPreReview !== false,
  set: (v) => graph.updateWidget(props.id, 'humanAiPreReview', v),
})

const shortCircuit = computed<boolean>({
  get: () => props.data.widgets?.shortCircuit !== false,
  set: (v) => graph.updateWidget(props.id, 'shortCircuit', v),
})

const pythonCode = computed<string>({
  get: () => String(props.data.widgets?.pythonCode ?? ''),
  set: (v) => graph.updateWidget(props.id, 'pythonCode', v),
})

const activeStageCount = computed(
  () => Number(enablePython.value) + Number(enableAi.value) + Number(enableHuman.value),
)

function toggleStage(stage: 'python' | 'ai' | 'human') {
  const map = {
    python: enablePython,
    ai: enableAi,
    human: enableHuman,
  }
  const target = map[stage]
  if (target.value && activeStageCount.value <= 1) {
    toast.push('warning', '请至少保留一种质量判断方式')
    return
  }
  target.value = !target.value
  if (stage === 'python' && target.value) {
    pyEditorOpen.value = true
  }
}

const jevModelOptions = computed(() => {
  const globalModel = settings.jevConfig.model || 'gemini-decision-1'
  const builtIns = [
    { value: '', label: `全局默认（${globalModel}）` },
    { value: 'gemini-decision-1', label: 'gemini-decision-1 (Gemini Decisions)' },
    { value: 'jev-latest', label: 'jev-latest (TypeSafe AI)' },
  ]
  if (jevModel.value && !builtIns.some((o) => o.value === jevModel.value)) {
    builtIns.push({ value: jevModel.value, label: jevModel.value })
  }
  return builtIns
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

/* ---------- 评判标准（复用 JevRuleEditor） ---------- */
const templates = computed<JevJudgeTemplate[]>(() => settings.jevConfig.templates ?? [])

const mode = computed<JudgeMode>({
  get: () => {
    const raw = String(props.data.widgets?.mode ?? 'score')
    if (raw === 'choice' || raw === 'multi' || raw === 'score') return raw
    return 'score'
  },
  set: (v) => graph.updateWidget(props.id, 'mode', v),
})

const instructions = computed({
  get: () => String(props.data.widgets?.instructions ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'instructions', v),
})

const threshold = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.threshold ?? 0.7)
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.7
  },
  set: (v) => graph.updateWidget(props.id, 'threshold', Math.max(0, Math.min(1, v))),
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
  return ['1分：不合格', '2分：一般', '3分：合格', '4分：优秀', '5分：精品']
})

const scoreMax = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.maxScore ?? scoreLevels.value.length)
    return Number.isFinite(n) && n >= 2 ? Math.round(n) : 5
  },
  set: (v) => graph.updateWidget(props.id, 'maxScore', Math.max(2, Math.min(1000, Math.round(Number(v) || 5)))),
})

const minScore = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.minScore ?? 3.5)
    return Number.isFinite(n) ? Math.max(0, Math.min(scoreMax.value, n)) : 3.5
  },
  set: (v) => graph.updateWidget(props.id, 'minScore', Math.max(0, Math.min(scoreMax.value, Number(v) || 0))),
})

const topK = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.topK ?? 0)
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0
  },
  set: (v) => graph.updateWidget(props.id, 'topK', Math.max(0, Math.round(Number(v) || 0))),
})

const choiceOptions = computed<ChoiceOption[]>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.criteriaJson ?? '[]')) as unknown
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .map((item) => ({
          key: String((item as Record<string, unknown>)?.key ?? '').trim(),
          description: String((item as Record<string, unknown>)?.description ?? '').trim(),
        }))
        .filter((item) => item.key)
    }
  } catch {
    /* ignore */
  }
  return [
    { key: 'pass', description: '合格' },
    { key: 'reject', description: '不合格' },
  ]
})

const multiQuestions = computed<JevTemplateQuestion[]>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.questionsJson ?? '[]')) as unknown
    if (Array.isArray(parsed)) return parsed as JevTemplateQuestion[]
  } catch {
    /* ignore */
  }
  return []
})

/* ---------- 模板应用 / 保存 / AI 生成 ---------- */
function applyTemplate(tpl: JevJudgeTemplate) {
  graph.updateWidget(props.id, 'templateId', tpl.id)
  graph.updateWidget(props.id, 'mode', tpl.mode)
  graph.updateWidget(props.id, 'instructions', tpl.instructions ?? '')
  if (typeof tpl.threshold === 'number') graph.updateWidget(props.id, 'threshold', tpl.threshold)
  if (typeof tpl.maxScore === 'number') graph.updateWidget(props.id, 'maxScore', tpl.maxScore)
  if (typeof tpl.minScore === 'number') graph.updateWidget(props.id, 'minScore', tpl.minScore)
  if (typeof tpl.topK === 'number') graph.updateWidget(props.id, 'topK', tpl.topK)
  if (Array.isArray(tpl.criteria) && tpl.criteria.length >= 2) {
    graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(tpl.criteria))
  }
  if (Array.isArray(tpl.levels) && tpl.levels.length >= 2) {
    graph.updateWidget(props.id, 'levelsJson', JSON.stringify(tpl.levels))
  }
  if (Array.isArray(tpl.questions) && tpl.questions.length > 0) {
    graph.updateWidget(props.id, 'questionsJson', JSON.stringify(tpl.questions))
  }
  toast.push('success', `已应用模板「${tpl.name}」`)
}

function saveCurrentAsTemplate() {
  const name = newTplName.value.trim()
  if (!name) {
    toast.push('warning', '请输入模板名称')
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
    levels: scoreLevels.value,
    criteria: choiceOptions.value,
    questions: multiQuestions.value,
  }
  settings.saveJevTemplate(tpl)
  graph.updateWidget(props.id, 'templateId', tpl.id)
  newTplName.value = ''
  saveTplOpen.value = false
  toast.push('success', `已保存模板「${name}」`)
}

async function handleAiGenerateRule(modelConfig: AiConfigModelPayload) {
  const prompt = aiPrompt.value.trim()
  if (!prompt || aiGenerating.value) return
  if (!modelConfig?.model) {
    toast.push('warning', '请先选择一个可用模型')
    return
  }
  aiGenerating.value = true
  try {
    const generated = await aiGenerateJevRule(settings.normalizedUrl, {
      prompt,
      mode: mode.value,
      modelConfig,
    })
    graph.updateWidget(props.id, 'mode', generated.mode)
    if (typeof generated.instructions === 'string') {
      graph.updateWidget(props.id, 'instructions', generated.instructions)
    }
    if (typeof generated.minScore === 'number') {
      graph.updateWidget(props.id, 'minScore', generated.minScore)
    }
    if (typeof generated.threshold === 'number') {
      graph.updateWidget(props.id, 'threshold', generated.threshold)
    }
    if (Array.isArray(generated.levels) && generated.levels.length >= 2) {
      graph.updateWidget(props.id, 'levelsJson', JSON.stringify(generated.levels))
      graph.updateWidget(props.id, 'maxScore', generated.levels.length)
    }
    if (Array.isArray(generated.criteria) && generated.criteria.length >= 2) {
      graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(generated.criteria))
    }
    if (Array.isArray(generated.questions) && generated.questions.length > 0) {
      graph.updateWidget(props.id, 'questionsJson', JSON.stringify(generated.questions))
    }
    aiPrompt.value = ''
    aiOpen.value = false
    toast.push('success', '已生成评判标准')
  } catch (err) {
    toast.push('error', '生成评判标准失败', err instanceof Error ? err.message : String(err))
  } finally {
    aiGenerating.value = false
  }
}

/* ---------- 动态右侧分支端口 ---------- */
const branchPorts = computed<BranchPort[]>(() => {
  if (mode.value === 'choice') {
    const opts = choiceOptions.value.map((c) => ({
      id: `qj-branch-${c.key}`,
      label: c.key,
      key: c.key,
      color: '#5686fe',
    }))
    return [...opts, { id: 'RESULT', label: '详情', key: '__result', color: '#8b95a5' }]
  }
  return [
    { id: 'qj-branch-pass', label: '通过', key: 'pass', color: '#4ed17e' },
    { id: 'qj-branch-fail', label: '未通过', key: 'fail', color: '#f25a5a' },
    { id: 'RESULT', label: '详情', key: '__result', color: '#8b95a5' },
  ]
})

watch(
  () => branchPorts.value.map((p) => p.id).join('|'),
  () => {
    void nextTick(() => updateNodeInternals([props.id]))
  },
)

/* ---------- 人工待审数据 & 结果解析 ---------- */
const pendingReview = computed<ReviewPayloadData | null>(() => {
  if (props.data.state !== 'waiting') return null
  const raw = props.data.outputs?.__HUMAN_REVIEW__
  if (!raw) return null
  try {
    return JSON.parse(raw) as ReviewPayloadData
  } catch {
    return null
  }
})

const lastResult = computed<ResultPreview | null>(() => {
  const raw = props.data.outputs?.RESULT
  if (!raw) return null
  try {
    return JSON.parse(raw) as ResultPreview
  } catch {
    return null
  }
})

function isBranchHit(branchKey: string): boolean {
  if (!lastResult.value || branchKey === '__result') return false
  if (mode.value === 'choice') {
    return lastResult.value.winner === branchKey
  }
  if (branchKey === 'pass') return lastResult.value.passed === true
  if (branchKey === 'fail') return lastResult.value.passed === false
  return false
}

async function handleSubmitReview(decisions: QualityJudgeHumanDecision[]) {
  const payload = pendingReview.value
  const runId = payload?.runId || task.taskId
  if (!payload || !runId) {
    toast.push('error', '找不到当前运行任务，无法提交审核')
    return
  }
  reviewSubmitting.value = true
  try {
    await submitQualityJudgeReview(settings.normalizedUrl, runId, payload.stepId || props.id, {
      decisions,
      reviewPayload: payload,
    })
    reviewModalOpen.value = false
    toast.push('success', '人工审核已提交，继续执行后续流程')
  } catch (err) {
    toast.push('error', '提交人工审核失败', err instanceof Error ? err.message : String(err))
  } finally {
    reviewSubmitting.value = false
  }
}

/** 一键采纳预审默认值并提交 */
function quickAdoptPreReview() {
  const payload = pendingReview.value
  if (!payload) return
  const decisions: QualityJudgeHumanDecision[] = payload.items.map((item) => ({
    index: item.index,
    passed: item.finalVerdict.passed,
    score: item.finalVerdict.score,
    winner: item.finalVerdict.winner,
    reason: item.finalVerdict.reason,
    dimensions: item.finalVerdict.dimensions,
  }))
  void handleSubmitReview(decisions)
}

/** 单条快捷直接判定 */
function quickDecideSingle(passed: boolean) {
  const payload = pendingReview.value
  if (!payload || payload.items.length === 0) return
  const item = payload.items[0]
  void handleSubmitReview([
    {
      index: item.index,
      passed,
      score: item.finalVerdict.score,
      winner: passed ? 'pass' : 'fail',
      reason: item.finalVerdict.reason,
    },
  ])
}

const templateMenuItems = computed(() =>
  templates.value.length > 0 ? templates.value : createDefaultJevTemplates(),
)
</script>

<template>
  <!-- 继承 AgentNodeShell：复用智能体模型、工具槽位与并发控制 -->
  <AgentNodeShell
    :id="id"
    :data="data"
    :selected="selected"
    model-label="智能体模型"
  >
    <!-- 头部扩展操作：模板选择 / 另存模板 / AI 一键生成规则 -->
    <template #header-actions-extra>
      <a-dropdown :trigger="['click']">
        <button
          type="button"
          class="flex size-5 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          title="应用评判模板"
          @click.stop
        >
          <Layers :size="12" />
        </button>
        <template #overlay>
          <a-menu>
            <a-menu-item
              v-for="tpl in templateMenuItems"
              :key="tpl.id"
              @click="applyTemplate(tpl)"
            >
              {{ tpl.name }}
            </a-menu-item>
          </a-menu>
        </template>
      </a-dropdown>

      <button
        type="button"
        class="flex size-5 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
        title="将当前标准存为模板"
        @click.stop="saveTplOpen = !saveTplOpen"
      >
        <BookmarkPlus :size="12" />
      </button>

      <NodeAiConfigButton
        v-model:open="aiOpen"
        v-model:prompt="aiPrompt"
        title="AI 生成评判标准"
        :loading="aiGenerating"
        placeholder="描述质量判断标准，例如：检查画面无水印且构图清晰，5分制3.5分及格"
        @submit="handleAiGenerateRule"
      />
    </template>

    <!-- 右侧动态分支输出端口 -->
    <template #ports-right>
      <div
        v-for="port in branchPorts"
        :key="port.id"
        class="relative flex h-[15px] items-center"
      >
        <span
          class="max-w-[120px] truncate text-[10px] leading-none transition-colors"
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

    <!-- 主体配置区 -->
    <div class="nodrag nopan flex flex-col gap-2" @mousedown.stop>
      <!-- 行内另存为模板条 -->
      <div
        v-if="saveTplOpen"
        class="flex items-center gap-1 rounded-lg bg-accent/10 p-1.5"
      >
        <a-input
          v-model:value="newTplName"
          size="small"
          class="min-w-0 flex-1"
          placeholder="输入模板名称"
          @press-enter="saveCurrentAsTemplate"
        />
        <a-button size="small" type="primary" @click="saveCurrentAsTemplate">保存</a-button>
      </div>

      <!-- 复合判断方式（支持多选组合：脚本 -> AI -> 人工） -->
      <div class="flex flex-col gap-1.5 rounded-xl bg-[var(--overlay-soft)] p-2">
        <div class="flex items-center justify-between gap-1">
          <div class="flex flex-1 items-center gap-1">
            <button
              type="button"
              class="flex flex-1 items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[10.5px] font-medium transition"
              :class="
                enablePython
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'bg-transparent text-ui-400 hover:bg-[var(--overlay-hover)]'
              "
              @click="toggleStage('python')"
            >
              <span class="flex items-center justify-center"><Code2 :size="11" /></span>
              <span>Py 脚本</span>
            </button>

            <button
              type="button"
              class="flex flex-1 items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[10.5px] font-medium transition"
              :class="
                enableAi
                  ? 'bg-violet-500/20 text-violet-300'
                  : 'bg-transparent text-ui-400 hover:bg-[var(--overlay-hover)]'
              "
              @click="toggleStage('ai')"
            >
              <span class="flex items-center justify-center"><Bot :size="11" /></span>
              <span>AI 评估</span>
            </button>

            <button
              type="button"
              class="flex flex-1 items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[10.5px] font-medium transition"
              :class="
                enableHuman
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-transparent text-ui-400 hover:bg-[var(--overlay-hover)]'
              "
              @click="toggleStage('human')"
            >
              <span class="flex items-center justify-center"><UserCheck :size="11" /></span>
              <span>人工</span>
            </button>
          </div>
        </div>

        <!-- AI 子引擎切换（智能体模型 / Jev 模型） -->
        <div v-if="enableAi" class="flex items-center gap-1.5">
          <a-segmented
            v-model:value="aiEngine"
            size="small"
            :options="[
              { label: 'AI 模型', value: 'agent' },
              { label: 'Jev 模型', value: 'jev' },
            ]"
            class="shrink-0"
          />
          <a-select
            v-if="aiEngine === 'jev'"
            v-model:value="jevModel"
            :options="jevModelOptions"
            size="small"
            :popup-match-select-width="false"
            class="min-w-0 flex-1"
          />
        </div>

        <!-- Jev 未配置 Key 提示 -->
        <div
          v-if="enableAi && aiEngine === 'jev' && credentials.loaded && !hasGlobalJevKey"
          class="rounded-lg bg-warn/10 px-2 py-1 text-[10px] text-warn"
        >
          请先在「设置 → 模型 → Jev 判断」配置 API Key
        </div>

        <!-- 人工审核选项 & 漏斗短路开关 -->
        <div
          v-if="enableHuman || (enablePython && enableAi)"
          class="flex flex-wrap items-center justify-between gap-2 text-[10px] text-ui-300"
        >
          <label v-if="enableHuman && !enableAi" class="flex cursor-pointer items-center gap-1.5">
            <span>AI 预审辅助</span>
            <a-switch v-model:checked="humanAiPreReview" size="small" />
          </label>
          <label v-if="enablePython && enableAi" class="flex cursor-pointer items-center gap-1.5">
            <span>脚本淘汰后跳过 AI</span>
            <a-switch v-model:checked="shortCircuit" size="small" />
          </label>
        </div>

        <!-- Python 质检脚本编辑区（可折叠） -->
        <div v-if="enablePython" class="flex flex-col gap-1">
          <button
            type="button"
            class="flex items-center justify-between rounded-md px-1.5 py-0.5 text-[10px] text-sky-300 transition hover:bg-[var(--overlay-hover)]"
            @click="pyEditorOpen = !pyEditorOpen"
          >
            <span>Python 质检脚本</span>
            <span>{{ pyEditorOpen ? '收起' : '展开编辑' }}</span>
          </button>
          <a-textarea
            v-if="pyEditorOpen"
            v-model:value="pythonCode"
            :rows="5"
            size="small"
            class="mono text-[10.5px]"
            placeholder="从 stdin 读取 JSON {items, rule}，输出 JSON {results: [{index, passed, score, reason}]}"
            @wheel.stop
          />
        </div>
      </div>

      <!-- 评判标准配置器（复用 JevRuleEditor，支持打分 / 选项 / 多维） -->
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

      <!-- 等待人工审核交互卡片 -->
      <div
        v-if="pendingReview"
        class="flex flex-col gap-2 rounded-xl bg-warn/15 p-2.5"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-1.5 text-[11.5px] font-medium text-warn">
            <span class="flex items-center justify-center"><UserCheck :size="13" /></span>
            <span>等待人工审核（{{ pendingReview.items.length }} 条）</span>
          </span>
          <a-button
            size="small"
            type="primary"
            @click="reviewModalOpen = true"
          >
            {{ pendingReview.items.length > 1 ? '逐条审阅' : '查看详情' }}
          </a-button>
        </div>

        <!-- 单条预审摘要与快捷操作 -->
        <template v-if="pendingReview.items.length === 1">
          <div
            v-if="pendingReview.items[0].aiVerdict?.reason"
            class="line-clamp-2 text-[10.5px] text-ui-300"
          >
            AI 预审：{{ pendingReview.items[0].aiVerdict.reason }}
          </div>
          <div class="flex items-center gap-1.5">
            <a-button
              size="small"
              type="primary"
              class="flex-1"
              :loading="reviewSubmitting"
              @click="quickDecideSingle(true)"
            >
              <template #icon>
                <span class="inline-flex items-center justify-center"><Check :size="11" /></span>
              </template>
              通过
            </a-button>
            <a-button
              size="small"
              danger
              class="flex-1"
              :loading="reviewSubmitting"
              @click="quickDecideSingle(false)"
            >
              <template #icon>
                <span class="inline-flex items-center justify-center"><X :size="11" /></span>
              </template>
              未通过
            </a-button>
          </div>
        </template>

        <!-- 批量快捷采纳预审 -->
        <a-button
          v-else
          size="small"
          block
          :loading="reviewSubmitting"
          @click="quickAdoptPreReview"
        >
          一键采纳预审结果并继续
        </a-button>
      </div>

      <!-- 最终结果展示条 -->
      <div
        v-else-if="lastResult"
        class="space-y-1 rounded-xl p-2"
        :class="lastResult.passed === false ? 'bg-danger/10' : 'bg-success/10'"
      >
        <div class="flex items-baseline justify-between gap-2">
          <span
            class="truncate text-[11px] font-medium"
            :class="lastResult.passed === false ? 'text-danger' : 'text-success'"
          >
            {{ lastResult.label || lastResult.winner }}
          </span>
          <span class="mono shrink-0 text-[11.5px] font-semibold text-ui-100">
            <template v-if="lastResult.batch">
              {{ lastResult.passedCount ?? 0 }}/{{ lastResult.total ?? 0 }}
            </template>
            <template v-else-if="lastResult.score !== undefined && lastResult.maxScore">
              {{ lastResult.score }}/{{ lastResult.maxScore }}
            </template>
          </span>
        </div>
        <div v-if="lastResult.reason" class="line-clamp-2 text-[10px] text-ui-300">
          {{ lastResult.reason }}
        </div>
        <div
          v-if="lastResult.dimensions && lastResult.dimensions.length > 0"
          class="flex flex-wrap gap-1 pt-0.5"
        >
          <span
            v-for="dim in lastResult.dimensions"
            :key="dim.key"
            class="rounded-md px-1.5 py-0.5 text-[9.5px]"
            :class="dim.passed ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'"
          >
            {{ dim.label }} {{ dim.score100 !== undefined ? `${dim.score100}分` : dim.winner }}
          </span>
        </div>
      </div>
    </div>

    <!-- 人工逐条审阅弹窗 -->
    <QualityJudgeReviewModal
      v-model:open="reviewModalOpen"
      :payload="pendingReview"
      :submitting="reviewSubmitting"
      :base-url="settings.normalizedUrl"
      @submit="handleSubmitReview"
    />
  </AgentNodeShell>
</template>
