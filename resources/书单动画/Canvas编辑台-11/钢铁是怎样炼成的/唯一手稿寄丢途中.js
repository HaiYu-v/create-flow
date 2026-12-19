function drawShot(ctx,t) {
  const {grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const {sin,cos}=Math
  const ease=(start,length)=>smooth01((t-start)/length)
  const cache=sheet.lostPost ||= {}
  const [first,last]=shotLines
  const night='#091424',gold='#ffda91'
  function wood(c,x,y,w,h) {
    const rand=seedRandom(403)
    for(let j=y;j<y+h;j+=78){
      box(c,x,j,w,78,grad(c,0,j,0,j+78,'#a98057','#513729','#261f21','#503a30','#100f17'))
      for(let i=0;i<350;i++){
        const u=x+rand()*w,v=j+rand()*77
        line(c,u,v,u+rand()*230,v+rand()*2,i%3?'#130e1852':'#ffcd8836',rand()*1.6)
      }
    }
  }
  function cord(c,d,w) {
    c.save()
    ink(c,d,'#241414',w+3)
    ink(c,d,'#986039',w)
    c.setLineDash([2,4])
    ink(c,d,'#f2c384',w*.76)
    c.translate(0,-w*.32)
    ink(c,d,'#ffe2a681',1.6)
    c.restore()
  }
  function seal(c,x,y,s,color) {
    place(c,x,y,-.24,s,c=>{
      c.globalAlpha*=.78
      ink(c,'M-49 0a49 49 0 1 0 98 0a49 49 0 1 0 -98 0M-44 -15H44M-44 15H44',color,4)
      c.fillStyle=color
      c.textAlign='center'
      c.font='bold 17px Georgia'
      c.fillText('ПОЧТА',0,-21)
      c.fillText('12 IX 29',0,6)
      c.fillText('СССР',0,33)
    })
  }
  function words(c,str,x,y,size,start,focus,paper=false) {
    for(const [i,ch] of [...str].entries()){
      const accent=focus.includes(ch),h=size*(accent?1.32:1)
      const opacity=ease(start+i*.046,.156)
      const color=paper?(accent?'#832f1c':'#251d22'):(accent?gold:'#f5ead3')
      letter(c,ch,x+h/2,y+6*(1-opacity),h,color,.018*sin(i),opacity)
      x+=h*1.025
    }
  }
  // 同一只粗帆布袋，前襟单独绘制，吞没稿包后随行李车厢远去。
  function sack(c) {
    cache.sack ||= sheet(580,390,c=>{
      const cloth=path(c,'M21 5Q115 46 251 32T559 6Q515 63 527 111C548 206 590 282 546 349Q302 398 31 354C-6 326 15 222 52 122Q73 77 21 5',
        grad(c,28,0,551,80,'#29242a','#aa8756','#48342a','#917559','#be9962','#564539','#151825'),'#cea574',3)
      tooth(c,cloth,0,0,580,380,27000,72,'#ffdb9b65','#160f197a',1.8)
      for(let i=0;i<10;i++){
        const x=44+i*51
        path(c,`M${x} 31q30 44 ${(5-i)*7} 189q43 -131 18 -190`, '#130e1d52')
      }
      seal(c,314,148,1.83,'#211c20')
      cord(c,'M26 10Q194 68 556 11',9)
      box(c,0,0,580,390,grad(c,0,0,0,360,'#130d1900','#081222cd'))
    })
    c.drawImage(cache.sack,-290,0)
  }
  function packet(c) {
    cache.bundle ||= sheet(490,330,c=>{
      const rand=seedRandom(52)
      c.transform(1,.035,-.16,.83,66,9)
      for(let i=77;i>=0;i--){
        box(c,rand()*5,i,406,272,grad(c,0,0,410,0,'#69412a',i%3?'#c59b63':'#795436','#ebc989','#835330'))
      }
      const p=path(c,'M0 0Q210 6 406 0L410 268Q143 265 3 275Z',grad(c,20,0,376,257,'#ab7641','#ffe4a6','#f2d596','#bd8d57'))
      tooth(c,p,0,0,415,275,4900,44,'#fff2c753','#4b25163d')
      c.font='italic 16px Georgia'
      c.fillStyle='#422a25'
      c.fillText('Как закалялась сталь',93,29)
      for(let i=0;i<10;i++){
        const y=53+i*21
        c.fillText(['Самое дорогое у человека — это жизнь. Она','даётся ему один раз, и прожить её надо так,','чтобы не было мучительно больно за бесцельно','прожитые годы, чтобы не жёг позор за мелкое'][i%4],24,y)
        for(let x=27;x<348;x+=6)line(c,x,y,x+7,y-rand()*6,'#48221583')
      }
      cord(c,'M174 0L176 268L187 349M182 1L184 268L194 348M1 122Q206 128 409 121',8)
      cord(c,'M180 125C87 74 102 153 182 121C258 57 275 134 181 123Q167 144 120 172M181 123Q216 145 214 196',7)
    })
    c.drawImage(cache.bundle,-245,-165)
    if(t>=.76)seal(c,109,-73,.85,'#8c3020')
  }
  function exterior(c,rail) {
    const rand=seedRandom(42)
    box(c,0,0,1280,720,grad(c,0,0,0,720,'#263948','#afb8ae','#636666','#101726'))
    aura(c,776,219,480,310,'#ffe8bb',.86)
    for(let i=0;i<29;i++){
      const x=rand()*1380,h=70+rand()*175
      line(c,x,331,x-27,330-h,'#16243270',4)
      for(let j=0;j<38;j++){
        const k=rand()
        line(c,x-27*k,330-h*k,x-27*k+rand()*142-71,255-h*k-rand()*54,'#13243535',.85)
      }
    }
    for(let i=0;i<7;i++){
      place(c,155+i*199,320,0,.6+rand()*.45,c=>{
        path(c,'M-125 6V-69L-20 -150L110 -78V6','#34404ad9')
        ink(c,'M-142 -61L-20 -154L119 -74M72 -99V-153','#26303b',15)
        for(let x=-97;x<100;x+=51)box(c,x,-52,19,27,i%2?'#ffc17b':'#101e29')
      })
    }
    for(let i=0;i<1700;i++){
      const y=321+rand()*400,x=rand()*1280
      line(c,x,y,x+rand()*(y-280)*.31,y+1,i%4?'#0b112457':'#c3dae15c',rand()*4)
    }
    if(!rail){
      place(c,935,205,0,1,c=>{
        c.save()
        c.beginPath()
        c.rect(-183,-26,357,125)
        c.clip()
        wood(c,-183,-26,357,125)
        c.restore()
        path(c,'M-201 -21Q-184 -62 -136 -63H140Q169 -61 188 -22Z',night)
        box(c,-183,96,370,12,night)
        c.fillStyle=gold
        c.font='bold 26px Georgia'
        c.fillText('ПОЧТА',-55,34)
        for(const x of [-120,112]){
          for(let i=0;i<16;i++)line(c,x,112,x+45*cos(i*.393),112+45*sin(i*.393),'#342727',4)
          ink(c,`M${x-46} 112a46 46 0 1 0 92 0a46 46 0 1 0 -92 0`,night,10)
          oval(c,x,112,10,10,'#a67948')
        }
      })
      box(c,0,0,1280,400,'#0c19265c')
      for(const x of [565,766,1160])box(c,x,0,24,404,night)
      wood(c,0,394,1280,340)
      aura(c,700,489,589,258,'#ffb748',.5)
    }else{
      for(let i=1;i<=23;i++){
        const k=(i/23)**3
        line(c,629-188*k,310+420*k,629+858*k,310+420*k,'#111621',31*k)
      }
      for(const x of [567,1245]){
        path(c,`M629 310L${x} 720h36Z`,night)
        line(c,629,310,x,720,'#cedcde',4)
      }
      for(let i=0;i<6;i++){
        const k=.66**i
        place(c,1260-631*(1-k),320,0,k,c=>{
          ink(c,'M0 48V-344M-61 -290H61','#25303a',12)
          ink(c,'M-48 -290Q-136 -183 -247 -194M43 -290Q-96 -185 -184 -194','#34424b',2)
        })
      }
      path(c,'M0 309H623L397 720H0Z','#1b2530')
      line(c,623,310,398,720,'#bab5a6',6)
    }
    aura(c,598,311,668,90,'#dbe1da',.9)
  }
  ctx.save()
  ctx.lineCap=ctx.lineJoin='round'
  if(t<3.04){
    const rail=t>=1.52
    const key=rail?'platform':'office'
    cache[key] ||= sheet(1280,720,c=>exterior(c,rail))
    const slide=ease(0,.76)
    const pan=rail?ease(1.52,1.5):slide
    ctx.translate(-65*pan,-13*pan)
    ctx.scale(1.06,1.06)
    ctx.drawImage(cache[key],0,0)
    if(!rail){
      const drop=ease(.88,.58),rise=ease(.72,.47)
      const x=601+167*slide+139*drop,y=473-128*sin(drop*3.14)+236*drop
      aura(ctx,x,554,325,125,'#120a13',.95)
      place(ctx,906,744-301*rise,-.065,1,c=>{
        oval(c,0,9,273,72,'#0c1019')
        ink(c,'M-269 8Q-205 -115 269 5','#a38a61',9)
      })
      const hit=ease(.55,.21)-ease(.77,.17)
      place(ctx,x,y+hit*5,.12-.19*slide-.18*drop,1-.26*drop,packet)
      place(ctx,x+104,y-80-493*(1-hit),-.07,1,c=>{
        path(c,'M-55 0V-25Q-15 -27 -14 -59L-24 -162H23L14 -60Q16 -28 55 -25V0Z',grad(c,-44,0,46,0,night,'#ae6939','#42221a','#140e17'))
        oval(c,0,-3,57,13,night)
        box(c,-18,-437,36,269,grad(c,-18,0,18,0,night,'#be9060','#41312b',night))
        oval(c,0,-173,51,33,grad(c,-34,-193,23,-148,'#dc9954','#562b20',night))
        box(c,-20,-61,40,12,grad(c,-20,0,20,0,'#653518',gold,'#381e13'))
      })
      place(ctx,906,760-294*rise,-.065+.11*drop,1,sack)
    }else{
      const u=(t-1.52)/1.52
      const scale=(1-u)**2+.035
      cache.car ||= sheet(512,546,c=>{
        path(c,'M22 455V64Q240 -48 488 58V454Z',grad(c,0,0,500,80,night,'#465052','#171f27'))
        c.save()
        c.beginPath()
        c.rect(38,69,435,345)
        c.clip()
        wood(c,38,69,435,345)
        c.restore()
        box(c,38,69,435,390,'#0a222a86')
        box(c,107,77,298,354,'#080e18')
        for(let x=128;x<395;x+=71)box(c,x,100,45,62,grad(c,0,99,0,162,'#c79353','#55342a'))
        for(const x of [48,96,401,456]){
          box(c,x,66,10,371,night)
          for(let y=75;y<430;y+=28)oval(c,x+5,y,2,2,'#9d927c')
          box(c,x,462,39,64,'#10121b')
        }
        box(c,10,429,491,50,night)
        for(const x of [70,440]){
          oval(c,x,371,25,27,night)
          oval(c,x,370,14,16,'#ec5022')
          aura(c,x,370,75,75,'#ff5c1a',.74)
          oval(c,x,366,7,9,gold)
          oval(c,x,456,34,27,'#262933')
        }
      })
      place(ctx,629+288*scale,310+312*scale+sin(39*t)*6*scale,.017*sin(28*t),scale,c=>{
        c.drawImage(cache.car,-256,-526)
        place(c,0,-279,.055*sin(24*t),.475,sack)
      })
      for(let i=0;i<8;i++)aura(ctx,544+90*i-150*u,220+47*(i%4),410,98,'#c4cfd1',.08+.49*ease(2.22,.58))
      place(ctx,665,608,-.16,1.15,c=>{
        const dy=sin(31*t)*8+sin(14*t)*14
        cord(c,`M-140 4C-40 -9 -60 59 42 28S70 -19 30 -5Q-23 22 89 20T${240+dy} ${dy-8}`,9)
        for(let j=-3;j<4;j++)line(c,240+dy,dy-8,282+dy-j*j*3,dy-14+j*5+8*sin(30*t+j),gold,1.35)
      })
    }
    for(let i=0;i<11;i++){
      place(ctx,1320-(t*(301+i*32)+383*i)%1430,280+i*29+41*sin(i+t*6),i+6*t,.35+i*.07,c=>{
        path(c,'M-19 0Q-6 -14 17 0Q8 13 -19 0',grad(c,0,-7,0,6,gold,'#ab6325','#42251b'))
        line(c,-23,0,11,1,'#582b19')
      })
    }
    cache.sign ||= sheet(485,720,c=>{
      c.rotate(Math.PI/2)
      wood(c,0,-468,720,468)
      box(c,0,-468,720,468,grad(c,0,0,0,-468,'#041020ee','#0a1726d9','#080e18aa'))
      line(c,0,-467,720,-467,'#b5814a',3)
      for(const x of [58,441])oval(c,x,-438,6,6,'#13151a')
    })
    ctx.drawImage(cache.sign,0,0)
    ctx.transform(1,-.075,.01,1,0,0)
    words(ctx,first.slice(0,3),110,151,46,0,'')
    words(ctx,first.slice(3,11),91,243,33,.18,'奥斯特洛夫斯基')
    words(ctx,first.slice(11),121,348,54,.76,'如此')
    words(ctx,last.slice(0,6),96,435,45,1.52,'')
    words(ctx,last.slice(6,11),106,517,51,2.02,'唯一手稿')
  }else{
    const push=ease(3.04,2.5)
    ctx.translate(-41*push,-32*push)
    ctx.scale(1+.078*push,1+.078*push)
    cache.room ||= sheet(1280,720,c=>{
      box(c,0,0,1280,720,grad(c,0,0,0,550,'#091624','#466377','#101624'))
      aura(c,775,84,518,385,'#ffe5bd',.67)
      for(const x of [523,698,894,1100])box(c,x,0,17,320,night)
      ink(c,'M0 269V138Q10 81 78 81H490Q550 81 554 148V287',night,19)
      for(let x=51;x<535;x+=56)line(c,x,86,x,261,night,10)
      path(c,'M26 264Q36 192 181 146Q257 98 375 153L497 265',grad(c,183,141,199,255,'#cec4ac','#697a86','#19273a'))
      for(let i=0;i<14;i++){
        const x=327+i*36,y=189+21*cos(i*.88)
        path(c,`M${x-98} 294q22 -105 98 ${y-294}q62 -20 108 112`,grad(c,x-63,194,x,265,'#86989e','#344451',night))
      }
      wood(c,0,259,1280,470)
      box(c,0,259,1280,470,grad(c,0,259,0,704,'#081629c9','#14243755','#050d1aca'))
      aura(c,482,421,611,284,'#ffd58b',.44)
      place(c,109,228,.067,1,c=>{
        c.transform(1,0,-.092,1,0,0)
        c.shadowBlur=22
        c.shadowOffsetY=14
        c.shadowColor='#040b18'
        const paper=path(c,'M0 0Q399 7 744 0L752 351L729 385Q336 378 4 389Q14 138 0 0',grad(c,16,32,715,389,'#938679','#e9d6ae','#f5e6be','#c4b69e','#89909a'))
        c.shadowColor='transparent'
        tooth(c,paper,0,0,750,390,13500,9,'#fffaf758','#4637232d')
        path(c,'M729 385L723 352L752 351','#dfd3b6')
      })
      place(c,1030,532,0,1,c=>{
        const brass=r=>grad(c,-r,0,r,0,'#4d3526','#ffdc94','#935b26','#392222','#11141d','#946335')
        aura(c,37,25,218,61,'#010816',1)
        path(c,'M-130 0Q-126 -24 -46 -38Q-8 -48 -16 -114V-330H16V-109Q8 -49 46 -38Q126 -24 130 0Z',brass(119))
        box(c,-15,-330,30,260,brass(15))
        for(const [y,r] of [[0,137],[-12,121],[-31,78],[-45,44],[-56,31],[-71,24],[-123,22],[-244,29],[-262,24]]){
          oval(c,0,y,r,r*.19,brass(r))
          ink(c,`M${-r} ${y}q${r} ${r*.38} ${2*r} 0`,'#dfa35f',1.4)
        }
        for(const [color,width] of [[night,16],['#875532',11],['#ffdc90',2]]){
          ink(c,'M-173 -357V-319Q-175 -251 0 -251T173 -319V-357',color,width)
          c.translate(0,-1)
        }
        path(c,'M-161 -317Q-177 -443 -103 -446Q0 -456 104 -446Q176 -442 161 -317Z',grad(c,0,-451,0,-319,'#92c1ac','#165249','#08282b','#07131e','#15413b'),'#639285',2)
        path(c,'M-131 -388Q-126 -432 -99 -437L-57 -440L-79 -397ZM-65 -398L-45 -440H-22L-29 -402Z','#ddfff034')
        oval(c,0,-317,162,22,brass(153))
        oval(c,0,-317,158,19,night)
        line(c,117,-315,117,-159,'#ceaa70',1.6)
        oval(c,117,-155,5,10,'#c18c52')
      })
    })
    ctx.drawImage(cache.room,0,0)
    // 风推窗扇，窗影落在纸上。铜灯只有来自窗口的反光。
    place(ctx,734-137*ease(4.56,.73),260,.49,1,c=>{
      box(c,-93,-350,186,1020,grad(c,-93,0,93,0,'#08152a00','#0a1b323d','#08152a00'))
    })
    ctx.translate(109,228)
    ctx.rotate(.067)
    ctx.transform(1,0,-.092,1,0,0)
    words(ctx,first.slice(0,11),65,66,46,0,'奥斯特洛夫斯基',true)
    words(ctx,first.slice(11),225,138,46,.76,'如此',true)
    words(ctx,last.slice(0,11),67,228,49,1.52,'唯一手稿',true)
    words(ctx,last.slice(11),161,314,54,3.04,'寄丢',true)
    const stroke=ease(3.52,.28)
    ctx.beginPath()
    ctx.rect(205,345,175*stroke,21)
    ctx.clip()
    path(ctx,'M207 361Q277 339 372 351Q281 346 207 361','#7e311d')
  }
  ctx.restore()
}
