<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import {
  Bot,
  Check,
  ChevronDown,
  Code2,
  Plus,
  RotateCcw,
  SlidersHorizontal,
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
import { useConfirmStore } from '@/stores/useConfirmStore'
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

const EVALUATOR_ITEMS: Array<{ value: CriterionEvaluator; label: string; shortLabel: string }> = [
  { value: 'agent', label: 'AI 模型', shortLabel: 'AI' },
  { value: 'jev', label: 'Jev 模型', shortLabel: 'Jev' },
  { value: 'python', label: 'Python 脚本', shortLabel: 'Py' },
  { value: 'human', label: '人工判断', shortLabel: '人工' },
]

const EVALUATOR_SEGMENTS = EVALUATOR_ITEMS.map((e) => ({ label: e.shortLabel, value: e.value }))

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
const confirm = useConfirmStore()
const { updateNodeInternals } = useVueFlow()

const aiOpen = ref(false)
const aiPrompt = ref('')
const aiGenerating = ref(false)
const expandedId = ref<string | null>(null)
const advancedExpandedId = ref<string | null>(null)
const levelsExpandedId = ref<string | null>(null)
const reviewModalOpen = ref(false)
const reviewSubmitting = ref(false)

/* ---------- 撤销快照（防误删 / 防 AI 覆盖） ---------- */
const undoBanner = ref<{ message: string; snapshot: QualityCriterionItem[] } | null>(null)
let undoTimer: ReturnType<typeof setTimeout> | null = null

function pushUndoSnapshot(message: string, snapshot: QualityCriterionItem[]) {
  if (undoTimer) clearTimeout(undoTimer)
  undoBanner.value = {
    message,
    snapshot: JSON.parse(JSON.stringify(snapshot)) as QualityCriterionItem[],
  }
  undoTimer = setTimeout(() => {
    undoBanner.value = null
    undoTimer = null
  }, 6000)
}

function applyUndo() {
  if (!undoBanner.value) return
  commitCriteria(undoBanner.value.snapshot, true)
  undoBanner.value = null
  if (undoTimer) {
    clearTimeout(undoTimer)
    undoTimer = null
  }
  toast.push('success', '已恢复原评分项')
}

/* ---------- 本地缓存 + 防抖写回，避免每次按键全量 JSON 序列化 ---------- */
const localCriteria = ref<QualityCriterionItem[]>([])
let syncTimer: ReturnType<typeof setTimeout> | null = null
let lastSyncedJson = ''

function parseCriteriaJson(raw: unknown): QualityCriterionItem[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]')) as unknown
    if (Array.isArray(parsed)) return parsed as QualityCriterionItem[]
  } catch {
    /* ignore */
  }
  return []
}

watch(
  () => String(props.data.widgets?.criteriaItemsJson ?? '[]'),
  (raw) => {
    if (raw === lastSyncedJson) return
    lastSyncedJson = raw
    localCriteria.value = parseCriteriaJson(raw)
  },
  { immediate: true },
)

function commitCriteria(nextList: QualityCriterionItem[], immediate = false) {
  localCriteria.value = nextList
  const flush = () => {
    const serialized = JSON.stringify(localCriteria.value)
    lastSyncedJson = serialized
    graph.updateWidget(props.id, 'criteriaItemsJson', serialized)
  }
  if (syncTimer) clearTimeout(syncTimer)
  if (immediate) {
    syncTimer = null
    flush()
  } else {
    syncTimer = setTimeout(() => {
      syncTimer = null
      flush()
    }, 220)
  }
}

onBeforeUnmount(() => {
  if (syncTimer) {
    clearTimeout(syncTimer)
    const serialized = JSON.stringify(localCriteria.value)
    if (serialized !== lastSyncedJson) {
      graph.updateWidget(props.id, 'criteriaItemsJson', serialized)
    }
  }
  if (undoTimer) clearTimeout(undoTimer)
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

function patchCriterion(id: string, patch: Partial<QualityCriterionItem>, immediate = false) {
  const next = localCriteria.value.map((c) => (c.id === id ? { ...c, ...patch } : c))
  commitCriteria(next, immediate)
}

function selectEvaluator(item: QualityCriterionItem, next: CriterionEvaluator) {
  patchCriterion(
    item.id,
    {
      evaluator: next,
      ...(next === 'python' && !item.pythonCode ? { pythonCode: DEFAULT_PY_CODE } : {}),
    },
    true,
  )
}

function addCriterionInline() {
  const newItem: QualityCriterionItem = {
    id: `c-${Date.now().toString(36)}`,
    label: `评分项 ${localCriteria.value.length + 1}`,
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
  commitCriteria([...localCriteria.value, newItem], true)
  expandedId.value = newItem.id
}

async function removeCriterion(item: QualityCriterionItem) {
  if (localCriteria.value.length <= 1) {
    toast.push('warning', '至少需要保留一个评分项')
    return
  }
  const ok = await confirm.ask({
    title: `删除评分项「${item.label || '未命名'}」？`,
    message: '该评分项的说明、脚本、分档与权重会一并删除，且不可恢复。',
    confirmLabel: '删除',
  })
  if (!ok) return
  if (expandedId.value === item.id) expandedId.value = null
  commitCriteria(
    localCriteria.value.filter((c) => c.id !== item.id),
    true,
  )
  toast.push('success', `已删除「${item.label || '评分项'}」`)
}

function toggleExpand(id: string) {
  expandedId.value = expandedId.value === id ? null : id
}

function updateLevel(item: QualityCriterionItem, idx: number, val: string) {
  const next = [...(item.levels ?? [])]
  next[idx] = val
  patchCriterion(item.id, { levels: next })
}

function addLevel(item: QualityCriterionItem) {
  const next = [...(item.levels ?? []), `${(item.levels?.length ?? 0) + 1}分：`]
  patchCriterion(item.id, { levels: next }, true)
}

async function removeLevel(item: QualityCriterionItem, idx: number) {
  if ((item.levels?.length ?? 0) <= 2) return
  const ok = await confirm.ask({
    title: '删除该分档？',
    message: '该分档说明会移除。',
    confirmLabel: '删除',
  })
  if (!ok) return
  const next = item.levels.filter((_, i) => i !== idx)
  patchCriterion(item.id, { levels: next }, true)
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
  patchCriterion(item.id, { options: next }, true)
}

async function removeOption(item: QualityCriterionItem, idx: number) {
  if ((item.options?.length ?? 0) <= 2) return
  const ok = await confirm.ask({
    title: '删除该选项？',
    message: '该选项的说明与「通过」勾选会一并移除。',
    confirmLabel: '删除',
  })
  if (!ok) return
  const removed = item.options[idx]
  const next = item.options.filter((_, i) => i !== idx)
  const nextPass = (item.passOptions ?? []).filter((k) => k !== removed?.key)
  patchCriterion(
    item.id,
    {
      options: next,
      passOptions: nextPass.length > 0 ? nextPass : next[0] ? [next[0].key] : [],
    },
    true,
  )
}

function togglePassOption(item: QualityCriterionItem, key: string) {
  const set = new Set(item.passOptions ?? [])
  if (set.has(key)) set.delete(key)
  else set.add(key)
  patchCriterion(item.id, { passOptions: [...set] }, true)
}

/** 拉大 4 种判断方式的色相区分度：紫 / 青绿 / 天蓝 / 琥珀 */
function evaluatorMeta(ev: CriterionEvaluator) {
  if (ev === 'python') return { label: 'Py', cls: 'bg-sky-500/20 text-sky-300' }
  if (ev === 'jev') return { label: 'Jev', cls: 'bg-teal-500/20 text-teal-300' }
  if (ev === 'human') return { label: '人工', cls: 'bg-amber-500/20 text-amber-300' }
  return { label: 'AI', cls: 'bg-violet-500/20 text-violet-300' }
}

function ruleShortTag(item: QualityCriterionItem): string {
  if (item.judgeType === 'choice') return `${item.options?.length ?? 2}选项`
  return `${item.maxScore}分 ≥${item.minScore}`
}

/* ---------- AI 一键生成评分项（支持撤销恢复） ---------- */
async function handleAiGenerateCriteria(modelConfig: AiConfigModelPayload) {
  const prompt = aiPrompt.value.trim()
  if (!prompt || aiGenerating.value) return
  if (!modelConfig?.model) {
    toast.push('warning', '请先选择一个可用模型')
    return
  }
  if (localCriteria.value.length > 0) {
    const ok = await confirm.ask({
      title: 'AI 重新生成评分项？',
      message: `现有 ${localCriteria.value.length} 个评分项会被全部清空替换，生成后可用撤销条恢复。`,
      confirmLabel: '清空并生成',
      danger: true,
    })
    if (!ok) return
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
    if (localCriteria.value.length > 0) {
      pushUndoSnapshot(`AI 已生成 ${nextList.length} 个评分项`, localCriteria.value)
    }
    commitCriteria(nextList, true)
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
  () => localCriteria.value.length === 1 && localCriteria.value[0].judgeType === 'choice',
)

const branchPorts = computed<BranchPort[]>(() => {
  if (isSingleChoiceMode.value) {
    return (localCriteria.value[0].options ?? []).map((o) => ({
      id: `qj-branch-${o.key}`,
      label: o.key,
      key: o.key,
      color: '#5686fe',
    }))
  }
  return [
    { id: 'qj-branch-pass', label: '通过', key: 'pass', color: '#4ed17e' },
    { id: 'qj-branch-fail', label: '未通过', key: 'fail', color: '#f25a5a' },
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

const resultBarClass = computed(() => {
  if (!lastResult.value) return ''
  if (lastResult.value.passed === false) return 'bg-danger/15 text-danger'
  if (lastResult.value.passed === true) return 'bg-success/15 text-success'
  return 'bg-accent/15 text-accent-hi'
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
    toast.push('success', '审核已提交，继续执行后续流程')
  } catch (err) {
    toast.push('error', '提交审核失败', err instanceof Error ? err.message : String(err))
    throw err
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
  <!-- 继承 AgentNodeShell：复用 AI 模型、顶部工具槽位与并发控制 -->
  <AgentNodeShell
    :id="id"
    :data="data"
    :selected="selected"
    model-label="AI 评判与对话模型"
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
          class="max-w-[76px] truncate text-[10px] leading-none transition-colors"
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

    <!-- 主体：上方智能体多轮对话面板 + 下方评分项清单 -->
    <template #default="{ model }">
      <div class="nodrag nopan flex min-h-0 flex-1 flex-col gap-1.5" @mousedown.stop>
        <!-- 智能体多轮对话面板 -->
        <AgentChatPanel
          :node-id="id"
          :node-title="data.title"
          :data="data"
          :model="model"
          placeholder="直接向质量判断智能体对话、提问或测试评判…"
        />

        <!-- 乐观操作撤销条（删除 / AI 覆盖后 6 秒内可一键撤销） -->
        <div
          v-if="undoBanner"
          class="flex shrink-0 items-center justify-between gap-2 rounded-lg bg-accent/15 px-2.5 py-1 text-[10.5px] text-ui-100"
        >
          <span class="truncate">{{ undoBanner.message }}</span>
          <button
            type="button"
            class="flex shrink-0 items-center gap-1 rounded-md bg-accent/25 px-2 py-0.5 font-medium text-accent-hi transition hover:bg-accent/40"
            @click="applyUndo"
          >
            <span class="grid shrink-0 place-items-center"><RotateCcw :size="10.5" /></span>
            <span>撤销</span>
          </button>
        </div>

        <!-- 评分项列表 -->
        <div class="flex max-h-[280px] shrink-0 flex-col gap-1 overflow-y-auto" @wheel.stop>
          <div
            v-for="item in localCriteria"
            :key="item.id"
            class="overflow-hidden rounded-lg bg-[var(--overlay-soft)] transition"
          >
            <!-- 评分项摘要行（点击原地展开编辑） -->
            <div
              class="flex cursor-pointer items-center gap-1.5 px-2 py-1 transition hover:bg-[var(--overlay-hover)]"
              @click="toggleExpand(item.id)"
            >
              <!-- 谁来判徽章：点击弹出 4 选项下拉直选，不再盲目循环切换 -->
              <a-dropdown :trigger="['click']">
                <button
                  type="button"
                  class="flex shrink-0 items-center justify-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition hover:opacity-85"
                  :class="evaluatorMeta(item.evaluator).cls"
                  title="点击选择由谁来判"
                  @click.stop
                >
                  <Code2 v-if="item.evaluator === 'python'" :size="10" />
                  <Sparkles v-else-if="item.evaluator === 'jev'" :size="10" />
                  <UserCheck v-else-if="item.evaluator === 'human'" :size="10" />
                  <Bot v-else :size="10" />
                  <span>{{ evaluatorMeta(item.evaluator).label }}</span>
                </button>
                <template #overlay>
                  <a-menu>
                    <a-menu-item
                      v-for="opt in EVALUATOR_ITEMS"
                      :key="opt.value"
                      @click="selectEvaluator(item, opt.value)"
                    >
                      <div class="flex items-center justify-between gap-3">
                        <span>{{ opt.label }}</span>
                        <Check v-if="item.evaluator === opt.value" :size="12" class="text-accent-hi" />
                      </div>
                    </a-menu-item>
                  </a-menu>
                </template>
              </a-dropdown>

              <!-- 评分项名称 + 必过小点 -->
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

              <!-- 删除按钮：24px 命中区，删除前二次确认 -->
              <button
                type="button"
                class="grid size-6 shrink-0 place-items-center rounded-md text-ui-400 opacity-60 transition hover:bg-danger/15 hover:text-danger hover:opacity-100 focus-visible:opacity-100"
                title="删除评分项"
                @click.stop="removeCriterion(item)"
              >
                <Trash2 :size="12" />
              </button>

              <!-- 展开箭头 -->
              <span
                class="grid size-4 shrink-0 place-items-center text-ui-500 transition-transform"
                :class="expandedId === item.id ? 'rotate-180' : ''"
              >
                <ChevronDown :size="12" />
              </span>
            </div>

            <!-- 原地展开配置区（分基础层与高级设置折叠层） -->
            <div
              v-if="expandedId === item.id"
              class="flex flex-col gap-1.5 px-2 pb-2 pt-1.5"
            >
              <!-- 基础区：名称 -->
              <a-input
                :value="item.label"
                size="small"
                placeholder="评分项名称"
                @update:value="(v: string) => patchCriterion(item.id, { label: v })"
              />

              <!-- 基础区：谁来判 + 怎么判（同一行；窄节点自动换行，不挤压） -->
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <!-- 谁来判：4 档评分引擎 -->
                <div class="flex min-w-0 flex-1 items-center gap-1.5">
                  <span class="shrink-0 text-[10px] whitespace-nowrap text-ui-400">谁来判</span>
                  <a-segmented
                    :value="item.evaluator"
                    :options="EVALUATOR_SEGMENTS"
                    size="small"
                    block
                    class="min-w-0 flex-1"
                    @update:value="(v: CriterionEvaluator) => selectEvaluator(item, v)"
                  />
                </div>
                <!-- 怎么判：打分/选项 + 人工预审开关 -->
                <div class="flex min-w-0 shrink-0 items-center gap-1.5">
                  <span class="shrink-0 text-[10px] whitespace-nowrap text-ui-400">怎么判</span>
                  <a-segmented
                    :value="item.judgeType"
                    :options="JUDGE_TYPE_OPTIONS"
                    size="small"
                    class="shrink-0"
                    @update:value="(v: 'score' | 'choice') => patchCriterion(item.id, { judgeType: v }, true)"
                  />
                  <label
                    v-if="item.evaluator === 'human'"
                    class="flex cursor-pointer items-center gap-1 text-[10px] whitespace-nowrap text-amber-300"
                  >
                    <span>AI 预审</span>
                    <a-switch
                      :checked="item.aiPreReview !== false"
                      size="small"
                      @update:checked="(v: boolean) => patchCriterion(item.id, { aiPreReview: Boolean(v) }, true)"
                    />
                  </label>
                </div>
              </div>

              <!-- 基础区：评判标准说明 -->
              <a-textarea
                :value="item.instructions"
                :rows="2"
                size="small"
                placeholder="写清楚该评分项的标准要点"
                @update:value="(v: string) => patchCriterion(item.id, { instructions: v })"
              />

              <!-- Python 脚本输入框（仅选 Py 时显示） -->
              <a-textarea
                v-if="item.evaluator === 'python'"
                :value="item.pythonCode || ''"
                :rows="4"
                size="small"
                class="mono text-[10px]"
                placeholder="stdin 读 JSON {items, criterion}，stdout 输出 {results: [...]}"
                @update:value="(v: string) => patchCriterion(item.id, { pythonCode: v })"
              />

              <!-- 基础区：打分核心数字 + 分档入口（同一行，少一层嵌套） -->
              <div
                v-if="item.judgeType === 'score'"
                class="flex items-center gap-1.5 text-[10.5px] text-ui-300"
              >
                <span class="text-ui-400">满分</span>
                <a-input-number
                  :value="item.maxScore"
                  size="small"
                  :min="2"
                  :max="1000"
                  :controls="false"
                  :style="{ width: '56px' }"
                  @update:value="(v: number | null) => patchCriterion(item.id, { maxScore: Math.max(2, Math.round(Number(v) || 5)) }, true)"
                />
                <span class="text-ui-400">及格</span>
                <a-input-number
                  :value="item.minScore"
                  size="small"
                  :min="0"
                  :max="item.maxScore"
                  :step="0.5"
                  :controls="false"
                  :style="{ width: '56px' }"
                  @update:value="(v: number | null) => patchCriterion(item.id, { minScore: Number(v) || 0 }, true)"
                />
                <button
                  type="button"
                  class="ml-auto shrink-0 text-[10px] text-accent-hi hover:underline"
                  @click="levelsExpandedId = levelsExpandedId === item.id ? null : item.id"
                >
                  {{ levelsExpandedId === item.id ? '收起分档' : `分档 ${item.levels?.length ?? 0}` }}
                </button>
              </div>

              <!-- 分档编辑：紧跟满分/及格行，不再藏在高级设置里 -->
              <div
                v-if="item.judgeType === 'score' && levelsExpandedId === item.id"
                class="flex flex-col gap-1"
              >
                <div
                  v-for="(lv, lIdx) in item.levels"
                  :key="lIdx"
                  class="flex items-center gap-1"
                >
                  <a-input
                    :value="lv"
                    size="small"
                    class="min-w-0 flex-1"
                    @update:value="(v: string) => updateLevel(item, lIdx, v)"
                  />
                  <button
                    type="button"
                    class="grid size-6 shrink-0 place-items-center rounded-md text-ui-400 opacity-70 transition hover:bg-danger/15 hover:text-danger hover:opacity-100"
                    :disabled="item.levels.length <= 2"
                    title="删除该分档"
                    @click="removeLevel(item, lIdx)"
                  >
                    <Trash2 :size="11.5" />
                  </button>
                </div>
                <button
                  type="button"
                  class="flex items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click="addLevel(item)"
                >
                  <span class="grid size-3.5 shrink-0 place-items-center"><Plus :size="11" /></span>
                  <span>添加分档</span>
                </button>
              </div>

              <!-- 基础区：选项列表（一行紧凑标题 + 右侧添加按钮） -->
              <div v-if="item.judgeType === 'choice'" class="flex flex-col gap-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[10px] text-ui-400">选项（勾选 = 算通过）</span>
                  <button
                    type="button"
                    class="flex items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    @click="addOption(item)"
                  >
                    <span class="grid size-3.5 shrink-0 place-items-center"><Plus :size="11" /></span>
                    <span>添加选项</span>
                  </button>
                </div>
                <div
                  v-for="(opt, oIdx) in item.options"
                  :key="oIdx"
                  class="flex items-center gap-1"
                >
                  <a-checkbox
                    :checked="(item.passOptions ?? []).includes(opt.key)"
                    @change="togglePassOption(item, opt.key)"
                  >
                    <span class="text-[9.5px] text-ui-400">通过</span>
                  </a-checkbox>
                  <a-input
                    :value="opt.key"
                    size="small"
                    placeholder="选项"
                    :style="{ width: '56px' }"
                    class="shrink-0"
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
                    class="grid size-6 shrink-0 place-items-center rounded-md text-ui-400 opacity-70 transition hover:bg-danger/15 hover:text-danger hover:opacity-100"
                    :disabled="item.options.length <= 2"
                    title="删除该选项"
                    @click="removeOption(item, oIdx)"
                  >
                    <Trash2 :size="11.5" />
                  </button>
                </div>
              </div>

              <!-- 高级设置折叠层（权重 / 必过 / Jev 模型） -->
              <div class="flex flex-col gap-1.5 pt-0.5">
                <button
                  type="button"
                  class="flex items-center justify-between rounded-md px-1.5 py-1 text-[10px] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-200"
                  @click="advancedExpandedId = advancedExpandedId === item.id ? null : item.id"
                >
                  <span class="flex items-center gap-1">
                    <span class="grid shrink-0 place-items-center"><SlidersHorizontal :size="10.5" /></span>
                    <span>高级设置（权重 {{ item.weight }} · {{ item.required ? '必过' : '加权' }}）</span>
                  </span>
                  <span>{{ advancedExpandedId === item.id ? '收起' : '展开' }}</span>
                </button>

                <div
                  v-if="advancedExpandedId === item.id"
                  class="flex flex-wrap items-center gap-x-2 gap-y-1 px-0.5 py-1 text-[10.5px]"
                >
                  <span class="shrink-0 text-ui-400">权重</span>
                  <a-input-number
                    :value="item.weight"
                    size="small"
                    :min="1"
                    :max="10"
                    :controls="false"
                    :style="{ width: '56px' }"
                    @update:value="(v: number | null) => patchCriterion(item.id, { weight: Number(v) || 1 }, true)"
                  />
                  <label
                    class="flex cursor-pointer items-center gap-1 whitespace-nowrap text-ui-300"
                    title="一票否决：该评分项不通过则整体不通过"
                  >
                    <span>必过</span>
                    <a-switch
                      :checked="item.required"
                      size="small"
                      @update:checked="(v: boolean) => patchCriterion(item.id, { required: Boolean(v) }, true)"
                    />
                  </label>

                  <div
                    v-if="item.evaluator === 'jev'"
                    class="flex min-w-[160px] flex-1 items-center gap-1.5"
                  >
                    <span class="shrink-0 text-ui-400">Jev 模型</span>
                    <a-select
                      :value="item.jevModel || ''"
                      :options="jevModelOptions"
                      size="small"
                      :popup-match-select-width="false"
                      class="min-w-0 flex-1"
                      @update:value="(v: string) => patchCriterion(item.id, { jevModel: v }, true)"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 底部操作行：原地添加评分项 + 综合判定规则 -->
        <div class="flex shrink-0 items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            class="flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            @click="addCriterionInline"
          >
            <span class="grid size-3.5 shrink-0 place-items-center"><Plus :size="11" /></span>
            <span>添加评分项</span>
          </button>

          <div
            v-if="!isSingleChoiceMode"
            class="flex shrink-0 items-center gap-1 px-0 text-[10px] text-ui-400"
            title="判定顺序：先满足全部必过项，再要求加权综合分达到此及格线"
          >
            <span>必过 + ≥</span>
            <a-input-number
              v-model:value="passThreshold"
              size="small"
              :min="0"
              :max="100"
              :step="5"
              :controls="false"
              :style="{ width: '56px' }"
            />
            <span>%</span>
          </div>
        </div>

        <!-- 运行中实时进度反馈 -->
        <div
          v-if="data.state === 'running' && data.previewText"
          class="shrink-0 truncate rounded-lg bg-accent/15 px-2.5 py-1 text-[10.5px] text-accent-hi"
        >
          {{ data.previewText }}
        </div>

        <!-- 人工等待审核提示条（单行：文案 + 采纳预审 / 审阅） -->
        <div
          v-else-if="pendingReview"
          class="flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500/15 px-2 py-1"
        >
          <span class="flex min-w-0 flex-1 items-center gap-1 text-[10.5px] font-medium text-amber-300">
            <span class="grid shrink-0 place-items-center"><UserCheck :size="12" /></span>
            <span class="truncate">待人工审核（{{ pendingReview.items.length }} 条）</span>
          </span>
          <a-button size="small" :loading="reviewSubmitting" @click="quickAdoptPreReview">
            采纳预审
          </a-button>
          <a-button size="small" type="primary" @click="reviewModalOpen = true">
            审阅
          </a-button>
        </div>

        <!-- 最终结果摘要条（按 passed 正确着色） -->
        <div
          v-else-if="lastResult"
          class="flex shrink-0 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11px]"
          :class="resultBarClass"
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
