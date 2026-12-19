function drawShot(ctx,t) {
  const {sin,cos,exp,PI}=Math
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pulse=(a,w)=>exp(-(((t-a)/w)**2))
  const {grad,path,ink,line,box,oval,tooth}=paulBrushes()
  const still=sheet.paulAtBed ||= {}
  function layer(key,x,y,w,h,scale,paint) {
    still[key] ||= sheet(Math.ceil(w*scale),Math.ceil(h*scale),c=>{
      c.scale(scale,scale)
      c.translate(-x,-y)
      c.lineJoin=c.lineCap='round'
      paint(c)
    })
    ctx.drawImage(still[key],x,y,w,h)
  }

  const startle=pulse(.76,.097)
  const tremor=(sin(63*t)+.46*sin(89*t))*(.55+2.7*startle)*(1-ease(.8,1.28))
  const flinch=pulse(.39,.055)+.85*pulse(.72,.06)
  const bend=ease(.94,2.55)
  const resolve=ease(3.04,4.72)
  const breath=3*sin(5*t)*(1-ease(.26,.73))-6*ease(1.52,2.92)
    +17*ease(3.04,4.43)-8*ease(4.46,5.42)
  const clench=ease(3.48,4.54)
  const impact=pulse(3.065,.057)
  const light=.08+.8*resolve+.025*sin(8*t)

  // 先锁住眼睛，手腕移出脸侧后才开始后拉，下落的最后半拍保持床面在画内。
  const pull=ease(.78,1.98)
  const pan=ease(1.08,2.91)
  const settle=ease(3.04,5.32)
  const zoom=2.23+.065*ease(0,.76)-1.20*pull-.095*settle
  ctx.save()
  ctx.translate(640,360)
  ctx.scale(-1,1)
  ctx.scale(zoom,zoom)
  ctx.translate(-731+82*pull+9*settle,-227-155*pan+22*settle-1.7*impact)
  layer('room',-8,-12,1310,775,1,c=>{
    const rand=seedRandom(110)
    box(c,-8,-12,1310,775,grad(c,555,0,1170,582,'#312b2a','#122333','#06101f'))
    aura(c,1139,92,417,390,'#6b8da6',.48)
    for(let i=0;i<2000;i++){
      const x=390+rand()*900,y=rand()*460
      line(c,x,y,x+rand()*4,y+rand()**3*66,i%3?'#0a102222':'#c8b69418',rand()*4)
    }
    // 铁床的铜包头、靠墙的旧枕头。
    const brass=grad(c,0,92,0,117,'#101725','#ac8a60','#403636','#131827','#090f1b')
    path(c,'M607 460V212Q606 117 719 110L1298 87V110L709 132Q632 137 630 218V460Z',brass,'#050914',2)
    ink(c,'M612 287V205Q614 125 711 118L1289 94','#dcc19473',2)
    for(let x=683;x<1300;x+=99){
      box(c,x,129-(x-683)*.04,13,276,grad(c,x,0,x+13,0,'#182330','#726252','#1d2832','#09111c'))
    }
    box(c,604,104,31,345,grad(c,604,0,635,0,'#493529','#c59a61','#474039','#17202a','#566270'))
    oval(c,619,89,25,29,grad(c,595,72,641,97,'#ffe5a4','#855233','#27232b','#535151'))
    aura(c,609,75,9,10,'#fff8bf',.9)
    for(const y of [111,118,147,307])oval(c,619,y,20,6,grad(c,600,y,637,y,'#403235','#e3b26b','#23242c'))
    const pillow=path(c,'M853 333Q959 224 982 207C1043 181 1098 176 1143 151Q1177 130 1248 147L1298 131V608H860Z',
      grad(c,1027,179,1164,505,'#91a0a3','#4c6376','#23374c','#0e192a'))
    ink(c,'M952 252C1005 188 1094 196 1149 158Q1180 140 1246 154L1299 139','#dde7da62',2)
    path(c,'M1120 334Q1141 215 1178 176Q1144 245 1164 296L1265 220Q1186 310 1160 338Z','#14263f65')
    ink(c,'M1147 265L1172 192M1184 305Q1232 263 1257 234M1030 232L1078 218','#c1d4cf42',4)
    tooth(c,pillow,905,150,400,399,4250,11,'#d3dce530','#06172a33',-.72)

    // 布罩内的灯泡、下沿的绞线和车制灯座。
    aura(c,499,174,337,338,'#cc6c25',.7)
    aura(c,501,187,196,210,'#ffc259',.62)
    box(c,359,452,275,36,grad(c,0,451,0,483,'#ab7045','#472b24','#110f1a'))
    const bronze=grad(c,469,0,538,0,'#201921','#67432c','#ffc371','#825331','#261b20','#805632')
    path(c,'M440 447Q445 434 470 430Q505 418 494 387Q476 374 490 356Q501 342 496 218H511Q506 341 518 356Q531 373 512 387Q501 415 542 430Q562 434 566 447Z',bronze)
    for(const y of [259,265,350,384,392,420,427,445]){
      oval(c,504,y,y===445?65:y>419?32:14,4,bronze)
      line(c,495,y-2,506,y-3,'#ffe099',1.5)
    }
    oval(c,504,85,11,16,bronze)
    const shade=path(c,'M445 95Q503 80 558 95Q572 161 600 222Q522 249 404 224Q433 162 445 95Z',
      grad(c,410,150,598,175,'#8b4424','#ffc36a','#ffdd90','#f2a04d','#904225'),'#522f23',2)
    for(let i=-17;i<=17;i++){
      line(c,504+i*3.28,89+6*(i/17)**2,504+i*5.5,234-11*(i/17)**2,i%4?'#84462244':'#ffed9b9e',1.4)
    }
    tooth(c,shade,400,85,208,158,1900,43,'#ffe59992','#732e163d',.16)
    oval(c,502,224,98,12,'#a6572d')
    oval(c,502,223,94,9,'#ffdc8e')
    ink(c,'M410 224Q496 242 596 222M444 96Q504 84 558 96','#ffce79',2)
    aura(c,502,220,103,57,'#fff6be',.86)
    line(c,558,229,558,316,'#c29458',1.4)
    oval(c,558,319,4,8,bronze)
    aura(c,502,263,145,189,'#ffb338',.19)
    // 左侧厚窗帘，斜向经线让题字随布面转折。
    const cloth=path(c,'M-8 -12H437Q403 258 422 432Q428 594 473 763H-8Z',
      grad(c,2,235,427,214,'#08101d','#293744','#111e2c','#263746','#111f2e','#192636','#080f1e','#3d3935'))
    c.save()
    c.clip(cloth)
    for(let i=0;i<290;i++){
      const x=rand()*444
      ink(c,`M${x+18} -18Q${x-35} 349 ${x+24} 772`,i%3?'#a89a7420':'#02081750',.4+rand()**3*3)
    }
    aura(c,224,337,340,324,'#061526',.83)
    aura(c,429,255,98,384,'#d99550',.29)
    c.restore()
    tooth(c,cloth,0,0,462,741,12200,742,'#dabd8531','#060c1e6a',-.26)
    ink(c,'M434 -12Q401 247 419 432Q429 629 470 757M425 -12Q388 243 410 440Q417 627 458 752','#d2985673',2)
    ink(c,'M434 35Q411 206 418 344','#ffcb7a93',1.6)
  })
  aura(ctx,503,232,233,279,'#ffc25e',.05+light*.12)

  // 病号衫。肩膀、领口和胸前的棉被共用呼吸位移。
  ctx.save()
  ctx.translate(0,-breath*.64)
  layer('shirt',472,223,820,506,1.35,c=>{
    const linen=path(c,'M487 622Q547 465 612 403Q644 360 714 344L791 313L917 252Q957 245 984 290C1043 320 1113 315 1155 379Q1205 449 1249 649L1042 717H496Z',
      grad(c,636,332,1099,547,'#edc286','#a27e5b','#5b5550','#38414d','#182536','#0b192c'))
    aura(c,735,404,161,99,'#fce1a8',.38,-.7)
    path(c,'M608 419L692 376L652 419L732 412L606 472L650 405Z M964 327Q1063 354 1083 440L1111 369L1095 482L1165 429Q1081 542 1060 533Z','#121c3069')
    ink(c,'M624 398Q641 373 703 351M696 413L629 454M1053 327Q1111 340 1127 372M1088 441L1105 398','#e6c48d77',2.7)
    path(c,'M756 349Q795 377 835 415L788 533L758 465Z','#30252a')
    path(c,'M784 285L970 242L948 312Q904 387 802 434L767 376Z',grad(c,768,345,939,394,'#ab6140','#704031','#40262a','#182033'))
    path(c,'M790 351Q882 362 938 282L884 317L791 305Z','#291c238a')
    ink(c,'M809 389Q852 374 896 336M787 374L798 405','#da94605a',3)
    path(c,'M758 316Q692 341 679 381L703 374L756 469L776 390Z',grad(c,693,347,774,408,'#f7d69b','#ab8358','#665046','#332e33'))
    path(c,'M948 252Q947 332 800 425L776 531L820 487L832 418L918 444L969 311L987 295Z',grad(c,877,327,965,418,'#dfb87e','#8e7963','#43434a','#1a2635'),'#342e32',1.8)
    ink(c,'M684 374L708 368L754 452M809 419Q928 347 949 271M833 414L913 438L950 347','#ffe0a2a6',2.1)
    oval(c,804,465,8,9,'#382c29')
    oval(c,803,463,6,7,'#bf9b70')
    line(c,801,460,805,465,'#544233',2)
    tooth(c,linen,488,290,735,329,11500,126,'#ffdfa033','#090f2240',-.53)
  })
  ctx.restore()

  const hx=847+1.1*tremor-12*bend+15*resolve
  const hy=212+2*flinch+22*bend-29*resolve-breath*.26
  const angle=-.083-.135*bend+.24*resolve+.005*tremor
  const shut=1-.035*flinch
  const jaw=.46+.35*pulse(.79,.24)+.17*flinch+.23*bend-.39*resolve
  aura(ctx,hx+46,hy+71,217,203,'#060e1d',.77)
  paul(ctx,hx,hy,1.39,angle,shut,-jaw,0,true)
  ctx.save()
  ctx.translate(hx,hy)
  ctx.rotate(angle)
  ctx.scale(1.39*.93,1.39)
  const strain=1-.59*resolve
  const twitch=flinch*2+tremor*.36
  // 眉心绷紧，眼轮匝肌轻跳，咬肌沿颧弓鼓起。
  ctx.globalAlpha*=strain
  path(ctx,`M-29 -8Q-16 ${-18+twitch} 4 -19Q-17 -11 -25 -6Z M-46 -9L-48 -6Q-57 -13 -72 -17Q-59 -17 -46 -9`,'#391e1b')
  ink(ctx,'M-34 -5Q-32 -9 -35 -18M-42 -14L-41 -7M-29 -10L-27 -15','#85422dc2',1.1)
  ink(ctx,'M-38 -16L-37 -7M-45 -13L-44 -9','#ffe4a6a6',1)
  ink(ctx,`M16 6L28 ${6+twitch}M17 7Q20 ${9+twitch} 23 11M-18 14Q-1 ${23-twitch} 11 11`,'#642f2799',1.1)
  aura(ctx,23+twitch,55,15+jaw*5,24,'#ebad78',.22+jaw*.21,.55)
  ink(ctx,`M9 80Q${29+twitch} 63 30 45M-13 66Q${-5+twitch} 67 -5 74`,'#512e29a1',1.15)
  ctx.restore()
  aura(ctx,hx+125+64*resolve,hy+19,253,258,'#061932',.77-.34*resolve,-.19)
  aura(ctx,hx-72,hy+30,108,156,'#ffc87e',.038+light*.11)

  ctx.save()
  ctx.translate(0,-breath)
  layer('quilt',371,420,929,358,1.2,c=>{
    const blanket=path(c,'M371 563C449 534 459 506 553 518Q671 536 751 483Q781 456 825 475L919 450Q960 434 1050 484Q1171 520 1298 509V778H371Z',
      grad(c,711,476,760,750,'#f6dba9','#b3a793','#d9cbb1','#85909a','#415166','#14233a'))
    c.save()
    c.clip(blanket)
    aura(c,1155,541,451,290,'#132338',.93)
    aura(c,505,600,237,156,'#ffce82',.43)
    // 每道褶子用背光面、迎光面和一根擦亮的布棱组成。
    for(const [x,y,a,length,height] of [
      [405,556,-.19,188,24],[625,542,-.34,204,43],[757,482,.26,219,29],
      [600,580,-.18,341,49],[891,546,-.25,198,27],[1014,505,.52,267,66],
      [381,647,-.31,234,53],[611,655,-.08,313,48],[733,624,.44,357,51],
      [780,641,-.46,284,29],[444,741,-.26,379,53],[864,730,-.29,405,88],
      [1113,693,-.58,181,51],[1052,628,.21,261,28]
    ]){
      c.save()
      c.translate(x,y)
      c.rotate(a)
      c.scale(length/200,height/40)
      path(c,'M0 0Q52 -5 77 -20Q101 -34 200 0Q132 -13 112 0Q77 26 0 0',
        grad(c,88,-26,88,16,'#fff1ccbc','#f0e1c260','#3344608e','#0f213b00'))
      ink(c,'M20 -3Q58 -6 81 -21Q102 -31 152 -14','#fff1ca92',1.3)
      ink(c,'M42 1Q90 0 99 -10','#26304461',1.5)
      c.restore()
    }
    c.restore()
    tooth(c,blanket,375,447,920,330,18200,87,'#fff2da69','#1c273341',.28)
    ink(c,'M382 560Q486 505 554 519M683 514Q715 506 761 477Q788 465 818 474','#ffedc6b0',2.5)
  })

  // 左袖压在胸前。指尖向掌心卷起，拇指最后扣住食指。
  ctx.save()
  ctx.translate(974-18*clench,526-11*clench)
  ctx.rotate(-.16+.085*clench)
  aura(ctx,43,49,209,62,'#061221',.92,.1)
  aura(ctx,-39,40,103,31,'#271e24',.83)
  path(ctx,'M32 -32Q85 -33 153 -56L167 48Q90 54 34 36Z',
    grad(ctx,59,-38,55,44,'#eac18f','#b97752','#80442e','#32232a'))
  path(ctx,'M82 -46Q152 -46 181 -63C224 -75 271 -5 298 24L318 160L113 108Q89 79 74 43Q92 3 82 -46Z',
    grad(ctx,132,-57,118,106,'#938370','#4c5156','#273244','#101b2c','#071324'),'#122032',2)
  ink(ctx,'M87 -41Q103 -8 83 44M108 -39Q122 5 103 56M139 -36L204 -26L152 -13L235 13M110 52L175 36','#dfc59c63',2.5)
  path(ctx,'M117 32L209 14L176 32L255 58Q194 27 117 32M130 -27L185 -30L146 -22Z','#0a1527a8')
  oval(ctx,99,23,6,7,'#b29b7d')
  ink(ctx,'M97 22L101 24','#3c3540',2)
  const knuckles=grad(ctx,-49,-58,22,42,'#ffe3af','#dc9969','#a05c42','#623836','#261f2a')
  path(ctx,'M67 -27Q42 -39 14 -47Q-33 -64 -66 -32Q-84 -6 -61 31Q-40 51 17 46L59 32Z',knuckles)
  for(let i=3;i>=0;i--){
    ctx.save()
    ctx.translate(-52+Math.abs(1-i)*5+clench*4,-34+21*i)
    ctx.rotate((.08-i*.12)*(1-clench)-.14*clench)
    const reach=(75-6*i)*(1-clench)+16
    path(ctx,`M21 -9Q-2 -16 -13 -10L${-reach} -6Q${-reach-19} 2 ${-reach} 13L-8 13Q9 12 28 11Z`,
      grad(ctx,-21,-12,-17,14,'#ffdfa3','#ce8b60','#ac6144','#623632','#37242a'),'#562d284f')
    aura(ctx,-7,-4,18,10,'#ffe5af',.66)
    ink(ctx,`M${-reach+11} -4l-2 8M-15 -8Q-11 -6 -12 -1M-7 6L-5 10`,'#743a2f9a',1.1)
    ink(ctx,'M-11 -8L-5 -10L4 -8','#fff1c0c2',1.25)
    ctx.restore()
  }
  for(let i=0;i<3;i++){
    aura(ctx,9,-31+i*20,49,6,'#ffe0ab',.46,.28-i*.16)
    line(ctx,-26,-24+i*20,37,-9+i*9,'#602e264d',1.4)
  }
  ctx.save()
  ctx.translate(-18,-36)
  ctx.rotate(-.13-.87*clench)
  path(ctx,'M32 5Q13 -18 -10 -16L-51 -10Q-67 -6 -62 6Q-56 15 -41 12L-15 9Q2 26 23 23Z',
    grad(ctx,-20,-17,-24,20,'#ffe3aa','#de9564','#b36947','#68342c'))
  path(ctx,'M-59 -3Q-55 -8 -43 -7L-42 3Q-55 9 -59 -3','#f3bd92')
  ink(ctx,'M-30 -10L-28 -4M-25 -9L-24 -5M-38 11L-16 9','#753625ad',1)
  ctx.restore()
  aura(ctx,10,5,246,143,'#0b2037',.68-.54*light)
  aura(ctx,-39,-26,138,89,'#ffc469',.23*light)
  ctx.restore()
  ctx.restore()

  // 枪口一直以太阳穴为锚点，离开后沿弧线下沉，在床单上侧倒。
  const away=ease(.85,1.64)
  const lower=ease(1.18,2.84)
  const fall=Math.min(1,Math.max(0,(t-2.28)/.76))**2
  const roll=ease(2.26,3.09)
  const lift=pulse(3.16,.06)
  const rest=ease(3.04,3.38)
  const templeX=hx-106*cos(angle)+24*sin(angle)+tremor*1.3
  const muzzleX=templeX*(1-roll)+724*roll-71*away+88*lower+16*roll
  const templeY=hy-106*sin(angle)-24*cos(angle)+tremor
  const muzzleY=templeY*(1-roll)+229*roll+29*away+172*lower+162*fall+8*impact-6*lift-breath*roll
  const tilt=-.115+.013*tremor+.54*lower-.16*roll+.03*impact
  const depth=1-.39*roll
  const wristX=muzzleX-230*cos(tilt)-99*depth*sin(tilt)
  const wristY=muzzleY-230*sin(tilt)+99*depth*cos(tilt)
  const elbowX=568-59*lower
  const elbowY=578+24*lower+58*roll-breath
  // 远肩通向肘部，袖管以腕关节为支点缩短。
  path(ctx,`M682 373Q569 389 ${elbowX-52} ${elbowY-80}Q${elbowX-113} ${elbowY+38} ${elbowX-4} ${elbowY+58}Q589 641 649 486L695 426Z`,
    grad(ctx,499,431,609,581,'#ebc88c','#94806a','#564b49','#1a2433'))
  ink(ctx,`M611 416Q573 435 ${elbowX-41} ${elbowY-89}L${elbowX+17} ${elbowY-117}M557 535L609 478`,'#f4d8a86b',3)
  ctx.save()
  ctx.translate(wristX,wristY)
  const length=Math.hypot(elbowX-wristX,elbowY-wristY)
  ctx.rotate(Math.atan2(wristX-elbowX,elbowY-wristY))
  path(ctx,'M-36 -31Q-36 19 -47 102L46 101Q39 49 31 -16Z',
    grad(ctx,-41,7,44,-4,'#874730','#d68e5c','#b9714e','#643631','#412631'))
  ink(ctx,'M-24 7L-28 69M-8 24Q-14 53 -7 76M16 38L15 62','#ffcb904f',2)
  path(ctx,`M-48 41Q-3 53 45 29L57 ${length*.69}Q90 ${length+49} 15 ${length+54}Q-61 ${length+77} -66 ${length-11}Z`,
    grad(ctx,-63,40,61,46,'#5a4940','#d0b081','#92806d','#575259','#182438'))
  path(ctx,'M-54 39Q-10 51 46 26L52 72L-54 83Z',grad(ctx,-54,55,54,48,'#77604c','#d9ba90','#8b7964','#384151'))
  ink(ctx,'M-49 42Q-3 55 43 30M-47 76L47 67M-32 88L14 94L-21 103','#ffe4af94',2.2)
  ctx.restore()
  aura(ctx,632,633-breath,216,48,'#0e192c',.86*roll,-.06)
  aura(ctx,753,600-breath,88,17,'#171921',.87*fall,.18)
  ctx.save()
  ctx.translate(muzzleX,muzzleY)
  ctx.rotate(tilt)
  ctx.scale(1,depth)
  layer('palm',-304,-34,209,202,2,c=>{
    const palm=path(c,'M-252 140Q-251 105 -266 72Q-283 41 -257 13Q-247 5 -229 -3Q-210 -22 -185 4L-144 19L-162 118Q-184 147 -215 149Z',
      grad(c,-267,41,-184,122,'#ffdfa0','#d7905d','#a85d41','#673330','#361f28'))
    aura(c,-249,52,18,36,'#ffd9a1',.59,-.32)
    ink(c,'M-256 26Q-260 43 -247 58M-242 70Q-251 92 -232 121M-242 108L-233 117','#84412dc2',1.3)
    tooth(c,palm,-267,5,103,144,1300,35,'#ffd28b42','#50252340',-.49)
  })

  // 枪身的烤蓝、擦伤和木握片。手一松，金属在棉布上多滑出一点。
  ctx.save()
  ctx.translate(12*rest,6*rest)
  ctx.scale(-.74,.84)
  ctx.translate(204,55)
  oldSteel(ctx)
  ctx.restore()

  // 食指在第一处停顿后伸直。其余三指承住重量，触床才松。
  function finger(x,y,size,angle,length){
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(angle)
    ctx.scale(size,size)
    path(ctx,`M-9 4Q-6 -11 8 -13L${length*.54} -13L${length} -9Q${length+14} -8 ${length+12} 4Q${length+11} 12 ${length-2} 13L37 14Q-3 21 -9 4Z`,
      grad(ctx,0,-14,0,17,'#ffdb99','#e6a56e','#ba704f','#8d4636','#562c2b'),'#4b2725',1.15)
    aura(ctx,8,-5,17,10,'#ffe7b3',.8)
    ink(ctx,'M26 -11Q23 -6 27 1M29 -10L29 -5M19 11L27 8M46 -8L45 -3','#8e463294',1.1)
    ink(ctx,'M0 -10Q5 -13 13 -11M35 -11L43 -10','#fff2bcbe',1.4)
    ctx.translate(length,0)
    path(ctx,'M-8 -7Q-4 -9 6 -6Q11 -3 8 3L-7 5Q-12 1 -8 -7Z',grad(ctx,0,-7,0,6,'#f7d6a2','#db916e','#b97457'),'#9d553c',.7)
    ink(ctx,'M-5 -6L4 -5','#ffe5b6',1.1)
    ctx.restore()
  }
  for(let i=2;i>=0;i--){
    finger(-212-i*7,49+26*i,.99-i*.065,.09+.061*i+rest*(.15+i*.08),56-2*i+8*rest)
  }
  const straighten=ease(.76,1.42)
  finger(-211,23+1.2*tremor,1,.27-.37*straighten+.12*rest,74+27*straighten)
  ctx.restore()

  if(t>2.8){
    ctx.save()
    ctx.translate(0,-breath+6*impact)
    ctx.globalAlpha*=ease(2.8,3.035)
    path(ctx,'M443 655Q519 630 574 647L658 625Q702 627 759 647L663 642L561 677Z',
      grad(ctx,0,630,0,670,'#ffedbf','#ad9f8b','#42516800'))
    ink(ctx,'M483 645L569 650Q645 617 697 634M739 612L797 606','#fff1c897',2)
    ctx.restore()
  }
  if(t>=3.04 && t<4.25){
    const age=t-3.04
    const rand=seedRandom(491)
    ctx.save()
    ctx.globalAlpha*=.73*(1-ease(3.15,4.25))
    for(let i=0;i<31;i++){
      const x=565+201*rand()+(rand()-.35)*87*age
      const y=610-(42+rand()*155)*age+87*age*age
      oval(ctx,x,y,.4+rand()*1.15,.5+rand()*.71,'#fff0bc')
    }
    ctx.restore()
  }

  // 顺着蓝帘的折面写三行，末行的金粉被经线略微压暗。
  const text=Array.from(shotLines.join(''))
  const rows=[
    {y:218,at:1.95,x:[107,150,211,278,333,374],sizes:[43,44,73,72,45,40]},
    {y:320,at:2.46,x:[111,172,226,271,314,357],sizes:[64,62,45,44,43,43]},
    {y:434,at:2.97,x:[122,218,313,376],sizes:[94,96,93,46]}
  ]
  if(t>=rows[0].at){
    ctx.save()
    ctx.translate(445,0)
    ctx.scale(-1,1)
    ctx.transform(1,-.062,-.015,1,5,13)
    let index=0
    for(const row of rows){
      row.x.forEach((x,i)=>{
        const glyph=text[index++]
        const alpha=ease(row.at+i*.085,row.at+i*.085+.225)
        if(!alpha || !glyph)return
        const y=row.y+sin(x*.037)*3+5*(1-alpha)
        const size=row.sizes[i]
        const gold=size>53
        const a=.042*cos(x*.061)
        letter(ctx,glyph,x+1,y+2,size,'#080e1d',a,alpha*.94)
        letter(ctx,glyph,x,y,size,gold?'#ffd17b':'#fff1d6',a,alpha*(.93+.064*sin(x*.059)))
      })
    }
    for(const [x,y,w,at] of [[176,261,138,2.28],[85,497,271,3.23]]){
      const k=ease(at,at+.36)
      if(k<=0)continue
      ctx.save()
      ctx.translate(x,y)
      ctx.scale(w*.01,1)
      ctx.beginPath()
      ctx.rect(-1,-20,k*103,40)
      ctx.clip()
      path(ctx,'M0 2Q41 -12 100 -1Q45 -8 0 2M21 3Q44 -4 68 -1Q41 -2 21 3','#f8c476')
      ctx.restore()
    }
    ctx.restore()
  }
  ctx.restore()
}
