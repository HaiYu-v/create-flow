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
const backdrop=id=>media(id==='estate'?'徐家田庄.png':'水田.png')
function scene(id,text,a,b){
  const code=template.replace("'/field.png'",JSON.stringify(backdrop(id)))
    .replace('const start = 0, duration = 30','const start = '+a+'/30, duration = '+(b-a)+'/30')
  return clip(id,'MotionCanvas',a/30,(b-a)/30,text,{code,shotType:'canvas',animated:true})
}
const shots=[scene('ridge','田埂上的一人一牛',0,160),scene('palm','两个福贵',160,300),
  scene('memory','五个名字',300,479),scene('alone','没人应声',479,615),
  scene('earth','掌中的土',615,752),scene('estate','徐家少爷',752,900)]
for(const {code,id} of shots){
  const result=await transform(code,{loader:'tsx',format:'cjs',target:'es2022'})
  if(!result.code.includes('makeScene2D')||!result.code.includes(backdrop(id)))throw Error('场景编译失败')
}
lane('view','camera','镜头',[clip('fixed','固定视角',0,30,'暮年与少年')])
lane('film','animation','活着',shots)
lane('sub','text','文字旁白',narration.map(([s,e,text],i)=>clip('line-'+i,'文字旁白',s,+(e-s).toFixed(3),text,{color:'#fff3cf',y:38,scale:72,action:'淡入淡出'})))
for(const [id,name,file] of [['music','Hero · 伴奏','Hero'],['field','田野 · 风与归鸟','风与归鸟'],['actions','蹄声、落土与折扇','脚步木犁与牛息']]){
  lane(id,'audio',name,[clip(id+'-wav',id==='music'?'BGM':'音效',0,30,name,{src:media(file+'-30s.wav')})])
}
const board={title:'活着 · 五个名字',aspect:'16:9',fps:30,background:'#f4ae61',tracks}
writeFileSync('../timeline.json',JSON.stringify(board,null,2)+'\n')
