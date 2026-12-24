<script setup lang="ts">
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import { computed, ref, watch } from 'vue'
import { CheckCircle2, Globe, ShieldCheck } from '@lucide/vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import { PUBLISH_PLATFORM_MAP, isPublishNodeKind, type PublishMode } from '@/data/publishPlatforms'
import {
  BROWSER_SPECS,
  siteIdForPublishKind,
  type SiteLoginStatus,
  type SiteSessionConfig,
} from '@/data/siteSessions'
import { checkSiteSessionStatus } from '@/services/cloudApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

interface UpstreamPreviewSummary {
  nodeTitle: string
  title?: string
  content?: string
  tags: string[]
  cover?: string
  mediaList: string[]
  mediaCount: number
  tagCount: number
  hasCover: boolean
  rawWork: string
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const toast = useToastStore()

const checkingSession = ref(false)

// 兼容历史工作流：若仅保存了旧字段 agentModel 且 model 为空，则自动迁移到智能体统一字段 model
watch(
  () => [props.data.widgets?.agentModel, props.data.widgets?.model] as const,
  ([legacyModel, currentModel]) => {
    const legacy = String(legacyModel ?? '').trim()
    const current = String(currentModel ?? '').trim()
    if (legacy && !current) {
      graph.updateWidget(props.id, 'model', legacy)
    }
  },
  { immediate: true },
)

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

const MODE_OPTIONS = [
  { label: '立刻', value: 'publish' },
  { label: '保存不发', value: 'draft' },
  { label: '定时发', value: 'schedule' },
]

// 读取上游「作品预览」输出的作品数据（供界面摘要与智能体发布上下文共用）
const upstreamWork = computed<UpstreamPreviewSummary | null>(() => {
  const edge = graph.edges.find(
    (e) => e.target === props.id && (e.targetHandle === 'work' || !e.targetHandle),
  )
  if (!edge) return null
  const src = graph.nodes.find((n) => n.id === edge.source)
  if (!src) return null
  const outputs = collectCachedOutputs(src)
  const raw = String(outputs.OUT ?? outputs.TEXT ?? '').trim()
  if (raw.startsWith('{')) {
    try {
      const p = JSON.parse(raw) as {
        title?: string
        content?: string
        tags?: string[]
        cover?: string
        mediaList?: string[]
      }
      const mediaList = Array.isArray(p.mediaList)
        ? p.mediaList.map((m) => String(m ?? '').trim()).filter(Boolean)
        : []
      const tags = Array.isArray(p.tags)
        ? p.tags.map((t) => String(t ?? '').trim().replace(/^#+/, '')).filter(Boolean)
        : []
      const cover = typeof p.cover === 'string' ? p.cover.trim() : ''
      return {
        nodeTitle: src.data.title,
        title: p.title?.trim(),
        content: p.content?.trim(),
        tags,
        cover,
        mediaList,
        mediaCount: mediaList.length,
        tagCount: tags.length,
        hasCover: Boolean(cover),
        rawWork: raw,
      }
    } catch {
      /* fallback */
    }
  }
  return {
    nodeTitle: src.data.title,
    tags: [],
    mediaList: [],
    mediaCount: 0,
    tagCount: 0,
    hasCover: false,
    rawWork: raw,
  }
})

function buildPublishChatExtra() {
  const platform = isPublishNodeKind(props.data.kind)
    ? PUBLISH_PLATFORM_MAP[props.data.kind]
    : null
  const work = upstreamWork.value
  const rawTimeoutSec = Number(props.data.widgets?.timeoutSec)
  const timeoutSec =
    Number.isFinite(rawTimeoutSec) && rawTimeoutSec >= 0
      ? Math.min(3600, Math.round(rawTimeoutSec))
      : 600
  return {
    publishContext: {
      platformName: platform?.platformName || props.data.title || '目标平台',
      uploadUrl: platform?.uploadUrl || '',
      sop: platform?.sop || '',
      publishMode: publishMode.value,
      scheduleAt: scheduleAt.value.replace('T', ' '),
      siteSessionName: selectedSession.value?.name || '',
      timeoutSec,
      sourceNodeTitle: work?.nodeTitle || '',
      title: work?.title || '',
      content: work?.content || '',
      tags: work?.tags || [],
      cover: work?.cover || '',
      mediaList: work?.mediaList || [],
      rawWork: work?.rawWork || '',
    },
  }
}
</script>

<template>
  <!-- 继承 AgentNodeShell：复用工具浮窗、并发开关与智能体多轮对话面板 -->
  <AgentNodeShell
    :id="id"
    :data="data"
    :selected="selected"
    :show-model-select="false"
    :show-parallel-toggle="false"
    :show-connected-inputs="false"
    empty-tools-text="请从顶部连入 Ego 浏览器或其他需要使用的工作流工具"
    v-slot="{ model }"
  >
    <div class="nodrag nopan flex min-h-0 flex-1 flex-col gap-2" @mousedown.stop>
      <!-- 上游预览数据状态 -->
      <div
        class="shrink-0 rounded-lg bg-ui-950/70 px-2.5 py-1.5 text-[10px]"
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
      <div v-if="siteId" class="shrink-0">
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
              class="flex size-6 shrink-0 items-center justify-center p-0"
              :loading="checkingSession"
              @click.stop="checkSelectedSession"
            >
              <ShieldCheck v-if="!checkingSession" :size="11" />
            </a-button>
          </a-tooltip>
        </div>
      </div>

      <!-- 发布规则：立刻 / 保存不发 / 定时发 -->
      <div class="shrink-0 space-y-1.5">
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

      <!-- 智能体多轮对话面板 -->
      <div class="flex min-h-[260px] flex-1 flex-col overflow-hidden">
        <AgentChatPanel
          :node-id="id"
          :node-title="data.title"
          :data="data"
          :model="model"
          compact
          placeholder="告诉智能体发布要求（如：勾选原创、挂商品、选合集…）"
          empty-title="发布智能体已就绪"
          empty-sub="可直接对话沟通发布细节，或点击重新生成自动发布"
          :extra-payload="buildPublishChatExtra"
        />
      </div>
    </div>
  </AgentNodeShell>
</template>
