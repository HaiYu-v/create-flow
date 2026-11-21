<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Search, X } from '@lucide/vue'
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

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.stopImmediatePropagation()
    event.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[150] flex items-center justify-center bg-black/45 p-6"
      @click.self="emit('close')"
    >
      <div
        class="flex h-[min(560px,calc(100vh-48px))] w-[min(520px,calc(100vw-48px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-ui-850 shadow-float"
        role="dialog"
        aria-modal="true"
        aria-label="选择模型"
      >
        <div class="flex items-start justify-between gap-3 px-5 pb-1 pt-4">
          <div>
            <h2 class="text-[14px] font-medium text-ui-100">选择模型</h2>
            <p class="mt-1 text-[10.5px] leading-relaxed text-ui-500">
              以下是模型提供商的可用模型，勾选的模型即为模型列表。
            </p>
          </div>
          <button
            class="grid size-6 shrink-0 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            aria-label="关闭"
            @click="emit('close')"
          >
            <X :size="13" />
          </button>
        </div>

        <div class="px-5 pb-2 pt-2">
          <div class="relative">
            <Search :size="12" class="absolute left-2.5 top-1/2 -translate-y-1/2 text-ui-500" />
            <input
              v-model="query"
              class="field h-8 w-full pl-7 text-[11px]"
              placeholder="搜索模型"
              spellcheck="false"
            />
          </div>
          <div class="mt-2 flex items-center justify-between">
            <button class="text-[10.5px] text-ui-400 transition hover:text-ui-100" @click="toggleAll">
              {{ allVisibleChecked ? '取消全选' : '全选' }}
            </button>
            <span class="text-[10px] text-ui-600">
              {{ visible.length }} / {{ models.length }}
            </span>
          </div>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto border-y border-line px-2 py-1">
          <p v-if="loading" class="px-2 py-6 text-center text-[11px] text-ui-500">正在询问提供商…</p>
          <p
            v-else-if="visible.length === 0"
            class="px-2 py-6 text-center text-[11px] text-ui-500"
          >
            {{ models.length === 0 ? '该提供商没有列出任何模型，请手动添加。' : '没有匹配的模型。' }}
          </p>
          <label
            v-for="model in visible"
            :key="model.id"
            class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 transition hover:bg-[var(--overlay-soft)]"
          >
            <input
              type="checkbox"
              class="size-3 shrink-0 accent-[var(--color-accent)]"
              :checked="checked.has(model.id)"
              @change="toggle(model.id)"
            />
            <span class="mono min-w-0 truncate text-[11px] text-ui-200">{{ model.id }}</span>
            <span v-if="model.name" class="min-w-0 truncate text-[10px] text-ui-600">
              {{ model.name }}
            </span>
            <span v-if="model.image" class="chip shrink-0 px-1.5 py-0 text-[8px]">图片</span>
            <span
              v-if="model.contextWindow"
              class="mono ml-auto shrink-0 text-[9px] text-ui-600"
            >
              {{ model.contextWindow }}
            </span>
          </label>
        </div>

        <div class="flex items-center justify-end gap-2 px-5 py-3">
          <button class="text-[11px] text-ui-400 transition hover:text-ui-100" @click="emit('close')">
            取消
          </button>
          <button
            class="btn btn-primary h-7 px-3 text-[11px]"
            :disabled="checked.size === 0"
            @click="apply"
          >
            更新列表
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
