<script setup lang="ts">
import { computed, ref } from 'vue'
import { Braces, Check, Copy, Download } from '@lucide/vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'
import { highlightJson } from '@/utils/highlight'

defineProps<{ open: boolean }>()
const emit = defineEmits<{ (event: 'close'): void }>()

const graph = useGraphStore()
const toast = useToastStore()

const tab = ref<'api' | 'workflow'>('api')
const copied = ref(false)

const TAB_OPTIONS = [
  { label: '执行计划', value: 'api' },
  { label: '画布工作流', value: 'workflow' },
]

const apiJson = computed(() => JSON.stringify(graph.plan, null, 2))
const workflowJson = computed(() => JSON.stringify(graph.toJSON(), null, 2))

const current = computed(() => (tab.value === 'api' ? apiJson.value : workflowJson.value))
const highlighted = computed(() => highlightJson(current.value))
const lineCount = computed(() => current.value.split('\n').length)
const byteSize = computed(() => new Blob([current.value]).size)

const sizeLabel = computed(() =>
  byteSize.value > 1024 ? `${(byteSize.value / 1024).toFixed(1)} KB` : `${byteSize.value} B`,
)

async function copy() {
  try {
    await navigator.clipboard.writeText(current.value)
    copied.value = true
    window.setTimeout(() => (copied.value = false), 1600)
  } catch {
    toast.push('error', '复制失败', '浏览器拒绝了剪贴板访问')
  }
}

function download() {
  const blob = new Blob([current.value], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${graph.workflowName}.${tab.value}.json`
  anchor.click()
  URL.revokeObjectURL(url)
  toast.push('success', '已导出 JSON', anchor.download)
}
</script>

<template>
  <a-modal
    :open="open"
    :width="820"
    centered
    :footer="null"
    :z-index="1200"
    @cancel="emit('close')"
  >
    <template #title>
      <div class="flex items-center gap-2.5 pr-6">
        <span class="grid size-7 place-items-center rounded-md bg-accent/12 text-accent-hi">
          <Braces :size="14" />
        </span>
        <div class="leading-tight">
          <div class="text-[13px] font-medium text-ui-100">导出数据</div>
          <div class="mono mt-0.5 text-[9.5px] font-normal text-ui-400">
            {{ graph.stats.nodes }} nodes · {{ graph.stats.edges }} edges · {{ sizeLabel }}
          </div>
        </div>
        <a-segmented
          v-model:value="tab"
          size="small"
          class="ml-3"
          :options="TAB_OPTIONS"
        />
      </div>
    </template>

    <div class="flex h-[56vh] overflow-hidden rounded-lg border border-line bg-ui-950">
      <div
        class="mono shrink-0 select-none overflow-hidden px-2.5 py-2.5 text-right text-[10px] text-ui-600"
        style="line-height: 17px"
      >
        <div v-for="n in lineCount" :key="n">{{ n }}</div>
      </div>
      <pre
        class="mono min-h-0 flex-1 overflow-auto px-3 py-2.5 text-[10.5px] text-ui-200"
        style="line-height: 17px"
        v-html="highlighted"
      />
    </div>

    <div class="mt-3 flex items-center gap-2">
      <p class="text-[10.5px] text-ui-500">
        <template v-if="tab === 'api'">
          按拓扑顺序提交给后端，节点 ID 与画布一一对应。
        </template>
        <template v-else>可再次导入的画布快照（节点位置 + 参数 + 连线）。</template>
      </p>
      <div class="ml-auto flex gap-2">
        <a-button class="inline-flex items-center gap-1" @click="download">
          <Download :size="12" />
          下载
        </a-button>
        <a-button type="primary" class="inline-flex items-center gap-1" @click="copy">
          <Check v-if="copied" :size="12" />
          <Copy v-else :size="12" />
          {{ copied ? '已复制' : '复制' }}
        </a-button>
      </div>
    </div>
  </a-modal>
</template>
