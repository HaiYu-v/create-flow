function drawShot(ctx,t) {
  const {grad,path,ink,line,box,oval,place,tooth}=paulBrushes()
  const {sin,cos}=Math
  const ease=(a,b)=>smooth01((t-a)/(b-a))
  const summer=ease(.2,.8), fall=ease(.85,1.52)
  const push=ease(1.42,2.3), pan=ease(1.98,3.12), night=ease(2.86,3.82)
  const gold='#ffcf80', blue='#091426'
  const brass=c=>grad(c,634,0,680,0,'#4f2b20',gold,'#94502a','#291c21','#db9346')

  // 同一片枝条上，积雪褪去，叶片先青后金。
  function grove(season) {
    return sheet(470,466,c=>{
      const r=seedRandom(891)
      box(c,0,0,470,466,grad(c,0,0,60,414,'#36526d',['#c2d6da','#fff2be','#ffda92'][season],'#627286'))
      aura(c,276,130,190,208,'#fffada')
      for(let i=0;i<60;i++){
        const x=r()*470,y=r()*300
        aura(c,x,y,55,93,['#678097','#47653d','#c75f20'][season],.34)
        line(c,x,y,x+23,460,'#243a473a',3)
      }
      function twig(x,y,a,len,n) {
        const u=x+cos(a)*len,v=y+sin(a)*len
        line(c,x,y,u,v,'#2d2928be',n*.69)
        if(n>1) {
          twig(u,v,a+.46,len*.73,n-1)
          twig(u,v,a-.58,len*.77,n-1)
        } else if(season) {
          for(let i=0;i<12;i++)
            oval(c,u+r()*46-23,v+r()*50-25,2+r()*4,2+r()*7,
              (season===1?['#334735b0','#748438ba','#bdc96899']:['#913819b0','#de7d25c0','#ffd459ad'])[i%3],r()*3)
        } else line(c,x,y-1,u,v-1,'#ffffffaa',1)
      }
      for(const x of [72,331,396]){
        place(c,x,460,x===331?.09:-.08,x===396?.68:1,c=>{
          for(let i=0;i<11;i++)twig(0,-70-i*48,i%2?-.84:-2.47,50+r()*56,5)
          path(c,'M-18 0Q0 -282 -10 -730L5 -730Q4 -310 18 0',grad(c,-14,0,16,0,'#344251','#b3aea1','#fff7dd','#887665'))
          for(let i=0;i<135;i++){
            const y=-r()*490,x=(14+y*.017)*(i%2?1:-1)
            line(c,x,y,x*(1-r()*1.42),y+r()*3,'#28252aaf',r()*4)
          }
        })
      }
    })
  }
  sheet.winter15 ||= grove(0)
  sheet.green15 ||= grove(1)
  sheet.fall15 ||= grove(2)

  function wood(c,x,y,w,h) {
    const r=seedRandom(49+w)
    box(c,x,y,w,h,grad(c,x,y,x+w,y+h,'#513831','#1d2028','#0b1626','#342423'))
    for(let i=0;i<w*2;i++){
      const u=x+r()*w,v=y+r()*h
      line(c,u,v,u+2,v-r()*h*.45,i%3?'#090e1933':'#dea35818',r()*2)
    }
    line(c,x+w,y,x+w,y+h,'#ffc77c91',2)
  }

  sheet.room15 ||= sheet(1430,765,c=>{
    wood(c,486,0,51,470)
    wood(c,730,0,27,470)
    wood(c,958,0,460,470)
    box(c,506,100,460,20,grad(c,0,100,0,120,'#846547','#271d1d','#bc9260'))
    const cloth=grad(c,920,252,1104,480,'#ffe7bd','#b69d7d','#536073','#112039')
    // 铁床架、软枕和宽松的病号衫。
    for(let x=1100;x<1380;x+=64)box(c,x,165,11,296,grad(c,x,0,x+11,0,gold,'#3f342c',blue))
    ink(c,'M1050 197Q1230 89 1370 155','#867050',15)
    ink(c,'M1050 191Q1230 83 1370 149',gold,2)
    path(c,'M836 466Q926 271 1057 251C1175 201 1248 241 1337 203Q1297 311 1400 503Z',cloth)
    path(c,'M1140 281Q1203 249 1288 243L1190 279 1249 268 1157 322','#12223966')
    const shirt=path(c,'M814 505Q830 366 889 350L966 308 1064 293C1144 337 1202 316 1228 505Z',cloth,'#d1af7b',2)
    tooth(c,shirt,810,294,427,213,5200,713,'#fff1c72b','#20182638',-.7)
    path(c,'M866 380L902 441 887 375 927 486 844 489M1083 475Q1114 382 1162 353L1112 429 1174 388 1126 461','#1a233470')
    path(c,'M940 263L962 338 980 382 1067 309 1040 227Z',grad(c,952,275,1023,333,'#331e21','#814333','#d78c56'))
    path(c,'M953 302L978 375 934 348 899 364 937 312M980 377L1065 282 1108 319 1037 381 1022 349Z',cloth,'#574134',2)
    ink(c,'M970 377L989 479M987 383L1004 480','#665443',2)
    for(let i=0;i<3;i++)oval(c,983+i*6,395+i*31,5,6,'#c89d6d')
    box(c,0,465,1430,300,grad(c,0,465,50,730,'#392427','#855135','#261c20',blue))
    aura(c,752,542,470,164,'#ffb345',.67)
    const r=seedRandom(804)
    for(let i=0;i<1000;i++){
      const x=r()*1400,y=467+r()*276
      line(c,x,y,x+170*r(),y-4,i%2?'#ffc07127':'#170f1a39',r()*2)
    }
    // 黄铜灯柱与搪瓷罩。
    oval(c,656,494,94,18,'#21151bbf')
    oval(c,656,486,74,17,brass(c))
    path(c,'M598 487Q647 479 647 435L650 271H663L666 438Q665 472 711 487Z',brass(c))
    for(const y of [227,405,451,471])oval(c,656,y,19,10,brass(c))
    path(c,'M536 315Q556 235 641 230L672 230Q754 238 777 315Z',
      grad(c,550,245,730,343,'#122433','#64847a','#293b38','#121e23'),'#dc9e52',3)
    oval(c,656,315,121,14,'#e19040')
    oval(c,656,316,116,10,'#fff2a0')
    oval(c,656,321,30,17,'#fffad6')
    line(c,738,321,738,393,'#ecaf58',1.5)
    oval(c,738,395,4,7,gold)
    aura(c,656,329,210,179,'#ffae38',.58)
    aura(c,655,325,77,49,'#fff6c6')
  })

  sheet.page15 ||= sheet(280,148,c=>{
    const paper=path(c,'M0 4L274 0Q271 69 280 143L4 148Q11 96 0 4',
      grad(c,16,28,281,97,'#ffecbc','#ecc48b','#c99660','#fce7b5'))
    tooth(c,paper,0,0,280,148,2100,39,'#fff5d44a','#68411633')
    c.font='italic 12px Georgia, serif'
    c.fillStyle='#43322b'
    const lines=['Ветер гудел в ветвях берёз.','Сквозь снег, навстречу ветру,','по узкой дороге шли товарищи.','Над лесом занималась заря.']
    for(let i=0;i<9;i++)c.fillText(lines[i%4],20+i%3*7,19+i*14)
    path(c,'M249 144Q267 138 280 119L280 143','#9e744b')
    path(c,'M249 144Q260 138 256 124L280 119','#fff3d3')
  })
  sheet.desk15 ||= sheet(1420,730,c=>{
    const r=seedRandom(29)
    // 斜置的写字格，露出槽中的笔迹和起毛的纸纤维。
    place(c,581,530,-.12,1,c=>{
      c.transform(1,0,.42,.74,0,0)
      c.drawImage(sheet.page15,0,0)
      const board=path(c,'M-5 -3L265 0 275 129Q276 146 255 149L-4 155Z',
        grad(c,24,0,255,123,'#bc8549','#ecc481','#996039'),'#6f412f',3)
      tooth(c,board,0,0,277,152,4500,56,'#ffdf9b73','#31161652')
      for(let i=0;i<7;i++){
        const y=10+i*19
        box(c,15,y,231,12,'#643c25')
        c.drawImage(sheet.page15,15,10+i*14,231,11,15,y+2,231,11)
        for(let j=0;j<36;j++){
          const x=14+r()*230
          line(c,x,y,x+r()*6,y+r()*6,'#ffe2aaab',.86)
        }
      }
      path(c,'M231 149Q259 145 246 116Q269 126 275 112Q281 150 231 149',
        grad(c,255,117,264,149,'#865431','#ffdfa0','#57321e'))
    })
    oval(c,782,659,99,21,'#100f19a1')
    for(const [y,w,h,color] of [[646,91,25,'#68636a'],[640,95,22,'#e7cfac'],[639,81,17,'#524849'],[641,75,14,'#bda482']])
      oval(c,780,y,w,h,color)
    for(let i=0;i<4;i++)place(c,724+i*10,629+i*7,-.17,1,c=>{
      const w=59+i*6
      box(c,0,-4,w,8,grad(c,0,-4,0,4,gold,i%2?'#8a3022':'#b67b31','#281519'))
      path(c,'M'+w+' -4l13 4 -13 4Z','#ffe2aa')
      line(c,w+10,0,w+14,0,blue,2)
    })
    for(let i=0;i<35;i++)place(c,870+r()*120,605+r()*74,r()*6,.4+r(),c=>{
      path(c,'M0 0Q4 -10 16 -5L10 2Q6 -3 0 0','#d88e45','#5a311d')
      ink(c,'M0 0Q4 -10 16 -5',gold)
    })
    oval(c,1130,590,232,45,'#160f18bd')
    c.translate(941,397)
    c.transform(1,-.055,.52,.61,0,0)
    for(let i=168;i>0;i-=2){
      const x=-i*.52+r()*8
      box(c,x,i,280,148,grad(c,0,0,290,0,'#fae3ad','#ab7951','#493131'))
      line(c,x,i+148,x+280,i+148,'#3a241b80',r()*2)
    }
    c.drawImage(sheet.page15,0,0)
  })
  if(night<1){
    ctx.save()
    ctx.globalAlpha=1-night
    ctx.translate(810*push-187*pan,422*push)
    ctx.scale(1+.54*push,1+.54*push)
    ctx.translate(-757*push,-523*push)
    ctx.drawImage(sheet.winter15,500,0)
    ctx.save()
    ctx.globalAlpha*=summer
    ctx.drawImage(sheet.green15,500,0)
    ctx.globalAlpha*=fall
    ctx.drawImage(sheet.fall15,500,0)
    ctx.restore()
    for(let i=0;i<71;i++){
      const x=503+(i*113+sin(i+t*2)*9)%441,y=(i*73+t*69)%445
      oval(ctx,x,y,1.7,2,'rgba(255,255,255,'+(1-summer)*.86+')')
      if(i%5===0)oval(ctx,x,y,4,9,'rgba(239,151,43,'+fall+')',i+t*4)
    }
    ctx.drawImage(sheet.room15,0,0)
    const lift=ease(.27,1.49)
    paul(ctx,1001-9*lift,208-9*lift,.89,-.11+.34*lift+.024*sin(10*t),1,.07+.2*sin(22*t))
    aura(ctx,829,303,256,263,'#ffa43b',.19+.04*sin(t*8))
    ctx.drawImage(sheet.desk15,0,0)
    ctx.restore()
  }

  // 纸页由桌角揭起，随纵深分成三排，侧转到最薄时化作金墨。
  if(t>2.65){
    const run=ease(3.42,5.33)
    aura(ctx,907,391,481,309,'#f9ac51',night*.9)
    aura(ctx,890,365,314,164,'#fff2b8',night)
    for(let i=17;i>=0;i--){
      const age=(t-2.65-i*.056)/1.98
      if(age<=0)continue
      const u=smooth01(age), row=i%3, turn=smooth01((age-.49)*2.5)
      const x=810-187*pan+184*1.54+(row-1)*323*u+sin(i*7+age*4)*147*u
      const y=228+240*row*u-336*u+sin(i*3+age*6)*127*u
      place(ctx,x,y,-.055+u*(sin(i)*.75-.39),1.53*(1-u)+(.29+i%5*.075)*u,c=>{
        c.globalAlpha*=smooth01(age*9)*(1-turn)
        c.transform(1,0,.52-u,(.61+.38*sin(age*8+i*u))*(1-turn),0,0)
        c.drawImage(sheet.page15,-140*u,-74*u)
      })
      place(ctx,x,y,-.3+.25*sin(i),1,c=>{
        c.globalAlpha*=turn
        const d='M-145 0Q-70 -18 5 -5Q26 -24 9 -4Q102 5 262 -13'
        ink(c,d,'#ffc14b40',7)
        ink(c,d,'#ffde92',1+i%3)
        aura(c,-140,0,46,6,gold)
      })
    }

    // 逆光中的骑手，前后肢按肩、膝、蹄三段交错收放。
    const phase=(t-3.8)*Math.PI*4/.76
    ctx.save()
    ctx.globalAlpha*=ease(3.47,4.22)
    for(let i=0;i<5;i++){
      const y=480+i*42
      path(ctx,`M420 ${y+91}Q873 ${y-48} 1300 ${y-60}V740H420`,i?'#08142677':'#382d30')
    }
    const scale=.43+.32*run
    const x=1096-245*run
    for(let i=0;i<33;i++){
      const u=(t*1.7+i*.173)%1
      aura(ctx,x+60+384*u,533-u*68+30*sin(i),94,22,i%3?'#bc713b':'#ffce71',.21*(1-u))
    }
    place(ctx,x,529-200*scale+8*cos(phase),-.096,scale,c=>{
      const dark='#101420'
      function leg(front,near,a){
        const fold=(1-cos(a))*.5
        const swing=.82*sin(a)+(front?.21:-.24)
        const knee=.84*sin(a-.37)+(front?-1.54:1.36)*fold
        place(c,front?-135:135,22,swing,1,c=>{
          path(c,'M-36 -19Q-47 26 -17 65L-10 99Q0 111 12 97L14 75Q48 5 29 -29Z',near?dark:'#34212a')
          place(c,0,95,knee-swing,1,c=>{
            path(c,'M-10 -5Q0 -19 12 -5L7 62 11 79Q1 91 -9 78Z',dark)
            path(c,'M-8 74L9 74 12 104 -23 104Q-24 92 -10 91Z',dark)
            line(c,-9,2,-7,68,'#ffad5970',2)
          })
        })
      }
      leg(true,false,phase+.95)
      leg(false,false,phase+2.49)
      path(c,`M154 -54C262 -81 263 ${36+26*sin(phase)} 397 -1Q302 51 237 5L312 56Q222 44 154 -22`,dark)
      path(c,'M-316 -99L-275 -154 -279 -188 -255 -160 -243 -191 -237 -164Q-180 -178 -103 -86Q-40 -44 91 -71C222 -110 231 59 150 70Q116 84 85 68Q3 102 -99 71Q-198 99 -198 1L-217 -77 -281 -47Q-307 -23 -330 -54Z',
        grad(c,0,-163,0,63,'#6d3827','#1b1923',dark),gold,2)
      path(c,'M-250 -160Q-199 -191 -101 -108L-130 -114 -77 -74 -148 -96Z',dark)
      oval(c,-280,-127,4,3,gold)
      ink(c,'M-306 -90L-282 -53Q-202 -62 -152 -145M-282 -53L-249 -146','#ad7043',3)
      leg(true,true,phase)
      leg(false,true,phase+1.57)
      place(c,-24,-68,.055*sin(phase),1,c=>{
        path(c,'M-88 -171L-109 -188 -108 -214 -132 -219 -110 -226Q-103 -259 -56 -241L-45 -217 -54 -187Q-3 -175 25 -82L124 -36 43 -42 74 0 -3 2 -66 38 -57 115 -100 116 -76 98 -97 24 -57 -12 -78 -106 -132 -62 -165 -78 -153 -94 -126 -88Z',dark,gold,1.8)
        path(c,`M-57 -176Q15 -191 99 ${-146+12*sin(phase)}L58 -130 109 -97Q29 -147 -57 -156`,'#973324')
        ink(c,'M-98 -218L-63 -222M-87 -148L-112 -97 -147 -84M-55 -64L10 -81M-79 19L-24 -17','#cd884c',3)
      })
    })
    aura(ctx,921,552,445,67,'#ffae44',.36)
    ctx.restore()
  }

  // 窗板的木纹渐隐，字上的金线与冲锋轨迹相接。
  sheet.panel15 ||= sheet(531,720,c=>{
    for(let i=0;i<5;i++)wood(c,i*105,0,104,720)
    for(let x=35;x<526;x+=105)for(const y of [54,664]){
      oval(c,x,y,6,6,blue)
      oval(c,x-1,y-3,4,1.6,'#ac8359')
    }
  })
  ctx.save()
  ctx.globalAlpha=1-night
  ctx.drawImage(sheet.panel15,0,0)
  ctx.restore()
  box(ctx,0,0,645,720,grad(ctx,0,0,645,0,'#04112344','#06142780','#071526b3','#07152600'))
  place(ctx,66,171,-.066,1,c=>{
    const [first,second]=shotLines
    function row(text,y,start,step,size,large){
      let x=0
      for(const ch of text){
        const hot=large.includes(ch)
        const w=hot?size*1.48:size
        const a=ease(start,start+.15)
        letter(c,ch,x+w/2,y+6*(1-a),w,hot?'#ffce72':'#ffefd2',0,a)
        start+=step
        x+=w
      }
    }
    row(first.slice(0,6),0,0,.079,51,'停下')
    row(first.slice(6),89,.76,.098,42,'四年')
    row(second.slice(0,7),239,2.12,.115,47,'断')
    row(second.slice(7),334,3.04,.076,38,'文字冲锋')
    c.save()
    c.beginPath()
    c.rect(0,0,461*ease(1,1.54),170)
    c.clip()
    ink(c,'M77 131Q140 117 224 126M111 132Q168 123 198 129',gold,2)
    c.restore()
    c.globalAlpha*=ease(3.68,4.56)
    path(c,'M274 382Q402 354 710 372Q424 361 274 382',gold)
    ink(c,'M318 384Q434 364 598 377',gold,1.2)
  })
}
