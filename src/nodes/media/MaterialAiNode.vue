<script setup lang="ts">
import { computed } from 'vue'
import { Monitor } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()

const isExtract = computed(() => props.data.kind === 'material-extract')

const agentModel = computed({
  get: () => String(props.data.widgets.agentModel ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'agentModel', v),
})

const prompt = computed({
  get: () => String(props.data.widgets.prompt ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'prompt', v),
})

const limit = computed({
  get: () => {
    const n = Number(props.data.widgets.limit)
    return Number.isFinite(n) && n >= 1 ? Math.min(50, Math.round(n)) : 10
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(1, Math.min(50, Math.round(n))) : 10
    graph.updateWidget(props.id, 'limit', clamped)
  },
})

const timeoutSec = computed({
  get: () => {
    const n = Number(props.data.widgets.timeoutSec)
    return Number.isFinite(n) && n >= 0 ? Math.min(3600, Math.round(n)) : 180
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(3600, Math.round(n))) : 180
    graph.updateWidget(props.id, 'timeoutSec', clamped)
  },
})

const agentGroups = computed(() => models.groupedModelsFor('text', { cliFirst: true }))
const resultText = computed(() => props.data.outputs?.TEXT || props.data.previewText || '')
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 space-y-2">
        <!-- 执行 AI（支持 mcp__material__* 的本地 CLI） + 超时 -->
        <div class="grid grid-cols-[minmax(0,1fr)_58px] gap-1.5">
          <div>
            <div class="mb-0.5 flex items-center gap-1 text-[9px] text-ui-500">
              <Monitor :size="9.5" />
              <span>执行 AI（调用 mcp__material__*）</span>
            </div>
            <select
              v-model="agentModel"
              class="nodrag nopan field h-[23px] w-full px-1.5 text-[10px] text-ui-200"
              title="选择已注册 material-workbench MCP 的本地 CLI（如 DSH）"
              @mousedown.stop
            >
              <option value="">等待外部 MCP Agent 认领</option>
              <optgroup v-for="g in agentGroups" :key="g.id" :label="g.name">
                <option v-for="m in g.models" :key="m.id" :value="m.id">
                  {{ m.name || m.id }}
                </option>
              </optgroup>
            </select>
          </div>

          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">超时(秒)</div>
            <input
              type="number"
              min="0"
              max="3600"
              step="30"
              :value="timeoutSec"
              class="nodrag nopan field mono h-[23px] w-full px-1 text-center text-[10px] text-ui-200"
              title="执行超时秒数（默认 180，填 0 不限时）"
              @mousedown.stop
              @change="timeoutSec = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
        </div>

        <!-- 提取条数（仅素材提取） -->
        <div v-if="isExtract" class="flex items-center justify-between gap-2">
          <span class="text-[9.5px] text-ui-500">最多返回条数</span>
          <input
            type="number"
            min="1"
            max="50"
            step="1"
            :value="limit"
            class="nodrag nopan field mono h-[22px] w-[60px] px-1 text-center text-[10px] text-ui-200"
            @mousedown.stop
            @change="limit = Number(($event.target as HTMLInputElement).value)"
          />
        </div>

        <!-- 提示词 -->
        <div>
          <div class="mb-0.5 text-[9px] text-ui-500">
            {{ isExtract ? '提取提示词（可结合上游需求）' : '存入提示词 / 归类规则' }}
          </div>
          <textarea
            v-model="prompt"
            rows="3"
            class="nodrag nopan field field-compact !h-auto min-h-[56px] w-full resize-none px-2 py-1 text-[10.5px] leading-[1.45]"
            :placeholder="
              isExtract
                ? '如：找出和上游文案匹配的人物立绘和背景图，优先高评分素材…'
                : '如：把上游生成的图片/链接存入素材库，自动打上主题标签并写简介…'
            "
            spellcheck="false"
            @mousedown.stop
          />
        </div>

        <!-- 执行结果预览 -->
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
