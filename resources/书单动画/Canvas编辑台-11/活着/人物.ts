import {type Brush, fill, line, oval, wash} from './水田'
import {portrait} from './老人'
import {step} from './老牛'

type Point = [number,number]
export type Pose = {
  right?: boolean
  // 两步为一个周期，前进递增，后退递减。right 只负责镜像。
  walk?: number
  stride?: number
  lean?: number
  nod?: number
  sit?: boolean
  eyesClosed?: boolean
  arm?: Point
  farArm?: Point
  mouth?: number
  pregnant?: boolean
}

// 主色、衣褶、受光面。孩童使用独立的头身比。
const fabric = {
  少爷:['#b3b4a9','#647681','#f7ddae'],
  福贵:['#816153','#4b3940','#b08156'],
  中年:['#645451','#373441','#9e714e'],
  晚年:['#48505a','#293241','#827063'],
  白发:['#334b5a','#192e3e','#687675'],
  家珍:['#506578','#2a364b','#89959a'],
  病家珍:['#837062','#544147','#baa487'],
  小凤霞:['#bc5140','#783238','#e79761'],
  凤霞:['#a53730','#642737','#e16a43'],
  幼有庆:['#b79259','#675146','#eec886'],
  有庆:['#8e6d47','#55403b','#ba985b'],
  二喜:['#446481','#22364a','#7b9399'],
  苦根:['#88775c','#524448','#bc9761'],
  龙二:['#424044','#20202b','#705749'],
  父亲:['#504241','#292636','#876954'],
  母亲:['#755154','#443040','#af7970'],
  士兵:['#79734f','#434339','#afa170'],
  医生:['#e0d6be','#87979b','#fff2d5'],
  护士:['#f3e7d2','#a1a8a4','#fff5db'],
  村民:['#645749','#383542','#a17a4e'],
  妇人:['#87605a','#503e49','#be8a6f'],
  学生:['#66818b','#39495c','#98a5a1'],
}
export type Role = keyof typeof fabric
const sizes: Partial<Record<Role,number>> = {小凤霞:.5,幼有庆:.4,有庆:.74,苦根:.48,学生:.74}
const {sin,cos,PI} = Math
const gold = '#f8b766'
const hair = '#201f2c'

function face(c:Brush, role:Role, t:number, pose:Pose) {
  const child = sizes[role] !== undefined
  const little = (sizes[role] ?? 1) <= .5
  const female = ['家珍','病家珍','凤霞','小凤霞','护士','妇人','母亲'].includes(role)
  const aged = ['母亲','晚年','父亲','病家珍'].includes(role)
  const laborer = ['中年','晚年','福贵','村民','士兵'].includes(role)
  const pale = role==='病家珍' || role==='母亲'
  const brown = aged ? '#574141' : '#3f3032'
  const hairColor = aged ? '#51474a':hair
  c.save()
  c.translate(-4,-239)
  c.rotate(-(pose.nod ?? 0) - .018*sin(t*2.1) - (role==='二喜'?.12:0))
  if (role==='白发') {
    c.translate(-255,246)
    portrait(c,t,pose.mouth,pose.eyesClosed)
    c.restore()
    return
  }
  const headScale = little ? 1.44 : child ? 1.19 : 1
  c.scale(headScale,headScale)
  if(role==='小凤霞') {
    for (const i of [-1,1]) {
      oval(c,hair,i*18,-50,10,12,i*.33)
      line(c,'#db4b35',3,`M${i*12} -43l${i*10} -6`)
      line(c,gold,1,`M${i*19} -46l${i*9} 12`)
    }
  } else if(female && role!=='凤霞') {
    oval(c,hairColor,25,-15,13,15)
    line(c,brown,2,'M23 -27Q40 -24 31 -8M28 -28Q44 -23 34 -9')
    line(c,'#e2ab72',1.8,'M17 -21L40 -26')
  }
  const skin = laborer ? '#be663b':pale ? '#cf976f':female||child ? '#efaa79':'#d78552'
  const bright = pale ? '#e5bd86':'#ffd185'
  fill(c,wash(c,-49,3,bright,skin,skin),little
    ? 'M-26 -29Q-23 -57 9 -46Q33 -39 19 -10Q6 9 -14 4Q-27 3 -27 -9L-31 -13L-26 -18Z'
    : 'M-24 -34Q-13 -56 9 -46Q31 -37 17 -8L-3 5Q-19 10 -22 3L-24 -8L-31 -10L-26 -21Z')
  fill(c,laborer?'#8f412f':'#b15a3f88','M-23 -25L-9 -28L-16 -20L-4 -14L-14 -7L-3 -9L6 -17L1 -35Z')
  fill(c,'#7d382c66','M-18 5L-8 2L7 -15L18 -8L-2 6Z')
  line(c,bright,1.45,little?'M-26 -31V-18L-31 -13L-27 -10':'M-24 -33L-26 -21L-31 -10L-26 -9')
  if(female||child) oval(c,'#c5493344',-13,-10,6,3,-.16)
  const blink = pose.eyesClosed ? 0 : Math.min(1,Math.abs(sin(t*1.08+role.length*1.24))*12)
  const eyeY = little?-17:-19
  c.save()
  c.translate(-19,eyeY)
  line(c,brown,child?1.6:2.1,aged?'M-5 -5Q1 -5 8 -9':'M-5 -6Q3 -9 8 -6')
  if(blink>.05) {
    oval(c,'#fae1b7',.8,0,3.9,2.15*blink)
    oval(c,hair,0,0,child?2.7:2, (child?3.2:2.45)*blink)
    oval(c,'#fff1bd',-.6,-.8,.72,.7*blink)
  }
  line(c,hair,1.3,`M-4 0 Q1 ${2-6*blink} 6 -1`)
  if(female) line(c,hair,.9,'M4 -1l3 -2')
  c.restore()
  line(c,'#81402f',.9,'M-26 -9l3 -.5')
  const mouth = Math.min(1,Math.max(0,pose.mouth??0))
  if(mouth>0) oval(c,'#632d29',-20,-3,4.5,mouth*3.2)
  line(c,female?'#a5322b':'#74352a',1.45,'M-24 -3Q-19 -2 -15 -4')
  if(aged || role==='中年') {
    line(c,'#763828ab',.83,'M-23 -30l9 -2M-23 -33l10 -2M-13 -19l6 -2M-14 -17l5 1M-20 -15l5 1M-21 -9l5 3')
    line(c,bright,.58,'M-20 -14l4 1M-23 -29l6 -1')
  }
  if(['中年','晚年','父亲','龙二'].includes(role)) {
    fill(c,role==='晚年'?'#958073':brown,'M-26 -5L-23 -8Q-16 -8 -12 -3L-21 -5Z')
    if(role!=='龙二') for(let i=0;i<7;i++) line(c,brown,.7,`M${-17+2*i} ${3-Math.abs(i-1)*.3}l-1 2`)
  }
  // 鬓角和侧脸之间留出耳廓。
  fill(c,hairColor, female
    ? 'M-27 -29Q-31 -54 -7 -55Q20 -61 27 -36Q31 -9 14 -7L4 -18L1 -31L-10 -42Z'
    : 'M-24 -33L-30 -42L-23 -41L-25 -46Q-9 -56 9 -52Q32 -49 24 -16L18 -8L10 -14L4 -23L0 -19L-3 -34L-9 -41Z')
  if (child) fill(c,hair,'M-28 -29L-28 -41Q-15 -55 6 -48L1 -27L-4 -34L-6 -28L-14 -35L-16 -29L-20 -33Z')
  if(role==='少爷' || role==='龙二') {
    fill(c,hair,'M-24 -35Q-33 -48 -16 -54Q12 -64 23 -40L3 -42L-4 -46Z')
    line(c,'#794b39',1.6,'M-23 -45Q-6 -58 11 -52M-13 -44Q4 -53 17 -46')
  }
  line(c,'#f7bc79',1.35,'M-27 -39Q-22 -56 1 -54')
  if (aged||role==='中年') {
    for(let i=0;i<(aged?10:4);i++) line(c,aged?'#c8b7a1':'#847269',1.15,`M${-8+i*2} ${-45+i}q13 4 11 18`)
  }
  oval(c,skin,8,-17,5.8,7.7,.33)
  line(c,'#92482f',1.05,'M6 -18Q11 -24 11 -19L8 -15')
  if(role==='凤霞') {
    for(let i=0;i<9;i++) oval(c,hair,16+sin(i*3)*3+i*.65,-9+i*6,4.4,5.6,i%2?.55:-.55)
    fill(c,'#da4430','M21 41L10 37L13 45L21 43L28 48L30 37Z')
    line(c,'#ff9262',1.3,'M20 41l-3 12M21 42l6 9')
  }
  if(role==='护士'||role==='医生') {
    fill(c,'#f6ecd3','M-25 -34L-24 -53Q1 -65 24 -53L26 -33Q7 -42 -25 -34')
    line(c,'#9aa39f',1.3,'M-22 -40Q5 -47 26 -38')
    fill(c,'#d4d6c5','M-32 -12L-7 -14L-3 3Q-16 11 -26 6Z')
    line(c,'#f7efd6',1.1,'M-8 -13L7 -22M-3 3L10 -13')
  } else if(role==='士兵') {
    fill(c,'#716b49','M-28 -35L-23 -50Q-17 -61 8 -57L25 -49L26 -32Z')
    fill(c,'#373837','M-41 -32Q-43 -37 -19 -40L24 -36L24 -31Z')
    oval(c,'#d6c091',-19,-45,3,4)
  }
  c.restore()
}

function trouser(c:Brush, near:boolean, hip:number, foot:ReturnType<typeof step>, pose:Pose, role:Role) {
  const rise = -foot.y
  const x = near?9:-10
  const ankleX = pose.sit ? (near?-58:-82) : foot.x
  const kneeX = pose.sit ? (near?-62:-80) : (x+ankleX)*.5-rise*.92-5
  const kneeY = pose.sit ? -80 : -79-rise*.52
  const pants = near?'#30303c':'#1c2030'
  const small = ['苦根','小凤霞','幼有庆','有庆'].includes(role)
  const bare = ['福贵','中年','晚年','白发','苦根','有庆'].includes(role)
  const cuff = kneeX*.66+ankleX*.34
  const hemY = bare ? kneeY+20 : -11-rise
  const hemX = bare ? cuff : ankleX
  const d = `M${x} ${hip} L${kneeX} ${kneeY} L${hemX} ${hemY}`
  line(c,pants,32,`M${x} ${hip} L${kneeX} ${kneeY}`)
  line(c,pants,24,d)
  if(near) {
    line(c,'#494653',6,`M${x-10} ${hip+6}L${kneeX-10} ${kneeY}l11 9`)
    line(c,'#be805246',2,`M${kneeX-11} ${kneeY}L${hemX-10} ${hemY}`)
  }
  if (bare) {
    line(c,near?'#ab5c3c':'#754033',15,`M${cuff} ${kneeY+18}L${ankleX} ${-9-rise}`)
    line(c,near?'#545563':'#33333c',9,`M${cuff-13} ${kneeY+20}l26 -3`)
  }
  c.save()
  c.translate(ankleX,-9-rise)
  c.rotate(rise*.012)
  fill(c,bare?(near?'#ad6040':'#87482e'):'#181b27','M-8 -5L8 -4L10 7Q-7 11 -26 8Q-30 0 -18 0Z')
  line(c,bare?'#ef995b':small?'#cea26b':'#c8baa3',1.65,'M-26 8L8 8')
  c.restore()
}

// 手腕目标先换回躯干局部坐标，再在两段臂长的可达范围内求肘点。
function sleeve(c:Brush,role:Role,near:boolean,target:Point|undefined,hip:number,lean:number,swing:number) {
  const [base,shade,lit] = fabric[role]
  const shoulderX = near?8:-12
  const shoulderY = -222
  let dx = -11+38*swing
  let dy = 98-Math.abs(swing)*9
  if (target) {
    const [x,y] = target
    dx = x*cos(lean)-(y-hip)*sin(lean)-shoulderX
    dy = x*sin(lean)+(y-hip)*cos(lean)-150-shoulderY
  }
  const distance = Math.max(.01,Math.hypot(dx,dy))
  const reach = Math.min(113,distance)
  const ux = dx/distance
  const uy = dy/distance
  const bend = Math.sqrt(Math.max(0,57**2-(reach/2)**2))
  const elbowX = shoulderX+ux*reach/2+uy*bend
  const elbowY = shoulderY+uy*reach/2-ux*bend
  const handX = shoulderX+ux*reach
  const handY = shoulderY+uy*reach
  const cuffX = handX*.60+elbowX*.4
  const cuffY = handY*.60+elbowY*.4
  const path = `M${shoulderX} ${shoulderY} L${elbowX} ${elbowY} L${cuffX} ${cuffY}`
  const skin = near?'#c7764b':'#9b5135'
  line(c,skin,15,`M${elbowX} ${elbowY}L${handX} ${handY}`)
  line(c,shade,34,path)
  if(near) {
    line(c,base,29,path)
    line(c,lit,3.6,`M${shoulderX-9} ${shoulderY-5}L${elbowX-9} ${elbowY-5}l7 -4`)
    line(c,shade,2,`M${elbowX+10} ${elbowY-4}l-11 5l8 1`)
    line(c,'#ffd39a91',1.2,`M${shoulderX-13} ${shoulderY-6}l3 -5l6 -3`)
  }
  c.save()
  c.translate(handX,handY)
  c.rotate(Math.atan2(handY-elbowY,handX-elbowX))
  fill(c,near?lit:base,'M-28 -17L-18 -16L-18 16L-29 17Z')
  line(c,shade,1,'M-21 -15L-21 15')
  fill(c,skin,'M-6 -7L2 -10Q12 -10 13 -5L14 5L9 9L-6 7Z')
  line(c,near?'#f4a463':'#c97a50',2.8,'M-2 7Q7 13 10 5')
  for(let j=0;j<3;j++) line(c,'#7a372c',.9,`M6 ${-6+j*4}l6 .8`)
  c.restore()
}

export function person(c:Brush, role:Role, x:number, y:number, scale:number, t:number, pose:Pose={}) {
  const [base,shade,lit] = fabric[role]
  const size = scale*(sizes[role]??1)
  const cycle = pose.walk ?? 0
  const phase = cycle*PI*2
  const stride = pose.stride ?? 70
  const walking = pose.walk!==undefined && !pose.sit
  // 双脚交替支撑，髋部随步伐起伏，手臂与同侧脚反向摆动。
  const near = walking ? step(cycle,21,stride) : {x:9,y:0}
  const far = walking ? step(cycle+.5,21,stride) : {x:-10,y:0}
  const swing = walking ? (near.x-far.x)/(stride*.5) : 0
  const breathing = Math.sin(t*2.5+x*.004)
  const hip = (pose.sit?-90:-150) + (pose.walk===undefined?0:3*cos(phase*2))
  const lean = (pose.lean??0)+breathing*.012
  const robe = ['少爷','龙二','父亲','医生','护士'].includes(role)
  c.save()
  c.translate(x,y)
  c.scale(pose.right?-size:size,size)
  trouser(c,false,hip,far,pose,role)
  trouser(c,true,hip,near,pose,role)
  if(!pose.sit && (robe||role==='家珍'||role==='母亲')) {
    const hem = swing*10+breathing*2
    const path = `M-34 -167L34 -167L${46+hem} -41Q-5 -33 ${-51+hem} -43Z`
    fill(c,robe?base:'#383644',path)
    fill(c,robe?shade:'#242433',`M18 -147L35 -151L${46+hem} -41L${12+hem} -39L${22+hem} -69L${4+hem} -58Z`)
    line(c,lit,1.5,`M-34 -152L${-51+hem} -43L${16+hem} -39`)
  }
  c.translate(0,hip)
  c.rotate(-lean)
  c.translate(0,150)
  sleeve(c,role,false,pose.farArm,hip,lean,swing)
  fill(c,'#98452f','M-15 -252L13 -255L17 -222L-17 -220Z')
  const coat = pose.pregnant
    ? 'M-11 -238Q-40 -231 -33 -201C-57 -191 -82 -141 -47 -128L37 -135L29 -214Q25 -233 12 -237Z'
    : 'M-11 -238Q-38 -233 -34 -207L-30 -175L-39 -130Q-5 -124 39 -132L30 -185L32 -211Q29 -237 12 -238Z'
  fill(c,wash(c,-227,-128,base,base,shade),coat)
  if(pose.pregnant) {
    line(c,lit,2.5,'M-36 -198Q-67 -171 -60 -145')
    fill(c,'#e5c49333','M-49 -186Q-63 -163 -57 -151Q-55 -170 -30 -179Z')
  }
  fill(c,shade,'M23 -209L31 -202L30 -178L39 -132L2 -129L14 -140L-9 -149L21 -150L7 -163Z')
  line(c,lit,2,'M-12 -236Q-34 -231 -34 -210L-32 -192')
  line(c,shade,2,'M-12 -229L-21 -211L-19 -150')
  for(let i=0;i<4;i++) {
    line(c,lit,1.8,`M-26 ${-209+16*i}l10 -1`)
    oval(c,shade,-22,-210+i*16,1.8,1.8)
  }
  if (['福贵','白发','中年','晚年','苦根'].includes(role)) {
    fill(c,'#ab916957','M-12 -159L7 -164L11 -143L-9 -140Z')
    line(c,'#d5b786',.9,'M-9 -157l3 -1m3 0l4 -1m5 9l1 4m-12 1l4 -1')
  }
  fill(c,lit,'M-19 -243L-2 -235L17 -246L20 -234L-7 -225L-19 -233Z')
  face(c,role,t,pose)
  sleeve(c,role,true,pose.arm,hip,lean,-swing)
  c.restore()
}
