<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { KeyRound, X } from '@lucide/vue'
import { deriveKeyEnv } from '@/data/modelCatalog'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useModelStore } from '@/stores/useModelStore'
import { useToastStore } from '@/stores/useToastStore'

/**
 * 首运行弹窗，照 DSH 的两步：版本须知 → （没配过任何密钥时）DeepSeek 密钥引导。
 * 须知用版本号落本地，配过密钥就不再问第二步。
 */
const open = defineModel<boolean>('open', { default: false })

const WELCOME_VERSION = '2026-11-20.1'
const ACK_KEY = 'createflow.welcome.v1'

const credentials = useCredentialStore()
const models = useModelStore()
const toast = useToastStore()

const step = ref<'notice' | 'key'>('notice')
const key = ref('')
const saving = ref(false)
const error = ref('')

const deepseek = models.providers.find((provider) => provider.id === 'deepseek')
const keyRef = deepseek?.apiKeyEnv || deriveKeyEnv('deepseek')

watch(
  () => open.value,
  async (value) => {
    if (!value) return
    step.value = 'notice'
    key.value = ''
    error.value = ''
    await credentials.refresh()
    const anyKey = models.providers.some((provider) => credentials.previewOf(provider.apiKeyEnv))
    if (anyKey) {
      // 已经能用某个提供商，就直接跳过密钥引导
      finish(true)
    }
  },
  { immediate: true },
)

function finish(silent = false) {
  try {
    localStorage.setItem(ACK_KEY, WELCOME_VERSION)
  } catch {
    /* storage unavailable */
  }
  open.value = false
  if (silent) toast.push('info', '已跳过首次配置', '已有可用的 API 密钥')
}

function next() {
  step.value = 'key'
}

async function saveKey() {
  if (!key.value.trim()) {
    error.value = '请输入 API 密钥后继续。'
    return
  }
  saving.value = true
  error.value = ''
  try {
    await credentials.save(keyRef, key.value.trim())
    toast.push('success', '已保存 DeepSeek 密钥', credentials.previewOf(keyRef))
    finish()
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : String(caught)
  } finally {
    saving.value = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (!open.value) return
  if (event.key === 'Escape') {
    event.stopImmediatePropagation()
    event.preventDefault()
    finish()
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[160] flex items-center justify-center bg-black/55 p-6"
    >
      <div
        class="w-[min(520px,calc(100vw-48px))] overflow-hidden rounded-2xl border border-line-strong bg-ui-850 shadow-float"
        role="dialog"
        aria-modal="true"
        :aria-label="step === 'notice' ? '预览版说明' : '添加一个 API Key 开始使用'"
      >
        <div class="flex items-start justify-between gap-3 px-6 pb-2 pt-5">
          <h2 class="text-[15px] font-medium text-ui-100">
            {{ step === 'notice' ? '预览版说明' : '添加一个 API Key 开始使用' }}
          </h2>
          <button
            class="grid size-6 shrink-0 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            aria-label="关闭"
            @click="finish()"
          >
            <X :size="13" />
          </button>
        </div>

        <div class="px-6 pb-5">
          <template v-if="step === 'notice'">
            <p class="text-[11.5px] leading-relaxed text-ui-400">
              CreateFlow 目前仍是预览版，节点、执行器和设置项都还会继续调整。这一版把模型配置做成了
              「提供商 → 模型」两层：密钥只写一次、存在本机引擎里，节点按类型挑选模型。
            </p>
            <ul class="mt-3 space-y-1.5 text-[11px] leading-relaxed text-ui-500">
              <li>· 密钥不会进入前端，只保存脱敏预览</li>
              <li>· 模型随执行计划下发，由引擎解析凭据</li>
              <li>· 「获取可用模型」会直接询问端点</li>
            </ul>
            <div class="mt-5 flex justify-end">
              <button class="btn btn-primary h-8 px-4 text-[11.5px]" @click="next">继续</button>
            </div>
          </template>

          <template v-else>
            <p class="text-[11.5px] leading-relaxed text-ui-400">
              配置 DeepSeek 官方模型，即可开始使用。也可以稍后再到「设置 → 模型」里配置。
            </p>
            <div class="mt-4 flex items-center gap-2">
              <div class="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-ui-900 text-ui-400">
                <KeyRound :size="14" />
              </div>
              <input
                v-model="key"
                type="password"
                class="field mono h-8 flex-1 text-[11px]"
                placeholder="输入 API 密钥"
                autocomplete="new-password"
                spellcheck="false"
              />
            </div>
            <p class="mt-1.5 text-[10px] text-ui-600">
              存为 {{ keyRef }}，前端只保留脱敏预览。
            </p>
            <p v-if="error" class="mt-1.5 text-[10px] text-danger">{{ error }}</p>

            <div class="mt-5 flex items-center justify-end gap-3">
              <button class="text-[11px] text-ui-400 transition hover:text-ui-100" @click="finish()">
                稍后配置
              </button>
              <button class="btn btn-primary h-8 px-4 text-[11.5px]" :disabled="saving" @click="saveKey">
                {{ saving ? '保存中…' : '保存并继续' }}
              </button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>
