<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eraser,
  Eye,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'
import { highlightJson } from '@/utils/highlight'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

export type TaskState = 'pending' | 'running' | 'success' | 'failed' | 'expired' | 'canceled'

export interface TaskRecordItem {
  id: string
  table_name: string
  e_id: string
  task_name: string
  date: string
  opening: string
  pre_task_table: string
  pre_id: string
  pre_state: TaskState | ''
  input_data: string
  output_data: string
  extra_dict: string
  write_back_output: boolean
  retry_count: number
  state: TaskState
  deadline: string
  created_at: number
  updated_at: number
  ready?: boolean
}

const STATE_META: Record<TaskState, { label: string; color: string }> = {
  pending: { label: 'pending · 待执行', color: 'blue' },
  running: { label: 'running · 执行中', color: 'processing' },
  success: { label: 'success · 已完成', color: 'success' },
  failed: { label: 'failed · 失败', color: 'error' },
  expired: { label: 'expired · 已过期', color: 'default' },
  canceled: { label: 'canceled · 已取消', color: 'default' },
}

const STATE_OPTIONS: Array<{ value: TaskState; label: string }> = [
  { value: 'pending', label: 'pending（待执行）' },
  { value: 'running', label: 'running（执行中）' },
  { value: 'success', label: 'success（已完成）' },
  { value: 'failed', label: 'failed（失败）' },
  { value: 'expired', label: 'expired（已过期）' },
  { value: 'canceled', label: 'canceled（已取消）' },
]

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const toast = useToastStore()
const confirm = useConfirmStore()

const locked = computed(() => props.data.locked === true)

const tableName = computed(() => {
  const custom = String(props.data.widgets.tableName ?? '').trim()
  return custom || `task-${props.id}`
})

const stateFilter = computed({
  get: () => String(props.data.widgets.stateFilter ?? 'all'),
  set: (v: string) => graph.updateWidget(props.id, 'stateFilter', v),
})

const retentionHours = computed<number>({
  get: () => {
    const raw = props.data.widgets.retentionHours
    if (raw === '' || raw === undefined || raw === null) return 24
    const n = Number(raw)
    return Number.isFinite(n) && n >= 0 ? Math.min(720, Math.round(n)) : 24
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) && n >= 0 ? Math.min(720, Math.round(n)) : 24
    graph.updateWidget(props.id, 'retentionHours', clamped)
  },
})

const RETENTION_OPTIONS = [
  { label: '6小时后隐藏', value: 6 },
  { label: '1天后隐藏', value: 24 },
  { label: '3天后隐藏', value: 72 },
  { label: '7天后隐藏', value: 168 },
  { label: '永久保留', value: 0 },
]

const keyword = ref('')
const dateFilter = ref<string>('')
const loading = ref(false)
const saving = ref(false)
const batchUpdating = ref(false)
const batchDeleting = ref(false)
const tasks = ref<TaskRecordItem[]>([])
const selectedRowKeys = ref<string[]>([])
const expandedRowKeys = ref<string[]>([])
const copiedRowKey = ref<string | null>(null)
const tableHostRef = ref<HTMLElement | null>(null)
const tableScrollY = ref<number>(340)
let tableHostObserver: ResizeObserver | null = null
let activeFetchController: AbortController | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let fetchSeq = 0

const rowSelection = computed(() =>
  locked.value
    ? undefined
    : {
        selectedRowKeys: selectedRowKeys.value,
        onChange: (keys: Array<string | number>) => {
          selectedRowKeys.value = keys.map(String)
        },
      },
)

const columns = [
  { title: '任务信息', key: 'task', width: 150 },
  { title: '状态', key: 'state', width: 76, align: 'center' as const },
  { title: '重试', key: 'retry_count', width: 48, align: 'center' as const },
  { title: '任务日期', key: 'date', width: 86, align: 'center' as const },
  { title: '开始 / 截止', key: 'window', width: 142 },
  { title: '前置依赖', key: 'pre', width: 112 },
  { title: '数据', key: 'data', width: 114 },
  { title: '操作', key: 'actions', width: 52, align: 'center' as const },
]

function todayYmd(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

async function fetchTasks(silent = true, retryLeft = 2) {
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  if (activeFetchController) {
    activeFetchController.abort()
    activeFetchController = null
  }

  const seq = ++fetchSeq
  const controller = new AbortController()
  activeFetchController = controller
  const timeoutId = setTimeout(() => controller.abort(), 10000)

  loading.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/tasks/batch-query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        tableName: tableName.value,
        retentionHours: retentionHours.value,
        ...(stateFilter.value && stateFilter.value !== 'all' ? { states: [stateFilter.value] } : {}),
        ...((dateFilter.value ?? '').trim() ? { date: (dateFilter.value ?? '').trim() } : {}),
        ...((keyword.value ?? '').trim() ? { keyword: (keyword.value ?? '').trim() } : {}),
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      items?: TaskRecordItem[]
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `查询失败 (${resp.status})`)
    if (seq !== fetchSeq) return
    tasks.value = Array.isArray(data.items) ? data.items : []
    const validIds = new Set(tasks.value.map((t) => t.id))
    selectedRowKeys.value = selectedRowKeys.value.filter((k) => validIds.has(k))
    expandedRowKeys.value = expandedRowKeys.value.filter((k) => validIds.has(k))
  } catch (err) {
    if (seq !== fetchSeq) return
    if (silent && retryLeft > 0) {
      retryTimer = setTimeout(() => {
        retryTimer = null
        void fetchTasks(true, retryLeft - 1)
      }, 1200)
      return
    }
    if (!silent) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? '请求超时，请检查后端服务是否在线'
          : err instanceof Error
            ? err.message
            : String(err)
      toast.push('error', '读取任务列表失败', msg)
    }
  } finally {
    clearTimeout(timeoutId)
    if (activeFetchController === controller) {
      activeFetchController = null
    }
    if (seq === fetchSeq) {
      loading.value = false
    }
  }
}

onMounted(() => {
  void fetchTasks(true)
  const el = tableHostRef.value
  if (el && typeof ResizeObserver !== 'undefined') {
    const syncHeight = () => {
      const h = el.clientHeight
      if (h > 60) {
        tableScrollY.value = Math.max(120, h - 30)
      }
    }
    syncHeight()
    tableHostObserver = new ResizeObserver(syncHeight)
    tableHostObserver.observe(el)
  }
})

onBeforeUnmount(() => {
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  if (activeFetchController) {
    activeFetchController.abort()
    activeFetchController = null
  }
  tableHostObserver?.disconnect()
  tableHostObserver = null
})

watch(
  [
    tableName,
    stateFilter,
    retentionHours,
    () => props.data.widgets.taskRev,
    () => settings.serverOnline,
  ],
  () => {
    void fetchTasks(true)
  },
)

// 重命名任务组件时，同步迁移数据库里的 table_name（若与其他任务组件重名则自动附加节点 ID 防冲突）
watch(
  () => props.data.title,
  async (nextTitle, prevTitle) => {
    const next = (nextTitle ?? '').trim()
    const prev = (prevTitle ?? '').trim()
    if (!next || !prev || next === prev) return
    const oldTable = tableName.value
    const conflict = graph.nodes.some(
      (n) =>
        n.id !== props.id &&
        n.data.kind === 'task-list' &&
        (String(n.data.widgets.tableName ?? '').trim() || `task-${n.id}`) === next,
    )
    const targetTable = conflict ? `${next}-${props.id}` : next
    if (targetTable === oldTable) return
    try {
      await fetch(`${settings.normalizedUrl}/api/tasks/rename-table`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldTableName: oldTable, newTableName: targetTable }),
      })
    } catch {
      /* ignore network error */
    }
    graph.updateWidget(props.id, 'tableName', targetTable)
  },
)

// 新建（支持单条/批量）/ 编辑任务弹窗
const modalOpen = ref(false)
const editingId = ref<string | null>(null)
const batchCreateMode = ref(false)
const batchCreateText = ref('')
const form = ref({
  id: '',
  e_id: '',
  task_name: '',
  date: todayYmd(),
  opening: '',
  pre_task_table: '',
  pre_id: '',
  pre_state: '' as TaskState | '',
  input_data: '{}',
  output_data: '{}',
  extra_dict: '{}',
  write_back_output: false,
  retry_count: 0,
  state: 'pending' as TaskState,
  deadline: '',
})

function openCreateModal() {
  if (locked.value) return
  editingId.value = null
  batchCreateMode.value = false
  batchCreateText.value = ''
  form.value = {
    id: '',
    e_id: '',
    task_name: '',
    date: todayYmd(),
    opening: '',
    pre_task_table: '',
    pre_id: '',
    pre_state: '',
    input_data: '{}',
    output_data: '{}',
    extra_dict: '{}',
    write_back_output: false,
    retry_count: 0,
    state: 'pending',
    deadline: '',
  }
  modalOpen.value = true
}

function openEditModal(item: TaskRecordItem) {
  editingId.value = item.id
  batchCreateMode.value = false
  form.value = {
    id: item.id,
    e_id: item.e_id,
    task_name: item.task_name,
    date: item.date,
    opening: item.opening,
    pre_task_table: item.pre_task_table,
    pre_id: item.pre_id,
    pre_state: item.pre_state,
    input_data: item.input_data || '{}',
    output_data: item.output_data || '{}',
    extra_dict: item.extra_dict || '{}',
    write_back_output: item.write_back_output === true,
    retry_count: Number.isFinite(Number(item.retry_count)) ? Math.max(0, Math.floor(Number(item.retry_count))) : 0,
    state: item.state,
    deadline: item.deadline,
  }
  modalOpen.value = true
}

function validateJsonField(label: string, raw: string): boolean {
  const s = raw.trim()
  if (!s) return true
  try {
    JSON.parse(s)
    return true
  } catch {
    toast.push('warning', `${label} 不是合法 JSON`)
    return false
  }
}

async function submitTask() {
  if (locked.value || saving.value) return
  const isEdit = Boolean(editingId.value)

  if (
    !validateJsonField('input_data', form.value.input_data) ||
    !validateJsonField('output_data', form.value.output_data) ||
    !validateJsonField('extra_dict', form.value.extra_dict)
  ) {
    return
  }

  const baseFields = {
    table_name: tableName.value,
    date: form.value.date ?? '',
    opening: form.value.opening ?? '',
    deadline: form.value.deadline ?? '',
    pre_task_table: form.value.pre_task_table ?? '',
    pre_id: form.value.pre_id ?? '',
    pre_state: form.value.pre_state ?? '',
    input_data: form.value.input_data || '{}',
    output_data: form.value.output_data || '{}',
    extra_dict: form.value.extra_dict || '{}',
    write_back_output: form.value.write_back_output === true,
    retry_count: Number.isFinite(Number(form.value.retry_count))
      ? Math.max(0, Math.floor(Number(form.value.retry_count)))
      : 0,
    state: form.value.state,
  }

  let tasksToCreate: Array<Record<string, unknown>> = []
  if (!isEdit) {
    if (batchCreateMode.value) {
      const raw = batchCreateText.value.trim()
      if (!raw) {
        toast.push('warning', '请输入要批量新增的任务（每行一个任务名，或 JSON 数组）')
        return
      }
      if (raw.startsWith('[')) {
        try {
          const arr = JSON.parse(raw) as unknown
          if (!Array.isArray(arr) || arr.length === 0) throw new Error('JSON 数组为空')
          tasksToCreate = arr.map((item) => {
            if (typeof item === 'string') return { ...baseFields, task_name: item.trim() }
            if (item && typeof item === 'object') {
              return { ...baseFields, ...(item as Record<string, unknown>), table_name: tableName.value }
            }
            return { ...baseFields, task_name: String(item) }
          })
        } catch (err) {
          toast.push('warning', '批量 JSON 解析失败', err instanceof Error ? err.message : String(err))
          return
        }
      } else {
        const lines = raw
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
        if (lines.length === 0) {
          toast.push('warning', '请至少输入一条任务名')
          return
        }
        tasksToCreate = lines.map((line) => ({ ...baseFields, task_name: line }))
      }
    } else {
      if (!form.value.task_name.trim()) {
        toast.push('warning', '请填写任务名')
        return
      }
      tasksToCreate = [
        {
          ...baseFields,
          id: form.value.id,
          e_id: form.value.e_id,
          task_name: form.value.task_name.trim(),
        },
      ]
    }
  } else if (!form.value.task_name.trim()) {
    toast.push('warning', '请填写任务名')
    return
  }

  saving.value = true
  try {
    const resp = isEdit
      ? await fetch(`${settings.normalizedUrl}/api/tasks/batch-update`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: [
              {
                id: editingId.value!,
                ...baseFields,
                e_id: form.value.e_id,
                task_name: form.value.task_name.trim(),
              },
            ],
          }),
        })
      : await fetch(`${settings.normalizedUrl}/api/tasks/batch-create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tableName: tableName.value,
            tasks: tasksToCreate,
          }),
        })
    const data = (await resp.json().catch(() => ({}))) as { count?: number; error?: string }
    if (!resp.ok) throw new Error(data.error || `保存失败 (${resp.status})`)
    modalOpen.value = false
    toast.push(
      'success',
      isEdit ? '任务已更新' : `已新增 ${data.count ?? tasksToCreate.length} 条任务`,
    )
    await fetchTasks(true)
  } catch (err) {
    toast.push('error', '保存任务失败', err instanceof Error ? err.message : String(err))
  } finally {
    saving.value = false
  }
}

async function quickChangeState(item: TaskRecordItem, nextState: TaskState) {
  if (locked.value || item.state === nextState) return
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/tasks/batch-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [item.id], patch: { state: nextState } }),
    })
    if (!resp.ok) throw new Error(`更新失败 (${resp.status})`)
    await fetchTasks(true)
  } catch (err) {
    toast.push('error', '更新状态失败', err instanceof Error ? err.message : String(err))
  }
}

async function quickToggleWriteBack(item: TaskRecordItem, checked: boolean) {
  if (locked.value) return
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/tasks/batch-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [item.id], patch: { write_back_output: checked } }),
    })
    if (!resp.ok) throw new Error(`更新失败 (${resp.status})`)
    item.write_back_output = checked
    await fetchTasks(true)
  } catch (err) {
    toast.push('error', '更新回写设置失败', err instanceof Error ? err.message : String(err))
  }
}

async function batchChangeState(nextState: TaskState) {
  if (locked.value || batchUpdating.value || selectedRowKeys.value.length === 0) return
  batchUpdating.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/tasks/batch-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: selectedRowKeys.value, patch: { state: nextState } }),
    })
    const data = (await resp.json().catch(() => ({}))) as { count?: number; error?: string }
    if (!resp.ok) throw new Error(data.error || `批量更新失败 (${resp.status})`)
    toast.push('success', `已将 ${data.count ?? selectedRowKeys.value.length} 条任务设为 ${nextState}`)
    selectedRowKeys.value = []
    await fetchTasks(true)
  } catch (err) {
    toast.push('error', '批量更新状态失败', err instanceof Error ? err.message : String(err))
  } finally {
    batchUpdating.value = false
  }
}

async function removeTask(item: TaskRecordItem) {
  if (locked.value) return
  const ok = await confirm.ask({
    title: `删除任务「${item.task_name}」？`,
    message: `任务 ID：${item.id}，删除后无法恢复。`,
    confirmLabel: '删除',
    danger: true,
  })
  if (!ok) return
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/tasks/batch-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [item.id] }),
    })
    if (!resp.ok) throw new Error(`删除失败 (${resp.status})`)
    toast.push('info', `已删除任务「${item.task_name}」`)
    await fetchTasks(true)
  } catch (err) {
    toast.push('error', '删除任务失败', err instanceof Error ? err.message : String(err))
  }
}

async function batchRemoveTasks() {
  if (locked.value || batchDeleting.value || selectedRowKeys.value.length === 0) return
  const count = selectedRowKeys.value.length
  const ok = await confirm.ask({
    title: `批量删除选中的 ${count} 条任务？`,
    message: '删除后无法恢复，请确认。',
    confirmLabel: `删除 ${count} 条`,
    danger: true,
  })
  if (!ok) return
  batchDeleting.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/tasks/batch-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: selectedRowKeys.value }),
    })
    const data = (await resp.json().catch(() => ({}))) as { deleted?: number; error?: string }
    if (!resp.ok) throw new Error(data.error || `批量删除失败 (${resp.status})`)
    toast.push('info', `已批量删除 ${data.deleted ?? count} 条任务`)
    selectedRowKeys.value = []
    await fetchTasks(true)
  } catch (err) {
    toast.push('error', '批量删除失败', err instanceof Error ? err.message : String(err))
  } finally {
    batchDeleting.value = false
  }
}

const clearingAll = ref(false)

async function clearAllTasks() {
  if (locked.value || clearingAll.value) return
  const ok = await confirm.ask({
    title: '清空当前任务列表？',
    message: '将删除该任务表中的所有任务记录且无法恢复，请确认。',
    confirmLabel: '确认清空',
    danger: true,
  })
  if (!ok) return
  clearingAll.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/tasks/clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tableName: tableName.value }),
    })
    const data = (await resp.json().catch(() => ({}))) as { deleted?: number; error?: string }
    if (!resp.ok) throw new Error(data.error || `清空失败 (${resp.status})`)
    selectedRowKeys.value = []
    toast.push('info', `已清空任务列表（共 ${data.deleted ?? 0} 条）`)
    await fetchTasks(true)
  } catch (err) {
    toast.push('error', '清空失败', err instanceof Error ? err.message : String(err))
  } finally {
    clearingAll.value = false
  }
}

// JSON 预览弹窗（按字段独立预览，支持切换与一键复制）
type JsonFieldKey = 'input_data' | 'output_data' | 'extra_dict'
const JSON_FIELD_LABELS: Record<JsonFieldKey, string> = {
  input_data: '启动数据 (input_data)',
  output_data: '结束数据 (output_data)',
  extra_dict: '附加信息 (extra_dict)',
}
const jsonViewer = ref<{ item: TaskRecordItem; field: JsonFieldKey } | null>(null)
const copiedJson = ref(false)

function openJsonPreview(item: TaskRecordItem, field: JsonFieldKey) {
  jsonViewer.value = { item, field }
  copiedJson.value = false
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw || '{}'), null, 2)
  } catch {
    return raw || '{}'
  }
}

function isEmptyJson(raw?: string): boolean {
  const s = (raw ?? '').trim()
  return !s || s === '{}' || s === '[]' || s === 'null'
}

const activeJsonFormatted = computed(() => {
  if (!jsonViewer.value) return ''
  return prettyJson(jsonViewer.value.item[jsonViewer.value.field])
})

const activeJsonHighlighted = computed(() => highlightJson(activeJsonFormatted.value))

async function copyActiveJson() {
  if (!activeJsonFormatted.value) return
  try {
    await navigator.clipboard.writeText(activeJsonFormatted.value)
    copiedJson.value = true
    setTimeout(() => {
      copiedJson.value = false
    }, 1200)
  } catch {
    /* ignore */
  }
}

async function copyRowJson(rowId: string, field: 'input_data' | 'output_data', raw: string) {
  const formatted = prettyJson(raw)
  try {
    await navigator.clipboard.writeText(formatted)
    const token = `${rowId}:${field}`
    copiedRowKey.value = token
    setTimeout(() => {
      if (copiedRowKey.value === token) copiedRowKey.value = null
    }, 1200)
  } catch {
    /* ignore */
  }
}

// 展开行输入 JSON：双击鼠标所在行进入编辑，失焦保存
const editingInputRowId = ref<string | null>(null)
const editingInputDraft = ref('')
const savingInputRowId = ref<string | null>(null)
const inputEditorRef = ref<unknown>(null)

function startEditRowInput(record: TaskRecordItem, ev: MouseEvent) {
  if (locked.value || savingInputRowId.value === record.id) return
  const formatted = prettyJson(record.input_data)
  const offset = resolveDblClickOffset(ev, formatted)
  const container = ev.currentTarget as HTMLElement | null
  const preferredRelY = container ? ev.clientY - container.getBoundingClientRect().top : undefined
  editingInputDraft.value = formatted
  editingInputRowId.value = record.id
  nextTick(() => {
    const el = Array.isArray(inputEditorRef.value) ? inputEditorRef.value[0] : inputEditorRef.value
    focusTextareaAtOffset(el, offset, preferredRelY)
  })
}

async function commitRowInput(record: TaskRecordItem) {
  if (editingInputRowId.value !== record.id) return
  const draft = editingInputDraft.value
  const originalFormatted = prettyJson(record.input_data)
  editingInputRowId.value = null
  if (locked.value || draft === originalFormatted) return
  const nextVal = draft.trim() || '{}'
  if (!validateJsonField('input_data', nextVal)) return

  savingInputRowId.value = record.id
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/tasks/batch-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ id: record.id, input_data: nextVal }],
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as { error?: string }
    if (!resp.ok) throw new Error(data.error || `保存失败 (${resp.status})`)
    record.input_data = nextVal
    toast.push('success', '已保存输入数据')
    await fetchTasks(true)
  } catch (err) {
    toast.push('error', '保存输入失败', err instanceof Error ? err.message : String(err))
  } finally {
    if (savingInputRowId.value === record.id) savingInputRowId.value = null
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 顶部：单行筛选与操作栏 -->
        <div class="nodrag nopan flex shrink-0 flex-nowrap items-center gap-1.5" @mousedown.stop>
          <a-select
            v-model:value="stateFilter"
            size="small"
            class="w-[92px] shrink-0"
          >
            <a-select-option value="all">全部状态</a-select-option>
            <a-select-option v-for="opt in STATE_OPTIONS" :key="opt.value" :value="opt.value">
              {{ opt.value }}
            </a-select-option>
          </a-select>
          <!-- 已完成/失败任务自动逻辑删除配置（默认 1 天） -->
          <a-select
            v-model:value="retentionHours"
            size="small"
            class="w-[96px] shrink-0"
            title="已完成或失败的任务超过此时长后自动逻辑删除（不再在表格显示）"
            :options="RETENTION_OPTIONS"
          />

          <a-date-picker
            v-model:value="dateFilter"
            value-format="YYYY-MM-DD"
            size="small"
            allow-clear
            placeholder="任务日期"
            class="w-[118px] shrink-0"
            @change="fetchTasks(true)"
          />

          <a-input
            v-model:value="keyword"
            size="small"
            allow-clear
            placeholder="搜索任务名 / id / e_id…"
            class="min-w-0 flex-1"
            @press-enter="fetchTasks(false)"
            @change="!keyword && fetchTasks(true)"
          >
            <template #prefix>
              <Search :size="11" class="text-ui-500" />
            </template>
          </a-input>

          <a-button
            size="small"
            class="shrink-0"
            :loading="loading"
            title="刷新任务列表"
            @click="fetchTasks(false)"
          >
            <template #icon>
              <RefreshCw :size="11" />
            </template>
          </a-button>

          <a-button
            v-if="!locked"
            size="small"
            class="shrink-0"
            :loading="clearingAll"
            :disabled="clearingAll"
            title="清空当前任务列表"
            @click="clearAllTasks"
          >
            <template #icon>
              <Eraser :size="11" />
            </template>
          </a-button>

          <a-button
            v-if="!locked"
            type="primary"
            size="small"
            class="shrink-0"
            @click="openCreateModal"
          >
            <template #icon>
              <Plus :size="11" />
            </template>
            新建任务
          </a-button>
        </div>

        <!-- 批量操作栏（多选任务后展示） -->
        <div
          v-if="!locked && selectedRowKeys.length > 0"
          class="nodrag nopan flex shrink-0 items-center justify-between gap-2 rounded-md bg-accent/12 px-2.5 py-1 text-[10.5px] text-ui-200"
          @mousedown.stop
        >
          <span>已选 <b>{{ selectedRowKeys.length }}</b> 项</span>
          <div class="flex items-center gap-1.5">
            <a-dropdown :trigger="['click']">
              <a-button size="small" :loading="batchUpdating">
                批量改状态
              </a-button>
              <template #overlay>
                <a-menu @click="({ key }: { key: string }) => batchChangeState(key as TaskState)">
                  <a-menu-item v-for="opt in STATE_OPTIONS" :key="opt.value">
                    {{ opt.label }}
                  </a-menu-item>
                </a-menu>
              </template>
            </a-dropdown>
            <a-button
              size="small"
              danger
              :loading="batchDeleting"
              @click="batchRemoveTasks"
            >
              批量删除
            </a-button>
            <a-button size="small" type="text" @click="selectedRowKeys = []">
              取消
            </a-button>
          </div>
        </div>

        <!-- 中部：Ant Design 任务表格（高度自适应占满节点剩余空间） -->
        <div
          ref="tableHostRef"
          class="task-ant-table nodrag nopan -mx-2.5 flex min-h-[180px] flex-1 flex-col overflow-hidden rounded-md bg-ui-950/60"
          @mousedown.stop
          @wheel.stop
        >
          <a-spin :spinning="loading" class="flex min-h-0 flex-1 flex-col">
            <a-table
              v-model:expanded-row-keys="expandedRowKeys"
              :columns="columns"
              :data-source="tasks"
              :row-selection="rowSelection"
              :pagination="false"
              :expand-column-width="26"
              :scroll="{ y: data.height ? tableScrollY : 340 }"
              row-key="id"
              size="small"
              table-layout="fixed"
            >
              <!-- 行展开图标 -->
              <template #expandIcon="{ expanded, onExpand, record }">
                <button
                  type="button"
                  class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  :title="expanded ? '收起输入/输出' : '展开输入/输出 JSON'"
                  @click.stop="(e) => onExpand(record, e)"
                >
                  <ChevronDown v-if="expanded" :size="12" />
                  <ChevronRight v-else :size="12" />
                </button>
              </template>

              <!-- 展开行：并排以 JSON 展示输入与输出 -->
              <template #expandedRowRender="{ record }">
                <div class="grid grid-cols-2 gap-2 px-1 py-1">
                  <!-- 左侧：输入 JSON -->
                  <div class="min-w-0 rounded-lg bg-ui-950/90 p-2">
                    <div class="mb-1 flex items-center justify-between gap-1">
                      <span class="text-[9.5px] font-medium text-ui-300">
                        输入 (input_data)
                        <span v-if="savingInputRowId === record.id" class="ml-1 text-[9px] text-accent">
                          保存中…
                        </span>
                      </span>
                      <button
                        type="button"
                        class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                        title="复制输入 JSON"
                        @click.stop="copyRowJson(record.id, 'input_data', record.input_data)"
                      >
                        <Check
                          v-if="copiedRowKey === `${record.id}:input_data`"
                          :size="10"
                          class="text-emerald-400"
                        />
                        <Copy v-else :size="10" />
                      </button>
                    </div>
                    <a-textarea
                      v-if="editingInputRowId === record.id"
                      ref="inputEditorRef"
                      v-model:value="editingInputDraft"
                      class="mono w-full text-[9.5px] leading-relaxed"
                      :auto-size="{ minRows: 4, maxRows: 12 }"
                      @mousedown.stop
                      @wheel.stop
                      @blur="commitRowInput(record)"
                    />
                    <pre
                      v-else
                      class="mono m-0 max-h-[220px] select-text overflow-auto rounded bg-ui-900/60 p-2 text-[9.5px] leading-relaxed text-ui-200"
                      :class="!locked && 'cursor-text'"
                      :title="locked ? undefined : '双击编辑输入 JSON'"
                      @dblclick.stop="startEditRowInput(record, $event)"
                      v-html="highlightJson(prettyJson(record.input_data))"
                    />
                  </div>

                  <!-- 右侧：输出 JSON -->
                  <div class="min-w-0 rounded-lg bg-ui-950/90 p-2">
                    <div class="mb-1 flex items-center justify-between gap-1">
                      <span class="text-[9.5px] font-medium text-ui-300">输出 (output_data)</span>
                      <button
                        type="button"
                        class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                        title="复制输出 JSON"
                        @click.stop="copyRowJson(record.id, 'output_data', record.output_data)"
                      >
                        <Check
                          v-if="copiedRowKey === `${record.id}:output_data`"
                          :size="10"
                          class="text-emerald-400"
                        />
                        <Copy v-else :size="10" />
                      </button>
                    </div>
                    <pre
                      class="mono m-0 max-h-[220px] select-text overflow-auto rounded bg-ui-900/60 p-2 text-[9.5px] leading-relaxed text-ui-200"
                      v-html="highlightJson(prettyJson(record.output_data))"
                    />
                  </div>
                </div>
              </template>
              <template #emptyText>
                <div class="py-4 text-[10.5px] text-ui-500">
                  暂无任务，点击右上角「新建任务」或连入智能体自动创建
                </div>
              </template>

              <template #bodyCell="{ column, record }">
                <!-- 列 1：任务信息（task_name + id + e_id） -->
                <template v-if="column.key === 'task'">
                  <div class="min-w-0 space-y-0.5">
                    <div class="flex items-center gap-1">
                      <span
                        class="truncate text-[10.5px] font-medium text-ui-100"
                        :title="record.task_name"
                      >
                        {{ record.task_name }}
                      </span>
                      <span
                        v-if="record.ready"
                        class="shrink-0 rounded bg-emerald-500/15 px-1 text-[8.5px] text-emerald-400"
                        title="已满足开始时间与前置条件，可执行"
                      >
                        就绪
                      </span>
                    </div>
                    <div class="mono truncate text-[9px] text-ui-400" :title="`id: ${record.id}`">
                      <span class="text-ui-500">id:</span> {{ record.id }}
                    </div>
                    <div class="mono truncate text-[9px] text-ui-400" :title="`e_id: ${record.e_id || '-'}`">
                      <span class="text-ui-500">e_id:</span> {{ record.e_id || '-' }}
                    </div>
                  </div>
                </template>

                <!-- 列 2：状态（state）与每条任务的回写输出开关 -->
                <template v-else-if="column.key === 'state'">
                  <div class="flex flex-col items-center gap-1">
                    <a-dropdown v-if="!locked" :trigger="['click']">
                      <a-tag
                        :color="STATE_META[record.state as TaskState]?.color || 'default'"
                        :bordered="false"
                        class="m-0 cursor-pointer rounded text-[9.5px]"
                        title="点击切换状态"
                      >
                        {{ record.state }}
                      </a-tag>
                      <template #overlay>
                        <a-menu
                          @click="({ key }: { key: string }) => quickChangeState(record, key as TaskState)"
                        >
                          <a-menu-item v-for="opt in STATE_OPTIONS" :key="opt.value">
                            {{ opt.label }}
                          </a-menu-item>
                        </a-menu>
                      </template>
                    </a-dropdown>
                    <a-tag
                      v-else
                      :color="STATE_META[record.state as TaskState]?.color || 'default'"
                      :bordered="false"
                      class="m-0 rounded text-[9.5px]"
                    >
                      {{ record.state }}
                    </a-tag>
                    <a-tooltip :title="record.write_back_output ? '已开启回写输出' : '不需要回写输出'">
                      <div class="flex items-center gap-1" @click.stop>
                        <a-switch
                          :checked="record.write_back_output === true"
                          size="small"
                          :disabled="locked"
                          @change="(v: boolean) => quickToggleWriteBack(record, Boolean(v))"
                        />
                        <span class="text-[8.5px] text-ui-400">回写</span>
                      </div>
                    </a-tooltip>
                  </div>
                </template>

                <!-- 列 3：重试次数（retry_count） -->
                <template v-else-if="column.key === 'retry_count'">
                  <span
                    class="mono text-[10px]"
                    :class="(record.retry_count ?? 0) > 0 ? 'font-medium text-amber-400' : 'text-ui-400'"
                  >
                    {{ record.retry_count ?? 0 }}
                  </span>
                </template>

                <!-- 列 4：任务日期（date 独立一列） -->
                <template v-else-if="column.key === 'date'">
                  <span class="mono text-[9.5px] text-ui-200">{{ record.date || '-' }}</span>
                </template>

                <!-- 列 4：开始 / 截止时间（opening + deadline） -->
                <template v-else-if="column.key === 'window'">
                  <div class="mono space-y-0.5 text-[9px]">
                    <div class="truncate" :class="record.opening ? 'text-ui-200' : 'text-ui-500'" :title="record.opening || '随时可执行'">
                      <span class="text-ui-500">起:</span> {{ record.opening || '随时' }}
                    </div>
                    <div class="truncate text-ui-300" :title="record.deadline || '-'">
                      <span class="text-ui-500">止:</span> {{ record.deadline || '-' }}
                    </div>
                  </div>
                </template>

                <!-- 列 5：前置依赖（pre_task_table + pre_id + pre_state） -->
                <template v-else-if="column.key === 'pre'">
                  <div v-if="record.pre_task_table || record.pre_id || record.pre_state" class="space-y-0.5 text-[9px]">
                    <div class="truncate text-ui-200" :title="record.pre_task_table || '-'">
                      <span class="text-ui-500">组件:</span> {{ record.pre_task_table || '-' }}
                    </div>
                    <div class="mono truncate text-ui-300" :title="record.pre_id || '-'">
                      <span class="text-ui-500">ID:</span> {{ record.pre_id || '-' }}
                    </div>
                    <div class="flex items-center gap-1">
                      <span class="text-ui-500">状态:</span>
                      <a-tag
                        v-if="record.pre_state"
                        :color="STATE_META[record.pre_state as TaskState]?.color || 'default'"
                        :bordered="false"
                        class="m-0 rounded px-1 text-[8.5px] leading-[15px]"
                      >
                        {{ record.pre_state }}
                      </a-tag>
                      <span v-else class="text-ui-600">-</span>
                    </div>
                  </div>
                  <span v-else class="text-[9.5px] text-ui-600">无前置</span>
                </template>

                <!-- 列 6：三份 JSON 合并一列，各自点击直接弹窗高亮预览 -->
                <template v-else-if="column.key === 'data'">
                  <div class="flex flex-col gap-1">
                    <button
                      v-for="item in ([
                        { key: 'input_data', label: '启动' },
                        { key: 'output_data', label: '结束' },
                        { key: 'extra_dict', label: '附加' },
                      ] as Array<{ key: JsonFieldKey; label: string }>)"
                      :key="item.key"
                      type="button"
                      class="group/json flex w-full items-center gap-1 rounded px-1.5 py-[1px] text-left transition hover:bg-[var(--overlay-hover)]"
                      :title="`点击预览 ${JSON_FIELD_LABELS[item.key]}`"
                      @click.stop="openJsonPreview(record, item.key)"
                    >
                      <Eye
                        :size="9.5"
                        class="shrink-0 transition"
                        :class="
                          isEmptyJson(record[item.key])
                            ? 'text-ui-600 group-hover/json:text-ui-300'
                            : 'text-accent-hi'
                        "
                      />
                      <span class="shrink-0 text-[9px] text-ui-400">{{ item.label }}</span>
                      <span
                        class="mono min-w-0 flex-1 truncate text-[8.5px]"
                        :class="isEmptyJson(record[item.key]) ? 'text-ui-600' : 'text-ui-200'"
                      >
                        {{ record[item.key] || '{}' }}
                      </span>
                    </button>
                  </div>
                </template>

                <!-- 列 9：操作 -->
                <template v-else-if="column.key === 'actions'">
                  <div class="flex items-center justify-center gap-0.5">
                    <button
                      type="button"
                      class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
                      :title="locked ? '查看详情' : '编辑任务'"
                      @click.stop="openEditModal(record)"
                    >
                      <Pencil :size="10" />
                    </button>
                    <button
                      v-if="!locked"
                      type="button"
                      class="flex size-5 items-center justify-center rounded text-ui-500 transition hover:bg-danger/15 hover:text-danger"
                      title="删除任务"
                      @click.stop="removeTask(record)"
                    >
                      <Trash2 :size="10" />
                    </button>
                  </div>
                </template>
              </template>
            </a-table>
          </a-spin>
        </div>
      </div>

      <!-- 新建 / 批量新增 / 编辑任务弹窗 -->
      <a-modal
        v-model:open="modalOpen"
        :title="editingId ? `编辑任务 #${editingId}` : batchCreateMode ? '批量新增任务' : '新建任务'"
        :width="640"
        :confirm-loading="saving"
        :ok-button-props="{ disabled: locked }"
        :ok-text="editingId ? '保存' : batchCreateMode ? '批量新增' : '创建'"
        cancel-text="取消"
        @ok="submitTask"
      >
        <div v-if="!editingId" class="mb-2 flex items-center gap-2">
          <a-segmented
            v-model:value="batchCreateMode"
            size="small"
            :options="[
              { label: '单条新增', value: false },
              { label: '批量新增', value: true },
            ]"
          />
        </div>
        <div v-if="!editingId && batchCreateMode" class="mb-2.5">
          <div class="mb-1 text-[11px] text-ui-400">
            任务列表（每行一条任务名，或直接粘贴 JSON 数组）*
          </div>
          <a-textarea
            v-model:value="batchCreateText"
            :rows="5"
            :disabled="locked"
            placeholder="每行输入一条任务名，例如：&#10;生成开场分镜&#10;合成第 1 段配音&#10;或者粘贴 JSON 数组：[{&quot;task_name&quot;:&quot;任务A&quot;,&quot;e_id&quot;:&quot;1001&quot;}]"
          />
        </div>
        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <template v-if="editingId || !batchCreateMode">
            <div>
              <div class="mb-1 text-[11px] text-ui-400">任务名 (task_name) *</div>
              <a-input v-model:value="form.task_name" size="small" :disabled="locked" placeholder="例如：生成今日短视频分镜" />
            </div>
            <div>
              <div class="mb-1 text-[11px] text-ui-400">实体 ID (e_id)</div>
              <a-input v-model:value="form.e_id" size="small" :disabled="locked" placeholder="字符串形式，避免长整型截断" />
            </div>
            <div>
              <div class="mb-1 text-[11px] text-ui-400">任务 ID (id，留空自动生成)</div>
              <a-input v-model:value="form.id" size="small" :disabled="locked || Boolean(editingId)" placeholder="留空自动生成" />
            </div>
          </template>
          <div>
            <div class="mb-1 text-[11px] text-ui-400">任务状态 (state)</div>
            <a-select v-model:value="form.state" size="small" class="w-full" :disabled="locked">
              <a-select-option v-for="opt in STATE_OPTIONS" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </a-select-option>
            </a-select>
          </div>
          <div>
            <div class="mb-1 text-[11px] text-ui-400">任务日期 (date)</div>
            <a-date-picker
              v-model:value="form.date"
              value-format="YYYY-MM-DD"
              size="small"
              class="w-full"
              :disabled="locked"
              placeholder="选择日期"
            />
          </div>
          <div>
            <div class="mb-1 text-[11px] text-ui-400">开始时间 (opening，空=随时)</div>
            <a-date-picker
              v-model:value="form.opening"
              show-time
              value-format="YYYY-MM-DD HH:mm:ss"
              size="small"
              class="w-full"
              allow-clear
              :disabled="locked"
              placeholder="留空表示随时可执行"
            />
          </div>
          <div>
            <div class="mb-1 text-[11px] text-ui-400">截止时间 (deadline，留空默认 +24h)</div>
            <a-date-picker
              v-model:value="form.deadline"
              show-time
              value-format="YYYY-MM-DD HH:mm:ss"
              size="small"
              class="w-full"
              allow-clear
              :disabled="locked"
              placeholder="留空自动计算"
            />
          </div>
          <div>
            <div class="mb-1 text-[11px] text-ui-400">重试次数 (retry_count)</div>
            <a-input-number
              v-model:value="form.retry_count"
              :min="0"
              :precision="0"
              size="small"
              class="w-full"
              :disabled="locked"
              placeholder="0"
            />
          </div>

          <!-- 前置依赖配置 -->
          <div class="col-span-2 grid grid-cols-3 gap-2">
            <div>
              <div class="mb-1 text-[11px] text-ui-400">前置组件名 (pre_task_table)</div>
              <a-input v-model:value="form.pre_task_table" size="small" :disabled="locked" placeholder="空=无前置" />
            </div>
            <div>
              <div class="mb-1 text-[11px] text-ui-400">前置任务 ID (pre_id)</div>
              <a-input v-model:value="form.pre_id" size="small" :disabled="locked" placeholder="前置主键" />
            </div>
            <div>
              <div class="mb-1 text-[11px] text-ui-400">前置要求状态 (pre_state)</div>
              <a-select v-model:value="form.pre_state" size="small" class="w-full" allow-clear :disabled="locked" placeholder="无">
                <a-select-option v-for="opt in STATE_OPTIONS" :key="opt.value" :value="opt.value">
                  {{ opt.value }}
                </a-select-option>
              </a-select>
            </div>
          </div>

          <div class="col-span-2 flex items-center justify-between rounded-lg bg-ui-950/60 px-2.5 py-1.5">
            <span class="text-[11px] text-ui-300">是否需要回写输出 (write_back_output)</span>
            <a-switch v-model:checked="form.write_back_output" size="small" :disabled="locked" />
          </div>

          <!-- JSON 数据区 -->
          <div class="col-span-2">
            <div class="mb-1 text-[11px] text-ui-400">启动数据 (input_data JSON)</div>
            <a-textarea v-model:value="form.input_data" :rows="2" :disabled="locked" class="mono text-[11px]" />
          </div>
          <div class="col-span-2">
            <div class="mb-1 text-[11px] text-ui-400">结束数据 (output_data JSON)</div>
            <a-textarea v-model:value="form.output_data" :rows="2" :disabled="locked" class="mono text-[11px]" />
          </div>
          <div class="col-span-2">
            <div class="mb-1 text-[11px] text-ui-400">附加信息 (extra_dict JSON)</div>
            <a-textarea v-model:value="form.extra_dict" :rows="2" :disabled="locked" class="mono text-[11px]" />
          </div>
        </div>
      </a-modal>

      <!-- JSON 预览弹窗（带语法高亮、一键复制与三份 JSON 快速切换） -->
      <a-modal
        :open="Boolean(jsonViewer)"
        :title="jsonViewer ? `${jsonViewer.item.task_name} · ${JSON_FIELD_LABELS[jsonViewer.field]}` : ''"
        :width="620"
        :footer="null"
        @cancel="jsonViewer = null"
      >
        <div v-if="jsonViewer" class="space-y-2.5 pt-1">
          <div class="flex items-center justify-between gap-2">
            <div class="inline-flex items-center gap-1 rounded-lg bg-ui-950/70 p-0.5 text-[11px]">
              <button
                v-for="k in (['input_data', 'output_data', 'extra_dict'] as JsonFieldKey[])"
                :key="k"
                type="button"
                class="rounded-md px-2.5 py-1 transition"
                :class="
                  jsonViewer.field === k
                    ? 'bg-accent/20 text-accent-hi'
                    : 'text-ui-400 hover:text-ui-100'
                "
                @click="jsonViewer = { item: jsonViewer.item, field: k }"
              >
                {{ k === 'input_data' ? '启动数据' : k === 'output_data' ? '结束数据' : '附加信息' }}
              </button>
            </div>

            <a-button size="small" @click="copyActiveJson">
              <template #icon>
                <Check v-if="copiedJson" :size="11" class="text-emerald-400" />
                <Copy v-else :size="11" />
              </template>
              {{ copiedJson ? '已复制' : '复制 JSON' }}
            </a-button>
          </div>

          <pre
            class="mono m-0 max-h-[420px] select-text overflow-auto rounded-xl bg-ui-950 p-3 text-[11.5px] leading-relaxed text-ui-200"
            v-html="activeJsonHighlighted"
          />
        </div>
      </a-modal>
    </template>
  </BaseNode>
</template>

<style scoped>
.task-ant-table :deep(.ant-spin-nested-loading),
.task-ant-table :deep(.ant-spin-container),
.task-ant-table :deep(.ant-table-wrapper) {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  height: 100%;
}
.task-ant-table :deep(.ant-table) {
  background: transparent;
  font-size: 10.5px;
  flex: 1;
  min-height: 0;
}
.task-ant-table :deep(.ant-table-thead > tr > th) {
  padding: 5px 8px;
  font-size: 10px;
  font-weight: 500;
  color: var(--color-ui-400);
  background: var(--overlay-faint);
  border-bottom: none;
}
.task-ant-table :deep(.ant-table-thead > tr > th::before) {
  display: none;
}
.task-ant-table :deep(.ant-table-tbody > tr > td) {
  padding: 5px 8px;
  border-bottom: none;
  vertical-align: middle;
  background: transparent;
}
.task-ant-table :deep(.ant-table-tbody > tr:hover > td) {
  background: var(--overlay-faint);
}
.task-ant-table :deep(.ant-table-expanded-row > td),
.task-ant-table :deep(.ant-table-expanded-row:hover > td) {
  background: transparent;
  padding: 4px 6px 8px;
}
</style>
