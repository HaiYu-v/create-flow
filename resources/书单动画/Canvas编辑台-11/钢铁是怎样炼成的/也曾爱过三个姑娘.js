function drawShot(ctx,t) {
  const {plate,grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const {sin,cos}=Math
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const arrive=ease(.08,2.16), retreat=ease(2.72,5.31)
  const gold='#ffdc96', blue='#101d2c'
  const lake=plate('loveLake',-640,-60,2020,880,1,c=>{
    const r=seedRandom(211)
    box(c,-640,-60,2020,324,grad(c,0,0,0,260,'#304c64','#93acb8','#f5b77d'))
    aura(c,456,218,510,233,'#ffe1a4')
    for(let i=0;i<390;i++){
      const x=r()*1910-630,y=r()*210
      aura(c,x,y,28+r()*195,3+r()*25,i%3?'#293c55':'#fff5db',r()*.16,-.055)
    }
    aura(c,467,211,175,127,'#fff1bb')
    oval(c,467,209,25,25,'#fff8d4')
    for(let j=0;j<3;j++){
      const tone=['#65657260','#424e5d99','#223846cc'][j]
      for(let x=-640;x<1370;x+=3){
        const h=Math.max(1,25+11*cos(x/89)+17*sin(x/197)+r()*17)*(1-j*.21)
        oval(c,x,255,4+r()*8,h,tone)
      }
    }
    box(c,-640,254,2020,566,grad(c,0,254,0,710,'#ce9571','#859dad','#345469','#102136'))
    aura(c,462,295,429,245,'#ffb56c',.84)
    aura(c,469,342,86,326,'#ffe2a1',.89)
    for(let i=0;i<9700;i++){
      const x=r()*1950-640,y=255+550*r()**2
      const light=Math.abs(x-465)<(y-181)*r()
      oval(c,x,y,2+r()**3*69,.28+r()*(y-180)/295,
        light?(i%3?'#ffeeb047':'#d978513c'):(i%4?'#10253529':'#d9eef53d'),.009*sin(x))
    }
    // 岬角向右收进林间，落日透过树丛照亮弯道。
    path(c,'M551 256 Q728 283 613 328 C550 355 912 345 660 484 L379 820 H1380 V235Z',
      grad(c,0,245,0,648,'#998672','#514a43','#132634','#0a1424'))
    path(c,'M1008 251 C876 282 1193 268 944 335 S855 465 1370 678 L1370 820 H831 C1011 610 445 447 909 336 Q1118 286 982 281 Q935 264 1008 251',
      grad(c,0,248,0,585,'#fff2bf','#d7ad75','#72635a','#213346'))
    for(let i=0;i<3500;i++){
      const y=275+r()*470,x=705+r()*680
      line(c,x,y,x+r()*(y-180)*.12,y+r()*2,i%2?'#ffd99638':'#0916253a',r()*2)
    }
    for(let i=0;i<93;i++){
      const x=632+r()*760
      line(c,x,286+r()*19,x+r()*135-67,-10,'#2532413a',2+r()*10)
    }
    function birch(x,y,w,a){
      place(c,x,y,a,w,b=>{
        const bark=path(b,'M-1 0 Q-.1 -3 -.55 -12 L-.39 -54 H.46 L.54 -11 Q.22 -3 .95 0Z',
          grad(b,-.54,0,.54,0,'#fff3c8','#bbbab0','#656e75','#1b2939'))
        b.save()
        b.clip(bark)
        for(let i=0;i<230;i++){
          const u=r()-.58,v=-r()*34
          line(b,u,v,u+r()*.52,v-.035,r()<.7?'#111a28ab':'#fff9dc92',.01+r()**4*.14)
        }
        b.restore()
        for(let i=0;i<9;i++){
          const v=-3-r()*16,u=(i%2?1:-1)*(2+r()*4)
          ink(b,`M0 ${v} q${u*.6} -1 ${u} -5 l${u*.9} -2`,'#233042',.095)
        }
      })
    }
    for(const args of [[687,306,21,.13],[753,334,36,-.12],[818,310,15,.09],
      [876,294,13,-.06],[1137,335,32,-.09],[1206,428,60,.1],[1294,480,52,-.08]]) birch(...args)
    for(let i=0;i<3700;i++){
      const x=510+r()*876,y=r()**2*183-45+cos(x/73)*37
      oval(c,x,y,2+r()*14,1+r()*6,['#0b1c2ba6','#32413ebd','#ac884967','#ffcc705e'][i%4],r()-.45)
    }
    for(let i=0;i<1900;i++){
      const x=1090+r()*270,y=330+r()*421
      line(c,x,y,x+20*r()-12,y-40*r(),i%4?'#1021348c':'#bb804c61',r()*3)
    }
    aura(c,963,243,376,322,'#ffda96',.95)
    aura(c,969,256,173,196,'#fff3d1',.9)
    for(let i=0;i<55;i++) aura(c,800+r()*295,216,4+r()*34,450,'#ffe4a5',r()*.086,.53)
  })

  ctx.save()
  ctx.lineCap=ctx.lineJoin='round'
  ctx.translate(640+413*(1-arrive)-22*retreat,360+93*(1-arrive)-16*retreat)
  const zoom=1.16-.058*arrive-.095*retreat
  ctx.scale(zoom,zoom)
  ctx.translate(-640,-360)
  lake(ctx)
  for(let j=0;j<86;j++){
    const y=259+(j*43%169),x=463+sin(j*87)*(y-185)*.88
    const flare=(1+sin(t*4+j*31))*.5
    oval(ctx,x+9*sin(j+t),y+sin(t*3+j),1+flare*13,.25+flare,'#fff7d6b3')
  }
  for(let j=0;j<3;j++){
    const p=(t*.52+j*.34)%1
    ctx.beginPath()
    ctx.ellipse(173,421,p*111,p*12,0,0,Math.PI*2)
    ctx.strokeStyle='rgba(255,225,173,'+(.6*(1-p))+')'
    ctx.stroke()
  }

  // 沿着弯道错身走远。宽檐帽、挎包和披肩各有一种步态。
  for(let j=0;j<3;j++){
    const beat=2.28+j*.38
    const opacity=ease(beat,beat+.65)*(1-ease(4.07+.24*j,4.79+.24*j))
    if(!opacity) continue
    const walk=t-beat,step=walk*6+j
    const x=[827,958,1100][j]+(1-j)*walk*18
    const y=[382,351,397][j]-walk*12
    const coat=['#684847','#213449','#514459'][j]
    ctx.save()
    ctx.globalAlpha*=opacity*.84
    aura(ctx,x-25,y+9,71,7,blue,.52,-.21)
    place(ctx,x,y,0,1.04-.078*walk,c=>{
      for(const side of [-1,1]){
        const stride=side*sin(step)
        place(c,side*7,-47,stride*.24,1,b=>{
          path(b,'M-6 0 Q-6 16 -3 33 L-5 40 Q-5 45 8 45 Q11 42 4 37 L5 0',blue)
        })
      }
      c.translate(2*sin(step),-2*Math.abs(cos(step)))
      for(const side of [-1,1]){
        place(c,side*16,-110,-side*(.18+.13*cos(step)),1,b=>{
          path(b,'M-5 0 Q-9 24 -4 49 L4 49 Q8 13 5 0',coat,gold,.75)
          oval(b,0,53,3.6,7,'#ad7554')
        })
      }
      const hem=sin(step)*5
      path(c,`M-6 -132 L-7 -123 Q-27 -118 -19 -105 L-13 -86 Q-15 -71 ${-31+hem} -36 Q-8 -26 ${30+hem} -36 L14 -86 L21 -110 Q21 -119 6 -123 L6 -132`,
        grad(c,-24,0,22,0,'#ffce88',coat,blue,coat),'#ffd394',1.25)
      for(let k=-2;k<3;k++) line(c,k*4,-83,k*11+hem,-36,'#efbf8945',1.7)
      path(c,'M-12 -136 Q-17 -155 0 -155 Q17 -155 12 -135 Q6 -124 -4 -126 Q-11 -127 -12 -136',
        grad(c,-14,0,12,0,'#ffdb8d','#573832',blue),gold,1)
      if(j===0){
        path(c,'M-28 -143 Q-18 -147 -15 -147 Q-15 -165 1 -162 Q14 -163 15 -147 L28 -143 Q5 -137 -28 -143','#be9560','#ffe4a9',1.4)
        ink(c,'M-13 -120 Q-2 -99 15 -118','#ffe1ae',4)
        ink(c,`M6 -139 Q9 -120 ${39+hem} -128`,'#ad6748',4)
      }else if(j===1){
        ink(c,'M-15 -119 L20 -78','#bd8952',3)
        path(c,'M9 -83 L30 -81 L28 -62 L9 -64Z','#533930','#d8995b')
        path(c,'M-13 -150 Q-6 -165 12 -155 L17 -148Z','#263045')
      }else{
        path(c,`M-15 -122 Q2 -129 19 -118 L24 -91 L-4 -78 L-24 -98Z`,
          grad(c,-18,-120,10,-91,'#eed39b','#736166','#3a3746'))
        oval(c,4,-132,9,8,'#382831')
      }
    })
    aura(ctx,x,y-76,65,133,'#ffe6ae',.25)
    ctx.restore()
  }

  ctx.save()
  ctx.translate(80*(1-arrive)-34*retreat,391*(1-arrive)+28*retreat)
  ctx.save()
  ctx.transform(1,-.092,0,1,0,389)
  plate('loveSeat',-150,-40,1080,510,1,c=>{
    const r=seedRandom(1924)
    for(const x of [38,537]){
      box(c,x,-16,43,469,grad(c,x,0,x+43,0,blue,'#493930','#171c25'))
      line(c,x,-16,x+41,-16,gold,3)
    }
    for(let i=0;i<5;i++){
      const back=i<2
      const y=back?i*91:195+(i-2)*53
      const x=back?620:650+(i-2)*63
      const h=back?86:50
      const d=`M-150 ${y} H${x} l${back?3:58} ${h-5} l-5 5 H-150Z`
      c.save()
      c.translate(0,back?4:29)
      path(c,d,'#0a1221','#493a33')
      c.restore()
      const wood=path(c,d,grad(c,0,y,0,y+h,...(back?
        ['#73513a','#322a2b','#122031','#131b29']:['#3c3233','#956441','#493839','#271f27'])))
      c.save()
      c.clip(wood)
      for(let k=0;k<420;k++){
        const u=r()*945-136,v=y+r()*h
        ink(c,`M${u} ${v} q44 ${r()*5-3} ${r()*266} ${r()*4-2}`,k%3?'#060e1c47':'#ffc17b36',.2+r())
      }
      tooth(c,wood,-120,y,940,h,6200,44+i,'#df975950','#080d1c66')
      aura(c,x-21,y,271,102,'#ffb455',back?.27:.71)
      c.restore()
      line(c,-120,y,x,y,'#ffd899',2)
      for(const u of [42,x-38]){
        oval(c,u,y+h/2,6,back?6:3,'#090e19')
        oval(c,u-1,y+h/2-2,4,2,'#996949')
      }
    }
    aura(c,702,299,224,42,'#100e1c',.96)
    ink(c,'M598 207 Q748 173 800 295 Q825 356 763 365 Q725 365 739 330 Q754 311 763 338',blue,16)
    ink(c,'M597 201 Q751 167 805 293','#ce8e56',2)
  })(ctx)

  // 两行刻字沿木板收势，光从上缘逐字落下。
  let cursor=137
  for(const [i,ch] of Array.from(shotLines.join('')).entries()){
    if(i===8) cursor=131
    const accent='爱三个姑娘'.includes(ch)
    const size=accent?70:i<8?46:51
    const start=i<5?1.28+i*.103:i<8?2.01+(i-5)*.086:2.28+(i-8)*.163
    const a=ease(start,start+.26)
    const x=cursor+size/2,y=(i<8?46:135)+4*(1-a)
    letter(ctx,ch,x+2,y+2,size,'#070d18',0,a)
    letter(ctx,ch,x,y,size,accent?'#ffd287':'#f8e9ca',0,a)
    letter(ctx,ch,x,y,size,'#ffefb9',0,a*(1-ease(start+.24,start+.68)))
    cursor+=size+(ch==='，'?-8:2)
  }
  ctx.restore()

  function leaf(c){
    path(c,'M0 0 Q-22 -17 -55 -3 Q-41 16 -19 12 Q-6 11 0 0',
      grad(c,-18,-8,-22,13,'#ffe79c','#ac7935','#493621'),'#edb966',.7)
    ink(c,'M9 3 Q-14 -3 -51 -3 M-13 0 L-27 9 M-22 -2 L-34 -6','#f7cb78',.9)
  }
  for(const [x,y,a] of [[275,622,.29],[449,600,-.3],[618,651,.16],[776,613,.5]]){
    oval(ctx,x-23,y+4,43,6,'#090e18aa',a*.4)
    place(ctx,x,y,a+.05*sin(t*4+x),1,leaf)
  }
  const fall=ease(.75,3.8)
  place(ctx,363+336*fall+32*sin(fall*9),74+520*fall,fall*6.46,1,c=>{
    c.scale(1,.15+.8*cos(fall*13))
    leaf(c)
  })
  for(let i=0;i<3;i++){
    const wind=sin(3*t+i)*.025+.067*sin(5*t-i)*Math.exp(-((t-2.36)**2))
    place(ctx,706+32*i,606-i*5,[-.335,-.042,.29][i]+wind,1,c=>{
      plate('loveBloom'+i,-92,-384,184,405,1.4,b=>{
        const h=[252,244,176][i]
        ink(b,`M0 0 Q-13 -96 0 ${-h}`,'#26372b',6)
        ink(b,`M2 0 Q-11 -96 2 ${-h}`,'#ece197',1.6)
        for(let k=0;k<3;k++){
          place(b,-6,-33-k*37,0,1,p=>{
            p.scale(k%2?-1:1,1)
            path(p,'M0 0 Q-16 -54 -64 -66 Q-39 -56 -35 -35 Q-28 -9 0 0',
              grad(p,-38,-27,-16,-47,'#142b29','#687742','#c4af5f'),'#dec579',.8)
            ink(p,'M0 0 Q-32 -47 -59 -64','#d4bd6b',1.1)
          })
        }
        b.translate(0,-h)
        if(i===1){
          for(let k=0;k<17;k++){
            const side=k%2?1:-1,y=25-k*5
            const x=side*(14-k*.48)
            line(b,x,y-25,x*1.72,y-60,'#ffe695',.9)
            path(b,`M0 ${y} Q${x*1.28} ${y-6} ${x} ${y-28} Q${-x*.32} ${y-19} 0 ${y}`,
              grad(b,0,y,x,y-21,'#38492e','#a6ad61','#fff1a5'),'#fcda86',.85)
          }
          return
        }
        aura(b,0,-14,89,87,'#fff1bd',.28)
        if(!i) b.scale(1,.78)
        const count=i?5:23
        for(let k=0;k<count;k++){
          place(b,0,0,k*Math.PI*2/count+.09,1+.08*sin(k*7),p=>{
            const petal=path(p,i?'M0 4 C-14 -9 -47 -33 -25 -47 Q-11 -54 0 -51 C42 -64 38 -17 0 4':
              'M0 0 C-7 -11 -14 -60 -4 -60 Q0 -58 4 -62 C15 -55 8 -13 0 0',
              grad(p,0,0,7,-59,...(i?['#241932','#604582','#b19acf','#ffe1c5']:['#826347','#d5d8ce','#fffcdd'])),
              '#ffdfba',.82)
            tooth(p,petal,-30,-62,60,65,190,66+k,'#ffffeb49','#40344a38',-1)
            for(let n=-1;n<=1;n++) ink(p,`M0 -3 Q${n*5} -13 ${n*(i?17:5)} -36`,i?'#4127569e':'#af88685c',.76)
          })
        }
        const r=seedRandom(11)
        for(let k=0;k<240;k++){
          const d=r()*(i?8:16)
          oval(b,d*cos(k),d*sin(k),1.7,2,k%3?gold:'#b46b29')
        }
      })(c)
    })
  }
  ctx.restore()
  ctx.restore()
}
