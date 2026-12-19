function drawShot(ctx,t) {
  const {grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const push=ease(0,2.28), rise=ease(2.28,5.22), dawn=ease(.76,4.56)
  const release=ease(.76,2.28), drop=ease(1.1,2.85)
  const gold='#ffda91'
  const sky=sheet.lastDawn ||= sheet(1440,800,c=>{
    const r=seedRandom(271)
    box(c,0,0,1440,800,grad(c,0,0,0,505,'#143959','#397aa2','#8fb9ca','#f9d79f','#e69056'))
    for(let i=0;i<530;i++){
      const x=r()*1440,y=r()*435
      aura(c,x,y,20+r()*224,2+r()**3*35,i%3?'#fff2cd':'#235075',r()*.095,-.13+x*.00009)
    }
    for(let i=0;i<180;i++){
      const x=r()*1440,y=423-50*Math.cos(x/85)+r()*22
      aura(c,x,y,14+r()*97,2+r()*10,'#ffecd0',.21,-.035)
    }
  })
  const city=sheet.lastCity ||= sheet(1440,550,c=>{
    const r=seedRandom(279)
    for(let j=0;j<3;j++){
      for(let x=0;x<1440;){
        const w=11+r()*47,h=14+r()**3*87,y=466+j*24-h
        const wall=['#788da1','#4b657e','#253b55'][j]
        box(c,x,y,w,h+40,grad(c,x,y,x+w,y,wall,wall,'#aa9379'))
        box(c,x+3,y-4,w*.57,5,wall)
        if(r()<.33) line(c,x+9,y,x+9,y-r()*26,wall,1.4)
        for(let v=y+5;v<y+h;v+=7)
          for(let u=x+3;u<x+w-4;u+=6)
            box(c,u,v,3,4,r()<.094?'#ffdc9399':'#162d422e')
        x+=w-1
      }
      box(c,0,352,1440,196,grad(c,0,356,0,496,'#bcccd800','#d5c8b679','#aec4d2ba'))
    }
    aura(c,1050,455,410,135,'#ffd59a',.88)
  })
  const terrace=sheet.lastRoof ||= sheet(1440,330,c=>{
    const r=seedRandom(277)
    box(c,0,0,1440,330,grad(c,0,0,0,280,'#ba986e','#867661','#3b4550','#131e31'))
    aura(c,1020,44,509,187,'#ffdb90',.84)
    for(let i=-5;i<=5;i++) line(c,1030+i*102,0,980+i*418,330,'#1c233660',1.6)
    for(const y of [15,50,116,236]) {
      line(c,0,y,1440,y,'#25233488',2)
      line(c,0,y+2,1440,y+2,'#ffd89755')
    }
    for(let i=0;i<9000;i++){
      const x=r()*1440,y=r()*320
      line(c,x,y,x+1+r()**4*42,y+r(),i%3?'#17233326':'#fff2b838',r()*1.6)
    }
    box(c,0,0,1440,2,'#ffe3af')
  })

  ctx.save()
  ctx.lineJoin=ctx.lineCap='round'
  ctx.drawImage(sky,-80,-42+rise*33)
  const sunY=403-117*dawn+26*rise
  aura(ctx,975,sunY,490,332,'#ffcc70',.52+.42*dawn)
  aura(ctx,975,sunY,135,122,'#ffec9a')
  oval(ctx,975,sunY,36,36,'#fffbd8')
  aura(ctx,975,sunY+15,291,7,'#fff6d2',.7)
  for(let i=0;i<8;i++)
    aura(ctx,920+i*21-8*t,371+rise*25+Math.sin(i)*6,135,7+i,'#ffdfb1',.48)
  const horizon=rise*37-push*6
  ctx.drawImage(city,-80,horizon)
  for(let i=0;i<42;i++){
    const x=90+(i*277)%1170,y=429+Math.sin(i*21)*19+horizon
    aura(ctx,x,y,5,4,'#ffc270',1-dawn)
  }
  aura(ctx,980,432+horizon,435,110,'#ffdfab',.49)
  box(ctx,0,0,1280,720,`rgba(44,70,99,${.5*(1-dawn)})`)

  // 腰背先松开，肩线外展，后领顺着背脊滚落，衣摆触地后摊开。
  ctx.save()
  ctx.translate(753-12*push,565+18*push+25*rise)
  const zoom=.93+.235*push-.29*rise
  ctx.scale(zoom,zoom)
  ctx.drawImage(terrace,-815,-88,1560,385)
  path(ctx,'M-43 -3L32 -6 -233 236 -488 236Z',grad(ctx,0,0,-260,195,'#172238c9','#101f3000'))
  aura(ctx,0,0,94,12,'#0d1523')
  for(const s of [-1,1]){
    ctx.save()
    ctx.scale(s,1)
    path(ctx,'M-6 -153L31 -154 Q38 -119 30 -84L33 -75 30 -71 36 -19 32 -12 38 -7 37 0 14 0 13 -7 15 -14 10 -23 12 -33 6 -74 -3 -122Z',
      grad(ctx,4,0,37,0,'#0c1523','#27374a','#142032',s>0?'#b28253':'#425465'))
    path(ctx,'M12 -23L31 -53 15 -29 30 -25 14 -25 30 -17 16 -18Z M8 -88L29 -77 12 -82Z','#0c1626bb')
    path(ctx,'M14 -13Q27 -17 35 -12L43 -6 43 -1 13 0Z','#121726','#654a37')
    line(ctx,16,-4,39,-4,'#bb8b60',.8)
    ctx.restore()
  }
  const lift=ease(1.52,3.48)
  ctx.save()
  ctx.translate(0,-246-6*lift)
  path(ctx,'M-13 -24L-14 0 -26 9 15 16 23 5 13 -3 14 -30Z',grad(ctx,-8,0,16,0,'#251f26','#744539','#ffbf73'))
  place(ctx,1,-33-4*lift,-.17*lift,1,c=>{
    path(c,'M-18 -4Q-16 24 4 22L17 18 20 10 24 8 21 1 21 -9Z','#98573e',gold,1.2)
    path(c,'M-15 20Q-15 13 -21 10L-19 9Q-26 4 -23 -10L-27 -6Q-22 -20 -14 -20L-20 -22Q-11 -24 -4 -29L-6 -25Q4 -30 16 -23L13 -27Q24 -22 24 -13L28 -16 23 -6 20 2Q15 -3 15 6L10 13 6 18 4 15 1 20 -3 17 -8 21Z',
      grad(c,-18,3,24,-13,'#111827','#282327','#58382c','#b97740'), '#da9b54',.7)
    for(let i=0;i<16;i++){
      const x=i*2-16
      ink(c,`M${x-6} -10q8 -19 18 -11`,i%3?'#eab06b36':'#27192073',1.1)
    }
    ink(c,'M16 -22Q24 -18 22 -9M16 5Q21 -4 19 7L16 10',gold,1.3)
  })
  for(const s of [-1,1]){
    ctx.save()
    ctx.scale(s,1)
    ctx.translate(34,13-3*release)
    ctx.rotate(.08-.23*release-.07*Math.sin(Math.PI*release))
    path(ctx,'M-4 88L7 89Q14 104 11 112L8 118 4 117 1 110 -3 104Z',grad(ctx,1,0,12,0,'#382b2b','#a76b48',gold))
    path(ctx,'M-14 0Q10 -10 15 8L15 39 19 50 16 54 18 59 12 88 13 95 -5 96 -6 82 -9 67 -12 54Z',
      grad(ctx,-9,0,19,0,'#172437','#425669','#859099',s>0?'#ffe6a7':'#998d79'))
    ink(ctx,'M-6 47L14 54 -3 54 9 62M-4 87L12 86','#17273898',2)
    ctx.restore()
  }
  path(ctx,'M-16 -3Q0 2 15 -4L18 1 42 9Q32 32 34 57L30 82 34 89 31 93 34 103Q3 109 -35 102L-32 94 -37 90 -32 77 -38 41 -43 10 -17 1Z',
    grad(ctx,-38,50,37,36,'#697782','#263747','#475c6c','#79848a','#ffcf86'))
  path(ctx,'M-37 17L-15 83 -31 62 -21 87 13 92 -27 94 22 100 -32 99 -31 79Z M31 36L11 87 29 72 16 78Z','#18263a93')
  ink(ctx,'M-16 2Q0 8 17 1L42 9M-33 22Q0 30 35 21','#efd09599',1.4)
  ctx.restore()

  const fall=246*drop
  aura(ctx,-65*drop,1,145,13,'#101827',drop)
  ctx.save()
  ctx.translate(-77*drop,-247+fall)
  ctx.transform(1,0,-.12-.23*release,1-.945*drop,0,0)
  ctx.scale(1+.51*drop,1)
  path(ctx,'M-19 -3Q0 -9 21 -4L48 9Q59 25 56 60L69 126 58 132 49 108Q46 144 68 181C45 199 17 176 -6 195Q-37 206 -85 186L-67 154 -92 158Q-52 94 -55 37L-50 13Z',
    grad(ctx,-65,30,57,51,'#131f31','#515768','#212b38','#121c29','#394352','#806d59'), '#cc9a65',1.3)
  path(ctx,'M-51 16Q-16 36 46 14L18 24 -4 112 -8 64 -37 181 -26 68 -70 183 -42 94Z M29 55L45 178 25 164Z','#0c17278a')
  ink(ctx,'M-47 12Q-7 41 46 11M-1 27L-22 184M43 23L51 109','#89919970',2)
  path(ctx,'M-28 -4Q-3 -11 25 -6L35 12Q3 6 -37 13Z','#343947','#8e8271')
  ctx.restore()
  const gather=ease(2.43,3.04)
  if(gather>0){
    ctx.save()
    ctx.globalAlpha=gather
    ctx.translate(-77,9)
    ctx.scale(1,1+Math.sin(gather*Math.PI)*.32)
    path(ctx,'M-152 2Q-146 -6 -119 -4L-93 -11Q-78 -23 -43 -14Q-22 -27 -2 -20L25 -10Q56 -17 76 -5L94 -2Q90 7 67 6L22 9Q-34 4 -56 10L-109 6Z',
      grad(ctx,0,-22,0,9,'#8c795e','#394151','#1d2637','#0d1724'))
    path(ctx,'M-128 2Q-80 -3 -71 -11L-86 0 -22 -8 -54 5Z M-36 -16Q-7 -18 31 1L-16 -10Z','#131e30')
    ink(ctx,'M-77 -12Q-51 -18 -27 -11M-41 -15Q-18 -29 5 -16M26 -10Q53 -17 74 -5','#ecb97b',1.3)
    ctx.restore()
  }
  for(let i=0;i<5;i++){
    const p=ease(.78+i*.245,3.42+i*.37)
    const phase=i*2+p*8
    const x=(i===0||i===3?-1:1)*(29+(139+i*42)*p+17*Math.sin(phase)*p)
    place(ctx,x,(-220+i*19)*(1-p)+4*p-25*Math.sin(p*Math.PI*2),Math.sin(phase)*1.2*(1-p),1,c=>{
      c.scale(1,(.22+.78*Math.abs(Math.cos(phase)))*(1-.84*p))
      path(c,'M-17 -10Q0 -6 16 -11L19 9Q7 15 -16 8Z',grad(c,-15,0,19,0,'#b78d64','#fff7d6','#eac593'),gold,.8)
      for(let j=0;j<3;j++) line(c,-11,-4+j*4,j===2?3:11,-4+j*4,'#70574a88')
    })
  }
  ctx.restore()

  // 敞开的窗扇映着室内蓝影，题字随玻璃的斜边一同移动。
  const windowPane=sheet.lastWindow ||= sheet(650,910,c=>{
    const r=seedRandom(208)
    box(c,0,0,630,910,grad(c,0,560,589,182,'#061323','#102337','#19354fea','#3d5969ed'))
    for(let i=0;i<150;i++){
      const x=r()*720
      line(c,x,0,x-315,900,'#b8e5fa08',1+r()**4*29)
    }
    aura(c,563,580,244,382,'#d19955',.23)
    for(const x of [58,595]){
      box(c,x,0,52,910,grad(c,x,0,x+52,0,'#1c1a21','#754b32','#352525','#885530','#191b24','#c88a4c'))
      for(let i=0;i<250;i++){
        const u=x+r()*52,y=r()*910
        line(c,u,y,u+r()*2,y+r()*190,i%2?'#150f1d55':'#f7b36636',r()*2)
      }
      line(c,x+51,0,x+51,910,gold,2)
    }
    c.translate(0,113)
    box(c,594,468,20,77,grad(c,594,0,614,0,'#291d1a','#ad7c49','#543725'))
    for(const y of [474,539]) oval(c,604,y,3,3,'#211d20')
    path(c,'M609 505Q605 513 575 513L549 519Q537 512 548 506L580 504 605 496Z',
      grad(c,0,501,0,517,'#eab468','#88532e','#211c20'), '#a16b38')
  })
  ctx.save()
  ctx.translate(-60-29*push+14*rise,-80+14*rise)
  ctx.transform(1,-.069,0,1,0,0)
  ctx.drawImage(windowPane,0,0)
  const [a,b]=shotLines
  const rows=[a.slice(0,5),a.slice(5),b.slice(0,8),b.slice(8)]
  rows.forEach((row,j)=>{
    let x=[151,134,158,149][j]
    const y=[241,317,429,520][j]
    for(const [i,ch] of [...row].entries()){
      const strong=[i===3,i===6||i===7,i===5||i===6,i>=3&&i<=6][j]
      const size=strong?[64,46,54,64][j]:[43,34,41,42][j]
      const appear=ease([0,.48,1.71,2.66][j]+i*.1,[.32,.8,2.03,2.98][j]+i*.1)
      const u=x+size/2,v=y+8*(1-appear)
      letter(ctx,ch,u+1,v+2,size,'#091626',0,appear)
      letter(ctx,ch,u,v,size,strong?gold:'#ffefd4',0,appear)
      x+=size+1
    }
  })
  ctx.globalAlpha=ease(3.04,3.8)
  path(ctx,'M280 565Q380 549 536 566Q417 555 280 565','#ffce78')
  ctx.restore()
  const jamb=1230+42*push-25*rise
  box(ctx,jamb,0,76,720,grad(ctx,jamb,0,jamb+65,0,gold,'#573726','#171622','#8f5931','#171526'))

  // 掠过书脊，金箔与弯曲的刨屑先后接住朝阳。
  const sill=sheet.lastSill ||= sheet(1480,290,c=>{
    const r=seedRandom(532)
    path(c,'M0 111L1480 63V290H0Z',grad(c,0,94,0,214,'#f5b866','#855031','#372421','#101421'))
    for(let i=0;i<520;i++){
      const x=r()*1480,y=111-x*.032+r()*129
      line(c,x,y,x+210*r(),y-3,i%3?'#21172749':'#ffda9e38',r()*2)
    }
    aura(c,370,178,346,46,'#080c18')
    c.save()
    c.transform(1,.074,-.64,.53,253,5)
    path(c,'M0 0H295L327 224 29 224Q-7 211 0 166Z','#511d1b','#a45131',3)
    path(c,'M290 5L325 65V214H27L6 164Z',grad(c,0,163,0,219,'#59301f','#edbe78','#75442c','#d5924a'))
    for(let i=0;i<32;i++){
      const y=167+r()*46
      line(c,35,y,279+(y-165)*.64,y,i%2?'#f9d18a77':'#421d19aa',1.3)
    }
    const cover=path(c,'M0 0H295V166H0Q-9 167 0 0Z',grad(c,0,0,268,130,'#63241b','#ac4123','#631719','#350e18'),'#e79b56',3)
    tooth(c,cover,0,0,295,167,5300,291,'#ffbc6377','#2c11154a')
    for(const k of [8,13]) ink(c,`M${24+k} ${k}H${295-k}V${166-k}H${24+k}Z`,gold,1.4)
    for(const [j,row] of ['钢铁','是怎样炼成的'].entries())
      Array.from(row).forEach((ch,i)=>letter(c,ch,159+(i-(row.length-1)/2)*(j?31:58),j?112:58,j?26:51,gold))
    path(c,'M0 0H24V164L50 222H26Q-4 200 -3 165Z',grad(c,0,0,30,0,'#41111b','#cf6c37','#712317','#2c1019'))
    c.restore()
    for(let i=0;i<27;i++){
      const x=469+r()*190,y=104+r()*68
      place(c,x,y,r()-.5,.18+r()**2,c=>{
        oval(c,0,4,22,4,'#1c1621a6')
        path(c,'M-18 2Q-5 -12 6 -6T21 -3L17 2Q12 6 4 0T-18 6Z',grad(c,-15,0,18,0,'#304156','#d4f0ff','#536171','#ffecb3','#1a2739'),'#f3d396',.7)
      })
    }
  })
  ctx.save()
  ctx.translate(-45-98*push+56*rise,495+130*push-69*rise)
  ctx.scale(1+.15*push-.12*rise,1+.15*push-.12*rise)
  ctx.drawImage(sill,0,0)
  aura(ctx,415,51,285,48,'#ffcd74',.32,-.49)
  aura(ctx,543,129,43,8,'#fff6cf',.2+.8*Math.sin(4*t)**8)
  ctx.restore()
  ctx.restore()
}
