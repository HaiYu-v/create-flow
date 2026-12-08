<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Eye, EyeOff, GitFork, Layers, Pencil, Plus, Trash2 } from '@lucide/vue'
import { useCredentialStore } from '@/stores/useCredentialStore'
import {
  createDefaultJevConfig,
  useSettingsStore,
  type JevJudgeTemplate,
  type JevTemplateQuestion,
} from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'

const settings = useSettingsStore()
const credentials = useCredentialStore()
const toast = useToastStore()

const endpoint = ref(settings.jevConfig.endpoint)
const model = ref(settings.jevConfig.model)
const apiKeyEnv = ref(settings.jevConfig.apiKeyEnv || 'TYPESAFE_API_KEY')
const newKey = ref('')
const revealKey = ref(false)
const pendingDeleteKey = ref(false)
const saving = ref(false)

onMounted(() => {
  void credentials.refresh()
})

watch(
  () => settings.jevConfig,
  (cfg) => {
    endpoint.value = cfg.endpoint
    model.value = cfg.model
    apiKeyEnv.value = cfg.apiKeyEnv || 'TYPESAFE_API_KEY'
  },
  { deep: true },
)

const keyPreview = computed(() =>
  apiKeyEnv.value.trim() ? credentials.previewOf(apiKeyEnv.value.trim()) : '',
)

const keyHint = computed(() => {
  const envName = apiKeyEnv.value.trim() || 'TYPESAFE_API_KEY'
  if (pendingDeleteKey.value) return `保存后将清除已保存密钥，改用环境变量 ${envName}`
  if (newKey.value.trim()) return keyPreview.value ? '保存后将替换已保存的 API Key' : '保存后将加密写入本机密钥库'
  if (keyPreview.value) return `已保存密钥（${keyPreview.value}）`
  return `未配置时将自动读取环境变量 ${envName}`
})

const PRESETS = [
  {
    id: 'gemini',
    label: 'Gemini Decisions',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/decisions',
    model: 'gemini-decision-1',
    apiKeyEnv: 'GEMINI_DECISION_API_KEY',
  },
  {
    id: 'typesafe',
    label: 'TypeSafe AI Jev',
    endpoint: 'https://api.typesafe.ai/v1/systemone',
    model: 'jev-latest',
    apiKeyEnv: 'TYPESAFE_API_KEY',
  },
] as const

function applyPreset(preset: (typeof PRESETS)[number]) {
  endpoint.value = preset.endpoint
  model.value = preset.model
  apiKeyEnv.value = preset.apiKeyEnv
  pendingDeleteKey.value = false
}

function resetDefaults() {
  const defaults = createDefaultJevConfig()
  endpoint.value = defaults.endpoint
  model.value = defaults.model
  apiKeyEnv.value = defaults.apiKeyEnv
}

async function save() {
  if (saving.value) return
  const nextEndpoint = endpoint.value.trim() || 'https://api.typesafe.ai/v1/systemone'
  const nextModel = model.value.trim() || 'jev-latest'
  const nextEnv = apiKeyEnv.value.trim() || 'TYPESAFE_API_KEY'

  saving.value = true
  try {
    if (pendingDeleteKey.value && keyPreview.value) {
      await credentials.remove(nextEnv)
    } else if (newKey.value.trim()) {
      await credentials.save(nextEnv, newKey.value.trim())
    }
    settings.saveJevConfig({
      endpoint: nextEndpoint,
      model: nextModel,
      apiKeyEnv: nextEnv,
    })
    newKey.value = ''
    pendingDeleteKey.value = false
    revealKey.value = false
    toast.push('success', '已保存 Jev API 配置')
  } catch (err) {
    toast.push('error', '保存失败', err instanceof Error ? err.message : String(err))
  } finally {
    saving.value = false
  }
}

/* ---------- 模板管理 ---------- */
function modeLabel(m: JevJudgeTemplate['mode']): string {
  if (m === 'choice') return '单选'
  if (m === 'score') return '打分'
  if (m === 'multi') return '多维'
  return '是非'
}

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

const templates = computed(() => settings.jevConfig.templates ?? [])
const editingTpl = ref<JevJudgeTemplate | null>(null)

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

function startNewTemplate() {
  editingTpl.value = {
    id: `tpl-${Date.now().toString(36)}`,
    name: '',
    mode: 'score',
    instructions: '',
    threshold: 0.7,
    minScore: 3.5,
    topK: 0,
    criteria: [
      { key: 'documentary', description: '真实摄影或自然纪实画面' },
      { key: 'commercial', description: '商业广告或白底产品图' },
    ],
    levels: [...SCORE_SCALES[5]],
    questions: [
      {
        key: 'dim_1',
        label: '维度 1',
        type: 'noul',
        instructions: '',
        threshold: 0.6,
        weight: 1,
        required: true,
      },
    ],
  }
}

function startEditTemplate(tpl: JevJudgeTemplate) {
  const clone = JSON.parse(JSON.stringify(tpl)) as JevJudgeTemplate
  if (!clone.criteria || clone.criteria.length < 2) {
    clone.criteria = [
      { key: 'documentary', description: '真实摄影或自然纪实画面' },
      { key: 'commercial', description: '商业广告或白底产品图' },
    ]
  }
  if (!clone.levels || clone.levels.length < 2) {
    clone.levels = [...SCORE_SCALES[5]]
  }
  if (!clone.questions || clone.questions.length === 0) {
    clone.questions = [
      {
        key: 'dim_1',
        label: '维度 1',
        type: 'noul',
        instructions: '',
        threshold: 0.6,
        weight: 1,
        required: true,
      },
    ]
  }
  if (typeof clone.threshold !== 'number') clone.threshold = 0.7
  if (typeof clone.minScore !== 'number') clone.minScore = Math.min(3.5, clone.levels.length)
  if (typeof clone.topK !== 'number') clone.topK = 0
  if (typeof clone.instructions !== 'string') clone.instructions = ''
  editingTpl.value = clone
}

function cancelEditTemplate() {
  editingTpl.value = null
}

function applyDraftScale(n: 3 | 5 | 10) {
  if (!editingTpl.value) return
  editingTpl.value.levels = [...SCORE_SCALES[n]]
  editingTpl.value.minScore = n === 3 ? 2 : n === 5 ? 3.5 : 7
}

function addDraftChoice() {
  if (!editingTpl.value) return
  const list = editingTpl.value.criteria ?? []
  list.push({ key: `option_${list.length + 1}`, description: '' })
  editingTpl.value.criteria = list
}

function removeDraftChoice(idx: number) {
  if (!editingTpl.value?.criteria || editingTpl.value.criteria.length <= 2) return
  editingTpl.value.criteria.splice(idx, 1)
}

function addDraftLevel() {
  if (!editingTpl.value) return
  const list = editingTpl.value.levels ?? []
  list.push(`${list.length + 1}分：`)
  editingTpl.value.levels = list
}

function removeDraftLevel(idx: number) {
  if (!editingTpl.value?.levels || editingTpl.value.levels.length <= 2) return
  editingTpl.value.levels.splice(idx, 1)
  if ((editingTpl.value.minScore ?? 1) > editingTpl.value.levels.length) {
    editingTpl.value.minScore = editingTpl.value.levels.length
  }
}

function addDraftDimension() {
  if (!editingTpl.value) return
  const list = editingTpl.value.questions ?? []
  const nextIdx = list.length + 1
  list.push({
    key: `dim_${nextIdx}`,
    label: `维度 ${nextIdx}`,
    type: 'noul',
    instructions: '',
    threshold: 0.6,
    weight: 1,
    required: true,
  })
  editingTpl.value.questions = list
}

function removeDraftDimension(idx: number) {
  if (!editingTpl.value?.questions || editingTpl.value.questions.length <= 1) return
  editingTpl.value.questions.splice(idx, 1)
}

function onDimensionTypeChange(q: JevTemplateQuestion, nextType: 'noul' | 'choice' | 'score') {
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

function saveEditingTemplate() {
  const tpl = editingTpl.value
  if (!tpl) return
  const name = tpl.name.trim()
  if (!name) {
    toast.push('warning', '请填写模板名称')
    return
  }
  if (tpl.mode === 'multi') {
    const valid = (tpl.questions ?? []).filter((q) => q.instructions.trim())
    if (valid.length === 0) {
      toast.push('warning', '多维模板至少需要 1 个带判定标准的维度')
      return
    }
    tpl.questions = valid.map((q, idx) => ({
      ...q,
      key: q.key.trim() || `dim_${idx + 1}`,
      label: q.label.trim() || q.key.trim() || `维度 ${idx + 1}`,
      instructions: q.instructions.trim(),
    }))
  } else if (!tpl.instructions?.trim()) {
    toast.push('warning', '请填写判断问题')
    return
  }

  settings.saveJevTemplate({ ...tpl, name })
  editingTpl.value = null
  toast.push('success', `已保存模板「${name}」`)
}

function deleteTemplate(tpl: JevJudgeTemplate) {
  settings.removeJevTemplate(tpl.id)
  if (editingTpl.value?.id === tpl.id) editingTpl.value = null
  toast.push('success', `已删除模板「${tpl.name}」`)
}

function handleResetTemplates() {
  settings.resetJevTemplates()
  editingTpl.value = null
  toast.push('success', '已恢复默认判断模板')
}

function templateSummary(tpl: JevJudgeTemplate): string {
  if (tpl.mode === 'multi') {
    const dims = tpl.questions ?? []
    const th = Math.round((tpl.threshold ?? 0.7) * 100)
    return `${dims.length} 维度 · 及格 ${th} 分 · ${dims.map((d) => d.label || d.key).join(' / ')}`
  }
  if (tpl.mode === 'score') {
    const max = Math.max(2, tpl.levels?.length ?? 5)
    return `${max}分制 · ≥ ${tpl.minScore ?? 3.5}分通过 · ${tpl.instructions?.trim() || '未填写说明'}`
  }
  return tpl.instructions?.trim() || '未填写判断问题'
}
</script>

<template>
  <!-- Jev 官方判断 API 全局配置与模板管理 -->
  <div class="space-y-4">
    <!-- 区域一：API 配置 -->
    <div class="space-y-2.5">
      <!-- 顶部标题与状态 -->
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="flex size-6 items-center justify-center rounded-lg bg-accent/15 text-accent-hi">
            <GitFork :size="13" />
          </span>
          <span class="text-[12.5px] font-medium text-ui-100">Jev 判断 API</span>
          <span
            class="size-1.5 rounded-full"
            :class="keyPreview ? 'bg-success' : 'bg-warn'"
            :title="keyPreview ? 'API 密钥已配置' : '尚未配置 API 密钥'"
          />
        </div>
        <a-button size="small" type="text" @click="resetDefaults">恢复默认</a-button>
      </div>

      <!-- 快捷预设切换 -->
      <div class="flex items-center gap-1.5">
        <button
          v-for="preset in PRESETS"
          :key="preset.id"
          type="button"
          class="rounded-lg px-2.5 py-1 text-[11px] transition"
          :class="
            model.trim() === preset.model
              ? 'bg-accent/15 font-medium text-accent-hi'
              : 'bg-[var(--overlay-faint)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
          "
          @click="applyPreset(preset)"
        >
          {{ preset.label }}（{{ preset.model }}）
        </button>
      </div>

      <!-- 配置表单 -->
      <div class="space-y-2.5 rounded-xl bg-[var(--overlay-faint)] p-3">
        <div class="space-y-1">
          <label class="text-[11px] text-ui-300">API 地址</label>
          <a-input
            v-model:value="endpoint"
            size="small"
            placeholder="https://api.typesafe.ai/v1/systemone"
          />
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div class="space-y-1">
            <label class="text-[11px] text-ui-300">默认模型</label>
            <a-input
              v-model:value="model"
              size="small"
              placeholder="jev-latest"
            />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-ui-300">密钥凭据名</label>
            <a-input
              v-model:value="apiKeyEnv"
              size="small"
              placeholder="TYPESAFE_API_KEY"
            />
          </div>
        </div>

        <div class="space-y-1">
          <div class="flex items-center justify-between">
            <label class="text-[11px] text-ui-300">API Key</label>
            <button
              v-if="keyPreview && !pendingDeleteKey"
              type="button"
              class="text-[10.5px] text-ui-400 transition hover:text-danger"
              @click="pendingDeleteKey = true; newKey = ''"
            >
              清除已存密钥
            </button>
            <button
              v-else-if="pendingDeleteKey"
              type="button"
              class="text-[10.5px] text-accent-hi transition hover:underline"
              @click="pendingDeleteKey = false"
            >
              撤销清除
            </button>
          </div>
          <div class="flex items-center gap-1.5">
            <a-input
              v-model:value="newKey"
              :type="revealKey ? 'text' : 'password'"
              size="small"
              :disabled="pendingDeleteKey"
              :placeholder="keyPreview ? `${keyPreview}（留空保持不变）` : 'jv_live_...'"
              class="flex-1"
            />
            <button
              type="button"
              class="flex size-7 shrink-0 items-center justify-center rounded-md bg-[var(--overlay-soft)] text-ui-400 transition hover:text-ui-100"
              :title="revealKey ? '隐藏密钥' : '显示密钥'"
              @click="revealKey = !revealKey"
            >
              <EyeOff v-if="revealKey" :size="13" />
              <Eye v-else :size="13" />
            </button>
          </div>
          <p class="text-[10.5px] text-ui-500">{{ keyHint }}</p>
        </div>

        <div class="flex justify-end pt-0.5">
          <a-button type="primary" size="small" :loading="saving" @click="save">
            保存配置
          </a-button>
        </div>
      </div>
    </div>

    <!-- 区域二：质检 / 判断模板管理 -->
    <div class="space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="flex size-6 items-center justify-center rounded-lg bg-accent/15 text-accent-hi">
            <Layers :size="13" />
          </span>
          <span class="text-[12.5px] font-medium text-ui-100">判断模板</span>
          <span class="rounded-md bg-[var(--overlay-faint)] px-1.5 py-0.5 text-[10px] text-ui-400">
            {{ templates.length }}
          </span>
        </div>
        <div class="flex items-center gap-1">
          <a-button size="small" type="text" @click="handleResetTemplates">恢复默认</a-button>
          <a-button size="small" type="primary" @click="startNewTemplate">
            <template #icon>
              <span class="inline-flex items-center justify-center">
                <Plus :size="12" />
              </span>
            </template>
            新建模板
          </a-button>
        </div>
      </div>

      <!-- 模板列表 -->
      <div v-if="templates.length > 0" class="flex flex-col gap-1.5">
        <div
          v-for="tpl in templates"
          :key="tpl.id"
          class="flex items-center justify-between gap-2 rounded-xl px-3 py-2 transition"
          :class="
            editingTpl?.id === tpl.id
              ? 'bg-accent/15'
              : 'bg-[var(--overlay-faint)] hover:bg-[var(--overlay-hover)]'
          "
        >
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <span class="truncate text-[12px] font-medium text-ui-100">{{ tpl.name }}</span>
              <span class="shrink-0 rounded-md bg-accent/15 px-1.5 py-0.5 text-[10px] text-accent-hi">
                {{ modeLabel(tpl.mode) }}
              </span>
            </div>
            <p class="mt-0.5 truncate text-[10.5px] text-ui-400">
              {{ templateSummary(tpl) }}
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
              title="编辑模板"
              @click="startEditTemplate(tpl)"
            >
              <Pencil :size="12" />
            </button>
            <button
              type="button"
              class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-danger"
              title="删除模板"
              @click="deleteTemplate(tpl)"
            >
              <Trash2 :size="12" />
            </button>
          </div>
        </div>
      </div>
      <div
        v-else
        class="rounded-xl bg-[var(--overlay-faint)] py-4 text-center text-[11px] text-ui-500"
      >
        暂无模板，点击右上角「新建模板」添加
      </div>

      <!-- 模板编辑表单 -->
      <div v-if="editingTpl" class="space-y-2.5 rounded-xl bg-[var(--overlay-faint)] p-3">
        <div class="grid grid-cols-2 gap-2">
          <div class="space-y-1">
            <label class="text-[11px] text-ui-300">模板名称</label>
            <a-input
              v-model:value="editingTpl.name"
              size="small"
              placeholder="例如：纪录片素材质检"
            />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-ui-300">判断模式</label>
            <a-segmented
              v-model:value="editingTpl.mode"
              :options="MODE_OPTIONS"
              size="small"
              block
            />
          </div>
        </div>

        <!-- 非多维模式：单问题 -->
        <div v-if="editingTpl.mode !== 'multi'" class="space-y-1">
          <label class="text-[11px] text-ui-300">判断问题</label>
          <a-textarea
            v-model:value="editingTpl.instructions"
            :auto-size="{ minRows: 2, maxRows: 4 }"
            size="small"
            placeholder="输入判断标准"
          />
        </div>

        <!-- 是非模式：阈值 -->
        <div
          v-if="editingTpl.mode === 'noul'"
          class="flex items-center gap-2 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1.5"
        >
          <span class="shrink-0 text-[11px] text-ui-400">通过阈值</span>
          <a-slider
            v-model:value="editingTpl.threshold"
            :min="0"
            :max="1"
            :step="0.05"
            class="my-0 flex-1"
          />
          <span class="mono w-9 shrink-0 text-right text-[11px] text-ui-200">
            {{ Math.round((editingTpl.threshold ?? 0.5) * 100) }}%
          </span>
        </div>

        <!-- 单选模式：选项 -->
        <div v-else-if="editingTpl.mode === 'choice'" class="space-y-1.5">
          <label class="text-[11px] text-ui-300">选项列表</label>
          <div
            v-for="(opt, idx) in editingTpl.criteria"
            :key="idx"
            class="flex items-center gap-1.5"
          >
            <a-input v-model:value="opt.key" size="small" class="w-28 shrink-0" placeholder="选项 key" />
            <a-input v-model:value="opt.description" size="small" class="min-w-0 flex-1" placeholder="判定说明" />
            <button
              type="button"
              class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-500 transition hover:text-danger disabled:opacity-30"
              :disabled="(editingTpl.criteria?.length ?? 0) <= 2"
              @click="removeDraftChoice(idx)"
            >
              <Trash2 :size="12" />
            </button>
          </div>
          <a-button size="small" type="dashed" block @click="addDraftChoice">添加选项</a-button>
        </div>

        <!-- 打分模式：连续期望分 + 评分标准 + 及格分 -->
        <div v-else-if="editingTpl.mode === 'score'" class="space-y-2">
          <div class="flex items-center justify-between">
            <label class="text-[11px] text-ui-300">评分刻度（从低到高）</label>
            <div class="flex items-center gap-1">
              <a-button size="small" type="text" @click="applyDraftScale(3)">3分制</a-button>
              <a-button size="small" type="text" @click="applyDraftScale(5)">5分制</a-button>
              <a-button size="small" type="text" @click="applyDraftScale(10)">10分制</a-button>
              <a-button size="small" type="link" @click="addDraftLevel">加一档</a-button>
            </div>
          </div>
          <div class="flex flex-col gap-1.5">
            <div
              v-for="(_, idx) in editingTpl.levels"
              :key="idx"
              class="flex items-center gap-1.5"
            >
              <span class="mono flex h-6 w-8 shrink-0 items-center justify-center rounded-md bg-accent/15 text-[10.5px] font-medium text-accent-hi">
                {{ idx + 1 }}分
              </span>
              <a-input
                v-model:value="editingTpl.levels![idx]"
                size="small"
                class="min-w-0 flex-1"
                :placeholder="`第 ${idx + 1} 档评分标准`"
              />
              <button
                type="button"
                class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-500 transition hover:text-danger disabled:opacity-30"
                :disabled="(editingTpl.levels?.length ?? 0) <= 2"
                @click="removeDraftLevel(idx)"
              >
                <Trash2 :size="12" />
              </button>
            </div>
          </div>
          <div class="flex items-center gap-2 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1.5">
            <span class="shrink-0 text-[11px] text-ui-400">及格分</span>
            <a-slider
              v-model:value="editingTpl.minScore"
              :min="1"
              :max="Math.max(2, editingTpl.levels?.length ?? 5)"
              :step="0.1"
              class="my-0 flex-1"
            />
            <span class="mono w-14 shrink-0 text-right text-[11px] text-ui-200">
              ≥ {{ (editingTpl.minScore ?? 3.5).toFixed(1) }} / {{ Math.max(2, editingTpl.levels?.length ?? 5) }}
            </span>
          </div>
        </div>

        <!-- 多维模式：维度列表 -->
        <div v-else class="space-y-1.5">
          <div class="flex items-center gap-2 rounded-lg bg-[var(--overlay-soft)] px-2.5 py-1.5">
            <span class="shrink-0 text-[11px] text-ui-400">综合及格分</span>
            <a-slider
              v-model:value="editingTpl.threshold"
              :min="0"
              :max="1"
              :step="0.05"
              class="my-0 flex-1"
            />
            <span class="mono w-12 shrink-0 text-right text-[11px] text-ui-200">
              ≥ {{ Math.round((editingTpl.threshold ?? 0.7) * 100) }}分
            </span>
          </div>
          <div class="flex items-center justify-between">
            <label class="text-[11px] text-ui-300">质检维度</label>
            <a-button size="small" type="link" @click="addDraftDimension">添加维度</a-button>
          </div>
          <div class="flex flex-col gap-1.5">
            <div
              v-for="(q, idx) in editingTpl.questions"
              :key="idx"
              class="space-y-1.5 rounded-lg bg-[var(--overlay-soft)] p-2"
            >
              <div class="flex flex-wrap items-center gap-1.5">
                <a-input
                  v-model:value="q.label"
                  size="small"
                  class="w-24 shrink-0"
                  placeholder="维度名"
                />
                <a-input
                  v-model:value="q.key"
                  size="small"
                  class="w-24 shrink-0"
                  placeholder="英文 key"
                />
                <a-select
                  :value="q.type"
                  :options="DIM_TYPE_OPTIONS"
                  size="small"
                  class="w-20 shrink-0"
                  @update:value="(v: 'noul' | 'choice' | 'score') => onDimensionTypeChange(q, v)"
                />
                <div class="flex items-center gap-1 text-[10.5px] text-ui-400">
                  <span>权重</span>
                  <a-input-number v-model:value="q.weight" :min="1" :max="10" size="small" class="w-12" />
                </div>
                <button
                  type="button"
                  class="flex h-6 shrink-0 items-center justify-center rounded-md px-2 text-[10.5px] transition"
                  :class="
                    q.required !== false
                      ? 'bg-accent/20 text-accent-hi'
                      : 'bg-[var(--overlay-faint)] text-ui-400'
                  "
                  @click="q.required = q.required === false"
                >
                  必过
                </button>
                <div class="flex-1" />
                <button
                  type="button"
                  class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-500 transition hover:text-danger disabled:opacity-30"
                  :disabled="(editingTpl.questions?.length ?? 0) <= 1"
                  @click="removeDraftDimension(idx)"
                >
                  <Trash2 :size="12" />
                </button>
              </div>
              <a-textarea
                v-model:value="q.instructions"
                :auto-size="{ minRows: 1, maxRows: 3 }"
                size="small"
                placeholder="输入该维度的判定标准"
              />
            </div>
          </div>
        </div>

        <div class="flex items-center justify-between pt-1">
          <div class="flex items-center gap-1.5 text-[11px] text-ui-400">
            <span>批量 Top N</span>
            <a-input-number v-model:value="editingTpl.topK" :min="0" :max="100" size="small" class="w-16" />
          </div>
          <div class="flex gap-1.5">
            <a-button size="small" @click="cancelEditTemplate">取消</a-button>
            <a-button size="small" type="primary" @click="saveEditingTemplate">保存模板</a-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
