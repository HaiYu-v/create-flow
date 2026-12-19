function drawShot(ctx,t) {
  const {grad,path,ink,line,box,oval,tooth,plate,place}=paulBrushes()
  const {sin,cos,PI}=Math
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const dawn=.18*ease(0,1.52)+.47*ease(1.52,3.8)+.35*ease(3.8,5.31)
  const lift=ease(1.78,3.18)
  const breath=3*sin(2.5*t)-5*lift+3*ease(3.4,4.98)
  const reach=ease(2.49,4.14)
  const touch=ease(3.72,4.56)

  // 台面近景横移，顺着灯座抬镜。第三拍后放慢，给抬起的脸留出呼吸。
  const pan=ease(0,1.48), tilt=ease(1.19,2.27)
  const push=ease(2.19,3.19), pull=ease(3.14,5.32)
  const zoom=2.62-.31*pan-1.09*tilt+.066*push-.286*pull
  const cx=224+253*pan+189*tilt+14*push-40*pull
  const cy=585-13*pan-231*tilt-7*push+26*pull
  ctx.save()
  ctx.translate(640,360)
  ctx.scale(zoom,zoom)
  ctx.translate(-cx,-cy)

  function layer(key,x,y,w,h,res,paint){
    plate('usefulLife_'+key,x,y,w,h,res,paint)(ctx)
  }
  function brass(c,x,w) {
    return grad(c,x-w,0,x+w,0,'#261d21','#895332','#ffdd92','#a56b3a','#493024','#151626','#b08b64')
  }
  function crease(c,x,y,angle,length,height){
    c.save()
    c.translate(x,y)
    c.rotate(angle)
    c.scale(length/100,height/24)
    path(c,'M0 0Q21 0 46 -10Q57 -15 100 1Q65 -5 52 4Q35 13 0 0',
      grad(c,46,-12,46,11,'#fff7d9aa','#ede6cf42','#34415d80','#121e3200'))
    ink(c,'M12 -1Q26 -2 46 -10Q54 -13 73 -7','#fff4d182',.95)
    ink(c,'M26 2Q53 -1 58 -5','#23304452',1.1)
    c.restore()
  }

  // 玻璃后有两层屋脊，远处的塔尖先于街面接到天光。
  box(ctx,-90,-10,1420,770,grad(ctx,740,0,1100,580,'#604739','#273749','#0c182c','#050d1a'))
  box(ctx,303,-8,564,474,grad(ctx,0,0,0,437,'#0c2542','#395b73','#879498','#cfaa83'))
  ctx.save()
  ctx.globalAlpha=dawn
  box(ctx,303,-8,564,474,grad(ctx,0,0,0,398,'#728da3','#c5d1d2','#ffe6ba','#b1a593'))
  ctx.restore()
  aura(ctx,665,220,243,218,'#ffe1a4',.26+.69*dawn)
  layer('skyline',308,0,557,452,1.25,c=>{
    const rand=seedRandom(127)
    for(let i=0;i<64;i++){
      aura(c,335+rand()*513,rand()*300,34+rand()*154,6+rand()*16,
        i%3?'#fff0cf':'#526279',.11,-.1)
    }
    path(c,'M440 322V281H524V262H574V275H630V248H640L645 214H654L664 175L674 214H682L687 248H695V295H797V371Z','#45596b81')
    ink(c,'M664 181V157M648 211H679M638 247H690','#53617793',1.5)
    for(let k=0;k<2;k++){
      for(let x=337;x<864;){
        const y=274+rand()*56+k*63,w=50+rand()*96
        box(c,x,y,w,139,k?'#344153':'#647384')
        box(c,x+14,y-29,10,27,'#455468')
        box(c,x+12,y-31,14,4,'#778391')
        path(c,`M${x-4} ${y}l15 -18h${w-26}l18 18Z`,k?'#747f86':'#9b9f9d')
        line(c,x+11,y-18,x+w-15,y-18,'#ede2c5',2)
        for(let j=8;j<w-6;j+=14){
          for(let row=0;row<4;row++){
            box(c,x+j,y+10+21*row,6,11,rand()<.09?'#f5c47f':'#1a2b4391')
          }
        }
        x+=w
      }
    }
    box(c,315,217,548,227,grad(c,0,222,0,440,'#d0d5c500','#dfd5bd6c','#62788b9a'))
  })
  // 桦皮的缺口、细梢与残留的铜色叶片。近枝和远枝错开风相。
  for(let k=0;k<2;k++){
    ctx.save()
    ctx.translate(k?783:499,430)
    ctx.rotate((k?1:-1)*(.014*sin(t*2.9+k)+.007*sin(t*5.6)-.017*ease(4.01,4.63)))
    if(k)ctx.scale(-1,1)
    ctx.globalAlpha=k?.87:.58
    layer('birch'+k,-110,-490,382,500,1.32,c=>{
      const rand=seedRandom(651+k)
      path(c,'M-21 9Q8 -144 -12 -241Q-17 -333 -74 -477L-63 -477Q-3 -321 2 -245Q22 -91 1 9Z',
        grad(c,-20,-184,9,-187,'#283547','#687580','#eee6cf','#86898a','#283345'))
      for(let i=0;i<148;i++){
        const y=rand()*388
        const x=5*sin(y/63)-Math.max(0,y-202)**2*.00135-9+rand()*12
        line(c,x,-y,x+rand()*9,1-y,rand()<.7?'#25303b9c':'#fff7e0',rand()*3)
      }
      function twig(x,y,a,len,width,n) {
        const u=x+len*cos(a),v=y+len*sin(a)
        const d=`M${x} ${y}Q${(x+u)/2+rand()*12} ${(y+v)/2+rand()*17} ${u} ${v}`
        ink(c,d,'#263447bd',width)
        if(n>0){
          twig(u,v,a+.12+rand()*.38,len*.71,width*.67,n-1)
          twig(u,v,a-.19-rand()*.53,len*(.49+rand()*.28),width*.59,n-1)
        } else if(rand()<.41){
          oval(c,u,v,1+rand()*2,3+rand()*4,rand()<.5?'#66462fd4':'#a8733cba',a-.8)
          line(c,u-1,v-3,u+1,v+2,'#f1bc767e',.8)
        }
      }
      for(const [x,y,a,l] of [[0,-145,-.81,85],[-3,-233,-1.17,88],[-27,-313,-.93,77],[0,-102,-2,79],[-8,-186,-.27,74],[-7,-261,-2.05,70]]){
        twig(x,y,a,l,4,5)
      }
    })
    ctx.restore()
  }
  layer('frost',303,-10,966,502,1.25,c=>{
    const rand=seedRandom(170)
    for(const x of [592,829]){
      const w=x===592?21:47
      box(c,x-7,-10,w+18,451,'#182231')
      box(c,x,-10,w,451,grad(c,x,0,x+w,0,'#f3d198','#9c714c','#523c32','#30272b','#866248'))
      for(let i=0;i<158;i++){
        const u=x+rand()*w,y=rand()*410
        line(c,u,y,u+rand()*2,y+rand()*49,i%2?'#f0bd7936':'#140f1980',rand()*1.5)
      }
    }
    for(const [y,h] of [[86,18],[419,37]]){
      box(c,311,y,554,h,grad(c,0,y,0,y+h,'#ffdeab','#886142','#342830','#141b29','#704a31'))
      line(c,315,y+h,856,y+h,'#17202d',3)
    }
    for(const [x,sign] of [[583,-1],[623,1],[820,-1]]){
      aura(c,x,225,48,367,'#d9eef3',.45)
      for(let i=0;i<420;i++){
        const y=rand()*424,l=rand()**3*38+2
        const u=x+sign*l
        line(c,x,y,u,y-l*1.1,'#f0f6f474',.3+rand())
        for(let j=1;j<7;j++){
          line(c,x+sign*l*j/7,y-l*j/6.4,x+sign*(l*j/7+4),y-l*j/6.4-9,'#e7f4ff68',.6)
        }
      }
    }
    box(c,383,377,436,42,grad(c,0,377,0,419,'#eaf7ff00','#e6ece8c2'))
    for(let i=0;i<1420;i++){
      const x=360+rand()*470,y=419-rand()**3*67
      line(c,x,y,x+rand()*5,y-rand()*9,'#fffbe965',.5+rand())
    }
    box(c,875,0,393,425,grad(c,883,0,1240,258,'#332e31','#182738','#0c192a'))
    for(let i=0;i<1980;i++){
      const x=874+rand()*400,y=rand()*431
      line(c,x,y,x+rand()*7,y+rand()*40,i%3?'#060d181c':'#f9c37e0f',rand()*6)
    }
    aura(c,906,191,319,275,'#eaa456',.38)
  })
  aura(ctx,673,196,158,196,'#fff1c6',.18+.65*dawn)
  oval(ctx,684,198,15,15,`rgba(255,248,212,${.12+.69*dawn})`)

  // 帘幕随镜头产生视差。字随织物起伏，同一束光擦亮笔锋。
  ctx.save()
  ctx.translate(475,0)
  ctx.scale(1/zoom,1)
  box(ctx,-1460,-10,960,583,'#080e19')
  layer('velvet',-501,-10,518,592,1.4,c=>{
    const rand=seedRandom(223)
    const velvet=path(c,'M-501 -10H9C-18 141 6 234 -8 313Q-29 440 4 575H-501Z',
      grad(c,-465,0,0,76,'#080e19','#18273a','#0d192b','#112335','#0b1727','#645347'))
    c.save()
    c.clip(velvet)
    for(let i=0;i<14;i++){
      const x=-500+i*38+rand()*17
      path(c,`M${x} -9q-38 174 5 301l-17 290h49q-22 -150 -15 -278L${x+53} -9Z`,
        grad(c,x,0,x+42,8,'#050c19b5','#8893a01a','#071024ab'))
    }
    for(let i=0;i<2460;i++){
      const x=rand()*509-506,y=rand()*550
      line(c,x,y,x-1,y+rand()*76,i%3?'#03091035':'#c7b18e16',rand()*1.6)
    }
    for(let i=0;i<3;i++)ink(c,`M${-6-i*4} 0C${-36-i*4} 157 ${-6-i*4} 218 ${-22-i*4} 320Q${-43-i*4} 431 ${-12-i*4} 551`,'#f4be7959',i===1?2.3:.8)
    aura(c,-225,285,255,366,'#060f20',.79)
    box(c,-501,-10,90,582,grad(c,-501,0,-411,0,'#080e19','#080e1900'))
    c.restore()
  })
  const [first,second]=shotLines.map(s=>Array.from(s))
  const titleScale=.895+.105*pull
  function row(chars,y,widths,delay,pace,accent) {
    const w=widths.reduce((a,b)=>a+b,0)
    let x=-192-22*pull-w*titleScale/2
    chars.forEach((glyph,i)=>{
      const size=widths[i]*titleScale
      const u=x+size/2
      const v=y-.045*(u+214)+2*sin(u/30)
      const progress=ease(delay+pace*i,delay+pace*i+.22)
      const gold=accent.includes(i)
      const color=gold?'#ffcf77':y<260?'#d7d8d0':'#fff0cc'
      if(progress>0){
        if(gold)aura(ctx,u,v,size,size*.72,'#e69735',.19*progress)
        letter(ctx,glyph,u+1,v+3,size,'#03091a',-.046,progress*.85)
        letter(ctx,glyph,u,v+6*(1-progress),size,color,-.046+.021*sin(u),progress*(.94+.06*sin(u/14)))
      }
      x+=size
    })
  }
  row(first.slice(0,7),153,[38,38,38,38,38,38,38],1.65,.045,[])
  row(first.slice(7),215,[38,38,38,38,46,49,22],1.97,.046,[])
  row(second.slice(0,7),307,[39,39,39,56,56,56,23],2.37,.074,[3,4,5])
  row(second.slice(7),393,[38,45,45,37,37,51,51,23],2.93,.068,[1,2,5,6])
  ctx.save()
  ctx.beginPath()
  ctx.rect(-246,329,195*ease(2.87,3.25),22)
  ctx.clip()
  ink(ctx,'M-237 342Q-154 328 -64 330M-201 342Q-115 331 -85 334','#efb963',1.5)
  ctx.restore()
  ctx.restore()

  // 铁床弯管在靠枕后露出，旧漆剥落的地方留下暖反光。
  layer('bed',464,46,835,708,1.36,c=>{
    const rand=seedRandom(931)
    for(const x of [1094,1140,1186,1232]){
      ink(c,`M${x} 145V465`,'#08101b',13)
      ink(c,`M${x-3} 142V465`,'#b39472',2)
      for(const y of [184,254])oval(c,x,y,8,11,brass(c,x,8))
    }
    const rail='M1038 441V198Q1037 164 1064 154Q1163 114 1259 134V610'
    for(const [width,color] of [[27,'#050d19'],[21,'#3f474d'],[16,'#131e2b'],[8,'#091423']]){
      ink(c,rail,color,width)
    }
    ink(c,'M1028 392V195Q1028 158 1063 144Q1156 106 1250 122','#f1c488',2.6)
    box(c,1241,89,35,463,brass(c,1258,18))
    oval(c,1258,81,26,25,grad(c,1240,64,1273,94,'#fff4b5','#d39855','#533728','#161924'))
    for(const y of [103,115,156,307,314])box(c,1235,y,47,8,brass(c,1258,24))
    for(let i=0;i<126;i++){
      const x=1244+rand()*30,y=129+rand()*275
      line(c,x,y,x-1,y+rand()*12,i%3?'#12213496':'#ffdc9366',1+rand()*3)
    }
    const cushion=path(c,'M721 478Q812 382 870 324C946 253 1047 221 1128 214Q1170 204 1193 183Q1190 207 1204 243C1241 322 1255 472 1289 510L1256 661L720 567Z',
      grad(c,975,240,1198,552,'#ffedc6','#d4c7b1','#9babb5','#536981','#203449'))
    c.save()
    c.clip(cushion)
    aura(c,989,335,217,227,'#142039',.95)
    aura(c,1130,431,166,162,'#1c2940',.9)
    for(let i=0;i<30;i++){
      const x=1153+rand()*78,y=215+rand()*243
      crease(c,x,y,2.48+rand(),32+rand()*106,rand()*32+4)
    }
    ink(c,'M964 285Q1023 233 1130 223L1189 198Q1189 212 1200 258Q1232 380 1235 434','#fff4d5aa',2)
    c.restore()
    tooth(c,cushion,795,173,492,416,13080,7,'#fff1d933','#1d253847',-.9)
    box(c,479,513,838,211,grad(c,0,503,0,721,'#ffeac5','#8999a9','#142436'))
  })

  ctx.save()
  ctx.translate(-9*lift,breath)
  layer('nightshirt',732,232,558,446,1.42,c=>{
    const shirt=path(c,'M796 421Q798 382 835 369L921 332L1034 292Q1078 309 1114 315C1198 333 1208 502 1249 579L902 663L804 512Z',
      grad(c,810,360,1121,549,'#f2d6a2','#88939a','#526a7b','#2c4059','#101c31'))
    c.save()
    c.clip(shirt)
    aura(c,1105,354,110,117,'#ffdfa3',.47)
    aura(c,957,377,140,79,'#101d2f',.72,-.33)
    for(const f of [[822,401,.83,153,38],[848,406,.69,163,21],[944,505,-.48,122,32],[972,491,-.9,168,29],[1028,455,-.74,112,31],[1148,359,1.27,146,42],[1074,357,1.5,106,27],[1109,333,.53,88,16]])crease(c,...f)
    c.restore()
    tooth(c,shirt,788,294,458,319,14290,18,'#f5dfac42','#0817294a',.97)
    path(c,'M924 253L1005 241Q1022 286 1055 324L950 422L901 365Q932 319 924 253Z',
      grad(c,936,340,1025,315,'#de905e','#914c37','#482833','#301f2a','#bc7650'))
    aura(c,949,330,98,61,'#210f19',.86,-.41)
    ink(c,'M926 351Q942 368 948 399M971 390L1001 349','#f0ac7975',2)
    const collar=grad(c,904,351,1054,396,'#fff0c4','#c5bca6','#82929a','#4e6478','#2a3c51')
    path(c,'M915 318Q864 343 872 413L898 390L961 440Q910 376 915 318M1027 290Q1078 309 1080 371L1042 356L952 443Q1017 351 1027 290Z',collar,'#243142',1.4)
    ink(c,'M876 402L898 384L930 411M960 428L1040 348L1075 364M1029 298Q1016 351 980 392','#ffe6bda8',2.2)
    ink(c,'M953 435L978 563','#192b40',10)
    ink(c,'M956 434L980 560','#9fafad',1.6)
    for(const y of [458,495,532]){
      const x=950+(y-436)*.19
      oval(c,x,y,5,5,'#18273b')
      oval(c,x-1,y-1,4,4,'#c4bdab')
      line(c,x-2,y-2,x,y,'#534d49',1.6)
    }
  })
  const headX=967-24*lift-4*reach
  const headY=250-20*lift+4*touch
  paul(ctx,headX,headY,1.14,-.245+.29*lift-.044*touch,1,-.65+.76*ease(2.11,3.76),0,true)
  aura(ctx,headX+105,headY+29,141,180,'#0c1d32',.62)
  aura(ctx,headX-69,headY-12,115,190,'#ffb452',.1+.19*lift)
  ctx.restore()

  layer('sheet',488,423,817,333,1.36,c=>{
    const quilt=path(c,'M490 556Q582 491 656 486Q721 474 799 507Q850 522 908 513Q972 508 1017 482Q1077 445 1137 471Q1191 492 1302 466V754H490Z',
      grad(c,899,479,942,739,'#ffedcc','#d3d1c7','#8499ad','#5c718a','#23394f','#101d31'))
    c.save()
    c.clip(quilt)
    aura(c,690,541,286,204,'#fff2c7',.81)
    aura(c,1217,630,351,240,'#132644',.84)
    for(const f of [[552,527,-.14,134,24],[650,488,.45,162,35],[676,510,.56,182,17],[615,551,.51,189,42],[656,582,.11,204,21],[648,610,.39,273,40],[710,669,.29,195,49],[878,637,-.2,228,54],[830,670,-.36,317,45],[911,536,-.28,188,35],[987,562,-.51,164,38],[998,553,.33,222,36],[1057,470,.64,139,44],[1051,478,.83,204,27],[1146,511,-.12,174,24],[1041,639,-.3,293,52],[903,702,-.13,296,46]])crease(c,...f)
    ink(c,'M622 500Q692 483 769 511T930 519Q972 511 1019 487T1123 473','#52637491',1.6)
    ink(c,'M520 561Q577 516 627 508T777 518Q870 558 986 509','#fff8d7b0',2.4)
    c.restore()
    tooth(c,quilt,510,449,792,290,19830,145,'#fff9df68','#1b263938',.44)
  })

  // 桌角和稿纸之间保留一截没有反光的胡桃木。
  layer('desk',-63,489,751,265,2.35,c=>{
    const rand=seedRandom(1105)
    const wood=path(c,'M-61 496L598 506L686 665L664 748H-61Z',
      grad(c,65,511,637,602,'#170f17','#47312c','#211e26','#503326','#956039','#563428'))
    c.save()
    c.clip(wood)
    aura(c,85,550,244,137,'#55738a',.4)
    for(let i=0;i<2080;i++){
      const x=-81+rand()*749,y=495+rand()*229
      const len=rand()**3*164+3
      const d=`M${x} ${y}q${len*.53} ${rand()*3-2} ${len} ${-len*.041}`
      ink(c,d,i%4?'#0d0c1747':'#ffc17342',.19+rand()*1.28)
    }
    for(const [x,y] of [[330,591],[182,529],[85,678],[435,526]]){
      for(let i=1;i<12;i++){
        c.beginPath()
        c.ellipse(x,y,4*i+rand()*2,.89*i,-.04,0,PI*2)
        c.strokeStyle=i%2?'#090b176e':'#dc9b6142'
        c.lineWidth=.63
        c.stroke()
      }
    }
    for(const y of [549,626,702]){
      line(c,-50,y,693,y-27,'#130d19',2)
      line(c,-50,y+2,693,y-25,'#e5ad6c65',.8)
    }
    path(c,'M-62 697L687 661V755H-62Z',grad(c,0,691,-2,735,'#51372d','#171721','#080f20'))
    for(const [dy,color,w] of [[0,'#110f18',8],[1,'#bc8050',3],[4,'#5e4034',3],[8,'#14111e',3],[12,'#bc895671',1.2],[22,'#080e1a',8]]){
      line(c,-51,698+dy,685,663+dy,color,w)
    }
    c.restore()
    aura(c,301,597,124,101,'#040c1a',.8)
    aura(c,473,572,201,91,'#f9b768',.26)
  })

  // 桌角仍是昨夜留下的旧物，靠近窗户的棱线透出冷光。
  layer('stillLife',1,501,319,173,2.7,c=>{
    aura(c,153,580,158,49,'#030917',.95,-.06)
    aura(c,232,616,73,55,'#070916',.9,.5)
    c.translate(193,587)
    c.rotate(-.078)
    c.scale(.74,.62)
    oldSteel(c)
  })

  layer('lamp',385,299,278,275,1.8,c=>{
    aura(c,530,535,109,21,'#0b0b16',.93)
    oval(c,558,531,57,11,'#1a1a20')
    for(const [y,w,h] of [[528,56,10],[523,52,9],[518,43,9],[513,34,8]]){
      oval(c,558,y,w,h,brass(c,558,w))
      ink(c,`M${558-w} ${y}q${w} ${h*1.85} ${w*2} 0`,'#ffc577a6',1.3)
    }
    path(c,'M529 512Q555 503 552 474V370H564V474Q562 503 587 512Q557 524 529 512Z',brass(c,558,12))
    for(const y of [422,428,479,486,494]){
      oval(c,558,y,12,4,brass(c,558,12))
    }
    line(c,608,377,608,473,'#6e4628',1.7)
    for(let y=391;y<474;y+=4)oval(c,608,y,1.4,1.6,'#e2b572')
    oval(c,608,476,3,6,brass(c,608,3))
    oval(c,558,323,9,13,brass(c,558,9))
    const shade=path(c,'M475 393Q478 336 539 327Q558 321 577 327Q631 338 642 390Q575 414 475 393',
      grad(c,487,333,571,415,'#1e3440','#6d9284','#31544f','#102b36','#071323'),'#172332',1.5)
    tooth(c,shade,474,322,168,87,2108,28,'#d7e3be3d','#0d112440',-.5)
    ink(c,'M482 378Q501 330 549 327M511 345L538 334','#fff0bbba',2)
    oval(c,558,393,84,13,grad(c,0,381,0,407,'#604126','#f4c880','#fff4c4','#ab7844'))
    ink(c,'M475 393C507 411 618 410 642 390','#e1b56e',2)
    oval(c,558,399,21,12,'#fff0bd')
  })
  aura(ctx,555,409,109,83,'#ffe497',.43)
  path(ctx,'M482 397L380 628L679 624L639 396Z',grad(ctx,0,393,0,623,'#ffdf8e39','#ffd08000'))

  layer('manuscript',311,509,372,174,2.48,c=>{
    const paper=grad(c,370,542,573,651,'#847e73','#d6c29b','#f8e2b6','#ffecc8','#bba78d')
    path(c,'M353 561L521 515L651 610L429 665Z',paper,'#f9dfb1')
    path(c,'M413 526L624 556Q600 585 620 637L359 617Z',paper,'#9e8e7c')
    aura(c,468,629,155,34,'#130e18',.82)
    for(let j=11;j>=0;j--){
      const offset=j*.86
      c.save()
      c.translate(sin(j*4)*2,offset)
      const page=path(c,'M385 545L588 538Q587 553 615 623L331 648Q366 592 385 545Z',
        j?j%3?'#d6bd94':'#937964':paper,j?'#796756':'#fff1cb',.57)
      if(!j)tooth(c,page,330,538,287,110,2837,85,'#fff9d666','#865e3726',-.12)
      c.restore()
    }
    // 石墨尖、削痕和六棱铅笔在空白页上投下窄影。
    place(c,563,568,2.78,1,c=>{
      for(let i=0;i<5;i++)line(c,-2,-5-i,155,-8-i,'#36201e40',6+i)
      path(c,'M0 0L24 -5.2H160V5.2H24Z',grad(c,0,-5,0,5,'#76482a','#d59658','#ffe0a2'))
      path(c,'M0 0L8 -1.75L7 1.6Z','#162031')
      path(c,'M23 -5L160 -5L160 5L23 5L20 2L24 -1L21 -3Z',
        grad(c,0,-5,0,5,'#3c1717','#7a261c','#b4421e','#f18b3b','#ffca72'))
      ink(c,'M23 2H159M147 -5V5M150 -5V5','#ffd994',.84)
      oval(c,160,0,2,5,'#4a211b')
    })
  })
  // 光落在床单折棱，越过纸页。先擦亮纸面，再从耳侧漫上颧骨。
  ctx.save()
  ctx.globalCompositeOperation='screen'
  ctx.globalAlpha=.19+.58*dawn
  const drift=51*dawn
  const beam=grad(ctx,544+drift,450,875+drift,555,'#ffcc7300','#ffda884c','#fff1b613','#ffbf6400')
  path(ctx,'M600 110L837 116L763 701L315 718Z',beam)
  aura(ctx,501,598,166,99,'#ffcd77',.33)
  aura(ctx,889,230,204,113,'#ffdb93',.27,.42)
  ctx.restore()

  // 右肩前送，肘部沿被面滑动。腕骨作为前臂和手背共用的旋转支点。
  const elbowX=877-67*reach,elbowY=513+9*reach+breath
  const wristX=800-114*reach-7*touch
  const wristY=551+13*ease(2.15,2.74)-23*sin(PI*reach)+6*touch
  aura(ctx,elbowX-37,568,132,41,'#101b31',.81,.02)
  aura(ctx,wristX-44,582,101,18,'#382531',.43+.22*touch,-.07)
  ctx.save()
  ctx.translate(elbowX,elbowY)
  ctx.transform(1,0,(elbowX-841+9*lift)/153,1,0,0)
  layer('upperArm',-89,-166,165,239,1.5,c=>{
    const sleeve=path(c,'M-5 -157Q-51 -158 -58 -103Q-63 -58 -47 11Q-28 62 36 48Q74 37 54 -21L44 -91Q37 -141 -5 -157Z',
      grad(c,-60,-50,58,-65,'#ffe4ae','#a0aaac','#607589','#33495e','#162338'))
    tooth(c,sleeve,-65,-160,126,214,3788,18,'#e1e1ce57','#12243c3e',1.5)
    for(const f of [[-54,-57,.29,94,26],[-49,-83,.61,95,16],[-42,-28,.17,92,22],[-22,-151,1.28,98,14]])crease(c,...f)
    ink(c,'M-54 -63Q-62 -144 -14 -155M-44 -51L16 -24','#fff1ca99',1.7)
  })
  ctx.restore()
  ctx.save()
  ctx.translate(wristX,wristY)
  const span=Math.hypot(elbowX-wristX,elbowY-wristY)
  ctx.rotate(Math.atan2(elbowY-wristY,elbowX-wristX))
  ctx.scale(span/130,1)
  path(ctx,'M-9 -16Q43 -16 104 -37L127 34Q58 24 -5 18Z',grad(ctx,26,-21,28,23,'#f8cd95','#cc8259','#904a37','#4a2d2e'))
  path(ctx,'M32 -24Q54 -29 78 -42Q136 -55 153 -29C184 19 156 55 116 49L34 28Q43 0 32 -24Z',
    grad(ctx,100,-44,109,46,'#f9d59f','#8b989c','#4f6171','#32415b','#142134'))
  path(ctx,'M31 -23L60 -33Q78 -4 62 38L31 28Q41 0 31 -23Z',grad(ctx,33,-21,33,34,'#efd4a9','#8fa0a6','#344862'),'#344255')
  ink(ctx,'M35 -21L59 -29Q71 -4 60 34L36 26M75 -31L105 -38L87 -23L148 -9M79 21L127 4','#efe7cd8f',1.7)
  ink(ctx,'M74 -19L112 -5L88 -3M66 27L109 17','#1a263b9a',3)
  oval(ctx,50,16,5,4,'#b4aca0')
  line(ctx,49,14,52,17,'#182434',1.6)
  ctx.restore()

  ctx.save()
  ctx.translate(wristX,wristY)
  ctx.rotate(-.16+.27*reach-.074*touch)
  const skin=grad(ctx,-34,-25,-42,29,'#ffe6af','#e6a673','#bd7552','#864432','#49282a')
  path(ctx,'M17 -16Q-1 -14 -20 -21Q-51 -31 -65 -21L-68 12Q-57 26 -37 23Q-10 15 16 19Z',skin)
  // 指关节逐个放松，最后由食指压住微卷的页角。
  for(let i=0;i<4;i++){
    const open=ease(2.69+i*.14,3.78+i*.14)
    const curl=(1-open)*(8+i*2)+3-2*touch
    const length=[32,44,52,49][i]+open*7
    const mid=length*.53
    ctx.save()
    ctx.translate(-54-3*sin(i),-19+9.8*i)
    ctx.rotate((1.5-i)*.065-.03*(1-open))
    const finger=`M9 -6Q0 -9 -8 -5L${-mid} -5Q${-mid-5} -5 ${-length} ${curl-5}Q${-length-10} ${curl} ${-length} ${curl+5}L${-mid} 6Q-4 9 11 5Z`
    path(ctx,finger,grad(ctx,-mid,-7,-mid-3,9,'#ffdda5','#e5a171','#be7050','#793e32','#49272a'),'#67332560',.8)
    aura(ctx,-3,-4,10,6,'#fff2b8',.72)
    ink(ctx,`M${-mid+2} -4l2 4M${-mid-1} -3l1 3M-8 -4l2 5`,'#8b4536ad',.9)
    ink(ctx,`M-9 -4L-3 -6L2 -5M${-mid-3} -4l6 -1`,'#ffdfa8bf',1.05)
    ctx.translate(-length,curl)
    path(ctx,'M-2 -1Q-1 -5 7 -4L9 1Q2 4 -2 -1','#f4b788')
    ink(ctx,'M0 -2L5 -3','#ffe3bd',.9)
    ctx.restore()
  }
  for(let j=0;j<4;j++){
    aura(ctx,-36,-17+j*9,24,4,'#ffe5a8',.37,.24-j*.11)
    line(ctx,-54,-13+j*9,-10,-5+j*4,'#802e224b',.91)
  }
  path(ctx,'M-13 8Q-26 1 -44 13Q-57 23 -76 24Q-83 30 -72 34Q-58 37 -40 29Q-24 28 -13 17',
    grad(ctx,-44,9,-40,34,'#dd9669','#d08961','#a45c42','#602f2b'))
  ink(ctx,'M-72 25L-64 25M-46 20L-43 24M-42 17L-39 21','#87432e',1.1)
  ink(ctx,'M-67 24Q-56 23 -46 15M-52 -24L-37 -23','#ffe4adbd',1.5)
  aura(ctx,-81,-11,91,56,'#ffce7b',.26*reach)
  ctx.restore()
  aura(ctx,992,724,653,213,'#031227',.62)
  aura(ctx,166,626,253,108,'#071629',.24+.33*reach)
  ctx.restore()
}
