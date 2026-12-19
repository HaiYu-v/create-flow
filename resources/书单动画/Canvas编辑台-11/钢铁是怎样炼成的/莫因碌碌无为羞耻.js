function drawShot(ctx,t) {
  const {plate,grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const {PI,sin,cos}=Math
  const beat=t/.76
  const ease=(start,end)=>smooth01((beat-start)/(end-start))
  const descend=ease(-.25,3.35), focus=ease(1.18,3.05), drift=ease(3.3,6.8)
  const brass=['#231e23','#83502c','#ffe3a0','#a36333','#44291e','#d69956','#fff1ba','#643519']
  const metal=(c,r)=>grad(c,-r,-r*.48,r,r*.48,...brass)

  // 窗下的旧木桌，书脊两侧的纸张各有一道弧度。
  const book=plate('regretBook',-560,-460,2180,1510,1,c=>{
    const rand=seedRandom(172)
    box(c,-560,-460,2180,1510,grad(c,0,-320,250,850,'#182330','#6f4931','#251c1e','#0c192a'))
    for(let i=0;i<2400;i++){
      const x=rand()*2250-620,y=rand()*1500-460
      const length=rand()*430
      line(c,x,y,x+length,y+.035*length+rand()*4,i%3?'#0c0a1626':'#ffbd711a',rand()*3)
    }
    aura(c,409,530,1040,612,'#060c18')
    const contour='M-476 109 Q164 32 358 142 C480 54 822 108 1170 93 L1208 791 Q661 765 375 846 Q140 760 -480 834Z'
    for(let i=41;i>=0;i--){
      c.save()
      c.translate(i*.53,i)
      path(c,contour,i>33?'#46201c':i%5?'#ac8350':'#795332',i>33?'#1f1820':'#4d332963',1)
      c.restore()
    }
    const paper=path(c,contour,grad(c,-275,430,1178,399,'#83868a','#b1a996','#d6bd91','#cfad76','#eccd93','#ffeab6','#ffedc4','#cb9d61'),'#ffda91',2)
    c.save()
    c.clip(paper)
    box(c,249,32,227,900,grad(c,246,140,449,135,'#67472e00','#55342844','#28151db5','#100f1ef5','#4f2b18a6','#9e622d38','#e3ac5c00'))
    ink(c,'M358 140 Q366 430 375 848','#2e1f1c',3)
    ink(c,'M359 145 Q372 550 379 847','#ffdb8d66',1.2)
    aura(c,710,386,421,480,'#fff6d6',.89)
    aura(c,478,308,110,550,'#fff4bd',.53,-.045)
    for(let i=0;i<315;i++){
      const x=rand()*1700-485,y=rand()*807+65
      aura(c,x,y,10+rand()*98,rand()*31,i%3?'#8a542a':'#fffad2',rand()*.085,-.18)
    }
    // 透过薄纸的背页印痕和泛起的纤维。
    for(let row=0;row<23;row++){
      for(let j=0;j<55;j++){
        const x=432+j*12,y=164+row*26+sin(j*.09)*2
        for(let k=0;k<5;k++){
          box(c,x+rand()*7,y+rand()*11,rand()*4+1,rand()*4,'#5539220a')
        }
      }
    }
    tooth(c,paper,-410,80,1640,775,38000,170,'#fffde382','#60321827',-.24)
    for(let i=0;i<2800;i++){
      const x=rand()*1600-440,y=rand()*760+85
      oval(c,x,y,.3+rand()**6*3,.3+rand(),'#75391427',rand()*PI)
    }
    c.textAlign='center'
    c.fillStyle='#594332b8'
    c.font='18px SimSun, serif'
    c.fillText('钢 铁 是 怎 样 炼 成 的',718,166)
    line(c,453,182,1011,182,'#79492777',1)
    line(c,450,185,1011,185,'#79492755',.6)
    c.font='20px Georgia,serif'
    c.fillText('—   217   —',721,707)
    c.restore()
    ink(c,'M358 142 C480 54 822 108 1170 93','#fff3c9',2)
    // 表链在纸上盘成松弛的弧，交替露出环的侧面。
    for(let i=0;i<48;i++){
      const f=i/47,x=126-f*496,y=125-80*sin(f*PI*1.87)+f*119
      place(c,x,y,Math.atan((470*cos(f*PI*1.87)-119)/496),1,c=>{
        oval(c,-2,6,14,6,'#21172166')
        const ring='M-11 0 C-11 -7 11 -7 11 0 C11 7 -11 7 -11 0Z'
        c.scale(1,i%2?.58:1)
        ink(c,ring,'#372524',4.8)
        ink(c,ring,grad(c,-9,-3,8,5,...brass),3.2)
      })
    }
    aura(c,130,328,199,169,'#211622',.94)
    aura(c,147,312,163,143,'#1c1320',.98)
  })

  // 窗纱的经纬线在褶皱处收紧，旧镂空花边透下天光。
  const curtain=plate('regretLace',-610,-510,2160,695,1,c=>{
    const hem=x=>-2-.092*x+28*sin(x*.01)+9*cos(x*.026)
    c.beginPath()
    c.moveTo(-610,-510)
    for(let x=-610;x<1550;x+=2)c.lineTo(x,hem(x))
    c.lineTo(1550,-510)
    c.closePath()
    c.save()
    c.clip()
    box(c,-610,-510,2160,695,grad(c,0,-356,0,68,'#647386','#eac995db','#fff1c9b3'))
    for(let x=-680;x<1740;x+=130){
      aura(c,x,-163,68,702,'#172439',.67,.26)
      aura(c,x+65,-163,61,701,'#fff5ce',.75,.26)
    }
    for(let x=-690;x<1690;x+=3){
      line(c,x+125,-510,x-42,168,'#fff5cd70',1)
      line(c,x+127,-510,x-40,168,'#644c4338',.65)
    }
    for(let y=-500;y<160;y+=4)line(c,-610,y,1550,y-120,'#fff7d958',.8)
    c.restore()
    for(let x=-610;x<1540;x+=17){
      const y=hem(x)
      ink(c,`M${x} ${y-7} q7 24 17 ${hem(x+17)-y} l3 -14 q-10 -14 -17 0Z`,'#f8e1b8b0',2)
    }
  })

  // 铜签压住纸页，磨损的凹槽把亮边分成两段。
  const marker=plate('regretCopper',913,-124,356,770,1.3,c=>{
    c.translate(1085,94)
    c.rotate(.102)
    const tag='M-31 12 Q0 -29 31 12 L31 426 L0 460 L-31 426Z'
    for(let i=20;i>0;i--){
      c.save()
      c.translate(-i*.85,i*.94)
      path(c,tag,'#25192614','#36233208',i)
      c.restore()
    }
    path(c,tag,grad(c,-40,50,54,430,'#dfa261','#824321','#c5824b','#784025','#e7a669'),'#542d19',5)
    ink(c,tag,metal(c,42),3)
    tooth(c,new Path2D(tag),-31,-5,62,470,2800,274,'#ffeaba52','#361b1a50',1.2)
    for(let i=0;i<2;i++){
      ink(c,`M-24 ${32+i} V${422+i} L0 ${448+i} L24 ${422+i} V${32+i}`,i?'#ffd78caa':'#642f1d',1.4)
    }
    oval(c,0,17,9,10,'#f8c07d')
    oval(c,0,16,8,9,'#341d16')
    const cord='M0 18 C-6 -68 117 -56 91 -213 M3 17 C5 -68 131 -45 105 -211'
    ink(c,cord,'#331822',9)
    ink(c,cord,'#873621',5)
    ink(c,cord,'#da7542',1.4)
    aura(c,15,66,19,158,'#ffcd84',.54)
  })

  const watch=plate('regretDial',-174,-218,348,396,1.5,c=>{
    const bow='M-10 -149 C-56 -195 56 -195 10 -149'
    ink(c,bow,'#29191a',10)
    ink(c,bow,metal(c,20),6)
    box(c,-15,-160,30,31,metal(c,16))
    for(let i=-16;i<=16;i+=3)line(c,i,-156,i,-143,'#3c201d',1.5)
    oval(c,-5,10,145,145,'#35201c')
    oval(c,-2,6,145,145,metal(c,145))
    for(const [r,color] of [[144,'#392022'],[141,metal(c,132)],[133,'#492413'],[131,grad(c,94,102,-99,-97,...brass)],[125,'#191827'],[122,'#cb914d'],[119,'#fae1b1']]){
      oval(c,0,0,r,r,color)
    }
    const enamel=c.createRadialGradient(12,11,54,0,0,120)
    enamel.addColorStop(0,'#fbebc6')
    enamel.addColorStop(.87,'#cfb47e')
    enamel.addColorStop(1,'#664729')
    oval(c,0,0,119,119,enamel)
    c.textAlign='center'
    c.font='bold 23px Georgia,serif'
    const hours='XII I II III IV V VI VII VIII IX X XI'.split(' ')
    for(let i=0;i<180;i++){
      place(c,0,0,i*PI/90,1,c=>{
        line(c,0,-139,0,-136,'#472415aa',1.3)
        if(i%3)return
        line(c,0,-112,0,i%15?-106:-102,'#302125',i%15?1.2:2.6)
        if(i%15===0){
          c.fillStyle='#251c22'
          c.fillText(hours[i/15],0,-79)
        }
      })
    }
    for(const r of [114,103,72,69]){
      c.beginPath()
      c.arc(0,0,r,0,2*PI)
      c.strokeStyle='#6c482da6'
      c.stroke()
    }
    for(const [angle,len] of [[-.96,62],[.94,89]]){
      place(c,0,0,angle,1,c=>{
        path(c,`M-3 17 Q-2 -21 -6 -39 L0 -${len} L6 -39 Q2 -19 3 17Z`,'#172031','#705641')
        line(c,0,-len+5,1,-6,'#bca068',1.2)
        oval(c,0,-40,3,5,'#e4bd81')
      })
    }
    aura(c,72,-105,77,11,'#fff0ab',.92,.62)
  })

  // 从原句分版，保留句号。铅字边缘的缺墨和纸面压痕固定在同一位置。
  const sentence=shotLines.join('')
  const rows=[sentence.slice(0,6),sentence.slice(6,10),sentence.slice(10)]
  const typeset=sheet.regretPrint ||= sheet(1100,800,c=>{
    c.scale(2,2)
    c.textAlign='center'
    c.textBaseline='middle'
    const rand=seedRandom(874)
    rows.forEach((row,j)=>{
      const size=j===1?116:57, advance=j===1?131:76
      c.font=(j===1?'bold ':'')+size+'px SimSun, "Songti SC", serif'
      Array.from(row).forEach((ch,i)=>{
        const x=275+(i-(row.length-1)/2)*advance,y=78+j*122
        c.fillStyle='#fff7d1'
        c.fillText(ch,x-1,y+1.6)
        c.fillStyle=j===1?'#17161a':'#36251e'
        c.fillText(ch,x,y)
        if(j===1){
          c.strokeStyle='#201b1b'
          c.lineWidth=1.2
          c.strokeText(ch,x,y)
        }
      })
    })
    c.globalCompositeOperation='destination-out'
    for(let i=0;i<16500;i++){
      box(c,rand()*550,rand()*400,rand()*2,.3+rand(),'#00000042')
    }
  })

  ctx.save()
  ctx.translate(640,360)
  const zoom=1.018+.154*descend+.016*drift
  ctx.scale(zoom,zoom)
  ctx.rotate(-.121+.042*descend)
  ctx.transform(1,0,-.095,.88+.066*descend,1,0)
  ctx.translate(-315-311*descend-68*drift,-132-256*descend-9*drift)
  book(ctx)
  marker(ctx)
  const glint=ease(4.75,6.6)
  aura(ctx,1109-glint*41,123+glint*405,17,67,'#ffcd76',.85,.102)
  aura(ctx,1109-glint*41,123+glint*405,3,27,'#fff6bd',.94,.102)

  ctx.save()
  ctx.translate(167,287)
  ctx.rotate(-.28)
  if(focus>.05)ctx.filter='blur('+(2.1*focus)+'px)'
  watch(ctx)
  const step=t*4, phase=step%1
  const tick=Math.floor(step)+smooth01(phase/.19)+.105*sin(phase*21)*Math.exp(-phase*5)
  ctx.rotate((15+tick/4)*PI/30)
  line(ctx,1,26,1,-104,'#3a1f185c',3)
  line(ctx,0,26,0,-105,'#982e13',2)
  oval(ctx,0,19,4,6,'#902914')
  oval(ctx,0,0,7,7,metal(ctx,7))
  oval(ctx,0,0,3,3,'#251621')
  ctx.restore()
  aura(ctx,213+descend*26,222,71,25,'#fffcea',.55,.57)
  aura(ctx,263,198,45,5,'#fff9ca',.97,.69)

  // 由左至右沿字距显影，第三行在第四秒之前落定。
  ctx.save()
  ctx.translate(440,198)
  if(focus<.99)ctx.filter='blur('+(6*(1-focus))+'px)'
  for(const [j,top,bottom,start,interval] of [[0,0,129,.65,.145],[1,129,271,1.83,.26],[2,271,400,3.3,.185]]){
    const advance=j===1?131:76
    for(let i=0;i<rows[j].length;i++){
      const x=275+(i-rows[j].length/2)*advance
      ctx.globalAlpha=.022+.978*smooth01((beat-start-i*interval)/.48)
      ctx.drawImage(typeset,x*2,top*2,advance*2,(bottom-top)*2,x,top,advance,bottom-top)
    }
  }
  ctx.restore()

  // 暖光从表盘滑到正文，窗棂和纱褶的影子落在同一个纸面上。
  const wind=sin(t*2.6)+.35*sin(t*4.1)
  const sun=386+503*ease(-.4,3.7)+75*drift+10*wind
  ctx.save()
  ctx.translate(sun,0)
  ctx.transform(1,0,-.44,1,0,0)
  box(ctx,-1700,-490,3450,1600,grad(ctx,-720,0,720,0,
    '#03132ae8','#0a1a30bb','#1825397d','#9d633321','#ffd67206','#ffd6720b','#79412426','#182b4080','#07152ddf'))
  const shadow=-402+14*wind
  box(ctx,shadow,-490,156,1600,grad(ctx,shadow,0,shadow+156,0,'#11243b00','#0d203555','#08183270','#0d203547','#11243b00'))
  for(let i=0;i<6;i++){
    const x=245+i*47+wind*(7+i)
    box(ctx,x,-490,64,1560,grad(ctx,x,0,x+64,0,'#28172800','#38243918','#28172800'))
  }
  ctx.restore()
  ctx.save()
  ctx.translate(12*wind,6*sin(t*2))
  ctx.filter='blur(2px)'
  curtain(ctx)
  ctx.restore()
  aura(ctx,sun-34,-49,240,645,'#ffe3a0',.34,.41)
  aura(ctx,sun-15,-78,44,553,'#ffedbe',.18,.41)
  for(let i=0;i<22;i++){
    const y=(i*179%715)-110+t*(10+i%6)
    const x=575-.44*y+sin(i*123)*420+sin(t+i)*13-t*5
    const light=(.36+.31*sin(i*11+t*2.3))*Math.exp(-(((x+.44*y-sun)/330)**2))
    aura(ctx,x,y,5+i%5,5+i%5,'#ffda86',light)
    oval(ctx,x,y,.72+i%3*.43,1.2,'#fff4c6ac')
  }
  ctx.restore()
}
