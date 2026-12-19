// 局部坐标以钳口为原点，钢锋在 (-390, 0)。水面接触点固定在世界坐标 (1340, 590)。
const forgeQuench = (() => {
  const beat = 60 / 79
  const contact = 2.28
  const tau = Math.PI * 2
  const ease = (v, a, b) => smooth01((v-a)/(b-a))
  const mix = (a, b, k) => a+(b-a)*k

  function ramp(c, x, y, u, v, stops) {
    const g = c.createLinearGradient(x,y,u,v)
    stops.forEach(([p,color]) => g.addColorStop(p,color))
    return g
  }
  function shape(c, d, fill, edge, width=1) {
    const p = new Path2D(d)
    if (fill) {
      c.fillStyle = fill
      c.fill(p)
    }
    if (edge) {
      c.strokeStyle = edge
      c.lineWidth = width
      c.stroke(p)
    }
    return p
  }
  function oval(c, x, y, rx, ry, fill, angle=0) {
    c.beginPath()
    c.ellipse(x,y,rx,ry,angle,0,tau)
    c.fillStyle = fill
    c.fill()
  }
  function layer(c, alpha, paint) {
    if (alpha<=0) return
    c.save()
    c.globalAlpha *= Math.min(1,alpha)
    paint()
    c.restore()
  }
  // 断续的刀痕、麻点和剥蚀层，固定在各自的材质坐标上。
  function patina(c, path, box, count, seed, colors, size=1) {
    const [x,y,w,h] = box
    const r = seedRandom(seed)
    c.save()
    c.clip(path)
    for (let i=0;i<count;i++) {
      const a=x+w*r(), b=y+h*r()
      const l=(.25+Math.pow(r(),5)*9)*size, s=(.15+r()**3*2.6)*size
      const dy=(r()-.5)*l*.65
      c.fillStyle=colors[i%colors.length]
      c.beginPath()
      c.moveTo(a-l,b)
      c.lineTo(a-l*.43,b-s*.76)
      c.lineTo(a+l*.61,b+dy-s)
      c.lineTo(a+l,b+dy)
      c.lineTo(a+l*.32,b+s+dy*.4)
      c.closePath()
      c.fill()
    }
    c.restore()
  }

  const iron = sheet(830,560,c=>{
    c.translate(445,108)
    const black = ['#00061364','#99847926','#03081550','#c1bfad1c','#07071230']
    const body = shape(c,`M-197 -17 L196 -61 L193 13 L155 42
      Q71 90 83 181 Q91 235 166 247 L196 259 L204 329 L-235 355
      L-233 290 Q-223 273 -181 265 C-105 251 -76 196 -100 132
      Q-119 86 -193 65 Z`,ramp(c,-170,48,180,110,[
        [0,'#10141d'],[.14,'#343138'],[.32,'#110f17'],[.6,'#050917'],
        [.85,'#0c1019'],[1,'#57616a']]))
    patina(c,body,[-235,-60,440,400],9500,7,black,1.7)
    shape(c,'M-192 60 Q-87 94 -93 181 Q-95 227 -147 254 Q-108 234 -110 184 Q-112 105 -192 80Z','#66463859')
    shape(c,'M157 39 Q59 113 88 199 Q67 176 78 132 Q94 81 157 39','#aebdca64')
    shape(c,'M-233 290 L108 286 L195 259 L124 293 L-233 299Z','#68636561')
    shape(c,'M-232 296 L120 291 L120 335 L-234 353Z','#040913b5')
    // 砧角由椭圆状肩部收至一个略微上翘的尖端。
    const horn = shape(c,`M-413 -19 Q-358 -4 -291 -27 L-184 -62 L-132 -30
      L-161 67 C-250 66 -359 42 -413 -19Z`,ramp(c,-278,-37,-265,59,[
        [0,'#121421'],[.24,'#645045'],[.36,'#b07850'],[.43,'#472f27'],
        [.59,'#231e21'],[.84,'#090e19'],[1,'#050911']]))
    patina(c,horn,[-415,-60,290,135],2900,78,black)
    shape(c,'M-411 -18 Q-327 6 -179 -61 Q-314 10 -411 -18','#e2a5729f')
    const front = shape(c,`M-199 10 L134 13 L205 -36 L204 24 L140 76
      L-190 72 L-199 60 Z`,ramp(c,0,8,-2,76,[
        [0,'#ae7b58'],[.055,'#50352b'],[.18,'#261c1c'],[.82,'#090c15'],[1,'#030610']]))
    shape(c,'M134 14 L205 -38 L204 25 L139 76Z',ramp(c,130,24,205,4,[
      [0,'#565359'],[.1,'#171d29'],[.92,'#383e47'],[1,'#96a1aa']]))
    patina(c,front,[-200,-40,410,124],5400,76,black)
    for(let i=0;i<3;i++) {
      const x=-165+125*i
      oval(c,x,49,5,5,'#6d524066')
      oval(c,x,48,5,4.5,'#080910')
    }
    const face = shape(c,'M-199 11 L-148 -58 L203 -58 L205 -36 L135 15 L-161 14 L-167 12Z',
      ramp(c,0,-63,0,17,[[0,'#787679'],[.18,'#33343a'],[.55,'#5e4640'],[.9,'#966449'],[1,'#372828']]),
      '#f2c9a580',1.3)
    patina(c,face,[-200,-59,409,80],4500,813,['#07091561','#f4d2a83b','#100d172d'])
    shape(c,'M-193 10 L-14 11 L131 14 L201 -34 L135 17 L-101 15Z','#ffdfb570')
    shape(c,'M152 -23 l15 -11 20 0 -14 11Z','#090916','#cca27f',.8)
    aura(c,0,318,395,210,'#030912',.98)
  })

  const billet = 'M-390 0 L-356 -25 L-305 -26 L-296 -25 L-201 -26 L-196 -25 L-110 -26 L26 -26 L32 -21 L32 27 L26 32 L-176 32 L-181 31 L-274 32 L-344 31 L-382 10Z'
  function steelPlate(heat) {
    return sheet(900,164,c=>{
      c.scale(2,2)
      c.translate(400,40)
      const r = seedRandom(46)
      const hot=heat===2, red=heat===1
      const surface = shape(c,billet,ramp(c,-6,-26,-8,33,hot?
        [[0,'#ff6020'],[.13,'#fff8af'],[.22,'#ffffd1'],[.29,'#ff9e23'],[.55,'#ff4c09'],[.9,'#ba1c0b'],[1,'#ffb42a']]:
        red?[[0,'#ff6b38'],[.22,'#ba2410'],[.28,'#7d1510'],[.69,'#451419'],[1,'#fe7735']]:
        [[0,'#658096'],[.16,'#cfebf4'],[.25,'#f5ffff'],[.27,'#526677'],[.46,'#202e3c'],[.91,'#09101c'],[1,'#9bc8db']]))
      c.clip(surface)
      if (hot) {
        aura(c,-195,-3,205,44,'#fff98b',1)
        aura(c,-235,-7,156,26,'#fffdda',.97)
        aura(c,-330,-7,73,31,'#ffb41c',.82)
        aura(c,23,9,94,49,'#631210',.88)
      } else if (!red) {
        c.fillStyle=ramp(c,-390,13,25,-26,[[0,'#99daff77'],[.18,'#20354400'],[.43,'#08172b99'],
          [.57,'#a6e4ff80'],[.62,'#c2eaff1a'],[.75,'#101925af'],[1,'#07102655']])
        c.fillRect(-400,-30,440,65)
      }
      shape(c,'M-390 0 L-359 -15 L32 -14 L32 -10 L-352 -10Z', hot?'#fffaba':red?'#fd5b2c':'#d7f7ff')
      shape(c,'M-390 0 L-331 13 L-19 16 L31 14 L31 33 L-359 33Z',
        ramp(c,0,13,0,32,hot?[[0,'#ff9823'],[.4,'#ff5907'],[1,'#ffcd51']]:
          red?[[0,'#b64320'],[1,'#fe7b3d']]:[[0,'#426079'],[.77,'#a5c9db'],[1,'#f1ffff']]))
      shape(c,'M-390 0 L-354 -25 L-337 -25 L-353 -12 L-330 13Z',hot?'#fff1a7':red?'#ff6033':'#93b9ce')
      shape(c,'M-390 0 L-330 13 L-279 31 L-346 31Z',hot?'#ffa11d':red?'#a72b18':'#557a96')
      shape(c,'M-389 0 L-329 13 L-344 30 L-347 29 L-333 14Z',hot?'#fffbe7':red?'#ff9852':'#e3fcff')
      patina(c,surface,[-390,-26,425,58],2700,119,
        hot?['#ff48082e','#fffeaa48','#81210a21']:['#020b1b46','#e6faff30','#17243840'],.68)
      // 鳞片沿两侧开裂，受光的一边翘起。
      for(let i=0;i<225;i++){
        const x=-384+r()*413, y=(r()<.5?-24:26)+(r()-.5)*13
        const w=.27+r()**4*8, h=.3+r()**3*3.9
        c.save()
        c.translate(x,y)
        c.rotate((r()-.5)*.87)
        c.scale(w,h)
        c.globalAlpha=.27+r()*.7
        shape(c,'M-1 0 L-.2 -1 L.8 -.6 L1 .27 L.3 .01 L-.1 .86Z',hot?'#531810':'#09111e')
        shape(c,'M-1 0 L-.2 -1 L.8 -.6 L-.3 -.57Z',hot?'#fff28c':'#adccde')
        c.restore()
      }
      for(let i=0;i<158;i++){
        const x=-375+r()*407, y=-26+58*r()
        c.fillStyle=i%3?'#fffbe938':'#040a181c'
        c.fillRect(x,y,r()**3*42,.09+r()*.52)
      }
      shape(c,'M-389 0 L-344 30 L-124 31 L28 30',null,hot?'#ffef8f':red?'#ffa370':'#f5ffff',1.35)
    })
  }
  const coldSteel=steelPlate(0), emberSteel=steelPlate(1), whiteSteel=steelPlate(2)

  function tongHalf(lower) {
    return sheet(555,164,c=>{
      c.translate(38,lower?52:109)
      if(lower) c.scale(1,-1)
      const d=`M-23 -26 L-19 -37 Q6 -44 34 -39
        C74 -35 74 -11 108 -9 C156 -7 260 -58 489 -90 L496 -76
        C289 -44 174 9 112 10 Q84 13 60 -8 Q45 -24 24 -24 L-18 -26Z`
      const metal=shape(c,d,ramp(c,0,-42,0,-23,[
        [0,'#778593'],[.14,'#303844'],[.38,'#101622'],[.78,'#080d14'],[1,'#7a4633']]),'#060913',2)
      patina(c,metal,[-23,-91,520,103],3200,lower?12:62,['#0b0c1366','#fff2c32a','#02081185'])
      shape(c,'M-21 -34 Q12 -49 46 -36 C74 -26 81 -8 107 -9 C157 -8 264 -59 489 -89',
        null,lower?'#77614f':'#99a9b2',1.8)
      shape(c,'M-19 -27 L21 -26 Q47 -26 60 -9',null,'#c2865a',1.8)
      shape(c,'M114 7 Q151 8 251 -23',null,'#794432',1.4)
    })
  }
  const topJaw=tongHalf(false), lowJaw=tongHalf(true)

  const trough = sheet(1480,440,c=>{
    c.translate(740,178)
    const stone=['#09152188','#020e1776','#8acbd135','#99bcc32e','#1637446a']
    const wall=shape(c,'M-694 -6 Q-698 158 0 162 Q702 154 694 -6 L673 302 L-671 302Z',
      ramp(c,0,54,0,225,[[0,'#10293a'],[.37,'#31505e'],[.5,'#101e2a'],[1,'#030913']]))
    patina(c,wall,[-705,3,1410,241],17000,38,stone,2.6)
    c.fillStyle=ramp(c,0,135,0,258,[[0,'#03091300'],[1,'#030913']])
    c.fillRect(-685,135,1370,127)
    // 槽沿和水面共用同一透视椭圆。里壁的亮度在水线处骤降。
    const rim = new Path2D()
    rim.ellipse(0,-6,695,153,0,0,tau)
    c.fillStyle=ramp(c,-700,0,687,47,[[0,'#142734'],[.23,'#435560'],[.56,'#7795a2'],[.84,'#284657'],[1,'#34505d']])
    c.fill(rim)
    patina(c,rim,[-698,-160,1396,311],23500,9,stone,1.8)
    c.lineWidth=2.8
    c.strokeStyle='#c3f1ff76'
    c.stroke(rim)
    const inner=new Path2D()
    inner.ellipse(0,-8,632,125,0,0,tau)
    c.fillStyle=ramp(c,0,-136,0,-82,[[0,'#bdd7df'],[.065,'#234150'],[.27,'#162633'],[1,'#08141e']])
    c.fill(inner)
    patina(c,inner,[-640,-134,1280,55],6800,31,stone,1.24)
    const r=seedRandom(191)
    for(let i=0;i<850;i++) {
      const a=r()*tau, k=r()
      const x=(635+60*k)*Math.cos(a), y=(125+28*k)*Math.sin(a)-7
      oval(c,x,y,.5+r()**3*8,.2+r()**2*1.6,i%3?'#e2faff74':'#040c1c96',Math.sin(a*2)*.14)
    }
    for(let i=0;i<31;i++){
      const a=r()*tau
      c.save()
      c.translate(630*Math.cos(a),125*Math.sin(a)-8)
      c.scale(1,Math.sin(a)>0?1:-1)
      c.transform(1,0,Math.cos(a)*1.7,1,0,0)
      shape(c,'M0 0 l12 6 -3 5 9 9 -6 10 6 -10 -12 -8 2 -5Z','#02131dc4')
      c.restore()
    }
  })
  const pool = new Path2D()
  pool.ellipse(0,6,631,111,0,0,tau)
  const water=sheet(1280,240,c=>{
    const r=seedRandom(412)
    c.translate(640,120)
    c.clip(pool)
    c.fillStyle=ramp(c,0,-106,0,118,[[0,'#0a2634'],[.09,'#6798aa'],[.23,'#254e61'],
      [.49,'#103144'],[.71,'#081d30'],[.95,'#05202b'],[1,'#66a5ae']])
    c.fillRect(-640,-120,1280,240)
    aura(c,106,-46,438,96,'#88cfed',.58)
    aura(c,-451,-9,320,127,'#030f1f',.88)
    for(let i=0;i<4500;i++){
      const x=r()*1270-635, y=r()*224-105, w=.3+r()**4*46
      oval(c,x,y,w,.12+r()**3*1.26,i%4?'#02192936':'#c3eeff40',.035*Math.sin(y*.4+x*.07))
    }
    // 冰片有薄而透明的水下断面，向槽边聚集。
    for(let i=0;i<125;i++) {
      const a=r()*tau, radius=.69+r()*.31
      const x=619*radius*Math.cos(a), y=6+111*radius*Math.sin(a)
      c.save()
      c.translate(x,y)
      c.scale(2+r()**3*27,1+r()**3*6)
      c.transform(1,r()-.5,r()-.5,1,0,0)
      shape(c,'M-1 0 L-.2 -1 .83 -.4 1 .3 .1 .97 -.7 .69Z','#d1f6ff4c')
      shape(c,'M-1 0 L-.7 .69 .1 .97 1 .3 .88 .77 .04 1.39 -.8 .91Z','#80cade8a')
      shape(c,'M-1 0 L-.2 -1 .83 -.4 -.19 -.74Z','#e7ffffe6')
      c.restore()
    }
  })
  // 多尺度噪声扭动蒸汽边缘，缓存透明云团，逐帧只做位移、旋转和伸缩。
  function vapor(seed) {
    const r=seedRandom(seed)
    const field=Float32Array.from({length:4096},()=>r())
    function noise(x,y) {
      const ix=Math.floor(x), iy=Math.floor(y)
      const a=smooth01(x-ix), b=smooth01(y-iy)
      const k=(ix&63)+64*(iy&63)
      return mix(mix(field[k],field[(k+1)&4095],a),
        mix(field[(k+64)&4095],field[(k+65)&4095],a),b)
    }
    return sheet(256,256,c=>{
      const img=c.createImageData(256,256)
      for(let i=0;i<65536;i++){
        const x=(i%256-128)/128, y=((i>>8)-128)/128
        const u=x*3+noise(x*4,y*4)*1.7, v=y*3+noise(4+x*3,5+y*3)*1.6
        const f=noise(u,v)*.54+noise(2*u,2*v)*.27+noise(5*u,5*v)*.13+noise(11*u,11*v)*.06
        const a=smooth01(1-Math.hypot(x,y))
        const value=Math.round(161+f*87-y*16)
        img.data[i*4]=value
        img.data[i*4+1]=value+14
        img.data[i*4+2]=value+24
        img.data[i*4+3]=255*smooth01((f-.36)*2.6+a*.88)*Math.sqrt(a)
      }
      c.putImageData(img,0,0)
    })
  }
  const clouds=[vapor(160),vapor(317),vapor(23)]
  function puff(c,i,x,y,w,h,rotation,opacity) {
    layer(c,opacity,()=>{
      c.translate(x,y)
      c.rotate(rotation)
      c.drawImage(clouds[i%3],-w,-h,2*w,2*h)
    })
  }

  function fire(c,t,power) {
    const r=seedRandom(233)
    layer(c,power,()=>{
      c.globalCompositeOperation='lighter'
      aura(c,-36,-63,326,187,'#c52606',.53)
      aura(c,-32,-42,235,67,'#ea4307',.61)
      // 高温气流在火舌上方产生细小的折光。
      for(let i=0;i<17;i++){
        const x=-224+i*24
        const wave=Math.sin(t*5+i*3.7)*9
        const y=-82-41*Math.sin(i+t*1.6)
        c.beginPath()
        c.moveTo(x,y)
        c.bezierCurveTo(x+wave*3,y-36,x-wave*2,y-47,x+wave,y-111)
        c.bezierCurveTo(x-wave*1.4,y-45,x+wave*2.6,y-36,x,y)
        c.fillStyle=ramp(c,0,y,0,y-110,[[0,'#ff905815'],[1,'#ffad7400']])
        c.fill()
      }
      for(let i=0;i<34;i++){
        const x=r()*354-209, phase=(r()+t*(.68+r()*.65))%1
        const a=Math.sin(Math.PI*phase)
        const w=5+r()**2*33, h=(34+r()*103)*(.4+.65*a)
        const bend=22*Math.sin(phase*4.9+i)-18*phase
        const y=-33-phase*31
        c.fillStyle=ramp(c,x,y,x,y-h,[[0,'#ff991eaa'],[.34,'#ff52056b'],[.84,'#e643012a'],[1,'#ff780900']])
        c.globalAlpha=power*a*.69
        c.beginPath()
        c.moveTo(x-w,y)
        c.bezierCurveTo(x-w,y-h*.57,x+w+bend,y-h*.42,x+bend,y-h)
        c.bezierCurveTo(x+w*1.6+bend,y-h*.54,x-w*.18,y-h*.43,x+w,y)
        c.fill()
      }
    })
  }
  function sparks(c,t) {
    if(t>3.25) return
    const r=seedRandom(88)
    for(let i=0;i<176;i++){
      const burst=i<38
      const age=t-(burst?1.50+r()*.095:r()*2.9-1.32)
      const life=.48+r()*1.19
      const ox=burst?168:r()*403-222, oy=-31-r()*18
      const vx=(r()-.45)*(burst?360:204), vy=-(burst?85:28)-r()*262
      const g=burst?223:64
      const x=ox+age*vx+14*Math.sin(age*3+i), y=oy+vy*age+g*age*age
      const size=.46+2.04*r()**4
      if(age<0||age>life||y>13||x< -330) continue
      const a=(1-age/life)**.65*(.84+.16*Math.cos(t*20+i))
      const angle=Math.atan2(vy+2*g*age,vx+42*Math.cos(age*3+i))
      aura(c,x,y,7*size,4*size,'#ff4c03',.66*a,angle)
      layer(c,a,()=>oval(c,x,y,size*(burst?3.3:1.9),size*.55,i%3?'#ffc357':'#fff7be',angle))
    }
  }
  function forge(c,t,flight,heat) {
    c.save()
    c.translate(900,362)
    c.rotate(-.105)
    c.transform(1,0,.08*Math.cos(t*1.4),1,0,0)
    const light=(1-ease(t,1.56,2.07))*heat
    fire(c,t,light)
    c.drawImage(iron,-445,-108)
    layer(c,light,()=>{
      c.globalCompositeOperation='lighter'
      aura(c,-16,-5,239,86,'#e64004',.64)
      aura(c,-55,11,200,9,'#ff7715',.86)
      aura(c,137,9,54,47,'#cb4408',.72)
    })
    aura(c,-23,-1,214,10,'#1c0705',.93*(1-flight))
    sparks(c,t)
    c.restore()
  }

  function drawTongs(c,t,hot) {
    const gap=1-ease(t,1.265,1.5)
    const reach=1-ease(t,.81,1.44)
    if(reach>.998) return
    c.save()
    c.translate(460*reach,-74*reach)
    for(const lower of [true,false]){
      c.save()
      c.translate(108,3)
      c.rotate((lower?-1:1)*gap*.23)
      c.drawImage(lower?lowJaw:topJaw,-146,lower?-49:-112)
      aura(c,-92,lower?35:-31,70,12,'#fe590d',hot*.53*(1-gap*.66))
      c.restore()
    }
    oval(c,108,3,21,21,ramp(c,102,-17,108,25,[[0,'#91a4ac'],[.23,'#354353'],[.81,'#080f1b'],[1,'#95674e']]))
    oval(c,108,3,12,12,'#09111e')
    oval(c,108,2,10,10,ramp(c,108,-8,108,13,[[0,'#c9ccbf'],[.27,'#535661'],[.9,'#171c25'],[1,'#716151']]))
    c.restore()
  }

  function drawSteel(c,t,hot,white,glint) {
    c.drawImage(coldSteel,-400,-40,450,82)
    layer(c,hot,()=>c.drawImage(emberSteel,-400,-40,450,82))
    layer(c,white,()=>c.drawImage(whiteSteel,-400,-40,450,82))
    layer(c,hot,()=>{
      c.globalCompositeOperation='lighter'
      aura(c,-187,2,298,94,'#ec2a04',.33)
      aura(c,-191,-5,255,52,'#f65c06',white*.55)
    })
    if(glint>0) {
      const x=11-372*ease(t,3.83,4.78)
      const y=x< -330?13+(x+330)*.215:13
      layer(c,glint,()=>{
        c.globalCompositeOperation='lighter'
        aura(c,x,y,110,16,'#74c6ff',.48)
        aura(c,x,y,51,1.7,'#f3ffff',.97,.013)
        aura(c,x,y,13,14,'#b5e8ff',.9)
        aura(c,x,y,1,24,'#efffff',.62,.26)
        c.clip(new Path2D(billet))
        c.fillStyle=ramp(c,x-40,0,x+35,22,[[0,'#a9e6ff00'],[.51,'#defaff68'],[1,'#c1e8ff00']])
        c.fillRect(x-65,-30,120,64)
      })
    }
    drawTongs(c,t,hot*(.43+white*.57))
  }

  function surface(c,t,tipX,tipY,hot,white) {
    c.drawImage(trough,-740,-178)
    c.drawImage(water,-640,-120)
    c.save()
    c.clip(pool)
    const glow=(.2+.8*ease(t,1.62,2.21))*hot
    const pos=mix(-435,tipX,ease(t,1.56,2.22))
    aura(c,pos,-6,291,148,'#ff4309',glow*.81)
    aura(c,pos,6,92,164,'#ff941e',glow*.81)
    // 反光被水纹截成水平的、逐渐破碎的笔触。
    const r=seedRandom(511)
    for(let i=0;i<245;i++){
      const y=-101+r()*221, k=Math.sin(t*4+i*.7+y*.1)
      const x=pos+(r()+r()-1)*(80+Math.abs(y)*1.25)+k*12
      const w=.9+r()**3*48
      const alpha=(.09+.7*r()**2)*(.7+.3*k)
      c.globalAlpha=alpha*(glow+.52*(1-hot))
      const h=.19+r()**2*1.5
      if(hot>0) layer(c,hot,()=>oval(c,x,y,w,h,i%4?'#ff873a':'#fff1aa'))
      if(hot<1) layer(c,1-hot,()=>oval(c,x,y,w,h,i%4?'#76bbd6':'#e1ffff'))
    }
    c.globalAlpha=1
    if(tipY<0 && t>1.9) {
      const shift=Math.max(-tipY,0)
      layer(c,.4*ease(t,1.9,2.2),()=>{
        for(let i=0;i<115-shift;i+=3){
          const x=tipX+Math.sin(i*.37+t*4)*(2+i*.08)
          const w=Math.min(28,1+i*.9)
          c.fillStyle=white>.3?'#ffbb53':'#8cc0d0'
          c.fillRect(x-w,i+shift,w*2,1.7)
        }
      })
    }
    c.restore()
  }
  function mist(c,t,front) {
    const age=t-contact
    const r=seedRandom(front?211:124)
    if(!front) {
      for(let i=0;i<12;i++){
        const x=-601+i*116+Math.sin(i+t*.6)*38
        puff(c,i,x,-102+Math.cos(i+t)*10,162,32+r()*65,.04,.25+r()*.25)
      }
    }
    if(age<0) return
    // 第一股蒸汽沿两侧翻出，随后贴着刃面缓慢卷起，前景先散。
    for(let i=0;i<38;i++){
      const s=age-r()**2*.82
      const side=i%2?1:-1
      const dx=side*(27+r()**2*300), speed=145+238*r()
      const life=.72+r()*1.19
      const w=54+r()*137, h=73+r()*150
      const angle=(r()-.5)*1.1
      if(s<=0||s>=life) continue
      const a=s/life
      const grow=1-Math.exp(-4*s)
      const x=dx*(1-Math.exp(-2*s))+Math.sin(s*5+i)*29*grow
      const y=4-speed*s*(1-.19*s)
      const opacity=ease(s,0,.106)*(1-ease(a,.27,1))*(front?.41:.73)
      puff(c,i,x,y,w*(.27+grow),h*(.15+grow),angle+side*s*.84,opacity)
    }
  }
  function ripples(c,t,hot) {
    const age=t-contact
    if(age<0) return
    c.save()
    c.clip(pool)
    const r=seedRandom(454)
    for(let j=0;j<9;j++){
      const s=age-j*.207
      if(s<=0 || s>2.2) continue
      const radius=25+325*(s**.79)
      for(let i=0;i<19;i++){
        const a=i*tau/19, len=.08+r()*.27
        c.globalAlpha=(1-s/2.2)*(.19+.72*r())*(1-j*.077)
        c.lineWidth=.49+r()*1.48
        c.strokeStyle=i%4===0?'#041623':hot>.52?'#ffcd92':'#b5f2ff'
        c.beginPath()
        c.ellipse(0,0,radius,radius*.195+r()*2,0,a,a+len)
        c.stroke()
      }
    }
    c.restore()
  }

  function splash(c,t,tipX,tipY) {
    const age=t-contact
    if(age<0) return
    const r=seedRandom(661)
    if(age<1.16) {
      for(let i=0;i<124;i++){
        const s=age-r()**2*.29
        const vx=(r()-.5)*740, vy=86+Math.pow(r(),1.5)*430, z=(r()-.42)*119
        const x=s*vx, y=s*(s*697-vy+z), radius=.43+r()**3*2.9
        if(s<0 || y>s*z) continue
        const a=1-s*.86
        const rot=Math.atan2(1394*s-vy+z,vx)
        layer(c,a,()=>{
          oval(c,x,y,radius*2.05,radius,'#83bcd3bb',rot)
          oval(c,x-.44,y-radius*.33,radius*1.49,radius*.46,'#e8ffff',rot)
        })
      }
      for(let j=0;j<2;j++){
        const s=age-j*.17
        if(s<0 || s>.51) continue
        const k=4*(s/.51)*(1-s/.51), w=26+208*s
        layer(c,k,()=>{
          c.fillStyle=ramp(c,0,-76*k,0,13,[[0,'#e5ffffc9'],[.67,'#a9e4f2ad'],[1,'#71b5d400']])
          c.beginPath()
          c.moveTo(-w-29,11)
          for(let i=0;i<=46;i++){
            const n=i/23-1
            const y=-k*(4+Math.abs(n)**2*(13+66*r()**2))
            c.lineTo(n*w,y)
          }
          c.lineTo(w+29,11)
          c.fill()
        })
      }
    }
    if(tipY<0 && t>3.4){
      for(let i=0;i<9;i++){
        const s=t-4.03-i*.129
        if(s<0||s>.42) continue
        const x=tipX+Math.sin(i)*4
        const y=tipY+860*s*s
        if(y<0){
          oval(c,x,y,1.6,3.5,'#d3faff')
          aura(c,x,y,5,7,'#87dfff',.42)
        } else {
          const a=Math.sqrt(-tipY/860)
          const w=2+166*(s-a)
          layer(c,1-(s-a)*5,()=>{
            c.strokeStyle='#bef5ff'
            c.lineWidth=.87
            c.beginPath()
            c.ellipse(x,0,w,w*.21,0,0,tau)
            c.stroke()
          })
        }
      }
    }
  }

  // 火钳一抬，第一行随钢坯偏转；入水后，热字从边缘冷却成钢蓝。
  function temper(c,t,dive,recoil,shock) {
    const cool=ease(t,contact,contact+.64)
    const heat=1-cool
    const drift=18*Math.sin(t*1.13)
    const rand=seedRandom(137)
    c.save()
    const line=shotLines[0]
    const split=line.indexOf('，')+1
    c.translate(101+drift+35*dive,230-70*dive+45*recoil+shock*6)
    c.rotate(-.113+.085*dive)
    for(const [i,char] of [...line.slice(0,split)].entries()){
      const x=[0,67,146,239,319,381,444,501][i]
      const y=[-3,1,-10,-12,3,2,1,0][i]
      const size=[72,53,91,96,53,57,58,47][i]
      const a=ease(t,.015+i*.144,.46+i*.144)
      const burning='烈火'.includes(char)
      if(burning) {
        aura(c,x,y,139,112,'#ff4b06',heat*a*.53)
        for(let j=0;j<48;j++) {
          const f=(t*(.4+rand()*.6)+rand())%1
          const px=x+rand()*96-45+19*Math.sin(4*f+j)
          const py=y+23-f*(66+90*rand())
          layer(c,Math.sin(Math.PI*f)*heat*a,()=>{
            oval(c,px,py,.6+rand()*.8,rand()*3.2+.6,'#ffb356',.26)
          })
        }
      }
      letter(c,char,x,y+10*(1-a),size,i===0?'#ceebff':'#f3e9d7',0,a)
      if(burning) {
        letter(c,char,x,y+10*(1-a),size,'#ffad4f',0,heat*a)
        layer(c,cool*(1-ease(t,2.61,3.49)),()=>{
          puff(c,2,x,y-88*cool,145,82,-.52,.81)
        })
      }
    }
    c.restore()
    if(t<2.12) return
    // 冷光从水下穿过字面，拖出断续的反光，收尾指向钢锋。
    c.save()
    c.translate(134+51*recoil,447+25*recoil)
    c.rotate(-.055)
    const wet=ease(t,2.18,3.8)
    const sweepX=wet*610
    const light=ramp(c,0,0,670,0,[[0,'#49739b00'],[.18,'#75cbfa91'],[.68,'#74b6d450'],[1,'#6bc5ef00']])
    layer(c,wet,()=>shape(c,'M-22 1Q220 -9 661 3Q267 -4 -22 4Z',light))
    for(const [i,char] of [...line.slice(split)].entries()){
      const a=ease(t,2.13+i*.133,2.59+i*.133)
      const x=[0,64,150,249,333,398,463,518][i]
      const cold='极冷'.includes(char)
      const size=cold?99:char==='。'?51:60
      const y=-size*.57-5+19*(1-a)
      const flare=Math.exp(-(((sweepX-x)/53)**2))
      aura(c,x,y,116,95,'#84d5ff',.33*a*flare)
      letter(c,char,x+1,y+2,size,'#355e78',0,a)
      letter(c,char,x,y,size,cold?'#aedeff':'#e2eaf1',0,a)
      letter(c,char,x,y,size,'#fff9d5',0,flare*a)
      c.save()
      c.translate(0,3)
      c.scale(1,-.46)
      letter(c,char,x+3*Math.sin(i+t*4),y,size,'#8edfff',0,a*.24)
      c.restore()
    }
    for(let i=0;i<55;i++){
      const x=rand()*586-46, y=rand()**2*61
      const brightness=.52+.47*Math.sin(3*t+i)
      layer(c,wet*brightness,()=>oval(c,x,y,rand()*29+.2,.3+rand()*.68,i%4?'#071729':'#598fac'))
    }
    c.restore()
  }

  return function render(c,time) {
    const t=Math.max(0,Math.min(5.3,time))
    const age=t-contact
    const flight=ease(t,1.55,2.245)
    const swing=ease(t,1.65,2.25)
    const lift=ease(t,3.2,4.53)
    const settle=ease(t,3.92,5.29)
    const turn=ease(t,4.08,4.97)
    const pulse=.89+.074*Math.cos(t*tau/beat)+.031*Math.sin(19*t)
    const white=(1-ease(age,.005,.55))*pulse
    const hot=1-ease(age,.17,1.45)
    const angle=mix(-.105,-Math.PI*.5,swing)+turn*.418
    const gripX=mix(1070.68,1340,flight)+turn*98
    // 下落用一条连续抛物线越过水位，入水之前没有减速停顿。
    const down=t-1.931
    const fall=200+1500*(down*down-.349*.349)
    const sink=200+1047*age-819*age*age
    const gripY=t<contact
      ? mix(311.84,fall,ease(t,1.55,1.93))
      : mix(age<.639?sink:534.62,113+settle*5,lift)
    const tipX=gripX-390*Math.cos(angle)-1340
    const tipY=gripY-390*Math.sin(angle)-590
    const orbit=ease(t,-.45,1.96)
    const dive=ease(t,1.56,2.49)
    const recoil=ease(t,2.55,4.98)
    const zoom=1.035+.115*orbit+.14*dive-.27*recoil
    const panX=mix(874+41*orbit,1340,dive)-28*settle+59*Math.sin(dive*Math.PI)
    const panY=328-11*orbit+217*dive-90*recoil-131*Math.sin(flight*Math.PI)-48*Math.sin(dive*Math.PI)
    const shock=age<0?0:Math.sin(age*57)*Math.exp(-age*13)
    c.save()
    c.lineJoin='round'
    c.lineCap='round'
    layer(c,ease(age,.02,1.63),()=>{
      aura(c,968,292,734,660,'#072037',.96)
      aura(c,1086,221,483,497,'#83cbe7',.56)
      aura(c,855,703,1120,544,'#021420',.91)
    })
    c.translate(896+3*shock,362+6*shock)
    c.scale(zoom,zoom)
    c.translate(-panX,-panY)
    layer(c,1-dive*.74,()=>forge(c,t,flight,pulse))
    aura(c,907,343,433,304,'#030a16',dive*.89)
    c.save()
    c.translate(1340,590)
    surface(c,t,tipX,tipY,hot,white)
    mist(c,t,false)
    c.restore()

    // 水下折射与水上轮廓分开裁切。钢在水面以下迅速隐没。
    const submerged=age>=0 && tipY>=0
    function tool() {
      c.translate(gripX,gripY)
      c.rotate(angle)
      drawSteel(c,t,hot,white,ease(t,3.83,4.37)*(1-ease(t,4.82,5.28)))
    }
    if(submerged){
      c.save()
      c.translate(1340,590)
      c.clip(pool)
      c.beginPath()
      c.rect(-620,0,1240,117)
      c.clip()
      // 水下按深度衰减，横向细波让折射的边沿轻轻错开。
      for(let depth=0;depth<Math.min(tipY*.74,100);depth+=4){
        layer(c,.62*(1-ease(depth,0,100)),()=>{
          c.beginPath()
          c.rect(-90,depth,180,4)
          c.clip()
          c.translate(depth*.23+Math.sin(depth*.39+t*6)*depth*.053,0)
          c.scale(1,.74)
          c.translate(0,gripY-590)
          c.rotate(angle)
          c.drawImage(coldSteel,-400,-40,450,82)
          layer(c,hot,()=>c.drawImage(emberSteel,-400,-40,450,82))
          layer(c,white,()=>c.drawImage(whiteSteel,-400,-40,450,82))
        })
      }
      aura(c,0,4,139,83,'#f44808',hot*.65)
      c.restore()
    }
    c.save()
    if(submerged) {
      c.beginPath()
      c.rect(0,-700,2600,1290)
      c.clip()
    }
    tool()
    c.restore()
    c.translate(1340,590)
    ripples(c,t,hot)
    if(submerged){
      aura(c,0,0,105,16,'#d3faff',.58)
      aura(c,0,-11,163,126,'#ff7820',hot*.62)
    }
    splash(c,t,tipX,tipY)
    mist(c,t,true)
    for(let i=0;i<5;i++){
      puff(c,i,-620+i*282+33*t,77+13*Math.sin(i+t),236,56,-.06,.16)
    }
    c.restore()
    layer(c,dive,()=>{
      c.fillStyle=ramp(c,0,0,778,0,[[0,'#040b16d8'],[.58,'#040c19ae'],[1,'#040c1900']])
      c.fillRect(0,0,778,720)
    })
    temper(c,t,dive,recoil,shock)
  }
})()

function drawShot(ctx,t) {
  forgeQuench(ctx,t)
}
