function drawShot(ctx,t) {
  const {plate,grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const {sin,cos}=Math
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pan=1-ease(0,1.08), reach=ease(1.12,1.96), clasp=ease(1.78,2.28)
  const lift=ease(2.28,3.09), walk=ease(2.87,3.18)
  const gold='#ffdc94', dark='#172335'
  const wool=['#ffdfac','#b7b3a3','#727a80','#354459','#172333']
  const blue=['#ffe6ad','#a5cad2','#6596ae','#345673','#192f49']
  const cream=['#fff5c9','#ead7ad','#beac95','#706466']
  const skin=['#fff0b9','#eaa675','#bb674a','#613332']
  const hair=['#edaa59','#834021','#412127','#1a1821']
  const shade=(c,x,y,u,v,p)=>grad(c,x,y,u,v,...p)
  function flowers(c,p){
    c.save()
    c.clip(p)
    for(let j=0;j<23;j++) for(let i=-6;i<=6;i++){
      const x=i*23+11*(j%2),y=j*19+4*sin(i)
      for(let k=0;k<4;k++) oval(c,x+2*cos(k*1.57),y+2*sin(k*1.57),1,2,'#fff6cf85',k*1.57-1.57)
      oval(c,x+4,y+4,3,1,'#19375288',.7)
    }
    c.restore()
  }

  // 远岬、逆光的浪脊和林间通往海岸的小径
  sheet.dayaCoast ||= sheet(1400,980,c=>{
    const r=seedRandom(249)
    box(c,0,0,1400,980,grad(c,0,0,0,430,'#527995','#f6deb0','#fff2c5','#6992a1'))
    path(c,'M0 210L431 129 598 167Q679 190 721 181L839 223H0','#687c88')
    box(c,0,222,1400,400,grad(c,0,222,0,556,'#91bdc2','#397c96','#164060','#122434'))
    for(let i=0;i<4300;i++){
      const x=r()*1400,y=224+r()*309
      box(c,x,y,r()*53,r()*2,i%3?'#ffeec633':'#102e493b')
    }
    aura(c,950,185,371,325,'#ffe694',.83)
    aura(c,950,185,96,96,'#ffffdc')
    oval(c,950,185,30,30,'#ffffe0')
    path(c,'M0 386Q544 296 896 359Q1182 339 1400 290V980H0',grad(c,0,340,0,802,'#e2ae60','#92603c','#162638'))
    path(c,'M894 356Q818 439 124 809L1320 932Q946 475 946 356',grad(c,0,351,0,796,'#ffe4a3','#c39c71','#53454a'))
    for(let i=0;i<3200;i++){
      const x=r()*1400,y=360+r()*517,s=(y-310)/160
      oval(c,x,y,s*r()*21,s*r()*2,['#ffe7a44d','#1320333d','#fdad354f'][i%3],-.18)
    }
    for(const side of [-1,1]) for(let j=1;j<=7;j++){
      const x=925+side*(70+j*j*9),y=357+j*j*5
      const w=3+j*j*.92
      oval(c,x-2*w,y,w*5,w*.29,'#17253573',-.16)
      place(c,x,y,side*.094,w/36,c=>{
        path(c,'M-62 9Q-22 -8 -33 -112L-47 -363 -204 -561 -153 -528 -40 -417 -71 -970H29L8 -360 164 -596 177 -569 22 -298Q10 -22 61 3Q-3 -11 -62 9',shade(c,-40,0,31,0,side===1?['#f4b351','#763f2b',dark]:[dark,'#4a3936','#ce8542']))
        for(let i=0;i<50;i++){
          const a=r()*43-28
          line(c,a,-r()*330,a+7,-r()*55,'#ffd88a21',r()*3)
        }
      })
      for(let i=0;i<590;i++){
        const u=x+(r()+r()-1)*246,v=178-j*28+(r()+r()-1)*128
        oval(c,u,v,3+r()*17,2+r()*9,['#5333329e','#eb9930ad','#ffc652a1','#993d21a8','#ffdd7882'][i%5],r()*3)
      }
    }
    aura(c,926,315,255,320,'#ffecac',.76)
  })
  ctx.save()
  ctx.lineJoin=ctx.lineCap='round'
  if(pan>0) box(ctx,0,0,1280,145*pan,grad(ctx,0,0,0,144*pan,'#213d57','#527995'))
  ctx.drawImage(sheet.dayaCoast,-32,pan*144-32*walk)
  for(let i=0;i<110;i++){
    const y=i*47%121,x=917+sin(i*78)*(32+y*1.26)
    oval(ctx,x,227+y+144*pan-32*walk,2+(1+sin(i+t*5))*7,.9,'#fff3b8c4')
  }

  // 达雅的发髻、鬓边碎发与垂下的眼睑
  const portrait=plate('dayaFace',-80,-99,199,190,2,c=>{
    const brown=shade(c,-51,-56,74,9,hair)
    oval(c,71,-32,37,40,brown)
    oval(c,5,-17,71,74,brown)
    const face=path(c,'M-48 -54Q-61 -38 -55 -11L-59 10Q-56 47 -26 68C-15 78 15 60 30 42L49 14 42 -47Z',shade(c,-55,8,51,37,skin))
    aura(c,0,22,32,20,'#c44839',.47)
    tooth(c,face,-61,-50,104,123,900,333,'#fff5c632','#66283122')
    oval(c,41,14,10,15,'#c5805c',.3)
    ink(c,'M37 14Q48 -1 45 15L39 21','#884136',2)
    path(c,'M-63 -19Q-73 -94 1 -92Q74 -90 63 -19L37 14Q41 -6 23 -20Q-1 -34 -12 -61Q-24 -33 -63 -19',brown)
    for(let i=0;i<42;i++){
      const y=i*.78
      ink(c,`M-14 ${-65-y*.4}Q${-3+y} ${-16-y*2} ${48+y*.44} ${-6-y}`,i%3?'#ffbf632e':'#23151d55',1.3)
      ink(c,`M-12 ${-59-y}Q-54 ${-21-y*2} ${-65+y*.2} ${-3-y}`,'#ffc67256')
    }
    path(c,'M-24 -7L-36 24Q-34 30 -19 26L-29 22','#934734')
    line(c,-25,4,-31,20,'#ffdf98',2)
    path(c,'M-35 40Q-27 36 -24 38L-19 36 -4 34Q-21 51 -35 40','#9b4140')
    ink(c,'M-34 40Q-20 42 -4 34','#53252b',1.5)
    line(c,-25,43,-17,42,'#ffaf82',2)
    ink(c,'M-20 51L-13 50','#924839',2)
    ink(c,'M-56 -12Q-49 -19 -35 -12M-14 -13Q5 -25 20 -14','#58302b',4)
  })
  function daya(c){
    portrait(c)
    for(const x of [-44,0]) place(c,x,0,-.12,x? .72:1,c=>{
      c.scale(1,1-.94*sin(Math.PI*ease(.94,1.12)))
      path(c,'M-12 3Q0 -7 13 0Q3 9 -12 3','#ffddb2')
      oval(c,-3,2,5,5,'#294145')
      oval(c,-4,2,3,3,dark)
      oval(c,-5,0,1.45,1.45,'#fffbd8')
      ink(c,'M-12 3Q-2 -6 14 0L17 -2','#321b20',2.6)
      ink(c,'M-9 8Q-3 11 9 6','#ac604b')
    })
  }
  function shawl(c){
    const swing=sin(t*4)*12
    path(c,`M-97 109Q-80 65 -40 59Q-3 146 69 158L-33 88 30 55Q98 75 107 140Q127 210 ${133+swing} 268L69 202Q40 188 14 165L-39 199Z`,shade(c,-91,73,111,128,cream))
    for(let j=0;j<10;j++) ink(c,`M-88 ${100+j*5}Q-51 ${125+j*6} 8 ${158+j*2}M-22 ${89-j*3}Q52 ${158-j*9} 93 ${163-j*3}`,j%2?'#fff0c69a':'#583c353d',1.7)
    oval(c,10,156,8,9,'#694738')
    oval(c,8,154,5,6,gold)
  }
  // 袖口随手腕转动，指尖先搭上掌心，再收拢
  function sleeve(c,x,y,u,v,w,f){
    const len=Math.hypot(u-x,v-y)
    place(c,x,y,Math.atan2(v-y,u-x),1,c=>{
      const p=path(c,`M0 ${-w}Q${len*.5} ${-w*.74} ${len} ${-w*.64}v${w*1.28}L${len*.46} ${w*.92}L0 ${w}C${-w*1.3} ${w} ${-w*1.3} ${-w} 0 ${-w}`,shade(c,0,-w,0,w,f?blue:wool))
      if(f) flowers(c,p)
      line(c,len-9,-w*.64,len-9,w*.64,'#fff1cb92',2)
      ink(c,`M-12 0L25 ${w*.58}L6 -4`,'#12203265',3)
    })
  }
  if(walk<1){
    ctx.save()
    ctx.globalAlpha*=1-walk
    const zoom=1+.92*ease(1.35,2.29)-.39*lift
    ctx.translate(895,453+pan*438)
    ctx.scale(zoom,zoom)
    ctx.translate(-895,-453+lift*75)
    plate('dayaBench',340,320,1060,530,1,c=>{
      const r=seedRandom(365)
      for(let i=0;i<5;i++){
        const y=335+i*66
        box(c,358,y,1040,59,grad(c,0,y,0,y+59,'#ffca74','#8a5030','#412933','#241e25'))
        for(let k=0;k<160;k++) box(c,358+r()*990,y+r()*58,r()*103,1,'#ffc08326')
        oval(c,1236,y+29,6,6,dark)
      }
    })(ctx)
    ctx.translate(0,-lift*124)
    for(const f of [false,true]){
      const x=f?1067:728
      place(ctx,x,217,0,1,c=>{
        if(!f)c.scale(-1,1)
        const coat=shade(c,-106,156,105,176,f?blue:wool)
        path(c,'M-47 302Q-181 289 -182 387L-159 686H76L93 340Z',f?coat:shade(c,-158,360,61,420,['#756e68','#354152',dark]))
        if(f) place(c,0,310,.042*sin(4*t),1,plate('dayaSkirt',-229,-21,363,440,1.5,c=>{
          const skirt=path(c,'M-73 0Q-214 -2 -188 113L-221 363Q-85 405 114 365L91 9Z',grad(c,-209,0,105,0,...blue,...blue.slice(1)))
          flowers(c,skirt)
        }))
        path(c,'M-42 61Q-113 67 -112 144L-104 287L-137 360Q-8 406 107 347L85 253Q134 75 42 61Z',coat)
        path(c,'M-31 36L-36 90L-12 124L43 80L31 23',shade(c,-30,53,30,85,skin))
        if(!f){
          path(c,'M-50 65L-23 121L48 63L-27 218Z','#efe1bf')
          path(c,'M-38 65L-27 224L-88 126L-66 114L-86 90ZM51 58L78 103L49 112L64 131L-28 229Z',shade(c,-67,92,71,140,wool),'#ebd2a1',1.5)
          for(let j=0;j<3;j++) oval(c,-27,236+j*49,6,7,dark)
          paul(c,-5,0,.675,-.13+.22*ease(.55,1.49),1,.08+.6*clasp)
        }else{
          shawl(c)
          place(c,-14,3,-.08-.18*reach,1,daya)
        }
      })
    }
    const a=798+60*reach,b=997-49*clasp,h=520-61*reach-39*lift,k=484-65*ease(1.48,1.94)+30*clasp-39*lift
    sleeve(ctx,663,342,690,529,47,false)
    sleeve(ctx,690,529,a,h,37,false)
    sleeve(ctx,1128,344,1118,525,40,true)
    sleeve(ctx,1118,525,b,k,31,true)
    place(ctx,a,h,-.17+.21*clasp,1,c=>{
      path(c,'M-8 -21Q14 -17 29 -26L48 -40Q59 -44 55 -33L39 -15L99 -20Q110 -17 102 -10L80 7Q58 26 16 17L-8 19Z',shade(c,0,-24,4,20,skin))
      for(let j=0;j<3;j++) ink(c,`M52 ${9-j*6}Q81 ${8-j*6} ${86+j*6} ${-1-j*6}`,'#88432e',1.4)
    })
    place(ctx,b,k,.16-.3*clasp,1,c=>{
      path(c,'M6 -17L-23 -21Q-47 -26 -65 -14L-84 -2Q-88 8 -75 7L-46 2Q-19 21 6 14Z',shade(c,0,-22,1,17,skin))
      for(let j=0;j<4;j++) place(c,-53+j*9,-12+j*4,-.37*clasp,1,c=>{
        path(c,'M4 0Q-9 0 -23 9L-31 19Q-32 27 -24 25L-15 17 6 9',shade(c,-17,6,-9,18,skin),'#9d493a',.8)
      })
    })
    aura(ctx,901,440,145,102,'#ffba57',.21*clasp)
    ctx.restore()
  }
  // 反打。两人步幅不同，挽住的臂弯共用同一个支点
  if(walk>0){
    ctx.save()
    ctx.globalAlpha*=walk
    const step=(t-3.04)*Math.PI/.76,away=(t-3.04)/2.29
    place(ctx,893+away*24,676-104*away,0,1-.27*away,c=>{
      for(const f of [false,true]){
        const x=f?-70:65, stride=sin(step+(f?.31:0))*(f?13:18)
        oval(c,x-68,31,129,15,'#19223769',-.41)
        for(const sign of [-1,1]){
          const u=x+sign*24+stride*.28,v=-Math.max(0,sign*stride)
          place(c,u,v,sign*.045,1,c=>{
            path(c,'M-14 -81L-15 -19Q-22 -12 -16 0L15 0Q21 -9 12 -23L15 -80',shade(c,-19,0,17,0,['#ac7252','#38252a','#12182a']))
            if(!f)path(c,'M-31 -248L-24 -128L-30 -109L-19 -26L21 -22L18 -42L27 -96L23 -236Z',shade(c,-35,0,25,0,wool.slice(1)))
            line(c,-14,-5,14,-5,'#86614b',2)
          })
        }
        place(c,x,-407+(f?32:0)+cos(step*2)*3,sin(step)*.022,1,c=>{
          const paint=shade(c,-76,0,75,0,f?blue:wool)
          if(f)place(c,0,163,stride*.005,1,plate('dayaHem',-113,-9,238,214,1.5,c=>{
            const hem=path(c,'M-45 0Q-85 42 -98 184Q-6 206 102 180L45 0Z',grad(c,-102,0,105,0,...blue,...blue.slice(2),...blue.slice(1)))
            flowers(c,hem)
          }))
          const side=f?-1:1
          oval(c,side*83,234+stride,12,22,'#bc7953',.1)
          sleeve(c,side*58,83,side*83,226+stride,22,f)
          path(c,'M-24 39Q-82 42 -69 108L-51 158L-66 244Q0 264 68 242L52 156L72 74Q68 43 26 39Z',paint)
          ink(c,'M1 48L-2 168L3 242M-54 162L-11 151L-41 162','#13203372',2)
          if(f)place(c,0,-6,.035*sin(5*t),.79,shawl)
          else path(c,'M-48 52L-35 28L37 26L55 56Q0 43 -48 52',paint,gold)
          oval(c,0,4,38,46,shade(c,-38,-15,21,26,hair))
          for(let j=0;j<17;j++)ink(c,`M-14 -39Q${j*5-65} -14 ${j*3-27} 40`,'#ed975638',1.5)
          if(f)oval(c,-4,19,26,24,shade(c,-24,0,15,32,hair))
        })
      }
      sleeve(c,9,-328,-3,-218,23,false)
      sleeve(c,-24,-294,-29,-214,20,true)
      sleeve(c,-29,-214,6,-246,17,true)
      oval(c,8,-253,12,15,'#db9568',.44)
    })
    aura(ctx,918,244,386,431,'#ffe5a1',.24+.61*away)
    ctx.restore()
  }

  // 老树皮上的金字，分行依照原句的逗号
  place(ctx,-14+pan*16-8*walk,0,0,1,c=>{
    plate('dayaElm',-5,-5,613,740,1,c=>{
      const bark=path(c,'M0 0H592Q483 132 497 308Q484 603 577 728H0Z',grad(c,0,0,523,0,'#091322','#242634','#101c2b','#28262c','#433032','#da8d41'))
      const r=seedRandom(243)
      c.save()
      c.clip(bark)
      for(let j=0;j<860;j++){
        const x=r()*578,y=r()*880-150
        ink(c,`M${x} ${y}q-36 87 -9 213t-8 176`,j%4?'#060f1b36':'#e6a96524',r()*4)
      }
      tooth(c,bark,0,0,550,720,21000,87,'#eca96330','#0c111f69',2)
      c.restore()
    })(c)
    c.transform(1,-.065,0,1,0,26)
    shotLines.forEach((row,j)=>{
      const cut=row.indexOf('，')+1
      const rows=[row.slice(0,cut),row.slice(cut)]
      rows.forEach((part,k)=>{
        let x=80+(10-part.length)*14
        const y=164+j*235+k*97
        for(const [i,ch] of [...part].entries()){
          const lit='达雅手搀扶并肩伴侣'.includes(ch)
          const size=lit?55:part.length>8?35:41
          const start=[.09,1.24,2.39,3.04][j*2+k]+i*(j?.064:.086)
          const a=ease(start,start+.18)
          letter(c,ch,x+2,y+3,size,'#060d1c',0,a)
          letter(c,ch,x,y,size,lit?gold:'#f6e7cd',.025*sin(i),a)
          x+=size+1
        }
      })
    })
  })
  for(let i=0;i<17;i++){
    const x=514+(i*137+t*65)%820,y=(i*287+t*91)%790-35
    place(ctx,x+24*sin(t*3+i),y,i+2*t,.46+i%4*.22,c=>{
      c.scale(1,.25+.75*Math.abs(cos(i+t*3)))
      path(c,'M-15 1Q-4 -12 14 0Q4 11 -15 1',shade(c,0,-5,0,5,[gold,'#e38924','#8c3523']))
      line(c,-18,1,9,0,gold)
    })
  }
  ctx.restore()
}
