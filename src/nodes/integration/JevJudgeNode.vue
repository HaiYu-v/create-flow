<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import { ChevronDown, ChevronRight, KeyRound, Plus, Settings2, Trash2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

type JevMode = 'noul' | 'choice' | 'score'

interface ChoiceOption {
  key: string
  description: string
}

interface JevResultPreview {
  mode: JevMode
  winner: string
  label?: string
  passed?: boolean
  probability?: number
  threshold?: number
  confidence?: number
  probabilities?: Record<string, number>
}

interface BranchPort {
  id: string
  label: string
  key: string
  color: string
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const credentials = useCredentialStore()
const { updateNodeInternals } = useVueFlow()

const MODE_OPTIONS = [
  { label: '是非', value: 'noul' },
  { label: '单选', value: 'choice' },
  { label: '打分', value: 'score' },
]

const apiExpanded = ref(false)
const newLevelText = ref('')

onMounted(() => {
  if (!credentials.loaded) void credentials.refresh()
  if (!apiKey.value && !hasEnvCredential.value) {
    apiExpanded.value = true
  }
})

const mode = computed<JevMode>({
  get: () => {
    const raw = String(props.data.widgets?.mode ?? 'noul')
    return raw === 'choice' || raw === 'score' ? raw : 'noul'
  },
  set: (val) => graph.updateWidget(props.id, 'mode', val),
})

const endpoint = computed({
  get: () => String(props.data.widgets?.endpoint ?? 'https://api.typesafe.ai/v1/systemone'),
  set: (val: string) => graph.updateWidget(props.id, 'endpoint', val),
})

const apiKey = computed({
  get: () => String(props.data.widgets?.apiKey ?? ''),
  set: (val: string) => graph.updateWidget(props.id, 'apiKey', val),
})

const model = computed({
  get: () => String(props.data.widgets?.model ?? 'jev-latest'),
  set: (val: string) => graph.updateWidget(props.id, 'model', val),
})

const instructions = computed({
  get: () => String(props.data.widgets?.instructions ?? ''),
  set: (val: string) => graph.updateWidget(props.id, 'instructions', val),
})

const threshold = computed({
  get: () => {
    const n = Number(props.data.widgets?.threshold ?? 0.5)
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.5
  },
  set: (val: number) => graph.updateWidget(props.id, 'threshold', Math.max(0, Math.min(1, val))),
})

const savedCredKeys = computed(() =>
  Object.keys(credentials.previews).sort((a, b) => a.localeCompare(b)),
)

const hasEnvCredential = computed(
  () => Boolean(credentials.previews.TYPESAFE_API_KEY || credentials.previews.JEV_API_KEY),
)

const hasApiKey = computed(() => Boolean(apiKey.value.trim()) || hasEnvCredential.value)

const choiceOptions = computed<ChoiceOption[]>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.criteriaJson ?? '[]')) as unknown
    if (Array.isArray(parsed)) {
      return parsed.map((item) => ({
        key: String((item as { key?: unknown })?.key ?? ''),
        description: String((item as { description?: unknown })?.description ?? ''),
      }))
    }
  } catch {
    /* ignore */
  }
  return [
    { key: 'yes', description: '符合条件' },
    { key: 'no', description: '不符合条件' },
  ]
})

function saveChoiceOptions(list: ChoiceOption[]) {
  graph.updateWidget(props.id, 'criteriaJson', JSON.stringify(list))
}

function updateChoice(idx: number, field: 'key' | 'description', val: string) {
  const next = choiceOptions.value.map((item, i) => (i === idx ? { ...item, [field]: val } : item))
  saveChoiceOptions(next)
}

function addChoice() {
  const nextIdx = choiceOptions.value.length + 1
  saveChoiceOptions([...choiceOptions.value, { key: `option_${nextIdx}`, description: '' }])
}

function removeChoice(idx: number) {
  if (choiceOptions.value.length <= 2) return
  saveChoiceOptions(choiceOptions.value.filter((_, i) => i !== idx))
}

const scoreLevels = computed<string[]>(() => {
  try {
    const parsed = JSON.parse(String(props.data.widgets?.levelsJson ?? '[]')) as unknown
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item ?? '').trim()).filter(Boolean)
    }
  } catch {
    /* ignore */
  }
  return ['low', 'medium', 'high']
})

function saveScoreLevels(list: string[]) {
  graph.updateWidget(props.id, 'levelsJson', JSON.stringify(list))
}

function addScoreLevel() {
  const lvl = newLevelText.value.trim()
  if (!lvl || scoreLevels.value.includes(lvl)) {
    newLevelText.value = ''
    return
  }
  saveScoreLevels([...scoreLevels.value, lvl])
  newLevelText.value = ''
}

function removeScoreLevel(idx: number) {
  if (scoreLevels.value.length <= 2) return
  saveScoreLevels(scoreLevels.value.filter((_, i) => i !== idx))
}

function applyCredentialRef(refName: string) {
  if (!refName) return
  apiKey.value = `{{${refName}}}`
}

const branchPorts = computed<BranchPort[]>(() => {
  if (mode.value === 'noul') {
    return [
      { id: 'jev-branch-pass', label: '通过', key: 'pass', color: '#4ed17e' },
      { id: 'jev-branch-fail', label: '未通过', key: 'fail', color: '#f87171' },
    ]
  }
  if (mode.value === 'choice') {
    const seen = new Set<string>()
    return choiceOptions.value
      .map((opt) => opt.key.trim())
      .filter((k) => {
        if (!k || seen.has(k)) return false
        seen.add(k)
        return true
      })
      .map((k) => ({ id: `jev-branch-${k}`, label: k, key: k, color: '#4d93f8' }))
  }
  return scoreLevels.value.map((lvl) => ({
    id: `jev-branch-${lvl}`,
    label: lvl,
    key: lvl,
    color: '#a78bfa',
  }))
})

watch(
  () => branchPorts.value.map((p) => p.id).join('|'),
  () => {
    nextTick(() => updateNodeInternals([props.id]))
  },
  { immediate: true },
)

const lastResult = computed<JevResultPreview | null>(() => {
  const raw = props.data.outputs?.JSON ?? props.data.previewText ?? ''
  if (!raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as Partial<JevResultPreview>
    if (parsed && typeof parsed === 'object' && parsed.winner) {
      return parsed as JevResultPreview
    }
  } catch {
    /* ignore */
  }
  return null
})

function isBranchHit(branchKey: string): boolean {
  return lastResult.value?.winner === branchKey
}

const scorePercent = computed<number | null>(() => {
  const r = lastResult.value
  if (!r) return null
  if (typeof r.probability === 'number') return Math.round(r.probability * 100)
  if (typeof r.confidence === 'number') return Math.round(r.confidence * 100)
  return null
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 动态路由分支输出口 -->
    <template #ports-right>
      <div
        v-for="port in branchPorts"
        :key="port.id"
        class="relative flex h-[15px] items-center"
      >
        <span
          class="text-[10px] leading-none transition-colors"
          :class="isBranchHit(port.key) ? 'font-medium text-success' : 'text-ui-400'"
        >
          {{ port.label }}
        </span>
        <Handle
          type="source"
          :position="Position.Right"
          :id="port.id"
          :style="{ '--handle-color': port.color, right: '-11px' }"
        />
      </div>
    </template>

    <!-- 节点主体配置区 -->
    <template #widgets>
      <div class="nodrag nopan mt-1.5 flex flex-col gap-2" @mousedown.stop>
        <!-- 判断模式切换 -->
        <a-segmented
          v-model:value="mode"
          :options="MODE_OPTIONS"
          size="small"
          block
        />

        <!-- 判断问题 -->
        <a-textarea
          v-model:value="instructions"
          :auto-size="{ minRows: 2, maxRows: 4 }"
          size="small"
          placeholder="输入判断问题，例如：这条内容是否需要人工处理？"
        />

        <!-- 是非模式：通过阈值 -->
        <div
          v-if="mode === 'noul'"
          class="flex items-center gap-2 rounded-lg bg-[var(--overlay-faint)] px-2 py-1"
        >
          <span class="shrink-0 text-[10.5px] text-ui-400">通过阈值</span>
          <a-slider
            v-model:value="threshold"
            :min="0"
            :max="1"
            :step="0.05"
            class="my-0 flex-1"
          />
          <span class="mono w-9 shrink-0 text-right text-[10.5px] text-ui-200">
            {{ Math.round(threshold * 100) }}%
          </span>
        </div>

        <!-- 单选模式：选项列表 -->
        <div v-else-if="mode === 'choice'" class="flex flex-col gap-1">
          <div
            v-for="(opt, idx) in choiceOptions"
            :key="idx"
            class="flex items-center gap-1"
          >
            <a-input
              :value="opt.key"
              size="small"
              class="w-24 shrink-0"
              placeholder="分支名"
              @update:value="(v: string) => updateChoice(idx, 'key', v)"
            />
            <a-input
              :value="opt.description"
              size="small"
              class="min-w-0 flex-1"
              placeholder="判定说明"
              @update:value="(v: string) => updateChoice(idx, 'description', v)"
            />
            <button
              type="button"
              class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-danger disabled:pointer-events-none disabled:opacity-30"
              :disabled="choiceOptions.length <= 2"
              title="删除选项"
              @click="removeChoice(idx)"
            >
              <Trash2 :size="11" />
            </button>
          </div>
          <button
            type="button"
            class="flex h-6 items-center justify-center gap-1 rounded-md bg-[var(--overlay-faint)] text-[10.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            @click="addChoice"
          >
            <Plus :size="11" />
            <span>添加选项</span>
          </button>
        </div>

        <!-- 打分模式：有序等级 -->
        <div v-else class="flex flex-col gap-1.5">
          <div class="flex flex-wrap items-center gap-1">
            <a-tag
              v-for="(lvl, idx) in scoreLevels"
              :key="lvl"
              :closable="scoreLevels.length > 2"
              class="m-0 rounded-md"
              @close="removeScoreLevel(idx)"
            >
              {{ lvl }}
            </a-tag>
          </div>
          <div class="flex items-center gap-1">
            <a-input
              v-model:value="newLevelText"
              size="small"
              class="min-w-0 flex-1"
              placeholder="输入等级名称（低 → 高），回车添加"
              @press-enter="addScoreLevel"
            />
            <button
              type="button"
              class="flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--overlay-faint)] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              title="添加等级"
              @click="addScoreLevel"
            >
              <Plus :size="12" />
            </button>
          </div>
        </div>

        <!-- API 配置折叠区 -->
        <div class="rounded-lg bg-[var(--overlay-faint)] px-2 py-1">
          <button
            type="button"
            class="flex w-full items-center justify-between text-[10.5px] text-ui-300 transition hover:text-ui-100"
            @click="apiExpanded = !apiExpanded"
          >
            <span class="flex items-center gap-1.5">
              <span class="flex items-center justify-center">
                <Settings2 :size="11" />
              </span>
              <span>Jev API 配置</span>
              <span
                class="size-1.5 rounded-full"
                :class="hasApiKey ? 'bg-success' : 'bg-warn'"
                :title="hasApiKey ? '已配置密钥' : '未配置 API Key'"
              />
            </span>
            <span class="flex items-center justify-center text-ui-500">
              <ChevronDown v-if="apiExpanded" :size="12" />
              <ChevronRight v-else :size="12" />
            </span>
          </button>

          <div v-if="apiExpanded" class="mt-1.5 flex flex-col gap-1.5">
            <a-input
              v-model:value="endpoint"
              size="small"
              placeholder="https://api.typesafe.ai/v1/systemone"
            />
            <div class="flex items-center gap-1">
              <a-input-password
                v-model:value="apiKey"
                size="small"
                class="min-w-0 flex-1"
                placeholder="jv_live_... 或 {{TYPESAFE_API_KEY}}"
              />
              <a-select
                v-if="savedCredKeys.length > 0"
                size="small"
                class="w-24 shrink-0"
                :value="undefined"
                placeholder="选密钥"
                :options="savedCredKeys.map((k) => ({ label: k, value: k }))"
                @change="(v: unknown) => applyCredentialRef(String(v ?? ''))"
              >
                <template #suffixIcon>
                  <span class="flex items-center justify-center">
                    <KeyRound :size="10" />
                  </span>
                </template>
              </a-select>
            </div>
            <a-input
              v-model:value="model"
              size="small"
              placeholder="模型，默认 jev-latest"
            />
          </div>
        </div>

        <!-- 最近判断结果 -->
        <div
          v-if="lastResult"
          class="flex items-center justify-between gap-2 rounded-lg bg-success/10 px-2 py-1 text-[10.5px]"
        >
          <span class="truncate font-medium text-success">
            {{ lastResult.label ?? lastResult.winner }}
          </span>
          <span v-if="scorePercent !== null" class="mono shrink-0 text-ui-300">
            {{ scorePercent }}%
          </span>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
