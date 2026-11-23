<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus, Terminal, X } from '@lucide/vue'
import CliConfigFields from './CliConfigFields.vue'
import { newProviderId } from '@/data/modelCatalog'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useModelStore } from '@/stores/useModelStore'
import { useToastStore } from '@/stores/useToastStore'
import type { ModelProvider } from '@/types/model'

const models = useModelStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const editingId = ref<string | null>(null)
const adding = ref(false)
const draft = ref<ModelProvider | null>(null)
const errors = ref<Record<string, string>>({})

const cliProviders = computed(() =>
  models.providers.filter((provider) => provider.protocol === 'local-cli'),
)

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

function openEdit(provider: ModelProvider) {
  adding.value = false
  editingId.value = provider.id
  draft.value = clone(provider)
  errors.value = {}
}

function openAdd() {
  editingId.value = null
  adding.value = true
  const route = uniqueId(`cli-agy-${newProviderId().slice(-4)}`)
  draft.value = {
    id: route,
    name: 'Antigravity CLI',
    protocol: 'local-cli',
    baseURL: '',
    apiKeyEnv: '',
    cli: {
      tool: 'agy',
      command: 'agy',
      model: '',
      sessionMode: 'new',
      sessionId: '',
      extraArgs: '',
      cwd: '',
    },
    models: [
      {
        id: `cli:${route}`,
        name: 'Antigravity CLI',
        contextWindow: '',
        maxTokens: '',
        input: { text: true, image: false },
        outImage: false,
        reasoningEfforts: null,
      },
    ],
  }
  errors.value = {}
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
  if (!current.name.trim()) next.name = '显示名称不能为空。'
  if (!current.cli?.command?.trim()) next.cliCommand = '请输入 CLI 命令或路径。'
  errors.value = next
  return Object.keys(next).length === 0
}

function save() {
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
  toast.push('success', `已保存 ${label}。`)
  closeCard()
}

async function removeCli(provider: ModelProvider) {
  const ok = await confirm.ask({
    title: `删除 ${provider.name}？`,
    message: `删除后将从节点模型列表中移除「${provider.name}」，不会影响本机 CLI 工具本身。`,
    confirmLabel: `删除 ${provider.name}`,
  })
  if (!ok) return
  models.removeProvider(provider.id)
  if (editingId.value === provider.id) closeCard()
  toast.push('info', `已删除 ${provider.name}`)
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
</script>

<template>
  <div>
    <div class="flex items-center gap-1.5 text-[12.5px] font-medium text-ui-100">
      <Terminal :size="13" class="text-accent-hi" />
      <span>本地 CLI</span>
    </div>
    <p class="mt-0.5 pb-3 text-[11px] leading-[18px] text-ui-500">
      配置本机安装的 Antigravity (agy)、Codex、DSH 等 CLI，可指定模型与会话并在节点中选用。
    </p>

    <div class="border-t border-line">
      <div
        v-if="cliProviders.length === 0 && !adding"
        class="border-b border-line py-6 text-center text-[11px] text-ui-500"
      >
        暂未配置本地 CLI，点击下方按钮添加。
      </div>

      <template v-for="provider in cliProviders" :key="provider.id">
        <div class="flex h-11 items-center gap-2.5 border-b border-line px-1">
          <Terminal :size="12.5" class="shrink-0 text-ui-400" />
          <span class="min-w-0 truncate text-[12.5px] text-ui-100">{{ provider.name }}</span>
          <span
            v-if="provider.cli?.tool"
            class="mono shrink-0 rounded bg-accent/15 px-1.5 py-[1px] text-[9px] text-accent-hi"
          >
            {{ provider.cli.tool }}
          </span>
          <span
            v-if="shortModelLabel(provider.cli?.model)"
            class="mono min-w-0 truncate text-[10px] text-ui-400"
            :title="provider.cli?.model"
          >
            {{ shortModelLabel(provider.cli?.model) }}
          </span>
          <span class="shrink-0 text-[10px] text-ui-500">
            {{ sessionModeLabel(provider.cli?.sessionMode) }}
          </span>

          <div class="ml-auto flex shrink-0 items-center gap-2.5">
            <button
              class="text-[11px] text-ui-400 transition hover:text-ui-100"
              @click="editingId === provider.id && !adding ? closeCard() : openEdit(provider)"
            >
              {{ editingId === provider.id && !adding ? '收起' : '编辑' }}
            </button>
            <button
              class="text-[11px] text-ui-500 transition hover:text-danger"
              @click="removeCli(provider)"
            >
              删除
            </button>
          </div>
        </div>

        <div
          v-if="editingId === provider.id && draft && !adding"
          class="border-b border-line bg-[var(--overlay-faint)] px-1 pb-4 pt-3"
        >
          <div class="flex items-center justify-between pb-2.5">
            <h3 class="text-[12.5px] font-medium text-ui-100">{{ draft.name }}</h3>
            <button
              class="grid size-6 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              aria-label="关闭"
              @click="closeCard"
            >
              <X :size="13" />
            </button>
          </div>

          <CliConfigFields :draft="draft" :errors="errors" />

          <div class="flex justify-end gap-2 pt-3">
            <button class="text-[11px] text-ui-400 transition hover:text-ui-100" @click="closeCard">
              取消
            </button>
            <button class="btn btn-primary h-7 px-3 text-[11px]" @click="save">
              保存
            </button>
          </div>
        </div>
      </template>
    </div>

    <div v-if="!adding" class="pt-3">
      <button class="btn h-7 px-2.5 text-[11px]" @click="openAdd">
        <Plus :size="11" />
        添加本地 CLI
      </button>
    </div>

    <div v-else-if="draft" class="mt-3 rounded-xl border border-line bg-ui-900/40 px-3 py-3">
      <div class="flex items-center justify-between pb-2.5">
        <h3 class="text-[12.5px] font-medium text-ui-100">添加本地 CLI</h3>
        <button
          class="grid size-6 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          aria-label="关闭"
          @click="closeCard"
        >
          <X :size="13" />
        </button>
      </div>

      <CliConfigFields :draft="draft" :errors="errors" />

      <div class="flex justify-end gap-2 pt-3">
        <button class="text-[11px] text-ui-400 transition hover:text-ui-100" @click="closeCard">
          取消
        </button>
        <button class="btn btn-primary h-7 px-3 text-[11px]" @click="save">
          保存
        </button>
      </div>
    </div>
  </div>
</template>
