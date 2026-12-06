<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  Eye,
  FileCode2,
  FolderOpen,
  Lock,
  RefreshCw,
  Terminal,
  Trash2,
  X,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import DirectoryInput from '@/components/DirectoryInput.vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

interface PyScriptItem {
  id: string
  name: string
  description: string
  code: string
  updatedAt?: number
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const toast = useToastStore()

const locked = computed(() => props.data.locked === true)

const scriptsDir = computed({
  get: () => String(props.data.widgets.scriptsDir ?? ''),
  set: (v: string) => {
    if (locked.value) return
    graph.updateWidget(props.id, 'scriptsDir', v)
  },
})

const resolvedDir = ref('')
const loadingDir = ref(false)

const scripts = computed<PyScriptItem[]>(() => {
  const raw = props.data.widgets.scripts
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((x, idx) => ({
        id: String(x.id ?? `py-${idx + 1}`),
        name: String(x.name ?? `script_${idx + 1}.py`),
        description: String(x.description ?? ''),
        code: String(x.code ?? ''),
        updatedAt: typeof x.updatedAt === 'number' ? x.updatedAt : undefined,
      }))
  } catch {
    return []
  }
})

function syncWidgetScripts(next: PyScriptItem[]) {
  graph.updateWidget(props.id, 'scripts', JSON.stringify(next))
}

async function refreshFromDisk(silent = true) {
  loadingDir.value = true
  try {
    const params = new URLSearchParams()
    params.set('nodeId', props.id)
    if (scriptsDir.value.trim()) {
      params.set('dir', scriptsDir.value.trim())
    }
    const resp = await fetch(`${settings.normalizedUrl}/api/python/scripts?${params.toString()}`)
    const data = (await resp.json().catch(() => ({}))) as {
      dir?: string
      scripts?: PyScriptItem[]
      error?: string
    }
    if (!resp.ok) {
      throw new Error(data.error || `读取目录失败 (${resp.status})`)
    }
    if (data.dir) resolvedDir.value = data.dir
    if (Array.isArray(data.scripts)) {
      syncWidgetScripts(data.scripts)
    }
  } catch (err) {
    if (!silent) {
      toast.push('error', '读取脚本目录失败', err instanceof Error ? err.message : String(err))
    }
  } finally {
    loadingDir.value = false
  }
}

onMounted(() => {
  void refreshFromDisk(true)
})

watch(
  () => settings.pythonScriptsDir,
  () => {
    if (!scriptsDir.value.trim()) {
      void refreshFromDisk(true)
    }
  },
)

// 脚本 Markdown 预览弹窗状态
const modalOpen = ref(false)
const previewName = ref('')
const previewDesc = ref('')
const previewCode = ref('')

const previewMarkdown = computed(() => {
  const safeCode = previewCode.value.replace(/```/g, '``\\`')
  return `\`\`\`python\n${safeCode}\n\`\`\``
})

function openPreviewModal(item: PyScriptItem) {
  previewName.value = item.name
  previewDesc.value = item.description
  previewCode.value = item.code
  modalOpen.value = true
}

function closeModal() {
  modalOpen.value = false
}

async function revealInExplorer(name?: string) {
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/python/scripts/reveal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dir: scriptsDir.value.trim() || undefined,
        nodeId: props.id,
        name: name?.trim() || undefined,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as { error?: string }
    if (!resp.ok) {
      throw new Error(data.error || `打开目录失败 (${resp.status})`)
    }
  } catch (err) {
    toast.push('error', '打开文件位置失败', err instanceof Error ? err.message : String(err))
  }
}

async function removeScript(item: PyScriptItem) {
  if (locked.value) return
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/python/scripts`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dir: scriptsDir.value.trim() || undefined,
        nodeId: props.id,
        name: item.name,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      scripts?: PyScriptItem[]
      error?: string
    }
    if (!resp.ok) {
      throw new Error(data.error || `删除失败 (${resp.status})`)
    }
    if (Array.isArray(data.scripts)) {
      syncWidgetScripts(data.scripts)
    }
    toast.push('info', `已删除脚本「${item.name}」`)
  } catch (err) {
    toast.push('error', '删除脚本失败', err instanceof Error ? err.message : String(err))
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-1.5">
        <!-- 脚本所在目录（留空则使用全局设置中的 Python 脚本目录） -->
        <div class="shrink-0">
          <div class="mb-0.5 flex items-center justify-between text-[9px] text-ui-500">
            <span class="inline-flex items-center gap-1">
              <FolderOpen :size="9" />
              <span>脚本目录</span>
            </span>
            <span
              v-if="resolvedDir"
              class="mono max-w-[190px] truncate text-[8.5px] text-ui-500/80"
              :title="resolvedDir"
            >
              {{ scriptsDir.trim() ? '自定义' : '独立目录' }}
            </span>
          </div>
          <div class="flex items-center gap-1">
            <DirectoryInput
              v-model="scriptsDir"
              class="min-w-0 flex-1"
              input-class="h-[22px] px-1.5 text-[9.5px]"
              :icon-size="10"
              :readonly="locked"
              dialog-title="选择 Python 脚本目录"
              :initial-dir="resolvedDir || settings.resolvedPythonScriptsDir"
              :placeholder="resolvedDir || '留空自动分配本节点独立目录'"
              :title="resolvedDir || '每个 Python 脚本节点默认拥有独立子目录，互不共用'"
              @change="refreshFromDisk(false)"
            />
            <button
              type="button"
              class="nodrag nopan flex size-[22px] shrink-0 items-center justify-center rounded bg-[var(--overlay-soft)] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              title="从目录重新扫描 .py 脚本"
              :disabled="loadingDir"
              @mousedown.stop
              @click.stop="refreshFromDisk(false)"
            >
              <RefreshCw :size="9.5" :class="loadingDir ? 'animate-spin-slow' : ''" />
            </button>
          </div>
        </div>

        <!-- 顶部统计 -->
        <div class="flex shrink-0 items-center justify-between gap-1 text-[9px]">
          <div class="flex items-center gap-1.5 text-ui-400">
            <span class="mono">共 {{ scripts.length }} 个脚本</span>
            <span
              v-if="locked"
              class="inline-flex items-center gap-0.5 rounded bg-warn/15 px-1.5 py-[1px] text-warn"
              title="脚本库已锁定：智能体仅可执行，禁止新建/修改/删除"
            >
              <Lock :size="8.5" />
              仅可执行
            </span>
          </div>

          <button
            type="button"
            class="nodrag nopan inline-flex items-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[9px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
            title="在文件资源管理器中打开脚本目录"
            @mousedown.stop
            @click.stop="revealInExplorer()"
          >
            <FolderOpen :size="9.5" />
            <span>打开目录</span>
          </button>
        </div>

        <!-- 脚本列表 -->
        <div
          class="nodrag nopan flex flex-col gap-1 overflow-y-auto rounded-lg bg-ui-950/75 p-1.5"
          :class="data.height ? 'min-h-[100px] flex-1' : 'max-h-[220px] min-h-[100px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div
            v-if="scripts.length === 0"
            class="flex flex-1 flex-col items-center justify-center py-4 text-center text-[10px] text-ui-500"
          >
            <div>当前目录暂无 .py 脚本</div>
            <div class="mt-0.5 text-[9px] text-ui-600">
              放入脚本目录后刷新，或连入智能体自动创建
            </div>
          </div>

          <div
            v-for="item in scripts"
            :key="item.id"
            class="group/py flex items-center justify-between gap-1.5 rounded-md bg-ui-900/75 px-2 py-1.5 transition hover:bg-ui-900"
          >
            <button
              type="button"
              class="min-w-0 flex-1 text-left"
              @click.stop="openPreviewModal(item)"
            >
              <div class="flex items-center gap-1.5">
                <Terminal :size="10" class="shrink-0 text-amber-400" />
                <span class="mono truncate text-[10.5px] font-medium text-ui-100">
                  {{ item.name }}
                </span>
              </div>
              <div
                v-if="item.description"
                class="mt-0.5 truncate text-[9px] text-ui-400"
              >
                {{ item.description }}
              </div>
            </button>

            <div class="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
                title="预览代码"
                @click.stop="openPreviewModal(item)"
              >
                <Eye :size="10" />
              </button>
              <button
                type="button"
                class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-amber-300"
                title="在文件资源管理器中显示文件"
                @click.stop="revealInExplorer(item.name)"
              >
                <FileCode2 :size="10" />
              </button>
              <button
                v-if="!locked"
                type="button"
                class="flex size-5 items-center justify-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-danger"
                title="删除脚本"
                @click.stop="removeScript(item)"
              >
                <Trash2 :size="10" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Python 脚本 Markdown 预览弹窗 -->
      <Teleport to="body">
        <div
          v-if="modalOpen"
          class="fixed inset-0 z-[10000] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          @mousedown.stop
          @click.self="closeModal"
        >
          <div
            class="flex max-h-[86vh] w-full max-w-[680px] flex-col overflow-hidden rounded-2xl bg-ui-900 shadow-float"
            @mousedown.stop
          >
            <!-- 弹窗头部 -->
            <div class="flex shrink-0 items-center justify-between px-4 py-3">
              <div class="flex min-w-0 items-center gap-2">
                <span class="flex size-6 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300">
                  <Terminal :size="13" />
                </span>
                <div class="min-w-0">
                  <div class="truncate text-[13px] font-medium text-ui-100">
                    {{ previewName || 'Python 脚本' }}
                  </div>
                  <div class="mono max-w-[400px] truncate text-[10px] text-ui-500" :title="resolvedDir">
                    {{ resolvedDir || '全局默认目录' }}
                  </div>
                </div>
              </div>

              <div class="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  class="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--overlay-soft)] px-2.5 text-[11px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-amber-300"
                  title="在文件资源管理器中定位该文件"
                  @click="revealInExplorer(previewName)"
                >
                  <FileCode2 :size="12" />
                  <span>打开所在位置</span>
                </button>
                <button
                  type="button"
                  class="flex size-6 items-center justify-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click="closeModal"
                >
                  <X :size="14" />
                </button>
              </div>
            </div>

            <!-- 弹窗正文：Markdown ```python 代码预览 -->
            <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 pb-4">
              <div v-if="previewDesc" class="rounded-lg bg-ui-950/60 px-3 py-1.5 text-[11px] text-ui-300">
                {{ previewDesc }}
              </div>

              <div class="py-md-preview select-text overflow-auto rounded-xl bg-ui-950 p-1">
                <MarkdownRenderer :source="previewMarkdown" />
              </div>
            </div>

            <!-- 弹窗底部 -->
            <div class="flex shrink-0 items-center justify-end gap-2 bg-ui-950/60 px-4 py-2.5">
              <button type="button" class="btn h-[28px] px-3 text-[11.5px]" @click="closeModal">
                关闭
              </button>
            </div>
          </div>
        </div>
      </Teleport>
    </template>
  </BaseNode>
</template>

<style scoped>
.py-md-preview :deep(pre) {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre;
  overflow-x: auto;
  color: var(--color-ui-200);
}
.py-md-preview :deep(code) {
  font-family: inherit;
}
</style>
