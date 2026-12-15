import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RouteContext } from './router'

const __dirname = dirname(fileURLToPath(import.meta.url))

function resolveThreeBuildFile(filename: 'three.module.js' | 'three.core.js'): string | null {
  const candidates = [
    join(process.cwd(), 'node_modules', 'three', 'build', filename),
    join(__dirname, '..', '..', 'node_modules', 'three', 'build', filename),
    join(__dirname, '..', 'node_modules', 'three', 'build', filename),
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

function buildThreeCardHostHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>CreateFlow 3D Card Renderer</title>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #f1f5f9;
    }
    canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
  </style>
</head>
<body>
<canvas id="stage"></canvas>
<script type="module">
import * as THREE from '/api/card-render/three.module.js';

const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({
  canvas,
  alpha: false,
  antialias: true,
  preserveDrawingBuffer: true,
});
renderer.setClearColor(0xf1f5f9, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;

let scene = null;
let camera = null;
let updateFn = null;
let curWidth = 1280;
let curHeight = 720;

function disposeScene() {
  if (!scene) return;
  scene.traverse((obj) => {
    if (obj.geometry) {
      try { obj.geometry.dispose(); } catch {}
    }
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (m.map) { try { m.map.dispose(); } catch {} }
        try { m.dispose(); } catch {}
      }
    }
  });
  scene = null;
  camera = null;
  updateFn = null;
}

window.__cardThreeLoad = (rawCode, width = 1280, height = 720) => {
  disposeScene();
  curWidth = Math.max(160, Math.round(Number(width) || 1280));
  curHeight = Math.max(90, Math.round(Number(height) || 720));

  renderer.setPixelRatio(1);
  renderer.setSize(curWidth, curHeight, false);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf1f5f9);

  const tiltRad = (32 * Math.PI) / 180;
  camera = new THREE.PerspectiveCamera(28, curWidth / curHeight, 0.1, 100);
  camera.position.set(0, -6.6 * Math.sin(tiltRad), 6.6 * Math.cos(tiltRad));
  camera.up.set(0, Math.cos(tiltRad), Math.sin(tiltRad));
  camera.lookAt(0, 0, 0.52);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 0.85);
  hemi.position.set(0, 0, 10);
  const key = new THREE.DirectionalLight(0xffffff, 1.35);
  key.position.set(5, -4, 10);
  const fill = new THREE.DirectionalLight(0x93c5fd, 0.55);
  fill.position.set(-6, 5, 6);
  scene.add(hemi, key, fill);

  const cleaned = String(rawCode || '')
    .replace(/^\\s*import\\s+[\\s\\S]*?from\\s+['"][^'"]+['"];?\\s*$/gm, '')
    .trim();
  const fn = new Function('THREE', 'scene', 'camera', 'width', 'height', cleaned);
  const ret = fn(THREE, scene, camera, curWidth, curHeight);
  if (typeof ret === 'function') {
    updateFn = ret;
  }
  return { ok: true, width: curWidth, height: curHeight };
};

window.__cardThreeRenderAt = (tSec = 0, dtSec = 0) => {
  if (!scene || !camera) throw new Error('3D 场景尚未初始化');
  if (updateFn) {
    updateFn(Number(tSec) || 0, Number(dtSec) || 0);
  }
  renderer.render(scene, camera);
  return true;
};

window.__cardThreeCapturePng = () => {
  return canvas.toDataURL('image/png');
};

window.__cardThreeCaptureJpeg = (quality = 0.92) => {
  return canvas.toDataURL('image/jpeg', quality);
};

window.__cardThreeReady = true;
</script>
</body>
</html>`
}

const fileCache = new Map<string, Buffer>()

export async function handleCardRenderRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, pathname } = ctx
  if (!pathname.startsWith('/api/card-render/')) return false

  if (req.method === 'GET' && pathname === '/api/card-render/three-host') {
    const html = buildThreeCardHostHtml()
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(html)
    return true
  }

  if (
    req.method === 'GET' &&
    (pathname === '/api/card-render/three.module.js' || pathname === '/api/card-render/three.core.js')
  ) {
    const filename = pathname.endsWith('three.core.js') ? 'three.core.js' : 'three.module.js'
    let buf = fileCache.get(filename)
    if (!buf) {
      const fullPath = resolveThreeBuildFile(filename)
      if (!fullPath) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(`Three.js file not found: ${filename}`)
        return true
      }
      buf = readFileSync(fullPath)
      fileCache.set(filename, buf)
    }
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    })
    res.end(buf)
    return true
  }

  return false
}
