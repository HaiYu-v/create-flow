<script setup lang="ts">
import { ref } from 'vue'
import { Check, Cpu, Eye, EyeOff, Plus, Trash2, Zap } from '@lucide/vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import {
  useSettingsStore,
  type EmbeddingProviderConfig,
} from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'

const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const editingId = ref<string | null>(null)
const adding = ref(false)
const formOpen = ref(false)
const draft = ref<EmbeddingProviderConfig>({
  id: '',
  name: '',
  baseURL: 'http://127.0.0.1:8080/v1',
  model: 'qwen3-embedding-0.6b',
  apiKey: 'none',
})
const revealKey = ref(false)
const testInput = ref('你好，测试本地向量服务')
const testingId = ref<string | null>(null)
const testResult = ref<Record<string, { ok: boolean; text: string }>>({})

function startAdd() {
  adding.value = true
  editingId.value = null
  revealKey.value = false
  draft.value = {
    id: `embed-${Date.now().toString(36)}`,
    name: '本地向量服务',
    baseURL: 'http://127.0.0.1:8080/v1',
    model: 'qwen3-embedding-0.6b',
    apiKey: 'none',
  }
  formOpen.value = true
}

function startEdit(item: EmbeddingProviderConfig) {
  adding.value = false
  editingId.value = item.id
  revealKey.value = false
  draft.value = { ...item, apiKey: item.apiKey ?? 'none' }
  formOpen.value = true
}

function cancelEdit() {
  adding.value = false
  editingId.value = null
  formOpen.value = false
}

function saveDraft() {
  if (!formOpen.value) return
  const baseURL = draft.value.baseURL.trim()
  const model = draft.value.model.trim()
  if (!baseURL || !model) {
    toast.push('warning', '请填写接口地址和模型名称')
    return
  }
  const next: EmbeddingProviderConfig = {
    ...draft.value,
    name: draft.value.name.trim() || model,
    baseURL,
    model,
    apiKey: draft.value.apiKey?.trim() || 'none',
    apiKeyEnv: draft.value.apiKeyEnv?.trim() || undefined,
  }
  settings.saveEmbeddingProvider(next)
  toast.push('success', adding.value ? `已添加向量模型「${next.name}」` : `已保存「${next.name}」`)
  cancelEdit()
}

async function removeItem(item: EmbeddingProviderConfig) {
  const ok = await confirm.ask({
    title: `删除向量模型「${item.name}」？`,
    message: '删除后不影响已入库的向量数据。',
    confirmLabel: '删除',
    danger: true,
  })
  if (!ok) return
  settings.removeEmbeddingProvider(item.id)
  if (editingId.value === item.id) cancelEdit()
  toast.push('info', `已删除「${item.name}」`)
}

async function runTest(cfg: EmbeddingProviderConfig) {
  if (testingId.value) return
  if (!cfg.baseURL.trim() || !cfg.model.trim()) {
    toast.push('warning', '请先填写接口地址和模型名称')
    return
  }
  testingId.value = cfg.id
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/kb/embed/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: cfg.baseURL.trim(),
        model: cfg.model.trim(),
        apiKey: cfg.apiKey?.trim() || 'none',
        apiKeyEnv: cfg.apiKeyEnv?.trim() || undefined,
        sampleText: testInput.value.trim() || '你好，测试本地向量服务',
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean
      dims?: number
      latencyMs?: number
      error?: string
    }
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || `请求失败 (${resp.status})`)
    }
    const dims = data.dims ?? 0
    const latency = data.latencyMs ?? 0
    const msg = `连通成功 · ${dims} 维 · ${latency}ms`
    testResult.value = { ...testResult.value, [cfg.id]: { ok: true, text: msg } }
    if (dims > 0) {
      if (formOpen.value && draft.value.id === cfg.id) {
        draft.value.dimensions = dims
      }
      if (settings.embeddingProviders.some((p) => p.id === cfg.id)) {
        settings.saveEmbeddingProvider({ ...cfg, dimensions: dims })
      }
    }
    toast.push('success', msg)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    testResult.value = { ...testResult.value, [cfg.id]: { ok: false, text: msg } }
    toast.push('error', '向量服务测试失败', msg)
  } finally {
    testingId.value = null
  }
}
</script>

<template>
  <!-- 向量模型（OpenAI 兼容 Embeddings）配置页 -->
  <div class="space-y-3">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <span class="flex size-6 items-center justify-center rounded-lg bg-accent/15 text-accent-hi">
          <Cpu :size="13" />
        </span>
        <span class="text-[12.5px] font-medium text-ui-100">向量模型（OpenAI 兼容 Embeddings）</span>
      </div>
      <a-button type="primary" size="small" @click="startAdd">
        <template #icon><Plus :size="12" /></template>
        添加向量模型
      </a-button>
    </div>

    <!-- 已配置列表 -->
    <div class="space-y-2">
      <div
        v-for="item in settings.embeddingProviders"
        :key="item.id"
        class="rounded-xl bg-ui-900/80 p-3 transition hover:bg-ui-900"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="truncate text-[12.5px] font-medium text-ui-100">{{ item.name }}</span>
              <span
                v-if="settings.defaultEmbeddingId === item.id"
                class="rounded-full bg-accent/20 px-2 py-0.5 text-[10px] text-accent-hi"
              >
                默认
              </span>
              <span
                v-if="item.dimensions"
                class="mono rounded-full bg-[var(--overlay-soft)] px-2 py-0.5 text-[10px] text-ui-400"
              >
                {{ item.dimensions }} 维
              </span>
            </div>
            <div class="mono mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-ui-400">
              <span>{{ item.model }}</span>
              <span class="text-ui-600">·</span>
              <span class="truncate">{{ item.baseURL }}</span>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <a-button
              v-if="settings.defaultEmbeddingId !== item.id"
              size="small"
              @click="settings.defaultEmbeddingId = item.id"
            >
              <template #icon><Check :size="11" /></template>
              设为默认
            </a-button>
            <a-button
              size="small"
              :loading="testingId === item.id"
              @click="runTest(item)"
            >
              <template #icon><Zap :size="11" /></template>
              测试
            </a-button>
            <a-button size="small" @click="startEdit(item)">编辑</a-button>
            <button
              type="button"
              class="flex size-6 items-center justify-center rounded-md text-ui-500 transition hover:bg-danger/15 hover:text-danger"
              title="删除"
              @click="removeItem(item)"
            >
              <Trash2 :size="12" />
            </button>
          </div>
        </div>

        <div
          v-if="testResult[item.id]"
          class="mt-2 rounded-lg px-2.5 py-1 text-[11px]"
          :class="
            testResult[item.id].ok
              ? 'bg-emerald-500/10 text-emerald-300'
              : 'bg-danger/10 text-danger'
          "
        >
          {{ testResult[item.id].text }}
        </div>
      </div>

      <div
        v-if="settings.embeddingProviders.length === 0 && !adding"
        class="rounded-xl bg-ui-900/50 py-10 text-center text-[11.5px] text-ui-500"
      >
        暂未配置向量模型，点击右上角「添加向量模型」开始配置
      </div>
    </div>

    <!-- 新增 / 编辑表单卡片 -->
    <div v-if="formOpen" class="space-y-3 rounded-xl bg-ui-900 p-4">
      <div class="text-[12px] font-medium text-ui-100">
        {{ adding ? '添加向量模型' : `编辑 · ${draft.name}` }}
      </div>

      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div>
          <div class="mb-1 text-[11px] text-ui-400">显示名称</div>
          <a-input v-model:value="draft.name" size="small" placeholder="例如：本地向量服务 (Qwen3)" />
        </div>
        <div>
          <div class="mb-1 text-[11px] text-ui-400">模型名称（model）*</div>
          <a-input
            v-model:value="draft.model"
            size="small"
            class="mono"
            placeholder="例如：qwen3-embedding-0.6b"
          />
        </div>
      </div>

      <div>
        <div class="mb-1 text-[11px] text-ui-400">接口地址（base_url，自动补全 /embeddings）*</div>
        <a-input
          v-model:value="draft.baseURL"
          size="small"
          class="mono"
          placeholder="http://127.0.0.1:8080/v1"
        />
      </div>

      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div>
          <div class="mb-1 text-[11px] text-ui-400">API Key（本地服务填 none 即可）</div>
          <div class="flex items-center gap-1">
            <a-input
              v-model:value="draft.apiKey"
              :type="revealKey ? 'text' : 'password'"
              size="small"
              class="mono"
              placeholder="none"
            />
            <button
              type="button"
              class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
              @click="revealKey = !revealKey"
            >
              <EyeOff v-if="revealKey" :size="12" />
              <Eye v-else :size="12" />
            </button>
          </div>
        </div>

        <div>
          <div class="mb-1 text-[11px] text-ui-400">测试文本</div>
          <a-input v-model:value="testInput" size="small" placeholder="你好，测试本地向量服务" />
        </div>
      </div>

      <div
        v-if="testResult[draft.id]"
        class="rounded-lg px-2.5 py-1.5 text-[11px]"
        :class="
          testResult[draft.id].ok
            ? 'bg-emerald-500/10 text-emerald-300'
            : 'bg-danger/10 text-danger'
        "
      >
        {{ testResult[draft.id].text }}
      </div>

      <div class="flex items-center justify-between pt-1">
        <a-button size="small" :loading="testingId === draft.id" @click="runTest(draft)">
          <template #icon><Zap :size="11" /></template>
          测试连接
        </a-button>
        <div class="flex items-center gap-2">
          <a-button size="small" @click="cancelEdit">取消</a-button>
          <a-button type="primary" size="small" @click="saveDraft">
            {{ adding ? '添加' : '保存' }}
          </a-button>
        </div>
      </div>
    </div>
  </div>
</template>
