<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  Check,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Plus,
  RefreshCw,
  Trash2,
} from '@lucide/vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'

const credentials = useCredentialStore()
const models = useModelStore()
const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const refreshing = ref(false)
const editingRef = ref<string | null>(null)
const editingNewRef = ref('')
const editingValue = ref('')
const editingReveal = ref(false)
const savingRef = ref<string | null>(null)

const addingNew = ref(false)
const newRef = ref('')
const newValue = ref('')
const newReveal = ref(false)

const savedRefs = computed(() =>
  Object.keys(credentials.previews).sort((a, b) => a.localeCompare(b)),
)

async function refreshList() {
  refreshing.value = true
  try {
    await credentials.refresh()
  } finally {
    refreshing.value = false
  }
}

onMounted(() => {
  void refreshList()
})

function startEdit(refKey: string) {
  addingNew.value = false
  editingRef.value = refKey
  editingNewRef.value = refKey
  editingValue.value = ''
  editingReveal.value = false
}

function cancelEdit() {
  editingRef.value = null
  editingNewRef.value = ''
  editingValue.value = ''
  editingReveal.value = false
}

function syncRenamedRefAcrossProviders(oldRef: string, nextRef: string) {
  for (const p of models.providers) {
    if (p.apiKeyEnv === oldRef) {
      models.saveProvider({ ...p, apiKeyEnv: nextRef })
    }
  }
  for (const tts of settings.ttsProviders) {
    if (tts.apiKeyEnv === oldRef) {
      settings.saveTtsProvider({ ...tts, apiKeyEnv: nextRef })
    }
  }
}

async function saveEdit() {
  const oldRef = editingRef.value
  const nextRef = editingNewRef.value.trim()
  const val = editingValue.value.trim()
  if (!oldRef) return
  if (!nextRef) {
    toast.push('error', '凭据名称不能为空')
    return
  }
  const renamed = oldRef !== nextRef

  if (!renamed && !val) {
    cancelEdit()
    return
  }

  savingRef.value = oldRef
  try {
    if (renamed) {
      await credentials.rename(oldRef, nextRef)
      syncRenamedRefAcrossProviders(oldRef, nextRef)
    }
    if (val) {
      const preview = await credentials.save(nextRef, val)
      toast.push('success', renamed ? `已更新为「${nextRef}」` : `已更新密钥「${nextRef}」`, preview)
    } else if (renamed) {
      toast.push('success', '已更新凭据名称', `${oldRef} → ${nextRef}`)
    }
    cancelEdit()
  } catch (err) {
    toast.push('error', '保存密钥失败', err instanceof Error ? err.message : String(err))
  } finally {
    savingRef.value = null
  }
}

function startAddNew() {
  cancelEdit()
  addingNew.value = true
  newRef.value = ''
  newValue.value = ''
  newReveal.value = false
}

function cancelAddNew() {
  addingNew.value = false
  newRef.value = ''
  newValue.value = ''
  newReveal.value = false
}

async function saveNew() {
  const refKey = newRef.value.trim()
  const val = newValue.value.trim()
  if (!refKey) {
    toast.push('error', '请输入凭据名称', '例如 DEEPSEEK_API_KEY 或 CUSTOM_KEY')
    return
  }
  if (!val) {
    toast.push('error', '请输入密钥内容')
    return
  }
  savingRef.value = refKey
  try {
    const preview = await credentials.save(refKey, val)
    toast.push('success', `已存入密钥「${refKey}」`, preview)
    cancelAddNew()
  } catch (err) {
    toast.push('error', '保存密钥失败', err instanceof Error ? err.message : String(err))
  } finally {
    savingRef.value = null
  }
}

async function removeKey(refKey: string) {
  const ok = await confirm.ask({
    title: `删除密钥「${refKey}」？`,
    message: '删除后依赖该凭据的服务将无法鉴权（若系统环境变量中未配置）。',
    confirmLabel: '删除密钥',
  })
  if (!ok) return
  try {
    await credentials.remove(refKey)
    if (editingRef.value === refKey) cancelEdit()
    toast.push('info', '已删除密钥', refKey)
  } catch (err) {
    toast.push('error', '删除失败', err instanceof Error ? err.message : String(err))
  }
}
</script>

<template>
  <div class="space-y-4">
    <!-- Header -->
    <div class="flex items-start justify-between gap-3">
      <div>
        <div class="flex items-center gap-1.5 text-[13px] font-medium text-ui-100">
          <KeyRound :size="14" class="text-accent-hi" />
          <span>密钥管理</span>
        </div>
        <p class="mt-1 text-[11px] leading-relaxed text-ui-500">
          所有密钥仅保存在本机后端凭据库（<span class="mono">credentials.json</span>），前端只显示脱敏预览，明文不会回传或暴露。
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          class="btn h-7 px-2.5 text-[10.5px]"
          :disabled="refreshing"
          @click="refreshList"
        >
          <RefreshCw :size="11" :class="refreshing && 'animate-spin-slow'" />
          刷新
        </button>
        <button
          type="button"
          class="btn h-7 border-accent/40 bg-accent/15 px-2.5 text-[10.5px] text-accent-hi hover:bg-accent/25"
          @click="startAddNew"
        >
          <Plus :size="11" />
          存入新密钥
        </button>
      </div>
    </div>

    <div
      v-if="credentials.error"
      class="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-[11px] text-danger"
    >
      无法读取凭据列表（请确认后端服务已连接）：{{ credentials.error }}
    </div>

    <!-- Add new credential form -->
    <div
      v-if="addingNew"
      class="rounded-xl border border-accent/40 bg-ui-900/80 p-3.5 space-y-2.5"
    >
      <div class="text-[11.5px] font-medium text-ui-100">存入新密钥</div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <label class="mb-1 block text-[10px] text-ui-400">凭据名称</label>
          <input
            v-model="newRef"
            class="field mono h-8 w-full px-2.5 text-[11px]"
            placeholder="例如：DEEPSEEK_API_KEY"
            spellcheck="false"
            @keydown.enter.prevent="saveNew"
          />
        </div>
        <div>
          <label class="mb-1 block text-[10px] text-ui-400">密钥值</label>
          <div class="relative">
            <input
              v-model="newValue"
              :type="newReveal ? 'text' : 'password'"
              class="field mono h-8 w-full pl-2.5 pr-8 text-[11px]"
              placeholder="粘贴 sk-..."
              spellcheck="false"
              autocomplete="off"
              @keydown.enter.prevent="saveNew"
            />
            <button
              type="button"
              class="absolute right-2 top-1/2 -translate-y-1/2 text-ui-500 hover:text-ui-200"
              :title="newReveal ? '隐藏' : '显示'"
              @click="newReveal = !newReveal"
            >
              <EyeOff v-if="newReveal" :size="12" />
              <Eye v-else :size="12" />
            </button>
          </div>
        </div>
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" class="btn h-7 px-2.5 text-[10.5px]" @click="cancelAddNew">
          取消
        </button>
        <button
          type="button"
          class="btn h-7 border-accent/50 bg-accent/20 px-3 text-[10.5px] text-accent-hi hover:bg-accent/30"
          :disabled="savingRef !== null"
          @click="saveNew"
        >
          <LoaderCircle v-if="savingRef === newRef.trim()" :size="11" class="animate-spin-slow" />
          <Check v-else :size="11" />
          存入密钥
        </button>
      </div>
    </div>

    <!-- Saved credentials list -->
    <div v-if="savedRefs.length > 0" class="space-y-2">
      <div
        v-for="refKey in savedRefs"
        :key="refKey"
        class="rounded-xl border border-line bg-ui-900/50 px-3.5 py-2.5 space-y-2"
      >
        <div class="flex items-center justify-between gap-3">
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <span class="mono truncate text-[11.5px] font-medium text-ui-100">{{ refKey }}</span>
            <span
              class="mono shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-[1px] text-[9.5px] text-emerald-400"
            >
              {{ credentials.previewOf(refKey) }}
            </span>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <button type="button" class="btn h-7 px-2.5 text-[10.5px]" @click="startEdit(refKey)">
              更新
            </button>
            <button
              type="button"
              class="grid size-7 place-items-center rounded-lg text-ui-400 transition hover:bg-danger/15 hover:text-danger"
              title="删除密钥"
              @click="removeKey(refKey)"
            >
              <Trash2 :size="12" />
            </button>
          </div>
        </div>

        <div v-if="editingRef === refKey" class="space-y-2 pt-1">
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              v-model="editingNewRef"
              class="field mono h-8 w-full px-2.5 text-[11px]"
              placeholder="凭据名称"
              spellcheck="false"
              @keydown.enter.prevent="saveEdit"
            />
            <div class="relative">
              <input
                v-model="editingValue"
                :type="editingReveal ? 'text' : 'password'"
                class="field mono h-8 w-full pl-2.5 pr-8 text-[11px]"
                placeholder="新密钥（留空则仅改凭据名）"
                spellcheck="false"
                autocomplete="off"
                @keydown.enter.prevent="saveEdit"
              />
              <button
                type="button"
                class="absolute right-2 top-1/2 -translate-y-1/2 text-ui-500 hover:text-ui-200"
                @click="editingReveal = !editingReveal"
              >
                <EyeOff v-if="editingReveal" :size="12" />
                <Eye v-else :size="12" />
              </button>
            </div>
          </div>
          <div class="flex justify-end gap-1.5">
            <button type="button" class="btn h-7 px-2.5 text-[10.5px]" @click="cancelEdit">
              取消
            </button>
            <button
              type="button"
              class="btn h-7 border-accent/50 bg-accent/20 px-3 text-[10.5px] text-accent-hi"
              :disabled="savingRef === refKey"
              @click="saveEdit"
            >
              <LoaderCircle v-if="savingRef === refKey" :size="11" class="animate-spin-slow" />
              <Check v-else :size="11" />
              保存
            </button>
          </div>
        </div>
      </div>
    </div>

    <div
      v-else-if="!addingNew"
      class="rounded-xl border border-dashed border-line px-4 py-8 text-center text-[11px] text-ui-500"
    >
      暂无已存密钥，点击右上角「存入新密钥」即可添加。
    </div>
  </div>
</template>
