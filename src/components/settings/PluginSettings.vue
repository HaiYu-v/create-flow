<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ChevronDown, FolderOpen, FolderPlus, Puzzle, RefreshCw, Trash2, Upload } from '@lucide/vue'
import DirectoryInput from '@/components/DirectoryInput.vue'
import WidgetField from '@/components/WidgetField.vue'
import { usePluginStore } from '@/stores/usePluginStore'
import { useToastStore } from '@/stores/useToastStore'
import type { WidgetValue } from '@/types/graph'

const pluginStore = usePluginStore()
const toast = useToastStore()

const dirInput = ref('')
const copyOnImport = ref(false)
const importingDir = ref(false)
const importingZip = ref(false)
const reloading = ref(false)
const togglingId = ref('')
const removingId = ref('')
const savingConfigId = ref('')
const expandedIds = ref<Record<string, boolean>>({})
const draftConfigs = ref<Record<string, Record<string, WidgetValue>>>({})
const zipInputRef = ref<HTMLInputElement | null>(null)

function getPluginSummary(plugin: { manifest: { nodes: unknown[]; sidebarMenus?: unknown[] } }): string {
  const parts: string[] = []
  if (plugin.manifest.sidebarMenus?.length) parts.push(`${plugin.manifest.sidebarMenus.length} 个菜单`)
  if (plugin.manifest.nodes.length) parts.push(`${plugin.manifest.nodes.length} 个组件`)
  return parts.join('、') || '已加载'
}

function isExpanded(id: string): boolean {
  return Boolean(expandedIds.value[id])
}

function toggleExpand(pluginId: string) {
  const next = !expandedIds.value[pluginId]
  expandedIds.value = { ...expandedIds.value, [pluginId]: next }
  if (next && !draftConfigs.value[pluginId]) {
    initDraft(pluginId)
  }
}

function initDraft(pluginId: string) {
  const plugin = pluginStore.plugins.find((p) => p.id === pluginId)
  if (!plugin) return
  const draft: Record<string, WidgetValue> = {}
  for (const field of plugin.manifest.configSchema ?? []) {
    draft[field.key] = plugin.config[field.key] ?? field.default
  }
  draftConfigs.value = { ...draftConfigs.value, [pluginId]: draft }
}

function isDirty(pluginId: string): boolean {
  const plugin = pluginStore.plugins.find((p) => p.id === pluginId)
  const draft = draftConfigs.value[pluginId]
  if (!plugin || !draft) return false
  for (const field of plugin.manifest.configSchema ?? []) {
    const cur = plugin.config[field.key] ?? field.default
    if (draft[field.key] !== cur) return true
  }
  return false
}

onMounted(() => {
  void pluginStore.refresh()
})

async function handleImportDir() {
  const target = dirInput.value.trim()
  if (!target) {
    toast.push('error', '请选择插件目录')
    return
  }
  importingDir.value = true
  try {
    const installed = await pluginStore.installFromDir(target, copyOnImport.value)
    dirInput.value = ''
    toast.push(
      'success',
      `已导入插件「${installed.manifest.name}」`,
      getPluginSummary(installed),
    )
  } catch (err) {
    toast.push('error', '导入插件失败', err instanceof Error ? err.message : String(err))
  } finally {
    importingDir.value = false
  }
}

function triggerZipUpload() {
  zipInputRef.value?.click()
}

async function handleZipSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  importingZip.value = true
  try {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(new Error('读取压缩包失败'))
      reader.readAsDataURL(file)
    })
    const installed = await pluginStore.installFromZip(base64, file.name)
    toast.push(
      'success',
      `已导入插件「${installed.manifest.name}」`,
      getPluginSummary(installed),
    )
  } catch (err) {
    toast.push('error', '导入 ZIP 失败', err instanceof Error ? err.message : String(err))
  } finally {
    importingZip.value = false
  }
}

async function handleReload() {
  reloading.value = true
  try {
    await pluginStore.reload()
    toast.push('success', '已重新加载插件')
  } catch (err) {
    toast.push('error', '重载失败', err instanceof Error ? err.message : String(err))
  } finally {
    reloading.value = false
  }
}

async function handleToggle(id: string, enabled: boolean) {
  togglingId.value = id
  try {
    await pluginStore.toggle(id, enabled)
    toast.push('success', enabled ? '已启用插件' : '已停用插件')
  } catch (err) {
    toast.push('error', '切换状态失败', err instanceof Error ? err.message : String(err))
  } finally {
    togglingId.value = ''
  }
}

async function handleUninstall(id: string) {
  removingId.value = id
  try {
    await pluginStore.uninstall(id)
    if (expandedIds.value[id]) {
      const next = { ...expandedIds.value }
      delete next[id]
      expandedIds.value = next
    }
    if (draftConfigs.value[id]) {
      const next = { ...draftConfigs.value }
      delete next[id]
      draftConfigs.value = next
    }
    toast.push('success', '已移除插件')
  } catch (err) {
    toast.push('error', '移除失败', err instanceof Error ? err.message : String(err))
  } finally {
    removingId.value = ''
  }
}

function handleDraftChange(pluginId: string, key: string, value: WidgetValue) {
  const prev = draftConfigs.value[pluginId] ?? {}
  draftConfigs.value = {
    ...draftConfigs.value,
    [pluginId]: { ...prev, [key]: value },
  }
}

async function handleSaveConfig(pluginId: string) {
  const draft = draftConfigs.value[pluginId]
  if (!draft) return
  savingConfigId.value = pluginId
  try {
    await pluginStore.saveConfig(pluginId, { ...draft })
    initDraft(pluginId)
    toast.push('success', '已保存插件配置')
  } catch (err) {
    toast.push('error', '保存配置失败', err instanceof Error ? err.message : String(err))
  } finally {
    savingConfigId.value = ''
  }
}

async function handleOpenDir(path?: string) {
  try {
    await pluginStore.revealDir(path)
  } catch (err) {
    toast.push('error', '打开目录失败', err instanceof Error ? err.message : String(err))
  }
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-3">
    <!-- 顶部：导入插件工具条 -->
    <div class="flex flex-col gap-2 rounded-xl bg-[var(--overlay-faint)] p-3">
      <div class="flex flex-wrap items-center gap-2">
        <DirectoryInput
          v-model="dirInput"
          class="min-w-[240px] flex-1"
          dialog-title="选择插件目录（含 plugin.json 或 dist-plugin）"
          placeholder="选择插件目录，例如 E:\projects\3d-vs-workbench"
        />
        <a-button
          type="primary"
          size="small"
          :loading="importingDir"
          @click="handleImportDir"
        >
          <FolderPlus v-if="!importingDir" :size="13" />
          <span>导入目录</span>
        </a-button>
        <a-button
          size="small"
          :loading="importingZip"
          @click="triggerZipUpload"
        >
          <Upload v-if="!importingZip" :size="13" />
          <span>导入 ZIP</span>
        </a-button>
        <input
          ref="zipInputRef"
          type="file"
          accept=".zip"
          class="hidden"
          @change="handleZipSelected"
        />
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ui-400">
        <label class="flex cursor-pointer items-center gap-1.5 select-none">
          <a-checkbox v-model:checked="copyOnImport" />
          <span>复制文件到插件目录（不勾选则直接引用，方便热重载调试）</span>
        </label>

        <div class="flex items-center gap-1.5">
          <a-button size="small" type="text" @click="handleOpenDir()">
            <FolderOpen :size="12" />
            <span>插件目录</span>
          </a-button>
          <a-button size="small" type="text" :loading="reloading" @click="handleReload">
            <RefreshCw v-if="!reloading" :size="12" />
            <span>重载</span>
          </a-button>
        </div>
      </div>
    </div>

    <!-- 中间：已安装插件列表 -->
    <div class="min-h-0 flex-1 overflow-y-auto pr-1">
      <a-spin :spinning="pluginStore.loading && !pluginStore.initialized">
        <div
          v-if="pluginStore.plugins.length === 0"
          class="flex flex-col items-center justify-center gap-2 rounded-xl bg-[var(--overlay-faint)] py-12 text-ui-400"
        >
          <span class="flex size-10 items-center justify-center rounded-xl bg-[var(--overlay-soft)] text-ui-300">
            <Puzzle :size="18" />
          </span>
          <span class="text-[12px]">暂未导入插件</span>
        </div>

        <div v-else class="flex flex-col gap-2">
          <div
            v-for="plugin in pluginStore.plugins"
            :key="plugin.id"
            class="flex flex-col gap-2 rounded-xl bg-[var(--overlay-faint)] p-3 transition hover:bg-[var(--overlay-soft)]"
          >
            <div class="flex items-start justify-between gap-3">
              <!-- 点击左侧信息区可展开/收起配置 -->
              <div
                role="button"
                tabindex="0"
                class="flex min-w-0 flex-1 cursor-pointer select-none items-start gap-2.5"
                @click="toggleExpand(plugin.id)"
                @keydown.enter.prevent="toggleExpand(plugin.id)"
                @keydown.space.prevent="toggleExpand(plugin.id)"
              >
                <span
                  class="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent-hi"
                >
                  <Puzzle :size="14" />
                </span>
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="truncate text-[13px] font-medium text-ui-100">
                      {{ plugin.manifest.name }}
                    </span>
                    <a-tag class="m-0 rounded-md text-[10px]">v{{ plugin.manifest.version }}</a-tag>
                    <a-tag
                      v-if="plugin.error"
                      color="error"
                      class="m-0 rounded-md text-[10px]"
                    >
                      加载异常
                    </a-tag>
                  </div>
                  <p v-if="plugin.manifest.description" class="mt-0.5 text-[11px] text-ui-400">
                    {{ plugin.manifest.description }}
                  </p>
                  <p v-if="plugin.error" class="mt-0.5 text-[11px] text-danger">
                    {{ plugin.error }}
                  </p>

                  <!-- 注册的画布组件与左侧菜单标签 -->
                  <div
                    v-if="plugin.manifest.nodes.length > 0 || plugin.manifest.sidebarMenus?.length"
                    class="mt-1.5 flex flex-wrap items-center gap-1"
                  >
                    <span
                      v-for="menu in plugin.manifest.sidebarMenus ?? []"
                      :key="`menu-${menu.key}`"
                      class="rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-400"
                    >
                      菜单 · {{ menu.title }}
                    </span>
                    <span
                      v-for="node in plugin.manifest.nodes"
                      :key="node.key"
                      class="rounded-md bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent-hi"
                    >
                      {{ node.title }}
                    </span>
                  </div>
                </div>
              </div>

              <!-- 右侧操作区 -->
              <div class="flex shrink-0 items-center gap-1.5">
                <a-button
                  size="small"
                  type="text"
                  :title="isExpanded(plugin.id) ? '收起配置' : '展开配置'"
                  @click="toggleExpand(plugin.id)"
                >
                  <span class="flex items-center justify-center">
                    <ChevronDown
                      :size="14"
                      class="transition-transform duration-150"
                      :class="isExpanded(plugin.id) ? 'rotate-180' : ''"
                    />
                  </span>
                </a-button>

                <a-button
                  size="small"
                  type="text"
                  title="打开所在目录"
                  @click="handleOpenDir(plugin.installDir)"
                >
                  <span class="flex items-center justify-center">
                    <FolderOpen :size="13" />
                  </span>
                </a-button>

                <a-switch
                  size="small"
                  :checked="plugin.enabled"
                  :loading="togglingId === plugin.id"
                  :disabled="Boolean(plugin.error)"
                  @change="(checked: unknown) => handleToggle(plugin.id, Boolean(checked))"
                />

                <a-popconfirm
                  title="确定移除这个插件吗？"
                  ok-text="移除"
                  cancel-text="取消"
                  @confirm="handleUninstall(plugin.id)"
                >
                  <a-button
                    size="small"
                    type="text"
                    danger
                    :loading="removingId === plugin.id"
                    title="移除插件"
                  >
                    <span v-if="removingId !== plugin.id" class="flex items-center justify-center">
                      <Trash2 :size="13" />
                    </span>
                  </a-button>
                </a-popconfirm>
              </div>
            </div>

            <!-- 插件展开配置区 -->
            <div
              v-if="isExpanded(plugin.id)"
              class="flex flex-col gap-2.5 rounded-lg bg-[var(--overlay-soft)] p-3"
            >
              <template v-if="plugin.manifest.configSchema?.length">
                <WidgetField
                  v-for="field in plugin.manifest.configSchema"
                  :key="field.key"
                  :widget="field"
                  :value="draftConfigs[plugin.id]?.[field.key] ?? plugin.config[field.key] ?? field.default"
                  @update="(val: WidgetValue) => handleDraftChange(plugin.id, field.key, val)"
                />
                <div class="flex items-center justify-end gap-2 pt-0.5">
                  <a-button
                    v-if="isDirty(plugin.id)"
                    size="small"
                    type="text"
                    @click="initDraft(plugin.id)"
                  >
                    还原
                  </a-button>
                  <a-button
                    type="primary"
                    size="small"
                    :disabled="!isDirty(plugin.id)"
                    :loading="savingConfigId === plugin.id"
                    @click="handleSaveConfig(plugin.id)"
                  >
                    保存配置
                  </a-button>
                </div>
              </template>

              <div v-else class="text-[11px] text-ui-400">
                暂无可配置项
              </div>

              <!-- 插件路径信息 -->
              <div class="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-ui-500">
                <span class="mono truncate" :title="plugin.installDir">
                  ID: {{ plugin.id }} · {{ plugin.installDir }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </a-spin>
    </div>
  </div>
</template>
