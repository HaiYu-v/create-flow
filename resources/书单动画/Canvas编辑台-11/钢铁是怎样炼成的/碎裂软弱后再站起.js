function drawShot(ctx,t) {
  const {grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const {sin,cos,atan2,hypot,sqrt}=Math
  const phase=(a,b)=>smooth01((t-a)/(b-a))
  const sweep=phase(-.28,1.64), open=phase(.93,3.84)
  const reveal=phase(.72,1.63)
  const brace=phase(.76,1.62), lift=phase(1.54,3.08), stand=phase(2.38,3.8)
  const breath=sin((t-3.8)*3)*stand
  const zoom=1+1.23*(1-sweep)+.17*(1-open)*(1-.81*reveal)
  ctx.translate(640,360)
  ctx.scale(zoom,zoom)
  ctx.translate(-640-140*(1-reveal)-42*sin(sweep*Math.PI),-360-48*(1-reveal)-105*(1-sweep))

  // 云隙、远山和岩台。晨光沿岩层的断面落进低处。
  sheet.dawnRock ||= sheet(1280,720,c=>{
    const rand=seedRandom(261)
    aura(c,939,333,520,381,'#ffc27b',.86)
    for(let i=0;i<210;i++){
      const x=rand()*1340, y=rand()*185-85+.00061*(x-929)**2
      aura(c,x,y,45+rand()*177,12+rand()*46,i%5?'#0c2139':'#cf9f7b',.24,-.11)
    }
    for(let j=0;j<4;j++){
      let d='M0 480'
      for(let x=0;x<1320;x+=18) {
        const y=360+j*31-Math.abs(x-918)*.27+sin(x*.021+j)*16+rand()*19
        d+='L'+x+' '+y
      }
      path(c,d+'V520H0Z',['#6b61619c','#474e59','#253747','#102334'][j],'#ffc78469',1.3)
    }
    aura(c,920,407,527,104,'#ffd298',.79)
    box(c,0,434,1280,286,grad(c,0,434,0,720,'#84776a','#42525b','#203347','#0b1725'))
    aura(c,896,476,383,142,'#ffcc7c',.82)
    for(let i=0;i<5600;i++){
      const x=rand()*1280, y=434+rand()*286, k=(y-390)/300
      const w=rand()**4*116*k+1
      line(c,x,y,x+w,y+rand()*k*4,i%4?'#06112043':'#ffdc963d',.4+rand()*3*k)
    }
    for(let i=0;i<32;i++){
      let x=rand()*1300, y=480+rand()*250
      for(let j=0;j<9;j++){
        const u=x+rand()*60-9, v=y+rand()*18-14
        line(c,x,y,u,v,'#08111fc2',1.9)
        line(c,x,y+1.6,u,v+1.6,'#e7b47c66',.87)
        x=u
        y=v
      }
    }
    // 题字所在的整面玄武岩，保留顶缘和侧面粗凿的斜刀痕。
    const slab=path(c,'M0 61L148 70 176 89 279 75 307 85 452 43 513 62 574 50 620 80 635 252 612 282 631 422 610 558 571 571 521 593 0 632Z',
      grad(c,310,44,373,611,'#545461','#192b40','#0b1a2e','#283847','#101b29'),'#d89b62',2)
    path(c,'M620 80L652 109 670 231 646 298 665 342 658 484 610 558 631 422 612 282 635 252Z',
      grad(c,614,285,667,284,'#35404c','#8e7254','#ffd785'))
    c.save()
    c.clip(slab)
    for(let i=0;i<1250;i++){
      const x=rand()*655, y=rand()*650
      line(c,x,y,x+rand()*31-21,y+rand()*136,i%3?'#020c1c18':'#a6c5cc0e',rand()*6)
    }
    tooth(c,slab,0,0,650,620,37000,17,'#e4c79933','#07102055',-.32)
    c.restore()
    ink(c,'M513 62L482 96 487 115 456 142M0 369L65 356 94 333 146 328M612 282L572 304 563 326 520 334','#050f1b',3)
    ink(c,'M8 370L65 358 94 335 146 329M611 285L573 306 565 327 521 335','#bb915c99',1)
  })
  ctx.drawImage(sheet.dawnRock,0,0)
  sheet.riftSun ||= sheet(640,608,c=>{
    const rand=seedRandom(26)
    for(let i=0;i<103;i++){
      const a=(rand()+rand()-1)*144, w=1+rand()*26
      path(c,`M${320+a} 0h${w}L${320+2*a+w*2} 564H${320+2*a}Z`,
        grad(c,0,0,0,564,'#fff7c51b','#ffdb9512','#ffc26600'))
    }
    aura(c,320,345,253,302,'#fff1af',.84)
    aura(c,320,530,318,66,'#ffcd70',.93)
  })
  ctx.save()
  ctx.globalAlpha=.23+.57*phase(.52,2.28)+.2*stand
  ctx.drawImage(sheet.riftSun,624-22*lift,0)
  ctx.restore()

  // 在同一张透明底上画出身体与衣褶，再把轮廓沿岩面投向镜头。
  const body=sheet.riftMan ||= sheet(520,580,()=>{})
  const c=body.getContext('2d')
  c.clearRect(0,0,520,580)
  c.save()
  c.translate(-600,0)
  c.lineJoin=c.lineCap='round'
  const hip=[944-36*brace-22*lift+22*stand,454-12*brace-61*lift-38*stand]
  const tilt=-1.18+.29*brace+.55*lift+.37*stand+.013*breath
  const shoulder=[hip[0]+108*sin(tilt),hip[1]-108*cos(tilt)+breath]
  // 局部纵轴从关节指向下一关节，靴面、袖口随骨架旋转。
  function cloth(a,b,r,s,boot=false){
    const h=hypot(b[0]-a[0],b[1]-a[1])
    place(c,...a,atan2(a[0]-b[0],b[1]-a[1]),1,()=>{
      c.scale(1,h/100)
      const weave=grad(c,-r,0,r,3,'#f8bd6b',boot?'#523a2e':'#64615a','#293342','#101a2a','#34404a','#c69257')
      path(c,`M${-r} 2Q0 -27 ${r} 1L${r+2} 34 ${s} 80 ${s+3} 86 ${s} 99Q0 116 ${-s} 100L${-s-2} 90 ${-s} 85Q${-r-5} 49 ${-r} 2`,weave)
      path(c,`M${-r} 31L${s-3} 68 -5 60 ${s} 83 ${-s} 69 4 70Z`,'#07122370')
      ink(c,`M${-s} 82L5 88 ${s} 84M${-r+3} 7L${-s+2} 61`,'#ffe2a685',1.2)
      if(boot) box(c,-r,7,2*r,6,grad(c,-r,0,r,0,'#d99c5b','#382924','#0d131f'))
    })
  }
  function joint(a,b,length,side){
    const dx=b[0]-a[0],dy=b[1]-a[1],d=hypot(dx,dy)
    const k=side*sqrt(Math.max(0,length*length-d*d/4))/d
    return [a[0]+dx/2-dy*k,a[1]+dy/2+dx*k]
  }
  function leg(ankle){
    const knee=joint(hip,ankle,104,1)
    cloth(knee,ankle,17,12,true)
    place(c,...ankle,0,1,()=>{
      path(c,'M-12 -10Q-12 1 -33 6Q-45 7 -43 17L-13 18 -3 15 0 18H14L12 -9Z',
        grad(c,0,-8,0,18,'#111a27','#513c33','#111320','#070c15'))
      ink(c,'M-42 11Q-40 7 -28 6L-14 0M-42 15L-17 16','#d5a56a',1.4)
    })
    cloth(hip,knee,26,19)
    return knee
  }
  leg([983,532])
  const knee=leg([840,535])
  function arm(root,wrist,palm){
    const elbow=joint(root,wrist,77,-1)
    cloth(root,elbow,19,14)
    cloth(elbow,wrist,15,10)
    place(c,...wrist,palm,1,()=>{
      path(c,'M-9 -2L8 -2Q12 12 6 25L0 29 -7 28 -8 16Q-16 18 -12 11Z',
        grad(c,-12,5,8,9,'#ffcc87','#a06447','#392b2b'))
      ink(c,'M-7 17L-5 25M-2 17L-1 27M3 16L4 25','#48292a',1.1)
    })
  }
  const free=phase(2.26,3.66)
  const gripX=742+(knee[0]-749)*brace
  const gripY=537+(knee[1]-557)*brace
  arm([shoulder[0]-14,shoulder[1]+7],
      [gripX+(858-gripX)*free,gripY+(375-gripY)*free],1.34-.57*brace-.77*free)
  place(c,...hip,tilt,1,()=>{
    path(c,'M-24 -118Q-48 -100 -35 -64L-30 -32 -41 11Q-3 27 42 12L32 -34Q56 -113 20 -123Z',
      grad(c,-42,-82,43,-90,'#ffcd80','#877458','#404451','#172334','#273142','#e3a75a'))
    path(c,'M-34 -87L7 -49 -32 -62 14 -31 -25 -38 -36 -50M34 -89L11 -43 33 -59Z','#06132883')
    ink(c,'M-31 -100L-16 -40M-33 -75L-9 -70 -9 -89 -36 -90M-29 -57L4 -42','#ffd89085',1.2)
    box(c,-34,-36,69,13,grad(c,-34,0,35,0,'#af7441','#422824','#100f19','#734634'))
    box(c,-29,-35,15,10,'#c59554')
    box(c,-26,-33,10,6,'#48312c')
    path(c,'M-15 -143L-13 -107 16 -111 16 -148Z','#8e5638')
    path(c,'M-21 -123L20 -129 19 -112 -8 -102Z','#30333a','#d59654',1.6)
    paul(c,-8,-148,.221,.32-.48*stand,1-phase(1.23,1.69),-.4,-.6)
  })
  const release=phase(1.42,2.42)
  arm([shoulder[0]+16,shoulder[1]+3],
    [772+52*release+117*free,542-128*release-36*free],1.36-.92*release-.56*free)
  c.restore()
  ctx.save()
  ctx.transform(1,0,.83,-.39,-456.5,764.5)
  ctx.globalAlpha=.62
  ctx.filter='brightness(0.16) blur(4px)'
  ctx.drawImage(body,600,0)
  ctx.restore()
  aura(ctx,900,550,176,12,'#090e1a',.91)
  ctx.drawImage(body,600,0)
  aura(ctx,1001,331,128,239,'#ffbf5f',.22+.12*stand)
  aura(ctx,877,535,243,43,'#ffc778',.16+.17*lift)

  // 锻裂的钢块。每一块沿独立断口挤出侧面，暗红氧化皮下露出冷钢。
  sheet.riftIron ||= sheet(1280,260,c=>{
    const rand=seedRandom(73)
    function shard(x,y,s,a){
      place(c,x,y,a,s,()=>{
        aura(c,-8,19,165,32,'#020714',1)
        let edge='M-112 5'
        for(let i=1;i<=16;i++){
          edge+='L'+(i*13-112)+' '+(-sin(i*.196)*34+rand()*15-7)
        }
        const front=path(c,edge+'L81 18 39 29 16 24 -11 35 -87 21Z',
          grad(c,-56,-28,-45,30,'#c7d8d7','#52616b','#262e40','#5e302b','#0a1222'),'#101420',2)
        c.save()
        c.clip(front)
        for(let i=0;i<260;i++){
          const u=rand()*220-110,v=rand()*79-44
          line(c,u,v,u-3-rand()*22,v+rand()*9,i%4?'#0a152650':'#ffb27256',rand()*2)
        }
        path(c,'M-109 13L-45 -1 -28 6 12 -7 69 -9 -6 12 -32 10 -88 23Z','#932e1f8a')
        tooth(c,front,-112,-44,220,80,3200,232,'#ffdaa491','#060c1b99',-.38)
        c.restore()
        path(c,edge+'L69 -25 52 -24 17 -53 -21 -46 -43 -49 -92 -22Z',
          grad(c,0,-49,4,-14,'#ffce7d','#a99881','#495661','#222f41'),'#fbb760',1.5)
        ink(c,edge,'#ffe6a3',1.4)
        ink(c,'M17 -52L4 -35 12 -25 -9 -13 -6 -4 -30 14 -18 10 -15 29M-9 -13L-36 -11 -53 -4','#110f17',3)
        ink(c,'M18 -51L6 -35 14 -25 -7 -13 -4 -4 -27 12M-12 -13L-35 -10 -53 -4','#ffbc60',1.45)
        aura(c,9,-32,31,9,'#ffd278',.67)
      })
    }
    for(let i=0;i<56;i++) shard(rand()*1280,118+rand()*151,.026+rand()**3*.19,rand()-.5)
    shard(458,152,.72,.14)
    shard(1223,117,.59,-.19)
    shard(1079,173,1.02,-.21)
    shard(840,209,.45,.33)
    shard(654,184,1.18,-.12)
    shard(209,251,1.4,.07)
  })
  ctx.drawImage(sheet.riftIron,0,460)
  for(const [x,y,time] of [[661,605,.16],[845,656,.76],[1080,600,1.52]]){
    const glint=Math.exp(-((t-time)**2)*19)
    aura(ctx,x,y,88,5,'#ffeeba',glint,-.19)
    aura(ctx,x,y,30,24,'#ffb733',glint*.84)
  }

  // 细灰受风后翻面，金屑从钢与岩石接触的缝隙升起。
  const rand=seedRandom(267)
  for(let i=0;i<68;i++){
    const age=t-2.7-rand()*1.95
    const x=620+rand()*492+age*53+sin(i+age*4)*17
    const y=595+rand()*66-age*(41+rand()*112)
    if(age<=0) continue
    ctx.save()
    ctx.globalAlpha=Math.min(1,age*3)*(.56+.41*sin(i+age*6))
    oval(ctx,x,y,i%4?1.9:5,.86,i%4?'#ffde85':'#e4eced',i+age*3)
    ctx.restore()
  }

  // 碑面行气顺岩层上倾，末行由一道鎏金裂隙托起。
  ctx.save()
  ctx.transform(1,-.067,.026,1,94,0)
  function row(str,y,start,step,size){
    let x=0
    Array.from(str).forEach((ch,i)=>{
      const gold='钢铁碎裂软弱再站起'.includes(ch)
      const em=gold?(y>470?65:52):size
      const fade=phase(start+i*step,start+i*step+.26)
      const cx=x+em/2
      letter(ctx,ch,cx+2,y+3,em,'#08111d',0,fade)
      letter(ctx,ch,cx,y,em,gold?'#ffcf79':'#f5e5c9',0,fade)
      x+=em+1
    })
  }
  row(shotLines[0].slice(0,7),207,1.53,.05,40)
  row(shotLines[0].slice(7),281,1.89,.05,43)
  row(shotLines[1].slice(0,10),390,2.2,.071,37)
  row(shotLines[1].slice(10),494,3,.082,40)
  ctx.globalAlpha=phase(3.31,3.8)
  path(ctx,'M123 548L219 533 252 536 348 522 316 530 418 527 301 535 335 527 251 540 219 536Z','#ffc66e')
  aura(ctx,300,533,138,14,'#ffae42',.21,-.06)
  ctx.restore()
}
