<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Globe, RefreshCw, Search, Terminal } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

type SearchProvider = 'deepseek' | 'agent-reach'

interface AgentReachStatus {
  installed: boolean
  compatible: boolean
  isWrongPyPiPackage: boolean
  exePath: string
  version: string
  message: string
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const credentials = useCredentialStore()
const settings = useSettingsStore()
const toast = useToastStore()

const providerOptions = [
  { label: 'DeepSeek', value: 'deepseek' },
  { label: 'Agent Reach', value: 'agent-reach' },
]

const channelOptions = [
  { label: '网页 (web)', value: 'web' },
  { label: 'B站 (bilibili)', value: 'bilibili' },
  { label: 'GitHub', value: 'github' },
  { label: 'YouTube', value: 'youtube' },
  { label: 'V2EX', value: 'v2ex' },
  { label: '小红书', value: 'xiaohongshu' },
  { label: 'Reddit', value: 'reddit' },
  { label: 'Twitter / X', value: 'twitter' },
  { label: '雪球', value: 'xueqiu' },
  { label: 'Boss 直聘', value: 'boss' },
  { label: 'LinkedIn', value: 'linkedin' },
  { label: 'Facebook', value: 'facebook' },
  { label: 'Instagram', value: 'instagram' },
  { label: '小宇宙', value: 'xiaoyuzhou' },
]

const provider = computed<SearchProvider>({
  get: () => (props.data.widgets?.provider === 'agent-reach' ? 'agent-reach' : 'deepseek'),
  set: (v) => graph.updateWidget(props.id, 'provider', v),
})

const baseUrl = computed({
  get: () => String(props.data.widgets?.baseUrl ?? 'https://api.deepseek.com'),
  set: (v: string) => graph.updateWidget(props.id, 'baseUrl', v),
})

const apiKeyEnv = computed({
  get: () => String(props.data.widgets?.apiKeyEnv ?? 'DEEPSEEK_API_KEY'),
  set: (v: string) => graph.updateWidget(props.id, 'apiKeyEnv', v),
})

const channel = computed({
  get: () => String(props.data.widgets?.channel ?? 'web') || 'web',
  set: (v: string) => graph.updateWidget(props.id, 'channel', v),
})

const cliPath = computed({
  get: () => String(props.data.widgets?.cliPath ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'cliPath', v),
})

const defaultCount = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.defaultCount ?? 10)
    return Number.isFinite(n) && n >= 1 ? Math.min(30, Math.round(n)) : 10
  },
  set: (v) => graph.updateWidget(props.id, 'defaultCount', Math.max(1, Math.min(30, Math.round(Number(v) || 10)))),
})

const query = computed({
  get: () => String(props.data.widgets?.query ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'query', v),
})

const note = computed({
  get: () => String(props.data.widgets?.note ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'note', v),
})

const credentialOptions = computed(() => {
  const names = new Set<string>(['DEEPSEEK_API_KEY'])
  for (const name of Object.keys(credentials.previews)) {
    if (name) names.add(name)
  }
  if (apiKeyEnv.value) names.add(apiKeyEnv.value)
  return Array.from(names).map((name) => ({ label: name, value: name }))
})

const checkingStatus = ref(false)
const reachStatus = ref<AgentReachStatus | null>(null)

async function checkAgentReachStatus() {
  if (checkingStatus.value) return
  checkingStatus.value = true
  try {
    const qs = cliPath.value.trim() ? `?cliPath=${encodeURIComponent(cliPath.value.trim())}` : ''
    const res = await fetch(`${settings.normalizedUrl}/api/web-search/agent-reach/status${qs}`)
    const data = (await res.json()) as { ok?: boolean; error?: string } & Partial<AgentReachStatus>
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    reachStatus.value = {
      installed: Boolean(data.installed),
      compatible: Boolean(data.compatible),
      isWrongPyPiPackage: Boolean(data.isWrongPyPiPackage),
      exePath: String(data.exePath ?? ''),
      version: String(data.version ?? ''),
      message: String(data.message ?? ''),
    }
  } catch (err) {
    reachStatus.value = {
      installed: false,
      compatible: false,
      isWrongPyPiPackage: false,
      exePath: '',
      version: '',
      message: err instanceof Error ? err.message : String(err),
    }
  } finally {
    checkingStatus.value = false
  }
}

watch(
  provider,
  (val) => {
    if (val === 'agent-reach' && !reachStatus.value) {
      void checkAgentReachStatus()
    }
  },
  { immediate: true },
)

const testing = ref(false)
const testSummary = ref('')

async function handleQuickTest() {
  const q = query.value.trim()
  if (!q || testing.value) return
  testing.value = true
  testSummary.value = ''
  try {
    const res = await fetch(`${settings.normalizedUrl}/api/web-search/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: provider.value,
        query: q,
        baseUrl: baseUrl.value,
        apiKeyEnv: apiKeyEnv.value,
        channel: channel.value,
        cliPath: cliPath.value,
        count: defaultCount.value,
      }),
    })
    const data = (await res.json()) as {
      ok?: boolean
      mode?: 'search' | 'fetch'
      count?: number
      title?: string
      content?: string
      answer?: string
      results?: Array<{ title?: string; url?: string }>
      error?: string
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    if (data.mode === 'fetch') {
      testSummary.value = `已读取：${data.title || q}（${(data.content ?? '').length} 字）`
    } else {
      const snippet = (data.answer ?? '').replace(/\s+/g, ' ').slice(0, 48)
      testSummary.value = `来源 ${data.count ?? 0} 条${snippet ? ` · ${snippet}` : ''}`
    }
    toast.push('success', '联网测试成功', testSummary.value)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    testSummary.value = `失败：${msg}`
    toast.push('error', '联网测试失败', msg)
  } finally {
    testing.value = false
  }
}
</script>

<template>
  <!-- 联网搜索工具节点（支持 DeepSeek 内置联网 / 本地 Agent Reach） -->
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-1.5" @mousedown.stop>
        <!-- 搜索方式切换 -->
        <a-segmented
          v-model:value="provider"
          :options="providerOptions"
          size="small"
          block
        />

        <!-- DeepSeek 配置 -->
        <template v-if="provider === 'deepseek'">
          <div class="flex items-center gap-1.5">
            <a-select
              v-model:value="apiKeyEnv"
              :options="credentialOptions"
              size="small"
              show-search
              class="min-w-0 flex-1"
              placeholder="选择密钥（DEEPSEEK_API_KEY）"
            />
            <div class="flex shrink-0 items-center gap-1 text-[10px] text-ui-400" title="期望参考来源数（1~30）">
              <span>来源</span>
              <a-input-number
                v-model:value="defaultCount"
                :min="1"
                :max="30"
                size="small"
                :style="{ width: '50px' }"
                class="mono"
              />
            </div>
          </div>

          <a-input
            v-model:value="baseUrl"
            size="small"
            placeholder="https://api.deepseek.com"
          >
            <template #prefix>
              <Globe :size="11" class="text-ui-500" />
            </template>
          </a-input>
        </template>

        <!-- Agent Reach 配置 -->
        <template v-else>
          <div class="flex items-center gap-1.5">
            <a-select
              v-model:value="channel"
              :options="channelOptions"
              size="small"
              show-search
              class="min-w-0 flex-1"
              placeholder="默认搜索渠道"
            />
            <div class="flex shrink-0 items-center gap-1 text-[10px] text-ui-400" title="期望参考来源数（1~30）">
              <span>条数</span>
              <a-input-number
                v-model:value="defaultCount"
                :min="1"
                :max="30"
                size="small"
                :style="{ width: '50px' }"
                class="mono"
              />
            </div>
          </div>

          <div class="flex items-center gap-1">
            <a-input
              v-model:value="cliPath"
              size="small"
              placeholder="自动检测 agent-reach"
              class="min-w-0 flex-1"
            >
              <template #prefix>
                <Terminal :size="11" class="text-ui-500" />
              </template>
            </a-input>
            <a-button
              size="small"
              :loading="checkingStatus"
              title="检测 agent-reach 状态"
              class="flex shrink-0 items-center justify-center"
              @click="checkAgentReachStatus"
            >
              <template #icon>
                <RefreshCw :size="11" />
              </template>
            </a-button>
          </div>

          <!-- CLI 状态提示 -->
          <div
            v-if="reachStatus"
            class="truncate rounded-md px-2 py-1 text-[10px]"
            :class="
              reachStatus.compatible
                ? 'bg-emerald-500/10 text-emerald-300'
                : 'bg-amber-500/10 text-amber-300'
            "
            :title="reachStatus.exePath ? `${reachStatus.message}\n${reachStatus.exePath}` : reachStatus.message"
          >
            {{ reachStatus.message }}
          </div>
        </template>

        <!-- 搜索词/网址 + 快捷测试 -->
        <div class="flex items-center gap-1">
          <a-input
            v-model:value="query"
            size="small"
            placeholder="输入关键词或 https:// 网址测试…"
            @press-enter="handleQuickTest"
          />
          <a-button
            size="small"
            type="primary"
            :loading="testing"
            :disabled="!query.trim()"
            class="flex shrink-0 items-center justify-center"
            @click="handleQuickTest"
          >
            <template #icon>
              <Search :size="11" />
            </template>
          </a-button>
        </div>

        <!-- 测试反馈 -->
        <div
          v-if="testSummary"
          class="truncate rounded-md bg-[var(--overlay-faint)] px-2 py-1 text-[10px] text-ui-300"
          :title="testSummary"
        >
          {{ testSummary }}
        </div>

        <!-- 补充说明（可选） -->
        <a-input
          v-model:value="note"
          size="small"
          placeholder="可选：给智能体的搜索约束或偏好…"
        />
      </div>
    </template>
  </BaseNode>
</template>
