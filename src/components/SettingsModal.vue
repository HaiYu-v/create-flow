<script setup lang="ts">
import { ref, watch } from 'vue'
import {
  Check,
  Cpu,
  Globe,
  Grid2x2,
  KeyRound,
  Palette,
  Puzzle,
  Terminal,
  Zap,
} from '@lucide/vue'
import CliToolSettings from './settings/CliToolSettings.vue'
import CredentialSettings from './settings/CredentialSettings.vue'
import ModelSettings from './settings/ModelSettings.vue'
import PluginSettings from './settings/PluginSettings.vue'
import SiteSessionSettings from './settings/SiteSessionSettings.vue'
import SettingRow from './SettingRow.vue'
import SettingSwitch from './SettingSwitch.vue'
import DirectoryInput from './DirectoryInput.vue'
import { pingServer } from '@/services/cloudApi'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { ThemeId } from '@/stores/useSettingsStore'

const open = defineModel<boolean>('open', { default: false })

const settings = useSettingsStore()
const toast = useToastStore()

type SectionId = 'appearance' | 'canvas' | 'models' | 'credentials' | 'site-sessions' | 'cli-tools' | 'plugins' | 'execution'

const section = ref<SectionId>('appearance')

const SECTIONS: Array<{ id: SectionId; label: string; icon: typeof Palette }> = [
  { id: 'appearance', label: '外观', icon: Palette },
  { id: 'canvas', label: '画布', icon: Grid2x2 },
  { id: 'models', label: '模型', icon: Cpu },
  { id: 'credentials', label: '密钥', icon: KeyRound },
  { id: 'site-sessions', label: '网站会话', icon: Globe },
  { id: 'cli-tools', label: '工具 CLI', icon: Terminal },
  { id: 'plugins', label: '插件', icon: Puzzle },
  { id: 'execution', label: '工作区', icon: Zap },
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
  if (result.saveFileDir) settings.resolvedSaveFileDir = result.saveFileDir
  if (result.defaultSaveFileDir) settings.defaultSaveFileDir = result.defaultSaveFileDir
  if (result.pythonScriptsDir) settings.resolvedPythonScriptsDir = result.pythonScriptsDir
  if (result.defaultPythonScriptsDir) settings.defaultPythonScriptsDir = result.defaultPythonScriptsDir
  if (result.skillsDir) settings.resolvedSkillsDir = result.skillsDir
  if (result.defaultSkillsDir) settings.defaultSkillsDir = result.defaultSkillsDir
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
</script>

<template>
  <a-modal
    v-model:open="open"
    :width="840"
    title="设置"
    centered
    :footer="null"
  >
    <div
      class="grid grid-cols-[168px_minmax(0,1fr)] gap-4 pt-1"
      :class="
        section === 'models' || section === 'site-sessions' || section === 'credentials' || section === 'cli-tools' || section === 'plugins'
          ? 'h-[min(660px,calc(100vh-140px))]'
          : 'h-[min(420px,calc(100vh-140px))]'
      "
    >
      <nav class="flex min-h-0 flex-col gap-1 border-r border-line pr-3">
        <button
          v-for="item in SECTIONS"
          :key="item.id"
          class="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-[12px] transition"
          :class="
            section === item.id
              ? 'bg-accent/15 font-medium text-accent-hi'
              : 'text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-200'
          "
          :aria-current="section === item.id ? 'page' : undefined"
          @click="section = item.id"
        >
          <component :is="item.icon" :size="13" class="shrink-0" />
          <span class="truncate">{{ item.label }}</span>
        </button>
      </nav>

      <div class="min-h-0 overflow-y-auto pr-2">
        <!-- 外观 -->
        <template v-if="section === 'appearance'">
          <SettingRow title="主题" desc="深色 / 浅色两套配色，切换即时生效。">
            <button
              v-for="theme in THEMES"
              :key="theme.id"
              class="flex h-16 w-[104px] flex-col items-center justify-center gap-1.5 rounded-xl border text-[11px] transition hover:bg-[var(--overlay-soft)]"
              :class="
                settings.uiTheme === theme.id
                  ? 'border-accent/60 bg-accent/10 text-ui-100'
                  : 'border-line text-ui-400'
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

        <!-- 工具 CLI（抖音开放 CLI 安装与扫码登录） -->
        <CliToolSettings v-else-if="section === 'cli-tools'" />

        <!-- 插件管理 -->
        <PluginSettings v-else-if="section === 'plugins'" />

        <!-- 执行 -->
        <template v-else>
          <SettingRow title="服务地址" desc="ComfyUI / 自建服务的根地址。">
            <div class="flex items-center gap-1.5">
              <a-input
                v-model:value="settings.baseUrl"
                size="small"
                class="mono w-[220px]"
                spellcheck="false"
                placeholder="http://127.0.0.1:8188"
              />
              <a-button
                size="small"
                :loading="settings.checking"
                @click="testConnection"
              >
                <Zap v-if="!settings.checking" :size="11" />
                <span>测试</span>
              </a-button>
            </div>
          </SettingRow>

          <SettingRow
            title="子任务默认并发数"
            desc="智能体通过并发子任务工具同时执行的任务数量上限（默认 5，范围 1~20）。"
          >
            <a-input-number
              v-model:value="settings.agentSubtaskConcurrency"
              :min="1"
              :max="20"
              :step="1"
              size="small"
              class="w-[88px]"
            />
          </SettingRow>

          <SettingRow
            title="会话自动压缩阈值"
            desc="对话上下文达到该 token 数时自动压缩较早历史（默认 32000，范围 8000~200000）。"
          >
            <a-input-number
              v-model:value="settings.autoCompactTokens"
              :min="8000"
              :max="200000"
              :step="4000"
              size="small"
              class="w-[116px]"
            />
          </SettingRow>

          <!-- 全局系统提示词配置 -->
          <div class="rounded-lg bg-ui-900/50 p-3">
            <div class="mb-1.5 flex items-center justify-between gap-2">
              <span class="text-[12px] font-medium text-ui-100">全局系统提示词</span>
              <span class="text-[10px] text-ui-500">自动注入到所有智能体与 ReAct 节点最顶部</span>
            </div>
            <a-textarea
              v-model:value="settings.globalSystemPrompt"
              :auto-size="{ minRows: 3, maxRows: 8 }"
              placeholder="填写对所有智能体通用的全局规则，例如：回答简洁明了、统一使用中文、遵循项目规范…"
            />
          </div>

          <SettingRow
            title="素材存储目录"
            desc="流水线生成的图片、语音、视频及抓取下载的文件统一存放于此目录（留空则默认保存到项目 resources 目录）。"
          >
            <div class="flex flex-col items-end gap-1.5">
              <div class="flex items-center gap-1.5">
                <DirectoryInput
                  v-model="settings.resourcesDir"
                  class="w-[240px]"
                  dialog-title="选择素材存储目录"
                  :initial-dir="settings.resolvedResourcesDir || settings.defaultResourcesDir"
                  :placeholder="settings.defaultResourcesDir || 'resources'"
                  @change="syncServerInfo"
                />
                <a-button
                  v-if="settings.resourcesDir"
                  size="small"
                  title="恢复默认 resources 目录"
                  @click="settings.resourcesDir = ''; syncServerInfo()"
                >
                  默认
                </a-button>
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

          <SettingRow
            title="全局保存目录"
            desc="「保存文件」组件的默认输出目录（留空则默认保存到 ~/CreateFlow；节点内单独填写目录时会优先使用节点目录）。"
          >
            <div class="flex flex-col items-end gap-1.5">
              <div class="flex items-center gap-1.5">
                <DirectoryInput
                  v-model="settings.saveFileDir"
                  class="w-[240px]"
                  dialog-title="选择全局保存目录"
                  :initial-dir="settings.resolvedSaveFileDir || settings.defaultSaveFileDir"
                  :placeholder="settings.defaultSaveFileDir || '~/CreateFlow'"
                  @change="syncServerInfo"
                />
                <a-button
                  v-if="settings.saveFileDir"
                  size="small"
                  title="恢复默认保存目录"
                  @click="settings.saveFileDir = ''; syncServerInfo()"
                >
                  默认
                </a-button>
              </div>
              <span
                v-if="settings.resolvedSaveFileDir"
                class="mono max-w-[300px] truncate text-[9.5px] text-ui-500"
                :title="settings.resolvedSaveFileDir"
              >
                当前生效：{{ settings.resolvedSaveFileDir }}
              </span>
            </div>
          </SettingRow>

          <SettingRow
            title="Python 脚本目录"
            desc="Python 脚本组件的默认脚本目录（留空则默认使用项目 python-scripts 目录；每个 Python 脚本组件也可单独覆盖目录）。"
          >
            <div class="flex flex-col items-end gap-1.5">
              <div class="flex items-center gap-1.5">
                <DirectoryInput
                  v-model="settings.pythonScriptsDir"
                  class="w-[240px]"
                  dialog-title="选择 Python 脚本目录"
                  :initial-dir="settings.resolvedPythonScriptsDir || settings.defaultPythonScriptsDir"
                  :placeholder="settings.defaultPythonScriptsDir || 'python-scripts'"
                  @change="syncServerInfo"
                />
                <a-button
                  v-if="settings.pythonScriptsDir"
                  size="small"
                  title="恢复默认 python-scripts 目录"
                  @click="settings.pythonScriptsDir = ''; syncServerInfo()"
                >
                  默认
                </a-button>
              </div>
              <span
                v-if="settings.resolvedPythonScriptsDir"
                class="mono max-w-[300px] truncate text-[9.5px] text-ui-500"
                :title="settings.resolvedPythonScriptsDir"
              >
                当前生效：{{ settings.resolvedPythonScriptsDir }}
              </span>
            </div>
          </SettingRow>

          <SettingRow
            title="SKILL 目录"
            desc="SKILL 库与「Skill 技能」节点的默认目录（留空则使用默认 skills 目录）。"
          >
            <div class="flex flex-col items-end gap-1.5">
              <div class="flex items-center gap-1.5">
                <DirectoryInput
                  v-model="settings.skillsDir"
                  class="w-[240px]"
                  dialog-title="选择 SKILL 库目录"
                  :initial-dir="settings.resolvedSkillsDir || settings.defaultSkillsDir"
                  :placeholder="settings.defaultSkillsDir || 'skills'"
                  @change="syncServerInfo"
                />
                <a-button
                  v-if="settings.skillsDir"
                  size="small"
                  title="恢复默认 skills 目录"
                  @click="settings.skillsDir = ''; syncServerInfo()"
                >
                  默认
                </a-button>
              </div>
              <span
                v-if="settings.resolvedSkillsDir"
                class="mono max-w-[300px] truncate text-[9.5px] text-ui-500"
                :title="settings.resolvedSkillsDir"
              >
                当前生效：{{ settings.resolvedSkillsDir }}
              </span>
            </div>
          </SettingRow>
        </template>
      </div>
    </div>
  </a-modal>
</template>
