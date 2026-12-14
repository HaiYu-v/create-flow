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

export interface ReviewCriterionVerdict {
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
  pendingHuman?: boolean
}

export interface ReviewItemRecord {
  index: number
  raw: unknown
  preview: {
    title?: string
    description?: string
    mediaUrl?: string
    mediaType: 'image' | 'video' | 'audio' | 'text'
    textSnippet: string
  }
  verdicts: ReviewCriterionVerdict[]
  passed: boolean
  score100: number
  winner: string
  reason?: string
}

export interface ReviewPayloadData {
  runId: string
  stepId: string
  title: string
  batch: boolean
  passThreshold: number
  topK: number
  criteria: QualityCriterionItem[]
  items: ReviewItemRecord[]
}

const props = defineProps<{
  open: boolean
  payload: ReviewPayloadData | null
  submitting?: boolean
  baseUrl?: string
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  submit: [decisions: QualityJudgeHumanDecision[]]
}>()

const activeIdx = ref(0)
const autoExpanded = ref(false)
const submittedSummary = ref<string | null>(null)
/** key = `${itemIndex}::${criterionId}` */
const draftMap = ref<Record<string, QualityJudgeCriterionDecision>>({})

function draftKey(itemIndex: number, criterionId: string): string {
  return `${itemIndex}::${criterionId}`
}

const criteriaById = computed(() => {
  const m = new Map<string, QualityCriterionItem>()
  for (const row of collectLeafCriteria(props.payload?.criteria ?? [])) {
    m.set(row.item.id, row.item)
  }
  return m
})

function computeSingleCriterionPassed(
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

function initDrafts(payload: ReviewPayloadData | null) {
  submittedSummary.value = null
  if (!payload) {
    draftMap.value = {}
    activeIdx.value = 0
    return
  }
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
  () => [props.open, props.payload] as const,
  ([isOpen, payload]) => {
    if (isOpen && payload) initDrafts(payload)
  },
  { immediate: true },
)

const items = computed(() => props.payload?.items ?? [])
const currentItem = computed(() => items.value[activeIdx.value] ?? null)

const autoVerdicts = computed(() =>
  (currentItem.value?.verdicts ?? []).filter((v) => v.evaluator !== 'human'),
)

const autoPassedCount = computed(() =>
  autoVerdicts.value.filter((v) => v.passed).length,
)

const humanVerdicts = computed(() =>
  (currentItem.value?.verdicts ?? []).filter((v) => v.evaluator === 'human'),
)

function getDraft(itemIndex: number, criterionId: string): QualityJudgeCriterionDecision | null {
  return draftMap.value[draftKey(itemIndex, criterionId)] ?? null
}

/** 树形自底向上单一数据源判定（与后端 aggregateTreeRecord 严格一致） */
function isItemDraftPassed(item: ReviewItemRecord): boolean {
  const passThreshold = props.payload?.passThreshold ?? 70
  const tree = props.payload?.criteria ?? []
  const verdictById = new Map(item.verdicts.map((v) => [v.criterionId, v]))

  const evalNode = (node: QualityCriterionItem): { passed: boolean; score100: number; weight: number; required: boolean } => {
    if (!node.children || node.children.length === 0) {
      const v = verdictById.get(node.id)
      if (!v) return { passed: true, score100: 100, weight: node.weight, required: node.required }
      const d = v.evaluator === 'human' ? getDraft(item.index, v.criterionId) : null
      const passed = d
        ? computeSingleCriterionPassed(v.criterionId, d.score, d.winner, d.passed)
        : v.passed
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
      passed: allReqOk && groupScore >= passThreshold,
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
  return rootWSum > 0 ? rootReqOk && rootSSum / rootWSum >= passThreshold : true
}

const passedItemCount = computed(() =>
  items.value.filter((item) => isItemDraftPassed(item)).length,
)

function sliderMarks(criterionId: string): Record<number, { label: string; style: Record<string, string> }> {
  const cDef = criteriaById.value.get(criterionId)
  if (!cDef) return {}
  return {
    [cDef.minScore]: {
      label: `及格 ${cDef.minScore}`,
      style: { color: '#f59e0b', fontSize: '10px', whiteSpace: 'nowrap' },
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

/** 打分项唯一数据源：修改分数时同步派生 passed 与 winner */
function onScoreChange(itemIndex: number, criterionId: string, val: number | null) {
  const d = getDraft(itemIndex, criterionId)
  const cDef = criteriaById.value.get(criterionId)
  if (!d || !cDef) return
  const num = Math.max(0, Math.min(cDef.maxScore, Number(val ?? 0)))
  d.score = num
  d.passed = num >= cDef.minScore
  d.winner = d.passed ? 'pass' : 'fail'
}

/** 选项项唯一数据源：选择选项时同步派生 passed */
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
  if (!props.payload || submittedSummary.value) return
  const total = props.payload.items.length
  const passCnt = passedItemCount.value
  const decisions: QualityJudgeHumanDecision[] = props.payload.items.map((item) => ({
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
        const syncedPassed = computeSingleCriterionPassed(v.criterionId, d.score, d.winner, d.passed)
        return {
          ...d,
          passed: syncedPassed,
          winner: v.judgeType === 'choice' ? d.winner : syncedPassed ? 'pass' : 'fail',
        }
      }),
  }))

  emit('submit', decisions)

  // 峰终收尾确认：短暂展示最终分流结果再关闭弹窗
  const routeHint =
    total === 1
      ? passCnt === 1
        ? '走「通过」分支'
        : '走「未通过」分支'
      : `通过 ${passCnt}/${total} 条，按结果分流`
  submittedSummary.value = `已提交审核：${routeHint}`
  setTimeout(() => {
    submittedSummary.value = null
    emit('update:open', false)
  }, 950)
}
</script>

<template>
  <a-modal
    :open="open"
    :width="items.length > 1 ? 880 : 640"
    :mask-closable="false"
    :footer="null"
    destroy-on-close
    @cancel="emit('update:open', false)"
  >
    <template #title>
      <!-- 弹窗标题：人工审阅进度 -->
      <div class="flex items-center gap-2">
        <span class="flex size-6 items-center justify-center rounded-lg bg-amber-500/20 text-amber-300">
          <UserCheck :size="14" />
        </span>
        <span class="text-[14px] font-semibold">
          人工质量审核 · {{ payload?.title || '质量判断' }}
        </span>
        <a-tag color="blue" class="rounded-md">
          预计通过 {{ passedItemCount }} / {{ items.length }}
        </a-tag>
        <span class="text-[11px] font-normal text-ui-400">
          规则：必过项全过 + 综合 ≥ {{ payload?.passThreshold ?? 70 }}%
        </span>
      </div>
    </template>

    <!-- 峰终收尾确认态 -->
    <div
      v-if="submittedSummary"
      class="flex flex-col items-center justify-center gap-2 py-12 text-center"
    >
      <span class="flex size-12 items-center justify-center rounded-full bg-success/20 text-success">
        <CheckCircle2 :size="26" />
      </span>
      <div class="text-[15px] font-semibold text-ui-100">{{ submittedSummary }}</div>
      <div class="text-[12px] text-ui-400">正在继续执行后续流程…</div>
    </div>

    <div v-else-if="payload && currentItem" class="mt-2 flex flex-col gap-3">
      <div class="flex min-h-[380px] max-h-[64vh] gap-3">
        <!-- 左侧：批量条目导航 -->
        <div
          v-if="items.length > 1"
          class="flex w-[200px] shrink-0 flex-col gap-1 overflow-y-auto rounded-xl bg-[var(--overlay-soft)] p-2"
        >
          <button
            v-for="(item, i) in items"
            :key="item.index"
            type="button"
            class="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition"
            :class="
              i === activeIdx
                ? 'bg-accent/20 text-ui-100'
                : 'text-ui-300 hover:bg-[var(--overlay-hover)]'
            "
            @click="activeIdx = i"
          >
            <span class="min-w-0 flex-1 truncate text-[12px] font-medium">
              #{{ i + 1 }} {{ item.preview.title || item.preview.textSnippet.slice(0, 16) || '条目' }}
            </span>
            <span
              class="flex size-5 shrink-0 items-center justify-center rounded-full"
              :class="
                isItemDraftPassed(item)
                  ? 'bg-success/20 text-success'
                  : 'bg-danger/20 text-danger'
              "
            >
              <Check v-if="isItemDraftPassed(item)" :size="11" />
              <X v-else :size="11" />
            </span>
          </button>
        </div>

        <!-- 右侧：内容预览 + 折叠自动项 + 人工待审项 -->
        <div class="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
          <!-- 待审内容预览 -->
          <div class="rounded-xl bg-[var(--overlay-soft)] p-3">
            <div v-if="currentItem.preview.title" class="mb-1.5 text-[13px] font-medium text-ui-100">
              {{ currentItem.preview.title }}
            </div>
            <div v-if="currentItem.preview.mediaUrl" class="mb-2 overflow-hidden rounded-lg bg-black/20">
              <img
                v-if="currentItem.preview.mediaType === 'image'"
                :src="resolveMediaSrc(currentItem.preview.mediaUrl)"
                class="max-h-[210px] w-full object-contain"
                alt="待审图片"
              />
              <video
                v-else-if="currentItem.preview.mediaType === 'video'"
                :src="resolveMediaSrc(currentItem.preview.mediaUrl)"
                controls
                class="max-h-[210px] w-full"
              />
              <audio
                v-else-if="currentItem.preview.mediaType === 'audio'"
                :src="resolveMediaSrc(currentItem.preview.mediaUrl)"
                controls
                class="w-full p-2"
              />
            </div>
            <div class="max-h-[120px] overflow-y-auto whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ui-200">
              {{ currentItem.preview.description || currentItem.preview.textSnippet }}
            </div>
          </div>

          <!-- 自动评分项结果（默认折叠为单行摘要，减少批量审阅视线干扰） -->
          <div v-if="autoVerdicts.length > 0" class="rounded-xl bg-[var(--overlay-soft)] px-3 py-2">
            <button
              type="button"
              class="flex w-full items-center justify-between gap-2 text-[11.5px] text-ui-300"
              @click="autoExpanded = !autoExpanded"
            >
              <span>
                自动评分项：已通过
                <strong :class="autoPassedCount === autoVerdicts.length ? 'text-success' : 'text-amber-300'">
                  {{ autoPassedCount }}/{{ autoVerdicts.length }}
                </strong>
              </span>
              <span class="flex items-center gap-1 text-[11px] text-ui-400">
                <span>{{ autoExpanded ? '收起' : '查看明细' }}</span>
                <span
                  class="flex items-center justify-center transition-transform"
                  :class="autoExpanded ? 'rotate-180' : ''"
                >
                  <ChevronDown :size="12" />
                </span>
              </span>
            </button>

            <div v-if="autoExpanded" class="mt-2 flex flex-col gap-1.5">
              <div
                v-for="v in autoVerdicts"
                :key="v.criterionId"
                class="flex items-start justify-between gap-2 rounded-lg bg-[var(--overlay-hover)] px-2.5 py-1.5 text-[11.5px]"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="flex items-center justify-center text-ui-400">
                      <Code2 v-if="v.evaluator === 'python'" :size="11" />
                      <Sparkles v-else-if="v.evaluator === 'jev'" :size="11" />
                      <Bot v-else :size="11" />
                    </span>
                    <span class="font-medium text-ui-100">{{ v.pathLabel || v.label }}</span>
                  </div>
                  <div v-if="v.reason" class="mt-0.5 text-[11px] text-ui-400">{{ v.reason }}</div>
                </div>
                <span
                  class="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                  :class="v.passed ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'"
                >
                  <template v-if="v.judgeType === 'choice'">{{ v.winner }}</template>
                  <template v-else>{{ v.score ?? v.score100 }}分</template>
                </span>
              </div>
            </div>
          </div>

          <!-- 待人工判断的评分项（单一数据源，无双轨冲突） -->
          <div class="flex flex-col gap-2">
            <div
              v-for="v in humanVerdicts"
              :key="v.criterionId"
              class="flex flex-col gap-2.5 rounded-xl bg-amber-500/10 p-3"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span class="text-[12.5px] font-medium text-ui-100">{{ v.pathLabel || v.label }}</span>
                  <span v-if="v.required" class="rounded bg-danger/15 px-1.5 py-0.5 text-[10px] text-danger">
                    必过
                  </span>
                </div>
                <span
                  v-if="getDraft(currentItem.index, v.criterionId)"
                  class="rounded-md px-2 py-0.5 text-[11px] font-medium"
                  :class="
                    getDraft(currentItem.index, v.criterionId)!.passed
                      ? 'bg-success/20 text-success'
                      : 'bg-danger/20 text-danger'
                  "
                >
                  {{ getDraft(currentItem.index, v.criterionId)!.passed ? '已达标（通过）' : '未达标（未通过）' }}
                </span>
              </div>

              <div v-if="v.preReview" class="text-[11px] text-amber-200/90">
                AI 预审：{{ v.judgeType === 'choice' ? v.preReview.winner : `${v.preReview.score ?? '-'}分` }}
                <span v-if="v.preReview.reason" class="text-ui-300"> · {{ v.preReview.reason }}</span>
              </div>

              <template v-if="getDraft(currentItem.index, v.criterionId)">
                <!-- 打分项：滑杆带及格线刻度 + 反写分数的快捷按钮 -->
                <template v-if="v.judgeType === 'score'">
                  <div class="flex items-center gap-3 pb-2">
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
                      class="w-[68px]"
                      @update:value="(val: number | null) => onScoreChange(currentItem!.index, v.criterionId, val)"
                    />
                    <span class="text-[11px] text-ui-400">
                      / {{ criteriaById.get(v.criterionId)?.maxScore ?? 5 }}
                    </span>
                  </div>

                  <div class="flex items-center gap-2">
                    <a-button
                      size="small"
                      @click="onScoreChange(currentItem!.index, v.criterionId, criteriaById.get(v.criterionId)?.minScore ?? 3.5)"
                    >
                      给及格分 ({{ criteriaById.get(v.criterionId)?.minScore ?? 3.5 }})
                    </a-button>
                    <a-button
                      size="small"
                      @click="onScoreChange(currentItem!.index, v.criterionId, 0)"
                    >
                      给 0 分
                    </a-button>
                    <a-input
                      v-model:value="getDraft(currentItem.index, v.criterionId)!.reason"
                      size="small"
                      placeholder="审核备注（可选）"
                      class="flex-1"
                    />
                  </div>
                </template>

                <!-- 选项项：选择即决定通过与否 -->
                <template v-else>
                  <div class="flex flex-wrap gap-1.5">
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
                    placeholder="审核备注（可选）"
                  />
                </template>
              </template>
            </div>
          </div>
        </div>
      </div>

      <!-- 底部操作栏（恢复预审值加确认防误触） -->
      <div class="flex items-center justify-between gap-2 pt-1">
        <div class="flex items-center gap-1.5">
          <a-popconfirm
            title="确定丢弃所有条目的修改并恢复为 AI 预审值？"
            ok-text="确定恢复"
            cancel-text="取消"
            @confirm="initDrafts(payload)"
          >
            <a-button size="small">恢复 AI 预审值</a-button>
          </a-popconfirm>
          <template v-if="items.length > 1">
            <a-button size="small" :disabled="activeIdx <= 0" @click="activeIdx -= 1">
              <span class="flex items-center justify-center"><ChevronLeft :size="13" /></span>
            </a-button>
            <span class="px-1 text-[11px] text-ui-400">{{ activeIdx + 1 }}/{{ items.length }}</span>
            <a-button size="small" :disabled="activeIdx >= items.length - 1" @click="activeIdx += 1">
              <span class="flex items-center justify-center"><ChevronRight :size="13" /></span>
            </a-button>
          </template>
        </div>

        <div class="flex items-center gap-2">
          <a-button size="small" @click="emit('update:open', false)">稍后处理</a-button>
          <a-button
            size="small"
            type="primary"
            :loading="submitting"
            @click="handleSubmit"
          >
            提交审核并继续
          </a-button>
        </div>
      </div>
    </div>
  </a-modal>
</template>
