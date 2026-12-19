function drawShot(ctx,t) {
  const {plate,grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const {sin,cos}=Math
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pulse=(a,w)=>Math.exp(-(((t-a)/w)**2))
  const night='#0b1626', gold='#ffd491', snow='#c0d1da'
  const lift=ease(2.05,2.55), hush=ease(3.18,4.56)
  const grip=ease(.81,1.29)-.45*hush
  const settle=ease(1.59,1.95)
  const random=seedRandom(1921)
  function cloth(c,d,x,w,colors,h=460,y=180){
    const p=path(c,d,grad(c,x,0,x+w,0,...colors),night,.85)
    tooth(c,p,x,y,w,h,w*h*.12,122,'#ffdb9f48','#06102160',-.6)
  }

  // 铅灰色的林带，轨面反光和车站的积水。
  const ground=plate('meeting-ground',-100,-80,1480,900,1.3,c=>{
    aura(c,662,302,866,464,'#b3c8d4')
    aura(c,704,310,355,308,'#ffe4b4')
    function birch(x,y,h,a,n){
      const u=x+h*sin(a),v=y-h*cos(a)
      line(c,x,y,u,v,'#11223558',n*n*.32)
      if(n>1) for(const k of [-1,0,1])
        birch(u,v,h*(.45+random()*.46),a+k*random()*.78,n-1)
    }
    for(let i=0;i<44;i++) birch(random()*1460-80,408,60+random()*119,random()*.44-.22,5)
    for(let x=-48;x<1460;x+=380){
      line(c,x,405,x+8,113,night,8)
      line(c,x-29,130,x+45,130,night,6)
      ink(c,`M${x+8} 121q180 80 380 0`,night,2)
    }
    box(c,-100,405,1480,410,grad(c,0,405,0,766,'#596573','#433d3a','#101924',night))
    aura(c,636,488,312,344,'#d4b58a',.53)
    for(let i=0;i<6500;i++){
      const x=random()*1480-100,y=419+random()*350
      const r=random()**3*39+1
      oval(c,x,y,r,r*.08,[night+'66','#a2bac251','#38272091','#ad927644'][i%4],(x-640)*.00017)
    }
    for(let y of [419,441]){
      box(c,-100,y,1480,8,night)
      box(c,-100,y,1480,2,snow)
    }
    for(let i=0;i<16;i++){
      const x=(i%2?1109:-58)+random()*60,y=526-11*Math.floor(i/2)
      box(c,x,y,258,14,'#1c1c22')
      line(c,x,y,x+257,y,'#85654c',5)
      for(let j=0;j<22;j++) oval(c,x+random()*250,y-3,12,random()*4,'#afc3cdab')
    }
    for(let x of [311,956]){
      aura(c,x,649,205,30,'#000713')
      for(let j=0;j<250;j++){
        const u=x+random()*320-160,v=625+random()*64
        oval(c,u,v,random()*11,random()*2.8,j%5?'#1e1919a6':'#abc3cdac')
      }
    }
    for(let i=0;i<140;i++){
      const x=640+(random()-random())*161
      line(c,x,477+i*1.7,x+random()*51,477+i*1.7,'#ffedc452',random()*2)
    }
  })
  const train=plate('meeting-engine',-1620,-190,1650,205,1.3,c=>{
    for(let x=-1610;x<-320;x+=430){
      box(c,x,-125,424,108,'#1d2b35')
      box(c,x-3,-131,429,9,night)
      for(let j=0;j<9;j++){
        box(c,x+14+j*46,-109,32,45,grad(c,0,-111,0,-66,'#374451','#bf9565'))
        box(c,x+14+j*46,-94,32,3,night)
      }
    }
    box(c,-318,-145,109,130,night)
    box(c,-330,-150,134,9,'#465060')
    box(c,-292,-129,59,56,'#deae72')
    box(c,-262,-130,5,60,night)
    path(c,'M-217 -39V-112H-21Q4 -86 -17 -34Z',grad(c,0,-112,0,-34,'#9fa298','#36424b',night,'#302c32'))
    for(let x=-210;x<-19;x+=41) box(c,x,-111,5,74,'#081728a6')
    path(c,'M-74 -111L-78 -153 -87 -174H-29L-37 -153 -42 -111Z',night)
    box(c,-1608,-44,1620,14,'#4a3029')
    for(let x=-1550;x<0;x+=66){
      oval(c,x,-30,30,30,night)
      for(let a=0;a<6.2;a+=.52) line(c,x,-30,x+26*cos(a),-30+26*sin(a),'#455059',3)
      oval(c,x,-30,8,8,'#907258')
    }
    oval(c,-13,-90,9,10,'#fff6db')
  })
  const mist=sheet.meetingVapour ||= sheet(640,330,c=>{
    const r=seedRandom(85)
    for(let i=0;i<240;i++)
      aura(c,320+(r()-r())*210,165+(r()-r())*96,36+r()*81,17+r()*60,
        i%4?'#e3e8e7':'#8199aa',.08+r()*.22)
  })
  function steam(x,y,s,opacity){
    ctx.save()
    ctx.globalAlpha=opacity
    ctx.drawImage(mist,x-320*s,y-165*s,640*s,330*s)
    ctx.restore()
  }

  // 近景的两次切入分别沿着袖口和脚下的水纹移动。
  ctx.save()
  ctx.lineCap=ctx.lineJoin='round'
  ctx.translate(640,360)
  if(t<.76){
    ctx.scale(1.39,1.39)
    ctx.translate(-577-67*ease(0,.9),-397)
  }else if(t<1.52){
    ctx.scale(2.64,2.64)
    ctx.translate(-902,-301-16*grip)
  }else if(t<2.28){
    ctx.scale(3.05,3.05)
    ctx.translate(-338,-570+52*ease(1.7,2.28))
  }else{
    const zoom=1+.34*(1-ease(2.28,4.74))
    ctx.scale(zoom,zoom)
    ctx.translate(-640,-360+74*(1-ease(2.28,4.74)))
  }
  ground(ctx)
  const engine=440+t*146
  place(ctx,engine,419,0,1,c=>{
    train(c)
    line(c,-287+14*cos(t*5),-28+14*sin(t*5),-34+14*cos(t*5),-28+14*sin(t*5),'#988a78',6)
    aura(c,-9,-90,86,78,'#ffbd62')
  })
  for(let i=0;i<9;i++){
    const age=(i/9+t*.64)%1
    steam(engine-58-age*335,247-132*age,.25+age,.84*(1-age))
  }
  steam(506+72*t,381,1.84,.48)
  steam(724-32*t,423,1.16,.33)

  // 湿布裹腿，鞋底陷入泥水，涟漪沿着碎冰展开。
  const boot=plate('meeting-boot',-37,-145,121,151,3,c=>{
    cloth(c,'M-28 -140L22 -140 26 -96 16 -81 22 -64 18 -41Q29 -24 55 -20Q74 -19 71 -5L52 0H-25L-29 -19 -21 -45 -28 -60 -22 -76Z',
      -30,104,[night,'#514436','#241f21','#946749'],145,-142)
    for(let j=0;j<7;j++){
      place(c,0,-90+j*11,j%2?.21:-.24,1,c=>{
        path(c,'M-25 -5Q-5 2 23 -6L24 5Q-3 13 -24 6Z',grad(c,-25,0,24,0,night,'#736758','#342c29','#b4906b'))
        ink(c,'M-21 4Q1 10 21 3','#d3b68b85')
      })
    }
    ink(c,'M-26 -6Q18 1 70 -7',night,6)
    ink(c,'M20 -37Q32 -22 57 -20M6 -19L19 -25 29 -12','#d7ad75',1.6)
    for(let i=0;i<220;i++){
      const x=random()*90-23
      oval(c,x,-4-random()*(x>23?12:24),random()*3,random()*2,i%4?'#453227cf':snow)
    }
  })
  place(ctx,308,0,0,1,c=>{
    place(c,-26,636,0,1,boot)
    place(c,28,646-11*(1-settle),.08*(1-settle),1,boot)
    if(t>1.84){
      c.save()
      c.globalAlpha=1-ease(1.9,2.4)
      c.strokeStyle=snow
      c.beginPath()
      c.ellipse(64,647,23+(t-1.84)*185,3+(t-1.84)*21,0,0,6.28)
      c.stroke()
      c.restore()
    }
    place(c,0,3*settle+sin(t*4),0,1,plate('meeting-paul',-192,145,325,409,2,c=>{
      cloth(c,'M-35 249L19 253 24 272Q66 283 60 331L48 385 68 528 21 537 11 507 8 540 -74 534 -56 391Q-91 291 -42 279Z',
        -74,143,[night,'#383839','#695b4c','#493e37','#bb9369'])
      path(c,'M-40 254L14 287 33 265 47 298 30 374 -28 310 -17 302 -53 282Z','#29282b','#947751')
      ink(c,'M30 374L23 510M-54 414L-14 408M-61 505L-51 450 -17 459 -23 517Z','#a28a6999',2)
      for(let y=356;y<503;y+=37) oval(c,34,y,4,5,night)
      // 铁锹的卷边和磨亮的中脊。
      place(c,-32,278,.43,1,c=>{
        path(c,'M-147 -33Q-104 -43 -71 -27L-70 26Q-117 40 -147 25Z',grad(c,0,-34,0,33,'#e3d2b1','#4d5860',night,'#65707a'),'#b19675')
        line(c,-121,0,152,0,'#422818',12)
        line(c,-121,-4,152,-4,'#bf8951',3)
      })
      cloth(c,'M-33 287Q-66 278 -70 332L-67 393Q-61 423 -31 404L76 333 55 299 -24 353Z',
        -71,149,[night,'#524c43','#3b3833','#93765b'])
      ink(c,'M-59 380L-13 352 -40 359M36 313L56 344M-57 399L-31 392','#cfad7b99',2)
      for(let i=0;i<4;i++) oval(c,58+i*6,309+i*3,5,12,grad(c,0,298,0,326,gold,'#ab6041','#462621'),.36)
      oval(c,60,315,13,5,'#aa6645',.66)
    }))
    place(c,6,224+4*settle,.18-.22*lift+.19*hush,.31,c=>{
      c.scale(-1,1)
      paul(c,0,0,1,0,pulse(3.33,.083),-.5+.66*pulse(2.74,.34),-.86)
      plate('meeting-cap',-126,-182,259,283,1,c=>{
        cloth(c,'M-109 -49Q-130 -177 1 -163Q118 -162 110 -39L94 72 47 89 41 -56Z',
          -123,240,['#e4af72','#685442','#322d2c',night],260,-170)
        cloth(c,'M-111 -37L-116 -92Q-48 -132 51 -102L49 -45Q-47 -67 -111 -37',
          -118,172,['#b99064','#58483a','#30292a'],99,-125)
      })(c)
    })
  })

  // 冬妮娅的手从袖筒里收回半寸，手套随之折起。
  place(ctx,954,0,0,1,c=>{
    plate('meeting-tonya',-112,222,216,440,2.7,c=>{
      for(const x of [-27,20]) place(c,x,645+x*.18,0,1,c=>{
        path(c,'M-19 -125H22L13 -26 17 0H0L-4 -9Q-30 4 -61 -4Q-64 -15 -47 -17L-15 -35Z',
          grad(c,-21,0,18,0,'#916143','#301e1d',night),'#936b46')
        ink(c,'M-53 -15L-38 -19M-15 -34L5 -27','#deae72',2)
      })
      cloth(c,'M-21 251H25L31 271Q72 281 58 328L40 389Q43 452 83 563Q8 593 -91 563L-48 391Q-78 305 -35 279Z',
        -91,176,['#f2c387','#a46542','#723b30','#472831',night])
      path(c,'M-26 280L-42 386 17 309 3 305 31 273Z','#ad704b','#efb77a')
      ink(c,'M-40 388L-54 558M-12 426L47 418M-30 411L-14 537M24 436L55 557','#fac78177',2)
      for(let y=367;y<533;y+=39) oval(c,-29,y,4,5,grad(c,-33,y,-25,y,gold,'#47252a'))
      cloth(c,'M-39 258Q4 288 32 244L43 278Q26 302 -38 306L-50 291Z',
        -50,94,['#fff1c6','#e5cea2','#916c53'],69,244)
      ink(c,'M-42 280Q-15 300 36 269M-39 288Q-13 302 8 291','#ad8668',2)
    })(c)
    place(c,-7,234+4*hush,.14-.18*ease(.96,1.46)+.27*hush,.99,c=>{
      plate('meeting-profile',-41,-58,99,102,3,c=>{
        oval(c,33,-10,19,23,'#462721')
        path(c,'M-29 -22Q-33 -10 -28 0L-36 12 -30 14 -27 24Q-24 37 -17 35Q1 32 15 14L27 -20Z',
          grad(c,-32,0,18,10,'#fff0c4','#f1b179','#b56b50','#623236'),'#965035')
        aura(c,-8,10,18,11,'#cf5245',.61)
        ink(c,'M-34 11L-30 13 -26 12M-24 27L-20 29','#9b503c')
        cloth(c,'M-31 -12C-43 -46 12 -60 29 -29Q42 -8 19 19L14 14Q24 -4 10 0L6 10Q8 -11 -9 -26Q-14 -17 -31 -12Z',
          -38,78,[gold,'#ac6537','#673923','#331e21'],73,-50)
        for(let i=0;i<11;i++)
          ink(c,`M-30 ${-15-i*1.4}Q${-9+i} ${-25-i*3} 7 -19T30 -7`,'#ffb96062',.8)
        path(c,'M-39 -30Q-22 -65 17 -51L37 -28Q2 -40 -39 -24Z',
          grad(c,-37,0,38,0,'#f3c48b','#854536','#331f24'),'#efae69')
        oval(c,15,12,2.3,3,'#fff3bb')
      })(c)
      for(const x of [-26,-10]) place(c,x,0,-.08,x===-26?.63:1,c=>{
        aura(c,1,-3,10,8,'#7a3228',.58)
        ink(c,'M-7 -6Q-1 -11 8 -6','#582920',1.6)
        const open=1-pulse(1.14,.079)-.86*hush
        oval(c,0,0,6,3*open,'#ffecd4')
        oval(c,-2+2*hush,0,2.6,3*open,'#243039')
        oval(c,-3,-open,.76,.76*open,'#fff9d7')
        ink(c,`M-6 1Q0 ${2-7*open} 8 -2`,'#301921',1.55)
      })
      oval(c,-22,20,6,2.3,'#ac4840',-.1)
      oval(c,-22,20,6,.48+1.1*(pulse(1.3,.12)+pulse(2.89,.14)),'#612827',-.1)
    })
    place(c,37,294,-grip*.085,1,c=>{
      plate('meeting-sleeve',-107,-17,143,148,3,c=>{
        cloth(c,'M-18 21Q-13 -26 13 -5Q28 4 28 82Q29 107 12 111L-80 121 -93 84 -19 68Z',
          -94,124,['#cc8454','#914d39','#683932','#251d27'],141,-11)
        ink(c,'M-78 81L-65 118M-74 79L-61 117M-18 68L11 74 -5 66','#e8ac7299',2)
      })(c)
      place(c,-94,98,.17+.27*grip,1,c=>{
        for(let i=0;i<4;i++){
          const x=i*6-12
          line(c,x,6,x-4,55-i*i,'#44211e',8)
          line(c,x-2,8,x-6,54-i*i,'#ac7146',1.4)
        }
        path(c,'M-23 -24L16 -18 10 27 -18 29Z',grad(c,-22,0,17,0,'#ac7047','#512a23',night))
      })
      for(let i=0;i<4;i++) oval(c,-94-i*2+grip*4,107-i*5,14-3*grip,3.7,
        grad(c,-110,0,-85,0,'#ffd29b','#c77852','#764032'),.18)
      oval(c,-92,90+grip*5,13,4,'#f0b480',-.48)
    })
  })
  // 两口白气先后散在对方够不到的地方。
  for(const side of [-1,1]){
    const age=(t*.87+(side===1 ? .72 : .26))%1
    const x=side===1?336:915
    steam(x+side*54*age,245-19*age,.047+.22*age,.38*sin(Math.PI*age))
  }
  steam(652,394,1.12+1.04*hush,.13+.56*hush)
  steam(502+130*t,349,3.7,1-ease(0,.71))
  steam(867+149*t,290,2.6,1-ease(.09,.76))

  // 拉远时檐下的旧站牌落进画面，金粉沿字迹亮起。
  if(t>=2.28){
    place(ctx,640,96-8*(1-ease(2.28,3.15)),-.024,1,c=>{
      plate('meeting-board',-360,-180,720,252,1.5,c=>{
        for(const x of [-296,296]) line(c,x,-180,x,-50,night,8)
        cloth(c,'M-353 -67H353V67H-353Z',-353,706,['#413732',night,'#172636','#554234'],136,-67)
        for(let i=0;i<270;i++){
          const x=random()*655-349,y=random()*128-64
          line(c,x,y,Math.min(349,x+random()*213),y+1,'#ffcf8420',random())
        }
        ink(c,'M-346 -59H346V59H-346Z','#ac8956',1.6)
        for(let x of [-332,332]) for(let y of [-47,47]) oval(c,x,y,4,4,'#b9935f')
      })(c)
      shotLines.forEach((row,j)=>{
        const chars=Array.from(row)
        const sizes=chars.map(ch=>'初恋无话可说'.includes(ch)?49:36)
        let x=-sizes.reduce((a,b)=>a+b,0)/2
        chars.forEach((ch,i)=>{
          const size=sizes[i],at=2.38+.54*j+i*.042
          const f=ease(at,at+.16)
          letter(c,ch,x+size/2,j*55-27+4*(1-f),size,size>36?gold:'#efe7d5',.017*sin(i),f)
          x+=size
        })
      })
    })
  }
  ctx.restore()
}
