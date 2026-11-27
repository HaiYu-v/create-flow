<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  Code2,
  FolderOpen,
  LoaderCircle,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
  X,
} from '@lucide/vue'
import BaseNode from './BaseNode.vue'
import DirectoryInput from '@/components/DirectoryInput.vue'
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
    const q = scriptsDir.value.trim()
      ? `?dir=${encodeURIComponent(scriptsDir.value.trim())}`
      : ''
    const resp = await fetch(`${settings.normalizedUrl}/api/python/scripts${q}`)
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

// Editor modal state
const modalOpen = ref(false)
const editingName = ref<string | null>(null)
const draftName = ref('')
const draftDesc = ref('')
const draftCode = ref('')
const saving = ref(false)
const running = ref(false)
const runOutput = ref<{ ok: boolean; stdout: string; stderr: string } | null>(null)

function openCreateModal() {
  if (locked.value) return
  editingName.value = null
  draftName.value = `script_${scripts.value.length + 1}.py`
  draftDesc.value = ''
  draftCode.value = '# -*- coding: utf-8 -*-\nimport sys\n\nprint("Hello from Python!")\n'
  runOutput.value = null
  modalOpen.value = true
}

function openEditModal(item: PyScriptItem) {
  editingName.value = item.name
  draftName.value = item.name
  draftDesc.value = item.description
  draftCode.value = item.code
  runOutput.value = null
  modalOpen.value = true
}

function closeModal() {
  if (running.value || saving.value) return
  modalOpen.value = false
}

async function commitModal() {
  if (locked.value || saving.value) return
  const name = draftName.value.trim()
  if (!name) {
    toast.push('warning', '脚本名称不能为空')
    return
  }
  saving.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/python/scripts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dir: scriptsDir.value.trim() || undefined,
        name,
        code: draftCode.value,
        description: draftDesc.value.trim(),
        previousName: editingName.value && editingName.value !== name ? editingName.value : undefined,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      dir?: string
      name?: string
      scripts?: PyScriptItem[]
      error?: string
    }
    if (!resp.ok) {
      throw new Error(data.error || `保存失败 (${resp.status})`)
    }
    if (data.dir) resolvedDir.value = data.dir
    if (Array.isArray(data.scripts)) {
      syncWidgetScripts(data.scripts)
    }
    modalOpen.value = false
    toast.push('success', `已保存脚本「${data.name || name}」`)
  } catch (err) {
    toast.push('error', '保存脚本失败', err instanceof Error ? err.message : String(err))
  } finally {
    saving.value = false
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

async function testRunScript(code: string, name: string) {
  if (!code.trim()) return
  running.value = true
  runOutput.value = null
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/python/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        dir: scriptsDir.value.trim() || undefined,
        timeoutMs: 30_000,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean
      stdout?: string
      stderr?: string
      error?: string
    }
    if (!resp.ok) {
      throw new Error(data.error || `执行失败 (${resp.status})`)
    }
    runOutput.value = {
      ok: Boolean(data.ok),
      stdout: data.stdout ?? '',
      stderr: data.stderr ?? '',
    }
    if (!modalOpen.value) {
      toast.push(
        data.ok ? 'success' : 'error',
        `脚本「${name}」${data.ok ? '运行成功' : '运行失败'}`,
        (data.ok ? data.stdout : data.stderr || data.stdout)?.slice(0, 120),
      )
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    runOutput.value = { ok: false, stdout: '', stderr: msg }
    if (!modalOpen.value) toast.push('error', '脚本运行失败', msg)
  } finally {
    running.value = false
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
              {{ scriptsDir.trim() ? '自定义' : '全局默认' }}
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
              :placeholder="settings.resolvedPythonScriptsDir || settings.pythonScriptsDir || '留空使用全局设置目录'"
              :title="resolvedDir || '留空则使用「设置 → 执行 → Python 脚本目录」'"
              @change="refreshFromDisk(false)"
            />
            <button
              type="button"
              class="nodrag nopan grid size-[22px] shrink-0 place-items-center rounded border border-line bg-ui-900 text-ui-400 transition hover:border-line-strong hover:text-ui-100"
              title="从目录重新扫描 .py 脚本"
              :disabled="loadingDir"
              @mousedown.stop
              @click.stop="refreshFromDisk(false)"
            >
              <RefreshCw :size="9.5" :class="loadingDir ? 'animate-spin-slow' : ''" />
            </button>
          </div>
        </div>

        <!-- 顶部栏 -->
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
            v-if="!locked"
            type="button"
            class="nodrag nopan inline-flex items-center gap-0.5 rounded border border-line bg-ui-900 px-1.5 py-0.5 text-[9px] text-ui-300 transition hover:border-accent/60 hover:text-accent-hi"
            @mousedown.stop
            @click.stop="openCreateModal"
          >
            <Plus :size="9.5" />
            <span>新建脚本</span>
          </button>
        </div>

        <!-- 脚本列表 -->
        <div
          class="nodrag nopan flex flex-col gap-1 overflow-y-auto rounded-lg border border-line bg-ui-950/75 p-1.5"
          :class="data.height ? 'min-h-[100px] flex-1' : 'max-h-[220px] min-h-[100px]'"
          @mousedown.stop
          @wheel.stop
        >
          <div
            v-if="scripts.length === 0"
            class="grid flex-1 place-items-center py-4 text-center text-[10px] text-ui-500"
          >
            <div>
              <div>当前目录暂无 .py 脚本</div>
              <div class="mt-0.5 text-[9px] text-ui-600">
                可手动新建，或连入「ReAct」由 AI 自动创建与维护
              </div>
            </div>
          </div>

          <div
            v-for="item in scripts"
            :key="item.id"
            class="group/py flex items-center justify-between gap-1.5 rounded-md border border-line/80 bg-ui-900/75 px-2 py-1.5 transition hover:border-line-strong"
          >
            <button
              type="button"
              class="min-w-0 flex-1 text-left"
              @click.stop="openEditModal(item)"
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
                class="grid size-5 place-items-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-emerald-400"
                title="试运行脚本"
                :disabled="running"
                @click.stop="testRunScript(item.code, item.name)"
              >
                <Play :size="10" />
              </button>
              <button
                type="button"
                class="grid size-5 place-items-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-accent-hi"
                :title="locked ? '查看源码（已锁定只读）' : '编辑源码'"
                @click.stop="openEditModal(item)"
              >
                <Code2 :size="10" />
              </button>
              <button
                v-if="!locked"
                type="button"
                class="grid size-5 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-danger"
                title="删除脚本"
                @click.stop="removeScript(item)"
              >
                <Trash2 :size="10" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Python 脚本编辑/查看弹窗 -->
      <Teleport to="body">
        <div
          v-if="modalOpen"
          class="fixed inset-0 z-[10000] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          @mousedown.stop
          @click.self="closeModal"
        >
          <div
            class="flex max-h-[86vh] w-full max-w-[600px] flex-col overflow-hidden rounded-2xl border border-line-strong bg-ui-900 shadow-float"
            @mousedown.stop
          >
            <div class="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
              <div class="flex items-center gap-2">
                <span class="grid size-6 place-items-center rounded-lg bg-amber-500/15 text-amber-300">
                  <Terminal :size="13" />
                </span>
                <div>
                  <div class="text-[13px] font-medium text-ui-100">
                    {{ locked ? '查看 Python 脚本（已锁定只读）' : editingName ? '编辑 Python 脚本' : '新建 Python 脚本' }}
                  </div>
                  <div class="mono max-w-[440px] truncate text-[10px] text-ui-500" :title="resolvedDir">
                    目录：{{ resolvedDir || '全局默认目录' }}
                  </div>
                </div>
              </div>
              <button
                type="button"
                class="grid size-6 place-items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                @click="closeModal"
              >
                <X :size="14" />
              </button>
            </div>

            <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
              <div class="grid grid-cols-[180px_minmax(0,1fr)] gap-2">
                <div class="space-y-1">
                  <label class="text-[11px] text-ui-400">脚本名称</label>
                  <input
                    v-model="draftName"
                    :readonly="locked"
                    class="field mono h-[30px] w-full px-2 text-[11.5px]"
                    placeholder="parse_data.py"
                    spellcheck="false"
                  />
                </div>
                <div class="space-y-1">
                  <label class="text-[11px] text-ui-400">功能说明（写入文件头注释，供智能体理解）</label>
                  <input
                    v-model="draftDesc"
                    :readonly="locked"
                    class="field h-[30px] w-full px-2 text-[11.5px]"
                    placeholder="例如：清洗 JSON 数据并统计词频"
                  />
                </div>
              </div>

              <div class="space-y-1">
                <label class="text-[11px] text-ui-400">Python 源码</label>
                <textarea
                  v-model="draftCode"
                  :readonly="locked"
                  rows="12"
                  spellcheck="false"
                  class="field mono !h-auto min-h-[220px] w-full resize-y px-2.5 py-2 text-[11.5px] leading-relaxed"
                  placeholder="编写 Python 代码…"
                />
              </div>

              <div
                v-if="runOutput"
                class="rounded-lg border p-2.5"
                :class="
                  runOutput.ok
                    ? 'border-emerald-500/35 bg-emerald-500/8'
                    : 'border-danger/35 bg-danger/8'
                "
              >
                <div class="mb-1 text-[10.5px] font-medium" :class="runOutput.ok ? 'text-emerald-400' : 'text-danger'">
                  {{ runOutput.ok ? '运行成功' : '运行失败' }}
                </div>
                <pre
                  v-if="runOutput.stdout"
                  class="mono m-0 max-h-[120px] overflow-auto whitespace-pre-wrap break-all text-[10.5px] text-ui-200"
                >{{ runOutput.stdout }}</pre>
                <pre
                  v-if="runOutput.stderr"
                  class="mono mt-1 max-h-[120px] overflow-auto whitespace-pre-wrap break-all text-[10.5px] text-danger"
                >{{ runOutput.stderr }}</pre>
              </div>
            </div>

            <div class="flex shrink-0 items-center justify-between border-t border-line bg-ui-950/60 px-4 py-2.5">
              <button
                type="button"
                class="btn h-[28px] px-3 text-[11.5px]"
                :disabled="running || !draftCode.trim()"
                @click="testRunScript(draftCode, draftName)"
              >
                <LoaderCircle v-if="running" :size="12" class="animate-spin-slow" />
                <Play v-else :size="12" />
                <span>{{ running ? '运行中…' : '试运行' }}</span>
              </button>

              <div class="flex items-center gap-2">
                <button type="button" class="btn h-[28px] px-3 text-[11.5px]" @click="closeModal">
                  {{ locked ? '关闭' : '取消' }}
                </button>
                <button
                  v-if="!locked"
                  type="button"
                  class="btn btn-primary h-[28px] px-3 text-[11.5px]"
                  :disabled="saving"
                  @click="commitModal"
                >
                  {{ saving ? '保存中…' : '保存脚本' }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </Teleport>
    </template>
  </BaseNode>
</template>
