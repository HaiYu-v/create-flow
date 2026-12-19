// 所有距离均由绝对拍数算出，逐帧预览和任意跳转的结果相同。
const narration = [
  ['江南水田里，', '白发老人赶着一头老牛。'],
  ['他叫福贵，', '老牛也叫福贵。'],
]
const glyphCache=new Map<string, HTMLCanvasElement>()
function brush(glyph:string,point:number,name:boolean) {
  const key=glyph+point
  let stamp=glyphCache.get(key)
  if(!stamp) {
    stamp=layer(100,100,()=>{
      c.textAlign='center'
      c.textBaseline='middle'
      c.font='bold '+point+'px KaiTi, STKaiti, serif'
      c.fillStyle=name?'#9b281e':'#35212a'
      c.shadowColor='#fff0b5'
      c.shadowBlur=9
      c.fillText(glyph,50,50)
    })
    glyphCache.set(key,stamp)
  }
  c.drawImage(stamp,-50,-50)
}
function inscription(x:number,y:number,words:string,size:number,reveal:number,accent=false) {
  if(reveal<=0) return
  begin(x,y)
  const glyphs=Array.from(words)
  c.textAlign='center'
  c.textBaseline='middle'
  let yPos=0
  glyphs.forEach((glyph,i)=>{
    const a=smooth(reveal*(glyphs.length+2)-i)
    const name=accent && '福贵'.includes(glyph)
    const point=name?size*1.48:size
    const stop=glyph==='。'||glyph==='，'
    begin(stop?size*.31:sin(i*3.7)*2, yPos+point*.5+9*(1-a),.023*sin(i*3))
    c.globalAlpha*=a
    brush(glyph,point,name)
    end()
    yPos+=point*1.09
  })
  end()
}
function seal(x:number,y:number,a:number) {
  begin(x,y,-.046)
  c.globalAlpha*=a
  const red='#ac3221'
  rect(-15,-30,30,60,red)
  line('M-12 -27H12V27H-12Z','#ffd890',1)
  c.textAlign='center'
  c.textBaseline='middle'
  c.font='bold 22px KaiTi'
  c.fillStyle='#ffe4ad'
  c.fillText('活',0,-12)
  c.fillText('着',0,12)
  const rand=random(360)
  for(let i=0;i<65;i++) rect(rand()*30-15,rand()*60-30,1.2,1.7,'#fbb87788')
  end()
}
function plough(slack:number) {
  const wood='#683327'
  begin(-192*slack,0)
  const pin=421+56*slack
  const x=79
  line(`M${x} -142 Q${pin-110} -140 ${pin} -180`,'#39232a',6)
  line(`M${x} -144 Q${pin-110} -142 ${pin} -182`,'#e59e53',3)
  line('M49 -150 Q117 -131 118 -5 L89 3',outline,14)
  line('M49 -151 Q117 -132 118 -6',wood,11)
  line('M49 -155 Q117 -136 121 -6','#ffab58',3)
  path('M94 -23L121 -32 L154 1 L101 7Z','#272432')
  line('M116 -30L152 -1','#f9b366',2)
  line('M110 -48L170 -144',outline,9)
  line('M110 -49L170 -145','#b75b2a',5)
  line('M72 -144 Q128 -174 203 -140',wood,9)
  line('M72 -148 Q128 -178 203 -144','#e09046',2)
  for(let i=0;i<4;i++) line('M'+(159+i*4)+' -157 l-2 15','#f5ae58',2)
  end()
}
function rein(t:number,gap:number,slack:number,call:number,bounce:number,turn:number) {
  const ropeX=mix(93+10*call,46,slack)
  const ropeY=mix(-157-73*call,-121,slack)+bounce
  const local=c.getTransform().inverse()
  begin(gap,0)
  neck(t,turn)
  const ring=local.multiply(c.getTransform()).transformPoint({x:96,y:39})
  end()
  end()
  const cord=`M${ropeX} ${ropeY} q-24 76 2 53 Q${ropeX+8} ${ropeY+20} ${ropeX} ${ropeY} C${ropeX+103} ${-96-172*call} ${ring.x-102} ${-66-50*call} ${ring.x} ${ring.y}`
  line(cord,outline,4)
  line(cord,'#eba452',1.85)
}
function ripple(x:number,y:number,age:number,size:number) {
  const k=age-Math.floor(age)
  begin(x,y)
  c.globalAlpha*=(1-k)*.86
  c.scale(1,.13)
  const r=size*(.2+k)
  const ring=new Path2D()
  ring.ellipse(0,0,r,r,0,.2,2.91)
  ring.ellipse(0,0,r*.9,r*.9,0,3.5,5.72)
  ink(ring,'','#ffedaa',4)
  end()
}
function wet(t:number,gap:number,moving:number) {
  const rand=random(84)
  for(const [x,r] of [[0,60],[113-(225-gap)*192/136,62],[gap+41,46],[gap+210,54]]) {
    oval(x,3,r,5,'#4f282a93')
    ripple(x,1,1.3*t+r,66)
    ripple(x,4,1.3*t+r+.43,47)
    const churn=r===62
    for(let i=0;i<23;i++) {
      const age=(rand()+t*1.55)%1
      const u=x+(rand()-.55)*r*1.6-age*26
      const y=-4*age*(1-age)*rand()*moving*(churn?30:14)
      oval(u,y,rand()*3+1,rand()*3,i%3?'#583137':'#ffdd8a')
      if(churn) oval(u-7,y*.4,rand()*7,3.6,i%4?'#603333':'#ac5330',-.35)
    }
  }
}
function landscape(t:number,beats:number,background:HTMLCanvasElement) {
  const settle=smooth((beats-.82)/2.56)
  const coshift=shot===0?0:smooth((beats-1.25)/1.22)
  const wide=shot===0?1:smooth((beats-3.35)/1.5)
  const distance=shot===0?mix(2.08,1.02,settle):mix(1.42,1.04,wide)
  const center=shot===0?mix(610+beats*40,608+(beats-3)*6,settle):mix(469+326*coshift,653,wide)
  const height=shot===0?mix(221+beats*7,351,settle):mix(297,352,wide)
  begin(640,360,0,distance)
  c.translate(-center,-height)
  c.drawImage(background,-220,-220,1800,1100)
  cycle(528+t*108,t)
  const haze=shot===0?settle:1
  c.globalAlpha=.35*haze
  rect(-220,155,1800,259,shade(155,414,'#ffcb7d00','#ffcd8c','#ffc282'))
  c.globalAlpha=1
  starlings(t)
  sparkles(t)
  glow(917,230,260,'#ffda816c')
  end()
}
function lettering(beats:number) {
  const [first,second]=narration[shot]
  if(shot===0) {
    begin()
    c.globalAlpha=1-smooth((beats-5.49)/.5)
    glow(139,210,234,'#ffe6aaeb')
    glow(123,380,199,'#ffe2a1ea')
    inscription(206,49,first,45,beats/1.45)
    inscription(145,70,second,36,(beats-1.34)/2.18)
    seal(82,111,smooth((beats-2.2)/.5))
    end()
  } else {
    const wide=smooth((beats-3.38)/1.63)
    const pan=smooth((beats-1.4)/.95)
    const left=mix(246-371*smooth((beats-1.2)/.72),187,wide)
    const right=mix(1450-pan*280,1140,wide)
    glow(left,210,212,'#ffe0a5c8')
    glow(right,210,208,'#ffe0a5c8')
    inscription(left,65,first,43,beats/1.24,true)
    inscription(right,43,second,39,(beats-1.9)/1.51,true)
    seal(left-70,115,smooth((beats-.6)/.6))
  }
}

// 重播和向后定位都会重建生成器。把静态画层放在分镜作用域复用。
const backdrop=layer(2700,1650,()=>{
  begin(330,330,0,1.5)
  village()
  end()
})
const grain=layer(1280,720,paper)
function bank(side:number) {
  return layer(430,545,()=>{
    begin(side>0?0:-850,-190)
    reeds(0,side)
    end()
  })
}
const leftBank=bank(1)
const rightBank=bank(-1)

export default makeScene2D(function* (view) {
  const elapsed=createSignal(0)
  const resolution=shot===0?1.25:2
  const figures=layer(920*resolution,Math.ceil(351*resolution),()=>{})
  const subjects=figures.getContext('2d')!
  class Field extends Node {
    protected draw(ctx:CanvasRenderingContext2D) {
      c=ctx
      begin(-640,-360)
      c.lineCap=c.lineJoin='round'
      const t=elapsed()+shot*lengthSec
      const b=elapsed()/beat
      const now=shot===0?b-6:b
      const moving=1-smooth((now-1.56)/1.13)
      const close=smooth((now-2.62)/1.91)
      const turn=smooth((now-2.44)/.91)*(1-.36*smooth((now-4.1)/1.4))
      const call=smooth((now-.35)/.81)*(1-smooth((now-1.52)/.94))
      const pat=smooth((now-3.7)/.8)
      const tap=pat*(.5+.5*cos((now-4.74)*tau/.8))
      const phase=PI*Math.min(8.2,t/beat)
      const gap=225-136*close
      landscape(t,b,backdrop)
      // 一次绘制人物和水牛，再将同一帧逐条翻入水面。
      c=subjects
      c.clearRect(0,0,figures.width,figures.height)
      begin(178*resolution,334*resolution,0,resolution)
      const oxPhase=phase+.3
      plough(close)
      buffaloAt(gap,t,oxPhase,moving,turn)
      rein(t,gap,close,call,2.7*cos(phase*2)*moving,turn)
      farmer(t,phase+close*tau,moving+.87*sin(close*PI),call,pat,tap,close)
      end()
      c=ctx
      const pan=smooth((now-1.24)/1.29)
      const wide=smooth((now-3.24)/1.64)
      const scale=shot===0?1.02+smooth((b-3)/3)*.15:mix(2.63+.23*smooth(b/1.43),1.29,wide)
      const manX=shot===0?mix(291,340,b/6):mix(719-1465*pan+close*364,450,wide)
      const water=shot===0?mix(1070,549,smooth((b-.82)/2.56))+b*2:mix(984-86*pan,550,wide)
      begin(manX,water,0,scale)
      begin(0,0,0,1,-1.11)
      c.globalAlpha=.45
      const reflectedHeight=Math.max(0,(720-water)/scale)
      for(let y=0;y<reflectedHeight;y+=3) {
        const dx=sin(7*t+y*.39)*(1+y*.05)+sin(4*t+y*.13)*4
        c.drawImage(figures,0,(331-y)*resolution,figures.width,3*resolution,-178+dx,-y-3,920,3.2)
      }
      end()
      c.drawImage(figures,-178,-334,920,figures.height/resolution)
      wet(t,gap,moving)
      end()
      const inField=shot===0?smooth((b-1.4)/1.8):wide
      begin(-260+inField*137-b*6,735)
      c.transform(1,0,-.087*sin(t*1.75),1,0,0)
      c.drawImage(leftBank,0,-545)
      end()
      begin(1110-inField*213+b*6,735)
      c.transform(1,0,-.08*sin(t*1.75+1.3),1,0,0)
      c.drawImage(rightBank,0,-545)
      end()
      const pollen=random(905)
      for(let i=0;i<46;i++) {
        const u=(pollen()*1280+19*t)%1280
        const v=276+pollen()*392+16*sin(t+i)
        const light=.55+.45*sin(i+t*3)
        oval(u,v,light*2,light*1.3,'#fff6bece',-.6)
      }
      lettering(b)
      c.drawImage(grain,0,0)
      end()
    }
  }
  view.add(new Field({}))
  yield* tween(lengthSec,progress=>elapsed(progress*lengthSec))
})
function buffaloAt(x:number,t:number,phase:number,moving:number,turn:number) {
  begin(x,0)
  buffalo(t,phase,moving,turn)
  end()
}
