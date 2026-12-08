<script setup lang="ts">
import { computed, ref } from 'vue'
import { LoaderCircle, Sparkles } from '@lucide/vue'
import AgentNodeShell from '@/nodes/ai/AgentNodeShell.vue'
import { aiGenerateDataFilterConfig } from '@/services/agentApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

interface FilterResultPreview {
  total: number
  passedCount: number
  rejectedCount: number
  summary?: string
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const toast = useToastStore()

const aiOpen = ref(false)
const aiPrompt = ref('')
const aiGenerating = ref(false)

const filterPrompt = computed({
  get: () => String(props.data.widgets?.filterPrompt ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'filterPrompt', v),
})

const maxKeep = computed<number>({
  get: () => {
    const n = Number(props.data.widgets?.maxKeep ?? 0)
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
  },
  set: (v) => graph.updateWidget(props.id, 'maxKeep', Math.max(0, Math.round(Number(v) || 0))),
})

const connectedToolNodes = computed(() => {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  return graph.edges
    .filter((e) => e.target === props.id && e.targetHandle === 'tools')
    .map((e) => byId.get(e.source))
    .filter((n): n is NonNullable<typeof n> => Boolean(n))
})

const connectedPyNode = computed(
  () => connectedToolNodes.value.find((n) => n.data.kind === 'python-scripts') ?? null,
)
const connectedJevNode = computed(
  () => connectedToolNodes.value.find((n) => n.data.kind === 'jev-judge') ?? null,
)

function pickTextModelConfig() {
  const chosenModel = String(props.data.widgets?.model ?? '').trim()
  const chosenOwner = chosenModel
    ? models.providers.find((p) => p.models.some((m) => m.id === chosenModel))
    : undefined
  if (chosenOwner && chosenModel && chosenOwner.protocol !== 'acp') {
    return {
      model: chosenModel,
      modelProvider: chosenOwner.id,
      modelProtocol: chosenOwner.protocol,
      apiBaseUrl: chosenOwner.baseURL,
      apiKeyEnv: chosenOwner.apiKeyEnv,
      ...(chosenOwner.protocol === 'local-cli' && chosenOwner.cli
        ? { cliConfig: JSON.stringify(chosenOwner.cli) }
        : {}),
    }
  }
  const onlineProvider = models.providers.find(
    (p) => p.protocol !== 'local-cli' && p.protocol !== 'acp' && p.models.some((m) => !m.outImage),
  )
  const fallbackProvider = models.providers.find((p) => p.models.some((m) => !m.outImage))
  const provider = onlineProvider ?? fallbackProvider
  const modelObj = provider?.models.find((m) => !m.outImage)
  if (!provider || !modelObj) return null
  return {
    model: modelObj.id,
    modelProvider: provider.id,
    modelProtocol: provider.protocol,
    apiBaseUrl: provider.baseURL,
    apiKeyEnv: provider.apiKeyEnv,
    ...(provider.protocol === 'local-cli' && provider.cli
      ? { cliConfig: JSON.stringify(provider.cli) }
      : {}),
  }
}

async function handleAiGenerate() {
  const prompt = aiPrompt.value.trim()
  if (!prompt || aiGenerating.value) return
  const modelConfig = pickTextModelConfig()
  if (!modelConfig) {
    toast.push('warning', '请先选择或配置一个可用的文本模型')
    return
  }
  aiGenerating.value = true
  try {
    const engineHint =
      connectedPyNode.value && connectedJevNode.value
        ? 'hybrid'
        : connectedPyNode.value
          ? 'python'
          : connectedJevNode.value
            ? 'jev'
            : 'auto'

    const cfg = await aiGenerateDataFilterConfig(settings.normalizedUrl, {
      prompt,
      engine: engineHint,
      modelConfig,
    })

    // 1. 写入当前 ReAct 数据过滤节点的过滤要求与保留数
    const promptLines = [prompt]
    if (cfg.pythonCode && !connectedPyNode.value) {
      promptLines.push(`参考筛选逻辑：\n${cfg.pythonCode}`)
    }
    graph.updateWidget(props.id, 'filterPrompt', promptLines.join('\n\n'))
    if (typeof cfg.jev?.topK === 'number' && cfg.jev.topK > 0) {
      graph.updateWidget(props.id, 'maxKeep', cfg.jev.topK)
    }

    // 2. 若已连入「Python 脚本」节点，同步写入过滤脚本
    if (cfg.pythonCode && connectedPyNode.value) {
      const pyId = connectedPyNode.value.id
      let scripts: Array<{ id: string; name: string; description: string; code: string; updatedAt?: number }> = []
      try {
        const parsed = JSON.parse(String(connectedPyNode.value.data.widgets?.scripts ?? '[]')) as unknown
        if (Array.isArray(parsed)) scripts = parsed as typeof scripts
      } catch {
        scripts = []
      }
      const scriptName = 'data_filter.py'
      const idx = scripts.findIndex((s) => s.name === scriptName)
      const entry = {
        id: idx >= 0 ? scripts[idx].id : `py-${Date.now().toString(36)}`,
        name: scriptName,
        description: prompt.slice(0, 60),
        code: cfg.pythonCode,
        updatedAt: Date.now(),
      }
      if (idx >= 0) scripts[idx] = entry
      else scripts.unshift(entry)
      graph.updateWidget(pyId, 'scripts', JSON.stringify(scripts))
    }

    // 3. 若已连入「Jev 判断」节点，同步写入 Jev 规则
    if (cfg.jev && connectedJevNode.value) {
      const jevId = connectedJevNode.value.id
      graph.updateWidget(jevId, 'mode', cfg.jev.mode)
      if (typeof cfg.jev.instructions === 'string') {
        graph.updateWidget(jevId, 'instructions', cfg.jev.instructions)
      }
      if (typeof cfg.jev.maxScore === 'number') {
        graph.updateWidget(jevId, 'maxScore', cfg.jev.maxScore)
      }
      if (typeof cfg.jev.minScore === 'number') {
        graph.updateWidget(jevId, 'minScore', cfg.jev.minScore)
      }
      if (typeof cfg.jev.threshold === 'number') {
        graph.updateWidget(jevId, 'threshold', cfg.jev.threshold)
      }
      if (typeof cfg.jev.topK === 'number') {
        graph.updateWidget(jevId, 'topK', cfg.jev.topK)
      }
      if (Array.isArray(cfg.jev.criteria) && cfg.jev.criteria.length >= 2) {
        graph.updateWidget(jevId, 'criteriaJson', JSON.stringify(cfg.jev.criteria))
      }
      if (Array.isArray(cfg.jev.levels) && cfg.jev.levels.length >= 2) {
        graph.updateWidget(jevId, 'levelsJson', JSON.stringify(cfg.jev.levels))
      }
      if (Array.isArray(cfg.jev.questions) && cfg.jev.questions.length > 0) {
        graph.updateWidget(jevId, 'questionsJson', JSON.stringify(cfg.jev.questions))
      }
    }

    aiPrompt.value = ''
    aiOpen.value = false
    const syncedTargets = [
      connectedPyNode.value ? 'Python 脚本' : '',
      connectedJevNode.value ? 'Jev 判断' : '',
    ].filter(Boolean)
    toast.push(
      'success',
      '已生成过滤配置',
      syncedTargets.length > 0 ? `已同步配置到：${syncedTargets.join('、')}` : undefined,
    )
  } catch (err) {
    toast.push('error', '生成过滤配置失败', err instanceof Error ? err.message : String(err))
  } finally {
    aiGenerating.value = false
  }
}

const lastResult = computed<FilterResultPreview | null>(() => {
  const raw = props.data.outputs?.JSON ?? ''
  if (!raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as Partial<FilterResultPreview>
    if (parsed && typeof parsed === 'object' && typeof parsed.total === 'number') {
      return parsed as FilterResultPreview
    }
  } catch {
    /* ignore */
  }
  return null
})

const runningTrace = computed(() =>
  props.data.state === 'running' ? (props.data.previewText ?? '').trim() : '',
)
</script>

<template>
  <!-- 基于 ReAct 的数据过滤节点 -->
  <AgentNodeShell :id="id" :data="data" :selected="selected" :show-model-label="true">
    <!-- 右上角 AI 配置按钮（同步配置脚本与 Jev 工具） -->
    <template #header-actions-extra>
      <a-popover v-model:open="aiOpen" trigger="click" placement="bottomRight">
        <template #content>
          <div class="nodrag nopan w-[288px] space-y-2" @mousedown.stop>
            <div class="flex items-center gap-1.5 text-[12px] font-medium text-ui-100">
              <span class="flex size-5 items-center justify-center rounded-md bg-violet-500/15 text-violet-300">
                <Sparkles :size="11" />
              </span>
              <span>AI 配置脚本与 Jev 规则</span>
            </div>
            <a-textarea
              v-model:value="aiPrompt"
              :auto-size="{ minRows: 2, maxRows: 4 }"
              size="small"
              :disabled="aiGenerating"
              placeholder="例如：先用 Python 筛掉宽度小于 1080px 或重复的图片，再用 Jev 按无水印和清晰度打分取前 3"
              @keydown.ctrl.enter.prevent="handleAiGenerate"
            />
            <div class="flex justify-end gap-1.5">
              <a-button size="small" @click="aiOpen = false">取消</a-button>
              <a-button
                size="small"
                type="primary"
                :loading="aiGenerating"
                :disabled="!aiPrompt.trim()"
                @click="handleAiGenerate"
              >
                生成配置
              </a-button>
            </div>
          </div>
        </template>
        <button
          type="button"
          class="nodrag nopan flex size-5 items-center justify-center rounded-md transition-colors"
          :class="
            aiGenerating || aiOpen
              ? 'bg-violet-500/20 text-violet-300'
              : 'text-ui-400 hover:bg-violet-500/15 hover:text-violet-300'
          "
          title="AI 自动配置过滤要求、Python 脚本与 Jev 规则"
          @mousedown.stop
        >
          <LoaderCircle v-if="aiGenerating" :size="11" class="animate-spin-slow" />
          <Sparkles v-else :size="11" />
        </button>
      </a-popover>
    </template>

    <!-- 过滤要求 + 保留上限 + 执行状态 -->
    <div class="nodrag nopan flex min-h-0 flex-1 flex-col gap-1.5" @mousedown.stop>
      <!-- 过滤要求输入框 -->
      <div class="shrink-0" @wheel.stop>
        <a-textarea
          v-model:value="filterPrompt"
          :auto-size="{ minRows: 3, maxRows: 6 }"
          size="small"
          placeholder="输入过滤要求（顶部可连入 Python 脚本与 Jev 判断工具，ReAct 将自主编排筛选）"
        />
      </div>

      <!-- 保留数量上限 -->
      <div class="flex shrink-0 items-center justify-between px-0.5 text-[10.5px] text-ui-400">
        <span>最多保留（0 不限）</span>
        <a-input-number
          v-model:value="maxKeep"
          :min="0"
          :max="500"
          size="small"
          :style="{ width: '64px' }"
          class="mono"
        />
      </div>

      <!-- ReAct 执行中实时日志（高度随组件拉伸） -->
      <div
        v-if="runningTrace"
        class="mono min-h-[72px] flex-1 select-text overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--overlay-faint)] p-2 text-[10px] leading-relaxed text-ui-300"
        :class="data.height ? '' : 'max-h-[120px]'"
        @wheel.stop
      >
        {{ runningTrace }}
      </div>

      <!-- 过滤结果统计与消息区（高度随组件拉伸） -->
      <div
        v-else-if="lastResult"
        class="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden rounded-lg px-2.5 py-1.5 text-[10.5px]"
        :class="[
          lastResult.passedCount > 0 ? 'bg-success/10' : 'bg-[var(--overlay-faint)]',
          data.height ? 'min-h-[68px]' : '',
        ]"
        @wheel.stop
      >
        <div class="flex shrink-0 items-center justify-between gap-2">
          <span
            class="font-medium"
            :class="lastResult.passedCount > 0 ? 'text-success' : 'text-ui-300'"
          >
            通过 {{ lastResult.passedCount }} / {{ lastResult.total }}
          </span>
          <span class="mono text-ui-400">淘汰 {{ lastResult.rejectedCount }}</span>
        </div>
        <div
          v-if="lastResult.summary"
          class="min-h-0 flex-1 select-text overflow-y-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-ui-300"
          :class="data.height ? '' : 'max-h-[72px]'"
        >
          {{ lastResult.summary }}
        </div>
      </div>

      <!-- 执行异常消息区（高度随组件拉伸） -->
      <div
        v-else-if="data.error"
        class="min-h-[56px] flex-1 select-text overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-danger/10 px-2.5 py-1.5 text-[10px] leading-relaxed text-danger"
        :class="data.height ? '' : 'max-h-[100px]'"
        @wheel.stop
      >
        {{ data.error }}
      </div>
    </div>
  </AgentNodeShell>
</template>
