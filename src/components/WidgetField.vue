<script setup lang="ts">
import { computed } from 'vue'
import { Dices, ImagePlus, X } from '@lucide/vue'
import SettingSwitch from './SettingSwitch.vue'
import DirectoryInput from './DirectoryInput.vue'
import { useModelStore } from '@/stores/useModelStore'
import { randomSeed } from '@/utils/format'
import type { WidgetDef, WidgetValue } from '@/types/graph'

const props = defineProps<{
  widget: WidgetDef
  value: WidgetValue
}>()

const emit = defineEmits<{ (event: 'update', value: WidgetValue): void }>()

const models = useModelStore()

const numeric = computed(() => Number(props.value) || 0)

/** Grouped options for a model picker: CLI sessions grouped by CLI tool, API models grouped by provider. */
const modelGroups = computed(() => models.groupedModelsFor(props.widget.modelKind ?? 'text'))

const selectModelOptions = computed(() =>
  modelGroups.value.map((group) => ({
    label: group.name,
    options: group.models.map((m) => ({
      label: m.name || m.id,
      value: m.id,
    })),
  })),
)

const simpleSelectOptions = computed(() =>
  (props.widget.options ?? []).map((opt) => ({ label: opt, value: opt })),
)

function update(value: WidgetValue) {
  emit('update', value)
}

function onNumberVal(val: number | string | null) {
  const parsed = props.widget.kind === 'seed' ? Number.parseInt(String(val ?? ''), 10) : Number(val)
  update(Number.isFinite(parsed) ? parsed : numeric.value)
}

function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => update(String(reader.result ?? ''))
  reader.readAsDataURL(file)
  input.value = ''
}
</script>

<template>
  <!-- toggle (inline label + switch) -->
  <div v-if="widget.kind === 'toggle'" class="flex items-center justify-between gap-2 py-0.5">
    <label class="text-[11px] text-ui-300">{{ widget.label }}</label>
    <SettingSwitch
      :model-value="Boolean(value)"
      :label="widget.label"
      @update:model-value="update($event)"
    />
  </div>

  <div v-else class="space-y-1.5" @mousedown.stop>
    <div class="flex items-center justify-between gap-2">
      <label class="text-[11px] font-medium text-ui-300">{{ widget.label }}</label>
      <span v-if="widget.kind === 'slider'" class="mono text-[10.5px] text-ui-200">
        {{ numeric }}
      </span>
    </div>

    <!-- slider + precise input -->
    <div v-if="widget.kind === 'slider'" class="flex items-center gap-2">
      <a-slider
        class="nodrag nopan flex-1"
        :min="widget.min ?? 0"
        :max="widget.max ?? 100"
        :step="widget.step ?? 1"
        :value="numeric"
        @update:value="(v: number | [number, number]) => update(Array.isArray(v) ? v[0] : v)"
      />
      <a-input-number
        size="small"
        class="nodrag nopan mono w-[66px] shrink-0"
        :min="widget.min"
        :max="widget.max"
        :step="widget.step"
        :value="numeric"
        @update:value="onNumberVal"
      />
    </div>

    <!-- seed -->
    <div v-else-if="widget.kind === 'seed'" class="flex items-center gap-1.5">
      <a-input-number
        size="small"
        class="nodrag nopan mono flex-1"
        :value="numeric"
        @update:value="onNumberVal"
      />
      <a-tooltip title="随机种子">
        <a-button size="small" class="nodrag nopan size-6 p-0" @click="update(randomSeed())">
          <Dices :size="12" />
        </a-button>
      </a-tooltip>
    </div>

    <!-- model picker -->
    <a-select
      v-else-if="widget.kind === 'model'"
      size="small"
      class="nodrag nopan w-full"
      show-search
      option-filter-prop="label"
      :popup-match-select-width="false"
      placeholder="未配置模型"
      :value="String(value ?? '') || undefined"
      :options="selectModelOptions"
      @update:value="(v: unknown) => update(String(v ?? ''))"
    />

    <!-- select -->
    <a-select
      v-else-if="widget.kind === 'select'"
      size="small"
      class="nodrag nopan w-full"
      :show-search="simpleSelectOptions.length > 5"
      option-filter-prop="label"
      :popup-match-select-width="false"
      :value="String(value ?? '')"
      :options="simpleSelectOptions"
      @update:value="(v: unknown) => update(String(v ?? ''))"
    />

    <!-- file picker -->
    <div v-else-if="widget.kind === 'file'" class="space-y-1.5">
      <div class="flex items-center gap-1.5">
        <label
          class="btn h-[28px] flex-1 cursor-pointer justify-start overflow-hidden text-[11px]"
        >
          <ImagePlus :size="12" class="shrink-0" />
          <span class="truncate">{{ value ? '更换图片' : '选择图片' }}</span>
          <input type="file" accept="image/*" class="hidden" @change="onFile" />
        </label>
        <a-button
          v-if="value"
          size="small"
          class="size-7 p-0"
          title="移除图片"
          @click="update('')"
        >
          <X :size="12" />
        </a-button>
      </div>
      <div v-if="value" class="overflow-hidden rounded-lg bg-[var(--overlay-faint)]">
        <img :src="String(value)" alt="已选图片" class="h-[76px] w-full object-cover" />
      </div>
    </div>

    <!-- textarea -->
    <a-textarea
      v-else-if="widget.kind === 'textarea'"
      class="nodrag nopan w-full text-[11.5px]"
      :auto-size="{ minRows: widget.rows ?? 3, maxRows: Math.max((widget.rows ?? 3) + 4, 8) }"
      :placeholder="widget.placeholder"
      :value="String(value ?? '')"
      spellcheck="false"
      @update:value="(v: string) => update(v)"
    />

    <!-- directory picker for directory widgets -->
    <DirectoryInput
      v-else-if="widget.kind === 'directory' || (widget.kind === 'text' && (widget.key === 'directory' || widget.key === 'scriptsDir'))"
      :model-value="String(value ?? '')"
      :placeholder="widget.placeholder"
      :dialog-title="`选择${widget.label}`"
      @update:model-value="update($event)"
    />

    <!-- number -->
    <a-input-number
      v-else-if="widget.kind === 'number'"
      size="small"
      class="nodrag nopan mono w-full"
      :min="widget.min"
      :max="widget.max"
      :step="widget.step"
      :placeholder="widget.placeholder"
      :value="numeric"
      @update:value="onNumberVal"
    />

    <!-- text -->
    <a-input
      v-else
      size="small"
      class="nodrag nopan w-full text-[11.5px]"
      allow-clear
      :placeholder="widget.placeholder"
      :value="String(value ?? '')"
      spellcheck="false"
      @update:value="(v: string) => update(v)"
    />

    <p v-if="widget.hint" class="text-[9px] leading-relaxed text-ui-500">{{ widget.hint }}</p>
  </div>
</template>
