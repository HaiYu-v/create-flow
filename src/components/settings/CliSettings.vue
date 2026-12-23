<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ChevronDown, Plus, RefreshCw, Terminal, Trash2, X } from '@lucide/vue'
import { newProviderId } from '@/data/modelCatalog'
import {
  detectLocalClis,
  fetchCliModels,
  fetchCliSessions,
  type CliModelInfo,
  type CliSessionInfo,
  type DetectedCli,
} from '@/services/cloudApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { CliSessionMode, CliToolId, ModelProvider } from '@/types/model'

const models = useModelStore()
const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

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

const detected = ref<DetectedCli[]>([])
const expandedTool = ref<CliToolId | null>(null)
const addingCli = ref(false)

/** Currently edited or newly added session draft (scoped under a specific CLI tool). */
const editingSessionId = ref<string | null>(null)
const addingSessionForTool = ref<CliToolId | null>(null)
const draft = ref<ModelProvider | null>(null)
const errors = ref<Record<string, string>>({})

const cliModels = ref<CliModelInfo[]>([])
const cliSessions = ref<CliSessionInfo[]>([])
const loadingModels = ref(false)
const loadingSessions = ref(false)

interface CliToolGroup {
  tool: CliToolId
  label: string
  defaultCommand: string
  sessions: ModelProvider[]
}

const cliGroups = computed<CliToolGroup[]>(() => {
  const byTool = new Map<CliToolId, ModelProvider[]>()
  for (const p of models.providers) {
    if (p.protocol !== 'local-cli') continue
    const tool: CliToolId = p.cli?.tool ?? 'custom'
    const list = byTool.get(tool) ?? []
    list.push(p)
    byTool.set(tool, list)
  }
  const order: CliToolId[] = ['agy', 'codex', 'dsh', 'custom']
  return order
    .filter((tool) => (byTool.get(tool)?.length ?? 0) > 0)
    .map((tool) => {
      const preset = TOOL_PRESETS.find((t) => t.tool === tool)!
      return {
        tool,
        label: preset.displayName,
        defaultCommand: preset.command,
        sessions: byTool.get(tool)!,
      }
    })
})

const addedTools = computed(() => new Set(cliGroups.value.map((g) => g.tool)))

const addablePresets = computed(() =>
  TOOL_PRESETS.filter((p) => p.tool === 'custom' || !addedTools.value.has(p.tool)),
)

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

function isAvailable(tool: CliToolId): boolean | null {
  if (tool === 'custom') return null
  const found = detected.value.find((item) => item.tool === tool)
  return found ? found.available : null
}

function clone(provider: ModelProvider): ModelProvider {
  return {
    ...provider,
    cli: provider.cli ? { ...provider.cli } : undefined,
    models: provider.models.map((m) => ({
      ...m,
      input: { ...m.input },
      imageCaps: m.imageCaps ? { ...m.imageCaps } : undefined,
      reasoningEfforts: m.reasoningEfforts?.map((e) => ({ ...e })) ?? null,
    })),
  }
}

function uniqueId(base: string): string {
  if (models.idAvailable(base)) return base
  let index = 2
  while (!models.idAvailable(`${base}-${index}`)) index += 1
  return `${base}-${index}`
}

async function loadMetaForTool(tool: CliToolId, needSessions: boolean) {
  if (tool === 'custom') {
    cliModels.value = []
    cliSessions.value = []
    return
  }
  loadingModels.value = true
  const tasks: Promise<void>[] = [
    fetchCliModels(settings.normalizedUrl, tool)
      .then((list) => {
        cliModels.value = list
      })
      .finally(() => {
        loadingModels.value = false
      }),
  ]
  if (needSessions) {
    loadingSessions.value = true
    tasks.push(
      fetchCliSessions(settings.normalizedUrl, tool)
        .then((list) => {
          cliSessions.value = list
          if (draft.value?.cli?.sessionMode === 'specific' && !draft.value.cli.sessionId && list.length > 0) {
            draft.value.cli.sessionId = list[0].id
          }
        })
        .finally(() => {
          loadingSessions.value = false
        }),
    )
  }
  await Promise.all(tasks)
}

async function refreshModels() {
  if (!draft.value?.cli || loadingModels.value) return
  loadingModels.value = true
  try {
    const list = await fetchCliModels(
      settings.normalizedUrl,
      draft.value.cli.tool,
      draft.value.cli.command,
    )
    cliModels.value = list
    if (list.length > 0) {
      toast.push('success', `已刷新 ${list.length} 个模型`)
    } else {
      toast.push('info', '未获取到可用模型，请确认该 CLI 已安装并登录')
    }
  } catch (err) {
    toast.push('error', '刷新模型失败', err instanceof Error ? err.message : String(err))
  } finally {
    loadingModels.value = false
  }
}

async function refreshSessions() {
  if (!draft.value?.cli) return
  loadingSessions.value = true
  try {
    cliSessions.value = await fetchCliSessions(settings.normalizedUrl, draft.value.cli.tool)
    if (draft.value.cli.sessionMode === 'specific' && !draft.value.cli.sessionId && cliSessions.value.length > 0) {
      draft.value.cli.sessionId = cliSessions.value[0].id
    }
  } finally {
    loadingSessions.value = false
  }
}

function closeDraft() {
  draft.value = null
  editingSessionId.value = null
  addingSessionForTool.value = null
  addingCli.value = false
  errors.value = {}
}

function toggleGroup(tool: CliToolId) {
  if (expandedTool.value === tool) {
    expandedTool.value = null
    closeDraft()
  } else {
    expandedTool.value = tool
    closeDraft()
  }
}

function openAddCli() {
  closeDraft()
  addingCli.value = true
}

function startNewSessionDraft(tool: CliToolId, initialName?: string) {
  const preset = TOOL_PRESETS.find((t) => t.tool === tool)!
  const existingGroup = cliGroups.value.find((g) => g.tool === tool)
  const inheritedCmd = existingGroup?.sessions[0]?.cli?.command || preset.command
  const seq = (existingGroup?.sessions.length ?? 0) + 1
  const route = uniqueId(`cli-${tool}-${newProviderId().slice(-4)}`)
  const name = initialName || (seq === 1 ? preset.displayName : `${preset.displayName} 会话 ${seq}`)

  addingCli.value = false
  expandedTool.value = tool
  editingSessionId.value = null
  addingSessionForTool.value = tool
  errors.value = {}
  draft.value = {
    id: route,
    name,
    protocol: 'local-cli',
    baseURL: '',
    apiKeyEnv: '',
    cli: {
      tool,
      command: inheritedCmd,
      model: '',
      sessionMode: 'new',
      sessionId: '',
      extraArgs: '',
      cwd: '',
    },
    models: [
      {
        id: `cli:${route}`,
        name,
        contextWindow: '',
        maxTokens: '',
        input: { text: true, image: false },
        outImage: false,
        reasoningEfforts: null,
      },
    ],
  }
  void loadMetaForTool(tool, false)
}

function openEditSession(provider: ModelProvider) {
  const tool: CliToolId = provider.cli?.tool ?? 'custom'
  addingCli.value = false
  addingSessionForTool.value = null
  expandedTool.value = tool
  editingSessionId.value = provider.id
  errors.value = {}
  const copy = clone(provider)
  if (!copy.cli) {
    copy.cli = { tool, command: tool === 'custom' ? '' : tool, model: '', sessionMode: 'new', sessionId: '' }
  } else if (copy.cli.model === undefined) {
    copy.cli.model = ''
  }
  draft.value = copy
  void loadMetaForTool(tool, copy.cli.sessionMode === 'specific')
}

function setSessionMode(mode: CliSessionMode) {
  if (!draft.value?.cli) return
  draft.value.cli.sessionMode = mode
  if (mode === 'specific') {
    void refreshSessions()
  }
}

function validate(): boolean {
  const current = draft.value
  if (!current) return false
  const next: Record<string, string> = {}
  if (!current.name.trim()) next.name = '会话名称不能为空。'
  if (!current.cli?.command?.trim()) next.cliCommand = '请输入 CLI 命令或路径。'
  errors.value = next
  return Object.keys(next).length === 0
}

function saveDraft() {
  if (!draft.value || !validate()) return
  const current = draft.value
  const label = current.name.trim()
  current.name = label
  if (current.models[0]) {
    current.models[0].id = current.models[0].id || `cli:${current.id}`
    current.models[0].name = label
  } else {
    current.models = [
      {
        id: `cli:${current.id}`,
        name: label,
        contextWindow: '',
        maxTokens: '',
        input: { text: true, image: false },
        outImage: false,
        reasoningEfforts: null,
      },
    ]
  }
  models.saveProvider(current)
  toast.push('success', `已保存会话「${label}」`)
  const keepTool = current.cli?.tool ?? null
  closeDraft()
  expandedTool.value = keepTool
}

async function removeSession(provider: ModelProvider) {
  const ok = await confirm.ask({
    title: `删除会话「${provider.name}」？`,
    message: '删除后将从节点下拉列表中移除该会话配置，不会删除本机 CLI 聊天记录。',
    confirmLabel: '删除会话',
  })
  if (!ok) return
  models.removeProvider(provider.id)
  if (editingSessionId.value === provider.id) closeDraft()
  toast.push('info', `已删除会话「${provider.name}」`)
}

async function removeCliGroup(group: CliToolGroup) {
  const ok = await confirm.ask({
    title: `移除 ${group.label}？`,
    message: `将移除 ${group.label} 下的全部 ${group.sessions.length} 个会话配置，不会影响本机 CLI 工具本身。`,
    confirmLabel: `移除 ${group.label}`,
  })
  if (!ok) return
  for (const s of group.sessions) {
    models.removeProvider(s.id)
  }
  if (expandedTool.value === group.tool) {
    expandedTool.value = null
    closeDraft()
  }
  toast.push('info', `已移除 ${group.label}`)
}

function sessionModeLabel(mode?: string): string {
  if (mode === 'continue') return '继续最近'
  if (mode === 'specific') return '指定会话'
  return '新建会话'
}

function shortModelLabel(model?: string): string {
  if (!model?.trim()) return ''
  const idx = model.indexOf('::')
  return idx > 0 ? model.slice(idx + 2) : model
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
  detected.value = await detectLocalClis(settings.normalizedUrl)
})
</script>

<template>
  <div>
    <div class="flex items-center gap-1.5 text-[12.5px] font-medium text-ui-100">
      <Terminal :size="13" class="text-accent-hi" />
      <span>本地 CLI</span>
    </div>
    <p class="mt-0.5 pb-3 text-[11px] leading-[18px] text-ui-500">
      每个本地 CLI 只需添加一次，展开后可在其下管理多个独立会话与模型配置。
    </p>

    <div class="border-t border-line">
      <div
        v-if="cliGroups.length === 0 && !addingCli && !draft"
        class="border-b border-line py-5 text-center text-[11px] text-ui-500"
      >
        暂未添加本地 CLI，点击下方按钮添加。
      </div>

      <template v-for="group in cliGroups" :key="group.tool">
        <!-- 一级：CLI 工具行 -->
        <div class="flex h-11 items-center gap-2.5 border-b border-line px-1">
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2 text-left"
            @click="toggleGroup(group.tool)"
          >
            <ChevronDown
              :size="12"
              class="shrink-0 text-ui-500 transition-transform"
              :class="expandedTool === group.tool ? '' : '-rotate-90'"
            />
            <Terminal :size="12.5" class="shrink-0 text-ui-400" />
            <span class="truncate text-[12.5px] font-medium text-ui-100">{{ group.label }}</span>
            <span class="mono shrink-0 rounded bg-accent/15 px-1.5 py-[1px] text-[9px] text-accent-hi">
              {{ group.tool }}
            </span>
            <span class="shrink-0 text-[10px] text-ui-500">
              {{ group.sessions.length }} 个会话
            </span>
          </button>

          <div class="flex shrink-0 items-center gap-2.5">
            <button
              class="text-[11px] text-accent-hi transition hover:underline"
              @click="startNewSessionDraft(group.tool)"
            >
              + 添加会话
            </button>
            <button
              class="text-[11px] text-ui-400 transition hover:text-ui-100"
              @click="toggleGroup(group.tool)"
            >
              {{ expandedTool === group.tool ? '收起' : '管理' }}
            </button>
            <button
              class="text-[11px] text-ui-500 transition hover:text-danger"
              @click="removeCliGroup(group)"
            >
              删除
            </button>
          </div>
        </div>

        <!-- 展开区：该 CLI 下的多个会话列表 + 会话编辑表单 -->
        <div
          v-if="expandedTool === group.tool"
          class="space-y-2 border-b border-line bg-[var(--overlay-faint)] px-2.5 py-2.5"
        >
          <!-- 二级：会话行列表 -->
          <div class="space-y-1">
            <template v-for="session in group.sessions" :key="session.id">
              <div
                class="flex h-9 items-center gap-2 rounded-lg border border-line bg-ui-900/70 px-2.5"
              >
                <span class="min-w-0 truncate text-[11.5px] text-ui-100">{{ session.name }}</span>
                <span
                  v-if="shortModelLabel(session.cli?.model)"
                  class="mono min-w-0 truncate rounded bg-[var(--overlay-soft)] px-1.5 py-[1px] text-[9.5px] text-ui-300"
                  :title="session.cli?.model"
                >
                  {{ shortModelLabel(session.cli?.model) }}
                </span>
                <span class="shrink-0 text-[9.5px] text-ui-500">
                  {{ sessionModeLabel(session.cli?.sessionMode) }}
                </span>

                <div class="ml-auto flex shrink-0 items-center gap-2">
                  <button
                    class="text-[10.5px] text-ui-400 transition hover:text-ui-100"
                    @click="editingSessionId === session.id ? closeDraft() : openEditSession(session)"
                  >
                    {{ editingSessionId === session.id ? '收起' : '编辑' }}
                  </button>
                  <button
                    class="grid size-5 place-items-center rounded text-ui-500 transition hover:bg-danger/15 hover:text-danger"
                    title="删除会话"
                    @click="removeSession(session)"
                  >
                    <Trash2 :size="11" />
                  </button>
                </div>
              </div>

              <!-- 行内编辑当前会话 -->
              <div
                v-if="editingSessionId === session.id && draft && draft.cli"
                class="space-y-2.5 rounded-lg border border-line-strong bg-ui-950/60 p-3"
              >
                <div class="flex items-center justify-between">
                  <span class="text-[11.5px] font-medium text-ui-100">编辑会话</span>
                  <button
                    class="grid size-5 place-items-center rounded text-ui-500 hover:text-ui-100"
                    @click="closeDraft"
                  >
                    <X :size="12" />
                  </button>
                </div>

                <a-form layout="vertical" class="space-y-2.5">
                <div class="grid grid-cols-2 gap-2">
                  <a-form-item label="会话显示名" class="mb-0">
                    <a-input
                      v-model:value="draft.name"
                      size="small"
                      placeholder="例如：历史故事"
                      :spellcheck="false"
                    />
                    <span v-if="errors.name" class="mt-1 block text-[10px] text-danger">{{ errors.name }}</span>
                  </a-form-item>
                  <a-form-item label="执行命令 / 路径" class="mb-0">
                    <a-input
                      v-model:value="draft.cli.command"
                      size="small"
                      class="mono w-full"
                      :spellcheck="false"
                    />
                    <span v-if="errors.cliCommand" class="mt-1 block text-[10px] text-danger">
                      {{ errors.cliCommand }}
                    </span>
                  </a-form-item>
                </div>

                <!-- 模型选择 -->
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between">
                    <span class="label-cap">选择模型</span>
                    <a-button
                      v-if="draft.cli.tool !== 'custom'"
                      type="text"
                      size="small"
                      :loading="loadingModels"
                      class="inline-flex h-auto items-center gap-1 px-1 text-[10px] text-ui-400 hover:text-ui-100"
                      @click="refreshModels"
                    >
                      <template v-if="!loadingModels" #icon><RefreshCw :size="10" /></template>
                      刷新模型
                    </a-button>
                  </div>
                  <a-select
                    v-if="cliModels.length > 0"
                    v-model:value="draft.cli.model"
                    size="small"
                    class="w-full"
                    show-search
                    option-filter-prop="label"
                  >
                    <a-select-option value="" label="使用 CLI 默认模型">使用 CLI 默认模型</a-select-option>
                    <template v-if="hasGroupedModels">
                      <a-select-opt-group v-for="g in groupedModels" :key="g.group" :label="g.group">
                        <a-select-option v-for="m in g.list" :key="m.id" :value="m.id" :label="m.name">{{ m.name }}</a-select-option>
                      </a-select-opt-group>
                    </template>
                    <template v-else>
                      <a-select-option v-for="m in cliModels" :key="m.id" :value="m.id" :label="m.name">{{ m.name }}</a-select-option>
                    </template>
                  </a-select>
                  <a-input
                    v-model:value="draft.cli.model"
                    size="small"
                    class="mono w-full"
                    placeholder="留空使用 CLI 默认模型，或手动输入模型 ID"
                    :spellcheck="false"
                  />
                </div>

                <!-- 会话模式 -->
                <div>
                  <span class="label-cap mb-1 block">会话模式</span>
                  <a-radio-group
                    :value="draft.cli.sessionMode"
                    size="small"
                    button-style="solid"
                    class="flex w-full"
                    @update:value="(val: any) => setSessionMode(val)"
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

                <div v-if="draft.cli.sessionMode === 'specific'" class="space-y-1.5">
                  <div class="flex items-center justify-between">
                    <span class="label-cap">选择会话</span>
                    <a-button
                      type="text"
                      size="small"
                      :loading="loadingSessions"
                      class="inline-flex h-auto items-center gap-1 px-1 text-[10px] text-ui-400 hover:text-ui-100"
                      @click="refreshSessions"
                    >
                      <template v-if="!loadingSessions" #icon><RefreshCw :size="10" /></template>
                      刷新会话列表
                    </a-button>
                  </div>
                  <a-select
                    v-if="cliSessions.length > 0"
                    v-model:value="draft.cli.sessionId"
                    size="small"
                    class="w-full"
                    show-search
                  >
                    <a-select-option v-for="s in cliSessions" :key="s.id" :value="s.id">
                      [{{ formatDate(s.updatedAt) }}] {{ s.title }}
                    </a-select-option>
                  </a-select>
                  <a-input
                    v-model:value="draft.cli.sessionId"
                    size="small"
                    class="mono w-full"
                    placeholder="或手动输入会话 ID（UUID）"
                    :spellcheck="false"
                  />
                </div>

                <div class="grid grid-cols-2 gap-2">
                  <a-form-item label="附加参数（可选）" class="mb-0">
                    <a-input v-model:value="draft.cli.extraArgs" size="small" class="mono w-full" :spellcheck="false" />
                  </a-form-item>
                  <a-form-item label="工作目录（可选）" class="mb-0">
                    <a-input
                      v-model:value="draft.cli.cwd"
                      size="small"
                      class="mono w-full"
                      placeholder="留空使用素材目录"
                      :spellcheck="false"
                    />
                  </a-form-item>
                </div>

                <div class="flex justify-end gap-2 pt-1">
                  <a-button size="small" @click="closeDraft">取消</a-button>
                  <a-button type="primary" size="small" @click="saveDraft">保存</a-button>
                </div>
                </a-form>
              </div>
            </template>
          </div>

          <!-- 新增会话表单（挂在当前 CLI 下） -->
          <div
            v-if="addingSessionForTool === group.tool && draft && draft.cli"
            class="space-y-2.5 rounded-lg border border-accent/40 bg-ui-950/70 p-3"
          >
            <div class="flex items-center justify-between">
              <span class="text-[11.5px] font-medium text-ui-100">
                为 {{ group.label }} 添加会话
              </span>
              <button
                class="grid size-5 place-items-center rounded text-ui-500 hover:text-ui-100"
                @click="closeDraft"
              >
                <X :size="12" />
              </button>
            </div>

            <a-form layout="vertical" class="space-y-2.5">
            <div class="grid grid-cols-2 gap-2">
              <a-form-item label="会话显示名" class="mb-0">
                <a-input
                  v-model:value="draft.name"
                  size="small"
                  placeholder="例如：历史故事 / 抖音发布"
                  :spellcheck="false"
                />
                <span v-if="errors.name" class="mt-1 block text-[10px] text-danger">{{ errors.name }}</span>
              </a-form-item>
              <a-form-item label="执行命令 / 路径" class="mb-0">
                <a-input
                  v-model:value="draft.cli.command"
                  size="small"
                  class="mono w-full"
                  :spellcheck="false"
                />
                <span v-if="errors.cliCommand" class="mt-1 block text-[10px] text-danger">
                  {{ errors.cliCommand }}
                </span>
              </a-form-item>
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="label-cap">选择模型</span>
                <a-button
                  v-if="draft.cli.tool !== 'custom'"
                  type="text"
                  size="small"
                  :loading="loadingModels"
                  class="inline-flex h-auto items-center gap-1 px-1 text-[10px] text-ui-400 hover:text-ui-100"
                  @click="refreshModels"
                >
                  <template v-if="!loadingModels" #icon><RefreshCw :size="10" /></template>
                  刷新模型
                </a-button>
              </div>
              <a-select
                v-if="cliModels.length > 0"
                v-model:value="draft.cli.model"
                size="small"
                class="w-full"
                show-search
                option-filter-prop="label"
              >
                <a-select-option value="" label="使用 CLI 默认模型">使用 CLI 默认模型</a-select-option>
                <template v-if="hasGroupedModels">
                  <a-select-opt-group v-for="g in groupedModels" :key="g.group" :label="g.group">
                    <a-select-option v-for="m in g.list" :key="m.id" :value="m.id" :label="m.name">{{ m.name }}</a-select-option>
                  </a-select-opt-group>
                </template>
                <template v-else>
                  <a-select-option v-for="m in cliModels" :key="m.id" :value="m.id" :label="m.name">{{ m.name }}</a-select-option>
                </template>
              </a-select>
              <a-input
                v-model:value="draft.cli.model"
                size="small"
                class="mono w-full"
                placeholder="留空使用 CLI 默认模型，或手动输入模型 ID"
                :spellcheck="false"
              />
            </div>

            <div>
              <span class="label-cap mb-1 block">会话模式</span>
              <a-radio-group
                :value="draft.cli.sessionMode"
                size="small"
                button-style="solid"
                class="flex w-full"
                @update:value="(val: any) => setSessionMode(val)"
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

            <div v-if="draft.cli.sessionMode === 'specific'" class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="label-cap">选择会话</span>
                <a-button
                  type="text"
                  size="small"
                  :loading="loadingSessions"
                  class="inline-flex h-auto items-center gap-1 px-1 text-[10px] text-ui-400 hover:text-ui-100"
                  @click="refreshSessions"
                >
                  <template v-if="!loadingSessions" #icon><RefreshCw :size="10" /></template>
                  刷新会话列表
                </a-button>
              </div>
              <a-select
                v-if="cliSessions.length > 0"
                v-model:value="draft.cli.sessionId"
                size="small"
                class="w-full"
                show-search
              >
                <a-select-option v-for="s in cliSessions" :key="s.id" :value="s.id">
                  [{{ formatDate(s.updatedAt) }}] {{ s.title }}
                </a-select-option>
              </a-select>
              <a-input
                v-model:value="draft.cli.sessionId"
                size="small"
                class="mono w-full"
                placeholder="或手动输入会话 ID（UUID）"
                :spellcheck="false"
              />
            </div>

            <div class="grid grid-cols-2 gap-2">
              <a-form-item label="附加参数（可选）" class="mb-0">
                <a-input v-model:value="draft.cli.extraArgs" size="small" class="mono w-full" :spellcheck="false" />
              </a-form-item>
              <a-form-item label="工作目录（可选）" class="mb-0">
                <a-input
                  v-model:value="draft.cli.cwd"
                  size="small"
                  class="mono w-full"
                  placeholder="留空使用素材目录"
                  :spellcheck="false"
                />
              </a-form-item>
            </div>

            <div class="flex justify-end gap-2 pt-1">
              <a-button size="small" @click="closeDraft">取消</a-button>
              <a-button type="primary" size="small" @click="saveDraft">添加会话</a-button>
            </div>
            </a-form>
          </div>
        </div>
      </template>
    </div>

    <!-- 添加新 CLI（已添加的内置 CLI 禁用不可重复添加） -->
    <div v-if="!addingCli && !(addingSessionForTool && !addedTools.has(addingSessionForTool))" class="pt-3">
      <button
        class="btn h-7 px-2.5 text-[11px]"
        :disabled="addablePresets.length === 0"
        @click="openAddCli"
      >
        <Plus :size="11" />
        添加本地 CLI
      </button>
    </div>

    <div v-else-if="addingCli" class="mt-3 space-y-2.5 rounded-xl border border-line bg-ui-900/40 px-3 py-3">
      <div class="flex items-center justify-between">
        <h3 class="text-[12.5px] font-medium text-ui-100">选择要添加的本地 CLI</h3>
        <button
          class="grid size-6 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          @click="addingCli = false"
        >
          <X :size="13" />
        </button>
      </div>

      <div class="grid grid-cols-2 gap-1.5">
        <button
          v-for="preset in TOOL_PRESETS"
          :key="preset.tool"
          type="button"
          class="flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-left text-[11px] transition disabled:cursor-not-allowed disabled:opacity-45"
          :class="
            preset.tool !== 'custom' && addedTools.has(preset.tool)
              ? 'border-line bg-ui-950/40 text-ui-500'
              : 'border-line bg-ui-950/70 text-ui-200 hover:border-accent/60 hover:text-ui-100'
          "
          :disabled="preset.tool !== 'custom' && addedTools.has(preset.tool)"
          @click="startNewSessionDraft(preset.tool)"
        >
          <span class="flex min-w-0 items-center gap-1.5">
            <Terminal :size="11" class="shrink-0 text-ui-400" />
            <span class="truncate">{{ preset.label }}</span>
          </span>
          <span
            v-if="preset.tool !== 'custom' && addedTools.has(preset.tool)"
            class="shrink-0 rounded bg-ui-800 px-1.5 py-[1px] text-[8.5px] text-ui-400"
          >
            已添加
          </span>
          <span
            v-else-if="isAvailable(preset.tool) === true"
            class="shrink-0 rounded bg-success/15 px-1.5 py-[1px] text-[8.5px] text-success"
          >
            已安装
          </span>
          <span
            v-else-if="isAvailable(preset.tool) === false"
            class="shrink-0 rounded bg-ui-800 px-1.5 py-[1px] text-[8.5px] text-ui-500"
          >
            未检测到
          </span>
        </button>
      </div>
    </div>

    <!-- 首次为尚未添加的新 CLI 创建首个会话 -->
    <div
      v-else-if="addingSessionForTool && !addedTools.has(addingSessionForTool) && draft && draft.cli"
      class="mt-3 space-y-2.5 rounded-xl border border-accent/40 bg-ui-900/40 px-3 py-3"
    >
      <div class="flex items-center justify-between">
        <h3 class="text-[12.5px] font-medium text-ui-100">
          添加 {{ TOOL_PRESETS.find((t) => t.tool === addingSessionForTool)?.displayName }} · 首个会话
        </h3>
        <button
          class="grid size-6 place-items-center rounded text-ui-500 hover:text-ui-100"
          @click="closeDraft"
        >
          <X :size="13" />
        </button>
      </div>

      <a-form layout="vertical" class="space-y-2.5">
      <div class="grid grid-cols-2 gap-2">
        <a-form-item label="会话显示名" class="mb-0">
          <a-input v-model:value="draft.name" size="small" :spellcheck="false" />
          <span v-if="errors.name" class="mt-1 block text-[10px] text-danger">{{ errors.name }}</span>
        </a-form-item>
        <a-form-item label="执行命令 / 路径" class="mb-0">
          <a-input v-model:value="draft.cli.command" size="small" class="mono w-full" :spellcheck="false" />
          <span v-if="errors.cliCommand" class="mt-1 block text-[10px] text-danger">{{ errors.cliCommand }}</span>
        </a-form-item>
      </div>

      <div class="space-y-1.5">
        <div class="flex items-center justify-between">
          <span class="label-cap">选择模型</span>
          <a-button
            v-if="draft.cli.tool !== 'custom'"
            type="text"
            size="small"
            :loading="loadingModels"
            class="inline-flex h-auto items-center gap-1 px-1 text-[10px] text-ui-400 hover:text-ui-100"
            @click="refreshModels"
          >
            <template v-if="!loadingModels" #icon><RefreshCw :size="10" /></template>
            刷新模型
          </a-button>
        </div>
        <a-select
          v-if="cliModels.length > 0"
          v-model:value="draft.cli.model"
          size="small"
          class="w-full"
          show-search
          option-filter-prop="label"
        >
          <a-select-option value="" label="使用 CLI 默认模型">使用 CLI 默认模型</a-select-option>
          <template v-if="hasGroupedModels">
            <a-select-opt-group v-for="g in groupedModels" :key="g.group" :label="g.group">
              <a-select-option v-for="m in g.list" :key="m.id" :value="m.id" :label="m.name">{{ m.name }}</a-select-option>
            </a-select-opt-group>
          </template>
          <template v-else>
            <a-select-option v-for="m in cliModels" :key="m.id" :value="m.id" :label="m.name">{{ m.name }}</a-select-option>
          </template>
        </a-select>
        <a-input
          v-model:value="draft.cli.model"
          size="small"
          class="mono w-full"
          placeholder="留空使用 CLI 默认模型，或手动输入模型 ID"
          :spellcheck="false"
        />
      </div>

      <div>
        <span class="label-cap mb-1 block">会话模式</span>
        <a-radio-group
          :value="draft.cli.sessionMode"
          size="small"
          button-style="solid"
          class="flex w-full"
          @update:value="(val: any) => setSessionMode(val)"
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

      <div v-if="draft.cli.sessionMode === 'specific'" class="space-y-1.5">
        <div class="flex items-center justify-between">
          <span class="label-cap">选择会话</span>
          <a-button
            type="text"
            size="small"
            :loading="loadingSessions"
            class="inline-flex h-auto items-center gap-1 px-1 text-[10px] text-ui-400 hover:text-ui-100"
            @click="refreshSessions"
          >
            <template v-if="!loadingSessions" #icon><RefreshCw :size="10" /></template>
            刷新会话列表
          </a-button>
        </div>
        <a-select
          v-if="cliSessions.length > 0"
          v-model:value="draft.cli.sessionId"
          size="small"
          class="w-full"
          show-search
        >
          <a-select-option v-for="s in cliSessions" :key="s.id" :value="s.id">
            [{{ formatDate(s.updatedAt) }}] {{ s.title }}
          </a-select-option>
        </a-select>
        <a-input
          v-model:value="draft.cli.sessionId"
          size="small"
          class="mono w-full"
          placeholder="或手动输入会话 ID（UUID）"
          :spellcheck="false"
        />
      </div>

      <div class="grid grid-cols-2 gap-2">
        <a-form-item label="附加参数（可选）" class="mb-0">
          <a-input v-model:value="draft.cli.extraArgs" size="small" class="mono w-full" :spellcheck="false" />
        </a-form-item>
        <a-form-item label="工作目录（可选）" class="mb-0">
          <a-input
            v-model:value="draft.cli.cwd"
            size="small"
            class="mono w-full"
            placeholder="留空使用素材目录"
            :spellcheck="false"
          />
        </a-form-item>
      </div>

      <div class="flex justify-end gap-2 pt-1">
        <a-button size="small" @click="closeDraft">取消</a-button>
        <a-button type="primary" size="small" @click="saveDraft">保存</a-button>
      </div>
      </a-form>
    </div>
  </div>
</template>
