// 同一套笔触和五官从少年延续到病榻。每一幕的离屏底片由当前场景独享。
function paulBrushes() {
  const tau=Math.PI*2
  const still=sheet.paulPlates || (sheet.paulPlates={})
  function plate(key,x,y,w,h,res,paint) {
    if(!still[key]) {
      still[key]=sheet(Math.ceil(w*res),Math.ceil(h*res),c=>{
        c.scale(res,res)
        c.translate(-x,-y)
        c.lineJoin=c.lineCap='round'
        paint(c)
      })
    }
    return c=>c.drawImage(still[key],x,y,w,h)
  }
  function grad(c,x,y,u,v,...colors) {
    const g=c.createLinearGradient(x,y,u,v)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    return g
  }
  function path(c,d,fill,edge,w=1) {
    const p=new Path2D(d)
    if(fill) {
      c.fillStyle=fill
      c.fill(p)
    }
    if(edge) {
      c.strokeStyle=edge
      c.lineWidth=w
      c.stroke(p)
    }
    return p
  }
  function ink(c,d,color,w=1) {path(c,d,null,color,w)}
  function line(c,x,y,u,v,color,w=1) {
    c.beginPath()
    c.moveTo(x,y)
    c.lineTo(u,v)
    c.strokeStyle=color
    c.lineWidth=w
    c.stroke()
  }
  function box(c,x,y,w,h,color){
    c.fillStyle=color
    c.fillRect(x,y,w,h)
  }
  function oval(c,x,y,w,h,fill,angle=0) {
    c.beginPath()
    c.ellipse(x,y,w,h,angle,0,tau)
    c.fillStyle=fill
    c.fill()
  }
  function place(c,x,y,a,s,paint) {
    c.save()
    c.translate(x,y)
    c.rotate(a)
    c.scale(s,s)
    paint(c)
    c.restore()
  }
  // 干笔蹭出的碎色只落在当前轮廓内。
  function tooth(c,p,x,y,w,h,n,seed,light,dark,slant=0) {
    const rand=seedRandom(seed)
    c.save()
    c.clip(p)
    for(let i=0;i<n;i++){
      const px=x+w*rand(), py=y+h*rand()
      const len=.25+rand()**3*3.8
      line(c,px,py,px+len,py+slant*len+rand()-.5,i%3?dark:light,.23+rand()*.86)
    }
    c.restore()
  }
  return {plate,grad,path,ink,line,box,oval,place,tooth}
}

// 眼睛中线为原点，正比例朝左，镜像交由外层变换。
function paul(c,x,y,scale,angle=0,blink=0,grin=0,look=0,adult=true) {
  const tau=Math.PI*2
  const {sin,cos}=Math
  const {plate,grad,path,ink,line,box,oval,tooth}=paulBrushes()
  // 肖像使用两倍的局部坐标。鼻梁挡住远眼的内眦，靠街的一侧接天光。
  const face=plate('portrait',-112,-144,239,274,1.8,c=>{
    const rand=seedRandom(71)
    const skin=path(c,'M-76 -70Q-89 -48 -81 -22C-79 -13 -84 -10 -79 -3L-76 6Q-83 21 -75 42C-70 54 -69 66 -61 78C-56 88 -50 100 -40 105Q-31 110 -19 107C4 102 34 83 49 65L74 31 81 -45 19 -102Z',
      grad(c,-83,17,68,43,'#f5c391','#f3c08c','#d79465','#ac6041','#663b31','#39272a'))
    c.save()
    c.clip(skin)
    aura(c,-38,-45,73,81,'#ffdcaa',.9)
    aura(c,-12,13,78,87,'#ffcf92',.55)
    aura(c,31,-32,89,78,'#371f24',.86)
    aura(c,-69,-29,25,59,'#fff3c8',.93,.16)
    aura(c,-66,32,18,29,'#cd5843',.68,-.3)
    aura(c,-73,18,10,24,'#ffe0aa',.9)
    aura(c,-55,67,25,52,'#91422c',.62,-.4)
    aura(c,2,37,49,37,'#bc4129',.58,-.42)
    aura(c,6,22,38,21,'#ffbf87',.86,-.32)
    aura(c,-8,23,27,13,'#ffe6ae',.7,-.29)
    aura(c,38,61,75,32,'#30212a',.59,-.87)
    aura(c,22,69,29,49,'#7f4436',.89,.56)
    aura(c,33,87,53,17,'#94a6ac',.73,-.78)
    aura(c,-30,104,65,32,'#824034',.78,-.21)
    aura(c,-29,92,24,16,'#ffdfac',.7)
    aura(c,-38,89,15,8,'#ffdfa4',.75)
    aura(c,-33,59,29,18,'#ffda95',.8,-.2)
    aura(c,-26,81,17,6,'#651f19',.64,-.09)
    aura(c,-41,54,4.7,8,'#994729',.57,-.11)
    aura(c,-35,55,4,8,'#fff1b7',.58,-.17)
    // 眉骨的投影和眼窝的反光。
    for(const [x,w] of [[-62,23],[-4,36]]) {
      aura(c,x,-4,w+6,25,'#5a2921',.78,-.05)
      aura(c,x,3,w,15,'#421d19',.83)
      aura(c,x,10,w,11,'#9d4b33',.78)
      aura(c,x,14,w*.84,6,'#ffcd90',.78,-.08)
      aura(c,x-2,-20,w,11,'#ffe4a8',.85,-.19)
    }
    aura(c,-34,8,11,29,'#8c432e',.68,-.11)
    aura(c,-44,10,10,31,'#ffdf9d',.98,.07)
    aura(c,-46,22,5,17,'#fff0bd',.85,.26)
    // 鼻尖、鼻翼和向人中收拢的半影。
    aura(c,-44,43,22,11,'#5e2721',.83,-.22)
    path(c,'M-45 8Q-48 21 -58 32Q-64 39 -52 42L-45 45Q-39 42 -33 41Q-24 36 -33 29L-39 11Z',
      grad(c,-47,21,-42,45,'#f9c68b','#efab72','#cd7952','#8c4232'))
    aura(c,-53,34,10,7,'#ffd7a3',.89,-.26)
    aura(c,-55,34,4.7,2.5,'#fff3ce',.9,-.29)
    aura(c,-33,35,8,7,'#ffb37a',.91)
    path(c,'M-45 43Q-39 36 -34 39Q-37 41 -45 43Z','#60281f')
    ink(c,'M-32 31Q-26 36 -32 40','#873c2a',1.1)
    ink(c,'M-48 21Q-50 26 -58 33Q-62 37 -57 39','#ae5a39',.91)
    ink(c,'M-49 21L-53 29M-56 33L-58 35','#ffe8b3',1.3)
    ink(c,'M-74 22Q-75 34 -70 44M-60 76Q-50 99 -37 104','#ffcf8b97',1.7)
    // 前额的碎发投影。
    path(c,'M-84 -14Q-65 -28 -62 -45L-62 -27Q-44 -32 -29 -49L-38 -26Q-13 -28 -2 -48L15 -27 33 -15 53 22 72 2 61 -82 -80 -91Z',
      grad(c,-16,-59,-22,-19,'#321918c4','#69341d1c'))
    for(let i=0;i<117;i++){
      const x=rand()*99-76,y=14+rand()*22
      oval(c,x,y,.32+rand()*.91,.32+rand()*.52,i%4?'#762e1d4f':'#ffdb9577',-.25)
    }
    c.restore()
    tooth(c,skin,-86,-75,171,183,4300,63,'#ffedbd22','#7428230e',-.34)
    // 耳轮、耳甲与鬓角处透出的暖红。
    path(c,'M52 6C61 -9 82 -16 87 2Q90 15 78 32Q67 52 55 43L48 35Z',
      grad(c,50,24,86,7,'#693426','#b66140','#8a422e','#e19764'))
    path(c,'M58 16Q65 -3 78 1Q84 7 75 23L68 27 72 14 64 19 62 34Q53 32 58 16Z','#6d2c22')
    ink(c,'M57 10Q73 -12 83 0Q89 11 76 27M66 37Q75 34 80 24','#ffb9789e',2)
    ink(c,'M64 17Q70 6 76 7L71 15Q66 22 65 31','#d97c52',2.1)
    oval(c,58,25,3.2,5.3,'#c4744c',.38)
    ink(c,'M48 47Q39 71 10 87','#e3ae7942',1.3)
  })
  const hair=plate('hair',-120,-161,258,237,1.76,c=>{
    const rand=seedRandom(427)
    path(c,'M-77 -47L-91 -34 -89 -49 -103 -43Q-83 -59 -85 -82L-91 -91 -77 -86Q-46 -131 5 -123Q30 -136 68 -111Q89 -104 93 -74Q116 -52 104 -11L111 -20Q105 13 92 27L95 45 84 39 79 62 69 51 72 34Q103 -8 74 -9Q61 -7 55 15L48 24 45 -1Q26 -10 15 -34L14 -21Q-5 -33 -7 -55Q-15 -33 -43 -27L-31 -46Q-50 -33 -69 -29L-64 -46Z',
      grad(c,-58,-112,49,26,'#9f5831','#552e1d','#3e2219','#281918','#15161e'))
    aura(c,38,-76,70,44,'#be6d36',.42,.61)
    // 每绺发束有各自的走向，亮丝集中在转折处，两端渐细。
    function lock(x,y,a,b,u,v,d,e,w,lit) {
      const bend=grad(c,x,y,d,e,'#20191b','#56311f',lit?'#9a522a':'#56311f','#391e16','#21191a')
      const contour=`M${x} ${y}C${a-w} ${b-w*.36} ${u-w} ${v} ${d} ${e}C${u+w*.68} ${v-w*.34} ${a+w*.5} ${b-w*.32} ${x} ${y}Z`
      path(c,contour,bend)
      const gold=grad(c,x,y,d,e,'#b7733700',lit?'#f49f5d94':'#c97d454c',lit?'#ffce86':'#bc703f94','#cf793635','#dc924400')
      for(let i=0;i<35;i++) {
        const k=(rand()-.58)*w*1.8
        const off=(rand()-.5)*5
        const str=`M${x+off} ${y+off}C${a+k} ${b+k*.3+off} ${u+k} ${v-k*.31} ${d+off} ${e+off}`
        ink(c,str,i%5===0?gold:i%2?'#e18b4626':'#150e1378',.26+rand()*.9)
      }
    }
    lock(8,-114,-54,-140,-77,-80,-113,-83,12,true)
    lock(-12,-118,-51,-109,-95,-79,-103,-38,9,true)
    lock(-15,-103,-63,-110,-70,-40,-98,-34,15,true)
    lock(36,-101,-12,-115,-54,-78,-81,-67,19,true)
    lock(2,-100,-63,-86,-56,-33,-83,-21,12,true)
    lock(22,-90,-18,-97,-41,-47,-67,-30,16,true)
    lock(15,-82,-14,-78,-22,-34,-54,-20,9,true)
    lock(4,-98,15,-64,-4,-47,-28,-28,12,false)
    lock(-5,-107,27,-90,-4,-48,23,-24,12,false)
    lock(-18,-110,8,-144,48,-118,81,-111,11,true)
    lock(-5,-108,45,-146,69,-91,92,-90,19,true)
    lock(26,-114,90,-109,87,-42,116,-36,14,false)
    lock(21,-117,83,-97,65,-36,102,-19,19,false)
    lock(9,-105,51,-90,33,-50,80,-28,15,false)
    lock(11,-90,10,-43,44,-43,50,8,12,false)
    lock(54,-76,51,-60,63,-26,49,21,8,false)
    lock(85,-83,115,-53,95,-4,98,18,9,false)
    ink(c,'M-92 -89Q-49 -146 8 -121M-79 -81Q-79 -104 -46 -110M-49 -119Q-13 -133 13 -115Q9 -136 -17 -142M-72 -66Q-80 -47 -108 -50M-9 -94Q-8 -37 -43 -18','#ecab6699',.83)
    ink(c,'M95 -24Q122 -30 116 -62M79 -90Q95 -102 112 -73M60 -92Q53 -141 20 -136M-31 -90Q-83 -102 -92 -67M-31 -73Q-49 -34 -70 -38','#3f211b',1.1)
  })
  function eye(c,far,look,blink,grin){
    c.save()
    c.translate(far?-62:-4,far?1:-1)
    c.scale(far?.7:1,far?.87:1)
    const up=blink*10+grin*1.4, low=grin*2
    const top=`M-21 4Q-17 ${-4+up} -6 ${-6+up}Q7 ${-9+up} 21 0`
    const lid=top+`Q2 ${13-low*1.6} -13 ${6-low}L-21 4Z`
    if(blink<.96) {
      c.save()
      c.clip(path(c,lid,grad(c,0,-6,0,8,'#633d33','#d6af8a','#fee0b8')))
      const x=-5+look*(far?4:6)
      oval(c,x,.1,8.3,8.7,'#211f1d')
      oval(c,x,.1,7.1,7.7,grad(c,x,-6,x,7,'#12191d','#414536','#956634'))
      for(let i=0;i<23;i++){
        const a=i*tau/23
        line(c,x+cos(a)*4,sin(a)*4,x+cos(a)*7,sin(a)*7,i%3?'#efbe6855':'#1d161775',.61)
      }
      oval(c,x,-.6,4.7,5.3,'#0e1117')
      box(c,-22,-10,46,12,grad(c,0,-5,0,2,'#220e0ede','#27181700'))
      oval(c,x-2.5,-2,1.77,1.3,'#fffadb',-.22)
      oval(c,x+2.6,2.4,.74,.75,'#ffdda7')
      c.restore()
    }
    ink(c,top,'#381c17',2.15)
    ink(c,`M-17 ${-3+up*.6}Q-1 ${-17+up} 18 -5`,'#71331fc4',1.43)
    ink(c,`M-13 ${7-low}Q3 ${12-low*1.6} 18 2`,'#8a4933',.95)
    ink(c,`M-10 ${9-low}Q-3 ${11-low} 7 ${8-low}`,'#ffdc9eac',1.36)
    if(!far){
      path(c,`M9 ${-5+up*.6}Q18 0 24 -2L19 2Z`,'#391a13')
      ink(c,'M18 3L25 0M20 4L25 5','#78382096',.82)
    }
    c.translate(0,far?grin*1.5:-grin*3.5)
    if(far)c.scale(-1,1)
    path(c,'M-24 -13Q-22 -20 -9 -21Q7 -28 26 -18Q13 -21 -6 -15Q-20 -11 -24 -13Z','#48251a')
    ink(c,'M-23 -17Q-12 -21 -3 -22M-18 -13Q-4 -19 12 -20M-7 -20Q11 -28 28 -15','#2b1a16',1.15)
    ink(c,'M-24 -14L-26 -19M-22 -14L-21 -20M-19 -15L-17 -21M-12 -17L-7 -23','#5c2918',.92)
    c.restore()
  }

  c.save()
  c.translate(x,y)
  c.rotate(angle)
  c.scale(scale*(adult?.93:1),scale)
  face(c)
  if(adult){
    // 颧骨、眼窝与下颌的冷色阴影。
    path(c,'M-76 25 Q-53 46 -52 67 L-63 73 Q-74 54 -76 25', '#692f293b')
    path(c,'M-6 34 Q23 30 43 5 Q41 53 9 77 L-6 78 Q11 56 -6 34',grad(c,2,35,35,54,'#7c423019','#4e2c2861','#442c2915'))
    ink(c,'M-19 11 Q-4 19 14 9 M-73 11 Q-63 17 -53 11','#61322678',1.45)
    ink(c,'M-39 98 Q-9 103 36 63','#4c2e2761',2)
    aura(c,4,67,38,32,'#433435',.2)
    aura(c,-3,-1,33,21,'#451d21',.26)
  }
  eye(c,true,look,blink,grin)
  eye(c,false,look,blink,grin)
  const tip=65-10*grin, corner=-8+grin*6
  aura(c,corner+2,tip,7,9,'#7e301f',.59,-.33)
  const seam=`M-55 66Q-45 64 -38 65Q-23 ${67+grin} ${corner} ${tip}`
  path(c,seam+`Q-22 ${74+grin*3} -38 73Q-48 72 -55 66Z`,grad(c,0,65,0,75,'#914032','#d57955','#eea672'))
  path(c,`M-55 66Q-48 60 -42 62Q-38 64 -34 62Q-24 61 ${corner} ${tip}Q-23 ${69+grin*2} -38 67Z`,'#934032')
  path(c,seam+`Q-22 ${67+grin*8} -39 67Z`,'#491e1c')
  ink(c,seam,'#511f18',1.35)
  if(grin>.18){
    c.save()
    c.globalAlpha*=grin
    path(c,`M-43 66Q-22 68 ${corner-4} ${tip+3}Q-23 71 -39 68Z`,'#ffdfb8')
    ink(c,'M-5 53Q1 54 1 61M-11 51L-5 50','#8c402b9e',1)
    c.restore()
  }
  ink(c,'M-41 71Q-36 73 -29 71','#ffd498a6',1.46)
  hair(c)
  c.restore()
}
