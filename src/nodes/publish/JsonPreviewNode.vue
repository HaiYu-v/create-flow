<script setup lang="ts">
import { computed, ref } from 'vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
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

const { visualConfig } = useVisualConfigSync(
  () => props.id,
  () => props.data,
)

const isVisualConfigLocked = computed(() => {
  if (props.data.locked === true) return true
  if (!visualConfig.value) return false
  try {
    const parsed = JSON.parse(visualConfig.value) as { locked?: unknown }
    return parsed?.locked === true
  } catch {
    return false
  }
})

const panelRef = ref<InstanceType<typeof JsonPreviewPanel> | null>(null)

const previewText = computed(
  () =>
    props.data.previewText ??
    props.data.outputs?.JSON ??
    props.data.outputs?.OUT ??
    props.data.outputs?.TEXT ??
    '',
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

function updateNodeJsonData(nextText: string) {
  const node = graph.nodes.find((n) => n.id === props.id)
  if (!node) return
  if (!nextText) {
    node.data = {
      ...node.data,
      previewText: '',
      outputs: undefined,
      state: 'idle',
      progress: 0,
    }
    return
  }
  const prevOut = node.data.outputs ?? {}
  node.data = {
    ...node.data,
    previewText: nextText,
    outputs: {
      ...prevOut,
      JSON: nextText,
      OUT: nextText,
      ...(prevOut.TEXT !== undefined ? { TEXT: nextText } : {}),
    },
  }
  graph.touch()
}

function handleClearData() {
  updateNodeJsonData('')
  graph.touch()
  toast.push('info', '已清空 JSON 预览数据')
}

function deletePathFromObject(obj: Record<string, unknown>, fieldPath: string) {
  const segs = fieldPath.split('.').filter(Boolean)
  if (segs.length === 0) return
  if (segs.length === 1) {
    delete obj[segs[0]]
    return
  }
  let cur: unknown = obj
  for (let i = 0; i < segs.length - 1; i += 1) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return
    cur = (cur as Record<string, unknown>)[segs[i]]
  }
  if (cur && typeof cur === 'object' && !Array.isArray(cur)) {
    delete (cur as Record<string, unknown>)[segs[segs.length - 1]]
  }
}

function handleDeleteField(payload: { sourcePath: string; field: string }) {
  if (!parsedJson.value.ok || !payload.field) return
  const cloned = JSON.parse(JSON.stringify(parsedJson.value.value)) as unknown
  let targetArr: unknown = cloned
  if (payload.sourcePath) {
    for (const seg of payload.sourcePath.split('.')) {
      if (targetArr && typeof targetArr === 'object' && seg in (targetArr as Record<string, unknown>)) {
        targetArr = (targetArr as Record<string, unknown>)[seg]
      } else {
        targetArr = null
        break
      }
    }
  }
  if (!Array.isArray(targetArr)) return
  for (const row of targetArr) {
    if (row && typeof row === 'object' && !Array.isArray(row)) {
      deletePathFromObject(row as Record<string, unknown>, payload.field)
    }
  }
  updateNodeJsonData(JSON.stringify(cloned, null, 2))
}

function handleDeleteRow(payload: { sourcePath: string; origIndex: number }) {
  if (!parsedJson.value.ok) return
  const cloned = JSON.parse(JSON.stringify(parsedJson.value.value)) as unknown
  let targetArr: unknown = cloned
  if (payload.sourcePath) {
    for (const seg of payload.sourcePath.split('.')) {
      if (targetArr && typeof targetArr === 'object' && seg in (targetArr as Record<string, unknown>)) {
        targetArr = (targetArr as Record<string, unknown>)[seg]
      } else {
        targetArr = null
        break
      }
    }
  }
  if (!Array.isArray(targetArr) || payload.origIndex < 0 || payload.origIndex >= targetArr.length) {
    return
  }
  targetArr.splice(payload.origIndex, 1)
  updateNodeJsonData(JSON.stringify(cloned, null, 2))
}

async function submitAiPreviewConfig() {
  const promptText = aiPrompt.value.trim()
  if (!promptText) {
    aiError.value = '请先输入表格预览配置要求'
    return
  }
  if (!parsedJson.value.ok) {
    aiError.value = '当前还没有 JSON 数据，请先运行上游节点'
    return
  }
  const textGroups = models.groupedModelsFor('text')
  const apiGroup = textGroups.find((g) => g.id !== 'local-cli' && g.models.length > 0)
  const chosenModel = apiGroup?.models[0]?.id ?? textGroups[0]?.models[0]?.id ?? ''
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
    toast.push('success', 'AI 已生成表格预览配置')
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
    <!-- 右上角 AI 配置表格预览 -->
    <template #header-actions>
      <NodeAiConfigButton
        v-model:open="aiModalOpen"
        v-model:prompt="aiPrompt"
        title="AI 配置表格预览"
        :button-title="
          isVisualConfigLocked
            ? '表格配置已锁定，请先解锁后再修改'
            : aiLoading
              ? 'AI 正在配置预览…'
              : 'AI 配置表格预览'
        "
        placeholder="例如：只保留封面图、标题和点赞数，表头改为中文，封面显示图片…"
        submit-label="生成配置"
        :loading="aiLoading"
        :disabled="isVisualConfigLocked"
        :submit-disabled="!parsedJson.ok"
        :warning="!parsedJson.ok ? '当前还没有 JSON 数据，请先运行上游节点后再配置预览' : ''"
        :error="aiError"
        :examples="AI_PREVIEW_EXAMPLES"
        width-class="w-[330px]"
        @update:open="(v) => { if (v) aiError = '' }"
        @submit="submitAiPreviewConfig"
      />
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col">
        <JsonPreviewPanel
          ref="panelRef"
          :text="previewText"
          :visual-config="visualConfig"
          :locked="data.locked === true"
          :fill-height="Boolean(data.height)"
          default-height-class="h-[280px]"
          empty-text="连入任意 JSON 输出（如 API 请求、筛选 API 数据、ReAct）后运行即可预览"
          clearable
          deletable
          @update:visual-config="visualConfig = $event"
          @clear="handleClearData"
          @delete-row="handleDeleteRow"
          @delete-field="handleDeleteField"
        />
      </div>
    </template>
  </BaseNode>
</template>
