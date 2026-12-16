import type { CardChapterItem, CardListItem, CardListWorkspaceData } from '@/types/cardList'

export const DEFAULT_MOTION_CANVAS_CARD_CODE = `import {makeScene2D, Rect, Circle, Txt, Line, Node} from '@motion-canvas/2d';
import {all, chain, createRef, easeInOutCubic, easeOutCubic, linear, waitFor} from '@motion-canvas/core';

const FONT = 'PingFang SC, Microsoft YaHei, Inter, sans-serif';
const BG = '#F6F5F0';
const INK = '#1F242B';
const MUTED = '#66707D';
const BORDER = '#DDD9CE';
const RED = '#D93829';
const RED_SOFT = '#FCECE9';
const SURFACE = '#FFFFFF';

export default makeScene2D(function* (view) {
  // 画布底板
  view.add(<Rect width={1280} height={720} fill={BG} />);

  // 技术感细虚线网格背景
  for (let gx = -520; gx <= 520; gx += 130) {
    view.add(
      <Line
        points={[[gx, -340], [gx, 340]]}
        stroke={'#E7E4DC'}
        lineWidth={1}
        lineDash={[4, 8]}
      />,
    );
  }
  for (let gy = -260; gy <= 260; gy += 130) {
    view.add(
      <Line
        points={[[-600, gy], [600, gy]]}
        stroke={'#E7E4DC'}
        lineWidth={1}
        lineDash={[4, 8]}
      />,
    );
  }

  // 左上角章节标识
  const tagRef = createRef<Node>();
  view.add(
    <Node ref={tagRef} x={-555} y={-305} opacity={0}>
      <Circle x={0} y={0} size={10} fill={RED} />
      <Txt
        x={18}
        y={1}
        offset={[-1, 0]}
        text={'01 / PARADIGM COMPARISON'}
        fontFamily={FONT}
        fontSize={16}
        fontWeight={700}
        fill={MUTED}
        letterSpacing={1.5}
      />
    </Node>,
  );

  // 顶部核心节点：同一底层大语言模型
  const hubRef = createRef<Node>();
  const hubPulseRef = createRef<Circle>();
  view.add(
    <Node ref={hubRef} x={0} y={-230} opacity={0} scale={0.92}>
      <Rect
        width={420}
        height={84}
        radius={18}
        fill={INK}
        shadowColor={'rgba(31, 36, 43, 0.14)'}
        shadowBlur={24}
        shadowOffset={[0, 10]}
      >
        <Rect
          width={404}
          height={68}
          radius={12}
          stroke={'rgba(255,255,255,0.16)'}
          lineWidth={1.5}
          lineDash={[6, 5]}
        />
        <Circle ref={hubPulseRef} x={-166} y={0} size={14} fill={RED} />
        <Txt
          x={14}
          y={-8}
          text={'同一底层大语言模型（LLM）'}
          fontFamily={FONT}
          fontSize={22}
          fontWeight={700}
          fill={'#FFFFFF'}
        />
        <Txt
          x={14}
          y={18}
          text={'SHARED FOUNDATION MODEL · SAME CORE ENGINE'}
          fontFamily={FONT}
          fontSize={12}
          fontWeight={600}
          fill={'#9CA3AF'}
          letterSpacing={1.2}
        />
      </Rect>
    </Node>,
  );

  // 三条分支虚线连线
  const lineLeftRef = createRef<Line>();
  const lineMidRef = createRef<Line>();
  const lineRightRef = createRef<Line>();
  view.add(
    <Line
      ref={lineLeftRef}
      points={[[0, -188], [0, -142], [-380, -142], [-380, -98]]}
      stroke={'#8C95A1'}
      lineWidth={2}
      lineDash={[7, 5]}
      lineJoin={'round'}
      end={0}
    />,
  );
  view.add(
    <Line
      ref={lineMidRef}
      points={[[0, -188], [0, -98]]}
      stroke={'#8C95A1'}
      lineWidth={2}
      lineDash={[7, 5]}
      end={0}
    />,
  );
  view.add(
    <Line
      ref={lineRightRef}
      points={[[0, -188], [0, -142], [380, -142], [380, -98]]}
      stroke={RED}
      lineWidth={2.5}
      lineDash={[7, 5]}
      lineJoin={'round'}
      end={0}
    />,
  );

  // 卡片 1：网页对话（人控节奏）
  const card1Ref = createRef<Node>();
  const bubble1Ref = createRef<Rect>();
  const bubble2Ref = createRef<Rect>();
  view.add(
    <Node ref={card1Ref} x={-380} y={108} opacity={0}>
      <Rect
        width={336}
        height={348}
        radius={20}
        fill={SURFACE}
        stroke={BORDER}
        lineWidth={1.5}
        shadowColor={'rgba(31, 36, 43, 0.07)'}
        shadowBlur={24}
        shadowOffset={[0, 12]}
      >
        <Rect x={-106} y={-138} width={96} height={26} radius={13} fill={'#ECEAE4'}>
          <Txt text={'01 网页对话'} fontFamily={FONT} fontSize={13} fontWeight={700} fill={INK} />
        </Rect>
        <Txt x={112} y={-138} text={'人控节奏'} fontFamily={FONT} fontSize={14} fontWeight={600} fill={MUTED} />

        {/* 图标演示区：一问一答气泡 */}
        <Rect x={0} y={-46} width={284} height={116} radius={14} fill={'#F8F7F3'} stroke={'#EAE7DF'} lineWidth={1}>
          <Rect
            ref={bubble1Ref}
            x={-34}
            y={-22}
            width={176}
            height={34}
            radius={10}
            fill={INK}
            opacity={0}
            scale={0.85}
          >
            <Txt text={'人类输入：写一段文案'} fontFamily={FONT} fontSize={13} fontWeight={600} fill={'#FFFFFF'} />
          </Rect>
          <Rect
            ref={bubble2Ref}
            x={34}
            y={22}
            width={176}
            height={34}
            radius={10}
            fill={'#FFFFFF'}
            stroke={BORDER}
            lineWidth={1.5}
            opacity={0}
            scale={0.85}
          >
            <Circle x={-68} y={0} size={8} fill={RED} />
            <Txt x={8} y={0} text={'模型回复后停止等待'} fontFamily={FONT} fontSize={13} fontWeight={600} fill={INK} />
          </Rect>
        </Rect>

        <Txt x={0} y={54} text={'一问一答'} fontFamily={FONT} fontSize={36} fontWeight={800} fill={INK} />
        <Txt x={0} y={96} text={'手动提问 · 复制粘贴 · 难批量'} fontFamily={FONT} fontSize={15} fontWeight={500} fill={MUTED} />

        <Line points={[[-132, 132], [132, 132]]} stroke={'#ECEAE4'} lineWidth={2} />
        <Circle x={-80} y={148} size={8} fill={INK} />
        <Txt x={12} y={148} text={'上手零门槛，依赖人工推动'} fontFamily={FONT} fontSize={13} fontWeight={600} fill={MUTED} />
      </Rect>
    </Node>,
  );

  // 卡片 2：API 接入（程序控节奏）
  const card2Ref = createRef<Node>();
  const barFillRef = createRef<Rect>();
  const pkt1Ref = createRef<Circle>();
  const pkt2Ref = createRef<Circle>();
  const pkt3Ref = createRef<Circle>();
  view.add(
    <Node ref={card2Ref} x={0} y={108} opacity={0}>
      <Rect
        width={336}
        height={348}
        radius={20}
        fill={SURFACE}
        stroke={BORDER}
        lineWidth={1.5}
        shadowColor={'rgba(31, 36, 43, 0.07)'}
        shadowBlur={24}
        shadowOffset={[0, 12]}
      >
        <Rect x={-106} y={-138} width={96} height={26} radius={13} fill={'#ECEAE4'}>
          <Txt text={'02 API 接入'} fontFamily={FONT} fontSize={13} fontWeight={700} fill={INK} />
        </Rect>
        <Txt x={106} y={-138} text={'程序控节奏'} fontFamily={FONT} fontSize={14} fontWeight={600} fill={MUTED} />

        {/* 图标演示区：多通道流水线 */}
        <Rect x={0} y={-46} width={284} height={116} radius={14} fill={'#F8F7F3'} stroke={'#EAE7DF'} lineWidth={1}>
          <Line points={[[-110, -28], [110, -28]]} stroke={'#D3D0C7'} lineWidth={4} lineCap={'round'} />
          <Line points={[[-110, 0], [110, 0]]} stroke={'#D3D0C7'} lineWidth={4} lineCap={'round'} />
          <Line points={[[-110, 28], [110, 28]]} stroke={'#D3D0C7'} lineWidth={4} lineCap={'round'} />
          <Circle ref={pkt1Ref} x={-96} y={-28} size={12} fill={INK} />
          <Circle ref={pkt2Ref} x={-96} y={0} size={12} fill={RED} />
          <Circle ref={pkt3Ref} x={-96} y={28} size={12} fill={INK} />
          <Rect x={-104} y={0} width={26} height={82} radius={6} fill={INK} />
          <Rect x={104} y={0} width={26} height={82} radius={6} fill={INK} />
        </Rect>

        <Txt x={0} y={54} text={'批量上万条'} fontFamily={FONT} fontSize={36} fontWeight={800} fill={INK} />
        <Txt x={0} y={96} text={'嵌入代码 · 固定规则 · 自动流转'} fontFamily={FONT} fontSize={15} fontWeight={500} fill={MUTED} />

        <Rect x={0} y={136} width={240} height={8} radius={4} fill={'#ECEAE4'}>
          <Rect ref={barFillRef} x={-120} offset={[-1, 0]} width={12} height={8} radius={4} fill={INK} />
        </Rect>
        <Txt x={0} y={156} text={'稳定高吞吐，遇规则外易卡住'} fontFamily={FONT} fontSize={13} fontWeight={600} fill={MUTED} />
      </Rect>
    </Node>,
  );

  // 卡片 3：智能体（模型控节奏）
  const card3Ref = createRef<Node>();
  const ringRef = createRef<Circle>();
  const orbitRef = createRef<Node>();
  const node1Ref = createRef<Rect>();
  const node2Ref = createRef<Rect>();
  const node3Ref = createRef<Rect>();
  view.add(
    <Node ref={card3Ref} x={380} y={108} opacity={0}>
      <Rect
        width={336}
        height={348}
        radius={20}
        fill={SURFACE}
        stroke={RED}
        lineWidth={2}
        shadowColor={'rgba(217, 56, 41, 0.12)'}
        shadowBlur={28}
        shadowOffset={[0, 12]}
      >
        <Rect x={-106} y={-138} width={96} height={26} radius={13} fill={RED_SOFT}>
          <Txt text={'03 智能体'} fontFamily={FONT} fontSize={13} fontWeight={700} fill={RED} />
        </Rect>
        <Txt x={106} y={-138} text={'模型控节奏'} fontFamily={FONT} fontSize={14} fontWeight={700} fill={RED} />

        {/* 图标演示区：自主闭环 + 工具节点 */}
        <Rect x={0} y={-46} width={284} height={116} radius={14} fill={'#FDF8F7'} stroke={'#F5D6D1'} lineWidth={1}>
          <Circle
            ref={ringRef}
            x={0}
            y={0}
            size={76}
            stroke={RED}
            lineWidth={2.5}
            lineDash={[10, 6]}
          />
          <Node ref={orbitRef} x={0} y={0} rotation={0}>
            <Circle x={38} y={0} size={12} fill={RED} />
          </Node>
          <Circle x={0} y={0} size={26} fill={INK}>
            <Txt text={'AI'} fontFamily={FONT} fontSize={12} fontWeight={800} fill={'#FFFFFF'} />
          </Circle>
          <Rect ref={node1Ref} x={-96} y={-26} width={64} height={26} radius={8} fill={SURFACE} stroke={BORDER} lineWidth={1.2} opacity={0.4}>
            <Txt text={'查资料'} fontFamily={FONT} fontSize={12} fontWeight={700} fill={INK} />
          </Rect>
          <Rect ref={node2Ref} x={96} y={-26} width={64} height={26} radius={8} fill={SURFACE} stroke={BORDER} lineWidth={1.2} opacity={0.4}>
            <Txt text={'调工具'} fontFamily={FONT} fontSize={12} fontWeight={700} fill={INK} />
          </Rect>
          <Rect ref={node3Ref} x={96} y={26} width={64} height={26} radius={8} fill={RED_SOFT} stroke={RED} lineWidth={1.2} opacity={0.4}>
            <Txt text={'写报告'} fontFamily={FONT} fontSize={12} fontWeight={700} fill={RED} />
          </Rect>
        </Rect>

        <Txt x={0} y={54} text={'自主闭环'} fontFamily={FONT} fontSize={36} fontWeight={800} fill={RED} />
        <Txt x={0} y={96} text={'目标拆解 · 调用工具 · 完整交付'} fontFamily={FONT} fontSize={15} fontWeight={500} fill={MUTED} />

        <Line points={[[-132, 132], [132, 132]]} stroke={'#F5D6D1'} lineWidth={2} />
        <Circle x={-92} y={148} size={8} fill={RED} />
        <Txt x={10} y={148} text={'端到端攻坚，算力成本更高'} fontFamily={FONT} fontSize={13} fontWeight={600} fill={RED} />
      </Rect>
    </Node>,
  );

  // 底部总结条
  const footerRef = createRef<Node>();
  view.add(
    <Node ref={footerRef} x={0} y={308} opacity={0}>
      <Rect width={860} height={46} radius={23} fill={INK}>
        <Txt
          text={'控制权演进：人类手动一步步推  →  程序按固定规则跑  →  模型带工具循环干到底'}
          fontFamily={FONT}
          fontSize={16}
          fontWeight={600}
          fill={'#F6F5F0'}
        />
      </Rect>
    </Node>,
  );

  // 第 1 段：顶部核心模型与角标入场
  yield* all(
    tagRef().opacity(1, 0.45, easeOutCubic),
    hubRef().opacity(1, 0.55, easeOutCubic),
    hubRef().scale(1, 0.55, easeOutCubic),
  );

  // 第 2 段：三条分支技术虚线展开
  yield* all(
    lineLeftRef().end(1, 0.5, easeInOutCubic),
    lineMidRef().end(1, 0.4, easeInOutCubic),
    lineRightRef().end(1, 0.5, easeInOutCubic),
  );

  // 第 3 段：三张对比卡片依次上浮入场
  yield* all(
    card1Ref().opacity(1, 0.45, easeOutCubic),
    card1Ref().position.y(78, 0.45, easeOutCubic),
    chain(
      waitFor(0.12),
      all(
        card2Ref().opacity(1, 0.45, easeOutCubic),
        card2Ref().position.y(78, 0.45, easeOutCubic),
      ),
    ),
    chain(
      waitFor(0.24),
      all(
        card3Ref().opacity(1, 0.45, easeOutCubic),
        card3Ref().position.y(78, 0.45, easeOutCubic),
      ),
    ),
  );

  // 第 4 段：卡片内部实体动效 + 底部总结条
  yield* all(
    // 网页对话：气泡一问一答
    chain(
      all(bubble1Ref().opacity(1, 0.3, easeOutCubic), bubble1Ref().scale(1, 0.3, easeOutCubic)),
      waitFor(0.15),
      all(bubble2Ref().opacity(1, 0.3, easeOutCubic), bubble2Ref().scale(1, 0.3, easeOutCubic)),
    ),
    // API：数据包沿流水线高速流转 + 进度条填满
    pkt1Ref().position.x(84, 0.85, easeInOutCubic),
    chain(waitFor(0.12), pkt2Ref().position.x(84, 0.75, easeInOutCubic)),
    chain(waitFor(0.24), pkt3Ref().position.x(84, 0.7, easeInOutCubic)),
    barFillRef().width(240, 0.95, easeOutCubic),
    // 智能体：闭环旋转 + 工具节点依次点亮
    orbitRef().rotation(360, 1.1, linear),
    ringRef().rotation(-60, 1.1, linear),
    node1Ref().opacity(1, 0.3, easeOutCubic),
    chain(waitFor(0.25), node2Ref().opacity(1, 0.3, easeOutCubic)),
    chain(waitFor(0.5), node3Ref().opacity(1, 0.3, easeOutCubic)),
    // 底部总结条
    chain(waitFor(0.35), footerRef().opacity(1, 0.45, easeOutCubic)),
  );

  // 第 5 段：柔和持续运转 + 结尾停顿
  yield* all(
    orbitRef().rotation(720, 1.5, linear),
    ringRef().rotation(-120, 1.5, linear),
    chain(
      hubPulseRef().scale(1.35, 0.45, easeInOutCubic),
      hubPulseRef().scale(1, 0.45, easeInOutCubic),
    ),
    waitFor(1.5),
  );
});`

export const DEFAULT_THREE_CARD_CODE = `// 极简等轴测 3D · 4:3 画幅：破亿增长柱 + 技术细虚线分流 + 三大范式立体模块
// 无底色底板：不铺底板色块，仅保留针管笔细虚线参考网格，物体直接落在画板平面上
const root = new THREE.Group();
scene.add(root);

// —— 工具：圆角矩形 Shape ——
function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

// —— 工具：高清文字贴图平面 ——
function makeLabelPlane(text, subText, opts = {}) {
  const cw = opts.cw || 512;
  const ch = opts.ch || 180;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, cw, ch);

  if (opts.bg) {
    ctx.fillStyle = opts.bg;
    ctx.beginPath();
    ctx.roundRect(6, 6, cw - 12, ch - 12, 22);
    ctx.fill();
  }
  if (opts.border) {
    ctx.strokeStyle = opts.border;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, cw - 12, ch - 12, 22);
    ctx.stroke();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = opts.color || '#1F2937';
  ctx.font = \`700 \${opts.fontSize || 52}px "Microsoft YaHei", "PingFang SC", sans-serif\`;
  ctx.fillText(text, cw / 2, subText ? ch * 0.39 : ch * 0.52);

  if (subText) {
    ctx.fillStyle = opts.subColor || '#6B7280';
    ctx.font = \`500 \${opts.subSize || 30}px "Microsoft YaHei", "PingFang SC", sans-serif\`;
    ctx.fillText(subText, cw / 2, ch * 0.72);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  const geo = new THREE.PlaneGeometry(opts.w || 1.0, opts.h || 0.35);
  return new THREE.Mesh(geo, mat);
}

// —— 1. 针管笔细虚线参考网格（不铺底层底色）——
const gridLineMat = new THREE.LineDashedMaterial({
  color: 0xC3C9D2,
  dashSize: 0.06,
  gapSize: 0.05,
  transparent: true,
  opacity: 0.9
});
for (let gx = -1.8; gx <= 1.81; gx += 0.6) {
  const g = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(gx, -1.32, 0.002),
    new THREE.Vector3(gx, 1.32, 0.002)
  ]);
  const line = new THREE.Line(g, gridLineMat);
  line.computeLineDistances();
  root.add(line);
}
for (let gy = -1.2; gy <= 1.21; gy += 0.6) {
  const g = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-1.96, gy, 0.002),
    new THREE.Vector3(1.96, gy, 0.002)
  ]);
  const line = new THREE.Line(g, gridLineMat);
  line.computeLineDistances();
  root.add(line);
}

// —— 2. 左侧：ChatGPT 2个月月活破亿增长柱群 ——
const barSpecs = [
  { x: -1.70, y: -0.42, h: 0.30, color: 0xCBD5E1 },
  { x: -1.40, y: -0.31, h: 0.54, color: 0x94A3B8 },
  { x: -1.10, y: -0.20, h: 0.86, color: 0x475569 },
  { x: -0.80, y: -0.09, h: 1.28, color: 0x1E293B },
  { x: -0.44, y: 0.02,  h: 1.76, color: 0xDC2626 }
];

const bars = [];
barSpecs.forEach((b, idx) => {
  const geo = new THREE.ExtrudeGeometry(roundedRectShape(0.24, 0.24, 0.045), {
    depth: b.h,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 3
  });
  const mat = new THREE.MeshStandardMaterial({
    color: b.color,
    roughness: idx === 4 ? 0.32 : 0.48,
    metalness: idx === 4 ? 0.12 : 0.08
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(b.x, b.y, 0.004);
  mesh.scale.set(1, 1, 0.001);
  root.add(mesh);
  bars.push({ mesh, targetH: b.h, delay: idx * 0.14 });
});

// 左侧底部标题铭牌
const leftTag = makeLabelPlane('2个月 · 月活破亿', '史上增长最快应用', {
  cw: 520, ch: 150, w: 1.62, h: 0.46,
  fontSize: 44, subSize: 28,
  color: '#1F2937', subColor: '#DC2626'
});
leftTag.position.set(-1.06, -0.92, 0.008);
root.add(leftTag);

// 红色主柱顶面脉冲环与数据牌
const ringGeo = new THREE.RingGeometry(0.18, 0.22, 48);
const ringMat = new THREE.MeshBasicMaterial({
  color: 0xDC2626,
  transparent: true,
  opacity: 0.8,
  side: THREE.DoubleSide
});
const pulseRing = new THREE.Mesh(ringGeo, ringMat);
pulseRing.position.set(-0.44, 0.02, 1.84);
root.add(pulseRing);

const badge100M = makeLabelPlane('1亿+ MAU', 'ChatGPT', {
  cw: 360, ch: 140, w: 0.94, h: 0.38,
  bg: '#FFFFFF', border: '#DC2626',
  fontSize: 44, subSize: 26,
  color: '#DC2626', subColor: '#374151'
});
badge100M.position.set(-0.44, 0.02, 2.06);
root.add(badge100M);

// —— 3. 右侧：三大主流用法立体模块（4:3 画幅下拉大纵向间距）——
const modeSpecs = [
  { y: 0.92,  title: '网页对话', sub: '人控节奏', accent: 0x334155, badgeColor: '#1F2937', kind: 'chat' },
  { y: 0.00,  title: 'API 接口', sub: '程序规则', accent: 0x475569, badgeColor: '#1F2937', kind: 'api' },
  { y: -0.92, title: '智能体',   sub: '自主循环', accent: 0xDC2626, badgeColor: '#DC2626', kind: 'agent' }
];

const modeGroups = [];
let agentTorus = null;

modeSpecs.forEach((m, idx) => {
  const g = new THREE.Group();
  g.position.set(1.16, m.y, 0.004);

  // 模块底座台
  const padGeo = new THREE.ExtrudeGeometry(roundedRectShape(1.52, 0.56, 0.08), {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 3
  });
  const padMat = new THREE.MeshStandardMaterial({
    color: m.kind === 'agent' ? 0xFFF5F5 : 0xFFFFFF,
    roughness: 0.55,
    metalness: 0.04
  });
  const pad = new THREE.Mesh(padGeo, padMat);
  g.add(pad);

  // 左侧色条
  const stripeGeo = new THREE.ExtrudeGeometry(roundedRectShape(0.09, 0.40, 0.03), {
    depth: 0.20,
    bevelEnabled: false
  });
  const stripeMat = new THREE.MeshStandardMaterial({ color: m.accent, roughness: 0.35 });
  const stripe = new THREE.Mesh(stripeGeo, stripeMat);
  stripe.position.set(-0.63, 0, 0.02);
  g.add(stripe);

  // 右侧立体图标实体
  if (m.kind === 'chat') {
    const b1 = new THREE.Mesh(
      new THREE.ExtrudeGeometry(roundedRectShape(0.26, 0.16, 0.05), { depth: 0.13, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01 }),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4 })
    );
    b1.position.set(0.48, 0.06, 0.17);
    const b2 = new THREE.Mesh(
      new THREE.ExtrudeGeometry(roundedRectShape(0.20, 0.12, 0.04), { depth: 0.11, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01 }),
      new THREE.MeshStandardMaterial({ color: 0x94A3B8, roughness: 0.4 })
    );
    b2.position.set(0.54, -0.08, 0.17);
    g.add(b1, b2);
  } else if (m.kind === 'api') {
    for (let k = 0; k < 3; k++) {
      const layer = new THREE.Mesh(
        new THREE.ExtrudeGeometry(roundedRectShape(0.26, 0.24, 0.04), { depth: 0.05, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008 }),
        new THREE.MeshStandardMaterial({ color: k === 1 ? 0xDC2626 : 0x475569, roughness: 0.38 })
      );
      layer.position.set(0.50, 0, 0.18 + k * 0.09);
      g.add(layer);
    }
  } else {
    const torus = new THREE.Mesh(
      new THREE.TorusGeometry(0.14, 0.03, 16, 40),
      new THREE.MeshStandardMaterial({ color: 0xDC2626, roughness: 0.3, metalness: 0.15 })
    );
    torus.position.set(0.50, 0, 0.30);
    const core = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.12, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x1E293B, roughness: 0.35 })
    );
    core.position.set(0.50, 0, 0.30);
    g.add(torus, core);
    agentTorus = torus;
  }

  // 顶面文字标签
  const lbl = makeLabelPlane(m.title, m.sub, {
    cw: 360, ch: 140, w: 0.86, h: 0.38,
    fontSize: 46, subSize: 28,
    color: m.badgeColor, subColor: '#64748B'
  });
  lbl.position.set(-0.10, 0, 0.185);
  g.add(lbl);

  g.scale.set(1, 1, 0.001);
  root.add(g);
  modeGroups.push({ group: g, delay: 0.9 + idx * 0.2 });
});

// —— 4. 技术细虚线分流路径与脉冲数据粒子 ——
const flowPaths = [];
const pulses = [];
const startPt = new THREE.Vector3(-0.20, 0.02, 0.44);

modeSpecs.forEach((m, idx) => {
  const mid1 = new THREE.Vector3(0.10, 0.02, 0.44);
  const mid2 = new THREE.Vector3(0.26, m.y, 0.22);
  const endPt = new THREE.Vector3(0.40, m.y, 0.20);
  const pts = [startPt, mid1, mid2, endPt];

  const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const lineMat = new THREE.LineDashedMaterial({
    color: m.kind === 'agent' ? 0xDC2626 : 0x64748B,
    dashSize: 0.06,
    gapSize: 0.04
  });
  const line = new THREE.Line(lineGeo, lineMat);
  line.computeLineDistances();
  root.add(line);

  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.045, 16, 16),
    new THREE.MeshStandardMaterial({
      color: 0xDC2626,
      emissive: 0xDC2626,
      emissiveIntensity: 0.45,
      roughness: 0.2
    })
  );
  root.add(dot);
  flowPaths.push(pts);
  pulses.push({ dot, offset: idx * 0.33 });
});

function samplePolyline(pts, u) {
  const segs = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = pts[i].distanceTo(pts[i + 1]);
    segs.push(d);
    total += d;
  }
  let target = Math.max(0, Math.min(1, u)) * total;
  for (let i = 0; i < segs.length; i++) {
    if (target <= segs[i] || i === segs.length - 1) {
      const f = segs[i] > 0 ? target / segs[i] : 0;
      return new THREE.Vector3().lerpVectors(pts[i], pts[i + 1], f);
    }
    target -= segs[i];
  }
  return pts[pts.length - 1].clone();
}

function easeOutBack(x) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

return (t, dt) => {
  // 增长柱体错峰拔起
  bars.forEach((b) => {
    const p = Math.max(0, Math.min(1, (t - b.delay) / 0.75));
    b.mesh.scale.z = Math.max(0.001, easeOutBack(p));
  });

  // 破亿数据牌悬浮与红环脉冲
  const badgeP = Math.max(0, Math.min(1, (t - 0.75) / 0.5));
  badge100M.scale.setScalar(0.001 + 0.999 * easeOutBack(badgeP));
  badge100M.position.z = 2.04 + Math.sin(t * 2.6) * 0.04;
  const ringCycle = (t * 0.8) % 1;
  pulseRing.scale.setScalar(0.85 + ringCycle * 1.15);
  ringMat.opacity = (1 - ringCycle) * 0.75;

  // 右侧三大范式模块依次展开
  modeGroups.forEach((m) => {
    const p = Math.max(0, Math.min(1, (t - m.delay) / 0.65));
    m.group.scale.z = Math.max(0.001, easeOutBack(p));
  });

  // 脉冲粒子沿技术细虚线流向三大范式
  pulses.forEach((p, idx) => {
    const u = (t * 0.45 + p.offset) % 1;
    const pos = samplePolyline(flowPaths[idx], u);
    p.dot.position.copy(pos);
  });

  // 智能体闭环圆环持续旋转
  if (agentTorus) {
    agentTorus.rotation.z = t * 1.6;
    agentTorus.rotation.x = Math.sin(t * 1.2) * 0.35;
  }
};`

export const DEFAULT_CSS3D_HTML = ``
export const DEFAULT_CSS3D_CSS = ``

export function createDefaultCardListData(): CardListWorkspaceData {
  return {
    name: '3D 信息图卡片集',
    chapters: [
      { id: 'ch-1', shortLabel: '01 主题概览', title: '第 1 章 · 大模型三大主流范式', gapGrids: 4 },
    ],
    cards: [
      {
        id: 'card-demo-1',
        chapterId: 'ch-1',
        position: 'top',
        kind: '3d',
        title: 'ChatGPT 两个月月活破亿 · 确立三大主流用法',
        conclusion: '同一核心模型，分化出网页对话、API、智能体三种范式',
        threeCode: DEFAULT_THREE_CARD_CODE,
        durationSec: 4,
        darkFrame: false,
      },
      {
        id: 'card-demo-2',
        chapterId: 'ch-1',
        position: 'top',
        kind: 'web',
        title: '同样调用大模型 · 三种范式能力差距',
        conclusion: '核心差异不在模型本身，而在外层由谁掌控流程',
        motionCanvasCode: DEFAULT_MOTION_CANVAS_CARD_CODE,
        durationSec: 4.5,
        darkFrame: false,
        htmlUrl: '',
      },
    ],
  }
}

export const MAX_CARD_CONCLUSION_CHARS = 25

function looksLikeHtml(raw: string): boolean {
  return /<[a-z][\s\S]*>/i.test(raw)
}

const VOID_HTML_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])

/** 将卡片下文本区内容限制在最大字数内（默认 25 字），超出直接截断；支持纯文本与轻量 HTML 安全截断 */
export function truncateCardConclusion(raw: unknown, maxChars = MAX_CARD_CONCLUSION_CHARS): string {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed || maxChars <= 0) return ''
  if (!looksLikeHtml(trimmed)) {
    const chars = Array.from(trimmed)
    return chars.length > maxChars ? chars.slice(0, maxChars).join('') : trimmed
  }

  const tokens = trimmed.match(/<[^>]+>|[^<]+/g)
  if (!tokens) return ''
  let remaining = maxChars
  const out: string[] = []
  const openTags: string[] = []

  for (const token of tokens) {
    if (token.startsWith('<')) {
      const closeMatch = /^<\/\s*([a-zA-Z][a-zA-Z0-9-]*)\s*>$/.exec(token)
      if (closeMatch) {
        const tagName = closeMatch[1]!.toLowerCase()
        const stackIdx = openTags.lastIndexOf(tagName)
        if (stackIdx >= 0) {
          for (let i = openTags.length - 1; i >= stackIdx; i--) {
            out.push(`</${openTags[i]}>`)
          }
          openTags.length = stackIdx
        }
        continue
      }
      if (remaining <= 0) continue
      const openMatch = /^<\s*([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^>]*)?(\/?)>$/.exec(token)
      if (openMatch) {
        const tagName = openMatch[1]!.toLowerCase()
        const isSelfClosing = openMatch[2] === '/' || VOID_HTML_TAGS.has(tagName)
        out.push(token)
        if (!isSelfClosing) openTags.push(tagName)
      }
      continue
    }

    if (remaining <= 0) continue
    const chars = Array.from(token)
    if (chars.length <= remaining) {
      out.push(token)
      remaining -= chars.length
    } else {
      out.push(chars.slice(0, remaining).join(''))
      remaining = 0
    }
  }

  for (let i = openTags.length - 1; i >= 0; i--) {
    out.push(`</${openTags[i]}>`)
  }
  return out.join('').trim()
}

function buildSlotOutput(raw: string, componentName: 'SlotTitle' | 'SlotConclusion') {
  const trimmed =
    componentName === 'SlotConclusion' ? truncateCardConclusion(raw) : raw.trim()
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
      const chapters: CardChapterItem[] = Array.isArray(parsed.chapters)
        ? parsed.chapters.map((c, idx) => ({
            id: String(c.id || `ch-${idx + 1}`),
            shortLabel: String(c.shortLabel || c.title || `0${idx + 1} 章节`),
            title: String(c.title || c.shortLabel || `第 ${idx + 1} 章`),
            gapGrids: typeof c.gapGrids === 'number' ? c.gapGrids : 4,
          }))
        : createDefaultCardListData().chapters
      const fallbackChapterId = chapters[0]?.id ?? ''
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
            conclusion: truncateCardConclusion(
              (item.bottomSlot?.mode === 'html' ? item.bottomSlot.html : item.bottomSlot?.text) ??
                item.conclusion ??
                '',
            ),
            motionCanvasCode: typeof item.motionCanvasCode === 'string' ? item.motionCanvasCode : '',
            durationSec: typeof item.durationSec === 'number' && item.durationSec > 0 ? item.durationSec : 4,
            darkFrame: item.darkFrame === true,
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
        const bottomSlot = buildSlotOutput(card.conclusion || '', 'SlotConclusion')
        const displayTitle = card.title || card.conclusion?.replace(/<[^>]+>/g, '').trim().slice(0, 32) || card.id

        if (card.kind === '3d') {
          return {
            id: card.id,
            kind: '3d',
            bottomSlot,
            card: {
              componentName: 'Card3DThree',
              componentProps: {
                title: displayTitle,
                code: card.threeCode?.trim() || DEFAULT_THREE_CARD_CODE,
              },
            },
          }
        }

        return {
          id: card.id,
          kind: 'web',
          bottomSlot,
          card: {
            componentName: 'WebCardMotionCanvas',
            darkFrame: card.darkFrame === true,
            componentProps: {
              title: displayTitle,
              code: card.motionCanvasCode || DEFAULT_MOTION_CANVAS_CARD_CODE,
              htmlUrl: card.htmlUrl || '',
              durationSec: card.durationSec || 4,
              darkFrame: card.darkFrame === true,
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
