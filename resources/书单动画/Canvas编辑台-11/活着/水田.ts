import { makeScene2D, Node } from '@motion-canvas/2d'
import { createSignal, linear } from '@motion-canvas/core'

import score from './节拍.json'
const beat = 60 / 79
const [, cut, sameName, memory, silence, graves, past, story] = score.map((item) => item.frame / 30)
const duration = 232.5
const names = ['福贵', '家珍', '凤霞', '有庆', '二喜', '苦根']
const tau = 2 * Math.PI
const { sin, cos, sqrt, max, min } = Math
const smooth = (v: number) => {
  const k = min(1, max(0, v))
  return k * k * (3 - 2 * k)
}

function randomSequence(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

type Paint = string | CanvasGradient
type Context = CanvasRenderingContext2D
function brush(c: Context) {
  c.lineCap = c.lineJoin = 'round'
  function line(x: number, y: number, u: number, v: number, color: Paint, width = 1) {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(u, v)
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  function path(d: string, fill: Paint, stroke?: Paint, w = 1) {
    const p = new Path2D(d)
    if (fill) {
      c.fillStyle = fill
      c.fill(p)
    }
    if (stroke) {
      c.strokeStyle = stroke
      c.lineWidth = w
      c.stroke(p)
    }
  }
  function oval(x: number, y: number, rx: number, ry: number, fill: Paint, angle = 0) {
    c.beginPath()
    c.ellipse(x, y, rx, ry, angle, 0, tau)
    c.fillStyle = fill
    c.fill()
  }
  function wash(y: number, bottom: number, ...colors: string[]) {
    const g = c.createLinearGradient(0, y, 0, bottom)
    colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col))
    return g
  }
  return { line, path, oval, wash }
}

function sheet(w: number, h: number, paint: (c: Context) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  paint(canvas.getContext('2d')!)
  return canvas
}

// 固定的纸纹和山体只绘制一次。分层移动，让近处田埂快于远山。
function paper(c: Context) {
  const random = randomSequence(191)
  const pixels = c.createImageData(1280, 720)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const grain = random() * 255
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = grain
    pixels.data[i + 3] = 33
  }
  c.putImageData(pixels, 0, 0)
  const { line } = brush(c)
  for (let i = 0; i < 6300; i++) {
    const x = random() * 1280,
      y = random() * 720
    line(x, y, x + random() * 5, y + random() * 2 - 1, '#fbecc922', 0.7)
  }
}

function landscape(c: Context, early = false) {
  const { line, path, oval, wash } = brush(c)
  const rand = randomSequence(311)
  c.fillStyle = wash(0, 375, '#699594', '#e7b48b', '#ffce8d', '#ffeab2')
  c.fillRect(0, 0, 1600, 720)
  const glow = c.createRadialGradient(1000, 182, 58, 1000, 182, 377)
  glow.addColorStop(0, '#fff3accc')
  glow.addColorStop(0.35, '#ffc87582')
  glow.addColorStop(1, '#fca76a00')
  oval(1000, 182, 377, 377, glow)
  oval(1000, 182, 71, 71, '#ffface')
  for (let i = 0; i < 49; i++) {
    const x = rand() * 1600,
      y = rand() * 219
    const length = rand() * 225 + 26
    const color = rand() > 0.51 ? '#fff2c650' : '#b8685731'
    for (let j = 0; j < 14; j++) {
      const f = rand()
      oval(x + length * (f - 0.5), y + rand() * 7, length * (0.02 + rand() * 0.28), rand() * 2.1, color, -0.033)
    }
  }

  function ridge(base: number, amplitude: number, scale: number, top: string, fog: string) {
    const offset = rand() * 30
    const ground = (x: number) =>
      base +
      amplitude *
        (sin(x / scale + offset) +
          0.38 * sin((x / scale) * 2.3) +
          0.19 * cos((x / scale) * 5.4) +
          0.055 * sin(x * 0.12))
    let d = 'M0 374'
    for (let x = 0; x <= 1600; x += 2) d += ' L' + x + ' ' + (ground(x) - rand() * 3)
    path(d + ' V380 Z', wash(base - amplitude, base + amplitude * 1.55, top, fog))
    for (let i = 0; i < 1450; i++) {
      const x = rand() * 1600,
        y = ground(x)
      line(x, y, x - rand() * 40, y + rand() * 28, top + '29', rand() * 2)
    }
  }
  ridge(221, 59, 174, '#a77b6e', '#f6c796')
  ridge(257, 41, 104, '#728782', '#f1bf90')
  ridge(293, 32, 92, '#426a6a', '#b7ac86')

  function tree(x: number, y: number, h: number, color: string) {
    line(x, y, x - 2, y - h, color, h * 0.075)
    for (let i = 0; i < 25; i++) {
      const f = rand()
      const dx = (rand() - 0.5) * h * (0.32 + f * 0.68)
      const dy = y - h + h * f * 0.58
      line(x, y - h * 0.25, x + dx, dy, color, h * 0.022)
      for (let j = 0; j < 7; j++)
        oval(x + dx + rand() * 8 - 4, dy + rand() * 6, h * rand() * 0.17 + 1, h * rand() * 0.13 + 1, color)
    }
  }
  for (let i = 0; i < 170; i++) tree(rand() * 1600, 354, rand() * 26 + 11, '#456560')
  for (const x of [44, 123, 214, 263, 325, 445, 460, 562, 1324, 1380, 1445, 1567]) {
    tree(x, 356, 40 + rand() * 70, '#264c4e')
  }
  function house(x: number, y: number, s: number, brick: boolean) {
    c.save()
    c.translate(x, y)
    c.scale(s, s)
    path('M0 0V-29L20 -49L41 -29V0Z', brick ? '#915545' : '#d0b78e')
    path('M41 0V-30H99V0Z', brick ? '#be7350' : '#f9dea5')
    path('M-7 -25Q10 -37 17 -50L79 -50Q87 -34 109 -28L105 -24L38 -24L19 -45L-6 -21Z', '#1c4043')
    for (let i = 0; i < 20; i++) line(21 + i * 3, -48, 41 + i * 3, -27, '#96897377', 1.25)
    path('M12 0V-19H24V0 M50 -9V-19H62V-9 M72 0V-19H83V0 M89 -9V-18H96V-9', '#324743')
    line(56, -18, 56, -9, '#f4ba72', 1.5)
    line(15, -50, 82, -50, '#e09b57', 1.7)
    c.restore()
  }
  for (const [x, y, s] of [
    [115, 348, 1],
    [202, 341, 1.2],
    [414, 351, 0.93],
    [265, 355, 1.12],
    [381, 355, 0.68],
    [1233, 353, 0.66],
    [1324, 350, 1.1],
    [1405, 357, 0.95],
  ]) {
    house(x, y, s, !early && (x === 265 || x === 1324))
  }
  if (!early) {
    for (const x of [90, 340, 527, 1430]) {
      line(x, 355, x, 257, '#274546', 4)
      line(x - 10, 264, x + 10, 264, '#274546', 3)
    }
    path(
      'M0 276 Q60 272 90 264 Q215 298 340 264 Q433 288 527 264 Q962 346 1430 264 Q1530 292 1600 271',
      '',
      '#314543ad',
      1.3,
    )
  }
  for (let i = 0; i < 700; i++) oval(rand() * 1600, 351 + rand() * 8, rand() * 18, rand() * 6, '#254645')
  c.fillStyle = wash(357, 720, '#f5cf8c', '#b19d79', '#527674', '#224c52', '#0a292f')
  c.fillRect(0, 357, 1600, 365)
  // 村落的碎倒影
  for (let i = 0; i < 87; i++) {
    c.globalAlpha = 0.58 * (1 - i / 87)
    c.drawImage(c.canvas, 0, 355 - i, 1600, 1, rand() * 13 - 7, 357 + i * 0.8, 1600, 1)
  }
  c.globalAlpha = 1
  for (const [y, slant] of [
    [365, -8],
    [379, 9],
    [396, -29],
    [419, 25],
    [451, -63],
  ]) {
    const x = rand() * 400 + 590
    const d = 'M-20 ' + (y + slant) + ' Q' + x + ' ' + (y - slant * 0.5) + ' 1620 ' + (y + slant * 0.3)
    path(d, '', '#294b45', 3 + (y - 365) * 0.07)
    path(d, '', '#989346', 1.7)
  }
  for (let i = 0; i < 4900; i++) {
    const x = rand() * 1600,
      y = 358 + rand() * 360
    const width = rand() * (8 + (y - 358) * 0.23)
    const sunlight = Math.abs(x - 1000) < rand() * (110 + (y - 358) * 0.7)
    oval(x, y, width, rand() * 1.45, sunlight ? '#ffcb6d6b' : rand() > 0.6 ? '#132f3950' : '#fff2cb22')
  }
}

// 一个步态周期内脚掌落地六成时间，支撑腿的水平速度抵消身体前移。
const stride = 100
function step(phase: number) {
  const f = phase % 1
  const swing = max(0, (f - 0.6) / 0.4)
  return { dx: 30 - f * stride + stride * smooth(swing), lift: 17 * sin(Math.PI * swing) ** 2 }
}

const dark = '#0c2027'
const hide = '#203840'
const shine = '#ffbb67'
const shadow = '#102933'

function buffalo(c: Context, phase: number, t: number) {
  const { path, oval, line, wash } = brush(c)
  const a = phase * tau
  const bob = 2.5 * cos(2 * a)
  function leg(front: boolean, near: boolean) {
    const x = front ? 177 : 6
    const { dx, lift } = step(phase + (front ? 0.25 : 0) + (near ? 0 : 0.5))
    const foot = x + dx
    const knee = x + dx * 0.48 + (front ? 5 + lift * 0.56 : -16 - lift * 0.65)
    const ankle = foot - 4
    const color = near ? hide : dark
    const y = -52 - lift * 0.53
    c.save()
    c.translate(x, -122 + bob)
    const k = knee - x,
      h = ankle - x,
      v = y + 122 - bob,
      ground = 123 - lift - bob
    path(
      'M-21 -8 Q-28 14 ' +
        (k - 9) +
        ' ' +
        (v - 4) +
        ' L' +
        (h - 6) +
        ' ' +
        (ground - 8) +
        ' l-1 11 h21 l-6 -13 L' +
        (k + 9) +
        ' ' +
        v +
        ' Q26 9 23 -16Z',
      color,
    )
    line(k - 5, v, h - 3, ground - 9, dark, 6)
    line(k + 7, v - 2, h + 5, ground - 9, near ? '#a17146' : '#5c4a3d', 1.6)
    path('M' + (h - 6) + ' ' + (ground - 10) + ' q12 -3 16 2 l6 12 h-24Z', dark)
    c.restore()
  }
  leg(false, false)
  leg(true, false)
  const tail = -53 - 17 * sin(a * 0.55)
  path('M-15 ' + (-154 + bob) + ' Q-43 -147 -40 -113 T' + tail + ' -55', '', dark, 5)
  path('M' + tail + ' -62 q5 12 -15 32 q-4 -25 15 -32', dark)
  leg(false, true)
  leg(true, true)
  c.save()
  c.translate(0, bob)
  path(
    'M-28 -139Q-27 -166 -6 -175 Q13 -182 36 -175 Q93 -162 145 -179 C173 -190 195 -186 215 -166 L244 -146 L228 -100 Q210 -89 190 -89 Q169 -88 145 -96 C89 -72 47 -79 23 -99 Q-16 -80 -28 -139',
    wash(-182, -78, '#566064', '#2b424b', '#152b35', '#0d232d'),
  )
  path(
    'M-25 -151 Q-17 -185 32 -173 Q88 -159 148 -178 Q190 -192 212 -166 Q190 -184 160 -178 Q89 -155 32 -170 Q-7 -181 -25 -151',
    shine,
  )
  path(
    'M-18 -114 Q-25 -160 12 -167 Q44 -155 26 -115 Q24 -145 8 -149 Q-11 -146 -18 -114 M135 -135 Q147 -181 184 -174 Q151 -165 135 -135',
    '#75807c77',
  )
  path(
    'M111 -159 Q124 -104 77 -89 Q133 -88 150 -108 Q135 -135 155 -161 Q135 -147 134 -116 Q122 -138 111 -159',
    '#10273374',
  )
  for (let i = 0; i < 9; i++) {
    const x = 45 + i * 9
    path('M' + x + ' -155 q11 13 -4 39', '', '#101e283b', 1.6)
  }
  path('M151 -138 Q162 -82 196 -86 Q174 -90 175 -132 M207 -149 L235 -128 L221 -85 Q196 -94 207 -149', hide)
  path(
    'M157 -113 Q161 -91 178 -90 M201 -158 Q189 -127 212 -110 M207 -155 Q194 -132 215 -116',
    '',
    '#897650',
    1.6,
  )
  // 木轭与套绳
  path('M193 -180 Q214 -96 178 -89', '', '#342527', 10)
  path('M194 -180 Q214 -96 178 -89', '', '#bc854d', 3)
  line(174, -184, 216, -170, '#382629', 15)
  line(175, -188, 216, -174, '#db9451', 4)
  for (let i = 0; i < 5; i++) line(186 + 3 * i, -189 + 1.1 * i, 181 + 3 * i, -175 + 1.1 * i, '#edb862', 2)
  // 头颈随步伐下沉，听到呼唤后缓慢抬头。
  c.translate(211, -143)
  c.rotate(0.05 + 0.071 * sin(a + 0.4) - 0.19 * smooth((t - 6.1) / 1.2))
  path('M38 14 Q65 4 67 -31 Q54 -6 29 -6Z', '#243238', shine, 1.6)
  path(
    'M-9 -16 Q12 -31 36 -18 Q55 -9 58 21 L77 50 Q87 69 64 77 L35 68 Q24 47 3 41 Q-12 32 -13 1',
    wash(-26, 76, '#495057', '#1a303a', '#0e222a'),
  )
  path('M29 -20 Q51 -15 58 20 L78 50 Q55 30 49 10 Q45 -9 29 -20', shine)
  path('M41 18 Q54 13 57 28 Q52 23 43 26 M29 23 Q28 44 54 52 Q32 41 29 23', '#a47b53')
  oval(44, 26, 6, 4, '#060e12', 0.25)
  oval(45, 25, 1.6, 1.4, '#fff8b7')
  path('M46 58 Q71 39 81 55 Q88 72 68 77 L50 72Z', '#495056')
  oval(72, 58, 5, 3, dark, -0.4)
  path('M46 67 Q59 74 74 68', '', dark, 2)
  path('M37 55 Q48 42 67 40 M13 2 L39 54', '', '#d79252', 3.6)
  oval(39, 54, 4, 4, '#f3bc69')
  c.save()
  c.rotate(0.18 * sin(t * 3) + 0.31 * sin(t * 8) * smooth(t - 6))
  path('M14 4 Q-11 39 -38 13 Q-14 4 14 4', '#0c2025')
  path('M0 10 Q-10 21 -28 14Z', '#9b6343')
  c.restore()
  path(
    'M20 5 C-5 8 -51 -6 -58 -54 C-37 -21 -4 -22 22 -16 Q32 -7 20 5',
    wash(-46, 5, '#fff0bc', '#c59561', '#705549', '#3b3534'),
    dark,
    1.6,
  )
  path('M-54 -47 Q-30 -15 22 -15 Q-25 -12 -54 -47', '#ffdb8b')
  for (let i = 0; i < 8; i++)
    path('M' + (-27 + 6 * i) + ' ' + (-23 + 1.3 * i) + ' q-5 5 -3 ' + (6 + i * 1.5), '', '#493c33aa', 1)
  c.restore()
}

function farmer(c: Context, phase: number, t: number) {
  const { path, oval, line, wash } = brush(c)
  const a = phase * tau
  const bob = 3 * sin(a * 2)
  const call =
    smooth((t - 4.76) / 0.66) *
    (1 - smooth((t - 10.7) / 0.87) + smooth((t - 13.05) / 0.62) - smooth((t - 16.76) / 0.94))
  const voice = call * (0.5 - 0.5 * cos((tau * (t - 0.03 - 0.72 * beat)) / beat))
  const skin = '#ad5b36'
  const rim = '#ffc16c'
  const cloth = '#234653'
  const hip = -107 + bob
  function leg(near: boolean) {
    const { dx, lift } = step(phase + (near ? 0 : 0.5))
    const y = -5 - lift
    const thigh = 54,
      shin = 53
    const dist = Math.hypot(dx, y - hip)
    const bend = sqrt(max(0, thigh ** 2 - ((thigh ** 2 - shin ** 2 + dist ** 2) / (2 * dist)) ** 2))
    const kneeX = -230 + dx / 2 + ((y - hip) * bend) / dist
    const kneeY = (hip + y) / 2 - (dx * bend) / dist
    const heel = -230 + dx
    line(kneeX, kneeY, heel, y, near ? '#87442f' : '#542f29', 14)
    line(heel, y, heel + 15, y + 5, near ? '#87442f' : '#542f29', 10)
    line(kneeX + 6, kneeY, heel + 6, y, rim, 1.7)
    line(-230, hip, kneeX, kneeY, near ? '#183443' : dark, 33)
    line(kneeX, kneeY, kneeX * 0.66 + heel * 0.34, kneeY * 0.66 + y * 0.34, near ? '#193540' : dark, 26)
    c.save()
    c.translate(kneeX * 0.69 + heel * 0.31, kneeY * 0.69 + y * 0.31)
    c.rotate(Math.atan2(kneeX - heel, y - kneeY))
    path('M-15 -9L14 -11L16 1L-14 4Z', near ? '#42606a' : '#203d47')
    line(-13, -1, 14, -4, '#8a9180', 1)
    c.restore()
  }
  leg(false)
  leg(true)

  // 犁铧、曲辕与牵引绳在同一坐标系内。
  path('M-160 -117 Q-92 -88 -96 -20 L-75 2 L-115 2 Q-97 -73 -165 -104Z', '#5e392b', dark, 2)
  path('M-159 -115 Q-101 -90 -98 -35 M-139 -90 Q-114 -61 -113 -42', '', shine, 2)
  path('M-114 -15 L-75 -8 L-49 4 H-135Z', dark)
  path('M-105 -41 Q-71 -88 -18 -91 L-15 -83 Q-59 -79 -94 -33Z', '#62402c', dark, 2)
  path('M-102 -43 Q-70 -86 -19 -90', '', rim, 2)
  line(-24, -87, 184, -181 + 2.5 * cos(a * 2), '#432f25', 6)
  line(-24, -89, 184, -183 + 2.5 * cos(a * 2), '#e8aa5b', 2.4)
  for (let i = 0; i < 4; i++) line(-29 + 3 * i, -93 - i, -26 + 3 * i, -83 - i, '#e4b571', 2)
  const grip = -109
  path('M-144 -110 Q-60 ' + (-104 + 6 * sin(a)) + ' 178 ' + (-176 + 2 * cos(a * 2)), '', '#472e27', 2)
  c.save()
  c.translate(0, bob)
  const handY = grip - bob
  // 远侧手始终握住犁柄
  line(-195, -169, -177, -125, shadow, 23)
  line(-177, -125, -149, handY, '#743827', 15)
  oval(-149, handY, 10, 8, skin, 0.4)
  for (let i = 0; i < 4; i++) line(-153 + i * 4, handY - 3, -155 + i * 4, handY + 3, rim, 1.7)
  path(
    'M-250 -97 Q-254 -129 -232 -163 Q-214 -183 -193 -182 L-181 -169 Q-181 -147 -202 -113 L-194 -85 Q-214 -81 -262 -94Z',
    wash(-181, -84, '#416472', '#1c4050', '#0e2632'),
    dark,
    1.7,
  )
  path(
    'M-249 -114 Q-240 -148 -220 -156 L-236 -121 L-216 -134 L-238 -110 L-252 -99 M-197 -156 L-200 -119 L-210 -113Z',
    '#112c3a',
  )
  path('M-232 -160 Q-213 -185 -190 -179 Q-215 -175 -232 -160 M-249 -125 Q-239 -153 -232 -155Z', '#deb171')
  path('M-250 -108 Q-220 -110 -201 -116 L-201 -108 Q-232 -101 -252 -102Z', '#624434')
  path('M-249 -106 L-204 -115', '', '#b18655', 1.4)
  path('M-249 -127 L-236 -131 L-239 -116 L-252 -113Z', '#486070')
  c.setLineDash([2, 2])
  path('M-248 -126 L-237 -130 L-240 -117 L-251 -114Z', '', '#d3bd8b', 0.8)
  c.setLineDash([])

  // 侧脸、白发、领口的旧汗巾
  c.save()
  c.translate(-198, -181)
  c.rotate(0.2 - 0.34 * call + 0.039 * sin(a) - voice * 0.045)
  path(
    'M-7 -2 L1 -21 Q-3 -42 19 -47 Q42 -50 42 -26 L48 -16 L42 -14 L41 -7 Q39 1 32 2 L18 0 L12 10Z',
    skin,
    dark,
    1.4,
  )
  path('M19 -43 Q41 -47 41 -24 L46 -17 L39 -16 L38 -5 L29 -2 L24 -13 L23 -26Z', '#df8950')
  path('M34 -41 L42 -34 L42 -25 L48 -16 L43 -16 L37 -31Z', rim)
  path(
    'M-4 -10 Q-14 -11 -13 -23 L-18 -21 L-12 -33 L-18 -33 Q-10 -47 0 -49 L-5 -53 L7 -54 Q20 -64 37 -52 Q49 -48 48 -39 L44 -40 L42 -34 L32 -38 L33 -33 L25 -34 L17 -21 L12 -24 L8 -11Z',
    '#f9e8c4',
  )
  path('M-14 -33 Q-5 -33 5 -40 L-3 -28 Q9 -29 21 -39 L16 -23 L10 -21 L5 -11 L-5 -10Z', '#a9b7a8')
  path('M-9 -42 Q12 -57 30 -51 M-13 -29 Q0 -36 4 -40 M2 -23 Q10 -27 13 -33', '', '#fff4d5', 2)
  oval(13, -19, 5.6, 7, '#c46b40', -0.3)
  path(
    'M11 -17 Q11 -24 15 -20 M27 -32 L37 -31 M30 -29 L37 -28 M22 -15 L28 -13 M24 -11 L28 -10 M32 -15 L28 -7',
    '',
    '#743d33',
    1.15,
  )
  path('M27 -23 L33 -25 L39 -24', '', '#fff0bf', 2.5)
  line(31, -20, 38, -21, dark, 1.7)
  oval(36, -20, 1.55, 1.8, dark)
  oval(38, -7, 4.8, 1 + voice * 3.8, '#472429', 0.12)
  path('M33 -5 L37 -2 L41 -4 Q40 3 35 5 L35 3 L29 4 L26 -3Z', '#d9d0ae')
  path('M33 -12 Q39 -15 45 -10 L43 -8 L34 -10Z', '#efe2bc')
  c.restore()
  path('M-217 -180 L-202 -188 Q-191 -177 -180 -176 L-188 -159 L-183 -138 L-194 -141 L-200 -168Z', '#c6bc9a')
  path('M-216 -181 L-202 -186 L-189 -176 L-199 -178Z', '#fff1c3')
  // 近侧手由扶犁改为拢至嘴边，用两段等长手臂求肘部位置。
  const hx = -137 - 16 * call,
    hy = handY + (-180 - handY) * call
  const sx = -210,
    sy = -163
  const dist = Math.hypot(hx - sx, hy - sy)
  const offset = sqrt(max(0, 48 ** 2 - dist ** 2 / 4))
  const ex = (sx + hx) / 2 - ((hy - sy) * offset) / dist
  const ey = (sy + hy) / 2 + ((hx - sx) * offset) / dist
  line(ex, ey, hx, hy, skin, 15)
  line(ex + 4, ey, hx + 3, hy, rim, 2.4)
  line(sx, sy, ex, ey, cloth, 26)
  line(sx - 3, sy + 6, ex - 3, ey, shadow, 11)
  c.save()
  c.translate(ex, ey)
  c.rotate(Math.atan2(sx - ex, ey - sy))
  path('M-15 -16 L14 -12 L15 0 L-14 -3Z', '#668188')
  line(-14, -10, 14, -6, '#aeb49b', 1.6)
  c.restore()
  c.save()
  c.translate(hx, hy)
  c.rotate(-1.63 * call)
  oval(0, 0, 9, 7, skin)
  for (let i = 0; i < 4; i++) line(3, -5 + i * 3, 10 + call * 4, -3 + i * 3, '#e38a4a', 2.9)
  line(1, -6, 10, -4, rim, 2)
  c.restore()
  c.restore()
}

function ripples(c: Context, t: number, phase: number) {
  const { path, oval, line } = brush(c)
  for (const [x, offset] of [
    [-230, 0.125],
    [-230, 0.625],
    [6, 0],
    [6, 0.5],
    [177, 0.25],
    [177, 0.75],
  ]) {
    const f = (phase + offset) % 1
    const foot = x + 30 - stride * f
    const size = 9 + f * 52
    c.globalAlpha = (1 - f) * 0.83
    oval(foot, 1, size, size * 0.11, '#2537338c')
    path('M' + (foot - size) + ' 0 q' + size + ' ' + size * 0.28 + ' ' + size * 2 + ' 0', '', '#ffdb8b', 1.3)
    const jump = f < 0.5 ? f / 0.18 : (f - 0.6) / 0.16
    if (jump >= 0 && jump < 1) {
      c.globalAlpha = 1 - jump
      for (let i = 0; i < 15; i++) {
        const dx = sin(i * 54) * (6 + 24 * jump)
        const y = -(12 + 9 * sin(i * 33)) * 4 * jump * (1 - jump)
        oval(foot + dx, y, 1 + cos(i) * 0.5, 2, i % 2 ? '#ffd993' : '#deac68', dx * 0.026)
      }
    }
  }
  c.globalAlpha = 1
  for (let i = 0; i < 21; i++) {
    const f = (t * 1.6 + i / 21) % 1
    const x = -81 - 106 * f,
      y = sin(i * 57) * f * 14
    line(x, y, x - 9, y - 0.7, i % 2 ? '#452f26ac' : '#dab071ab', 2.2)
  }
}

// 同一组关节绘制实体和倒影，逐行折射水下部分。
function team(c: Context, t: number, center: number, water: number, scale: number) {
  const phase = Math.max(0, t - 0.03) / (beat * 2)
  function drawPair(ctx: Context) {
    buffalo(ctx, phase, t)
    farmer(ctx, phase + 0.125, t)
  }
  c.save()
  c.translate(center, water)
  c.scale(scale, scale)
  const { oval } = brush(c)
  oval(8, 1, 309, 10, '#101d24aa')
  const b = reflection.getContext('2d')!
  b.clearRect(0, 0, 660, 252)
  b.save()
  b.translate(331, 249)
  drawPair(b)
  b.restore()
  c.globalAlpha = 0.43
  for (let i = 0; i < 247; i += 3) {
    const shift = (sin(i * 38 + t * 4) + cos(i * 0.37 + t * 3)) * (1 + i * 0.08)
    c.drawImage(reflection, 0, 249 - i - 3, 660, 3, shift - 331, i * 0.72, 660, 2.36)
  }
  c.globalAlpha = 1
  drawPair(c)
  ripples(c, t, phase)
  c.restore()
}

function foreground(c: Context, t: number, close: boolean) {
  const { path, line, oval } = brush(c)
  const rand = randomSequence(435)
  for (let i = 0; i < 110; i++) {
    const right = i % 2 === 0
    const x = (right ? 1280 : 0) + (right ? -1 : 1) * (rand() * 310 - 72 - 17 * (close ? t - cut : t))
    const height = (45 + rand() ** 2 * 315) * (1 - Math.abs(x - (right ? 1280 : 0)) / 363) * (close ? 0.56 : 1)
    const dx = height * ((rand() - 0.5) * 0.84 + 0.13 * sin(i + t * 1.7))
    const color = i % 4 === 0 ? '#22403d' : i % 3 ? '#09232b' : '#132f31'
    path(
      'M' +
        x +
        ' 726 q' +
        dx * 0.14 +
        ' ' +
        -height * 0.65 +
        ' ' +
        dx +
        ' ' +
        -height +
        ' q' +
        -dx * 0.8 +
        ' ' +
        height * 0.39 +
        ' ' +
        (7 - dx) +
        ' ' +
        height,
      color,
    )
    if (i % 3 === 1 && height > 96) {
      const angle = Math.atan2(dx * 1.7, height)
      line(x + dx, 726 - height, x + dx + sin(angle) * 40, 726 - height - cos(angle) * 40, color, 2)
      for (let k = 0; k < 26; k++) {
        const xx = x + dx + sin(angle) * k * 1.7,
          yy = 726 - height - cos(angle) * k * 1.7
        oval(xx + rand() * 6 - 3, yy, 2, rand() * 10 + 3, k % 4 ? '#785936' : '#e69f54', angle + 0.2)
      }
    }
  }
}

function opening(c: Context, t: number) {
  const { line, path, oval, wash } = brush(c)
  const close = t >= cut
  const local = close ? t - cut : t
  const zoom = close ? 1.69 + local * 0.038 : 0.94 + local * 0.04
  const x = close ? 584 + local * 9 : 532 + t * 29
  const y = close ? 568 + local * 4 : 517 + local * 5
  const skyScale = close ? 1.26 + local * 0.012 : 1 + local * 0.012
  const sun = close ? 1110 - local * 14 : 900 - local * 14
  const horizon = close ? 432 : 357
  c.drawImage(hills, sun - 1000 * skyScale, horizon - 357 * skyScale, 1600 * skyScale, 720 * skyScale)
  const rand = randomSequence(152)
  for (let i = 0; i < 520; i++) {
    const row = rand() * (720 - horizon)
    const xx = (i % 3 ? sun + (rand() - 0.5) * (140 + row * 1.5) : rand() * 1280) + sin(t * 2 + i) * 5
    const size = (4 + rand() * 23) * (0.6 + 0.43 * sin(t * 3 + i))
    line(xx, horizon + row, xx + size, horizon + row, '#ffebaa85', 0.45 + rand() * 1.7)
  }
  if (!close) {
    for (let i = 0; i < 5; i++) {
      c.save()
      c.translate(380 + i * 45 + t * 75, 141 + sin(i * 21) * 23 - 11 * t + sin(i + t * 2) * 6)
      c.scale(0.7 + 0.4 * cos(i), 0.8)
      const flap = sin(t * 7 + i * 1.4) * 12
      path(
        'M-19 ' +
          flap +
          ' Q-8 ' +
          (flap - 5) +
          ' 0 0 Q7 ' +
          (flap - 4) +
          ' 17 ' +
          flap +
          ' Q5 ' +
          flap +
          ' 0 3 Q-7 ' +
          flap +
          ' -19 ' +
          flap,
        '#2c3e3c',
      )
      c.restore()
    }
  }
  team(c, t, x, y, zoom)
  for (let i = 0; i < 155; i++) {
    const drift = ((stride / (2 * beat)) * zoom - (close ? 9 : 29)) * local
    const xx = ((rand() * 1360 + 1360 - drift) % 1360) - 40,
      yy = y + rand() * 113
    line(xx, yy, xx + rand() * 43, yy, '#e3c18665', 1.25)
  }
  c.fillStyle = wash(516, 720, '#061b2700', '#061b275d', '#041822dd')
  c.fillRect(0, 516, 1280, 204)
  foreground(c, t, close)
  for (let i = 0; i < 59; i++) {
    oval((rand() * 1280 + 18 * t) % 1280, rand() * 640 + 7 * sin(i + t * 2), 0.6 + rand(), 1, '#ffecac99')
  }
  if (close) {
    c.textAlign = 'center'
    c.font = 'bold 46px KaiTi, serif'
    names.forEach((name, i) => {
      const age = t - (0.03 + (7 + i) * beat)
      const appear = smooth(age / 0.26)
      c.globalAlpha = appear * (1 - 0.32 * smooth((age - 0.57) / 1.47)) * (1 - smooth((t - 10.14) / 0.51))
      const top = 100 + sin(i * 1.76) * 10 - appear * 12 - 4 * age
      for (let j = 0; j < 2; j++) {
        c.fillStyle = '#583729'
        c.fillText(name[j], 394 + i * 103, top + j * 50)
      }
    })
    c.globalAlpha = 1
  }
}

const hills = sheet(1600, 720, landscape)
const village = sheet(1600, 720, (c) => landscape(c, true))
const grain = sheet(1280, 720, paper)
const reflection = document.createElement('canvas')
reflection.width = 660
reflection.height = 252
export default makeScene2D(function* (view) {
  const time = createSignal(0)
  class Paddy extends Node {
    protected override draw(c: Context) {
      c.scale(view.width() / 1280, view.height() / 720)
      c.translate(-640, -360)
      frame(c, time())
    }
  }
  view.add(new Paddy({}))
  yield* time(duration, duration, linear)
})

// 两张侧脸在落日两侧相对，角与白发都沿用远景的造型。
function namesakes(c: Context, t: number) {
  const { oval, wash } = brush(c)
  const u = t - sameName
  const scale = 1.7 + u * 0.025
  c.drawImage(hills, 640 - 1000 * scale, 286 - 182 * scale, 1600 * scale, 720 * scale)
  c.fillStyle = wash(120, 720, '#ffcd8400', '#ffcd8459', '#bd7544')
  c.fillRect(0, 0, 1280, 720)
  const phase = (t - 0.03) / (beat * 2)
  c.save()
  c.translate(278 + u * 13, 312)
  c.scale(5.1 + u * 0.22, 5.1 + u * 0.22)
  c.translate(180, 201)
  farmer(c, phase + 0.125, t)
  c.restore()
  c.save()
  c.translate(1038 - 17 * u, 349)
  c.scale(-3.55 - u * 0.13, 3.55 + u * 0.13)
  c.translate(-243, 126)
  buffalo(c, phase, t)
  c.restore()
  c.textAlign = 'center'
  c.fillStyle = '#652e21'
  c.font = 'bold 95px KaiTi,serif'
  for (let i = 0; i < 2; i++) {
    const f = smooth((u - 0.2 - i * 0.38) / 0.43)
    c.globalAlpha = f
    c.fillText(names[0][i], 640, 281 + i * 94 - 10 * f)
  }
  c.globalAlpha = smooth((u - 1.48) / 0.32)
  oval(708, 352, 8, 8, '#b63f28')
  c.globalAlpha = 1
}

function lantern(c: Context, x: number, y: number, size: number, t: number) {
  const { line, path, oval, wash } = brush(c)
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  c.rotate(0.07 * sin(t * 2.7 + x))
  line(0, -122, 0, -56, '#36201c', 3)
  line(0, 45, 0, 104, '#942e20', 4)
  for (let j = -4; j <= 4; j++) line(j * 0.45, 85, j * 1.4 + 5 * sin(t * 4), 120, '#b64221', 2)
  oval(0, 74, 6, 8, '#efb352')
  oval(0, 0, 50, 59, wash(-55, 55, '#79211b', '#f46122', '#ae271b'))
  for (let i = -2; i <= 2; i++)
    path('M' + i * 11 + ' -53 Q' + i * 33 + ' 0 ' + i * 11 + ' 53', '', '#782a1bb3', 2)
  for (const yy of [-57, 57]) {
    line(-21, yy, 21, yy, '#42241e', 9)
    line(-23, yy + 3, 23, yy + 3, '#d79441', 3)
  }
  c.restore()
}

// 以身高、发式和衣领区分五个亲人。第 0 号是回忆中的年轻人。
function portrait(c: Context, id: number, t: number, mood = 'happy', fabric = '', age = 0) {
  const { oval, line, path, wash } = brush(c)
  const lady = id === 1 || id === 2
  const child = id === 3 || id === 5
  const colors = ['#ccd0c3', '#53616b', '#b65439', '#586f75', '#34474b', '#ac753d']
  const cloth = fabric || colors[id]
  const hair = age === 2 ? '#ece1bf' : age === 1 ? '#585554' : '#222327'
  const skin = id === 4 ? '#ac5835' : '#dc8553'
  const light = id === 4 ? '#d3834c' : '#ffc688'
  const breadth = id === 4 ? 1.16 : lady ? 0.91 : 1
  c.save()
  c.scale(breadth, 1)
  path(
    'M-87 178 L-77 92 Q-76 66 -55 57 L-18 44 L18 44 L55 57 Q76 66 77 92 L87 178Z',
    wash(48, 178, cloth, fabric || (id === 0 ? '#929e9a' : '#172e34')),
    dark,
    2,
  )
  path('M-64 84 Q-42 120 -49 175 L-70 175 M55 78 L68 177 L43 177Z', '#0b213037')
  line(-74, 82, -66, 160, '#fff1be47', 1.5)
  path('M-17 23L-18 49L-1 69L18 46L15 21Z', skin)
  if (id === 4) {
    path('M-24 43 L-10 83 L2 66 L19 83 L28 45 L1 63Z', '#c4ad80')
    path('M-41 53L-31 47 L-19 52 L-27 139 L-46 135Z', '#cbb58e')
    line(-39, 120, -26, 122, '#80634d', 2)
  } else {
    path('M-22 44L0 61 L21 43 L25 55 L-1 75 L-25 55Z', id === 0 ? '#ece2c6' : '#d8b589')
    path('M-26 55 L14 86 L14 174', '', id === 0 ? '#6c6453' : '#102833', 2)
    for (let j = 0; j < 3; j++) {
      line(7, 88 + j * 30, 21, 88 + j * 30, '#e5c088', 3)
      oval(13, 88 + j * 30, 2, 2, '#5a3829')
    }
    if (id === 2) {
      for (let j = 0; j < 18; j++) {
        const x = 28 + (j % 3) * 14,
          y = 81 + Math.floor(j / 3) * 16
        oval(x, y, 1.9, 1.9, '#ffd69279')
        oval(x + 3, y - 3, 1.8, 1.8, '#ffd69279')
      }
    }
  }
  c.restore()
  c.save()
  c.translate(0, sin(t * 2.7 + id) * 2)
  c.rotate((id === 1 ? -0.12 : id === 2 ? 0.12 : 0.04) + 0.025 * sin(t * 2 + id))
  if (id === 1) oval(-33, -32, 20, 21, hair)
  if (id === 2) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 8; i++) oval(side * (38 + sin(i) * 3), 14 + i * 9, 9 - i * 0.36, 10, hair)
      oval(side * 38, 84, 10, 4, '#d14827')
    }
  }
  for (const side of [-1, 1]) oval(36 * side, 1, 8, 12, skin)
  c.scale(child ? 1.03 : 1, child ? 0.91 : 1)
  path('M-36 -18 Q-36 -56 0 -55 Q39 -53 36 -13 L32 16 Q24 41 3 44 Q-22 43 -32 15Z', skin, hair, 1.4)
  path('M-26 -27 Q-26 -46 -3 -47 Q33 -48 35 -18 L30 15 Q23 35 6 40 L-9 34 L-22 15Z', light)
  if (id === 5) {
    path('M-32 -25 Q0 -64 34 -22 Q27 -55 0 -55 Q-27 -54 -32 -25', hair)
    oval(2, -45, 17, 9, hair)
  } else if (lady) {
    path('M-36 6 Q-59 -52 -5 -62 Q46 -65 39 1 L32 -6 Q13 -16 -5 -42 Q-16 -19 -33 -16Z', hair)
    path('M-39 -24 Q-30 -52 -3 -54 Q28 -54 34 -24 Q12 -48 -5 -48Z', '#54504a')
  } else {
    path(
      'M-36 4 L-45 -29 L-39 -27 L-44 -40 L-34 -37 Q-29 -62 5 -61 L24 -66 L20 -59 Q49 -53 38 -7 L34 1 L27 -28 Q-7 -21 -18 -32 L-30 -20Z',
      hair,
    )
    path('M-31 -41 Q-13 -58 15 -54 L3 -48 L26 -48 Q5 -37 -31 -41', age === 2 ? '#fff2c7' : '#444244')
  }
  const blink = mood === 'rest' ? 0 : 1 - smooth((0.074 - Math.abs(((t + 0.42 * id) % 3.3) - 1.7)) / 0.05)
  for (const side of [-1, 1]) {
    c.save()
    c.translate(side * 16, 0)
    path('M-9 1 Q-2 -4 8 0', '', '#332628', 1.7)
    oval(1, 1, child ? 3.6 : 2.8, blink * (child ? 4.2 : 3.6), '#292124')
    line(-8, -9, 7, -10 + side * (mood === 'angry' ? -6 : mood === 'sad' ? 5 : 1.6), hair, lady ? 2.1 : 3.4)
    c.restore()
  }
  path(
    'M-1 2 L-5 14 L2 15 M-10 22 Q1 ' + (mood === 'happy' ? 28 : mood === 'sad' ? 15 : 21) + ' 12 21',
    '',
    '#94472f',
    2.1,
  )
  if (mood === 'angry') oval(1, 23, 10, 3 + 2 * sin(t * 18), '#65322a')
  if (age)
    path('M-28 4 l6 2 M27 5 l-5 2 M-13 13 l-5 10 M14 13 l5 10 M-12 -20 Q0 -18 14 -22', '', '#94472f', 1.1)
  if (id === 4) path('M-16 21 Q-1 13 15 21 L4 20 L-1 22 L-6 20Z', hair)
  c.restore()
}

function reunion(c: Context, u: number) {
  const { path, line, oval, wash } = brush(c)
  c.fillStyle = wash(0, 720, '#612d25', '#ffc67b', '#793b2a')
  c.fillRect(0, 0, 1280, 720)
  c.save()
  const scale = 0.96 + 0.028 * u
  c.translate(640, 360)
  c.scale(scale, scale)
  c.translate(-640, -360)
  c.fillStyle = '#ffd792'
  c.fillRect(86, 45, 1108, 530)
  for (let x = 100; x < 1200; x += 54) line(x, 41, x, 555, '#c67640', 3)
  for (let y = 45; y < 554; y += 54) line(89, y, 1191, y, '#b05e344d', 2)
  for (let j = 0; j < 6; j++) {
    const x = 108 + j * 213
    line(x, 43, x, 570, '#53291e', 13)
    line(x + 5, 43, x + 5, 541, '#98552f', 4)
    path('M' + x + ' 132 l38 -38 v-28 h30 l30 -30 M' + x + ' 132 l-38 -38 v-28 h-30 l-30 -30', '', '#74331f', 6)
  }
  for (const y of [41, 549]) line(10, y, 1270, y, '#42221e', 26)
  for (const x of [77, 1203]) line(x, -30, x, 750, '#492220', 69)
  lantern(c, 65, 169, 1.16, u)
  lantern(c, 1213, 169, 1.16, u)
  for (let i = 0; i < 5; i++) {
    const appear = smooth((u - 0.27 * i) / 0.49)
    const x = 215 + i * 213
    const y = [306, 319, 368, 282, 404][i]
    const size = [1.36, 1.26, 1.11, 1.5, 0.95][i]
    c.save()
    c.globalAlpha = appear
    c.fillStyle = '#6a3020'
    c.font = 'bold 38px KaiTi, serif'
    c.textAlign = 'center'
    c.fillText(names[i + 1], x, 157 - appear * 10)
    c.translate(x, y + 24 * (1 - appear))
    c.scale(size, size)
    portrait(c, i + 1, u)
    c.restore()
  }
  c.fillStyle = wash(528, 723, '#742d21', '#291921')
  c.fillRect(-60, 528, 1400, 240)
  for (let i = 0; i < 23; i++) {
    const x = i * 60
    path('M' + x + ' 555 l24 25 -24 25 -24 -25 Z', '', '#bc7643', 4)
  }
  line(0, 530, 1280, 530, '#311a19', 16)
  line(0, 524, 1280, 524, '#eda252', 3)
  c.restore()
  for (let i = 0; i < 116; i++)
    oval((i * 811 + u * 21) % 1280, (i * 197 + 720 - 34 * u) % 720, 1.8, 1.8, '#ffe4a586')
  c.fillStyle = 'rgba(30,37,41,' + 0.8 * smooth((u - 2.63) / 0.41) + ')'
  c.fillRect(0, 0, 1280, 720)
}

function distant(c: Context, t: number) {
  const u = t - silence
  const { path, line, oval, wash } = brush(c)
  const rand = randomSequence(885)
  const z = 1 - 0.45 * smooth(u / 4.5)
  c.drawImage(hills, -35, -60, 1392, 626.4)
  c.fillStyle = wash(250, 720, '#f3bb7a', '#a1866c', '#48646a', '#1e384a')
  c.fillRect(0, 250, 1280, 470)
  for (let i = 0; i < 1900; i++) {
    const y = 251 + rand() * 470
    const width = (1 + (y - 251) / 14) * rand()
    const x = rand() * 1280 + sin(t * 2 + i) * 4
    const warm = Math.abs(x - 835) < rand() * (y - 172) * 0.48
    oval(x, y, width, 0.5 + rand(), warm ? '#ffd8898a' : i % 2 ? '#fcf4df38' : '#061a3829')
  }
  path(
    'M0 273 Q321 255 901 292 T1390 296 M-80 321 Q742 340 1366 300 M-50 378 Q294 328 756 339',
    '',
    '#4a503e',
    6,
  )
  path('M-50 610 Q168 462 554 473 Q1142 480 1292 391 L1292 408 Q1041 512 551 490 Q200 489 -50 650Z', '#29393a')
  path('M-50 610 Q168 462 554 473 Q1142 480 1292 391', '', '#988858', 3)
  for (let i = 0; i < 250; i++) {
    const x = rand() * 1300,
      y = 510 + rand() * 230 + (120 * Math.max(0, 400 - x)) / 400
    const k = (y - 500) * 0.12
    for (let j = 0; j < 4; j++) line(x, y, x + cos(j * 5) * k * 0.6, y - k * rand(), '#152e32bd', 1.4)
  }
  team(c, t, 480 + u * (49 - 2.45 * u), 451 - u * 8, 0.74 * z)
  c.fillStyle = wash(0, 720, '#364f6699', '#21496165', '#081625a6')
  c.fillRect(0, 0, 1280, 720)
  foreground(c, u, false)
  for (let i = 0; i < 18; i++) oval(((i * 157 + u * 32) % 1570) - 140, 269 + sin(i) * 25, 174, 7, '#f7dcba14')
}

function burialGround(c: Context, u: number) {
  const { path, oval, line, wash } = brush(c)
  const rand = randomSequence(57)
  c.drawImage(hills, -441 - 6 * u, -86, 1850, 837)
  c.fillStyle = wash(0, 720, '#22385088', '#15334cb9', '#0a2133')
  c.fillRect(0, 0, 1280, 720)
  path('M0 345 Q210 267 470 347 Q763 420 1280 295 V720 H0Z', wash(319, 720, '#40514d', '#1b3236', '#0f1d29'))
  // 从右向左伸入的枯枝
  c.save()
  c.translate(1290 - u * 12, 538)
  function branch(len: number, depth: number, angle: number) {
    c.save()
    c.rotate(angle)
    const w = depth ** 2 * 0.89
    path(
      'M' +
        -w +
        ' 0 Q' +
        -w * 0.34 +
        ' ' +
        -len * 0.6 +
        ' ' +
        -w * 0.63 +
        ' ' +
        -len +
        ' h' +
        w * 1.26 +
        ' L' +
        w +
        ' 0Z',
      '#101e27',
    )
    c.translate(0, -len + 2)
    if (depth > 1) {
      branch(len * 0.77, depth - 1, -0.36 - rand() * 0.4)
      branch(len * 0.83, depth - 1, 0.12 + rand() * 0.55)
    } else {
      for (let i = 0; i < 7; i++)
        oval(
          rand() * 50 - 25,
          rand() * 30 - 24,
          rand() * 8,
          3,
          rand() > 0.45 ? '#5b4536' : '#b27036',
          rand() * 3,
        )
    }
    c.restore()
  }
  branch(173, 6, -0.19)
  c.restore()
  c.save()
  const zoom = 0.94 + u * 0.034
  c.translate(640, 434)
  c.scale(zoom, zoom)
  c.translate(-640, -434)
  for (let i = 0; i < 5; i++) {
    const x = 207 + i * 214
    const y = [464, 434, 465, 440, 487][i]
    c.save()
    c.translate(x, y)
    const s = [1, 0.94, 0.83, 1, 0.67][i]
    c.scale(s, s)
    oval(0, 1, 142, 19, '#0e1f27af')
    path(
      'M-131 -8 Q-109 -17 -77 -78 Q-45 -125 11 -121 Q86 -120 102 -49 L129 -12 Q36 11 -131 -8',
      wash(-120, 0, '#91724c', '#524c3c', '#253236'),
    )
    for (let j = 0; j < 290; j++) {
      const dx = rand() * 218 - 109
      const yy = -107 + dx * dx * 0.007 + rand() * 26
      line(dx, yy, dx - 4 - rand() * 8, yy - 4 - rand() * 16, j % 3 ? '#65593b' : '#b39153', 1.6)
    }
    c.rotate(sin(i * 7) * 0.085)
    path(
      'M-29 6 L-31 -139 L-22 -154 H20 L30 -140 L28 6Z',
      wash(-156, 15, '#c3a67a', '#866346', '#483829'),
      '#362e29',
      3,
    )
    path('M-27 -137 L-19 -150 H18 M-25 -131 L-22 -15 M24 -129 L23 -41', '', '#eac78a', 2)
    for (let j = 0; j < 34; j++) {
      const dx = rand() * 50 - 25,
        yy = -140 + rand() * 113
      line(dx, yy, dx + 1, yy + rand() * 40, '#53342052', 1.1)
    }
    c.textAlign = 'center'
    c.fillStyle = '#312121'
    c.font = 'bold 35px KaiTi,serif'
    c.fillText(names[i + 1][0], 0, -90)
    c.fillText(names[i + 1][1], 0, -47)
    c.restore()
  }
  c.restore()
  for (let j = 0; j < 670; j++) {
    const x = rand() * 1280,
      y = 481 + rand() * 230,
      h = rand() * (y - 405) * 0.47
    const d = sin(j + u * 2) * 7 + h * 0.44
    line(x, y, x - d, y - h, j % 6 ? '#0e2329' : '#77603c', 1.9)
    if (j % 29 === 0) oval(x - d, y - h, 3, 11, '#b47c41', -0.55)
  }
  for (let i = 0; i < 51; i++) {
    const age = u + rand() * 13
    const x = 1350 - ((age * 125 + i * 441) % 1460) + 23 * sin(age * 4)
    const y = ((age * 88 + i * 45) % 795) - 45
    oval(x, y, 4 + rand() * 9, 1 + 3 * Math.abs(cos(age * 5)), i % 2 ? '#bf7234' : '#dda74e', age * 3 + i)
  }
}

function estate(c: Context, u: number) {
  const { line, path, oval, wash } = brush(c)
  const rand = randomSequence(209)
  c.drawImage(village, -34, -60, 1392, 626.4)
  c.fillStyle = wash(252, 720, '#c3aa48', '#8c9b40', '#ba832e')
  c.fillRect(0, 252, 1280, 468)
  for (let i = 0; i < 2400; i++) {
    const x = rand() * 1280,
      y = 257 + rand() * 278
    line(x, y, x + rand() * 20, y - 1, i % 3 ? '#f9dd6875' : '#4063387b', 1.8)
  }
  for (let i = 0; i < 7; i++) {
    const y = 260 + i * i * 5
    line(0, y, 1280, y - 4, '#535f2b', 3 + i * 0.9)
    line(148 + i * 191, y, 168 + i * 205, y + 10 * i + 5, '#5b622c', 5)
  }
  path('M-10 492 Q297 480 601 420 L760 451 L1245 720 H0Z', wash(430, 720, '#e0bc86', '#805734'))
  for (let j = 0; j < 420; j++) {
    const x = rand() * 750,
      y = 499 + rand() * 183
    oval(x, y, rand() * 23, rand() * 3, '#79583743')
  }
  // 粉墙黛瓦、挑檐和两扇向内打开的黑漆大门
  c.save()
  c.translate(-24 * u, 0)
  c.fillStyle = '#f1deaa'
  c.fillRect(0, 204, 794, 247)
  for (let i = 0; i < 5; i++) {
    const y = 415 + i * 10
    line(0, y, 798, y, '#73756a', 9)
    for (let j = 0; j < 18; j++) line(j * 50 + (i % 2) * 25, y - 5, j * 50 + (i % 2) * 25, y + 5, '#3b4841', 1)
  }
  path('M0 175 L746 175 L829 215 L0 215Z', '#21383a')
  for (let j = 0; j < 60; j++) line(j * 13, 176, j * 13 + 28, 207, '#536565', 5)
  c.fillStyle = '#d8be88'
  c.fillRect(97, 94, 603, 359)
  path('M135 449 V141 H647 V449Z', '#543126')
  path('M175 449 V179 H610 V449Z', wash(175, 445, '#311f1c', '#965b37', '#e5a551'))
  for (let i = 0; i < 6; i++) {
    const x = 221 + i * 67
    line(x, 202, x, 355, '#f4bf70', 48)
    for (let j = 0; j < 4; j++) line(x - 21 + j * 14, 202, x - 21 + j * 14, 353, '#72422a', 5)
  }
  for (const side of [-1, 1]) {
    c.save()
    c.translate(side < 0 ? 169 : 615, 0)
    c.scale(-side, 1)
    const width = 136 - 60 * smooth(u / 2.9)
    c.scale(width / 136, 1)
    path('M0 174 L136 193 V415 L0 452Z', '#251e21', '#6a4428', 7)
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 6; j++) oval(18 + i * 31, 209 + j * 37, 4, 4, '#d19749')
    }
    oval(85, 304, 18, 19, '#a46a33')
    oval(85, 326, 14, 16, '#f4b352')
    oval(85, 326, 9, 11, '#302222')
    c.restore()
  }
  for (let j = 0; j < 3; j++) {
    const y = 452 + j * 15
    line(124 - j * 19, y, 657 + j * 19, y, '#53605a', 16)
    line(123 - j * 19, y - 6, 658 + j * 19, y - 6, '#c3b186', 5)
  }
  path('M48 30 Q104 64 193 60 H603 Q687 66 752 25 L698 121 L80 121Z', '#163139')
  for (let j = 0; j < 50; j++) {
    const x = 67 + j * 13
    const yy = 63 - 32 * Math.pow((x - 390) / 330, 6)
    line(x, yy, x + 10, 116, j % 2 ? '#435254' : '#66706a', 6)
  }
  path('M43 31 Q112 65 197 61 H596 Q699 63 751 25 M65 122 H723', '', '#1b272a', 10)
  for (let j = 0; j < 45; j++) oval(84 + j * 14, 120, 6, 5, '#8b815d')
  c.fillStyle = '#311f1b'
  c.fillRect(297, 113, 190, 73)
  c.strokeStyle = '#e1ac5c'
  c.lineWidth = 3
  c.strokeRect(303, 119, 178, 61)
  c.font = 'bold 45px KaiTi,serif'
  c.textAlign = 'center'
  c.fillStyle = '#ebbd6c'
  c.fillText('徐 府', 392, 163)
  lantern(c, 153, 222, 0.87, u)
  lantern(c, 667, 222, 0.87, u)
  c.restore()
  // 浅色长衫的年轻少爷，衣摆在风里摆动。
  c.save()
  c.translate(547 - 24 * u, 211)
  const size = 1.03
  c.scale(size, size)
  oval(-38, 366, 117, 13, '#52332677')
  for (const x of [-34, 34]) {
    line(x, 265, x, 356, '#243436', 29)
    oval(x + 7, 361, 26, 9, '#151f23')
    line(x - 14, 369, x + 28, 369, '#c1ab79', 3)
  }
  const wind = sin(u * 3) * 7
  path(
    'M-71 135 H70 L' + (87 + wind) + ' 330 Q13 345 ' + (-90 + wind) + ' 330Z',
    wash(135, 348, '#a6b1a9', '#d9d8be', '#939c91'),
    dark,
    2,
  )
  path('M-58 178 L-19 171 L-48 323 L-23 218 L-37 331 L-75 329Z', '#55676a52')
  line(14, 175, 14 + wind, 334, '#776e59', 1.5)
  portrait(c, 0, u)
  // 双手在身前相叠，两袖随呼吸略微起伏。
  c.translate(0, sin(2.7 * u) * 1.9)
  for (const side of [-1, 1]) {
    c.save()
    c.scale(side, 1)
    path(
      'M56 62 Q79 66 86 121 L94 173 Q94 195 72 201 L25 186 L30 150 L51 151 L44 95',
      wash(65, 204, '#c6cdc0', '#aeb7ae', '#7e928d'),
      dark,
      1.6,
    )
    path('M51 104 L72 149 L85 142 L76 155 L47 156Z', '#546c6b6b')
    path('M86 152 L29 135 L18 181 L77 200 Q96 198 94 172', wash(141, 202, '#cbd3c3', '#9caba1'), dark, 1.8)
    path('M29 134 L42 139 L29 185 L16 182Z', '#e1e3d1', '#50645d', 1.5)
    c.restore()
  }
  path('M-26 148 L6 148 L25 154 L20 174 L-24 170Z', '#ae5939', dark, 1.3)
  path('M23 146 L4 141 Q-4 140 -15 148 L-21 159 Q-24 165 -17 166 L4 162 L19 169Z', '#e9a161', '#85442b', 1.2)
  for (let j = 0; j < 3; j++) line(-15 + 5 * j, 163, -10 + 5 * j, 153, '#af6242', 1.2)
  c.restore()
  for (let i = 0; i < 615; i++) {
    const x = rand() * 780 + 769 - u * 36,
      y = 550 + rand() * 240
    const h = rand() * 160,
      dx = sin(x + u * 3) * 11 - 34
    line(x, y, x + dx, y - h, '#84632a', 2)
    oval(x + dx, y - h, 3, 14, i % 2 ? '#edd360' : '#c89731', -0.49)
  }
}

function frame(c: Context, t: number) {
  c.save()
  if (t < sameName) opening(c, t)
  else if (t < memory) namesakes(c, t)
  else if (t < silence) reunion(c, t - memory)
  else if (t < graves) distant(c, t)
  else if (t < past) burialGround(c, t - graves)
  else if (t < story) estate(c, t - past)
  else sequence(c, t)
  c.restore()
  if (t >= sameName) {
    c.fillStyle = brush(c).wash(500, 720, '#0b182000', '#0a151bb0', '#091518ec')
    c.fillRect(0, 500, 1280, 220)
  }
  const flash = 1 - smooth(Math.abs(t - past) / 0.37)
  c.fillStyle = 'rgba(255,224,154,' + flash * 0.94 + ')'
  c.fillRect(0, 0, 1280, 720)
  c.globalCompositeOperation = 'overlay'
  c.drawImage(grain, 0, 0)
  c.globalCompositeOperation = 'source-over'
}

// 后续分镜共用的舞台与骨架。头部为局部原点，手腕目标跟随躯干。
type Point = [number, number]
type Costume =
  | 'young'
  | 'father'
  | 'mother'
  | 'wife'
  | 'daughter'
  | 'boy'
  | 'worker'
  | 'grandson'
  | 'dealer'
  | 'peasant'
  | 'middle'
  | 'old'
  | 'guard'
  | 'army'
  | 'doctor'
  | 'patient'
  | 'butcher'
type Pose = {
  mood?: string
  left?: Point
  right?: Point
  walk?: number
  tilt?: number
  bend?: number
  robe?: boolean
  pregnant?: boolean
  wedding?: boolean
  fever?: boolean
  coat?: string
  hat?: boolean
}
const wardrobe: Record<Costume, [number, string, number]> = {
  young: [0, '#dbd6c0', 0],
  father: [0, '#633329', 1],
  mother: [1, '#5a4c43', 2],
  wife: [1, '#466071', 0],
  daughter: [2, '#b34e36', 0],
  boy: [3, '#4e6c7b', 0],
  worker: [4, '#344d51', 0],
  grandson: [5, '#b57736', 0],
  dealer: [4, '#702927', 0],
  peasant: [0, '#796048', 0],
  middle: [0, '#405966', 1],
  old: [0, '#294b5a', 2],
  guard: [4, '#71664a', 0],
  army: [0, '#657460', 0],
  doctor: [0, '#e4e3d2', 0],
  patient: [1, '#917a82', 0],
  butcher: [4, '#67513b', 1],
}

function place(c: Context, x: number, y: number, size: number, draw: () => void, angle = 0) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.scale(size, size)
  draw()
  c.restore()
}
function label(c: Context, text: string, x: number, y: number, size: number, color = '#442722') {
  c.save()
  c.textAlign = 'center'
  c.fillStyle = color
  c.font = 'bold ' + size + 'px KaiTi,serif'
  c.fillText(text, x, y)
  c.restore()
}
function block(c: Context, x: number, y: number, w: number, h: number, fill: Paint) {
  c.fillStyle = fill
  c.fillRect(x, y, w, h)
}
function fade(c: Context, color: string, amount: number) {
  c.save()
  c.globalAlpha *= min(1, max(0, amount))
  block(c, -70, -80, 1420, 880, color)
  c.restore()
}
function actor(c: Context, who: Costume, x: number, y: number, size: number, t: number, pose: Pose = {}) {
  const [id, fabric, age] = wardrobe[who]
  const cloth = pose.coat || (pose.wedding ? '#b5241d' : fabric)
  const { line, path, oval, wash } = brush(c)
  const phase = pose.walk ?? 0
  const bounce = pose.walk === undefined ? 0 : -4 * Math.abs(sin(phase))
  const bend = pose.bend ?? 0
  const hip = 174 + bounce
  const skin = id === 4 ? '#bd6d3f' : '#e49a63'
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  c.rotate(pose.tilt ?? 0)
  oval(0, 366, 117, 12, '#0b18273b')
  for (const side of [-1, 1]) {
    const dx = side * 30 + side * sin(phase) * 14
    const lift = pose.walk === undefined ? 0 : max(0, side * cos(phase)) * 27
    const knee = side * (34 + lift * 0.4)
    const pant = who === 'guard' || who === 'army' ? cloth : '#20313a'
    line(side * 33, hip, knee, 270 - lift * 0.56, pant, 55)
    line(knee, 268 - lift * 0.56, dx, 352 - lift, pant, 40)
    line(dx - 19, 330 - lift, dx + 18, 330 - lift, '#526061', 9)
    oval(dx + side * 8, 358 - lift, 28, 10, dark)
    line(dx + side * 8 - 24, 365 - lift, dx + side * 8 + 24, 365 - lift, '#bcad8b', 3)
  }
  if (
    pose.robe ||
    ['young', 'dealer', 'father', 'mother', 'doctor', 'wife', 'patient'].includes(who) ||
    pose.wedding
  ) {
    path('M-70 150 H70 L96 324 Q21 343 -93 326Z', wash(154, 330, cloth, cloth, '#354044'), dark, 2)
    path('M-63 194 L-34 190 L-72 317 L-52 317Z M48 207 L72 320 L53 321Z', '#152b3438')
    line(14, 163, 19, 329, '#6b5c49', 1.6)
  }
  c.translate(0, hip)
  c.rotate(bend)
  c.translate(0, -174)
  portrait(c, id, t, pose.mood ?? 'calm', cloth, age)
  if (pose.pregnant) {
    oval(21, 154, 71, 65, cloth)
    path('M56 103 Q122 165 64 202', '', '#c5946c', 3)
  }
  if (who === 'guard' || who === 'army' || who === 'doctor' || who === 'dealer') {
    const cap = who === 'dealer' ? '#1b1b21' : cloth
    path('M-45 -36 Q-55 -71 -34 -73 L32 -73 Q50 -70 43 -34Z', cap, dark, 2)
    line(-46, -36, 46, -36, cap, 12)
    if (who === 'army') path('M0 -67 L4 -57 H15 L6 -51 L9 -42 L0 -48 L-9 -42 L-6 -51 L-15 -57 H-4Z', '#ab2921')
    if (who === 'doctor') {
      line(-9, -56, 9, -56, '#a83c2d', 6)
      line(0, -65, 0, -47, '#a83c2d', 6)
      path('M-32 60 L-20 104 H18 L32 60 L0 81Z', '#f4f1de')
    }
  }
  if (pose.hat) path('M-114 -26 L-8 -104 Q0 -108 9 -104 L114 -26 Q0 -15 -114 -26', '#b28443', dark, 3)
  if (pose.wedding) {
    for (const a of [0, 1, 2, 3, 4, 5])
      oval(15 * cos((a * tau) / 6), 89 + 14 * sin((a * tau) / 6), 12, 11, '#ec3a22')
    oval(0, 89, 9, 9, '#ffd478')
    if (id === 2) for (let i = 0; i < 8; i++) oval(-44 + i * 12, -46 - 9 * sin(i * 0.5), 10, 10, '#ce2b20')
  }
  if (pose.fever) {
    for (const side of [-1, 1]) oval(side * 20, 11, 11, 6, '#cc3c297d')
    path('M-32 -23 Q-14 -37 30 -28 L29 -13 L-30 -12Z', '#d1ded4')
  }
  for (const side of [-1, 1]) {
    const shoulder = side * (id === 4 ? 66 : 57)
    const target = side < 0 ? pose.left : pose.right
    const [hx, hy] = target ?? [side * 85, 214 + side * 17 * sin(phase)]
    const vx = hx - shoulder,
      vy = hy - 80
    const len = Math.hypot(vx, vy) || 1
    const joint = sqrt(max(0, 74 ** 2 - (len / 2) ** 2))
    const ex = shoulder + vx / 2 + side * joint * min(0.86, Math.abs(vy) / len)
    const ey = 80 + vy / 2 + (Math.abs(vx) * joint) / len
    line(shoulder, 80, ex, ey, dark, 41)
    line(shoulder, 80, ex, ey, cloth, 38)
    line(ex, ey, hx, hy, dark, 35)
    line(ex, ey, hx, hy, cloth, 32)
    line(shoulder + side * 13, 79, ex + side * 13, ey, '#fff1bd40', 3)
    const angle = Math.atan2(hy - ey, hx - ex)
    place(
      c,
      hx,
      hy,
      1,
      () => {
        block(c, -23, -17, 12, 34, '#c6bda5')
        oval(2, 0, 17, 12, skin)
        for (let i = -1; i < 2; i++) line(7, i * 5, 15, i * 5, '#aa6445', 1)
        oval(2, side * 9, 9, 4, skin, 0.33)
      },
      angle,
    )
  }
  c.restore()
}

function infant(c: Context, x: number, y: number, s: number, t: number) {
  const { path, oval, line } = brush(c)
  place(
    c,
    x,
    y,
    s,
    () => {
      oval(0, 14, 53, 93, '#e3b86f')
      oval(0, -27, 41, 44, '#ffe4b3')
      oval(0, -27, 33, 31, '#e79a68')
      oval(-6, -53, 16, 5, '#3f312a')
      path('M-23 -26 q7 6 14 0 M8 -26 q7 6 14 0 M-4 -12 q4 2 9 0', '', '#5e372c', 3)
      path('M-49 -2 Q8 13 49 58 Q16 131 -29 92Z', '#f1d09e')
      line(-29, 61, 42, 28, '#9c3727', 9)
    },
    -0.84 + 0.05 * sin(t * 3),
  )
}

function flakes(c: Context, t: number, color: string, amount: number, rain = false) {
  const { line, oval } = brush(c)
  const rand = randomSequence(92)
  for (let i = 0; i < amount; i++) {
    const speed = rand() + 0.55
    const x = 1390 - ((rand() * 1540 + speed * t * 80) % 1540)
    const y = ((rand() * 840 + t * speed * (rain ? 495 : 90)) % 840) - 65
    if (rain) line(x, y, x - 6, y + 34, color, 1.5)
    else oval(x, y, 3.6 * speed, 1.9 * speed, color, i + t * 2)
  }
}

function timber(c: Context, night = false) {
  const { line, wash } = brush(c)
  const wood = night ? '#352327' : '#61362a'
  block(c, 0, 0, 1280, 720, wash(0, 640, wood, night ? '#ac5934' : '#da9c5f', wood))
  for (let i = 0; i < 22; i++) line(61 * i, 0, 61 * i, 720, '#190f1b49', 4)
  for (const x of [97, 824]) {
    block(c, x - 17, 56, 391, 329, wood)
    block(c, x, 71, 355, 297, wash(76, 370, night ? '#253c50' : '#f3b269', night ? '#849798' : '#ffdf9b'))
    for (let k = 0; k < 10; k++) line(x + k * 39, 68, x + k * 39, 368, wood, 7)
    for (let k = 0; k < 5; k++) line(x, 78 + k * 70, x + 355, 78 + k * 70, wood, 6)
    for (let k = 0; k < 9; k++) {
      const a = x + k * 39
      line(a, 80, a + 39, 146, wood, 3)
      line(a, 290, a + 39, 356, wood, 3)
    }
  }
  line(0, 34, 1280, 34, '#221a1a', 32)
  line(0, 49, 1280, 49, '#9e603c', 4)
  block(c, 0, 480, 1280, 240, wash(476, 715, '#683e30', '#ac7044', '#372124'))
  for (let i = 0; i < 13; i++) line(0, 487 + i * i * 2, 1280, 487 + i * i * 2, '#36201d7d', 2)
  for (const x of [45, 507, 773, 1235]) line(x, 0, x, 494, wood, 34)
}

function rural(c: Context, late = false) {
  const { line, oval, path, wash } = brush(c)
  c.drawImage(late ? hills : village, -100, -12, 1490, 671)
  block(c, 0, 318, 1280, 402, wash(321, 720, '#d0ab58', '#808339', '#263f35'))
  const rand = randomSequence(111)
  for (let i = 0; i < 1200; i++) {
    const x = rand() * 1280,
      y = 323 + rand() * 399
    line(x, y, x + rand() * 20, y - 1, i % 3 ? '#efd87f67' : '#4254398c', 2)
  }
  for (let i = 0; i < 6; i++) {
    const y = 326 + i * i * 8
    line(0, y, 1280, y + 3, '#424c29', 3 + i)
    line(i * 218, y, i * 250, y + 22, '#667332', 4)
  }
  path(
    'M783 326 Q568 390 713 421 Q953 478 1110 729 H-110 Q127 524 578 457 Q408 372 783 326',
    wash(326, 720, '#d69d62', '#bb814d', '#785236'),
  )
  for (let i = 0; i < 155; i++) oval(262 + rand() * 625, 540 + rand() * 161, rand() * 13, 2, '#7047347d')
}

function cottage(c: Context, x: number, y: number, s: number, open = 0, tiled = false) {
  const { line, path, oval, wash } = brush(c)
  const rand = randomSequence(163)
  place(c, x, y, s, () => {
    block(
      c,
      -288,
      -215,
      576,
      215,
      wash(-215, 0, '#5c3527', tiled ? '#bf6e47' : '#d5a966', tiled ? '#9b4934' : '#b78951'),
    )
    for (let j = 0; j < 13; j++) {
      const y = -197 + j * 16
      if (tiled) line(-288, y, 288, y, '#7b402c', 1.7)
      for (let i = 0; i < 12; i++) {
        const x = -281 + i * 46 + (j % 2) * 19
        if (tiled) line(x, y, x, y + 16, '#773e2a', 1.4)
        else oval(x, y, rand() * 17, rand() * 5, '#6b442322')
      }
    }
    path('M-340 -183 L-224 -314 H224 L340 -183Z', tiled ? '#25363e' : '#786037')
    for (let i = 0; i < 124; i++) {
      const x = i * 5.4 - 334
      line(
        x * 0.66,
        -309,
        x,
        -181 + (tiled ? 0 : rand() * 23),
        tiled ? (i % 2 ? '#354e55' : '#748079') : i % 3 ? '#a37842' : '#dfb863',
        tiled ? 4 : 2.5,
      )
    }
    line(-228, -312, 228, -312, tiled ? '#0f3036' : '#5d3f29', 12)
    for (const x of [-202, 190]) {
      block(c, x - 54, -152, 108, 93, '#312527')
      block(c, x - 45, -143, 90, 75, '#e39b51')
      for (let j = -2; j <= 2; j++) line(x + j * 16, -144, x + j * 16, -68, '#382727', 6)
      line(x - 46, -106, x + 46, -106, '#382727', 6)
    }
    block(c, -83, -175, 166, 175, '#382325')
    block(c, -72, -164, 144, 164, wash(-160, 0, '#e29344', '#ffdd84'))
    for (const side of [-1, 1]) {
      const w = 72 * (1 - 0.84 * open)
      const x = side === 1 ? 72 - w : -72
      block(c, x, -163, w, 163, '#70422e')
      for (let j = 0; j < 4; j++) line(x + (j * w) / 4, -160, x + (j * w) / 4, 0, '#4a2e25', 2)
      oval(side * (78 - w), -68, 4, 5, '#dc9c42')
    }
    line(-96, -1, 96, -1, '#6c6760', 12)
  })
}
function table(c: Context, y = 470) {
  const { line, path, wash } = brush(c)
  path('M88 ' + y + 'h1104l170 210H-82Z', wash(y, y + 190, '#623424', '#b87340', '#673225'))
  for (let i = 0; i < 44; i++) line(79 - i * 4, y + i * 4, 1211 + i * 4, y + i * 4, '#ffc8862b', 1.5)
  block(c, 0, y + 185, 1280, 185, '#371f20')
}
function bowl(c: Context, x: number, y: number, s: number, beans = false) {
  const { path, oval, line } = brush(c)
  place(c, x, y, s, () => {
    path('M-60 0 Q-54 52 0 53 Q54 51 60 0Z', '#dfd4aa', dark, 2)
    oval(0, 0, 60, 16, '#fff2ca')
    oval(0, 0, 55, 12, '#704029')
    path('M-52 14 Q0 33 52 14 M-45 26 Q0 46 45 26', '', '#236070', 4)
    line(-19, 51, 19, 51, '#e7daba', 6)
    if (beans)
      for (let j = 0; j < 33; j++)
        oval(sin(j * 60) * (j % 3 === 0 ? 25 : 46), cos(j * 30) * 8 - 5, 7, 5, j % 2 ? '#a05630' : '#d99a48', j)
  })
}
function steam(c: Context, x: number, y: number, u: number, s = 1) {
  const { path } = brush(c)
  for (let j = 0; j < 6; j++) {
    const r = (j / 6 + u * 0.55) % 1
    c.save()
    c.globalAlpha = 0.35 * sin(r * Math.PI)
    place(
      c,
      x + sin(j * 5) * 38 * s,
      y - 125 * r * s,
      s,
      () => path('M0 0 Q26 -23 0 -44 T0 -89', '', '#fff0d2', 5),
      0.16 * sin(u * 4 + j),
    )
    c.restore()
  }
}

function coin(c: Context, x: number, y: number, s: number, gold = false) {
  const { oval } = brush(c)
  oval(x, y + 4 * s, s * 23, s * 11, gold ? '#885522' : '#56544c')
  oval(x, y, s * 23, s * 11, gold ? '#fcca62' : '#d0ccad')
  oval(x, y, s * 17, s * 8, gold ? '#b1803e' : '#9f977e')
  block(c, x - s * 4, y - s * 3, 8 * s, 6 * s, '#514238')
}
function dice(c: Context, x: number, y: number, size: number, n: number, angle: number) {
  const { path, oval } = brush(c)
  place(
    c,
    x,
    y,
    size,
    () => {
      path('M-34 -34 L34 -34 L45 -21 L45 42 L-20 42 L-34 34Z', '#ad835a', '#452526', 2)
      block(c, -34, -34, 68, 68, '#ffedbe')
      if (n % 2) oval(0, 0, n === 1 ? 10 : 6, n === 1 ? 10 : 6, '#bb3121')
      for (let j = 0; j < Math.floor(n / 2); j++) {
        for (const sign of [-1, 1]) oval(18 * sign, [18, -18, 0][j] * sign, 6, 6, n === 4 ? '#ba2d22' : dark)
      }
    },
    angle,
  )
}
function deed(c: Context, x: number, y: number, s: number, heading: string, stamp: number, angle = 0) {
  place(
    c,
    x,
    y,
    s,
    () => {
      block(c, -102, -126, 220, 271, '#37202155')
      block(c, -110, -135, 220, 270, '#f3d297')
      c.strokeStyle = '#95432c'
      c.lineWidth = 3
      c.strokeRect(-99, -125, 198, 249)
      label(c, heading, 0, -76, 38)
      for (let j = 0; j < 8; j++) {
        for (let k = 0; k < 10; k++) {
          const dx = -78 + j * 22,
            dy = -54 + k * 15
          block(c, dx, dy, 10, 2, '#785039')
          block(c, dx + 3, dy - 3, 2, 10, '#785039')
          block(c, dx + 4, dy + 5, 6 - ((j + k) % 4), 2, '#785039')
        }
      }
      if (stamp > 0) {
        c.globalAlpha *= stamp
        block(c, 18, 42, 69, 68, '#ad271ceb')
        label(c, '印', 52, 96, 54, '#f8c682')
      }
    },
    angle,
  )
}
function lamp(c: Context, x: number, y: number, u: number) {
  const { oval, path } = brush(c)
  place(c, x, y, 1, () => {
    const glow = c.createRadialGradient(0, -85, 5, 0, -85, 208)
    glow.addColorStop(0, '#ffca5eb3')
    glow.addColorStop(1, '#ff9b3b00')
    oval(0, -85, 208, 208, glow)
    path(
      'M-18 -152 Q-10 -132 -29 -95 Q-42 -54 0 -50 Q42 -54 29 -95 Q10 -132 18 -152Z',
      '#ffda882a',
      '#fadc9980',
      3,
    )
    oval(0, -80, 10, 23 + sin(u * 19) * 4, '#fff1aa', 0.1 * sin(u * 10))
    path('M-16 -59 H16 L18 -35 Q71 -24 39 0 H-39 Q-71 -24 -18 -35Z', '#3b2922', '#b78040', 3)
    oval(0, -14, 29, 6, '#9e5d31')
  })
}
function gambling(c: Context, n: number, u: number, p: number) {
  const { oval, line, path } = brush(c)
  timber(c, true)
  lantern(c, 142, 121, 1.26, u)
  lantern(c, 1118, 116, 1.24, u)
  if (n === 9) {
    label(c, '賭 坊', 640, 143, 62, '#ffd393')
    actor(c, 'dealer', 941, 237, 1.32, u, { left: [-128, 150], mood: 'happy' })
    actor(c, 'young', 461, 239, 1.55, u, { right: [117, 116 + 71 * smooth((u - 0.51) / 0.41)], mood: 'happy' })
  }
  if (n === 10 || n === 11) {
    const recoil = n === 11 ? smooth((u - 0.43) / 0.29) : 0
    const wifeX = 495 - 64 * recoil
    const sway = sin(u * 3) * 3
    actor(c, 'daughter', wifeX - 171, 390, 0.65, u, { right: [109, 54], mood: 'sad', tilt: -0.05 * recoil })
    actor(c, 'wife', wifeX, 209, 1.08, u, {
      left: [-94, 199],
      right: [105, 115 + sway],
      pregnant: true,
      mood: 'sad',
      bend: -0.17 * recoil,
    })
    const hit = n === 11 ? sin(Math.PI * smooth(u / 0.93)) : 0
    actor(c, 'young', 757 - 72 * hit, 179 + 101 * recoil, 1.33, u, {
      left: [-112 - 43 * hit, 124 - 82 * hit],
      right: [78, 145],
      mood: n === 10 ? 'calm' : 'angry',
      bend: -0.15 * hit,
    })
    if (n === 10) {
      table(c, 594)
      dice(c, 868, 592, 0.81, 4, 0.28)
      lamp(c, 1131, 592, u)
      return
    }
  }
  if (n === 12) {
    actor(c, 'dealer', 657, 204, 1.9, u, { right: [96, 147], left: [-81, 125], mood: 'happy' })
  }
  table(c, 438)
  path('M192 450 H1087 L1240 598 H38Z', '#234f49', '#bd914e', 5)
  for (let i = 0; i < 21; i++) coin(c, 808 + (i % 3) * 57, 559 - Math.floor(i / 3) * 7, 0.96, i % 2 === 0)
  const roll = n === 9 || n === 12 ? smooth((u - 0.56) / 1.12) : 1
  for (let i = 0; i < 3; i++) {
    dice(
      c,
      452 + roll * (i * 93 + 31),
      435 + roll * (82 + 23 * sin(i * 33)) - sin(roll * Math.PI) * 132,
      0.82,
      [1, 4, 6][i],
      i + roll * 11,
    )
  }
  if (n === 12) {
    const pull = smooth((u - 1.42) / 1.09)
    deed(c, 277 + pull * 208, 546 - pull * 97, 0.69, '田契', 1, -0.19)
    deed(c, 407 + pull * 215, 562 - pull * 77, 0.69, '房契', 1, 0.16)
  }
  lamp(c, 1060, 530, u)
  for (let i = 0; i < 8; i++) line(188 + i * 11, 494, 211 + i * 11, 526, '#f6d295', 8)
  oval(650, 607, 378, 4, '#57262261')
}
function grave(c: Context, x: number, y: number, s: number, name: string, u: number) {
  const { line, oval, path, wash } = brush(c)
  place(c, x, y, s, () => {
    oval(0, 4, 185, 25, '#0c182651')
    path(
      'M-181 0 Q-131 -24 -104 -95 Q-66 -153 9 -151 Q113 -151 139 -45 L183 0Z',
      wash(-151, 0, '#b48a4a', '#664d35', '#393530'),
    )
    for (let i = 0; i < 116; i++) {
      const x = 143 * sin(i * 38),
        y = -134 + x * x * 0.005 + 17 * cos(i)
      line(x, y, x - 9 + sin(i + u * 2) * 6, y - 15, i % 3 ? '#635833' : '#b7a05d', 2)
    }
    path('M-38 4 V-183 L-27 -201 H28 L37 -182 V4Z', wash(-200, 0, '#d9b582', '#946a41'), dark, 2)
    for (let i = 0; i < name.length; i++) label(c, name[i], 0, -123 + i * 52, 42)
  })
}
function resting(c: Context, id: Costume, u: number, mood: string, clinic = false, small = false) {
  const { line, path, oval, wash } = brush(c)
  const color = clinic ? '#d7e4d6' : '#8f5032'
  block(c, 49, 438, 1170, 167, clinic ? '#6d9291' : '#563324')
  for (const x of [69, 1201]) line(x, 294, x, 626, clinic ? '#739594' : '#522d20', 26)
  block(c, 78, 403, 1111, 83, '#dcc18c')
  oval(280, 401, 185, 58, '#eee2bc')
  c.save()
  c.beginPath()
  c.rect(90, 110, 1079, 337)
  c.clip()
  place(
    c,
    293,
    332,
    small ? 1.06 : 1.36,
    () => {
      const [i, fabric, age] = wardrobe[id]
      portrait(c, i, u, mood, fabric, age)
      if (id === 'grandson' || id === 'mother') {
        path('M-31 -29 L31 -22 L28 -11 H-31Z', '#e3e2c4')
        oval(22, 11, 10, 7, '#b7493480')
      }
    },
    -1.11,
  )
  c.restore()
  const lift = mood === 'rest' ? 0 : 6 * sin(u * 3)
  path(
    'M365 478 Q335 ' + (235 + lift) + ' 524 263 Q682 248 834 324 Q1143 303 1172 416 L1163 478Z',
    wash(252, 482, color, clinic ? '#9ebeb4' : '#7d4140'),
    dark,
    2,
  )
  for (let i = 0; i < 9; i++)
    path(
      'M' + (437 + i * 71) + ' ' + (287 + min(i * 12, 57)) + ' q-32 43 -24 116',
      '',
      clinic ? '#f8efd94f' : '#ebc48066',
      4,
    )
  line(73, 469, 1202, 469, clinic ? '#d1d8c4' : '#794530', 23)
  line(72, 485, 1202, 485, '#273031', 6)
}

function ruin(c: Context, n: number, u: number, p: number) {
  const { line, oval, path } = brush(c)
  if (n === 8) {
    distant(c, silence + 2.1 + u * 0.49)
    fade(c, '#0d1925', smooth(p) * 0.43)
    return
  }
  if (n <= 12) return gambling(c, n, u, p)
  if (n === 13) {
    estate(c, 2.3)
    fade(c, '#172427', 0.57)
    const fly = smooth((u - 1.95) / 1.02)
    deed(c, 459 + fly * 1260, 317, 1.58, '田契', smooth((u - 0.38) / 0.12), -0.15 + fly)
    deed(c, 772 + fly * 1010, 353, 1.62, '房契', smooth((u - 1.17) / 0.1), 0.09 + fly * 0.8)
    return
  }
  if (n === 14) {
    timber(c, true)
    actor(c, 'young', 933, 288, 1.49, u, { mood: 'sad', left: [-121, 128] })
    const drop = smooth((u - 0.95) / 1.11)
    place(
      c,
      576,
      580,
      1,
      () => actor(c, 'father', 0, -352, 1.05, u, { mood: drop > 0.35 ? 'rest' : 'angry', right: [-7, 98] }),
      -1.39 * drop,
    )
    fade(c, '#120e18', smooth((p - 0.69) / 0.31) * 0.74)
    return
  }
  if (n === 15 || n === 16) {
    rural(c)
    cottage(c, 931, 448, 0.92, 0.57)
    if (n === 15) {
      actor(c, 'daughter', 798, 409, 0.57, u, { left: [-106, 41], mood: 'sad' })
      actor(c, 'wife', 639, 240, 1.03, u, { right: [95, 191], pregnant: true })
      actor(c, 'peasant', 394, 211, 1.12, u, { left: [-132, 129], mood: 'sad' })
      const fall = smooth((u - 1.13) / 1.34)
      place(
        c,
        247,
        359 + fall * 194,
        1,
        () => {
          c.scale(1, 1 - 0.73 * fall)
          path(
            'M-51 0 L-101 45 L-76 88 L-46 71 L-71 216 L65 216 L48 66 L75 87 L104 39 L42 0Z',
            '#e4deca',
            dark,
            2,
          )
          line(-26, 1, 22, 51, '#85755c', 3)
          line(22, 51, 24, 208, '#85755c', 3)
        },
        -0.18,
      )
    } else {
      const sway = sin((u * tau) / (beat * 2))
      const bend = 0.25 + 0.18 * sway
      actor(c, 'peasant', 304, 305, 0.75, u, { hat: true, bend, left: [27, 137], right: [119, 167] })
      place(c, 304, 305 + 174 * 0.75, 0.75, () => hoe(c, 76, -21, 1.31, 0.315), bend)
      actor(c, 'wife', 871, 169, 1.49, u, { left: [-53, 145], right: [42, 163], mood: 'happy' })
      infant(c, 859, 375, 1.21, u)
      actor(c, 'daughter', 650, 385, 0.67, u, { mood: 'happy' })
    }
    return
  }
  timber(c, true)
  actor(c, 'peasant', 765, 178, 1.1, u, { mood: 'sad', bend: -0.19 })
  resting(c, 'mother', u, 'sad')
  lamp(c, 1015, 517, u)
  bowl(c, 936, 509, 1.1)
  steam(c, 936, 493, u)
}

function rifle(c: Context, x: number, y: number, s: number, angle: number) {
  const { line, path } = brush(c)
  place(
    c,
    x,
    y,
    s,
    () => {
      line(0, -124, 0, 65, '#19232b', 10)
      line(3, -76, 3, 59, '#814426', 12)
      path('M-3 36 L9 32 L19 119 H-9Z', '#794023', dark, 2)
      path('M-3 -58 Q-47 -24 -4 102', '', '#52372c', 4)
    },
    angle,
  )
}
function battlefield(c: Context, u: number) {
  const { line, oval, path, wash } = brush(c)
  block(c, 0, 0, 1280, 720, wash(0, 400, '#343e4e', '#adb1a8', '#dad0b4'))
  oval(954, 139, 69, 69, '#e0b997')
  for (let k = 0; k < 4; k++) {
    const x = 154 + k * 295
    const h = 26 * sin(u * 2 + k)
    for (let j = 0; j < 49; j++)
      oval(x - j * 3 + sin(j) * 24 + h, 317 - j * 6, 31 + j * 1.14, 21 + j, '#3e424731')
    for (let j = 0; j < 13; j++) oval(x + sin(j * 5) * 63, 317, 12, 20 + sin(u * 9 + j) * 15, '#dd763a9c')
  }
  path('M0 291 Q254 237 513 342 Q876 376 1280 260 V720 H0Z', wash(282, 705, '#d4d3c7', '#9ba9ac', '#5c717a'))
  const rand = randomSequence(67)
  for (let i = 0; i < 430; i++)
    oval(rand() * 1280, 338 + rand() * 380, rand() * 47, rand() * 5, i % 2 ? '#32444952' : '#f2e6ce82')
  for (let i = 0; i < 11; i++) {
    const x = 57 + i * 113,
      y = 340 + 31 * sin(i)
    line(x, y, x - 21, y - 121, '#34393b', 7)
    line(x - 9, y - 54, x + 32, y - 105, '#34393b', 4)
    line(x - 15, y - 77, x - 43, y - 104, '#34393b', 4)
    if (i % 3 === 0) line(x - 12, y + 2, x + 86, y - 53, '#674737', 14)
  }
}
function bag(c: Context, x: number, y: number, s: number) {
  place(c, x, y, s, () => {
    const { path, line } = brush(c)
    path('M-58 -22 L9 -53 L68 -20 L59 31 L-8 51 L-61 14Z', '#c39c60', '#674129', 2)
    path('M-58 -22 L-6 -1 L68 -20 L59 31 L-8 51 L-61 14Z', '#9f7141')
    line(-33, -32, 23, 2, '#59361f', 3)
    line(23, 2, 19, 43, '#59361f', 3)
    line(-30, 36, -30, -7, '#f9d699', 2)
  })
}
function war(c: Context, n: number, u: number, p: number) {
  const { path, oval, line, wash } = brush(c)
  if (n === 18) {
    timber(c)
    block(c, 295, 40, 690, 93, '#392524')
    label(c, '仁 和 藥 鋪', 640, 111, 61, '#eaba69')
    for (let j = 0; j < 8; j++)
      for (let k = 0; k < 6; k++) {
        const x = 350 + j * 74,
          y = 149 + k * 46
        block(c, x, y, 70, 43, '#734632')
        block(c, x + 18, y + 6, 34, 13, '#d3b476')
        oval(x + 35, y + 30, 6, 4, '#281c1b')
      }
    const march = smooth((u - 0.62) / 1.79)
    actor(c, 'peasant', 531 + 99 * march, 208, 1.08, u, { mood: 'sad', left: [-36, 150] })
    bag(c, 494 + 96 * march, 394, 0.87)
    for (const side of [-1, 1]) {
      const x = 632 + side * (562 - 340 * march)
      actor(c, 'guard', x, 183, 1.16, u, {
        walk: u * 5,
        left: side > 0 ? [-111, 116] : [-78, 173],
        right: side < 0 ? [111, 116] : [78, 173],
      })
      rifle(c, x + side * 94, 367, 1.28, side * 0.26)
    }
    return
  }
  battlefield(c, u)
  if (n === 19) {
    for (let i = 0; i < 5; i++) {
      const x = 147 + i * 208 + u * 41,
        y = 233 + i * 21
      const s = 0.68 + i * 0.065
      actor(c, i === 2 ? 'peasant' : 'guard', x, y, s, u, {
        coat: '#615942',
        walk: u * 4.14 + i,
        mood: 'sad',
        bend: 0.13,
      })
      rifle(c, x - 78 * s, y + 144 * s, s, -0.23)
    }
    block(c, 0, 537, 1280, 178, wash(537, 680, '#404942', '#1f303a'))
    for (let j = 0; j < 14; j++) oval(j * 100, 540 + sin(j) * 18, 84, 29, '#7d7963')
  } else if (n === 20) {
    for (let i = 0; i < 6; i++) {
      const x = 116 + i * 188,
        y = 376 + (i % 3) * 69
      place(
        c,
        x,
        y,
        0.47 + 0.065 * i,
        () => {
          actor(c, 'guard', 0, 0, 1, u, { mood: 'rest' })
        },
        i % 2 ? 1.49 : -1.57,
      )
      oval(x + 4, y + 38, 161, 17, '#d9dcd5da')
    }
    rifle(c, 636, 544, 1.23, 1.24)
    fade(c, '#182d3c', 0.29)
  } else if (n === 21) {
    actor(c, 'peasant', 530, 211, 1.94, u, { coat: '#575444', mood: 'sad', left: [-71, 102], right: [65, 105] })
    place(
      c,
      520,
      434,
      1.04,
      () => {
        block(c, -133, -84, 270, 176, '#502c2580')
        block(c, -141, -93, 270, 176, '#ead3a3')
        c.drawImage(village, 510, 141, 780, 341, -129, -81, 247, 111)
        label(c, '家', 0, 70, 38)
      },
      0.08 * sin(u * 2),
    )
    fade(c, '#152637', 0.16)
  } else {
    const pass = smooth((u - 0.48) / 1.2)
    actor(c, 'army', 808, 206, 1.1, u, { left: [-139, 124], mood: 'happy' })
    actor(c, 'peasant', 519 - 206 * smooth((p - 0.54) / 0.45), 231, 1.08, u, {
      coat: '#726044',
      walk: max(0, u - 2.4) * 5,
      right: [124, 105],
    })
    place(
      c,
      771 - 137 * pass - 205 * smooth((p - 0.54) / 0.45),
      345,
      0.78,
      () => {
        block(c, -87, -43, 174, 86, '#e5cd9b')
        label(c, '路條', 0, 13, 36)
        block(c, 54, 14, 22, 22, '#ba3929')
      },
      -0.09,
    )
    for (let j = 0; j < 2; j++) actor(c, 'guard', 125 + j * 110, 295, 0.44, u, { walk: u * 5, mood: 'sad' })
  }
  flakes(c, u, '#f1f2e496', n === 22 ? 98 : 369)
}

function hoe(c: Context, x: number, y: number, s: number, angle: number) {
  const { line, path } = brush(c)
  place(
    c,
    x,
    y,
    s,
    () => {
      line(-85, 0, 154, 0, '#62391e', 11)
      line(-85, -3, 154, -3, '#bb7840', 3)
      path('M128 -6 H158 L135 51 H112Z', '#2a3a3c', dark, 2)
    },
    angle,
  )
}
function homecoming(c: Context, n: number, u: number, p: number) {
  const { oval, line, path, wash } = brush(c)
  if (n === 25) {
    timber(c, true)
    actor(c, 'wife', 845, 235, 1.28, u, { mood: 'happy' })
    actor(c, 'peasant', 431, 214, 1.38, u, { mood: 'happy', right: [97, 160] })
    actor(c, 'daughter', 645, 336, 0.91, u, { mood: 'happy' })
    actor(c, 'boy', 251, 372, 0.62, u, { mood: 'happy' })
    table(c, 464)
    for (const x of [256, 436, 641, 848]) bowl(c, x, 494, 0.74)
    bowl(c, 565, 535, 1.32, true)
    steam(c, 560, 528, u)
    lamp(c, 1012, 527, u)
    return
  }
  rural(c)
  if (n === 23) {
    cottage(c, 1003, 390, 0.63)
    grave(c, 826, 532, 1.26, '母亲', u)
    actor(c, 'peasant', 372 + 68 * smooth(p), 238, 1.09, u, { mood: 'sad', bend: 0.34 * smooth(p) })
    fade(c, '#143343', 0.32)
    flakes(c, u, '#cf9948', 35)
  }
  if (n === 24) {
    cottage(c, 646, 470, 1.37, 0.83)
    actor(c, 'peasant', 275, 201, 1.19, u, { mood: 'sad', right: [142, 112], bend: 0.32 })
    actor(c, 'daughter', 582, 309, 0.83, u, { left: [-49, 7], right: [14, 47], mood: 'sad', fever: true })
    actor(c, 'wife', 897, 226, 1.07, u, { mood: 'sad', left: [-115, 178] })
    actor(c, 'boy', 790 + 162 * smooth(p), 414, 0.53, u, { mood: 'sad', left: [-47, 30] })
  }
  if (n === 26 || n === 51) {
    block(c, 131, 53, 1032, 103, n === 26 ? '#8e2f22' : '#963325')
    label(c, n === 26 ? '土 地 改 革' : '分 田 到 户', 646, 128, 61, '#ffdda0')
    for (const x of [130, 259, 1044, 1166])
      actor(c, x % 2 ? 'wife' : 'peasant', x, 285, 0.72, u, { hat: x % 2 === 0 })
    actor(c, n === 26 ? 'peasant' : 'old', 459, 216, 1.13, u, { right: [141, 125] })
    actor(c, 'army', 837, 209, 1.12, u, { left: [-142, 122], coat: '#435665' })
    table(c, 471)
    deed(c, 681 - 101 * smooth(p), 380, 0.74, n === 26 ? '土地证' : '承包证', smooth((p - 0.3) * 6), -0.08)
    for (let i = 0; i < 4; i++) deed(c, 856 + i * 3, 503 - i * 3, 0.55, '田地', 1, 0.22)
  }
  if (n === 27) {
    actor(c, 'dealer', 822, 246, 1.01, u, { mood: 'sad', bend: -0.2 })
    line(740, 370, 905, 383, '#aa8348', 10)
    line(752, 400, 895, 337, '#bc9d5e', 9)
    const hit = smooth((p - 0.5) * 10)
    actor(c, 'army', 259, 209, 1.16, u, { right: [132, 59] })
    rifle(c, 414 - 14 * hit, 281, 1.45, 1.57)
    fade(c, '#182333', 0.48)
    fade(c, '#fff0b6', max(0, 1 - Math.abs(p - 0.51) * 22))
    if (p > 0.52) {
      fade(c, '#14202a', smooth((p - 0.52) * 12))
      for (let i = 0; i < 13; i++) {
        const x = 668 + sin(i * 111) * 380 + (p - 0.52) * 261,
          y = 405 - 490 * (p - 0.52) + cos(i) * 139
        const dy = sin(u * 11 + i) * 20
        path(
          'M' +
            (x - 31) +
            ' ' +
            (y + dy) +
            ' Q' +
            (x - 8) +
            ' ' +
            (y - 5) +
            ' ' +
            x +
            ' ' +
            y +
            ' q14 -13 32 ' +
            dy,
          '',
          '#adaca0',
          3,
        )
      }
    }
  }
  if (n === 28 || n === 29) {
    cottage(c, 921, 423, 0.88)
    actor(c, 'peasant', 452, 198, 1.64, u, {
      mood: 'sad',
      right: n === 28 ? [65, 126] : [97, 107],
      left: n === 28 ? [-55, 122] : [-13, 161],
      bend: n === 29 ? 0.22 * smooth(p) : 0,
    })
    if (n === 28) deed(c, 461, 405, 0.79, '贫农', 1, 0.08)
    else {
      place(c, 452, 198 + 174 * 1.64, 1.64, () => hoe(c, 42, -40, 1.31, -0.46), 0.22 * smooth(p))
      flakes(c, u, '#efb254', 52)
    }
  }
  if (n === 30 || n === 31) {
    cottage(c, 914, 419, 0.92)
    if (n === 31) {
      block(c, 636, 211, 536, 73, '#9c3825')
      label(c, '人 民 公 社', 898, 264, 47, '#fbe0a0')
    }
    const swing = sin((u * tau) / (2 * beat))
    const woman = n === 31
    const x = woman ? 466 : 418
    const bend = woman ? 0.28 + 0.49 * smooth(p) : 0.28 + 0.17 * swing
    actor(c, woman ? 'wife' : 'peasant', x, 215, 1.08, u, {
      hat: !woman,
      mood: woman ? 'sad' : 'calm',
      bend,
      left: [27, 137],
      right: [119, 167],
    })
    place(c, x, 215 + 174 * 1.08, 1.08, () => hoe(c, 76, -21, 1.08, 0.315), bend)
    if (woman) actor(c, 'middle', 728, 304, 0.83, u, { mood: 'sad', left: [-132, 113] })
    else {
      actor(c, 'wife', 838, 265, 0.86, u, { mood: 'happy' })
      actor(c, 'boy', 1025, 375, 0.61, u, { walk: u * 5, mood: 'happy' })
    }
    for (let j = 0; j < 65; j++) {
      const x = 110 + j * 18,
        y = 581 + sin(j) * 19
      line(x, y, x - 9 + 5 * sin(u * 4 + j), y - 39, '#54602a', 5)
      oval(x - 6, y - 35, 6, 14, '#d99d42', -0.39)
    }
  }
}

function ward(c: Context, u: number) {
  const { line, oval, wash } = brush(c)
  block(c, 0, 0, 1280, 720, wash(0, 720, '#b3ccc4', '#d3d9bb', '#5c807d'))
  block(c, 0, 328, 1280, 392, '#477372')
  line(0, 320, 1280, 320, '#315c5d', 7)
  for (const x of [66, 861]) {
    block(c, x, 38, 356, 275, '#456261')
    block(c, x + 12, 51, 332, 250, wash(47, 301, '#cee7d5', '#f8e7b8'))
    for (let i = 1; i < 4; i++) line(x + i * 89, 46, x + i * 89, 309, '#779385', 8)
    line(x, 134, x + 355, 134, '#668582', 9)
  }
  line(606, 112, 679, 112, '#b83629', 23)
  line(642, 76, 642, 148, '#b83629', 23)
  block(c, 0, 524, 1280, 196, wash(524, 720, '#507070', '#28414a'))
  for (let i = 0; i < 45; i++) oval((i * 683 + u * 12) % 1280, 242 + sin(i) * 201, 1.6, 1.6, '#fff8ca91')
}
function bottle(c: Context, x: number, y: number, s: number, amount: number) {
  const { path, line } = brush(c)
  place(c, x, y, s, () => {
    const shape = 'M-16 -86 H16 V-68 Q49 -60 49 -36 V74 Q49 85 36 85 H-36 Q-49 85 -49 74 V-36 Q-49 -60 -16 -68Z'
    path(shape, '#f5ffe44f', '#305154', 3)
    c.save()
    c.clip(new Path2D(shape))
    block(c, -50, 84 - amount * 143, 100, 146, '#8b2824')
    for (let i = 0; i < 8; i++) line(-49, 65 - i * 16, -29, 65 - i * 16, '#f1edce', 2)
    line(35, -30, 35, 63, '#fffbe77d', 6)
    c.restore()
    block(c, -24, -94, 48, 16, '#253f44')
    block(c, -14, -33, 39, 44, '#fff4cf')
    line(-6, -12, 17, -12, '#ba3b2b', 7)
    line(5, -23, 5, 0, '#ba3b2b', 7)
  })
}
function hospital(c: Context, n: number, u: number, p: number) {
  const { path, oval, line } = brush(c)
  ward(c, u)
  if (n === 32 || n === 42) {
    actor(c, 'doctor', 730, 198, 1.3, u, { bend: -0.19, mood: 'sad' })
    actor(c, n === 42 ? 'worker' : 'middle', 1086, 221, 1.1, u, { coat: '#475c69', mood: 'sad' })
    const loss = n === 42
    resting(c, loss ? 'daughter' : 'patient', u, loss && p > 0.35 ? 'rest' : 'sad', true)
    line(135, 50, 135, 480, '#37585a', 8)
    line(138, 55, 260, 55, '#37585a', 8)
    line(220, 55, 220, 94, '#456163', 3)
    bottle(c, 220, 163, 0.87, loss ? 0.72 * (1 - p) : 0.1)
    path('M220 237 Q149 398 431 436', '', '#aa5235', 3)
    if (loss) fade(c, '#173542', 0.64 * smooth(p))
    else label(c, '急救室', 524, 206, 35, '#783d31')
  }
  if (n === 33) {
    for (let j = 0; j < 3; j++) {
      const x = 133 + j * 136
      actor(c, 'boy', x, 282, 0.84, u, { coat: ['#4f656b', '#9a6844', '#52675a'][j] })
      path('M' + (x - 28) + ' 322 l28 38 28 -38 -24 13 -4 36 -6 -35Z', '#ab2820')
    }
    actor(c, 'boy', 654, 262, 1.11, u, { right: [93, 155], mood: 'happy' })
    actor(c, 'doctor', 946, 193, 1.33, u, { left: [-115, 112] })
    table(c, 461)
    block(c, 568, 445, 550, 130, '#d5e0c6')
    label(c, '配血相合', 827, 533, 65, '#924027')
    bottle(c, 314, 468, 1.22, 0.47)
  }
  if (n === 34) {
    actor(c, 'boy', 306, 211, 1.82, u, { mood: p > 0.54 ? 'rest' : 'sad', right: [146, 117] })
    actor(c, 'doctor', 1027, 201, 1.51, u, { mood: 'calm', left: [-137, 163] })
    table(c, 447)
    path('M559 426 C630 602 569 174 750 262', '', '#f4dbb1', 10)
    path('M559 426 C630 602 569 174 750 262', '', '#992c24', 5)
    bottle(c, 750, 405, 1.65, 0.13 + 0.86 * smooth(p))
    fade(c, '#123547', 0.27 * smooth(p))
  }
  if (n === 35) {
    resting(c, 'boy', u, 'rest', true, true)
    block(c, 451, 520, 308, 51, '#553427')
    block(c, 455, 514, 300, 46, '#b18554')
    path('M451 519 L737 489 L629 553 L452 563Z', '#a92a1f')
    for (const x of [824, 918]) {
      oval(x, 554, 61, 23, '#1a2e34')
      line(x - 41, 569, x + 38, 569, '#eee1c4', 7)
      line(x - 3, 537, x + 21, 548, '#b7b190', 5)
    }
    fade(c, '#0d2535', 0.68 * smooth(p))
  }
  if (n === 41) {
    actor(c, 'daughter', 459, 236, 1.59, u, { mood: 'happy', left: [-33, 150], right: [79, 121] })
    actor(c, 'worker', 835, 193, 1.51, u, { mood: 'happy', left: [-124, 119], bend: -0.16 })
    infant(c, 560, 405, 1.51, u)
    flakes(c, u, '#fff0cdad', 42)
  }
}
function kin(c: Context, n: number, u: number, p: number) {
  const { line, path, oval, wash } = brush(c)
  if (n === 36) {
    rural(c)
    cottage(c, 1007, 350, 0.44)
    grave(c, 312, 524, 1.18, '有庆', u)
    actor(c, 'middle', 675, 243, 1.01, u, { bend: -0.37, mood: 'sad', left: [-84, 139] })
    hoe(c, 584, 404, 1.14, 1.42)
    fade(c, '#11233a', 0.33 + p * 0.26)
    flakes(c, u, '#deaa65', 34)
  }
  if (n === 37) {
    rural(c)
    const open = smooth((p - 0.67) / 0.3)
    cottage(c, 863, 483, 1.28, open)
    fade(c, '#07192f', 0.33 + 0.53 * smooth(p))
    const glow = c.createRadialGradient(860, 407, 5, 860, 407, 244)
    glow.addColorStop(0, '#ffce6c')
    glow.addColorStop(1, '#e5832800')
    c.globalAlpha = open
    oval(860, 407, 244, 244, glow)
    path('M788 482 H940 L1120 713 H590Z', '#ffd07352')
    c.globalAlpha = 1
    const progress = min(1, p / 0.77)
    actor(c, 'middle', 232 + 486 * progress, 256 - 73 * progress, 1.03 - progress * 0.12, u, {
      walk: progress * 28,
      right: [93, 196 - open * 73],
      mood: 'sad',
    })
  }
  if (n === 38 || n === 43 || n === 47) {
    timber(c, true)
    const gone = n === 43
    actor(c, gone ? 'middle' : n === 47 ? 'old' : 'middle', 751, 191, 1.25, u, {
      mood: 'sad',
      bend: -0.23,
      left: [-123, 133],
    })
    resting(c, n === 47 ? 'grandson' : 'wife', u, gone ? 'rest' : 'sad', false, n === 47)
    lamp(c, 1040, 530, u)
    bowl(c, 877, 550, 1.04)
    if (n === 47) {
      bowl(c, 678, 550, 0.75)
      bowl(c, 525, 549, 0.81)
    }
    if (gone) fade(c, '#111927', 0.82 * smooth(p))
    else flakes(c, u, '#f1c16b44', 35)
  }
  if (n === 39) {
    rural(c)
    cottage(c, 974, 426, 0.93)
    const grow = smooth(p)
    const size = 0.69 + 0.54 * grow
    actor(c, 'daughter', 573, 598 - 365 * size, size, u, { mood: 'happy', left: [-65, 146], right: [62, 138] })
    actor(c, 'middle', 271, 245, 0.98, u, { mood: 'happy' })
    path('M1280 24 Q1164 95 1030 91 T714 167 M1030 91 L952 27 M1178 70 L1109 164', '', '#4d3726', 9)
    for (let j = 0; j < 42; j++) {
      const x = 735 + j * 13,
        y = 132 - 1.8 * j + sin(j * 51) * 46
      line(x + 34, 128 - j * 1.8, x, y, '#4d3726', 2)
      for (let k = 0; k < 5; k++)
        oval(x + cos(k * 1.26) * 10, y + sin(k * 1.26) * 10, 9, 7, '#edbd9c', k * 1.26)
      oval(x, y, 4, 4, '#feeba4')
    }
    flakes(c, u, '#ffceab', 152)
  }
  if (n === 40) {
    timber(c)
    fade(c, '#a22014', 0.37)
    lantern(c, 164, 138, 1.42, u)
    lantern(c, 1119, 138, 1.42, u)
    block(c, 553, 38, 174, 156, '#ad201b')
    label(c, '囍', 640, 164, 124, '#ffcb70')
    const bow = 0.19 * sin(Math.PI * p)
    actor(c, 'daughter', 428, 229, 1.35, u, { wedding: true, mood: 'happy', right: [114, 148], bend: bow })
    actor(c, 'worker', 840, 192, 1.45, u, { wedding: true, mood: 'happy', left: [-116, 159], bend: -bow })
    path('M559 422 Q645 508 699 417', '', '#f23a22', 22)
    for (let i = 0; i < 9; i++)
      oval(638 + 26 * cos(i * 0.7), 440 + 26 * sin(i * 0.7), 28, 17, i % 2 ? '#f64721' : '#be261b', i)
    flakes(c, u, '#ffda7eca', 75)
  }
}
function building(c: Context, n: number, u: number, p: number) {
  const { line, oval, path, wash } = brush(c)
  block(c, 0, 0, 1280, 720, wash(0, 660, '#5b868b', '#e6b47d', '#654436'))
  for (let i = 0; i < 4; i++) {
    const x = i * 380 - 78,
      y = 95 + 126 * sin(i) ** 2
    block(c, x, y, 333, 513, '#885143')
    for (let j = 0; j < 30; j++) {
      line(x, y + 14 * j, x + 331, y + 14 * j, '#cf835a', 2)
      for (let k = 0; k < 7; k++)
        line(x + 44 * k + (j % 2) * 21, y + 14 * j, x + 44 * k + (j % 2) * 21, y + 14 * j + 14, '#b07c5e', 2)
    }
    for (let j = 0; j < 2; j++)
      for (let k = 0; k < 3; k++) block(c, x + 42 + j * 141, y + 38 + k * 145, 104, 94, '#2a393c')
  }
  for (let x = 14; x < 1340; x += 211) {
    line(x, 0, x, 602, '#514131', 14)
    line(x, 532, x + 211, 94, '#705336', 9)
    for (const y of [107, 273, 466]) line(x - 12, y, x + 221, y, '#ad824b', 11)
  }
  block(c, 0, 512, 1280, 208, wash(512, 720, '#947662', '#423334'))
  function slab(x: number, y: number, s: number, a: number) {
    place(
      c,
      x,
      y,
      s,
      () => {
        path('M-350 -45 H348 L375 -64 V15 L348 40 H-350Z', '#646762', '#333b3c', 3)
        path('M-350 -45 L-312 -65 H375 L348 -44Z', '#d2c7a5')
        block(c, -346, -40, 690, 76, '#a19c89')
        for (let j = 0; j < 71; j++) oval(sin(j * 41) * 331, cos(j * 68) * 29, 4, 2, '#64635796')
      },
      a,
    )
  }
  if (n === 44) {
    const x = 410 + 98 * u
    slab(x - 93, 239 - 4 * Math.abs(sin(u * 4.15)), 0.85, 0.11)
    actor(c, 'worker', x, 229, 1.03, u, { walk: u * 4.15, left: [-135, 29], right: [129, 28], bend: 0.1 })
  } else {
    const fall = smooth((p - 0.29) / 0.26)
    slab(611, 498, 1.44, 0)
    actor(c, 'worker', 636, 226, 0.93, u, { mood: 'sad', left: [-98, -21], right: [103, -14] })
    slab(721 - 79 * fall, 42 + 334 * fall, 1.41, -0.09 + 0.09 * fall)
    fade(c, '#231d20', smooth((p - 0.36) / 0.14))
    if (p > 0.45) {
      c.globalAlpha = smooth((p - 0.45) / 0.11)
      const floor = wash(388, 630, '#231d20', '#614734')
      block(c, 0, 388, 1280, 369, floor)
      path('M471 503 Q523 474 598 510 Q674 531 801 483 L832 518 Q709 621 456 532Z', '#bbae8f')
      line(495, 507, 492, 535, '#744534', 8)
      flakes(c, u, '#daa66388', 148)
      c.globalAlpha = 1
    }
  }
}

function grandson(c: Context, n: number, u: number, p: number) {
  const { line, path, oval, wash } = brush(c)
  if (n === 50) {
    rural(c)
    for (let i = 0; i < 4; i++) grave(c, 172 + i * 210, 394, 0.65, names[i + 1], u)
    grave(c, 830, 541, 1.13, '苦根', u)
    actor(c, 'old', 380, 271, 0.93, u, { mood: 'sad', bend: 0.54 * smooth(p) })
    hoe(c, 486, 441, 0.91, 1.4)
    fade(c, '#162942', 0.41)
    flakes(c, u, '#f2d29759', 296, true)
    return
  }
  if (n === 46) {
    rural(c)
    cottage(c, 649, 493, 1.35, 1)
    actor(c, 'old', 571, 223, 1.07, u, { right: [98, 184], bend: 0.1 })
    actor(c, 'grandson', 740, 393, 0.62, u, { left: [-102, 49], mood: 'happy' })
    fade(c, '#653525', 0.14)
    flakes(c, u, '#f4d984', 49)
    return
  }
  timber(c, true)
  if (n === 48) {
    actor(c, 'old', 400, 180, 1.59, u, { right: [136, 101], left: [54, 175], mood: 'sad' })
    const pour = smooth((u - 0.3) / 0.84) - smooth((u - 2.48) / 0.7)
    place(
      c,
      657,
      302,
      0.93,
      () => {
        path('M-53 -53 H53 L51 -21 C131 69 -126 99 -51 -21Z', '#6f3623', '#372023', 4)
        oval(0, -52, 56, 15, '#c78345')
        oval(0, -52, 45, 11, '#39241d')
        path('M-62 0 Q0 29 62 0', '', '#db8c51', 6)
      },
      pour * 2.56,
    )
    table(c, 471)
    oval(741, 575, 250, 73, '#301f1b')
    for (let j = 0; j < 22; j++)
      oval(742 + cos(j * 13) * 142, 563, 13, 37 + 20 * sin(j + u * 19), '#f37829', sin(j) * 0.34)
    path(
      'M536 428 Q562 573 737 568 Q915 573 938 428Z',
      wash(419, 572, '#425351', '#172831', '#a4421c'),
      dark,
      4,
    )
    oval(737, 428, 205, 53, '#182d34')
    oval(737, 428, 183, 44, '#be7839')
    for (let i = 0; i < 62; i++) {
      const x = 739 + sin(i * 33) * 154,
        y = 428 + cos(i * 17) * 22
      if (i / 74 < p) oval(x, y, 10, 6, i % 2 ? '#8e3821' : '#edaa50', i)
      if (pour > 0.74) {
        const r = (u * 2.3 + i * 0.218) % 1
        if (i < 13) oval(689 + 39 * r + 12 * sin(i), 337 + 91 * r * r, 10, 6, '#da9341', u * 5 + i)
      }
    }
    steam(c, 744, 402, u, 1.45)
  } else {
    const drop = smooth((p - 0.5) / 0.32)
    const scoop = (1 + sin(u * 8)) * 0.5 * (1 - drop)
    const lift = -64 * scoop
    actor(c, 'grandson', 602, 214 + 67 * drop, 1.91, u, {
      fever: true,
      mood: drop > 0.19 ? 'rest' : 'sad',
      left: [-48, 101 + lift / 1.91 + 26 * drop],
      right: [69, 69 - 29 * scoop + 47 * drop],
    })
    table(c, 464)
    bowl(c, 611, 379 + lift + 118 * drop, 1.72, drop < 0.5)
    const spoonX = 665 - 55 * scoop,
      spoonY = 371 - 109 * scoop + 119 * drop
    line(spoonX, spoonY, 756, 335 - 44 * scoop + 164 * drop, '#c69256', 11)
    oval(spoonX, spoonY, 20, 10, '#d09b61')
    if (scoop > 0.17) oval(spoonX, spoonY - 6, 9, 5, '#78321e')
    if (drop > 0.13)
      for (let j = 0; j < 16; j++)
        oval(602 + cos(j) * 238 * drop, 520 + sin(j * 10) * 33 * drop, 10, 6, '#78321e', j)
    lamp(c, 982, 487, u)
    fade(c, '#13202c', smooth((p - 0.59) / 0.4) * 0.89)
  }
}

function evening(c: Context, n: number, u: number, p: number) {
  const { path, line, oval, wash } = brush(c)
  if (n === 52) {
    rural(c, true)
    cottage(c, 313, 441, 0.91, 0, true)
    cottage(c, 1037, 404, 0.72, 0.2, true)
    actor(c, 'old', 668, 188, 1.42, u, { left: [-52, 130], right: [25, 133] })
    flakes(c, u, '#f5d4819a', 62)
    return
  }
  if (n === 53) {
    rural(c, true)
    actor(c, 'butcher', 430, 214, 1.09, u, { left: [-128, 135], coat: '#704632' })
    actor(c, 'old', 187, 209, 1.12, u, { right: [108, 133] })
    for (let i = 0; i < 5; i++) coin(c, 294 + 27 * smooth(p), 360 - i * 7, 0.75)
    // 牛市上交接缰绳。
    place(c, 884, 555, 1.26, () => buffalo(c, u * 0.18, 10 + u), 0)
    path('M321 359 Q550 521 1120 325', '', '#432720', 4)
    return
  }
  if (n === 54) {
    c.drawImage(hills, -155, 0)
    const sit = smooth((p - 0.32) / 0.41)
    const walk = 1 - sit
    path('M0 469 Q329 379 1280 488 V725 H0Z', wash(418, 720, '#8b863d', '#324636', '#172d31'))
    const ox = 675 + 90 * smooth(p / 0.7)
    place(c, ox, 532, 1.01, () => buffalo(c, min(u, 2.34) / (2 * beat), 11 + u))
    const man = 262 + 66 * smooth(p / 0.7)
    const head = 147 + 106 * sit + walk * 4 * sin(u * 8)
    path(
      'M' + (man + 136) + ' ' + (head + 154) + ' Q603 ' + (539 + 78 * sit) + ' ' + (ox + 186) + ' 354',
      '',
      '#5f3924',
      4,
    )
    place(
      c,
      man,
      head,
      1.11,
      () => {
        for (const side of [-1, 1]) {
          const kx = (94 + side * 20) * sit + (side * 32 + 14) * walk
          const ky = 261 * walk + (153 + side * 18) * sit
          const footX = side * (31 + 19 * sin(4.14 * u)) * walk + (124 + side * 25) * sit
          const footY = walk * (351 - 21 * max(0, side * cos(u * 4.14))) + 253 * sit
          line(31 * side, 161, kx, ky, '#233e4c', 48)
          line(kx, ky, footX, footY, '#223841', 38)
          oval(footX + 8, footY + 5, 28, 10, '#875132')
        }
        portrait(c, 0, u, 'happy', '#345465', 2)
        line(-54, 78, -82, 141, '#345465', 34)
        line(-82, 141, -51, 203, '#29404a', 28)
        oval(-48, 210, 14, 16, '#aa6840')
        line(49, 83, 91, 131, '#345465', 37)
        line(91, 131, 134, 153, '#a7643c', 22)
        oval(134, 153, 15, 13, '#ce8853')
      },
      -0.09 * sit,
    )
    foreground(c, u, true)
    return
  }
  if (n === 55) {
    opening(c, cut + 0.21 + p * 5.52)
    return
  }
  if (n === 56) {
    distant(c, silence + 2.29 + u * 0.48)
    // 近处田埂上回望的两个背影。
    for (const x of [113, 1171]) {
      oval(x, 684, 177, 258, '#162d36')
      oval(x, 382, 84, 101, '#15232a')
      path('M' + (x - 177) + ' 365 l166 -117 186 117Z', '#4e422a')
      line(x - 158, 364, x + 159, 364, '#887040', 6)
    }
    return
  }
  if (n === 57) {
    const dusk = smooth((p - 0.49) / 0.51)
    c.drawImage(hills, -178, 0)
    team(c, u + 21, 391 + 387 * p, 524, 0.89)
    fade(c, p < 0.5 ? '#f9b34f' : '#082d49', p < 0.5 ? 0.48 * (1 - 2 * p) : 0.78 * dusk)
    c.globalAlpha = dusk
    for (let j = 0; j < 43; j++) oval((j * 357) % 1280, 17 + sin(j * 4.7) ** 2 * 145, 1.6, 1.6, '#ffe4a9')
    for (const x of [128, 212, 254, 1064, 1101, 1183]) block(c, x, 334, 9, 11, '#ffb95d')
    c.globalAlpha = 1
    foreground(c, u, false)
    return
  }
  // 书封升起，随后回到田野。
  if (n === 58) {
    c.drawImage(hills, -97, 0)
    fade(c, '#1f2b30', 0.65)
    const rise = smooth(p * 2.2)
    place(
      c,
      640,
      320 + 93 * (1 - rise),
      0.87 + 0.13 * rise,
      () => {
        block(c, -187, -241, 399, 519, '#0f202698')
        block(c, -198, -257, 398, 515, '#873524')
        block(c, -182, -266, 394, 515, '#f4db9e')
        block(c, -177, -272, 392, 511, '#efcf90')
        block(c, -201, -257, 396, 514, '#bd4928')
        block(c, -201, -257, 27, 514, '#793027')
        c.strokeStyle = '#f8cb80'
        c.lineWidth = 2
        c.strokeRect(-157, -240, 335, 477)
        oval(6, -80, 113, 112, '#f5d899')
        label(c, '活着', 6, -47, 97, '#57271e')
        label(c, '余 华', 8, 104, 44, '#ffe9b7')
        path('M-156 207 Q-68 112 4 187 Q82 128 177 199 V236 H-156Z', '#793428')
      },
      -0.08 * (1 - rise),
    )
    return
  }
  c.drawImage(hills, -168 - (n === 60 ? 26 : 0) - u * 4, 0)
  const walkTime = tau * 4 + (n === 60 ? score[59].frame / 30 - score[58].frame / 30 : 0) + u
  const center = n === 59 ? 440 + 57 * u : 631 + 31 * u
  team(c, walkTime, center, n === 59 ? 523 : 490, n === 59 ? 0.91 : 0.56 - 0.19 * smooth(p))
  for (let i = 0; i < 290; i++) {
    const x = 813 + sin(i * 23) * 175,
      y = 355 + ((i * 31) % 238)
    line(x, y, x + 22 + 13 * sin(u * 3 + i), y, '#ffcc7475', 1.3)
  }
  foreground(c, u, false)
  if (n === 60) fade(c, '#0b1e24', smooth((p - 0.71) / 0.29))
}

function sequence(c: Context, t: number) {
  const frameNumber = Math.round(t * 30)
  const index = score.findLastIndex((item) => item.frame <= frameNumber)
  const n = index + 1
  const u = max(0, t - score[index].frame / 30)
  const length = ((score[n]?.frame ?? duration * 30) - score[index].frame) / 30
  const p = min(1, u / length)
  // 运镜以画面中部为锚点。小幅推进，换场时保留字幕安全区。
  const zoom = 1 + 0.063 * (n % 3 === 0 ? 1 - p : p)
  c.translate(640, 343)
  c.scale(zoom, zoom)
  c.translate(-640, -343)
  if (n <= 17) ruin(c, n, u, p)
  else if (n <= 22) war(c, n, u, p)
  else if (n <= 31 || n === 51) homecoming(c, n, u, p)
  else if (n <= 35 || n === 41 || n === 42) hospital(c, n, u, p)
  else if (n <= 43 || n === 47) kin(c, n, u, p)
  else if (n <= 45) building(c, n, u, p)
  else if (n <= 50) grandson(c, n, u, p)
  else evening(c, n, u, p)
  if ([8, 14, 17, 22, 25, 31, 35, 38, 43, 45, 49, 50, 58].includes(n))
    fade(c, '#0f1f2a', smooth((p - 0.88) / 0.12) * 0.75)
}
