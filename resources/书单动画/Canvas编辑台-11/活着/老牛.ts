import {type Brush, beat, ink, amber, smooth, wash, fill, line, oval} from './水田'
const {sin, cos, PI, max} = Math

// 人和牛都朝局部坐标的左侧前进。支撑期抵消身体的位移，摆动期迈向下一落点。
export function step(phase: number, lift: number, stride = 70) {
  const u = phase - Math.floor(phase)
  const swing = max(0,(u-.62)/.38)
  const offset = u <= .62 ? u-.31 : .31-.62*smooth(swing)
  return {x: stride*offset, y: -lift*sin(PI*swing)}
}

function leg(c: Brush, x: number, phase: number, hind: boolean, far: boolean, stride:number) {
  const foot = step(phase,17,stride)
  const knee = foot.x*.46 + (hind ? 9 : -6) + foot.y*.25
  const ankle = foot.x + (hind ? 4 : 0)
  const shade = far ? '#17222c' : '#2c3039'
  c.save()
  c.translate(x,0)
  fill(c,shade,`M-23 -130 Q-31 -95 ${knee-10} -61 L${ankle-6} ${foot.y-12}
    l13 1 L${knee+10} -55 Q${knee+7} -74 23 -109 L26 -137 Z`)
  line(c,far?'#8a5543':'#ca7850',1.5,`M${knee-10} -61L${ankle-6} ${foot.y-12}`)
  c.translate(ankle,foot.y)
  fill(c,'#141e28','M-6 -17L7 -14L9 -1Q1 3 -14 0Q-13 -7 -6 -17')
  line(c,'#ab694c',1,'M-13 -4L-9 -12')
  c.restore()
}

function oxHead(c: Brush,t: number) {
  const nod = smooth((t-7.6)/.68)-smooth((t-8.45)/1.1)
  const angle = -.039*cos(PI*t/beat)-.17*nod
  c.save()
  c.translate(-232,-165+sin(t*PI/beat)*3+nod*6)
  c.rotate(angle)
  // 远角、额头、口鼻
  fill(c,'#513b37','M-23 -18Q-54 -34 -55 -62Q-55 -83 -39 -99Q-50 -67 -35 -55L1 -32Z')
  line(c,amber,1.8,'M-23 -18Q-54 -34 -55 -62Q-55 -83 -39 -99')
  fill(c,wash(c,-42,70,'#915544','#3c3540','#202934'),
    'M-26 -31Q-9 -48 17 -35L49 -13Q45 14 20 32Q10 57 -28 65L-56 77Q-79 79 -80 65L-73 50L-46 14L-41 -10Z')
  fill(c,'#bc7052','M-45 15L-40 -12Q-23 -47 -4 -35L-21 -29L-7 -27L-29 -21L-38 2L-34 4L-45 10L-53 31L-70 49Z')
  line(c,'#ffcb78',2,'M-76 54L-45 12L-41 -9Q-29 -36 -7 -37')
  fill(c,'#212932','M-22 23Q-6 14 1 10L18 -13L26 11Q23 42 -28 58L-48 58Q-5 45 -6 26Z')
  fill(c,'#875348','M-77 49Q-59 39 -45 51Q-33 64 -52 73Q-85 87 -83 61Z')
  fill(c,'#b97355','M-83 62Q-82 43 -61 46L-48 51L-62 50Z')
  oval(c,'#221f27',-66,55,7,4,-.37)
  line(c,'#ef9d68',1.4,'M-75 55Q-66 46 -58 54')
  line(c,'#181f29',2.7,'M-79 70Q-68 74 -45 63')
  line(c,'#f9ac69',1,'M-77 74Q-67 77 -57 72')
  // 眼窝和瞬膜
  const open = 1-.96*max(0,1-Math.abs(t-8.27)/.14)
  fill(c,'#78483e','M-42 3Q-28 -15 -9 1L-21 -2L-10 5Q-21 1 -36 11Z')
  oval(c,'#100f19',-27,6,8,5*open,-.16)
  oval(c,'#ffb956',-29,6,3.1,3.1*open)
  oval(c,'#1a151a',-30,6,2,2.9*open)
  oval(c,'#fff9ce',-28,5,1.3,1.2*open)
  line(c,'#271e25',1.9,`M-36 8Q-30 ${5-10*open} -16 4`)
  line(c,'#bc7958',.9,'M-32 13Q-20 11 -16 7M-12 6l8 1M-11 9l6 2M-49 35l-8 7')
  // 耳朵随头摆动
  c.save()
  c.translate(17,-13)
  c.rotate(.1*sin(t*4)-.46*Math.exp(-(((t-8.92)*7)**2)))
  fill(c,'#212533','M-5 8Q34 -11 70 11Q35 40 15 22Z')
  fill(c,'#784742','M8 9Q39 -4 61 12Q42 9 23 18L32 12Z')
  line(c,'#f6ab70',1.3,'M13 4Q31 -9 69 11')
  c.restore()
  // 月牙角的生长纹
  const horn = 'M-5 -23Q-4 -40 22 -43C54 -46 87 -62 97 -104Q112 -51 54 -25Q1 0 -5 -23'
  fill(c,wash(c,-103,-12,'#231e2b','#74514a','#d99560','#57403a'),horn)
  line(c,'#ffda87',2,'M-4 -29Q2 -40 23 -43C54 -46 87 -62 97 -104')
  c.save()
  c.clip(new Path2D(horn))
  for(let i=0;i<16;i++) {
    const x = 4+i*4.5
    const y = -41-.0042*x*x
    line(c,'#4f322e9c',1.2,`M${x} ${y}q-3 10 7 ${23-x*.117}`)
  }
  c.restore()
  // 麻绳和铜鼻环
  line(c,'#d5945b',2.6,'M-48 54Q-15 44 14 1')
  line(c,'#241d23',4,'M-71 57C-89 77 -54 83 -60 61')
  line(c,'#d99650',2,'M-71 57C-89 77 -54 83 -60 61')
  line(c,'#ffdf91',1.4,'M-74 63Q-76 68 -71 72')
  c.restore()
  return [-232-66*cos(angle)-70*sin(angle), -165+sin(t*PI/beat)*3+nod*6-66*sin(angle)+70*cos(angle)]
}

export function buffalo(c: Brush,t: number,stride=70) {
  const cycle = t/(2*beat)
  const bob = 3*sin(4*PI*cycle)
  c.save()
  c.translate(0,-5)
  leg(c,58,cycle+.75,true,true,stride)
  leg(c,-141,cycle+.5,false,true,stride)
  c.restore()
  c.save()
  c.translate(0,bob)
  const swing = 20*sin(3*t)
  line(c,ink,5,`M71 -175Q108 -181 111 -141T${124+swing} -66`)
  oval(c,ink,124+swing,-65,5,17,-.5)
  fill(c,wash(c,-220,-75,'#834d40','#454049','#292f3b','#172331'),
    'M-224 -185Q-196 -216 -171 -216C-139 -222 -130 -193 -76 -190Q-37 -184 27 -199Q70 -208 91 -180C114 -150 89 -96 58 -89C33 -91 7 -62 -59 -76Q-111 -91 -153 -96Q-187 -93 -224 -136Z')
  fill(c,'#59414a','M-211 -187Q-166 -205 -122 -190L-146 -157L-187 -136L-174 -154L-201 -142Z')
  fill(c,'#373543','M-126 -171Q-70 -138 -4 -167Q-20 -140 -62 -126Q-94 -122 -126 -171')
  fill(c,'#694546','M20 -186Q62 -214 89 -172L65 -182L73 -175L41 -180L15 -162Z')
  line(c,'#ffb96a',2.3,'M-218 -189Q-196 -216 -171 -216C-139 -222 -130 -193 -76 -190Q-37 -184 27 -199Q70 -208 89 -183')
  for(let i=0;i<8;i++) {
    line(c,'#1e243175',1.5,`M${-155+i*4} -171q-5 28 ${-25+i*2} 38`)
    line(c,'#a56b515c',1,`M${-49+i*5} -171q-9 10 -7 30`)
  }
  c.restore()
  leg(c,68,cycle+.25,true,false,stride)
  leg(c,-151,cycle,false,false,stride)
  // 轭木、犁辕、犁铧
  line(c,'#221e26',10,`M-171 ${-220+bob}Q-154 -172 -142 -117L189 -48`)
  line(c,'#b97242',4,`M-174 ${-220+bob}Q-157 -172 -145 -117L188 -49`)
  line(c,'#422929',14,`M-189 ${-219+bob}l35 -3`)
  line(c,'#eb9750',3,`M-189 ${-225+bob}l35 -3`)
  line(c,'#45292b',12,'M-33 -92Q60 -89 154 -49L196 -8L231 -159')
  line(c,'#d08245',3,'M-33 -97Q60 -94 158 -53L193 -16M192 -10L228 -159')
  fill(c,'#192332','M124 -1L162 -21L210 -24L198 3Z')
  line(c,'#f79955',2,'M127 -2L162 -21L210 -24')
  for(let i=0;i<5;i++) line(c,'#e3a258',1.4,`M${-28+i*4} -100l-4 14`)
  return oxHead(c,t)
}
