// 两个反打镜头共用一张道具底片，原点落在手指处。
function oldSteel(ctx) {
  const {grad,path,ink,line,oval,tooth}=paulBrushes()
  const black='#060c17'
  // 旧钢发蓝处保留擦痕，扳机护圈中空。以食指第一节为整个手持物的原点。
  sheet.nightSteel ||= sheet(1440,916,c=>{
    c.scale(4,4)
    c.translate(216,104)
    const steel=(y,b)=>grad(c,0,y,0,b,'#b7d9e7','#4d6476','#17293c','#0a1120','#344859','#09101c')
    const rand=seedRandom(312)
    const grip=path(c,'M20 -44Q82 -42 80 11Q85 80 127 98L121 114 57 119Q58 66 21 31L10 1Z',
      grad(c,37,26,112,7,'#160f16','#73402a','#371f1e','#140f17'),black,4)
    c.save()
    c.clip(grip)
    for(let i=-20;i<160;i+=3){
      line(c,29,i,137,i-61,'#e1965a55',.85)
      line(c,24,i,140,i+67,'#090810cf',1.2)
    }
    c.restore()
    ink(c,'M26 26Q59 63 58 115L118 111','#c6874a',1.3)
    ink(c,'M58 117L121 113','#3b5264',5)
    path(c,'M25 -61Q53 -65 59 -86L76 -84 74 -76Q53 -70 55 -45Z',steel(-86,-45),black,2)
    ink(c,'M44 -67L59 -86 76 -84','#d4e4ea',1.3)
    path(c,'M-199 -68L-193 -80Q-181 -80 -176 -67Z',steel(-80,-66),black,1)
    path(c,'M-204 -68H-66V-39L-203 -42Z',steel(-69,-40),black,2)
    oval(c,-203,-55,4.8,13.5,'#89a1ac')
    oval(c,-204,-55,3.9,10.4,'#050b15')
    ink(c,'M-201 -67L-74 -67M-192 -63L-103 -63','#d7e8ec',1.1)
    ink(c,'M-199 -47L-83 -46','#746350',1)
    path(c,'M-164 -41H-69L-65 -28 -161 -32Z',steel(-41,-30),black,1.5)
    ink(c,'M-158 -39L-84 -39','#91aab9',1)
    const frame=path(c,'M-86 -73L22 -76 26 -69Q44 -68 54 -47L67 -25 53 5 32 19 17 12 6 -11 -65 -11 -82 -26Z',
      grad(c,-28,-74,6,8,'#a1b4bd','#2b3948','#0b192a','#364754','#111725'),black,2)
    ink(c,'M-85 -71L20 -74 28 -67M-80 -27L-63 -13H8L23 14','#abc2ce',1.2)
    path(c,'M8 -59L34 -55 49 -36 42 -18 16 -14 2 -24Z','#172331','#526273',1)
    for(const [x,y] of [[18,-51],[32,-28],[-64,-22],[74,77]]){
      oval(c,x,y,5,5.2,black)
      oval(c,x,y-1,4,4,steel(y-6,y+4))
      line(c,x-3,y+1,x+3,y-3,'#0b1321',1.2)
    }
    tooth(c,frame,-80,-75,141,91,1650,35,'#c8d9d931','#02061750',-.2)
    path(c,'M-77 -66Q-83 -29 -75 -20L-4 -20Q4 -39 -3 -67Z',steel(-68,-18),black,2)
    for(const y of [-61,-43,-26]){
      path(c,`M-72 ${y}h46q11 5 0 9h-46Z`,grad(c,0,y,0,y+10,'#040912','#0e1929','#546471'))
      line(c,-70,y+9,-30,y+9,'#a4bcca99',.85)
    }
    ink(c,'M-72 -66Q-76 -43 -70 -22M-10 -66Q-5 -42 -11 -21','#738d9b',2)
    for(let i=0;i<164;i++){
      const x=-192+rand()*215, y=-66+rand()*(x< -82?22:45)
      line(c,x,y,x+rand()*9,y-rand()*1.6,i%4?'#abc9da38':'#0d121978',.22+rand()*.54)
    }
    const guard='M-39 -13C-63 5 -43 38 -15 37Q18 39 26 12'
    ink(c,guard,black,9)
    ink(c,guard,steel(-14,40),5.8)
    ink(c,'M-38 -14C-62 5 -41 35 -15 34Q11 36 22 13','#c8d9dc',1.25)
    ink(c,'M-39 29Q-22 46 6 36','#ad794c',1.2)
    path(c,'M-21 -13Q-3 2 -20 23Q-1 22 -4 -12Z',steel(-13,24),black,1.2)
    ink(c,'M-19 -11Q-4 3 -19 22','#c9dbe1',1.35)
  })
  ctx.drawImage(sheet.nightSteel,-216,-104,360,229)
}
