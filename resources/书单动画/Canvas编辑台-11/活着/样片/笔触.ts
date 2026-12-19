import {makeScene2D, Node} from '@motion-canvas/2d'
import {createSignal, tween} from '@motion-canvas/core'

const {sin, cos, PI, sqrt, abs} = Math
const tau = 2 * PI
const clamp = (n: number) => Math.min(1, Math.max(0, n))
function smooth(n: number) {
  const k = clamp(n)
  return k * k * (3 - 2 * k)
}
const mix = (a: number, b: number, k: number) => a + (b - a) * k
function random(seed: number) {
  return () => {
    seed = Math.imul(1664525, seed) + 1013904223 | 0
    return (seed >>> 0) / 4294967296
  }
}

type Paint = string | CanvasGradient
let c: CanvasRenderingContext2D
function begin(x = 0, y = 0, angle = 0, sx = 1, sy = sx) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.scale(sx, sy)
}
function end() { c.restore() }
function ink(path: Path2D, fill: Paint, stroke = '', width = 1) {
  if (fill) {
    c.fillStyle = fill
    c.fill(path)
  }
  if (stroke) {
    c.strokeStyle = stroke
    c.lineWidth = width
    c.stroke(path)
  }
}
function path(d: string, fill: Paint, stroke = '', width = 1) {
  ink(new Path2D(d), fill, stroke, width)
}
function line(d: string, color: string, width = 1) {
  path(d, '', color, width)
}
function oval(x: number, y: number, w: number, h: number, color: Paint, angle = 0) {
  const p = new Path2D()
  p.ellipse(x, y, w, h, angle, 0, tau)
  ink(p, color)
}
function rect(x: number, y: number, w: number, h: number, color: Paint) {
  c.fillStyle = color
  c.fillRect(x, y, w, h)
}
function shade(y0: number, y1: number, ...colors: string[]) {
  const g = c.createLinearGradient(0, y0, 0, y1)
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}
function glow(x: number, y: number, radius: number, color: string) {
  const g = c.createRadialGradient(x, y, 0, x, y, radius)
  g.addColorStop(0, color)
  g.addColorStop(1, color.slice(0,7) + '00')
  rect(x-radius, y-radius, radius*2, radius*2, g)
}
function layer(w: number, h: number, draw: () => void) {
  const saved = c
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  c = canvas.getContext('2d')!
  c.lineCap = c.lineJoin = 'round'
  draw()
  c = saved
  return canvas
}

// 固定纸纹，让每次拖动进度条时纤维都留在原位。
function paper() {
  const rand = random(356)
  const grain = c.createImageData(1280,720)
  for (let i=0; i<grain.data.length; i+=4) {
    const light = rand() > .5
    grain.data[i] = light ? 255 : 57
    grain.data[i+1] = light ? 236 : 26
    grain.data[i+2] = light ? 184 : 31
    grain.data[i+3] = rand() * 29
  }
  c.putImageData(grain,0,0)
  for (let i=0; i<4200; i++) {
    oval(rand()*1280,rand()*720,rand()*4+.5,.4,'#fff2cc33',rand()*PI)
  }
}
