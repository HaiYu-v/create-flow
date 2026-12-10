<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, CheckCircle2, Copy, Globe, Monitor, ShieldCheck } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import { useReactNode } from '@/composables/useReactNode'
import type { PublishMode } from '@/data/publishPlatforms'
import {
  BROWSER_SPECS,
  siteIdForPublishKind,
  type SiteLoginStatus,
  type SiteSessionConfig,
} from '@/data/siteSessions'
import { checkSiteSessionStatus } from '@/services/cloudApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

interface UpstreamPreviewSummary {
  nodeTitle: string
  title?: string
  content?: string
  mediaCount: number
  tagCount: number
  hasCover: boolean
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const toast = useToastStore()

const checkingSession = ref(false)

const siteId = computed(() => siteIdForPublishKind(props.data.kind))

const siteSessionId = computed({
  get: () => String(props.data.widgets.siteSessionId ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'siteSessionId', v),
})

const sessionGroups = computed(() => {
  if (!siteId.value) return []
  const matching = settings.siteSessionsFor(siteId.value)
  return BROWSER_SPECS.map((b) => ({
    browser: b,
    sessions: matching.filter((s) => s.browser === b.id),
  })).filter((g) => g.sessions.length > 0)
})

const sessionSelectOptions = computed(() => [
  {
    label:
      sessionGroups.value.length > 0
        ? '未指定（使用当前已打开浏览器）'
        : '暂无账号，请先在「设置 → 网站会话」添加',
    value: '',
  },
  ...sessionGroups.value.map((g) => ({
    label: g.browser.name,
    options: g.sessions.map((s) => ({
      label: `${s.name}${s.note ? `（${s.note}）` : ''} · ${statusBadgeLabel(s.loginStatus)}`,
      value: s.id,
    })),
  })),
])

const selectedSession = computed<SiteSessionConfig | null>(
  () => settings.siteSessions.find((s) => s.id === siteSessionId.value) ?? null,
)

function statusBadgeLabel(status?: SiteLoginStatus): string {
  if (status === 'logged_in') return '已登录'
  if (status === 'logged_out') return '未登录'
  if (status === 'error') return '异常'
  return '未检测'
}

function statusDotClass(status?: SiteLoginStatus): string {
  if (status === 'logged_in') return 'bg-emerald-400'
  if (status === 'logged_out') return 'bg-amber-400'
  if (status === 'error') return 'bg-danger'
  return 'bg-ui-500'
}

async function checkSelectedSession() {
  const s = selectedSession.value
  if (!s) return
  checkingSession.value = true
  try {
    const res = await checkSiteSessionStatus(settings.normalizedUrl, {
      browser: s.browser,
      site: s.site,
      sessionId: s.id,
      profileMode: s.profileMode === 'isolated' ? 'isolated' : 'native',
      profileDirectory: s.profileDirectory,
    })
    settings.updateSiteSessionStatus(s.id, res.status, res.detail, res.checkedAt)
    toast.push(
      res.status === 'logged_in' ? 'success' : res.status === 'logged_out' ? 'info' : 'error',
      `账号「${s.name}」：${statusBadgeLabel(res.status)}`,
      res.detail,
    )
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    settings.updateSiteSessionStatus(s.id, 'error', msg)
    toast.push('error', '检查登录状态失败', msg)
  } finally {
    checkingSession.value = false
  }
}

const agentModel = computed({
  get: () => String(props.data.widgets.agentModel ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'agentModel', v),
})

function defaultScheduleValue(): string {
  const d = new Date(Date.now() + 2 * 60 * 60 * 1000)
  d.setMinutes(Math.ceil(d.getMinutes() / 10) * 10, 0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const publishMode = computed<PublishMode>({
  get: () => {
    const raw = String(props.data.widgets.publishMode ?? 'draft')
    return raw === 'publish' || raw === 'schedule' ? raw : 'draft'
  },
  set: (v: PublishMode) => {
    graph.updateWidget(props.id, 'publishMode', v)
    if (v === 'schedule' && !String(props.data.widgets.scheduleAt ?? '').trim()) {
      graph.updateWidget(props.id, 'scheduleAt', defaultScheduleValue())
    }
  },
})

const scheduleAt = computed({
  get: () => String(props.data.widgets.scheduleAt ?? '').slice(0, 16),
  set: (v: string) => graph.updateWidget(props.id, 'scheduleAt', v.slice(0, 16)),
})

const extraPrompt = computed({
  get: () => String(props.data.widgets.extraPrompt ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'extraPrompt', v),
})

const timeoutSec = computed({
  get: () => {
    const n = Number(props.data.widgets.timeoutSec)
    return Number.isFinite(n) && n >= 0 ? Math.min(3600, Math.round(n)) : 600
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(3600, Math.round(n))) : 600
    graph.updateWidget(props.id, 'timeoutSec', clamped)
  },
})

const agentGroups = computed(() => models.groupedModelsFor('text'))
const agentSelectOptions = computed(() => [
  { label: '等待外部 MCP Agent 认领', value: '' },
  ...agentGroups.value.map((g) => ({
    label: g.name,
    options: g.models.map((m) => ({ label: m.name || m.id, value: m.id })),
  })),
])

watch(
  agentGroups,
  (groups) => {
    if (!agentModel.value) {
      const apiGroup = groups.find((g) => g.id !== 'local-cli' && g.models.length > 0)
      const first = apiGroup?.models[0]?.id ?? groups[0]?.models[0]?.id
      if (first) agentModel.value = first
    }
  },
  { immediate: true },
)

const MODE_OPTIONS = [
  { label: '立刻', value: 'publish' },
  { label: '保存不发', value: 'draft' },
  { label: '定时发', value: 'schedule' },
]

// Read connected upstream WorkPreview payload summary (live display, zero manual input needed)
const upstreamWork = computed<UpstreamPreviewSummary | null>(() => {
  const edge = graph.edges.find(
    (e) => e.target === props.id && (e.targetHandle === 'work' || !e.targetHandle),
  )
  if (!edge) return null
  const src = graph.nodes.find((n) => n.id === edge.source)
  if (!src) return null
  const raw = src.data.outputs?.OUT ?? src.data.outputs?.TEXT ?? src.data.previewText ?? ''
  if (raw.trim().startsWith('{')) {
    try {
      const p = JSON.parse(raw) as {
        title?: string
        content?: string
        tags?: string[]
        cover?: string
        mediaList?: string[]
      }
      return {
        nodeTitle: src.data.title,
        title: p.title?.trim(),
        content: p.content?.trim(),
        mediaCount: Array.isArray(p.mediaList) ? p.mediaList.length : 0,
        tagCount: Array.isArray(p.tags) ? p.tags.length : 0,
        hasCover: Boolean(p.cover?.trim()),
      }
    } catch {
      /* fallback */
    }
  }
  return {
    nodeTitle: src.data.title,
    mediaCount: 0,
    tagCount: 0,
    hasCover: false,
  }
})

const {
  connectedTools,
  toolBadgeClass,
  getToolNote,
  setToolNote,
  isToolReadOnly,
  setToolReadOnly,
  canCreateTask,
  setCanCreateTask,
  getTaskExcludeInputFields,
  setTaskExcludeInputFields,
  canManageJson,
  setCanManageJson,
  statusLabel,
} = useReactNode(
  () => props.id,
  () => props.data,
  { toolHandles: ['tools'], preferOnlineModel: true },
)

const executionLog = computed(() => props.data.previewText ?? props.data.outputs?.TEXT ?? '')

const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

async function copyLog() {
  if (!executionLog.value) return
  try {
    await navigator.clipboard.writeText(executionLog.value)
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch {
    /* ignore */
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部右上角：已连接工具浮窗 -->
    <template #header-actions>
      <ReactToolList
        :tools="connectedTools"
        :tool-badge-class="toolBadgeClass"
        :get-tool-note="getToolNote"
        :set-tool-note="setToolNote"
        :is-tool-read-only="isToolReadOnly"
        :set-tool-read-only="setToolReadOnly"
        :can-create-task="canCreateTask"
        :set-can-create-task="setCanCreateTask"
        :get-task-exclude-input-fields="getTaskExcludeInputFields"
        :set-task-exclude-input-fields="setTaskExcludeInputFields"
        :can-manage-json="canManageJson"
        :set-can-manage-json="setCanManageJson"
      />
    </template>

    <template #widgets>
      <div class="nodrag nopan mt-2 space-y-2" @mousedown.stop>
        <!-- 上游预览数据状态 -->
        <div
          class="rounded-lg bg-ui-950/70 px-2.5 py-1.5 text-[10px]"
          :class="upstreamWork ? 'text-ui-200' : 'text-ui-500'"
        >
          <template v-if="upstreamWork">
            <div class="flex items-center justify-between gap-1.5">
              <span class="inline-flex items-center gap-1 truncate font-medium text-emerald-400">
                <CheckCircle2 :size="11" class="shrink-0" />
                <span class="truncate">已连入：{{ upstreamWork.nodeTitle }}</span>
              </span>
              <span class="mono shrink-0 text-[9px] text-ui-400">
                {{ upstreamWork.mediaCount }} 媒体 · {{ upstreamWork.tagCount }} 标签
              </span>
            </div>
            <div v-if="upstreamWork.title || upstreamWork.content" class="mt-0.5 truncate text-ui-400">
              {{ upstreamWork.title || upstreamWork.content }}
            </div>
          </template>
          <span v-else>请连入「作品预览」的预览数据</span>
        </div>

        <!-- 账号会话 -->
        <div v-if="siteId">
          <div class="mb-0.5 flex items-center justify-between gap-1 text-[9.5px] text-ui-500">
            <span class="inline-flex items-center gap-1">
              <Globe :size="10" />
              账号会话
            </span>
            <span
              v-if="selectedSession"
              class="inline-flex items-center gap-1 text-[9.5px]"
              :class="
                selectedSession.loginStatus === 'logged_in'
                  ? 'text-emerald-400'
                  : selectedSession.loginStatus === 'logged_out'
                    ? 'text-amber-400'
                    : selectedSession.loginStatus === 'error'
                      ? 'text-danger'
                      : 'text-ui-500'
              "
            >
              <span class="inline-block size-1.5 rounded-full" :class="statusDotClass(selectedSession.loginStatus)" />
              {{ statusBadgeLabel(selectedSession.loginStatus) }}
            </span>
          </div>
          <div class="flex items-center gap-1">
            <a-select
              v-model:value="siteSessionId"
              size="small"
              class="min-w-0 flex-1"
              :options="sessionSelectOptions"
            />
            <a-tooltip v-if="selectedSession" title="检查登录状态">
              <a-button
                size="small"
                class="size-6 shrink-0 p-0"
                :loading="checkingSession"
                @click.stop="checkSelectedSession"
              >
                <ShieldCheck v-if="!checkingSession" :size="11" />
              </a-button>
            </a-tooltip>
          </div>
        </div>

        <!-- 执行模型 + 超时 -->
        <div class="grid grid-cols-[minmax(0,1fr)_72px] gap-1.5">
          <div class="min-w-0">
            <div class="mb-0.5 inline-flex items-center gap-1 text-[9.5px] text-ui-500">
              <Monitor :size="10" />
              执行模型
            </div>
            <a-select
              v-model:value="agentModel"
              size="small"
              class="w-full"
              show-search
              option-filter-prop="label"
              :options="agentSelectOptions"
            />
          </div>
          <div class="min-w-0">
            <div class="mb-0.5 text-[9.5px] text-ui-500">超时(秒)</div>
            <a-input-number
              v-model:value="timeoutSec"
              size="small"
              class="mono"
              style="width: 100%"
              :min="0"
              :max="3600"
              :step="30"
            />
          </div>
        </div>

        <!-- 发布规则：立刻 / 保存不发 / 定时发 -->
        <div class="space-y-1.5">
          <a-segmented
            v-model:value="publishMode"
            size="small"
            block
            :options="MODE_OPTIONS"
          />
          <input
            v-if="publishMode === 'schedule'"
            v-model="scheduleAt"
            type="datetime-local"
            class="field mono h-[24px] w-full px-2 text-[10.5px] text-ui-200"
            title="选择定时发布日期与时间（精确到分钟）"
          />
        </div>

        <!-- 发布提示词 -->
        <div>
          <div class="mb-0.5 text-[9.5px] text-ui-500">发布提示词</div>
          <a-textarea
            v-model:value="extraPrompt"
            :rows="2"
            size="small"
            placeholder="用于指导发布（如：勾选原创、挂商品、选合集…）"
            spellcheck="false"
            @wheel.stop
          />
        </div>

        <!-- 执行情况（实时同步 ReAct 执行日志） -->
        <div
          class="nodrag nopan flex flex-col overflow-hidden rounded-lg bg-ui-950/95"
          :class="data.height ? 'min-h-[84px] flex-1' : 'h-[120px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div class="flex shrink-0 items-center justify-between bg-ui-900/70 px-2 py-1 text-[9px] text-ui-400">
            <span class="mono">执行情况 · {{ statusLabel }}</span>
            <button
              v-if="executionLog"
              type="button"
              class="flex size-4 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              :title="copied ? '已复制' : '复制执行日志'"
              @click.stop="copyLog"
            >
              <Check v-if="copied" :size="9.5" class="text-emerald-400" />
              <Copy v-else :size="9.5" />
            </button>
          </div>
          <div class="min-h-0 flex-1 select-text overflow-auto px-2 py-1.5">
            <pre
              v-if="executionLog"
              class="mono m-0 whitespace-pre-wrap break-all text-[9.5px] leading-relaxed text-ui-200"
            >{{ executionLog }}</pre>
            <div v-else-if="data.error" class="text-[9.5px] leading-relaxed text-danger">
              {{ data.error }}
            </div>
            <div v-else class="flex h-full items-center justify-center text-[9.5px] text-ui-600">
              等待连入作品预览数据并运行…
            </div>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
