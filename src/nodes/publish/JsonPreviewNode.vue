<script setup lang="ts">
import { computed, ref } from 'vue'
import { LoaderCircle, Sparkles, X } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import JsonPreviewPanel from '@/components/JsonPreviewPanel.vue'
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

function openAiModal() {
  if (aiLoading.value || isVisualConfigLocked.value) return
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
    <template #header-actions>
      <button
        type="button"
        class="nodrag nopan flex size-5 items-center justify-center rounded-md transition disabled:cursor-not-allowed disabled:opacity-40"
        :class="
          aiLoading
            ? 'bg-violet-500/20 text-violet-300'
            : 'text-violet-400/90 hover:bg-violet-500/15 hover:text-violet-300'
        "
        :disabled="aiLoading || isVisualConfigLocked"
        :title="
          isVisualConfigLocked
            ? '表格配置已锁定，请先解锁后再修改'
            : aiLoading
              ? 'AI 正在配置预览…'
              : 'AI 配置表格预览'
        "
        aria-label="AI 配置表格预览"
        @mousedown.stop
        @click.stop="openAiModal"
      >
        <LoaderCircle v-if="aiLoading" :size="11" class="animate-spin-slow" />
        <Sparkles v-else :size="11" />
      </button>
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
                    描述你希望如何展示 JSON 表格列、列名与渲染类型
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
                当前还没有 JSON 数据，请先运行上游节点后再配置预览。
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
