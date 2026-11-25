<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Copy, Globe } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useToastStore } from '@/stores/useToastStore'
import { exposedInputKeysOfNode } from '@/utils/multiInputHelper'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const toast = useToastStore()

const textModelGroups = computed(() => models.groupedModelsFor('text'))

const model = computed({
  get: () => String(props.data.widgets.model ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'model', v),
})

watch(
  textModelGroups,
  (groups) => {
    if (!model.value) {
      // Prefer API models first since ego-agent uses built-in ReAct + ego-browser directly
      const apiGroup = groups.find((g) => g.id !== 'local-cli' && g.models.length > 0)
      const first = apiGroup?.models[0]?.id ?? groups[0]?.models[0]?.id
      if (first) model.value = first
    }
  },
  { immediate: true },
)

const startUrl = computed({
  get: () => String(props.data.widgets.startUrl ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'startUrl', v),
})

const prompt = computed({
  get: () => String(props.data.widgets.prompt ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'prompt', v),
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

const timeoutSec = computed({
  get: () => {
    const n = Number(props.data.widgets.timeoutSec)
    return Number.isFinite(n) && n >= 10 ? Math.min(300, Math.round(n)) : 60
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(10, Math.min(300, Math.round(n))) : 60
    graph.updateWidget(props.id, 'timeoutSec', clamped)
  },
})

const upstreamNames = computed(() => {
  const names: string[] = []
  const seen = new Set<string>()
  for (const edge of graph.edges) {
    if (edge.target !== props.id) continue
    const source = graph.nodes.find((n) => n.id === edge.source)
    if (!source) continue
    for (const key of exposedInputKeysOfNode(source)) {
      if (!seen.has(key)) {
        seen.add(key)
        names.push(key)
      }
    }
  }
  return names
})

const previewText = computed(
  () => props.data.previewText ?? props.data.outputs?.TEXT ?? props.data.outputs?.OUT ?? '',
)

const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

async function copyVarToken(name: string) {
  const token = `{{${name}}}`
  try {
    await navigator.clipboard.writeText(token)
    toast.push('info', `已复制 ${token}`, '可在起始网址或任务指令中粘贴引用')
  } catch {
    /* ignore */
  }
}

async function copyOutput() {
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
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 已连入的上游输入变量 -->
        <div
          v-if="upstreamNames.length > 0"
          class="flex shrink-0 flex-wrap items-center gap-1"
        >
          <span class="text-[9px] text-ui-500">输入变量:</span>
          <button
            v-for="name in upstreamNames"
            :key="name"
            type="button"
            class="nodrag nopan mono rounded bg-accent/14 px-1.5 py-[1px] text-[9px] text-accent-hi transition hover:bg-accent/25"
            :title="`点击复制 {{${name}}}`"
            @mousedown.stop
            @click.stop="copyVarToken(name)"
          >
            {{ `\{\{${name}\}\}` }}
          </button>
        </div>

        <!-- 模型 + 最大步数 + 单步超时 -->
        <div class="grid shrink-0 grid-cols-[minmax(0,1fr)_52px_52px] gap-1">
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">执行模型（内置 ReAct）</div>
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
            <div class="mb-0.5 text-[9px] text-ui-500">最大步数</div>
            <input
              type="number"
              min="2"
              max="50"
              step="1"
              :value="maxSteps"
              class="nodrag nopan field mono h-[24px] w-full px-1 text-center text-[10px]"
              @mousedown.stop
              @change="maxSteps = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">超时(秒)</div>
            <input
              type="number"
              min="10"
              max="300"
              step="10"
              :value="timeoutSec"
              class="nodrag nopan field mono h-[24px] w-full px-1 text-center text-[10px]"
              @mousedown.stop
              @change="timeoutSec = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
        </div>

        <!-- 可选起始网址 -->
        <div class="shrink-0">
          <div class="mb-0.5 flex items-center gap-1 text-[9px] text-ui-500">
            <Globe :size="9" />
            <span>起始网址（可选，支持 &#123;&#123;变量&#125;&#125;）</span>
          </div>
          <input
            v-model="startUrl"
            class="nodrag nopan field mono h-[24px] w-full px-2 text-[10px]"
            placeholder="https://www.xiaohongshu.com/..."
            spellcheck="false"
            @mousedown.stop
          />
        </div>

        <!-- 浏览器任务指令 -->
        <div class="shrink-0">
          <div class="mb-0.5 text-[9px] text-ui-500">浏览器任务指令（直接操控本机 Ego 已登录环境）</div>
          <textarea
            v-model="prompt"
            rows="4"
            class="nodrag nopan field field-compact !h-auto min-h-[76px] w-full resize-y px-2 py-1.5 text-[10.5px] leading-[1.45]"
            placeholder="例如：打开小红书搜索「{{关键词}}」，提取前 10 条笔记的标题、作者、点赞数和链接，以 JSON 数组返回…"
            spellcheck="false"
            @mousedown.stop
            @wheel.stop
          />
        </div>

        <!-- 执行日志 / 结果预览 -->
        <div
          v-if="previewText"
          class="nodrag nopan flex flex-col overflow-hidden rounded-lg border border-line bg-ui-950/95"
          :class="data.height ? 'min-h-[100px] flex-1' : 'max-h-[200px] min-h-[72px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div class="flex shrink-0 items-center justify-between border-b border-line bg-ui-900/70 px-2 py-1 text-[9px] text-ui-400">
            <span class="mono">ego-browser · 输出</span>
            <button
              type="button"
              class="grid size-4 place-items-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              :title="copied ? '已复制' : '复制输出'"
              @click.stop="copyOutput"
            >
              <Check v-if="copied" :size="9.5" class="text-emerald-400" />
              <Copy v-else :size="9.5" />
            </button>
          </div>
          <div class="min-h-0 flex-1 select-text overflow-auto px-2 py-1.5">
            <pre class="mono m-0 whitespace-pre-wrap break-all text-[9.5px] leading-relaxed text-ui-200">{{ previewText }}</pre>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
