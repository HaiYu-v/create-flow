<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  BookOpen,
  Globe,
  LoaderCircle,
  Sparkles,
  Terminal,
  Webhook,
  Wrench,
  X,
} from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import JsonPreviewPanel from '@/components/JsonPreviewPanel.vue'
import { useReactNode } from '@/composables/useReactNode'
import { useVisualConfigSync } from '@/composables/useVisualConfigSync'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import {
  collectFieldPaths,
  discoverDataSources,
  getByPath,
} from '@/utils/jsonPreviewHelper'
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

// Inherit shared ReAct node behavior (model, maxSteps, connectedTools, toolBadgeClass)
const { textModelGroups, model, maxSteps, connectedTools, toolBadgeClass } = useReactNode(
  () => props.id,
  () => props.data,
  { toolHandles: ['apiTool', 'tools', 'data'], defaultMaxSteps: 15, preferOnlineModel: true },
)

const { visualConfig } = useVisualConfigSync(
  () => props.id,
  () => props.data,
)

const panelRef = ref<InstanceType<typeof JsonPreviewPanel> | null>(null)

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
    panelRef.value?.setViewMode('visual')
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
        <!-- 已连入的 ReAct 工具（继承自 ReAct，支持 API 请求、记忆、Python 脚本、Ego 技能等） -->
        <div class="flex shrink-0 flex-wrap items-center gap-1 text-[9px]">
          <span class="text-ui-500">ReAct 工具:</span>
          <template v-if="connectedTools.length > 0">
            <span
              v-for="t in connectedTools"
              :key="t.id"
              class="inline-flex items-center gap-1 rounded px-1.5 py-[1px]"
              :class="toolBadgeClass(t.kind)"
              :title="t.locked ? `${t.name}（已锁定·只读）` : t.name"
            >
              <BookOpen v-if="t.kind === 'agent-memory'" :size="8.5" />
              <Terminal v-else-if="t.kind === 'python-scripts'" :size="8.5" />
              <Globe v-else-if="t.kind === 'ego-skill'" :size="8.5" />
              <Webhook v-else-if="t.kind === 'api-request'" :size="8.5" />
              <Wrench v-else :size="8.5" />
              <span>{{ t.name }}</span>
            </span>
          </template>
          <span v-else class="text-ui-500/80">连入「API 请求」等工具即可自动翻页筛选</span>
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

        <!-- 复用拆出的通用 JSON 预览组件 -->
        <JsonPreviewPanel
          v-if="previewText"
          ref="panelRef"
          :text="previewText"
          :visual-config="visualConfig"
          :fill-height="Boolean(data.height)"
          default-height-class="h-[260px]"
          @update:visual-config="visualConfig = $event"
        />
      </div>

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
