import {build} from 'esbuild'
import {readFile, writeFile, rename, access} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

const folder = fileURLToPath(new URL('.',import.meta.url))
const timeline = new URL('../timeline.json',import.meta.url)
const data = JSON.parse(await readFile(timeline,'utf8'))
const title = '活着 · 两个福贵'
if (data.title !== title && data.tracks.some(lane => lane.clips.length)) {
  throw Error('当前时间轴已有其他作品')
}
const {outputFiles} = await build({
  absWorkingDir: folder,
  entryPoints: ['开篇.ts'],
  bundle: true, external: ['@motion-canvas/*'],
  format: 'esm', target: 'es2022', write: false, charset:'utf8',
})
const length = 296
function clip(id, type, text, first=0, last=length, props={}) {
  return {
    id, type, text, start:first/30, duration:(last-first)/30,
    src:'', color:'#fff5da', action:'静止', volume:100,
    x:0, y:0, scale:100, endX:0, endY:0, endScale:100, ...props,
  }
}
function lane(index,kind,name,...clips) {
  return {id:data.tracks[index]?.id ?? 'field-sound',kind,name,locked:false,muted:false,clips}
}
function narration(id,text,first,last) {
  return clip(id,'文字旁白',text,first,last,{y:40.5,scale:68,endY:40.5,endScale:68})
}
async function sound(id,type,name,volume) {
  const src = fileURLToPath(new URL(name+'.wav',import.meta.url))
  await access(src)
  return clip(id,type,name,0,length,{src,volume})
}
const board = {
  title, aspect:'16:9',fps:30,background:'#e39354',
  tracks:[
    lane(0,'camera','视角'),
    lane(1,'animation','江南暮色',clip('two-names','MotionCanvas','黄昏水田 · 两个福贵',0,length,{
      code:outputFiles[0].text, shotType:'canvas',animated:true,
    })),
    lane(2,'text','文字旁白',
      narration('field','江南水田里，白发老人赶着一头老牛。',5,134),
      narration('man','他叫福贵，',138,195),
      narration('ox','老牛也叫福贵。',197,291)),
    lane(3,'audio','配乐',await sound('hero','BGM','Hero前奏',73)),
    lane(4,'audio','水田声场',await sound('foley','音效','水田拟音',63)),
  ],
}
const temp = new URL('timeline.tmp',import.meta.url)
await writeFile(temp,JSON.stringify(board,null,2)+'\n')
await rename(temp,timeline)
