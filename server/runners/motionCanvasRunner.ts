import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createMediaTempDir } from '../storage/mediaCache'
import { join, resolve } from 'node:path'
import * as esbuild from 'esbuild'
import { cacheMediaBuffer, mediaUrlFor, resolveCachedMediaLocalPath } from '../storage/mediaCache'
import { resolveFfmpeg } from './videoDownloadRunner'

export interface MotionCanvasSceneInput {
  id: string
  name: string
  shotType?: 'canvas' | 'image' | 'video' | 'html'
  mediaUrl?: string
  imageEffect?: 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right'
  keepAudio?: boolean
  trimStartSec?: number
  trimEndSec?: number
  htmlCode?: string
  code: string
  subtitle?: string
  animated?: boolean
  durationSec?: number
  audio?: string
  lineAudios?: Array<{
    text: string
    url: string
    durationSec?: number
  }>
  cues?: Array<{
    id: string
    text: string
    audioUrl?: string
    durationSec?: number
    gapAfterSec?: number
  }>
  triggers?: Array<{
    id: string
    type: 'start' | 'subtitle' | 'after_prev'
    cueId?: string
    offsetSec?: number
    sfx?: string
    sfxVolume?: number
  }>
  sfx?: string
  sfxVolume?: number
}

/**
 * Compile a single Motion Canvas TSX/TS/JS scene snippet into CommonJS JS
 * that the browser runtime can execute synchronously via custom `require()`.
 */
export async function compileMotionCanvasScene(rawCode: string): Promise<{ code: string }> {
  const src = (rawCode ?? '').trim()
  if (!src) {
    throw new Error('场景代码不能为空')
  }
  const res = await esbuild.transform(src, {
    loader: 'tsx',
    jsx: 'automatic',
    jsxImportSource: '@motion-canvas/2d/lib',
    format: 'cjs',
    target: 'es2022',
  })
  return { code: res.code }
}

function escapeHtmlAttr(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function findChromiumExe(): string | null {
  const candidates: string[] = []
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files'
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const local = process.env.LOCALAPPDATA || ''
    candidates.push(
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local ? join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      local ? join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '',
    )
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    )
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge')
  }
  for (const p of candidates) {
    if (p && existsSync(p)) return p
  }
  return null
}

/** 使用本机无头 Chrome/Edge 将 HTML 分镜精准渲染为指定分辨率 PNG 并写入媒体缓存 */
async function renderHtmlShotToImageUrl(
  rawHtml: string,
  width: number,
  height: number,
  mediaBaseOrigin: string,
  title: string,
): Promise<string | null> {
  const exe = findChromiumExe()
  if (!exe) return null
  const tmpDir = createMediaTempDir('createflow-html-shot-')
  try {
    const htmlPath = join(tmpDir, 'shot.html')
    const pngPath = join(tmpDir, 'shot.png')
    const baseTag = `<base href="${mediaBaseOrigin}/" />`
    const fullHtml = /^\s*(?:<!doctype|<html[\s>])/i.test(rawHtml)
      ? rawHtml.includes('<head>')
        ? rawHtml.replace('<head>', `<head>${baseTag}`)
        : `${baseTag}${rawHtml}`
      : `<!doctype html><html><head><meta charset="utf-8" />${baseTag}<style>html,body{margin:0;padding:0;width:${width}px;height:${height}px;overflow:hidden;background:#05070c;}</style></head><body>${rawHtml}</body></html>`
    writeFileSync(htmlPath, fullHtml, 'utf-8')
    const fileUrl = `file:///${htmlPath.replace(/\\/g, '/')}`
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(
        exe,
        [
          '--headless=new',
          '--disable-gpu',
          '--hide-scrollbars',
          '--force-device-scale-factor=1',
          `--window-size=${width},${height}`,
          '--virtual-time-budget=2000',
          `--screenshot=${pngPath}`,
          fileUrl,
        ],
        { windowsHide: true, stdio: 'ignore' },
      )
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          /* ignore */
        }
        rejectPromise(new Error('HTML 分镜渲染超时'))
      }, 15_000)
      child.on('error', (err) => {
        clearTimeout(timer)
        rejectPromise(err)
      })
      child.on('close', () => {
        clearTimeout(timer)
        resolvePromise()
      })
    })
    if (!existsSync(pngPath)) return null
    const buf = readFileSync(pngPath)
    return await cacheMediaBuffer({
      buffer: buf,
      kind: 'image',
      mime: 'image/png',
      prompt: title,
      model: 'html-shot-render',
      nodeTitle: title,
    })
  } catch {
    return null
  } finally {
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

/** 后端兜底合成 image / video / html 分镜的 Motion Canvas 场景代码 */
function synthesizeNonCanvasCode(
  sc: MotionCanvasSceneInput,
  width: number,
  height: number,
  renderedHtmlImgUrl?: string | null,
): string {
  const t = sc.shotType ?? 'canvas'
  const dur = Math.max(0.5, typeof sc.durationSec === 'number' && sc.durationSec > 0 ? sc.durationSec : 4)
  if (t === 'html') {
    if (renderedHtmlImgUrl) {
      return `import { makeScene2D, Img, Rect } from '@motion-canvas/2d';
import { waitFor } from '@motion-canvas/core';

export default makeScene2D(function* (view) {
  view.add(
    <Rect width={${width}} height={${height}} clip fill="#05070c">
      <Img src={${JSON.stringify(renderedHtmlImgUrl)}} width={${width}} height={${height}} />
    </Rect>,
  );
  yield* waitFor(${dur.toFixed(3)});
});`
    }
    return `import { makeScene2D } from '@motion-canvas/2d';\nimport { waitFor } from '@motion-canvas/core';\nexport default makeScene2D(function* () { yield* waitFor(${dur.toFixed(3)}); });`
  }
  if (t === 'image' && sc.mediaUrl?.trim()) {
    const src = sc.mediaUrl.trim()
    const eff = sc.imageEffect ?? 'none'
    const panPx = Math.round(width * 0.05)
    let anim = `  yield* waitFor(${dur.toFixed(3)});`
    if (eff === 'zoom-in') anim = `  img().scale(1);\n  yield* img().scale(1.14, ${dur.toFixed(3)}, linear);`
    else if (eff === 'zoom-out') anim = `  img().scale(1.14);\n  yield* img().scale(1, ${dur.toFixed(3)}, linear);`
    else if (eff === 'pan-left') anim = `  img().scale(1.14);\n  img().x(${panPx});\n  yield* img().x(${-panPx}, ${dur.toFixed(3)}, linear);`
    else if (eff === 'pan-right') anim = `  img().scale(1.14);\n  img().x(${-panPx});\n  yield* img().x(${panPx}, ${dur.toFixed(3)}, linear);`
    return `import { makeScene2D, Img, Rect } from '@motion-canvas/2d';
import { createRef, linear, waitFor } from '@motion-canvas/core';
export default makeScene2D(function* (view) {
  const img = createRef<Img>();
  view.add(<Rect width={${width}} height={${height}} clip fill="#05070c"><Img ref={img} src={${JSON.stringify(src)}} width={${width}} height={${height}} /></Rect>);
${anim}
});`
  }
  if (t === 'video' && sc.mediaUrl?.trim()) {
    const src = sc.mediaUrl.trim()
    const trimStart = Math.max(0, Number(sc.trimStartSec) || 0)
    const trimEnd = Number(sc.trimEndSec) || 0
    const clipDur = trimEnd > trimStart ? Math.min(dur, trimEnd - trimStart) : dur
    return `import { makeScene2D, Video, Rect } from '@motion-canvas/2d';
import { createRef, waitFor } from '@motion-canvas/core';
export default makeScene2D(function* (view) {
  const vid = createRef<Video>();
  view.add(<Rect width={${width}} height={${height}} clip fill="#000000"><Video ref={vid} src={${JSON.stringify(src)}} width={${width}} height={${height}} volume={0} /></Rect>);
  vid().seek(${trimStart.toFixed(3)});
  vid().play();
  yield* waitFor(${Math.max(0.5, clipDur).toFixed(3)});
  vid().pause();
});`
  }
  return sc.code
}

/**
 * Bundle all Motion Canvas scenes + `@motion-canvas/core` + `@motion-canvas/2d`
 * into a 100% self-contained standalone `.html` player and save it to media cache.
 */
export async function bundleMotionCanvasHtml(opts: {
  title?: string
  width?: number
  height?: number
  fps?: number
  subtitleLeadMs?: number
  subtitleGapMs?: number
  background?: string
  bgmUrl?: string
  masterVolume?: number
  bgmVolume?: number
  sfxVolume?: number
  cardMode?: boolean
  scenes: MotionCanvasSceneInput[]
}): Promise<{ url: string; filename: string; size: number; sceneCount: number }> {
  const scenes = (opts.scenes ?? []).filter((s) => {
    const t = s.shotType ?? 'canvas'
    if (t === 'image' || t === 'video') return Boolean((s.mediaUrl ?? '').trim() || s.code?.trim())
    if (t === 'html') return Boolean((s.htmlCode ?? s.code ?? '').trim())
    return Boolean(s.code?.trim())
  })
  if (scenes.length === 0) {
    throw new Error('至少需要 1 个非空分镜场景才能合成 HTML')
  }

  const width = Math.max(320, Math.min(3840, Math.round(opts.width ?? 1920)))
  const height = Math.max(240, Math.min(2160, Math.round(opts.height ?? 1080)))
  const fps = Math.max(10, Math.min(60, Math.round(opts.fps ?? 30)))
  const subtitleLeadSec = Math.max(0, Math.min(5, (opts.subtitleLeadMs ?? 0) / 1000))
  const subtitleGapSec = Math.max(0, Math.min(5, (opts.subtitleGapMs ?? 200) / 1000))
  const background = (opts.background ?? '').trim() || null
  const title = (opts.title ?? 'Motion Canvas 分镜视频').trim() || 'Motion Canvas 分镜视频'
  const bgmUrl = (opts.bgmUrl ?? '').trim() || ''
  const masterVolume =
    typeof opts.masterVolume === 'number' && Number.isFinite(opts.masterVolume)
      ? Math.max(0, Math.min(2, opts.masterVolume))
      : 1
  const bgmVolume =
    typeof opts.bgmVolume === 'number' && Number.isFinite(opts.bgmVolume)
      ? Math.max(0, Math.min(1, opts.bgmVolume))
      : 0.22
  const sfxVolume =
    typeof opts.sfxVolume === 'number' && Number.isFinite(opts.sfxVolume)
      ? Math.max(0, Math.min(1, opts.sfxVolume))
      : 0.6
  const mediaBaseOrigin = mediaUrlFor('').replace(/\/api\/media\/?$/, '')

  const stageDir = createMediaTempDir('createflow-mc-html-')
  try {
    const sceneImports: string[] = []
    const sceneDefs: string[] = []

    const timelineFile = join(stageDir, 'timeline.ts')
    writeFileSync(
      timelineFile,
      `import { useTime, waitFor } from '@motion-canvas/core';
let ctx: { startSec: number; cues: Array<{ id: string; startSec: number }>; triggerTimes: Record<string, number> } | null = null;
export function __setActiveTimeline(next: typeof ctx) { ctx = next; }
function* waitUntil(targetSec: number) {
  if (!ctx) return;
  const w = Math.max(0, targetSec) - (useTime() - ctx.startSec);
  if (w > 0.005) yield* waitFor(w);
}
export function* atTime(sec: number) { yield* waitUntil(Number(sec) || 0); }
export function* atCue(idOrIdx: string | number, offsetSec = 0) {
  if (!ctx) return;
  const cue = typeof idOrIdx === 'number'
    ? ctx.cues[idOrIdx]
    : ctx.cues.find((c) => c.id === idOrIdx) ?? (/^s?(\\d+)$/i.test(idOrIdx) ? ctx.cues[Number(idOrIdx.replace(/^s/i, '')) - 1] : undefined);
  if (!cue) return;
  yield* waitUntil(Math.max(0, cue.startSec + (Number(offsetSec) || 0)));
}
export function* atTrigger(id: string, offsetSec = 0) {
  if (!ctx) return;
  const base = ctx.triggerTimes[id];
  if (typeof base !== 'number') return;
  yield* waitUntil(Math.max(0, base + (Number(offsetSec) || 0)));
}
`,
      'utf-8',
    )

    const preloadImageUrlSet = new Set<string>()
    for (let idx = 0; idx < scenes.length; idx += 1) {
      const sc = scenes[idx]
      let effectiveCode = sc.code ?? ''
      if (sc.shotType === 'html') {
        const htmlRaw = (sc.htmlCode ?? sc.code ?? '').trim()
        const renderedImg = htmlRaw
          ? await renderHtmlShotToImageUrl(htmlRaw, width, height, mediaBaseOrigin, sc.name || `分镜 ${idx + 1}`)
          : null
        effectiveCode = synthesizeNonCanvasCode(sc, width, height, renderedImg)
      } else if ((sc.shotType === 'image' || sc.shotType === 'video') && !effectiveCode.trim()) {
        effectiveCode = synthesizeNonCanvasCode(sc, width, height)
      }
      // 将分镜代码中的相对 `/api/media/...` 统一重写为完整绝对 URL（`http://127.0.0.1:8188/api/media/...`），
      // 避免在 `iframe.srcdoc`（location.href === 'about:srcdoc'）或本地 `file://` 打开时
      // `@motion-canvas/2d` `Img` 调用 `new URL(src, window.location.href)` 报 `Invalid base URL`
      const normalizedCode = effectiveCode.replace(
        /(["'`])(\/api\/media\/[A-Za-z0-9_.-]+(?:\?[^"'`]*)?)\1/g,
        (_m, q: string, rel: string) => `${q}${mediaBaseOrigin}${rel}${q}`,
      )
      const imgRe = /["'`]((?:https?:\/\/[^"'`\s]+))["'`]/g
      for (const m of normalizedCode.matchAll(imgRe)) {
        const u = m[1]
        if (/\/api\/media\/|\.(png|jpe?g|webp|gif|svg|bmp|avif)(?:\?|$)/i.test(u)) {
          preloadImageUrlSet.add(u)
        }
      }
      const file = join(stageDir, `scene_${idx}.tsx`)
      writeFileSync(file, normalizedCode, 'utf-8')
      sceneImports.push(`import scene_${idx} from './scene_${idx}.tsx';`)
      const resolvedAnimated = sc.shotType === 'html' ? false : sc.animated === false ? false : true
      sceneDefs.push(
        `{ id: ${JSON.stringify(sc.id || `s${idx + 1}`)}, name: ${JSON.stringify(sc.name || `分镜 ${idx + 1}`)}, shotType: ${JSON.stringify(sc.shotType || 'canvas')}, mediaUrl: ${JSON.stringify((sc.mediaUrl ?? '').trim())}, keepAudio: ${sc.keepAudio === true ? 'true' : 'false'}, trimStartSec: ${typeof sc.trimStartSec === 'number' && Number.isFinite(sc.trimStartSec) && sc.trimStartSec > 0 ? sc.trimStartSec : 0}, trimEndSec: ${typeof sc.trimEndSec === 'number' && Number.isFinite(sc.trimEndSec) && sc.trimEndSec > 0 ? sc.trimEndSec : 0}, subtitle: ${JSON.stringify((sc.subtitle ?? '').trim())}, animated: ${resolvedAnimated ? 'true' : 'false'}, durationSec: ${typeof sc.durationSec === 'number' && Number.isFinite(sc.durationSec) && sc.durationSec > 0 ? sc.durationSec : 0}, audio: ${JSON.stringify((sc.audio ?? '').trim())}, lineAudios: ${JSON.stringify(Array.isArray(sc.lineAudios) ? sc.lineAudios : [])}, sfx: ${JSON.stringify((sc.sfx ?? '').trim())}, sfxVolume: ${typeof sc.sfxVolume === 'number' && Number.isFinite(sc.sfxVolume) ? Math.max(0, Math.min(1, sc.sfxVolume)) : 'undefined'}, cues: ${JSON.stringify(Array.isArray(sc.cues) ? sc.cues : [])}, triggers: ${JSON.stringify(Array.isArray(sc.triggers) ? sc.triggers : [])}, raw: scene_${idx} }`,
      )
    }

    const entryFile = join(stageDir, 'entry.ts')
    const entrySource = `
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
} from '@motion-canvas/core';
import DefaultPlugin from '@motion-canvas/core/lib/plugin/DefaultPlugin';
import { Gradient, Img, makeScene2D, Node as McNode, Rect, Txt } from '@motion-canvas/2d';
import { __setActiveTimeline, atCue, atTime, atTrigger } from './timeline';
(globalThis as any).atCue = atCue;
(globalThis as any).atTime = atTime;
(globalThis as any).atTrigger = atTrigger;
if (!(globalThis as any).Gradient) {
  (globalThis as any).Gradient = Gradient;
}
if (typeof (McNode.prototype as any).scaleX !== 'function') {
  (McNode.prototype as any).scaleX = function (...args: any[]) { return this.scale.x(...args); };
}
if (typeof (McNode.prototype as any).scaleY !== 'function') {
  (McNode.prototype as any).scaleY = function (...args: any[]) { return this.scale.y(...args); };
}
${sceneImports.join('\n')}

const CONFIG = {
  title: ${JSON.stringify(title)},
  width: ${width},
  height: ${height},
  fps: ${fps},
  cardMode: ${Boolean(opts.cardMode)},
  subtitleLeadSec: ${subtitleLeadSec},
  subtitleGapSec: ${subtitleGapSec},
  background: ${JSON.stringify(background)},
  bgmUrl: ${JSON.stringify(bgmUrl)},
  masterVolume: ${masterVolume},
  bgmVolume: ${bgmVolume},
  sfxVolume: ${sfxVolume},
  mediaBase: ${JSON.stringify(mediaBaseOrigin)},
};

// 修复在 iframe.srcdoc 或本地 file:// 打开时 window.location.origin === 'null' 导致
// @motion-canvas/2d Img 内部调用 new URL(key, window.location.origin) 抛出 Invalid base URL 的问题
if (typeof window !== 'undefined' && (window.location.origin === 'null' || !window.location.origin)) {
  const OrigURL = window.URL;
  class SafeURL extends OrigURL {
    constructor(url: string | URL, base?: string | URL) {
      if (base === undefined) {
        super(url);
      } else {
        const safeBase =
          base === 'null' || base === 'about:srcdoc' || base === ''
            ? CONFIG.mediaBase
            : base;
        super(url, safeBase);
      }
    }
  }
  (window as any).URL = SafeURL;
}

const PRELOAD_IMAGE_URLS: string[] = ${JSON.stringify([...preloadImageUrlSet])};

const RAW_SCENES = [
  ${sceneDefs.join(',\n  ')}
];

function splitSubLines(subtitle: string): string[] {
  return (subtitle || '')
    .replace(/\\r\\n/g, '\\n')
    .split('\\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

function mountSub(view: any, initialText: string) {
  const vw = view.width();
  const vh = view.height();
  const fontSize = Math.max(24, Math.round(Math.min(vw, vh) * 0.042));
  const padX = Math.round(fontSize * 0.65);
  const padY = Math.round(fontSize * 0.32);
  const bottomY = Math.round(vh / 2 - Math.max(54, vh * 0.085));
  const txtNode = new Txt({
    text: (initialText || '').trim(),
    fontSize,
    fontWeight: 600,
    fill: '#ffffff',
    stroke: 'rgba(0, 0, 0, 0.85)',
    lineWidth: Math.max(2, Math.round(fontSize * 0.08)),
    strokeFirst: true,
    textWrap: true,
    maxWidth: Math.round(vw * 0.86),
    textAlign: 'center',
    lineHeight: Math.round(fontSize * 1.35),
  });
  const box = new Rect({
    y: bottomY,
    padding: [padY, padX],
    radius: Math.round(fontSize * 0.28),
    fill: 'rgba(0, 0, 0, 0.62)',
    opacity: (initialText || '').trim() ? 1 : 0,
    layout: true,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
    children: [txtNode],
  });
  view.add(box);
  return { box, txt: txtNode };
}

function* playCues(ov: any, cues: any[]) {
  for (let i = 0; i < cues.length; i += 1) {
    const c = cues[i];
    if (c.leadBeforeSec > 0.005) { ov.box.opacity(0); yield* waitFor(c.leadBeforeSec); }
    if (c.text) { ov.txt.text(c.text); ov.box.opacity(1); } else { ov.box.opacity(0); }
    if (c.durationSec > 0.01) yield* waitFor(c.durationSec);
    if (c.gapAfterSec > 0.005) { ov.box.opacity(0); yield* waitFor(c.gapAfterSec); }
  }
}

function resolveMediaUrl(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/api/')) return CONFIG.mediaBase + s;
  return s;
}

const SCENE_TIMELINES: Array<{
  cues: Array<{ id: string; text: string; audioUrl?: string; startSec: number; endSec: number; durationSec: number; leadBeforeSec: number; gapAfterSec: number }>;
  triggerTimes: Record<string, number>;
  totalDurationSec: number;
}> = [];

function normalizeScene(item: any) {
  const desc = typeof item.raw === 'function' ? makeScene2D(item.raw) : item.raw;
  if (!desc || typeof desc !== 'object') {
    throw new Error('场景 ' + item.name + ' 未导出有效的 makeScene2D 场景');
  }
  const full: any = { ...desc };
  const resolvedCues: Array<{ id: string; text: string; audioUrl?: string; startSec: number; endSec: number; durationSec: number; leadBeforeSec: number; gapAfterSec: number }> = [];
  let cursor = 0;
  const lineAudios: any[] = Array.isArray(item.lineAudios) ? item.lineAudios : [];
  if (Array.isArray(item.cues) && item.cues.length > 0) {
    for (let i = 0; i < item.cues.length; i += 1) {
      const c = item.cues[i];
      const text = String(c.text || '').trim();
      const la = lineAudios[i];
      const audioUrl = String(c.audioUrl || la?.url || '').trim() || undefined;
      const dur = Number(c.durationSec) > 0 ? Number(c.durationSec) : (Number(la?.durationSec) > 0 ? Number(la.durationSec) : Math.max(1.5, text.length / 4.2));
      const lead = CONFIG.subtitleLeadSec;
      const gap = typeof c.gapAfterSec === 'number' && c.gapAfterSec >= 0 ? c.gapAfterSec : CONFIG.subtitleGapSec;
      cursor += lead;
      resolvedCues.push({ id: c.id || ('s' + (i + 1)), text, audioUrl, startSec: cursor, endSec: cursor + dur, durationSec: dur, leadBeforeSec: lead, gapAfterSec: gap });
      cursor += dur + gap;
    }
  } else {
    const subLines = splitSubLines(item.subtitle);
    const hasLineDurs = lineAudios.length > 0 && lineAudios.some((a) => Number(a?.durationSec) > 0);
    if (hasLineDurs && subLines.length > 0) {
      for (let i = 0; i < subLines.length; i += 1) {
        const la = lineAudios[i];
        const dur = Number(la?.durationSec) > 0 ? Number(la.durationSec) : Math.max(1.5, subLines[i].length / 4.2);
        const lead = CONFIG.subtitleLeadSec;
        const gap = CONFIG.subtitleGapSec;
        cursor += lead;
        resolvedCues.push({ id: 's' + (i + 1), text: subLines[i], audioUrl: String(la?.url || '').trim() || undefined, startSec: cursor, endSec: cursor + dur, durationSec: dur, leadBeforeSec: lead, gapAfterSec: gap });
        cursor += dur + gap;
      }
    } else {
      const total = item.durationSec > 0 ? item.durationSec : Math.max(2.5, subLines.length * 2.2);
      const weights = subLines.map((l) => Math.max(1, l.replace(/[\\s\\p{P}\\p{S}]+/gu, '').length));
      const sum = weights.reduce((a, b) => a + b, 0) || 1;
      const gapsAll = subLines.length * (CONFIG.subtitleLeadSec + CONFIG.subtitleGapSec);
      const netTotal = Math.max(0.5, total - gapsAll);
      for (let i = 0; i < subLines.length; i += 1) {
        const dur = (netTotal * weights[i]) / sum;
        const lead = CONFIG.subtitleLeadSec;
        const gap = CONFIG.subtitleGapSec;
        const la = lineAudios[i];
        cursor += lead;
        resolvedCues.push({ id: 's' + (i + 1), text: subLines[i], audioUrl: String(la?.url || '').trim() || undefined, startSec: cursor, endSec: cursor + dur, durationSec: dur, leadBeforeSec: lead, gapAfterSec: gap });
        cursor += dur + gap;
      }
    }
  }
  const triggerTimes: Record<string, number> = {};
  let prevT = 0;
  for (const tr of (item.triggers || [])) {
    const off = Number(tr.offsetSec) || 0;
    let t = 0;
    if (tr.type === 'start') t = Math.max(0, off);
    else if (tr.type === 'subtitle') {
      const hit = resolvedCues.find((c) => c.id === tr.cueId);
      t = Math.max(0, (hit ? hit.startSec : prevT) + off);
    } else t = Math.max(0, prevT + off);
    triggerTimes[tr.id] = t;
    prevT = t;
  }
  const totalSec = Math.max(item.durationSec || 0, cursor) || 2.5;
  SCENE_TIMELINES.push({ cues: resolvedCues, triggerTimes, totalDurationSec: totalSec });
  if (typeof full.config === 'function') {
    const orig = full.config;
    full.config = function* (view: any) {
      const startSec = useTime();
      __setActiveTimeline({ startSec, cues: resolvedCues, triggerTimes });
      if (!item.animated) {
        const gen = orig(view);
        gen.next();
        if (resolvedCues.length > 0) {
          const ov = mountSub(view, resolvedCues[0].text);
          yield* playCues(ov, resolvedCues);
        } else {
          yield* waitFor(totalSec);
        }
        const rem = totalSec - (useTime() - startSec);
        if (rem > 0.02) yield* waitFor(rem);
        return;
      }
      if (resolvedCues.length > 0) {
        const ov = mountSub(view, resolvedCues[0].text);
        yield* all(orig(view), playCues(ov, resolvedCues));
      } else {
        yield* orig(view);
      }
      const rem = totalSec - (useTime() - startSec);
      if (rem > 0.02) yield* waitFor(rem);
    };
  }
  full.name = item.name;
  if (!full.meta) {
    full.meta = createSceneMetadata();
  }
  full.onReplaced = new ValueDispatcher(full);
  return full;
}

async function boot() {
  const isExportMode = (window as any).__CF_EXPORT_MODE__ === true || new URLSearchParams(location.search).get('export') === '1';
  const isCardMode = new URLSearchParams(location.search).get('cardMode') === '1' || Boolean((CONFIG as any).cardMode);
  if (isExportMode || isCardMode) document.body.classList.add('export-mode');

  const stageMount = document.getElementById('mc-stage')!;
  const controlsBar = document.getElementById('mc-controls')!;
  const playBtn = document.getElementById('mc-play') as HTMLButtonElement;
  const muteBtn = document.getElementById('mc-mute') as HTMLButtonElement;
  const scrub = document.getElementById('mc-scrub') as HTMLInputElement;
  const timeEl = document.getElementById('mc-time')!;
  const fullBtn = document.getElementById('mc-full') as HTMLButtonElement;

  const fullScenes = RAW_SCENES.map(normalizeScene);
  const imgPool = (Img as any).pool;
  if (imgPool) {
    const urls = new Set<string>(PRELOAD_IMAGE_URLS);
    const re = /["']((?:https?:\\/\\/[^"'\\s]+|\\/api\\/media\\/[^"'\\s]+))["']/g;
    for (const sc of RAW_SCENES) {
      const srcText = String((sc.raw as any)?.config || sc.raw || '');
      for (const m of srcText.matchAll(re)) {
        if (/\\/api\\/media\\/|\\.(png|jpe?g|webp|gif|svg|bmp|avif)(?:\\?|$)/i.test(m[1])) urls.add(m[1]);
      }
    }
    await Promise.all([...urls].map((u) => new Promise<void>((res) => {
      const resolved = resolveMediaUrl(u);
      if (imgPool[resolved]?.complete && imgPool[resolved]?.naturalWidth > 0) {
        imgPool[u] = imgPool[resolved];
        res();
        return;
      }
      const el = document.createElement('img');
      el.crossOrigin = 'anonymous';
      el.onload = () => res();
      el.onerror = () => res();
      el.src = resolved;
      imgPool[resolved] = el;
      imgPool[u] = el;
    })));
  }

  const project = bootstrap(
    CONFIG.title,
    { core: '3.17.2', two: '3.17.2', ui: null, vitePlugin: null },
    [DefaultPlugin()],
    { scenes: fullScenes },
    new MetaFile('project', false),
    new MetaFile('settings', false),
  );

  // 3D 工作台网页卡在 3D 透视和焦点放大下容易发虚：按 2x~3x 超采样渲染（保持逻辑坐标系 1280×720 不变）
  const stageResolutionScale = isExportMode
    ? 1
    : isCardMode
      ? Math.max(2, Math.min(3, Math.ceil((window.devicePixelRatio || 1) * 1.5)))
      : Math.max(1, Math.min(2, window.devicePixelRatio || 1));

  const stage = new Stage();
  stage.configure({
    size: new Vector2(CONFIG.width, CONFIG.height),
    resolutionScale: stageResolutionScale,
    background: CONFIG.background,
  });
  stage.finalBuffer.style.width = '100%';
  stage.finalBuffer.style.height = '100%';
  stage.finalBuffer.style.objectFit = 'contain';
  stageMount.appendChild(stage.finalBuffer);

  const player = new Player(
    project,
    {
      fps: CONFIG.fps,
      size: new Vector2(CONFIG.width, CONFIG.height),
      resolutionScale: stageResolutionScale,
      range: [0, Infinity],
      audioOffset: 0,
    },
    { paused: !isCardMode, loop: !isExportMode },
    0,
  );

  // 响应 3D 导演时间轴发来的逐帧定帧与恢复自由播放指令
  window.addEventListener('message', (ev: MessageEvent) => {
    const d = ev.data as any;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'cf:mc-resume') {
      player.togglePlayback(true);
      return;
    }
    if (d.type !== 'cf:mc-seek') return;
    const tSec = Math.max(0, Number(d.timeSec) || 0);
    const totalF = Math.max(1, (player as any).playback?.duration || Math.round(CONFIG.fps * 4));
    const rawF = Math.floor(tSec * CONFIG.fps);
    const targetF = d.clamp ? Math.min(totalF - 1, rawF) : rawF % totalF;
    player.togglePlayback(false);
    player.requestSeek(targetF);
  });

  function buildAudioTracks(sceneFirstFrames: number[]) {
    const tracks: Array<{ url: string; startSec: number; volume?: number; loop?: boolean }> = [];
    // 以原 150% 音量作为 100% 基准（0%–200% 对应 0x–3x 增益）
    const mv = (typeof CONFIG.masterVolume === 'number' && Number.isFinite(CONFIG.masterVolume) ? Math.max(0, Math.min(2, CONFIG.masterVolume)) : 1) * 1.5;
    if (CONFIG.bgmUrl) {
      tracks.push({ url: CONFIG.bgmUrl, startSec: 0, volume: Math.max(0, Math.min(3, CONFIG.bgmVolume * mv)), loop: true });
    }
    RAW_SCENES.forEach((sc: any, idx: number) => {
      const firstFrame = sceneFirstFrames[idx] ?? 0;
      const startSec = Number((firstFrame / Math.max(1, CONFIG.fps)).toFixed(3));
      const tl = SCENE_TIMELINES[idx];
      if (tl && tl.cues.some((c) => Boolean(c.audioUrl))) {
        for (const c of tl.cues) {
          if (!c.audioUrl) continue;
          tracks.push({ url: c.audioUrl, startSec: Number((startSec + c.startSec).toFixed(3)), volume: mv });
        }
      } else if (sc.audio) {
        tracks.push({ url: sc.audio, startSec, volume: mv });
      }
      if (Array.isArray(sc.triggers)) {
        for (const tr of sc.triggers) {
          const sfxU = String(tr.sfx || '').trim();
          if (!sfxU) continue;
          const t = tl?.triggerTimes[tr.id] ?? 0;
          tracks.push({
            url: sfxU,
            startSec: Number((startSec + t).toFixed(3)),
            volume: Math.max(0, Math.min(3, CONFIG.sfxVolume * mv)),
          });
        }
      }
      if (sc.sfx) {
        tracks.push({ url: sc.sfx, startSec, volume: Math.max(0, Math.min(3, CONFIG.sfxVolume * mv)) });
      }
      // 视频分镜若勾选「保留原声」，将裁剪后的原视频音轨同步混入导出 MP4
      if (sc.shotType === 'video' && sc.keepAudio && sc.mediaUrl) {
        const durLimit = tl?.totalDurationSec || sc.durationSec || 0;
        const trimStart = Math.max(0, Number(sc.trimStartSec) || 0);
        const explicitEnd = Number(sc.trimEndSec) || 0;
        const trimEnd = explicitEnd > trimStart ? explicitEnd : (durLimit > 0 ? trimStart + durLimit : 0);
        tracks.push({
          url: sc.mediaUrl,
          startSec,
          volume: mv,
          ...(trimStart > 0 ? { trimStartSec: trimStart } : {}),
          ...(trimEnd > trimStart ? { trimEndSec: trimEnd } : {}),
        } as any);
      }
    });
    return tracks;
  }

  if (isExportMode) {
    // 等待 Player 构造函数自身触发的首次 recalculate 完成（避免并发 recalculate 竞态导致 duration=0 或渲染异常）
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const unsub = player.onRecalculated.subscribe(() => {
        unsub();
        finish();
      });
      if (player.playback.duration > 0) {
        unsub();
        finish();
      }
      setTimeout(() => {
        unsub();
        finish();
      }, 30000);
    });
    // 停掉后台 rAF 循环，由导出器独占控制逐帧 seek 与 render
    player.deactivate();
    const totalFrames = Math.max(1, player.playback.duration);
    const sceneFirstFrames = player.playback.onScenesRecalculated.current.map((s: any) => s.firstFrame);
    const audioTracks = buildAudioTracks(sceneFirstFrames);
    await player.playback.reset();
    let lastStaticSceneIdx = -1;
    let lastRenderedFrame = -1;
    const findSceneIdx = (frame: number): number => {
      let idx = 0;
      for (let i = 0; i < sceneFirstFrames.length; i++) {
        if (frame >= sceneFirstFrames[i]) idx = i;
        else break;
      }
      return idx;
    };
    const api = {
      width: CONFIG.width,
      height: CONFIG.height,
      fps: CONFIG.fps,
      totalFrames,
      audioTracks,
      canvas: stage.finalBuffer,
      seekAndRender: async (frame: number) => {
        const sIdx = findSceneIdx(frame);
        const sceneCfg = RAW_SCENES[sIdx];
        // 静止帧复用：静态分镜（animated === false）首帧绘制后，同分镜后续帧直接复用画布，跳过 seek 与重绘
        if (sceneCfg && sceneCfg.animated === false && lastStaticSceneIdx === sIdx && lastRenderedFrame >= 0) {
          return stage.finalBuffer;
        }
        await player.playback.seek(frame);
        if (player.playback.currentScene) {
          await stage.render(player.playback.currentScene, player.playback.previousScene);
          // 视频分镜导出逐帧等待内部 <video> 解码就绪，避免高速跳帧出现黑帧/卡帧
          if (sceneCfg && sceneCfg.shotType === 'video') {
            const vids = Array.from(document.querySelectorAll('video'));
            const pending = vids.filter((v) => v.seeking || v.readyState < 2);
            if (pending.length > 0) {
              await Promise.all(
                pending.map(
                  (v) =>
                    new Promise<void>((res) => {
                      let done = false;
                      const finish = () => {
                        if (done) return;
                        done = true;
                        v.removeEventListener('seeked', finish);
                        v.removeEventListener('canplay', finish);
                        res();
                      };
                      v.addEventListener('seeked', finish, { once: true });
                      v.addEventListener('canplay', finish, { once: true });
                      setTimeout(finish, 1200);
                    }),
                ),
              );
              await stage.render(player.playback.currentScene, player.playback.previousScene);
            }
          }
        }
        lastRenderedFrame = frame;
        lastStaticSceneIdx = sceneCfg && sceneCfg.animated === false ? sIdx : -1;
        return stage.finalBuffer;
      },
      dispose: () => {
        try { player.deactivate(); } catch {}
      },
    };
    (window as any).__CF_HTML_VIDEO__ = api;
    if (typeof (window as any).__CF_HTML_VIDEO_READY__ === 'function') {
      (window as any).__CF_HTML_VIDEO_READY__(api);
    }
    return;
  }

  // --- HTML 视频完整播放模式（同步配音 / BGM / 音效） ---
  let totalFrames = 1;
  let sceneFirstFrames: number[] = [0];
  let muted = false;
  let isPaused = true;
  let needAudioUnlock = false;
  let bgmEl: HTMLAudioElement | null = null;
  let voiceEl: HTMLAudioElement | null = null;
  let sfxEl: HTMLAudioElement | null = null;
  let currentVoiceSrc = '';
  let currentSfxKey = '';
  const unlockBtn = document.getElementById('mc-unlock') as HTMLButtonElement | null;

  function setAudioBlocked(blocked: boolean) {
    needAudioUnlock = blocked;
    if (unlockBtn) unlockBtn.style.display = blocked && !muted ? 'inline-flex' : 'none';
  }

  function tryPlayAudio(el: HTMLAudioElement) {
    const p = el.play();
    if (p && typeof p.catch === 'function') {
      p.then(() => {
        if (needAudioUnlock) setAudioBlocked(false);
      }).catch((err: any) => {
        if (err && err.name === 'NotAllowedError') {
          setAudioBlocked(true);
        }
      });
    }
  }

  const masterGainBrowser = Math.max(0, (typeof CONFIG.masterVolume === 'number' ? CONFIG.masterVolume : 1) * 1.5);
  const masterVolBrowser = Math.max(0, Math.min(1, masterGainBrowser));
  if (CONFIG.bgmUrl) {
    bgmEl = new Audio(resolveMediaUrl(CONFIG.bgmUrl));
    bgmEl.loop = true;
    bgmEl.volume = Math.max(0, Math.min(1, CONFIG.bgmVolume * masterGainBrowser));
  }

  function syncAudio(frame: number, forceSeek = false) {
    const fpsVal = Math.max(1, CONFIG.fps);
    const playing = !isPaused;

    if (bgmEl) {
      bgmEl.muted = muted;
      bgmEl.volume = Math.max(0, Math.min(1, CONFIG.bgmVolume * masterGainBrowser));
      if (playing) {
        if (forceSeek && Number.isFinite(bgmEl.duration) && bgmEl.duration > 0) {
          bgmEl.currentTime = (frame / fpsVal) % bgmEl.duration;
        }
        if (bgmEl.paused) tryPlayAudio(bgmEl);
      } else if (!bgmEl.paused) {
        bgmEl.pause();
      }
    }

    let sIdx = 0;
    for (let i = 0; i < sceneFirstFrames.length; i += 1) {
      if (frame >= sceneFirstFrames[i]) sIdx = i;
      else break;
    }
    const sc = RAW_SCENES[sIdx];
    const tl = SCENE_TIMELINES[sIdx];
    if (!sc || !tl) return;
    const localSec = Math.max(0, (frame - (sceneFirstFrames[sIdx] ?? 0)) / fpsVal);

    // 配音同步（按句精确对位，句尾留白期间静音）
    let targetVoice = '';
    let targetOffset = 0;
    if (tl.cues.some((c) => Boolean(c.audioUrl))) {
      for (const c of tl.cues) {
        if (localSec >= c.startSec && localSec < c.endSec) {
          if (c.audioUrl) {
            targetVoice = resolveMediaUrl(c.audioUrl);
            targetOffset = Math.max(0, localSec - c.startSec);
          }
          break;
        }
      }
    } else if (sc.audio) {
      targetVoice = resolveMediaUrl(sc.audio);
      targetOffset = localSec;
    }

    if (!targetVoice) {
      if (voiceEl && !voiceEl.paused) voiceEl.pause();
      currentVoiceSrc = '';
    } else {
      if (!voiceEl || currentVoiceSrc !== targetVoice) {
        if (voiceEl) { try { voiceEl.pause(); } catch {} }
        voiceEl = new Audio(targetVoice);
        currentVoiceSrc = targetVoice;
        forceSeek = true;
      }
      voiceEl.muted = muted;
      voiceEl.volume = masterVolBrowser;
      if (playing) {
        if (forceSeek || Math.abs(voiceEl.currentTime - targetOffset) > 0.35) {
          try { voiceEl.currentTime = targetOffset; } catch {}
        }
        if (voiceEl.paused) tryPlayAudio(voiceEl);
      } else if (!voiceEl.paused) {
        voiceEl.pause();
      }
    }

    // 音效同步
    let targetSfx = '';
    let targetSfxKey = '';
    if (Array.isArray(sc.triggers)) {
      for (const tr of sc.triggers) {
        const u = String(tr.sfx || '').trim();
        if (!u) continue;
        const t = tl.triggerTimes[tr.id] ?? 0;
        if (localSec >= t && localSec - t < 0.25) {
          targetSfx = resolveMediaUrl(u);
          targetSfxKey = sIdx + ':' + tr.id;
          break;
        }
      }
    }
    if (!targetSfx && sc.sfx && localSec < 0.25) {
      targetSfx = resolveMediaUrl(sc.sfx);
      targetSfxKey = sIdx + ':shot';
    }
    if (playing && targetSfx && targetSfxKey !== currentSfxKey) {
      currentSfxKey = targetSfxKey;
      if (sfxEl) { try { sfxEl.pause(); } catch {} }
      sfxEl = new Audio(targetSfx);
      sfxEl.muted = muted;
      sfxEl.volume = Math.max(0, Math.min(1, CONFIG.sfxVolume * masterGainBrowser));
      tryPlayAudio(sfxEl);
    } else if (!playing && sfxEl && !sfxEl.paused) {
      sfxEl.pause();
    }
  }

  function unlockAudioOnGesture() {
    if (!needAudioUnlock) return;
    muted = false;
    muteBtn.textContent = '🔊';
    setAudioBlocked(false);
    syncAudio(player.playback.frame, true);
  }

  if (unlockBtn) {
    unlockBtn.onclick = (e) => {
      e.stopPropagation();
      unlockAudioOnGesture();
    };
  }
  document.addEventListener('pointerdown', () => {
    if (needAudioUnlock) unlockAudioOnGesture();
  }, { capture: true });
  document.addEventListener('keydown', () => {
    if (needAudioUnlock) unlockAudioOnGesture();
  }, { capture: true });

  const fmt = (f: number) => {
    const s = Math.max(0, Math.floor(f / CONFIG.fps));
    const m = Math.floor(s / 60);
    const r = String(s % 60).padStart(2, '0');
    return m + ':' + r;
  };

  player.onRender.subscribe(async () => {
    await stage.render(player.playback.currentScene, player.playback.previousScene);
  });

  player.onDurationChanged.subscribe((dur) => {
    totalFrames = Math.max(1, dur);
    scrub.max = String(totalFrames);
    sceneFirstFrames = player.playback.onScenesRecalculated.current.map((s: any) => s.firstFrame);
  });

  player.onFrameChanged.subscribe((frame) => {
    scrub.value = String(frame);
    timeEl.textContent = fmt(frame) + ' / ' + fmt(totalFrames);
    syncAudio(frame, false);
  });

  player.onStateChanged.subscribe((st) => {
    isPaused = st.paused;
    playBtn.textContent = st.paused ? '▶' : '❚❚';
    playBtn.title = st.paused ? '播放' : '暂停';
    syncAudio(player.playback.frame, true);
  });

  const togglePlay = () => {
    player.togglePlayback();
  };
  playBtn.onclick = togglePlay;
  stageMount.onclick = togglePlay;
  muteBtn.onclick = () => {
    if (needAudioUnlock) {
      unlockAudioOnGesture();
      return;
    }
    muted = !muted;
    muteBtn.textContent = muted ? '🔇' : '🔊';
    if (bgmEl) bgmEl.muted = muted;
    if (voiceEl) voiceEl.muted = muted;
    if (sfxEl) sfxEl.muted = muted;
    if (!muted && !isPaused) syncAudio(player.playback.frame, true);
  };
  scrub.oninput = () => {
    currentSfxKey = '';
    const f = Number(scrub.value);
    player.requestSeek(f);
    syncAudio(f, true);
  };
  fullBtn.onclick = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && document.activeElement?.tagName !== 'INPUT') {
      e.preventDefault();
      togglePlay();
    }
  });

  let hideTimer: any = null;
  const showBar = () => {
    controlsBar.classList.remove('idle');
    clearTimeout(hideTimer);
    if (!isPaused) {
      hideTimer = setTimeout(() => controlsBar.classList.add('idle'), 2400);
    }
  };
  document.addEventListener('mousemove', showBar);
  document.addEventListener('pointerdown', showBar);

  player.togglePlayback(true);
}

boot().catch((err) => {
  const el = document.getElementById('mc-stage');
  if (el) el.innerHTML = '<pre style="color:#f87171;padding:24px;white-space:pre-wrap;">' + String(err?.stack || err) + '</pre>';
});
`
    writeFileSync(entryFile, entrySource, 'utf-8')

    const built = await esbuild.build({
      entryPoints: [entryFile],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: ['es2022'],
      minify: true,
      jsx: 'automatic',
      jsxImportSource: '@motion-canvas/2d/lib',
      alias: {
        '@createflow/timeline': timelineFile,
        'createflow/timeline': timelineFile,
      },
      nodePaths: [resolve(process.cwd(), 'node_modules')],
      logLevel: 'silent',
    })

    const bundleJs = built.outputFiles[0]?.text ?? ''
    if (!bundleJs) {
      throw new Error('Motion Canvas HTML 打包输出为空')
    }

    const safeScript = bundleJs.replace(/<\/script/gi, '<\\/script')
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<base href="${escapeHtmlAttr(mediaBaseOrigin)}/" />
<title>${escapeHtmlAttr(title)}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{width:100%;height:100%;background:#000;color:#f8fafc;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;overflow:hidden}
  body{position:relative}
  #mc-stage{width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#000;cursor:pointer}
  #mc-controls{position:fixed;left:0;right:0;bottom:0;display:flex;align-items:center;gap:10px;padding:12px 16px;background:linear-gradient(to top,rgba(0,0,0,.82),rgba(0,0,0,0));transition:opacity .25s ease}
  #mc-controls.idle{opacity:0;pointer-events:none}
  body.export-mode #mc-controls{display:none!important}
  .btn{background:rgba(255,255,255,.14);color:#fff;border:none;border-radius:8px;min-width:34px;height:32px;padding:0 10px;font-size:13px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;backdrop-filter:blur(6px)}
  .btn:hover{background:rgba(255,255,255,.24)}
  #mc-scrub{flex:1;accent-color:#38bdf8;cursor:pointer;height:4px}
  #mc-time{font-family:ui-monospace,monospace;font-size:12px;color:#e2e8f0;min-width:86px;text-align:right;text-shadow:0 1px 2px rgba(0,0,0,.7)}
  #mc-unlock{position:fixed;top:18px;right:18px;display:none;align-items:center;gap:6px;padding:8px 14px;border:none;border-radius:999px;background:rgba(15,23,42,.82);color:#f8fafc;font-size:12px;cursor:pointer;backdrop-filter:blur(8px);box-shadow:0 4px 16px rgba(0,0,0,.4);z-index:20}
  #mc-unlock:hover{background:rgba(56,189,248,.9);color:#020617}
  body.export-mode #mc-unlock{display:none!important}
</style>
</head>
<body>
  <div id="mc-stage"></div>
  <button id="mc-unlock" type="button">🔊 点击开启声音</button>
  <div id="mc-controls">
    <button id="mc-play" class="btn" title="播放/暂停">❚❚</button>
    <input id="mc-scrub" type="range" min="0" max="1" value="0" />
    <span id="mc-time">0:00 / 0:00</span>
    <button id="mc-mute" class="btn" title="静音/取消静音">🔊</button>
    <button id="mc-full" class="btn" title="全屏">⛶</button>
  </div>
  <script>${safeScript}</script>
</body>
</html>`

    const buf = Buffer.from(html, 'utf-8')
    const url = await cacheMediaBuffer({
      buffer: buf,
      kind: 'html',
      mime: 'text/html',
      prompt: title,
      model: 'motion-canvas',
      nodeTitle: title,
    })

    return {
      url,
      filename: url.split('/').pop() || 'motion-canvas.html',
      size: buf.length,
      sceneCount: scenes.length,
    }
  } finally {
    try {
      rmSync(stageDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Streaming GPU-accelerated MP4 encoding session (FFmpeg image2pipe + NVENC/QSV/AMF/MF)
// ---------------------------------------------------------------------------

interface H264EncoderProfile {
  name: string
  label: string
  args: string[]
}

const ENCODER_CANDIDATES: H264EncoderProfile[] = [
  {
    name: 'h264_nvenc',
    label: 'NVIDIA NVENC 显卡加速',
    args: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '21', '-pix_fmt', 'yuv420p'],
  },
  {
    name: 'h264_qsv',
    label: 'Intel QSV 核显加速',
    args: ['-c:v', 'h264_qsv', '-preset', 'faster', '-global_quality', '22', '-pix_fmt', 'nv12'],
  },
  {
    name: 'h264_amf',
    label: 'AMD AMF 显卡加速',
    args: ['-c:v', 'h264_amf', '-quality', 'speed', '-pix_fmt', 'yuv420p'],
  },
  {
    name: 'h264_mf',
    label: 'Windows 硬件加速',
    args: ['-c:v', 'h264_mf', '-rate_control', 'quality', '-quality', '82'],
  },
]

const CPU_FALLBACK_ENCODER: H264EncoderProfile = {
  name: 'libx264',
  label: 'CPU libx264',
  args: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p'],
}

let cachedEncoderPromise: Promise<H264EncoderProfile> | null = null

async function probeEncoder(
  ff: { cmd: string; prefixArgs: string[] },
  profile: H264EncoderProfile,
): Promise<boolean> {
  return new Promise<boolean>((resolvePromise) => {
    const args = [
      ...ff.prefixArgs,
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=black:s=256x256:d=0.04',
      '-frames:v',
      '1',
      ...profile.args,
      '-f',
      'null',
      '-',
    ]
    const child = spawn(ff.cmd, args, { windowsHide: true, stdio: 'ignore' })
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      resolvePromise(false)
    }, 4000)
    child.on('error', () => {
      clearTimeout(timer)
      resolvePromise(false)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolvePromise(code === 0)
    })
  })
}

async function detectBestH264Encoder(ff: {
  cmd: string
  prefixArgs: string[]
}): Promise<H264EncoderProfile> {
  if (!cachedEncoderPromise) {
    cachedEncoderPromise = (async () => {
      for (const cand of ENCODER_CANDIDATES) {
        if (await probeEncoder(ff, cand)) {
          return cand
        }
      }
      return CPU_FALLBACK_ENCODER
    })()
  }
  return cachedEncoderPromise
}

interface VideoRenderSession {
  id: string
  dir: string
  videoOnlyPath: string
  fps: number
  title: string
  encoder: H264EncoderProfile
  ff: { cmd: string; prefixArgs: string[] }
  ffmpeg: ChildProcess
  ffmpegDone: Promise<void>
  ffmpegError: string | null
  pendingFrames: Map<number, Buffer>
  nextFrameIndex: number
  frameCount: number
  writeChain: Promise<void>
  createdAt: number
}

const renderSessions = new Map<string, VideoRenderSession>()

async function writeBufToStream(stream: NodeJS.WritableStream, buf: Buffer): Promise<void> {
  if (stream.write(buf)) return
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const onDrain = () => {
      stream.off('error', onErr)
      resolvePromise()
    }
    const onErr = (err: Error) => {
      stream.off('drain', onDrain)
      rejectPromise(err)
    }
    stream.once('drain', onDrain)
    stream.once('error', onErr)
  })
}

async function flushOrderedFrames(sess: VideoRenderSession): Promise<void> {
  const stdin = sess.ffmpeg.stdin
  if (!stdin || stdin.destroyed || stdin.writableEnded) return
  while (sess.pendingFrames.has(sess.nextFrameIndex)) {
    const buf = sess.pendingFrames.get(sess.nextFrameIndex)!
    sess.pendingFrames.delete(sess.nextFrameIndex)
    sess.nextFrameIndex += 1
    await writeBufToStream(stdin, buf)
  }
}

export async function startMotionCanvasVideoSession(opts: { fps?: number; title?: string }): Promise<{
  sessionId: string
  encoderLabel: string
}> {
  const ff = await resolveFfmpeg()
  if (!ff) {
    throw new Error('未检测到 FFmpeg，无法合成 MP4 视频')
  }
  const encoder = await detectBestH264Encoder(ff)
  const id = `mc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  const dir = createMediaTempDir(`createflow-mc-vid-${id}-`)
  const videoOnlyPath = join(dir, 'video.mp4')
  const fps = Math.max(10, Math.min(60, Math.round(opts.fps ?? 30)))
  const title = (opts.title ?? 'Motion Canvas 分镜视频').trim() || 'Motion Canvas 分镜视频'

  const ffArgs = [
    ...ff.prefixArgs,
    '-y',
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    '-framerate',
    String(fps),
    '-i',
    'pipe:0',
    '-vf',
    'pad=ceil(iw/2)*2:ceil(ih/2)*2',
    ...encoder.args,
    '-movflags',
    '+faststart',
    videoOnlyPath,
  ]

  const child = spawn(ff.cmd, ffArgs, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr?.on('data', (c: Buffer) => {
    stderr += c.toString('utf-8')
    if (stderr.length > 4000) stderr = stderr.slice(-2000)
  })

  const sess: VideoRenderSession = {
    id,
    dir,
    videoOnlyPath,
    fps,
    title,
    encoder,
    ff,
    ffmpeg: child,
    ffmpegDone: Promise.resolve(),
    ffmpegError: null,
    pendingFrames: new Map(),
    nextFrameIndex: 0,
    frameCount: 0,
    writeChain: Promise.resolve(),
    createdAt: Date.now(),
  }

  sess.ffmpegDone = new Promise<void>((resolvePromise, rejectPromise) => {
    child.on('error', (err) => {
      sess.ffmpegError = `FFmpeg 启动失败：${err.message}`
      rejectPromise(new Error(sess.ffmpegError))
    })
    child.on('close', (code) => {
      if (code === 0 && existsSync(videoOnlyPath)) {
        resolvePromise()
      } else {
        sess.ffmpegError = `FFmpeg 编码失败（${encoder.name}, exit=${code}）：${stderr.slice(-400)}`
        rejectPromise(new Error(sess.ffmpegError))
      }
    })
  })
  // Prevent unhandled rejection if session aborts before finish awaits ffmpegDone
  sess.ffmpegDone.catch(() => {})

  renderSessions.set(id, sess)
  return { sessionId: id, encoderLabel: encoder.label }
}

async function enqueueFrames(
  sess: VideoRenderSession,
  frames: Array<{ index: number; buffer: Buffer }>,
): Promise<{ written: number; total: number }> {
  if (sess.ffmpegError) {
    throw new Error(sess.ffmpegError)
  }
  let written = 0
  for (const f of frames) {
    const idx = Math.max(0, Math.floor(f.index))
    sess.pendingFrames.set(idx, f.buffer)
    written += 1
    if (idx + 1 > sess.frameCount) sess.frameCount = idx + 1
  }
  sess.writeChain = sess.writeChain.then(() => flushOrderedFrames(sess))
  await sess.writeChain
  return { written, total: sess.frameCount }
}

export async function appendMotionCanvasVideoFrames(
  sessionId: string,
  frames: Array<{ index: number; dataUrl: string }>,
): Promise<{ written: number; total: number }> {
  const sess = renderSessions.get(sessionId)
  if (!sess) throw new Error('视频合成会话不存在或已过期')
  const pairs: Array<{ index: number; buffer: Buffer }> = []
  for (const f of frames) {
    const comma = f.dataUrl.indexOf(',')
    const b64 = comma >= 0 ? f.dataUrl.slice(comma + 1) : f.dataUrl
    pairs.push({ index: f.index, buffer: Buffer.from(b64, 'base64') })
  }
  return enqueueFrames(sess, pairs)
}

/**
 * High-speed binary batch frame ingestion:
 * Wire format: repeated `[uint32LE frameIndex][uint32LE byteLength][raw JPEG bytes]`.
 */
export async function appendMotionCanvasVideoFramesBinary(
  sessionId: string,
  payload: Buffer,
): Promise<{ written: number; total: number }> {
  const sess = renderSessions.get(sessionId)
  if (!sess) throw new Error('视频合成会话不存在或已过期')
  const pairs: Array<{ index: number; buffer: Buffer }> = []
  let offset = 0
  while (offset + 8 <= payload.byteLength) {
    const index = payload.readUInt32LE(offset)
    const len = payload.readUInt32LE(offset + 4)
    offset += 8
    if (len <= 0 || offset + len > payload.byteLength) break
    pairs.push({ index, buffer: payload.subarray(offset, offset + len) })
    offset += len
  }
  return enqueueFrames(sess, pairs)
}

export async function finishMotionCanvasVideoSession(
  sessionId: string,
  audioTracks?: Array<{ url: string; startSec: number; volume?: number; loop?: boolean }>,
): Promise<{ url: string; filename: string; size: number; frameCount: number; durationSec: number }> {
  const sess = renderSessions.get(sessionId)
  if (!sess) throw new Error('视频合成会话不存在或已过期')
  renderSessions.delete(sessionId)

  try {
    if (sess.frameCount <= 0) {
      throw new Error('未收到任何渲染帧，无法合成视频')
    }

    // Drain any queued writes & remaining out-of-order frames, then close FFmpeg stdin
    await sess.writeChain
    if (sess.pendingFrames.size > 0 && sess.ffmpeg.stdin && !sess.ffmpeg.stdin.destroyed) {
      const restKeys = [...sess.pendingFrames.keys()].sort((a, b) => a - b)
      for (const k of restKeys) {
        const b = sess.pendingFrames.get(k)!
        sess.pendingFrames.delete(k)
        await writeBufToStream(sess.ffmpeg.stdin, b)
      }
    }
    if (sess.ffmpeg.stdin && !sess.ffmpeg.stdin.writableEnded) {
      sess.ffmpeg.stdin.end()
    }
    await sess.ffmpegDone

    // 解析有效的音轨（配音 / 音效 / 循环 BGM，支持 /api/media/... 缓存或本地路径）
    const resolvedAudio: Array<{ path: string; startMs: number; volume: number; loop: boolean }> = []
    if (Array.isArray(audioTracks)) {
      for (const t of audioTracks) {
        const rawUrl = String(t?.url ?? '').trim()
        if (!rawUrl) continue
        let local: string | null = null
        if (rawUrl.includes('/api/local-file')) {
          try {
            const parsedUrl = new URL(rawUrl, 'http://127.0.0.1')
            const p = parsedUrl.searchParams.get('path')
            if (p && existsSync(p)) local = p
          } catch {
            /* ignore */
          }
        }
        if (!local) {
          const cleanUrl = rawUrl.split('?')[0]
          local = resolveCachedMediaLocalPath(cleanUrl) ?? (existsSync(cleanUrl) ? cleanUrl : null)
        }
        if (local && existsSync(local)) {
          const vol =
            typeof t.volume === 'number' && Number.isFinite(t.volume)
              ? Math.max(0, Math.min(4, t.volume))
              : 1
          resolvedAudio.push({
            path: local,
            startMs: Math.max(0, Math.round((Number(t.startSec) || 0) * 1000)),
            volume: vol,
            loop: t.loop === true,
          })
        }
      }
    }

    let finalPath = sess.videoOnlyPath
    if (resolvedAudio.length > 0) {
      // Fast stream-copy mux: zero video re-encoding!
      finalPath = join(sess.dir, 'output.mp4')
      const muxArgs: string[] = [...sess.ff.prefixArgs, '-y', '-i', sess.videoOnlyPath]
      for (const a of resolvedAudio) {
        if (a.loop) muxArgs.push('-stream_loop', '-1')
        muxArgs.push('-i', a.path)
      }
      const filters: string[] = []
      const labels: string[] = []
      resolvedAudio.forEach((a, i) => {
        const inIdx = i + 1
        const lbl = `a${i}`
        const parts: string[] = []
        if (a.volume !== 1) parts.push(`volume=${a.volume.toFixed(2)}`)
        if (a.startMs > 0) parts.push(`adelay=${a.startMs}|${a.startMs}`)
        parts.push('aresample=44100')
        filters.push(`[${inIdx}:a]${parts.join(',')}[${lbl}]`)
        labels.push(`[${lbl}]`)
      })
      if (labels.length === 1) {
        filters.push(`${labels[0]}anull[aout]`)
      } else {
        filters.push(
          `${labels.join('')}amix=inputs=${labels.length}:duration=longest:dropout_transition=0:normalize=0[aout]`,
        )
      }
      muxArgs.push(
        '-filter_complex',
        filters.join(';'),
        '-map',
        '0:v',
        '-map',
        '[aout]',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        '-movflags',
        '+faststart',
        finalPath,
      )
      await new Promise<void>((resolvePromise, rejectPromise) => {
        const child = spawn(sess.ff.cmd, muxArgs, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
        let stderr = ''
        child.stderr?.on('data', (c: Buffer) => {
          stderr += c.toString('utf-8')
        })
        child.on('error', (err) => rejectPromise(new Error(`FFmpeg 混音启动失败：${err.message}`)))
        child.on('close', (code) => {
          if (code === 0 && existsSync(finalPath)) resolvePromise()
          else rejectPromise(new Error(`FFmpeg 混音失败（exit=${code}）：${stderr.slice(-400)}`))
        })
      })
    }

    const buf = readFileSync(finalPath)
    const url = await cacheMediaBuffer({
      buffer: buf,
      kind: 'video',
      mime: 'video/mp4',
      prompt: sess.title,
      model: `motion-canvas:${sess.encoder.name}`,
      nodeTitle: sess.title,
    })

    return {
      url,
      filename: url.split('/').pop() || 'motion-canvas.mp4',
      size: buf.length,
      frameCount: sess.frameCount,
      durationSec: Number((sess.frameCount / sess.fps).toFixed(2)),
    }
  } finally {
    try {
      rmSync(sess.dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

export function abortMotionCanvasVideoSession(sessionId: string): void {
  const sess = renderSessions.get(sessionId)
  if (!sess) return
  renderSessions.delete(sessionId)
  try {
    sess.ffmpeg.stdin?.destroy()
    sess.ffmpeg.kill()
  } catch {
    /* ignore */
  }
  try {
    rmSync(sess.dir, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
}

/**
 * Zero-reencode muxing for browser WebCodecs GPU-encoded Annex-B H.264 stream.
 * Wraps the GPU-encoded H.264 elementary stream into MP4 (`-c:v copy`) and optionally mixes audio tracks.
 */
export async function muxH264AnnexBToMp4(opts: {
  h264Buffer: Buffer
  fps: number
  frameCount: number
  title?: string
  audioTracks?: Array<{
    url: string
    startSec: number
    volume?: number
    loop?: boolean
    trimStartSec?: number
    trimEndSec?: number
  }>
}): Promise<{ url: string; filename: string; size: number; frameCount: number; durationSec: number }> {
  if (!opts.h264Buffer || opts.h264Buffer.byteLength === 0) {
    throw new Error('GPU 编码输出为空，无法封装 MP4')
  }
  const ff = await resolveFfmpeg()
  if (!ff) {
    throw new Error('未检测到 FFmpeg，无法封装 MP4 视频')
  }

  const fps = Math.max(10, Math.min(60, Math.round(opts.fps || 30)))
  const frameCount = Math.max(1, Math.round(opts.frameCount || 1))
  const title = (opts.title ?? 'Motion Canvas 分镜视频').trim() || 'Motion Canvas 分镜视频'
  const dir = createMediaTempDir('createflow-mc-h264-')

  try {
    const h264Path = join(dir, 'video.h264')
    const videoOnlyPath = join(dir, 'video_only.mp4')
    const outPath = join(dir, 'output.mp4')
    writeFileSync(h264Path, opts.h264Buffer)

    const resolvedAudio: Array<{
      path: string
      startMs: number
      volume: number
      loop: boolean
      trimStartSec?: number
      trimEndSec?: number
    }> = []
    if (Array.isArray(opts.audioTracks)) {
      for (const t of opts.audioTracks) {
        const rawUrl = String(t?.url ?? '').trim()
        if (!rawUrl) continue
        let local: string | null = null
        if (rawUrl.includes('/api/local-file')) {
          try {
            const parsedUrl = new URL(rawUrl, 'http://127.0.0.1')
            const p = parsedUrl.searchParams.get('path')
            if (p && existsSync(p)) local = p
          } catch {
            /* ignore */
          }
        }
        if (!local) {
          const cleanUrl = rawUrl.split('?')[0]
          local = resolveCachedMediaLocalPath(cleanUrl) ?? (existsSync(cleanUrl) ? cleanUrl : null)
        }
        if (local && existsSync(local)) {
          const vol =
            typeof t.volume === 'number' && Number.isFinite(t.volume)
              ? Math.max(0, Math.min(4, t.volume))
              : 1
          resolvedAudio.push({
            path: local,
            startMs: Math.max(0, Math.round((Number(t.startSec) || 0) * 1000)),
            volume: vol,
            loop: t.loop === true,
            trimStartSec:
              typeof t.trimStartSec === 'number' && Number.isFinite(t.trimStartSec) && t.trimStartSec > 0
                ? t.trimStartSec
                : undefined,
            trimEndSec:
              typeof t.trimEndSec === 'number' && Number.isFinite(t.trimEndSec) && t.trimEndSec > 0
                ? t.trimEndSec
                : undefined,
          })
        }
      }
    }

    const runFfmpeg = (args: string[], targetFile: string) =>
      new Promise<void>((resolvePromise, rejectPromise) => {
        const child = spawn(ff.cmd, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
        let stderr = ''
        child.stderr?.on('data', (c: Buffer) => {
          stderr += c.toString('utf-8')
        })
        child.on('error', (err) => rejectPromise(new Error(`FFmpeg 封装启动失败：${err.message}`)))
        child.on('close', (code) => {
          if (code === 0 && existsSync(targetFile)) resolvePromise()
          else rejectPromise(new Error(`FFmpeg 封装 MP4 失败（exit=${code}）：${stderr.slice(-400)}`))
        })
      })

    if (resolvedAudio.length === 0) {
      await runFfmpeg(
        [
          ...ff.prefixArgs,
          '-y',
          '-r',
          String(fps),
          '-f',
          'h264',
          '-i',
          h264Path,
          '-c:v',
          'copy',
          '-movflags',
          '+faststart',
          outPath,
        ],
        outPath,
      )
    } else {
      // 先将裸 H.264 Annex-B 无损封装成带合法 PTS 时间戳的 MP4，避免 FFmpeg 9 对无 PTS 裸流混音时 -shortest 在 0s 截断整条音轨
      await runFfmpeg(
        [...ff.prefixArgs, '-y', '-r', String(fps), '-f', 'h264', '-i', h264Path, '-c:v', 'copy', videoOnlyPath],
        videoOnlyPath,
      )

      const durationSecStr = Math.max(0.1, frameCount / fps).toFixed(3)
      const ffArgs: string[] = [...ff.prefixArgs, '-y', '-i', videoOnlyPath]
      for (const a of resolvedAudio) {
        if (a.loop) ffArgs.push('-stream_loop', '-1')
        ffArgs.push('-i', a.path)
      }

      const filters: string[] = []
      const labels: string[] = []
      resolvedAudio.forEach((a, i) => {
        const inIdx = i + 1
        const lbl = `a${i}`
        const parts: string[] = []
        if (a.trimStartSec !== undefined || a.trimEndSec !== undefined) {
          const trimParts: string[] = []
          if (a.trimStartSec !== undefined) trimParts.push(`start=${a.trimStartSec.toFixed(3)}`)
          if (a.trimEndSec !== undefined) trimParts.push(`end=${a.trimEndSec.toFixed(3)}`)
          parts.push(`atrim=${trimParts.join(':')}`, 'asetpts=PTS-STARTPTS')
        }
        if (a.volume !== 1) parts.push(`volume=${a.volume.toFixed(2)}`)
        if (a.startMs > 0) parts.push(`adelay=${a.startMs}|${a.startMs}`)
        parts.push('aformat=sample_rates=44100:channel_layouts=stereo')
        filters.push(`[${inIdx}:a]${parts.join(',')}[${lbl}]`)
        labels.push(`[${lbl}]`)
      })
      if (labels.length === 1) {
        filters.push(`${labels[0]}anull[aout]`)
      } else {
        filters.push(
          `${labels.join('')}amix=inputs=${labels.length}:duration=longest:dropout_transition=0:normalize=0[aout]`,
        )
      }
      const filterGraph = filters.join(';')
      let filterScriptPath = ''
      if (filterGraph.length <= 8000) {
        ffArgs.push('-filter_complex', filterGraph)
      } else {
        // FFmpeg 8/9 已移除 -filter_complex_script，统一使用 -/filter_complex 读取滤镜文件
        filterScriptPath = join(dir, 'audio_filter.txt')
        writeFileSync(filterScriptPath, filterGraph, 'utf-8')
        ffArgs.push('-/filter_complex', filterScriptPath)
      }
      ffArgs.push(
        '-map',
        '0:v',
        '-map',
        '[aout]',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-t',
        durationSecStr,
        '-movflags',
        '+faststart',
        outPath,
      )

      try {
        await runFfmpeg(ffArgs, outPath)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        // 兼容旧版 FFmpeg（<7.0 不支持 -/filter_complex）回退到 -filter_complex_script
        const slashIdx = ffArgs.indexOf('-/filter_complex')
        if (slashIdx >= 0 && msg.includes('Unrecognized option')) {
          const fallbackArgs = [...ffArgs]
          fallbackArgs[slashIdx] = '-filter_complex_script'
          await runFfmpeg(fallbackArgs, outPath)
        } else {
          throw err
        }
      }
    }

    const buf = readFileSync(outPath)
    const url = await cacheMediaBuffer({
      buffer: buf,
      kind: 'video',
      mime: 'video/mp4',
      prompt: title,
      model: 'motion-canvas:webcodecs-gpu',
      nodeTitle: title,
    })

    return {
      url,
      filename: url.split('/').pop() || 'motion-canvas.mp4',
      size: buf.length,
      frameCount,
      durationSec: Number((frameCount / fps).toFixed(2)),
    }
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}
