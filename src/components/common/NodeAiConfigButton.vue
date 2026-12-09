<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { LoaderCircle, Sparkles } from '@lucide/vue'
import { useModelStore } from '@/stores/useModelStore'

export interface AiConfigModelPayload {
  model: string
  modelProvider?: string
  modelProtocol?: string
  apiBaseUrl?: string
  apiKeyEnv?: string
  cliConfig?: string
  acpConfig?: string
}

const STORAGE_KEY = 'createflow.aiConfigModel.v1'

const props = withDefaults(
  defineProps<{
    open: boolean
    prompt: string
    title: string
    buttonTitle?: string
    placeholder?: string
    submitLabel?: string
    loading?: boolean
    disabled?: boolean
    submitDisabled?: boolean
    warning?: string
    error?: string
    examples?: string[]
    widthClass?: string
    /** 可选：当前节点已选模型 ID（当用户尚未手动记忆过 AI 配置模型时作为默认选项） */
    defaultModel?: string
  }>(),
  {
    buttonTitle: '',
    placeholder: '输入配置要求…',
    submitLabel: '生成配置',
    loading: false,
    disabled: false,
    submitDisabled: false,
    warning: '',
    error: '',
    examples: () => [],
    widthClass: 'w-[310px]',
    defaultModel: '',
  },
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  'update:prompt': [value: string]
  submit: [modelConfig: AiConfigModelPayload]
}>()

const models = useModelStore()

const textModelGroups = computed(() => {
  const all = models.groupedModelsFor('text')
  const online = all.filter((g) => g.id !== 'local-cli' && g.models.length > 0)
  return online.length > 0 ? online : all.filter((g) => g.models.length > 0)
})

const selectOptions = computed(() =>
  textModelGroups.value.map((group) => ({
    label: group.name,
    options: group.models.map((m) => ({
      value: m.id,
      label: m.name || m.id,
    })),
  })),
)

const allModelIds = computed(() => {
  const ids = new Set<string>()
  for (const g of textModelGroups.value) {
    for (const m of g.models) ids.add(m.id)
  }
  return ids
})

function loadSavedModelId(): string {
  try {
    return localStorage.getItem(STORAGE_KEY)?.trim() ?? ''
  } catch {
    return ''
  }
}

const selectedModelId = ref<string>(loadSavedModelId())

function ensureValidModel() {
  if (selectedModelId.value && allModelIds.value.has(selectedModelId.value)) return
  const saved = loadSavedModelId()
  if (saved && allModelIds.value.has(saved)) {
    selectedModelId.value = saved
    return
  }
  const preferred = props.defaultModel?.trim()
  if (preferred && allModelIds.value.has(preferred)) {
    selectedModelId.value = preferred
    return
  }
  selectedModelId.value = textModelGroups.value[0]?.models[0]?.id ?? ''
}

watch(
  [() => props.open, () => textModelGroups.value.length],
  () => {
    ensureValidModel()
  },
  { immediate: true },
)

function onModelChange(val: unknown) {
  const next = typeof val === 'string' ? val.trim() : ''
  selectedModelId.value = next
  if (next) {
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      /* ignore */
    }
  }
}

function buildModelConfig(): AiConfigModelPayload | null {
  ensureValidModel()
  const chosen = selectedModelId.value.trim()
  if (!chosen) return null
  const owner = models.providers.find((p) => p.models.some((m) => m.id === chosen))
  return {
    model: chosen,
    ...(owner
      ? {
          modelProvider: owner.id,
          modelProtocol: owner.protocol,
          apiBaseUrl: owner.baseURL,
          apiKeyEnv: owner.apiKeyEnv,
          ...(owner.protocol === 'local-cli' && owner.cli
            ? { cliConfig: JSON.stringify(owner.cli) }
            : {}),
          ...(owner.protocol === 'acp' && owner.acp
            ? { acpConfig: JSON.stringify(owner.acp) }
            : {}),
        }
      : {}),
  }
}

function onOpenChange(next: boolean) {
  if (next && props.disabled) return
  if (next) ensureValidModel()
  emit('update:open', next)
}

function onSubmit() {
  if (props.loading || props.submitDisabled || !props.prompt.trim()) return
  const cfg = buildModelConfig()
  if (!cfg) return
  emit('submit', cfg)
}
</script>

<template>
  <!-- 右上角共用 AI 配置气泡组件 -->
  <a-popover
    :open="open"
    trigger="click"
    placement="bottomRight"
    @update:open="onOpenChange"
  >
    <!-- 气泡内容：标题 + 模型选择 + 扩展字段 + 需求输入 + 示例 + 操作栏 -->
    <template #content>
      <div class="nodrag nopan space-y-2" :class="widthClass" @mousedown.stop>
        <!-- 头部标题 -->
        <div class="flex items-center gap-1.5 text-[12px] font-medium text-ui-100">
          <span class="flex size-5 shrink-0 items-center justify-center rounded-md bg-violet-500/15 text-violet-300">
            <Sparkles :size="11" />
          </span>
          <span class="truncate">{{ title }}</span>
        </div>

        <!-- 模型选择 -->
        <a-select
          :value="selectedModelId || undefined"
          :options="selectOptions"
          size="small"
          class="w-full"
          placeholder="选择执行大模型"
          :disabled="loading || selectOptions.length === 0"
          :get-popup-container="(trigger: HTMLElement) => trigger.parentElement || trigger"
          @update:value="onModelChange"
        />

        <!-- 前置警告提示 -->
        <div
          v-if="warning"
          class="rounded-lg bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn"
        >
          {{ warning }}
        </div>

        <!-- 可选扩展配置项 -->
        <slot name="extra-fields" />

        <!-- 需求输入框 -->
        <a-textarea
          :value="prompt"
          :auto-size="{ minRows: 2, maxRows: 5 }"
          size="small"
          :disabled="loading"
          :placeholder="placeholder"
          @update:value="(v: string) => emit('update:prompt', v)"
          @keydown.ctrl.enter.prevent="onSubmit"
          @keydown.meta.enter.prevent="onSubmit"
        />

        <!-- 快捷示例标签 -->
        <div v-if="examples.length > 0" class="flex flex-wrap gap-1">
          <button
            v-for="(ex, idx) in examples"
            :key="idx"
            type="button"
            class="rounded-full bg-[var(--overlay-soft)] px-2 py-0.5 text-[10px] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            @click="emit('update:prompt', ex)"
          >
            {{ ex.length > 20 ? `${ex.slice(0, 20)}…` : ex }}
          </button>
        </div>

        <!-- 错误提示 -->
        <div
          v-if="error"
          class="rounded-lg bg-danger/10 px-2.5 py-1.5 text-[11px] text-danger"
        >
          {{ error }}
        </div>

        <!-- 底部操作按钮 -->
        <div class="flex items-center justify-between pt-0.5">
          <span class="text-[10px] text-ui-500">Ctrl + Enter 提交</span>
          <div class="flex items-center gap-1.5">
            <a-button size="small" :disabled="loading" @click="emit('update:open', false)">
              取消
            </a-button>
            <a-button
              size="small"
              type="primary"
              :loading="loading"
              :disabled="submitDisabled || !prompt.trim() || !selectedModelId"
              @click="onSubmit"
            >
              {{ submitLabel }}
            </a-button>
          </div>
        </div>
      </div>
    </template>

    <!-- 右上角触发图标按钮 -->
    <button
      type="button"
      class="nodrag nopan flex size-5 items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-40"
      :class="
        loading || open
          ? 'bg-violet-500/20 text-violet-300'
          : 'text-violet-400/90 hover:bg-violet-500/15 hover:text-violet-300'
      "
      :disabled="disabled || loading"
      :title="buttonTitle || title"
      :aria-label="title"
      @mousedown.stop
    >
      <LoaderCircle v-if="loading" :size="11" class="animate-spin-slow" />
      <Sparkles v-else :size="11" />
    </button>
  </a-popover>
</template>
