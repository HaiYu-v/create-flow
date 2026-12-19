function drawShot(ctx,t) {
  const {plate,grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pulse=(at,w)=>Math.exp(-(((t-at)/w)**2))
  const {sin,cos}=Math

  // 以眼窝为运镜支点。升起时窗沿退到画外，床柱在床面上的投影逐渐缩短。
  const pan=ease(-.15,1.26), push=ease(.78,2.48), rise=ease(2.65,4.78)
  const drift=ease(3.8,5.34)
  const zoom=1.78-.31*pan+3.69*push-4.15*rise-.083*drift
  const eyeX=1540-590*pan-51*push+38*rise
  const eyeY=818-537*pan+47*push-166*rise-6*drift
  const tilt=.83+.19*push-.76*rise
  const breath=.5-.5*cos(t*3.01+.9)
  const tremor=pulse(1.54,.15)+pulse(2.31,.2)
  const winter=plate('winterRoom',-1230,-570,1930,1450,1.12,c=>{
    const rand=seedRandom(1927)
    box(c,-1230,-570,1930,1450,grad(c,-730,-390,200,277,'#778994','#a6b4b5','#536578','#283849','#0c1c30'))
    aura(c,-311,-264,555,312,'#ffedc6',.51)
    for(let i=0;i<290;i++){
      aura(c,rand()*1550-1000,-rand()*530,rand()*110+6,rand()*37+4,i%3?'#22384e':'#fff7da',.09,-.45)
    }
    ink(c,'M-229 -559L-236 -476 -219 -435 -225 -414 -216 -381 -214 -357M-219 -435L-200 -424 -184 -393M110 -146L101 -186 111 -202 98 -255','#28364272',1.1)
    // 窗外雪屋、冒烟的烟囱与白桦梢。
    box(c,-709,-521,414,344,grad(c,-601,-525,-540,-181,'#819eb4','#d1e1e4','#fff6d9','#a1b5b9'))
    aura(c,-390,-321,146,163,'#fffce6',.95)
    for(let i=0;i<9;i++){
      const x=-707+i*48, y=-211-rand()*46
      box(c,x,y,52,76,'#81939b')
      box(c,x+25,y-32,6,29,'#6d8390')
      path(c,`M${x-4} ${y}l14 -19 36 2 12 19Z`,'#dce1da','#788f9a',1.4)
      for(let j=0;j<4;j++) box(c,x+6+j*11,y+8,5,10,'#536b78')
      aura(c,x+33,y-46,32,7,'#fbf2d9',.7,-.51)
    }
    function branch(x,y,a,len,n) {
      const u=x+sin(a)*len,v=y-cos(a)*len
      line(c,x,y,u,v,'#3047618f',n*n*.076)
      if(n>1){
        branch(u,v,a+rand()*.56-.25,len*.81,n-1)
        branch(u,v,a+(rand()>.5?1:-1)*(.27+rand()*.7),len*.63,n-1)
      }
    }
    for(const x of [-668,-616,-445,-367]) branch(x,-181,rand()*.39-.16,59,8)
    box(c,-707,-520,411,342,grad(c,-450,-321,-452,-181,'#e3ebee22','#dae3e694','#eff4f3f7'))
    // 羽状霜花，沿木框向玻璃中央生长。
    for(const x of [-705,-575,-438,-302]){
      for(let i=0;i<115;i++){
        const y=-184-rand()*322, s=x===-705?1:x===-302?-1:rand()>.5?1:-1
        const len=6+rand()**3*53
        place(c,x,y,s*(.36+rand()*.91),1,c=>{
          line(c,0,0,0,-len,'#f5ffffb0',.85)
          for(let j=0;j<12;j++){
            const v=rand()*len, d=(len-v)*.29
            line(c,0,-v,(j%2?1:-1)*d,-v-d*1.7,'#f4ffff92',.67)
          }
        })
      }
    }
    function timber(x,y,w,h) {
      const across=w>h
      box(c,x,y,w,h,grad(c,x,y,x+(across?0:w),y+(across?h:0),'#1c2531','#433b37','#887059','#352d2a','#151e28','#e2c398'))
      for(let i=0;i<85;i++){
        const u=x+w*rand(),v=y+h*rand()
        line(c,u,v,Math.min(x+w,u+(across?rand()*84:0)),Math.min(y+h,v+(across?0:rand()*63)),i%3?'#1b161635':'#fad69360',rand()+.2)
      }
    }
    for(const x of [-726,-583,-446,-305]) timber(x,-524,x===-726||x===-305?27:16,358)
    timber(-710,-388,410,17)
    timber(-746,-186,486,27)
    box(c,-754,-186,500,5,'#f0d5ac')
    path(c,'M-744 -159H-260L-145 -109H-644Z','#1726388c')
    // 墙脚线和被反复擦洗的旧木地板。
    box(c,-1230,-149,1930,21,grad(c,0,-149,0,-128,'#a6957a','#26313b','#4a4a47','#0d1d30'))
    box(c,-1230,-128,1930,1008,grad(c,-350,-130,202,598,'#536478','#34475e','#162a40','#081423'))
    for(let i=-17;i<=10;i++){
      const x=i*83
      line(c,x,-128,x+256,880,'#07122796',3)
      line(c,x+3,-128,x+259,880,'#dfc7a544',1)
      for(let j=0;j<155;j++){
        const y=-128+rand()*960, u=x+(y+128)*.254+rand()*80, h=4+rand()*115
        line(c,u,y,u+h*.254+rand(),y+h,j%3?'#06142625':'#f6e1b522',rand()*1.7)
      }
    }
    const light=grad(c,-452,-119,220,581,'#e8efdf73','#cbdee069','#e8ebd220','#7a8fa000')
    for(let i=-4;i<3;i++){
      path(c,`M${i*157-140} -128h130l628 867h-152Z`,light)
    }
    path(c,'M-957 127L403 44 441 83 -911 174Z','#071b345e')
    for(let i=0;i<9400;i++){
      const x=rand()*1770-1170,y=rand()*1320-550
      line(c,x,y,x+rand()*3,y-1,i%2?'#ffedd62a':'#0d14243d',rand()*1.5)
    }
  })

  const table=plate('nightstand',-86,-130,184,261,2.5,c=>{
    const rand=seedRandom(815)
    oval(c,10,59,80,59,'#07122187')
    box(c,-63,34,128,58,grad(c,-62,0,68,0,'#392d29','#634533','#251e23'))
    box(c,-59,49,116,35,'#1c1d24')
    box(c,-56,51,109,29,grad(c,-34,50,37,87,'#704d36','#3a2a27'))
    oval(c,0,63,6,4,'#1a1214')
    oval(c,-1,61,5,3,'#a98353')
    box(c,-70,-57,140,103,grad(c,-67,-59,62,37,'#ac8258','#75533b','#412e28'))
    for(let i=0;i<550;i++){
      const x=rand()*139-70,y=rand()*90-57
      line(c,x,y,Math.min(69,x+38*rand()),y+rand(),i%2?'#ffce8240':'#30192150',rand())
    }
    box(c,-70,33,140,9,grad(c,0,33,0,42,'#d2a46b','#735136','#241c1c'))
    // 旧书烫金书脊与泛黄的书口。
    for(let i=0;i<3;i++) place(c,29,9-i*8,.15-i*.13,.93-i*.04,c=>{
      const leather=['#2f4144','#592d24','#253948'][i]
      box(c,-33,-17,68,48,'#161622')
      box(c,-31,20,64,8,grad(c,0,20,0,28,'#644b3a','#d3ba91','#907153'))
      box(c,-33,-19,68,40,leather)
      box(c,-33,-19,7,46,grad(c,-33,0,-26,0,'#171925','#906b45',leather))
      ink(c,'M-22 -15H31V17H-22ZM-32 -10H-26M-32 13H-26M-7 -5H18M-4 -2H15','#dab477ad',.9)
    })
    // 搪瓷杯。缺口、弯把和水面分层。
    oval(c,-31,14,25,10,'#160f19aa')
    ink(c,'M-46 -7C-70 -13 -63 14 -46 10','#283748',6)
    ink(c,'M-46 -8C-68 -13 -63 12 -46 9','#e4dfc8',3)
    path(c,'M-49 -14L-47 12Q-33 24 -18 12L-16 -14Z',grad(c,-49,0,-16,0,'#94a0a4','#fff3d2','#b3b6ac','#4b606e'))
    oval(c,-32,-14,17,9,'#1a2731')
    oval(c,-32,-14,15,7.3,'#c4ccc5')
    oval(c,-32,-12,13,5,grad(c,-43,-17,-24,-7,'#2a4659','#99b3bd'))
    ink(c,'M-42 -12Q-37 -15 -33 -14M-44 -3L-43 8','#ffedc6',1.2)
    path(c,'M-24 10l2 -6 3 1 -1 6Z','#4a3932')
    // 熄灯的黄铜座和深绿搪瓷罩。
    oval(c,-12,-33,27,14,'#17151a')
    oval(c,-14,-36,24,12,grad(c,-30,-44,0,-25,'#c49759','#68472d','#291e20'))
    ink(c,'M-14 -38C-6 -68 25 -77 6 -99Q1 -107 -14 -99','#261e21',7)
    ink(c,'M-16 -38C-8 -68 23 -77 4 -99Q1 -104 -14 -100','#dda761',1.7)
    path(c,'M-59 -77Q-55 -111 -26 -111Q-2 -111 8 -79Z',grad(c,-60,-96,6,-83,'#afc1a7','#495f57','#233535','#0c151f'),'#181d20',1.8)
    oval(c,-25,-78,34,10,'#9b774c')
    oval(c,-25,-78,32,8,'#201e21')
    oval(c,-26,-80,10,5,'#66645e')
    ink(c,'M-54 -85Q-48 -105 -31 -108M-57 -76Q-47 -68 -24 -69','#f8d29b',1.3)
  })
  // 床单的暗褶与反光共用一条曲线，受力点分别收向肩、髋和两膝。
  function fold(c,x,y,a,len,width) {
    place(c,x,y,a,1,c=>{
      c.scale(len/100,width/10)
      path(c,'M0 0Q43 -14 100 0Q62 -5 0 0Z',grad(c,0,-7,0,0,'#43566f00','#27384c77','#17294024'))
      path(c,'M0 0Q42 -10 100 0Q54 -3 36 4Z',grad(c,0,-4,0,4,'#fff1cf99','#fffde839','#fffde800'))
    })
  }
  const bedding=plate('hospitalCot',-144,-124,288,630,2.8,c=>{
    const rand=seedRandom(119)
    box(c,-125,-85,250,565,grad(c,-125,0,125,0,'#112033','#465061','#102033','#07101e'))
    const linen=path(c,'M-119 -66Q-119 -84 -100 -84H103Q117 -82 118 -65L120 446Q121 469 103 470H-99Q-118 471 -119 447Z',
      grad(c,-121,50,119,53,'#3e5067','#b8c3c6','#dfded0','#a3b3bb','#47596c','#1b2c43'))
    tooth(c,linen,-120,-92,245,572,6600,311,'#fff5e33b','#1b34451c',.16)
    aura(c,5,25,150,105,'#0a1727',.99)
    const pillow=path(c,'M-105 -68Q-106 -84 -78 -75C-37 -68 6 -83 60 -74L104 -79Q97 -50 106 -20Q112 6 102 26L106 57Q96 53 83 58C31 71 -25 47 -92 59L-108 65Q-101 37 -108 18Q-113 1 -106 -26Z',
      grad(c,-62,-81,26,62,'#9eadb6','#eee9d7','#fff4d9','#b7c5c9','#596d81','#27384f'),'#72828d',1.2)
    c.save()
    c.clip(pillow)
    aura(c,-3,-3,76,74,'#293947',.85)
    aura(c,25,13,78,57,'#142138',.99)
    for(let i=0;i<56;i++){
      const a=rand()*Math.PI*2
      const x=cos(a)*112,y=sin(a)*78
      fold(c,x,y,Math.atan2(-y,-x)+rand()*.45-.23,18+rand()*49,2+rand()*12)
    }
    ink(c,'M-100 -67Q-93 -71 -74 -68C-28 -63 0 -79 58 -67L97 -72M-103 51Q-94 33 -103 12L-99 -35','#fff2d3c9',1.2)
    ink(c,'M-103 -67Q-97 -46 -104 -21M98 -68Q95 -52 102 -18M-87 -71Q-49 -64 -27 -70','#5a6b7b9e',.66)
    c.restore()
    tooth(c,pillow,-110,-80,220,150,7600,91,'#fff9dc54','#45526b24',-.25)
    // 睡衣肩线、锁骨、敞开的衣领和纽扣。
    const gown=path(c,'M-20 23C-35 37 -65 28 -73 55Q-84 73 -86 157L86 153Q83 62 66 47Q55 36 25 32L21 22Z',
      grad(c,-76,35,79,83,'#475f74','#98abb4','#697f90','#33465c','#1a2a42'))
    for(const x of [-67,-51,36,54,73]) fold(c,x,45,1.49,94,12)
    tooth(c,gown,-87,22,176,123,3350,74,'#dde6dc50','#28374b40',1)
    path(c,'M-19 8L-24 39Q-19 50 -9 64L21 42 18 4Z',grad(c,-18,19,8,53,'#332735','#61413c','#aa735a','#c8a283','#674c43'))
    ink(c,'M-20 39Q-14 45 -12 53M-9 60Q-2 46 14 41','#ecd1a5a3',1.3)
    path(c,'M-22 26Q-40 37 -33 60L-22 51 -7 69Q-21 44 -22 26M16 23Q35 31 36 53L23 48 -6 70Q10 48 16 23',
      grad(c,-27,35,37,60,'#f6e7ca','#98acb6','#485f74'),'#37475c',.9)
    ink(c,'M-7 68L-3 114M-33 56L-22 48 -13 56M-4 66L22 45 33 50','#e5e6d4a6',1)
    for(const y of [74,94]){
      oval(c,-1,y,3,3.2,'#273444')
      oval(c,-2,y-1,2.5,2.4,'#c9c3ac')
      oval(c,-2,y-1,.8,.6,'#433d35')
    }
    aura(c,5,4,44,49,'#140f1b',.95)
    for(const x of [-125,125]){
      box(c,x-5,-88,10,558,grad(c,x-5,0,x+5,0,'#0c1622','#988366','#3f4549','#081427'))
      for(let i=0;i<72;i++){
        const y=rand()*540-78
        line(c,x-3,y,x-2,y+rand()*8,'#c9ac7e99',rand()*2)
      }
    }
  })
  const quilt=plate('cotQuilt',-130,41,260,459,2,c=>{
    const rand=seedRandom(514)
    const cloth=path(c,'M-118 95Q-80 80 -65 84C-30 90 -22 77 6 76Q38 74 76 90L116 86Q126 118 117 174Q124 216 118 256L122 352 117 465Q86 480 61 471Q-5 466 -39 476L-120 469Q-124 399 -118 356L-122 242Q-114 205 -121 176Z',
      grad(c,-123,99,119,109,'#405674','#91a6b6','#e1e5dd','#f4ecd8','#bfcbd0','#738ca0','#344962','#172638'))
    c.save()
    c.clip(cloth)
    aura(c,-17,127,93,83,'#ffffe9',.74)
    aura(c,-2,336,22,140,'#20314c',.43)
    aura(c,31,265,34,148,'#ffffdd',.34)
    for(let i=0;i<82;i++){
      const side=i%2?1:-1,y=rand()*369+100
      fold(c,side*(125-rand()*39),y,(side===1?Math.PI:0)+rand()*1.18-.59,12+rand()**2*72,rand()*15+2)
    }
    for(const args of [[-73,114,.95,195,21],[47,122,1.88,84,16],[-48,276,1.44,147,29],[76,286,1.97,151,13],[-15,255,1.48,184,11],[-68,428,-.34,97,27],[48,184,2.76,113,14]]) fold(c,...args)
    path(c,'M-123 68L121 64 124 126C72 147 33 104 -22 123Q-59 134 -122 135Z','#2035507d')
    path(c,'M-123 65L124 58 124 120C69 143 40 100 -24 119Q-67 132 -124 129Z',grad(c,-110,79,112,115,'#8495a3','#e5e5da','#fff8e2','#c2cdd0','#546980'))
    ink(c,'M-119 123C-35 125 -18 99 48 112Q98 125 119 115','#6b7a858c',1)
    ink(c,'M-116 126C-35 128 -18 102 48 115Q98 128 119 118','#faf1d4',1.3)
    c.restore()
    tooth(c,cloth,-120,76,244,399,11700,180,'#fff6da3a','#2a3d5b24',-.14)
  })
  function rail(c,y,height) {
    const top=y-height
    const iron=grad(c,-132,0,132,0,'#121c2a','#aa946d','#304254','#131d29','#61717a','#101a2b')
    for(let x=-90;x<=90;x+=30){
      line(c,x,y,x,top+4,'#112033',5)
      line(c,x-1,y,x-1,top+4,'#988973',1.2)
    }
    const arc=`M-126 ${y+3}V${top+14}q0 -15 16 -15Q0 ${top-13} 110 ${top-1}q16 0 16 15V${y+3}`
    ink(c,arc,'#061323',10)
    ink(c,arc,iron,7)
    c.save()
    c.translate(-1,-2)
    ink(c,arc,'#cdb988',1.2)
    c.restore()
    for(const x of [-126,126]){
      const brass=grad(c,x-9,0,x+9,0,'#291f23','#daa862','#916338','#2f2827','#132332')
      box(c,x-6,top-3,12,height+10,brass)
      for(const v of [top+1,top+7,y-4]) oval(c,x,v,8,3,brass)
      oval(c,x,top-8,9,9,brass)
      oval(c,x-3,top-12,2.7,2,'#ffe4ac')
    }
  }
  // 单独给同一张肖像退去血色，保留受光一侧的暖边。
  const portrait=plate('palePaul',-116,-148,247,284,1.85,c=>{
    paul(c,0,0,1,0,1,-.46,0,true)
    const pixels=c.getImageData(0,0,c.canvas.width,c.canvas.height)
    const rgb=pixels.data
    for(let i=0;i<rgb.length;i+=4){
      if(!rgb[i+3]) continue
      const grey=.3*rgb[i]+.56*rgb[i+1]+.14*rgb[i+2]
      rgb[i]=grey*.64+rgb[i]*.43
      rgb[i+1]=grey*.62+rgb[i+1]*.46+3
      rgb[i+2]=grey*.68+rgb[i+2]*.38+12
    }
    c.putImageData(pixels,0,0)
    c.globalCompositeOperation='source-atop'
    aura(c,52,29,96,112,'#142742',.42)
    aura(c,-50,-27,96,140,'#ffeac5',.16)
    ink(c,'M-74 40Q-62 79 -48 94M-80 -33Q-85 -20 -78 -5','#ffe6af',1.6)
    ink(c,'M-43 62l2 4 -1 4M-31 68l-1 4M-25 65l2 4','#734b46',1)
    ink(c,'M-41 71l6 1M-29 70l3 1','#f1d6b2',1.4)
  })
  function patient(c) {
    portrait(c)
    c.scale(.93,1)
    const shake=sin(47*t)*tremor
    for(const [x,y,s] of [[-62,1,.7],[-4,-1,1]]){
      place(c,x,y+.7*shake,0,s,c=>{
        ink(c,'M-20 4Q-3 10 20 0','#2b2224',1.9)
        for(let i=0;i<12;i++){
          const u=i*3-15,v=5.6-.11*u-.007*u*u
          line(c,u,v,u+1.5+i*.18,v+2.6+shake,'#291f21',.75)
        }
      })
    }
    const gap=1.3+1.6*breath+shake*.9
    path(c,`M-54 66Q-36 64 -12 70Q-33 ${67+gap*1.6} -54 66Z`,'#422c30')
    ink(c,`M-44 ${69+gap}q5 2 13 1`,'#f0cdb7a6',1.4)
  }

  ctx.save()
  ctx.translate(eyeX,eyeY)
  ctx.scale(zoom,zoom)
  winter(ctx)
  // 窗外轻雪在近景玻璃之后下落。
  if(pan<1){
    ctx.save()
    ctx.beginPath()
    ctx.rect(-697,-513,391,324)
    ctx.clip()
    for(let i=0;i<76;i++){
      const x=-696+(i*127.34+t*12+sin(t*4+i)*4)%384
      const y=-513+(i*51.7+t*(24+i%25))%328
      oval(ctx,x,y,.45+i%3*.35,1.45,'#fffce9c7',.37)
    }
    ctx.restore()
  }
  place(ctx,0,0,tilt,1,c=>{
    aura(c,32,195,229,434,'#010816',.97)
    aura(c,27,214,177,377,'#030b16',.99)
    aura(c,198,16,126,160,'#000814',.9)
  })
  place(ctx,191*cos(tilt)+17*sin(tilt),191*sin(tilt)-17*cos(tilt),tilt*.48,1,table)
  place(ctx,0,0,tilt,1,c=>{
    rail(c,-79,72-51*rise)
    bedding(c)
    place(c,0,0,-.56,.338,patient)
    place(c,0,-1.84*breath,0,1,quilt)
    // 四扇窗投下的阴影沿被面转折，眼睛正好留在两道阴影之间。
    c.save()
    c.clip(new Path2D('M-117 -80H116L121 464Q0 477 -119 466Z'))
    c.translate(0,5-10*ease(.35,2.28)+5*rise)
    c.transform(1,-.33,0,1,0,0)
    for(const v of [-58,54,166,278,390,502]){
      box(c,-160,v-19,320,39,grad(c,0,v-19,0,v+20,'#142b4700','#0d203c6b','#0b204074','#10223e65','#11223a00'))
    }
    box(c,49,-150,39,745,grad(c,49,0,88,0,'#10233f00','#10223f8c','#16335500'))
    c.restore()
    box(c,-121,-82,242,561,grad(c,0,-82,0,477,'#15355200','#1b344a0e','#0c234050','#03152a91'))
    rail(c,465,79-56*rise)
  })
  ctx.restore()

  // 入射光收窄，原先玻璃上明亮的格子只剩下几缕金边。
  aura(ctx,555-390*pan,148,466,407,'#f5f2d6',.36*(1-pan))
  aura(ctx,eyeX-54,eyeY-45,154+160*push,77+51*push,'#ffe2a1',.15-.06*rise,-.62)
  const shade=ease(.2,.83)
  ctx.save()
  ctx.globalAlpha*=shade
  box(ctx,0,0,793,720,grad(ctx,40,288,762,365,'#06121ff7','#09182bea','#0a1d32da','#09182bac','#0b192800'))
  ctx.restore()

  // 墙面和地板接力承接题字，沿斜光的透视排版，最后两笔压窄到病床二字下方。
  const [first,last]=shotLines
  ctx.save()
  ctx.translate(91-23*rise+70*(1-pan),142+17*rise)
  ctx.transform(1,-.059+.031*rise,.034,1,0,0)
  function row(words,x,y,start,delay,size,accent,large) {
    for(const [i,ch] of Array.from(words).entries()){
      const gold=accent.includes(ch), punct='，。'.includes(ch)
      const h=gold?large:size, advance=punct?h*.52:h*1.03
      const alpha=ease(start+i*delay,start+i*delay+.19)
      const u=x+advance*.5,v=y+(1-alpha)*8
      letter(ctx,ch,u+2,v+3,h,'#071120',0,.89*alpha)
      letter(ctx,ch,u,v,h,gold?'#f4c580':'#f0e6d2',0,alpha)
      x+=advance
    }
  }
  row(first.slice(0,5),3,0,.48,.073,45,'二十四岁',63)
  row(first.slice(5,12),28,86,1.01,.084,47,'瘫痪',59)
  row(first.slice(12),91,165,1.89,.09,48,'失明',63)
  row(last.slice(0,7),12,282,2.69,.069,45,'缩',57)
  row(last.slice(7),46,367,3.18,.071,51,'病床',72)
  const end=ease(3.42,3.8)
  if(end>0){
    ctx.save()
    ctx.beginPath()
    ctx.rect(184,401,178*end,32)
    ctx.clip()
    path(ctx,'M189 420Q256 401 355 410Q253 407 189 420Z','#e9b970')
    ink(ctx,'M213 421Q267 410 342 414','#ffdb8da8',1.2)
    ctx.restore()
  }
  ctx.restore()
}
