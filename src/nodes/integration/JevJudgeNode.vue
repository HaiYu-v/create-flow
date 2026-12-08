<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import { SlidersHorizontal } from '@lucide/vue'
import JevRuleModal, { type JevRuleDraft } from '@/components/modals/JevRuleModal.vue'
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

type JevMode = 'noul' | 'choice' | 'score' | 'multi'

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
  mode: JevMode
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
  { label: '是非', value: 'noul' },
  { label: '单选', value: 'choice' },
  { label: '打分', value: 'score' },
  { label: '多维', value: 'multi' },
]

const editorOpen = ref(false)

onMounted(() => {
  if (!credentials.loaded) void credentials.refresh()
})

const templates = computed<JevJudgeTemplate[]>(() => settings.jevConfig.templates ?? [])
const templateOptions = computed(() =>
  templates.value.map((t) => ({ label: t.name, value: t.id })),
)

const selectedTemplateId = computed<string | undefined>({
  get: () => {
    const id = String(props.data.widgets?.templateId ?? '').trim()
    return id && templates.value.some((t) => t.id === id) ? id : undefined
  },
  set: (val) => graph.updateWidget(props.id, 'templateId', val ?? ''),
})

const mode = computed<JevMode>({
  get: () => {
    const raw = String(props.data.widgets?.mode ?? 'score')
    return raw === 'noul' || raw === 'choice' || raw === 'score' || raw === 'multi' ? raw : 'score'
  },
  set: (val) => graph.updateWidget(props.id, 'mode', val),
})

const instructions = computed(() => String(props.data.widgets?.instructions ?? ''))

const threshold = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.threshold ?? 0.6)
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.6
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
  return createDefaultJevTemplates()[1]?.levels ?? ['1分', '2分', '3分', '4分', '5分']
})

const scoreMax = computed(() => Math.max(2, scoreLevels.value.length))

const minScore = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.minScore ?? 3.5)
    return Number.isFinite(n) ? Math.max(1, Math.min(scoreMax.value, n)) : Math.min(3.5, scoreMax.value)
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
    { key: 'documentary', description: '真实摄影或自然纪实画面' },
    { key: 'commercial', description: '商业广告或白底产品图' },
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

function applyTemplateById(tplId: string | undefined) {
  selectedTemplateId.value = tplId
  if (!tplId) return
  const tpl = templates.value.find((t) => t.id === tplId)
  if (!tpl) return
  graph.updateWidget(props.id, 'mode', tpl.mode)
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
  // 只有单选(choice)按选项分流；是非/打分/多维统一走 通过 / 未通过
  if (mode.value === 'choice') {
    const seen = new Set<string>()
    return choiceOptions.value
      .map((opt) => opt.key.trim())
      .filter((k) => {
        if (!k || seen.has(k)) return false
        seen.add(k)
        return true
      })
      .map((k) => ({ id: `jev-branch-${k}`, label: k, key: k, color: '#4d93f8' }))
  }
  return [
    { id: 'jev-branch-pass', label: '通过', key: 'pass', color: '#4ed17e' },
    { id: 'jev-branch-fail', label: '未通过', key: 'fail', color: '#f87171' },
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

const resultBadgeText = computed(() => {
  const r = lastResult.value
  if (!r) return ''
  if (r.batch) return `${r.passedCount ?? 0}/${r.total ?? 0}`
  if (r.mode === 'score' && typeof r.expectedScore === 'number' && typeof r.maxScore === 'number') {
    return `${r.expectedScore}/${r.maxScore}分`
  }
  if (typeof r.score100 === 'number') return `${r.score100}分`
  if (typeof r.probability === 'number') return `${Math.round(r.probability * 100)}%`
  if (typeof r.confidence === 'number') return `${Math.round(r.confidence * 100)}%`
  return ''
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 动态路由分支输出口 -->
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

    <!-- 节点精简配置区 -->
    <template #widgets>
      <div class="nodrag nopan mt-1.5 flex flex-col gap-2" @mousedown.stop>
        <!-- 模板下拉选择 -->
        <a-select
          :value="selectedTemplateId"
          :options="templateOptions"
          size="small"
          allow-clear
          placeholder="选择判断模板…"
          class="w-full"
          @update:value="applyTemplateById"
        />

        <!-- 判断模式切换 -->
        <a-segmented
          v-model:value="mode"
          :options="MODE_OPTIONS"
          size="small"
          block
        />

        <!-- 紧凑规则摘要卡片 -->
        <div
          class="cursor-pointer space-y-1.5 rounded-lg bg-[var(--overlay-faint)] p-2 transition hover:bg-[var(--overlay-hover)]"
          @click="editorOpen = true"
        >
          <!-- 是非 / 单选 / 打分：问题摘要 -->
          <p
            v-if="mode !== 'multi'"
            class="line-clamp-2 text-[11px] leading-snug"
            :class="instructions.trim() ? 'text-ui-200' : 'text-ui-500'"
          >
            {{ instructions.trim() || '点击编辑判断规则…' }}
          </p>

          <!-- 单选：分支标签预览 -->
          <div v-if="mode === 'choice'" class="flex flex-wrap gap-1">
            <span
              v-for="opt in choiceOptions"
              :key="opt.key"
              class="rounded-md bg-accent/15 px-1.5 py-0.5 text-[10px] text-accent-hi"
            >
              {{ opt.key }}
            </span>
          </div>

          <!-- 打分：分制标签 -->
          <div v-else-if="mode === 'score'" class="flex items-center justify-between text-[10.5px] text-ui-400">
            <span>{{ scoreMax }} 分制 · 连续期望分</span>
            <span class="mono text-accent-hi">≥ {{ minScore.toFixed(1) }} 分通过</span>
          </div>

          <!-- 多维：维度胶囊预览 -->
          <div v-else-if="mode === 'multi'" class="flex flex-wrap gap-1">
            <span
              v-for="q in multiQuestions"
              :key="q.key"
              class="rounded-md bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-200"
            >
              {{ q.label || q.key }}
              <span class="text-ui-500">×{{ q.weight ?? 1 }}</span>
            </span>
          </div>
        </div>

        <!-- 快捷阈值调节（按模式自动适配） -->
        <div
          v-if="mode === 'noul'"
          class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2 py-1"
        >
          <span class="shrink-0 text-[10.5px] text-ui-400">通过阈值</span>
          <a-slider v-model:value="threshold" :min="0" :max="1" :step="0.05" class="my-0 flex-1" />
          <span class="mono w-9 shrink-0 text-right text-[10.5px] text-ui-200">
            {{ Math.round(threshold * 100) }}%
          </span>
        </div>

        <div
          v-else-if="mode === 'score'"
          class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2 py-1"
        >
          <span class="shrink-0 text-[10.5px] text-ui-400">及格分</span>
          <a-slider v-model:value="minScore" :min="1" :max="scoreMax" :step="0.1" class="my-0 flex-1" />
          <span class="mono w-10 shrink-0 text-right text-[10.5px] text-ui-200">
            {{ minScore.toFixed(1) }}/{{ scoreMax }}
          </span>
        </div>

        <div
          v-else-if="mode === 'multi'"
          class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2 py-1"
        >
          <span class="shrink-0 text-[10.5px] text-ui-400">及格总分</span>
          <a-slider v-model:value="threshold" :min="0" :max="1" :step="0.05" class="my-0 flex-1" />
          <span class="mono w-9 shrink-0 text-right text-[10.5px] text-ui-200">
            {{ Math.round(threshold * 100) }}分
          </span>
        </div>

        <!-- 底部操作栏：编辑规则 + 批量 Top N -->
        <div class="flex items-center justify-between gap-1.5">
          <button
            type="button"
            class="flex h-6 flex-1 items-center justify-center gap-1 rounded-md bg-[var(--overlay-faint)] text-[10.5px] text-ui-200 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            @click="editorOpen = true"
          >
            <SlidersHorizontal :size="11" />
            <span>编辑规则</span>
          </button>
          <div
            class="flex h-6 shrink-0 items-center gap-1 rounded-md bg-[var(--overlay-faint)] px-1.5"
            title="批量输入时按分排序仅取前 N 条，0 表示不限"
          >
            <span class="text-[10px] text-ui-400">Top</span>
            <input
              :value="topK"
              type="number"
              min="0"
              max="100"
              class="mono w-8 bg-transparent text-right text-[10.5px] text-ui-100 outline-none"
              @change="topK = Number(($event.target as HTMLInputElement).value) || 0"
            />
          </div>
        </div>

        <!-- 未配置全局密钥提示 -->
        <div
          v-if="credentials.loaded && !hasGlobalKey"
          class="rounded-lg bg-warn/10 px-2 py-1 text-[10px] text-warn"
        >
          请先在「设置 → 模型 → Jev 判断」配置 API Key
        </div>

        <!-- 最近判断结果 -->
        <div
          v-if="lastResult"
          class="flex flex-col gap-1 rounded-lg px-2 py-1.5 text-[10.5px]"
          :class="lastResult.passed === false ? 'bg-danger/10' : 'bg-success/10'"
        >
          <div class="flex items-center justify-between gap-2">
            <span
              class="truncate font-medium"
              :class="lastResult.passed === false ? 'text-danger' : 'text-success'"
            >
              {{ lastResult.label ?? lastResult.winner }}
            </span>
            <span v-if="resultBadgeText" class="mono shrink-0 text-ui-200">
              {{ resultBadgeText }}
            </span>
          </div>
          <div
            v-if="lastResult.dimensions && lastResult.dimensions.length > 0"
            class="flex flex-wrap gap-1"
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
