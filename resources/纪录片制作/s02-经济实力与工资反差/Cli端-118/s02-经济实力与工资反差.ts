import { makeScene2D, Circle, Node, Rect, Txt } from '@motion-canvas/2d';
import { all, createRef, easeOutCubic, waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  const industrial = createRef<Node>();
  const energy = createRef<Node>();
  const renewable = createRef<Node>();
  const worker = createRef<Node>();
  const title = createRef<Txt>();
  const caption = createRef<Txt>();

  view.add(
    <>
      <Rect width={1200} height={900} fill="#101B2D" />
      <Txt ref={title} text="中国工业硬实力" fontSize={50} fontWeight={700} fill="#F4EFE6" y={-350} opacity={0} />
      <Txt ref={caption} text="高铁｜电网｜新能源｜现代工厂" fontSize={22} fill="#A8BED2" y={-295} opacity={0} />

      <Node ref={industrial} opacity={0}>
        <Rect x={-260} y={120} width={650} height={20} radius={10} fill="#D2B48C" />
        <Rect x={-260} y={165} width={650} height={20} radius={10} fill="#D2B48C" />
        <Rect x={-260} y={70} width={280} height={90} radius={14} fill="#D94F45" />
        <Rect x={-80} y={55} width={90} height={120} radius={8} fill="#E9F1F7" />
        <Rect x={18} y={55} width={90} height={120} radius={8} fill="#E9F1F7" />
        <Rect x={116} y={55} width={90} height={120} radius={8} fill="#E9F1F7" />
        <Txt text="高铁飞驰" fontSize={42} fontWeight={700} fill="#F4EFE6" x={-60} y={-120} />
      </Node>

      <Node ref={energy} opacity={0}>
        <Rect x={-380} y={130} width={24} height={430} fill="#7186A3" />
        <Rect x={-60} y={130} width={24} height={430} fill="#7186A3" />
        <Rect x={260} y={130} width={24} height={430} fill="#7186A3" />
        <Rect x={-510} y={-60} width={900} height={10} fill="#C6D6E5" rotation={-8} />
        <Rect x={-510} y={20} width={900} height={10} fill="#C6D6E5" rotation={-8} />
        <Rect x={-470} y={-118} width={70} height={10} fill="#C6D6E5" rotation={-45} />
        <Rect x={-470} y={48} width={70} height={10} fill="#C6D6E5" rotation={45} />
        <Rect x={-150} y={-118} width={70} height={10} fill="#C6D6E5" rotation={-45} />
        <Rect x={-150} y={48} width={70} height={10} fill="#C6D6E5" rotation={45} />
        <Rect x={170} y={-118} width={70} height={10} fill="#C6D6E5" rotation={-45} />
        <Rect x={170} y={48} width={70} height={10} fill="#C6D6E5" rotation={45} />
        <Txt text="特高压电网" fontSize={42} fontWeight={700} fill="#F4EFE6" x={0} y={-210} />
      </Node>

      <Node ref={renewable} opacity={0}>
        <Circle x={-320} y={-20} width={150} height={150} fill="#E4F0F5" />
        <Rect x={-380} y={60} width={120} height={18} fill="#5E9EAC" rotation={-25} />
        <Rect x={-380} y={82} width={120} height={18} fill="#5E9EAC" rotation={-25} />
        <Rect x={-380} y={104} width={120} height={18} fill="#5E9EAC" rotation={-25} />
        <Rect x={120} y={-20} width={34} height={260} fill="#D4E2EA" />
        <Circle x={137} y={-125} width={130} height={130} fill="#C9E9EC" />
        <Rect x={90} y={-125} width={95} height={14} fill="#65B6B4" rotation={35} />
        <Rect x={90} y={-125} width={95} height={14} fill="#65B6B4" rotation={-35} />
        <Rect x={90} y={-125} width={95} height={14} fill="#65B6B4" rotation={90} />
        <Txt text="新能源装备" fontSize={42} fontWeight={700} fill="#F4EFE6" x={0} y={-250} />
      </Node>

      <Node ref={worker} opacity={0}>
        <Rect x={-330} y={160} width={760} height={28} radius={14} fill="#6E8196" />
        <Rect x={-260} y={110} width={100} height={80} radius={12} fill="#D9A66F" />
        <Rect x={-120} y={110} width={100} height={80} radius={12} fill="#D9A66F" />
        <Rect x={20} y={110} width={100} height={80} radius={12} fill="#D9A66F" />
        <Circle x={250} y={-70} width={80} height={80} fill="#D9A66F" />
        <Rect x={205} y={60} width={90} height={220} radius={28} fill="#D96B4E" />
        <Rect x={160} y={270} width={35} height={190} fill="#23364D" rotation={8} />
        <Rect x={280} y={270} width={35} height={190} fill="#23364D" rotation={-8} />
        <Txt text="普通工人" fontSize={42} fontWeight={700} fill="#F4EFE6" x={170} y={-190} />
        <Rect x={-40} y={-265} width={250} height={95} radius={12} fill="#F4EFE6" />
        <Txt text="工资条上的落差" fontSize={24} fontWeight={700} fill="#B7463D" x={85} y={-238} />
      </Node>
    </>
  );

  yield* all(title().opacity(1, 0.6, easeOutCubic), caption().opacity(1, 0.6, easeOutCubic));
  yield* industrial().opacity(1, 0.6, easeOutCubic);
  yield* waitFor(3.2);
  yield* industrial().opacity(0, 0.45);
  yield* energy().opacity(1, 0.55, easeOutCubic);
  yield* waitFor(3.3);
  yield* energy().opacity(0, 0.45);
  yield* renewable().opacity(1, 0.55, easeOutCubic);
  yield* waitFor(3.3);
  yield* renewable().opacity(0, 0.45);
  yield* worker().opacity(1, 0.55, easeOutCubic);
  yield* waitFor(4.8);
});