import { makeScene2D, Rect, Txt } from '@motion-canvas/2d';
import { all, createRef, easeOutCubic, waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  const title = createRef<Txt>();
  const source = createRef<Txt>();
  const usBar = createRef<Rect>();
  const nonPrivateBar = createRef<Rect>();
  const privateBar = createRef<Rect>();
  const usValue = createRef<Txt>();
  const nonPrivateValue = createRef<Txt>();
  const privateValue = createRef<Txt>();
  const refLabels = [createRef<Txt>(), createRef<Txt>(), createRef<Txt>()];

  view.add(
    <>
      <Rect width={1200} height={900} fill="#F4EFE6" />
      <Rect width={1040} height={2} fill="#CFC7B8" y={276} />
      <Rect width={1040} height={2} fill="#CFC7B8" y={116} />
      <Rect width={1040} height={2} fill="#CFC7B8" y={-44} />
      <Rect width={1040} height={2} fill="#CFC7B8" y={-204} />
      <Txt ref={title} text="2025年普通工人税后月薪对比" fontSize={48} fontWeight={700} fill="#14243A" y={-360} opacity={0} />
      <Txt ref={source} text="美国劳工统计局 2025｜国家统计局 2025｜1美元≈7.16元" fontSize={18} fill="#6B7280" y={382} opacity={0} />
      <Rect ref={usBar} x={-330} y={-24} width={190} height={0} radius={18} fill="#153B66" />
      <Rect ref={nonPrivateBar} x={0} y={144} width={190} height={0} radius={18} fill="#5B82A8" />
      <Rect ref={privateBar} x={330} y={182} width={190} height={0} radius={18} fill="#A9B9C9" />
      <Txt ref={usValue} text="¥26,134–29,463" fontSize={24} fontWeight={700} fill="#153B66" x={-330} y={-272} opacity={0} />
      <Txt ref={nonPrivateValue} text="¥8,630–9,169" fontSize={24} fontWeight={700} fill="#355D83" x={0} y={92} opacity={0} />
      <Txt ref={privateValue} text="¥4,773–5,071" fontSize={24} fontWeight={700} fill="#596B7C" x={330} y={146} opacity={0} />
      <Txt text="美国全职工人" fontSize={26} fontWeight={700} fill="#14243A" x={-330} y={298} />
      <Txt text="中国非私营" fontSize={26} fontWeight={700} fill="#14243A" x={0} y={298} />
      <Txt text="中国私营" fontSize={26} fontWeight={700} fill="#14243A" x={330} y={298} />
      <Txt text="国企／大公司" fontSize={18} fill="#6B7280" x={0} y={338} />
      <Txt text="中小民企" fontSize={18} fill="#6B7280" x={330} y={338} />
      <Txt ref={refLabels[0]} text="德国" fontSize={22} fontWeight={700} fill="#8C5A32" x={520} y={-244} opacity={0} />
      <Txt ref={refLabels[1]} text="韩国" fontSize={22} fontWeight={700} fill="#8C5A32" x={520} y={-198} opacity={0} />
      <Txt ref={refLabels[2]} text="日本" fontSize={22} fontWeight={700} fill="#8C5A32" x={520} y={-152} opacity={0} />
    </>
  );

  yield* all(title().opacity(1, 0.7, easeOutCubic), source().opacity(1, 0.7, easeOutCubic));
  yield* usBar().height(520, 0.9, easeOutCubic);
  yield* usValue().opacity(1, 0.35);
  yield* nonPrivateBar().height(180, 0.7, easeOutCubic);
  yield* nonPrivateValue().opacity(1, 0.35);
  yield* privateBar().height(105, 0.7, easeOutCubic);
  yield* privateValue().opacity(1, 0.35);
  yield* all(refLabels[0]().opacity(1, 0.3), refLabels[1]().opacity(1, 0.45), refLabels[2]().opacity(1, 0.6));
  yield* waitFor(17);
});