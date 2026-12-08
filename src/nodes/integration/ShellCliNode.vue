<script setup lang="ts">
import { computed } from 'vue'
import { Terminal } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import DirectoryInput from '@/components/DirectoryInput.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()

const cwd = computed({
  get: () => String(props.data.widgets.cwd ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'cwd', v),
})

const shell = computed({
  get: () => String(props.data.widgets.shell ?? 'auto'),
  set: (v: string) => graph.updateWidget(props.id, 'shell', v),
})

const timeoutSec = computed({
  get: () => {
    const n = Number(props.data.widgets.timeoutSec)
    return Number.isFinite(n) && n >= 5 ? Math.min(600, Math.round(n)) : 60
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(5, Math.min(600, Math.round(n))) : 60
    graph.updateWidget(props.id, 'timeoutSec', clamped)
  },
})

const note = computed({
  get: () => String(props.data.widgets.note ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'note', v),
})

const SHELL_OPTIONS = [
  { label: '自动', value: 'auto' },
  { label: 'PowerShell', value: 'powershell' },
  { label: 'CMD', value: 'cmd' },
  { label: 'Bash', value: 'bash' },
]
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 工具状态头 -->
        <div class="flex items-center justify-between gap-2 rounded-lg bg-[var(--overlay-faint)] px-2 py-1.5">
          <div class="flex items-center gap-1.5 text-[10px] text-emerald-300">
            <span class="flex items-center justify-center"><Terminal :size="11" /></span>
            <span>本机命令行</span>
          </div>
          <span class="mono rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9px] text-emerald-300">
            run_shell_command
          </span>
        </div>

        <!-- 默认工作目录 -->
        <div>
          <div class="mb-0.5 text-[9px] text-ui-500">工作目录（留空使用素材存储目录）</div>
          <DirectoryInput
            v-model="cwd"
            placeholder="留空默认使用素材存储目录"
            compact
          />
        </div>

        <!-- 终端类型与超时 -->
        <div class="grid grid-cols-[minmax(0,1fr)_72px] gap-1.5">
          <div class="min-w-0">
            <div class="mb-0.5 text-[9px] text-ui-500">终端</div>
            <a-select
              v-model:value="shell"
              size="small"
              class="w-full"
              :options="SHELL_OPTIONS"
            />
          </div>
          <div class="min-w-0">
            <div class="mb-0.5 text-[9px] text-ui-500">超时(秒)</div>
            <a-input-number
              v-model:value="timeoutSec"
              size="small"
              class="mono w-full"
              :min="5"
              :max="600"
              :step="5"
            />
          </div>
        </div>

        <!-- 补充说明 -->
        <div>
          <div class="mb-0.5 text-[9px] text-ui-500">补充说明（可选）</div>
          <a-textarea
            v-model:value="note"
            :rows="2"
            size="small"
            spellcheck="false"
            placeholder="例如：允许调用 ffmpeg / python，禁止删除文件…"
            @wheel.stop
          />
        </div>
      </div>
    </template>
  </BaseNode>
</template>
