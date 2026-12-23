<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  Bot,
  ChevronDown,
  Code2,
  Copy,
  Eye,
  EyeOff,
  FolderPlus,
  GitFork,
  Layers,
  Plus,
  Sparkles,
  Trash2,
  UserCheck,
} from '@lucide/vue'
import NodeAiConfigButton, { type AiConfigModelPayload } from '@/components/common/NodeAiConfigButton.vue'
import {
  jevTemplateToQualityTemplate,
  type QualityJudgePresetTemplate,
} from '@/data/qualityJudgeTemplates'
import { aiGenerateJevRule } from '@/services/agentApi'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { createDefaultJevConfig, useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import {
  appendChildInTree,
  collectLeafCriteria,
  flattenCriteriaTree,
  patchCriterionInTree,
  removeCriterionInTree,
  type CriterionEvaluator,
  type FlatCriterionRow,
  type QualityCriterionItem,
} from '@/types/qualityJudge'

const settings = useSettingsStore()
const credentials = useCredentialStore()
const toast = useToastStore()

const endpoint = ref(settings.jevConfig.endpoint)
const model = ref(settings.jevConfig.model)
const apiKeyEnv = ref(settings.jevConfig.apiKeyEnv || 'GEMINI_DECISION_API_KEY')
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
    apiKeyEnv.value = cfg.apiKeyEnv || 'GEMINI_DECISION_API_KEY'
  },
  { deep: true },
)

const keyPreview = computed(() =>
  apiKeyEnv.value.trim() ? credentials.previewOf(apiKeyEnv.value.trim()) : '',
)

const keyHint = computed(() => {
  const envName = apiKeyEnv.value.trim() || 'GEMINI_DECISION_API_KEY'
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
  const defaults = createDefaultJevConfig()
  const nextEndpoint = endpoint.value.trim() || defaults.endpoint
  const nextModel = model.value.trim() || defaults.model
  const nextEnv = apiKeyEnv.value.trim() || defaults.apiKeyEnv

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

/* ---------- 统一判断模板管理（质量评判 / 判断器 / Jev 判断共用） ---------- */
const EVALUATOR_OPTIONS = [
  { label: 'AI', value: 'agent' },
  { label: 'Jev', value: 'jev' },
  { label: 'Py', value: 'python' },
  { label: '人工', value: 'human' },
]

const JUDGE_TYPE_OPTIONS = [
  { label: '打分', value: 'score' },
  { label: '选项', value: 'choice' },
]

const templates = computed<QualityJudgePresetTemplate[]>(() => settings.judgeTemplates ?? [])
const editingTpl = ref<QualityJudgePresetTemplate | null>(null)
const isCreatingNew = ref(false)
const expandedCriterionId = ref<string | null>(null)

const editingFlatRows = computed<FlatCriterionRow[]>(() =>
  editingTpl.value ? flattenCriteriaTree(editingTpl.value.criteria) : [],
)

function evaluatorMeta(ev: CriterionEvaluator) {
  if (ev === 'python') return { label: 'Py', cls: 'bg-sky-500/20 text-sky-300' }
  if (ev === 'jev') return { label: 'Jev', cls: 'bg-teal-500/20 text-teal-300' }
  if (ev === 'human') return { label: '人工', cls: 'bg-amber-500/20 text-amber-300' }
  return { label: 'AI', cls: 'bg-violet-500/20 text-violet-300' }
}

function evaluatorsOf(tpl: QualityJudgePresetTemplate): CriterionEvaluator[] {
  const set = new Set<CriterionEvaluator>()
  for (const c of tpl.criteria ?? []) set.add(c.evaluator)
  return [...set]
}

function templateSummary(tpl: QualityJudgePresetTemplate): string {
  const leaves = collectLeafCriteria(tpl.criteria ?? [])
  const labelPreview = leaves.map((l) => l.item.label).slice(0, 4).join(' / ')
  return `${leaves.length} 项 · 及格 ${tpl.passThreshold}%${labelPreview ? ` · ${labelPreview}` : ''}`
}

function makeCriterion(label: string, evaluator: CriterionEvaluator = 'jev', isChild = false): QualityCriterionItem {
  return {
    id: `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    label,
    evaluator,
    inheritEvaluator: isChild,
    judgeType: 'score',
    instructions: '',
    maxScore: 5,
    minScore: 3.5,
    levels: ['1分：不合格', '2分：较差', '3分：基本可用', '4分：优秀', '5分：精品'],
    options: [
      { key: '通过', description: '符合要求' },
      { key: '不通过', description: '不符合要求' },
    ],
    passOptions: ['通过'],
    weight: 1,
    required: true,
  }
}

function toggleEditTemplate(tpl: QualityJudgePresetTemplate) {
  if (!isCreatingNew.value && editingTpl.value?.id === tpl.id) {
    editingTpl.value = null
    expandedCriterionId.value = null
    return
  }
  startEditTemplate(tpl)
}

function startNewTemplate() {
  isCreatingNew.value = true
  const first = makeCriterion('核心评判', 'jev', false)
  editingTpl.value = {
    id: `tpl-${Date.now().toString(36)}`,
    name: '',
    tag: '自定义',
    description: '',
    passThreshold: 70,
    custom: true,
    criteria: [first],
  }
  expandedCriterionId.value = first.id
}

function startEditTemplate(tpl: QualityJudgePresetTemplate) {
  isCreatingNew.value = false
  editingTpl.value = JSON.parse(JSON.stringify(tpl)) as QualityJudgePresetTemplate
  expandedCriterionId.value = null
}

function duplicateTemplate(tpl: QualityJudgePresetTemplate) {
  startEditTemplate(tpl)
  if (!editingTpl.value) return
  isCreatingNew.value = true
  editingTpl.value.id = `tpl-${Date.now().toString(36)}`
  editingTpl.value.name = `${tpl.name}（副本）`
  editingTpl.value.custom = true
}

function cancelEditTemplate() {
  editingTpl.value = null
  expandedCriterionId.value = null
}

function patchCriterion(id: string, patch: Partial<QualityCriterionItem>) {
  if (!editingTpl.value) return
  editingTpl.value.criteria = patchCriterionInTree(editingTpl.value.criteria, id, patch)
}

function addTopCriterion() {
  if (!editingTpl.value) return
  const item = makeCriterion(`评分项 ${editingTpl.value.criteria.length + 1}`, 'jev', false)
  editingTpl.value.criteria = [...editingTpl.value.criteria, item]
  expandedCriterionId.value = item.id
}

function addChildCriterion(row: FlatCriterionRow) {
  if (!editingTpl.value) return
  const child = makeCriterion(`${row.item.label}·子项`, row.effectiveEvaluator, true)
  editingTpl.value.criteria = appendChildInTree(editingTpl.value.criteria, row.item.id, child)
  expandedCriterionId.value = child.id
}

function removeCriterion(id: string) {
  if (!editingTpl.value) return
  editingTpl.value.criteria = removeCriterionInTree(editingTpl.value.criteria, id)
  if (expandedCriterionId.value === id) expandedCriterionId.value = null
}

function updateOption(item: QualityCriterionItem, idx: number, field: 'key' | 'description', val: string) {
  const oldKey = item.options[idx]?.key
  const next = item.options.map((o, i) => (i === idx ? { ...o, [field]: val } : o))
  const patch: Partial<QualityCriterionItem> = { options: next }
  if (field === 'key' && oldKey && item.passOptions?.includes(oldKey)) {
    patch.passOptions = item.passOptions.map((k) => (k === oldKey ? val : k))
  }
  patchCriterion(item.id, patch)
}

function togglePassOption(item: QualityCriterionItem, key: string) {
  const set = new Set(item.passOptions ?? [])
  if (set.has(key)) set.delete(key)
  else set.add(key)
  patchCriterion(item.id, { passOptions: [...set] })
}

function addOption(item: QualityCriterionItem) {
  const next = [...(item.options ?? []), { key: `选项${(item.options?.length ?? 0) + 1}`, description: '' }]
  patchCriterion(item.id, { options: next })
}

function removeOption(item: QualityCriterionItem, idx: number) {
  if ((item.options?.length ?? 0) <= 2) return
  const removed = item.options[idx]
  const next = item.options.filter((_, i) => i !== idx)
  const nextPass = (item.passOptions ?? []).filter((k) => k !== removed?.key)
  patchCriterion(item.id, {
    options: next,
    passOptions: nextPass.length > 0 ? nextPass : next[0] ? [next[0].key] : [],
  })
}

function saveEditingTemplate() {
  const tpl = editingTpl.value
  if (!tpl) return
  const name = tpl.name.trim()
  if (!name) {
    toast.push('warning', '请填写模板名称')
    return
  }
  if (!tpl.criteria || tpl.criteria.length === 0) {
    toast.push('warning', '至少需要 1 个评分项')
    return
  }
  const leafCount = collectLeafCriteria(tpl.criteria).length
  const nextTag = tpl.tag?.trim() || `${leafCount}项`
  const nextDesc =
    tpl.description?.trim() ||
    collectLeafCriteria(tpl.criteria)
      .map((l) => l.item.label)
      .join(' / ')
  settings.saveJudgeTemplate({
    ...tpl,
    name,
    tag: nextTag,
    description: nextDesc,
  })
  editingTpl.value = null
  expandedCriterionId.value = null
  toast.push('success', `已保存模板「${name}」`)
}

function deleteTemplate(tpl: QualityJudgePresetTemplate) {
  settings.removeJudgeTemplate(tpl.id)
  if (editingTpl.value?.id === tpl.id) editingTpl.value = null
  toast.push('success', `已删除模板「${tpl.name}」`)
}

function handleResetTemplates() {
  settings.resetJudgeTemplates()
  editingTpl.value = null
  expandedCriterionId.value = null
  toast.push('success', '已恢复默认判断模板')
}

/* ---------- AI 一句话生成统一模板 ---------- */
const aiOpen = ref(false)
const aiPrompt = ref('')
const aiGenerating = ref(false)

async function handleAiGenerateTemplate(modelConfig: AiConfigModelPayload) {
  const prompt = aiPrompt.value.trim()
  if (!prompt || aiGenerating.value || !editingTpl.value) return
  aiGenerating.value = true
  try {
    const cfg = await aiGenerateJevRule(settings.normalizedUrl, {
      prompt,
      mode: 'multi',
      modelConfig,
    })
    const converted = jevTemplateToQualityTemplate({
      id: editingTpl.value.id,
      name: editingTpl.value.name.trim() || prompt.slice(0, 16),
      mode: cfg.mode,
      instructions: cfg.instructions,
      threshold: cfg.threshold,
      minScore: cfg.minScore,
      criteria: cfg.criteria,
      levels: cfg.levels,
      questions: cfg.questions,
    })
    editingTpl.value.criteria = converted.criteria
    editingTpl.value.passThreshold = converted.passThreshold
    if (!editingTpl.value.name.trim()) editingTpl.value.name = converted.name
    if (!editingTpl.value.tag.trim()) editingTpl.value.tag = converted.tag
    if (!editingTpl.value.description.trim()) editingTpl.value.description = converted.description
    aiOpen.value = false
    aiPrompt.value = ''
    toast.push('success', '已生成模板规则')
  } catch (err) {
    toast.push('error', '生成失败', err instanceof Error ? err.message : String(err))
  } finally {
    aiGenerating.value = false
  }
}
</script>

<template>
  <!-- Jev 官方判断 API 全局配置与统一判断模板管理 -->
  <div class="space-y-4">
    <!-- 区域一：API 配置 -->
    <div class="space-y-2.5">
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

      <div class="space-y-2.5 rounded-xl bg-[var(--overlay-faint)] p-3">
        <div class="space-y-1">
          <label class="text-[11px] text-ui-300">API 地址</label>
          <a-input
            v-model:value="endpoint"
            size="small"
            placeholder="https://generativelanguage.googleapis.com/v1beta/decisions"
          />
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div class="space-y-1">
            <label class="text-[11px] text-ui-300">默认模型</label>
            <a-input
              v-model:value="model"
              size="small"
              placeholder="gemini-decision-1"
            />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-ui-300">密钥凭据名</label>
            <a-input
              v-model:value="apiKeyEnv"
              size="small"
              placeholder="GEMINI_DECISION_API_KEY"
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
              :placeholder="keyPreview ? `${keyPreview}（留空保持不变）` : 'AIza...'"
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

    <!-- 区域二：统一判断模板管理（质量评判 / 判断器 / Jev 判断共用） -->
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
          <a-popconfirm
            title="恢复默认将覆盖自定义模板，确定继续？"
            ok-text="恢复"
            cancel-text="取消"
            @confirm="handleResetTemplates"
          >
            <a-button size="small" type="text">恢复默认</a-button>
          </a-popconfirm>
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

      <!-- 新建模板表单 -->
      <div
        v-if="editingTpl && isCreatingNew"
        class="space-y-2.5 rounded-xl bg-[var(--overlay-faint)] p-3"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="text-[12px] font-medium text-ui-100">新建判断模板</span>
          <NodeAiConfigButton
            v-model:open="aiOpen"
            v-model:prompt="aiPrompt"
            title="AI 生成判断模板"
            button-title="AI 一句话生成模板规则"
            placeholder="例如：筛高清无水印的纪录片素材，按画质和纪实质感综合打分"
            submit-label="生成规则"
            :loading="aiGenerating"
            @submit="handleAiGenerateTemplate"
          />
        </div>
        <div class="grid grid-cols-[1fr_110px_84px] gap-1.5">
          <a-input v-model:value="editingTpl.name" size="small" placeholder="模板名称" />
          <a-input v-model:value="editingTpl.tag" size="small" placeholder="标签" />
          <a-input-number
            v-model:value="editingTpl.passThreshold"
            size="small"
            :min="0"
            :max="100"
            :controls="false"
            addon-after="%"
            class="w-full"
          />
        </div>
        <a-input v-model:value="editingTpl.description" size="small" placeholder="简短说明（可选）" />

        <!-- 评分项树编辑 -->
        <div class="flex flex-col gap-1">
          <div
            v-for="row in editingFlatRows"
            :key="row.item.id"
            class="overflow-hidden rounded-lg bg-[var(--overlay-soft)]"
            :style="{ marginLeft: `${row.depth * 14}px` }"
          >
            <div
              class="flex cursor-pointer items-center gap-1.5 px-2 py-1.5 hover:bg-[var(--overlay-hover)]"
              @click="expandedCriterionId = expandedCriterionId === row.item.id ? null : row.item.id"
            >
              <span
                class="flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
                :class="evaluatorMeta(row.effectiveEvaluator).cls"
              >
                <Code2 v-if="row.effectiveEvaluator === 'python'" :size="10" />
                <Sparkles v-else-if="row.effectiveEvaluator === 'jev'" :size="10" />
                <UserCheck v-else-if="row.effectiveEvaluator === 'human'" :size="10" />
                <Bot v-else :size="10" />
                {{ evaluatorMeta(row.effectiveEvaluator).label }}
              </span>
              <span class="min-w-0 flex-1 truncate text-[11.5px] text-ui-100">{{ row.item.label }}</span>
              <span class="shrink-0 text-[10px] text-ui-400">
                {{ row.isGroup ? `${row.item.children?.length ?? 0}项` : row.item.judgeType === 'choice' ? `${row.item.options?.length ?? 2}选项` : `${row.item.maxScore}分 ≥${row.item.minScore}` }}
              </span>
              <button
                v-if="row.depth === 0"
                type="button"
                class="flex size-5 shrink-0 items-center justify-center rounded text-ui-400 hover:bg-accent/15 hover:text-accent-hi"
                title="添加子项"
                @click.stop="addChildCriterion(row)"
              >
                <FolderPlus :size="11" />
              </button>
              <button
                type="button"
                class="flex size-5 shrink-0 items-center justify-center rounded text-ui-400 hover:bg-danger/15 hover:text-danger"
                title="删除"
                @click.stop="removeCriterion(row.item.id)"
              >
                <Trash2 :size="11" />
              </button>
            </div>
            <div v-if="expandedCriterionId === row.item.id" class="space-y-1.5 px-2.5 pb-2.5 pt-1">
              <div class="flex items-center gap-1.5">
                <a-input
                  :value="row.item.label"
                  size="small"
                  class="min-w-0 flex-1"
                  @update:value="(v: string) => patchCriterion(row.item.id, { label: v })"
                />
                <a-segmented
                  v-if="row.depth === 0"
                  :value="row.effectiveEvaluator"
                  :options="EVALUATOR_OPTIONS"
                  size="small"
                  @update:value="(v: CriterionEvaluator) => patchCriterion(row.item.id, { evaluator: v })"
                />
                <a-segmented
                  v-if="!row.isGroup"
                  :value="row.item.judgeType"
                  :options="JUDGE_TYPE_OPTIONS"
                  size="small"
                  @update:value="(v: 'score' | 'choice') => patchCriterion(row.item.id, { judgeType: v })"
                />
              </div>
              <a-textarea
                :value="row.item.instructions"
                :rows="2"
                size="small"
                placeholder="评判标准说明"
                @update:value="(v: string) => patchCriterion(row.item.id, { instructions: v })"
              />
              <div v-if="!row.isGroup && row.item.judgeType === 'score'" class="flex items-center gap-2 text-[10.5px] text-ui-300">
                <span>满分</span>
                <a-input-number :value="row.item.maxScore" size="small" :min="2" :max="1000" :controls="false" :style="{ width: '50px' }" @update:value="(v: number | null) => patchCriterion(row.item.id, { maxScore: Math.max(2, Math.round(Number(v) || 5)) })" />
                <span>及格</span>
                <a-input-number :value="row.item.minScore" size="small" :min="0" :max="row.item.maxScore" :step="0.5" :controls="false" :style="{ width: '50px' }" @update:value="(v: number | null) => patchCriterion(row.item.id, { minScore: Number(v) || 0 })" />
                <span>权重</span>
                <a-input-number :value="row.item.weight" size="small" :min="1" :max="10" :controls="false" :style="{ width: '44px' }" @update:value="(v: number | null) => patchCriterion(row.item.id, { weight: Number(v) || 1 })" />
                <label class="ml-auto flex items-center gap-1">
                  <span>必过</span>
                  <a-switch :checked="row.item.required" size="small" @update:checked="(v: boolean) => patchCriterion(row.item.id, { required: Boolean(v) })" />
                </label>
              </div>
              <div v-else-if="!row.isGroup" class="space-y-1">
                <div v-for="(opt, oIdx) in row.item.options" :key="oIdx" class="flex items-center gap-1">
                  <a-checkbox :checked="(row.item.passOptions ?? []).includes(opt.key)" @change="togglePassOption(row.item, opt.key)" />
                  <a-input :value="opt.key" size="small" :style="{ width: '80px' }" @update:value="(v: string) => updateOption(row.item, oIdx, 'key', v)" />
                  <a-input :value="opt.description" size="small" class="min-w-0 flex-1" placeholder="说明" @update:value="(v: string) => updateOption(row.item, oIdx, 'description', v)" />
                  <button type="button" class="flex size-5 items-center justify-center rounded text-ui-400 hover:text-danger" :disabled="row.item.options.length <= 2" @click="removeOption(row.item, oIdx)">
                    <Trash2 :size="11" />
                  </button>
                </div>
                <a-button size="small" type="dashed" @click="addOption(row.item)">+ 添加选项</a-button>
              </div>
            </div>
          </div>
          <a-button size="small" type="dashed" class="self-start" @click="addTopCriterion">+ 添加评分项</a-button>
        </div>

        <div class="flex justify-end gap-1.5 pt-1">
          <a-button size="small" @click="cancelEditTemplate">取消</a-button>
          <a-button size="small" type="primary" @click="saveEditingTemplate">保存模板</a-button>
        </div>
      </div>

      <!-- 统一模板列表 -->
      <div v-if="templates.length > 0" class="flex flex-col gap-1.5">
        <div
          v-for="tpl in templates"
          :key="tpl.id"
          class="overflow-hidden rounded-xl bg-[var(--overlay-faint)] transition"
        >
          <div
            class="group flex cursor-pointer items-center justify-between gap-2 px-3 py-2 transition hover:bg-[var(--overlay-hover)]"
            :class="!isCreatingNew && editingTpl?.id === tpl.id ? 'bg-accent/10' : ''"
            @click="toggleEditTemplate(tpl)"
          >
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="truncate text-[12px] font-medium text-ui-100">{{ tpl.name }}</span>
                <span
                  v-for="ev in evaluatorsOf(tpl)"
                  :key="ev"
                  class="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-medium"
                  :class="evaluatorMeta(ev).cls"
                >
                  {{ evaluatorMeta(ev).label }}
                </span>
              </div>
              <p class="mt-0.5 truncate text-[10.5px] text-ui-400">
                {{ templateSummary(tpl) }}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-1" @click.stop>
              <button
                type="button"
                class="flex size-6 items-center justify-center rounded-md text-ui-400 opacity-0 transition group-hover:opacity-100 hover:bg-[var(--overlay-soft)] hover:text-ui-100"
                title="复制模板"
                @click="duplicateTemplate(tpl)"
              >
                <Copy :size="12" />
              </button>
              <a-popconfirm
                :title="`确定删除模板「${tpl.name}」？`"
                ok-text="删除"
                cancel-text="取消"
                @confirm="deleteTemplate(tpl)"
              >
                <button
                  type="button"
                  class="flex size-6 items-center justify-center rounded-md text-ui-400 opacity-0 transition group-hover:opacity-100 hover:bg-[var(--overlay-soft)] hover:text-danger"
                  title="删除模板"
                >
                  <Trash2 :size="12" />
                </button>
              </a-popconfirm>
              <span
                class="flex size-6 cursor-pointer items-center justify-center rounded-md text-ui-400 transition"
                @click="toggleEditTemplate(tpl)"
              >
                <ChevronDown
                  :size="13"
                  class="transition-transform"
                  :class="!isCreatingNew && editingTpl?.id === tpl.id ? 'rotate-180 text-accent-hi' : ''"
                />
              </span>
            </div>
          </div>

          <!-- 原地展开编辑区 -->
          <div
            v-if="!isCreatingNew && editingTpl && editingTpl.id === tpl.id"
            class="space-y-2.5 bg-[var(--overlay-soft)] p-3"
          >
            <div class="flex items-center gap-1.5">
              <a-input v-model:value="editingTpl.name" size="small" class="min-w-0 flex-1" placeholder="模板名称" />
              <a-input v-model:value="editingTpl.tag" size="small" :style="{ width: '110px' }" placeholder="标签" />
              <a-input-number
                v-model:value="editingTpl.passThreshold"
                size="small"
                :min="0"
                :max="100"
                :controls="false"
                addon-after="%"
                :style="{ width: '80px' }"
              />
              <NodeAiConfigButton
                v-model:open="aiOpen"
                v-model:prompt="aiPrompt"
                title="AI 生成判断模板"
                button-title="AI 一句话生成模板规则"
                placeholder="例如：筛高清无水印的纪录片素材，按画质和纪实质感综合打分"
                submit-label="生成规则"
                :loading="aiGenerating"
                @submit="handleAiGenerateTemplate"
              />
            </div>
            <a-input v-model:value="editingTpl.description" size="small" placeholder="简短说明（可选）" />

            <!-- 评分项树编辑 -->
            <div class="flex flex-col gap-1">
              <div
                v-for="row in editingFlatRows"
                :key="row.item.id"
                class="overflow-hidden rounded-lg bg-[var(--overlay-faint)]"
                :style="{ marginLeft: `${row.depth * 14}px` }"
              >
                <div
                  class="flex cursor-pointer items-center gap-1.5 px-2 py-1.5 hover:bg-[var(--overlay-hover)]"
                  @click="expandedCriterionId = expandedCriterionId === row.item.id ? null : row.item.id"
                >
                  <span
                    class="flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
                    :class="evaluatorMeta(row.effectiveEvaluator).cls"
                  >
                    <Code2 v-if="row.effectiveEvaluator === 'python'" :size="10" />
                    <Sparkles v-else-if="row.effectiveEvaluator === 'jev'" :size="10" />
                    <UserCheck v-else-if="row.effectiveEvaluator === 'human'" :size="10" />
                    <Bot v-else :size="10" />
                    {{ evaluatorMeta(row.effectiveEvaluator).label }}
                  </span>
                  <span class="min-w-0 flex-1 truncate text-[11.5px] text-ui-100">{{ row.item.label }}</span>
                  <span class="shrink-0 text-[10px] text-ui-400">
                    {{ row.isGroup ? `${row.item.children?.length ?? 0}项` : row.item.judgeType === 'choice' ? `${row.item.options?.length ?? 2}选项` : `${row.item.maxScore}分 ≥${row.item.minScore}` }}
                  </span>
                  <button
                    v-if="row.depth === 0"
                    type="button"
                    class="flex size-5 shrink-0 items-center justify-center rounded text-ui-400 hover:bg-accent/15 hover:text-accent-hi"
                    title="添加子项"
                    @click.stop="addChildCriterion(row)"
                  >
                    <FolderPlus :size="11" />
                  </button>
                  <button
                    type="button"
                    class="flex size-5 shrink-0 items-center justify-center rounded text-ui-400 hover:bg-danger/15 hover:text-danger"
                    title="删除"
                    @click.stop="removeCriterion(row.item.id)"
                  >
                    <Trash2 :size="11" />
                  </button>
                </div>
                <div v-if="expandedCriterionId === row.item.id" class="space-y-1.5 px-2.5 pb-2.5 pt-1">
                  <div class="flex items-center gap-1.5">
                    <a-input
                      :value="row.item.label"
                      size="small"
                      class="min-w-0 flex-1"
                      @update:value="(v: string) => patchCriterion(row.item.id, { label: v })"
                    />
                    <a-segmented
                      v-if="row.depth === 0"
                      :value="row.effectiveEvaluator"
                      :options="EVALUATOR_OPTIONS"
                      size="small"
                      @update:value="(v: CriterionEvaluator) => patchCriterion(row.item.id, { evaluator: v })"
                    />
                    <a-segmented
                      v-if="!row.isGroup"
                      :value="row.item.judgeType"
                      :options="JUDGE_TYPE_OPTIONS"
                      size="small"
                      @update:value="(v: 'score' | 'choice') => patchCriterion(row.item.id, { judgeType: v })"
                    />
                  </div>
                  <a-textarea
                    :value="row.item.instructions"
                    :rows="2"
                    size="small"
                    placeholder="评判标准说明"
                    @update:value="(v: string) => patchCriterion(row.item.id, { instructions: v })"
                  />
                  <div v-if="!row.isGroup && row.item.judgeType === 'score'" class="flex items-center gap-2 text-[10.5px] text-ui-300">
                    <span>满分</span>
                    <a-input-number :value="row.item.maxScore" size="small" :min="2" :max="1000" :controls="false" :style="{ width: '50px' }" @update:value="(v: number | null) => patchCriterion(row.item.id, { maxScore: Math.max(2, Math.round(Number(v) || 5)) })" />
                    <span>及格</span>
                    <a-input-number :value="row.item.minScore" size="small" :min="0" :max="row.item.maxScore" :step="0.5" :controls="false" :style="{ width: '50px' }" @update:value="(v: number | null) => patchCriterion(row.item.id, { minScore: Number(v) || 0 })" />
                    <span>权重</span>
                    <a-input-number :value="row.item.weight" size="small" :min="1" :max="10" :controls="false" :style="{ width: '44px' }" @update:value="(v: number | null) => patchCriterion(row.item.id, { weight: Number(v) || 1 })" />
                    <label class="ml-auto flex items-center gap-1">
                      <span>必过</span>
                      <a-switch :checked="row.item.required" size="small" @update:checked="(v: boolean) => patchCriterion(row.item.id, { required: Boolean(v) })" />
                    </label>
                  </div>
                  <div v-else-if="!row.isGroup" class="space-y-1">
                    <div v-for="(opt, oIdx) in row.item.options" :key="oIdx" class="flex items-center gap-1">
                      <a-checkbox :checked="(row.item.passOptions ?? []).includes(opt.key)" @change="togglePassOption(row.item, opt.key)" />
                      <a-input :value="opt.key" size="small" :style="{ width: '80px' }" @update:value="(v: string) => updateOption(row.item, oIdx, 'key', v)" />
                      <a-input :value="opt.description" size="small" class="min-w-0 flex-1" placeholder="说明" @update:value="(v: string) => updateOption(row.item, oIdx, 'description', v)" />
                      <button type="button" class="flex size-5 items-center justify-center rounded text-ui-400 hover:text-danger" :disabled="row.item.options.length <= 2" @click="removeOption(row.item, oIdx)">
                        <Trash2 :size="11" />
                      </button>
                    </div>
                    <a-button size="small" type="dashed" @click="addOption(row.item)">+ 添加选项</a-button>
                  </div>
                </div>
              </div>
              <a-button size="small" type="dashed" class="self-start" @click="addTopCriterion">+ 添加评分项</a-button>
            </div>

            <div class="flex justify-end gap-1.5 pt-1">
              <a-button size="small" @click="cancelEditTemplate">收起</a-button>
              <a-button size="small" type="primary" @click="saveEditingTemplate">保存模板</a-button>
            </div>
          </div>
        </div>
      </div>
      <div
        v-else-if="!editingTpl"
        class="rounded-xl bg-[var(--overlay-faint)] py-4 text-center text-[11px] text-ui-500"
      >
        暂无模板，点击右上角「新建模板」添加
      </div>
    </div>
  </div>
</template>
