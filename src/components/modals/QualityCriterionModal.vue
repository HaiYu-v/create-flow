<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Plus, Trash2 } from '@lucide/vue'
import { useSettingsStore } from '@/stores/useSettingsStore'

export type CriterionEvaluator = 'agent' | 'jev' | 'python' | 'human'
export type CriterionJudgeType = 'score' | 'choice'

export interface CriterionOptionItem {
  key: string
  description: string
}

export interface QualityCriterionItem {
  id: string
  label: string
  evaluator: CriterionEvaluator
  judgeType: CriterionJudgeType
  instructions: string
  maxScore: number
  minScore: number
  levels: string[]
  options: CriterionOptionItem[]
  passOptions: string[]
  pythonCode?: string
  jevModel?: string
  aiPreReview?: boolean
  weight: number
  required: boolean
}

const DEFAULT_PY_TEMPLATE = `import json, sys

payload = json.loads(sys.stdin.read() or "{}")
items = payload.get("items", [])
results = []
for idx, item in enumerate(items):
    text = item if isinstance(item, str) else json.dumps(item, ensure_ascii=False)
    ok = len(text.strip()) > 0
    results.append({
        "index": idx,
        "passed": ok,
        "score": 5 if ok else 1,
        "reason": "检测通过" if ok else "未通过检测"
    })
print(json.dumps({"results": results}, ensure_ascii=False))`

const SCORE_PRESETS: Record<number, string[]> = {
  5: [
    '1分：不合格，无法使用',
    '2分：存在明显问题',
    '3分：基本可用',
    '4分：质量优秀',
    '5分：精品水准',
  ],
  10: Array.from({ length: 10 }, (_, i) => `${i + 1}分`),
}

const props = defineProps<{
  open: boolean
  criterion: QualityCriterionItem | null
  isNew?: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  save: [item: QualityCriterionItem]
}>()

const settings = useSettingsStore()
const form = ref<QualityCriterionItem>(createEmpty())

function createEmpty(): QualityCriterionItem {
  return {
    id: `c-${Date.now().toString(36)}`,
    label: '',
    evaluator: 'agent',
    judgeType: 'score',
    instructions: '',
    maxScore: 5,
    minScore: 3.5,
    levels: [...SCORE_PRESETS[5]],
    options: [
      { key: '合格', description: '符合预期，可直接通过' },
      { key: '需修改', description: '存在小问题，建议调整' },
      { key: '不合格', description: '不满足要求，淘汰' },
    ],
    passOptions: ['合格'],
    pythonCode: DEFAULT_PY_TEMPLATE,
    jevModel: '',
    aiPreReview: true,
    weight: 1,
    required: true,
  }
}

watch(
  () => [props.open, props.criterion] as const,
  ([isOpen, item]) => {
    if (!isOpen) return
    if (item) {
      form.value = {
        ...createEmpty(),
        ...item,
        levels: item.levels?.length ? [...item.levels] : [...SCORE_PRESETS[5]],
        options: item.options?.length
          ? item.options.map((o) => ({ ...o }))
          : [
              { key: '合格', description: '符合预期' },
              { key: '不合格', description: '不符合预期' },
            ],
        passOptions: item.passOptions?.length ? [...item.passOptions] : [],
        pythonCode: item.pythonCode || DEFAULT_PY_TEMPLATE,
      }
    } else {
      form.value = createEmpty()
    }
  },
  { immediate: true },
)

const evaluatorOptions = [
  { label: 'AI 模型', value: 'agent' },
  { label: 'Jev 模型', value: 'jev' },
  { label: 'Python 脚本', value: 'python' },
  { label: '人工判断', value: 'human' },
]

const judgeTypeOptions = [
  { label: '打分', value: 'score' },
  { label: '选项', value: 'choice' },
]

const jevModelOptions = computed(() => {
  const globalModel = settings.jevConfig.model || 'gemini-decision-1'
  return [
    { value: '', label: `全局默认（${globalModel}）` },
    { value: 'gemini-decision-1', label: 'gemini-decision-1 (Gemini Decisions)' },
    { value: 'jev-latest', label: 'jev-latest (TypeSafe AI)' },
  ]
})

function applyScalePreset(n: 5 | 10 | 100) {
  form.value.maxScore = n
  form.value.minScore = n === 5 ? 3.5 : n === 10 ? 7 : 70
  if (SCORE_PRESETS[n]) {
    form.value.levels = [...SCORE_PRESETS[n]]
  }
}

function addLevel() {
  form.value.levels.push(`${form.value.levels.length + 1}分：`)
}

function removeLevel(idx: number) {
  if (form.value.levels.length <= 2) return
  form.value.levels.splice(idx, 1)
}

function addOption() {
  form.value.options.push({ key: `选项${form.value.options.length + 1}`, description: '' })
}

function removeOption(idx: number) {
  if (form.value.options.length <= 2) return
  const removed = form.value.options.splice(idx, 1)[0]
  if (removed) {
    form.value.passOptions = form.value.passOptions.filter((k) => k !== removed.key)
  }
}

function togglePassOption(key: string) {
  const set = new Set(form.value.passOptions)
  if (set.has(key)) set.delete(key)
  else set.add(key)
  form.value.passOptions = [...set]
}

function handleSave() {
  const cleanLabel = form.value.label.trim() || '未命名评分项'
  const cleanOptions = form.value.options
    .map((o) => ({ key: o.key.trim(), description: o.description.trim() }))
    .filter((o) => o.key)
  const validKeys = new Set(cleanOptions.map((o) => o.key))
  let cleanPassOptions = form.value.passOptions.filter((k) => validKeys.has(k))
  if (form.value.judgeType === 'choice' && cleanPassOptions.length === 0 && cleanOptions[0]) {
    cleanPassOptions = [cleanOptions[0].key]
  }
  emit('save', {
    ...form.value,
    label: cleanLabel,
    instructions: form.value.instructions.trim(),
    levels: form.value.levels.map((l) => l.trim()).filter(Boolean),
    options: cleanOptions,
    passOptions: cleanPassOptions,
  })
  emit('update:open', false)
}
</script>

<template>
  <a-modal
    :open="open"
    :title="isNew ? '新增评分项' : '编辑评分项'"
    :width="560"
    :mask-closable="false"
    destroy-on-close
    ok-text="保存"
    cancel-text="取消"
    @ok="handleSave"
    @cancel="emit('update:open', false)"
  >
    <div class="mt-3 flex flex-col gap-3">
      <!-- 名称 + 权重 + 必过 -->
      <div class="flex items-center gap-2">
        <a-input
          v-model:value="form.label"
          placeholder="评分项名称，例如：无水印、画质清晰度、文案合规"
          class="min-w-0 flex-1"
        />
        <div class="flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1 text-[12px]">
          <span class="text-ui-400">权重</span>
          <a-input-number
            v-model:value="form.weight"
            size="small"
            :min="1"
            :max="10"
            class="w-[54px]"
          />
        </div>
        <label class="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1.5 text-[12px]">
          <span class="text-ui-300">必过</span>
          <a-switch v-model:checked="form.required" size="small" />
        </label>
      </div>

      <!-- 判断方式（每项独立指定：AI / Jev / Py / 人工） -->
      <div class="flex items-center justify-between gap-3">
        <span class="shrink-0 text-[12px] text-ui-300">判断方式</span>
        <a-segmented
          v-model:value="form.evaluator"
          :options="evaluatorOptions"
          block
          class="flex-1"
        />
      </div>

      <!-- 评判形式（打分 / 选项） -->
      <div class="flex items-center justify-between gap-3">
        <span class="shrink-0 text-[12px] text-ui-300">评判形式</span>
        <a-segmented
          v-model:value="form.judgeType"
          :options="judgeTypeOptions"
          class="w-[200px]"
        />
        <div class="flex-1" />
      </div>

      <!-- 专属配置：Jev 模型 -->
      <div v-if="form.evaluator === 'jev'" class="flex items-center gap-3">
        <span class="shrink-0 text-[12px] text-ui-300">Jev 模型</span>
        <a-select
          v-model:value="form.jevModel"
          :options="jevModelOptions"
          class="flex-1"
        />
      </div>

      <!-- 专属配置：人工 AI 预审 -->
      <div
        v-if="form.evaluator === 'human'"
        class="flex items-center justify-between rounded-xl bg-amber-500/10 px-3 py-2 text-[12px]"
      >
        <span class="text-ui-200">人工审核前先由 AI 生成预审分与理由</span>
        <a-switch v-model:checked="form.aiPreReview" size="small" />
      </div>

      <!-- 评判标准说明 -->
      <div>
        <div class="mb-1 text-[12px] text-ui-300">评判标准</div>
        <a-textarea
          v-model:value="form.instructions"
          :rows="2"
          placeholder="说明该评分项的具体评判要点（AI、Jev 与人工审阅时都会参考）"
        />
      </div>

      <!-- 专属配置：Python 脚本代码 -->
      <div v-if="form.evaluator === 'python'">
        <div class="mb-1 flex items-center justify-between text-[12px] text-ui-300">
          <span>Python 判断脚本</span>
          <span class="text-[11px] text-ui-500">stdin 读 JSON，stdout 输出 results</span>
        </div>
        <a-textarea
          v-model:value="form.pythonCode"
          :rows="6"
          class="mono text-[11.5px]"
        />
      </div>

      <!-- 打分配置（满分、及格线、分档说明） -->
      <div v-if="form.judgeType === 'score'" class="flex flex-col gap-2 rounded-xl bg-[var(--overlay-soft)] p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-[12px]">
            <span class="text-ui-400">满分</span>
            <a-input-number v-model:value="form.maxScore" size="small" :min="2" :max="1000" class="w-[68px]" />
            <span class="text-ui-400">及格线</span>
            <a-input-number
              v-model:value="form.minScore"
              size="small"
              :min="0"
              :max="form.maxScore"
              :step="0.5"
              class="w-[68px]"
            />
          </div>
          <div class="flex items-center gap-1">
            <a-button size="small" type="text" @click="applyScalePreset(5)">5分制</a-button>
            <a-button size="small" type="text" @click="applyScalePreset(10)">10分制</a-button>
            <a-button size="small" type="text" @click="applyScalePreset(100)">百分制</a-button>
          </div>
        </div>

        <div class="flex flex-col gap-1.5">
          <div
            v-for="(_, idx) in form.levels"
            :key="idx"
            class="flex items-center gap-1.5"
          >
            <a-input
              v-model:value="form.levels[idx]"
              size="small"
              placeholder="分档说明，如：3分：基本可用"
              class="flex-1"
            />
            <button
              type="button"
              class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-400 transition hover:bg-danger/15 hover:text-danger"
              :disabled="form.levels.length <= 2"
              @click="removeLevel(idx)"
            >
              <Trash2 :size="12" />
            </button>
          </div>
          <a-button size="small" type="dashed" block @click="addLevel">
            <template #icon>
              <span class="inline-flex items-center justify-center"><Plus :size="12" /></span>
            </template>
            添加分档说明
          </a-button>
        </div>
      </div>

      <!-- 选项配置（选项列表 + 标记通过项） -->
      <div v-else class="flex flex-col gap-1.5 rounded-xl bg-[var(--overlay-soft)] p-3">
        <div class="mb-0.5 flex items-center justify-between text-[11.5px] text-ui-400">
          <span>选项列表</span>
          <span>勾选视为「通过」的选项</span>
        </div>
        <div
          v-for="(opt, idx) in form.options"
          :key="idx"
          class="flex items-center gap-1.5"
        >
          <a-checkbox
            :checked="form.passOptions.includes(opt.key)"
            @change="togglePassOption(opt.key)"
          />
          <a-input
            v-model:value="opt.key"
            size="small"
            placeholder="选项名"
            class="w-[100px] shrink-0"
          />
          <a-input
            v-model:value="opt.description"
            size="small"
            placeholder="判断说明"
            class="min-w-0 flex-1"
          />
          <button
            type="button"
            class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-400 transition hover:bg-danger/15 hover:text-danger"
            :disabled="form.options.length <= 2"
            @click="removeOption(idx)"
          >
            <Trash2 :size="12" />
          </button>
        </div>
        <a-button size="small" type="dashed" block @click="addOption">
          <template #icon>
            <span class="inline-flex items-center justify-center"><Plus :size="12" /></span>
          </template>
          添加选项
        </a-button>
      </div>
    </div>
  </a-modal>
</template>
