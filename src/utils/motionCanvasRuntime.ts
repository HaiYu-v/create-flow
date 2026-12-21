import * as mcCore from '@motion-canvas/core'
import {
  all,
  bootstrap,
  createSceneMetadata,
  MetaFile,
  Player,
  Stage,
  useTime,
  ValueDispatcher,
  Vector2,
  waitFor,
  type FullSceneDescription,
  type PlayerState,
  type ThreadGenerator,
} from '@motion-canvas/core'
import DefaultPlugin from '@motion-canvas/core/lib/plugin/DefaultPlugin'
import * as mc2d from '@motion-canvas/2d'
import { Gradient, makeScene2D, type View2D } from '@motion-canvas/2d'
import * as mcJsxRuntime from '@motion-canvas/2d/lib/jsx-runtime'

// 兜底挂载 Gradient，避免 AI 生成的 TSX 代码使用 new Gradient(...) 但漏写 import 时报 Gradient is not defined
if (typeof globalThis !== 'undefined' && !(globalThis as Record<string, unknown>).Gradient) {
  ;(globalThis as Record<string, unknown>).Gradient = Gradient
}

export interface CanvasLineAudio {
  text: string
  url: string
  durationSec?: number
}

/** 轨道 1：字幕/语音时间轴条目（允许在句尾留白 gapAfterSec 给无字幕过渡动画） */
export interface CanvasSubtitleCue {
  id: string
  text: string
  audioUrl?: string
  durationSec?: number
  gapAfterSec?: number
}

/** 轨道 2：底层动画帧触发点（可绑定字幕提前/延后触发，也可无字幕在开头或承接上一帧触发） */
export interface CanvasAnimTrigger {
  id: string
  label?: string
  type: 'start' | 'subtitle' | 'after_prev'
  cueId?: string
  offsetSec?: number
  sfx?: string
  sfxVolume?: number
}

export interface ResolvedSubtitleCue {
  id: string
  text: string
  audioUrl?: string
  startSec: number
  endSec: number
  durationSec: number
  leadBeforeSec: number
  gapAfterSec: number
}

export interface ResolvedShotTimeline {
  cues: ResolvedSubtitleCue[]
  triggerTimes: Record<string, number>
  totalDurationSec: number
}

export type CanvasShotType = 'canvas' | 'image' | 'video' | 'html'
export type CanvasImageEffect = 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right'

export interface CanvasShotItem {
  id: string
  name: string
  /** 分镜类型：canvas(默认) / image(图片+Ken Burns动效) / video(视频片段) / html(HTML界面) */
  shotType?: CanvasShotType
  /** 图片/视频分镜的素材 URL */
  mediaUrl?: string
  /** 图片分镜的推拉/平移动效 */
  imageEffect?: CanvasImageEffect
  /** 视频分镜是否保留原声（默认 false） */
  keepAudio?: boolean
  /** 视频分镜裁剪起始秒数 */
  trimStartSec?: number
  /** 视频分镜裁剪结束秒数（0 或留空表示不截断） */
  trimEndSec?: number
  /** HTML 分镜的独立 HTML/CSS/JS 源码 */
  htmlCode?: string
  subtitle?: string
  desc: string
  /** 分镜所需素材（Markdown） */
  materials?: string
  attrs?: Record<string, string>
  /** 是否播放动画：true = 动画（默认），false = 静态（不播动画，静止展示满时长） */
  animated?: boolean
  /** 分镜时长（秒）；留空时自动按字幕轨（含留白）推算 */
  durationSec?: number
  /** 兼容旧版单条语音 URL */
  audio?: string
  /** 按字幕行逐条生成的语音列表（一行一个语音文件） */
  lineAudios?: CanvasLineAudio[]
  /** 轨道 1：结构化字幕/语音时间轴（支持每句独立留白 gapAfterSec） */
  cues?: CanvasSubtitleCue[]
  /** 轨道 2：底层动画帧触发点（支持无字幕触发、抢拍/滞后触发与独立音效） */
  triggers?: CanvasAnimTrigger[]
  /** 本分镜音效 URL（可选） */
  sfx?: string
  /** 本分镜音效音量 0~1（默认 0.7） */
  sfxVolume?: number
  code: string
  lockCode?: boolean
  lockAudio?: boolean
}

/** 判断一个分镜是否具备可预览/可导出的内容 */
export function isShotRenderable(
  shot: Pick<CanvasShotItem, 'shotType' | 'mediaUrl' | 'htmlCode' | 'code'>,
): boolean {
  const t = shot.shotType ?? 'canvas'
  if (t === 'image' || t === 'video') return Boolean((shot.mediaUrl ?? '').trim())
  if (t === 'html') return Boolean((shot.htmlCode ?? shot.code ?? '').trim())
  return Boolean((shot.code ?? '').trim())
}

/**
 * 为 image / video / html 类型分镜自动生成对应的 Motion Canvas 场景代码，
 * 让所有分镜统一走同一套时间轴、字幕、音效与多进程 GPU 导出管线。
 */
const LOCAL_MEDIA_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|bmp|avif|mp4|webm|mov|m4v|mkv|mp3|wav|ogg|m4a|aac|flac)$/i

/** 将本机磁盘绝对路径或 file:// URL 统一转为后端 /api/local-file?path=...，供浏览器 Canvas / Audio / Video 加载 */
export function resolveCanvasMediaSrc(raw: string, apiBaseUrl = ''): string {
  const s = (raw ?? '').trim()
  if (!s) return ''
  const base = apiBaseUrl.trim().replace(/\/+$/, '')
  if (/^(?:https?:|data:|blob:)/i.test(s)) return s
  if (s.startsWith('/api/')) return base ? `${base}${s}` : s
  if (/^file:\/\/\//i.test(s)) {
    const localPath = decodeURIComponent(s.replace(/^file:\/\/\/?/i, ''))
    return `${base}/api/local-file?path=${encodeURIComponent(localPath)}`
  }
  if (/^[a-zA-Z]:[\\/]/.test(s) || (/^\/(?!api\/)/.test(s) && LOCAL_MEDIA_EXT_RE.test(s))) {
    return `${base}/api/local-file?path=${encodeURIComponent(s)}`
  }
  return s
}

export function buildEffectiveShotCode(
  shot: Pick<
    CanvasShotItem,
    'shotType' | 'mediaUrl' | 'imageEffect' | 'trimStartSec' | 'trimEndSec' | 'htmlCode' | 'code' | 'durationSec'
  >,
  width: number,
  height: number,
  fallbackDurationSec = 4,
): string {
  const t = shot.shotType ?? 'canvas'
  if (t === 'canvas') return shot.code ?? ''

  const dur = Math.max(
    0.5,
    typeof shot.durationSec === 'number' && Number.isFinite(shot.durationSec) && shot.durationSec > 0
      ? shot.durationSec
      : fallbackDurationSec,
  )

  if (t === 'image') {
    const src = resolveCanvasMediaSrc(shot.mediaUrl ?? '')
    if (!src) return ''
    const eff = shot.imageEffect ?? 'none'
    const panPx = Math.round(width * 0.05)
    let animLines = `  yield* waitFor(${dur.toFixed(3)});`
    if (eff === 'zoom-in') {
      animLines = `  img().scale(1);\n  yield* img().scale(1.14, ${dur.toFixed(3)}, linear);`
    } else if (eff === 'zoom-out') {
      animLines = `  img().scale(1.14);\n  yield* img().scale(1, ${dur.toFixed(3)}, linear);`
    } else if (eff === 'pan-left') {
      animLines = `  img().scale(1.14);\n  img().x(${panPx});\n  yield* img().x(${-panPx}, ${dur.toFixed(3)}, linear);`
    } else if (eff === 'pan-right') {
      animLines = `  img().scale(1.14);\n  img().x(${-panPx});\n  yield* img().x(${panPx}, ${dur.toFixed(3)}, linear);`
    }
    return `import { makeScene2D, Img, Rect } from '@motion-canvas/2d';
import { createRef, linear, waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  const img = createRef<Img>();
  view.add(
    <Rect width={${width}} height={${height}} clip fill="#05070c">
      <Img ref={img} src={${JSON.stringify(src)}} width={${width}} height={${height}} />
    </Rect>,
  );
${animLines}
});`
  }

  if (t === 'video') {
    const src = resolveCanvasMediaSrc(shot.mediaUrl ?? '')
    if (!src) return ''
    const trimStart = Math.max(0, Number(shot.trimStartSec) || 0)
    const trimEnd = Number(shot.trimEndSec) || 0
    const clipDur = trimEnd > trimStart ? Math.min(dur, trimEnd - trimStart) : dur
    return `import { makeScene2D, Video, Rect } from '@motion-canvas/2d';
import { createRef, waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  const vid = createRef<Video>();
  view.add(
    <Rect width={${width}} height={${height}} clip fill="#000000">
      <Video ref={vid} src={${JSON.stringify(src)}} width={${width}} height={${height}} volume={0} />
    </Rect>,
  );
  vid().seek(${trimStart.toFixed(3)});
  vid().play();
  yield* waitFor(${Math.max(0.5, clipDur).toFixed(3)});
  vid().pause();
});`
  }

  // html 类型：Motion Canvas 侧生成等长占位时间轴（实时预览用 iframe 叠层，导出由后端无头 Chrome 渲染）
  return `import { makeScene2D } from '@motion-canvas/2d';
import { waitFor } from '@motion-canvas/core';

export default makeScene2D(function* () {
  yield* waitFor(${dur.toFixed(3)});
});`
}

export function getShotSubtitle(shot: Pick<CanvasShotItem, 'subtitle' | 'attrs'>): string {
  if (typeof shot.subtitle === 'string' && shot.subtitle.trim()) {
    return shot.subtitle.trim()
  }
  const attrs = shot.attrs
  if (!attrs) return ''
  const exact = attrs['字幕'] ?? attrs.subtitle ?? attrs.Subtitle
  if (typeof exact === 'string' && exact.trim()) return exact.trim()
  for (const [k, v] of Object.entries(attrs)) {
    if (/字幕|subtitle|旁白|台词|口播|解说/i.test(k) && v.trim()) return v.trim()
  }
  return ''
}

/** 按字幕文本长度估算朗读时长（秒），每行算一条字幕，中文约 4.2 字/秒。 */
export function estimateSubtitleDurationSec(subtitle: string): number {
  const lines = subtitle
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) return 2.5
  let total = 0
  for (const line of lines) {
    const clean = line.replace(/[\s\p{P}\p{S}]+/gu, '')
    total += Math.max(1.2, Math.min(20, clean.length / 4.2))
  }
  return Number(Math.max(1.5, Math.min(120, total)).toFixed(1))
}

export function resolveShotTimeline(
  shot: Pick<CanvasShotItem, 'subtitle' | 'attrs' | 'durationSec' | 'lineAudios' | 'cues' | 'triggers'>,
  defaultGapSec = 0.2,
  defaultLeadSec = 0,
): ResolvedShotTimeline {
  const cues: ResolvedSubtitleCue[] = []
  let cursor = 0
  const fallbackGap =
    typeof defaultGapSec === 'number' && Number.isFinite(defaultGapSec) && defaultGapSec >= 0
      ? Number(defaultGapSec.toFixed(3))
      : 0.2
  const fallbackLead =
    typeof defaultLeadSec === 'number' && Number.isFinite(defaultLeadSec) && defaultLeadSec >= 0
      ? Number(defaultLeadSec.toFixed(3))
      : 0

  const hasExplicitSubtitle = typeof shot.subtitle === 'string'
  const explicitSubLines = hasExplicitSubtitle
    ? shot.subtitle!
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
    : null

  // 若用户已编辑/删减过 subtitle 文本，确保 cues 与当前 subtitle 行严格一致，避免残留已删字幕的旧录音
  const effectiveCues: CanvasSubtitleCue[] | null = (() => {
    const rawCues = Array.isArray(shot.cues) && shot.cues.length > 0 ? shot.cues : null
    if (explicitSubLines !== null) {
      if (explicitSubLines.length === 0) return []
      if (
        rawCues &&
        rawCues.length === explicitSubLines.length &&
        rawCues.every((c, i) => (c.text ?? '').trim() === explicitSubLines[i])
      ) {
        return rawCues
      }
      // 按文本匹配保留未改动行的录音与留白，丢弃已删除行的旧录音
      const poolCues = [...(rawCues ?? [])]
      const poolAudios = [...(shot.lineAudios ?? [])]
      return explicitSubLines.map((line, i) => {
        const ci = poolCues.findIndex((c) => (c.text ?? '').trim() === line)
        const matchedCue = ci >= 0 ? poolCues.splice(ci, 1)[0] : undefined
        const ai = poolAudios.findIndex((a) => (a.text ?? '').trim() === line)
        const matchedAud = ai >= 0 ? poolAudios.splice(ai, 1)[0] : undefined
        return {
          id: matchedCue?.id || `s${i + 1}`,
          text: line,
          audioUrl: matchedCue?.audioUrl || matchedAud?.url || undefined,
          durationSec: matchedCue?.durationSec ?? matchedAud?.durationSec,
          gapAfterSec: matchedCue?.gapAfterSec,
        }
      })
    }
    return rawCues
  })()

  if (effectiveCues !== null) {
    for (let i = 0; i < effectiveCues.length; i += 1) {
      const c = effectiveCues[i]
      const text = (c.text ?? '').trim()
      const lineAudio = shot.lineAudios?.find((a) => (a.text ?? '').trim() === text)
      const dur =
        typeof c.durationSec === 'number' && Number.isFinite(c.durationSec) && c.durationSec > 0
          ? Number(c.durationSec.toFixed(2))
          : typeof lineAudio?.durationSec === 'number' && Number.isFinite(lineAudio.durationSec) && lineAudio.durationSec > 0
            ? Number(lineAudio.durationSec.toFixed(2))
            : text
              ? estimateSubtitleDurationSec(text)
              : 1.5
      const hasExplicitGap = typeof c.gapAfterSec === 'number' && Number.isFinite(c.gapAfterSec) && c.gapAfterSec >= 0
      const gap = hasExplicitGap
        ? Number(c.gapAfterSec!.toFixed(3))
        : fallbackGap
      const lead = fallbackLead
      cursor += lead
      const startSec = Number(cursor.toFixed(3))
      const endSec = Number((cursor + dur).toFixed(3))
      cues.push({
        id: (c.id ?? '').trim() || `s${i + 1}`,
        text,
        audioUrl: (c.audioUrl ?? lineAudio?.url ?? '').trim() || undefined,
        startSec,
        endSec,
        durationSec: dur,
        leadBeforeSec: lead,
        gapAfterSec: gap,
      })
      cursor = endSec + gap
    }
  } else {
    const rawSub = getShotSubtitle(shot)
    const lines = rawSub
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    for (let i = 0; i < lines.length; i += 1) {
      const lineAudio = shot.lineAudios?.[i]
      const dur =
        typeof lineAudio?.durationSec === 'number' && Number.isFinite(lineAudio.durationSec) && lineAudio.durationSec > 0
          ? Number(lineAudio.durationSec.toFixed(2))
          : estimateSubtitleDurationSec(lines[i])
      const lead = fallbackLead
      const gap = fallbackGap
      cursor += lead
      const startSec = Number(cursor.toFixed(3))
      const endSec = Number((cursor + dur).toFixed(3))
      cues.push({
        id: `s${i + 1}`,
        text: lines[i],
        audioUrl: lineAudio?.url?.trim() || undefined,
        startSec,
        endSec,
        durationSec: dur,
        leadBeforeSec: lead,
        gapAfterSec: gap,
      })
      cursor = endSec + gap
    }
  }

  // 解析轨道 2 触发点绝对时间
  const triggerTimes: Record<string, number> = {}
  let prevTriggerSec = 0
  if (Array.isArray(shot.triggers)) {
    for (const tr of shot.triggers) {
      const offset = typeof tr.offsetSec === 'number' && Number.isFinite(tr.offsetSec) ? tr.offsetSec : 0
      let t = 0
      if (tr.type === 'start') {
        t = Math.max(0, offset)
      } else if (tr.type === 'subtitle') {
        const hit =
          cues.find((c) => c.id === tr.cueId) ??
          (tr.cueId && /^s?(\d+)$/i.test(tr.cueId)
            ? cues[Number(tr.cueId.replace(/^s/i, '')) - 1]
            : undefined)
        t = Math.max(0, (hit?.startSec ?? prevTriggerSec) + offset)
      } else {
        t = Math.max(0, prevTriggerSec + offset)
      }
      t = Number(t.toFixed(3))
      triggerTimes[tr.id] = t
      prevTriggerSec = t
    }
  }

  const explicitDur =
    typeof shot.durationSec === 'number' && Number.isFinite(shot.durationSec) && shot.durationSec > 0
      ? Number(shot.durationSec.toFixed(2))
      : 0
  const cuesTotal = Number(cursor.toFixed(2))
  const totalDurationSec = explicitDur > 0 ? Math.max(explicitDur, cuesTotal) : cuesTotal

  return { cues, triggerTimes, totalDurationSec }
}

export function resolveShotLineDurations(
  shot: Pick<CanvasShotItem, 'subtitle' | 'attrs' | 'lineAudios' | 'cues'>,
  defaultGapSec = 0.2,
  defaultLeadSec = 0,
): number[] | undefined {
  const tl = resolveShotTimeline(shot, defaultGapSec, defaultLeadSec)
  if (tl.cues.length === 0) return undefined
  return tl.cues.map((c) => c.durationSec)
}

export function resolveShotDurationSec(
  shot: Pick<CanvasShotItem, 'durationSec' | 'subtitle' | 'attrs' | 'lineAudios' | 'cues'>,
  defaultGapSec = 0.2,
  defaultLeadSec = 0,
): number {
  const tl = resolveShotTimeline(shot, defaultGapSec, defaultLeadSec)
  return tl.totalDurationSec
}

function parseSrtTimestampSec(raw: string): number {
  const m = raw.trim().match(/^(\d+):(\d+):(\d+)[,.](\d+)$/)
  if (!m) return 0
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0').slice(0, 3)) / 1000
}

/**
 * 将 SRT 字幕或纯文本按条拆分为「一字幕一帧」列表（自动保留 SRT 精确时长或按字数推算时长）。
 */
export function parseSubtitlesToFrames(rawText: string): Array<{ subtitle: string; durationSec: number }> {
  const text = rawText.replace(/\r\n/g, '\n').trim()
  if (!text) return []

  // 1. 尝试解析标准 SRT 格式
  const srtRe = /(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*\n([\s\S]*?)(?=\n{2,}|\n\d+\s*\n\d{1,2}:\d{2}:\d{2}|$)/g
  const srtMatches = [...text.matchAll(srtRe)]
  if (srtMatches.length > 0) {
    return srtMatches
      .map((m) => {
        const start = parseSrtTimestampSec(m[1])
        const end = parseSrtTimestampSec(m[2])
        const sub = m[3]
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .join(' ')
        const dur = end > start ? Number(Math.max(0.6, end - start).toFixed(2)) : estimateSubtitleDurationSec(sub)
        return { subtitle: sub, durationSec: dur }
      })
      .filter((x) => x.subtitle.length > 0)
  }

  // 2. 纯文本：严格一行算一条字幕（不按标点二次拆分）
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => ({
      subtitle: line,
      durationSec: estimateSubtitleDurationSec(line),
    }))
}

export const DEFAULT_CANVAS_SHOTS: CanvasShotItem[] = [
  {
    id: 'mc-1',
    name: '开场标题',
    desc: '深蓝背景上居中浮现主标题与副标题，带平滑缩放与淡入动效',
    code: `import { makeScene2D, Rect, Txt } from '@motion-canvas/2d';
import { all, createRef, easeOutCubic, waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  const title = createRef<Txt>();
  const sub = createRef<Txt>();
  const bar = createRef<Rect>();

  view.add(
    <>
      <Txt
        ref={title}
        text="Motion Canvas 分镜"
        fontSize={84}
        fontWeight={700}
        fill="#f8fafc"
        y={-40}
        opacity={0}
        scale={0.9}
      />
      <Rect
        ref={bar}
        width={0}
        height={6}
        radius={3}
        fill="#38bdf8"
        y={34}
      />
      <Txt
        ref={sub}
        text="每个分镜可独立预览、编辑，最终一键合成 HTML 或视频"
        fontSize={32}
        fill="#94a3b8"
        y={90}
        opacity={0}
      />
    </>
  );

  yield* all(
    title().opacity(1, 0.7, easeOutCubic),
    title().scale(1, 0.7, easeOutCubic),
    bar().width(420, 0.8, easeOutCubic),
  );
  yield* sub().opacity(1, 0.6, easeOutCubic);
  yield* waitFor(1.2);
});`,
  },
  {
    id: 'mc-2',
    name: '核心要点卡片',
    desc: '三张圆角卡片依次弹出展示核心亮点',
    code: `import { makeScene2D, Layout, Rect, Txt } from '@motion-canvas/2d';
import { all, createRef, easeOutBack, waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  const cards = [createRef<Rect>(), createRef<Rect>(), createRef<Rect>()];
  const labels = ['拆解分镜', '独立预览', '一键合成'];
  const colors = ['#38bdf8', '#a78bfa', '#34d399'];

  view.add(
    <Layout layout direction="row" gap={48} alignItems="center" justifyContent="center">
      {labels.map((label, i) => (
        <Rect
          ref={cards[i]}
          width={360}
          height={240}
          radius={24}
          fill="#111827"
          stroke={colors[i]}
          lineWidth={3}
          scale={0}
          opacity={0}
          layout
          alignItems="center"
          justifyContent="center"
        >
          <Txt text={label} fontSize={42} fontWeight={600} fill={colors[i]} />
        </Rect>
      ))}
    </Layout>
  );

  for (let i = 0; i < cards.length; i++) {
    yield* all(
      cards[i]().scale(1, 0.45, easeOutBack),
      cards[i]().opacity(1, 0.35),
    );
  }
  yield* waitFor(1.2);
});`,
  },
]

// 兼容 AI 常误写的 node().scaleX(...) / node().scaleY(...)，自动代理到 Motion Canvas 原生的 scale.x / scale.y
const mcNodeProto = mc2d.Node.prototype as unknown as Record<string, unknown>
if (typeof mcNodeProto.scaleX !== 'function') {
  mcNodeProto.scaleX = function (this: mc2d.Node, ...args: unknown[]) {
    return (this.scale.x as (...a: unknown[]) => unknown)(...args)
  }
}
if (typeof mcNodeProto.scaleY !== 'function') {
  mcNodeProto.scaleY = function (this: mc2d.Node, ...args: unknown[]) {
    return (this.scale.y as (...a: unknown[]) => unknown)(...args)
  }
}

// Compile cache keyed by raw scene code
const compiledCodeCache = new Map<string, string>()
// 启动时生成一次缓存穿透戳，确保本地 /api/media/ 素材绕过浏览器历史 immutable 磁盘缓存
const MEDIA_CACHE_BUST = Date.now().toString(36)

// 当前正在执行的分镜双轨时间轴上下文（供 @createflow/timeline 的 atCue / atTime / atTrigger 读取）
let activeTimelineCtx: {
  startSec: number
  timeline: ResolvedShotTimeline
} | null = null

function* waitUntilSceneSec(targetSec: number): ThreadGenerator {
  if (!activeTimelineCtx) return
  const elapsed = useTime() - activeTimelineCtx.startSec
  const wait = Math.max(0, targetSec) - elapsed
  if (wait > 0.005) {
    yield* waitFor(wait)
  }
}

const createflowTimelineModule = {
  /** 等到本分镜绝对时间点 sec（秒）触发，适合无字幕开场/过场动画 */
  atTime: function* (sec: number): ThreadGenerator {
    yield* waitUntilSceneSec(Number(sec) || 0)
  },
  /** 等到指定字幕条（支持 's1'/'s2' 或 0-based 下标）开始时触发；offsetSec 可填负数抢拍或正数滞后 */
  atCue: function* (cueIdOrIndex: string | number, offsetSec = 0): ThreadGenerator {
    if (!activeTimelineCtx) return
    const cues = activeTimelineCtx.timeline.cues
    const cue =
      typeof cueIdOrIndex === 'number'
        ? cues[cueIdOrIndex]
        : cues.find((c) => c.id === cueIdOrIndex) ??
          (/^s?(\d+)$/i.test(cueIdOrIndex)
            ? cues[Number(cueIdOrIndex.replace(/^s/i, '')) - 1]
            : undefined)
    if (!cue) return
    yield* waitUntilSceneSec(Math.max(0, cue.startSec + (Number(offsetSec) || 0)))
  },
  /** 等到轨道 2 中声明的 triggerId 对应时间点触发 */
  atTrigger: function* (triggerId: string, offsetSec = 0): ThreadGenerator {
    if (!activeTimelineCtx) return
    const base = activeTimelineCtx.timeline.triggerTimes[triggerId]
    if (typeof base !== 'number') return
    yield* waitUntilSceneSec(Math.max(0, base + (Number(offsetSec) || 0)))
  },
}

const safeJsxRuntime = {
  ...mcJsxRuntime,
  jsx(type: unknown, config: unknown, key?: unknown) {
    return (mcJsxRuntime.jsx as (t: unknown, c: unknown, k?: unknown) => unknown)(
      type,
      config ?? {},
      key,
    )
  },
  jsxs(type: unknown, config: unknown, key?: unknown) {
    return (mcJsxRuntime.jsxs as (t: unknown, c: unknown, k?: unknown) => unknown)(
      type,
      config ?? {},
      key,
    )
  },
  jsxDEV(type: unknown, config: unknown, key?: unknown) {
    return (mcJsxRuntime.jsx as (t: unknown, c: unknown, k?: unknown) => unknown)(
      type,
      config ?? {},
      key,
    )
  },
}

function customRequire(id: string): unknown {
  if (id === '@createflow/timeline' || id === 'createflow/timeline') {
    return createflowTimelineModule
  }
  if (id === '@motion-canvas/core' || id.startsWith('@motion-canvas/core/')) {
    return mcCore
  }
  if (
    id === '@motion-canvas/2d/lib/jsx-runtime' ||
    id === '@motion-canvas/2d/jsx-runtime' ||
    id === '@motion-canvas/2d/lib/jsx-dev-runtime' ||
    id === '@motion-canvas/2d/jsx-dev-runtime'
  ) {
    return safeJsxRuntime
  }
  if (id === '@motion-canvas/2d' || id.startsWith('@motion-canvas/2d/')) {
    return mc2d
  }
  throw new Error(`分镜代码引用了不支持的模块：${id}（支持 @motion-canvas/core、@motion-canvas/2d 与 @createflow/timeline）`)
}

async function compileSceneCode(apiBaseUrl: string, rawCode: string): Promise<string> {
  const cached = compiledCodeCache.get(rawCode)
  if (cached) return cached

  const resp = await fetch(`${apiBaseUrl}/api/motion-canvas/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: rawCode }),
  })
  const data = (await resp.json().catch(() => ({}))) as { code?: string; error?: string }
  if (!resp.ok || !data.code) {
    throw new Error(data.error || `编译分镜失败 (${resp.status})`)
  }
  if (compiledCodeCache.size > 200) {
    compiledCodeCache.clear()
  }
  compiledCodeCache.set(rawCode, data.code)
  return data.code
}

function splitSubtitleLines(subtitle?: string): string[] {
  return (subtitle ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
}

function mountSubtitleOverlay(view: View2D, initialText: string): { box: mc2d.Rect; txt: mc2d.Txt } | null {
  const vw = view.width()
  const vh = view.height()
  const fontSize = Math.max(24, Math.round(Math.min(vw, vh) * 0.042))
  const padX = Math.round(fontSize * 0.65)
  const padY = Math.round(fontSize * 0.32)
  const bottomY = Math.round(vh / 2 - Math.max(54, vh * 0.085))
  const maxWidth = Math.round(vw * 0.86)

  const txtNode = new mc2d.Txt({
    text: initialText.trim(),
    fontSize,
    fontWeight: 600,
    fill: '#ffffff',
    stroke: 'rgba(0, 0, 0, 0.85)',
    lineWidth: Math.max(2, Math.round(fontSize * 0.08)),
    strokeFirst: true,
    textWrap: true,
    maxWidth,
    textAlign: 'center',
    lineHeight: Math.round(fontSize * 1.35),
  })

  const box = new mc2d.Rect({
    y: bottomY,
    padding: [padY, padX],
    radius: Math.round(fontSize * 0.28),
    fill: 'rgba(0, 0, 0, 0.62)',
    opacity: initialText.trim() ? 1 : 0,
    layout: true,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
    children: [txtNode],
  })

  view.add(box)
  return { box, txt: txtNode }
}

function* playResolvedCues(
  overlay: { box: mc2d.Rect; txt: mc2d.Txt },
  cues: ResolvedSubtitleCue[],
): ThreadGenerator {
  for (let i = 0; i < cues.length; i += 1) {
    const c = cues[i]
    if (c.leadBeforeSec > 0.005) {
      overlay.box.opacity(0)
      yield* waitFor(c.leadBeforeSec)
    }
    if (c.text) {
      overlay.txt.text(c.text)
      overlay.box.opacity(1)
    } else {
      overlay.box.opacity(0)
    }
    if (c.durationSec > 0.01) {
      yield* waitFor(c.durationSec)
    }
    if (c.gapAfterSec > 0.005) {
      // 句尾留白期间隐藏字幕，留给无字幕过渡动画干净画面
      overlay.box.opacity(0)
      yield* waitFor(c.gapAfterSec)
    }
  }
}

function wrapSceneRunnerForFrame(
  rawRunner: (view: View2D) => ThreadGenerator,
  opts: {
    durationSec?: number
    animated?: boolean
    subtitle?: string
    lineDurations?: number[]
    cues?: CanvasSubtitleCue[]
    triggers?: CanvasAnimTrigger[]
    defaultGapSec?: number
    defaultLeadSec?: number
  },
): (view: View2D) => ThreadGenerator {
  const timeline = resolveShotTimeline(
    {
      subtitle: opts.subtitle,
      durationSec: opts.durationSec,
      cues: opts.cues,
      triggers: opts.triggers,
      lineAudios:
        Array.isArray(opts.lineDurations) && opts.lineDurations.length > 0
          ? splitSubtitleLines(opts.subtitle).map((text, i) => ({
              text,
              url: '',
              durationSec: opts.lineDurations![i],
            }))
          : undefined,
    },
    opts.defaultGapSec ?? 0.2,
    opts.defaultLeadSec ?? 0,
  )
  const isStatic = opts.animated === false

  return function* (view: View2D) {
    const startSec = useTime()
    activeTimelineCtx = { startSec, timeline }
    const totalTargetSec = timeline.totalDurationSec > 0 ? timeline.totalDurationSec : 2.5

    if (isStatic) {
      const gen = rawRunner(view)
      gen.next()
      if (timeline.cues.length > 0) {
        const overlay = mountSubtitleOverlay(view, timeline.cues[0].text)
        if (overlay) {
          yield* playResolvedCues(overlay, timeline.cues)
        }
      } else {
        yield* waitFor(totalTargetSec)
      }
      const rem = totalTargetSec - (useTime() - startSec)
      if (rem > 0.02) yield* waitFor(rem)
      return
    }

    if (timeline.cues.length > 0) {
      const overlay = mountSubtitleOverlay(view, timeline.cues[0].text)
      if (overlay) {
        // 双轨并行：轨道 1 播放字幕（含留白隐藏），轨道 2 执行动画帧（通过 atCue / atTime 精准卡点）
        yield* all(rawRunner(view), playResolvedCues(overlay, timeline.cues))
      } else {
        yield* rawRunner(view)
      }
    } else {
      yield* rawRunner(view)
    }

    if (timeline.totalDurationSec > 0) {
      const elapsed = useTime() - startSec
      const remaining = timeline.totalDurationSec - elapsed
      if (remaining > 0.02) {
        yield* waitFor(remaining)
      }
    }
  }
}

function extractSceneImageUrls(patchedJs: string): string[] {
  const urls = new Set<string>()
  const re = /["']((?:https?:\/\/[^"'\s]+|\/api\/media\/[^"'\s]+|\/api\/local-file\?[^"'\s]+))["']/g
  for (const m of patchedJs.matchAll(re)) {
    const u = m[1]
    const decoded = u.includes('/api/local-file?')
      ? (() => {
          try {
            return decodeURIComponent(u)
          } catch {
            return u
          }
        })()
      : u
    if (/\/api\/media\/|\.(png|jpe?g|webp|gif|svg|bmp|avif)(?:\?|$)/i.test(decoded)) {
      urls.add(u)
    }
  }
  return [...urls]
}

async function preloadSceneImages(urls: string[]): Promise<void> {
  const imgPool = (mc2d.Img as unknown as { pool?: Record<string, HTMLImageElement> }).pool
  if (!imgPool || urls.length === 0) return
  await Promise.all(
    urls.map(
      (rawUrl) =>
        new Promise<void>((resolve) => {
          const existing = imgPool[rawUrl]
          if (existing && existing.complete && existing.naturalWidth > 0) {
            resolve()
            return
          }
          const img = document.createElement('img')
          img.crossOrigin = 'anonymous'
          const done = () => {
            img.onload = null
            img.onerror = null
            resolve()
          }
          img.onload = done
          img.onerror = done
          img.src = rawUrl
          imgPool[rawUrl] = img
        }),
    ),
  )
}

function patchMediaUrlsInCompiledJs(compiledJs: string, apiBaseUrl = ''): string {
  const base = apiBaseUrl.trim().replace(/\/+$/, '')
  // 1. 将编译后 JS 中的本地磁盘路径 / file:// 媒体路径重写为 ${base}/api/local-file?path=...
  let out = compiledJs.replace(
    /(["'])((?:file:\/\/\/[^"']+|(?:[a-zA-Z]:(?:\\\\|\\|\/))[^"']+\.(?:png|jpe?g|webp|gif|svg|bmp|avif|mp4|webm|mov|m4v|mkv|mp3|wav|ogg|m4a|aac|flac)))\1/gi,
    (_full, quote: string, rawPath: string) => {
      const normalized = rawPath.replace(/\\\\/g, '\\')
      const resolved = resolveCanvasMediaSrc(normalized, base)
      return `${quote}${resolved}${quote}`
    },
  )
  // 2. 将相对的 /api/local-file?... 补全为带 apiBaseUrl 前缀的完整地址
  if (base) {
    out = out.replace(
      /(["'])(\/api\/local-file\?[^"']+)\1/g,
      (_full, quote: string, rel: string) => `${quote}${base}${rel}${quote}`,
    )
  }
  // 3. 给 /api/media/:id 追加 apiBaseUrl 前缀（若缺失）及 cache-bust 参数
  return out.replace(
    /(["'])((?:https?:\/\/(?:127\.0\.0\.1|localhost):\d+)?\/api\/media\/[A-Za-z0-9_-]+)\1/g,
    (_full, quote: string, rawUrl: string) => {
      const full = rawUrl.startsWith('/api/') && base ? `${base}${rawUrl}` : rawUrl
      return `${quote}${full}?cb=${MEDIA_CACHE_BUST}${quote}`
    },
  )
}

function evaluateSceneDescription(
  compiledJs: string,
  sceneName: string,
  frameOpts?: {
    apiBaseUrl?: string
    durationSec?: number
    animated?: boolean
    subtitle?: string
    lineDurations?: number[]
    cues?: CanvasSubtitleCue[]
    triggers?: CanvasAnimTrigger[]
    defaultGapSec?: number
    defaultLeadSec?: number
  },
): FullSceneDescription {
  const patchedJs = patchMediaUrlsInCompiledJs(compiledJs, frameOpts?.apiBaseUrl ?? '')
  const moduleObj: { exports: Record<string, unknown> } = { exports: {} }
  const fn = new Function('require', 'exports', 'module', 'atCue', 'atTime', 'atTrigger', patchedJs) as (
    req: (id: string) => unknown,
    exp: Record<string, unknown>,
    mod: { exports: Record<string, unknown> },
    atCue: typeof createflowTimelineModule.atCue,
    atTime: typeof createflowTimelineModule.atTime,
    atTrigger: typeof createflowTimelineModule.atTrigger,
  ) => void
  fn(
    customRequire,
    moduleObj.exports,
    moduleObj,
    createflowTimelineModule.atCue,
    createflowTimelineModule.atTime,
    createflowTimelineModule.atTrigger,
  )

  const exported = (moduleObj.exports.default ?? moduleObj.exports) as unknown
  const desc =
    typeof exported === 'function'
      ? makeScene2D(exported as Parameters<typeof makeScene2D>[0])
      : exported

  if (!desc || typeof desc !== 'object' || !('klass' in desc)) {
    throw new Error(`分镜「${sceneName}」未导出有效的 makeScene2D 场景`)
  }

  const full = { ...(desc as Record<string, unknown>) } as unknown as FullSceneDescription
  if (typeof full.config === 'function') {
    full.config = wrapSceneRunnerForFrame(
      full.config as (view: View2D) => ThreadGenerator,
      frameOpts ?? {},
    )
  }
  full.name = sceneName
  if (!full.meta) {
    full.meta = createSceneMetadata()
  }
  full.onReplaced = new ValueDispatcher(full)
  return full
}

export interface MotionCanvasHandle {
  player: Player
  stage: Stage
  getDuration: () => number
  getFrame: () => number
  play: () => void
  pause: () => void
  togglePlayback: () => void
  seek: (frame: number) => void
  seekToScene: (index: number) => void
  destroy: () => void
}

export async function mountMotionCanvasPlayer(opts: {
  apiBaseUrl: string
  container: HTMLElement
  scenes: Array<{
    id: string
    name: string
    code: string
    subtitle?: string
    animated?: boolean
    durationSec?: number
    lineDurations?: number[]
    cues?: CanvasSubtitleCue[]
    triggers?: CanvasAnimTrigger[]
  }>
  width: number
  height: number
  fps: number
  subtitleLeadMs?: number
  subtitleGapMs?: number
  background?: string | null
  resolutionScale?: number
  autoplay?: boolean
  loop?: boolean
  onFrame?: (frame: number) => void
  onDuration?: (duration: number, sceneStarts: number[]) => void
  onState?: (state: PlayerState) => void
  onError?: (message: string) => void
}): Promise<MotionCanvasHandle> {
  const validScenes = opts.scenes.filter((s) => s.code.trim())
  if (validScenes.length === 0) {
    throw new Error('没有可预览的分镜场景')
  }

  const defaultGapSec = Math.max(0, (opts.subtitleGapMs ?? 200) / 1000)
  const defaultLeadSec = Math.max(0, (opts.subtitleLeadMs ?? 0) / 1000)
  const fullScenes: FullSceneDescription[] = []
  const imageUrlsToPreload: string[] = []
  for (let i = 0; i < validScenes.length; i++) {
    const s = validScenes[i]
    const compiled = await compileSceneCode(opts.apiBaseUrl, s.code)
    imageUrlsToPreload.push(...extractSceneImageUrls(patchMediaUrlsInCompiledJs(compiled, opts.apiBaseUrl)))
    fullScenes.push(
      evaluateSceneDescription(compiled, s.name || `分镜 ${i + 1}`, {
        apiBaseUrl: opts.apiBaseUrl,
        animated: s.animated,
        durationSec: s.durationSec,
        subtitle: s.subtitle,
        lineDurations: s.lineDurations,
        cues: s.cues,
        triggers: s.triggers,
        defaultGapSec,
        defaultLeadSec,
      }),
    )
  }

  // 预加载所有 <Img> 图片到 Img.pool，确保场景渲染第 0 帧时图片已就绪，不会触发异步属性未就绪报错
  await preloadSceneImages([...new Set(imageUrlsToPreload)])

  const project = bootstrap(
    'CreateFlowCanvas',
    { core: '3.17.2', two: '3.17.2', ui: null, vitePlugin: null },
    [DefaultPlugin()],
    { scenes: fullScenes },
    new MetaFile('project', false),
    new MetaFile('settings', false),
  )

  const resScale = opts.resolutionScale ?? 1
  const stage = new Stage()
  stage.configure({
    size: new Vector2(opts.width, opts.height),
    resolutionScale: resScale,
    background: opts.background || null,
  })
  stage.finalBuffer.style.width = '100%'
  stage.finalBuffer.style.height = '100%'
  stage.finalBuffer.style.objectFit = 'contain'
  stage.finalBuffer.style.display = 'block'

  opts.container.innerHTML = ''
  opts.container.appendChild(stage.finalBuffer)

  const player = new Player(
    project,
    {
      fps: opts.fps,
      size: new Vector2(opts.width, opts.height),
      resolutionScale: resScale,
      range: [0, Infinity],
      audioOffset: 0,
    },
    {
      paused: opts.autoplay === false,
      loop: opts.loop !== false,
    },
    0,
  )

  let currentDuration = 1
  let currentFrame = 0
  let sceneStarts: number[] = [0]

  const unsubRender = player.onRender.subscribe(async () => {
    await stage.render(player.playback.currentScene, player.playback.previousScene)
  })
  const unsubDur = player.onDurationChanged.subscribe((dur) => {
    currentDuration = Math.max(1, dur)
    sceneStarts = player.playback.onScenesRecalculated.current.map((sc) => sc.firstFrame)
    opts.onDuration?.(currentDuration, sceneStarts)
  })
  const unsubFrame = player.onFrameChanged.subscribe((f) => {
    currentFrame = f
    opts.onFrame?.(f)
  })
  const unsubState = player.onStateChanged.subscribe((st) => {
    opts.onState?.(st)
  })
  // 清理之前因坏图/缓存失败留在 Img.pool 里的失效图片条目，避免重试时一直复用失败状态
  const imgPool = (mc2d.Img as unknown as { pool?: Record<string, HTMLImageElement> }).pool
  if (imgPool) {
    for (const [k, img] of Object.entries(imgPool)) {
      if (img && img.complete && img.naturalWidth === 0) {
        delete imgPool[k]
      }
    }
  }

  const unsubLog = project.logger.onLogged.subscribe((payload) => {
    if (payload.level === 'error') {
      const base = payload.message || 'Motion Canvas 运行出错'
      // 忽略 Motion Canvas 自动等待图片就绪时的非致命提示，避免遮挡正常画面
      if (base.includes('Tried to access an asynchronous property before the node was ready')) {
        return
      }
      const urlMatch = typeof payload.remarks === 'string'
        ? payload.remarks.match(/<code>(https?:\/\/[^<]+|\/api\/[^<]+)<\/code>/)
        : null
      const msg = urlMatch?.[1] ? `${base}：${urlMatch[1]}` : base
      opts.onError?.(msg)
    }
  })

  // 等待 Player 内部锁保护下的首次时间轴重算完成（避免手动调用 recalculate 与 Player.run 竞态）
  await new Promise<void>((resolveReady) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      unsubRecalc()
      resolveReady()
    }
    const unsubRecalc = player.onRecalculated.subscribe(() => {
      currentDuration = Math.max(1, player.playback.duration)
      sceneStarts = player.playback.onScenesRecalculated.current.map((sc) => sc.firstFrame)
      opts.onDuration?.(currentDuration, sceneStarts)
      finish()
    })
    const timer = setTimeout(finish, 8000)
    if (player.playback.duration > 0) {
      currentDuration = Math.max(1, player.playback.duration)
      sceneStarts = player.playback.onScenesRecalculated.current.map((sc) => sc.firstFrame)
      opts.onDuration?.(currentDuration, sceneStarts)
      finish()
    }
  })

  player.requestSeek(0)
  if (opts.autoplay !== false) {
    player.togglePlayback(true)
  }

  return {
    player,
    stage,
    getDuration: () => currentDuration,
    getFrame: () => currentFrame,
    play: () => player.togglePlayback(true),
    pause: () => player.togglePlayback(false),
    togglePlayback: () => player.togglePlayback(),
    seek: (frame: number) => player.requestSeek(Math.max(0, Math.min(currentDuration, Math.round(frame)))),
    seekToScene: (index: number) => {
      const target = sceneStarts[index] ?? 0
      player.requestSeek(target)
    },
    destroy: () => {
      unsubRender()
      unsubDur()
      unsubFrame()
      unsubState()
      unsubLog()
      player.togglePlayback(false)
      player.deactivate()
      opts.container.innerHTML = ''
    },
  }
}

export interface MotionCanvasClipRenderer {
  canvas: HTMLCanvasElement
  getDurationSec: () => number
  getError: () => string
  seekSec: (localSec: number) => void
  seekAndWaitSec: (localSec: number) => Promise<void>
  destroy: () => void
}

/**
 * 离屏单分镜 Motion Canvas 渲染器（与 mountMotionCanvasPlayer 共用同一套编译、求值与 Stage/Player 渲染管线），
 * 供「Canvas编辑台」直接将分镜代码渲染到统一 2D 舞台画布上，并与镜头/字幕/音频轨合成。
 */
export async function createMotionCanvasClipRenderer(opts: {
  apiBaseUrl: string
  name: string
  code: string
  width: number
  height: number
  fps: number
  durationSec?: number
  animated?: boolean
  cues?: CanvasSubtitleCue[]
  triggers?: CanvasAnimTrigger[]
  background?: string | null
  onFrameReady?: () => void
  onError?: (message: string) => void
}): Promise<MotionCanvasClipRenderer> {
  const compiled = await compileSceneCode(opts.apiBaseUrl, opts.code)
  const imageUrls = extractSceneImageUrls(patchMediaUrlsInCompiledJs(compiled, opts.apiBaseUrl))
  const fullScene = evaluateSceneDescription(compiled, opts.name || '分镜', {
    apiBaseUrl: opts.apiBaseUrl,
    animated: opts.animated,
    durationSec: opts.durationSec,
    cues: opts.cues,
    triggers: opts.triggers,
  })
  if (imageUrls.length > 0) {
    await preloadSceneImages([...new Set(imageUrls)])
  }

  const project = bootstrap(
    'CreateFlowCanvasClip',
    { core: '3.17.2', two: '3.17.2', ui: null, vitePlugin: null },
    [DefaultPlugin()],
    { scenes: [fullScene] },
    new MetaFile('project', false),
    new MetaFile('settings', false),
  )

  const stage = new Stage()
  stage.configure({
    size: new Vector2(opts.width, opts.height),
    resolutionScale: 1,
    background: opts.background ?? null,
  })

  const player = new Player(
    project,
    {
      fps: opts.fps,
      size: new Vector2(opts.width, opts.height),
      resolutionScale: 1,
      range: [0, Infinity],
      audioOffset: 0,
    },
    { paused: true, loop: false },
    0,
  )

  let currentDurationFrames = Math.max(1, Math.round((opts.durationSec ?? 4) * opts.fps))
  let lastRequestedFrame = -1
  let lastError = ''
  let destroyed = false
  const renderWaiters: Array<() => void> = []

  const unsubRender = player.onRender.subscribe(async () => {
    if (destroyed) return
    await stage.render(player.playback.currentScene, player.playback.previousScene)
    opts.onFrameReady?.()
    while (renderWaiters.length > 0) {
      const fn = renderWaiters.shift()
      fn?.()
    }
  })
  const unsubDur = player.onDurationChanged.subscribe((dur) => {
    currentDurationFrames = Math.max(1, dur)
  })
  const unsubLog = project.logger.onLogged.subscribe((payload) => {
    if (payload.level === 'error') {
      const msg = payload.message || 'Motion Canvas 场景运行出错'
      if (msg.includes('Tried to access an asynchronous property before the node was ready')) return
      lastError = msg
      opts.onError?.(msg)
    }
  })

  await new Promise<void>((resolveReady) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      unsubRecalc()
      resolveReady()
    }
    const unsubRecalc = player.onRecalculated.subscribe(() => {
      currentDurationFrames = Math.max(1, player.playback.duration)
      finish()
    })
    const timer = setTimeout(finish, 4000)
    player.activate()
  })

  if (!destroyed) {
    await stage.render(player.playback.currentScene, player.playback.previousScene)
    opts.onFrameReady?.()
  }

  return {
    canvas: stage.finalBuffer,
    getDurationSec: () => currentDurationFrames / Math.max(1, opts.fps),
    getError: () => lastError,
    seekSec: (localSec: number) => {
      if (destroyed) return
      const targetFrame = Math.max(
        0,
        Math.min(currentDurationFrames - 1, Math.round(Math.max(0, localSec) * opts.fps)),
      )
      if (targetFrame === lastRequestedFrame) return
      lastRequestedFrame = targetFrame
      player.requestSeek(targetFrame)
    },
    seekAndWaitSec: async (localSec: number) => {
      if (destroyed) return
      const targetFrame = Math.max(
        0,
        Math.min(currentDurationFrames - 1, Math.round(Math.max(0, localSec) * opts.fps)),
      )
      if (targetFrame === lastRequestedFrame) return
      lastRequestedFrame = targetFrame
      await new Promise<void>((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(finish, 800)
        renderWaiters.push(finish)
        player.requestSeek(targetFrame)
      })
    },
    destroy: () => {
      destroyed = true
      unsubRender()
      unsubDur()
      unsubLog()
      player.togglePlayback(false)
      player.deactivate()
    },
  }
}

/**
 * Deterministically render every frame of all Motion Canvas scenes offscreen
 * and upload batches to the backend FFmpeg H.264 encoder to produce an MP4.
 */
export async function renderMotionCanvasToMp4(opts: {
  apiBaseUrl: string
  title: string
  scenes: Array<{
    id: string
    name: string
    code: string
    subtitle?: string
    animated?: boolean
    durationSec?: number
    lineDurations?: number[]
    cues?: CanvasSubtitleCue[]
    triggers?: CanvasAnimTrigger[]
    audio?: string
    lineAudios?: CanvasLineAudio[]
    sfx?: string
    sfxVolume?: number
  }>
  width: number
  height: number
  fps: number
  subtitleLeadMs?: number
  subtitleGapMs?: number
  background?: string | null
  bgmUrl?: string
  masterVolume?: number
  bgmVolume?: number
  sfxVolume?: number
  signal?: AbortSignal
  onProgress?: (pct: number, message: string) => void
}): Promise<{ url: string; filename: string; durationSec: number; frameCount: number }> {
  const validScenes = opts.scenes.filter((s) => s.code.trim())
  if (validScenes.length === 0) {
    throw new Error('至少需要 1 个分镜才能合成视频')
  }

  opts.onProgress?.(2, '正在并发编译 Motion Canvas 分镜…')
  const defaultGapSec = Math.max(0, (opts.subtitleGapMs ?? 200) / 1000)
  const defaultLeadSec = Math.max(0, (opts.subtitleLeadMs ?? 0) / 1000)
  const compiledList = await Promise.all(
    validScenes.map((s) => compileSceneCode(opts.apiBaseUrl, s.code)),
  )
  const fullScenes: FullSceneDescription[] = []
  const imageUrlsToPreload: string[] = []
  for (let i = 0; i < validScenes.length; i++) {
    const s = validScenes[i]
    const compiled = compiledList[i]
    imageUrlsToPreload.push(...extractSceneImageUrls(patchMediaUrlsInCompiledJs(compiled, opts.apiBaseUrl)))
    fullScenes.push(
      evaluateSceneDescription(compiled, s.name || `分镜 ${i + 1}`, {
        apiBaseUrl: opts.apiBaseUrl,
        animated: s.animated,
        durationSec: s.durationSec,
        subtitle: s.subtitle,
        lineDurations: s.lineDurations,
        cues: s.cues,
        triggers: s.triggers,
        defaultGapSec,
        defaultLeadSec,
      }),
    )
  }

  // 预加载所有 <Img> 图片到 Img.pool，确保场景渲染第 0 帧时图片已就绪，不会触发异步属性未就绪报错
  await preloadSceneImages([...new Set(imageUrlsToPreload)])

  const project = bootstrap(
    opts.title || 'CreateFlowCanvas',
    { core: '3.17.2', two: '3.17.2', ui: null, vitePlugin: null },
    [DefaultPlugin()],
    { scenes: fullScenes },
    new MetaFile('project', false),
    new MetaFile('settings', false),
  )

  const stage = new Stage()
  stage.configure({
    size: new Vector2(opts.width, opts.height),
    resolutionScale: 1,
    background: opts.background || null,
  })

  const player = new Player(
    project,
    {
      fps: opts.fps,
      size: new Vector2(opts.width, opts.height),
      resolutionScale: 1,
      range: [0, Infinity],
      audioOffset: 0,
    },
    { paused: true, loop: false },
    0,
  )

  // Recalculate timeline to determine total frame count & each scene's start time
  await player.playback.recalculate()
  const totalFrames = Math.max(1, player.playback.duration)
  const sceneFirstFrames = player.playback.onScenesRecalculated.current.map((s) => s.firstFrame)
  // 以原 150% 音量作为 100% 基准（0%–200% 对应 0x–3x 增益）
  const masterVol =
    (typeof opts.masterVolume === 'number' && Number.isFinite(opts.masterVolume)
      ? Math.max(0, Math.min(2, opts.masterVolume))
      : 1) * 1.5
  const audioTracks: Array<{ url: string; startSec: number; volume?: number; loop?: boolean }> = []
  if (opts.bgmUrl?.trim()) {
    const rawBgm = typeof opts.bgmVolume === 'number' && Number.isFinite(opts.bgmVolume) ? opts.bgmVolume : 0.22
    audioTracks.push({
      url: resolveCanvasMediaSrc(opts.bgmUrl, opts.apiBaseUrl),
      startSec: 0,
      volume: Math.max(0, Math.min(3, rawBgm * masterVol)),
      loop: true,
    })
  }
  validScenes.forEach((sc, idx) => {
    const firstFrame = sceneFirstFrames[idx] ?? 0
    const startSec = Number((firstFrame / Math.max(1, opts.fps)).toFixed(3))
    const tl = resolveShotTimeline(sc, defaultGapSec, defaultLeadSec)
    if (tl.cues.some((c) => Boolean(c.audioUrl))) {
      for (const c of tl.cues) {
        if (!c.audioUrl) continue
        audioTracks.push({
          url: c.audioUrl,
          startSec: Number((startSec + c.startSec).toFixed(3)),
          volume: masterVol,
        })
      }
    } else if (sc.audio?.trim()) {
      audioTracks.push({ url: sc.audio.trim(), startSec, volume: masterVol })
    }
    const masterSfxVol =
      typeof opts.sfxVolume === 'number' && Number.isFinite(opts.sfxVolume)
        ? Math.max(0, Math.min(1, opts.sfxVolume))
        : undefined
    if (Array.isArray(sc.triggers)) {
      for (const tr of sc.triggers) {
        const sfxU = tr.sfx?.trim()
        if (!sfxU) continue
        const t = tl.triggerTimes[tr.id] ?? 0
        const baseSfx =
          masterSfxVol !== undefined
            ? masterSfxVol
            : typeof tr.sfxVolume === 'number' && Number.isFinite(tr.sfxVolume)
              ? tr.sfxVolume
              : 0.6
        audioTracks.push({
          url: sfxU,
          startSec: Number((startSec + t).toFixed(3)),
          volume: Math.max(0, Math.min(3, baseSfx * masterVol)),
        })
      }
    }
    const sfxUrl = sc.sfx?.trim()
    if (sfxUrl) {
      const baseSfx =
        masterSfxVol !== undefined
          ? masterSfxVol
          : typeof sc.sfxVolume === 'number' && Number.isFinite(sc.sfxVolume)
            ? sc.sfxVolume
            : 0.6
      audioTracks.push({
        url: sfxUrl,
        startSec,
        volume: Math.max(0, Math.min(3, baseSfx * masterVol)),
      })
    }
  })

  // 优先尝试浏览器 WebCodecs 显卡硬编直出（零 JPEG 压图 / 零 CPU 回读 / 后端 -c:v copy 秒封装）
  const tryWebCodecsGpuRender = async (): Promise<{
    url: string
    filename: string
    durationSec: number
    frameCount: number
  } | null> => {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
      return null
    }
    const encW = opts.width & ~1
    const encH = opts.height & ~1
    if (encW < 64 || encH < 64) return null

    const is4k = encW * encH > 1920 * 1080
    const codecCandidates = is4k
      ? ['avc1.640033', 'avc1.4d0033', 'avc1.420033']
      : opts.fps > 30
        ? ['avc1.64002a', 'avc1.4d002a', 'avc1.42002a']
        : ['avc1.640028', 'avc1.64002a', 'avc1.4d0028', 'avc1.420028']

    const targetBitrate = Math.max(2_000_000, Math.min(20_000_000, Math.round(encW * encH * opts.fps * 0.12)))
    let chosenConfig: VideoEncoderConfig | null = null
    for (const codec of codecCandidates) {
      const cfg: VideoEncoderConfig = {
        codec,
        width: encW,
        height: encH,
        bitrate: targetBitrate,
        framerate: opts.fps,
        hardwareAcceleration: 'prefer-hardware',
        avc: { format: 'annexb' },
      }
      try {
        const sup = await VideoEncoder.isConfigSupported(cfg)
        if (sup.supported) {
          chosenConfig = cfg
          break
        }
      } catch {
        /* try next codec */
      }
    }
    if (!chosenConfig) return null

    const chunks: Uint8Array[] = []
    let totalBytes = 0
    let encodeErr: Error | null = null
    const encoder = new VideoEncoder({
      output: (chunk) => {
        const buf = new Uint8Array(chunk.byteLength)
        chunk.copyTo(buf)
        chunks.push(buf)
        totalBytes += buf.byteLength
      },
      error: (err) => {
        encodeErr = err instanceof Error ? err : new Error(String(err))
      },
    })

    // 若画布宽高为奇数，使用偶数尺寸离屏画布承接
    let evenCanvas: HTMLCanvasElement | null = null
    let evenCtx: CanvasRenderingContext2D | null = null
    if (encW !== opts.width || encH !== opts.height) {
      evenCanvas = document.createElement('canvas')
      evenCanvas.width = encW
      evenCanvas.height = encH
      evenCtx = evenCanvas.getContext('2d')
    }

    try {
      encoder.configure(chosenConfig)
      await player.playback.reset()
      const frameDurationUs = Math.round(1_000_000 / Math.max(1, opts.fps))
      const keyInterval = Math.max(1, Math.round(opts.fps * 2))

      for (let f = 0; f < totalFrames; f++) {
        if (opts.signal?.aborted) {
          throw new Error('已取消视频合成')
        }
        if (encodeErr) throw encodeErr

        // 控制显存队列深度，防止长视频爆显存
        while (encoder.encodeQueueSize > 8) {
          await new Promise<void>((resolve) => {
            const onDeq = () => {
              encoder.removeEventListener('dequeue', onDeq)
              resolve()
            }
            encoder.addEventListener('dequeue', onDeq, { once: true })
            setTimeout(() => {
              encoder.removeEventListener('dequeue', onDeq)
              resolve()
            }, 12)
          })
          if (encodeErr) throw encodeErr
        }

        await player.playback.seek(f)
        await stage.render(player.playback.currentScene, player.playback.previousScene)

        let src: CanvasImageSource = stage.finalBuffer
        if (evenCanvas && evenCtx) {
          evenCtx.clearRect(0, 0, encW, encH)
          evenCtx.drawImage(stage.finalBuffer, 0, 0, encW, encH)
          src = evenCanvas
        }

        const vf = new VideoFrame(src, {
          timestamp: Math.round((f * 1_000_000) / Math.max(1, opts.fps)),
          duration: frameDurationUs,
        })
        try {
          encoder.encode(vf, { keyFrame: f === 0 || f % keyInterval === 0 })
        } finally {
          vf.close()
        }

        if ((f + 1) % 15 === 0 || f === totalFrames - 1) {
          const pct = Math.min(92, Math.round(((f + 1) / totalFrames) * 87) + 5)
          opts.onProgress?.(pct, `显卡 GPU 直出编码 ${f + 1} / ${totalFrames}…`)
          await new Promise((r) => setTimeout(r, 0))
        }
      }

      await encoder.flush()
      if (encodeErr) throw encodeErr
      if (totalBytes === 0) return null

      opts.onProgress?.(95, audioTracks.length > 0 ? '显卡编码完成，正在混音封装 MP4…' : '显卡编码完成，正在封装 MP4…')
      const merged = new Uint8Array(totalBytes)
      let offset = 0
      for (const c of chunks) {
        merged.set(c, offset)
        offset += c.byteLength
      }

      const metaJson = JSON.stringify({
        fps: opts.fps,
        frameCount: totalFrames,
        title: opts.title,
        audioTracks,
      })
      const metaBytes = new TextEncoder().encode(metaJson)
      let metaBin = ''
      for (let i = 0; i < metaBytes.length; i++) metaBin += String.fromCharCode(metaBytes[i])
      const metaB64 = btoa(metaBin)

      const muxResp = await fetch(`${opts.apiBaseUrl}/api/motion-canvas/mux-h264`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Mc-Meta': metaB64,
        },
        body: merged as unknown as BodyInit,
      })
      const muxData = (await muxResp.json().catch(() => ({}))) as {
        url?: string
        filename?: string
        durationSec?: number
        frameCount?: number
        error?: string
      }
      if (!muxResp.ok || !muxData.url) {
        throw new Error(muxData.error || `封装 MP4 失败 (${muxResp.status})`)
      }
      opts.onProgress?.(100, '视频合成完成（GPU 显卡直出）')
      return {
        url: muxData.url,
        filename: muxData.filename ?? 'motion-canvas.mp4',
        durationSec: muxData.durationSec ?? Number((totalFrames / opts.fps).toFixed(2)),
        frameCount: muxData.frameCount ?? totalFrames,
      }
    } finally {
      try {
        if (encoder.state !== 'closed') encoder.close()
      } catch {
        /* ignore */
      }
    }
  }

  try {
    const gpuResult = await tryWebCodecsGpuRender()
    if (gpuResult) {
      player.deactivate()
      return gpuResult
    }
  } catch (err) {
    if (opts.signal?.aborted) {
      player.deactivate()
      throw err
    }
    // WebCodecs GPU 路径失败时自动回退到流式 FFmpeg 硬件加速管道
    opts.onProgress?.(4, '切换流式硬件编码管道…')
  }

  const startResp = await fetch(`${opts.apiBaseUrl}/api/motion-canvas/video-session/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fps: opts.fps, title: opts.title }),
  })
  const startData = (await startResp.json().catch(() => ({}))) as {
    sessionId?: string
    encoderLabel?: string
    error?: string
  }
  if (!startResp.ok || !startData.sessionId) {
    throw new Error(startData.error || '启动视频合成会话失败')
  }
  const sessionId = startData.sessionId
  const encoderTag = startData.encoderLabel ? ` · ${startData.encoderLabel}` : ''

  try {
    await player.playback.reset()

    // 4 槽位 OffscreenCanvas 并发 JPEG 编码池 + 4 路并发二进制流式上传（零 Base64 / 零临时文件）
    const ENCODE_POOL_SIZE = 4
    const BATCH_SIZE = 24
    const MAX_INFLIGHT_UPLOADS = 4
    const useOffscreen = typeof OffscreenCanvas !== 'undefined'

    interface EncodeSlot {
      canvas: OffscreenCanvas | HTMLCanvasElement
      ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
      pending: Promise<{ index: number; bytes: Uint8Array }> | null
    }

    const encodePool: EncodeSlot[] = Array.from({ length: ENCODE_POOL_SIZE }, () => {
      if (useOffscreen) {
        const c = new OffscreenCanvas(opts.width, opts.height)
        const ctx = c.getContext('2d')!
        return { canvas: c, ctx, pending: null }
      }
      const c = document.createElement('canvas')
      c.width = opts.width
      c.height = opts.height
      const ctx = c.getContext('2d')!
      return { canvas: c, ctx, pending: null }
    })

    const encodeCanvasToJpeg = async (
      canvas: OffscreenCanvas | HTMLCanvasElement,
    ): Promise<Uint8Array> => {
      if (useOffscreen && canvas instanceof OffscreenCanvas) {
        const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 })
        return new Uint8Array(await blob.arrayBuffer())
      }
      const htmlCanvas = canvas as HTMLCanvasElement
      const blob = await new Promise<Blob>((resolve, reject) => {
        htmlCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Canvas JPEG 编码失败'))),
          'image/jpeg',
          0.88,
        )
      })
      return new Uint8Array(await blob.arrayBuffer())
    }

    const packBinaryBatch = (frames: Array<{ index: number; bytes: Uint8Array }>): Uint8Array => {
      let totalSize = 0
      for (const item of frames) totalSize += 8 + item.bytes.byteLength
      const out = new Uint8Array(totalSize)
      const view = new DataView(out.buffer)
      let offset = 0
      for (const item of frames) {
        view.setUint32(offset, item.index, true)
        view.setUint32(offset + 4, item.bytes.byteLength, true)
        offset += 8
        out.set(item.bytes, offset)
        offset += item.bytes.byteLength
      }
      return out
    }

    let readyBatch: Array<{ index: number; bytes: Uint8Array }> = []
    const inflight = new Set<Promise<void>>()
    let uploadError: Error | null = null

    const dispatchBatch = async (force = false) => {
      if (uploadError) throw uploadError
      if (readyBatch.length === 0 || (!force && readyBatch.length < BATCH_SIZE)) return
      const payload = packBinaryBatch(readyBatch)
      readyBatch = []

      while (inflight.size >= MAX_INFLIGHT_UPLOADS) {
        await Promise.race(inflight)
        if (uploadError) throw uploadError
      }

      const task = (async () => {
        const r = await fetch(
          `${opts.apiBaseUrl}/api/motion-canvas/video-session/${encodeURIComponent(sessionId)}/frames-bin`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: payload as unknown as BodyInit,
          },
        )
        if (!r.ok) {
          const d = (await r.json().catch(() => ({}))) as { error?: string }
          throw new Error(d.error || `上传渲染帧失败 (${r.status})`)
        }
      })()
        .catch((err) => {
          uploadError = err instanceof Error ? err : new Error(String(err))
        })
        .finally(() => {
          inflight.delete(task)
        })

      inflight.add(task)
    }

    for (let f = 0; f < totalFrames; f++) {
      if (opts.signal?.aborted) {
        throw new Error('已取消视频合成')
      }
      if (uploadError) throw uploadError

      await player.playback.seek(f)
      await stage.render(player.playback.currentScene, player.playback.previousScene)

      const slot = encodePool[f % ENCODE_POOL_SIZE]
      if (slot.pending) {
        const encoded = await slot.pending
        slot.pending = null
        readyBatch.push(encoded)
        if (readyBatch.length >= BATCH_SIZE) {
          await dispatchBatch(false)
        }
      }

      // GPU-to-GPU 快速拷贝到离屏槽位，并交由浏览器后台线程池并发压 JPEG
      slot.ctx.clearRect(0, 0, opts.width, opts.height)
      slot.ctx.drawImage(stage.finalBuffer, 0, 0)
      const frameIdx = f
      slot.pending = encodeCanvasToJpeg(slot.canvas).then((bytes) => ({ index: frameIdx, bytes }))

      if ((f + 1) % BATCH_SIZE === 0 || f === totalFrames - 1) {
        const pct = Math.min(92, Math.round(((f + 1) / totalFrames) * 87) + 5)
        opts.onProgress?.(pct, `渲染并编码 ${f + 1} / ${totalFrames}${encoderTag}…`)
        await new Promise((r) => setTimeout(r, 0))
      }
    }

    // 收尾所有未落袋的离屏编码槽位 & 在途上传批次
    const remaining = await Promise.all(
      encodePool.map((s) => s.pending).filter((p): p is NonNullable<EncodeSlot['pending']> => p !== null),
    )
    remaining.sort((a, b) => a.index - b.index)
    for (const item of remaining) {
      readyBatch.push(item)
      if (readyBatch.length >= BATCH_SIZE) {
        await dispatchBatch(false)
      }
    }
    await dispatchBatch(true)
    await Promise.all(inflight)
    if (uploadError) throw uploadError

    opts.onProgress?.(95, audioTracks.length > 0 ? '正在混音封装 MP4…' : '正在封装 MP4…')
    const finResp = await fetch(
      `${opts.apiBaseUrl}/api/motion-canvas/video-session/${encodeURIComponent(sessionId)}/finish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioTracks }),
      },
    )
    const finData = (await finResp.json().catch(() => ({}))) as {
      url?: string
      filename?: string
      durationSec?: number
      frameCount?: number
      error?: string
    }
    if (!finResp.ok || !finData.url) {
      throw new Error(finData.error || `FFmpeg 合成视频失败 (${finResp.status})`)
    }
    opts.onProgress?.(100, '视频合成完成')
    return {
      url: finData.url,
      filename: finData.filename ?? 'motion-canvas.mp4',
      durationSec: finData.durationSec ?? Number((totalFrames / opts.fps).toFixed(2)),
      frameCount: finData.frameCount ?? totalFrames,
    }
  } catch (err) {
    void fetch(
      `${opts.apiBaseUrl}/api/motion-canvas/video-session/${encodeURIComponent(sessionId)}/abort`,
      { method: 'POST' },
    ).catch(() => {})
    throw err
  } finally {
    player.deactivate()
  }
}

export interface BundleHtmlVideoInput {
  apiBaseUrl: string
  title: string
  scenes: Array<{
    id: string
    name: string
    shotType?: CanvasShotType
    mediaUrl?: string
    imageEffect?: CanvasImageEffect
    keepAudio?: boolean
    trimStartSec?: number
    trimEndSec?: number
    htmlCode?: string
    code: string
    subtitle?: string
    animated?: boolean
    durationSec?: number
    cues?: CanvasSubtitleCue[]
    triggers?: CanvasAnimTrigger[]
    audio?: string
    lineAudios?: CanvasLineAudio[]
    sfx?: string
    sfxVolume?: number
  }>
  width: number
  height: number
  fps: number
  subtitleLeadMs?: number
  subtitleGapMs?: number
  background?: string | null
  bgmUrl?: string
  masterVolume?: number
  bgmVolume?: number
  sfxVolume?: number
}

/**
 * Bundle all Motion Canvas scenes + synced Voiceover/BGM/SFX into a standalone HTML Video file.
 */
export async function bundleMotionCanvasHtmlVideo(
  opts: BundleHtmlVideoInput,
): Promise<{ url: string; filename: string; size: number; sceneCount: number }> {
  const validScenes = opts.scenes
    .filter((s) => isShotRenderable(s))
    .map((s) => ({
      ...s,
      code:
        (s.shotType ?? 'canvas') === 'canvas'
          ? s.code
          : buildEffectiveShotCode(s, opts.width, opts.height, s.durationSec ?? 4),
    }))
  if (validScenes.length === 0) {
    throw new Error('至少需要 1 个非空分镜才能打包 HTML 视频')
  }
  const resp = await fetch(`${opts.apiBaseUrl}/api/motion-canvas/bundle-html`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: opts.title || 'Motion Canvas 分镜视频',
      width: opts.width,
      height: opts.height,
      fps: opts.fps,
      subtitleLeadMs: opts.subtitleLeadMs ?? 0,
      subtitleGapMs: opts.subtitleGapMs ?? 200,
      background: opts.background || undefined,
      bgmUrl: opts.bgmUrl || undefined,
      masterVolume: opts.masterVolume,
      bgmVolume: opts.bgmVolume,
      sfxVolume: opts.sfxVolume,
      scenes: validScenes,
    }),
  })
  const data = (await resp.json().catch(() => ({}))) as {
    url?: string
    filename?: string
    size?: number
    sceneCount?: number
    error?: string
  }
  if (!resp.ok || !data.url) {
    throw new Error(data.error || `打包 HTML 视频失败 (${resp.status})`)
  }
  return {
    url: data.url,
    filename: data.filename ?? 'motion-canvas.html',
    size: data.size ?? 0,
    sceneCount: data.sceneCount ?? validScenes.length,
  }
}

interface EmbeddedHtmlVideoApi {
  width: number
  height: number
  fps: number
  totalFrames: number
  audioTracks: Array<{ url: string; startSec: number; volume?: number; loop?: boolean }>
  canvas: HTMLCanvasElement
  seekAndRender: (frame: number) => Promise<HTMLCanvasElement>
  dispose: () => void
}

/**
 * 1. First pack a standalone HTML Video (`bundleMotionCanvasHtmlVideo`),
 * 2. Then load that exact HTML Video in an offscreen iframe (`__CF_EXPORT_MODE__ = true`)
 *    and render every frame through the HTML Video's GPU canvas into MP4 (WebCodecs GPU direct H.264,
 *    with streaming hardware FFmpeg fallback).
 */
export async function renderHtmlVideoToMp4(
  opts: BundleHtmlVideoInput & {
    /** 若外部已打包好当前版本的 HTML 视频，则直接复用该 HTML 渲染 MP4，不再重复打包/刷新 HTML */
    existingHtmlUrl?: string
    signal?: AbortSignal
    onHtmlBundled?: (htmlUrl: string, sceneCount: number) => void
    onProgress?: (pct: number, message: string) => void
  },
): Promise<{
  htmlUrl: string
  url: string
  filename: string
  durationSec: number
  frameCount: number
}> {
  let targetHtmlUrl = String(opts.existingHtmlUrl ?? '').trim()
  if (!targetHtmlUrl) {
    opts.onProgress?.(2, '前置步骤：正在打包独立 HTML 视频…')
    const bundled = await bundleMotionCanvasHtmlVideo(opts)
    targetHtmlUrl = bundled.url
    opts.onHtmlBundled?.(bundled.url, bundled.sceneCount)
  } else {
    opts.onProgress?.(3, '复用已打包的 HTML 视频…')
  }

  if (opts.signal?.aborted) {
    throw new Error('已取消视频合成')
  }

  // 优先走后端多进程无头浏览器分片并发 + GPU 显卡直出（不占用前端主线程，真正吃满多核与显卡）
  try {
    opts.onProgress?.(5, '正在启动后端多进程显卡渲染引擎…')
    const startResp = await fetch(`${opts.apiBaseUrl}/api/motion-canvas/render-mp4-parallel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        htmlUrl: targetHtmlUrl,
        title: opts.title,
      }),
    })
    if (startResp.ok) {
      const initStatus = (await startResp.json()) as { jobId?: string }
      const jobId = initStatus.jobId
      if (jobId) {
        const onAbort = () => {
          void fetch(
            `${opts.apiBaseUrl}/api/motion-canvas/render-mp4-parallel/abort?jobId=${encodeURIComponent(jobId)}`,
            { method: 'POST' },
          ).catch(() => {})
        }
        opts.signal?.addEventListener('abort', onAbort, { once: true })
        try {
          while (true) {
            if (opts.signal?.aborted) {
              onAbort()
              throw new Error('已取消视频合成')
            }
            await new Promise((r) => setTimeout(r, 280))
            const stResp = await fetch(
              `${opts.apiBaseUrl}/api/motion-canvas/render-mp4-parallel/status?jobId=${encodeURIComponent(jobId)}`,
            )
            if (!stResp.ok) throw new Error('查询后端多进程渲染状态失败')
            const st = (await stResp.json()) as {
              status: 'running' | 'muxing' | 'done' | 'error' | 'aborted'
              progress: number
              message: string
              url?: string
              filename?: string
              durationSec?: number
              frameCount?: number
              error?: string
            }
            opts.onProgress?.(st.progress, st.message)
            if (st.status === 'done' && st.url) {
              return {
                htmlUrl: targetHtmlUrl,
                url: st.url,
                filename: st.filename ?? 'motion-canvas.mp4',
                durationSec: st.durationSec ?? 0,
                frameCount: st.frameCount ?? 0,
              }
            }
            if (st.status === 'aborted') {
              throw new Error('已取消视频合成')
            }
            if (st.status === 'error') {
              throw new Error(st.error || '多进程显卡渲染失败')
            }
          }
        } finally {
          opts.signal?.removeEventListener('abort', onAbort)
        }
      }
    }
  } catch (err) {
    if (opts.signal?.aborted || (err instanceof Error && err.message.includes('已取消'))) {
      throw err
    }
    opts.onProgress?.(6, '多进程引擎不可用，自动切换为内置并发显卡渲染…')
  }

  opts.onProgress?.(6, '加载 HTML 视频到显卡渲染环境…')
  const fetchUrl = targetHtmlUrl.startsWith('/api/') ? `${opts.apiBaseUrl}${targetHtmlUrl}` : targetHtmlUrl
  const htmlResp = await fetch(fetchUrl)
  if (!htmlResp.ok) {
    throw new Error(`读取已打包 HTML 视频失败 (${htmlResp.status})`)
  }
  let htmlText = await htmlResp.text()
  const inject = '<script>window.__CF_EXPORT_MODE__=true;</script>'
  htmlText = htmlText.includes('<head>')
    ? htmlText.replace('<head>', `<head>${inject}`)
    : `${inject}${htmlText}`

  // 使用同源 Blob URL 加载 HTML 视频（保留有效 window.location.origin，避免 srcdoc 的 origin==='null'）
  const blobUrl = URL.createObjectURL(new Blob([htmlText], { type: 'text/html; charset=utf-8' }))

  interface WorkerSlot {
    iframe: HTMLIFrameElement
    api: EmbeddedHtmlVideoApi | null
  }
  const workers: WorkerSlot[] = []

  const spawnWorker = async (): Promise<WorkerSlot> => {
    const iframe = document.createElement('iframe')
    iframe.style.cssText = `position:fixed;left:-99999px;top:-99999px;width:${opts.width}px;height:${opts.height}px;opacity:0;pointer-events:none;border:0;`
    document.body.appendChild(iframe)
    const slot: WorkerSlot = { iframe, api: null }
    workers.push(slot)
    iframe.src = blobUrl

    slot.api = await new Promise<EmbeddedHtmlVideoApi>((resolvePromise, rejectPromise) => {
      const deadline = Date.now() + 90_000
      const timer = window.setInterval(() => {
        if (opts.signal?.aborted) {
          window.clearInterval(timer)
          rejectPromise(new Error('已取消视频合成'))
          return
        }
        const win = iframe.contentWindow as (Window & { __CF_HTML_VIDEO__?: EmbeddedHtmlVideoApi }) | null
        if (win?.__CF_HTML_VIDEO__) {
          window.clearInterval(timer)
          resolvePromise(win.__CF_HTML_VIDEO__)
          return
        }
        const errPre = iframe.contentDocument?.querySelector('#mc-stage pre')
        if (errPre?.textContent?.trim()) {
          window.clearInterval(timer)
          rejectPromise(new Error(`HTML 视频初始化失败：${errPre.textContent.trim().slice(0, 300)}`))
          return
        }
        if (Date.now() > deadline) {
          window.clearInterval(timer)
          rejectPromise(new Error('等待 HTML 视频初始化超时'))
        }
      }, 30)
    })
    return slot
  }

  try {
    // 先启动 1 个主 worker 获取总帧数与元信息
    const primary = await spawnWorker()
    const api = primary.api!

    const totalFrames = Math.max(1, api.totalFrames)
    const fps = Math.max(10, Math.min(60, api.fps || opts.fps))
    const width = api.width || opts.width
    const height = api.height || opts.height
    const audioTracks = Array.isArray(api.audioTracks) ? api.audioTracks : []

    // 按帧数自动开启多路并发 iframe 渲染（默认 4 路并发）
    const hw = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4
    const targetWorkers = totalFrames >= 120 ? Math.min(4, Math.max(2, Math.floor(hw / 2))) : 1
    if (targetWorkers > 1) {
      opts.onProgress?.(7, `正在启动 ${targetWorkers} 路并发渲染引擎…`)
      await Promise.all(Array.from({ length: targetWorkers - 1 }, () => spawnWorker()))
    }
    const workerCount = workers.length

    // 将 [0, totalFrames) 均匀划分为 workerCount 个连续帧段
    const segments: Array<{ worker: WorkerSlot; start: number; end: number }> = []
    const baseChunk = Math.floor(totalFrames / workerCount)
    const remainder = totalFrames % workerCount
    let cursor = 0
    for (let i = 0; i < workerCount; i++) {
      const len = baseChunk + (i < remainder ? 1 : 0)
      if (len > 0) {
        segments.push({ worker: workers[i], start: cursor, end: cursor + len })
        cursor += len
      }
    }

    // 优先走浏览器 WebCodecs 多路并发 GPU 显卡直出 H.264 编码（各段独立 Annex-B 关键帧对齐，无损拼接）
    const tryWebCodecsGpu = async (): Promise<{
      url: string
      filename: string
      durationSec: number
      frameCount: number
    } | null> => {
      if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
        return null
      }
      const encW = width & ~1
      const encH = height & ~1
      if (encW < 64 || encH < 64) return null

      const is4k = encW * encH > 1920 * 1080
      const codecCandidates = is4k
        ? ['avc1.640033', 'avc1.4d0033', 'avc1.420033']
        : fps > 30
          ? ['avc1.64002a', 'avc1.4d002a', 'avc1.42002a']
          : ['avc1.640028', 'avc1.64002a', 'avc1.4d0028', 'avc1.420028']

      const targetBitrate = Math.max(2_000_000, Math.min(20_000_000, Math.round(encW * encH * fps * 0.12)))
      let chosenConfig: VideoEncoderConfig | null = null
      for (const codec of codecCandidates) {
        const cfg: VideoEncoderConfig = {
          codec,
          width: encW,
          height: encH,
          bitrate: targetBitrate,
          framerate: fps,
          hardwareAcceleration: 'prefer-hardware',
          avc: { format: 'annexb' },
        }
        try {
          const sup = await VideoEncoder.isConfigSupported(cfg)
          if (sup.supported) {
            chosenConfig = cfg
            break
          }
        } catch {
          /* next */
        }
      }
      if (!chosenConfig) return null

      const frameDurationUs = Math.round(1_000_000 / Math.max(1, fps))
      const keyInterval = Math.max(1, Math.round(fps * 2))
      let renderedCount = 0
      let lastProgressAt = 0

      const encodeSegment = async (seg: { worker: WorkerSlot; start: number; end: number }) => {
        const segChunks: Uint8Array[] = []
        let segBytes = 0
        let encodeErr: Error | null = null
        const encoder = new VideoEncoder({
          output: (chunk) => {
            const buf = new Uint8Array(chunk.byteLength)
            chunk.copyTo(buf)
            segChunks.push(buf)
            segBytes += buf.byteLength
          },
          error: (err) => {
            encodeErr = err instanceof Error ? err : new Error(String(err))
          },
        })

        let evenCanvas: HTMLCanvasElement | null = null
        let evenCtx: CanvasRenderingContext2D | null = null
        if (encW !== width || encH !== height) {
          evenCanvas = document.createElement('canvas')
          evenCanvas.width = encW
          evenCanvas.height = encH
          evenCtx = evenCanvas.getContext('2d')
        }

        try {
          encoder.configure(chosenConfig!)
          const segApi = seg.worker.api!
          for (let f = seg.start; f < seg.end; f++) {
            if (opts.signal?.aborted) throw new Error('已取消视频合成')
            if (encodeErr) throw encodeErr

            while (encoder.encodeQueueSize > 8) {
              await new Promise<void>((resolve) => {
                const onDeq = () => {
                  encoder.removeEventListener('dequeue', onDeq)
                  resolve()
                }
                encoder.addEventListener('dequeue', onDeq, { once: true })
                setTimeout(() => {
                  encoder.removeEventListener('dequeue', onDeq)
                  resolve()
                }, 12)
              })
              if (encodeErr) throw encodeErr
            }

            const renderedCanvas = await segApi.seekAndRender(f)
            let src: CanvasImageSource = renderedCanvas
            if (evenCanvas && evenCtx) {
              evenCtx.clearRect(0, 0, encW, encH)
              evenCtx.drawImage(renderedCanvas, 0, 0, encW, encH)
              src = evenCanvas
            }

            const localIdx = f - seg.start
            const vf = new VideoFrame(src, {
              timestamp: Math.round((localIdx * 1_000_000) / Math.max(1, fps)),
              duration: frameDurationUs,
            })
            try {
              // 每段第 0 帧强制 IDR 关键帧，保证多段 Annex-B H.264 可直接无损字节拼接
              encoder.encode(vf, { keyFrame: localIdx === 0 || localIdx % keyInterval === 0 })
            } finally {
              vf.close()
            }

            renderedCount += 1
            const now = Date.now()
            if (now - lastProgressAt >= 120 || renderedCount === totalFrames) {
              lastProgressAt = now
              const pct = Math.min(92, Math.round((renderedCount / totalFrames) * 84) + 8)
              opts.onProgress?.(
                pct,
                `HTML ${segments.length} 路并发显卡渲染 ${renderedCount} / ${totalFrames}…`,
              )
            }
            if ((localIdx + 1) % 12 === 0) {
              await new Promise((r) => setTimeout(r, 0))
            }
          }

          await encoder.flush()
          if (encodeErr) throw encodeErr
          return { chunks: segChunks, bytes: segBytes }
        } finally {
          try {
            if (encoder.state !== 'closed') encoder.close()
          } catch {
            /* ignore */
          }
        }
      }

      const segResults = await Promise.all(segments.map((seg) => encodeSegment(seg)))
      const totalBytes = segResults.reduce((acc, s) => acc + s.bytes, 0)
      if (totalBytes === 0) return null

      opts.onProgress?.(95, audioTracks.length > 0 ? '正在混音封装 MP4…' : '正在封装 MP4…')
      const metaJson = JSON.stringify({
        fps,
        frameCount: totalFrames,
        title: opts.title,
        audioTracks,
      })
      const metaBytes = new TextEncoder().encode(metaJson)
      // 使用二进制 body 携带 meta（[uint32LE metaLen][meta UTF-8][h264 bytes]），避免大量音轨撑爆 HTTP Header 上限
      const packet = new Uint8Array(4 + metaBytes.byteLength + totalBytes)
      new DataView(packet.buffer).setUint32(0, metaBytes.byteLength, true)
      packet.set(metaBytes, 4)
      let offset = 4 + metaBytes.byteLength
      for (const segRes of segResults) {
        for (const c of segRes.chunks) {
          packet.set(c, offset)
          offset += c.byteLength
        }
      }

      const muxResp = await fetch(`${opts.apiBaseUrl}/api/motion-canvas/mux-h264`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Mc-Body-Meta': '1',
        },
        body: packet as unknown as BodyInit,
      })
      const muxData = (await muxResp.json().catch(() => ({}))) as {
        url?: string
        filename?: string
        durationSec?: number
        frameCount?: number
        error?: string
      }
      if (!muxResp.ok || !muxData.url) {
        throw new Error(muxData.error || `封装 MP4 失败 (${muxResp.status})`)
      }
      opts.onProgress?.(100, `视频合成完成（${segments.length} 路并发显卡直出）`)
      return {
        url: muxData.url,
        filename: muxData.filename ?? 'motion-canvas.mp4',
        durationSec: muxData.durationSec ?? Number((totalFrames / fps).toFixed(2)),
        frameCount: muxData.frameCount ?? totalFrames,
      }
    }

    try {
      const gpuRes = await tryWebCodecsGpu()
      if (gpuRes) {
        return { htmlUrl: targetHtmlUrl, ...gpuRes }
      }
    } catch (err) {
      if (opts.signal?.aborted) throw err
      opts.onProgress?.(8, '切换流式硬件编码管道…')
    }

    // 兜底：从 HTML 视频画布走 4 路并发二进制流式 FFmpeg 硬件编码
    const startResp = await fetch(`${opts.apiBaseUrl}/api/motion-canvas/video-session/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fps, title: opts.title }),
    })
    const startData = (await startResp.json().catch(() => ({}))) as {
      sessionId?: string
      encoderLabel?: string
      error?: string
    }
    if (!startResp.ok || !startData.sessionId) {
      throw new Error(startData.error || '启动视频合成会话失败')
    }
    const sessionId = startData.sessionId
    const encoderTag = startData.encoderLabel ? ` · ${startData.encoderLabel}` : ''

    try {
      const ENCODE_POOL_SIZE = 4
      const BATCH_SIZE = 24
      const MAX_INFLIGHT_UPLOADS = 4
      const useOffscreen = typeof OffscreenCanvas !== 'undefined'

      interface EncodeSlot {
        canvas: OffscreenCanvas | HTMLCanvasElement
        ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
        pending: Promise<{ index: number; bytes: Uint8Array }> | null
      }
      const encodePool: EncodeSlot[] = Array.from({ length: ENCODE_POOL_SIZE }, () => {
        if (useOffscreen) {
          const c = new OffscreenCanvas(width, height)
          return { canvas: c, ctx: c.getContext('2d')!, pending: null }
        }
        const c = document.createElement('canvas')
        c.width = width
        c.height = height
        return { canvas: c, ctx: c.getContext('2d')!, pending: null }
      })

      const encodeCanvasToJpeg = async (c: OffscreenCanvas | HTMLCanvasElement): Promise<Uint8Array> => {
        if (useOffscreen && c instanceof OffscreenCanvas) {
          const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.88 })
          return new Uint8Array(await blob.arrayBuffer())
        }
        const blob = await new Promise<Blob>((resolve, reject) => {
          ;(c as HTMLCanvasElement).toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Canvas JPEG 编码失败'))),
            'image/jpeg',
            0.88,
          )
        })
        return new Uint8Array(await blob.arrayBuffer())
      }

      const packBinaryBatch = (frames: Array<{ index: number; bytes: Uint8Array }>): Uint8Array => {
        let totalSize = 0
        for (const item of frames) totalSize += 8 + item.bytes.byteLength
        const out = new Uint8Array(totalSize)
        const view = new DataView(out.buffer)
        let offset = 0
        for (const item of frames) {
          view.setUint32(offset, item.index, true)
          view.setUint32(offset + 4, item.bytes.byteLength, true)
          offset += 8
          out.set(item.bytes, offset)
          offset += item.bytes.byteLength
        }
        return out
      }

      let readyBatch: Array<{ index: number; bytes: Uint8Array }> = []
      const inflight = new Set<Promise<void>>()
      let uploadError: Error | null = null

      const dispatchBatch = async (force = false) => {
        if (uploadError) throw uploadError
        if (readyBatch.length === 0 || (!force && readyBatch.length < BATCH_SIZE)) return
        const payload = packBinaryBatch(readyBatch)
        readyBatch = []
        while (inflight.size >= MAX_INFLIGHT_UPLOADS) {
          await Promise.race(inflight)
          if (uploadError) throw uploadError
        }
        const task = (async () => {
          const r = await fetch(
            `${opts.apiBaseUrl}/api/motion-canvas/video-session/${encodeURIComponent(sessionId)}/frames-bin`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/octet-stream' },
              body: payload as unknown as BodyInit,
            },
          )
          if (!r.ok) {
            const d = (await r.json().catch(() => ({}))) as { error?: string }
            throw new Error(d.error || `上传渲染帧失败 (${r.status})`)
          }
        })()
          .catch((err) => {
            uploadError = err instanceof Error ? err : new Error(String(err))
          })
          .finally(() => {
            inflight.delete(task)
          })
        inflight.add(task)
      }

      let fallbackRendered = 0
      let fallbackProgressAt = 0

      await Promise.all(
        segments.map(async (seg, segIdx) => {
          const slot = encodePool[segIdx % ENCODE_POOL_SIZE]
          const segApi = seg.worker.api!
          for (let f = seg.start; f < seg.end; f++) {
            if (opts.signal?.aborted) throw new Error('已取消视频合成')
            if (uploadError) throw uploadError
            const renderedCanvas = await segApi.seekAndRender(f)

            slot.ctx.clearRect(0, 0, width, height)
            slot.ctx.drawImage(renderedCanvas, 0, 0)
            const bytes = await encodeCanvasToJpeg(slot.canvas)
            readyBatch.push({ index: f, bytes })
            if (readyBatch.length >= BATCH_SIZE) await dispatchBatch(false)

            fallbackRendered += 1
            const now = Date.now()
            if (now - fallbackProgressAt >= 120 || fallbackRendered === totalFrames) {
              fallbackProgressAt = now
              const pct = Math.min(92, Math.round((fallbackRendered / totalFrames) * 84) + 8)
              opts.onProgress?.(
                pct,
                `HTML ${segments.length} 路并发渲染编码 ${fallbackRendered} / ${totalFrames}${encoderTag}…`,
              )
            }
            if ((f - seg.start + 1) % 12 === 0) {
              await new Promise((r) => setTimeout(r, 0))
            }
          }
        }),
      )

      await dispatchBatch(true)
      await Promise.all(inflight)
      if (uploadError) throw uploadError

      opts.onProgress?.(95, audioTracks.length > 0 ? '正在混音封装 MP4…' : '正在封装 MP4…')
      const finResp = await fetch(
        `${opts.apiBaseUrl}/api/motion-canvas/video-session/${encodeURIComponent(sessionId)}/finish`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioTracks }),
        },
      )
      const finData = (await finResp.json().catch(() => ({}))) as {
        url?: string
        filename?: string
        durationSec?: number
        frameCount?: number
        error?: string
      }
      if (!finResp.ok || !finData.url) {
        throw new Error(finData.error || `FFmpeg 合成视频失败 (${finResp.status})`)
      }
      opts.onProgress?.(100, '视频合成完成')
      return {
        htmlUrl: targetHtmlUrl,
        url: finData.url,
        filename: finData.filename ?? 'motion-canvas.mp4',
        durationSec: finData.durationSec ?? Number((totalFrames / fps).toFixed(2)),
        frameCount: finData.frameCount ?? totalFrames,
      }
    } catch (err) {
      void fetch(
        `${opts.apiBaseUrl}/api/motion-canvas/video-session/${encodeURIComponent(sessionId)}/abort`,
        { method: 'POST' },
      ).catch(() => {})
      throw err
    }
  } finally {
    for (const w of workers) {
      try {
        w.api?.dispose()
      } catch {
        /* ignore */
      }
      try {
        w.iframe.remove()
      } catch {
        /* ignore */
      }
    }
    URL.revokeObjectURL(blobUrl)
  }
}
