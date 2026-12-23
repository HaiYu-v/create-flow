<script setup lang="ts">
import { Plus, Trash2 } from '@lucide/vue'
import type { FormFieldDef } from '@/types/formTool'

const props = withDefaults(
  defineProps<{
    modelValue: FormFieldDef[]
    emptyText?: string
  }>(),
  {
    emptyText: '暂无字段，点击下方添加',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: FormFieldDef[]]
}>()

function addField() {
  emit('update:modelValue', [
    ...props.modelValue,
    { key: '', description: '', required: true },
  ])
}

function updateField<K extends keyof FormFieldDef>(index: number, prop: K, val: FormFieldDef[K]) {
  const next = props.modelValue.map((item, i) => (i === index ? { ...item, [prop]: val } : item))
  emit('update:modelValue', next)
}

function updateFieldOptions(index: number, val: unknown) {
  const list = Array.isArray(val)
    ? val.map((v) => String(v).trim()).filter(Boolean)
    : []
  updateField(index, 'options', list.length > 0 ? Array.from(new Set(list)) : undefined)
}

function removeField(index: number) {
  emit(
    'update:modelValue',
    props.modelValue.filter((_, i) => i !== index),
  )
}
</script>

<template>
  <!-- 通用表单字段编辑列表：字段名 / 字段描述 / 必填或可选 / 删除 -->
  <div class="nodrag nopan flex flex-col gap-1.5" @mousedown.stop @wheel.stop>
    <div v-if="modelValue.length === 0" class="py-2 text-center text-[10.5px] text-ui-500">
      {{ emptyText }}
    </div>

    <div v-else class="flex max-h-[210px] flex-col gap-1.5 overflow-y-auto pr-0.5">
      <div
        v-for="(field, idx) in modelValue"
        :key="idx"
        class="flex flex-col gap-1 rounded-lg bg-ui-900/80 p-1.5"
      >
        <div class="flex items-center gap-1">
          <!-- 字段名 -->
          <a-input
            size="small"
            class="min-w-0 flex-1"
            :value="field.key"
            placeholder="字段名"
            spellcheck="false"
            @update:value="(v: string) => updateField(idx, 'key', v)"
          />
          <!-- 必填 / 可选切换 -->
          <button
            type="button"
            class="flex h-6 shrink-0 items-center justify-center rounded-md px-1.5 text-[10px] transition"
            :class="
              field.required
                ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
            "
            :title="field.required ? '当前必填，点击设为可选' : '当前可选，点击设为必填'"
            @click.stop="updateField(idx, 'required', !field.required)"
          >
            {{ field.required ? '必填' : '可选' }}
          </button>
          <!-- 删除字段 -->
          <button
            type="button"
            class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-500 transition hover:bg-rose-500/15 hover:text-rose-300"
            title="删除字段"
            @click.stop="removeField(idx)"
          >
            <Trash2 :size="11.5" />
          </button>
        </div>
        <!-- 字段描述 -->
        <a-input
          size="small"
          :value="field.description"
          placeholder="字段描述"
          spellcheck="false"
          @update:value="(v: string) => updateField(idx, 'description', v)"
        />
        <!-- 选项列表（留空为自由填写，填写后 AI 仅能从中选一项） -->
        <a-select
          mode="tags"
          size="small"
          class="w-full"
          :open="false"
          :token-separators="[',', '，']"
          :value="field.options ?? []"
          placeholder="选项（回车/逗号添加，留空不限）"
          @update:value="(v: unknown) => updateFieldOptions(idx, v)"
        />
      </div>
    </div>

    <!-- 添加字段按钮 -->
    <a-button
      size="small"
      type="dashed"
      class="flex items-center justify-center gap-1 text-[10.5px]"
      @click.stop="addField"
    >
      <template #icon>
        <span class="flex items-center justify-center">
          <Plus :size="11.5" />
        </span>
      </template>
      添加字段
    </a-button>
  </div>
</template>
