// 从编辑台同源场景导出，保留两个独立的立体声轨。
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const base='http://127.0.0.1:8188/api/motion-canvas/'
async function call(route, body) {
  const response=await fetch(base+route,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})
  const r=await response.json()
  if(!response.ok||r.error)throw Error(r.error||JSON.stringify(r))
  return r
}
// 结束帧也会被渲染，每个镜头都扣除一个额外的结束帧。
const board=JSON.parse(readFileSync('../timeline.json','utf8'))
const scenes=board.tracks.find(t=>t.kind==='animation').clips.map(c=>{
  const d=(Math.round(c.duration*board.fps)-1)/board.fps
  return {id:c.id,name:c.text,code:c.code.replace('frameCount='+Math.round(c.duration*board.fps),'frameCount='+Math.round(d*board.fps)),durationSec:d,animated:true}
})
const title='活着·一人一牛'
const bundle=await call('bundle-html',{title,scenes,width:1920,height:1080,fps:30})
const job=await call('render-mp4-parallel',{title,htmlUrl:bundle.url,workerCount:2})
console.log(bundle.url,job.jobId)
for(let round=0;round<240;round++){
  await new Promise(r=>setTimeout(r,1000))
  const st=await call('render-mp4-parallel/status?jobId='+job.jobId)
  if(round%5===0||st.status==='done')console.log(st.status,st.progress,st.message)
  if(st.status==='done'){
    console.log(st.url,st.frameCount)
    const res=await fetch(new URL(st.url,base))
    if(!res.ok) throw Error('下载失败')
    writeFileSync('画面.mp4',Buffer.from(await res.arrayBuffer()))
    if(st.frameCount!==900)throw Error('帧数异常')
    if(process.argv.includes('--silent'))process.exit(0)
    execFileSync('ffmpeg',['-loglevel','error','-y','-i','画面.mp4','-i','晚风30.wav','-i','Hero30.wav','-filter_complex','[1:a][2:a]amix=inputs=2:normalize=0,alimiter=limit=0.92:latency=1[a]','-map','0:v','-map','[a]','-t','30','-c:v','copy','-c:a','aac','-b:a','256k','-movflags','+faststart','活着-前30秒.mp4'])
    process.exit(0)
  }
}
throw Error('导出超时')
