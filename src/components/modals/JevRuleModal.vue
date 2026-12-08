<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { BookmarkPlus, Plus, Trash2 } from '@lucide/vue'
import {
  useSettingsStore,
  type JevJudgeTemplate,
  type JevTemplateQuestion,
} from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'

export interface JevRuleDraft {
  mode: 'noul' | 'choice' | 'score' | 'multi'
  instructions: string
  threshold: number
  minScore: number
  topK: number
  criteria: Array<{ key: string; description: string }>
  levels: string[]
  questions: JevTemplateQuestion[]
}

const props = defineProps<{
  open: boolean
  initial: JevRuleDraft
}>()

const emit = defineEmits<{
  (e: 'update:open', val: boolean): void
  (e: 'save', draft: JevRuleDraft, savedTemplateId?: string): void
}>()

const settings = useSettingsStore()
const toast = useToastStore()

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

const SCORE_SCALES: Record<number, string[]> = {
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

const draft = ref<JevRuleDraft>(cloneDraft(props.initial))
const saveAsTemplateOpen = ref(false)
const newTemplateName = ref('')

function cloneDraft(src: JevRuleDraft): JevRuleDraft {
  return JSON.parse(JSON.stringify(src)) as JevRuleDraft
}

watch(
  () => props.open,
  (val) => {
    if (val) {
      draft.value = cloneDraft(props.initial)
      saveAsTemplateOpen.value = false
      newTemplateName.value = ''
    }
  },
)

const scoreMax = computed(() => Math.max(2, draft.value.levels.length))

function applyScalePreset(n: 3 | 5 | 10) {
  draft.value.levels = [...SCORE_SCALES[n]]
  draft.value.minScore = n === 3 ? 2 : n === 5 ? 3.5 : 7
}

function addLevel() {
  const next = draft.value.levels.length + 1
  draft.value.levels.push(`${next}分：`)
}

function removeLevel(idx: number) {
  if (draft.value.levels.length <= 2) return
  draft.value.levels.splice(idx, 1)
  if (draft.value.minScore > draft.value.levels.length) {
    draft.value.minScore = draft.value.levels.length
  }
}

function addChoice() {
  const next = draft.value.criteria.length + 1
  draft.value.criteria.push({ key: `option_${next}`, description: '' })
}

function removeChoice(idx: number) {
  if (draft.value.criteria.length <= 2) return
  draft.value.criteria.splice(idx, 1)
}

function addDimension() {
  const next = draft.value.questions.length + 1
  draft.value.questions.push({
    key: `dim_${next}`,
    label: `维度 ${next}`,
    type: 'noul',
    instructions: '',
    threshold: 0.6,
    weight: 1,
    required: true,
  })
}

function removeDimension(idx: number) {
  if (draft.value.questions.length <= 1) return
  draft.value.questions.splice(idx, 1)
}

function onDimTypeChange(q: JevTemplateQuestion, nextType: 'noul' | 'choice' | 'score') {
  q.type = nextType
  if (nextType === 'choice' && (!q.criteria || q.criteria.length < 2)) {
    q.criteria = [
      { key: 'good', description: '符合要求' },
      { key: 'bad', description: '不符合要求' },
    ]
    q.passValues = ['good']
  }
  if (nextType === 'score' && (!q.levels || q.levels.length < 2)) {
    q.levels = [...SCORE_SCALES[5]]
    q.minScore = 3.2
  }
  if (nextType === 'noul' && typeof q.threshold !== 'number') {
    q.threshold = 0.6
  }
}

function handleSaveAsTemplate() {
  const name = newTemplateName.value.trim()
  if (!name) {
    toast.push('warning', '请先输入模板名称')
    return
  }
  const tpl: JevJudgeTemplate = {
    id: `tpl-${Date.now().toString(36)}`,
    name,
    mode: draft.value.mode,
    instructions: draft.value.instructions,
    threshold: draft.value.threshold,
    minScore: draft.value.minScore,
    topK: draft.value.topK,
    criteria: draft.value.criteria,
    levels: draft.value.levels,
    questions: draft.value.questions,
  }
  settings.saveJevTemplate(tpl)
  toast.push('success', `已保存为模板「${name}」`)
  emit('save', cloneDraft(draft.value), tpl.id)
  emit('update:open', false)
}

function handleConfirm() {
  emit('save', cloneDraft(draft.value))
  emit('update:open', false)
}
</script>

<template>
  <!-- Jev 规则精细编辑弹窗 -->
  <a-modal
    :open="open"
    title="编辑 Jev 判断规则"
    :width="620"
    :mask-closable="true"
    @cancel="emit('update:open', false)"
  >
    <div class="flex max-h-[68vh] flex-col gap-3 overflow-y-auto pr-1">
      <!-- 模式切换 + 批量 Top N -->
      <div class="flex items-center gap-2">
        <a-segmented
          v-model:value="draft.mode"
          :options="MODE_OPTIONS"
          size="small"
          class="flex-1"
          block
        />
        <div class="flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--overlay-faint)] px-2 py-1">
          <span class="text-[11px] text-ui-400">批量 Top N</span>
          <a-input-number
            v-model:value="draft.topK"
            :min="0"
            :max="100"
            size="small"
            class="w-16"
          />
        </div>
      </div>

      <!-- 非多维模式：判断问题 -->
      <div v-if="draft.mode !== 'multi'" class="space-y-1">
        <label class="text-[11.5px] text-ui-300">判断问题</label>
        <a-textarea
          v-model:value="draft.instructions"
          :auto-size="{ minRows: 2, maxRows: 4 }"
          size="small"
          placeholder="输入清晰的判断或评分要求"
        />
      </div>

      <!-- 是非模式 -->
      <div
        v-if="draft.mode === 'noul'"
        class="flex items-center gap-3 rounded-xl bg-[var(--overlay-faint)] px-3 py-2"
      >
        <span class="shrink-0 text-[11.5px] text-ui-300">通过概率阈值</span>
        <a-slider
          v-model:value="draft.threshold"
          :min="0"
          :max="1"
          :step="0.05"
          class="my-0 flex-1"
        />
        <span class="mono w-10 shrink-0 text-right text-[12px] font-medium text-ui-100">
          {{ Math.round(draft.threshold * 100) }}%
        </span>
      </div>

      <!-- 单选模式：互斥分类分支 -->
      <div v-else-if="draft.mode === 'choice'" class="space-y-1.5">
        <div class="flex items-center justify-between">
          <label class="text-[11.5px] text-ui-300">分类选项（每项对应一个路由分支）</label>
          <a-button size="small" type="link" @click="addChoice">添加选项</a-button>
        </div>
        <div class="flex flex-col gap-1.5">
          <div
            v-for="(opt, idx) in draft.criteria"
            :key="idx"
            class="flex items-center gap-1.5"
          >
            <a-input v-model:value="opt.key" size="small" class="w-32 shrink-0" placeholder="分支 key" />
            <a-input v-model:value="opt.description" size="small" class="min-w-0 flex-1" placeholder="该分类的判定标准" />
            <button
              type="button"
              class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-500 transition hover:text-danger disabled:opacity-30"
              :disabled="draft.criteria.length <= 2"
              @click="removeChoice(idx)"
            >
              <Trash2 :size="12" />
            </button>
          </div>
        </div>
      </div>

      <!-- 打分模式：连续期望分 + 评分标准 + 及格线 -->
      <div v-else-if="draft.mode === 'score'" class="space-y-2.5">
        <div class="flex items-center justify-between">
          <label class="text-[11.5px] text-ui-300">评分刻度（从低到高，返回连续期望分）</label>
          <div class="flex items-center gap-1">
            <a-button size="small" type="text" @click="applyScalePreset(3)">3分制</a-button>
            <a-button size="small" type="text" @click="applyScalePreset(5)">5分制</a-button>
            <a-button size="small" type="text" @click="applyScalePreset(10)">10分制</a-button>
            <a-button size="small" type="link" @click="addLevel">加一档</a-button>
          </div>
        </div>

        <div class="flex flex-col gap-1.5">
          <div
            v-for="(_, idx) in draft.levels"
            :key="idx"
            class="flex items-center gap-1.5"
          >
            <span class="mono flex h-6 w-8 shrink-0 items-center justify-center rounded-md bg-accent/15 text-[11px] font-medium text-accent-hi">
              {{ idx + 1 }}分
            </span>
            <a-input
              v-model:value="draft.levels[idx]"
              size="small"
              class="min-w-0 flex-1"
              :placeholder="`第 ${idx + 1} 档评分标准`"
            />
            <button
              type="button"
              class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-500 transition hover:text-danger disabled:opacity-30"
              :disabled="draft.levels.length <= 2"
              @click="removeLevel(idx)"
            >
              <Trash2 :size="12" />
            </button>
          </div>
        </div>

        <div class="flex items-center gap-3 rounded-xl bg-[var(--overlay-faint)] px-3 py-2">
          <span class="shrink-0 text-[11.5px] text-ui-300">及格分</span>
          <a-slider
            v-model:value="draft.minScore"
            :min="1"
            :max="scoreMax"
            :step="0.1"
            class="my-0 flex-1"
          />
          <span class="mono w-16 shrink-0 text-right text-[12px] font-medium text-ui-100">
            ≥ {{ draft.minScore.toFixed(1) }} / {{ scoreMax }}
          </span>
        </div>
      </div>

      <!-- 多维模式：加权综合分 -->
      <div v-else class="space-y-2.5">
        <div class="flex items-center gap-3 rounded-xl bg-[var(--overlay-faint)] px-3 py-2">
          <span class="shrink-0 text-[11.5px] text-ui-300">综合及格分</span>
          <a-slider
            v-model:value="draft.threshold"
            :min="0"
            :max="1"
            :step="0.05"
            class="my-0 flex-1"
          />
          <span class="mono w-14 shrink-0 text-right text-[12px] font-medium text-ui-100">
            ≥ {{ Math.round(draft.threshold * 100) }} 分
          </span>
        </div>

        <div class="flex items-center justify-between">
          <label class="text-[11.5px] text-ui-300">质检维度（单次请求并行评估）</label>
          <a-button size="small" type="link" @click="addDimension">
            <template #icon>
              <span class="inline-flex items-center justify-center"><Plus :size="12" /></span>
            </template>
            添加维度
          </a-button>
        </div>

        <div class="flex flex-col gap-2">
          <div
            v-for="(q, idx) in draft.questions"
            :key="idx"
            class="space-y-1.5 rounded-xl bg-[var(--overlay-faint)] p-2.5"
          >
            <div class="flex flex-wrap items-center gap-1.5">
              <a-input v-model:value="q.label" size="small" class="w-24 shrink-0" placeholder="维度名" />
              <a-input v-model:value="q.key" size="small" class="w-28 shrink-0" placeholder="英文 key" />
              <a-select
                :value="q.type"
                :options="DIM_TYPE_OPTIONS"
                size="small"
                class="w-20 shrink-0"
                @update:value="(v: 'noul' | 'choice' | 'score') => onDimTypeChange(q, v)"
              />
              <div class="flex items-center gap-1 text-[11px] text-ui-400">
                <span>权重</span>
                <a-input-number
                  v-model:value="q.weight"
                  :min="1"
                  :max="10"
                  size="small"
                  class="w-14"
                />
              </div>
              <button
                type="button"
                class="flex h-6 shrink-0 items-center justify-center rounded-md px-2 text-[10.5px] transition"
                :class="
                  q.required !== false
                    ? 'bg-accent/20 text-accent-hi'
                    : 'bg-[var(--overlay-soft)] text-ui-400'
                "
                @click="q.required = q.required === false"
              >
                必过
              </button>
              <div class="flex-1" />
              <button
                type="button"
                class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-500 transition hover:text-danger disabled:opacity-30"
                :disabled="draft.questions.length <= 1"
                @click="removeDimension(idx)"
              >
                <Trash2 :size="12" />
              </button>
            </div>

            <a-textarea
              v-model:value="q.instructions"
              :auto-size="{ minRows: 1, maxRows: 3 }"
              size="small"
              placeholder="输入该维度的判定或评分标准"
            />

            <!-- 子维度补充：打分及格分 / 单选通过项 -->
            <div v-if="q.type === 'score'" class="flex items-center gap-2 text-[11px] text-ui-400">
              <span>{{ (q.levels ?? []).length || 5 }}分制 · 及格分</span>
              <a-input-number
                v-model:value="q.minScore"
                :min="1"
                :max="Math.max(2, (q.levels ?? []).length || 5)"
                :step="0.2"
                size="small"
                class="w-16"
              />
            </div>
            <div v-else-if="q.type === 'choice' && q.criteria" class="flex flex-wrap items-center gap-1">
              <span class="text-[10.5px] text-ui-400">通过项：</span>
              <button
                v-for="opt in q.criteria"
                :key="opt.key"
                type="button"
                class="rounded-md px-1.5 py-0.5 text-[10.5px] transition"
                :class="
                  (q.passValues ?? []).includes(opt.key)
                    ? 'bg-success/20 text-success'
                    : 'bg-[var(--overlay-soft)] text-ui-400'
                "
                @click="
                  q.passValues = (q.passValues ?? []).includes(opt.key)
                    ? (q.passValues ?? []).filter((k) => k !== opt.key)
                    : [...(q.passValues ?? []), opt.key]
                "
              >
                {{ opt.key }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 另存为模板快捷条 -->
      <div
        v-if="saveAsTemplateOpen"
        class="flex items-center gap-2 rounded-xl bg-accent/10 px-3 py-2"
      >
        <a-input
          v-model:value="newTemplateName"
          size="small"
          class="flex-1"
          placeholder="输入新模板名称，保存到全局模板库"
          @press-enter="handleSaveAsTemplate"
        />
        <a-button size="small" type="primary" @click="handleSaveAsTemplate">确认保存</a-button>
        <a-button size="small" type="text" @click="saveAsTemplateOpen = false">取消</a-button>
      </div>
    </div>

    <template #footer>
      <div class="flex items-center justify-between">
        <a-button size="small" type="text" @click="saveAsTemplateOpen = !saveAsTemplateOpen">
          <template #icon>
            <span class="inline-flex items-center justify-center"><BookmarkPlus :size="13" /></span>
          </template>
          另存为模板
        </a-button>
        <div class="flex items-center gap-2">
          <a-button size="small" @click="emit('update:open', false)">取消</a-button>
          <a-button size="small" type="primary" @click="handleConfirm">应用规则</a-button>
        </div>
      </div>
    </template>
  </a-modal>
</template>
