<script setup lang="ts">
import { computed, ref } from 'vue'
import { Globe, Search } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const credentials = useCredentialStore()
const settings = useSettingsStore()
const toast = useToastStore()

const provider = computed<'free' | 'deepseek'>({
  get: () => (props.data.widgets?.provider === 'deepseek' ? 'deepseek' : 'free'),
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

const defaultCount = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.defaultCount ?? 10)
    return Number.isFinite(n) && n >= 1 ? Math.min(50, Math.round(n)) : 10
  },
  set: (v) => graph.updateWidget(props.id, 'defaultCount', Math.max(1, Math.min(50, Math.round(Number(v) || 10)))),
})

const needContent = computed({
  get: () => props.data.widgets?.needContent === true,
  set: (v: boolean) => graph.updateWidget(props.id, 'needContent', v),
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

const providerOptions = [
  { label: '免费内置（免 Key）', value: 'free' },
  { label: 'DeepSeek Search/Fetch API', value: 'deepseek' },
]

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
        query: q,
        provider: provider.value,
        baseUrl: baseUrl.value,
        apiKeyEnv: apiKeyEnv.value,
        count: defaultCount.value,
        needContent: needContent.value,
      }),
    })
    const data = (await res.json()) as {
      ok?: boolean
      mode?: 'search' | 'fetch'
      count?: number
      title?: string
      content?: string
      results?: Array<{ title?: string; url?: string }>
      error?: string
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    if (data.mode === 'fetch') {
      testSummary.value = `抓取成功：${data.title || q}（${(data.content ?? '').length} 字）`
    } else {
      const firstTitle = data.results?.[0]?.title ? ` · ${data.results[0].title}` : ''
      testSummary.value = `命中 ${data.count ?? 0} 条${firstTitle}`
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
  <!-- 联网搜索与网页抓取工具组件 -->
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-1.5" @mousedown.stop>
        <!-- 引擎模式切换 -->
        <div class="flex items-center gap-1.5">
          <a-select
            v-model:value="provider"
            :options="providerOptions"
            size="small"
            class="min-w-0 flex-1"
          />
          <div class="flex shrink-0 items-center gap-1 text-[10px] text-ui-400" title="默认返回条数（1~50）">
            <span>条数</span>
            <a-input-number
              v-model:value="defaultCount"
              :min="1"
              :max="50"
              size="small"
              :style="{ width: '50px' }"
              class="mono"
            />
          </div>
        </div>

        <!-- DeepSeek API 专属配置 -->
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
            <label
              class="flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-1.5 py-[2px] text-[9.5px] text-ui-300"
              title="开启后 Search API 返回结果同时携带网页正文（need_content=true）"
            >
              <span>拉正文</span>
              <a-switch v-model:checked="needContent" size="small" />
            </label>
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
