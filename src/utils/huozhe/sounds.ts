import rows from './events.json'
import {canvasId,newClip,newLane,type Board,type Clip,type Lane} from '../canvasTimeline'

const samples = rows as [string,string,number,number,number,number,number[]][]
export const waveforms = new Map(samples.map(([, , , ,offset, ,peaks])=>[
  offset, peaks.map((v,i)=>'M'+i+' '+(15-v*.14)+'v'+v*.28).join('')
]))

const bank = 'sample:huozhe/events'
const music = 'sample:huozhe/score'
const ambience = new Set(['田野风声','雨声','鸟鸣','炉火','喜乐'])

function effects(): Clip[] {
  return samples.map(([,name,frame,start,offset,length])=>({
    ...newClip('audio',start/24000),
    src:bank, text:name, cueFrame:frame,
    offset:offset/24000, duration:length/24000,
  }))
}

// Group only the built-in audio. Individual cues retain sample offsets and can overlap.
function groupAudio(clips: Clip[]): Lane[] {
  const bgm = {...newLane('audio',[]), name:'BGM'}
  const background = {...newLane('audio',[]), name:'背景音'}
  const action = {...newLane('audio',[]), name:'动作音'}
  for(const clip of clips){
    const target = clip.src===music ? bgm : ambience.has(clip.text) ? background : action
    target.clips.push(clip)
  }
  const tracks = [bgm,background,action]
  for(const track of tracks){
    track.clips.sort((a,b)=>a.start-b.start)
  }
  return tracks.filter(t=>t.clips.length)
}

export function soundTracks(duration:number) {
  return groupAudio([
    {...newClip('audio',0),duration,type:'BGM',src:music,text:'Hero · Meego'},
    ...effects(),
  ])
}

// Upgrade previous examples in memory. Do not replace user media or custom tracks.
export function compactExampleAudio(board: Board) {
  const original = board.tracks.filter(t=>t.kind==='audio' && t.clips.length &&
    t.clips.every(c=>c.src===music || c.src===bank ||
      (c.src==='sample:huozhe/foley' && c.start===0 && c.duration===225.37)))
  if(!original.length)return
  // 旧版双轨案例只拆出配乐，保留其他轨道的标识、音量及静音状态。
  if(original.every(t=>['BGM','背景音','动作音'].includes(t.name))){
    for(const track of original){
      if(track.name!=='背景音')continue
      const score=track.clips.filter(c=>c.src===music)
      if(!score.length)continue
      if(score.length===track.clips.length){
        track.name='BGM'
        continue
      }
      track.clips=track.clips.filter(c=>c.src!==music)
      const bgm={...track,id:canvasId(),name:'BGM',clips:score}
      board.tracks.splice(board.tracks.indexOf(track),0,bgm)
    }
    return
  }
  const merged = groupAudio(original.flatMap(t=>t.clips.flatMap(c=>{
    const items = c.src==='sample:huozhe/foley'
      ? effects().map(item=>({...item,volume:c.volume}))
      : [c]
    return t.muted ? items.map(item=>({...item,volume:0})) : items
  })))
  const first=board.tracks.indexOf(original[0])
  board.tracks=board.tracks.filter(t=>!original.includes(t))
  board.tracks.splice(first,0,...merged)
}
