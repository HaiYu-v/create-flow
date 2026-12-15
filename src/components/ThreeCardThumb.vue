<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'

const props = withDefaults(
  defineProps<{
    code?: string
    /** 为 false 时仅渲染首帧静态画面，不启动 requestAnimationFrame 动画循环 */
    active?: boolean
  }>(),
  { active: false },
)

const canvasRef = ref<HTMLCanvasElement | null>(null)
const errorMsg = ref('')

// 全局共享单 WebGLRenderer，避免列表多张 3D 卡触发浏览器 WebGL 上下文数量上限
const g = globalThis as unknown as {
  __cfThumbThreeRenderer?: THREE.WebGLRenderer
}

function getSharedRenderer(): THREE.WebGLRenderer {
  if (!g.__cfThumbThreeRenderer) {
    const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
    r.setClearColor(0x000000, 0)
    r.outputColorSpace = THREE.SRGBColorSpace
    r.toneMapping = THREE.ACESFilmicToneMapping
    r.toneMappingExposure = 1.12
    g.__cfThumbThreeRenderer = r
  }
  return g.__cfThumbThreeRenderer
}

let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let updateFn: ((t: number, dt: number) => void) | null = null
let rafId = 0
let lastTime = 0
let elapsed = 0

function cleanup() {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
  if (scene) {
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      mesh.geometry?.dispose()
      if (mesh.material) {
        const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
        list.forEach((m) => m.dispose())
      }
    })
    scene = null
  }
  camera = null
  updateFn = null
}

function renderFrame(dt: number) {
  const canvas = canvasRef.value
  if (!canvas || !scene || !camera) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const cssW = Math.max(160, Math.round(canvas.clientWidth || 240))
  const cssH = Math.max(90, Math.round(canvas.clientHeight || 135))
  const w = Math.round(cssW * dpr)
  const h = Math.round(cssH * dpr)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const renderer = getSharedRenderer()
  renderer.setPixelRatio(1)
  renderer.setSize(w, h, false)
  camera.aspect = cssW / cssH
  camera.updateProjectionMatrix()

  elapsed += dt
  if (updateFn) {
    try {
      updateFn(elapsed, dt)
    } catch {
      /* ignore runtime error */
    }
  }
  renderer.render(scene, camera)
  ctx.clearRect(0, 0, w, h)
  ctx.drawImage(renderer.domElement, 0, 0, w, h)
}

function startLoop() {
  if (!scene || !updateFn || rafId) return
  lastTime = 0
  rafId = requestAnimationFrame(tick)
}

function stopLoop() {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
}

function tick(now: number) {
  if (!scene || !props.active) {
    rafId = 0
    return
  }
  if (!lastTime) lastTime = now
  const dtMs = now - lastTime
  if (dtMs >= 50) {
    lastTime = now
    renderFrame(Math.min(0.1, dtMs / 1000))
  }
  rafId = requestAnimationFrame(tick)
}

function mount() {
  cleanup()
  errorMsg.value = ''
  const raw = (props.code || '').trim()
  if (!raw) return

  scene = new THREE.Scene()
  const tiltRad = (32 * Math.PI) / 180
  camera = new THREE.PerspectiveCamera(28, 16 / 9, 0.1, 100)
  camera.position.set(0, -6.6 * Math.sin(tiltRad), 6.6 * Math.cos(tiltRad))
  camera.up.set(0, Math.cos(tiltRad), Math.sin(tiltRad))
  camera.lookAt(0, 0, 0.52)

  const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 0.85)
  hemi.position.set(0, 0, 10)
  const key = new THREE.DirectionalLight(0xffffff, 1.35)
  key.position.set(5, -4, 10)
  const fill = new THREE.DirectionalLight(0x93c5fd, 0.55)
  fill.position.set(-6, 5, 6)
  scene.add(hemi, key, fill)

  try {
    const cleaned = raw.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '').trim()
    const fn = new Function('THREE', 'scene', 'camera', 'width', 'height', cleaned) as (
      three: typeof THREE,
      sc: THREE.Scene,
      cam: THREE.PerspectiveCamera,
      w: number,
      h: number,
    ) => unknown
    const ret = fn(THREE, scene, camera, 240, 135)
    if (typeof ret === 'function') {
      updateFn = ret as (t: number, dt: number) => void
    }
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
    return
  }

  elapsed = 0
  lastTime = 0
  renderFrame(0)
  if (props.active && updateFn) {
    startLoop()
  }
}

onMounted(mount)
watch(() => props.code, mount)
watch(
  () => props.active,
  (isActive) => {
    if (isActive) {
      startLoop()
    } else {
      stopLoop()
    }
  },
)
onBeforeUnmount(cleanup)
</script>

<template>
  <div class="relative flex h-full w-full items-center justify-center bg-[#f1f5f9]">
    <canvas ref="canvasRef" class="h-full w-full" />
    <div
      v-if="errorMsg"
      class="absolute inset-0 flex items-center justify-center bg-black/65 p-2 text-center text-[10px] text-red-300"
    >
      {{ errorMsg }}
    </div>
  </div>
</template>
