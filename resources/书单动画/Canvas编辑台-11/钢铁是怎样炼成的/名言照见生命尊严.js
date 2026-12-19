function drawShot(ctx,t) {
  const {grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const {sin,cos,exp}=Math
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pulse=(a,w)=>exp(-(((t-a)/w)**2))
  const approach=ease(0,2.65), rise=ease(3.46,5.36)
  const dawn=ease(.32,3.8), flash=pulse(2.28,.25)
  const tilt=330*rise-48*ease(.76,2.4)
  const zoom=1+.15*approach-.095*rise

  // 桦皮横向翻卷，枝梢从暗疤处分叉。倒影也用同一套树形。
  function birch(c,x,y,r,lean,seed) {
    const rand=seedRandom(seed)
    place(c,x,y,lean,1,()=>{
      for(let i=0;i<10;i++){
        const side=i%2?1:-1, h=-240-i*69-rand()*70
        const span=side*(85+rand()*170)
        const wood=grad(c,0,h,span,h-130,'#152233','#374653','#243446')
        path(c,`M0 ${h} q${span*.55} -35 ${span} -177 Q${span*.58} ${h-62} 0 ${h-r*.9}Z`,wood)
        for(let j=0;j<13;j++){
          const u=.24+rand()*.75, a=span*u,b=h-70*u-107*u*u
          const dx=side*(rand()*65+20),dy=rand()*130-30
          ink(c,`M${a} ${b} q${dx*.72} -30 ${dx} ${-dy}`,wood,rand()*1.7+.45)
          for(let k=0;k<(r<12?5:23);k++){
            const px=a+dx+rand()*72-36, py=b-dy+rand()*49-24
            oval(c,px,py,rand()*8+1,rand()*3+.5,
              ['#1025379e','#264048ac','#5c675893','#a38a5373','#eec27885'][k%5],rand()*3)
          }
        }
      }
      const trunk=path(c,`M${-r*1.5} 10 Q${-r*.74} -150 ${-r} -340 L${-r*.31} -990
        L${r*.28} -990 Q${r*1.08} -450 ${r} -155 L${1.28*r} 10Z`,
        grad(c,-r,0,r,0,...(x<875?['#172637','#435567','#97a4aa','#e4dbc0','#ffc679']:
          ['#ffe2a5','#dfd5b8','#8996a0','#425265','#122034'])))
      c.save()
      c.clip(trunk)
      for(let i=0;i<460;i++){
        const a=(rand()*2-1)*r,b=-rand()*960, w=rand()*r*.96
        line(c,a,b,a+w,b-1.8, i%3?'#19304170':'#ffefd496',rand()*2)
        if(i%8===0) path(c,`M${a} ${b} l${w} -5 l-3 4 l6 2 l${-w} 3Z`,'#161e2acf')
      }
      c.restore()
    })
  }

  sheet.dignityGrove ||= sheet(1340,1240,c=>{
    const rand=seedRandom(421)
    c.translate(0,420)
    box(c,0,-420,1340,1240,grad(c,0,-385,0,328,'#10253f','#42658a','#847f97','#f6c58d'))
    aura(c,1008,286,445,385,'#fff0c4')
    for(let i=0;i<110;i++){
      aura(c,rand()*1340,rand()*650-340,35+rand()*190,rand()*21+4,
        i%3?'#fff4dc':'#263659',rand()*.19,-.09)
    }
    for(let i=0;i<380;i++){
      const x=rand()*1340, h=rand()*48+29+28*cos(x*.009)
      oval(c,x,335-h*.21,rand()*14+1,h,'#38445870',rand()*.15)
    }
    box(c,0,320,1340,500,grad(c,0,320,0,630,'#626176','#354557','#0c2031','#06111f'))
    for(let i=0;i<42;i++){
      const x=rand()*1400
      if(x>851 && x<1120) continue
      c.globalAlpha=.16+rand()*.36
      birch(c,x,345+rand()*42,3+rand()*9,(900-x)*.00024,i+843)
    }
    c.globalAlpha=1
    aura(c,902,325,710,110,'#fcd6a6',.87)
    for(const tree of [[530,422,41,.28],[706,383,14,.16],[629,429,29,.17],
      [799,367,10,.08],[1159,399,23,-.16],[1265,461,46,-.25],[1210,404,12,-.08]]){
      birch(c,...tree,tree[0])
    }
    for(let i=0;i<5900;i++){
      const x=rand()*1340, y=351+rand()*485, h=rand()*(y-310)*.42
      const lit=Math.abs(x-1000)<rand()*355 && y<490
      line(c,x,y,x+rand()*h*.5-h*.18,y-h,lit?'#facc842f':i%4?'#030f1c54':'#69818347',rand()*2)
    }
  })

  // 老木桩的年轮、树皮和纵向劈裂。
  sheet.dignityStump ||= sheet(700,430,c=>{
    const rand=seedRandom(932)
    const bark=path(c,'M54 118L645 114 Q631 260 678 430H0 Q67 238 54 118',
      grad(c,18,0,670,0,'#091526','#253142','#110f18','#352320','#90603a','#201a20'))
    c.save()
    c.clip(bark)
    for(let i=0;i<540;i++){
      const x=rand()*650, y=90+rand()*280, dx=(x-350)*.13
      ink(c,`M${x} ${y} l${dx*.25} 56 l-5 18 l${dx} 160`,
        i%3?'#040c19a8':'#fdb96934',rand()**3*9+.6)
    }
    c.restore()
    tooth(c,bark,0,100,700,330,8500,77,'#ebcc9730','#080a1599',2)
    for(let r=310;r>0;r-=2+rand()*7){
      oval(c,350,119,r,r*.378,r===310?'#cc9859':r%3<1?'#5e3826':'#885232')
    }
    oval(c,347,134,294,102,'#0a0d1be6')
  })

  // 将铜胎和镜中天空独立绘制，俯身时倒影在镜缘内滑移。
  sheet.dignityBronze ||= sheet(660,300,c=>{
    const rand=seedRandom(12)
    const bronze=grad(c,40,70,624,128,'#332124','#b87436','#f9c77d','#794227',
      '#38252a','#925029','#ffd688','#482825')
    for(let d=20;d>=0;d-=2) oval(c,330,140+d,299,119,d===14||d===6?'#362024':bronze)
    for(const [r,color] of [[298,'#ffe4ad'],[295,bronze],[289,'#422421'],[286,bronze],
      [274,'#fada90'],[271,'#3c2022'],[268,bronze],[263,'#101524']]){
      oval(c,330,140,r,r*.4,color)
    }
    for(let i=0;i<4300;i++){
      const a=rand()*6.283, r=264+rand()*34
      oval(c,330+r*cos(a),140+r*.4*sin(a),rand()*3,rand()*1.3,
        i%4?'#17192954':'#96bb9185',a)
    }
    for(let i=0;i<156;i++){
      const a=i*Math.PI/78, x=330+280*cos(a), y=140+112*sin(a)
      oval(c,x,y,4,2,'#4c2819',a)
      oval(c,x+.7,y-.8,3,1.3,'#ffcf7c',a)
    }
  })
  sheet.dignityReflection ||= sheet(650,370,c=>{
    box(c,0,0,650,370,grad(c,170,10,280,355,'#fff0bf','#8aafc4','#34567a','#102040'))
    aura(c,362,111,190,179,'#fff7d6')
    c.scale(1,-.64)
    birch(c,48,60,25,.35,501)
    birch(c,141,60,13,.21,612)
    birch(c,603,70,36,-.44,604)
    birch(c,535,75,12,-.32,707)
  })

  ctx.save()
  ctx.translate(844,470)
  ctx.scale(zoom,zoom)
  ctx.translate(-844,tilt-470)
  ctx.drawImage(sheet.dignityGrove,0,-420)
  for(let i=0;i<7;i++){
    aura(ctx,624+i*105+31*t,335+i*10,393,33+8*i,'#a8afda',.25-.17*dawn,-.036)
  }
  aura(ctx,1010,295,286,123,'#ffaf4b',.26+.65*dawn)
  aura(ctx,1010,295,240,7,'#ffedba',.76)
  oval(ctx,1010,305-15*dawn,10+7*dawn,10+7*dawn,'#fff6d7')
  ctx.drawImage(sheet.dignityStump,494,386)
  ctx.save()
  ctx.translate(844,487)
  ctx.rotate(-.052)
  ctx.scale(1,.78+.35*approach-.46*rise)
  ctx.drawImage(sheet.dignityBronze,-330,-140)
  ctx.beginPath()
  ctx.ellipse(0,0,260,103,0,0,Math.PI*2)
  ctx.clip()
  ctx.drawImage(sheet.dignityReflection,-333+21*approach,-112-71*approach+69*rise)
  aura(ctx,0,90,244,13,'#bee4ff',.45)
  ctx.restore()
  box(ctx,0,-420,1340,1240,`rgba(10,27,61,${.53*(1-dawn)})`)

  // 光束扫过铜口，第二束从镜面抬向林梢。
  function ray(x,y,width,angle,strength) {
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(angle)
    ctx.globalAlpha=strength
    const light=grad(ctx,0,0,0,-990,'#fff6ca','#ffdf91a8','#ffe1a500')
    for(const w of [width,width*.44,width*.083]){
      path(ctx,`M${-w} 0 L${-w*.18} -990 H${w*.38} L${w} 0Z`,light)
    }
    ctx.restore()
  }
  const hit=1098-254*ease(.7,2.28)-45*ease(2.28,4)
  const beam=ease(.52,1.52)*(1-.55*rise)
  ray(hit,482,69,.49,.24*beam)
  ray(hit+79,476,14,.47,.13*beam)
  ray(hit,482,37,-.57,.29*flash+.085*ease(2,2.4))
  aura(ctx,hit,483,205,37,'#fff3b9',beam*.74,-.055)
  aura(ctx,hit,483,231,216,'#fff8d9',flash)
  aura(ctx,hit,483,171,4,'#ffffff',beam,-.055)
  aura(ctx,hit,483,6,87,'#ffffff',flash,.49)
  aura(ctx,1010,124,581,690,'#ffc461',.19*dawn)
  ctx.restore()

  // 左侧近桦的背光面承接题字，树皮剥落处透出金边。
  sheet.dignityBark ||= sheet(564,1100,c=>{
    const rand=seedRandom(238)
    const p=path(c,'M0 0H492 Q516 170 511 265L518 284L514 329 Q532 477 518 641 L526 668 Q513 821 557 1100 H0Z',
      grad(c,0,0,527,0,'#081421','#162438','#1c2c3f','#122031','#34485a','#cbac7e'),'#ffce82',4)
    c.save()
    c.clip(p)
    for(let i=0;i<1700;i++){
      const x=rand()*542, y=rand()*1100, w=rand()**3*151+5
      const h=rand()**6*11+.5
      path(c,`M${x} ${y} q${w*.7} 1 ${w} -9 l-6 ${h} l5 1Z`,
        i%4?'#02091966':'#d0cfba28')
    }
    for(let i=0;i<95;i++){
      const x=435+rand()*90,y=rand()*1100
      path(c,`M${x} ${y} l52 -14 l-9 10 l25 -4 l-13 10 l5 16Z`,i%3?'#07172c9c':'#ffdd984f')
    }
    tooth(c,p,0,0,540,1100,18100,241,'#cfdbde30','#0109146a',-.12)
    c.restore()
  })
  ctx.save()
  ctx.translate(-12-27*approach,tilt*.59)
  ctx.drawImage(sheet.dignityBark,0,-233)
  aura(ctx,501,333,108,436,'#ffa951',dawn*.19+flash*.28)
  ctx.transform(1,-.07,.018,1,0,20)
  const words=Array.from(shotLines.join(''))
  function inscribe(i,x,y,size,start) {
    const amount=ease(start,start+.27)
    const gold=i===2||i===3||i>=11
    const light=pulse(start+.27,.23)
    aura(ctx,x,y,size,size*.71,'#ffbb56',.14*light)
    letter(ctx,words[i],x+1,y+3,size,'#020915',0,amount)
    letter(ctx,words[i],x,y,size,gold?'#f6c879':'#f1ead7',0,amount)
    letter(ctx,words[i],x,y,size,'#fff9da',0,light*amount)
  }
  const firstRow=[114,169,241,325,386]
  firstRow.forEach((x,i)=>inscribe(i,x,184,i===2||i===3?80:52,.09+i*.21))
  for(let i=0;i<6;i++) inscribe(i+5,114+i*55,277,51,1.13+i*.167)
  for(let i=0;i<5;i++) inscribe(i+11,117+i*82,386,i===4?46:84,2.28+i*.25)
  ctx.restore()

  // 迎风的草穗与近枝，水珠始终挂在叶尖。
  const wind=sin(t*3.3)+.56*sin(t*5.4)+pulse(4.56,.33)
  for(let i=0;i<46;i++){
    const x=1010+i*7, y=764+tilt*.33, h=65+86*(1+sin(i*14))
    const dx=47*cos(i*7)+wind*h*.056
    path(ctx,`M${x} ${y} q12 ${-h*.66} ${dx} ${-h} Q${x+19} ${y-h*.66} ${x+8} ${y}Z`,
      grad(ctx,x,y,x,y-h,'#061020','#243737',i%3?'#617052':'#efbf68'))
  }
  place(ctx,1300,377+tilt*.71,wind*.024,1,()=>{
    path(ctx,'M0 0 Q-82 10 -178 105 Q-83 23 0 15Z','#172329','#b37c41',1)
    for(const [x,y,a,s] of [[-48,16,1.2,.87],[-77,31,-.64,1],[-106,48,.7,.82],[-147,77,-.33,.8]]){
      place(ctx,x,y,a+.065*wind,s,()=>{
        path(ctx,'M0 0 Q-26 -33 -89 5 Q-36 33 0 0',
          grad(ctx,0,-15,0,18,'#b9ab58','#465534','#0a2330'),'#beaa59',.9)
        ink(ctx,'M0 0 Q-45 -4 -89 5','#f6ce7880',1.5)
        for(let i=1;i<=5;i++) line(ctx,-12*i,0,-12*i-9,-10,'#e7cd7059')
        if(x===-147){
          const gleam=.4+.6*pulse(4.56,.17)
          path(ctx,'M-89 5 C-89 12 -101 21 -91 24 C-80 25 -85 14 -89 5',
            grad(ctx,-92,9,-86,25,'#e6f8ff','#244461','#ffdc88'),'#ffefbf')
          oval(ctx,-92,17,1.6,2.4,'#ffffff')
          aura(ctx,-92,17,34,3,'#fff6bd',gleam)
          aura(ctx,-92,17,3,27,'#fff6bd',gleam)
        }
      })
    }
  })
}
