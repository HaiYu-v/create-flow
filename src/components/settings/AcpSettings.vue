<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Cable, CheckCircle2, Plus, RefreshCw, Zap } from '@lucide/vue'
import DirectoryInput from '@/components/DirectoryInput.vue'
import { newProviderId } from '@/data/modelCatalog'
import {
  detectAcpAgents,
  fetchAcpModels,
  testAcpAgent,
  type AcpModelInfo,
  type DetectedAcpAgent,
} from '@/services/cloudApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { AcpAgentId, ModelProvider } from '@/types/model'

const models = useModelStore()
const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const AGENT_PRESETS: Array<{
  agent: AcpAgentId
  label: string
  displayName: string
  command: string
  defaultArgs: string
  hint: string
}> = [
  {
    agent: 'agy',
    label: 'Antigravity (agy acp)',
    displayName: 'Antigravity ACP',
    command: 'agy',
    defaultArgs: 'acp',
    hint: '本机 Antigravity CLI 的标准 ACP 模式，支持最新 Gemini 4 / Claude 5.5 等模型',
  },
  {
    agent: 'claude',
    label: 'Claude Code (claude-code-acp)',
    displayName: 'Claude Code ACP',
    command: 'claude-code-acp',
    defaultArgs: '',
    hint: 'Anthropic Claude Code 的 ACP 适配器',
  },
  {
    agent: 'codex',
    label: 'Codex (codex-acp)',
    displayName: 'Codex ACP',
    command: 'codex-acp',
    defaultArgs: '',
    hint: 'OpenAI Codex 的 ACP 适配器',
  },
  {
    agent: 'opencode',
    label: 'OpenCode (opencode acp)',
    displayName: 'OpenCode ACP',
    command: 'opencode',
    defaultArgs: 'acp',
    hint: 'OpenCode CLI 的 ACP 模式',
  },
  {
    agent: 'custom',
    label: '自定义 ACP Agent',
    displayName: '自定义 ACP',
    command: '',
    defaultArgs: '',
    hint: '任意支持 Agent Client Protocol（JSON-RPC stdio）的本地命令',
  },
]

const PRESET_OPTIONS = AGENT_PRESETS.map((p) => ({ label: p.label, value: p.agent }))

const detected = ref<DetectedAcpAgent[]>([])
const detecting = ref(false)
const testingId = ref<string | null>(null)
const acpModels = ref<AcpModelInfo[]>([])
const loadingModels = ref(false)
const modelDropdownOpen = ref(false)

function filterModelOption(input: string, option?: { value?: string; label?: string }) {
  const q = input.trim().toLowerCase()
  if (!q) return true
  return (
    String(option?.value ?? '').toLowerCase().includes(q) ||
    String(option?.label ?? '').toLowerCase().includes(q)
  )
}

function onModelFocus() {
  if (acpModels.value.length > 0) {
    modelDropdownOpen.value = true
  }
}

const editingId = ref<string | null>(null)
const adding = ref(false)
const draft = ref<ModelProvider | null>(null)
const errors = ref<Record<string, string>>({})

const acpProviders = computed(() =>
  models.providers.filter((provider) => provider.protocol === 'acp'),
)

const modelAutoCompleteOptions = computed(() =>
  acpModels.value.map((m) => ({
    value: m.id,
    label: m.name && m.name !== m.id ? `${m.id}（${m.name}）` : m.id,
  })),
)

function detectedFor(agent?: AcpAgentId): DetectedAcpAgent | undefined {
  if (!agent || agent === 'custom') return undefined
  return detected.value.find((item) => item.agent === agent)
}

function uniqueId(base: string): string {
  if (models.idAvailable(base)) return base
  let index = 2
  while (!models.idAvailable(`${base}-${index}`)) index += 1
  return `${base}-${index}`
}

function cloneProvider(provider: ModelProvider): ModelProvider {
  return {
    ...provider,
    acp: provider.acp ? { ...provider.acp } : undefined,
    models: provider.models.map((m) => ({
      ...m,
      input: { ...m.input },
      imageCaps: m.imageCaps ? { ...m.imageCaps } : undefined,
      reasoningEfforts: m.reasoningEfforts?.map((e) => ({ ...e })) ?? null,
    })),
  }
}

function openAdd(presetAgent: AcpAgentId = 'agy') {
  const preset = AGENT_PRESETS.find((item) => item.agent === presetAgent) ?? AGENT_PRESETS[0]
  const route = uniqueId(`acp-${preset.agent}-${newProviderId().slice(-4)}`)
  adding.value = true
  editingId.value = null
  errors.value = {}
  draft.value = {
    id: route,
    name: preset.displayName,
    protocol: 'acp',
    baseURL: '',
    apiKeyEnv: '',
    acp: {
      agent: preset.agent,
      command: preset.command,
      args: preset.defaultArgs,
      model: '',
      cwd: '',
      env: '',
      autoApprove: true,
    },
    models: [
      {
        id: `acp:${route}`,
        name: preset.displayName,
        contextWindow: '',
        maxTokens: '',
        input: { text: true, image: false },
        outImage: false,
        reasoningEfforts: null,
      },
    ],
  }
  acpModels.value = []
  if (preset.command) void refreshAcpModels(false)
}

function onPresetChange(agent: AcpAgentId) {
  if (!draft.value?.acp) return
  const preset = AGENT_PRESETS.find((item) => item.agent === agent)
  if (!preset) return
  draft.value.acp.agent = preset.agent
  draft.value.acp.command = preset.command
  draft.value.acp.args = preset.defaultArgs
  if (adding.value) {
    draft.value.name = preset.displayName
  }
  errors.value = {}
  acpModels.value = []
  if (preset.command) void refreshAcpModels(false)
}

function openEdit(provider: ModelProvider) {
  adding.value = false
  editingId.value = provider.id
  errors.value = {}
  const copy = cloneProvider(provider)
  if (!copy.acp) {
    copy.acp = {
      agent: 'custom',
      command: '',
      args: '',
      model: '',
      cwd: '',
      env: '',
      autoApprove: true,
    }
  }
  draft.value = copy
  acpModels.value = []
  if (copy.acp.command) void refreshAcpModels(false)
}

async function refreshAcpModels(showToast = true) {
  if (!draft.value?.acp?.command?.trim()) return
  loadingModels.value = true
  try {
    const res = await fetchAcpModels(settings.normalizedUrl, draft.value.acp)
    acpModels.value = res.models
    if (showToast) {
      if (res.models.length > 0) {
        modelDropdownOpen.value = true
        toast.push('success', `已获取 ${res.models.length} 个可用模型`)
      } else {
        toast.push('info', '未获取到可用模型列表', res.note || '可手动输入模型 ID 或留空使用默认模型')
      }
    }
  } catch (err) {
    if (showToast) {
      toast.push('error', '获取模型列表失败', err instanceof Error ? err.message : String(err))
    }
  } finally {
    loadingModels.value = false
  }
}

function closeCard() {
  draft.value = null
  editingId.value = null
  adding.value = false
  errors.value = {}
}

function validate(): boolean {
  const current = draft.value
  if (!current) return false
  const next: Record<string, string> = {}
  if (!current.name.trim()) next.name = '请输入显示名称。'
  if (!current.acp?.command?.trim()) next.command = '请输入启动命令或可执行文件路径。'
  errors.value = next
  return Object.keys(next).length === 0
}

function saveDraft() {
  if (!draft.value || !validate()) return
  const current = draft.value
  const label = current.name.trim()
  current.name = label
  if (current.models[0]) {
    current.models[0].id = current.models[0].id || `acp:${current.id}`
    current.models[0].name = label
  } else {
    current.models = [
      {
        id: `acp:${current.id}`,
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
  toast.push('success', `已保存 ACP 配置「${label}」`)
  closeCard()
}

async function removeProvider(provider: ModelProvider) {
  const ok = await confirm.ask({
    title: `删除 ACP「${provider.name}」？`,
    message: '删除后将从模型下拉列表中移除此 ACP 配置，不会卸载本机程序。',
    confirmLabel: '删除',
  })
  if (!ok) return
  models.removeProvider(provider.id)
  if (editingId.value === provider.id) closeCard()
  toast.push('info', `已删除 ACP「${provider.name}」`)
}

async function runTest(provider: ModelProvider) {
  if (!provider.acp?.command?.trim()) {
    toast.push('error', '缺少 ACP 启动命令')
    return
  }
  testingId.value = provider.id
  try {
    const result = await testAcpAgent(settings.normalizedUrl, provider.acp)
    toast.push(
      result.ok ? 'success' : 'error',
      result.ok ? `${provider.name} 连接成功` : `${provider.name} 连接失败`,
      result.detail,
    )
  } catch (err) {
    toast.push(
      'error',
      `${provider.name} 连接失败`,
      err instanceof Error ? err.message : String(err),
    )
  } finally {
    testingId.value = null
  }
}

async function refreshDetection() {
  detecting.value = true
  try {
    detected.value = await detectAcpAgents(settings.normalizedUrl)
  } finally {
    detecting.value = false
  }
}

onMounted(() => {
  void refreshDetection()
})
</script>

<template>
  <div>
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5 text-[12.5px] font-medium text-ui-100">
        <Cable :size="13" class="text-accent-hi" />
        <span>ACP</span>
        <a-tag class="mono text-[9.5px]">Agent Client Protocol</a-tag>
      </div>
      <a-button
        type="text"
        size="small"
        :loading="detecting"
        @click="refreshDetection"
      >
        <RefreshCw v-if="!detecting" :size="10" />
        <span>检测本机</span>
      </a-button>
    </div>
    <p class="mt-0.5 pb-3 text-[11px] leading-[18px] text-ui-500">
      通过标准 ACP（JSON-RPC over stdio）接入 Antigravity（Gemini 4 / Claude 5.5）、Claude Code、Codex 等外部智能体，配置后可在节点的模型下拉框中直接选用。
    </p>

    <div class="border-t border-line">
      <div
        v-if="acpProviders.length === 0 && !draft"
        class="border-b border-line py-5 text-center text-[11px] text-ui-500"
      >
        暂未配置 ACP Agent，点击下方按钮添加。
      </div>

      <template v-for="provider in acpProviders" :key="provider.id">
        <div class="flex h-11 items-center gap-2 border-b border-line px-1">
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <Cable :size="12.5" class="shrink-0 text-ui-400" />
            <span class="truncate text-[12.5px] font-medium text-ui-100">{{ provider.name }}</span>
            <a-tag color="blue" class="mono shrink-0 text-[9.5px]">
              {{ provider.acp?.agent || 'acp' }}
            </a-tag>
            <span
              class="mono hidden min-w-0 truncate rounded bg-[var(--overlay-soft)] px-1.5 py-[1px] text-[9.5px] text-ui-400 sm:inline"
              :title="`${provider.acp?.command || ''} ${provider.acp?.args || ''}`.trim()"
            >
              {{ `${provider.acp?.command || ''} ${provider.acp?.args || ''}`.trim() }}
            </span>
            <a-tag
              v-if="detectedFor(provider.acp?.agent)?.available"
              color="success"
              class="shrink-0 text-[9.5px]"
              :title="detectedFor(provider.acp?.agent)?.path"
            >
              <CheckCircle2 :size="9" />
              <span>{{ detectedFor(provider.acp?.agent)?.version || '已安装' }}</span>
            </a-tag>
            <a-tag
              v-else-if="provider.acp?.agent && provider.acp.agent !== 'custom' && detected.length > 0"
              color="warning"
              class="shrink-0 text-[9.5px]"
            >
              未检测到
            </a-tag>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <a-button
              type="link"
              size="small"
              :loading="testingId === provider.id"
              class="px-1.5"
              @click="runTest(provider)"
            >
              <Zap v-if="testingId !== provider.id" :size="10" />
              <span>测试</span>
            </a-button>
            <a-button
              type="text"
              size="small"
              class="px-1.5"
              @click="editingId === provider.id ? closeCard() : openEdit(provider)"
            >
              {{ editingId === provider.id ? '收起' : '编辑' }}
            </a-button>
            <a-button
              type="text"
              danger
              size="small"
              class="px-1.5"
              @click="removeProvider(provider)"
            >
              删除
            </a-button>
          </div>
        </div>

        <!-- 行内编辑卡片 -->
        <div
          v-if="draft && editingId === provider.id"
          class="space-y-3 border-b border-line bg-[var(--overlay-faint)] px-3 py-3"
        >
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <span class="label-cap mb-1 block normal-case">预设类型</span>
              <a-select
                size="small"
                class="w-full"
                :value="draft.acp?.agent"
                :options="PRESET_OPTIONS"
                @update:value="(v: unknown) => onPresetChange(v as AcpAgentId)"
              />
            </div>

            <div>
              <span class="label-cap mb-1 block normal-case">显示名称</span>
              <a-input
                v-model:value="draft.name"
                size="small"
                placeholder="例如：Antigravity ACP"
              />
              <p v-if="errors.name" class="mt-0.5 text-[10px] text-danger">{{ errors.name }}</p>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <span class="label-cap mb-1 block normal-case">启动命令</span>
              <a-input
                v-model:value="draft.acp!.command"
                size="small"
                class="mono"
                spellcheck="false"
                placeholder="agy"
              />
              <p v-if="errors.command" class="mt-0.5 text-[10px] text-danger">
                {{ errors.command }}
              </p>
            </div>

            <div>
              <span class="label-cap mb-1 block normal-case">启动参数</span>
              <a-input
                v-model:value="draft.acp!.args"
                size="small"
                class="mono"
                spellcheck="false"
                placeholder="acp"
              />
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <div class="mb-1 flex items-center justify-between">
                <span class="label-cap normal-case">指定模型（可选）</span>
                <a-button
                  type="link"
                  size="small"
                  :loading="loadingModels"
                  class="h-auto p-0 text-[10px]"
                  @click="refreshAcpModels(true)"
                >
                  {{ loadingModels ? '获取中…' : '获取可用模型' }}
                </a-button>
              </div>
              <a-auto-complete
                v-model:value="draft.acp!.model"
                v-model:open="modelDropdownOpen"
                size="small"
                class="mono w-full"
                :options="modelAutoCompleteOptions"
                :filter-option="filterModelOption"
                placeholder="留空使用默认，可下拉选择或直接输入模型 ID"
                allow-clear
                @focus="onModelFocus"
                @select="modelDropdownOpen = false"
              />
            </div>

            <div>
              <span class="label-cap mb-1 block normal-case">工作目录（可选）</span>
              <DirectoryInput
                :model-value="draft.acp!.cwd ?? ''"
                dialog-title="选择 ACP 工作目录"
                placeholder="留空默认当前项目目录"
                @update:model-value="draft.acp!.cwd = $event"
              />
            </div>
          </div>

          <div>
            <span class="label-cap mb-1 block normal-case">附加环境变量（可选，每行 KEY=VALUE）</span>
            <a-textarea
              v-model:value="draft.acp!.env"
              :rows="2"
              class="mono"
              spellcheck="false"
              placeholder="例如：API_KEY=..."
            />
          </div>

          <a-checkbox v-model:checked="draft.acp!.autoApprove">
            <span class="text-[11px]">自动批准工具权限请求（工作流无人值守执行推荐开启）</span>
          </a-checkbox>

          <div class="flex items-center justify-end gap-2 pt-1">
            <a-button size="small" @click="closeCard">取消</a-button>
            <a-button type="primary" size="small" @click="saveDraft">保存</a-button>
          </div>
        </div>
      </template>

      <!-- 新增卡片 -->
      <div
        v-if="draft && adding"
        class="space-y-3 border-b border-line bg-[var(--overlay-faint)] px-3 py-3"
      >
        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <span class="label-cap mb-1 block normal-case">预设类型</span>
            <a-select
              size="small"
              class="w-full"
              :value="draft.acp?.agent"
              :options="PRESET_OPTIONS"
              @update:value="(v: unknown) => onPresetChange(v as AcpAgentId)"
            />
          </div>

          <div>
            <span class="label-cap mb-1 block normal-case">显示名称</span>
            <a-input
              v-model:value="draft.name"
              size="small"
              placeholder="例如：Antigravity ACP"
            />
            <p v-if="errors.name" class="mt-0.5 text-[10px] text-danger">{{ errors.name }}</p>
          </div>
        </div>

        <p class="text-[10px] text-ui-500">
          {{ AGENT_PRESETS.find((p) => p.agent === draft?.acp?.agent)?.hint }}
        </p>

        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <span class="label-cap mb-1 block normal-case">启动命令</span>
            <a-input
              v-model:value="draft.acp!.command"
              size="small"
              class="mono"
              spellcheck="false"
              placeholder="agy"
            />
            <p v-if="errors.command" class="mt-0.5 text-[10px] text-danger">
              {{ errors.command }}
            </p>
          </div>

          <div>
            <span class="label-cap mb-1 block normal-case">启动参数</span>
            <a-input
              v-model:value="draft.acp!.args"
              size="small"
              class="mono"
              spellcheck="false"
              placeholder="acp"
            />
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <div class="mb-1 flex items-center justify-between">
              <span class="label-cap normal-case">指定模型（可选）</span>
              <a-button
                type="link"
                size="small"
                :loading="loadingModels"
                class="h-auto p-0 text-[10px]"
                @click="refreshAcpModels(true)"
              >
                {{ loadingModels ? '获取中…' : '获取可用模型' }}
              </a-button>
            </div>
            <a-auto-complete
              v-model:value="draft.acp!.model"
              v-model:open="modelDropdownOpen"
              size="small"
              class="mono w-full"
              :options="modelAutoCompleteOptions"
              :filter-option="filterModelOption"
              placeholder="留空使用默认，可下拉选择或直接输入模型 ID"
              allow-clear
              @focus="onModelFocus"
              @select="modelDropdownOpen = false"
            />
          </div>

          <div>
            <span class="label-cap mb-1 block normal-case">工作目录（可选）</span>
            <DirectoryInput
              :model-value="draft.acp!.cwd ?? ''"
              dialog-title="选择 ACP 工作目录"
              placeholder="留空默认当前项目目录"
              @update:model-value="draft.acp!.cwd = $event"
            />
          </div>
        </div>

        <div>
          <span class="label-cap mb-1 block normal-case">附加环境变量（可选，每行 KEY=VALUE）</span>
          <a-textarea
            v-model:value="draft.acp!.env"
            :rows="2"
            class="mono"
            spellcheck="false"
            placeholder="例如：API_KEY=..."
          />
        </div>

        <a-checkbox v-model:checked="draft.acp!.autoApprove">
          <span class="text-[11px]">自动批准工具权限请求（工作流无人值守执行推荐开启）</span>
        </a-checkbox>

        <div class="flex items-center justify-end gap-2 pt-1">
          <a-button size="small" @click="closeCard">取消</a-button>
          <a-button type="primary" size="small" @click="saveDraft">添加</a-button>
        </div>
      </div>
    </div>

    <div v-if="!adding" class="pt-2.5">
      <a-button type="dashed" size="small" class="inline-flex items-center gap-1" @click="openAdd('agy')">
        <Plus :size="12" />
        添加 ACP Agent
      </a-button>
    </div>
  </div>
</template>
