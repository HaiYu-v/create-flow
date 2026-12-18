// 复用编辑台的 Motion Canvas 打包服务，将音画封装在单个 HTML 里。
import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const board=JSON.parse(readFileSync('../timeline.json','utf8'))
const audio=board.tracks.filter(t=>t.kind==='audio')
const mix=execFileSync('ffmpeg',['-v','error',...audio.flatMap(t=>['-i','../'+t.clips[0].src]),
 '-filter_complex',audio.map((t,i)=>'['+i+':a]volume='+((t.volume??100)*t.clips[0].volume/10000)+'[a'+i+'];').join('')+
 audio.map((_,i)=>'[a'+i+']').join('')+'amix=inputs='+audio.length+':normalize=0',
 '-c:a','libmp3lame','-b:a','224k','-f','mp3','pipe:1'],{maxBuffer:16000000})
const placeholder='FUGUI_STEREO_MIX.mp3'
const code=readFileSync('活着.ts','utf8').replace('frameCount=6975','frameCount=6974')
const response=await fetch('http://127.0.0.1:8188/api/motion-canvas/bundle-html',{
 method:'POST',headers:{'content-type':'application/json'},
 body:JSON.stringify({title:board.title,width:1280,height:720,fps:30,masterVolume:2/3,scenes:[
   {id:'fugui',name:board.title,code,durationSec:6974/30,animated:true,audio:placeholder}
 ]})
})
const bundle=await response.json()
if(!bundle.url)throw Error(JSON.stringify(bundle))
const data=await fetch(bundle.url)
if(!data.ok)throw Error('未获取到 HTML')
const source=await data.text()
if(!source.includes(placeholder))throw Error('音频未接入')
const html=source.replace(/<base [^>]+>/,'').replaceAll(placeholder,'data:audio/mpeg;base64,'+mix.toString('base64'))
new Function(html.match(/<script>([\s\S]+)<\/script>/)[1])
writeFileSync('活着-全片.html',html)
console.log('HTML',html.length,'audio',mix.length)
