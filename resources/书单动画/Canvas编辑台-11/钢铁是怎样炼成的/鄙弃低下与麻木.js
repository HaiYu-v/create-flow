function drawShot(ctx,t) {
  const {plate,grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const advance=ease(-.45,3.8), lower=ease(.76,3.8)
  const zoom=1+advance*.53+lower*.72
  const axis=818, horizon=293

  // 石拱的内沿接住一线暖光，柱脚也是倒影的折返点。
  const arcade=plate('silentArcade',-14,-330,1690,810,1.35,c=>{
    const rand=seedRandom(191)
    box(c,-14,-330,1690,810,grad(c,0,-20,0,405,'#081220','#334958','#91a8ae','#152433'))
    aura(c,axis,258,196,301,'#d4e2e0',.67)
    for(const side of [-1,1]) {
      c.save()
      c.translate(axis,horizon)
      c.scale(side,1)
      for(const k of [.08,.124,.19,.293,.45,.69,1.06,1.63,2.5]) {
        place(c,0,0,0,k,p=>{
          p.globalAlpha*=Math.min(1,.3+1.24*k)
          path(p,'M0 -398 Q229 -391 266 -167 L270 138 419 215V-760H0Z',
            grad(p,231,-287,353,37,'#111e2b','#374659','#0b1421'))
          ink(p,'M0 -399 Q233 -390 268 -166','#cbbda593',5)
          ink(p,'M0 -428 Q261 -417 297 -168','#030d1988',19)
          for(let j=1;j<9;j++) {
            const a=j*.164
            line(p,274*Math.sin(a),-140-255*Math.cos(a),365*Math.sin(a),-140-352*Math.cos(a),'#0a141e91',3)
          }
          const shaft=path(p,'M254 -184H353L359 130H249Z',
            grad(p,249,0,357,0,'#9d9481','#53626a','#263b4b','#0b1828','#141f2a'))
          tooth(p,shaft,247,-184,114,315,1900,379,'#e4d8b330','#02091c50',2.9)
          for(let j=0;j<5;j++){
            const x=259+j*17
            line(p,x,-164,x-3,117,'#0c182558',8)
            line(p,x+5,-164,x+2,117,'#c7d1c635',1.6)
          }
          for(const [y,w,h] of [[-195,148,17],[-177,126,10],[-166,114,7],[107,112,10],[118,127,14],[131,152,19]]) {
            box(p,302-w/2,y,w,h,grad(p,302-w/2,y,302+w/2,y,'#948c77','#394852','#0b1623','#1e2a33'))
            line(p,302-w/2,y,302+w/2,y,'#e6d0a986',2)
            line(p,302-w/2,y+h,302+w/2,y+h,'#061321',3)
          }
          for(let j=0;j<90;j++) {
            const x=252+rand()*101,y=rand()*255-157
            line(p,x,y,x+rand()*3,y+rand()*43,'#040c1933',rand()*3)
          }
        })
      }
      c.restore()
    }
  })

  // 灰雾里的旧呢大衣、压低的帽檐与没有焦点的眼睛。
  const figure=hat=>plate('silentPasser'+hat,-79,-368,165,375,1.4,c=>{
    const coat=path(c,'M-47 0L-43 -80 -60 -86 -53 -148Q-76 -152 -68 -183L-59 -251Q-57 -266 -26 -273L-20 -290 16 -295 26 -274Q52 -265 54 -250L67 -158 51 -147 57 -82 38 -76 42 -6 16 -4 5 -89 -8 -88 -15 -13 -5 -4 -5 0Z',
      grad(c,-58,-245,55,-208,'#101929','#2f4049','#172637','#0b1826','#45525a'))
    tooth(c,coat,-68,-259,138,179,1600,451,'#bde1ed23','#050c1945',1.6)
    path(c,'M-26 -272L-8 -249 12 -204 0 -248 24 -268 16 -294 -21 -291Z','#0a1724')
    ink(c,'M-21 -287L-37 -258 -21 -257 -29 -247 9 -200 21 -109M19 -284L35 -261 24 -257 31 -248 13 -211M-43 -233L-38 -178 -51 -115','#69808b66',3)
    const face=path(c,'M-22 -297Q-34 -328 -14 -342Q14 -360 27 -330L25 -317 32 -305 26 -303 23 -287 14 -281 -5 -285Z',
      grad(c,-20,-309,30,-317,'#091625','#263541','#677177','#b59b7a'))
    tooth(c,face,-22,-340,54,60,260,25,'#e9c88d34','#19212e80')
    path(c,'M-20 -297Q-44 -326 -18 -346Q7 -361 27 -333L6 -329 -6 -308 -9 -317 -15 -313Z','#101c28')
    path(c,'M2 -318L21 -318 14 -311 7 -311ZM6 -302L19 -300 13 -290Z','#142334aa')
    ink(c,'M15 -295L24 -294M8 -314L17 -314','#0e1a28',2)
    if(hat) path(c,'M-33 -329L-30 -346Q-7 -362 23 -346L30 -333 48 -326Q29 -320 -28 -323Z','#172532','#546067',1.7)
    ink(c,'M26 -319L32 -305 26 -303M25 -273Q52 -265 54 -250L64 -185','#ffce857d',2)
  })
  const ghost=hat=>plate('silentGhost'+hat,-89,-378,185,395,1.2,c=>{
    c.filter='blur(2.6px)'
    figure(hat)(c)
  })
  const mist=plate('silentVapour',-490,-117,980,234,1,c=>{
    const rand=seedRandom(107)
    for(let j=0;j<107;j++)
      aura(c,rand()*676-338,rand()*111-55,37+rand()*128,10+rand()*49,j%5?'#b5ccd0':'#354d63',rand()*.104,-.12)
  })

  const pool=new Path2D('M512 505Q510 491 595 471L566 467Q608 449 687 447L673 441Q817 415 943 435Q1104 443 1090 467L1160 481 1107 492Q1185 520 1027 541L1084 544Q1040 559 960 558Q936 587 770 575L737 586 633 561Q492 555 557 533L482 528Z')
  const floor=plate('silentMirror',-12,292,1650,466,1.9,c=>{
    const rand=seedRandom(119)
    box(c,-12,292,1650,466,grad(c,0,292,0,650,'#899ca2','#3d505c','#263541','#0b1524'))
    for(let j=-9;j<=9;j++) line(c,axis,293,axis+j*336,737,'#0a1927ab',2)
    for(let y=309;y<715;y=293+(y-293)*1.49) {
      line(c,0,y,1620,y,'#091623ab',2)
      line(c,0,y+2,1620,y+2,'#aec1bd4d')
    }
    for(let j=0;j<5100;j++) {
      const x=rand()*1350+151,y=rand()*381+304
      line(c,x,y,x+rand()**3*51,y+rand()*2,j%3?'#060d1b42':'#f1dca527',rand()*2)
    }
    aura(c,839,490,330,111,'#ccdedb',.7)
    c.save()
    c.clip(pool)
    box(c,450,409,760,200,'#112131')
    c.save()
    c.translate(0,293*1.64)
    c.scale(1,-.64)
    c.globalAlpha=.84
    arcade(c)
    c.restore()
    box(c,470,409,740,200,grad(c,632,0,1044,0,'#061426ba','#41637a66','#f4fffdce','#69889865','#11203099'))
    aura(c,836,518,102,246,'#f4ffff',.9)
    for(let j=0;j<1370;j++){
      const x=rand()*681+480,y=rand()*169+421
      line(c,x,y,x+rand()**3*38,y+rand()-.5,j%2?'#d4ffff42':'#10223c3d',rand()*.9)
    }
    c.restore()
    c.strokeStyle='#c3e8ec7a'
    c.stroke(pool)
    for(let j=0;j<78;j++) {
      const x=rand()*610+531,y=rand()*119+451
      if(!c.isPointInPath(pool,(x+12)*1.9,(y-292)*1.9))
        oval(c,x,y,1+rand()*8,rand()*1.2,'#c3e2e66a')
    }
  })

  const rays=plate('silentShaft',613,-245,442,786,1,c=>{
    const rand=seedRandom(262)
    aura(c,836,121,210,473,'#ccedff',.5)
    for(let j=0;j<130;j++){
      const x=836+(rand()+rand()-1)*107
      box(c,x,-245,1+rand()*20,758,grad(c,x,-185,x,505,'#e0faff0e','#efffff09','#daefff00'))
    }
    aura(c,836,435,162,82,'#e7ffff',.46)
  })
  const relics=plate('silentSteel',691,428,320,151,3,c=>{
    aura(c,810,509,117,31,'#021123',.97,-.16)
    path(c,'M727 497L770 523 920 495 916 517 768 548 727 522Z',grad(c,0,498,0,546,'#071421ce','#384e6277','#7da4bb00'))
    const top=path(c,'M725 475L874 449 919 464 769 495Z',grad(c,723,472,895,442,'#869ea6','#dae7eb','#7291a0','#ffffff','#9dbbc8'),'#e6ffff',1)
    const edge=path(c,'M769 495L919 464 916 495 770 523Z',grad(c,834,480,840,511,'#d2e3eb','#627c93','#3f5365','#15293d','#091a2e'))
    const cut=path(c,'M725 475L769 495 770 523 727 498Z',grad(c,727,500,758,482,'#20354b','#93abb3','#e6d5b7','#415464'))
    tooth(c,top,725,449,195,47,4200,24,'#ffffffa3','#19304d66',-.19)
    tooth(c,edge,768,464,151,60,4700,17,'#bedcea65','#05162c77',-.2)
    tooth(c,cut,725,475,46,49,820,371,'#fffae084','#101c3270',.45)
    ink(c,'M725 475L769 495 919 464M769 495L770 522','#fbffff',1.2)
    ink(c,'M779 495L867 477M736 474L867 451','#daffffaa',.55)
    ink(c,'M712 497Q727 496 743 507M753 516Q767 525 788 520L854 508M902 499L929 493','#dcffffbd',.9)
    // 铅笔从断茬一直到石墨尖，倒影在六棱漆面下方错开。
    place(c,756,552,-.23,1,p=>{
      oval(p,106,11,111,7,'#0a1928ad')
      box(p,2,9,179,11,grad(p,0,9,0,20,'#c5803ba1','#d88f4200'))
      const wood=path(p,'M-9 -7L2 -4 -2 -2 4 0 -7 5 0 7 179 7 211 0 179 -7Z',
        grad(p,0,-7,0,7,'#ffe6a9','#d29258','#ffdc94','#7f452a','#321e21'))
      tooth(p,wood,0,-7,211,14,770,146,'#fffad870','#4929238a')
      path(p,'M4 -7H180L175 -4 180 0 174 3 179 7H0L11 3 5 0 12 -3Z',
        grad(p,0,-7,0,7,'#f8b14f','#a1391b','#69221a','#28181b'))
      line(p,8,-6.5,179,-6.5,'#fff5ae',1)
      line(p,12,-3,175,-3,'#f7bb6296',1.2)
      line(p,11,3,174,3,'#260d15',1)
      path(p,'M198 -2.9L212 0 198 2.8 196 0Z','#101c2a')
      line(p,198,-2,208,-.5,'#a9c6db',.8)
      path(p,'M-6 -1L6 -2 4 1 -7 1Z','#162029')
    })
  })

  ctx.save()
  ctx.translate(axis+17*lower,horizon-214*lower)
  ctx.scale(zoom,zoom)
  ctx.translate(-axis,-horizon)
  arcade(ctx)
  // 让地坪沿两排柱基退向消失点，保留廊柱在雾下的体积。
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(axis,292)
  ctx.lineTo(1180,477)
  ctx.lineTo(1638,477)
  ctx.lineTo(1638,753)
  ctx.lineTo(-10,753)
  ctx.lineTo(-10,477)
  ctx.lineTo(456,477)
  ctx.closePath()
  ctx.clip()
  floor(ctx)
  ctx.restore()
  for(const side of [-1,1]){
    for(const [i,k] of [.21,.29,.41,.56,.79,1.12,1.52].entries()){
      const depth=k*(1+.23*advance*k)
      const x=axis+side*(203+25*Math.sin(i*13+side)+11*t*k)*depth
      const y=horizon+157*depth
      ctx.save()
      ctx.translate(x,y)
      ctx.scale(-side*depth,depth*(.92+.08*Math.cos(i*4)))
      ctx.globalAlpha=Math.min(.89,.19+.69*k)
      oval(ctx,0,0,76,12,'#0a192778')
      ghost((i+side+1)%3!==0)(ctx)
      ctx.restore()
      if(i%2===1) place(ctx,x-side*24*t,y-54*depth,0,.84,mist)
    }
  }
  ctx.globalAlpha=.64+.36*ease(.76,1.52)
  rays(ctx)
  ctx.globalAlpha=1
  ctx.save()
  ctx.clip(pool)
  for(const beat of [2.28,3.8,4.56]){
    const age=t-beat
    if(age<0 || age>1.53) continue
    const x=beat===3.8?711:950,y=beat===3.8?529:477
    for(let j=0;j<3;j++){
      const r=(age-.095*j)*98
      if(r<=0) continue
      ctx.globalAlpha=(1-age/1.53)**2
      for(let m=0;m<2;m++){
        ctx.beginPath()
        ctx.ellipse(x,y+m,r,.21*r,0,0,Math.PI*2)
        ctx.strokeStyle=m?'#f0ffff':'#20425a'
        ctx.lineWidth=.87
        ctx.stroke()
      }
    }
    aura(ctx,x,y,21,4,'#ffffff',Math.exp(-age*11))
  }
  ctx.restore()
  relics(ctx)
  const gleam=ease(2.28,3.8)
  const shine=Math.sin(Math.PI*gleam)
  aura(ctx,769+150*gleam,495-31*gleam,54,2,'#ffffff',shine,-.204)
  aura(ctx,769+150*gleam,495-31*gleam,22,23,'#eeffff',shine*.8)
  for(const beat of [2.28,3.8,4.56]){
    const fall=(t-beat+.42)/.42
    if(fall<0 || fall>1) continue
    const x=beat===3.8?711:950,y=(beat===3.8?529:477)-382*(1-fall*fall)
    oval(ctx,x,y,1.8,5,'#eaffff')
    aura(ctx,x,y-8,6,19,'#e8ffff',.7)
  }
  ctx.restore()

  // 近处玄色碑柱，字随石面收分，凿痕的下缘透出金色。
  const stone=plate('silentInscription',-50,-45,575,820,1.3,c=>{
    const rand=seedRandom(57)
    const slab=path(c,'M-50 -42L457 -40 494 771H-50Z',grad(c,31,32,418,664,'#3f4444','#192838','#101c2a','#0b1422','#213246'))
    tooth(c,slab,-45,-35,551,808,31000,312,'#b5aa8942','#05091179',.5)
    for(let i=0;i<185;i++){
      const x=rand()*424,y=rand()*702
      line(c,x,y,x+rand()*9,y+rand()*154,'#acb8b914',rand()*2)
    }
    path(c,'M457 -40L486 -40 522 771 494 771Z',grad(c,465,58,498,56,'#dac18e','#5c5a52','#162636','#34424b'))
    ink(c,'M457 -40L494 771M449 -40L485 771','#f9d79f93',1.8)
    ink(c,'M402 -20L398 24 369 55 370 82 337 105M370 54L331 62M172 755L186 680 222 659 236 609','#060f1b97',2)
  })
  ctx.save()
  ctx.translate(-13*advance,12-25*lower)
  stone(ctx)
  ctx.transform(1,-.071,.033,1,34,29)
  const [first,last]=shotLines
  const split=first.indexOf('，')+1, pause=last.indexOf('，')+1
  const rows=[
    [first.slice(0,split),55,111,39,0],
    [first.slice(split),24,189,41,.76],
    [last.slice(0,pause),56,315,43,1.52],
    [last.slice(pause,pause+4),100,404,42,2.28],
    [last.slice(pause+4),27,510,52,3.04]
  ]
  for(const [row,left,y,size,beat] of rows){
    let x=left
    Array.from(row).forEach((ch,i)=>{
      const gold='鄙弃低下麻木'.includes(ch)
      const s=gold?size+17:size
      const alpha=ease(beat+.062*i,beat+.062*i+.27)
      const mid=x+s/2
      letter(ctx,ch,mid+1,y-2,s,'#050c14',0,alpha)
      letter(ctx,ch,mid,y,s,gold?'#ffd185':'#ece3cd',0,alpha)
      x+=s*1.035
    })
  }
  const trace=ease(3.12,3.8)
  ctx.beginPath()
  ctx.rect(25,546,342*trace,24)
  ctx.clip()
  path(ctx,'M32 567Q160 536 362 558Q166 542 32 567','#dca95f')
  ctx.restore()
}
