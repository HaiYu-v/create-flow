import {type Brush, amber, beat, fill, ink, line, oval, randomSource, smooth, wash} from './水田'
import {person} from './人物'

const {PI, sin, cos, abs} = Math

function light(c: Brush, x: number, y: number, r: number, color: string) {
  const glow = c.createRadialGradient(x,y,0,x,y,r)
  glow.addColorStop(0,color)
  glow.addColorStop(1,color.slice(0,7)+'00')
  c.fillStyle = glow
  c.fillRect(x-r,y-r,2*r,2*r)
}

function flecks(c: Brush, t: number, x: number, y: number, w: number, h: number) {
  const rand = randomSource(457)
  for (let i=0; i<72; i++) {
    const size = .5+rand()*1.6
    oval(c,'#fff6c181',x+rand()*w+15*sin(i+t),y+rand()*h+9*cos(i+t*.8),size,size*.65,i)
  }
}

function silk(c: Brush, x: number, y: number, size: number, t: number) {
  c.save()
  c.translate(x,y)
  c.scale(size,size)
  c.rotate(.08*sin(t*3))
  fill(c,'#902436','M-14 4Q-17 39 -42 62L-23 58L-21 75L2 18L11 67L22 56L35 61L11 3Z')
  fill(c,'#ef4930','M-15 10L-3 5L-21 53L-37 60Q-20 44 -15 10M8 7L22 54L32 59L13 5Z')
  for (let i=0; i<12; i++) {
    c.rotate(PI/6)
    fill(c,i%2?'#db3825':'#a6262a','M-2 0Q-25 -26 -4 -32L8 -29L10 -19Z')
    fill(c,i%2?'#ff8e46':'#ff5530','M-10 -17L-10 -26L-5 -31L7 -29L-3 -26L-5 -9Z')
  }
  oval(c,'#922333',0,0,15,13)
  fill(c,'#ff632d','M-12 -5L-2 -13L10 -10L14 3L6 -5L-4 -5L-6 6L4 2L6 10L-4 11Z')
  line(c,amber,1.7,'M-12 -5L-3 -13L6 -11M-6 5L1 2')
  c.restore()
}

function lantern(c: Brush, x: number, t: number) {
  c.save()
  c.translate(x,34)
  c.rotate(.05*sin(t*2+x))
  line(c,'#502c32',5,'M0 -62V62M0 146V186')
  fill(c,'#b62825','M-5 166L-11 224L9 222L5 166Z')
  for (let i=-3; i<4; i++) line(c,'#f65827',1.4,`M${i} 171l${i*2} ${48+i*2}`)
  oval(c,wash(c,42,152,'#a02128','#f94a24','#b42027'),0,96,69,55)
  for (let i=-4; i<=4; i++) {
    line(c,'#ffaf4e9c',1.6,`M${i*6} 46Q${i*28} 95 ${i*6} 147`)
  }
  fill(c,'#73212b','M-30 48V36H30V48ZM-28 144H28V156H-28Z')
  line(c,amber,3,'M-29 46H29M-27 147H27M-4 173H4')
  light(c,-18,93,94,'#ffac3b72')
  c.restore()
}

function courtyard(c: Brush, t: number) {
  c.fillStyle = wash(c,0,720,'#e8744b','#ffd586','#ffdfa0','#df8e53','#754340')
  c.fillRect(0,0,1280,720)
  oval(c,'#fff7c6',435,208,75,75)
  light(c,435,208,244,'#fff2a987')
  fill(c,'#d58457','M0 289Q180 124 335 255T682 213Q800 95 1063 255V450H0Z')
  fill(c,'#ae6250','M0 387L223 228L333 296Q391 346 515 296T761 285Q899 328 1090 209V451H0Z')
  const rand = randomSource(32)
  for (let i=0; i<145; i++) {
    const x = 195+rand()*840
    oval(c,'#794a45',x,359+rand()*42,8+rand()*28,10+rand()*36)
  }
  for (let j=0; j<6; j++) {
    const x = 236+j*143
    c.save()
    c.translate(x,378+sin(j*12)*28)
    fill(c,'#ffcf8a','M0 52V-15L37 -54L74 -16V52Z')
    fill(c,'#af694b','M74 -17H151V52H74Z')
    fill(c,'#473441','M-9 -10L34 -60H119L163 -13H70L37 -51L0 -10ZM24 52V11H43V52M30 -13V-27H39V-13M97 25V1H119V25')
    line(c,amber,2,'M-9 -10L34 -60H119')
    for (let k=0;k<15;k++) line(c,'#886054',1,`M${39+k*5.6} -58l34 42`)
    c.restore()
  }
  fill(c,wash(c,420,720,'#ffc171','#bd6944','#452e3a'),'M0 419H1280V720H0Z')
  fill(c,'#763a37a8','M0 430L364 441L0 630ZM1280 420L951 439L515 720H1280Z')
  for (let i=0; i<170; i++) {
    const x = rand()*1280
    const y = 433+rand()*249
    oval(c,i%3?'#743b3754':'#ffe5a054',x,y,rand()*35,1+rand()*1.5,-.04)
  }
  // 门扇上的剪纸和黄铜门环
  for (const side of [1,-1]) {
    c.save()
    if (side<0) { c.translate(1280,0); c.scale(-1,1) }
    fill(c,wash(c,0,508,'#382635','#ab583a','#582d33'),'M0 0H269V472L0 552Z')
    for (let x=5; x<265; x+=43) {
      line(c,'#412933',3,`M${x} 0v${547-x*.3}`)
      line(c,'#e18b4f',1,`M${x+3} 77v${447-x*.3}`)
      for (let i=0;i<7;i++) line(c,'#532c304d',1.4,`M${x+rand()*39} ${rand()*395}l2 59`)
    }
    fill(c,'#392532','M251 0H288V479L251 487ZM0 403L260 371V398L0 434Z')
    line(c,'#ffb25e',4,'M289 12V479M0 403L250 372')
    oval(c,'#6e2929',113,243,84,84)
    oval(c,'#d43422',113,243,80,80)
    for (let i=0; i<2; i++) {
      c.save()
      c.translate(58+55*i,188)
      line(c,'#ffce73',5,'M3 9H52M27 1V20M7 21H48M9 32H46V49H9ZM16 50L21 63M39 50L34 63M0 63H55M7 76H48V100H7Z')
      c.restore()
    }
    oval(c,'#492835',217,302,20,19)
    line(c,'#d78948',5,'M217 302a13 17 0 1 0 1 0')
    c.restore()
  }
  fill(c,'#362635','M0 0H1280V40H0Z')
  for (let j=0;j<4;j++) {
    const x = j*320
    fill(c,'#97202b',`M${x} 5q157 95 320 0v27q-165 133 -320 1Z`)
    line(c,'#ef4425',14,`M${x} 16q162 120 320 0`)
    line(c,'#ff8c40',2,`M${x} 19q154 120 320 0`)
    silk(c,x,24,.94,t)
  }
  lantern(c,309,t)
  lantern(c,971,t)
}

function ceremony(c: Brush, t: number, p: number) {
  const offer = smooth((p-.13)/.36)
  const bow = smooth((p-.53)/.22)-.82*smooth((p-.79)/.21)
  const lift = sin(PI*offer)
  const zoom = 1+.15*smooth(p)
  c.translate(640,309)
  c.scale(zoom,zoom)
  c.translate(-640,-309)
  courtyard(c,t)
  oval(c,'#5b2e377a',611,553,380,16)
  oval(c,'#522b3678',884,487,140,8)
  person(c,'中年',914,490,.92,t,{nod:.08+.13*bow,arm:[-52,-175],farArm:[-50,-180]})
  fill(c,'#492a2d','M310 466H403V478H310ZM316 471V513H325L330 471M383 470L390 513H398V467Z')
  person(c,'病家珍',348,511,1,t,{sit:true,right:true,lean:.12,nod:.08+.16*bow,arm:[-53,-96]})
  const scale = 1.31
  const nearX = 87+8*offer
  const nearY = -178-16*offer+12*bow
  const leftX = 517
  const rightX = 763
  const y = 558
  const brideLean = .03+.31*bow
  const brideNod = .04+.28*bow
  person(c,'凤霞',leftX,y,scale,t,{
    right:true,lean:brideLean,nod:brideNod,
    arm:[-43-49*offer,-218-21*lift+24*offer+12*bow],farArm:[-nearX,nearY],
  })
  person(c,'二喜',rightX,y,scale,t,{
    lean:.07+.31*bow,nod:.1+.25*bow,arm:[-nearX,nearY],farArm:[-76-12*offer,nearY+9],
  })
  // 彩绸两头握在掌心，随新人对拜下垂
  const left = leftX+scale*nearX
  const right = rightX-scale*nearX
  const hand = y+scale*nearY
  const loop = `M${left} ${hand}q-52 119 -76 54Q532 333 ${leftX+6+bow*34} ${283+bow*9}M${right} ${hand}q55 115 80 49Q762 333 ${rightX-10-bow*34} ${282+bow*9}`
  line(c,'#a22627',16,loop)
  line(c,'#ff5529',7,loop)
  line(c,'#ffac50',1.5,loop)
  silk(c,leftX+7+bow*34,281+bow*9,.65,t)
  silk(c,rightX-11-bow*34,280+bow*9,.79,t)
  silk(c,640,hand+20,.94,t)
  // 头花沿用人物的髋、颈两个支点，俯身时别在辫根上。
  c.save()
  c.translate(leftX,y-150*scale)
  c.scale(scale,scale)
  c.rotate(brideLean+.012*sin(t*2.5+leftX*.004))
  c.translate(4,-89)
  c.rotate(brideNod+.018*sin(t*2.1))
  silk(c,-23,-28,.36,t)
  c.restore()
  light(c,447,218,256,'#ffb54f38')
  const rand = randomSource(832)
  for (let i=0; i<84; i++) {
    const x = rand()*1220+26
    const fall = (rand()+p*(.59+rand()*.53))%1
    const y = fall*768-60
    const turn = t*4+i
    if (x>440 && x<830 && y<350 && i%4) continue
    oval(c,i%3?'#eb3b21':'#ffb63f',x+sin(i+3*t)*33,y,3+rand()*6,1+abs(3*sin(turn)),turn)
  }
}

// 卧姿以枕面为支点，耳后压在枕上的发丝与鬓边的散发分层
function bedside(c: Brush, older: boolean, closed: number) {
  fill(c,'#665755','M-170 52Q-111 18 -23 -10L123 -43L141 67L114 105H-183Z')
  fill(c,older?'#b98a65':'#f3d9a6','M-169 63Q-109 19 -58 22Q-26 -2 21 -15Q59 -17 117 -46Q125 -29 119 -18L140 45L126 63L130 81Q81 70 44 86L-113 89Z')
  fill(c,older?'#835345':'#b6aa8e','M-118 59L-4 26L21 43L75 17L53 42L115 8L82 37L118 33L45 64L112 63L13 95L-83 88Z')
  line(c,'#ffdf9d',2,'M23 -14Q63 -18 116 -45L119 -30M93 -26L70 -8')
  oval(c,ink,53,8,34,31,.27)
  for (let i=0; i<9; i++) line(c,'#363239',1.3,`M39 6q65 ${i*4} ${56+i*2} ${14+i*4}`)
  c.save()
  c.rotate(.72+.065*closed)
  fill(c,'#a46346','M-35 17L-24 43L-34 86L18 74L9 19Z')
  fill(c,'#733c33','M-26 41L-24 61L-1 48L13 19Z')
  fill(c,wash(c,-53,49,'#ffe4a9',older?'#d09260':'#edab7c','#b57153'),
    'M-52 -17Q-53 -60 4 -52Q43 -48 43 -3L20 21L-5 37L-26 46Q-42 52 -46 40L-46 34L-50 31L-49 26L-52 21L-51 15Q-62 16 -58 9L-51 -5Z')
  fill(c,older?'#a76142':'#cf805a','M-51 -7L-28 -15L-34 -5L-21 6L-33 16L-23 16L-15 8L-8 -22L-14 -34L-23 -28L-44 -29L-16 -45L14 -37L6 11L-20 34L-29 33L-33 39L-44 42L-23 45L9 26L21 12L29 -37L-12 -52L-51 -39Z')
  fill(c,'#ffdda2','M-51 -27L-38 -23L-49 -18L-43 -17L-51 -9L-56 11L-42 14L-56 14L-59 11L-52 -5Z')
  line(c,'#fff0bf',2,'M-51 -35L-52 -8L-59 10Q-59 13 -55 13M-51 18L-51 22M-45 36Q-46 46 -36 46')
  fill(c,'#643633','M-48 -10Q-40 -20 -25 -17L-35 -15L-43 -11Z')
  const open = 1-closed
  oval(c,'#462629',-41,-2,3.2,4*open)
  oval(c,'#fff3c7',-42,-3,1,1.3*open)
  line(c,'#381e26',2,`M-48 -3Q-40 ${4-11*open} -30 -5M-47 -2l-4 -2`)
  line(c,'#91533f',1.2,'M-45 4Q-40 7 -31 1M-53 15l6 -2M-48 25L-39 25')
  fill(c,'#a3453a','M-51 24Q-47 22 -39 25L-33 23L-41 28L-49 29Z')
  line(c,'#70312e',1.3,'M-51 26Q-45 27 -36 25')
  fill(c,'#202a34','M-53 -25Q-61 -51 -29 -66Q32 -94 59 -42Q76 -7 43 24L38 32L13 37L17 19L8 15L4 -6L-3 -10L-11 -30L-21 -42Q-26 -31 -45 -28L-40 -36Z')
  fill(c,older?'#696460':'#43404a','M-51 -34Q-43 -58 -24 -63L-30 -57Q-6 -78 29 -60L11 -60L27 -53L12 -54L30 -35L1 -46L10 -24L-12 -44L-18 -54L-23 -45L-25 -54Z')
  fill(c,'#151f2b','M42 -47Q62 -12 47 9L43 4L38 21L21 26L14 -15L23 -9L13 -30L29 -17L24 -38L49 -16Z')
  line(c,older?'#ffdda0':'#e6a268',2,'M-55 -34Q-52 -59 -13 -70Q12 -76 31 -62')
  fill(c,'#c78158','M4 9Q-1 -9 13 -12Q30 -14 20 7Q12 19 4 9Z')
  line(c,'#824134',2,'M7 1Q12 -11 18 -6L12 5L14 6')
  line(c,'#ffcd84',1.6,'M3 2Q4 -14 16 -12')
  for (let i=0;i<9;i++) {
    line(c,older?'#d0af83':'#836052',1,`M${-18+i*3} ${-57+i}q14 ${i*2} ${i*1.4+20} ${33+i}`)
  }
  if (older) {
    line(c,'#915038',1.15,'M-49 -23l12 -5M-49 -19l10 -4M-32 -3l7 -1M-32 -1l6 3M-42 10l10 -3M-42 14l8 12M-40 16l9 7M-31 30l4 -2')
    line(c,'#ffc47c',1,'M-48 -21l8 -2M-42 12l9 -4M-37 17l5 6')
  }
  c.restore()
  fill(c,older?'#5d4142':'#8b9d99','M-204 56Q-165 10 -92 20L-72 12Q-32 42 -24 76L-5 70L35 98H-200Z')
  fill(c,older?'#96614a':'#f2e4b5','M-171 33L-86 17L-61 29L-80 35L-115 29ZM-84 22L-73 12Q-30 41 -25 77L-31 86Q-47 47 -84 22Z')
  line(c,amber,1.5,'M-164 31Q-142 17 -92 20L-72 12Q-54 26 -45 37')
}

function blossomWindow(c: Brush, t: number) {
  c.fillStyle = wash(c,0,720,'#5b7276','#a6b8a7','#72908a','#354c58')
  c.fillRect(0,0,1280,720)
  c.fillStyle = wash(c,0,342,'#fdb77f','#ffe6af','#fff7c9')
  c.fillRect(66,0,798,342)
  fill(c,'#daa179','M66 275Q280 107 477 254T864 224V342H66Z')
  fill(c,'#9e8265','M66 306Q120 185 264 288T636 287Q741 237 864 302V342H66Z')
  const rand = randomSource(214)
  c.save()
  c.translate(66,0)
  c.rotate(.012*sin(2*t))
  fill(c,'#664039','M0 255Q114 44 247 82L359 34L258 88Q120 64 33 257L0 308ZM106 131L112 33L120 106L202 42L120 131Z')
  line(c,'#7e4e3c',4,'M131 110Q273 121 314 162L390 156M276 133L323 107L387 101M285 65L309 28L361 11M44 227Q183 203 245 153M103 210L162 166M199 80L229 50')
  for (const [x,y] of [[123,71],[178,75],[238,73],[295,51],[345,30],[227,118],[314,139],[373,105],[183,182],[238,160],[88,201]]) {
    for (let i=0;i<21;i++) {
      const px = x+rand()*91-42
      const py = y+rand()*50-23
      if (i%4===0) oval(c,'#938242',px,py,11,3,rand()*3)
      else {
        const r = 3+rand()*6
        for (let k=0;k<5;k++) oval(c,['#e89369','#fca681','#fff3cc','#ffd1a1'][i%4],px+r*cos(k*1.256),py+r*sin(k*1.256),r,r*.75,k)
        oval(c,'#e47e45',px,py,r*.53,r*.53)
      }
    }
  }
  c.restore()
  for (let i=0;i<19;i++) oval(c,'#ffebc4',145+i*30+32*sin(i+t),(i*73+61*t)%338,6,2.6,i+2*t)
  for (let i=0;i<5;i++) {
    const x = 65+200*i
    line(c,'#896451',15,`M${x} 0V346`)
    line(c,'#ffe59e',3,`M${x+8} 0V346`)
  }
  line(c,'#855646',14,'M65 196H860M65 342H870')
  line(c,'#fcca81',4,'M65 189H860M59 335H878')
  fill(c,'#425b61','M0 374H1280V398H0Z')
  line(c,'#c7c5a5',3,'M0 374H1280')
  // 隔帘与窗棂投在石灰墙上的光
  const sway = 14*sin(2*t)
  fill(c,wash(c,0,438,'#fff3c8','#ced1af','#85968c'),`M824 0Q837 212 ${765+sway} 425L935 459L989 0Z`)
  for (let i=0;i<4;i++) fill(c,'#526e714f',`M${848+35*i} 0l${sway-43} 431l-28 -4Z`)
  fill(c,'#ffdb9240','M66 199H256L678 720H480ZM276 198H457L882 720H713Z')
  light(c,381,142,405,'#ffe7ac67')
}

function newborn(c: Brush, t: number) {
  c.save()
  c.rotate(-.35+.034*sin(4*t))
  fill(c,'#926154','M-97 8Q-105 -39 -17 -47L29 -51Q91 -66 105 -9Q112 40 39 50L-52 40Q-96 44 -97 8Z')
  fill(c,wash(c,-47,50,'#fff7ce','#f2d7a0','#c89166'),'M-98 8Q-101 -42 -22 -48L34 -55Q100 -66 106 -8L90 21L42 41L-57 34Q-92 37 -98 8Z')
  oval(c,'#995549',53,-6,42,39,-.2)
  oval(c,'#ef9c69',50,-8,35,34)
  fill(c,'#ffbd83','M16 -3Q7 -27 39 -38Q59 -38 70 -24L45 -19L41 -7L32 2L38 6L46 9L30 16Z')
  fill(c,'#573739','M21 -30Q53 -65 82 -27L87 -7L79 -11L75 -18L67 -14L64 -26L57 -21L48 -31L42 -26L38 -30Z')
  line(c,'#723431',2,'M22 -9q5 5 11 0M48 -8q5 6 11 0M37 -3l-4 4l5 2')
  oval(c,'#7c3032',39,11,5,2+3*abs(sin(t*5)))
  oval(c,'#d47851',77,1,5,8)
  fill(c,'#fff4c7','M-82 -31Q-17 -27 34 30L-7 35L-45 10L-86 -10ZM-35 42Q-15 20 1 17L89 9L67 34L37 47Z')
  fill(c,'#cca377','M-80 -29L-37 -12L-65 -12L-37 23ZM-63 30L-8 -10L1 0L-30 33ZM-21 37L57 18L28 40Z')
  line(c,'#d65a39',6,'M-39 -42Q-19 -9 -39 36M-47 -39Q-27 -9 -46 34')
  line(c,'#fffbcc',2,'M-96 -8Q-90 -43 -30 -46L36 -55Q84 -60 100 -29M-14 28L89 9')
  c.restore()
}

// 低液面的输血瓶，输血管从床头垂至被边
function bottle(c: Brush, t: number, wristAngle: number) {
  line(c,'#354954',9,'M1198 566V53Q1198 34 1178 34H1082Q1064 34 1067 49')
  line(c,'#e0c99e',2,'M1194 548V53Q1194 38 1178 38H1083')
  line(c,'#515053',2,'M1067 46L1032 86M1067 46L1101 86')
  fill(c,'#ffedba87','M1032 90Q1032 81 1041 81H1092Q1101 81 1101 90V171Q1102 184 1078 191V209H1056V191Q1032 184 1032 171Z')
  fill(c,'#91383a','M1036 145H1097V170Q1097 183 1075 187V203H1059V187Q1036 182 1036 170Z')
  line(c,'#ffedbe',3,'M1036 165V92Q1036 85 1044 85H1092M1041 103V146M1098 156V171')
  for (let i=0;i<6;i++) line(c,'#5d5051',1.6,`M1093 ${105+i*10}h${i%2?-7:-13}`)
  fill(c,'#3d3b42','M1052 197H1081V210H1052Z')
  const tube = `M1067 243C1068 496 865 520 ${800-78*cos(wristAngle)} ${462-78*sin(wristAngle)}`
  line(c,'#e0d7b5',5,'M1067 210V220'+tube)
  line(c,'#924139',2.5,tube)
  line(c,'#fbe7bb',2,'M1062 219H1072V243H1062Z')
  oval(c,'#9d3d3a',1067,222+18*((t/beat)%1),2,3)
}

function maternity(c: Brush, t: number, p: number) {
  const turn = smooth((p-.24)/.63)
  const fade = smooth((p-.6)/.34)
  const close = smooth((p-.46)/.25)
  const zoom = 1.08+.14*turn
  c.translate(640,360)
  c.scale(zoom,zoom)
  c.translate(-600-111*turn,-344)
  blossomWindow(c,t)
  fill(c,'#3a5058','M1170 588V303Q1170 278 1191 278H1212Q1233 278 1233 303V627Z')
  line(c,'#eddeb3',4,'M1177 555V307Q1177 286 1193 286H1211')
  const rush = sin(2*PI*t/beat)*(1-fade)
  person(c,'医生',712,557,1.32,t,{right:true,lean:.21+.12*close,nod:.33+.13*fade,
    arm:[-68,-126+5*rush],farArm:[-92,-142+3*rush]})
  fill(c,'#ded3ac','M216 464L1181 420L1244 552L1238 676H135Z')
  c.save()
  c.translate(951,349+close*5)
  c.scale(1.14,1.14)
  bedside(c,false,close)
  c.restore()
  // 被褥随呼吸起伏，最后一口气之后静止
  const breath = (1-close)*sin(t*4)*4+close*9
  fill(c,wash(c,370,659,'#a7c6ae','#648a84','#344f5a'),
    `M129 529Q284 465 411 449L617 420Q686 ${354+breath} 796 ${383+breath}L900 499L1125 523L1151 720H104Z`)
  fill(c,'#42646a','M326 520L635 438L566 477L756 430L678 473L804 466L938 559L849 524L892 645L767 521L537 597L625 533L268 627Z')
  fill(c,'#e0dcb3',`M748 ${376+breath}L795 ${382+breath}L904 500L1026 521L1006 553L871 519Z`)
  line(c,'#fff1bc',3,`M350 460L617 420Q686 ${354+breath} 796 ${383+breath}L900 499`)
  const wristAngle = -.24*smooth((p-.61)/.18)
  bottle(c,t,wristAngle)
  c.save()
  c.translate(800,462)
  c.rotate(wristAngle)
  fill(c,'#d2d0b0','M90 17Q51 -4 9 -9L-54 -15L-59 16L16 28L109 45Z')
  fill(c,'#809188','M61 12L-30 2L-18 12L-56 10L-58 17L102 44Z')
  fill(c,'#c2835e','M-52 -9L-89 -13L-120 -5L-136 7L-132 13L-99 7L-83 14L-53 11Z')
  line(c,'#864834',1.8,'M-134 10l25 -9M-126 12l21 -8M-111 -5l12 -4')
  line(c,'#ffdc96',2,'M-129 1L-117 -6L-88 -13L-55 -9')
  fill(c,'#f8e8bd','M-85 -14L-69 -12L-71 14L-89 12Z')
  c.restore()
  const present = smooth((p-.03)/.35)
  const rock = 3*sin(t*PI/beat)
  person(c,'护士',366,635,1.72,t,{right:true,lean:.06+.11*present,nod:.14+.23*present,
    arm:[-44-18*present,-155-10*present+rock],farArm:[-87-21*present,-170-14*present+rock]})
  c.save()
  c.translate(495+34*present,335-18*present+rock*1.72)
  c.scale(1.16,1.16)
  newborn(c,t)
  c.restore()
  line(c,'#354954',18,'M165 718V555Q165 531 191 531H1097Q1124 531 1124 555V714M330 532V720M889 532V720')
  line(c,'#d2be98',3,'M157 718V555Q157 524 191 524H1097')
  flecks(c,t,153,29,700,432)
  c.fillStyle = wash(c,0,670,'#233e550f','#1e35476e')
  c.globalAlpha *= fade
  c.fillRect(0,0,1280,720)
}

function oilLamp(c: Brush, t: number, dim: number) {
  c.save()
  c.translate(161,557)
  oval(c,'#201c27',0,8,85,12)
  fill(c,wash(c,-90,0,'#e1994f','#7e4e3e','#342836'),'M-23 -103H23L19 -85Q66 -51 43 -23L33 -13L57 -5L55 4H-55L-57 -5L-35 -15Q-68 -54 -20 -85Z')
  fill(c,'#392630','M-28 -103H28V-92H-28ZM-16 -90L-10 -72L20 -55L11 -82ZM-48 -40Q-7 -29 47 -48L42 -26Q0 -15 -42 -24Z')
  line(c,'#edac60',3,'M-52 0H48M-25 -99H26M-22 -81Q-46 -61 -43 -45M-34 -32L-8 -29')
  fill(c,'#ffda9136','M-21 -102C-58 -135 -14 -156 -22 -214H22C13 -155 60 -132 20 -102Z')
  line(c,'#ffcf81',2,'M-22 -102C-58 -135 -14 -156 -22 -214H19M20 -143Q31 -122 20 -109M-22 -148L-27 -128')
  const glow = (1-dim)*(.93+.06*sin(11*t)+.04*sin(22*t))
  const flick = 4*sin(t*8)
  light(c,0,-130,56+glow*216,'#ff9d2b79')
  line(c,'#39242b',5,'M0 -98V-113')
  c.translate(0,-109)
  c.scale(.4+glow*.6,.2+glow*.8)
  fill(c,'#ff972b',`M0 2Q-26 -5 ${flick} -63Q26 -7 0 2Z`)
  fill(c,'#fff4b3',`M0 0Q-15 -3 ${flick} -42Q14 -5 0 0Z`)
  c.restore()
}

function farewell(c: Brush, t: number, p: number) {
  const close = smooth((p-.17)/.37)
  const bend = smooth((p-.45)/.46)
  const dim = smooth((p-.58)/.35)
  const zoom = 1+.12*smooth(p)
  c.translate(614,365)
  c.scale(zoom,zoom)
  c.translate(-614,-365)
  c.fillStyle = wash(c,0,720,'#292533','#794438','#a05b3c','#302835')
  c.fillRect(0,0,1280,720)
  const rand = randomSource(321)
  for (let j=0;j<75;j++) {
    const x = rand()*1280
    const y = rand()*380
    line(c,'#ffbe7640',rand()*2,`M${x} ${y}l${rand()*76} -3`)
  }
  fill(c,'#271f2a','M0 42L1280 0V63L0 101ZM60 0H122V513H60ZM997 0H1067V475H997Z')
  line(c,'#c57646',3,'M0 103L1136 68M121 116V387M996 82V467')
  c.fillStyle = wash(c,72,324,'#3d5468','#83747a','#ea9763')
  c.fillRect(523,68,439,252)
  oval(c,'#fff1bf',619,148,36,36)
  fill(c,'#554652','M523 238L643 176L727 231L807 182L962 264V320H523Z')
  fill(c,'#393744','M523 290L598 224L712 245L836 201L962 217V325H523Z')
  for (let j=0;j<4;j++) {
    c.save()
    c.translate(941-j*36,330)
    c.rotate(-.28-.04*sin(t*2+j))
    line(c,'#272835',5,'M0 0V-277M0 -138L-47 -172M0 -181L33 -214')
    for (let i=0;i<15;i++) {
      const x = rand()*95-64
      const y = -218+rand()*120
      fill(c,'#282c38',`M${x} ${y}q-16 9 -26 36q18 -11 26 -36`)
    }
    c.restore()
  }
  for (let i=0;i<6;i++) line(c,'#312430',i%5?11:21,`M${523+88*i} 64V325`)
  line(c,'#30232d',13,'M523 196H962M520 299H965M519 76H967')
  line(c,'#29202a',29,'M497 327H988')
  line(c,'#dd8f55',2,'M495 313H985M525 304V88M709 195H944')
  fill(c,'#482d33','M0 146L185 161V456H0ZM1087 354H1280V640H1087Z')
  line(c,'#c67242',5,'M182 175V421M14 169L154 185M1101 355H1280')
  // 靠窗的旧木柜、药罐和药勺
  fill(c,'#2a2630','M1138 288H1209L1204 299Q1252 312 1210 354H1138Q1096 324 1140 298ZM1130 279H1217L1202 269H1184V260H1165V269Z')
  line(c,'#2b2028',9,'M1130 312Q1112 231 1170 231T1210 316M1213 320L1272 289')
  line(c,'#db9058',2,'M1138 288H1184M1134 307L1126 322M1143 343L1157 346M1144 237Q1174 220 1201 244')
  fill(c,'#bda67a','M0 439L660 421L908 554L1088 720H0Z')
  c.save()
  c.translate(337,322+8*close)
  c.scale(-1.39,1.39)
  bedside(c,true,close)
  c.restore()
  const breath = (1-close)*sin(5*t)*5+close*8
  const quilt = `M224 504Q370 493 525 ${373+breath}Q583 ${355+breath} 684 424L930 497L1173 720H62Z`
  fill(c,wash(c,374,694,'#62716d','#354858','#242739'),quilt)
  c.save()
  c.clip(new Path2D(quilt))
  for (let row=0;row<9;row++) {
    for (let col=0;col<19;col++) {
      const x = 202+col*49+(row%2)*25
      const y = 387+row*34+.00032*(x-566)**2+breath
      for (let k=0;k<4;k++) oval(c,'#e2b77869',x+cos(k*PI/2)*7,y+sin(k*PI/2)*4,5.3,2.8,k*PI/2)
      oval(c,'#f9c17699',x,y,2,2)
    }
  }
  fill(c,'#1625349e','M440 660L667 457L577 565L649 539L600 566L777 501L998 550L864 620L733 546L618 604L673 599Z')
  fill(c,'#df9c5c52','M327 526L552 364L459 490L520 461L393 578Z')
  c.restore()
  line(c,'#c9996f',18,`M223 508Q373 496 525 ${377+breath}`)
  line(c,'#ffd591',3,`M226 501Q372 489 525 ${369+breath}Q573 ${355+breath} 613 ${384+breath}`)
  // 福贵俯身，家珍的手指在他两掌之间慢慢放松
  const handY = 435+17*close
  person(c,'晚年',880,704,2.04,t,{sit:true,lean:.33+ .38*bend,nod:.26+.42*bend,
    eyesClosed:bend>.74,arm:[-101,(handY-692)/2.04],farArm:[-112,(handY-721)/2.04]})
  c.save()
  c.translate(650,handY)
  c.rotate(.09*close)
  fill(c,'#5e4546','M-308 18L-215 -32L-125 -16L-71 -23L-65 34L-210 46Z')
  fill(c,'#876252','M-274 10L-212 -32L-131 -20L-88 -23L-95 18L-161 0L-142 12L-210 -7Z')
  fill(c,'#d3a073','M-108 -24L-76 -29L-65 36L-96 40Z')
  line(c,'#ffd284',3,'M-269 -5L-216 -33L-133 -17L-76 -29')
  fill(c,'#be754e','M-80 -13L-43 -13L-19 -20L9 -11L16 13L-16 25L-79 21Z')
  for (let i=0;i<4;i++) {
    const x = 3+i*4
    const y = -10+i*8
    const end = 12+24*close-2*i
    line(c,'#744235',9,`M${x-22} ${y}l19 -3l${end} ${11-8*close}`)
    line(c,'#df9561',7,`M${x-22} ${y-1}l19 -3l${end} ${10-8*close}`)
  }
  line(c,'#ffcf86',2,'M-77 -13L-50 -12L-19 -21L-2 -15')
  fill(c,'#ad5938','M47 6Q18 36 -16 29L-38 22Q-46 13 -34 13L-9 17L19 9L32 -1Z')
  line(c,'#77342f',2,'M-28 21L-6 25L10 21M-11 29L6 28')
  c.restore()
  fill(c,'#38232c','M0 519L296 525L391 590V720H0Z')
  fill(c,'#794335','M0 519L296 525L391 590L0 576Z')
  line(c,'#e28e50',4,'M0 575L391 590')
  oval(c,'#2b2129',289,564,64,9)
  fill(c,'#bfa583','M230 520Q240 567 277 565H302Q334 556 339 520Z')
  fill(c,'#594040','M315 525Q319 546 280 565L303 565Q328 561 339 520Z')
  oval(c,'#ffdaa0',285,521,55,9)
  oval(c,'#532b2a',285,522,49,6)
  line(c,'#e9b979',4,'M295 522L354 499')
  for (let j=0;j<3;j++) {
    const sway = 15*sin(t*3+j)
    line(c,'#ffdfa343',2,`M${268+j*11} 510q${sway} -16 3 -31t${-sway} -25`)
  }
  flecks(c,t,142,182,574,291)
  c.fillStyle = `rgba(19,31,51,${.46*dim})`
  c.fillRect(0,0,1280,720)
  oilLamp(c,t,dim)
}

function scaffold(c: Brush, x: number, y: number, size: number, bays: number) {
  c.save()
  c.translate(x,y)
  c.scale(size,size)
  for (let j=0;j<bays;j++) {
    const u = j*164
    line(c,'#634841',7,`M${u} -469V0M${u} -418l164 161l-164 162M${u} -257l164 162`)
    line(c,'#d38c58',2,`M${u-3} -469V0M${u} -422l164 161`)
    for (let k=0;k<3;k++) {
      const v = -95-k*162
      line(c,'#4c3a3a',9,`M${u-11} ${v}h187`)
      line(c,'#ecaa68',2,`M${u-11} ${v-4}h187`)
      for (let n=0;n<4;n++) line(c,'#332e35',2,`M${u-7} ${v+n*3-2}l14 -7`)
    }
  }
  line(c,'#523f40',8,`M${bays*164} -456V0`)
  c.restore()
}

function worksite(c: Brush, t: number, p: number, overcast: boolean) {
  c.fillStyle = overcast ? wash(c,0,480,'#475d6d','#b4ad98','#f3c685') : wash(c,0,467,'#c15d48','#ffac62','#ffe294')
  c.fillRect(-120,-60,1560,840)
  const rand = randomSource(971)
  c.save()
  c.translate(-39*p,0)
  oval(c,'#fff4c2',813,167,72,72)
  light(c,813,167,304,'#fff09468')
  for (let i=0;i<68;i++) {
    oval(c,overcast?'#56637940':'#fee19b49',rand()*1370+7*t,rand()*282,rand()*124,1+rand()*9,-.033)
  }
  // 远处的厂房、烟囱与吊臂
  fill(c,overcast?'#727779':'#b86e50','M-100 337L132 297V341L301 297V334L444 306V332H572L578 172H597L604 358H795L979 295V346L1138 301V348L1480 269V480H-100Z')
  for (let i=0;i<44;i++) {
    oval(c,'#65515a34',589+i*5+t*6,164-i*2.2+8*sin(i*.18+t),4+i*.62,4+i*.4)
    if (i%5) fill(c,'#7048447a',`M${i*32} 364h22v28h-22Z`)
  }
  line(c,'#574349',6,'M879 425V112H924V425M538 112H1333V84H538ZM873 85L897 4L940 85')
  line(c,'#59474a',2,'M541 85L897 3L1334 85M623 85L897 11L1152 85')
  for (let i=0;i<20;i++) line(c,'#77564b',3,`M${539+i*39} 110l18 -26l20 26`)
  for (let i=0;i<7;i++) line(c,'#6d514e',4,`M880 ${119+i*45}l42 42m-42 0l42 -42`)
  line(c,'#53444a',2,'M1137 113V218M1154 113V218')
  line(c,'#453644',6,'M1139 219H1153L1145 233Q1157 249 1143 247L1139 242')
  for (let k=0;k<200;k++) {
    const x = rand()*1540-103
    oval(c,overcast?'#4b555b':'#885044',x,420,rand()*29+9,rand()*32+4)
  }
  c.restore()
  c.save()
  c.translate(-124*p,0)
  fill(c,overcast?'#4c5256':'#704441','M-144 427V0H161V417H218V125H297V420H388V-20H462V420H1342V0H1480V454Z')
  for (let i=0;i<3;i++) {
    const y = 113+i*134
    fill(c,overcast?'#70665b':'#945744',`M-102 ${y}H507v33H-102Z`)
    line(c,'#3c323a',11,`M-102 ${y+31}H508`)
    line(c,'#eea35e',3,`M-102 ${y}H505`)
  }
  scaffold(c,-88,451,1.1,3)
  scaffold(c,1120,455,.91,3)
  person(c,'村民',364,385,.36,t,{right:true,lean:.31,nod:.24,arm:[-80,-188+28*sin(PI*t/beat)]})
  person(c,'村民',1050-56*p,450,.49,t,{walk:56*p/(.49*70),lean:.15})
  c.restore()
  c.fillStyle = overcast?wash(c,430,704,'#b58b62','#775c51','#29313e'):wash(c,430,708,'#eda15b','#a55a41','#4b3038')
  c.fillRect(-100,430,1510,326)
  fill(c,'#33293a70','M-100 436H305L732 747H-100ZM1179 431H1482V720H602Z')
  for (let i=0;i<217;i++) {
    const x = (rand()*1710-101-160*p)
    const y = 433+rand()*291
    const w = 1+rand()*(y-420)*.14
    fill(c,i%4?'#402d3782':'#f8bc6c9c',`M${x} ${y}l${w*.4} ${-w*.25}l${w} ${w*.21}Z`)
  }
}

function bricks(c: Brush, x: number, y: number, columns: number, rows: number, scale: number) {
  c.save()
  c.translate(x,y)
  c.scale(scale,scale)
  const rand = randomSource(170)
  for (let j=0;j<rows;j++) {
    for (let i=0;i<columns;i++) {
      c.save()
      c.translate(i*49+(j%2)*10,-j*22)
      c.rotate(rand()*.07-.035)
      fill(c,['#b54c2d','#8f4032','#bf6341','#99382b'][Math.floor(rand()*4)],'M0 0V-21H48V0Z')
      fill(c,'#713132','M38 0L37 -21H48V0ZM4 -18L22 -12L8 -14L13 -4Z')
      line(c,'#f59c54',1.7,'M0 -4V-21H46')
      line(c,'#682c2e',1,'M0 0H47M30 -17l-7 3M28 -11l4 -1')
      c.restore()
    }
  }
  c.restore()
}

function basket(c: Brush, x: number, y: number, swing: number) {
  c.save()
  c.translate(x,y)
  c.rotate(swing)
  oval(c,'#402831',0,124,59,8)
  bricks(c,-51,126,2,2,.94)
  fill(c,wash(c,116,180,'#ca7840','#965035','#4e3030'),'M-61 116Q-55 183 -30 186H31Q51 182 62 116Q0 128 -61 116Z')
  for (let i=-6;i<=6;i++) line(c,'#62332e',2.1,`M${i*9} 121l${-i*3} 60`)
  for (let j=0;j<9;j++) {
    const x = 57-j*2.6
    line(c,j%2?'#6a3f32':'#eca254',1.4,`M${-x} ${121+j*7}q${x} 16 ${2*x} 0`)
  }
  line(c,'#d58b49',5,'M-60 117Q0 132 61 117M-39 182Q0 192 38 182')
  line(c,'#573531',5,'M-53 135L0 1L53 135M-1 2L0 130')
  line(c,'#efb363',1.6,'M-55 134L-1 0L52 134M-2 5L-2 130')
  c.restore()
}

function labor(c: Brush, t: number, p: number) {
  const cycle = 2.5*p
  const step = 2*PI*cycle
  const bob = 3*cos(2*step)
  const tilt = .041*sin(step-.33)
  const x = 446+368*p
  const y = 549+15*p
  worksite(c,t,p,false)
  bricks(c,1016-202*p,474,9,4,1.04)
  bricks(c,1102-202*p,383,5,2,1.04)
  bricks(c,-60-202*p,485,6,3,.88)
  fill(c,'#44293384',`M${x-43} ${y}h104l-326 170h-252Z`)
  oval(c,'#41273387',x,y,93,8)
  for (const side of [-1,1]) oval(c,'#502e3563',x+side*210,y-7+side*tilt*161,81,8)
  const scale = 1.36
  const lean = .21+.034*cos(2*step-.5)
  person(c,'二喜',x,y,scale,t,{right:true,walk:cycle,stride:(368+160)/(2.5*scale),lean,nod:.12+.04*sin(step),
    arm:[-92,-224+bob+78*tilt],farArm:[51,-214+bob-69*tilt]})
  c.save()
  c.translate(x+scale*16,y+scale*(-231+bob))
  c.scale(scale,scale)
  c.rotate(tilt)
  // 扁担每次落脚回弹，前后两筐的惯性略有时差
  const flex = 10+3.8*cos(2*step-.91)
  const pole = `M-169 ${flex}Q0 ${-flex-3} 169 ${flex}`
  line(c,'#573735',12,pole)
  line(c,'#d68342',8,pole)
  line(c,'#ffd17a',2,`M-169 ${flex-4}Q0 ${-flex-8} 169 ${flex-4}`)
  for (const side of [-1,1]) {
    basket(c,side*157,flex-1,.074*sin(step+side*.24)-tilt)
    for (let j=-2;j<3;j++) line(c,'#764332',1.8,`M${157*side+j*3} ${flex-8}l-2 12`)
  }
  for (let j=0;j<4;j++) {
    line(c,'#7f3e30',5,`M${68+j*4} -5l-1 11`)
    line(c,'#de8351',3.4,`M${68+j*4} -6l-1 10`)
  }
  line(c,amber,1.3,'M67 -6L74 -8L81 -6')
  c.restore()
  light(c,812,171,260,'#ffb55038')
  flecks(c,t,122,181,961,348)
  bricks(c,-54-345*p,689,7,4,1.52)
  bricks(c,1273-345*p,728,7,5,1.43)
  line(c,'#302633',27,`M${120-344*p} 740l-208 -796M${1381-344*p} 742l315 -763`)
}

function concrete(c: Brush, width: number, height: number, depth: number, side: number) {
  // 原点在板的内侧下角，孔洞、模板木纹和缺角跟随板体一起运动
  c.save()
  c.scale(side,1)
  const rand = randomSource(764)
  const front = `M${-width} 0V${-height}H${-depth}V-92l-7 10l7 9V-19L${-depth-11} -15L${-depth-25} 0Z`
  fill(c,wash(c,-height,0,'#b4aa91','#8c8880','#565a61'),front)
  c.save()
  c.clip(new Path2D(front))
  for (let j=0;j<19;j++) {
    const y = -j*38
    line(c,'#47485454',1.6,`M${-width} ${y}l${width} -2`)
    line(c,'#efc79161',1.1,`M${-width} ${y+2}l${width} -2`)
    for (let k=0;k<11;k++) line(c,'#40394838',1+rand()*3,`M${-width*rand()} ${y+rand()*32}l${rand()*96} -2`)
  }
  for (let j=0;j<490;j++) {
    const x = -rand()*width
    const y = -rand()*height
    const s = rand()**3*5+1
    fill(c,j%3?'#352f383e':'#ffe0ab65',`M${x} ${y}l${s} ${-s*.6}l${s*.5} ${s}Z`)
  }
  line(c,'#52474a',2,`M${-depth} -80l-55 -25l-26 6l-16 -13l-52 7m52 -7l-27 -34m-107 -289l76 27l61 -12l28 13`)
  c.restore()
  fill(c,wash(c,-height,0,'#615952','#3d404a','#262b37'),
    `M${-depth} ${-height}L0 ${-height+17}V-17L-8 -5L${-depth-25} 0L${-depth-11} -15L${-depth} -19V-73l-7 -9l7 -10Z`)
  for (let j=0;j<6;j++) {
    const y = -height+49+j*(height-86)/5
    oval(c,'#c29c6f',-depth/2,y+2,depth*.28,24,.08)
    oval(c,'#242731',-depth/2,y,depth*.29,24,.08)
    oval(c,'#161d28',-depth/2+2,y+3,depth*.21,18,.08)
    line(c,'#71635b',1,`M-6 ${y+18}l-11 11`)
  }
  line(c,'#fcd187',3,`M${-width} ${-height}H${-depth}L0 ${-height+17}V-20`)
  line(c,'#e3b076',1.8,`M${-depth} ${-height}V-93l-8 11M${-depth} -72V-19L${-depth-21} -5`)
  c.restore()
}

function tin(c: Brush, x: number, y: number, angle: number) {
  c.save()
  c.translate(x,y)
  c.rotate(angle)
  line(c,'#35303b',6,'M-51 -39V-66Q-51 -78 -41 -78H41Q51 -78 51 -66V-39')
  line(c,'#d99f67',2,'M-54 -53V-70L-46 -79H22')
  fill(c,wash(c,-54,0,'#d9c8a8','#b9ad94','#756e69'),'M-50 -55H50L48 -8Q46 0 37 0H-42L-49 -8Z')
  fill(c,'#635d5a','M21 -52H50V-11L40 0H17L30 -15L23 -25L40 -28Z')
  line(c,'#414452',7,'M-52 -49H51M-48 -25H46')
  line(c,'#ffde94',2,'M-48 -53H42M-47 -29H2M-43 -9V-21')
  oval(c,'#3e3540',-46,-37,5,6)
  line(c,'#9a352a',9,'M-10 -56V-3M2 -56V-3')
  line(c,'#ed7241',1.8,'M-13 -55V-3M-2 -55V-3')
  c.restore()
}

function accident(c: Brush, t: number, p: number) {
  const warn = smooth((p-.15)/.2)
  const retreat = smooth((p-.31)/.27)
  const slide = smooth((p-.32)/.30)
  const impact = Math.max(0,p-.62)
  const after = smooth(impact/.36)
  const shake = 11*sin(impact*114)*Math.exp(-impact*18)
  c.translate(640+shake,357+shake*.63)
  c.scale(1.04+.074*p,1.04+.074*p)
  c.translate(-640,-357)
  worksite(c,t,p*.35,true)
  fill(c,'#3c334088','M0 552L1008 527L1368 611L342 675L0 652Z')
  line(c,'#453438',16,'M38 613L548 469M21 652L588 480')
  line(c,'#dd9b59',4,'M38 605L548 461M21 644L588 472')
  const x = 652+112*retreat
  const lean = .12-.29*retreat
  const hand = -56-44*warn
  const handY = -155-80*warn
  oval(c,'#3c303990',x,572,121,12)
  person(c,'二喜',x,573,1.46,t,{lean,nod:.17-.54*warn+.58*retreat,walk:-retreat,stride:112/1.46,
    arm:[hand,handY+15*retreat],farArm:[hand+4,handY+49],mouth:.74*warn})
  c.save()
  c.translate(824,577)
  concrete(c,659,703,73,-1)
  fill(c,'#2529385e','M70 -515L552 -654V0H426L488 -515L100 -439Z')
  c.restore()
  // 吊索先绷紧再脱钩，预制板下滑并向固定板合拢
  const edge = 455+25*warn+351*slide
  const base = 517+20*warn+66*slide
  const angle = -.17+.035*warn+.135*slide
  const hookX = edge-211*cos(angle)+525*sin(angle)
  const hookY = base-211*sin(angle)-525*cos(angle)
  const loose = smooth((p-.3)/.29)
  const ropeX = hookX-294*loose
  const ropeY = hookY-67*loose
  line(c,'#35313a',8,`M${ropeX-49} -122Q${ropeX-109*loose} -22 ${ropeX} ${ropeY}q6 26 18 10`)
  line(c,'#bd8756',2,`M${ropeX-52} -122Q${ropeX-109*loose-3} -22 ${ropeX-3} ${ropeY}`)
  c.save()
  c.translate(edge,base)
  c.rotate(angle)
  line(c,'#3c3339',10,'M-243 -487V-510Q-219 -554 -193 -510V-491M-636 -482V-515Q-608 -548 -589 -511V-481')
  line(c,'#b37f52',2,'M-247 -503Q-224 -553 -194 -524')
  concrete(c,1090,500,81,1)
  fill(c,'#362f3b55','M-1004 -342L-797 -500L-254 0H-313L-772 -327L-619 0H-748Z')
  c.restore()
  const rand = randomSource(778)
  // 散灰先从板底落下，接缝闭合时逆光扬起
  for (let i=0;i<43;i++) {
    const u = (rand()+t*1.25)%1
    const y = base+131*u
    if (y<612) oval(c,'#554343',edge-rand()*162,y,1+rand()*3,rand()*2+1,i)
  }
  if (impact>0) {
    const wave = smooth(impact/.21)
    c.save()
    c.globalAlpha *= smooth(impact/.045)*(1-.66*after)
    for (let i=0;i<72;i++) {
      const x = 819+(rand()-.55)*wave*1190
      const y = 587-rand()*wave*(i%3?173:414)
      light(c,x,y,(41+rand()*137)*(.36+wave),i%3?'#d8ae784d':'#ffe0a467')
    }
    for (let i=0;i<104;i++) {
      const x = 818+impact*(rand()-.61)*2672
      const y = 576-impact*rand()*2250+impact**2*6572
      const r = rand()*4
      if (y<638) oval(c,i%2?'#f3bf7f':'#534041',x,y,r*1.6,r,t*8+i)
    }
    c.restore()
  }
  const bounce = Math.min(1,impact/.19)
  const lift = sin(PI*bounce)
  const tinX = 628-129*smooth(impact/.29)
  oval(c,'#332835a6',tinX,595,101,12)
  tin(c,tinX,593-66*lift,-.29*lift)
  c.fillStyle = `rgba(22,32,49,${.37*after})`
  c.fillRect(-50,-50,1390,840)
}

export function wedding(c: Brush, shot: number, t: number, p: number) {
  c.save()
  c.lineCap = c.lineJoin = 'round'
  switch (shot) {
    case 32: ceremony(c,t,p); break
    case 33: maternity(c,t,p); break
    case 34: farewell(c,t,p); break
    case 35: labor(c,t,p); break
    case 36: accident(c,t,p); break
  }
  c.restore()
}
