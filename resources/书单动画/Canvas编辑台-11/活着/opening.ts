import {makeScene2D, Node} from '@motion-canvas/2d'
import {createSignal, linear} from '@motion-canvas/core'

const closeUp = false
const lengthSec = closeUp ? 149 / 30 : 151 / 30
const beat = 60 / 79
const ink = '#201f20'
const {sin, cos, PI} = Math

function randomSource(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function paper() {
  const sheet = document.createElement('canvas')
  sheet.width = 1920
  sheet.height = 1080
  const brush = sheet.getContext('2d')!
  const pixels = brush.createImageData(sheet.width, sheet.height)
  const random = randomSource(61)
  for (let index = 0; index < pixels.data.length; index += 4) {
    const tone = random() > .5 ? 250 : 18
    pixels.data.fill(tone, index, index + 3)
    pixels.data[index + 3] = random() * 27
  }
  brush.putImageData(pixels, 0, 0)
  for (let index = 0; index < 14000; index++) {
    brush.fillStyle = random() < .5 ? '#ffefbd14' : '#48251114'
    brush.fillRect(random()*1920, random()*1080, random()*8, random()*1.8)
  }
  return sheet
}

const texture = paper()
type Paint = string | CanvasGradient
function paint(context: CanvasRenderingContext2D, seconds: number) {
  const random = randomSource(985)
  const phase = (seconds + (closeUp ? 0 : .28)) * PI / beat
  const progress = seconds / lengthSec
  const oscillation = sin(phase * 2)
  const shape = (path: string, fill: Paint, width = 0) => {
    const outline = new Path2D(path)
    if (width) {
      context.strokeStyle = fill
      context.lineWidth = width
      context.stroke(outline)
    } else {
      context.fillStyle = fill
      context.fill(outline)
    }
  }
  const oval = (left: number, top: number, radius: number, height: number, color: Paint, angle = 0) => {
    context.fillStyle = color
    context.beginPath()
    context.ellipse(left, top, radius, height, angle, 0, PI*2)
    context.fill()
  }
  const gradient = (from: number, to: number, colors: string[], across = false) => {
    const fill = across ? context.createLinearGradient(from,0,to,0) : context.createLinearGradient(0,from,0,to)
    colors.forEach((color,index) => fill.addColorStop(index / (colors.length-1),color))
    return fill
  }
  function layer(left: number, top: number, scale: number, angle: number, draw: () => void) {
    context.save()
    context.translate(left,top)
    context.rotate(angle)
    context.scale(scale,scale)
    draw()
    context.restore()
  }
  function light(left: number, top: number, radius: number, color: string) {
    const glow = context.createRadialGradient(left,top,0,left,top,radius)
    glow.addColorStop(0,color)
    glow.addColorStop(1,'#ffca7200')
    oval(left,top,radius,radius,glow)
  }
  context.save()
  context.translate(-640,-360)
  context.lineJoin = 'round'
  context.lineCap = 'round'
  context.fillStyle = gradient(0,475,['#b85836','#eca35c','#ffda8e','#ffedbe'])
  context.fillRect(0,0,1280,720)
  const sun = closeUp ? 221 : 798
  const horizon = closeUp ? 346 : 405
  light(sun,244,460,'#fff3aeed')
  oval(sun,243,closeUp ? 129 : 94,closeUp ? 129 : 94,'#fff8d0')
  for (let index = 0; index < 110; index++) {
    const left = random()*1570 - 180 - seconds*6
    const top = random()*298
    oval(left,top,random()*142,random()*2.8,'#ffebae27',-.03)
  }
  function mountain(base: number, rise: number, color: string, offset: number) {
    let outline = 'M-80 500'
    for (let left = -80; left < 1410; left += 3) {
      const sample = left + offset
      const top = base - rise*(.46 + .26*sin(sample/133) + .16*sin(sample/49) + .07*sin(sample/17) + .033*cos(sample/7) + .05*random())
      outline += 'L'+left+' '+top
    }
    shape(outline + 'V500Z',color)
  }
  layer(-progress*14, horizon-405,1,0,()=>{
    mountain(352,127,'#b65e394f',420)
    mountain(378,102,'#a65638a1',-214)
    mountain(395,68,'#814333bd',63)
    for (let index=0;index<230;index++) {
      oval(random()*1310,344+random()*55,random()*119,random()*3,'#ffe09f1f')
    }
    for (let index=0;index<170;index++) {
      const left=random()*1380
      const size = (1+sin(left/83)) * 13*random()+3
      oval(left,400-size/2,size*.45,size,'#693b2ed9')
    }
    for (let index=0;index<24;index++) {
      const left=70+random()*438
      layer(left,403,random()*.68+.24,0,()=>{
        shape('M-32 0V-29L-9 -45H26L39 -25V0Z','#ffd38d')
        shape('M-32 0V-26L-12 -44L2 -25V0Z M11 -21H16V-13H11Z M25 -22H32V0H25Z','#753e30')
        shape('M-43 -24Q-33 -22 -15 -49L25 -48Q39 -26 47 -26L41 -21L-1 -23L-14 -41L-30 -22Z','#4e302a')
      })
    }
    for (let index=0;index<45;index++) {
      const left=50+random()*430
      const top=386-random()*36
      shape('M'+left+' 406l-3 -'+(406-top),'#643528',2)
      oval(left-3,top,random()*9+3,random()*16+6,'#673b30')
    }
  })
  context.fillStyle = gradient(horizon,690,['#ffdc8b','#e49151','#914933','#372527'])
  context.fillRect(0,horizon,1280,720-horizon)
  for (let index=0;index<850;index++) {
    const top = random()*242
    const left = random()*1400-60
    const glow = Math.abs(left-sun) < 30+random()*top*.97
    oval(left+sin(seconds*2+index)*5,horizon+top,random()*46+.1,.28+random()*(.3+top*.011),glow ? '#fff2b6bf' : random()<.6?'#8b4a362e':'#fff6cb42')
  }
  light(sun,396,204,'#ffe0806e')

  function buffalo() {
    const coat = gradient(-83,16,['#76422c','#3d2a25','#231e1c',ink])
    shape('M72 -63C111 -66 90 -9 114 -2Q130 4 124 19Q100 12 100 -3Q95 -55 72 -59',ink)
    for (let leg=0;leg<4;leg++) {
      const rear=leg%2
      const stride=phase+leg*PI/2+rear*.55
      const lift=Math.max(0,cos(stride))
      layer(rear?58:-46,-6,1,sin(stride)*.32,()=>{
        const shin=rear?11:-2
        shape(rear?'M-20 -30Q-26 -7 4 21L19 23Q14 2 19 -22Z':'M-17 -29Q-14 -5 -9 22L6 24Q12 -4 15 -23Z',ink)
        layer(shin,19,1,-lift*.64,()=>{
          shape('M-9 -4Q-7 17 -7 31L-15 40L1 40Q3 24 8 -2Z',ink)
        })
      })
    }
    layer(0,oscillation*2,1,0,()=>{
      shape('M-119 -36Q-86 -72 -61 -75Q-39 -77 -21 -70C11 -68 64 -91 81 -61Q95 -36 68 3Q44 -6 26 4Q-4 23 -60 -2L-96 -7Z',coat)
      shape('M-105 -50Q-73 -83 -29 -72L-47 -70Q-75 -71 -105 -50M7 -72Q71 -89 81 -60Q64 -78 7 -72','#ffb84e')
      layer(-97,-35,1,.09*oscillation,()=>{
        shape('M3 -16Q-24 -27 -39 -5L-64 23Q-67 37 -51 39L-21 25L16 15Z',ink)
        shape('M-28 -12Q-58 -18 -63 -53Q-69 -17 -32 -4M-18 -11Q6 -14 19 -52Q26 -11 -15 0',ink)
        shape('M-17 -3Q6 -12 13 5Q2 12 -17 -3','#533025')
        oval(-37,4,2,1.5,'#f3b465')
        shape('M-60 18L-45 37','#b9582f',2)
      })
      shape('M-72 -67Q-100 -16 -80 4','#b43120',6)
      layer(-80,3,1.05,.22*sin(phase),()=>{
        shape('M-4 0H4L8 15H-8Z','#c78c40')
        shape('M-5 6H5M-7 13H7','#ffe093',1.4)
        oval(0,16,2,3,ink)
      })
    })
  }
  function flock() {
    for (let index=0;index<6;index++) {
      const wing=sin(6*seconds+index*2)
      layer(737+seconds*78-index*46,217-seconds*19+sin(index*2)*28+sin(seconds+index)*9,.56+index*.075, -.12,()=>{
        shape('M-25 '+(-17*wing)+'Q-15 '+(-15*wing-7)+' 0 -1Q10 '+(-15*wing-7)+' 23 '+(-17*wing)+'Q12 '+(-12*wing-3)+' 0 5Q-14 '+(-12*wing-2)+' -25 '+(-17*wing), '#392924')
        shape('M-8 2Q3 -2 15 2L0 5Z','#392924')
      })
    }
  }
  function reeds(front: boolean) {
    for (let index=0;index<(front?150:590);index++) {
      const left=random()*1540-120-progress*(front?111:24)
      const root=front?742:574+random()*24
      const size=front?65+random()*234*(Math.abs(left-640)/640)**2:random()*34
      const wind = (sin(seconds*2+left*.008)*.12+.19+random()*.36)*size
      const top = root-size
      const color=front?'#191b1c':'#352420'
      const end=left+wind
      shape('M'+left+' '+root+'Q'+(left+wind*.42)+' '+(root-size*.75)+' '+end+' '+top,color,front?2:1)
      if (front) {
        oval(end+9,top-10,4,28,color,.69)
        shape('M'+left+' '+root+'q-9 -83 -60 -135q49 19 60 135',color)
      }
    }
  }
  function title() {
    context.textAlign='center'
    context.textBaseline='middle'
    context.font='bold 137px KaiTi,serif'
    for (let index=0;index<2;index++) {
      context.globalAlpha=Math.min(1,Math.max(0,(lengthSec-seconds)*1.7))
      context.fillStyle='#31211b'
      context.fillText('活着'[index],225+index*126,171+index*16+(1-context.globalAlpha)*14)
    }
    context.fillStyle='#99281c'
    context.fillRect(429,166,27,53)
    context.font='22px KaiTi'
    context.fillStyle='#ffe2a4'
    context.fillText('余',442,181)
    context.fillText('华',442,205)
    context.globalAlpha=1
  }
  if (!closeUp) {
    flock()
    shape('M0 455L381 425L0 447M1280 413L859 446L1280 427M0 478L569 454L0 501M1280 521L829 509L1280 499','#673123')
    shape('M0 574Q213 558 542 574T1280 563V720H0Z',gradient(559,695,['#503120','#251f1f','#191a1b']))
    reeds(false)
    const center=1010-seconds*52
    layer(center,503,1.29,0,buffalo)
    shape('M'+(center-185)+' '+(500-oscillation*3)+'Q'+(center+64)+' 540 1352 488','#3d2923',2.4)
    title()
    reeds(true)
  } else {
    bell()
  }
  function bell() {
    const angle = .235*sin(phase-.6)+.042*sin(3*phase)
    const vertical = oscillation*10
    const red = gradient(0,100,['#ea5b25','#ad2d18','#691917'])
    layer(0,vertical,1,0,()=>{
      shape('M434 -45Q468 72 405 177Q364 249 431 309Q495 386 672 286L761 212Q933 331 1330 360V-100Z', gradient(0,350,['#281d1d','#47302a','#241e21','#17191b']))
      shape('M432 -40Q458 66 391 178Q356 274 460 335Q343 281 375 178Q449 47 418 -45','#ffc868')
      shape('M384 194Q397 167 445 191Q424 241 386 228Q379 219 384 194','#1b1718')
      shape('M385 208Q401 177 440 196Q400 169 385 208','#ffa051')
      shape('M388 284Q419 342 550 289Q431 327 388 284','#976044')
      shape('M485 1Q481 191 629 308L651 298Q515 175 510 0Z','#902e1e')
      shape('M488 1Q483 183 634 304','#f57434',4)
      shape('M894 -60Q824 84 796 227Q928 351 1350 379','#52191a',38)
      shape('M891 -60Q818 99 798 222Q951 352 1350 370',red,28)
      shape('M879 -60Q807 95 787 223Q941 358 1350 381','#fc8634',3)
      context.setLineDash([3,7])
      shape('M885 -60Q815 99 792 222Q946 360 1350 376','#50171b',9)
      context.setLineDash([])
      for(let index=0;index<1200;index++) {
        const left=903+random()*400
        const top=random()*210
        shape('M'+left+' '+top+'q10 14 33 18','#ffae6710',.8)
      }
      layer(804,226,1,angle,()=>{
        shape('M0 0Q-26 46 2 73Q22 50 0 0','#511b1b',21)
        shape('M0 0Q-26 46 2 73Q22 50 0 0',red,12)
        shape('M-31 113V85C-31 40 32 40 32 84V115H15V84C15 65 -13 65 -13 85V113Z','#c58443')
        shape('M-25 106V84Q-24 60 -6 60','#ffdc83',4)
        const brass=gradient(-116,105,['#8b4723','#ffcb66','#c58938','#80401e','#472921','#2c1e1e','#774324'],true)
        shape('M-123 291C-88 239 -101 145 -61 116Q-4 75 58 111C104 137 91 225 126 278L128 300L-122 311Z',brass)
        shape('M-99 242Q-107 105 -22 104Q-87 125 -99 242','#ffe697')
        shape('M-80 144Q-7 114 82 137M-109 263Q-17 237 111 253','#5a311e',7)
        shape('M-82 140Q-7 110 80 133M-108 259Q-17 233 109 249','#e7a856',2.5)
        for (let index=0;index<1700;index++) {
          const left=random()*161-80
          const top=143+random()*113
          oval(left,top,.3+random()*2,random()*1.4,random()<.5?'#28181757':'#fee19038')
        }
        oval(2,299,126,30,'#e39746',-.045)
        oval(3,301,119,24,'#271817',-.045)
        layer(0,289,1,-angle*2.9,()=>{
          shape('M-9 -5H11L15 52H-17Z','#38211a')
          oval(0,50,21,16,brass)
          oval(-12,49,4,8,'#f5b65e')
        })
        shape('M-124 298Q-120 253 116 281Q27 218 -112 272Z',brass)
        shape('M-119 291Q-60 258 110 278','#ffcb73',3)
      })
      for(let index=0;index<6;index++) {
        oval(800+sin(index)*11,228+index*5,26,8,index%2?'#a82d1b':'#da421c',.32*index)
      }
    })
    light(238,234,400,'#fff4b195')
  }
  for (let index=0;index<95;index++) {
    const left=(random()*1450+seconds*(closeUp?38:16))%1450
    const top=random()*720-seconds*11+sin(index+seconds)*12
    oval(left,top,random()*(closeUp?5:2),random()*(closeUp?3:1.4),'#fff4be80',index+seconds)
  }
  context.fillStyle=gradient(530,720,['#18161900','#19161cb3','#11151ae8'])
  context.fillRect(0,530,1280,190)
  context.drawImage(texture,0,0,1280,720)
  context.restore()
}

export default makeScene2D(function* (view) {
  const clock = createSignal(0)
  class Illustration extends Node {
    protected draw(context: CanvasRenderingContext2D) {
      context.save()
      context.scale(view.width()/1280,view.height()/720)
      paint(context,clock())
      context.restore()
    }
  }
  view.add(new Illustration())
  yield* clock(lengthSec,lengthSec,linear)
})
