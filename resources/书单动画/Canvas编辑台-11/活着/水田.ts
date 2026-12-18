export type Brush = CanvasRenderingContext2D
type Paint = string | CanvasGradient
const {sin, cos, PI, max, min} = Math
export const beat = 60 / 79
const ink = '#152835'
const amber = '#ffc278'
export {ink, amber, smooth, randomSource, paper, wash, fill, line, oval, landscape, grain, reeds}

function smooth(x: number) {
  const u = min(1, max(0, x))
  return u * u * (3 - 2 * u)
}

function randomSource(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function paper(w: number, h: number) {
  const sheet = document.createElement('canvas')
  sheet.width = w
  sheet.height = h
  const c = sheet.getContext('2d')!
  c.lineCap = c.lineJoin = 'round'
  return c
}

function wash(c: Brush, y: number, bottom: number, ...tones: string[]) {
  const g = c.createLinearGradient(0, y, 0, bottom)
  tones.forEach((color, i) => g.addColorStop(i / (tones.length - 1), color))
  return g
}

function fill(c: Brush, color: Paint, d: string) {
  c.fillStyle = color
  c.fill(new Path2D(d))
}

function line(c: Brush, color: Paint, width: number, d: string) {
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke(new Path2D(d))
}

function oval(c: Brush, color: Paint, x: number, y: number, rx: number, ry: number, angle = 0) {
  c.fillStyle = color
  c.beginPath()
  c.ellipse(x, y, rx, ry, angle, 0, PI * 2)
  c.fill()
}

// 粉墙、瓦脊和沿河的窗灯
function house(c: Brush, x: number, y: number, s: number, brick: boolean) {
  c.save()
  c.translate(x, y)
  c.scale(s, s)
  fill(c, brick ? '#bf7653' : '#ffe3ad', 'M0 0V-41L18 -58L37 -41V0Z')
  fill(c, brick ? '#784846' : '#ae795a', 'M37 -41H96V0H37Z')
  fill(c, '#38404a', 'M-7 -39L17 -63Q48 -60 78 -63L101 -39H35L17 -58L2 -39Z')
  line(c, '#ffbc77', 1.7, 'M-6 -39L17 -63H77')
  for (let i = 0; i < 13; i++) line(c, '#784f48', 1, `M${20 + i*4.8} -61l18 20`)
  fill(c, '#563e3c', 'M12 0V-22H23V0M14 -36v-8h7v8M47 -11v-15h10v15M72 -11v-15h10v15')
  fill(c, amber, 'M73 -23h3v9h-3M78 -23h3v9h-3')
  c.restore()
}

function village(c: Brush) {
  const rand = randomSource(118)
  function tree(x: number, y: number, h: number, w: number, tone: string) {
    c.fillStyle = tone
    c.fillRect(x-1.5, y-h*.8, 3, h*.8)
    for (let i=0; i<50; i++) {
      const u = rand()
      const dx = (rand()-.5)*w*Math.sqrt(u)
      oval(c, tone, x+dx, y-h+u*h*.76, 2+rand()*w*.16, 2+rand()*h*.10)
    }
  }
  for (let i=0; i<130; i++) {
    const x = rand()*1600-160
    tree(x, 351, 12+rand()*42, 30, '#966353')
  }
  for (const x of [-30,65,124,184,737,780,892,930,1098,1170,1250,1362]) {
    tree(x, 356, rand()*65+54, 16+rand()*24, '#505052')
  }
  for (const x of [-18,56,148,218,536,640,695,832,900,1044,1150,1224,1324]) {
    house(c, x, 355, .46 + .47*rand(), rand()>.6)
  }
  for (let i=0; i<90; i++) {
    const x = rand()*1600-160
    tree(x, 360, 4+rand()*17, 44, '#584948')
  }
  for (const x of [961, 964, 1013, 1080, 1091]) tree(cos(x)*9+x, 364, 105+rand()*61, 32, '#394249')
  line(c, '#49404a', 3, 'M1129 354l1 -169M1119 192h22M789 350l1 -110M782 247h16M572 349v-77')
  line(c, '#5c4943', 1, 'M572 273Q678 307 790 246Q964 270 1130 191Q1294 224 1460 142M790 252Q935 282 1130 198Q1280 241 1460 151')
}

// 底色与静态景物只画一次，镜头移动时保留纸上的笔触。
let villagePlate: HTMLCanvasElement | undefined
function landscape() {
  if(villagePlate) return villagePlate
  const c = paper(1600, 920)
  const rand = randomSource(762)
  c.translate(160, 140)
  c.fillStyle = wash(c, -110, 348, '#60566b', '#be6256', '#fc8956', '#ffcb7c', '#ffe29b')
  c.fillRect(-160, -140, 1600, 920)
  const halo = c.createRadialGradient(365,192,46,365,192,325)
  halo.addColorStop(0,'#fff3a9af')
  halo.addColorStop(1,'#ff9a4300')
  c.fillStyle = halo
  c.fillRect(-160,-140,1600,510)
  oval(c, '#fff8c7', 365,192,67,67)
  for (let i=0; i<37; i++) {
    const x = rand()*1600-160
    const y = rand()*286-36
    for (let j=0; j<21; j++) {
      oval(c, y<130 ? '#ffbd811a':'#ffe7982e', x+rand()*180-90, y+rand()*12, 10+rand()*87, rand()*2.6, -.025)
    }
  }
  // 远山，层间以薄雾隔开
  for (let layer=0; layer<3; layer++) {
    let height = 0
    const ridge = new Path2D('M-160 371')
    for (let x=-160; x<=1440; x+=2) {
      height = .93*height+3*(rand()-.5)
      const y = 215 + 46*layer + 37*cos(x*.009+layer*4-3) + 9*sin(.038*x+layer) + height
      ridge.lineTo(x, y + 73*Math.exp(-((x-354)**2)/43000))
    }
    ridge.lineTo(1440, 371)
    c.fillStyle = wash(c, 180+53*layer, 345+layer*14, ['#c66a51','#a05950','#765054'][layer], '#ffbb77')
    c.fill(ridge)
  }
  village(c)
  c.fillStyle = wash(c, 357, 740, '#ffc071','#de7950','#884748','#322f43','#132632')
  c.fillRect(-160,357,1600,430)
  for (let i=0; i<2900; i++) {
    const u = rand()
    const y = 357+u*340
    const x = rand()*1600-160
    oval(c, rand()<.6 ? '#ffe6a52b':'#2e344a36', x, y, 2+rand()*36, .16+u*.9)
  }
  for (let i=0; i<640; i++) {
    const u = rand()
    const y = 358+u*224
    const dx = (rand()+rand()-1)*(77+160*u)
    oval(c, u<.54 ? '#fff7b8af':'#ffab5c87', 365+dx,y,2+rand()*26,.22+rand()*1.15)
  }
  const banks = [
    'M-160 354Q132 355 248 371Q302 382 -160 394L-160 385Q419 376 -160 363Z',
    'M1440 352Q650 362 469 390Q405 400 1440 422V408Q578 399 530 391Q748 373 1440 374Z',
    'M-160 407Q380 396 249 435Q166 455 -160 485V463Q558 389 -160 415Z',
    'M1440 430Q956 417 695 450Q974 430 1440 458Z',
    'M-160 693Q267 578 710 605Q279 589 -160 637Z',
    'M1440 530Q1279 512 1022 580Q1266 544 1440 579Z'
  ]
  banks.forEach((d,i) => {
    line(c,'#ffb961', 2,d)
    fill(c,i<2 ? '#885142':i<4 ? '#593d3c':'#212e37',d)
  })
  for (const side of [-1,1]) {
    for (let j=0; j<1150; j++) {
      const x = side<0 ? rand()*485-160 : 794+rand()*663
      const y = (side<0 ? 407:389)+rand()*24+(side<0 ? -x*.055 : (x-820)*.013)
      const h = 1+rand()*9
      line(c,rand()<.24?'#ffba55':'#744332',1.2,`M${x} ${y}l${rand()*7-4} -${h}`)
    }
  }
  villagePlate=c.canvas
  return villagePlate
}

function grain() {
  const c = paper(1280,720)
  const rand = randomSource(266)
  const layer = c.createImageData(1280,720)
  for (let i=0; i<layer.data.length; i+=4) {
    const v = rand()<.5 ? 0 : 255
    layer.data[i] = layer.data[i+1] = layer.data[i+2] = v
    layer.data[i+3] = 25*rand()**2
  }
  c.putImageData(layer,0,0)
  for (let i=0; i<7400; i++) {
    oval(c,rand()<.5?'#ffdeb414':'#160e1c11',rand()*1280,rand()*720,rand()*3,.42,rand()*PI)
  }
  return c.canvas
}

function reeds(c: Brush, time: number, side: number) {
  const rand = randomSource(side===1?336:42)
  c.save()
  c.translate(side===1?0:1280, 732)
  c.scale(side,1)
  for (let i=0; i<92; i++) {
    const x = rand()*365-105
    const h = (70+rand()*320)*max(.16,(225-x)/292)
    const tilt = rand()*134-61+sin(time*1.9+i*.21)*h*.048
    const color = i<26 ? '#613d36':i<56 ? '#27303a':'#102431'
    c.save()
    c.translate(x,0)
    line(c,color,2.4,`M0 0Q${tilt*.3} ${-h*.64} ${tilt} ${-h}`)
    for(const facing of [-1,1]) {
      const y = -h*(rand()*.4+.14)
      fill(c,color,`M${-tilt*y/h*.72} ${y} q${facing*25} -70 ${facing*106} -92 q${-facing*57} 12 ${-facing*106} 101`)
    }
    if (i%3===0) {
      const a = tilt/h+.4
      oval(c, i<27 ? '#ffc177':'#ac6240', tilt,-h,5,37,a)
      for(let j=0;j<22;j++) {
        const u = rand()*60-30
        oval(c, '#ffd183a8',tilt+sin(a)*u+rand()*11-6,-h-cos(a)*u,1,rand()*12,a+rand()*.55)
      }
    }
    c.restore()
  }
  c.restore()
}
