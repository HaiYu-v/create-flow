function drawShot(ctx,t) {
  const {grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const pan=ease(0,1.14), close=ease(.62,1.46), lower=ease(1.48,2.36)
  const settle=ease(2.36,5.32)
  const zoom=.93+.26*pan+.49*close-.49*lower+.048*settle
  ctx.save()
  ctx.translate(640,360)
  ctx.scale(zoom,zoom)
  ctx.translate(-740-407*pan+142*lower-7*settle,-452+93*pan+81*close-222*lower-20*settle)

  // 书芯以书脊为原点。层叠纸边在下口参差错开，内侧压进冷色的装订沟。
  function volume(c,russian) {
    const random=seedRandom(russian?318:82)
    const cover=russian?'#203240':'#592b22'
    c.shadowColor='#030814ee'
    c.shadowBlur=32
    c.shadowOffsetY=24
    box(c,-402,-7,804,609,cover)
    c.shadowColor='transparent'
    box(c,-398,-4,796,599,grad(c,0,559,0,595,cover,'#130f18',cover,'#bb8455'))
    path(c,'M-17 558 L16 554 L14 666 L2 652 L-11 669Z',
      grad(c,-14,0,15,0,'#381221','#ac4632','#5b2222','#bd623c'))
    for(const side of [-1,1]) {
      c.save()
      c.scale(side,1)
      const contour='M0 17 Q83 -14 215 1 Q312 11 375 -2 L383 543 Q306 560 183 547 Q72 537 0 567Z'
      for(let j=22;j>0;j--) {
        c.save()
        c.translate(j*.5+random()*3,j*1.06)
        path(c,contour,grad(c,0,0,382,0,'#32232a','#a48059','#d8b982','#785437','#e9c58d'),
          j%3?'#45241788':'#fff3bfaa',.7)
        c.restore()
      }
      const paper=path(c,contour,russian
        ? grad(c,0,0,382,0,'#192231','#8a9088','#d4d4be','#f8f3dc','#c2c7b9','#eee6c9')
        : grad(c,0,0,382,0,'#3a221e','#b68b53','#edd09a','#e8c387','#c7975b','#ecc27d'),
        '#ffecc8',1.1)
      c.clip(paper)
      box(c,0,-8,390,590,grad(c,0,0,0,557,'#54250c30','#ffefc100','#fed28b00','#35263878'))
      for(let i=0;i<185;i++) {
        const x=random()*385, y=random()*550
        aura(c,x,y,random()*25+1,random()*19+1,'#7d3810',random()*.14)
      }
      tooth(c,paper,0,-6,385,570,12600,371+side,'#fffde638','#53221024',-.17)
      line(c,35,48,347,42,'#653a2777')
      c.scale(side,1)
      const mid=side*191
      c.textAlign='center'
      c.fillStyle=russian?'#1d2930':'#522e1b'
      c.font='14px Georgia, SimSun, serif'
      c.fillText(russian?'Н. ОСТРОВСКИЙ':'鋼  鐵  是  怎  樣  煉  成  的',mid,36)
      c.fillText(String((russian?268:214)+(side+1)/2),mid,519)
      if(russian) {
        const rows=[
          'Самое дорогое у человека — это жизнь.',
          'Она дается ему один раз, и прожить ее',
          'надо так, чтобы не было мучительно',
          'больно за бесцельно прожитые годы,',
          'чтобы не жег позор за',
          'подленькое',
          'и мелочное',
          'прошлое и чтобы, умирая, мог сказать:',
          'вся жизнь и все силы были отданы',
          'самому прекрасному в мире — борьбе',
          'за освобождение человечества.',
          'И надо спешить жить. Ведь нелепая',
          'болезнь или какая-нибудь трагическая',
          'случайность могут прервать ее.'
        ]
        c.font='16px "Times New Roman", serif'
        for(let i=0;i<21;i++) {
          const row=side<0?i:i+8
          const words=rows[row]
          if(words) c.fillText(words,mid,72+20*i,302)
        }
      } else {
        const excerpt='人最寶貴的是生命。生命對於每個人只有一次。人的一生應當這樣度過，當他回首往事的時候，不因虛度年華而悔恨，也不因碌碌無為而羞恥。這樣，在臨死的時候，他能夠說，我的整個生命和全部精力，都已經獻給了世界上最壯麗的事業。'
        c.font='17px SimSun, serif'
        for(let col=0;col<11;col++) {
          for(let row=0;row<20;row++) {
            const i=(col*20+row+(side<0?47:0))%excerpt.length
            c.fillText(excerpt[i],mid+139-col*28,78+21*row+2*Math.cos(col*.6))
          }
        }
      }
      c.restore()
    }
  }

  const desk=sheet.retranslationDesk ||= sheet(1900,920,c=>{
    const rand=seedRandom(712)
    box(c,0,0,1900,920,grad(c,0,140,1530,740,'#241a1b','#744932','#402d26','#162432','#080f1c'))
    for(let i=0;i<4600;i++) {
      const x=rand()*1900, y=rand()*1000-50
      const len=rand()**2*480
      line(c,x,y,x+len,y-len*.052+rand()*3,i%3?'#130e192f':'#ffb76a20',rand()*1.8)
    }
    for(let y=85;y<1040;y+=201) {
      line(c,0,y,1900,y-99,'#0e0d16',5)
      line(c,0,y+3,1900,y-96,'#c58c5566')
    }
    place(c,505,142,-.066,1,p=>volume(p,false))
    place(c,1350,100,.044,1,p=>volume(p,true))
    // 高窗的斜影跨过两本书，留出镜片下的亮面。
    box(c,0,0,1900,920,grad(c,225,0,1390,558,
      '#051428bd','#542e1633','#14213726','#08172b96','#0b1d3100','#8edbff18','#06183099'))
    for(const x of [340,870,1560]) {
      box(c,0,0,1900,920,grad(c,x,0,x+88,40,'#07152b00','#0c1b3088','#08192b99','#04142900'))
    }
    aura(c,1190,164,580,345,'#c2ecff',.19,-.63)
  })
  ctx.drawImage(desk,0,0)
  box(ctx,0,0,1900,920,'rgba(255,153,42,'+(.14*(1-pan))+')')

  // 凸透镜取样同一块书页，边缘的折射率逐圈变化。
  place(ctx,1147,268,.044,1,c=>{
    const brass=grad(c,-83,-114,84,122,'#432415','#f4b85f','#fff1b7','#9c5723','#392219','#e3a052','#462416')
    aura(c,-11,27,169,138,'#0b1120',.83)
    place(c,-103,31,-.29,1,p=>{
      oval(p,-157,18,206,31,'#06091977')
      path(p,'M-20 -12 L-99 -11 Q-181 -9 -304 -22 Q-337 -23 -340 0 Q-338 25 -304 22 Q-177 9 -18 12Z',
        grad(p,0,-22,0,23,'#100f17','#673926','#b87942','#4e2c23','#170f17','#080e16','#513328'),'#181019',2)
      ink(p,'M-321 -13 Q-260 -10 -114 -5','#f3b36a88',2)
      for(const x of [-330,-309,-104,-96,-72,-52,-42,-32,-15]) {
        const h=x<-300?21:15
        box(p,x,-h,8,2*h,grad(p,0,-h,0,h,'#8a4821','#fff2ac','#c17b33','#3d201b','#eda554'))
      }
    })
    oval(c,-3,7,128,128,'#392019')
    oval(c,0,0,127,127,brass)
    oval(c,0,0,122,122,'#4a2c1a')
    oval(c,0,0,120,120,brass)
    oval(c,0,0,114,114,'#152432')
    c.save()
    c.rotate(-.044)
    for(const radius of [111,105,96,82]) {
      c.beginPath()
      c.arc(0,0,radius,0,2*Math.PI)
      c.clip()
      const k=1.45+.5*close-.17*((radius-82)/29)**2
      const r=radius/k
      c.drawImage(desk,1147-r,268-r,2*r,2*r,-radius,-radius,radius*2,radius*2)
    }
    c.restore()
    const glass=c.createRadialGradient(0,0,45,0,0,112)
    glass.addColorStop(0,'#b6eeff00')
    glass.addColorStop(.79,'#3b76972b')
    glass.addColorStop(1,'#072033b8')
    oval(c,0,0,112,112,glass)
    ink(c,'M-96 45 Q-64 112 18 103','#e6ffff98',2)
    place(c,24-26*pan,0,.26,1,p=>{
      path(p,'M-83 -41 Q-78 -78 -43 -91 L-45 -58Z M-36 -94 Q-16 -102 14 -98 L9 -71 L-39 -60Z M-81 -35 L-47 -51 L-49 -20 L-83 -6Z','#efffff66')
    })
    aura(c,76,-94,32,5,'#fffde6',.45+.55*pan,.66)
    aura(c,76,-94,7,7,'#ffffff',1)
  })

  // 译者的便笺压住书脚。墨迹跟着纸面一起倾斜。
  place(ctx,546,427,-.04,1,c=>{
    const note=sheet.retranslationNote ||= sheet(930,320,p=>{
      const paper=path(p,'M1 7 L333 3 L592 6 L929 1 L926 275 L893 314 L542 310 L196 317 L3 311Z',
        grad(p,0,0,930,222,'#bf945f','#f1d5a2','#f7e6c3','#ebe9d5','#bed0cc'),'#fff4cf',2)
      tooth(p,paper,0,0,930,320,21400,712,'#fffdec57','#56260c20',-.08)
      for(let y=123;y<=255;y+=132) line(p,31,y,897,y,'#7b482d50',1)
      line(p,34,9,34,309,'#92351b66')
      line(p,38,9,38,309,'#92351b33')
      path(p,'M893 313 L888 276 L926 275Z',grad(p,890,277,909,298,'#756352','#f7eed9','#abb2a6'))
      aura(p,95,283,284,109,'#804022',.16)
    })
    c.shadowColor='#070d1dea'
    c.shadowBlur=21
    c.shadowOffsetY=16
    c.drawImage(note,0,0)
    c.shadowColor='transparent'
    const [first,second]=shotLines
    for(let i=0;i<first.length;i++) {
      const accent=i>=12 && i<=14
      letter(c,first[i],79+i*51,71,accent?55:45,accent?'#8f321c':'#34271f',0,ease(1.52+i*.032,1.69+i*.032))
    }
    for(let i=0;i<9;i++) {
      const old=i>0 && i<5
      letter(c,second[i],73+i*50,200,old?54:44,old?'#89613c':'#382721',0,ease(1.9+i*.034,2.04+i*.034))
    }
    const strike=ease(2.07,2.32)
    if(strike) line(c,97,212,97+204*strike,212-21*strike,'#992919be',2.4)

    // 每拍两个字。笔尖横折、下行、提笔，纸上只显出笔锋走过的区域。
    let tipX=536, tipY=159, angle=-.025
    const strokes=[[0,-14,-39],[.13,25,-29],[.23,-31,-22],[.36,33,-13],
      [.47,-29,-4],[.58,33,4],[.7,-28,14],[.8,25,21],[.88,1,37],[1,76,-39]]
    const approach=ease(1.52,2.28)
    tipX-=262*(1-approach)
    tipY-=144*(1-approach)
    tipY+=34*Math.sin(Math.PI*approach)
    angle+=.42*approach
    for(let i=0;i<4;i++) {
      const x=550+90*i
      const progress=Math.min(1,(t-2.28)/.38-i)
      if(progress<0) continue
      const j=strokes.findIndex(s=>s[0]>=progress)
      const [time,u,v]=strokes[Math.max(0,j-1)]
      const [end,a,b]=strokes[j]
      const f=(progress-time)/(end-time||1)
      tipX=x+u+(a-u)*f
      const lastDot=i===3 && j===strokes.length-1
      tipY=198+v+((lastDot?20:b)-v)*f
      angle=.39+.045*Math.sin(progress*14)
      c.save()
      c.beginPath()
      for(let k=1;k<=j;k++) {
        const [,fromX,fromY]=strokes[k-1]
        const [,toX,toY]=strokes[k]
        const px=k===j?tipX:x+toX
        const py=k===j?tipY:198+toY
        c.rect(Math.min(x+fromX,px)-13,198+fromY-9,Math.abs(x+fromX-px)+26,py-198-fromY+19)
      }
      if(progress>=.88) c.rect(x-45,147,90,105)
      c.clip()
      letter(c,second[i+9],x,198,89,'#091b30',-.026)
      c.restore()
    }
    letter(c,second[13],893,213,57,'#0a1c32',0,ease(3.73,3.8))
    if(t>=3.8) {
      const lift=ease(3.8,4.56)
      tipX=896-133*lift
      tipY=218+108*lift
      angle=.39-.77*lift
    }
    const shine=ease(3.78,4.69)
    if(shine>0 && shine<1) {
      const wet=sheet.retranslationInk ||= sheet(360,110,p=>{
        for(let i=0;i<4;i++) letter(p,second[i+9],45+90*i,53,89,'#ddfaff',-.026)
      })
      c.save()
      c.beginPath()
      c.translate(461+459*shine,198)
      c.moveTo(-29,50)
      c.lineTo(12,-50)
      c.lineTo(20,-50)
      c.lineTo(-21,50)
      c.clip()
      c.globalAlpha=.48
      c.drawImage(wet,44-459*shine,-53)
      c.restore()
    }

    // 乌木笔杆，镀金笔舌和铱粒。落纸时投影贴合笔尖。
    place(c,tipX,tipY,angle,1,p=>{
      const gap=12*(1-approach)+20*ease(3.8,4.56)
      aura(p,208,32+gap,271,32,'#0b1326',.74,.08)
      aura(p,32,6+gap,42,10,'#181424',.6,.19)
      const gold=grad(p,0,-16,0,16,'#633318','#ffdb84','#fffad1','#b67b38','#452119','#c28b42')
      path(p,'M0 0 Q30 -7 47 -17 L86 -12 L86 12 L47 17 Q27 6 0 1Z',gold,'#382018',1.4)
      line(p,0,0,43,0,'#0c1523',1.4)
      oval(p,42,0,3,3,'#27151a')
      ink(p,'M33 -8 L49 -12 L64 0 L49 12 L33 8','#663716',1.2)
      path(p,'M69 -16 Q95 -12 126 -21 L388 -19 Q441 -16 436 2 Q434 20 390 20 L127 21 Q98 13 69 16Z',
        grad(p,0,-21,0,21,'#040914','#25425a','#739097','#192637','#070c16','#030611','#483428'),'#0c0c15',2)
      for(const x of [69,119,128,372,383]) box(p,x,-19,5,38,gold)
      line(p,143,-12,358,-12,'#d8f6ff80',1.4)
      oval(p,0,0,2,1.7,'#081222')
    })
  })
  ctx.restore()
}
