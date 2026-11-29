<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2,
} from '@lucide/vue'

export interface SkillTreeEntry {
  name: string
  path: string
  isDir: boolean
  isSkill?: boolean
  size?: number
  children?: SkillTreeEntry[]
}

export interface InlineTreeEdit {
  mode: 'new-file' | 'new-dir' | 'rename'
  /** new-file / new-dir 时为父目录路径（'' 表示根目录）；rename 时为目标节点路径 */
  path: string
}

const props = defineProps<{
  tree: SkillTreeEntry[]
  expandedDirs: Set<string>
  activeFilePath: string | null
  selectedFolderPath: string
  width: number
  loading?: boolean
}>()

const emit = defineEmits<{
  'select-entry': [entry: SkillTreeEntry]
  'select-root': []
  'toggle-dir': [path: string]
  'create-file': [parentPath: string, name: string]
  'create-dir': [parentPath: string, name: string]
  'rename-path': [oldPath: string, newName: string]
  'delete-path': [path: string, label: string, isDir: boolean]
  'reveal-path': [path?: string]
  'copy-path': [path: string]
  refresh: []
}>()

interface FlatRow {
  kind: 'entry' | 'inline-new'
  key: string
  depth: number
  entry?: SkillTreeEntry
}

const inlineEdit = ref<InlineTreeEdit | null>(null)
const editValue = ref('')
const ctxMenu = ref<{ x: number; y: number; entry: SkillTreeEntry | null } | null>(null)

const flatRows = computed<FlatRow[]>(() => {
  const out: FlatRow[] = []
  const edit = inlineEdit.value

  const pushInlineNewIfMatch = (parentPath: string, depth: number) => {
    if (edit && (edit.mode === 'new-file' || edit.mode === 'new-dir') && edit.path === parentPath) {
      out.push({ kind: 'inline-new', key: `__inline_new__${parentPath}`, depth })
    }
  }

  const walk = (list: SkillTreeEntry[], depth: number) => {
    for (const entry of list) {
      out.push({ kind: 'entry', key: entry.path, depth, entry })
      if (entry.isDir && props.expandedDirs.has(entry.path)) {
        pushInlineNewIfMatch(entry.path, depth + 1)
        if (entry.children?.length) {
          walk(entry.children, depth + 1)
        }
      }
    }
  }

  pushInlineNewIfMatch('', 0)
  walk(props.tree, 0)
  return out
})

async function focusInlineInput() {
  await nextTick()
  const el = document.querySelector<HTMLInputElement>('.skill-tree-inline-input')
  if (!el) return
  el.focus()
  if (inlineEdit.value?.mode === 'rename') {
    const dotIdx = el.value.lastIndexOf('.')
    if (dotIdx > 0) el.setSelectionRange(0, dotIdx)
    else el.select()
  }
}

function startNew(mode: 'new-file' | 'new-dir', parent: SkillTreeEntry | null) {
  const parentDir = parent && parent.isDir ? parent : null
  const parentPath = parentDir?.path ?? ''
  if (parentDir && !props.expandedDirs.has(parentDir.path)) {
    emit('toggle-dir', parentDir.path)
  }
  ctxMenu.value = null
  inlineEdit.value = { mode, path: parentPath }
  editValue.value = ''
  void focusInlineInput()
}

function startRename(entry: SkillTreeEntry) {
  ctxMenu.value = null
  inlineEdit.value = { mode: 'rename', path: entry.path }
  editValue.value = entry.name
  void focusInlineInput()
}

function cancelInline() {
  inlineEdit.value = null
  editValue.value = ''
}

function commitInline() {
  const edit = inlineEdit.value
  if (!edit) return
  const val = editValue.value.trim()
  cancelInline()
  if (!val) return
  if (edit.mode === 'new-file') {
    emit('create-file', edit.path, val)
  } else if (edit.mode === 'new-dir') {
    emit('create-dir', edit.path, val)
  } else {
    const oldName = edit.path.split('/').pop() || ''
    if (val !== oldName) {
      emit('rename-path', edit.path, val)
    }
  }
}

function openNodeCtx(entry: SkillTreeEntry, ev: MouseEvent) {
  ev.preventDefault()
  ev.stopPropagation()
  inlineEdit.value = null
  const maxX = Math.max(8, window.innerWidth - 180)
  const maxY = Math.max(8, window.innerHeight - 220)
  ctxMenu.value = {
    x: Math.min(ev.clientX, maxX),
    y: Math.min(ev.clientY, maxY),
    entry,
  }
}

function openBlankCtx(ev: MouseEvent) {
  ev.preventDefault()
  inlineEdit.value = null
  const maxX = Math.max(8, window.innerWidth - 180)
  const maxY = Math.max(8, window.innerHeight - 160)
  ctxMenu.value = {
    x: Math.min(ev.clientX, maxX),
    y: Math.min(ev.clientY, maxY),
    entry: null,
  }
}

function isMarkdownFile(name: string): boolean {
  return /\.(md|markdown)$/i.test(name)
}
</script>

<template>
  <!-- 左侧：SKILL 文件资源树 -->
  <aside
    class="flex min-h-0 shrink-0 flex-col bg-ui-900/55 select-none"
    :style="{ width: `${width}px` }"
  >
    <!-- 顶部操作条 -->
    <div class="flex h-9 shrink-0 items-center justify-between gap-1 px-2.5">
      <button
        type="button"
        class="truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium transition"
        :class="
          !selectedFolderPath && !activeFilePath
            ? 'bg-[var(--overlay-soft)] text-ui-100'
            : 'text-ui-400 hover:bg-[var(--overlay-faint)] hover:text-ui-200'
        "
        title="查看全部 Skill 卡片"
        @click="emit('select-root')"
      >
        资源文件
      </button>

      <div class="flex items-center gap-0.5">
        <button
          type="button"
          class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
          title="新建文件"
          @click="startNew('new-file', null)"
        >
          <FilePlus2 :size="12.5" />
        </button>
        <button
          type="button"
          class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
          title="新建目录"
          @click="startNew('new-dir', null)"
        >
          <FolderPlus :size="12.5" />
        </button>
        <button
          type="button"
          class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
          title="在资源管理器中打开"
          @click="emit('reveal-path')"
        >
          <FolderOpen :size="12.5" />
        </button>
        <button
          type="button"
          class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-soft)] hover:text-ui-100"
          title="刷新文件树"
          @click="emit('refresh')"
        >
          <RefreshCw :size="12" :class="{ 'animate-spin': loading }" />
        </button>
      </div>
    </div>

    <!-- 树列表主体（空白处可右键新建） -->
    <div
      class="min-h-0 flex-1 overflow-y-auto px-1.5 pb-4"
      @contextmenu="openBlankCtx"
    >
      <template v-for="row in flatRows" :key="row.key">
        <!-- 行内新建输入框 -->
        <div
          v-if="row.kind === 'inline-new'"
          class="flex h-7 items-center gap-1.5 rounded-md bg-[var(--overlay-soft)] pr-1.5"
          :style="{ paddingLeft: `${row.depth * 12 + 8}px` }"
        >
          <Folder
            v-if="inlineEdit?.mode === 'new-dir'"
            :size="12"
            class="shrink-0 text-amber-300/80"
          />
          <FileText v-else :size="12" class="shrink-0 text-ui-400" />
          <input
            v-model="editValue"
            type="text"
            class="skill-tree-inline-input min-w-0 flex-1 rounded bg-ui-950 px-1.5 py-0.5 text-[11.5px] text-ui-100 outline-none"
            :placeholder="inlineEdit?.mode === 'new-dir' ? '输入目录名…' : '输入文件名…'"
            @keydown.enter.prevent="commitInline"
            @keydown.esc.prevent="cancelInline"
            @blur="commitInline"
          />
        </div>

        <!-- 普通文件 / 目录行 -->
        <div
          v-else-if="row.entry"
          class="group flex h-7 cursor-pointer items-center gap-1 rounded-md pr-1 text-[11.5px] transition"
          :style="{ paddingLeft: `${row.depth * 12 + 6}px` }"
          :class="
            activeFilePath === row.entry.path ||
            (!activeFilePath && selectedFolderPath === row.entry.path)
              ? 'bg-[var(--overlay-hover)] text-ui-100'
              : 'text-ui-300 hover:bg-[var(--overlay-faint)]'
          "
          @click="emit('select-entry', row.entry)"
          @contextmenu="openNodeCtx(row.entry, $event)"
        >
          <template v-if="row.entry.isDir">
            <ChevronDown
              v-if="expandedDirs.has(row.entry.path)"
              :size="11"
              class="shrink-0 text-ui-500"
            />
            <ChevronRight v-else :size="11" class="shrink-0 text-ui-500" />
            <BookOpen
              v-if="row.entry.isSkill"
              :size="12"
              class="shrink-0 text-violet-300"
            />
            <Folder v-else :size="12" class="shrink-0 text-amber-300/80" />
          </template>
          <template v-else>
            <FileText
              v-if="isMarkdownFile(row.entry.name)"
              :size="11.5"
              class="ml-3 shrink-0 text-sky-300/85"
            />
            <FileCode2 v-else :size="11.5" class="ml-3 shrink-0 text-ui-400" />
          </template>

          <!-- 行内重命名输入 -->
          <input
            v-if="inlineEdit?.mode === 'rename' && inlineEdit.path === row.entry.path"
            v-model="editValue"
            type="text"
            class="skill-tree-inline-input min-w-0 flex-1 rounded bg-ui-950 px-1.5 py-0.5 text-[11.5px] text-ui-100 outline-none"
            @click.stop
            @keydown.enter.prevent="commitInline"
            @keydown.esc.prevent="cancelInline"
            @blur="commitInline"
          />
          <span v-else class="min-w-0 flex-1 truncate" :title="row.entry.path">
            {{ row.entry.name }}
          </span>

          <div
            v-if="!(inlineEdit?.mode === 'rename' && inlineEdit.path === row.entry.path)"
            class="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100"
          >
            <button
              type="button"
              class="flex size-5 items-center justify-center rounded text-ui-500 hover:bg-[var(--overlay-soft)] hover:text-ui-200"
              title="重命名"
              @click.stop="startRename(row.entry)"
            >
              <Pencil :size="10" />
            </button>
            <button
              type="button"
              class="flex size-5 items-center justify-center rounded text-ui-500 hover:bg-danger/15 hover:text-danger"
              title="删除"
              @click.stop="emit('delete-path', row.entry.path, row.entry.name, row.entry.isDir)"
            >
              <Trash2 :size="10" />
            </button>
          </div>
        </div>
      </template>

      <div
        v-if="flatRows.length === 0 && !loading"
        class="py-10 text-center text-[11px] text-ui-500"
      >
        目录为空，右键可新建文件或目录
      </div>
    </div>

    <!-- 右键菜单 -->
    <template v-if="ctxMenu">
      <div
        class="fixed inset-0 z-40"
        @click="ctxMenu = null"
        @contextmenu.prevent="ctxMenu = null"
      />
      <div
        class="fixed z-50 min-w-[164px] rounded-xl bg-ui-800 p-1 shadow-2xl"
        :style="{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }"
        @contextmenu.prevent
      >
        <template v-if="ctxMenu.entry">
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
            @click="emit('copy-path', ctxMenu.entry.path); ctxMenu = null"
          >
            <span class="flex size-4 shrink-0 items-center justify-center text-ui-400">
              <Copy :size="12" />
            </span>
            复制路径
          </button>
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
            @click="emit('reveal-path', ctxMenu.entry.path); ctxMenu = null"
          >
            <span class="flex size-4 shrink-0 items-center justify-center text-ui-400">
              <FolderOpen :size="12" />
            </span>
            在资源管理器中显示
          </button>
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
            @click="startRename(ctxMenu.entry)"
          >
            <span class="flex size-4 shrink-0 items-center justify-center text-ui-400">
              <Pencil :size="12" />
            </span>
            重命名
          </button>
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-danger transition hover:bg-danger/15"
            @click="
              emit('delete-path', ctxMenu.entry.path, ctxMenu.entry.name, ctxMenu.entry.isDir);
              ctxMenu = null
            "
          >
            <span class="flex size-4 shrink-0 items-center justify-center">
              <Trash2 :size="12" />
            </span>
            删除
          </button>
        </template>

        <template v-if="!ctxMenu.entry || ctxMenu.entry.isDir">
          <div v-if="ctxMenu.entry" class="my-1 h-px bg-[var(--overlay-soft)]" />
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
            @click="startNew('new-file', ctxMenu.entry)"
          >
            <span class="flex size-4 shrink-0 items-center justify-center text-ui-400">
              <FilePlus2 :size="12" />
            </span>
            新建文件
          </button>
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ui-200 transition hover:bg-[var(--overlay-hover)]"
            @click="startNew('new-dir', ctxMenu.entry)"
          >
            <span class="flex size-4 shrink-0 items-center justify-center text-ui-400">
              <FolderPlus :size="12" />
            </span>
            新建目录
          </button>
        </template>
      </div>
    </template>
  </aside>
</template>
