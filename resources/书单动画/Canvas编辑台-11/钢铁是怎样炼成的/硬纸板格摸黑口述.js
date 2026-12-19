function drawShot(ctx,t) {
  const {plate,grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const {sin,cos}=Math
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pan=ease(.84,2.32), wide=ease(2.16,3.03), settle=ease(3.7,5.32)
  const breath=sin(t*3.1), speak=ease(1.44,1.79)
  const voice=speak*(.5+.5*sin(17*t+sin(9*t)))*(.6+.4*cos(8.26*t))
  const gold='#ffdc98', cream='#fff3ce'
  const wash=(c,x,y,u,v)=>grad(c,x,y,u,v,'#263950','#73818c','#ded7be','#fff3cb')
  const skin=(c,x,y,u,v)=>grad(c,x,y,u,v,'#492632','#9f5741','#e79f6f','#ffdfaa')
  const blue=(c,x,y,u,v)=>grad(c,x,y,u,v,'#081427','#172c46','#37536d','#889592')
  const room=plate('dictationRoom',-30,-20,1350,800,1.35,c=>{
    const r=seedRandom(137)
    box(c,-30,-20,1350,800,grad(c,250,250,1280,620,'#112137','#526475','#b39973','#223449'))
    for(let i=0;i<8;i++){
      const x=i*67-28
      box(c,x,-20,67,760,grad(c,x,0,x+67,0,'#0d1a2a','#233040','#182638'))
      line(c,x+2,0,x+2,700,'#c3935d55',1.5)
      for(let k=0;k<70;k++){
        const u=x+r()*66,y=r()*750
        line(c,u,y,u+r()*3,y-165,k%3?'#090f1e3a':'#ca905222',r()*1.4)
      }
    }
    aura(c,370,85,410,330,'#e8af69',.24)
    // 窗外的屋脊、烟囱与桦枝
    box(c,700,42,383,316,grad(c,780,35,882,350,'#82a2b7','#fff9dc','#f7c983'))
    for(let i=0;i<7;i++){
      const x=698+56*i,y=275-r()*46
      box(c,x,y,56,106,'#99928b')
      box(c,x+10,y-47,9,40,'#746e68')
      path(c,`M${x} ${y}l14 -27 37 2 6 25Z`,'#756963',cream)
      for(let j=0;j<3;j++) box(c,x+9+15*j,y+8,7,17,'#4b5563')
    }
    function twig(x,y,a,h,n){
      const u=x+h*sin(a),v=y-h*cos(a)
      line(c,x,y,u,v,'#61504599',n*n*.11)
      if(n>1){
        twig(u,v,a+r()*.6-.3,h*.79,n-1)
        twig(u,v,a+(r()>.5?.56:-.67),h*.63,n-1)
      }
    }
    twig(960,339,-.24,85,8)
    twig(730,347,.26,64,7)
    for(const x of [686,875,1064]){
      box(c,x,27,24,334,grad(c,x,0,x+24,0,'#422f28','#96633a','#4a352a','#edbd73'))
      line(c,x+4,30,x+4,357,gold)
    }
    for(const y of [24,148,342]){
      box(c,680,y,418,21,grad(c,0,y,0,y+21,gold,'#734628','#342824'))
    }
    box(c,657,357,468,13,'#483632')
    aura(c,775,156,268,286,'#ffedbc',.72)
    aura(c,799,128,57,57,'#fffef1')
    for(let i=0;i<120;i++){
      const x=715+r()*322
      path(c,`M${x} 46l${r()*60} 0 -490 675 -126 0Z`,'#ffe5a805')
    }
    // 铁床头和凹陷的羽绒枕
    for(const x of [399,458,517]){
      box(c,x,303,15,348,grad(c,x,0,x+15,0,'#161922','#88603a',gold,'#33272a'))
      oval(c,x+7,301,12,16,skin(c,x,309,x+12,296))
    }
    const cloth=path(c,'M355 602Q432 545 415 465L393 264Q416 278 469 253Q577 206 690 253L749 471Q835 477 915 594L950 793H-30V675Q141 576 355 602',wash(c,455,645,523,271),cream,2)
    tooth(c,cloth,0,220,919,540,22000,81,'#fffce053','#242e4633',-.6)
    path(c,'M397 272L489 348 428 332 477 395 413 370Q474 488 401 574L268 621 405 606 102 702 537 645 748 454 593 274 492 311Z',grad(c,424,271,484,601,'#4b5b7711','#26364bcc','#152539'))
    ink(c,'M404 284Q420 441 453 459M414 584Q303 617 241 619M19 696Q171 663 287 620','#fff8dd91',3)
    // 椅背和桌面
    for(const x of [1161,1246]) box(c,x,332,21,426,grad(c,x,0,x+21,0,'#49291f','#a2693d','#241a1a'))
    ink(c,'M1165 353Q1205 319 1256 333','#533225',20)
    path(c,'M821 478H1310V762H753L728 640Z','#261e20')
    path(c,'M821 478H1310V670L728 640Z',grad(c,795,486,1087,690,'#ffe4a4','#b77840','#472c26'),gold,2)
    for(let i=0;i<330;i++){
      const y=r()*150
      line(c,827-y*.55+r()*100,y+482,1290,486+y*1.14,i%2?'#32152232':'#ffefa72b',r()*2)
    }
    // 绿玻璃灯罩与黄铜灯座
    const brass=grad(c,835,0,865,0,'#231b20','#865833',gold,'#462d1d','#120f18')
    oval(c,845,499,50,9,'#361c1a88')
    path(c,'M803 495Q804 484 829 482Q853 477 843 454V358H855V457Q849 480 872 482Q891 485 891 495Z',brass)
    oval(c,847,494,44,6,'#342122',0)
    ink(c,'M808 489Q847 495 885 488',gold,1.6)
    path(c,'M778 373Q793 315 846 313Q906 314 917 373Z',grad(c,801,314,820,379,'#e9ce85','#466862','#0a2529','#112329'),gold,2)
    oval(c,847,373,69,8,'#e2a04b')
    oval(c,849,372,61,5,cream)
    line(c,888,377,888,429,'#895524',2)
    oval(c,888,430,3,5,gold)
    aura(c,848,383,108,72,'#ffd596',.44)
  })

  // 笔尖与字迹共用裁切坐标，笔杆从食指和拇指之间穿过
  function script(c,x,y,size,text,width){
    c.save()
    c.beginPath()
    c.rect(x-2,y-size,width+2,size*1.4)
    c.clip()
    c.font='italic '+size+'px "Times New Roman", serif'
    c.textAlign='left'
    c.fillStyle='#282132'
    c.fillText(text,x,y)
    c.restore()
  }
  const guide=plate('paulStencil',-12,-10,329,167,4,c=>{
    path(c,'M0 4L296 0 304 140 5 151Z','#472821')
    path(c,'M-3 5L294 -4 304 132 0 145Z',wash(c,4,120,179,12))
    const card=path(c,'M0 1L72 0 77 2 285 -1 296 7 297 125 290 136 8 140 2 130Z',grad(c,55,165,117,-14,'#69412d','#c18a51','#eabe7a'),gold,1.4)
    tooth(c,card,0,0,300,141,8200,25,'#fff2ba70','#4221134c',.2)
    const rows=['Самое дорогое у человека — это','жизнь. Она даётся ему один раз.','И прожить её надо так, чтобы']
    for(let i=0;i<5;i++){
      const y=10+24*i
      path(c,`M18 ${y}l250 -1 3 2 -1 15 -251 1Z`,grad(c,0,y,0,y+17,'#583621','#dfc69b','#fff1c9','#f6daa5'),'#754229',.8)
      line(c,20,y+18,268,y+17,cream,.85)
      if(i<3) script(c,27,y+13,15,rows[i],226)
    }
  })
  function grip(c,pen){
    const flesh=skin(c,-48,-3,-29,-53)
    oval(c,-34,-5,39,9,'#35172150',.05)
    path(c,'M-88 -42Q-62 -29 -51 -42Q-23 -66 -13 -45L-4 -27Q2 -20 -6 -14L-17 -13Q-16 -3 -28 -5Q-32 1 -41 -4L-66 -14 -89 -13Z',flesh,'#692e24')
    ink(c,'M-17 -13Q-25 -12 -32 -20M-28 -5L-40 -13M-63 -31L-51 -29','#733a2c',1.4)
    place(c,0,0,-.53+.045*sin(23*t),1,c=>{
      const len=pen?99:71
      box(c,-3,-len,6,len-11,grad(c,-3,0,3,0,pen?'#060e19':'#66351e',pen?'#495367':'#e78832',gold,'#382320'))
      path(c,'M-3 -11L0 0 3 -11Z',pen?gold:'#efbe80')
      line(c,0,-3,0,0,'#151322',1.6)
      if(pen) box(c,-3,-84,6,3,gold)
    })
    path(c,'M-51 -41Q-25 -63 -16 -50L-5 -32Q-3 -24 -11 -25L-23 -38 -31 -36Q-23 -29 -9 -24Q-5 -16 -15 -15Q-30 -16 -45 -27',flesh,'#874530',.95)
    oval(c,-14,-20,5,3,'#f9c097',.35)
    ink(c,'M-49 -42Q-27 -60 -18 -50L-7 -33M-36 -33L-19 -24',cream,1.25)
  }
  ctx.save()
  ctx.lineJoin=ctx.lineCap='round'
  ctx.translate(640,360)
  const zoom=3.54-.32*ease(0,1.25)-1.74*pan-.45*wide-.03*settle
  ctx.scale(zoom,zoom)
  ctx.rotate(.097*(1-pan))
  ctx.translate(-578-76*ease(0,1.5)-141*pan+155*wide,-518+142*pan+16*wide)
  room(ctx)
  const c=ctx
  // 保尔抬起下颌，气息带动领口
  const linen=wash(c,482,490,642,338)
  path(c,'M456 506Q424 350 498 337L562 306 661 342Q738 340 760 459L714 528Z',linen,cream,2)
  path(c,'M526 346L559 294 631 302 635 351 613 398Z',skin(c,550,309,599,376))
  path(c,'M551 313L612 394 535 372 498 426 522 341ZM630 333L613 398 668 360Z',wash(c,567,402,588,333),cream)
  ink(c,'M614 396L602 460M513 365L480 411 518 403 497 432M669 364L687 422 662 388','#475166',3)
  oval(c,617,417,4,5,'#976e49')
  place(c,597,276+breath*1.6-6*speak,.27-.19*speak+.018*voice,.65,c=>{
    c.scale(-1,1)
    paul(c,0,0,1,0,1,-.32+.28*voice)
    oval(c,-34,67,15*voice,5*voice,'#421e1d')
  })
  aura(c,671,260,82,113,'#ffe5ad',.24)
  // 手工写字板从俯视落回膝上
  place(c,485,454,-.093,1,c=>{
    c.scale(1,1.13-.22*pan)
    guide(c)
    const progress=42+47*ease(-.1,.72)+51*ease(.76,1.54)
    const lift=ease(1.48,1.96)
    const x=27+progress, y=95-14*lift+(1-lift)*3*sin(progress*1.4)
    script(c,27,95,15,'не было мучительно больно',progress)
    // 左腕贴住板沿，掌指分开压住横条
    path(c,'M230 -38Q277 -28 302 19L294 47 267 37 239 -5Z',linen,cream)
    path(c,'M297 23Q275 9 259 21L212 30Q202 37 213 39L250 35 211 48Q204 56 216 56L253 46 227 61Q221 68 233 69L266 55 254 74Q253 83 261 78Q283 57 294 56L308 45Z',skin(c,262,69,254,16),'#753922',1.2)
    ink(c,'M212 31L255 21M216 48L249 36M230 61L251 48M279 26L257 31',cream,1.2)
    ink(c,'M244 28l2 5M238 41l2 5M245 54l2 4M263 62l5 4','#a96244')
    path(c,`M-27 -59Q-82 85 -28 96L${x-69} ${y-9}l7 -38Q10 40 12 -47`,wash(c,0,106,23,16),cream,1.5)
    place(c,x,y,0,1,c=>{
      grip(c,false)
      path(c,'M-108 -53L-72 -48 -77 -5 -110 -3Z',wash(c,-80,-1,-87,-46),cream)
      ink(c,'M-81 -46L-86 -8M-103 -37L-89 -28','#656670')
    })
  })

  // 记录者，低头时发髻、耳畔碎发和鼻尖一同转动
  const dress=blue(c,1189,530,1041,361)
  path(c,'M1012 505Q992 434 1059 358L1124 339Q1207 338 1214 482L1272 684 1132 657Z',dress,gold,1.6)
  path(c,'M1046 332L1097 285 1134 351 1064 402Z',skin(c,1092,315,1114,376))
  path(c,'M1047 350L1063 400 1027 427 1030 387ZM1063 400L1134 337 1156 363 1090 426Z',wash(c,1120,434,1088,360),cream)
  for(let i=0;i<3;i++) oval(c,1066-4*i,431+22*i,3,4,'#d5ba88')
  const nod=sin(8.26*t)
  place(c,1040,292+nod*2,.02-.14*ease(1.51,2.13)+.17*ease(2.23,2.85)+nod*.025,1,c=>{
    const hair=grad(c,-48,-72,49,21,'#f1b35e','#824128','#361e21','#141727')
    oval(c,61,-57,41,39,hair)
    path(c,'M-49 -46Q-73 -26 -62 4L-65 19Q-66 23 -55 23L-50 31 -45 41Q-42 57 -32 61Q10 60 37 21L46 -50Z',skin(c,29,38,-58,-9),gold,2)
    aura(c,-22,15,28,22,'#b14434',.42)
    ink(c,'M-58 -9Q-48 -17 -31 -12','#683525',3)
    ink(c,'M-58 1Q-49 8 -35 1M-53 4L-59 6','#351d21',2)
    ink(c,'M-58 21L-52 20M-51 32Q-44 30 -35 29','#943e32',2.4)
    path(c,'M-67 -20Q-83 -66 -24 -88Q37 -107 68 -44Q85 -1 43 35Q20 30 17 -9Q-21 -11 -39 -52Q-44 -31 -67 -20Z',hair,gold,1.4)
    oval(c,22,4,11,16,skin(c,29,14,15,-10),.26)
    ink(c,'M18 4Q23 -9 28 0L22 9','#984c39',2)
    for(let j=0;j<19;j++){
      ink(c,`M-63 ${-25-j}Q${-18-j} ${-58-j*3} 12 -79Q54 ${-68+j} 63 ${-29+j*2}`,j%2?'#ffb95a55':'#35151777',1.2)
    }
    ink(c,'M-40 -55Q-21 -15 5 -12Q17 -1 10 16M-70 -29Q-78 -64 -43 -76',gold)
  })
  // 卷边草稿、墨水瓶与速记
  path(c,'M771 611L887 515 1073 527 1052 632 775 626Z',wash(c,910,638,897,536),'#916744')
  path(c,'M802 610L882 506 1090 518 1043 623Z',grad(c,861,530,1080,602,cream,'#ebd3a3','#977050'))
  path(c,'M760 605Q780 594 779 617Q799 612 795 593L864 516Q860 495 837 506Z',wash(c,810,581,790,554),gold)
  path(c,'M778 536L775 509 786 500V488H810V501L820 506 817 537Z',blue(c,810,524,774,498),gold)
  oval(c,798,488,14,4,'#0b1524')
  ink(c,'M781 511L783 529M788 493H808',cream,2)
  const words=['Когда Павел вернулся','в маленькую комнату,','солнечный свет уже','лежал на страницах.']
  const writing=Math.max(0,t-2.28)/.76
  const row=Math.min(3,Math.floor(writing))
  const phase=writing-row
  const amount=124*smooth01(phase*1.19)
  place(c,879,530,.06,1,c=>{
    for(let j=0;j<=row;j++) script(c,-j*10,j*19,13,words[j],j===row?amount:124)
    const x=amount-row*10, y=row*19-3+2*sin(t*53)+19*smooth01((phase-.84)/.16)-12*sin(Math.PI*smooth01((phase-.84)/.16))
    const px=x-134*smooth01((phase-.84)/.16)
    place(c,px,y,0,1,c=>{
      c.scale(-1,1)
      grip(c,true)
    })
    path(c,`M254 -161Q323 -188 335 -32Q353 34 276 45L${px+62} ${y-1}l7 -51 L235 -64Z`,blue(c,302,47,234,-127),'#b0a483',1.6)
    path(c,`M${px+67} ${y-54}l30 3 -7 56 -31 -3Z`,wash(c,73,y,73,y-55),cream)
    ink(c,'M272 -139Q245 -119 250 -60L282 -23 233 -46M300 18L260 5','#81919777',3)
  })

  // 木板上的两段手书，随窗光逐行显影
  place(c,55,163,-.071,1,c=>{
    shotLines.forEach((sentence,i)=>{
      const cut=sentence.indexOf('，')+1
      let x=0
      Array.from(sentence).forEach((ch,j)=>{
        const tail=i===1 && j>=cut+6
        if(j===cut) x=i?19:49
        if(j===cut+6 && tail) x=94
        const accent=i?j>=cut+1&&j<cut+6:(j>=2&&j<=4)||(j>=cut&&j<cut+4)
        const size=i && j>=cut ? (accent?46:39) : (accent?45:33)
        const y=i*149+(j>=cut?78:0)+(tail?65:0)
        const start=2.91+i*.33+j*.019
        const opacity=ease(start,start+.15)
        const color=accent?gold:cream
        letter(c,ch,x+size/2+1,y+sin(j)*1.4,size,color,.025*cos(j),opacity*.72)
        letter(c,ch,x+size/2,y+sin(j)*1.4,size,color,.025*cos(j),opacity)
        x+=size+1
      })
    })
    c.globalAlpha=ease(3.3,3.78)
    ink(c,'M60 259Q159 247 289 258M119 260Q163 256 218 261',gold,1.6)
  })
  ctx.restore()
}
