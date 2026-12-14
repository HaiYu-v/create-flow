<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  ArrowDownUp,
  Box,
  FileCode2,
  Film,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  Unlock,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import AgentChatPanel from '@/components/AgentChatPanel.vue'
import ReactToolList from '@/components/ReactToolList.vue'
import ThreeCardThumb from '@/components/ThreeCardThumb.vue'
import CodePreviewDialog from '@/components/CodePreviewDialog.vue'
import { useReactNode } from '@/composables/useReactNode'
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import { cleanBaseUrl } from '@/services/http'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type {
  CardBoardPosition,
  CardListItem,
  CardListKind,
  CardListWorkspaceData,
} from '@/types/cardList'
import type { GraphNodeData } from '@/types/graph'
import {
  buildWorkbenchSceneFromCardList,
  DEFAULT_MOTION_CANVAS_CARD_CODE,
  DEFAULT_THREE_CARD_CODE,
  parseCardListData,
} from '@/utils/cardListSchema'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const settings = useSettingsStore()
const toast = useToastStore()
const confirm = useConfirmStore()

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

const workspace = ref<CardListWorkspaceData>(parseCardListData(props.data.widgets?.cardListJson))
const activeChapterId = ref<string>(workspace.value.chapters[0]?.id || 'ch-1')
const compilingId = ref('')
const compilingAll = ref(false)
/** 当前鼠标悬停的卡片 ID：未悬停时所有卡片定格在静态帧，仅移入的卡片恢复动画播放 */
const hoveredCardId = ref<string | null>(null)
const webIframeMap = new Map<string, HTMLIFrameElement>()

function setWebIframeRef(cardId: string, el: unknown) {
  if (el instanceof HTMLIFrameElement) {
    webIframeMap.set(cardId, el)
  } else {
    webIframeMap.delete(cardId)
  }
}

function pauseWebCardAtStaticFrame(cardId: string) {
  const win = webIframeMap.get(cardId)?.contentWindow
  if (!win) return
  try {
    win.postMessage({ type: 'cf:mc-seek', progress: 0.45 }, '*')
  } catch {
    /* ignore */
  }
}

function resumeWebCardPlayback(cardId: string) {
  const win = webIframeMap.get(cardId)?.contentWindow
  if (!win) return
  try {
    win.postMessage({ type: 'cf:mc-resume' }, '*')
  } catch {
    /* ignore */
  }
}

function onWebCardIframeLoad(cardId: string) {
  if (hoveredCardId.value === cardId) return
  pauseWebCardAtStaticFrame(cardId)
  // Motion Canvas 播放器异步初始化完成后再定格一次，确保停在非空白的静态画面帧
  window.setTimeout(() => {
    if (hoveredCardId.value !== cardId) {
      pauseWebCardAtStaticFrame(cardId)
    }
  }, 260)
}

function onCardMouseEnter(card: CardListItem) {
  hoveredCardId.value = card.id
  if (card.kind === 'web' && card.htmlUrl) {
    resumeWebCardPlayback(card.id)
  }
}

function onCardMouseLeave(card: CardListItem) {
  if (hoveredCardId.value === card.id) {
    hoveredCardId.value = null
  }
  if (card.kind === 'web' && card.htmlUrl) {
    pauseWebCardAtStaticFrame(card.id)
  }
}

/* ---------- 卡片代码只读预览（弹窗内不可编辑，避免界面冗余） ---------- */
const codePreviewOpen = ref(false)
const codePreviewTitle = ref('卡片代码预览')
const codePreviewSubtitle = ref('')
const codePreviewCode = ref('')

function openCardCodePreview(card: CardListItem) {
  const code = (card.kind === 'web' ? card.motionCanvasCode : card.threeCode)?.trim()
  if (!code) {
    toast.push('info', '该卡片暂无代码')
    return
  }
  codePreviewTitle.value = card.kind === 'web' ? 'Motion Canvas 代码预览' : 'Three.js 3D 代码预览'
  codePreviewSubtitle.value = card.title || ''
  codePreviewCode.value = code
  codePreviewOpen.value = true
}

function isHtmlText(raw?: string): boolean {
  return Boolean(raw && /<[a-z][\s\S]*>/i.test(raw))
}

let internalSyncing = false

watch(
  () => props.data.widgets?.cardListJson,
  (raw) => {
    if (internalSyncing) return
    const next = parseCardListData(raw)
    workspace.value = next
    if (!next.chapters.some((c) => c.id === activeChapterId.value)) {
      activeChapterId.value = next.chapters[0]?.id || ''
    }
    syncNodeSchemaOutput(next)
  },
)

onMounted(() => {
  syncNodeSchemaOutput(workspace.value)
})

function syncNodeSchemaOutput(data: CardListWorkspaceData) {
  const node = graph.nodes.find((n) => n.id === props.id)
  if (!node) return
  const schemaStr = JSON.stringify(buildWorkbenchSceneFromCardList(data), null, 2)
  node.data.outputs = { ...(node.data.outputs ?? {}), schema: schemaStr }
  node.data.previewText = `${data.name}（${data.chapters.length} 章 · ${data.cards.length} 张卡片）`
}

function persistWorkspace(next: CardListWorkspaceData) {
  workspace.value = next
  internalSyncing = true
  graph.updateWidget(props.id, 'cardListJson', JSON.stringify(next))
  internalSyncing = false
  syncNodeSchemaOutput(next)
}

const activeChapter = computed(
  () => workspace.value.chapters.find((c) => c.id === activeChapterId.value) ?? workspace.value.chapters[0],
)

const topCards = computed(() =>
  workspace.value.cards.filter((c) => c.chapterId === activeChapterId.value && c.position !== 'bottom'),
)

const bottomCards = computed(() =>
  workspace.value.cards.filter((c) => c.chapterId === activeChapterId.value && c.position === 'bottom'),
)

const cardBoxes = computed(() => [
  {
    position: 'top' as CardBoardPosition,
    label: '上盒子',
    toggleTitle: '移到下盒子',
    cards: topCards.value,
    columns: activeChapter.value?.topColumns ?? 0,
  },
  {
    position: 'bottom' as CardBoardPosition,
    label: '下盒子',
    toggleTitle: '移到上盒子',
    cards: bottomCards.value,
    columns: activeChapter.value?.bottomColumns ?? 0,
  },
])

const textModelGroups = computed(() => models.groupedModelsFor('text'))

const selectedModel = computed({
  get: () => {
    const saved = String(props.data.widgets?.model ?? '').trim()
    if (saved) return saved
    return textModelGroups.value[0]?.models[0]?.id ?? ''
  },
  set: (v: string) => graph.updateWidget(props.id, 'model', v),
})

const parallelTools = computed({
  get: () => props.data.widgets?.parallelTools === true,
  set: (v: boolean) => graph.updateWidget(props.id, 'parallelTools', v),
})

function resolveHandleText(handleId: string): string {
  const edges = graph.edges.filter((e) => e.target === props.id && e.targetHandle === handleId)
  const parts: string[] = []
  for (const edge of edges) {
    const src = graph.nodes.find((n) => n.id === edge.source)
    if (!src) continue
    const cached = collectCachedOutputs(src)
    const direct = edge.sourceHandle ? String(cached[edge.sourceHandle] ?? '').trim() : ''
    const fallback = String(cached.TEXT ?? cached.OUT ?? src.data.previewText ?? '').trim()
    const val = direct || fallback
    if (val) parts.push(val)
  }
  return parts.join('\n\n')
}

function buildCardListChatExtra() {
  return {
    cardList: {
      data: workspace.value,
      script: resolveHandleText('script'),
      prompt: resolveHandleText('prompt'),
    },
  }
}

function resolveMediaFullUrl(url?: string): string {
  if (!url) return ''
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  return `${cleanBaseUrl(settings.normalizedUrl)}${url.startsWith('/') ? '' : '/'}${url}`
}

function addChapter() {
  const idx = workspace.value.chapters.length + 1
  const id = `ch-${Date.now().toString(36)}`
  const next: CardListWorkspaceData = {
    ...workspace.value,
    chapters: [
      ...workspace.value.chapters,
      {
        id,
        shortLabel: `${String(idx).padStart(2, '0')} 新章节`,
        title: `第 ${idx} 章`,
        gapGrids: 4,
      },
    ],
  }
  persistWorkspace(next)
  activeChapterId.value = id
}

function renameActiveChapter(newTitle: string) {
  const ch = activeChapter.value
  if (!ch) return
  const trimmed = newTitle.trim()
  if (!trimmed) return
  const next: CardListWorkspaceData = {
    ...workspace.value,
    chapters: workspace.value.chapters.map((c) =>
      c.id === ch.id ? { ...c, title: trimmed, shortLabel: trimmed } : c,
    ),
  }
  persistWorkspace(next)
}

function setBoxColumns(position: CardBoardPosition, value: number) {
  const ch = activeChapter.value
  if (!ch) return
  const col = value >= 1 ? Math.floor(value) : undefined
  const next: CardListWorkspaceData = {
    ...workspace.value,
    chapters: workspace.value.chapters.map((c) =>
      c.id === ch.id
        ? position === 'top'
          ? { ...c, topColumns: col }
          : { ...c, bottomColumns: col }
        : c,
    ),
  }
  persistWorkspace(next)
}

async function removeChapter(chId: string) {
  if (workspace.value.chapters.length <= 1) {
    toast.push('error', '至少保留一个章节')
    return
  }
  const ch = workspace.value.chapters.find((c) => c.id === chId)
  if (!ch) return
  const ok = await confirm.ask({
    title: '删除章节',
    message: `确定删除章节「${ch.title || '未命名'}」？该章节下的卡片也会一并移除，且不可恢复。`,
    confirmLabel: '删除',
    danger: true,
  })
  if (!ok) return
  const nextChapters = workspace.value.chapters.filter((c) => c.id !== chId)
  const nextCards = workspace.value.cards.filter((c) => c.chapterId !== chId)
  persistWorkspace({ ...workspace.value, chapters: nextChapters, cards: nextCards })
  if (activeChapterId.value === chId) {
    activeChapterId.value = nextChapters[0]?.id || ''
  }
}

function addCard(kind: CardListKind, position: CardBoardPosition) {
  const chId = activeChapterId.value || workspace.value.chapters[0]?.id || 'ch-1'
  const id = `card-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
  const newCard: CardListItem = {
    id,
    chapterId: chId,
    position,
    kind,
    title: kind === 'web' ? '新建 Motion Canvas 网页卡' : '新建 Three.js 3D 卡',
    conclusion: '',
    motionCanvasCode: kind === 'web' ? DEFAULT_MOTION_CANVAS_CARD_CODE : '',
    durationSec: 4,
    darkFrame: true,
    htmlUrl: '',
    threeCode: kind === '3d' ? DEFAULT_THREE_CARD_CODE : '',
    locked: false,
  }
  persistWorkspace({
    ...workspace.value,
    cards: [...workspace.value.cards, newCard],
  })
  if (kind === 'web') {
    void compileWebCard(newCard.id)
  }
}

function toggleCardPosition(cardId: string) {
  persistWorkspace({
    ...workspace.value,
    cards: workspace.value.cards.map((c) =>
      c.id === cardId ? { ...c, position: c.position === 'top' ? 'bottom' : 'top' } : c,
    ),
  })
}

function toggleCardLock(cardId: string) {
  persistWorkspace({
    ...workspace.value,
    cards: workspace.value.cards.map((c) =>
      c.id === cardId ? { ...c, locked: !c.locked } : c,
    ),
  })
}

async function removeCard(cardId: string) {
  const card = workspace.value.cards.find((c) => c.id === cardId)
  if (!card) return
  const ok = await confirm.ask({
    title: '删除卡片',
    message: `确定删除卡片「${card.title || '未命名'}」？该操作不可恢复。`,
    confirmLabel: '删除',
    danger: true,
  })
  if (!ok) return
  persistWorkspace({
    ...workspace.value,
    cards: workspace.value.cards.filter((c) => c.id !== cardId),
  })
}

async function compileWebCard(cardId: string) {
  const card = workspace.value.cards.find((c) => c.id === cardId)
  if (!card || card.kind !== 'web' || !card.motionCanvasCode?.trim()) return
  compilingId.value = cardId
  try {
    const res = await fetch(`${cleanBaseUrl(settings.normalizedUrl)}/api/motion-canvas/bundle-html`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: card.title,
        width: 1280,
        height: 720,
        fps: 30,
        cardMode: true,
        scenes: [
          {
            id: card.id,
            name: card.title,
            shotType: 'canvas',
            code: card.motionCanvasCode,
            durationSec: card.durationSec || 4,
          },
        ],
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
    if (!res.ok || !data.url) {
      throw new Error(data.error || `编译失败 (${res.status})`)
    }
    persistWorkspace({
      ...workspace.value,
      cards: workspace.value.cards.map((c) => (c.id === cardId ? { ...c, htmlUrl: data.url! } : c)),
    })
  } catch (err) {
    toast.push('error', '网页卡编译失败', err instanceof Error ? err.message : String(err))
  } finally {
    compilingId.value = ''
  }
}

async function compileAllWebCards() {
  const webCards = workspace.value.cards.filter((c) => c.kind === 'web' && c.motionCanvasCode?.trim())
  if (webCards.length === 0) {
    toast.push('info', '当前没有需要编译的网页卡')
    return
  }
  compilingAll.value = true
  try {
    for (const c of webCards) {
      await compileWebCard(c.id)
    }
    toast.push('success', `已完成 ${webCards.length} 张网页卡编译`)
  } finally {
    compilingAll.value = false
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-1.5 flex min-h-0 flex-1 flex-col gap-2">
        <!-- 已连入工具条 -->
        <ReactToolList
          v-if="connectedTools.length > 0"
          :tools="connectedTools"
          :tool-badge-class="toolBadgeClass"
          :get-tool-note="getToolNote"
          :set-tool-note="setToolNote"
          :is-read-only="isToolReadOnly"
          :set-read-only="setToolReadOnly"
          :can-create-task="canCreateTask"
          :set-can-create-task="setCanCreateTask"
          :get-task-exclude-input-fields="getTaskExcludeInputFields"
          :set-task-exclude-input-fields="setTaskExcludeInputFields"
          :can-manage-json="canManageJson"
          :set-can-manage-json="setCanManageJson"
        />

        <!-- 对话模型选择 + 并发工具开关 -->
        <div
          class="nodrag nopan flex shrink-0 items-center gap-2 rounded-xl bg-[var(--overlay-faint)] px-2.5 py-1.5"
          @mousedown.stop
        >
          <span class="shrink-0 text-[10.5px] text-ui-400">对话模型</span>
          <select
            v-model="selectedModel"
            class="field h-[24px] min-w-0 flex-1 px-1.5 text-[11px] text-ui-200"
            title="选择用于规划和生成卡片的对话模型"
          >
            <optgroup v-for="group in textModelGroups" :key="group.id" :label="group.name">
              <option v-for="m in group.models" :key="m.id" :value="m.id">
                {{ m.name || m.id }}
              </option>
            </optgroup>
          </select>
          <label
            class="flex shrink-0 cursor-pointer items-center gap-1.5 text-[10.5px] text-ui-300 select-none"
            title="开启后允许同轮并发调用多个工具并启用并发子任务；关闭则严格串行执行"
          >
            <span>并发工具</span>
            <a-switch v-model:checked="parallelTools" size="small" />
          </label>
        </div>

        <!-- 上半区：AI 智能体对话区 -->
        <div class="nodrag nopan h-[230px] shrink-0 overflow-hidden rounded-xl bg-[var(--overlay-faint)]">
          <AgentChatPanel
            :node-id="id"
            :node-title="data.title"
            :data="data"
            :model="selectedModel"
            compact
            placeholder="对智能体发指令（如：按文案规划 2 个章节，网页卡用 Motion Canvas，对比数据用 Three.js 3D 卡）…"
            empty-title="3D 信息图卡片智能体已就绪"
            empty-sub="支持按章节与上下盒子批量生成 Motion Canvas 网页卡与 Three.js 3D 卡"
            :extra-payload="buildCardListChatExtra"
          />
        </div>

        <!-- 下半区：章节切换 + 上下盒子卡片列表 -->
        <div class="nodrag nopan flex min-h-0 flex-1 flex-col gap-2">
          <!-- 章节导航条 -->
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <div class="flex flex-wrap items-center gap-1">
              <button
                v-for="ch in workspace.chapters"
                :key="ch.id"
                type="button"
                class="flex h-6 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-medium transition"
                :class="
                  activeChapterId === ch.id
                    ? 'bg-accent/20 text-accent-hi'
                    : 'bg-[var(--overlay-faint)] text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-200'
                "
                @click="activeChapterId = ch.id"
              >
                <span class="max-w-[110px] truncate">{{ ch.shortLabel }}</span>
              </button>
              <a-button size="small" type="text" @click="addChapter">
                <Plus :size="12" />
                <span>章节</span>
              </a-button>
            </div>

            <div class="flex items-center gap-1">
              <a-button
                size="small"
                :loading="compilingAll"
                @click="compileAllWebCards"
              >
                <Sparkles v-if="!compilingAll" :size="11" />
                <span>编译网页卡</span>
              </a-button>
              <a-button
                v-if="activeChapter && workspace.chapters.length > 1"
                size="small"
                type="text"
                class="px-1"
                danger
                title="删除当前章节"
                @click="removeChapter(activeChapter.id)"
              >
                <Trash2 :size="12" />
              </a-button>
            </div>
          </div>

          <!-- 当前章节标题行内编辑 -->
          <div v-if="activeChapter" class="flex items-center gap-2">
            <a-input
              size="small"
              class="min-w-0 flex-1"
              :value="activeChapter.title"
              placeholder="当前章节标题"
              @change="(e: Event) => renameActiveChapter((e.target as HTMLInputElement).value)"
            />
          </div>

          <!-- 上盒子 / 下盒子卡片分组 -->
          <div class="grid min-h-0 flex-1 grid-cols-2 gap-2 overflow-y-auto pr-0.5">
            <div
              v-for="box in cardBoxes"
              :key="box.position"
              class="flex flex-col gap-2 rounded-xl bg-[var(--overlay-faint)] p-2"
            >
              <!-- 盒子顶部栏 -->
              <div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-1.5">
                  <span class="text-[11px] font-medium text-ui-300">{{ box.label }}（{{ box.cards.length }}）</span>
                  <select
                    :value="box.columns"
                    class="nodrag nopan field h-[20px] w-[68px] shrink-0 px-1 text-[9.5px] text-ui-300"
                    title="设置该盒子在 3D 工作台中的列数"
                    @mousedown.stop
                    @change="(e) => setBoxColumns(box.position, Number((e.target as HTMLSelectElement).value))"
                  >
                    <option :value="0">自动列</option>
                    <option :value="1">1列</option>
                    <option :value="2">2列</option>
                    <option :value="3">3列</option>
                    <option :value="4">4列</option>
                  </select>
                </div>
                <div class="flex items-center gap-1">
                  <a-button size="small" type="text" @click="addCard('web', box.position)">
                    <Film :size="11" />
                    <span>网页卡</span>
                  </a-button>
                  <a-button size="small" type="text" @click="addCard('3d', box.position)">
                    <Box :size="11" />
                    <span>3D卡</span>
                  </a-button>
                </div>
              </div>

              <div v-if="box.cards.length === 0" class="py-6 text-center text-[11px] text-ui-500">
                暂无卡片
              </div>

              <!-- 列表直接渲染完整卡片（默认显示静态画面，鼠标移入单张卡片时恢复动画播放） -->
              <div
                v-for="card in box.cards"
                :key="card.id"
                class="flex flex-col gap-1"
                @mouseenter="onCardMouseEnter(card)"
                @mouseleave="onCardMouseLeave(card)"
              >
                <!-- 4:3 完整卡片预览 -->
                <div class="grid aspect-[4/3] w-full grid-rows-[1.5fr_9fr_1.5fr] rounded-lg bg-white p-2.5 text-slate-900">
                  <!-- 上区 -->
                  <div class="flex items-center overflow-hidden">
                    <div v-if="isHtmlText(card.title)" class="w-full text-[11px] leading-tight" v-html="card.title" />
                    <div v-else class="truncate text-[12px] font-extrabold text-slate-900">
                      {{ card.title }}
                    </div>
                  </div>

                  <!-- 中区：默认定格静态画面，鼠标移入后自动播放动效/3D 旋转 -->
                  <div class="relative h-full w-full overflow-hidden rounded-lg bg-slate-100">
                    <iframe
                      v-if="card.kind === 'web' && card.htmlUrl"
                      :ref="(el) => setWebIframeRef(card.id, el)"
                      :src="resolveMediaFullUrl(card.htmlUrl)"
                      class="pointer-events-none h-full w-full border-0"
                      @load="onWebCardIframeLoad(card.id)"
                    />
                    <ThreeCardThumb
                      v-else-if="card.kind === '3d'"
                      :code="card.threeCode || DEFAULT_THREE_CARD_CODE"
                      :active="hoveredCardId === card.id"
                    />
                    <button
                      v-else
                      type="button"
                      class="flex h-full w-full items-center justify-center text-[10px] text-slate-500 transition hover:bg-slate-200/70"
                      :disabled="compilingId === card.id"
                      @click="compileWebCard(card.id)"
                    >
                      {{ compilingId === card.id ? '正在编译动效...' : '点击编译网页卡' }}
                    </button>
                  </div>

                  <!-- 下区 -->
                  <div class="flex items-center justify-center overflow-hidden">
                    <div v-if="isHtmlText(card.conclusion)" class="w-full text-center text-[11px] leading-tight" v-html="card.conclusion" />
                    <div v-else class="truncate text-[11px] font-bold text-slate-800">
                      {{ card.conclusion }}
                    </div>
                  </div>
                </div>

                <!-- 卡片底部精简操作条 -->
                <div class="flex items-center justify-between gap-1">
                  <span class="rounded bg-black/30 px-1.5 py-0.5 text-[9.5px] text-ui-300">
                    {{ card.kind === 'web' ? 'Motion Canvas' : 'Three.js 3D' }}
                  </span>
                  <div class="flex shrink-0 items-center gap-0.5">
                    <a-button size="small" type="text" class="px-1" :title="box.toggleTitle" @click="toggleCardPosition(card.id)">
                      <ArrowDownUp :size="11" />
                    </a-button>
                    <a-button size="small" type="text" class="px-1" :title="card.locked ? '解锁' : '锁定'" @click="toggleCardLock(card.id)">
                      <Lock v-if="card.locked" :size="11" />
                      <Unlock v-else :size="11" />
                    </a-button>
                    <a-button size="small" type="text" class="px-1" title="查看代码" @click="openCardCodePreview(card)">
                      <FileCode2 :size="11" />
                    </a-button>
                    <a-button size="small" type="text" class="px-1" danger title="删除" @click="removeCard(card.id)">
                      <Trash2 :size="11" />
                    </a-button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 卡片代码只读预览弹窗（全局仅需一个实例） -->
    <CodePreviewDialog
      v-model:open="codePreviewOpen"
      :title="codePreviewTitle"
      :subtitle="codePreviewSubtitle"
      :code="codePreviewCode"
    />
  </BaseNode>
</template>
