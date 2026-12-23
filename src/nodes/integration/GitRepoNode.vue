<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { GitBranch, GitCommitHorizontal, RefreshCw } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import DirectoryInput from '@/components/DirectoryInput.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { GraphNodeData } from '@/types/graph'

interface GitCommitRow {
  hash: string
  shortHash: string
  date: string
  message: string
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()

const repoDir = computed({
  get: () => String(props.data.widgets.repoDir ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'repoDir', v),
})

const branch = computed({
  get: () => String(props.data.widgets.branch ?? 'main') || 'main',
  set: (v: string) => graph.updateWidget(props.id, 'branch', v),
})

const loading = ref(false)
const initialized = ref(false)
const resolvedPath = ref('')
const currentBranch = ref('main')
const commits = ref<GitCommitRow[]>([])
const errorMsg = ref('')

async function refreshLog() {
  if (loading.value) return
  loading.value = true
  errorMsg.value = ''
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/git/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoDir: repoDir.value,
        branch: branch.value,
        fallbackName: `git-${props.id}`,
        limit: 8,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      repoDir?: string
      branch?: string
      initialized?: boolean
      commits?: GitCommitRow[]
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `读取 Git 日志失败 (${resp.status})`)
    initialized.value = Boolean(data.initialized)
    resolvedPath.value = data.repoDir ?? ''
    currentBranch.value = data.branch || branch.value
    commits.value = Array.isArray(data.commits) ? data.commits : []
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void refreshLog()
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 仓库目录选择 -->
        <div>
          <div class="mb-0.5 text-[9px] text-ui-500">仓库目录</div>
          <DirectoryInput
            v-model="repoDir"
            placeholder="留空自动创建本地 Git 仓库"
            @update:model-value="refreshLog"
          />
        </div>

        <!-- 分支与刷新栏 -->
        <div class="flex items-center gap-1.5">
          <div class="flex min-w-0 flex-1 items-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5">
            <span class="flex items-center justify-center text-orange-300">
              <GitBranch :size="10" />
            </span>
            <a-input
              v-model:value="branch"
              :bordered="false"
              size="small"
              class="min-w-0 flex-1 bg-transparent px-0 text-[10px]"
              placeholder="main"
              @change="refreshLog"
            />
          </div>
          <button
            type="button"
            class="flex h-[22px] items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-2 text-[9.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            :disabled="loading"
            title="刷新提交历史"
            @click.stop="refreshLog"
          >
            <RefreshCw :size="10" :class="loading && 'animate-spin'" />
            <span>刷新</span>
          </button>
        </div>

        <!-- 最近提交历史 -->
        <div class="rounded-lg bg-ui-950/70 p-1.5">
          <div v-if="errorMsg" class="text-[9.5px] text-danger">{{ errorMsg }}</div>
          <div v-else-if="commits.length === 0" class="py-2 text-center text-[9.5px] text-ui-500">
            {{ initialized ? '暂无提交记录' : '连入「分镜-canvas」顶部工具口，首次提交自动初始化仓库' }}
          </div>
          <div v-else class="max-h-[130px] space-y-1 overflow-y-auto" @wheel.stop>
            <div
              v-for="c in commits"
              :key="c.hash"
              class="flex items-center gap-1.5 rounded bg-[var(--overlay-faint)] px-1.5 py-1 text-[9.5px]"
            >
              <span class="flex shrink-0 items-center justify-center text-orange-300">
                <GitCommitHorizontal :size="10" />
              </span>
              <span class="mono shrink-0 text-[9px] text-orange-300/90">{{ c.shortHash }}</span>
              <span class="min-w-0 flex-1 truncate text-ui-200" :title="c.message">{{ c.message }}</span>
              <span class="mono shrink-0 text-[8.5px] text-ui-500">{{ c.date }}</span>
            </div>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
