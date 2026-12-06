<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  Database,
  FileText,
  FileUp,
  LoaderCircle,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

interface KbDocSummary {
  id: string
  kbId: string
  source: string
  charCount: number
  chunkCount: number
  embedMode: string
  createdAt: number
}

interface KbSearchHit {
  docId: string
  source: string
  chunkIndex: number
  text: string
  score: number
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const locked = computed(() => props.data.locked === true)

const kbId = computed(() => {
  const saved = String(props.data.widgets.kbId ?? '').trim()
  return saved || props.id
})

// Persist a stable kbId on first mount
onMounted(() => {
  if (!String(props.data.widgets.kbId ?? '').trim()) {
    graph.updateWidget(props.id, 'kbId', props.id)
  }
  void refreshDocs(true)
})

const onlineProviders = computed(() =>
  models.providers.filter(
    (p) => p.protocol !== 'local-cli' && p.protocol !== 'acp' && p.baseURL.trim(),
  ),
)

const embedProviderId = computed({
  get: () => String(props.data.widgets.embedProviderId ?? ''),
  set: (v: string) => {
    if (locked.value) return
    graph.updateWidget(props.id, 'embedProviderId', v)
    if (!v) {
      graph.updateWidget(props.id, 'embedMode', 'local')
      graph.updateWidget(props.id, 'embedBaseUrl', '')
      graph.updateWidget(props.id, 'embedApiKey', '')
      graph.updateWidget(props.id, 'embedApiKeyEnv', '')
    } else if (v.startsWith('embed:')) {
      const id = v.slice('embed:'.length)
      const ep = settings.embeddingProviders.find((x) => x.id === id)
      graph.updateWidget(props.id, 'embedMode', 'api')
      graph.updateWidget(props.id, 'embedBaseUrl', ep?.baseURL ?? '')
      graph.updateWidget(props.id, 'embedModel', ep?.model ?? '')
      graph.updateWidget(props.id, 'embedApiKey', ep?.apiKey ?? 'none')
      graph.updateWidget(props.id, 'embedApiKeyEnv', ep?.apiKeyEnv ?? '')
    } else {
      const p = onlineProviders.value.find((x) => x.id === v)
      graph.updateWidget(props.id, 'embedMode', 'api')
      graph.updateWidget(props.id, 'embedBaseUrl', p?.baseURL ?? '')
      graph.updateWidget(props.id, 'embedApiKey', '')
      graph.updateWidget(props.id, 'embedApiKeyEnv', p?.apiKeyEnv ?? '')
    }
  },
})

const embedModel = computed({
  get: () => String(props.data.widgets.embedModel ?? 'text-embedding-3-small'),
  set: (v: string) => {
    if (locked.value) return
    graph.updateWidget(props.id, 'embedModel', v)
  },
})

const topK = computed({
  get: () => {
    const n = Number(props.data.widgets.topK)
    return Number.isFinite(n) && n >= 1 ? Math.min(20, Math.round(n)) : 5
  },
  set: (v: number) => {
    if (locked.value) return
    const n = Number(v)
    graph.updateWidget(props.id, 'topK', Number.isFinite(n) ? Math.max(1, Math.min(20, Math.round(n))) : 5)
  },
})

const chunkSize = computed({
  get: () => {
    const n = Number(props.data.widgets.chunkSize)
    return Number.isFinite(n) && n >= 100 ? Math.min(4000, Math.round(n)) : 500
  },
  set: (v: number) => {
    if (locked.value) return
    const n = Number(v)
    graph.updateWidget(
      props.id,
      'chunkSize',
      Number.isFinite(n) ? Math.max(100, Math.min(4000, Math.round(n))) : 500,
    )
  },
})

function buildEmbedConfig() {
  if (!embedProviderId.value) {
    return { mode: 'local' as const }
  }
  if (embedProviderId.value.startsWith('embed:')) {
    const id = embedProviderId.value.slice('embed:'.length)
    const ep = settings.embeddingProviders.find((x) => x.id === id)
    return {
      mode: 'api' as const,
      baseUrl: ep?.baseURL ?? String(props.data.widgets.embedBaseUrl ?? ''),
      apiKey: ep?.apiKey ?? String(props.data.widgets.embedApiKey ?? 'none'),
      apiKeyEnv: ep?.apiKeyEnv ?? String(props.data.widgets.embedApiKeyEnv ?? ''),
      model: (embedModel.value || ep?.model || '').trim(),
    }
  }
  const p = onlineProviders.value.find((x) => x.id === embedProviderId.value)
  return {
    mode: 'api' as const,
    baseUrl: p?.baseURL ?? String(props.data.widgets.embedBaseUrl ?? ''),
    apiKeyEnv: p?.apiKeyEnv ?? String(props.data.widgets.embedApiKeyEnv ?? ''),
    model: embedModel.value.trim(),
  }
}

const docs = ref<KbDocSummary[]>([])
const totalChunks = ref(0)
const loadingDocs = ref(false)
const importing = ref(false)

async function refreshDocs(silent = true) {
  loadingDocs.value = true
  try {
    const resp = await fetch(
      `${settings.normalizedUrl}/api/kb/docs?kbId=${encodeURIComponent(kbId.value)}`,
    )
    const data = (await resp.json().catch(() => ({}))) as {
      docs?: KbDocSummary[]
      totalChunks?: number
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `读取失败 (${resp.status})`)
    docs.value = Array.isArray(data.docs) ? data.docs : []
    totalChunks.value = typeof data.totalChunks === 'number' ? data.totalChunks : 0
  } catch (err) {
    if (!silent) {
      toast.push('error', '读取知识库失败', err instanceof Error ? err.message : String(err))
    }
  } finally {
    loadingDocs.value = false
  }
}

// Auto-refresh when ReAct / SmartAgent modifies the KB via kbRev widget sync
watch(
  () => props.data.widgets.kbRev,
  () => {
    void refreshDocs(true)
  },
)

// Add text modal
const addModalOpen = ref(false)
const draftSource = ref('')
const draftContent = ref('')
const adding = ref(false)

function openAddModal() {
  if (locked.value) return
  draftSource.value = `文档 ${docs.value.length + 1}.md`
  draftContent.value = ''
  addModalOpen.value = true
}

function closeAddModal() {
  if (adding.value) return
  addModalOpen.value = false
}

async function submitAddText() {
  if (locked.value || adding.value) return
  const content = draftContent.value.trim()
  if (!content) {
    toast.push('warning', '文档内容不能为空')
    return
  }
  adding.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/kb/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kbId: kbId.value,
        source: draftSource.value.trim() || `文档 ${docs.value.length + 1}`,
        content,
        chunkSize: chunkSize.value,
        chunkOverlap: Math.min(120, Math.round(chunkSize.value * 0.16)),
        embedConfig: buildEmbedConfig(),
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      docs?: KbDocSummary[]
      totalChunks?: number
      doc?: KbDocSummary
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `入库失败 (${resp.status})`)
    docs.value = Array.isArray(data.docs) ? data.docs : docs.value
    totalChunks.value = typeof data.totalChunks === 'number' ? data.totalChunks : totalChunks.value
    addModalOpen.value = false
    toast.push('success', `已入库「${data.doc?.source ?? draftSource.value}」`, `生成 ${data.doc?.chunkCount ?? 0} 个向量分块`)
  } catch (err) {
    toast.push('error', '文档入库失败', err instanceof Error ? err.message : String(err))
  } finally {
    adding.value = false
  }
}

const fileInputRef = ref<HTMLInputElement | null>(null)

function triggerFileImport() {
  if (locked.value || importing.value) return
  fileInputRef.value?.click()
}

async function onFilesSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length === 0 || locked.value) return

  importing.value = true
  let okCount = 0
  try {
    for (const file of files) {
      const content = await file.text()
      if (!content.trim()) continue
      const resp = await fetch(`${settings.normalizedUrl}/api/kb/docs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kbId: kbId.value,
          source: file.name,
          content,
          chunkSize: chunkSize.value,
          chunkOverlap: Math.min(120, Math.round(chunkSize.value * 0.16)),
          embedConfig: buildEmbedConfig(),
        }),
      })
      const data = (await resp.json().catch(() => ({}))) as {
        docs?: KbDocSummary[]
        totalChunks?: number
        error?: string
      }
      if (!resp.ok) throw new Error(`${file.name}: ${data.error || resp.status}`)
      docs.value = Array.isArray(data.docs) ? data.docs : docs.value
      totalChunks.value = typeof data.totalChunks === 'number' ? data.totalChunks : totalChunks.value
      okCount++
    }
    if (okCount > 0) {
      toast.push('success', `已导入 ${okCount} 个文件到向量知识库`)
    }
  } catch (err) {
    toast.push('error', '导入文件失败', err instanceof Error ? err.message : String(err))
  } finally {
    importing.value = false
  }
}

async function removeDoc(doc: KbDocSummary) {
  if (locked.value) return
  const ok = await confirm.ask({
    title: `删除文档「${doc.source}」？`,
    message: `将移除该文档及其 ${doc.chunkCount} 个向量分块，无法恢复。`,
    confirmLabel: '删除',
    danger: true,
  })
  if (!ok) return
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/kb/docs`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kbId: kbId.value, docId: doc.id }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      docs?: KbDocSummary[]
      totalChunks?: number
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `删除失败 (${resp.status})`)
    docs.value = Array.isArray(data.docs) ? data.docs : []
    totalChunks.value = typeof data.totalChunks === 'number' ? data.totalChunks : 0
  } catch (err) {
    toast.push('error', '删除文档失败', err instanceof Error ? err.message : String(err))
  }
}

// Live search test
const searchQuery = ref('')
const searching = ref(false)
const searchHits = ref<KbSearchHit[] | null>(null)

async function runTestSearch() {
  const q = searchQuery.value.trim()
  if (!q || searching.value) return
  searching.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/kb/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kbId: kbId.value,
        query: q,
        topK: topK.value,
        embedConfig: buildEmbedConfig(),
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      hits?: KbSearchHit[]
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `检索失败 (${resp.status})`)
    searchHits.value = Array.isArray(data.hits) ? data.hits : []
  } catch (err) {
    toast.push('error', '检索失败', err instanceof Error ? err.message : String(err))
  } finally {
    searching.value = false
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-1.5">
        <!-- 向量化方式 + TopK + 分块 -->
        <div class="grid shrink-0 grid-cols-[minmax(0,1fr)_44px_52px] gap-1">
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">向量引擎（SQLite）</div>
            <select
              v-model="embedProviderId"
              :disabled="locked"
              class="nodrag nopan field h-[23px] w-full px-1.5 text-[9.5px] disabled:opacity-55"
              @mousedown.stop
            >
              <option value="">内置本地向量（免配置）</option>
              <optgroup v-if="settings.embeddingProviders.length > 0" label="向量模型配置">
                <option
                  v-for="ep in settings.embeddingProviders"
                  :key="ep.id"
                  :value="`embed:${ep.id}`"
                >
                  {{ ep.name }}（{{ ep.model }}）
                </option>
              </optgroup>
              <optgroup v-if="onlineProviders.length > 0" label="在线提供商">
                <option v-for="p in onlineProviders" :key="p.id" :value="p.id">
                  在线：{{ p.name }}
                </option>
              </optgroup>
            </select>
          </div>
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">Top-K</div>
            <input
              type="number"
              min="1"
              max="20"
              :value="topK"
              :disabled="locked"
              class="nodrag nopan field mono h-[23px] w-full px-1 text-center text-[9.5px] disabled:opacity-55"
              @mousedown.stop
              @change="topK = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">分块字数</div>
            <input
              type="number"
              min="100"
              max="4000"
              step="100"
              :value="chunkSize"
              :disabled="locked"
              class="nodrag nopan field mono h-[23px] w-full px-1 text-center text-[9.5px] disabled:opacity-55"
              @mousedown.stop
              @change="chunkSize = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
        </div>

        <!-- 在线 Embedding 模型名（选了在线服务商时显示） -->
        <div v-if="embedProviderId" class="shrink-0">
          <input
            v-model="embedModel"
            :readonly="locked"
            spellcheck="false"
            placeholder="Embedding 模型名，如 text-embedding-3-small / bge-m3"
            class="nodrag nopan field mono h-[22px] w-full px-1.5 text-[9.5px]"
            @mousedown.stop
          />
        </div>

        <!-- 工具栏：统计 + 添加文本 + 导入文件 + 刷新 -->
        <div class="flex shrink-0 items-center justify-between gap-1 text-[9px]">
          <div class="flex items-center gap-1 text-ui-400">
            <span class="mono">{{ docs.length }} 篇 · {{ totalChunks }} 块</span>
            <span
              v-if="locked"
              class="inline-flex items-center gap-0.5 rounded bg-warn/15 px-1 py-[1px] text-warn"
            >
              <Lock :size="8.5" />
              只读
            </span>
          </div>

          <div class="flex items-center gap-1">
            <button
              v-if="!locked"
              type="button"
              class="nodrag nopan inline-flex items-center gap-0.5 rounded border border-line bg-ui-900 px-1.5 py-0.5 text-[9px] text-ui-300 transition hover:border-accent/60 hover:text-accent-hi"
              @mousedown.stop
              @click.stop="openAddModal"
            >
              <Plus :size="9" />
              <span>文本</span>
            </button>
            <button
              v-if="!locked"
              type="button"
              class="nodrag nopan inline-flex items-center gap-0.5 rounded border border-line bg-ui-900 px-1.5 py-0.5 text-[9px] text-ui-300 transition hover:border-accent/60 hover:text-accent-hi disabled:opacity-45"
              :disabled="importing"
              title="导入本地 .md / .txt / .json / .csv 文件"
              @mousedown.stop
              @click.stop="triggerFileImport"
            >
              <LoaderCircle v-if="importing" :size="9" class="animate-spin-slow" />
              <FileUp v-else :size="9" />
              <span>导入</span>
            </button>
            <button
              type="button"
              class="nodrag nopan grid size-[20px] place-items-center rounded border border-line bg-ui-900 text-ui-400 transition hover:text-ui-100"
              title="刷新文档列表"
              :disabled="loadingDocs"
              @mousedown.stop
              @click.stop="refreshDocs(false)"
            >
              <RefreshCw :size="9" :class="loadingDocs ? 'animate-spin-slow' : ''" />
            </button>
          </div>
          <input
            ref="fileInputRef"
            type="file"
            multiple
            accept=".md,.txt,.json,.csv,.py,.ts,.js,.html,.xml,.yaml,.yml"
            class="hidden"
            @change="onFilesSelected"
          />
        </div>

        <!-- 检索测试栏 -->
        <div class="nodrag nopan flex shrink-0 items-center gap-1" @mousedown.stop>
          <input
            v-model="searchQuery"
            placeholder="输入关键词或问题测试语义召回…"
            class="field h-[22px] min-w-0 flex-1 px-1.5 text-[9.5px]"
            @keydown.enter.prevent="runTestSearch"
          />
          <button
            type="button"
            class="grid size-[22px] shrink-0 place-items-center rounded border border-line bg-ui-900 text-ui-300 transition hover:border-accent/60 hover:text-accent-hi disabled:opacity-45"
            :disabled="searching || !searchQuery.trim()"
            title="测试语义检索"
            @click.stop="runTestSearch"
          >
            <LoaderCircle v-if="searching" :size="9.5" class="animate-spin-slow" />
            <Search v-else :size="9.5" />
          </button>
          <button
            v-if="searchHits !== null"
            type="button"
            class="grid size-[22px] shrink-0 place-items-center rounded border border-line bg-ui-900 text-ui-400 hover:text-ui-100"
            title="关闭检索结果，返回文档列表"
            @click.stop="searchHits = null"
          >
            <X :size="9.5" />
          </button>
        </div>

        <!-- 检索结果视图 OR 已入库文档列表 -->
        <div
          class="nodrag nopan flex flex-col gap-1 overflow-y-auto rounded-lg border border-line bg-ui-950/75 p-1.5"
          :class="data.height ? 'min-h-[100px] flex-1' : 'max-h-[200px] min-h-[100px]'"
          @mousedown.stop
          @wheel.stop
        >
          <template v-if="searchHits !== null">
            <div v-if="searchHits.length === 0" class="grid flex-1 place-items-center py-4 text-[10px] text-ui-500">
              未检索到匹配片段
            </div>
            <div
              v-for="(hit, idx) in searchHits"
              :key="`${hit.docId}-${hit.chunkIndex}`"
              class="rounded-md border border-indigo-500/30 bg-indigo-500/[0.06] px-2 py-1.5 text-[9.5px]"
            >
              <div class="mb-0.5 flex items-center justify-between gap-1 text-[8.5px]">
                <span class="truncate font-medium text-indigo-300">
                  #{{ idx + 1 }} {{ hit.source }}
                </span>
                <span class="mono shrink-0 text-emerald-400">
                  {{ (hit.score * 100).toFixed(1) }}%
                </span>
              </div>
              <div class="select-text whitespace-pre-wrap break-words text-[9.5px] leading-relaxed text-ui-200">
                {{ hit.text }}
              </div>
            </div>
          </template>

          <template v-else>
            <div
              v-if="docs.length === 0"
              class="grid flex-1 place-items-center py-4 text-center text-[10px] text-ui-500"
            >
              <div>
                <div>SQLite 向量库为空</div>
                <div class="mt-0.5 text-[9px] text-ui-600">
                  点击「文本 / 导入」入库，连入「智能体 / ReAct」即可检索
                </div>
              </div>
            </div>

            <div
              v-for="doc in docs"
              :key="doc.id"
              class="flex items-center justify-between gap-1.5 rounded-md border border-line/80 bg-ui-900/75 px-2 py-1.5"
            >
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1">
                  <FileText :size="9.5" class="shrink-0 text-indigo-400" />
                  <span class="truncate text-[10px] font-medium text-ui-100" :title="doc.source">
                    {{ doc.source }}
                  </span>
                </div>
                <div class="mono mt-0.5 text-[8.5px] text-ui-500">
                  {{ doc.chunkCount }} 块 · {{ doc.charCount }} 字
                </div>
              </div>
              <button
                v-if="!locked"
                type="button"
                class="grid size-5 shrink-0 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-danger"
                title="删除文档"
                @click.stop="removeDoc(doc)"
              >
                <Trash2 :size="9.5" />
              </button>
            </div>
          </template>
        </div>
      </div>

      <!-- 添加文本入库弹窗 -->
      <Teleport to="body">
        <div
          v-if="addModalOpen"
          class="fixed inset-0 z-[10000] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          @mousedown.stop
          @click.self="closeAddModal"
        >
          <div
            class="flex max-h-[84vh] w-full max-w-[540px] flex-col overflow-hidden rounded-2xl border border-line-strong bg-ui-900 shadow-float"
            @mousedown.stop
          >
            <div class="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
              <div class="flex items-center gap-2">
                <span class="grid size-6 place-items-center rounded-lg bg-indigo-500/15 text-indigo-300">
                  <Database :size="13" />
                </span>
                <div>
                  <div class="text-[13px] font-medium text-ui-100">添加文档到向量知识库</div>
                  <div class="text-[10px] text-ui-500">
                    将自动按 {{ chunkSize }} 字分块并向量化存入本地 SQLite
                  </div>
                </div>
              </div>
              <button
                type="button"
                class="grid size-6 place-items-center rounded-lg text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click="closeAddModal"
              >
                <X :size="14" />
              </button>
            </div>

            <div class="space-y-2.5 p-4">
              <div class="space-y-1">
                <label class="text-[11px] text-ui-400">来源 / 标题</label>
                <input
                  v-model="draftSource"
                  class="field h-[30px] w-full px-2.5 text-[11.5px]"
                  placeholder="例如：产品资料.md"
                />
              </div>
              <div class="space-y-1">
                <label class="text-[11px] text-ui-400">文档正文</label>
                <textarea
                  v-model="draftContent"
                  rows="10"
                  spellcheck="false"
                  class="field !h-auto min-h-[200px] w-full resize-y px-2.5 py-2 text-[11.5px] leading-relaxed"
                  placeholder="粘贴文本、Markdown 资料或知识片段…"
                />
              </div>
            </div>

            <div class="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-ui-950/60 px-4 py-2.5">
              <button type="button" class="btn h-[28px] px-3 text-[11.5px]" @click="closeAddModal">
                取消
              </button>
              <button
                type="button"
                class="btn btn-primary h-[28px] px-3 text-[11.5px]"
                :disabled="adding || !draftContent.trim()"
                @click="submitAddText"
              >
                <LoaderCircle v-if="adding" :size="12" class="animate-spin-slow" />
                <span>{{ adding ? '向量化入库中…' : '入库' }}</span>
              </button>
            </div>
          </div>
        </div>
      </Teleport>
    </template>
  </BaseNode>
</template>
