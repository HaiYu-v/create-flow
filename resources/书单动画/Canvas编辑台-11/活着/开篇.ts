import {makeScene2D, Node} from '@motion-canvas/2d'
import {createSignal, tween} from '@motion-canvas/core'
import {type Brush, beat, amber, smooth, randomSource, paper, wash, fill, line, oval, landscape, grain, reeds} from './水田'
import {buffalo} from './老牛'
import {farmer} from './老人'

const {sin, cos, PI} = Math
const cut = 137 / 30
const duration = 296 / 30

function birds(c: Brush,t: number) {
  for (let j=0;j<7;j++) {
    c.save()
    c.translate(863-48*t+j*49,99+Math.abs(j-2)*16+11*sin(j*2+t))
    const flap = sin(t*5+j*1.8)*12
    const size = .92-.075*j
    c.scale(size,size)
    fill(c, '#55373b', `M-16 ${flap}Q-3 -3 0 1Q6 -4 17 ${flap-3}Q8 0 2 3L7 5L-2 4Q-6 0 -16 ${flap}`)
    c.restore()
  }
}

function ripples(c: Brush,t: number) {
  const phase = t/(2*beat)
  const legs = [[-151,0],[-141,.5],[68,.25],[58,.75],[307,.76],[321,.26]]
  for(const [x,offset] of legs) {
    const u = (phase + offset)%1
    for(let i=0;i<3;i++) {
      const radius = 11+60*u-i*10
      if (radius<=0) continue
      c.strokeStyle = `rgba(255,193,105,${(1-u)*.84})`
      c.lineWidth = 1.65
      c.beginPath()
      c.ellipse(x+70*(u-.31),1+i,radius,1+radius*.095,0,.2,PI*1.32)
      c.stroke()
    }
    if(u<.24) {
      for(let j=-4; j<5; j++) {
        const y = -sin(PI*u/.24)*(14+8*cos(13*j))
        oval(c,amber,x-21+j*31*u,y,1.35,2.5,j*.25)
      }
    }
  }
  line(c, '#ffb164',2,'M140 1Q194 6 226 0L211 5L250 6')
}

class Paddy extends Node {
  public readonly time = createSignal(0)
  private readonly backdrop = landscape()
  private readonly fibre = grain()
  private readonly figures = paper(800,340)

  protected override draw(c: Brush) {
    const t = this.time()
    const wide = t<cut
    const pan = smooth((t-6.24)/1.68)
    c.translate(-640,-360)
    c.lineCap = c.lineJoin = 'round'
    c.save()
    if (wide) {
      c.translate(640+8*t,360)
      c.scale(1+t*.017,1+t*.017)
      c.translate(-640,-360)
    } else {
      c.translate(150+364*pan+9*(t-cut),190)
      c.scale(1.72,1.72)
      c.translate(-365,-192)
    }
    c.drawImage(this.backdrop,-160,-140)
    if (wide) birds(c,t)
    const rand = randomSource(148)
    for(let j=0;j<230;j++) {
      const x = 365+(rand()+rand()-1)*313
      const y = 365+rand()*185
      const flicker = sin(4*t+j)
      oval(c,'#ffedabbd',x+flicker*4,y,5+flicker*5,.72)
    }
    c.restore()

    c.save()
    if(wide) {
      const zoom = .83+t*.028
      c.translate(721-zoom*(35*t/beat)+t*8,516+t*2.7)
      c.scale(zoom,zoom)
      const f = this.figures
      f.clearRect(0,0,800,340)
      f.save()
      f.translate(400,332)
      farmer(f,t,buffalo(f,t))
      f.restore()
      oval(c,'#281e2b80',5,6,375,13)
      c.drawImage(f.canvas,-400,-332)
      // 倒影逐条错位，水面保留明暗交替的空隙
      c.save()
      c.scale(1,-.73)
      for(let i=0;i<310;i+=5) {
        c.globalAlpha = (.44-.0011*i)*(.75+.25*cos(i*4.3+t*6))
        c.drawImage(f.canvas,0,327-i,800,5,-400+(3+i*.035)*sin(i*3+t*4),-i-5,800,4)
      }
      c.restore()
      ripples(c,t)
    } else {
      const zoom = 3.13+.13*cos((t-cut)*.9)-.37*pan
      c.translate(640-zoom*(190-410*pan+5*sin(t*1.4)),360+zoom*(219-48*pan))
      c.scale(zoom,zoom)
      farmer(c,t,buffalo(c,t))
    }
    c.restore()

    if (wide) {
      reeds(c,t,1)
      reeds(c,t,-1)
    }
    for(let i=0;i<48;i++) {
      const x = (rand()*1310+12*t)%1310
      const y = rand()*510+80+14*sin(t+i)
      oval(c,'#ffe092ab',x,y,.4+rand()*1.35,1.05)
    }
    c.fillStyle = wash(c,485,725,'#0c152200','#10192752','#08111edb')
    c.fillRect(0,485,1280,235)
    c.drawImage(this.fibre,0,0)
  }
}

export default makeScene2D(function* (view) {
  const paddy = new Paddy({})
  view.add(paddy)
  yield* tween(duration, progress => paddy.time(progress * duration))
})
