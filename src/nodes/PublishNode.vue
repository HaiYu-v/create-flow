<script setup lang="ts">
import { computed } from 'vue'
import { ExternalLink, Monitor } from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import {
  PUBLISH_PLATFORM_MAP,
  type PublishMode,
  type PublishNodeKind,
} from '@/data/publishPlatforms'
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

const platform = computed(() => PUBLISH_PLATFORM_MAP[props.data.kind as PublishNodeKind])

const agentModel = computed({
  get: () => String(props.data.widgets.agentModel ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'agentModel', v),
})

const publishMode = computed<PublishMode>({
  get: () => {
    const raw = String(props.data.widgets.publishMode ?? 'review')
    return raw === 'draft' || raw === 'publish' ? raw : 'review'
  },
  set: (v: PublishMode) => graph.updateWidget(props.id, 'publishMode', v),
})

const title = computed({
  get: () => String(props.data.widgets.title ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'title', v),
})

const tags = computed({
  get: () => String(props.data.widgets.tags ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'tags', v),
})

const extraPrompt = computed({
  get: () => String(props.data.widgets.extraPrompt ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'extraPrompt', v),
})

const timeoutSec = computed({
  get: () => {
    const n = Number(props.data.widgets.timeoutSec)
    return Number.isFinite(n) && n >= 0 ? Math.min(3600, Math.round(n)) : 600
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(3600, Math.round(n))) : 600
    graph.updateWidget(props.id, 'timeoutSec', clamped)
  },
})

/** Prioritize local-cli providers (with Computer Use capability like dsh/agy/codex) at the top. */
const cliProviders = computed(() =>
  models.providers
    .filter((p) => p.protocol === 'local-cli' && p.models.length > 0)
    .map((p) => ({ id: p.id, name: p.name, models: p.models })),
)

const apiProviders = computed(() =>
  models.providers
    .filter((p) => p.protocol !== 'local-cli')
    .map((p) => ({
      id: p.id,
      name: p.name,
      models: models
        .modelsFor('text')
        .filter((e) => e.provider.id === p.id)
        .map((e) => e.model),
    }))
    .filter((g) => g.models.length > 0),
)

const MODES: Array<{ id: PublishMode; label: string; tip: string }> = [
  { id: 'review', label: '填好待确认', tip: '自动上传并填好信息，停在发布页等你人工点击发布（最安全）' },
  { id: 'draft', label: '存草稿', tip: '自动上传并填好信息后保存为草稿' },
  { id: 'publish', label: '直接发布', tip: '自动完成上传、填写并点击发布' },
]

const receiptText = computed(() => props.data.outputs?.TEXT || props.data.previewText || '')
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 space-y-2">
        <!-- 平台状态条 -->
        <div
          v-if="platform"
          class="flex items-center justify-between gap-2 rounded-lg border border-line bg-ui-950/80 px-2 py-1.5"
        >
          <div class="flex min-w-0 items-center gap-1.5">
            <span
              class="inline-block size-2 shrink-0 rounded-full"
              :style="{ background: platform.accent }"
            />
            <span class="truncate text-[10.5px] font-medium text-ui-100">
              {{ platform.platformName }}
            </span>
          </div>
          <a
            :href="platform.uploadUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="nodrag nopan inline-flex shrink-0 items-center gap-0.5 text-[9.5px] text-ui-400 transition hover:text-accent-hi"
            title="在浏览器打开该平台创作者后台"
            @mousedown.stop
          >
            <span>后台</span>
            <ExternalLink :size="9.5" />
          </a>
        </div>

        <!-- 执行智能体（Computer Use CLI） + 超时 -->
        <div class="grid grid-cols-[minmax(0,1fr)_58px] gap-1.5">
          <div>
            <div class="mb-0.5 flex items-center gap-1 text-[9px] text-ui-500">
              <Monitor :size="9.5" />
              <span>执行智能体（Computer Use）</span>
            </div>
            <select
              v-model="agentModel"
              class="nodrag nopan field h-[23px] w-full px-1.5 text-[10px] text-ui-200"
              title="选择具备桌面操作能力的本地 CLI（如 DSH / AGY / Codex）"
              @mousedown.stop
            >
              <option value="">等待外部 MCP Agent 认领</option>
              <optgroup v-for="g in cliProviders" :key="g.id" :label="`本地 CLI · ${g.name}`">
                <option v-for="m in g.models" :key="m.id" :value="m.id">
                  {{ m.name || m.id }}
                </option>
              </optgroup>
              <optgroup v-for="g in apiProviders" :key="g.id" :label="g.name">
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
              title="桌面操作超时秒数（默认 600，填 0 不限时）"
              @mousedown.stop
              @change="timeoutSec = Number(($event.target as HTMLInputElement).value)"
            />
          </div>
        </div>

        <!-- 发布策略三段切换 -->
        <div>
          <div class="mb-0.5 text-[9px] text-ui-500">发布策略</div>
          <div class="grid grid-cols-3 gap-0.5 rounded-lg bg-ui-950 p-0.5">
            <button
              v-for="m in MODES"
              :key="m.id"
              type="button"
              class="nodrag nopan h-[22px] rounded-md text-[9.5px] transition"
              :class="
                publishMode === m.id
                  ? 'bg-ui-750 font-medium text-ui-100'
                  : 'text-ui-400 hover:text-ui-200'
              "
              :title="m.tip"
              @mousedown.stop
              @click.stop="publishMode = m.id"
            >
              {{ m.label }}
            </button>
          </div>
        </div>

        <!-- 标题 & 话题标签 -->
        <div class="space-y-1.5">
          <input
            v-model="title"
            class="nodrag nopan field h-[24px] w-full px-2 text-[10.5px]"
            placeholder="作品标题（留空则自动从文案提取）"
            spellcheck="false"
            @mousedown.stop
          />
          <input
            v-model="tags"
            class="nodrag nopan field h-[24px] w-full px-2 text-[10.5px]"
            placeholder="话题标签（如 #历史 #纪录片）"
            spellcheck="false"
            @mousedown.stop
          />
          <textarea
            v-model="extraPrompt"
            rows="2"
            class="nodrag nopan field w-full resize-none px-2 py-1 text-[10.5px] leading-snug"
            placeholder="额外发布指令（如：勾选原创、定时发布、挂商品…）"
            spellcheck="false"
            @mousedown.stop
          />
        </div>

        <!-- 发布回执 -->
        <div
          v-if="receiptText"
          class="nodrag nopan max-h-[84px] select-text overflow-y-auto rounded-lg border border-line bg-ui-950/90 px-2 py-1.5 text-[10px] leading-relaxed text-ui-300"
          @mousedown.stop
          @wheel.stop
        >
          {{ receiptText }}
        </div>
      </div>
    </template>
  </BaseNode>
</template>
