<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Braces, Check, Copy, Download, X } from '@lucide/vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'
import { highlightJson } from '@/utils/highlight'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ (event: 'close'): void }>()

const graph = useGraphStore()
const toast = useToastStore()

const tab = ref<'api' | 'workflow'>('api')
const copied = ref(false)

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

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape') emit('close')
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-6 backdrop-blur-[2px]"
      @click.self="emit('close')"
    >
      <div
        class="animate-rise flex max-h-[84vh] w-full max-w-[820px] flex-col overflow-hidden rounded-2xl border border-line-strong bg-ui-850 shadow-float"
      >
        <header class="flex shrink-0 items-center gap-2.5 px-4 py-3">
          <span class="grid size-7 place-items-center rounded-md bg-accent/12 text-accent-hi">
            <Braces :size="14" />
          </span>
          <div class="leading-tight">
            <div class="text-[12.5px] font-medium text-ui-100">导出数据</div>
            <div class="mono mt-0.5 text-[9px] text-ui-400">
              {{ graph.stats.nodes }} nodes · {{ graph.stats.edges }} edges · {{ sizeLabel }}
            </div>
          </div>

          <div class="ml-4 flex rounded-md bg-ui-950 p-0.5">
            <button
              class="h-6 rounded px-2.5 text-[10.5px] font-medium transition"
              :class="tab === 'api' ? 'bg-ui-700 text-ui-100' : 'text-ui-400 hover:text-ui-200'"
              @click="tab = 'api'"
            >
              执行计划
            </button>
            <button
              class="h-6 rounded px-2.5 text-[10.5px] font-medium transition"
              :class="
                tab === 'workflow' ? 'bg-ui-700 text-ui-100' : 'text-ui-400 hover:text-ui-200'
              "
              @click="tab = 'workflow'"
            >
              画布工作流
            </button>
          </div>

          <button
            class="ml-auto grid size-7 place-items-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
            @click="emit('close')"
          >
            <X :size="14" />
          </button>
        </header>

        <div class="flex min-h-0 flex-1 overflow-hidden bg-ui-950">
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

        <footer class="flex shrink-0 items-center gap-2 px-4 py-2.5">
          <p class="text-[9.5px] text-ui-500">
            <template v-if="tab === 'api'">
              按拓扑顺序提交给后端，节点 ID 与画布一一对应。
            </template>
            <template v-else>可再次导入的画布快照（节点位置 + 参数 + 连线）。</template>
          </p>
          <div class="ml-auto flex gap-2">
            <button class="btn" @click="download">
              <Download :size="12" />
              下载
            </button>
            <button class="btn btn-primary" @click="copy">
              <Check v-if="copied" :size="12" />
              <Copy v-else :size="12" />
              {{ copied ? '已复制' : '复制' }}
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
