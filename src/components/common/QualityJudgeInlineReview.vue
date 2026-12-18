<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Sparkles,
  UserCheck,
  X,
} from '@lucide/vue'
import type {
  QualityJudgeCriterionDecision,
  QualityJudgeHumanDecision,
} from '@/services/workflowApi'
import {
  collectLeafCriteria,
  type CriterionEvaluator,
  type QualityCriterionItem,
} from '@/types/qualityJudge'

export interface InlineReviewVerdict {
  criterionId: string
  label: string
  pathLabel?: string
  evaluator: CriterionEvaluator
  judgeType: 'score' | 'choice'
  weight: number
  required: boolean
  passed: boolean
  score?: number
  maxScore?: number
  score100: number
  winner: string
  reason?: string
  preReview?: {
    passed: boolean
    score?: number
    winner: string
    reason?: string
  }
}

export interface InlineReviewItemRecord {
  index: number
  raw: unknown
  preview: {
    title?: string
    description?: string
    mediaUrl?: string
    mediaType: 'image' | 'video' | 'audio' | 'text'
    textSnippet: string
  }
  verdicts: InlineReviewVerdict[]
  passed: boolean
  score100: number
  winner: string
  reason?: string
}

export interface InlineReviewPayload {
  runId: string
  stepId: string
  title: string
  batch: boolean
  enableScoreThreshold?: boolean
  passThreshold: number
  topK: number
  criteria: QualityCriterionItem[]
  items: InlineReviewItemRecord[]
}

const props = defineProps<{
  payload: InlineReviewPayload
  submitting?: boolean
  baseUrl?: string
}>()

const emit = defineEmits<{
  submit: [decisions: QualityJudgeHumanDecision[]]
}>()

const activeIdx = ref(0)
const autoExpanded = ref(false)
const submittedSummary = ref<string | null>(null)
const draftMap = ref<Record<string, QualityJudgeCriterionDecision>>({})

function draftKey(itemIndex: number, criterionId: string): string {
  return `${itemIndex}::${criterionId}`
}

const criteriaById = computed(() => {
  const m = new Map<string, QualityCriterionItem>()
  for (const row of collectLeafCriteria(props.payload.criteria ?? [])) {
    m.set(row.item.id, row.item)
  }
  return m
})

function computeSinglePassed(
  criterionId: string,
  score: number | undefined,
  winner: string | undefined,
  fallbackPassed: boolean,
): boolean {
  const cDef = criteriaById.value.get(criterionId)
  if (!cDef) return fallbackPassed
  if (cDef.judgeType === 'choice') {
    const passSet = new Set(
      cDef.passOptions?.length ? cDef.passOptions : cDef.options.slice(0, 1).map((o) => o.key),
    )
    return winner ? passSet.has(winner) : fallbackPassed
  }
  if (typeof score === 'number' && Number.isFinite(score)) {
    return score >= cDef.minScore
  }
  return fallbackPassed
}

function initDrafts(payload: InlineReviewPayload) {
  submittedSummary.value = null
  const leafDefById = new Map(
    collectLeafCriteria(payload.criteria).map((r) => [r.item.id, r.item]),
  )
  const next: Record<string, QualityJudgeCriterionDecision> = {}
  for (const item of payload.items) {
    for (const v of item.verdicts) {
      if (v.evaluator !== 'human') continue
      const cDef = leafDefById.get(v.criterionId)
      const initScore =
        v.judgeType === 'score'
          ? v.score ?? (v.passed ? cDef?.minScore ?? 3.5 : 0)
          : undefined
      const initWinner =
        v.judgeType === 'choice'
          ? v.winner || cDef?.options?.[0]?.key || ''
          : (initScore ?? 0) >= (cDef?.minScore ?? 3.5)
            ? 'pass'
            : 'fail'
      const derivedPassed =
        v.judgeType === 'choice'
          ? (cDef?.passOptions?.length
              ? cDef.passOptions
              : cDef?.options?.slice(0, 1).map((o) => o.key) ?? []
            ).includes(initWinner)
          : (initScore ?? 0) >= (cDef?.minScore ?? 3.5)

      next[draftKey(item.index, v.criterionId)] = {
        criterionId: v.criterionId,
        passed: derivedPassed,
        score: initScore,
        winner: initWinner,
        reason: v.reason ?? '',
      }
    }
  }
  draftMap.value = next
  activeIdx.value = 0
}

watch(
  () => props.payload,
  (p) => {
    if (p) initDrafts(p)
  },
  { immediate: true },
)

const items = computed(() => props.payload.items ?? [])
const currentItem = computed(() => items.value[activeIdx.value] ?? null)
const autoVerdicts = computed(() =>
  (currentItem.value?.verdicts ?? []).filter((v) => v.evaluator !== 'human'),
)
const autoPassedCount = computed(() => autoVerdicts.value.filter((v) => v.passed).length)
const humanVerdicts = computed(() =>
  (currentItem.value?.verdicts ?? []).filter((v) => v.evaluator === 'human'),
)

function getDraft(itemIndex: number, criterionId: string): QualityJudgeCriterionDecision | null {
  return draftMap.value[draftKey(itemIndex, criterionId)] ?? null
}

function isItemDraftPassed(item: InlineReviewItemRecord): boolean {
  const enableScoreThreshold = props.payload.enableScoreThreshold === true
  const passThreshold = props.payload.passThreshold ?? 70
  const tree = props.payload.criteria ?? []
  const verdictById = new Map(item.verdicts.map((v) => [v.criterionId, v]))
  let anyRequiredLeafFailed = false

  const evalNode = (node: QualityCriterionItem): { passed: boolean; score100: number; weight: number; required: boolean } => {
    if (!node.children || node.children.length === 0) {
      const v = verdictById.get(node.id)
      if (!v) return { passed: true, score100: 100, weight: node.weight, required: node.required }
      const d = v.evaluator === 'human' ? getDraft(item.index, v.criterionId) : null
      const passed = d
        ? computeSinglePassed(v.criterionId, d.score, d.winner, d.passed)
        : v.passed
      if (node.required && !passed) anyRequiredLeafFailed = true
      const score100 =
        d && v.judgeType === 'score' && typeof d.score === 'number' && node.maxScore > 0
          ? (d.score / node.maxScore) * 100
          : d
            ? passed
              ? 100
              : 0
            : v.score100
      return { passed, score100, weight: node.weight, required: node.required }
    }
    let wSum = 0
    let sSum = 0
    let allReqOk = true
    for (const child of node.children) {
      const sub = evalNode(child)
      const w = sub.weight > 0 ? sub.weight : 1
      wSum += w
      sSum += sub.score100 * w
      if (sub.required && !sub.passed) allReqOk = false
    }
    const groupScore = wSum > 0 ? sSum / wSum : 100
    return {
      passed: allReqOk && (!enableScoreThreshold || groupScore >= passThreshold),
      score100: groupScore,
      weight: node.weight,
      required: node.required,
    }
  }

  let rootWSum = 0
  let rootSSum = 0
  let rootReqOk = true
  for (const top of tree) {
    const res = evalNode(top)
    const w = res.weight > 0 ? res.weight : 1
    rootWSum += w
    rootSSum += res.score100 * w
    if (res.required && !res.passed) rootReqOk = false
  }
  if (anyRequiredLeafFailed || !rootReqOk) return false
  if (!enableScoreThreshold) return true
  return rootWSum > 0 ? rootSSum / rootWSum >= passThreshold : true
}

const passedItemCount = computed(() => items.value.filter((it) => isItemDraftPassed(it)).length)

function sliderMarks(criterionId: string): Record<number, { label: string; style: Record<string, string> }> {
  const cDef = criteriaById.value.get(criterionId)
  if (!cDef) return {}
  return {
    [cDef.minScore]: {
      label: `及格 ${cDef.minScore}`,
      style: { color: '#f59e0b', fontSize: '9.5px', whiteSpace: 'nowrap' },
    },
  }
}

function resolveMediaSrc(url?: string): string {
  if (!url) return ''
  if (/^(https?:|data:|blob:)/i.test(url)) return url
  const root = (props.baseUrl ?? '').replace(/\/+$/, '')
  if (url.startsWith('/api/')) return root ? `${root}${url}` : url
  return `${root}/api/media/file?path=${encodeURIComponent(url)}`
}

function onScoreChange(itemIndex: number, criterionId: string, val: number | null) {
  const d = getDraft(itemIndex, criterionId)
  const cDef = criteriaById.value.get(criterionId)
  if (!d || !cDef) return
  const num = Math.max(0, Math.min(cDef.maxScore, Number(val ?? 0)))
  d.score = num
  d.passed = num >= cDef.minScore
  d.winner = d.passed ? 'pass' : 'fail'
}

function onChoiceSelect(itemIndex: number, criterionId: string, key: string) {
  const d = getDraft(itemIndex, criterionId)
  const cDef = criteriaById.value.get(criterionId)
  if (!d || !cDef) return
  d.winner = key
  const passSet = new Set(
    cDef.passOptions?.length ? cDef.passOptions : cDef.options.slice(0, 1).map((o) => o.key),
  )
  d.passed = passSet.has(key)
}

function handleSubmit() {
  const total = items.value.length
  const passCnt = passedItemCount.value
  const decisions: QualityJudgeHumanDecision[] = items.value.map((item) => ({
    index: item.index,
    criteriaDecisions: item.verdicts
      .filter((v) => v.evaluator === 'human')
      .map((v) => {
        const d = getDraft(item.index, v.criterionId)
        if (!d) {
          return {
            criterionId: v.criterionId,
            passed: v.passed,
            score: v.score,
            winner: v.winner,
            reason: v.reason,
          }
        }
        const syncedPassed = computeSinglePassed(v.criterionId, d.score, d.winner, d.passed)
        return {
          ...d,
          passed: syncedPassed,
          winner: v.judgeType === 'choice' ? d.winner : syncedPassed ? 'pass' : 'fail',
        }
      }),
  }))

  submittedSummary.value =
    total === 1
      ? passCnt === 1
        ? '已提交：通过'
        : '已提交：未通过'
      : `已提交：通过 ${passCnt}/${total} 条`
  emit('submit', decisions)
}
</script>

<template>
  <!-- 组件内嵌人工评分面板（零弹窗，直接在节点内完成单条或批量逐条评分） -->
  <div class="flex shrink-0 flex-col gap-2 rounded-xl bg-amber-500/12 p-2.5" @wheel.stop>
    <!-- 顶部标题 + 预计通过 + 批量翻页 -->
    <div class="flex items-center justify-between gap-1.5">
      <div class="flex min-w-0 items-center gap-1.5">
        <span class="flex size-5 shrink-0 items-center justify-center rounded-md bg-amber-500/20 text-amber-300">
          <UserCheck :size="12" />
        </span>
        <span class="truncate text-[11.5px] font-semibold text-amber-200">
          等待人工评分
        </span>
        <span class="shrink-0 rounded bg-accent/20 px-1.5 py-0.5 text-[10px] font-medium text-accent-hi">
          通过 {{ passedItemCount }}/{{ items.length }}
        </span>
      </div>

      <!-- 批量条目快捷翻页 -->
      <div v-if="items.length > 1" class="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          class="flex size-6 items-center justify-center rounded-md text-ui-300 transition hover:bg-[var(--overlay-hover)] disabled:opacity-35"
          :disabled="activeIdx <= 0"
          @click="activeIdx -= 1"
        >
          <ChevronLeft :size="13" />
        </button>
        <span class="mono px-1 text-[10.5px] text-ui-200">
          {{ activeIdx + 1 }}/{{ items.length }}
        </span>
        <button
          type="button"
          class="flex size-6 items-center justify-center rounded-md text-ui-300 transition hover:bg-[var(--overlay-hover)] disabled:opacity-35"
          :disabled="activeIdx >= items.length - 1"
          @click="activeIdx += 1"
        >
          <ChevronRight :size="13" />
        </button>
      </div>
    </div>

    <!-- 提交成功收尾提示 -->
    <div
      v-if="submittedSummary"
      class="flex items-center justify-center gap-1.5 rounded-lg bg-success/15 py-2 text-[11.5px] font-medium text-success"
    >
      <span class="flex items-center justify-center"><CheckCircle2 :size="14" /></span>
      <span>{{ submittedSummary }}，正在继续执行…</span>
    </div>

    <template v-else-if="currentItem">
      <!-- 紧凑待审内容预览 -->
      <div class="rounded-lg bg-black/20 p-2">
        <div class="mb-1 flex items-center justify-between gap-1.5">
          <span class="truncate text-[11px] font-medium text-ui-100">
            {{ currentItem.preview.title || `待审条目 #${activeIdx + 1}` }}
          </span>
          <span
            class="flex size-4 shrink-0 items-center justify-center rounded-full"
            :class="isItemDraftPassed(currentItem) ? 'bg-success/20 text-success' : 'bg-danger/20 text-danger'"
          >
            <Check v-if="isItemDraftPassed(currentItem)" :size="10" />
            <X v-else :size="10" />
          </span>
        </div>

        <div v-if="currentItem.preview.mediaUrl" class="mb-1.5 overflow-hidden rounded-md bg-black/30">
          <img
            v-if="currentItem.preview.mediaType === 'image'"
            :src="resolveMediaSrc(currentItem.preview.mediaUrl)"
            class="max-h-[140px] w-full object-contain"
            alt="待审图片"
          />
          <video
            v-else-if="currentItem.preview.mediaType === 'video'"
            :src="resolveMediaSrc(currentItem.preview.mediaUrl)"
            controls
            class="max-h-[140px] w-full"
          />
          <audio
            v-else-if="currentItem.preview.mediaType === 'audio'"
            :src="resolveMediaSrc(currentItem.preview.mediaUrl)"
            controls
            class="w-full p-1"
          />
        </div>

        <div class="max-h-[72px] overflow-y-auto whitespace-pre-wrap break-words text-[10.5px] leading-relaxed text-ui-300">
          {{ currentItem.preview.description || currentItem.preview.textSnippet }}
        </div>
      </div>

      <!-- 自动项折叠摘要 -->
      <div v-if="autoVerdicts.length > 0" class="rounded-lg bg-black/15 px-2 py-1">
        <button
          type="button"
          class="flex w-full items-center justify-between text-[10px] text-ui-300"
          @click="autoExpanded = !autoExpanded"
        >
          <span>自动项已通过 {{ autoPassedCount }}/{{ autoVerdicts.length }}</span>
          <span
            class="flex items-center justify-center transition-transform"
            :class="autoExpanded ? 'rotate-180' : ''"
          >
            <ChevronDown :size="11" />
          </span>
        </button>
        <div v-if="autoExpanded" class="mt-1 flex flex-col gap-1">
          <div
            v-for="v in autoVerdicts"
            :key="v.criterionId"
            class="flex items-center justify-between gap-1.5 text-[10px]"
          >
            <span class="flex min-w-0 items-center gap-1 truncate text-ui-300">
              <Code2 v-if="v.evaluator === 'python'" :size="10" class="shrink-0 text-sky-300" />
              <Sparkles v-else-if="v.evaluator === 'jev'" :size="10" class="shrink-0 text-teal-300" />
              <Bot v-else :size="10" class="shrink-0 text-violet-300" />
              <span class="truncate">{{ v.pathLabel || v.label }}</span>
            </span>
            <span :class="v.passed ? 'text-success' : 'text-danger'">
              {{ v.judgeType === 'choice' ? v.winner : `${v.score ?? v.score100}分` }}
            </span>
          </div>
        </div>
      </div>

      <!-- 待人工评分项（组件内直接打分/选选项） -->
      <div class="flex max-h-[240px] flex-col gap-1.5 overflow-y-auto">
        <div
          v-for="v in humanVerdicts"
          :key="v.criterionId"
          class="flex shrink-0 flex-col gap-1.5 rounded-lg bg-black/20 p-2"
        >
          <div class="flex items-center justify-between gap-1.5">
            <span class="truncate text-[11px] font-medium text-ui-100">{{ v.pathLabel || v.label }}</span>
            <span
              v-if="getDraft(currentItem.index, v.criterionId)"
              class="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-medium"
              :class="
                getDraft(currentItem.index, v.criterionId)!.passed
                  ? 'bg-success/20 text-success'
                  : 'bg-danger/20 text-danger'
              "
            >
              {{ getDraft(currentItem.index, v.criterionId)!.passed ? '通过' : '未通过' }}
            </span>
          </div>

          <div v-if="v.preReview" class="text-[10px] text-amber-200/85">
            AI 预审：{{ v.judgeType === 'choice' ? v.preReview.winner : `${v.preReview.score ?? '-'}分` }}
            <span v-if="v.preReview.reason" class="text-ui-400"> · {{ v.preReview.reason }}</span>
          </div>

          <template v-if="getDraft(currentItem.index, v.criterionId)">
            <!-- 打分项 -->
            <template v-if="v.judgeType === 'score'">
              <div class="flex items-center gap-2 pb-1.5">
                <a-slider
                  :value="getDraft(currentItem.index, v.criterionId)!.score ?? 0"
                  :min="0"
                  :max="criteriaById.get(v.criterionId)?.maxScore ?? 5"
                  :step="(criteriaById.get(v.criterionId)?.maxScore ?? 5) <= 10 ? 0.5 : 1"
                  :marks="sliderMarks(v.criterionId)"
                  class="flex-1"
                  @update:value="(val: number) => onScoreChange(currentItem!.index, v.criterionId, val)"
                />
                <a-input-number
                  :value="getDraft(currentItem.index, v.criterionId)!.score"
                  :min="0"
                  :max="criteriaById.get(v.criterionId)?.maxScore ?? 5"
                  :step="0.5"
                  size="small"
                  class="w-[56px]"
                  @update:value="(val: number | null) => onScoreChange(currentItem!.index, v.criterionId, val)"
                />
              </div>
              <div class="flex items-center gap-1">
                <a-button
                  size="small"
                  @click="onScoreChange(currentItem!.index, v.criterionId, criteriaById.get(v.criterionId)?.minScore ?? 3.5)"
                >
                  给及格分
                </a-button>
                <a-button
                  size="small"
                  @click="onScoreChange(currentItem!.index, v.criterionId, 0)"
                >
                  0分
                </a-button>
                <a-input
                  v-model:value="getDraft(currentItem.index, v.criterionId)!.reason"
                  size="small"
                  placeholder="备注（可选）"
                  class="min-w-0 flex-1"
                />
              </div>
            </template>

            <!-- 选项项 -->
            <template v-else>
              <div class="flex flex-wrap gap-1">
                <a-button
                  v-for="opt in criteriaById.get(v.criterionId)?.options ?? []"
                  :key="opt.key"
                  size="small"
                  :type="getDraft(currentItem.index, v.criterionId)!.winner === opt.key ? 'primary' : 'default'"
                  @click="onChoiceSelect(currentItem.index, v.criterionId, opt.key)"
                >
                  {{ opt.key }}
                </a-button>
              </div>
              <a-input
                v-model:value="getDraft(currentItem.index, v.criterionId)!.reason"
                size="small"
                placeholder="备注（可选）"
              />
            </template>
          </template>
        </div>
      </div>

      <!-- 底部操作栏 -->
      <div class="flex items-center justify-between gap-1.5 pt-0.5">
        <a-popconfirm
          title="确定放弃当前修改并恢复为 AI 预审值？"
          ok-text="恢复"
          cancel-text="取消"
          @confirm="initDrafts(payload)"
        >
          <a-button size="small">恢复预审</a-button>
        </a-popconfirm>
        <a-button
          size="small"
          type="primary"
          class="flex-1"
          :loading="submitting"
          @click="handleSubmit"
        >
          提交评分并继续
        </a-button>
      </div>
    </template>
  </div>
</template>
