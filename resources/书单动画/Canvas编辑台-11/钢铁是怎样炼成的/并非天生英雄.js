// 舍佩托夫卡的早晨 · 七拍。人物和街道共用地面坐标，镜头只改变取景。
function drawShot(ctx,t) {
  const tau=Math.PI*2
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pulse=(at,width)=>Math.exp(-(((t-at)/width)**2))
  const {sin,cos}=Math
  const still=sheet.shepetovkaMorning || (sheet.shepetovkaMorning={})
  function plate(key,x,y,w,h,res,paint) {
    if(!still[key]) {
      still[key]=sheet(Math.ceil(w*res),Math.ceil(h*res),c=>{
        c.scale(res,res)
        c.translate(-x,-y)
        c.lineJoin=c.lineCap='round'
        paint(c)
      })
    }
    return c=>c.drawImage(still[key],x,y,w,h)
  }
  function grad(c,x,y,u,v,...colors) {
    const g=c.createLinearGradient(x,y,u,v)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    return g
  }
  function path(c,d,fill,edge,w=1) {
    const p=new Path2D(d)
    if(fill) {
      c.fillStyle=fill
      c.fill(p)
    }
    if(edge) {
      c.strokeStyle=edge
      c.lineWidth=w
      c.stroke(p)
    }
    return p
  }
  function ink(c,d,color,w=1) {path(c,d,null,color,w)}
  function line(c,x,y,u,v,color,w=1) {
    c.beginPath()
    c.moveTo(x,y)
    c.lineTo(u,v)
    c.strokeStyle=color
    c.lineWidth=w
    c.stroke()
  }
  function box(c,x,y,w,h,color){
    c.fillStyle=color
    c.fillRect(x,y,w,h)
  }
  function oval(c,x,y,w,h,fill,angle=0) {
    c.beginPath()
    c.ellipse(x,y,w,h,angle,0,tau)
    c.fillStyle=fill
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
  // 干笔蹭出的碎色只落在当前轮廓内。
  function tooth(c,p,x,y,w,h,n,seed,light,dark,slant=0) {
    const rand=seedRandom(seed)
    c.save()
    c.clip(p)
    for(let i=0;i<n;i++){
      const px=x+w*rand(), py=y+h*rand()
      const len=.25+rand()**3*3.8
      line(c,px,py,px+len,py+slant*len+rand()-.5,i%3?dark:light,.23+rand()*.86)
    }
    c.restore()
  }
  const town=plate('town',-480,-130,2150,935,1,c=>{
    const rand=seedRandom(500)
    box(c,-480,-130,2150,935,grad(c,0,-40,0,510,'#344957','#76858a','#cec4ad','#988c7e'))
    aura(c,792,226,420,297,'#ffe7b9',.62)
    for(let i=0;i<95;i++){
      aura(c,rand()*1600,rand()*292,58+rand()*240,7+rand()*42,i%3?'#303f50':'#f8e6c8',rand()*.115,-.13)
    }
    // 远处的钟楼、雾里的小屋和无叶的白杨。
    for(let i=0;i<44;i++) {
      const x=rand()*1230, y=317+rand()*50
      box(c,x,y,51,80,'#666961')
      path(c,`M${x-6} ${y}l21 -24 39 7 9 17Z`,'#515965')
    }
    path(c,'M588 349V276L601 266V229L609 221Q595 211 615 192Q634 210 621 221L628 229V266L642 276V347Z','#606563')
    ink(c,'M615 196V175M609 181H621M601 230H629M598 266H632','#454f53',1.5)
    for(const x of [606,615,624]) oval(c,x,246,2.4,10,'#393f40')
    function twig(x,y,len,a,w,n) {
      const u=x+len*sin(a), v=y-len*cos(a)
      line(c,x,y,u,v,'#303c42ab',w)
      if(n){
        twig(u,v,len*(.69+rand()*.18),a+rand()*.44-.22,w*.72,n-1)
        twig(u,v,len*(.48+rand()*.39),a+(rand()>.5?1:-1)*(.19+rand()*.69),w*.58,n-1)
      }
    }
    for(let i=0;i<28;i++) twig(386+rand()*663,381,29+rand()*72,rand()*.25-.14,1+rand()*4,6)
    box(c,0,120,1430,320,grad(c,0,120,0,412,'#c7cabe00','#daceb954','#d1c2a9cf'))
    // 路面上的车辙、水洼、干草和碎石。
    box(c,-480,379,2150,430,grad(c,0,379,0,755,'#9c9684','#73665a','#403b37','#20232a'))
    for(let i=0;i<1800;i++){
      const d=rand(),x=rand()*1870-320,y=381+d*d*422
      const w=(2+rand()**3*42)*(.25+d)
      oval(c,x,y,w,.44+d*rand()*3,i%3?'#211e2040':'#ddd0b736',(x-581)*.00018)
    }
    for(const x of [-270,-146,162,215,771,845,1207,1296]){
      for(let i=0;i<42;i++){
        const f=rand(),dx=x-607
        const u=607+dx*f+rand()*15,v=380+f*396
        line(c,u,v,u+dx*.055,v+22,i%5?'#15182429':'#eed8a947',.4+f*rand()*6)
      }
    }
    for(const [x,y,r] of [[570,441,118],[752,543,162],[369,612,204],[1013,519,116],[646,688,212]]){
      for(let i=0;i<116;i++){
        const k=rand()*2-1, u=x+(rand()-.5)*r*(1-k*k)
        line(c,u,y+k*r*.081,u+rand()*r*.46,y+k*r*.081+rand()*1.6,i%4?'#a4b4b74f':'#f6dfb26d',rand()*2.3)
      }
    }
    function cottage(x,y,s,flip,lit) {
      c.save()
      c.translate(x,y)
      c.scale(s*flip,s)
      // 山墙的暗檐，横叠圆木和门窗套。
      box(c,65,-243,24,93,'#49433e')
      box(c,61,-245,32,7,'#27282b')
      box(c,65,-237,4,42,'#877566')
      path(c,'M0 0V-130L83 -215 181 -137 357 -147V8Z',grad(c,0,-143,7,0,'#1c2428','#665140','#383332'))
      for(let j=0;j<17;j++){
        const v=-8-j*12, cut=Math.max(0,-v-129)
        box(c,cut*.93-4,v,188-cut*2,11,grad(c,0,v,0,v+11,'#241f21','#69584a','#4d443a','#2a2525'))
        for(let i=0;i<19;i++){
          const u=cut+rand()*(158-cut*2)
          line(c,u,v+i*.54,u+rand()*25,v+i*.54+rand()-.5,i%3?'#1b20237e':'#b18d675f',rand()*1.2)
        }
        if(j<11) oval(c,1,v+5,4,5,'#7b6952')
      }
      path(c,'M-19 -126L80 -227 272 -224 385 -133 178 -128 81 -203 -9 -111Z','#1c2229')
      path(c,'M79 -227L269 -225 381 -139 174 -137Z',grad(c,89,-225,91,-137,'#755f50','#39373a','#23262b'))
      for(let i=0;i<157;i++){
        const u=82+rand()*186,v=rand()*78
        line(c,u+v*1.15,-225+v,u+v*1.15+14,-213+v,i%3?'#151b2294':'#ab9a7f68',rand()*2.3)
      }
      ink(c,'M-18 -126L80 -226 175 -136 377 -139M78 -227L273 -226','#aa9779',2.3)
      box(c,60,-161,34,29,'#1d2425')
      box(c,58,-131,38,3,'#99846a')
      for(const u of [22,107]) {
        box(c,u-6,-107,59,83,'#272626')
        box(c,u-3,-104,52,74,'#88735b')
        box(c,u,-100,46,66,'#1b2428')
        box(c,u+2,-97,42,60,lit?grad(c,0,-97,0,-37,'#543b2c','#dc8940','#ffd690'):grad(c,0,-96,0,-45,'#556163','#20272b'))
        if(lit){
          path(c,`M${u+7} -37v-24h7v-36h7v36h16v24Z`,'#392c23')
          box(c,u+16,-56,15,10,'#ffae4b')
          aura(c,u+22,-56,74,73,'#ff992e',.48)
        }
        box(c,u+20,-101,4,68,'#362d28')
        box(c,u,-78,46,4,'#362d28')
        box(c,u-9,-32,64,4,'#b39b7c')
        box(c,u-9,-28,64,6,'#2f2d2d')
      }
      c.restore()
    }
    cottage(654,391,.36,1,false)
    cottage(519,398,.48,-1,false)
    cottage(775,419,.73,1,false)
    cottage(439,447,1.12,-1,false)
    cottage(928,468,1.32,1,true)
    cottage(217,526,1.95,-1,false)
    cottage(1237,540,2.06,1,false)
    aura(c,638,361,435,190,'#e1dac2',.45)
    aura(c,958,402,98,97,'#f99d3c',.31)
    for(let i=0;i<270;i++){
      const x=907+rand()*150,y=476+rand()*163
      line(c,x,y,x+rand()*10,y+rand(),i%4?'#ffd3923b':'#ea873a4d',rand()*1.6)
    }
    for(const x of [328,540,755]){
      const h=x===328?345:188
      line(c,x,404,x+8,404-h,'#33373a',h*.022)
      line(c,x-10,418-h,x+25,418-h,'#454343',4)
    }
    ink(c,'M-24 -9Q180 105 335 73Q454 215 548 230Q655 273 764 230Q969 205 1220 -40','#31393b9d',1.2)
    for(let i=0;i<13500;i++){
      const x=rand()*1580-90,y=rand()*810
      line(c,x,y,x+rand()*5,y+rand()*2,i%3?'#09131c14':'#ffedca1e',.4+rand()*1.4)
    }
    box(c,-480,-130,2150,935,grad(c,70,0,823,0,'#07121fee','#091724b9','#0e1d2b50','#18263409'))
  })
  const vapor=plate('vapor',-85,-60,170,120,1,c=>{
    const rand=seedRandom(74)
    for(let i=0;i<35;i++) aura(c,(rand()-.5)*92,(rand()-.5)*46,17+rand()*24,10+rand()*24,'#e6e2d5',.14)
  })
  function chimney(x,y,s){
    for(let i=0;i<13;i++){
      const k=((i+t*2.9)%13)/13
      ctx.save()
      ctx.globalAlpha*=.7*(1-k)*smooth01(k*12)
      place(ctx,x-s*(k*131+sin(k*7+t)*k*18),y-s*k*155,-.6+k*1.2,s*(.24+k*1.3),vapor)
      ctx.restore()
    }
  }

  // 两段骨骼在指定的一侧弯曲，脚踝在支撑期锁在地面上。
  function joint(x,y,u,v,a,b,side){
    const dx=u-x, dy=v-y, d=Math.hypot(dx,dy)||1
    const along=(a*a-b*b+d*d)/(2*d)
    const rise=side*Math.sqrt(Math.max(0,a*a-along*along))
    return [x+(dx*along-dy*rise)/d,y+(dy*along+dx*rise)/d]
  }
  function segment(c,x,y,u,v,l,draw) {
    c.save()
    c.translate(x,y)
    c.rotate(Math.atan2(x-u,v-y))
    c.scale(1,Math.hypot(u-x,v-y)/l)
    draw(c)
    c.restore()
  }
  const wheel=plate('wheel',-42,-42,84,84,2,c=>{
    for(let i=0;i<12;i++) {
      c.rotate(tau/12)
      line(c,0,0,0,36,'#231e1c',3.6)
      line(c,1,6,1,36,'#a18158',.9)
    }
    for(const [r,w,color] of [[37,7,'#171b1d'],[36,3.6,'#594638'],[34,1,'#bd9563']]){
      c.beginPath()
      c.arc(0,0,r,0,tau)
      c.strokeStyle=color
      c.lineWidth=w
      c.stroke()
    }
    oval(c,0,0,8,8,'#372c25')
    oval(c,-1,-1,4,4,'#87745b')
  })
  const wagon=plate('wagon',44,-205,241,181,1.6,c=>{
    path(c,'M98 -93Q97 -128 131 -126Q150 -143 170 -130Q198 -147 219 -119Q254 -119 259 -91Z',grad(c,0,-135,0,-98,'#bba481','#594a3b'))
    ink(c,'M148 -130Q174 -107 168 -77M219 -119L221 -81','#332c27',3)
    // 车夫的鸭舌帽，呢大衣和两只握缰的手。
    path(c,'M101 -106L75 -95 67 -58 86 -57 94 -81 129 -83 134 -111Z','#1a2023')
    path(c,'M89 -158Q95 -164 114 -155L111 -141 96 -135 92 -139 87 -140Z','#a77c55')
    path(c,'M83 -154Q84 -168 104 -168Q122 -165 114 -154L106 -144 103 -155 79 -152Z','#1a2227')
    path(c,'M95 -141L112 -149Q130 -147 133 -123L142 -96 99 -95 94 -105 104 -116Z',grad(c,96,-141,136,-102,'#4f5351','#1e282d','#121820'))
    ink(c,'M110 -135L95 -117 70 -124','#262b2b',12)
    ink(c,'M109 -141L91 -123 73 -129','#83735e',1.8)
    oval(c,66,-125,7,4,'#c69971',.3)
    path(c,'M81 -100L263 -104 249 -54 97 -51Z',grad(c,0,-101,0,-50,'#775b3b','#392e26','#251e1d'))
    for(let i=0;i<4;i++){
      line(c,85+i*4,-99+i*12,261-i*4,-103+i*12,'#aa8250',1.6)
      line(c,85+i*4,-97+i*12,261-i*4,-101+i*12,'#211c19',2.2)
    }
    for(const x of [99,159,238]) line(c,x,-108,x+4,-54,'#2a211d',6)
    line(c,86,-41,247,-41,'#261f1a',10)
  })
  const mare=plate('mare',-127,-181,208,130,2,c=>{
    const coat=grad(c,0,-142,-15,-64,'#bc8961','#815337','#4d2d21','#211e20')
    path(c,'M-88 -137Q-74 -163 -52 -138C-34 -120 -23 -116 -4 -117C17 -117 49 -137 65 -110Q80 -87 58 -66L40 -61Q32 -82 23 -78Q-6 -62 -43 -69Q-60 -70 -69 -90L-73 -121Z',coat)
    aura(c,-50,-101,21,34,'#e6a46c',.42,.4)
    aura(c,45,-106,23,15,'#f0a66b',.35)
    ink(c,'M-68 -117Q-58 -91 -41 -74M-49 -130Q-34 -106 -2 -109Q21 -113 37 -120','#d7a77988',1.7)
    path(c,'M-83 -142Q-65 -159 -50 -142L-28 -129 -35 -130 -20 -121Q-43 -122 -55 -132L-50 -126 -64 -138Z','#231e1c')
    path(c,'M-43 -126L19 -123 30 -94 -25 -93Z','#292827')
    ink(c,'M-49 -128Q-75 -91 -48 -70M10 -115L16 -77','#241b18',6)
    ink(c,'M-50 -129Q-77 -94 -50 -72M9 -116L15 -77','#b89562',1.5)
    ink(c,'M-58 -97Q14 -93 62 -104L67 -91','#241c19',4)
    oval(c,-58,-95,4,4,'#c59757')
  })
  function horseLeg(x,y,phase,front,far) {
    const f=phase-Math.floor(phase), q=Math.max(0,(f-.62)/.38)
    const stride=f<.62?-25+50*f/.62:25-50*smooth01(q)
    const ankle=x+stride+(front?-4:6), high=-10-18*sin(q*Math.PI)
    const [k,h]=joint(x,y,ankle,high,43,45,front?1:-1)
    const col=far?'#211e1e':'#603923'
    segment(ctx,x,y,k,h,45,c=>{
      path(c,'M-14 -6Q-22 7 -9 23L-5 45Q0 52 5 45L11 23Q24 -6 9 -10Z',grad(c,-15,0,14,3,far?'#322725':'#976145',col,'#211d1c'))
    })
    segment(ctx,k,h,ankle,high,46,c=>{
      path(c,'M-5 0Q-5 -9 5 -3L3 31 5 42 -4 46 -3 29Z',far?'#17191c':'#372621')
      line(c,-3,1,-2,30,'#b0947061',1.3)
    })
    place(ctx,ankle,high,-.42*sin(q*Math.PI),1,c=>{
      path(c,'M-4 -5L4 -4 6 9 -10 10 -8 4Z','#16191c')
      line(c,-7,4,4,3,'#9d8265',1.1)
    })
  }
  function carriage(c) {
    const cycle=(t-.067)/1.044
    const bob=1.65*sin(cycle*tau*2)
    aura(c,78,0,257,20,'#141617',.86)
    place(c,108,-42,-t*2.17,.93,wheel)
    place(c,222,-45,-t*1.94,1.04,wheel)
    place(c,0,bob*.45,0,1,wagon)
    for(let i=0;i<14;i++){
      const d=sin(t*4)*7+i*.7
      ink(c,`M58 -112Q80 -107 78 -76Q79 -57 ${80+d} -39`,i%4?'#211e1d':'#644936',2.5)
    }
    horseLeg(-43,-88+bob,cycle+.5,true,true)
    horseLeg(49,-86+bob,cycle+.75,false,true)
    horseLeg(-52,-87+bob,cycle,true,false)
    horseLeg(43,-87+bob,cycle+.25,false,false)
    place(c,0,bob,0,1,mare)
    place(c,-77,-137+bob,sin(cycle*tau)*.09,1,c=>{
      path(c,'M-12 1L-17 -22 -9 -17 -4 -5 4 -19 5 -3Q19 13 -4 24L-23 43Q-34 51 -42 38L-40 30 -21 2Z',grad(c,-26,5,0,25,'#a87950','#633d2b','#302320'))
      path(c,'M-13 -6Q-25 -1 -30 13L-20 7 -14 11 1 0Z','#211d1d')
      oval(c,-37,35,3,2,'#211a1a')
      oval(c,-14,12,3.6,2.8,'#181719')
      oval(c,-15,11,1,.8,'#ffddab')
      ink(c,'M-32 22L-17 36M-5 -3L-1 20 -24 35','#201c19',3)
      oval(c,-23,34,2.7,2.7,'#e2b670')
    })
    ink(c,`M-100 ${-103+bob}Q-35 -91 66 -126`,'#171719',1.7)
    ink(c,'M-54 -91L116 -65','#2b211d',6)
    ink(c,'M-54 -94L116 -68','#bd966b',1.4)
    place(c,107,-36,-t*2.22,.91,wheel)
    place(c,218,-43,-t*1.88,1.08,wheel)
  }
  function carrier(c) {
    const f=t*1.02*tau
    aura(c,0,0,54,6,'#131d21',.8)
    for(const angle of [f,f+Math.PI]){
      const x=13*sin(angle),y=-5-5*Math.max(0,cos(angle))
      line(c,-2,-36,x,y,'#23242a',8)
      line(c,x-2,y,x+7,y+1,'#151b21',6)
    }
    c.translate(0,1.6*cos(f*2))
    path(c,'M-10 -90Q-3 -97 9 -87L10 -63 22 -19Q-1 -13 -24 -20L-10 -62Z',grad(c,-19,0,19,0,'#232e34','#5b5a56','#302b27'))
    oval(c,5,-101,8,11,'#b38763')
    path(c,'M12 -106Q1 -122 -9 -107L-16 -84 6 -89 1 -102Z','#5f3930')
    ink(c,'M-43 -80Q0 -101 44 -79','#392b23',4)
    ink(c,'M0 -82L17 -71 26 -84','#383736',8)
    for(const side of [-1,1]){
      place(c,43*side,-80,.08*sin(f+side),1,c=>{
        ink(c,'M-10 38L0 0 10 38','#292722',1.2)
        path(c,'M-11 37H11L8 58H-8Z',grad(c,-10,0,10,0,'#241f1e','#8d7960','#302b29'))
        ink(c,'M-10 41H10M-9 54H9','#242327',2)
      })
    }
  }

  // 肖像使用两倍的局部坐标。鼻梁挡住远眼的内眦，靠街的一侧接天光。
  const face=plate('portrait',-112,-144,239,274,1.8,c=>{
    const rand=seedRandom(71)
    const skin=path(c,'M-76 -70Q-89 -48 -81 -22C-79 -13 -84 -10 -79 -3L-76 6Q-83 21 -75 42C-70 54 -69 66 -61 78C-56 88 -50 100 -40 105Q-31 110 -19 107C4 102 34 83 49 65L74 31 81 -45 19 -102Z',
      grad(c,-83,17,68,43,'#f5c391','#f3c08c','#d79465','#ac6041','#663b31','#39272a'))
    c.save()
    c.clip(skin)
    aura(c,-38,-45,73,81,'#ffdcaa',.9)
    aura(c,-12,13,78,87,'#ffcf92',.55)
    aura(c,31,-32,89,78,'#371f24',.86)
    aura(c,-69,-29,25,59,'#fff3c8',.93,.16)
    aura(c,-66,32,18,29,'#cd5843',.68,-.3)
    aura(c,-73,18,10,24,'#ffe0aa',.9)
    aura(c,-55,67,25,52,'#91422c',.62,-.4)
    aura(c,2,37,49,37,'#bc4129',.58,-.42)
    aura(c,6,22,38,21,'#ffbf87',.86,-.32)
    aura(c,-8,23,27,13,'#ffe6ae',.7,-.29)
    aura(c,38,61,75,32,'#30212a',.59,-.87)
    aura(c,22,69,29,49,'#7f4436',.89,.56)
    aura(c,33,87,53,17,'#94a6ac',.73,-.78)
    aura(c,-30,104,65,32,'#824034',.78,-.21)
    aura(c,-29,92,24,16,'#ffdfac',.7)
    aura(c,-38,89,15,8,'#ffdfa4',.75)
    aura(c,-33,59,29,18,'#ffda95',.8,-.2)
    aura(c,-26,81,17,6,'#651f19',.64,-.09)
    aura(c,-41,54,4.7,8,'#994729',.57,-.11)
    aura(c,-35,55,4,8,'#fff1b7',.58,-.17)
    // 眉骨的投影和眼窝的反光。
    for(const [x,w] of [[-62,23],[-4,36]]) {
      aura(c,x,-4,w+6,25,'#5a2921',.78,-.05)
      aura(c,x,3,w,15,'#421d19',.83)
      aura(c,x,10,w,11,'#9d4b33',.78)
      aura(c,x,14,w*.84,6,'#ffcd90',.78,-.08)
      aura(c,x-2,-20,w,11,'#ffe4a8',.85,-.19)
    }
    aura(c,-34,8,11,29,'#8c432e',.68,-.11)
    aura(c,-44,10,10,31,'#ffdf9d',.98,.07)
    aura(c,-46,22,5,17,'#fff0bd',.85,.26)
    // 鼻尖、鼻翼和向人中收拢的半影。
    aura(c,-44,43,22,11,'#5e2721',.83,-.22)
    path(c,'M-45 8Q-48 21 -58 32Q-64 39 -52 42L-45 45Q-39 42 -33 41Q-24 36 -33 29L-39 11Z',
      grad(c,-47,21,-42,45,'#f9c68b','#efab72','#cd7952','#8c4232'))
    aura(c,-53,34,10,7,'#ffd7a3',.89,-.26)
    aura(c,-55,34,4.7,2.5,'#fff3ce',.9,-.29)
    aura(c,-33,35,8,7,'#ffb37a',.91)
    path(c,'M-45 43Q-39 36 -34 39Q-37 41 -45 43Z','#60281f')
    ink(c,'M-32 31Q-26 36 -32 40','#873c2a',1.1)
    ink(c,'M-48 21Q-50 26 -58 33Q-62 37 -57 39','#ae5a39',.91)
    ink(c,'M-49 21L-53 29M-56 33L-58 35','#ffe8b3',1.3)
    ink(c,'M-74 22Q-75 34 -70 44M-60 76Q-50 99 -37 104','#ffcf8b97',1.7)
    // 前额的碎发投影。
    path(c,'M-84 -14Q-65 -28 -62 -45L-62 -27Q-44 -32 -29 -49L-38 -26Q-13 -28 -2 -48L15 -27 33 -15 53 22 72 2 61 -82 -80 -91Z',
      grad(c,-16,-59,-22,-19,'#321918c4','#69341d1c'))
    for(let i=0;i<117;i++){
      const x=rand()*99-76,y=14+rand()*22
      oval(c,x,y,.32+rand()*.91,.32+rand()*.52,i%4?'#762e1d4f':'#ffdb9577',-.25)
    }
    c.restore()
    tooth(c,skin,-86,-75,171,183,4300,63,'#ffedbd22','#7428230e',-.34)
    // 耳轮、耳甲与鬓角处透出的暖红。
    path(c,'M52 6C61 -9 82 -16 87 2Q90 15 78 32Q67 52 55 43L48 35Z',
      grad(c,50,24,86,7,'#693426','#b66140','#8a422e','#e19764'))
    path(c,'M58 16Q65 -3 78 1Q84 7 75 23L68 27 72 14 64 19 62 34Q53 32 58 16Z','#6d2c22')
    ink(c,'M57 10Q73 -12 83 0Q89 11 76 27M66 37Q75 34 80 24','#ffb9789e',2)
    ink(c,'M64 17Q70 6 76 7L71 15Q66 22 65 31','#d97c52',2.1)
    oval(c,58,25,3.2,5.3,'#c4744c',.38)
    ink(c,'M48 47Q39 71 10 87','#e3ae7942',1.3)
  })
  const hair=plate('hair',-120,-161,258,237,1.76,c=>{
    const rand=seedRandom(427)
    path(c,'M-77 -47L-91 -34 -89 -49 -103 -43Q-83 -59 -85 -82L-91 -91 -77 -86Q-46 -131 5 -123Q30 -136 68 -111Q89 -104 93 -74Q116 -52 104 -11L111 -20Q105 13 92 27L95 45 84 39 79 62 69 51 72 34Q103 -8 74 -9Q61 -7 55 15L48 24 45 -1Q26 -10 15 -34L14 -21Q-5 -33 -7 -55Q-15 -33 -43 -27L-31 -46Q-50 -33 -69 -29L-64 -46Z',
      grad(c,-58,-112,49,26,'#9f5831','#552e1d','#3e2219','#281918','#15161e'))
    aura(c,38,-76,70,44,'#be6d36',.42,.61)
    // 每绺发束有各自的走向，亮丝集中在转折处，两端渐细。
    function lock(x,y,a,b,u,v,d,e,w,lit) {
      const bend=grad(c,x,y,d,e,'#20191b','#56311f',lit?'#9a522a':'#56311f','#391e16','#21191a')
      const contour=`M${x} ${y}C${a-w} ${b-w*.36} ${u-w} ${v} ${d} ${e}C${u+w*.68} ${v-w*.34} ${a+w*.5} ${b-w*.32} ${x} ${y}Z`
      path(c,contour,bend)
      const gold=grad(c,x,y,d,e,'#b7733700',lit?'#f49f5d94':'#c97d454c',lit?'#ffce86':'#bc703f94','#cf793635','#dc924400')
      for(let i=0;i<35;i++) {
        const k=(rand()-.58)*w*1.8
        const off=(rand()-.5)*5
        const str=`M${x+off} ${y+off}C${a+k} ${b+k*.3+off} ${u+k} ${v-k*.31} ${d+off} ${e+off}`
        ink(c,str,i%5===0?gold:i%2?'#e18b4626':'#150e1378',.26+rand()*.9)
      }
    }
    lock(8,-114,-54,-140,-77,-80,-113,-83,12,true)
    lock(-12,-118,-51,-109,-95,-79,-103,-38,9,true)
    lock(-15,-103,-63,-110,-70,-40,-98,-34,15,true)
    lock(36,-101,-12,-115,-54,-78,-81,-67,19,true)
    lock(2,-100,-63,-86,-56,-33,-83,-21,12,true)
    lock(22,-90,-18,-97,-41,-47,-67,-30,16,true)
    lock(15,-82,-14,-78,-22,-34,-54,-20,9,true)
    lock(4,-98,15,-64,-4,-47,-28,-28,12,false)
    lock(-5,-107,27,-90,-4,-48,23,-24,12,false)
    lock(-18,-110,8,-144,48,-118,81,-111,11,true)
    lock(-5,-108,45,-146,69,-91,92,-90,19,true)
    lock(26,-114,90,-109,87,-42,116,-36,14,false)
    lock(21,-117,83,-97,65,-36,102,-19,19,false)
    lock(9,-105,51,-90,33,-50,80,-28,15,false)
    lock(11,-90,10,-43,44,-43,50,8,12,false)
    lock(54,-76,51,-60,63,-26,49,21,8,false)
    lock(85,-83,115,-53,95,-4,98,18,9,false)
    ink(c,'M-92 -89Q-49 -146 8 -121M-79 -81Q-79 -104 -46 -110M-49 -119Q-13 -133 13 -115Q9 -136 -17 -142M-72 -66Q-80 -47 -108 -50M-9 -94Q-8 -37 -43 -18','#ecab6699',.83)
    ink(c,'M95 -24Q122 -30 116 -62M79 -90Q95 -102 112 -73M60 -92Q53 -141 20 -136M-31 -90Q-83 -102 -92 -67M-31 -73Q-49 -34 -70 -38','#3f211b',1.1)
  })
  function eye(c,far,look,blink,grin){
    c.save()
    c.translate(far?-62:-4,far?1:-1)
    c.scale(far?.7:1,far?.87:1)
    const up=blink*10+grin*1.4, low=grin*2
    const top=`M-21 4Q-17 ${-4+up} -6 ${-6+up}Q7 ${-9+up} 21 0`
    const lid=top+`Q2 ${13-low*1.6} -13 ${6-low}L-21 4Z`
    if(blink<.96) {
      c.save()
      c.clip(path(c,lid,grad(c,0,-6,0,8,'#633d33','#d6af8a','#fee0b8')))
      const x=-5+look*(far?4:6)
      oval(c,x,.1,8.3,8.7,'#211f1d')
      oval(c,x,.1,7.1,7.7,grad(c,x,-6,x,7,'#12191d','#414536','#956634'))
      for(let i=0;i<23;i++){
        const a=i*tau/23
        line(c,x+cos(a)*4,sin(a)*4,x+cos(a)*7,sin(a)*7,i%3?'#efbe6855':'#1d161775',.61)
      }
      oval(c,x,-.6,4.7,5.3,'#0e1117')
      box(c,-22,-10,46,12,grad(c,0,-5,0,2,'#220e0ede','#27181700'))
      oval(c,x-2.5,-2,1.77,1.3,'#fffadb',-.22)
      oval(c,x+2.6,2.4,.74,.75,'#ffdda7')
      c.restore()
    }
    ink(c,top,'#381c17',2.15)
    ink(c,`M-17 ${-3+up*.6}Q-1 ${-17+up} 18 -5`,'#71331fc4',1.43)
    ink(c,`M-13 ${7-low}Q3 ${12-low*1.6} 18 2`,'#8a4933',.95)
    ink(c,`M-10 ${9-low}Q-3 ${11-low} 7 ${8-low}`,'#ffdc9eac',1.36)
    if(!far){
      path(c,`M9 ${-5+up*.6}Q18 0 24 -2L19 2Z`,'#391a13')
      ink(c,'M18 3L25 0M20 4L25 5','#78382096',.82)
    }
    c.translate(0,far?grin*1.5:-grin*3.5)
    if(far)c.scale(-1,1)
    path(c,'M-24 -13Q-22 -20 -9 -21Q7 -28 26 -18Q13 -21 -6 -15Q-20 -11 -24 -13Z','#48251a')
    ink(c,'M-23 -17Q-12 -21 -3 -22M-18 -13Q-4 -19 12 -20M-7 -20Q11 -28 28 -15','#2b1a16',1.15)
    ink(c,'M-24 -14L-26 -19M-22 -14L-21 -20M-19 -15L-17 -21M-12 -17L-7 -23','#5c2918',.92)
    c.restore()
  }
  function portrait(c) {
    const grin=ease(2.39,2.75)-.57*ease(3.38,3.89)
    const blink=pulse(2.256,.056)+pulse(3.597,.061)
    const look=-.26+.74*ease(1.65,1.8)-1.08*ease(1.97,2.11)+.38*ease(2.98,3.13)-.36*ease(3.49,3.6)
    face(c)
    eye(c,true,look,blink,grin)
    eye(c,false,look,blink,grin)
    const tip=65-10*grin, corner=-8+grin*6
    aura(c,corner+2,tip,7,9,'#7e301f',.59,-.33)
    const seam=`M-55 66Q-45 64 -38 65Q-23 ${67+grin} ${corner} ${tip}`
    path(c,seam+`Q-22 ${74+grin*3} -38 73Q-48 72 -55 66Z`,grad(c,0,65,0,75,'#914032','#d57955','#eea672'))
    path(c,`M-55 66Q-48 60 -42 62Q-38 64 -34 62Q-24 61 ${corner} ${tip}Q-23 ${69+grin*2} -38 67Z`,'#934032')
    path(c,seam+`Q-22 ${67+grin*8} -39 67Z`,'#491e1c')
    ink(c,seam,'#511f18',1.35)
    if(grin>.18){
      c.save()
      c.globalAlpha*=grin
      path(c,`M-43 66Q-22 68 ${corner-4} ${tip+3}Q-23 71 -39 68Z`,'#ffdfb8')
      ink(c,'M-5 53Q1 54 1 61M-11 51L-5 50','#8c402b9e',1)
      c.restore()
    }
    ink(c,'M-41 71Q-36 73 -29 71','#ffd498a6',1.46)
    hair(c)
  }

  // 粗麻衬衣。肩缝和袖头由单独的活动臂覆盖。
  const linen=plate('linen',-105,-252,217,299,2,c=>{
    const cloth=path(c,'M-31 -214Q-44 -205 -64 -199Q-81 -187 -75 -158L-56 -111 -50 -51 -63 -6 -45 -9 -46 3 5 -3 52 2 66 -9 53 -38Q64 -104 73 -153Q84 -193 41 -205L19 -219Z',
      grad(c,-71,-120,69,-107,'#e3cda6','#b6a787','#847966','#555353','#364048','#232d35'))
    c.save()
    c.clip(cloth)
    aura(c,-32,-183,73,71,'#ffdfab',.46)
    aura(c,11,-109,36,103,'#252b31',.89,.38)
    path(c,'M-70 -145Q-43 -116 -37 -75L-47 -103 -44 -69 -59 -123M-59 -34L-18 -55 -44 -36 16 -51 -25 -23 -57 -12M18 -38L50 -131 39 -55 62 -70 48 -49 56 -12Z','#3034398a')
    path(c,'M-72 -172Q-60 -149 -43 -138L-59 -145 -49 -116M-53 -42Q-3 -54 29 -86L-4 -53M25 -37L46 -75 32 -37 55 -41Z','#f3d59b58')
    ink(c,'M-69 -169Q-58 -144 -47 -147M-42 -57Q-12 -61 8 -76M-40 -39L-18 -47M-54 -25Q-12 -41 9 -36M39 -54L51 -76M59 -110Q76 -150 70 -180','#ffebc26b',1.6)
    ink(c,'M-46 -183Q-28 -141 -31 -97','#66594e',11)
    ink(c,'M-48 -184Q-33 -149 -34 -96','#cbb790',8)
    c.setLineDash([2,3])
    ink(c,'M-42 -178Q-28 -142 -30 -100M-50 -15Q0 -23 51 -13','#56453b',.8)
    c.setLineDash([])
    for(const [x,y] of [[-37,-151],[-33,-127],[-33,-104]]) {
      oval(c,x+1,y+1,3.2,3.8,'#513d32')
      oval(c,x,y,2.7,3.1,'#b1956f')
      line(c,x-1,y,x+1,y,'#584635',1.2)
    }
    for(let i=0;i<93;i++) line(c,-80+i*1.7,-211,-93+i*1.7,-10,'#ffeeba0b',.54)
    c.restore()
    tooth(c,cloth,-80,-211,167,224,7000,153,'#fff3c631','#271d181c',.6)
    // 颈部的受光面向下没入敞开的旧领口。
    path(c,'M-32 -248L27 -251 21 -216 33 -204 -38 -173 -48 -200 -32 -216Z',
      grad(c,-24,-241,-6,-185,'#331e1c','#513028','#86432e','#c28355'))
    ink(c,'M17 -228Q12 -201 -28 -186','#dc9a665c',2.7)
    path(c,'M-32 -214Q-48 -207 -46 -189L-39 -163 -64 -185 -60 -204Z',
      grad(c,-60,-201,-39,-169,'#fff2c6','#a39171','#655549'),'#665541')
    path(c,'M20 -219L47 -204 -20 -161 -30 -177Z',
      grad(c,10,-218,-1,-166,'#938773','#f4d7a6','#b6a07b','#74624f'),'#5a5045')
    ink(c,'M22 -215L39 -203 -19 -166 -26 -176M-59 -196L-47 -184','#fff1c499',1.5)
    c.setLineDash([1,2.6])
    ink(c,'M26 -215L43 -203 -19 -163 -28 -177','#544a3f',.74)
    c.setLineDash([])
  })
  const sleeve=plate('sleeve',-52,-46,104,190,2,c=>{
    const p=path(c,'M-34 6Q-39 -20 -17 -31Q10 -46 31 -20Q42 -9 34 27L32 61 38 80 31 86 37 103 25 119 -14 125 -30 114 -34 101 -27 94 -35 83 -27 72Z',
      grad(c,-37,0,36,-4,'#e4c89d','#b6a384','#878173','#555a58','#303640'))
    c.save()
    c.clip(p)
    aura(c,-8,-17,44,35,'#ffe2b1',.54)
    path(c,'M-40 23L-21 33 -30 12 -5 46 -27 35 -12 73M-39 68Q-6 65 19 39L-4 71 33 60 -23 82 7 77 -29 99M8 19L36 50 17 47Z','#383b3d70')
    ink(c,'M-29 14Q-35 -13 -11 -24M-28 38L-21 61M-25 76L4 61M5 34L-14 13M-21 86Q-9 84 15 72','#f4dda77a',1.7)
    c.restore()
    tooth(c,p,-39,-32,80,152,2500,71,'#f9e8bb2a','#201e1e1f',.67)
    path(c,'M-31 95L18 84 35 91 32 101 36 106 29 117 -18 126 -31 118Z',grad(c,-29,99,33,110,'#e5caa1','#9c8d74','#595952','#3f4549'),'#51483d')
    ink(c,'M-28 98L17 87 32 92M-25 113L-2 106 29 99M-16 122L11 116','#ead4a290',2)
    ink(c,'M-23 106L2 102 31 94M-16 120L22 109','#52473b',1)
  })
  const forearm=plate('forearm',-34,-25,68,155,2,c=>{
    const p=path(c,'M-21 -6Q-17 -25 7 -19Q26 -16 24 22L14 92 15 112 -13 114 -20 51Q-26 25 -21 -6Z',
      grad(c,-22,59,20,55,'#f2b97d','#d09262','#9b563b','#653629','#48292a'))
    aura(c,-6,17,18,32,'#e8a877',.51)
    ink(c,'M-15 14Q-8 40 -10 71M-5 90L0 106','#f5c2846b',1.3)
    ink(c,'M5 105L15 44M-16 11Q-5 1 3 0','#6d342448',1.7)
    tooth(c,p,-24,-18,48,125,950,324,'#ffecb920','#75311926',.9)
  })
  function fingers(c,pinch) {
    path(c,'M9 -15Q-6 -21 -18 -16L-39 -9 -49 6Q-46 21 -26 21L-2 13 11 12Z',
      grad(c,-22,-19,-17,20,'#f7c48b','#d48b5e','#9d5338','#562a22'))
    for(let i=0;i<3;i++){
      place(c,-23+i*6,8+i*4,.26+i*.11,1-i*.09,c=>{
        path(c,'M2 -10L-16 -6Q-24 -3 -22 3Q-13 13 4 5L8 -1Z',
          grad(c,0,-8,0,8,'#d39366','#ebae76','#9b5135','#572a24'),'#673522',.72)
        ink(c,'M-14 -4L-16 1M-9 -3L-10 2','#8b452e',.7)
      })
    }
    place(c,-20,-11,.18+.19*(1-pinch),1,c=>{
      path(c,'M10 -4Q-5 -12 -16 -8L-35 0Q-43 3 -39 9Q-36 12 -30 10L-15 5 4 7Z',
        grad(c,0,-9,1,8,'#ffd79e','#e6a372','#9e5837','#723321'),'#7c412d',.7)
      ink(c,'M-32 1L-16 -7 -8 -7M-17 -4L-18 -1','#ffe0a291',1.35)
    })
    // 半展开的纸筒、褶皱的干烟叶，始终在胸腹位置。
    place(c,-42,-6,-.13*pinch,1,c=>{
      path(c,'M3 1Q-16 -12 -33 -7L-44 -9 -40 -3 -44 2 -31 4 -35 7Q-21 10 3 1Z',
        grad(c,-25,-8,-26,9,'#ba8134','#895025','#422218'),'#462318',.9)
      ink(c,'M-39 -4L0 2M-26 -2L-31 -6M-17 0L-26 5M-9 1L-16 -4','#daa050',.76)
      path(c,'M-29 -16L-16 -19 17 -4 13 6 -27 -7Z',grad(c,-18,-16,-21,-6,'#d5bb8c','#fff4ce','#d6b982','#876345'),'#715740',.61)
      oval(c,-27,-12,2.4,4.8,'#f9e6b4',-.13)
      oval(c,-27,-12,1.54,3.7,'#705037',-.13)
      ink(c,'M-23 -15L-7 -10 6 -4','#fffde3',.92)
    })
    place(c,-8,-3,.03+.23*(1-pinch),1,c=>{
      path(c,'M11 -7Q-2 -12 -16 -8L-33 -8Q-42 -10 -43 -4Q-44 2 -35 5L-21 6Q-3 19 8 10Z',
        grad(c,-18,-9,-19,13,'#ffd295','#e7a676','#b96644','#753923'))
      path(c,'M-41 -4Q-40 -9 -32 -7L-29 -5 -30 0Q-39 1 -41 -4Z','#ffd19b','#ac6142',.6)
      ink(c,'M-25 0L-24 -5M-21 -1L-20 -4M-7 -8L-16 -6','#a96143',.83)
    })
  }
  const thigh=plate('thigh',-53,-50,106,236,1.55,c=>{
    const p=path(c,'M-44 4Q-50 -33 -13 -37L24 -34Q49 -22 45 19L34 100 37 117 27 152Q4 170 -28 146L-36 127 -32 114Z',grad(c,-44,30,43,40,'#817562','#58534c','#393c40','#222832','#151a23'))
    tooth(c,p,-46,-35,91,195,2300,72,'#ffdfa324','#09132236',-.31)
    path(c,'M-24 56L16 49 20 110 -23 115Z','#645949','#211f20',1.6)
    c.setLineDash([2,3])
    ink(c,'M-21 59L12 53 17 106 -20 111ZM27 22L19 46 28 115','#c6a878',1)
    c.setLineDash([])
    ink(c,'M-38 21L0 34 -25 31M-31 120L-8 126 -24 128 3 136M-24 88L8 98','#161d265e',3)
  })
  const shin=plate('shin',-42,-39,84,189,1.6,c=>{
    path(c,'M-31 1Q-29 -28 4 -26Q32 -25 31 13L26 37 31 47 23 104 -23 105 -26 62 -32 42 -27 31Z',
      grad(c,-30,0,29,5,'#796f5d','#444447','#303238','#131c26'))
    ink(c,'M-27 24L3 37 -17 36 13 51M-15 72L22 55','#191f27',4)
    ink(c,'M-27 19L-10 25M-25 41L-9 43','#a99b7e',1.5)
    path(c,'M-28 68L27 71 23 92 25 116 19 134 -18 135 -26 111 -20 96Z',grad(c,-27,0,26,0,'#73523a','#49352a','#2b211e','#14161b'))
    ink(c,'M-28 70L24 73M-21 108L6 114M-21 115L-5 119','#b3956b',1.5)
    for(let i=0;i<5;i++) line(c,-24+i*.7,80+i*6,-7,85+i*6,'#b29366',1.32)
  })
  const boot=plate('boot',-70,-29,103,59,1.8,c=>{
    path(c,'M-21 -14L17 -13 23 10 20 20 0 19 -4 15 -30 21 -61 20Q-68 9 -56 4L-38 0Z',
      grad(c,-15,-12,-8,19,'#2c211f','#664834','#36261f','#15171c'))
    ink(c,'M-62 18Q-42 23 -5 15L2 19 20 19','#121318',5)
    ink(c,'M-59 10Q-55 5 -43 5M-38 2L-19 -9M-61 17L-30 17 -13 14','#bd9364',1.5)
  })

  const fence=plate('fence',1002,88,668,640,1.3,c=>{
    const rand=seedRandom(274)
    for(const y of [277,501]) {
      box(c,1023,y,646,53,grad(c,0,y,0,y+53,'#9e8061','#5b4838','#1b1b20'))
    }
    for(let i=0;i<9;i++) {
      const x=1032+i*79, y=161+rand()*57
      const plank=path(c,`M${x} ${y} l13 -19 16 6 9 -17 25 6 5 15 4 ${551-y} -69 -6Z`,
        grad(c,x,y,x+42,675,'#846144','#45362c','#282328','#0e151c'),'#181719',2)
      c.save()
      c.clip(plank)
      for(let j=0;j<165;j++){
        const px=x+rand()*72, py=y+rand()*500-30
        line(c,px,py,px+rand()*6-2,py+rand()*205,j%3?'#130e1055':'#e2bb8152',rand()*2)
      }
      for(const v of [302,524]){
        oval(c,x+22,v,6,5,'#231d19')
        oval(c,x+21,v-2,3,3,'#988573')
      }
      c.restore()
      line(c,x,y,x+3,534,'#d6af78',2.7)
    }
    for(const y of [316,500]){
      box(c,1027,y,644,37,grad(c,0,y,0,y+37,'#96704b','#533c2d','#271f1f'))
      line(c,1028,y,1670,y,'#dfb477',2)
      for(let i=0;i<145;i++){
        const x=1034+rand()*580,v=y+rand()*35
        line(c,x,v,x+rand()*105,v+2,i%3?'#1a101051':'#dea36b59',rand()*2)
      }
    }
    box(c,1009,127,69,568,grad(c,1009,0,1078,0,'#b58d63','#7b5538','#543421','#261e1f'))
    for(let i=0;i<99;i++){
      const x=1011+rand()*65,v=127+rand()*410
      line(c,x,v,x+rand()*5-3,v+rand()*184,i%4?'#1f161651':'#eece9f68',rand()*3)
    }
    path(c,'M1008 128L1027 99L1058 106L1079 126Z','#a88767')
    ink(c,'M1009 629V128L1027 99L1058 106','#e0bc83',2)
    ink(c,'M1024 133L1029 178L1026 205L1033 243M1064 269L1059 199L1064 177','#33221b',1.8)
    for(const y of [331,518]){
      oval(c,1039,y,7,6,'#1c1b1a')
      oval(c,1037,y-2,3,2,'#c09261')
    }
  })

  const roadside=plate('roadside',757,444,788,332,1.25,c=>{
    const rand=seedRandom(117)
    aura(c,1118,673,316,66,'#080d14',.97)
    // 桶沿的铁箍和水光。
    place(c,1091,519,-.045,1,c=>{
      path(c,'M-79 0H79L62 139Q0 166 -62 139Z',
        grad(c,-77,0,74,0,'#443123','#b18453','#68482c','#392b22','#19191d'),'#1d1918',3)
      for(let j=0;j<14;j++){
        const x=j*11-72
        line(c,x,6,x*.8,149-11*(x/72)**2,'#362417',1.9)
        line(c,x+2,6,x*.8+1,146-11*(x/72)**2,'#ecbd802f',2)
      }
      for(const y of [19,113]){
        const w=80-y*.115
        path(c,`M${-w} ${y}q${w} 30 ${2*w} 0l-2 14q${-w+2} 30 ${-2*w+4} 0Z`,
          grad(c,-w,0,w,0,'#101921','#828079','#433c38','#16151a'),'#282120',1.4)
        ink(c,`M${-w} ${y}q${w} 30 ${2*w} 0`,'#e5b97994',1.75)
      }
      oval(c,0,0,81,18,'#bb935e')
      oval(c,0,0,75,14,'#231d1b')
      oval(c,-2,5,64,8,'#3e484b')
      oval(c,-20,4,32,1,'#afbac2')
      ink(c,'M-72 26C-68 -75 39 -87 66 24','#221d18',4)
      ink(c,'M-73 27C-68 -75 39 -87 66 24','#c7a678',1.2)
    })
    place(c,1240,622,.32,1,c=>{
      path(c,'M-94 -40L86 -41L66 30Q0 51 -68 32Z','#39251d')
      for(let j=0;j<14;j++){
        const x=-94+j*14
        line(c,x,-40-rand()*19,x*.7,39,'#ab7d47',3)
      }
      for(let j=0;j<10;j++){
        const w=91-j*2
        ink(c,`M${-w} ${-39+j*7}q${w} 22 ${w*2} 0`,j%2?'#754e2a':'#c69353',4)
      }
      oval(c,0,-40,87,11,'#211819')
    })
    for(let i=0;i<158;i++){
      const x=790+rand()*505,y=653+rand()*80
      oval(c,x,y,rand()*11+1,rand()*3,i%4?'#30241b':'#b68749',rand()-.6)
    }
  })

  const peek=ease(1.12,1.97)
  const emerge=ease(.87,1.81)
  const walk=ease(3.34,3.91)
  const pinch=ease(2.32,2.7)-.41*ease(3.21,3.46)
  // 每一步先固定落脚点，再反推膝盖；两只脚交替承重。
  function foot(near){
    const steps=near?[[3.43,3.92,-96],[4.37,4.82,-200]]:[[3.92,4.37,-237],[4.82,5.3,-208]]
    let x=near?1040:1095
    let lift=0
    for(const [start,finish,travel] of steps){
      const f=ease(start,finish)
      x+=travel*f
      lift+=sin(f*Math.PI)
    }
    return {x,lift}
  }
  const front=foot(true), back=foot(false)
  const hipX=(front.x+back.x)*.5-26*peek-11*walk
  const hipY=390+17*peek+20*walk-8*(front.lift+back.lift)
  const size=.89
  function leg(step,near){
    const x=near?21:-22
    const u=(step.x-hipX)/size
    const v=(641-hipY)/size-27*step.lift
    const [k,h]=joint(x,0,u,v,151,138,1)
    segment(ctx,k,h,u,v,130,shin)
    segment(ctx,x,0,k,h,150,thigh)
    place(ctx,u,v,.28*step.lift,1,boot)
  }
  function arm(c,sx,sy,x,y,near){
    const [elbowX,elbowY]=joint(sx,sy,x,y,110,106,-1)
    segment(c,elbowX,elbowY,x,y,107,forearm)
    segment(c,sx,sy,elbowX,elbowY,111,sleeve)
    if(near) place(c,x,y,.32+.2*pinch,1,p=>fingers(p,pinch))
    else place(c,x,y,-.19,1,p=>{
      path(p,'M5 -12 Q-4 -18 -19 -14L-39 -6 Q-44 0 -41 6 L-31 14 Q-10 20 5 11Z',
        grad(p,-19,-15,-20,16,'#de9464','#b56c48','#71372b'),'#643124',.8)
      for(let i=0;i<4;i++){
        const u=-36+i*7
        oval(p,u,6-i,5,9,grad(p,u-4,0,u+5,2,'#9c563a','#db8b56','#8b432f'),-.21)
      }
      path(p,'M-6 -10Q-27 -20 -41 -7Q-47 -1 -38 2L-26 -3Q-16 9 -6 -10',
        grad(p,0,-15,0,3,'#edb378','#c87748','#9e5136'),'#86442b',.8)
      ink(p,'M-42 -4L-31 -10 M-24 -3L-21 0','#ffd3938c',1.3)
    })
  }
  function boy(c){
    aura(c,hipX-15,660,162,24,'#101014',.93)
    c.save()
    c.translate(hipX,hipY)
    c.scale(size,size)
    leg(back,false)
    leg(front,true)
    oval(c,0,-7,60,36,'#37373b')
    c.rotate(-.045-.26*peek-.093*walk+.015*sin(t*5))
    const swing=sin((t-3.92)*Math.PI/.45)*walk
    arm(c,-49,-174,-42-64*peek-26*swing,10-41*peek-20*walk,false)
    linen(c)
    const tilt=.08+.105*peek+.063*pinch-.068*walk
    place(c,-20,-273+3*sin(4*t),tilt,.55,portrait)
    const reach=ease(1.69,2.33)
    arm(c,44,-168,32-110*reach-9*pinch+18*swing,-48-37*reach-22*pinch+35*walk,true)
    c.restore()
  }

  const close=ease(1.08,2.29)
  const pull=ease(3.17,4.56)
  const zoom=1+.66*close-.69*pull
  const viewX=693+214*ease(-.37,1.77)-144*pull
  const viewY=288-54*close+63*pull
  ctx.save()
  ctx.translate(900,288)
  ctx.scale(zoom,zoom)
  ctx.translate(-viewX,-viewY)
  town(ctx)
  chimney(1030,147,1.27)
  chimney(354,174,.98)
  chimney(831,241,.69)
  place(ctx,512+27*t,439,0,.71,carrier)
  place(ctx,792-t*68,522,0,.88,carriage)

  // 从栅栏后移到柱边，起身探看时才露出双手。
  place(ctx,145*(1-emerge),23*(1-emerge),0,1,boy)
  fence(ctx)
  roadside(ctx)
  ctx.restore()
  // 街口另一侧的近景木栅。题字和木纹共用透视及视差。
  const nearFence=plate('nearFence',-150,-52,700,924,1.3,c=>{
    const rand=seedRandom(259)
    box(c,-130,139,649,42,grad(c,0,139,0,181,'#a48762','#60452e','#302523','#10171f'))
    box(c,-130,510,635,43,'#2a2321')
    for(const [i,top] of [19,46,35,9,31,57,39].entries()){
      const x=-126+92*i
      const w=90+rand()*2
      c.save()
      c.translate(x,top)
      c.rotate(.011*(rand()-.5))
      const d=`M0 838V12L8 3 27 4 32 13 33 3 55 5 61 0 ${w-5} 1 ${w} 14V840Z`
      const plank=path(c,d,grad(c,0,0,14,758,'#80583b','#44372c','#31292a','#242329','#151c24'),'#141720',2)
      c.clip(plank)
      const knotX=18+rand()*56, knotY=72+rand()*482
      for(let j=0;j<245;j++){
        const u=rand()*w, v=rand()*865-72
        const bend=(u<knotX?-1:1)*Math.exp(-(((u-knotX)/14)**2))*11
        const h=rand()*395+27
        c.beginPath()
        for(let k=0;k<=9;k++){
          const py=v+k*h/9
          const px=u+sin(py*.03+j)*1.2+bend*Math.exp(-(((py-knotY)/33)**2))
          c.lineTo(px,py)
        }
        c.strokeStyle=j%4?'#100f1860':'#d39a6251'
        c.lineWidth=rand()**2*2.4+.33
        c.stroke()
      }
      for(let j=0;j<5;j++) oval(c,knotX,knotY,10-j*1.8,23-j*4,j%2?'#bb834438':'#181719b3',.07)
      tooth(c,plank,1,3,90,700,1600,427+i,'#dfa97266','#0a161d8c',.72)
      ink(c,'M2 661L1 12 8 4 28 5 31 13M35 5L54 7 61 2H85L90 15V625','#d89959',2.1)
      ink(c,'M26 1L32 28L28 53L35 96M61 1L64 18L68 31','#1b1921',2.3)
      for(const y of [157-top,532-top]){
        oval(c,66,y+2,6,7,'#090e14')
        oval(c,65,y,5,5,grad(c,62,y-4,67,y+4,'#d6b890','#4f4944','#171b21'))
        line(c,62,y-3,65,y-4,'#e9b87b',1)
      }
      box(c,0,0,w,860,grad(c,0,0,0,853,'#28212322','#07192a98','#0814209c','#101623fd'))
      c.restore()
    }
    aura(c,184,269,356,533,'#071624',.52)
    // 板边的旧粉笔擦痕和儿童划下的身高刻度。
    for(let i=0;i<66;i++){
      const y=100+rand()*441
      line(c,rand()*180,y,208+rand()*206,y-6-rand()*31,'#efdaba0b',rand()*4)
    }
    for(let i=0;i<18;i++){
      const x=484+rand()*7,y=178+i*16
      line(c,x,y,x+(i%3?8:17),y-2,'#f3cfa552',1.4)
    }
  })

  const chalk=plate('chalk',0,61,483,438,2,c=>{
    const rand=seedRandom(331)
    const cream='#fff7e3',gold='#ffcf77'
    function word(text,x,y,step,size,color,slant){
      for(const [i,glyph] of Array.from(text).entries()){
        const px=x+i*step
        const py=y+slant*i+4*(rand()-.5)
        const angle=.107*(rand()-.5)+slant/step
        letter(c,glyph,px+1.3,py+.4,size,color,angle,.78)
        letter(c,glyph,px,py,size,color,angle)
      }
    }
    const [intro,mischief]=shotLines
    word(intro.slice(0,3),64,154,49,47,cream,-3)
    word(intro.slice(3,5),268,135,104,105,gold,-6)
    word(intro.slice(5,6),446,152,39,44,cream,0)
    word(intro.slice(6),61,239,47,46,cream,-1.8)
    word(mischief.slice(0,5),61,345,43,42,cream,-1)
    word(mischief.slice(5,8),289,335,58,59,gold,2.8)
    word(mischief.slice(8,9),457,344,39,38,cream,0)
    word(mischief.slice(9),118,432,62,59,cream,-4)
    ink(c,'M216 197Q307 169 426 176Q345 177 270 194',gold,2.6)
    ink(c,'M361 78l12 -12M395 89l17 -12M414 106l19 -5',cream,2.4)
    ink(c,'M257 372Q330 363 437 382M299 377Q352 370 399 381',gold,1.8)
    // 用同一层缺口将粉笔颗粒压进字里。
    c.globalCompositeOperation='destination-out'
    for(let i=0;i<22500;i++){
      c.globalAlpha=.16+rand()*.55
      box(c,rand()*483,61+rand()*438,rand()*1.75,.55+rand()*.83,'#000')
    }
  })

  const shift=ease(-.25,1.12)
  const scale=.93+.075*close-.064*pull
  ctx.save()
  ctx.translate(-19+43*shift-18*close+15*pull,29-16*close+13*pull)
  ctx.transform(scale,-.056,.012,scale,0,0)
  nearFence(ctx)
  // 每次从板缝起笔，在名字和顽皮的重音上稍停。
  for(const [y,h,start,stop] of [[61,141,.04,1.15],[202,79,1.08,1.85],[281,105,1.98,2.99],[386,113,2.91,3.51]]){
    if(t<=start) continue
    const edge=510*ease(start,stop)
    ctx.save()
    ctx.beginPath()
    ctx.rect(0,y,edge,h)
    ctx.clip()
    chalk(ctx)
    ctx.restore()
    if(t<stop){
      const rand=seedRandom(y)
      for(let i=0;i<26;i++){
        const age=(t*4+rand())%1
        const x=edge-52*age-rand()*8
        const v=y+h*.48+14*sin(edge*.066)+rand()*18+age*age*50
        ctx.save()
        ctx.globalAlpha*=.61*(1-age)
        oval(ctx,x,v,.6+rand(),.55+rand(),'#ffe2a8')
        ctx.restore()
      }
    }
  }
  // 纸飞机沿板面掠过，虚线在机尾逐渐留下。
  const flight=ease(3.32,4.62)
  if(flight>0){
    function trail(u){
      return [89+348*u,485+47*sin(Math.PI*u)-56*u**4]
    }
    ctx.save()
    ctx.globalAlpha*=.9*ease(3.32,3.59)
    ctx.setLineDash([6,8])
    ctx.beginPath()
    for(let i=0;i<=48;i++) ctx.lineTo(...trail(flight*i/48))
    ctx.strokeStyle='#fff3d7'
    ctx.lineWidth=2.2
    ctx.stroke()
    ctx.setLineDash([])
    const [x,y]=trail(flight)
    const [nx,ny]=trail(flight+.001)
    ctx.translate(x,y)
    ctx.rotate(Math.atan2(ny-y,nx-x))
    const size=.52+.48*flight
    ctx.scale(size,size)
    ink(ctx,'M-14 -30L56 0L-14 26L0 0L-14 -30M0 0H56L-5 7L-14 0L-5 -9','#ffcf77',2.5)
    ctx.restore()
  }
  ctx.restore()
}
