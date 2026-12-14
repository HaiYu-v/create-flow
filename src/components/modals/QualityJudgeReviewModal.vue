<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  UserCheck,
  X,
} from '@lucide/vue'
import type { QualityJudgeHumanDecision } from '@/services/workflowApi'

export interface ReviewDimensionItem {
  key: string
  label: string
  type: 'noul' | 'choice' | 'score'
  weight: number
  required: boolean
  passed: boolean
  winner: string
  score100: number
  expectedScore?: number
  maxScore?: number
}

export interface ReviewStageVerdict {
  stage: 'python' | 'agent' | 'jev' | 'human'
  passed: boolean
  score?: number
  maxScore?: number
  score100?: number
  winner: string
  reason?: string
  dimensions?: ReviewDimensionItem[]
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
  pythonVerdict?: ReviewStageVerdict
  aiVerdict?: ReviewStageVerdict
  finalVerdict: ReviewStageVerdict
}

export interface ReviewPayloadData {
  runId: string
  stepId: string
  title: string
  batch: boolean
  rule: {
    mode: 'score' | 'choice' | 'multi'
    instructions: string
    maxScore: number
    minScore: number
    threshold: number
    topK: number
    levels: string[]
    criteria: Array<{ key: string; description: string }>
    questions: Array<{ key: string; label?: string; type: string; instructions: string }>
  }
  stages: {
    python: boolean
    ai: boolean
    aiEngine: 'agent' | 'jev'
    human: boolean
    humanAiPreReview: boolean
  }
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
const draftMap = ref<Record<number, QualityJudgeHumanDecision>>({})

function initDrafts(payload: ReviewPayloadData | null) {
  if (!payload) {
    draftMap.value = {}
    activeIdx.value = 0
    return
  }
  const next: Record<number, QualityJudgeHumanDecision> = {}
  for (const item of payload.items) {
    const fv = item.finalVerdict
    next[item.index] = {
      index: item.index,
      passed: fv.passed,
      score:
        fv.score ??
        (payload.rule.mode === 'score'
          ? fv.passed
            ? payload.rule.minScore
            : Math.max(0, payload.rule.minScore - 1)
          : fv.score100 ?? (fv.passed ? 100 : 0)),
      winner: fv.winner,
      reason: fv.reason ?? '',
      dimensions: fv.dimensions ? fv.dimensions.map((d) => ({ ...d })) : undefined,
    }
  }
  draftMap.value = next
  activeIdx.value = 0
}

watch(
  () => [props.open, props.payload] as const,
  ([isOpen, payload]) => {
    if (isOpen && payload) {
      initDrafts(payload)
    }
  },
  { immediate: true },
)

const items = computed(() => props.payload?.items ?? [])
const currentItem = computed(() => items.value[activeIdx.value] ?? null)
const currentDraft = computed(() =>
  currentItem.value ? draftMap.value[currentItem.value.index] ?? null : null,
)
const rule = computed(() => props.payload?.rule ?? null)

const passedCount = computed(() =>
  Object.values(draftMap.value).filter((d) => d.passed).length,
)

function resolveMediaSrc(url?: string): string {
  if (!url) return ''
  if (/^(https?:|data:|blob:)/i.test(url)) return url
  if (url.startsWith('/api/')) {
    const root = (props.baseUrl ?? '').replace(/\/+$/, '')
    return root ? `${root}${url}` : url
  }
  const root = (props.baseUrl ?? '').replace(/\/+$/, '')
  return `${root}/api/media/file?path=${encodeURIComponent(url)}`
}

function onScoreChange(val: number | null) {
  if (!currentDraft.value || !rule.value) return
  const num = Number(val ?? 0)
  currentDraft.value.score = num
  if (rule.value.mode === 'score') {
    currentDraft.value.passed = num >= rule.value.minScore
    currentDraft.value.winner = currentDraft.value.passed ? 'pass' : 'fail'
  }
}

function onSelectChoice(key: string) {
  if (!currentDraft.value || !rule.value) return
  currentDraft.value.winner = key
  const firstKey = rule.value.criteria[0]?.key
  currentDraft.value.passed = firstKey ? key === firstKey : true
}

function togglePassed(val: boolean) {
  if (!currentDraft.value) return
  currentDraft.value.passed = val
  if (rule.value?.mode !== 'choice') {
    currentDraft.value.winner = val ? 'pass' : 'fail'
  }
}

function adoptAllPreReviews() {
  initDrafts(props.payload)
}

function handleSubmit() {
  if (!props.payload) return
  const decisions = props.payload.items.map(
    (item) =>
      draftMap.value[item.index] ?? {
        index: item.index,
        passed: item.finalVerdict.passed,
        score: item.finalVerdict.score,
        winner: item.finalVerdict.winner,
        reason: item.finalVerdict.reason,
      },
  )
  emit('submit', decisions)
}
</script>

<template>
  <a-modal
    :open="open"
    :width="items.length > 1 ? 860 : 620"
    :mask-closable="false"
    :footer="null"
    destroy-on-close
    @cancel="emit('update:open', false)"
  >
    <template #title>
      <!-- 弹窗标题：节点名与审核进度 -->
      <div class="flex items-center gap-2">
        <span class="flex size-6 items-center justify-center rounded-lg bg-warn/15 text-warn">
          <UserCheck :size="14" />
        </span>
        <span class="text-[14px] font-semibold">
          人工质量审核 · {{ payload?.title || '质量判断' }}
        </span>
        <a-tag color="blue" class="rounded-md">
          通过 {{ passedCount }} / {{ items.length }}
        </a-tag>
      </div>
    </template>

    <div v-if="payload && currentItem && currentDraft && rule" class="mt-2 flex flex-col gap-3">
      <div class="flex min-h-[380px] max-h-[62vh] gap-3">
        <!-- 左侧：批量条目逐条导航 -->
        <div
          v-if="items.length > 1"
          class="flex w-[210px] shrink-0 flex-col gap-1 overflow-y-auto rounded-xl bg-[var(--overlay-soft)] p-2"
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
            <div class="min-w-0 flex-1">
              <div class="truncate text-[12px] font-medium">
                #{{ i + 1 }} {{ item.preview.title || item.preview.textSnippet.slice(0, 18) || '条目' }}
              </div>
              <div class="truncate text-[10px] text-ui-400">
                <template v-if="rule.mode === 'choice'">
                  {{ draftMap[item.index]?.winner || '-' }}
                </template>
                <template v-else>
                  {{ draftMap[item.index]?.score ?? '-' }} 分
                </template>
              </div>
            </div>
            <span
              class="flex size-5 shrink-0 items-center justify-center rounded-full"
              :class="
                draftMap[item.index]?.passed
                  ? 'bg-success/20 text-success'
                  : 'bg-danger/20 text-danger'
              "
            >
              <Check v-if="draftMap[item.index]?.passed" :size="11" />
              <X v-else :size="11" />
            </span>
          </button>
        </div>

        <!-- 右侧：当前条目预览 + 预审参考 + 人工判定 -->
        <div class="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
          <!-- 待审内容预览区 -->
          <div class="rounded-xl bg-[var(--overlay-soft)] p-3">
            <div v-if="currentItem.preview.title" class="mb-1.5 text-[13px] font-medium text-ui-100">
              {{ currentItem.preview.title }}
            </div>

            <div v-if="currentItem.preview.mediaUrl" class="mb-2 overflow-hidden rounded-lg bg-black/20">
              <img
                v-if="currentItem.preview.mediaType === 'image'"
                :src="resolveMediaSrc(currentItem.preview.mediaUrl)"
                class="max-h-[220px] w-full object-contain"
                alt="待审图片"
              />
              <video
                v-else-if="currentItem.preview.mediaType === 'video'"
                :src="resolveMediaSrc(currentItem.preview.mediaUrl)"
                controls
                class="max-h-[220px] w-full"
              />
              <audio
                v-else-if="currentItem.preview.mediaType === 'audio'"
                :src="resolveMediaSrc(currentItem.preview.mediaUrl)"
                controls
                class="w-full p-2"
              />
            </div>

            <div class="max-h-[140px] overflow-y-auto whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ui-200">
              {{ currentItem.preview.description || currentItem.preview.textSnippet }}
            </div>
          </div>

          <!-- 前序阶段参考区（Python 脚本 / AI 预审） -->
          <div
            v-if="currentItem.pythonVerdict || currentItem.aiVerdict"
            class="flex flex-col gap-1.5 rounded-xl bg-[var(--overlay-soft)] p-3"
          >
            <div v-if="currentItem.pythonVerdict" class="flex items-start gap-2 text-[11.5px]">
              <span class="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded bg-sky-500/20 text-sky-400">
                <Code2 :size="11" />
              </span>
              <div class="min-w-0 flex-1">
                <span class="font-medium text-ui-200">Python 脚本初筛：</span>
                <span :class="currentItem.pythonVerdict.passed ? 'text-success' : 'text-danger'">
                  {{ currentItem.pythonVerdict.passed ? '通过' : '未通过' }}
                </span>
                <span v-if="currentItem.pythonVerdict.score !== undefined" class="ml-1 text-ui-300">
                  ({{ currentItem.pythonVerdict.score }}分)
                </span>
                <span v-if="currentItem.pythonVerdict.reason" class="ml-1.5 text-ui-400">
                  {{ currentItem.pythonVerdict.reason }}
                </span>
              </div>
            </div>

            <div v-if="currentItem.aiVerdict" class="flex items-start gap-2 text-[11.5px]">
              <span class="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded bg-violet-500/20 text-violet-400">
                <Bot :size="11" />
              </span>
              <div class="min-w-0 flex-1">
                <span class="font-medium text-ui-200">
                  {{ currentItem.aiVerdict.stage === 'jev' ? 'Jev 预审：' : 'AI 预审：' }}
                </span>
                <span :class="currentItem.aiVerdict.passed ? 'text-success' : 'text-danger'">
                  {{ rule.mode === 'choice' ? currentItem.aiVerdict.winner : currentItem.aiVerdict.passed ? '建议通过' : '建议淘汰' }}
                </span>
                <span
                  v-if="currentItem.aiVerdict.score !== undefined && currentItem.aiVerdict.maxScore"
                  class="ml-1 text-ui-300"
                >
                  ({{ currentItem.aiVerdict.score }}/{{ currentItem.aiVerdict.maxScore }})
                </span>
                <div v-if="currentItem.aiVerdict.reason" class="mt-0.5 text-ui-400">
                  {{ currentItem.aiVerdict.reason }}
                </div>
                <div
                  v-if="currentItem.aiVerdict.dimensions && currentItem.aiVerdict.dimensions.length > 0"
                  class="mt-1 flex flex-wrap gap-1"
                >
                  <span
                    v-for="dim in currentItem.aiVerdict.dimensions"
                    :key="dim.key"
                    class="rounded-md px-1.5 py-0.5 text-[10px]"
                    :class="dim.passed ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'"
                  >
                    {{ dim.label }}: {{ dim.score100 }}分
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- 人工最终判定表单 -->
          <div class="flex flex-col gap-2.5 rounded-xl bg-accent/10 p-3">
            <!-- 打分模式 -->
            <template v-if="rule.mode === 'score'">
              <div class="flex items-center gap-3">
                <span class="shrink-0 text-[12px] font-medium text-ui-200">人工打分</span>
                <a-slider
                  :value="currentDraft.score ?? 0"
                  :min="0"
                  :max="rule.maxScore"
                  :step="rule.maxScore <= 10 ? 0.5 : 1"
                  class="flex-1"
                  @update:value="(v: number) => onScoreChange(v)"
                />
                <a-input-number
                  :value="currentDraft.score"
                  :min="0"
                  :max="rule.maxScore"
                  :step="0.5"
                  size="small"
                  class="w-[74px]"
                  @update:value="(v: number | null) => onScoreChange(v)"
                />
                <span class="text-[11px] text-ui-400">/ {{ rule.maxScore }}</span>
              </div>
            </template>

            <!-- 选项模式 -->
            <template v-else-if="rule.mode === 'choice'">
              <div class="flex flex-wrap gap-1.5">
                <a-button
                  v-for="opt in rule.criteria"
                  :key="opt.key"
                  size="small"
                  :type="currentDraft.winner === opt.key ? 'primary' : 'default'"
                  @click="onSelectChoice(opt.key)"
                >
                  {{ opt.key }}
                </a-button>
              </div>
            </template>

            <!-- 通用通过/淘汰快捷切换 -->
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <a-button
                  size="small"
                  :type="currentDraft.passed ? 'primary' : 'default'"
                  @click="togglePassed(true)"
                >
                  <template #icon>
                    <span class="inline-flex items-center justify-center"><Check :size="12" /></span>
                  </template>
                  通过
                </a-button>
                <a-button
                  size="small"
                  danger
                  :type="!currentDraft.passed ? 'primary' : 'default'"
                  @click="togglePassed(false)"
                >
                  <template #icon>
                    <span class="inline-flex items-center justify-center"><X :size="12" /></span>
                  </template>
                  未通过
                </a-button>
              </div>

              <div v-if="items.length > 1" class="flex items-center gap-1">
                <a-button
                  size="small"
                  :disabled="activeIdx <= 0"
                  @click="activeIdx -= 1"
                >
                  <span class="flex items-center justify-center"><ChevronLeft :size="13" /></span>
                </a-button>
                <span class="px-1 text-[11px] text-ui-400">{{ activeIdx + 1 }}/{{ items.length }}</span>
                <a-button
                  size="small"
                  :disabled="activeIdx >= items.length - 1"
                  @click="activeIdx += 1"
                >
                  <span class="flex items-center justify-center"><ChevronRight :size="13" /></span>
                </a-button>
              </div>
            </div>

            <!-- 人工审核备注 -->
            <a-input
              v-model:value="currentDraft.reason"
              size="small"
              placeholder="补充审核理由（可选）"
            />
          </div>
        </div>
      </div>

      <!-- 底部操作栏 -->
      <div class="flex items-center justify-between gap-2 pt-1">
        <a-button size="small" @click="adoptAllPreReviews">
          恢复预审默认值
        </a-button>
        <div class="flex items-center gap-2">
          <a-button size="small" @click="emit('update:open', false)">
            稍后处理
          </a-button>
          <a-button
            size="small"
            type="primary"
            :loading="submitting"
            @click="handleSubmit"
          >
            提交审核并继续执行
          </a-button>
        </div>
      </div>
    </div>
  </a-modal>
</template>
