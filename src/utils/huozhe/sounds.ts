import rows from './events.json'
import {newClip,newLane,type Board,type Lane} from '../canvasTimeline'

const samples = rows as [string,string,number,number,number,number,number[]][]
export const waveforms = new Map(samples.map(([, , , ,offset, ,peaks])=>[
  offset, peaks.map((v,i)=>'M'+i+' '+(15-v*.14)+'v'+v*.28).join('')
]))

export function soundTracks() {
  const tracks = new Map<string,Lane>()
  for (const [group,name,frame,start,offset,length] of samples) {
    if (!tracks.has(group)) tracks.set(group, {...newLane('audio',[]),name:group})
    tracks.get(group)!.clips.push({
      ...newClip('audio',start/24000),
      src:'sample:huozhe/events', text:name, cueFrame:frame,
      offset:offset/24000, duration:length/24000,
    })
  }
  return [...tracks.values()]
}

// Replace only an untouched original full-length effects stem, leaving custom audio alone.
export function expandOriginalAudio(board: Board) {
  const i=board.tracks.findIndex(t=>t.kind==='audio' && t.clips.length===1 &&
    t.clips[0].src==='sample:huozhe/foley' && t.clips[0].start===0 && t.clips[0].duration===225.37)
  if(i<0)return
  const old=board.tracks[i]
  const tracks=soundTracks()
  for(const t of tracks) {
    t.muted=old.muted
    t.locked=old.locked
    for(const c of t.clips)c.volume=old.clips[0].volume
  }
  board.tracks.splice(i,1,...tracks)
}
