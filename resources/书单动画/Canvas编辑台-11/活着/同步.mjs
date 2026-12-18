import {build} from 'esbuild'
import {readFile, writeFile, rename, access} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

const folder = fileURLToPath(new URL('.',import.meta.url))
const timeline = new URL('../timeline.json',import.meta.url)
const data = JSON.parse(await readFile(timeline,'utf8'))
const title = '活着 · 余华'
if (![title,'活着 · 两个福贵'].includes(data.title) && data.tracks.some(lane => lane.clips.length)) {
  throw Error('当前时间轴已有其他作品')
}
const {outputFiles} = await build({
  absWorkingDir: folder,
  entryPoints: ['全片.ts'],
  bundle: true, external: ['@motion-canvas/*'],
  format: 'esm', target: 'es2022', write: false, charset:'utf8',
})
const shots = JSON.parse(await readFile(new URL('分镜.json',import.meta.url),'utf8'))
let beats = 0
let length = 0
for (const [index,shot] of shots.entries()) {
  beats += shot.beats
  if(shot.id !== index+1 || shot.first !== length || shot.last !== Math.round(beats*1800/79)
    || shot.last-shot.first<90 || shot.last-shot.first>180 || !shot.text.trim()) {
    throw Error('分镜时间或文字有误，镜号 '+shot.id)
  }
  length = shot.last
}
function clip(id, type, text, first=0, last=length, props={}) {
  return {
    id, type, text, start:first/30, duration:(last-first)/30,
    src:'', color:'#fff5da', action:'静止', volume:100,
    x:0, y:0, scale:100, endX:0, endY:0, endScale:100, ...props,
  }
}
function lane(index,kind,name,...clips) {
  const track = data.tracks[index]
  return {id:track?.id ?? 'field-sound',kind,name,locked:false,muted:false,clips,volume:track?.volume}
}
function narration(id,text,first,last) {
  return clip(id,'文字旁白',text,first,last,{y:40.5,scale:68,endY:40.5,endScale:68})
}
async function sound(id,type,name) {
  const src = fileURLToPath(new URL(name+'.mp3',import.meta.url))
  await access(src)
  return clip(id,type,name,0,length,{src})
}
const board = {
  title, aspect:'16:9',fps:30,background:'#e39354',
  tracks:[
    lane(0,'camera','视角'),
    lane(1,'animation','活着',clip('the-story','MotionCanvas','活着 · 福贵的一生',0,length,{
      code:outputFiles[0].text, shotType:'canvas',animated:true,
    })),
    lane(2,'text','文字旁白',
      narration('field',shots[0].text,5,134),
      narration('man','他叫福贵，',138,195),
      narration('ox','老牛也叫福贵。',197,291),
      ...shots.slice(2).map(({id,text,first,last})=>
        narration('line-'+id,text,first+4,last-(id===shots.length?26:4)))),
    lane(3,'audio','配乐',await sound('hero','BGM','配乐')),
    lane(4,'audio','环境与动作',await sound('foley','音效','环境')),
  ],
}
const temp = new URL('timeline.tmp',import.meta.url)
await writeFile(temp,JSON.stringify(board,null,2)+'\n')
await rename(temp,timeline)
