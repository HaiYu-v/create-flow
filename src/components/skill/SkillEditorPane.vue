<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Copy,
  Eye,
  FileCode2,
  FileText,
  FolderOpen,
  Languages,
  LayoutGrid,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'

export interface OpenFileTab {
  path: string
  content: string
  ext: string
  dirty: boolean
  saving: boolean
}

export interface SkillTranslation {
  name_cn?: string | null
  description_cn?: string | null
  content_cn?: string | null
}

/** 复用 skill-work 口径：用 structured.json 的中文译文重建 SKILL.md 展示文本 */
function buildTranslatedMarkdown(original: string, t: SkillTranslation): string {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?/.exec(original)
  if (!fmMatch) {
    return t.content_cn ?? original
  }
  const fmText = fmMatch[1]
  const body = t.content_cn ?? original.slice(fmMatch[0].length)

  let hasName = false
  let hasDesc = false
  const lines = fmText.split(/\r?\n/).map((line) => {
    if (/^name\s*:/.test(line)) {
      hasName = true
      return t.name_cn ? `name: ${t.name_cn}` : line
    }
    if (/^description\s*:/.test(line)) {
      hasDesc = true
      return t.description_cn ? `description: ${t.description_cn}` : line
    }
    return line
  })
  if (t.name_cn && !hasName) lines.unshift(`name: ${t.name_cn}`)
  if (t.description_cn && !hasDesc) lines.push(`description: ${t.description_cn}`)
  return `---\n${lines.join('\n')}\n---\n${body}`
}

export interface ModelOptionGroup {
  label: string
  options: Array<{ label: string; value: string }>
}

const props = defineProps<{
  tabs: OpenFileTab[]
  activePath: string
  mode: 'preview' | 'edit'
  fileLoading: boolean
  isSkillMd: boolean
  translation: SkillTranslation | null
  showTranslation: boolean
  translating: boolean
  translateModelId: string
  modelOptionGroups: ModelOptionGroup[]
}>()

const emit = defineEmits<{
  'back-to-cards': []
  activate: [path: string]
  close: [path: string]
  'close-others': [path: string]
  'close-all': []
  'update-content': [value: string]
  'update:mode': [mode: 'preview' | 'edit']
  'update:translateModelId': [modelId: string]
  save: []
  reload: []
  copy: [text: string]
  'reveal-path': [path: string]
  'copy-path': [path: string]
  translate: []
  'toggle-translation': []
}>()

const activeTab = computed(() => props.tabs.find((t) => t.path === props.activePath) ?? null)

const isMarkdown = computed(() => {
  const ext = (activeTab.value?.ext ?? '').toLowerCase()
  return ext === '.md' || ext === '.markdown' || ext === ''
})

const previewMarkdown = computed(() => {
  const tab = activeTab.value
  if (!tab) return ''
  const ext = tab.ext.toLowerCase()
  if (ext === '.md' || ext === '.markdown' || !ext) {
    if (props.isSkillMd && props.showTranslation && props.translation) {
      return buildTranslatedMarkdown(tab.content, props.translation)
    }
    return tab.content
  }
  const langMap: Record<string, string> = {
    '.py': 'python',
    '.ts': 'typescript',
    '.tsx': 'tsx',
    '.js': 'javascript',
    '.jsx': 'jsx',
    '.json': 'json',
    '.sh': 'bash',
    '.ps1': 'powershell',
    '.yml': 'yaml',
    '.yaml': 'yaml',
    '.css': 'css',
    '.html': 'html',
    '.sql': 'sql',
    '.rs': 'rust',
  }
  const lang = langMap[ext] ?? ''
  const safe = tab.content.replace(/```/g, '``\\`')
  return `\`\`\`${lang}\n${safe}\n\`\`\``
})

const copyableText = computed(() => {
  const tab = activeTab.value
  if (!tab) return ''
  if (props.isSkillMd && props.showTranslation && props.translation) {
    return buildTranslatedMarkdown(tab.content, props.translation)
  }
  return tab.content
})

function basenameOf(p: string): string {
  const parts = p.split('/')
  return parts[parts.length - 1] || p
}

function onTabsWheel(e: WheelEvent) {
  const el = e.currentTarget as HTMLElement
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1
  el.scrollLeft += e.deltaY * unit
}

const ctxTab = ref<{ x: number; y: number; path: string } | null>(null)
function onTabCtx(path: string, ev: MouseEvent) {
  ev.preventDefault()
  const maxX = Math.max(8, window.innerWidth - 170)
  const maxY = Math.max(8, window.innerHeight - 200)
  ctxTab.value = { x: Math.min(ev.clientX, maxX), y: Math.min(ev.clientY, maxY), path }
}

function onEditorKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    emit('save')
    return
  }
  if (e.key === 'Tab') {
    e.preventDefault()
    const el = e.target as HTMLTextAreaElement
    const start = el.selectionStart
    const end = el.selectionEnd
    const val = el.value
    const next = `${val.slice(0, start)}  ${val.slice(end)}`
    emit('update-content', next)
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + 2
    })
  }
}
</script>

<template>
  <!-- 右侧：多标签文件阅读与编辑器 -->
  <section class="flex min-h-0 min-w-0 flex-1 flex-col">
    <!-- 顶部 Tab 栏 + 操作按钮 -->
    <div class="flex h-9 shrink-0 items-center gap-1 bg-ui-900/55 px-2">
      <!-- 返回卡片视图按钮 -->
      <button
        type="button"
        class="flex size-6 shrink-0 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
        title="返回 Skill 卡片总览"
        @click="emit('back-to-cards')"
      >
        <LayoutGrid :size="13" />
      </button>

      <!-- 横向可滚文件 Tab 列表 -->
      <div
        class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        @wheel.prevent="onTabsWheel"
      >
        <div
          v-for="tab in tabs"
          :key="tab.path"
          class="group flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] transition"
          :class="
            tab.path === activePath
              ? 'bg-ui-950 text-ui-100'
              : 'text-ui-400 hover:bg-[var(--overlay-faint)] hover:text-ui-200'
          "
          :title="tab.path"
          @click="emit('activate', tab.path)"
          @contextmenu="onTabCtx(tab.path, $event)"
        >
          <FileText
            v-if="tab.ext === '.md' || tab.ext === '.markdown'"
            :size="11.5"
            class="shrink-0 text-sky-300/85"
          />
          <FileCode2 v-else :size="11.5" class="shrink-0 text-ui-400" />
          <span class="max-w-[160px] truncate">{{ basenameOf(tab.path) }}</span>
          <span
            v-if="tab.dirty"
            class="size-1.5 shrink-0 rounded-full bg-amber-400"
            title="未保存（停止输入将自动保存）"
          />
          <button
            type="button"
            class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
            title="关闭标签"
            @click.stop="emit('close', tab.path)"
          >
            <X :size="10.5" />
          </button>
        </div>
      </div>

      <!-- 右侧操作按钮区 -->
      <div v-if="activeTab" class="flex shrink-0 items-center gap-1">
        <!-- SKILL.md 专属：模型选择 + 看译文/看原文 + AI 翻译 -->
        <template v-if="isSkillMd">
          <a-select
            :value="translateModelId || undefined"
            :options="modelOptionGroups"
            size="small"
            placeholder="选择翻译模型"
            class="w-36"
            :dropdown-match-select-width="240"
            show-search
            option-filter-prop="label"
            @update:value="(v: string) => emit('update:translateModelId', v)"
          />
          <a-button
            v-if="translation"
            size="small"
            :type="showTranslation ? 'primary' : 'default'"
            @click="emit('toggle-translation')"
          >
            <template #icon><Languages :size="11" /></template>
            {{ showTranslation ? '看原文' : '看译文' }}
          </a-button>
          <a-button
            size="small"
            :loading="translating"
            @click="emit('translate')"
          >
            <template #icon><Sparkles :size="11" /></template>
            AI 翻译
          </a-button>
        </template>

        <!-- 预览 / 编辑切换 -->
        <a-button
          v-if="mode === 'preview'"
          size="small"
          @click="emit('update:mode', 'edit')"
        >
          <template #icon><Pencil :size="11" /></template>
          编辑
        </a-button>
        <template v-else>
          <a-button
            v-if="isMarkdown"
            size="small"
            @click="emit('update:mode', 'preview')"
          >
            <template #icon><Eye :size="11" /></template>
            预览
          </a-button>
          <a-button
            type="primary"
            size="small"
            :loading="activeTab.saving"
            @click="emit('save')"
          >
            <template #icon><Save :size="11" /></template>
            {{ activeTab.dirty ? '保存' : '已保存' }}
          </a-button>
        </template>

        <button
          type="button"
          class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
          title="复制内容"
          @click="emit('copy', copyableText)"
        >
          <Copy :size="12" />
        </button>
        <button
          type="button"
          class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
          title="从磁盘重新读取"
          @click="emit('reload')"
        >
          <RefreshCw :size="12" />
        </button>
      </div>
    </div>

    <!-- 路径面包屑条 -->
    <div
      v-if="activeTab"
      class="flex h-7 shrink-0 items-center justify-between gap-2 bg-ui-950/60 px-4 text-[10.5px] text-ui-500"
    >
      <span class="mono truncate" :title="activeTab.path">{{ activeTab.path }}</span>
      <span v-if="activeTab.saving" class="shrink-0 text-accent-hi">保存中…</span>
      <span v-else-if="activeTab.dirty" class="shrink-0 text-amber-400/90">未保存（Ctrl+S 或自动保存）</span>
      <span v-else-if="isSkillMd && showTranslation" class="shrink-0 text-accent-hi">译文模式</span>
    </div>

    <!-- 主内容区：全高度编辑框或 Markdown 预览 -->
    <div class="relative flex min-h-0 flex-1 flex-col">
      <div
        v-if="fileLoading"
        class="absolute inset-0 z-10 flex items-center justify-center bg-ui-950/50"
      >
        <a-spin />
      </div>

      <div v-if="activeTab && mode === 'edit'" class="flex min-h-0 flex-1 flex-col p-3">
        <textarea
          :value="activeTab.content"
          class="field mono min-h-0 w-full flex-1 resize-none rounded-xl p-3.5 text-[12.5px] leading-relaxed"
          spellcheck="false"
          @input="emit('update-content', ($event.target as HTMLTextAreaElement).value)"
          @keydown="onEditorKeydown"
        />
      </div>

      <div v-else-if="activeTab" class="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <div class="mx-auto max-w-[880px] select-text text-[12.5px] text-ui-200">
          <MarkdownRenderer :source="previewMarkdown" />
        </div>
      </div>
    </div>

    <!-- Tab 右键菜单 -->
    <template v-if="ctxTab">
      <div
        class="fixed inset-0 z-40"
        @click="ctxTab = null"
        @contextmenu.prevent="ctxTab = null"
      />
      <div
        class="fixed z-50 min-w-[156px] rounded-xl bg-ui-800 p-1 shadow-2xl"
        :style="{ left: `${ctxTab.x}px`, top: `${ctxTab.y}px` }"
        @contextmenu.prevent
      >
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
          @click="emit('close', ctxTab.path); ctxTab = null"
        >
          关闭
        </button>
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
          @click="emit('close-others', ctxTab.path); ctxTab = null"
        >
          关闭其他
        </button>
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
          @click="emit('close-all'); ctxTab = null"
        >
          关闭全部
        </button>
        <div class="my-1 h-px bg-[var(--overlay-soft)]" />
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
          @click="emit('copy-path', ctxTab.path); ctxTab = null"
        >
          <span class="flex size-3.5 items-center justify-center text-ui-400"><Copy :size="11" /></span>
          复制相对路径
        </button>
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
          @click="emit('reveal-path', ctxTab.path); ctxTab = null"
        >
          <span class="flex size-3.5 items-center justify-center text-ui-400"><FolderOpen :size="11" /></span>
          在资源管理器中显示
        </button>
      </div>
    </template>
  </section>
</template>
