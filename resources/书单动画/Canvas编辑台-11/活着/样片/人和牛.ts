const outline = '#302330'
const sunlight = '#ffdc89'
const skin = '#aa5336'

// 水牛与老人共用落脚相位。支撑腿向后移，摆动腿抬起再向前伸。
function stride(angle:number, amount:number) {
  const swing = Math.max(0, sin(angle))
  return {dx: -23*cos(angle)*amount, lift: swing*amount}
}
function buffaloLeg(x:number, phase:number, moving:number, hind:boolean, far:boolean) {
  const {dx,lift}=stride(phase,moving)
  begin(x,0)
  const knee = (hind?-13:4)+dx*.5+(hind?-10:11)*lift
  const ankle = dx-6
  const y = -10-22*lift
  const hue = far ? '#221e29' : '#37313c'
  path(`M-23 -133 Q-22 -85 ${knee-10} -58 L${ankle-6} ${y}
    l4 10 h20 l-7 -13 L${knee+10} -56 Q18 -91 32 -116Z`,hue)
  if(!far) {
    path(`M15 -117 Q14 -88 ${knee+4} -59 L${ankle+3} ${y} L${knee+10} -56 Q18 -91 32 -116Z`,'#71504a')
    line(`M${knee+10} -55 L${ankle+7} ${y}`,'#e58249',2)
  }
  oval(ankle+6,y+7,11,5,outline)
  end()
}

function neck(t:number,turn:number) {
  begin(251,-159-8*turn,.055*sin(t*4))
  c.transform(1-.12*turn,0,-.77*turn,1,-28*turn,0)
}
function buffaloHead(t:number,turn:number) {
  neck(t,turn)
  begin(78,-20,.26*turn)
  c.translate(-78,20)
  path('M64 -21 Q123 -56 97 -113 Q147 -56 90 -8Z','#342732','#cb7650',2)
  end()
  path('M14 -31 Q52 -60 89 -31 Q109 -23 111 4 L138 45 Q132 80 92 76 L48 48 L-14 35Z',
    shade(-43,67,'#91584a','#463844','#332d38'))
  path('M63 -34 Q84 -41 103 -18 L111 4 L136 45 L116 44 Q108 17 93 16 Q85 -4 63 -34','#a05c46')
  path('M60 -17 Q79 -16 90 -4 L77 7 L51 -2 M55 12 L79 20 L101 48 Q58 34 55 12','#55434a')
  begin(105,-15,.84+turn*.45)
  path('M0 0 Q17 12 32 -23 Q35 10 7 14Z','#54353a','#ef9d55',1.4)
  end()
  line('M84 -34 Q106 -26 111 4 L136 42',sunlight,3)
  // 近侧长角和耳廓分别绕根部转动。
  begin(57,-23,-turn*.78)
  path('M6 6 C-30 15 -90 -15 -83 -84 C-70 -40 -35 -28 7 -17 Q19 -7 6 6Z',
    shade(-68,8,'#e49c62','#755249','#302635'),outline,2)
  line('M-82 -80 Q-66 -29 3 -17',sunlight,2.4)
  for(let i=0;i<8;i++) line(`M${-9-i*5} ${-17-i*1.6}q-8 8 -6 17`,'#362b3580',1.6)
  end()
  const ear = .25*sin(t*4)+.52*sin(30*t)*Math.exp(-((t-6.96)**2)*9)
  begin(46,-11,ear-.5*turn)
  path('M8 -3 Q-13 -10 -56 13 Q-36 34 -12 19Z','#29232e','#8c503b',2)
  path('M-1 2 Q-24 24 -49 14 Q-33 7 -1 2','#ae5a47')
  line('M-52 12Q-17 -8 0 -4','#eb9854',2)
  end()
  const eyeOpen=1-.93*Math.exp(-((t-7.24)**2)*160)
  begin(84-13*turn,3,-.15,1,eyeOpen)
  c.transform(1,0,.77*turn,1,0,0)
  path('M-12 0Q0 -10 10 -1Q4 10 -12 0','#241d29')
  oval(-1-4*turn,0,5.6,4.5,'#130f1a')
  oval(1-4*turn,-2,1.7,1.5,'#fff3b2')
  end()
  begin(-13*turn,0)
  line('M68 -2 Q79 -13 94 -6 M76 10Q85 14 93 9','#c47951',1.6)
  end()
  begin(107,3,0,turn,eyeOpen)
  oval(0,0,5,4,outline)
  oval(-1,-1,1,1,'#ffeaaf')
  end()
  begin(116-7*turn,54,-.1,1+turn*.32,1)
  c.transform(1,0,.65*turn,1,0,0)
  path('M-24 -3 Q-19 -18 4 -14 Q30 -18 26 3 Q29 17 3 18 Q-20 20 -24 -3','#714a49',outline,1.6)
  oval(14,-4,5,3,outline,.55)
  oval(-8,-4,7,4,outline,-.5)
  line('M-17 8Q-4 14 18 9',outline,2)
  line('M-13 -9Q-7 -14 -3 -11 M9 -9Q17 -13 21 -6','#eda367',1.8)
  end()
  line('M57 -12 L97 40 Q126 33 138 40 M96 39 L78 66','#342331',5)
  line('M57 -12 L97 40 Q126 33 138 40 M96 39 L78 66','#dd9756',2.5)
  end()
}
function buffalo(t:number,phase:number,moving:number,turn:number) {
  const lift = moving*2.5*cos(phase*2)
  buffaloLeg(64,phase+PI+.7,moving,true,true)
  buffaloLeg(227,phase+PI,moving,false,true)
  begin(16,-178,.19*sin(3*t)-turn*.14)
  line('M0 0 C-29 36 0 100 -32 143',outline,5)
  path('M-28 133 Q-61 144 -51 177 Q-49 162 -34 155 L-42 168 Q-20 158 -28 133Z',outline)
  end()
  begin(0,lift)
  path('M7 -120 Q-5 -170 25 -196 Q51 -219 106 -205 C171 -194 181 -221 222 -209 Q251 -202 275 -182 L284 -130 Q256 -128 226 -95 C191 -68 97 -82 71 -96 Q24 -81 7 -120Z',
    shade(-212,-80,'#9b6a56','#56434a','#373442','#282532'),outline,2)
  path('M11 -164 Q25 -210 75 -204 Q101 -197 79 -187 Q45 -187 40 -145 Q26 -127 11 -164 M159 -197 Q199 -215 230 -198 L205 -188 L191 -147 Q191 -188 159 -197','#91706085')
  path('M12 -131 Q27 -168 68 -165 L49 -103 Q34 -85 19 -105 M185 -109 Q184 -164 204 -173 Q233 -163 231 -135 L219 -94Z','#393340')
  line('M11 -174 Q24 -219 102 -205 C165 -193 180 -219 220 -209 L251 -196',sunlight,3)
  const rand=random(105)
  for(let i=0;i<260;i++) {
    const x=23+rand()*205
    const y=-197+rand()*92
    oval(x,y,rand()*5,.6, i%3?'#edba7624':'#1f1c2b5a',sin(x/26)*.6)
  }
  buffaloHead(t,turn)
  end()
  buffaloLeg(40,phase+.7,moving,true,false)
  buffaloLeg(205,phase,moving,false,false)
  // 肩轭、麻绳结与磨亮的轭销。
  begin(198,-185+lift,.12)
  path('M-13 -38 Q-7 -48 4 -41 L16 43 Q14 59 0 63Z','#87402e',outline,3)
  line('M-11 -38L-2 -39L10 43','#e09042',5)
  for(let i=0;i<5;i++) line('M-12 '+(i*4-4)+' l24 -4','#f6c373',3)
  oval(0,5,5,5,outline)
  line('M5 50 Q23 132 68 44',outline,6)
  line('M5 50 Q23 132 68 44','#de8e44',3)
  end()
}

function face(t:number,call:number) {
  begin(21,-263,-.08*call)
  path('M-24 -12 Q-7 -43 24 -21 L23 -10 L26 -7 L24 -2 L32 9 L25 11 L26 16 L24 19 Q27 31 15 31 L6 30 L-2 44 L-28 32 L-18 9Z','#b75c38',outline,1.8)
  path('M3 -21 Q27 -25 23 -10 L26 -7 L24 -2 L32 9 L25 11 L26 16 L17 16 L10 11 L6 5 L12 -4Z','#dc8249')
  path('M-14 5 Q-6 24 17 30 L6 30 L-2 44 L-26 30Z','#743736')
  line('M21 -22L25 -8 M24 -2L32 8L27 10 M25 21Q26 29 19 30',sunlight,2)
  // 白发、鬓角与日晒后的眼纹。
  path('M-26 19Q-29 6 -33 1 L-31 -3 Q-40 -15 -29 -25 L-33 -27 Q-23 -28 -21 -34 Q-13 -31 -5 -38 L-5 -34 Q14 -39 26 -30 L21 -29 Q34 -25 25 -16 Q14 -22 5 -16 L1 -5 L-6 -6 L-6 9 L-12 6 Q-14 15 -26 19Z','#d2b598')
  path('M-33 -16 Q-24 -42 11 -34 L5 -37 Q28 -36 28 -19 Q17 -26 6 -20 Q-3 -20 -7 -12 L-9 -19 Q-25 -15 -27 -7 L-25 -16Z','#fff0cc')
  line('M-28 -3 Q-32 -26 -4 -32 M-1 -29 Q16 -37 27 -25 M-20 -22 Q-11 -28 3 -27','#fff9d9',2)
  oval(-10,3,6,9,'#c57046',-.3)
  line('M-13 5 Q-17 -5 -8 -3 L-11 3 L-8 6','#84382e',1.6)
  path('M6 -4 Q12 -12 23 -6 Q14 -7 6 -2','#eed8ac')
  line('M9 1Q16 -3 22 0 M9 3L4 6 M12 5L18 6 M9 -11L19 -13 M10 -14L20 -16 M19 11Q12 14 13 20 M21 9L24 9','#683030',1.1)
  oval(18,.4,2,1.8-call*1.35,outline)
  line('M11 0 Q18 -2 22 0',outline,1.6)
  oval(22,18,4.8,.8+call*2.9,outline)
  path('M15 16 Q19 11 25 13L29 17 L20 15 L13 19 M12 25 L20 27 L25 23 Q26 34 15 35 L17 32 L11 32Z','#f2d4a3')
  for(let i=0;i<5;i++) line('M'+(i*2-1)+' '+(i+16)+' l1 3','#d7a980')
  end()
}

function leg(phase:number, moving:number, far:boolean) {
  const {dx,lift}=stride(phase,moving)
  const knee = 7+dx*.55+18*lift
  const ankle = dx-4+(far?16:-9)*(1-moving)
  const y = -10-18*lift
  const tone = far?'#713630':skin
  line(`M${knee} -66 L${ankle} ${y} l16 6`,tone,12)
  path(`M${knee-10} -69 q-4 12 1 26 L${ankle-4} ${y} h8 L${knee+8} -58Z`,tone)
  line(`M${ankle+3} ${y}l19 6`,'#dc7946',5)
  path(`M-34 -141 L15 -131 L${knee+18} -75 l-4 17 -37 2 L${knee-20} -73 Q-36 -103 -34 -141Z`,far?'#1d2633':'#273549',outline,2)
  path(`M2 -126 L${knee+18} -75 l-22 -7 10 -1Z`,'#425368')
  line(`M${knee-23} -60l39 -2`,'#526071',9)
  line(`M${knee-20} -57l36 -3`,'#887b6e',2)
}

function palm(x:number,y:number,angle:number,grip:boolean) {
  begin(x,y,angle)
  path('M-5 -7 Q6 -13 13 -9 L22 -4 Q26 0 22 4 L10 7 L-4 6Z',skin,outline,1)
  line('M0 -8 L12 -9 L22 -4',sunlight,2)
  for(let i=0;i<3;i++) line('M12 '+(i*3-3)+'l9 3','#71312b')
  if(grip) {
    oval(15,2,7,9,'#c86b3b')
    line('M18 -3l-8 2 M18 1l-8 2 M17 5l-6 1','#76352c')
  }
  end()
}
function arm(x:number,y:number,handX:number,handY:number,far:boolean,grip:boolean) {
  // 从手腕反解肘点，两段手臂在扬绳和拍背时保持同一长度。
  const dx=handX-x, dy=handY-y
  const reach=Math.max(1,Math.hypot(dx,dy))
  const bend=sqrt(Math.max(0,54*54-reach*reach/4))
  const ex=(x+handX)/2-dy*bend/reach
  const ey=(y+handY)/2+dx*bend/reach
  const angle=Math.atan2(handY-ey,handX-ex)
  begin(ex,ey,angle)
  const len=Math.hypot(handX-ex,handY-ey)
  path(`M-8 -12 Q12 -15 ${len} -6 v12 L0 12Z`,far?'#894332':skin,outline,1)
  line(`M6 -11L${len} -6`,'#f5a756',2)
  palm(len,0,-angle*.75,grip)
  end()
  begin(x,y,Math.atan2(ey-y,ex-x))
  path('M-12 -11 Q-6 -25 22 -20 L56 -16 L62 17 L33 19 L8 23 Q-17 17 -12 -11',far?'#203145':'#344d62')
  path('M-9 -16 L38 -13 L26 -6 L42 -9 L4 -3Z','#5d7380')
  path('M6 14L46 4 L27 12 L48 10 L46 18Z','#253448')
  rect(46,-18,13,37,'#758187')
  rect(51,-18,4,37,'#4d6170')
  line('M-4 -18L47 -17L59 -19','#f9b564',2)
  end()
  end()
}
function farmer(t:number,phase:number,moving:number,call:number,pat:number,tap:number,close:number) {
  const bounce=2.7*cos(phase*2)*moving
  leg(phase+PI,moving,true)
  leg(phase,moving,false)
  begin(0,bounce)
  arm(6,-211,64-33*close,-142+21*close,true,true)
  path('M-44 -121 Q-38 -158 -43 -184 Q-42 -218 -9 -237 Q13 -238 22 -219 L25 -178 L18 -151 L30 -126 Q-7 -117 -44 -121Z',
    shade(-234,-125,'#46637a','#30465f','#1d3046'),outline,2)
  path('M-39 -190 Q-35 -223 -12 -230 L-24 -199 L-34 -172 L-32 -194 M-40 -161 L1 -149 L-29 -149 L-39 -141Z','#50677b')
  path('M-22 -155Q-3 -164 18 -199 L10 -154 L20 -138Z','#1c2a3f')
  line('M-43 -127Q-2 -125 26 -132 M-42 -173L-36 -181','#617078',2)
  begin(-37,-163,-.17)
  rect(0,0,17,22,'#3a5060')
  c.setLineDash([2,2])
  line('M1 1H16V21H1Z','#989482',.8)
  end()
  const rand=random(418)
  for(let i=0;i<34;i++) oval(rand()*55-37,-128-rand()*11,1,rand()*2,'#aa6a3e80')
  face(t,call)
  path('M-10 -243 L13 -228 L21 -214 L-20 -233Z','#627881',outline,1)
  line('M-40 -201Q-34 -225 -11 -238',sunlight,2)
  const wristX=mix(80+10*call,103,pat)
  const wristY=mix(-157-73*call,-220+tap*16,pat)
  arm(1,-211,wristX,wristY,false,pat<.6)
  end()
}
