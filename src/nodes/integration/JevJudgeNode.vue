<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import { Layers, Plus, SlidersHorizontal, Trash2 } from '@lucide/vue'
import JevRuleModal, { type JevRuleDraft, type JevUiMode } from '@/components/modals/JevRuleModal.vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
import {
  createDefaultJevTemplates,
  useSettingsStore,
  type JevJudgeTemplate,
  type JevTemplateQuestion,
} from '@/stores/useSettingsStore'
import type { GraphNodeData } from '@/types/graph'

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
const { updateNodeInternals } = useVueFlow()

const MODE_OPTIONS = [
  { label: '打分', value: 'score' },
  { label: '选项', value: 'choice' },
  { label: '多维', value: 'multi' },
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

const editorOpen = ref(false)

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
  set: (val) => graph.updateWidget(props.id, 'mode', val),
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

const scoreMax = computed(() => Math.max(2, scoreLevels.value.length))

const minScore = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.minScore ?? 3.5)
    return Number.isFinite(n)
      ? Math.max(1, Math.min(scoreMax.value, n))
      : Math.min(3.5, scoreMax.value)
  },
  set: (val) =>
    graph.updateWidget(props.id, 'minScore', Math.max(1, Math.min(scoreMax.value, val))),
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

function updateChoice(idx: number, field: 'key' | 'description', val: string) {
  const next = choiceOptions.value.map((item, i) => (i === idx ? { ...item, [field]: val } : item))
  graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(next))
}

function addChoiceInline() {
  const next = [
    ...choiceOptions.value,
    { key: `选项${choiceOptions.value.length + 1}`, description: '' },
  ]
  graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(next))
}

function removeChoiceInline(idx: number) {
  if (choiceOptions.value.length <= 2) return
  const next = choiceOptions.value.filter((_, i) => i !== idx)
  graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(next))
}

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

function applyQuickScale(n: 3 | 5 | 10) {
  graph.updateWidget(props.id, 'levelsJson', JSON.stringify(SCORE_SCALES[n]))
  graph.updateWidget(props.id, 'minScore', n === 3 ? 2 : n === 5 ? 3.5 : 7)
}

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

const currentRuleDraft = computed<JevRuleDraft>(() => ({
  mode: mode.value,
  instructions: instructions.value,
  threshold: threshold.value,
  minScore: minScore.value,
  topK: topK.value,
  criteria: choiceOptions.value,
  levels: scoreLevels.value,
  questions: multiQuestions.value,
}))

function onSaveRuleDraft(next: JevRuleDraft, savedTemplateId?: string) {
  graph.updateWidget(props.id, 'mode', next.mode)
  graph.updateWidget(props.id, 'instructions', next.instructions)
  graph.updateWidget(props.id, 'threshold', next.threshold)
  graph.updateWidget(props.id, 'minScore', next.minScore)
  graph.updateWidget(props.id, 'topK', next.topK)
  graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(next.criteria))
  graph.updateWidget(props.id, 'levelsJson', JSON.stringify(next.levels))
  graph.updateWidget(props.id, 'questionsJson', JSON.stringify(next.questions))
  if (savedTemplateId) {
    graph.updateWidget(props.id, 'templateId', savedTemplateId)
  }
}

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
    <!-- 头部操作：一键套用模板 + 精细规则弹窗 -->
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
          <span class="max-w-[74px] truncate">{{ activeTemplate?.name ?? '模板' }}</span>
        </button>
        <template #overlay>
          <a-menu>
            <a-menu-item
              v-for="tpl in templates"
              :key="tpl.id"
              @click="applyTemplate(tpl)"
            >
              <div class="flex items-center justify-between gap-4">
                <span>{{ tpl.name }}</span>
                <span class="text-[10px] text-ui-500">
                  {{ tpl.mode === 'choice' ? '选项' : tpl.mode === 'multi' ? '多维' : '打分' }}
                </span>
              </div>
            </a-menu-item>
            <a-menu-item v-if="templates.length === 0" disabled>
              暂无模板（请在设置中添加）
            </a-menu-item>
          </a-menu>
        </template>
      </a-dropdown>

      <button
        type="button"
        class="nodrag nopan flex size-5 items-center justify-center rounded-md text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
        title="详细规则设置"
        @mousedown.stop
        @click.stop="editorOpen = true"
      >
        <SlidersHorizontal :size="11" />
      </button>
    </template>

    <!-- 右侧动态路由分支口 -->
    <template #ports-right>
      <div
        v-for="port in branchPorts"
        :key="port.id"
        class="relative flex h-[15px] items-center"
      >
        <span
          class="text-[10px] leading-none transition-colors"
          :class="isBranchHit(port.key) ? 'font-medium text-success' : 'text-ui-400'"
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

    <!-- 节点精简直观主体 -->
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 三模式切换：打分 / 选项 / 多维 -->
        <a-segmented
          v-model:value="mode"
          :options="MODE_OPTIONS"
          size="small"
          block
        />

        <!-- 模式一：打分 -->
        <template v-if="mode === 'score'">
          <a-textarea
            v-model:value="instructions"
            :auto-size="{ minRows: 2, maxRows: 3 }"
            size="small"
            placeholder="输入评分要求，例如：综合清晰度、构图与无水印程度打分"
          />

          <div class="flex items-center justify-between gap-1.5">
            <div class="flex items-center gap-0.5 rounded-lg bg-[var(--overlay-faint)] p-0.5">
              <button
                v-for="n in ([3, 5, 10] as const)"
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
                {{ n }}分
              </button>
            </div>
            <button
              type="button"
              class="text-[10.5px] text-ui-400 transition-colors hover:text-accent-hi"
              @click="editorOpen = true"
            >
              分档标准…
            </button>
          </div>

          <div class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2.5 py-1.5">
            <span class="shrink-0 text-[10.5px] text-ui-400">及格</span>
            <a-slider v-model:value="minScore" :min="1" :max="scoreMax" :step="0.1" class="my-0 flex-1" />
            <span class="mono w-10 shrink-0 text-right text-[11px] font-medium text-ui-100">
              {{ minScore.toFixed(1) }}/{{ scoreMax }}
            </span>
          </div>
        </template>

        <!-- 模式二：选项 -->
        <template v-else-if="mode === 'choice'">
          <a-textarea
            v-model:value="instructions"
            :auto-size="{ minRows: 1, maxRows: 3 }"
            size="small"
            placeholder="输入分类问题（2 个选项即为是非判断）"
          />

          <div class="flex flex-col gap-1">
            <div
              v-for="(opt, idx) in choiceOptions"
              :key="idx"
              class="group/opt flex items-center gap-1"
            >
              <a-input
                :value="opt.key"
                size="small"
                class="w-20 shrink-0"
                placeholder="选项"
                @update:value="(v: string) => updateChoice(idx, 'key', v)"
              />
              <a-input
                :value="opt.description"
                size="small"
                class="min-w-0 flex-1"
                placeholder="判定说明"
                @update:value="(v: string) => updateChoice(idx, 'description', v)"
              />
              <button
                type="button"
                class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 opacity-0 transition-[opacity,color] group-hover/opt:opacity-100 hover:text-danger disabled:pointer-events-none disabled:opacity-0"
                :disabled="choiceOptions.length <= 2"
                @click="removeChoiceInline(idx)"
              >
                <Trash2 :size="11" />
              </button>
            </div>
            <button
              type="button"
              class="flex h-6 items-center justify-center gap-1 rounded-lg bg-[var(--overlay-faint)] text-[10.5px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              @click="addChoiceInline"
            >
              <Plus :size="11" />
              <span>添加选项</span>
            </button>
          </div>
        </template>

        <!-- 模式三：多维 -->
        <template v-else>
          <div class="flex flex-col gap-1">
            <div
              v-for="q in multiQuestions"
              :key="q.key"
              class="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-[var(--overlay-faint)] px-2.5 py-1.5 transition-colors hover:bg-[var(--overlay-hover)]"
              @click="editorOpen = true"
            >
              <div class="flex min-w-0 items-center gap-1.5">
                <span
                  class="size-1.5 shrink-0 rounded-full"
                  :class="q.required !== false ? 'bg-accent' : 'bg-ui-600'"
                  :title="q.required !== false ? '必过维度' : '加权维度'"
                />
                <span class="truncate text-[11px] text-ui-100">{{ q.label || q.key }}</span>
              </div>
              <div class="flex shrink-0 items-center gap-1.5 text-[10px] text-ui-400">
                <span>{{ q.type === 'score' ? '打分' : '选项' }}</span>
                <span class="mono text-ui-500">×{{ q.weight ?? 1 }}</span>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2.5 py-1.5">
            <span class="shrink-0 text-[10.5px] text-ui-400">及格</span>
            <a-slider v-model:value="threshold" :min="0" :max="1" :step="0.05" class="my-0 flex-1" />
            <span class="mono w-9 shrink-0 text-right text-[11px] font-medium text-ui-100">
              {{ Math.round(threshold * 100) }}分
            </span>
          </div>
        </template>

        <!-- 批量 Top N（仅打分 / 多维模式） -->
        <div
          v-if="mode !== 'choice'"
          class="flex items-center justify-between px-0.5 text-[10.5px] text-ui-400"
        >
          <span>批量精选 Top N（0 不限）</span>
          <a-input-number
            v-model:value="topK"
            :min="0"
            :max="100"
            size="small"
            class="mono w-16"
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

  <!-- 规则精细编辑弹窗 -->
  <JevRuleModal
    v-model:open="editorOpen"
    :initial="currentRuleDraft"
    @save="onSaveRuleDraft"
  />
</template>
