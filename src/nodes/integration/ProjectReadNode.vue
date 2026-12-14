<script setup lang="ts">
import { computed } from 'vue'
import { FileSearch, FileText, FolderTree, Search } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import DirectoryInput from '@/components/DirectoryInput.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

type ReadToolName = 'read' | 'grep' | 'find' | 'ls'

const ALL_TOOLS: Array<{ id: ReadToolName; label: string; tip: string }> = [
  { id: 'read', label: 'read', tip: '读取文件内容（支持按行分段与图片）' },
  { id: 'grep', label: 'grep', tip: '按关键词/正则全文搜索代码' },
  { id: 'find', label: 'find', tip: '按文件名或通配符查找文件' },
  { id: 'ls', label: 'ls', tip: '列出目录文件结构' },
]

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const toast = useToastStore()

const rootDir = computed({
  get: () => String(props.data.widgets?.rootDir ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'rootDir', v),
})

const includePaths = computed({
  get: () => String(props.data.widgets?.includePaths ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'includePaths', v),
})

const excludePatterns = computed({
  get: () => String(props.data.widgets?.excludePatterns ?? 'node_modules, .git, dist, .env, .env.*'),
  set: (v: string) => graph.updateWidget(props.id, 'excludePatterns', v),
})

const enabledTools = computed<ReadToolName[]>({
  get: () => {
    try {
      const parsed = JSON.parse(String(props.data.widgets?.enabledToolsJson ?? '[]')) as unknown
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((x): x is ReadToolName =>
          x === 'read' || x === 'grep' || x === 'find' || x === 'ls',
        )
      }
    } catch {
      /* ignore */
    }
    return ['read', 'grep', 'find', 'ls'] as ReadToolName[]
  },
  set: (list: ReadToolName[]) => {
    graph.updateWidget(props.id, 'enabledToolsJson', JSON.stringify(list))
  },
})

function toggleTool(id: ReadToolName) {
  const current = enabledTools.value
  if (current.includes(id)) {
    if (current.length <= 1) {
      toast.push('warning', '请至少保留一个只读工具')
      return
    }
    enabledTools.value = current.filter((x) => x !== id)
  } else {
    enabledTools.value = [...current, id]
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 项目根目录选择 -->
        <div>
          <div class="mb-0.5 text-[10px] text-ui-400">项目根目录</div>
          <DirectoryInput
            v-model="rootDir"
            placeholder="选择或输入要阅读的项目目录"
          />
        </div>

        <!-- pi 只读工具开关（read / grep / find / ls） -->
        <div class="grid grid-cols-4 gap-1">
          <button
            v-for="item in ALL_TOOLS"
            :key="item.id"
            type="button"
            class="flex items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[10.5px] font-medium transition"
            :class="
              enabledTools.includes(item.id)
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)]'
            "
            :title="item.tip"
            @click="toggleTool(item.id)"
          >
            <span class="flex items-center justify-center">
              <FileText v-if="item.id === 'read'" :size="10.5" />
              <Search v-else-if="item.id === 'grep'" :size="10.5" />
              <FileSearch v-else-if="item.id === 'find'" :size="10.5" />
              <FolderTree v-else :size="10.5" />
            </span>
            <span>{{ item.label }}</span>
          </button>
        </div>

        <!-- 限定阅读子目录范围（可选） -->
        <div>
          <div class="mb-0.5 text-[10px] text-ui-400">限定子目录（留空读全项目，逗号分隔）</div>
          <a-input
            v-model:value="includePaths"
            size="small"
            placeholder="例如：src, server/engine"
          />
        </div>

        <!-- 排除目录或文件模式 -->
        <div>
          <div class="mb-0.5 text-[10px] text-ui-400">排除目录/文件</div>
          <a-input
            v-model:value="excludePatterns"
            size="small"
            placeholder="node_modules, .git, dist, .env*"
          />
        </div>
      </div>
    </template>
  </BaseNode>
</template>
