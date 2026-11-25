<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  Braces,
  Check,
  Code2,
  Copy,
  ExternalLink,
  LayoutList,
  LoaderCircle,
  Sparkles,
  X,
} from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import JsonTreeNode from '@/components/JsonTreeNode.vue'
import JsonVisualPreview from '@/components/JsonVisualPreview.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import {
  collectFieldPaths,
  discoverDataSources,
  getByPath,
} from '@/utils/jsonPreviewHelper'
import { getVisualConfigCluster, syncConnectedVisualConfig } from '@/utils/visualConfigSync'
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

const textModelGroups = computed(() => models.groupedModelsFor('text'))

const model = computed({
  get: () => String(props.data.widgets.model ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'model', v),
})

// Auto-pick first available text model if unset
watch(
  textModelGroups,
  (groups) => {
    if (!model.value) {
      const first = groups[0]?.models[0]?.id
      if (first) model.value = first
    }
  },
  { immediate: true },
)

const apiDoc = computed({
  get: () => String(props.data.widgets.apiDoc ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'apiDoc', v),
})

const maxKeep = computed({
  get: () => {
    const n = Number(props.data.widgets.maxKeep)
    return Number.isFinite(n) && n >= 0 ? Math.min(500, Math.round(n)) : 0
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(500, Math.round(n))) : 0
    graph.updateWidget(props.id, 'maxKeep', clamped)
  },
})

const maxSteps = computed({
  get: () => {
    const n = Number(props.data.widgets.maxSteps)
    return Number.isFinite(n) && n >= 2 ? Math.min(50, Math.round(n)) : 15
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(2, Math.min(50, Math.round(n))) : 15
    graph.updateWidget(props.id, 'maxSteps', clamped)
  },
})

const connectedApiTools = computed(() => {
  const names: string[] = []
  for (const edge of graph.edges) {
    if (edge.target !== props.id) continue
    if (edge.targetHandle !== 'apiTool' && edge.targetHandle !== 'data') continue
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (src?.data.kind === 'api-request') {
      names.push(src.data.title.trim() || src.id)
    }
  }
  return names
})

const visualConfigPeers = computed(() =>
  getVisualConfigCluster(graph, props.id).filter((id) => id !== props.id),
)

const visualConfig = computed({
  get: () => String(props.data.widgets.visualConfig ?? ''),
  set: (v: string) => syncConnectedVisualConfig(graph, props.id, v),
})

// When a new VISUAL_CONFIG link is established, immediately share whichever side already has config
watch(
  () => visualConfigPeers.value.join(','),
  (peerKey, prevKey) => {
    if (!peerKey || peerKey === prevKey) return
    const own = String(props.data.widgets.visualConfig ?? '')
    for (const peerId of visualConfigPeers.value) {
      const peer = graph.nodes.find((n) => n.id === peerId)
      const peerCfg = String(peer?.data.widgets?.visualConfig ?? '')
      if (peerCfg && peerCfg !== own) {
        syncConnectedVisualConfig(graph, props.id, peerCfg)
        return
      }
    }
    if (own) {
      syncConnectedVisualConfig(graph, props.id, own)
    }
  },
  { immediate: true },
)

const previewText = computed(
  () => props.data.previewText ?? props.data.outputs?.JSON ?? props.data.outputs?.TEXT ?? '',
)

const parsedJson = computed<{ ok: true; value: unknown } | { ok: false }>(() => {
  const raw = previewText.value.trim()
  if (!raw || (raw[0] !== '{' && raw[0] !== '[')) return { ok: false }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown }
  } catch {
    return { ok: false }
  }
})

const responseViewMode = ref<'visual' | 'tree' | 'raw'>('visual')
const expandSignal = ref<{ mode: 'expand' | 'collapse'; seq: number }>({
  mode: 'expand',
  seq: 0,
})
const copied = ref(false)
const lightboxUrl = ref<string | null>(null)
let copyTimer: ReturnType<typeof setTimeout> | null = null

function triggerExpandAll(mode: 'expand' | 'collapse') {
  expandSignal.value = { mode, seq: expandSignal.value.seq + 1 }
}

function openLightbox(url: string) {
  lightboxUrl.value = url
}

function closeLightbox() {
  lightboxUrl.value = null
}

async function copyResponse() {
  if (!previewText.value) return
  try {
    await navigator.clipboard.writeText(previewText.value)
    copied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 1400)
  } catch {
    /* ignore */
  }
}

// AI preview table config modal (top-right button)
const aiModalOpen = ref(false)
const aiPrompt = ref('')
const aiLoading = ref(false)
const aiError = ref('')

const AI_PREVIEW_EXAMPLES = [
  '保留核心字段，把表头改成简洁中文，图片链接显示图片，正文用 Markdown 渲染',
  '只保留封面图、标题和链接列，方便快速筛选素材',
  '把所有长文本字段设为 Markdown 渲染，标签数组设为标签样式',
]

function openAiModal() {
  if (aiLoading.value) return
  aiError.value = ''
  aiModalOpen.value = true
}

function closeAiModal() {
  if (aiLoading.value) return
  aiModalOpen.value = false
}

async function submitAiPreviewConfig() {
  const promptText = aiPrompt.value.trim()
  if (!promptText) {
    aiError.value = '请先输入表格预览配置要求'
    return
  }
  if (!parsedJson.value.ok) {
    aiError.value = '当前还没有筛选后的 JSON 数据，请先运行一次筛选'
    return
  }
  const chosenModel = model.value.trim() || textModelGroups.value[0]?.models[0]?.id || ''
  if (!chosenModel) {
    aiError.value = '未检测到可用文本模型，请先在「设置 → 模型」中配置'
    return
  }
  const owner = models.providers.find((p) => p.models.some((m) => m.id === chosenModel))

  aiLoading.value = true
  aiError.value = ''
  aiModalOpen.value = false

  try {
    const sources = discoverDataSources(parsedJson.value.value)
    let currentSaved: Record<string, unknown> = {}
    try {
      currentSaved = visualConfig.value ? (JSON.parse(visualConfig.value) as Record<string, unknown>) : {}
    } catch {
      currentSaved = {}
    }
    const savedPath = typeof currentSaved.sourcePath === 'string' ? currentSaved.sourcePath : undefined
    const activeSrc = (savedPath !== undefined ? sources.find((s) => s.path === savedPath) : undefined) ?? sources[0]
    const availableFields = activeSrc ? collectFieldPaths(activeSrc.items) : []
    const sampleRows = (activeSrc?.items ?? []).slice(0, 2).map((row) => {
      const flat: Record<string, unknown> = {}
      for (const f of availableFields) flat[f] = getByPath(row, f)
      return flat
    })

    const resp = await fetch(`${settings.normalizedUrl}/api/ai/json-visual-config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: promptText,
        sources: sources.map((s) => ({ path: s.path, label: s.label })),
        currentSourcePath: activeSrc?.path ?? '',
        availableFields,
        sampleRows,
        modelConfig: {
          model: chosenModel,
          ...(owner
            ? {
                modelProvider: owner.id,
                modelProtocol: owner.protocol,
                apiBaseUrl: owner.baseURL,
                apiKeyEnv: owner.apiKeyEnv,
                ...(owner.protocol === 'local-cli' && owner.cli
                  ? { cliConfig: JSON.stringify(owner.cli) }
                  : {}),
              }
            : {}),
        },
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      config?: Record<string, unknown>
      error?: string
    }
    if (!resp.ok || !data.config) {
      throw new Error(data.error || `请求失败 (${resp.status})`)
    }
    visualConfig.value = JSON.stringify({ ...currentSaved, ...data.config })
    responseViewMode.value = 'visual'
    toast.push('success', 'AI 已生成筛选结果表格预览配置')
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    aiError.value = msg
    toast.push('error', 'AI 配置失败', msg)
  } finally {
    aiLoading.value = false
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #header-actions>
      <button
        type="button"
        class="nodrag nopan grid size-5 place-items-center rounded-md transition disabled:cursor-wait"
        :class="
          aiLoading
            ? 'bg-violet-500/20 text-violet-300'
            : 'text-violet-400/90 hover:bg-violet-500/15 hover:text-violet-300'
        "
        :disabled="aiLoading"
        :title="aiLoading ? 'AI 正在配置预览…' : 'AI 配置表格预览'"
        aria-label="AI 配置表格预览"
        @mousedown.stop
        @click.stop="openAiModal"
      >
        <LoaderCircle v-if="aiLoading" :size="11" class="animate-spin-slow" />
        <Sparkles v-else :size="11" />
      </button>
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 已连入的 API 工具指示 -->
        <div class="flex shrink-0 flex-wrap items-center gap-1 text-[9px]">
          <span class="text-ui-500">ReAct 工具:</span>
          <template v-if="connectedApiTools.length > 0">
            <span
              v-for="(name, idx) in connectedApiTools"
              :key="idx"
              class="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-[1px] text-emerald-400"
            >
              <span class="size-1 rounded-full bg-emerald-400" />
              {{ name }}
            </span>
          </template>
          <span v-else class="text-ui-500/80">连入「API 请求」节点即可自动翻页调用</span>
        </div>

        <!-- 模型 + 最多保留 + 最大轮次 -->
        <div class="grid shrink-0 grid-cols-[minmax(0,1fr)_56px_52px] gap-1">
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">判断模型</div>
            <select
              v-model="model"
              class="nodrag nopan field h-[24px] w-full px-1.5 text-[10px]"
              @mousedown.stop
            >
              <option v-if="textModelGroups.length === 0" value="">未配置模型</option>
              <optgroup
                v-for="group in textModelGroups"
                :key="group.id"
                :label="group.name"
              >
                <option v-for="m in group.models" :key="m.id" :value="m.id">
                  {{ m.name || m.id }}
                </option>
              </optgroup>
            </select>
          </div>
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">保留上限</div>
            <input
              type="number"
              min="0"
              max="500"
              step="1"
              :value="maxKeep"
              title="0 表示不限条数"
              class="nodrag nopan field mono h-[24px] w-full px-1 text-center text-[10px]"
              @mousedown.stop
              @change="maxKeep = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">最大轮次</div>
            <input
              type="number"
              min="2"
              max="50"
              step="1"
              :value="maxSteps"
              title="ReAct 最大工具调用步数"
              class="nodrag nopan field mono h-[24px] w-full px-1 text-center text-[10px]"
              @mousedown.stop
              @change="maxSteps = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
        </div>

        <!-- API 调用与分页说明 -->
        <div class="shrink-0">
          <div class="mb-0.5 text-[9px] text-ui-500">API 调用说明（分页参数 / 停止条件）</div>
          <textarea
            v-model="apiDoc"
            rows="3"
            class="nodrag nopan field field-compact !h-auto min-h-[58px] w-full resize-y px-2 py-1 text-[10px] leading-[1.45]"
            placeholder="例如：分页参数为 page（从 1 开始）或 cursor（取上一页 data.cursor），has_more 为 false 或收满 15 条即停止…"
            spellcheck="false"
            @mousedown.stop
            @wheel.stop
          />
        </div>

        <!-- 筛选结果预览（与 API 请求组件一致：默认视图 / 树形 / 源码） -->
        <div
          v-if="previewText"
          class="nodrag nopan flex flex-col overflow-hidden rounded-lg border border-line bg-ui-950/95"
          :class="data.height ? 'min-h-[120px] flex-1' : 'h-[260px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div class="flex shrink-0 items-center justify-between gap-1 border-b border-line bg-ui-900/70 px-2 py-1">
            <div class="flex items-center gap-1">
              <span
                class="mono rounded px-1 py-[1px] text-[8.5px] font-medium"
                :class="
                  parsedJson.ok
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-[var(--overlay-soft)] text-ui-400'
                "
              >
                {{ parsedJson.ok ? 'JSON' : 'TEXT' }}
              </span>

              <div
                v-if="parsedJson.ok"
                class="flex items-center rounded bg-ui-950/90 p-[1.5px] text-[8.5px]"
              >
                <button
                  type="button"
                  class="inline-flex items-center gap-0.5 rounded px-1.5 py-[1px] transition"
                  :class="
                    responseViewMode === 'visual'
                      ? 'bg-ui-750 font-medium text-ui-100'
                      : 'text-ui-400 hover:text-ui-200'
                  "
                  title="表格可视化视图"
                  @click.stop="responseViewMode = 'visual'"
                >
                  <LayoutList :size="8.5" />
                  <span>视图</span>
                </button>
                <button
                  type="button"
                  class="inline-flex items-center gap-0.5 rounded px-1.5 py-[1px] transition"
                  :class="
                    responseViewMode === 'tree'
                      ? 'bg-ui-750 font-medium text-ui-100'
                      : 'text-ui-400 hover:text-ui-200'
                  "
                  title="JSON 树形折叠视图"
                  @click.stop="responseViewMode = 'tree'"
                >
                  <Braces :size="8.5" />
                  <span>树形</span>
                </button>
                <button
                  type="button"
                  class="inline-flex items-center gap-0.5 rounded px-1.5 py-[1px] transition"
                  :class="
                    responseViewMode === 'raw'
                      ? 'bg-ui-750 font-medium text-ui-100'
                      : 'text-ui-400 hover:text-ui-200'
                  "
                  title="原始文本"
                  @click.stop="responseViewMode = 'raw'"
                >
                  <Code2 :size="8.5" />
                  <span>源码</span>
                </button>
              </div>
            </div>

            <div class="flex items-center gap-0.5 text-[9px] text-ui-400">
              <template v-if="parsedJson.ok && responseViewMode === 'tree'">
                <button
                  type="button"
                  class="rounded px-1 py-0.5 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="全部展开"
                  @click.stop="triggerExpandAll('expand')"
                >
                  展开
                </button>
                <button
                  type="button"
                  class="rounded px-1 py-0.5 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="全部折叠"
                  @click.stop="triggerExpandAll('collapse')"
                >
                  折叠
                </button>
              </template>
              <button
                type="button"
                class="grid size-4 place-items-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                :title="copied ? '已复制' : '复制筛选结果'"
                @click.stop="copyResponse"
              >
                <Check v-if="copied" :size="9.5" class="text-emerald-400" />
                <Copy v-else :size="9.5" />
              </button>
            </div>
          </div>

          <!-- 表格可视化视图 -->
          <JsonVisualPreview
            v-if="parsedJson.ok && responseViewMode === 'visual'"
            :data="parsedJson.value"
            :config-json="visualConfig"
            class="min-h-0 flex-1"
            @update:config-json="visualConfig = $event"
            @preview-image="openLightbox"
          />

          <!-- JSON 树形 / 源码视图 -->
          <div v-else class="min-h-0 flex-1 select-text overflow-auto px-2 py-1.5">
            <JsonTreeNode
              v-if="parsedJson.ok && responseViewMode === 'tree'"
              :value="parsedJson.value"
              :expand-signal="expandSignal"
              @preview-image="openLightbox"
            />
            <pre
              v-else
              class="mono m-0 whitespace-pre-wrap break-all text-[9.5px] leading-relaxed text-ui-300"
            >{{ previewText }}</pre>
          </div>
        </div>
      </div>

      <!-- 图片大图灯箱预览 -->
      <Teleport to="body">
        <div
          v-if="lightboxUrl"
          class="fixed inset-0 z-[10000] flex flex-col items-center justify-center bg-black/82 p-6 backdrop-blur-sm"
          @mousedown.stop
          @click.self="closeLightbox"
        >
          <div class="mb-3 flex items-center gap-2">
            <a
              :href="lightboxUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="btn h-7 px-2.5 text-[11px]"
              @click.stop
            >
              <ExternalLink :size="12" />
              原图链接
            </a>
            <button
              type="button"
              class="btn h-7 px-2.5 text-[11px]"
              @click.stop="closeLightbox"
            >
              <X :size="12" />
              关闭
            </button>
          </div>
          <img
            :src="lightboxUrl"
            referrerpolicy="no-referrer"
            alt="大图预览"
            class="max-h-[82vh] max-w-[88vw] rounded-xl border border-line-strong bg-ui-950 object-contain shadow-float"
          />
        </div>
      </Teleport>

      <!-- AI 表格预览配置弹窗 -->
      <Teleport to="body">
        <div
          v-if="aiModalOpen"
          class="fixed inset-0 z-[10000] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          @mousedown.stop
          @click.self="closeAiModal"
        >
          <div
            class="w-full max-w-[440px] overflow-hidden rounded-2xl border border-line-strong bg-ui-900 shadow-float"
            @mousedown.stop
          >
            <div class="flex items-center justify-between border-b border-line px-4 py-3">
              <div class="flex items-center gap-2">
                <span class="grid size-6 place-items-center rounded-lg bg-violet-500/15 text-violet-300">
                  <Sparkles :size="13" />
                </span>
                <div>
                  <div class="text-[13px] font-medium text-ui-100">AI 配置表格预览</div>
                  <div class="text-[10.5px] text-ui-500">
                    描述你希望如何展示筛选后的表格列、列名与渲染类型
                  </div>
                </div>
              </div>
              <button
                type="button"
                class="grid size-6 place-items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click="closeAiModal"
              >
                <X :size="14" />
              </button>
            </div>

            <div class="space-y-3 p-4">
              <div
                v-if="!parsedJson.ok"
                class="rounded-lg border border-warn/35 bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn"
              >
                当前还没有筛选后的 JSON 数据，请先运行一次节点后再配置预览。
              </div>

              <div class="space-y-1">
                <label class="text-[11px] text-ui-400">预览要求</label>
                <textarea
                  v-model="aiPrompt"
                  rows="4"
                  class="field !h-auto min-h-[88px] w-full resize-none px-2.5 py-2 text-[12px] leading-relaxed"
                  placeholder="例如：只保留封面图、标题和点赞数，表头改为中文，封面显示图片…"
                  @keydown.ctrl.enter.prevent="submitAiPreviewConfig"
                  @keydown.meta.enter.prevent="submitAiPreviewConfig"
                />
              </div>

              <div class="flex flex-wrap gap-1.5">
                <button
                  v-for="(ex, idx) in AI_PREVIEW_EXAMPLES"
                  :key="idx"
                  type="button"
                  class="rounded-full border border-line bg-ui-850 px-2 py-0.5 text-[10px] text-ui-400 transition hover:border-line-strong hover:text-ui-100"
                  @click="aiPrompt = ex"
                >
                  {{ ex.slice(0, 20) }}…
                </button>
              </div>

              <div
                v-if="aiError"
                class="rounded-lg border border-danger/35 bg-danger/10 px-2.5 py-1.5 text-[11px] text-danger"
              >
                {{ aiError }}
              </div>
            </div>

            <div class="flex items-center justify-between border-t border-line bg-ui-950/60 px-4 py-2.5">
              <span class="text-[10px] text-ui-500">Ctrl + Enter 快速提交</span>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="btn h-[28px] px-3 text-[11.5px]"
                  @click="closeAiModal"
                >
                  取消
                </button>
                <button
                  type="button"
                  class="btn btn-primary h-[28px] px-3 text-[11.5px]"
                  :disabled="!aiPrompt.trim() || !parsedJson.ok"
                  @click="submitAiPreviewConfig"
                >
                  <Sparkles :size="12" />
                  <span>生成配置</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </Teleport>
    </template>
  </BaseNode>
</template>
