<script setup lang="ts">
import { computed } from 'vue'
import { CheckCircle2, FolderOpen } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import DirectoryInput from '@/components/DirectoryInput.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()

const directory = computed({
  get: () => String(props.data.widgets.directory ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'directory', v.trim()),
})

const naming = computed({
  get: () => String(props.data.widgets.naming ?? '{date}-{index}'),
  set: (v: string) => graph.updateWidget(props.id, 'naming', v),
})

const effectiveDir = computed(
  () =>
    directory.value.trim() ||
    settings.resolvedSaveFileDir ||
    settings.saveFileDir ||
    settings.defaultSaveFileDir ||
    '~/CreateFlow',
)

const savedFiles = computed<string[]>(() => {
  const rawFiles = props.data.outputs?.FILES
  if (rawFiles) {
    try {
      const parsed = JSON.parse(rawFiles) as unknown
      if (Array.isArray(parsed)) {
        return parsed.map((x) => String(x)).filter(Boolean)
      }
    } catch {
      /* ignore */
    }
  }
  const single = String(props.data.outputs?.FILE || props.data.previewText || '').trim()
  return single ? single.split('\n').map((s) => s.trim()).filter(Boolean) : []
})

function basenameOf(filePath: string): string {
  const parts = filePath.split(/[\\/]/)
  return parts[parts.length - 1] || filePath
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 保存目录选择 -->
        <div>
          <div class="mb-0.5 flex items-center justify-between text-[9px] text-ui-500">
            <span class="inline-flex items-center gap-1">
              <span class="flex items-center justify-center"><FolderOpen :size="10" /></span>
              <span>保存目录</span>
            </span>
            <button
              v-if="directory"
              type="button"
              class="rounded px-1 text-[8.5px] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              title="清空并恢复使用全局保存目录"
              @click.stop="directory = ''"
            >
              用全局
            </button>
          </div>
          <DirectoryInput
            v-model="directory"
            dialog-title="选择保存目录"
            :initial-dir="effectiveDir"
            :placeholder="settings.resolvedSaveFileDir || settings.defaultSaveFileDir || '留空使用全局保存目录'"
          />
        </div>

        <!-- 命名规则 -->
        <div>
          <div class="mb-0.5 text-[9px] text-ui-500">命名规则</div>
          <input
            v-model="naming"
            type="text"
            class="mono h-[24px] w-full rounded-md bg-[var(--overlay-soft)] px-2 text-[10px] text-ui-200 placeholder:text-ui-500 focus:outline-none focus:ring-1 focus:ring-accent/50"
            placeholder="{date}-{index}"
          />
        </div>

        <!-- 已保存文件列表 -->
        <div
          v-if="savedFiles.length > 0"
          class="flex flex-col gap-1 rounded-lg bg-[var(--overlay-faint)] p-1.5"
        >
          <div class="flex items-center gap-1 text-[9px] text-emerald-300">
            <span class="flex items-center justify-center"><CheckCircle2 :size="10" /></span>
            <span>已保存 {{ savedFiles.length }} 个文件</span>
          </div>
          <div
            v-for="(fp, idx) in savedFiles.slice(0, 6)"
            :key="idx"
            class="mono truncate text-[9px] text-ui-300"
            :title="fp"
          >
            {{ basenameOf(fp) }}
          </div>
          <div v-if="savedFiles.length > 6" class="text-[8.5px] text-ui-500">
            …共 {{ savedFiles.length }} 个文件
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
