<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  ArrowDownUp,
  Box,
  Code2,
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
  DEFAULT_CSS3D_CSS,
  DEFAULT_CSS3D_HTML,
  DEFAULT_MOTION_CANVAS_CARD_CODE,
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
const draftCss3dHtml = ref('')
const draftCss3dCss = ref('')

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

function buildCss3dPreviewDoc(card: CardListItem): string {
  const html = card.css3dHtml || DEFAULT_CSS3D_HTML
  const css = card.css3dCss || DEFAULT_CSS3D_CSS
  const primitiveCss = `
.cf-3d-row{position:relative;width:100%;height:100%;display:flex;align-items:flex-end;justify-content:center;gap:48px;padding:16px 20px 28px;transform-style:preserve-3d}
.cf-3d-grid{position:relative;width:100%;height:100%;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:22px;padding:18px;transform-style:preserve-3d}
.cf-stack{position:relative;width:280px;height:165px;transform-style:preserve-3d}
.cf-pillar,.cf-block,.cf-layer{position:relative;transform-style:preserve-3d;--h:80px;--z:0px;--r:14px;--c-side:linear-gradient(115deg,#16181c 0%,#2d3138 28%,#101216 100%);--c-top:linear-gradient(145deg,#32363d 0%,#1d2024 100%);--c-ring:rgba(255,255,255,.16);--c-shadow:rgba(15,23,42,.32)}
.cf-pillar{width:92px;height:92px}.cf-block{min-width:104px;min-height:70px;--h:40px}.cf-layer{position:absolute;inset:0;--h:16px;transform:translateZ(var(--z))}
[data-theme="emerald"]{--c-side:linear-gradient(115deg,#0d7353 0%,#1eb988 28%,#0b6649 100%);--c-top:linear-gradient(145deg,#22c593 0%,#128e67 100%);--c-ring:rgba(255,255,255,.28);--c-shadow:rgba(16,185,129,.36)}
[data-theme="blue"]{--c-side:linear-gradient(115deg,#1d4ed8 0%,#3b82f6 28%,#1e40af 100%);--c-top:linear-gradient(145deg,#60a5fa 0%,#2563eb 100%);--c-ring:rgba(255,255,255,.28);--c-shadow:rgba(37,99,235,.34)}
[data-theme="amber"]{--c-side:linear-gradient(115deg,#b45309 0%,#f59e0b 28%,#92400e 100%);--c-top:linear-gradient(145deg,#fbbf24 0%,#d97706 100%);--c-ring:rgba(255,255,255,.3);--c-shadow:rgba(217,119,6,.34)}
[data-theme="violet"]{--c-side:linear-gradient(115deg,#5b21b6 0%,#8b5cf6 28%,#4c1d95 100%);--c-top:linear-gradient(145deg,#a78bfa 0%,#7c3aed 100%);--c-ring:rgba(255,255,255,.28);--c-shadow:rgba(124,58,237,.34)}
[data-theme="rose"]{--c-side:linear-gradient(115deg,#be123c 0%,#f43f5e 28%,#9f1239 100%);--c-top:linear-gradient(145deg,#fb7185 0%,#e11d48 100%);--c-ring:rgba(255,255,255,.28);--c-shadow:rgba(225,29,72,.34)}
.cf-3d-shadow{position:absolute;inset:-4px;border-radius:16px;background:var(--c-shadow);opacity:.5;filter:blur(8px);transform:translateZ(1px) translate(8px,12px)}
.cf-3d-slices{position:absolute;inset:0;transform-style:preserve-3d}.cf-3d-slices i{position:absolute;inset:0;border-radius:var(--r);background:var(--c-side)}
.cf-3d-cap{position:absolute;inset:0;border-radius:var(--r);background:var(--c-top);box-shadow:inset 0 0 0 1.5px var(--c-ring);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:6px;text-align:center;transform:translateZ(var(--h))}
.cf-3d-cap b{font-family:ui-monospace,monospace;font-size:20px;font-weight:800;line-height:1.08}.cf-3d-cap span{font-size:11px;font-weight:600;opacity:.9}`
  const hydrateScript = `<script>document.querySelectorAll('.cf-pillar,.cf-block,.cf-layer').forEach(el=>{const isL=el.classList.contains('cf-layer');const defH=isL?16:el.classList.contains('cf-block')?40:80;const h=Number(el.dataset.h)||defH;el.style.setProperty('--h',h+'px');if(el.dataset.z!==undefined)el.style.setProperty('--z',Number(el.dataset.z)+'px');const n=isL?8:18;const raw=el.innerHTML;el.innerHTML='';if(!isL||Number(el.dataset.z||0)<=24){const s=document.createElement('div');s.className='cf-3d-shadow';el.appendChild(s)}const sl=document.createElement('div');sl.className='cf-3d-slices';for(let i=0;i<n;i++){const d=document.createElement('i');d.style.transform='translateZ('+(h*i/n).toFixed(2)+'px)';sl.appendChild(d)}el.appendChild(sl);const cap=document.createElement('div');cap.className='cf-3d-cap';cap.innerHTML=raw;el.appendChild(cap)});<\/script>`
  return `<!doctype html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box;margin:0;padding:0}html,body{width:100%;height:100%;overflow:hidden;background:#f8fafc;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;perspective:900px}.wrap{width:100%;height:100%;transform:rotateX(36deg) scale(0.68);transform-style:preserve-3d;display:flex;align-items:center;justify-content:center}${primitiveCss}\n${css}</style></head><body><div class="wrap">${html}</div>${hydrateScript}</body></html>`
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
    title: kind === 'web' ? '新建 Motion Canvas 网页卡' : '新建 CSS 3D 卡',
    conclusion: '',
    motionCanvasCode: kind === 'web' ? DEFAULT_MOTION_CANVAS_CARD_CODE : '',
    durationSec: 4,
    darkFrame: true,
    htmlUrl: '',
    css3dHtml: kind === '3d' ? DEFAULT_CSS3D_HTML : '',
    css3dCss: kind === '3d' ? DEFAULT_CSS3D_CSS : '',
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
  draftTitle.value = card.title
  draftConclusion.value = card.conclusion || ''
  draftKind.value = card.kind
  draftPosition.value = card.position
  draftMotionCode.value = card.motionCanvasCode || DEFAULT_MOTION_CANVAS_CARD_CODE
  draftDurationSec.value = card.durationSec || 4
  draftDarkFrame.value = card.darkFrame !== false
  draftCss3dHtml.value = card.css3dHtml || DEFAULT_CSS3D_HTML
  draftCss3dCss.value = card.css3dCss || DEFAULT_CSS3D_CSS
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
            htmlUrl: codeChanged ? '' : c.htmlUrl,
            css3dHtml: draftKind.value === '3d' ? draftCss3dHtml.value : c.css3dHtml,
            css3dCss: draftKind.value === '3d' ? draftCss3dCss.value : c.css3dCss,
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
                  <iframe
                    v-else-if="card.kind === '3d'"
                    :srcdoc="buildCss3dPreviewDoc(card)"
                    class="pointer-events-none h-full w-full border-0"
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
                    {{ card.kind === 'web' ? 'Motion Canvas' : 'CSS 3D' }}
                  </span>
                </div>

                <!-- 卡片标题与操作 -->
                <div class="flex items-center justify-between gap-1">
                  <span class="truncate text-[11px] font-medium text-ui-100" :title="card.title">
                    {{ card.title }}
                  </span>
                  <div class="flex shrink-0 items-center gap-0.5">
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
                  <iframe
                    v-else-if="card.kind === '3d'"
                    :srcdoc="buildCss3dPreviewDoc(card)"
                    class="pointer-events-none h-full w-full border-0"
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
                    {{ card.kind === 'web' ? 'Motion Canvas' : 'CSS 3D' }}
                  </span>
                </div>

                <div class="flex items-center justify-between gap-1">
                  <span class="truncate text-[11px] font-medium text-ui-100" :title="card.title">
                    {{ card.title }}
                  </span>
                  <div class="flex shrink-0 items-center gap-0.5">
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

  <!-- 单卡代码与属性编辑弹窗 -->
  <a-modal
    v-model:open="editorOpen"
    :width="760"
    title="编辑卡片"
    centered
    ok-text="保存并同步"
    cancel-text="取消"
    @ok="saveCardEditor"
  >
    <div class="flex flex-col gap-3 pt-1">
      <div class="grid grid-cols-2 gap-2">
        <a-input v-model:value="draftTitle" placeholder="卡片上区标题" />
        <a-input v-model:value="draftConclusion" placeholder="卡片下区结论说明（可选）" />
      </div>

      <div class="flex flex-wrap items-center gap-3 text-[12px]">
        <a-radio-group v-model:value="draftKind" size="small" button-style="solid">
          <a-radio-button value="web">网页卡（Motion Canvas）</a-radio-button>
          <a-radio-button value="3d">3D 卡（纯 CSS 3D）</a-radio-button>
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
        </template>
      </div>

      <!-- Motion Canvas 代码 -->
      <template v-if="draftKind === 'web'">
        <a-textarea
          v-model:value="draftMotionCode"
          :rows="14"
          class="mono text-[12px]"
          placeholder="输入 Motion Canvas 2D 场景代码..."
        />
      </template>

      <!-- 纯 CSS 3D HTML + CSS -->
      <template v-else>
        <div class="grid grid-cols-2 gap-2">
          <div class="flex flex-col gap-1">
            <span class="text-[11px] text-ui-400">HTML 结构</span>
            <a-textarea
              v-model:value="draftCss3dHtml"
              :rows="13"
              class="mono text-[12px]"
              placeholder="输入 HTML 结构..."
            />
          </div>
          <div class="flex flex-col gap-1">
            <span class="text-[11px] text-ui-400">CSS 3D 样式</span>
            <a-textarea
              v-model:value="draftCss3dCss"
              :rows="13"
              class="mono text-[12px]"
              placeholder="输入 CSS 3D 样式..."
            />
          </div>
        </div>
      </template>
    </div>
  </a-modal>
</template>
