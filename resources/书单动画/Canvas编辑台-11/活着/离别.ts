import {type Brush, beat, ink, amber, smooth, randomSource, wash, fill, line, oval, landscape, reeds} from './水田'
import {person, type Role} from './人物'

const {sin, cos, PI, max, min} = Math
type Paint = string | CanvasGradient

function rect(c: Brush, paint: Paint, x: number, y: number, w: number, h: number) {
  c.fillStyle = paint
  c.fillRect(x,y,w,h)
}

function at(c: Brush, x: number, y: number, scale = 1, angle = 0) {
  c.save()
  c.translate(x,y)
  c.rotate(angle)
  c.scale(scale,scale)
}

function glow(c: Brush, x: number, y: number, r: number, color: string) {
  const g = c.createRadialGradient(x,y,0,x,y,r)
  g.addColorStop(0,color)
  g.addColorStop(1,'#ffc07800')
  rect(c,g,x-r,y-r,r*2,r*2)
}

// 匾额、文书和器物上的题字
function print(c: Brush, words: string, x: number, y: number, size: number, color = ink) {
  c.save()
  c.font = `bold ${size}px "STKaiti","KaiTi","SimSun",serif`
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillStyle = color
  c.fillText(words,x,y)
  c.restore()
}

function flecks(c: Brush, t: number, x: number, y: number, w: number, h: number) {
  const rand = randomSource(731)
  for(let i=0;i<74;i++) {
    const u = (rand()+t*.026)%1
    oval(c,'#ffdf9499',x+u*w,y+rand()*h+9*sin(t+i),.5+rand()*1.3,.9)
  }
}

function yard(c: Brush, y: number, sun: string, shade: string) {
  rect(c,wash(c,y,720,sun,shade),-60,y,1850,740-y)
  const rand = randomSource(7421)
  for(let i=0;i<510;i++) {
    const u = rand()
    oval(c,i%3 ? '#32243240':'#ffe19650',rand()*1800,y+u*(720-y),1+rand()*33,.36+u*1.15)
  }
}

function eaves(c: Brush, x: number, y: number, w: number, height: number) {
  at(c,x,y)
  c.scale(w/500,height/100)
  fill(c,'#302635','M8 1L26 18H476L492 1L471 -4H20Z')
  fill(c,wash(c,-100,7,'#172833','#50434a','#192836'),
    'M-12 -21Q20 -9 48 -100Q250 -91 452 -100Q479 -11 512 -21L493 6H6Z')
  for(let i=0;i<=44;i++) {
    const u = i/44
    const dx = (u-.5)*2
    const px = 10+480*u
    line(c,'#796059',2,`M${49+402*u} -94q${dx*11} 65 ${dx*39} ${96-15*dx**10}`)
    oval(c,'#111e2b',px,3-12*dx**10,5,5)
    oval(c,'#96624b',px-1,1-12*dx**10,3,1.5)
  }
  line(c,amber,2.4,'M-12 -21Q20 -9 48 -100Q250 -91 452 -100L461 -86')
  line(c,'#27323c',7,'M36 -106Q58 -92 251 -95T464 -106')
  line(c,'#ffc57e',1.6,'M36 -110Q58 -96 251 -99T464 -110')
  for(let i=0;i<14;i++) rect(c,'#84513c',26+i*34,9,11,10)
  c.restore()
}

function lattice(c: Brush, x: number, y: number, w: number, h: number, light: Paint, wood = '#352931') {
  rect(c,wood,x-12,y-13,w+24,h+28)
  rect(c,light,x,y,w,h)
  for(let i=1;i<6;i++) {
    const dx = x+w*i/6
    rect(c,wood,dx-4,y,i===3?12:6,h)
    rect(c,'#efad683f',dx+2,y,2,h)
  }
  for(const v of [.19,.5,.81]) rect(c,wood,x,y+v*h,w,7)
  rect(c,'#bc784a',x-16,y+h+12,w+32,4)
}

function flock(c: Brush, t: number, x: number, y: number) {
  const rand = randomSource(823)
  for(let i=0;i<23;i++) {
    const u = max(0,t-rand()*.41)
    const wing = sin(u*14+i)*13
    at(c,x+rand()*250+u*(80+rand()*111),y+rand()*16-u*(80+rand()*125),.5+rand()*.72,-u*.22)
    fill(c,'#232636',`M-17 ${wing}Q-4 -3 0 1Q6 -5 17 ${wing-4}Q7 2 4 3L6 6L-3 4Q-8 0 -17 ${wing}`)
    c.restore()
  }
}

// 24 · 旧宅封门，第四拍枪响后镜头向上追惊鸟
function execution(c: Brush, t: number, p: number) {
  const after = t-4*beat
  const recoil = smooth(after/.045)*(1-smooth((after-.045)/.19))
  const fall = smooth(after/.53)
  const rise = smooth(after/1.52)
  at(c,-26*p+5*recoil,125*rise,1+.045*p)
  rect(c,wash(c,-140,390,'#613e4c','#be5143','#f59054','#fed385'),-20,-165,1390,650)
  glow(c,924,151,290,'#ffe298c4')
  oval(c,'#ffdda0',924,151,77,77)
  const rand = randomSource(374)
  for(let i=0;i<66;i++) oval(c,'#ffcf802e',rand()*1340+8*t,rand()*405-120,rand()*142,rand()*4,-.06)
  fill(c,'#9b514b','M0 365L725 290L812 236L836 241L909 182L991 211L1121 135L1170 154L1270 98L1335 121V412H0Z')
  for(let i=0;i<91;i++) {
    const x = 525+rand()*790
    oval(c,'#563842',x,349-rand()*59,12+rand()*30,40+rand()*53)
  }
  rect(c,wash(c,315,470,'#c57752','#774043'),0,315,1340,182)
  for(let i=0;i<600;i++) {
    oval(c,'#67393455',rand()*1330,318+rand()*156,rand()*18,rand()*2)
  }
  eaves(c,575,311,758,38)
  yard(c,471,'#dc884e','#422b38')
  fill(c,'#492b3777','M0 447L602 451L962 594L0 582Z')
  rect(c,'#8a483b',26,148,570,327)
  rect(c,'#392632',90,157,415,300)
  rect(c,wash(c,203,474,'#432630','#914536','#522533'),123,178,342,288)
  for(let i=0;i<16;i++) rect(c,'#37243588',125+i*21,179,2,286)
  for(const x of [82,498]) {
    rect(c,'#652e2f',x,145,40,323)
    rect(c,'#d4834e',x,145,5,323)
    rect(c,'#42333a',x-8,417,56,52)
    rect(c,'#936655',x-11,413,62,9)
    for(let j=0;j<5;j++) {
      for(let k=0;k<4;k++) oval(c,'#c28555',x+(x===82?1:-1)*(72+44*k),229+45*j,5,5)
    }
  }
  eaves(c,-36,148,663,93)
  rect(c,'#211f29',203,151,178,64)
  line(c,'#c88451',2,'M209 156H375V208H209Z')
  print(c,'徐 府',292,183,37,'#efb367')
  for(const angle of [-.74,.74]) {
    at(c,294,320,1,angle)
    rect(c,'#f1c68b',-12,-107,24,214)
    print(c,'封',0,-76,19,'#753534')
    c.restore()
  }
  fill(c,'#d55233','M524 190L591 185L602 367L533 377Z')
  for(let i=0;i<4;i++) print(c,'土地改革'[i],560+i*2,216+i*41,34,'#391e26')
  flock(c,after,839,252)
  for(const [x,y,s] of [[399,511,.91],[255,553,1.14]]) {
    oval(c,'#2b2032a8',x-51,y,125,9)
    at(c,x,y,s)
    const kick = 13*recoil
    person(c,'士兵',0,0,1,t,{right:true,lean:.11-recoil*.1,nod:.17,
      arm:[-44+kick,-211],farArm:[-101+kick,-207]})
    at(c,6-kick,-221,1,.085-recoil*.095)
    fill(c,'#693726','M0 -6L44 -3L67 -8L139 -6V4L50 6L6 18H0Z')
    line(c,'#1c232a',8,'M56 -5H190M183 -6V-11M44 1H76')
    line(c,'#ffbd7f',1.6,'M60 -9H189M2 -5L41 -2')
    line(c,'#251720',2,'M43 5q10 17 19 0M16 13Q65 61 133 3')
    oval(c,'#b75f3a',94,4,10,6)
    if(after>=0 && after<.11) {
      glow(c,193,-5,153,'#fff2a8')
      fill(c,'#fff4bd','M187 -6L240 -26L221 -10L286 -8L225 0L249 16L188 -3Z')
    }
    if(after>0) {
      c.globalAlpha = .48*(1-rise)
      for(let j=0;j<24;j++) {
        const u = after*(1+rand())
        oval(c,'#ffe2b7',195+u*(rand()*110+26),-4-u*rand()*72,4+u*23,3+u*17)
      }
    }
    c.restore()
    c.restore()
  }
  oval(c,'#392534b0',911,541,187,14)
  fill(c,'#502d2b','M796 447H893V464H884L893 548H878L866 464H822L815 548H798L806 464H796Z')
  line(c,'#d48745',3,'M797 447H894M806 463L798 545')
  at(c,847+55*fall,455+59*fall,1.19,1.39*fall)
  person(c,'龙二',0,90,1,t,{right:true,sit:true,lean:.23,nod:.23+.16*fall,
    arm:[34,-124],farArm:[45,-127],eyesClosed:after>0})
  line(c,'#422c2b',7,'M-19 -73L39 -31M-21 -40L44 -63M-23 -34L37 -39')
  line(c,'#d29658',3,'M-19 -73L39 -31M-21 -40L44 -63M-23 -34L37 -39')
  c.restore()
  fill(c,'#2e2531','M-25 610L297 590L487 622L765 567L896 577L975 549L1048 557L1285 497V760H-25Z')
  for(let i=0;i<200;i++) {
    const x = 687+rand()*650
    const y = 574-(x-720)*.094+rand()*35
    line(c,i%6?'#392633':'#ce7143',2,`M${x} ${y}l${-rand()*34} ${-rand()*50}`)
  }
  c.restore()
}

function countryside(c: Brush) {
  c.drawImage(landscape(),-160,-140)
}

// 25 · 伸手接过带红印的登记纸，另一只手捂向胸口
function registration(c: Brush, t: number, p: number) {
  const take = smooth((p-.23)/.38)
  const breath = smooth((p-.55)/.36)
  at(c,-90*p,-52*p,1+.135*p)
  countryside(c)
  rect(c,'#713b323b',0,0,1280,720)
  fill(c,'#402634','M0 0H567L540 27L366 61L382 127L287 134L262 68H0Z')
  rect(c,'#583439',255,109,99,610)
  rect(c,'#ae6243',343,109,11,610)
  line(c,'#f5a058',3,'M357 112V720M377 129L283 135')
  const x = 564+74*take
  const y = 390-40*take+5*sin(4*t)
  const pull = 160*smooth((p-.28)/.46)
  person(c,'村民',272,743,2.12,t,{right:true,nod:.23,lean:.13,arm:[-(x-352-pull)/2.12,(y+26+109*breath-743)/2.12]})
  person(c,'福贵',876,781,2.27,t,{lean:.04+.13*take,nod:.09+.27*take-.11*breath,
    eyesClosed:p>.65&&p<.8,farArm:[(x+68-876)/2.27,(y+21-781)/2.27],
    arm:[-37-20*breath,-127-82*breath]})
  at(c,x,y,1.03,.075-.27*take)
  rect(c,'#643435',-80,-95,166,202)
  rect(c,wash(c,-100,100,'#ffebae','#de995a'),-84,-101,165,203)
  line(c,'#994539',2,'M-75 -92H72V93H-75Z M-74 -48H72 M-74 26H72')
  print(c,'土地登记',0,-70,27,'#72352c')
  print(c,'贫 农',0,-10,37,'#45292a')
  for(let i=0;i<4;i++) line(c,'#8d513b',2,`M-65 ${40+i*11}h${58+12*sin(i*7)}`)
  oval(c,'#b32922',42,60,27,27)
  oval(c,'#e8a464',42,60,23,23)
  print(c,'印',42,60,30,'#ae3026')
  fill(c,'#ffe49b','M81 74V102H52Z')
  oval(c,'#9a4a32',72,29,12,23,.57)
  line(c,'#ef9556',3,'M61 43Q57 25 80 11')
  c.restore()
  fill(c,'#482c32','M0 554L375 567L918 671L1146 727H0Z')
  line(c,'#efa653',4,'M0 554L375 567L918 671')
  flecks(c,t,229,38,772,470)
  c.restore()
}

// 26 · 两手沿同一根锄柄定位，落锄时泥粒朝田垄两侧散开
function tilling(c: Brush, t: number, p: number) {
  at(c,-98*p,-33*p,1+.104*p)
  countryside(c)
  fill(c,wash(c,381,720,'#ce7742','#783d34','#251f2c'),'M-10 450Q467 358 1300 404V740H-10Z')
  const rand = randomSource(962)
  for(let j=-5;j<12;j++) {
    const x = 626+j*94
    const dx = (j-1)*173
    fill(c,'#321f2c88',`M${x} 408q${dx*.33} 112 ${dx-81} 323h98Q${x+dx*.33} 520 ${x+13} 408Z`)
    for(let i=0;i<115;i++) {
      const u = rand()
      const px = x+(dx-42)*u+(rand()-.5)*(32+u*154)
      const y = 411+u*310
      oval(c,i%4?'#572c308c':'#fba556a8',px,y,2+rand()*12,.8+rand()*u*4,-.24)
    }
  }
  for(let j=0;j<320;j++) {
    const x = rand()*1390
    if(x>387 && x<1012) continue
    const y = 423+rand()*138
    const h = 9+rand()*30
    line(c,j%5?'#5b412f':'#ffd171',1.9,`M${x} ${y}q1 ${-h*.6} ${-11+sin(t*2+x)*7} ${-h}`)
  }
  const cycle = t/(2*beat)
  const u = cycle%1
  const strike = smooth(u/.45)-smooth((u-.57)/.43)
  const drag = 24*smooth((u-.45)/.24)*(1-smooth((u-.69)/.31))
  const angle = -.19+1.04*strike
  const x = -44-16*strike+drag
  const y = -203+36*strike
  at(c,832,548,1.45)
  oval(c,'#2e1d2b99',29,0,127,8)
  person(c,'福贵',0,0,1,t,{lean:.16+.71*strike,nod:.21,arm:[x,y],
    farArm:[x-52*cos(angle),y+52*sin(angle)]})
  at(c,x,y,1,-angle)
  line(c,'#47252b',9,'M25 0H-191')
  line(c,'#ea9951',3,'M25 -3H-191')
  fill(c,'#1a2530','M-186 -7L-177 -6L-185 34L-209 36L-195 10L-198 -5Z')
  line(c,'#ffc981',1.4,'M-198 -5H-177M-209 36L-185 34')
  for(const pos of [-52,0]) {
    oval(c,'#a25335',pos,0,10,8)
    for(let i=0;i<4;i++) line(c,'#da7742',3,`M${pos-7+4*i} -5l1 7`)
  }
  c.restore()
  const flight = (u-.41)/.44
  if(flight>0 && flight<1) {
    for(let i=0;i<52;i++) {
      const dx = (rand()-.5)*170
      const dy = -sin(flight*PI)*rand()*55
      oval(c,i%3?'#472733':'#f4a354',-160+dx*flight,dy,1+rand()*5,1+rand()*2,flight*i)
    }
  }
  c.restore()
  flecks(c,t,35,117,1205,409)
  c.restore()
  reeds(c,t,1)
  reeds(c,t,-1)
}

function basket(c: Brush, x: number, y: number, s: number, angle: number) {
  at(c,x,y,s,angle)
  line(c,'#63372e',9,'M-63 -41Q-48 -167 41 -120Q69 -104 66 -42')
  line(c,'#e59850',3,'M-66 -43Q-53 -169 41 -123Q70 -105 69 -42')
  oval(c,'#46212a',0,-49,86,15)
  fill(c,wash(c,-50,8,'#c27739','#743b2c'),'M-86 -49Q-7 -30 86 -49L61 0Q0 13 -62 0Z')
  for(let i=-8;i<9;i++) line(c,'#fbb85b9c',2,`M${i*9.8} ${-39-i*i*.11}l${-i*2.6} 43`)
  for(let i=0;i<6;i++) line(c,'#4e2b2d',2,`M${-84+i*4} ${-44+i*8}q${84-i*4} 18 ${168-i*8} 0`)
  line(c,amber,4,'M-86 -49Q-7 -30 86 -49')
  c.restore()
}

function bench(c: Brush, x: number, y: number, w: number, h: number) {
  at(c,x,y)
  for(const a of [14,w-14]) {
    line(c,'#392431',17,`M${a} ${-h}l${a>w/2?13:-13} ${h}`)
    line(c,'#a95939',3,`M${a-6} ${-h}l${a>w/2?13:-13} ${h}`)
  }
  rect(c,'#472831',0,-h,w,20)
  rect(c,'#bb683d',-7,-h-4,w+14,8)
  rect(c,'#ffc072',-7,-h-5,w+14,2)
  c.restore()
}

// 27 · 院中晾衣，疼痛袭来，竹篮落地，福贵扶住肩头
function illness(c: Brush, t: number, p: number) {
  const ache = smooth((p-.17)/.32)
  const catchUp = smooth((p-.3)/.51)
  at(c,-50*p,-49*p,1+.113*p)
  rect(c,wash(c,0,477,'#774645','#e1975e','#ffd795'),0,0,1280,720)
  const rand = randomSource(787)
  for(let i=0;i<490;i++) {
    const x = rand()*1280
    const y = rand()*480
    oval(c,'#71352628',x,y,rand()*32,rand()*4)
  }
  rect(c,'#6d4240',0,411,1280,69)
  for(let i=0;i<20;i++) rect(c,'#543036',i*69,412,2,69)
  lattice(c,454,70,300,243,wash(c,74,303,'#382734','#955138'))
  rect(c,'#472937',876,0,319,486)
  rect(c,'#1b2230',908,0,253,478)
  for(let i=0;i<4;i++) rect(c,'#52313a',1090+i*29,0,26,478)
  rect(c,'#dc8a4b',875,0,6,470)
  eaves(c,-30,21,1315,131)
  yard(c,478,'#e79757','#733e3c')
  fill(c,'#41273b70','M0 0H1280V48L1104 104L419 120L73 479L331 720H0Z')
  line(c,'#492631',4,'M-20 57Q382 155 841 79')
  for(let i=0;i<3;i++) {
    const swing = sin(t*2+i*.9)*23
    at(c,11+i*129,65+i*27,1,.19-.072*i)
    const cloth = i===1?'#a84d34':i===0?'#213344':'#eec38a'
    fill(c,cloth,`M0 0H117L${117+swing} 220q-28 -9 -44 6l-44 -9l-29 8Z`)
    fill(c,'#1a273740',`M25 0L${29+swing} 214l22 5ZM84 0L${74+swing} 219l23 -4Z`)
    line(c,'#ffc06f',2,`M116 0L${116+swing} 219l-18 -2`)
    for(const x of [8,91]) rect(c,'#6a3b33',x,-9,8,28)
    c.restore()
  }
  oval(c,'#3423319c',690,553,296,13)
  bench(c,492,546,229,117)
  const step = 213*(1-catchUp)
  const reach = smooth((p-.46)/.33)
  person(c,'中年',806+step,549,1.28,t,{walk:catchUp*2,stride:213/(2*1.28),lean:.13+.28*reach,nod:.16,
    arm:[-23-91*reach,-133-33*reach],farArm:[-23-86*reach,-125-8*reach]})
  const bend = .08+.46*ache-.12*reach
  const release = smooth((p-.23)/.13)
  person(c,'病家珍',631,546,1.29,t,{sit:true,lean:bend,nod:.12+.34*ache,
    arm:[-73+106*ache,-118+16*ache],farArm:[-86+12*ache,-106+24*ache],
    eyesClosed:p>.33&&p<.74,mouth:.34*ache})
  const drop = min(1,max(0,(p-.245)/.169))
  const roll = smooth((p-.34)/.27)
  const basketX = 481-40*drop-64*roll
  oval(c,'#4c283878',basketX,558,108,9)
  basket(c,basketX,506+44*drop*drop-28*roll,.9,-.06-.16*release-.81*roll)
  for(let i=0;i<6;i++) {
    const u = smooth((p-.37-i*.017)/.33)
    if(!u) continue
    const x = 353-u*(65+rand()*197)
    const y = 496+u*(44+rand()*48)-Math.abs(sin(PI*u*2))*37*(1-u)
    oval(c,'#4529386e',x,561,23,5)
    oval(c,'#a4462c',x,y,20,16,u*7+i)
    oval(c,'#ed8f3f',x-4,y-4,15,10)
    oval(c,'#ffcf73',x-9,y-7,5,2,-.29)
    oval(c,'#596038',x+6,y-14,9,4,i+u*4)
  }
  fill(c,'#ffbf5f28','M21 0L298 0L870 605L444 593Z')
  flecks(c,t,83,72,770,493)
  c.restore()
}

// 病房的磨砂玻璃、搪瓷墙砖和百叶窗光斑
function ward(c: Brush, width: number, t: number) {
  rect(c,wash(c,0,520,'#455967','#a5b9ad','#f4dbac'),0,0,width,720)
  rect(c,wash(c,285,498,'#537c80','#2c4958'),0,285,width,238)
  for(let i=0;i<width;i+=66) rect(c,'#152f4052',i,285,2,236)
  for(let i=285;i<523;i+=59) rect(c,'#c9dbc05e',0,i,width,2)
  for(let i=46;i<width;i+=519) {
    lattice(c,i,38,313,215,wash(c,40,254,'#afcaca','#ffebbb'), '#364a56')
    for(let j=0;j<5;j++) {
      const x = i+j*54+6*sin(t*.8)
      fill(c,'#fff4bf22',`M${x} 253h34l233 267h-57Z`)
    }
  }
  rect(c,'#233849',0,491,width,32)
  yard(c,521,'#94a5a0','#213442')
  for(let i=-3;i<12;i++) line(c,'#36495663',2,`M${i*190} 521l${(i-4)*89} 207`)
  for(const y of [545,586,659]) rect(c,'#38455869',0,y,width,2)
}

function satchel(c: Brush, x: number, y: number, s: number, angle: number) {
  at(c,x,y,s,angle)
  line(c,'#382931',8,'M-29 -15Q-50 -124 10 -117Q44 -113 30 -14')
  line(c,'#ebad64',2,'M-32 -15Q-53 -124 10 -120Q47 -113 33 -14')
  fill(c,'#493537','M-42 -20L38 -24L43 23L36 29H-37Z')
  fill(c,'#a47848','M-41 -21L36 -25L36 22L-38 24Z')
  fill(c,'#d8a059','M-43 -22L37 -26L35 -6L-1 4L-42 -5Z')
  line(c,'#ffe093',1.4,'M-42 -20L35 -24M-36 19H26')
  rect(c,'#663c32',-6,-8,10,26)
  line(c,'#dfbc77',2,'M-8 3H6V11H-8Z')
  c.restore()
}

type Patient = Extract<Role,'妇人'|'有庆'|'病家珍'>
// 以枕上头部为原点。转身后面朝上，肩、肘和被沿都用同一组局部坐标。
function bedside(c: Brush, role: Patient, x: number, y: number, s: number, t: number, p: number) {
  const home = role==='病家珍'
  const labor = role==='妇人'
  const child = role==='有庆'
  const fade = child ? smooth((p-.43)/.31) : 0
  const breath = (1-fade)*sin(t*(labor?5:2.5))
  const frame = home?'#502d31':'#304451'
  const trim = home?'#d18148':'#92acaa'
  at(c,x,y,s)
  for(const dx of [-299,52]) {
    line(c,frame,9,`M${dx} 51V158`)
    line(c,trim,2,`M${dx-3} 52V157`)
    if(!home) oval(c,ink,dx,156,8,8)
  }
  line(c,frame,7,'M46 47V-34Q46 -49 58 -49H63Q73 -49 73 -37V68')
  line(c,trim,1.8,'M44 41V-34Q44 -52 58 -52H63Q76 -52 76 -37V68')
  rect(c,frame,-326,44,405,16)
  rect(c,trim,-326,45,405,3)
  rect(c,home?'#ae764d':'#b3b7aa',-322,17,394,27)
  fill(c,home?'#ae794d':'#e0d9b9','M-70 21Q-75 -22 -27 -4L42 -30Q64 -34 61 14L67 30H-67Z')
  fill(c,home?'#e0a25a':'#fff0cc','M-51 11L-22 5L41 -29Q55 -28 56 -20L36 -22L26 -9L39 -11L2 7Z')
  line(c,home?'#784233':'#849a99',1,'M61 16L33 12L49 19L-39 24')
  at(c,0,0,1,labor?.14+.014*breath:home?.09:.015)
  c.rotate(PI/2)
  person(c,role,0,268,child?1/.74:1,child?min(t,5*beat):t,{
    pregnant:labor,nod:(home?.17+.11*p:.08)+.035*breath,
    arm:[27,-147],farArm:[-20,-150],mouth:labor?.45+.35*breath:0,
    eyesClosed:child?p>.58:home?p>.63:p<.36||p>.62,
  })
  c.restore()
  const top = labor?-67-3*breath:-34-1.4*breath
  const quilt = `M-325 68L-324 -3Q-318 -32 -277 -25L-221 -28Q-187 ${top-4} -151 ${top}Q-118 ${top-2} -88 -36L-70 -24L-52 27L-41 71Q-89 75 -150 69L-210 76Z`
  fill(c,home?wash(c,-45,70,'#ba6441','#873e37','#472636'):wash(c,-46,72,'#e6ddba','#9eb4ac','#4b7178'),quilt)
  c.save()
  c.clip(new Path2D(quilt))
  if(home) {
    for(let i=0;i<12;i++) {
      for(let j=0;j<5;j++) {
        const dx = -317+i*25+(j%2)*11
        const dy = j*24-29+i%3
        for(let f=0;f<5;f++) {
          const angle = f*PI*.4
          oval(c,'#e7a86087',dx+4*cos(angle),dy+4*sin(angle),3,1.6,angle)
        }
        oval(c,'#ffc075',dx,dy,1.3,1.3)
      }
    }
  }
  fill(c,'#1e273b49','M-320 -18L-277 44L-303 22L-272 92H-342ZM-240 84L-205 -26L-208 20L-186 4L-203 43L-147 80ZM-108 -19L-73 48L-112 25L-81 79L-40 85Z')
  line(c,'#ffdf926d',2,'M-266 60L-281 21M-224 65L-208 9M-177 44L-151 57')
  c.restore()
  line(c,home?'#ffbd68':'#fff4d5',2,`M-324 -3Q-318 -32 -277 -25L-221 -28Q-187 ${top-4} -151 ${top}Q-118 ${top-2} -88 -36L-70 -24`)
  fill(c,home?'#643036':'#e2dcbe','M-98 -37L-75 -41Q-56 -27 -53 -3L-39 68L-53 72L-76 6Z')
  line(c,home?'#ef9656':'#fff2d1',1.5,'M-97 -37L-75 -41Q-56 -27 -53 -3L-39 68')
  // 袖管从被沿探出。抽血后腕部下垂，攥着的手指逐根摊开。
  const skin = child?'#d59668':home?'#bd805b':'#d88a59'
  at(c,-55,2,1,.03*breath)
  line(c,child?'#564139':home?'#513a3a':'#714143',30,'M4 2Q-11 22 -42 30')
  line(c,child?'#97734c':home?'#806457':'#a26551',22,'M4 0Q-11 20 -42 27')
  line(c,child?'#c39a64':'#cca06e',3,'M10 -6Q-8 12 -29 17M-26 20L-14 19')
  at(c,-40,30,1,child?-.15-.52*fade:home?.07:.42)
  line(c,skin,15,'M1 0L-47 1')
  line(c,'#ffcb85',1.8,'M-6 -7L-47 -6')
  line(c,child?'#e9b668':'#bf9574',8,'M-4 -12L2 10')
  oval(c,skin,-49,1,11,8)
  at(c,-53,0,1,-.48*fade)
  for(let j=0;j<4;j++) {
    const len = 6+fade*(10-j)
    line(c,'#783937',3.7,`M-1 ${j*3-3}l${-len} ${(j-1)*fade}`)
    line(c,skin,2.9,`M-1 ${j*3-3.6}l${-len} ${(j-1)*fade}`)
  }
  line(c,skin,5,'M5 -5L-5 -8')
  c.restore()
  c.restore()
  c.restore()
  c.restore()
}

// 28 · 沿着产房门框横移，接到老师领着的学生队伍
function maternity(c: Brush, t: number, p: number) {
  const pan = smooth((p-.14)/.72)
  at(c,-537*pan,0)
  ward(c,1840,t)
  person(c,'医生',183,523,1.29,t,{right:true,lean:.29+.09*sin(5*t),nod:.29,arm:[-102,-144],farArm:[-119,-163]})
  person(c,'护士',484,494,1.18,t,{lean:.13,nod:.26,arm:[-54,-151],farArm:[-71,-156]})
  bedside(c,'妇人',551,354,1.27,t,p)
  line(c,'#394b57',5,'M297 0V100L337 135')
  at(c,338,132,1,.28+.021*sin(t*2))
  fill(c,'#253d48','M-69 28L-34 -4L-9 -11V-29H9V-11L34 -4L69 28Z')
  oval(c,'#fff1b4',0,28,69,12)
  fill(c,'#ffe7a626','M-69 28L-122 254H139L69 28Z')
  glow(c,0,40,143,'#ffefacb0')
  c.restore()
  for(const side of [0,622]) {
    at(c,side,0)
    const sway = sin(t*2.4)*8
    fill(c,wash(c,0,516,'#213342','#4a7476','#2c414d'),`M0 0H73Q45 236 ${68+sway} 512L0 503Z`)
    for(let i=0;i<4;i++) line(c,i%2?'#173343':'#69908b',5,`M${i*17} 0q-11 260 ${sway} 501`)
    c.restore()
  }
  rect(c,'#243844',691,0,29,531)
  rect(c,'#a53932',634,71,145,59)
  print(c,'产 房',706,102,32,'#ffefca')
  const pacing = sin(t*2)
  person(c,'少爷',785,531,1.07,t,{lean:.09,nod:.18+.09*pacing,arm:[-37,-245+8*pacing],farArm:[-49,-168]})
  person(c,'护士',926,539,1.13,t,{right:true,lean:.1,nod:.18,arm:[-89,-159],farArm:[-41,-151]})
  rect(c,'#253747',842,377,239,176)
  rect(c,'#755040',859,391,204,147)
  rect(c,'#d29a67',835,369,253,8)
  rect(c,'#efdbb4',871,409,179,63)
  print(c,'献血登记',960,443,33,'#993531')
  fill(c,'#f4dbb3','M942 368L960 352H1041L1058 368Z')
  // 队首教师举着学校的三角队旗，后面的孩子背着同式布包。
  const stop = smooth(p/.78)
  const lead = 1342-196*stop
  at(c,lead+24,402,1,.035*sin(5*t))
  line(c,'#512d30',6,'M0 29V-271')
  line(c,'#f2bb68',1.5,'M-2 26V-271')
  const wave = 9*sin(3*t)
  fill(c,'#962e2c',`M0 -265Q63 -277 164 ${-233+wave}L0 -178Z`)
  line(c,'#e99e55',1.8,`M0 -265Q63 -277 164 ${-233+wave}L0 -178`)
  print(c,'小学',49,-230,27,'#ffdc92')
  c.restore()
  person(c,'村民',lead,559,1.15,t,{walk:stop*2,stride:98/1.15,lean:.09,nod:.12,arm:[-49-53*stop,-150-17*stop],farArm:[21,-137]})
  for(let i=0;i<6;i++) {
    const x = 1491+112*i-224*min(1,p*1.11)
    const y = 559+8*cos(i*2)
    const phase = min(p*1.11,1)*3+.5*(i%2)
    const s = 1.08+(i%3)*.047
    oval(c,'#1a24346b',x+15,y,60,6)
    person(c,i?'学生':'有庆',x,y,s,t,{walk:phase,stride:224/(3*s*.74),lean:.08,nod:.08+.09*sin(t*2+i),arm:[-21,-187]})
    satchel(c,x+14,y-83*s+3*sin(phase*4*PI),s*.73,.05+.12*sin(phase*2*PI))
  }
  glow(c,1459,176,352,'#ffda823d')
  c.restore()
}

function bottle(c: Brush, x: number, y: number, volume: number) {
  at(c,x,y)
  const glass = 'M-17 -116H17V-97Q39 -91 37 -69V-6Q38 3 25 3H-25Q-38 3 -37 -6V-69Q-39 -91 -17 -97Z'
  fill(c,'#8ca8a0c9',glass)
  rect(c,'#62343a',-34,-6-volume*64,68,65*volume+6)
  oval(c,'#98544d',0,-6-volume*64,34,5)
  rect(c,'#e5d0a6',-34,-61,68,41)
  line(c,'#977658',1.6,'M-31 -56H31M-31 -25H31')
  print(c,'采 血',0,-40,18,'#542f34')
  line(c,'#d7e2ce',3,glass)
  line(c,'#fff5d8',3,'M-27 -61V-75Q-27 -83 -18 -88M-27 -13V-7')
  for(let i=0;i<6;i++) rect(c,'#fcf7d3',22,-83+5*i,i%2?6:11,1.5)
  rect(c,'#362d37',-21,-122,42,12)
  rect(c,'#b2b29c',-20,-122,40,3)
  c.restore()
}

// 29 · 配血单、胶管与床边的手在同一个焦平面
function donation(c: Brush, t: number, p: number) {
  const still = smooth((p-.44)/.35)
  at(c,-111*p,-58*p,1+.178*p)
  ward(c,1300,t)
  rect(c,'#1c34474f',0,0,1280,720)
  person(c,'医生',225,704,2.37,t,{right:true,lean:.3+.12*sin(t*2.3)*(1-still),
    nod:.23,arm:[-114,-144],farArm:[-98,-159]})
  bedside(c,'有庆',951,318,2.38,t,p)
  fill(c,'#324b59','M0 553L433 535L496 559L495 730H0Z')
  line(c,'#cbccab',5,'M0 555L435 538L491 557H0')
  const tube = 'M702 414C638 531 535 470 480 428Q397 360 352 425'
  line(c,'#263442',8,tube)
  line(c,'#a16150',3,tube)
  fill(c,'#e3d3ac','M691 389L720 397L711 430L679 420Z')
  line(c,'#fff2d0',2,'M691 389L720 397')
  bottle(c,352,543,.19+.8*smooth(p/.66))
  at(c,187,462,1,-.08)
  rect(c,'#4c3837',-101,-74,206,161)
  rect(c,'#ecdfbc',-95,-68,193,150)
  rect(c,'#52646a',-34,-80,68,23)
  print(c,'配血记录',1,-35,28)
  line(c,'#896659',1.4,'M-85 -13H86M-84 28H86M-84 65H86')
  print(c,'徐有庆',-34,7,25)
  at(c,40,36,1,-.18)
  line(c,'#a73e36',3,'M-39 -20H40V20H-39Z')
  print(c,'相合',0,1,28,'#a73e36')
  c.restore()
  c.restore()
  glow(c,888,262,314,`rgba(254,201,114,${.38*(1-still)})`)
  rect(c,`rgba(18,49,77,${.39*still})`,0,0,1280,720)
  c.restore()
}

// 30 · 从土坟到家门，沿同一条田埂跟拍，暮色在行走中收尽
function grave(c: Brush, t: number) {
  at(c,224,525,1.16)
  const rand = randomSource(190)
  line(c,'#352d37',8,'M-125 7L-155 -174')
  line(c,'#da9350',2,'M-128 7L-158 -174')
  fill(c,ink,'M-144 -45L-114 -51L-98 7L-122 18L-139 4Z')
  line(c,amber,2,'M-144 -46L-114 -51L-102 -6')
  fill(c,wash(c,-103,10,'#a55c3b','#55323a','#322534'),'M-183 14Q-139 -6 -117 -51Q-88 -92 -42 -99L32 -88Q69 -77 91 -49Q120 -10 163 3L137 22Z')
  for(let i=0;i<330;i++) {
    const x = rand()*271-147
    const top = -83+((x+18)/140)**2*89
    const y = top+rand()*(14-top)
    oval(c,i%5?'#2e1e307a':'#dda25f85',x,y,rand()*9,rand()*3,.2)
  }
  at(c,69,-7,1,-.072)
  rect(c,'#442930',-21,-167,42,174)
  rect(c,'#ba7e4c',-24,-171,40,174)
  rect(c,'#e8a866',-23,-171,4,172)
  for(let i=0;i<5;i++) print(c,'徐有庆之墓'[i],-4,-147+i*28,23,'#3e2830')
  c.restore()
  line(c,'#57312e',4,'M-82 -53L-72 -264')
  const wind = sin(3*t)*11
  fill(c,'#ead3a3',`M-75 -261q-28 ${15+wind} -73 4l9 12l-16 7q41 11 79 -5Z`)
  for(let i=0;i<4;i++) {
    const dx = -90-i*10
    line(c,'#fbe3ac',4,`M${dx} -241q${wind-18} 32 ${-46+wind} ${69+i*9}`)
  }
  for(let i=0;i<3;i++) {
    line(c,'#672533',2,`M${112+i*6} 9l${i*5-5} -58`)
    oval(c,amber,107+i*11,-50,1.5,2)
    line(c,'#e5c5a055',1.3,`M${108+i*11} -53q${8+wind} -16 -8 -32t${-4+wind} -44`)
  }
  c.restore()
}

function homeward(c: Brush, t: number, p: number) {
  const night = smooth(p/.83)
  const walk = min(1,p/.76)
  const enter = smooth((p-.82)/.18)
  const x = 525+352*walk+214*enter
  const size = 1.29-.1*enter
  const stride = (352+214)/6
  const pan = 121*smooth(p)
  at(c,-pan,0)
  countryside(c)
  rect(c,wash(c,0,334,'#303349','#924d51','#ee884f'),-10,-20,1520,370)
  oval(c,'#ffd28a',433,243+58*night,59,59)
  glow(c,441,259,227,'#ffb6676e')
  const rand = randomSource(724)
  for(let i=0;i<88;i++) {
    oval(c,'#feb27438',rand()*1440+6*t,rand()*306,rand()*139,rand()*2.1)
  }
  fill(c,'#634055','M0 280L139 203L322 301L411 280L497 295L663 201L762 237L849 186L984 145L1440 304V351H0Z')
  for(let i=0;i<159;i++) oval(c,'#323244',rand()*1450,338,18+rand()*32,rand()*54)
  for(let i=0;i<24;i++) {
    const dx = 20+rand()*968
    const h = 53+rand()*117
    line(c,'#2b2b3b',3,`M${dx} 349v${-h}`)
    for(let j=0;j<16;j++) oval(c,'#2b2b3b',dx+rand()*22-11,340-rand()*h,rand()*12,rand()*34)
  }
  yard(c,433,'#9b5947','#292336')
  fill(c,'#d8935666','M0 577Q409 503 1007 493L1016 527Q641 524 42 677L0 663Z')
  grave(c,t)
  rect(c,'#492e37',932,210,522,325)
  rect(c,'#1a1927',943,227,197,317)
  rect(c,'#9c5133',977,236,175,286)
  lattice(c,1194,277,187,158,'#6d3935')
  eaves(c,875,202,653,136)
  rect(c,'#312330',918,204,42,334)
  rect(c,'#232435',1118,206,35,331)
  rect(c,'#393145',876,532,576,18)
  rect(c,`rgba(13,32,56,${night*.78})`,0,0,1500,720)
  c.save()
  c.globalAlpha = night
  for(let i=0;i<74;i++) {
    const px = rand()*977
    const py = rand()*175
    oval(c,'#d8e2ce',px,py,.74+.41*sin(i+3*t),.99)
  }
  oval(c,'#fae8bc',735,121,36,36)
  glow(c,735,121,131,'#dcd9ad49')
  c.restore()
  const lamp = .32+.6*night+.05*sin(t*13)
  c.save()
  c.globalAlpha = lamp
  lattice(c,1194,277,187,158,wash(c,277,435,'#a84c2c','#ffc464'),'#281f2b')
  rect(c,wash(c,224,528,'#723536','#e78442','#ffcc72'),976,219,142,310)
  rect(c,'#523139',976,214,8,317)
  for(let i=0;i<3;i++) rect(c,'#8e4933a6',1025+i*27,228,2,300)
  fill(c,'#ffad4b63','M977 524H1115L827 635L515 618Z')
  glow(c,1021,421,195,'#ffc6654c')
  c.restore()
  const y = 561-25*walk-10*enter
  oval(c,'#161b2cbe',x-57,y,119,8)
  c.save()
  c.beginPath()
  c.rect(0,0,1118,720)
  c.clip()
  person(c,'中年',x,y,size,t,{right:true,walk:(x-525)/stride,stride:stride/size,
    lean:.18+.12*sin(PI*p),nod:.34+.12*sin(t*1.8),
    arm:[-11-74*smooth((p-.7)/.12)+60*enter,-124-77*smooth((p-.7)/.12)+62*enter]})
  c.restore()
  rect(c,'#211f2d',1118,206,35,331)
  rect(c,'#ea985a',1118,219,3,306)
  glow(c,995,356,145,'#ff913329')
  for(let i=0;i<203;i++) {
    const dx = rand()*1480
    const h = 24+rand()*183
    const tilt = -23+sin(t*2+dx)*9
    fill(c,'#0e1e2d',`M${dx} 724q-8 ${-h*.65} ${tilt} ${-h}q29 47 12 ${h}`)
  }
  c.restore()
}

function lamp(c: Brush, x: number, y: number, t: number) {
  at(c,x,y)
  const breeze = sin(t*8)+.7*cos(t*13)
  glow(c,0,-88,281+7*breeze,'#fc9d3da1')
  fill(c,'#39222a','M-34 -1Q-43 -16 -13 -33L-15 -48H15L13 -33Q43 -14 34 -1Z')
  fill(c,'#ad5831','M-31 -8Q-35 -18 -13 -28H10L22 -18L7 -23L-11 -21Z')
  rect(c,'#e78943',-22,-47,44,5)
  fill(c,'#ffc66544','M-16 -48Q-34 -59 -24 -87L-16 -104L-18 -132H18L16 -104L24 -87Q34 -59 16 -48Z')
  line(c,'#ffc573',2,'M-16 -48Q-34 -59 -24 -87L-16 -104L-18 -132H18L16 -104L24 -87Q34 -59 16 -48Z')
  line(c,'#fff09f',2,'M-22 -73Q-21 -81 -16 -87M10 -122V-108')
  fill(c,'#fff8b0',`M0 -49Q-18 -58 ${breeze*5} ${-100+breeze*4}Q18 -51 0 -49`)
  glow(c,0,-74,75,'#ffdf6994')
  c.restore()
}

// 31 · 书包搁到枕边，家珍阖眼，福贵俯身
function vigil(c: Brush, t: number, p: number) {
  const lower = smooth((p-.08)/.48)
  const fold = smooth((p-.56)/.39)
  at(c,24-104*p,6-60*p,1.03+.125*p)
  rect(c,wash(c,0,636,'#102537','#563942','#925338','#241e2d'),-60,-12,1400,780)
  const rand = randomSource(1517)
  for(let i=0;i<290;i++) {
    oval(c,'#3e243554',rand()*1290,rand()*540,rand()*26,rand()*5)
  }
  lattice(c,667,28,399,240,wash(c,30,307,'#273d5a','#a7bab9'),'#182331')
  for(let j=0;j<140;j++) {
    const px = 666+rand()*399
    const py = 33+((t*188+rand()*229)%229)
    line(c,'#bcd1d44c',1,`M${px} ${py}l-5 15`)
  }
  fill(c,'#8cacb518','M665 267L1065 267L839 514L276 520Z')
  for(const x of [159,553,1108]) {
    rect(c,'#28202c',x,0,42,720)
    rect(c,'#733f34',x,0,5,720)
  }
  fill(c,'#161d2d','M-65 -12H1280V28Q755 10 477 75Q241 124 -65 70Z')
  rect(c,'#472932',-60,569,1420,170)
  bench(c,-19,662,257,217)
  lamp(c,134,438,t)
  oval(c,'#130f1a',49,436,51,7)
  fill(c,'#815039','M5 398H91Q85 430 63 435H28Q11 424 5 398Z')
  oval(c,'#e2bd87',48,398,44,9)
  oval(c,'#381d25',48,398,40,6)
  line(c,'#c39868',5,'M57 398L101 374')
  for(let j=0;j<3;j++) line(c,'#ffecd43b',1.4,`M${29+j*13} 393q${sin(t*2+j)*23} -26 0 -42t0 -44`)
  bench(c,248,633,179,168)
  const lean = .15+.33*lower+.27*fold
  person(c,'中年',331,612,1.6,t,{right:true,sit:true,lean,nod:.18+.25*fold,
    eyesClosed:p>.71,mouth:p<.47?.55*max(0,sin(12*t)):0,
    arm:[-107-24*lower+34*fold,-187+25*lower-19*fold],farArm:[-92-45*lower,-114]})
  bedside(c,'病家珍',967,362,1.58,t,p)
  at(c,514+26*lower,421+39*lower,.94,-.13+.23*lower)
  satchel(c,0,0,1,0)
  c.restore()
  // 被沿上，福贵扶着书包背带的指节
  const handX = 502+39*lower
  const handY = 313+40*lower
  if(fold<.7) {
    c.save()
    c.globalAlpha = 1-smooth(fold/.7)
    oval(c,'#b96542',handX,handY,16,12,-.4)
    for(let i=0;i<4;i++) line(c,'#733733',1.3,`M${handX-2} ${handY-9+i*5}l13 1`)
    c.restore()
  }
  fill(c,'#151928c4','M1258 -30Q1094 101 1151 382L1103 605L1050 762H1322V-30Z')
  line(c,'#ba724b86',3,'M1255 0Q1126 119 1151 382L1103 605')
  flecks(c,t,43,130,502,313)
  rect(c,`rgba(9,22,41,${.25*fold})`,-60,-12,1400,780)
  c.restore()
}

const scenes = [execution,registration,tilling,illness,maternity,donation,homeward,vigil]

export function farewell(c: Brush, shot: number, t: number, p: number) {
  c.save()
  c.lineJoin = c.lineCap = 'round'
  scenes[shot-24](c,t,p)
  c.restore()
}
