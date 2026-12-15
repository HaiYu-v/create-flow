<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import {
  BookmarkPlus,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  FolderPlus,
  GitCommitHorizontal,
  Layers,
  Lock,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
  UserCheck,
} from '@lucide/vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import CodePreviewDialog from '@/components/CodePreviewDialog.vue'
import NodeAiConfigButton, { type AiConfigModelPayload } from '@/components/common/NodeAiConfigButton.vue'
import QualityJudgeInlineReview, {
  type InlineReviewPayload,
} from '@/components/common/QualityJudgeInlineReview.vue'
import { aiGenerateJevRule, aiGenerateQualityJudgeScript } from '@/services/agentApi'
import {
  submitQualityJudgeReview,
  type QualityJudgeHumanDecision,
} from '@/services/workflowApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'
import {
  loadCustomQualityTemplates,
  QUALITY_JUDGE_PRESET_TEMPLATES,
  saveCustomQualityTemplates,
  type QualityJudgePresetTemplate,
} from '@/data/qualityJudgeTemplates'
import type { GraphNodeData } from '@/types/graph'
import {
  appendChildInTree,
  collectLeafCriteria,
  flattenCriteriaTree,
  parseQualityJudgeVersions,
  patchCriterionInTree,
  removeCriterionInTree,
  serializeQualityJudgeSnapshot,
  type CriterionEvaluator,
  type FlatCriterionRow,
  type QualityCriterionItem,
  type QualityJudgeVersion,
} from '@/types/qualityJudge'

interface BranchPort {
  id: string
  label: string
  key: string
  color: string
}

interface ResultVerdictPreview {
  criterionId: string
  label: string
  evaluator?: CriterionEvaluator | string
  judgeType?: string
  passed: boolean
  score?: number
  maxScore?: number
  score100?: number
  winner: string
  reason?: string
  isGroup?: boolean
}

interface ResultItemPreview {
  index: number
  title?: string
  passed: boolean
  score100?: number
  winner?: string
  reason?: string
  verdicts?: ResultVerdictPreview[]
  groupVerdicts?: ResultVerdictPreview[]
}

interface ResultPreview {
  batch?: boolean
  passed?: boolean
  winner?: string
  label?: string
  score100?: number
  reason?: string
  total?: number
  passedCount?: number
  failedCount?: number
  items?: ResultItemPreview[]
  verdicts?: ResultVerdictPreview[]
  groupVerdicts?: ResultVerdictPreview[]
}

interface ResultHistoryEntry {
  id: string
  at: number
  raw: string
  result: ResultPreview
}

const DEFAULT_PY_CODE = `import json, sys
payload = json.loads(sys.stdin.read() or "{}")
items = payload.get("items", [])
results = []
for idx, item in enumerate(items):
    text = item if isinstance(item, str) else json.dumps(item, ensure_ascii=False)
    ok = len(text.strip()) > 0
    results.append({"index": idx, "passed": ok, "score": 5 if ok else 1, "reason": "通过" if ok else "未通过"})
print(json.dumps({"results": results}, ensure_ascii=False))`

const EVALUATOR_ITEMS: Array<{ value: CriterionEvaluator; label: string; shortLabel: string }> = [
  { value: 'agent', label: 'AI 模型', shortLabel: 'AI' },
  { value: 'jev', label: 'Jev 模型', shortLabel: 'Jev' },
  { value: 'python', label: 'Python 脚本', shortLabel: 'Py' },
  { value: 'human', label: '人工判断', shortLabel: '人工' },
]

const EVALUATOR_SEGMENTS = EVALUATOR_ITEMS.map((e) => ({ label: e.shortLabel, value: e.value }))

const JUDGE_TYPE_OPTIONS = [
  { label: '打分', value: 'score' },
  { label: '选项', value: 'choice' },
]

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const confirm = useConfirmStore()
const models = useModelStore()
const projects = useProjectStore()
const settings = useSettingsStore()
const task = useTaskStore()
const toast = useToastStore()
const { updateNodeInternals } = useVueFlow()

const aiOpen = ref(false)
const aiPrompt = ref('')
const aiGenerating = ref(false)
const generatingScriptId = ref<string | null>(null)
const expandedId = ref<string | null>(null)
const advancedExpandedId = ref<string | null>(null)
const levelsExpandedId = ref<string | null>(null)
const collapsedGroupIds = ref<Set<string>>(new Set())
const reviewSubmitting = ref(false)

/* ---------- 脚本只读预览（弹窗内不可编辑，避免界面冗余） ---------- */
const codePreviewOpen = ref(false)
const codePreviewTitle = ref('判断脚本预览')
const codePreviewSubtitle = ref('')
const codePreviewCode = ref('')

function openCodePreview(row: FlatCriterionRow) {
  const code = row.item.pythonCode?.trim()
  if (!code) return
  codePreviewTitle.value = `判断脚本预览 · ${row.item.label}`
  codePreviewSubtitle.value = '脚本会持久保存在节点上，运行时直接复用；如需修改可点右侧「重写」让智能体重写。'
  codePreviewCode.value = code
  codePreviewOpen.value = true
}

/* ---------- 撤销快照（防误删 / 防 AI 覆盖） ---------- */
const undoBanner = ref<{ message: string; snapshot: QualityCriterionItem[] } | null>(null)
let undoTimer: ReturnType<typeof setTimeout> | null = null

function pushUndoSnapshot(message: string, snapshot: QualityCriterionItem[]) {
  if (undoTimer) clearTimeout(undoTimer)
  undoBanner.value = {
    message,
    snapshot: JSON.parse(JSON.stringify(snapshot)) as QualityCriterionItem[],
  }
  undoTimer = setTimeout(() => {
    undoBanner.value = null
    undoTimer = null
  }, 6000)
}

function applyUndo() {
  if (!undoBanner.value) return
  commitCriteria(undoBanner.value.snapshot, true)
  undoBanner.value = null
  if (undoTimer) {
    clearTimeout(undoTimer)
    undoTimer = null
  }
  toast.push('success', '已恢复原评分项树')
}

/* ---------- 本地缓存 + localStorage 同步持久化 + 防抖写回 DB ---------- */
const localCriteria = ref<QualityCriterionItem[]>([])
let syncTimer: ReturnType<typeof setTimeout> | null = null
let lastSyncedJson = ''

function criteriaStorageKey(): string {
  const pid = projects.activeId || 'default'
  return `createflow.qualityJudgeCriteria.v1:${pid}:${props.id}`
}

function readCriteriaBackup(): QualityCriterionItem[] {
  try {
    const raw = localStorage.getItem(criteriaStorageKey())
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed) && parsed.length > 0) return parsed as QualityCriterionItem[]
  } catch {
    /* ignore */
  }
  return []
}

function writeCriteriaBackup(list: QualityCriterionItem[]) {
  try {
    if (list.length > 0) {
      localStorage.setItem(criteriaStorageKey(), JSON.stringify(list))
    } else {
      localStorage.removeItem(criteriaStorageKey())
    }
  } catch {
    /* ignore storage quota */
  }
}

function parseCriteriaJson(raw: unknown): QualityCriterionItem[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]')) as unknown
    if (Array.isArray(parsed)) return parsed as QualityCriterionItem[]
  } catch {
    /* ignore */
  }
  return []
}

watch(
  () => String(props.data.widgets?.criteriaItemsJson ?? ''),
  (raw) => {
    if (raw && raw === lastSyncedJson) return
    const parsed = parseCriteriaJson(raw)
    if (parsed.length > 0) {
      lastSyncedJson = raw
      localCriteria.value = parsed
      writeCriteriaBackup(parsed)
      return
    }
    // 若重启/刷新后节点内评分表为空，自动从 localStorage 备份恢复并写回项目
    const backup = readCriteriaBackup()
    if (backup.length > 0) {
      const serialized = JSON.stringify(backup)
      lastSyncedJson = serialized
      localCriteria.value = backup
      graph.updateWidget(props.id, 'criteriaItemsJson', serialized)
      return
    }
    lastSyncedJson = raw
    localCriteria.value = []
  },
  { immediate: true },
)

function commitCriteria(nextList: QualityCriterionItem[], immediate = false) {
  localCriteria.value = nextList
  // 0ms 同步写入 localStorage，防止 Vite 热重载或重启导致防抖未落盘丢失
  writeCriteriaBackup(nextList)
  const flush = (flushProject: boolean) => {
    const serialized = JSON.stringify(localCriteria.value)
    lastSyncedJson = serialized
    graph.updateWidget(props.id, 'criteriaItemsJson', serialized)
    if (flushProject) {
      projects.flush(true)
    }
  }
  if (syncTimer) clearTimeout(syncTimer)
  if (immediate) {
    syncTimer = null
    flush(true)
  } else {
    syncTimer = setTimeout(() => {
      syncTimer = null
      flush(false)
    }, 220)
  }
}

onBeforeUnmount(() => {
  if (syncTimer) {
    clearTimeout(syncTimer)
    const serialized = JSON.stringify(localCriteria.value)
    if (serialized !== lastSyncedJson) {
      graph.updateWidget(props.id, 'criteriaItemsJson', serialized)
      projects.flush(true)
    }
  }
  if (undoTimer) clearTimeout(undoTimer)
})

const flatRows = computed<FlatCriterionRow[]>(() =>
  flattenCriteriaTree(localCriteria.value, 0, null, null, [], collapsedGroupIds.value),
)

const leafRows = computed(() => collectLeafCriteria(localCriteria.value))

const passThreshold = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.passThreshold ?? 70)
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 70
  },
  set: (v) => {
    graph.updateWidget(props.id, 'passThreshold', Math.max(0, Math.min(100, Math.round(Number(v) || 0))))
  },
})

const jevModelOptions = computed(() => {
  const globalModel = settings.jevConfig.model || 'gemini-decision-1'
  return [
    { value: '', label: `全局默认（${globalModel}）` },
    { value: 'gemini-decision-1', label: 'gemini-decision-1' },
    { value: 'jev-latest', label: 'jev-latest' },
  ]
})

function patchCriterion(id: string, patch: Partial<QualityCriterionItem>, immediate = false) {
  commitCriteria(patchCriterionInTree(localCriteria.value, id, patch), immediate)
}

function selectEvaluator(row: FlatCriterionRow, next: CriterionEvaluator | 'inherit') {
  if (next === 'inherit') {
    patchCriterion(row.item.id, { inheritEvaluator: true }, true)
    return
  }
  patchCriterion(
    row.item.id,
    {
      evaluator: next,
      inheritEvaluator: false,
    },
    true,
  )
}

/** 解析当前智能体节点所选模型的完整配置（兼容在线 API / 本地 CLI / ACP） */
function buildCurrentAgentModelConfig(modelId: string) {
  const chosen = (modelId || String(props.data.widgets?.model ?? '')).trim()
  if (!chosen) return null
  const owner = models.providers.find((p) => p.models.some((m) => m.id === chosen))
  return {
    model: chosen,
    ...(owner
      ? {
          modelProvider: owner.id,
          modelProtocol: owner.protocol,
          apiBaseUrl: owner.baseURL,
          apiKeyEnv: owner.apiKeyEnv,
          ...(owner.protocol === 'local-cli' && owner.cli
            ? { cliConfig: JSON.stringify(owner.cli) }
            : {}),
          ...(owner.protocol === 'acp' && owner.acp
            ? { acpConfig: JSON.stringify(owner.acp) }
            : {}),
        }
      : {}),
  }
}

/** 由当前智能体为指定 Python 分组/项一键编写可复用的判断脚本 */
async function generateScriptForGroup(row: FlatCriterionRow, currentModel: string) {
  if (generatingScriptId.value) return
  const mc = buildCurrentAgentModelConfig(currentModel)
  if (!mc) {
    toast.push('warning', '请先在节点顶部选择一个智能体模型')
    return
  }
  const targetCriteria =
    row.isGroup && row.item.children?.length ? row.item.children : [row.item]
  generatingScriptId.value = row.item.id
  try {
    const res = await aiGenerateQualityJudgeScript(settings.normalizedUrl, {
      groupLabel: row.item.label,
      groupInstructions: row.item.instructions,
      criteria: targetCriteria.map((c) => ({
        id: c.id,
        label: c.label,
        judgeType: c.judgeType,
        instructions: c.instructions,
        maxScore: c.maxScore,
        minScore: c.minScore,
        options: c.options,
        passOptions: c.passOptions,
      })),
      modelConfig: mc,
    })
    patchCriterion(row.item.id, { pythonCode: res.pythonCode }, true)
    toast.push('success', `已为「${row.item.label}」生成判断脚本，后续运行将直接复用`)
  } catch (err) {
    toast.push('error', '生成判断脚本失败', err instanceof Error ? err.message : String(err))
  } finally {
    generatingScriptId.value = null
  }
}

function createNewCriterion(label: string, evaluator: CriterionEvaluator, isChild = false): QualityCriterionItem {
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
      { key: '合格', description: '符合要求' },
      { key: '不合格', description: '不符合要求' },
    ],
    passOptions: ['合格'],
    pythonCode: evaluator === 'python' ? DEFAULT_PY_CODE : '',
    jevModel: '',
    aiPreReview: true,
    weight: 1,
    required: true,
  }
}

function addTopCriterion() {
  const newItem = createNewCriterion(`评分项 ${localCriteria.value.length + 1}`, 'agent', false)
  commitCriteria([...localCriteria.value, newItem], true)
  expandedId.value = newItem.id
}

function addChildCriterion(parentRow: FlatCriterionRow) {
  const existingCount = parentRow.item.children?.length ?? 0
  const child = createNewCriterion(
    `${parentRow.item.label}·子项${existingCount + 1}`,
    parentRow.effectiveEvaluator,
    true,
  )
  // 若父节点原本折叠，展开它以便立刻看到新子项
  if (collapsedGroupIds.value.has(parentRow.item.id)) {
    const nextSet = new Set(collapsedGroupIds.value)
    nextSet.delete(parentRow.item.id)
    collapsedGroupIds.value = nextSet
  }
  commitCriteria(appendChildInTree(localCriteria.value, parentRow.item.id, child), true)
  expandedId.value = child.id
}

function removeCriterion(item: QualityCriterionItem) {
  const nextTree = removeCriterionInTree(localCriteria.value, item.id)
  pushUndoSnapshot(`已删除「${item.label}」`, localCriteria.value)
  if (expandedId.value === item.id) expandedId.value = null
  commitCriteria(nextTree, true)
}

function toggleGroupCollapse(id: string) {
  const nextSet = new Set(collapsedGroupIds.value)
  if (nextSet.has(id)) nextSet.delete(id)
  else nextSet.add(id)
  collapsedGroupIds.value = nextSet
}

function toggleExpand(id: string) {
  expandedId.value = expandedId.value === id ? null : id
}

function updateLevel(item: QualityCriterionItem, idx: number, val: string) {
  const next = [...(item.levels ?? [])]
  next[idx] = val
  patchCriterion(item.id, { levels: next })
}

function addLevel(item: QualityCriterionItem) {
  const next = [...(item.levels ?? []), `${(item.levels?.length ?? 0) + 1}分：`]
  patchCriterion(item.id, { levels: next }, true)
}

function removeLevel(item: QualityCriterionItem, idx: number) {
  if ((item.levels?.length ?? 0) <= 2) return
  const next = item.levels.filter((_, i) => i !== idx)
  patchCriterion(item.id, { levels: next }, true)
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

function addOption(item: QualityCriterionItem) {
  const next = [...(item.options ?? []), { key: `选项${(item.options?.length ?? 0) + 1}`, description: '' }]
  patchCriterion(item.id, { options: next }, true)
}

function removeOption(item: QualityCriterionItem, idx: number) {
  if ((item.options?.length ?? 0) <= 2) return
  const removed = item.options[idx]
  const next = item.options.filter((_, i) => i !== idx)
  const nextPass = (item.passOptions ?? []).filter((k) => k !== removed?.key)
  patchCriterion(
    item.id,
    {
      options: next,
      passOptions: nextPass.length > 0 ? nextPass : next[0] ? [next[0].key] : [],
    },
    true,
  )
}

function togglePassOption(item: QualityCriterionItem, key: string) {
  const set = new Set(item.passOptions ?? [])
  if (set.has(key)) set.delete(key)
  else set.add(key)
  patchCriterion(item.id, { passOptions: [...set] }, true)
}

function evaluatorMeta(ev: CriterionEvaluator) {
  if (ev === 'python') return { label: 'Py', cls: 'bg-sky-500/20 text-sky-300' }
  if (ev === 'jev') return { label: 'Jev', cls: 'bg-teal-500/20 text-teal-300' }
  if (ev === 'human') return { label: '人工', cls: 'bg-amber-500/20 text-amber-300' }
  return { label: 'AI', cls: 'bg-violet-500/20 text-violet-300' }
}

function ruleShortTag(row: FlatCriterionRow): string {
  if (row.isGroup) return `${row.item.children?.length ?? 0}项`
  if (row.item.judgeType === 'choice') return `${row.item.options?.length ?? 2}选项`
  return `${row.item.maxScore}分 ≥${row.item.minScore}`
}

const customTemplates = ref<QualityJudgePresetTemplate[]>(loadCustomQualityTemplates())
const saveTplOpen = ref(false)
const newTplName = ref('')

const allTemplates = computed<QualityJudgePresetTemplate[]>(() => [
  ...customTemplates.value,
  ...QUALITY_JUDGE_PRESET_TEMPLATES,
])

function applyPresetTemplate(tpl: QualityJudgePresetTemplate) {
  const prev = localCriteria.value
  pushUndoSnapshot(`已追加模板「${tpl.name}」`, prev)
  const usedIds = new Set<string>()
  for (const item of prev) {
    if (item.id) usedIds.add(item.id)
    for (const child of item.children || []) {
      if (child.id) usedIds.add(child.id)
    }
  }
  const allocUniqueId = (baseId: string) => {
    let candidate = baseId || `c-${Date.now().toString(36)}`
    while (usedIds.has(candidate)) {
      candidate = `${baseId || 'c'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
    }
    usedIds.add(candidate)
    return candidate
  }
  const cloned = (JSON.parse(JSON.stringify(tpl.criteria)) as QualityCriterionItem[]).map((item) => ({
    ...item,
    id: allocUniqueId(item.id),
    children: item.children?.map((child) => ({
      ...child,
      id: allocUniqueId(child.id),
    })),
  }))
  if (prev.length === 0) {
    passThreshold.value = tpl.passThreshold
  }
  commitCriteria([...prev, ...cloned], true)
  toast.push('success', `已追加模板「${tpl.name}」`)
}

function handleSaveAsTemplate() {
  const name = newTplName.value.trim()
  if (!name) {
    toast.push('warning', '请输入模板名称')
    return
  }
  if (localCriteria.value.length === 0) {
    toast.push('warning', '当前没有可保存的评分项')
    return
  }
  const tpl: QualityJudgePresetTemplate = {
    id: `custom-${Date.now().toString(36)}`,
    name,
    tag: `自定义 · ${leafRows.value.length}项`,
    description: localCriteria.value.map((c) => c.label).join(' / '),
    passThreshold: passThreshold.value,
    criteria: JSON.parse(JSON.stringify(localCriteria.value)) as QualityCriterionItem[],
    custom: true,
  }
  const next = [tpl, ...customTemplates.value.filter((t) => t.name !== name)]
  customTemplates.value = next
  saveCustomQualityTemplates(next)
  newTplName.value = ''
  saveTplOpen.value = false
  toast.push('success', `已保存模板「${name}」`)
}

function removeCustomTemplate(id: string) {
  const next = customTemplates.value.filter((t) => t.id !== id)
  customTemplates.value = next
  saveCustomQualityTemplates(next)
  toast.push('info', '已删除自定义模板')
}

/* ---------- AI 一键生成评分项树（支持撤销） ---------- */
async function handleAiGenerateCriteria(modelConfig: AiConfigModelPayload) {
  const prompt = aiPrompt.value.trim()
  if (!prompt || aiGenerating.value) return
  if (!modelConfig?.model) {
    toast.push('warning', '请先选择一个可用模型')
    return
  }
  aiGenerating.value = true
  try {
    const generated = await aiGenerateJevRule(settings.normalizedUrl, {
      prompt,
      mode: 'multi',
      modelConfig,
    })
    const children: QualityCriterionItem[] = []
    if (Array.isArray(generated.questions) && generated.questions.length > 0) {
      generated.questions.forEach((q, idx) => {
        const isChoice = q.type === 'choice'
        children.push({
          id: q.key || `c-${Date.now().toString(36)}-${idx}`,
          label: q.label || q.key || `评分项 ${idx + 1}`,
          evaluator: 'agent',
          inheritEvaluator: true,
          judgeType: isChoice ? 'choice' : 'score',
          instructions: q.instructions || '',
          maxScore: q.levels?.length && q.levels.length >= 2 ? q.levels.length : 5,
          minScore: typeof q.minScore === 'number' ? q.minScore : 3.5,
          levels: q.levels?.length ? q.levels : ['1分：不合格', '3分：合格', '5分：优秀'],
          options: q.criteria?.length
            ? q.criteria
            : [
                { key: '合格', description: '符合要求' },
                { key: '不合格', description: '不符合要求' },
              ],
          passOptions: q.criteria?.[0] ? [q.criteria[0].key] : ['合格'],
          aiPreReview: true,
          weight: typeof q.weight === 'number' && q.weight > 0 ? q.weight : 1,
          required: q.required !== false,
        })
      })
    }

    const nextTree: QualityCriterionItem[] =
      children.length > 1
        ? [
            {
              id: `g-${Date.now().toString(36)}`,
              label: 'AI 综合评判',
              evaluator: 'agent',
              judgeType: 'score',
              instructions: prompt.slice(0, 80),
              maxScore: 5,
              minScore: 3.5,
              levels: [],
              options: [],
              passOptions: [],
              weight: 1,
              required: true,
              children,
            },
          ]
        : children.length === 1
          ? [{ ...children[0], inheritEvaluator: false }]
          : [
              {
                ...createNewCriterion('综合评估', 'agent', false),
                judgeType: generated.mode === 'choice' ? 'choice' : 'score',
                instructions: generated.instructions || prompt,
              },
            ]

    if (localCriteria.value.length > 0) {
      pushUndoSnapshot(`AI 已生成 ${Math.max(1, children.length)} 个评分项`, localCriteria.value)
    }
    commitCriteria(nextTree, true)
    expandedId.value = null
    aiPrompt.value = ''
    aiOpen.value = false
    toast.push('success', `已生成 ${Math.max(1, children.length)} 个评分项`)
  } catch (err) {
    toast.push('error', '生成评分项失败', err instanceof Error ? err.message : String(err))
  } finally {
    aiGenerating.value = false
  }
}

/* ---------- 动态右侧分支端口 ---------- */
const isSingleChoiceMode = computed(
  () =>
    localCriteria.value.length === 1 &&
    (!localCriteria.value[0].children || localCriteria.value[0].children.length === 0) &&
    localCriteria.value[0].judgeType === 'choice',
)

const branchPorts = computed<BranchPort[]>(() => {
  if (isSingleChoiceMode.value) {
    const opts = (localCriteria.value[0].options ?? []).map((o) => ({
      id: `qj-branch-${o.key}`,
      label: o.key,
      key: o.key,
      color: '#5686fe',
    }))
    return [...opts, { id: 'RESULT', label: '详情', key: '__result', color: '#8b95a5' }]
  }
  return [
    { id: 'qj-branch-pass', label: '通过', key: 'pass', color: '#4ed17e' },
    { id: 'qj-branch-fail', label: '未通过', key: 'fail', color: '#f25a5a' },
    { id: 'RESULT', label: '详情', key: '__result', color: '#8b95a5' },
  ]
})

watch(
  () => branchPorts.value.map((p) => p.id).join('|'),
  () => {
    void nextTick(() => updateNodeInternals([props.id]))
  },
)

/* ---------- 人工待审 & 运行结果 ---------- */
const pendingReview = computed<InlineReviewPayload | null>(() => {
  if (props.data.state !== 'waiting') return null
  const raw = props.data.outputs?.__HUMAN_REVIEW__
  if (!raw) return null
  try {
    return JSON.parse(raw) as InlineReviewPayload
  } catch {
    return null
  }
})

const lastResult = computed<ResultPreview | null>(() => {
  const fromWidget =
    typeof props.data.widgets?.lastResultJson === 'string'
      ? props.data.widgets.lastResultJson.trim()
      : ''
  const raw = fromWidget || props.data.outputs?.RESULT
  if (!raw) return null
  try {
    return JSON.parse(raw) as ResultPreview
  } catch {
    return null
  }
})

watch(
  () => props.data.outputs?.RESULT,
  (nextVal) => {
    if (nextVal && props.data.widgets?.lastResultJson) {
      graph.updateWidget(props.id, 'lastResultJson', '')
    }
  },
)

const resultBarClass = computed(() => {
  if (!lastResult.value) return ''
  if (lastResult.value.passed === false) return 'bg-danger/15 text-danger'
  if (lastResult.value.passed === true) return 'bg-success/15 text-success'
  return 'bg-accent/15 text-accent-hi'
})

const verdictByCriterionId = computed(() => {
  const map = new Map<string, ResultVerdictPreview>()
  for (const v of lastResult.value?.verdicts ?? []) map.set(v.criterionId, v)
  for (const gv of lastResult.value?.groupVerdicts ?? []) map.set(gv.criterionId, gv)
  return map
})

function isBranchHit(branchKey: string): boolean {
  if (!lastResult.value || branchKey === '__result') return false
  if (isSingleChoiceMode.value) return lastResult.value.winner === branchKey
  if (branchKey === 'pass') return lastResult.value.passed === true
  if (branchKey === 'fail') return lastResult.value.passed === false
  return false
}

const criteriaLocked = computed({
  get: () => props.data.widgets?.criteriaLocked === true,
  set: (v: boolean) => graph.updateWidget(props.id, 'criteriaLocked', v),
})

function toggleCriteriaLocked() {
  const next = !criteriaLocked.value
  criteriaLocked.value = next
  toast.push(
    'info',
    next ? '已锁定评分项（智能体不可修改）' : '已解锁评分项（允许智能体修改）',
  )
}

const activeView = ref<'main' | 'results' | 'versions'>('main')
const versionExpandedKeys = ref<string[]>([])
const committingVersion = ref(false)
const commitVersionDesc = ref('')

// 判断结果历史记录（持久化最近 15 次判断，支持逐条逐项完整预览）
const MAX_RESULT_HISTORY = 15
const selectedResultId = ref<string>('')
const resultBatchFilter = ref<'all' | 'failed' | 'passed'>('all')
const expandedResultItems = ref<Record<number, boolean>>({})

const resultHistory = computed<ResultHistoryEntry[]>(() => {
  const raw = props.data.widgets?.resultHistoryJson
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((x) => {
        const resObj = x.result as ResultPreview | undefined
        return {
          id: String(x.id ?? ''),
          at: typeof x.at === 'number' ? x.at : 0,
          raw: typeof x.raw === 'string' ? x.raw : JSON.stringify(resObj ?? {}),
          result: resObj ?? {},
        }
      })
      .filter((x) => x.id)
  } catch {
    return []
  }
})

function saveResultHistory(next: ResultHistoryEntry[]) {
  graph.updateWidget(props.id, 'resultHistoryJson', JSON.stringify(next.slice(0, MAX_RESULT_HISTORY)))
}

const currentRawResult = computed(() => {
  const fromWidget =
    typeof props.data.widgets?.lastResultJson === 'string'
      ? props.data.widgets.lastResultJson.trim()
      : ''
  return fromWidget || (typeof props.data.outputs?.RESULT === 'string' ? props.data.outputs.RESULT.trim() : '')
})

watch(
  currentRawResult,
  (raw) => {
    if (!raw) return
    let parsed: ResultPreview | null = null
    try {
      parsed = JSON.parse(raw) as ResultPreview
    } catch {
      return
    }
    if (!parsed) return
    const list = resultHistory.value
    if (list.length > 0 && list[0].raw === raw) {
      if (!selectedResultId.value) selectedResultId.value = list[0].id
      return
    }
    const entry: ResultHistoryEntry = {
      id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      at: Date.now(),
      raw,
      result: parsed,
    }
    saveResultHistory([entry, ...list])
    selectedResultId.value = entry.id
    // 默认展开：条目较少时全部展开，较多时展开未通过项方便排查
    const nextExpanded: Record<number, boolean> = {}
    if (parsed.batch && Array.isArray(parsed.items)) {
      const expandAll = parsed.items.length <= 6
      for (const it of parsed.items) {
        nextExpanded[it.index] = expandAll || !it.passed
      }
    }
    expandedResultItems.value = nextExpanded
  },
  { immediate: true },
)

const activeResultEntry = computed<ResultHistoryEntry | null>(() => {
  const list = resultHistory.value
  if (list.length > 0) {
    return list.find((e) => e.id === selectedResultId.value) ?? list[0]
  }
  if (lastResult.value) {
    return {
      id: 'latest',
      at: Date.now(),
      raw: currentRawResult.value,
      result: lastResult.value,
    }
  }
  return null
})

const filteredBatchItems = computed<ResultItemPreview[]>(() => {
  const items = activeResultEntry.value?.result.items ?? []
  if (resultBatchFilter.value === 'failed') return items.filter((i) => !i.passed)
  if (resultBatchFilter.value === 'passed') return items.filter((i) => i.passed)
  return items
})

function toggleResultItem(idx: number) {
  expandedResultItems.value = {
    ...expandedResultItems.value,
    [idx]: !expandedResultItems.value[idx],
  }
}

function setAllResultItemsExpanded(expanded: boolean) {
  const items = activeResultEntry.value?.result.items ?? []
  const next: Record<number, boolean> = {}
  for (const it of items) next[it.index] = expanded
  expandedResultItems.value = next
}

async function clearResultHistory() {
  const ok = await confirm.ask({
    title: '清空历史判断记录？',
    message: `将清空已保存的 ${resultHistory.value.length} 条判断结果记录。`,
    confirmLabel: '清空',
    danger: true,
  })
  if (!ok) return
  saveResultHistory([])
  selectedResultId.value = ''
  toast.push('success', '已清空判断结果记录')
}

function openResultDetail() {
  if (resultHistory.value.length > 0 && !selectedResultId.value) {
    selectedResultId.value = resultHistory.value[0].id
  }
  activeView.value = 'results'
}

function verdictScoreLabel(v: ResultVerdictPreview): string {
  if (v.score !== undefined && v.maxScore !== undefined) return `${v.score}/${v.maxScore}`
  if (v.score !== undefined) return `${v.score}分`
  if (v.score100 !== undefined && v.isGroup) return `${v.score100}%`
  return v.winner || (v.passed ? '通过' : '未通过')
}

const versions = computed<QualityJudgeVersion[]>(() =>
  parseQualityJudgeVersions(props.data.widgets?.versionsJson),
)

function saveVersions(next: QualityJudgeVersion[]) {
  graph.updateWidget(props.id, 'versionsJson', JSON.stringify(next))
}

const isVersionDirty = computed(() => {
  const list = versions.value
  if (list.length === 0) return false
  const latest = list[list.length - 1]
  return (
    serializeQualityJudgeSnapshot(latest.criteria, latest.passThreshold) !==
    serializeQualityJudgeSnapshot(localCriteria.value, passThreshold.value)
  )
})

function fmtVersionTime(at: number): string {
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

interface VersionTreeItem {
  key: string
  kind: 'version' | 'preview'
  title: string
  versionId?: string
  no?: number
  at?: number
  isLatest?: boolean
  passThreshold?: number
  criteria?: QualityCriterionItem[]
  children?: VersionTreeItem[]
  isLeaf?: boolean
  selectable: boolean
}

const versionTreeData = computed<VersionTreeItem[]>(() =>
  versions.value
    .map((v, i) => ({
      key: `v:${v.id}`,
      kind: 'version' as const,
      title: v.desc,
      versionId: v.id,
      no: i + 1,
      at: v.at,
      isLatest: i === versions.value.length - 1,
      selectable: false,
      children: [
        {
          key: `p:${v.id}`,
          kind: 'preview' as const,
          title: '',
          versionId: v.id,
          passThreshold: v.passThreshold,
          criteria: v.criteria,
          isLeaf: true,
          selectable: false,
        },
      ],
    }))
    .reverse(),
)

function startCommitVersion() {
  committingVersion.value = true
  commitVersionDesc.value = versions.value.length === 0 ? '初始版本' : ''
}

function submitCommitVersion() {
  const desc = commitVersionDesc.value.trim().replace(/\s+/g, ' ')
  if (!desc) return
  const list = versions.value
  const currentSnap = serializeQualityJudgeSnapshot(localCriteria.value, passThreshold.value)
  if (
    list.length > 0 &&
    serializeQualityJudgeSnapshot(list[list.length - 1].criteria, list[list.length - 1].passThreshold) ===
      currentSnap
  ) {
    toast.push('warning', '没有新的修改', '当前评分表与最新版本一致')
    return
  }
  const ver: QualityJudgeVersion = {
    id: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    desc,
    criteria: JSON.parse(JSON.stringify(localCriteria.value)) as QualityCriterionItem[],
    passThreshold: passThreshold.value,
    at: Date.now(),
  }
  saveVersions([...list, ver])
  committingVersion.value = false
  commitVersionDesc.value = ''
  toast.push('success', `已提交版本 v${list.length + 1}`)
}

async function restoreVersion(versionId: string) {
  const ver = versions.value.find((v) => v.id === versionId)
  if (!ver) return
  const ok = await confirm.ask({
    title: '用此版本覆盖当前评分表？',
    message: isVersionDirty.value
      ? '当前有未提交的修改，覆盖后会丢失。'
      : `将恢复为「${ver.desc}」（综合及格线 ${ver.passThreshold}%）。`,
    confirmLabel: '覆盖',
    danger: true,
  })
  if (!ok) return
  const cloned = JSON.parse(JSON.stringify(ver.criteria)) as QualityCriterionItem[]
  commitCriteria(cloned, true)
  passThreshold.value = ver.passThreshold
  toast.push('success', '已覆盖为所选版本')
}

async function deleteVersion(versionId: string) {
  const list = versions.value
  const ver = list.find((v) => v.id === versionId)
  if (!ver) return
  const ok = await confirm.ask({
    title: '删除这个版本？',
    message: ver.desc,
    confirmLabel: '删除',
    danger: true,
  })
  if (!ok) return
  saveVersions(list.filter((v) => v.id !== versionId))
  toast.push('success', '已删除版本')
}

function buildQualityJudgeExtraPayload() {
  return {
    qualityJudgeMode: {
      passThreshold: passThreshold.value,
      criteriaLocked: criteriaLocked.value,
      criteria: localCriteria.value,
      versions: versions.value,
      lastResult: lastResult.value ?? undefined,
      pendingReviewCount: pendingReview.value?.items?.length ?? 0,
      jevConfig: settings.jevConfig
        ? {
            endpoint: settings.jevConfig.endpoint,
            model: settings.jevConfig.model,
            apiKeyEnv: settings.jevConfig.apiKeyEnv,
          }
        : undefined,
    },
  }
}

async function handleSubmitReview(decisions: QualityJudgeHumanDecision[]) {
  const payload = pendingReview.value
  const runId = payload?.runId || task.taskId
  if (!payload || !runId) {
    toast.push('error', '找不到当前运行任务')
    return
  }
  reviewSubmitting.value = true
  try {
    await submitQualityJudgeReview(settings.normalizedUrl, runId, payload.stepId || props.id, {
      decisions,
      reviewPayload: payload,
    })
    toast.push('success', '审核已提交，继续执行后续流程')
  } catch (err) {
    toast.push('error', '提交审核失败', err instanceof Error ? err.message : String(err))
    throw err
  } finally {
    reviewSubmitting.value = false
  }
}
</script>

<template>
  <!-- 继承 AgentNodeShell：复用 AI 模型、顶部工具槽位与并发控制 -->
  <AgentNodeShell
    :id="id"
    :data="data"
    :selected="selected"
    model-label="AI 评判与对话模型"
  >
    <!-- 头部扩展：现成质检模板 + AI 一键生成评分项树 -->
    <template #header-actions-extra>
      <a-dropdown :trigger="['click']">
        <button
          type="button"
          class="flex size-5 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          title="追加质检模板到当前评分表"
          @click.stop
        >
          <Layers :size="12" />
        </button>
        <template #overlay>
          <a-menu>
            <a-menu-item
              v-for="tpl in allTemplates"
              :key="tpl.id"
              @click="applyPresetTemplate(tpl)"
            >
              <div class="flex flex-col gap-0.5 py-0.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[12px] font-medium">{{ tpl.name }}</span>
                  <div class="flex items-center gap-1">
                    <span class="rounded bg-accent/15 px-1.5 py-0.5 text-[9.5px] text-accent-hi">
                      {{ tpl.tag }}
                    </span>
                    <button
                      v-if="tpl.custom"
                      type="button"
                      class="flex size-5 items-center justify-center rounded text-ui-400 hover:bg-danger/15 hover:text-danger"
                      title="删除自定义模板"
                      @click.stop="removeCustomTemplate(tpl.id)"
                    >
                      <Trash2 :size="11" />
                    </button>
                  </div>
                </div>
                <span class="max-w-[240px] truncate text-[10px] text-ui-400">
                  {{ tpl.description }}
                </span>
              </div>
            </a-menu-item>
          </a-menu>
        </template>
      </a-dropdown>

      <NodeAiConfigButton
        v-model:open="aiOpen"
        v-model:prompt="aiPrompt"
        title="AI 生成评分项"
        :loading="aiGenerating"
        placeholder="描述质检要求，例如：检查无水印、画质清晰、主题贴合"
        @submit="handleAiGenerateCriteria"
      />
    </template>

    <!-- 右侧动态分支输出端口 -->
    <template #ports-right>
      <div
        v-for="port in branchPorts"
        :key="port.id"
        class="relative flex h-[15px] items-center"
      >
        <span
          class="max-w-[110px] truncate text-[10px] leading-none transition-colors"
          :class="isBranchHit(port.key) ? 'font-medium text-success' : 'text-ui-400'"
          :title="port.label"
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

    <!-- 主体：视图切换（工作台 / 版本管理） -->
    <template #default="{ model }">
      <div class="nodrag nopan flex min-h-0 flex-1 flex-col gap-1.5" @mousedown.stop>
        <!-- 顶部视图切换：工作台 / 结果 / 版本 -->
        <a-segmented
          v-model:value="activeView"
          size="small"
          block
          class="shrink-0"
          :options="[
            { label: '工作台', value: 'main' },
            {
              label: resultHistory.length > 0 ? `结果 (${resultHistory.length})` : '结果',
              value: 'results',
            },
            {
              label:
                versions.length > 0
                  ? `版本 (${versions.length})${isVersionDirty ? ' *' : ''}`
                  : '版本',
              value: 'versions',
            },
          ]"
          @mousedown.stop
        />

        <!-- 工作台视图：智能体对话 + 树形评分项清单 + 结果条 -->
        <div v-show="activeView === 'main'" class="flex min-h-0 flex-1 flex-col gap-1.5">
        <!-- 智能体多轮对话面板 -->
        <AgentChatPanel
          :node-id="id"
          :node-title="data.title"
          :data="data"
          :model="model"
          :extra-payload="buildQualityJudgeExtraPayload"
          placeholder="直接向质量判断智能体对话、提问或测试评判…"
        />

        <!-- 乐观操作撤销条（删除 / AI 覆盖后 6 秒内可一键撤销） -->
        <div
          v-if="undoBanner"
          class="flex shrink-0 items-center justify-between gap-2 rounded-lg bg-accent/15 px-2.5 py-1 text-[10.5px] text-ui-100"
        >
          <span class="truncate">{{ undoBanner.message }}</span>
          <button
            type="button"
            class="flex shrink-0 items-center gap-1 rounded-md bg-accent/25 px-2 py-0.5 font-medium text-accent-hi transition hover:bg-accent/40"
            @click="applyUndo"
          >
            <span class="flex items-center justify-center"><RotateCcw :size="10.5" /></span>
            <span>撤销</span>
          </button>
        </div>

        <!-- 树形评分项列表 -->
        <div
          class="flex shrink-0 flex-col gap-1 overflow-y-auto"
          :class="expandedId ? 'max-h-[560px]' : 'max-h-[290px]'"
          @wheel.stop
        >
          <div
            v-for="row in flatRows"
            :key="row.item.id"
            class="shrink-0 overflow-hidden rounded-lg transition"
            :class="row.isGroup ? 'bg-[var(--overlay-hover)]' : 'bg-[var(--overlay-soft)]'"
            :style="{ marginLeft: `${row.depth * 14}px` }"
          >
            <!-- 评分项/分组摘要行 -->
            <div
              class="flex cursor-pointer items-center gap-1 px-2 py-1.5 transition hover:bg-[var(--overlay-hover)]"
              @click="toggleExpand(row.item.id)"
            >
              <!-- 分组树折叠按钮 -->
              <button
                v-if="row.isGroup"
                type="button"
                class="flex size-4 shrink-0 items-center justify-center rounded text-ui-400 hover:bg-black/20 hover:text-ui-100"
                :title="collapsedGroupIds.has(row.item.id) ? '展开子项' : '折叠子项'"
                @click.stop="toggleGroupCollapse(row.item.id)"
              >
                <ChevronRight v-if="collapsedGroupIds.has(row.item.id)" :size="11" />
                <ChevronDown v-else :size="11" />
              </button>

              <!-- 仅第一层显示「谁来判」下拉徽章；第二层完全跟随第一层，不再重复显示 -->
              <a-dropdown v-if="row.depth === 0" :trigger="['click']">
                <button
                  type="button"
                  class="flex shrink-0 items-center justify-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition hover:opacity-85"
                  :class="evaluatorMeta(row.effectiveEvaluator).cls"
                  :title="
                    row.isGroup
                      ? `本组下所有子项将由 ${evaluatorMeta(row.effectiveEvaluator).label} 一次批量评完`
                      : '点击选择由谁来判'
                  "
                  @click.stop
                >
                  <Code2 v-if="row.effectiveEvaluator === 'python'" :size="10" />
                  <Sparkles v-else-if="row.effectiveEvaluator === 'jev'" :size="10" />
                  <UserCheck v-else-if="row.effectiveEvaluator === 'human'" :size="10" />
                  <Bot v-else :size="10" />
                  <span>{{ evaluatorMeta(row.effectiveEvaluator).label }}</span>
                </button>
                <template #overlay>
                  <a-menu>
                    <a-menu-item
                      v-for="opt in EVALUATOR_ITEMS"
                      :key="opt.value"
                      @click="selectEvaluator(row, opt.value)"
                    >
                      <div class="flex items-center justify-between gap-3">
                        <span>{{ opt.label }}</span>
                        <Check
                          v-if="row.item.evaluator === opt.value"
                          :size="12"
                          class="text-accent-hi"
                        />
                      </div>
                    </a-menu-item>
                  </a-menu>
                </template>
              </a-dropdown>
              <span
                v-else
                class="size-1.5 shrink-0 rounded-full bg-ui-500/70"
              />

              <!-- 名称 -->
              <span
                class="min-w-0 flex-1 truncate text-[11.5px]"
                :class="row.isGroup ? 'font-semibold text-ui-100' : 'font-medium text-ui-200'"
              >
                {{ row.item.label }}
              </span>

              <!-- 运行结果或规则简标 -->
              <span
                v-if="verdictByCriterionId.get(row.item.id)"
                class="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                :class="
                  verdictByCriterionId.get(row.item.id)?.passed
                    ? 'bg-success/15 text-success'
                    : 'bg-danger/15 text-danger'
                "
              >
                <template v-if="row.isGroup">
                  {{ verdictByCriterionId.get(row.item.id)?.score100 }}%
                </template>
                <template v-else-if="row.item.judgeType === 'choice'">
                  {{ verdictByCriterionId.get(row.item.id)?.winner }}
                </template>
                <template v-else>
                  {{ verdictByCriterionId.get(row.item.id)?.score ?? verdictByCriterionId.get(row.item.id)?.score100 }}分
                </template>
              </span>
              <span v-else class="shrink-0 text-[10px] text-ui-400">
                {{ ruleShortTag(row) }}
              </span>

              <!-- 仅第一层允许添加子项（严格两层结构） -->
              <button
                v-if="row.depth === 0"
                type="button"
                class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-400 opacity-65 transition hover:bg-accent/15 hover:text-accent-hi hover:opacity-100"
                title="添加子评分项"
                @click.stop="addChildCriterion(row)"
              >
                <FolderPlus :size="12" />
              </button>

              <!-- 删除按钮（不可恢复操作，先二次确认；确认后 6 秒内仍可撤销） -->
              <a-popconfirm
                :title="`删除${row.isGroup ? '分组' : '评分项'}「${row.item.label || '未命名'}」？`"
                :description="
                  row.isGroup && (row.item.children?.length ?? 0) > 0
                    ? `该分组下的 ${row.item.children?.length} 个子项会一并删除`
                    : '确认后 6 秒内可在节点上方一键撤销'
                "
                ok-text="删除"
                cancel-text="取消"
                ok-type="danger"
                placement="left"
                @confirm="removeCriterion(row.item)"
              >
                <span class="shrink-0" @click.stop>
                  <button
                    type="button"
                    class="flex size-6 items-center justify-center rounded-md text-ui-400 opacity-60 transition hover:bg-danger/15 hover:text-danger hover:opacity-100 focus-visible:opacity-100"
                    title="删除（需确认，支持撤销）"
                  >
                    <Trash2 :size="12" />
                  </button>
                </span>
              </a-popconfirm>
            </div>

            <!-- 原地展开配置区 -->
            <div
              v-if="expandedId === row.item.id"
              class="flex flex-col gap-2 px-2.5 pb-2.5 pt-1.5"
            >
              <!-- 名称 + 怎么判：同行排布，避免输入框无谓拉满整行 -->
              <div class="flex min-w-0 items-center gap-2">
                <a-input
                  :value="row.item.label"
                  size="small"
                  :placeholder="row.isGroup ? '分组名称' : '评分项名称'"
                  class="min-w-0 flex-1"
                  :style="{ maxWidth: '260px' }"
                  @update:value="(v: string) => patchCriterion(row.item.id, { label: v })"
                />
                <div v-if="!row.isGroup" class="flex shrink-0 items-center gap-1.5">
                  <span class="whitespace-nowrap text-[10px] text-ui-400">怎么判</span>
                  <a-segmented
                    :value="row.item.judgeType"
                    :options="JUDGE_TYPE_OPTIONS"
                    size="small"
                    @update:value="(v: 'score' | 'choice') => patchCriterion(row.item.id, { judgeType: v }, true)"
                  />
                </div>
              </div>

              <!-- 仅第一层可配置「谁来判」 -->
              <div v-if="row.depth === 0" class="flex items-center gap-2">
                <span class="w-[38px] shrink-0 whitespace-nowrap text-[10px] text-ui-400">谁来判</span>
                <a-segmented
                  :value="row.effectiveEvaluator"
                  :options="EVALUATOR_SEGMENTS"
                  size="small"
                  class="shrink-0"
                  @update:value="(v: CriterionEvaluator) => selectEvaluator(row, v)"
                />
              </div>

              <!-- 第一层人工分组的 AI 预审开关 -->
              <div
                v-if="row.depth === 0 && row.effectiveEvaluator === 'human'"
                class="flex items-center justify-between rounded-md bg-amber-500/10 px-2 py-1 text-[10px] text-amber-300"
              >
                <span>人工审核前先由 AI 生成预审建议</span>
                <a-switch
                  :checked="row.item.aiPreReview !== false"
                  size="small"
                  @update:checked="(v: boolean) => patchCriterion(row.item.id, { aiPreReview: Boolean(v) }, true)"
                />
              </div>

              <!-- 分组节点提示：同组 Jev / AI 一次评完 -->
              <div
                v-if="row.isGroup && (row.effectiveEvaluator === 'jev' || row.effectiveEvaluator === 'agent')"
                class="rounded-md bg-accent/10 px-2 py-1 text-[10px] text-ui-300"
              >
                本组下 {{ row.item.children?.length ?? 0 }} 个子项将由
                <strong>{{ evaluatorMeta(row.effectiveEvaluator).label }}</strong> 一次批量评完
              </div>

              <!-- 评判标准说明 -->
              <a-textarea
                :value="row.item.instructions"
                :rows="2"
                size="small"
                :placeholder="row.isGroup ? '本分组的通用评判背景说明（可选，会传递给子项）' : '写清楚该评分项的标准要点'"
                @update:value="(v: string) => patchCriterion(row.item.id, { instructions: v })"
              />

              <!-- Python 脚本：仅保留紧凑的只读预览入口，不再内联展示代码编辑器 -->
              <div v-if="row.depth === 0 && row.effectiveEvaluator === 'python'" class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-[var(--overlay-soft)] px-2 py-1 text-[10px] transition hover:bg-[var(--overlay-hover)]"
                  :class="row.item.pythonCode?.trim() ? 'text-sky-300' : 'text-ui-400'"
                  :title="row.item.pythonCode?.trim() ? '打开只读脚本预览' : '留空则首次运行时由智能体自动编写'"
                  @click="openCodePreview(row)"
                >
                  <Code2 :size="10.5" class="shrink-0" />
                  <span class="min-w-0 flex-1 truncate text-left">
                    {{ row.item.pythonCode?.trim() ? '判断脚本已就绪' : '留空则首次运行时自动编写' }}
                  </span>
                  <template v-if="row.item.pythonCode?.trim()">
                    <span class="shrink-0 text-ui-500">{{ row.item.pythonCode.split('\n').length }} 行</span>
                    <Eye :size="10.5" class="shrink-0" />
                  </template>
                </button>
                <a-button
                  size="small"
                  type="primary"
                  ghost
                  :loading="generatingScriptId === row.item.id"
                  @click="generateScriptForGroup(row, model)"
                >
                  {{ row.item.pythonCode?.trim() ? '重写' : '写脚本' }}
                </a-button>
              </div>

              <!-- 叶子：打分核心数字 -->
              <div
                v-if="!row.isGroup && row.item.judgeType === 'score'"
                class="flex items-center gap-1.5 text-[10.5px] text-ui-300"
              >
                <span class="text-ui-400">满分</span>
                <a-input-number
                  :value="row.item.maxScore"
                  size="small"
                  :min="2"
                  :max="1000"
                  :controls="false"
                  :style="{ width: '52px' }"
                  class="text-center"
                  @update:value="(v: number | null) => patchCriterion(row.item.id, { maxScore: Math.max(2, Math.round(Number(v) || 5)) }, true)"
                />
                <span class="text-ui-400">及格</span>
                <a-input-number
                  :value="row.item.minScore"
                  size="small"
                  :min="0"
                  :max="row.item.maxScore"
                  :step="0.5"
                  :controls="false"
                  :style="{ width: '52px' }"
                  class="text-center"
                  @update:value="(v: number | null) => patchCriterion(row.item.id, { minScore: Number(v) || 0 }, true)"
                />
              </div>

              <!-- 叶子：选项列表 -->
              <div v-else-if="!row.isGroup" class="flex flex-col gap-1">
                <div class="flex items-center justify-between text-[10px] text-ui-400">
                  <span>选项与说明</span>
                  <span>勾选 = 算通过</span>
                </div>
                <div
                  v-for="(opt, oIdx) in row.item.options"
                  :key="oIdx"
                  class="flex items-center gap-1"
                >
                  <a-checkbox
                    :checked="(row.item.passOptions ?? []).includes(opt.key)"
                    @change="togglePassOption(row.item, opt.key)"
                  >
                    <span class="text-[9.5px] text-ui-400">通过</span>
                  </a-checkbox>
                  <a-input
                    :value="opt.key"
                    size="small"
                    placeholder="选项"
                    class="shrink-0"
                    :style="{ width: '72px' }"
                    @update:value="(v: string) => updateOption(row.item, oIdx, 'key', v)"
                  />
                  <a-textarea
                    :value="opt.description"
                    :auto-size="{ minRows: 1, maxRows: 3 }"
                    size="small"
                    placeholder="说明"
                    class="min-w-0 flex-1 resize-none"
                    @update:value="(v: string) => updateOption(row.item, oIdx, 'description', v)"
                  />
                  <button
                    type="button"
                    class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-400 opacity-70 hover:bg-danger/15 hover:text-danger hover:opacity-100"
                    :disabled="row.item.options.length <= 2"
                    @click="removeOption(row.item, oIdx)"
                  >
                    <Trash2 :size="11.5" />
                  </button>
                </div>
                <a-button size="small" type="dashed" class="self-start" @click="addOption(row.item)">+ 添加选项</a-button>
              </div>

              <!-- 高级设置折叠层（权重 / 必过 / Jev 模型 / 分档说明） -->
              <div class="flex flex-col gap-1.5 pt-0.5">
                <button
                  type="button"
                  class="flex items-center justify-between rounded-md px-1.5 py-1 text-[10px] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-200"
                  @click="advancedExpandedId = advancedExpandedId === row.item.id ? null : row.item.id"
                >
                  <span class="flex items-center gap-1">
                    <span class="flex items-center justify-center"><SlidersHorizontal :size="10.5" /></span>
                    <span>高级设置（权重 {{ row.item.weight }} · {{ row.item.required ? '必过' : '加权' }}）</span>
                  </span>
                  <span>{{ advancedExpandedId === row.item.id ? '收起' : '展开' }}</span>
                </button>

                <div
                  v-if="advancedExpandedId === row.item.id"
                  class="flex flex-col gap-2 px-0.5 pb-0.5"
                >
                  <div class="flex items-center justify-between gap-2 text-[10.5px]">
                    <div class="flex items-center gap-1.5">
                      <span class="text-ui-400">权重</span>
                      <a-input-number
                        :value="row.item.weight"
                        size="small"
                        :min="1"
                        :max="10"
                        :controls="false"
                        :style="{ width: '44px' }"
                        class="text-center"
                        @update:value="(v: number | null) => patchCriterion(row.item.id, { weight: Number(v) || 1 }, true)"
                      />
                    </div>
                    <label class="flex cursor-pointer items-center gap-1.5 text-ui-300">
                      <span>一票否决（必过）</span>
                      <a-switch
                        :checked="row.item.required"
                        size="small"
                        @update:checked="(v: boolean) => patchCriterion(row.item.id, { required: Boolean(v) }, true)"
                      />
                    </label>
                  </div>

                  <div v-if="row.depth === 0 && row.effectiveEvaluator === 'jev'" class="flex items-center gap-2 text-[10.5px]">
                    <span class="shrink-0 text-ui-400">Jev 模型</span>
                    <a-select
                      :value="row.item.jevModel || ''"
                      :options="jevModelOptions"
                      size="small"
                      :popup-match-select-width="false"
                      class="min-w-0 flex-1 max-w-[var(--node-select-max,100%)]"
                      @update:value="(v: string) => patchCriterion(row.item.id, { jevModel: v }, true)"
                    />
                  </div>

                  <div v-if="!row.isGroup && row.item.judgeType === 'score'" class="flex flex-col gap-1">
                    <button
                      type="button"
                      class="text-left text-[10px] text-accent-hi hover:underline"
                      @click="levelsExpandedId = levelsExpandedId === row.item.id ? null : row.item.id"
                    >
                      {{ levelsExpandedId === row.item.id ? '收起分档说明' : `编辑分档说明 (${row.item.levels?.length ?? 0} 档)` }}
                    </button>
                    <div v-if="levelsExpandedId === row.item.id" class="flex flex-col gap-1">
                      <div
                        v-for="(lv, lIdx) in row.item.levels"
                        :key="lIdx"
                        class="flex items-center gap-1"
                      >
                        <a-input
                          :value="lv"
                          size="small"
                          class="flex-1"
                          @update:value="(v: string) => updateLevel(row.item, lIdx, v)"
                        />
                        <button
                          type="button"
                          class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-400 opacity-70 hover:bg-danger/15 hover:text-danger hover:opacity-100"
                          :disabled="row.item.levels.length <= 2"
                          @click="removeLevel(row.item, lIdx)"
                        >
                          <Trash2 :size="11.5" />
                        </button>
                      </div>
                      <a-button size="small" type="dashed" class="self-start" @click="addLevel(row.item)">+ 添加分档</a-button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 底部操作行：锁定评分项 + 新增顶层评分项 + 保存为模板 + 综合判定规则 -->
        <div class="flex shrink-0 items-center justify-between gap-1.5 pt-0.5">
          <div class="flex shrink-0 items-center gap-1">
            <!-- 锁定后不再向智能体提供修改评分项的工具 -->
            <button
              type="button"
              class="flex size-6 shrink-0 items-center justify-center rounded-md transition"
              :class="
                criteriaLocked
                  ? 'bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'
                  : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
              "
              :title="
                criteriaLocked
                  ? '评分项已锁定（智能体不可修改，点击解锁）'
                  : '锁定评分项（锁定后智能体无法修改评分项）'
              "
              @click.stop="toggleCriteriaLocked"
            >
              <Lock v-if="criteriaLocked" :size="12" />
              <Unlock v-else :size="12" />
            </button>

            <a-button size="small" type="dashed" class="shrink-0" @click="addTopCriterion">
              <template #icon>
                <span class="inline-flex items-center justify-center"><Plus :size="11" /></span>
              </template>
              添加评分项 ({{ leafRows.length }})
            </a-button>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <!-- 必过左边：保存为模板按钮 -->
            <a-button
              size="small"
              type="text"
              class="flex shrink-0 items-center justify-center gap-1 px-1.5 text-[10.5px] text-ui-300 hover:text-ui-100"
              @click="saveTplOpen = !saveTplOpen"
            >
              <template #icon>
                <span class="inline-flex items-center justify-center"><BookmarkPlus :size="11" /></span>
              </template>
              保存为模板
            </a-button>

            <div
              v-if="!isSingleChoiceMode"
              class="flex shrink-0 items-center gap-1 rounded-lg bg-[var(--overlay-soft)] px-2 py-0.5 text-[10px] text-ui-300"
              title="判定顺序：先满足全部必过项，再要求树形加权综合分达到此及格线"
            >
              <span class="text-ui-400">必过 + ≥</span>
              <a-input-number
                v-model:value="passThreshold"
                size="small"
                :min="0"
                :max="100"
                :step="5"
                :controls="false"
                :style="{ width: '52px' }"
                class="text-center"
              />
              <span class="text-ui-400">%</span>
            </div>
          </div>
        </div>

        <!-- 行内保存为模板输入条（零弹窗） -->
        <div
          v-if="saveTplOpen"
          class="flex shrink-0 items-center gap-1.5 rounded-lg bg-accent/10 p-1.5"
        >
          <a-input
            v-model:value="newTplName"
            size="small"
            class="min-w-0 flex-1"
            placeholder="输入模板名称，回车保存"
            @press-enter="handleSaveAsTemplate"
          />
          <a-button size="small" type="primary" @click="handleSaveAsTemplate">保存</a-button>
          <a-button size="small" type="text" @click="saveTplOpen = false">取消</a-button>
        </div>

        <!-- 运行中实时进度反馈 -->
        <div
          v-if="data.state === 'running' && data.previewText"
          class="shrink-0 truncate rounded-lg bg-accent/15 px-2.5 py-1 text-[10.5px] text-accent-hi"
        >
          {{ data.previewText }}
        </div>

        <!-- 组件内嵌人工评分面板（零弹窗，直接在组件上完成评分） -->
        <QualityJudgeInlineReview
          v-else-if="pendingReview"
          :payload="pendingReview"
          :submitting="reviewSubmitting"
          :base-url="settings.normalizedUrl"
          @submit="handleSubmitReview"
        />

        <!-- 最终结果摘要条（点击直接进入完整结果预览） -->
        <button
          v-else-if="lastResult"
          type="button"
          class="flex w-full shrink-0 cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] transition hover:brightness-110"
          :class="resultBarClass"
          title="点击查看完整判断结果"
          @click="openResultDetail"
        >
          <span class="truncate font-medium">{{ lastResult.label || lastResult.winner }}</span>
          <span class="flex shrink-0 items-center gap-1.5">
            <span class="mono font-semibold">
              <template v-if="lastResult.batch">
                {{ lastResult.passedCount ?? 0 }}/{{ lastResult.total ?? 0 }}
              </template>
              <template v-else-if="lastResult.score100 !== undefined">
                {{ lastResult.score100 }}%
              </template>
            </span>
            <span class="flex items-center gap-0.5 text-[10px] opacity-80">
              <Eye :size="11" />
              详情
            </span>
          </span>
        </button>
        </div>

        <!-- 完整结果预览视图：支持切换每次判断记录，完整展示逐条逐项得分与评语 -->
        <div v-show="activeView === 'results'" class="flex min-h-0 flex-1 flex-col gap-1.5" @wheel.stop>
          <!-- 空状态 -->
          <div
            v-if="!activeResultEntry"
            class="flex flex-1 flex-col items-center justify-center gap-1 rounded-lg bg-ui-950/60 py-10 text-center text-[11px] text-ui-500"
          >
            <span>暂无判断结果</span>
            <span class="text-[10px] text-ui-500/80">运行工作流或在对话中执行评分后，每次完整结果会保留在这里</span>
          </div>

          <template v-else>
            <!-- 历史批次切换栏 -->
            <div class="flex shrink-0 items-center gap-1">
              <a-select
                v-if="resultHistory.length > 0"
                :value="activeResultEntry.id"
                size="small"
                class="min-w-0 flex-1"
                @change="(v: unknown) => { selectedResultId = String(v ?? '') }"
              >
                <a-select-option
                  v-for="(entry, idx) in resultHistory"
                  :key="entry.id"
                  :value="entry.id"
                >
                  第 {{ resultHistory.length - idx }} 次 · {{ fmtVersionTime(entry.at) }} ·
                  {{ entry.result.label || entry.result.winner || '完成' }}
                </a-select-option>
              </a-select>
              <span v-else class="flex-1 truncate text-[11px] text-ui-400">最新一次判断结果</span>
              <a-tooltip v-if="resultHistory.length > 0" title="清空历史记录">
                <a-button
                  type="text"
                  danger
                  size="small"
                  class="flex shrink-0 items-center justify-center"
                  @click="clearResultHistory"
                >
                  <Trash2 :size="12" />
                </a-button>
              </a-tooltip>
            </div>

            <!-- 本次判断总览条 -->
            <div
              class="flex shrink-0 flex-col gap-1 rounded-lg px-2.5 py-1.5 text-[11px]"
              :class="
                activeResultEntry.result.passed === false
                  ? 'bg-danger/15 text-danger'
                  : activeResultEntry.result.passed === true
                    ? 'bg-success/15 text-success'
                    : 'bg-accent/15 text-accent-hi'
              "
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium">
                  {{ activeResultEntry.result.label || activeResultEntry.result.winner }}
                </span>
                <span class="mono shrink-0 text-[10.5px] font-semibold">
                  <template v-if="activeResultEntry.result.batch">
                    通过 {{ activeResultEntry.result.passedCount ?? 0 }} / 未通过 {{ activeResultEntry.result.failedCount ?? 0 }} / 共 {{ activeResultEntry.result.total ?? 0 }}
                  </template>
                  <template v-else-if="activeResultEntry.result.score100 !== undefined">
                    综合 {{ activeResultEntry.result.score100 }}%
                  </template>
                </span>
              </div>
              <div
                v-if="activeResultEntry.result.reason"
                class="whitespace-pre-wrap break-words text-[10.5px] leading-relaxed text-ui-200"
              >
                {{ activeResultEntry.result.reason }}
              </div>
            </div>

            <!-- 批量结果筛选与展开控制 -->
            <div
              v-if="activeResultEntry.result.batch && (activeResultEntry.result.items?.length ?? 0) > 0"
              class="flex shrink-0 items-center justify-between gap-1 text-[10.5px]"
            >
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="rounded-md px-2 py-0.5 transition"
                  :class="
                    resultBatchFilter === 'all'
                      ? 'bg-accent/25 text-accent-hi'
                      : 'bg-ui-950/60 text-ui-400 hover:text-ui-200'
                  "
                  @click="resultBatchFilter = 'all'"
                >
                  全部 ({{ activeResultEntry.result.items?.length ?? 0 }})
                </button>
                <button
                  type="button"
                  class="rounded-md px-2 py-0.5 transition"
                  :class="
                    resultBatchFilter === 'failed'
                      ? 'bg-danger/25 text-danger'
                      : 'bg-ui-950/60 text-ui-400 hover:text-ui-200'
                  "
                  @click="resultBatchFilter = 'failed'"
                >
                  未通过 ({{ activeResultEntry.result.failedCount ?? 0 }})
                </button>
                <button
                  type="button"
                  class="rounded-md px-2 py-0.5 transition"
                  :class="
                    resultBatchFilter === 'passed'
                      ? 'bg-success/25 text-success'
                      : 'bg-ui-950/60 text-ui-400 hover:text-ui-200'
                  "
                  @click="resultBatchFilter = 'passed'"
                >
                  通过 ({{ activeResultEntry.result.passedCount ?? 0 }})
                </button>
              </div>
              <div class="flex items-center gap-1 text-[10px] text-ui-400">
                <button
                  type="button"
                  class="rounded px-1.5 py-0.5 hover:bg-[var(--overlay-hover)] hover:text-ui-200"
                  @click="setAllResultItemsExpanded(true)"
                >
                  全展开
                </button>
                <button
                  type="button"
                  class="rounded px-1.5 py-0.5 hover:bg-[var(--overlay-hover)] hover:text-ui-200"
                  @click="setAllResultItemsExpanded(false)"
                >
                  全收起
                </button>
              </div>
            </div>

            <!-- 可滚动结果明细列表 -->
            <div class="min-h-[160px] flex-1 space-y-1.5 overflow-y-auto rounded-lg bg-ui-950/60 p-1.5">
              <!-- 批量模式：逐条展示 -->
              <template v-if="activeResultEntry.result.batch && (activeResultEntry.result.items?.length ?? 0) > 0">
                <div
                  v-if="filteredBatchItems.length === 0"
                  class="py-6 text-center text-[11px] text-ui-500"
                >
                  该筛选条件下没有条目
                </div>
                <div
                  v-for="item in filteredBatchItems"
                  :key="item.index"
                  class="rounded-lg bg-ui-900/75 p-1.5 text-[11px]"
                >
                  <!-- 条目头 -->
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-1.5 text-left"
                    @click="toggleResultItem(item.index)"
                  >
                    <div class="flex min-w-0 flex-1 items-center gap-1.5">
                      <ChevronDown
                        v-if="expandedResultItems[item.index]"
                        :size="12"
                        class="shrink-0 text-ui-400"
                      />
                      <ChevronRight v-else :size="12" class="shrink-0 text-ui-400" />
                      <span class="mono shrink-0 text-[10px] text-ui-500">#{{ item.index + 1 }}</span>
                      <span class="min-w-0 flex-1 truncate font-medium text-ui-100">
                        {{ item.title || `条目 ${item.index + 1}` }}
                      </span>
                    </div>
                    <div class="flex shrink-0 items-center gap-1.5">
                      <span
                        v-if="item.score100 !== undefined"
                        class="mono text-[10.5px] text-ui-300"
                      >
                        {{ item.score100 }}%
                      </span>
                      <span
                        class="rounded px-1.5 py-0.5 text-[9.5px] font-medium"
                        :class="
                          item.passed
                            ? 'bg-success/15 text-success'
                            : 'bg-danger/15 text-danger'
                        "
                      >
                        {{ item.passed ? '通过' : '未通过' }}
                      </span>
                    </div>
                  </button>

                  <!-- 条目展开详情：总评 + 各评分项得分与完整说明 -->
                  <div
                    v-if="expandedResultItems[item.index]"
                    class="mt-1.5 space-y-1 pl-4"
                  >
                    <div
                      v-if="item.reason"
                      class="whitespace-pre-wrap break-words rounded bg-ui-950/70 px-2 py-1 text-[10.5px] leading-relaxed text-ui-300"
                    >
                      {{ item.reason }}
                    </div>
                    <div
                      v-for="v in item.verdicts ?? []"
                      :key="v.criterionId"
                      class="rounded bg-ui-950/80 px-2 py-1 text-[10.5px]"
                    >
                      <div class="flex items-center justify-between gap-1.5">
                        <span class="min-w-0 flex-1 truncate font-medium text-ui-200">
                          {{ v.label }}
                          <span
                            v-if="v.evaluator"
                            class="ml-1 text-[9.5px] font-normal text-ui-500"
                          >
                            {{ evaluatorMeta(v.evaluator as CriterionEvaluator).label }}
                          </span>
                        </span>
                        <span
                          class="mono shrink-0 font-semibold"
                          :class="v.passed ? 'text-success' : 'text-danger'"
                        >
                          {{ verdictScoreLabel(v) }}
                        </span>
                      </div>
                      <div
                        v-if="v.reason"
                        class="mt-0.5 whitespace-pre-wrap break-words text-[10px] leading-relaxed text-ui-400"
                      >
                        {{ v.reason }}
                      </div>
                    </div>
                  </div>
                </div>
              </template>

              <!-- 单条模式：直接完整展示所有分组与评分项明细 -->
              <template v-else>
                <div
                  v-for="v in activeResultEntry.result.verdicts ?? []"
                  :key="v.criterionId"
                  class="rounded-lg bg-ui-900/75 px-2 py-1.5 text-[10.5px]"
                >
                  <div class="flex items-center justify-between gap-1.5">
                    <span class="min-w-0 flex-1 truncate font-medium text-ui-100">
                      {{ v.label }}
                      <span
                        v-if="v.evaluator"
                        class="ml-1 text-[9.5px] font-normal text-ui-500"
                      >
                        {{ evaluatorMeta(v.evaluator as CriterionEvaluator).label }}
                      </span>
                    </span>
                    <span
                      class="mono shrink-0 font-semibold"
                      :class="v.passed ? 'text-success' : 'text-danger'"
                    >
                      {{ verdictScoreLabel(v) }}
                    </span>
                  </div>
                  <div
                    v-if="v.reason"
                    class="mt-1 whitespace-pre-wrap break-words text-[10.5px] leading-relaxed text-ui-300"
                  >
                    {{ v.reason }}
                  </div>
                </div>
                <div
                  v-if="(activeResultEntry.result.verdicts?.length ?? 0) === 0"
                  class="whitespace-pre-wrap break-words rounded bg-ui-900/60 p-2 font-mono text-[10px] text-ui-300"
                >
                  {{ activeResultEntry.raw }}
                </div>
              </template>
            </div>
          </template>
        </div>

        <!-- 版本管理视图：参考提示词优化，树形展示版本历史与快照预览 -->
        <div v-show="activeView === 'versions'" class="flex min-h-0 flex-1 flex-col gap-1.5" @wheel.stop>
          <!-- 版本操作栏：状态与提交按钮 -->
          <div class="flex shrink-0 items-center justify-between gap-1.5 rounded-lg bg-ui-950/60 px-2.5 py-1 text-[11px]">
            <span class="min-w-0 truncate text-ui-300">
              共 {{ versions.length }} 个版本
              <span v-if="isVersionDirty" class="ml-1 text-[10px] text-warn">有未提交修改</span>
            </span>
            <a-button
              type="text"
              size="small"
              class="flex shrink-0 items-center justify-center gap-1"
              @click.stop="startCommitVersion"
            >
              <GitCommitHorizontal :size="12" />
              提交版本
            </a-button>
          </div>

          <!-- 提交版本：一句话描述本次修改 -->
          <div v-if="committingVersion" class="flex shrink-0 items-center gap-1.5">
            <a-input
              v-model:value="commitVersionDesc"
              size="small"
              placeholder="用一句话说明本版本的评分标准改动"
              @press-enter="submitCommitVersion"
            />
            <a-button
              size="small"
              type="primary"
              :disabled="!commitVersionDesc.trim()"
              @click="submitCommitVersion"
            >
              确定
            </a-button>
            <a-button size="small" @click="committingVersion = false">取消</a-button>
          </div>

          <!-- 空状态 -->
          <div
            v-if="versions.length === 0"
            class="flex flex-1 flex-col items-center justify-center gap-1 rounded-lg bg-ui-950/60 py-8 text-center text-[11px] text-ui-500"
          >
            <span>还没有提交过评分表版本</span>
            <span class="text-[10px] text-ui-500/80">点击上方「提交版本」或让智能体自动打基线版本</span>
          </div>

          <!-- 版本列表树：版本节点 → 评分项快照预览 -->
          <a-tree
            v-else
            v-model:expanded-keys="versionExpandedKeys"
            class="min-h-[160px] flex-1 overflow-y-auto overflow-x-hidden rounded-lg bg-ui-950/60 p-1 text-[11px] [&_.ant-tree-node-content-wrapper]:min-w-0 [&_.ant-tree-node-content-wrapper]:flex-1 [&_.ant-tree-node-content-wrapper]:overflow-hidden [&_.ant-tree-title]:block [&_.ant-tree-title]:w-full [&_.ant-tree-title]:min-w-0 [&_.ant-tree-treenode]:w-full [&_.ant-tree-treenode]:min-w-0"
            block-node
            :selectable="false"
            :tree-data="versionTreeData"
          >
            <template #title="item">
              <!-- 版本一级节点 -->
              <div
                v-if="item.kind === 'version'"
                class="flex w-full min-w-0 items-center justify-between gap-1"
              >
                <span
                  class="min-w-0 flex-1 truncate"
                  :title="`v${item.no} ${item.title} (${fmtVersionTime(item.at ?? 0)})`"
                >
                  <span class="mono text-ui-400">v{{ item.no }}</span>
                  {{ item.title }}
                  <span class="ml-1 text-[10px] text-ui-500">{{ fmtVersionTime(item.at ?? 0) }}</span>
                </span>
                <div class="flex shrink-0 items-center gap-0.5">
                  <a-tooltip title="用此版本覆盖">
                    <a-button
                      type="text"
                      size="small"
                      class="flex items-center justify-center"
                      @click.stop="restoreVersion(item.versionId ?? '')"
                    >
                      <RotateCcw :size="12" />
                    </a-button>
                  </a-tooltip>
                  <a-tooltip title="删除版本">
                    <a-button
                      type="text"
                      danger
                      size="small"
                      class="flex items-center justify-center"
                      @click.stop="deleteVersion(item.versionId ?? '')"
                    >
                      <Trash2 :size="12" />
                    </a-button>
                  </a-tooltip>
                </div>
              </div>

              <!-- 版本内容预览（评分项树 + 综合及格线摘要） -->
              <div
                v-else
                class="max-h-[220px] w-full min-w-0 space-y-1 overflow-y-auto break-words rounded-lg bg-ui-950/80 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-ui-200"
              >
                <div class="text-[10px] text-ui-400">
                  综合及格线：<span class="mono text-ui-200">{{ item.passThreshold }}%</span>
                  · 共 {{ (item.criteria ?? []).length }} 组
                </div>
                <div
                  v-for="(g, idx) in (item.criteria ?? [])"
                  :key="g.id || idx"
                  class="rounded bg-ui-900/70 px-2 py-1"
                >
                  <div class="flex items-center justify-between gap-1">
                    <span class="truncate font-medium text-ui-100">{{ g.label }}</span>
                    <span class="shrink-0 text-[9.5px] text-ui-400">
                      {{ evaluatorMeta(g.evaluator).label }}
                      <template v-if="g.evaluator === 'python' && g.pythonCode?.trim()"> · 含脚本</template>
                    </span>
                  </div>
                  <div
                    v-if="g.children && g.children.length > 0"
                    class="mt-0.5 space-y-0.5 pl-2 text-[10px] text-ui-400"
                  >
                    <div v-for="c in g.children" :key="c.id" class="truncate">
                      · {{ c.label }}（{{ ruleShortTag(c) }}）
                    </div>
                  </div>
                  <div v-else class="mt-0.5 truncate text-[10px] text-ui-400">
                    {{ ruleShortTag(g) }}
                  </div>
                </div>
              </div>
            </template>
          </a-tree>
        </div>
      </div>

      <!-- 只读脚本预览弹窗（全局仅需一个实例） -->
      <CodePreviewDialog
        v-model:open="codePreviewOpen"
        :title="codePreviewTitle"
        :subtitle="codePreviewSubtitle"
        :code="codePreviewCode"
      />
    </template>
  </AgentNodeShell>
</template>

<style>
/*
 * 质量判断节点内统一用「底色」区分控件：去掉下拉、输入框、文本域、数字输入和虚线按钮的多层 1px 边框，
 * 只保留节点自身外框，避免卡片与分割线层层嵌套。
 */
.vue-flow__node-quality-judge {
  --node-select-max: 150px;
}

.vue-flow__node-quality-judge .ant-select:not(.ant-select-customize-input) .ant-select-selector {
  border-color: transparent;
  background-color: var(--color-ui-900);
}

.vue-flow__node-quality-judge
  .ant-select:not(.ant-select-customize-input):hover
  .ant-select-selector,
.vue-flow__node-quality-judge
  .ant-select-focused:not(.ant-select-customize-input)
  .ant-select-selector {
  border-color: transparent;
  background-color: var(--color-ui-800);
}

.vue-flow__node-quality-judge .ant-input,
.vue-flow__node-quality-judge .ant-input-number {
  border-color: transparent;
  background-color: var(--color-ui-900);
}

.vue-flow__node-quality-judge .ant-input:hover,
.vue-flow__node-quality-judge .ant-input:focus,
.vue-flow__node-quality-judge .ant-input-number:hover,
.vue-flow__node-quality-judge .ant-input-number-focused {
  border-color: transparent;
  background-color: var(--color-ui-800);
}

/* 聊天输入框（field）同样用底色承接，不再单独描边 */
.vue-flow__node-quality-judge textarea.field {
  border-color: transparent;
  background-color: var(--color-ui-900);
}

.vue-flow__node-quality-judge textarea.field:hover:not(:disabled) {
  border-color: transparent;
  background-color: var(--color-ui-800);
}

.vue-flow__node-quality-judge textarea.field:focus {
  border-color: transparent;
  background-color: var(--color-ui-800);
  box-shadow: 0 0 0 1px rgb(86 134 254 / 0.45);
}

/* 虚线按钮改为同色块轻按钮，减少边框线条 */
.vue-flow__node-quality-judge .ant-btn-dashed {
  border-color: transparent;
  background-color: var(--overlay-soft);
}

.vue-flow__node-quality-judge .ant-btn-dashed:hover {
  border-color: transparent;
  background-color: var(--overlay-hover);
  color: var(--color-ui-100);
}
</style>
