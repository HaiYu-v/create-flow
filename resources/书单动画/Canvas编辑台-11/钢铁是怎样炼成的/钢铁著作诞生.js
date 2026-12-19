// 第四镜 · 钢铁著作诞生。窗、灯、案面和近处的窗扇各有自己的景深。
const manuscriptStill = (() => {
  const beat = 60 / 79
  const bell = x => Math.exp(-x*x)
  const tau = Math.PI * 2
  function ramp(c,x,y,u,v,colors) {
    const g = c.createLinearGradient(x,y,u,v)
    colors.forEach((s,i) => {
      if (typeof s === 'string') g.addColorStop(i/(colors.length-1),s)
      else g.addColorStop(s[0],s[1])
    })
    return g
  }
  function mark(c,path,fill,edge,w=1) {
    if (fill) {
      c.fillStyle=fill
      c.fill(path)
    }
    if (edge) {
      c.strokeStyle=edge
      c.lineWidth=w
      c.stroke(path)
    }
    return path
  }
  function shape(c,d,...paint) {
    return mark(c,new Path2D(d),...paint)
  }
  function line(c,x,y,u,v,color,w=1) {
    c.beginPath()
    c.moveTo(x,y)
    c.lineTo(u,v)
    c.strokeStyle=color
    c.lineWidth=w
    c.stroke()
  }
  function oval(c,x,y,w,h,fill,angle=0) {
    c.beginPath()
    c.ellipse(x,y,w,h,angle,0,tau)
    c.fillStyle=fill
    c.fill()
  }
  function layer(x,y,w,h,scale,paint) {
    const canvas=sheet(Math.ceil(w*scale),Math.ceil(h*scale),c=>{
      c.scale(c.canvas.width/w,c.canvas.height/h)
      c.translate(-x,-y)
      c.lineCap='round'
      c.lineJoin='round'
      paint(c)
    })
    return c=>c.drawImage(canvas,x,y,w,h)
  }
  function flecks(c,seed,n,x,y,w,h,dark,light,length=2) {
    const rand=seedRandom(seed)
    for(let i=0;i<n;i++) {
      const u=x+w*rand()
      const v=y+h*rand()
      line(c,u,v,u+rand()*length,v+rand()*1.6-.8,i%3?dark:light,.24+rand()*.87)
    }
  }

  // 窗外低处的屋脊被薄雾遮去。桦枝上的积雪只留在迎天的一面。
  const winter=layer(310,-468,1250,716,1,c=>{
    const rand=seedRandom(395)
    c.fillStyle=ramp(c,0,-463,0,249,['#0a1c33','#254761','#7692a3','#9bafb1','#395166'])
    c.fillRect(310,-468,1250,716)
    aura(c,831,102,433,338,'#ffda9e',.39)
    for(let i=0;i<96;i++){
      aura(c,340+rand()*1240,rand()*490-308,34+rand()*216,6+rand()*32,
        i%3?'#d1e2de':'#142a48',rand()*.12,-.14)
    }
    for(let i=0;i<23;i++){
      const x=310+i*57
      const y=79+rand()*71
      shape(c,'M'+x+' '+y+' l38 -15 47 7 v174 h-85Z','#354c6077')
      c.fillStyle='#32475875'
      c.fillRect(x+42,y-29,7,26)
      for(let j=0;j<4;j++) {
        c.fillStyle=rand()<.2?'#ffcd7999':'#253b5260'
        c.fillRect(x+8+10*j,y+9,4,7)
      }
    }
    aura(c,932,159,647,88,'#90aab6',.74)
    function twig(x,y,r,len,angle,level) {
      const a=angle+rand()*.38-.19
      const u=x+len*Math.sin(a)
      const v=y-len*Math.cos(a)
      const mx=(x+u)/2+len*(rand()-.5)*.18
      const my=(y+v)/2
      const p=new Path2D()
      p.moveTo(x,y)
      p.quadraticCurveTo(mx,my,u,v)
      mark(c,p,null,'#162737',r*2+.26)
      c.save()
      c.translate(-r*.53,-r*.34)
      mark(c,p,null,r>2?'#b5bfbc':'#cbd5ceaa',r*.87+.16)
      c.restore()
      if(r>3) {
        for(let i=0;i<len*.37;i++) {
          const f=rand()
          const bx=x*(1-f)**2+mx*2*(1-f)*f+u*f*f-r
          const by=y+f*(v-y)
          line(c,bx,by,bx+r*(.33+rand()),by-1,'#1c2d3a',rand()*2)
        }
      }
      if(!level) return
      const side=rand()<.5?1:-1
      twig(u,v,r*.79,len*(.69+rand()*.23),a*.94,level-1)
      twig(u,v,r*.4,len*(.46+rand()*.3),a+side*(.39+rand()*.64),level-1)
      if(level>3) twig(mx,my,r*.37,len*.63,a-side*.62,level-2)
    }
    for(let i=0;i<18;i++){
      c.globalAlpha=.07+rand()*.18
      twig(480+rand()*1060,249,3+rand()*5,64+rand()*48,rand()*.55-.27,5)
    }
    c.globalAlpha=.72
    twig(1189,260,13,144,.18,8)
    twig(1310,245,8,108,-.32,7)
    c.globalAlpha=.48
    twig(584,254,10,125,.08,7)
    twig(1053,250,5,93,.13,6)
    c.globalAlpha=1
    aura(c,839,159,430,161,'#aac3cf',.42)
    c.globalCompositeOperation='destination-in'
    c.fillStyle=ramp(c,310,0,777,0,['#ffffff00','#ffffff54','#ffffff'])
    c.fillRect(310,-468,1250,716)
  })

  // 黄铜底座与乳白玻璃内衬。灯罩脊部留两道映在曲面上的冷窗光。
  function brass(c,x,r) {
    return ramp(c,x-r,0,x+r,0,[[0,'#b37b43'],[.055,'#4b2717'],[.19,'#c78332'],
      [.27,'#fff2a9'],[.32,'#eaa844'],[.42,'#90471b'],[.57,'#472316'],
      [.74,'#291b1a'],[.88,'#81502b'],[.96,'#2a2021'],[1,'#a7b4ae']])
  }
  const lamp=layer(547,-10,400,376,1.5,c=>{
    const rand=seedRandom(984)
    aura(c,755,316,173,33,'#170e0b',.94)
    aura(c,791,319,128,22,'#160a0b',.9,.083)
    c.translate(746,0)
    function bead(y,r,h) {
      oval(c,0,y+1.2,r+1,h+1,'#1c0e0d')
      oval(c,0,y,r,h,brass(c,0,r))
      shape(c,'M-'+r+' '+y+' a'+r+' '+h+' 0 0 0 '+(2*r)+' 0',null,
        ramp(c,-r,0,r,0,['#b16b34','#fff0aa','#b76928','#3d221a','#dd9551']),1.08)
    }
    bead(308,89,17)
    bead(305,88,16)
    shape(c,'M-84 304 Q-83 291 -57 283 Q-26 277 -21 265 L21 265 Q29 277 55 283Q82 289 84 304Q3 331 -84 304Z',
      brass(c,0,83))
    bead(300,83,14)
    bead(289,69,11)
    shape(c,'M-68 289 Q-66 283 -36 275Q-16 270 -15 251H15Q16 270 36 275Q66 283 68 289Q10 307 -68 289Z',
      brass(c,0,63))
    bead(279,44,7)
    bead(270,25,5)
    shape(c,'M-21 268 Q-17 260 -10 254 C-8 237 -29 234 -13 215 Q-8 209 -9 195V142H9V195Q8 209 13 215C29 234 8 237 10 254Q17 260 21 268Q2 274 -21 268Z',
      brass(c,0,17),'#542d1c')
    c.fillStyle=brass(c,0,10)
    c.fillRect(-10,130,20,79)
    for(const [y,r,h] of [[254,14,2.7],[245,14,2],[225,19,3],[214,14,2],[207,13,2],[168,13,2],[160,17,3]]) bead(y,r,h)
    for(const side of [-1,1]) {
      c.save()
      c.scale(side,1)
      const arm='M8 177 C60 177 145 181 148 123 L148 95'
      for(const [w,color] of [[11,'#2b1b19'],[8,'#af6724'],[5,'#79421c'],[2,'#f2c270']]) {
        shape(c,arm,null,color,w)
        c.translate(0,-.62)
      }
      oval(c,148,100,11,16,brass(c,148,12))
      c.restore()
    }
    c.save()
    const hood='M-138 127Q-146 80 -122 49 Q-108 30 -80 28 Q7 21 93 32 Q118 35 128 57 Q143 80 139 130 Q17 106 -138 127Z'
    c.clip(shape(c,hood,ramp(c,-3,24,-9,134,[[0,'#97c9b3'],[.05,'#1e675d'],
      [.16,'#164433'],[.33,'#092823'],[.62,'#075439'],[.89,'#19805a'],[1,'#113d2b']]),'#89a48e',1.4))
    aura(c,-63,106,113,81,'#56ac4b',.52)
    aura(c,114,73,60,106,'#010914',.88,-.17)
    aura(c,-127,88,26,82,'#021820',.79,.23)
    shape(c,'M-119 76 Q-113 40 -87 36L-51 32Q-71 44 -72 72Z',
      ramp(c,-102,35,-95,78,['#e1f6d19c','#9dd3bb18']))
    shape(c,'M-67 72 Q-65 40 -44 32L-28 31Q-42 41 -43 70Z',
      ramp(c,-61,31,-60,76,['#e1f6d179','#b8ffe200']))
    shape(c,'M87 34Q125 42 128 104L121 87Q119 47 87 34Z','#8ed6cf57')
    shape(c,'M-134 83Q-126 30 -75 30 Q42 24 100 35',null,'#d3f2d5b8',1.7)
    for(let i=0;i<410;i++) {
      const x=rand()*290-145
      const y=rand()*105+24
      line(c,x,y,x+rand()*28,y+rand()-.6,i%3?'#001c1c1c':'#b8ffbf13',rand()*.96)
    }
    c.restore()
    oval(c,0,128,141,18,brass(c,0,144))
    oval(c,0,129,139,15.6,'#113f2e')
    oval(c,0,130,135,13,ramp(c,0,117,0,144,['#4c2b13','#f2a844','#fff7c5','#8f491b']))
    shape(c,'M-136 130Q-48 156 136 130',null,'#ffdda0',1.65)
    shape(c,'M-135 114 Q-53 95 137 117',null,'#bada9a76',1.5)
    for(let i=0;i<22;i++) {
      const x=95+Math.sin(i*.15)*1.5
      oval(c,x,142+3.5*i,1.42,1.87,brass(c,x,1.5))
    }
    oval(c,95,220,4,6,brass(c,95,4))
    c.globalCompositeOperation='source-atop'
    flecks(c,365,3050,-144,23,292,297,'#1f0b0b48','#fff8b845')
  })

  // 水晶墨水瓶的切面，墨线与瓶口在黄铜灯下各映出一圈暖边。
  const ink=layer(535,253,170,123,1.6,c=>{
    aura(c,605,347,70,16,'#0c070a',.94,-.1)
    c.translate(621,0)
    const bottle='M-19 287 L-22 293 -37 303 -40 333 -32 345 -7 351 27 346 38 335 36 302 21 293 19 286Z'
    c.save()
    c.clip(shape(c,bottle,ramp(c,-39,0,39,0,['#92acb0','#192737','#060c1b','#1b2431','#87633a','#261912']),'#ca9f64',1.4))
    shape(c,'M-37 311Q-4 317 35 309L36 333L26 342L-6 346L-35 337Z','#060919')
    shape(c,'M-36 303L-17 309L-20 338L-36 333Z','#5270846e')
    shape(c,'M-17 310L18 308L20 343L-19 346Z','#051225b5','#a3b9b435')
    shape(c,'M19 309L34 302L37 333L21 342Z','#a0976526','#ffeeb986')
    shape(c,'M-35 303L-17 306L-5 295L-18 293Z','#adcdd49e')
    shape(c,'M20 306L7 295L18 293L34 301Z','#ffdc89')
    line(c,32,306,33,317,'#fff6ca',2.2)
    line(c,-31,309,-32,328,'#9db8c6',1.5)
    line(c,-28,343,-6,348,'#a0b7bc89',2)
    line(c,0,348,26,344,'#ffe5a588',1.4)
    flecks(c,811,435,-37,292,74,60,'#03031085','#e9e5c444')
    c.restore()
    c.fillStyle=brass(c,0,23)
    c.fillRect(-23,278,46,12)
    oval(c,0,290,23,4,brass(c,0,23))
    for(let j=-21;j<=21;j+=2) line(c,j,280,j,290,'#25130eb8',.76)
    oval(c,0,278,24,6,'#f1bd6c')
    oval(c,0,278,22,5,'#493020')
    oval(c,0,278,18,4,'#010616')
    line(c,6,280,14,279,'#fff4c9',1)
  })
  const sash=layer(244,-451,1330,725,1,c=>{
    const rand=seedRandom(113)
    function stile(x,w) {
      c.fillStyle=ramp(c,x,0,x+w,0,['#080f18','#36241e','#947058','#1c191b','#322720','#0b111b','#a6b3b4'])
      c.fillRect(x,-451,w,704)
      for(let i=0;i<185;i++) {
        const u=x+rand()*w
        const v=-465+rand()*685
        line(c,u,v,u+rand(),v+rand()*145,i%3?'#100d1373':'#ebc18c39',rand()*1.4)
      }
    }
    stile(417,122)
    stile(993,43)
    stile(1401,92)
    c.fillStyle=ramp(c,0,170,0,239,['#889797','#372d26','#201b1a','#805538','#160f11','#0f141d'])
    c.fillRect(420,170,1110,94)
    for(let i=0;i<620;i++){
      const x=454+rand()*1088
      const y=171+rand()*70
      line(c,x,y,x+rand()*149,y+.7,i%3?'#1a0e0e69':'#d7a57333',rand()*1.7)
    }
    // 向屋内推开的右扇，内侧露出一条斜向窗台的窄亮边。
    c.save()
    c.transform(1,.09,-.045,1,1130,0)
    stile(0,66)
    c.fillStyle=ramp(c,0,154,0,210,['#a38867','#35251c','#100f13','#6d5038','#151113'])
    c.fillRect(0,154,450,56)
    shape(c,'M17 41 Q9 49 15 61 L19 98 Q28 107 35 97 L35 46Q28 37 17 41Z','#1e1411','#ab7b48')
    shape(c,'M26 55 Q7 45 3 66 L-1 98Q-1 110 10 103L13 72Q14 66 27 66Z',
      ramp(c,1,63,17,66,['#91704b','#ffdc8c','#613519','#2f2221']),'#24161a')
    c.restore()
    for(let i=0;i<210;i++) {
      const x=540+rand()*910
      const y=170-rand()**3*11
      if(x<987 || x>1041) oval(c,x,y,1+rand()*13,.4+rand()*2,'#cee2e432')
    }
    c.fillStyle=ramp(c,0,-271,0,221,['#05112473','#1b334327','#09162577'])
    c.fillRect(245,-451,1329,721)
    c.globalCompositeOperation='destination-in'
    c.fillStyle=ramp(c,245,0,632,0,['#ffffff00','#ffffff'])
    c.fillRect(244,-451,1330,725)
  })

  // 木板按景深逐渐加宽。每根木丝在节疤之前分叉，绕过后再并拢。
  const walnut=layer(-300,215,1920,780,1,c=>{
    const rand=seedRandom(117)
    const seam=(x,y)=>y+(x-773)*(.00019*(y-225)-.039)
    c.fillStyle=ramp(c,0,218,0,837,['#211818','#68432e','#57311f','#301e1c','#0b0f18'])
    c.fillRect(-300,215,1920,780)
    aura(c,1064,236,617,138,'#8db4bd',.36,-.04)
    aura(c,736,398,534,269,'#f0a241',.73,-.13)
    aura(c,700,475,157,411,'#ffd38b',.3,.67)
    aura(c,1244,560,240,294,'#0c182c',.55)
    for(let i=0;i<6420;i++) {
      const x=rand()*1910-386
      const y=216+rand()*489
      const w=8+rand()**2*364
      const phase=rand()*tau
      const amp=.52+rand()*2.5
      c.beginPath()
      for(let j=0;j<=18;j++) {
        const u=x+j*w/18
        const knot=bell((u-562)/79)*bell((y-638)/19)
        const ring=bell((u-1190)/61)*bell((y-379)/16)
        const v=seam(u,y)+amp*Math.sin(u*.024+phase)
          +knot*(y<638?-10:10)+ring*(y<379?-9:9)
        c.lineTo(u,v)
      }
      c.globalAlpha=.04+rand()*.32
      c.strokeStyle=i%4?'#220d0c':'#ffd282'
      c.lineWidth=.24+rand()**3*2.1
      c.stroke()
    }
    c.globalAlpha=1
    for(const [x,y] of [[562,638],[1190,379]]) {
      for(let j=0;j<13;j++) {
        c.beginPath()
        c.ellipse(x,seam(x,y),4+j*3.45,.8+j*.66,.00019*(y-225)-.039,0,tau)
        c.strokeStyle=j%3?'#200e0ec7':'#eab57478'
        c.lineWidth=.3+rand()*1.2
        c.stroke()
      }
    }
    for(const y of [230,296,388,504,660]) {
      const edge=(dy,tint,w)=>line(c,-300,seam(-300,y)+dy,1620,seam(1620,y)+dy,tint,w)
      edge(-1.5,'#160d0c88',4)
      edge(0,'#120c12ec',1.8)
      edge(1.3,'#ecb4777e',1)
    }
    for(let i=0;i<540;i++){
      const x=529+rand()*904
      const y=242+rand()*420
      line(c,x,y,x+rand()*14,y+rand()*2,i%3?'#210c0aa0':'#ffd0868a',rand()*1.6)
    }
    c.save()
    c.transform(1,.06,0,1,0,671-773*.06)
    c.fillStyle=ramp(c,0,0,0,121,['#aa7143','#492d21','#231415','#41261c','#120f13','#080e19'])
    c.fillRect(-300,0,1920,418)
    for(let i=0;i<1530;i++) {
      const x=15+rand()*1510
      const y=rand()*91
      line(c,x,y,x+rand()*180,y+rand()*2,i%4?'#1209136e':'#fbac593b',rand()*2.7)
    }
    for(const [y,w,col] of [[0,2,'#ffcf85ac'],[7,4,'#100b0e'],[10,1,'#eab07699'],
      [56,6,'#09090f'],[60,1,'#996347'],[77,8,'#0a0b11']]) line(c,-300,y,1620,y,col,w)
    c.restore()
    c.fillStyle=ramp(c,177,0,715,0,['#040b16','#08101bd9','#130f1400'])
    c.fillRect(-300,215,1920,780)
  })

  // 硬纸板写字格，切口上深下浅。稿纸的毛边在厚度方向留下断续的暗线。
  const papers=layer(346,292,713,344,1.45,c=>{
    const rand=seedRandom(433)
    c.save()
    c.transform(.96,.142,-.56,.71,523,346)
    const grid=new Path2D('M6 1L185 0Q194 4 194 15L190 205L188 218L174 219L168 216L161 219L5 217L0 209L2 172L0 167L2 6Z')
    for(let i=0;i<10;i++) grid.rect(16,15+i*19,158,12)
    for(const [dy,color] of [[7,'#140e0e'],[4,'#5d3a22'],[1,'#e0b575'],[0,null]]) {
      c.save()
      c.translate(0,dy)
      c.fillStyle=color || ramp(c,7,126,179,85,['#65412c','#a97c4b','#ba925e','#84613d'])
      c.fill(grid,'evenodd')
      c.restore()
    }
    mark(c,grid,null,'#ffdf9a96',.9)
    c.clip(grid,'evenodd')
    flecks(c,515,3150,0,0,194,220,'#4b291a84','#ffdf97a1',3)
    shape(c,'M6 216Q17 208 11 200L20 196L26 204L42 218Z','#edd59a99')
    c.restore()
    aura(c,750,513,283,54,'#180b0c',.91,.085)
    aura(c,576,505,107,34,'#0f0b0d',.8,.07)
    for(let i=25;i>=0;i--){
      c.save()
      c.translate(rand()*9-4,i*1.07+rand()*1.45)
      shape(c,'M661 325 L966 350 L970 536 Q821 530 701 511 Q610 497 569 493 Q622 402 661 325Z',
        ramp(c,571,494,858,538,['#b47f4a','#eed5a2','#bc8e56','#966333','#351c15']),
        i%4?'#563215aa':'#ffe6b59e',rand()*1.39+.32)
      c.restore()
    }
    c.save()
    c.clip(shape(c,'M663 327L966 351L971 534Q795 527 573 491Q617 410 663 327Z',
      ramp(c,608,388,907,529,['#ffe7aa','#bb8446','#724122']),'#fff2ba'))
    for(let y=359;y<508;y+=14) {
      const x=679-(y-359)*.53
      line(c,x,y,x+236,y+28,'#563418aa',.8)
    }
    flecks(c,424,1632,562,323,422,220,'#4b25182b','#fff6c765')
    c.restore()
  })

  const handwriting=sheet(780,542,c=>{
    const rand=seedRandom(717)
    c.scale(2,2)
    c.fillStyle=ramp(c,12,235,307,14,['#915227','#ffde99','#f6cd85','#bc8e52','#deb470'])
    c.fillRect(0,0,390,271)
    aura(c,118,84,196,181,'#fff2c5',.81)
    for(let i=0;i<163;i++) {
      aura(c,rand()*390,rand()*274,rand()*19+2,rand()*9+2,i%3?'#895128':'#fff9d7',rand()*.103)
    }
    flecks(c,459,4900,0,0,390,271,'#71472726','#fff3c742')
    const rows=[
      'Глава первая',
      'В маленькой комнате уже смеркалось.',
      'За окном медленно падал снег.',
      'Павел положил перед собой лист бумаги',
      'и осторожно провёл рукой по строчкам.',
      'Тихо было в доме. Где-то вдалеке',
      'прогудел паровоз. Он снова вспомнил',
      'своих товарищей, холодный ветер,',
      'дорогу, уходящую далеко в лес.',
      'Перед ним вставали картины прошлого.',
      'Перо скользило по бумаге. Строка',
      'за строкой оживали давние дни.',
      'Он снова был в строю.'
    ]
    for(const [i,row] of rows.entries()) {
      c.save()
      c.translate(i===0?80:(i===1 || i===9?38:21),23+i*18.8)
      c.transform(.98,rand()*.011-.005,-.14,1,0,0)
      c.font='italic '+(i===0?22:17)+'px "Times New Roman",serif'
      let cursor=0
      for(const ch of row) {
        const offset=Math.sin(cursor*.071+i)*1.12+rand()*.85
        c.fillStyle=rand()>.27?'#392116d6':'#502d1eb9'
        c.fillText(ch,cursor,offset)
        const advance=c.measureText(ch).width*.98
        if(ch!==' ' && rand()>.23) {
          const x=cursor+advance*.6
          line(c,x,offset-.37,x+advance*.65,offset-2.2,'#4a2717ad',.64)
        }
        cursor+=advance
      }
      if(i===0 || i===8) shape(c,'M-9 3 Q34 9 112 2',null,'#442616c2',.85)
      c.restore()
    }
    shape(c,'M197 247 Q250 214 221 243 T248 241 Q239 268 277 232Q257 254 306 237M214 258L322 235',
      null,'#4c291dc2',1.5)
  })

  // 纸张纹理和笔迹随左下角一起卷起。
  function leaf(c,lift) {
    c.save()
    c.transform(.82,.084,-.345,.617,664,322)
    if(lift>.01) aura(c,70,248,136,44,'#351806',lift*.85,-.15)
    const curl=x=>lift*bell(x/83)
    const edge=x=>268-39*curl(x)+1.4*Math.sin(x*.052)
    const page=new Path2D('M0 0 L390 2 L390 268')
    for(let x=390;x>=0;x-=3) page.lineTo(x,edge(x))
    page.quadraticCurveTo(6+lift*12,191,0,109)
    page.closePath()
    c.clip(page)
    if(lift<.005) c.drawImage(handwriting,0,0,390,271)
    else {
      c.drawImage(handwriting,0,0,780,260,0,0,390,130)
      for(let x=0;x<204;x+=4) {
        c.drawImage(handwriting,2*x,260,9,282,x,129.6,4.5,141-39*curl(x+2))
      }
      c.drawImage(handwriting,406,260,374,282,203,129.6,187,141)
      aura(c,20,210-22*lift,117,32,'#7e3718',.53*lift,.245)
      aura(c,26,257-34*lift,120,24,'#fff9cd',.93*lift,.236)
    }
    mark(c,page,null,'#ffefb6',3.2)
    c.restore()
  }
  const rest=layer(550,316,464,223,1.6,c=>leaf(c,0))

  // 纸背透出上一页的字迹，纤维和折痕固定在纸面上。
  const stock=layer(-8,-12,456,302,1.6,c=>{
    const rand=seedRandom(328)
    c.fillStyle=ramp(c,27,268,381,3,['#775039','#c59259','#e8bf7e','#f6d99d','#c49358'])
    c.fillRect(-8,-12,456,302)
    aura(c,207,105,219,196,'#fff0bf',.65)
    c.save()
    c.globalAlpha=.075
    c.globalCompositeOperation='multiply'
    c.scale(-1,1)
    c.drawImage(handwriting,-446,-13,458,309)
    c.restore()
    for(let i=0;i<220;i++) {
      aura(c,rand()*440,rand()*280,3+rand()*26,2+rand()*10,i%3?'#733914':'#fff7d6',rand()*.085)
    }
    for(const y of [77,134]) line(c,33,y,411,y-2,'#94533245',.8)
    flecks(c,833,8100,0,-5,440,291,'#6a361622','#fff5cb46',3)
  })

  function draft(c,pulse,lift) {
    c.save()
    c.transform(1,.106,-.26,.89,354,325)
    const curl=7+13*lift+2*Math.sin(pulse*2.7)
    const page=new Path2D('M3 1 Q57 -4 128 0 L328 2 Q398 4 439 -5 L434 271 Q341 267 256 271 L149 274')
    page.bezierCurveTo(89,275,27,274-curl,-6,269-curl*1.6)
    page.quadraticCurveTo(7,184,3,1)
    c.save()
    c.translate(-6,10)
    c.shadowColor='#10090a'
    c.shadowBlur=15
    mark(c,page,'#190e0c9c')
    c.restore()
    aura(c,64,271,108,14,'#1c100e',.82)
    c.clip(page)
    stock(c)
    aura(c,46,242-curl,113,19,'#713815',.42,.16)
    aura(c,42,265-curl,105,13,'#fff2ba',.84,.16)
    shape(c,'M350 2 Q413 10 439 -5 L439 18 Q414 10 350 2','#ffedb95c')
    mark(c,page,null,'#ffeab2ac',2)

    // 手稿随桌面移动，末行给左侧书名号留出推镜后的余量。
    function row(text,x,y,size,step,start,interval,color='#34221c') {
      Array.from(text).forEach((glyph,i)=>{
        const p=smooth01((pulse-start-i*interval)/(interval*1.28))
        if(p<=0) return
        c.save()
        c.translate(x+i*step,y+1.6*Math.sin(i*2.4+x)-i*.65)
        if(p<1) {
          c.beginPath()
          c.rotate(-.27)
          c.rect(-size,-size,2*size,size*(.24+1.52*p))
          c.clip()
          c.rotate(.27)
        }
        letter(c,glyph,0,0,size+1.8*Math.sin(i*5+x),color,.05*Math.cos(i*3+x))
        c.restore()
      })
    }
    const sentence=shotLines[0]
    row(sentence.slice(0,7),94,48,45,45,1.43,.14)
    row(sentence.slice(7,9),207,105,39,43,2.5,.16)
    row(sentence.slice(9),89,185,35,31.5,2.9,.11,'#171c26')
    const stroke=smooth01((pulse-4.19)/.43)
    if(stroke>0) {
      c.beginPath()
      c.rect(136,218,222*stroke,35)
      c.clip()
      shape(c,'M137 243 C153 235 251 229 356 231 Q243 232 146 246 Q138 247 137 243Z','#20232a')
    }
    c.restore()
  }

  const pen=layer(617,467,267,139,1.8,c=>{
    c.translate(650,568)
    c.rotate(-.286)
    aura(c,98,8,143,14,'#190b08',.95)
    shape(c,'M-6 10L19 0L183 -4Q212 -3 213 4Q211 12 183 14L36 14Z','#110b0aa6')
    const silver=ramp(c,0,-10,0,10,[[0,'#b4c9c6'],[.1,'#364453'],[.26,'#9da9a3'],
      [.31,'#ffefb9'],[.4,'#a78355'],[.5,'#3d3432'],[.73,'#0a1019'],[.96,'#5e5246'],[1,'#352321']])
    const gild=ramp(c,0,-10,0,10,['#77371e','#f8bd4e','#fff4ac','#b66a24','#3c1a0e','#986233'])
    shape(c,'M0 0Q16 -3 24 -9L49 -6V6L24 9Q16 3 0 0Z',gild,'#3d2115',.86)
    line(c,0,0,23,0,'#31140d',.89)
    oval(c,22,0,1.9,1.5,'#140e13')
    shape(c,'M17 -2Q27 -11 33 -1Q27 10 17 2',null,'#5a2f15',.63)
    shape(c,'M35 -7Q54 -5 68 -10H173Q203 -10 209 -4Q214 2 207 6Q188 11 67 10Q50 5 35 7Z',silver,'#211713')
    for(const x of [35,39,64,68,73,174,180,201]) {
      c.fillStyle=gild
      const r=x<60?7:x>190?8:10
      c.fillRect(x,-r,x===68?4:2,2*r)
    }
    shape(c,'M117 -6L191 -7Q199 -7 198 -3L119 -2Q111 0 117 -6Z',gild,'#382215',.78)
    line(c,119,-5,189,-6,'#fff6b9',1.2)
    line(c,75,-4,105,-4,'#f3feff',1.08)
    flecks(c,351,184,43,-6,156,13,'#150b1066','#fffac770')
  })

  // 书封先按展开尺寸烫印，再将皮革、书名和金线一起投到倾斜的书面。
  const title='钢铁是怎样炼成的'
  const foil=sheet(720,956,c=>{
    c.scale(2,2)
    c.lineJoin='round'
    c.lineCap='round'
    c.strokeStyle=c.fillStyle='#fff'
    c.textAlign='center'
    function rule(d,w=1) {
      shape(c,d,null,'#fff',w)
    }
    function label(text,y,size,spacing) {
      c.font='bold '+size+'px KaiTi,STKaiti,SimSun,serif'
      const glyphs=Array.from(text)
      const advance=size+spacing
      glyphs.forEach((ch,i)=>c.fillText(ch,194+(i-(glyphs.length-1)/2)*advance,y))
    }
    for(const [n,w] of [[0,2.3],[5,.8],[12,1]]) {
      c.lineWidth=w
      c.strokeRect(41+n,17+n,304-2*n,444-2*n)
    }
    for(const sx of [-1,1]) for(const sy of [-1,1]) {
      c.save()
      c.translate(sx>0?53:333,sy>0?29:449)
      c.scale(sx,sy)
      rule('M0 61 Q3 30 26 28 Q29 4 61 0 M5 39 Q13 15 33 16 Q22 16 20 10 Q15 5 11 11 Q6 17 21 21',1.45)
      shape(c,'M5 5Q27 8 24 24Q9 25 5 5 M30 25Q33 8 54 7Q44 21 30 25 M25 31Q9 33 7 54Q21 46 25 31','#fff')
      oval(c,32,32,2.6,2.6,'#fff')
      c.restore()
    }
    for(let i=0;i<24;i++){
      const x=62+i*11.4
      rule('M'+x+' 25 l3 -2 3 2 -3 2Z',.81)
      rule('M'+x+' 453 l3 -2 3 2 -3 2Z',.81)
    }
    rule('M14 16V462M19 17V460M28 16V462',.84)
    for(const y of [49,64,411,426]) rule('M1 '+y+' h25',2.3)
    // 半轮朝阳下，枕木与电报线向同一消失点汇合。
    c.save()
    c.translate(194,99)
    for(let i=0;i<=26;i++){
      const a=i*Math.PI/26
      const r=i%2?43:52
      line(c,26*Math.cos(a),-26*Math.sin(a),r*Math.cos(a),-r*Math.sin(a),'#fff',i%2?.94:1.67)
    }
    shape(c,'M-22 0 A22 22 0 0 1 22 0Z','#fff')
    rule('M-106 0 H106 M-81 4H-16 M16 4H81 M-65 8H-24 M24 8H65',1.21)
    for(const sign of [1,-1]) {
      c.save()
      c.scale(sign,1)
      shape(c,'M1 1L21 24H32Z M36 2L37 -19H39L40 2Z M55 1L56 -27H59L60 1Z','#fff')
      rule('M32 -14H44M50 -21H65M14 -8 Q32 -8 38 -14 Q48 -13 57 -21Q69 -19 76 -25')
      c.restore()
    }
    for(const f of [4,7,11,16,22]) line(c,-f*1.7,f,f*1.7,f,'#fff',f*.062+.48)
    c.restore()
    label(title.slice(0,2),212,92,8)
    label(title.slice(2),276,42,1.3)
    rule('M84 303H164L182 299L194 306L206 299L224 303H304 M150 306H172 M216 306H239',1.5)
    label('奥斯特洛夫斯基',353,26,2.2)
    c.font='17px "Times New Roman",serif'
    c.fillText('Н. ОСТРОВСКИЙ',194,381)
    rule('M130 411Q169 400 194 418Q219 400 258 411M150 418Q172 408 194 422Q216 408 238 418',1.17)
    shape(c,'M194 394L199 403L194 412L189 403Z','#fff')
  })

  // 平面投影的公共分母让上下边宽度和排字行距一同向窗边收缩。
  function project(c,texture) {
    c.save()
    c.translate(902,254)
    c.transform(.808,.123,-.238,.48,0,0)
    for(let y=0;y<478;y+=.5) {
      const k=1/(1-y*.00031)
      const next=1/(1-(y+.5)*.00031)
      c.drawImage(texture,0,y*2,720,1,0,y*k,360*k,(y+.5)*next-y*k+.78)
    }
    c.restore()
  }

  function bind(c) {
    const rand=seedRandom(290)
    aura(c,985,540,269,74,'#13090b',.96,.135)
    aura(c,1085,536,239,84,'#0a0b13',.86,-.24)
    shape(c,'M767 521L882 286L1203 312L1218 352L1146 608L795 561Q778 557 767 521Z','#10090ec7')
    shape(c,'M767 522Q765 554 783 560L1108 610Q1116 611 1117 603L1197 330L1186 325Z',
      ramp(c,773,551,1122,604,['#6a1a12','#270c11','#721f16','#511211','#160c15']),'#260e12',2.5)
    line(c,788,556,1109,605,'#b14c29',1.9)
    line(c,1113,606,1194,329,'#8e4736',1.4)
    const block='M784 522L1104 569L1189 302L1188 331L1106 599L786 551Z'
    c.save()
    c.clip(shape(c,block,ramp(c,773,551,1108,596,['#532512','#cd8c47','#f5d497','#c3965c','#704223','#cf9653'])))
    shape(c,'M1103 571L1191 298V337L1106 602Z',
      ramp(c,1181,306,1104,594,['#6e5d4d','#ae9073','#625346','#272128']))
    for(let i=0;i<285;i++) {
      const d=rand()*32
      const x=785+rand()*299
      const y=519+(x-785)*.15+d
      const len=rand()*95
      line(c,x,y,x+len,y+.149*len+rand(),i%3?'#30191171':'#fff0adab',rand()*.84)
      const offset=rand()*222
      line(c,1189-offset*.308,301+d+offset,1175-offset*.308,346+d+offset,
        i%4?'#1d131c81':'#d1b38e8f',rand()*.91)
    }
    line(c,780,526,1108,574,'#240b0dcc',9)
    line(c,1105,574,1191,304,'#190912d9',8)
    line(c,1105,577,1106,598,'#ffd996',1.4)
    c.restore()
    shape(c,'M901 254Q891 255 887 268L764 523Q759 542 775 555L797 555Q787 539 798 526L929 262Z',
      ramp(c,761,519,797,536,['#351014','#c85a33','#831e14','#461011','#220b12']),'#531416')
    shape(c,'M768 524Q780 521 797 528L1112 575L1193 299',null,'#461017',7.1)
    line(c,795,528,1113,576,'#c77b41',1.4)
    line(c,1112,575,1194,298,'#9c4731',1.3)
  }

  const book=layer(690,226,612,426,1.65,c=>{
    bind(c)
    const leather=sheet(720,956,g=>{
      const rand=seedRandom(923)
      g.scale(2,2)
      g.fillStyle=ramp(g,61,1,254,484,[[0,'#be4a2a'],[.2,'#8a251c'],[.5,'#671117'],
        [.82,'#490e18'],[1,'#270e18']])
      g.fillRect(0,0,360,478)
      aura(g,82,98,225,365,'#fb8344',.24,.33)
      aura(g,344,333,175,358,'#1a0b16',.48)
      g.fillStyle=ramp(g,0,0,42,0,[[0,'#5e2116'],[.07,'#f69359'],[.23,'#a73b23'],
        [.57,'#771115'],[.65,'#341013'],[.76,'#390f14'],[.81,'#b7472b'],[1,'#8f251500']])
      g.fillRect(0,0,42,478)
      for(let i=0;i<275;i++){
        aura(g,rand()*360,rand()*478,2+rand()*37,1+rand()*23,
          i%3?'#21101a':'#ffa24c',rand()*.13,rand()*tau)
      }
      for(let i=0;i<17300;i++) {
        const x=rand()*360
        const y=rand()*478
        const w=.5+rand()*2.5
        const h=rand()*1.3-.65
        line(g,x,y,x+w,y+h,'#29071365',.45+rand())
        line(g,x,y+.64,x+w,y+.64+h,'#ff955327',.49)
      }
      for(let i=0;i<830;i++) {
        const x=rand()*360
        const y=rand()*478
        const edge=rand()<.5?rand()*4:356+rand()*4
        const shade=i%3?'#4515119c':'#efaa62a8'
        line(g,edge,y,edge+rand(),y+rand()*4,shade,rand()*1.7)
        line(g,x,edge*478/360,x+rand()*5,edge*478/360+.5,shade,rand()*1.7)
      }
      for(const [offset,tint] of [[1.8,'#f3874a'],[-1.1,'#2a0a0a'],[.3,'#360909']]) {
        const relief=sheet(720,956,b=>{
          b.drawImage(foil,0,0)
          b.globalCompositeOperation='source-in'
          b.fillStyle=tint
          b.fillRect(0,0,720,956)
        })
        g.drawImage(relief,0,offset,360,478)
      }
      const gold=sheet(720,956,b=>{
        b.drawImage(foil,0,0)
        b.globalCompositeOperation='source-in'
        b.fillStyle=ramp(b,201,84,528,800,[[0,'#ffe99e'],[.17,'#d5913b'],[.24,'#ffe5a1'],
          [.36,'#ffdb80'],[.42,'#dea049'],[.59,'#ffe699'],[.68,'#c38435'],[.86,'#efd089'],[1,'#a96831']])
        b.fillRect(0,0,720,956)
        b.globalCompositeOperation='source-atop'
        flecks(b,809,20541,0,0,720,956,'#6e270d83','#fffec7ce',4)
      })
      g.drawImage(gold,0,0,360,478)
      line(g,10,1,357,1,'#f6ba69',1.6)
      line(g,359,1,359,475,'#cf7e4e',1.7)
      line(g,16,477,359,477,'#e3834c',1.5)
    })
    project(c,leather)
    line(c,772,519,899,257,'#ffac6b99',1.6)
    line(c,791,532,1105,578,'#13070ba1',1.4)
  })
  const shine=sheet(756,544,c=>{
    c.scale(1.6,1.6)
    c.translate(-744,-244)
    project(c,foil)
  })
  const glint=sheet(shine.width,shine.height,()=>{})
  function sweep(c,phase) {
    if(phase<=0 || phase>=1) return
    const b=glint.getContext('2d')
    b.save()
    b.clearRect(0,0,glint.width,glint.height)
    b.drawImage(shine,0,0)
    b.globalCompositeOperation='source-in'
    const x=-106+680*phase
    b.scale(1.6,1.6)
    b.fillStyle=ramp(b,x-90,140,x+90,200,[[0,'#ffae4600'],[.25,'#ffd27662'],
      [.48,'#fffadf'],[.56,'#fff7b0'],[.77,'#ffcb6554'],[1,'#ffb33800']])
    b.fillRect(0,0,476,342)
    b.restore()
    c.save()
    c.globalCompositeOperation='screen'
    c.drawImage(glint,744,244,472.5,340)
    aura(c,x+744,407,54,185,'#ffb348',.22*bell((phase-.5)/.26),.32)
    const spark=bell((phase-.51)/.072)
    aura(c,987,401,31,31,'#ffcd5e',spark*.45)
    aura(c,987,401,49,1.2,'#ffe496',spark*.73,.15)
    c.restore()
  }

  // 小段冷钢，保留淬火后蓝灰的氧化层和磨亮的斜截面。
  const steel=layer(852,524,391,161,1.65,c=>{
    const rand=seedRandom(199)
    c.translate(1017,625)
    c.rotate(-.214)
    aura(c,30,12,149,24,'#0f090b',.94,.086)
    aura(c,4,12,116,11,'#090710',.95)
    shape(c,'M-77 4L82 -5L111 11L-62 19Z','#0d0a10bc')
    c.save()
    c.clip(shape(c,'M-82 -20L80 -21L99 -6L-64 -4Z',
      ramp(c,-75,-18,80,-3,[[0,'#728797'],[.23,'#ecf8f5'],[.28,'#acceea'],[.52,'#6f8595'],
        [.69,'#46657b'],[.91,'#c3d7e0'],[1,'#658093']])))
    flecks(c,571,710,-90,-22,191,19,'#13284370','#cbf3ff78',5)
    for(let i=0;i<145;i++) {
      const x=rand()*171-81
      const y=rand()*17-20
      line(c,x,y,x+rand()*43,y-.4,i%3?'#f0ffff6e':'#2c475291',rand()*.57)
    }
    c.restore()
    c.save()
    c.clip(shape(c,'M-64 -4L99 -6L98 9L-65 13Z',
      ramp(c,0,-6,0,13,['#9bb8c8','#384653','#18283b','#334461','#10101b'])))
    flecks(c,411,674,-65,-5,170,19,'#080e1999','#9eb4bd63',3)
    aura(c,4,4,84,7,'#5ea3c7',.31)
    c.restore()
    shape(c,'M-82 -20L-64 -4L-65 13L-84 -3Z',
      ramp(c,-80,-3,-66,-6,['#4e4b48','#f5ccb9','#9aaeb6','#445872']),'#8c9697',.84)
    line(c,-82,-20,80,-21,'#c8dfec',1.4)
    line(c,-64,-4,99,-6,'#c5e1f1',1.26)
    line(c,-64,-4,-65,12,'#e9f7ff',1.3)
    line(c,-64,-4,-81,-20,'#fff6df',1.44)
    line(c,80,-21,99,-6,'#b0d9f0',1.22)
    aura(c,-42,-4,41,4,'#b7e2fc',.73)
  })

  function snow(c,t,near) {
    const rand=seedRandom(near?73:90)
    for(let i=0;i<(near?39:156);i++) {
      const size=rand()**3
      const speed=near?118+size*125:17+size*32
      const x=465+rand()*988-32*Math.sin(i+t*.93)-speed*.25*t
      const y=(rand()*870+t*speed)%870-533
      const alpha=(.29+rand()*.65)*smooth01((x-500)/177)
      if(near) aura(c,x,y,3+size*13,3+size*18,'#d4edff',alpha*.76,.26)
      else oval(c,x,y,.7+size*1.58,1+size*2.45,'rgba(222,241,253,'+alpha+')',.31)
    }
  }

  function light(c,power) {
    if(power<=.001) return
    c.save()
    c.globalCompositeOperation='screen'
    c.globalAlpha*=power
    aura(c,746,122,266,148,'#fca438',.36)
    aura(c,745,125,139,31,'#ffb529',.72)
    aura(c,746,128,121,12,'#fff7cb',1)
    aura(c,738,102,124,38,'#7ee84c',.36)
    aura(c,742,293,266,310,'#ffab3b',.21)
    c.fillStyle=ramp(c,0,129,0,443,['#ffcc59a1','#ffcc5529','#f6a34200'])
    shape(c,'M615 130 Q735 155 877 130 L1077 443 H428Z',c.fillStyle)
    aura(c,741,144,185,60,'#ffaf37',.45)
    aura(c,713,361,209,124,'#ffb441',.31,-.38)
    aura(c,706,340,47,13,'#ffe892',.28,-.16)
    c.restore()
  }

  // 近窗的下框先落出画外，视线越过灯罩移向笔尖，最后停在封面。
  return function(c,t) {
    const pulse=t/beat
    const glide=smooth01((pulse+.25)/3.24)
    const pan=smooth01((pulse-2.59)/3.16)
    const push=smooth01((pulse-3.42)/3.64)
    const zoom=.938+.138*glide+.346*push
    const focusX=765-77*glide+281*pan
    const focusY=21+369*glide+25*pan+14*push
    const lit=smooth01((pulse-.91)/.19)
    const power=lit*(.95+.22*bell((pulse-1.13)/.17)+.024*Math.sin(t*3))
    const lift=bell((pulse-3)/.255)+.15*bell((pulse-3.56)/.18)

    c.save()
    c.lineCap='round'
    c.lineJoin='round'
    c.save()
    c.translate(865,360)
    c.scale(zoom,zoom)
    c.translate(-focusX,-focusY)
    c.save()
    c.translate((focusX-745)*.26,(focusY-300)*.19)
    winter(c)
    snow(c,t,false)
    c.restore()
    sash(c)
    walnut(c)
    lamp(c)
    papers(c)
    if(lift>.005) leaf(c,lift)
    else rest(c)
    draft(c,pulse,lift)
    ink(c)
    pen(c)
    book(c)
    steel(c)
    if(lit<1) {
      c.save()
      c.globalAlpha*=1-lit
      c.fillStyle='#04142b99'
      c.fillRect(-300,-550,2080,1550)
      aura(c,974,279,528,320,'#6e98b6',.18)
      c.restore()
    }
    light(c,power)
    sweep(c,(pulse-4.19)/1.62)
    const glimmer=bell((pulse-5.77)/.32)
    aura(c,962,633,47,9,'#9adcff',glimmer*.53,-.21)
    aura(c,962,633,8,7,'#d4f6ff',glimmer*.9)
    c.restore()

    if(glide<.88) {
      c.save()
      c.globalAlpha*=1-smooth01(glide/.88)
      c.translate(-259*glide,318+223*glide)
      snow(c,t,true)
      const side=512-440*glide
      c.fillStyle=ramp(c,side-85,0,side+24,0,['#02081300','#020815d9','#1a202ab2','#5f839478','#09203300'])
      c.fillRect(side-85,-620,110,1140)
      c.fillStyle=ramp(c,0,300,0,401,['#a3c4dc00','#a5c4ce9f','#233142e7','#030a18'])
      c.fillRect(-200,300,1820,290)
      aura(c,821,314,542,19,'#cde4ec',.48)
      c.restore()
    }
    c.fillStyle=ramp(c,0,0,286,0,['#030b1787','#05101e21','#05101e00'])
    c.fillRect(0,0,286,720)
    c.globalAlpha*=1-.96*lit
    const shade=ramp(c,0,0,757,0,[[0,'#030b17e8'],[.51,'#05101ee0'],[.73,'#040e1bba'],[.91,'#0a111b2b'],[1,'#09121e00']])
    c.fillStyle=shade
    c.fillRect(0,0,757,720)
    aura(c,413,302,307,320,'#041020',.56)
    c.restore()
  }
})()

function drawShot(ctx,t) {
  manuscriptStill(ctx,t)
}
