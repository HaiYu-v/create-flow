<script setup lang="ts">
defineProps<{ modelValue: boolean; label?: string }>()
const emit = defineEmits<{ (event: 'update:modelValue', value: boolean): void }>()
</script>

<template>
  <a-switch
    size="small"
    :checked="modelValue"
    :aria-label="label"
    @update:checked="(val: boolean | string | number) => emit('update:modelValue', Boolean(val))"
  />
</template>
