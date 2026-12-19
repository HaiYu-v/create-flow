import {readFileSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const here = name => new URL(name, import.meta.url)
const read = name => readFileSync(here(name), 'utf8')
const timeline = '../timeline.json'
const board = JSON.parse(read(timeline))
const fps = 30
// 从原曲 3.05 秒切入，落在每个重音之后的第一帧。
const frameAt = beat => Math.ceil(beat * fps * 60 / 79)
const frames = [0, frameAt(7), frameAt(14)]
const total = frames[2] / fps
const scenes = ['生命唯有一次','烈火极冷淬钢']

function clip(id,type,text,start,duration) {
  return {id,type,text,start,duration,src:'',color:'#ce9353',action:'静止',volume:100,
    x:0,y:0,scale:100,endX:0,endY:0,endScale:100}
}
function scene(text,index) {
  const duration = (frames[index+1]-frames[index])/fps
  const code = [
    'const isForge = ' + (index===1),
    'const seconds = ' + duration,
    read('光影.js'),read('题字.js'),read(text+'.js'),read('舞台.ts')
  ].join('\n')
  return {...clip('steel-'+index,'MotionCanvas',text,frames[index]/fps,duration),
    animated:true,shotType:'canvas',code}
}
function sound(id,type,text) {
  const src=fileURLToPath(here(text+'.wav'))
  const audio=readFileSync(src)
  const samples=audio.readUInt32LE(40)/audio.readUInt16LE(32)
  if (Math.abs(samples/audio.readUInt32LE(24)-total)>.001) {
    throw new Error('请重新运行声场.py以匹配样片长度')
  }
  return {...clip(id,type,text,0,total),src}
}
const lane = kind => board.tracks.find(track=>track.kind===kind)
const foley = board.tracks.find(track=>track.id==='steel-sfx') ??
  {id:'steel-sfx',name:'环境与动作',kind:'audio',locked:false,muted:false}
Object.assign(board,{title:'钢铁是怎样炼成的',aspect:'16:9',fps,background:'#06101d'})
Object.assign(lane('animation'),{name:'钢铁是怎样炼成的',clips:scenes.map(scene)})
Object.assign(lane('audio'),{name:'配乐',clips:[sound('steel-score','BGM','Hero十四拍')]})
foley.clips=[sound('steel-sound','音效','烛火与淬钢')]
if (!board.tracks.includes(foley)) board.tracks.push(foley)
writeFileSync(here(timeline),JSON.stringify(board,null,2)+'\n')
console.log(scenes,frames,total)
