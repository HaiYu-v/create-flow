import {createCanvas,Path2D,DOMMatrix,DOMPoint,GlobalFonts} from '@napi-rs/canvas'
import {readFileSync,writeFileSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {buildSync} from 'esbuild'

process.chdir(import.meta.dirname)
Object.assign(globalThis,{Path2D,DOMMatrix,DOMPoint})
GlobalFonts.registerFromPath('C:/Windows/Fonts/simkai.ttf','KaiTi')
GlobalFonts.registerFromPath('C:/Windows/Fonts/msyh.ttc','Microsoft YaHei')
const timeline=JSON.parse(readFileSync('../timeline.json','utf8'))
const source=readFileSync('opening.ts','utf8')
const preview=process.argv.includes('--sample')
const width=1920
const height=1080
const stage=createCanvas(width,height)
const frame=createCanvas(width,height)
const brush=frame.getContext('2d')
brush.translate(width/2,height/2)
brush.scale(width/1280,height/720)
const fps=timeline.fps
const files=['水田','牛铃']
const format=['-c:v','libx264','-pix_fmt','yuv420p','-crf','18','-preset','fast','-movflags','+faststart']
const samples=[0,55,148,152,178,220,280]
const master=preview?null:spawn('ffmpeg',['-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba','-s','1920x1080','-r',String(fps),'-i','pipe:0',
  '-i','Hero.m4a','-i','牛铃.wav','-filter_complex','[1:a][2:a]amix=inputs=2:normalize=0:duration=shortest[audio]',
  '-map','0:v','-map','[audio]',...format,'-c:a','aac','-b:a','224k','-t','10','活着-前10秒.mp4'],{stdio:['pipe','ignore','inherit']})
for (const [index,clip] of timeline.tracks.find(track=>track.kind==='animation' && !track.locked).clips.entries()){
  const scene=source.slice(source.indexOf('const closeUp'),source.indexOf('export default'))
    .replace('const closeUp = false','const closeUp = '+Boolean(index))
    .replace("document.createElement('canvas')","createCanvas(1920,1080)")
  const runtime=buildSync({
    stdin:{contents:`
      import {createSignal,linear,Thread} from '@motion-canvas/core'
      export {active} from '../../../../src/utils/canvasTimeline'
      export {drawStage} from '../../../../src/utils/canvasStage'
      ${scene}
      const clock=createSignal(0)
      const thread=new Thread((function*(){yield* clock(lengthSec,lengthSec,linear)})())
      export function step(context,show) {
        thread.next()
        if(show) paint(context,clock())
        thread.update(1/30)
      }
    `,resolveDir:process.cwd(),loader:'ts'},write:false,bundle:true,platform:'node',format:'cjs'
  })
  const result={exports:{}}
  new Function('module','createCanvas',runtime.outputFiles[0].text)(result,createCanvas)
  const {step,drawStage,active}=result.exports
  const first=Math.round(clip.start*fps)
  const count=Math.round(clip.duration*fps)
  const encoder=preview?null:spawn('ffmpeg',['-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba','-s','1920x1080','-r',String(fps),'-i','pipe:0',...format,'-vf','scale=1280:720','-crf','20','-g','5','-bf','0',files[index]+'.mp4'],{stdio:['pipe','ignore','inherit']})
  for(let offset=0;offset<count;offset++){
    const number=first+offset
    const sample=samples.includes(number)
    step(brush,sample||!preview)
    if(sample||encoder) {
      if(!offset && !preview) writeFileSync(files[index]+'.jpg',frame.toBuffer('image/jpeg',91))
      const layers=active(timeline,number/fps).filter(layer=>layer.clip.shotType!=='image').map(layer=>layer.kind==='animation'?{...layer,clip:{...layer.clip,type:'MotionCanvas',shotType:'canvas',code:source}}:layer)
      drawStage(stage,layers,()=>null,{motionCanvasFor:()=>frame})
      if(preview && sample) writeFileSync('sample-'+number+'.jpg',stage.toBuffer('image/jpeg',95))
      if(encoder){
        if(!encoder.stdin.write(frame.data())) await once(encoder.stdin,'drain')
        if(!master.stdin.write(stage.data())) await once(master.stdin,'drain')
      }
    }
  }
  if(encoder){
    encoder.stdin.end()
    if((await once(encoder,'exit'))[0]) throw Error('视频生成失败')
  }
}
if(master){
  master.stdin.end()
  if((await once(master,'exit'))[0]) throw Error('合成失败')
}
