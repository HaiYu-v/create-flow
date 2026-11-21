<script setup lang="ts">
import { computed } from 'vue'
import { Dices, ImagePlus, X } from '@lucide/vue'
import SettingSwitch from './SettingSwitch.vue'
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
const fill = computed(() => {
  const { min = 0, max = 1 } = props.widget
  return `${((numeric.value - min) / Math.max(max - min, 0.0001)) * 100}%`
})

/** Grouped options for a model picker: one <optgroup> per provider. */
const modelGroups = computed(() =>
  models.providers
    .map((provider) => ({
      id: provider.id,
      name: provider.name,
      models: models.modelsFor(props.widget.modelKind ?? 'text').filter(
        (entry) => entry.provider.id === provider.id,
      ).map((entry) => entry.model),
    }))
    .filter((group) => group.models.length > 0),
)


function update(value: WidgetValue) {
  emit('update', value)
}

function onNumber(event: Event) {
  const raw = (event.target as HTMLInputElement).value
  const parsed = props.widget.kind === 'seed' ? Number.parseInt(raw, 10) : Number(raw)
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
    <label class="text-[10.5px] text-ui-300">{{ widget.label }}</label>
    <SettingSwitch
      :model-value="Boolean(value)"
      :label="widget.label"
      @update:model-value="update($event)"
    />
  </div>

  <div v-else class="space-y-1.5">
    <div class="flex items-center justify-between gap-2">
      <label class="text-[10.5px] text-ui-300">{{ widget.label }}</label>
      <span v-if="widget.kind === 'slider'" class="mono text-[10px] text-ui-100">
        {{ numeric }}
      </span>
    </div>

    <!-- slider + precise input -->
    <div v-if="widget.kind === 'slider'" class="flex items-center gap-2">
      <input
        type="range"
        class="range flex-1"
        :min="widget.min ?? 0"
        :max="widget.max ?? 100"
        :step="widget.step ?? 1"
        :style="{ '--fill': fill }"
        :value="numeric"
        @input="update(Number(($event.target as HTMLInputElement).value))"
      />
      <input
        type="number"
        class="field mono h-[24px] w-[58px] shrink-0 px-1.5 text-right text-[10.5px]"
        :min="widget.min"
        :max="widget.max"
        :step="widget.step"
        :value="numeric"
        @change="onNumber"
      />
    </div>

    <!-- seed -->
    <div v-else-if="widget.kind === 'seed'" class="flex items-center gap-1.5">
      <input
        type="number"
        class="field mono flex-1 text-[10.5px]"
        :value="numeric"
        @change="onNumber"
      />
      <button
        class="btn h-[28px] px-2"
        title="随机种子"
        @click="update(randomSeed())"
      >
        <Dices :size="12" />
      </button>
    </div>

    <!-- model picker -->
    <div v-else-if="widget.kind === 'model'" class="relative">
      <select
        class="field appearance-none pr-6 text-[11px]"
        :value="String(value ?? '')"
        @change="update(($event.target as HTMLSelectElement).value)"
      >
        <option v-if="modelGroups.length === 0" value="">未配置模型</option>
        <optgroup
          v-for="group in modelGroups"
          :key="group.id"
          :label="group.name"
        >
          <option v-for="model in group.models" :key="model.id" :value="model.id">
            {{ model.name || model.id }}
          </option>
        </optgroup>
      </select>
      <svg
        viewBox="0 0 12 12"
        class="pointer-events-none absolute right-2 top-1/2 size-2.5 -translate-y-1/2 text-ui-400"
      >
        <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.3" />
      </svg>
    </div>

    <!-- select -->
    <div v-else-if="widget.kind === 'select'" class="relative">
      <select
        class="field appearance-none pr-6 text-[11px]"
        :value="value"
        @change="update(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="option in widget.options" :key="option" :value="option">
          {{ option }}
        </option>
      </select>
      <svg
        viewBox="0 0 12 12"
        class="pointer-events-none absolute right-2 top-1/2 size-2.5 -translate-y-1/2 text-ui-400"
      >
        <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.3" />
      </svg>
    </div>

    <!-- file picker -->
    <div v-else-if="widget.kind === 'file'" class="space-y-1.5">
      <div class="flex items-center gap-1.5">
        <label
          class="btn h-[30px] flex-1 cursor-pointer justify-start overflow-hidden text-[11px]"
        >
          <ImagePlus :size="12" class="shrink-0" />
          <span class="truncate">{{ value ? '更换图片' : '选择图片' }}</span>
          <input type="file" accept="image/*" class="hidden" @change="onFile" />
        </label>
        <button
          v-if="value"
          class="btn h-[30px] px-2"
          title="移除图片"
          @click="update('')"
        >
          <X :size="12" />
        </button>
      </div>
      <div v-if="value" class="overflow-hidden rounded-lg border border-line">
        <img :src="String(value)" alt="已选图片" class="h-[76px] w-full object-cover" />
      </div>
    </div>

    <!-- textarea -->
    <textarea
      v-else-if="widget.kind === 'textarea'"
      class="w-full resize-y rounded-lg border border-line bg-ui-850 px-2 py-1.5 text-[11px] leading-relaxed text-ui-100 transition placeholder:text-ui-600 hover:border-line-strong focus:border-accent/60 focus:outline-none"
      :rows="widget.rows ?? 4"
      :placeholder="widget.placeholder"
      :value="String(value ?? '')"
      spellcheck="false"
      @input="update(($event.target as HTMLTextAreaElement).value)"
    />

    <!-- text / number -->
    <input
      v-else
      :type="widget.kind === 'number' ? 'number' : 'text'"
      class="field text-[11px]"
      :placeholder="widget.placeholder"
      :value="String(value ?? '')"
      spellcheck="false"
      @input="update(($event.target as HTMLInputElement).value)"
    />

    <p v-if="widget.hint" class="text-[9px] leading-relaxed text-ui-500">{{ widget.hint }}</p>
  </div>
</template>
