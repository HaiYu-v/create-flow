<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Globe, LoaderCircle, Monitor, ShieldCheck, Tags } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import PublishTagGroupModal from '@/components/PublishTagGroupModal.vue'
import {
  PUBLISH_PLATFORM_MAP,
  type PublishMode,
  type PublishNodeKind,
} from '@/data/publishPlatforms'
import {
  BROWSER_SPECS,
  siteIdForPublishKind,
  type SiteLoginStatus,
  type SiteSessionConfig,
} from '@/data/siteSessions'
import { checkSiteSessionStatus } from '@/services/cloudApi'
import {
  parseTagGroups,
  resolvePublishTags,
  serializeTagGroups,
  type PublishTagGroup,
} from '@/data/publishTags'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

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
const tagModalOpen = ref(false)

const platform = computed(() => PUBLISH_PLATFORM_MAP[props.data.kind as PublishNodeKind])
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

const title = computed({
  get: () => String(props.data.widgets.title ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'title', v),
})

const summary = computed({
  get: () => String(props.data.widgets.summary ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'summary', v),
})

const tags = computed({
  get: () => String(props.data.widgets.tags ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'tags', v),
})

const tagGroups = computed<PublishTagGroup[]>(() => parseTagGroups(props.data.widgets.tagGroups))

function commitTagGroups(next: PublishTagGroup[]) {
  graph.updateWidget(props.id, 'tagGroups', serializeTagGroups(next))
}

function toggleTagGroup(id: string) {
  commitTagGroups(tagGroups.value.map((g) => (g.id === id ? { ...g, enabled: !g.enabled } : g)))
}

const resolvedTags = computed(() =>
  resolvePublishTags(props.data.widgets.tagGroups, String(props.data.widgets.tags ?? '')),
)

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

/** Prefer online API models (driven by built-in ReAct + ego-browser); local CLIs remain selectable as fallback. */
const agentGroups = computed(() => models.groupedModelsFor('text'))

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

const MODES: Array<{ id: PublishMode; label: string; tip: string }> = [
  { id: 'draft', label: '存草稿', tip: '自动上传并填好信息后保存为草稿' },
  { id: 'publish', label: '直接发布', tip: '自动完成上传、填写并点击发布' },
  { id: 'schedule', label: '定时发布', tip: '自动上传并设置指定日期时间（到分钟）定时发布' },
]

const receiptText = computed(() => props.data.outputs?.TEXT || props.data.previewText || '')
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 space-y-2">
        <!-- 网站登录会话（仅支持的创作者平台显示） -->
        <div v-if="siteId">
          <div class="mb-0.5 flex items-center justify-between gap-1 text-[9px] text-ui-500">
            <div class="flex items-center gap-1">
              <Globe :size="9.5" />
              <span>账号会话（设置 → 网站会话）</span>
            </div>
            <span
              v-if="selectedSession"
              class="inline-flex items-center gap-1 text-[9px]"
              :class="
                selectedSession.loginStatus === 'logged_in'
                  ? 'text-emerald-400'
                  : selectedSession.loginStatus === 'logged_out'
                    ? 'text-amber-400'
                    : selectedSession.loginStatus === 'error'
                      ? 'text-danger'
                      : 'text-ui-500'
              "
              :title="selectedSession.loginDetail || '点击右侧按钮检查登录状态'"
            >
              <span
                class="inline-block size-1.5 rounded-full"
                :class="statusDotClass(selectedSession.loginStatus)"
              />
              <span>{{ statusBadgeLabel(selectedSession.loginStatus) }}</span>
            </span>
          </div>
          <div class="flex items-center gap-1">
            <select
              v-model="siteSessionId"
              class="nodrag nopan field h-[23px] min-w-0 flex-1 px-1.5 text-[10px] text-ui-200"
              title="选择在「设置 → 网站会话」中扫码登录好的账号"
              @mousedown.stop
            >
              <option value="">
                {{
                  sessionGroups.length > 0
                    ? '未指定（使用当前已打开浏览器）'
                    : '暂无账号，请先在「设置 → 网站会话」添加'
                }}
              </option>
              <optgroup
                v-for="g in sessionGroups"
                :key="g.browser.id"
                :label="g.browser.name"
              >
                <option v-for="s in g.sessions" :key="s.id" :value="s.id">
                  {{ s.name }}{{ s.note ? `（${s.note}）` : '' }} · {{ statusBadgeLabel(s.loginStatus) }}
                </option>
              </optgroup>
            </select>
            <button
              v-if="selectedSession"
              type="button"
              class="nodrag nopan grid h-[23px] w-[26px] shrink-0 place-items-center rounded-md border border-line bg-ui-900 text-ui-300 transition hover:border-accent/60 hover:text-accent-hi"
              :disabled="checkingSession"
              title="检查该账号当前登录状态"
              @mousedown.stop
              @click.stop="checkSelectedSession"
            >
              <LoaderCircle v-if="checkingSession" :size="10.5" class="animate-spin-slow" />
              <ShieldCheck v-else :size="10.5" />
            </button>
          </div>
        </div>

        <!-- 执行模型（内置 ReAct + Ego） + 超时 -->
        <div class="grid grid-cols-[minmax(0,1fr)_58px] gap-1.5">
          <div>
            <div class="mb-0.5 flex items-center gap-1 text-[9px] text-ui-500">
              <Monitor :size="9.5" />
              <span>执行模型（ReAct + Ego）</span>
            </div>
            <select
              v-model="agentModel"
              class="nodrag nopan field h-[23px] w-full px-1.5 text-[10px] text-ui-200"
              title="选择在线模型通过内置 ReAct + ego-browser 自动发布（无需外部 CLI）"
              @mousedown.stop
            >
              <option value="">等待外部 MCP Agent 认领</option>
              <optgroup v-for="g in agentGroups" :key="g.id" :label="g.name">
                <option v-for="m in g.models" :key="m.id" :value="m.id">
                  {{ m.name || m.id }}
                </option>
              </optgroup>
            </select>
          </div>

          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">超时(秒)</div>
            <input
              type="number"
              min="0"
              max="3600"
              step="30"
              :value="timeoutSec"
              class="nodrag nopan field mono h-[23px] w-full px-1 text-center text-[10px] text-ui-200"
              title="桌面操作超时秒数（默认 600，填 0 不限时）"
              @mousedown.stop
              @change="timeoutSec = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
        </div>

        <!-- 发布策略三段切换 -->
        <div class="space-y-1">
          <div class="mb-0.5 text-[9px] text-ui-500">发布策略</div>
          <div class="grid grid-cols-3 gap-0.5 rounded-lg bg-ui-950 p-0.5">
            <button
              v-for="m in MODES"
              :key="m.id"
              type="button"
              class="nodrag nopan h-[22px] rounded-md text-[9.5px] transition"
              :class="
                publishMode === m.id
                  ? 'bg-ui-750 font-medium text-ui-100'
                  : 'text-ui-400 hover:text-ui-200'
              "
              :title="m.tip"
              @mousedown.stop
              @click.stop="publishMode = m.id"
            >
              {{ m.label }}
            </button>
          </div>
          <input
            v-if="publishMode === 'schedule'"
            v-model="scheduleAt"
            type="datetime-local"
            class="nodrag nopan field mono h-[24px] w-full px-2 text-[10.5px] text-ui-200"
            title="选择定时发布日期与时间（精确到分钟）"
            @mousedown.stop
          />
        </div>

        <!-- 标题、简介、标签组、额外指令 -->
        <div class="space-y-1.5">
          <input
            v-model="title"
            class="nodrag nopan field h-[24px] w-full px-2 text-[10.5px]"
            placeholder="作品标题（留空则自动从文案提取）"
            spellcheck="false"
            @mousedown.stop
          />
          <!-- 作品简介（三行，已选标签组的 #话题 自动显示在末尾） -->
          <div
            class="nodrag nopan rounded-lg border border-line bg-ui-900/90 transition focus-within:border-accent/65 focus-within:bg-ui-875 hover:border-line-strong"
            @mousedown.stop
          >
            <textarea
              v-model="summary"
              rows="3"
              class="field-compact block min-h-[56px] w-full resize-none bg-transparent px-2 py-1 text-[10.5px] leading-[1.45] text-ui-100 placeholder:text-ui-600 focus:outline-none"
              placeholder="作品简介（留空则使用上游文案）"
              spellcheck="false"
            />
            <div
              v-if="resolvedTags.length > 0"
              class="select-text px-2 pb-1.5 pt-0.5 text-[10.5px] leading-[1.45] text-accent-hi break-words"
              title="已启用标签组自动追加在简介末尾"
            >
              {{ resolvedTags.join(' ') }}
            </div>
          </div>
          <!-- 标签组（单行紧凑布局，点击胶囊切换，弹窗管理详情） -->
          <div class="flex h-[26px] items-center gap-1.5 rounded-lg border border-line bg-ui-950/60 px-2">
            <div class="flex shrink-0 items-center gap-1 text-[10px] text-ui-400">
              <Tags :size="10.5" class="shrink-0 text-ui-500" />
              <span>标签组</span>
            </div>
            <div
              v-if="tagGroups.length > 0"
              class="nodrag nopan flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
              style="scrollbar-width: none"
              @mousedown.stop
            >
              <button
                v-for="g in tagGroups"
                :key="g.id"
                type="button"
                class="shrink-0 rounded border px-1.5 py-[1px] text-[9.5px] leading-tight transition"
                :class="
                  g.enabled
                    ? 'border-accent/40 bg-accent/15 text-accent-hi'
                    : 'border-line bg-ui-900/60 text-ui-500 line-through opacity-70'
                "
                :title="`${g.enabled ? '点击停用' : '点击启用'}：${g.tags || '（空）'}`"
                @click.stop="toggleTagGroup(g.id)"
              >
                {{ g.name }}
              </button>
            </div>
            <span v-else class="min-w-0 flex-1 truncate text-[9.5px] text-ui-600">
              未配置
            </span>
            <span v-if="resolvedTags.length > 0" class="mono shrink-0 text-[9px] text-ui-500">
              {{ resolvedTags.length }}
            </span>
            <button
              type="button"
              class="nodrag nopan shrink-0 rounded px-1.5 py-[1px] text-[9.5px] text-accent-hi transition hover:bg-[var(--overlay-hover)]"
              @mousedown.stop
              @click.stop="tagModalOpen = true"
            >
              管理
            </button>
          </div>
          <textarea
            v-model="extraPrompt"
            rows="2"
            class="nodrag nopan field field-compact !h-auto min-h-[42px] w-full resize-none px-2 py-1 text-[10.5px] leading-[1.45]"
            placeholder="额外发布指令（如：勾选原创、定时发布、挂商品…）"
            spellcheck="false"
            @mousedown.stop
          />
        </div>

        <!-- 发布回执 -->
        <div
          v-if="receiptText"
          class="nodrag nopan max-h-[84px] select-text overflow-y-auto rounded-lg border border-line bg-ui-950/90 px-2 py-1.5 text-[10px] leading-relaxed text-ui-300"
          @mousedown.stop
          @wheel.stop
        >
          {{ receiptText }}
        </div>
      </div>

      <PublishTagGroupModal
        :open="tagModalOpen"
        :platform-title="platform?.title || data.title"
        :groups="tagGroups"
        :extra-tags="tags"
        @update:groups="commitTagGroups"
        @close="tagModalOpen = false"
      />
    </template>
  </BaseNode>
</template>
