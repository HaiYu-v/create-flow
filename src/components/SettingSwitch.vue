<script setup lang="ts">
defineProps<{ modelValue: boolean; label?: string }>()
const emit = defineEmits<{ (event: 'update:modelValue', value: boolean): void }>()
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="modelValue"
    :aria-label="label"
    class="relative h-[20px] w-[36px] shrink-0 rounded-full transition-colors"
    :class="modelValue ? 'bg-accent' : 'bg-ui-700'"
    @click="emit('update:modelValue', !modelValue)"
  >
    <span
      class="absolute top-[2px] size-4 rounded-full bg-white shadow-sm transition-[left]"
      :class="modelValue ? 'left-[18px]' : 'left-[2px]'"
    />
  </button>
</template>
