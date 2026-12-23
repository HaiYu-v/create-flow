<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RefreshCw, Terminal } from '@lucide/vue'
import DirectoryInput from '@/components/DirectoryInput.vue'
import {
  detectLocalClis,
  fetchCliModels,
  fetchCliSessions,
  type CliModelInfo,
  type CliSessionInfo,
  type DetectedCli,
} from '@/services/cloudApi'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { CliConfig, CliSessionMode, CliToolId, ModelProvider } from '@/types/model'

const props = withDefaults(
  defineProps<{
    draft?: ModelProvider
    cli?: CliConfig
    errors?: Record<string, string>
    showName?: boolean
    showHint?: boolean
    showSession?: boolean
  }>(),
  {
    errors: () => ({}),
    showName: true,
    showHint: true,
    showSession: true,
  },
)

const activeCli = computed<CliConfig | null>(() => props.cli ?? props.draft?.cli ?? null)

const settings = useSettingsStore()
const toast = useToastStore()

const detected = ref<DetectedCli[]>([])
const sessions = ref<CliSessionInfo[]>([])
const cliModels = ref<CliModelInfo[]>([])
const loadingSessions = ref(false)
const loadingModels = ref(false)
let modelReqSeq = 0

const hasGroupedModels = computed(() => cliModels.value.some((m) => Boolean(m.group)))
const groupedModels = computed(() => {
  const map = new Map<string, CliModelInfo[]>()
  for (const m of cliModels.value) {
    const key = m.group || '默认'
    const list = map.get(key) ?? []
    list.push(m)
    map.set(key, list)
  }
  return Array.from(map.entries()).map(([group, list]) => ({ group, list }))
})

const TOOL_PRESETS: Array<{ tool: CliToolId; label: string; command: string; displayName: string }> = [
  { tool: 'agy', label: 'Antigravity (agy)', command: 'agy', displayName: 'Antigravity CLI' },
  { tool: 'codex', label: 'OpenAI Codex (codex)', command: 'codex', displayName: 'Codex CLI' },
  { tool: 'dsh', label: 'DSH (dsh)', command: 'dsh', displayName: 'DSH CLI' },
  { tool: 'custom', label: '自定义 CLI', command: '', displayName: '自定义 CLI' },
]

const SESSION_MODES: Array<{ id: CliSessionMode; label: string }> = [
  { id: 'new', label: '新建会话' },
  { id: 'continue', label: '继续最近会话' },
  { id: 'specific', label: '指定会话' },
]

const EFFORT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '默认' },
  { value: 'none', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'xhigh', label: '超高' },
  { value: 'max', label: '极高' },
]

function ensureCli(): CliConfig {
  if (props.cli) {
    if (props.cli.model === undefined) props.cli.model = ''
    if (props.cli.reasoningEffort === undefined) props.cli.reasoningEffort = ''
    return props.cli
  }
  if (!props.draft!.cli) {
    props.draft!.cli = {
      tool: 'agy',
      command: 'agy',
      model: '',
      reasoningEffort: '',
      sessionMode: 'new',
      sessionId: '',
      extraArgs: '',
      cwd: '',
    }
  } else {
    if (props.draft!.cli.model === undefined) props.draft!.cli.model = ''
    if (props.draft!.cli.reasoningEffort === undefined) props.draft!.cli.reasoningEffort = ''
  }
  return props.draft!.cli
}

function isAvailable(tool: CliToolId): boolean | null {
  if (tool === 'custom') return null
  const found = detected.value.find((item) => item.tool === tool)
  return found ? found.available : null
}

function selectTool(tool: CliToolId) {
  const cli = ensureCli()
  const preset = TOOL_PRESETS.find((item) => item.tool === tool)
  cli.tool = tool
  if (preset && tool !== 'custom') {
    cli.command = preset.command
    if (props.draft) {
      if (!props.draft.name || TOOL_PRESETS.some((p) => p.displayName === props.draft!.name)) {
        props.draft.name = preset.displayName
      }
      if (props.draft.models[0]) {
        props.draft.models[0].id = `cli:${props.draft.id}`
        props.draft.models[0].name = preset.displayName
      }
    }
  }
  cli.model = ''
  cli.sessionId = ''
}

async function loadModels(showToast = false) {
  const cli = ensureCli()
  if (cli.tool === 'custom') {
    cliModels.value = []
    return
  }
  const reqId = ++modelReqSeq
  loadingModels.value = true
  try {
    const list = await fetchCliModels(settings.normalizedUrl, cli.tool, cli.command)
    if (reqId !== modelReqSeq) return
    cliModels.value = list
    if (showToast) {
      if (list.length > 0) {
        toast.push('success', `已刷新 ${list.length} 个模型`)
      } else {
        toast.push('info', '未获取到可用模型，请确认该 CLI 已安装并登录')
      }
    }
  } catch (err) {
    if (reqId !== modelReqSeq) return
    if (showToast) {
      toast.push('error', '刷新模型失败', err instanceof Error ? err.message : String(err))
    }
  } finally {
    if (reqId === modelReqSeq) {
      loadingModels.value = false
    }
  }
}

async function loadSessions() {
  const cli = ensureCli()
  loadingSessions.value = true
  try {
    sessions.value = await fetchCliSessions(settings.normalizedUrl, cli.tool)
    if (cli.sessionMode === 'specific' && !cli.sessionId && sessions.value.length > 0) {
      cli.sessionId = sessions.value[0].id
    }
  } finally {
    loadingSessions.value = false
  }
}

function formatDate(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

onMounted(async () => {
  const cli = ensureCli()
  detected.value = await detectLocalClis(settings.normalizedUrl)
  void loadModels()
  if (cli.sessionMode === 'specific') {
    void loadSessions()
  }
})

watch(
  () => activeCli.value?.sessionMode,
  (mode) => {
    if (mode === 'specific') {
      void loadSessions()
    }
  },
)

watch(
  () => activeCli.value?.tool,
  (tool, prev) => {
    if (!tool || tool === prev) return
    void loadModels()
    if (activeCli.value?.sessionMode === 'specific') {
      void loadSessions()
    }
  },
)
</script>

<template>
  <div v-if="activeCli" class="space-y-2.5">
    <div>
      <span class="label-cap mb-1 block">选择本地 CLI 工具</span>
      <div class="grid grid-cols-2 gap-1.5">
        <button
          v-for="preset in TOOL_PRESETS"
          :key="preset.tool"
          type="button"
          class="flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition"
          :class="
            activeCli.tool === preset.tool
              ? 'border-accent/60 bg-accent/10 text-ui-100'
              : 'border-line bg-ui-950/60 text-ui-300 hover:border-line-strong'
          "
          @click="selectTool(preset.tool)"
        >
          <span class="flex min-w-0 items-center gap-1.5">
            <Terminal :size="11" class="shrink-0 text-ui-400" />
            <span class="truncate">{{ preset.label }}</span>
          </span>
          <span
            v-if="isAvailable(preset.tool) === true"
            class="shrink-0 rounded bg-success/15 px-1 py-[1px] text-[8.5px] text-success"
          >
            已安装
          </span>
          <span
            v-else-if="isAvailable(preset.tool) === false"
            class="shrink-0 rounded bg-ui-800 px-1 py-[1px] text-[8.5px] text-ui-500"
          >
            未检测到
          </span>
        </button>
      </div>
    </div>

    <div :class="showName && draft ? 'grid grid-cols-2 gap-2' : ''">
      <div v-if="showName && draft" class="block">
        <span class="label-cap mb-1 block">显示名称</span>
        <a-input
          v-model:value="draft.name"
          size="small"
          class="w-full"
          placeholder="例如：Antigravity CLI"
          :spellcheck="false"
        />
        <span v-if="errors.name" class="mt-1 block text-[10px] text-danger">{{ errors.name }}</span>
      </div>

      <div class="block">
        <span class="label-cap mb-1 block">执行命令 / 路径</span>
        <a-input
          v-model:value="activeCli.command"
          size="small"
          class="mono w-full"
          placeholder="agy / codex / dsh"
          :spellcheck="false"
        />
        <span v-if="errors.cliCommand" class="mt-1 block text-[10px] text-danger">
          {{ errors.cliCommand }}
        </span>
      </div>
    </div>

    <div class="space-y-1.5">
      <div class="flex items-center justify-between">
        <span class="label-cap">选择模型</span>
        <a-button
          v-if="activeCli.tool !== 'custom'"
          type="text"
          size="small"
          :loading="loadingModels"
          class="inline-flex h-auto items-center gap-1 px-1 text-[10px] text-ui-400 hover:text-ui-100"
          @click="loadModels(true)"
        >
          <template v-if="!loadingModels" #icon><RefreshCw :size="10" /></template>
          {{ loadingModels ? '刷新中…' : '刷新模型列表' }}
        </a-button>
      </div>

      <a-select
        v-if="cliModels.length > 0"
        v-model:value="activeCli.model"
        size="small"
        class="w-full"
        show-search
        option-filter-prop="label"
      >
        <a-select-option value="" label="使用 CLI 默认模型">使用 CLI 默认模型</a-select-option>
        <template v-if="hasGroupedModels">
          <a-select-opt-group v-for="g in groupedModels" :key="g.group" :label="g.group">
            <a-select-option v-for="m in g.list" :key="m.id" :value="m.id" :label="m.name">
              {{ m.name }}
            </a-select-option>
          </a-select-opt-group>
        </template>
        <template v-else>
          <a-select-option v-for="m in cliModels" :key="m.id" :value="m.id" :label="m.name">
            {{ m.name }}
          </a-select-option>
        </template>
      </a-select>

      <a-input
        v-model:value="activeCli.model"
        size="small"
        class="mono w-full"
        :placeholder="
          loadingModels
            ? '正在获取 CLI 模型列表…'
            : activeCli.tool === 'custom'
              ? '模型 ID（可在附加参数中用 {model} 引用）'
              : '留空使用 CLI 默认模型，或手动输入模型 ID'
        "
        :spellcheck="false"
      />
    </div>

    <!-- 思考强度 -->
    <div>
      <span class="label-cap mb-1 block">思考强度</span>
      <a-radio-group
        v-model:value="activeCli.reasoningEffort"
        size="small"
        button-style="solid"
        class="flex w-full"
      >
        <a-radio-button
          v-for="opt in EFFORT_OPTIONS"
          :key="opt.value || 'default'"
          :value="opt.value"
          class="flex-1 px-0 text-center text-[10px]"
        >
          {{ opt.label }}
        </a-radio-button>
      </a-radio-group>
    </div>

    <div v-if="showSession">
      <span class="label-cap mb-1 block">会话模式</span>
      <a-radio-group
        v-model:value="activeCli.sessionMode"
        size="small"
        button-style="solid"
        class="flex w-full"
      >
        <a-radio-button
          v-for="m in SESSION_MODES"
          :key="m.id"
          :value="m.id"
          class="flex-1 text-center text-[10.5px]"
        >
          {{ m.label }}
        </a-radio-button>
      </a-radio-group>
    </div>

    <div v-if="showSession && activeCli.sessionMode === 'specific'" class="space-y-1.5">
      <div class="flex items-center justify-between">
        <span class="label-cap">选择会话</span>
        <a-button
          type="text"
          size="small"
          :loading="loadingSessions"
          class="inline-flex h-auto items-center gap-1 px-1 text-[10px] text-ui-400 hover:text-ui-100"
          @click="loadSessions"
        >
          <template v-if="!loadingSessions" #icon><RefreshCw :size="10" /></template>
          刷新会话列表
        </a-button>
      </div>

      <a-select
        v-if="sessions.length > 0"
        v-model:value="activeCli.sessionId"
        size="small"
        class="w-full"
        show-search
      >
        <a-select-option v-for="s in sessions" :key="s.id" :value="s.id">
          [{{ formatDate(s.updatedAt) }}] {{ s.title }}
        </a-select-option>
      </a-select>

      <a-input
        v-model:value="activeCli.sessionId"
        size="small"
        class="mono w-full"
        placeholder="或手动输入会话 ID（UUID）"
        :spellcheck="false"
      />
    </div>

    <div class="space-y-2">
      <div class="block">
        <span class="label-cap mb-1 block">工作目录</span>
        <DirectoryInput
          :model-value="activeCli.cwd ?? ''"
          placeholder="留空则使用默认素材目录"
          dialog-title="选择 CLI 工作目录"
          input-class="text-[10.5px]"
          @update:model-value="(val: string) => { if (activeCli) activeCli.cwd = val }"
        />
      </div>

      <div class="block">
        <span class="label-cap mb-1 block">附加参数（可选）</span>
        <a-input
          v-model:value="activeCli.extraArgs"
          size="small"
          class="mono w-full"
          placeholder="如 --model ..."
          :spellcheck="false"
        />
      </div>
    </div>

    <p v-if="showHint && draft" class="text-[10px] leading-relaxed text-ui-500">
      保存后会以文本模型「{{ draft.models[0]?.name || draft.name || 'CLI' }}」出现在节点的模型下拉框中，执行时直接调用本地 CLI 并把输出流式返回给下游节点。
    </p>
  </div>
</template>
