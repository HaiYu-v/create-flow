<script setup lang="ts">
import { computed, ref } from 'vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import JsonPreviewPanel from '@/components/JsonPreviewPanel.vue'
import NodeAiConfigButton from '@/components/common/NodeAiConfigButton.vue'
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

const textModelGroups = computed(() => models.groupedModelsFor('text'))
const model = computed(() => String(props.data.widgets.model ?? ''))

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
                ...(owner.protocol === 'acp' && owner.acp
                  ? { acpConfig: JSON.stringify(owner.acp) }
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
  <!-- 继承 AgentNodeShell：自动复用顶部工具浮窗、模型选择与连入输入标签 -->
  <AgentNodeShell
    :id="id"
    :data="data"
    :selected="selected"
    :show-model-label="true"
    model-label="判断模型"
    :show-parallel-toggle="false"
    :show-connected-inputs="false"
    empty-tools-text="暂未连入工具（将「API 请求」「记忆」「Python」等顶部工具口连入本节点顶部）"
  >
    <!-- 右上角扩展操作：AI 表格预览配置 -->
    <template #header-actions-extra>
      <NodeAiConfigButton
        v-model:open="aiModalOpen"
        v-model:prompt="aiPrompt"
        title="AI 配置表格预览"
        :button-title="aiLoading ? 'AI 正在配置预览…' : 'AI 配置表格预览'"
        placeholder="例如：只保留封面图、标题和点赞数，表头改为中文，封面显示图片…"
        submit-label="生成配置"
        :loading="aiLoading"
        :submit-disabled="!parsedJson.ok"
        :warning="!parsedJson.ok ? '当前还没有筛选后的 JSON 数据，请先运行一次节点后再配置预览' : ''"
        :error="aiError"
        :examples="AI_PREVIEW_EXAMPLES"
        width-class="w-[330px]"
        @update:open="(v) => { if (v) aiError = '' }"
        @submit="submitAiPreviewConfig"
      />
    </template>

    <!-- 模型行右侧扩展：保留上限 + 最大轮次 -->
    <template #model-row-extra="{ maxSteps, setMaxSteps }">
      <a-input-number
        v-model:value="maxKeep"
        :min="0"
        :max="500"
        size="small"
        :style="{ width: '54px' }"
        class="mono shrink-0"
        title="保留上限（0 表示不限条数）"
      />
      <a-input-number
        :value="maxSteps"
        :min="2"
        :max="500"
        size="small"
        :style="{ width: '54px' }"
        class="mono shrink-0"
        title="ReAct 最大工具调用步数"
        @update:value="(v: unknown) => setMaxSteps(Number(v) || 200)"
      />
    </template>

    <!-- API 调用说明 + JSON 预览面板 -->
    <div class="flex min-h-0 flex-1 flex-col gap-2">
      <div class="shrink-0">
        <div class="mb-0.5 text-[9px] text-ui-500">API 调用说明（分页参数 / 停止条件）</div>
        <textarea
          v-model="apiDoc"
          rows="3"
          class="nodrag nopan field field-compact h-auto min-h-[58px] w-full resize-y px-2 py-1 text-[10px] leading-[1.45]"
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
  </AgentNodeShell>
</template>
