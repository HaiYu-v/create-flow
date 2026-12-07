<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Eye, EyeOff, GitFork } from '@lucide/vue'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { createDefaultJevConfig, useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'

const settings = useSettingsStore()
const credentials = useCredentialStore()
const toast = useToastStore()

const endpoint = ref(settings.jevConfig.endpoint)
const model = ref(settings.jevConfig.model)
const apiKeyEnv = ref(settings.jevConfig.apiKeyEnv || 'TYPESAFE_API_KEY')
const newKey = ref('')
const revealKey = ref(false)
const pendingDeleteKey = ref(false)
const saving = ref(false)

onMounted(() => {
  void credentials.refresh()
})

watch(
  () => settings.jevConfig,
  (cfg) => {
    endpoint.value = cfg.endpoint
    model.value = cfg.model
    apiKeyEnv.value = cfg.apiKeyEnv || 'TYPESAFE_API_KEY'
  },
  { deep: true },
)

const keyPreview = computed(() =>
  apiKeyEnv.value.trim() ? credentials.previewOf(apiKeyEnv.value.trim()) : '',
)

const keyHint = computed(() => {
  const envName = apiKeyEnv.value.trim() || 'TYPESAFE_API_KEY'
  if (pendingDeleteKey.value) return `保存后将清除已保存密钥，改用环境变量 ${envName}`
  if (newKey.value.trim()) return keyPreview.value ? '保存后将替换已保存的 API Key' : '保存后将加密写入本机密钥库'
  if (keyPreview.value) return `已保存密钥（${keyPreview.value}）`
  return `未配置时将自动读取环境变量 ${envName}`
})

const PRESETS = [
  {
    id: 'gemini',
    label: 'Gemini Decisions',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/decisions',
    model: 'gemini-decision-1',
    apiKeyEnv: 'GEMINI_DECISION_API_KEY',
  },
  {
    id: 'typesafe',
    label: 'TypeSafe AI Jev',
    endpoint: 'https://api.typesafe.ai/v1/systemone',
    model: 'jev-latest',
    apiKeyEnv: 'TYPESAFE_API_KEY',
  },
] as const

function applyPreset(preset: (typeof PRESETS)[number]) {
  endpoint.value = preset.endpoint
  model.value = preset.model
  apiKeyEnv.value = preset.apiKeyEnv
  pendingDeleteKey.value = false
}

function resetDefaults() {
  const defaults = createDefaultJevConfig()
  endpoint.value = defaults.endpoint
  model.value = defaults.model
  apiKeyEnv.value = defaults.apiKeyEnv
}

async function save() {
  if (saving.value) return
  const nextEndpoint = endpoint.value.trim() || 'https://api.typesafe.ai/v1/systemone'
  const nextModel = model.value.trim() || 'jev-latest'
  const nextEnv = apiKeyEnv.value.trim() || 'TYPESAFE_API_KEY'

  saving.value = true
  try {
    if (pendingDeleteKey.value && keyPreview.value) {
      await credentials.remove(nextEnv)
    } else if (newKey.value.trim()) {
      await credentials.save(nextEnv, newKey.value.trim())
    }
    settings.saveJevConfig({
      endpoint: nextEndpoint,
      model: nextModel,
      apiKeyEnv: nextEnv,
    })
    newKey.value = ''
    pendingDeleteKey.value = false
    revealKey.value = false
    toast.push('success', '已保存 Jev API 配置')
  } catch (err) {
    toast.push('error', '保存失败', err instanceof Error ? err.message : String(err))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <!-- Jev 官方判断 API 全局配置 -->
  <div class="space-y-3">
    <!-- 顶部标题与状态 -->
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <span class="flex size-6 items-center justify-center rounded-lg bg-accent/15 text-accent-hi">
          <GitFork :size="13" />
        </span>
        <span class="text-[12.5px] font-medium text-ui-100">Jev 判断 API（Gemini Decisions / TypeSafe AI）</span>
        <span
          class="size-1.5 rounded-full"
          :class="keyPreview ? 'bg-success' : 'bg-warn'"
          :title="keyPreview ? 'API 密钥已配置' : '尚未配置 API 密钥'"
        />
      </div>
      <a-button size="small" type="text" @click="resetDefaults">恢复默认</a-button>
    </div>

    <!-- 快捷预设切换 -->
    <div class="flex items-center gap-1.5">
      <button
        v-for="preset in PRESETS"
        :key="preset.id"
        type="button"
        class="rounded-lg px-2.5 py-1 text-[11px] transition"
        :class="
          model.trim() === preset.model
            ? 'bg-accent/15 font-medium text-accent-hi'
            : 'bg-[var(--overlay-faint)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-200'
        "
        @click="applyPreset(preset)"
      >
        {{ preset.label }}（{{ preset.model }}）
      </button>
    </div>

    <!-- 配置表单 -->
    <div class="space-y-3 rounded-xl bg-[var(--overlay-faint)] p-3">
      <div class="space-y-1">
        <label class="text-[11px] text-ui-300">API 地址</label>
        <a-input
          v-model:value="endpoint"
          size="small"
          placeholder="https://api.typesafe.ai/v1/systemone"
        />
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        <div class="space-y-1">
          <label class="text-[11px] text-ui-300">默认模型</label>
          <a-input
            v-model:value="model"
            size="small"
            placeholder="jev-latest"
          />
        </div>
        <div class="space-y-1">
          <label class="text-[11px] text-ui-300">密钥凭据名</label>
          <a-input
            v-model:value="apiKeyEnv"
            size="small"
            placeholder="TYPESAFE_API_KEY"
          />
        </div>
      </div>

      <div class="space-y-1">
        <div class="flex items-center justify-between">
          <label class="text-[11px] text-ui-300">API Key</label>
          <button
            v-if="keyPreview && !pendingDeleteKey"
            type="button"
            class="text-[10.5px] text-ui-400 transition hover:text-danger"
            @click="pendingDeleteKey = true; newKey = ''"
          >
            清除已存密钥
          </button>
          <button
            v-else-if="pendingDeleteKey"
            type="button"
            class="text-[10.5px] text-accent-hi transition hover:underline"
            @click="pendingDeleteKey = false"
          >
            撤销清除
          </button>
        </div>
        <div class="flex items-center gap-1.5">
          <a-input
            v-model:value="newKey"
            :type="revealKey ? 'text' : 'password'"
            size="small"
            :disabled="pendingDeleteKey"
            :placeholder="keyPreview ? `${keyPreview}（留空保持不变）` : 'jv_live_...'"
            class="flex-1"
          />
          <button
            type="button"
            class="flex size-7 shrink-0 items-center justify-center rounded-md bg-[var(--overlay-soft)] text-ui-400 transition hover:text-ui-100"
            :title="revealKey ? '隐藏密钥' : '显示密钥'"
            @click="revealKey = !revealKey"
          >
            <EyeOff v-if="revealKey" :size="13" />
            <Eye v-else :size="13" />
          </button>
        </div>
        <p class="text-[10.5px] text-ui-500">{{ keyHint }}</p>
      </div>

      <div class="flex justify-end pt-1">
        <a-button type="primary" size="small" :loading="saving" @click="save">
          保存配置
        </a-button>
      </div>
    </div>
  </div>
</template>
