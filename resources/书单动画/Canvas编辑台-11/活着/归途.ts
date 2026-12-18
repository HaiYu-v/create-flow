import {type Brush, beat, ink, amber, smooth, randomSource, wash, fill, line, oval, landscape, paper} from './水田'
import {person, type Pose} from './人物'

const {sin, cos, PI, min, max} = Math
const gold = '#ffda8e'
const frost = '#e4dec9'
const coal = '#172533'

function block(c: Brush, color: string | CanvasGradient, x: number, y: number, w: number, h: number) {
  c.fillStyle = color
  c.fillRect(x,y,w,h)
}

function light(c: Brush, x: number, y: number, r: number, color: string) {
  const g = c.createRadialGradient(x,y,0,x,y,r)
  g.addColorStop(0,color)
  g.addColorStop(1,color.slice(0,7)+'00')
  block(c,g,x-r,y-r,2*r,2*r)
}

function push(c: Brush, x: number, y: number, zoom: number) {
  c.translate(x,y)
  c.scale(zoom,zoom)
  c.translate(-x,-y)
}

// 刻刀留下的短线随地面透视拉开
function hatching(c: Brush, top: number, h: number, tint: string, count = 360) {
  const rand = randomSource(711)
  for (let i=0;i<count;i++) {
    const u = rand()
    oval(c,i%3 ? tint : '#17233736',rand()*1700-210,top+u*h,2+rand()*(14+40*u),.3+u*rand(),-.016)
  }
}

function motes(c: Brush, t: number) {
  const rand = randomSource(221)
  for (let i=0;i<70;i++) {
    oval(c,'#ffe0a397',(rand()*1340+13*t)%1340-30,rand()*630+sin(t+i)*13,rand()*1.6+.4,1.2)
  }
}

function vapor(c: Brush, x: number, y: number, t: number, s: number, color: string) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  for (let i=0;i<9;i++) {
    const u = (t*.38+i/9)%1
    const drift = sin(8*u+t+i)*13-24*u
    c.save()
    c.globalAlpha *= .52*sin(PI*u)
    fill(c,color,`M${drift} ${-123*u} q-23 -20 -6 -40 q-9 21 13 35 q8 14 -5 28 q6 -16 -2 -23`)
    c.restore()
  }
  c.restore()
}

function rifle(c: Brush, x: number, y: number, s: number, angle: number) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  c.rotate(angle)
  line(c,'#342935',3,'M-3 -57Q-42 42 -4 97')
  fill(c,'#242534','M-10 114L-6 59L-9 56L-8 -80H-4V-122H4V-80L7 -77L6 62L14 111Z')
  fill(c,'#824838','M-7 110L-4 58L2 56L11 108ZM-6 22V-77H1V22Z')
  line(c,'#cca16a',1.8,'M-7 108L-5 65M-6 13V-74M-3 -83V-120')
  line(c,'#161b27',3,'M-6 25Q-25 42 -6 49M-4 -116l-6 -2M-7 -50H6M-7 -69H6')
  c.restore()
}

function eaves(c: Brush, x: number, y: number, w: number, h: number) {
  c.save()
  c.translate(x,y)
  fill(c,'#292937',`M0 0Q26 0 48 -${h}H${w-47}Q${w-29} 0 ${w} 0L${w-14} 13H15Z`)
  for (let j=0;j<w-84;j+=12) {
    const left = 41+j
    const lean = (left/w-.5)*65
    line(c,'#565058',3,`M${left} -${h-2}l${lean} ${h+2}`)
    line(c,'#977060',1,`M${left-2} -${h-2}l${lean} ${h+2}`)
    oval(c,'#141e2b',left+lean,4,6,5)
  }
  line(c,amber,2,`M1 -1Q26 -2 48 -${h}H${w-47}`)
  c.restore()
}

function medicineShop(c: Brush, t: number, reach: number) {
  block(c,wash(c,30,484,'#1f2230','#653734','#a8583b'),-50,0,486,525)
  for (let i=0;i<6;i++) {
    for (let j=0;j<8;j++) {
      const x = i*60-17
      const y = 75+j*36
      block(c,'#331f29',x,y,60,36)
      block(c,i%3 ? '#774033':'#663638',x+2,y+3,56,31)
      block(c,'#c87d48',x+2,y+4,53,2)
      block(c,'#e0ac69',x+25,y+6,11,14)
      line(c,'#6e4136',1,`M${x+27} ${y+9}h5l-3 3v5m-2 -3h6`)
      oval(c,'#3f2830',x+30,y+24,6,5)
      line(c,'#d9964d',2,`M${x+26} ${y+24}q4 8 8 0`)
    }
  }
  block(c,'#532937',397,0,45,535)
  block(c,'#a7563b',427,0,10,533)
  block(c,amber,439,0,3,522)
  eaves(c,-110,67,623,89)
  c.save()
  c.translate(465,58)
  c.rotate(.055*sin(t*2))
  line(c,ink,3,'M0 0V132')
  line(c,'#ab3931',9,'M0 103V141')
  oval(c,wash(c,21,102,'#982e2b','#f56434','#b43829'),0,62,34,44)
  for (let j=-2;j<=2;j++) line(c,'#87302a',1.3,`M${j*6} 23q${j*18} 41 0 78`)
  block(c,'#522634',-17,16,34,8)
  block(c,'#562532',-17,101,34,8)
  line(c,gold,2,'M-16 25H16M-16 99H16')
  c.restore()
  person(c,'村民',295,550,1.19,t,{right:true,lean:.14,nod:.19,arm:[-75-33*reach,-181],farArm:[-49,-154]})
  fill(c,'#302631','M283 220Q277 191 308 188Q338 185 350 219L343 226Q324 212 283 220Z')
  line(c,'#c4884f',2,'M284 215Q322 206 347 220M307 188Q327 192 329 212')
  oval(c,'#784333',307,187,5,4)
  block(c,wash(c,371,538,'#7f4337','#4a2d31'),-60,372,508,172)
  for (let j=0;j<4;j++) {
    block(c,'#35242e',j*110+1,407,102,114)
    block(c,'#754034',j*110+7,413,91,102)
    line(c,'#ae6340',2,`M${j*110+94} 414v99h-87`)
  }
  fill(c,'#d3874f','M-80 359H417L461 377H-80Z')
  block(c,'#3f2830',-50,378,511,16)
  block(c,amber,-50,377,511,3)
  // 戥秤、药罐、切好的草根
  for (const x of [26,90]) {
    c.save()
    c.translate(x,366)
    fill(c,wash(c,-64,0,'#a3a18b','#455964','#203749'),'M-23 0Q-36 -47 -17 -52V-61H19V-50Q36 -40 23 0Z')
    block(c,'#8a3f2f',-23,-67,46,10)
    block(c,'#e1ad73',-9,-46,18,32)
    line(c,'#835534',2,'M-4 -38h9m-5 -5v22m-6 -9h12')
    line(c,gold,2,'M-23 -65H9M-18 -50Q-25 -47 -26 -31')
    c.restore()
  }
  line(c,'#342230',5,'M201 363V283M167 363H233M134 303L277 281')
  line(c,amber,2,'M134 301L277 279M201 285V360')
  line(c,'#4d2831',1.4,'M151 300L126 347H178ZM257 285L238 326H279Z')
  fill(c,'#d99a50','M121 345H182Q150 373 121 345M234 325H282Q257 349 234 325')
  for(let j=0;j<28;j++) oval(c,j%3?'#885137':'#d79248',150+sin(j*21)*19,342-5*cos(j),4,2,j)
}

function packet(c: Brush, x: number, y: number, angle: number) {
  c.save()
  c.translate(x,y)
  c.rotate(angle)
  line(c,'#652b28',2.5,'M-20 27L0 0L18 26')
  fill(c,'#bc703d','M-35 25L15 16L38 26L36 60L-13 68L-36 58Z')
  fill(c,'#f5bc6d','M-13 36L38 26L36 60L-13 68Z')
  fill(c,'#ffe4a3','M-35 25L15 16L38 26L-13 36Z')
  line(c,'#9a3028',3,'M-35 42L-13 52L36 43M-10 21L11 31V64')
  line(c,'#b37941',1,'M-12 37L-5 45L34 36L37 27')
  c.restore()
}

// 16 伸手接药，衣领被抓住，药包从指间滑落
function conscription(c: Brush, t: number, p: number) {
  const take = smooth(p*5)
  const grab = smooth((p-.23)*5)
  const haul = smooth((p-.45)/.55)
  const drop = smooth((p-.49)/.19)
  push(c,547,321,1.035+.075*p)
  c.translate(19-68*p,0)
  block(c,wash(c,0,465,'#de7553','#ffd489','#ffeab9'),-100,-50,1540,520)
  light(c,835,173,340,'#fff6bdcd')
  block(c,'#ab6950',414,252,990,168)
  fill(c,'#513941','M677 424V355A65 77 0 0 1 807 355V424')
  fill(c,'#f9bb71','M691 424V357A51 69 0 0 1 793 357V424')
  block(c,'#784547',594,186,309,68)
  for(let i=0;i<11;i++) block(c,'#502f35',604+i*28,187,9,66)
  eaves(c,544,185,410,51)
  eaves(c,580,130,337,52)
  for(let i=0;i<3;i++) {
    const x = 817+i*136
    const y = 282-i*71
    block(c,i===1?'#c47850':'#eda965',x,y,330,468-y)
    eaves(c,x-43,y,410,83)
    for(let j=0;j<5;j++) {
      block(c,'#6b3a37',x+j*62,y+12,13,466-y)
      block(c,'#472e34',x+j*62+15,y+54,39,406-y)
    }
  }
  block(c,wash(c,417,725,'#ffd083','#ce7851','#714149'),-120,417,1610,360)
  for(let j=0;j<11;j++) {
    const y = 419+j*j*3
    line(c,'#7d494164',1+j*.18,`M-55 ${y}H1499`)
    for(let i=-7;i<8;i++) {
      const x = 734+(i+(j%2)*.5)*(37+j*16)
      line(c,'#7a434351',1.8,`M${x} ${y}l${i*16} ${6*j+3}`)
    }
  }
  hatching(c,417,315,'#ffdb8e6a')
  person(c,'妇人',836-60*p,440,.4,t,{walk:2*p,stride:75})
  person(c,'村民',518+90*p,458,.53,t,{right:true,walk:2*p,stride:45/.53})
  medicineShop(c,t,1-grab)
  const x = 555+206*haul
  const y = 568
  const s = 1.25
  const hand: [number,number] = [-102+16*take+31*haul,-176-12*take+40*drop]
  const guard = x+267-152*grab
  for(const cx of [x,guard,guard+170]) {
    fill(c,'#532e3866',`M${cx-40} 562l-238 99l95 3l182 -99Z`)
    oval(c,'#3927359c',cx,568,66,7)
  }
  const guardWalk = (152*grab-206*haul)/103
  person(c,'士兵',guard+176,548,1.21,t,{walk:guardWalk,stride:103/1.21,arm:[-53,-196],nod:.08})
  rifle(c,guard+112,311,1.2,-.34)
  person(c,'福贵',x,y,s,t,{walk:-2*haul,stride:103/s,arm:hand,farArm:[-71+62*haul,-160],lean:.12-.21*grab,nod:.23-.34*grab,mouth:grab*.8})
  person(c,'士兵',guard,572,1.29,t,{lean:.16*grab,walk:guardWalk,stride:103/1.29,arm:[-37-35*grab+12*haul,-148-75*grab],nod:.12})
  const fall = min(1,max(0,(p-.49)/.19))
  const hit = sin(PI*smooth((p-.68)/.12))
  const px = x+s*hand[0]
  const py = y+s*hand[1]
  packet(c,px*(1-drop)+(498+19*hit)*drop,py+(530-py)*fall*fall-hit*16,.06+1.45*drop+.27*hit)
  const rand = randomSource(326)
  for(let i=0;i<33;i++) {
    const u = smooth((p-.67)/(.13+rand()*.16))
    if (!u) continue
    oval(c,i%3?'#703e2e':'#d99a54',457+(rand()-.62)*231*u,551+rand()*21-(20+rand()*70)*sin(u*PI),5,2,rand()*7+6*u)
  }
  light(c,688,191,302,'#ffb85d33')
  motes(c,t)
}

// 淮海平原，枯枝、雪线和远处的炊烟共用一个风向
function winter(c: Brush, t: number, p: number, dusk: boolean) {
  const rand = randomSource(431)
  block(c,wash(c,-40,365,'#263546','#566977','#ae9890','#edbb96'),-300,-80,2000,850)
  const x = dusk ? 212+795*p : 341+17*p
  const y = dusk ? 265-138*sin(p*PI) : 168
  light(c,x,y,238,'#ffc98f9f')
  oval(c,'#ffdfad',x,y,51,51)
  for(let i=0;i<140;i++) {
    const dx = rand()*1800-140-33*t
    const dy = rand()*320
    oval(c,'#e2d5bd1c',dx,dy,24+rand()*174,1+rand()*5,-.06)
  }
  for(let k=0;k<3;k++) {
    const color = ['#9e8780','#756b6d','#4c525e'][k]
    const path = new Path2D('M-300 407')
    for(let j=-300;j<1690;j+=8) {
      path.lineTo(j,270+41*k+sin(j*.011+4*k)*17+5*sin(j*.026)-rand()*6)
    }
    path.lineTo(1690,426)
    c.fillStyle = color
    c.fill(path)
  }
  for(const x of [107,166,814,847,892,1238]) {
    fill(c,'#55505a',`M${x} 350v-49l13 -15l11 9l3 -3l18 11v47Z`)
    block(c,'#313847',x+6,305,6,10)
    block(c,'#313847',x+24,309,10,31)
    for(let i=0;i<40;i++) {
      const u = (t*.104+i/40)%1
      oval(c,'#443e4920',x+28-214*u+7*sin(12*u),314-174*u+9*sin(i*22),6+u*59,7+28*u,-.47)
    }
  }
  for(let i=0;i<64;i++) {
    const x = rand()*1700-225
    const h = rand()*85
    line(c,'#454553',1+rand()*2,`M${x} 359l-4 -${h}m2 ${h*.57}l16 -${h*.52}m-17 ${h*.3}l-15 -${h*.47}`)
  }
  block(c,wash(c,350,720,'#c7bbb0','#9cabb1','#627581','#344657'),-270,350,1880,440)
  fill(c,'#656978','M-235 357Q160 329 422 370L-230 387M1521 356Q915 344 728 388L1521 369Z')
  fill(c,'#d8d4c4','M-215 413Q437 362 692 402Q427 391 -215 459M1510 392Q904 392 705 424L1510 407Z')
  hatching(c,357,357,'#f9edd144',610)
  if(dusk) block(c,`rgba(19,37,60,${.06+.72*p*p})`,-220,-100,1780,920)
}

function brokenTree(c: Brush, x: number, y: number, s: number) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  fill(c,'#243340','M-32 0L-11 -17L-4 -169L-24 -232L-71 -261L-107 -314L-67 -268L-33 -259L-69 -350L-54 -326L-64 -407L-43 -315L-7 -248L-22 -378L-16 -364L-10 -399L8 -242L47 -302L55 -389L57 -318L104 -371L74 -319L119 -344L69 -304L21 -215L3 -194L14 -29L35 4Z')
  line(c,'#957963',3,'M-27 -4L-8 -24L-4 -169L-24 -232L-68 -260M-39 -280L-59 -341M-5 -269L-16 -366M19 -266L45 -302')
  line(c,'#1d2c39',3,'M-49 -306L-113 -348L-138 -382M-106 -344L-150 -358M60 -326L93 -410M89 -397L119 -424M95 -357L114 -395')
  line(c,frost,2,'M-86 -283L-69 -262L-38 -254M28 -272L45 -301M-118 -354L-145 -357')
  c.restore()
}

function snow(c: Brush, t: number, near: boolean) {
  const rand = randomSource(near ? 268 : 617)
  for (let i=0;i<(near ? 98 : 440);i++) {
    const s = .36+rand()*(near?1.7:.68)
    const x = (rand()*1520+7600-t*s*203+sin(t*3+i)*22)%1520-120
    const y = (rand()*860+t*s*92)%860-74
    oval(c,near?'#fff9e7aa':'#f9edd082',x,y,s*(near?5:2),s*.88,-.51+.23*sin(i+t))
  }
}

function wheel(c: Brush, x: number, y: number, r: number, broken: boolean) {
  c.save()
  c.translate(x,y)
  c.scale(r/100,r/100)
  for(let j=0;j<14;j++) {
    const length = broken && j<4 ? 28+j*9 : 96
    line(c,'#172433',9,`M0 0V-${length}`)
    line(c,'#805b4b',1.8,`M-3 0V-${length}`)
    c.rotate(PI/7)
  }
  c.beginPath()
  c.arc(0,0,95,broken?.09:0,broken?4.47:2*PI)
  c.strokeStyle = '#152433'
  c.lineWidth = 17
  c.stroke()
  c.strokeStyle = '#71554c'
  c.lineWidth = 6
  c.stroke()
  oval(c,ink,0,0,23,23)
  oval(c,'#8b6450',0,0,12,12)
  oval(c,'#292937',2,3,9,9)
  line(c,frost,4,broken?'M-91 -39Q-69 -89 -28 -93':'M-95 -20Q-67 -122 48 -87')
  c.restore()
}

function breath(c: Brush, x: number, y: number, t: number, s: number) {
  const u = (t/(2*beat))%1
  c.save()
  c.globalAlpha *= sin(u*PI)
  for(let i=0;i<17;i++) {
    const v = u*(.4+i/24)
    oval(c,'#f6edde2b',x-s*87*v,y-s*v*(25+sin(i)*13),s*(1+19*v),s*(1+9*v),.3)
  }
  c.restore()
}

// 远处的队伍只有几十像素高，按角色和步态复用 16 个步行相位。
const marchFrames = new Map<string,HTMLCanvasElement>()
function distant(c:Brush, x:number, y:number, s:number, cycle:number, soldier:boolean, right=false) {
  const pose=Math.floor(cycle*16)%16
  const key=String(soldier)+pose
  let frame=marchFrames.get(key)
  if (!frame) {
    const sheet=paper(140,180)
    sheet.scale(.5,.5)
    person(sheet,soldier?'士兵':'村民',140,336,1,pose/16*2*beat,{walk:pose/16,lean:soldier?.15:.24})
    frame=sheet.canvas
    marchFrames.set(key,frame)
  }
  c.save()
  c.translate(x,y)
  c.scale(right?-s:s,s)
  c.drawImage(frame,-140,-336,280,360)
  c.restore()
}

// 17 跟着队伍横移，近景废炮与树干先后擦过镜头
function forcedMarch(c: Brush, t: number, p: number) {
  c.save()
  c.translate(55*p,0)
  winter(c,t,p,false)
  brokenTree(c,82,427,.76)
  brokenTree(c,1066,403,.87)
  brokenTree(c,1176,411,.54)
  for(let i=0;i<21;i++) {
    const x = 71*i+sin(i)*16-79*p
    const y = 379+sin(i*.45)*9
    distant(c,x,y,.24,79*p/(.24*70)+i*.29,i%4===0)
    if(i%4===0) rifle(c,x-10,y-46,.25,-.4)
  }
  c.restore()
  snow(c,t,false)
  const phase = 3*p
  const travel = phase*151
  const lead = 714-travel+242*p
  c.save()
  c.translate(242*p,0)
  fill(c,'#5c626c','M-350 497Q160 482 630 514L1320 486L1422 536Q556 602 -350 558Z')
  for (let j=-8;j<34;j++) {
    oval(c,'#2834458c',j*53,540+11*sin(j*23),21,5,j%2?.13:-.18)
    oval(c,'#ded7c5ab',j*53,545+11*sin(j*23),18,1.7)
  }
  c.restore()
  const positions = [lead-531,lead-331,lead-183,lead,lead+199,lead+416,lead+619,lead+775]
  for(const [i,x] of positions.entries()) {
    if (x < -135 || x > 1550) continue
    const soldier = i===1 || i===4 || i===7
    const scale = i===3 ? 1.1 : 1+.06*cos(i*3)
    const y = 546-7*(i-3)**2/4
    const walk = phase+.17*i
    const bob = cos(walk*4*PI)*3
    const pose: Pose = {walk,stride:151/scale,lean:soldier?.1:.28,nod:soldier?.04:.31+.08*sin(walk*PI)}
    oval(c,'#2f3747aa',x+28,y,103,8)
    if(soldier) {
      pose.arm = [-48,-188+bob]
      pose.farArm = [-77,-218+bob]
    } else {
      pose.arm = [-76,-156+bob]
      pose.farArm = [-88,-159+bob]
    }
    person(c,soldier?'士兵':i===3?'福贵':'村民',x,y,scale,t,pose)
    if(soldier) rifle(c,x-49*scale,y-(188-bob)*scale,scale,-.73)
    else {
      const hx = x-76*scale
      const hy = y-(156-bob)*scale
      line(c,'#876249',4,`M${hx-13} ${hy-6}l9 10l5 -10l6 10`)
      if(i===3) {
        line(c,'#684733',3,`M${hx} ${hy}Q${x-210} ${hy+68+9*sin(t*4)} ${x-259} ${y-154}`)
        breath(c,x-70,y-247,t,1.1)
      }
    }
  }
  fill(c,'#c3ced0','M-20 512L217 544L153 541L330 558Q527 538 669 563Q934 560 1294 517V611H-20Z')
  fill(c,wash(c,560,709,'#a3b3b7','#304456'),'M-20 550L321 568L655 564L889 576L1280 539V740H-20Z')
  hatching(c,568,180,'#e2dfcd75')
  c.save()
  c.translate(396*p,0)
  fill(c,coal,'M-70 602L131 509L435 679L445 711L113 575L-45 639ZM151 517L-192 368L-206 403L128 560Z')
  line(c,'#b39577',4,'M-190 367L142 510L394 658')
  wheel(c,35,612,141,true)
  brokenTree(c,861,754,1.48)
  c.restore()
  snow(c,t,true)
}

// 18 斜卧的棉衣、绑腿和覆雪的军帽，脸隐在衣领下
function fallen(c: Brush, x: number, y: number, s: number, angle: number, reverse: boolean) {
  c.save()
  c.translate(x,y)
  c.scale(reverse?-s:s,s)
  c.rotate(angle)
  oval(c,'#18283689',104,13,186,13)
  fill(c,'#232d37','M87 -33L160 -57L219 -16L245 -21L253 1L207 5L155 -25L113 7H69Z')
  fill(c,'#38424b','M79 -36L158 -38L243 -5L251 -24L267 -17L262 10L221 12L154 -9L103 13H74Z')
  for(let i=0;i<8;i++) line(c,'#74716a',2,`M${185+i*7} ${-25+i*2.6}l-5 20`)
  fill(c,wash(c,-56,7,'#77766a','#414844','#263441'),'M-21 -13Q-14 -54 18 -57L105 -42L118 6L68 16L0 8Z')
  fill(c,'#343d3a','M6 -43Q32 -51 37 -24L61 -12L109 -7L108 13L48 17L18 10Z')
  line(c,'#9c9272',2,'M9 -46Q26 -53 36 -36L40 -26L67 -14M83 -9L80 12')
  fill(c,'#1a2836','M-3 -36Q-41 -54 -48 -18L-39 2L-6 5L8 -13Z')
  fill(c,'#535950','M-49 -8Q-58 -46 -25 -47L-13 -39L-39 -2L-44 8Z')
  fill(c,'#c6d0cd','M-52 -27Q-39 -55 -21 -46L-10 -48Q3 -66 40 -58L98 -47L73 -42L46 -43L37 -32L19 -48L-3 -40L-15 -43L-19 -36L-23 -39Z')
  line(c,'#f5edd7',2,'M-47 -36Q-40 -48 -21 -46M-11 -47Q3 -64 40 -58M131 -49L158 -58L184 -41')
  fill(c,'#a3b4bd','M-78 15Q-35 -10 12 5L59 17L123 5L180 13L240 6L282 12V26H-78Z')
  c.restore()
}

function snowbound(c: Brush, t: number, p: number) {
  push(c,649,355,1+.23*p)
  winter(c,t,p,true)
  brokenTree(c,523,375,.64)
  brokenTree(c,375,385,.93)
  snow(c,t,false)
  fill(c,'#283746','M-90 177L245 322L490 376L681 417L937 311L1400 249V740H-90Z')
  wheel(c,1060,319,194,true)
  rifle(c,330,304,1.1,.51)
  for (const [x,y,s,a] of [[174,371,1.2,.23],[914,380,1.17,-.08],[502,443,1.13,-.24],[1271,415,1.34,.05]]) {
    fallen(c,x,y,s,a,x>348 && x!==914)
  }
  const shiver = .016*sin(t*28)+.013*sin(t*17)
  const bow = smooth(p*2.6)-smooth((p-.65)*3)
  const lean = .26+.24*bow+shiver
  const scale = 1.57
  const y = 540
  const x = 701
  person(c,'福贵',x,y,scale,t,{sit:true,lean,nod:.15+.24*bow,eyesClosed:bow>.82,
    arm:[-69,-148+5*sin(t*5)],farArm:[-43,-175]})
  // 呼出的白气从嘴角散开
  breath(c,x-scale*(24+90*sin(lean)),y-scale*(89+92*cos(lean)-24*sin(lean)),t,1.62)
  fallen(c,491,553,1.45,.13,true)
  fallen(c,811,499,1.52,.13,false)
  fallen(c,1276,582,1.39,.08,true)
  fill(c,wash(c,483,723,'#c5ccd0','#62798a','#283948'),'M-20 510L323 575Q473 535 685 559L768 576L895 563L1084 595L1310 534V749H-20Z')
  hatching(c,594,140,'#dbe0d973')
  fallen(c,242,658,1.79,.05,false)
  fallen(c,1067,724,1.93,.17,true)
  block(c,`rgba(25,47,72,${.09+p*.23})`,0,0,1280,720)
  light(c,506,281,199,'#ffc58633')
  snow(c,t,true)
}

function village(c: Brush) {
  c.drawImage(landscape(),-160,-140)
}

function hut(c: Brush, x: number, y: number, s: number, t: number) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  const rand = randomSource(784)
  block(c,'#5f4542',-237,-181,92,181)
  block(c,wash(c,-185,0,'#713d34','#cd8148','#efb45e'),-172,-185,364,185)
  fill(c,'#734039','M-170 -169H190V-116L127 -128L-30 -106L-69 -123L-143 -81Z')
  for(let i=0;i<125;i++) {
    const x = rand()*363-172
    const y = rand()*131-139
    oval(c,'#71392a4d',x,y,2+rand()*9,rand()*1.8)
  }
  block(c,'#392b34',0,-128,83,130)
  block(c,wash(c,-125,7,'#713233','#df6532','#ffcf61'),9,-120,65,121)
  block(c,'#773932',56,-120,20,120)
  line(c,amber,2,'M1 -2V-128H83M8 -118V-4H78')
  block(c,'#513031',-124,-121,80,61)
  block(c,'#ffc45f',-119,-116,70,51)
  for (let i=0;i<4;i++) block(c,'#713631',-112+17*i,-115,5,52)
  block(c,'#713631',-119,-94,71,4)
  line(c,'#4b3031',11,'M-168 0V-165M183 -166V0M-142 -2V-154M160 0V-157')
  fill(c,'#492e31','M-275 -135L-175 -263L137 -261L237 -148Q52 -126 -143 -142Z')
  fill(c,'#805036','M-250 -151L-179 -270L129 -267L233 -151Q59 -164 -124 -144Z')
  block(c,'#79483c',77,-313,31,61)
  block(c,'#ffb565',77,-313,5,47)
  vapor(c,95,-315,t,1.35,'#fff2c4a3')
  for(let i=0;i<290;i++) {
    const u = rand()
    const yy = rand()
    const xx = -180+u*303+(u*154-71)*yy
    const y = -268+yy*112
    line(c,['#d99950','#a05d36','#6e4134','#edb55a'][i%4],1.4+rand()*2.4,`M${xx} ${y}l${(u-.44)*38} ${12+rand()*24}`)
  }
  line(c,'#f7c573',4,'M-268 -147L-179 -271L136 -267')
  line(c,'#523033',5,'M-212 -219Q-63 -208 169 -216M-234 -174Q-103 -189 212 -173')
  light(c,29,-70,133+5*sin(t*6),'#ffae498a')
  c.restore()
}

function ember(c: Brush, t: number) {
  const rand = randomSource(336)
  for(let i=0;i<58;i++) {
    const u = (t*.33+rand())%1
    oval(c,`rgba(255,185,89,${(1-u)*.95})`,174+rand()*398-106*u+19*sin(5*u+i),717-458*u,rand()*2+.6,1+rand()*4,-.38)
  }
}

// 19 雪地近景，火光里浮出家门。福贵慢慢抬起头
function longing(c: Brush, t: number, p: number) {
  const remember = smooth((p-.08)/.59)
  const lift = smooth((p-.23)/.66)
  push(c,761,383,1+.095*p)
  block(c,wash(c,0,720,'#0d1b2c','#465a6f','#a0b1b2','#29354a'),0,0,1280,720)
  brokenTree(c,127,563,1.5)
  brokenTree(c,351,477,.88)
  snow(c,t,false)
  c.save()
  c.globalAlpha = remember
  c.translate(-17-27*remember,12)
  village(c)
  fill(c,wash(c,363,571,'#db8e45','#a95c37','#432d35'),'M-90 384Q210 293 748 418L911 643H-75Z')
  hut(c,372,408,.84,t)
  person(c,'家珍',429,442,.59,t,{lean:.12,nod:.15,arm:[-76,-138]})
  person(c,'小凤霞',343-72*remember,448,.61,t,{walk:remember*3,stride:24/(.61*.5),arm:[-69,-212-22*sin(t*3)],nod:-.14})
  person(c,'幼有庆',389,451,.56,t,{right:true,arm:[-57,-245],nod:-.27})
  const fade = c.createLinearGradient(414,0,813,0)
  fade.addColorStop(0,'#27374800')
  fade.addColorStop(1,'#273748')
  block(c,fade,0,-20,1420,770)
  block(c,wash(c,433,637,'#17243300','#172433'),0,432,1420,333)
  c.restore()
  const lean = .37-.27*lift
  const nod = .29-.47*lift
  const s = 3.82
  const x = 1069-26*p
  const y = 999
  person(c,'福贵',x,y,s,t,{sit:true,lean,nod,eyesClosed:p<.29,
    arm:[-84+38*lift,-150+7*lift],farArm:[-88,-143]})
  // 耳边的积雪与鬓角，跟随颈部的转轴
  c.save()
  c.translate(x,y-90*s)
  c.scale(s,s)
  c.rotate(-lean)
  c.translate(-4,-89)
  c.rotate(-nod)
  fill(c,'#abc0c6','M-28 -43L-18 -45L-19 -48L-7 -53L-2 -51L3 -54Q17 -55 23 -46L9 -49L13 -45L-8 -49L-11 -45Z')
  line(c,'#fff0cc',1,'M-21 -47Q-12 -54 -3 -52M4 -54L14 -52')
  for(let j=0;j<8;j++) line(c,'#542e2b',.63,`M${-17+j*2.7} ${3-j*.52}l-1 2`)
  c.restore()
  const mouthX = x+s*(-4*cos(lean)-89*sin(lean)-20*cos(lean+nod)-3*sin(lean+nod))
  const mouthY = y-s*(90+89*cos(lean)-4*sin(lean)+3*cos(lean+nod)-20*sin(lean+nod))
  breath(c,mouthX,mouthY,t,2.18)
  snow(c,t,true)
  light(c,496,583,407+17*sin(t*7),'#ff883f66')
  ember(c,t)
}

function dispersal(c: Brush, t: number, p: number) {
  winter(c,t,0,false)
  for(let i=0;i<13;i++) {
    const side = i%2?1:-1
    const x = 639+side*(58+i*38+306*p)
    const y = 390+i*6+9*sin(i*4)
    const scale = .23+i*.022
    distant(c,x,y,scale,306*p/(70*scale)+i*.22,true,side>0)
  }
  fill(c,wash(c,432,680,'#b88b6a','#5d4241'),'M-60 441L263 424L582 479L994 441L1350 405V727H-60Z')
  hatching(c,458,274,'#ffdc9144')
  wheel(c,1057,499,131,true)
  const reach = smooth(p/.17)
  const accept = smooth((p-.29)/.18)
  const left = 394
  const right = 802
  const s = 1.97
  const hand = 60+43*reach-35*accept
  const palm = 73+28*reach-60*accept
  const height = 175+23*accept
  person(c,'士兵',left,782,s,t,{right:true,nod:.27,lean:.16,arm:[-hand,-209],farArm:[-52,-154]})
  person(c,'福贵',right,782,s,t,{nod:.27,lean:.16+.11*accept,arm:[-palm,-height],farArm:[-palm+7,-height-4]})
  for(let j=0;j<3;j++) {
    const u = smooth((p-.16-j*.037)/.087)
    const x = left+s*hand
    const y = 782-209*s
    const endY = 782-height*s-18-j*8
    const cx = x+(right-palm*s-x)*u
    const cy = y+(endY-y)*u*u-j*7*(1-u)
    c.save()
    c.translate(cx,cy)
    c.rotate(PI*2*u)
    oval(c,'#58483c',0,3,17,7)
    oval(c,'#d3c3a2',0,0,17,6)
    oval(c,'#998c78',0,-1,12,3)
    line(c,'#fff3c9',1.7,'M-15 -2Q0 -9 14 -2M-6 0H5')
    c.restore()
  }
  light(c,608,385,259,'#ffd18a55')
  motes(c,t)
}

function willow(c: Brush, t: number) {
  const rand = randomSource(267)
  fill(c,'#292432','M1020 568Q1144 499 1081 315L1033 191L878 104L718 -32L938 91L1034 137L989 -50H1101L1116 122L1309 -62L1331 -7L1142 236Q1121 292 1201 534L1279 593Z')
  fill(c,'#684038','M1048 542Q1143 489 1085 314L1035 187L902 110L1051 163L1098 230L1061 101L1117 209L1106 291L1135 422L1120 401L1126 504Z')
  line(c,'#ef9850',4,'M1036 553Q1142 506 1082 319L1033 191L877 104M1031 127L1002 5')
  for(let i=0;i<49;i++) {
    const x = 651+rand()*770
    const h = rand()*316+67
    const sway = 18*sin(t*1.53+x*.013)-35
    const color = i%3?'#3e3935':'#825231'
    line(c,color,1.9,`M${x} -20q-3 ${h*.76} ${sway} ${h}`)
    for(let j=0;j<14;j++) {
      const u = j/14
      const xx = x+sway*u*u
      const yy = -20+h*(1.52*u-.52*u*u)
      const dx = j%2?9:-13
      fill(c,color,`M${xx} ${yy}q${dx*2} 13 ${dx-9} 36q5 -14 ${9-dx} -36`)
    }
  }
}

function lane(c: Brush,t: number,u: number) {
  village(c)
  fill(c,wash(c,365,714,'#ffbf69','#c27743','#482f39'),'M487 355Q772 400 678 441Q593 478 1430 490V780H-104Q45 515 412 467Q710 417 487 355Z')
  fill(c,'#804733','M-100 619Q121 488 425 461L345 442L156 434L-100 478ZM1497 423Q1023 405 828 476L1482 543Z')
  hatching(c,502,225,'#ffe2a454')
  hut(c,127,440,.68,t)
  for(let i=0;i<8;i++) {
    const x = 49+i*49
    const y = 498-i*5
    line(c,'#5e3832',11,`M${x} ${y}l-4 -69`)
    line(c,amber,2,`M${x-4} ${y}l-4 -69`)
  }
  line(c,'#533434',7,'M-12 460L393 420M-15 488L398 449')
  const walk = smooth(min(1,u*1.24))
  const x = 976-328*walk
  const phase = 2.5*walk
  const bob = 3*cos(phase*4*PI)
  fill(c,'#562c36a3',`M${x-39} 552l271 122h108l-302 -123Z`)
  oval(c,'#402635a6',x,554,69,8)
  person(c,'福贵',x,551,1.04,t,{walk:phase,stride:328/(2.5*1.04),lean:.15-.1*walk,nod:.24-.36*walk,arm:[-41,-198]})
  c.save()
  c.translate(x,551+bob)
  line(c,'#d4a368',7,'M-42 -205L-8 -242L35 -227')
  fill(c,wash(c,-252,-174,'#9f6c48','#5c3940'),'M19 -238Q47 -258 71 -211L61 -173L24 -184Z')
  line(c,'#ffcd79',2,'M23 -237Q48 -253 67 -220M35 -225L60 -207')
  line(c,'#392939',3,'M32 -230L55 -180M35 -188L61 -221')
  c.restore()
  willow(c,t)
  motes(c,t)
}

// 20 银元落入掌心，借村口的老树遮幅转景
function fare(c: Brush,t: number,p: number) {
  const wipe = smooth((p-.39)/.18)
  const edge = 1430-1640*wipe
  if(wipe<1) dispersal(c,t,p)
  if(wipe>0) {
    c.save()
    c.clip(new Path2D(`M${edge} -20H1430V780H${edge}Z`))
    lane(c,t,max(0,(p-.39)/.61))
    c.restore()
  }
  if(wipe>0 && wipe<1) {
    c.save()
    c.translate(edge,0)
    fill(c,'#261f2c','M-125 -30H117L69 351L155 760H-75L-97 349Z')
    fill(c,'#684034','M84 -20L32 259L76 191L59 361L135 745L-4 396L14 239L-39 294L5 -10Z')
    line(c,'#c68348',7,'M105 -10L62 352L145 728')
    c.restore()
  }
}

function plaster(c: Brush, width: number) {
  block(c,wash(c,0,721,'#291f2c','#84504a','#ba7451','#51313b'),0,0,width,740)
  const rand = randomSource(98)
  for(let j=0;j<720;j++) {
    const x = rand()*width
    const y = rand()*682
    oval(c,j%3?'#f8bb6b14':'#34243423',x,y,rand()*17,rand()*2.9,-.09)
  }
  for(let x=18;x<width;x+=631) {
    block(c,'#392530',x,0,51,720)
    block(c,'#653539',x,0,13,720)
    block(c,'#cc8050',x,0,3,720)
    for(let j=0;j<23;j++) {
      const dx = x+rand()*42
      line(c,'#a762434d',rand()*2,`M${dx} ${rand()*650}l${rand()*6-3} ${rand()*125}`)
    }
    line(c,'#482c32',31,`M${x+36} 175l107 -133`)
    line(c,'#9d5943',3,`M${x+37} 198l128 -159`)
    line(c,'#522c36a6',2,`M${x+356} 56l22 29l-6 56l37 37l-9 25m-28 -62l-15 7l-9 30`)
    fill(c,'#542d363d',`M${x+324} 60h99l-42 22l-10 31l-13 -28Z`)
  }
  block(c,'#31232e',0,0,width,58)
  block(c,'#804039',0,46,width,8)
  block(c,'#bf7344',0,55,width,2)
}

function windowFrame(c: Brush, x: number, y: number, w: number, h: number, evening: boolean) {
  block(c,'#382531',x-18,y-19,w+36,h+36)
  block(c,evening ? wash(c,y,y+h,'#374359','#9a6563','#ed965c') : wash(c,y,y+h,'#8b8990','#d5aca0','#ffdc98'),x,y,w,h)
  c.save()
  c.beginPath()
  c.rect(x,y,w,h)
  c.clip()
  brokenTree(c,x+w*.74,y+h+87,.86)
  for(let j=1;j<8;j++) {
    block(c,'#452b34',x+j*w/8,y,10,h)
    block(c,'#af6844',x+j*w/8,y,2,h)
  }
  for(let j=1;j<4;j++) block(c,'#432932',x,y+j*h/4,w,10)
  c.restore()
  block(c,'#ea9056',x-19,y+h+1,w+38,4)
  block(c,'#362330',x-28,y+h+8,w+55,18)
}

function candle(c: Brush, x: number, y: number, t: number, size: number) {
  c.save()
  c.translate(x,y)
  c.scale(size,size)
  const tilt = 4*sin(5*t)+1.4*sin(14*t)
  fill(c,'#211e2c','M-19 0Q-16 -7 -4 -9L-5 -24L-20 -35L21 -35L5 -24L4 -9Q18 -6 19 0Z')
  line(c,'#d48843',2,'M-18 -34H20M-17 -1H12M-4 -10V-21')
  block(c,'#efb86f',-8,-83,16,48)
  block(c,'#fff1ba',-8,-82,7,46)
  line(c,'#ffdc90',2,'M5 -80v13M-5 -81v24')
  light(c,0,-91,114+tilt*3,'#ff9c39a4')
  fill(c,'#ffae35',`M0 -83Q-17 -89 ${tilt} -119Q15 -94 0 -83`)
  fill(c,'#fffbc3',`M0 -83Q-9 -89 ${tilt} -107Q8 -91 0 -83`)
  c.restore()
}

function memorial(c: Brush,t: number) {
  c.save()
  c.translate(394,278)
  block(c,'#351d2a',-146,-166,292,333)
  block(c,'#845342',-137,-158,274,314)
  block(c,'#271f2b',-132,-152,264,303)
  block(c,'#c69f76',-114,-134,228,263)
  block(c,wash(c,-124,126,'#8b8179','#ddc7a1'),-107,-127,214,247)
  c.save()
  c.beginPath()
  c.rect(-107,-127,214,247)
  c.clip()
  c.filter = 'grayscale(0.85)'
  person(c,'母亲',-10,581,2.28,0,{right:true,nod:.05,arm:[-30,-151]})
  c.restore()
  block(c,'#eec69124',-107,-127,214,247)
  // 白麻挽花
  fill(c,'#daccac','M-140 -154L-132 -168L0 -189L138 -164L140 -149L0 -174Z')
  fill(c,'#ddd1ba','M-126 -155L-119 -140L-153 8L-163 -13L-176 10L-153 -132ZM128 -143L151 -160L170 19L151 -5L143 14Z')
  c.translate(0,-167)
  for(let i=0;i<14;i++) {
    c.rotate(PI/7)
    fill(c,i%2?'#e2dbc8':'#a69a8f','M0 0L-14 -17L-5 -37L11 -31L9 -19Z')
    line(c,'#fff3ca',1.3,'M0 -5L-6 -31L8 -30')
  }
  oval(c,'#ded1b6',0,0,14,12)
  c.restore()
  block(c,'#402631',56,495,660,238)
  block(c,'#ae6045',48,486,678,21)
  block(c,'#f2a05b',54,488,666,4)
  for(let i=0;i<4;i++) {
    const x = 86+152*i
    block(c,'#2c1e29',x,523,141,110)
    block(c,'#693638',x+6,528,129,101)
    line(c,'#ad6746',2,`M${x+7} 629h126v-93`)
  }
  candle(c,146,482,t,1.32)
  candle(c,604,482,t+.84,1.28)
  for(let i=-1;i<=1;i++) {
    const x = 386+13*i
    line(c,'#562932',3,`M${x} 446l${i*6} -104`)
    oval(c,'#ff9150',x+i*6,342,2,2.6)
    vapor(c,x+i*6,342,t+i+2,.97,'#ffe9c16b')
  }
  fill(c,wash(c,436,489,'#9b6040','#282331'),'M320 433Q321 493 356 484L362 492H414L419 485Q452 486 454 433Z')
  oval(c,'#252634',387,432,72,14)
  oval(c,'#b08a67',387,430,65,9)
  line(c,'#d88a43',3,'M326 450Q394 467 448 448M358 484H417')
  for(let j=-1;j<=1;j++) oval(c,'#de9955',387+j*30,467,5,4)
}

function bowl(c: Brush, x: number, y: number, s: number, rice: boolean) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  fill(c,wash(c,-36,2,'#fde4ab','#c79a70','#735451'),'M-46 -31Q-41 -9 -19 -6L-18 0H18L20 -6Q43 -14 46 -31Z')
  oval(c,'#f9db9e',0,-32,46,10)
  oval(c,'#713931',0,-32,40,6)
  if(rice) {
    oval(c,'#ffdf9e',0,-35,37,10)
    for(let i=0;i<25;i++) oval(c,'#fff1c6',31*sin(i*23),-39+5*cos(i*7),4,1.6,i*.42)
  }
  line(c,'#414357',2,'M-39 -21Q-4 -7 39 -21M-17 -3H16')
  line(c,'#ffdf9f',1.2,'M-40 -17Q-31 -8 -20 -7')
  c.restore()
}

// 21 从供桌横移到床沿，家珍唤她，凤霞抚耳又指向自己的嘴
function fever(c: Brush,t: number,p: number) {
  const pan = smooth((p-.18)/.42)
  const touch = smooth((p-.48)/.17)
  const lip = smooth((p-.76)/.2)
  const call = sin(PI*smooth((p-.38)/.41))
  c.translate(-674*pan,0)
  push(c,394+1027*pan,322,1.09+.1*p)
  plaster(c,2070)
  windowFrame(c,886,113,306,238,false)
  fill(c,'#ffe2aa21','M887 114L1197 256L1770 665H1313Z')
  memorial(c,t)
  block(c,wash(c,526,730,'#77443c','#34242d'),740,528,1240,230)
  block(c,'#322532',902,471,868,95)
  block(c,'#c47b4b',901,478,867,8)
  const x = 1410
  const y = 568
  const s = 1.36
  person(c,'家珍',1600,581,1.51,t,{lean:.31,nod:.37,mouth:call*(.55+.4*sin(15*t)),
    arm:[-91-24*call,-171+14*call],farArm:[-75,-138]})
  person(c,'小凤霞',x,y,2*s,t,{lean:.06,nod:.07,eyesClosed:p<.46,
    arm:[-59+54*touch-42*lip,-133-132*touch+26*lip],farArm:[-68,-168]})
  c.save()
  c.translate(x-14,y-260*s)
  // 微红的脸颊、额头退热的湿巾
  oval(c,'#dd4c3654',-29,10,16,9,-.24)
  fill(c,'#e0d3b5','M-47 -38L45 -46L46 -26L38 -18L51 4L35 20L23 -25L-43 -18Z')
  fill(c,'#a5a5a0','M-45 -24L23 -34L44 -37L43 -30L23 -25L-43 -18M32 -15L41 -20L50 3L36 17Z')
  line(c,'#fff1cc',2,'M-47 -37L44 -46M-40 -28L-3 -36M37 -17L50 4')
  c.restore()
  fill(c,wash(c,406,624,'#586778','#324957','#1c2e3e'),'M833 458Q943 375 1054 402L1085 388L1224 419L1300 402Q1360 408 1370 438L1441 451L1507 568L1413 665L825 629Z')
  fill(c,'#263445','M874 483L1040 422L957 489L1133 441L1012 532L1178 480L1343 552L1244 490L1302 472L1403 604L941 612Z')
  line(c,'#b7a181',4,'M837 458Q943 375 1054 402L1085 388L1224 419L1300 402Q1360 408 1370 438L1441 451')
  for(let j=0;j<17;j++) line(c,'#dbc39942',2,`M${849+j*31} ${469+17*sin(j*.91)}l51 91`)
  block(c,'#683634',727,526,330,180)
  block(c,'#b46d41',720,522,348,15)
  bowl(c,938,514,1.2,false)
  vapor(c,941,471,t,1,'#fff4cb96')
  fill(c,'#392831','M729 484Q697 431 757 425L753 405H806V427Q859 445 832 507L752 509L714 450L689 435L699 430L750 451Z')
  line(c,'#f9ac66',3,'M732 450Q739 428 757 426L754 405H808M690 435L700 430L736 449')
  line(c,'#3d2832',8,'M819 440Q893 403 834 493')
  block(c,wash(c,0,736,'#19273a5c','#1829390c','#111d3036'),0,0,2030,736)
  light(c,1374,252,202+7*sin(t*4),'#ffb06130')
  motes(c,t)
}

function stool(c: Brush,x: number,y: number,s: number) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  fill(c,'#432832','M-47 -99L-55 0H-42L-27 -86H29L43 0H57L47 -102Z')
  line(c,'#9e573a',7,'M-41 -39H38M-53 -97H54')
  line(c,'#ffac5c',2,'M-53 -99H53M-42 -92L-53 -5M33 -90L46 -10')
  c.restore()
}

// 22 从有庆的高度看门槛，他从福贵伸来的手前退回娘身后
function stranger(c: Brush,t: number,p: number) {
  const reach = smooth((p-.08)/.39)
  const retreat = smooth((p-.37)/.42)
  const lose = smooth((p-.69)/.31)
  push(c,738,375,1.02+p*.114)
  village(c)
  fill(c,wash(c,363,720,'#f7af5b','#c47247','#452a35'),'M0 385Q163 351 350 396L1280 364V745H0Z')
  hatching(c,443,262,'#ffe58b61')
  hut(c,664,386,.38,t)
  for(let j=0;j<10;j++) {
    const x = j*72
    line(c,'#653938',8,`M${x} 445l-9 -56`)
    line(c,'#ffb368',2,`M${x-5} 443l-9 -54`)
  }
  line(c,'#623a37',6,'M-25 409H699M-20 430H711')
  block(c,'#342230',821,0,490,720)
  block(c,'#7c4139',805,0,63,616)
  block(c,'#fc9b58',805,0,8,616)
  for(let j=0;j<7;j++) {
    block(c,j%2?'#623637':'#402834',875+j*68,0,65,614)
    block(c,'#99523a',875+j*68,0,3,613)
  }
  block(c,'#33202c',869,363,488,47)
  oval(c,'#332532',1163,268,40,41)
  line(c,'#b67a47',5,'M1159 266C1101 287 1140 348 1173 316Q1199 276 1159 266')
  block(c,wash(c,586,720,'#644035','#2b2230'),0,586,1280,136)
  block(c,'#de8651',0,585,1280,7)
  fill(c,'#ffbc674d','M0 587H798L1054 720H0Z')
  hatching(c,600,120,'#ffcd8245')
  // 父亲在门槛外坐低，松开的双臂缓缓落下
  const fx = 397+42*reach
  const fy = 599
  const arm: [number,number] = [-57-60*reach+54*lose,-113-31*reach+51*lose]
  stool(c,fx,fy,1.85)
  person(c,'福贵',fx,fy,1.88,t,{right:true,sit:true,lean:.24+.14*reach-.16*lose,nod:.03+.3*lose,
    mouth:sin(PI*smooth((p-.06)/.33))*.85,arm,farArm:[arm[0]+9,arm[1]+37]})
  const mother = 924
  const boy = 749+246*retreat
  oval(c,'#281f29a8',boy,587,76,9)
  person(c,'家珍',mother,590,1.73,t,{lean:.07-.14*retreat,nod:.37,
    arm:[-42+69*retreat,-125-16*retreat],farArm:[-48,-146]})
  person(c,'幼有庆',boy,585,2.58,t,{walk:-retreat*2,stride:123/(2.58*.4),nod:-.22-.11*retreat,lean:-.15+.32*retreat,
    arm:[-35-32*retreat,-170-33*retreat],farArm:[-51,-161],mouth:.47*sin(retreat*PI)})
  light(c,552,279,376,'#ffd07129')
  motes(c,t)
}

function firebox(c: Brush,t: number) {
  fill(c,'#352735','M-31 520V333H292L365 514Z')
  block(c,'#9e5340',0,332,304,18)
  fill(c,'#242432','M16 262H301Q278 340 149 336Q37 324 16 262Z')
  line(c,'#d67c48',4,'M22 263H297M34 283Q71 339 225 328')
  fill(c,'#121e2b','M54 503V434Q136 329 229 425V503Z')
  light(c,136,464,254+15*sin(t*8),'#fe7128b1')
  for(let i=0;i<12;i++) {
    const h = 46+28*sin(7*t+i*2.8)+7*sin(12*t+i)
    const x = 71+i*12
    fill(c,i%3?'#ff932e':'#ffdc58',`M${x} 489q-17 -20 6 -${h}q5 33 13 ${h}Z`)
  }
  line(c,'#3c2430',14,'M81 459L174 502M210 471L117 496')
  line(c,'#e56029',2,'M81 453L170 493M206 468L162 478')
  vapor(c,162,263,t,1.56,'#f9deacb0')
}

function supper(c: Brush,t: number,p: number) {
  const lean = smooth((p-.04)/.35)
  const serve = smooth((p-.36)/.34)
  const eat = smooth((p-.6)/.26)
  const rest = smooth((p-.74)/.26)
  push(c,648,322,1.098-.093*p)
  plaster(c,1280)
  windowFrame(c,424,84,448,229,true)
  firebox(c,t)
  block(c,wash(c,512,729,'#a0583d','#492b34'),0,512,1280,223)
  hatching(c,537,181,'#ffc67a46')
  // 屋梁上悬着收来的玉米和蒜辫
  for(let i=0;i<7;i++) {
    const x = 1033+i*31
    const h = 62+38*sin(i*4)
    const y = 47+h
    line(c,'#bd7544',2,`M${x} 47v${h+14}`)
    fill(c,'#b46c3d',`M${x} ${y}l-28 -27l16 51l28 18l10 -61Z`)
    oval(c,'#e39639',x,y+42,14,39,.08)
    for(let j=0;j<9;j++) {
      line(c,'#7f422c',1,`M${x-11} ${y+13+j*7}q13 6 22 0`)
      oval(c,gold,x-5,y+13+j*7,2.6,2.3)
    }
  }
  for (const x of [349,973]) {
    oval(c,'#371f2b9e',x,571,124,11)
    stool(c,x,565,1.49)
  }
  person(c,'家珍',973,565,1.49,t,{sit:true,lean:.29-.12*rest,nod:.21,arm:[-103,-121],farArm:[-89,-141]})
  person(c,'小凤霞',750,569,2.02,t,{nod:.21-.32*eat,arm:[-46,-184],farArm:[-37,-181]})
  const fatherHand: [number,number] = [-69-60*lean+53*rest,-116-28*lean+23*serve]
  const fx = 349
  const fy = 565
  const s = 1.49
  person(c,'福贵',fx,fy,s,t,{sit:true,right:true,lean:.21+.21*lean-.24*rest,nod:.13+.17*serve-.47*rest,
    arm:fatherHand,farArm:[-84,-112]})
  // 粗木饭桌，桌面上有四副碗筷
  fill(c,'#3b2630','M417 433L386 679H426L464 463H852L880 687H918L889 429Z')
  line(c,'#995038',5,'M429 451L403 652M868 458L899 662M414 577H891')
  fill(c,'#6c3533','M399 422L459 381H841L906 422V457H399Z')
  fill(c,wash(c,378,423,'#9d5039','#e5954d'),'M399 422L459 381H841L906 422Z')
  line(c,'#ffc170',3,'M399 422H905M459 381H841')
  line(c,'#4b2531',2,'M412 449H901M453 400H871')
  candle(c,631,392,t,.74)
  bowl(c,751,391,.69,true)
  bowl(c,844,409,.85,true)
  bowl(c,478,410,.84,true)
  for(const x of [444,763,844]) line(c,'#402634',2,`M${x} 410l46 5m-41 -8l45 5`)
  const hx = fx-fatherHand[0]*s
  const hy = fy+fatherHand[1]*s
  const spoonX = hx+55
  const spoonY = hy+20-12*lean+12*serve
  line(c,'#75402f',7,`M${hx} ${hy}L${spoonX} ${spoonY}`)
  line(c,'#ffbc63',2,`M${hx} ${hy-3}L${spoonX} ${spoonY-3}`)
  oval(c,'#743833',spoonX,spoonY,17,7,serve*.57)
  if(serve<1) oval(c,'#fff1ba',spoonX,spoonY-5,12*(1-serve),5*(1-serve))
  for(let i=0;i<20;i++) {
    const u = smooth((serve-.024*i)/.55)
    if(u>0 && u<1) oval(c,'#fff1ba',spoonX+u*14+8*sin(i*4),spoonY+u*u*44,2.6,1.6,i)
  }
  vapor(c,755,361,t,.56,'#ffeaba8c')
  vapor(c,482,370,t+.5,.62,'#ffeaba96')
  stool(c,646,582,.84)
  person(c,'幼有庆',651,580,2.14,t,{sit:true,lean:.16,nod:.12+.16*eat,mouth:.64*eat,arm:[-61,-177-28*eat],farArm:[-80,-176-25*eat]})
  bowl(c,590,445-24*eat,.76,true)
  light(c,632,314,211+12*sin(t*5),'#ffc26b40')
  light(c,212,474,351+14*sin(t*7),'#fc812638')
  motes(c,t)
}

export function returnHome(c: Brush, shot: number, t: number, p: number) {
  c.save()
  c.lineCap = c.lineJoin = 'round'
  switch(shot) {
    case 16: conscription(c,t,p); break
    case 17: forcedMarch(c,t,p); break
    case 18: snowbound(c,t,p); break
    case 19: longing(c,t,p); break
    case 20: fare(c,t,p); break
    case 21: fever(c,t,p); break
    case 22: stranger(c,t,p); break
    case 23: supper(c,t,p); break
  }
  c.restore()
}
