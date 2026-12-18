/**
 * 为 Canvas编辑台 生成自包含的 HTTP 浏览器预览页：
 * - 供外部浏览器与 AI 视觉质检直接通过 http://127.0.0.1:<port>/api/canvas-editor/preview/<nodeId> 打开
 * - 直接读取本地同步的 timeline.json 实时渲染，无需从头渲染视频或打开被浏览器拦截的 file:// 本地文件
 * - 支持 ?t=<秒数>、?autoplay=1 以及 window.__canvasPreview 质检控制接口
 */
export function buildCanvasEditorPreviewHtml(opts: {
  nodeId: string
  nodeTitle: string
}): string {
  const safeNodeId = JSON.stringify(opts.nodeId)
  const safeTitle = opts.nodeTitle
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} · Canvas 预览</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      background: #0b0e14;
      color: #e2e8f0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
      overflow: hidden;
    }
    .app {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
    }
    .topbar {
      display: flex;
      align-items: center;
      gap: 10px;
      height: 44px;
      padding: 0 14px;
      background: #121722;
      flex-shrink: 0;
      font-size: 12px;
    }
    .title { font-weight: 600; color: #f8fafc; }
    .meta {
      padding: 2px 8px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.06);
      color: #94a3b8;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
    }
    .status { color: #34d399; font-size: 11px; }
    .status.err { color: #f87171; }
    .spacer { flex: 1; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 28px;
      padding: 0 10px;
      border: 0;
      border-radius: 7px;
      background: rgba(255, 255, 255, 0.08);
      color: #e2e8f0;
      font-size: 12px;
      cursor: pointer;
      transition: background 0.15s, color 0.15s;
    }
    .btn:hover { background: rgba(99, 102, 241, 0.28); color: #fff; }
    .btn.primary { background: #6366f1; color: #fff; }
    .btn.primary:hover { background: #4f46e5; }
    .stage-wrap {
      position: relative;
      flex: 1;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
      background: #07090d;
    }
    .stage-box {
      position: relative;
      max-width: 100%;
      max-height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 10px;
      overflow: hidden;
      background: #10141e;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45);
    }
    #stage {
      display: block;
      max-width: 100%;
      max-height: calc(100vh - 130px);
      width: auto;
      height: auto;
      object-fit: contain;
    }
    #overlay {
      position: absolute;
      inset: 0;
      pointer-events: none;
    }
    #overlay iframe {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      border: 0;
      background: transparent;
    }
    .empty-hint {
      position: absolute;
      inset: 0;
      display: none;
      align-items: center;
      justify-content: center;
      color: #94a3b8;
      font-size: 13px;
      pointer-events: none;
    }
    .controls {
      display: flex;
      align-items: center;
      gap: 10px;
      height: 54px;
      padding: 0 14px;
      background: #121722;
      flex-shrink: 0;
      font-size: 12px;
    }
    .time {
      min-width: 112px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: #cbd5e1;
      text-align: center;
    }
    .scrubber {
      flex: 1;
      accent-color: #6366f1;
      cursor: pointer;
    }
  </style>
</head>
<body data-ready="false">
  <div class="app">
    <div class="topbar">
      <span class="title" id="titleEl">${safeTitle}</span>
      <span class="meta" id="metaEl">加载中…</span>
      <span class="status" id="statusEl"></span>
      <span class="spacer"></span>
      <button class="btn" id="reloadBtn" type="button">刷新时间轴</button>
    </div>

    <div class="stage-wrap">
      <div class="stage-box" id="stageBox">
        <canvas id="stage" width="1280" height="720"></canvas>
        <div id="overlay"></div>
        <div class="empty-hint" id="emptyHint">当前时间轴为空</div>
      </div>
    </div>

    <div class="controls">
      <button class="btn primary" id="playBtn" type="button">播放</button>
      <button class="btn" id="startBtn" type="button">归零</button>
      <button class="btn" id="stepBackBtn" type="button">-0.5s</button>
      <button class="btn" id="stepFwdBtn" type="button">+0.5s</button>
      <input class="scrubber" id="scrubber" type="range" min="0" max="10" step="0.02" value="0" />
      <span class="time" id="timeEl">00:00.0 / 00:00.0</span>
    </div>
  </div>

  <script>
    (function () {
      const NODE_ID = ${safeNodeId};
      const TIMELINE_API = '/api/canvas-editor/timeline/' + encodeURIComponent(NODE_ID);
      const SIZES = {
        '16:9': [1280, 720],
        '9:16': [720, 1280],
        '1:1': [960, 960],
        '4:3': [1200, 900],
        '3:4': [900, 1200],
      };

      const canvas = document.getElementById('stage');
      const ctx = canvas.getContext('2d');
      const overlay = document.getElementById('overlay');
      const titleEl = document.getElementById('titleEl');
      const metaEl = document.getElementById('metaEl');
      const statusEl = document.getElementById('statusEl');
      const emptyHint = document.getElementById('emptyHint');
      const playBtn = document.getElementById('playBtn');
      const startBtn = document.getElementById('startBtn');
      const stepBackBtn = document.getElementById('stepBackBtn');
      const stepFwdBtn = document.getElementById('stepFwdBtn');
      const reloadBtn = document.getElementById('reloadBtn');
      const scrubber = document.getElementById('scrubber');
      const timeEl = document.getElementById('timeEl');

      let board = { aspect: '16:9', tracks: [] };
      let dirPath = '';
      let lastRaw = '';
      let clock = 0;
      let playing = false;
      let rafId = 0;
      let duration = 0;

      const images = new Map();
      const videos = new Map();
      const sounds = new Map();
      const htmlFrames = new Map();

      function clipEnd(c) {
        return Math.round(((Number(c.start) || 0) + (Number(c.duration) || 0)) * 24000) / 24000;
      }

      function computeDuration(b) {
        if (!b || !Array.isArray(b.tracks)) return 0;
        let max = 0;
        for (const t of b.tracks) {
          if (!Array.isArray(t.clips)) continue;
          for (const c of t.clips) {
            const e = clipEnd(c);
            if (e > max) max = e;
          }
        }
        return max;
      }

      function formatTime(sec) {
        const s = Math.max(0, Number(sec) || 0);
        const m = Math.floor(s / 60);
        const rem = (s % 60).toFixed(1).padStart(4, '0');
        return String(m).padStart(2, '0') + ':' + rem;
      }

      function resolveSrc(src) {
        const raw = String(src || '').trim();
        if (!raw) return '';
        if (/^(https?:|data:|blob:)/i.test(raw)) return raw;
        if (raw.startsWith('/api/') || raw.startsWith('/media/')) {
          return window.location.origin + raw;
        }
        if (/^[A-Za-z]:[\\/]/.test(raw) || (raw.startsWith('/') && !raw.startsWith('//'))) {
          return window.location.origin + '/api/local-file?path=' + encodeURIComponent(raw);
        }
        if (dirPath) {
          const sep = dirPath.includes('\\\\') ? '\\\\' : '/';
          const full = dirPath.replace(/[\\/]+$/, '') + sep + raw.replace(/^[\\/]+/, '');
          return window.location.origin + '/api/local-file?path=' + encodeURIComponent(full);
        }
        return window.location.origin + '/' + raw.replace(/^\\//, '');
      }

      function activeLayers(b, time) {
        if (!b || !Array.isArray(b.tracks)) return [];
        const list = [];
        for (const track of b.tracks) {
          if (track.muted || !Array.isArray(track.clips)) continue;
          const clip = track.clips.find((c) => c.start <= time && time < clipEnd(c));
          if (clip) {
            const dur = Math.max(0.001, Number(clip.duration) || 1);
            list.push({ kind: track.kind, clip, progress: Math.max(0, Math.min(1, (time - clip.start) / dur)) });
          }
        }
        return list;
      }

      function imageFor(src) {
        const url = resolveSrc(src);
        if (!url) return undefined;
        if (!images.has(url)) {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => paint();
          img.src = url;
          images.set(url, img);
        }
        return images.get(url);
      }

      function videoFor(clip, localTime) {
        const url = resolveSrc(clip.src);
        if (!url) return undefined;
        let v = videos.get(clip.id);
        if (!v || v.dataset.src !== url) {
          if (v) { v.pause(); v.src = ''; }
          v = document.createElement('video');
          v.crossOrigin = 'anonymous';
          v.muted = !clip.keepAudio;
          v.playsInline = true;
          v.preload = 'auto';
          v.dataset.src = url;
          v.src = url;
          v.addEventListener('loadeddata', () => paint());
          v.addEventListener('seeked', () => paint());
          videos.set(clip.id, v);
        }
        const target = Math.max(0, (Number(clip.trimStartSec) || 0) + localTime);
        if (v.readyState >= 1 && Math.abs(v.currentTime - target) > 0.08) {
          try { v.currentTime = target; } catch {}
        }
        return v;
      }

      function shape(d, color) {
        ctx.fillStyle = color;
        ctx.fill(new Path2D(d));
      }

      function circle(x, y, r, color) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }

      function drawCoverMedia(source, srcW, srcH, targetW, targetH) {
        if (!srcW || !srcH) return;
        const factor = Math.max(targetW / srcW, targetH / srcH);
        const w = srcW * factor;
        const h = srcH * factor;
        ctx.drawImage(source, -w / 2, -h / 2, w, h);
      }

      function paintAsset(clip, image, time, progress) {
        const color = clip.color || '#ffffff';
        const type = clip.type || '';
        if (clip.src) {
          if (image && image.naturalWidth) {
            if (type === '图片' || clip.shotType === 'image') {
              const eff = clip.imageEffect || 'none';
              ctx.save();
              if (eff === 'zoom-in') {
                const s = 1 + 0.14 * progress;
                ctx.scale(s, s);
              } else if (eff === 'zoom-out') {
                const s = 1.14 - 0.14 * progress;
                ctx.scale(s, s);
              } else if (eff === 'pan-left') {
                ctx.scale(1.12, 1.12);
                ctx.translate((0.5 - progress) * 120, 0);
              } else if (eff === 'pan-right') {
                ctx.scale(1.12, 1.12);
                ctx.translate((progress - 0.5) * 120, 0);
              }
              drawCoverMedia(image, image.naturalWidth, image.naturalHeight, 1280, 720);
              ctx.restore();
              return;
            }
            const factor = type === '背景'
              ? Math.max(1280 / image.width, 720 / image.height)
              : 360 / Math.max(image.width, image.height);
            const w = image.width * factor;
            const h = image.height * factor;
            ctx.drawImage(image, -w / 2, -h / 2, w, h);
          }
          return;
        }
        switch (type) {
          case '背景': {
            const sky = ctx.createLinearGradient(0, -360, 0, 360);
            sky.addColorStop(0, color);
            sky.addColorStop(0.68, '#ffcea2');
            sky.addColorStop(1, '#485874');
            ctx.fillStyle = sky;
            ctx.fillRect(-640, -360, 1280, 720);
            circle(248, -90, 86, '#fff1c6');
            shape('M-640 24 Q-310 -178 0 57 T640 12 V360 H-640Z', '#5a5c80');
            shape('M-640 176 Q-220 28 120 134 T640 71 V360 H-640Z', '#303754');
            break;
          }
          case '建筑':
            ctx.fillStyle = color;
            ctx.fillRect(-146, -42, 292, 194);
            shape('M-192 -36 L0 -166 L192 -36Z', '#222940');
            ctx.fillStyle = '#ffdc99';
            for (const x of [-112, 66]) ctx.fillRect(x, 0, 46, 54);
            ctx.fillStyle = '#222940';
            ctx.fillRect(-28, 56, 56, 96);
            break;
          case '人物': {
            const step = clip.action === '行走' ? Math.sin(time * 9) * 0.57 : 0;
            ctx.lineCap = 'round';
            for (const side of [-1, 1]) {
              for (const arm of [false, true]) {
                ctx.save();
                ctx.translate(side * (arm ? 31 : 15), arm ? -42 : 49);
                ctx.rotate(arm ? -side * (0.27 + step) : side * step);
                ctx.strokeStyle = arm ? color : '#151b2b';
                ctx.lineWidth = arm ? 22 : 27;
                ctx.stroke(new Path2D('M0 0V89'));
                ctx.restore();
              }
            }
            shape('M-40 -48Q0 -85 40 -48L52 61H-52Z', color);
            circle(0, -103, 47, '#f1b785');
            shape('M-49 -96Q-55 -174 25 -150Q50 -139 50 -96L13 -125Q-6 -108 -49 -96', '#242136');
            for (const x of [-15, 15]) circle(x, -95, 4, '#242136');
            break;
          }
          case '道具':
            shape('M0 -133L32 -42L134 -39L51 23L78 121L0 62L-78 121L-51 23L-134 -39L-32 -42Z', color);
            break;
          case '特效':
            for (let i = 0; i < 72; i++) {
              const y = 360 - ((i * 137 + time * 79) % 720);
              circle(Math.sin(i * 7) * 587 + Math.sin(time + i) * 34, y, 2 + (i % 5), color);
            }
            break;
          default: {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = (type === '标题' ? 'bold 86px' : '48px') + ' "Microsoft YaHei",sans-serif';
            ctx.fillStyle = color;
            ctx.shadowBlur = 9;
            ctx.shadowColor = '#000';
            const lines = String(clip.text || '').split('\\n');
            lines.forEach((line, i) =>
              ctx.fillText(line, 0, (i - (lines.length - 1) / 2) * (type === '标题' ? 104 : 62), 1180)
            );
          }
        }
      }

      function syncHtmlOverlays(layers) {
        const activeIds = new Set();
        for (const layer of layers) {
          const clip = layer.clip;
          if (layer.kind === 'animation' && (clip.shotType === 'html' || (clip.htmlCode && clip.htmlCode.trim()))) {
            activeIds.add(clip.id);
            let frame = htmlFrames.get(clip.id);
            if (!frame) {
              frame = document.createElement('iframe');
              frame.sandbox = 'allow-scripts allow-same-origin';
              frame.srcdoc = clip.htmlCode || clip.code || '';
              overlay.appendChild(frame);
              htmlFrames.set(clip.id, frame);
            }
            frame.style.display = 'block';
          }
        }
        for (const [id, frame] of htmlFrames.entries()) {
          if (!activeIds.has(id)) {
            frame.style.display = 'none';
          }
        }
      }

      function paint() {
        const dims = SIZES[board.aspect] || SIZES['16:9'];
        if (canvas.width !== dims[0] || canvas.height !== dims[1]) {
          canvas.width = dims[0];
          canvas.height = dims[1];
        }
        const width = canvas.width;
        const height = canvas.height;
        const layers = activeLayers(board, clock);
        syncHtmlOverlays(layers);

        ctx.fillStyle = board.background || '#10141e';
        ctx.fillRect(0, 0, width, height);
        ctx.save();
        ctx.translate(width / 2, height / 2);
        ctx.scale(width / 1280, height / 720);

        function applyTransform(layer) {
          const c = layer.clip;
          const p = layer.progress;
          const eased = c.easing === 'outCubic' ? 1 - Math.pow(1 - p, 3) : c.easing === 'linear' ? p : p * p * (3 - 2 * p);
          const u = (layer.kind === 'camera' ? c.type === '运镜' : ['移动', '行走'].includes(c.action)) ? eased : 0;
          const mix = (a, b) => a + (b - a) * u;
          const sx = (mix(Number(c.scale) || 100, Number(c.endScale ?? c.scale) || 100)) / 100;
          const tx = mix(Number(c.x) || 0, Number(c.endX ?? c.x) || 0) * 6.4;
          const ty = mix(Number(c.y) || 0, Number(c.endY ?? c.y) || 0) * 3.6;
          if (layer.kind === 'camera') {
            ctx.scale(sx, sx);
            ctx.translate(-tx, -ty);
          } else {
            ctx.translate(tx, ty);
            ctx.scale(sx, sx);
          }
        }

        for (const kind of ['animation', 'text']) {
          ctx.save();
          if (kind === 'animation') {
            for (const l of layers.filter((x) => x.kind === 'camera')) applyTransform(l);
          }
          for (const layer of layers.filter((x) => x.kind === kind)) {
            const clip = layer.clip;
            const progress = layer.progress;
            const time = progress * (Number(clip.duration) || 1);
            ctx.save();
            applyTransform(layer);
            if (clip.action === '淡入淡出') ctx.globalAlpha = Math.min(1, progress * 6, (1 - progress) * 6);
            if (clip.action === '漂浮') ctx.translate(0, 18 * Math.sin(time * 3));
            if (clip.action === '旋转') ctx.rotate(progress * Math.PI * 2);

            if (kind === 'animation' && (clip.shotType === 'video' || clip.type === '视频') && clip.src) {
              const v = videoFor(clip, time);
              if (v && v.readyState >= 2 && v.videoWidth > 0) {
                drawCoverMedia(v, v.videoWidth, v.videoHeight, 1280, 720);
              }
              ctx.restore();
              continue;
            }

            if (kind === 'animation' && (clip.shotType === 'html' || (clip.htmlCode && clip.htmlCode.trim()))) {
              ctx.restore();
              continue;
            }

            const unit = Math.min(width / 1280, height / 720);
            if (clip.type !== '背景' && clip.type !== '图片' && clip.shotType !== 'image') {
              ctx.scale((unit * 1280) / width, (unit * 720) / height);
            }
            paintAsset(clip, clip.src ? imageFor(clip.src) : undefined, time, progress);
            ctx.restore();
          }
          ctx.restore();
        }
        ctx.restore();

        emptyHint.style.display = duration > 0 ? 'none' : 'flex';
        scrubber.max = String(Math.max(0.1, duration));
        scrubber.value = String(Math.min(clock, Math.max(0.1, duration)));
        timeEl.textContent = formatTime(clock) + ' / ' + formatTime(duration);
      }

      function stop() {
        cancelAnimationFrame(rafId);
        playing = false;
        playBtn.textContent = '播放';
        sounds.forEach((a) => a.pause());
        sounds.clear();
      }

      function seek(t) {
        stop();
        clock = Math.max(0, Math.min(Number(t) || 0, Math.max(0, duration)));
        paint();
      }

      function play() {
        if (playing) return stop();
        if (duration <= 0) return;
        if (clock >= duration - 0.02) clock = 0;
        const zero = performance.now() - clock * 1000;
        playing = true;
        playBtn.textContent = '暂停';

        function tick() {
          clock = Math.min(duration, (performance.now() - zero) / 1000);
          paint();
          const used = new Set();
          for (const layer of activeLayers(board, clock)) {
            if (layer.kind !== 'audio' || !layer.clip.src) continue;
            const c = layer.clip;
            const url = resolveSrc(c.src);
            if (!url) continue;
            used.add(c.id);
            let a = sounds.get(c.id);
            const local = clock - c.start;
            if (!a) {
              a = new Audio(url);
              a.currentTime = Math.max(0, local);
              a.play().catch(() => {});
              sounds.set(c.id, a);
            }
            a.volume = Math.max(0, Math.min(1, (Number(c.volume) || 100) / 100));
          }
          sounds.forEach((a, id) => {
            if (!used.has(id)) { a.pause(); sounds.delete(id); }
          });
          if (clock >= duration) {
            stop();
            return;
          }
          rafId = requestAnimationFrame(tick);
        }
        tick();
      }

      async function reload(silent) {
        try {
          const resp = await fetch(TIMELINE_API + '?_=' + Date.now(), { cache: 'no-store' });
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          const data = await resp.json();
          if (!data || !data.ok || !data.board) throw new Error(data && data.error ? data.error : '未找到时间轴数据');
          const nextRaw = JSON.stringify(data.board);
          dirPath = data.dirPath || '';
          if (data.nodeTitle) {
            titleEl.textContent = data.nodeTitle;
            document.title = data.nodeTitle + ' · Canvas 预览';
          }
          if (nextRaw !== lastRaw) {
            lastRaw = nextRaw;
            board = data.board;
            duration = computeDuration(board);
            const trackCount = Array.isArray(board.tracks) ? board.tracks.length : 0;
            const clipCount = Array.isArray(board.tracks)
              ? board.tracks.reduce((n, t) => n + (Array.isArray(t.clips) ? t.clips.length : 0), 0)
              : 0;
            metaEl.textContent = (board.aspect || '16:9') + ' · ' + trackCount + ' 轨 · ' + clipCount + ' 片段 · ' + duration.toFixed(1) + 's';
            if (clock > duration) clock = 0;
            paint();
          }
          statusEl.className = 'status';
          statusEl.textContent = '已同步';
          return true;
        } catch (err) {
          if (!silent) {
            statusEl.className = 'status err';
            statusEl.textContent = '加载失败：' + (err && err.message ? err.message : String(err));
          }
          return false;
        }
      }

      playBtn.addEventListener('click', () => play());
      startBtn.addEventListener('click', () => seek(0));
      stepBackBtn.addEventListener('click', () => seek(clock - 0.5));
      stepFwdBtn.addEventListener('click', () => seek(clock + 0.5));
      reloadBtn.addEventListener('click', () => reload(false));
      scrubber.addEventListener('input', (e) => seek(Number(e.target.value)));

      window.__canvasPreview = {
        seek,
        play,
        pause: stop,
        toggle: play,
        reload: () => reload(false),
        getTime: () => clock,
        getDuration: () => duration,
        getBoard: () => board,
        getState: () => ({ nodeId: NODE_ID, clock, duration, playing, aspect: board.aspect }),
      };

      (async function init() {
        await reload(false);
        const params = new URLSearchParams(window.location.search);
        const tParam = Number(params.get('t'));
        if (Number.isFinite(tParam) && tParam >= 0) {
          seek(tParam);
        }
        if (params.get('autoplay') === '1') {
          play();
        }
        window.__canvasPreviewReady = true;
        document.body.dataset.ready = 'true';
        setInterval(() => reload(true), 2000);
      })();
    })();
  </script>
</body>
</html>`
}
