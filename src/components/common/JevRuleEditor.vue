<script setup lang="ts">
import { ref } from 'vue'
import { ChevronDown, Plus, Trash2 } from '@lucide/vue'
import type { JevTemplateQuestion } from '@/stores/useSettingsStore'

export interface JevChoiceItem {
  key: string
  description: string
}

const props = withDefaults(
  defineProps<{
    mode: 'score' | 'choice' | 'multi'
    instructions: string
    maxScore: number
    minScore: number
    levels: string[]
    criteria: JevChoiceItem[]
    questions: JevTemplateQuestion[]
    threshold: number
    topK: number
    showModeSwitch?: boolean
  }>(),
  {
    showModeSwitch: true,
  },
)

const emit = defineEmits<{
  'update:mode': [value: 'score' | 'choice' | 'multi']
  'update:instructions': [value: string]
  'update:maxScore': [value: number]
  'update:minScore': [value: number]
  'update:levels': [value: string[]]
  'update:criteria': [value: JevChoiceItem[]]
  'update:questions': [value: JevTemplateQuestion[]]
  'update:threshold': [value: number]
  'update:topK': [value: number]
}>()

const MODE_OPTIONS = [
  { label: '打分', value: 'score' },
  { label: '选项', value: 'choice' },
  { label: '多维', value: 'multi' },
]

const DIM_TYPE_OPTIONS = [
  { label: '打分', value: 'score' },
  { label: '选项', value: 'choice' },
]

const SCORE_PRESETS: Record<number, string[]> = {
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

const rubricOpen = ref(false)
const expandedDimIdx = ref<number | null>(null)

/* ---------- 打分模式 ---------- */
function onMaxScoreChange(v: number | null) {
  const next = Math.max(2, Math.min(1000, Math.round(Number(v) || 5)))
  emit('update:maxScore', next)
  if (props.minScore > next) emit('update:minScore', next)
}

function applyQuickScale(n: 5 | 10 | 100) {
  emit('update:maxScore', n)
  emit('update:minScore', n === 5 ? 3.5 : n === 10 ? 7 : 70)
  if (n <= 10 && SCORE_PRESETS[n]) {
    emit('update:levels', [...SCORE_PRESETS[n]])
  }
}

function updateLevel(idx: number, val: string) {
  const next = [...props.levels]
  next[idx] = val
  emit('update:levels', next)
}

function addLevel() {
  const next = [...props.levels, `${props.levels.length + 1}分：`]
  emit('update:levels', next)
}

function removeLevel(idx: number) {
  if (props.levels.length <= 2) return
  const next = props.levels.filter((_, i) => i !== idx)
  emit('update:levels', next)
}

/* ---------- 选项模式 ---------- */
function updateChoice(idx: number, field: 'key' | 'description', val: string) {
  const next = props.criteria.map((c, i) => (i === idx ? { ...c, [field]: val } : c))
  emit('update:criteria', next)
}

function addChoice() {
  emit('update:criteria', [
    ...props.criteria,
    { key: `选项${props.criteria.length + 1}`, description: '' },
  ])
}

function removeChoice(idx: number) {
  if (props.criteria.length <= 2) return
  emit(
    'update:criteria',
    props.criteria.filter((_, i) => i !== idx),
  )
}

/* ---------- 多维模式 ---------- */
function toggleDimExpand(idx: number) {
  expandedDimIdx.value = expandedDimIdx.value === idx ? null : idx
}

function updateDim(idx: number, patch: Partial<JevTemplateQuestion>) {
  const next = props.questions.map((q, i) => (i === idx ? { ...q, ...patch } : q))
  emit('update:questions', next)
}

function changeDimType(idx: number, nextType: 'score' | 'choice') {
  const cur = props.questions[idx]
  if (!cur) return
  const patch: Partial<JevTemplateQuestion> = { type: nextType }
  if (nextType === 'score') {
    if (!cur.levels || cur.levels.length < 2) patch.levels = [...SCORE_PRESETS[5]]
    if (typeof cur.maxScore !== 'number') patch.maxScore = (cur.levels?.length || 5)
    if (typeof cur.minScore !== 'number') patch.minScore = 3.2
  } else {
    if (!cur.criteria || cur.criteria.length < 2) {
      patch.criteria = [
        { key: '通过', description: '符合要求' },
        { key: '不通过', description: '不符合要求' },
      ]
      patch.passValues = ['通过']
    }
  }
  updateDim(idx, patch)
}

function addDim() {
  const n = props.questions.length + 1
  const next: JevTemplateQuestion[] = [
    ...props.questions,
    {
      key: `dim_${n}`,
      label: `维度 ${n}`,
      type: 'choice',
      instructions: '',
      criteria: [
        { key: '通过', description: '符合要求' },
        { key: '不通过', description: '不符合要求' },
      ],
      passValues: ['通过'],
      weight: 1,
      required: true,
    },
  ]
  emit('update:questions', next)
  expandedDimIdx.value = next.length - 1
}

function removeDim(idx: number) {
  if (props.questions.length <= 1) return
  const next = props.questions.filter((_, i) => i !== idx)
  emit('update:questions', next)
  if (expandedDimIdx.value === idx) expandedDimIdx.value = null
  else if (expandedDimIdx.value !== null && expandedDimIdx.value > idx) expandedDimIdx.value -= 1
}

function toggleDimPassValue(dimIdx: number, optKey: string) {
  const q = props.questions[dimIdx]
  if (!q) return
  const cur = Array.isArray(q.passValues) ? [...q.passValues] : []
  const pos = cur.indexOf(optKey)
  if (pos >= 0) {
    if (cur.length <= 1) return
    cur.splice(pos, 1)
  } else {
    cur.push(optKey)
  }
  updateDim(dimIdx, { passValues: cur })
}

function updateDimChoice(dimIdx: number, optIdx: number, field: 'key' | 'description', val: string) {
  const q = props.questions[dimIdx]
  if (!q) return
  const list = [...(q.criteria ?? [])]
  const prevKey = list[optIdx]?.key ?? ''
  list[optIdx] = { ...(list[optIdx] ?? { key: '', description: '' }), [field]: val }
  let passValues = q.passValues
  if (field === 'key' && Array.isArray(passValues) && prevKey && passValues.includes(prevKey)) {
    passValues = passValues.map((k) => (k === prevKey ? val : k))
  }
  updateDim(dimIdx, { criteria: list, ...(passValues ? { passValues } : {}) })
}

function addDimChoice(dimIdx: number) {
  const q = props.questions[dimIdx]
  if (!q) return
  const list = [...(q.criteria ?? [])]
  list.push({ key: `选项${list.length + 1}`, description: '' })
  updateDim(dimIdx, { criteria: list })
}

function removeDimChoice(dimIdx: number, optIdx: number) {
  const q = props.questions[dimIdx]
  if (!q || (q.criteria?.length ?? 0) <= 2) return
  const removedKey = q.criteria![optIdx]?.key
  const list = q.criteria!.filter((_, i) => i !== optIdx)
  const passValues = Array.isArray(q.passValues)
    ? q.passValues.filter((k) => k !== removedKey)
    : undefined
  updateDim(dimIdx, {
    criteria: list,
    ...(passValues ? { passValues: passValues.length > 0 ? passValues : [list[0].key] } : {}),
  })
}
</script>

<template>
  <!-- 共用 Jev 判断规则配置器（Jev 判断节点与设置页模板弹窗共用） -->
  <div class="flex flex-col gap-2">
    <!-- 三模式切换：打分 / 选项 / 多维 -->
    <a-segmented
      v-if="showModeSwitch"
      :value="mode"
      :options="MODE_OPTIONS"
      size="small"
      block
      @update:value="(v: 'score' | 'choice' | 'multi') => emit('update:mode', v)"
    />

    <!-- 模式一：打分（行内展开分档标准） -->
    <template v-if="mode === 'score'">
      <a-textarea
        :value="instructions"
        :auto-size="{ minRows: 2, maxRows: 3 }"
        size="small"
        placeholder="输入评分要求，例如：综合清晰度、构图与无水印程度打分"
        @update:value="(v: string) => emit('update:instructions', v)"
      />

      <div class="flex items-center justify-between gap-1.5">
        <div class="flex items-center gap-1">
          <span class="shrink-0 text-[10.5px] text-ui-400">满分</span>
          <a-input-number
            :value="maxScore"
            :min="2"
            :max="1000"
            :step="1"
            size="small"
            :style="{ width: '62px' }"
            class="mono shrink-0"
            @update:value="onMaxScoreChange"
          />
          <div class="flex items-center gap-0.5 rounded-lg bg-[var(--overlay-faint)] p-0.5">
            <button
              v-for="n in ([5, 10, 100] as const)"
              :key="n"
              type="button"
              class="rounded-md px-1.5 py-0.5 text-[10px] transition-colors"
              :class="
                maxScore === n
                  ? 'bg-accent/20 font-medium text-accent-hi'
                  : 'text-ui-400 hover:text-ui-200'
              "
              @click="applyQuickScale(n)"
            >
              {{ n }}
            </button>
          </div>
        </div>
        <button
          type="button"
          class="flex items-center justify-center gap-0.5 text-[10.5px] text-ui-400 transition-colors hover:text-accent-hi"
          @click="rubricOpen = !rubricOpen"
        >
          <span>分档标准</span>
          <ChevronDown
            :size="11"
            class="transition-transform"
            :class="rubricOpen ? 'rotate-180' : ''"
          />
        </button>
      </div>

      <!-- 原地展开：各档评分标准 -->
      <div v-if="rubricOpen" class="flex flex-col gap-1 rounded-lg bg-[var(--overlay-faint)] p-1.5">
        <div v-for="(lvl, idx) in levels" :key="idx" class="flex items-center gap-1">
          <span class="mono w-6 shrink-0 text-center text-[10px] text-accent-hi">
            {{ idx + 1 }}分
          </span>
          <a-input
            :value="lvl"
            size="small"
            class="min-w-0 flex-1"
            @update:value="(v: string) => updateLevel(idx, v)"
          />
          <button
            type="button"
            class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 transition-colors hover:text-danger disabled:opacity-30"
            :disabled="levels.length <= 2"
            @click="removeLevel(idx)"
          >
            <Trash2 :size="10.5" />
          </button>
        </div>
        <button
          type="button"
          class="flex h-5 items-center justify-center gap-1 rounded text-[10px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          @click="addLevel"
        >
          <Plus :size="10" />
          <span>加一档</span>
        </button>
      </div>

      <div class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2.5 py-1.5">
        <span class="shrink-0 text-[10.5px] text-ui-400">及格</span>
        <a-slider
          :value="minScore"
          :min="0"
          :max="maxScore"
          :step="maxScore >= 20 ? 0.5 : 0.1"
          class="my-0 flex-1"
          @update:value="(v: number) => emit('update:minScore', v)"
        />
        <span class="mono w-14 shrink-0 text-right text-[11px] font-medium text-ui-100">
          {{ minScore }}/{{ maxScore }}
        </span>
      </div>
    </template>

    <!-- 模式二：选项（行内直改） -->
    <template v-else-if="mode === 'choice'">
      <a-textarea
        :value="instructions"
        :auto-size="{ minRows: 1, maxRows: 3 }"
        size="small"
        placeholder="输入分类问题（2 个选项即为是非判断）"
        @update:value="(v: string) => emit('update:instructions', v)"
      />

      <div class="flex flex-col gap-1.5">
        <div
          v-for="(opt, idx) in criteria"
          :key="idx"
          class="flex items-center gap-1.5"
        >
          <div class="w-[84px] shrink-0">
            <a-input
              :value="opt.key"
              size="small"
              placeholder="选项名"
              @update:value="(v: string) => updateChoice(idx, 'key', v)"
            />
          </div>
          <div class="min-w-0 flex-1">
            <a-input
              :value="opt.description"
              size="small"
              placeholder="判定说明"
              @update:value="(v: string) => updateChoice(idx, 'description', v)"
            />
          </div>
          <button
            v-if="criteria.length > 2"
            type="button"
            class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 transition-colors hover:bg-[var(--overlay-hover)] hover:text-danger"
            title="删除选项"
            @click="removeChoice(idx)"
          >
            <Trash2 :size="11" />
          </button>
        </div>
        <button
          type="button"
          class="flex h-6 items-center justify-center gap-1 rounded-lg bg-[var(--overlay-faint)] text-[10.5px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          @click="addChoice"
        >
          <Plus :size="11" />
          <span>添加选项</span>
        </button>
      </div>
    </template>

    <!-- 模式三：多维（手风琴就地编辑） -->
    <template v-else>
      <div class="flex flex-col gap-1">
        <div
          v-for="(q, idx) in questions"
          :key="`${q.key}-${idx}`"
          class="overflow-hidden rounded-lg bg-[var(--overlay-faint)]"
        >
          <!-- 维度摘要行（点击就地展开） -->
          <div
            class="flex cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 transition-colors hover:bg-[var(--overlay-hover)]"
            @click="toggleDimExpand(idx)"
          >
            <div class="flex min-w-0 items-center gap-1.5">
              <span
                class="size-1.5 shrink-0 rounded-full"
                :class="q.required !== false ? 'bg-accent' : 'bg-ui-600'"
                :title="q.required !== false ? '必过维度' : '加权维度'"
              />
              <span class="truncate text-[11px] font-medium text-ui-100">
                {{ q.label || q.key }}
              </span>
            </div>
            <div class="flex shrink-0 items-center gap-1.5 text-[10px] text-ui-400">
              <span>{{ q.type === 'score' ? '打分' : '选项' }}</span>
              <span class="mono text-ui-500">×{{ q.weight ?? 1 }}</span>
              <ChevronDown
                :size="11"
                class="transition-transform"
                :class="expandedDimIdx === idx ? 'rotate-180' : ''"
              />
            </div>
          </div>

          <!-- 维度原地展开编辑区 -->
          <div
            v-if="expandedDimIdx === idx"
            class="flex flex-col gap-1.5 bg-[var(--overlay-soft)] p-2"
          >
            <div class="flex items-center gap-1">
              <a-input
                :value="q.label"
                size="small"
                class="min-w-0 flex-1"
                placeholder="维度名称"
                @update:value="(v: string) => updateDim(idx, { label: v })"
              />
              <a-segmented
                :value="q.type === 'score' ? 'score' : 'choice'"
                :options="DIM_TYPE_OPTIONS"
                size="small"
                @update:value="(v: 'score' | 'choice') => changeDimType(idx, v)"
              />
              <button
                type="button"
                class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 transition-colors hover:text-danger disabled:opacity-30"
                :disabled="questions.length <= 1"
                title="删除维度"
                @click="removeDim(idx)"
              >
                <Trash2 :size="11" />
              </button>
            </div>

            <a-textarea
              :value="q.instructions"
              :auto-size="{ minRows: 1, maxRows: 3 }"
              size="small"
              placeholder="输入该维度的判定或评分标准"
              @update:value="(v: string) => updateDim(idx, { instructions: v })"
            />

            <div class="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] text-ui-400">
              <a-tooltip title="计算综合总分时的占比权重，数值越大该维度影响越大">
                <div class="flex items-center gap-1">
                  <span>权重</span>
                  <a-input-number
                    :value="q.weight ?? 1"
                    :min="1"
                    :max="10"
                    size="small"
                    :style="{ width: '48px' }"
                    @update:value="(v: number | null) => updateDim(idx, { weight: Number(v) || 1 })"
                  />
                </div>
              </a-tooltip>
              <template v-if="q.type === 'score'">
                <div class="flex items-center gap-1">
                  <span>满分</span>
                  <a-input-number
                    :value="q.maxScore ?? ((q.levels ?? []).length || 5)"
                    :min="2"
                    :max="1000"
                    size="small"
                    :style="{ width: '56px' }"
                    @update:value="(v: number | null) => updateDim(idx, { maxScore: Math.max(2, Number(v) || 5) })"
                  />
                </div>
                <div class="flex items-center gap-1">
                  <span>及格</span>
                  <a-input-number
                    :value="q.minScore ?? 3.2"
                    :min="0"
                    :max="q.maxScore ?? ((q.levels ?? []).length || 5)"
                    :step="0.5"
                    size="small"
                    :style="{ width: '56px' }"
                    @update:value="(v: number | null) => updateDim(idx, { minScore: Math.max(0, Number(v) || 0) })"
                  />
                </div>
              </template>
              <button
                type="button"
                class="rounded-md px-1.5 py-0.5 text-[10px] transition-colors"
                :class="
                  q.required !== false
                    ? 'bg-accent/20 text-accent-hi'
                    : 'bg-[var(--overlay-faint)] text-ui-400'
                "
                title="开启后该维度不达标直接淘汰"
                @click="updateDim(idx, { required: q.required === false })"
              >
                {{ q.required !== false ? '必过' : '可选' }}
              </button>
            </div>

            <!-- 选项型维度：行内自定义选项 + 勾选算通过 -->
            <div v-if="q.type !== 'score'" class="flex flex-col gap-1.5">
              <div
                v-for="(opt, optIdx) in q.criteria ?? []"
                :key="optIdx"
                class="flex items-center gap-1"
              >
                <button
                  type="button"
                  class="flex h-5 shrink-0 items-center justify-center rounded px-1.5 text-[9.5px] transition-colors"
                  :class="
                    (q.passValues ?? []).includes(opt.key)
                      ? 'bg-success/20 text-success'
                      : 'bg-[var(--overlay-faint)] text-ui-500'
                  "
                  title="点击切换该选项是否算作通过"
                  @click="toggleDimPassValue(idx, opt.key)"
                >
                  过
                </button>
                <div class="w-[70px] shrink-0">
                  <a-input
                    :value="opt.key"
                    size="small"
                    placeholder="选项"
                    @update:value="(v: string) => updateDimChoice(idx, optIdx, 'key', v)"
                  />
                </div>
                <div class="min-w-0 flex-1">
                  <a-textarea
                    :value="opt.description"
                    :auto-size="{ minRows: 1, maxRows: 3 }"
                    size="small"
                    placeholder="说明"
                    class="resize-none"
                    @update:value="(v: string) => updateDimChoice(idx, optIdx, 'description', v)"
                  />
                </div>
                <button
                  v-if="(q.criteria?.length ?? 0) > 2"
                  type="button"
                  class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 transition-colors hover:bg-[var(--overlay-hover)] hover:text-danger"
                  title="删除选项"
                  @click="removeDimChoice(idx, optIdx)"
                >
                  <Trash2 :size="10" />
                </button>
              </div>
              <button
                type="button"
                class="flex h-5 items-center justify-center gap-1 rounded bg-[var(--overlay-faint)] text-[10px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click="addDimChoice(idx)"
              >
                <Plus :size="10" />
                <span>添加选项</span>
              </button>
            </div>
          </div>
        </div>

        <button
          type="button"
          class="flex h-6 items-center justify-center gap-1 rounded-lg bg-[var(--overlay-faint)] text-[10.5px] text-ui-400 transition-colors hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          @click="addDim"
        >
          <Plus :size="11" />
          <span>添加维度</span>
        </button>
      </div>

      <div class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2.5 py-1.5">
        <span class="shrink-0 text-[10.5px] text-ui-400">及格</span>
        <a-slider
          :value="threshold"
          :min="0"
          :max="1"
          :step="0.05"
          class="my-0 flex-1"
          @update:value="(v: number) => emit('update:threshold', v)"
        />
        <span class="mono w-9 shrink-0 text-right text-[11px] font-medium text-ui-100">
          {{ Math.round(threshold * 100) }}分
        </span>
      </div>
    </template>

    <!-- 批量精选 Top N（仅打分 / 多维模式） -->
    <div
      v-if="mode !== 'choice'"
      class="flex items-center justify-between px-0.5 text-[10.5px] text-ui-400"
    >
      <span>批量按分取 Top N（0 不限）</span>
      <a-input-number
        :value="topK"
        :min="0"
        :max="100"
        size="small"
        :style="{ width: '62px' }"
        class="mono"
        @update:value="(v: number | null) => emit('update:topK', Math.max(0, Math.round(Number(v) || 0)))"
      />
    </div>
  </div>
</template>
