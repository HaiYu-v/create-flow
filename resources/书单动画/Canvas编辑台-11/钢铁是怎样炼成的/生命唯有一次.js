// 《钢铁是怎样炼成的》 · 生命唯有一次
// 以案脚为近景，水面为中景。所有运动均用镜头内的绝对时间求值。
const lifeStill = (() => {
  const tau = Math.PI * 2
  const beat = 60 / 79
  const ease = (t, a, b) => smooth01((t-a)/(b-a))
  const bell = x => Math.exp(-x*x)

  function ramp(c,x,y,u,v,stops) {
    const g = c.createLinearGradient(x,y,u,v)
    stops.forEach((s,i) => {
      if (typeof s === 'string') g.addColorStop(i/(stops.length-1),s)
      else g.addColorStop(s[0],s[1])
    })
    return g
  }
  function oval(c,x,y,w,h,fill,angle=0) {
    c.beginPath()
    c.ellipse(x,y,w,h,angle,0,tau)
    c.fillStyle=fill
    c.fill()
  }
  function stroke(c,color,width) {
    c.strokeStyle=color
    c.lineWidth=width
    c.stroke()
  }
  function line(c,x,y,u,v,color,w=1) {
    c.beginPath()
    c.moveTo(x,y)
    c.lineTo(u,v)
    stroke(c,color,w)
  }
  function shape(c,d,fill,edge,width=1) {
    const p=new Path2D(d)
    if(fill) {
      c.fillStyle=fill
      c.fill(p)
    }
    if(edge) {
      c.strokeStyle=edge
      c.lineWidth=width
      c.stroke(p)
    }
    return p
  }
  function layer(x,y,w,h,scale,paint) {
    const canvas=sheet(Math.ceil(w*scale),Math.ceil(h*scale),c=>{
      c.scale(scale,scale)
      c.translate(-x,-y)
      c.lineCap='round'
      c.lineJoin='round'
      paint(c)
    })
    return c=>c.drawImage(canvas,x,y,w,h)
  }

  // 远岸的银桦。枝条随分叉渐细，树皮的横斑只落在受光的一侧。
  const shore=layer(410,-100,1160,550,1,c=>{
    const random=seedRandom(708)
    function bough(x,y,len,angle,r,depth) {
      const a=angle+(random()-.5)*.42
      const u=x+Math.sin(a)*len
      const v=y-Math.cos(a)*len
      const mx=(x+u)/2+(random()-.5)*len*.14
      const my=(y+v)/2
      c.beginPath()
      c.moveTo(x-r,y)
      c.quadraticCurveTo(mx-r*.78,my,u-r*.54,v)
      c.lineTo(u+r*.54,v)
      c.quadraticCurveTo(mx+r*.75,my,x+r,y)
      c.fillStyle=r>2.4?'#243644':'#192b39'
      c.fill()
      c.beginPath()
      c.moveTo(x-r,y)
      c.quadraticCurveTo(mx-r*.78,my,u-r*.54,v)
      stroke(c,r>2?'#b6c5bf':'#cfbea2',Math.max(.31,r*.56))
      if(r>3) {
        for(let i=0;i<len/3;i++) {
          const f=random()
          const px=x*(1-f)**2+2*f*(1-f)*mx+u*f*f-r*(1-.46*f)
          const py=y+(v-y)*f
          line(c,px,py,px+r*random()*1.6,py-random()*2,'#152732',random()*2)
        }
      }
      if(depth<=0) return
      bough(u,v,len*(.69+random()*.2),a*.94,r*.76,depth-1)
      const side=random()>.5?1:-1
      bough(u,v,len*(.44+random()*.29),a+side*(.28+random()*.7),r*.43,depth-1)
      if(depth>3) bough(mx,my,len*.61,a-side*.72,r*.45,depth-2)
    }
    for(let i=0;i<42;i++) {
      const x=525+random()*945
      c.globalAlpha=(.04+random()*.17)*smooth01((x-515)/165)
      bough(x,432,22+random()*50,(random()-.5)*.4,2+random()*5,5)
    }
    for(const [x,len,a,r,opacity] of [[1092,84,.22,6,.26],[1180,122,-.19,10,.43],
      [1216,97,.09,7,.38],[1331,139,-.24,13,.59],[1448,114,-.36,11,.57],[623,68,.12,5,.13]]) {
      c.globalAlpha=opacity
      bough(x,439,len,a,r,8)
    }
    c.globalAlpha=1
    c.globalCompositeOperation='destination-in'
    c.fillStyle=ramp(c,0,290,0,430,['#ffffff','#ffffff90','#ffffff00'])
    c.fillRect(410,-100,1160,550)
  })
  const haze=layer(215,230,1420,250,1,c=>{
    const random=seedRandom(386)
    for(let i=0;i<140;i++){
      const x=430+random()*1080
      const y=410-random()**2*132
      aura(c,x,y,50+random()*195,5+random()*33,i%3?'#c8e0e1':'#708b9e',
        random()*.09*smooth01((x-430)/325),(random()-.5)*.21)
    }
  })

  // 一道水天线下面的碎光，越靠近镜头笔触越宽。
  const lake=layer(-160,394,1760,490,1,c=>{
    const random=seedRandom(657)
    c.fillStyle=ramp(c,0,394,0,790,[[0,'#19324600'],[.09,'#223d52'],[.31,'#102638'],
      [.64,'#091826'],[1,'#030914']])
    c.fillRect(-160,394,1760,490)
    aura(c,817,427,456,44,'#b9cfce',.28)
    aura(c,737,490,199,237,'#f4b46e',.21,-.16)
    for(let i=0;i<290;i++) {
      const x=410+random()*1060
      const w=1+random()*28
      const h=random()*167
      aura(c,x,418+h*.38,w,h+1,i%5?'#0a1a2b':'#98aabb',.025+random()*.09)
    }
    for(let i=0;i<5100;i++) {
      const d=random()**1.6
      const y=419+d*453
      const x=random()*1790-170
      const w=2+random()**3*(65+d*137)
      c.globalAlpha=(.04+random()*.25)*(.45+.55*bell((x-800)/500))
      line(c,x,y,x+w,y+(random()-.5)*(1+d*3),i%3?'#020919':'#658397',.25+random()*(.5+d*2.6))
    }
    for(let i=0;i<940;i++) {
      const y=420+random()**1.8*357
      const d=(y-420)/360
      const x=754-d*92+(random()+random()-1)*(115+d*148)
      c.globalAlpha=bell((x-754+d*92)/75)*(.1+random()*.39)*(1-d*.9)
      line(c,x,y,x+2+random()*(24+d*57),y+.25,i%4?'#db9651':'#fff1bf',random()*1.3+.28)
    }
    c.globalAlpha=1
    // 远岸将散未散的前一圈波纹。
    for(const r of [61,83,119,154]) {
      c.beginPath()
      c.ellipse(693,447,r,r*.078,0,.12,Math.PI*1.62)
      stroke(c,ramp(c,551,0,824,0,['#6e96ab00','#a4c1cc65','#ffe1a475','#8db1c000']),.84)
    }
    c.fillStyle=ramp(c,100,0,743,0,['#020a15ed','#041020ac','#06111a00'])
    c.fillRect(-160,394,940,490)
    c.globalCompositeOperation='destination-in'
    c.fillStyle=ramp(c,0,394,0,434,['#ffffff00','#ffffff'])
    c.fillRect(-160,394,1760,490)
  })

  // 橡木案板、端面和磨圆的案沿，沿木纹画出节疤与细裂。
  const oak=layer(730,403,825,365,1.25,c=>{
    const random=seedRandom(764)
    const top='M827 464 L1560 423 L1560 663 L768 597 Q764 596 767 589 Z'
    shape(c,'M766 592 L1559 649 L1559 752 L768 672 Q762 669 764 658 Z',
      ramp(c,0,587,-6,670,['#855134','#39261e','#130f12','#211819','#060c14']))
    shape(c,'M767 659 L1550 733 L1550 781 L778 708 Z','#070c13')
    c.save()
    c.clip(new Path2D('M765 595 L1554 658 L1554 748 L764 670 Z'))
    for(let i=0;i<1600;i++) {
      const x=761+random()*726
      const y=593+.086*(x-760)+random()*87
      const w=3+random()**2*148
      c.globalAlpha=random()*.26
      line(c,x,y,x+w,y+w*.087+random()*2,i%4?'#03080f':'#c0804b',random()*2.7)
    }
    c.restore()
    for(const [y,s,color,w] of [[600,.082,'#f1ab6966',2],[605,.082,'#050611cd',3],
        [641,.09,'#07090e',6],[646,.091,'#9560446e',1],[665,.098,'#b679413d',2]]) {
      line(c,766,y,1540,y+s*774,color,w)
    }
    c.save()
    c.clip(shape(c,top,ramp(c,0,439,0,623,['#1b1618','#70452b','#513222','#251c1b'])))
    aura(c,870,517,434,134,'#c58843',.65)
    aura(c,817,512,119,108,'#ffc363',.42)
    for(let i=0;i<3350;i++) {
      const x=702+random()*842
      const v=random()*152
      const y=458+v+(x-815)*(v*.001-.057)
      const w=4+random()**3*280
      const amp=random()*2
      const phase=random()*6
      c.beginPath()
      for(let j=0;j<=14;j++) {
        const u=x+w*j/14
        const knot=bell((u-866)/54)*bell((v-115)/14)
        const py=y+(u-x)*(v*.001-.057)+amp*Math.sin(u*.031+phase)+(v<115?-6:6)*knot
        c.lineTo(u,py)
      }
      c.globalAlpha=.05+random()*.32
      stroke(c,i%4?'#2a1211':'#ffcf78',.25+random()**3*2)
    }
    c.globalAlpha=1
    for(let i=0;i<14;i++) {
      c.beginPath()
      c.ellipse(865,574,6+i*2.6,1+i*.44,.053,0,tau)
      stroke(c,i%3?'#2c151472':'#eab27060',.7)
    }
    for(const y of [491,529,575]) {
      const dy=(y-458)*.001-.057
      line(c,758,y,1560,y+802*dy,'#170e0dd9',2)
      line(c,758,y+1.6,1560,y+802*dy+1.6,'#fdc87d80',1)
    }
    c.fillStyle=ramp(c,839,0,1340,0,['#150a0a00','#1d10143a','#070e1acb'])
    c.fillRect(740,410,820,280)
    c.restore()
    shape(c,'M766 594 Q768 598 775 598 L1535 662 M767 590 L827 464 L1310 437',
      null,ramp(c,769,0,1200,0,['#ffde8f','#ca9056','#986f4a20']),1.7)
    for(let i=0;i<186;i++) {
      const x=768+random()**2*410
      const y=597+(x-768)*.084+random()*3
      line(c,x,y,x+random()*13,y+.6,i%3?'#270e0c9e':'#ffd794ab',.3+random()*1.7)
    }
    aura(c,1024,537,233,24,'#180d0b',.87,.079)
    aura(c,914,530,122,22,'#090610',.94,.044)
    oval(c,892,527,79,12,'#130b0acd')
  })

  // 黄铜烛台的旋压轮廓。高光在各处随半径收放。
  const candle=layer(795,212,186,340,1.75,c=>{
    const random=seedRandom(293)
    c.translate(887,0)
    const metal=(r,offset=0)=>ramp(c,-r+offset,0,r+offset,0,[
      [0,'#efb161'],[.035,'#67351c'],[.13,'#a65721'],[.22,'#f7b34f'],[.267,'#fff1ac'],
      [.315,'#d78a39'],[.41,'#8d431d'],[.51,'#512419'],[.67,'#211419'],
      [.78,'#452821'],[.88,'#715042'],[.955,'#24202a'],[1,'#99a1a0']])
    function turned(profile) {
      for(let i=1;i<profile.length;i++) {
        const [top,a]=profile[i-1]
        const [bottom,b]=profile[i]
        const h=bottom-top
        for(let y=0;y<h;y+=.5) {
          const r=a+(b-a)*smooth01(y/h)
          c.fillStyle=metal(r)
          c.fillRect(-r,top+y,2*r,.85)
        }
      }
    }
    function bead(y,r,h) {
      oval(c,0,y+1.3,r+.6,h+1,'#291415')
      oval(c,0,y,r,h,metal(r))
      c.beginPath()
      c.ellipse(0,y-.25,r,h,0,.15,Math.PI-.09)
      stroke(c,ramp(c,-r,0,r,0,['#e58738','#fff8b6','#d2772f','#351b17','#bc8253']),1.15)
      oval(c,-r*.46,y+h-.55,r*.096,.67,'#fff2bb')
    }
    bead(521,72,11)
    bead(518,70,10)
    turned([[479,12],[489,20],[495,22],[506,51],[513,62],[518,68]])
    bead(510,59,6)
    bead(503,44,5)
    turned([[416,14],[426,10],[440,9],[452,15],[461,20],[473,15],[486,14],[493,25],[501,39]])
    bead(490,22,3)
    bead(484,16,2)
    bead(473,16,2)
    bead(449,15,2.5)
    bead(439,11,2)
    bead(427,15,3)
    turned([[406,47],[412,41],[421,26],[426,15]])
    bead(406,48,7)
    oval(c,0,405,45,5,ramp(c,-42,0,43,0,['#71351e','#ffbd54','#73331b','#281819']))
    turned([[390,25],[398,23],[402,25],[406,28]])
    bead(392,26,3)
    oval(c,0,391,24,2.2,'#5d2d1b')
    c.save()
    c.globalCompositeOperation='source-atop'
    for(let i=0;i<2700;i++) {
      const x=random()*150-75
      const y=390+random()*147
      line(c,x,y,x+random()*2,y+.25,i%3?'#2d10105b':'#ffefae66',.25+random()*.77)
    }
    c.restore()
    // 半透明蜂蜡，凹下去的蜡池与数次熄灭后留下的凝蜡。
    const wax='M-18 247 Q-13 242 -7 246 Q0 252 8 247 Q16 241 18 248 L18.6 389 Q9 395 -18 391 Z'
    c.save()
    c.clip(shape(c,wax,ramp(c,-18,0,19,0,[[0,'#f9cf85'],[.13,'#f4cf91'],[.33,'#ddb67c'],
      [.6,'#af7645'],[.84,'#71422d'],[.95,'#553328'],[1,'#b1936f']])))
    aura(c,-3,249,51,85,'#ffe8a7',.98)
    aura(c,0,395,43,54,'#321a1d',.82)
    for(let i=0;i<1150;i++) {
      const x=random()*38-19
      const y=246+random()*151
      line(c,x,y,x+random()*.8,y+random()*3,i%3?'#81512c25':'#ffe4ae59',.52)
    }
    c.restore()
    for(const [x,y,w] of [[-14,298,3],[-8,273,2.6],[-5,335,2.4],[3,285,3.2],[13,317,3.5],[17,267,2]]) {
      c.save()
      c.translate(x,0)
      const length=y-249
      c.beginPath()
      c.moveTo(-w*1.45,248)
      c.bezierCurveTo(-w,255,-.6,y-length*.26,-w,y-5)
      c.bezierCurveTo(-w*1.4,y+3,w*1.72,y+3,w,y-6)
      c.bezierCurveTo(.33,y-length*.25,w,259,w*1.55,248)
      c.fillStyle=ramp(c,-w,0,w*1.4,0,['#ffd78a','#fff1bc','#dcaa63','#925222','#59311e'])
      c.shadowOffsetX=1.3
      c.shadowOffsetY=2
      c.shadowBlur=2
      c.shadowColor='#592305aa'
      c.fill()
      c.shadowColor='transparent'
      oval(c,-w*.55,y-4,.65,2,'#fff4bf')
      c.restore()
    }
    shape(c,'M-18 248 Q-17 242 -9 245 Q0 250 11 245 Q19 242 18 249 Q15 258 8 254 C2 251 -1 264 -9 256 Q-11 252 -18 255 Z',
      ramp(c,-18,0,18,0,['#fff1c6','#ffdc8d','#c8873e']))
    shape(c,'M-15 246 Q-2 250 13 245 Q8 253 -5 251 Z','#ab602a','#ffeba2',1)
    shape(c,'M0 249 Q1 244 -2 240 Q-5 236 -2 231',null,'#37201b',2.6)
    line(c,-2,232,-3,236,'#ec8144',1.3)
  })

  // 枯枝：把树皮高光画在向着斜光的一面，枝梢留出独立的水珠轮廓。
  const twig=layer(508,-173,678,448,1.5,c=>{
    const random=seedRandom(188)
    function limb(points) {
      for(let i=1;i<points.length;i++) {
        const [x,y,a]=points[i-1]
        const [u,v,b]=points[i]
        const len=Math.hypot(u-x,v-y)
        const nx=(v-y)/len
        const ny=(x-u)/len
        const r=(a+b)*.5
        const mx=(x+u)*.5
        const my=(y+v)*.5
        const bark=ramp(c,mx-nx*r,my-ny*r,mx+nx*r,my+ny*r,
          ['#42515a','#18202a','#16151a','#39261e','#9b6840','#f5c782'])
        c.beginPath()
        c.moveTo(x-a*nx,y-a*ny)
        c.lineTo(u-b*nx,v-b*ny)
        c.lineTo(u+b*nx,v+b*ny)
        c.lineTo(x+a*nx,y+a*ny)
        c.fillStyle=bark
        c.fill()
        oval(c,x,y,a,a,bark)
        line(c,x+a*nx,y+a*ny,u+b*nx,v+b*ny,'#f7d7959c',Math.min(1.2,.22+r*.23))
        for(let j=0;j<len*r*.48;j++) {
          const f=random()
          const k=random()*2-1
          const offset=(a+(b-a)*f)*k
          const px=x+(u-x)*f+nx*offset
          const py=y+(v-y)*f+ny*offset
          const l=Math.min(1-f,random()*8/len)
          line(c,px,py,px+(u-x)*l+nx*(random()-.5),py+(v-y)*l,
            j%3?'#0a121cb0':'#eabe7877',.3+random()*.93)
        }
      }
    }
    limb([[1065,-122,24],[960,-52,18],[925,-11,14],[847,32,11],[806,46,9],
      [775,79,7],[764,109,6],[747,127,5],[752,155,4],[742,181,3.4],
      [743,212,2.5],[732,231,1.7],[731,246,.85]])
    limb([[806,46,6],[752,57,5],[725,55,4],[673,73,3],[645,74,2.2],[605,94,.96],[577,100,.17]])
    limb([[683,70,2],[657,49,1.3],[631,40,.4],[624,29,.13]])
    limb([[647,74,1.9],[635,101,1.3],[620,117,.17]])
    limb([[751,127,3],[716,120,2],[688,126,1.6],[679,143,1],[650,158,.12]])
    limb([[691,125,1.3],[670,113,.7],[648,113,.14]])
    limb([[743,181,2.3],[723,176,1.6],[704,188,.86],[696,205,.23]])
    limb([[774,82,4],[796,107,2.5],[797,137,1.2],[814,162,.18]])
    limb([[796,125,1.1],[783,147,.2]])
    limb([[878,15,4],[914,41,3],[941,45,2],[953,64,.81],[974,77,.24]])
    limb([[917,41,1.9],[926,76,1.2],[943,95,.2]])
    for(const [x,y,angle] of [[723,176,-.9],[732,230,.5],[635,100,.36],[797,133,-.75],
      [680,142,.58],[650,74,-1.5],[742,207,-.4],[916,41,-1.1],[716,121,.31]]) {
      oval(c,x,y,2.4,5.5,'#30211b',angle)
      oval(c,x+1,y-1,.73,3.8,'#e9ae60',angle)
    }
  })

  // 页边的三代读者侧影，随纸张一同卷起。
  function bookplate(c) {
    const ink='#522914'
    c.save()
    c.translate(81,41)
    c.scale(1.14,1)
    c.globalAlpha=.78
    const border=new Path2D()
    border.ellipse(0,0,32,31,0,0,Math.PI*2)
    c.strokeStyle=ink
    c.lineWidth=.7
    c.stroke(border)
    c.clip(border)
    for(let row=-28;row<31;row+=2) line(c,-32,row,32,row-6,'#66351465',.4)
    for(const [x,y,k] of [[9,-8,1.08],[-2,-3,.97],[-15,2,.91]]) {
      c.save()
      c.translate(x,y)
      c.scale(k,k)
      shape(c,'M-21 37L-20 22Q-19 17 -7 12L-6 6C-12 -2 -12 -16 1 -16Q11 -16 11 -6L14 -1L11 0L10 6Q6 7 3 6L4 13L13 18L18 39Z',ink,'#efca87',1.35)
      if(x>0) shape(c,'M-11 -8Q-13 -15 1 -19L11 -14L16 -9L7 -10Z',ink,'#efca87',.8)
      if(x===-2) oval(c,-10,-6,4.5,5.3,ink)
      line(c,-7,12,3,18,'#f1cc89',.75)
      line(c,3,18,4,12,'#f1cc89',.75)
      c.restore()
    }
    c.restore()
  }

  // 松散旧页。用细碎、断续的墨迹和压痕表现手稿，纸纹随纸面一起弯曲。
  function rag(seed) {
    return sheet(556,164,c=>{
      const random=seedRandom(seed)
      c.scale(2,2)
      c.fillStyle=ramp(c,0,0,276,51,['#ac6938','#e8c181','#d6af73','#bd884e','#f3cf8c'])
      c.fillRect(0,0,278,82)
      for(let i=0;i<96;i++) {
        const x=random()*278
        const y=random()*82
        aura(c,x,y,5+random()*36,2+random()*19,i%2?'#703915':'#fff2bc',random()*.14)
      }
      for(let i=0;i<4500;i++) {
        const x=random()*278
        const y=random()*82
        line(c,x,y,x+random()*4-1,y+random()*2-1,i%3?'#61331835':'#fff4bb75',random()*.56)
      }
      for(let i=0;i<125;i++) {
        const x=random()*278
        const y=random()>.5?random()**2*21:82-random()**2*22
        oval(c,x,y,random()*1.9,.2+random()*.87,'#72300b36')
      }
      c.fillStyle=ramp(c,0,0,0,82,[[0,'#6c350988'],[.06,'#7a3b0b00'],[.8,'#a4581100'],[1,'#9f561481']])
      c.fillRect(0,0,278,82)
      line(c,36,8,36,73,'#8b441c70',.55)
      bookplate(c)
      for(let row=0;row<11;row++) {
        const right=row===10?148:231+random()*26
        const baseline=12+row*5.5
        let x=row===0?137:124
        while(x<right) {
          const end=x+5+random()*21
          c.beginPath()
          c.moveTo(x,baseline)
          while(x<end) {
            const h=.4+random()**2*3.4
            const step=1+random()*2.25
            c.bezierCurveTo(x+1,baseline+1,x+step+1.5,baseline-h*1.66,x+step*.65,baseline-h)
            c.quadraticCurveTo(x-.4,baseline+random()*2,x+step,baseline-random())
            x+=step
          }
          stroke(c,row%3?'#49241499':'#593117b5',.35+random()*.44)
          x+=3+random()*5
        }
      }
    })
  }
  const manuscript=rag(140)
  const paperBend=sheet(556,310,()=>{})
  // 在整数像素列上弯折纸面，避免镜头缩放时列与列之间出现透明缝。
  function page(c,paper,x,y,angle,lift) {
    const b=paperBend.getContext('2d')
    b.clearRect(0,0,556,310)
    b.fillStyle='#68351c'
    let last=0
    for(let i=0;i<556;i++) {
      const u=i/2
      const corner=bell((u-275)/58)
      const edge=13*bell((u-2)/19)+6*bell((u-56)/46)+8*corner
      const wave=lift*corner
      const rear=62-edge*.77-wave*.3
      const front=144-edge-wave
      const slope=last-front
      last=front
      b.fillStyle='#58301a'
      b.fillRect(i,2*rear-1,1,2*(front-rear)+5)
      b.drawImage(paper,i,0,1,164,i,2*rear,1,2*(front-rear))
      const shade=slope*2.5+.14*Math.sin(u*.041)+.1
      b.fillStyle=shade>0?'#fff1b0':'#4a2414'
      b.globalAlpha=Math.min(.64,Math.abs(shade))
      b.fillRect(i,2*rear,1,2*(front-rear))
      b.globalAlpha=1
      b.fillStyle='#ffecac'
      b.fillRect(i,2*front-1,1,1.8)
      b.fillStyle='#ffe3a0'
      b.fillRect(i,2*rear,1,1)
    }
    c.save()
    c.translate(x,y)
    c.transform(1,angle,-.58,1,0,0)
    c.drawImage(paperBend,0,-144,278,155)
    c.restore()
  }
  const leaves=layer(888,399,605,250,1.25,c=>{
    aura(c,1162,562,273,43,'#08080e',.95,.09)
    page(c,manuscript,1067,547,-.073,5)
    page(c,manuscript,1005,585,-.17,0)
    page(c,manuscript,977,550,.21,3)
    page(c,manuscript,925,573,-.027,8)
    page(c,manuscript,921,570,-.027,8)
    aura(c,1128,537,251,68,'#402011',.93,-.045)
  })
  const restingPage=layer(909,419,405,199,1.5,c=>page(c,manuscript,950,554,.095,0))

  function flame(c,t,lit) {
    if(lit<=0) return
    const wind=Math.sin(t*6.1)+.54*Math.cos(t*11.3)+.22*Math.sin(t*23)
    const breath=.94+.04*Math.sin(t*13)+.025*Math.sin(t*21)+.014*Math.sin(t*33)
    const height=lit*breath*(1+.17*bell((t-.84)/.13))
    const lean=wind*4-7*bell((t-4.22)/.27)
    c.save()
    c.translate(885,244)
    c.globalAlpha*=lit
    c.globalCompositeOperation='screen'
    aura(c,0,-20,213,221,'#f58a25',.36*breath)
    aura(c,0,-17,108,140,'#ff991f',.55*breath)
    aura(c,0,13,37,86,'#ff981c',.82*breath)
    aura(c,0,-26,39,71,'#ffb432',.96*breath)
    aura(c,-1,1,21,8,'#ffa04b',.93)
    c.restore()
    c.save()
    c.translate(885,244)
    c.scale(.22+.78*lit,height)
    const tip=lean*1.73
    c.beginPath()
    c.moveTo(0,1)
    c.bezierCurveTo(-22,-5,-1+lean*.6,-39,tip,-71)
    c.bezierCurveTo(lean-1,-40,24+lean,-14,7,-2)
    c.quadraticCurveTo(4,1,0,1)
    c.fillStyle=ramp(c,0,-71,0,1,[[0,'#ff9d22a1'],[.26,'#ffdd62'],[.59,'#fffed0'],
      [.78,'#fffbee'],[.93,'#ffcb4d'],[1,'#7696dad0']])
    c.fill()
    c.beginPath()
    c.moveTo(-1,-2)
    c.bezierCurveTo(-13,-12,lean*.72,-28,lean,-47)
    c.bezierCurveTo(lean,-34,13,-11,-1,-2)
    c.fillStyle='#fffef1'
    c.fill()
    oval(c,.1,-4,4.7,8,ramp(c,0,-12,0,4,['#c2742b00','#60342f','#5954b8a2']))
    shape(c,'M1 4 Q2 1 -.5 -5 L-1 -10',null,'#501e12',2)
    line(c,-1,-10,-1,-7,'#ff9050',1.85)
    c.restore()
  }

  // 水珠的上半部折射暗水，底部折射倒置的天光、树梢和烛焰。
  function crystal(c,x,y,r,stretch,neck,lit) {
    c.save()
    c.translate(x,y)
    c.scale(r/10,r*stretch/10)
    const cap=-10-neck
    c.beginPath()
    c.moveTo(0,cap)
    c.bezierCurveTo(neck>0?1.9:6,cap+neck*.85,10,-8,10,0)
    c.bezierCurveTo(10,6,5.4,10,0,10)
    c.bezierCurveTo(-6,10,-10,6,-10,0)
    c.bezierCurveTo(-10,-8,neck>0?-1.9:-6,cap+neck*.85,0,cap)
    const rim=ramp(c,-8,-9,6,10,['#fffad4','#c3d8dc','#496777','#cf7f36','#fff8be'])
    c.fillStyle=ramp(c,0,-12,0,10,[[0,'#697c8d77'],[.41,'#1d3648'],[.58,'#0a2037'],
      [.63,'#b38255'],[.74,'#f5c37f'],[1,'#fffbc6']])
    c.fill()
    stroke(c,rim,.91)
    c.clip()
    aura(c,0,-4,8,6,'#6a9db7',.85)
    for(let k=0;k<6;k++) {
      const px=Math.cos(k*2)*9
      line(c,px,1,px*.7,2+k,'#101a29b8',.64)
    }
    aura(c,-3,5,7,5,'#ffb72e',.94*lit)
    oval(c,-3,4,1.08,2.7,'#fffbe0',-.37)
    oval(c,5,-5,1.6,3.1,'#ffffec',-.55)
    oval(c,7,-1,.84,.9,'#fffdd4')
    oval(c,-7,-2,.78,2.3,'#cde4e8',.2)
    c.restore()
  }

  function waves(c,age) {
    if(age<0) return
    const random=seedRandom(811)
    c.save()
    c.translate(726,565)
    aura(c,0,0,107,18,'#ffbe4c',.45*Math.exp(-age*3))
    for(let i=0;i<6;i++) {
      const d=age-i*.138
      if(d<=0) continue
      const r=2+157*Math.pow(d,.72)
      const h=r*.172
      c.save()
      c.globalAlpha*=Math.exp(-d*.94-i*.19)*ease(d,0,.048)
      c.beginPath()
      c.ellipse(0,0,r,h,0,0,tau)
      stroke(c,'#081221',3.7)
      const gleam=ramp(c,-r,0,r,0,['#55718466','#ffb653','#fff4b3','#e1a65b','#94bdce99'])
      for(const [start,end] of [[.09,3.08],[3.34,6.13]]) {
        c.beginPath()
        c.ellipse(0,-1.6,r,h,0,start,end)
        stroke(c,gleam,1.15+i*.08)
      }
      for(let k=0;k<18;k++) {
        const a=random()*tau
        c.beginPath()
        c.ellipse(0,-1.53,r,h,0,a,a+.01+random()*.23)
        stroke(c,'#fff9d7',.55+random()*1.4)
      }
      c.restore()
    }
    if(age<.64) {
      const rebound=bell((age-.154)/.075)
      const crown=bell((age-.067)/.046)
      const h=rebound*24
      const z=crown*15
      c.beginPath()
      c.moveTo(-31,1)
      c.quadraticCurveTo(-14,.9,-15,-z)
      c.bezierCurveTo(-4,6,-4,-h,-.5,-h)
      c.bezierCurveTo(4,-h,4,5,16,-z*.8)
      c.quadraticCurveTo(16,.4,34,1)
      c.fillStyle=ramp(c,-13,0,13,0,['#9b6e40','#172f3e','#d9af71','#22384e','#f3bf6d'])
      c.fill()
      stroke(c,'#ffedb5',.92)
      if(age>.13 && age<.43) {
        const f=(age-.13)/.30
        crystal(c,-1,-21*(1-f)-30*Math.sin(f*Math.PI),3.4,1.12,0,1)
      }
      for(let i=0;i<16;i++) {
        const f=age/(.23+random()*.39)
        const x=(random()-.5)*121*f
        const y=-(5+random()*27)*4*f*(1-f)
        const r=random()*1.28+.42
        if(f<1) oval(c,x,y,r,r*1.38,'#ffe5a2')
      }
    }
    c.restore()
  }

  function waterLight(c,t,lit) {
    c.save()
    c.globalCompositeOperation='screen'
    c.globalAlpha*=lit
    aura(c,748,496,88,196,'#ffab48',.27,-.17)
    for(let i=0;i<76;i++) {
      const y=435+i*3.85
      const x=750-i*.63+Math.cos(1.31*i+t*1.7)*(6+i*.54)
      const length=3+(1+Math.sin(i*51+t*2))*11
      const glint=(.5+.47*Math.sin(i*43+t*3.2))*(1-i/79)
      c.globalAlpha=glint*.81*lit
      line(c,x-length/2,y,x+length/2,y,'#ffd988',1.37)
    }
    c.restore()
  }

  // 烛芯亮起时金色从「生命」透出，露珠滑落的光扫过「一次」。
  function dewInk(c,t,dx,dy,zoom) {
    const first=shotLines[0]
    const split=first.indexOf('，')+1
    const lift=ease(t,.12,1.45)
    const flare=bell((t-2.93)/.35)
    const flame=.93+.07*Math.sin(t*6)
    c.save()
    c.translate(95+dx*.105,158+dy*.12)
    c.scale(1+(zoom-1)*.21,1+(zoom-1)*.21)
    c.globalAlpha*=1-ease(t,4.99,5.33)
    for(const [i,glyph] of [...first.slice(0,split)].entries()){
      const a=ease(t,.02+i*.104,.38+i*.104)
      const strong='生命'.includes(glyph)
      const x=[0,49,98,147,196,245,314,397,466][i]
      const y=16*Math.sin(.57*i)+12*(1-lift)+15*(1-a)
      if(strong) {
        const glow=bell((t-.86-.16*(i-6))/.32)
        aura(c,x,y,103,95,'#ed9634',a*flame*(.19+.32*glow))
      }
      letter(c,glyph,x,y,strong?82:47,strong?'#ffdb92':'#f9eace',.09*Math.cos(.57*i),a)
    }
    c.translate(98,106)
    for(const [i,glyph] of [...first.slice(split)].entries()){
      const a=ease(t,1.05+i*.13,1.49+i*.13)
      const x=[0,55,110,188,278,350][i]
      const y=6*Math.cos(i*.94)+14*(1-a)
      const strong='一次'.includes(glyph)
      if(strong) aura(c,x,y,85,85,'#ffd681',a*(.1+flare*.23))
      letter(c,glyph,x,y,strong?86:50,strong?'#ffe1a6':'#efe7d9',-.04*Math.sin(.94*i),a)
    }
    c.restore()
  }

  // 墨迹沿水面弧线显现，倒影逐行受水波折射。
  const reflection=sheet(640,166,()=>{})
  function riverInk(c,t,dx,dy,zoom) {
    const age=t-3.04
    if(t<1.96) return
    const axis=464+dy*.25
    const ink=reflection.getContext('2d')
    ink.clearRect(0,0,640,166)
    const left=45+.065*dx
    const surface=axis+26
    const impactX=726+dx-6*(zoom-1)
    const trail=seedRandom(45)
    c.save()
    c.globalAlpha*=1-ease(t,5,5.33)
    aura(c,left+530,surface-43,198,66,'#020a19',.85*ease(t,2,3.2))
    let cursor=30
    for(const [i,glyph] of [...shotLines[1]].entries()) {
      const a=ease(t,1.96+i*.082,2.34+i*.082)
      const large='青春'.includes(glyph)
      const size=large?64:39
      const x=cursor+size*.5
      cursor+=glyph==='，'?26:size+2
      const y=124+7*Math.sin(i*.52+t*.63)-6*Number(large)
      const tint=large?'#ffda91':'#f8ebd2'
      const rise=21*(1-a)
      letter(ink,glyph,x,y+rise,size,tint,.08*Math.cos(i*.52+t*.63),a)
      if(large) aura(c,left+x,surface+y-115,75,90,'#f4ae54',.115*a)
    }
    c.drawImage(reflection,left,surface-166)
    for(let row=0;row<142;row+=2) {
      const depth=row/142
      const ripple=bell((age-.48-depth*.83)/.35)
      const shift=(2+4*ripple)*Math.sin(t*3+row*.29)+Math.sin(row*.63+t*4)*(1+depth*8)
      c.save()
      c.globalAlpha*=.72*(1-depth)*(.68+trail()*.32)
      c.drawImage(reflection,0,164-row,638,2,left+shift,surface+row*.76,638,1.65)
      c.restore()
    }
    for(let i=0;i<95;i++){
      const x=70+trail()*665
      const y=surface+trail()**2*76-2
      const light=Math.sin(t*3+7*i)**2
      const crest=age>0?bell((impactX-x-age*490)/83):0
      const w=1+trail()*26
      c.save()
      c.globalAlpha*=ease(t,1.5,2.8)*(.29*light+.63*crest)
      line(c,x-w,y,x+w,y,'#ffc576',.4+trail())
      c.restore()
    }
    c.restore()
  }

  return function paint(c,t) {
    const rise=ease(t,-.17,1.48)
    const push=ease(t,1.13,2.83)
    const follow=ease(t,2.48,3.27)
    const pan=ease(t,3.27,5.55)
    const lit=ease(t,.565,.764)
    const zoom=1+.031*rise+.245*push-.152*pan
    const dx=134*push-295*pan
    const dy=-102*(1-rise)+46*push-121*follow+20*pan
    const age=t-3.04
    const air=ease(t,3.68,5.18)
    const wind=Math.sin(t*tau/beat)
    c.save()
    c.translate(732+dx,360+dy)
    c.scale(zoom,zoom)
    c.translate(-732,-360)

    // 远景移得慢，桦林在尾拍穿过银雾。
    c.save()
    c.translate(919-dx*.58,419)
    c.scale(1-.49*(zoom-1),1-.53*(zoom-1))
    c.translate(-919,-419)
    c.globalAlpha*=.46+.54*air
    aura(c,1190,294,244,202,'#ffd693',.21*air)
    shore(c)
    c.restore()
    c.save()
    c.translate(t*7-26,0)
    c.globalAlpha*=.87-.36*rise
    haze(c)
    c.restore()
    lake(c)
    waterLight(c,t,lit)
    waves(c,age)
    c.save()
    c.translate(732,360)
    c.scale(1/zoom,1/zoom)
    c.translate(-732-dx,-360-dy)
    riverInk(c,t,dx,dy,zoom)
    c.restore()
    aura(c,1040,704,357,53,'#040812',.94,.084)
    if(rise<1) {
      // 开场水面倒映案沿，水平的碎笔触随波错开。
      c.save()
      c.globalAlpha*=(1-rise)*.32
      c.translate(0,1416)
      c.scale(1,-1)
      c.transform(1,-.188,0,1,0,.188*778)
      oak(c)
      c.restore()
      for(let i=0;i<35;i++) {
        const x=761+(i*137)%492+6*Math.sin(i+t*3)
        const y=709+(x-778)*.094+(i*47)%85
        line(c,x,y,x+30+i*2,y,'#071221be',1+i%4)
      }
    }
    oak(c)
    c.save()
    c.globalCompositeOperation='screen'
    aura(c,866,506,144,55,'#ee8a28',lit*(.31+.03*wind))
    c.restore()
    leaves(c)
    const flick=t-4.07
    const lift=flick<=0?0:47*bell((flick-.235)/.235)*ease(flick,0,.2)
      +10*bell((flick-.73)/.17)
    if(lift>.025) {
      aura(c,1220,553,125,31,'#1b0f0a',.55*lift/47,.067)
      page(c,manuscript,950,554,.095,lift)
    } else restingPage(c)
    c.save()
    c.globalCompositeOperation='screen'
    aura(c,958+222*air,521,152,67,'#ffbd50',lit*(.23+lift*.004),.09)
    c.restore()
    candle(c)
    flame(c,t,lit)

    // 前景枝梢。水珠先蓄积、拉丝，脱离后沿抛物线下落。
    const sway=1.6*Math.sin(t*2.5)+.55*wind
    c.save()
    c.translate(731,246)
    c.rotate(.005*Math.sin(2.5*t))
    c.translate(-731+sway,-246)
    twig(c)
    c.restore()
    const release=2.545
    const grown=ease(t,.34,release)
    const tug=ease(t,2.26,release)
    const radius=6.3+4.35*grown
    const stretch=1.04+.225*tug
    const neck=6+6*tug
    const fall=Math.max(0,(t-release)/(3.04-release))
    const startY=246+radius*stretch*(1+neck/10)
    if(age<0) {
      const x=731+sway*(1-fall)-5*fall
      const y=startY+(565-startY)*fall*fall
      const releaseEase=ease(fall,0,.19)
      const elongation=stretch*(1-releaseEase)+(1.03+.06*Math.cos(17*fall)+.23*fall**3)*releaseEase
      const r=radius*(1-.09*fall)
      if(fall>.64) aura(c,x,y-13,6,34,'#ffdea4',.32*ease(fall,.64,.99))
      crystal(c,x,y,r,elongation,neck*(1-releaseEase),lit)
      c.save()
      c.globalCompositeOperation='screen'
      aura(c,x+r*.45,y-r*.53,22,22,'#ffe5a4',.27+.48*bell((t-2.31)/.15))
      aura(c,x+r*.45,y-r*.53,35,1.2,'#fff6ca',.95*bell((t-2.31)/.15),-.12)
      c.restore()
      if(fall>.78) {
        const f=ease(fall,.78,1)
        aura(c,x,565+(565-y)*.48,9,16,'#ffca7c',.65*f)
      }
    }
    if(fall>0) {
      const remnant=2.1+ease(t,2.56,5.33)*1.7
      crystal(c,731+sway,246+remnant*1.44,remnant,1.1,3,lit)
    }
    if(rise<1) {
      c.save()
      c.translate(-88*rise,-69)
      c.globalAlpha*=(1-rise)*.72
      haze(c)
      c.restore()
    }
    c.restore()
    dewInk(c,t,dx,dy,zoom)
  }
})()

function drawShot(ctx,t) {
  lifeStill(ctx,t)
}
