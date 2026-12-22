<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  GitCommitHorizontal,
  RefreshCw,
  RotateCcw,
  Trash2,
} from '@lucide/vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { ArgumentDagData } from '@/types/argumentDag'
import { parseArgumentDag } from '@/utils/argumentDag'

interface GitCommitRow {
  hash: string
  shortHash: string
  date: string
  message: string
}

const props = defineProps<{
  nodeId: string
  dag: ArgumentDagData
}>()

const emit = defineEmits<{
  (e: 'restored', dag: ArgumentDagData): void
}>()

const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const fallbackName = computed(() => `argument-dag-${props.nodeId}`)

const loadingLog = ref(false)
const committing = ref(false)
const restoringHash = ref<string | null>(null)
const loadingDiff = ref(false)
const commitMessage = ref('')
const commits = ref<GitCommitRow[]>([])
const selectedHash = ref<string | null>(null)
const diffText = ref('')
const errorMsg = ref('')

// 左右分栏拖拽调宽
const splitRef = ref<HTMLDivElement | null>(null)
const leftPct = ref(44)
const isDragging = ref(false)

function onSplitMove(e: PointerEvent) {
  const el = splitRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const pct = ((e.clientX - rect.left) / rect.width) * 100
  leftPct.value = Math.min(72, Math.max(26, pct))
}

function stopDrag() {
  if (!isDragging.value) return
  isDragging.value = false
  window.removeEventListener('pointermove', onSplitMove)
  window.removeEventListener('pointerup', stopDrag)
  window.removeEventListener('pointercancel', stopDrag)
  document.body.style.userSelect = ''
  document.body.style.cursor = ''
}

function startDrag(e: PointerEvent) {
  e.preventDefault()
  e.stopPropagation()
  isDragging.value = true
  document.body.style.userSelect = 'none'
  document.body.style.cursor = 'col-resize'
  window.addEventListener('pointermove', onSplitMove)
  window.addEventListener('pointerup', stopDrag)
  window.addEventListener('pointercancel', stopDrag)
}

onBeforeUnmount(() => {
  stopDrag()
})

const diffLines = computed(() =>
  diffText.value ? diffText.value.split(/\r?\n/) : [],
)

function diffLineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) {
    return 'text-sky-400'
  }
  if (line.startsWith('+')) return 'bg-emerald-500/12 text-emerald-300'
  if (line.startsWith('-')) return 'bg-rose-500/12 text-rose-300'
  return 'text-ui-300'
}

async function fetchLog(selectFirstIfEmpty = true) {
  loadingLog.value = true
  errorMsg.value = ''
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/git/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fallbackName: fallbackName.value,
        limit: 40,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      commits?: GitCommitRow[]
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `获取版本列表失败 (${resp.status})`)
    commits.value = Array.isArray(data.commits) ? data.commits : []
    if (
      selectFirstIfEmpty &&
      commits.value.length > 0 &&
      (!selectedHash.value || !commits.value.some((c) => c.hash === selectedHash.value))
    ) {
      await selectCommit(commits.value[0].hash)
    } else if (commits.value.length === 0) {
      selectedHash.value = null
      diffText.value = ''
    }
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    loadingLog.value = false
  }
}

async function selectCommit(hash: string) {
  selectedHash.value = hash
  loadingDiff.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/git/diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fallbackName: fallbackName.value,
        commitHash: hash,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      diff?: string
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `读取版本差异失败 (${resp.status})`)
    diffText.value = data.diff ?? ''
  } catch (err) {
    diffText.value = err instanceof Error ? err.message : String(err)
  } finally {
    loadingDiff.value = false
  }
}

async function commitVersion() {
  if (committing.value) return
  committing.value = true
  try {
    const msg = commitMessage.value.trim() || `保存论点树 (${props.dag.nodes.length} 节点)`
    const resp = await fetch(`${settings.normalizedUrl}/api/git/commit-argument-dag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fallbackName: fallbackName.value,
        message: msg,
        payload: props.dag,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      committed?: boolean
      shortHash?: string
      hash?: string
      message?: string
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `提交版本失败 (${resp.status})`)
    if (!data.committed) {
      toast.push('info', '没有新的修改', '当前内容与最新版本一致')
      return
    }
    commitMessage.value = ''
    toast.push('success', `已提交版本 ${data.shortHash ?? ''}`)
    await fetchLog(false)
    if (data.hash) {
      await selectCommit(data.hash)
    }
  } catch (err) {
    toast.push('error', '提交版本失败', err instanceof Error ? err.message : String(err))
  } finally {
    committing.value = false
  }
}

async function restoreCommit(row: GitCommitRow) {
  const ok = await confirm.ask({
    title: `回滚到版本 ${row.shortHash}？`,
    message: `将用「${row.message}」覆盖当前论点图谱、叙事顺序和成文。`,
    confirmLabel: '回滚',
    danger: true,
  })
  if (!ok) return
  restoringHash.value = row.hash
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/git/restore-argument-dag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fallbackName: fallbackName.value,
        commitHash: row.hash,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      payload?: unknown
      error?: string
    }
    if (!resp.ok || !data.payload) {
      throw new Error(data.error || `回滚失败 (${resp.status})`)
    }
    emit('restored', parseArgumentDag(data.payload))
    toast.push('success', `已回滚到版本 ${row.shortHash}`)
  } catch (err) {
    toast.push('error', '回滚失败', err instanceof Error ? err.message : String(err))
  } finally {
    restoringHash.value = null
  }
}

async function clearHistory() {
  if (commits.value.length === 0) return
  const ok = await confirm.ask({
    title: '清空 Git 版本历史？',
    message: '仅清空该论点树的本地 Git 历史记录，不会影响画布当前内容。',
    confirmLabel: '清空',
    danger: true,
  })
  if (!ok) return
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/git/clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fallbackName: fallbackName.value,
      }),
    })
    if (!resp.ok) throw new Error(`清空失败 (${resp.status})`)
    commits.value = []
    selectedHash.value = null
    diffText.value = ''
    toast.push('info', '已清空版本历史')
  } catch (err) {
    toast.push('error', '清空失败', err instanceof Error ? err.message : String(err))
  }
}

onMounted(() => {
  void fetchLog(true)
})
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden" @mousedown.stop @wheel.stop>
    <!-- 顶部：提交版本操作栏 -->
    <div class="flex shrink-0 items-center gap-1.5">
      <a-input
        v-model:value="commitMessage"
        size="small"
        class="min-w-0 flex-1"
        placeholder="输入本次版本说明（留空自动生成）…"
        @press-enter="commitVersion"
      />
      <a-button
        type="primary"
        size="small"
        :loading="committing"
        class="flex shrink-0 items-center justify-center gap-1"
        @click.stop="commitVersion"
      >
        <GitCommitHorizontal v-if="!committing" :size="12" />
        <span>提交版本</span>
      </a-button>
      <a-tooltip title="刷新历史">
        <a-button
          size="small"
          class="flex shrink-0 items-center justify-center"
          :loading="loadingLog"
          @click.stop="fetchLog(true)"
        >
          <RefreshCw v-if="!loadingLog" :size="11.5" />
        </a-button>
      </a-tooltip>
      <a-tooltip title="清空版本历史">
        <a-button
          size="small"
          danger
          class="flex shrink-0 items-center justify-center"
          :disabled="commits.length === 0"
          @click.stop="clearHistory"
        >
          <Trash2 :size="11.5" />
        </a-button>
      </a-tooltip>
    </div>

    <div v-if="errorMsg" class="shrink-0 rounded-md bg-danger/15 px-2 py-1 text-[10.5px] text-danger">
      {{ errorMsg }}
    </div>

    <!-- 主体：左侧提交记录列表 + 右侧改动 Diff 预览 -->
    <div ref="splitRef" class="flex min-h-0 flex-1 flex-row overflow-hidden">
      <!-- 左侧：Git 提交历史 -->
      <div
        class="flex min-h-0 shrink-0 flex-col rounded-lg bg-ui-950/70 p-2"
        :style="{ width: `calc(${leftPct}% - 4px)` }"
      >
        <a-spin :spinning="loadingLog" size="small" class="flex min-h-0 flex-1 flex-col">
          <div
            v-if="!loadingLog && commits.length === 0"
            class="flex flex-1 flex-col items-center justify-center gap-1 py-8 text-center text-[10.5px] text-ui-500"
          >
            <div>暂无提交记录</div>
            <div class="text-[9.5px] text-ui-600">点击上方「提交版本」保存当前图谱快照</div>
          </div>

          <div v-else class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
            <div
              v-for="row in commits"
              :key="row.hash"
              class="flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-[10.5px] transition"
              :class="
                selectedHash === row.hash
                  ? 'bg-accent/20 text-ui-100'
                  : 'bg-ui-900/55 text-ui-300 hover:bg-ui-900/85'
              "
              @click.stop="selectCommit(row.hash)"
            >
              <span class="mono shrink-0 rounded bg-[var(--overlay-soft)] px-1 py-0.5 text-[9.5px] text-accent-hi">
                {{ row.shortHash }}
              </span>
              <div class="min-w-0 flex-1">
                <div class="truncate font-medium" :title="row.message">{{ row.message }}</div>
                <div class="mono text-[9.5px] text-ui-500">{{ row.date }}</div>
              </div>
              <a-tooltip title="回滚到此版本">
                <a-button
                  type="text"
                  size="small"
                  :loading="restoringHash === row.hash"
                  class="flex shrink-0 items-center justify-center text-ui-400 hover:text-accent-hi"
                  @click.stop="restoreCommit(row)"
                >
                  <RotateCcw v-if="restoringHash !== row.hash" :size="11.5" />
                </a-button>
              </a-tooltip>
            </div>
          </div>
        </a-spin>
      </div>

      <!-- 中间：可拖拽分隔条 -->
      <div
        class="nodrag nopan group flex w-2 shrink-0 cursor-col-resize items-center justify-center"
        title="拖拽调整左右宽度"
        @mousedown.stop.prevent
        @pointerdown="startDrag"
      >
        <div
          class="h-8 w-[3px] rounded-full transition"
          :class="
            isDragging
              ? 'h-14 bg-accent'
              : 'bg-ui-600/50 group-hover:h-12 group-hover:bg-accent/75'
          "
        />
      </div>

      <!-- 右侧：版本改动 Diff 预览 -->
      <div class="flex min-h-0 min-w-0 flex-1 flex-col rounded-lg bg-ui-950/70 p-2">
        <div class="mb-1 flex shrink-0 items-center justify-between text-[10px] text-ui-400">
          <span>版本改动</span>
          <span v-if="selectedHash" class="mono text-ui-500">{{ selectedHash.slice(0, 7) }}</span>
        </div>

        <a-spin :spinning="loadingDiff" size="small" class="flex min-h-0 flex-1 flex-col">
          <div
            v-if="!selectedHash"
            class="flex flex-1 items-center justify-center text-[10.5px] text-ui-500"
          >
            选择左侧版本查看改动详情
          </div>
          <div
            v-else
            class="min-h-0 flex-1 select-text overflow-auto rounded-md bg-ui-900/55 p-2 font-mono text-[10px] leading-relaxed"
          >
            <div
              v-for="(line, i) in diffLines"
              :key="i"
              class="whitespace-pre-wrap break-all px-1"
              :class="diffLineClass(line)"
            >
              {{ line || ' ' }}
            </div>
          </div>
        </a-spin>
      </div>
    </div>
  </div>
</template>
