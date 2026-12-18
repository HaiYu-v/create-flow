import {type Brush, beat, ink, amber, smooth, randomSource, paper, wash, fill, line, oval, landscape, reeds} from './水田'
import {person, type Pose} from './人物'

const {sin, cos, PI, max, min} = Math
type Paint = string | CanvasGradient
type Point = [number, number]
const gold = '#ffdc91'
const wood = '#763830'
const black = '#141e29'

function rect(c: Brush, tone: Paint, x: number, y: number, w: number, h: number) {
  c.fillStyle = tone
  c.fillRect(x, y, w, h)
}

function glow(c: Brush, x: number, y: number, r: number, color: string) {
  const halo = c.createRadialGradient(x,y,0,x,y,r)
  halo.addColorStop(0,color)
  halo.addColorStop(1,color.slice(0,7)+'00')
  rect(c,halo,x-r,y-r,2*r,2*r)
}

function dust(c: Brush, t: number, x: number, y: number, w: number, h: number) {
  const rand = randomSource(238)
  for (let i=0;i<55;i++) {
    oval(c,'#ffe49890',x+(rand()*w+t*14)%w,y+h*rand()+12*sin(t+i),rand()+.44,1)
  }
}

function rain(c: Brush, t: number, x: number, y: number, width: number, height: number) {
  const rand = randomSource(781)
  for (let i=0;i<150;i++) {
    const u = (rand()+t*(1.2+rand()))%1
    const left = x+17+((rand()+1-.19*u) % 1)*(width-17)
    line(c,'#ccf0ea52',.6+rand(),`M${left} ${y+u*(height-40)}l-9 ${14+rand()*25}`)
  }
}

// 单张底版只在切镜时重制，纹理与木刻刀痕随布景一起移动。
let plate: {key: string, canvas: HTMLCanvasElement} | undefined
function backdrop(c: Brush, key: string, paint: (b: Brush) => void) {
  if (plate?.key !== key) {
    const b = paper(1280,720)
    paint(b)
    plate = {key,canvas:b.canvas}
  }
  c.drawImage(plate.canvas,0,0)
}

function roof(c: Brush, x: number, y: number, w: number, h: number) {
  c.save()
  c.translate(x,y)
  const ridge = `M0 -18Q27 -8 49 ${-h}H${w-49}Q${w-24} -9 ${w} -18Q${w*.85} 10 ${w*.5} 5Q48 5 0 -18`
  fill(c,wash(c,-h,3,'#52454a','#202c38','#182434'),ridge)
  line(c,'#db8652',2,ridge)
  for (let i=0;i<=w/9;i++) {
    const k = i*9/w
    const edge = 4-18*(2*k-1)**4
    line(c,'#936256',1.4,`M${49+k*(w-98)} ${-h+3}L${k*w} ${edge}`)
    oval(c,ink,k*w,edge,4,3)
    oval(c,'#b77852',k*w-1,edge,2,.8)
  }
  line(c,gold,2,`M36 ${-h-12}l11 12h${w-94}l13 -11`)
  c.restore()
}

function lantern(c: Brush, x: number, y: number, s: number, t: number) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  c.rotate(.052*sin(t*2.4+x))
  glow(c,0,66,165,'#ff722672')
  line(c,'#2f2228',3,'M0 -135V25')
  oval(c,wash(c,17,109,'#a42e25','#ff8134','#ec4c29','#8c2729'),0,65,53,47)
  oval(c,'#ffd46380',-7,60,35,39)
  for (let j=-2;j<=2;j++) {
    line(c,'#872c2bba',1.6,`M${j*7} 21Q${j*38} 67 ${j*7} 109`)
  }
  for (const top of [14,105]) {
    rect(c,'#48252b',-20,top,40,11)
    rect(c,amber,-20,top+2,40,2)
  }
  c.translate(0,116)
  c.rotate(.09*sin(t*3.2))
  line(c,'#eea245',3,'M0 0v16')
  fill(c,'#bf3b26','M-3 11H3L8 47L1 44L-2 51L-7 46Z')
  line(c,amber,1.2,'M-2 19L-4 40M1 17L3 43')
  c.restore()
}

function lattice(c: Brush, x: number, y: number, w: number, h: number, cold = false) {
  const frame = cold ? '#29323b' : '#45282c'
  rect(c,frame,x-10,y-10,w+20,h+20)
  rect(c,cold ? wash(c,y,y+h,'#548399','#efca9d') : wash(c,y,y+h,'#a8482f','#ffb457','#ffda83'),x,y,w,h)
  for (let i=0;i<=8;i++) {
    const left = x+i*w/8
    const top = y+i*h/8
    rect(c,frame,left, y, i%4 ? 4:9, h)
    rect(c,frame,x,top,w,i%4 ? 4:9)
    rect(c,'#d6975e88',left-1,y,1,h)
  }
  for (const a of [.25,.75]) for (const b of [.25,.75]) {
    const u = x+w*a+2
    const v = y+h*b+2
    line(c,frame,6,`M${u-w/8} ${v}l${w/8} ${-h/8}l${w/8} ${h/8}l${-w/8} ${h/8}Z`)
  }
}

function post(c: Brush, x: number, width: number, height: number) {
  const rand = randomSource(197)
  rect(c,'#311f28',x,0,width,height)
  rect(c,wood,x+4,0,width*.58,height)
  rect(c,'#c76c3d',x+4,0,3,height)
  for (let j=0;j<34;j++) {
    rect(c,'#261a232e',x+rand()*width,rand()*(height-100),1+rand()*4,8+rand()*92)
  }
  for (const y of [69,89,height-65,height-50]) {
    rect(c,'#271e27',x-6,y,width+12,11)
    rect(c,'#ae683f',x-6,y,width+12,2)
  }
}

function courtyard(c: Brush) {
  const rand = randomSource(15)
  // 沿河的白墙深院、门房和连续的远田
  c.drawImage(landscape(),160,145,1280,720,0,-80,1280,800)
  rect(c,wash(c,315,660,'#ffda78','#bd6b39','#483438'),0,315,1280,405)
  for (let i=0;i<5;i++) {
    const y = 322+i*i*9
    fill(c,i<3 ? '#ad5d37':'#704132',`M0 ${y+18}Q480 ${y-25} 1280 ${y+17}v${5+3*i}Q532 ${y-13+i} 0 ${y+32}Z`)
    fill(c,'#ffd789',`M${300+i*134} ${y}l${40+i*36} ${18+21*i}h${10+i*4}Z`)
  }
  for (let i=0;i<2000;i++) {
    const x = rand()*1280
    const y = 325+rand()*195
    const h = (y-280)*.07*rand()
    line(c,i%3 ? '#ffdc6fbe':'#854a33',1.3,`M${x} ${y}l${h*.5} ${-h}`)
  }
  for (const [x,y,s] of [[-30,347,.73],[250,340,.62],[72,391,1]]) {
    c.save()
    c.translate(x,y)
    c.scale(s,s)
    rect(c,'#a65742',-15,-140,345,140)
    rect(c,'#ffe3ac',0,-133,300,133)
    fill(c,'#ad6951','M0 -145L300 -139V-59L0 -109M270 -107H310V0H286Z')
    for (const a of [17,68,194,244]) lattice(c,a,-83,32,53)
    rect(c,wood,115,-111,63,111)
    rect(c,'#391f27',125,-98,44,98)
    roof(c,-49,-133,409,69)
    roof(c,79,-98,137,27)
    c.restore()
  }
  rect(c,'#e4a062',0,359,513,66)
  rect(c,'#95513b',0,407,513,22)
  for (let i=0;i<12;i++) rect(c,'#a04d36',i*44,360,4,47)
  roof(c,-82,362,606,21)
  rect(c,'#673035',159,335,125,95)
  rect(c,'#281f26',181,340,83,90)
  roof(c,123,338,203,36)
  for (let i=0;i<3;i++) rect(c,'#ebae68',147-i*6,428+i*6,152+i*12,4)
  fill(c,'#ebb968','M142 445L305 445Q482 448 895 657H268Q537 498 142 445')
  for (let i=0;i<100;i++) {
    const x = rand()*1280
    const y = 485+rand()*90
    oval(c,i%2?'#694436':'#8c5034',x,y,rand()*48,rand()*15)
  }
}

function fan(c: Brush, x: number, y: number, t: number) {
  c.save()
  c.translate(x,y)
  c.rotate(-.85+.34*sin(t*PI/beat))
  const spread = .42+.55*smooth(t/.6)
  for (let i=-6;i<6;i++) {
    c.save()
    c.rotate(i*spread/6)
    const a = spread/6
    fill(c,i%2 ? '#fad892':'#fff0bf',`M0 -13L0 -117L${118*sin(a)+1} ${-117*cos(a)}Z`)
    line(c,'#af7444',1.6,'M0 2V-81')
    line(c,'#8e382a',3,`M0 -105l${105*sin(a)} 1`)
    c.restore()
  }
  oval(c,wood,0,0,5,5)
  c.restore()
}

// 6 · 由百亩稻浪推到晒台，折扇遮脸又摇开
function manor(c: Brush, t: number, p: number) {
  backdrop(c,'manor',courtyard)
  for (const x of [165,280]) lantern(c,x,339,.31,t)
  for (let i=0;i<5;i++) {
    const x = 542+i*145-t*12
    const y = 367+26*(i%2)
    person(c,'村民',x,y,.16+.04*(i%2),t,{lean:.81+.38*sin(t*2+i),arm:[-117,-129]})
    line(c,wood,1.4,`M${x-30} ${y-27}l-11 28`)
  }
  for (let i=0;i<6;i++) {
    const x = 500+53*i-36*t
    const flap = 9*sin(6*t-i)
    fill(c,'#5f3936',`M${x-15} ${99+8*i+flap}q10 ${-flap-2} 15 ${-flap+2}q7 -6 15 ${flap-2}q-10 ${-flap+2} -15 ${-flap+6}Z`)
  }
  rect(c,wash(c,533,720,'#bd7046','#362937','#101c2a'),0,533,1280,187)
  for (let x=-20;x<1350;x+=120) {
    rect(c,wood,x,457,24,89)
    rect(c,'#ce8248',x,455,4,86)
  }
  for (const y of [447,503]) {
    rect(c,'#502830',0,y,1280,17)
    rect(c,amber,0,y,1280,3)
  }
  const x = 951-108*smooth(p/.8)
  const s = 1.51
  oval(c,'#211b2b8f',x+56,562,161,13)
  const pose: Pose = {arm:[-75,-200],farArm:[16,-134],nod:.05*sin(t*2)}
  pose.walk = (951-x)/108
  pose.stride = 108/s
  person(c,'少爷',x,561,s,t,pose)
  fan(c,x-75*s,561-200*s,t)
  post(c,1166-28*p,102,630)
  lantern(c,117, -37,1.44,t)
  glow(c,330,117,303,'#ffdc692b')
  dust(c,t,158,56,980,460)
}

// 赌坊窗外是湿漉漉的横街。门两侧的彩窗和串灯贯穿四镜。
function hall(c: Brush) {
  const rand = randomSource(147)
  rect(c,wash(c,0,720,'#251a26','#882f26','#46232b','#151a25'),0,0,1280,720)
  rect(c,wash(c,68,455,'#253c57','#ad6662','#e59250','#444055'),174,58,563,396)
  for (let i=0;i<7;i++) {
    const x = 108+i*90
    const y = 213+rand()*65
    rect(c,'#784747',x,y,115,380-y)
    rect(c,'#412e36',x+15,y+29,43,351-y)
    roof(c,x-22,y,159,42)
    for (let j=0;j<3;j++) rect(c,amber,x+52+j*9,y+26,5,45)
    lantern(c,x+26,y+3,.32,0)
    for (let j=0;j<45;j++) oval(c,'#ffa1516a',x+34+rand()*55,380+rand()*72,rand()*13,.9)
  }
  for (const x of [-128,776,1069]) lattice(c,x,110,242,259)
  for (const x of [130,700,1029]) post(c,x,54,476)
  rect(c,'#281d28',0,0,1280,83)
  for (const y of [14,58,75,433]) {
    rect(c,wood,0,y,1280,8)
    rect(c,'#e29056',0,y,1280,1.8)
  }
  rect(c,wash(c,450,720,'#914431','#532934','#111b2a'),0,450,1280,270)
  for (let i=-9;i<10;i++) {
    line(c,'#342330',3,`M${580+i*86} 450l${i*91} 270`)
  }
  for (let i=0;i<560;i++) {
    oval(c,i%3 ? '#f29d582b':'#130e223d',rand()*1280,450+rand()*248,rand()*50,.2+rand())
  }
  for (const x of [0,737]) {
    fill(c,'#4f212c',`M${x} 32h540q-302 225 -540 0`)
    line(c,'#b65133',6,`M${x} 32q235 210 469 0`)
    line(c,'#ef9f53',2,`M${x+33} 45q204 167 399 0`)
  }
}

function gamblers(c: Brush, t: number, p: number, doorway = false) {
  backdrop(c,'hall',hall)
  rain(c,t,186,86,511,353)
  for (const [x,s] of [[77,1.3],[259,.61],[631,.62],[935,1.05],[1199,1.48]]) lantern(c,x,25,s,t)
  const positions = doorway ? [32,144,1080,1226] : [28,205,450,634,1042,1214]
  positions.forEach((x,i) => {
    const s = 1.04+(i%3)*.06
    const lean = .13+.1*sin(t*PI/beat+i)-.24*sin(PI*p)
    person(c,i%3===0?'妇人':'村民',x,465+18*(i%2),s,t,{
      right:x<630,lean,nod:.12*cos(t*4+i),arm:i%2 ? [-45,-231]:[-69,-172],mouth:.55*max(0,sin(5*t+i))
    })
  })
  rect(c,'#36162647',0,0,1280,720)
  glow(c,788,200,390+20*sin(t*4),'#ff762e42')
  dust(c,t,180,68,1050,370)
}

function coins(c: Brush, x: number, y: number, count: number) {
  for (let i=0;i<count;i++) {
    const top = y-i*4
    oval(c,'#542729',x,top+3,21,8)
    oval(c,i%2 ? '#b97036':'#e08938',x,top+1,21,7)
    oval(c,'#f9c56f',x,top,20,6.2)
    oval(c,'#b26936',x+1,top,16,5)
    rect(c,'#452734',x-5,top-2,10,4)
    line(c,'#ffe9a9',1,`M${x-19} ${top}q3 -5 16 -5`)
  }
}

function die(c: Brush, x: number, y: number, a: number, face: number, size = 1) {
  c.save()
  c.translate(x,y)
  c.rotate(a)
  c.scale(size,size)
  fill(c,'#be703e','M-21 -15L12 -15L20 -20L19 11L12 20L-19 20Z')
  fill(c,'#f4b967','M-22 -14L-11 -23H19L11 -14Z')
  rect(c,'#ffe8af',-21,-14,33,32)
  line(c,'#fff7d4',2,'M-21 17V-14H11L19 -22')
  oval(c,'#512325',16,-6,1.6,3)
  oval(c,'#512325',16,6,1.6,3)
  oval(c,'#b72a21',-2,-19,4,2)
  if (face%2) oval(c,'#b1241b',-4,2,face===1?6:3.5,face===1?6:3.5)
  if (face>1) for (const i of [-1,1]) {
    oval(c,face===4?'#b1241b':ink,-4+i*8,2+i*8,3.3,3.3)
    if (face>=4) oval(c,face===4?'#b1241b':ink,-4+i*8,2-i*8,3.3,3.3)
  }
  c.restore()
}

function cup(c: Brush, x: number, y: number, tilt: number, s = 1) {
  c.save()
  c.translate(x,y)
  c.rotate(tilt)
  c.scale(s,s)
  fill(c,wash(c,0,103,'#a34828','#612429','#361f29'),'M-28 0H28L48 93Q0 112 -48 93Z')
  fill(c,'#ac472c','M-23 6L-8 7L-15 89L-39 84Z')
  oval(c,'#db8041',0,1,29,8)
  oval(c,'#62222a',0,1,22,5)
  for (const k of [10,17,70,78,94]) {
    const w = 27+k*.22
    line(c,'#eea252',k===78?6:2,`M${-w} ${k}q${w} 15 ${2*w} 0`)
  }
  c.restore()
}

function gameTable(c: Brush, x: number, y: number, s: number) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  for (const a of [-404,370]) {
    rect(c,'#43222a',a,158,45,410)
    rect(c,'#ad5734',a,165,6,377)
  }
  fill(c,wash(c,0,256,'#d7813f','#75312c','#401e29'),'M-374 -9H374L513 183V251H-513V183Z')
  fill(c,wash(c,0,186,'#19383d','#386155','#203843'),'M-357 0H357L484 180H-484Z')
  line(c,'#e5ad65',3,'M-343 8H343L458 172H-458ZM-144 9L-192 172M144 9L192 172M-381 67H381')
  for (const a of [-274,0,274]) {
    c.save()
    c.translate(a,114)
    c.transform(1,0,a/800,.42,0,0)
    line(c,'#d7ac6380',5,'M0 -78L92 0L0 78L-92 0ZM0 -65L75 0L0 65L-75 0Z')
    c.restore()
  }
  rect(c,'#e59749',-513,184,1026,5)
  for (let a=-498;a<470;a+=50) {
    line(c,'#b05d38',4,`M${a} 232v-27h33v21h-20v-10h10`)
  }
  for (const [a,b,n] of [[-311,38,6],[-250,32,3],[-360,109,2],[-321,134,1],[310,111,2],[356,132,1],[267,140,1]]) coins(c,a,b,n)
  c.restore()
}

// 8 · 反复摇盅，福贵赶在骰子落定前推上最后一摞钱
function gambling(c: Brush, t: number, p: number) {
  gamblers(c,t,p)
  const draw = smooth((p-.25)/.39)
  const shake = (1-smooth((p-.19)/.27))*sin(t*PI*3/beat)
  const lift = smooth((p-.66)/.18)
  const x = 472+shake*55-91*lift
  const y = 246+55*draw-121*lift-25*shake
  person(c,'龙二',326,704,1.85,t,{right:true,lean:.24,nod:.17,arm:[(326-x)/1.85,(y-699)/1.85],farArm:[-43,-171]})
  const bet = smooth((p-.24)/.27)
  const reach = bet-.78*smooth((p-.66)/.26)
  person(c,'少爷',945,734,1.99,t,{
    lean:.21+.29*reach,nod:.19+.11*lift,arm:[-59-71*reach,-169],farArm:[-57,-203],mouth:.64*max(0,sin(6*t))
  })
  gameTable(c,653,384,1.14)
  coins(c,835-144*bet,452,10)
  for (let i=0;i<3;i++) {
    const u = smooth((p-.13-i*.04)/.45)
    const a = sin(PI*u)
    const dx = 461+i*49+41*u
    oval(c,'#0a1723a0',dx,443+i%2*27,25,9)
    die(c,dx,428+i%2*27-116*a,a*7+i*.4,[1,4,3][i])
  }
  cup(c,x,y,.2*shake-.49*lift,1.27)
  lantern(c,1248,-70,2.2,t)
}

// 9 · 凤霞的小手与家珍的后手共用同一个落点
function plead(c: Brush, t: number, p: number) {
  gamblers(c,t,p,true)
  const x = 270+318*smooth(p/.79)
  const s = 1.43
  const walk = (x-270)/106
  const pull = smooth((p-.59)/.27)
  const handY = -148+4*cos(PI*2*walk)
  const childX = x-88*s
  const approach: Pose = {walk,stride:106/s}
  oval(c,'#2a1926a6',x-86,565,217,14)
  person(c,'小凤霞',childX,565,s,t,{
    right:true,walk:walk*1.5,stride:106/(1.5*s*.5),lean:.16,nod:-.24,arm:[-68,2*handY],farArm:[-63,-173]
  })
  person(c,'家珍',x,565,s,t,{
    ...approach,right:true,pregnant:true,lean:.07+.18*pull,farArm:[54,handY],
    arm:[-46-76*pull,-171-18*pull],nod:-.08+.17*pull,mouth:pull*max(0,sin(t*11))
  })
  rect(c,wood,775,434,197,20)
  for (const a of [785,939]) rect(c,'#38222b',a,453,19,101)
  person(c,'少爷',881,561,1.65,t,{sit:true,lean:.19-.21*pull,nod:.24-.32*pull,arm:[-72,-162],farArm:[-84,-117]})
  gameTable(c,1326,353,.78)
  cup(c,1079,326,.12,.65)
  die(c,1019,421,.17,4,.69)
  post(c, -11-47*p,83,696)
  lantern(c,1216,-128,2.28,t)
}

// 10 · 扬手、挥下、缩回。家珍偏头让开，俯身护住后退的凤霞。
function outburst(c: Brush, t: number, p: number) {
  gamblers(c,t,p)
  const raise = smooth(p/.25)
  const strike = smooth((p-.26)/.105)
  const withdraw = smooth((p-.37)/.25)
  const flinch = smooth((p-.33)/.15)
  const shield = smooth((p-.51)/.26)
  const threaten = smooth((p-.65)/.18)
  const s = 1.88
  const motherX = 485-101*flinch
  const childX = 329-98*flinch
  person(c,'小凤霞',childX,583,1.78,t,{
    right:true,walk:-flinch,stride:98/(1.78*.5),lean:-.21*flinch,
    nod:.29*flinch-.18,arm:[-36,-193-62*flinch],farArm:[-74,-180-65*flinch],eyesClosed:flinch>.15,mouth:flinch*.81
  })
  person(c,'家珍',motherX,676,s,t,{
    right:true,pregnant:true,walk:-flinch,stride:101/s,
    lean:.18-.48*flinch+.14*shield,nod:.04-.31*flinch+.58*shield,eyesClosed:flinch>.12,
    arm:[-89+56*flinch+108*shield,-178-88*flinch+113*shield],farArm:[-53,-158]
  })
  const handX = -65+92*raise-164*strike+94*withdraw-56*threaten
  const handY = -197-124*raise+64*strike+90*withdraw+5*threaten
  person(c,'少爷',780,674,1.89,t,{
    lean:.14-.28*raise+.58*strike-.34*withdraw+.24*threaten,nod:.03+.24*threaten,
    arm:[handX,handY],farArm:[-43,-174],mouth:.3+.65*max(0,sin(t*10))
  })
  gameTable(c,1491,454,1.26)
  cup(c,1041,436,-.15,.94)
  // 震动的桌边，一枚铜钱滚落
  const slip = smooth((p-.34)/.47)
  c.save()
  c.translate(993-97*slip,544-27*sin(PI*slip)+168*slip**3)
  c.rotate(slip*11)
  coins(c,0,0,1)
  c.restore()
  lantern(c,49,-130,2.02,t)
}

// 纸上的田界、宅院、押印，随地契一起从福贵面前被抽走
function deed(c: Brush, x: number, y: number, scale: number, tilt: number) {
  c.save()
  c.translate(x,y)
  c.rotate(tilt)
  c.scale(scale,scale)
  rect(c,'#21162588',-100,-48,231,127)
  rect(c,'#ca9057',-112,-61,226,130)
  rect(c,'#fae1a4',-113,-64,226,130)
  line(c,'#994234',1.6,'M-105 -55H106V57H-105ZM-99 -50H100V52H-99Z')
  fill(c,'#654139','M-92 -12L-70 -35H-12L9 -12L-50 -15L-70 -30L-82 -11ZM-76 -13H-71V7H-76ZM-50 -15V7H-46V-15ZM-6 -15V7H-1V-15Z')
  line(c,'#9b5b38',1.8,'M-92 6H18L-4 37H-82ZM-86 19H9M-55 6L-60 37M-31 6L-35 37M-65 7V-5H-58V7M-39 -5H-11')
  const rand = randomSource(53)
  for(let i=0;i<6;i++) for(let j=0;j<9;j++) {
    const u = 29+i*12
    const v = -41+j*9
    line(c,'#744139',1.6,`M${u} ${v}l${rand()*5+2} 1m-3 -3l-1 6m-3 0l${rand()*8} -2`)
  }
  rect(c,'#b82d20cb',63,10,30,30)
  line(c,'#ffe0a6',1.4,'M66 13H90V37H66ZM71 14V30H75V20M80 14V36M85 20V33H90M66 24H75')
  oval(c,'#a72a21b5',38,32,9,13,.39)
  for(let j=0;j<4;j++) oval(c,'#f4c37b86',36+j,34-j,4,1,-.7)
  c.restore()
}

// 11 · 盅口露出暗藏的骰子，另一手同时收走田契
function swindle(c: Brush, t: number, p: number) {
  gamblers(c,t,p)
  rect(c,'#17172a63',0,0,1280,720)
  const swap = smooth((p-.09)/.2)
  const lift = smooth((p-.29)/.18)
  const collect = smooth((p-.53)/.38)
  const slump = smooth((p-.39)/.53)
  const x = 585+22*lift
  const y = 299-131*lift
  const paperX = 717-262*collect
  person(c,'龙二',343,750,2.35,t,{
    right:true,lean:.46-.24*collect,nod:.07+.23*swap-.2*collect,
    arm:[(343-x)/2.35,(y-750)/2.35],farArm:[(343-paperX+128)/2.35,-165]
  })
  person(c,'少爷',1025,778,2.47,t,{
    lean:.12+.46*slump,nod:.03+.55*slump,arm:[-69-12*slump,-176-53*slump],
    farArm:[-88,-162],mouth:.54*(1-slump),eyesClosed:slump>.83
  })
  gameTable(c,645,373,1.45)
  die(c,598-102*swap,417-107*swap,swap*2,5,.94)
  for(let i=0;i<3;i++) die(c,558+i*51,418+10*(i%2),.11*(i-1),1,1.17)
  cup(c,x,y,.22*swap-.79*lift,1.52)
  for(let i=0;i<4;i++) coins(c,289+44*i,515-9*i,5+i)
  deed(c,paperX,487,1.44,.08-.23*collect)
  // 手指压在摊开的地契上沿
  const fingerX = paperX-119
  const fingerY = 402+27*collect
  const forearm = `M${493-98*collect} 312L${fingerX-15} ${fingerY-37}`
  line(c,'#22202c',66,forearm)
  line(c,'#49404a',51,forearm)
  line(c,'#bd7d51',3,`M${fingerX-43} ${fingerY-29}l49 -25`)
  line(c,'#ad5433',32,`M${fingerX-11} ${fingerY-30}l16 32`)
  for (let i=0;i<3;i++) {
    line(c,'#e08d4f',8,`M${fingerX+i*9-6} ${fingerY}l${i*4} ${19-i*3}`)
  }
  rect(c,wash(c,0,692,'#1b193433','#49212c00','#23192633'),0,0,1280,720)
}

function tea(c: Brush, x: number, y: number, s: number, tilt = 0) {
  c.save()
  c.translate(x,y)
  c.rotate(tilt)
  c.scale(s,s)
  fill(c,wash(c,-18,16,'#fff1bd','#dfbc88','#69606a'),'M-34 -18H34Q25 9 11 13V19H-11V13Q-25 9 -34 -18')
  oval(c,'#fff3cf',0,-18,34,7)
  oval(c,'#663126',0,-17,29,5)
  line(c,'#365063',2.5,'M-30 -10Q0 0 30 -10M-19 5Q0 14 19 5')
  for(let i=-2;i<=2;i++) oval(c,'#35546a',i*7,1-i*i,2,4,-.56)
  c.restore()
}

function familyHall(c: Brush) {
  rect(c,wash(c,0,720,'#3e2630','#a74d30','#603032','#202335'),0,0,1280,720)
  for (const x of [73,506,939]) lattice(c,x,50,259,324)
  for (const x of [12,385,810,1220]) post(c,x,51,550)
  rect(c,wash(c,469,720,'#bd7450','#492c34','#17202d'),0,469,1280,251)
  for (let j=0;j<9;j++) {
    line(c,'#3826349c',3,`M${j*170} 469l${j*95-370} 251`)
  }
  fill(c,'#ffdc852f','M68 88L321 88L1160 720H482Z')
  for (const x of [185,910]) {
    rect(c,'#43222b',x,323,149,22)
    for (const k of [x+9,x+112]) {
      rect(c,wood,k,345,18,166)
      rect(c,'#b65c36',k,345,4,166)
    }
    rect(c,'#49212b',x,460,145,12)
    fill(c,'#342435',`M${x+40} 322q-29 -42 17 -68l-10 -34h48l-8 34q40 23 13 68Z`)
    line(c,'#ba784a',3,`M${x+47} 219h49M${x+37} 288q32 10 70 0`)
    for (let i=0;i<4;i++) {
      const dx = -84+54*i
      line(c,wood,3,`M${x+67} 237q${dx*.22} -114 ${dx} -132`)
      for(let j=0;j<8;j++) oval(c,j%2 ? '#ffb86a':'#d05432',x+67+dx+13*cos(j*4),108+13*sin(j*4),9,6,j)
    }
  }
}

function collapse(c: Brush, t: number, p: number) {
  const stagger = smooth((p-.02)/.34)
  const fall = smooth((p-.29)/.52)
  const drop = smooth((p-.22)/.53)
  const catchUp = smooth(p/.59)
  const x = 1060-81*catchUp
  oval(c,'#2c19299e',654,552,398,16)
  person(c,'少爷',401,554,1.39,t,{
    right:true,lean:.24+.46*fall,nod:.11+.35*fall,arm:[-89,-178+28*fall],farArm:[-61,-159],mouth:stagger*.62
  })
  person(c,'母亲',x,548,1.34,t,{
    walk:catchUp,stride:81/1.34,lean:.2+.32*catchUp,nod:.3*fall,
    arm:[-102,-198+54*fall],farArm:[-87,-165+34*fall],mouth:catchUp*.6
  })
  // 父亲先捂胸，再以脚跟为支点倒进母亲怀里
  c.save()
  c.translate(649,551)
  c.rotate(.83*fall)
  person(c,'父亲',0,0,1.57,t,{
    lean:.15-.36*stagger,nod:-.38*stagger+.98*fall,eyesClosed:stagger>.58,
    arm:[-65+54*stagger,-182-39*stagger],farArm:[-54+56*fall,-160+33*fall],mouth:.68*stagger*(1-fall)
  })
  c.restore()
  const cupY = 299+219*drop**2
  tea(c,566-79*drop,cupY,1.04,drop*4.2)
  for(let i=0;i<16;i++) {
    const u = smooth((p-.64)/.32)
    oval(c,'#ffcd7d',492+sin(i*4)*u*127,535-sin(PI*u)*(18+i*3),u*2,u*4,i)
  }
  dust(c,t,113,118,758,323)
  rect(c,`rgba(23,31,50,${fall*.29})`,0,0,1280,720)
}

// 贫家屋顶用稻秆一绺一绺束成，背风面露出断竹椽
function cottage(c: Brush) {
  const rand = randomSource(879)
  rect(c,wash(c,0,720,'#32445a','#ad8980','#efa65d','#5a4850','#1b2734'),0,0,1280,720)
  for (let i=0;i<3;i++) {
    let ridge = 'M0 403'
    for(let x=0;x<=1300;x+=13) {
      ridge += `L${x} ${208+i*58+43*sin(x*.009+2*i)+rand()*14}`
    }
    fill(c,['#886365','#69525a','#3c414d'][i],ridge+'L1300 430H0Z')
  }
  for (let i=0;i<680;i++) {
    oval(c,i%3 ? '#b69b762e':'#2b263743',rand()*1280,415+rand()*305,3+rand()*53,rand()*2)
  }
  fill(c,'#a96846','M10 244H474V476L22 519Z')
  fill(c,'#6f4942','M12 222H504L493 277L51 337Z')
  for(let i=0;i<680;i++) {
    const x = 26+rand()*441
    const y = 254+rand()*212
    line(c,i%2?'#e6a76365':'#4b35465e',1.3,`M${x} ${y}l${rand()*16} -4`)
  }
  rect(c,'#422d32',260,265,149,229)
  rect(c,'#181e2c',273,279,125,218)
  fill(c,'#603630','M400 272L481 253V515L400 493Z')
  line(c,'#251e2c',12,'M406 317L476 301M408 449L476 469M410 447L467 304')
  rect(c,'#372b37',73,322,127,91)
  for(let i=0;i<6;i++) rect(c,'#9c6345',87+i*19,322,5,91)
  line(c,'#2e2430',12,'M26 261V521M238 255V499M481 247V509')
  fill(c,'#503b39','M-26 109L359 85L565 266L-40 306Z')
  for(let i=0;i<890;i++) {
    const u = rand()
    const x = -56+390*u
    const y = 106-21*u
    const dx = 198*u+31*rand()
    line(c,['#7a4b36','#ae7141','#ce9150','#e6aa5a','#523838'][i%5],rand()*3+.6,
      `M${x} ${y}q${dx*.77} 99 ${dx} ${154+rand()*38-16*u}`)
  }
  for (let i=0;i<2;i++) line(c,'#77503e',7,`M-15 ${149+i*62}l${416+81*i} -19`)
  for (let x=0;x<253;x+=29) line(c,'#392c32',9,`M${x} 557l${rand()*25-13} -129`)
  line(c,'#6f4938',11,'M0 456L252 477M0 510L263 535')
  for (let i=0;i<56;i++) {
    const x = 456+rand()*802
    const y = 512+rand()*118
    oval(c,'#483440',x,y,rand()*17,rand()*4)
  }
}

function bundle(c: Brush, x: number, y: number, s: number) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  fill(c,'#743b3b','M-34 6Q-62 -20 -26 -36L-10 -51L-18 -72L3 -57L21 -66L8 -43Q47 -39 51 -8Q49 13 17 21Z')
  fill(c,'#bf6550','M-32 -2Q-49 -33 -15 -37L-8 -52L2 -45L-10 -20L11 -38L39 -29L17 -26L4 12Z')
  line(c,'#efaa69',2,'M-37 -7Q-45 -32 -24 -36L-8 -48M-10 -51L13 -44')
  for (let j=0;j<6;j++) oval(c,'#ffd1838c',-23+10*j,-7-9*(j%2),3,2,j)
  c.restore()
}

function moveHouse(c: Brush, t: number, p: number) {
  const stride = 378*smooth(p)
  const x = 738-stride
  const walk = stride/126
  const stepUp = 45*smooth((p-.65)/.32)
  oval(c,'#191c2999',x+200,536,381,19)
  person(c,'母亲',x+423,502,1.05,t,{walk:stride/126,stride:126/1.05,nod:.24,lean:.36,arm:[-81,-154]})
  line(c,'#40252b',6,`M${x+338} 337l-31 163`)
  person(c,'家珍',x+259,530,1.18,t,{walk:stride/126,stride:126/1.18,pregnant:true,nod:.19,lean:.15,arm:[-67,-141],farArm:[-40,-177]})
  person(c,'小凤霞',x+139,533,1.19,t,{walk:stride/63,stride:63/(1.19*.5),lean:.12,nod:.26,arm:[68,-281]})
  c.save()
  c.translate(0,-stepUp)
  bundle(c,x+61,269+6*sin(2*PI*walk),1.62)
  person(c,'福贵',x,544,1.25,t,{walk,stride:126/1.25,lean:.36,nod:.27,arm:[-56,-201],farArm:[-57,-134]})
  line(c,'#ce8d52',5,`M${x+48} 204L${x-69} 292L${x+56} 292`)
  c.restore()
  reeds(c,t,-1)
  rain(c,t,0,0,1280,598)
}

// 12 · 雕花立柱作遮挡转场，跨过门槛即是风雨茅屋
function eviction(c: Brush, t: number, p: number) {
  const edge = 1460-1640*smooth((p-.39)/.23)
  if (edge>0) {
    backdrop(c,'family',familyHall)
    collapse(c,t,min(1,p/.48))
  }
  if (edge<1280) {
    c.save()
    c.beginPath()
    c.rect(edge,0,1500,720)
    c.clip()
    // 转场的两张静景需要同时保留
    if (edge>0) cottage(c)
    else backdrop(c,'hut',cottage)
    moveHouse(c,t,max(0,(p-.42)/.58))
    c.restore()
  }
  if (edge>-120 && edge<1400) post(c,edge-71,142,804)
}

// 13 · 长衫搭到田边的木桩上。近手、远手与锄柄用相同的旋转中心。
function field(c: Brush) {
  c.drawImage(landscape(),160,140,1280,720,0,-56,1280,776)
  const rand = randomSource(47)
  fill(c,wash(c,390,685,'#b95c35','#774032','#231e2d'),'M0 396Q700 435 1280 366V720H0Z')
  for (let j=0;j<15;j++) {
    const x = j*113-85
    const dx = (j-6)*132
    fill(c,'#442b32',`M${x} 406q${dx*.66} 97 ${dx} 314h-130Z`)
    line(c,'#faae57',2,`M${x} 406q${dx*.66} 97 ${dx} 314`)
    for (let i=0;i<98;i++) {
      const u = rand()
      const left = x+u*dx+u*101*rand()
      const y = 408+312*u
      oval(c,i%3 ? '#432a31':'#ed9050',left,y,1+rand()*18*u,.46+rand()*4*u,-.22)
    }
  }
  for (const x of [92,229,376]) {
    line(c,'#412d32',16,`M${x} 487l4 -157`)
    line(c,'#ffa85a',2,`M${x-7} 482l4 -154`)
  }
  line(c,'#69372c',12,'M0 357L426 371M0 389L420 409')
}

function robe(c: Brush, x: number, y: number, fold: number) {
  c.save()
  c.translate(x,y)
  c.rotate(.38*(1-fold))
  c.scale(1,.91-.2*fold)
  fill(c,wash(c,-13,283,'#f2d7a2','#9ca6a4','#526175'),
    'M-17 -25L18 -24L28 -9L59 4L87 112L48 129L36 73L54 257L-67 269L-39 70L-54 133L-96 117L-67 4L-29 -6Z')
  fill(c,'#485569','M17 -15L26 -8L18 66L36 52L49 107L42 134L55 257L-21 264L2 243L-21 203L7 214L18 174L-9 142L15 154Z')
  line(c,'#ffdfa2',3,'M-92 110L-66 4L-29 -6L-16 -25L18 -24M-15 -16L1 -4L-19 51L-34 254')
  line(c,'#647681',4,'M-20 -20L-2 -4L21 -19M-17 40L-2 42M-25 72L-11 73M-27 102L-13 102')
  c.restore()
}

function farming(c: Brush, t: number, p: number) {
  backdrop(c,'field',field)
  const drop = smooth(p/.29)
  const turn = smooth((p-.25)/.15)
  const lift = smooth((p-.39)/.22)
  const chop = smooth((p-.61)/.16)
  const drag = smooth((p-.77)/.23)
  const x = 793
  const y = 548
  const s = 1.47
  // 远处龙二拿着契纸转身，近处福贵卸衣下地
  const away = 185*smooth(p)
  person(c,'龙二',330-away,445,.86,t,{walk:away/92.5,stride:92.5/.86,nod:.24,arm:[-64,-170]})
  deed(c,276-away,306,.53,-.13)
  const reach = 77+31*lift+18*chop-15*drag
  const hand = -164-101*lift+114*chop-20*drag
  const angle = .82+.1*turn-.92*lift+.66*chop+.25*drag
  const gripX = x-s*reach
  const gripY = y+s*hand
  const hook = 195
  const bladeX = gripX-s*hook*cos(angle)
  const bladeY = gripY+s*hook*sin(angle)
  oval(c,'#261d2bab',x-76,y,208,16)
  // 木架在身后，衫领从福贵掌中滑到桩头
  line(c,wood,16,'M933 514L914 280M891 350H1208M1163 510V273')
  line(c,amber,3,'M925 511L907 280M904 345H1205M1156 503V273')
  const robeX = 875+40*drop
  const robeY = 223+84*drop
  robe(c,robeX,robeY,drop)
  const fore: Point = [-reach,hand]
  const rear: Point = [-reach+63*cos(angle),hand-63*sin(angle)]
  const release: Point = [(robeX-x)/s,(robeY-y)/s]
  const arm: Point = [release[0]*(1-turn)+rear[0]*turn,release[1]*(1-turn)+rear[1]*turn]
  person(c,'福贵',x,y,s,t,{lean:.06+.28*turn+.09*lift+.59*chop+.13*drag,nod:.21,farArm:fore,arm})
  c.save()
  c.translate(gripX,gripY)
  c.scale(s,s)
  c.rotate(-angle)
  line(c,'#502d2d',10,`M${-hook} 0H93`)
  line(c,'#f0ab54',3,`M${-hook} -3H92`)
  c.translate(-hook,0)
  fill(c,'#25323c','M-6 -9H8L15 51L-29 53L-11 14Z')
  line(c,'#ffca74',2,'M-7 -9L-11 14L-29 53H12')
  c.restore()
  for (const [dx,dy] of turn===1 ? [fore,rear]:[fore]) {
    line(c,'#cb7442',14,`M${x+s*dx-5} ${y+s*dy-3}l9 7`)
  }
  const scatter = smooth((p-.705)/.295)
  const rand = randomSource(61)
  for(let i=0;i<32;i++) {
    const dx = (rand()-.65)*198*scatter
    const dy = sin(PI*scatter)*rand()*97
    oval(c,i%3 ? '#4b2a2c':'#c36b3c',bladeX+dx,min(557,bladeY+48)-dy,scatter*rand()*9,scatter*4,i+scatter*6)
  }
  reeds(c,t,-1)
  glow(c,348,138,318,'#ffd77b36')
  dust(c,t,125,165,1030,367)
}

function bedroom(c: Brush, cold: boolean) {
  const rand = randomSource(725)
  rect(c,cold ? wash(c,0,720,'#152735','#54606a','#414451','#0d1d2e')
    : wash(c,0,720,'#482736','#a85838','#b26941','#2b2331'),0,0,1280,720)
  for(let i=0;i<1720;i++) {
    const x = rand()*1280
    const y = rand()*465
    line(c,i%3 ? '#edab651f':'#19182b31',.8+rand()*2,`M${x} ${y}l${rand()*18} -4`)
  }
  for(const x of [39,452,1166]) {
    rect(c,'#2b2530',x,0,37,476)
    rect(c,cold?'#55434a':'#793831',x+4,0,11,476)
  }
  rect(c,'#2c222a',0,18,1280,34)
  line(c,'#ab6946',4,'M0 48H1280M481 287L666 48M973 48L1169 272')
  for (let i=0;i<280;i++) {
    const x = rand()*1280
    line(c,cold?'#51434a':'#9c5941',1+rand()*3,`M${x} 1l${rand()*44-16} ${31+rand()*66}`)
  }
  rect(c,'#35202a',116,97,289,244)
  rect(c,cold ? wash(c,104,326,'#4b778b','#90aaab','#ffd89f') : wash(c,104,326,'#ff964e','#ffcd71','#fff0ad'),129,110,262,219)
  fill(c,cold?'#5b6872':'#cd7853','M130 260L204 214L269 267L330 236L391 257V329H130Z')
  fill(c,cold?'#334557':'#99604a','M130 297L201 259L293 286L357 257L391 275V329H130Z')
  for(let i=0;i<6;i++) rect(c,'#493038',160+i*39,106,8,226)
  for(const y of [163,278,322]) rect(c,'#3c2931',114,y,295,10)
  line(c,'#191e2c',6,'M112 352H408M119 97H406')
  fill(c,cold?'#a6d6dc17':'#ffdf8228','M128 108L391 108L1038 665H581L128 324Z')
  for (let i=0;i<4;i++) {
    const x = 1001+i*40
    line(c,'#382332',2,`M${x} 45v125`)
    for(let j=0;j<12;j++) {
      const a = rand()*1.4-.7
      oval(c,i%2 ? '#8d422c':'#c07639',x+12*sin(j*7),131+rand()*57,5,17,a)
    }
  }
  rect(c,'#31232e',821,280,343,20)
  for (const [x,s] of [[867,1],[966,.72],[1065,1.2]]) {
    c.save()
    c.translate(x,274)
    c.scale(s,s)
    fill(c,'#392b33','M-28 6Q-63 -68 -21 -79L-23 -94H20L18 -80Q57 -62 27 6Z')
    fill(c,'#7c4939','M-26 -4Q-48 -64 -15 -76L-24 -45L-19 -6Z')
    line(c,'#cb7944',3,'M-24 -91H20M-34 -53Q-16 -48 -7 -51')
    c.restore()
  }
  rect(c,'#281d29',0,466,1280,254)
  rect(c,'#693b34',0,503,1210,130)
  for(let i=0;i<8;i++) rect(c,'#3a222c',0,508+i*17,1210,3)
  rect(c,'#d0814c',0,501,1210,5)
  for(let i=0;i<820;i++) {
    const x = rand()*1211
    const y = 465+rand()*43
    line(c,i%2?'#d5975b':'#774232',1.55,`M${x} ${y}l${rand()*65-32} ${rand()*24-6}`)
  }
}

function lamp(c: Brush, x: number, y: number, t: number, s: number) {
  c.save()
  c.translate(x,y)
  c.scale(s,s)
  const wind = sin(t*6)+.4*sin(t*15)
  glow(c,2,-94,241+13*wind,'#ff822c86')
  fill(c,'#37232a','M-36 4Q-33 -14 -9 -16L-10 -40Q-31 -43 -36 -66H36Q31 -43 10 -41V-16Q31 -10 36 4Z')
  line(c,'#bf7541',3,'M-35 2Q-29 -11 -8 -13V-41M-32 -61Q-26 -47 -16 -48')
  oval(c,'#ee9b4c',0,-67,37,9)
  oval(c,'#733326',1,-66,31,7)
  line(c,black,5,'M0 -64L-2 -78')
  fill(c,'#ffac34',`M-8 -75Q-18 -88 ${7*wind} -130Q9 -103 12 -96Q20 -67 -8 -75`)
  fill(c,'#fff7b4',`M-4 -74Q-11 -86 ${5*wind} -112Q16 -76 -4 -74`)
  c.restore()
}

// 襁褓的头朝向家珍，额发、耳廓和探出的拳头独立刻画
function infant(c: Brush, t: number) {
  const wriggle = sin(t*5)
  fill(c,wash(c,-70,66,'#fff2bf','#e8ae6f','#a55743'),
    'M-131 4Q-135 -62 -48 -65L83 -58Q152 -54 153 9Q151 76 58 64L-74 56Q-120 51 -131 4')
  fill(c,'#983c31','M-120 -15Q-68 -68 16 -36L-19 15L-126 11Z')
  c.save()
  c.translate(-69,-18)
  c.rotate(-.08+.05*wriggle)
  oval(c,'#e08c54',0,0,46,43)
  fill(c,'#ffbf79','M-26 -21Q4 -60 34 -27Q40 -16 50 -11L42 -6Q47 28 11 31Q-22 23 -26 -21')
  fill(c,'#30252d','M-44 14Q-64 -25 -22 -44Q22 -56 37 -29Q11 -39 -3 -23L2 -30L-17 -22L-29 13Z')
  oval(c,'#f4a262',-26,7,10,14)
  line(c,'#8c412f',2,'M-29 9q-3 -14 6 -4M13 -11q8 5 16 -1M28 12q4 3 8 0')
  oval(c,'#da643c8a',13,5,12,6)
  line(c,'#ffd993',2,'M33 -27L48 -11L42 -6')
  c.restore()
  fill(c,'#ffdfa1','M-127 -4Q-62 45 80 -56L124 -45L-20 58Q-124 55 -127 -4')
  fill(c,'#c1784b','M-76 42L111 -38L61 -5L114 -22L66 1L126 -7L18 58Z')
  fill(c,'#a4382b','M27 -61L53 -60L75 63L49 64Z')
  line(c,'#f39458',3,'M35 -57L56 59M48 -55L69 60')
  line(c,'#ffc07d',17,`M-12 1l${9+wriggle*4} ${-26+7*wriggle}`)
  oval(c,'#ffbd7b',-3+4*wriggle,-25+7*wriggle,12,12)
  line(c,'#bf643d',1.6,`M${-8+4*wriggle} ${-32+7*wriggle}l1 6m5 -6l1 5`)
}

function quilt(c: Brush, d: string, cold: boolean) {
  const top = cold ? '#567286':'#a85038'
  fill(c,wash(c,382,664,top,cold ? '#334557':'#7c3431','#241f30'),d)
  c.save()
  c.clip(new Path2D(d))
  for(let j=0;j<12;j++) {
    for (let i=-1;i<23;i++) {
      const x = i*55+j%2*26
      const y = 357+j*26+7*sin(x*.02)
      line(c,'#efbf805e',1.3,`M${x-24} ${y}l24 -22l24 22l-24 21Z`)
      for (let k=0;k<4;k++) {
        oval(c,'#ffd49880',x+5*cos(k*PI/2),y+5*sin(k*PI/2),4,2,k*PI/2)
      }
    }
  }
  c.restore()
  line(c,cold?'#a6a293':'#ffbe71',4,d)
}

// 14 · 从灯芯沿着初生孩子的襁褓，推向夫妻的目光
function birth(c: Brush, t: number, p: number) {
  backdrop(c,'birth',b=>bedroom(b,false))
  const nod = smooth((p-.25)/.58)
  const rock = sin(t*PI/beat)
  person(c,'福贵',909,738,2.26,t,{
    lean:.37+.23*nod,nod:.29+.16*nod,arm:[-116,-159],farArm:[-46,-148]
  })
  person(c,'家珍',425,667,2.35,t,{
    sit:true,right:true,lean:.1+.12*nod,nod:.47+.08*rock,
    arm:[-110,-99],farArm:[-41,-137],mouth:.11*(1+rock)
  })
  quilt(c,'M-41 476Q151 433 334 468Q451 467 566 511Q797 454 944 542L1040 730H-41Z',false)
  c.save()
  c.translate(601+7*rock,371+8*cos(t*PI/beat)-17*nod)
  c.rotate(.22+.047*rock)
  c.scale(1.14,1.14)
  infant(c,t)
  c.restore()
  // 托在襁褓下的手与宽袖
  line(c,'#29354a',74,'M413 357Q424 459 578 450')
  line(c,'#546779',55,'M410 362Q423 448 572 440')
  line(c,'#9b9c92',7,'M557 411L558 468')
  line(c,'#e29156',29,`M588 439q38 3 67 ${-17+rock*6}`)
  line(c,'#ffc17a',4,`M585 430q41 7 69 ${-17+rock*6}`)
  rect(c,'#311d29',948,500,332,220)
  rect(c,'#bd7044',948,498,332,8)
  lamp(c,1088,495,t,1.47)
  tea(c,1003,479,.91)
  glow(c,532,324,278+18*rock,'#ffb3533e')
  dust(c,t,92,100,745,353)
}

function steam(c: Brush, t: number, x: number, y: number) {
  for (let j=0;j<5;j++) {
    const u = (t*.63+j*.2)%1
    const left = x+sin(j*4+u*4)*14
    c.save()
    c.globalAlpha = .29*sin(PI*u)
    line(c,'#fff2bf',2+4*u,`M${left} ${y-77*u}q-21 -23 3 -39t2 -29`)
    c.restore()
  }
}

// 15 · 同一扇窗变成青灰雨色。母亲咳醒，福贵俯身递药
function sickbed(c: Brush, t: number, p: number) {
  backdrop(c,'sick',b=>bedroom(b,true))
  rain(c,t,133,111,252,212)
  const cough = Math.pow(max(0,sin(t*PI*2/beat)),3)*(1-smooth((p-.35)/.3))
  const offer = smooth((p-.16)/.64)
  const breath = sin(t*3)*3-9*cough
  // 后脑枕在布枕上，身体朝右平躺，脚端藏在被子内
  fill(c,'#a47456','M893 439L938 350Q982 324 1168 397L1141 507H898Z')
  fill(c,'#e1b57c','M894 442Q933 281 1168 396L1137 449Z')
  line(c,'#83544a',4,'M954 352Q1100 328 1151 428M1136 403L1114 441')
  c.save()
  c.translate(968,359+breath)
  c.rotate(1.31-.065*cough)
  person(c,'母亲',0,1.6*262,1.6,t,{
    nod:.11,eyesClosed:offer<.71,arm:[-44,-249],farArm:[-12,-149],mouth:.21+.7*cough
  })
  c.restore()
  quilt(c,`M22 484Q199 369 357 414Q444 395 541 409Q745 ${326+breath} 867 ${383+breath}L949 505Q999 600 918 722H-16Z`,true)
  fill(c,'#b7a480',`M784 ${366+breath}Q829 ${363+breath} 867 ${383+breath}L930 490L878 474Z`)
  line(c,'#6e624f',2,'M803 371L883 469M826 374L870 412')
  const bowlX = 581+102*offer
  const bowlY = 342-37*offer
  person(c,'福贵',464,621,1.83,t,{
    right:true,lean:.3+.38*offer,nod:.23+.1*offer,
    arm:[(464-bowlX)/1.83,(bowlY-599)/1.83],farArm:[-96,-172],mouth:.19*offer
  })
  tea(c,bowlX,bowlY,1.32)
  steam(c,t,bowlX,bowlY-25)
  rect(c,'#1a283995',0,510,1280,210)
  rect(c,'#39232c',0,483,295,237)
  rect(c,'#a86241',0,483,295,6)
  lamp(c,102,477,t,1.17)
  // 药罐的陶把、壶嘴和盖钮
  fill(c,'#281f29','M163 467Q141 403 192 384H248L266 416L303 387L308 400L275 451Q273 491 163 467')
  line(c,'#482932',12,'M170 405Q109 383 154 449L172 451')
  line(c,'#c27242',3,'M165 455Q149 411 191 390M262 425L305 390')
  oval(c,'#794437',218,386,42,7)
  oval(c,'#522b2e',218,373,11,10)
  rect(c,'#0f2b4730',0,0,1280,720)
  glow(c,128,376,222+8*cos(t*7),'#f877284b')
}

const scenes: Record<number, (c: Brush,t: number,p: number) => void> = {
  6:manor, 8:gambling, 9:plead, 10:outburst, 11:swindle,
  12:eviction, 13:farming, 14:birth, 15:sickbed
}

export function estate(c: Brush, shot: number, t: number, p: number) {
  const scene = scenes[shot]
  if (!scene) return
  c.save()
  c.lineCap = c.lineJoin = 'round'
  const u = smooth(p)
  const zoom = shot===12 ? 1 : shot===13 ? 1.08-.07*u : 1+.087*u
  const pivot = shot===6 ? 869 : shot===15 ? 820 : shot===9 ? 454 : 640
  c.translate(pivot,354)
  c.scale(zoom,zoom)
  c.translate(-pivot,-354)
  scene(c,t,p)
  c.restore()
}
