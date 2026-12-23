<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  Play,
  Plus,
  RefreshCw,
  Square,
  Volume2,
  X,
} from '@lucide/vue'
import { deriveKeyEnv } from '@/data/modelCatalog'
import {
  fetchTtsVoices,
  synthesizeTtsPreview,
  type TtsVoiceInfo,
} from '@/services/cloudApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useCredentialStore } from '@/stores/useCredentialStore'
import {
  createDefaultEdgeTts,
  useSettingsStore,
  type TtsProtocol,
  type TtsProviderConfig,
} from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'

const settings = useSettingsStore()
const credentials = useCredentialStore()
const confirm = useConfirmStore()
const toast = useToastStore()

type LocaleFilter = 'zh' | 'en' | 'ja' | 'all'

const editingId = ref<string | null>(null)
const adding = ref(false)
const draft = ref<TtsProviderConfig | null>(null)
const newKey = ref('')
const revealKey = ref(false)
const pendingDeleteKey = ref(false)
const errors = ref<Record<string, string>>({})

const voices = ref<TtsVoiceInfo[]>([])
const loadingVoices = ref(false)
const localeFilter = ref<LocaleFilter>('zh')
const previewText = ref('你好，这是语音合成音色试听。')
const previewingId = ref<string | null>(null)
const playingId = ref<string | null>(null)

let audioEl: HTMLAudioElement | null = null
let audioUrl: string | null = null

const PROTOCOLS: Array<{ id: TtsProtocol; label: string; badge: string; desc: string }> = [
  {
    id: 'edge',
    label: 'Edge TTS（免费）',
    badge: 'Edge',
    desc: '使用 Microsoft Edge 神经网络语音合成，免 API 密钥，支持 300+ 多语言音色。',
  },
  {
    id: 'openai-tts',
    label: 'OpenAI 兼容 TTS',
    badge: 'API',
    desc: '连接 OpenAI 或兼容 /audio/speech 接口的第三方 TTS 服务（如中转站、自部署语音服务）。',
  },
]

const LOCALE_TABS: Array<{ id: LocaleFilter; label: string }> = [
  { id: 'zh', label: '中文' },
  { id: 'en', label: '英文' },
  { id: 'ja', label: '日文' },
  { id: 'all', label: '全部' },
]

const RATE_OPTIONS = ['-40%', '-25%', '-10%', '+0%', '+10%', '+25%', '+50%']
const PITCH_OPTIONS = ['-20Hz', '-10Hz', '+0Hz', '+10Hz', '+20Hz']

const filteredVoices = computed(() => {
  const list = voices.value.filter((v) => {
    const lc = v.locale.toLowerCase()
    if (localeFilter.value === 'zh') return lc.startsWith('zh-')
    if (localeFilter.value === 'en') return lc.startsWith('en-')
    if (localeFilter.value === 'ja') return lc.startsWith('ja-')
    return true
  })
  const curVoice = draft.value?.voice
  if (curVoice && !list.some((v) => v.id === curVoice)) {
    const hit = voices.value.find((v) => v.id === curVoice)
    if (hit) return [hit, ...list]
  }
  return list
})

const currentKeyPreview = computed(() =>
  draft.value?.apiKeyEnv ? credentials.previewOf(draft.value.apiKeyEnv) : '',
)

const ttsProtocols = computed(() => PROTOCOLS)
const draftProtocolDesc = computed(
  () => PROTOCOLS.find((p) => p.id === draft.value?.protocol)?.desc ?? '',
)

function protocolBadge(protocol: TtsProtocol): string {
  return PROTOCOLS.find((p) => p.id === protocol)?.badge ?? protocol
}

function voiceDisplayName(voiceId: string): string {
  const hit = voices.value.find((v) => v.id === voiceId)
  return hit ? hit.name : voiceId
}

function uniqueId(base: string): string {
  const exists = (id: string) => settings.ttsProviders.some((p) => p.id === id)
  if (!exists(base)) return base
  let idx = 2
  while (exists(`${base}-${idx}`)) idx += 1
  return `${base}-${idx}`
}

function openEdit(provider: TtsProviderConfig) {
  adding.value = false
  editingId.value = provider.id
  draft.value = { ...provider }
  newKey.value = ''
  revealKey.value = false
  pendingDeleteKey.value = false
  errors.value = {}
  if (provider.protocol === 'edge' && voices.value.length === 0) {
    void loadVoices(false)
  }
}

function openAdd() {
  editingId.value = null
  adding.value = true
  const id = uniqueId('tts-edge')
  draft.value = createDefaultEdgeTts({ id, name: 'Edge TTS' })
  newKey.value = ''
  revealKey.value = false
  pendingDeleteKey.value = false
  errors.value = {}
  if (voices.value.length === 0) {
    void loadVoices(false)
  }
}

function switchProtocol(protocol: TtsProtocol) {
  if (!draft.value) return
  draft.value.protocol = protocol
  errors.value = {}
  if (protocol === 'edge') {
    if (!draft.value.name || draft.value.name === 'OpenAI TTS') draft.value.name = 'Edge TTS'
    if (!draft.value.voice || draft.value.voice === 'alloy') {
      draft.value.voice = 'zh-CN-XiaoxiaoNeural'
    }
    draft.value.rate = draft.value.rate || '+0%'
    draft.value.pitch = draft.value.pitch || '+0Hz'
    if (voices.value.length === 0) void loadVoices(false)
  } else {
    if (!draft.value.name || draft.value.name === 'Edge TTS') draft.value.name = 'OpenAI TTS'
    if (!draft.value.baseURL) draft.value.baseURL = 'https://api.openai.com/v1'
    if (!draft.value.model) draft.value.model = 'tts-1'
    if (!draft.value.voice || draft.value.voice.endsWith('Neural')) draft.value.voice = 'alloy'
    if (!draft.value.apiKeyEnv) draft.value.apiKeyEnv = deriveKeyEnv(`tts-${draft.value.id}`)
  }
}

function closeCard() {
  draft.value = null
  editingId.value = null
  adding.value = false
  newKey.value = ''
  pendingDeleteKey.value = false
  errors.value = {}
}

function validate(): boolean {
  const cur = draft.value
  if (!cur) return false
  const next: Record<string, string> = {}
  if (!cur.name.trim()) next.name = '显示名称不能为空。'
  if (!cur.voice.trim()) next.voice = '请选择或填写音色。'
  if (cur.protocol === 'openai-tts' && !cur.baseURL?.trim()) {
    next.baseURL = '请填写 TTS API 地址。'
  }
  errors.value = next
  return Object.keys(next).length === 0
}

async function save() {
  if (!draft.value || !validate()) return
  const cur = { ...draft.value, name: draft.value.name.trim(), voice: draft.value.voice.trim() }
  if (cur.protocol === 'openai-tts') {
    if (newKey.value.trim()) {
      const refEnv = cur.apiKeyEnv || deriveKeyEnv(`tts-${cur.id}`)
      cur.apiKeyEnv = refEnv
      await credentials.save(refEnv, newKey.value.trim())
    } else if (pendingDeleteKey.value && cur.apiKeyEnv) {
      await credentials.remove(cur.apiKeyEnv)
    }
  }
  settings.saveTtsProvider(cur)
  toast.push('success', `已保存 ${cur.name}。`)
  closeCard()
}

async function removeProvider(provider: TtsProviderConfig) {
  const ok = await confirm.ask({
    title: `删除 ${provider.name}？`,
    message: `删除后将移除 TTS 配置「${provider.name}」。`,
    confirmLabel: `删除 ${provider.name}`,
  })
  if (!ok) return
  if (provider.protocol === 'openai-tts' && provider.apiKeyEnv && credentials.previewOf(provider.apiKeyEnv)) {
    await credentials.remove(provider.apiKeyEnv).catch(() => undefined)
  }
  settings.removeTtsProvider(provider.id)
  if (editingId.value === provider.id) closeCard()
  toast.push('info', `已删除 ${provider.name}`)
}

async function loadVoices(refresh = false) {
  loadingVoices.value = true
  try {
    voices.value = await fetchTtsVoices(settings.normalizedUrl, refresh)
  } finally {
    loadingVoices.value = false
  }
}

function stopAudio() {
  if (audioEl) {
    audioEl.pause()
    audioEl.currentTime = 0
    audioEl = null
  }
  if (audioUrl) {
    URL.revokeObjectURL(audioUrl)
    audioUrl = null
  }
  playingId.value = null
}

async function playPreview(target: TtsProviderConfig, inlineKey = '') {
  const key = target.id
  if (playingId.value === key) {
    stopAudio()
    return
  }
  if (previewingId.value) return
  previewingId.value = key
  try {
    const blob = await synthesizeTtsPreview(settings.normalizedUrl, {
      protocol: target.protocol,
      text: previewText.value.trim() || '你好，这是语音合成音色试听。',
      voice: target.voice,
      rate: target.rate,
      pitch: target.pitch,
      baseURL: target.baseURL,
      apiKeyEnv: target.apiKeyEnv,
      apiKey: inlineKey.trim() || undefined,
      model: target.model,
    })
    stopAudio()
    audioUrl = URL.createObjectURL(blob)
    audioEl = new Audio(audioUrl)
    audioEl.onended = () => stopAudio()
    audioEl.onerror = () => {
      stopAudio()
      toast.push('error', '试听播放失败')
    }
    playingId.value = key
    await audioEl.play()
  } catch (err) {
    stopAudio()
    toast.push('error', 'TTS 试听失败', err instanceof Error ? err.message : String(err))
  } finally {
    previewingId.value = null
  }
}

onMounted(() => {
  void loadVoices(false)
})

onBeforeUnmount(() => {
  stopAudio()
})
</script>

<template>
  <div>
    <div class="flex items-center gap-1.5 text-[12.5px] font-medium text-ui-100">
      <Volume2 :size="13" class="text-accent-hi" />
      <span>TTS 语音合成</span>
    </div>
    <p class="mt-0.5 pb-3 text-[11px] leading-[18px] text-ui-500">
      支持配置多家语音合成服务（已预置免费免密钥的 Edge TTS），可按需切换默认服务、选择音色并试听。
    </p>

    <div class="border-t border-line">
      <div
        v-if="settings.ttsProviders.length === 0 && !adding"
        class="border-b border-line py-5 text-center text-[11px] text-ui-500"
      >
        暂未配置 TTS 服务，点击下方按钮添加。
      </div>

      <template v-for="provider in settings.ttsProviders" :key="provider.id">
        <div class="flex h-11 items-center gap-2.5 border-b border-line px-1">
          <Volume2 :size="12.5" class="shrink-0 text-ui-400" />
          <span class="min-w-0 truncate text-[12.5px] text-ui-100">{{ provider.name }}</span>
          <span class="mono shrink-0 rounded bg-accent/15 px-1.5 py-[1px] text-[9px] text-accent-hi">
            {{ protocolBadge(provider.protocol) }}
          </span>
          <span
            v-if="settings.defaultTtsId === provider.id"
            class="shrink-0 rounded bg-success/15 px-1.5 py-[1px] text-[9px] text-success"
          >
            默认
          </span>
          <span
            class="min-w-0 truncate text-[10px] text-ui-400"
            :title="provider.voice"
          >
            {{ voiceDisplayName(provider.voice) }}
          </span>

          <div class="ml-auto flex shrink-0 items-center gap-1">
            <a-button
              v-if="settings.defaultTtsId !== provider.id"
              type="text"
              size="small"
              class="text-[10.5px]"
              @click="settings.defaultTtsId = provider.id"
            >
              设为默认
            </a-button>
            <a-button
              type="text"
              size="small"
              :loading="previewingId === provider.id"
              class="inline-flex items-center gap-1 text-[11px]"
              @click="playPreview(provider)"
            >
              <template v-if="previewingId !== provider.id" #icon>
                <Square v-if="playingId === provider.id" :size="9.5" />
                <Play v-else :size="10" />
              </template>
              {{ playingId === provider.id ? '停止' : '试听' }}
            </a-button>
            <a-button
              type="text"
              size="small"
              class="text-[11px]"
              @click="editingId === provider.id && !adding ? closeCard() : openEdit(provider)"
            >
              {{ editingId === provider.id && !adding ? '收起' : '编辑' }}
            </a-button>
            <a-button
              type="text"
              danger
              size="small"
              class="text-[11px]"
              @click="removeProvider(provider)"
            >
              删除
            </a-button>
          </div>
        </div>

        <!-- 行内编辑卡片 -->
        <div
          v-if="editingId === provider.id && draft && !adding"
          class="space-y-2.5 border-b border-line bg-[var(--overlay-faint)] px-1 pb-4 pt-3"
        >
          <div class="flex items-center justify-between">
            <h3 class="text-[12.5px] font-medium text-ui-100">{{ draft.name }}</h3>
            <button
              class="grid size-6 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              aria-label="关闭"
              @click="closeCard"
            >
              <X :size="13" />
            </button>
          </div>

          <a-form layout="vertical" class="space-y-2.5">
          <div class="grid grid-cols-2 gap-2">
            <a-form-item label="显示名称" class="mb-0">
              <a-input v-model:value="draft.name" size="small" :spellcheck="false" />
              <span v-if="errors.name" class="mt-1 block text-[10px] text-danger">{{ errors.name }}</span>
            </a-form-item>

            <a-form-item label="服务类型" class="mb-0">
              <a-select
                :value="draft.protocol"
                size="small"
                class="w-full"
                @update:value="(val: any) => switchProtocol(val as TtsProtocol)"
              >
                <a-select-option v-for="p in PROTOCOLS" :key="p.id" :value="p.id">{{ p.label }}</a-select-option>
              </a-select>
            </a-form-item>
          </div>

          <!-- Edge TTS 音色与参数 -->
          <template v-if="draft.protocol === 'edge'">
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="label-cap">选择音色</span>
                <div class="flex items-center gap-1.5">
                  <a-radio-group v-model:value="localeFilter" size="small" button-style="solid">
                    <a-radio-button v-for="tab in LOCALE_TABS" :key="tab.id" :value="tab.id" class="px-2 text-[10px]">
                      {{ tab.label }}
                    </a-radio-button>
                  </a-radio-group>
                  <a-button
                    type="text"
                    size="small"
                    title="刷新音色列表"
                    :loading="loadingVoices"
                    class="flex items-center justify-center"
                    @click="loadVoices(true)"
                  >
                    <template v-if="!loadingVoices" #icon><RefreshCw :size="10" /></template>
                  </a-button>
                </div>
              </div>

              <a-select v-model:value="draft.voice" size="small" class="w-full" show-search>
                <a-select-option v-if="filteredVoices.length === 0" :value="draft.voice">
                  {{ loadingVoices ? '正在加载 Edge 音色列表…' : draft.voice }}
                </a-select-option>
                <a-select-option v-for="v in filteredVoices" :key="v.id" :value="v.id">
                  {{ v.name }} · {{ v.locale }}
                </a-select-option>
              </a-select>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <a-form-item label="语速" class="mb-0">
                <a-select v-model:value="draft.rate" size="small" class="mono w-full">
                  <a-select-option v-for="r in RATE_OPTIONS" :key="r" :value="r">
                    {{ r === '+0%' ? '正常 (+0%)' : r }}
                  </a-select-option>
                </a-select>
              </a-form-item>

              <a-form-item label="音调" class="mb-0">
                <a-select v-model:value="draft.pitch" size="small" class="mono w-full">
                  <a-select-option v-for="p in PITCH_OPTIONS" :key="p" :value="p">
                    {{ p === '+0Hz' ? '正常 (+0Hz)' : p }}
                  </a-select-option>
                </a-select>
              </a-form-item>
            </div>
          </template>

          <!-- OpenAI 兼容 TTS API 配置 -->
          <template v-else>
            <a-form-item label="API 地址" class="mb-0">
              <a-input
                v-model:value="draft.baseURL"
                size="small"
                class="mono w-full"
                placeholder="https://api.openai.com/v1"
                :spellcheck="false"
              />
              <span v-if="errors.baseURL" class="mt-1 block text-[10px] text-danger">
                {{ errors.baseURL }}
              </span>
            </a-form-item>

            <a-form-item label="API 密钥" class="mb-0">
              <a-input-password
                v-model:value="newKey"
                size="small"
                class="mono w-full"
                :placeholder="currentKeyPreview || '输入 API 密钥'"
                autocomplete="new-password"
                :spellcheck="false"
                @update:value="pendingDeleteKey = false"
              />
            </a-form-item>

            <div class="grid grid-cols-2 gap-2">
              <a-form-item label="模型 ID" class="mb-0">
                <a-input
                  v-model:value="draft.model"
                  size="small"
                  class="mono w-full"
                  placeholder="tts-1 / gpt-4o-mini-tts"
                  :spellcheck="false"
                />
              </a-form-item>
              <a-form-item label="音色 ID" class="mb-0">
                <a-input
                  v-model:value="draft.voice"
                  size="small"
                  class="mono w-full"
                  placeholder="alloy / nova / shimmer"
                  :spellcheck="false"
                />
                <span v-if="errors.voice" class="mt-1 block text-[10px] text-danger">
                  {{ errors.voice }}
                </span>
              </a-form-item>
            </div>
          </template>

          <!-- 试听 -->
          <div>
            <span class="label-cap mb-1 block">音色试听</span>
            <div class="flex items-center gap-1.5">
              <a-input
                v-model:value="previewText"
                size="small"
                class="min-w-0 flex-1"
                placeholder="输入试听文本…"
                :spellcheck="false"
                @press-enter="playPreview(draft!, newKey)"
              />
              <a-button
                size="small"
                :loading="previewingId === draft!.id"
                class="inline-flex shrink-0 items-center gap-1"
                @click="playPreview(draft!, newKey)"
              >
                <template v-if="previewingId !== draft!.id" #icon>
                  <Square v-if="playingId === draft!.id" :size="10" />
                  <Play v-else :size="11" />
                </template>
                {{ previewingId === draft!.id ? '合成中…' : playingId === draft!.id ? '停止' : '试听' }}
              </a-button>
            </div>
          </div>

          <div class="flex justify-end gap-2 pt-2">
            <a-button size="small" @click="closeCard">取消</a-button>
            <a-button type="primary" size="small" @click="save">保存</a-button>
          </div>
          </a-form>
        </div>
      </template>
    </div>

    <!-- 添加 TTS -->
    <div v-if="!adding" class="pt-3">
      <button class="btn h-7 px-2.5 text-[11px]" @click="openAdd">
        <Plus :size="11" />
        添加 TTS 服务
      </button>
    </div>

    <div v-else-if="draft" class="mt-3 space-y-2.5 rounded-xl border border-line bg-ui-900/40 px-3 py-3">
      <div class="flex items-center justify-between">
        <h3 class="text-[12.5px] font-medium text-ui-100">添加 TTS 服务</h3>
        <button
          class="grid size-6 place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
          aria-label="关闭"
          @click="closeCard"
        >
          <X :size="13" />
        </button>
      </div>

      <a-radio-group
        :value="draft.protocol"
        size="small"
        button-style="solid"
        class="flex w-full"
        @update:value="(val: any) => switchProtocol(val as TtsProtocol)"
      >
        <a-radio-button
          v-for="p in ttsProtocols"
          :key="p.id"
          :value="p.id"
          class="flex-1 text-center text-[11px]"
        >
          {{ p.label }}
        </a-radio-button>
      </a-radio-group>
      <p class="text-[10px] leading-relaxed text-ui-600">
        {{ draftProtocolDesc }}
      </p>

      <a-form layout="vertical" class="space-y-2.5">
        <a-form-item label="显示名称" class="mb-0">
          <a-input v-model:value="draft.name" size="small" :spellcheck="false" />
          <span v-if="errors.name" class="mt-1 block text-[10px] text-danger">{{ errors.name }}</span>
        </a-form-item>

        <template v-if="draft.protocol === 'edge'">
          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <span class="label-cap">选择音色</span>
              <div class="flex items-center gap-1.5">
                <a-radio-group v-model:value="localeFilter" size="small" button-style="solid">
                  <a-radio-button v-for="tab in LOCALE_TABS" :key="tab.id" :value="tab.id" class="px-2 text-[10px]">
                    {{ tab.label }}
                  </a-radio-button>
                </a-radio-group>
                <a-button
                  type="text"
                  size="small"
                  title="刷新音色列表"
                  :loading="loadingVoices"
                  class="flex items-center justify-center"
                  @click="loadVoices(true)"
                >
                  <template v-if="!loadingVoices" #icon><RefreshCw :size="10" /></template>
                </a-button>
              </div>
            </div>

            <a-select v-model:value="draft.voice" size="small" class="w-full" show-search>
              <a-select-option v-if="filteredVoices.length === 0" :value="draft.voice">
                {{ loadingVoices ? '正在加载 Edge 音色列表…' : draft.voice }}
              </a-select-option>
              <a-select-option v-for="v in filteredVoices" :key="v.id" :value="v.id">
                {{ v.name }} · {{ v.locale }}
              </a-select-option>
            </a-select>
          </div>

          <div class="grid grid-cols-2 gap-2">
            <a-form-item label="语速" class="mb-0">
              <a-select v-model:value="draft.rate" size="small" class="mono w-full">
                <a-select-option v-for="r in RATE_OPTIONS" :key="r" :value="r">
                  {{ r === '+0%' ? '正常 (+0%)' : r }}
                </a-select-option>
              </a-select>
            </a-form-item>
            <a-form-item label="音调" class="mb-0">
              <a-select v-model:value="draft.pitch" size="small" class="mono w-full">
                <a-select-option v-for="p in PITCH_OPTIONS" :key="p" :value="p">
                  {{ p === '+0Hz' ? '正常 (+0Hz)' : p }}
                </a-select-option>
              </a-select>
            </a-form-item>
          </div>
        </template>

        <template v-else>
          <a-form-item label="API 地址" class="mb-0">
            <a-input
              v-model:value="draft.baseURL"
              size="small"
              class="mono w-full"
              placeholder="https://api.openai.com/v1"
              :spellcheck="false"
            />
            <span v-if="errors.baseURL" class="mt-1 block text-[10px] text-danger">
              {{ errors.baseURL }}
            </span>
          </a-form-item>

          <a-form-item label="API 密钥" class="mb-0">
            <a-input-password
              v-model:value="newKey"
              size="small"
              class="mono w-full"
              placeholder="输入 API 密钥"
              autocomplete="new-password"
              :spellcheck="false"
            />
          </a-form-item>

          <div class="grid grid-cols-2 gap-2">
            <a-form-item label="模型 ID" class="mb-0">
              <a-input
                v-model:value="draft.model"
                size="small"
                class="mono w-full"
                placeholder="tts-1 / gpt-4o-mini-tts"
                :spellcheck="false"
              />
            </a-form-item>
            <a-form-item label="音色 ID" class="mb-0">
              <a-input
                v-model:value="draft.voice"
                size="small"
                class="mono w-full"
                placeholder="alloy / nova / shimmer"
                :spellcheck="false"
              />
              <span v-if="errors.voice" class="mt-1 block text-[10px] text-danger">
                {{ errors.voice }}
              </span>
            </a-form-item>
          </div>
        </template>

        <div>
          <span class="label-cap mb-1 block">音色试听</span>
          <div class="flex items-center gap-1.5">
            <a-input
              v-model:value="previewText"
              size="small"
              class="min-w-0 flex-1"
              placeholder="输入试听文本…"
              :spellcheck="false"
              @press-enter="playPreview(draft!, newKey)"
            />
            <a-button
              size="small"
              :loading="previewingId === draft!.id"
              class="inline-flex shrink-0 items-center gap-1"
              @click="playPreview(draft!, newKey)"
            >
              <template v-if="previewingId !== draft!.id" #icon>
                <Square v-if="playingId === draft!.id" :size="10" />
                <Play v-else :size="11" />
              </template>
              {{ previewingId === draft!.id ? '合成中…' : playingId === draft!.id ? '停止' : '试听' }}
            </a-button>
          </div>
        </div>

        <div class="flex justify-end gap-2 pt-2">
          <a-button size="small" @click="closeCard">取消</a-button>
          <a-button type="primary" size="small" @click="save">保存</a-button>
        </div>
      </a-form>
    </div>
  </div>
</template>
