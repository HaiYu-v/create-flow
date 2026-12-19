function drawShot(ctx,t) {
  const {grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const move=ease(0,2.3), tilt=ease(.76,2.46), rise=ease(2.45,4.68)
  const light=ease(1.52,2.28)-ease(2.48,3.62)
  const settle=ease(3.8,5.32)
  const red='#922a20', white='#eefaff'
  const rows=[
    'В комнате было тихо. Он долго молчал,',
    'потом поднял голову и взглянул на них.',
    'Снова за стеной раздались голоса.',
    'Они спорили до самого рассвета.',
    'Он хотел сказать, но остановился.',
    'Ему было страшно. А если он ошибся?..',
    'В первый раз он усомнился в себе.',
    'Он сжал пальцы. Нет, надо было решать.',
    'За окном медленно светало. Снег',
    'ложился на крыши и на полотнище пути.',
    'Павел снова взял в руки карандаш.'
  ]
  // 档案柜的黄铜拉手只接到高窗漏下的一线光。
  sheet.archive25 ||= sheet(1540,1680,c=>{
    const random=seedRandom(250)
    box(c,0,0,1540,1320,'#071222')
    for(let j=0;j<5;j++) for(let i=0;i<6;i++) {
      const x=i*270,y=j*120
      box(c,x,y,266,115,grad(c,x,y,x+30,y+115,'#35414a','#172535','#0d1723'))
      line(c,x,y,x+265,y,'#b4926988',3)
      box(c,x+84,y+19,98,37,'#71543d')
      box(c,x+88,y+22,90,31,'#a39475')
      box(c,x+95,y+32,50+random()*25,3,'#42383a')
      ink(c,`M${x+94} ${y+69}q38 46 80 0`,'#030c17',12)
      ink(c,`M${x+94} ${y+65}q38 46 80 0`,'#c3925d',4)
    }
    box(c,0,0,1540,608,'#05122299')
    aura(c,1020,248,425,570,'#a4c7d1',.54,.33)
    for(let i=0;i<67;i++) {
      const x=1110+random()*242
      path(c,`M${x} 0h26l-360 701h-87Z`,grad(c,0,0,0,700,'#caeeff0d','#7eaacd00'))
    }
    box(c,0,600,1540,1080,grad(c,0,600,0,1550,'#161822','#54362a','#77533a','#211b21','#081325'))
    for(let i=0;i<2300;i++){
      const x=random()*1540,y=random()*1080+600
      line(c,x,y,x+random()*540,y-13,i%4?'#120f1948':'#e6b27642',random()*2)
    }
    aura(c,908,708,540,240,'#fecc87',.31)
    oval(c,992,655,325,31,'#100f19a9')
    aura(c,945,654,339,64,'#020716',1)
  })

  // 原版保尔翻制石膏。把肤色、发丝和瞳孔分别收进冷白的漫反射里。
  sheet.plaster25 ||= sheet(600,590,c=>{
    c.translate(300,166)
    c.lineJoin='round'
    const marble=(x,u)=>grad(c,x,0,u,0,'#edc897','#fffef1','#c5d6dd','#708698','#25394e','#698196')
    for(const [y,w,h] of [[323,196,59],[310,172,15],[296,151,14],[380,211,13],[392,221,17]]){
      box(c,-w,y,2*w,h,marble(-w,w))
      box(c,-w,y,2*w,h,grad(c,0,y,0,y+h,'#18293899','#1c2f3f00','#23364e66'))
      line(c,-w,y,w,y,'#e7f7fcbd',2)
    }
    const body=path(c,'M-40 54L-51 133Q-60 151 -117 167Q-188 187 -210 239L-120 295L100 300L222 248Q212 181 141 164Q80 149 68 116L59 17Z',marble(-203,231))
    c.save()
    c.clip(body)
    aura(c,-9,79,124,87,'#12263a',.98,-.4)
    path(c,'M-55 108L-22 175L43 116L5 270Z',marble(-53,43))
    path(c,'M-53 111L-87 142L-131 181L-83 189L-108 206L8 292Z',marble(-113,10),'#ffefd1')
    path(c,'M71 99L-17 295L129 208L91 180L144 175Z',marble(-39,131),'#e7f6ff',2)
    path(c,'M70 100L22 192L104 163Z',marble(19,100),'#ffffff')
    path(c,'M152 173Q192 222 163 281L218 251Q214 193 152 173',marble(140,218))
    ink(c,'M-167 197Q-192 226 -192 254M-62 163L-23 261M22 251L90 202','#fff6d9',3)
    box(c,-243,248,490,60,grad(c,0,248,0,308,'#1a334700','#11273cdc'))
    tooth(c,body,-220,52,450,250,8800,213,'#ffffff37','#14263a29')
    c.restore()
    const plaster=sheet(260,300,p=>{
      paul(p,128,163,1)
      for(const [x,y,w] of [[70,164,14],[124,162,20]]) {
        place(p,x,y,0,w/20,q=>{
          path(q,'M-20 4Q-5 -15 20 0Q3 12 -20 4',grad(q,0,-5,1,6,'#59453d','#eac09f','#ffdfac'))
        })
      }
      const frame=p.getImageData(0,0,260,300)
      const pixels=frame.data
      for(let i=0;i<pixels.length;i+=4){
        const x=(i/4)%260,y=Math.floor(i/1040)
        const v=57+pixels[i]*.57+pixels[i+1]*.42+(128-x)*.35+Math.max(0,143-y)*.68
        pixels[i]=v-14
        pixels[i+1]=v+3
        pixels[i+2]=v+13
      }
      p.putImageData(frame,0,0)
    })
    place(c,0,0,.118,1.06,p=>p.drawImage(plaster,-128,-163))
    aura(c,-52,-75,116,147,'#f5ffff',.32)
  })

  // 散校样与毛边书芯。把墨层单独留下，透光时仍能读出下面的笔锋。
  sheet.proofs25 ||= sheet(1060,830,c=>{
    const rand=seedRandom(295)
    c.translate(525,390)
    for(const angle of [-.37,.28]) place(c,angle*412,0,angle,1,p=>{
      p.shadowColor='#040816'
      p.shadowBlur=23
      box(p,-298,-281,596,603,grad(p,-243,0,283,0,'#353139','#d5bf94','#998565'))
      p.shadowBlur=0
      p.font='20px Georgia, serif'
      p.fillStyle='#332d30'
      for(let j=0;j<22;j++) p.fillText(rows[j%11],-254,-211+j*23,487)
      ink(p,'M-277 -214V208M245 45q86 -38 34 71l-16 -29M-250 31h374',red,3)
    })
    for(let j=34;j>=0;j--) {
      const y=j*2.3
      const x=rand()*12-6
      box(c,x-320,y-276,640,552,grad(c,-320,0,321,0,'#433135','#dfbb85','#6b4f39','#efce98','#49332a'))
      line(c,x-320,y+276,x+320,y+275,j%3?'#312128af':'#ffeecc96',1.3)
    }
  })
  sheet.draft25 ||= sheet(1280,1104,c=>{
    const rand=seedRandom(251)
    c.scale(2,2)
    box(c,0,0,640,552,grad(c,42,-37,562,578,'#72523a','#dec595','#fff1c7','#cfb181','#866747'))
    aura(c,315,139,447,327,'#e1f5ff',.47)
    for(let i=0;i<450;i++)
      aura(c,rand()*640,rand()*552,rand()*21,rand()*9,'#753919',rand()*.14)
    tooth(c,new Path2D('M0 0H640V552H0Z'),0,0,640,552,32000,47,'#fff7ce55','#7c401431')
    line(c,566,11,566,538,'#872c237a')
    c.fillStyle='#3d3540'
    c.font='italic 22px Georgia, serif'
    c.fillText('—  127  —',265,40)
    c.font='italic 29px "Segoe Print", "Times New Roman", serif'
    rows.forEach((s,i)=>{
      const width=c.measureText(s).width
      place(c,39,84+i*42,-.009+rand()*.012,1,p=>{
        p.scale(498/width,1)
        let x=0
        for(const ch of s){
          p.globalAlpha=.68+rand()*.32
          p.fillText(ch,x,(rand()-.5)*(i===5?6:2))
          x+=p.measureText(ch).width
        }
      })
    })
    c.lineCap='round'
    ink(c,'M72 117L449 110L99 123L495 114M101 374L482 378L214 385','#211d24db',6)
    ink(c,'M26 61Q7 62 19 120T12 174M175 386L525 366M557 371Q619 308 581 417L564 406M68 456Q128 389 186 438Q203 465 84 457M481 411l51 -9 47 -85',red,3)
    for(let i=0;i<6;i++){
      const y=71+i*82
      ink(c,`M575 ${y}q42 -36 9 8l23 -14 -9 13 26 -19`,i%2?red:'#332828',2)
    }
  })

  ctx.save()
  ctx.lineCap=ctx.lineJoin='round'
  const horizon=-291+351*tilt+426*rise+13*settle
  const zoom=1+.16*move-.19*rise+.03*settle
  place(ctx,962-58*move+23*rise,horizon,0,zoom,c=>{
    c.drawImage(sheet.archive25,-930,-600)
    c.drawImage(sheet.plaster25,-282,-478,564,555)
    aura(c,-48,-397,130,198,'#d2f7ff',.22*ease(3.04,3.8),.26)
  })

  const sweep=ease(0,.76), strike=ease(.76,1.52)
  const bow=62*light
  const paperZoom=1.09+.23*move-.36*rise
  place(ctx,920-46*move+38*rise,364+22*tilt+249*rise,-.135+.102*tilt-.05*rise,paperZoom,c=>{
    c.transform(1,0,-.13*tilt,1-.38*tilt-.12*rise,0,0)
    c.drawImage(sheet.proofs25,-525,-390)
    aura(c,-15,-42,410,263,'#181627',.89*light)
    c.translate(-320,-276)
    // 纸背被风托起，按同一条弧线投射纸纹、字行和删线。
    const lift=x=>bow*Math.sin(Math.PI*x/640)
    if(bow>0) {
      for(let x=0;x<640;x+=4)
        c.drawImage(sheet.draft25,x*2,0,8,1104,x,-lift(x),4.35,552)
      aura(c,345,302-bow,369,102,'#fff6c0',.43*light)
      aura(c,338,334-bow,417,32,'#ffad49',.37*light)
    } else c.drawImage(sheet.draft25,0,0,640,552)
    c.save()
    c.globalAlpha=1-.86*light
    for(let j=0;j<8;j++){
      c.beginPath()
      for(let x=53+j*4;x<538-j*7;x+=5)
        c.lineTo(x,272+j*4+Math.sin(x*.074+j)*2+Math.cos(x*.038)*3-lift(x))
      c.strokeStyle=j%2?'#121924d6':'#221d21dd'
      c.lineWidth=3+j%4
      c.stroke()
    }
    c.restore()
    function mark(f) {
      const a=f*6.65
      return [291-259*Math.cos(a),199+36*Math.sin(a)-f*6]
    }
    let [px,py]=mark(sweep)
    c.beginPath()
    for(let j=0;j<=128;j++){
      const [x,y]=mark(j*sweep/128)
      c.lineTo(x,y-lift(x))
    }
    if(strike>0) {
      px+=483*strike
      py-=31*strike
      for(let j=1;j<=40;j++){
        const x=px-483*strike*(1-j/40)
        c.lineTo(x,py+31*strike*(1-j/40)-lift(x))
      }
    }
    c.strokeStyle=red
    c.lineWidth=4.1
    c.stroke()
    // 笔尖与删线同速，收笔后斜落在页边。
    const drop=ease(1.52,1.97)
    place(c,px+44*drop,py+262*drop,-.66-.17*strike-.49*drop,1,p=>{
      p.shadowColor='#210e18b3'
      p.shadowBlur=8
      p.shadowOffsetY=10+22*Math.sin(drop*Math.PI)
      path(p,'M0 0L49 -11H391V11H49Z',grad(p,0,-11,0,11,'#fa7254','#ac261e','#771215','#390d14'))
      p.shadowColor='transparent'
      path(p,'M0 0L51 -11L45 -4L50 3L46 9L52 11Z',grad(p,0,-9,0,10,'#fff2cc','#d68c5a','#723625'))
      path(p,'M0 0L17 -4L15 4Z','#79171a')
      line(p,46,-5,377,-5,'#ffb17b',1.4)
      box(p,375,-11,7,22,grad(p,0,-11,0,11,'#845932','#fff8ac','#673419'))
    })
    box(c,-230,-355,1150,1030,grad(c,0,-183,0,570,'#07152a00','#091a3100','#030c1caa'))
    c.globalAlpha=.38*rise
    box(c,-230,-380,1150,1062,grad(c,0,-380,0,12,'#040e1b00','#040e1b'))
  })

  // 夹封上烫旧的金字随镜头转正，朱笔与右页在同一拍落下。
  sheet.folio25 ||= sheet(610,970,c=>{
    const cloth=path(c,'M0 2H590Q601 2 601 16V959H0Z',
      grad(c,10,721,611,84,'#05101e','#152332','#273440','#162330','#473832'),'#ca945b',3)
    tooth(c,cloth,0,0,600,960,48000,2518,'#bba57932','#00061169',-.21)
    for(let i=0;i<600;i+=3) line(c,i,0,i,960,'#ffe4a114',.45)
    for(const x of [573,579,595]) line(c,x,3,x,960,'#ecb9718c',1.1)
    for(const y of [180,710]){
      oval(c,552,y,12,13,'#040b18')
      oval(c,552,y,10,10,grad(c,544,y-9,559,y+8,'#ffe1a2','#6a432e','#c69d66'))
      oval(c,552,y,6,6,'#121725')
    }
  })
  place(ctx,-47-16*move+20*rise,-93+20*move-34*rise,-.056+.038*rise,1,c=>{
    c.shadowColor='#020817ed'
    c.shadowBlur=41
    c.shadowOffsetX=17
    c.drawImage(sheet.folio25,0,0)
    c.shadowColor='transparent'
    const [first,second]=shotLines
    function write(words,x,y,start,focus,size) {
      for(const [i,ch] of Array.from(words).entries()){
        const key=focus.includes(ch)
        const s=key?size*1.37:size
        const alpha=ease(start+i*.054,start+i*.054+.19)
        letter(c,ch,x+s/2,y+(size-s)*.32,s,key?'#ffd17b':'#f4e6cf',.025*Math.sin(i*3+x),alpha)
        x+=s+2
      }
    }
    write(first.slice(0,6),113,252,0,'原稿',47)
    write(first.slice(6,12),104,350,.52,'动摇争论',51)
    write(first.slice(12),168,447,1.12,'删改',52)
    c.save()
    c.globalAlpha=strike
    ink(c,'M276 486Q346 462 428 470M303 486Q369 473 415 477','#dc6645',3)
    c.restore()
    write(second.slice(0,9),101,591,2.28,'神坛',41)
    write(second.slice(9),124,696,3.04,'全部',47)
    aura(c,460,580,181,312,'#ffc36b',.13*ease(3.04,4.56),.3)
  })
  ctx.restore()
}
