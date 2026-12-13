<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  ArrowDownUp,
  Box,
  Code2,
  Eye,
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

// 单卡代码编辑弹窗
const editorOpen = ref(false)
const editingCardId = ref('')
const draftTitle = ref('')
const draftConclusion = ref('')
const draftKind = ref<CardListKind>('web')
const draftPosition = ref<CardBoardPosition>('top')
const draftMotionCode = ref('')
const draftDurationSec = ref(4)
const draftDarkFrame = ref(true)
const draftThreeCode = ref('')
const draftHtmlUrl = ref('')
const compilingPreview = ref(false)

// 独立预览弹窗
const previewModalOpen = ref(false)
const previewCard = ref<CardListItem | null>(null)

function isHtmlText(raw?: string): boolean {
  return Boolean(raw && /<[a-z][\s\S]*>/i.test(raw))
}

function stripHtmlTags(raw?: string): string {
  return (raw || '').replace(/<[^>]+>/g, '').trim()
}

function openCardPreview(card: CardListItem) {
  previewCard.value = card
  previewModalOpen.value = true
}

async function compileDraftWebPreview() {
  if (draftKind.value !== 'web' || !draftMotionCode.value.trim()) return
  compilingPreview.value = true
  try {
    const res = await fetch(`${cleanBaseUrl(settings.normalizedUrl)}/api/motion-canvas/bundle-html`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: stripHtmlTags(draftTitle.value) || '网页卡预览',
        width: 1280,
        height: 720,
        fps: 30,
        cardMode: true,
        scenes: [
          {
            id: editingCardId.value || 'draft',
            name: stripHtmlTags(draftTitle.value) || 'draft',
            shotType: 'canvas',
            code: draftMotionCode.value,
            durationSec: draftDurationSec.value || 4,
          },
        ],
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
    if (!res.ok || !data.url) throw new Error(data.error || `编译失败 (${res.status})`)
    draftHtmlUrl.value = data.url
  } catch (err) {
    toast.push('error', '编译预览失败', err instanceof Error ? err.message : String(err))
  } finally {
    compilingPreview.value = false
  }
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

async function removeChapter(chId: string) {
  if (workspace.value.chapters.length <= 1) {
    toast.push('error', '至少保留一个章节')
    return
  }
  const ok = await confirm.ask({
    title: '删除该章节？',
    message: '删除后该章节下的卡片也会一并移除。',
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

function removeCard(cardId: string) {
  persistWorkspace({
    ...workspace.value,
    cards: workspace.value.cards.filter((c) => c.id !== cardId),
  })
}

function openCardEditor(card: CardListItem) {
  editingCardId.value = card.id
  draftTitle.value = card.title || ''
  draftConclusion.value = card.conclusion || ''
  draftKind.value = card.kind
  draftPosition.value = card.position
  draftMotionCode.value = card.motionCanvasCode || DEFAULT_MOTION_CANVAS_CARD_CODE
  draftDurationSec.value = card.durationSec || 4
  draftDarkFrame.value = card.darkFrame !== false
  draftThreeCode.value = card.threeCode || DEFAULT_THREE_CARD_CODE
  draftHtmlUrl.value = card.htmlUrl || ''
  editorOpen.value = true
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

async function saveCardEditor() {
  const id = editingCardId.value
  const prev = workspace.value.cards.find((c) => c.id === id)
  if (!prev) return
  const codeChanged = draftKind.value === 'web' && draftMotionCode.value !== (prev.motionCanvasCode || '')
  persistWorkspace({
    ...workspace.value,
    cards: workspace.value.cards.map((c) =>
      c.id === id
        ? {
            ...c,
            title: draftTitle.value.trim() || '未命名卡片',
            conclusion: draftConclusion.value.trim(),
            kind: draftKind.value,
            position: draftPosition.value,
            motionCanvasCode: draftKind.value === 'web' ? draftMotionCode.value : c.motionCanvasCode,
            durationSec: draftDurationSec.value || 4,
            darkFrame: draftDarkFrame.value,
            htmlUrl: draftHtmlUrl.value || (codeChanged ? '' : c.htmlUrl),
            threeCode: draftKind.value === '3d' ? draftThreeCode.value : c.threeCode,
          }
        : c,
    ),
  })
  editorOpen.value = false
  if (draftKind.value === 'web' && (codeChanged || !prev.htmlUrl)) {
    await compileWebCard(id)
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
            placeholder="对智能体发指令（如：按文案规划 2 个章节，网页卡用 Motion Canvas，对比数据用 CSS 3D 卡）…"
            empty-title="3D 信息图卡片智能体已就绪"
            empty-sub="支持按章节与上下盒子批量生成 Motion Canvas 网页卡与纯 CSS 3D 卡"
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
              :value="activeChapter.title"
              placeholder="当前章节标题"
              @change="(e: Event) => renameActiveChapter((e.target as HTMLInputElement).value)"
            />
          </div>

          <!-- 上盒子 / 下盒子卡片分组 -->
          <div class="grid min-h-0 flex-1 grid-cols-2 gap-2 overflow-y-auto pr-0.5">
            <!-- 上盒子 -->
            <div class="flex flex-col gap-1.5 rounded-xl bg-[var(--overlay-faint)] p-2">
              <div class="flex items-center justify-between">
                <span class="text-[11px] font-medium text-ui-300">上盒子（{{ topCards.length }}）</span>
                <div class="flex items-center gap-1">
                  <a-button size="small" type="text" @click="addCard('web', 'top')">
                    <Film :size="11" />
                    <span>网页卡</span>
                  </a-button>
                  <a-button size="small" type="text" @click="addCard('3d', 'top')">
                    <Box :size="11" />
                    <span>3D卡</span>
                  </a-button>
                </div>
              </div>

              <div v-if="topCards.length === 0" class="py-6 text-center text-[11px] text-ui-500">
                暂无卡片
              </div>

              <div
                v-for="card in topCards"
                :key="card.id"
                class="flex flex-col gap-1.5 rounded-lg bg-[var(--overlay-soft)] p-2"
              >
                <!-- 卡片缩略预览 -->
                <div class="relative aspect-video w-full overflow-hidden rounded-md bg-black/25">
                  <iframe
                    v-if="card.kind === 'web' && card.htmlUrl"
                    :src="resolveMediaFullUrl(card.htmlUrl)"
                    class="pointer-events-none h-full w-full border-0"
                  />
                  <ThreeCardThumb
                    v-else-if="card.kind === '3d'"
                    :code="card.threeCode || DEFAULT_THREE_CARD_CODE"
                  />
                  <div
                    v-else
                    class="flex h-full w-full items-center justify-center text-[10px] text-ui-400"
                  >
                    {{ compilingId === card.id ? '正在编译动效...' : '点击编辑或编译网页卡' }}
                  </div>
                  <span
                    class="absolute left-1.5 top-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[9px] text-white"
                  >
                    {{ card.kind === 'web' ? 'Motion Canvas' : 'Three.js 3D' }}
                  </span>
                </div>

                <!-- 卡片标题与操作 -->
                <div class="flex items-center justify-between gap-1">
                  <span class="truncate text-[11px] font-medium text-ui-100" :title="stripHtmlTags(card.title)">
                    {{ stripHtmlTags(card.title) || '未命名卡片' }}
                  </span>
                  <div class="flex shrink-0 items-center gap-0.5">
                    <a-button size="small" type="text" title="预览整张卡片" @click="openCardPreview(card)">
                      <Eye :size="11" />
                    </a-button>
                    <a-button size="small" type="text" title="编辑代码与内容" @click="openCardEditor(card)">
                      <Code2 :size="11" />
                    </a-button>
                    <a-button size="small" type="text" title="移到下盒子" @click="toggleCardPosition(card.id)">
                      <ArrowDownUp :size="11" />
                    </a-button>
                    <a-button size="small" type="text" :title="card.locked ? '解锁' : '锁定'" @click="toggleCardLock(card.id)">
                      <Lock v-if="card.locked" :size="11" />
                      <Unlock v-else :size="11" />
                    </a-button>
                    <a-button size="small" type="text" danger title="删除" @click="removeCard(card.id)">
                      <Trash2 :size="11" />
                    </a-button>
                  </div>
                </div>
              </div>
            </div>

            <!-- 下盒子 -->
            <div class="flex flex-col gap-1.5 rounded-xl bg-[var(--overlay-faint)] p-2">
              <div class="flex items-center justify-between">
                <span class="text-[11px] font-medium text-ui-300">下盒子（{{ bottomCards.length }}）</span>
                <div class="flex items-center gap-1">
                  <a-button size="small" type="text" @click="addCard('web', 'bottom')">
                    <Film :size="11" />
                    <span>网页卡</span>
                  </a-button>
                  <a-button size="small" type="text" @click="addCard('3d', 'bottom')">
                    <Box :size="11" />
                    <span>3D卡</span>
                  </a-button>
                </div>
              </div>

              <div v-if="bottomCards.length === 0" class="py-6 text-center text-[11px] text-ui-500">
                暂无卡片
              </div>

              <div
                v-for="card in bottomCards"
                :key="card.id"
                class="flex flex-col gap-1.5 rounded-lg bg-[var(--overlay-soft)] p-2"
              >
                <div class="relative aspect-video w-full overflow-hidden rounded-md bg-black/25">
                  <iframe
                    v-if="card.kind === 'web' && card.htmlUrl"
                    :src="resolveMediaFullUrl(card.htmlUrl)"
                    class="pointer-events-none h-full w-full border-0"
                  />
                  <ThreeCardThumb
                    v-else-if="card.kind === '3d'"
                    :code="card.threeCode || DEFAULT_THREE_CARD_CODE"
                  />
                  <div
                    v-else
                    class="flex h-full w-full items-center justify-center text-[10px] text-ui-400"
                  >
                    {{ compilingId === card.id ? '正在编译动效...' : '点击编辑或编译网页卡' }}
                  </div>
                  <span
                    class="absolute left-1.5 top-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[9px] text-white"
                  >
                    {{ card.kind === 'web' ? 'Motion Canvas' : 'Three.js 3D' }}
                  </span>
                </div>

                <div class="flex items-center justify-between gap-1">
                  <span class="truncate text-[11px] font-medium text-ui-100" :title="stripHtmlTags(card.title)">
                    {{ stripHtmlTags(card.title) || '未命名卡片' }}
                  </span>
                  <div class="flex shrink-0 items-center gap-0.5">
                    <a-button size="small" type="text" title="预览整张卡片" @click="openCardPreview(card)">
                      <Eye :size="11" />
                    </a-button>
                    <a-button size="small" type="text" title="编辑代码与内容" @click="openCardEditor(card)">
                      <Code2 :size="11" />
                    </a-button>
                    <a-button size="small" type="text" title="移到上盒子" @click="toggleCardPosition(card.id)">
                      <ArrowDownUp :size="11" />
                    </a-button>
                    <a-button size="small" type="text" :title="card.locked ? '解锁' : '锁定'" @click="toggleCardLock(card.id)">
                      <Lock v-if="card.locked" :size="11" />
                      <Unlock v-else :size="11" />
                    </a-button>
                    <a-button size="small" type="text" danger title="删除" @click="removeCard(card.id)">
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
  </BaseNode>

  <!-- 单卡代码与属性编辑弹窗（左编辑 + 右实时预览，无冗余预选项） -->
  <a-modal
    v-model:open="editorOpen"
    :width="980"
    title="编辑卡片"
    centered
    ok-text="保存并同步"
    cancel-text="取消"
    @ok="saveCardEditor"
  >
    <div class="grid grid-cols-[minmax(0,1fr)_360px] gap-4 pt-1">
      <!-- 左侧：编辑区 -->
      <div class="flex min-w-0 flex-col gap-2.5">
        <a-textarea
          v-model:value="draftTitle"
          :rows="2"
          class="mono text-[12px]"
          placeholder="上区内容（可直接写文字或 HTML）"
        />

        <div class="flex flex-wrap items-center gap-2.5 text-[12px]">
          <a-radio-group v-model:value="draftKind" size="small" button-style="solid">
            <a-radio-button value="web">网页卡（Motion Canvas）</a-radio-button>
            <a-radio-button value="3d">3D 卡（Three.js）</a-radio-button>
          </a-radio-group>

          <a-radio-group v-model:value="draftPosition" size="small">
            <a-radio-button value="top">上盒子</a-radio-button>
            <a-radio-button value="bottom">下盒子</a-radio-button>
          </a-radio-group>

          <template v-if="draftKind === 'web'">
            <label class="flex items-center gap-1.5">
              <span>时长(s)</span>
              <a-input-number v-model:value="draftDurationSec" size="small" :min="1" :max="60" class="w-16" />
            </label>
            <label class="flex items-center gap-1.5">
              <a-switch v-model:checked="draftDarkFrame" size="small" />
              <span>深色外壳</span>
            </label>
            <a-button size="small" :loading="compilingPreview" @click="compileDraftWebPreview">
              <Sparkles v-if="!compilingPreview" :size="11" />
              <span>编译预览</span>
            </a-button>
          </template>
        </div>

        <a-textarea
          v-if="draftKind === 'web'"
          v-model:value="draftMotionCode"
          :rows="11"
          class="mono text-[12px]"
          placeholder="输入 Motion Canvas 2D 场景代码..."
        />
        <a-textarea
          v-else
          v-model:value="draftThreeCode"
          :rows="11"
          class="mono text-[12px]"
          placeholder="输入 Three.js 场景代码（XY 为平面，+Z 为高度）..."
        />

        <a-textarea
          v-model:value="draftConclusion"
          :rows="2"
          class="mono text-[12px]"
          placeholder="下区内容（可直接写文字或 HTML，留空不显示）"
        />
      </div>

      <!-- 右侧：4:3 完整卡片实时预览（上区 + 中区 + 下区） -->
      <div class="flex flex-col gap-2">
        <span class="text-[11px] font-medium text-ui-400">卡片实时预览</span>
        <div class="grid aspect-[4/3] w-full grid-rows-[1.5fr_9fr_1.5fr] rounded-2xl bg-white p-3 text-slate-900 shadow-sm">
          <!-- 上区预览 -->
          <div class="flex items-center overflow-hidden">
            <div v-if="isHtmlText(draftTitle)" class="w-full" v-html="draftTitle" />
            <div v-else class="truncate text-[14px] font-extrabold text-slate-900">
              {{ draftTitle }}
            </div>
          </div>

          <!-- 中区预览 -->
          <div class="relative h-full w-full overflow-hidden rounded-xl bg-slate-100">
            <iframe
              v-if="draftKind === 'web' && draftHtmlUrl"
              :src="resolveMediaFullUrl(draftHtmlUrl)"
              class="h-full w-full border-0"
            />
            <div
              v-else-if="draftKind === 'web'"
              class="flex h-full w-full items-center justify-center text-[11px] text-slate-400"
            >
              点击「编译预览」查看 Motion Canvas 动效
            </div>
            <ThreeCardThumb
              v-else
              :code="draftThreeCode || DEFAULT_THREE_CARD_CODE"
            />
          </div>

          <!-- 下区预览 -->
          <div class="flex items-center justify-center overflow-hidden">
            <div v-if="isHtmlText(draftConclusion)" class="w-full text-center" v-html="draftConclusion" />
            <div v-else class="truncate text-[13px] font-bold text-slate-800">
              {{ draftConclusion }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </a-modal>

  <!-- 卡片大图预览弹窗 -->
  <a-modal
    v-model:open="previewModalOpen"
    :width="680"
    :title="stripHtmlTags(previewCard?.title) || '卡片预览'"
    centered
    :footer="null"
    :destroy-on-close="true"
  >
    <div
      v-if="previewCard"
      class="grid aspect-[4/3] w-full grid-rows-[1.5fr_9fr_1.5fr] rounded-2xl bg-white p-4 text-slate-900"
    >
      <div class="flex items-center overflow-hidden">
        <div v-if="isHtmlText(previewCard.title)" class="w-full" v-html="previewCard.title" />
        <div v-else class="truncate text-[18px] font-extrabold text-slate-900">
          {{ previewCard.title }}
        </div>
      </div>

      <div class="relative h-full w-full overflow-hidden rounded-xl bg-slate-100">
        <iframe
          v-if="previewCard.kind === 'web' && previewCard.htmlUrl"
          :src="resolveMediaFullUrl(previewCard.htmlUrl)"
          class="h-full w-full border-0"
        />
        <div
          v-else-if="previewCard.kind === 'web'"
          class="flex h-full w-full items-center justify-center text-[12px] text-slate-400"
        >
          请先编译网页卡
        </div>
        <ThreeCardThumb
          v-else
          :code="previewCard.threeCode || DEFAULT_THREE_CARD_CODE"
        />
      </div>

      <div class="flex items-center justify-center overflow-hidden">
        <div v-if="isHtmlText(previewCard.conclusion)" class="w-full text-center" v-html="previewCard.conclusion" />
        <div v-else class="truncate text-[16px] font-bold text-slate-800">
          {{ previewCard.conclusion }}
        </div>
      </div>
    </div>
  </a-modal>
</template>
