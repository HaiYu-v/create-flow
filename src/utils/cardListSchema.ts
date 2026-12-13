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

export const DEFAULT_THREE_CARD_CODE = `// 已自动注入: THREE, scene, camera, width, height（并自带三点摄影棚灯光与透明背景）
const root = new THREE.Group();
scene.add(root);

// 科技感环形底座
const ring = new THREE.Mesh(
  new THREE.RingGeometry(2.15, 2.35, 48),
  new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
);
ring.rotation.x = -Math.PI / 2;
ring.position.y = -0.02;
root.add(ring);

// 三根立体对比柱
const bars = [
  { x: -1.45, h: 1.1, color: 0x334155 },
  { x: 0, h: 1.85, color: 0x3b82f6 },
  { x: 1.45, h: 2.65, color: 0x10b981 },
];

const meshes = bars.map((b) => {
  const geo = new THREE.BoxGeometry(0.88, b.h, 0.88);
  const mat = new THREE.MeshStandardMaterial({
    color: b.color,
    roughness: 0.25,
    metalness: 0.2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(b.x, b.h / 2, 0);
  root.add(mesh);
  return { mesh, baseH: b.h };
});

// 悬浮光环
const torus = new THREE.Mesh(
  new THREE.TorusGeometry(0.42, 0.06, 16, 40),
  new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x059669, emissiveIntensity: 0.6, roughness: 0.2 })
);
torus.position.set(1.45, 3.15, 0);
root.add(torus);

return (t) => {
  root.rotation.y = Math.sin(t * 0.55) * 0.32;
  torus.rotation.x = t * 1.4;
  torus.rotation.y = t * 0.9;
  torus.position.y = 3.15 + Math.sin(t * 2.2) * 0.12;
  meshes.forEach((m, i) => {
    const pulse = 1 + Math.sin(t * 1.8 + i * 0.9) * 0.03;
    m.mesh.scale.y = pulse;
    m.mesh.position.y = (m.baseH * pulse) / 2;
  });
};`

export const DEFAULT_CSS3D_HTML = ``
export const DEFAULT_CSS3D_CSS = ``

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
            threeCode: typeof item.threeCode === 'string' ? item.threeCode : '',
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
          if (card.threeCode?.trim() || !card.css3dHtml?.trim()) {
            return {
              id: card.id,
              kind: '3d',
              topSlot,
              bottomSlot,
              card: {
                componentName: 'Card3DThree',
                componentProps: {
                  title: card.title,
                  code: card.threeCode?.trim() || DEFAULT_THREE_CARD_CODE,
                },
              },
            }
          }
          return {
            id: card.id,
            kind: '3d',
            topSlot,
            bottomSlot,
            card: {
              componentName: 'Card3DCustomCss',
              componentProps: {
                title: card.title,
                html: card.css3dHtml,
                css: card.css3dCss || '',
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
