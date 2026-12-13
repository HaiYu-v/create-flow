import type { CardChapterItem, CardListItem, CardListWorkspaceData, CardSlotConfig } from '@/types/cardList'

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

export const DEFAULT_THREE_CARD_CODE = `// 坐标系说明：XY 平面即 2D 画板平面（z = 0），+Z 轴垂直画板向上生长（1 unit = 100px）
const root = new THREE.Group();
scene.add(root);

function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const hw = w / 2, hh = h / 2;
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function makeTopLabelTexture(valueText, labelText, bgHex) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 14, 228, 228);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 74px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(valueText, 128, 108);
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = '700 32px system-ui, -apple-system, sans-serif';
  ctx.fillText(labelText, 128, 178);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// 1. 贴合 XY 平面（z = 0）的圆角薄底座（稳稳收在虚线框内部留足边距）
const baseGeo = new THREE.ExtrudeGeometry(roundedRectShape(3.55, 1.65, 0.2), {
  depth: 0.05,
  bevelEnabled: true,
  bevelThickness: 0.02,
  bevelSize: 0.02,
  bevelSegments: 3,
});
const baseMesh = new THREE.Mesh(
  baseGeo,
  new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.55, metalness: 0.08 })
);
baseMesh.position.z = 0;
root.add(baseMesh);

// 2. 三根沿 +Z 轴垂直画板拔地而起的圆角柱体
const specs = [
  { x: -1.08, zH: 0.52, val: '32', label: '基准', bodyHex: 0x334155, topHex: '#1e293b' },
  { x: 0, zH: 0.96, val: '68', label: '优化', bodyHex: 0x2563eb, topHex: '#1d4ed8' },
  { x: 1.08, zH: 1.48, val: '96', label: '极限', bodyHex: 0x10b981, topHex: '#059669' },
];

const pillarShape = roundedRectShape(0.76, 0.76, 0.13);

specs.forEach((sp) => {
  const geo = new THREE.ExtrudeGeometry(pillarShape, {
    depth: sp.zH,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.035,
    bevelSegments: 4,
  });
  const body = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      color: sp.bodyHex,
      roughness: 0.28,
      metalness: 0.18,
    })
  );
  body.position.set(sp.x, 0, 0.05);
  root.add(body);

  // 顶面数值牌（直接位于 z = sp.zH + 0.095，平行于 XY 平面）
  const cap = new THREE.Mesh(
    new THREE.PlaneGeometry(0.68, 0.68),
    new THREE.MeshBasicMaterial({ map: makeTopLabelTexture(sp.val, sp.label, sp.topHex) })
  );
  cap.position.set(sp.x, 0, sp.zH + 0.095);
  root.add(cap);
});

// 3. 沿 +Z 轴缓缓上升的柔和光点粒子
const dots = [];
for (let i = 0; i < 8; i++) {
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.032, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.75 })
  );
  const angle = (i / 8) * Math.PI * 2;
  const r = 0.52 + (i % 2) * 0.12;
  root.add(dot);
  dots.push({ mesh: dot, angle, r, phase: i * 0.7 });
}

return (t) => {
  dots.forEach((d) => {
    const prog = ((t * 0.4 + d.phase) % 2.4) / 2.4;
    const a = d.angle + t * 0.45;
    d.mesh.position.set(1.08 + Math.cos(a) * d.r, Math.sin(a) * d.r, 0.15 + prog * 1.65);
    d.mesh.material.opacity = Math.sin(prog * Math.PI) * 0.85;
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

function normalizeSlotConfig(raw: unknown): CardSlotConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const mode = r.mode === 'html' ? 'html' : 'text'
  return {
    mode,
    text: typeof r.text === 'string' ? r.text : undefined,
    accent: r.accent === 'emerald' ? 'emerald' : 'dark',
    size: r.size === 'sm' ? 'sm' : 'md',
    html: typeof r.html === 'string' ? r.html : undefined,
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
            topSlot: normalizeSlotConfig(item.topSlot),
            bottomSlot: normalizeSlotConfig(item.bottomSlot),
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
        const topCfg = card.topSlot
        const topSlot =
          topCfg?.mode === 'html' && topCfg.html?.trim()
            ? { mode: 'html', html: topCfg.html.trim() }
            : (topCfg?.text ?? card.title)?.trim()
              ? {
                  mode: 'component',
                  componentName: 'SlotTitle',
                  componentProps: {
                    text: (topCfg?.text ?? card.title).trim(),
                    accent: topCfg?.accent === 'emerald' ? 'emerald' : 'dark',
                    size: topCfg?.size === 'sm' ? 'sm' : 'md',
                  },
                }
              : undefined

        const bottomCfg = card.bottomSlot
        const bottomSlot =
          bottomCfg?.mode === 'html' && bottomCfg.html?.trim()
            ? { mode: 'html', html: bottomCfg.html.trim() }
            : (bottomCfg?.text ?? card.conclusion ?? '').trim()
              ? {
                  mode: 'component',
                  componentName: 'SlotConclusion',
                  componentProps: {
                    text: (bottomCfg?.text ?? card.conclusion ?? '').trim(),
                    accent: bottomCfg?.accent === 'emerald' ? 'emerald' : 'dark',
                  },
                }
              : undefined

        if (card.kind === '3d') {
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
