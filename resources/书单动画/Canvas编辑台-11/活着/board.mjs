import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {transform} from 'esbuild'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const read=file=>readFileSync(file,'utf8')
const template=read('field.ts')
const narration=JSON.parse(read('lines.json'))
function media(file){
  if(!existsSync(file))throw Error(file)
  return '/api/local-file?path='+encodeURIComponent(resolve(file))
}
const clip=(id,type,start,duration,text,extra={})=>({
  id,type,start,duration,text,src:'',color:'#ecab68',action:'静止',volume:100,
  x:0,y:0,scale:100,endX:0,endY:0,endScale:100,...extra
})
const tracks=[]
function lane(id,kind,name,clips){
  tracks.push({id,kind,name,locked:false,muted:false,clips})
}
function scene(id,text,a,b){
  const code=template.replace("'/field.png'",JSON.stringify(media('水田.png')))
    .replace('const start = 0, duration = 10','const start = '+a+'/30, duration = '+(b-a)+'/30')
  return clip(id,'MotionCanvas',a/30,(b-a)/30,text,{code,shotType:'canvas',animated:true})
}
const shots=[scene('ridge','田埂上的一人一牛',0,160),scene('palm','两个福贵',160,300)]
for(const {code} of shots){
  const result=await transform(code,{loader:'tsx',format:'cjs',target:'es2022'})
  if(!result.code.includes('makeScene2D')||!result.code.includes(media('水田.png')))throw Error('场景编译失败')
}
lane('view','camera','镜头',[clip('fixed','固定视角',0,10,'水田黄昏')])
lane('film','animation','活着',shots)
lane('sub','text','文字旁白',narration.map(([s,e,text],i)=>clip('line-'+i,'文字旁白',s,+(e-s).toFixed(3),text,{color:'#fff3cf',y:38,scale:72,action:'淡入淡出'})))
for(const [id,name,file] of [['music','Hero · 伴奏','Hero'],['field','田野 · 风与归鸟','风与归鸟'],['actions','蹄声、木犁与牛息','脚步木犁与牛息']]){
  lane(id,'audio',name,[clip(id+'-wav',id==='music'?'BGM':'音效',0,10,name,{src:media(file+'.wav')})])
}
const board={title:'活着 · 两个福贵',aspect:'16:9',fps:30,background:'#f4ae61',tracks}
writeFileSync('../timeline.json',JSON.stringify(board,null,2)+'\n')
