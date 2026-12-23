<script setup lang="ts">
import { computed } from 'vue'

export interface ComboOption {
  value: string
  label?: string
  hint?: string
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: Array<string | ComboOption>
    placeholder?: string
    menuTitle?: string
    inputClass?: string
    minMenuWidth?: number
    filterable?: boolean
  }>(),
  {
    placeholder: '',
    menuTitle: '',
    inputClass: '',
    minMenuWidth: 168,
    filterable: true,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'select', value: string): void
}>()

const normalizedOptions = computed(() =>
  props.options.map((opt) => {
    const item = typeof opt === 'string' ? { value: opt, label: opt } : opt
    return {
      value: item.value,
      label: item.label || item.value,
      hint: item.hint,
    }
  }),
)

function filterOption(input: string, option: { value?: string; label?: string; hint?: string }) {
  if (!props.filterable) return true
  const q = (input || '').trim().toLowerCase()
  if (!q) return true
  return Boolean(
    (option.value && option.value.toLowerCase().includes(q)) ||
      (option.label && option.label.toLowerCase().includes(q)) ||
      (option.hint && option.hint.toLowerCase().includes(q)),
  )
}

function onUpdate(val: unknown) {
  emit('update:modelValue', String(val ?? ''))
}

function onSelect(val: unknown) {
  const s = String(val ?? '')
  emit('update:modelValue', s)
  emit('select', s)
}
</script>

<template>
  <a-auto-complete
    :value="modelValue"
    :options="normalizedOptions"
    :placeholder="placeholder"
    :filter-option="filterOption"
    :dropdown-match-select-width="false"
    :dropdown-style="{ minWidth: `${minMenuWidth}px` }"
    size="small"
    class="nodrag nopan w-full"
    :class="inputClass"
    @mousedown.stop
    @update:value="onUpdate"
    @select="onSelect"
  >
    <template #option="opt">
      <div class="flex items-center justify-between gap-2 text-[11px]">
        <span class="mono truncate font-medium">{{ opt.label || opt.value }}</span>
        <span v-if="opt.hint" class="shrink-0 text-[9.5px] text-ui-500">{{ opt.hint }}</span>
      </div>
    </template>
  </a-auto-complete>
</template>
