import {createCanvas, Path2D, loadImage, DOMMatrix} from '@napi-rs/canvas'
import {build} from 'esbuild'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
mkdirSync('检查',{recursive:true})
const preview=process.argv.includes('--preview')
const src=readFileSync('field.ts','utf8')
const lines=JSON.parse(readFileSync('lines.json','utf8'))
const bg=await loadImage('水田.png'), estate=await loadImage('徐家田庄.png')
const canvas=createCanvas(1920,1080),c=canvas.getContext('2d')
// 用同一个 Motion Canvas 时钟离屏绘制，跳过仅浏览器需要的 DOM 组件。
const core=src.slice(src.indexOf('import {createSignal'),src.indexOf('export default'))
const contents=core+`
import {threads,startPlayback} from '@motion-canvas/core'
startPlayback({deltaTime:1/30,fps:30})
const clock=createSignal(0)
const timeline=threads(function*(){yield* clock(duration,duration,linear)})
export function draw(c,bg,visible){
  timeline.next()
  if(visible)frame(c,bg,clock())
  return clock()
}`
Object.assign(globalThis,{Path2D,DOMMatrix,document:{createElement:()=>createCanvas(1,1)}})
const bundle=await build({stdin:{contents,loader:'ts',resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'cjs'})
const mod={}
new Function('module',bundle.outputFiles[0].text)(mod)
const encoder=!preview&&spawn('ffmpeg',['-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba','-s','1920x1080','-r','30','-i','-','-an','-c:v','libx264','-pix_fmt','yuv420p','-crf','15','-preset','fast','检查/画面30.mp4'],{stdio:['pipe','ignore','inherit']})
for(let f=0;f<900;f++){
  const visible=!preview||[299,300,330,363,390,429,456,478,479,553,614,615,645,672,696,718,743,751,752,777,803,834,856,899].includes(f)
  c.save(); c.scale(1.2,1.2)
  const time=mod.exports.draw(c,f>=752?estate:bg,visible)
  c.restore()
  if(Math.abs(time-f/30)>.001)throw Error('Clock drift '+f+' '+time)
  if(!visible)continue
  for(const [a,b,text] of lines){
    const t=f/30
    if(t<a||t>=b)continue
    c.save()
    c.globalAlpha=Math.min(1,(t-a)*6/(b-a),(b-t)*6/(b-a))
    c.textAlign='center';c.textBaseline='middle'
    c.font='52px "Microsoft YaHei"'
    c.shadowBlur=12;c.shadowColor='#140f16'
    c.fillStyle='#fff3cf'
    c.fillText(text,960,950)
    c.restore()
  }
  if(preview)writeFileSync('检查/'+f+'.jpg',canvas.toBuffer('image/jpeg',92))
  else if(!encoder.stdin.write(canvas.data()))await once(encoder.stdin,'drain')
}
if(encoder){
  encoder.stdin.end()
  const [code]=await once(encoder,'exit')
  if(code)throw Error('ffmpeg '+code)
}
