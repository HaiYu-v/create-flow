<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Download,
  ExternalLink,
  FileCode2,
  Film,
  GitBranch,
  GitCommitHorizontal,
  History,
  LoaderCircle,
  Lock,
  Mic,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Volume2,
  X,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import InlineMarkdownCell from '@/components/InlineMarkdownCell.vue'
import MotionCanvasPlayerModal from '@/components/MotionCanvasPlayerModal.vue'
import MotionCanvasThumb from '@/components/MotionCanvasThumb.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import { useReactNode } from '@/composables/useReactNode'
import {
  collectCachedOutputs,
  extractBoundToolsForNode,
  renderPromptTemplateLive,
} from '@/mappers/workflowMapper'
import { submitPlan, subscribeRunEvents } from '@/services/cloudApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import {
  buildEffectiveShotCode,
  bundleMotionCanvasHtmlVideo,
  renderHtmlVideoToMp4,
  resolveShotDurationSec,
  type CanvasAnimTrigger,
  type CanvasImageEffect,
  type CanvasLineAudio,
  type CanvasShotItem,
  type CanvasShotType,
  type CanvasSubtitleCue,
} from '@/utils/motionCanvasRuntime'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const confirm = useConfirmStore()
const graph = useGraphStore()
const models = useModelStore()
const projects = useProjectStore()
const settings = useSettingsStore()
const toast = useToastStore()

const {
  connectedTools,
  toolBadgeClass,
  getToolNote,
  setToolNote,
  isToolReadOnly,
  setToolReadOnly,
  canCreateTask,
  setCanCreateTask,
  getTaskExcludeInputFields,
  setTaskExcludeInputFields,
  canManageJson,
  setCanManageJson,
} = useReactNode(
  () => props.id,
  () => props.data,
  { toolHandles: ['tools'], preferOnlineModel: true },
)

// 检测是否已连入「Git 版本管理」工具节点
const connectedGitNode = computed(() => {
  const edge = graph.edges.find((e) => {
    if (e.target !== props.id || e.targetHandle !== 'tools') return false
    const src = graph.nodes.find((n) => n.id === e.source)
    return src?.data.kind === 'git-repo'
  })
  return edge ? graph.nodes.find((n) => n.id === edge.source) ?? null : null
})

interface GitCommitRow {
  hash: string
  shortHash: string
  date: string
  message: string
}

const gitModalOpen = ref(false)
const gitLoading = ref(false)
const gitCommitting = ref(false)
const gitRestoringHash = ref<string | null>(null)
const gitCommitMsg = ref('')
const gitBranch = ref('main')
const gitRepoPath = ref('')
const gitCommits = ref<GitCommitRow[]>([])
const gitDiffText = ref('')
const clearingAll = ref(false)

async function handleClearAll() {
  if (clearingAll.value) return
  const hasGit = Boolean(connectedGitNode.value && connectedGitNode.value.data.locked !== true)
  const ok = await confirm.ask({
    title: '清空当前分镜工作台？',
    message: `将清空所有分镜（含文案/字幕、分镜代码、语音、音效）、背景音乐 (BGM)、导出缓存${hasGit ? '以及已连入的 Git 提交记录' : ''}，无法恢复。`,
    confirmLabel: '确认清空',
    danger: true,
  })
  if (!ok) return

  clearingAll.value = true
  try {
    // 1. 清空分镜列表（含文案/字幕、代码、语音、音效）、BGM 与导出缓存
    items.value = []
    bgmUrl.value = ''
    graph.updateWidget(props.id, 'htmlUrl', '')
    graph.updateWidget(props.id, 'videoUrl', '')
    const curNode = graph.nodes.find((n) => n.id === props.id)
    if (curNode) {
      curNode.data.outputs = {}
      curNode.data.preview = undefined
      curNode.data.previewText = undefined
      curNode.data.error = undefined
      if (curNode.data.state !== 'idle') curNode.data.state = 'idle'
    }

    // 2. 若上游连入了专供本节点「文案」口的未锁定文本输入节点，一并清空其文案
    for (const edge of graph.edges) {
      if (edge.target !== props.id || edge.targetHandle !== 'script') continue
      const src = graph.nodes.find((n) => n.id === edge.source)
      if (!src || src.data.kind !== 'text-input' || src.data.locked === true) continue
      const sharedElsewhere = graph.edges.some((e) => e.source === src.id && e.target !== props.id)
      if (!sharedElsewhere) {
        graph.updateWidget(src.id, 'text', '')
        src.data.outputs = {}
        src.data.previewText = ''
      }
    }

    // 3. 清空已连入的 Git 仓库记录
    if (hasGit) {
      const resp = await fetch(`${settings.normalizedUrl}/api/git/clear`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(getGitTargetOpts()),
      })
      const data = (await resp.json().catch(() => ({}))) as { error?: string }
      if (!resp.ok) throw new Error(data.error || `清空 Git 记录失败 (${resp.status})`)
      gitCommits.value = []
      gitDiffText.value = ''
    }

    projects.syncActive(graph.toJSON())
    toast.push('success', '已清空分镜工作台')
  } catch (err) {
    toast.push('error', '清空失败', err instanceof Error ? err.message : String(err))
  } finally {
    clearingAll.value = false
  }
}

function buildGitCanvasPayload() {
  return {
    title: props.data.title || '分镜-canvas',
    resolution: resolution.value,
    fps: fps.value,
    subtitleLeadMs: subtitleLeadMs.value,
    subtitleGapMs: subtitleGapMs.value,
    bgmUrl: bgmUrl.value,
    masterVolume: masterVolume.value,
    bgmVolume: bgmVolume.value,
    sfxVolume: sfxVolume.value,
    items: items.value,
  }
}

function getGitTargetOpts() {
  const gn = connectedGitNode.value
  return {
    repoDir: String(gn?.data.widgets?.repoDir ?? ''),
    branch: String(gn?.data.widgets?.branch ?? 'main') || 'main',
    fallbackName: gn ? `git-${gn.id}` : `canvas-${props.id}`,
  }
}

async function loadGitHistory() {
  if (!connectedGitNode.value) return
  gitLoading.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/git/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...getGitTargetOpts(), limit: 25 }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      repoDir?: string
      branch?: string
      commits?: GitCommitRow[]
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `读取 Git 历史失败 (${resp.status})`)
    gitRepoPath.value = data.repoDir ?? ''
    gitBranch.value = data.branch || 'main'
    gitCommits.value = Array.isArray(data.commits) ? data.commits : []
  } catch (err) {
    toast.push('error', '读取 Git 历史失败', err instanceof Error ? err.message : String(err))
  } finally {
    gitLoading.value = false
  }
}

function openGitModal() {
  if (!connectedGitNode.value) return
  gitDiffText.value = ''
  gitModalOpen.value = true
  void loadGitHistory()
}

async function handleGitCommit() {
  if (!connectedGitNode.value || gitCommitting.value) return
  gitCommitting.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/git/commit-canvas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...getGitTargetOpts(),
        message: gitCommitMsg.value.trim() || `更新分镜 (${items.value.length} 镜)`,
        payload: buildGitCanvasPayload(),
      }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      committed?: boolean
      shortHash?: string
      message?: string
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `Git 提交失败 (${resp.status})`)
    if (data.committed) {
      gitCommitMsg.value = ''
      toast.push('success', `已提交版本 ${data.shortHash ?? ''}`, data.message)
      await loadGitHistory()
    } else {
      toast.push('info', data.message || '当前内容无改动')
    }
  } catch (err) {
    toast.push('error', 'Git 提交失败', err instanceof Error ? err.message : String(err))
  } finally {
    gitCommitting.value = false
  }
}

async function handleGitViewDiff(commitHash: string) {
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/git/diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...getGitTargetOpts(), commitHash }),
    })
    const data = (await resp.json().catch(() => ({}))) as { diff?: string; error?: string }
    if (!resp.ok) throw new Error(data.error || '读取变更失败')
    gitDiffText.value = data.diff ?? ''
  } catch (err) {
    toast.push('error', '查看变更失败', err instanceof Error ? err.message : String(err))
  }
}

async function handleGitRestore(commitHash: string, shortHash: string) {
  if (!connectedGitNode.value || gitRestoringHash.value) return
  gitRestoringHash.value = commitHash
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/git/restore-canvas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...getGitTargetOpts(), commitHash }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      items?: CanvasShotItem[]
      settings?: {
        resolution?: string
        fps?: number
        subtitleLeadMs?: number
        subtitleGapMs?: number
        bgmUrl?: string
        masterVolume?: number
        bgmVolume?: number
        sfxVolume?: number
      }
      error?: string
    }
    if (!resp.ok || !Array.isArray(data.items)) {
      throw new Error(data.error || `回滚失败 (${resp.status})`)
    }
    items.value = data.items
    if (data.settings?.resolution) resolution.value = data.settings.resolution
    if (data.settings?.fps) fps.value = data.settings.fps
    if (typeof data.settings?.subtitleLeadMs === 'number') subtitleLeadMs.value = data.settings.subtitleLeadMs
    if (typeof data.settings?.subtitleGapMs === 'number') subtitleGapMs.value = data.settings.subtitleGapMs
    if (typeof data.settings?.bgmUrl === 'string') bgmUrl.value = data.settings.bgmUrl
    if (typeof data.settings?.masterVolume === 'number') masterVolume.value = data.settings.masterVolume
    if (typeof data.settings?.bgmVolume === 'number') bgmVolume.value = data.settings.bgmVolume
    if (typeof data.settings?.sfxVolume === 'number') sfxVolume.value = data.settings.sfxVolume
    toast.push('success', `已回滚到版本 ${shortHash}`, `已恢复 ${data.items.length} 个分镜`)
    gitModalOpen.value = false
  } catch (err) {
    toast.push('error', 'Git 回滚失败', err instanceof Error ? err.message : String(err))
  } finally {
    gitRestoringHash.value = null
  }
}

const textModelGroups = computed(() => models.groupedModelsFor('text'))
const textModel = computed({
  get: () => {
    const saved = String(props.data.widgets.textModel ?? '')
    if (saved) return saved
    return textModelGroups.value[0]?.models[0]?.id ?? ''
  },
  set: (v: string) => graph.updateWidget(props.id, 'textModel', v),
})

const parallelTools = computed({
  get: () => props.data.widgets.parallelTools === true,
  set: (v: boolean) => graph.updateWidget(props.id, 'parallelTools', v),
})

const resolution = computed({
  get: () => String(props.data.widgets.resolution ?? '1920x1080'),
  set: (v: string) => graph.updateWidget(props.id, 'resolution', v),
})

const parsedSize = computed(() => {
  const [w, h] = resolution.value.split('x').map(Number)
  return {
    width: Number.isFinite(w) && w >= 320 ? w : 1920,
    height: Number.isFinite(h) && h >= 240 ? h : 1080,
  }
})

const fps = computed({
  get: () => Number(props.data.widgets.fps ?? 30) || 30,
  set: (v: number) => graph.updateWidget(props.id, 'fps', v),
})

const subtitleLeadMs = computed({
  get: () => {
    const raw = props.data.widgets.subtitleLeadMs
    const n = raw === undefined || raw === null || raw === '' ? 0 : Number(raw)
    return Number.isFinite(n) && n >= 0 ? Math.min(5000, Math.round(n)) : 0
  },
  set: (v: number) => {
    const clamped = Number.isFinite(v) && v >= 0 ? Math.min(5000, Math.round(v)) : 0
    graph.updateWidget(props.id, 'subtitleLeadMs', clamped)
  },
})

const subtitleLeadSec = computed(() => Number((subtitleLeadMs.value / 1000).toFixed(3)))

const subtitleGapMs = computed({
  get: () => {
    const raw = props.data.widgets.subtitleGapMs
    const n = raw === undefined || raw === null || raw === '' ? 200 : Number(raw)
    return Number.isFinite(n) && n >= 0 ? Math.min(5000, Math.round(n)) : 200
  },
  set: (v: number) => {
    const clamped = Number.isFinite(v) && v >= 0 ? Math.min(5000, Math.round(v)) : 200
    graph.updateWidget(props.id, 'subtitleGapMs', clamped)
  },
})

const subtitleGapSec = computed(() => Number((subtitleGapMs.value / 1000).toFixed(3)))

const bgmUrl = computed({
  get: () => String(props.data.widgets.bgmUrl ?? '').trim(),
  set: (v: string) => graph.updateWidget(props.id, 'bgmUrl', v),
})

const masterVolume = computed({
  get: () => {
    const raw = props.data.widgets.masterVolume
    if (raw === undefined || raw === null || raw === '') return 1
    const n = Number(raw)
    return Number.isFinite(n) && n >= 0 ? Math.min(2, n) : 1
  },
  set: (v: number) => {
    const clamped = Math.max(0, Math.min(2, v))
    graph.updateWidget(props.id, 'masterVolume', clamped)
    if (playingAudioKey.value === '__bgm__' && previewAudioEl) {
      previewAudioEl.volume = Math.max(0, Math.min(1, bgmVolume.value * clamped * 1.5))
    }
  },
})

const bgmVolume = computed({
  get: () => {
    const raw = props.data.widgets.bgmVolume
    if (raw === undefined || raw === null || raw === '') return 0.22
    const n = Number(raw)
    return Number.isFinite(n) && n >= 0 ? Math.min(1, n) : 0.22
  },
  set: (v: number) => {
    const clamped = Math.max(0, Math.min(1, v))
    graph.updateWidget(props.id, 'bgmVolume', clamped)
    if (playingAudioKey.value === '__bgm__' && previewAudioEl) {
      previewAudioEl.volume = Math.max(0, Math.min(1, clamped * masterVolume.value * 1.5))
    }
  },
})

const sfxVolume = computed({
  get: () => {
    const raw = props.data.widgets.sfxVolume
    if (raw === undefined || raw === null || raw === '') return 0.6
    const n = Number(raw)
    return Number.isFinite(n) && n >= 0 ? Math.min(1, n) : 0.6
  },
  set: (v: number) => graph.updateWidget(props.id, 'sfxVolume', Math.max(0, Math.min(1, v))),
})

const uploadingBgm = ref(false)
const generatingSfx = ref(false)
const bgmFileInputRef = ref<HTMLInputElement | null>(null)
const sfxFileInputRef = ref<HTMLInputElement | null>(null)
const pendingSfxRowIdx = ref<number | null>(null)
const shotMediaInputRef = ref<HTMLInputElement | null>(null)
const pendingShotMedia = ref<{ idx: number; kind: 'image' | 'video' } | null>(null)
const uploadingShotMediaIdx = ref<number | null>(null)

async function handleGenerateShotSfx(idx: number, preset: string) {
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/motion-canvas/synth-sfx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset }),
    })
    const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string }
    if (!resp.ok || !data.url) throw new Error(data.error || `生成音效失败 (${resp.status})`)
    updateRow(idx, { sfx: data.url, sfxVolume: items.value[idx]?.sfxVolume ?? 0.65 })
    return true
  } catch (err) {
    toast.push('error', `分镜 #${idx + 1} 音效生成失败`, err instanceof Error ? err.message : String(err))
    return false
  }
}

async function handleAutoGenerateAllSfx() {
  if (generatingSfx.value || items.value.length === 0) return
  generatingSfx.value = true
  try {
    // 仅生成一次预设复用，速度极快（开场 chime、动画分镜交替 whoosh/pop、结尾 success）
    const presets = ['chime', 'whoosh', 'pop', 'success'] as const
    const urlMap: Record<string, string> = {}
    for (const p of presets) {
      const resp = await fetch(`${settings.normalizedUrl}/api/motion-canvas/synth-sfx`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preset: p }),
      })
      const data = (await resp.json().catch(() => ({}))) as { url?: string }
      if (resp.ok && data.url) urlMap[p] = data.url
    }
    const lastIdx = items.value.length - 1
    let count = 0
    items.value = items.value.map((row, idx) => {
      if (row.sfx) return row
      let chosen = ''
      if (idx === 0) chosen = urlMap.chime || ''
      else if (idx === lastIdx) chosen = urlMap.success || ''
      else if (row.animated !== false) chosen = (idx % 2 === 1 ? urlMap.whoosh : urlMap.pop) || ''
      if (!chosen) return row
      count += 1
      return { ...row, sfx: chosen, sfxVolume: 0.6 }
    })
    toast.push('success', count > 0 ? `已为 ${count} 个分镜自动生成音效` : '所有关键分镜已有音效')
  } catch (err) {
    toast.push('error', '生成音效失败', err instanceof Error ? err.message : String(err))
  } finally {
    generatingSfx.value = false
  }
}

async function uploadLocalAudio(file: File): Promise<string> {
  const resp = await fetch(
    `${settings.normalizedUrl}/api/media/upload?name=${encodeURIComponent(file.name)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'audio/mpeg' },
      body: file,
    },
  )
  const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string }
  if (!resp.ok || !data.url) {
    throw new Error(data.error || `上传音频失败 (${resp.status})`)
  }
  return data.url
}

async function onBgmFilePicked(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  uploadingBgm.value = true
  try {
    bgmUrl.value = await uploadLocalAudio(file)
    toast.push('success', '背景音乐已上传')
  } catch (err) {
    toast.push('error', '上传背景音乐失败', err instanceof Error ? err.message : String(err))
  } finally {
    uploadingBgm.value = false
  }
}

function triggerSfxUpload(idx: number) {
  pendingSfxRowIdx.value = idx
  sfxFileInputRef.value?.click()
}

function triggerShotMediaUpload(idx: number, kind: 'image' | 'video') {
  pendingShotMedia.value = { idx, kind }
  if (shotMediaInputRef.value) {
    shotMediaInputRef.value.accept = kind === 'video' ? 'video/*' : 'image/*'
    shotMediaInputRef.value.click()
  }
}

async function onShotMediaPicked(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  const pending = pendingShotMedia.value
  input.value = ''
  pendingShotMedia.value = null
  if (!file || !pending) return
  uploadingShotMediaIdx.value = pending.idx
  try {
    const resp = await fetch(
      `${settings.normalizedUrl}/api/media/upload?name=${encodeURIComponent(file.name)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': file.type || (pending.kind === 'video' ? 'video/mp4' : 'image/png') },
        body: file,
      },
    )
    const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string }
    if (!resp.ok || !data.url) {
      throw new Error(data.error || `上传素材失败 (${resp.status})`)
    }
    updateRow(pending.idx, {
      shotType: pending.kind,
      mediaUrl: data.url,
    })
    toast.push('success', pending.kind === 'video' ? '分镜视频已上传' : '分镜图片已上传')
  } catch (err) {
    toast.push('error', '上传分镜素材失败', err instanceof Error ? err.message : String(err))
  } finally {
    uploadingShotMediaIdx.value = null
  }
}

function resolveShotEffectiveCode(row: CanvasShotItem): string {
  const t = row.shotType ?? 'canvas'
  if (t === 'canvas') return row.code
  return buildEffectiveShotCode(
    row,
    parsedSize.value.width,
    parsedSize.value.height,
    resolveShotDurationSec(row, subtitleGapSec.value, subtitleLeadSec.value) || 4,
  )
}

function handleShotTypeChange(idx: number, nextType: CanvasShotType) {
  const row = items.value[idx]
  if (!row) return
  const patch: Partial<CanvasShotItem> = { shotType: nextType }
  if (nextType === 'image') {
    patch.imageEffect = row.imageEffect ?? 'none'
    patch.animated = patch.imageEffect !== 'none'
  } else if (nextType === 'video') {
    patch.animated = true
  } else if (nextType === 'canvas' && !row.code.trim()) {
    // 保留空代码占位，等待 AI 生成或手动编辑
  }
  updateRow(idx, patch)
}

async function onSfxFilePicked(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  const idx = pendingSfxRowIdx.value
  input.value = ''
  pendingSfxRowIdx.value = null
  if (!file || idx === null) return
  try {
    const url = await uploadLocalAudio(file)
    updateRow(idx, { sfx: url, sfxVolume: items.value[idx]?.sfxVolume ?? 0.7 })
    toast.push('success', `分镜 #${idx + 1} 音效已上传`)
  } catch (err) {
    toast.push('error', '上传音效失败', err instanceof Error ? err.message : String(err))
  }
}

function parseRawItems(raw: unknown): CanvasShotItem[] {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        return parsed
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((x, idx) => {
            const rawAttrs =
              x.attrs && typeof x.attrs === 'object' && !Array.isArray(x.attrs)
                ? Object.fromEntries(
                    Object.entries(x.attrs as Record<string, unknown>)
                      .filter(([k]) => k.trim())
                      .map(([k, v]) => [k.trim(), v == null ? '' : String(v)]),
                  )
                : undefined
            // 兼容旧数据：若 subtitle 为空且 attrs 里有「字幕」，自动迁移到独立 subtitle 列
            const migratedSub =
              typeof x.subtitle === 'string'
                ? x.subtitle
                : (rawAttrs?.['字幕'] ?? rawAttrs?.subtitle ?? '')
            if (rawAttrs && ('字幕' in rawAttrs || 'subtitle' in rawAttrs)) {
              delete rawAttrs['字幕']
              delete rawAttrs.subtitle
            }
            const rawShotType = String(x.shotType ?? '').trim()
            const shotType: CanvasShotType | undefined =
              rawShotType === 'image' || rawShotType === 'video' || rawShotType === 'canvas'
                ? rawShotType
                : undefined
            const rawImgEff = String(x.imageEffect ?? '').trim()
            const imageEffect: CanvasImageEffect | undefined =
              rawImgEff === 'none' ||
              rawImgEff === 'zoom-in' ||
              rawImgEff === 'zoom-out' ||
              rawImgEff === 'pan-left' ||
              rawImgEff === 'pan-right'
                ? rawImgEff
                : undefined
            return {
              id: String(x.id ?? `mc-${idx + 1}`),
              name: String(x.name ?? `分镜 ${idx + 1}`),
              ...(shotType ? { shotType } : {}),
              ...(typeof x.mediaUrl === 'string' && x.mediaUrl.trim() ? { mediaUrl: x.mediaUrl.trim() } : {}),
              ...(imageEffect ? { imageEffect } : {}),
              ...(x.keepAudio === true ? { keepAudio: true } : {}),
              ...(typeof x.trimStartSec === 'number' && Number.isFinite(x.trimStartSec) && x.trimStartSec > 0
                ? { trimStartSec: x.trimStartSec }
                : {}),
              ...(typeof x.trimEndSec === 'number' && Number.isFinite(x.trimEndSec) && x.trimEndSec > 0
                ? { trimEndSec: x.trimEndSec }
                : {}),
              ...(typeof x.htmlCode === 'string' && x.htmlCode.trim() ? { htmlCode: x.htmlCode } : {}),
              subtitle: migratedSub,
              desc: String(x.desc ?? ''),
              attrs: rawAttrs && Object.keys(rawAttrs).length > 0 ? rawAttrs : undefined,
              animated: x.animated === false ? false : true,
              durationSec:
                typeof x.durationSec === 'number' && Number.isFinite(x.durationSec) && x.durationSec > 0
                  ? x.durationSec
                  : undefined,
              audio: typeof x.audio === 'string' && x.audio.trim() ? x.audio.trim() : undefined,
              lineAudios: Array.isArray(x.lineAudios)
                ? (x.lineAudios as unknown[])
                    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
                    .map((a) => ({
                      text: String(a.text ?? ''),
                      url: String(a.url ?? '').trim(),
                      durationSec:
                        typeof a.durationSec === 'number' && Number.isFinite(a.durationSec) && a.durationSec > 0
                          ? a.durationSec
                          : undefined,
                    }))
                    .filter((a) => a.url.length > 0)
                : undefined,
              cues: Array.isArray(x.cues)
                ? (x.cues as unknown[])
                    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
                    .map((c, ci): CanvasSubtitleCue => ({
                      id: String(c.id ?? `s${ci + 1}`),
                      text: String(c.text ?? ''),
                      audioUrl: typeof c.audioUrl === 'string' && c.audioUrl.trim() ? c.audioUrl.trim() : undefined,
                      durationSec:
                        typeof c.durationSec === 'number' && Number.isFinite(c.durationSec) && c.durationSec > 0
                          ? c.durationSec
                          : undefined,
                      gapAfterSec:
                        typeof c.gapAfterSec === 'number' && Number.isFinite(c.gapAfterSec) && c.gapAfterSec > 0
                          ? c.gapAfterSec
                          : undefined,
                    }))
                : undefined,
              triggers: Array.isArray(x.triggers)
                ? (x.triggers as unknown[])
                    .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
                    .map((t, ti): CanvasAnimTrigger => ({
                      id: String(t.id ?? `t${ti + 1}`),
                      label: typeof t.label === 'string' ? t.label : undefined,
                      type: t.type === 'start' || t.type === 'after_prev' ? t.type : 'subtitle',
                      cueId: typeof t.cueId === 'string' ? t.cueId : undefined,
                      offsetSec:
                        typeof t.offsetSec === 'number' && Number.isFinite(t.offsetSec) ? t.offsetSec : undefined,
                      sfx: typeof t.sfx === 'string' && t.sfx.trim() ? t.sfx.trim() : undefined,
                      sfxVolume:
                        typeof t.sfxVolume === 'number' && Number.isFinite(t.sfxVolume)
                          ? Math.max(0, Math.min(1, t.sfxVolume))
                          : undefined,
                    }))
                : undefined,
              sfx: typeof x.sfx === 'string' && x.sfx.trim() ? x.sfx.trim() : undefined,
              sfxVolume:
                typeof x.sfxVolume === 'number' && Number.isFinite(x.sfxVolume)
                  ? Math.max(0, Math.min(1, x.sfxVolume))
                  : undefined,
              code: String(x.code ?? ''),
              lockCode: x.lockCode === true,
              lockAudio: x.lockAudio === true,
            }
          })
      }
    } catch {
      /* fallback */
    }
  }
  return []
}

// 本地缓存已解析的分镜数组，避免每次打字反复 JSON.stringify + JSON.parse 整份 270KB+ 分镜数据
const localItems = shallowRef<CanvasShotItem[]>(parseRawItems(props.data.widgets.items))
let lastWrittenItemsJson = String(props.data.widgets.items ?? '')
let itemsSyncTimer: ReturnType<typeof setTimeout> | null = null

function flushItemsToWidget() {
  if (itemsSyncTimer) {
    clearTimeout(itemsSyncTimer)
    itemsSyncTimer = null
  }
  const serialized = JSON.stringify(localItems.value)
  if (serialized === lastWrittenItemsJson) return
  lastWrittenItemsJson = serialized
  graph.updateWidget(props.id, 'items', serialized)
}

watch(
  () => props.data.widgets.items,
  (raw) => {
    const str = String(raw ?? '')
    if (str === lastWrittenItemsJson) return
    lastWrittenItemsJson = str
    localItems.value = parseRawItems(raw)
  },
)

onBeforeUnmount(() => {
  if (itemsSyncTimer) flushItemsToWidget()
  stopInlineAudio()
})

const items = computed<CanvasShotItem[]>({
  get: () => localItems.value,
  set: (next: CanvasShotItem[]) => {
    localItems.value = next
    if (itemsSyncTimer) clearTimeout(itemsSyncTimer)
    itemsSyncTimer = setTimeout(flushItemsToWidget, 250)
  },
})

const allCodeLocked = computed(
  () => items.value.length > 0 && items.value.every((it) => it.lockCode === true),
)
const allAudioLocked = computed(
  () => items.value.length > 0 && items.value.every((it) => it.lockAudio === true),
)

function toggleAllCodeLock() {
  const target = !allCodeLocked.value
  items.value = items.value.map((it) => ({ ...it, lockCode: target }))
}

function toggleAllAudioLock() {
  const target = !allAudioLocked.value
  items.value = items.value.map((it) => ({ ...it, lockAudio: target }))
}

function updateRow(idx: number, patch: Partial<CanvasShotItem>) {
  items.value = items.value.map((it, i) => (i === idx ? { ...it, ...patch } : it))
}

function syncSubtitleCollections(row: CanvasShotItem, rawSubtitle: string): Partial<CanvasShotItem> {
  const lines = rawSubtitle
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) {
    return { subtitle: rawSubtitle, cues: undefined, lineAudios: undefined, audio: undefined }
  }
  const poolCues = [...(row.cues ?? [])]
  const poolAudios = [...(row.lineAudios ?? [])]
  const nextCues: CanvasSubtitleCue[] = []
  const nextLineAudios: CanvasLineAudio[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const ci = poolCues.findIndex((c) => (c.text ?? '').trim() === line)
    const matchedCue = ci >= 0 ? poolCues.splice(ci, 1)[0] : undefined
    const ai = poolAudios.findIndex((a) => (a.text ?? '').trim() === line)
    const matchedAud = ai >= 0 ? poolAudios.splice(ai, 1)[0] : undefined
    const audioUrl = matchedCue?.audioUrl || matchedAud?.url || undefined
    const dur = matchedCue?.durationSec ?? matchedAud?.durationSec
    nextCues.push({
      id: matchedCue?.id || `s${i + 1}`,
      text: line,
      ...(audioUrl ? { audioUrl } : {}),
      ...(dur ? { durationSec: dur } : {}),
      ...(matchedCue?.gapAfterSec !== undefined ? { gapAfterSec: matchedCue.gapAfterSec } : {}),
    })
    if (audioUrl) {
      nextLineAudios.push({ text: line, url: audioUrl, ...(dur ? { durationSec: dur } : {}) })
    }
  }
  return {
    subtitle: rawSubtitle,
    cues: row.cues ? nextCues : undefined,
    lineAudios: nextLineAudios.length > 0 ? nextLineAudios : undefined,
    audio: nextLineAudios.length === 1 ? nextLineAudios[0].url : undefined,
  }
}

function updateRowSubtitle(idx: number, rawSubtitle: string) {
  const row = items.value[idx]
  if (!row) return
  updateRow(idx, syncSubtitleCollections(row, rawSubtitle))
}

const audioLoadingId = ref<string | null>(null)
const batchGeneratingAudio = ref(false)
const playingAudioKey = ref<string | null>(null)
let previewAudioEl: HTMLAudioElement | null = null

function toggleInlineAudio(key: string, rawUrl: string, volume = 1) {
  const src = resolveMediaHref(rawUrl)
  if (!src) return
  if (playingAudioKey.value === key && previewAudioEl) {
    previewAudioEl.pause()
    playingAudioKey.value = null
    return
  }
  if (previewAudioEl) {
    try {
      previewAudioEl.pause()
    } catch {
      /* ignore */
    }
  }
  const el = new Audio(src)
  el.volume = Math.max(0, Math.min(1, volume))
  previewAudioEl = el
  playingAudioKey.value = key
  el.onended = () => {
    if (playingAudioKey.value === key) playingAudioKey.value = null
  }
  el.onerror = () => {
    if (playingAudioKey.value === key) playingAudioKey.value = null
  }
  void el.play().catch(() => {
    if (playingAudioKey.value === key) playingAudioKey.value = null
  })
}

function probeAudioDurationSec(url: string): Promise<number | undefined> {
  return new Promise((resolve) => {
    const href = resolveMediaHref(url)
    if (!href) {
      resolve(undefined)
      return
    }
    const el = new Audio()
    const timer = setTimeout(() => {
      cleanup()
      resolve(undefined)
    }, 4000)
    const cleanup = () => {
      clearTimeout(timer)
      el.onloadedmetadata = null
      el.onerror = null
    }
    el.onloadedmetadata = () => {
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? Number(el.duration.toFixed(2)) : undefined
      cleanup()
      resolve(dur)
    }
    el.onerror = () => {
      cleanup()
      resolve(undefined)
    }
    el.src = href
  })
}

function findBoundAudioToolStep() {
  const tools = extractBoundToolsForNode(graph.nodes, graph.edges, props.id)
  const found = tools.find((t) => (t.toolKind === 'audio-tts' || t.nodeKind === 'text-to-audio') && t.step)
  return found?.step ?? null
}

async function synthesizeSingleLineAudio(
  boundToolStep: NonNullable<ReturnType<typeof findBoundAudioToolStep>>,
  lineText: string,
  tag: string,
): Promise<string> {
  const textInputId = '__csb_subtitle__'
  const res = await submitPlan(settings.normalizedUrl, {
    version: 1,
    name: `canvas-storyboard-audio-${tag}`,
    steps: [
      {
        id: textInputId,
        type: 'text-input',
        title: '分镜字幕',
        executor: 'auto',
        params: { text: lineText },
        inputs: {},
      },
      {
        ...boundToolStep,
        inputs: {
          ...boundToolStep.inputs,
          text: [textInputId, 'TEXT'],
        },
      },
    ],
  })

  return new Promise<string>((resolve, reject) => {
    let latestAudio = ''
    const stop = subscribeRunEvents(
      settings.normalizedUrl,
      res.taskId,
      (ev) => {
        if (ev.nodeId === boundToolStep.id && ev.outputs) {
          const url = ev.outputs.AUDIO || Object.values(ev.outputs)[0]
          if (url) latestAudio = url
        }
        if (ev.type === 'done') {
          stop()
          resolve(latestAudio)
        } else if (ev.type === 'error' || ev.type === 'cancelled') {
          stop()
          reject(new Error(ev.message || '语音生成失败'))
        }
      },
      () => {
        stop()
        resolve(latestAudio)
      },
    )
  })
}

async function runAudioToolForShot(idx: number, silentSuccess = false): Promise<boolean> {
  const row = items.value[idx]
  if (!row) return false
  if (row.lockAudio) {
    if (!silentSuccess) toast.push('warning', `分镜 #${idx + 1} 语音已锁定`, '请先解锁再生成语音')
    return false
  }
  const subLines = (row.subtitle ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (subLines.length === 0) {
    if (!silentSuccess) toast.push('warning', `分镜 #${idx + 1} 缺少字幕`, '请先填写本分镜字幕后再生成语音')
    return false
  }
  const boundToolStep = findBoundAudioToolStep()
  if (!boundToolStep) {
    toast.push(
      'warning',
      '请先注入语音工具',
      '将「生成语音」节点顶部的「语音工具」连入分镜顶部的「工具」口后再生成语音',
    )
    return false
  }

  audioLoadingId.value = row.id
  try {
    // 严格按字幕行逐条生成：一行一个独立语音文件
    const generated: CanvasLineAudio[] = []
    let totalDur = 0
    for (let li = 0; li < subLines.length; li += 1) {
      const lineText = subLines[li]
      const audioUrl = await synthesizeSingleLineAudio(
        boundToolStep,
        lineText,
        `${row.name || idx + 1}-L${li + 1}`,
      )
      if (!audioUrl) continue
      const realDur = await probeAudioDurationSec(audioUrl)
      const entry: CanvasLineAudio = {
        text: lineText,
        url: audioUrl,
        ...(realDur ? { durationSec: realDur } : {}),
      }
      generated.push(entry)
      if (realDur) totalDur += realDur
    }

    if (generated.length === 0) {
      if (!silentSuccess) toast.push('warning', `分镜 #${idx + 1} 未返回语音`)
      return false
    }

    const syncedCues: CanvasSubtitleCue[] = generated.map((g, gi) => ({
      id: row.cues?.[gi]?.id || `s${gi + 1}`,
      text: g.text,
      audioUrl: g.url,
      durationSec: g.durationSec,
      ...(row.cues?.[gi]?.gapAfterSec ? { gapAfterSec: row.cues[gi].gapAfterSec } : {}),
    }))
    const gapsTotal = syncedCues.reduce(
      (sum, c) => sum + subtitleLeadSec.value + (c.gapAfterSec ?? subtitleGapSec.value),
      0,
    )
    const syncedDur = totalDur > 0 ? Number((totalDur + gapsTotal).toFixed(2)) : undefined
    updateRow(idx, {
      lineAudios: generated,
      cues: syncedCues,
      audio: generated.length === 1 ? generated[0].url : undefined,
      ...(syncedDur ? { durationSec: syncedDur } : {}),
    })
    if (!silentSuccess) {
      toast.push(
        'success',
        `分镜 #${idx + 1} 已生成 ${generated.length} 条逐行语音`,
        syncedDur ? `总时长已同步为 ${syncedDur}s` : undefined,
      )
    }
    return true
  } catch (err) {
    toast.push('error', `分镜 #${idx + 1} 语音生成失败`, err instanceof Error ? err.message : String(err))
    return false
  } finally {
    if (audioLoadingId.value === row.id) audioLoadingId.value = null
  }
}

async function generateShotAudio(idx: number) {
  if (audioLoadingId.value || batchGeneratingAudio.value) return
  await runAudioToolForShot(idx, false)
}

async function generateAllAudio() {
  if (batchGeneratingAudio.value || audioLoadingId.value || items.value.length === 0) return
  if (!findBoundAudioToolStep()) {
    toast.push(
      'warning',
      '请先注入语音工具',
      '将「生成语音」节点顶部的「语音工具」连入分镜顶部的「工具」口后再生成语音',
    )
    return
  }
  batchGeneratingAudio.value = true
  let okCount = 0
  try {
    for (let i = 0; i < items.value.length; i += 1) {
      const row = items.value[i]
      if (!row || row.lockAudio || !(row.subtitle ?? '').trim()) continue
      const ok = await runAudioToolForShot(i, true)
      if (ok) okCount += 1
    }
    if (okCount > 0) {
      toast.push('success', `已生成 ${okCount} 条分镜语音`)
    } else {
      toast.push('warning', '没有可生成语音的分镜', '请先填写字幕或解锁语音')
    }
  } finally {
    batchGeneratingAudio.value = false
  }
}

function resolveHandleText(handleId: string): string {
  const edges = graph.edges.filter((e) => e.target === props.id && e.targetHandle === handleId)
  if (edges.length === 0) return ''
  const parts: string[] = []
  for (const edge of edges) {
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    if (src.data.kind === 'prompt-template') {
      const rendered = renderPromptTemplateLive(src, graph.nodes, graph.edges)
      if (rendered) parts.push(rendered)
      continue
    }
    const cached = collectCachedOutputs(src)
    const direct = edge.sourceHandle ? String(cached[edge.sourceHandle] ?? '').trim() : ''
    const fallback = String(
      cached.TEXT ??
        cached.SRT ??
        cached.OUT ??
        src.data.previewText ??
        src.data.widgets?.text ??
        src.data.widgets?.template ??
        '',
    ).trim()
    const val = direct || fallback
    if (val) parts.push(val)
  }
  return parts.join('\n\n')
}

function buildCanvasChatExtra() {
  return {
    canvasStoryboard: {
      items: items.value,
      width: parsedSize.value.width,
      height: parsedSize.value.height,
      fps: fps.value,
      bgmUrl: bgmUrl.value || undefined,
      masterVolume: masterVolume.value,
      bgmVolume: bgmVolume.value,
      script: resolveHandleText('script'),
      prompt: resolveHandleText('prompt'),
    },
  }
}

// 播放器弹窗状态
const playerOpen = ref(false)
const playerMode = ref<'single' | 'all'>('single')
const playerActiveIndex = ref(0)
const playerInitialShowCode = ref(false)

function stopInlineAudio() {
  if (previewAudioEl) {
    try {
      previewAudioEl.pause()
    } catch {
      /* ignore */
    }
    previewAudioEl = null
  }
  playingAudioKey.value = null
}

function openSinglePreview(idx: number, withCode = false) {
  stopInlineAudio()
  playerMode.value = 'single'
  playerActiveIndex.value = idx
  playerInitialShowCode.value = withCode
  playerOpen.value = true
}

function openAllPreview() {
  if (items.value.length === 0) {
    toast.push('warning', '请先添加至少一个分镜')
    return
  }
  stopInlineAudio()
  playerMode.value = 'all'
  playerInitialShowCode.value = false
  playerOpen.value = true
}

function handleSaveShot(payload: {
  id: string
  name: string
  subtitle: string
  desc: string
  code: string
}) {
  items.value = items.value.map((it) =>
    it.id === payload.id
      ? {
          ...it,
          name: payload.name,
          subtitle: payload.subtitle,
          desc: payload.desc,
          ...(it.shotType === 'html' ? { htmlCode: payload.code } : { code: payload.code }),
        }
      : it,
  )
  toast.push('success', `已保存分镜「${payload.name}」`)
}

function addShot() {
  const nextNum = items.value.length + 1
  const newShot: CanvasShotItem = {
    id: `mc-${Date.now().toString(36)}`,
    name: `分镜 ${nextNum}`,
    subtitle: '',
    desc: '',
    animated: true,
    code: `import { makeScene2D, Txt } from '@motion-canvas/2d';
import { createRef, easeOutCubic, waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  const txt = createRef<Txt>();
  view.add(<Txt ref={txt} text="分镜 ${nextNum}" fontSize={72} fontWeight={700} fill="#f8fafc" opacity={0} />);
  yield* txt().opacity(1, 0.5, easeOutCubic);
  yield* waitFor(1.2);
});`,
  }
  items.value = [...items.value, newShot]
}

function removeShot(idx: number) {
  const next = [...items.value]
  next.splice(idx, 1)
  items.value = next
}

function moveShot(idx: number, delta: -1 | 1) {
  const target = idx + delta
  if (target < 0 || target >= items.value.length) return
  const next = [...items.value]
  const [moved] = next.splice(idx, 1)
  next.splice(target, 0, moved)
  items.value = next
}

// 合成 HTML / 合成视频
const bundlingHtml = ref(false)
const renderingVideo = ref(false)
const renderProgressPct = ref(0)
const renderProgressMsg = ref('')

const htmlOutputUrl = computed(() =>
  String(props.data.widgets.htmlUrl || props.data.outputs?.HTML || '').trim(),
)
const videoOutputUrl = computed(() =>
  String(props.data.widgets.videoUrl || props.data.outputs?.VIDEO || '').trim(),
)

// 监控分镜内容与合成参数变化：一旦发生修改（手动编辑 / AI 改镜 / Git 回滚 / 音频与参数调整），
// 自动失效旧版 HTML 与视频缓存，避免打开或传递给下游的仍是旧版产物
const contentSignature = computed(() =>
  JSON.stringify([
    props.data.widgets.items ?? '',
    props.data.widgets.resolution ?? '',
    props.data.widgets.fps ?? '',
    props.data.widgets.subtitleLeadMs ?? '',
    props.data.widgets.subtitleGapMs ?? '',
    props.data.widgets.bgmUrl ?? '',
    props.data.widgets.masterVolume ?? '',
    props.data.widgets.bgmVolume ?? '',
    props.data.widgets.sfxVolume ?? '',
  ]),
)

watch(contentSignature, (next, prev) => {
  if (prev === undefined || next === prev) return
  const oldHtml = String(props.data.widgets.htmlUrl ?? props.data.outputs?.HTML ?? '').trim()
  const oldVideo = String(props.data.widgets.videoUrl ?? props.data.outputs?.VIDEO ?? '').trim()
  if (!oldHtml && !oldVideo && !props.data.outputs?.HTML && !props.data.outputs?.VIDEO) return

  if (String(props.data.widgets.htmlUrl ?? '').trim()) {
    graph.updateWidget(props.id, 'htmlUrl', '')
  }
  if (String(props.data.widgets.videoUrl ?? '').trim()) {
    graph.updateWidget(props.id, 'videoUrl', '')
  }
  const curNode = graph.nodes.find((x) => x.id === props.id)
  if (curNode?.data.outputs) {
    const nextOutputs = { ...curNode.data.outputs }
    delete nextOutputs.HTML
    delete nextOutputs.VIDEO
    curNode.data.outputs = Object.keys(nextOutputs).length > 0 ? nextOutputs : undefined
  }
  if (curNode && curNode.data.preview && (curNode.data.preview === oldHtml || curNode.data.preview === oldVideo)) {
    curNode.data.preview = undefined
  }
  projects.syncActive(graph.toJSON())
})

function publishCanvasOutput(kind: 'HTML' | 'VIDEO', url: string) {
  const widgetKey = kind === 'HTML' ? 'htmlUrl' : 'videoUrl'
  graph.updateWidget(props.id, widgetKey, url)
  const curNode = graph.nodes.find((x) => x.id === props.id)
  if (curNode) {
    curNode.data.outputs = { ...(curNode.data.outputs ?? {}), [kind]: url }
    curNode.data.state = 'done'
  }
  // 同步推送给直接连在 HTML / VIDEO 端口上的下游预览节点，避免仍展示旧版缓存
  for (const edge of graph.edges) {
    if (edge.source !== props.id || edge.sourceHandle !== kind) continue
    const target = graph.nodes.find((n) => n.id === edge.target)
    if (!target || target.data.locked === true) continue
    if (target.data.kind === 'preview') {
      target.data.outputs = { ...(target.data.outputs ?? {}), [kind]: url, OUT: url }
      target.data.state = 'done'
    }
  }
  projects.syncActive(graph.toJSON())
}

function resolveMediaHref(raw: string): string {
  if (!raw) return ''
  return raw.startsWith('/api/') ? `${settings.normalizedUrl}${raw}` : raw
}

async function downloadMediaFile(rawUrl: string, ext: 'html' | 'mp4') {
  const href = resolveMediaHref(rawUrl)
  if (!href) return
  try {
    const resp = await fetch(href)
    if (!resp.ok) throw new Error(`下载失败 (${resp.status})`)
    const blob = await resp.blob()
    const baseName = (props.data.title || '分镜-canvas').replace(/[\\/:*?"<>|]/g, '_')
    const objUrl = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = objUrl
    a.download = `${baseName}.${ext}`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(objUrl), 1000)
  } catch (err) {
    toast.push('error', '下载文件失败', err instanceof Error ? err.message : String(err))
  }
}

function buildHtmlVideoBundlePayload() {
  return {
    apiBaseUrl: settings.normalizedUrl,
    title: props.data.title || 'Motion Canvas 分镜视频',
    width: parsedSize.value.width,
    height: parsedSize.value.height,
    fps: fps.value,
    subtitleLeadMs: subtitleLeadMs.value,
    subtitleGapMs: subtitleGapMs.value,
    bgmUrl: bgmUrl.value || undefined,
    masterVolume: masterVolume.value,
    bgmVolume: bgmVolume.value,
    sfxVolume: sfxVolume.value,
    scenes: items.value.map((s) => ({
      id: s.id,
      name: s.name,
      shotType: s.shotType,
      mediaUrl: s.mediaUrl,
      imageEffect: s.imageEffect,
      keepAudio: s.keepAudio,
      trimStartSec: s.trimStartSec,
      trimEndSec: s.trimEndSec,
      htmlCode: s.htmlCode,
      subtitle: s.subtitle,
      cues: s.cues,
      triggers: s.triggers,
      code: resolveShotEffectiveCode(s),
      animated: s.shotType === 'image' ? (s.imageEffect ?? 'none') !== 'none' : s.animated,
      durationSec: resolveShotDurationSec(s, subtitleGapSec.value, subtitleLeadSec.value),
      audio: s.audio,
      lineAudios: s.lineAudios,
      sfx: s.sfx,
      sfxVolume: s.sfxVolume,
    })),
  }
}

async function handleBundleHtml() {
  if (bundlingHtml.value || items.value.length === 0) return
  bundlingHtml.value = true
  try {
    const data = await bundleMotionCanvasHtmlVideo(buildHtmlVideoBundlePayload())
    publishCanvasOutput('HTML', data.url)
    toast.push('success', 'HTML 视频打包完成', `已打包 ${data.sceneCount} 个分镜（含同步配音/BGM/音效）`)
  } catch (err) {
    toast.push('error', '打包 HTML 视频失败', err instanceof Error ? err.message : String(err))
  } finally {
    bundlingHtml.value = false
  }
}

async function handleRenderVideo() {
  if (renderingVideo.value || items.value.length === 0) return
  renderingVideo.value = true
  renderProgressPct.value = 0
  const existingHtml = htmlOutputUrl.value
  renderProgressMsg.value = existingHtml ? '通过已打包的 HTML 视频准备显卡渲染…' : '前置步骤：打包独立 HTML 视频…'
  try {
    const res = await renderHtmlVideoToMp4({
      ...buildHtmlVideoBundlePayload(),
      existingHtmlUrl: existingHtml || undefined,
      onHtmlBundled: (htmlUrl) => {
        // 仅当之前没有 HTML 时才写入前置打包出来的 HTML；已有 HTML 时导出视频不刷新 HTML
        if (!existingHtml) {
          publishCanvasOutput('HTML', htmlUrl)
        }
      },
      onProgress: (pct, msg) => {
        renderProgressPct.value = pct
        renderProgressMsg.value = msg
      },
    })
    publishCanvasOutput('VIDEO', res.url)
    toast.push('success', '视频合成完成', `${res.durationSec}s · ${res.frameCount} 帧`)
  } catch (err) {
    console.error('[CanvasStoryboard] handleRenderVideo failed:', err)
    toast.push('error', '合成视频失败', err instanceof Error ? err.message : String(err))
  } finally {
    renderingVideo.value = false
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <!-- 头部右上角：已连入工具列表（与视频-图片分镜一致） -->
    <template #header-actions>
      <ReactToolList
        :tools="connectedTools"
        :tool-badge-class="toolBadgeClass"
        :get-tool-note="getToolNote"
        :set-tool-note="setToolNote"
        :is-tool-read-only="isToolReadOnly"
        :set-tool-read-only="setToolReadOnly"
        :can-create-task="canCreateTask"
        :set-can-create-task="setCanCreateTask"
        :get-task-exclude-input-fields="getTaskExcludeInputFields"
        :set-task-exclude-input-fields="setTaskExcludeInputFields"
        :can-manage-json="canManageJson"
        :set-can-manage-json="setCanManageJson"
        empty-text="暂未连入工具"
      />
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 顶部区域：左侧为画布与合成设置，右侧为智能体对话框（与视频-图片分镜一致） -->
        <div class="grid shrink-0 grid-cols-[204px_minmax(0,1fr)] gap-2">
          <!-- 左侧：分镜设置项 -->
          <div class="nodrag nopan flex flex-col gap-2 rounded-lg bg-[var(--overlay-faint)] p-2" @mousedown.stop>
            <!-- 分镜模型 + 并发开关 -->
            <div>
              <div class="mb-0.5 flex items-center justify-between text-[9px] text-ui-500">
                <span>分镜模型</span>
                <label
                  class="flex cursor-pointer items-center gap-1 text-[9px] text-ui-300"
                  title="开启后允许同轮并发调用多个工具并启用并发子任务；关闭则严格串行执行"
                >
                  <span>并发</span>
                  <a-switch v-model:checked="parallelTools" size="small" />
                </label>
              </div>
              <select
                v-model="textModel"
                class="field h-[24px] w-full px-1.5 text-[10px] text-ui-300"
                title="用于对话拆解与编写 Motion Canvas 分镜的模型"
              >
                <option value="">不自动生成（手动编辑）</option>
                <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
                  <option v-for="m in group.models" :key="m.id" :value="m.id">
                    {{ m.name || m.id }}
                  </option>
                </optgroup>
              </select>
            </div>

            <!-- 分辨率 + 帧率 -->
            <div class="grid grid-cols-[minmax(0,1fr)_64px] gap-1">
              <div>
                <div class="mb-0.5 text-[9px] text-ui-500">分辨率</div>
                <select v-model="resolution" class="field h-[24px] w-full px-1 text-[9.5px] text-ui-200">
                  <option value="1920x1080">16:9 1080p</option>
                  <option value="1080x1920">9:16 竖屏</option>
                  <option value="1080x1440">3:4 竖屏</option>
                  <option value="1080x1080">1:1 方形</option>
                  <option value="1280x720">16:9 720p</option>
                </select>
              </div>
              <div>
                <div class="mb-0.5 text-[9px] text-ui-500">帧率</div>
                <select
                  :value="fps"
                  class="field h-[24px] w-full px-1 text-[9.5px] text-ui-200"
                  @change="fps = Number(($event.target as HTMLSelectElement).value)"
                >
                  <option :value="30">30fps</option>
                  <option :value="60">60fps</option>
                </select>
              </div>
            </div>

            <!-- 录音前后间隔（毫秒） -->
            <div class="grid grid-cols-2 gap-1">
              <div>
                <div class="mb-0.5 text-[9px] text-ui-500">录音前 (ms)</div>
                <input
                  type="number"
                  min="0"
                  max="5000"
                  step="10"
                  :value="subtitleLeadMs"
                  title="每句配音开始前的留白时长（毫秒），默认 0ms"
                  class="field mono h-[24px] w-full px-1 text-center text-[9.5px] text-ui-200"
                  @change="subtitleLeadMs = Number(($event.target as HTMLInputElement).value)"
                />
              </div>
              <div>
                <div class="mb-0.5 text-[9px] text-ui-500">录音后 (ms)</div>
                <input
                  type="number"
                  min="0"
                  max="5000"
                  step="10"
                  :value="subtitleGapMs"
                  title="每句配音结束后的留白时长（毫秒），默认 200ms"
                  class="field mono h-[24px] w-full px-1 text-center text-[9.5px] text-ui-200"
                  @change="subtitleGapMs = Number(($event.target as HTMLInputElement).value)"
                />
              </div>
            </div>

            <!-- 全局音量 -->
            <div class="flex flex-col gap-0.5">
              <div class="flex items-center justify-between text-[9px] text-ui-500">
                <span>全局音量</span>
                <span class="mono text-[8.5px] text-ui-400">{{ Math.round(masterVolume * 100) }}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="2"
                step="0.05"
                :value="masterVolume"
                class="w-full cursor-pointer accent-amber-400"
                title="整体调节配音、BGM 和音效的总音量（0%–200%）"
                @input="masterVolume = Number(($event.target as HTMLInputElement).value)"
              />
            </div>

            <!-- 全片背景音乐（BGM） -->
            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between text-[9px] text-ui-500">
                <span>背景音乐 (BGM)</span>
                <span class="mono text-[8.5px] text-ui-400">{{ Math.round(bgmVolume * 100) }}%</span>
              </div>
              <input
                ref="bgmFileInputRef"
                type="file"
                accept="audio/*"
                class="hidden"
                @change="onBgmFilePicked"
              />
              <input
                ref="sfxFileInputRef"
                type="file"
                accept="audio/*"
                class="hidden"
                @change="onSfxFilePicked"
              />
              <input
                ref="shotMediaInputRef"
                type="file"
                accept="image/*,video/*"
                class="hidden"
                @change="onShotMediaPicked"
              />
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="flex h-[22px] flex-1 items-center justify-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 text-[9.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  :disabled="uploadingBgm"
                  title="上传本地 BGM 音频"
                  @click.stop="bgmFileInputRef?.click()"
                >
                  <LoaderCircle v-if="uploadingBgm" :size="9.5" class="animate-spin" />
                  <Upload v-else :size="9.5" />
                  <span>{{ bgmUrl ? '更换 BGM' : '上传 BGM' }}</span>
                </button>
                <button
                  v-if="bgmUrl"
                  type="button"
                  class="flex size-[22px] shrink-0 items-center justify-center rounded bg-[var(--overlay-soft)] text-ui-400 transition hover:bg-danger/20 hover:text-danger"
                  title="移除背景音乐"
                  @click.stop="bgmUrl = ''"
                >
                  <X :size="10" />
                </button>
              </div>
              <input
                type="range"
                min="0"
                max="1"
                step="0.02"
                :value="bgmVolume"
                class="w-full cursor-pointer accent-sky-400"
                title="调节背景音乐音量"
                @input="bgmVolume = Number(($event.target as HTMLInputElement).value)"
              />
              <!-- BGM 试听按钮（替代窄侧栏内被压扁的原生 audio 控件） -->
              <button
                v-if="bgmUrl"
                type="button"
                class="flex h-[24px] w-full items-center justify-center gap-1.5 rounded-md px-2 text-[10px] transition"
                :class="
                  playingAudioKey === '__bgm__'
                    ? 'bg-sky-500/25 text-sky-200'
                    : 'bg-[var(--overlay-soft)] text-ui-200 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                "
                title="点击试听 / 暂停背景音乐"
                @click.stop="toggleInlineAudio('__bgm__', bgmUrl, bgmVolume * masterVolume * 1.5)"
              >
                <span class="flex items-center justify-center">
                  <Pause v-if="playingAudioKey === '__bgm__'" :size="10" />
                  <Play v-else :size="10" />
                </span>
                <span>{{ playingAudioKey === '__bgm__' ? '停止试听 BGM' : '试听 BGM' }}</span>
              </button>
            </div>

            <!-- 音效音量 -->
            <div class="flex flex-col gap-0.5">
              <div class="flex items-center justify-between text-[9px] text-ui-500">
                <span>音效音量</span>
                <span class="mono text-[8.5px] text-ui-400">{{ Math.round(sfxVolume * 100) }}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="1"
                step="0.02"
                :value="sfxVolume"
                class="w-full cursor-pointer accent-emerald-400"
                title="调节所有分镜音效（SFX）的音量大小"
                @input="sfxVolume = Number(($event.target as HTMLInputElement).value)"
              />
            </div>

            <!-- 全片预览 -->
            <button
              type="button"
              class="flex h-[24px] w-full items-center justify-center gap-1 rounded-md bg-sky-500/18 px-2 text-[10px] text-sky-300 transition hover:bg-sky-500/28"
              @click.stop="openAllPreview"
            >
              <span class="flex items-center justify-center"><Play :size="10" /></span>
              <span>全片预览</span>
            </button>

            <!-- 统一导出：HTML 文件 / 视频 -->
            <div class="grid grid-cols-2 gap-1.5">
              <a-button size="small" :loading="bundlingHtml" class="text-[10px]" @click="handleBundleHtml">
                <template #icon><FileCode2 :size="10.5" /></template>
                导出HTML
              </a-button>
              <a-button
                type="primary"
                size="small"
                :loading="renderingVideo"
                class="text-[10px]"
                @click="handleRenderVideo"
              >
                <template #icon><Film :size="10.5" /></template>
                导出视频
              </a-button>
            </div>

            <!-- 视频渲染进度 -->
            <div v-if="renderingVideo" class="flex flex-col gap-1 rounded-md bg-sky-500/10 px-2 py-1">
              <div class="flex items-center justify-between text-[9px] text-sky-300">
                <span class="truncate">{{ renderProgressMsg }}</span>
                <span class="mono shrink-0">{{ renderProgressPct }}%</span>
              </div>
              <div class="h-1 w-full overflow-hidden rounded-full bg-ui-850">
                <div
                  class="h-full rounded-full bg-sky-400 transition-all"
                  :style="{ width: `${renderProgressPct}%` }"
                />
              </div>
            </div>

            <!-- 导出产物直达与下载 -->
            <div v-if="htmlOutputUrl || videoOutputUrl" class="flex flex-wrap items-center gap-1.5 text-[9.5px]">
              <button
                v-if="htmlOutputUrl"
                type="button"
                class="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300 transition hover:bg-emerald-500/25"
                @click.stop="downloadMediaFile(htmlOutputUrl, 'html')"
              >
                <span class="flex items-center justify-center"><Download :size="9.5" /></span>
                <span>下载 HTML</span>
              </button>
              <a
                v-if="htmlOutputUrl"
                :href="resolveMediaHref(htmlOutputUrl)"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300/80 hover:bg-emerald-500/20"
              >
                <span class="flex items-center justify-center"><ExternalLink :size="9.5" /></span>
                <span>打开</span>
              </a>
              <button
                v-if="videoOutputUrl"
                type="button"
                class="inline-flex items-center gap-1 rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-300 transition hover:bg-violet-500/25"
                @click.stop="downloadMediaFile(videoOutputUrl, 'mp4')"
              >
                <span class="flex items-center justify-center"><Download :size="9.5" /></span>
                <span>下载视频</span>
              </button>
              <a
                v-if="videoOutputUrl"
                :href="resolveMediaHref(videoOutputUrl)"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 rounded bg-violet-500/10 px-1.5 py-0.5 text-violet-300/80 hover:bg-violet-500/20"
              >
                <span class="flex items-center justify-center"><Film :size="9.5" /></span>
                <span>查看</span>
              </a>
            </div>
          </div>

          <!-- 右侧：智能体对话框 -->
          <div class="flex min-w-0 flex-col rounded-lg bg-[var(--overlay-faint)] p-2">
            <AgentChatPanel
              :node-id="id"
              :node-title="data.title"
              :data="data"
              :model="textModel"
              compact
              placeholder="对分镜智能体发指令（如：把文案拆成 5 个 Motion Canvas 分镜、修改第 2 镜动效）…"
              empty-title="Motion Canvas 分镜智能体已就绪"
              empty-sub="可直接对话拆解分镜、编写或修改单个分镜的动效代码"
              :extra-payload="buildCanvasChatExtra"
            />
          </div>
        </div>

        <!-- 底部区域：分镜列表（与视频-图片分镜一致的全宽表格结构） -->
        <div class="flex min-h-0 flex-1 flex-col">
          <div class="mb-1 flex shrink-0 items-center justify-between gap-2">
            <span class="text-[9.5px] text-ui-400">分镜列表（{{ items.length }}）</span>

            <div class="flex items-center gap-1">
              <button
                type="button"
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded px-1.5 text-[9.5px] transition disabled:opacity-35"
                :class="
                  allCodeLocked
                    ? 'bg-warn/15 text-warn hover:bg-warn/25'
                    : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                "
                :disabled="items.length === 0"
                :title="allCodeLocked ? '解锁所有分镜代码' : '锁定所有分镜代码'"
                @mousedown.stop
                @click.stop="toggleAllCodeLock"
              >
                <Lock v-if="allCodeLocked" :size="9" />
                <Unlock v-else :size="9" />
                <span>锁定代码</span>
              </button>

              <button
                type="button"
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded px-1.5 text-[9.5px] transition disabled:opacity-35"
                :class="
                  allAudioLocked
                    ? 'bg-warn/15 text-warn hover:bg-warn/25'
                    : 'bg-[var(--overlay-soft)] text-ui-400 hover:bg-[var(--overlay-hover)] hover:text-ui-100'
                "
                :disabled="items.length === 0"
                :title="allAudioLocked ? '解锁所有分镜语音' : '锁定所有分镜语音'"
                @mousedown.stop
                @click.stop="toggleAllAudioLock"
              >
                <Lock v-if="allAudioLocked" :size="9" />
                <Mic v-else :size="9" />
                <span>锁定语音</span>
              </button>

              <button
                type="button"
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded bg-warn/15 px-1.5 text-[9.5px] text-warn transition hover:bg-warn/25 disabled:opacity-35"
                :disabled="items.length === 0 || batchGeneratingAudio || Boolean(audioLoadingId)"
                title="调用已连入的「生成语音」工具批量为所有未锁定分镜生成配音"
                @mousedown.stop
                @click.stop="generateAllAudio"
              >
                <LoaderCircle v-if="batchGeneratingAudio" :size="9.5" class="animate-spin" />
                <Volume2 v-else :size="9.5" />
                <span>全部配音</span>
              </button>

              <button
                type="button"
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded bg-emerald-500/15 px-1.5 text-[9.5px] text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-35"
                :disabled="items.length === 0 || generatingSfx"
                title="本地自动为开场、动画转场和结尾分镜生成音效"
                @mousedown.stop
                @click.stop="handleAutoGenerateAllSfx"
              >
                <LoaderCircle v-if="generatingSfx" :size="9.5" class="animate-spin" />
                <Music v-else :size="9.5" />
                <span>生成音效</span>
              </button>

              <button
                v-if="connectedGitNode"
                type="button"
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded bg-orange-500/18 px-1.5 text-[9.5px] text-orange-300 transition hover:bg-orange-500/30"
                title="Git 版本管理（提交当前分镜、查看历史与回滚）"
                @mousedown.stop
                @click.stop="openGitModal"
              >
                <GitBranch :size="9.5" />
                <span>Git</span>
              </button>

              <button
                type="button"
                class="nodrag nopan inline-flex h-5 items-center gap-1 rounded bg-[var(--overlay-soft)] px-1.5 text-[9.5px] text-ui-400 transition hover:bg-danger/20 hover:text-danger disabled:opacity-40"
                :disabled="clearingAll"
                title="清空文案、分镜代码、语音、音效、BGM 及 Git 记录"
                @mousedown.stop
                @click.stop="handleClearAll"
              >
                <LoaderCircle v-if="clearingAll" :size="9.5" class="animate-spin" />
                <Trash2 v-else :size="9.5" />
                <span>清空</span>
              </button>

              <button
                type="button"
                class="nodrag nopan inline-flex h-5 items-center gap-0.5 rounded px-1.5 text-[9.5px] text-accent-hi transition hover:bg-[var(--overlay-hover)]"
                @mousedown.stop
                @click.stop="addShot"
              >
                <Plus :size="10" />
                <span>添加分镜</span>
              </button>
            </div>
          </div>

          <div class="-mx-2.5 flex min-h-0 flex-1 flex-col overflow-visible bg-ui-900/70">
            <!-- 表头（4 列：分镜 | 字幕 | 分镜描述 | 画面预览） -->
            <div
              class="grid shrink-0 grid-cols-[minmax(126px,1fr)_minmax(150px,1.7fr)_minmax(150px,1.7fr)_minmax(184px,2.2fr)] items-center gap-2 bg-[var(--overlay-faint)] py-1 pl-3.5 pr-2 text-[9px] text-ui-500"
            >
              <span>分镜</span>
              <span>字幕</span>
              <span>分镜描述</span>
              <span class="text-center">画面预览</span>
            </div>

            <!-- 分镜行列表 -->
            <div
              class="nodrag nopan min-h-[72px] flex-1 space-y-1.5 overflow-y-auto py-1.5"
              :class="!data.height && 'max-h-[340px]'"
              @mousedown.stop
              @wheel.stop
            >
              <div v-if="items.length === 0" class="py-4 text-center text-[10px] text-ui-500">
                暂无分镜，可对话让智能体生成，或点击「添加分镜」
              </div>

              <div
                v-for="(row, idx) in items"
                :key="row.id"
                class="grid grid-cols-[minmax(126px,1fr)_minmax(150px,1.7fr)_minmax(150px,1.7fr)_minmax(184px,2.2fr)] items-stretch gap-2 bg-[var(--overlay-faint)] py-1.5 pl-3.5 pr-2 [content-visibility:auto] [contain-intrinsic-size:auto_150px]"
              >
                <!-- 列 1：序号 + 分镜名 + 分镜类型 + 类型专属参数 + 时长 + 快捷操作 -->
                <div class="flex flex-col justify-between gap-1">
                  <div class="flex items-center gap-1">
                    <span class="mono flex size-4 shrink-0 items-center justify-center rounded bg-sky-500/18 text-[9px] font-semibold text-sky-300">
                      {{ idx + 1 }}
                    </span>
                    <input
                      :value="row.name"
                      class="field h-[22px] min-w-0 flex-1 px-1.5 text-[10px] text-ui-100"
                      placeholder="分镜名称"
                      @input="updateRow(idx, { name: ($event.target as HTMLInputElement).value })"
                    />
                  </div>
                  <!-- 分镜类型选择 -->
                  <div class="flex items-center gap-1">
                    <select
                      :value="row.shotType ?? 'canvas'"
                      class="field h-[20px] min-w-0 flex-1 px-1 text-[9.5px] text-ui-200"
                      title="选择分镜类型"
                      @change="handleShotTypeChange(idx, ($event.target as HTMLSelectElement).value as CanvasShotType)"
                    >
                      <option value="canvas">Canvas 动画</option>
                      <option value="image">图片</option>
                      <option value="video">视频</option>
                    </select>
                  </div>
                  <!-- 图片类型：推拉/平移动效 + 上传素材 -->
                  <div v-if="row.shotType === 'image'" class="flex items-center gap-1">
                    <select
                      :value="row.imageEffect ?? 'none'"
                      class="field h-[20px] min-w-0 flex-1 px-1 text-[9px] text-ui-200"
                      title="图片动效（Ken Burns 推拉/平移）"
                      @change="
                        updateRow(idx, {
                          imageEffect: ($event.target as HTMLSelectElement).value as CanvasImageEffect,
                          animated: ($event.target as HTMLSelectElement).value !== 'none',
                        })
                      "
                    >
                      <option value="none">静止</option>
                      <option value="zoom-in">缓慢推进</option>
                      <option value="zoom-out">缓慢拉远</option>
                      <option value="pan-left">向左平移</option>
                      <option value="pan-right">向右平移</option>
                    </select>
                    <button
                      type="button"
                      class="flex h-[20px] shrink-0 items-center justify-center gap-0.5 rounded bg-[var(--overlay-soft)] px-1.5 text-[9px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                      :disabled="uploadingShotMediaIdx === idx"
                      title="上传或更换图片"
                      @click.stop="triggerShotMediaUpload(idx, 'image')"
                    >
                      <LoaderCircle v-if="uploadingShotMediaIdx === idx" :size="9" class="animate-spin" />
                      <Upload v-else :size="9" />
                      <span>{{ row.mediaUrl ? '换图' : '选图' }}</span>
                    </button>
                  </div>
                  <!-- 视频类型：上传视频 + 保留原声 + 裁剪起止 -->
                  <div v-else-if="row.shotType === 'video'" class="flex flex-col gap-1">
                    <div class="flex items-center gap-1">
                      <button
                        type="button"
                        class="flex h-[20px] flex-1 items-center justify-center gap-0.5 rounded bg-[var(--overlay-soft)] px-1.5 text-[9px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                        :disabled="uploadingShotMediaIdx === idx"
                        title="上传或更换视频片段"
                        @click.stop="triggerShotMediaUpload(idx, 'video')"
                      >
                        <LoaderCircle v-if="uploadingShotMediaIdx === idx" :size="9" class="animate-spin" />
                        <Upload v-else :size="9" />
                        <span>{{ row.mediaUrl ? '换视频' : '选视频' }}</span>
                      </button>
                      <button
                        type="button"
                        class="flex h-[20px] shrink-0 items-center justify-center rounded px-1.5 text-[9px] transition"
                        :class="
                          row.keepAudio
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-[var(--overlay-soft)] text-ui-400 hover:text-ui-200'
                        "
                        title="是否保留原视频声音并混入最终导出"
                        @click.stop="updateRow(idx, { keepAudio: !row.keepAudio })"
                      >
                        原声
                      </button>
                    </div>
                    <div class="flex items-center gap-1 text-[8.5px] text-ui-500">
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        :value="row.trimStartSec ?? ''"
                        placeholder="起(s)"
                        title="视频裁剪起始秒数"
                        class="field mono h-[18px] min-w-0 flex-1 px-1 text-center text-[9px] text-ui-200 placeholder:text-ui-500"
                        @change="
                          updateRow(idx, {
                            trimStartSec: (() => {
                              const n = Number(($event.target as HTMLInputElement).value)
                              return Number.isFinite(n) && n > 0 ? Number(n.toFixed(1)) : undefined
                            })(),
                          })
                        "
                      />
                      <span>-</span>
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        :value="row.trimEndSec ?? ''"
                        placeholder="止(s)"
                        title="视频裁剪结束秒数（留空不截断）"
                        class="field mono h-[18px] min-w-0 flex-1 px-1 text-center text-[9px] text-ui-200 placeholder:text-ui-500"
                        @change="
                          updateRow(idx, {
                            trimEndSec: (() => {
                              const n = Number(($event.target as HTMLInputElement).value)
                              return Number.isFinite(n) && n > 0 ? Number(n.toFixed(1)) : undefined
                            })(),
                          })
                        "
                      />
                    </div>
                  </div>
                  <!-- 动画/静态切换 + 时长 -->
                  <div class="flex items-center gap-1">
                    <button
                      v-if="!row.shotType || row.shotType === 'canvas' || row.shotType === 'html'"
                      type="button"
                      class="flex h-[20px] shrink-0 items-center justify-center gap-0.5 rounded px-1.5 text-[9px] transition"
                      :class="
                        row.animated === false
                          ? 'bg-ui-800 text-ui-300 hover:bg-ui-750'
                          : 'bg-sky-500/18 text-sky-300 hover:bg-sky-500/28'
                      "
                      :title="row.animated === false ? '当前为静态画面（不播动画），点击切换为动画' : '当前为动画画面，点击切换为静态'"
                      @click.stop="updateRow(idx, { animated: row.animated === false })"
                    >
                      <Sparkles v-if="row.animated !== false" :size="9" />
                      <span>{{ row.animated === false ? '静态' : '动画' }}</span>
                    </button>
                    <input
                      type="number"
                      min="0.3"
                      max="60"
                      step="0.1"
                      :value="row.durationSec ?? ''"
                      :placeholder="`${resolveShotDurationSec(row) || 2.5}s`"
                      title="分镜时长（秒）；留空则自动跟随本分镜「字幕」长度"
                      class="field mono h-[20px] min-w-0 flex-1 px-1 text-center text-[9.5px] text-ui-200 placeholder:text-ui-500"
                      @change="
                        updateRow(idx, {
                          durationSec:
                            Number(($event.target as HTMLInputElement).value) > 0
                              ? Number(($event.target as HTMLInputElement).value)
                              : undefined,
                        })
                      "
                    />
                  </div>
                  <div class="flex flex-wrap items-center gap-0.5 text-ui-500">
                    <button
                      type="button"
                      class="flex size-5 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-sky-300"
                      title="查看并修改此分镜代码"
                      @click.stop="openSinglePreview(idx, true)"
                    >
                      <Code2 :size="10" />
                    </button>
                    <button
                      type="button"
                      class="flex size-5 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                      :title="row.lockCode ? '解锁代码' : '锁定代码'"
                      @click.stop="updateRow(idx, { lockCode: !row.lockCode })"
                    >
                      <Lock v-if="row.lockCode" :size="10" class="text-amber-300" />
                      <Unlock v-else :size="10" />
                    </button>
                    <button
                      type="button"
                      class="flex size-5 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)]"
                      :class="row.lockAudio ? 'text-warn' : 'hover:text-ui-100'"
                      :title="row.lockAudio ? '解锁语音' : '锁定语音'"
                      @click.stop="updateRow(idx, { lockAudio: !row.lockAudio })"
                    >
                      <Lock v-if="row.lockAudio" :size="9.5" />
                      <Mic v-else :size="9.5" />
                    </button>
                    <button
                      type="button"
                      class="flex size-5 items-center justify-center rounded bg-warn/18 text-warn transition hover:bg-warn/32 disabled:opacity-35"
                      :title="row.lockAudio ? '语音已锁定' : '按本分镜字幕生成语音'"
                      :disabled="row.lockAudio || audioLoadingId === row.id || batchGeneratingAudio"
                      @click.stop="generateShotAudio(idx)"
                    >
                      <LoaderCircle v-if="audioLoadingId === row.id" :size="10" class="animate-spin" />
                      <Volume2 v-else :size="10" />
                    </button>
                    <button
                      type="button"
                      class="flex size-5 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)]"
                      :class="row.sfx ? 'text-emerald-300' : 'hover:text-ui-100'"
                      :title="row.sfx ? '点击重新生成音效（右键上传本地音效）' : '一键生成本分镜转场音效（右键上传本地音效）'"
                      @click.stop="handleGenerateShotSfx(idx, idx === 0 ? 'chime' : idx === items.length - 1 ? 'success' : 'whoosh')"
                      @contextmenu.prevent.stop="triggerSfxUpload(idx)"
                    >
                      <Music :size="9.5" />
                    </button>
                    <button
                      type="button"
                      class="flex size-5 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-30"
                      :disabled="idx === 0"
                      title="上移"
                      @click.stop="moveShot(idx, -1)"
                    >
                      <ArrowUp :size="10" />
                    </button>
                    <button
                      type="button"
                      class="flex size-5 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-30"
                      :disabled="idx === items.length - 1"
                      title="下移"
                      @click.stop="moveShot(idx, 1)"
                    >
                      <ArrowDown :size="10" />
                    </button>
                    <button
                      type="button"
                      class="flex size-5 items-center justify-center rounded transition hover:bg-[var(--overlay-hover)] hover:text-danger"
                      title="删除此分镜"
                      @click.stop="removeShot(idx)"
                    >
                      <Trash2 :size="10" />
                    </button>
                  </div>
                </div>

                <!-- 列 2：字幕（MD 预览，双击编辑、失焦保存；右侧紧凑播放图标） -->
                <div class="flex min-w-0 items-start gap-1">
                  <InlineMarkdownCell
                    :model-value="row.subtitle ?? ''"
                    placeholder="双击输入本分镜字幕（每行一条）…"
                    preserve-line-breaks
                    @save="updateRowSubtitle(idx, $event)"
                  />
                  <div
                    v-if="(row.lineAudios && row.lineAudios.length > 0) || row.audio || row.sfx"
                    class="flex shrink-0 flex-col items-center gap-0.5 pt-0.5"
                  >
                    <template v-if="row.lineAudios && row.lineAudios.length > 0">
                      <button
                        v-for="(la, li) in row.lineAudios"
                        :key="`${row.id}-la-${li}`"
                        type="button"
                        class="flex size-5 items-center justify-center rounded transition"
                        :class="
                          playingAudioKey === `${row.id}-la-${li}`
                            ? 'bg-sky-500/30 text-sky-200'
                            : 'bg-[var(--overlay-soft)] text-ui-300 hover:bg-sky-500/20 hover:text-sky-300'
                        "
                        :title="`播放第 ${li + 1} 行：${la.text}${la.durationSec ? ` (${la.durationSec}s)` : ''}`"
                        @click.stop="toggleInlineAudio(`${row.id}-la-${li}`, la.url, masterVolume * 1.5)"
                      >
                        <Pause v-if="playingAudioKey === `${row.id}-la-${li}`" :size="9.5" />
                        <Play v-else :size="9.5" />
                      </button>
                    </template>
                    <button
                      v-else-if="row.audio"
                      type="button"
                      class="flex size-5 items-center justify-center rounded transition"
                      :class="
                        playingAudioKey === `${row.id}-aud`
                          ? 'bg-sky-500/30 text-sky-200'
                          : 'bg-[var(--overlay-soft)] text-ui-300 hover:bg-sky-500/20 hover:text-sky-300'
                      "
                      title="播放本分镜语音"
                      @click.stop="toggleInlineAudio(`${row.id}-aud`, row.audio, masterVolume * 1.5)"
                    >
                      <Pause v-if="playingAudioKey === `${row.id}-aud`" :size="9.5" />
                      <Play v-else :size="9.5" />
                    </button>
                    <button
                      v-if="row.sfx"
                      type="button"
                      class="flex size-5 items-center justify-center rounded transition"
                      :class="
                        playingAudioKey === `${row.id}-sfx`
                          ? 'bg-emerald-500/35 text-emerald-100'
                          : 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/28'
                      "
                      title="播放本分镜音效（右键移除音效）"
                      @click.stop="toggleInlineAudio(`${row.id}-sfx`, row.sfx, sfxVolume * masterVolume * 1.5)"
                      @contextmenu.prevent.stop="updateRow(idx, { sfx: undefined })"
                    >
                      <Pause v-if="playingAudioKey === `${row.id}-sfx`" :size="9" />
                      <Music v-else :size="9" />
                    </button>
                  </div>
                </div>

                <!-- 列 3：分镜描述（MD 预览，双击编辑、失焦保存） -->
                <InlineMarkdownCell
                  :model-value="row.desc"
                  placeholder="双击描述本分镜的画面、构图与动效…"
                  @save="updateRow(idx, { desc: $event })"
                />

                <!-- 列 4：画面预览（支持 Canvas 动画 / 图片 / 视频 / HTML） -->
                <div class="flex w-full items-center">
                  <button
                    v-if="(row.shotType === 'image' || row.shotType === 'video') && !row.mediaUrl"
                    type="button"
                    class="flex h-[88px] w-full flex-col items-center justify-center gap-1 rounded-md bg-[#05070c] text-[10px] text-ui-400 transition hover:bg-ui-800/80 hover:text-ui-200"
                    :disabled="uploadingShotMediaIdx === idx"
                    @click.stop="triggerShotMediaUpload(idx, row.shotType)"
                  >
                    <LoaderCircle v-if="uploadingShotMediaIdx === idx" :size="14" class="animate-spin" />
                    <Upload v-else :size="14" />
                    <span>点击上传{{ row.shotType === 'video' ? '视频片段' : '图片素材' }}</span>
                  </button>
                  <MotionCanvasThumb
                    v-else
                    :shot-id="row.id"
                    :name="row.name"
                    :shot-type="row.shotType"
                    :html-code="row.htmlCode"
                    :subtitle="row.subtitle"
                    :cues="row.cues"
                    :triggers="row.triggers"
                    :code="resolveShotEffectiveCode(row)"
                    :animated="row.shotType === 'image' ? (row.imageEffect ?? 'none') !== 'none' : row.animated"
                    :duration-sec="resolveShotDurationSec(row, subtitleGapSec, subtitleLeadSec)"
                    :width="parsedSize.width"
                    :height="parsedSize.height"
                    :fps="fps"
                    :subtitle-lead-ms="subtitleLeadMs"
                    :subtitle-gap-ms="subtitleGapMs"
                    @open-preview="openSinglePreview(idx, false)"
                    @open-code="openSinglePreview(idx, true)"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>

  <!-- Git 版本管理弹窗（提交 / 历史 / Diff / 回滚） -->
  <Teleport to="body">
    <div
      v-if="gitModalOpen"
      class="fixed inset-0 z-[10000] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      @mousedown.stop
      @click.self="gitModalOpen = false"
    >
      <div class="flex max-h-[82vh] w-[620px] max-w-[92vw] flex-col overflow-hidden rounded-xl bg-ui-950 shadow-float">
        <!-- 弹窗标题栏 -->
        <div class="flex shrink-0 items-center justify-between gap-2 bg-ui-900/90 px-4 py-2.5">
          <div class="flex min-w-0 items-center gap-2">
            <span class="flex size-6 items-center justify-center rounded-lg bg-orange-500/18 text-orange-300">
              <GitBranch :size="13" />
            </span>
            <span class="text-[13px] font-semibold text-ui-100">Git 版本管理</span>
            <span class="mono rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-orange-300">
              {{ gitBranch }}
            </span>
          </div>
          <button
            type="button"
            class="flex size-7 items-center justify-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            @click="gitModalOpen = false"
          >
            <X :size="15" />
          </button>
        </div>

        <!-- 提交当前版本 -->
        <div class="flex shrink-0 items-center gap-2 bg-ui-900/50 px-4 py-2.5">
          <input
            v-model="gitCommitMsg"
            class="field h-[30px] min-w-0 flex-1 px-2.5 text-[11.5px]"
            placeholder="输入本次提交说明（如：修复分镜8重叠、完成中文配音）…"
            @keydown.enter.prevent="handleGitCommit"
          />
          <a-button type="primary" size="small" :loading="gitCommitting" @click="handleGitCommit">
            <template #icon><GitCommitHorizontal :size="12" /></template>
            提交版本
          </a-button>
        </div>

        <!-- 提交历史列表 -->
        <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div class="mb-2 flex items-center justify-between text-[10.5px] text-ui-400">
            <span class="inline-flex items-center gap-1">
              <History :size="11" />
              <span>提交历史（{{ gitCommits.length }}）</span>
            </span>
            <span v-if="gitRepoPath" class="mono max-w-[340px] truncate text-[9.5px] text-ui-500" :title="gitRepoPath">
              {{ gitRepoPath }}
            </span>
          </div>

          <div v-if="gitLoading" class="flex items-center justify-center py-8">
            <a-spin size="small" />
          </div>
          <div v-else-if="gitCommits.length === 0" class="py-8 text-center text-[11px] text-ui-500">
            暂无提交记录，点击上方「提交版本」创建第一个版本快照
          </div>
          <div v-else class="space-y-1.5">
            <div
              v-for="c in gitCommits"
              :key="c.hash"
              class="flex items-center justify-between gap-2 rounded-lg bg-ui-900/75 px-3 py-2 text-[11px]"
            >
              <div class="flex min-w-0 flex-1 items-center gap-2">
                <span class="mono shrink-0 rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] text-orange-300">
                  {{ c.shortHash }}
                </span>
                <span class="min-w-0 flex-1 truncate text-ui-100" :title="c.message">{{ c.message }}</span>
                <span class="mono shrink-0 text-[10px] text-ui-500">{{ c.date }}</span>
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  class="rounded bg-[var(--overlay-soft)] px-2 py-0.5 text-[10px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                  @click="handleGitViewDiff(c.hash)"
                >
                  变更
                </button>
                <a-button
                  size="small"
                  :loading="gitRestoringHash === c.hash"
                  class="text-[10px]"
                  @click="handleGitRestore(c.hash, c.shortHash)"
                >
                  <template #icon><RotateCcw :size="10" /></template>
                  回滚
                </a-button>
              </div>
            </div>
          </div>

          <!-- 变更详情预览 -->
          <div v-if="gitDiffText" class="mt-3 rounded-lg bg-ui-900 p-2.5">
            <div class="mb-1 flex items-center justify-between text-[10px] text-ui-400">
              <span>提交变更详情</span>
              <button type="button" class="text-ui-500 hover:text-ui-200" @click="gitDiffText = ''">收起</button>
            </div>
            <pre class="mono m-0 max-h-[220px] overflow-auto whitespace-pre-wrap break-all text-[10px] leading-relaxed text-ui-300">{{ gitDiffText }}</pre>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- 单分镜 / 全片 Motion Canvas 播放器与代码编辑弹窗 -->
  <MotionCanvasPlayerModal
    :open="playerOpen"
    :mode="playerMode"
    :scenes="items"
    :active-index="playerActiveIndex"
    :width="parsedSize.width"
    :height="parsedSize.height"
    :fps="fps"
    :subtitle-lead-ms="subtitleLeadMs"
    :subtitle-gap-ms="subtitleGapMs"
    :bgm-url="bgmUrl || undefined"
    :master-volume="masterVolume"
    :bgm-volume="bgmVolume"
    :sfx-volume="sfxVolume"
    :initial-show-code="playerInitialShowCode"
    @close="playerOpen = false"
    @save-shot="handleSaveShot"
  />
</template>
