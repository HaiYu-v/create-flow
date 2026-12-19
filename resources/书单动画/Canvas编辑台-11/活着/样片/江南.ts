// 水乡长卷。村庄、屋瓦、田埂只画一次，天光与水面另作活动层。
function village() {
  const rand = random(135)
  rect(-220,-220,1800,1150,shade(-100,390,'#dc7660','#ffa968','#ffda8b','#fce5b3'))
  glow(917,228,370,'#fffaa3cf')
  for(let i=0;i<96;i++) {
    const x = rand()*1550-80
    const y = 38+rand()*205 + 17*sin(x*.01)
    oval(x,y,rand()*160,rand()*4+.2,i%3 ? '#fff2bc36' : '#e9705025',-.026)
  }
  oval(917,216,67,67,'#fffbd2')
  for(let i=0;i<3;i++) {
    const base = 225 + i*37
    let crest = 'M-220 383'
    for(let x=-220;x<1530;x+=3) {
      const y = base + 48*sin(x*.006+1.4*i) + 20*sin(x*.017+i) + 6*cos(x*.052) + 3*rand()
      crest += ' L'+ x +' '+ (y + 50*Math.exp(-((x-917)**2)/22000))
    }
    path(crest+' V400 H-220Z',shade(170,355,['#dd7362','#af6261','#634755'][i],'#ffc889'))
  }
  for(let i=0;i<130;i++) {
    const x = rand()*1600-100
    oval(x,273+rand()*70,rand()*160,rand()*2,'#ffdf9c35')
  }
  function tree(x:number,y:number,h:number, tone:string) {
    begin(x,y,0,h/100)
    line('M0 1L5 -72 M2 -24 L-15 -54 M2 -29 L26 -65',tone,4)
    for(let j=0;j<165;j++) {
      const a=rand()*tau, r=sqrt(rand())
      const u=cos(a)*r*40, v=sin(a)*r*43-63
      oval(u,v,rand()*10+2,rand()*9+3,tone)
      if(j%2) oval(u+6,v-5,rand()*6,.5+rand()*3,'#ffb2404a',-.46)
    }
    end()
  }
  for(let x=-90;x<1470;x+=12+rand()*20) {
    tree(x,347,(25+rand()*52)*(abs(x-915)<100?.5:1),'#87584d')
  }
  function house(x:number,y:number,k:number,brick:boolean) {
    begin(x,y,0,k)
    const wall=brick?'#bf5d3e':'#f4cc94'
    rect(-49,-59,96,59,wall)
    path('M-49 0V-59L-28 -83L-5 -58V0Z',brick?'#924741':'#b78466')
    if(brick) {
      for(let i=0;i<180;i++) rect(rand()*90-47,-4*Math.floor(rand()*15),rand()*5,.75,'#ffba6d62')
    }
    rect(-5,-58,52,5,'#502f33a0')
    rect(24,-24,13,24,'#4e3335')
    rect(26,-21,1.5,21,'#cf7e4c')
    for(const left of [-41,-22,3,25]) {
      for(const top of [-47,-22]) {
        if(left===25 && top===-22) continue
        rect(left,top,11,13,'#51383a')
        rect(left+1,top+1,8,10,rand()<.24?'#ffb449':'#3a3540')
        rect(left+4,top,1,12,'#885549')
        rect(left,top+6,11,1,'#805047')
        rect(left-1,top+13,13,1.6,'#ffd995')
      }
    }
    path('M-56 -55 L-30 -86 H27 Q40 -66 56 -58 L54 -54 H-4 L-29 -80 L-51 -54Z','#45333c')
    path('M-28 -84 H27 Q37 -67 55 -58 H-4Z','#4c4952')
    for(let i=0;i<25;i++) {
      line('M'+(-27+2.2*i)+' -83 q10 15 25 25','#b78c785f',.85)
    }
    line('M-55 -57L-29 -85 H27 M-5 -57H55','#ffd78e',1.6)
    rect(-33,-69,7,8,'#603f3d')
    end()
  }
  for(const x of [33,244,451,568,747,1087,1172,1345]) {
    tree(x,349,75+rand()*62,'#503f42')
  }
  for(const x of [37,161,354,458,538,652,774,1068,1170,1270]) {
    house(x,346,.65+rand()*.5,rand()>.48)
  }
  house(596,349,1.13,true)
  house(680,348,.69,false)
  house(1013,347,.54,false)
  for(const x of [307,489,734,1118,1314]) tree(x,352,49+rand()*75,'#41393d')

  // 电线的垂弧沿村道向远处缩小。
  line('M-140 142 Q172 239 395 178 Q593 224 793 219 Q930 258 1060 243 Q1190 276 1370 260 M-140 155 Q172 253 395 191 Q593 239 793 231 Q930 268 1060 253 Q1190 284 1370 269','#50383c',1.4)
  for(const [x,y] of [[395,178],[793,219],[1060,243],[1370,260]]) {
    begin(x,y,0,(355-y)/160)
    path('M-4 160 L-2 -8 L2 -8 L5 160Z','#493a3c')
    line('M2 -7L4 157','#ffcb7b',1.5)
    for(const j of [1,14]) {
      rect(-15,j,30,3,'#523c3a')
      for(const a of [-12,10]) rect(a,j-5,3,6,'#473438')
    }
    end()
  }
  rect(-220,344,1800,12,'#b27144')
  for(let i=0;i<1300;i++) oval(rand()*1650-180,346,rand()*6,rand()*7,'#503c36')
  rect(-220,352,1800,6,'#ffcf74')
  rect(-220,358,1800,8,'#694339')
  rect(-220,366,1800,517,shade(366,733,'#ffe293','#f9aa5f','#d46647','#743f48'))
  for (let i=0;i<1400;i++) {
    const y=rand()**2*428
    rect(rand()*1550-110,366+y,5+rand()*(15+y*.2),rand()*1.8,i%2?'#79333835':'#ffdf8f61')
  }
  for(let i=0;i<6;i++) {
    const y=370+i*i*5.1
    const x=860-i*i*29
    begin(x,y,0,1+i*.06,.26+i*.16)
    path('M-1300 -15 Q-273 -31 0 0 Q-116 9 -444 16 L-1300 30Z',i<2?'#9c5a35':'#634135')
    line('M-990 -18 Q-160 -21 0 0','#f6af47',5)
    for(let j=0;j<1300;j++) {
      const u=rand()*1030
      const v=-35*u/1030+rand()*7
      oval(-u,v,rand()*1.4+.6,rand()*9,'#ad692d',.3)
      oval(-u+1,v-5,1,rand()*5,'#ffce56',.5)
    }
    end()
  }
  path('M1530 372Q834 388 1044 395Q1197 401 1520 462V493Q1305 422 1010 401Q818 382 1530 366Z','#874432')
  path('M1480 410Q1214 392 1050 393Q1212 402 1480 454Z','#cf802f')
  for(let j=0;j<1700;j++) {
    const x=rand()*395
    oval(1050+x,393+rand()*.1*x,1,rand()*x*.056,'#ffcb56',.44)
  }
}

function cycle(x:number,t:number) {
  begin(x,355,0,.68)
  const dark='#342d36'
  for(const ax of [-19,19]) {
    begin(ax,-13,t*4)
    line('M13 0 A13 13 0 1 1 12.99 -.2',dark,2)
    for(let i=0;i<6;i++) {
      c.rotate(PI/6)
      rect(-12,-.24,24,.48,'#483538ab')
    }
    end()
  }
  line('M-19 -13L-7 -29H13L-1 -12L-19 -13 M-1 -12L-9 -33H-14 M19 -13L10 -36H15 M-30 -28H-13',dark,2)
  for(const angle of [t*5,t*5+PI]) {
    line('M-9 -34L'+(sin(angle)*4+2)+' -26L'+(cos(angle)*6-1)+' '+(-13+6*sin(angle)),dark,4.3)
  }
  path('M-14 -33Q-12 -55 1 -56L6 -49L-5 -32Z', '#38404a')
  oval(4,-61,5.8,7,dark)
  oval(4,-65,12,2.3,'#844734')
  line('M0 -50L5 -39L14 -36',dark,4)
  end()
}
function starlings(t:number) {
  for(let i=0;i<7;i++) {
    begin(761+t*41-i*39,139-i*6+22*sin(i*5)+4*cos(t*2+i),-.15,.52+.15*sin(i))
    const f = 14*sin(6*t+i*2)
    path('M-25 '+f+' Q-12 -5 0 0 Q9 -8 23 '+f+' Q7 -3 0 4 Q-7 1 -25 '+f,'#56313a')
    end()
  }
}
function sparkles(t:number) {
  const rand = random(84)
  for(let i=0;i<270;i++) {
    const h = rand()*400
    const x = 915+(rand()+rand()-1)*(92+.6*h)
    const a = .55+.45*sin(3*t+8*i)
    oval(x+4*sin(i+t),367+h,rand()*(10+h*.06)*a,.3+a,'#fff7bcd4')
  }
}
function reeds(t:number,side:number) {
  const rand=random(490+side)
  begin(side>0?0:1280,735,0,side,1)
  for(let i=0;i<95;i++) {
    const x=rand()*285-55
    const h=(1-x/300)*(70+rand()*327)
    const lean=sin(x*3)*.43+.12+sin(t*1.75+x*.007)*.09*side
    const color=i%4?'#382c34':'#723731'
    begin(x,0,lean,h/220)
    path('M0 0 Q-12 -100 20 -210 Q-7 -94 6 0Z M1 -12 Q-24 -126 -89 -172 Q-18 -140 4 -32Z',color)
    if(i%3===0) {
      line('M2 0Q-12 -85 23 -190',color,2)
      for(let j=0;j<33;j++) {
        oval(23+j*.41+rand()*6,-182-j*1.7,1+rand()*2,rand()*12+3,j%5?color:'#db853e',.8-rand())
      }
    }
    end()
  }
  end()
}
