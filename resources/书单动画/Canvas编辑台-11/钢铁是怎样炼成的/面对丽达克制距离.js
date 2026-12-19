function drawShot(ctx,t) {
  const {plate,grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pulse=(a,w)=>Math.exp(-(((t-a)/w)**2))
  const reach=ease(.26,1.52), pull=ease(2.28,3.62), step=ease(3.14,4.33)
  const nod=pulse(4.55,.26), dim=ease(3.12,4.35)
  const zoom=ease(.48,1.59)-ease(2.28,3.8)
  const gold='#ffda90', night='#101726'
  const room=plate('ritaOffice',-80,-50,1440,810,1.25,c=>{
    const rand=seedRandom(23)
    box(c,-80,-50,1440,810,grad(c,0,0,1170,320,'#473836','#bb8153','#534647','#16283a','#091526'))
    box(c,168,-50,786,496,grad(c,0,0,0,440,'#a16657','#ffe3a1','#fca05a','#695865'))
    aura(c,535,151,236,196,'#fff9c9',.95)
    oval(c,533,153,43,43,'#fff9cd')
    // 街对面的烟囱、屋脊和石板路上最后一点反光
    for(let i=0;i<8;i++){
      const x=165+104*i,y=215+rand()*60
      box(c,x+18,y-54,12,52,'#885550')
      path(c,`M${x} ${y}l43 -45 61 42v105h-104Z`,grad(c,x,y-44,x,y+104,'#794748','#c7855f','#584353'))
      for(let j=0;j<3;j++){
        box(c,x+11+j*29,y+12,14,34,'#56374598')
        box(c,x+12+j*29,y+14,5,19,'#fdb35d88')
      }
    }
    path(c,'M168 435L549 306H617L951 435Z',grad(c,550,310,554,436,'#f6ae68','#544454'))
    for(let i=0;i<620;i++){
      const y=310+rand()*123,x=575+(rand()-.5)*(y-287)*5
      line(c,x,y,x+rand()*23,y-1,i%3?'#ffe59665':'#301d3477',rand()*3)
    }
    for(const x of [154,389,654,922]){
      box(c,x,-50,27,495,grad(c,x,0,x+27,0,'#f5b771','#683e2e','#291e26','#55332b'))
      line(c,x+23,0,x+23,420,'#d8904a',2)
    }
    for(const y of [79,419]){
      box(c,150,y,805,24,grad(c,0,y,0,y+24,'#f2b061','#673928','#211b21'))
    }
    aura(c,504,216,353,330,'#ffb352',.44)
    // 旧椅的弯木搭脑
    for(const x of [201,1113]){
      const wood=grad(c,x-75,266,x+60,404,'#221821','#ac6b39','#362329','#141524')
      for(let j=-2;j<=2;j++)box(c,x+j*35-6,312,13,201,wood)
      place(c,x,306,0,1,c=>{
        path(c,'M-88 -4Q0 -50 88 -4L84 39Q0 3 -84 39Z',wood,'#c68a56',2)
        ink(c,'M-68 -8Q-40 -22 -24 -21M45 -14L78 -2','#ffd190',2)
      })
    }
    box(c,-80,482,1440,278,grad(c,0,482,34,713,'#9b5c38','#3a2c2c','#18212c','#0c1724'))
    path(c,'M456 482H665L302 720H-80V676Z',grad(c,549,482,500,606,'#ffbd65','#dc733600'))
    for(let i=0;i<1250;i++){
      const x=rand()*1370-71,y=483+rand()*223
      line(c,x,y,x+rand()*185,y-3,i%3?'#ffc18112':'#070e1950',rand()*1.6)
    }
    for(let j=0;j<12;j++){
      const x=995+rand()*22,y=571-j*6
      path(c,`M${x} ${y}l194 -10 46 20 -196 11Z`,grad(c,x,y,x+200,y,'#e6b775','#837364','#323340'),'#291f27')
    }
    // 黄铜灯座与透明玻璃罩
    const brass=grad(c,108,0,211,0,'#181422','#a85b2c','#ffe199','#93512a','#341f25','#cb8652')
    path(c,'M104 565Q93 546 140 523L135 491Q112 489 116 467H201Q208 489 180 491L177 523Q222 538 212 565Q162 579 104 565Z',brass)
    path(c,'M126 467C82 416 149 399 135 322H181C167 400 236 409 191 467Z',
      grad(c,116,0,202,0,'#ffdaa693','#f3c59510','#ffbb572a','#fffcd98a'),'#ffda95')
    ink(c,'M127 454Q115 432 136 403M177 354L180 385','#fff6d5',3)
    oval(c,158,469,44,6,brass)
  })

  const rita=plate('ritaBob',-114,-146,225,280,1.65,c=>{
    const hair=grad(c,-91,-87,35,87,'#192034','#753e29','#372027','#161724')
    path(c,'M-87 62C-124 -68 -61 -150 34 -113Q122 -89 84 15L91 56Q44 88 -87 62',hair,gold,2)
    const skin=path(c,'M-54 -52Q-32 -102 52 -72Q77 -53 72 -19L74 18Q68 74 40 95Q27 110 4 99Q-36 77 -56 43Z',
      grad(c,-58,36,75,5,'#573136','#b86448','#edac78','#ffe1a1'))
    tooth(c,skin,-60,-70,142,176,2100,19,'#ffe0bc55','#67232622')
    aura(c,4,26,40,28,'#da553a',.6)
    aura(c,33,-47,45,30,'#ffe5ac',.56)
    path(c,'M40 -8Q42 17 55 31L42 39 28 36Q39 28 40 -8',grad(c,30,31,54,26,'#ac5539','#ffce8d','#fff1b7'))
    ink(c,'M29 35Q31 30 39 36M47 37L54 32','#763425',1.6)
    for(const x of [7,57]){
      aura(c,x,-5,27,18,'#8c4839',.65)
      place(c,x,0,0,x===7?1:.74,c=>{
        path(c,'M-24 -13Q-10 -28 18 -15L18 -11Q-9 -21 -24 -13','#412027')
        ink(c,'M-20 -5Q-4 -17 16 -3','#793428',1.5)
      })
    }
    path(c,'M-70 75C-120 11 -107 -119 -16 -123Q58 -142 93 -53Q101 -21 84 21Q87 -48 30 -72Q12 -32 -39 -12Q-44 51 -18 77Q-51 64 -63 48L-48 76Z',hair,'#382126')
    const rand=seedRandom(477)
    for(let i=0;i<94;i++){
      const u=rand()
      ink(c,`M${29+u*8} ${-72-u*43}C${-11+u*34} -12 ${-80-u*41} -40 ${-29-u*47} ${66+u*8}`,
        i%4?'#130f1957':'#ce794884',rand()*2)
      ink(c,`M17 ${-80-u*38}Q${77+u*30} ${-65-u*43} 85 ${6-u*55}`,i%3?'#26142177':'#ffad5b8a',1.3)
    }
    ink(c,'M-35 -117Q51 -150 86 -74Q99 -46 92 -26M69 47Q57 84 34 99',gold,2)
  })

  function portrait(c){
    rita(c)
    const close=pulse(3.78,.102)+dim*.19
    for(const x of [7,57])place(c,x,0,-.055,x===7?1:.72,c=>{
      const lid=`M-21 1Q-4 ${-16+close*25} 18 2`
      c.save()
      c.clip(path(c,lid+'Q0 14 -21 1','#ffdfbc'))
      const gaze=5-3*dim
      oval(c,gaze,1+dim*3,8,9,'#283436')
      oval(c,gaze,2+dim*3,6,6,'#677668')
      oval(c,gaze,dim*3,5,6,'#101421')
      oval(c,gaze+3,-2+dim*3,2.2-dim,2-dim,'#fffbd3')
      c.restore()
      ink(c,lid+'M-21 1L-26 -3','#301520',2.6)
      ink(c,'M-13 6Q0 11 13 5','#953f32')
    })
    const y=54-4*dim
    path(c,`M9 ${y}Q22 55 31 54Q36 51 49 56Q31 74 9 ${y}`,'#b04b43')
    ink(c,`M9 ${y}Q26 61 49 56`,'#63252a',1.6)
    line(c,27,62,35,62,'#ffa485',2)
  }
  function person(man){
    const c=ctx
    const x=man?922-22*reach+25*pull+95*step:342+13*reach-9*dim
    const y=man?156+9*reach-12*pull+6*pulse(3.8,.21):179+4*dim
    const light=man?'#cac090':'#8f8790', mid=man?'#626448':'#404454'
    const cloth=(c,a,b,u,v)=>grad(c,a,b,u,v,light,mid,'#27303a',night)
    c.save()
    c.translate(x,y)
    if(man)c.scale(-1,1)
    plate(man?'ritaTunic':'ritaCoat',-160,28,274,332,1.5,c=>{
      const coat=path(c,'M-145 343L-122 150Q-116 115 -50 98L21 89Q106 116 90 231L76 343Z',cloth(c,81,115,-99,274))
      tooth(c,coat,-142,91,235,255,5500,7,'#fdcca445','#06132444',1.2)
      path(c,'M-53 43L-55 102 20 158 42 110 22 54Z',grad(c,-30,91,26,53,'#bb714b','#642f29','#301723'))
      path(c,'M-62 95L22 153 41 102 62 130 29 237Z',grad(c,0,104,44,216,'#867363','#fff1c6',mid))
      path(c,'M-62 83L22 151 0 182 -84 110Z M22 151L36 93 62 115 50 177Z',grad(c,0,91,20,177,man?light:'#fff8d9',man?mid:'#bda78c'),'#443733',2)
      if(man){
        path(c,'M-83 115L-54 97 75 293 43 305Z',grad(c,-40,149,-13,129,'#24191c','#83502c','#352422'),'#c3874b')
        path(c,'M-128 278L78 267 75 309 -131 321Z','#402322','#b7804d',2)
        box(c,7,274,53,33,'#ba935b')
        box(c,12,279,43,23,'#50332a')
      }else{
        path(c,'M-65 87L35 253 -81 160 -54 144 -98 128Z M38 243L58 108 84 157 66 159 79 170Z',cloth(c,-15,99,13,237),'#998376')
      }
      for(const v of [247,314])oval(c,32,v,6,6,grad(c,30,v-6,36,v+5,gold,night))
      ink(c,'M58 110Q91 129 92 201M88 219L82 266',gold,2)
    })(c)
    if(man){
      c.save()
      c.scale(-1,1)
      paul(c,-9*nod,12*nod,.78,-.025-.14*reach+.15*pull-.24*nod,
        pulse(2.21,.085)+.82*nod,.23-.58*reach+.39*pull,-.7+.88*reach-.95*pull)
      c.restore()
    }else place(c,0,3*dim,-.075+.13*dim,.74,portrait)

    // 肘向外打开，腕随书走，袖口始终垂直于前臂。
    const wx=man?101+78*reach-99*pull:105+37*reach-47*dim
    const wy=(man?451-34*reach+24*pull:462-49*reach+39*dim)-y
    const ex=man?-71+78*reach-99*pull:-79+55*reach-50*dim
    const ey=452-y+8*reach-17*pull
    function sleeve(ax,ay,bx,by,fore){
      const len=Math.hypot(bx-ax,by-ay)
      place(c,ax,ay,Math.atan2(by-ay,bx-ax),1,c=>{
        const w=fore?34:48
        c.scale(len/170,w/40)
        path(c,'M-22 -37Q8 -55 70 -39L113 -42 132 -36 157 -38Q199 -30 195 14Q191 42 155 42L108 34 94 38 22 46Q-66 50 -22 -37',cloth(c,0,-47,6,51))
        ink(c,'M-28 -31Q-6 -53 71 -39L109 -41M128 -34L158 -36','#efbd77',2)
        path(c,'M89 -39L148 4 103 -21 114 -12 38 -35 92 -26 M91 36L147 11 115 35','#10162775')
        ink(c,'M13 -32L57 -29M115 -34L150 -8M89 30L142 7','#ffe9ad4a',2)
        if(fore){
          box(c,140,-39,37,79,cloth(c,0,-41,0,45))
          line(c,144,-36,144,36,night,2)
          oval(c,160,7,6,6,'#201f20')
          oval(c,159,5,4,3,'#ae9560')
        }
      })
    }
    sleeve(-79,160,ex,ey,false)
    sleeve(ex,ey,wx,wy,true)
    place(c,wx,wy,man?-.06+.22*pull:-.08+.19*dim,1,c=>{
      const skin=grad(c,0,-26,0,29,'#fff0bc','#eba26c','#a54f37','#502833')
      if(man){
        path(c,'M-4 -14Q24 -24 49 -8L81 5Q91 26 54 35Q34 39 -3 20Z',skin)
        path(c,'M11 -18L128 -18 158 -2 31 0Z','#71342a',gold)
        box(c,30,0,127,14,grad(c,0,0,0,14,'#926039','#ffdf94','#c68046'))
        for(const v of [3,7,11])line(c,66,v,156,v-.6,'#98612e')
        ink(c,'M158 15H29L11 -4V-18L30 0H158','#492127',4)
        ink(c,'M30 -2L155 -3M115 -17L131 -5',gold,1.6)
        for(let j=0;j<4;j++)place(c,39+13*j,20-j*2,.34,1,c=>{
          path(c,'M-6 8Q-11 -11 0 -11Q7 -11 7 3L5 10',grad(c,-7,-6,6,9,'#ffce88','#984635','#4b2324'))
        })
        path(c,'M-7 -17Q14 -33 34 -28L56 -25Q98 -25 91 -14Q85 -7 55 -9L29 0 5 14 -6 14',skin)
        oval(c,81,-18,9,4,'#ffd49c')
        ink(c,'M-6 -18Q16 -34 36 -28L82 -24',gold,2)
      }else{
        path(c,'M-6 -16L40 -25Q57 -27 90 -17Q100 -14 95 -8L73 -6 55 12 29 19 -5 16Z',skin)
        for(let j=0;j<4;j++)place(c,38-j*4,-19+j*9,.13+j*.065,1-j*.089,c=>{
          path(c,'M-4 -5L26 -7 58 -2Q68 5 57 7L27 5 0 8',grad(c,0,-6,0,9,'#ffe2a4','#df8d61','#884137'))
          ink(c,'M24 -4L27 0M51 1L58 2','#ffca94',1.6)
        })
        ink(c,'M-5 -16L39 -26 67 -25 97 -16','#ffeca8',2)
      }
    })
    c.restore()
  }

  ctx.save()
  ctx.translate(640,360)
  ctx.scale(1+.84*zoom,1+.84*zoom)
  ctx.translate(-640,-360-46*zoom)
  room(ctx)
  const flicker=Math.sin(t*15)+Math.sin(t*23)
  aura(ctx,158,439,180,191,'#ff9421',.52+.03*flicker)
  oval(ctx,158,441,9,24+flicker,'#ffcf56')
  oval(ctx,158,448,5,15,'#fffdd4')
  person(false)
  person(true)
  aura(ctx,610,396,167,54,'#ffc049',.28*pulse(1.86,.4),-.52)
  box(ctx,783,0,535,482,grad(ctx,783,0,1084,0,'#09264a00',`rgba(6,27,53,${.23+.38*step})`))
  // 暮光照出桌上的两页手记。笔记递出，纸页分向两边。
  place(ctx,640,575+122*zoom,-.035,1,c=>{
    c.transform(1,0,-.16,.95,0,0)
    shotLines.forEach((row,i)=>{
      const side=i?1:-1
      place(c,side*(215+16*pull),i?30:0,i?.084:-.055,1,paper=>{
        const page='M-209 -73L202 -74 210 65 178 68 176 74 -191 80 -206 71Z'
        aura(paper,4,33,319,125,'#050915',.86)
        path(paper,page,grad(paper,-188,-44,192,64,...(i?['#b4a386','#dfca9e','#988975']:['#ad8057','#ffdda0','#d5b481'])),'#654c35',2)
        ink(paper,'M-198 59L194 53M-191 -57L196 -60','#71463261',1.4)
        const split=row.indexOf('，')+1
        let x=-178
        Array.from(row).forEach((ch,j)=>{
          if(j===split) x=-159
          const accent=(i?'克制退回距离':'丽达束缚').includes(ch)
          const size=accent?45:34,y=j>=split?25:-26
          const alpha=ease((i?2.94:.03)+j*.036,(i?3.13:.19)+j*.036)
          letter(paper,ch,x+size/2,y,size,accent?'#872912':'#211c23',0,alpha)
          x+=size
        })
      })
    })
  })
  const slide=ease(0,1.04)
  const frame=grad(ctx,154-430*slide,0,248-430*slide,0,'#060d18','#34262a','#91562f')
  place(ctx,221-430*slide,-40-184*slide,.054,1,c=>{
    box(c,-67,0,94,824,frame)
    box(c,-300,110,1120,34,grad(c,0,110,0,144,'#322126','#090f19','#a26238'))
    line(c,26,0,26,810,'#e4a15b',3)
  })
  ctx.restore()
}
