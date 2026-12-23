<script setup lang="ts">
import { computed, ref } from 'vue'
import { Globe, Monitor, Search, ShieldCheck } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import {
  SEARCH_PLATFORM_MAP,
  type SearchNodeKind,
} from '@/data/searchPlatforms'
import {
  BROWSER_SPECS,
  type SiteLoginStatus,
  type SiteSessionConfig,
} from '@/data/siteSessions'
import { checkSiteSessionStatus } from '@/services/cloudApi'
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

const platform = computed(() => SEARCH_PLATFORM_MAP[props.data.kind as SearchNodeKind])

const siteSessionId = computed({
  get: () => String(props.data.widgets.siteSessionId ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'siteSessionId', v),
})

const sessionGroups = computed(() => {
  const siteId = platform.value?.siteId
  if (!siteId) return []
  const matching = settings.siteSessionsFor(siteId)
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

const keyword = computed({
  get: () => String(props.data.widgets.keyword ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'keyword', v),
})

const limit = computed({
  get: () => {
    const n = Number(props.data.widgets.limit)
    return Number.isFinite(n) && n >= 1 ? Math.min(100, Math.round(n)) : 10
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(1, Math.min(100, Math.round(n))) : 10
    graph.updateWidget(props.id, 'limit', clamped)
  },
})

const timeoutSec = computed({
  get: () => {
    const n = Number(props.data.widgets.timeoutSec)
    return Number.isFinite(n) && n >= 0 ? Math.min(3600, Math.round(n)) : 300
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(3600, Math.round(n))) : 300
    graph.updateWidget(props.id, 'timeoutSec', clamped)
  },
})

const extraPrompt = computed({
  get: () => String(props.data.widgets.extraPrompt ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'extraPrompt', v),
})

function filterValue(key: string, fallback: string): string {
  const raw = props.data.widgets[`filter_${key}`]
  return typeof raw === 'string' && raw ? raw : fallback
}

function setFilterValue(key: string, value: string) {
  graph.updateWidget(props.id, `filter_${key}`, value)
}

const agentGroups = computed(() => models.groupedModelsFor('text', { cliFirst: true }))

const resultText = computed(() => props.data.outputs?.TEXT || props.data.previewText || '')
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 space-y-2">
        <!-- 网站登录会话 -->
        <div v-if="platform?.siteId">
          <div class="mb-0.5 flex items-center justify-between gap-1 text-[9px] text-ui-500">
            <div class="flex items-center gap-1">
              <Globe :size="9.5" />
              <span>账号会话（可选，不选默认 Ego）</span>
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
            <a-select
              v-model:value="siteSessionId"
              size="small"
              class="nodrag nopan min-w-0 flex-1 text-[10px]"
              title="选择在「设置 → 网站会话」中登录好的账号"
              @mousedown.stop
            >
              <a-select-option value="">
                不选账号（默认使用 Ego 浏览器）
              </a-select-option>
              <a-select-opt-group
                v-for="g in sessionGroups"
                :key="g.browser.id"
                :label="g.browser.name"
              >
                <a-select-option v-for="s in g.sessions" :key="s.id" :value="s.id">
                  {{ s.name }}{{ s.note ? `（${s.note}）` : '' }} · {{ statusBadgeLabel(s.loginStatus) }}
                </a-select-option>
              </a-select-opt-group>
            </a-select>
            <a-button
              v-if="selectedSession"
              size="small"
              :loading="checkingSession"
              class="nodrag nopan flex shrink-0 items-center justify-center"
              title="检查该账号当前登录状态"
              @mousedown.stop
              @click.stop="checkSelectedSession"
            >
              <template v-if="!checkingSession" #icon><ShieldCheck :size="10.5" /></template>
            </a-button>
          </div>
        </div>

        <!-- 执行智能体（Computer Use CLI） + 超时 -->
        <div class="grid grid-cols-[minmax(0,1fr)_64px] gap-1.5">
          <div>
            <div class="mb-0.5 flex items-center gap-1 text-[9px] text-ui-500">
              <Monitor :size="9.5" />
              <span>执行智能体（Computer Use）</span>
            </div>
            <a-select
              v-model:value="agentModel"
              size="small"
              class="nodrag nopan w-full text-[10px]"
              title="选择具备桌面或网页操作能力的本地 CLI（如 DSH / AGY / Codex）"
              show-search
              option-filter-prop="label"
              @mousedown.stop
            >
              <a-select-option value="" label="等待外部 MCP Agent 认领">等待外部 MCP Agent 认领</a-select-option>
              <a-select-opt-group v-for="g in agentGroups" :key="g.id" :label="g.name">
                <a-select-option v-for="m in g.models" :key="m.id" :value="m.id" :label="m.name || m.id">
                  {{ m.name || m.id }}
                </a-select-option>
              </a-select-opt-group>
            </a-select>
          </div>

          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">超时(秒)</div>
            <a-input-number
              size="small"
              :min="0"
              :max="3600"
              :step="30"
              :value="timeoutSec"
              class="nodrag nopan mono w-full text-[10px]"
              title="搜索执行超时秒数（默认 300，填 0 不限时）"
              @mousedown.stop
              @update:value="(val: any) => { timeoutSec = Number(val) }"
            />
          </div>
        </div>

        <!-- 搜索词 + 条数 -->
        <div class="grid grid-cols-[minmax(0,1fr)_58px] gap-1.5">
          <div>
            <div class="mb-0.5 flex items-center gap-1 text-[9px] text-ui-500">
              <Search :size="9.5" />
              <span>搜索词</span>
            </div>
            <a-input
              v-model:value="keyword"
              size="small"
              class="nodrag nopan w-full text-[10.5px]"
              placeholder="输入关键词（留空则用上游）"
              :spellcheck="false"
              @mousedown.stop
            />
          </div>

          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">条数</div>
            <a-input-number
              size="small"
              :min="1"
              :max="100"
              :step="1"
              :value="limit"
              class="nodrag nopan mono w-full text-[10px]"
              title="提取前 N 条作品结果"
              @mousedown.stop
              @update:value="(val: any) => { limit = Number(val) }"
            />
          </div>
        </div>

        <!-- 平台专属筛选条件 -->
        <div v-if="platform?.filters.length" class="grid grid-cols-2 gap-1.5">
          <div v-for="f in platform.filters" :key="f.key">
            <div class="mb-0.5 text-[9px] text-ui-500">{{ f.label }}</div>
            <a-select
              :value="filterValue(f.key, f.default)"
              size="small"
              class="nodrag nopan w-full text-[10px]"
              @mousedown.stop
              @update:value="(val: any) => setFilterValue(f.key, String(val))"
            >
              <a-select-option v-for="opt in f.options" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </a-select-option>
            </a-select>
          </div>
        </div>

        <!-- 额外提取要求 -->
        <textarea
          v-model="extraPrompt"
          rows="2"
          class="nodrag nopan field field-compact !h-auto min-h-[42px] w-full resize-none px-2 py-1 text-[10.5px] leading-[1.45]"
          placeholder="额外筛选或提取要求（如：只要点赞>1万、提取评论区痛点…）"
          spellcheck="false"
          @mousedown.stop
        />

        <!-- 搜索结果预览 -->
        <div
          v-if="resultText"
          class="nodrag nopan max-h-[110px] select-text overflow-y-auto whitespace-pre-wrap rounded-lg border border-line bg-ui-950/90 px-2 py-1.5 text-[10px] leading-relaxed text-ui-300"
          @mousedown.stop
          @wheel.stop
        >
          {{ resultText }}
        </div>
      </div>
    </template>
  </BaseNode>
</template>
