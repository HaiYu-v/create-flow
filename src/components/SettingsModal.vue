<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Check,
  Cpu,
  Globe,
  Grid2x2,
  KeyRound,
  LoaderCircle,
  Palette,
  X,
  Zap,
} from '@lucide/vue'
import CredentialSettings from './settings/CredentialSettings.vue'
import ModelSettings from './settings/ModelSettings.vue'
import SiteSessionSettings from './settings/SiteSessionSettings.vue'
import SettingRow from './SettingRow.vue'
import SettingSwitch from './SettingSwitch.vue'
import { pingServer } from '@/services/cloudApi'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { ThemeId } from '@/stores/useSettingsStore'

const open = defineModel<boolean>('open', { default: false })

const settings = useSettingsStore()
const toast = useToastStore()

type SectionId = 'appearance' | 'canvas' | 'models' | 'credentials' | 'site-sessions' | 'execution'

const section = ref<SectionId>('appearance')

const SECTIONS: Array<{ id: SectionId; label: string; icon: typeof Palette }> = [
  { id: 'appearance', label: '外观', icon: Palette },
  { id: 'canvas', label: '画布', icon: Grid2x2 },
  { id: 'models', label: '模型', icon: Cpu },
  { id: 'credentials', label: '密钥', icon: KeyRound },
  { id: 'site-sessions', label: '网站会话', icon: Globe },
  { id: 'execution', label: '执行', icon: Zap },
]

const THEMES: Array<{ id: ThemeId; label: string; color: string; desc: string }> = [
  { id: 'dark', label: '深色', color: '#232324', desc: '默认配色' },
  { id: 'light', label: '浅色', color: '#f4f4f5', desc: '亮色背景' },
]

async function syncServerInfo() {
  const result = await pingServer(settings.normalizedUrl)
  settings.serverOnline = result.ok
  settings.serverDetail = result.detail
  if (result.resourcesDir) settings.resolvedResourcesDir = result.resourcesDir
  if (result.defaultResourcesDir) settings.defaultResourcesDir = result.defaultResourcesDir
  return result
}

async function testConnection() {
  settings.checking = true
  const result = await syncServerInfo()
  settings.checking = false
  toast.push(
    result.ok ? 'success' : 'error',
    result.ok ? '服务连接正常' : '无法连接服务',
    result.detail,
  )
}

watch(open, (isOpen) => {
  if (isOpen) void syncServerInfo()
})

function onKeydown(event: KeyboardEvent) {
  if (!open.value) return
  if (event.key === 'Escape') {
    event.stopImmediatePropagation()
    event.preventDefault()
    open.value = false
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[140] flex items-center justify-center bg-black/45 p-6"
      @click.self="open = false"
    >
      <div
        class="animate-rise grid w-[min(820px,calc(100vw-48px))] grid-cols-[188px_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-2xl border border-line-strong bg-ui-850 shadow-float"
        :class="
          section === 'models' || section === 'site-sessions' || section === 'credentials'
            ? 'h-[min(760px,calc(100vh-48px))]'
            : 'h-[min(470px,calc(100vh-48px))]'
        "
        role="dialog"
        aria-modal="true"
        aria-label="设置"
      >
        <h2 class="px-6 pb-2 pt-5 text-[15px] font-medium text-ui-100">设置</h2>
        <div class="flex justify-end px-3 pt-3">
          <button
            class="grid size-7 place-items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            aria-label="关闭设置"
            @click="open = false"
          >
            <X :size="14" />
          </button>
        </div>

        <nav class="flex min-h-0 flex-col gap-1 px-3 pb-3">
          <button
            v-for="item in SECTIONS"
            :key="item.id"
            class="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-[12px] transition"
            :class="
              section === item.id
                ? 'bg-[var(--overlay-hover)] text-ui-100'
                : 'text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-200'
            "
            :aria-current="section === item.id ? 'page' : undefined"
            @click="section = item.id"
          >
            <component :is="item.icon" :size="13" class="shrink-0" />
            <span class="truncate">{{ item.label }}</span>
          </button>
        </nav>

        <div class="min-h-0 overflow-y-auto px-6 pb-6">
          <!-- 外观 -->
          <template v-if="section === 'appearance'">
            <SettingRow title="主题" desc="深色 / 浅色两套配色，切换即时生效。">
              <button
                v-for="theme in THEMES"
                :key="theme.id"
                class="flex h-16 w-[104px] flex-col items-center justify-center gap-1.5 rounded-xl border text-[11px] transition hover:bg-[var(--overlay-soft)]"
                :class="
                  settings.uiTheme === theme.id
                    ? 'border-line-strong bg-[var(--overlay-soft)] text-ui-100'
                    : 'border-transparent text-ui-400'
                "
                :title="theme.desc"
                :aria-pressed="settings.uiTheme === theme.id"
                @click="settings.uiTheme = theme.id"
              >
                <span
                  class="grid size-6 place-items-center rounded-full border border-line"
                  :style="{ background: theme.color }"
                >
                  <Check v-if="settings.uiTheme === theme.id" :size="11" class="text-accent-hi" />
                </span>
                <span>{{ theme.label }}</span>
              </button>
            </SettingRow>
          </template>

          <!-- 画布 -->
          <template v-else-if="section === 'canvas'">
            <SettingRow title="网格点阵" desc="画布背景上的参考点阵。">
              <SettingSwitch v-model="settings.showGrid" label="网格点阵" />
            </SettingRow>
            <SettingRow title="小地图" desc="右下角的缩略导航图，拖拽可移动视图。">
              <SettingSwitch v-model="settings.showMinimap" label="小地图" />
            </SettingRow>
            <SettingRow title="侧栏" desc="收起后只保留一条图标栏。">
              <SettingSwitch
                :model-value="settings.panelCollapsed"
                label="收起侧栏"
                @update:model-value="settings.panelCollapsed = $event"
              />
            </SettingRow>
          </template>

          <!-- 模型 -->
          <ModelSettings v-else-if="section === 'models'" />

          <!-- 密钥 -->
          <CredentialSettings v-else-if="section === 'credentials'" />

          <!-- 网站会话 -->
          <SiteSessionSettings v-else-if="section === 'site-sessions'" />

          <!-- 执行 -->
          <template v-else>
            <SettingRow title="服务地址" desc="ComfyUI / 自建服务的根地址。">
              <div class="flex items-center gap-1.5">
                <input
                  v-model="settings.baseUrl"
                  class="field mono h-8 w-[220px] text-[10.5px]"
                  spellcheck="false"
                  placeholder="http://127.0.0.1:8188"
                />
                <button
                  class="btn h-8 px-2.5"
                  :disabled="settings.checking"
                  @click="testConnection"
                >
                  <LoaderCircle v-if="settings.checking" :size="11" class="animate-spin-slow" />
                  <Zap v-else :size="11" />
                  测试
                </button>
              </div>
            </SettingRow>

            <SettingRow
              title="素材存储目录"
              desc="流水线生成的图片、语音、视频及抓取下载的文件统一存放于此目录（留空则默认保存到项目 resources 目录）。"
            >
              <div class="flex flex-col items-end gap-1.5">
                <div class="flex items-center gap-1.5">
                  <input
                    v-model="settings.resourcesDir"
                    class="field mono h-8 w-[240px] text-[10.5px]"
                    spellcheck="false"
                    :placeholder="settings.defaultResourcesDir || 'resources'"
                    @change="syncServerInfo"
                  />
                  <button
                    v-if="settings.resourcesDir"
                    class="btn h-8 px-2.5 text-[10.5px]"
                    title="恢复默认 resources 目录"
                    @click="settings.resourcesDir = ''; syncServerInfo()"
                  >
                    默认
                  </button>
                </div>
                <span
                  v-if="settings.resolvedResourcesDir"
                  class="mono max-w-[300px] truncate text-[9.5px] text-ui-500"
                  :title="settings.resolvedResourcesDir"
                >
                  当前生效：{{ settings.resolvedResourcesDir }}
                </span>
              </div>
            </SettingRow>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>
