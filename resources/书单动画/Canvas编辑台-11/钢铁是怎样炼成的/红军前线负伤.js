function drawShot(ctx,t) {
  const {sin,cos,PI}=Math
  const beat=t/.76
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pulse=(at,width)=>Math.exp(-(((t-at)/width)**2))
  const gold='#ffd388', ivory='#ffefd0', night='#0d1723'
  const cache=sheet.front1919 ||= {}
  function plate(key,x,y,w,h,paint,res=1) {
    cache[key] ||= sheet(w*res,h*res,c=>{
      c.scale(res,res)
      c.translate(-x,-y)
      c.lineJoin=c.lineCap='round'
      paint(c)
    })
    ctx.drawImage(cache[key],x,y,w,h)
  }
  function at(x,y,angle,scale,draw) {
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(angle)
    ctx.scale(scale,scale)
    draw(ctx)
    ctx.restore()
  }
  function grad(c,x,y,u,v,...colors) {
    const g=c.createLinearGradient(x,y,u,v)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    return g
  }
  function p(c,d,fill,edge,w=1) {
    const path=new Path2D(d)
    if(fill){c.fillStyle=fill;c.fill(path)}
    if(edge){c.strokeStyle=edge;c.lineWidth=w;c.stroke(path)}
    return path
  }
  function stroke(c,d,color,w=1){p(c,d,null,color,w)}
  function line(c,x,y,u,v,color,w=1){stroke(c,`M${x} ${y}L${u} ${v}`,color,w)}
  function oval(c,x,y,w,h,color,a=0) {
    c.beginPath()
    c.ellipse(x,y,w,h,a,0,PI*2)
    c.fillStyle=color
    c.fill()
  }
  // 只在底片上铺干笔和断纹，沿形体的明暗交界留出底色。
  function grain(c,path,x,y,w,h,n,slant=0) {
    const r=seedRandom(n)
    c.save()
    c.clip(path)
    for(let i=0;i<n;i++){
      const len=1+r()**3*8
      oval(c,x+r()*w,y+r()*h,len,.25+r()*.63,
        i%3?'#130e191d':'#ffdeb72a',slant+r()*.32)
    }
    c.restore()
  }
  function fog(x,y,s,a) {
    cache.cloud ||= sheet(560,250,c=>{
      const r=seedRandom(65)
      for(let i=0;i<100;i++)
        aura(c,120+r()*320,85+r()*80,35+r()*85,17+r()*64,i%4?'#e4e3d7':'#8c9ea6',r()*.24,-.23)
    })
    ctx.save()
    ctx.globalAlpha*=a
    ctx.drawImage(cache.cloud,x-280*s,y-125*s,560*s,250*s)
    ctx.restore()
  }

  function steppe(c) {
    const r=seedRandom(1919)
    c.fillStyle=grad(c,0,0,0,720,'#122337','#5b6d79','#bfc3bc','#dfc99f','#434247','#171e28')
    c.fillRect(0,0,1536,720)
    aura(c,790,295,575,315,'#fff2ca',.76)
    for(let i=0;i<240;i++)
      aura(c,r()*1536,r()*380,58+r()*350,15+r()*70,i%4?'#233549':'#f1e3c8',.04+r()*.19,-.12)
    for(let j=0;j<4;j++){
      const y=402+j*24
      let d='M0 720'
      for(let x=0;x<=1540;x+=5)d+=`L${x} ${y+10*sin(x/125+j)+r()*(j?4:19)}`
      p(c,d+'L1540 720Z',['#56606a93','#48505aab','#494749','#3b3431'][j])
    }
    for(let i=0;i<95;i++){
      const x=r()*1536,y=440+r()*30
      const h=10+r()**3*88
      line(c,x,y,x-7,y-h,'#26304099',h*.038)
      for(let j=0;j<9;j++){
        const u=r()*.7
        line(c,x-7*u,y-u*h,x+(r()-.57)*h*.55,y-(u+r()*.42)*h,'#28303c84',1)
      }
    }
    c.fillStyle=grad(c,0,484,0,720,'#474142','#807260','#373436','#111c29')
    c.fillRect(0,484,1536,236)
    for(let i=0;i<2700;i++){
      const x=r()*1536,y=468+r()*250
      oval(c,x,y,1+r()**4*78,.35+r()*2.35,i%4?'#0d152349':'#efd5a451',-.03)
    }
  }
  function distant(x,y,s,cart) {
    at(x,y,0,s,c=>{
      const ink='#252b32'
      c.globalAlpha=.8
      if(cart){
        stroke(c,'M-10 -33L117 -31M41 -48L112 -46 120 -39 47 -40',ink,5)
        p(c,'M39 -52Q67 -77 90 -59L116 -56 106 -32 51 -33Z','#403933')
        for(const u of [60,105]){
          for(let j=0;j<8;j++)line(c,u,-16,u+17*cos(j*PI/4),-16+17*sin(j*PI/4),ink,1.6)
          stroke(c,`M${u-17} -16a17 17 0 1 0 34 0a17 17 0 1 0 -34 0`,ink,4)
        }
      }
      const swing=sin(beat*PI*3+x*.012)
      for(let j=0;j<4;j++){
        const u=j<2?-23:19,v=u+(j%2?1:-1)*swing*22
        stroke(c,`M${u} -32L${(u+v)/2+(j<2?-5:6)} -16 ${v} -2h-5`,ink,4)
      }
      c.translate(0,swing*3)
      p(c,'M-54 -38L-59 -42 -44 -61 -45 -69 -38 -62Q-30 -65 -17 -47C4 -40 28 -56 33 -39L58 -21 29 -31Q18 -19 6 -25L-23 -25Q-33 -24 -39 -47Z',ink)
      c.translate(cart?60:0,cart?-12:0)
      p(c,'M-9 -43L-14 -68 -4 -78 5 -73 15 -48 24 -38Z M-9 -67L-29 -53 -10 -58Z',ink)
      oval(c,-9,-79,7,9,ink)
      line(c,-3,-52,19,-100,ink,3)
      line(c,-17,-82,-2,-85,'#c39259',1.6)
    })
  }
  function bridge(c) {
    const r=seedRandom(32)
    p(c,'M0 141L148 67 267 79 390 63 562 96 788 71 887 144Z','#16212d')
    for(let i=0;i<11;i++){
      const x=128+52*i,y=40-12*sin(i*.43)
      const h=i===5?14:61+r()*26
      stroke(c,`M${x+6} 113L${x} ${y-h}l5 6`,'#272329',14)
      line(c,x-6,y-h,x-1,107,'#ad8260',2)
      line(c,x,y+5,x+59,109,'#31292a',8)
      if(i!==4&&i!==5)line(c,x,y-43,x+54,y-48,'#302c30',5)
      for(let j=0;j<4;j++){
        const dy=y+j*5
        line(c,x-3,dy,x+52,dy+(i===4?22:-4),'#332b28',7)
        line(c,x,dy-3,x+51,dy+(i===4?19:-7),'#d7ae77',1)
      }
    }
    for(let j=0;j<3;j++)for(let i=0;i<17;i++){
      const x=i*54+j*25,y=88+j*17+12*sin(x*.01)
      oval(c,x,y,32,13,grad(c,x,y-12,x,y+10,'#887762','#504338','#1a1f28'),-.13)
    }
    for(let i=0;i<120;i++){
      const x=r()*870
      line(c,x,142,x-18,68+r()*60,'#24252ad1',r()*3)
    }
  }
  function burst(x,y,start) {
    const age=t-start
    if(age<0||age>1.45)return
    const fire=Math.exp(-age*5)
    aura(ctx,x,y,490,410,'#ff781e',fire)
    aura(ctx,x,y,212,210,'#fff4c3',fire)
    const r=seedRandom(1920)
    for(let i=0;i<49;i++){
      const vx=(r()-.5)*770,vy=115+r()*590
      const u=x+age*vx,v=y-age*vy+age*age*600
      if(v>y+20)continue
      line(ctx,u,v,u-vx*.04,v+(vy-age*1200)*.04,i%3?'#ffca72':'#342124',1+r()*4)
    }
    fog(x+age*93,y-88*age, .36+age,Math.min(.86,age*5)*(1-age/1.5))
  }

  // 马腿分三节，近侧和远侧错开落蹄，腾空时腕骨向后折。
  function hoof(front,near,phase) {
    const x=front?-140:136,y=front?31:26
    const lift=(1-cos(phase))*.5
    const a=.68*sin(phase)+(front?.22:-.25)
    const b=.79*sin(phase-.38)+(front?-1.36:1.31)*lift
    const dark=near?'#351d1a':'#141522',light=near?'#ad6033':'#50372a'
    at(x,y,a,1,c=>{
      const muscle=p(c,'M-37 -14Q-49 35 -19 69L-13 100Q-11 116 11 106L16 80Q47 22 32 -22C20 -62 -30 -58 -37 -14Z',
        grad(c,-34,0,34,0,light,near?'#794027':'#342327',dark,night))
      if(near){
        c.save()
        c.clip(muscle)
        aura(c,-13,-19,52,74,front?'#b36839':'#cc7541',.74,.35)
        stroke(c,'M-33 -4Q-24 -35 3 -31M-26 8Q-22 25 -11 33','#f1ab6a52',2)
        c.restore()
      }
      stroke(c,'M-30 18Q-27 50 -10 75M-14 85L-12 99','#f1aa654f',3)
      at(0,98,b-a,1,c=>{
        p(c,'M-12 -7Q0 -20 14 -6L7 67 12 81Q11 95 -10 93L-7 55Z',
          grad(c,-12,0,11,0,light,dark,night))
        stroke(c,'M-7 9L-5 59','#d18e5759',1.6)
        at(0,83,-b*.72-.78*lift,1,c=>{
          p(c,'M-9 -6L8 -4 6 20 10 31 -26 31Q-24 18 -11 15Z',grad(c,-16,0,6,0,'#855d42',dark,night))
          stroke(c,'M-24 28L6 27M-16 17L0 14','#ad906b',1.8)
        })
      })
    })
  }
  function stallion(c) {
    const hide=p(c,'M-235 -158C-167 -173 -147 -65 -65 -62Q1 -48 87 -67C191 -102 225 -11 187 49Q163 93 108 69C17 101 -35 79 -96 75Q-196 105 -201 3L-216 -65 -267 -107Z',
      grad(c,-33,-119,-37,91,'#f9ac5d','#a65229','#834121','#4c2720','#181725'))
    c.save()
    c.clip(hide)
    for(const [x,y,w,h,color,ang] of [[-161,-53,59,142,'#f69a51',-.57],[-123,1,40,85,'#29161b',.5],[137,-19,88,86,'#f39c5a',0],[96,36,51,81,'#35171a',.42],[-157,16,52,64,'#ab5532',0]])
      aura(c,x,y,w,h,color,.8,ang)
    p(c,'M-190 -93Q-167 -30 -109 -23L-143 -10Q-170 -29 -190 -93M180 -42Q142 -58 105 -1L118 -27 86 5Q126 -67 180 -42','#401b1f8c')
    stroke(c,'M-222 -139Q-197 -81 -149 -58M-181 32Q-183 -23 -143 -12M111 -40Q143 -67 175 -42M118 38Q157 38 177 -8','#f6bc7c7a',3)
    c.restore()
    grain(c,hide,-255,-154,462,244,3900,.37)
    stroke(c,'M74 -64Q163 -93 190 -39M-227 -155L-203 -141','#ffc17d',2)
    // 鞍毡、鞍桥和腹带
    p(c,'M-117 -77Q-36 -29 67 -77L113 14Q58 51 -91 32Z',grad(c,0,-67,0,41,'#131621','#432629','#762e24'),'#b88754',3)
    stroke(c,'M-102 -54L-84 24Q41 42 104 9','#cd9255',2)
    stroke(c,'M-79 -43L-53 76','#201b20',21)
    stroke(c,'M-87 -43L-60 74','#b78051',2)
    p(c,'M-112 -90Q-67 -54 35 -78L66 -96 83 -63Q62 -38 -66 -29L-108 -48Z','#301d1a','#a8703f',2)
  }
  function muzzle(c) {
    const face=p(c,'M-19 -23L-36 -69Q-13 -57 -9 -31L6 -32 15 -70Q32 -49 24 -21C54 -9 48 53 4 62L-54 104Q-58 126 -83 123L-111 106Q-120 91 -105 76L-57 28Q-48 -11 -19 -23Z',
      grad(c,-66,32,9,97,'#e49955','#974720','#622b1a','#28181c','#111826'))
    aura(c,-10,27,36,37,'#d87840',.66)
    p(c,'M-107 77Q-86 73 -62 101L-58 109Q-82 138 -112 103Q-121 93 -107 77',grad(c,-105,80,-80,121,'#876453','#443333','#171522'))
    p(c,'M-110 93Q-108 77 -94 86Q-92 99 -110 93M-48 19Q-35 9 -23 14Q-29 30 -48 19','#100f17','#b77848',1.5)
    oval(c,-37,17,2,1.4,ivory)
    stroke(c,'M-109 105Q-92 114 -76 108M-48 7L-29 4M-29 -55L-17 -32M17 -55L14 -30','#48201a',4)
    stroke(c,'M-100 72L-57 27M-48 10Q-38 4 -23 8M-109 108L-95 115M-24 -12L-39 -60','#ffd69a',2)
    grain(c,face,-118,-57,163,182,1350,-.68)
    const tack='M-10 -24L-12 32 -67 101M-94 67L-60 106M-52 12L-5 -7 30 25'
    stroke(c,tack,'#20171b',10)
    stroke(c,tack,'#a57748',1.6)
    for(const [x,y] of [[-12,30],[-10,-8],[-67,103]]){
      oval(c,x,y,8,8,gold)
      oval(c,x,y,6,6,'#342226')
    }
  }
  function cap(c) {
    const felt=p(c,'M-102 -75Q-103 -136 -39 -151L-15 -191 1 -191 18 -155Q104 -141 109 -54L99 22 74 -5 50 8 39 -46 -93 -34Z',
      grad(c,-95,-113,86,-48,'#f0ce88','#ac925c','#695a40','#363331','#1b2029'))
    stroke(c,'M-10 -181Q-13 -128 31 -91M-16 -170Q-70 -144 -84 -92M68 -102L93 -63 87 -18','#483522',3)
    p(c,'M-100 -98Q-29 -116 58 -79L49 -39 -104 -48Z',grad(c,-75,-83,56,-53,'#c8ab72','#746244','#474231'),'#352622',2)
    p(c,'M-101 -61Q-23 -66 52 -39Q-14 -50 -148 -24L-146 -33Z','#302721','#b19865',2)
    grain(c,felt,-106,-184,218,204,2300,-.42)
    p(c,'M-50 -132L-39 -103 -9 -104 -32 -84 -23 -57 -50 -73 -75 -57 -66 -84 -88 -102 -60 -103Z',
      grad(c,-68,-119,-35,-60,'#ec7954','#a32c21','#5e1b1b'),'#542121',2)
    stroke(c,'M-82 -101L-60 -102 -50 -127M-51 -111L-50 -90 -67 -94M-101 -105Q-97 -137 -43 -149','#ffd18c',2.6)
    aura(c,-45,-30,84,29,'#25141c',.74)
  }
  function coat(c) {
    // 步枪背在右肩，枪托抵着行军包。
    c.save()
    c.translate(43,-59)
    c.rotate(-.41)
    stroke(c,'M0 -106V-249M-5 -237H7','#101624',8)
    line(c,-3,-245,-3,-123,'#ded2ae',1.6)
    p(c,'M-8 -191L4 -191 8 -61 5 -18 25 17 -4 29 -10 -8Z',grad(c,-10,0,13,0,'#b07240','#532e1a','#1c171b'))
    stroke(c,'M-7 -170H6M-7 -117H6M-8 -54H6','#1e1d22',8)
    c.restore()
    const wool=p(c,'M-137 -183L-103 -224 -72 -221Q-16 -209 22 -113L89 -73 109 -39Q46 -26 -28 -53L-70 -70 -81 -117Z',
      grad(c,-80,-202,11,-82,'#d7b16a','#9e7b44','#574531','#252731'))
    p(c,'M-56 -204L-10 -141 -29 -158 -8 -124 -55 -148 -23 -119 -75 -119M12 -91L58 -55 13 -74 41 -43 -19 -64','#372d2b9e')
    stroke(c,'M-74 -216Q-32 -205 10 -136M16 -105L71 -72M22 -70L71 -48','#f2bf70',2.4)
    grain(c,wool,-134,-225,246,206,2500,-.87)
    stroke(c,'M-42 -204L-54 -99M-65 -81L25 -124','#291c18',16)
    stroke(c,'M-45 -206L-57 -101M-62 -87L23 -129','#ac7943',2)
    p(c,'M-18 -114L4 -123 11 -110 -12 -99Z','#483224','#dab16a',3)
    p(c,'M-136 -200L-103 -232 -73 -212 -109 -164Z','#544132','#d5a659',2)
    p(c,'M-122 -174L-95 -197 -89 -186 -111 -165Z','#85281e')
    // 金属水壶和皮套
    stroke(c,'M32 -105L41 -92','#7c7562',12)
    oval(c,43,-73,22,26,grad(c,24,-94,57,-50,'#efd29b','#887352','#39393a','#111b27'),-.36)
    stroke(c,'M25 -84Q40 -89 61 -83M26 -65L59 -78','#38241c',5)
    stroke(c,'M29 -87L40 -93M47 -70L55 -73','#ffdc9c',1.7)
  }
  function ridingLeg(c) {
    const thigh=p(c,'M-5 -92Q-42 -94 -97 -28Q-116 -7 -87 24L-50 29Q-28 -20 6 -30Q34 -54 16 -83Z',
      grad(c,-73,-64,-27,-13,'#9a7643','#705334','#3a342b','#151d28'))
    grain(c,thigh,-113,-99,145,135,1550,-.71)
    stroke(c,'M-89 -29L-59 -40 -81 -20 -47 -30M-94 -9L-63 -16','#332925',4)
    stroke(c,'M-89 -31Q-61 -58 -28 -76M-98 -10L-72 -19','#c19961',2)
    p(c,'M-94 12L-54 -3 -49 12 -54 17 -28 75 -24 93 -89 101Q-104 85 -64 80Z',
      grad(c,-79,53,-34,35,'#151622','#71422a','#42271f','#151722'),'#17151a',2)
    stroke(c,'M-85 20L-51 6M-59 63L-46 54M-62 56L-36 54M-88 90L-72 86','#b07b4e',2)
    stroke(c,'M-63 30Q-103 103 -83 104L-34 100 -57 52','#2d211f',6)
    stroke(c,'M-91 98L-84 103 -40 100M-72 51L-89 85','#e5bf7f',2)
  }
  function rider(phase) {
    const hit=pulse(2.37,.12),duck=ease(.8,1.62)-.64*hit
    const bounce=sin(phase+.5)*6
    at(0,bounce,-.07*duck+.14*hit,1,c=>{
      plate('uniform',-157,-322,285,313,coat,2)
      const hx=-129-12*duck,hy=-216+10*duck+3*cos(phase)
      p(c,`M-108 -176L${hx-6} ${hy+21}l29 -33 22 19Z`,'#713c2c')
      const angle=.04-.17*duck+.19*hit
      paul(c,hx,hy,.49,angle,Math.min(1,pulse(1.57,.048)+hit),-.86,-.83)
      at(hx,hy,angle,.49,()=>plate('budenovka',-158,-200,275,235,cap,1.5))
      plate('breeches',-116,-103,150,218,ridingLeg,2)
      if(t>2.28){
        c.save()
        c.globalAlpha=ease(2.28,2.44)
        p(c,'M-80 -24L-71 -23 -65 -34 -57 -28 -39 -30 -50 -19 -48 -7 -63 -12 -70 1 -72 -12Z','#641f18')
        stroke(c,'M-73 -23L-62 -19 -55 -24','#bf5833',2)
        c.restore()
      }
      // 缰绳受力点固定在手套掌心。
      const arm=p(c,'M-96 -201Q-68 -212 -53 -179L-62 -112 -70 -105 -72 -96 -107 -96 -177 -104 -188 -135 -121 -141Z',
        grad(c,-123,-182,-84,-95,'#f3cd80','#b38e50','#816037','#332c28','#151b25'))
      p(c,'M-98 -184L-91 -160 -106 -170 -97 -142 -115 -150 -99 -133 -139 -128 -78 -124 -89 -137 -74 -152 -94 -146','#4a3729ae')
      stroke(c,'M-118 -145L-106 -178Q-96 -206 -71 -194M-169 -136L-111 -140M-96 -166L-90 -148M-111 -124L-89 -129','#f4c880',2)
      grain(c,arm,-188,-206,140,119,1450,.35)
      p(c,'M-148 -140L-139 -101 -172 -100 -183 -136Z','#57412c','#ab8446',2)
      p(c,'M-171 -129L-189 -135 -209 -123 -202 -101 -176 -102 -166 -112Z',
        grad(c,-184,-134,-185,-101,'#cc8955','#683922','#231b1d'))
      stroke(c,'M-202 -117L-194 -108M-195 -120L-187 -111M-194 -127L-178 -119','#d59b62',1.7)
      oval(c,-157,-118,3,3,gold)
    })
  }
  function charge() {
    const phase=beat*PI*2
    const pan=ease(.66,1.04),zoom=ease(.83,1.94)
    const advance=t*83+pan*165
    plate('plain',0,0,1536,720,steppe)
    distant(75+advance*.55,461,.96,true)
    for(let i=0;i<7;i++)distant(263+i*157+advance*.34,440+i%3*10,.76+i%3*.22,false)
    fog(346+t*87,430,1.55,.58)
    at(-534+advance*1.94,405,0,1,()=>plate('bridge',0,-72,890,220,bridge))
    burst(236,438,.76)
    burst(401,412,1.52)
    burst(1120,400,2.25)
    const jolt=pulse(.81,.084)+pulse(1.56,.08)+pulse(2.32,.13)
    const scale=.96+zoom*.245+.04*ease(2.29,2.9)
    const x=951-78*pan+32*zoom-29*sin(beat*1.51)+46*pulse(.83,.115)
    const y=390+9*cos(phase)+zoom*42
    at(x+jolt*9*sin(t*95),y+jolt*7*cos(t*126),-.032+.022*sin(phase)-.045*pulse(.83,.15),scale,c=>{
      aura(c,-12,253,394,32,'#030916',.84)
      const tail=19*sin(phase-.5)
      p(c,`M172 -52C252 -55 259 ${49+tail} 382 ${21+tail}Q309 ${82+tail} 240 30L304 81Q205 58 172 -6`,
        grad(c,186,-47,172,28,'#70412b','#22181c','#0d1320'))
      for(let i=0;i<15;i++)
        stroke(c,`M174 ${-47+i*2}Q227 ${-50+i*7} 254 ${11+i*2}T${380-i*3} ${tail+23+i*2}`,i%4?'#22191baf':'#d08b476e',1.5)
      hoof(false,false,phase+2.35)
      hoof(true,false,phase+.92)
      plate('bay',-282,-175,500,280,stallion,1.5)
      hoof(false,true,phase+1.52)
      hoof(true,true,phase)
      const nod=.08*sin(phase+.45)
      at(-245,-133,nod,1,c=>{
        p(c,'M-14 -27Q48 -45 116 40L75 23 103 63 33 37Z','#251a1b')
        for(let i=0;i<23;i++){
          const u=i*4
          stroke(c,`M${u-4} ${-26+u*.58}q31 ${-16+i} 73 ${sin(phase+i)*9+23}`,i%5?'#20191c':'#ae764987',2+i%4)
        }
        plate('horseHead',-124,-80,180,214,muzzle,2)
      })
      const bitX=-245-67*cos(nod)-103*sin(nod),bitY=-133-67*sin(nod)+103*cos(nod)
      const reins=`M${bitX} ${bitY}Q-250 ${-32+sin(phase)*14} -189 -116Q-220 -49 ${bitX} ${bitY+4}`
      stroke(c,reins,'#20181b',5)
      stroke(c,reins,'#c58c58',1.15)
      rider(phase)
      aura(c,-71,-20,114,90,'#ff9e44',pulse(2.28,.071)*.88)
      for(let j=0;j<4;j++){
        const age=(beat+j*.25)%1
        for(let i=0;i<13;i++){
          const u=(j%2?135:-132)+age*(170+i*13)
          const v=247-4*age*(1-age)*(34+48*sin(i*17)**2)
          oval(c,u,v,3+i%5,1+i%2,i%3?'#402923':'#d6b489',age*2-1)
        }
      }
    })
    fog(1170+t*47,540,1.6,.41)
    fog(156+t*120,634,1.44,.54)
    for(let i=0;i<37;i++){
      const u=(i*137+advance*3.3)%1530-120
      line(ctx,u,690+36*sin(i*93),u-37,622+60*cos(i*61),'#151c268f',2+i%3)
    }
    for(let i=0;i<97;i++){
      const u=(i*223+t*(287+i%6*90))%1410-67,v=(i*419+t*107)%745
      line(ctx,u,v,u+5+i%13,v+3,'#fff5da89',.56+i%3*.54)
    }
  }
  function hospital(c) {
    const wall=p(c,'M0 0H1280V720H0Z',grad(c,0,340,1280,90,'#111f30','#273748','#0e1725','#826140','#211f25'))
    for(let i=0;i<13;i++){
      const x=i*117-90
      p(c,`M${x} -5q-4 190 -146 700l69 -125Q${x+19} 223 ${x+35} -9`,
        grad(c,x-144,683,x+37,0,'#0b1321a1','#0b14238f','#edc08826'))
    }
    aura(c,1140,184,450,386,'#eea14d',.47)
    stroke(c,'M605 -10L496 760M565 -14L1270 82','#171921',26)
    stroke(c,'M613 0L500 759M579 4L1280 96','#ae8152',3)
    for(let i=0;i<17;i++)
      line(c,538-i*1.8,358+i*11,555-i*1.8,366+i*11,'#b3a27a75',2)
    grain(c,wall,0,0,1280,720,18000,1.42)
    // 折叠床的铁管、系绳和泛黄的粗麻枕芯。
    const rail='M620 633L665 342Q669 318 702 315L1217 277Q1250 276 1254 319L1273 704'
    stroke(c,rail,'#101722',22)
    stroke(c,rail,'#746655',13)
    stroke(c,rail,'#d2b681',2)
    for(let i=0;i<9;i++){
      const x=701+i*61
      line(c,x,320-i*4.6,x+21,638,'#1b1c24',11)
      line(c,x+3,320-i*4.6,x+24,636,'#a38b64',2)
    }
    const pillow=p(c,'M600 551Q744 465 769 329L755 287Q767 259 829 284C951 260 1094 351 1205 355L1247 341 1226 401Q1240 481 1179 567L1190 601Q1049 658 758 603Z',
      grad(c,842,255,744,550,'#f4cd8b','#b19974','#736555','#383e43','#162332'))
    p(c,'M763 289L837 351 784 318 781 393 766 336M1229 361Q1118 435 1030 425L1171 430 1085 469 1215 420M1179 585L1054 524 1125 575 1041 554','#40343289')
    stroke(c,'M779 284Q822 303 859 289M1060 417L1179 389 1222 366M1175 579L1098 538','#ffe5ac94',3)
    grain(c,pillow,631,256,611,375,7900,.17)
    aura(c,904,406,245,158,'#15131d',.98,.43)
    p(c,'M0 647L710 506 1279 607V720H0Z','#141c25')
  }
  function lamp(c) {
    stroke(c,'M-4 -183L2 -115Q-48 -94 -52 -8L-37 56M0 -114Q60 -88 43 47','#231e22',6)
    stroke(c,'M-4 -177L1 -118Q-48 -94 -53 -7','#eabd78',1.4)
    p(c,'M-31 -69L31 -69C23 -17 61 17 26 46H-29C-60 15 -22 -11 -31 -69',
      grad(c,-40,0,40,0,'#ffc06a90','#c8712880','#ffe19f','#a1442099','#ffcd7873'),'#ffdb88',1.5)
    const metal=grad(c,-53,0,52,0,'#131723','#7c4b28','#ffbc5c','#59351e','#211b1b','#10141a')
    p(c,'M-45 -63Q-41 -74 -22 -83L-18 -101H20L23 -84 43 -71 44 -62ZM-44 36H43L57 57 56 79Q0 91 -57 79L-58 56Z',metal,'#181619',2)
    stroke(c,'M-42 -68H40M-52 57H51M-41 40H40M-52 75H51','#ffcf70',2)
    stroke(c,'M-20 -51Q-19 0 -33 11M25 16L29 -3','#fff4b8',3)
    for(let i=-2;i<=2;i++)oval(c,i*7,-87,2,6,'#2a1c18')
    stroke(c,'M-33 36L33 -62M34 36L-33 -62','#522918bd',2)
  }
  function dressing(c) {
    const cloth=p(c,'M-92 -47Q-103 -91 -61 -128Q-9 -164 64 -126Q112 -104 101 -33L79 -13 56 4Q37 -40 -92 -30Z',
      grad(c,-82,-84,94,-29,'#fff5d3','#eddcb3','#c2ac8b','#92846f','#494745'))
    c.save()
    c.clip(cloth)
    for(let i=0;i<7;i++){
      const y=-142+i*19
      const crease=`M-110 ${y+32}Q-15 ${y-19} 115 ${y+39}`
      stroke(c,crease,'#67574e8c',6)
      stroke(c,crease,'#ffefc7',1.8)
    }
    p(c,'M-114 -86Q-26 -34 112 -51L103 0 -76 -21Z',
      grad(c,-74,-59,87,-25,'#fff3cc','#d6c5a6','#968469','#5a534a'),'#796a56')
    for(let i=0;i<28;i++)line(c,-100,-86+i*2,102,-34+i*2,'#ffedbd45',.7)
    aura(c,29,-68,52,44,'#8b241d',.94)
    aura(c,31,-64,30,24,'#531621',1)
    p(c,'M5 -76L17 -71 18 -84 31 -80 39 -93 43 -75 55 -69 45 -60 49 -48 37 -53 25 -39 27 -57 8 -52 12 -64Z','#78291dcf')
    for(let i=0;i<21;i++)
      oval(c,26+sin(i*5)*32,-67+cos(i*21)*21,1+i%3,.9+i%2,'#721d1b9a',.37)
    c.restore()
    grain(c,cloth,-98,-145,211,145,2900,.05)
    stroke(c,'M-88 -33Q-12 -42 56 0','#e9d5aa',2)
    stroke(c,'M-92 -69Q-81 -126 -17 -139','#ffdd9b',2)
  }
  function blanket(c) {
    const wool=p(c,'M-36 689Q89 618 339 612L548 568Q609 502 696 491L766 457Q812 437 878 501L996 533 1094 601 1310 655V762H-36Z',
      grad(c,670,474,719,742,'#d8af6d','#896942','#4e4032','#333236','#111d2c','#0e1726'))
    p(c,'M204 666L535 575 597 580 483 601 567 610M561 569L685 497 651 545 729 495 670 565M826 512L896 541 903 566 987 592 900 586 944 675 830 568M733 637Q627 611 538 681L589 665 495 728Z','#271f23a1')
    stroke(c,'M211 659L506 591M570 565L677 503M660 545L723 495M905 582L971 595M831 523L875 562','#ffda9466',3)
    p(c,'M684 489L766 445Q820 415 863 477L918 509 892 553 808 482 715 554Z',
      grad(c,782,448,802,539,'#e4c08a','#80603d','#25232a'),'#493b30',2)
    stroke(c,'M690 491L765 452Q814 426 854 478M714 539L787 487','#f3c88b',2)
    p(c,'M710 509L763 463 778 478 718 524Z','#6c2820')
    oval(c,731,505,5,5,'#d8a55b')
    for(let i=0;i<4;i++){
      const x=625-i*107,y=563+i*39
      oval(c,x,y,12,9,'#282025',-.32)
      oval(c,x,y-3,10,7,grad(c,x-6,y-10,x,y+4,'#ffe2a1','#a17042','#372925'),-.32)
    }
    grain(c,wool,0,438,1280,302,16200,-.51)
    // 近侧袖管的褶裥和磨毛袖口。
    const sleeve=p(c,'M801 637Q970 503 1053 566L1218 691 1289 701 1295 787H838Z',
      grad(c,990,548,1030,745,'#b88c4f','#785938','#403732','#19202d'))
    p(c,'M975 587L1084 636 1005 626 1098 690 970 641 991 703 931 621Z','#261e23a6')
    stroke(c,'M940 575Q1021 532 1073 587M996 622L1066 635M985 581L1042 605','#e8b3708f',3)
    grain(c,sleeve,817,554,463,192,4300,.27)
  }
  function hand(c) {
    p(c,'M152 46L100 27 71 3Q42 -13 15 4L-8 14 -15 48 1 53 38 38 84 63 132 87Z',
      grad(c,77,-5,57,63,'#f3c68c','#ad6644','#663627','#302027'))
    for(let i=3;i>=0;i--){
      c.save()
      c.translate(i*14,9+i*5)
      c.rotate(-i*.085)
      p(c,'M18 -4Q4 -2 -4 12L-13 40Q-11 51 -2 48L14 23 32 14',
        grad(c,0,2,11,40,'#f3c489','#ba7650','#6a392a'),'#633b2d',1)
      stroke(c,'M11 5L1 14 -4 27M-8 38L-4 32','#ffdc9a',1.6)
      c.restore()
    }
    p(c,'M94 20L130 5 173 78 119 100Z',grad(c,109,10,146,90,'#bb8f59','#53402e','#241e24'),'#302427',2)
    stroke(c,'M102 23L129 89M114 20L137 63','#dbad70',2)
  }
  function sickbed() {
    const push=ease(3.02,5.42)
    const fever=pulse(3.8,.18)+pulse(4.61,.22)
    const tremor=(.44+2.6*fever)*sin(t*75)
    const breath=pulse(3.69,.23)+pulse(4.56,.28)+.3*pulse(5.31,.23)
    const flame=.87+.06*sin(t*39)+.06*cos(t*23)
    at(875,384,0,1+push*.123,c=>{
      c.translate(-875,-384)
      plate('tent',0,0,1280,720,hospital)
      at(1120+6*sin(t*4),153,.047*cos(t*4),.91,c=>{
        plate('lantern',-68,-195,141,294,lamp,1.5)
        aura(c,0,3,183,210,'#ff952b',.7*flame)
        aura(c,0,8,60,74,'#ffe588',flame)
        at(0,30,.13*sin(38*t),flame,c=>{
          p(c,'M0 0Q-18 -3 2 -54Q0 -34 9 -22Q16 -3 0 0','#ffffdf')
        })
      })
      p(c,'M765 469L864 366 957 419 849 518Z',grad(c,802,407,868,481,'#382329','#995637','#48302a'))
      const hx=893+tremor,hy=364-4*breath
      const a=.71+.035*breath+tremor*.004
      paul(c,hx,hy,1.09,a,1-.21*pulse(4.57,.12),-.83,-.45)
      at(hx,hy,a,1.09,c=>{
        aura(c,-31,27,95,89,'#bfcdda',.19)
        aura(c,1,19,44,18,'#863428',.34)
        oval(c,-37,67,14,1+2.4*breath,'#4e2220',.035)
        stroke(c,'M-64 16L-68 24M12 13L15 21M28 23L29 27','#ffedbe9e',1.7)
        plate('gauze',-113,-158,235,175,dressing,2)
      })
      at(0,-11*breath+tremor*.58,0,1,()=>{
        plate('coatBed',-32,405,1350,357,blanket)
        aura(ctx,758,631,146,51,'#100f19',.83)
        at(724+2*tremor,565+4*breath,-.17+.08*fever,1,c=>{
          c.scale(1-.075*fever,1)
          plate('palm',-27,-21,212,137,hand,2)
        })
      })
      aura(c,1044,317,359,390,'#ffad4a',.16*flame)
      aura(c,700,645,568,142,'#081524',.58)
      fog(799-53*(t-3),371-18*(t-3),.34+.15*breath,.14+.25*pulse(4.08,.19)+.21*pulse(4.91,.21))
    })
  }

  // 军旗垂落的斜边与棚内挂布对位，换景时保留已写出的字。
  function banner(c) {
    const silk=p(c,'M-60 -80H519Q471 36 512 154L506 213 528 259 507 252 514 278 472 266 481 279 448 272Q361 260 312 285L261 279 247 294 202 289 221 297 104 304 75 296 48 318 -60 333Z',
      grad(c,0,260,515,46,'#231923','#622524','#44202a','#742a23','#371d28','#913726'))
    c.save()
    c.clip(silk)
    for(let i=0;i<8;i++){
      const x=i*88-98
      p(c,`M${x} -75q-113 213 17 442l35 -22Q${x-37} 132 ${x+97} -89`,
        grad(c,x-14,0,x+74,0,'#120e1d80','#e1884b29','#15112333'))
    }
    stroke(c,'M488 -35Q449 86 498 254M-10 289Q233 272 350 258T503 257','#ba7445',2)
    c.setLineDash([4,5])
    stroke(c,'M480 -35Q441 86 490 254M0 282L450 246','#efb9767d',1.4)
    c.restore()
    grain(c,silk,-33,-42,571,393,12500,-.21)
  }
  function words(text,x,y,widths,start,step,emphasis) {
    let u=x
    for(const [i,glyph] of Array.from(text).entries()){
      const size=widths[i]||widths[0]
      const alpha=ease(start+i*step,start+i*step+.125)
      const center=u+size/2,v=y+sin(u*.024)*2+(1-alpha)*5
      const color=emphasis.includes(i)?gold:ivory
      letter(ctx,glyph,center+1,v+2,size,'#14121c',-.02,alpha*.7)
      letter(ctx,glyph,center,v,size,color,-.02,alpha)
      letter(ctx,glyph,center+1,v,size,color,-.02,alpha*.58)
      u+=size
    }
  }
  ctx.save()
  ctx.lineCap=ctx.lineJoin='round'
  if(t<3.04)charge()
  else sickbed()
  const [first,second]=shotLines
  at(-2,2+sin(beat*PI)*2*(1-ease(2.62,3.04)),0,1,c=>{
    plate('standard',-40,-42,586,383,banner)
    c.transform(1,-.064,.018,1,0,0)
    words(first.slice(0,8),51,136,[42,42,42,42,42,84,84,34],-.04,.106,[5,6])
    words(first.slice(8),55,224,[43,43,43,43,43,43,58,58,36],.91,.075,[6,7])
    c.globalAlpha=ease(.76,1.12)
    stroke(c,'M265 182Q341 166 425 184Q357 173 320 181',gold,2)
  })
  if(t>=3.04){
    at(0,0,-.058,.99+ease(3.04,5.33)*.018,c=>{
      words(second.slice(0,5),60,391,[45,45,59,59,35],3.04,.033,[2,3])
      words(second.slice(5,10),121,476,[45,45,62,62,34],3.23,.032,[2,3])
      words(second.slice(10),62,577,[46,46,46,46,70,70,38],3.41,.037,[4,5])
      c.globalAlpha=ease(3.58,3.8)
      stroke(c,'M243 619Q321 607 395 620M300 618L367 620',gold,1.9)
    })
  }
  const flash=pulse(3.027,.076)
  if(flash>.001){
    aura(ctx,835,282,1180,980,'#fff1c5',flash)
    ctx.fillStyle=`rgba(255,214,153,${.46*flash})`
    ctx.fillRect(0,0,1280,720)
  }
  ctx.restore()
}
