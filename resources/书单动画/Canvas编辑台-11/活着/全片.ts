import {makeScene2D,Node} from '@motion-canvas/2d'
import {createSignal,tween} from '@motion-canvas/core'
import {type Brush,grain,paper,smooth,wash} from './水田'
import {Paddy} from './开篇'
import {echo} from './回声'
import {estate} from './旧宅'
import {returnHome} from './归途'
import {farewell} from './离别'
import {wedding} from './婚嫁'
import {autumn} from './余生'
import shots from './分镜.json'

const fps = 30
const frames = shots[shots.length-1].last
const field = new Paddy()
const fibre = grain()
const outgoing = paper(1280,720)
let frozenFrame = -1
const dissolve = new Set([4,5,6,7,13,15,17,19,20,23,26,27,30,31,32,34,37,41,42,45,46,47,48])

function scene(c:Brush, shot:number, t:number, p:number) {
  if(shot<=2) return field.opening(c,t+(shot===2?shots[1].first/fps:0))
  if(shot===6 || (shot>=8 && shot<=15)) return estate(c,shot,t,p)
  if(shot>=16 && shot<=23) return returnHome(c,shot,t,p)
  if(shot>=24 && shot<=31) return farewell(c,shot,t,p)
  if(shot>=32 && shot<=36) return wedding(c,shot,t,p)
  if(shot>=37 && shot<=43) return autumn(c,shot,t,p)
  echo(c,shot,t,p,field)
}

function paint(c:Brush, shot:typeof shots[number], frame:number) {
  const u=frame-shot.first
  c.save()
  c.lineCap=c.lineJoin='round'
  scene(c,shot.id,u/fps,u/(shot.last-shot.first))
  c.restore()
}

// 单次编译多个镜头，让拖动进度条和切镜共用同一个 Motion Canvas 播放器。
class Story extends Node {
  readonly frame=createSignal(0)

  protected override draw(c:Brush) {
    c.translate(-640,-360)
    const frame=this.frame()
    const shot=shots.find(s=>frame<s.last) ?? shots[shots.length-1]
    paint(c,shot,frame)
    const elapsed = frame-shot.first
    if(dissolve.has(shot.id) && elapsed<12) {
      if(frozenFrame!==shot.first-1) {
        outgoing.clearRect(0,0,1280,720)
        paint(outgoing,shots[shot.id-2],shot.first-1)
        frozenFrame=shot.first-1
      }
      c.globalAlpha=1-smooth((elapsed+1)/12)
      c.drawImage(outgoing.canvas,0,0)
      c.globalAlpha=1
    }
    c.fillStyle=wash(c,485,725,'#0c152200','#10192752','#08111edb')
    c.fillRect(0,485,1280,235)
    c.drawImage(fibre,0,0)
    if(frame>=frames-34) {
      c.globalAlpha=smooth((frame-frames+34)/33)
      c.fillStyle='#10141e'
      c.fillRect(0,0,1280,720)
    }
  }
}

export default makeScene2D(function* (view) {
  const story=new Story({})
  view.add(story)
  yield* tween(frames/fps,progress=>story.frame(Math.min(frames-1,Math.round(progress*frames))))
})
