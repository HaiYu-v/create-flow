function drawShot(ctx,t) {
  const {grad,path,ink,line,box,oval,tooth,place}=paulBrushes()
  const {sin,cos}=Math
  const time=Math.min(t,4.56)
  const ease=(a,b)=>smooth01((time-a)/(b-a))
  const pulse=(a,b)=>Math.exp(-(((time-a)/b)**2))
  const lift=ease(.76,2.42), rise=ease(1.04,2.64)
  const aim=ease(2.28,3.84), macro=ease(3.8,4.56)
  const grasp=ease(.03,.76), still=1-ease(4.27,4.56)
  const breath=sin(time*5.1-.6)*5+3*pulse(2.28,.16)-5*pulse(3.04,.22)
  const blue='#abcada', brass='#f6c47f', black='#060c17'

  // 月光穿过双层窗，勾出铸铁床架。窗外屋顶积雪，远处只有几格灯。
  sheet.nightRoom ||= sheet(1550,970,c=>{
    c.translate(80,120)
    const rand=seedRandom(1010)
    box(c,-80,-120,1550,970,grad(c,310,125,1210,500,'#08111f','#223647','#172a40','#080f1d'))
    box(c,919,-120,560,480,grad(c,970,-100,990,325,'#16283e','#4d6e84','#c4d2cf'))
    for(let i=0;i<12;i++){
      const x=900+i*54, y=90+rand()*84
      box(c,x,y,57,166,'#354b60')
      box(c,x+9,y-23,7,25,'#253d51')
      path(c,`M${x-3} ${y+2}l10 -12 40 -2 12 12Z`,'#a4bacc')
      for(let j=0;j<6;j++) box(c,x+6+j%3*15,y+11+Math.floor(j/3)*22,6,11,rand()<.14?'#efc485':'#203249')
    }
    for(let i=0;i<540;i++){
      const x=928+rand()*510,y=rand()*330-90
      line(c,x,y,x-1.8,y+2.7,'#e4f4fa66',rand()*1.6)
    }
    for(const x of [918,1156,1180,1372]){
      box(c,x,-120,22,435,grad(c,x,0,x+22,0,'#8099a5','#243442','#111c2b','#344953'))
    }
    box(c,915,52,558,21,'#1a2b3b')
    box(c,915,51,558,2,'#91a7b1')
    aura(c,1156,102,361,277,'#99cfeb',.34)
    // 厚绒帘子的暗褶，灯下露出经纬。
    for(let i=0;i<9;i++){
      const x=i*78-72
      path(c,`M${x} -120q52 235 -26 671h120q58 -339 1 -671Z`,
        grad(c,x,4,x+74,12,'#050c17','#172637','#1f3040','#0c1625','#050b18'))
      for(let j=0;j<65;j++){
        const u=x+rand()*97
        ink(c,`M${u} -120q52 235 -26 671`,j%3?'#060b171c':'#aabdca0e',rand()*2)
      }
    }
    for(let x=575;x<1450;x+=91){
      box(c,x,107,13,489,grad(c,x,0,x+13,0,'#b18150','#2b3135','#070d16','#243b50','#a6c0ce'))
      ink(c,`M${x+6} 222q38 -19 45 -91q12 65 46 91`,'#0b1420',7)
      ink(c,`M${x+8} 220q38 -19 45 -92`,'#728999',1.3)
    }
    const rail='M519 630V175Q519 106 586 98L1409 15'
    ink(c,rail,'#050a13',25)
    ink(c,rail,'#344354',15)
    ink(c,'M511 383V167Q512 98 587 90L1409 7','#abb9bf',2.7)
    ink(c,rail,'#090e18',9)
    for(const [y,r] of [[127,20],[106,11],[79,28],[49,8]]){
      oval(c,519,y,r,r*.96,grad(c,495,y-12,542,y+7,brass,'#68564a','#111722','#0a1220','#99aec2'))
      aura(c,531,y-r*.53,10,6,'#cedfe8',.68)
    }
    const pillow=path(c,'M602 478Q563 378 590 240Q604 168 587 126Q582 101 612 118L685 131Q733 131 802 118Q1057 65 1197 119L1282 93Q1253 151 1267 194Q1306 285 1245 492L608 578Z',
      grad(c,646,119,818,482,'#e8d4b2','#b7b7af','#73899a','#374f65','#0d1a2c'))
    c.save()
    c.clip(pillow)
    aura(c,1070,147,194,245,'#d8e5e2',.92)
    aura(c,846,272,254,251,'#071327',1)
    aura(c,863,286,196,206,'#00081a',1)
    for(const [x,y,a,len] of [[592,118,.62,124],[619,136,1.11,99],[585,245,.37,110],[583,304,-.11,132],[662,129,1.04,74],[1120,93,2.41,174],[1272,105,2.56,195],[1273,129,2.11,154],[1278,251,3.04,164],[1247,354,3.45,233],[612,420,-.63,146]]){
      place(c,x,y,a,len/100,()=>{
        path(c,'M0 -8Q44 3 100 1Q42 3 0 19Z',grad(c,0,-8,0,16,'#eff8ec00','#223a527e','#dce5df00'))
        ink(c,'M0 -5Q45 2 89 1','#fffae76b',2.6)
      })
    }
    ink(c,'M619 516Q569 340 604 223Q615 151 597 123Q641 156 779 131Q1066 79 1191 128L1267 107','#f1eee099',2)
    c.restore()
    tooth(c,pillow,579,90,700,376,13500,8,'#fbf9da24','#10223521',-.44)
    aura(c,263,374,465,463,'#090e18',.68)
  })

  // 铜座小灯、抽屉夹层与压在暗格边沿的一封旧信。
  sheet.nightStand ||= sheet(840,690,c=>{
    c.translate(80,-141)
    const rand=seedRandom(81)
    aura(c,134,318,350,269,'#bf6a27',.45)
    path(c,'M-90 393L392 385 510 431 -90 459Z',grad(c,0,387,0,452,'#372321','#a96c40','#573220','#24171b'))
    for(let j=0;j<230;j++){
      const x=rand()*460-50,y=392+rand()*57
      line(c,x,y,x+rand()*83,y-2,'#ffd99b23',rand()*1.2)
    }
    oval(c,134,411,101,13,'#130f13b0')
    const bronze=grad(c,82,0,183,0,'#25161a','#855133','#ffd584','#5b361e','#1c1520','#be8343')
    path(c,'M70 407Q72 398 104 392Q129 385 126 349L125 301H144L142 351Q138 389 166 391Q197 397 199 408Q128 421 70 407Z',bronze,'#241920',2)
    for(const [y,w] of [[402,60],[394,35],[376,15],[366,12],[339,14],[329,10]]){
      oval(c,134,y,w,w*.13+2,bronze)
      ink(c,`M${134-w} ${y}q${w} 7 ${2*w} 0`,'#fec86b88',1.3)
    }
    aura(c,135,312,159,128,'#ffa735',.56)
    const shade=path(c,'M26 305L73 198Q132 184 191 197L239 304Q153 330 26 305Z',
      grad(c,27,201,220,308,'#49251e','#954322','#d78837','#f4b356','#703421'),'#2c1920',2)
    c.save()
    c.clip(shade)
    for(let i=0;i<=34;i++){
      line(c,74+i*3.5,186,25+i*6.35,321,i%2?'#ffe4a03d':'#39121b50',2)
    }
    c.restore()
    oval(c,132,304,106,12,grad(c,130,292,130,316,'#86401f','#ffe198','#ffefa8'))
    ink(c,'M26 304Q124 330 239 304M73 198Q123 186 191 197','#ffce76',2)
    line(c,193,312,193,365,'#b77c3c',1.5)
    oval(c,193,366,3,5,'#f3a654')
    aura(c,134,319,98,62,'#ffcb63',.81)
    box(c,-80,452,591,360,'#190f15')
    path(c,'M-80 451L511 428 514 453 -80 480Z',grad(c,0,438,2,469,'#c47d4a','#43251f','#190f18'))
    ink(c,'M-60 453L510 431M-80 473L513 448','#e4a56b9e',2)
    path(c,'M-60 489L482 465 680 626 -69 669Z',grad(c,244,472,258,636,'#070911','#281a19','#603b29','#24171a'))
    path(c,'M480 464L676 584 679 625Z',grad(c,546,514,527,541,'#c48952','#4c3025','#211516'))
    ink(c,'M480 463L677 583M-60 501L478 478','#ca8f536e',2)
    path(c,'M136 500L463 484 597 592 191 623Z','#090b12','#65432c',4)
    path(c,'M-12 536L163 503 225 585 44 621Z',grad(c,33,505,101,616,'#b68b5c','#665442','#372925'))
    ink(c,'M-12 536L113 566 163 503M113 566L44 621','#362019',1.4)
    oval(c,113,565,12,8,'#65261e')
    oval(c,109,562,7,3,'#98422a')
    aura(c,296,525,267,102,'#020816',.48)
  })
  sheet.nightDrawer ||= sheet(820,292,c=>{
    c.translate(90,-555)
    c.transform(1,-.044,0,1,0,0)
    const rand=seedRandom(41)
    box(c,-90,625,770,227,grad(c,0,625,0,802,'#a16c40','#44241c','#2a181b','#100e15'))
    for(let i=0;i<1160;i++){
      const x=rand()*753-85,y=rand()*189+624
      ink(c,`M${x} ${y}q38 ${4*rand()-2} ${rand()*177} ${3*rand()-1}`,i%3?'#100a1040':'#eba86323',rand()*1.6)
    }
    for(const y of [628,641,781]){
      line(c,-80,y,677,y,'#1f1116',6)
      line(c,-80,y-2,671,y-2,'#e1a36899',1.8)
    }
    for(const x of [417,516]){
      oval(c,x,701,21,18,grad(c,x-14,680,x+12,714,brass,'#36221e','#100e14','#795033'))
      oval(c,x,700,9,9,'#16141b')
    }
    const handle='M417 701Q405 747 468 747Q530 747 516 701'
    ink(c,handle,'#130e13',15)
    ink(c,handle,grad(c,410,700,528,730,'#6a452a','#d29a54','#54331e','#1c1416','#b1824e'),10)
    ink(c,'M414 702Q412 750 481 741','#f0c383',1.8)
    box(c,-90,625,770,197,grad(c,0,0,679,0,'#0c0d1980','#0a0e1944','#030a1699'))
  })

  // 肩胸随呼吸牵动；领口和喉头各有一段迟滞。
  sheet.nightShirt ||= sheet(940,600,c=>{
    c.translate(-459,-248)
    const shirt=path(c,'M462 839Q519 683 563 548Q574 465 651 426L757 369 815 333 936 302Q1000 341 1135 356Q1243 370 1283 520L1394 837Z',
      grad(c,632,400,845,730,'#cdb89b','#758794','#34495d','#1e3045','#0c1526','#080f1c'))
    c.save()
    c.clip(shirt)
    aura(c,1140,358,224,183,'#83a8bf',.8)
    aura(c,831,479,195,173,'#081326',.84)
    path(c,'M527 605Q640 486 742 480L664 505L713 502Q620 524 527 605M613 659L793 532 683 640 847 580 703 676M997 396L865 556 1003 443 942 530 1155 383 984 467Z','#0a192b77')
    path(c,'M564 562L655 460 639 487 719 459M580 643Q661 557 739 538L642 595 755 557M992 409L1111 366 954 453Z','#f4e3c536')
    ink(c,'M581 516Q616 437 710 409M593 563Q619 539 676 514M631 609L720 546M1071 366Q1182 415 1195 522','#e8e2c757',3)
    ink(c,'M784 468Q727 602 700 804','#081221',26)
    ink(c,'M780 467Q721 602 695 804','#384757',19)
    c.setLineDash([3,4])
    ink(c,'M775 469Q717 602 690 804','#a9b3ad88',1.3)
    c.setLineDash([])
    for(const [x,y] of [[759,521],[730,615],[709,720]]){
      oval(c,x+1,y+4,9,11,'#0c1c2d')
      oval(c,x,y,8,9,grad(c,x-4,y-7,x+4,y+5,'#c2b9a1','#425467'))
      line(c,x-3,y,x+2,y+1,'#19273a',2)
    }
    c.restore()
    tooth(c,shirt,496,328,780,450,14500,213,'#f1f5ea27','#1016232d',1.4)
    path(c,'M781 277L936 269Q923 351 968 365Q908 416 778 479L745 402 779 357Z',
      grad(c,753,338,926,415,'#9d6748','#c19271','#694b42','#322c31','#101628'))
    path(c,'M768 333L848 394 928 301 922 273 785 261Z','#120e19a3')
    ink(c,'M911 323Q885 392 798 446M781 376L794 442','#e5bb8a55',3)
    path(c,'M777 349L736 368 683 484 748 447 778 478 750 398Z',
      grad(c,727,379,765,450,'#f0d3a5','#90969a','#404d59','#172438'),'#413738')
    path(c,'M929 307Q975 323 1008 368L870 491 829 450 775 487Q939 372 929 307Z',
      grad(c,937,324,876,480,'#2e435a','#89979c','#c1beb1','#5a6a73','#203448'),'#1b2a37',2)
    ink(c,'M933 314Q968 327 1001 367L870 482 832 446M735 378L693 471 747 442','#e5dabe93',2)
    c.setLineDash([3,4])
    ink(c,'M938 326L992 365 871 476 834 440M738 385L702 460 745 436','#25323d',1.5)
  })
  const head=sheet.nightPortrait ||= sheet(500,568,()=>{})
  const h=head.getContext('2d')
  h.clearRect(0,0,500,568)
  h.save()
  h.translate(221,307)
  h.scale(2,2)
  paul(h,0,0,1,0,1-.03*pulse(2.19,.09),-.68,0,true)
  h.globalCompositeOperation='source-atop'
  box(h,-110,-153,250,284,'#7da8c245')
  path(h,'M-28 -132Q-31 -60 -13 -36L-28 -9 -21 17 -40 45 -27 55 -17 83 -39 118H136V-147Z',
    grad(h,-28,0,97,-9,'#18223c88','#081327c9','#061327eb','#234059ae'))
  aura(h,8,16,42,17,'#09132a',.52,-.26)
  ink(h,'M-84 -24Q-90 -5 -77 6M-78 14Q-78 52 -59 76L-43 100','#ffda97aa',3)
  ink(h,'M-16 10Q-3 16 14 7M-70 10L-58 13','#614245',1.1)
  ink(h,'M-80 4Q-64 12 -51 1M-24 4Q-6 11 17 -2','#241c23',2.5)
  h.restore()



  // 手背的筋、指节和腕骨共享一个转轴，食指另作屈伸。
  sheet.nightPalm ||= sheet(793,696,c=>{
    c.scale(4,4)
    c.translate(4,31)
    const skin=path(c,'M33 23Q53 16 62 1Q70 -19 93 -15Q117 -12 133 10C151 26 148 51 165 62L192 75 164 135Q134 114 105 111Q78 111 58 94L22 52Z',
      grad(c,102,-17,72,114,'#dfc297','#ac8974','#806157','#4e3940','#222137'),'#1b1926',1.4)
    c.save()
    c.clip(skin)
    aura(c,122,24,43,67,'#223147',.74,-.62)
    aura(c,145,76,39,79,'#132137',.81,-.77)
    for(const [x,y] of [[84,2],[60,31],[65,58],[78,80]]){
      aura(c,x,y,18,21,'#f2cf9e',.72)
      ink(c,`M${x} ${y+5}Q110 ${y+11} 149 84`,'#341e2a4d',3)
      ink(c,`M${x} ${y+2}Q114 ${y+9} 151 83`,'#ffdfab50',2)
    }
    ink(c,'M103 21Q118 41 118 57L135 73 142 99M119 56L103 49 98 38','#2a445382',1.35)
    ink(c,'M103 22Q114 42 116 60L132 74M123 91Q133 102 149 106','#d6b88a55',1.35)
    c.restore()
    ink(c,'M73 -9Q101 -31 134 13Q145 25 151 44L167 62','#a8bfcc',1.55)
    tooth(c,skin,24,-17,169,148,3900,64,'#eae8d528','#20121f2f',.91)
    for(const [x,y,w,a] of [[43,80,.74,.08],[30,59,.88,.02],[20,35,1,-.05]]){
      place(c,x,y,a,w,()=>{
        const finger=path(c,'M60 -9Q42 -16 23 -12L5 -13Q-8 -11 -9 0Q-9 12 4 16L24 19Q44 24 59 16Q69 6 60 -9Z',
          grad(c,0,-12,3,20,'#debb8e','#b38063','#73504a','#3d2a34','#17192a'),'#311f29',1)
        aura(c,44,-4,20,14,'#f2d6a7',.79)
        path(c,'M-5 -4Q0 -10 9 -7L15 -1 11 8Q1 10 -5 4Z',grad(c,0,-7,1,8,'#d5b397','#a46b5a','#624043'))
        ink(c,'M-4 -4Q2 -10 10 -6M26 -9Q39 -12 47 -10','#ffe0a7',1.1)
        ink(c,'M20 -8Q26 0 21 9M24 -5Q29 0 25 6M41 7L48 10M38 11L44 14','#512e326e',1.2)
        tooth(c,finger,-8,-13,74,34,590,17,'#fff1bd34','#241b2233',-.21)
      })
    }
  })
  sheet.nightFinger ||= sheet(766,316,c=>{
    c.scale(5,5)
    c.translate(37,32)
    const finger=path(c,'M-26 7Q-24 -4 -14 -7L14 -12Q25 -18 38 -14L65 -16Q74 -21 84 -17Q100 -15 107 -1L98 23Q88 31 73 24L48 15Q31 13 22 15L-6 20Q-22 25 -26 14Z',
      grad(c,0,-17,4,22,'#bad2d7','#f4e7c8','#cfb295','#996958','#432f37'),'#251c28',1.15)
    c.save()
    c.clip(finger)
    aura(c,-17,7,22,17,'#bd6447',.85)
    aura(c,27,-6,14,19,'#fff4d3',.96)
    aura(c,78,-9,21,20,'#fff7dc',.85)
    aura(c,92,16,28,33,'#4e3941',.81)
    path(c,'M-23 18Q0 15 15 9L25 11Q48 3 69 13L60 8 84 14 111 2 104 32H-31Z','#48263147')
    ink(c,'M12 -8Q22 -4 17 6M17 -11Q25 -5 21 1M20 9L24 5M29 -11L35 -8M57 -11Q64 -5 60 3M65 -8L63 1M67 8L63 13M72 9L67 14','#7f4d417d',.88)
    ink(c,'M22 -10Q28 -9 26 -2M37 -9L52 -11M69 -10Q77 -16 85 -10','#fffbe2ba',1.35)
    path(c,'M-24 3Q-21 -3 -12 -4L-4 -3Q1 0 0 9L-4 13 -20 14Q-26 12 -24 3Z',
      grad(c,-13,-4,-10,14,'#fceacc','#dca894','#c28774','#895244'),'#814939',.68)
    ink(c,'M-21 3Q-19 0 -15 0L-6 -1M-22 6L-20 12','#fff8da',1.4)
    ink(c,'M-2 -2Q5 3 1 11M1 -3Q7 3 5 7M7 13L15 10','#783e366b',.86)
    c.restore()
    tooth(c,finger,-27,-18,138,46,2500,103,'#fffde232','#371c2629',-.33)
    ink(c,'M-21 -3L12 -11Q24 -18 38 -14L65 -16Q74 -21 83 -17','#e5f4ec',1.42)
  })

  const tremor=(.35+aim)*still
  const jitter=sin(time*31)+.52*sin(time*53)
  const gx=396+679*lift-20*aim+1.8*tremor*jitter
  const gy=556-119*ease(.76,2.28)-116*aim+2.6*tremor*sin(time*35)
  const angle=-.082+.152*lift+.266*aim+.012*jitter*tremor
  const reach=1-grasp
  const hx=117*reach+2*reach*jitter, hy=-76*reach+3*reach*sin(time*26)
  const wristX=gx+(153+hx)*cos(angle)-(91+hy)*sin(angle)
  const wristY=gy+(153+hx)*sin(angle)+(91+hy)*cos(angle)
  // 推镜时把跟踪点从眼睛交给食指，保持枪口的运动方向。
  const wide=1.46+.075*grasp-.52*rise+.135*aim
  const zoom=wide+3.65*macro
  const centerX=419+302*rise+32*aim
  const centerY=526-187*rise-14*aim
  const screenX=(640+(gx-centerX)*wide)*(1-macro)+878*macro
  const screenY=(360+(gy-centerY)*wide)*(1-macro)+311*macro
  ctx.save()
  ctx.lineCap=ctx.lineJoin='round'
  ctx.translate(screenX,screenY)
  ctx.scale(zoom,zoom)
  ctx.translate(-gx,-gy)
  ctx.drawImage(sheet.nightRoom,-80,-120)
  ctx.drawImage(sheet.nightShirt,459,248+breath)
  const throat=394+breath*.44-13*pulse(2.71,.17)
  place(ctx,809,throat,-.24,1,()=>{
    path(ctx,'M-15 -18L5 -4 15 -11 8 9 -2 15Z',grad(ctx,-4,-8,5,15,'#b78a69','#745247','#2b2431'))
    ink(ctx,'M-12 -15L-4 -5 3 -3','#e2bb8d91',2)
  })
  ctx.save()
  ctx.translate(832+3*aim,229+breath*.27-6*aim)
  ctx.rotate(-.089+.051*aim+.002*breath)
  ctx.scale(.717,.717)
  ctx.drawImage(head,-221,-307)
  ctx.restore()
  ctx.drawImage(sheet.nightStand,-80,141)
  aura(ctx,135,310,221,177,'#ffab44',.19+.016*sin(time*11))
  aura(ctx,386,555,250,73,'#020512',.91*(1-lift))
  ctx.save()
  ctx.translate(gx,gy)
  ctx.rotate(angle)
  ctx.save()
  ctx.translate(hx,hy)
  path(ctx,'M120 22Q99 -22 85 -35L51 -47Q28 -51 24 -38Q27 -24 43 -20L66 -9 84 21Z',
    grad(ctx,51,-48,53,-7,'#ddbd95','#906557','#402935','#131828'),black,1.5)
  ctx.restore()
  oldSteel(ctx)
  const flash=ease(.68,1.62)
  aura(ctx,-188+flash*172,-64,43,5,'#dbf9ff',.85*sin(flash*Math.PI))
  aura(ctx,-41,-45,48,12,'#a8e3ff',.47*pulse(3.04,.19))
  ctx.restore()

  // 袖口始终沿小臂方向转动，腕部埋入掌根和棉布两端。
  const elbowX=933+326*lift, elbowY=757-32*aim
  const axis=Math.atan2(elbowY-wristY,elbowX-wristX)
  const length=Math.hypot(elbowX-wristX,elbowY-wristY)
  place(ctx,wristX,wristY,axis,1,()=>{
    path(ctx,'M-34 -26Q43 -37 113 -56L137 57Q38 33 -31 31Z',
      grad(ctx,25,-36,25,41,'#92a4ae','#876859','#51383c','#151827'),black,1.3)
    ink(ctx,'M-22 -13Q23 -20 91 -25M2 8L91 3','#d8aa805e',2.4)
    ink(ctx,'M18 -31L11 -20 19 7M27 -21Q31 -2 22 21','#291f2b85',1.4)
    const end=length+62
    path(ctx,`M74 -56L122 -73Q${length} -117 ${end} -68L${end} 102Q${length} 135 87 64Z`,
      grad(ctx,125,-85,148,86,'#7994a5','#495865','#203349','#0b1426','#060d1c'))
    path(ctx,`M107 -47L${length} -82 138 -28 176 -11 122 8 181 56 116 43Z`,'#08172b88')
    path(ctx,'M52 -49Q83 -66 121 -66L132 44 119 74 59 50Q69 4 52 -49Z',
      grad(ctx,83,-58,94,63,'#b6c1bf','#6a7982','#354353','#172438','#090e19'),'#17202b',2)
    ink(ctx,'M61 -47Q76 -1 64 45M116 -58L125 30M84 -54L117 -60','#d9d7bc7d',1.7)
    oval(ctx,101,-26,8,7,grad(ctx,96,-34,102,-20,'#aaa896','#263146'))
    line(ctx,98,-27,104,-26,'#182131',2)
  })
  ctx.save()
  ctx.translate(gx,gy)
  ctx.rotate(angle)
  ctx.translate(hx,hy)
  ctx.drawImage(sheet.nightPalm,-4,-31,198.25,174)
  ctx.translate(86,0)
  ctx.rotate(.19*reach+.16*ease(.79,1.54)-.156*ease(2.91,4.43)+.009*still*jitter)
  ctx.translate(-86,0)
  ctx.drawImage(sheet.nightFinger,-37,-32,153.2,63.2)
  aura(ctx,27,-5,31,16,'#fff5d7',.27*ease(3.8,4.56))
  ctx.restore()
  ctx.drawImage(sheet.nightDrawer,-90,555)
  ctx.restore()

  // 木纹上的金粉随灯影抬升，转入帘褶，最后沿着护圈的切线沉进衣褶。
  const drift=ease(1.12,2.31)
  const base=550-388*drift+138*macro
  const slope=-.044-.041*drift+.142*macro
  ctx.save()
  ctx.translate(96+24*drift-21*macro,base)
  ctx.transform(1,slope,-.026,1,0,0)
  const shade=grad(ctx,-120,0,495,0,'#020815e8','#060e1dce','#06101fce','#081224a8','#040b1700')
  ctx.save()
  ctx.globalAlpha=drift
  box(ctx,-150,-560,650,1140,shade)
  ctx.restore()
  const [first,second]=shotLines
  function phrase(str,x,y,step,size,color,start,interval){
    for(const [i,glyph] of [...str].entries()){
      const amount=ease(start+i*interval,start+i*interval+.18)
      if(!amount) continue
      const px=x+i*step,py=y+1.6*sin(i*4.2+x)+6*(1-amount)
      const tilt=.043*cos(x+i*1.8)
      letter(ctx,glyph,px+1.7,py+2.7,size,'#080c14',tilt,amount*.83)
      letter(ctx,glyph,px,py,size,color,tilt,amount)
    }
  }
  const ivory='#f2e4c9', ice='#c3e2ee', gold='#ffcd7a'
  phrase(first.slice(0,2),25,0,82,83,gold,0,.14)
  phrase(first.slice(2,4),166,10,43,46,ivory,.32,.075)
  phrase(first.slice(4,8),-1,87,42,42,ivory,.5,.08)
  phrase(first.slice(8,10),180,83,60,61,ice,.86,.14)
  phrase(first.slice(10),294,88,42,43,ivory,1.16,.084)
  phrase(second.slice(0,2),30,207,65,67,ice,1.83,.126)
  phrase(second.slice(2,7),155,209,47,47,ivory,2.14,.091)
  phrase(second.slice(7,9),0,293,42,42,ivory,2.61,.085)
  phrase(second.slice(9,11),97,292,51,51,ice,2.79,.093)
  phrase(second.slice(11,13),199,294,42,42,ivory,3.03,.097)
  phrase(second.slice(13,15),302,288,71,74,gold,3.27,.14)
  phrase(second.slice(15),432,301,40,43,ivory,3.54,.05)
  ctx.save()
  ctx.beginPath()
  ctx.rect(-13,28,160*ease(.22,.76),31)
  ctx.clip()
  ink(ctx,'M-8 48Q54 32 140 41Q81 39 43 48',gold,1.65)
  ctx.restore()
  ctx.save()
  ctx.beginPath()
  ctx.rect(263,319,159*ease(3.43,3.76),45)
  ctx.clip()
  ink(ctx,'M268 336Q343 325 416 343M301 337Q359 334 385 341',gold,1.6)
  ctx.restore()
  ctx.restore()
}
