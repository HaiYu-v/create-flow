function drawShot(ctx,t) {
  const {plate,grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const beat=t/.76
  const ease=(a,b)=>smooth01((beat-a)/(b-a))
  const pulse=a=>Math.exp(-(((beat-a)/.34)**2))
  const slide=ease(0,3.65), rise=ease(.72,4.35), settle=ease(3,7)
  const honey='#ffda8e', night='#091322'

  // 窗外最后一抹蓝光留在书架上，台灯只照到几本旧课本的烫金书脊。
  sheet.meiStudy ||= sheet(1900,490,blurred=>{
    const shelves=sheet(1900,490,()=>{})
    const c=shelves.getContext('2d')
    const rand=seedRandom(163)
    box(c,0,0,1900,490,grad(c,0,0,1680,240,night,'#493226','#122539',night))
    for(const base of [210,454]) {
      for(let x=20;x<1900;) {
        const h=112+rand()*111,w=20+rand()*51
        place(c,x,base,rand()*.17-.08,1,p=>{
          box(p,0,-h,w,h,grad(p,0,0,w,0,'#100f18',
            ['#76523a','#694036','#605e4b','#354453'][Math.floor(rand()*4)],'#191721'))
          for(const y of [-h+12,-h+17,-22,-15]) box(p,3,y,w-7,2,'#c5915877')
          p.fillStyle='#d8b27c99'
          p.font='18px SimSun'
          const label=rand()>.5?'中学语文':'代数课本'
          for(let j=0;j<4;j++) p.fillText(label[j],w/2-9,-h+41+j*20)
        })
        x+=w+2
      }
      box(c,0,base,1900,23,grad(c,0,base,0,base+23,'#976343','#332228',night))
    }
    for(let i=0;i<6;i++) place(c,1220+rand()*56,451-28*i,rand()*.06-.03,1,p=>{
      box(p,0,-32,311,32,i%2?'#633023':'#1e272a')
      box(p,4,-29,304,25,grad(p,0,0,310,0,'#866646','#ceb17c','#513932'))
      for(let j=0;j<8;j++) box(p,5,-27+j*3,302,1,'#22131b66')
    })
    aura(c,1700,120,665,560,'#507e97',.46)
    blurred.filter='blur(4px)'
    blurred.drawImage(shelves,0,0)
  })

  const desk=plate('meiDesk',-500,-240,2000,1110,1,c=>{
    const rand=seedRandom(469)
    box(c,-500,58,2000,820,grad(c,0,58,0,810,'#171827','#532d23','#321e1c',night))
    aura(c,464,328,857,438,'#ea8938',.95,.12)
    for(let i=0;i<4500;i++) {
      const x=rand()*2000-500,y=rand()*817+58,w=rand()**2*332
      line(c,x,y,x+w,y-w*.031+rand()*3,i%3?'#2a10172e':'#ffd18330',.3+rand()**3*2)
    }
    for(const y of [138,298,520,779]) {
      line(c,-500,y,1500,y-62,'#0c0f1baf',4)
      line(c,-500,y+3,1500,y-59,'#eda95270',1)
    }
    // 黄铜弯臂和搪瓷灯罩
    oval(c,-45,170,177,48,night)
    oval(c,-45,162,165,44,grad(c,-150,160,114,160,night,'#273339','#b0753d',night))
    const stem='M-50 152 Q-115 -217 118 -193 Q244 -187 252 -97'
    ink(c,stem,night,29)
    ink(c,stem,'#865333',18)
    ink(c,stem,honey,3)
    place(c,276,6,-.19,1,p=>{
      const shade=path(p,'M-199 0 Q-190 -84 -55 -115 L-43 -141 L40 -141 L55 -115 Q185 -86 199 0Z',
        grad(p,-202,0,200,0,night,'#324443','#15252b','#081320','#654229'),'#c58148',3)
      tooth(p,shade,-199,-140,398,145,3500,82,'#eacf8838','#080c1725')
      oval(p,0,0,201,41,'#9a5326')
      oval(p,0,-3,198,39,grad(p,-195,0,195,0,'#e87c24','#fffbd3','#fb9a37'))
      oval(p,0,9,66,32,'#fffcd9')
      aura(p,0,14,314,158,'#ffac43',.74)
    })
    // 镜腿的影子压在桌面，镜片只留下两道斜窗反光。
    place(c,830,103,-.065,1,p=>{
      const wire='M-27 -6 L101 -69 Q145 -85 166 -72 M288 -6 L173 -65 Q143 -77 118 -61 M106 -5 Q132 -26 155 -5'
      ink(p,wire,'#20181b',7)
      ink(p,wire,'#d79b54',2)
      for(const x of [41,220]) {
        oval(p,x+9,9,72,29,'#0b101ea8')
        oval(p,x,0,68,27,grad(p,x-30,-24,x+19,27,'#16243990','#8babb369','#ffda8b66','#26364898'))
        p.strokeStyle='#261718'
        p.lineWidth=6
        p.stroke()
        p.strokeStyle=grad(p,x-68,0,x+68,0,'#dba260','#fff8c8','#643c29',honey)
        p.lineWidth=2
        p.stroke()
        ink(p,`M${x-54} -6 q14 -18 62 -16`,'#fffbd69c',3)
        oval(p,x-26,-3,5,19,'#ffeed34d',.69)
      }
    })
  })

  // u 为离书缝的有向距离。页边、铅字与手写批注沿同一纸面起伏。
  function point(u,v) {
    const bow=Math.sin(Math.abs(u)*Math.PI/450)
    return [632+u*(.89+.00036*v)-v*.045,
      199+v*.98-31*bow-Math.abs(u)*.05+u*.018]
  }
  function onPaper(c,u,v,paint) {
    const [x,y]=point(u,v), [xx,xy]=point(u+1,v), [yx,yy]=point(u,v+1)
    c.save()
    c.transform(xx-x,xy-y,yx-x,yy-y,x,y)
    paint(c)
    c.restore()
  }
  function pageEdge(side,v) {
    let d=''
    for(let i=0;i<=40;i++) d+=(i?'L':'M')+point(side*i*11.25,v).join(' ')
    return d
  }
  const book=plate('meiEdition',44,113,1192,620,1.42,c=>{
    const rand=seedRandom(1952)
    aura(c,646,591,596,124,'#050915',1)
    const cover='M215 176 L636 205 L1058 184 L1112 668 Q1108 675 1095 675 L676 693 Q623 711 564 691 L119 652 Q109 650 112 638Z'
    c.shadowColor='#050915'
    c.shadowBlur=21
    c.shadowOffsetY=14
    const cloth=path(c,cover,grad(c,140,0,1080,0,'#48171b','#b43a22','#4e1518','#8b2619','#311623'),'#240f16',10)
    c.shadowColor='transparent'
    ink(c,cover,'#d98648',2)
    tooth(c,cloth,100,600,1020,110,6000,73,'#ffd88f99','#1f0c1988')
    for(const side of [-1,1]) {
      const bottom=pageEdge(side,438)
      const outline=pageEdge(side,0)+'L'+bottom.slice(1).split('L').reverse().join('L')+'Z'
      for(let k=39;k>0;k--) {
        c.save()
        c.translate(side*(k*.15+rand()*2),k)
        path(c,outline,grad(c,0,186,0,662,'#392226','#96704a',k>31?'#70402c':'#c18952'),
          k%4?'#50341e70':'#ffdf9b99',1)
        c.restore()
      }
      const page=path(c,outline,grad(c,623,0,623+side*446,0,'#714027','#e8b672','#fcd995',
        side<0?'#ffedae':'#efbe79',side<0?'#f0b55f':'#bf834a'),'#ffda90',1.7)
      c.save()
      c.clip(page)
      box(c,100,120,1020,539,grad(c,500,158,630,656,'#fffbc137','#ffd68f00','#7f401d40'))
      aura(c,648+side*300,529,260,180,'#9d5431',.14)
      for(let i=0;i<420;i++) {
        const [x,y]=point(side*rand()*455,rand()*440)
        oval(c,x,y,rand()**5*3+.25,rand()*1.4,'#99472235',rand())
      }
      tooth(c,page,side<0?120:597,133,501,509,25900,413+side,'#fffed575','#63341833',-.28)
      for(const v of [77,80,318]) ink(c,pageEdge(side,v),'#7a391d9a',v===77?1.6:.68)
      c.restore()
    }
    ink(c,'M632 199 Q605 493 612 628','#68371f66',5)
    function print(text,u,v,pitch,size) {
      Array.from(text).forEach((ch,i)=>onPaper(c,u+i*pitch,v,p=>{
        p.font='bold '+size+'px SimSun, serif'
        p.textAlign='center'
        p.textBaseline='middle'
        p.fillStyle='#ffeeb2'
        p.fillText(ch,.55,1)
        p.fillStyle='#49291d'
        p.fillText(ch,0,0)
      }))
    }
    print('钢铁是怎样炼成的',-377,47,43,32)
    print('奥斯特洛夫斯基 著',60,46,22,17)
    print('梅益 译',319,46,23,20)
    print('人最宝贵的是生命。生命每个人只有一次。',-386,349,17,15)
    print('一个人的生命应当这样度过：当他回首往事',-405,376,17,15)
    print('的时候，他不因虚度年华而悔恨，也不因',57,349,17,15)
    print('碌碌无为而羞耻。',57,376,17,15)
    for(const side of [-1,1]) print(side<0?'—  ２９４  —':'—  ２９５  —',side*225-52,411,13,12)
  })

  const cup=plate('meiTea',-215,245,391,329,1.25,c=>{
    aura(c,5,502,168,57,'#050916',1)
    const handle='M-70 327 C-213 268 -183 469 -57 460'
    ink(c,handle,'#081223',32)
    ink(c,handle,'#586068',19)
    ink(c,handle,'#ffe6ac',3)
    const enamel=path(c,'M-88 292 L-74 484 C-70 531 113 531 119 484 L132 292Z',
      grad(c,-88,300,132,300,night,'#364554','#858077','#eabc7c','#fff5c0','#af6934'))
    tooth(c,enamel,-88,292,220,225,5800,12,'#fff7d348','#1a17272b')
    ink(c,'M-73 479 C-60 524 108 524 118 479','#19283b',7)
    for(let i=0;i<13;i++) {
      const a=i*2.4
      oval(c,62+Math.cos(a)*22,405+Math.sin(a)*16,20,7,'#8a291cb5',a)
    }
    ink(c,'M60 415 Q67 439 39 460 M57 441 Q42 421 21 433 Q36 449 57 441 M54 448 Q81 425 89 438 Q74 451 54 448','#273d37',3)
    oval(c,22,292,115,34,'#0e1e35')
    oval(c,22,290,109,29,grad(c,-81,290,135,290,'#966238','#ffe0a0','#64422c'))
    oval(c,22,297,101,21,grad(c,-80,296,122,296,'#180f19','#5c2b19','#d1812e'))
    ink(c,'M64 280 Q111 283 119 296 M-49 267 Q41 245 117 272','#ffe9b4',3)
    path(c,'M79 320 l14 -4 7 7 -6 3 -5 11 -6 -5 -2 -7Z M108 463 l-3 7 6 5 4 -9Z','#36222a','#b57a43')
  })

  ctx.save()
  ctx.translate(640,360)
  const zoom=.93+.094*slide+.035*settle
  ctx.scale(zoom,zoom*(.74+.26*rise))
  ctx.translate(-224-411*slide,-261-110*rise-8*settle)
  ctx.drawImage(sheet.meiStudy,-485+153*(1-slide),-405)
  desk(ctx)
  aura(ctx,318,231,246+ease(0,1.8)*146,501,'#ffb54d',.32,-.38)
  aura(ctx,883+201*ease(.54,2),77,57,6,'#fff5bf',pulse(1.45),-.06)
  book(ctx)

  // 红绸从书口滑落，尾端在杯旁热流里轻轻翻面。
  const tail=535+14*Math.sin(3*t)*(.24+1-rise)
  const silk=`M595 622 Q601 665 ${tail} 720 l23 -12 8 11 Q632 655 614 625Z`
  ctx.save()
  ctx.shadowColor='#250e16'
  ctx.shadowBlur=8
  ctx.shadowOffsetX=6
  path(ctx,silk,grad(ctx,578,621,628,681,'#56101a','#d7381c','#86111c','#ff5930','#620d17'),'#ff9559',.8)
  ctx.restore()

  // 两次落墨，浓朱色的大字压进纸纹。最后一笔在第 4.8 拍收住。
  function row(text,u,v,start,pitch,size) {
    let cursor=u
    Array.from(text).forEach((ch,i)=>{
      const big='独白梅益'.includes(ch)
      const width=big?73:pitch
      const alpha=ease(start+i*.094,start+i*.094+.36)
      const x=cursor+width/2
      if(alpha>0) onPaper(ctx,x,v,p=>{
        const font=big?73:size
        letter(p,ch,1,1.6,font,'#fff1bc',0,alpha*.88)
        letter(p,ch,0,0,font,big?'#911f12':'#341d18',0,alpha)
      })
      cursor+=width
    })
  }
  const [first,second]=shotLines
  row(first.slice(0,5),-398,128,.56,54,48)
  row(first.slice(5,11),-398,197,1.12,54,48)
  row(first.slice(11),-398,270,1.86,54,49)
  row(second.slice(0,4),65,128,2.51,55,49)
  row(second.slice(4,8),65,197,3.06,55,49)
  row(second.slice(8),53,270,3.81,44,43)
  for(const [x,start] of [[-290,2.43],[97,4.29]]) {
    const length=149*ease(start,start+.51)
    for(let i=0;i<length;i+=4) {
      line(ctx,...point(x+i,307),...point(x+i+4,307+Math.sin(i)*.8),'#a72817bd',2)
    }
  }
  aura(ctx,267+718*ease(1,5),367,102,371,'#fff4b3',.15,.39)
  ctx.save()
  const near=1-ease(0,2.65)
  ctx.translate(155*near,504)
  ctx.scale(1+.51*near,1+.51*near)
  ctx.translate(0,-504)
  cup(ctx)
  ctx.globalCompositeOperation='screen'
  for(let i=0;i<24;i++) {
    const f=(i/24+t*.41)%1
    const x=38+f*135+Math.sin(9*f-t*3)*41*f
    aura(ctx,x,294-f*331,14+55*f,45+42*f,'#ffe5b2',.118*Math.sin(f*Math.PI),.5*Math.cos(8*f-t*3)+.28)
  }
  ctx.restore()
  box(ctx,-500,-325,2000,1200,'rgba(4,16,37,'+(.54*(1-ease(-.28,1.42)))+')')
  ctx.restore()
}
