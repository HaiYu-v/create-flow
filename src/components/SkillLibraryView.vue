<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { BookOpen, FolderOpen, Globe, Plus, Search, Trash2, Upload } from '@lucide/vue'
import SkillResourceTree, { type SkillTreeEntry } from '@/components/skill/SkillResourceTree.vue'
import SkillEditorPane, {
  type ModelOptionGroup,
  type OpenFileTab,
  type SkillTranslation,
} from '@/components/skill/SkillEditorPane.vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useCredentialStore } from '@/stores/useCredentialStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'

interface SkillMeta {
  id: string
  name: string
  description: string
  category: string
  dirPath: string
  fileCount: number
  updatedAt: number
}

const settings = useSettingsStore()
const models = useModelStore()
const credentials = useCredentialStore()
const toast = useToastStore()
const confirm = useConfirmStore()

const customDir = computed(() => settings.skillsDir.trim())
const skills = ref<SkillMeta[]>([])
const rootTree = ref<SkillTreeEntry[]>([])
const expandedDirs = ref<Set<string>>(new Set())
const selectedFolderPath = ref('')
const keyword = ref('')
const loading = ref(false)

/* ---- 可拖拽左栏宽度（参考 skill-work SplitDivider） ---- */
const WIDTH_STORAGE_KEY = 'createflow.skillTreeWidth.v1'
const hostRef = ref<HTMLElement | null>(null)
const leftWidth = ref<number>(
  (() => {
    const saved = Number(localStorage.getItem(WIDTH_STORAGE_KEY))
    return Number.isFinite(saved) && saved >= 180 && saved <= 520 ? saved : 256
  })(),
)
const draggingSplit = ref(false)

function onSplitMouseDown(e: MouseEvent) {
  e.preventDefault()
  draggingSplit.value = true
  const startX = e.clientX
  const startW = leftWidth.value
  const hostW = hostRef.value?.clientWidth ?? 1200
  const maxW = Math.max(240, Math.floor(hostW * 0.6))

  const onMove = (ev: MouseEvent) => {
    const next = Math.min(maxW, Math.max(180, startW + (ev.clientX - startX)))
    leftWidth.value = next
  }
  const onUp = () => {
    draggingSplit.value = false
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    try {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(leftWidth.value))
    } catch {
      /* ignore */
    }
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

/* ---- 多文件 Tab + 自动保存状态 ---- */
const openTabs = ref<OpenFileTab[]>([])
const activeFilePath = ref<string | null>(null)
const fileMode = ref<'preview' | 'edit'>('preview')
const fileLoading = ref(false)

const translationCache = ref<Record<string, SkillTranslation | null>>({})
const showTranslation = ref(false)
const translating = ref(false)

let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
let pendingSavePath: string | null = null

function clearAutoSave() {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer)
    autoSaveTimer = null
  }
}

function findOwningSkillId(relFilePath: string): string | null {
  for (const sk of skills.value) {
    if (relFilePath === sk.id || relFilePath.startsWith(`${sk.id}/`)) return sk.id
  }
  return null
}

const activeSkillId = computed(() =>
  activeFilePath.value ? findOwningSkillId(activeFilePath.value) : null,
)

const isViewingSkillMd = computed(() => {
  if (!activeFilePath.value || !activeSkillId.value) return false
  return (activeFilePath.value.split('/').pop() ?? '').toLowerCase() === 'skill.md'
})

const activeTranslation = computed<SkillTranslation | null>(() => {
  if (!activeSkillId.value) return null
  return translationCache.value[activeSkillId.value] ?? null
})

const filteredSkills = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const folder = selectedFolderPath.value
  return skills.value.filter((s) => {
    if (folder && s.id !== folder && !s.id.startsWith(`${folder}/`)) return false
    if (kw) {
      const hay = `${s.name} ${s.description} ${s.id}`.toLowerCase()
      if (!hay.includes(kw)) return false
    }
    return true
  })
})

/* ---- 数据加载 ---- */
async function loadAll(silent = false) {
  loading.value = true
  try {
    const dir = customDir.value
    const q = dir ? `?dir=${encodeURIComponent(dir)}` : ''
    const [listResp, treeResp] = await Promise.all([
      fetch(`${settings.normalizedUrl}/api/skills${q}`),
      fetch(`${settings.normalizedUrl}/api/skills/tree${q}`),
    ])
    const listData = (await listResp.json().catch(() => ({}))) as {
      skills?: SkillMeta[]
      error?: string
    }
    const treeData = (await treeResp.json().catch(() => ({}))) as {
      tree?: SkillTreeEntry[]
      error?: string
    }
    if (!listResp.ok) throw new Error(listData.error || `加载失败 (${listResp.status})`)
    skills.value = Array.isArray(listData.skills) ? listData.skills : []

    if (treeResp.ok) {
      rootTree.value = Array.isArray(treeData.tree) ? treeData.tree : []
    } else if (!silent) {
      toast.push('warning', '文件树暂不可用', treeData.error || `HTTP ${treeResp.status}（请重启本地服务）`)
    }

    if (expandedDirs.value.size === 0) {
      const next = new Set<string>()
      for (const item of rootTree.value) {
        if (item.isDir && !item.isSkill) next.add(item.path)
      }
      expandedDirs.value = next
    }
  } catch (err) {
    if (!silent) {
      toast.push('error', '读取 SKILL 库失败', err instanceof Error ? err.message : String(err))
    }
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void loadAll(true)
  if (!credentials.loaded) void credentials.refresh()
})

watch(customDir, () => {
  selectedFolderPath.value = ''
  openTabs.value = []
  activeFilePath.value = null
  translationCache.value = {}
  showTranslation.value = false
  void loadAll(true)
})

onBeforeUnmount(() => {
  if (pendingSavePath) void saveTabByPath(pendingSavePath, true)
  clearAutoSave()
})

/* ---- 目录树交互 ---- */
function toggleDir(path: string) {
  const next = new Set(expandedDirs.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  expandedDirs.value = next
}

function expandAncestors(relPath: string) {
  const parts = relPath.split('/')
  const next = new Set(expandedDirs.value)
  let acc = ''
  for (let i = 0; i < parts.length; i++) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i]
    next.add(acc)
  }
  expandedDirs.value = next
}

function onSelectRoot() {
  selectedFolderPath.value = ''
  activeFilePath.value = null
}

function onSelectTreeEntry(entry: SkillTreeEntry) {
  if (entry.isDir) {
    toggleDir(entry.path)
    selectedFolderPath.value = entry.path
    if (entry.isSkill) {
      void openFileTab(`${entry.path}/SKILL.md`)
    } else {
      activeFilePath.value = null
    }
  } else {
    void openFileTab(entry.path)
  }
}

function openSkillCard(sk: SkillMeta) {
  expandAncestors(sk.id)
  void openFileTab(`${sk.id}/SKILL.md`)
}

/* ---- 多标签文件读写与自动保存 ---- */
async function loadSkillTranslation(skillId: string) {
  try {
    const q = new URLSearchParams({ id: skillId })
    if (customDir.value) q.set('dir', customDir.value)
    const resp = await fetch(`${settings.normalizedUrl}/api/skills/structured?${q.toString()}`)
    if (!resp.ok) return
    const data = (await resp.json().catch(() => ({}))) as { structured?: SkillTranslation | null }
    const s = data.structured
    if (s && (s.name_cn != null || s.description_cn != null || s.content_cn != null)) {
      translationCache.value = {
        ...translationCache.value,
        [skillId]: {
          name_cn: s.name_cn ?? null,
          description_cn: s.description_cn ?? null,
          content_cn: s.content_cn ?? null,
        },
      }
    } else {
      translationCache.value = { ...translationCache.value, [skillId]: null }
    }
  } catch {
    /* 无 structured.json 属正常情况 */
  }
}

function defaultModeForExt(ext: string): 'preview' | 'edit' {
  const lower = ext.toLowerCase()
  return lower === '.md' || lower === '.markdown' ? 'preview' : 'edit'
}

async function openFileTab(relPath: string, forceReload = false) {
  // 切换前先把旧 Tab 未保存内容落盘
  if (activeFilePath.value && activeFilePath.value !== relPath) {
    const prev = openTabs.value.find((t) => t.path === activeFilePath.value)
    if (prev?.dirty) void saveTabByPath(prev.path, true)
  }

  const existing = openTabs.value.find((t) => t.path === relPath)
  if (existing && !forceReload) {
    activeFilePath.value = existing.path
    showTranslation.value = false
    fileMode.value = defaultModeForExt(existing.ext)
    const skId = findOwningSkillId(existing.path)
    if (skId && (existing.path.split('/').pop() ?? '').toLowerCase() === 'skill.md') {
      void loadSkillTranslation(skId)
    }
    return
  }

  fileLoading.value = true
  try {
    const q = new URLSearchParams({ path: relPath })
    if (customDir.value) q.set('dir', customDir.value)
    const resp = await fetch(`${settings.normalizedUrl}/api/skills/root-file?${q.toString()}`)
    const data = (await resp.json().catch(() => ({}))) as {
      path?: string
      content?: string
      ext?: string
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || '读取文件失败')
    const actualPath = data.path ?? relPath
    const ext = data.ext ?? ''
    const content = data.content ?? ''

    if (existing) {
      existing.content = content
      existing.ext = ext
      existing.dirty = false
    } else {
      openTabs.value.push({
        path: actualPath,
        content,
        ext,
        dirty: false,
        saving: false,
      })
    }
    activeFilePath.value = actualPath
    showTranslation.value = false
    fileMode.value = defaultModeForExt(ext)

    const skId = findOwningSkillId(actualPath)
    if (skId && (actualPath.split('/').pop() ?? '').toLowerCase() === 'skill.md') {
      void loadSkillTranslation(skId)
    }
  } catch (err) {
    toast.push('error', '读取文件失败', err instanceof Error ? err.message : String(err))
  } finally {
    fileLoading.value = false
  }
}

function onUpdateActiveContent(val: string) {
  const path = activeFilePath.value
  if (!path) return
  const tab = openTabs.value.find((t) => t.path === path)
  if (!tab) return
  tab.content = val
  tab.dirty = true
  pendingSavePath = path
  clearAutoSave()
  autoSaveTimer = setTimeout(() => {
    void saveTabByPath(path, true)
  }, 1200)
}

async function saveTabByPath(path: string, silent = false) {
  const tab = openTabs.value.find((t) => t.path === path)
  if (!tab || tab.saving) return
  if (pendingSavePath === path) {
    clearAutoSave()
    pendingSavePath = null
  }
  tab.saving = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/skills/root-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: tab.path,
        content: tab.content,
        dir: customDir.value || undefined,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as { error?: string }
    if (!resp.ok) throw new Error(data.error || '保存失败')
    tab.dirty = false
    if (!silent) toast.push('success', '已保存')
    if ((tab.path.split('/').pop() ?? '').toLowerCase() === 'skill.md') {
      void loadAll(true)
    }
  } catch (err) {
    toast.push('error', '保存失败', err instanceof Error ? err.message : String(err))
  } finally {
    tab.saving = false
  }
}

function onReloadActiveFile() {
  if (!activeFilePath.value) return
  const tab = openTabs.value.find((t) => t.path === activeFilePath.value)
  if (tab?.dirty) {
    toast.push('warning', '当前文件有未保存修改，请先保存后再刷新')
    return
  }
  void openFileTab(activeFilePath.value, true).then(() => {
    toast.push('success', '已重新读取文件')
  })
}

function onCloseTab(path: string) {
  const idx = openTabs.value.findIndex((t) => t.path === path)
  if (idx < 0) return
  const tab = openTabs.value[idx]
  if (tab.dirty) void saveTabByPath(tab.path, true)
  openTabs.value.splice(idx, 1)
  if (activeFilePath.value === path) {
    const nextTab = openTabs.value[idx] ?? openTabs.value[idx - 1] ?? null
    activeFilePath.value = nextTab ? nextTab.path : null
    showTranslation.value = false
  }
}

function onCloseOtherTabs(keepPath: string) {
  for (const t of openTabs.value) {
    if (t.path !== keepPath && t.dirty) void saveTabByPath(t.path, true)
  }
  openTabs.value = openTabs.value.filter((t) => t.path === keepPath)
  activeFilePath.value = keepPath
}

function onCloseAllTabs() {
  for (const t of openTabs.value) {
    if (t.dirty) void saveTabByPath(t.path, true)
  }
  openTabs.value = []
  activeFilePath.value = null
}

/* ---- AI 翻译（对齐 skill-work structured.json，支持选择已配置模型） ---- */
const TRANSLATE_MODEL_KEY = 'createflow.skillTranslateModel.v1'
const translateModelId = ref<string>(localStorage.getItem(TRANSLATE_MODEL_KEY) || '')

const textModelOptionGroups = computed<ModelOptionGroup[]>(() =>
  models.groupedModelsFor('text').map((g) => ({
    label: g.name,
    options: g.models.map((m) => ({
      label: m.name || m.id,
      value: m.id,
    })),
  })),
)

// 自动挑选一个已配置好密钥（或本地 CLI/ACP）的文本模型作为默认值
watch(
  [() => credentials.previews, () => models.providers],
  () => {
    const allText = models.modelsFor('text')
    if (allText.length === 0) return
    if (translateModelId.value && allText.some((e) => e.model.id === translateModelId.value)) {
      return
    }
    const ready = allText.find(
      (e) =>
        e.provider.protocol === 'local-cli' ||
        e.provider.protocol === 'acp' ||
        (e.provider.apiKeyEnv && Boolean(credentials.previews[e.provider.apiKeyEnv])),
    )
    translateModelId.value = ready?.model.id ?? allText[0].model.id
  },
  { immediate: true, deep: true },
)

function onTranslateModelChange(modelId: string) {
  translateModelId.value = modelId
  try {
    localStorage.setItem(TRANSLATE_MODEL_KEY, modelId)
  } catch {
    /* ignore */
  }
}

function resolveSelectedTextModelConfig() {
  const chosenId = translateModelId.value || models.defaultId('text')
  if (!chosenId) return null
  const owner = models.providers.find((p) => p.models.some((m) => m.id === chosenId))
  return {
    model: chosenId,
    ...(owner
      ? {
          modelProvider: owner.id,
          modelProtocol: owner.protocol,
          apiBaseUrl: owner.baseURL,
          apiKeyEnv: owner.apiKeyEnv,
          ...(owner.protocol === 'local-cli' && owner.cli
            ? { cliConfig: JSON.stringify(owner.cli) }
            : {}),
          ...(owner.protocol === 'acp' && owner.acp
            ? { acpConfig: JSON.stringify(owner.acp) }
            : {}),
        }
      : {}),
  }
}

async function handleAiTranslate() {
  if (!activeSkillId.value || translating.value) return
  const modelConfig = resolveSelectedTextModelConfig()
  if (!modelConfig) {
    toast.push('warning', '请先在「设置 → 模型」配置文本模型')
    return
  }
  const skillId = activeSkillId.value
  translating.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/skills/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: skillId,
        dir: customDir.value || undefined,
        modelConfig,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      translation?: SkillTranslation | null
      alreadyChinese?: boolean
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || 'AI 翻译失败')
    if (data.alreadyChinese || !data.translation) {
      toast.push('info', '当前内容已是中文，无需翻译')
      return
    }
    translationCache.value = { ...translationCache.value, [skillId]: data.translation }
    fileMode.value = 'preview'
    showTranslation.value = true
    toast.push('success', 'AI 翻译完成')
  } catch (err) {
    toast.push('error', 'AI 翻译失败', err instanceof Error ? err.message : String(err))
  } finally {
    translating.value = false
  }
}

function onToggleTranslation() {
  if (!activeTranslation.value) return
  fileMode.value = 'preview'
  showTranslation.value = !showTranslation.value
}

function onModeChange(next: 'preview' | 'edit') {
  if (next === 'edit') showTranslation.value = false
  fileMode.value = next
}

/* ---- 树节点 CRUD：新建文件 / 新建目录 / 重命名 / 删除 / 打开目录 / 复制路径 ---- */
async function onCreateFile(parentPath: string, name: string) {
  const relPath = parentPath ? `${parentPath}/${name}` : name
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/skills/root-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: relPath,
        content: '',
        createOnly: true,
        dir: customDir.value || undefined,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as { path?: string; error?: string }
    if (!resp.ok) throw new Error(data.error || '新建文件失败')
    await loadAll(true)
    const createdPath = data.path ?? relPath
    await openFileTab(createdPath, true)
    fileMode.value = 'edit'
    toast.push('success', `已新建文件「${name}」`)
  } catch (err) {
    toast.push('error', '新建文件失败', err instanceof Error ? err.message : String(err))
  }
}

async function onCreateDir(parentPath: string, name: string) {
  const relPath = parentPath ? `${parentPath}/${name}` : name
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/skills/root-folder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: relPath, dir: customDir.value || undefined }),
    })
    const data = (await resp.json().catch(() => ({}))) as { error?: string }
    if (!resp.ok) throw new Error(data.error || '新建目录失败')
    expandAncestors(relPath)
    await loadAll(true)
    toast.push('success', `已新建目录「${name}」`)
  } catch (err) {
    toast.push('error', '新建目录失败', err instanceof Error ? err.message : String(err))
  }
}

async function onRenamePath(oldPath: string, newName: string) {
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/skills/root-rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: oldPath,
        newName,
        dir: customDir.value || undefined,
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as { path?: string; error?: string }
    if (!resp.ok) throw new Error(data.error || '重命名失败')
    const nextPath = data.path ?? oldPath

    // 同步更新已打开的 Tab 路径
    for (const tab of openTabs.value) {
      if (tab.path === oldPath) {
        tab.path = nextPath
      } else if (tab.path.startsWith(`${oldPath}/`)) {
        tab.path = `${nextPath}${tab.path.slice(oldPath.length)}`
      }
    }
    if (activeFilePath.value === oldPath) {
      activeFilePath.value = nextPath
    } else if (activeFilePath.value?.startsWith(`${oldPath}/`)) {
      activeFilePath.value = `${nextPath}${activeFilePath.value.slice(oldPath.length)}`
    }
    if (selectedFolderPath.value === oldPath) selectedFolderPath.value = nextPath

    await loadAll(true)
    toast.push('success', `已重命名为「${newName}」`)
  } catch (err) {
    toast.push('error', '重命名失败', err instanceof Error ? err.message : String(err))
  }
}

async function onDeletePath(relPath: string, label: string, isDir = false) {
  const ok = await confirm.ask({
    title: `删除「${label}」？`,
    message: isDir ? `将永久删除目录 ${relPath} 及其全部内容，无法恢复。` : `将永久删除文件 ${relPath}，无法恢复。`,
    confirmLabel: '删除',
    danger: true,
  })
  if (!ok) return
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/skills/root-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: relPath, dir: customDir.value || undefined }),
    })
    const data = (await resp.json().catch(() => ({}))) as { error?: string }
    if (!resp.ok) throw new Error(data.error || '删除失败')

    // 关闭已被删除的 Tab
    openTabs.value = openTabs.value.filter(
      (t) => t.path !== relPath && !t.path.startsWith(`${relPath}/`),
    )
    if (
      activeFilePath.value &&
      (activeFilePath.value === relPath || activeFilePath.value.startsWith(`${relPath}/`))
    ) {
      activeFilePath.value = openTabs.value[0]?.path ?? null
    }
    if (selectedFolderPath.value === relPath) selectedFolderPath.value = ''
    toast.push('info', `已删除「${label}」`)
    await loadAll(true)
  } catch (err) {
    toast.push('error', '删除失败', err instanceof Error ? err.message : String(err))
  }
}

async function onRevealPath(relPath?: string) {
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/skills/reveal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: relPath || undefined,
        dir: customDir.value || undefined,
      }),
    })
    if (!resp.ok) throw new Error('打开目录失败')
  } catch (err) {
    toast.push('error', '打开目录失败', err instanceof Error ? err.message : String(err))
  }
}

async function onCopyText(text: string, label = '内容') {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    toast.push('success', `已复制${label}`)
  } catch {
    toast.push('error', '复制失败')
  }
}

/* ---- 三种导入弹窗（文本 / ZIP / GitHub） ---- */
const importOpen = ref(false)
const importTab = ref<'text' | 'zip' | 'github'>('github')
const importing = ref(false)

const textForm = ref({ name: '', description: '', content: '' })
const githubForm = ref({ url: '' })
const githubInspecting = ref(false)
const githubInspectResult = ref<{
  owner: string
  repo: string
  branch: string
  skillsRoot: string
  skills: Array<{ path: string; name: string }>
} | null>(null)
const githubSelectedPaths = ref<string[]>([])
const zipForm = ref<{ fileName: string; zipBase64: string }>({ fileName: '', zipBase64: '' })
const zipInputRef = ref<HTMLInputElement | null>(null)

function openImportModal() {
  textForm.value = { name: '', description: '', content: '' }
  githubForm.value = { url: '' }
  githubInspectResult.value = null
  githubSelectedPaths.value = []
  zipForm.value = { fileName: '', zipBase64: '' }
  importOpen.value = true
}

function onZipPicked(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  zipForm.value.fileName = file.name
  const reader = new FileReader()
  reader.onload = () => {
    zipForm.value.zipBase64 = String(reader.result ?? '')
  }
  reader.readAsDataURL(file)
  input.value = ''
}

async function inspectGithubRepo() {
  const url = githubForm.value.url.trim()
  if (!url || githubInspecting.value) return
  githubInspecting.value = true
  githubInspectResult.value = null
  githubSelectedPaths.value = []
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/skills/import/github/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      owner?: string
      repo?: string
      branch?: string
      skillsRoot?: string
      skills?: Array<{ path: string; name: string }>
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || '扫描仓库失败')
    const list = data.skills ?? []
    githubInspectResult.value = {
      owner: data.owner ?? '',
      repo: data.repo ?? '',
      branch: data.branch ?? 'HEAD',
      skillsRoot: data.skillsRoot ?? '',
      skills: list,
    }
    githubSelectedPaths.value = list.map((s) => s.path)
    if (list.length === 0) {
      toast.push('warning', '该仓库下未找到包含 SKILL.md 的目录')
    }
  } catch (err) {
    toast.push('error', '扫描仓库失败', err instanceof Error ? err.message : String(err))
  } finally {
    githubInspecting.value = false
  }
}

function toggleGithubSkill(path: string) {
  const idx = githubSelectedPaths.value.indexOf(path)
  if (idx >= 0) githubSelectedPaths.value.splice(idx, 1)
  else githubSelectedPaths.value.push(path)
}

async function submitImport() {
  if (importing.value) return
  importing.value = true
  try {
    const dir = customDir.value || undefined
    const targetDir =
      selectedFolderPath.value && !skills.value.some((s) => s.id === selectedFolderPath.value)
        ? selectedFolderPath.value
        : undefined

    if (importTab.value === 'text') {
      if (!textForm.value.name.trim() || !textForm.value.content.trim()) {
        toast.push('warning', '请填写 Skill 名称和内容')
        return
      }
      const resp = await fetch(`${settings.normalizedUrl}/api/skills/import/text`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...textForm.value, targetDir, dir }),
      })
      const data = (await resp.json().catch(() => ({}))) as { error?: string }
      if (!resp.ok) throw new Error(data.error || '导入失败')
      toast.push('success', `已创建 Skill「${textForm.value.name}」`)
    } else if (importTab.value === 'zip') {
      if (!zipForm.value.zipBase64) {
        toast.push('warning', '请先选择 .zip 压缩包')
        return
      }
      const resp = await fetch(`${settings.normalizedUrl}/api/skills/import/zip`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...zipForm.value, targetDir, dir }),
      })
      const data = (await resp.json().catch(() => ({}))) as { skills?: SkillMeta[]; error?: string }
      if (!resp.ok) throw new Error(data.error || 'ZIP 导入失败')
      toast.push('success', `成功导入 ${data.skills?.length ?? 1} 个 Skill`)
    } else {
      if (!githubForm.value.url.trim()) {
        toast.push('warning', '请输入 GitHub 链接')
        return
      }
      if (githubInspectResult.value && githubSelectedPaths.value.length === 0) {
        toast.push('warning', '请至少勾选一个要导入的 Skill')
        return
      }
      const resp = await fetch(`${settings.normalizedUrl}/api/skills/import/github`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...githubForm.value,
          targetDir,
          dir,
          selectedPaths:
            githubInspectResult.value && githubSelectedPaths.value.length > 0
              ? githubSelectedPaths.value
              : undefined,
        }),
      })
      const data = (await resp.json().catch(() => ({}))) as { skills?: SkillMeta[]; error?: string }
      if (!resp.ok) throw new Error(data.error || 'GitHub 导入失败')
      toast.push('success', `成功导入 ${data.skills?.length ?? 1} 个 Skill`)
    }
    importOpen.value = false
    await loadAll(true)
  } catch (err) {
    toast.push('error', '导入 Skill 失败', err instanceof Error ? err.message : String(err))
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col bg-ui-950">
    <!-- 顶部栏（h-11 与左侧 SideNav 头部等高对齐） -->
    <header class="flex h-11 shrink-0 items-center justify-between gap-3 bg-ui-900 px-4">
      <div class="flex min-w-0 items-center gap-2">
        <span class="flex size-6 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-300">
          <BookOpen :size="13" />
        </span>
        <span class="text-[13px] font-semibold tracking-[-0.01em] text-ui-100">SKILL 库</span>
        <span class="mono rounded-full bg-[var(--overlay-soft)] px-2 py-0.5 text-[10px] text-ui-400">
          {{ skills.length }}
        </span>
        <span
          v-if="selectedFolderPath && !activeFilePath"
          class="mono truncate rounded-md bg-[var(--overlay-faint)] px-2 py-0.5 text-[10.5px] text-ui-400"
        >
          /{{ selectedFolderPath }}
        </span>
      </div>

      <div class="flex items-center gap-2">
        <a-input
          v-model:value="keyword"
          size="small"
          allow-clear
          placeholder="搜索 Skill…"
          class="w-48"
        >
          <template #prefix>
            <Search :size="12" class="text-ui-500" />
          </template>
        </a-input>

        <a-button type="primary" size="small" @click="openImportModal">
          <template #icon><Plus :size="12" /></template>
          导入
        </a-button>
      </div>
    </header>

    <!-- 主体：左侧资源树 + 可拖拽分隔条 + 右侧多标签编辑器 / Skill 卡片库 -->
    <div
      ref="hostRef"
      class="flex min-h-0 flex-1 overflow-hidden"
      :class="{ 'cursor-col-resize select-none': draggingSplit }"
    >
      <!-- 左侧：文件资源树 -->
      <SkillResourceTree
        :tree="rootTree"
        :expanded-dirs="expandedDirs"
        :active-file-path="activeFilePath"
        :selected-folder-path="selectedFolderPath"
        :width="leftWidth"
        :loading="loading"
        @select-entry="onSelectTreeEntry"
        @select-root="onSelectRoot"
        @toggle-dir="toggleDir"
        @create-file="onCreateFile"
        @create-dir="onCreateDir"
        @rename-path="onRenamePath"
        @delete-path="onDeletePath"
        @reveal-path="onRevealPath"
        @copy-path="(p) => onCopyText(p, '路径')"
        @refresh="loadAll(false)"
      />

      <!-- 可拖拽分隔条 -->
      <div
        class="group relative w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-accent/40"
        :class="{ 'bg-accent/50': draggingSplit }"
        @mousedown="onSplitMouseDown"
      />

      <!-- 右侧：多标签文件阅读与编辑器 -->
      <SkillEditorPane
        v-if="activeFilePath"
        :tabs="openTabs"
        :active-path="activeFilePath"
        :mode="fileMode"
        :file-loading="fileLoading"
        :is-skill-md="isViewingSkillMd"
        :translation="activeTranslation"
        :show-translation="showTranslation"
        :translating="translating"
        :translate-model-id="translateModelId"
        :model-option-groups="textModelOptionGroups"
        @back-to-cards="activeFilePath = null"
        @activate="(p) => openFileTab(p)"
        @close="onCloseTab"
        @close-others="onCloseOtherTabs"
        @close-all="onCloseAllTabs"
        @update-content="onUpdateActiveContent"
        @update:mode="onModeChange"
        @update:translate-model-id="onTranslateModelChange"
        @save="activeFilePath && saveTabByPath(activeFilePath)"
        @reload="onReloadActiveFile"
        @copy="(t) => onCopyText(t, '内容')"
        @reveal-path="(p) => onRevealPath(p)"
        @copy-path="(p) => onCopyText(p, '路径')"
        @translate="handleAiTranslate"
        @toggle-translation="onToggleTranslation"
      />

      <!-- 右侧：Skill 卡片总览 -->
      <div v-else class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <!-- 若后台已有打开的标签，顶部给一行快捷返回条 -->
        <div
          v-if="openTabs.length > 0"
          class="flex h-8 shrink-0 items-center gap-1.5 overflow-x-auto bg-ui-900/40 px-4 text-[11px]"
        >
          <span class="shrink-0 text-ui-500">已打开：</span>
          <button
            v-for="tab in openTabs"
            :key="tab.path"
            type="button"
            class="shrink-0 rounded-md bg-[var(--overlay-faint)] px-2 py-0.5 text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            @click="openFileTab(tab.path)"
          >
            {{ tab.path.split('/').pop() }}
          </button>
        </div>

        <div class="relative min-h-0 flex-1 overflow-y-auto p-4">
          <div
            v-if="loading"
            class="absolute inset-0 z-10 flex items-center justify-center bg-ui-950/50"
          >
            <a-spin />
          </div>

          <div
            v-if="filteredSkills.length === 0 && !loading"
            class="flex flex-col items-center justify-center gap-2 py-20 text-center text-ui-500"
          >
            <BookOpen :size="28" class="text-ui-700" />
            <div class="text-[13px] text-ui-300">暂无 Skill</div>
            <div class="text-[11px] text-ui-500">
              点击右上角「导入」，或在「设置 → 工作区 → SKILL 目录」指定本地目录
            </div>
          </div>

          <div
            v-else
            class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(300px,calc((100%-3rem)/5))),1fr))] gap-3"
          >
            <div
              v-for="sk in filteredSkills"
              :key="sk.id"
              class="group flex cursor-pointer flex-col justify-between rounded-xl bg-ui-900/85 p-3.5 transition hover:bg-ui-900"
              @click="openSkillCard(sk)"
            >
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <div class="truncate text-[13px] font-medium text-ui-100" :title="sk.name">
                      {{ sk.name }}
                    </div>
                    <div class="mt-1 flex items-center gap-1.5 text-[10px] text-ui-500">
                      <span class="mono truncate">{{ sk.id }}</span>
                      <span>·</span>
                      <span class="shrink-0">{{ sk.fileCount }} 文件</span>
                    </div>
                  </div>
                  <span class="flex size-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-300">
                    <BookOpen :size="13" />
                  </span>
                </div>

                <div class="mt-2.5 line-clamp-3 min-h-[48px] text-[11px] leading-relaxed text-ui-400">
                  {{ sk.description || '点击查看 SKILL.md 详情' }}
                </div>
              </div>

              <div class="mt-3 flex items-center justify-end gap-1 pt-1">
                <button
                  type="button"
                  class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  title="打开所在目录"
                  @click.stop="onRevealPath(sk.id)"
                >
                  <FolderOpen :size="12" />
                </button>
                <button
                  type="button"
                  class="flex size-6 items-center justify-center rounded-md text-ui-500 transition hover:bg-danger/15 hover:text-danger"
                  title="删除 Skill"
                  @click.stop="onDeletePath(sk.id, sk.name, true)"
                >
                  <Trash2 :size="12" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 导入弹窗（GitHub / ZIP / 文本创建） -->
    <a-modal
      v-model:open="importOpen"
      title="导入 Skill"
      :width="560"
      :confirm-loading="importing"
      ok-text="开始导入"
      cancel-text="取消"
      @ok="submitImport"
    >
      <a-tabs v-model:activeKey="importTab" size="small">
        <a-tab-pane key="github" tab="GitHub 导入">
          <div class="space-y-3 pt-1">
            <div>
              <div class="mb-1 text-[11px] text-ui-400">GitHub 仓库链接 *</div>
              <div class="flex items-center gap-2">
                <a-input
                  v-model:value="githubForm.url"
                  size="small"
                  placeholder="https://github.com/google-gemini/demolab 或 owner/repo"
                  @press-enter="inspectGithubRepo"
                  @change="githubInspectResult = null"
                >
                  <template #prefix>
                    <Globe :size="12" class="text-ui-400" />
                  </template>
                </a-input>
                <a-button
                  size="small"
                  :loading="githubInspecting"
                  :disabled="!githubForm.url.trim()"
                  @click="inspectGithubRepo"
                >
                  扫描目录
                </a-button>
              </div>
            </div>

            <div v-if="githubInspectResult" class="rounded-xl bg-ui-950/70 p-3">
              <div class="mb-2 flex items-center justify-between text-[11px] text-ui-400">
                <span>
                  {{ githubInspectResult.owner }}/{{ githubInspectResult.repo }}
                  <span v-if="githubInspectResult.skillsRoot" class="mono ml-1.5 text-accent-hi">
                    {{ githubInspectResult.skillsRoot }}/
                  </span>
                </span>
                <span>已选 {{ githubSelectedPaths.length }} / {{ githubInspectResult.skills.length }}</span>
              </div>

              <div v-if="githubInspectResult.skills.length === 0" class="py-4 text-center text-[11.5px] text-ui-500">
                未找到包含 SKILL.md 的目录
              </div>
              <div v-else class="max-h-48 space-y-1 overflow-y-auto">
                <label
                  v-for="item in githubInspectResult.skills"
                  :key="item.path"
                  class="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[12px] transition hover:bg-[var(--overlay-faint)]"
                >
                  <div class="flex min-w-0 items-center gap-2">
                    <a-checkbox
                      :checked="githubSelectedPaths.includes(item.path)"
                      @change="toggleGithubSkill(item.path)"
                    />
                    <span class="truncate font-medium text-ui-100">{{ item.name }}</span>
                  </div>
                  <span class="mono truncate text-[10.5px] text-ui-500">{{ item.path || '/' }}</span>
                </label>
              </div>
            </div>
          </div>
        </a-tab-pane>

        <a-tab-pane key="zip" tab="ZIP 压缩包">
          <div class="pt-1">
            <input
              ref="zipInputRef"
              type="file"
              accept=".zip"
              class="hidden"
              @change="onZipPicked"
            />
            <button
              type="button"
              class="flex w-full flex-col items-center justify-center gap-1.5 rounded-xl bg-ui-950/70 py-10 text-[12px] text-ui-300 transition hover:bg-ui-950"
              @click="zipInputRef?.click()"
            >
              <Upload :size="20" class="text-accent-hi" />
              <span>{{ zipForm.fileName || '点击选择包含 SKILL.md 的 .zip 压缩包' }}</span>
              <span class="text-[10.5px] text-ui-500">支持单个 Skill 包或包含多个 Skill 目录的合集包</span>
            </button>
          </div>
        </a-tab-pane>

        <a-tab-pane key="text" tab="文本创建">
          <div class="space-y-2.5 pt-1">
            <div>
              <div class="mb-1 text-[11px] text-ui-400">Skill 名称 *</div>
              <a-input v-model:value="textForm.name" size="small" placeholder="例如：video-script-writer" />
            </div>
            <div>
              <div class="mb-1 text-[11px] text-ui-400">简介（可选）</div>
              <a-input v-model:value="textForm.description" size="small" placeholder="简述该 Skill 的用途与触发场景" />
            </div>
            <div>
              <div class="mb-1 text-[11px] text-ui-400">SKILL.md 正文 *</div>
              <a-textarea
                v-model:value="textForm.content"
                :rows="8"
                placeholder="粘贴或编写 Markdown 格式的技能规范…"
                class="mono text-[11.5px]"
              />
            </div>
          </div>
        </a-tab-pane>
      </a-tabs>
    </a-modal>
  </div>
</template>
