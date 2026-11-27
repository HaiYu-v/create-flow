<script setup lang="ts">
import { ref } from 'vue'
import { FolderOpen, LoaderCircle } from '@lucide/vue'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'

const props = withDefaults(
  defineProps<{
    modelValue: string
    placeholder?: string
    title?: string
    dialogTitle?: string
    initialDir?: string
    readonly?: boolean
    disabled?: boolean
    inputClass?: string
    iconSize?: number
  }>(),
  {
    placeholder: '',
    title: '',
    dialogTitle: '选择目录',
    initialDir: '',
    readonly: false,
    disabled: false,
    inputClass: '',
    iconSize: 12,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  change: [value: string]
}>()

const settings = useSettingsStore()
const toast = useToastStore()
const picking = ref(false)

function onUpdate(val: string) {
  emit('update:modelValue', val)
}

function onBlur() {
  emit('change', props.modelValue)
}

async function openFolderPicker() {
  if (props.readonly || props.disabled || picking.value) return
  picking.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/system/pick-directory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        initialDir: props.modelValue.trim() || props.initialDir.trim() || undefined,
        title: props.dialogTitle,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean
      cancelled?: boolean
      path?: string
      error?: string
    }
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || `打开目录选择器失败 (${resp.status})`)
    }
    if (!data.cancelled && data.path) {
      emit('update:modelValue', data.path)
      emit('change', data.path)
    }
  } catch (err) {
    toast.push('error', '无法打开文件管理器', err instanceof Error ? err.message : String(err))
  } finally {
    picking.value = false
  }
}
</script>

<template>
  <div class="group/dir min-w-0" @mousedown.stop>
    <a-input
      :value="modelValue"
      :readonly="readonly"
      :disabled="disabled"
      :placeholder="placeholder"
      :title="title || modelValue || placeholder"
      size="small"
      class="nodrag nopan mono w-full"
      :class="inputClass"
      spellcheck="false"
      @update:value="onUpdate"
      @blur="onBlur"
      @press-enter="onBlur"
    >
      <template v-if="!readonly && !disabled" #suffix>
        <a-tooltip :title="picking ? '等待选择目录…' : '选择目录'">
          <button
            type="button"
            class="nodrag nopan grid size-5 place-items-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
            :class="picking ? 'opacity-100 text-accent-hi' : 'opacity-70 hover:opacity-100'"
            :disabled="picking"
            @mousedown.stop
            @click.stop="openFolderPicker"
          >
            <LoaderCircle v-if="picking" :size="iconSize" class="animate-spin-slow" />
            <FolderOpen v-else :size="iconSize" />
          </button>
        </a-tooltip>
      </template>
    </a-input>
  </div>
</template>
