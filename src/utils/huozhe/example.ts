import { soundTracks } from './sounds'
import { emptyBoard, newClip, newLane, type Board, type Clip } from '../canvasTimeline'
import { cuts, keys, captions, names, titles } from './story'

// [起始百分比, 结束百分比, 原画中的缩放中心 Y]。其余镜头的局部动作由分镜绘制。
function camera(i:number): [number,number,number] {
  if (i===0) return [100,108.5,548]
  if ([1,2,45].includes(i)) return [105,105,548]
  if (i===3||i===46) return [142,100,548]
  if (i===4) return [100,114.3,670]
  if (i===5) return [108,100,480]
  if (i===6) return [100,112,548]
  if (i===7||i===8) return [100,109.5,450]
  if (i===9) return [129,145,450]
  if ([13,15,16].includes(i)) return [100,110.5,590]
  if (i>=19&&i<=36) return [100,106.4,460]
  if (i===38) return [100,111,632]
  if (i===39||i===40) return [100,115,472]
  return [100,100,540]
}

export function huozheBoard(): Board {
  const board=emptyBoard()
  const [view,scene,subtitle,score]=board.tracks
  const calls=newLane('text',board.tracks)
  board.tracks=[view,scene,subtitle,calls,score,...soundTracks()]
  view.name='运镜'
  scene.name='故事分镜'
  subtitle.name='文字旁白'
  calls.name='家人姓名'
  score.name='背景音乐'
  // 从绝对帧号换算每个切点，避免逐镜四舍五入产生累计误差。
  const times=cuts.map(f=>f/30)
  keys.forEach((key,i)=>{
    const start=times[i]
    const duration=(cuts[i+1]-cuts[i])/30
    const [scale,endScale,pivot]=camera(i)
    const offset=(z:number)=> (pivot-540)*(1-z/100)*100/1080
    const label=String(i+1).padStart(2,'0')+' '+titles[i]
    view.clips.push({
      ...newClip('camera',start),duration,scale,endScale,y:offset(scale),endY:offset(endScale),
      type:scale===endScale?'固定视角':'运镜', easing:i===3||i===46?'outCubic':'linear',
    })
    scene.clips.push({...newClip('animation',start),duration,type:'故事分镜',scene:i,text:label})
    const text:Clip={
      ...newClip('text',start),duration,type:i>=48?'标题':'文字旁白',text:captions[i],
      typography:i<48?(i===6?'dusk':'caption'):key, y:0,
      color:i===48?'#ffebae':i===49?'#311e1e':i>49?'#fff2cc':'#fff3da',
    }
    subtitle.clips.push(text)
    if (i===2||i===45) calls.clips.push({
      ...newClip('text',start),duration,type:'标题',typography:'names',text:names.join('、'),y:0,color:'#4c2722',
    })
  })
  const duration=times[times.length-1]
  score.clips.push({...newClip('audio',0),duration,type:'BGM',src:'sample:huozhe/score',text:'Hero · Meego'})

  return board
}
