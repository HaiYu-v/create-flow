<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import {
  Bot,
  ChevronDown,
  Code2,
  Plus,
  Sparkles,
  Trash2,
  UserCheck,
} from '@lucide/vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import NodeAiConfigButton, { type AiConfigModelPayload } from '@/components/common/NodeAiConfigButton.vue'
import QualityJudgeReviewModal, {
  type ReviewPayloadData,
} from '@/components/modals/QualityJudgeReviewModal.vue'
import { aiGenerateJevRule } from '@/services/agentApi'
import {
  submitQualityJudgeReview,
  type QualityJudgeHumanDecision,
} from '@/services/workflowApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import type {
  CriterionEvaluator,
  QualityCriterionItem,
} from '@/types/qualityJudge'

interface BranchPort {
  id: string
  label: string
  key: string
  color: string
}

interface ResultVerdictPreview {
  criterionId: string
  label: string
  passed: boolean
  score?: number
  maxScore?: number
  score100?: number
  winner: string
}

interface ResultPreview {
  batch?: boolean
  passed?: boolean
  winner?: string
  label?: string
  score100?: number
  reason?: string
  total?: number
  passedCount?: number
  failedCount?: number
  verdicts?: ResultVerdictPreview[]
}

const DEFAULT_PY_CODE = `import json, sys
payload = json.loads(sys.stdin.read() or "{}")
items = payload.get("items", [])
results = []
for idx, item in enumerate(items):
    text = item if isinstance(item, str) else json.dumps(item, ensure_ascii=False)
    ok = len(text.strip()) > 0
    results.append({"index": idx, "passed": ok, "score": 5 if ok else 1, "reason": "通过" if ok else "未通过"})
print(json.dumps({"results": results}, ensure_ascii=False))`

const EVALUATOR_OPTIONS = [
  { label: 'AI', value: 'agent' },
  { label: 'Jev', value: 'jev' },
  { label: 'Py', value: 'python' },
  { label: '人工', value: 'human' },
]

const JUDGE_TYPE_OPTIONS = [
  { label: '打分', value: 'score' },
  { label: '选项', value: 'choice' },
]

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const task = useTaskStore()
const toast = useToastStore()
const { updateNodeInternals } = useVueFlow()

const aiOpen = ref(false)
const aiPrompt = ref('')
const aiGenerating = ref(false)
const expandedId = ref<string | null>(null)
const levelsExpandedId = ref<string | null>(null)
const reviewModalOpen = ref(false)
const reviewSubmitting = ref(false)

/* ---------- 评分项列表读写 ---------- */
const criteriaItems = computed<QualityCriterionItem[]>({
  get: () => {
    try {
      const parsed = JSON.parse(String(props.data.widgets?.criteriaItemsJson ?? '[]')) as unknown
      if (Array.isArray(parsed)) return parsed as QualityCriterionItem[]
    } catch {
      /* ignore */
    }
    return []
  },
  set: (list) => {
    graph.updateWidget(props.id, 'criteriaItemsJson', JSON.stringify(list))
  },
})

const passThreshold = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.passThreshold ?? 70)
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 70
  },
  set: (v) => {
    graph.updateWidget(props.id, 'passThreshold', Math.max(0, Math.min(100, Math.round(Number(v) || 0))))
  },
})

const jevModelOptions = computed(() => {
  const globalModel = settings.jevConfig.model || 'gemini-decision-1'
  return [
    { value: '', label: `全局默认（${globalModel}）` },
    { value: 'gemini-decision-1', label: 'gemini-decision-1' },
    { value: 'jev-latest', label: 'jev-latest' },
  ]
})

function patchCriterion(id: string, patch: Partial<QualityCriterionItem>) {
  criteriaItems.value = criteriaItems.value.map((c) => (c.id === id ? { ...c, ...patch } : c))
}

function addCriterionInline() {
  const newItem: QualityCriterionItem = {
    id: `c-${Date.now().toString(36)}`,
    label: `评分项 ${criteriaItems.value.length + 1}`,
    evaluator: 'agent',
    judgeType: 'score',
    instructions: '',
    maxScore: 5,
    minScore: 3.5,
    levels: ['1分：不合格', '2分：较差', '3分：基本可用', '4分：优秀', '5分：精品'],
    options: [
      { key: '合格', description: '符合要求' },
      { key: '不合格', description: '不符合要求' },
    ],
    passOptions: ['合格'],
    pythonCode: DEFAULT_PY_CODE,
    jevModel: '',
    aiPreReview: true,
    weight: 1,
    required: true,
  }
  criteriaItems.value = [...criteriaItems.value, newItem]
  expandedId.value = newItem.id
}

function removeCriterion(id: string) {
  if (criteriaItems.value.length <= 1) {
    toast.push('warning', '至少需要保留一个评分项')
    return
  }
  if (expandedId.value === id) expandedId.value = null
  criteriaItems.value = criteriaItems.value.filter((c) => c.id !== id)
}

function toggleExpand(id: string) {
  expandedId.value = expandedId.value === id ? null : id
}

function cycleEvaluator(item: QualityCriterionItem) {
  const order: CriterionEvaluator[] = ['agent', 'jev', 'python', 'human']
  const next = order[(order.indexOf(item.evaluator) + 1) % order.length]
  patchCriterion(item.id, {
    evaluator: next,
    ...(next === 'python' && !item.pythonCode ? { pythonCode: DEFAULT_PY_CODE } : {}),
  })
}

function updateLevel(item: QualityCriterionItem, idx: number, val: string) {
  const next = [...(item.levels ?? [])]
  next[idx] = val
  patchCriterion(item.id, { levels: next })
}

function addLevel(item: QualityCriterionItem) {
  const next = [...(item.levels ?? []), `${(item.levels?.length ?? 0) + 1}分：`]
  patchCriterion(item.id, { levels: next })
}

function removeLevel(item: QualityCriterionItem, idx: number) {
  if ((item.levels?.length ?? 0) <= 2) return
  const next = item.levels.filter((_, i) => i !== idx)
  patchCriterion(item.id, { levels: next })
}

function updateOption(item: QualityCriterionItem, idx: number, field: 'key' | 'description', val: string) {
  const oldKey = item.options[idx]?.key
  const next = item.options.map((o, i) => (i === idx ? { ...o, [field]: val } : o))
  const patch: Partial<QualityCriterionItem> = { options: next }
  if (field === 'key' && oldKey && item.passOptions?.includes(oldKey)) {
    patch.passOptions = item.passOptions.map((k) => (k === oldKey ? val : k))
  }
  patchCriterion(item.id, patch)
}

function addOption(item: QualityCriterionItem) {
  const next = [...(item.options ?? []), { key: `选项${(item.options?.length ?? 0) + 1}`, description: '' }]
  patchCriterion(item.id, { options: next })
}

function removeOption(item: QualityCriterionItem, idx: number) {
  if ((item.options?.length ?? 0) <= 2) return
  const removed = item.options[idx]
  const next = item.options.filter((_, i) => i !== idx)
  const nextPass = (item.passOptions ?? []).filter((k) => k !== removed?.key)
  patchCriterion(item.id, {
    options: next,
    passOptions: nextPass.length > 0 ? nextPass : next[0] ? [next[0].key] : [],
  })
}

function togglePassOption(item: QualityCriterionItem, key: string) {
  const set = new Set(item.passOptions ?? [])
  if (set.has(key)) set.delete(key)
  else set.add(key)
  patchCriterion(item.id, { passOptions: [...set] })
}

function evaluatorMeta(ev: CriterionEvaluator) {
  if (ev === 'python') return { label: 'Py', cls: 'bg-sky-500/20 text-sky-300' }
  if (ev === 'jev') return { label: 'Jev', cls: 'bg-blue-500/20 text-blue-300' }
  if (ev === 'human') return { label: '人工', cls: 'bg-amber-500/20 text-amber-300' }
  return { label: 'AI', cls: 'bg-violet-500/20 text-violet-300' }
}

function ruleShortTag(item: QualityCriterionItem): string {
  if (item.judgeType === 'choice') return `${item.options?.length ?? 2}选项`
  return `${item.maxScore}分 ≥${item.minScore}`
}

/* ---------- AI 一键生成评分项 ---------- */
async function handleAiGenerateCriteria(modelConfig: AiConfigModelPayload) {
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
      mode: 'multi',
      modelConfig,
    })
    const nextList: QualityCriterionItem[] = []
    if (Array.isArray(generated.questions) && generated.questions.length > 0) {
      generated.questions.forEach((q, idx) => {
        const isChoice = q.type === 'choice'
        nextList.push({
          id: q.key || `c-${Date.now().toString(36)}-${idx}`,
          label: q.label || q.key || `评分项 ${idx + 1}`,
          evaluator: 'agent',
          judgeType: isChoice ? 'choice' : 'score',
          instructions: q.instructions || '',
          maxScore: q.levels?.length && q.levels.length >= 2 ? q.levels.length : 5,
          minScore: typeof q.minScore === 'number' ? q.minScore : 3.5,
          levels: q.levels?.length ? q.levels : ['1分：不合格', '3分：合格', '5分：优秀'],
          options: q.criteria?.length
            ? q.criteria
            : [
                { key: '合格', description: '符合要求' },
                { key: '不合格', description: '不符合要求' },
              ],
          passOptions: q.criteria?.[0] ? [q.criteria[0].key] : ['合格'],
          aiPreReview: true,
          weight: typeof q.weight === 'number' && q.weight > 0 ? q.weight : 1,
          required: q.required !== false,
        })
      })
    } else {
      nextList.push({
        id: `c-${Date.now().toString(36)}`,
        label: '综合评估',
        evaluator: 'agent',
        judgeType: generated.mode === 'choice' ? 'choice' : 'score',
        instructions: generated.instructions || prompt,
        maxScore: generated.levels?.length && generated.levels.length >= 2 ? generated.levels.length : 5,
        minScore: typeof generated.minScore === 'number' ? generated.minScore : 3.5,
        levels: generated.levels?.length ? generated.levels : ['1分：不合格', '3分：合格', '5分：优秀'],
        options: generated.criteria?.length
          ? generated.criteria
          : [
              { key: '合格', description: '符合要求' },
              { key: '不合格', description: '不符合要求' },
            ],
        passOptions: generated.criteria?.[0] ? [generated.criteria[0].key] : ['合格'],
        aiPreReview: true,
        weight: 1,
        required: true,
      })
    }
    criteriaItems.value = nextList
    expandedId.value = null
    aiPrompt.value = ''
    aiOpen.value = false
    toast.push('success', `已生成 ${nextList.length} 个评分项`)
  } catch (err) {
    toast.push('error', '生成评分项失败', err instanceof Error ? err.message : String(err))
  } finally {
    aiGenerating.value = false
  }
}

/* ---------- 动态右侧分支端口 ---------- */
const isSingleChoiceMode = computed(
  () => criteriaItems.value.length === 1 && criteriaItems.value[0].judgeType === 'choice',
)

const branchPorts = computed<BranchPort[]>(() => {
  if (isSingleChoiceMode.value) {
    const opts = (criteriaItems.value[0].options ?? []).map((o) => ({
      id: `qj-branch-${o.key}`,
      label: o.key,
      key: o.key,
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

/* ---------- 人工待审 & 运行结果 ---------- */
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

const verdictByCriterionId = computed(() => {
  const map = new Map<string, ResultVerdictPreview>()
  for (const v of lastResult.value?.verdicts ?? []) {
    map.set(v.criterionId, v)
  }
  return map
})

function isBranchHit(branchKey: string): boolean {
  if (!lastResult.value || branchKey === '__result') return false
  if (isSingleChoiceMode.value) return lastResult.value.winner === branchKey
  if (branchKey === 'pass') return lastResult.value.passed === true
  if (branchKey === 'fail') return lastResult.value.passed === false
  return false
}

async function handleSubmitReview(decisions: QualityJudgeHumanDecision[]) {
  const payload = pendingReview.value
  const runId = payload?.runId || task.taskId
  if (!payload || !runId) {
    toast.push('error', '找不到当前运行任务')
    return
  }
  reviewSubmitting.value = true
  try {
    await submitQualityJudgeReview(settings.normalizedUrl, runId, payload.stepId || props.id, {
      decisions,
      reviewPayload: payload,
    })
    reviewModalOpen.value = false
    toast.push('success', '审核已提交，继续执行后续流程')
  } catch (err) {
    toast.push('error', '提交审核失败', err instanceof Error ? err.message : String(err))
  } finally {
    reviewSubmitting.value = false
  }
}

function quickAdoptPreReview() {
  const payload = pendingReview.value
  if (!payload) return
  const decisions: QualityJudgeHumanDecision[] = payload.items.map((item) => ({
    index: item.index,
    criteriaDecisions: item.verdicts
      .filter((v) => v.evaluator === 'human')
      .map((v) => ({
        criterionId: v.criterionId,
        passed: v.passed,
        score: v.score,
        winner: v.winner,
        reason: v.reason,
      })),
  }))
  void handleSubmitReview(decisions)
}
</script>

<template>
  <!-- 继承 AgentNodeShell：复用智能体模型、顶部工具槽位与并发控制 -->
  <AgentNodeShell
    :id="id"
    :data="data"
    :selected="selected"
    model-label="智能体模型"
  >
    <!-- 头部扩展：AI 一键生成评分项 -->
    <template #header-actions-extra>
      <NodeAiConfigButton
        v-model:open="aiOpen"
        v-model:prompt="aiPrompt"
        title="AI 生成评分项"
        :loading="aiGenerating"
        placeholder="描述质检要求，例如：检查无水印、画质清晰、主题贴合"
        @submit="handleAiGenerateCriteria"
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
          class="max-w-[110px] truncate text-[10px] leading-none transition-colors"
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

    <!-- 主体：上方评分项清单 + 下方智能体多轮对话面板 -->
    <template #default="{ model }">
    <div class="nodrag nopan flex min-h-0 flex-1 flex-col gap-1.5" @mousedown.stop>
      <div class="flex max-h-[260px] shrink-0 flex-col gap-1 overflow-y-auto" @wheel.stop>
        <div
          v-for="item in criteriaItems"
          :key="item.id"
          class="overflow-hidden rounded-lg bg-[var(--overlay-soft)] transition"
        >
          <!-- 评分项摘要行（点击原地展开编辑） -->
          <div
            class="group flex cursor-pointer items-center gap-1.5 px-2 py-1.5 transition hover:bg-[var(--overlay-hover)]"
            @click="toggleExpand(item.id)"
          >
            <!-- 判断方式徽章（点击循环切换 AI / Jev / Py / 人工） -->
            <button
              type="button"
              class="flex shrink-0 items-center justify-center gap-0.5 rounded-md px-1.5 py-0.5 text-[9.5px] font-medium transition hover:opacity-85"
              :class="evaluatorMeta(item.evaluator).cls"
              title="点击切换判断方式（AI / Jev / Py / 人工）"
              @click.stop="cycleEvaluator(item)"
            >
              <Code2 v-if="item.evaluator === 'python'" :size="9.5" />
              <Sparkles v-else-if="item.evaluator === 'jev'" :size="9.5" />
              <UserCheck v-else-if="item.evaluator === 'human'" :size="9.5" />
              <Bot v-else :size="9.5" />
              <span>{{ evaluatorMeta(item.evaluator).label }}</span>
            </button>

            <!-- 评分项名称 -->
            <span class="min-w-0 flex-1 truncate text-[11.5px] font-medium text-ui-100">
              {{ item.label }}
            </span>

            <!-- 运行结果或规则简标 -->
            <span
              v-if="verdictByCriterionId.get(item.id)"
              class="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
              :class="
                verdictByCriterionId.get(item.id)?.passed
                  ? 'bg-success/15 text-success'
                  : 'bg-danger/15 text-danger'
              "
            >
              <template v-if="item.judgeType === 'choice'">
                {{ verdictByCriterionId.get(item.id)?.winner }}
              </template>
              <template v-else>
                {{ verdictByCriterionId.get(item.id)?.score ?? verdictByCriterionId.get(item.id)?.score100 }}分
              </template>
            </span>
            <span v-else class="shrink-0 text-[10px] text-ui-400">
              {{ ruleShortTag(item) }}
            </span>

            <!-- 删除按钮（悬浮显现） -->
            <button
              type="button"
              class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 opacity-0 transition hover:bg-danger/15 hover:text-danger group-hover:opacity-100"
              title="删除评分项"
              @click.stop="removeCriterion(item.id)"
            >
              <Trash2 :size="10.5" />
            </button>

            <!-- 展开箭头 -->
            <span
              class="flex size-3.5 shrink-0 items-center justify-center text-ui-500 transition-transform"
              :class="expandedId === item.id ? 'rotate-180' : ''"
            >
              <ChevronDown :size="11" />
            </span>
          </div>

          <!-- 原地展开配置区（零弹窗） -->
          <div
            v-if="expandedId === item.id"
            class="flex flex-col gap-1.5 bg-black/15 px-2 pb-2 pt-1.5"
            @wheel.stop
          >
            <!-- 名称 + 权重 + 必过 -->
            <div class="flex items-center gap-1">
              <a-input
                :value="item.label"
                size="small"
                placeholder="评分项名称"
                class="min-w-0 flex-1"
                @update:value="(v: string) => patchCriterion(item.id, { label: v })"
              />
              <a-input-number
                :value="item.weight"
                size="small"
                :min="1"
                :max="10"
                :controls="false"
                class="w-[34px] shrink-0"
                title="权重"
                @update:value="(v: number | null) => patchCriterion(item.id, { weight: Number(v) || 1 })"
              />
              <label
                class="flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-1 text-[10px] text-ui-300"
                title="必过项（一票否决）"
              >
                <span>必过</span>
                <a-switch
                  :checked="item.required"
                  size="small"
                  @update:checked="(v: boolean) => patchCriterion(item.id, { required: Boolean(v) })"
                />
              </label>
            </div>

            <!-- 判断方式（AI / Jev / Py / 人工） -->
            <a-segmented
              :value="item.evaluator"
              :options="EVALUATOR_OPTIONS"
              size="small"
              block
              @update:value="(v: CriterionEvaluator) => patchCriterion(item.id, { evaluator: v, ...(v === 'python' && !item.pythonCode ? { pythonCode: DEFAULT_PY_CODE } : {}) })"
            />

            <!-- 评判形式（打分 / 选项） + Jev 模型 / 人工 AI 预审 -->
            <div class="flex items-center gap-1.5">
              <a-segmented
                :value="item.judgeType"
                :options="JUDGE_TYPE_OPTIONS"
                size="small"
                class="shrink-0"
                @update:value="(v: 'score' | 'choice') => patchCriterion(item.id, { judgeType: v })"
              />
              <a-select
                v-if="item.evaluator === 'jev'"
                :value="item.jevModel || ''"
                :options="jevModelOptions"
                size="small"
                :popup-match-select-width="false"
                class="min-w-0 flex-1"
                @update:value="(v: string) => patchCriterion(item.id, { jevModel: v })"
              />
              <label
                v-else-if="item.evaluator === 'human'"
                class="ml-auto flex cursor-pointer items-center gap-1 text-[10px] text-amber-300"
              >
                <span>AI 预审</span>
                <a-switch
                  :checked="item.aiPreReview !== false"
                  size="small"
                  @update:checked="(v: boolean) => patchCriterion(item.id, { aiPreReview: Boolean(v) })"
                />
              </label>
            </div>

            <!-- 评判标准说明 -->
            <a-textarea
              :value="item.instructions"
              :rows="2"
              size="small"
              placeholder="该评分项的评判标准说明"
              @update:value="(v: string) => patchCriterion(item.id, { instructions: v })"
            />

            <!-- Python 脚本输入框 -->
            <a-textarea
              v-if="item.evaluator === 'python'"
              :value="item.pythonCode || ''"
              :rows="4"
              size="small"
              class="mono text-[10px]"
              placeholder="stdin 读 JSON {items, criterion}，stdout 输出 {results: [...]}"
              @update:value="(v: string) => patchCriterion(item.id, { pythonCode: v })"
            />

            <!-- 打分规则配置 -->
            <template v-if="item.judgeType === 'score'">
              <div class="flex items-center justify-between gap-1.5 text-[10px] text-ui-400">
                <div class="flex items-center gap-1">
                  <span>满分</span>
                  <a-input-number
                    :value="item.maxScore"
                    size="small"
                    :min="2"
                    :max="1000"
                    :controls="false"
                    class="w-[42px]"
                    @update:value="(v: number | null) => patchCriterion(item.id, { maxScore: Math.max(2, Math.round(Number(v) || 5)) })"
                  />
                  <span>及格</span>
                  <a-input-number
                    :value="item.minScore"
                    size="small"
                    :min="0"
                    :max="item.maxScore"
                    :step="0.5"
                    :controls="false"
                    class="w-[42px]"
                    @update:value="(v: number | null) => patchCriterion(item.id, { minScore: Number(v) || 0 })"
                  />
                </div>
                <button
                  type="button"
                  class="rounded px-1 py-0.5 text-[10px] text-accent transition hover:bg-accent/15"
                  @click="levelsExpandedId = levelsExpandedId === item.id ? null : item.id"
                >
                  {{ levelsExpandedId === item.id ? '收起分档' : '分档说明' }}
                </button>
              </div>

              <div v-if="levelsExpandedId === item.id" class="flex flex-col gap-1">
                <div
                  v-for="(lv, lIdx) in item.levels"
                  :key="lIdx"
                  class="flex items-center gap-1"
                >
                  <a-input
                    :value="lv"
                    size="small"
                    class="flex-1"
                    @update:value="(v: string) => updateLevel(item, lIdx, v)"
                  />
                  <button
                    type="button"
                    class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 hover:text-danger"
                    :disabled="item.levels.length <= 2"
                    @click="removeLevel(item, lIdx)"
                  >
                    <Trash2 :size="10" />
                  </button>
                </div>
                <a-button size="small" type="dashed" block @click="addLevel(item)">+ 添加分档</a-button>
              </div>
            </template>

            <!-- 选项规则配置 -->
            <template v-else>
              <div class="flex flex-col gap-1">
                <div
                  v-for="(opt, oIdx) in item.options"
                  :key="oIdx"
                  class="flex items-center gap-1"
                >
                  <a-checkbox
                    :checked="(item.passOptions ?? []).includes(opt.key)"
                    title="勾选表示该选项视为通过"
                    @change="togglePassOption(item, opt.key)"
                  />
                  <a-input
                    :value="opt.key"
                    size="small"
                    placeholder="选项"
                    class="w-[72px] shrink-0"
                    @update:value="(v: string) => updateOption(item, oIdx, 'key', v)"
                  />
                  <a-input
                    :value="opt.description"
                    size="small"
                    placeholder="说明"
                    class="min-w-0 flex-1"
                    @update:value="(v: string) => updateOption(item, oIdx, 'description', v)"
                  />
                  <button
                    type="button"
                    class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 hover:text-danger"
                    :disabled="item.options.length <= 2"
                    @click="removeOption(item, oIdx)"
                  >
                    <Trash2 :size="10" />
                  </button>
                </div>
                <a-button size="small" type="dashed" block @click="addOption(item)">+ 添加选项</a-button>
              </div>
            </template>
          </div>
        </div>
      </div>

      <!-- 底部操作行：原地添加评分项 + 综合及格线 -->
      <div class="flex items-center justify-between gap-2 pt-0.5">
        <a-button size="small" type="dashed" class="flex-1" @click="addCriterionInline">
          <template #icon>
            <span class="inline-flex items-center justify-center"><Plus :size="11" /></span>
          </template>
          添加评分项
        </a-button>

        <div
          v-if="!isSingleChoiceMode"
          class="flex shrink-0 items-center gap-1 rounded-lg bg-[var(--overlay-soft)] px-2 py-0.5 text-[10px] text-ui-400"
          title="综合加权及格分数线（百分制）"
        >
          <span>及格</span>
          <a-input-number
            v-model:value="passThreshold"
            size="small"
            :min="0"
            :max="100"
            :step="5"
            :controls="false"
            class="w-[34px] text-center"
          />
          <span>%</span>
        </div>
      </div>

      <!-- 人工等待审核提示条 -->
      <div
        v-if="pendingReview"
        class="flex flex-col gap-1.5 rounded-xl bg-amber-500/15 p-2"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-1 text-[11px] font-medium text-amber-300">
            <span class="flex items-center justify-center"><UserCheck :size="12" /></span>
            <span>待人工审核（{{ pendingReview.items.length }} 条）</span>
          </span>
          <a-button size="small" type="primary" @click="reviewModalOpen = true">
            开始审阅
          </a-button>
        </div>
        <a-button
          size="small"
          block
          :loading="reviewSubmitting"
          @click="quickAdoptPreReview"
        >
          一键采纳 AI 预审并继续
        </a-button>
      </div>

      <!-- 最终结果摘要条 -->
      <div
        v-else-if="lastResult"
        class="flex shrink-0 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11px]"
        :class="lastResult.passed === false ? 'bg-danger/15 text-danger' : 'bg-success/15 text-success'"
      >
        <span class="truncate font-medium">{{ lastResult.label || lastResult.winner }}</span>
        <span class="mono shrink-0 font-semibold">
          <template v-if="lastResult.batch">
            {{ lastResult.passedCount ?? 0 }}/{{ lastResult.total ?? 0 }}
          </template>
          <template v-else-if="lastResult.score100 !== undefined">
            {{ lastResult.score100 }}%
          </template>
        </span>
      </div>

      <!-- 智能体多轮对话面板 -->
      <AgentChatPanel
        :node-id="id"
        :node-title="data.title"
        :data="data"
        :model="model"
        placeholder="直接向质量判断智能体对话、提问或测试评判…"
      />
    </div>
    </template>
  </AgentNodeShell>

  <!-- 人工逐条审阅弹窗（仅运行挂起等待人工审核时打开） -->
  <QualityJudgeReviewModal
    v-model:open="reviewModalOpen"
    :payload="pendingReview"
    :submitting="reviewSubmitting"
    :base-url="settings.normalizedUrl"
    @submit="handleSubmitReview"
  />
</template>
