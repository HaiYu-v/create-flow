<script setup lang="ts">
import { computed } from 'vue'
import { Brain, Check } from '@lucide/vue'
import { useModelStore } from '@/stores/useModelStore'
import { DEFAULT_REASONING_LEVELS, reasoningLevelLabel } from '@/types/model'

const props = withDefaults(
  defineProps<{
    model: string
    reasoningEffort?: string
    variant?: 'inline' | 'field'
    disabled?: boolean
    placeholder?: string
    allowEmptyLabel?: string
    cliFirst?: boolean
  }>(),
  {
    reasoningEffort: '',
    variant: 'inline',
    disabled: false,
    placeholder: '未配置模型',
    allowEmptyLabel: '',
    cliFirst: false,
  },
)

const emit = defineEmits<{
  'update:model': [value: string]
  'update:reasoningEffort': [value: string]
}>()

const models = useModelStore()

const textModelGroups = computed(() =>
  models.groupedModelsFor('text', props.cliFirst ? { cliFirst: true } : undefined),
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

const currentModelEntry = computed(() => {
  if (!props.model) return null
  for (const p of models.providers) {
    const hit = p.models.find((m) => m.id === props.model)
    if (hit) return hit
  }
  return null
})

const effortOptions = computed(() => {
  const custom = currentModelEntry.value?.reasoningEfforts
  const levels =
    custom && custom.length > 0
      ? custom.map((e) => e.level)
      : [...DEFAULT_REASONING_LEVELS]
  return [
    { value: '', label: '自动', hint: '跟随模型默认' },
    ...levels.map((lvl) => ({
      value: lvl,
      label: reasoningLevelLabel(lvl),
      hint: lvl,
    })),
  ]
})

const normalizedEffort = computed(() => (props.reasoningEffort ?? '').trim().toLowerCase())
const currentEffortLabel = computed(() => reasoningLevelLabel(normalizedEffort.value))

const effortToneClass = computed(() => {
  if (normalizedEffort.value === 'off') {
    return 'bg-[var(--overlay-soft)] text-ui-500 hover:bg-[var(--overlay-hover)] hover:text-ui-300'
  }
  if (normalizedEffort.value) {
    return 'bg-accent/15 text-accent-hi hover:bg-accent/25'
  }
  return 'bg-[var(--overlay-soft)] text-ui-300 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
})

function onModelChange(val: unknown) {
  emit('update:model', String(val ?? ''))
}

function onSelectEffort(val: string) {
  emit('update:reasoningEffort', val)
}
</script>

<template>
  <!-- 模型与思考强度组合选择器 -->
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
          ? 'min-w-[76px] max-w-[152px] rounded-full bg-[var(--overlay-soft)] transition hover:bg-[var(--overlay-hover)] [&_.ant-select-selector]:px-2 [&_.ant-select-selection-item]:text-[10px] [&_.ant-select-selection-placeholder]:text-[10px]'
          : 'min-w-0 flex-1 max-w-[var(--node-select-max,100%)]'
      "
      @update:value="onModelChange"
    />

    <!-- 思考强度下拉菜单 -->
    <a-dropdown
      :trigger="['click']"
      :placement="variant === 'inline' ? 'topRight' : 'bottomRight'"
      :disabled="disabled"
    >
      <button
        type="button"
        class="flex shrink-0 items-center justify-center gap-1 px-1.5 text-[10px] transition disabled:opacity-45"
        :class="[
          variant === 'inline' ? 'h-[24px] rounded-full' : 'h-[24px] rounded-md',
          effortToneClass,
        ]"
        :disabled="disabled"
        :title="`思考强度：${currentEffortLabel}`"
        @click.stop
      >
        <Brain :size="11" class="shrink-0" />
        <span class="leading-none">{{ currentEffortLabel }}</span>
      </button>
      <template #overlay>
        <a-menu :selected-keys="[normalizedEffort]">
          <a-menu-item
            v-for="opt in effortOptions"
            :key="opt.value"
            @click="onSelectEffort(opt.value)"
          >
            <div class="flex min-w-[96px] items-center justify-between gap-3 text-[11px]">
              <span class="flex items-center gap-1.5">
                <Check
                  v-if="normalizedEffort === opt.value"
                  :size="11"
                  class="text-accent-hi"
                />
                <span v-else class="inline-block w-[11px]" />
                <span>{{ opt.label }}</span>
              </span>
              <span class="text-[9.5px] text-ui-500">{{ opt.hint }}</span>
            </div>
          </a-menu-item>
        </a-menu>
      </template>
    </a-dropdown>
  </div>
</template>
