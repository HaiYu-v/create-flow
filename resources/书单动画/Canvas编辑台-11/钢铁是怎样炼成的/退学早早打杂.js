function drawShot(ctx,t) {
  const {sin,cos,PI}=Math
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pulse=(at,w)=>Math.exp(-(((t-at)/w)**2))
  const cache=sheet.stationKitchen ||= {}
  let c=ctx
  function layer(key,x,y,w,h,paint,res=1) {
    cache[key] ||= sheet(Math.ceil(w*res),Math.ceil(h*res),pen=>{
      const previous=c
      c=pen
      c.scale(res,res)
      c.translate(-x,-y)
      c.lineCap=c.lineJoin='round'
      paint()
      c=previous
    })
    c.drawImage(cache[key],x,y,w,h)
  }
  function at(x,y,angle,paint,s=1) {
    c.save()
    c.translate(x,y)
    c.rotate(angle)
    c.scale(s,s)
    paint()
    c.restore()
  }
  function grad(x,y,u,v,...colors) {
    const g=c.createLinearGradient(x,y,u,v)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    return g
  }
  const across=(x,u,...colors)=>grad(x,0,u,0,...colors)
  const down=(y,v,...colors)=>grad(0,y,0,v,...colors)
  function path(d,fill,edge,w=1) {
    const p=new Path2D(d)
    if(fill){c.fillStyle=fill;c.fill(p)}
    if(edge){c.strokeStyle=edge;c.lineWidth=w;c.stroke(p)}
    return p
  }
  const ink=(d,color,w)=>path(d,null,color,w)
  function line(x,y,u,v,color,w=1) {
    c.beginPath()
    c.moveTo(x,y)
    c.lineTo(u,v)
    c.strokeStyle=color
    c.lineWidth=w
    c.stroke()
  }
  function box(x,y,w,h,color) {
    c.fillStyle=color
    c.fillRect(x,y,w,h)
  }
  function oval(x,y,w,h,color,a=0) {
    c.fillStyle=color
    c.beginPath()
    c.ellipse(x,y,w,h,a,0,2*PI)
    c.fill()
  }
  function scuff(shape,x,y,w,h,n,seed,dx=3,dy=1) {
    const rand=seedRandom(seed)
    c.save()
    c.clip(shape)
    for(let i=0;i<n;i++) {
      const u=x+w*rand(),v=y+h*rand(),len=rand()**3
      line(u,v,u+len*dx+rand(),v+len*dy+rand(),i%3?'#100e1660':'#ffdc973d',.3+rand()*1.2)
    }
    c.restore()
  }
  const dark='#0c1119',rim='#ffd690'
  const push=ease(0,1.49),travel=ease(1.22,3.32)
  const bend=ease(.69,1.46),lift=ease(1.5,2.17)
  const set=ease(3.14,3.8),release=ease(3.88,4.37),rise=ease(4.12,4.83)
  const glow=.87+.06*sin(19*t)+.07*cos(31*t)
  const lean=45*bend-52*lift+38*set-60*rise
  const walk=sin((t-2.09)*PI/.38)*sin(PI*travel)
  const bx=343+397*travel+32*set-22*rise
  const by=324+lean+9*walk+2*sin(t*4)
  const pan=-628+484*push+144*travel
  const tilt=12*bend-26*lift+66*set-50*rise
  const zoom=1+.055*push-.055*travel+.044*rise
  const brass=(a,b)=>across(a,b,'#34201b','#9e5826','#ffdf84','#a5632d','#512c1d','#2a1d20','#b36a2c','#ffbb51','#6a321b')
  const iron=(a,b)=>across(a,b,'#141924','#445058','#1b2431','#101620','#462e21','#986038')
  function nail(x,y,r=4) {
    oval(x,y+2,r+1,r+1,'#090c13')
    oval(x,y,r,r,down(y-r,y+r,'#d49958','#554337','#161823'))
    line(x-r*.57,y,x+r*.47,y-1,dark)
  }
  function plank(x,y,w,h,seed) {
    const rand=seedRandom(seed)
    box(x,y,w,h,down(y,y+h,'#996442','#62402b','#32201c','#493125','#120f14'))
    for(let i=0;i<h*2;i++) {
      const v=y+rand()*h,u=x+rand()*w
      line(u,v,Math.min(x+w,u+rand()*310),v+rand()*2-1,i%3?'#100e1875':'#f8bb6e4a',rand()*1.9)
    }
    line(x,y,x+w,y,'#d39057a6',1.6)
  }
  function street() {
    const r=seedRandom(87)
    box(-820,-120,560,1000,down(-60,710,'#526777','#d2d1bf','#8999a0','#414752'))
    aura(c,-525,249,250,345,'#fff5d2',.55)
    for(let i=0;i<6;i++) {
      const x=-835+106*i,y=322-r()*74
      path(`M${x} ${y}l55 -49 52 49v160h-107Z`,'#565e62')
      box(x+18,y-61,12,49,'#495562')
      for(let j=0;j<15;j++) line(x,y+9*j,x+107,y+9*j,'#1a273750',3)
      for(let j=0;j<3;j++) {
        box(x+11+j*32,y+35,17,36,'#293440')
        box(x+14+j*32,y+39,11,28,j===1?'#edbc72':'#869092')
      }
    }
    for(const x of [-633,-405]){
      line(x,95,x+6,470,'#273644',7)
      line(x-27,119,x+26,119,'#283845',5)
      ink(`M${x-245} 105q165 88 245 10`,'#313843',1.8)
    }
    box(-820,398,502,478,down(398,766,'#77797a','#374859','#121d2a'))
    for(let i=0;i<1200;i++) {
      const x=-804+r()*440,y=418+355*r()
      line(x,y,x+r()**2*116,y+1,i%3?'#f7ebe32e':'#1014237a',r()*3)
    }
    box(-820,-50,530,728,down(145,646,'#bcd4dd22','#abc9d465','#92aabb05'))
  }
  function priest() {
    // 雨中的高筒僧帽、鬓须和湿透的长袍。
    oval(0,411,124,18,'#08121c88')
    path('M-36 -25L-41 -93Q-8 -103 38 -94L35 -26Z',across(-41,39,'#172132','#0c121c','#3a3e40','#828783'))
    ink('M-41 -93Q-2 -100 38 -94L35 -25','#d9d4ba',2)
    path('M-32 -28L30 -32Q44 -24 39 -13L48 2 41 5 40 19 21 36 -27 34Z',across(-10,48,'#362c2c','#775747','#e4b886'))
    path('M-35 -29Q-5 -21 24 -33L24 -8Q26 9 42 9L34 51 13 66 -35 34Z','#272730')
    ink('M26 -16L39 -19M36 -12L39 -12','#251d20',3)
    path('M-38 9L9 4 32 23Q84 40 80 70L93 192 71 217Q75 316 107 400Q22 422 -108 395L-75 221 -97 192 -72 62Q-69 37 -39 27Z',across(-100,100,'#3a434c','#181e29','#090f18','#242632','#121823','#676564'))
    ink('M-39 22Q-18 35 32 23Q77 35 79 64L92 184M70 220L102 393','#d6bc93',2)
    ink('M-58 66L-70 199M54 69L67 213M-42 197L-67 383M31 182L60 397M11 236L18 390','#070d15a6',10)
    ink('M-62 62L-85 178M58 71L74 183M-36 218L-59 373M35 207L66 391','#84909b48',3)
    ink('M-46 37Q1 104 47 40','#c09155',1.6)
    ink('M1 71V105M-9 81H11M-5 93L7 98','#dbad64',3.6)
  }
  function lamp() {
    line(0,-220,0,-68,'#17191b',4)
    ink('M-39 4Q-39 -69 0 -78Q36 -72 40 5','#181519',4)
    path('M-13 -65L13 -65Q8 -37 23 -15Q31 4 17 20H-17Q-29 6 -22 -16Q-10 -33 -13 -65Z',across(-24,24,'#d3803999','#fff189ef','#ffdf7dab','#f9923d88'),'#ffe8b4',1.3)
    path('M-34 -48L-17 -66V-81H16V-65L35 -47Z M-29 16H29L22 25Q48 48 23 53H-24Q-46 45 -22 25Z',brass(-34,35),dark,2)
    ink('M-30 16H30M-34 -48H35','#ffd982',3)
    path('M0 13Q-17 9 4 -27Q1 -15 8 -3Q12 9 0 13','#ffffed')
  }
  function worker() {
    path('M-86 217L-79 92Q-68 46 -24 37L11 48 41 93 86 145 56 211Z',across(-86,66,'#111c28','#3f4851','#1e2631','#101722'),dark,3)
    path('M-35 -21Q18 -48 37 -7L41 12 53 24 45 29Q43 49 26 56L-20 38Z',grad(39,-12,-14,38,'#ffcc86','#aa6142','#442c27'))
    path('M-44 -14L25 -12Q13 -3 10 17Q28 35 45 31L38 55 22 64 -20 40Z','#392924')
    ink('M25 8L39 11M28 14L36 15','#3b201b',3)
    path('M-49 1Q-61 -36 -23 -50Q13 -57 48 -24L41 -14 64 -5Q67 3 23 -3L-28 6Z',grad(-29,-52,-15,0,'#7b7366','#383e46','#101623'),dark,2)
    ink('M-38 -4Q-9 -18 43 -15L62 -6M-29 -45Q-8 -41 12 -17','#bb9864',1.7)
    path('M-64 56L-36 20 16 52 25 96 -22 64 -16 82Z','#343c43','#8e765a',1.8)
    path('M-67 78Q-31 49 -16 103L-2 137 52 91 86 113Q42 190 -4 191Q-57 172 -67 78Z',grad(-55,83,9,182,'#6e6a5d','#33404a','#111622'),dark,2)
    ink('M-50 79Q-24 76 -15 114L-2 142 51 92M-10 153L14 142M-20 124L-9 136','#b38a56',2)
  }
  function cup() {
    path('M49 110L40 73Q30 62 54 48L79 57 84 97 68 112Z',across(40,84,'#78412c','#f7bc79','#8c4329'))
    ink('M45 70L69 66M47 77L69 74M51 84L65 81','#682e21',2)
    ink('M91 49C124 32 110 84 94 76','#ceaa79',6)
    path('M47 38Q60 34 101 40L94 82H59Z',across(47,101,'#766556','#dfc694','#ffe5b0','#ad6a3d'),dark)
    oval(74,39,27,4,'#633420')
    ink('M47 39Q72 46 101 40','#ffdfa2',2)
  }
  function kitchen() {
    const r=seedRandom(249)
    box(-381,-170,1900,1080,across(-350,1410,'#172331','#48342a','#172331','#3f3931','#161620'))
    for(let j=0;j<15;j++) for(let i=0;i<15;i++) {
      const x=-395+133*i-62*(j%2),y=-112+49*j
      box(x,y,129,45,i%3?'#994a2724':'#a3714d26')
      line(x,y+45,x+128,y+45,'#100f16a6',2)
    }
    // 熏黑的高窗，光束穿过小方格。
    box(491,-133,504,615,'#16161c')
    for(let j=0;j<3;j++) for(let i=0;i<4;i++){
      const x=505+i*121,y=-91+j*178
      box(x,y,108,163,grad(x,y,x+80,y+151,'#384354','#7b8785','#ccb790'))
      line(x,y+164,x+108,y+164,'#ab7d49',3)
      for(let k=0;k<110;k++) {
        const u=x+r()*108,v=y+r()*144
        line(u,v,u-2,v+r()*16,'#d6d2c040',.8)
      }
    }
    for(let i=0;i<76;i++) {
      const x=544+r()*410
      path(`M${x} -22l${r()*44} 0 -352 674 -85 0Z`,down(0,581,'#ffe7ba0b','#ffedc400'))
    }
    aura(c,722,242,372,371,'#ffdd9e',.31)
    aura(c,-149,216,286,382,'#fc842c',.48)
    at(-127,170,0,lamp,.9)
    plank(-381,480,839,66,1)
    box(-370,546,847,300,'#0e151f')
    box(1063,-125,131,639,iron(1063,1194))
    for(const y of [50,320,378]) {
      box(1054,y,151,26,iron(1054,1204))
      line(1056,y,1202,y,'#ce8c50',2)
      nail(1169,y+11)
    }
    for(const [x,y,s] of [[492,203,.8],[1003,170,.86],[1278,225,1.24]]) at(x,y,0,()=>{
      ink('M0 -260V-50','#14151b',12)
      oval(0,0,54,63,brass(-54,54))
      oval(1,1,49,57,grad(-37,-54,48,58,'#161622','#43342c','#93542d','#29222a'))
      ink('M-36 37Q0 81 38 36','#e9a25f',1.6)
    },s)
    at(1197,134,0,lamp,1.12)
    // 链条悬挂的石板菜单，下沿粉槽积着碎粉笔。
    for(const x of [79,429]) {
      for(let i=-5;i<=0;i++) ink(`M${x} ${63+i*15}q-8 -10 0 -19q8 6 0 19`,'#ad855357',3)
    }
    at(26,74,-.047,()=>{
      box(-7,6,460,380,'#0e1017ab')
      plank(0,0,457,23,11)
      plank(-4,347,466,28,12)
      for(const x of [0,434]) at(x+23,17,PI/2,()=>plank(0,0,331,23,x+684))
      box(21,19,415,329,grad(21,24,394,311,'#101923','#26323a','#101d27','#10202b'))
      box(21,20,415,328,down(20,348,'#07080ec9','#121b2400','#060b1399'))
      for(let i=0;i<470;i++) {
        const x=22+r()*278,y=44+r()*294
        line(x,y,x+130*r(),y-18*r(),'#fff2cd08',r()*5)
      }
      for(const x of [12,445]) for(const y of [12,359]) nail(x,y,5)
      line(229,346,278,346,'#cbbfa9',6)
      line(286,346,302,344,'#dfad60',5)
      ink('M38 52V35H70M391 35H418V52M38 303V332H62M394 332H418V300','#ddbc7859',1.5)
    })
    for(let i=0;i<27000;i++) {
      const x=r()*1730-350,y=r()*716
      line(x,y,x+2*r(),y+3*r(),i%3?'#120c162c':'#ffdc9919',r()*2)
    }
  }
  function lettering() {
    const chars=Array.from(shotLines.join(''))
    at(26,74,-.047,()=>{
      let index=0
      function row(y,x,sizes,start,step) {
        for(const size of sizes) {
          const glyph=chars[index++]
          const a=ease(start,start+.21)
          const u=x+size*.5,v=y+sin(index*2)*2
          const gold=size>58
          if(a>0) {
            c.save()
            c.beginPath()
            c.rect(x-7,v-size*.65,(size+14)*a,size*1.3)
            c.clip()
            letter(c,glyph,u+1,v+1,size,'#090e17',.03*cos(index),.84)
            letter(c,glyph,u,v,size,gold?'#ffcc70':'#fff1d6',.03*cos(index),a)
            letter(c,glyph,u+.86,v,size,gold?'#ffe49c':'#fff4da',.03*cos(index),a*.58)
            c.restore()
          }
          x+=size+2
          start+=step
        }
      }
      row(87,64,[46,56,55,69,69],.95,.14)
      row(168,54,[48,49,48,54,55,38],1.72,.13)
      row(267,60,[63,63,84,84,31],2.66,.16)
      c.save()
      c.beginPath()
      c.rect(46,190,364*ease(3.04,3.62),148)
      c.clip()
      ink('M72 216Q201 207 389 213M201 319Q296 300 370 315Q287 310 257 319','#efb658',2.3)
      ink('M370 242l15 -18M379 256l23 -9','#ffdf99',2.6)
      c.restore()
    })
  }
  function steam(x,y,scale,opacity,phase) {
    at(x,y,0,()=>{
      c.globalAlpha*=opacity
      for(let i=0;i<12;i++) {
        const a=(i/12+t*.53+phase)%1
        const u=a*(46*sin(6*a+t*2+phase)+31)
        const v=-238*a
        aura(c,u,v,13+a*68,39+a*60,'#fff5dc',.32*(1-a),-.34*cos(a*7+t))
      }
      for(let i=0;i<4;i++) {
        const d=31*sin(t*3+phase+i*.44)
        ink(`M0 0C${-d} -43 ${d*1.9} -55 ${d} -98S${-d} -157 26 -204`,down(0,-200,'#fff9d522','#f3f8ff00'),3+i*2)
      }
    },scale)
  }
  function logs() {
    const r=seedRandom(623)
    for(const [x,y,len,a,rad] of [[-154,-20,231,.03,24],[-122,8,237,-.08,24],[-140,-52,232,.14,23],[-98,-69,191,.02,17],[-161,-8,227,-.19,22],[-114,23,200,-.14,16]]) {
      at(x,y,a,()=>{
        const shape=path(`M0 ${-rad}L${len-18} ${-rad-2}l18 4 3 ${rad*2-4}L0 ${rad}Z`,down(-rad,rad,'#e1ab61','#9e6033','#66391f','#392021','#170f17'),dark,1.5)
        scuff(shape,0,-rad,len,rad*2,490,len,41,0)
        for(let i=0;i<9;i++) {
          const u=r()*len*.74,v=r()*rad*2-rad
          line(u,v,u+r()*36,v+r()*3,i%2?'#160f18ac':'#e9b4789c',r()*2)
        }
        oval(0,0,rad*.61,rad,across(-rad,rad,'#613d2b','#d49656','#f1cb83'))
        for(let j=1;j<=4;j++){
          c.beginPath()
          c.ellipse(0,0,rad*.14*j,rad*.23*j,.02,0,PI*2)
          c.strokeStyle='#64341d9c'
          c.lineWidth=1
          c.stroke()
        }
        ink('M-4 -16L-1 -6 -3 -4 1 1M5 13L1 5','#46281a',1.8)
      })
    }
  }
  function samovar() {
    for(const sign of [-1,1]) {
      c.save()
      c.scale(sign,1)
      ink('M94 137C178 142 178 76 143 81L92 99','#2b1b16',15)
      ink('M94 133C175 140 178 75 143 81L92 99','#cd873b',6)
      ink('M115 89L151 78','#25191a',17)
      ink('M118 85L149 75','#875533',4)
      c.restore()
    }
    path('M-36 0H36V42L79 55 86 68Q137 89 111 185Q101 229 52 246L43 270 92 293V320H-92V293L-43 270 -52 246Q-105 229 -114 180Q-137 88 -86 68L-79 55 -36 42Z',brass(-121,121),dark,3)
    oval(0,2,38,9,'#1f1820')
    for(const [y,w] of [[10,39],[43,53],[62,90],[74,103],[232,70],[251,56],[275,63],[303,96]]) {
      oval(0,y,w,14,'#301913')
      oval(0,y-4,w,14,brass(-w,w))
      ink(`M${-w} ${y-4}q${w} 27 ${2*w} 0`,'#ffdf83',2)
    }
    for(let i=-3;i<=3;i++) oval(i*10,28,2.6,7,'#311811')
    for(const x of [-62,62]) {
      oval(x,43,10,13,'#1c1b20')
      oval(x-4,36,4,2,'#d8b575')
    }
    aura(c,-57,118,54,108,'#fff6be',.64,.09)
    aura(c,2,179,119,64,'#301511',.65)
    ink('M-89 83Q-115 112 -96 177M94 88Q123 104 106 161','#fff1b4',3)
    for(let i=0;i<6;i++){
      line(-80+i*8,103,-82+i*8,145-i*3,'#fff9d78a',3)
    }
    oval(54,178,26,31,brass(29,76))
    ink('M53 178L142 190V208','#522814',21)
    ink('M53 173L146 185V204','#e5a34b',10)
    ink('M57 168L150 180M108 181V148M89 145H130',rim,4)
    oval(108,145,9,8,'#a35d2a')
    for(const x of [84,131]) oval(x,145,9,6,'#30201d')
  }
  function kettle() {
    // 壶把的最高点就是握点，落稳后手指沿弧线松开。
    ink('M-69 112C-73 -44 73 -42 69 112','#120f15',14)
    ink('M-69 109C-73 -47 73 -45 69 109','#bc7742',3.5)
    ink('M-26 1Q0 -9 26 1','#36241e',18)
    ink('M-26 -5Q0 -13 26 -5','#c88c56',2)
    path('M51 130Q86 127 100 84L122 80Q106 153 59 164Z',grad(86,103,113,132,'#fff4b2','#c46b36','#522419','#e2a352'),dark,2)
    oval(111,82,13,4,'#342020',-.19)
    const copper=across(-84,84,'#51241e','#bc6432','#fbbc69','#cd6c32','#773323','#401f1d','#7c3821','#ec8b39','#74321e')
    const body=path('M-49 84Q-97 111 -73 177C-57 198 57 198 73 177Q97 111 49 84Z',copper,'#311c1b',2)
    scuff(body,-84,91,170,111,1600,682,10,.7)
    aura(c,-24,116,61,29,'#ffcf70',.57)
    aura(c,0,158,86,37,'#250f16',.72)
    ink('M-75 165C-48 186 54 183 75 165M-56 96Q-40 111 40 101','#ffb451',2)
    ink('M-70 177C-38 196 51 194 70 177','#481f1a',7)
    oval(0,86,61,16,copper)
    path('M-62 86Q-44 46 0 61Q39 52 62 86Q-2 106 -62 86',copper,'#572819',2)
    oval(0,57,14,10,iron(-14,14))
    ink('M-57 84Q-18 96 40 89M-60 114L-61 134M-48 113L-49 127','#ffe8a0',3)
    nail(-68,110,7)
    nail(68,110,7)
  }
  function hearth() {
    plank(-120,562,1500,82,456)
    plank(-120,646,1500,95,457)
    plank(-120,742,1500,113,458)
    path('M810 567L956 436H1460V854H806Z',down(450,686,'#5c5550','#26252b','#0b1421'),dark,5)
    for(const [x,y,w,h] of [[1216,488,95,34],[1004,527,136,49]]) {
      oval(x,y,w,h,'#0c101a')
      oval(x,y,w-4,h-4,'#8a4328')
      oval(x,y,w-8,h-7,iron(x-w,x+w))
      for(let i=1;i<=3;i++){
        c.beginPath()
        c.ellipse(x,y,w*i/4,h*i/4,0,0,PI*2)
        c.lineWidth=3
        c.strokeStyle='#120e15'
        c.stroke()
      }
    }
    box(802,570,583,290,iron(852,1354))
    box(792,569,578,18,down(569,587,'#de7c3d','#573324','#191821'))
    for(const x of [821,866,1197,1241]) for(const y of [609,739]) nail(x,y,8)
    box(903,600,266,141,'#100f14')
    box(912,607,247,130,down(607,733,'#481616','#fa5520','#ffbd43','#7c1109'))
    const rand=seedRandom(783)
    for(let i=0;i<140;i++) {
      oval(916+rand()*242,679+53*rand(),3+rand()*23,3+rand()*13,i%3?'#591b15':'#ef5617',rand())
    }
    // 右后炉圈上的烟熏铁水壶。
    at(1236,340,-.025,()=>{
      ink('M-47 68Q-10 -62 53 57','#11141a',9)
      path('M-46 70Q-98 89 -60 150Q-16 170 56 150Q87 87 48 72L36 55H-34Z',iron(-68,68),'#18161c',3)
      oval(0,57,48,10,iron(-48,48))
      oval(0,46,12,9,dark)
      ink('M-41 66Q-3 77 30 68M-64 96L-64 126','#da9552',2)
    })
  }
  function fire() {
    for(let i=0;i<12;i++){
      const x=928+i*19,y=684+6*sin(i*3+t*16)
      const h=32+29*(.5+.5*sin(i*13+9*t))
      path(`M${x-14} ${y}q-8 -16 9 -31l${10*sin(i+t*12)} ${31-h}Q${x+32} ${y} ${x} ${y+5}`,down(y-h,y,'#ff5508','#ffd349','#fff5a0'))
    }
    for(let i=0;i<9;i++) box(918+i*28,606,10,139,iron(918+i*28,928+i*28))
    box(908,661,255,8,'#401b18')
    aura(c,1034,678,324,161,'#fb4c0e',glow*.51)
    aura(c,1044,567,245,65,'#ff6419',glow*.32)
  }
  function dishes() {
    for(const [x,y,w,count] of [[501,665,107,4],[338,627,113,7],[603,736,118,2]]) {
      oval(x+9,y+3,w,26,'#090e16b8')
      for(let i=0;i<count;i++) {
        const v=y-i*14,u=x+sin(i*2)*5
        at(u,v,-.038*cos(i*3),()=>{
          path('M-112 -22Q-103 19 0 16Q94 18 112 -22Z',across(-108,108,'#392b25','#a9835e','#786756','#383638','#141e29','#986039'),'#17161b',2)
          oval(0,-22,112,26,'#d6b689')
          oval(0,-22,107,23,down(-45,1,'#332a28','#846a50','#e3bd86'))
          oval(0,-20,79,14,'#645445')
          ink('M-105 -14Q-33 17 88 -5','#ffd69f',2)
          ink('M-97 -8Q-15 20 94 0','#3a4b54',3)
        },w/112)
      }
    }
  }
  function shirt() {
    const linen=path('M-109 437L-102 302 -114 273 -101 241 -113 222 -89 172 -117 53Q-132 -4 -88 -19L-35 -38 50 -41Q102 -30 115 15L93 179 107 219 94 247 120 441Z',grad(-118,26,108,91,'#454451','#777061','#514f49','#988365','#d9b280','#755542'),dark,2)
    scuff(linen,-118,-34,238,383,8900,932,-4,10)
    path('M-82 15L-37 101 -32 74 -3 124 -17 167 -62 94M-97 206L-52 154 -80 201 -32 189 -102 226M87 74L78 133 106 104 88 181 32 192Z','#2323319e')
    ink('M-105 216L-50 189M-93 232L-26 210M80 142L106 91M77 11L98 55','#f2c47f80',3)
    path('M-27 -110L53 -101 55 -40 69 -21 25 28 -42 -26 -19 -46Z',grad(-12,-90,8,6,'#27171b','#52302a','#a45837','#f4b070'))
    path('M-29 -51L22 10 2 43 -63 -21ZM52 -54L35 7 67 29 78 -28Z',grad(-30,-47,-43,30,'#8f7558','#f6db9f','#9f8969','#4a4141'),'#442c23',2)
    ink('M-55 -18L0 36 15 11M58 -46L44 3 67 21','#ffdda5',2)
    for(const x of [-54,75]) ink(`M${x} -25l${x<0?12:6} 107`,'#27222a',16)
    const apron=path('M-52 48L87 41Q89 170 105 226L129 416 -127 426 -94 222Q-48 189 -52 48Z',across(-114,122,'#141926','#3c4044','#5f5b4f','#343640','#161d29','#665443'),'#171a23',2)
    scuff(apron,-117,47,245,385,9000,84,1,10)
    for(const [x,y] of [[44,81],[-35,243],[78,272],[8,98],[-8,301]]) aura(c,x,y,32,57,'#0c1018',.72,.49)
    ink('M-50 52L84 47M-91 220L94 206','#ba905a',2)
    path('M-97 257L-18 246 -12 328 -109 336Z','#726455','#302821',2)
    c.setLineDash([4,5])
    ink('M-92 263L-23 251 -17 323 -103 330Z','#e5bf83',2)
    c.setLineDash([])
    ink('M38 223L71 365M11 217L-3 311M-68 256L-57 297','#10172475',6)
  }
  function sleeve() {
    const cloth=path('M-38 1Q-33 -41 2 -39Q46 -31 43 20L39 58 44 78 36 94 40 114 34 138 -33 140 -39 118 -32 100 -44 93 -37 74Z',across(-43,43,'#ffdfa1','#b69a73','#88745f','#584e49','#363844','#181d2b'),'#2b2121',2)
    scuff(cloth,-43,-40,92,180,3600,401,-1,7)
    path('M-34 18L-13 -16Q-13 18 26 59L-20 22 14 74 -32 36M-38 70L34 98 -21 94 30 118 -29 102Z','#372e3382')
    ink('M-35 18Q-40 -21 -7 -35M-35 56Q-23 78 18 89M-35 83L-17 89M-35 98L11 113','#ffe0ad9c',2.4)
    path('M-39 108L39 118 41 141 -39 137 -44 122Z',across(-41,41,'#fed99b','#9e8d70','#554d48','#333441'),'#372c29',2)
    ink('M-40 111L38 120M-38 131L37 137','#f9d38b',2)
    c.setLineDash([3,3])
    ink('M-36 127L36 133','#47332c',1.4)
    c.setLineDash([])
  }
  function arm(sx,sy,ex,ey,hx,hy) {
    at(ex,ey,Math.atan2(hy-ey,hx-ex),()=>{
      c.scale(Math.hypot(hy-ey,hx-ex)/150,1)
      path('M-18 -24Q18 -38 67 -25L149 -17 157 15Q96 18 65 26Q-20 44 -26 18Z',down(-31,33,'#ffd48b','#ca8051','#985234','#753321','#371e20'),'#372225',1.7)
      ink('M15 -25Q47 -30 123 -16M73 -15L135 -11','#ffcd899e',2.7)
      ink('M32 13Q70 20 121 6M-9 3L12 -6','#702f24ab',2.4)
      for(let j=0;j<16;j++) line(32+j*6,7+6*sin(j),37+j*6,4+6*sin(j),'#4a2d2059',.81)
    })
    at(sx,sy,Math.atan2(sx-ex,ey-sy),()=>{
      c.scale(1,Math.hypot(sx-ex,sy-ey)/152)
      layer('sleeve',-53,-46,106,196,sleeve,1.5)
    })
  }
  function hand(open) {
    const flesh=down(-30,24,'#ffd594','#dc8954','#9d4e31','#522321')
    path('M-32 -13Q-16 -35 7 -26L31 -11 23 16Q-4 30 -30 12Z',flesh,'#512619',1.4)
    for(let i=0;i<4;i++) {
      at(21-12*i,-17+Math.abs(i-1)*2,.07*(i-2)-open*.65,()=>{
        const length=31+open*12-Math.abs(i-1)*3
        path(`M-7 3Q-3 -7 6 1L7 15 5 ${length}Q-4 ${length+6} -6 ${length-2}Z`,down(-5,length,'#f9c583','#bc6d45','#853720','#e79b64'),'#723821',1.3)
        ink('M-4 13L3 12M-4 16L1 16','#843e2c',1)
        oval(0,length-4,3.6,4,'#ffd3a088')
      })
    }
    path('M-25 -15Q-14 -28 1 -24L17 -14Q19 -4 8 -6L-4 -10 -19 2',flesh,'#763726',1.6)
    ink('M-15 -20Q-9 -25 2 -20','#ffe1a2',2)
  }
  const gripX=bx+231+11*sin(6*t)*travel*(1-set)
  const gripY=by+56+6*walk
  const kx=gripX*(1-set)+1004*set
  const ky=gripY*(1-set)+351*set-24*pulse(3.41,.18)
  function boy() {
    const withdraw=ease(4.15,4.7)
    const hx=kx*(1-release)+(bx+126)*release
    const hy=ky*(1-withdraw)+(by+267)*withdraw-40*pulse(4.12,.18)
    arm(bx+68,by+5,bx+137-45*release,by+138,hx,hy)
    at(bx,by,-.035-.085*(bend-lift+set-rise),()=>{
      layer('shirt',-145,-118,294,571,shirt,1.3)
    })
    // 手臂先沉下去托住木柴，站直后柴束贴紧胸口。
    const logY=(547-5*walk)*(1-lift)+(by+129+6*walk)*lift
    const logX=bx+8+11*lift
    at(logX,logY,-.06-.075*lift+.024*walk,()=>{
      layer('wood',-184,-104,326,155,logs,1.4)
    })
    const palmY=logY+27-63*(1-bend)
    arm(bx-79,by+6,bx-133+13*lift,by+165+11*walk,logX+25,palmY)
    at(logX+35,palmY,-.24,()=>{
      c.scale(1,-1)
      hand(1-bend)
    },1.07)
    const drawHand=()=>at(hx,hy,-.13-.58*release,()=>hand(release))
    if(release>.76) drawHand()
    at(kx,ky,-.078*sin(7*t)*(1-set),()=>{
      layer('kettle',-98,-27,232,235,kettle,1.5)
      steam(112,82,.78,.87,.26)
    })
    if(release<=.76) drawHand()
    // 与第五幕共用少年头部。汗珠随颧骨转动，抬眼先于抬头。
    const nod=bend-lift+.84*set-rise
    const faceX=bx+33+32*nod,faceY=by-110+23*nod
    const angle=.115+.28*nod-.235*rise+.026*walk
    at(faceX,faceY,angle,()=>{
      c.scale(-1,1)
      paul(c,0,0,.85,0,pulse(1.52,.055)+pulse(3.81,.063),-.66,.13-.79*ease(4.04,4.34),false)
      c.scale(.85,.85)
      const slip=ease(1.84,3.61)
      for(const [x,y,r] of [[45-13*slip,-23+84*slip,3.5],[26,-32+11*slip,1.8],[52,3+10*slip,1.5]]) {
        oval(x+1,y+2,r,r*1.55,'#7135249a',-.08)
        oval(x,y,r*.84,r*1.3,'#ffdca091')
        oval(x-.7,y-1,r*.49,r*.64,'#fff7cd')
      }
      aura(c,-54,-17,63,99,'#ffbb5d',.12+.12*rise)
    })
    aura(c,bx+76,by+200,244,177,'#ff7629',.12*glow)
  }
  ctx.save()
  ctx.translate(640,360)
  ctx.scale(zoom,zoom)
  ctx.translate(-640-pan,-360-tilt)
  if(push<1) {
    layer('street',-820,-120,560,1000,street)
    ctx.save()
    ctx.globalAlpha*=1-ease(.22,1.1)
    at(-503-54*push,223+26*push,.026,()=>{
      layer('priest',-121,-114,251,561,priest,.55)
    },1.06-.18*push)
    ctx.restore()
    const rain=seedRandom(95)
    for(let i=0;i<152;i++){
      const y=(rain()*842+t*(475+rain()*310))%842-78
      const x=-711+rain()*400-y*.14
      line(x,y,x-3,y+17+rain()*24,'#e0f3f960',.45+rain()*.85)
    }
    aura(c,-475,380,182,443,'#bbd6df',.18)
  }
  layer('kitchen',-381,-161,1880,1046,kitchen)
  lettering()
  if(push<1) {
    at(-264,289,.034,()=>{
      layer('worker',-106,-65,216,295,worker)
      at(0,0,-.21*pulse(.73,.54),()=>{
        cup()
        steam(73,38,.41,.54,.78)
      })
    })
    aura(c,-127,170,193,206,'#ffa332',glow*.45)
    layer('jamb',-424,-122,86,1000,()=>{
      at(-341,-122,PI/2,()=>plank(0,0,1000,80,790))
      line(-423,-80,-423,839,'#ffeac2',4)
      for(const y of [96,511]){
        box(-419,y,70,36,iron(-418,-348))
        nail(-393,y+16,6)
      }
    })
  }
  aura(c,1196,134,285,318,'#ff8c23',.46*glow)
  aura(c,1196,134,74,87,'#ffd484',.59*glow)
  // 案板后的两层柴垛，保尔从最上层拿走一捆。
  at(259,646,.05,()=>layer('wood',-184,-104,326,155,logs,1.4))
  at(354,614,-.07,()=>layer('wood',-184,-104,326,155,logs,1.4))
  layer('hearth',-120,299,1576,550,hearth)
  fire()
  oval(kx+4,536,98,31,`rgba(12,7,12,${.16+.62*set})`)
  boy()
  layer('dishes',207,479,530,295,dishes,1.2)
  // 近景的茶炊与蒸汽以更大视差越过人物，随后让出石板。
  const samX=466-144*push-224*travel
  const samY=302+17*push+111*travel
  at(samX,samY,-.018,()=>{
    layer('samovar',-173,-15,350,351,samovar,1.2)
    aura(c,-60,113,66,96,'#ffce66',glow*.32)
    steam(2,1,1.22-.55*travel,.98-.58*travel,.38)
    steam(11,-1,.88-.37*travel,.63-.39*travel,.06)
    oval(145,211+59*((t*1.57)%1)**2,2,4,'#ffe4ae')
  },1.13)
  const drift=pulse(1.79,.46)
  aura(c,samX+121,256,197,106,'#ffe8cb',.29*drift,-.54)
  if(push<1) {
    // 镜头掠过被推开的雨门，门框在前景迅速滑走。
    at(-628-306*push,0,0,()=>{
      layer('wetDoor',-98,-107,292,993,()=>{
        const r=seedRandom(926)
        box(-94,-107,237,993,across(-96,146,'#0c1723','#67818a98','#7d9aa238'))
        for(let i=0;i<340;i++){
          const x=r()*214-75,y=r()*852-70
          oval(x,y,1+r()*2,1+r()*5,'#16253476')
          oval(x+1,y+1,.8,1.8,'#f4f7e397')
          line(x,y,x+2,y-r()**4*77,'#f8f7e529')
        }
        plank(-96,427,258,45,978)
        at(188,-106,PI/2,()=>plank(0,0,991,53,13))
        line(187,-90,187,842,'#c69c75',3)
        oval(153,469,20,31,brass(130,174))
        ink('M152 469L65 465','#3b271d',17)
        ink('M152 463L65 459','#d29353',4)
      })
    })
  }
  ctx.restore()
}
