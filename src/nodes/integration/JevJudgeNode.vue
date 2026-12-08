<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import { Plus, Sparkles, Trash2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { GraphNodeData } from '@/types/graph'

type JevMode = 'noul' | 'choice' | 'score' | 'multi'

interface ChoiceOption {
  key: string
  description: string
}

interface MultiQuestionItem {
  key: string
  label: string
  type: 'noul' | 'choice' | 'score'
  instructions: string
  threshold?: number
  required?: boolean
  criteria?: ChoiceOption[]
  levels?: string[]
  passValues?: string[]
}

interface JevDimensionPreview {
  key: string
  label: string
  passed: boolean
  winner: string
  probability?: number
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
  mediaCount?: number
  probability?: number
  threshold?: number
  confidence?: number
  probabilities?: Record<string, number>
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

const DIM_TYPE_OPTIONS = [
  { label: '是非', value: 'noul' },
  { label: '打分', value: 'score' },
  { label: '单选', value: 'choice' },
]

const DOCUMENTARY_PRESET: MultiQuestionItem[] = [
  {
    key: 'no_watermark',
    label: '无水印',
    type: 'noul',
    instructions: '画面中是否没有平台水印、大面积字幕遮挡、拼图边框或二维码？',
    threshold: 0.65,
    required: true,
  },
  {
    key: 'clarity',
    label: '清晰度',
    type: 'score',
    instructions: '评估画面的清晰度、对焦和构图质量（排除模糊、严重压缩伪影或主体被截断的图）。',
    levels: ['low', 'medium', 'high'],
    passValues: ['medium', 'high'],
    required: true,
  },
  {
    key: 'relevance',
    label: '主题贴合',
    type: 'noul',
    instructions: '画面主体是否与描述/标题中的主题高度贴合？',
    threshold: 0.6,
    required: true,
  },
  {
    key: 'style',
    label: '纪实质感',
    type: 'choice',
    instructions: '判断该素材的视觉风格类型。',
    criteria: [
      { key: 'documentary', description: '真实摄影或自然纪实画面，适合纪录片' },
      { key: 'commercial', description: '电商白底图、宣传海报或商业广告图' },
      { key: 'low_quality', description: '表情包、截图拼贴或廉价 AI 塑料感画面' },
    ],
    passValues: ['documentary'],
    required: true,
  },
]

const newLevelText = ref('')

onMounted(() => {
  if (!credentials.loaded) void credentials.refresh()
})

const mode = computed<JevMode>({
  get: () => {
    const raw = String(props.data.widgets?.mode ?? 'noul')
    return raw === 'choice' || raw === 'score' || raw === 'multi' ? raw : 'noul'
  },
  set: (val) => graph.updateWidget(props.id, 'mode', val),
})

const instructions = computed({
  get: () => String(props.data.widgets?.instructions ?? ''),
  set: (val: string) => graph.updateWidget(props.id, 'instructions', val),
})

const threshold = computed({
  get: () => {
    const n = Number(props.data.widgets?.threshold ?? 0.5)
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.5
  },
  set: (val: number) => graph.updateWidget(props.id, 'threshold', Math.max(0, Math.min(1, val))),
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

const choiceOptions = computed<ChoiceOption[]>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.criteriaJson ?? '[]')) as unknown
    if (Array.isArray(parsed)) {
      return parsed.map((item) => ({
        key: String((item as { key?: unknown })?.key ?? ''),
        description: String((item as { description?: unknown })?.description ?? ''),
      }))
    }
  } catch {
    /* ignore */
  }
  return [
    { key: 'yes', description: '符合条件' },
    { key: 'no', description: '不符合条件' },
  ]
})

function saveChoiceOptions(list: ChoiceOption[]) {
  graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(list))
}

function updateChoice(idx: number, field: 'key' | 'description', val: string) {
  const next = choiceOptions.value.map((item, i) => (i === idx ? { ...item, [field]: val } : item))
  saveChoiceOptions(next)
}

function addChoice() {
  const nextIdx = choiceOptions.value.length + 1
  saveChoiceOptions([...choiceOptions.value, { key: `option_${nextIdx}`, description: '' }])
}

function removeChoice(idx: number) {
  if (choiceOptions.value.length <= 2) return
  saveChoiceOptions(choiceOptions.value.filter((_, i) => i !== idx))
}

const scoreLevels = computed<string[]>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.levelsJson ?? '[]')) as unknown
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item ?? '').trim()).filter(Boolean)
    }
  } catch {
    /* ignore */
  }
  return ['low', 'medium', 'high']
})

function saveScoreLevels(list: string[]) {
  graph.updateWidget(props.id, 'levelsJson', JSON.stringify(list))
}

function addScoreLevel() {
  const lvl = newLevelText.value.trim()
  if (!lvl || scoreLevels.value.includes(lvl)) {
    newLevelText.value = ''
    return
  }
  saveScoreLevels([...scoreLevels.value, lvl])
  newLevelText.value = ''
}

function removeScoreLevel(idx: number) {
  if (scoreLevels.value.length <= 2) return
  saveScoreLevels(scoreLevels.value.filter((_, i) => i !== idx))
}

const multiQuestions = computed<MultiQuestionItem[]>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.questionsJson ?? '[]')) as unknown
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((raw, idx) => {
        const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<MultiQuestionItem>
        const t = obj.type === 'choice' || obj.type === 'score' ? obj.type : 'noul'
        return {
          key: String(obj.key ?? `dim_${idx + 1}`),
          label: String(obj.label ?? obj.key ?? `维度 ${idx + 1}`),
          type: t,
          instructions: String(obj.instructions ?? ''),
          threshold: typeof obj.threshold === 'number' ? obj.threshold : 0.6,
          required: obj.required !== false,
          criteria: Array.isArray(obj.criteria)
            ? obj.criteria
            : [
                { key: 'yes', description: '符合要求' },
                { key: 'no', description: '不符合要求' },
              ],
          levels: Array.isArray(obj.levels) && obj.levels.length >= 2 ? obj.levels : ['low', 'medium', 'high'],
          passValues: Array.isArray(obj.passValues) ? obj.passValues : undefined,
        }
      })
    }
  } catch {
    /* ignore */
  }
  return DOCUMENTARY_PRESET
})

function saveMultiQuestions(list: MultiQuestionItem[]) {
  graph.updateWidget(props.id, 'questionsJson', JSON.stringify(list))
}

function updateMultiQuestion(idx: number, patch: Partial<MultiQuestionItem>) {
  const next = multiQuestions.value.map((item, i) => (i === idx ? { ...item, ...patch } : item))
  saveMultiQuestions(next)
}

function addMultiQuestion() {
  const idx = multiQuestions.value.length + 1
  saveMultiQuestions([
    ...multiQuestions.value,
    {
      key: `dim_${idx}`,
      label: `维度 ${idx}`,
      type: 'noul',
      instructions: '',
      threshold: 0.6,
      required: true,
    },
  ])
}

function removeMultiQuestion(idx: number) {
  if (multiQuestions.value.length <= 1) return
  saveMultiQuestions(multiQuestions.value.filter((_, i) => i !== idx))
}

function applyDocumentaryPreset() {
  saveMultiQuestions(DOCUMENTARY_PRESET.map((item) => ({ ...item })))
}

const branchPorts = computed<BranchPort[]>(() => {
  if (mode.value === 'noul' || mode.value === 'multi') {
    return [
      { id: 'jev-branch-pass', label: '通过', key: 'pass', color: '#4ed17e' },
      { id: 'jev-branch-fail', label: '未通过', key: 'fail', color: '#f87171' },
    ]
  }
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
  return scoreLevels.value.map((lvl) => ({
    id: `jev-branch-${lvl}`,
    label: lvl,
    key: lvl,
    color: '#a78bfa',
  }))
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

const scorePercent = computed<number | null>(() => {
  const r = lastResult.value
  if (!r) return null
  if (typeof r.probability === 'number') return Math.round(r.probability * 100)
  if (typeof r.confidence === 'number') return Math.round(r.confidence * 100)
  return null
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

    <!-- 节点主体配置区 -->
    <template #widgets>
      <div class="nodrag nopan mt-1.5 flex flex-col gap-2" @mousedown.stop>
        <!-- 判断模式切换 -->
        <a-segmented
          v-model:value="mode"
          :options="MODE_OPTIONS"
          size="small"
          block
        />

        <!-- 单问题输入（非多维模式） -->
        <a-textarea
          v-if="mode !== 'multi'"
          v-model:value="instructions"
          :auto-size="{ minRows: 2, maxRows: 4 }"
          size="small"
          placeholder="输入判断问题，支持直接连入图片/视频/批量列表"
        />

        <!-- 是非模式：通过阈值 -->
        <div
          v-if="mode === 'noul'"
          class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2 py-1"
        >
          <span class="shrink-0 text-[10.5px] text-ui-400">通过阈值</span>
          <a-slider
            v-model:value="threshold"
            :min="0"
            :max="1"
            :step="0.05"
            class="my-0 flex-1"
          />
          <span class="mono w-9 shrink-0 text-right text-[10.5px] text-ui-200">
            {{ Math.round(threshold * 100) }}%
          </span>
        </div>

        <!-- 单选模式：选项列表 -->
        <div v-else-if="mode === 'choice'" class="flex flex-col gap-1">
          <div
            v-for="(opt, idx) in choiceOptions"
            :key="idx"
            class="flex items-center gap-1"
          >
            <a-input
              :value="opt.key"
              size="small"
              class="w-24 shrink-0"
              placeholder="分支名"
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
              class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-danger disabled:pointer-events-none disabled:opacity-30"
              :disabled="choiceOptions.length <= 2"
              title="删除选项"
              @click="removeChoice(idx)"
            >
              <Trash2 :size="11" />
            </button>
          </div>
          <button
            type="button"
            class="flex h-6 items-center justify-center gap-1 rounded-md bg-[var(--overlay-faint)] text-[10.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            @click="addChoice"
          >
            <Plus :size="11" />
            <span>添加选项</span>
          </button>
        </div>

        <!-- 打分模式：有序等级 -->
        <div v-else-if="mode === 'score'" class="flex flex-col gap-1.5">
          <div class="flex flex-wrap items-center gap-1">
            <a-tag
              v-for="(lvl, idx) in scoreLevels"
              :key="lvl"
              :closable="scoreLevels.length > 2"
              class="m-0 rounded-md"
              @close="removeScoreLevel(idx)"
            >
              {{ lvl }}
            </a-tag>
          </div>
          <div class="flex items-center gap-1">
            <a-input
              v-model:value="newLevelText"
              size="small"
              class="min-w-0 flex-1"
              placeholder="输入等级名称（低 → 高），回车添加"
              @press-enter="addScoreLevel"
            />
            <button
              type="button"
              class="flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--overlay-faint)] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              title="添加等级"
              @click="addScoreLevel"
            >
              <Plus :size="12" />
            </button>
          </div>
        </div>

        <!-- 多维并行质检模式 -->
        <div v-else class="flex flex-col gap-1.5">
          <div class="flex max-h-[210px] flex-col gap-1.5 overflow-y-auto pr-0.5" @wheel.stop>
            <div
              v-for="(q, idx) in multiQuestions"
              :key="`${q.key}-${idx}`"
              class="flex flex-col gap-1 rounded-lg bg-[var(--overlay-faint)] p-1.5"
            >
              <div class="flex items-center gap-1">
                <a-input
                  :value="q.label"
                  size="small"
                  class="min-w-0 flex-1"
                  placeholder="维度名"
                  @update:value="(v: string) => updateMultiQuestion(idx, { label: v })"
                />
                <a-select
                  :value="q.type"
                  :options="DIM_TYPE_OPTIONS"
                  size="small"
                  class="w-[62px] shrink-0"
                  @update:value="(v: 'noul' | 'choice' | 'score') => updateMultiQuestion(idx, { type: v })"
                />
                <button
                  type="button"
                  class="flex h-6 shrink-0 items-center justify-center rounded-md px-1.5 text-[10px] transition"
                  :class="
                    q.required !== false
                      ? 'bg-accent/20 text-accent'
                      : 'bg-[var(--overlay-hover)] text-ui-400'
                  "
                  title="开启后此项不达标直接判未通过"
                  @click="updateMultiQuestion(idx, { required: q.required === false })"
                >
                  必过
                </button>
                <button
                  type="button"
                  class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-danger disabled:pointer-events-none disabled:opacity-30"
                  :disabled="multiQuestions.length <= 1"
                  title="删除维度"
                  @click="removeMultiQuestion(idx)"
                >
                  <Trash2 :size="11" />
                </button>
              </div>
              <a-textarea
                :value="q.instructions"
                :auto-size="{ minRows: 1, maxRows: 3 }"
                size="small"
                placeholder="输入该维度的判定标准"
                @update:value="(v: string) => updateMultiQuestion(idx, { instructions: v })"
              />
            </div>
          </div>

          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="flex h-6 flex-1 items-center justify-center gap-1 rounded-md bg-[var(--overlay-faint)] text-[10.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              @click="addMultiQuestion"
            >
              <Plus :size="11" />
              <span>添加维度</span>
            </button>
            <button
              type="button"
              class="flex h-6 items-center justify-center gap-1 rounded-md bg-accent/15 px-2 text-[10.5px] text-accent transition hover:bg-accent/25"
              title="一键填入纪录片素材 4 维质检模板"
              @click="applyDocumentaryPreset"
            >
              <Sparkles :size="11" />
              <span>素材质检模板</span>
            </button>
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
            <span v-if="scorePercent !== null" class="mono shrink-0 text-ui-300">
              {{ scorePercent }}%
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
              :class="
                dim.passed
                  ? 'bg-success/15 text-success'
                  : 'bg-danger/15 text-danger'
              "
            >
              {{ dim.label }}: {{ dim.winner }}
            </span>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
