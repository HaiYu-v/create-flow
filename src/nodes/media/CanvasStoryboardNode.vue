<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  GitBranch,
  GitCommitHorizontal,
  History,
  LoaderCircle,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import InlineMarkdownCell from '@/components/InlineMarkdownCell.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import { useReactNode } from '@/composables/useReactNode'
import {
  collectCachedOutputs,
  renderPromptTemplateLive,
} from '@/mappers/workflowMapper'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import {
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
  canEditDag,
  setCanEditDag,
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
    message: `将清空所有分镜（含分镜描述、字幕、所需素材）${hasGit ? '以及已连入的 Git 提交记录' : ''}，无法恢复。`,
    confirmLabel: '确认清空',
    danger: true,
  })
  if (!ok) return

  clearingAll.value = true
  try {
    // 1. 清空分镜列表
    items.value = []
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
    subtitleLeadMs: subtitleLeadMs.value,
    subtitleGapMs: subtitleGapMs.value,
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
        subtitleLeadMs?: number
        subtitleGapMs?: number
      }
      error?: string
    }
    if (!resp.ok || !Array.isArray(data.items)) {
      throw new Error(data.error || `回滚失败 (${resp.status})`)
    }
    items.value = data.items
    if (typeof data.settings?.subtitleLeadMs === 'number') subtitleLeadMs.value = data.settings.subtitleLeadMs
    if (typeof data.settings?.subtitleGapMs === 'number') subtitleGapMs.value = data.settings.subtitleGapMs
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

type CanvasAspectRatio = '16:9' | '4:3' | '3:4' | '9:16'

const CANVAS_ASPECT_OPTIONS: CanvasAspectRatio[] = ['16:9', '4:3', '3:4', '9:16']

const CANVAS_ASPECT_DIMENSIONS: Record<CanvasAspectRatio, { width: number; height: number }> = {
  '16:9': { width: 1920, height: 1080 },
  '4:3': { width: 1440, height: 1080 },
  '3:4': { width: 1080, height: 1440 },
  '9:16': { width: 1080, height: 1920 },
}

const aspectRatio = computed<CanvasAspectRatio>({
  get: () => {
    const raw = String(props.data.widgets.aspectRatio ?? '16:9') as CanvasAspectRatio
    return CANVAS_ASPECT_OPTIONS.includes(raw) ? raw : '16:9'
  },
  set: (v: CanvasAspectRatio) => graph.updateWidget(props.id, 'aspectRatio', v),
})

const canvasDimensions = computed(() => CANVAS_ASPECT_DIMENSIONS[aspectRatio.value])

const parallelTools = computed({
  get: () => props.data.widgets.parallelTools === true,
  set: (v: boolean) => graph.updateWidget(props.id, 'parallelTools', v),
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
              ...(typeof x.materials === 'string' && x.materials.trim() ? { materials: x.materials } : {}),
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
                    }))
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
      aspectRatio: aspectRatio.value,
      width: canvasDimensions.value.width,
      height: canvasDimensions.value.height,
      script: resolveHandleText('script'),
      prompt: resolveHandleText('prompt'),
    },
  }
}

function addShot() {
  const nextNum = items.value.length + 1
  const newShot: CanvasShotItem = {
    id: `mc-${Date.now().toString(36)}`,
    name: `分镜 ${nextNum}`,
    subtitle: '',
    desc: '',
    materials: '',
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

function resolveMediaHref(raw: string): string {
  if (!raw) return ''
  return raw.startsWith('/api/') ? `${settings.normalizedUrl}${raw}` : raw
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
        :can-edit-dag="canEditDag"
        :set-can-edit-dag="setCanEditDag"
        empty-text="暂未连入工具"
      />
    </template>

    <template #widgets>
      <div class="mt-2 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 顶部区域：左侧为画布设置，右侧为智能体对话框（与视频-图片分镜一致） -->
        <div class="grid shrink-0 grid-cols-[204px_minmax(0,1fr)] gap-2">
          <!-- 左侧：分镜设置项 -->
          <div class="nodrag nopan flex flex-col gap-2 rounded-lg bg-[var(--overlay-faint)] p-2" @mousedown.stop>
            <!-- 并发开关 -->
            <div class="flex items-center justify-between text-[9.5px] text-ui-400">
              <span>并发执行</span>
              <a-switch
                v-model:checked="parallelTools"
                size="small"
                title="开启后允许同轮并发调用多个工具并启用并发子任务；关闭则严格串行执行"
              />
            </div>

            <!-- 视频比例 -->
            <div class="flex flex-col gap-1 text-[9.5px] text-ui-400">
              <span>视频比例</span>
              <a-segmented
                v-model:value="aspectRatio"
                size="small"
                block
                :options="CANVAS_ASPECT_OPTIONS"
              />
            </div>
          </div>

          <!-- 右侧：智能体对话框 -->
          <div class="flex min-w-0 flex-col rounded-lg bg-[var(--overlay-faint)] p-2">
            <AgentChatPanel
              :node-id="id"
              :node-title="data.title"
              :data="data"
              :model="textModel"
              model-widget-key="textModel"
              allow-empty-model-label="不自动生成（手动编辑）"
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
                title="清空所有分镜及 Git 记录"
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
            <!-- 表头（4 列：分镜 | 分镜描述 | 分镜字幕 | 分镜所需素材） -->
            <div
              class="grid shrink-0 grid-cols-[minmax(132px,1fr)_minmax(160px,1.5fr)_minmax(160px,1.5fr)_minmax(160px,1.5fr)] items-center gap-2 bg-[var(--overlay-faint)] py-1 pl-3.5 pr-2 text-[9px] text-ui-500"
            >
              <span>分镜</span>
              <span>分镜描述</span>
              <span>分镜字幕</span>
              <span>分镜所需素材</span>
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
                class="grid grid-cols-[minmax(132px,1fr)_minmax(160px,1.5fr)_minmax(160px,1.5fr)_minmax(160px,1.5fr)] items-stretch gap-2 bg-[var(--overlay-faint)] py-1.5 pl-3.5 pr-2 [content-visibility:auto] [contain-intrinsic-size:auto_110px]"
              >
                <!-- 列 1：序号 + 分镜名 + 分镜类型 + 时长 + 快捷操作 -->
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
                  <!-- 分镜类型 + 时长 -->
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
                    <input
                      type="number"
                      min="0.3"
                      max="60"
                      step="0.1"
                      :value="row.durationSec ?? ''"
                      :placeholder="`${resolveShotDurationSec(row) || 2.5}s`"
                      title="分镜时长（秒）；留空则自动跟随本分镜「字幕」长度"
                      class="field mono h-[20px] w-[46px] shrink-0 px-1 text-center text-[9.5px] text-ui-200 placeholder:text-ui-500"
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
                  <!-- 操作按钮：上移 / 下移 / 删除 -->
                  <div class="flex items-center gap-0.5 text-ui-500">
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

                <!-- 列 2：分镜描述（MD 预览，双击编辑、失焦保存） -->
                <InlineMarkdownCell
                  :model-value="row.desc"
                  placeholder="双击描述本分镜的画面、构图与动效…"
                  @save="updateRow(idx, { desc: $event })"
                />

                <!-- 列 3：分镜字幕（MD 预览，双击编辑、失焦保存；右侧紧凑播放图标） -->
                <div class="flex min-w-0 items-start gap-1">
                  <InlineMarkdownCell
                    :model-value="row.subtitle ?? ''"
                    placeholder="双击输入本分镜字幕（每行一条）…"
                    preserve-line-breaks
                    @save="updateRowSubtitle(idx, $event)"
                  />
                  <div
                    v-if="(row.lineAudios && row.lineAudios.length > 0) || row.audio"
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
                        @click.stop="toggleInlineAudio(`${row.id}-la-${li}`, la.url, 1)"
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
                      @click.stop="toggleInlineAudio(`${row.id}-aud`, row.audio, 1)"
                    >
                      <Pause v-if="playingAudioKey === `${row.id}-aud`" :size="9.5" />
                      <Play v-else :size="9.5" />
                    </button>
                  </div>
                </div>

                <!-- 列 4：分镜所需素材（MD 预览，双击编辑、失焦保存） -->
                <InlineMarkdownCell
                  :model-value="row.materials ?? ''"
                  placeholder="双击填写本分镜所需素材…"
                  @save="updateRow(idx, { materials: $event })"
                />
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
</template>
