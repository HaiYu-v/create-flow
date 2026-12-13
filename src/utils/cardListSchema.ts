import type { CardChapterItem, CardListItem, CardListWorkspaceData } from '@/types/cardList'

export const DEFAULT_MOTION_CANVAS_CARD_CODE = `import { makeScene2D, Line, Rect, Txt } from '@motion-canvas/2d';
import { all, createRef, easeOutBack, easeOutCubic, waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  view.fill('#0f172a');
  const header = createRef<Txt>();
  const divider = createRef<Line>();
  const leftBox = createRef<Rect>();
  const flowLine = createRef<Line>();
  const rightBox = createRef<Rect>();
  const badge = createRef<Rect>();

  view.add(
    <>
      <Txt ref={header} y={-210} text="核心架构演进流程" fontSize={46} fontWeight={800} fill="#f8fafc" opacity={0} />
      <Line ref={divider} points={[[-260, -150], [260, -150]]} stroke="#38bdf8" lineWidth={4} end={0} />
      <Rect ref={leftBox} x={-300} y={20} width={320} height={180} radius={24} fill="#1e293b" stroke="#64748b" lineWidth={3} scale={0.7} opacity={0} layout direction="column" alignItems="center" justifyContent="center" gap={10}>
        <Txt text="传统方案" fontSize={32} fontWeight={700} fill="#e2e8f0" />
        <Txt text="串行阻塞 · 32 QPS" fontSize={22} fill="#94a3b8" />
      </Rect>
      <Line ref={flowLine} points={[[-120, 20], [120, 20]]} stroke="#34d399" lineWidth={6} endArrow arrowSize={16} end={0} />
      <Rect ref={rightBox} x={300} y={20} width={320} height={180} radius={24} fill="#064e3b" stroke="#10b981" lineWidth={4} scale={0.7} opacity={0} layout direction="column" alignItems="center" justifyContent="center" gap={10}>
        <Txt text="优化方案" fontSize={32} fontWeight={700} fill="#ffffff" />
        <Txt text="异步并发 · 96 QPS" fontSize={22} fill="#a7f3d0" />
      </Rect>
      <Rect ref={badge} y={200} width={380} height={64} radius={32} fill="#10b981" scale={0.6} opacity={0} layout alignItems="center" justifyContent="center">
        <Txt text="吞吐量提升 300%" fontSize={28} fontWeight={800} fill="#ffffff" />
      </Rect>
    </>
  );

  // @anim 1 舞台与标题入场 [0s+0.9s]
  // @anim 1.1 标题淡入上浮 [0s+0.45s]
  yield* header().opacity(1, 0.45, easeOutCubic);
  // @anim 1.2 装饰分割线展开 [0.45s+0.45s]
  yield* divider().end(1, 0.45, easeOutCubic);

  // @anim 2 核心流程演绎 [0.9s+1.5s]
  // @anim 2.1 左侧基线节点弹出 [0.9s+0.5s]
  yield* all(leftBox().opacity(1, 0.45, easeOutCubic), leftBox().scale(1, 0.5, easeOutBack));
  // @anim 2.2 数据流箭头推进 [1.4s+0.5s]
  yield* flowLine().end(1, 0.5, easeOutCubic);
  // @anim 2.3 右侧目标节点点亮 [1.9s+0.5s]
  yield* all(rightBox().opacity(1, 0.45, easeOutCubic), rightBox().scale(1, 0.5, easeOutBack));

  // @anim 3 重点结论强调 [2.4s+0.95s]
  // @anim 3.1 结论徽章弹出 [2.4s+0.45s]
  yield* all(badge().opacity(1, 0.4, easeOutCubic), badge().scale(1, 0.45, easeOutBack));
  // @anim 3.2 结论脉冲高亮 [2.85s+0.5s]
  yield* badge().scale(1.08, 0.25, easeOutCubic);
  yield* badge().scale(1, 0.25, easeOutCubic);
  yield* waitFor(1.2);
});`

export const DEFAULT_THREE_CARD_CODE = `// 坐标系说明：XY 平面即 2D 画板平面（z = 0），+Z 轴垂直画板向上生长（1 unit = 100px）
const root = new THREE.Group();
scene.add(root);

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function easeOutCubic(v) { const x = clamp01(v); return 1 - Math.pow(1 - x, 3); }
function easeOutBack(v) { const x = clamp01(v); const c1 = 1.70158; const c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); }
function segProgress(t, start, dur) { return clamp01((t - start) / Math.max(0.01, dur)); }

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

// @anim 1 立体底座入场 [0s+0.9s]
// @anim 1.1 磨砂圆角底座展开 [0s+0.55s]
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

// @anim 1.2 底座光环轨道浮现 [0.4s+0.5s]
const ringMat = new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.55 });
const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.02, 12, 48), ringMat);
ringMesh.position.set(1.08, 0, 0.12);
root.add(ringMesh);

// @anim 2 三根立柱依次拔地生长 [0.9s+1.75s]
const specs = [
  { x: -1.08, zH: 0.52, val: '32', label: '基准', bodyHex: 0x334155, topHex: '#1e293b', start: 0.9 },
  { x: 0, zH: 0.96, val: '68', label: '优化', bodyHex: 0x2563eb, topHex: '#1d4ed8', start: 1.45 },
  { x: 1.08, zH: 1.48, val: '96', label: '极限', bodyHex: 0x10b981, topHex: '#059669', start: 2.0 },
];

const pillarShape = roundedRectShape(0.76, 0.76, 0.13);
const pillars = [];

// @anim 2.1 基准柱(32)拔起 [0.9s+0.65s]
// @anim 2.2 优化柱(68)拔起 [1.45s+0.65s]
// @anim 2.3 极限柱(96)冲顶 [2.0s+0.65s]
specs.forEach((sp) => {
  const geo = new THREE.ExtrudeGeometry(pillarShape, {
    depth: sp.zH,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.035,
    bevelSegments: 4,
  });
  const mat = new THREE.MeshStandardMaterial({ color: sp.bodyHex, roughness: 0.28, metalness: 0.18 });
  const body = new THREE.Mesh(geo, mat);
  body.position.set(sp.x, 0, 0.05);
  root.add(body);

  const capMat = new THREE.MeshBasicMaterial({ map: makeTopLabelTexture(sp.val, sp.label, sp.topHex), transparent: true });
  const cap = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.68), capMat);
  cap.position.set(sp.x, 0, sp.zH + 0.095);
  root.add(cap);
  pillars.push({ sp, body, cap, capMat });
});

// @anim 3 高亮脉冲与光点环绕 [2.7s+1.8s]
// @anim 3.1 极限柱顶部高亮呼吸 [2.8s+1.5s]
// @anim 3.2 悬浮光点沿+Z轴环绕上升 [2.7s+1.8s]
const dots = [];
for (let i = 0; i < 8; i++) {
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.036, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.8 })
  );
  const angle = (i / 8) * Math.PI * 2;
  const r = 0.56 + (i % 2) * 0.14;
  root.add(dot);
  dots.push({ mesh: dot, angle, r, phase: i * 0.7 });
}

return (t) => {
  const cycle = t % 4.5;
  const pBase = easeOutBack(segProgress(cycle, 0, 0.55));
  baseMesh.scale.set(Math.max(0.001, pBase), Math.max(0.001, pBase), 1);

  const pRing = easeOutCubic(segProgress(cycle, 0.4, 0.5));
  ringMesh.scale.setScalar(Math.max(0.001, pRing));
  ringMat.opacity = 0.55 * pRing;

  pillars.forEach(({ sp, body, cap, capMat }, idx) => {
    const pGrow = easeOutCubic(segProgress(cycle, sp.start, 0.65));
    const pulse = idx === 2 && cycle > 2.8 ? 1 + Math.sin((cycle - 2.8) * 5) * 0.035 : 1;
    const zScale = Math.max(0.001, pGrow * pulse);
    body.scale.set(1, 1, zScale);
    cap.position.z = 0.05 + (sp.zH + 0.045) * zScale;
    capMat.opacity = clamp01(pGrow * 1.4);
  });

  const pDots = easeOutCubic(segProgress(cycle, 2.7, 0.5));
  dots.forEach((d) => {
    const prog = ((t * 0.4 + d.phase) % 2.4) / 2.4;
    const a = d.angle + t * 0.55;
    d.mesh.position.set(1.08 + Math.cos(a) * d.r, Math.sin(a) * d.r, 0.15 + prog * 1.65);
    d.mesh.material.opacity = Math.sin(prog * Math.PI) * 0.85 * pDots;
    d.mesh.scale.setScalar(Math.max(0.001, pDots));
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

function looksLikeHtml(raw: string): boolean {
  return /<[a-z][\s\S]*>/i.test(raw)
}

function buildSlotOutput(raw: string, componentName: 'SlotTitle' | 'SlotConclusion') {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (looksLikeHtml(trimmed)) {
    return { mode: 'html', html: trimmed }
  }
  return {
    mode: 'component',
    componentName,
    componentProps: { text: trimmed },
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
            title: String(
              (item.topSlot?.mode === 'html' ? item.topSlot.html : item.topSlot?.text) ||
                item.title ||
                `卡片 ${idx + 1}`,
            ),
            conclusion: String(
              (item.bottomSlot?.mode === 'html' ? item.bottomSlot.html : item.bottomSlot?.text) ??
                item.conclusion ??
                '',
            ),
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

function buildBoardFromCards(
  boardId: string,
  ariaLabel: string,
  list: CardListItem[],
  explicitColumns?: number,
) {
  if (list.length === 0) return undefined
  const rows: Array<{
    id: string
    columns: number
    showMiddleDivider?: boolean
    cells: unknown[]
  }> = []

  // 支持自定义列数（1/2/3/4...）；未指定时按卡片数自适应（1张→1列、2/4张→2列、3/5+张→3列）
  const chunkSize =
    typeof explicitColumns === 'number' && explicitColumns >= 1
      ? Math.floor(explicitColumns)
      : list.length === 1
        ? 1
        : list.length === 3 || list.length >= 5
          ? 3
          : 2

  for (let i = 0; i < list.length; i += chunkSize) {
    const slice = list.slice(i, i + chunkSize)
    const rowCols =
      typeof explicitColumns === 'number' && explicitColumns >= 1
        ? Math.min(Math.floor(explicitColumns), Math.max(1, slice.length))
        : Math.max(1, slice.length)
    rows.push({
      id: `${boardId}-row-${rows.length + 1}`,
      columns: rowCols,
      showMiddleDivider: rowCols === 2 && slice.length === 2,
      cells: slice.map((card) => {
        const topSlot = buildSlotOutput(card.title || '', 'SlotTitle')
        const bottomSlot = buildSlotOutput(card.conclusion || '', 'SlotConclusion')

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
      topBoard: buildBoardFromCards(`${chapter.id}-top`, `${chapter.title} · 上画板`, topCards, chapter.topColumns),
      bottomBoard: buildBoardFromCards(`${chapter.id}-bottom`, `${chapter.title} · 下画板`, bottomCards, chapter.bottomColumns),
    }
  })

  return {
    id: 'card-list-scene',
    name: data.name || '3D 信息图卡片集',
    timelineNodes,
  }
}
