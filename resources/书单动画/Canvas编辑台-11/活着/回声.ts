import {type Brush, beat, fill, line, oval, paper, randomSource, reeds, smooth, wash} from './水田'
import {birds, Paddy, ripples} from './开篇'
import {farmer} from './老人'
import {buffalo} from './老牛'
import {person} from './人物'

const {cos, sin, PI} = Math
const names = ['家珍','凤霞','有庆','二喜','苦根']
const memory = paper(1280,720)

function ground(c:Brush, x:number, y:number, zoom:number, field:Paddy) {
  c.save()
  c.translate(x,y)
  c.scale(zoom,zoom)
  c.drawImage(field.backdrop,-160,-140)
  c.restore()
}

function team(c:Brush, t:number, x:number, y:number, size:number, distancePerCycle:number) {
  const stride = distancePerCycle/size
  c.save()
  c.translate(x,y)
  c.scale(size,size)
  oval(c,'#291f3099',0,4,383,11)
  farmer(c,t,buffalo(c,t,stride),stride)
  ripples(c,t,stride)
  c.restore()
}

function call(c:Brush,t:number,p:number,field:Paddy) {
  ground(c,-170+24*p,-46,1.44,field)
  const pulse = Math.max(0,sin((t-.12)*PI*2/beat))**1.5
  const answer = smooth((p-.70)*4)
  person(c,'白发',994-55*p,1480-58*p,4.44-.18*p,t+3,{
    mouth:pulse*(1-answer),lean:.14,nod:-.12+.26*answer-.06*pulse,
    arm:[-74,-248+answer*72],farArm:[-94,-164],
  })
  c.save()
  c.fillStyle=wash(c,306,576,'#3a252800','#31232f9e')
  c.fillRect(0,306,1280,414)
  c.textAlign='center'
  c.font='bold 46px KaiTi, serif'
  // 五声呼唤留在空田里，等不到回音。
  names.forEach((name,i)=>{
    const u = t/beat-i-.14
    c.globalAlpha=smooth(u*3)*(1-smooth((u-3)*.5))
    c.fillStyle='#ffebac'
    c.shadowColor='#391723'
    c.shadowBlur=6
    c.fillText(name,90+107*i,397+24*sin(i*1.6)-u*14)
  })
  c.restore()
}

function burial(c:Brush,t:number,p:number,field:Paddy) {
  ground(c,-33-49*p,0,1.08,field)
  c.fillStyle='#29364b66'
  c.fillRect(0,0,1280,720)
  fill(c,wash(c,356,720,'#966344','#513d3c','#252639'),'M0 377Q523 359 1280 423V720H0Z')
  const rand=randomSource(134)
  const dust=smooth(p*2.7)
  c.save()
  c.translate(72-125*p,0)
  for(let i=0;i<320;i++) {
    const x=rand()*1480-70
    const y=412+rand()*225
    line(c,rand()<.5?'#c8864966':'#221c3055',1.5,`M${x} ${y}l${7+rand()*29} -2`)
  }
  for(let j=0;j<5;j++) {
    c.save()
    c.translate(132+j*169,427+j*31)
    const s=.82+j*.097
    c.scale(s,s)
    oval(c,'#321f29a8',9,6,109,15)
    fill(c,wash(c,-84,9,'#b77a4e','#654137','#382a30'),'M-100 4Q-74 -16 -60 -46C-41 -85 -4 -70 19 -73Q55 -70 67 -34L95 5Q-13 14 -100 4')
    line(c,'#e2a456',3,'M-91 -2Q-54 -74 -32 -67L-14 -73L20 -73')
    for(let i=0;i<60;i++) {
      const x=rand()*135-72
      const y=-64+x*x*.012+rand()*20
      line(c,rand()<.45?'#db9a4c':'#3c3330',1.5,`M${x} ${y}l${rand()*10-4+sin(t*2+i)*2} ${-4-rand()*13}`)
    }
    fill(c,'#433032','M-12 5L-14 -109L-7 -118H10L18 -110L19 4Z')
    fill(c,'#c99863','M-18 5L-18 -109L-12 -118H6L12 -111L11 5Z')
    line(c,'#ffd58a',2,'M-18 3V-109L-12 -118H7')
    c.textAlign='center'
    c.font='bold 21px KaiTi,serif'
    c.fillStyle='#4e2c2b'
    c.fillText(names[j][0],-3,-78)
    c.fillText(names[j][1],-3,-53)
    c.restore()
  }
  c.restore()
  const bend=.19+.31*dust
  person(c,'白发',1070-18*p,558,1.22,t+1,{lean:bend,nod:.26,arm:[-98,-166+dust*23]})
  c.save()
  c.translate(921,550)
  c.rotate(.15-.07*dust)
  line(c,'#402229',10,'M0 -16V-224')
  line(c,'#d78c55',3,'M-3 -21V-224')
  fill(c,'#252d39','M-27 -47L28 -47Q34 9 0 11Q-25 6 -27 -47')
  line(c,'#ddaf70',2,'M-27 -47H27')
  c.restore()
  reeds(c,t,1)
  reeds(c,t,-1)
}

function reflection(c:Brush,t:number,p:number,field:Paddy) {
  // 青年和暮年的侧脸在同一片水纹中交叠。
  const change = smooth((p-.14)*1.92)
  const m=memory
  m.save()
  ground(m,-85,-65,1.4,field)
  m.fillStyle='#9b542d66'
  m.fillRect(0,0,1280,720)
  for (const role of ['少爷','白发'] as const) {
    m.globalAlpha=role==='少爷'?1-change:change
    person(m,role,746,1440,4.09,t,{lean:.08,nod:.14+.18*change})
  }
  m.restore()
  c.fillStyle='#482736'
  c.fillRect(0,0,1280,720)
  for(let y=0;y<720;y+=4) {
    const r=Math.hypot(0,(y-355)/180)
    const offset=(sin(.12*y+4*t)+sin(.05*y-t*4))*(r*2+11*sin(p*PI)**5)
    c.drawImage(m.canvas,34,y,1210,4,offset-39,y,1358,4)
  }
  const rand=randomSource(192)
  for(let i=0;i<185;i++){
    const x=rand()*1280
    const y=rand()*720
    oval(c,'#ffe8a040',x+8*sin(i+t),y,3+rand()*58,.8)
  }
  for(let i=0;i<5;i++) {
    const u=(p*1.6+i*.21)%1
    c.strokeStyle=`rgba(255,211,134,${.8*(1-u)})`
    c.lineWidth=1.8
    c.beginPath()
    c.ellipse(639,364,u*900,u*204,0,.4,PI*1.92)
    c.stroke()
  }
}

// 朝暮共用同一条田埂和行进方向。
function horizon(c:Brush,t:number,p:number,shot:number) {
  const day = shot===46
  const closing = (p+Number(shot===49))*.5
  const evening = day ? p : .79+.21*closing
  const sunX=day ? 193+887*p : 805-152*closing
  const sunY=day ? 348-220*sin(p*PI) : 176+168*closing
  c.fillStyle=wash(c,0,400,'#45445c','#d36853','#ffc06b','#ffe19e')
  c.fillRect(0,0,1280,720)
  if(day) {
    c.fillStyle=`rgba(112,174,194,${.6*sin(p*PI)})`
    c.fillRect(0,0,1280,400)
  }
  const halo=c.createRadialGradient(sunX,sunY,66,sunX,sunY,262)
  halo.addColorStop(0,'#ffefa989')
  halo.addColorStop(1,'#ffb44800')
  oval(c,halo,sunX,sunY,263,263)
  oval(c,'#fff3b2',sunX,sunY,66,66)
  const rand=randomSource(123)
  for(let i=0;i<72;i++) {
    oval(c,'#ffdfaa28',rand()*1450-120+t*9,rand()*310,28+rand()*135,rand()*3.2)
  }
  for(let j=0;j<4;j++) {
    const path=new Path2D('M0 408')
    let jitter=0
    for(let x=0;x<=1280;x+=3) {
      jitter=jitter*.89+rand()*4-2
      path.lineTo(x,267+j*30+sin(x*.011+j*3)*27+sin(x*.033+j*6)*7+jitter)
    }
    path.lineTo(1290,412)
    c.fillStyle=wash(c,245+j*32,421,['#b85446','#984543','#753942','#383244'][j],'#eb9663')
    c.fill(path)
  }
  c.fillStyle=wash(c,397,721,'#feb767','#b65944','#392e40','#131f2d')
  c.fillRect(0,397,1280,323)
  for(let i=0;i<1100;i++) {
    const y=rand()*266
    const flare=i%3===0
    const x=flare ? sunX+(rand()+rand()-1)*(71+y*.8):rand()*1280
    oval(c,flare?'#ffe198a1':'#42273854',x+6*sin(i+3*t),397+y,rand()*31,.3+rand())
  }
  fill(c,'#653744','M0 403Q506 419 23 438L0 437Q464 423 0 407M1280 419Q686 422 1280 456V449Q790 427 1280 425Z')
  fill(c,'#292738','M0 548Q550 489 1280 530L1280 542Q566 509 0 593Z')
  birds(c,t+1.7)
  if(day) {
    team(c,t+13,935-413*p,511,.68,413/3.5)
    c.fillStyle=`rgba(34,32,61,${.28*(1-sin(PI*p))})`
    c.fillRect(0,0,1280,720)
  } else {
    const scale=shot===48? .92-.28*p:.64-.32*p
    const x=shot===48?852-154*p:698-112*p
    team(c,t+17,x,515,scale,(shot===48?154:112)/3.5)
    c.fillStyle=`rgba(44,28,57,${(evening-.8)*1.6})`
    c.fillRect(0,0,1280,720)
  }
  reeds(c,t,1)
  reeds(c,t,-1)
}

function book(c:Brush,t:number,p:number,field:Paddy) {
  c.fillStyle=wash(c,0,720,'#452736','#874531','#482635')
  c.fillRect(0,0,1280,720)
  const rand=randomSource(722)
  for(let j=0;j<280;j++) {
    const y=rand()*760-40
    line(c,'#ffb35517',rand()*4+.3,`M0 ${y}q190 -29 405 -20T1280 ${y-28}`)
  }
  for(let j=0;j<6;j++) line(c,'#302230aa',4,`M0 ${126*j}l1280 -44`)
  const light=c.createRadialGradient(527,214,96,570,258,710)
  light.addColorStop(0,'#ffcb6a97')
  light.addColorStop(1,'#170f2600')
  c.fillStyle=light
  c.fillRect(0,0,1280,720)
  c.save()
  c.translate(634,327)
  c.rotate(-.086+.061*p)
  const scale=.92+.14*p+smooth((p-.82)/.3)*.08
  c.scale(scale,scale)
  c.shadowColor='#24182ab0'
  c.shadowBlur=34
  c.shadowOffsetX=33
  c.shadowOffsetY=27
  c.fillStyle='#282331'
  c.fillRect(-191,-267,400,549)
  c.shadowColor='transparent'
  c.fillStyle=wash(c,240,282,'#d4ab79','#f5d29b','#986440')
  c.fillRect(-183,-261,387,538)
  for(let i=0;i<9;i++) line(c,'#8654368c',.8,`M-174 ${258+i*2}h376`)
  c.fillStyle='#e3bf84'
  c.fillRect(-197,-278,396,540)
  c.save()
  c.beginPath()
  c.rect(-197,-278,396,540)
  c.clip()
  c.translate(-648,-303)
  ground(c,0,0,1,field)
  team(c,t,669-13*t,522,.43,13*2*beat)
  c.restore()
  c.fillStyle='#602e2b'
  c.fillRect(-197,-278,22,540)
  c.fillStyle='#ffd88851'
  c.fillRect(-173,-278,4,540)
  c.font='bold 117px KaiTi,serif'
  c.textAlign='center'
  c.fillStyle='#36222a'
  c.fillText('活着',5,-147)
  c.font='bold 30px KaiTi,serif'
  c.fillText('余 华',8,-100)
  c.fillStyle='#ad3527'
  c.fillRect(116,-116,24,26)
  c.font='20px KaiTi,serif'
  c.fillStyle='#ffeab5'
  c.fillText('著',128,-96)
  for(let i=0;i<2;i++) {
    const u = smooth((t-.65*i)/.91)
    if(u>=1) continue
    c.save()
    c.translate(-174,0)
    c.scale(cos(u*PI),1)
    c.fillStyle=wash(c,-270,260,'#fce3ab','#dca974','#f6d798')
    c.fillRect(0,-276,368,537)
    for(let j=0;j<16;j++) {
      line(c,'#885b44',1.8,`M${37+j*19} -224v${302+rand()*117}`)
    }
    c.restore()
  }
  c.restore()
  // 窗外枝叶的投影。
  for(let i=0;i<18;i++) {
    const x=25+rand()*200+13*sin(t+i)
    const y=rand()*620
    oval(c,'#24152e54',i%2?x:1280-x,y,23,114,.36+sin(t+i)*.26)
  }
}

export function echo(c:Brush,shot:number,t:number,p:number,field:Paddy) {
  switch (shot) {
    case 3: return call(c,t,p,field)
    case 4: {
      const zoom=1.32-.38*smooth(p)
      c.save()
      c.translate(640,400)
      c.scale(zoom,zoom)
      c.translate(-640,-400)
      ground(c,0,0,1,field)
      team(c,t+16,690-107*p,452,.49,107/3)
      c.restore()
      reeds(c,t,1)
      reeds(c,t,-1)
      return
    }
    case 5: return burial(c,t,p,field)
    case 7: return reflection(c,t,p,field)
    case 44: {
      const pull=smooth(p*1.3)
      const z=2.58-1.59*pull
      c.save()
      c.translate(640,482)
      c.scale(z,z)
      c.translate(-534-106*pull,-453)
      ground(c,0,0,1,field)
      team(c,t+14,788-182*p,514,.9,182/3.5)
      c.restore()
      c.save()
      c.textAlign='center'
      c.fillStyle='#ffefc4'
      c.shadowColor='#5e281c'
      c.shadowBlur=6
      c.font='bold 43px KaiTi,serif'
      ;['福贵',...names].forEach((name,i)=>{
        const u=t/beat-i-.13
        c.globalAlpha=smooth(u*4)*(1-smooth((u-.65)*.85))
        c.fillText(name,339+121*i,174-17*u)
      })
      c.restore()
      reeds(c,t,-1)
      return
    }
    case 45:
      ground(c,0,0,1,field)
      team(c,t+19,712-p*148,458,.47,148/3.5)
      person(c,'村民',164-99*p,823,2.18,t,{right:true,nod:.12+.1*p})
      person(c,'妇人',1127+83*p,839,2.08,t,{nod:.26*p,arm:[-58,-225]})
      return
    case 47: return book(c,t,p,field)
    case 46:
    case 48:
    case 49: return horizon(c,t+(shot===49?159/30:0),p,shot)
    default: throw new Error('未知水田分镜 '+shot)
  }
}
