<script setup lang="ts">
import { computed, watch } from 'vue'
import { Brain } from '@lucide/vue'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { reasoningLevelLabel } from '@/types/model'

const props = withDefaults(
  defineProps<{
    model: string
    reasoningEffort?: string
    variant?: 'inline' | 'field'
    disabled?: boolean
    placeholder?: string
    allowEmptyLabel?: string
    cliFirst?: boolean
    excludeCli?: boolean
  }>(),
  {
    reasoningEffort: '',
    variant: 'inline',
    disabled: false,
    placeholder: '未配置模型',
    allowEmptyLabel: '',
    cliFirst: false,
    excludeCli: false,
  },
)

const emit = defineEmits<{
  'update:model': [value: string]
  'update:reasoningEffort': [value: string]
}>()

const models = useModelStore()
const settings = useSettingsStore()

const textModelGroups = computed(() =>
  models.groupedModelsFor('text', {
    cliFirst: props.cliFirst,
    excludeCli: props.excludeCli,
  }),
)

const modelSelectOptions = computed(() => {
  const groups = textModelGroups.value.map((group) => ({
    label: group.name,
    options: group.models.map((m) => ({
      label: m.name || m.id,
      value: m.id,
    })),
  }))
  if (props.allowEmptyLabel) {
    return [{ label: props.allowEmptyLabel, value: '' }, ...groups]
  }
  return groups
})

// 同步后端模型目录中的思考强度支持列表（store 内部自动去重缓存）
watch(
  [() => settings.normalizedUrl, () => models.providers.length, () => props.model],
  ([url]) => {
    if (url) void models.syncThinkingCapabilities(url)
  },
  { immediate: true },
)

const thinkingCap = computed(() => models.thinkingLevelsFor(props.model))
const supportedLevels = computed(() => thinkingCap.value.levels)
const showEffortSlider = computed(
  () => thinkingCap.value.supported && supportedLevels.value.length > 1,
)

const LEVEL_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

function findNearestSupportedLevel(target: string, levels: string[]): string {
  if (levels.includes(target)) return target
  const targetIdx = LEVEL_ORDER.indexOf(target)
  if (targetIdx === -1) return thinkingCap.value.defaultLevel || levels[0] || ''
  let best = levels[0] ?? ''
  let bestDist = Infinity
  for (const lvl of levels) {
    const idx = LEVEL_ORDER.indexOf(lvl)
    const dist = idx === -1 ? 99 : Math.abs(idx - targetIdx)
    if (dist < bestDist) {
      bestDist = dist
      best = lvl
    }
  }
  return best
}

// 切换模型后，若当前已选思考强度不在新模型支持范围内，自动适配到最近档位或清空
watch(
  [() => props.model, supportedLevels],
  ([, levels]) => {
    const cur = (props.reasoningEffort ?? '').trim().toLowerCase()
    if (!cur) return
    if (levels.length <= 1) {
      emit('update:reasoningEffort', '')
      return
    }
    if (!levels.includes(cur)) {
      emit('update:reasoningEffort', findNearestSupportedLevel(cur, levels))
    }
  },
)

const activeLevel = computed(() => {
  const levels = supportedLevels.value
  if (levels.length === 0) return ''
  const raw = (props.reasoningEffort ?? '').trim().toLowerCase()
  if (raw && levels.includes(raw)) return raw
  if (raw) return findNearestSupportedLevel(raw, levels)
  const def = thinkingCap.value.defaultLevel
  return def && levels.includes(def) ? def : levels[0]
})

const sliderIndex = computed({
  get: () => {
    const idx = supportedLevels.value.indexOf(activeLevel.value)
    return idx >= 0 ? idx : 0
  },
  set: (idx: number) => {
    const lvl = supportedLevels.value[idx]
    if (lvl !== undefined) {
      emit('update:reasoningEffort', lvl)
    }
  },
})

const activeEffortLabel = computed(() => reasoningLevelLabel(activeLevel.value))
const isThinkingOff = computed(() => activeLevel.value === 'off')

const sliderMarks = computed<Record<number, string>>(() => {
  const marks: Record<number, string> = {}
  supportedLevels.value.forEach((lvl, idx) => {
    marks[idx] = reasoningLevelLabel(lvl)
  })
  return marks
})

function formatSliderTip(idx?: number): string {
  const lvl = typeof idx === 'number' ? supportedLevels.value[idx] : activeLevel.value
  return reasoningLevelLabel(lvl)
}

function onModelChange(val: unknown) {
  emit('update:model', String(val ?? ''))
}
</script>

<template>
  <!-- 模型与横向挡位思考强度选择器 -->
  <div
    class="nodrag nopan flex min-w-0 items-center gap-1"
    :class="variant === 'field' ? 'flex-1' : ''"
    @mousedown.stop
  >
    <!-- 模型选择下拉 -->
    <a-select
      :value="allowEmptyLabel ? model : model || undefined"
      :options="modelSelectOptions"
      size="small"
      show-search
      option-filter-prop="label"
      :bordered="variant === 'field'"
      :disabled="disabled"
      :popup-match-select-width="false"
      :placeholder="placeholder"
      :class="
        variant === 'inline'
          ? 'min-w-0 max-w-[144px] flex-1 rounded-full bg-[var(--overlay-soft)] transition hover:bg-[var(--overlay-hover)] [&_.ant-select-selector]:px-2 [&_.ant-select-selection-item]:text-[10px] [&_.ant-select-selection-placeholder]:text-[10px]'
          : 'min-w-0 flex-1 max-w-[var(--node-select-max,100%)]'
      "
      @update:value="onModelChange"
    />

    <!-- 思考强度触发按钮 + 点击弹出横向挡位滑动条浮窗 -->
    <a-popover
      v-if="showEffortSlider"
      trigger="click"
      :placement="variant === 'inline' ? 'topRight' : 'bottomRight'"
      :arrow="false"
    >
      <template #content>
        <div class="nodrag nopan w-[228px] px-1 py-0.5" @mousedown.stop @click.stop>
          <div class="mb-1.5 flex items-center justify-between text-[11px]">
            <span class="flex items-center gap-1 font-medium text-ui-200">
              <Brain :size="12" class="text-accent-hi" />
              <span>思考强度</span>
            </span>
            <span
              class="rounded-full px-1.5 py-[1px] text-[10px] font-medium"
              :class="isThinkingOff ? 'bg-[var(--overlay-soft)] text-ui-400' : 'bg-accent/15 text-accent-hi'"
            >
              {{ activeEffortLabel }}
            </span>
          </div>
          <div class="px-1.5 pb-1">
            <a-slider
              :value="sliderIndex"
              :min="0"
              :max="Math.max(1, supportedLevels.length - 1)"
              :step="1"
              :marks="sliderMarks"
              dots
              :disabled="disabled"
              :tip-formatter="formatSliderTip"
              class="m-0 mb-4 [&_.ant-slider-mark-text]:text-[10px]"
              @update:value="(v: number | [number, number]) => { if (typeof v === 'number') sliderIndex = v }"
            />
          </div>
        </div>
      </template>

      <button
        type="button"
        class="flex shrink-0 items-center justify-center gap-1 px-2 text-[10px] transition disabled:opacity-45"
        :class="[
          variant === 'inline' ? 'h-[24px] rounded-full' : 'h-[24px] rounded-md',
          isThinkingOff
            ? 'bg-[var(--overlay-soft)] text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
            : 'bg-accent/15 text-accent-hi hover:bg-accent/25',
        ]"
        :disabled="disabled"
        :title="`思考强度：${activeEffortLabel}（点击调节）`"
        @click.stop
      >
        <Brain :size="11" class="shrink-0" />
        <span class="leading-none">{{ activeEffortLabel }}</span>
      </button>
    </a-popover>

    <!-- 当前模型不支持思考强度时的状态提示 -->
    <div
      v-else-if="model"
      class="flex shrink-0 items-center justify-center gap-1 bg-[var(--overlay-soft)] px-2 text-[9.5px] text-ui-500"
      :class="variant === 'inline' ? 'h-[24px] rounded-full' : 'h-[24px] rounded-md'"
      title="当前所选模型不支持调节思考强度"
    >
      <Brain :size="11" class="shrink-0 opacity-60" />
      <span class="leading-none">不支持</span>
    </div>
  </div>
</template>
