import {type Brush, beat, ink, smooth, wash, fill, line, oval} from './水田'
import {step} from './老牛'
const {sin, cos, PI} = Math

function bareFoot(c: Brush, cycle: number, near: boolean, stride:number) {
  const foot = step(cycle, 21, stride)
  const x = foot.x+(near?7:-7)
  const knee = x*.5-14+foot.y*.52
  const skin = near ? '#9d543c' : '#613739'
  c.save()
  c.translate(314,0)
  const shin = `M${knee} -79Q${knee+9} -58 ${x} ${foot.y-10}`
  line(c,skin,15,shin)
  line(c,skin,19,`M${knee} -80L${knee+6} -58`)
  line(c,skin,11,`M${x} ${foot.y-14}l1 10l-22 1`)
  line(c,'#e99054',2,`M${knee-10} -71L${x-7} ${foot.y-11}l-13 5`)
  const trouser = `M-24 -145L22 -144L${knee+27} -73L${knee-18} -67L${knee-21} -81L${knee-18} -88Z`
  fill(c,near?'#253041':'#142431',trouser)
  fill(c,'#101e2b',`M13 -142L${knee+27} -73L${knee+10} -70L${knee+14} -98L${knee-8} -93L${knee+7} -107Z`)
  line(c,'#48515a',9,`M${knee-19} -70l45 -5`)
  line(c,'#d4844d',1.5,`M${knee-20} -74l9 -1`)
  c.restore()
}

export function portrait(c: Brush,t: number, mouth=0, eyesClosed=false) {
  c.save()
  // 颈部是点头的支点
  c.translate(255,-246)
  c.rotate(-.065+.07*cos(t*PI/beat)+.11*smooth((t-5)/.8))
  fill(c,'#8e4330','M-14 -22L-8 6L-4 25L26 6L18 -26Z')
  fill(c,'#552c2b','M-7 11L-9 -10L17 -20L13 -2L6 1L0 14Z')
  fill(c,wash(c,-57,15,'#f8a762','#d47b45','#ac5032'),
    'M-28 -39Q-29 -60 -1 -59Q31 -56 21 -24L13 -11L4 1L-12 12Q-24 17 -27 10L-27 5L-31 2L-30 -4L-34 -4Q-38 -4 -35 -9L-30 -19L-31 -27Z')
  fill(c,'#a84c32','M-27 -22L-10 -27L-16 -18L-8 -13L-17 -4L-15 2L-4 -2L4 -14L3 -33Z')
  fill(c,'#7c382b','M-26 -16L-21 -21L-13 -21L-20 -16L-26 -14M-32 -5L-24 -9L-26 -5Z')
  fill(c,'#ffb865','M-30 -21L-31 -30L-20 -34L-25 -26L-14 -27L-29 -20L-33 -8L-36 -6Z')
  line(c,'#ffe38a',1.4,'M-28 -38L-31 -27L-30 -19L-36 -8Q-37 -5 -34 -5')
  // 风吹白发，鬓角贴着耳根
  fill(c,'#cac1a7','M-28 -34L-35 -42L-30 -43L-34 -51L-23 -49Q-23 -55 -18 -56L-21 -60Q-9 -57 0 -63L-2 -58Q20 -66 30 -45L34 -47L31 -39Q37 -32 33 -22L30 -26Q29 -13 20 -9L13 -19L7 -26L1 -14L-3 -20L-2 -33L-8 -40Q-16 -35 -28 -34')
  fill(c,'#fff2c8','M-33 -37L-29 -43L-37 -46L-25 -46L-28 -55L-18 -52L-19 -58Q-6 -57 1 -64L-2 -58Q17 -63 28 -48Q16 -53 5 -50L15 -47Q-5 -47 -15 -41L-11 -45Z')
  fill(c,'#8e8982','M4 -42Q20 -42 26 -34L21 -35L32 -28L27 -28L30 -22L21 -12L12 -21L3 -18L0 -27L7 -25L-4 -36L13 -32Z')
  const breeze = 2*sin(t*5)
  for(let i=0;i<7;i++) {
    line(c,'#fff4d0',.85,`M${-29+i*3} ${-44-i*2}q${8+i} ${-15+breeze} ${21+i*2} ${-10+i*.4+breeze}`)
  }
  fill(c,'#cd7142','M6 -18Q7 -34 18 -28Q24 -24 16 -13Q8 -6 7 -14Z')
  line(c,'#733328',1.3,'M10 -21Q19 -30 16 -22L12 -17L14 -17')
  line(c,'#ffb867',1,'M7 -24Q12 -32 18 -28')
  // 额纹、眼角和胡茬
  line(c,'#733729',.8,'M-28 -30L-17 -33M-27 -27L-20 -29M-16 -17l7 -4M-15 -15l5 1M-25 -12q4 2 8 -2M-22 -6l4 5M-6 -9l-8 8')
  line(c,'#ffe0a0',.7,'M-27 -26l5 -1M-23 -10l5 -1M-30 -6l-3 -1')
  fill(c,'#ffedbd','M-31 -20Q-24 -26 -13 -24L-17 -21L-23 -22Z')
  const blink = eyesClosed ? 0 : 1-smooth(1-Math.abs(t-5.52)*7.5)
  oval(c,'#331d23',-23,-17,2.1,2.2*blink)
  oval(c,'#fffbcf',-24,-17,.72,.72*blink)
  line(c,'#351c20',1.4,`M-27 -17q5 ${-3*blink} 10 -2`)
  line(c,'#532725',1.45,'M-30 2Q-24 3 -19 1')
  if (mouth>0) oval(c,'#4c2729',-25,2+mouth,5,3.4*mouth)
  fill(c,'#ead4a1','M-32 1Q-28 -5 -23 -3L-17 2L-23 0L-26 -1L-30 2L-28 -1Z')
  fill(c,'#ccb48d','M-28 7L-24 10L-15 9L-3 1L-7 7L-17 13L-15 10L-21 16L-21 13L-26 15Z')
  for(let i=0;i<5;i++) line(c,'#ffe3ab',.58,`M${-12+i*3} ${6-i*2}l-2 3`)
  c.restore()
}

export function farmer(c: Brush, t: number, nose: number[], stride=70) {
  const cycle = t/(2*beat)
  const bob = 3*sin(4*PI*cycle)
  const hand = 165+5*cos(2*PI*cycle)
  const handY = -183+bob-13*smooth((t-5)/.7)+13*smooth((t-6)/.7)
  bareFoot(c,cycle+.76,false,stride)
  bareFoot(c,cycle+.26,true,stride)
  const rein = `M${nose[0]} ${nose[1]}Q-99 ${-74+6*sin(t*4)} ${hand} ${handY}q11 8 4 38q-8 20 -13 1L${hand} ${handY}`
  line(c,'#402932',3.7,rein)
  line(c,'#de9f5c',1.6,rein)
  // 执缰的手、远侧袖子
  line(c,'#874130',17,`M223 ${-176+bob}L${hand} ${handY}`)
  line(c,'#e59954',2,`M220 ${-184+bob}L${hand} ${handY-9}`)
  c.save()
  c.translate(hand,handY)
  fill(c,'#a85032','M-13 -1L-12 -6L-5 -10L6 -9L14 -6L12 8L3 11L-9 8Z')
  for(let j=0;j<4;j++) {
    oval(c,'#c26a40',-11+j*4,1+j*.7,2.9,6-j*.25,.07)
    line(c,'#763428',.85,`M${-9+4*j} ${1+j*.7}l-.5 4`)
  }
  fill(c,'#da8050','M-11 -6L-8 -11L-1 -10L8 -6L3 -2L-5 -5Z')
  line(c,'#ffbf6a',1.25,'M-13 0L-11 -6L-8 -11L-1 -10L9 -6')
  line(c,'#753329',1,'M-10 -4L-6 -5L-1 -2M5 5L10 1M6 7L11 4')
  c.restore()
  c.save()
  c.translate(0,bob)
  fill(c,ink,'M287 -218L236 -163L198 -165L199 -195L214 -197L258 -235Z')
  line(c,'#506069',6,'M199 -195L197 -165')
  portrait(c,t)
  // 旧靛布的受光面和折痕
  fill(c,'#1b2b3a','M250 -226L273 -248Q322 -244 330 -193L362 -130L336 -123L302 -129L268 -128L270 -167L252 -196Z')
  fill(c,'#354a55','M250 -226L273 -248Q315 -237 322 -213L303 -226L314 -208L294 -213L282 -168L302 -143L276 -161L268 -207Z')
  line(c,'#ffb663',2,'M249 -224L273 -248Q304 -241 314 -228')
  fill(c,'#142533','M309 -212L317 -175L340 -151L302 -169L326 -139L292 -155Z')
  fill(c,'#516064','M244 -230L274 -252L282 -244L252 -219Z')
  line(c,'#ed9e5c',1.6,'M244 -230L274 -252L282 -244')
  fill(c,'#414754','M321 -162L338 -166L347 -146L327 -141Z')
  line(c,'#96806b',.9,'M324 -161l3 -1m3 0l4 -1m7 9l2 5m-12 5l3 -1')
  // 近手始终抓在犁柄上
  line(c,'#a85334',18,`M270 -169L228 ${-153-bob}`)
  line(c,'#e89751',2,`M267 -177L227 ${-161-bob}`)
  fill(c,'#304550','M270 -233Q292 -240 301 -216L288 -165L253 -145L240 -175L256 -189Z')
  fill(c,'#1c3241','M295 -218L287 -166L255 -151L268 -169L248 -173L273 -179L264 -188Z')
  for(let j=0;j<7;j++) {
    line(c,'#a0a09a57',.6,`M${274-j*2} ${-226+j*5}l${9+j%3} ${2+j*.5}`)
  }
  line(c,'#6e7576',.75,'M287 -218L290 -211M291 -208L288 -194M288 -191L287 -186')
  line(c,'#ba7951',1.5,'M269 -232L254 -188L240 -175')
  line(c,'#596568',9,'M239 -176L253 -145')
  line(c,'#a5a08a',1.1,'M235 -174L249 -143')
  c.translate(225,-153-bob)
  oval(c,'#b05c3a',0,0,13,10,-.25)
  line(c,'#ffb35b',1.7,'M-11 -4L3 -11L9 -9')
  for(let i=0;i<3;i++) line(c,'#68322a',1,`M${-12+i} ${-2+4*i}l8 -2`)
  c.restore()
}
