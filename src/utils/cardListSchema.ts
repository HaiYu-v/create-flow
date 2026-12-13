import type { CardChapterItem, CardListItem, CardListWorkspaceData } from '@/types/cardList'

export const DEFAULT_MOTION_CANVAS_CARD_CODE = `import { makeScene2D, Rect, Txt } from '@motion-canvas/2d';
import { createRef, easeOutCubic, waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  view.fill('#0f172a');
  const card = createRef<Rect>();
  const title = createRef<Txt>();
  view.add(
    <Rect
      ref={card}
      width={920}
      height={420}
      radius={28}
      fill="#1e293b"
      stroke="#38bdf8"
      lineWidth={3}
      scale={0.88}
      opacity={0}
      layout
      direction="column"
      alignItems="center"
      justifyContent="center"
      gap={20}
    >
      <Txt ref={title} text="Motion Canvas 网页卡" fontSize={54} fontWeight={700} fill="#f8fafc" />
      <Txt text="由智能体生成并支持实时动效预览" fontSize={28} fill="#94a3b8" />
    </Rect>
  );
  yield* card().opacity(1, 0.5, easeOutCubic);
  yield* card().scale(1, 0.6, easeOutCubic);
  yield* waitFor(2.2);
});`

function buildPillarSlicesHtml(count = 24): string {
  return Array.from({ length: count }, (_, i) => `      <i style="--i:${i}"></i>`).join('\n')
}

export const DEFAULT_CSS3D_HTML = `<div class="p3d-stage">
  <div class="p3d-pillar p3d-dark" style="--h:56px">
    <div class="p3d-shadow"></div>
    <div class="p3d-body">
${buildPillarSlicesHtml(24)}
    </div>
    <div class="p3d-top">
      <span class="val">32</span>
      <span class="lbl">传统方案</span>
    </div>
  </div>
  <div class="p3d-pillar p3d-emerald" style="--h:118px">
    <div class="p3d-shadow"></div>
    <div class="p3d-body">
${buildPillarSlicesHtml(24)}
    </div>
    <div class="p3d-top">
      <span class="val">94</span>
      <span class="lbl">优化方案</span>
    </div>
  </div>
</div>`

export const DEFAULT_CSS3D_CSS = `.p3d-stage {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 66px;
  padding-bottom: 36px;
  transform-style: preserve-3d;
}
.p3d-pillar {
  position: relative;
  width: 96px;
  height: 96px;
  transform-style: preserve-3d;
}
.p3d-shadow {
  position: absolute;
  inset: -4px;
  border-radius: 16px;
  opacity: 0.55;
  filter: blur(10px);
  transform: translateZ(1px) translate(8px, 14px);
}
.p3d-dark .p3d-shadow { background: rgba(15, 23, 42, 0.34); }
.p3d-emerald .p3d-shadow { background: rgba(16, 185, 129, 0.38); }
.p3d-body {
  position: absolute;
  inset: 0;
  transform-style: preserve-3d;
  pointer-events: none;
}
.p3d-body i {
  position: absolute;
  inset: 0;
  border-radius: 14px;
  transform: translateZ(calc(var(--h) * var(--i) / 24));
}
.p3d-dark .p3d-body i {
  background: linear-gradient(115deg, #16181c 0%, #2d3138 28%, #101216 100%);
}
.p3d-emerald .p3d-body i {
  background: linear-gradient(115deg, #0d7353 0%, #1eb988 28%, #0b6649 100%);
}
.p3d-top {
  position: absolute;
  inset: 0;
  border-radius: 14px;
  color: #fff;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  transform: translateZ(var(--h));
  backface-visibility: hidden;
}
.p3d-dark .p3d-top {
  background: linear-gradient(145deg, #32363d 0%, #1d2024 100%);
  box-shadow: inset 0 0 0 1.5px rgba(255, 255, 255, 0.14);
}
.p3d-emerald .p3d-top {
  background: linear-gradient(145deg, #22c593 0%, #128e67 100%);
  box-shadow: inset 0 0 0 1.5px rgba(255, 255, 255, 0.28);
}
.p3d-top .val {
  font-family: ui-monospace, monospace;
  font-size: 24px;
  font-weight: 800;
  line-height: 1.05;
}
.p3d-top .lbl {
  margin-top: 2px;
  font-size: 11px;
  font-weight: 600;
  opacity: 0.85;
}`

export function createDefaultCardListData(): CardListWorkspaceData {
  return {
    name: '3D 信息图卡片集',
    chapters: [
      { id: 'ch-1', shortLabel: '01 主题概览', title: '第 1 章 · 主题概览', gapGrids: 4 },
    ],
    cards: [],
  }
}

export function parseCardListData(raw: unknown): CardListWorkspaceData {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as Partial<CardListWorkspaceData>
      const chapters: CardChapterItem[] =
        Array.isArray(parsed.chapters) && parsed.chapters.length > 0
          ? parsed.chapters.map((c, idx) => ({
              id: String(c.id || `ch-${idx + 1}`),
              shortLabel: String(c.shortLabel || c.title || `0${idx + 1} 章节`),
              title: String(c.title || c.shortLabel || `第 ${idx + 1} 章`),
              gapGrids: typeof c.gapGrids === 'number' ? c.gapGrids : 4,
            }))
          : createDefaultCardListData().chapters
      const fallbackChapterId = chapters[0]!.id
      const chapterIds = new Set(chapters.map((c) => c.id))
      const cards: CardListItem[] = Array.isArray(parsed.cards)
        ? parsed.cards.map((item, idx) => ({
            id: String(item.id || `card-${idx + 1}`),
            chapterId: chapterIds.has(String(item.chapterId))
              ? String(item.chapterId)
              : fallbackChapterId,
            position: item.position === 'bottom' ? 'bottom' : 'top',
            kind: item.kind === '3d' ? '3d' : 'web',
            title: String(item.title || `卡片 ${idx + 1}`),
            conclusion: typeof item.conclusion === 'string' ? item.conclusion : '',
            motionCanvasCode: typeof item.motionCanvasCode === 'string' ? item.motionCanvasCode : '',
            durationSec: typeof item.durationSec === 'number' && item.durationSec > 0 ? item.durationSec : 4,
            darkFrame: item.darkFrame !== false,
            htmlUrl: typeof item.htmlUrl === 'string' ? item.htmlUrl : '',
            css3dHtml: typeof item.css3dHtml === 'string' ? item.css3dHtml : '',
            css3dCss: typeof item.css3dCss === 'string' ? item.css3dCss : '',
            locked: Boolean(item.locked),
          }))
        : []
      return {
        name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name : '3D 信息图卡片集',
        chapters,
        cards,
      }
    } catch {
      /* fallback */
    }
  }
  return createDefaultCardListData()
}

function buildBoardFromCards(boardId: string, ariaLabel: string, list: CardListItem[]) {
  if (list.length === 0) return undefined
  const rows: Array<{
    id: string
    columns: 2 | 3
    showMiddleDivider?: boolean
    cells: unknown[]
  }> = []

  // 按每行 2 张切分；如果刚好 3 张则单行 3 列展示更匀称
  const chunkSize: 2 | 3 = list.length === 3 ? 3 : 2
  for (let i = 0; i < list.length; i += chunkSize) {
    const slice = list.slice(i, i + chunkSize)
    rows.push({
      id: `${boardId}-row-${rows.length + 1}`,
      columns: slice.length === 3 ? 3 : 2,
      showMiddleDivider: slice.length === 2,
      cells: slice.map((card) => {
        const topSlot = {
          mode: 'component',
          componentName: 'SlotTitle',
          componentProps: { text: card.title },
        }
        const bottomSlot = card.conclusion?.trim()
          ? {
              mode: 'component',
              componentName: 'SlotConclusion',
              componentProps: { text: card.conclusion.trim() },
            }
          : undefined

        if (card.kind === '3d') {
          return {
            id: card.id,
            kind: '3d',
            topSlot,
            bottomSlot,
            card: {
              componentName: 'Card3DCustomCss',
              componentProps: {
                title: card.title,
                html: card.css3dHtml || DEFAULT_CSS3D_HTML,
                css: card.css3dCss || DEFAULT_CSS3D_CSS,
              },
            },
          }
        }

        return {
          id: card.id,
          kind: 'web',
          topSlot,
          bottomSlot,
          card: {
            componentName: 'WebCardMotionCanvas',
            darkFrame: card.darkFrame !== false,
            componentProps: {
              title: card.title,
              code: card.motionCanvasCode || DEFAULT_MOTION_CANVAS_CARD_CODE,
              htmlUrl: card.htmlUrl || '',
              durationSec: card.durationSec || 4,
              darkFrame: card.darkFrame !== false,
            },
          },
        }
      }),
    })
  }

  return {
    id: boardId,
    ariaLabel,
    rows,
  }
}

/** 将「卡片列表」数据转换为 3d-vs-workbench 标准 WorkbenchSceneSchema JSON */
export function buildWorkbenchSceneFromCardList(data: CardListWorkspaceData) {
  const timelineNodes = data.chapters.map((chapter, idx) => {
    const chapterCards = data.cards.filter((c) => c.chapterId === chapter.id)
    const topCards = chapterCards.filter((c) => c.position !== 'bottom')
    const bottomCards = chapterCards.filter((c) => c.position === 'bottom')
    return {
      id: chapter.id,
      time: String(idx + 1).padStart(2, '0'),
      active: idx === 0,
      title: chapter.title,
      shortLabel: chapter.shortLabel || chapter.title,
      gapGrids: typeof chapter.gapGrids === 'number' ? chapter.gapGrids : idx === 0 ? 0 : 4,
      topBoard: buildBoardFromCards(`${chapter.id}-top`, `${chapter.title} · 上画板`, topCards),
      bottomBoard: buildBoardFromCards(`${chapter.id}-bottom`, `${chapter.title} · 下画板`, bottomCards),
    }
  })

  return {
    id: 'card-list-scene',
    name: data.name || '3D 信息图卡片集',
    timelineNodes,
  }
}
