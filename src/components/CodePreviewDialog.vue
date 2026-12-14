<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Copy, FileCode2 } from '@lucide/vue'
import { useToastStore } from '@/stores/useToastStore'

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    subtitle?: string
    code?: string
  }>(),
  { title: '脚本预览', subtitle: '', code: '' },
)
const emit = defineEmits<{ (event: 'update:open', value: boolean): void }>()

const toast = useToastStore()
const copied = ref(false)

const codeText = computed(() => String(props.code ?? '').replace(/\s+$/, ''))
const lines = computed(() => (codeText.value ? codeText.value.split('\n') : []))
const lineNumbers = computed(() => lines.value.map((_, i) => i + 1).join('\n'))

watch(
  () => props.open,
  (open) => {
    if (open) copied.value = false
  },
)

async function copyCode() {
  if (!codeText.value) return
  try {
    await navigator.clipboard.writeText(codeText.value)
    copied.value = true
    setTimeout(() => {
      copied.value = false
    }, 1600)
  } catch {
    toast.push('error', '复制失败', '当前环境无法访问剪贴板')
  }
}

function close() {
  emit('update:open', false)
}
</script>

<template>
  <a-modal
    :open="open"
    :width="780"
    centered
    :footer="null"
    :destroy-on-close="true"
    @cancel="close"
  >
    <template #title>
      <div class="flex items-center gap-2.5 pr-6">
        <span class="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-sky-500/12 text-sky-300">
          <FileCode2 :size="14" />
        </span>
        <div class="min-w-0 leading-tight">
          <div class="truncate text-[13px] font-medium text-ui-100">{{ title }}</div>
          <div class="truncate text-[10px] text-ui-500">只读预览 · {{ lines.length }} 行</div>
        </div>
      </div>
    </template>

    <div class="max-h-[62vh] overflow-auto rounded-md bg-ui-950/70 px-2 py-1.5">
      <div class="flex min-w-max">
        <pre class="mono shrink-0 select-none pr-2.5 text-right text-[10px] leading-[16px] text-ui-600">{{ lineNumbers }}</pre>
        <pre class="mono min-w-0 whitespace-pre text-[11px] leading-[16px] text-ui-200">{{ codeText }}</pre>
      </div>
      <div v-if="!codeText" class="py-6 text-center text-[11px] text-ui-500">
        暂无脚本内容，可先让 AI 生成评分项或脚本
      </div>
    </div>

    <div class="mt-3 flex items-center gap-2">
      <p class="min-w-0 flex-1 text-[10px] leading-relaxed text-ui-500">{{ subtitle }}</p>
      <a-button size="small" :disabled="!codeText" @click="copyCode">
        <span class="inline-flex items-center gap-1">
          <Check v-if="copied" :size="11" />
          <Copy v-else :size="11" />
          <span>{{ copied ? '已复制' : '复制' }}</span>
        </span>
      </a-button>
      <a-button size="small" type="primary" @click="close">关闭</a-button>
    </div>
  </a-modal>
</template>
