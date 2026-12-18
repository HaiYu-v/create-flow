import { makeScene2D, Node } from '@motion-canvas/2d'
import { createSignal, linear } from '@motion-canvas/core'

const beat = 60 / 79
const onset = (n: number) => Math.round((0.03 + n * beat) * 30) / 30
const [cut, memory, silence, graves, past] = [6, 18, 22, 28, 34].map(onset)
const sameName = cut + 6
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
  yield* time(30, 30, linear)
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
function portrait(c: Context, id: number, t: number) {
  const { oval, line, path, wash } = brush(c)
  const lady = id === 1 || id === 2
  const child = id === 3 || id === 5
  const colors = ['#ccd0c3', '#53616b', '#b65439', '#586f75', '#34474b', '#ac753d']
  const cloth = colors[id]
  const hair = '#222327'
  const skin = id === 4 ? '#ac5835' : '#dc8553'
  const light = id === 4 ? '#d3834c' : '#ffc688'
  const breadth = id === 4 ? 1.16 : lady ? 0.91 : 1
  c.save()
  c.scale(breadth, 1)
  path(
    'M-87 178 L-77 92 Q-76 66 -55 57 L-18 44 L18 44 L55 57 Q76 66 77 92 L87 178Z',
    wash(48, 178, cloth, id === 0 ? '#929e9a' : '#172e34'),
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
    path('M-31 -41 Q-13 -58 15 -54 L3 -48 L26 -48 Q5 -37 -31 -41', '#444244')
  }
  const blink = 1 - smooth((0.074 - Math.abs(((t + 0.42 * id) % 3.3) - 1.7)) / 0.05)
  for (const side of [-1, 1]) {
    c.save()
    c.translate(side * 16, 0)
    path('M-9 1 Q-2 -4 8 0', '', hair, 1.7)
    oval(1, 1, child ? 3.6 : 2.8, blink * (child ? 4.2 : 3.6), hair)
    line(-8, -9, 7, -10 + side * 1.6, hair, lady ? 2.1 : 3.4)
    c.restore()
  }
  path('M-1 2 L-5 14 L2 15 M-10 22 Q1 28 12 21', '', '#94472f', 2.1)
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
  else estate(c, t - past)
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
