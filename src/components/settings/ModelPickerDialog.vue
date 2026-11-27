<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DiscoveredModel } from '@/services/cloudApi'

/**
 * 「获取可用模型」的选择器：可搜索、可勾选，只有点「更新列表」才改写草稿。
 * 勾选状态按模型 id 记，搜索不会清掉看不见的行。
 */
const props = defineProps<{
  open: boolean
  models: DiscoveredModel[]
  /** 草稿里已配置的模型 id —— 打开时勾上。 */
  configured: string[]
  loading?: boolean
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'apply', ids: string[]): void
}>()

const query = ref('')
const checked = ref<Set<string>>(new Set())

const visible = computed(() => {
  const term = query.value.trim().toLowerCase()
  if (!term) return props.models
  return props.models.filter(
    (model) =>
      model.id.toLowerCase().includes(term) || (model.name ?? '').toLowerCase().includes(term),
  )
})

const allVisibleChecked = computed(
  () => visible.value.length > 0 && visible.value.every((model) => checked.value.has(model.id)),
)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    query.value = ''
    checked.value = new Set(props.configured)
  },
  { immediate: true },
)

function toggle(id: string) {
  const next = new Set(checked.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  checked.value = next
}

function toggleAll() {
  const next = new Set(checked.value)
  if (allVisibleChecked.value) {
    for (const model of visible.value) next.delete(model.id)
  } else {
    for (const model of visible.value) next.add(model.id)
  }
  checked.value = next
}

function apply() {
  emit('apply', Array.from(checked.value))
}
</script>

<template>
  <a-modal
    :open="open"
    :width="520"
    title="选择模型"
    centered
    :footer="null"
    :z-index="1025"
    @cancel="emit('close')"
  >
    <p class="mb-2 text-[11px] leading-relaxed text-ui-500">
      以下是模型提供商的可用模型，勾选的模型即为模型列表。
    </p>

    <a-input-search
      v-model:value="query"
      placeholder="搜索模型"
      allow-clear
      spellcheck="false"
    />

    <div class="my-2 flex items-center justify-between">
      <a-button type="link" size="small" class="px-0" @click="toggleAll">
        {{ allVisibleChecked ? '取消全选' : '全选' }}
      </a-button>
      <span class="mono text-[10.5px] text-ui-500">
        {{ visible.length }} / {{ models.length }}
      </span>
    </div>

    <div class="h-[340px] overflow-y-auto rounded-lg border border-line p-1.5">
      <div v-if="loading" class="flex h-full items-center justify-center">
        <a-spin tip="正在询问提供商…" />
      </div>
      <div v-else-if="visible.length === 0" class="flex h-full items-center justify-center">
        <a-empty :description="models.length === 0 ? '该提供商没有列出任何模型，请手动添加。' : '没有匹配的模型。'" />
      </div>
      <div
        v-for="model in visible"
        v-else
        :key="model.id"
        class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 transition hover:bg-[var(--overlay-soft)]"
        @click="toggle(model.id)"
      >
        <a-checkbox :checked="checked.has(model.id)" @click.stop @change="toggle(model.id)" />
        <span class="mono min-w-0 truncate text-[11.5px] text-ui-200">{{ model.id }}</span>
        <span v-if="model.name" class="min-w-0 truncate text-[10.5px] text-ui-500">
          {{ model.name }}
        </span>
        <a-tag v-if="model.image" color="purple" class="shrink-0 text-[10px]">图片</a-tag>
        <span
          v-if="model.contextWindow"
          class="mono ml-auto shrink-0 text-[9.5px] text-ui-500"
        >
          {{ model.contextWindow }}
        </span>
      </div>
    </div>

    <div class="mt-3 flex items-center justify-end gap-2">
      <a-button @click="emit('close')">取消</a-button>
      <a-button type="primary" :disabled="checked.size === 0" @click="apply">
        更新列表（{{ checked.size }}）
      </a-button>
    </div>
  </a-modal>
</template>
