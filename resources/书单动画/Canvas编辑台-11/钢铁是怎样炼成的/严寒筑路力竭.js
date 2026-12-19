function drawShot(ctx,t) {
  const {sin,cos,PI}=Math
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pulse=(at,w)=>Math.exp(-(((t-at)/w)**2))
  const down=ease(-.12,1.53), push=ease(.77,2.37), low=ease(3.03,4.75)
  const heave=.16*ease(1.24,1.57)+.84*ease(1.57,2.31)-.08*pulse(2.52,.1)-ease(2.62,3.1)
  const brace=ease(3.05,3.86), fall=ease(3.87,4.58)
  const pant=sin(t*9)*2.4+3*pulse(4.69,.12)
  const cache=sheet.boyarka ||= {}
  function plate(name,x,y,w,h,r,paint) {
    cache[name] ||= sheet(Math.ceil(w*r),Math.ceil(h*r),c=>{
      c.scale(r,r)
      c.translate(-x,-y)
      c.lineCap=c.lineJoin='round'
      paint(c)
    })
    return c=>c.drawImage(cache[name],x,y,w,h)
  }
  function grad(c,x,y,u,v,...colors) {
    const g=c.createLinearGradient(x,y,u,v)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    return g
  }
  function path(c,d,fill,edge,w=1) {
    const p=new Path2D(d)
    if(fill){ c.fillStyle=fill; c.fill(p) }
    if(edge){ c.strokeStyle=edge; c.lineWidth=w; c.stroke(p) }
    return p
  }
  function ink(c,d,color,w=1){path(c,d,null,color,w)}
  function line(c,x,y,u,v,color,w=1) {
    c.beginPath()
    c.moveTo(x,y)
    c.lineTo(u,v)
    c.strokeStyle=color
    c.lineWidth=w
    c.stroke()
  }
  function box(c,x,y,w,h,color){c.fillStyle=color; c.fillRect(x,y,w,h)}
  function oval(c,x,y,w,h,color,a=0) {
    c.beginPath()
    c.ellipse(x,y,w,h,a,0,2*PI)
    c.fillStyle=color
    c.fill()
  }
  function place(c,x,y,a,s,paint) {
    c.save()
    c.translate(x,y)
    c.rotate(a)
    c.scale(s,s)
    paint(c)
    c.restore()
  }
  function fleck(c,p,x,y,w,h,n,seed) {
    const rand=seedRandom(seed)
    c.save()
    c.clip(p)
    for(let i=0;i<n;i++){
      const u=x+w*rand(),v=y+h*rand()
      line(c,u,v,u+rand()*1.6,v+rand()*2.6,i%3?'#040c1b36':'#ffebcb38',rand()*1.3)
    }
    c.restore()
  }

  // 云下的雪坡分三层，背风侧留着针叶的深色。
  const forest=plate('forest',-430,-560,2410,1100,1,c=>{
    const rand=seedRandom(1921)
    box(c,-430,-560,2410,1100,grad(c,0,-390,0,420,'#0c1d31','#425d73','#98adb8','#60798d'))
    aura(c,966,149,542,361,'#ffdeb0',.92)
    for(let i=0;i<240;i++){
      aura(c,rand()*2250-370,rand()*810-510,90+rand()*390,9+rand()*60,
        i%3?'#dae4e8':'#13263e',rand()*.17,-.19)
    }
    function pine(x,y,h,tone,light){
      const lean=rand()*.066
      line(c,x,y,x-h*lean,y-h,tone,h*.009)
      for(let j=0;j<43;j++){
        const f=.05+j*.021, side=j%2?1:-1
        const root=x-h*lean*(1-f),v=y-h+h*f
        const w=side*h*(.016+f*.155)*(.44+rand()*.69)
        const b=v+Math.abs(w)*(.42+rand()*.51)
        path(c,`M${root} ${v} Q${root+w*.37} ${b} ${root+w} ${b} l${-w*.42} ${h*.021} L${root+w*.73} ${b+.036*h} L${root} ${v+h*.04}Z`,tone)
        for(let k=0;k<6;k++){
          const u=rand(),a=root+w*u,z=v+(b-v)*(2*u-u*u)
          line(c,a,z,a+w*.22,z+h*rand()*.045,tone,h*.007)
          if(k%2) line(c,a,z,a+w*.15,z+h*.005,light,h*.006)
        }
      }
    }
    for(let j=0;j<3;j++){
      for(let x=-380;x<1970;x+=12+j*22+rand()*32){
        const gap=Math.min(1,Math.abs(x-921)/410)
        const h=(145+j*93+rand()*255)*(.29+gap*.83)
        pine(x,329+j*25+rand()*37,h,['#5a738474','#314a60a1','#11293dd9'][j],'#d8eaed68')
      }
      aura(c,843,302,1240,222,'#b7cbd4',.5)
    }
    aura(c,920,242,322,387,'#ffe1b1',.65,.63)
    for(let i=0;i<93;i++){
      const x=938+(rand()+rand()-1)*220
      line(c,x,-60,x-254,434,'#fff7d607',rand()*42)
    }
    // 下陷的屋脊和半封死的窗。
    for(const [x,y,s] of [[1370,386,.69],[1284,414,1],[548,388,.63]]){
      place(c,x,y,0,s,c=>{
        box(c,-157,-129,333,129,'#273446')
        for(let i=-157;i<171;i+=12){
          box(c,i,-128,11,128,grad(c,i,0,i+11,0,'#796e62','#42474a','#2a3241'))
          line(c,i+4,-111,i+rand()*9,-6,'#15192499')
        }
        path(c,'M-68 0V-130L53 -199 175 -129V0Z','#333641')
        for(let k=0;k<11;k++) line(c,-65,-k*12,171,-k*12,'#655851',9)
        path(c,'M-200 -118L-85 -207 56 -204 202 -115 52 -182 -80 -103Z','#172538')
        path(c,'M-208 -127L-90 -212 58 -212 206 -121 52 -192 -76 -114Q-140 -128 -208 -127Z',grad(c,0,-211,0,-115,'#ccdae0','#607b90','#e6ebde'))
        box(c,-37,-89,61,66,'#111c29')
        for(let k=0;k<4;k++) box(c,-32+k%2*26,-83+Math.floor(k/2)*28,22,24,k===2?'#bb804f':'#71828a')
        line(c,-43,-39,28,-66,'#302d2e',10)
        box(c,81,-101,54,101,'#141e29')
        ink(c,'M-183 1Q-81 -22 6 -4L168 -11 201 0','#94acbc',14)
      })
    }
  })
  const bed=plate('bed',-430,311,2410,840,1.2,c=>{
    const rand=seedRandom(310)
    box(c,-430,315,2410,823,grad(c,0,315,0,840,'#a2bbc600','#aec3cb','#688398','#2a4057','#142338'))
    for(let i=0;i<5000;i++){
      const x=rand()*2320-375,y=391+rand()*642,d=(y-300)/320
      const mud=Math.abs(x-698-(y-330)*.94)<(y-330)*.94
      oval(c,x,y,d*(2+rand()**3*79),d*(.4+rand()*5),
        mud?['#1c26337a','#5e4d4185','#e3f3ff60','#10172980'][i%4]:['#dceffb47','#18293950','#86a2b786'][i%3],-.12+rand()*.16)
    }
    // 枕木间的泥水与另一侧已钉牢的钢轨。
    for(let d=38;d<790;d*=1.133){
      const x=678+.94*d,y=330+d
      place(c,x,y,-.103,d/320,c=>{
        box(c,-244,0,472,29,'#172333')
        box(c,-244,0,472,21,grad(c,0,0,0,21,'#a99279','#605953','#3c393b'))
        for(let i=0;i<44;i++){
          const a=rand()*387-238,b=rand()*20
          line(c,a,b,a+rand()*80,b-1,i%2?'#10182682':'#ffeac344')
        }
        ink(c,'M-247 4Q-211 -6 -135 3L-87 1M65 3L124 0 217 4','#c2d8e4',6)
        for(const a of [-149,149]) {
          box(c,a-19,1,38,18,'#293242')
          oval(c,a+12,9,5,4,'#afbbbf')
        }
      })
    }
    path(c,'M730 365L1802 1030H1712Z','#162435')
    path(c,'M730 365L1804 1013H1769Z','#dfd9bf')
    for(let i=0;i<1300;i++){
      const x=rand()*1580,y=420+rand()*470
      line(c,x,y,x+rand()**3*53,y-2,i%4?'#c9dded70':'#05112487',rand()*3)
    }
    aura(c,890,629,391,72,'#081222',.89,.1)
    aura(c,586,596,164,28,'#050d18',.85)
  })
  const stove=plate('stove',-60,-158,120,174,1.6,c=>{
    for(const x of [-26,22])line(c,x,0,x,-31,'#202531',7)
    box(c,-9,-142,18,64,grad(c,-9,0,9,0,'#151a21','#8e7261','#313041'))
    box(c,-14,-146,28,7,'#21212b')
    box(c,-36,-82,72,72,grad(c,-36,0,36,0,'#152332','#4e4745','#191c27','#ac6842'))
    for(const y of [-83,-74,-21,-10])oval(c,0,y,38,5,'#161d2a')
    box(c,-24,-61,40,33,'#0c1621')
    for(let i=0;i<5;i++)box(c,-20+i*7,-57,4,25,'#ffb94c')
    aura(c,0,-42,63,46,'#ff6c1c',.75)
  })
  // 镜头先掠过林梢，再靠近肩线，最后贴着枕木仰望。
  const zoom=.76+.28*down+.36*push-.24*ease(2.86,3.86)+.14*low
  const camX=871-29*push+85*low
  const camY=53+339*down-75*push+162*low+5*pulse(3.1,.07)+4*pulse(4.56,.08)
  ctx.save()
  ctx.translate(884,378)
  ctx.scale(zoom,zoom)
  ctx.translate(-camX,-camY)
  ctx.save()
  ctx.translate((camX-871)*.55,low*155-40*(1-down))
  forest(ctx)
  ctx.restore()
  ctx.save()
  ctx.translate(0,628)
  ctx.scale(1,1-.47*low)
  ctx.translate(0,-628)
  bed(ctx)
  place(ctx,1210,466,0,.86,c=>{
    stove(c)
    for(let i=0;i<19;i++){
      const f=(t*.54+i/19)%1
      aura(c,-f*173,-145-f*96+sin(13*f+t*4)*9*f,13+53*f,11+20*f,'#18202b',.31*(1-f),-.15)
    }
    aura(c,-4,-43,103,72,'#ff8736',.35+.09*sin(19*t))
    for(let i=0;i<13;i++){
      const f=(i/13+t*.91)%1
      line(c,-7-f*67,-48-f*78+sin(i)*12,-4-f*67,-45-f*78+sin(i)*12,'#ffd590',1.4*(1-f))
    }
  })
  ctx.restore()

  // 呢料的受光边、抽丝、补丁与雪粒烘在各段衣片上。
  const coat=plate('coat',-79,-201,162,280,1.7,c=>{
    const wool=path(c,'M-47 -154Q-33 -183 8 -178Q49 -175 53 -125L42 -42 64 21 75 54 19 43 6 52 -58 39 -53 6 -47 -36Q-69 -119 -47 -154Z',
      grad(c,-58,-75,56,-81,'#a18e77','#575858','#343e4b','#1a2738','#0d1828','#506176'),'#122032',2)
    aura(c,-20,-141,58,47,'#f1cb94',.24)
    path(c,'M-47 -105L-33 -67 11 -51 -41 -56 -18 -43 -41 -40 -32 -31 -45 -19M39 -92L21 -39 47 -54 30 -19 56 30 12 2 20 -43Z','#080f1f8f')
    ink(c,'M-46 -60Q-10 -44 36 -51M-47 -38L-27 -27M-45 36L6 44M23 37L65 47','#a9b3b363',1.4)
    ink(c,'M-39 -137L-18 -34 -24 42','#0e1825',4)
    ink(c,'M-42 -136L-21 -33 -27 36','#e9c39c80',1.4)
    for(let i=0;i<5;i++){
      const y=-111+i*31,x=-26+Math.min(i,2)*3
      oval(c,x,y,4,5,'#0a1524')
      line(c,x-3,y-2,x,y-4,'#e9c486',1.5)
    }
    path(c,'M-51 -28L45 -39 47 -25 -51 -15Z',grad(c,-47,-30,44,-31,'#7a5940','#332929','#171b26'),'#121722')
    ink(c,'M-31 -30L-11 -32 -9 -20 -29 -18Z','#b39164',2)
    const scarf=path(c,'M-47 -158Q-63 -172 -49 -192L-33 -198 14 -191 36 -161 -31 -113Z',
      grad(c,-43,-169,17,-136,'#944e33','#713229','#361f26','#161e2a'))
    path(c,'M-51 -179Q-32 -154 25 -172Q9 -158 -30 -158L-40 -164L-31 -161Z','#351c25')
    ink(c,'M-51 -174Q-29 -151 18 -164M-37 -143L-10 -149M-43 -151L-26 -142M-48 -180Q-26 -161 7 -169','#efaf7e80',2)
    fleck(c,scarf,-54,-194,79,79,900,842)
    path(c,'M16 -183L49 -152 23 -148 34 -138 -26 -88Z',grad(c,4,-171,37,-140,'#899397','#414a55','#172333'),'#1c2633')
    ink(c,'M15 -181L-25 -96 25 -138M-48 -158L-52 -132','#f3d8a4',1.8)
    fleck(c,wool,-60,-178,128,235,3300,213)
  })
  function makeLimb(key,width,light,mid,dark,cuff){
    return plate(key,-37,-35,74,150,1.7,c=>{
      c.scale(width/30,1)
      const piece=path(c,'M-28 0Q-27 -30 2 -27Q33 -25 29 14L23 56 28 64 22 69 25 83 19 102Q3 109 -19 103L-23 91 -21 79 -28 72 -23 62Z',
        grad(c,-30,20,29,24,light,mid,dark,'#0b1726','#354558'),'#111b29')
      path(c,'M-29 18L-9 36 -23 29 -11 58 -24 48M25 28L6 62 22 55 7 69 22 67 3 79 -18 75 6 70 -24 64 -2 62Z','#010b187d')
      ink(c,'M-26 31L-26 1Q-22 -24 1 -25M-24 64L4 70 -17 70M-19 82L9 75','#f0d2a481',1.5)
      ink(c,'M-19 3L-14 51M18 13L12 48M-17 89L16 84','#b4c3d043')
      if(cuff){
        path(c,'M-23 85L23 81 21 101 -20 105Z',grad(c,-23,90,23,91,light,mid,dark),'#0c1927')
        ink(c,'M-19 101L16 97M-21 89L17 85','#cebaa488',1.4)
        path(c,'M-16 9L8 3 15 36 -7 39Z','#56545591','#1b202a')
        c.setLineDash([2,3])
        ink(c,'M-13 11L6 6 12 34 -5 37Z','#dac598a8')
      }
      fleck(c,piece,-30,-26,60,136,1200,73)
    })
  }
  const upper=makeLimb('upper',29,'#ccb18a','#59606a','#253044',false)
  const sleeve=makeLimb('sleeve',23,'#b39c7e','#525761','#293341',true)
  const thigh=makeLimb('thigh',32,'#646b71','#434953','#242b37',false)
  const calf=makeLimb('calf',24,'#73767a','#404653','#202838',true)
  const boot=plate('boot',-65,-64,99,88,2,c=>{
    const shoe=path(c,'M-23 -54L20 -57 16 -27 23 -16 23 5 15 9 -3 7 -14 12 -54 10Q-63 -2 -50 -10L-27 -19 -18 -32Z',
      grad(c,-33,-44,17,8,'#b08b69','#50423c','#302a2d','#0c1522','#332e32'),'#111821',2)
    path(c,'M-58 3Q-41 9 -8 2L23 -1 24 9 -1 8 -22 14 -54 11Z','#0d1522')
    path(c,'M-42 -10L-25 -18 -18 -9 -26 -5 -34 -7Z','#151825')
    ink(c,'M-55 -3Q-50 -10 -40 -9L-34 -6M-19 -40L16 -46M-16 -29L7 -34M-14 -19L3 -23M-49 6L-19 8','#deb383',1.4)
    ink(c,'M-23 -51L19 -54M-18 -35L13 -39M-18 -25L6 -29M-22 -17L-10 -13','#171925',4)
    ink(c,'M-39 -10L-36 -4M-34 -12L-31 -6M-29 -14L-27 -8M-21 -52L-7 -52M-55 -4L-46 -7','#d5e2e5',2)
    fleck(c,shoe,-57,-55,82,66,910,904)
  })
  const mitt=plate('mitt',-24,-27,48,57,2,c=>{
    path(c,'M-18 -6L-15 -22 14 -20 17 6 10 17 -10 15Z',grad(c,-19,0,17,0,'#aa8b6b','#594c45','#181f2b'))
    for(let i=0;i<4;i++){
      place(c,-13+8*i,Math.abs(i-1)*-2,0,1,c=>{
        path(c,'M-4 -3Q0 -6 5 -2L5 14Q0 23 -4 15Z',grad(c,0,-3,0,19,'#8b7965','#52423a',i===1?'#b96646':'#1d2029'),'#211f25')
        ink(c,'M-3 0L2 -1M-2 7L2 6','#e0c7a4',1.2)
      })
    }
    path(c,'M-18 -10Q-26 -3 -13 9L-5 6 -10 -6Z','#82604c','#372e30')
    ink(c,'M-18 -9L-12 3M-16 -19L5 -17','#e1ded0',2)
  })
  const cap=plate('cap',-135,-181,270,294,1,c=>{
    const fur=path(c,'M-108 -65Q-121 -143 -54 -158Q20 -184 89 -145Q121 -117 111 -56L103 47 82 87 48 61 55 -49Q-30 -65 -108 -38Z',
      grad(c,-98,-130,89,-24,'#e0c9a5','#7a6b59','#463e3c','#24232a','#4d4741','#121b29'),'#17202b',3)
    path(c,'M-116 -41L-122 -91Q-120 -118 -81 -123L23 -122Q58 -119 53 -64L43 -44Q-26 -59 -116 -29Z',
      grad(c,-92,-124,-72,-33,'#988976','#55483c','#322c2e','#191e29'),'#352e2a',3)
    ink(c,'M-110 -93Q-104 -116 -67 -115L11 -115M45 -88L61 -116 95 -108M66 -42L64 53 82 64','#c3aa82',2.7)
    ink(c,'M-107 -115Q-61 -166 11 -158L53 -154M-115 -94L-119 -72M-78 -121L-39 -122','#f1e5c9',5)
    fleck(c,fur,-120,-170,240,252,6600,13)
    const rand=seedRandom(510)
    for(let i=0;i<940;i++){
      const x=rand()*150-109,y=-110+rand()*60-.084*x
      line(c,x,y,x-3,y+rand()*8,i%3?'#100e1957':'#d8b68b66',1.6)
    }
    for(let i=0;i<190;i++){
      const x=rand()*189-102,y=-162+x*x*.004+rand()*14
      oval(c,x,y,rand()*4,rand()*3,'#dce9eccc')
    }
  })
  function head(c,worker,x,y,angle){
    place(c,x,y,angle,.409,c=>{
      if(!worker){
        const blink=Math.min(1,pulse(1.49,.062)+pulse(3.09,.11)+.81*fall+.13*sin(t*10))
        paul(c,0,0,1,0,Math.max(0,blink),-.94,-.76,true)
        aura(c,-5,30,51,31,'#c13428',.55)
        aura(c,-66,30,22,19,'#b83b2f',.41)
        ink(c,'M6 18L-2 27 2 31 -6 39M-2 28L-12 29M-31 40L-26 44M15 27L9 34','#802e24bb',1.9)
        ink(c,'M-56 26L-46 21M-10 21L-5 17M-14 35L-10 31M-51 75L-42 78','#ffebc8b0',2.1)
        if(t>2.28)oval(c,-33,68,14,2+3*Math.abs(sin(5*t)),'#502725',-.1)
      }else{
        paul(c,0,0,1,0,.52+.44*pulse(2.12+.26*worker,.13),-.81,-.54,true)
        const silver=worker!==1
        const beard=path(c,'M-73 46Q-46 66 -25 61L22 38 49 -9Q54 64 15 98L-33 119 -41 111 -46 118Q-70 90 -73 46Z',
          grad(c,-70,61,42,41,...(silver?['#bca585','#806951','#473833']:['#624233','#382429','#181824'])))
        fleck(c,beard,-73,25,126,98,510,worker+900)
        ink(c,'M-64 76Q-56 90 -48 91M-32 87L-40 104M-2 65L-18 91M25 49L7 75','#e7ba8159',2)
        ink(c,'M-58 62Q-49 56 -37 62L-12 67M-53 70L-32 71','#251a1c',4)
      }
      cap(c)
    })
    const breath=pulse(1.56,.2)+pulse(2.33,.23)+pulse(3.25,.18)+pulse(4.04,.2)+pulse(4.79,.26)
    for(let i=0;i<9;i++){
      const age=(t*1.91+i/9+worker*.22)%1
      const opacity=(1-age)*(.04+.25*breath)*(worker?.56:1)
      aura(c,x-13*cos(angle)-28*sin(angle)-age*136,y+28*cos(angle)-13*sin(angle)-age*24+sin(7*age+t*6)*age*12,
        9+age*52,4+age*24,'#fff9e6',opacity,.12)
    }
  }

  const cart=plate('cart',507,455,370,207,1.6,c=>{
    // 翻倒后木斗侧板搭在轮轴上，两根车把一高一低。
    ink(c,'M556 586L829 548M578 588L790 490','#13202d',15)
    ink(c,'M556 582L829 544M578 584L790 486','#8b6a4e',8)
    ink(c,'M765 491L801 477M788 550L831 539','#e6dbbf',3)
    path(c,'M565 514L604 615 771 622 720 529Z',grad(c,614,519,602,620,'#735b46','#423938','#1a2430'),'#0e1b2a',4)
    for(let i=0;i<5;i++){
      const x=566+i*31
      ink(c,`M${x} ${517+i*3}l43 94`,'#1e2129',3)
      ink(c,`M${x+3} ${518+i*3}l39 87`,'#ab876468',2)
    }
    ink(c,'M567 522L723 536M606 604L758 611','#212d37',11)
    ink(c,'M568 516L723 530M616 598L749 604','#b8bdb9',2)
    ink(c,'M567 512Q589 506 622 514L674 520 691 519 719 526','#e2e8e2',7)
    for(const x of [588,642,699])oval(c,x,522+(x-588)*.09,3,3,'#d5a86f')
    place(c,594,588,-.28,1,c=>{
      c.scale(.94,.79)
      for(let i=0;i<12;i++){
        const a=PI*i/6
        line(c,0,0,62*cos(a),62*sin(a),'#111926',7)
        line(c,0,-2,62*cos(a),62*sin(a)-2,'#926e4d',3)
      }
      path(c,'M-65 0A65 65 0 1 0 65 0A65 65 0 1 0 -65 0',null,'#101a27',17)
      ink(c,'M-65 0A65 65 0 1 0 65 0A65 65 0 1 0 -65 0','#765944',8)
      ink(c,'M-68 -13A69 69 0 0 1 61 -33','#c9dce1',5)
      oval(c,0,0,16,16,'#131f2d')
      oval(c,-3,-4,10,9,'#92775f')
      oval(c,-4,-4,6,6,'#25252a')
    })
  })
  const spade=plate('spade',-254,-45,267,90,1.9,c=>{
    box(c,-216,-6,171,12,grad(c,0,-6,0,6,'#efd19b','#ad7146','#503630','#181e26'))
    ink(c,'M-211 -4L-136 -4M-113 -5L-79 -4','#e8dfcb',1.7)
    path(c,'M-216 -6L-247 -20V20L-216 6Z',null,'#342a24',7)
    ink(c,'M-216 -7L-250 -22V15','#deb98d',2)
    const blade=path(c,'M-57 -32Q-65 -25 -60 0L-56 33 -14 28 0 15 -1 -19 -14 -28Z',
      grad(c,-25,-32,-26,32,'#f6ddae','#7c949e','#243646','#65727b','#192332'),'#121e2e',1.8)
    path(c,'M-85 -8L-54 -6 -19 0 -58 8 -85 7Z',grad(c,-65,-8,-65,8,'#ebd7b1','#526577','#152032'))
    ink(c,'M-56 -30L-15 -27 -2 -18M-60 -16L-48 -18M-16 27L-2 12 -2 -15','#e1eef1',2.1)
    ink(c,'M-43 22L-34 17M-22 13L-12 10M-40 -12L-28 -11','#a9b5b8',1.2)
    fleck(c,blade,-60,-32,60,65,740,177)
  })
  // 共同的轨面方程给每双手定位。抬起后，向枕木里侧挪一掌宽再落下。
  const shift=ease(2.24,3.07)
  const railY=x=>604+(x-850)*.36-(151+.226*(x-850))*heave-23*shift
  function segment(c,x,y,u,v,art){
    place(c,x,y,Math.atan2(x-u,v-y),1,c=>{
      c.scale(1,Math.hypot(u-x,v-y)/100)
      art(c)
    })
  }
  function bend(c,x,y,u,v,len,side,first,second){
    const dist=Math.max(1,Math.hypot(u-x,v-y))
    const k=side*Math.sqrt(Math.max(0,len*len-dist*dist/4))/dist
    const j=(x+u)/2+(v-y)*k,b=(y+v)/2+(x-u)*k
    segment(c,x,y,j,b,first)
    segment(c,j,b,u,v,second)
  }
  function worker(id,x,y,s){
    const hero=id===0
    const rest=hero?brace:0, sink=hero?fall:0
    const tilt=1.02-.53*heave-.31*rest+.38*sink+.017*sin(7*t+id)
    const hipX=967-6*heave-18*sink,hipY=469-62*heave-20*rest+59*sink
    const sx=hipX-157*sin(tilt),sy=hipY-157*cos(tilt)+pant
    const hx=sx-20*cos(tilt)-54*sin(tilt)
    const hy=sy+20*sin(tilt)-54*cos(tilt)+5*sink
    const arms=[]
    const height=u=>628+(railY(x+(u-936)*s)-y)/s
    place(ctx,x,y,0,s,c=>{
      c.translate(-936,-628)
      for(const near of [false,true]){
        const ax=near?1053:879,ay=near?612:594
        bend(c,hipX+(near?13:-12),hipY,ax,ay,113,-1,thigh,calf)
        place(c,ax,ay+23,near?-.37*sink:-.06,1,boot)
        if(!near)aura(c,886,518,94,129,'#061322',.47)
      }
      for(const near of [false,true]){
        const railX=(near?885:796)+18*shift
        const gripX=near?981:789,gripY=484
        const tx=railX+(gripX-railX)*rest-(near?60:0)*sink
        const ty=height(railX)*(1-rest)+gripY*rest+(near?75:0)*sink
        const shoulderX=sx+(near?21:-21)*cos(tilt)
        const shoulderY=sy+(near?-21:21)*sin(tilt)
        const arm=()=>{
          bend(c,shoulderX,shoulderY,tx,ty,111,near?1:-1,upper,sleeve)
          if(!near)place(c,tx,ty,.26,1,mitt)
        }
        if(near)arms.push(arm)
        else arm()
        arms.push(()=>place(c,tx,ty,.31-.52*rest,1,mitt))
      }
      place(c,hipX,hipY,-tilt,1,coat)
      head(c,id,hx,hy,-.39+.31*heave+.23*rest-.41*sink+.024*pant)
      if(!hero)aura(c,868,396,255,350,id===1?'#2a4254':'#73523b',.32)
    })
    return ()=>place(ctx,x,y,0,s,c=>{
      c.translate(-936,-628)
      for(const draw of arms)draw()
    })
  }
  // 远处的镐头先高举，随后砸向冻土。
  place(ctx,1141,484+68*low,0,.46,c=>{
    const hit=ease(.72,1.16)-ease(1.33,2.15)+ease(2.2,2.53)-ease(3,3.72)+ease(3.78,4.18)
    const a=.24+.58*hit
    const x=-157*sin(a),y=-181-157*cos(a)
    bend(c,0,-181,-51,-22,104,-1,thigh,calf)
    bend(c,0,-181,92,-16,104,-1,thigh,calf)
    place(c,0,-181,-a,1,coat)
    head(c,2,x-43,y-46,-.42)
    const swing=-.58-1.91*hit
    place(c,x-81,y+22,swing,1,c=>{
      line(c,0,-218,0,77,'#573e32',14)
      line(c,-4,-218,-4,77,'#d2ab74',3)
      path(c,'M-100 -184Q-24 -242 102 -196L24 -197 6 -189 -21 -203Z','#27303c','#dbd7c5',3)
    })
    const farX=x-81+79*sin(swing),farY=y+22-79*cos(swing)
    bend(c,x-16,y+14,farX,farY,100,-1,upper,sleeve)
    place(c,farX,farY,swing,1,mitt)
    bend(c,x+19,y,x-81,y+22,96,1,upper,sleeve)
    place(c,x-81,y+22,-.7,1,mitt)
  })
  const back=worker(2,646,519,.55)
  const middle=worker(1,759,565,.73)
  cart(ctx)
  const front=worker(0,936,628,1)
  place(ctx,852,railY(852),Math.atan(.36-.226*heave),1,c=>{
    path(c,'M-342 -4L359 -14 359 19 -342 5Z',grad(c,0,-10,0,17,'#c3ccd0','#152132','#344151','#0d1523','#75594a'))
    ink(c,'M-341 -4L359 -15','#c6dbe1',5)
    ink(c,'M-341 -6L352 -17','#fff3d4',1.6)
    ink(c,'M-339 4L352 13','#121b29',5)
    ink(c,'M-211 -11L-186 -13 -124 -13M34 -16L60 -16 95 -18M226 -16L311 -20','#e3edf3',4)
    aura(c,-305+ease(1.5,3.05)*575,-12,116,7,'#fff3bd',.92,-.018)
  })
  back()
  middle()
  // 锹刃以雪坑为支点，松手后柄端先落地再弹起。
  const slip=ease(3.84,4.48)
  const angle=.86*(1-slip**1.6)+.112*pulse(4.56,.059)+.025*pulse(4.71,.041)
  place(ctx,1118,645-11*slip,angle,1,spade)
  front()
  const drift=plate('drift',456,574,818,151,1.4,c=>{
    const rand=seedRandom(443)
    for(const [x,y,w] of [[579,625,103],[877,620,83],[1044,643,68],[1164,675,93]]){
      place(c,x,y,0,w/88,c=>{
        path(c,'M-99 19L-69 2 -43 4 -36 -3 -18 3 15 0 36 -8 51 -6 65 2 95 5 116 23Z',
          grad(c,0,-7,0,22,'#c5dbe2','#728ba2','#26394e00'))
        for(let i=0;i<137;i++){
          const u=rand()*163-82,v=rand()*19+2
          oval(c,u,v,rand()*7,rand()*2,i%3?'#c6dfee87':'#11243bd9',-.28)
        }
      })
    }
  })
  drift(ctx)
  for(const [at,x,y] of [[3.06,822,576],[4.44,917,631],[4.53,1031,637]]){
    const age=(t-at)/.51
    if(age<0||age>1)continue
    for(let i=0;i<25;i++){
      const h=28+23*sin(i*117)
      oval(ctx,x+age*(78*cos(23*i)-51),y-4*h*age*(1-age),3*(1-age),1.5,'#cfdfebc4')
    }
  }
  ctx.restore()

  // 近处工棚的山墙沿透视线掠入。屋檐下的霜字从右上方接光。
  const wall=plate('wall',-161,-190,705,1080,1.25,c=>{
    const rand=seedRandom(715)
    c.save()
    c.beginPath()
    c.rect(-156,21,669,862)
    c.clip()
    box(c,-156,21,659,862,'#081425')
    for(let j=-2;j<7;j++){
      const x=j*73
      const right=x+70
      box(c,x,-143,70,1020,grad(c,x,0,right,0,'#6a5746','#353339','#1b2631','#393539','#28252a'))
      for(let k=0;k<147;k++){
        const u=x+rand()*70,y=rand()*1020-156
        line(c,u,y,u-2+rand()*4,y+rand()*323,k%4?'#070d1e38':'#dea76d31',rand()*2.1)
      }
      line(c,right,-130,right,847,'#efc18394',1.8)
      for(let k=0;k<4;k++){
        const y=rand()*872-95,u=x+rand()*60
        for(let n=0;n<4;n++){
          oval(c,u,y,2+n*2,5+n*6,n%2?'#8b6b533e':'#080f1d77',.07)
        }
        line(c,u,y,u+rand()*6,y+95,'#090f18aa',1.3)
      }
    }
    box(c,-143,-160,652,1031,grad(c,0,-140,117,804,'#050e1cac','#081729d6','#091625d8','#0a1723a8'))
    box(c,502,-108,10,965,grad(c,502,0,512,0,'#31262b','#96765b','#ffda98'))
    c.restore()
    path(c,'M-162 12L496 13 526 25 526 59 -162 56Z',grad(c,0,18,0,60,'#ac805b','#47372f','#1b2027','#080f1e'))
    path(c,'M-156 20L-142 -94Q-19 -68 144 -48L453 -14Q495 -18 524 14L530 27 512 35 495 23Q439 32 384 19L297 23Q242 12 194 19L146 24 75 16 -149 28Z',
      grad(c,0,-63,0,37,'#e1e3d9','#9cb6c7','#546f88','#213949'))
    for(let i=0;i<52;i++){
      const x=rand()*668-144,y=17+rand()*6,h=rand()**3*37
      path(c,`M${x} ${y}l5 ${h} 3 -${h}Z`,'#a6c3cf9e')
      line(c,x+1,y,x+5,y+h,'#d6f4ff91')
    }
    for(const x of [24,481]){
      for(const y of [76,252,563]){
        oval(c,x+1,y+2,6,7,'#060e18')
        oval(c,x,y,4,5,grad(c,x-3,y-4,x+2,y+3,'#c2a079','#494344','#101622'))
      }
    }
    // 板缝中长出的冰花。
    function frost(x,y,a,d,n){
      const u=x+cos(a)*d,v=y+sin(a)*d
      line(c,x,y,u,v,'#bddeed5a',n*.48)
      if(n<2)return
      for(let i=1;i<=4;i++){
        const f=i/5
        frost(x+(u-x)*f,y+(v-y)*f,a+(i%2?1:-1)*(.4+rand()*.6),d*(.25+rand()*.38),n-1)
      }
    }
    for(let i=0;i<50;i++)frost(503,rand()*810,PI+(rand()-.5)*2,rand()*48,4)
    for(let i=0;i<23;i++)frost(rand()*499,633+rand()*69,-1.27,rand()*58,4)
    for(let i=0;i<350;i++){
      const x=rand()*543-43,y=rand()*775+27
      line(c,x,y,x+rand()*72,y-rand()*8,'#9dc4d519',rand()*3)
    }
    aura(c,488,168,50,432,'#ecb976',.14)
    aura(c,233,495,279,137,'#7ba8c7',.13)
  })
  const [first,second]=shotLines
  const rows=[
    [first.slice(0,9),121,41,0,4,49,.12,.95],
    [first.slice(9),205,44,0,2,67,.88,1.68],
    [second.slice(0,7),311,42,1,5,55,1.72,2.45],
    [second.slice(7,11),389,46,1,3,58,2.36,2.91],
    [second.slice(11),490,49,0,4,80,2.89,3.65]
  ]
  ctx.save()
  ctx.translate(-15+21*down-10*push+7*low,186-106*ease(-.16,.94)-24*push+29*low)
  ctx.transform(.979,-.086,-.007,1,0,0)
  wall(ctx)
  for(const [text,y,normal,start,end,large,begin,finish] of rows){
    let x=y===389?86:y===490?73:48
    const chars=Array.from(text)
    const width=chars.map((ch,i)=>'，。'.includes(ch)?23:(i>=start&&i<end?large:normal))
    for(let i=0;i<chars.length;i++){
      const active=i>=start&&i<end
      const size=active?large:normal
      const f=ease(begin+(finish-begin-.17)*i/Math.max(1,chars.length-1),
        begin+.17+(finish-begin-.17)*i/Math.max(1,chars.length-1))
      const u=x+width[i]/2,v=y+sin(i*3.7+y)*2+6*(1-f)
      const color=active&&y!==311?'#ffd18a':active?'#bae6ff':'#f3ead7'
      letter(ctx,chars[i],u+2,v+3,size,'#050e1d',-.031*cos(i),f)
      letter(ctx,chars[i],u,v,size,color,-.031*cos(i),f)
      x+=width[i]
    }
  }
  const glint=ease(3.35,3.78)
  ctx.save()
  ctx.beginPath()
  ctx.rect(48,510,376*glint,71)
  ctx.clip()
  ink(ctx,'M64 549Q222 524 405 545Q262 535 135 553','#ffd286',2.6)
  ink(ctx,'M333 549L398 552M63 555L101 550','#d9e6e7',1.3)
  ctx.restore()
  ctx.restore()

  // 三层雪带独立平移，近景稀疏的长笔触随阵风加速。
  const gust=t+.13*sin(4.13*t)+.23*ease(2.87,3.22)
  for(let j=0;j<3;j++){
    const snow=plate('snow'+j,0,0,1440,852,1,c=>{
      const rand=seedRandom(421+j)
      for(let i=0;i<[1150,360,72][j];i++){
        const x=rand()*1440,y=rand()*852,d=(1+rand()**2*6)*(1+j*j)
        c.globalAlpha=.14+rand()*.56
        line(c,x,y,x-d,y+d*(.27+rand()*.25),'#edfaff',.42+rand()*(j+.51))
        if(j===2)aura(c,x,y,14,5,'#eefaff',.48,-.36)
      }
    })
    const x=-(gust*[91,268,594][j])%1440
    const y=(t*[49,112,199][j]-down*98+852)%852
    ctx.save()
    ctx.globalAlpha=j===2?.55:.77
    for(const dx of [x,x+1440]){
      for(const dy of [y,y-852])place(ctx,dx,dy,0,1,snow)
    }
    ctx.restore()
  }
}
