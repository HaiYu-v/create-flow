<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  Check,
  KeyRound,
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
    <!-- 顶部标题与操作栏 -->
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
        <a-button
          size="small"
          :loading="refreshing"
          class="inline-flex items-center gap-1"
          @click="refreshList"
        >
          <template v-if="!refreshing" #icon><RefreshCw :size="11" /></template>
          刷新
        </a-button>
        <a-button
          type="primary"
          size="small"
          class="inline-flex items-center gap-1"
          @click="startAddNew"
        >
          <template #icon><Plus :size="11" /></template>
          存入新密钥
        </a-button>
      </div>
    </div>

    <a-alert
      v-if="credentials.error"
      type="error"
      show-icon
      :message="`无法读取凭据列表（请确认后端服务已连接）：${credentials.error}`"
    />

    <!-- 新增密钥表单 -->
    <div
      v-if="addingNew"
      class="space-y-2.5 rounded-xl border border-accent/40 bg-ui-900/80 p-3.5"
    >
      <div class="text-[11.5px] font-medium text-ui-100">存入新密钥</div>
      <a-form layout="vertical" @finish="saveNew">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <a-form-item label="凭据名称" class="mb-2">
            <a-input
              v-model:value="newRef"
              size="small"
              class="mono"
              placeholder="例如：DEEPSEEK_API_KEY"
              :spellcheck="false"
              @press-enter="saveNew"
            />
          </a-form-item>
          <a-form-item label="密钥值" class="mb-2">
            <a-input-password
              v-model:value="newValue"
              size="small"
              class="mono"
              placeholder="粘贴 sk-..."
              :spellcheck="false"
              autocomplete="off"
              @press-enter="saveNew"
            />
          </a-form-item>
        </div>
        <div class="flex justify-end gap-2">
          <a-button size="small" @click="cancelAddNew">取消</a-button>
          <a-button
            type="primary"
            size="small"
            :loading="savingRef !== null && savingRef === newRef.trim()"
            class="inline-flex items-center gap-1"
            @click="saveNew"
          >
            <template v-if="!(savingRef !== null && savingRef === newRef.trim())" #icon>
              <Check :size="11" />
            </template>
            存入密钥
          </a-button>
        </div>
      </a-form>
    </div>

    <!-- 已存密钥列表 -->
    <div v-if="savedRefs.length > 0" class="space-y-2">
      <div
        v-for="refKey in savedRefs"
        :key="refKey"
        class="space-y-2 rounded-xl border border-line bg-ui-900/50 px-3.5 py-2.5"
      >
        <div class="flex items-center justify-between gap-3">
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <span class="mono truncate text-[11.5px] font-medium text-ui-100">{{ refKey }}</span>
            <a-tag color="success" class="mono m-0 shrink-0 text-[9.5px]">
              {{ credentials.previewOf(refKey) }}
            </a-tag>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <a-button size="small" @click="startEdit(refKey)">更新</a-button>
            <a-button
              type="text"
              danger
              size="small"
              title="删除密钥"
              class="flex items-center justify-center"
              @click="removeKey(refKey)"
            >
              <template #icon><Trash2 :size="12" /></template>
            </a-button>
          </div>
        </div>

        <a-form v-if="editingRef === refKey" layout="vertical" class="pt-1" @finish="saveEdit">
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <a-form-item class="mb-2">
              <a-input
                v-model:value="editingNewRef"
                size="small"
                class="mono"
                placeholder="凭据名称"
                :spellcheck="false"
                @press-enter="saveEdit"
              />
            </a-form-item>
            <a-form-item class="mb-2">
              <a-input-password
                v-model:value="editingValue"
                size="small"
                class="mono"
                placeholder="新密钥（留空则仅改凭据名）"
                :spellcheck="false"
                autocomplete="off"
                @press-enter="saveEdit"
              />
            </a-form-item>
          </div>
          <div class="flex justify-end gap-1.5">
            <a-button size="small" @click="cancelEdit">取消</a-button>
            <a-button
              type="primary"
              size="small"
              :loading="savingRef === refKey"
              class="inline-flex items-center gap-1"
              @click="saveEdit"
            >
              <template v-if="savingRef !== refKey" #icon><Check :size="11" /></template>
              保存
            </a-button>
          </div>
        </a-form>
      </div>
    </div>

    <a-empty
      v-else-if="!addingNew"
      class="rounded-xl border border-dashed border-line py-8"
      description="暂无已存密钥，点击右上角「存入新密钥」即可添加。"
    />
  </div>
</template>
