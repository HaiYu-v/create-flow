import {type Brush, amber, beat, fill, ink, line, oval, randomSource, smooth, wash} from './水田'
import {person} from './人物'
import {step} from './老牛'

const {sin, cos, PI, min, max} = Math

function glow(c: Brush, x: number, y: number, r: number, tint: string) {
  const light = c.createRadialGradient(x,y,0,x,y,r)
  light.addColorStop(0,tint)
  light.addColorStop(1,tint.slice(0,7)+'00')
  c.fillStyle = light
  c.fillRect(x-r,y-r,r*2,r*2)
}

function plank(c: Brush, x: number, y: number, width: number, height: number, angle = 0) {
  const rand = randomSource(507+Math.floor(x))
  c.save()
  c.translate(x,y)
  c.rotate(angle)
  c.fillStyle = wash(c,0,height,'#a0603d','#643937','#382734')
  c.fillRect(0,0,width,height)
  for (let i=0;i<width/9;i++) {
    const u = rand()*width
    const v = rand()*height
    oval(c,i%3?'#2b1c2a60':'#ffd39143',u,v,min(u,width-u,rand()*68),.3+rand()*1.4)
  }
  line(c,'#efa35f',1.6,`M0 0H${width}`)
  c.restore()
}

function room(c: Brush, t: number, cold: boolean) {
  const rand = randomSource(571)
  c.fillStyle = cold ? wash(c,0,720,'#182739','#59606a','#2a303c') :
    wash(c,0,720,'#492938','#b46542','#754039','#302631')
  c.fillRect(-50,-40,1380,810)
  for (let i=0;i<620;i++) {
    const x = rand()*1300
    const y = rand()*640
    oval(c,i%3?'#28162628':'#ffd29022',x,y,rand()*19,rand()*3,rand()-.5)
  }
  line(c,'#21192868',3,'M598 12l-22 78 12 10 -24 42 3 22 -19 22M565 140l-38 7 -13 21M1057 386l-31 -66 5 -37 -28 -46M1026 319l-28 -20 -22 1')
  fill(c,'#32293475','M0 395L167 407L176 390L209 421L518 399L677 428L915 406L1280 421V730H0Z')
  for (const x of [69,490,1134]) plank(c,x,0,590,36,PI/2)
  // 窗纸破处露出远山和摇曳的竹叶
  c.save()
  c.clip(new Path2D('M118 62H414V333H118Z'))
  c.fillStyle = cold ? wash(c,60,338,'#69869c','#c5d3c6','#ffcc83') :
    wash(c,60,338,'#ef8052','#ffcd7a','#fff0a8')
  c.fillRect(116,60,304,280)
  oval(c,'#fff6bc',312,206,47,47)
  fill(c,cold?'#71838a':'#c1704c','M112 260Q168 192 224 230T344 241L422 209V334H112Z')
  fill(c,cold?'#485d69':'#864643','M110 310Q213 238 311 285L431 263V336H110Z')
  for (let i=0;i<8;i++) {
    const dx = 7*sin(t*1.6+i)
    const x = 99+rand()*72
    const y = 123+rand()*210
    line(c,'#35313c',2,`M96 337Q109 ${y+30} ${x+dx} ${y}`)
    for (let j=0;j<5;j++) {
      const u = x+dx+j*9
      fill(c,'#403641',`M${u} ${y+j*3}q21 -10 ${23+dx} ${j*9-20}q-5 0 ${-23-dx} ${20-j*9}`)
    }
  }
  for (let i=0;i<6;i++) {
    const x = 126+i*55
    if (i!==3) {
      c.fillStyle = '#fff0b33e'
      c.fillRect(x,60,55,275)
    }
    line(c,'#492c31',10,`M${x} 57V337`)
    line(c,'#ffc074',1.5,`M${x+5} 66V334`)
  }
  c.restore()
  plank(c,101,51,331,23)
  plank(c,99,326,340,23)
  for (const y of [159,244]) plank(c,116,y,298,10)
  for (const x of [129,434]) plank(c,x,53,281,18,PI/2)
  fill(c,cold?'#a1cfec18':'#ffca6733','M131 81L849 479L649 528L124 321Z')
  fill(c,'#ffe5a21c','M272 80L1122 510L886 496Z')
  glow(c,271,208,345,cold?'#95c6d742':'#ff9b4655')
}

function dust(c: Brush, t: number) {
  const rand = randomSource(439)
  for (let i=0;i<83;i++) {
    const u = rand()*1250+26*cos(t+i)
    const v = rand()*560+10*sin(i+t)-5*t
    oval(c,i%3?'#ffe09b83':'#fff1baad',u,v,.4+rand(),.9)
  }
}

function lamp(c: Brush, x: number, y: number, t: number) {
  c.save()
  c.translate(x,y)
  const flame = sin(13*t)+.6*cos(21*t)
  glow(c,0,-64,203+flame*8,'#ff9c32bd')
  oval(c,'#37232a',0,0,42,6)
  fill(c,wash(c,-51,0,'#ffbd5b','#9c4e2d','#432634'),'M-30 0Q-35 -14 -8 -16V-34Q-35 -35 -35 -50H34Q28 -33 6 -34V-15Q35 -14 29 0Z')
  oval(c,'#713735',0,-50,35,7)
  line(c,'#ffdd85',2,'M-33 -49Q0 -40 34 -50M-27 -6Q-20 -14 -7 -14V-33')
  line(c,'#35202a',5,'M-9 -50L-5 -64')
  fill(c,'#fff3a1',`M-6 -56Q-23 -62 ${-6+flame*4} ${-97+flame*5}Q12 -60 -6 -56`)
  oval(c,'#fffce2',-6,-65,5,10)
  c.restore()
}

// 布老虎从床头带到坟前
function tiger(c: Brush, x: number, y: number, scale: number) {
  c.save()
  c.translate(x,y)
  c.scale(scale,scale)
  oval(c,'#1c1c2d91',0,1,58,7)
  line(c,'#cc5637',10,'M26 -10Q66 -32 45 -43')
  line(c,'#f7b953',4,'M46 -36l9 -2M47 -27l7 2')
  oval(c,'#bc482e',9,-19,34,16)
  for (const u of [-28,-7,26]) oval(c,'#e57737',u,-6,11,7)
  for (const u of [-36,-5]) {
    oval(c,'#f5ae4b',u,-53,12,12)
    oval(c,'#932e28',u,-55,7,6)
  }
  oval(c,'#db552e',-20,-34,27,24)
  for (const u of [-34,-7]) {
    oval(c,'#fff0b2',u,-34,10,10)
    oval(c,ink,u-2,-34,5,6)
  }
  line(c,ink,2.7,'M-28 -51h15M-25 -46h10M-20 -54v13M5 -33l5 9M16 -32l4 10M28 -31l3 7')
  oval(c,'#ffc669',-21,-22,14,9)
  fill(c,ink,'M-27 -28h12l-6 7Z')
  line(c,'#812b29',1.7,'M-21 -22q-4 6 -8 2M-21 -22q4 6 8 2')
  c.restore()
}

function thatch(c: Brush, t: number) {
  const rand = randomSource(856)
  fill(c,'#261f2b','M-40 183L568 18L774 23L1320 162V-30H-40Z')
  for (let i=0;i<380;i++) {
    const x = rand()*1340-20
    const y = Math.abs(x-660)*.218+rand()*55
    const dx = (x-640)*.071+rand()*30-15
    const sway = sin(t*2+i)*2
    const hue = ['#49312c','#73422d','#382630','#8c5431','#51332e'][i%5]
    fill(c,hue,`M${x-dx} -16L${x+7} ${y-24}l${sway+5} 31L${x-4} ${y-10}Z`)
    if (i%4===0) line(c,'#efaa57b8',1.2,`M${x} ${y-19}l${sway+5} 35`)
  }
  plank(c,-40,133,727,33,-.216)
  plank(c,647,-17,720,36,.209)
  for (const x of [127,434,1001,1155]) {
    const y = Math.abs(x-655)*.212-17
    for (let i=0;i<6;i++) line(c,i%2?'#a86639':'#60372c',3,`M${x+i*4} ${y-3}l${x<640?9:-9} 39`)
  }
}

function shelter(c: Brush, t: number, p: number) {
  room(c,t,false)
  c.fillStyle = wash(c,463,739,'#a6613f','#613538','#282333')
  c.fillRect(0,463,1280,280)
  fill(c,'#ffb45880','M109 467L366 467L1047 640L797 633Z')
  for (let i=0;i<6;i++) {
    fill(c,'#512d324f',`M${123+i*52} 467h13l670 174h-32Z`)
  }
  // 竹筛、木床、叠起的旧被子
  oval(c,'#33202d80',1027,214,89,94)
  oval(c,'#9f5a34',1013,204,84,90)
  c.save()
  c.beginPath()
  c.ellipse(1013,204,77,83,0,0,2*PI)
  c.clip()
  for (let i=-20;i<=20;i++) {
    line(c,'#5b3431',3,`M907 ${141+i*7}l210 122`)
    line(c,'#d08242',2,`M907 ${261+i*7}l210 -122`)
  }
  c.restore()
  line(c,'#e09954',4,'M933 207Q937 119 1016 118')
  plank(c,944,400,25,144)
  plank(c,1195,398,27,146)
  plank(c,895,397,426,28)
  fill(c,'#304453','M948 396Q949 371 995 369Q961 340 1031 339L1181 340Q1209 349 1192 365Q1233 372 1221 397Z')
  line(c,'#8a8a79',4,'M968 379Q975 369 998 370L1183 366M993 355Q993 342 1031 342H1138')
  tiger(c,995,395,.9)
  for (const x of [795,887]) plank(c,x,424,18,144)
  plank(c,766,414,169,22)
  plank(c,0,411,421,37)
  plank(c,333,447,31,134)
  lamp(c,338,410,t)
  oval(c,'#311f2a99',784,565,244,14)
  const cuddle = smooth((p-.09)/.57)
  const reach = 6*sin(t*PI/beat)
  person(c,'晚年',834,563,1.67,t,{
    sit:true, lean:.21+.14*cuddle, nod:.06+.2*cuddle,
    arm:[-103-5*cuddle,-151+13*cuddle+reach*.35],
    farArm:[-79,-95+reach*.28],
  })
  person(c,'苦根',612,562,1.65,t,{
    right:true, lean:.03+.1*cuddle, nod:-.2+.24*cuddle,
    arm:[-89,-199+reach*.6], farArm:[-78,-184], eyesClosed:p>.72,
  })
  glow(c,390,343,395,'#ffa74333')
  dust(c,t)
  thatch(c,t)
  fill(c,'#171d29','M0 0H65L89 720H0ZM1280 0H1227L1204 720H1280Z')
  line(c,'#995434',4,'M65 140L82 513M1226 150L1213 500')
}

function patch(c: Brush, x: number, y: number, color: string) {
  c.save()
  c.translate(x,y)
  c.rotate(-.18)
  fill(c,color,'M-42 -31L34 -34L44 28L-37 33Z')
  c.setLineDash([7,6])
  line(c,'#d7b486',1.7,'M-37 -26L30 -29L39 24L-32 28Z')
  c.restore()
}

// 两个近景共用苦根的脸，所有五官绕同一颈轴转动
function childFace(c: Brush, t: number, open: number, mouth: number, fever: boolean) {
  fill(c,'#a85236','M-26 54L-31 121L55 145L48 28Z')
  fill(c,'#6a332e','M-28 93L-30 114Q20 107 42 54Z')
  fill(c,wash(c,-80,92,'#ffca79','#ed9359','#ba533b'),
    'M-83 -49Q-114 -26 -96 13L-106 30Q-111 39 -95 40L-89 53L-92 61L-85 66Q-88 95 -55 96Q2 94 37 62L82 16L63 -77Z')
  fill(c,'#bc5a3a','M-25 -54L44 -41L52 45L-12 81L12 54L-17 60L4 33L-30 0L-4 9Z')
  fill(c,fever?'#d44833':'#dc6941','M-78 31Q-48 9 -8 31L-16 33L-7 38Q-26 63 -72 55L-61 50L-82 46Z')
  fill(c,'#ffbb70','M-98 -23L-67 -43L-43 -30L-72 -22L-65 -17L-93 -6L-92 13L-104 32L-101 3Z')
  line(c,'#ffe5a1',3,'M-89 -40Q-108 -19 -96 13L-106 31Q-108 37 -101 37')
  fill(c,'#8e402f','M-103 37L-81 33L-87 39Z')
  fill(c,'#884332','M-91 5Q-65 -14 -34 6L-64 2L-53 11L-82 13Z')
  line(c,'#452632',5,'M-86 -9Q-65 -13 -44 -23')
  oval(c,'#391e23',-75,8,7,9*open)
  oval(c,'#fff3b4',-77,5,2,2*open)
  line(c,'#3b2024',4,`M-87 7Q-76 ${16-16*open} -54 4`)
  line(c,'#a54a34',2,'M-79 18Q-67 19 -60 15')
  oval(c,'#52232a',-82,59,11,2+mouth*10,-.21)
  line(c,'#fba067',2,`M-85 ${65+mouth*9}l11 -2`)
  fill(c,'#192633','M-95 -32Q-113 -97 -32 -113L-41 -119L-15 -117L-19 -127L2 -115Q78 -116 98 -49L105 -57L101 -39Q119 9 72 58L68 70L40 78L39 20L19 26L9 5L6 -34L-11 -18L-9 -41L-32 -25L-32 -39L-63 -31L-57 -43Z')
  fill(c,'#393849','M-96 -51Q-88 -106 -21 -108L-27 -113L12 -106Q53 -104 71 -69L24 -87L40 -72L-23 -90L-9 -79L-63 -62L-48 -76Z')
  line(c,'#e59a57',3,'M-98 -46Q-98 -96 -32 -113L-38 -118L-11 -115M2 -114Q32 -114 58 -98')
  for (let i=0;i<9;i++) line(c,'#c581516b',1.6,`M${-90+i*6} ${-61-i*4}q14 -18 42 -16`)
  fill(c,'#d87245','M27 18Q34 -14 59 -1Q82 13 54 42Q26 59 27 33Z')
  line(c,'#ffb571',3,'M29 14Q40 -8 58 1')
  line(c,'#88392d',4,'M39 20Q51 1 56 13Q59 20 46 28L51 31')
  if (fever) {
    for (let i=0;i<5;i++) {
      const u = (t*.26+i*.2)%1
      const x = -78+i*14+21*u
      const y = -33+4*cos(i)+3*u
      oval(c,'#ffebb3',x,y,2+2*sin(u*PI),2,.23)
    }
    const slip = smooth((t-1.3)/2)
    oval(c,'#ffe8b9',-23+41*slip,-9+11*slip,7,3,.27)
  }
}

function bean(c: Brush, x: number, y: number, r: number, a: number) {
  c.save()
  c.translate(x,y)
  c.rotate(a)
  c.scale(r,r)
  oval(c,'#713129',0,0,1.09,.77)
  oval(c,'#da8041',-.09,-.12,.95,.62)
  oval(c,'#ffd181',-.26,-.44,.48,.15)
  line(c,'#87432c',.13,'M-.48 .18Q-.1 -.09 .26 .17')
  c.restore()
}

function fever(c: Brush, t: number, p: number) {
  room(c,t,true)
  lamp(c,229,325,t)
  plank(c,-10,566,1340,86)
  fill(c,'#302636','M0 560L80 458L903 381L1280 465V622H0Z')
  fill(c,'#be895b','M417 485Q603 402 795 324L959 293Q928 359 1048 434L1121 497L616 565Z')
  fill(c,'#875247','M530 514L938 353L906 393L956 389L829 445L1024 421L985 449L1112 493L679 568Z')
  line(c,'#f0b977',4,'M562 434L947 297M633 536L1053 474')
  patch(c,900,432,'#75453c')
  const rise = 5*sin(t*PI/beat)
  c.save()
  c.translate(678,366+rise*.4)
  c.rotate(1.08+.035*cos(t*3))
  c.scale(1.32,1.32)
  childFace(c,t,0,.18+.08*sin(t*4),true)
  c.restore()
  // 破棉絮从接缝里露出来
  c.save()
  c.translate(0,rise)
  fill(c,'#d4b180','M302 348Q318 319 339 336Q358 306 380 332Q405 322 419 354L352 373Z')
  fill(c,wash(c,333,592,'#627174','#384f5b','#202d3b'),
    'M-10 372L84 329L263 322L312 337L340 364L398 346L510 334Q578 353 609 432L771 553L811 622H-10Z')
  fill(c,'#273948','M0 420L154 380L60 450L357 387L194 467L443 433L407 476L510 466L622 547L72 583L0 567Z')
  line(c,'#daac73',4,'M0 365L86 329L263 322L310 337L339 364L409 344L510 334Q578 353 609 432')
  line(c,'#83918b',9,'M462 346Q544 386 571 462L709 568')
  line(c,'#beae8a',2,'M448 349Q533 399 559 467L674 556')
  patch(c,347,430,'#815144')
  patch(c,157,512,'#4d6165')
  c.restore()
  // 探额，指腹沿着额角轻轻擦过
  c.save()
  const touch = smooth((p-.04)/.34)
  c.translate(680+47*(1-touch)+8*sin(t*2),219-92*(1-touch)+rise*.4)
  c.rotate(-.08+.08*sin(t*1.7))
  fill(c,wash(c,-64,26,'#dd8850','#a65137','#6a332f'),
    'M451 -103L217 -3L102 24L41 35L-50 33Q-65 30 -59 23L-92 12Q-107 1 -88 -3L-103 -11Q-110 -25 -88 -23L-71 -21Q-78 -35 -62 -35L-12 -31L54 -42L105 -34L396 -169Z')
  line(c,'#793528',3,'M-87 -3L-24 9L11 8M-71 -21L-15 -10L15 -12M-57 23L-16 22L13 21M70 -17L55 -3M83 -22L70 2')
  fill(c,'#cd6a3d','M89 -2Q76 29 25 49Q9 47 16 33L35 8Z')
  line(c,'#ffbb70',2.6,'M-101 -19L-71 -17M-63 -34L-12 -30L54 -41L104 -34L232 -92M18 35L42 3')
  fill(c,ink,'M196 -99L569 -230L710 -226L712 -25L473 -36L239 16Z')
  fill(c,'#344755','M194 -97L540 -220L321 -104L368 -108L274 -53L311 -51L227 -20Z')
  line(c,'#607077',27,'M193 -94L233 17')
  line(c,'#d19158',3,'M181 -89L222 21M202 -106L525 -220')
  c.restore()
  // 空粮缸与缸底最后几颗豆
  fill(c,'#503334','M952 527Q887 579 924 734H1286V562L1231 511Z')
  oval(c,'#b4734b',1092,535,163,62)
  oval(c,'#291e27',1092,535,148,51)
  oval(c,'#5a3732',1094,558,107,24)
  for (let i=0;i<4;i++) bean(c,1082+17*i,552+8*sin(i*4),8,i)
  line(c,'#f2ad69',4,'M935 525Q973 463 1170 485M956 570Q1052 608 1156 591')
  dust(c,t)
}

function steam(c: Brush, x: number, y: number, t: number, amount: number) {
  c.save()
  for (let j=0;j<10;j++) {
    const u = (t*.45+j*.29)%1
    const dx = x+111*cos(j*3.71)+u*25*sin(t+j)
    const top = y-220*u
    const curl = 30*cos(t*2+j)
    c.globalAlpha = amount*.27*sin(PI*u)
    fill(c,'#fff1c4',`M${dx} ${top}q${curl} -43 0 -95q${curl+17} 39 11 85q-17 37 2 67q-34 -33 -13 -57`)
  }
  c.restore()
}

function boil(c: Brush, t: number, p: number) {
  room(c,t,false)
  plank(c,0,353,368,34)
  plank(c,63,386,24,162)
  person(c,'苦根',221,421,1.33,t,{right:true,sit:true,lean:.21,nod:.38,eyesClosed:true})
  fill(c,'#3a4a53','M53 355L78 306L178 280L270 304L299 358Z')
  line(c,'#a69779',5,'M173 282Q262 297 275 353')
  // 绕碗口翻转，掌心托底，豆粒从固定的低端入锅
  const tilt = -.13-1.18*smooth(p/.51)+1.2*smooth((p-.72)/.28)
  const withdraw = smooth((p-.72)/.27)
  const lipX = 593+82*withdraw
  const lipY = 287-18*withdraw+3*sin(8*t)
  const gripX = lipX+79*cos(tilt)-58*sin(tilt)
  const gripY = lipY+79*sin(tilt)+58*cos(tilt)
  const paddleX = 669+20*cos(t*PI/beat)
  person(c,'晚年',906,714,2.14,t,{
    lean:.24+.11*sin(p*PI),nod:.21-.26*withdraw,
    arm:[(gripX-906)/2.14,(gripY-714)/2.14],farArm:[(paddleX-906)/2.14,-162],
  })
  c.save()
  c.translate(lipX,lipY)
  c.rotate(tilt)
  fill(c,wash(c,0,63,'#f2ce86','#b47743','#663735'),'M0 0Q9 47 59 54V63H103V54Q144 48 152 0Z')
  oval(c,'#764131',76,0,76,14)
  const rand = randomSource(937)
  for (let i=0;i<45;i++) {
    const x = rand()*123+12
    if (i>=45*smooth((p-.14)/.51)) bean(c,x,-rand()*13*sin(x/152*PI),7,i)
  }
  line(c,'#ffdf97',4,'M0 0Q74 27 152 0')
  line(c,'#582f2e',6,'M10 21Q77 41 143 20')
  line(c,'#ffe599',2,'M16 28Q73 47 138 27')
  c.restore()
  for (let i=0;i<4;i++) {
    oval(c,'#c97745',gripX-24+i*11,gripY-10+i,6,12,-.22)
    line(c,'#843c30',1.8,`M${gripX-27+i*11} ${gripY-13+i}l6 -2`)
  }
  // 砖灶，膛口的火照着锅底
  fill(c,wash(c,437,705,'#b8754a','#804331','#412835'),'M-30 445L696 425L832 497L845 732H-30Z')
  for (let i=0;i<5;i++) {
    const y = 533+i*45
    line(c,'#4f3234',3,`M0 ${y}H831`)
    for (let j=0;j<8;j++) line(c,'#573334',2,`M${j*117+54*(i%2)} ${y}v44`)
  }
  fill(c,'#271f29','M267 710V617Q269 523 438 523Q591 525 607 615V710Z')
  glow(c,436,632,214,'#fa5625ed')
  for (let i=0;i<15;i++) {
    const x = 317+17*i
    const h = (66+54*sin(t*9+i*5))*(1-.009*(i-7)**2)
    fill(c,i%2?'#ff9633':'#ffe27a',`M${x} 666q-29 -51 1 ${-h}q-11 18 20 ${h*.41}l17 63Z`)
  }
  for (let i=0;i<4;i++) plank(c,245+i*87,674,183,24,-.26)
  fill(c,'#6e4541','M0 447L709 436L858 491L855 522L0 528Z')
  fill(c,'#d7985a','M0 445L709 436L861 490L0 508Z')
  oval(c,'#422936',441,474,302,29)
  for (const x of [171,693]) line(c,ink,12,`M${x-32} 429q-22 -63 74 0`)
  fill(c,wash(c,396,513,'#574048','#222937','#151b29'),'M154 416Q190 508 435 507Q677 503 710 416Z')
  oval(c,'#252330',432,414,278,52)
  oval(c,'#be6036',432,417,247,41)
  const paddle = `M${paddleX+45} 345L${paddleX} 367L${439+55*cos(t*PI/beat)} 432`
  line(c,'#6c342a',14,paddle)
  line(c,'#ffa758',3,paddle)
  for (let i=0;i<120;i++) {
    const a = i*2.4+t*.25
    const r = Math.sqrt(rand())
    const x = 432+225*r*cos(a)
    const y = 417+34*r*sin(a)
    if (i<118*smooth((p-.2)/.55)) bean(c,x,y,6+rand()*3,a)
    const u = (i*.173+t*1.8)%1
    if (u<.35) {
      oval(c,'#ffcd7188',x,y,4+u*16,2+u*8)
      oval(c,'#ffeaa7',x-2,y-2,2.6,1.1)
    }
  }
  for (let i=0;i<55;i++) {
    const u = (p-.14-i*.009)/.123
    if (u<0 || u>1) continue
    const x = 594-u*(68+29*sin(i*14))
    if (u<.89) bean(c,x,287+157*u*u,8,i+5*u)
    else oval(c,'#ffe692',x,411-18*sin((u-.89)*PI/.11),2.5,6,.45)
  }
  line(c,'#e99957',4,'M157 416C164 484 690 484 708 416')
  steam(c,439,409,t,.76)
  glow(c,382,487,403,'#ff91342e')
  dust(c,t)
}

function supper(c: Brush, t: number, p: number) {
  room(c,t,false)
  plank(c,903,0,564,49,PI/2)
  plank(c,934,306,377,39)
  tiger(c,1104,305,1.26)
  lamp(c,1008,305,t)
  // 木勺在豆碗与嘴边来回三次，最后一次从指间滑下
  const cycle = min(3,t/(1.2*beat))
  const scoop = .5-.5*cos(2*PI*cycle)
  const drop = smooth((p-.52)/.24)
  const still = smooth((p-.59)/.23)
  const hx = 717-51*scoop+51*still
  const hy = 207+26*scoop+148*still
  const turn = -.34+.21*scoop-.69*still
  const mouthX = hx+1.08*(-83*cos(turn)-59*sin(turn))
  const mouthY = hy+1.08*(-83*sin(turn)+59*cos(turn))
  const spoonX = 471+(mouthX-471)*scoop+240*drop
  const spoonY = 416+(mouthY-416)*scoop-54*sin(scoop*PI)+116*drop
  const handleX = spoonX+187-34*scoop
  const handleY = spoonY-63+108*scoop+61*drop
  const handX = handleX-78*drop
  const handY = handleY-74*drop
  fill(c,'#554543','M611 518L641 331Q704 270 824 322Q913 362 974 514Z')
  fill(c,'#947854',`M594 508L${hx-46} ${hy+90}L${hx+52} ${hy+54}Q906 304 925 496Z`)
  fill(c,'#68544a','M743 363L845 331L934 498L732 502L757 435L690 450Z')
  line(c,'#d2995e',6,`M596 473L${hx-46} ${hy+90}L${hx+52} ${hy+54}`)
  c.save()
  c.translate(hx,hy)
  c.rotate(turn)
  c.scale(1.08,1.08)
  childFace(c,t,1-smooth((p-.51)/.13),scoop,false)
  c.restore()
  // 桌上旧瓷碗和木纹
  plank(c,-10,469,1320,265)
  fill(c,'#45263460','M191 469H241L536 731H434ZM856 469H917L1301 686V719Z')
  oval(c,'#3b232b99',517,528,216,19)
  const bowl = 'M290 421Q307 500 403 514V529H517V514Q605 503 629 421Z'
  fill(c,wash(c,417,528,'#fbda99','#b57851','#683d38'),bowl)
  oval(c,'#ffda98',460,419,170,37)
  oval(c,'#5c3530',460,419,158,31)
  for (let i=0;i<99;i++) {
    const r = Math.sqrt((i+.5)/99)
    const height = max(0,1-p*2)*(1-r)*65
    if (i%7 && i%7<cycle*2.25) continue
    bean(c,460+143*r*cos(i*2.4),419+22*r*sin(i*2.4)-height,10,i)
  }
  line(c,'#3e4750',7,'M302 449Q456 496 614 448')
  line(c,'#efc07b',3,'M299 438Q465 488 621 438M406 515H516')
  line(c,'#543333',2,'M361 451l20 23 -4 10 20 19M379 476l15 2')
  steam(c,441,394,t,.41*(1-p))
  const stick = `M${spoonX} ${spoonY}L${handleX+26} ${handleY}`
  line(c,'#693126',14,stick)
  line(c,'#ffb759',4,stick)
  oval(c,'#8a442d',spoonX,spoonY,40,14,-.09)
  oval(c,'#e5974d',spoonX,spoonY-5,39,8,-.09)
  if (p<.51 && scoop<.93) {
    for(let i=0;i<3;i++) bean(c,spoonX-16+i*16,spoonY-11,9,i)
  }
  // 袖管跟着握勺的手收拢
  const elbowX = 908-20*scoop+40*drop
  const elbowY = 438+10*drop
  const arm = `M825 359L${elbowX} ${elbowY}L${handX} ${handY}`
  line(c,'#513e3d',91,arm)
  line(c,'#846c50',77,arm)
  line(c,'#c29965',4,`M805 323Q830 305 859 341L${elbowX+28} ${elbowY-25}`)
  patch(c,elbowX,elbowY,'#534549')
  c.save()
  c.translate(handX,handY)
  c.rotate(.19-.58*drop)
  line(c,'#c19a64',18,'M16 -35L25 33')
  oval(c,'#da8450',-9,0,33,27)
  for (let i=0;i<4;i++) {
    oval(c,'#e39758',-34+i*11,-3+3*i,8,20-2*i+8*drop,-.23)
    line(c,'#9c482f',2,`M${-39+i*11} ${3+2*i}l7 -2`)
  }
  line(c,'#ffd487',3,'M-42 -10Q-39 -33 -10 -27L9 -19')
  c.restore()
  for (let j=0;j<3;j++) {
    const u = smooth((p-.55-j*.026)/.34)
    if (u>0) bean(c,630+(111+j*59)*u,451+(111+j*7)*u-79*Math.abs(sin(u*PI*2))*(1-u),10,10*u+j)
  }
  c.fillStyle = `rgba(18,40,64,${still*.5})`
  c.fillRect(0,0,1280,720)
}

function valley(c: Brush, t: number, grey: boolean) {
  const rand = randomSource(412)
  c.fillStyle = grey ? wash(c,-50,490,'#344053','#7c838a','#dfac86','#74838a') :
    wash(c,-50,460,'#a7564e','#f59256','#ffcd82','#fff2bd')
  c.fillRect(-420,-60,2140,865)
  const sun = grey ? 939 : 433
  glow(c,sun,166,269,grey?'#fed29a5a':'#fff5a5ae')
  oval(c,grey?'#ffdbab':'#fff4b9',sun,166,grey?36:62,grey?36:62)
  for (let j=0;j<56;j++) {
    const x = rand()*2100-420+t*(j%4+3)
    const y = rand()*274
    for (let k=0;k<8;k++) {
      oval(c,grey?'#fff0ce1f':'#fff2b32d',x+rand()*115,y+rand()*10,20+rand()*95,rand()*3,-.022)
    }
  }
  for (let layer=0;layer<3;layer++) {
    const ridge = new Path2D('M-420 417')
    let noise = 0
    for (let x=-420;x<=1720;x+=4) {
      noise = .92*noise+4*(rand()-.5)
      const y = 220+55*layer+38*cos(x*.008+layer*2)+15*cos(x*.023+layer)+noise
      ridge.lineTo(x,y)
    }
    ridge.lineTo(1720,417)
    const shade = grey ? ['#816873','#605767','#344657'] : ['#cb7455','#a25846','#6d4447']
    c.fillStyle = wash(c,172+layer*57,406,shade[layer],grey?'#b5a09a':'#ffc277')
    c.fill(ridge)
  }
  for (let i=0;i<218;i++) {
    const x = rand()*2100-400
    const size = 9+rand()*27
    oval(c,grey?'#425260':'#775048',x,372-size*.4,size*.91,size)
  }
  c.fillStyle = grey ? wash(c,369,720,'#d2aa92','#747478','#202d40') :
    wash(c,369,720,'#ffc877','#df814d','#623c3f')
  c.fillRect(-420,369,2140,425)
  for (let i=0;i<1420;i++) {
    const x = rand()*2100-420
    const y = 373+rand()*336
    oval(c,i%3?'#fff1b849':'#4532434a',x,y,rand()*34,.3+rand())
  }
}

function grass(c: Brush, t: number, x: number, y: number, width: number, h: number, count: number, cold: boolean) {
  const rand = randomSource(189+x)
  for (let i=0;i<count;i++) {
    const u = x+width*rand()
    const v = y+rand()*h*.48
    const height = h*(.18+.89*rand())
    const bend = height*(.2*sin(u*.018+t*2.6)+rand()*.9-.32)
    const color = cold ? ['#152939','#33414a','#785447','#cb895a'] : ['#74403a','#a55533','#eb9a49','#ffe194']
    fill(c,color[i%4],`M${u} ${v}q${bend*.2} ${-height*.5} ${bend} ${-height}q${-bend*.73} ${height*.54} ${3-bend} ${height}`)
    if (i%8===0) oval(c,cold?'#cd9167':'#ffcb69',u+bend,v-height,1+h*.011,height*.18,bend/height+.3)
  }
}

function mound(c: Brush, x: number, y: number, s: number, t: number, fresh: boolean) {
  const rand = randomSource(90)
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  const dirt = 'M-164 2L-140 -14L-123 -15L-98 -37L-68 -52Q-29 -79 28 -65L61 -61L73 -53L89 -50L112 -28L137 -13L165 3Z'
  oval(c,'#17263277',7,3,166,12)
  fill(c,fresh?wash(c,-70,0,'#a56043','#553638','#312b38'):'#40404a',dirt)
  line(c,fresh?'#ffb976':'#846357',2,dirt)
  for (let i=0;i<216;i++) {
    const u = (rand()-.5)*264
    const v = (1-(u/139)**2)*rand()*61
    oval(c,i%3?'#2d232969':'#ef955161',u,-v,2+rand()*8,1+rand()*2.1,u*.004)
  }
  if (!fresh) grass(c,t,-95,-43,196,48,95,true)
  // 木牌与系在牌上的白布
  plank(c,-113,-112,131,23,PI/2+.075)
  line(c,'#d3a075',2,'M-137 -109L-126 -109M-132 -90L-138 -25')
  const flap = sin(t*4+.3)*9
  fill(c,'#d3c3a5',`M-142 -94L-107 -92Q-86 -71 -56 ${-97+flap}L-44 ${-83+flap}Q-65 -62 -114 -81L-143 -83Z`)
  fill(c,'#ece1bb',`M-123 -91Q-98 -79 -87 ${-42+flap}L-99 ${-41+flap}Q-109 -76 -129 -82Z`)
  c.restore()
}

function farewell(c: Brush, t: number, p: number) {
  valley(c,t,true)
  fill(c,'#43525b','M-60 389L288 418L687 420Q907 415 1400 377V404Q340 486 -70 411Z')
  fill(c,wash(c,401,720,'#6d5954','#393644','#132434'),'M-80 412Q635 448 1421 404V807H-80Z')
  // 几座旧坟退进晨雾，最近的黄土上还没有长草
  for (const [x,y,s] of [[88,438,.71],[243,457,.87],[1008,428,.66],[1199,451,.84]]) {
    mound(c,x,y,s,t,false)
  }
  c.fillStyle = wash(c,290,496,'#dad7c200','#c1b5a555','#dab19a00')
  c.fillRect(0,290,1280,210)
  grass(c,t,0,480,1280,47,400,true)
  mound(c,476,538,1.32,t,true)
  tiger(c,530,535,.79)
  oval(c,'#191f2c',896,552,199,12)
  const bow = smooth((p-.12)/.7)
  person(c,'晚年',815,548,1.13,t,{
    lean:.17+.39*bow,nod:.11+.37*bow,eyesClosed:p>.32,
    arm:[-87,-169-9*bow],farArm:[-89,-185-7*bow],
  })
  // 铁锹的刃口陷在湿泥里
  line(c,'#422b2c',10,'M710 301L734 523')
  line(c,'#c37b49',4,'M707 302L731 523')
  fill(c,ink,'M725 493L739 492L742 509L764 509L764 535L740 554L715 541L709 512L727 510Z')
  line(c,'#cc995e',2,'M724 499L726 510L710 512L715 540L731 548')
  grass(c,t,-54,591,1380,50,420,true)
  for (const x of [-58,1041]) grass(c,t,x,706,328,199,174,true)
  const rand = randomSource(61)
  for (let i=0;i<227;i++) {
    const u = (rand()*1420+t*109)%1420-80
    const v = (rand()*800+t*393)%800-60
    line(c,'#d4ddd52b',.6+rand(),`M${u} ${v}l4 16`)
  }
}

function tileHouse(c: Brush, x: number, y: number, scale: number, warm: boolean) {
  c.save()
  c.translate(x,y)
  c.scale(scale,scale)
  fill(c,warm?'#ffdfa5':'#db8554','M0 0V-151L90 -250L186 -150V0Z')
  fill(c,warm?'#b87754':'#82413d','M186 -150H459V0H186Z')
  fill(c,'#60393b99','M4 -141L90 -231L186 -138H459V-168L91 -250L0 -156Z')
  fill(c,ink,'M-21 -149L89 -265Q224 -258 371 -265L491 -146L171 -146L89 -238L13 -149Z')
  fill(c,'#354151','M96 -256Q230 -249 369 -257L478 -159H187Z')
  for (let i=0;i<31;i++) {
    const u = 96+i*9
    const v = 188+i*9.45
    line(c,'#182837',6,`M${u} -254L${v} -155`)
    line(c,'#7c7270',1.8,`M${u} -254L${v} -155`)
    oval(c,'#9b8170',v,-150,4,3)
    for (let j=1;j<6;j++) line(c,'#181f2a',1.6,`M${u+(v-u)*j/6} ${-254+16.5*j}l7 2`)
  }
  line(c,'#ffd188',5,'M-20 -150L88 -265Q219 -260 373 -265L489 -148')
  line(c,'#edab69',2,'M174 -146H489')
  line(c,'#1a2734',10,'M75 -272Q87 -260 101 -263M358 -263Q370 -259 383 -272')
  fill(c,'#613938','M57 0V-98H122V0ZM68 -151V-190H107V-151Z')
  fill(c,'#302937','M67 0V-89H115V0ZM75 -159V-183H100V-159Z')
  line(c,'#e5a25b',2,'M59 -95H124V0M89 -185V-156')
  for (const u of [216,302,388]) {
    fill(c,'#774039',`M${u} -107h54v65h-54Z`)
    fill(c,'#362d36',`M${u+4} -101h45v52h-45Z`)
    for(let i=0;i<3;i++) {
      c.fillStyle = i===2?'#aa5940':'#f9b65d'
      c.fillRect(u+7+i*14,-98,10,27)
    }
    line(c,'#ffb968',2,`M${u-3} -42h61`)
  }
  line(c,'#653b39',9,'M0 -6H57M127 -6H458')
  for (let j=0;j<3;j++) {
    for(let i=0;i<10;i++) {
      const u = 186+i*27+j%2*9
      line(c,'#854435',1.2,`M${u} ${-11-j*9}h24v-8`)
    }
  }
  c.restore()
}

function allotment(c: Brush, t: number, p: number) {
  valley(c,t,false)
  const pan = smooth((p-.14)/.84)
  c.save()
  c.translate(213-431*pan,0)
  // 晒场后排的树和白墙
  const rand = randomSource(132)
  for (let i=0;i<28;i++) {
    const x = rand()*1870-322
    const h = 72+rand()*136
    line(c,'#49393b',5,`M${x} 371v-${h}`)
    for (let j=0;j<40;j++) {
      const u = rand()
      oval(c,i%3?'#494245':'#674745',x+(rand()-.5)*46*u,361-h+h*u*.82,6+rand()*9,8+rand()*15)
    }
  }
  for (const x of [-336,-12,312,639,945,1398]) tileHouse(c,x,374,.59,x%2===0)
  tileHouse(c,403,399,.83,false)
  tileHouse(c,873,412,1.04,true)
  // 屋脊上接着铺瓦，竹梯下还有成摞的瓦片
  const lift = .5+.5*cos(PI*t/beat)
  person(c,'村民',1061,172,.39,t,{
    right:true,sit:true,lean:.56+.27*lift,nod:.28,arm:[-120,-103+32*lift],farArm:[-110,-90],
  })
  line(c,ink,6,`M1103 ${133+13*lift}l17 5`)
  for (let i=0;i<15;i++) line(c,'#b07644',5,`M${1305+i*5} ${247+i*12}l43 -2`)
  for (const x of [1301,1348]) {
    line(c,'#553636',9,`M${x} 226l88 200`)
    line(c,amber,2,`M${x-2} 226l88 200`)
  }
  for(let i=0;i<10;i++) line(c,ink,5,`M1182 ${408-i*4}q18 -9 39 1`)
  // 扇形田埂和各家田头的短木桩
  for (let i=-4;i<7;i++) {
    const a = 520+i*142
    const b = 243+i*459
    fill(c,i%2?'#d68541':'#e5a647',`M${a} 419h142L${b+459} 789H${b}Z`)
    line(c,'#864639',14,`M${a} 420L${b} 789`)
    line(c,'#ffd26c',4,`M${a-4} 420L${b-5} 789`)
    for(let j=0;j<120;j++) {
      const u = rand()
      const x = a+(b-a)*u+rand()*(142+317*u)
      const y = 420+369*u
      line(c,j%2?'#88463288':'#ffde796e',1.8,`M${x} ${y}l${7*u} ${-19*u}`)
    }
  }
  fill(c,'#985035','M-310 476L1578 461V477L-310 517Z')
  line(c,'#ffd97a',3,'M-300 477L1570 463')
  for(const x of [28,230,436,631,825,1038,1210,1422]) {
    plank(c,x,425,74,9,1.48)
    line(c,'#faad57',3,`M${x-8} 435h13m-12 5h12`)
    fill(c,'#be3924',`M${x} 435l38 ${7*sin(t*3+x)}l-5 5 6 6 -39 -2Z`)
  }
  // 两人交接盖印的分田文书，另一人拉尺量地
  const transfer = smooth(p/.45)
  person(c,'村民',196,550,.99,t,{right:true,lean:.15,nod:.25,arm:[-90,-185],farArm:[-76,-167]})
  person(c,'晚年',388,553,1,t,{lean:.15+.18*transfer,nod:.36,arm:[-88,-175],farArm:[-75,-158]})
  c.save()
  c.translate(278+27*transfer,369+7*transfer)
  c.rotate(-.16+.34*transfer)
  fill(c,'#ffeaaa','M-32 -25L38 -24L36 26L-30 21Z')
  for(let j=0;j<5;j++) line(c,'#916142',1,`M${-21+j*8} -17v25`)
  oval(c,'#bf4028',21,10,8,8)
  oval(c,'#fbc981',21,10,5,5)
  oval(c,'#a65437',-28,0,10,5,-.31)
  oval(c,'#c77448',29,7,10,5,.15)
  c.restore()
  const walk = t/(2*beat)
  const stake = 617+70*walk
  person(c,'妇人',stake,495,.82,t,{right:true,walk,stride:70/.82,lean:.12,arm:[40,-128]})
  line(c,'#fff2ad',2,`M432 438Q${(432+stake)/2} 452 ${stake-33} 390`)
  grass(c,t,-315,637,1970,99,563,false)
  c.restore()
}

// 牲口集上的老牛还没上犁，三分之二侧脸朝福贵转来
function marketOx(c: Brush, t: number, phase: number, nod: number) {
  function hoof(x: number, cycle: number, hind: boolean, far: boolean) {
    const foot = step(cycle,15)
    const knee = foot.x*.48+(hind?11:-9)
    const hide = far?'#172533':'#36313b'
    c.save()
    c.translate(x,far?-7:0)
    fill(c,hide,`M-26 -139L23 -136Q24 -104 ${knee+11} -61L${foot.x+7} ${foot.y-8}h-16L${knee-10} -58Q-24 -97 -26 -139Z`)
    line(c,'#b96b49',1.7,`M${knee-10} -60L${foot.x-9} ${foot.y-14}`)
    c.translate(foot.x,foot.y)
    fill(c,'#121e2b','M-8 -17L8 -13L9 0H-19Q-19 -7 -8 -17')
    line(c,'#c17951',1.4,'M-18 -4L-10 -14')
    c.restore()
  }
  hoof(-116,phase+.5,false,true)
  hoof(83,phase+.75,true,true)
  const tail = 24*sin(t*3)
  line(c,ink,6,`M84 -189Q120 -184 120 -139T${132+tail} -60`)
  oval(c,ink,132+tail,-61,6,17,-.59)
  hoof(69,phase+.25,true,false)
  hoof(-135,phase,false,false)
  c.save()
  const bob = 2*sin(4*PI*phase)
  c.translate(0,bob)
  fill(c,wash(c,-223,-70,'#914e3e','#4a3942','#262c3a','#182331'),
    'M-222 -169Q-191 -218 -154 -214L-126 -220Q-31 -175 43 -202L69 -208Q111 -198 108 -162L93 -110L74 -89L53 -93Q33 -98 3 -83Q-66 -62 -129 -95Q-171 -86 -187 -124Z')
  fill(c,'#624149','M-163 -206L-121 -213L-80 -192L-121 -195L-161 -173L-150 -188L-188 -166Z')
  fill(c,'#704444','M8 -184L65 -201Q85 -197 95 -176L76 -183L86 -174L58 -183L28 -163L43 -181Z')
  line(c,'#ffc073',2.1,'M-220 -169Q-191 -218 -154 -214L-126 -220Q-31 -175 43 -202L69 -208Q96 -200 103 -184')
  for (let i=0;i<11;i++) {
    const x = -111+i*11
    const y = -182+sin(i*.31)*14
    line(c,'#171d2887',3,`M${x} ${y}q-18 24 -3 53`)
    line(c,'#ba775667',1,`M${x+4} ${y}q-17 18 -6 42`)
  }
  line(c,'#181c29',5,'M58 -179Q37 -137 72 -115')
  for(let j=0;j<6;j++) line(c,'#945944',1,`M${-181+5*j} -158q2 22 24 36`)
  c.translate(-201,-166+nod*13)
  const tilt = .09+.07*cos(t*2.3)-.19*nod
  c.rotate(tilt)
  for (const dir of [-1,1]) {
    c.save()
    c.scale(dir*(dir<0?.71:1.12),1)
    c.translate(dir<0?11:0,0)
    const curve = 'M21 -13Q17 -44 43 -43Q86 -39 98 -98Q121 -42 60 -19Q35 -8 21 -13'
    fill(c,wash(c,-88,-11,'#22232e','#835447','#e2a564','#543832'),curve)
    line(c,'#ffda8a',2,'M24 -31Q27 -44 43 -43Q86 -39 98 -98')
    c.save()
    c.clip(new Path2D(curve))
    for(let i=0;i<14;i++) line(c,'#492e2dbb',1.3,`M${27+i*4} -55l${6+i*.75} 40`)
    c.restore()
    c.rotate(.05*sin(6*t+dir))
    fill(c,ink,'M24 -14Q51 -20 89 -7Q62 22 32 1Z')
    fill(c,'#814740','M35 -10Q60 -16 80 -7L47 -5L54 -2Z')
    line(c,amber,1,'M33 -15Q58 -21 89 -7')
    c.restore()
  }
  fill(c,wash(c,-42,74,'#9a5b43','#463642','#212937'),
    'M-42 -21Q-28 -53 9 -39Q52 -34 44 3L25 35L-3 68L-42 74L-60 54L-49 22Z')
  fill(c,'#b4694c','M-47 20L-41 -25Q-23 -47 7 -39L-20 -28L0 -24L-24 -17L-16 -10L-36 -2L-41 28L-56 48Z')
  line(c,'#ffd17c',2,'M-55 41L-48 20L-42 -21Q-32 -47 8 -40')
  const blink = min(1,Math.abs(t-2.34)*8)
  for(const x of [-39,8]) {
    oval(c,'#181923',x,4,7,5*blink,-.15)
    oval(c,'#efa656',x-1,4,3,3*blink)
    oval(c,'#1e1720',x-2,4,2,3*blink)
    oval(c,'#fff3bd',x-1,3,1,blink)
    line(c,'#171e2a',2,`M${x-7} 5q6 ${-10*blink} 15 -2`)
    line(c,'#a4654a',1.5,`M${x-5} 11q8 2 13 -3`)
  }
  oval(c,'#87504a',-33,58,31,17,-.19)
  for(const x of [-53,-22]) oval(c,'#221d26',x,55,6,3,-.4)
  line(c,'#ffbf75',1.7,'M-62 57Q-54 38 -23 43M-61 70Q-39 77 -12 62')
  line(c,'#ca8952',3,'M-53 48Q-17 44 29 16L40 4')
  line(c,'#31232c',4,'M-51 57C-79 86 -25 87 -32 57')
  line(c,'#ffc566',2,'M-51 57C-79 86 -25 87 -32 57')
  c.restore()
  return [-201-45*cos(tilt)-78*sin(tilt),bob-166+13*nod-45*sin(tilt)+78*cos(tilt)]
}

function bargain(c: Brush, t: number, p: number) {
  const handoff = smooth((p-.07)/.31)
  const take = smooth((p-.4)/.35)
  const pull = smooth((p-.54)/.31)
  const walk = max(0,(p-.64)/.36)
  const zoom = 1+.86*(1-smooth((p-.13)/.63))
  c.translate(640,330)
  c.scale(zoom,zoom)
  c.translate(-640+292*(1-take),-330)
  valley(c,t,false)
  for (const x of [-60,201,642,1033]) tileHouse(c,x,371,.63,x===201)
  line(c,'#332735',4,'M0 215Q231 266 438 224Q763 282 1206 193')
  for(let i=0;i<12;i++) {
    const u = (i%6)/6
    const v = 1-u
    const x = i<6 ? 462*u*v+438*u*u : 438*v*v+1526*u*v+1206*u*u
    const y = i<6 ? 215*v*v+532*u*v+224*u*u : 224*v*v+564*u*v+193*u*u
    fill(c,i%2?'#9c4133':'#d69748',`M${x} ${y}l30 ${i%6<3?4:-4}l${-14+5*sin(t*4+i)} 31Z`)
  }
  // 集市的拴牛桩、草垛和车轮
  for (const x of [17,283,661,1182]) plank(c,x,267,166,19,PI/2)
  plank(c,-30,325,1380,24)
  for(const x of [47,1210]) {
    grass(c,t,x-120,452,240,104,198,false)
    c.save()
    c.translate(x,409)
    for(let i=0;i<14;i++) {
      c.rotate(PI/7)
      line(c,'#533335',5,'M0 0V-85')
      line(c,'#4f3030',9,'M0 -87L38 -78')
      line(c,'#dd8a49',2,'M0 -92L40 -83')
    }
    oval(c,'#3b2a31',0,0,14,14)
    c.restore()
  }
  const oxX = 970-98*walk
  const farmerX = 475-104*walk
  const reach = 56+34*handoff-50*take
  const leadX = farmerX-44-32*pull
  const leadY = 349-41*pull+6*sin(t*PI/beat)
  oval(c,'#44283287',oxX-62,553,336,17)
  oval(c,'#44283287',312,562,260,13)
  c.save()
  c.translate(oxX,553)
  c.scale(1.4,1.4)
  const nose = marketOx(c,t,walk,.79*sin(p*PI))
  c.restore()
  person(c,'村民',199,552,1.38,t,{
    right:true,lean:.1+.17*handoff-.19*take,nod:.29,
    arm:[-99+45*take,-175+42*take],farArm:[-62,-131],
  })
  person(c,'白发',farmerX,565,1.45,t,{
    walk,stride:104/1.45,lean:.23+.1*handoff-.14*take,nod:.15-.14*take,
    farArm:[-reach,-175+53*take],arm:[(leadX-farmerX)/1.45,(leadY-565)/1.45],
  })
  // 把叠好的零钞递进卖牛人的掌心
  c.save()
  c.translate(390-47*handoff-62*take,310+57*take)
  c.rotate(-.21+.32*take)
  for(let i=0;i<5;i++) {
    c.rotate(.09)
    c.translate(-2,-1.5)
    fill(c,i%2?'#d0a471':'#e8ca89','M-23 -10H25V11H-23Z')
    line(c,'#725f44',1,'M-20 -8H22V8H-20Z')
    oval(c,'#97835e',1,0,6,7)
    line(c,'#96794b',2,'M-16 -4v8M18 -4v8')
  }
  oval(c,'#bb7048',-9,5,11,5,-.4)
  line(c,'#f4a55e',1.4,'M-17 5l10 -5')
  c.restore()
  if(p<.63) {
    c.save()
    c.translate(leadX,leadY)
    c.globalAlpha = 1-smooth((p-.43)/.2)
    fill(c,'#623732','M-14 -4L-19 -15H19L13 0Q44 44 3 46Q-38 44 -14 -4')
    line(c,'#f4b553',3,'M-14 -3L13 0M-17 -14H18')
    c.restore()
  }
  const rope = `M${oxX+nose[0]*1.4} ${553+nose[1]*1.4}Q${leadX+96} ${521-57*pull} ${leadX} ${leadY}q-31 83 6 76q29 -11 -6 -76`
  line(c,'#382530',5,rope)
  line(c,'#e7a054',2.4,rope)
  glow(c,488,198,306,'#ffb75225')
  dust(c,t)
}

export function autumn(c: Brush, shot: number, t: number, p: number) {
  c.save()
  // 屋内缓慢靠近，坟前逐渐退远，田间和牛市单独调度镜头
  if (shot<=41) {
    const travel = shot===41 ? 1-p : p
    const zoom = 1+(shot===41 ? .29 : .103)*travel
    c.translate(640,340)
    c.scale(zoom,zoom)
    c.translate(-640,-340)
  }
  switch(shot) {
    case 37: shelter(c,t,p); break
    case 38: fever(c,t,p); break
    case 39: boil(c,t,p); break
    case 40: supper(c,t,p); break
    case 41: farewell(c,t,p); break
    case 42: allotment(c,t,p); break
    case 43: bargain(c,t,p); break
  }
  c.restore()
}
