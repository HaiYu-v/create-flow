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

export const DEFAULT_CSS3D_HTML = `<div class="z3d-scene">
  <div class="z3d-bar bar-dark">
    <div class="z3d-shadow"></div>
    <div class="z3d-wall z3d-front"></div>
    <div class="z3d-wall z3d-back"></div>
    <div class="z3d-wall z3d-left"></div>
    <div class="z3d-wall z3d-right"></div>
    <div class="z3d-top">
      <span class="val">32</span>
      <span class="lbl">传统方案</span>
    </div>
  </div>
  <div class="z3d-bar bar-emerald">
    <div class="z3d-shadow"></div>
    <div class="z3d-wall z3d-front"></div>
    <div class="z3d-wall z3d-back"></div>
    <div class="z3d-wall z3d-left"></div>
    <div class="z3d-wall z3d-right"></div>
    <div class="z3d-top">
      <span class="val">94</span>
      <span class="lbl">优化方案</span>
    </div>
  </div>
</div>`

export const DEFAULT_CSS3D_CSS = `.z3d-scene {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 84px;
  transform-style: preserve-3d;
}
.z3d-bar {
  position: relative;
  width: 96px;
  height: 96px;
  transform-style: preserve-3d;
}
.bar-dark {
  --h: 58px;
  --c-top: linear-gradient(135deg, #334155, #0f172a);
  --c-front: linear-gradient(180deg, #1e293b, #0f172a);
  --c-side: linear-gradient(180deg, #334155, #1e293b);
  --c-shadow: rgba(15, 23, 42, 0.34);
}
.bar-emerald {
  --h: 128px;
  --c-top: linear-gradient(135deg, #34d399, #059669);
  --c-front: linear-gradient(180deg, #10b981, #047857);
  --c-side: linear-gradient(180deg, #059669, #065f46);
  --c-shadow: rgba(16, 185, 129, 0.38);
}
.z3d-shadow {
  position: absolute;
  inset: -6px;
  border-radius: 14px;
  background: var(--c-shadow);
  filter: blur(10px);
  transform: translateZ(1px) translate(10px, 14px);
}
.z3d-wall {
  position: absolute;
  backface-visibility: visible;
}
.z3d-front {
  left: 0;
  bottom: 0;
  width: 96px;
  height: var(--h);
  background: var(--c-front);
  transform-origin: bottom center;
  transform: rotateX(-90deg);
}
.z3d-back {
  left: 0;
  top: 0;
  width: 96px;
  height: var(--h);
  background: var(--c-side);
  transform-origin: top center;
  transform: rotateX(90deg);
}
.z3d-left {
  left: 0;
  top: 0;
  width: var(--h);
  height: 96px;
  background: var(--c-side);
  transform-origin: left center;
  transform: rotateY(90deg);
}
.z3d-right {
  right: 0;
  top: 0;
  width: var(--h);
  height: 96px;
  background: var(--c-front);
  transform-origin: right center;
  transform: rotateY(-90deg);
}
.z3d-top {
  position: absolute;
  inset: 0;
  border-radius: 10px;
  background: var(--c-top);
  color: #fff;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  transform: translateZ(var(--h));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28);
}
.z3d-top .val {
  font-family: ui-monospace, monospace;
  font-size: 26px;
  font-weight: 800;
  line-height: 1.05;
}
.z3d-top .lbl {
  margin-top: 3px;
  font-size: 11px;
  font-weight: 600;
  opacity: 0.9;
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
